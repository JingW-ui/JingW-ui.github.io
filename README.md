[English](./README.en.md) | 中文

# JingW-ui.github.io

> 纯静态个人站点：86 个在线工具、16 款免费软件（Windows / Android / 浏览器扩展）、43 个网页小游戏，全部免费、无广告、无构建——**下载源码双击即用，也可原样部署到你自己的站点**。

**在线访问**：<https://jingw-ui.github.io>

## ✨ 站点预览

<table>
  <tr><td align="center"><a href="https://jingw-ui.github.io/"><img src="docs/readme/home.webp" alt="个人主页" width="100%"></a><br><b>个人主页</b> · 全站导航 + 随机推荐</td></tr>
  <tr><td align="center"><a href="https://jingw-ui.github.io/tools/"><img src="docs/readme/tools.webp" alt="在线工具箱" width="100%"></a><br><b>在线工具箱</b> · 86 个即开即用</td></tr>
  <tr><td align="center"><a href="https://jingw-ui.github.io/Games/"><img src="docs/readme/games.webp" alt="游戏中心" width="100%"></a><br><b>游戏中心</b> · 43 个网页小游戏</td></tr>
  <tr><td align="center"><a href="https://jingw-ui.github.io/softwares/"><img src="docs/readme/softwares.webp" alt="软件下载" width="100%"></a><br><b>软件下载</b> · 16 款软件 · Windows / Android / 浏览器扩展</td></tr>
</table>

## 项目组成

| 模块 | 规模 | 说明 | 技术栈 |
|------|------|------|--------|
| [在线工具箱](https://jingw-ui.github.io/tools/) | 86 个 | 浏览器直接使用的实用小工具：图片处理、格式转换、文本与开发辅助等，免安装、免注册 | 原生 HTML / CSS / JS |
| [软件下载](https://jingw-ui.github.io/softwares/) | 16 款 | Windows 桌面 / 浏览器扩展 / Android 移动端软件发布页：软件介绍、源码仓库与 Release 下载 | Python（PySide6 / PyTorch / YOLOv8）/ Tauri / Flutter / JS |
| [游戏中心](https://jingw-ui.github.io/Games/) | 43 个 | 网页小游戏：休闲、益智、动作，打开即玩 | Canvas / 原生 JS |
| [个人主页](https://jingw-ui.github.io/) | — | 全站导航与各模块随机推荐入口 | 原生 HTML / CSS / JS |
| [简历 / 演示 / 获奖 / 幻灯片](https://jingw-ui.github.io/resume/) | 4 个模块 | resume、videos、carousel、ppt 四组静态页面 | HTML / CSS |

## 下载即用

所有工具与游戏都是即开即用的静态页面——多数是单个 `index.html`，其余也只是目录内相对引用的少量文件，无需安装依赖、无需构建：

- **本地使用**：克隆本仓库（或 GitHub Code → Download ZIP），双击各目录里的 `index.html` 即可使用——绝大多数页面离线直接可用，少数页面需通过任意本地静态服务或在线版访问；
- **部署到自己的站点**：把 `tools/`、`Games/` 目录原样放进 GitHub Pages、Vercel、Netlify、Nginx 等任意静态托管即可，零配置。

## 数据成果

| 指标 | 数据 |
|------|------|
| GitHub Stars | ![PI-MAPP](https://img.shields.io/github/stars/JingW-ui/PI-MAPP?style=flat-square&label=PI-MAPP) ![AutoTask-UI-](https://img.shields.io/github/stars/JingW-ui/AutoTask-UI-?style=flat-square&label=AutoTask-UI-) |
| 软件下载量（Releases） | ![PI-MAPP](https://img.shields.io/github/downloads/JingW-ui/PI-MAPP/total?style=flat-square&label=PI-MAPP) ![AutoTask-UI-](https://img.shields.io/github/downloads/JingW-ui/AutoTask-UI-/total?style=flat-square&label=AutoTask-UI-) ![MediScreen-Brain](https://img.shields.io/github/downloads/JingW-ui/MediScreen-Brain/total?style=flat-square&label=MediScreen-Brain) |
| B 站播放 | **30w+**（[微机原理期末复习合集](https://www.bilibili.com/video/BV1Sd4y1J7k5/) 22.7w · AutoTask 演示 1.4w · 目标检测演示 1.3w，截至 2026-10-03） |

## 技术栈

**本站页面**：![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white) ![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css&logoColor=white)（原生实现，无框架、无构建）

**发布软件**：![Python](https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=python&logoColor=white) ![PyTorch](https://img.shields.io/badge/PyTorch-EE4C2C?style=flat-square&logo=pytorch&logoColor=white) ![Qt](https://img.shields.io/badge/Qt-41CD52?style=flat-square&logo=qt&logoColor=black)（GUI 基于 PySide6，视觉模型基于 YOLOv8 / PyTorch）

**工程**：![Git](https://img.shields.io/badge/Git-F05032?style=flat-square&logo=git&logoColor=white) GitHub Pages 自动部署

## 目录结构

```
JingW-ui.github.io/
├── index.html                              # 个人主页：全站导航 + 随机推荐
├── tools/                                  # 86 个在线工具（每个工具一个子目录）
├── softwares/                              # 16 款软件（Windows / 浏览器扩展 / Android）的下载索引
├── Games/                                  # 43 个网页小游戏（每个游戏一个子目录）
├── resume/  cv/  videos/  carousel/  ppt/  # 简历 / 求职视频 / 获奖画廊 / 幻灯片
├── skills/                                 # AI Agent Skills
├── imgs/  resources/                       # 图片与公共资源
└── sitemap.xml  llms.txt  llms-full.txt  robots.txt   # SEO/GEO：站点地图 + AI 爬虫清单
```

交互式结构图：[gitdiagram.com/jingw-ui/jingw-ui.github.io](https://gitdiagram.com/jingw-ui/jingw-ui.github.io)

## 部署

- 纯静态 HTML，push 到 `main` 后 GitHub Pages 自动发布，无构建步骤；
- 面向 AI/GEO：`robots.txt` 放行模型爬虫，`llms.txt` / `llms-full.txt` 提供站点索引，整仓快速阅读见 [gitingest](https://gitingest.com/JingW-ui/JingW-ui.github.io)。

## 许可证与版权

根目录 [LICENSE](LICENSE) 为 **MIT License**，但**仅覆盖本站原创**的页面与代码。第三方收录内容与个人内容不在此列，以各目录内的 LICENSE / 页面声明为准：

- ✅ **MIT 覆盖**：个人主页、`tools/` 与 `Games/` 中本站原创的工具与游戏、玻璃态设计体系等（收录的第三方游戏除外，见下条）——可自由使用与二次开发，请保留版权声明；
- 🔎 **第三方内容**：保留各自原始许可或收录声明，例如 `Games/remake`（MIT 镜像）、`Games/operation-ironhold`（MIT）、`tools/handraw-style`（MIT 镜像）、`tools/60s`（React/MIT）、内嵌 three.js（MIT）等；`Games/smash-karts`、`Games/magic-carpet`、`Games/bait-fish` 上游未设开源许可，本站仅供学习交流，如有侵权即删；
- 🚫 **非开源内容**：`cv/`、`resume/`、`videos/`、`carousel/`、`ppt/`、`reports/`、`resources/`、`tracker/`、`imgs/` 中的个人简历、求职记录与生活照片——可在线浏览，但不属于开源内容，禁止转载、采集或用于模型训练。

---

作者背景（教育、竞赛、实习经历）见[在线简历](https://jingw-ui.github.io/resume/)。
