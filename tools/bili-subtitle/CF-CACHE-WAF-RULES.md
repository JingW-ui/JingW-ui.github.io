# Cloudflare 缓存规则与 WAF 拦截清单（jingweb.me）

> 适用站点：`https://jingweb.me`（橙云代理，源站 GitHub Pages）。
> 本清单是后台配置对照稿：规则在 CF 控制台填写，仓库代码不改动。
> 实测基线（2026-12-17）：HTML `cf-cache-status: DYNAMIC`（边缘不缓存，每次回源）；JS/CSS/图片 `max-age=14400`（4 小时）。

## 一、现状基线

| 资源类型 | 源站 Cache-Control | CF 边缘状态 | 优化方向 |
|---|---|---|---|
| HTML 页面 | `max-age=600`（10 分钟） | DYNAMIC，不缓存 | 文档类长缓存，导航类短缓存 |
| JS / CSS / 图片 | `max-age=14400`（4 小时） | MISS 后缓存 4h | 拉长到 7 天起，哈希产物 1 年 |
| `/favicon.ico` | 源站无旧文件 | 404/503 | 已补根目录 `favicon.ico` |

## 二、Cache Rule 1：文档类 HTML，Edge TTL 1 天

**入口**：Caching → Cache Rules → Create rule。
**动作**：Eligible for cache；Edge TTL 覆盖为 **1 day**；Browser TTL 跟随源站。

**匹配表达式**（低频更新的长文档/简历/报告页）：

```
(http.request.uri.path matches "^/resume/.*") or
(http.request.uri.path matches "^/reports/.*") or
(http.request.uri.path matches "^/cv/.*") or
(http.request.uri.path matches "^/ppt/.*") or
(http.request.uri.path matches "^/skills/.*") or
(http.request.uri.path matches "^/web_demos/.*") or
(http.request.uri.path matches "^/docs/.*") or
(http.request.uri.path matches "^/chen_hua_fu/.*") or
(http.request.uri.path matches "^/tracker/.*") or
(http.request.uri.path matches "^/carousel/.*") or
(http.request.uri.path matches "^/director/.*") or
(http.request.uri.path matches "^/phone/.*")
```

- 这些页面发布后极少改动，缓存命中率高。
- 改完内容若要立刻生效，去 Caching → Purge Cache 按路径刷新，不必等 TTL 过期。

## 三、Cache Rule 2：导航入口与游戏页，Edge TTL 10 分钟

**动作**：Eligible for cache；Edge TTL 覆盖为 **10 minutes**（不要长缓存，保证新增工具/游戏后导航尽快更新）。

```
(http.request.uri.path eq "/") or
(http.request.uri.path matches "^/tools/.*") or
(http.request.uri.path matches "^/Games/.*") or
(http.request.uri.path matches "^/softwares/.*") or
(http.request.uri.path matches "^/videos/.*")
```

## 四、Cache Rule 3：静态资源长 TTL

### 3.1 普通静态资源，Edge TTL 7 天

```
(http.request.uri.extension in {"js" "css" "png" "jpg" "jpeg" "svg" "webp" "gif" "woff2" "woff" "ttf" "mp3" "mp4" "webm" "ico"}) and
not (http.request.uri.path matches "/sw\.js$")
```

- `sw.js`（Service Worker）排除长缓存，否则新版 SW 推不下去。
- 无哈希文件名的 js/css 不要设 1 年，避免改文件后边缘还吐旧版。

### 3.2 带内容哈希的构建产物，Edge TTL 1 年（可选加分项）

```
http.request.uri.path matches "^/.*/assets/.*-[A-Za-z0-9_]{8}\.(js|css)$"
```

文件名自带哈希（如 `index-ne0gGHwX.js`），内容一变文件名就变，可安全长缓存并加 immutable 响应头。

## 五、WAF 规则：拦截扫描探测路径

**入口**：Security → WAF → Tools → Create custom rule。
**动作**：**Block**。
**前提**：已核实仓库内没有真实的 `.env`、`index.php`、`wp-*`、`.git/` 文件，可放心拦截。

```
(http.request.uri.path matches "^/\.env") or
(http.request.uri.path matches "^/\.git/") or
(http.request.uri.path contains "index.php") or
(http.request.uri.path matches "^/wp-") or
(http.request.uri.path contains "xmlrpc.php") or
(http.request.uri.path contains "config.php") or
(http.request.uri.path contains "vendor/.env")
```

- 拦截目的：消日志噪音、减少无效回源，不是防御定向入侵。
- 12/15–12/17 威胁数 17/28/30 属于扫描器批量探敏感文件指纹，静态站本就没有这些文件。

## 六、不要误伤的清单

- **`/vendor/` 目录是前端第三方 JS 库**（three.min.js、p5.min.js、md5.min.js 等），**禁止整段拦 `/vendor/`**；WAF 只拦 `vendor/.env` 这类具体敏感文件名。
- 规则按路径/扩展名匹配，不要按 IP 段一刀切。
- 免费版自定义规则条数有限，先配上述一条聚合 WAF 规则即可。

## 七、发版后缓存刷新

1. 推送 GitHub Pages 生效后，若前台看到旧页面/旧静态资源。
2. CF 后台 → Caching → Purge Cache：
   - 小改动：按 URL 清对应路径；
   - 大改版：Purge Everything 兜底。
3. 文档类规则 TTL 1 天，导航类 10 分钟，静态资源 7 天，过期后边缘自然回源取新版。
