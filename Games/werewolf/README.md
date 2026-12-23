# 狼人杀 · 面杀版（Werewolf Party）

给**线下面对面**面杀用的辅助网页：**每人一部手机**——玩家手机只当**身份牌**；上帝也用自己手机打开上帝端（可连蓝牙音箱出声），手机屏幕就是**提词台 + 音效控制器**。
上帝端负责展示二维码、让玩家扫码入座、自动按人数匹配板子、用「一屏一句」的提词卡带队走完「天黑请闭眼 / 各神职睁眼闭眼 / 天亮了 / 请发言 / 请投票」流程，并随时点播**克隆人声法官旁白**与**氛围音效**（狼嚎、夜晚、白天、静音）。

- 线上地址：<https://jingw-ui.github.io/Games/werewolf/>
- 上帝端：`host.html`
- 玩家端：`play.html?room=XXXX`（扫上帝手机上的二维码自动带上房间号）

> 范围：不做警长、不做发言倒计时、不做手机投票（发言/投票/发言时长由上帝现场口头主持，应用只负责提词与音效）。

---

## 一、怎么玩（现场流程）

1. **上帝**手机打开 `host.html` → 填昵称（默认「上帝」）→ 点「创建房间」。
   屏幕出现全屏二维码与 4 位房间号（链接形如 `https://jingw-ui.github.io/Games/werewolf/play.html?room=AB3D`）。
2. **玩家**手机扫码 → 填昵称 → 入座（自动分配 1–20 号座位）。上帝端实时显示已入座名单与当前板子。
3. 人数变化时**自动匹配板子**（2–20 人各有一套预设）；不满意点右上角「设置」→ 可切换「手动板子」逐角色 ± 调整（角色总数必须等于当前人数，且至少 1 狼 1 民）。
4. 点「开始游戏」：每人的手机弹出自己的身份牌——**正面亮 3 秒后自动盖回背面**；之后**轻触卡牌**可随时再次翻开查看（再点盖回）。
5. 上帝手机进入提词台：一屏一句大字提词，默认**上帝自己念完点「下一步」**；懒得念就点「播报」，由克隆音色代念（不自动跳句）。
   - 顺序按本局板子动态生成：`天黑请闭眼` → `狼人请睁眼 / 闭眼` → `狼孩子请睁眼 / 闭眼`（首夜选榜样）→ `预言家请睁眼 / 闭眼` → `女巫请睁眼 / 闭眼` → …（有守卫才出现守卫）→ `天亮了` → `请发言` → `骑士可发动决斗`（有骑士才出现）→ `请投票` → 下一步自动进入下一夜。
   - 底部固定**氛围栏**：`狼嚎`（单次叠加，不打断旁白）、`夜晚`（循环，再点关）、`白天`（循环，再点关）、`静音`；旁白响起时环境音自动压低。进入夜晚/天亮时环境音也会自动切到对应氛围。
   - 右上角「更多」：全场身份（上帝随时核对谁是什么牌）、全部卡牌、重新发牌、狼人胜利 / 好人胜利、重置房间。结算页可「下一局」（保留房间和座位直接连玩，重新洗牌发牌并回到第一夜）、重播结果或重置。
6. 断网会显示角标，轮询自动退避；提词切换不依赖网络（本地立即生效，后台重试同步），恢复后自动续上。
7. 上帝刷新页面 / 关掉重开：本地存有上帝凭证会自动恢复房间（网络不通时保留凭证并自动重试）；房间 24 小时无操作过期。玩家刷新页面同理自动重连座位。
8. 支持添加到主屏幕（PWA 全屏）：三页均带 manifest 与图标，iOS 用 Safari「添加到主屏幕」，Android 用 Chrome 菜单「安装应用 / 添加到主屏幕」。

### 自动板子（2–20 人）

| 人数 | 配置 |
|---:|---|
| 2 | 1 狼人 · 1 平民 |
| 3 | 1 狼人 · 1 预言家 · 1 平民 |
| 4 | 1 狼人 · 1 预言家 · 2 平民 |
| 5 | 2 狼人 · 1 预言家 · 2 平民 |
| 6 | 2 狼人 · 1 预言家 · 1 女巫 · 2 平民 |
| 7 | 2 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 2 平民 |
| 8 | 3 狼人 · 1 预言家 · 1 女巫 · 3 平民 |
| 9 | 3 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 3 平民 |
| 10 | 3 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 3 平民 |
| 11 | 3 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 4 平民 |
| 12 | 4 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 4 平民 |
| 13 | 4 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 5 平民 |
| 14 | 4 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 6 平民 |
| 15 | 5 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 6 平民 |
| 16 | 5 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 7 平民 |
| 17 | 5 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 8 平民 |
| 18 | 6 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 8 平民 |
| 19 | 6 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 9 平民 |
| 20 | 6 狼人 · 1 预言家 · 1 女巫 · 1 猎人 · 1 守卫 · 10 平民 |

可用角色：`werewolf 狼人`、`white_wolf_king 白狼王`、`seer 预言家`、`witch 女巫`、`hunter 猎人`、`guard 守卫`、`knight 骑士`、`wolf_child 狼孩子`、`villager 平民`。
手动板子约束：至少 1 狼、至少 1 好人、总数 = 当前人数；若含白狼王，夜晚会播「狼人 / 白狼王请睁眼」与白狼王睁眼旁白；狼孩子按简化野孩子规则：开局好人，首夜选一名榜样，榜样出局后下一夜变狼并加入狼队。

---

## 二、目录结构

```
Games/werewolf/
├─ index.html               入口页（上帝端 / 玩家端）
├─ host.html                上帝端（手机提词台）
├─ play.html                玩家手机端（身份卡）
├─ manifest.json / sw.js    PWA 安装清单与极简 Service Worker（不缓存资源）
├─ css/base.css|host.css|play.css
├─ js/
│  ├─ config.js             API 地址、站点地址、轮询间隔、亮牌时长
│  ├─ roles.js              角色表、预设板子、自动/手动配板校验、夜晚步骤生成
│  ├─ api.js                中转 API 封装（fetch + 超时）
│  ├─ audio.js              旁白/音效播放队列、环境音循环、静音
│  ├─ qrcode-generator.js   本地二维码库（MIT，见 THIRD_PARTY_NOTICES.md）
│  ├─ host.js               上帝端全部逻辑
│  └─ play.js               玩家端全部逻辑
├─ assets/
│  ├─ cards/*.webp          10 张卡牌（9 角色卡 + 卡背，暗夜黑金·奇幻厚涂）
│  └─ audio/narrator/*.mp3  35 条克隆音色法官旁白
│  └─ audio/sfx/*.mp3       8 个音效（狼嚎、夜晚、清晨、倒牌、胜利、翻牌、发牌、法槌）
├─ server/                  阿里云 FC 事件函数源码（房间中转 + Tablestore 存储）
│  ├─ index.js
│  └─ package.json
├─ docs/PROTOCOL.md         中转 API 协议（Flutter 端对接看这份）
└─ THIRD_PARTY_NOTICES.md
```

前端纯原生 HTML/CSS/JS，**无构建、无外部 CDN 依赖**，丢到任意静态托管即可。

---

## 三、中转服务（已部署，一般不用动）

- 阿里云**函数计算 FC**：函数 `werewolf-relay`（华东 1 杭州，事件函数，Node.js 16，60s 超时）
  HTTP 触发器：`https://werewolf-relay-xskskkyfad.cn-hangzhou.fcapp.run`
- 阿里云 **Tablestore**：实例 `werewolf-relay`，表 `rooms`，房间 24h 过期，已开公网访问
- 前端配置在 `js/config.js` 的 `API_BASE`。
- 昵称去重：`/api/join` 会拒绝同房间内重复昵称（忽略英文大小写），返回 `{ ok:false, error:'name_taken' }`；玩家端随机昵称撞名会自动换一个重试，手填昵称则提示「昵称已被占用」。**修改 server/index.js 后需按下方步骤重新上传部署才生效。**

### 重新部署 server

```powershell
# 1) 装依赖（已装可跳过）
cd Games/werewolf/server; npm ci
# 2) 把 index.js、package.json、node_modules 打成 zip（路径用正斜杠），在 FC 控制台「上传 ZIP 包」→「保存并部署」
#    控制台：https://fcnext.console.aliyun.com/cn-hangzhou/functions/werewolf-relay?tab=detail&section=code
```

部署备忘（踩过的坑，改服务端前必读）：

1. **回调风格**：该运行时里 `exports.handler` 必须用 `callback(null, response)` 结束，`async return` 不会被识别（会一直等到 60s 超时 502）。
2. **事件是 Buffer**：HTTP 触发器传进来的 `event` 可能是 UTF-8 Buffer/`{type:'Buffer',data:[…]}`，`handle()` 开头已统一还原成对象。
3. **Tablestore 公网**：实例默认禁止公网访问，需在控制台「网络管理 → 网络访问控制」勾选「公网(INTERNET)」，改完约 30 秒生效；否则 SDK 报 `OTSAuthFailed … ACL policies`。
4. `OPTIONS` 预检由 FC 网关直接应答（204），POST 响应自带 `Access-Control-Allow-Origin: *`。
5. 返回体把 `version` 放在**顶层**（`{ok, version, room}` / `{ok, version, unchanged:true}`），上帝端/玩家端用它做增量轮询。

---

## 四、本地调试

```powershell
# 任意静态服务器，例如
py -3 -m http.server 8123 --directory Games/werewolf
# 打开 http://localhost:8123/host.html （localhost 下二维码仍指向线上 play.html）
# 或直接打开 http://localhost:8123/play.html?room=房间号 本机模拟玩家
```

界面/逻辑改动后建议用两台设备（或两个浏览器窗口）走一遍：建房 → 入座 → 发牌（3 秒自动盖牌）→ 夜晚各角色睁闭眼 → 标出局 → 宣布倒牌 → 结算 → 重置。

---

## 五、Flutter 手机版对接

- 协议见 [`docs/PROTOCOL.md`](docs/PROTOCOL.md)：只有 4 个 POST 接口（create / join / state / action）。
- 玩家端只需：`join` 拿 `playerToken` → 轮询 `state`（带 `v`）渲染 `myRole / alive / line / status / winner`。卡面直接用 `assets/cards/<role>.webp` 或接口返回的 `R.cards` 对应静态资源。
- 上帝端（如做平板版）：完整 `godView` + 所有 `action` + 本地 `assets/audio`。
- 当前 V1 网页版保持纯静态，Flutter 版可作为独立壳同步迭代，不影响线上。

---

## 六、素材与许可

见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)：卡牌为 AI 生成（暗夜黑金·奇幻厚涂方案 A）；法官旁白用站长本人克隆音色合成；音效为 AI 生成；二维码库 qrcode-generator（MIT）。