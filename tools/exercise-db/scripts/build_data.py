# -*- coding: utf-8 -*-
"""
exercise-db 数据裁剪脚本
来源:https://github.com/hasaneyldrm/exercises-dataset (数据 MIT)
生成两个文件:
  assets/data/exercises.js       —— 核心字段(检索/筛选/周训计划),首屏加载
  assets/data/exercise-steps.js  —— 中英分步教程(ES module,灯箱按需加载)
并规则翻译出中文名称 name_zh

用法:
  python build_data.py                    # 默认从 jsdelivr CDN 下载
  SOURCE=/path/exercises.json python build_data.py   # 或使用本地文件
"""
import json
import os
import re
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from zh_names import translate_name  # noqa: E402  中文名统一走 scripts/zh_names.py

SOURCE = os.environ.get('SOURCE', 'https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@main/data/exercises.json')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'data', 'exercises.js')
OUT_STEPS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'data', 'exercise-steps.js')

# ---------------------------------------------------------------
# 动作名称 英→中 翻译已独立到 scripts/zh_names.py(统一词表 + 中文语序重排),
# 这里只负责调用,避免两处词表各自漂移。
# ---------------------------------------------------------------


def load_source():
    if os.path.exists(SOURCE):
        with open(SOURCE, encoding='utf-8') as f:
            return json.load(f)
    with urllib.request.urlopen(SOURCE, timeout=180) as r:
        return json.load(r)


def main():
    data = load_source()
    out = []
    for r in data:
        steps = r.get('instruction_steps') or {}
        name = r.get('name', '')
        out.append({
            'id': r.get('id'),
            'name': name,
            'name_zh': translate_name(name),
            'body_part': r.get('body_part'),
            'equipment': r.get('equipment'),
            'target': r.get('target'),
            'muscle_group': r.get('muscle_group'),
            'secondary_muscles': r.get('secondary_muscles') or [],
            # 分步指令已含全文,不再保留冗余的 instructions 自由文本
            'steps': {'zh': steps.get('zh', []), 'en': steps.get('en', [])},
            'image': r.get('image'),
            'gif': r.get('gif_url'),
        })
    os.makedirs(os.path.dirname(OUT), exist_ok=True)

    # 核心数据(不含 steps/attr):检索、筛选、周训计划所需,首屏加载
    core = []
    steps_map = {}
    for e in out:
        core.append({k: e[k] for k in
                     ('id', 'name', 'name_zh', 'body_part', 'equipment', 'target',
                      'muscle_group', 'secondary_muscles', 'image', 'gif')})
        steps_map[e['id']] = e['steps']
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('window.EXERCISES = ' + json.dumps(core, ensure_ascii=False, separators=(',', ':')) + ';\n')
    # 分步教程:ES module,灯箱首次打开时动态 import
    with open(OUT_STEPS, 'w', encoding='utf-8') as f:
        f.write('/* 分步教程数据(按需加载):动作 id -> { zh:[], en:[] }。由 scripts/build_data.py 生成,勿手改。 */\n')
        f.write('export default ' + json.dumps(steps_map, ensure_ascii=False, separators=(',', ':')) + ';\n')

    # 统计翻译覆盖率
    total = len(out)
    pure_zh = sum(1 for x in out if not re.search(r'[a-zA-Z]', x['name_zh']))
    has_zh = sum(1 for x in out if x['name_zh'] != x['name'])
    print('生成 %s (%d 条, %.2f MB)' % (OUT, total, os.path.getsize(OUT) / 1024 / 1024))
    print('生成 %s (%.2f MB)' % (OUT_STEPS, os.path.getsize(OUT_STEPS) / 1024 / 1024))
    print('翻译覆盖率: 有翻译变化 %d/%d, 全中文 %d/%d' % (has_zh, total, pure_zh, total))


if __name__ == '__main__':
    main()
