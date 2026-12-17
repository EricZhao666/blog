#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4C：统一内容审计入口（纯 Python、只读、确定性、不访问外部网络）。

在既有工具之上做“统一编排 + 缺口补齐”，不重复实现已有生成器：
  - 复用 scripts/split_posts.py 解析 js/data.js 元数据 / 读取正文；
  - 复用 scripts/content_links.py 重新计算显式引用、同系列、反向索引、诊断；
  - 复用 scripts/check_static_posts.py 的哈希口径核对注册表 / SPA 映射 / sitemap；
  - 复用 scripts/public_papers.py 的标准化去重键（arXiv / DOI / IEEE / title）；
  - 复用 scripts/resource_budget.py 的首屏预算与 SW 版本基线检查；
  - 复用 scripts/build_content.py 的派生重建比对（不写盘）。

输出区分三级：
  BLOCKER       阻断合并/发布（退出码 1）
  WARNING       非阻断问题（退出码 0，需在报告中说明）
  MANUAL_REVIEW 机器不可判定、必须人工审查的事项（退出码 0）

外部链接可达性**不**在本审计中检查（不引入依赖实时外网稳定性的 CI 门禁），
列为 MANUAL_REVIEW 项。

用法：
  python scripts/content_audit.py
  python scripts/content_audit.py --root DIR --json out.json
  python scripts/content_audit.py --ci
"""
import argparse
import collections
import contextlib
import datetime
import hashlib
import io
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(SCRIPT_DIR)
for _p in (REPO_DIR, SCRIPT_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import gen_feed as g  # noqa: E402
import split_posts as sp  # noqa: E402
import content_links as cl  # noqa: E402
import check_static_posts as csp  # noqa: E402
import build_content as bc  # noqa: E402
import public_papers as pp  # noqa: E402
import resource_budget as rb  # noqa: E402

BLOCKER = 'BLOCKER'
WARNING = 'WARNING'
MANUAL = 'MANUAL_REVIEW'

POST_ID_RE = re.compile(r'^[a-z0-9][a-z0-9-]*$')
DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
MATERIAL_ID_RE = re.compile(r'^lm-\d{6}$')
PAPER_ID_RE = re.compile(r'^(pub-[a-z0-9][a-z0-9-]*|paper-\d+)$')
LAB_KEY_RE = re.compile(r"['\"]/lab/([a-z0-9][a-z0-9-]*)['\"]\s*:")
JSONLD_DATE_RE = re.compile(r'"datePublished"\s*:\s*"([^"]+)"')

SYNTHETIC_MARKERS = (
    'syn-post-', 'syn-paper-', 'syn-lm-', 'syn-note-', 'Synth Author',
    'Synthetic Robotics Conf.', 'Synthetic abstract', 'SynthCourse-',
    'Synth-Alpha', 'Synth-Beta', '合成标签-', '合成压力测试：', '合成摘要 #',
    '合成资料-', '合成课程 ', '合成正文用于验证',
)
FORMAL_SCAN_FILES = (
    'js/data.js', 'js/user-posts.js', 'js/papers.js', 'js/courses.js',
    'js/course-notes.js', 'js/codefiles.js', 'js/projects.js', 'js/tech-navigation.js',
    'js/post-slugs.js', 'js/note-slugs.js', 'data/search-index.json',
    'data/posts/manifest.json', 'data/content-links.json',
    'data/static-post-pages.json', 'data/papers/public-papers.json',
    'feed.xml', 'sitemap.xml', 'index.html', 'sw.js',
)
EVAL_SET_REL = 'docs/maintenance/m3b-search-discovery/search-eval-set.json'


def _read_text(path):
    try:
        with open(path, 'rb') as f:
            raw = f.read()
    except OSError:
        return None
    try:
        return raw.decode('utf-8').lstrip('\ufeff')
    except UnicodeDecodeError:
        return None


def _read_json(path):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _lit(path, name):
    text = _read_text(path)
    if text is None:
        raise FileNotFoundError(path)
    start = g.find_assignment(text, name)
    value, _ = g._read_value(text, start)
    return value


def _valid_date(value):
    if not isinstance(value, str) or not DATE_RE.match(value):
        return False
    try:
        datetime.datetime.strptime(value, '%Y-%m-%d')
    except ValueError:
        return False
    return True


PAPER_DATE_RE = re.compile(r'^\d{4}(?:-\d{2}(?:-\d{2})?)?$')


def _valid_paper_date(value):
    """论文发布日期允许 Zotero 导出的 YYYY / YYYY-MM / YYYY-MM-DD。"""
    if not isinstance(value, str) or not PAPER_DATE_RE.match(value):
        return False
    parts = value.split('-')
    try:
        if len(parts) == 1:
            return 1000 <= int(parts[0]) <= 3999
        if len(parts) == 2:
            return 1000 <= int(parts[0]) <= 3999 and 1 <= int(parts[1]) <= 12
        datetime.datetime.strptime(value, '%Y-%m-%d')
        return True
    except ValueError:
        return False


def _ids_digest(ids):
    return hashlib.sha256('\n'.join(sorted(ids)).encode('utf-8')).hexdigest()


class Audit(object):
    def __init__(self, root):
        self.root = os.path.abspath(root)
        self.findings = []
        self.checks = []
        self.baseline = {}

    def add(self, severity, code, location, message, detail=None):
        item = {'severity': severity, 'code': code, 'location': location, 'message': message}
        if detail is not None:
            item['detail'] = detail
        self.findings.append(item)

    def blocker(self, code, location, message, detail=None):
        self.add(BLOCKER, code, location, message, detail)

    def warning(self, code, location, message, detail=None):
        self.add(WARNING, code, location, message, detail)

    def manual(self, code, message, detail=None):
        self.add(MANUAL, code, 'manual', message, detail)

    def start(self):
        return len(self.findings)

    def end(self, area, start, note=''):
        fs = self.findings[start:]
        b = sum(1 for f in fs if f['severity'] == BLOCKER)
        w = sum(1 for f in fs if f['severity'] == WARNING)
        m = sum(1 for f in fs if f['severity'] == MANUAL)
        status = 'FAIL' if b else ('WARN' if (w or m) else 'PASS')
        self.checks.append({'area': area, 'status': status, 'blockers': b,
                            'warnings': w, 'manualReviews': m, 'note': note})

    def counts(self):
        c = collections.Counter(f['severity'] for f in self.findings)
        return {'blockers': c.get(BLOCKER, 0), 'warnings': c.get(WARNING, 0),
                'manualReviews': c.get(MANUAL, 0)}


def _collect_posts(a, p):
    """读取文章元数据与正文；返回 (posts_by_id, raw_list, legacy, bodies, all_posts, post_ids)。"""
    posts_raw = []
    posts_by_id = {}
    order = []
    try:
        _text, posts_raw, _tag_order = sp.parse_js_file(p['data_js'])
        if not isinstance(posts_raw, list):
            raise ValueError('POSTS 不是数组')
    except Exception as e:  # noqa: BLE001
        a.blocker('SOURCE_PARSE_ERROR', 'js/data.js', '解析文章元数据失败: %s' % e)
        return None

    bodies = {}
    seen_first = {}
    for idx, post in enumerate(posts_raw):
        if not isinstance(post, dict):
            a.blocker('POST_BAD_ENTRY', 'js/data.js[%d]' % idx, '文章元数据不是对象')
            continue
        pid = post.get('id')
        if not isinstance(pid, str) or not POST_ID_RE.match(pid):
            a.blocker('POST_INVALID_ID', 'js/data.js[%d]' % idx,
                      '文章 id 不合法（应为 ^[a-z0-9][a-z0-9-]*$）: %r' % (pid,))
            continue
        if pid in seen_first:
            a.blocker('CONTENT_DUPLICATE_ID', 'js/data.js[%d]' % idx,
                      '文章 id 重复: %s（首次出现在 index=%d）' % (pid, seen_first[pid]),
                      {'id': pid, 'firstIndex': seen_first[pid], 'index': idx})
            continue
        seen_first[pid] = idx
        posts_by_id[pid] = post
        order.append(pid)
        if 'content' in post:
            a.blocker('POST_INLINE_CONTENT', 'js/data.js#%s' % pid,
                      'js/data.js 仍包含内联 content 字段（正文必须位于 data/posts/%s.md）' % pid)
        bp = os.path.join(p['posts_dir'], pid + '.md')
        if not os.path.isfile(bp):
            a.blocker('POST_MISSING_BODY', 'data/posts/%s.md' % pid,
                      '文章元数据存在但缺少正文文件: data/posts/%s.md' % pid,
                      {'id': pid})
            bodies[pid] = ''
        else:
            text = _read_text(bp)
            if text is None:
                a.blocker('POST_BODY_INVALID_UTF8', 'data/posts/%s.md' % pid,
                          '正文不是合法 UTF-8: data/posts/%s.md' % pid)
                bodies[pid] = ''
            else:
                bodies[pid] = text

    # 孤立正文文件（正文存在但没有元数据引用）
    if os.path.isdir(p['posts_dir']):
        for name in sorted(os.listdir(p['posts_dir'])):
            if name.endswith('.md') and name[:-3] not in posts_by_id:
                a.blocker('POST_ORPHAN_BODY', 'data/posts/' + name,
                          '存在没有元数据引用的正文文件: data/posts/%s（会被 split_posts 拒绝）' % name,
                          {'id': name[:-3]})

    # 兼容期旧编辑器文章
    legacy = []
    upath = p.get('user_posts')
    if upath and os.path.isfile(upath):
        try:
            legacy_raw = _lit(upath, 'USER_POSTS')
            if not isinstance(legacy_raw, list):
                raise ValueError('USER_POSTS 不是数组')
            seen_legacy = set()
            for idx, post in enumerate(legacy_raw):
                if not isinstance(post, dict) or not isinstance(post.get('id'), str):
                    a.blocker('POST_BAD_ENTRY', 'js/user-posts.js[%d]' % idx, '兼容期文章格式不合法')
                    continue
                pid = post['id']
                if pid in posts_by_id or pid in seen_legacy:
                    a.blocker('CONTENT_DUPLICATE_ID', 'js/user-posts.js#%s' % pid,
                              '文章 id 重复: %s（与 data/posts 或 user-posts 冲突）' % pid,
                              {'id': pid})
                    continue
                seen_legacy.add(pid)
                if not isinstance(post.get('content'), str) or not post.get('content'):
                    a.blocker('POST_MISSING_BODY', 'js/user-posts.js#%s' % pid,
                              '兼容期文章缺少内联正文: %s' % pid)
                legacy.append(post)
        except Exception as e:  # noqa: BLE001
            a.blocker('SOURCE_PARSE_ERROR', 'js/user-posts.js', '解析兼容期文章失败: %s' % e)

    all_posts = []
    for pid in order:
        post = posts_by_id[pid]
        all_posts.append({
            'id': pid,
            'title': post.get('title') if isinstance(post.get('title'), str) else '',
            'date': post.get('date') if isinstance(post.get('date'), str) else '',
            'tags': post.get('tags') if isinstance(post.get('tags'), list) else [],
            'excerpt': post.get('excerpt') if isinstance(post.get('excerpt'), str) else '',
            'series': post.get('series') if isinstance(post.get('series'), str) else '',
            'content': bodies.get(pid, ''),
        })
    for post in legacy:
        all_posts.append({
            'id': post.get('id', ''),
            'title': post.get('title', '') if isinstance(post.get('title'), str) else '',
            'date': post.get('date', '') if isinstance(post.get('date'), str) else '',
            'tags': post.get('tags') if isinstance(post.get('tags'), list) else [],
            'excerpt': post.get('excerpt') if isinstance(post.get('excerpt'), str) else '',
            'series': post.get('series') if isinstance(post.get('series'), str) else '',
            'content': post.get('content', '') if isinstance(post.get('content'), str) else '',
        })
    return {'raw': posts_raw, 'by_id': posts_by_id, 'order': order, 'bodies': bodies,
            'legacy': legacy, 'all': all_posts,
            'ids': [post['id'] for post in all_posts]}


def _load_navigation(a):
    root = a.root
    nav_path = os.path.join(root, 'js', 'tech-navigation.js')
    out = {'core': [], 'extra': [], 'routes': [], 'ok': False}
    try:
        out['core'] = _lit(nav_path, 'CORE_SERIES')
        out['extra'] = _lit(nav_path, 'EXTRA_SERIES')
        out['routes'] = _lit(nav_path, 'ROUTES')
        out['ok'] = True
    except Exception as e:  # noqa: BLE001
        a.blocker('SOURCE_PARSE_ERROR', 'js/tech-navigation.js', '解析技术导航失败: %s' % e)
    return out


def _check_ids_and_metadata(a, p, posts, nav):
    # A1 稳定 ID：文章
    for pid in posts['ids']:
        pass
    start = a.start()

    # 元数据完整性 + 日期 + 分类/标签/系列
    series_names = set()
    for s in (nav.get('core') or []) + (nav.get('extra') or []):
        if isinstance(s, dict) and isinstance(s.get('name'), str):
            series_names.add(s['name'])
    series_orders = collections.defaultdict(list)
    for pid in posts['order']:
        post = posts['by_id'][pid]
        loc = 'js/data.js#%s' % pid
        title = post.get('title')
        if not isinstance(title, str) or not title.strip():
            a.blocker('POST_MISSING_METADATA', loc, '缺少必填字段 title: %s' % pid, {'field': 'title'})
        excerpt = post.get('excerpt')
        if not isinstance(excerpt, str) or not excerpt.strip():
            a.blocker('POST_MISSING_METADATA', loc, '缺少必填字段 excerpt: %s' % pid, {'field': 'excerpt'})
        date = post.get('date')
        if not isinstance(date, str) or not date:
            a.blocker('POST_MISSING_METADATA', loc, '缺少必填字段 date: %s' % pid, {'field': 'date'})
        elif not _valid_date(date):
            a.blocker('POST_INVALID_DATE', loc, 'date 不是合法的 YYYY-MM-DD 真实日期: %s=%r' % (pid, date))
        tags = post.get('tags')
        if not isinstance(tags, list) or not tags or any(not isinstance(t, str) or not t.strip() for t in tags):
            a.blocker('POST_INVALID_TAGS', loc, 'tags 必须是非空字符串数组: %s' % pid)
        else:
            dup = sorted(t for t, c in collections.Counter(tags).items() if c > 1)
            if dup:
                a.warning('POST_DUPLICATE_TAG', loc, '文章 tags 存在重复项: %s -> %s' % (pid, dup))
        series = post.get('series', '')
        if series not in (None, ''):
            if not isinstance(series, str) or series not in series_names:
                a.blocker('POST_INVALID_SERIES', loc,
                          '文章 series 不在技术导航已登记系列中: %s -> %r' % (pid, series),
                          {'allowed': sorted(series_names)})
            else:
                order = post.get('seriesOrder')
                if order is not None:
                    if not isinstance(order, int) or isinstance(order, bool) or order < 1:
                        a.blocker('POST_INVALID_SERIES_ORDER', loc,
                                  'seriesOrder 必须为正整数: %s -> %r' % (pid, order))
                    else:
                        series_orders[series].append((order, pid))
                else:
                    a.warning('POST_MISSING_SERIES_ORDER', loc, '系列文章缺少 seriesOrder: %s' % pid)
        rm = post.get('readingMinutes')
        if rm is not None and (not isinstance(rm, int) or isinstance(rm, bool) or rm < 1):
            a.blocker('POST_INVALID_METADATA', loc, 'readingMinutes 必须为正整数: %s -> %r' % (pid, rm))
    for series, pairs in sorted(series_orders.items()):
        counts = collections.Counter(o for o, _ in pairs)
        for order, c in sorted(counts.items()):
            if c > 1:
                ids = sorted(pid for o, pid in pairs if o == order)
                a.warning('POST_SERIES_ORDER_DUPLICATE', 'js/data.js',
                          '系列 %s 的 seriesOrder=%d 重复: %s' % (series, order, ids))
    # 每个已登记系列至少有一篇文章
    used_series = {p_['series'] for p_ in posts['by_id'].values()
                   if isinstance(p_.get('series'), str) and p_.get('series')}
    for name in sorted(series_names - used_series):
        a.warning('SERIES_EMPTY', 'js/data.js', '技术导航登记的系列当前没有文章: %s' % name)

    a.end('A2/A3/A4 元数据·分类标签系列·日期', start,
          'posts=%d，已登记系列=%d' % (len(posts['order']), len(series_names)))


def _check_taxonomy_entities(a, p):
    root = a.root
    start = a.start()
    course_ids = set()
    # 课程 / 笔记
    try:
        courses = _lit(os.path.join(root, 'js', 'courses.js'), 'COURSES')
        if not isinstance(courses, list):
            raise ValueError('COURSES 不是数组')
        seen = set()
        cats = collections.Counter()
        for idx, c in enumerate(courses):
            cid = c.get('id') if isinstance(c, dict) else None
            loc = 'js/courses.js#%s' % cid
            if not isinstance(cid, str) or not cid:
                a.blocker('COURSE_INVALID_ID', 'js/courses.js[%d]' % idx, '课程缺少 id')
                continue
            if cid in seen:
                a.blocker('COURSE_DUPLICATE_ID', loc, '课程 id 重复: %s' % cid)
            seen.add(cid)
            course_ids.add(cid)
            for f in ('name', 'category', 'description'):
                if not isinstance(c.get(f), str) or not c.get(f).strip():
                    a.blocker('COURSE_MISSING_METADATA', loc, '课程缺少必填字段 %s: %s' % (f, cid),
                              {'field': f})
            if isinstance(c.get('category'), str) and c['category'].strip():
                cats[c['category']] += 1
        try:
            notes = _lit(os.path.join(root, 'js', 'course-notes.js'), 'COURSE_NOTES')
            if not isinstance(notes, dict):
                raise ValueError('COURSE_NOTES 不是对象')
            for cid, entry in sorted(notes.items()):
                if cid not in course_ids:
                    a.blocker('NOTE_ORPHAN_COURSE', 'js/course-notes.js#%s' % cid,
                              '课程笔记引用了不存在的课程 id: %s' % cid)
                if not isinstance(entry, dict) or not isinstance(entry.get('summary'), str) \
                        or not entry.get('summary').strip() or not isinstance(entry.get('notes'), str) \
                        or not entry.get('notes').strip():
                    a.blocker('NOTE_MISSING_METADATA', 'js/course-notes.js#%s' % cid,
                              '课程笔记缺少 summary/notes: %s' % cid)
        except Exception as e:  # noqa: BLE001
            a.blocker('SOURCE_PARSE_ERROR', 'js/course-notes.js', '解析课程笔记失败: %s' % e)

        try:
            note_pages = _lit(os.path.join(root, 'js', 'note-slugs.js'), 'NOTE_PAGES')
            if isinstance(note_pages, dict):
                rels_seen = {}
                for cid, rel in sorted(note_pages.items()):
                    if cid not in course_ids:
                        a.blocker('NOTE_ORPHAN_COURSE', 'js/note-slugs.js#%s' % cid,
                                  '静态笔记页映射引用了不存在的课程 id: %s' % cid)
                    if not isinstance(rel, str) or not re.match(r'^notes/[a-z0-9][a-z0-9-]*\.html$', rel):
                        a.blocker('NOTE_PAGE_INVALID_PATH', 'js/note-slugs.js#%s' % cid,
                                  '静态笔记页路径不合法: %s -> %r' % (cid, rel))
                        continue
                    if rel in rels_seen:
                        a.warning('NOTE_PAGE_DUPLICATE_TARGET', 'js/note-slugs.js',
                                  '多门课程映射到同一笔记页: %s / %s -> %s' % (rels_seen[rel], cid, rel))
                    rels_seen[rel] = cid
                    if not os.path.isfile(os.path.join(root, rel.replace('/', os.sep))):
                        a.blocker('NOTE_PAGE_MISSING', rel, '静态笔记页缺失: %s' % rel)
        except Exception as e:  # noqa: BLE001
            a.blocker('SOURCE_PARSE_ERROR', 'js/note-slugs.js', '解析静态笔记页映射失败: %s' % e)
        except FileNotFoundError:
            pass
    except Exception as e:  # noqa: BLE001
        a.blocker('SOURCE_PARSE_ERROR', 'js/courses.js', '解析课程数据失败: %s' % e)

    # 代码库 / 项目
    for fname, var, prefix, req_fields in (
            ('js/codefiles.js', 'CODE_LIBS', 'LIB', ('id', 'name', 'category', 'description', 'files')),
            ('js/projects.js', 'PROJECTS', 'PROJECT', ('id', 'name', 'description', 'tech', 'tags'))):
        try:
            items = _lit(os.path.join(root, fname), var)
            if not isinstance(items, list):
                raise ValueError('%s 不是数组' % var)
            seen = set()
            for idx, item in enumerate(items):
                if not isinstance(item, dict):
                    continue
                iid = item.get('id')
                loc = '%s#%s' % (fname, iid)
                if not isinstance(iid, str) or not iid:
                    a.blocker(prefix + '_INVALID_ID', '%s[%d]' % (fname, idx), '%s 缺少 id' % var)
                    continue
                if iid in seen:
                    a.blocker(prefix + '_DUPLICATE_ID', loc, '%s id 重复: %s' % (prefix, iid))
                seen.add(iid)
                for f in req_fields:
                    val = item.get(f)
                    if val is None or val == '' or (isinstance(val, (list, str)) and not val):
                        a.blocker(prefix + '_MISSING_METADATA', loc,
                                  '%s 缺少必填字段 %s: %s' % (var, f, iid), {'field': f})
        except Exception as e:  # noqa: BLE001
            a.blocker('SOURCE_PARSE_ERROR', fname, '解析 %s 失败: %s' % (var, e))

    # 实验室稳定 ID（app.js 静态元数据键）
    app_text = _read_text(os.path.join(root, 'js', 'app.js')) or ''
    lab_slugs = sorted(set(LAB_KEY_RE.findall(app_text)))
    if len(lab_slugs) < 1:
        a.warning('LAB_IDS_NOT_FOUND', 'js/app.js', '未从 js/app.js 解析到 /lab/<slug> 路由键')
    a.end('A1/A3 稳定 ID·实体分类', start, 'courses=%d labs=%d' % (len(course_ids), len(lab_slugs)))
    return course_ids, lab_slugs


def _check_papers(a, p):
    root = a.root
    start = a.start()
    data = {'papers': [], 'materials': [], 'categories': {}, 'learn_categories': {}}
    try:
        data['papers'] = _lit(os.path.join(root, 'js', 'papers.js'), 'PAPERS')
        data['materials'] = _lit(os.path.join(root, 'js', 'papers.js'), 'LEARNING_MATERIALS')
        data['categories'] = _lit(os.path.join(root, 'js', 'papers.js'), 'PAPER_CATEGORIES')
        data['learn_categories'] = _lit(os.path.join(root, 'js', 'papers.js'), 'LEARN_CATEGORIES')
    except Exception as e:  # noqa: BLE001
        a.blocker('SOURCE_PARSE_ERROR', 'js/papers.js', '解析论文数据失败: %s' % e)
        a.end('A7 论文标识与 DOI 重复检查', start)
        return data

    papers = data['papers']
    seen = {}
    for idx, paper in enumerate(papers):
        if not isinstance(paper, dict):
            a.blocker('PAPER_INVALID_ENTRY', 'js/papers.js[%d]' % idx, '论文条目不是对象')
            continue
        pid = paper.get('id')
        loc = 'js/papers.js#%s' % pid
        if not isinstance(pid, str) or not PAPER_ID_RE.match(pid):
            a.blocker('PAPER_INVALID_ID', 'js/papers.js[%d]' % idx,
                      '论文 id 不符合 pub-* / paper-N 契约: %r' % (pid,))
            continue
        if pid in seen:
            a.blocker('PAPER_DUPLICATE_ID', loc, '论文 id 重复: %s（首次 index=%d）' % (pid, seen[pid]))
            continue
        seen[pid] = idx
        for f in ('title', 'authors', 'type', 'category', 'collections'):
            val = paper.get(f)
            if val is None or (isinstance(val, str) and not val.strip()) or \
                    (isinstance(val, list) and not val):
                a.blocker('PAPER_MISSING_METADATA', loc, '论文缺少必填字段 %s: %s' % (f, pid), {'field': f})
        if paper.get('type') and paper.get('type') not in pp.ALLOWED_TYPES:
            a.blocker('PAPER_INVALID_TYPE', loc,
                      '论文 type 不在允许集合中: %s=%r' % (pid, paper.get('type')),
                      {'allowed': sorted(pp.ALLOWED_TYPES)})
        d = paper.get('date')
        if d not in (None, '') and not _valid_paper_date(d):
            a.blocker('PAPER_INVALID_DATE', loc, '论文 date 不合法: %s=%r' % (pid, d))
        for f in ('date', 'venue', 'abstract', 'url'):
            if not paper.get(f):
                a.warning('PAPER_MISSING_OPTIONAL_META', loc,
                          '论文缺少非阻断元数据 %s: %s' % (f, pid), {'field': f})

    # 论文标识 / DOI / arXiv / IEEE / title 重复
    groups = collections.defaultdict(list)
    for paper in papers:
        if not isinstance(paper, dict) or not isinstance(paper.get('id'), str):
            continue
        try:
            keys = pp.dedup_keys(paper)
        except Exception:  # noqa: BLE001
            keys = set()
        for key in sorted(keys):
            groups[key].append(paper['id'])
    reported = set()
    for key in sorted(groups):
        ids = sorted(set(groups[key]))
        if len(ids) > 1:
            a.blocker('PAPER_DUPLICATE_IDENTIFIER', 'js/papers.js',
                      '论文标识重复 %s: %s' % (key, ', '.join(ids)),
                      {'key': key, 'ids': ids})
            reported.update(ids)

    # 公开论文源（public-papers.json）与合并结果核对
    pub_path = os.path.join(root, 'data', 'papers', 'public-papers.json')
    if os.path.isfile(pub_path):
        try:
            public = pp.load_public_papers(pub_path)
        except Exception as e:  # noqa: BLE001
            a.blocker('PUBLIC_PAPERS_INVALID', 'data/papers/public-papers.json',
                      '公开论文源校验失败: %s' % e)
            public = []
        pseen = {}
        pub_groups = collections.defaultdict(list)
        for raw in public:
            pid = raw.get('id') if isinstance(raw, dict) else None
            if pid in pseen:
                a.blocker('PAPER_DUPLICATE_ID', 'data/papers/public-papers.json',
                          '公开论文源 id 重复: %s' % pid)
            pseen[pid] = True
            try:
                for key in sorted(pp.dedup_keys(raw)):
                    pub_groups[key].append(pid)
            except Exception:  # noqa: BLE001
                pass
            if pid not in seen:
                a.blocker('PUBLIC_PAPERS_UNMERGED', 'js/papers.js',
                          'public-papers.json 中的论文未合并进 js/papers.js: %s' % pid)
            else:
                proj = pp.project_paper(raw)
                for f in proj:
                    cur = next((x for x in papers if x.get('id') == pid), {})
                    if cur.get(f) != proj[f]:
                        a.blocker('PUBLIC_PAPERS_STALE', 'js/papers.js#%s' % pid,
                                  'js/papers.js 的 %s 与公开论文源不一致（请运行 scripts/public_papers.py --sync）: %s'
                                  % (f, pid))
                        break
        for key, ids in sorted(pub_groups.items()):
            ids = sorted(set(ids))
            if len(ids) > 1:
                a.blocker('PAPER_DUPLICATE_IDENTIFIER', 'data/papers/public-papers.json',
                          '公开论文源标识重复 %s: %s' % (key, ', '.join(ids)))

    # 论文分类索引一致性
    want_cats = {}
    for paper in papers:
        if not isinstance(paper, dict):
            continue
        cat = paper.get('category')
        if not isinstance(cat, str) or not cat.strip():
            a.blocker('PAPER_INVALID_CATEGORY', 'js/papers.js#%s' % paper.get('id'),
                      '论文 category 为空: %s' % paper.get('id'))
            continue
        ent = want_cats.setdefault(cat, {'count': 0, 'types': []})
        ent['count'] += 1
        if paper.get('type') not in ent['types']:
            ent['types'].append(paper.get('type'))
    for cat in want_cats:
        want_cats[cat]['types'] = sorted(t for t in want_cats[cat]['types'] if t)
    disk_cats = data['categories'] if isinstance(data['categories'], dict) else {}
    norm_disk = {}
    for cat, ent in disk_cats.items():
        if isinstance(ent, dict):
            norm_disk[cat] = {'count': ent.get('count'), 'types': sorted(ent.get('types') or [])}
        else:
            norm_disk[cat] = ent
    if norm_disk != want_cats:
        a.blocker('PAPER_CATEGORY_INDEX_MISMATCH', 'js/papers.js',
                  'PAPER_CATEGORIES 与 PAPERS 实际分类计数/类型不一致（请运行 scripts/public_papers.py --sync）')

    # 学习资料
    mats = data['materials'] if isinstance(data['materials'], list) else []
    mseen = set()
    mcats = collections.Counter()
    for idx, m in enumerate(mats):
        if not isinstance(m, dict):
            continue
        mid = m.get('id')
        loc = 'js/papers.js#%s' % mid
        if not isinstance(mid, str) or not MATERIAL_ID_RE.match(mid):
            a.blocker('MATERIAL_INVALID_ID', 'js/papers.js[%d]' % idx,
                      '学习资料 id 不符合 lm-NNNNNN 契约: %r' % (mid,))
            continue
        if mid in mseen or mid in seen:
            a.blocker('MATERIAL_DUPLICATE_ID', loc, '学习资料 id 重复或与论文冲突: %s' % mid)
        mseen.add(mid)
        for f in ('name', 'type', 'category', 'subcategory'):
            if not isinstance(m.get(f), str) or not m.get(f).strip():
                a.blocker('MATERIAL_MISSING_METADATA', loc,
                          '学习资料缺少必填字段 %s: %s' % (f, mid), {'field': f})
        if isinstance(m.get('category'), str) and m['category']:
            mcats[m['category']] += 1
    want_learn = {cat: {'count': n, 'files': n} for cat, n in mcats.items()}
    disk_learn = data['learn_categories'] if isinstance(data['learn_categories'], dict) else {}
    norm_learn = {}
    for cat, ent in disk_learn.items():
        if isinstance(ent, dict):
            norm_learn[cat] = {'count': ent.get('count'), 'files': ent.get('files')}
        else:
            norm_learn[cat] = ent
    if norm_learn != want_learn:
        a.blocker('MATERIAL_CATEGORY_INDEX_MISMATCH', 'js/papers.js',
                  'LEARN_CATEGORIES 与 LEARNING_MATERIALS 实际分类计数不一致（请运行 scripts/public_papers.py --sync）')

    a.baseline['papers'] = len(papers)
    a.baseline['materials'] = len(mats)
    a.end('A7 论文标识与 DOI 重复检查', start,
          'papers=%d materials=%d duplicateGroups=%d' % (len(papers), len(mats), len(reported)))
    return data


def _check_links_graph_routes(a, p, posts, nav, lab_slugs):
    # A6 内部链接 / A8 显式引用与反向链接 / A9 图谱节点与边
    start = a.start()
    state = {
        'metas': [{'id': pid, 'series': posts['by_id'][pid].get('series', '')} for pid in posts['order']],
        'all': posts['all'],
        'bodies': posts['bodies'],
    }
    try:
        idx = cl.build_index(p, state)
        expected_artifact = cl.render_index(idx)
        for d in idx.get('diagnostics', []):
            a.blocker('INTERNAL_LINK_INVALID', str(d.get('source')),
                      '内部链接/引用目标无效（%s）: %s' % (d.get('reason'), d.get('raw')))
        # 实验室链接目标有效性
        labs = idx.get('labs') or {}
        by_post = labs.get('byPost') or {}
        lab_set = set(lab_slugs)
        for pid, slugs in sorted(by_post.items()):
            for slug in slugs:
                if slug not in lab_set:
                    a.blocker('INVALID_LAB_REF', 'post:%s' % pid,
                              '文章引用了不存在的实验室 slug: #/lab/%s' % slug,
                              {'post': pid, 'slug': slug})
    except Exception as e:  # noqa: BLE001
        a.blocker('CONTENT_LINKS_BUILD_FAILED', 'data/content-links.json',
                  '重新计算内容引用索引失败: %s' % e)
        idx = None
        expected_artifact = None
    a.end('A6 内部链接与引用目标有效性', start)

    start = a.start()
    disk_raw = None
    disk_path = os.path.join(a.root, 'data', 'content-links.json')
    try:
        with open(disk_path, 'rb') as f:
            disk_raw = f.read()
    except OSError:
        a.blocker('CONTENT_LINKS_MISSING', 'data/content-links.json',
                  '缺少 data/content-links.json（请运行 scripts/build_content.py --sync）')
    disk = _read_json(disk_path)
    if expected_artifact is not None and disk_raw is not None and disk_raw != expected_artifact:
        try:
            disk_obj = json.loads(disk_raw.decode('utf-8'))
        except Exception:  # noqa: BLE001
            disk_obj = {}
        diff_keys = sorted(k for k in set(idx) | set(disk_obj)
                           if idx.get(k) != disk_obj.get(k)) if isinstance(disk_obj, dict) else ['<root>']
        a.blocker('CONTENT_LINKS_STALE', 'data/content-links.json',
                  '内容引用索引与权威源不一致（请运行 scripts/build_content.py --sync）；差异字段: %s'
                  % ', '.join(diff_keys), {'diffKeys': diff_keys})
    if isinstance(disk, dict):
        nodes = disk.get('nodes') or []
        node_by_key = {}
        dup_keys = []
        for n in nodes:
            if not isinstance(n, dict):
                continue
            k = n.get('key')
            if k in node_by_key:
                dup_keys.append(k)
            node_by_key[k] = n
            if k != '%s:%s' % (n.get('type'), n.get('refId')):
                a.blocker('GRAPH_NODE_KEY_INVALID', 'data/content-links.json#%s' % k,
                          '图谱节点 key 与 type:refId 不一致: %s' % k)
        for k in sorted(set(dup_keys)):
            a.blocker('GRAPH_NODE_DUPLICATE', 'data/content-links.json#%s' % k,
                      '图谱节点 key 重复: %s' % k)
        explicit = disk.get('explicit') or []
        want_by_source, want_by_target = {}, {}
        for e in explicit:
            s, t = e.get('source'), e.get('target')
            if s not in node_by_key or t not in node_by_key:
                a.blocker('GRAPH_DANGLING_EDGE', 'data/content-links.json',
                          '显式引用边指向不存在的节点: %s -> %s' % (s, t))
            want_by_source.setdefault(s, set()).add(t)
            want_by_target.setdefault(t, set()).add(s)
        got_source = {k: set(v) for k, v in (disk.get('bySource') or {}).items()}
        got_target = {k: set(v) for k, v in (disk.get('byTarget') or {}).items()}
        if got_source != want_by_source or got_target != want_by_target:
            a.blocker('BACKLINKS_INCONSISTENT', 'data/content-links.json',
                      '显式引用与 bySource/byTarget 反向索引不一致')
        series_edges = disk.get('series') or []
        for e in series_edges:
            if e.get('a') not in node_by_key or e.get('b') not in node_by_key:
                a.blocker('GRAPH_DANGLING_EDGE', 'data/content-links.json',
                          '同系列边指向不存在的节点: %s -- %s' % (e.get('a'), e.get('b')))
        stats = disk.get('stats') or {}
        post_nodes = sorted(n.get('refId') for n in nodes if isinstance(n, dict) and n.get('type') == 'post')
        want_stats = {
            'nodes': len(nodes), 'explicitEdges': len(explicit), 'seriesEdges': len(series_edges),
        }
        by_type = collections.Counter(n.get('type') for n in nodes if isinstance(n, dict))
        mism = []
        for k, v in want_stats.items():
            if stats.get(k) != v:
                mism.append('%s: disk=%r want=%r' % (k, stats.get(k), v))
        if stats.get('byType') != dict(by_type):
            mism.append('byType 不一致')
        if disk.get('postCount') != len(post_nodes):
            mism.append('postCount: disk=%r want=%r' % (disk.get('postCount'), len(post_nodes)))
        if disk.get('postFingerprint') != cl.fnv1a32('\n'.join(post_nodes)):
            mism.append('postFingerprint 不一致')
        if mism:
            a.blocker('GRAPH_STATS_MISMATCH', 'data/content-links.json',
                      '图谱统计与节点/边实际不一致: ' + '; '.join(mism))
        isolated = stats.get('isolated') or 0
        if isolated:
            a.warning('GRAPH_ISOLATED_NODES', 'data/content-links.json',
                      '图谱存在 %d 个孤立节点（无显式引用/同系列边，属内容现状，发布时人工确认新增孤立是否合理）'
                      % isolated)
    a.end('A8/A9 显式引用反向链接·图谱完整性', start)

    # A10 学习路线
    start = a.start()
    post_ids = set(posts['ids'])
    all_series = {}
    for s in (nav.get('core') or []) + (nav.get('extra') or []):
        if isinstance(s, dict):
            slug = s.get('slug')
            name = s.get('name')
            if slug in all_series:
                a.blocker('SERIES_DUPLICATE_ID', 'js/tech-navigation.js', '系列 slug 重复: %s' % slug)
            all_series[slug] = name
    routes = nav.get('routes') or []
    route_slugs = set()
    for r in routes:
        if not isinstance(r, dict):
            continue
        rslug = r.get('slug') or '<no-slug>'
        if rslug in route_slugs:
            a.blocker('ROUTE_DUPLICATE_ID', 'js/tech-navigation.js', '学习路线 slug 重复: %s' % rslug)
        route_slugs.add(rslug)
        loc = 'js/tech-navigation.js#%s' % rslug

        def check_target(pid, where):
            if not isinstance(pid, str) or pid not in post_ids:
                a.blocker('ROUTE_INVALID_TARGET', '%s/%s' % (loc, where),
                          '学习路线引用了不存在的文章 id: %s（%s）' % (pid, where),
                          {'route': rslug, 'where': where, 'target': pid})

        for pid in r.get('introIds') or []:
            check_target(pid, 'introIds')
        for pid in r.get('caseIds') or []:
            check_target(pid, 'caseIds')
        seen_route_ids = collections.Counter()
        for si, stage in enumerate(r.get('stages') or []):
            if not isinstance(stage, dict):
                continue
            stitle = stage.get('title') or ('stage[%d]' % si)
            for pid in stage.get('articleIds') or []:
                check_target(pid, '%s.articleIds' % stitle)
                seen_route_ids[pid] += 1
            for pid in stage.get('caseIds') or []:
                check_target(pid, '%s.caseIds' % stitle)
            for lab in stage.get('labs') or []:
                href = lab.get('href', '') if isinstance(lab, dict) else ''
                m = re.match(r'^#/lab/([a-z0-9][a-z0-9-]*)$', href)
                if not m or m.group(1) not in set(lab_slugs):
                    a.blocker('ROUTE_INVALID_LAB', '%s/%s.labs' % (loc, stitle),
                              '学习路线引用了不存在的实验室: %s' % href)
        for pid, c in sorted(seen_route_ids.items()):
            if c > 1:
                a.warning('ROUTE_DUPLICATE_TARGET', loc,
                          '学习路线 %s 重复引用文章 %s（%d 次）' % (rslug, pid, c))
        for ext in r.get('extensions') or []:
            if not isinstance(ext, dict):
                continue
            href = ext.get('href', '')
            if href.startswith('#/tech/series/'):
                slug = href[len('#/tech/series/'):]
                if slug not in all_series:
                    a.blocker('ROUTE_INVALID_SERIES_LINK', '%s/extensions' % loc,
                              '学习路线扩展链接指向不存在的系列: %s' % href)
            elif href.startswith('#/post/'):
                check_target(href[len('#/post/'):], 'extensions')
    a.end('A10 学习路线引用有效性', start,
          'routes=%d coreSeries=%d extraSeries=%d' % (len(routes), len(nav.get('core') or []), len(nav.get('extra') or [])))
    a.baseline['routes'] = len(routes)


def _check_static_rss_sitemap(a, p, posts):
    root = a.root
    start = a.start()
    post_ids = set(posts['ids'])
    by_id = {pid: posts['by_id'][pid] for pid in posts['order']}
    # --- 静态文章页 ---
    try:
        manifest = csp.read_json(root, csp.MANIFEST)
    except Exception as e:  # noqa: BLE001
        a.blocker('STATIC_POLICY_INVALID', csp.MANIFEST, '无法读取静态化策略清单: %s' % e)
        manifest = {}
    ids, policy_errors = csp.expected_ids(manifest, post_ids)
    for e in policy_errors:
        a.blocker('STATIC_POLICY_INVALID', csp.MANIFEST, e)

    registry = _read_json(os.path.join(root, csp.REGISTRY.replace('/', os.sep)))
    entries = []
    expected_rels = {}
    if not isinstance(registry, dict):
        a.blocker('STATIC_REGISTRY_MISSING', csp.REGISTRY,
                  '缺少静态页注册表（请运行 node gen_post_pages.js --sync）')
    else:
        entries = registry.get('posts') or []
        reg_ids = sorted(str(e.get('id')) for e in entries if isinstance(e, dict))
        for pid in sorted(set(ids) - set(reg_ids)):
            a.blocker('STATIC_PAGE_MISSING', 'posts/%s.html' % pid,
                      '缺少静态页注册项: %s（应生成 posts/%s.html）' % (pid, pid), {'id': pid})
        for pid in sorted(set(reg_ids) - set(ids)):
            a.blocker('STATIC_REGISTRY_EXTRA', 'posts/%s.html' % pid,
                      '注册表包含不该静态化的文章: %s' % pid, {'id': pid})
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            pid = str(entry.get('id'))
            rel = str(entry.get('rel'))
            if rel != 'posts/%s.html' % pid:
                a.blocker('STATIC_PAGE_PATH_INVALID', csp.REGISTRY,
                          '静态页路径不符合 posts/<id>.html 契约: %s' % rel)
                continue
            expected_rels[pid] = rel
            meta = by_id.get(pid)
            if meta is None:
                continue
            want_meta = csp.sha256_text(csp.stable_json(csp.meta_payload(meta)))
            if entry.get('metaSha256') != want_meta:
                a.blocker('STATIC_META_HASH_MISMATCH', rel,
                          '元数据已变更但静态页未重建: %s（请运行 node gen_post_pages.js --sync）' % pid)
            body_rel = 'data/posts/%s.md' % pid
            bp = os.path.join(root, body_rel.replace('/', os.sep))
            if not os.path.isfile(bp):
                continue  # 已由 POST_MISSING_BODY 报告
            try:
                body_norm = csp.read_normalized(root, body_rel)
            except UnicodeDecodeError:
                continue
            if entry.get('sourceSha256') != csp.sha256_text(body_norm):
                a.blocker('STATIC_BODY_HASH_MISMATCH', rel,
                          '正文已变更但静态页未重建: %s（请运行 node gen_post_pages.js --sync）' % pid)
            hp = os.path.join(root, rel.replace('/', os.sep))
            if not os.path.isfile(hp):
                a.blocker('STATIC_PAGE_MISSING', rel, '缺少静态页文件: %s' % rel, {'id': pid})
                continue
            if csp.sha256_file(hp) != entry.get('htmlSha256'):
                a.blocker('STATIC_PAGE_HASH_MISMATCH', rel,
                          '静态页与注册表哈希不一致（手改或写坏）: %s' % rel, {'id': pid})
            # 发布日期一致性：JSON-LD datePublished == js/data.js date
            html = _read_text(hp) or ''
            m = JSONLD_DATE_RE.search(html)
            if m and m.group(1) != str(meta.get('date')):
                a.blocker('STATIC_PAGE_DATE_MISMATCH', rel,
                          '静态页 JSON-LD datePublished=%s 与元数据 date=%s 不一致: %s'
                          % (m.group(1), meta.get('date'), pid))
    # 过期静态入口
    posts_dir = os.path.join(root, csp.POSTS_DIR)
    if os.path.isdir(posts_dir):
        expected_files = set(os.path.basename(rel) for rel in expected_rels.values())
        for name in sorted(os.listdir(posts_dir)):
            if name.endswith('.html') and name not in expected_files:
                a.blocker('STATIC_PAGE_STALE', 'posts/' + name,
                          '存在过期静态入口（文章已删除/重命名或未登记）: posts/%s' % name)
    # SPA 映射
    try:
        slug_map = csp.mapping_of(csp.read_text(root, csp.POST_SLUGS_JS))
    except OSError:
        slug_map = None
        a.blocker('SPA_MAP_MISSING', csp.POST_SLUGS_JS, '缺少 js/post-slugs.js（请运行 node gen_post_pages.js --sync）')
    if slug_map is not None and slug_map != expected_rels:
        only_map = sorted(set(slug_map) - set(expected_rels))
        only_reg = sorted(set(expected_rels) - set(slug_map))
        a.blocker('SPA_MAP_MISMATCH', csp.POST_SLUGS_JS,
                  'js/post-slugs.js 与注册表不一致（多出 %d / 缺少 %d）: 多出=%s 缺少=%s'
                  % (len(only_map), len(only_reg), only_map[:5], only_reg[:5]))

    # --- sitemap ---
    sitemap = _read_text(os.path.join(root, csp.SITEMAP))
    locs = []
    if sitemap is None:
        a.blocker('SITEMAP_MISSING', csp.SITEMAP, '缺少 sitemap.xml')
    else:
        locs = csp.LOC_RE.findall(sitemap)
        if len(locs) != len(set(locs)):
            dup = sorted(set(x for x in locs if locs.count(x) > 1))
            a.blocker('SITEMAP_DUPLICATE', csp.SITEMAP, 'sitemap 存在重复 URL: %s' % dup)
        for loc in locs:
            if '#' in loc:
                a.blocker('SITEMAP_HASH_ROUTE', csp.SITEMAP, 'sitemap 不应包含 Hash 路由: %s' % loc)
        note_rels = []
        note_pages = _read_text(os.path.join(root, csp.NOTE_SLUGS_JS))
        if note_pages is not None:
            note_rels = list(csp.mapping_of(note_pages).values())
        expected_locs = set(csp.SITE + rel for rel in csp.FIXED_URLS)
        for rel in note_rels:
            expected_locs.add(csp.SITE + '/' + rel)
        for rel in expected_rels.values():
            expected_locs.add(csp.SITE + '/' + rel)
        missing = sorted(expected_locs - set(locs))
        extra = sorted(set(locs) - expected_locs)
        if missing:
            a.blocker('SITEMAP_MISMATCH', csp.SITEMAP,
                      'sitemap 缺少 %d 条（期望 %d / 实际 %d）: %s'
                      % (len(missing), len(expected_locs), len(locs), missing[:8]),
                      {'missing': missing[:20], 'extra': extra[:20]})
        if extra:
            a.blocker('SITEMAP_MISMATCH', csp.SITEMAP,
                      'sitemap 多出 %d 条（期望 %d / 实际 %d）: %s'
                      % (len(extra), len(expected_locs), len(locs), extra[:8]),
                      {'missing': missing[:20], 'extra': extra[:20]})
        a.baseline['sitemap'] = len(locs)
        a.baseline['staticPages'] = len(expected_rels)

    # --- RSS ---
    feed_text = _read_text(os.path.join(root, 'feed.xml'))
    if feed_text is None:
        a.blocker('RSS_MISSING', 'feed.xml', '缺少 feed.xml')
    else:
        try:
            root_el = ET.fromstring(feed_text)
            items = root_el.findall('./channel/item')
            got_ids = []
            for it in items:
                guid = (it.findtext('guid') or '').strip()
                m = re.search(r'#/post/([^/?#]+)$', guid)
                pid = m.group(1) if m else None
                got_ids.append(pid)
                if pid not in post_ids:
                    a.blocker('RSS_MISMATCH', 'feed.xml',
                              'RSS item 指向不存在的文章: %s' % guid)
                    continue
                post = by_id.get(pid, {})
                title = (it.findtext('title') or '').strip()
                desc = (it.findtext('description') or '').strip()
                pub = (it.findtext('pubDate') or '').strip()
                if post and title != str(post.get('title', '')).strip():
                    a.blocker('RSS_MISMATCH', 'feed.xml', 'RSS 标题与元数据不一致: %s' % pid)
                if post and desc != str(post.get('excerpt', '')).strip():
                    a.blocker('RSS_MISMATCH', 'feed.xml', 'RSS 摘要与元数据不一致: %s' % pid)
                if post and pub:
                    try:
                        from email.utils import parsedate_to_datetime
                        pd = parsedate_to_datetime(pub).date().isoformat()
                        if pd != post.get('date'):
                            a.blocker('RSS_MISMATCH', 'feed.xml',
                                      'RSS pubDate=%s 与元数据 date=%s 不一致: %s'
                                      % (pd, post.get('date'), pid))
                    except Exception:  # noqa: BLE001
                        a.blocker('RSS_MISMATCH', 'feed.xml', 'RSS pubDate 无法解析: %s (%s)' % (pub, pid))
            want_ids = sorted(post_ids)
            got_sorted = sorted(x for x in got_ids if x)
            if got_sorted != want_ids or len(got_ids) != len(items):
                missing = sorted(set(want_ids) - set(got_sorted))
                extra = sorted(set(got_sorted) - set(want_ids))
                a.blocker('RSS_MISMATCH', 'feed.xml',
                          'RSS 条目集合与正式文章不一致（missing=%s extra=%s total=%d want=%d）'
                          % (missing[:5], extra[:5], len(items), len(want_ids)))
        except ET.ParseError as e:
            a.blocker('RSS_MISMATCH', 'feed.xml', 'RSS XML 解析失败: %s' % e)

    # --- 派生重建比对（data.js / search-index / manifest / feed / content-links） ---
    try:
        p2 = bc.paths(root)
        p2['now'] = None
        state_bc = bc.collect(p2)
        artifacts, _ = bc.build_artifacts_synced(p2, state_bc, state_bc.get('source_info'), mode='check')
        for rel, _old, _new in bc.diff_artifacts(root, artifacts):
            a.blocker('DERIVED_ARTIFACT_STALE', rel,
                      '派生产物与权威源重建结果不一致（请运行 scripts/build_content.py --sync）: %s' % rel)
    except Exception as e:  # noqa: BLE001
        if any(f['code'] in ('POST_MISSING_BODY', 'POST_ORPHAN_BODY', 'CONTENT_DUPLICATE_ID',
                             'POST_INVALID_DATE', 'POST_INVALID_TAGS', 'POST_BAD_ENTRY')
               for f in a.findings):
            pass  # 源数据已有阻断项，重建失败不重复刷屏
        else:
            a.blocker('DERIVED_ARTIFACT_STALE', 'data/search-index.json',
                      '无法用权威源重建派生产物: %s' % e)

    a.end('A11 静态页面·RSS·sitemap·派生一致性', start,
          'staticPages=%d sitemap=%d' % (len(expected_rels), len(locs)))


def _check_fixture_isolation(a):
    start = a.start()
    root = a.root
    files = list(FORMAL_SCAN_FILES)
    for sub in ('posts', 'notes'):
        d = os.path.join(root, sub)
        if os.path.isdir(d):
            for name in sorted(os.listdir(d)):
                if name.endswith('.html'):
                    files.append(sub + '/' + name)
    scanned = 0
    for rel in files:
        text = _read_text(os.path.join(root, rel.replace('/', os.sep)))
        if text is None:
            continue
        scanned += 1
        for marker in SYNTHETIC_MARKERS:
            pos = text.find(marker)
            if pos >= 0:
                line = text.count('\n', 0, pos) + 1
                snippet = text[max(0, pos - 30):pos + 50].replace('\n', ' ')
                a.blocker('FIXTURE_CONTAMINATION', '%s:%d' % (rel, line),
                          '正式产物中发现测试 fixture 标记 %r: %s' % (marker, snippet),
                          {'marker': marker, 'file': rel, 'line': line})
                break
    # 正式目录中不允许存在 synthetic 文件（tests/ 下例外）
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ('.git', 'node_modules', 'tests', 'docs')]
        rel_dir = os.path.relpath(dirpath, root).replace('\\', '/')
        for name in filenames:
            if 'synthetic' in name.lower():
                rel = (name if rel_dir == '.' else rel_dir + '/' + name)
                a.blocker('FIXTURE_FILE_LEAK', rel,
                          '正式目录出现 synthetic 测试夹具文件（应仅位于 tests/fixtures/）: %s' % rel)
    a.baseline['fixtureScanFiles'] = scanned
    a.end('A12 测试 fixture 与正式内容隔离', start, 'scanned=%d files' % scanned)


def _check_resource_sw(a):
    start = a.start()
    try:
        st = rb.compute_status(a.root)
    except Exception as e:  # noqa: BLE001
        a.blocker('RESOURCE_CHECK_FAILED', 'scripts/resource_budget.py', '资源预算检查失败: %s' % e)
        a.end('A13 资源预算与 SW 版本清单', start)
        return
    for f in st.get('findings', []):
        a.add(f['severity'], f['code'], f['location'], f['message'], f.get('detail'))
    a.baseline['swVersion'] = st['sw'].get('cacheVersion')
    a.baseline['firstScreenJsBytes'] = st['budget']['firstScreenJsBytes']
    a.baseline['firstScreenJsBudgetBytes'] = st['budget']['firstScreenJsBudgetBytes']
    a.baseline['firstScreenJsHeadroomBytes'] = st['budget']['headroomBytes']
    a.baseline['swAssetDigest'] = (st['sw'].get('assetDigest') or {}).get('digest')
    a.baseline['attribution'] = st.get('attribution') or []
    a.end('A13 资源预算与 SW 版本清单', start,
          'firstScreenJs=%d/%d headroom=%d' % (
              st['budget']['firstScreenJsBytes'], st['budget']['firstScreenJsBudgetBytes'],
              st['budget']['headroomBytes']))


def _manual_items(a, posts, papers_count):
    a.manual('MANUAL_EXTERNAL_LINKS',
             '外部链接可达性按契约不做 CI 强门禁（避免依赖实时外网稳定性）；发布前人工抽查新增外链。')
    a.manual('MANUAL_TOPIC_DUPLICATION',
             '主题重复/观点重复无法由确定性规则完全判定；Content-R 新增前需人工检索既有标题与摘要（脚本仅查精确重复与标识冲突）。')
    a.manual('MANUAL_BUDGET_REVIEW',
             '首屏 JS 预算 640,000 B，当前剩余 %s B；任何预算调整必须附理由、前后字节证据与独立审查记录，禁止为过预算删功能或降低离线覆盖。'
             % a.baseline.get('firstScreenJsHeadroomBytes'))
    a.manual('MANUAL_RELEASE_EVIDENCE',
             'PR 正文、交付报告与 CI 证据需人工核对一致（自动化只保证本地审计与门禁结果可复现）。')
    # 精确重复标题仅作 warning（人工复核）
    seen = collections.defaultdict(list)
    for pid in posts['order']:
        t = posts['by_id'][pid].get('title')
        if isinstance(t, str) and t.strip():
            seen[t.strip()].append(pid)
    for t, ids in sorted(seen.items()):
        if len(ids) > 1:
            a.warning('POST_DUPLICATE_TITLE', 'js/data.js', '文章标题完全相同: %s -> %s' % (t, ids))


def run_audit(root):
    root = os.path.abspath(root)
    a = Audit(root)
    p = bc.paths(root)
    # 基线内容规模（用于交付报告与稳定 ID 校验）
    ev = _read_json(os.path.join(root, EVAL_SET_REL.replace('/', os.sep)))
    eval_count = None
    if isinstance(ev, dict):
        for k in ('queries', 'cases', 'items'):
            if isinstance(ev.get(k), list):
                eval_count = len(ev[k])
                break
    if eval_count is None and isinstance(ev, list):
        eval_count = len(ev)

    # A1 文章读取
    start = a.start()
    posts = _collect_posts(a, p)
    if posts is None:
        posts = {'raw': [], 'by_id': {}, 'order': [], 'bodies': {}, 'legacy': [],
                 'all': [], 'ids': []}
    a.baseline['posts'] = len(posts['ids'])
    a.baseline['postIdsSha256'] = _ids_digest(posts['ids'])
    a.end('A1 稳定 ID 唯一性·正文↔索引', start, 'posts=%d' % len(posts['ids']))

    nav = _load_navigation(a)
    _check_ids_and_metadata(a, p, posts, nav)
    course_ids, lab_slugs = _check_taxonomy_entities(a, p)
    papers_data = _check_papers(a, p)
    _check_links_graph_routes(a, p, posts, nav, lab_slugs)
    _check_static_rss_sitemap(a, p, posts)
    _check_fixture_isolation(a)
    _check_resource_sw(a)
    _manual_items(a, posts, len(papers_data.get('papers') or []))

    # 图谱节点/边统计写入基线（从磁盘 artifact 读取，与内容审计一致）
    disk_cl = _read_json(os.path.join(root, 'data', 'content-links.json')) or {}
    stats = disk_cl.get('stats') if isinstance(disk_cl, dict) else {}
    a.baseline['graphNodes'] = (stats or {}).get('nodes')
    a.baseline['graphExplicitEdges'] = (stats or {}).get('explicitEdges')
    a.baseline['graphSeriesEdges'] = (stats or {}).get('seriesEdges')
    a.baseline['graphIsolated'] = (stats or {}).get('isolated')
    a.baseline['searchEvalCases'] = eval_count
    a.baseline['paperIdsSha256'] = _ids_digest([x.get('id') for x in (papers_data.get('papers') or [])
                                               if isinstance(x, dict) and x.get('id')])
    a.baseline['postCount'] = len(posts['ids'])
    a.baseline['paperCount'] = len(papers_data.get('papers') or [])
    a.baseline['materialCount'] = len(papers_data.get('materials') or [])
    a.baseline['labSlugs'] = sorted(lab_slugs)
    a.baseline['courseCount'] = len(course_ids)
    # 计算 idsDigest：同时覆盖文章与论文稳定 ID
    a.baseline['idsDigest'] = hashlib.sha256(
        (a.baseline['postIdsSha256'] + ':' + a.baseline['paperIdsSha256']).encode('utf-8')).hexdigest()

    counts = a.counts()
    return {
        'schemaVersion': 1,
        'root': root,
        'summary': {
            'areas': len(a.checks),
            'blockers': counts['blockers'],
            'warnings': counts['warnings'],
            'manualReviews': counts['manualReviews'],
            'status': 'PASS' if counts['blockers'] == 0 else 'FAIL',
        },
        'checks': a.checks,
        'baseline': a.baseline,
        'findings': a.findings,
    }


def print_report(report, verbose=True):
    print('== M4C content audit ==')
    for c in report['checks']:
        line = '  [%-4s] %-52s blockers=%d warnings=%d manual=%d %s' % (
            c['status'], c['area'], c['blockers'], c['warnings'], c['manualReviews'],
            ('(%s)' % c['note']) if c['note'] else '')
        print(line.rstrip())
    print('-- findings --')
    for f in report['findings']:
        if f['severity'] == MANUAL and not verbose:
            continue
        print('[%s] %s %s: %s' % (f['severity'], f['code'], f['location'], f['message']))
    s = report['summary']
    print('SUMMARY: %s (areas=%d blockers=%d warnings=%d manualReviews=%d)' % (
        s['status'], s['areas'], s['blockers'], s['warnings'], s['manualReviews']))
    b = report['baseline']
    print('BASELINE: posts=%s papers=%s graphNodes=%s staticPages=%s sitemap=%s eval=%s sw=%s firstScreenJs=%s/%s headroom=%s' % (
        b.get('posts'), b.get('papers'), b.get('graphNodes'), b.get('staticPages'),
        b.get('sitemap'), b.get('searchEvalCases'), b.get('swVersion'),
        b.get('firstScreenJsBytes'), b.get('firstScreenJsBudgetBytes'),
        b.get('firstScreenJsHeadroomBytes')))


def main(argv=None):
    ap = argparse.ArgumentParser(description='M4C 统一内容审计入口')
    ap.add_argument('--root', default=REPO_DIR, help='仓库根目录（默认当前仓库）')
    ap.add_argument('--json', help='写出完整 JSON 审计报告')
    ap.add_argument('--ci', action='store_true', help='CI 模式：仅 block 级失败返回 1')
    args = ap.parse_args(argv)
    report = run_audit(args.root)
    print_report(report, verbose=not args.ci)
    if args.json:
        out = os.path.abspath(args.json)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(report, f, ensure_ascii=False, indent=2, sort_keys=True)
            f.write('\n')
    return 0 if report['summary']['blockers'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())