# Cloudflare 免费栈实践笔记

> 背景：本项目的中继最初部署在 Cloudflare Workers，因 B 站封锁其出口段（`-412 request was banned`）而迁往阿里云函数计算。迁移过程中把这套「Pages + Workers + D1 + R2 + KV」的免费额度、真实上限和适用边界梳理了一遍，记录在此，作为本仓库今后新增小业务后端时的默认选型基线。
>
> 数据口径：2026-12，取自 Cloudflare 官方文档，额度可能调整，落地前请复核文末链接。

## 一句话结论

**静态托管无限免费，代码只在被调用时跑，存储各有一份月度小额免单。** 它不能替代云服务器（没有常驻进程、没有本地磁盘、没有系统层），但足以承载个人站点的 API 层。

## 五件套分工

| 组件 | 定位 | 类比 | 典型用途 |
|---|---|---|---|
| **Pages** | 静态站点托管 | GitHub Pages 的加速版 | 前端页面、文档、纯客户端工具 |
| **Workers** | 边缘函数（JS/TS） | 阿里云 FC 的 Web 函数 | API、webhook、代理中继、定时任务 |
| **D1** | SQLite 数据库 | 一台很小的 MySQL | 用户、记录、配置等关系数据（≤5GB） |
| **R2** | 对象存储（S3 兼容） | OSS / 七牛 | 图片、视频、导出文件，出流量不计费 |
| **KV** | 键值缓存 | Redis 的只读缓存层 | 配置下发、热点数据、结果缓存 |

## 免费额度精确表

**Workers（Free）**

| 项目 | 额度 |
|---|---|
| 请求数 | 100,000 / 天（**全账号所有 Worker 共享**，UTC 00:00 清零） |
| CPU 时间 | 10 ms / 次（**纯计算**，等待网络不计） |
| 内存 | 128 MB / isolate |
| 子请求 | 50 / 次（对 CF 自身服务 1000） |
| 同时出站连接 | 6 |
| 环境变量 | 64 个 / 5KB |
| Worker 体积 | 64 MiB（压缩后 3 MB） |
| 脚本数量 | 100 |
| Cron Triggers | 5 / 账号 |
| 日志 | 200,000 条 / 天 |

**存储服务（Free）**

| 服务 | 额度 |
|---|---|
| **KV** | 读 100,000 / 天；写、删、list 各 1,000 / 天；存储 1 GB；命名空间 1,000 |
| **D1** | 存储 5 GB（总量）；读 5,000,000 行 / 天；写 100,000 行 / 天；库 10 个（单库上限 500 MB） |
| **R2** | 存储 10 GB·月；A 类（写/删/list）100 万 / 月；B 类（读）1000 万 / 月；**出网流量 0 元** |
| **Durable Objects** | 请求 10 万 / 天；时长 13,000 GB-s / 天；SQL 读 5000 万行 / 天、写 10 万行 / 天；存储 5 GB |
| **静态资源** | **请求免费且不限**（Pages / Workers static assets） |

关键差异：**静态文件不计入 Workers 的 10 万请求**。这是「前端静态 + 后端 API」分层的核心依据——页面被刷再多次，也不会把 API 的日额度耗掉。

## 一次请求的完整链路

```
浏览器
  │ ① GET https://xxx.pages.dev/index.html
  ▼
Pages（CDN 边缘节点，命中静态文件，不计费、不跑代码）
  │ ② fetch('/api/items')  ← 只有这一步进入 Workers 计数
  ▼
Workers（隔离环境，冷启动 0，每次最多 10ms CPU）
  ├─▶ D1：env.DB.prepare('select ...').bind(id).first()
  ├─▶ KV：env.CACHE.get('config')
  └─▶ R2：env.BUCKET.get('a.png')  → 流式返回
  │ ③ 拼 JSON / 设置 CORS / 鉴权
  ▼
浏览器
```

Cron Trigger 是同一套代码的另一个入口：`export default { async scheduled(event, env) { ... } }`，每账号最多 5 个定时任务，免费档每次同样只有 10ms CPU。

## 为什么"基本永久 0 元"

三个原因叠加：

1. **静态流量不计费**。纯展示型站点的账单恒为 0。
2. **10ms CPU 用不满**。官方统计平均每次请求只消耗约 2.2ms；中继类业务 90% 时间在 `await fetch()`，等待期间不烧 CPU，真正耗时的只有 JSON 解析与签名字符串处理。
3. **额度相对个人站是天文数字**。一个每天 500 次 API 调用、读 2000 行数据的站：Workers 用掉 0.5%，D1 读用掉 0.04%。

算账示例（假设中等流量个人站）：

| 月度用量 | 消耗比例 | 费用 |
|---|---|---|
| API 15,000 次（500/天） | 15% of 10 万/天 | ¥0 |
| D1 读 60,000 行 | 1.2% of 500 万/天 | ¥0 |
| R2 读 20,000 次 + 存 2 GB | 0.2% / 20% | ¥0 |
| 静态页面 100 万 PV | 不计数 | ¥0 |

真正的成本拐点是「被刷」和「重计算」，不是「用户变多」。

## 七个真实的坑

### 1. 10ms CPU 是硬墙 —— 报 `1102`

不是网络超时，而是代码本身的计算时间。转发请求、读库拼 JSON 很安全；图片压缩、PDF 生成、解析 10MB JSON、跑正则地毯式清洗一定会撞墙，返回 `Worker exceeded resource limits`。

规避：重活拆成多次请求、丢给外部服务、或升级 Paid（$5/月，CPU 提到 30 秒，可调至 5 分钟）。**升级前请先评估是否真的需要。**

### 2. 10 万/天是全账号共享 —— 报 `1027`

打满后当天所有 Worker 返回 `1027`，到 UTC 零点才恢复。国内业务注意：UTC 零点 = 北京时间 08:00，即**每天早上 8 点清零**，不是自然日。

规避：路由设置 fail open（绕过 Worker 直接回源）/ fail closed（安全敏感场景）；给 API 加 IP 维度限流；静态与 API 分开部署，静态不受影响。

### 3. 子请求上限 50 —— 一次请求不能扇出太多

一次 Worker 调用里 `fetch` + 各种 binding 调用合计 50 次（对 CF 自身服务 1000 次）。批量聚合类接口（一次拉 100 个源）会直接失败。

规避：客户端分批、用 `Promise.all` 控制在 50 以内、或用 `waitUntil` 异步补数据。

### 4. D1 是 SQLite，不是 MySQL 集群

单库 ≤500 MB、**单库串行执行查询**、无水平扩展、跨大洲读有几十毫秒延迟。单查询 1ms 时约 1000 QPS，单查询 100ms 时只剩 10 QPS。

规避：读写分离思路——热数据进 KV，历史数据留 D1；分库按业务切（免费 10 个库）；需要强并发写就换 Neon/Supabase 免费 Postgres。

### 5. KV 是最终一致 + 每天只准写 1000 次

同一 key 约 1 次写/秒，跨地域读可能读到旧值。**不能当访问计数器、在线人数、库存扣减。**

规避：强一致计数与协同状态用 Durable Objects；KV 只做"读多写少"的配置和缓存。

### 6. R2 免费，但要先"开通订阅"

需要在 Dashboard 填支付方式才能启用 R2 产品，额度内不扣费，但这是唯一一个需要绑卡的产品。超过 10GB 后 $0.015/GB·月。

规避：大文件（模型权重、原始视频）不要进仓库，也不要长期堆在 R2；用生命周期规则清理。

### 7. Pages 有构建配额

免费档每月 500 次构建、单次构建超 20 分钟被终止、单项目 2 万文件、单文件 25 MB、账号 100 个项目。

规避：前端仓库不要把大二进制提交进去；频繁提交会烧构建次数，本地先验证再 push。

## 国内 vs 海外：什么时候不能用 CF

| 场景 | 选择 | 理由 |
|---|---|---|
| 抓取国内站点数据（B 站、微博、小红书） | **阿里云 FC / 国内 VPS** | CF 出口 IP 段被国内大站整体封禁，本项目实测 `-412 request was banned` |
| 面向国内用户的高频 API | 国内机房，或 CF + 国内 CDN 回源 | CF 免费网络走境外节点，国内 100–300ms 且抖动明显 |
| 面向海外用户 / 海外数据源 | **CF 全家桶** | 全球边缘节点，延迟低，额度免费 |
| 纯静态展示（无后端） | **CF Pages** 或 GitHub Pages | 两者都免费；Pages 国内可达性通常更好 |
| 重计算（图像、音视频、推理） | 自建服务器 / 云函数 | 10ms CPU 不可能 |
| 需要常驻进程、WebSocket 长连接、本地磁盘 | **自建服务器 / FC** | Workers 无状态、无磁盘、无常驻 |

## 阿里云 FC → Cloudflare Workers 迁移对照

| FC 概念 | Workers 对应 | 备注 |
|---|---|---|
| Web 函数（`node server.js` + 端口 9000） | `export default { fetch(req, env) }` | 不需要 HTTP server，直接处理 Request/Response |
| 上传 ZIP / 控制台配置 | `wrangler deploy` | 版本化、可回滚、有预发环境 |
| 环境变量 | `wrangler secret put` / `[vars]` | 上限 64 个、单个 5KB |
| 函数超时 120s | 10ms CPU（挂起等待不计） | 长任务必须重构 |
| 临时磁盘 10GB（实例回收即失） | **无**，改用 R2 | 无状态是硬约束 |
| 实例内存缓存 | KV | 最终一致 |
| 并发 1–200 / 单地域 300 实例 | 自动弹性，无并发上限 | 但受 10 万/天总量约束 |
| 每小时 0.01 元保底 | 无保底，免费档真 0 元 | 这是 CF 最大的体感优势 |
| 日志（SLS） | `wrangler tail` / Dashboard Logs | 20 万条/天 |

结论：**中继类代码（透传 + 签名 + 少量 JSON 处理）可以直接平移**；带本地缓存、定时预热、文件落盘的代码必须重写。

## 落地步骤

```bash
# 1. 安装并登录（免费档无需绑卡）
npm i -g wrangler
wrangler login

# 2. 起项目（Pages + Functions 一体）
npm create cloudflare@latest my-api -- --type=hello-world

# 3. 建库并绑定
wrangler d1 create mydb
# 将输出的 database_id 写入 wrangler.toml 的 [[d1_databases]]

# 4. 建表（本地 / 远程）
wrangler d1 execute mydb --local  --file=./schema.sql
wrangler d1 execute mydb --remote --file=./schema.sql

# 5. 部署
wrangler deploy

# 6. 实时看日志
wrangler tail
```

最小 Worker 骨架：

```js
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/items') {
      const row = await env.DB.prepare('select * from items limit 1').first();
      return Response.json(row);
    }
    return env.ASSETS.fetch(req); // 落到静态资源
  },
  async scheduled(event, env) {
    await env.DB.prepare('delete from logs where ts < ?').bind(Date.now() - 86400e3).run();
  },
};
```

## 成本护栏清单

上线前逐项确认，避免"免费"变账单：

- [ ] 没有升级到 Workers Paid（$5/月起）
- [ ] R2 已开启但只存必要文件，账单页确认用量 < 10 GB
- [ ] 没有开启 Workers AI / Vectorize / 其他按量产品
- [ ] 定时任务只有必要几个（免费档 5 个）
- [ ] API 有最基础的 IP 限流，避免被刷穿 10 万/天
- [ ] 监控邮件已开，Dashboard 里设了花费提醒
- [ ] 域名解析托管在 CF（自定义域必需，也影响 CDN 生效）

## 参考链接

- Workers 定价与额度：<https://developers.cloudflare.com/workers/platform/pricing/>
- Workers 平台限制：<https://developers.cloudflare.com/workers/platform/limits/>
- 全套产品价格页：<https://www.cloudflare.com/plans/developer-platform-pricing/>
- R2 定价与免费档：<https://developers.cloudflare.com/r2/pricing/>
- D1 限制：<https://developers.cloudflare.com/d1/platform/limits/>
- Pages 限制：<https://developers.cloudflare.com/pages/platform/limits/>
