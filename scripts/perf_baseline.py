#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4C：轻量级性能基线入口（默认只读、确定性、不启动浏览器）。

复用 M4B-1 / M4B-2 的既有测量产物，不再重做一套测量框架：
  - 确定性结构指标（每次可跑）：首屏请求/字节、搜索索引、图谱数据、SW 资源清单体量、静态页数量；
  - 运行时基线（读取既有证据）：首页 LCP/FCP/TBT、主线程 TaskDuration、搜索冷/热缓存耗时、
    图谱构建与主要交互、DOM 规模、路由生命周期、SW 缓存与预热；
  - A/B/C 确定性规模压力（读取既有证据）：A=正式规模 / B=300·1000·1500 / C=500·2000·3000。

耗时型压力测试保留为独立性能审计入口（不纳入每次内容提交的常规门禁）：
  node tests/perf/m4b1-measure.js       # M4B-1 首屏网络/性能测量
  node tests/perf/m4b2-measure.js       # M4B-2 运行时/规模压力测量
  python scripts/run_tests.py --only initial-load-performance,runtime-scalability

用法：
  python scripts/perf_baseline.py --json out/performance-baseline.json --csv out/performance-baseline.csv
"""
import argparse
import csv
import json
import os
import statistics
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(SCRIPT_DIR)
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import resource_budget as rb  # noqa: E402

M4B1_COMPARISON = 'docs/maintenance/m4b1-initial-load/comparison.json'
M4B1_CACHE = 'docs/maintenance/m4b1-initial-load/cache-footprint-optimized.json'
M4B2_RUNTIME = 'docs/maintenance/m4b2-runtime/runtime-optimized.json'
M4B2_SCALABILITY = 'docs/maintenance/m4b2-runtime/scalability-optimized.json'
RUNTIME_SCENARIOS = ('home', 'search', 'post-switch', 'tech-nav', 'graph', 'knowledge', 'lab')


def _load(root, rel):
    try:
        with open(os.path.join(root, rel.replace('/', os.sep)), encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _med(v):
    if isinstance(v, dict) and 'median' in v:
        return v['median']
    if isinstance(v, list) and v:
        return round(statistics.median(v), 3)
    return v


def structured_metrics(root):
    st = rb.compute_status(root)
    sg = st['graph'].get('stats') or {}
    posts_dir = os.path.join(root, 'posts')
    static_pages = [n for n in os.listdir(posts_dir) if n.endswith('.html')] if os.path.isdir(posts_dir) else []
    static_bytes = sum(os.path.getsize(os.path.join(posts_dir, n)) for n in static_pages)
    reg = _load(root, 'data/static-post-pages.json') or {}
    return {
        'firstScreen': {
            'jsRequestCount': st['firstScreen']['jsRequestCount'],
            'jsBytes': st['budget']['firstScreenJsBytes'],
            'jsBudgetBytes': st['budget']['firstScreenJsBudgetBytes'],
            'jsHeadroomBytes': st['budget']['headroomBytes'],
            'cssRequestCount': st['firstScreen']['cssRequestCount'],
            'cssBytes': st['firstScreen']['cssBytes'],
            'htmlBytes': st['firstScreen']['htmlBytes'],
            'localRequestCount': st['firstScreen']['jsRequestCount'] + st['firstScreen']['cssRequestCount'] + 1,
            'localBytes': st['firstScreen']['jsBytes'] + st['firstScreen']['cssBytes'] + st['firstScreen']['htmlBytes'],
            'files': [{'path': f['path'], 'bytes': f['bytes']} for f in st['firstScreen']['scripts']] +
                     [{'path': f['path'], 'bytes': f['bytes']} for f in st['firstScreen']['styles']],
        },
        'searchIndexBytes': (st['searchIndex'] or {}).get('bytes'),
        'graph': {'bytes': (st['graph'].get('file') or {}).get('bytes'),
                  'nodes': sg.get('nodes'), 'explicitEdges': sg.get('explicitEdges'),
                  'seriesEdges': sg.get('seriesEdges'), 'isolated': sg.get('isolated')},
        'staticPages': {'count': len(static_pages), 'bytes': static_bytes,
                        'registered': len(reg.get('posts') or [])},
        'sw': {
            'cacheVersion': st['sw'].get('cacheVersion'),
            'lists': {k: {'count': v['count'], 'bytes': v['bytes']}
                      for k, v in (st['sw'].get('listStats') or {}).items()},
            'assetDigest': (st['sw'].get('assetDigest') or {}).get('digest'),
        },
    }


def m4b1_metrics(root):
    cmp_ = _load(root, M4B1_COMPARISON)
    out = {}
    if not cmp_:
        return out
    for cfg in ('desktop', 'mobile-slow'):
        block = ((cmp_.get('comparisons') or {}).get('cold-home') or {}).get(cfg) or {}
        m = block.get('metrics') or {}
        row = {}
        for key in ('fcpMs', 'lcpMs', 'tbtMs', 'cls', 'firstCardMs', 'pageRequestCount',
                    'pageEncodedBytes', 'pageJsRequests', 'pageJsBytes', 'pageCssBytes',
                    'networkRequests', 'networkBytes', 'swRegisterCalledMs', 'swWarmCompleteMs'):
            if key in m:
                row[key] = _med((m[key] or {}).get('optimized'))
        out[cfg] = row
    return out


def m4b2_runtime_metrics(root):
    rt = _load(root, M4B2_RUNTIME)
    out = {}
    if not rt:
        return out
    for sc in RUNTIME_SCENARIOS:
        s = ((rt.get('scenarios') or {}).get(sc) or {}).get('summary') or {}
        row = {k: _med(s.get(k)) for k in ('wallMs', 'scriptMs', 'layoutMs', 'taskMs', 'tbt',
                                           'longTaskMax', 'lcp', 'domNodes') if k in s}
        extra = s.get('extra') or {}
        for k in ('renderHomeMs', 'routeMs', 'inputToResultsMs', 'longPostMs', 'secondPostMs'):
            if k in extra:
                row[k] = _med(extra.get(k))
        if sc == 'search':
            q = (extra.get('queries') or {}).get('SLAM') or {}
            for k in ('computeColdMs', 'computeWarmMs', 'htmlColdMs', 'htmlWarmMs'):
                if k in q:
                    row['SLAM.' + k] = _med(q.get(k))
        if sc == 'graph':
            perf = extra.get('perf') or {}
            for k in ('modelMs', 'layoutMs', 'nodes', 'edges', 'loadMs'):
                if k in perf:
                    row['perf.' + k] = perf.get(k)
            for k in ('selectMs', 'oneHopMs', 'filterMs', 'searchMs', 'zoomMs', 'listMs'):
                if k in extra:
                    row[k] = _med(extra.get(k))
        out[sc] = row
    return out


def m4b2_scalability_metrics(root):
    sc = _load(root, M4B2_SCALABILITY)
    out = {}
    if not sc:
        return out
    for name in ('A', 'B', 'C'):
        blk = (sc.get('scales') or {}).get(name) or {}
        stats = blk.get('stats') or {}
        graph = blk.get('graph') or {}
        perf = graph.get('perf') or {}
        search = blk.get('search') or {}
        slam = search.get('SLAM') or {}
        home = blk.get('home') or {}
        out[name] = {
            'stats': {k: stats.get(k) for k in ('posts', 'papers', 'graphNodes', 'explicitEdges',
                                                'seriesEdges', 'isolated')},
            'loadMs': blk.get('loadMs'),
            'lcpMs': (blk.get('loadSnapshot') or {}).get('lcp'),
            'fcpMs': (blk.get('loadSnapshot') or {}).get('fcp'),
            'tbtMs': (blk.get('loadSnapshot') or {}).get('tbt'),
            'homeDomNodes': home.get('domNodes'),
            'homeRenderMs': _med(home.get('renderMs')),
            'graphModelMs': perf.get('modelMs'),
            'graphDomNodes': graph.get('domNodes'),
            'graphSelectMs': graph.get('selectMs'),
            'searchColdMs': _med(slam.get('computeColdMs')),
            'searchWarmMs': _med(slam.get('computeWarmMs')),
            'routeTechNavBuildMs': _med((blk.get('techNav') or {}).get('buildMs')),
            'knowledgeSeedOk': (blk.get('knowledgeSeed') or {}).get('ok'),
        }
    return out


def sw_cache_metrics(root):
    cache = _load(root, M4B1_CACHE)
    if not cache:
        return {}
    stages = {}
    for name, val in (cache.get('stages') or {}).items():
        caches = val.get('caches') if isinstance(val, dict) else None
        if isinstance(caches, list):
            stages[name] = {'entries': sum(c.get('entries', 0) for c in caches),
                            'bytes': sum(c.get('bytes', 0) for c in caches),
                            'cacheNames': [c.get('name') for c in caches]}
    return {'optionalTotal': cache.get('optionalTotal'),
            'warmPresent': cache.get('warmPresent'),
            'warmWaitMs': cache.get('warmWaitMs'),
            'stages': stages,
            'note': '来自 M4B-1 cache-footprint-optimized.json；离线行为由 sw-consistency/sw-upgrade/initial-load-performance 覆盖'}


def build_baseline(root):
    return {
        'schemaVersion': 1,
        'phase': 'M4C',
        'measurementEntry': {
            'deterministic': 'python scripts/perf_baseline.py --json ... --csv ...',
            'runtimeAuditOnly': [
                'node tests/perf/m4b1-measure.js',
                'node tests/perf/m4b2-measure.js',
                'python scripts/run_tests.py --only initial-load-performance,runtime-scalability',
            ],
            'note': '耗时型压力测试不纳入每次内容提交的常规门禁；常规门禁只保留确定性结构指标与既有预算/SW 契约。',
        },
        'structural': structured_metrics(root),
        'm4b1': m4b1_metrics(root),
        'm4b2Runtime': m4b2_runtime_metrics(root),
        'm4b2Scalability': m4b2_scalability_metrics(root),
        'swCache': sw_cache_metrics(root),
        'contentScale': {'A': {'posts': 90, 'papers': 212, 'graphNodes': 447},
                         'B': {'posts': 300, 'papers': 1000, 'graphNodes': 1500},
                         'C': {'posts': 500, 'papers': 2000, 'graphNodes': 3000}},
    }


def to_rows(base):
    rows = []
    s = base['structural']
    rows.append(('structural', 'first-screen', 'jsBytes', s['firstScreen']['jsBytes'], 'B',
                 'index.html + scripts', 'budget=%d headroom=%d' % (
                     s['firstScreen']['jsBudgetBytes'], s['firstScreen']['jsHeadroomBytes'])))
    rows.append(('structural', 'first-screen', 'cssBytes', s['firstScreen']['cssBytes'], 'B',
                 'index.html + styles', ''))
    rows.append(('structural', 'first-screen', 'localRequestCount', s['firstScreen']['localRequestCount'], 'requests',
                 'index.html', 'html+js+css'))
    rows.append(('structural', 'search', 'searchIndexBytes', s['searchIndexBytes'], 'B',
                 'data/search-index.json', ''))
    rows.append(('structural', 'graph', 'graphBytes', s['graph']['bytes'], 'B',
                 'data/content-links.json', 'nodes=%s explicit=%s series=%s isolated=%s' % (
                     s['graph']['nodes'], s['graph']['explicitEdges'], s['graph']['seriesEdges'], s['graph']['isolated'])))
    rows.append(('structural', 'static', 'staticPages', s['staticPages']['count'], 'pages',
                 'posts/*.html', 'bytes=%d' % s['staticPages']['bytes']))
    for k, v in s['sw']['lists'].items():
        rows.append(('structural', 'sw', k, v['bytes'], 'B', 'sw.js', 'count=%d' % v['count']))
    for cfg, metrics in (base.get('m4b1') or {}).items():
        for k, v in metrics.items():
            rows.append(('m4b1', cfg, k, v, 'ms' if k.endswith('Ms') else ('count' if 'Count' in k or 'Requests' in k else ('B' if 'Bytes' in k else 'value')),
                         M4B1_COMPARISON, 'cold-home optimized median'))
    for sc, metrics in (base.get('m4b2Runtime') or {}).items():
        for k, v in metrics.items():
            unit = 'ms' if (k.endswith('Ms') or k in ('taskMs', 'tbt', 'longTaskMax', 'lcp')) else \
                ('nodes' if 'domNodes' in k or k.endswith('.nodes') else 'value')
            rows.append(('m4b2-runtime', sc, k, v, unit, M4B2_RUNTIME, 'median of optimized run'))
    for scale, metrics in (base.get('m4b2Scalability') or {}).items():
        for k, v in metrics.items():
            if isinstance(v, dict):
                rows.append(('m4b2-scalability', scale, k, json.dumps(v, ensure_ascii=False, sort_keys=True),
                             'json', M4B2_SCALABILITY, ''))
            else:
                unit = 'ms' if k.endswith('Ms') else ('nodes' if 'DomNodes' in k else 'value')
                rows.append(('m4b2-scalability', scale, k, v, unit, M4B2_SCALABILITY, ''))
    swc = base.get('swCache') or {}
    if swc:
        rows.append(('sw-cache', 'warmHome', 'optionalTotal', swc.get('optionalTotal'), 'assets', M4B1_CACHE, ''))
        rows.append(('sw-cache', 'warmHome', 'warmPresent', swc.get('warmPresent'), 'assets', M4B1_CACHE, ''))
        rows.append(('sw-cache', 'warmHome', 'warmWaitMs', swc.get('warmWaitMs'), 'ms', M4B1_CACHE, ''))
        for name, st in (swc.get('stages') or {}).items():
            rows.append(('sw-cache', name, 'cacheEntries', st.get('entries'), 'entries', M4B1_CACHE, ''))
            rows.append(('sw-cache', name, 'cacheBytes', st.get('bytes'), 'B', M4B1_CACHE, ''))
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description='M4C 轻量级性能基线入口')
    ap.add_argument('--root', default=REPO_DIR)
    ap.add_argument('--json', help='写出性能基线 JSON')
    ap.add_argument('--csv', help='写出性能基线 CSV')
    args = ap.parse_args(argv)
    root = os.path.abspath(args.root)
    base = build_baseline(root)
    rows = to_rows(base)
    if args.json:
        out = os.path.abspath(args.json)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(base, f, ensure_ascii=False, indent=2, sort_keys=True)
            f.write('\n')
    if args.csv:
        out = os.path.abspath(args.csv)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8', newline='') as f:
            w = csv.writer(f)
            w.writerow(['group', 'scenario', 'metric', 'value', 'unit', 'source', 'note'])
            for r in rows:
                w.writerow(['' if v is None else v for v in r])
    print('PERF_BASELINE: rows=%d firstScreenJs=%d/%d headroom=%d' % (
        len(rows), base['structural']['firstScreen']['jsBytes'],
        base['structural']['firstScreen']['jsBudgetBytes'],
        base['structural']['firstScreen']['jsHeadroomBytes']))
    return 0


if __name__ == '__main__':
    sys.exit(main())