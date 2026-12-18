#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
refresh-site-stats.py — 从 Cloudflare GraphQL Analytics 拉取站点流量，生成静态 stats.json。

数据源：httpRequests1dGroups（未采样的日汇总数据集，实际保留窗口以接口返回为准，目前约 63 天）。
  不使用 httpRequestsAdaptiveGroups：它基于自适应抽样，免费版 sampleInterval≈10，
  返回的 count 是估算值（几乎都是 10 的倍数，低流量日误差可达数倍），不适合当展示计数。

口径（均按 UTC 自然日）：
  - daily_pv：每日 pageViews（CF 定义：content-type 为 HTML 的成功响应数），取近 35 天备查。
  - window_pv：近 30 个自然日（含今天，今天为滚动中的不完整日）pageViews 之和。
  - window_uv：近 30 个自然日每日独立访客 uniq.uniques 之和（跨天不去重，即访客人次）。
  - total_pv：CF 日汇总实际返回窗口内全部 pageViews 之和，每次重算、天然幂等（不依赖历史累计）。

环境变量：
  CF_API_TOKEN   CF API Token（权限 Zone - Analytics - Read，限定 jingweb.me），必填
  CF_ZONE_ID     可选，人工指定 Zone ID；留空则走 REST /zones?name= 兜底
  STATS_PATH     输出 JSON 路径，默认仓库根 stats.json

失败策略：API 报错或字段缺失时以非零退出，不覆盖已有 stats.json（保留上次数据）。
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

DAILY_QUERY = """
query SiteDaily($zoneTag: String!, $start: Date!, $end: Date!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequests1dGroups(
        filter: { date_geq: $start, date_lt: $end }
        limit: 400
        orderBy: [date_ASC]
      ) {
        dimensions {
          date
        }
        sum {
          pageViews
        }
        uniq {
          uniques
        }
      }
    }
  }
}
"""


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


def query_daily(token: str, zone_id: str, start: str, end: str) -> dict[str, dict[str, int]]:
    """返回 {date: {"pv": pageViews, "uv": 每日独立访客 uniques}}。"""
    body = gql_post(token, DAILY_QUERY, {"zoneTag": zone_id, "start": start, "end": end})
    zones = body["data"]["viewer"]["zones"]
    if not zones:
        raise RuntimeError("未查询到对应 zone（Zone ID 或 Token 权限异常）")
    daily: dict[str, dict[str, int]] = {}
    for row in zones[0].get("httpRequests1dGroups") or []:
        d = (row.get("dimensions") or {}).get("date")
        if not d:
            continue
        daily[d] = {
            "pv": int((row.get("sum") or {}).get("pageViews") or 0),
            "uv": int(((row.get("uniq") or {}).get("uniques")) or 0),
        }
    return daily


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

    now_utc = datetime.now(timezone.utc)
    today = now_utc.date()
    start_365 = (today - timedelta(days=364)).strftime("%Y-%m-%d")
    end = (today + timedelta(days=1)).strftime("%Y-%m-%d")
    window_start = (today - timedelta(days=29)).strftime("%Y-%m-%d")
    daily_start = (today - timedelta(days=34)).strftime("%Y-%m-%d")

    daily = query_daily(token, zone_id, start_365, end)
    if not daily:
        raise RuntimeError("httpRequests1dGroups 未返回任何数据")

    days = sorted(daily)
    total_pv = sum(daily[d]["pv"] for d in days)
    window_days = [d for d in days if d >= window_start]
    window_pv = sum(daily[d]["pv"] for d in window_days)
    window_uv = sum(daily[d]["uv"] for d in window_days)
    daily_pv = {d: daily[d]["pv"] for d in days if d >= daily_start}
    today_pv = daily.get(today.strftime("%Y-%m-%d"), {}).get("pv", 0)

    stats = {
        "window_pv": window_pv,
        "window_uv": window_uv,
        "total_pv": total_pv,
        "daily_pv": daily_pv,
        "last_sync": now_utc.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "source": "cloudflare-graphql-httpRequests1dGroups",
        "meta": {
            "pv": "pageViews（HTML 成功响应精确计数，非抽样）",
            "uv": "近30天每日独立访客之和（人次，跨天不去重）",
            "total_scope": "CF 日汇总实际返回窗口内全部 pageViews 之和",
            "total_days": len(days),
            "first_day": days[0],
            "last_day": days[-1],
            "window_days": len(window_days),
            "today_partial_pv": today_pv,
        },
    }
    with open(stats_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(
        f"[ok] 已写入 {stats_path}：近30天 PV={window_pv} 访客人次={window_uv}；"
        f"累计 PV={total_pv}；数据天数={len(days)}；今日(UTC)滚动 PV={today_pv}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
