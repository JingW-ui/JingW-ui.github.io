# 狼人杀 · 面杀版 —— 中转 API 协议（v1）

> 面向 Flutter / 其他客户端对接。所有接口都是 **POST JSON**，基地址：
> `https://werewolf-relay-xskskkyfad.cn-hangzhou.fcapp.run`
> 响应统一 `{ ok: true, ... }` 或 `{ ok: false, error: '<错误码>', message?: '...' }`（HTTP 状态均为 200，网络/函数异常为 500 `internal_error`）。
> CORS `Access-Control-Allow-Origin: *`，`OPTIONS` 预检返回 204。
> 房间 24 小时无操作过期（每次写操作会续期）。

## 0. 约定

- 房间号 `room`：新创建的房间为 4 位纯数字（首位非 0，如 `2026` / `6666` / `8888`）；默认随机从吉祥号与年份池中挑选，也支持上帝自定义；服务端会 `trim`，同时兼容旧版 4 位大写字母/数字房间（24h 过期）。
- 凭证：
  - **上帝**：`godToken`（`/api/create` 返回，仅存上帝设备）。
  - **玩家**：`playerToken`（`/api/join` 返回，存玩家设备 localStorage）。
- 增量轮询：`/api/state` 可带 `v=<上次的 version>`；若没变化返回 `{ ok:true, you, unchanged:true, version }`，**没有 `room` 字段**；有变化才带 `room`。
  `version` 放在**响应顶层**（`godView` 内没有 version）。
- 角色 key（9 种）：
  `werewolf` 狼人、`white_wolf_king` 白狼王、`seer` 预言家、`witch` 女巫、`hunter` 猎人、`guard` 守卫、`knight` 骑士、`wolf_child` 狼孩子、`villager` 平民。
  阵营：前 2 个是 `wolf`，其余 `good`（狼孩子初始为好人，榜样出局后下一夜变狼）。

---

## 1. POST `/api/create` 创建房间（上帝）

请求：`{ "hostName": "上帝", "room": "2027" }`

- `hostName` 可空，默认「上帝」。
- `room` 可选：自定义 4 位纯数字房间号（首位非 0）；留空则由服务端从 `2026 / 2027 / 6666 / 8888 / 1111 / 1688` 等吉祥号池中随机挑选，池满时从未占用的 1/6/8/9 四位组合中兜底。自定义房间号若被占用返回 `{ ok:false, error:'room_exists' }`，格式非法返回 `{ ok:false, error:'bad_room_code' }`。

响应：`{ "ok": true, "roomId": "2027", "godToken": "<32位hex>", "room": <GodView> }`
（注意：create 的响应顶层没有 `version`，首次 `/api/state` 拉一次全量。）

## 2. POST `/api/join` 入座 / 重连（玩家）

请求：`{ "room": "4821", "name": "张三", "token": "<已有 playerToken，可省略>" }`

- **带 `token`**：
  - 若 token 是当前 `godToken`（例如原玩家被转让成上帝）→ `{ ok:true, roomId, playerToken, you:'god', god:true }`，客户端应保存上帝凭证并切到上帝端。
  - 若 token 在房间内玩家列表中 → `{ ok:true, roomId, playerToken, seat, rejoined:true }`（任何状态都可重连，不发新座位）。
- **不带 `token`**：仅在大厅阶段可入座，分配最小空座位号。

成功：`{ ok:true, roomId, playerToken, seat }`
失败错误码：`bad_room`、`room_not_found`、`room_expired`、`name_required`、`room_locked`、`room_started`（已开局/已结束不能再新入座）、`room_full`。
（同名无 token 会新开一个座位；判断重连只看是否返回 `rejoined: true`。）

## 3. POST `/api/state` 拉取状态（上帝 / 玩家通用）

请求：`{ "room": "4821", "token": "<godToken 或 playerToken>", "v": 12 }`（`v` 可省略）

响应：
- 上帝：`{ ok:true, you:'god', version: 13, room: <GodView> }`
- 玩家：`{ ok:true, you:'player', version: 13, room: <PlayerView> }`
- 无变化：`{ ok:true, you:'god'|'player', unchanged:true, version: 13 }`
- 失败：`bad_request`、`room_not_found`、`room_expired`、`invalid_token`

### GodView（上帝看到全场）

```json
{
  "roomId": "4821", "hostName": "上帝",
  "status": "lobby | playing | finished",
  "round": 0, "phase": "lobby | night | day | over", "line": "天黑请闭眼",
  "winner": null,                       // null | "wolf" | "good"
  "maxPlayers": 20, "locked": false,
  "settings": { "auto": true, "manual": null },   // manual: {werewolf:2,seer:1,...} | null
  "board": null,                        // 发牌后: { "roles": ["werewolf",...], "counts": {"werewolf":2,...} }
  "game": null,                         // 发牌后建立，流程引擎状态（仅上帝可见，见下方 5.1）
  "shuffleCheer": null,                 // 大厅玩家「帮上帝洗牌」最近事件: {id, seat, name, at} | null
  "playedAt": null, "createdAt": 0, "updatedAt": 0,
  "players": [ { "seat": 1, "name": "张三", "role": "seer", "alive": true, "joinedAt": 0 } ]
}
```

### PlayerView（玩家只看到自己身份）

```json
{
  "roomId": "4821", "status": "playing", "round": 1, "phase": "night", "line": "天黑请闭眼",
  "winner": null, "seat": 3, "name": "张三",
  "myRole": "seer",                     // 大厅阶段为 null；只有自己能拿到
  "alive": true, "playerCount": 6,
  "players": [ { "seat": 1, "name": "李四", "alive": true } ],
  "updatedAt": 0
}
```

## 4. POST `/api/action` 上帝操作

请求：`{ "room": "4821", "token": "<godToken>", "action": "<动作名>", ...参数 }`
成功响应：`{ ok:true, version: 14, room: <GodView> }`（所有 action 都带顶层 `version`）
失败错误码：`forbidden`（token 不是上帝）、`bad_request`、`room_not_found/room_expired`、`unknown_action`，以及各动作的错误：

| action | 参数 | 说明 / 专属错误 |
|---|---|---|
| `updateSettings` | `settings: { auto?:bool, manual?:{role:count}|null, maxPlayers?:int, locked?:bool, hostName?:string }` | `manual` 传 `null` 表示关闭手动板子；各角色数服务端只逐项 clamp 到 0..20（**不校验总数**，总数在 `start` 时校验）。`maxPlayers` 2..20 → `bad_max_players`，小于当前人数 → `max_players_too_small` |
| `kick` | `seat: int` | 仅大厅 → `not_lobby`；座位不存在 → `no_such_player` |
| `transferGod` | `seat: int` | 仅大厅 → `not_lobby`；上帝与指定**真人玩家**原子互换身份。成功时额外返回 `{ playerToken, seat, name, godName, godSeat }`：目标玩家原 `playerToken` 成为新 `godToken`（目标设备下次 `state` 收到 `you:'god'`，自动切到上帝端），原上帝获得新 `playerToken` 并坐到目标原座位（昵称沿用原 `hostName`）。人机 → `cannot_transfer_bot`；座位不存在 → `no_such_player` |
| `cheerShuffle` | 无 | **玩家 token 可用**（上帝 token 会 `forbidden`）：仅大厅阶段（否则 `not_lobby`），写入 `shuffleCheer` 事件并让上帝端轮询收到 `id/seat/name/at` 触发提示和洗牌动画。900ms 内连点返回 `{ ok:true, throttled:true, shuffleCheer }` 不写库。响应只含 `{ ok:true, version, shuffleCheer }`，**不返回上帝视图** |
| `start`（别名 `deal`） | `roles: [roleKey...]` | 长度必须 = 当前玩家数（`roles_count_mismatch`）；人数 ≥2（`not_enough_players`）；未知角色 `unknown_role`；缺/空 `bad_roles`。成功后：随机洗牌发牌、`status=playing, locked=true, round=1, phase=night, line='天黑请闭眼', board={roles,counts}, game=null`、所有玩家 `alive=true` |
| `phase` | `phase?: string`, `round?: int`, `line?: string` | 仅 `playing` 时可用（`not_playing`）。改阶段/轮次/大字字幕（`line` 最长 60 字符，会同步到玩家端 ticker）；旧版简单提词接口，新版上帝端使用 `flow` |
| `flow` | `phase?: string`, `round?: int`, `line?: string`, `game?: object\|null`, `deaths?: int[]` | 仅 `playing` 时可用（`not_playing`）。一条请求原子写入阶段/轮次/字幕、流程状态 `game` 与出局座位：`deaths` 只把对应玩家 `alive` 置为 `false`，不复活；`game` 序列化后须 ≤ 40000 字符且为对象，否则 `bad_game`。玩家端只看到 `line` 与 `alive`，不会收到 `game` |
| `mark` | `seat: int`, `alive: bool` | 标记存活/出局（任何非大厅状态都可用）；座位不存在 `no_such_player`。新版上帝端通过 `flow.deaths` 自动标记，不再单独调用 `mark` |
| `finish` | `winner: "wolf" \| "good"` | `bad_winner`；置 `status=finished, phase=over, line=胜方文案` |
| `reset` | 无 | 回大厅：`status=lobby, locked=false, round=0, phase=lobby, line='', winner=null, board=null, game=null`，所有玩家 `role=null, alive=true`（**保留玩家与 token**） |

---

## 5. 流程语义（客户端怎么配合）

新版上帝端由流程引擎 `game` 驱动；网页端实现在 `js/flow.js`（`window.WWFlow`），Flutter 端在 `lib/models/game_flow.dart`，两端规则与 JSON 字段保持一致。玩家端仍只需跟随 `line / phase / alive / status / winner`。

1. **大厅**：玩家只入座；上帝随时 `updateSettings` 调 `locked/maxPlayers/板子`。自动板子由客户端按人数算（见 `js/roles.js` 的预设表），手动板子也由上帝端算好 `roles[]` 传给 `start`。
2. **发牌**：`start` → 玩家端发现 `myRole` 变化 → 正面亮 3 秒 → 自动翻到背面 → 轻触再翻。上帝端收到 `game=null` 后按本局 `board` 生成初始状态。
3. **夜晚（带状态）**：每进入一句提词，上帝端调用 `flow` 同步 `phase/round/line/game`；进入动作步骤时上帝在座位网格点选目标（守卫守护/空守、狼队刀人/空刀、狼孩子首夜选榜样、预言家查验并即时看到狼/好人结果、女巫解药/毒药/不用药）。未点选就点「下一步」时记为明确空过（空守/空刀/本夜不验/不用药）。默认夜晚顺序为 `守卫 → 狼队 → 狼孩子 → 预言家 → 女巫`（板子无守卫时为 `狼队 → 狼孩子 → 女巫 → 预言家`），可在「流程设置」即时切换为守卫先或狼人先，并可切换「女巫可自救」「同守同救死亡」。出局角色不再被叫醒；狼孩子变狼后不再单独睁眼、并入狼队。
4. **天亮自动结算**：点「下一步」进入 `day_break` 时引擎结算狼刀/守卫/解药/毒药与连守限制，扣除药剂、写入 `dawn` 与 `history`，把出局座位放入 `flow.deaths` 原子提交；`line` 先为「天亮了」，下一步 `dawn_report` 为「昨晚是平安夜」或「昨晚 X、Y 号倒牌」。结算幂等，反复进入或回退再前进不会重复扣药。同守同救默认存活，可在流程设置改为死亡；女巫每晚最多用一瓶药；被毒出局的猎人不会开枪。猎人完整开枪选择 UI 暂未实现，只在天亮结算备注中提示「可开枪 / 被毒不能开枪」。
5. **白天**：`dawn_report` → `请发言` →（板子里有骑士）`骑士可发动决斗` → `请投票`。骑士在面板选决斗对象：对方为当前狼人（含已变狼的狼孩子）则对方出局，否则骑士出局，结果写入 `game.day` 与历史 `duel`，出局座位走 `flow.deaths`。点「下一步」直接进入下一轮 `resetNight` 并保留药剂、狼孩子、上一夜守卫与历史。
6. **结算**：`finish {winner}` → 玩家端显示结算横幅（不暴露他人身份）；`reset` 回大厅。`restart` / 下一局用 `board.roles` 再调一次 `start`（服务端会清空 `game`）。

### 5.1 `game` 状态结构（`flow.game`）

```json
{
  "v": 1,
  "template": "骑士·狼孩子 · 预女猎守",
  "rules": { "order": "guard_first", "witchSelfSave": true, "sameGuardSaveDies": false },
  "round": 1,
  "potions": { "antidote": true, "poison": true },
  "wolfChild": { "model": null, "turned": false, "decidedRound": 0 },
  "lastGuard": { "round": 0, "seat": null },
  "cur": {
    "guardDone": false, "guardTarget": null,
    "wolfDone": false, "wolfTarget": null,
    "wolfChildDone": false,
    "seerDone": false, "seerTarget": null, "seerResult": null,
    "witchDone": false, "witchSave": false, "witchPoison": null
  },
  "checks": [],
  "dawn": { "round": 0, "deaths": [], "text": "", "resolved": false, "notes": [] },
  "day": { "round": 1, "knightDone": false, "knightTarget": null, "knightResult": null, "knightDeaths": [] },
  "history": []
}
```

- `template`：板型简称（如 `预女猎守`、`白狼王·骑士 · 预女猎`、`基础`）。
- `rules.order`：`guard_first | wolf_first`；`rules.witchSelfSave`、`rules.sameGuardSaveDies` 默认 `true / false`。
- `potions`：整局药物库存；`checks`：当前轮最近一次预言家查验；`day`：当前白天骑士决斗结果。
- `history`：每夜一条 `{round, wolfTarget, guardTarget, saved, guarded, poisoned, deaths, text, notes, duel?}`。
- 客户端遇到旧房间（`game=null` 或字段缺省）应先调用各自的 `normalize/fromJson` 补默认值；旧版 `phase/mark` 接口仍保留兼容。

> 玩家端**没有**投票/标记接口：除大厅阶段的 `cheerShuffle`（帮上帝洗牌）外，所有写操作只有上帝 token 能做（`forbidden` 拦截）。

## 6. 错误码速查

`bad_request` `bad_room` `room_not_found` `room_expired` `room_started` `room_locked` `room_full`
`name_required` `invalid_token` `forbidden` `bad_max_players` `max_players_too_small` `cannot_transfer_bot`
`not_enough_players` `roles_count_mismatch` `unknown_role` `bad_roles` `not_playing` `not_lobby`
`bad_winner` `no_such_player` `unknown_action` `bad_game` `internal_error` `create_failed`

## 7. 静态资源约定（Flutter 可直接复用）

- 卡面：`assets/cards/<roleKey>.webp`（另有 `back.webp` 卡背），720 宽竖版。
- 文本：角色中文名 / 英文名 / 一句话简介见 `js/roles.js` 的 `ROLES`。
- 声音：`assets/audio/narrator/<name>.mp3`（35 条克隆音色旁白）、`assets/audio/sfx/<name>.mp3`（8 个音效），清单见 `js/audio.js` 的 `NARR_NAMES` / `SFX_NAMES`。
- 二维码：上帝端把 `https://jingw-ui.github.io/Games/werewolf/players/?room=<roomId>` 编成二维码即可（本地库 `qrcode-generator`）。