# relay-edgeone —— 腾讯云 EdgeOne Makers（Edge Functions）中继

B站字幕提取工具的长期免费后端，替代 `relay-aliyun`（阿里云函数计算 FC）。

## 为什么换到 EdgeOne

- Cloudflare Workers 出口 IP 被 B 站 WAF 封锁（`-412 request was banned`）。
- 阿里云 FC 免费额度用完后会按量计费。
- 腾讯云 EdgeOne Makers 免费版长期有效，提供 Edge Functions、自定义域名与免费 HTTPS 证书；海外区域无需 ICP 备案。

## 部署

1. 腾讯云 EdgeOne Makers 新建项目，加速区域选择「全球可用区（不含中国大陆）」。
2. 直接上传本目录（需打包为 ZIP，ZIP 内路径使用 `/`，不能包含反斜杠）：
   - `index.html`
   - `edge-functions/[[default]].js`
3. 项目「域名管理」添加自定义域名，按提示在 DNS 服务商添加：
   - 归属验证 TXT：`edgeonereclaim.<子域名>` = 控制台给出的值
   - CNAME：`<子域名>` → 控制台给出的 `*.pages.dnsoe*.com`（关闭其他平台的橙色云朵代理，保持 DNS only）
4. HTTPS 配置选择「申请免费证书 → 自动验证」。
5. 项目设置 → 环境变量添加 `ZHIPU_API_KEY`（智谱 bigmodel.cn，GLM-4-Flash 免费）后重新部署

## 路由

与 `../relay-aliyun/README.md` 一致：

| 路由 | 用途 |
|---|---|
| `/bili/api/*` | 透传 api.bilibili.com（GET/POST） |
| `/bili/passport/*` | 透传 passport.bilibili.com（扫码登录） |
| `/bili/cdn?url=` | 字幕 JSON（`*.hdslb.com`）或音频流（`*.bilivideo.com`，支持 Range） |
| `/resolve?url=` | b23.tv 短链解析 |
| `/ai/summary` | POST，服务端拉字幕并调 GLM-4-Flash 生成结构化总结（本地轨支持 `cues`，可用 `ZHIPU_MODEL` 覆盖模型） |
| `/debug/fp` | 设备指纹引导状态 |
| `/debug/upstream?host=` | 上游连通性调试 |

## 访问控制

- Origin 白名单：仅允许 `jingw-ui.github.io` / `jingweb.me` / localhost / file://(null)；其他来源返回 403，不下发 CORS 头。
- `/ai/summary` 强制 B 站登录态校验，按 Cookie 哈希缓存 10 分钟。
- 软限流：每 IP 10 次/时、50 次/日；全局 300 次/日（实例级，冷启动重置）。

## 目录结构

```
relay-edgeone/
├── index.html
├── README.md
└── edge-functions/
    └── [[default]].js
```