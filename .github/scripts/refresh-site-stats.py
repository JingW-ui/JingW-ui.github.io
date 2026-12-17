#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
.refresh-site-stats.py — 从 Cloudflare GraphQL Analytics 拉取站点流量，生成静态 stats.json。

口径与累加规则：
  - window_pv / window_uv：近 30 天窗口真实客户端请求数 / 会话访客数（直接展示，不累加）
    过滤仅用 datetime + requestSource=eyeball（官方示例确认合法的最小集）；
    count 为请求总数，口径略宽于纯 HTML 页面 PV，个人站点可接受。
  - total_pv：历史完整自然月 PV 累计基线，只增不减；UV 不做累计
  - last_month / last_month_pv / last_month_uv：上一完整自然月的月份标识与 PV/UV，留作对比展示
  - merged_months：内部去重记录，已并入 total_pv 的月份，防止重跑重复累加

Zone ID 自动发现：先查 Token 可见的 zones，按域名匹配 jingweb.me，避免手抄账号 ID / Zone ID 出错。
月份按 UTC+8 划分。CF 自适应数据集仅保留约 31 天，超出保留期的历史无法回填。

环境变量：
  CF_API_TOKEN   CF API Token（权限 Zone - Analytics - Read，限定 jingweb.me），必填
  CF_ZONE_ID     可选，人工指定 Zone ID；留空则按域名自动发现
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

QUERY = """
query SiteStats($zoneTag: String!, $start: Time!, $end: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequestsAdaptiveGroups(
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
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


def query_traffic(token: str, zone_id: str, start: str, end: str) -> tuple[int, int]:
    body = gql_post(token, QUERY, {"zoneTag": zone_id, "start": start, "end": end})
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


def iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def last_month_range(now_cst: datetime) -> tuple[datetime, datetime, str]:
    """返回上一完整自然月的 [起, 止)（UTC+8）与月份标识 YYYY-MM。"""
    this_first = now_cst.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    prev_first = (this_first - timedelta(days=1)).replace(day=1)
    return prev_first, this_first, prev_first.strftime("%Y-%m")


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

    # 近 30 天窗口
    w_pv, w_uv = query_traffic(token, zone_id, iso_z(window_start), iso_z(end))

    # 上一完整自然月
    prev_first, prev_last_exclusive, prev_key = last_month_range(now_cst)
    m_pv, m_uv = query_traffic(
        token, zone_id, iso_z(prev_first), iso_z(prev_last_exclusive)
    )

    prev = load_stats(stats_path)
    total_pv = int(prev.get("total_pv") or 0)
    merged = list(prev.get("merged_months") or [])

    # 上月未并入过才累加 PV（UV 不累计）；幂等防重复
    if prev_key not in merged:
        total_pv += m_pv
        merged.append(prev_key)
        # 只保留近 3 个月去重记录，避免列表膨胀
        merged = sorted(merged)[-3:]

    stats = {
        "window_pv": w_pv,
        "window_uv": w_uv,
        "total_pv": total_pv,
        "last_month": prev_key,
        "last_month_pv": m_pv,
        "last_month_uv": m_uv,
        "merged_months": merged,
        "last_sync": iso_z(end),
        "source": "cloudflare-graphql",
    }
    with open(stats_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(
        f"[ok] 已写入 {stats_path}：窗口 PV={w_pv} UV={w_uv}；"
        f"上月 {prev_key} PV={m_pv} UV={m_uv}；累计 PV={total_pv}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
