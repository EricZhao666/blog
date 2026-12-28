#!/usr/bin/env python3
"""README 内容统计与当前内容清单一致性检查（M5A-5）。

用法：
  python scripts/check_readme_stats.py --check
  python scripts/check_readme_stats.py --check --json path.json

只读检查 README.md 中的内容规模表、技术系列范围、测试套件数与搜索评测数量，
当前值来自 scripts/content_audit.py 的实时审计结果（与 build_content 派生清单一致），
避免每次 Content-R 内容扩展后 README 统计再次过期。
"""
import argparse
import ast
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
if os.path.dirname(os.path.abspath(__file__)) not in sys.path:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import content_audit  # noqa: E402


def suite_count():
    path = os.path.join(ROOT, 'scripts', 'run_tests.py')
    tree = ast.parse(open(path, encoding='utf-8').read())
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == 'TESTS':
                    if isinstance(node.value, (ast.List, ast.Tuple)):
                        return len(node.value.elts)
    raise RuntimeError('TESTS registry not found in scripts/run_tests.py')


def eval_query_count(rel):
    path = os.path.join(ROOT, rel)
    data = json.load(open(path, encoding='utf-8'))
    queries = data.get('queries')
    if not isinstance(queries, list):
        raise RuntimeError('%s missing queries list' % rel)
    return len(queries)


def check(root=ROOT):
    readme_path = os.path.join(root, 'README.md')
    text = open(readme_path, encoding='utf-8').read()
    report = content_audit.run_audit(root)
    b = report['baseline']
    core_series = None
    for c in report['checks']:
        m = re.search(r'coreSeries=(\d+)', c.get('note') or '')
        if m:
            core_series = int(m.group(1))
            break
    suites = suite_count()
    r7 = eval_query_count('docs/content/robotics-r7/search-eval-r7.json')
    r8 = eval_query_count('docs/content/robotics-r8/search-eval-r8.json')
    r9 = eval_query_count('docs/content/robotics-r9/search-eval-r9.json')
    r10 = eval_query_count('docs/content/robotics-r10/search-eval-r10.json')
    r11 = eval_query_count('docs/content/robotics-r11/search-eval-r11.json')
    expected_row = '%d | %d | %d | %d | %d | %d | %d | %d' % (
        b.get('posts'), b.get('papers'), b.get('staticPages'), b.get('courseCount'),
        b.get('materialCount'), len(b.get('labSlugs') or []), b.get('graphNodes'), b.get('sitemap'))
    checks = []
    def add(name, ok, detail=''):
        checks.append({'name': name, 'ok': bool(ok), 'detail': detail})
    # 更稳健：逐行定位表头后的数字行
    lines = text.splitlines()
    header_idx = next((i for i, ln in enumerate(lines)
                       if all(k in ln for k in ('文章', '论文', '静态文章页', '课程', '学习资料', '工程实验', '图谱节点', 'sitemap'))), -1)
    readme_row = ''
    if header_idx >= 0:
        for ln in lines[header_idx + 2:header_idx + 6]:
            cells = [c.strip() for c in ln.strip().strip('|').split('|')]
            if len(cells) == 8 and all(c.isdigit() for c in cells):
                readme_row = ' | '.join(cells)
                break
    add('README 内容规模表与实时内容清单一致', readme_row == expected_row,
        'readme=%r expected=%r' % (readme_row, expected_row))
    add('技术导航系列覆盖当前核心系列数', core_series is not None and ('R1–R%d' % core_series) in text and '十一个核心系列' in text,
        'coreSeries=%r' % core_series)
    add('正式测试套件数与注册表一致', ('%d 套正式回归' % suites) in text, 'suites=%d' % suites)
    add('搜索评测口径与评测集一致',
        b.get('searchEvalCases') == 58 and (r7, r8, r9, r10, r11) == (12, 12, 12, 12, 12)
        and '58 条冻结搜索评测' in text and 'R7/R8/R9/R10/R11 各 12 条领域评测' in text,
        'frozen=%r r7=%d r8=%d r9=%d r10=%d r11=%d' % (b.get('searchEvalCases'), r7, r8, r9, r10, r11))
    add('知识图谱统计与实时间清单一致',
        all(s in text for s in (
            '{:,}'.format(b.get('graphNodes')),
            '{:,}'.format(b.get('graphExplicitEdges')),
            '{:,}'.format(b.get('graphSeriesEdges')),
            '%d 个历史孤立节点' % b.get('graphIsolated'))),
        'nodes=%r explicit=%r series=%r isolated=%r' % (
            b.get('graphNodes'), b.get('graphExplicitEdges'), b.get('graphSeriesEdges'), b.get('graphIsolated')))
    ok = all(c['ok'] for c in checks)
    return {'ok': ok, 'readme': os.path.relpath(readme_path, root), 'checks': checks}


def main(argv=None):
    ap = argparse.ArgumentParser(description='README 内容统计一致性检查（M5A-5）')
    ap.add_argument('--check', action='store_true', help='只读校验（默认行为）')
    ap.add_argument('--json', help='写出校验结果 JSON')
    args = ap.parse_args(argv)
    res = check(ROOT)
    for c in res['checks']:
        print('[%s] %s%s' % ('PASS' if c['ok'] else 'FAIL', c['name'],
                             '' if c['ok'] else ' :: ' + c['detail']))
    print('README_STATS: %s (%d/%d)' % ('PASS' if res['ok'] else 'FAIL',
                                        sum(1 for c in res['checks'] if c['ok']), len(res['checks'])))
    if args.json:
        out = os.path.abspath(args.json)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(res, f, ensure_ascii=False, indent=2)
            f.write('\n')
    return 0 if res['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
