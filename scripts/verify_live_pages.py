#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C-P-A：正式生产部署后的全自动线上验收脚本。

核验内容：
1. 站点 URL 与 HTTPS 保持 https://ericzhao666.github.io/blog/；
2. 线上 js/app.js 的 APP_VERSION 与 sw.js 的 CACHE_VERSION 与同次构建 manifest 完全一致（带 CDN 有界重试）；
3. 全部白名单文件返回 HTTP 200 且 SHA-256 与同次 manifest 一致；
4. 原历史 16 个非运行时路径与额外 7 个未授权路径全部返回 404（正确识别自定义 404 页）；
5. 首页、代表性静态文章页、RSS（feed.xml）与 sitemap.xml 正常可访问；
6. 验收通过时输出可信生产回执（production-receipt.json，liveVerified=true）；
   验收失败时明确返回非 0 退出码并保存异常证据，绝不静默报成功。
"""
import argparse
import concurrent.futures
import datetime
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HISTORICAL_16_NON_RUNTIME = [
    'README.md',
    'package.json',
    'package-lock.json',
    '.gitignore',
    '.gitattributes',
    'gen_notes_pages.js',
    'gen_post_pages.js',
    'gen_feed.py',
    'scan_codefiles.py',
    'scripts/run_tests.py',
    'scripts/pages_publish_policy.json',
    'tests/test8.js',
    'docs/maintenance/M5C_PUBLISHING_BOUNDARY_REPORT.md',
    'data/static-post-pages.json',
    'data/posts/manifest.json',
    '.github/workflows/tests.yml',
]

EXTRA_7_UNAUTHORIZED = [
    'scripts/verify_pages_tar.py',
    'scripts/release_eligibility.py',
    'scripts/verify_live_pages.py',
    'tests/browser/publishing-boundary.spec.js',
    'docs/maintenance/M5C_P_AUTO_DEPLOY_REPORT.md',
    'data/static-posts.json',
    '.github/workflows/pages-artifact-deploy.yml',
]

REPRESENTATIVE_POSTS = [
    'posts/smart-manufacturing-joint-simulation-case.html',
    'posts/robot-kinematic-calibration-qp-ik.html',
    'posts/multiaxis-flexible-servo-motion-vibration-case.html',
]


def _http_get(url, timeout=20):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'M5C-P-A-Live-Verify/1.0',
        'Cache-Control': 'no-cache, no-store',
        'Pragma': 'no-cache',
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            return {
                'status': resp.status,
                'finalUrl': resp.geturl(),
                'body': body,
                'bytes': len(body),
                'sha256': hashlib.sha256(body).hexdigest(),
                'error': None,
            }
    except urllib.error.HTTPError as e:
        body = e.read() if hasattr(e, 'read') else b''
        return {
            'status': e.code,
            'finalUrl': e.geturl() if hasattr(e, 'geturl') else url,
            'body': body,
            'bytes': len(body),
            'sha256': hashlib.sha256(body).hexdigest(),
            'error': None,
        }
    except Exception as e:
        return {
            'status': 0,
            'finalUrl': url,
            'body': b'',
            'bytes': 0,
            'sha256': '',
            'error': str(e),
        }


def _url_for_rel(base_url, rel):
    base = base_url.rstrip('/') + '/'
    encoded = '/'.join(urllib.parse.quote(seg, safe='') for seg in rel.split('/'))
    return base + encoded


def _extract_version(raw_bytes, pattern):
    text = raw_bytes.decode('utf-8', 'replace')
    m = re.search(pattern, text)
    return m.group(1) if m else ''


def wait_for_cdn_propagation(base_url, expected_app_ver, expected_sw_ver, expected_hashes, max_attempts, retry_delay):
    """等待 GitHub Pages CDN 传播到目标版本（有界重试）。"""
    history = []
    for attempt in range(1, max_attempts + 1):
        sw_r = _http_get(_url_for_rel(base_url, 'sw.js'))
        app_r = _http_get(_url_for_rel(base_url, 'js/app.js'))
        idx_r = _http_get(base_url.rstrip('/') + '/')
        live_sw = _extract_version(sw_r['body'], r"const\s+CACHE_VERSION\s*=\s*'([^']+)'")
        live_app = _extract_version(app_r['body'], r"const\s+APP_VERSION\s*=\s*'([^']+)'")
        sw_hash_ok = sw_r['status'] == 200 and sw_r['sha256'] == expected_hashes.get('sw.js')
        app_hash_ok = app_r['status'] == 200 and app_r['sha256'] == expected_hashes.get('js/app.js')
        idx_hash_ok = idx_r['status'] == 200 and idx_r['sha256'] == expected_hashes.get('index.html')
        rec = {
            'attempt': attempt,
            'swStatus': sw_r['status'],
            'appStatus': app_r['status'],
            'indexStatus': idx_r['status'],
            'liveSwVersion': live_sw,
            'liveAppVersion': live_app,
            'swHashOk': sw_hash_ok,
            'appHashOk': app_hash_ok,
            'indexHashOk': idx_hash_ok,
        }
        history.append(rec)
        if (live_sw == expected_sw_ver and live_app == expected_app_ver and
                sw_hash_ok and app_hash_ok and idx_hash_ok):
            return True, history
        if attempt < max_attempts:
            time.sleep(retry_delay)
    return False, history


def verify_live_site(base_url, manifest, expected_sha='', max_attempts=8, retry_delay=15, workers=12,
                     run_id='', workflow_path='.github/workflows/pages-artifact-deploy.yml', branch='main'):
    summary = manifest.get('summary') or {}
    version_contract = (manifest.get('closure') or {}).get('versionContract') or {}
    expected_app_ver = str(version_contract.get('appVersion') or '')
    expected_sw_ver = str(version_contract.get('cacheVersion') or '')
    files = manifest.get('files') or []
    expected_hashes = {f['path']: f['sha256'] for f in files}

    errors = []
    if not base_url.startswith('https://'):
        errors.append('base_url must use https://, got ' + base_url)

    propagated, prop_history = wait_for_cdn_propagation(
        base_url, expected_app_ver, expected_sw_ver, expected_hashes, max_attempts, retry_delay)
    if not propagated:
        errors.append('CDN propagation did not converge to expected version/hashes within %d attempts' % max_attempts)

    # 1) 全量白名单文件逐项核对（含 1 次针对单文件 CDN 瞬时漂移的局部重试）
    def _check_one(item):
        rel = item['path']
        url = base_url.rstrip('/') + '/' if rel == 'index.html' else _url_for_rel(base_url, rel)
        r = _http_get(url)
        if r['status'] != 200 or r['sha256'] != item['sha256']:
            time.sleep(3)
            r = _http_get(url)
        ok = r['status'] == 200 and r['sha256'] == item['sha256']
        return {
            'path': rel,
            'ok': ok,
            'status': r['status'],
            'expectedSha256': item['sha256'],
            'actualSha256': r['sha256'],
            'error': r['error'],
        }

    whitelist_failures = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        for res in ex.map(_check_one, files):
            if not res['ok']:
                whitelist_failures.append(res)
    if whitelist_failures:
        errors.append('whitelist SHA-256/HTTP mismatches: %d files' % len(whitelist_failures))

    # 2) 原 16 个非运行时路径 + 额外 7 个未授权路径必须返回 404
    def _check_404(rel):
        r = _http_get(_url_for_rel(base_url, rel))
        text = r['body'].decode('utf-8', 'replace')
        return {
            'path': rel,
            'status': r['status'],
            'custom404': r['status'] == 404 and ('<h1>404</h1>' in text or '404' in text),
            'ok': r['status'] == 404,
        }

    hist16_results = [_check_404(p) for p in HISTORICAL_16_NON_RUNTIME]
    extra7_results = [_check_404(p) for p in EXTRA_7_UNAUTHORIZED]
    hist16_bad = [x for x in hist16_results if not x['ok']]
    extra7_bad = [x for x in extra7_results if not x['ok']]
    if hist16_bad:
        errors.append('historical 16 non-runtime paths not 404: %r' % [x['path'] for x in hist16_bad])
    if extra7_bad:
        errors.append('extra 7 unauthorized paths not 404: %r' % [x['path'] for x in extra7_bad])

    # 3) 首页、代表性静态文章页、RSS、Sitemap 可访问与结构核验
    home_r = _http_get(base_url.rstrip('/') + '/')
    home_ok = home_r['status'] == 200 and home_r['finalUrl'].startswith('https://') and b'id="app"' in home_r['body']
    if not home_ok:
        errors.append('homepage verification failed')

    rep_posts_res = []
    for rel in REPRESENTATIVE_POSTS:
        r = _http_get(_url_for_rel(base_url, rel))
        ok = r['status'] == 200 and b'<h1' in r['body'] and len(r['body']) > 1000
        rep_posts_res.append({'path': rel, 'status': r['status'], 'bytes': r['bytes'], 'ok': ok})
        if not ok:
            errors.append('representative static post failed: ' + rel)

    rss_r = _http_get(_url_for_rel(base_url, 'feed.xml'))
    rss_items = len(re.findall(r'<item>', rss_r['body'].decode('utf-8', 'replace')))
    expected_posts = ((manifest.get('generatedContent') or {}).get('posts') or {}).get('count', 0)
    rss_ok = rss_r['status'] == 200 and rss_items == expected_posts and rss_items > 0
    if not rss_ok:
        errors.append('RSS feed check failed: status=%d items=%d expected=%d' % (rss_r['status'], rss_items, expected_posts))

    sm_r = _http_get(_url_for_rel(base_url, 'sitemap.xml'))
    sm_urls = len(re.findall(r'<loc>', sm_r['body'].decode('utf-8', 'replace')))
    expected_sm = (manifest.get('closure') or {}).get('sitemapUrls', 0)
    sm_ok = sm_r['status'] == 200 and sm_urls == expected_sm and sm_urls > 0
    if not sm_ok:
        errors.append('sitemap.xml check failed: status=%d urls=%d expected=%d' % (sm_r['status'], sm_urls, expected_sm))

    now_iso = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
    ok = len(errors) == 0
    report = {
        'schemaVersion': 1,
        'phase': 'M5C-P-A',
        'verifiedAt': now_iso,
        'baseUrl': base_url,
        'httpsEnforced': base_url.startswith('https://') and home_r['finalUrl'].startswith('https://'),
        'commitSha': expected_sha or str(manifest.get('sourceRef') or ''),
        'expectedVersion': {'appVersion': expected_app_ver, 'cacheVersion': expected_sw_ver},
        'manifestSummary': {
            'fileCount': summary.get('fileCount'),
            'totalBytes': summary.get('totalBytes'),
            'treeDigest': summary.get('treeDigest'),
        },
        'propagation': {'converged': propagated, 'attempts': len(prop_history), 'history': prop_history},
        'whitelist': {
            'totalChecked': len(files),
            'matched': len(files) - len(whitelist_failures),
            'failures': whitelist_failures[:20],
        },
        'historical16': {'total': len(hist16_results), 'passed404': len(hist16_results) - len(hist16_bad), 'bad': hist16_bad},
        'extra7': {'total': len(extra7_results), 'passed404': len(extra7_results) - len(extra7_bad), 'bad': extra7_bad},
        'representativePosts': rep_posts_res,
        'rss': {'status': rss_r['status'], 'items': rss_items, 'expected': expected_posts, 'ok': rss_ok},
        'sitemap': {'status': sm_r['status'], 'urls': sm_urls, 'expected': expected_sm, 'ok': sm_ok},
        'ok': ok,
        'errors': errors,
    }
    receipt = None
    if ok:
        receipt = {
            'schemaVersion': 1,
            'phase': 'M5C-P-A',
            'liveVerified': True,
            'verifiedAt': now_iso,
            'baseUrl': base_url,
            'commitSha': expected_sha or str(manifest.get('sourceRef') or ''),
            'treeDigest': summary.get('treeDigest'),
            'fileCount': summary.get('fileCount'),
            'totalBytes': summary.get('totalBytes'),
            'appVersion': expected_app_ver,
            'cacheVersion': expected_sw_ver,
            'runId': str(run_id or ''),
            'workflowPath': str(workflow_path or '.github/workflows/pages-artifact-deploy.yml'),
            'branch': str(branch or 'main'),
        }
    return report, receipt


def main(argv=None):
    ap = argparse.ArgumentParser(description='M5C-P-A 正式生产部署后自动线上验收')
    ap.add_argument('--base-url', default='https://ericzhao666.github.io/blog/')
    ap.add_argument('--manifest', required=True)
    ap.add_argument('--expected-sha', default='')
    ap.add_argument('--run-id', default='')
    ap.add_argument('--workflow-path', default='.github/workflows/pages-artifact-deploy.yml')
    ap.add_argument('--branch', default='main')
    ap.add_argument('--max-attempts', type=int, default=8)
    ap.add_argument('--retry-delay', type=int, default=15)
    ap.add_argument('--json', default='')
    ap.add_argument('--receipt-out', default='')
    args = ap.parse_args(argv)

    with open(args.manifest, encoding='utf-8') as f:
        manifest = json.load(f)

    report, receipt = verify_live_site(
        args.base_url, manifest,
        expected_sha=args.expected_sha,
        max_attempts=args.max_attempts,
        retry_delay=args.retry_delay,
        run_id=args.run_id,
        workflow_path=args.workflow_path,
        branch=args.branch,
    )

    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
            f.write('\n')

    if receipt and args.receipt_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.receipt_out)), exist_ok=True)
        with open(args.receipt_out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(receipt, f, ensure_ascii=False, indent=2)
            f.write('\n')

    print('LIVE_PAGES_VERIFY: %s files=%d/%d hist16=%d/16 extra7=%d/7 rss=%d sitemap=%d' % (
        'PASS' if report['ok'] else 'FAIL',
        report['whitelist']['matched'], report['whitelist']['totalChecked'],
        report['historical16']['passed404'], report['extra7']['passed404'],
        report['rss']['items'], report['sitemap']['urls'],
    ))
    if report['errors']:
        for err in report['errors']:
            print('ERROR ' + err, file=sys.stderr)
    return 0 if report['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
