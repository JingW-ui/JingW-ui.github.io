# -*- coding: utf-8 -*-
"""
重算 name_zh 并回填

网页端 exercises.js 与 App 的 assets/data/exercises.json 都只是"数据快照",
词表改完不重新全量 build_data(那要重下上游 JSON)也能原地刷新中文名:

  python scripts/fix_names.py                     # 只更新网页端数据
  python scripts/fix_names.py --app ../liandiansha   # 顺带刷新 App 的 json + manifest

只改 name_zh,其余字段与文件格式原样保留。
"""
import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from zh_names import translate_name  # noqa: E402

WEB_DATA = HERE.parent / 'assets' / 'data' / 'exercises.js'


def load_js(path: Path) -> list:
    raw = path.read_text(encoding='utf-8')
    return json.loads(raw[raw.index('['):raw.rindex(']') + 1])


def write_js(path: Path, data: list) -> None:
    body = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    path.write_text('window.EXERCISES = ' + body + ';\n', encoding='utf-8')


def refresh(items: list) -> tuple[int, list]:
    changed = 0
    for e in items:
        new = translate_name(e.get('name', ''))
        if new and new != e.get('name_zh'):
            e['name_zh'] = new
            changed += 1
    latin = [e['name'] for e in items if re.search(r'[A-Za-z]{2,}', e.get('name_zh', ''))]
    return changed, latin


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--app', default='', help='Flutter 工程目录(含 assets/), 给了就一起刷新')
    args = ap.parse_args()

    data = load_js(WEB_DATA)
    changed, latin = refresh(data)
    write_js(WEB_DATA, data)
    print(f'网页端 {WEB_DATA.name}: {len(data)} 条, 改动 {changed} 条, 仍含英文 {len(latin)} 条')
    for n in latin[:10]:
        print('  ', n)
    if data:
        print('  样例:', ' / '.join(e['name_zh'] for e in data[:6]))

    if args.app:
        app = Path(args.app).expanduser().resolve()
        core_path = app / 'assets' / 'data' / 'exercises.json'
        if core_path.exists():
            core = json.loads(core_path.read_text(encoding='utf-8'))
            c2, latin2 = refresh(core)
            core_path.write_text(json.dumps(core, ensure_ascii=False, separators=(',', ':')),
                                 encoding='utf-8')
            print(f'App 数据 {core_path.name}: 改动 {c2} 条, 仍含英文 {len(latin2)} 条')
        man_path = app / 'assets' / 'manifest.json'
        if man_path.exists():
            man = json.loads(man_path.read_text(encoding='utf-8'))
            names = {e['id']: e['name_zh'] for e in data}
            n = 0
            for rec in man.get('items', {}).values():
                if rec.get('id') in names and rec.get('name_zh') != names[rec['id']]:
                    rec['name_zh'] = names[rec['id']]
                    n += 1
            man_path.write_text(json.dumps(man, ensure_ascii=False, indent=1), encoding='utf-8')
            print(f'App manifest: 同步 {n} 条中文名')
    return 0


if __name__ == '__main__':
    sys.exit(main())
