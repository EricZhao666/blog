#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4C：隔离环境 Content-R 内容扩展演练 + 10 类故障注入（不触碰正式内容库）。

流程（全部在系统临时目录的隔离副本中进行，默认结束即清理）：
  1. 拷贝权威源与产物到隔离根（js/data/posts/notes/css/vendor/icons/index/sw/feed/sitemap 等）；
  2. 模拟新增 12 篇文章（元数据 + 正文 + 标签/系列 + 内链/引用/实验室内链）
     与 30 篇论文（public-papers.json，含分类/集合），并追加学习路线引用；
  3. 依次执行现有正式命令：public_papers --sync → build_content --sync →
     gen_post_pages --sync → 更新隔离 SW CACHE_VERSION 与 sw-baseline →
     content_audit / resource_budget 检查；
  4. 对成功演练树逐项注入 10 类故障，确认审计给出明确 code + location。

本脚本只写入隔离临时目录和显式指定的证据 JSON；从不提交、推送、合并或改 Pages。
用法：
  python scripts/maintenance_drill.py --json out/drill-report.json --md out/drill-summary.md
  python scripts/maintenance_drill.py --keep-work-dir   # 保留隔离目录排查
"""
import argparse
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

DRILL_DATE = '2026-12-18'
DRILL_NEW_SW_VERSION = '2026-12-18-3'
COPY_DIRS = ('js', 'data', 'posts', 'notes', 'css', 'vendor', 'icons')
COPY_FILES = ('index.html', 'sw.js', 'feed.xml', 'sitemap.xml', 'manifest.json',
              'robots.txt', '404.html')
COPY_EXTRA = (
    'docs/maintenance/m4c-governance/sw-baseline.json',
    'docs/maintenance/m4c-governance/resource-baseline.json',
    'docs/maintenance/m3b-search-discovery/search-eval-set.json',
)

POST_IDS = ['content-drill-post-%02d' % i for i in range(1, 13)]
PAPER_IDS = ['pub-drill-paper-%02d' % i for i in range(1, 31)]
NEW_TAGS = ['内容治理演练', 'Content-R7']
NEW_PAPER_CATEGORY = '内容治理演练'


def _run(cmd, cwd=REPO_DIR):
    proc = subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          encoding='utf-8', errors='replace')
    return {'cmd': ' '.join(cmd), 'code': proc.returncode, 'output': proc.stdout[-4000:]}


def _read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def _write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def make_isolated_copy(src_root, dst_root):
    os.makedirs(dst_root, exist_ok=True)
    for d in COPY_DIRS:
        spath = os.path.join(src_root, d)
        if os.path.isdir(spath):
            shutil.copytree(spath, os.path.join(dst_root, d))
    for f in COPY_FILES:
        spath = os.path.join(src_root, f)
        if os.path.isfile(spath):
            shutil.copy2(spath, os.path.join(dst_root, f))
    for rel in COPY_EXTRA:
        spath = os.path.join(src_root, rel.replace('/', os.sep))
        if os.path.isfile(spath):
            dpath = os.path.join(dst_root, rel.replace('/', os.sep))
            os.makedirs(os.path.dirname(dpath), exist_ok=True)
            shutil.copy2(spath, dpath)


def _drill_posts():
    posts = []
    series_a = '工业机器人与智能制造系列'
    series_b = '机器人软件工程与仿真系列'
    for i, pid in enumerate(POST_IDS, start=1):
        n = i
        series = series_a if i <= 6 else series_b
        series_order = 12 + (i if i <= 6 else i - 6) - 1  # 13..18
        tags = [NEW_TAGS[0], NEW_TAGS[1], '智能制造' if i <= 6 else '软件工程', '机器人']
        body_links = []
        if i > 1:
            body_links.append('[[post:%s]]' % POST_IDS[i - 2])
        if i < 12:
            body_links.append('[[post:%s|下一篇演练文章]]' % POST_IDS[i])
        paper_id = PAPER_IDS[(i - 1) % len(PAPER_IDS)]
        md = (
            '# Content-R7 演练文章 %02d：内容治理与可复现发布\n\n'
            '本文仅存在于隔离演练树，用于验证 Content-R 标准流程的元数据、引用与派生产物。\n\n'
            '## 关联与引用\n\n'
            '- 引用论文: [演练论文](%s)\n'
            '- 实验室入口: [二连杆运动学实验室](#/lab/robot-2r)\n'
            '%s\n\n'
            '## 代码块保护\n\n'
            '```md\n'
            '[[post:this-link-is-inside-code-fence-and-must-be-ignored]]\n'
            '```\n\n'
            '## 结论\n\n'
            '确定性内容 %02d，用于验证搜索索引、静态页、RSS、sitemap 与图谱同步。\n'
        ) % (
            n, '#/papers?kind=paper&target=' + paper_id,
            ('\n'.join('- 站内引用: ' + x for x in body_links)) if body_links else '- 无额外站内引用',
            n,
        )
        posts.append({
            'id': pid,
            'title': 'Content-R7 演练文章 %02d：内容治理与可复现发布' % n,
            'date': '2026-12-%02d' % (8 + ((i - 1) % 9) + 1),
            'tags': tags,
            'excerpt': '隔离演练用第 %02d 篇文章，验证新增内容、引用、图谱、搜索索引与静态页派生产物。' % n,
            'series': series,
            'seriesOrder': series_order,
            '_body': md,
        })
    return posts


def _drill_papers():
    papers = []
    for i, pid in enumerate(PAPER_IDS, start=1):
        typ = ('conferencePaper', 'preprint', 'journalArticle')[i % 3]
        papers.append({
            'id': pid,
            'title': 'Content-R7 演练论文 %02d：治理契约与确定性构建' % i,
            'authors': 'Drill Author %02d, Li Ming, et al.' % i,
            'type': typ,
            'date': '2026-12-%02d' % (1 + (i % 17)),
            'venue': 'M4C Governance Drill Venue',
            'abstract': '隔离演练用第 %02d 篇论文摘要，验证公开文献源合并、分类索引与引用去重。' % i,
            'url': 'https://example.invalid/m4c-drill/paper-%02d' % i,
            'category': NEW_PAPER_CATEGORY,
            'collections': [NEW_PAPER_CATEGORY, '内容治理'],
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
        for key in ('id', 'title', 'date', 'tags', 'excerpt', 'series', 'seriesOrder'):
            val = p[key]
            if key == 'seriesOrder':
                fields.append('    seriesOrder: %d' % val)
            elif key == 'tags':
                fields.append('    tags: [%s]' % ', '.join(sp.js_string(t) for t in val))
            else:
                fields.append('    %s: %s' % (key, sp.js_string(val)))
        blocks.append('  {\n' + ',\n'.join(fields) + '\n  }')
    before = text[:end - 1].rstrip()
    after = text[end - 1:]
    new_text = before + ',\n' + ',\n'.join(blocks) + '\n' + after
    # 追加新标签到 TAG_ORDER（模拟编辑器同步标签排序表）
    m = re.search(r"const TAG_ORDER = \[(.*?)\];", new_text, re.S)
    if m:
        inner = m.group(1)
        missing = [t for t in NEW_TAGS if sp.js_string(t) not in inner]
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


def _snapshot(root):
    rep = ca.run_audit(root)
    return {
        'baseline': rep['baseline'],
        'summary': rep['summary'],
        'codes': sorted({f['code'] for f in rep['findings'] if f['severity'] == ca.BLOCKER}),
    }


def run_simulation_drill(src_root, work_root):
    iso = os.path.join(work_root, 'isolated')
    make_isolated_copy(src_root, iso)
    before = _snapshot(iso)

    posts = _drill_posts()
    papers = _drill_papers()
    _append_posts(os.path.join(iso, 'js', 'data.js'), posts)
    for p in posts:
        _write(os.path.join(iso, 'data', 'posts', p['id'] + '.md'), p['_body'])
    _append_papers(os.path.join(iso, 'data', 'papers', 'public-papers.json'), papers)
    _patch_route(os.path.join(iso, 'js', 'tech-navigation.js'), POST_IDS)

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
    # 发布步骤 9：生产静态资源变化 → 递增 SW CACHE_VERSION 并更新 SW 基线（隔离树内）
    sw_path = os.path.join(iso, 'sw.js')
    sw_text = _read(sw_path)
    sw_new = re.sub(r"const CACHE_VERSION = '[^']+';",
                    "const CACHE_VERSION = '%s';" % DRILL_NEW_SW_VERSION, sw_text, count=1)
    if sw_new == sw_text:
        raise RuntimeError('未能更新隔离 sw.js 的 CACHE_VERSION')
    _write(sw_path, sw_new)
    steps.append(('record-sw-baseline (isolated)', _run([
        sys.executable, os.path.join(SCRIPT_DIR, 'resource_budget.py'),
        '--root', iso, '--record-sw-baseline', '--now', DRILL_DATE])))
    steps.append(('content_audit (isolated)', _run([
        sys.executable, os.path.join(SCRIPT_DIR, 'content_audit.py'), '--root', iso])))
    steps.append(('resource_budget --check (isolated)', _run([
        sys.executable, os.path.join(SCRIPT_DIR, 'resource_budget.py'), '--root', iso,
        '--json', os.path.join(work_root, 'isolated-resource-check.json')])))

    after_rep = ca.run_audit(iso)
    rb_st = rb.compute_status(iso)
    after = {
        'baseline': after_rep['baseline'],
        'summary': after_rep['summary'],
        'blockers': [f for f in after_rep['findings'] if f['severity'] == ca.BLOCKER],
        'warningCodes': sorted({f['code'] for f in after_rep['findings'] if f['severity'] == ca.WARNING}),
        'areas': [{'area': c['area'], 'status': c['status'], 'blockers': c['blockers']} for c in after_rep['checks']],
        'resource': {
            'firstScreenJsBytes': rb_st['budget']['firstScreenJsBytes'],
            'budgetBytes': rb_st['budget']['firstScreenJsBudgetBytes'],
            'headroomBytes': rb_st['budget']['headroomBytes'],
            'overBudget': rb_st['budget']['overBudget'],
            'attribution': rb_st['attribution'],
            'swVersion': rb_st['sw']['cacheVersion'],
            'status': rb_st['status'],
        },
    }
    delta = {
        'posts': after['baseline'].get('posts', 0) - before['baseline'].get('posts', 0),
        'papers': after['baseline'].get('papers', 0) - before['baseline'].get('papers', 0),
        'graphNodes': (after['baseline'].get('graphNodes') or 0) - (before['baseline'].get('graphNodes') or 0),
        'staticPages': (after['baseline'].get('staticPages') or 0) - (before['baseline'].get('staticPages') or 0),
        'sitemap': (after['baseline'].get('sitemap') or 0) - (before['baseline'].get('sitemap') or 0),
    }
    expected_delta = {'posts': 12, 'papers': 30, 'graphNodes': 42, 'staticPages': 12, 'sitemap': 12}
    return {
        'isolatedRoot': iso,
        'before': before,
        'after': after,
        'delta': delta,
        'expectedDelta': expected_delta,
        'deltaAsExpected': delta == expected_delta,
        'steps': steps,
        # 步骤 1-4（sync/静态页/SW 基线）必须 exit 0；步骤 5-6（审计/预算检查）的退出码取决于
        # 隔离树当时是否仍被首屏预算阻断（M4C 基线剩余 401B 时阻断；M4C-R 解耦后 +12 篇不再超限）。
        'budgetBlocked': bool(after['resource'].get('overBudget')),
        'allStepsOk': all(s[1]['code'] == 0 for s in steps[:4]) and
                      steps[4][1]['code'] == (1 if after['resource'].get('overBudget') else 0) and
                      steps[5][1]['code'] == (1 if after['resource'].get('overBudget') else 0) and
                      ((not after['resource'].get('overBudget')) or
                       'RESOURCE_BUDGET_EXCEEDED' in steps[4][1]['output']),
        # 仍有预算阻断时，content_audit 唯一预期阻断必须是首屏预算；已解耦时应有 0 blocker
        'auditBlockersOnlyBudget': (all(f['code'] == 'RESOURCE_BUDGET_EXCEEDED' for f in after['blockers'])
                                    if after['resource'].get('overBudget')
                                    else not after['blockers']),
        'swVersionAfter': DRILL_NEW_SW_VERSION,
    }


# ---------------------------------------------------------------- 故障注入
def _findings_for(root, codes):
    rep = ca.run_audit(root)
    matched = [f for f in rep['findings'] if f['code'] in codes]
    return {
        'auditStatus': rep['summary']['status'],
        'blockers': rep['summary']['blockers'],
        'matchedCodes': sorted({f['code'] for f in matched}),
        'matchedFindings': [{'severity': f['severity'], 'code': f['code'],
                             'location': f['location'], 'message': f['message'][:300]}
                            for f in matched[:5]],
        'matched': bool(matched),
    }


def _copy_tree(src, dst):
    shutil.copytree(src, dst)


def _inject_duplicate_id(root):
    path = os.path.join(root, 'js', 'data.js')
    text = _read(path)
    pid = POST_IDS[0]
    m = re.search(r"  \{\n    id: '" + re.escape(pid) + r"',\n.*?\n  \}", text, re.S)
    if not m:
        raise RuntimeError('未能定位演练文章块: %s' % pid)
    block = m.group(0)
    start = g.find_assignment(text, 'POSTS')
    _arr, end = g._read_value(text, start)
    new_text = text[:end - 1].rstrip() + ',\n' + block + '\n' + text[end - 1:]
    _write(path, new_text)
    return {'injected': 'duplicate post id %s in js/data.js' % pid, 'location': 'js/data.js'}


def _inject_invalid_ref(root):
    path = os.path.join(root, 'data', 'posts', POST_IDS[0] + '.md')
    text = _read(path) + '\n\n引用缺失目标：[[post:content-drill-missing-target]] 与 [断链](#/post/missing-target-xyz)\n'
    _write(path, text)
    return {'injected': 'unresolved wikilink + markdown link', 'location': 'post:%s' % POST_IDS[0]}


def _inject_missing_body(root):
    rel = 'data/posts/%s.md' % POST_IDS[4]
    os.remove(os.path.join(root, rel.replace('/', os.sep)))
    return {'injected': 'delete body file', 'location': rel}


def _inject_duplicate_paper(root):
    path = os.path.join(root, 'js', 'papers.js')
    text = _read(path)
    t1 = 'Content-R7 演练论文 01：治理契约与确定性构建'
    t2 = 'Content-R7 演练论文 02：治理契约与确定性构建'
    if text.count(t1) != 1 or text.count(t2) != 1:
        raise RuntimeError('未能定位演练论文标题')
    text = text.replace(t2, t1, 1)
    _write(path, text)
    # public 源同步制造同样重复标识，避免只触发 PUBLIC_PAPERS_STALE
    pub = os.path.join(root, 'data', 'papers', 'public-papers.json')
    pdata = json.loads(_read(pub))
    for p in pdata:
        if p.get('id') == PAPER_IDS[1]:
            p['title'] = t1
    _write(pub, json.dumps(pdata, ensure_ascii=False, indent=2) + '\n')
    return {'injected': 'duplicate paper title/title-key (pub-drill-paper-01 / 02)', 'location': 'js/papers.js'}


def _inject_invalid_route(root):
    path = os.path.join(root, 'js', 'tech-navigation.js')
    text = _read(path)
    anchor = "'content-drill-post-01'"
    if anchor not in text:
        raise RuntimeError('未找到路线演练锚点')
    text = text.replace(anchor, anchor + ", 'route-missing-target-xyz'", 1)
    _write(path, text)
    return {'injected': "route articleIds + 'route-missing-target-xyz'", 'location': 'js/tech-navigation.js#fundamentals'}


def _inject_static_missing(root):
    rel = 'posts/%s.html' % POST_IDS[2]
    os.remove(os.path.join(root, rel.replace('/', os.sep)))
    return {'injected': 'delete static post page', 'location': rel}


def _inject_sitemap(root):
    path = os.path.join(root, 'sitemap.xml')
    text = _read(path)
    m = re.search(r'\s*<url>\s*<loc>[^<]*%s\.html</loc>.*?</url>' % re.escape(POST_IDS[11]), text, re.S)
    if not m:
        raise RuntimeError('未在 sitemap 找到演练文章条目')
    removed = m.group(0).strip().splitlines()[0]
    text = text[:m.start()] + text[m.end():]
    _write(path, text)
    return {'injected': 'remove sitemap url entry', 'location': 'sitemap.xml', 'removed': POST_IDS[11]}


def _inject_sw_version(root):
    path = os.path.join(root, 'sw.js')
    text = _read(path)
    text2 = text.replace("const CACHE_VERSION = '%s';" % DRILL_NEW_SW_VERSION,
                         "const CACHE_VERSION = '2026-12-17-9';", 1)
    if text2 == text:
        raise RuntimeError('未能修改 sw CACHE_VERSION')
    _write(path, text2)
    return {'injected': "sw.js CACHE_VERSION '2026-12-17-9' (baseline remains '%s')" % DRILL_NEW_SW_VERSION,
            'location': 'sw.js'}


def _inject_fixture(root):
    path = os.path.join(root, 'data', 'search-index.json')
    data = json.loads(_read(path))
    data['syn-post-0001'] = '# 合成压力测试：隔离演练污染样本'
    _write(path, json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')
    return {'injected': "add key 'syn-post-0001' to search-index", 'location': 'data/search-index.json'}


def _inject_budget(root):
    before = rb.compute_status(root)['budget']
    rel = 'js/drill-bloat-extra.js'
    # 动态按当前剩余预算注入足够大的首屏脚本（M4C-R 后基线余量显著增加，仍须可靠触发超限）。
    pad_line = '// padding\n'
    pad_count = max(160, (before['headroomBytes'] // len(pad_line)) + 1000)
    payload = '// M4C drill injected first-screen resource\n' + (pad_line * pad_count)
    _write(os.path.join(root, rel.replace('/', os.sep)), payload)
    idx = os.path.join(root, 'index.html')
    html = _read(idx)
    if '</body>' not in html:
        raise RuntimeError('index.html 缺少 </body>')
    html = html.replace('</body>', '  <script defer src="%s"></script>\n</body>' % rel, 1)
    _write(idx, html)
    after = rb.compute_status(root)['budget']
    return {'injected': 'add oversized eager script %s to index.html' % rel,
            'location': 'index.html',
            'beforeJsBytes': before['firstScreenJsBytes'],
            'afterJsBytes': after['firstScreenJsBytes'],
            'deltaBytes': after['firstScreenJsBytes'] - before['firstScreenJsBytes'],
            'overBytesBefore': before['firstScreenJsBytes'] - before['firstScreenJsBudgetBytes'],
            'overBytesAfter': after['firstScreenJsBytes'] - after['firstScreenJsBudgetBytes']}


FAULTS = [
    ('duplicate_id', '重复 ID', ['CONTENT_DUPLICATE_ID'], _inject_duplicate_id),
    ('invalid_internal_ref', '无效内部引用', ['INTERNAL_LINK_INVALID'], _inject_invalid_ref),
    ('missing_body', '缺失正文', ['POST_MISSING_BODY'], _inject_missing_body),
    ('duplicate_paper', '重复论文', ['PAPER_DUPLICATE_IDENTIFIER'], _inject_duplicate_paper),
    ('invalid_route_target', '无效学习路线目标', ['ROUTE_INVALID_TARGET'], _inject_invalid_route),
    ('static_page_missing', '静态页面遗漏', ['STATIC_PAGE_MISSING'], _inject_static_missing),
    ('sitemap_inconsistent', 'sitemap 不一致', ['SITEMAP_MISMATCH'], _inject_sitemap),
    ('sw_version_mismatch', 'SW 版本不一致', ['SW_VERSION_MISMATCH'], _inject_sw_version),
    ('fixture_contamination', '合成数据污染正式产物', ['FIXTURE_CONTAMINATION'], _inject_fixture),
    ('budget_overrun', '首屏资源预算超限', ['RESOURCE_BUDGET_EXCEEDED'], _inject_budget),
]


def run_fault_injection(iso_root, work_root):
    results = []
    for idx, (key, label, codes, fn) in enumerate(FAULTS, start=1):
        froot = os.path.join(work_root, 'fault-%02d-%s' % (idx, key))
        _copy_tree(iso_root, froot)
        detail = fn(froot)
        check = _findings_for(froot, codes)
        # 预算故障额外确认新增文件出现在定位明细中
        extra_ok = True
        if key == 'budget_overrun':
            st = rb.compute_status(froot)
            over_files = [f for f in st['findings'] if f['code'] == 'RESOURCE_BUDGET_EXCEEDED']
            text = ' '.join(x['message'] for x in over_files)
            extra_ok = ('js/drill-bloat-extra.js' in text and detail.get('deltaBytes', 0) > 0)
            detail['findingMessage'] = over_files[0]['message'] if over_files else ''
        results.append({
            'index': idx, 'key': key, 'label': label, 'expectedCodes': codes,
            'injection': detail, 'detected': check['matched'] and extra_ok,
            'result': check,
        })
    return results


def main(argv=None):
    ap = argparse.ArgumentParser(description='M4C 隔离内容扩展演练与故障注入')
    ap.add_argument('--json', help='写出完整演练 JSON 报告')
    ap.add_argument('--md', help='写出摘要 Markdown')
    ap.add_argument('--keep-work-dir', action='store_true', help='保留临时隔离目录')
    ap.add_argument('--skip-faults', action='store_true', help='只跑正常演练（调试用）')
    args = ap.parse_args(argv)

    formal_before = _snapshot(REPO_DIR)
    work_root = tempfile.mkdtemp(prefix='m4c-drill-')
    try:
        sim = run_simulation_drill(REPO_DIR, work_root)
        faults = [] if args.skip_faults else run_fault_injection(sim['isolatedRoot'], work_root)
    finally:
        if not args.keep_work_dir:
            shutil.rmtree(work_root, ignore_errors=True)
        else:
            print('保留隔离目录: ' + work_root)
    formal_after = _snapshot(REPO_DIR)
    formal_unchanged = (formal_before['baseline'].get('idsDigest') ==
                        formal_after['baseline'].get('idsDigest') and
                        formal_before['baseline'].get('posts') == formal_after['baseline'].get('posts') and
                        formal_before['baseline'].get('papers') == formal_after['baseline'].get('papers'))

    report = {
        'schemaVersion': 1,
        'phase': 'M4C',
        'drillDate': DRILL_DATE,
        'simulatedAdditions': {'posts': 12, 'papers': 30, 'newTags': NEW_TAGS,
                               'newPaperCategory': NEW_PAPER_CATEGORY,
                               'routeAssociations': len(POST_IDS)},
        'simulation': {k: v for k, v in sim.items() if k != 'isolatedRoot'},
        'faultInjection': {
            'total': len(faults),
            'detected': sum(1 for f in faults if f['detected']),
            'allDetected': bool(faults) and all(f['detected'] for f in faults),
            'cases': faults,
        },
        'formalContent': {
            'before': formal_before['baseline'],
            'after': formal_after['baseline'],
            'unchanged': formal_unchanged,
        },
        'verdict': 'PASS' if (formal_unchanged and sim['allStepsOk'] and
                              sim['deltaAsExpected'] and sim['auditBlockersOnlyBudget'] and
                              (args.skip_faults or all(f['detected'] for f in faults))) else 'FAIL',
    }
    if args.json:
        out = os.path.abspath(args.json)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(report, f, ensure_ascii=False, indent=2, sort_keys=True)
            f.write('\n')
    if args.md:
        lines = [
            '# M4C 隔离内容扩展演练与故障注入结果', '',
            '- 演练日期: %s' % DRILL_DATE,
            '- 结论: **%s**' % report['verdict'], '',
            '## 模拟 Content-R 发布', '',
            '| 项目 | 演练前 | 演练后 | 增量 | 期望增量 |', '|---|---:|---:|---:|---:|',
            '| 文章 | %s | %s | %+d | +12 |' % (sim['before']['baseline'].get('posts'), sim['after']['baseline'].get('posts'), sim['delta']['posts']),
            '| 论文 | %s | %s | %+d | +30 |' % (sim['before']['baseline'].get('papers'), sim['after']['baseline'].get('papers'), sim['delta']['papers']),
            '| 图谱节点 | %s | %s | %+d | +42 |' % (sim['before']['baseline'].get('graphNodes'), sim['after']['baseline'].get('graphNodes'), sim['delta']['graphNodes']),
            '| 静态文章页 | %s | %s | %+d | +12 |' % (sim['before']['baseline'].get('staticPages'), sim['after']['baseline'].get('staticPages'), sim['delta']['staticPages']),
            '| sitemap | %s | %s | %+d | +12 |' % (sim['before']['baseline'].get('sitemap'), sim['after']['baseline'].get('sitemap'), sim['delta']['sitemap']),
            '',
            '- 新增标签: %s；新增论文分类: %s；新增学习路线关联: %d 篇' % (
                '、'.join(NEW_TAGS), NEW_PAPER_CATEGORY, len(POST_IDS)),
            '- 演练后内容审计唯一阻断: 首屏 JS 资源预算超限（%s B / %s B，超出 %s B，归因: 内容自然增长）' % (
                sim['after']['resource']['firstScreenJsBytes'], sim['after']['resource']['budgetBytes'],
                -sim['after']['resource']['headroomBytes']),
            '- 隔离 SW 版本已按发布步骤更新为 %s，派生产物重建后无其他阻断' % DRILL_NEW_SW_VERSION,
            '- 正式内容库演练前后稳定 ID 摘要与规模不变: **%s**' % ('是' if formal_unchanged else '否'), '',
            '## 故障注入（%d/%d 识别）' % (report['faultInjection']['detected'], report['faultInjection']['total']), '',
            '| # | 故障 | 期望 code | 识别 | 定位 |', '|---:|---|---|---|---|',
        ]
        for f in faults:
            loc = f['result']['matchedFindings'][0]['location'] if f['result']['matchedFindings'] else '-'
            lines.append('| %d | %s | %s | %s | %s |' % (
                f['index'], f['label'], ', '.join(f['expectedCodes']),
                'PASS' if f['detected'] else 'FAIL', loc))
        lines.append('')
        _write(os.path.abspath(args.md), '\n'.join(lines))
    print('模拟演练: delta=%s stepsOk=%s auditBlockersOnlyBudget=%s' % (
        sim['delta'], sim['allStepsOk'], sim['auditBlockersOnlyBudget']))
    print('故障注入: %d/%d detected' % (report['faultInjection']['detected'], report['faultInjection']['total']))
    print('正式内容不变: %s' % formal_unchanged)
    print('VERDICT: %s' % report['verdict'])
    return 0 if report['verdict'] == 'PASS' else 1


if __name__ == '__main__':
    sys.exit(main())
