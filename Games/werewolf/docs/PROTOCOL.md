# 狼人杀 · 面杀版 —— 中转 API 协议（v1）

> 面向 Flutter / 其他客户端对接。所有接口都是 **POST JSON**，基地址：
> `https://werewolf-relay-xskskkyfad.cn-hangzhou.fcapp.run`
> 响应统一 `{ ok: true, ... }` 或 `{ ok: false, error: '<错误码>', message?: '...' }`（HTTP 状态均为 200，网络/函数异常为 500 `internal_error`）。
> CORS `Access-Control-Allow-Origin: *`，`OPTIONS` 预检返回 204。
> 房间 24 小时无操作过期（每次写操作会续期）。

## 0. 约定

- 房间号 `room`：4 位大写字母/数字（去掉了易混的 `0 O 1 I L`），服务端会 `trim + toUpperCase`。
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

请求：`{ "hostName": "上帝" }`（可空，默认「上帝」）

响应：`{ "ok": true, "roomId": "AB3D", "godToken": "<32位hex>", "room": <GodView> }`
（注意：create 的响应顶层没有 `version`，首次 `/api/state` 拉一次全量。）

## 2. POST `/api/join` 入座 / 重连（玩家）

请求：`{ "room": "AB3D", "name": "张三", "token": "<已有 playerToken，可省略>" }`

- **带 `token`**：若 token 在房间内 → `{ ok:true, roomId, playerToken, seat, rejoined:true }`（任何状态都可重连，不发新座位）。
- **不带 `token`**：仅在大厅阶段可入座，分配最小空座位号。

成功：`{ ok:true, roomId, playerToken, seat }`
失败错误码：`bad_room`、`room_not_found`、`room_expired`、`name_required`、`room_locked`、`room_started`（已开局/已结束不能再新入座）、`room_full`。
（同名无 token 会新开一个座位；判断重连只看是否返回 `rejoined: true`。）

## 3. POST `/api/state` 拉取状态（上帝 / 玩家通用）

请求：`{ "room": "AB3D", "token": "<godToken 或 playerToken>", "v": 12 }`（`v` 可省略）

响应：
- 上帝：`{ ok:true, you:'god', version: 13, room: <GodView> }`
- 玩家：`{ ok:true, you:'player', version: 13, room: <PlayerView> }`
- 无变化：`{ ok:true, you:'god'|'player', unchanged:true, version: 13 }`
- 失败：`bad_request`、`room_not_found`、`room_expired`、`invalid_token`

### GodView（上帝看到全场）

```json
{
  "roomId": "AB3D", "hostName": "上帝",
  "status": "lobby | playing | finished",
  "round": 0, "phase": "lobby | night | day | over", "line": "天黑请闭眼",
  "winner": null,                       // null | "wolf" | "good"
  "maxPlayers": 12, "locked": false,
  "settings": { "auto": true, "manual": null },   // manual: {werewolf:2,seer:1,...} | null
  "board": null,                        // 发牌后: { "roles": ["werewolf",...], "counts": {"werewolf":2,...} }
  "playedAt": null, "createdAt": 0, "updatedAt": 0,
  "players": [ { "seat": 1, "name": "张三", "role": "seer", "alive": true, "joinedAt": 0 } ]
}
```

### PlayerView（玩家只看到自己身份）

```json
{
  "roomId": "AB3D", "status": "playing", "round": 1, "phase": "night", "line": "天黑请闭眼",
  "winner": null, "seat": 3, "name": "张三",
  "myRole": "seer",                     // 大厅阶段为 null；只有自己能拿到
  "alive": true, "playerCount": 6,
  "players": [ { "seat": 1, "name": "李四", "alive": true } ],
  "updatedAt": 0
}
```

## 4. POST `/api/action` 上帝操作

请求：`{ "room": "AB3D", "token": "<godToken>", "action": "<动作名>", ...参数 }`
成功响应：`{ ok:true, version: 14, room: <GodView> }`（所有 action 都带顶层 `version`）
失败错误码：`forbidden`（token 不是上帝）、`bad_request`、`room_not_found/room_expired`、`unknown_action`，以及各动作的错误：

| action | 参数 | 说明 / 专属错误 |
|---|---|---|
| `updateSettings` | `settings: { auto?:bool, manual?:{role:count}|null, maxPlayers?:int, locked?:bool, hostName?:string }` | `manual` 传 `null` 表示关闭手动板子；各角色数服务端只逐项 clamp 到 0..12（**不校验总数**，总数在 `start` 时校验）。`maxPlayers` 2..12 → `bad_max_players`，小于当前人数 → `max_players_too_small` |
| `kick` | `seat: int` | 仅大厅 → `not_lobby`；座位不存在 → `no_such_player` |
| `start`（别名 `deal`） | `roles: [roleKey...]` | 长度必须 = 当前玩家数（`roles_count_mismatch`）；人数 ≥2（`not_enough_players`）；未知角色 `unknown_role`；缺/空 `bad_roles`。成功后：随机洗牌发牌、`status=playing, locked=true, round=1, phase=night, line='天黑请闭眼', board={roles,counts}`、所有玩家 `alive=true` |
| `phase` | `phase?: string`, `round?: int`, `line?: string` | 仅 `playing` 时可用（`not_playing`）。改阶段/轮次/大字字幕（`line` 最长 60 字符，会同步到玩家端 ticker） |
| `mark` | `seat: int`, `alive: bool` | 标记存活/出局（任何非大厅状态都可用）；座位不存在 `no_such_player` |
| `finish` | `winner: "wolf" \| "good"` | `bad_winner`；置 `status=finished, phase=over, line=胜方文案` |
| `reset` | 无 | 回大厅：`status=lobby, locked=false, round=0, phase=lobby, line='', winner=null, board=null`，所有玩家 `role=null, alive=true`（**保留玩家与 token**） |

---

## 5. 流程语义（客户端怎么配合）

1. **大厅**：玩家只入座；上帝随时 `updateSettings` 调 `locked/maxPlayers/板子`。自动板子由客户端按人数算（见 `js/roles.js` 的预设表），手动板子也由上帝端算好 `roles[]` 传给 `start`。
2. **发牌**：`start` → 玩家端发现 `myRole` 变化 → 正面亮 3 秒 → 自动翻到背面 → 轻触再翻。
3. **夜晚**：上帝端点「天黑请闭眼」→ 本地播狼嚎+旁白，同时 `phase {phase:'night', round, line:'天黑请闭眼'}`；之后各神职「请睁眼 / 请闭眼」→ `phase {phase:'night', line:'预言家请睁眼'}` 等（只更新字幕）。哪些神职出现由 `board.counts` 决定：
   - 任一狼角色（`werewolf`/`white_wolf_king`）→ 一组「狼人（含白狼王时显示「狼人 / 白狼王」）请睁眼/闭眼」；
   - 有 `wolf_child` → 狼孩子组（首夜选榜样）；有 `seer` → 预言家组；有 `witch` → 女巫组；有 `guard` → 守卫组。顺序：狼 → 狼孩子 → 预言家 → 女巫 → 守卫。
4. **天亮**：`phase {phase:'day', line:'天亮了'}`；倒牌播报前上帝先在座位网格点 `mark {seat, alive:false}`，再点「宣布倒牌」（本地按座位号播 `num_N` 旁白）；平安夜直接播。
5. **投票**：`phase {line:'请投票'}` → `mark` 出局 → 「宣布投票出局」播报（已在前一步「宣布倒牌」播过的座位不会重复播）；板子里有 `knight` 时，在「请发言」与「请投票」之间多一步 `phase {phase:'day', line:'骑士可发动决斗'}`。
6. **结算**：`finish {winner}` → 玩家端显示结算横幅（不暴露他人身份）；`reset` 回大厅。`restart` 只是用 `board.roles` 再调一次 `start`。

> 玩家端**没有**投票/标记接口：V1 所有写操作只有上帝 token 能做（`forbidden` 拦截）。

## 6. 错误码速查

`bad_request` `bad_room` `room_not_found` `room_expired` `room_started` `room_locked` `room_full`
`name_required` `invalid_token` `forbidden` `bad_max_players` `max_players_too_small`
`not_enough_players` `roles_count_mismatch` `unknown_role` `bad_roles` `not_playing` `not_lobby`
`bad_winner` `no_such_player` `unknown_action` `internal_error` `create_failed`

## 7. 静态资源约定（Flutter 可直接复用）

- 卡面：`assets/cards/<roleKey>.webp`（另有 `back.webp` 卡背），720 宽竖版。
- 文本：角色中文名 / 英文名 / 一句话简介见 `js/roles.js` 的 `ROLES`。
- 声音：`assets/audio/narrator/<name>.mp3`（35 条克隆音色旁白）、`assets/audio/sfx/<name>.mp3`（8 个音效），清单见 `js/audio.js` 的 `NARR_NAMES` / `SFX_NAMES`。
- 二维码：上帝端把 `https://jingw-ui.github.io/Games/werewolf/play.html?room=<roomId>` 编成二维码即可（本地库 `qrcode-generator`）。