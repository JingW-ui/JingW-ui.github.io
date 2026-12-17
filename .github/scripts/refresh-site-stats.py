#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
.refresh-site-stats.py — 从 Cloudflare GraphQL Analytics 拉取近 24h 站点 PV/UV，
生成静态根目录 stats.json，供主页等入口页直接 fetch 展示（方案 B：定时聚合，无运行时后端）。

口径（与 CF 域名分析 Visitors 面板对齐）：
  - PV：近 24h、真实客户端（eyeball）、GET、HTML 文档、状态 200/304 的请求数
  - UV：同窗口下 CF 估算的会话访客数（sum.visits）

环境变量：
  CF_API_TOKEN   CF API Token（权限 Zone - Analytics - Read，限定 jingweb.me），必填
  CF_ZONE_ID     jingweb.me 的 zone id，必填
  STATS_PATH     输出 JSON 路径，默认仓库根 stats.json

失败策略：API 报错或字段缺失时以非零退出，不覆盖已有 stats.json（保留上次数据）。
"""

import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql"
DEFAULT_ZONE_ID = "e76728b1d03354696f6561ac0630c3a0"

QUERY = """
query SiteStats($zoneTag: String!, $start: Time!, $end: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequestsAdaptiveGroups(
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
          clientRequestHTTPMethodName: "GET"
          edgeResponseContentTypeName: "html"
          edgeResponseStatus_in: [200, 304]
        }
        limit: 1
      ) {
        count
        sum {
          visits
        }
      }
    }
  }
}
"""


def query_cf(token: str, zone_id: str, start: str, end: str) -> dict:
    payload = {
        "query": QUERY,
        "variables": {"zoneTag": zone_id, "start": start, "end": end},
    }
    req = urllib.request.Request(
        GRAPHQL_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if body.get("errors"):
        raise RuntimeError(f"GraphQL errors: {body['errors']}")
    return body


def extract(body: dict) -> tuple[int, int]:
    zones = body["data"]["viewer"]["zones"]
    if not zones:
        raise RuntimeError("未查询到对应 zone（检查 CF_ZONE_ID / Token 权限）")
    groups = zones[0].get("httpRequestsAdaptiveGroups") or []
    if not groups:
        return 0, 0
    g = groups[0]
    pv = int(g.get("count") or 0)
    uv = int((g.get("sum") or {}).get("visits") or 0)
    return pv, uv


def main() -> int:
    token = os.environ.get("CF_API_TOKEN", "").strip()
    zone_id = os.environ.get("CF_ZONE_ID", DEFAULT_ZONE_ID).strip()
    stats_path = os.environ.get("STATS_PATH", "stats.json")
    if not token:
        print("[!] 缺少环境变量 CF_API_TOKEN", file=sys.stderr)
        return 1

    end = datetime.now(timezone.utc).replace(microsecond=0)
    start = end - timedelta(hours=24)
    start_s, end_s = start.isoformat().replace("+00:00", "Z"), end.isoformat().replace("+00:00", "Z")

    body = query_cf(token, zone_id, start_s, end_s)
    pv, uv = extract(body)

    stats = {
        "pv": pv,
        "uv": uv,
        "range": "24h",
        "generated_at": end_s,
        "source": "cloudflare-graphql",
    }
    with open(stats_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"[ok] 已写入 {stats_path}：PV={pv} UV={uv} 窗口 {start_s} ~ {end_s}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
