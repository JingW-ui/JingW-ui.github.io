# bilibili-up-insight（UP 主解析）

面向 B 站内容研究与个人创作分析的 Web 工具，与 Flutter Android 项目 `bilibili-up-insight` 同源。输入 B 站 UP 主主页链接、UID 或视频链接，即可拆解创作画像、合集与爆款、字幕风格，并使用字幕阅读器、本地语音识别、弹幕分析、音频音乐库与歌词、收藏夹聚合、榜单动态和 AI 借鉴数据包。

在线地址：`https://jingw-ui.github.io/tools/bili-benchmark/`（自定义域名 `https://jingweb.me/tools/bili-benchmark/` 同样可用，统一展示名为 **bilibili-up-insight**）。

纯静态前端 + 腾讯云 EdgeOne Makers 中继 `tools/bili-subtitle/relay-edgeone`（补设备指纹、注入登录 Cookie、透传带 Referer 的字幕与音频流、服务端拉字幕生成 AI 总结）。登录凭证只保存在本浏览器 `localStorage`，中继不落盘、不打日志。

## 功能（自 Android 端迁移对照）

| 模块 | 说明 | 对应移动端能力 |
|---|---|---|
| 整体布局 | 左侧固定菜单栏（UP 工作台/榜单与动态/收藏夹/音乐库/数据包 + 底部登录与设置入口），右侧主体内容；页脚始终固定在页面底部（内容少时贴视口底，内容长时跟内容走）；窄屏自动切换为顶部菜单条 | 桌面侧边栏导航 |
| UP 工作台 | 最近播放（登录后拉取 B 站账号观看历史带播放进度，未登录回退本机音乐最近播放）与历史解析 UP 主卡片（当前高亮、一键重解析、单删/清空）；账号概览（4×2 KPI 网格）、近 30 天创作画像（Top 5 与低播放已改为封面卡片网格）、近期投稿默认封面卡片网格（可切表格）与爆款倍数角标；**近 30/60 天样本不足自动扩展到一年/最近 30 条** | 创作画像 + 最近投稿封面卡片 + 观看历史 |
| 字幕阅读器（弹窗） | 分 P 选择、多语言字幕轨切换；**时间轴 / 文稿（去语气词补标点分段）/ 纯文本 / AI 总结 / 风格分析（含词云与 Top10）** 五种视图；字幕不全提示、本地缓存跳过重复拉取；SRT / TXT / 带时间 TXT / ASS 导出；AI 总结含一句话、要点、章节时间线与关键词并本地缓存（需登录，中继配置 `ZHIPU_API_KEY`） | 字幕提取五种视图、文稿模式、AI 总结、风格词云 |
| 本地转字幕 | **sherpa-onnx 单线程 WASM + SenseVoice Small int8 + Silero VAD** 在浏览器 Web Worker 本地识别，音频不上传服务器；首次从 hf-mirror 并行分块下载约 228MB 模型并缓存到 IndexedDB，后续直接读缓存；生成独立 `local-sensevoice` 字幕轨，不覆盖 B 站字幕，可用于字幕阅读器或音乐歌词 | 本地离线 ASR |
| 弹幕分析 | 按视频时长分段拉取 protobuf 弹幕（每段 6 分钟，最多 24 段 / 2.4 万条，单段失败重试，部分取样标注）；概览指标、密度峰值时段、16 桶时间分布柱状图（点击筛选）、弹幕词云与高频 Top10（点击词筛选）、关键词过滤明细；导出 XML / JSON / TXT / ASS | 弹幕分析页 |
| 音频下载 | 解析最高码率 DASH 音轨，经中继 `/bili/cdn` 携带 B 站 Referer 流式转发并支持 Range，前端带进度下载保存 `.m4a` | 音频下载 m4a |
| 音乐库与播放器 | 只收录用户主动「+音乐」的曲目（非音乐内容加入前二次确认）；全部歌曲/喜欢/最近播放分组与搜索；播放全部/随机/列表循环/单曲循环；底部常驻迷你播放条 + 全屏播放页；**同步歌词去标点与「掌声/音乐」舞台提示**：正常播放仅加粗高亮当前句，手动滑动进入灰色圆角预览条（左时间、右播放键），松手吸附不跳转，点右侧 ▶ 才跳转并恢复跟随；支持导出本地 m4a、查看字幕文稿、无字幕时用本地语音识别生成歌词 | 音乐库 + 音频播放器 + 歌词 |
| 合集批量复制与多选 | 合集详情支持多选/全选指定集数复制「标题+封面配对 / 仅封面 / 仅标题」，以及「复制给 AI」面板（全部 / 最近 10 集 / 最近 20 集 / 勾选集） | 合集详情复制面板 |
| 榜单与动态 | 新晋/涨粉榜（40 位种子实时刷新头像粉丝，本地记录追踪粉丝基线）：分区筛选、综合/涨粉快/点赞快/互动快排序、日均点赞与日均互动洞察；近期动态流（点击 UP 名直接解析） | 新晋/涨粉榜与近期动态 |
| 收藏夹聚合分析 | 拉取登录账号自建收藏夹或任意公开 `media_id`，统计总时长、平均/中位播放、UP 主集中度 Top10、时长档分布、标题词云；支持多选送字幕分析、批量加音乐、复制收藏夹分析包 | 收藏夹聚合分析 |
| AI 借鉴数据包与数据包库 | 六段式 Markdown（含给 AI 的仿写指令），支持原文/排版预览、保存到本机「数据包」库（上限 50 份，满 4 份支持搜索）、导出 `.md` | AI 借鉴数据包库 |
| 设置 | 默认字幕分析条数、收藏夹默认拉取条数；字幕/UP 投稿/AI 总结缓存与 ASR 模型缓存查看占用与清理（二次确认） | 设置页 |

## 浏览器端未迁移 / 替换的部分

- Android 原生 `MediaCodec` 解码与 `SpeechRecognizer` 系统语音识别轨：浏览器没有对应原生通道，已由 Web Audio `decodeAudioData` + `OfflineAudioContext`（16kHz 单声道重采样）+ SenseVoice WASM 方案覆盖本地转写能力。
- 移动端原生系统分享与 MediaStore 下载目录：Web 端使用标准 `<a download>` 下载 Blob 到浏览器下载目录。

## 本地运行与中继说明

- 本地开发时，用任意静态服务器以仓库根目录为根目录提供服务（例如 `http://127.0.0.1:8080/tools/bili-benchmark/`），中继 Origin 白名单已放行 `localhost` / `127.0.0.1` 端口。
- `/bili/cdn?url=` 中继白名单：`*.hdslb.com`（字幕 JSON）与 `*.bilivideo.com`（音频流，支持透传 Range、返回 `audio/mp4` inline）。修改 `tools/bili-subtitle/relay-edgeone/edge-functions/[[default]].js` 后需在腾讯云 EdgeOne Makers 项目 `bili-relay` 重新打包上传并部署。

## 目录结构

```
tools/bili-benchmark/
├── index.html              页面结构与五大页签容器
├── benchmark.css           原工作台样式
├── bili-ext.css            新迁移模块样式（弹窗、字幕、弹幕、音乐播放器、榜单、收藏夹）
├── benchmark.js            原 UP 解析 / WBI 签名 / 画像 / 字幕风格 / 数据包逻辑（已接入扩展入口）
├── bili-ext-core.js        window.BUI 核心层：模态栈、菜单、字幕多轨缓存、文稿整理、词频、音乐分类
├── bili-subtitle-ext.js    字幕阅读器五视图与 AI 总结
├── bili-danmaku.js         弹幕 protobuf 解析与分析导出
├── bili-audio.js           playurl 音轨解析与 m4a 下载
├── bili-music.js           音乐库、播放器、同步歌词（滑动预览确认跳转）
├── bili-asr-ext.js         ASR 模型分块下载/IndexedDB 缓存、音频解码与 Worker 调度
├── asr-worker.js           SenseVoice WASM + Silero VAD Worker 与字幕断句
├── bili-discover.js        新晋/涨粉榜与近期动态
├── bili-favorites.js       收藏夹聚合分析
├── bili-packs.js           主导航、数据包库、合集多选复制面板、设置中心
├── bili-workbench-cards.js 视频封面卡片组件、投稿卡片/表格切换、最近播放与历史解析卡片
├── featured.js             头部 UP 主推荐快照
├── rising.js               新晋 UP 主种子快照（来自移动端 assets/data/rising_ups.json）
├── vendor/asr/             sherpa-onnx 2.0.4 单线程 WASM 运行时 + silero_vad.onnx + tokens.txt（Apache-2.0 / MIT）
└── README.md
```


## UP 工作台第三轮结构（2026-12-27）

- 左侧 224px 固定菜单栏（UP 工作台 / 榜单与动态 / 收藏夹 / 音乐库 / 数据包 + 底部登录与设置），右侧为独立滚动主体，页脚通过 `min-height: 100vh` + flex 固定在内容底部。
- UP 工作台不再展示个人「最近播放」。首页 `#buiLandingHead`（UP主解析 + 胶囊搜索）→ `#upHistoryCard`（最近解析的 UP 主历史卡片）→ `#featuredCard`（下划线分区 tabs + `FeaturedCard` 式 UP 主卡片网格，点击直接解析）。
- 进入 UP 主后（`body.bui-mode-detail`）：
  - `#buiDetailBar`：吸顶返回 + 快捷换 UP 输入 + 刷新；
  - `#buiUpProfileWrap`：粉青渐变 Banner + 头像资料卡 + 深色四指标摘要卡（点击跳「画像」）；
  - `#buiWbtTabs`：`投稿`（`#buiWbtPanel-videos`：`#videosCard` 近期投稿在前、`#collectionsCard` 合集与系列在后）/ `画像`（`#buiWbtPanel-profile`：`#profileCard` KPI + `#monthCard` 创作画像与 Top5 封面卡）/ `分析`（`#buiWbtPanel-sub`：`#subtitleCard` 字幕风格 + `#packCard` 数据包）。
- 样式集中在 `bili-workbench-v3.css`，结构与页签控制集中在 `bili-workbench-cards.js`（`BUI.syncWbtMode` / `BUI.switchWbtTab` / `BUI.videoCardHtml`）。字幕分析等旧代码调用各卡片 `scrollIntoView` 时会先自动切到对应页签再滚动。


## 工作台第四轮：侧栏收纳与收藏夹重构（2026-12-27）

- 左侧边栏在主导航下方常驻两个紧凑模块：
  - `历史播放`（`#sbHistoryCard`）：登录后通过 `x/web-interface/history/cursor` 同步 B 站账号观看历史与进度条（未登录回退本机音乐库最近播放记录），点击条目打开 B 站视频，悬停缩略图点「字幕」直接提取字幕，右上角 `↻` 手动刷新。
  - `最近解析`（`#upHistoryCard` 移入 `.bui-sidebar`）：最近解析过的 UP 主紧凑头像列表，当前解析中的 UP 高亮，支持单删与清空，跨页签保持可见。
- UP 主解析主页主体只保留「头部 UP 主」一个组件（`#featuredCard`），原大 hero 头与独立最近解析卡已移除；搜索框 `#upInput` / `#queryBtn` 内聚在该卡片头部右侧。
- 收藏夹页（`bili-favorites.js`）：
  - 收藏夹以封面网格卡片展示（`auto-fill` 固定卡片宽度，选中粉边高亮），登录进入时自动打开第一个收藏夹；
  - 支持紧凑的公开 `media_id` 解析栏；
  - 上方为 4 项摘要条，聚合画像（UP 主集中度、时长分布、标题词云与导出按钮）默认折叠，点「查看聚合画像」展开；
  - 视频用与近期投稿一致的封面卡片网格展示（底部显示 UP 主，支持排序胶囊与搜索），失效视频灰显并标「已失效」；
  - 「多选」进入勾选模式（点卡片任意非按钮处切换勾选，不触发链接跳转），底部悬浮批量操作条支持字幕分析、+音乐、复制标题+封面；无已解析 UP 时也可通过 `bui-mode-sub-standalone` 直接打开字幕分析面板。
