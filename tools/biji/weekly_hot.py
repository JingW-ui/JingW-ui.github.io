#!/usr/bin/env python3
"""Fetch daily hot topics and update the weekly hot note in tools/biji/index.html.

Usage:
  python tools/biji/weekly_hot.py update
  python tools/biji/weekly_hot.py update --dry-run --preview-out preview.html

The script is designed for a Monday-Friday schedule:
- Monday creates a new weekly note in DEFAULT_NOTES.
- Tuesday-Friday updates the same weekly note and increments its rev.
- Each day's snapshot is stored in tools/biji/data/weekly-hot/<week-start>.json.
- The generated note is self-contained HTML with Mon-Fri tabs (pure CSS).
"""
from __future__ import annotations

import argparse
import html
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

CN_TZ = timezone(timedelta(hours=8))
WEEKDAYS = ["周一", "周二", "周三", "周四", "周五"]
WEEKDAY_SHORT = ["一", "二", "三", "四", "五"]
PLATFORM_ORDER = ["weibo", "zhihu", "douyin", "toutiao", "bili"]
PLATFORM_LABELS = {
    "weibo": ("微博", "热搜"),
    "zhihu": ("知乎", "热榜"),
    "douyin": ("抖音", "热搜"),
    "toutiao": ("头条", "热搜"),
    "bili": ("B 站", "热搜"),
}
BASES = ["https://60s.b23.run/v2", "https://60s.viki.moe/v2"]
BILI_FALLBACK = "https://app.bilibili.com/x/v2/search/trending/ranking?limit=30"
BRIEF_LIMIT = 5
PLATFORM_LIMIT = 3
GITHUB_LIMIT = 5
GITHUB_DAYS = 7
GITHUB_API = "https://api.github.com/search/repositories"
NOTE_ID = "weekly-hot-note"
ROOT = Path(__file__).resolve().parents[2]
BIJI_HTML = ROOT / "tools" / "biji" / "index.html"
DATA_DIR = ROOT / "tools" / "biji" / "data" / "weekly-hot"


def e(value) -> str:
    return html.escape(str(value), quote=True)


def fmt_heat(value) -> str:
    if value is None or value == "":
        return ""
    if isinstance(value, (int, float)):
        n = float(value)
        if n >= 1e8:
            return f"{n / 1e8:.1f}亿"
        if n >= 1e4:
            return f"{n / 1e4:.1f}万"
        return str(int(n))
    return str(value).replace("热度", "").strip()


def fmt_stars(value) -> str:
    try:
        return f"{int(value):,}"
    except (TypeError, ValueError):
        return str(value or "")


def http_json(url: str, headers: dict | None = None, timeout: int = 25):
    req_headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
        "Accept": "application/json,text/plain,*/*",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
    return json.loads(raw.decode("utf-8", "replace"))


def fetch_from_bases(path: str):
    errors = []
    for base in BASES:
        for attempt in range(2):
            try:
                payload = http_json(base + path)
                if isinstance(payload, dict) and payload.get("data") is not None:
                    return payload["data"]
                errors.append(f"{base} 返回空数据")
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{base} {type(exc).__name__}")
            time.sleep(0.4 + attempt * 0.6)
    raise RuntimeError("；".join(errors[-4:]))


def clean_item(title, heat="", link="") -> dict | None:
    text = re.sub(r"\s+", " ", html.unescape(str(title or ""))).strip()
    if not text:
        return None
    url = str(link or "").strip()
    if not re.match(r"^https?://", url, re.I):
        url = ""
    return {"title": text, "heat": fmt_heat(heat), "link": url}


def fetch_60s_brief() -> list[dict]:
    data = fetch_from_bases("/60s")
    news = data.get("news") if isinstance(data, dict) else None
    out = []
    for raw in (news or [])[:BRIEF_LIMIT]:
        item = clean_item(raw)
        if item:
            out.append(item)
    if not out:
        raise RuntimeError("60s 日报为空")
    return out


def fetch_platform(source: str) -> tuple[list[dict], list[str]]:
    notes = []
    if source == "bili":
        try:
            data = fetch_from_bases("/bili")
            raw_items = data if isinstance(data, list) else []
            out = []
            for raw in raw_items[:PLATFORM_LIMIT]:
                if isinstance(raw, dict):
                    item = clean_item(raw.get("title") or raw.get("keyword") or raw.get("show_name"))
                    if item:
                        out.append(item)
            if out:
                return out, notes
        except Exception:  # noqa: BLE001
            pass
        try:
            payload = http_json(BILI_FALLBACK, headers={"Referer": "https://www.bilibili.com/"})
            raw_items = ((payload or {}).get("data") or {}).get("list") or []
            out = []
            for raw in raw_items[:PLATFORM_LIMIT]:
                if isinstance(raw, dict):
                    item = clean_item(raw.get("keyword") or raw.get("show_name"))
                    if item:
                        out.append(item)
            if out:
                return out, notes
            raise RuntimeError("B站公开热搜为空")
        except Exception as exc:  # noqa: BLE001
            notes.append(f"B站接口暂不可用（{type(exc).__name__}）")
            return [], notes

    data = fetch_from_bases(f"/{source}")
    raw_items = data if isinstance(data, list) else []
    out = []
    for raw in raw_items[:PLATFORM_LIMIT]:
        if not isinstance(raw, dict):
            continue
        if source == "zhihu":
            heat = raw.get("hot_value_desc") or raw.get("hot_value") or ""
        else:
            heat = raw.get("hot_value") or raw.get("hot_value_desc") or ""
        item = clean_item(raw.get("title"), heat, raw.get("link") or "")
        if item:
            out.append(item)
    if not out:
        notes.append(f"{PLATFORM_LABELS[source][0]}接口暂不可用（空列表）")
    return out, notes


def http_text(url: str, headers: dict | None = None, timeout: int = 15) -> str:
    req_headers = {"User-Agent": "Mozilla/5.0 (compatible; JingW-Site/1.0)"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def strip_markdown(text: str) -> str:
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"<script.*?</script>|<style.*?</style>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"^[ \t]*[#>=\-\*_~|]+[ \t]*", " ", text, flags=re.M)
    text = html.unescape(text)
    text = re.sub(r"[`*_~|]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def fetch_github_readme(full_name: str) -> str:
    for filename in ("README.md", "readme.md", "README.markdown", "README.rst", "README.txt"):
        try:
            return http_text(f"https://raw.githubusercontent.com/{full_name}/HEAD/{filename}", timeout=12)
        except Exception:  # noqa: BLE001
            continue
    return ""


def fetch_github_author(owner: str, fallback_type: str = "User") -> dict:
    author = {"login": owner, "name": owner, "bio": "", "type": fallback_type}
    try:
        page = http_text(f"https://github.com/{owner}", headers={"Accept": "text/html"}, timeout=12)
    except Exception:  # noqa: BLE001
        return author
    m = re.search(r"<title>(.*?)</title>", page, re.S | re.I)
    if m:
        title = re.sub(r"\s*·\s*GitHub\s*$", "", html.unescape(m.group(1)).strip())
        pair = re.match(r"(.+?)\s+\((.+?)\)$", title)
        if pair:
            author["login"] = pair.group(1).strip()
            author["name"] = pair.group(2).strip()
        elif title and "GitHub" not in title:
            author["name"] = title
    d = re.search(r'<meta name="description" content="([^"]*)"', page, re.S | re.I)
    if d:
        desc = html.unescape(d.group(1)).strip()
        desc = re.sub(r"\s+-\s+" + re.escape(owner) + r"$", "", desc).strip()
        if desc and "repositories available" not in desc and not desc.startswith("Contribute to"):
            author["bio"] = desc
    return author


GITHUB_TECH_HINTS = [
    "Mygo", "Node.js", "React", "Vue", "Next.js", "Tauri", "Electron", "Flutter",
    "SwiftUI", "Jetpack Compose", "SQLite", "PostgreSQL", "MySQL", "Redis", "Docker",
    "Kubernetes", "Playwright", "Puppeteer", "Selenium", "MetalRT", "wgpu", "FFmpeg",
    "OpenPBR", "OCIO", "WebAssembly", "WASI", "PyTorch", "TensorFlow", "MCP",
]


def detect_github_tech(language: str, text: str) -> list[str]:
    stack = []
    if language:
        stack.append(language)
    lower = text.lower()
    for token in GITHUB_TECH_HINTS:
        pattern = r"(?<![A-Za-z0-9])" + re.escape(token.lower()) + r"(?![A-Za-z0-9])"
        if not re.search(pattern, lower):
            continue
        if any(x.lower() == token.lower() for x in stack):
            continue
        stack.append(token)
        if len(stack) >= 4:
            break
    return stack


def build_auto_repo_summary(desc: str, readme: str, author: dict, language: str, owner_type: str) -> tuple[str, list[str]]:
    clean_desc = re.sub(r"\s+", " ", desc or "").strip()
    readme_text = strip_markdown(readme or "")
    if not clean_desc and readme_text:
        for sentence in re.split(r"(?<=[.!?。！？])\s+", readme_text):
            if len(sentence) >= 24:
                clean_desc = sentence.strip()
                break
    stack = detect_github_tech(language, f"{clean_desc} {readme_text[:12000]}")
    tech = "、".join(stack) if stack else "主流技术栈"
    login = author.get("login") or "unknown"
    name = author.get("name") or login
    kind = "团队/组织" if owner_type == "Organization" else "个人开发者"
    who = f"{name}（@{login}，{kind}）" if name and name.lower() != login.lower() else f"@{login}（{kind}）"
    if not clean_desc:
        clean_desc = "项目功能详见仓库 README"
    clean_desc = clean_desc.rstrip("。.!！?？ ")
    summary = f"{who}的 {tech} 项目：{clean_desc}。"
    return summary, stack


def fetch_github_trending(run_date: date) -> list[dict]:
    """Weekly GitHub Trending via the public Search API: newest repos, sorted by stars."""
    since = (run_date - timedelta(days=GITHUB_DAYS)).isoformat()
    query = urllib.parse.urlencode({
        "q": f"created:>{since} fork:false",
        "sort": "stars",
        "order": "desc",
        "per_page": 30,
    })
    payload = http_json(
        f"{GITHUB_API}?{query}",
        headers={
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    raw_items = payload.get("items") if isinstance(payload, dict) else None
    selected = []
    for raw in raw_items or []:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("full_name") or "").strip()
        url = str(raw.get("html_url") or "").strip()
        desc = re.sub(r"\s+", " ", str(raw.get("description") or "")).strip()
        if not name or not desc or not re.match(r"^https://github\.com/", url, re.I):
            continue
        haystack = f"{name} {desc}".lower()
        if any(word in haystack for word in ("no-filter", "nsfw", "porn", "xxx", "sex ")):
            continue
        selected.append(raw)
        if len(selected) >= GITHUB_LIMIT:
            break
    if not selected:
        raise RuntimeError("GitHub 热门项目为空")

    def enrich(raw: dict) -> dict:
        name = str(raw.get("full_name") or "").strip()
        url = str(raw.get("html_url") or "").strip()
        desc = re.sub(r"\s+", " ", str(raw.get("description") or "")).strip()
        language = str(raw.get("language") or "").strip()
        owner_raw = raw.get("owner") if isinstance(raw.get("owner"), dict) else {}
        owner = str(owner_raw.get("login") or name.split("/")[0]).strip()
        owner_type = str(owner_raw.get("type") or "User").strip()
        readme = fetch_github_readme(name)
        author = fetch_github_author(owner, owner_type)
        summary, stack = build_auto_repo_summary(desc, readme, author, language, owner_type)
        return {
            "name": name,
            "desc": desc,
            "url": url,
            "stars": int(raw.get("stargazers_count") or 0),
            "language": language,
            "tech": stack,
            "author": author,
            "summary": summary,
            "summary_source": "auto",
        }

    with ThreadPoolExecutor(max_workers=GITHUB_LIMIT) as pool:
        return list(pool.map(enrich, selected))


def fetch_day(run_date: date) -> dict:
    now = datetime.now(CN_TZ)
    day = {
        "date": run_date.isoformat(),
        "weekday": WEEKDAYS[run_date.weekday()],
        "fetched_at": now.strftime("%Y-%m-%d %H:%M"),
        "brief": [],
        "platforms": {name: [] for name in PLATFORM_ORDER},
        "github": [],
        "errors": [],
    }
    try:
        day["brief"] = fetch_60s_brief()
    except Exception as exc:  # noqa: BLE001
        day["errors"].append(f"今日 60 秒暂不可用（{type(exc).__name__}）")
    for source in PLATFORM_ORDER:
        try:
            items, notes = fetch_platform(source)
            day["platforms"][source] = items
            day["errors"].extend(notes)
        except Exception as exc:  # noqa: BLE001
            day["errors"].append(f"{PLATFORM_LABELS[source][0]}接口暂不可用（{type(exc).__name__}）")
    try:
        day["github"] = fetch_github_trending(run_date)
    except Exception as exc:  # noqa: BLE001
        day["errors"].append(f"GitHub 热门项目暂不可用（{type(exc).__name__}）")
    if not day["brief"] and not any(day["platforms"].values()):
        raise RuntimeError("所有热点接口均获取失败，已中止，未修改站点")
    return day


def load_week_payload(week_start: date, week_end: date) -> dict:
    path = DATA_DIR / f"{week_start.isoformat()}.json"
    if path.exists():
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(payload, dict) and isinstance(payload.get("days"), dict):
                payload["week_start"] = week_start.isoformat()
                payload["week_end"] = week_end.isoformat()
                return payload
        except Exception:  # noqa: BLE001
            pass
    return {"week_start": week_start.isoformat(), "week_end": week_end.isoformat(), "days": {}}


def merge_day(payload: dict, day: dict) -> dict:
    day_iso = day["date"]
    old = payload.get("days", {}).get(day_iso) or {}
    old_platforms = old.get("platforms") or {}
    for source in PLATFORM_ORDER:
        if not day["platforms"].get(source) and old_platforms.get(source):
            day["platforms"][source] = old_platforms[source]
    if not day.get("brief") and old.get("brief"):
        day["brief"] = old["brief"]
    if not day.get("github"):
        if old.get("github"):
            day["github"] = old["github"]
        else:
            for prev_iso in sorted(payload.get("days", {}), reverse=True):
                prev = payload["days"].get(prev_iso) or {}
                if prev.get("github"):
                    day["github"] = prev["github"]
                    break
    else:
        prev_manual = {
            it.get("name"): it for it in (old.get("github") or [])
            if isinstance(it, dict) and it.get("summary_source") == "manual" and it.get("summary")
        }
        for it in day.get("github") or []:
            prev = prev_manual.get(it.get("name"))
            if prev:
                it["summary"] = prev["summary"]
                it["summary_source"] = "manual"
                if prev.get("tech"):
                    it["tech"] = prev["tech"]
                if prev.get("author"):
                    it["author"] = prev["author"]
    payload.setdefault("days", {})[day_iso] = day
    payload["days"] = dict(sorted(payload["days"].items()))
    return payload


CSS = r"""
#weekly-hot-note{max-width:920px;margin:0 auto;color:#111827;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei","Noto Sans SC",sans-serif;font-size:15px;line-height:1.75}
#weekly-hot-note *{box-sizing:border-box}
#weekly-hot-note a{color:#0f766e;text-decoration:none;text-underline-offset:2px}
#weekly-hot-note a:hover{text-decoration:underline}
#weekly-hot-note .wh-hero{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 24px;padding-bottom:18px;border-bottom:1px solid #e5e7eb}
#weekly-hot-note .wh-heading{min-width:0}
#weekly-hot-note .wh-kicker{display:block;margin-bottom:6px;font-size:10.5px;font-weight:800;color:#0f766e;letter-spacing:.12em;line-height:1.4}
#weekly-hot-note h1{margin:0;padding:0;border:0;font-size:clamp(26px,4vw,34px);line-height:1.15;letter-spacing:-.025em}
#weekly-hot-note .wh-range{margin:0 0 3px;font-size:13px;font-weight:600;color:#6b7280;letter-spacing:.01em;white-space:nowrap;font-variant-numeric:tabular-nums}
#weekly-hot-note .wh-radio{position:absolute;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;margin:0}
#weekly-hot-note .wh-switch{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;margin:10px 0 18px;border-bottom:1px solid #e5e7eb;background:transparent}
#weekly-hot-note .wh-switch label{position:relative;display:flex;align-items:baseline;justify-content:center;gap:5px;min-height:34px;padding:7px 4px 6px;border-radius:0;cursor:pointer;font-size:12px;font-weight:600;color:#6b7280;line-height:1.2;white-space:nowrap;transition:color .15s ease}
#weekly-hot-note .wh-switch label span{font-size:10px;font-weight:400;color:#9ca3af;letter-spacing:0;font-variant-numeric:tabular-nums}
#weekly-hot-note .wh-switch label:hover{color:#111827}
#weekly-hot-note .wh-switch label:hover span{color:#6b7280}
#weekly-hot-note #wh-mon:checked~.wh-switch label[for="wh-mon"],
#weekly-hot-note #wh-tue:checked~.wh-switch label[for="wh-tue"],
#weekly-hot-note #wh-wed:checked~.wh-switch label[for="wh-wed"],
#weekly-hot-note #wh-thu:checked~.wh-switch label[for="wh-thu"],
#weekly-hot-note #wh-fri:checked~.wh-switch label[for="wh-fri"]{background:transparent;color:#111827;font-weight:800;box-shadow:none}
#weekly-hot-note #wh-mon:checked~.wh-switch label[for="wh-mon"] span,
#weekly-hot-note #wh-tue:checked~.wh-switch label[for="wh-tue"] span,
#weekly-hot-note #wh-wed:checked~.wh-switch label[for="wh-wed"] span,
#weekly-hot-note #wh-thu:checked~.wh-switch label[for="wh-thu"] span,
#weekly-hot-note #wh-fri:checked~.wh-switch label[for="wh-fri"] span{color:#111827}
#weekly-hot-note #wh-mon:checked~.wh-switch label[for="wh-mon"]::after,
#weekly-hot-note #wh-tue:checked~.wh-switch label[for="wh-tue"]::after,
#weekly-hot-note #wh-wed:checked~.wh-switch label[for="wh-wed"]::after,
#weekly-hot-note #wh-thu:checked~.wh-switch label[for="wh-thu"]::after,
#weekly-hot-note #wh-fri:checked~.wh-switch label[for="wh-fri"]::after{content:"";position:absolute;left:12px;right:12px;bottom:-1px;height:2px;background:#111827}
#weekly-hot-note .wh-day{display:none}
#weekly-hot-note #wh-mon:checked~.wh-days .wh-day-mon,
#weekly-hot-note #wh-tue:checked~.wh-days .wh-day-tue,
#weekly-hot-note #wh-wed:checked~.wh-days .wh-day-wed,
#weekly-hot-note #wh-thu:checked~.wh-days .wh-day-thu,
#weekly-hot-note #wh-fri:checked~.wh-days .wh-day-fri{display:block}
#weekly-hot-note .wh-day-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 14px;margin:0 0 16px}
#weekly-hot-note .wh-day-title{margin:0;font-size:20px;font-weight:800;line-height:1.3;letter-spacing:-.01em;color:#111827}
#weekly-hot-note .wh-stamp{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border:1px solid #ccfbf1;border-radius:999px;background:#f0fdfa;color:#0f766e;font-size:11px;font-weight:700;white-space:nowrap}
#weekly-hot-note .wh-stamp::before{content:"";width:5px;height:5px;border-radius:50%;background:#0f766e}
#weekly-hot-note .wh-block{margin:18px 0}
#weekly-hot-note .wh-block-head{display:flex;align-items:center;margin:0 0 9px}
#weekly-hot-note .wh-block-head h2{display:flex;align-items:center;gap:8px;margin:0;padding:0;border:0;font-size:15px;font-weight:800;line-height:1.4;letter-spacing:.01em;color:#111827}
#weekly-hot-note .wh-block-head h2::before{content:"";width:3px;height:15px;border-radius:2px;background:#0f766e}
#weekly-hot-note .wh-block-meta{margin-left:auto;font-size:11px;font-weight:400;color:#9ca3af;white-space:nowrap}
#weekly-hot-note .wh-brief{list-style:none;margin:0;padding:0;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 1px 2px rgba(17,24,39,.03)}
#weekly-hot-note .wh-brief li{display:flex;gap:11px;align-items:flex-start;padding:12px 14px;border-bottom:1px solid #f1f5f9;font-size:14px;line-height:1.68;color:#1f2937}
#weekly-hot-note .wh-brief li:last-child{border-bottom:0}
#weekly-hot-note .wh-brief li b{flex:0 0 24px;width:24px;height:24px;margin-top:1px;border:1px solid #ccfbf1;border-radius:50%;background:#f0fdfa;color:#0f766e;font-size:10px;line-height:22px;text-align:center;font-weight:800;font-variant-numeric:tabular-nums}
#weekly-hot-note .wh-brief li span{flex:1;min-width:0}
#weekly-hot-note .wh-repos{list-style:none;margin:0;padding:0;border-top:1px solid #e5e7eb;counter-reset:repo}
#weekly-hot-note .wh-repos li{position:relative;display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:11px 0 11px 24px;border-bottom:1px solid #f1f5f9;counter-increment:repo}
#weekly-hot-note .wh-repos li::before{content:counter(repo,decimal-leading-zero);position:absolute;left:0;top:13px;color:#0f766e;font-size:10px;font-weight:700;line-height:1.5;letter-spacing:.02em;font-variant-numeric:tabular-nums}
#weekly-hot-note .wh-repo-main{flex:1;min-width:0}
#weekly-hot-note .wh-repo-top{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-width:0}
#weekly-hot-note .wh-repo-name{display:inline-block;min-width:0;font-size:14px;font-weight:700;line-height:1.45;color:#111827;word-break:break-word}
#weekly-hot-note .wh-repo-name:hover{color:#0f766e}
#weekly-hot-note .wh-repo-desc{margin-top:3px;font-size:12.5px;line-height:1.65;color:#4b5563}
#weekly-hot-note .wh-repo-meta{display:flex;flex:0 0 auto;align-items:center;gap:10px;padding-top:1px;font-size:11px;color:#6b7280;white-space:nowrap}
#weekly-hot-note .wh-repo-stars{color:#374151;font-weight:600;font-variant-numeric:tabular-nums}
#weekly-hot-note .wh-platforms{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:20px 32px}
#weekly-hot-note .wh-pf{min-width:0;padding:0;border:0;background:transparent}
#weekly-hot-note .wh-pf-head{display:flex;align-items:center;gap:8px;margin:0 0 4px;padding-bottom:8px;border-bottom:1px solid #d1d5db}
#weekly-hot-note .wh-pf-head::before{content:"";flex:0 0 6px;width:6px;height:6px;border-radius:50%;background:#0f766e}
#weekly-hot-note .wh-pf-head b{font-size:14px;font-weight:800;color:#111827;letter-spacing:.01em}
#weekly-hot-note .wh-pf-head em{margin-left:auto;font-style:normal;font-size:10.5px;font-weight:500;color:#9ca3af}
#weekly-hot-note .wh-pf ol{list-style:none;margin:0;padding:0;counter-reset:pf}
#weekly-hot-note .wh-pf li{position:relative;display:flex;gap:8px;align-items:flex-start;justify-content:space-between;padding:8px 0 8px 22px;border-top:1px solid #f1f5f9;font-size:13.5px;line-height:1.65;color:#374151;counter-increment:pf}
#weekly-hot-note .wh-pf li:first-child{border-top:0}
#weekly-hot-note .wh-pf li::before{content:counter(pf,decimal-leading-zero);position:absolute;left:0;top:9px;color:#0f766e;font-size:10px;line-height:1.5;font-weight:700;letter-spacing:.02em;font-variant-numeric:tabular-nums}
#weekly-hot-note .wh-pf li a{flex:1;min-width:0;color:#374151}
#weekly-hot-note .wh-pf li a:hover{color:#0f766e}
#weekly-hot-note .wh-pf li>span:not(.wh-heat){flex:1;min-width:0}
#weekly-hot-note .wh-heat{flex:0 0 auto;margin-left:4px;font-size:10.5px;color:#9ca3af;white-space:nowrap;padding-top:2px;font-variant-numeric:tabular-nums}
#weekly-hot-note .wh-na{color:#9ca3af !important;font-size:12px}
#weekly-hot-note .wh-empty{margin:20px 0 6px;padding:34px 16px;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;text-align:center;background:#fafafa;color:#9ca3af}
#weekly-hot-note .wh-empty b{display:block;margin-bottom:4px;font-size:15px;color:#4b5563}
#weekly-hot-note .wh-empty span{font-size:12px}
#weekly-hot-note .wh-warn{margin:12px 0;padding:8px 11px;border-radius:9px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:11px;line-height:1.6}
#weekly-hot-note .wh-foot{margin:24px 0 0;padding-top:14px;border-top:1px solid #e5e7eb;font-size:11px;line-height:1.7;color:#9ca3af}
@media(max-width:640px){
  #weekly-hot-note{font-size:14px}
  #weekly-hot-note .wh-hero{flex-direction:column;align-items:flex-start;gap:6px;padding-bottom:14px}
  #weekly-hot-note .wh-switch{margin:10px 0 16px}
  #weekly-hot-note .wh-switch label{min-height:32px;padding:6px 2px 5px;font-size:11.5px;gap:3px}
  #weekly-hot-note .wh-switch label span{font-size:9.5px}
  #weekly-hot-note #wh-mon:checked~.wh-switch label[for="wh-mon"]::after,
  #weekly-hot-note #wh-tue:checked~.wh-switch label[for="wh-tue"]::after,
  #weekly-hot-note #wh-wed:checked~.wh-switch label[for="wh-wed"]::after,
  #weekly-hot-note #wh-thu:checked~.wh-switch label[for="wh-thu"]::after,
  #weekly-hot-note #wh-fri:checked~.wh-switch label[for="wh-fri"]::after{left:6px;right:6px}
  #weekly-hot-note .wh-day-title{font-size:19px}
  #weekly-hot-note .wh-platforms{grid-template-columns:1fr;gap:18px}
  #weekly-hot-note .wh-brief li{padding:11px 12px;gap:10px;font-size:13.5px}
  #weekly-hot-note .wh-brief li b{flex-basis:22px;width:22px;height:22px;line-height:20px}
  #weekly-hot-note .wh-repos li{gap:10px;padding:10px 0 10px 22px}
  #weekly-hot-note .wh-repo-top{gap:8px}
  #weekly-hot-note .wh-repo-name{font-size:13.5px}
  #weekly-hot-note .wh-repo-desc{font-size:12px;line-height:1.6}
  #weekly-hot-note .wh-repo-meta{gap:7px;padding-top:1px;font-size:10.5px}
  #weekly-hot-note .wh-pf li{font-size:13px}
}
""".strip()


def render_note_html(payload: dict, week_start: date, week_end: date, selected_iso: str, run_date: date) -> str:
    days_map = payload.get("days") or {}
    iso = week_start.isocalendar()
    range_text = f"{week_start:%Y.%m.%d} — {week_end:%Y.%m.%d}"
    week_dates = [week_start + timedelta(days=i) for i in range(5)]
    day_ids = ["wh-mon", "wh-tue", "wh-wed", "wh-thu", "wh-fri"]

    def render_empty(d: date, day_iso: str) -> str:
        if day_iso < run_date.isoformat():
            msg = "当日暂无数据"
        else:
            msg = "内容将在当日更新后出现"
        return (
            f'<div class="wh-empty"><b>{WEEKDAYS[d.weekday()]} · {d.month}月{d.day}日</b>'
            f'<span>{msg}</span></div>'
        )

    def render_day(d: date) -> str:
        day_iso = d.isoformat()
        data = days_map.get(day_iso)
        if not data:
            return render_empty(d, day_iso)
        stamp = str(data.get("fetched_at") or "")
        if len(stamp) >= 16:
            stamp = stamp[5:16].replace("-", "/")
        else:
            stamp = "已更新"
        parts = [
            '<div class="wh-day-head">',
            f'<div class="wh-day-title">{WEEKDAYS[d.weekday()]} · {d.month}月{d.day}日</div>',
            f'<span class="wh-stamp">{e(stamp)} 更新</span>',
            "</div>",
        ]
        brief = data.get("brief") or []
        if brief:
            parts.append('<div class="wh-block"><div class="wh-block-head"><h2>今日 60 秒</h2></div><ol class="wh-brief">')
            for idx, item in enumerate(brief, 1):
                parts.append(f'<li><b>{idx:02d}</b><span>{e(item.get("title", ""))}</span></li>')
            parts.append("</ol></div>")
        github = data.get("github") or []
        if github:
            parts.append(
                '<div class="wh-block"><div class="wh-block-head"><h2>GitHub 热门项目</h2>'
                '<span class="wh-block-meta">近 7 天新建 · 按星标</span></div><ol class="wh-repos">'
            )
            for item in github[:GITHUB_LIMIT]:
                repo_name = e(item.get("name", ""))
                repo_url = e(item.get("url", ""))
                desc = e(item.get("summary") or item.get("desc", ""))
                lang = e(item.get("language", ""))
                stars = e(fmt_stars(item.get("stars", 0)))
                meta = [f'<span class="wh-repo-lang">{lang}</span>' if lang else ""]
                if stars:
                    meta.append(f'<span class="wh-repo-stars">★ {stars}</span>')
                desc_html = f'<div class="wh-repo-desc">{desc}</div>' if desc else ""
                parts.append(
                    f'<li><div class="wh-repo-main"><div class="wh-repo-top">'
                    f'<a class="wh-repo-name" href="{repo_url}" target="_blank" rel="noopener">{repo_name}</a>'
                    f'<div class="wh-repo-meta">{"".join(meta)}</div></div>{desc_html}</div></li>'
                )
            parts.append("</ol></div>")
        platforms = data.get("platforms") or {}
        parts.append('<div class="wh-block"><div class="wh-block-head"><h2>平台热点</h2></div><div class="wh-platforms">')
        for name in PLATFORM_ORDER:
            label, sublabel = PLATFORM_LABELS[name]
            items = platforms.get(name) or []
            parts.append(f'<article class="wh-pf"><div class="wh-pf-head"><b>{e(label)}</b><em>{e(sublabel)}</em></div><ol>')
            if items:
                for item in items:
                    title = e(item.get("title", ""))
                    link = item.get("link") or ""
                    if link:
                        title_html = f'<a href="{e(link)}" target="_blank" rel="noopener">{title}</a>'
                    else:
                        title_html = f"<span>{title}</span>"
                    heat = e(item.get("heat", ""))
                    parts.append(f'<li>{title_html}{f"<span class=\"wh-heat\">{heat}</span>" if heat else ""}</li>')
            else:
                parts.append('<li class="wh-na">今日暂未获取到该平台数据</li>')
            parts.append("</ol></article>")
        parts.append("</div></div>")
        errors = data.get("errors") or []
        if errors:
            parts.append(f'<div class="wh-warn">数据提示：{e("；".join(errors))}</div>')
        return "".join(parts)

    radio_html = []
    tabs_html = []
    for idx, (d, radio_id) in enumerate(zip(week_dates, day_ids)):
        checked = " checked" if d.isoformat() == selected_iso else ""
        radio_html.append(
            f'<input class="wh-radio" type="radio" name="weekly-hot-day" id="{radio_id}"{checked}>'
        )
        tabs_html.append(
            f'<label for="{radio_id}">{WEEKDAYS[idx]}<span>{d:%m.%d}</span></label>'
        )
    sections = []
    for idx, d in enumerate(week_dates):
        sections.append(f'<section class="wh-day wh-day-{["mon", "tue", "wed", "thu", "fri"][idx]}">{render_day(d)}</section>')

    return (
        f'<div id="{NOTE_ID}">\n'
        f"<style>\n{CSS}\n</style>\n"
        '<header class="wh-hero">\n'
        '  <div class="wh-heading">\n'
        f'    <span class="wh-kicker">WEEKLY HOT · {iso.year} W{iso.week:02d}</span>\n'
        "    <h1>本周热点速览</h1>\n"
        "  </div>\n"
        f'  <p class="wh-range">{range_text}</p>\n'
        "</header>\n"
        + "\n".join(radio_html) + "\n"
        '<nav class="wh-switch" aria-label="切换周一至周五">\n  '
        + "\n  ".join(tabs_html) + "\n</nav>\n"
        '<div class="wh-days">\n'
        + "\n".join(sections) + "\n</div>\n"
        '<p class="wh-foot">自动整理自 60s 公共 API、B 站公开热搜与 GitHub Search API · 工作日 10:15 更新 · 仅作每日热点速览，热度值仅代表对应平台内部排序。</p>\n'
        "</div>"
    )


def update_notes_html(week_html: str, week_start: date, week_end: date) -> tuple[str, str, bool]:
    week_iso = week_start.isoformat()
    week_id = int(week_start.strftime("%Y%m%d"))
    title = f"一周热点速览（{week_start:%m.%d}–{week_end:%m.%d}）"
    text = BIJI_HTML.read_text(encoding="utf-8")
    lines = text.splitlines(keepends=True)
    target_idx = None
    prefix = "  var DEFAULT_NOTES = "
    for i, line in enumerate(lines):
        if line.startswith(prefix):
            target_idx = i
            break
    if target_idx is None:
        raise RuntimeError("未在 tools/biji/index.html 中找到 DEFAULT_NOTES")
    raw = lines[target_idx].strip()
    if not raw.startswith("var DEFAULT_NOTES = ") or not raw.endswith(";"):
        raise RuntimeError("DEFAULT_NOTES 行格式不符合预期")
    notes = json.loads(raw[len("var DEFAULT_NOTES = "):-1])

    existing = None
    for n in notes:
        if n.get("auto") == "weekly-hot" and n.get("date") == week_iso:
            existing = n
            break
    if existing is None:
        for n in notes:
            if n.get("id") == week_id and n.get("auto") == "weekly-hot":
                existing = n
                break
    created = False
    if existing is None:
        used_ids = {n.get("id") for n in notes if isinstance(n, dict)}
        new_id = week_id
        while new_id in used_ids:
            new_id += 1
        existing = {
            "id": new_id,
            "title": title,
            "date": week_iso,
            "rev": 0,
            "auto": "weekly-hot",
            "content": "",
        }
        notes.insert(0, existing)
        created = True
    existing["title"] = title
    existing["date"] = week_iso
    existing["rev"] = int(existing.get("rev") or 0) + 1
    existing["auto"] = "weekly-hot"
    existing["content"] = week_html

    new_line = prefix + json.dumps(notes, ensure_ascii=False, separators=(",", ":")) + ";\r\n"
    lines[target_idx] = new_line
    BIJI_HTML.write_text("".join(lines), encoding="utf-8", newline="")
    return title, week_iso, created


def run_git(args: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *args],
        cwd=str(ROOT),
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=True,
        check=check,
    )


def git_targets_clean() -> bool:
    p = run_git(["status", "--porcelain", "--", "tools/biji/index.html"])
    return not p.stdout.strip()


def pick_remote() -> str:
    """Use the local GitHub remote when present (github), otherwise origin (cloud VM clone)."""
    p = run_git(["remote"], check=False)
    remotes = set(p.stdout.split())
    if "github" in remotes:
        return "github"
    if "origin" in remotes:
        return "origin"
    raise RuntimeError("未找到可用的 git 远端（需要 github 或 origin）")


def git_sync_latest():
    if not git_targets_clean():
        raise RuntimeError("tools/biji/index.html 存在未提交改动，已中止，避免混入自动更新")
    remote = pick_remote()
    p = run_git(["fetch", remote], check=False)
    if p.returncode != 0:
        raise RuntimeError(f"git fetch {remote} 失败：{p.stderr.strip()}")
    p = run_git(["merge", "--ff-only", f"{remote}/main"], check=False)
    if p.returncode != 0:
        raise RuntimeError(f"无法快进合并 {remote}/main：{(p.stderr or p.stdout).strip()}")
    return remote


def git_commit_and_push(files: list[str], message: str, no_commit: bool, no_push: bool, remote: str):
    if no_commit:
        return
    for f in files:
        p = run_git(["add", "--", f], check=False)
        if p.returncode != 0:
            raise RuntimeError(f"git add {f} 失败：{p.stderr.strip()}")
    p = run_git(["commit", "-m", message], check=False)
    if p.returncode != 0:
        out = (p.stdout + p.stderr).strip()
        if "nothing to commit" in out.lower():
            return
        raise RuntimeError(f"git commit 失败：{out}")
    if no_push:
        return
    push = run_git(["push", remote, "main"], check=False)
    if push.returncode == 0:
        return
    # Remote may have moved (e.g. stats auto-commit). Rebase our commit, then fast-forward push.
    run_git(["fetch", remote], check=False)
    rebase = run_git(["rebase", "--autostash", f"{remote}/main"], check=False)
    if rebase.returncode != 0:
        run_git(["rebase", "--abort"], check=False)
        raise RuntimeError(f"远端有新提交，自动变基失败，已中止：{(rebase.stderr or rebase.stdout).strip()}")
    push2 = run_git(["push", remote, "main"], check=False)
    if push2.returncode != 0:
        raise RuntimeError(f"git push {remote} main 失败：{push2.stderr.strip()}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Update weekly hot note in tools/biji")
    parser.add_argument("command", nargs="?", default="update", choices=["update"])
    parser.add_argument("--date", help="Override run date (YYYY-MM-DD), useful for testing")
    parser.add_argument("--dry-run", action="store_true", help="Do not modify repo or git")
    parser.add_argument("--preview-out", help="In dry-run, write generated note HTML to this file")
    parser.add_argument("--no-commit", action="store_true", help="Update files but do not git commit")
    parser.add_argument("--no-push", action="store_true", help="Commit but do not push")
    parser.add_argument("--allow-weekend", action="store_true", help="Allow running on Saturday/Sunday")
    args = parser.parse_args()

    run_date = datetime.strptime(args.date, "%Y-%m-%d").date() if args.date else datetime.now(CN_TZ).date()
    if run_date.weekday() > 4 and not args.allow_weekend and not args.dry_run:
        print(f"{run_date.isoformat()} 是周末，跳过更新（工作日 10:15 自动运行）。")
        return 0
    week_start = run_date - timedelta(days=run_date.weekday())
    week_end = week_start + timedelta(days=4)

    remote = "github"
    if not args.dry_run:
        remote = git_sync_latest()

    day = fetch_day(run_date)
    payload = load_week_payload(week_start, week_end)
    payload = merge_day(payload, day)
    week_html = render_note_html(payload, week_start, week_end, run_date.isoformat(), run_date)

    if args.dry_run:
        out = Path(args.preview_out) if args.preview_out else (ROOT / "tools" / "biji" / "weekly_hot_preview.html")
        out.write_text(week_html, encoding="utf-8")
        print(f"DRY RUN 完成：{run_date.isoformat()}（{WEEKDAYS[run_date.weekday()]}）")
        print(f"今日 60 秒：{len(day['brief'])} 条；平台：{sum(len(v) for v in day['platforms'].values())} 条；提示：{len(day['errors'])} 条")
        print(f"HTML 预览已写入：{out}")
        return 0

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    data_path = DATA_DIR / f"{week_start.isoformat()}.json"
    data_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    title, week_iso, created = update_notes_html(week_html, week_start, week_end)

    try:
        rel_data = data_path.relative_to(ROOT).as_posix()
        files = ["tools/biji/index.html", rel_data]
        msg = f"feat(biji): {'新增' if created else '更新'}每周热点笔记 {run_date.isoformat()}"
        git_commit_and_push(files, msg, args.no_commit, args.no_push, remote)
    except Exception:
        # Files are updated; leave them for inspection. Re-raise for the scheduler to report.
        raise

    print(f"{'已创建' if created else '已更新'}：{title}（{run_date.isoformat()} {WEEKDAYS[run_date.weekday()]}）")
    print(f"日报 {len(day['brief'])} 条，平台热点 {sum(len(v) for v in day['platforms'].values())} 条，GitHub 热门 {len(day.get('github') or [])} 条")
    if day["errors"]:
        print("接口提示：" + "；".join(day["errors"]))
    print(f"数据文件：{data_path}")
    print("已完成提交" + ("" if args.no_push else f"并推送到 {remote}/main"))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)