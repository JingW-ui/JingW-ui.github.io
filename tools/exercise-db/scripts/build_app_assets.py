#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
练点啥呢？— 移动端素材管线

把网页端的 exercises.js / exercise-steps.js 转成 App 可直接打包进安装包的本地素材:

    <out>/data/exercises.json        核心数据(1324 条, 剥掉 window.EXERCISES = 包装)
    <out>/data/steps.json            分步教程(中英)
    <out>/media/{id}.webp            动图 · 动画 WebP(默认主用, Flutter Image.asset 直出)
    <out>/media/{id}.mp4             动图 · H.264 循环(备选, 走硬解更省电)
    <out>/media/thumb/{id}.webp      网格缩略图
    <out>/manifest.json              索引 + 体积 + sha256(留给"按需下载"用)

设计要点
  · 源数据只认本仓库已裁剪好的 JS, 不重复抓上游元数据 —— 中文名/规则翻译都以仓库为准
  · 媒体仍从 CDN 取, 带多节点 fallback 与本地缓存; 缓存命中就不再联网
  · 幂等: 产物已存在且未加 --force 时跳过, 中断后重跑即可续上
  · 只依赖标准库 + 系统 ffmpeg, 不装 requests / Pillow

用法
  python scripts/build_app_assets.py --out ../../../../liandiansha-app/assets
  python scripts/build_app_assets.py --out ./app_assets --limit 24        # 抽样试跑
  python scripts/build_app_assets.py --out ./app_assets --ids 0001,0002   # 指定条目
  python scripts/build_app_assets.py --out ./app_assets --formats mp4     # 只出 MP4
  python scripts/build_app_assets.py --out ./app_assets --force           # 全量重转
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
TOOL_DIR = SCRIPT_DIR.parent                      # tools/exercise-db
DATA_DIR = TOOL_DIR / "assets" / "data"
DEFAULT_CACHE = SCRIPT_DIR / ".media_cache"

MEDIA_HOSTS = [
    "https://fastly.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@main/",
    "https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@main/",
    "https://gcore.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@main/",
]

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) exercise-db-asset-builder/1.0"

_local = threading.local()
_print_lock = threading.Lock()
_PROXY: str | None = None


def detect_system_proxy() -> str | None:
    """读 Windows 系统代理。urllib 默认不认 WinINET 设置, 不读就会直连超时。"""
    for key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        val = os.environ.get(key)
        if val:
            return val
    if os.name != "nt":
        return None
    try:
        import winreg  # noqa: PLC0415
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings") as k:
            enabled, _ = winreg.QueryValueEx(k, "ProxyEnable")
            server, _ = winreg.QueryValueEx(k, "ProxyServer")
        if enabled and server:
            return server if "://" in server else f"http://{server}"
    except OSError:
        pass
    return None


def opener():
    op = getattr(_local, "op", None)
    if op is None:
        proxy = _PROXY
        handlers = [urllib.request.ProxyHandler({"http": proxy, "https": proxy})] if proxy else []
        op = urllib.request.build_opener(*handlers)
        _local.op = op
    return op
_done = 0
_total = 0


def log(msg: str) -> None:
    with _print_lock:
        print(msg, flush=True)


def tick(msg: str) -> None:
    global _done
    with _print_lock:
        _done += 1
        if _done % 10 == 0 or _done == _total:
            print(f"  [{_done}/{_total}] {msg}", flush=True)


# ---------------------------------------------------------------- 源数据

def load_js_payload(path: Path, prefix_re: str) -> object:
    """剥掉 JS 包装, 返回 JSON 对象。"""
    raw = path.read_text(encoding="utf-8").strip()
    m = re.search(prefix_re, raw, re.S)
    if not m:
        raise SystemExit(f"无法解析 {path.name}: 未匹配到 {prefix_re}")
    body = raw[m.end():].strip().rstrip(";").strip()
    return json.loads(body)


def load_source() -> tuple[list[dict], dict]:
    ex_path = DATA_DIR / "exercises.js"
    st_path = DATA_DIR / "exercise-steps.js"
    if not ex_path.exists():
        raise SystemExit(f"缺少核心数据: {ex_path}")
    exercises = load_js_payload(ex_path, r"window\.EXERCISES\s*=\s*")
    steps = load_js_payload(st_path, r"export\s+default\s*") if st_path.exists() else {}
    return exercises, steps


# ---------------------------------------------------------------- 下载

def fetch(url: str, dest: Path, retries: int = 3) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with opener().open(req, timeout=60) as resp, open(tmp, "wb") as fh:
                shutil.copyfileobj(resp, fh)
            tmp.replace(dest)
            return
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as exc:
            last_err = exc
            time.sleep(0.8 * (attempt + 1))
    if tmp.exists():
        tmp.unlink(missing_ok=True)
    raise RuntimeError(f"下载失败 {url}: {last_err}")


def download_with_fallback(rel_path: str, dest: Path, hosts: list[str]) -> None:
    errors = []
    for host in hosts:
        try:
            fetch(host + rel_path.lstrip("/"), dest)
            return
        except RuntimeError as exc:
            errors.append(str(exc))
    raise RuntimeError("所有 CDN 节点均失败: " + " | ".join(errors[:2]))


def cached_media(rel_path: str, cache: Path, hosts: list[str]) -> Path:
    """按相对路径缓存, 命中直接返回。"""
    dest = cache / rel_path.lstrip("/")
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    download_with_fallback(rel_path, dest, hosts)
    return dest


# ---------------------------------------------------------------- 转码

def run_ffmpeg(args: list[str]) -> None:
    proc = subprocess.run(args, capture_output=True)
    if proc.returncode != 0:
        tail = proc.stderr.decode("utf-8", "replace").strip().splitlines()[-3:]
        raise RuntimeError("ffmpeg 失败: " + " / ".join(tail))


def _filters(size: int, sharpen: float) -> list[str]:
    """缩放/锐化滤镜。size=0 表示保持源尺寸（180×180）。

    源素材只有 180px，手机上一放大就发虚。这里在打包阶段用 lanczos 放大到
    稍大尺寸再轻微 unsharp，等于把插值做在离线环节，比运行时 GPU 双线性插值
    明显更实一些；代价只是每条约 +6~10 KB。
    """
    out = []
    if size:
        out.append(f"scale={size}:{size}:flags=lanczos")
    if sharpen > 0:
        out.append(f"unsharp=5:5:{sharpen}")
    return out


def to_webp_anim(src: Path, dst: Path, quality: int,
                 size: int = 0, sharpen: float = 0.0) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src),
    ]
    vf = _filters(size, sharpen)
    if vf:
        cmd += ["-vf", ",".join(vf)]
    cmd += [
        "-vcodec", "libwebp_anim", "-lossless", "0", "-q:v", str(quality),
        "-loop", "0", "-fps_mode", "passthrough", "-an", str(dst),
    ]
    run_ffmpeg(cmd)


def to_mp4_loop(src: Path, dst: Path, crf: int,
                size: int = 0, sharpen: float = 0.0) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    vf = _filters(size, sharpen) or ["scale=trunc(iw/2)*2:trunc(ih/2)*2"]
    run_ffmpeg([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", str(crf),
        "-movflags", "+faststart", "-an",
        "-vf", ",".join(vf), str(dst),
    ])


def to_webp_still(src: Path, dst: Path, quality: int) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    run_ffmpeg([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src),
        "-vcodec", "libwebp", "-lossless", "0", "-q:v", str(quality),
        "-an", str(dst),
    ])


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- 单条处理

def build_one(ex: dict, args, cache: Path, out: Path, formats: set[str]) -> dict:
    eid = ex["id"]
    record = {
        "id": eid,
        "name": ex.get("name", ""),
        "name_zh": ex.get("name_zh", ""),
        "body_part": ex.get("body_part", ""),
        "equipment": ex.get("equipment", ""),
        "files": {},
    }

    gif_rel = ex.get("gif")
    jpg_rel = ex.get("image")

    # 动图
    if gif_rel and ("webp" in formats or "mp4" in formats):
        webp_path = out / "media" / f"{eid}.webp"
        mp4_path = out / "media" / f"{eid}.mp4"
        need = (("webp" in formats and (args.force or not webp_path.exists())) or
                ("mp4" in formats and (args.force or not mp4_path.exists())))
        if need:
            src = cached_media(gif_rel, cache, args.hosts)
            record["gif_bytes"] = src.stat().st_size
            if "webp" in formats and (args.force or not webp_path.exists()):
                to_webp_anim(src, webp_path, args.webp_quality,
                             args.anim_size, args.sharpen)
            if "mp4" in formats and (args.force or not mp4_path.exists()):
                to_mp4_loop(src, mp4_path, args.crf,
                            args.anim_size, args.sharpen)
        if webp_path.exists():
            record["files"]["webp"] = {
                "path": f"media/{eid}.webp",
                "bytes": webp_path.stat().st_size,
                "sha256": sha256_of(webp_path),
            }
        if mp4_path.exists():
            record["files"]["mp4"] = {
                "path": f"media/{eid}.mp4",
                "bytes": mp4_path.stat().st_size,
                "sha256": sha256_of(mp4_path),
            }

    # 缩略图
    thumb_path = out / "media" / "thumb" / f"{eid}.webp"
    if jpg_rel and "thumb" in formats and (args.force or not thumb_path.exists()):
        src_jpg = cached_media(jpg_rel, cache, args.hosts)
        to_webp_still(src_jpg, thumb_path, args.thumb_quality)
    if thumb_path.exists():
        record["files"]["thumb"] = {
            "path": f"media/thumb/{eid}.webp",
            "bytes": thumb_path.stat().st_size,
            "sha256": sha256_of(thumb_path),
        }

    return record


# ---------------------------------------------------------------- 主流程

def main() -> int:
    ap = argparse.ArgumentParser(description="生成移动端素材包")
    ap.add_argument("--out", required=True, help="输出目录(建议指向 Flutter 工程的 assets/)")
    ap.add_argument("--limit", type=int, default=0, help="只处理 N 条(抽样试跑), 0 表示全量")
    ap.add_argument("--ids", default="", help="逗号分隔的条目 id, 优先于 --limit")
    ap.add_argument("--formats", default="webp,mp4,thumb",
                    help="要产出的格式, 逗号分隔: webp,mp4,thumb")
    ap.add_argument("--jobs", type=int, default=max(2, (os.cpu_count() or 4) // 2),
                    help="并发数, 默认 CPU 核数的一半")
    ap.add_argument("--force", action="store_true", help="覆盖已有产物")
    ap.add_argument("--cache", default=str(DEFAULT_CACHE), help="源媒体缓存目录")
    ap.add_argument("--host", action="append", default=None,
                    help="自定义 CDN 基址, 可重复; 默认用内置三节点")
    ap.add_argument("--webp-quality", type=int, default=75)
    ap.add_argument("--anim-size", type=int, default=0,
                    help="动图长边像素; 0=保持源尺寸(180), 推荐 256(手机上更实)")
    ap.add_argument("--sharpen", type=float, default=0.0,
                    help="放大后轻度锐化强度, 0=关闭, 推荐 0.4")
    ap.add_argument("--thumb-quality", type=int, default=82)
    ap.add_argument("--crf", type=int, default=30)
    ap.add_argument("--seed", type=int, default=20261211, help="抽样随机种子")
    ap.add_argument("--proxy", default=None,
                    help="下载代理(如 http://127.0.0.1:7890); 传 none 表示直连; 默认自动读系统代理")
    args = ap.parse_args()

    global _PROXY
    _PROXY = (args.proxy or "").strip() or detect_system_proxy()
    if _PROXY and _PROXY.lower() in {"none", "off", "direct"}:
        _PROXY = None

    if not shutil.which("ffmpeg"):
        raise SystemExit("未找到 ffmpeg, 请先安装并加入 PATH")

    args.hosts = args.host or MEDIA_HOSTS
    formats = {f.strip() for f in args.formats.split(",") if f.strip()}
    unknown = formats - {"webp", "mp4", "thumb"}
    if unknown:
        raise SystemExit(f"未知格式: {', '.join(sorted(unknown))}")

    out = Path(args.out).expanduser().resolve()
    cache = Path(args.cache).expanduser().resolve()
    (out / "data").mkdir(parents=True, exist_ok=True)
    (out / "media" / "thumb").mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)

    exercises, steps = load_source()
    log(f"源数据: {len(exercises)} 条动作, {len(steps)} 条分步教程")
    log(f"下载代理: {_PROXY or '直连'}")

    # 数据落盘(App 只读 JSON, 不再解析 JS)
    (out / "data" / "exercises.json").write_text(
        json.dumps(exercises, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out / "data" / "steps.json").write_text(
        json.dumps(steps, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # 选条目
    if args.ids:
        wanted = {i.strip() for i in args.ids.split(",") if i.strip()}
        targets = [e for e in exercises if e["id"] in wanted]
        missing = wanted - {e["id"] for e in targets}
        if missing:
            log(f"注意: 源数据中不存在 {', '.join(sorted(missing))}")
    elif args.limit:
        rng = random.Random(args.seed)
        targets = rng.sample(exercises, min(args.limit, len(exercises)))
    else:
        targets = exercises

    global _total
    _total = len(targets)
    log(f"目标: {_total} 条 | 格式: {', '.join(sorted(formats))} | 并发: {args.jobs} | 输出: {out}")

    started = time.time()
    records: dict[str, dict] = {}
    failures: list[tuple[str, str]] = []

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futures = {pool.submit(build_one, ex, args, cache, out, formats): ex for ex in targets}
        for fut in as_completed(futures):
            ex = futures[fut]
            try:
                records[ex["id"]] = fut.result()
                tick(f"{ex['id']} {ex.get('name_zh') or ex.get('name')}")
            except Exception as exc:  # noqa: BLE001 —— 单条失败不阻断整批
                failures.append((ex["id"], str(exc)))
                with _print_lock:
                    print(f"  ! {ex['id']} 失败: {exc}", flush=True)

    # manifest(只写本次处理过的条目; 全量时即完整清单)
    manifest_path = out / "manifest.json"
    old_manifest = {}
    if manifest_path.exists() and not args.force:
        try:
            old_manifest = json.loads(manifest_path.read_text(encoding="utf-8")).get("items", {})
        except json.JSONDecodeError:
            old_manifest = {}
    merged = {**old_manifest, **records}
    manifest = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "source": "hasaneyldrm/exercises-dataset (media © Gym Visual) via jsDelivr",
        "note": "仅供个人学习自用; 未经授权不得再分发媒体文件",
        "formats": sorted(formats),
        "count": len(merged),
        "items": dict(sorted(merged.items())),
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    elapsed = time.time() - started
    by_kind: dict[str, int] = {}
    for rec in records.values():
        for kind, meta in rec.get("files", {}).items():
            by_kind[kind] = by_kind.get(kind, 0) + meta["bytes"]

    log("")
    log(f"完成 {len(records)}/{_total} 条, 用时 {elapsed:.1f}s")
    for kind, total_bytes in sorted(by_kind.items()):
        log(f"  {kind:<6} 合计 {total_bytes / 1024 / 1024:6.1f} MB, "
            f"均 {total_bytes / max(1, len(records)) / 1024:6.1f} KB/条")
    log(f"  manifest: {manifest_path} ({len(merged)} 条)")
    if failures:
        log(f"失败 {len(failures)} 条:")
        for eid, err in failures[:10]:
            log(f"  {eid}: {err[:120]}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())