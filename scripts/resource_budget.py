#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4C：统一资源预算记录、首屏门禁与 SW 版本/资源清单契约（纯 Python，只读）。

复用基础：
  - 首屏 JS/CSS：直接解析 index.html 的 <script src> / <link rel=stylesheet>；字节数与
    M4B-1 的 FIRST_SCREEN_JS 口径一致（4 个脚本的原始字节和，门禁 640,000 B）。
  - SW 资源清单：解析 sw.js 的 REQUIRED_ASSETS / OPTIONAL_CORE / OPTIONAL_ASSETS /
    FIRST_SCREEN_ASSETS；不执行 JS，不改变缓存策略。
  - 版本契约：sw.js CACHE_VERSION 必须与 docs/maintenance/m4c-governance/sw-baseline.json
    一致，且生产静态资源集合摘要一致；否则视为“资产已变但版本/基线未更新”。

用法：
  python scripts/resource_budget.py --check
  python scripts/resource_budget.py --check --root DIR --json out.json
  python scripts/resource_budget.py --record-sw-baseline --now 2026-12-17
  python scripts/resource_budget.py --record-resource-baseline --now 2026-12-17

本脚本只读检查；两个 --record-* 仅在显式传入时写入 docs/maintenance/m4c-governance/ 下的
治理基线文件，从不执行 git 提交/推送/合并，也不修改 Pages 配置。
"""
import argparse
import hashlib
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(SCRIPT_DIR)

DEFAULT_FIRST_SCREEN_JS_BUDGET = 640000
BASELINE_DIR = 'docs/maintenance/m4c-governance'
SW_BASELINE_REL = BASELINE_DIR + '/sw-baseline.json'
RESOURCE_BASELINE_REL = BASELINE_DIR + '/resource-baseline.json'
ATTRIBUTION_CATEGORIES = (
    '功能新增', '内容自然增长', '重复资源', '无效代码', '构建方式变化', '资源调度变化', '人工审查',
)

SCRIPT_RE = re.compile(r'<script\b[^>]*\bsrc="([^"]+)"[^>]*>', re.I)
STYLE_RE = re.compile(r'<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"', re.I)
SW_ARRAY_RE = re.compile(r'const\s+(REQUIRED_ASSETS|OPTIONAL_CORE|OPTIONAL_ASSETS|FIRST_SCREEN_ASSETS)\s*=\s*\[(.*?)\];', re.S)
SW_STRING_RE = re.compile(r"'([^']+)'|\"([^\"]+)\"")
CACHE_VERSION_RE = re.compile(r"const\s+CACHE_VERSION\s*=\s*['\"]([^'\"]+)['\"]")
VERSION_FORMAT_RE = re.compile(r'^\d{4}-\d{2}-\d{2}-\d+$')


def _read(path, mode='r'):
    with open(path, mode, **({} if 'b' in mode else {'encoding': 'utf-8'})) as f:
        return f.read()


def _read_text(path):
    try:
        return _read(path)
    except OSError:
        return None


def _sha256_bytes(buf):
    return hashlib.sha256(buf).hexdigest()


def _file_info(root, rel):
    path = os.path.join(root, rel.replace('/', os.sep))
    if not os.path.isfile(path):
        return None
    raw = _read(path, 'rb')
    return {'path': rel, 'bytes': len(raw), 'sha256': _sha256_bytes(raw)}


def _norm_asset_url(url, root_is_dot=False):
    """把 SW / index.html 中的相对 URL 归一为仓库相对路径；站点根保留为空串。"""
    u = url.strip()
    if u.startswith('./'):
        u = u[2:]
    elif u.startswith('/'):
        u = u[1:]
    if u in ('', '.'):
        return ''
    return u


def _asset_file(rel):
    return 'index.html' if rel == '' else rel


def first_screen_manifest(root):
    """解析 index.html 的本地首屏脚本与样式（按出现顺序，去重）。"""
    text = _read_text(os.path.join(root, 'index.html')) or ''
    scripts = []
    for src in SCRIPT_RE.findall(text):
        if re.match(r'^https?://|^//', src):
            continue
        rel = _norm_asset_url(src)
        if rel not in [x for x in scripts]:
            scripts.append(rel)
    styles = []
    for href in STYLE_RE.findall(text):
        if re.match(r'^https?://|^//', href):
            continue
        rel = _norm_asset_url(href)
        if rel not in [x for x in styles]:
            styles.append(rel)
    return scripts, styles


def parse_sw(root):
    """解析 sw.js：CACHE_VERSION + 四个资源数组 + 文件存在性/重复检测。"""
    path = os.path.join(root, 'sw.js')
    text = _read_text(path)
    info = {'present': text is not None, 'cacheVersion': None, 'lists': {},
            'findings': []}
    if text is None:
        info['findings'].append({'severity': 'BLOCKER', 'code': 'SW_FILE_MISSING',
                                 'location': 'sw.js', 'message': '缺少 sw.js'})
        return info
    m = CACHE_VERSION_RE.search(text)
    if not m:
        info['findings'].append({'severity': 'BLOCKER', 'code': 'SW_VERSION_MISSING',
                                 'location': 'sw.js', 'message': 'sw.js 中找不到 CACHE_VERSION'})
    else:
        info['cacheVersion'] = m.group(1)
        if not VERSION_FORMAT_RE.match(m.group(1)):
            info['findings'].append({'severity': 'BLOCKER', 'code': 'SW_VERSION_FORMAT',
                                     'location': 'sw.js',
                                     'message': 'CACHE_VERSION 不符合 YYYY-MM-DD-N 契约: %r' % m.group(1)})

    for name in ('REQUIRED_ASSETS', 'OPTIONAL_CORE', 'OPTIONAL_ASSETS', 'FIRST_SCREEN_ASSETS'):
        pat = re.compile(r'const\s+' + name + r'\s*=\s*\[(.*?)\];', re.S)
        mm = pat.search(text)
        if not mm:
            info['findings'].append({'severity': 'BLOCKER', 'code': 'SW_LIST_MISSING',
                                     'location': 'sw.js', 'message': '找不到资源清单数组 %s' % name})
            info['lists'][name] = []
            continue
        raw = [(a or b) for a, b in SW_STRING_RE.findall(mm.group(1))]
        rels = [_norm_asset_url(x) for x in raw if x not in ('#',)]
        info['lists'][name] = rels

    # 重复/缺失检查：REQUIRED 与两个可选安装清单互斥（FIRST_SCREEN_ASSETS 是分类视图，允许重叠）
    seen = {}
    for name in ('REQUIRED_ASSETS', 'OPTIONAL_CORE', 'OPTIONAL_ASSETS'):
        for rel in info['lists'].get(name, []):
            if rel in seen:
                info['findings'].append({'severity': 'BLOCKER', 'code': 'SW_ASSET_DUPLICATE',
                                         'location': 'sw.js',
                                         'message': '资源同时出现在 %s 与 %s: %s' % (
                                             seen[rel], name, rel or '(站点根)')})
            else:
                seen[rel] = name
    all_rels = set(seen) | set(info['lists'].get('FIRST_SCREEN_ASSETS', []))
    for rel in sorted(all_rels):
        if not os.path.isfile(os.path.join(root, _asset_file(rel).replace('/', os.sep))):
            info['findings'].append({'severity': 'BLOCKER', 'code': 'SW_ASSET_MISSING',
                                     'location': _asset_file(rel),
                                     'message': 'SW 清单资源在仓库中不存在: %s' % _asset_file(rel)})
    required = set(info['lists'].get('REQUIRED_ASSETS', []))
    optional = set(info['lists'].get('OPTIONAL_CORE', [])) | set(info['lists'].get('OPTIONAL_ASSETS', []))
    for rel in info['lists'].get('FIRST_SCREEN_ASSETS', []):
        if rel not in required and rel not in optional:
            info['findings'].append({'severity': 'WARNING', 'code': 'SW_FIRST_SCREEN_UNLISTED',
                                     'location': 'sw.js',
                                     'message': 'FIRST_SCREEN_ASSETS 条目未在安装/预热清单中: %s' % rel})
    info['listStats'] = {}
    for name in ('REQUIRED_ASSETS', 'OPTIONAL_CORE', 'OPTIONAL_ASSETS', 'FIRST_SCREEN_ASSETS'):
        rels = info['lists'].get(name, [])
        total = 0
        missing = 0
        for rel in rels:
            fi = _file_info(root, _asset_file(rel))
            if fi:
                total += fi['bytes']
            else:
                missing += 1
        info['listStats'][name] = {'count': len(rels), 'bytes': total, 'missing': missing}
    return info


def asset_digest(root, sw_info=None):
    """生产静态资源集合摘要：SW 四张清单（去重）+ index.html。"""
    sw_info = sw_info or parse_sw(root)
    rels = set()
    for name in ('REQUIRED_ASSETS', 'OPTIONAL_CORE', 'OPTIONAL_ASSETS', 'FIRST_SCREEN_ASSETS'):
        rels.update(sw_info['lists'].get(name, []))
    rels.add('index.html')
    items = []
    for rel in sorted(rels):
        fi = _file_info(root, _asset_file(rel))
        items.append((rel, fi['sha256'] if fi else 'MISSING', fi['bytes'] if fi else -1))
    h = hashlib.sha256()
    for rel, sha, size in items:
        h.update((rel + ':' + sha + ':' + str(size) + '\n').encode('utf-8'))
    return {'digest': h.hexdigest(), 'assetCount': len(rels),
            'totalBytes': sum(s for _, _, s in items if s >= 0),
            'missing': [rel for rel, sha, _ in items if sha == 'MISSING']}


def _load_json(path):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def compute_status(root):
    """计算当前资源/预算/SW 状态与 findings。"""
    root = os.path.abspath(root)
    findings = []
    scripts, styles = first_screen_manifest(root)
    script_files = []
    for rel in scripts:
        fi = _file_info(root, rel)
        if fi is None:
            findings.append({'severity': 'BLOCKER', 'code': 'FIRST_SCREEN_ASSET_MISSING',
                             'location': 'index.html', 'message': '首屏脚本不存在: %s' % rel})
            continue
        script_files.append(fi)
    style_files = []
    for rel in styles:
        fi = _file_info(root, rel)
        if fi is None:
            findings.append({'severity': 'BLOCKER', 'code': 'FIRST_SCREEN_ASSET_MISSING',
                             'location': 'index.html', 'message': '首屏样式不存在: %s' % rel})
            continue
        style_files.append(fi)

    rbase = _load_json(os.path.join(root, RESOURCE_BASELINE_REL.replace('/', os.sep))) or {}
    budget = int(rbase.get('firstScreenJsBudget') or DEFAULT_FIRST_SCREEN_JS_BUDGET)
    js_bytes = sum(f['bytes'] for f in script_files)
    css_bytes = sum(f['bytes'] for f in style_files)
    headroom = budget - js_bytes

    if js_bytes > budget:
        findings.append({
            'severity': 'BLOCKER', 'code': 'RESOURCE_BUDGET_EXCEEDED', 'location': 'index.html',
            'message': '首屏 JS %d B 超出预算 %d B（超出 %d B）；脚本: %s' % (
                js_bytes, budget, js_bytes - budget,
                ', '.join('%s=%d' % (f['path'], f['bytes']) for f in script_files)),
            'detail': {'budgetBytes': budget, 'jsBytes': js_bytes, 'overBytes': js_bytes - budget,
                       'files': [{'path': f['path'], 'bytes': f['bytes']} for f in script_files]},
        })

    # 重复首屏资源（同一内容哈希出现多次）
    by_hash = {}
    for f in script_files + style_files:
        by_hash.setdefault(f['sha256'], []).append(f['path'])
    for sha, rels in by_hash.items():
        if len(rels) > 1:
            findings.append({'severity': 'WARNING', 'code': 'RESOURCE_DUPLICATE_CONTENT',
                             'location': rels[0],
                             'message': '首屏资源内容重复（sha256 %s）: %s' % (sha[:12], ', '.join(rels))})

    sw = parse_sw(root)
    findings.extend(sw['findings'])
    digest = asset_digest(root, sw)
    sw_base = _load_json(os.path.join(root, SW_BASELINE_REL.replace('/', os.sep)))
    sw_contract = {'baselinePresent': sw_base is not None, 'baseline': sw_base,
                   'assetDigest': digest}
    if sw_base is None:
        findings.append({'severity': 'BLOCKER', 'code': 'SW_BASELINE_MISSING',
                         'location': SW_BASELINE_REL,
                         'message': '缺少 SW 版本基线（运行 python scripts/resource_budget.py --record-sw-baseline 生成）'})
    else:
        want_ver = sw_base.get('cacheVersion')
        if sw.get('cacheVersion') != want_ver:
            findings.append({'severity': 'BLOCKER', 'code': 'SW_VERSION_MISMATCH',
                             'location': 'sw.js',
                             'message': 'CACHE_VERSION 与基线不一致: sw.js=%r，基线=%r' % (
                                 sw.get('cacheVersion'), want_ver)})
        want_digest = sw_base.get('assetDigest')
        if want_digest != digest['digest']:
            findings.append({'severity': 'BLOCKER', 'code': 'SW_ASSET_DIGEST_MISMATCH',
                             'location': SW_BASELINE_REL,
                             'message': '生产静态资源摘要与基线不一致（资产已变但 CACHE_VERSION/基线未同步更新）'})

    # 搜索索引 / 图谱 / 可选资源体量
    search_fi = _file_info(root, 'data/search-index.json')
    graph_fi = _file_info(root, 'data/content-links.json')
    graph_data = _load_json(os.path.join(root, 'data', 'content-links.json')) or {}
    graph_stats = graph_data.get('stats') if isinstance(graph_data, dict) else None

    # 资源变更归因（对比 M4C 基线）
    attribution_rows = []
    if rbase:
        base_posts = rbase.get('posts')
        cur_posts = None
        data_js = _read_text(os.path.join(root, 'js', 'data.js'))
        if data_js:
            try:
                sys.path.insert(0, REPO_DIR)
                import gen_feed as g
                cur_posts, _ = g._read_value(data_js, g.find_assignment(data_js, 'POSTS'))
                cur_posts = len(cur_posts) if isinstance(cur_posts, list) else None
            except Exception:
                cur_posts = None
        base_files = {f['path']: f for f in (rbase.get('firstScreen', {}).get('files') or [])}
        cur_files = {f['path']: f for f in script_files}
        added = sorted(set(cur_files) - set(base_files))
        removed = sorted(set(base_files) - set(cur_files))
        if added or removed:
            attribution_rows.append({
                'category': '资源调度变化', 'resource': 'index.html',
                'baselineBytes': sum(f['bytes'] for f in base_files.values()),
                'currentBytes': js_bytes, 'deltaBytes': js_bytes - sum(f['bytes'] for f in base_files.values()),
                'attribution': '资源调度变化',
                'evidence': '首屏脚本集合变化: 新增 %s；移除 %s' % (added, removed),
            })
        for rel in sorted(set(cur_files) & set(base_files)):
            b, c = base_files[rel], cur_files[rel]
            if b.get('sha256') == c.get('sha256') and b.get('bytes') == c.get('bytes'):
                continue
            delta = c['bytes'] - int(b.get('bytes') or 0)
            if rel == 'js/data.js' and cur_posts is not None and base_posts is not None and cur_posts != base_posts:
                cat = '内容自然增长'
                evidence = '文章数 %s→%s' % (base_posts, cur_posts)
            elif any(c['sha256'] == o['sha256'] and o['path'] != rel for o in script_files + style_files):
                cat = '重复资源'
                evidence = '与另一首屏资源内容哈希相同'
            elif delta > 0:
                cat = '功能新增'
                evidence = '首屏脚本字节增长 +%d B（需在 PR 说明新增功能）' % delta
            elif delta < 0:
                cat = '无效代码'
                evidence = '首屏脚本字节减少 %d B（清理/精简）' % (-delta)
            else:
                cat = '构建方式变化'
                evidence = '字节数不变但内容哈希变化（构建产物变化）'
            attribution_rows.append({
                'category': cat, 'resource': rel, 'baselineBytes': b.get('bytes'),
                'currentBytes': c['bytes'], 'deltaBytes': delta,
                'attribution': cat, 'evidence': evidence,
            })
        for key, rel, cur_fi in (('searchIndexBytes', 'data/search-index.json', search_fi),
                                 ('contentLinksBytes', 'data/content-links.json', graph_fi)):
            if cur_fi and rbase.get(key) is not None and int(rbase.get(key)) != cur_fi['bytes']:
                delta = cur_fi['bytes'] - int(rbase[key])
                attribution_rows.append({
                    'category': '内容自然增长' if cur_posts and base_posts and cur_posts != base_posts else '人工审查',
                    'resource': rel, 'baselineBytes': int(rbase[key]), 'currentBytes': cur_fi['bytes'],
                    'deltaBytes': delta,
                    'attribution': '内容自然增长' if cur_posts and base_posts and cur_posts != base_posts else '人工审查',
                    'evidence': '内容规模/派生数据变化（posts %s→%s）' % (base_posts, cur_posts),
                })

    blockers = [f for f in findings if f['severity'] == 'BLOCKER']
    return {
        'root': root,
        'budget': {'firstScreenJsBudgetBytes': budget, 'firstScreenJsBytes': js_bytes,
                   'headroomBytes': headroom, 'overBudget': js_bytes > budget},
        'firstScreen': {
            'scripts': script_files, 'styles': style_files,
            'jsBytes': js_bytes, 'cssBytes': css_bytes,
            'htmlBytes': (_file_info(root, 'index.html') or {}).get('bytes', 0),
            'jsRequestCount': len(script_files), 'cssRequestCount': len(style_files),
        },
        'searchIndex': search_fi or {'path': 'data/search-index.json', 'missing': True},
        'graph': {'file': graph_fi, 'stats': graph_stats},
        'sw': {
            'cacheVersion': sw.get('cacheVersion'),
            'lists': sw.get('lists'), 'listStats': sw.get('listStats'),
            'assetDigest': digest,
            'baseline': sw_base,
        },
        'optionalAssets': sw.get('listStats', {}).get('OPTIONAL_ASSETS', {}),
        'requiredAssets': sw.get('listStats', {}).get('REQUIRED_ASSETS', {}),
        'optionalCore': sw.get('listStats', {}).get('OPTIONAL_CORE', {}),
        'firstScreenSwAssets': sw.get('listStats', {}).get('FIRST_SCREEN_ASSETS', {}),
        'attribution': attribution_rows,
        'attributionCategories': list(ATTRIBUTION_CATEGORIES),
        'findings': findings,
        'blockers': len(blockers),
        'status': 'PASS' if not blockers else 'FAIL',
    }


def _atomic_write_json(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2, sort_keys=True)
        f.write('\n')
    os.replace(tmp, path)


def record_sw_baseline(root, now):
    root = os.path.abspath(root)
    sw = parse_sw(root)
    digest = asset_digest(root, sw)
    if sw.get('cacheVersion') is None or digest.get('missing'):
        raise SystemExit('无法记录 SW 基线：CACHE_VERSION 或资源清单不完整')
    payload = {
        'schemaVersion': 1,
        'phase': 'M4C',
        'recordedAt': now or '',
        'cacheVersion': sw.get('cacheVersion'),
        'assetDigest': digest['digest'],
        'assetCount': digest['assetCount'],
        'totalBytes': digest['totalBytes'],
        'listStats': sw.get('listStats'),
    }
    target = os.path.join(root, SW_BASELINE_REL.replace('/', os.sep))
    _atomic_write_json(target, payload)
    return target, payload


def record_resource_baseline(root, now):
    root = os.path.abspath(root)
    st = compute_status(root)
    payload = {
        'schemaVersion': 1,
        'phase': 'M4C',
        'recordedAt': now or '',
        'firstScreenJsBudget': st['budget']['firstScreenJsBudgetBytes'],
        'firstScreen': {
            'jsBytes': st['firstScreen']['jsBytes'],
            'cssBytes': st['firstScreen']['cssBytes'],
            'headroomBytes': st['budget']['headroomBytes'],
            'files': [{'path': f['path'], 'bytes': f['bytes'], 'sha256': f['sha256']}
                      for f in st['firstScreen']['scripts']],
        },
        'searchIndexBytes': (st['searchIndex'] or {}).get('bytes'),
        'contentLinksBytes': (st['graph'].get('file') or {}).get('bytes'),
        'graphNodes': (st['graph'].get('stats') or {}).get('nodes'),
        'swCacheVersion': st['sw']['cacheVersion'],
        'posts': None,
        'papers': None,
        'staticPages': None,
        'sitemap': None,
    }
    # 记录内容规模（用于后续归因“内容自然增长”）
    try:
        sys.path.insert(0, REPO_DIR)
        import gen_feed as g
        data_js = _read_text(os.path.join(root, 'js', 'data.js'))
        if data_js:
            posts, _ = g._read_value(data_js, g.find_assignment(data_js, 'POSTS'))
            payload['posts'] = len(posts) if isinstance(posts, list) else None
        papers_js = _read_text(os.path.join(root, 'js', 'papers.js'))
        if papers_js:
            papers, _ = g._read_value(papers_js, g.find_assignment(papers_js, 'PAPERS'))
            payload['papers'] = len(papers) if isinstance(papers, list) else None
        reg = _load_json(os.path.join(root, 'data', 'static-post-pages.json'))
        if isinstance(reg, dict):
            payload['staticPages'] = len(reg.get('posts') or [])
        sitemap = _read_text(os.path.join(root, 'sitemap.xml')) or ''
        payload['sitemap'] = len(re.findall(r'<loc>', sitemap))
    except Exception:
        pass
    target = os.path.join(root, RESOURCE_BASELINE_REL.replace('/', os.sep))
    _atomic_write_json(target, payload)
    return target, payload


def print_report(st):
    b = st['budget']
    print('== M4C resource budget ==')
    print('首屏 JS: %d B / 预算 %d B (剩余 %d B)%s' % (
        b['firstScreenJsBytes'], b['firstScreenJsBudgetBytes'], b['headroomBytes'],
        '  [超限]' if b['overBudget'] else ''))
    for f in st['firstScreen']['scripts']:
        print('  js  %-20s %7d B' % (f['path'], f['bytes']))
    print('首屏 CSS: %d B' % st['firstScreen']['cssBytes'])
    print('搜索索引: %s B | 图谱数据: %s B (nodes=%s)' % (
        (st['searchIndex'] or {}).get('bytes'), (st['graph'].get('file') or {}).get('bytes'),
        (st['graph'].get('stats') or {}).get('nodes')))
    sw = st['sw']
    print('SW CACHE_VERSION: %s | 基线: %s | assetDigest: %s' % (
        sw.get('cacheVersion'), (sw.get('baseline') or {}).get('cacheVersion'),
        (sw.get('assetDigest') or {}).get('digest', '')[:16]))
    for name, s in (sw.get('listStats') or {}).items():
        print('  %-20s count=%-3d bytes=%-8d' % (name, s['count'], s['bytes']))
    if st['attribution']:
        print('-- 资源变更归因 --')
        for row in st['attribution']:
            print('  [%s] %s %+d B: %s' % (row['attribution'], row['resource'],
                                           row['deltaBytes'], row['evidence']))
    for f in st['findings']:
        print('[%s] %s %s: %s' % (f['severity'], f['code'], f['location'], f['message']))
    print('SUMMARY: %s (blockers=%d)' % (st['status'], st['blockers']))


def main(argv=None):
    ap = argparse.ArgumentParser(description='M4C 资源预算与 SW 版本/资源清单契约检查')
    ap.add_argument('--root', default=REPO_DIR, help='仓库根目录')
    ap.add_argument('--check', action='store_true', help='只读检查（默认）')
    ap.add_argument('--json', help='把完整结果 JSON 写到指定路径')
    ap.add_argument('--record-sw-baseline', action='store_true',
                    help='显式写入 sw-baseline.json（用于发布步骤 9；不提交/推送）')
    ap.add_argument('--record-resource-baseline', action='store_true',
                    help='显式写入 resource-baseline.json（M4C 基线快照；不提交/推送）')
    ap.add_argument('--now', default='', help='记录快照时的日期（YYYY-MM-DD）')
    args = ap.parse_args(argv)
    root = os.path.abspath(args.root)

    if args.record_sw_baseline:
        target, payload = record_sw_baseline(root, args.now)
        print('已写入 %s（CACHE_VERSION=%s assetDigest=%s）' % (
            target, payload['cacheVersion'], payload['assetDigest'][:16]))
        return 0
    if args.record_resource_baseline:
        target, payload = record_resource_baseline(root, args.now)
        print('已写入 %s（首屏 JS=%d B，预算=%d B，剩余=%d B）' % (
            target, payload['firstScreen']['jsBytes'], payload['firstScreenJsBudget'],
            payload['firstScreen']['headroomBytes']))
        return 0

    st = compute_status(root)
    print_report(st)
    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(st, f, ensure_ascii=False, indent=2, sort_keys=True)
            f.write('\n')
    return 0 if st['blockers'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())