#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C：按显式白名单构建 GitHub Pages 公开静态产物。

设计目标
--------
* 默认拒绝：只有 `scripts/pages_publish_policy.json` 明确授权的文件才进入产物；
  新增的未知文件默认被排除，不会因为位于仓库根目录或子目录而自动公开。
* 可复现：按相对路径排序复制原始字节，不写入时间戳/本机路径；清单中的
  `treeDigest` 只由「路径 + 文件内容 SHA-256」决定，同一提交重复构建必须一致。
* 运行时闭合：验证 Service Worker 资产表、所有静态 HTML 的 src/href、CSS url()、
  manifest 图标、sitemap 与 feed 内部链接都指向产物内的文件；缺一项即失败。
* 只读源仓库：不修改仓库文件；输出目录必须为空或不存在。

用法
----
  python scripts/pages_publish_artifact.py --root . --out _site --manifest-out artifact-manifest.json
  python scripts/pages_publish_artifact.py --root . --check --json artifact-check.json
"""
import argparse
import hashlib
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(SCRIPT_DIR)
DEFAULT_POLICY = os.path.join(SCRIPT_DIR, 'pages_publish_policy.json')
SITE_ORIGIN = 'https://ericzhao666.github.io/blog/'
GENERATOR = 'scripts/pages_publish_artifact.py'
MANIFEST_SCHEMA = 1


class ArtifactError(RuntimeError):
    pass


def _read_text(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def _git(root, *args):
    try:
        p = subprocess.run(['git', '-C', root] + list(args), stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, check=False)
        if p.returncode != 0:
            return None
        return p.stdout
    except Exception:
        return None


def git_head(root):
    raw = _git(root, 'rev-parse', 'HEAD')
    return raw.decode().strip() if raw else ''


def git_tracked_files(root):
    raw = _git(root, 'ls-files', '-z')
    if raw is None:
        return None
    return [x for x in raw.decode('utf-8', 'replace').split('\0') if x]


WILDCARD_CHARS = ('*', '?', '[', ']', '{', '}')


def _norm_rel(rel):
    rel = str(rel).replace('\\', '/').strip()
    if not rel or rel.startswith('/') or rel.startswith('./'):
        raise ArtifactError('非法相对路径: %r' % rel)
    if any(ch in rel for ch in WILDCARD_CHARS):
        raise ArtifactError('发布白名单路径禁止使用通配符: %r' % rel)
    norm = posixpath.normpath(rel)
    if norm != rel or norm.startswith('../') or norm == '..' or '/../' in '/' + norm + '/':
        raise ArtifactError('路径包含越界/未归一化片段: %r' % rel)
    return rel


def _is_denied(rel, policy):
    for prefix in policy.get('denyPrefixes', []):
        if rel == prefix.rstrip('/') or rel.startswith(prefix):
            return 'denyPrefix:' + prefix
    for exact in policy.get('denyExact', []):
        if rel == exact:
            return 'denyExact:' + exact
    return ''


def resolve_allowlist(root, policy_path=DEFAULT_POLICY):
    """读取策略并返回 (policy, allowed{rel: category}, warnings, excluded_sources)。"""
    policy = json.loads(_read_text(policy_path))
    allowed = {}
    warnings = []

    def add(rel, category):
        rel = _norm_rel(rel)
        denied = _is_denied(rel, policy)
        if denied:
            raise ArtifactError('白名单试图纳入被禁止路径 %s (%s)' % (rel, denied))
        if rel in allowed and allowed[rel] != category:
            # 同一文件被多个规则授权时保留更具体的类别，但不得冲突拒绝。
            return
        allowed[rel] = category

    for rel in policy.get('rootFiles', []):
        add(rel, 'root-public')

    for item in policy.get('explicitFiles', []):
        if isinstance(item, str):
            add(item, 'explicit')
        else:
            add(item.get('path', ''), item.get('category', 'explicit'))

    gen = policy.get('generatedContent', {})
    generated = {}

    posts_cfg = gen.get('posts')
    if posts_cfg:
        pat_str = str(posts_cfg.get('pattern', ''))
        if not (pat_str.startswith('^posts/') and pat_str.endswith('$')) or '.*' in pat_str or '.+' in pat_str:
            raise ArtifactError('静态文章页授权正则不安全: %r' % pat_str)
        data = json.loads(_read_text(os.path.join(root, posts_cfg['manifest'])))
        rows = data.get(posts_cfg.get('listKey', 'posts'), [])
        pattern = re.compile(pat_str)
        ids = []
        for row in rows:
            rel = row.get(posts_cfg.get('field', 'rel'), '')
            if not rel or not pattern.match(rel):
                raise ArtifactError('静态文章页清单条目不符合授权模式: %r' % rel)
            add(rel, posts_cfg.get('category', 'static-post-page'))
            ids.append(rel)
        generated['posts'] = {'count': len(ids), 'manifest': posts_cfg['manifest']}

    bodies_cfg = gen.get('bodies')
    if bodies_cfg:
        pat_str = str(bodies_cfg.get('pattern', ''))
        if not (pat_str.startswith('^data/posts/') and pat_str.endswith('$')) or '.*' in pat_str or '.+' in pat_str:
            raise ArtifactError('文章正文授权正则不安全: %r' % pat_str)
        data = json.loads(_read_text(os.path.join(root, bodies_cfg['manifest'])))
        rows = data.get(bodies_cfg.get('listKey', 'posts'), [])
        pattern = re.compile(pat_str)
        count = 0
        for row in rows:
            rel = row.get(bodies_cfg.get('field', 'file'), '')
            if not rel or not pattern.match(rel):
                raise ArtifactError('文章正文清单条目不符合授权模式: %r' % rel)
            stem = posixpath.splitext(posixpath.basename(rel))[0]
            if row.get(bodies_cfg.get('expectedKey', 'id')) and stem != row.get('id'):
                raise ArtifactError('正文清单 id 与文件名不一致: %r / %r' % (row.get('id'), rel))
            add(rel, bodies_cfg.get('category', 'post-body'))
            count += 1
        generated['bodies'] = {'count': count, 'manifest': bodies_cfg['manifest']}

    notes_cfg = gen.get('notes')
    if notes_cfg:
        pat_str = str(notes_cfg.get('pattern', ''))
        if not (pat_str.startswith('^notes/') and pat_str.endswith('$')) or '.*' in pat_str or '.+' in pat_str:
            raise ArtifactError('笔记静态页授权正则不安全: %r' % pat_str)
        index_rel = notes_cfg.get('index', 'notes/index.html')
        add(index_rel, 'notes-index')
        module_path = os.path.join(root, notes_cfg['module'])
        module_text = _read_text(module_path)
        refs = sorted(set(re.findall(notes_cfg['regex'], module_text)))
        pattern = re.compile(pat_str)
        for rel in refs:
            if not pattern.match(rel):
                raise ArtifactError('笔记静态页不符合授权模式: %r' % rel)
            add(rel, notes_cfg.get('category', 'static-note-page'))
        generated['notes'] = {'count': len(refs) + 1, 'module': notes_cfg['module']}

    # 文件必须真实存在、为普通文件且不是符号链接；任何一项缺失都按构建失败处理。
    missing = []
    for rel in sorted(allowed):
        full = os.path.join(root, rel.replace('/', os.sep))
        if os.path.islink(full) or not os.path.isfile(full):
            missing.append(rel)
    if missing:
        raise ArtifactError('白名单文件缺失或不是普通文件: ' + ', '.join(missing[:12]))

    # 记录生成目录里存在但未被授权的内容文件（不失败：默认拒绝并提示人工审查）。
    excluded_sources = {}
    checked_dirs = [
        ('posts', r'^posts/[^/]+\.html$'),
        ('notes', r'^notes/[^/]+\.html$'),
        ('data/posts', r'^data/posts/[^/]+\.md$'),
    ]
    for d, rx in checked_dirs:
        base = os.path.join(root, d.replace('/', os.sep))
        if not os.path.isdir(base):
            continue
        extra = []
        for name in sorted(os.listdir(base)):
            rel = d + '/' + name
            if re.match(rx, rel) and rel not in allowed:
                extra.append(rel)
        if extra:
            excluded_sources[d] = extra
            warnings.append('生成目录存在未授权文件（默认排除）: %s (%d)' % (d, len(extra)))

    return policy, allowed, warnings, excluded_sources, generated


def _extract_js_array(src, name):
    m = re.search(r'const\s+' + re.escape(name) + r'\s*=\s*\[(.*?)\];', src, re.S)
    if not m:
        return None
    return re.findall(r"""['"]([^'"]+)['"]""", m.group(1))


def _map_site_url(url):
    """把站点绝对 URL 映射为产物相对路径；不属于站点则返回 None。"""
    url = url.strip()
    if not (url == SITE_ORIGIN or url == SITE_ORIGIN.rstrip('/') or url.startswith(SITE_ORIGIN)):
        return None
    if url == SITE_ORIGIN or url == SITE_ORIGIN.rstrip('/'):
        return 'index.html'
    sub = urllib.parse.unquote(url[len(SITE_ORIGIN):].split('#')[0].split('?')[0])
    if sub == '' or sub.endswith('/'):
        sub += 'index.html'
    return sub or 'index.html'


def _resolve_relative_ref(page_rel, raw):
    raw = raw.strip()
    if not raw or raw.startswith(('#', 'data:', 'http://', 'https://', 'mailto:', 'javascript:', 'tel:')):
        return None
    clean = urllib.parse.unquote(raw.split('#')[0].split('?')[0])
    if not clean:
        return None
    if clean.startswith('/blog/'):
        target = clean[len('/blog/'):]
    elif clean.startswith('/'):
        # 站点只部署在 /blog/ 下；绝对根路径不在本站范围内（应显式写 /blog/...）。
        return None
    else:
        target = posixpath.join(posixpath.dirname(page_rel), clean)
    if raw.endswith('/') or clean.endswith('/') or target in ('', '.'):
        target = posixpath.join(target, 'index.html') if target not in ('', '.') else 'index.html'
    target = posixpath.normpath(target)
    if target.startswith('../') or target == '..':
        return '__outside__'
    return target


def validate_closure(root, out_dir, allowed, policy):
    errors = []
    missing_refs = []
    evidence = {}

    # 1) Service Worker 预缓存/首屏资产表
    sw_src = _read_text(os.path.join(out_dir, 'sw.js'))
    sw_lists = {}
    for name in ('REQUIRED_ASSETS', 'OPTIONAL_CORE', 'OPTIONAL_ASSETS', 'FIRST_SCREEN_ASSETS'):
        arr = _extract_js_array(sw_src, name)
        if arr is None:
            errors.append('sw.js 缺少资产数组 ' + name)
            continue
        sw_lists[name] = len(arr)
        for raw in arr:
            rel = raw
            if rel in ('./', '.', ''):
                rel = 'index.html'
            elif rel.startswith('./'):
                rel = rel[2:]
            if rel.endswith('/'):
                rel += 'index.html'
            if rel not in allowed:
                errors.append('SW %s 引用未发布资源: %s' % (name, raw))
    evidence['swAssetLists'] = sw_lists
    cache_match = re.search(r"const\s+CACHE_VERSION\s*=\s*'([^']+)'", sw_src)
    if not cache_match:
        errors.append('sw.js 缺少 CACHE_VERSION')
    cache_version = cache_match.group(1) if cache_match else ''
    app_path = os.path.join(out_dir, 'js', 'app.js')
    app_version = ''
    if not os.path.isfile(app_path):
        errors.append('产物缺少 js/app.js')
    else:
        app_match = re.search(r"const\s+APP_VERSION\s*=\s*'([^']+)'", _read_text(app_path))
        app_version = app_match.group(1) if app_match else ''
        if not app_version or app_version != cache_version:
            errors.append('SW/APP 版本不一致: sw=%r app=%r' % (cache_version, app_version))
    evidence['versionContract'] = {
        'cacheVersion': cache_version, 'appVersion': app_version,
        'consistent': bool(cache_version) and cache_version == app_version,
    }

    # 首屏 JS 预算契约：与 scripts/resource_budget.py 完全同口径（解析 index.html 实际首屏脚本），
    # 避免把 SW FIRST_SCREEN_ASSETS 分类视图里的非首屏脚本误计入预算。
    try:
        import resource_budget as rb
        first_asset_rels, _first_styles = rb.first_screen_manifest(root)
        budget = rb.DEFAULT_FIRST_SCREEN_JS_BUDGET
    except Exception:
        first_asset_rels = re.findall(r'<script\b[^>]*\bsrc="([^"]+)"', _read_text(os.path.join(root, 'index.html')), re.I)
        first_asset_rels = [u[2:] if u.startswith('./') else u.lstrip('/') for u in first_asset_rels
                            if not u.startswith(('http://', 'https://', '//'))]
        first_asset_rels = [u[len('blog/'):] if u.startswith('blog/') else u for u in first_asset_rels]
        budget = 640000
    baseline_path = os.path.join(root, 'docs', 'maintenance', 'm4c-governance', 'resource-baseline.json')
    if os.path.isfile(baseline_path):
        try:
            budget = int(json.loads(_read_text(baseline_path)).get('firstScreenJsBudget') or budget)
        except Exception:
            errors.append('resource-baseline.json 无法解析首屏预算')
    first_screen_js = 0
    first_js_files = []
    for rel in first_asset_rels:
        if not rel.endswith('.js'):
            continue
        first_js_files.append(rel)
        fp = os.path.join(out_dir, rel.replace('/', os.sep))
        if not os.path.isfile(fp):
            errors.append('首屏 JS 不在产物中: ' + rel)
        else:
            first_screen_js += os.path.getsize(fp)
    if first_screen_js > budget:
        errors.append('首屏 JS %d B 超出预算 %d B' % (first_screen_js, budget))
    evidence['firstScreenJs'] = {
        'bytes': first_screen_js, 'budgetBytes': budget, 'headroomBytes': budget - first_screen_js,
        'files': first_js_files,
        'method': 'scripts/resource_budget.py:first_screen_manifest(index.html)',
    }

    # sw.js 中额外硬编码的离线样式/脚本路径
    for literal in re.findall(r"""['"](\./(?:css|js|vendor|icons|data)/[^'"]+)['"]""", sw_src):
        rel = literal[2:]
        if rel not in allowed:
            errors.append('sw.js 字面量引用未发布资源: ' + literal)

    # 2) 所有公开 HTML 的 src/href
    attr_re = re.compile(r'''(?:src|href)\s*=\s*["']([^"']+)["']''', re.I)
    html_count = 0
    ref_count = 0
    for rel in sorted(allowed):
        if not rel.endswith('.html'):
            continue
        html_count += 1
        text = _read_text(os.path.join(out_dir, rel.replace('/', os.sep)))
        for raw in attr_re.findall(text):
            target = _resolve_relative_ref(rel, raw)
            if target is None:
                continue
            ref_count += 1
            if target == '__outside__' or target not in allowed:
                missing_refs.append('%s -> %s' % (rel, raw))
    if missing_refs:
        errors.extend('HTML 引用缺失: ' + x for x in missing_refs[:20])
    evidence['htmlPages'] = html_count
    evidence['htmlReferences'] = ref_count

    # 3) CSS url()
    css_refs = 0
    for rel in sorted(allowed):
        if not rel.endswith('.css'):
            continue
        text = _read_text(os.path.join(out_dir, rel.replace('/', os.sep)))
        for raw in re.findall(r'url\(([^)]+)\)', text):
            raw = raw.strip().strip('"\' ')
            if not raw or raw.startswith(('#', 'data:', 'http://', 'https://')):
                continue
            css_refs += 1
            target = _resolve_relative_ref(rel, raw)
            if target == '__outside__' or target not in allowed:
                errors.append('CSS 引用缺失: %s -> %s' % (rel, raw))
    evidence['cssReferences'] = css_refs

    # 4) manifest 图标
    manifest = json.loads(_read_text(os.path.join(out_dir, 'manifest.json')))
    icon_count = 0
    for icon in manifest.get('icons', []):
        src = icon.get('src', '')
        target = _resolve_relative_ref('manifest.json', src)
        if target is None or target == '__outside__' or target not in allowed:
            errors.append('manifest.json 图标未发布: ' + src)
        else:
            icon_count += 1
    evidence['manifestIcons'] = icon_count

    # 5) sitemap 内部 URL
    sitemap_text = _read_text(os.path.join(out_dir, 'sitemap.xml'))
    locs = re.findall(r'<loc>([^<]+)</loc>', sitemap_text)
    for loc in locs:
        target = _map_site_url(loc)
        if target is None or target not in allowed:
            errors.append('sitemap URL 无对应产物: ' + loc)
    evidence['sitemapUrls'] = len(locs)

    # 6) RSS 内部链接
    feed_text = _read_text(os.path.join(out_dir, 'feed.xml'))
    feed_links = 0
    for link in re.findall(r'<link>([^<]+)</link>', feed_text):
        if not link.strip().startswith('https://ericzhao666.github.io/blog'):
            continue
        target = _map_site_url(link.strip())
        if target is None or target not in allowed:
            errors.append('feed.xml 内部链接无对应产物: ' + link.strip())
        else:
            feed_links += 1
    evidence['feedInternalLinks'] = feed_links

    # 7) 明确防止被禁止路径混入（双重保险）
    for rel in allowed:
        denied = _is_denied(rel, policy)
        if denied:
            errors.append('产物包含禁止路径: %s (%s)' % (rel, denied))

    evidence['missingReferences'] = len(missing_refs)
    if errors:
        raise ArtifactError('运行时闭合校验失败 (%d): %s' % (len(errors), ' | '.join(errors[:8])))
    return evidence


def build_artifact(root, out_dir, policy_path=DEFAULT_POLICY, manifest_out=None):
    root = os.path.abspath(root)
    out_dir = os.path.abspath(out_dir)
    if not os.path.isfile(policy_path):
        raise ArtifactError('策略文件不存在: ' + policy_path)
    policy, allowed, warnings, excluded_sources, generated = resolve_allowlist(root, policy_path)
    if os.path.exists(out_dir):
        if not os.path.isdir(out_dir):
            raise ArtifactError('输出路径不是目录: ' + out_dir)
        if os.listdir(out_dir):
            raise ArtifactError('输出目录必须为空（避免旧文件残留污染产物）: ' + out_dir)
    os.makedirs(out_dir, exist_ok=True)

    files = []
    category_stats = {}
    tree = hashlib.sha256()
    for rel in sorted(allowed):
        src = os.path.join(root, rel.replace('/', os.sep))
        dst = os.path.join(out_dir, rel.replace('/', os.sep))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(src, 'rb') as f:
            raw = f.read()
        with open(dst, 'wb') as f:
            f.write(raw)
        try:
            os.chmod(dst, 0o644)
        except OSError:
            pass
        sha = hashlib.sha256(raw).hexdigest()
        size = len(raw)
        category = allowed[rel]
        files.append({'path': rel, 'size': size, 'sha256': sha, 'category': category})
        tree.update(rel.encode('utf-8'))
        tree.update(b'\0')
        tree.update(sha.encode('ascii'))
        tree.update(b'\n')
        st = category_stats.setdefault(category, {'count': 0, 'bytes': 0})
        st['count'] += 1
        st['bytes'] += size

    closure = validate_closure(root, out_dir, allowed, policy)
    total_bytes = sum(f['size'] for f in files)
    manifest = {
        'schemaVersion': MANIFEST_SCHEMA,
        'generator': GENERATOR,
        'policyId': policy.get('id'),
        'policyPath': os.path.relpath(os.path.abspath(policy_path), root).replace(os.sep, '/')
        if os.path.abspath(policy_path).startswith(root + os.sep) else os.path.basename(policy_path),
        'policySha256': _sha256_file(policy_path),
        'sitePath': policy.get('sitePath', '/blog/'),
        'sourceRef': git_head(root),
        'summary': {
            'fileCount': len(files),
            'totalBytes': total_bytes,
            'treeDigest': tree.hexdigest(),
            'treeDigestAlgorithm': 'sha256(sorted(path + NUL + file_sha256 + LF))',
        },
        'categories': dict(sorted(category_stats.items())),
        'generatedContent': generated,
        'closure': closure,
        'warnings': warnings,
        'excludedGeneratedSources': excluded_sources,
        'files': files,
    }
    if manifest_out:
        manifest_out = os.path.abspath(manifest_out)
        os.makedirs(os.path.dirname(manifest_out), exist_ok=True)
        with open(manifest_out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2, sort_keys=True)
            f.write('\n')
    return manifest


def check_reproducible(root, policy_path=DEFAULT_POLICY, json_out=None):
    root = os.path.abspath(root)
    tmp = tempfile.mkdtemp(prefix='m5c-artifact-check-')
    try:
        out1 = os.path.join(tmp, 'build1')
        out2 = os.path.join(tmp, 'build2')
        m1 = build_artifact(root, out1, policy_path=policy_path)
        m2 = build_artifact(root, out2, policy_path=policy_path)
        same_digest = m1['summary']['treeDigest'] == m2['summary']['treeDigest']
        same_count = m1['summary']['fileCount'] == m2['summary']['fileCount']
        same_bytes = m1['summary']['totalBytes'] == m2['summary']['totalBytes']
        same_files = m1['files'] == m2['files']
        # 逐字节比较两个输出目录，避免摘要算法遗漏权限/目录外残留。
        actual1 = sorted(os.path.relpath(os.path.join(dp, fn), out1).replace(os.sep, '/')
                         for dp, _, fns in os.walk(out1) for fn in fns)
        actual2 = sorted(os.path.relpath(os.path.join(dp, fn), out2).replace(os.sep, '/')
                         for dp, _, fns in os.walk(out2) for fn in fns)
        declared = [f['path'] for f in m1['files']]
        result = {
            'ok': bool(same_digest and same_count and same_bytes and same_files and actual1 == actual2 == declared),
            'fileCount': m1['summary']['fileCount'],
            'totalBytes': m1['summary']['totalBytes'],
            'treeDigest': m1['summary']['treeDigest'],
            'policySha256': m1['policySha256'],
            'reproducible': {
                'sameDigest': same_digest,
                'sameCount': same_count,
                'sameBytes': same_bytes,
                'sameFileHashes': same_files,
                'sameOutputListing': actual1 == actual2 == declared,
            },
            'closure': m1['closure'],
            'categories': m1['categories'],
            'generatedContent': m1['generatedContent'],
            'warnings': m1['warnings'],
        }
        if json_out:
            json_out = os.path.abspath(json_out)
            os.makedirs(os.path.dirname(json_out), exist_ok=True)
            with open(json_out, 'w', encoding='utf-8', newline='\n') as f:
                json.dump(result, f, ensure_ascii=False, indent=2, sort_keys=True)
                f.write('\n')
        return result
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description='M5C GitHub Pages 发布白名单产物构建/校验')
    ap.add_argument('--root', default=DEFAULT_ROOT, help='仓库根目录')
    ap.add_argument('--policy', default=DEFAULT_POLICY, help='发布白名单策略 JSON')
    ap.add_argument('--out', help='产物输出目录（必须为空或不存在）')
    ap.add_argument('--manifest-out', help='构建清单 JSON 输出路径（不放入公开产物）')
    ap.add_argument('--check', action='store_true', help='隔离构建两次并验证白名单闭合/可复现')
    ap.add_argument('--json', help='--check 结果 JSON 输出路径')
    args = ap.parse_args(argv)

    try:
        if args.check:
            res = check_reproducible(args.root, args.policy, json_out=args.json)
            print('PAGES_ARTIFACT_CHECK: %s files=%d bytes=%d tree=%s' % (
                'PASS' if res['ok'] else 'FAIL', res['fileCount'], res['totalBytes'], res['treeDigest']))
            if res['warnings']:
                for w in res['warnings']:
                    print('WARN ' + w)
            return 0 if res['ok'] else 1
        if not args.out:
            ap.error('构建模式需要 --out DIR；只读检查请使用 --check')
        manifest = build_artifact(args.root, args.out, args.policy, manifest_out=args.manifest_out)
        s = manifest['summary']
        print('PAGES_ARTIFACT_BUILD: PASS files=%d bytes=%d tree=%s out=%s' % (
            s['fileCount'], s['totalBytes'], s['treeDigest'], os.path.abspath(args.out)))
        for w in manifest.get('warnings', []):
            print('WARN ' + w)
        return 0
    except ArtifactError as exc:
        print('PAGES_ARTIFACT: FAIL ' + str(exc), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())