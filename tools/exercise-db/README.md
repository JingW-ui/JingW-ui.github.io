# 练点啥呢？(健身动作数据库)

1,324 个健身动作的浏览检索工具:按**身体部位 / 器械 / 目标肌群**筛选,支持中英文搜索与显示切换(默认中文),动作缩略图经 CDN 加载。

数据源自 [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset)(MIT),裁剪后拆为两部分静态内嵌:**核心数据** exercises.js(~0.36MB,含中文名/部位/器械/肌群,首屏加载)+ **分步教程** exercise-steps.js(~1.1MB,中英双语,灯箱按需加载);动作缩略图版权 © Gym Visual,经 jsdelivr CDN 引用(多节点 fallback)并署名,未复制进仓库。

## 功能

- 🌐 默认中文显示,一键中英切换(名称/标签/组次数建议),语言偏好存 localStorage;中文名由规则翻译器生成,英文为数据原文
- 🔍 中英文搜索(动作名 / 编号)
- 🏷️ 部位芯片 + 器械 / 肌群下拉筛选
- 🖼️ 卡片画廊(懒加载缩略图,分页 150/页)
- ▶️ 动图预览:悬停卡片 → 右下角小预览;点击卡片 → 居中放大播放 + **中英分步教程**(步骤数据按需加载,页面空闲时预取);今日计划的动作 GIF 空闲自动预取(每个约 0.1MB,省流模式下跳过)
- 📅 周训计划:页面默认视图,按部位安排一周训练并自动高亮今天;推拉腿/上下肢/全身模板一键生成,单日可换一批/改目标,并给出**组数 × 次数**建议(按部位/器械规则区间),数据自动保存到 localStorage
- ✅ 月训打卡:页面处于前台时自动累计今日活跃时长,达标(默认 20 分钟,可调)自动打卡;月历 + 连续天数 + 进度条,切后台/锁屏不计,数据存 localStorage
- ⚡ Service Worker 缓存:壳层与数据 stale-while-revalidate,二次访问秒开、离线可用;GIF 不进缓存
- 🔧 CDN 多节点 fallback(fastly 优先),单节点失效自动切换

## 目录结构

```
exercise-db/
  index.html
  sw.js                       # Service Worker(stale-while-revalidate)
  scripts/build_data.py       # 数据裁剪脚本(可从 CDN 或本地重新生成)
  assets/
    data/exercises.js         # 核心数据(1324 条, ~0.36MB, 首屏加载)
    data/exercise-steps.js    # 分步教程(ES module, ~1.1MB, 灯箱按需加载)
    css/style.css             # 玻璃态设计系统
    js/config.js              # 中文词表(部位/器械/肌群)
    js/app.js                 # 检索/筛选/计划/打卡/SW 注册
```

## 重新生成数据

```bash
python scripts/build_data.py                       # 从 jsdelivr CDN 下载生成
SOURCE=/path/exercises.json python scripts/build_data.py   # 或用本地源文件
```

## 本地运行

```bash
python -m http.server 8080   # 或 npx serve
# 打开 http://localhost:8080/tools/exercise-db/
```

> 使用了 ES Module 与 CDN 媒体,需通过 HTTP 服务访问。

## 移动端素材管线

`scripts/build_app_assets.py` 把同一份数据转成 App 可直接打包的本地素材(动画 WebP / 循环 MP4 / 缩略图 / JSON + manifest),供 Flutter 版「练点啥呢」离线使用:

```bash
python scripts/build_app_assets.py --out <App 工程>/assets --formats webp,thumb --jobs 10
python scripts/build_app_assets.py --out ./app_assets --limit 24   # 抽样试跑
```

- 源数据只认本目录的 `assets/data/*.js`,不再重复抓上游元数据;
- 媒体仍从 CDN 取,GIF 缓存在 `scripts/.media_cache/`(已在 .gitignore),重跑不重复下载;
- 幂等:产物已存在则跳过,中断后重跑可续;`--force` 强制重转。
- 源 GIF 只有 180×180,手机上放大必糊。`--anim-size 256 --sharpen 0.4` 在打包时用 lanczos 放大再轻度锐化,
  等于把插值放在离线环节,比运行时 GPU 双线性明显实一些;实测动画 WebP 均 42.6 KB、缩略图 3.0 KB,1324 条约 59 MB。
  开 `--anim-size 0` 则退回源尺寸(均 32.4 KB,约 42 MB)。MP4 均 9.6 KB,约 12 MB,仅作备选。

App 端仓库不在本站内(避免被 Pages 产物打包),素材不进 git,按需本地生成。

## 中文名怎么来的

`scripts/zh_names.py` 是唯一的中文名词表(器械/体位/动作/修饰分类 + 短语优先匹配),`build_data.py` 只负责调用。两点规则:

- **语序重排**:英文是「器材+体位+动作」,中文要「体位+器材+动作」,所以 `cable seated row` → 坐姿绳索划船,而不是 绳索坐姿划船;
- **括号里的补充语**(用毛巾/凳上/健身球上/背面视角/v. 2)统一收进末尾括号。

词表改完不必重新拉上游数据,原地刷新即可:

```bash
python scripts/fix_names.py                       # 只改网页端 exercises.js
python scripts/fix_names.py --app <App 工程>       # 顺带刷新 App 的 json + manifest
```

当前覆盖:1324 条全部有中文名,仅 25 条保留 `EZ / SZ / JM` 这类健身房里通用的器材缩写。
