#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
.refresh-site-stats.py — 从 Cloudflare GraphQL Analytics 拉取站点流量，生成静态 stats.json。

口径与累加规则（CF 自适应数据集仅保留约 31 天，单次查询跨度上限约 30 天）：
  - window_pv / window_uv：近 30 天窗口的页面 PV / 会话访客数（直接展示，不累加）
    过滤：requestSource=eyeball + GET + text/html + 200/304，即真实客户端页面请求。
  - total_pv：按完整自然天增量累计的 PV 基线，只增不减；UV 跨天重复，不做累计。
    当天（UTC+8）数据仍在滚动，不并入；昨天及之前的完整天，按日期去重后并入。
  - daily_pv：近 30 天每日 PV 备查；merged_days 为已并入日期，防重跑重复累加。

说明：CF 只留约 31 天历史，更早的请求无法回填；累计基线从接入后保留窗内的完整天起算。

环境变量：
  CF_API_TOKEN   CF API Token（权限 Zone - Analytics - Read，限定 jingweb.me），必填
  CF_ZONE_ID     可选，人工指定 Zone ID；留空则走 REST /zones?name= 兜底
  STATS_PATH     输出 JSON 路径，默认仓库根 stats.json

失败策略：API 报错或字段缺失时以非零退出，不覆盖已有 stats.json（保留上次基线）。
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql"
ZONES_URL = "https://api.cloudflare.com/client/v4/zones"
TARGET_DOMAIN = "jingweb.me"
CST = timezone(timedelta(hours=8))

# 页面请求口径：真实客户端 + GET + HTML + 成功响应
PAGE_FILTER = (
    'requestSource: "eyeball", '
    'clientRequestHTTPMethodName: "GET", '
    'edgeResponseContentTypeName: "html", '
    'edgeResponseStatus_in: [200, 304]'
)

WINDOW_QUERY = """
query SiteStats($zoneTag: String!, $start: Time!, $end: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequestsAdaptiveGroups(
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          %s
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
""" % PAGE_FILTER

DAILY_QUERY = """
query SiteDaily($zoneTag: String!, $start: Time!, $end: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequestsAdaptiveGroups(
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          %s
        }
        limit: 50
      ) {
        dimensions {
          date
        }
        count
      }
    }
  }
}
""" % PAGE_FILTER


def gql_post(token: str, query: str, variables: dict) -> dict:
    payload = {"query": query, "variables": variables}
    req = urllib.request.Request(
        GRAPHQL_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"CF HTTP {e.code}: {detail}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"网络请求失败: {e}") from e
    if body.get("errors"):
        raise RuntimeError(f"GraphQL errors: {json.dumps(body['errors'], ensure_ascii=False)}")
    return body


def discover_zone_rest(token: str, name: str) -> tuple[str, str]:
    """REST 兜底：按域名查 Zone ID。需 Token 具备 Zone:Read，否则报错提示手动填写。"""
    url = f"{ZONES_URL}?name={urllib.parse.quote(name)}"
    req = urllib.request.Request(
        url, headers={"Authorization": f"Bearer {token}"}, method="GET"
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"REST /zones HTTP {e.code}: {detail}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"网络请求失败: {e}") from e
    if not body.get("success"):
        raise RuntimeError(f"REST /zones 失败: {json.dumps(body.get('errors'), ensure_ascii=False)}")
    result = body.get("result") or []
    if not result:
        raise RuntimeError(
            f"REST 未返回 {name}；请在 CF 概览页右侧 API 区复制 Zone ID，填入环境变量 CF_ZONE_ID"
        )
    zone = result[0]
    return zone["id"], zone["name"]


def query_window(token: str, zone_id: str, start: str, end: str) -> tuple[int, int]:
    body = gql_post(token, WINDOW_QUERY, {"zoneTag": zone_id, "start": start, "end": end})
    zones = body["data"]["viewer"]["zones"]
    if not zones:
        raise RuntimeError("未查询到对应 zone（Zone ID 或 Token 权限异常）")
    groups = zones[0].get("httpRequestsAdaptiveGroups") or []
    if not groups:
        return 0, 0
    g = groups[0]
    pv = int(g.get("count") or 0)
    uv = int((g.get("sum") or {}).get("visits") or 0)
    return pv, uv


def query_daily(token: str, zone_id: str, start: str, end: str) -> dict[str, int]:
    body = gql_post(token, DAILY_QUERY, {"zoneTag": zone_id, "start": start, "end": end})
    zones = body["data"]["viewer"]["zones"]
    if not zones:
        return {}
    daily: dict[str, int] = {}
    for row in zones[0].get("httpRequestsAdaptiveGroups") or []:
        d = (row.get("dimensions") or {}).get("date")
        if d:
            daily[d] = int(row.get("count") or 0)
    return daily


def iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def load_stats(path: str) -> dict:
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError):
        return {}


def main() -> int:
    token = os.environ.get("CF_API_TOKEN", "").strip()
    configured_zone = os.environ.get("CF_ZONE_ID", "").strip()
    stats_path = os.environ.get("STATS_PATH", "stats.json")
    if not token:
        print("[!] 缺少环境变量 CF_API_TOKEN", file=sys.stderr)
        return 1

    zone_id = configured_zone
    if zone_id:
        zone_name = TARGET_DOMAIN
    else:
        zone_id, zone_name = discover_zone_rest(token, TARGET_DOMAIN)
    print(f"[zone] 站点={zone_name} id={zone_id}")

    now_cst = datetime.now(CST)
    end = now_cst.astimezone(timezone.utc).replace(microsecond=0)
    window_start = end - timedelta(days=30)
    today_cst = now_cst.strftime("%Y-%m-%d")

    # 近 30 天窗口展示值
    w_pv, w_uv = query_window(token, zone_id, iso_z(window_start), iso_z(end))

    # 近 30 天每日 PV（用于累计增量）
    daily_pv = query_daily(token, zone_id, iso_z(window_start), iso_z(end))

    prev = load_stats(stats_path)
    total_pv = int(prev.get("total_pv") or 0)
    merged = list(prev.get("merged_days") or [])

    # 并入昨天及之前的完整天；当天不并入（仍在滚动），按日期去重防重复
    for d, pv in sorted(daily_pv.items()):
        if d < today_cst and d not in merged:
            total_pv += pv
            merged.append(d)
    merged = sorted(merged)[-35:]

    stats = {
        "window_pv": w_pv,
        "window_uv": w_uv,
        "total_pv": total_pv,
        "daily_pv": dict(sorted(daily_pv.items())[-35:]),
        "merged_days": merged,
        "last_sync": iso_z(end),
        "source": "cloudflare-graphql",
    }
    with open(stats_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(
        f"[ok] 已写入 {stats_path}：窗口 PV={w_pv} UV={w_uv}；"
        f"累计 PV={total_pv}；并入天数={len(merged)}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
