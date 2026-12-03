#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""静态文章页一致性校验（Batch M2-A，content-gate 的第五步）。

为什么用 Python 而不是直接跑 node 生成器：
    content-gate 只装 Python（不装 node_modules）。这里用生成器写下的
    `data/static-post-pages.json` 做**哈希级**校验：
        - 正文 sha256 变了（改了 Markdown 没重建）→ 失败；
        - HTML 的 sha256 变了（手改生成物 / 半途写坏）→ 失败；
        - posts/ 下留下已下线的过期入口 → 失败；
        - SPA 映射 / sitemap 与注册表不一致 → 失败。
    完整重渲染（marked + DOMPurify）由 tests 里的 node 套件负责，
    两者一层"便宜且必过"、一层"真实重建"，互不替代。

用法：
    python scripts/check_static_posts.py --check
    python scripts/check_static_posts.py --check --root DIR   # 测试用

退出码：0 一致；1 不一致。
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
    path = os.path.join(root, rel.replace('/', os.sep))
    with io.open(path, encoding='utf-8') as f:
        return json.load(f)


def read_text(root, rel):
    path = os.path.join(root, rel.replace('/', os.sep))
    with io.open(path, encoding='utf-8') as f:
        return f.read()


def sha256_file(path):
    with open(path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def sha256_text(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def mapping_of(src):
    return dict(MAP_RE.findall(src))


def main(argv=None):
    ap = argparse.ArgumentParser(description='静态文章页一致性校验')
    ap.add_argument('--check', action='store_true', help='只校验（默认行为）')
    ap.add_argument('--root', default=REPO_DIR, help='仓库根目录')
    args = ap.parse_args(argv)
    root = os.path.abspath(args.root)

    errors = []
    warnings = []

    def err(msg):
        errors.append(msg)

    # ---------------------------------------------------------------- 试点清单
    try:
        manifest = read_json(root, MANIFEST)
    except (OSError, ValueError) as e:
        print('[FAIL] 无法读取 %s：%s' % (MANIFEST, e))
        return 1
    pilot = [str(x) for x in (manifest.get('pilot') or [])]
    if not pilot:
        err('%s 的 pilot 为空（静态文章试点必须显式列出）' % MANIFEST)
    if len(set(pilot)) != len(pilot):
        err('%s 的 pilot 有重复：%s' % (MANIFEST, pilot))

    # ---------------------------------------------------------------- 权威源
    try:
        _, posts, _ = sp.parse_js_file(os.path.join(root, 'js', 'data.js'))
    except Exception as e:  # noqa: BLE001  解析失败必须失败，不降级
        print('[FAIL] 解析 js/data.js 失败：%s' % e)
        return 1
    post_ids = set(p['id'] for p in posts)

    # ---------------------------------------------------------------- 注册表
    try:
        registry = read_json(root, REGISTRY)
    except (OSError, ValueError) as e:
        print('[FAIL] 缺少或无法解析 %s（请跑 node gen_post_pages.js --sync）：%s'
              % (REGISTRY, e))
        return 1
    entries = registry.get('posts') or []
    reg_ids = [str(e.get('id')) for e in entries]
    if sorted(reg_ids) != sorted(pilot):
        err('注册表与试点清单不一致：registry=%s pilot=%s'
            % (sorted(reg_ids), sorted(pilot)))

    expected_rels = {}
    for entry in entries:
        pid = str(entry.get('id'))
        rel = str(entry.get('rel'))
        expected_rels[pid] = rel
        if rel != 'posts/%s.html' % pid:
            err('注册表里的产物路径不符合 posts/<id>.html 契约：%s' % rel)

        if pid not in post_ids:
            err('注册表引用了 js/data.js 中不存在的文章：%s' % pid)
            continue

        body_rel = 'data/posts/%s.md' % pid
        body_path = os.path.join(root, body_rel.replace('/', os.sep))
        if not os.path.isfile(body_path):
            err('缺少正文：%s' % body_rel)
            continue
        if sha256_file(body_path) != entry.get('sourceSha256'):
            err('正文已变更但静态页未重建：%s（请跑 node gen_post_pages.js --sync）' % body_rel)

        html_path = os.path.join(root, rel.replace('/', os.sep))
        if not os.path.isfile(html_path):
            err('缺少静态页：%s（请跑 node gen_post_pages.js --sync）' % rel)
            continue
        if sha256_file(html_path) != entry.get('htmlSha256'):
            err('静态页与注册表哈希不一致（手改或写坏）：%s' % rel)

    # 试点清单里没进注册表的 id（生成器漏跑）
    for pid in pilot:
        if pid not in expected_rels:
            err('试点文章没有生成静态页：%s' % pid)

    # ---------------------------------------------------------------- 过期入口
    posts_dir = os.path.join(root, POSTS_DIR)
    if os.path.isdir(posts_dir):
        expected_files = set(os.path.basename(rel) for rel in expected_rels.values())
        for name in sorted(os.listdir(posts_dir)):
            if name.endswith('.html') and name not in expected_files:
                err('存在过期静态入口（文章已不在试点清单）：posts/%s' % name)

    # ---------------------------------------------------------------- SPA 映射
    try:
        slug_map = mapping_of(read_text(root, POST_SLUGS_JS))
    except OSError as e:
        print('[FAIL] 缺少 %s（请跑 node gen_post_pages.js --sync）：%s' % (POST_SLUGS_JS, e))
        return 1
    if slug_map != expected_rels:
        err('%s 与注册表不一致：map=%s expect=%s'
            % (POST_SLUGS_JS, sorted(slug_map.items()), sorted(expected_rels.items())))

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

    expected_locs = set()
    for rel in FIXED_URLS:
        expected_locs.add(SITE + rel)
    for rel in note_rels:
        expected_locs.add(SITE + '/' + rel)
    for rel in expected_rels.values():
        expected_locs.add(SITE + '/' + rel)

    missing = expected_locs - set(locs)
    extra = set(locs) - expected_locs
    if missing:
        err('sitemap 缺少条目：%s' % sorted(missing))
    if extra:
        err('sitemap 有多余条目：%s' % sorted(extra))

    # ---------------------------------------------------------------- 结论
    for w in warnings:
        print('  [WARN] ' + w)
    if errors:
        print('校验对象: 静态文章 %d 篇（试点）' % len(pilot))
        for e in errors:
            print('  [FAIL] ' + e)
        return 1
    print('校验对象: 静态文章 %d 篇（试点）；sitemap %d 条' % (len(pilot), len(locs)))
    print('OK: 正文哈希 / 静态页哈希 / SPA 映射 / sitemap 与权威源一致')
    return 0


if __name__ == '__main__':
    sys.exit(main())
