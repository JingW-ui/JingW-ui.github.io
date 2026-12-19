# UP主解析（B站 UP 主对标分析）

输入 B 站 UP 主主页链接或 UID，拆解其合集与系列、近期投稿与爆款，并基于视频字幕统计字幕长短、语速、节奏与开场白，一键生成可交给 AI 借鉴的创作数据包。

在线地址：`https://jingw-ui.github.io/tools/bili-benchmark/`

纯静态前端 + 复用 `tools/bili-subtitle/relay-aliyun` 的阿里云 FC 中继（补设备指纹、注入登录 Cookie）。登录凭证只保存在本浏览器 localStorage。

## 功能

| 模块 | 说明 |
|---|---|
| 首屏推荐 | 未输入链接时直接展示 12 位头部 UP 主（头像、分区、粉丝数、推荐理由），可按分区筛选，点卡片直接开始解析；记录最近看过（最多 6 个）；地址栏同步 `?mid=` 可分享、可后退 |
| 账号概览 | 头像/昵称/签名/认证/等级，粉丝数、投稿总数、近期均播放、播放中位数、爆款条数（≥ 中位 2 倍）、互动率（(弹幕+评论)/播放）、更新频率 |
| 合集与系列 | 封面卡片墙（合集+系列），点开查看合集内每条视频（封面/播放/弹幕/时长/日期），可一键「用该合集做字幕分析」 |
| 近期投稿 | 最近最多 60 条投稿，可按发布/播放/弹幕/评论排序，自动标记爆款 |
| 字幕风格分析 | 字幕覆盖率、平均/中位/P90 每条字数、字数分布图、语速（字/秒）、字幕密度（条/分钟）、平均每条时长、条间停顿；每条视频前 3 句「开场白摘录」与逐条明细 |
| AI 借鉴数据包 | 一键复制或下载 Markdown：账号概况、合集、Top 8 代表作、字幕指标、开场白样本，以及一段「给 AI 的借鉴指令」模板 |

## 为什么需要登录 / 中继

- 字幕列表仅在登录后可取（`x/player/v2` 返回 `need_login_subtitle: true`）；空间投稿列表 `x/space/wbi/arc/search` 匿名会被风控（-352）。
- 浏览器跨域直连会被 B 站 WAF 拦截（Origin 头），Cloudflare Workers 出口段也被整体封禁，因此复用 `bili-subtitle` 的阿里云函数计算中继：`/bili/api/*`、`/bili/cdn?url=`、`/bili/passport/*`、`/resolve`。
- 中继只做只读转发，不落盘、不打日志；凭证只存在浏览器 localStorage。

## 批量抓字幕的风控实测（2026-12）

对单个 UP 主（登录态，真实请求：`view` → `player/v2` → 字幕 JSON CDN）：

| 节奏 | 请求量 | 结果 |
|---|---|---|
| 每条间隔 500ms（约 1 条/秒，约 3 次请求/秒） | 30 条 / ~30s | 30/30 成功，无风控 |
| 不设间隔（约 2 条/秒，约 5.5 次请求/秒） | 前 13 条 / ~7s | 第 14 条 `player/v2` 返回 HTTP 412 |

- 412 仅针对 `player/v2`，同一时间 `nav`、`view`、`arc/search` 仍为 200，登录态未失效（接口级限流，不是封号）。
- 触发后 8.4 分钟仍为 412，约 74 分钟内恢复（期间未连续探测）。字幕 CDN 全程未出问题。
- 30 条中 28 条有 AI 字幕；部分视频带多条 CC 字幕，优先取 `ai-zh`。

**因此页面的实施策略**：串行，每条视频间隔 `1200ms + 0–350ms` 随机抖动（约 0.8 条/秒，比实测安全的 1 条/秒更保守）；出现 HTTP 412 / -412 / -352 立即熔断并保留已得结果；单次最多 50 条（默认 10）；按 bvid 把字幕统计结果缓存到 localStorage，复查不重复请求。

## 数据来源（均经中继）

| 接口 | 用途 |
|---|---|
| `x/space/wbi/acc/info`（WBI + dm 指纹参数） | 昵称/头像/签名/等级/认证 |
| `x/relation/stat` | 粉丝数 |
| `x/space/wbi/arc/search`（WBI） | 近期投稿（2 页 60 条）+ 投稿总数 |
| `x/polymer/web-space/seasons_series_list` | 合集与系列卡片 |
| `x/polymer/web-space/seasons_archives_list` / `x/series/archives` | 合集/系列内视频 |
| `x/web-interface/view` | cid + 视频统计 |
| `x/player/v2` | 字幕列表（登录） |
| `/bili/cdn?url=`（字幕 JSON） | 字幕内容（仅在前端统计后丢弃，不保存全文） |

## 目录结构

```
tools/bili-benchmark/
├── index.html          页面结构
├── benchmark.css       白底黑字 + B 站粉主题样式
├── benchmark.js        数据请求 / WBI 签名 / 扫码登录 / 分析引擎 / 数据包
├── featured.js         头部 UP 主推荐快照（离线生成的头像/昵称/粉丝数/推荐语）
├── favicon.svg         B 站粉色图标
├── vendor/
│   ├── md5.min.js      WBI 签名（blueimp-md5，MIT）
│   └── qrcode.min.js   扫码登录二维码（qrcode-generator，MIT）
└── README.md
```

## 安全与隐私

- `SESSDATA` 只存本浏览器 `localStorage`（key `bili-bench-login-v1`），点击右上角头像可退出清除。
- 字幕正文只在前端内存里做统计，本地缓存只存统计结果（字数分布、语速、开场 3 句等），不上传任何服务器。
- 中继地址与 `tools/bili-subtitle` 共用；中继跨域白名单仅 `https://jingw-ui.github.io`、`https://jingweb.me` 与本机 localhost。

## 头部 UP 主推荐快照

`featured.js` 由离线脚本用匿名接口（`x/web-interface/search/type` 核验 UID → `x/space/wbi/acc/info` + `x/relation/stat` 取昵称/头像/粉丝数）一次性生成，页面首屏零请求渲染。点击卡片后由 `loadUp` 拉取实时数据，列表上的粉丝数标注为快照时间。
