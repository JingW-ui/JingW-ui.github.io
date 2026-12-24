# 狼人杀 · 面杀版 —— 第三方组件与素材说明

## 代码 / 库

| 名称 | 用途 | 许可 | 来源 |
|---|---|---|---|
| qrcode-generator 1.4.4 | 上帝端本地生成进房二维码（`js/qrcode-generator.js`，未改） | MIT（© Kazuhiko Arase） | <https://github.com/kazuhikoarase/qrcode-generator>（经 jsDelivr 下载，已本地化，无运行时 CDN 依赖） |
| tablestore（Node.js SDK 5.x） | 仅用于 `server/`（阿里云 FC 函数读写 Tablestore），不打进前端 | Apache-2.0 | npm |
| 阿里云函数计算 FC / 表格存储 Tablestore | 房间中转与存储托管 | 阿里云服务条款 | 阿里云 |

前端其余代码（`host.js / play.js / roles.js / api.js / audio.js` 及全部 CSS/HTML）为本仓库原创，遵循根目录 MIT License。
字体全部使用系统字体栈（`PingFang SC / Microsoft YaHei / Noto Sans SC` 回退），未打包字体文件。

## 美术素材

- `assets/cards/*.webp`（狼人、白狼王、预言家、女巫、猎人、守卫、骑士、狼孩子、平民、卡背，共 10 张）：**本仓库用 AI 图像生成工具原创生成**（方案 A「暗夜黑金 · 奇幻厚涂」），由本站裁切压缩为 720 宽 webp，未使用任何第三方图库、游戏截图或受版权保护的现成美术。

## 声音素材

- `assets/audio/narrator/*.mp3`（35 条法官旁白）：**用站长本人提供的参考录音做声线参考，经 AI 语音合成/转换生成**，只用于本项目流程播报。
- `assets/audio/sfx/wolf_howl.mp3`：真实狼群录音剪辑，素材来自 Freesound 作品 **“wolves.wav” by Paresh**（ID 158780，录制于华盛顿州 Wolf Haven International 狼保护中心），许可 **CC0 1.0 公有领域**（https://creativecommons.org/publicdomain/zero/1.0/）；仅做截段、轻度均衡与响度处理。
- 其余 `assets/audio/sfx/*.mp3`（7 个音效：夜晚氛围、清晨氛围、倒牌、胜利、翻牌、发牌、法槌）：**本仓库用 AI 音频生成工具原创生成**，未采样任何影视/游戏原声。

## 文本

- 角色名称与玩法术语（狼人、预言家、女巫…）为公有领域桌游通用称呼；各角色 `brief` 简介为本仓库原创撰写。