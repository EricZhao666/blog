#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""静态文章页一致性校验（Batch M2-A 引入，M2-B 扩展为全量 + 元数据校验）。

为什么用 Python 而不是直接跑 node 生成器：
    content-gate 与 release_candidate 的隔离树只保证有 Python（不装 node_modules）。
    这里用生成器写下的 `data/static-post-pages.json` 做**哈希级**校验：
        - 正文 sha256（去 BOM、CRLF→LF 归一化）变了 → 改了 Markdown 没重建；
        - 元数据 sha256（标题/摘要/日期/标签/系列/阅读时长）变了 → 改了 data.js 没重建；
        - HTML 的 sha256 变了 → 手改生成物 / 半途写坏；
        - posts/ 下留下已下线文章的过期入口 → 删除/重命名没清理；
        - SPA 映射 / sitemap 与注册表不一致 → 派生数据漂移。
    完整重渲染（marked + DOMPurify + 站内链接改写）由 tests 的 node 套件负责，
    两层互不替代：一层"便宜且必过"，一层"真实重建"。

全量策略（M2-B）：
    data/static-posts.json 的 mode=all 表示 js/data.js 中**每篇**正式文章都要有静态页；
    exclude 用于临时下线。草稿只存在于编辑器 IndexedDB，不在 data.js，天然不会被生成。

用法：
    python scripts/check_static_posts.py --check
    python scripts/check_static_posts.py --check --root DIR   # 隔离树 / 测试用

退出码：0 一致；1 不一致（任何一项失败都不放行）。
"""
import argparse
import hashlib
import io
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(SCRIPT_DIR)
sys.path.insert(0, REPO_DIR)
sys.path.insert(0, SCRIPT_DIR)

import split_posts as sp  # noqa: E402  复用已验证的元数据解析（不执行数据代码）

SITE = 'https://ericzhao666.github.io/blog'
MANIFEST = 'data/static-posts.json'
REGISTRY = 'data/static-post-pages.json'
POST_SLUGS_JS = 'js/post-slugs.js'
NOTE_SLUGS_JS = 'js/note-slugs.js'
POSTS_DIR = 'posts'
SITEMAP = 'sitemap.xml'
FIXED_URLS = ('/', '/notes/', '/feed.xml')
LOC_RE = re.compile(r'<loc>([^<]*)</loc>')
MAP_RE = re.compile(r'"([^"]+)"\s*:\s*"([^"]+)"')


def read_json(root, rel):
    with io.open(os.path.join(root, rel.replace('/', os.sep)), encoding='utf-8') as f:
        return json.load(f)


def read_text(root, rel):
    with io.open(os.path.join(root, rel.replace('/', os.sep)), encoding='utf-8') as f:
        return f.read()


def normalize_text(text):
    """去 BOM、CRLF/CR → LF：与 gen_post_pages.js 的 normalizeText 完全一致。"""
    if text.startswith('\ufeff'):
        text = text[1:]
    return text.replace('\r\n', '\n').replace('\r', '\n')


def read_normalized(root, rel):
    path = os.path.join(root, rel.replace('/', os.sep))
    with open(path, 'rb') as f:
        raw = f.read()
    return normalize_text(raw.decode('utf-8'))


def sha256_text(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def sha256_file(path):
    with open(path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def stable_json(value):
    """与 gen_post_pages.js 的 stableJson 逐字节等价（键排序 + 紧凑分隔符 + 非 ASCII 原样）。"""
    if isinstance(value, list):
        return '[' + ','.join(stable_json(v) for v in value) + ']'
    if isinstance(value, dict):
        return '{' + ','.join(json.dumps(k, ensure_ascii=False) + ':' + stable_json(value[k])
                              for k in sorted(value)) + '}'
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def meta_payload(meta):
    """参与渲染的元数据字段（与 gen_post_pages.js 的 metaPayload 同字段、同默认值）。"""
    return {
        'id': str(meta.get('id')),
        'title': str(meta.get('title') or ''),
        'date': str(meta.get('date') or ''),
        'tags': [str(t) for t in (meta.get('tags') or [])],
        'excerpt': str(meta.get('excerpt') or ''),
        'series': str(meta.get('series') or ''),
        'seriesOrder': int(meta.get('seriesOrder') or 0),
        'readingMinutes': int(meta.get('readingMinutes') or 0),
    }


def mapping_of(src):
    return dict(MAP_RE.findall(src))


def expected_ids(manifest, post_ids):
    """按生成策略算出应存在的静态页 id 集合；返回 (ids, errors)。"""
    errors = []
    exclude = [str(x) for x in (manifest.get('exclude') or [])]
    for pid in exclude:
        if pid not in post_ids:
            errors.append('%s 的 exclude 引用了不存在的文章：%s' % (MANIFEST, pid))

    if manifest.get('mode') == 'all':
        ids = sorted(post_ids)
    else:
        ids = [str(x) for x in (manifest.get('pilot') or [])]
        if not ids:
            errors.append('%s 既不是 mode=all，也没有 pilot 列表' % MANIFEST)
    ids = [x for x in ids if x not in exclude]
    dup = sorted(set(x for x in ids if ids.count(x) > 1))
    if dup:
        errors.append('静态化清单重复：%s' % dup)
    return ids, errors


def main(argv=None):
    ap = argparse.ArgumentParser(description='静态文章页一致性校验')
    ap.add_argument('--check', action='store_true', help='只校验（默认行为）')
    ap.add_argument('--root', default=REPO_DIR, help='仓库根目录')
    args = ap.parse_args(argv)
    root = os.path.abspath(args.root)

    errors, warnings = [], []

    def err(msg):
        errors.append(msg)

    # ---------------------------------------------------------------- 策略清单
    try:
        manifest = read_json(root, MANIFEST)
    except (OSError, ValueError) as e:
        print('[FAIL] 无法读取 %s：%s' % (MANIFEST, e))
        return 1

    # ---------------------------------------------------------------- 权威源
    try:
        _, posts, _ = sp.parse_js_file(os.path.join(root, 'js', 'data.js'))
    except Exception as e:  # noqa: BLE001  解析失败必须失败，不降级
        print('[FAIL] 解析 js/data.js 失败：%s' % e)
        return 1
    by_id = {p['id']: p for p in posts}
    ids, policy_errors = expected_ids(manifest, set(by_id))
    for e in policy_errors:
        err(e)

    # ---------------------------------------------------------------- 注册表
    try:
        registry = read_json(root, REGISTRY)
    except (OSError, ValueError) as e:
        print('[FAIL] 缺少或无法解析 %s（请跑 node gen_post_pages.js --sync）：%s'
              % (REGISTRY, e))
        return 1
    entries = registry.get('posts') or []
    reg_ids = sorted(str(e.get('id')) for e in entries)
    if reg_ids != sorted(ids):
        missing = sorted(set(ids) - set(reg_ids))
        extra = sorted(set(reg_ids) - set(ids))
        if missing:
            err('缺少静态页（未生成或漏跑 --sync）：%s' % missing[:8])
        if extra:
            err('注册表包含不该静态化的文章（已删除/已排除）：%s' % extra[:8])

    expected_rels = {}
    for entry in entries:
        pid = str(entry.get('id'))
        rel = str(entry.get('rel'))
        expected_rels[pid] = rel
        if rel != 'posts/%s.html' % pid:
            err('注册表里的产物路径不符合 posts/<id>.html 契约：%s' % rel)
            continue

        meta = by_id.get(pid)
        if meta is None:
            err('注册表引用了 js/data.js 中不存在的文章：%s' % pid)
            continue

        # 元数据（标题/摘要/日期/标签/系列/阅读时长）必须与当前 data.js 一致
        want_meta_sha = sha256_text(stable_json(meta_payload(meta)))
        if not entry.get('metaSha256'):
            err('注册表缺少 metaSha256（请用当前生成器重建）：%s' % pid)
        elif entry.get('metaSha256') != want_meta_sha:
            err('元数据已变更但静态页未重建：%s（标题/摘要/日期/标签/系列之一发生变化）' % pid)

        # 正文哈希基于归一化文本（跨平台换行符/编码一致）
        body_rel = 'data/posts/%s.md' % pid
        body_path = os.path.join(root, body_rel.replace('/', os.sep))
        if not os.path.isfile(body_path):
            err('缺少正文：%s' % body_rel)
            continue
        try:
            normalized = read_normalized(root, body_rel)
        except UnicodeDecodeError as e:
            err('正文不是合法 UTF-8：%s（%s）' % (body_rel, e))
            continue
        if entry.get('sourceSha256') != sha256_text(normalized):
            err('正文已变更但静态页未重建：%s（请跑 node gen_post_pages.js --sync）' % body_rel)

        html_path = os.path.join(root, rel.replace('/', os.sep))
        if not os.path.isfile(html_path):
            err('缺少静态页：%s（请跑 node gen_post_pages.js --sync）' % rel)
            continue
        if sha256_file(html_path) != entry.get('htmlSha256'):
            err('静态页与注册表哈希不一致（手改或写坏）：%s' % rel)

    # ---------------------------------------------------------------- 过期入口
    posts_dir = os.path.join(root, POSTS_DIR)
    if os.path.isdir(posts_dir):
        expected_files = set(os.path.basename(rel) for rel in expected_rels.values())
        for name in sorted(os.listdir(posts_dir)):
            if name.endswith('.html') and name not in expected_files:
                err('存在过期静态入口（文章已删除/重命名）：posts/%s' % name)

    # ---------------------------------------------------------------- SPA 映射
    try:
        slug_map = mapping_of(read_text(root, POST_SLUGS_JS))
    except OSError as e:
        print('[FAIL] 缺少 %s（请跑 node gen_post_pages.js --sync）：%s' % (POST_SLUGS_JS, e))
        return 1
    if slug_map != expected_rels:
        only_map = sorted(set(slug_map.items()) - set(expected_rels.items()))
        only_reg = sorted(set(expected_rels.items()) - set(slug_map.items()))
        err('%s 与注册表不一致（映射多出 %d 项 / 缺少 %d 项）'
            % (POST_SLUGS_JS, len(only_map), len(only_reg)))

    # ---------------------------------------------------------------- sitemap
    try:
        sitemap = read_text(root, SITEMAP)
    except OSError as e:
        print('[FAIL] 缺少 %s：%s' % (SITEMAP, e))
        return 1
    locs = LOC_RE.findall(sitemap)
    if len(locs) != len(set(locs)):
        dup = sorted(set(x for x in locs if locs.count(x) > 1))
        err('sitemap 有重复 URL：%s' % dup)
    for loc in locs:
        if '#' in loc:
            err('sitemap 不应包含 Hash 路由：%s' % loc)

    try:
        note_rels = list(mapping_of(read_text(root, NOTE_SLUGS_JS)).values())
    except OSError:
        note_rels = []
        warnings.append('缺少 %s：跳过课程静态页条目核对' % NOTE_SLUGS_JS)

    expected_locs = set(SITE + rel for rel in FIXED_URLS)
    for rel in note_rels:
        expected_locs.add(SITE + '/' + rel)
    for rel in expected_rels.values():
        expected_locs.add(SITE + '/' + rel)

    missing = expected_locs - set(locs)
    extra = set(locs) - expected_locs
    if missing:
        err('sitemap 缺少条目：%s' % sorted(missing)[:8])
    if extra:
        err('sitemap 有多余条目：%s' % sorted(extra)[:8])

    # ---------------------------------------------------------------- 结论
    for w in warnings:
        print('  [WARN] ' + w)
    if errors:
        print('校验对象: 静态文章 %d 篇（应生成 %d 篇）' % (len(entries), len(ids)))
        for e in errors[:40]:
            print('  [FAIL] ' + e)
        if len(errors) > 40:
            print('  ... 其余 %d 项省略' % (len(errors) - 40))
        return 1
    print('校验对象: 静态文章 %d 篇；sitemap %d 条' % (len(ids), len(locs)))
    print('OK: 正文哈希 / 元数据哈希 / 静态页哈希 / SPA 映射 / sitemap 与权威源一致')
    return 0


if __name__ == '__main__':
    sys.exit(main())
