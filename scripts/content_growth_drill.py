#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4C-R：五种内容规模（A/B/C/D/E）隔离增长验证与统一资源测量。

复用 M4C maintenance_drill.py 的隔离副本/确定性内容生成/现有发布命令组合：
  A 正式基线 90/212（只读正式根）
  B R7   102/242  (+12 文章, +30 论文)
  C R8   114/272  (+24 文章, +60 论文)
  D R12  162/392  (+72 文章, +180 论文)
  E 压力 300/1000 (+210 文章, +788 论文)

每个非 A 场景在系统临时目录隔离副本内执行：
  public_papers --sync → build_content --sync → gen_post_pages --sync →
  record-sw-baseline（隔离树）→ content_audit / resource_budget → Playwright 探针；
结束后清理隔离树并确认正式内容规模/ID 不变。本脚本不提交、不推送、不合并、不改 Pages。
"""
import argparse
import csv
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(SCRIPT_DIR)
for _p in (REPO_DIR, SCRIPT_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import gen_feed as g  # noqa: E402
import split_posts as sp  # noqa: E402
import content_audit as ca  # noqa: E402
import resource_budget as rb  # noqa: E402
import maintenance_drill as md  # noqa: E402

DRILL_DATE = '2026-12-17'
SCENARIOS = [
    ('A', '正式基线', 90, 212, 0, 0),
    ('B', 'R7', 102, 242, 12, 30),
    ('C', 'R8', 114, 272, 24, 60),
    ('D', 'R12', 162, 392, 72, 180),
    ('E', '中长期压力', 300, 1000, 210, 788),
]
BUDGET = 640000


def _read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def _write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def _run(cmd, cwd=REPO_DIR):
    proc = subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          encoding='utf-8', errors='replace')
    return {'cmd': ' '.join(cmd), 'code': proc.returncode, 'output': proc.stdout[-3000:]}


def _parse_posts(data_js_path):
    text = _read(data_js_path)
    arr, _ = g._read_value(text, g.find_assignment(text, 'POSTS'))
    return arr, text


def _drill_posts(count):
    posts = []
    data_path = os.path.join(REPO_DIR, 'js', 'data.js')
    existing, _ = _parse_posts(data_path)
    series_a = '工业机器人与智能制造系列'
    series_b = '机器人软件工程与仿真系列'
    max_order = {}
    for s in (series_a, series_b):
        orders = [p.get('seriesOrder') for p in existing if p.get('series') == s and isinstance(p.get('seriesOrder'), int)]
        max_order[s] = max(orders) if orders else 0
    ids = ['growth-drill-post-%03d' % i for i in range(1, count + 1)]
    paper_ids = ['pub-growth-paper-%03d' % i for i in range(1, count + 1)]
    for i, pid in enumerate(ids, start=1):
        n = i
        series = series_a if i <= (count + 1) // 2 else series_b
        series_order = max_order[series] + (i if i <= (count + 1) // 2 else i - (count + 1) // 2)
        tags = ['内容治理演练', 'Content-R7', '智能制造' if i <= (count + 1) // 2 else '软件工程', '机器人']
        body_links = []
        if i > 1:
            body_links.append('[[post:%s]]' % ids[i - 2])
        if i < count:
            body_links.append('[[post:%s|下一篇演练文章]]' % ids[i])
        paper_id = paper_ids[(i - 1) % len(paper_ids)]
        md_text = (
            '# M4C-R 内容扩展演练文章 %03d：内容治理与可复现发布\n\n'
            '本文仅存在于隔离演练树，用于验证五规模内容扩展、引用、图谱、搜索索引与静态页派生产物。\n\n'
            '## 关联与引用\n\n'
            '- 引用论文: [演练论文](#/papers?kind=paper&target=%s)\n'
            '- 实验室入口: [二连杆运动学实验室](#/lab/robot-2r)\n'
            '%s\n\n'
            '## 代码块保护\n\n'
            '```md\n'
            '[[post:this-link-is-inside-code-fence-and-must-be-ignored]]\n'
            '```\n\n'
            '## 结论\n\n'
            '确定性内容 %03d，用于验证搜索索引、静态页、RSS、sitemap 与图谱同步。\n'
        ) % (
            n, paper_id,
            ('\n'.join('- 站内引用: ' + x for x in body_links)) if body_links else '- 无额外站内引用',
            n,
        )
        posts.append({
            'id': pid,
            'title': 'M4C-R 演练文章 %03d：内容治理与可复现发布' % n,
            'date': '2026-12-%02d' % (1 + ((i - 1) % 28)),
            'tags': tags,
            'excerpt': '隔离演练用第 %03d 篇文章，验证新增内容、引用、图谱、搜索索引与静态页派生产物。' % n,
            'series': series,
            'seriesOrder': series_order,
            'readingMinutes': 1,
            '_body': md_text,
        })
    return posts


def _drill_papers(count):
    papers = []
    for i in range(1, count + 1):
        typ = ('conferencePaper', 'preprint', 'journalArticle')[i % 3]
        papers.append({
            'id': 'pub-growth-paper-%03d' % i,
            'title': 'M4C-R 演练论文 %03d：治理契约与确定性构建' % i,
            'authors': 'Drill Author %03d, Li Ming, et al.' % i,
            'type': typ,
            'date': '2026-12-%02d' % (1 + (i % 28)),
            'venue': 'M4CR Growth Drill Venue',
            'abstract': '隔离演练用第 %03d 篇论文摘要，验证公开文献源合并、分类索引与引用去重。' % i,
            'url': 'https://example.invalid/m4cr-drill/paper-%03d' % i,
            'category': '内容治理演练',
            'collections': ['内容治理演练', '内容治理'],
            'retrievedAt': DRILL_DATE,
        })
    return papers


def _append_posts(data_js_path, posts):
    text = _read(data_js_path)
    start = g.find_assignment(text, 'POSTS')
    arr, end = g._read_value(text, start)
    if not isinstance(arr, list):
        raise RuntimeError('POSTS 不是数组')
    blocks = []
    for p in posts:
        fields = []
        for key in ('id', 'title', 'date', 'tags', 'excerpt', 'series', 'seriesOrder', 'readingMinutes'):
            val = p[key]
            if key in ('seriesOrder', 'readingMinutes'):
                fields.append('    %s: %d' % (key, val))
            elif key == 'tags':
                fields.append('    tags: [%s]' % ', '.join(sp.js_string(t) for t in val))
            else:
                fields.append('    %s: %s' % (key, sp.js_string(val)))
        blocks.append('  {\n' + ',\n'.join(fields) + '\n  }')
    before = text[:end - 1].rstrip()
    after = text[end - 1:]
    new_text = before + ',\n' + ',\n'.join(blocks) + '\n' + after
    m = re.search(r"const TAG_ORDER = \[(.*?)\];", new_text, re.S)
    if m:
        inner = m.group(1)
        missing = [t for t in ('内容治理演练', 'Content-R7') if sp.js_string(t) not in inner]
        if missing:
            new_inner = inner + ''.join(', ' + sp.js_string(t) for t in missing)
            new_text = new_text[:m.start(1)] + new_inner + new_text[m.end(1):]
    _write(data_js_path, new_text)


def _append_papers(public_json_path, papers):
    data = json.loads(_read(public_json_path))
    existing = {p.get('id') for p in data}
    for p in papers:
        if p['id'] in existing:
            raise RuntimeError('演练论文 id 已存在: %s' % p['id'])
        data.append(p)
    _write(public_json_path, json.dumps(data, ensure_ascii=False, indent=2) + '\n')


def _patch_route(tech_nav_path, ids):
    text = _read(tech_nav_path)
    anchor = "articleIds: ['robot-lie-groups-se3-kinematics', 'robot-inverse-kinematics-jacobian-singularity']"
    if anchor not in text:
        raise RuntimeError('未找到 fundamentals 路线首阶段锚点')
    extra = ''.join(", '%s'" % pid for pid in ids)
    new_anchor = anchor[:-1] + extra + ']'
    _write(tech_nav_path, text.replace(anchor, new_anchor, 1))


def _formal_fingerprint(root):
    rep = ca.run_audit(root)
    b = rep['baseline']
    posts_html = [n for n in os.listdir(os.path.join(root, 'posts')) if n.endswith('.html')]
    return {
        'posts': b.get('posts'), 'papers': b.get('papers'), 'graphNodes': b.get('graphNodes'),
        'staticPages': len(posts_html), 'sitemap': b.get('sitemap'),
        'postIdsSha256': b.get('postIdsSha256'), 'paperIdsSha256': b.get('paperIdsSha256'),
    }


def _structural(root):
    st = rb.compute_status(root)
    rep = ca.run_audit(root)
    b = rep['baseline']
    html_bytes = (st['firstScreen'] or {}).get('htmlBytes') or 0
    js_bytes = st['budget']['firstScreenJsBytes']
    css_bytes = st['firstScreen']['cssBytes']
    sw_digest = st['sw'].get('assetDigest') or {}
    return {
        'firstScreenJsBytes': js_bytes,
        'firstScreenCssBytes': css_bytes,
        'firstScreenHtmlBytes': html_bytes,
        'firstScreenAllCriticalBytes': js_bytes + css_bytes + html_bytes,
        'firstScreenJsRequests': st['firstScreen']['jsRequestCount'],
        'firstScreenCssRequests': st['firstScreen']['cssRequestCount'],
        'firstScreenTotalRequests': st['firstScreen']['jsRequestCount'] + st['firstScreen']['cssRequestCount'] + 1,
        'headroomBytes': st['budget']['headroomBytes'],
        'budgetBytes': st['budget']['firstScreenJsBudgetBytes'],
        'overBudget': st['budget']['overBudget'],
        'scripts': [{'path': f['path'], 'bytes': f['bytes']} for f in st['firstScreen']['scripts']],
        'posts': b.get('posts'), 'papers': b.get('papers'), 'graphNodes': b.get('graphNodes'),
        'staticPages': b.get('staticPages'), 'sitemap': b.get('sitemap'),
        'searchIndexBytes': (st['searchIndex'] or {}).get('bytes'),
        'contentLinksBytes': (st['graph'].get('file') or {}).get('bytes'),
        'swCacheVersion': st['sw'].get('cacheVersion'),
        'swAssetDigest': sw_digest.get('digest'),
        'swTotalBytes': sw_digest.get('totalBytes'),
        'swAssetCount': sw_digest.get('assetCount'),
        'swListStats': {k: {'count': v.get('count'), 'bytes': v.get('bytes')}
                        for k, v in (st['sw'].get('listStats') or {}).items()},
        'auditSummary': rep['summary'],
        'blockers': [f for f in rep['findings'] if f['severity'] == ca.BLOCKER],
        'resourceBlockers': st.get('findings') and [f for f in st['findings'] if f['severity'] == 'BLOCKER'] or [],
    }


def _probe(root, out_path, scenario):
    cmd = ['node', os.path.join(REPO_DIR, 'tests', 'perf', 'm4cr-growth-probe.js'),
           '--root', root, '--out', out_path, '--scenario', scenario]
    step = _run(cmd)
    data = {}
    if os.path.isfile(out_path):
        try:
            data = json.loads(_read(out_path))
        except ValueError:
            data = {}
    return step, data


def run_scenario(src_root, work_root, name, label, target_posts, target_papers, add_posts, add_papers, probe_dir):
    if add_posts == 0:
        iso = src_root
        steps = []
    else:
        iso = os.path.join(work_root, 'iso-' + name)
        md.make_isolated_copy(src_root, iso)
        posts = _drill_posts(add_posts)
        papers = _drill_papers(add_papers)
        _append_posts(os.path.join(iso, 'js', 'data.js'), posts)
        for p in posts:
            _write(os.path.join(iso, 'data', 'posts', p['id'] + '.md'), p['_body'])
        _append_papers(os.path.join(iso, 'data', 'papers', 'public-papers.json'), papers)
        _patch_route(os.path.join(iso, 'js', 'tech-navigation.js'), [p['id'] for p in posts])
        steps = []
        steps.append(('public_papers --sync', _run([
            sys.executable, os.path.join(SCRIPT_DIR, 'public_papers.py'),
            '--public-json', os.path.join(iso, 'data', 'papers', 'public-papers.json'),
            '--papers-js', os.path.join(iso, 'js', 'papers.js'), '--sync'])))
        steps.append(('build_content --sync', _run([
            sys.executable, os.path.join(SCRIPT_DIR, 'build_content.py'),
            '--root', iso, '--sync', '--now', DRILL_DATE + 'T00:00:00+00:00'])))
        steps.append(('gen_post_pages --sync', _run([
            'node', os.path.join(REPO_DIR, 'gen_post_pages.js'),
            '--root', iso, '--out-dir', iso, '--sync', '--now', DRILL_DATE])))
        sw_path = os.path.join(iso, 'sw.js')
        sw_text = _read(sw_path)
        cur = re.search(r"const CACHE_VERSION = '([^']+)';", sw_text)
        new_ver = '2026-12-17-3'
        sw_new = re.sub(r"const CACHE_VERSION = '[^']+';",
                        "const CACHE_VERSION = '%s';" % new_ver, sw_text, count=1)
        if sw_new == sw_text and cur and cur.group(1) != new_ver:
            raise RuntimeError('未能更新隔离 sw.js CACHE_VERSION')
        _write(sw_path, sw_new)
        steps.append(('record-sw-baseline (isolated)', _run([
            sys.executable, os.path.join(SCRIPT_DIR, 'resource_budget.py'),
            '--root', iso, '--record-sw-baseline', '--now', DRILL_DATE])))
        steps.append(('content_audit (isolated)', _run([
            sys.executable, os.path.join(SCRIPT_DIR, 'content_audit.py'), '--root', iso,
            '--json', os.path.join(work_root, 'audit-' + name + '.json')])))
        steps.append(('resource_budget --check (isolated)', _run([
            sys.executable, os.path.join(SCRIPT_DIR, 'resource_budget.py'), '--root', iso,
            '--json', os.path.join(work_root, 'budget-' + name + '.json')])))
    structural = _structural(iso)
    probe_out = os.path.join(probe_dir, 'scale-%s.json' % name)
    probe_step, probe_data = _probe(iso, probe_out, name)
    return {
        'scenario': name, 'label': label,
        'target': {'posts': target_posts, 'papers': target_papers},
        'additions': {'posts': add_posts, 'papers': add_papers},
        'steps': [{'name': n, 'code': s['code'], 'tail': s['output'][-400:]} for n, s in steps],
        'probeStep': {'code': probe_step['code']},
        'structural': structural,
        'runtime': probe_data.get('runtime') if probe_data else None,
        'probeOk': bool(probe_data.get('ok')) and probe_step['code'] == 0,
        'auditOk': structural['auditSummary']['blockers'] == 0 and not structural['blockers'],
        'budgetOk': structural['firstScreenJsBytes'] <= BUDGET,
        'countsOk': structural['posts'] == target_posts and structural['papers'] == target_papers,
        'iso': iso if add_posts == 0 else '(isolated temp)',
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description='M4C-R 五规模隔离内容增长验证')
    ap.add_argument('--json', default='', help='输出五规模 JSON 结果路径')
    ap.add_argument('--csv', default='', help='输出五规模 CSV 摘要路径')
    ap.add_argument('--probe-dir', default='', help='各规模探针 JSON 目录（默认与 --json 同目录）')
    ap.add_argument('--keep-work-dir', action='store_true')
    args = ap.parse_args(argv)
    out_json = os.path.abspath(args.json) if args.json else ''
    probe_dir = os.path.abspath(args.probe_dir) if args.probe_dir else (os.path.dirname(out_json) if out_json else REPO_DIR)
    os.makedirs(probe_dir, exist_ok=True)
    formal_before = _formal_fingerprint(REPO_DIR)
    work_root = tempfile.mkdtemp(prefix='m4cr-growth-')
    results = []
    try:
        for name, label, tp, tpa, ap_, apa in SCENARIOS:
            r = run_scenario(REPO_DIR, work_root, name, label, tp, tpa, ap_, apa, probe_dir)
            results.append(r)
            print('[%s] posts=%s papers=%s js=%s headroom=%s audit=%s budget=%s probe=%s' % (
                name, r['structural']['posts'], r['structural']['papers'],
                r['structural']['firstScreenJsBytes'], r['structural']['headroomBytes'],
                r['auditOk'], r['budgetOk'], r['probeOk']))
    finally:
        if not args.keep_work_dir:
            shutil.rmtree(work_root, ignore_errors=True)
        else:
            print('KEEP ' + work_root)
    formal_after = _formal_fingerprint(REPO_DIR)
    baseline = results[0]['structural']
    for r in results:
        s = r['structural']
        s['jsDeltaFromA'] = s['firstScreenJsBytes'] - baseline['firstScreenJsBytes']
        s['criticalDeltaFromA'] = s['firstScreenAllCriticalBytes'] - baseline['firstScreenAllCriticalBytes']
    out = {
        'schemaVersion': 1,
        'phase': 'M4CR',
        'generatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'budgetBytes': BUDGET,
        'formalBefore': formal_before,
        'formalAfter': formal_after,
        'formalUnchanged': formal_before == formal_after,
        'scenarios': results,
        'hardTargets': {
            'AtoDWithinBudget': all(r['structural']['firstScreenJsBytes'] <= BUDGET for r in results if r['scenario'] in 'ABCD'),
            'EWithinBudget': next(r['structural']['firstScreenJsBytes'] <= BUDGET for r in results if r['scenario'] == 'E'),
            'allProbesOk': all(r['probeOk'] for r in results),
            'allAuditsOk': all(r['auditOk'] and r['countsOk'] for r in results),
        },
    }
    if out_json:
        _write(out_json, json.dumps(out, ensure_ascii=False, indent=2) + '\n')
    if args.csv:
        rows = []
        for r in results:
            s = r['structural']; rt = r['runtime'] or {}
            fs = rt.get('firstScreen') or {}
            search = rt.get('search') or {}
            post = rt.get('postDirect') or {}
            swc = rt.get('swCache') or {}
            rows.append({
                'scenario': r['scenario'], 'label': r['label'],
                'target_posts': r['target']['posts'], 'target_papers': r['target']['papers'],
                'posts': s['posts'], 'papers': s['papers'],
                'first_screen_js_bytes': s['firstScreenJsBytes'],
                'first_screen_js_budget_bytes': s['budgetBytes'],
                'headroom_bytes': s['headroomBytes'],
                'first_screen_js_delta_from_A': s['jsDeltaFromA'],
                'first_screen_all_critical_bytes': s['firstScreenAllCriticalBytes'],
                'first_screen_all_critical_delta_from_A': s['criticalDeltaFromA'],
                'first_screen_requests': s['firstScreenTotalRequests'],
                'runtime_js_requests': fs.get('jsRequestCount'),
                'runtime_js_bytes': fs.get('jsBytes'),
                'runtime_total_resource_bytes': fs.get('totalResourceBytes'),
                'search_cold_ms': search.get('coldMs'),
                'search_warm_ms': search.get('warmMs'),
                'search_cold_bytes': search.get('coldBytes'),
                'search_warm_bytes': search.get('warmBytes'),
                'post_direct_ms': post.get('ms'),
                'post_direct_ok': post.get('ok'),
                'sw_cache_entries': swc.get('entries'),
                'sw_cache_bytes': swc.get('bytes'),
                'sw_offline_home_ok': swc.get('offlineHomeOk'),
                'sw_cache_version': s['swCacheVersion'],
                'sw_asset_count': s['swAssetCount'],
                'audit_ok': r['auditOk'],
                'budget_ok': r['budgetOk'],
                'probe_ok': r['probeOk'],
                'iso': r['iso'],
            })
        os.makedirs(os.path.dirname(os.path.abspath(args.csv)), exist_ok=True)
        with open(args.csv, 'w', encoding='utf-8', newline='') as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
    print(json.dumps(out['hardTargets'], ensure_ascii=False))
    ok = out['formalUnchanged'] and all(r['auditOk'] and r['countsOk'] and r['probeOk'] for r in results) and out['hardTargets']['AtoDWithinBudget']
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())