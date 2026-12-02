#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""公开论文源校验、去重与 js/papers.js 合并构建器（Content-R1）。

定位与契约：
  - Zotero 本地库仍是个人文献（`paper-<itemID>`）与学习资料（`lm-NNNNNN`）的权威源；
  - `data/papers/public-papers.json` 是仓库内可版本控制的公开文献源，
    使用完全隔离的稳定 ID 命名空间 `pub-<slug>`（不会与 Zotero `paper-<int>` 或 `lm-NNNNNN` 冲突）；
  - 合并时优先保留 Zotero 已有条目，按标准化 arXiv ID、DOI、IEEE 文档号与标题去重；
  - 离线/无 Zotero 环境下执行 `--sync` 会原样保留 `js/papers.js` 中现有的 `paper-*` 论文与
    `LEARNING_MATERIALS`（74 条），仅更新/同步 `pub-*` 公开文献并重算 `PAPER_CATEGORIES`；
  - `scripts/scan_papers.py` 在真实 Zotero 扫描流程末尾调用同一 `merge_papers()`，
    确保未来本地重扫 Zotero 时不会覆盖已发布的 `pub-*` 条目。

用法：
    python scripts/public_papers.py --check
    python scripts/public_papers.py --dry-run
    python scripts/public_papers.py --sync
    python scripts/public_papers.py --export-bib docs/content/robotics-r1/robotics_r1_papers.bib
"""
import argparse
import json
import os
import re
import sys

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_PUBLIC_JSON = os.path.join(BASE_DIR, 'data', 'papers', 'public-papers.json')
DEFAULT_PAPERS_JS = os.path.join(BASE_DIR, 'js', 'papers.js')

PUB_ID_RE = re.compile(r'^pub-[a-z0-9][a-z0-9-]*$')
ZOTERO_ID_RE = re.compile(r'^paper-\d+$')
ARXIV_URL_OR_PREFIX_RE = re.compile(
    r'(?:arxiv\.org/(?:abs|pdf|html)/|arxiv:\s*)(\d{4}\.\d{4,5})(?:v\d+)?\b', re.I
)
ARXIV_BARE_RE = re.compile(r'^(\d{4}\.\d{4,5})(?:v\d+)?$', re.I)
IEEE_DOC_RE = re.compile(r'ieeexplore\.ieee\.org/document/(\d+)', re.I)

PAPER_EXPORT_FIELDS = (
    'id', 'title', 'authors', 'type', 'date',
    'venue', 'abstract', 'url', 'category', 'collections',
)
REQUIRED_PUBLIC_FIELDS = (
    'id', 'title', 'authors', 'type', 'date',
    'url', 'category', 'collections', 'retrievedAt',
)
ALLOWED_TYPES = {'preprint', 'conferencePaper', 'journalArticle', 'bookSection'}


class PublicPapersError(Exception):
    """公开文献源校验或合并错误。"""


def normalize_arxiv_id(raw, allow_bare=False):
    if not raw or not isinstance(raw, str):
        return ''
    s = raw.strip()
    m = ARXIV_URL_OR_PREFIX_RE.search(s)
    if m:
        return m.group(1)
    if allow_bare:
        m = ARXIV_BARE_RE.match(s)
        if m:
            return m.group(1)
    return ''


def normalize_doi(raw):
    if not raw or not isinstance(raw, str):
        return ''
    s = raw.strip().lower()
    s = re.sub(r'^https?://(?:dx\.)?doi\.org/', '', s)
    return s


def normalize_title(raw):
    if not raw or not isinstance(raw, str):
        return ''
    return re.sub(r'[^a-z0-9\u4e00-\u9fff]+', '', raw.lower())


def dedup_keys(paper):
    """返回用于跨源去重的标准化键集合（arXiv / DOI / IEEE doc / title）。"""
    keys = set()
    ax = (normalize_arxiv_id(paper.get('arxivId') or '', allow_bare=True)
          or normalize_arxiv_id(paper.get('url') or '', allow_bare=False))
    if ax:
        keys.add('arxiv:' + ax)
    doi = normalize_doi(paper.get('doi') or '')
    if doi:
        keys.add('doi:' + doi)
    url = str(paper.get('url') or '')
    if 'doi.org/' in url.lower():
        keys.add('doi:' + normalize_doi(url))
    ieee = IEEE_DOC_RE.search(url)
    if ieee:
        keys.add('ieee:' + ieee.group(1))
    nt = normalize_title(paper.get('title') or '')
    if nt:
        keys.add('title:' + nt)
    return keys


def project_paper(raw):
    """投影为与 scan_papers.py 一致的 10 字段公开记录。"""
    return {
        'id': raw['id'],
        'title': raw['title'],
        'authors': raw['authors'],
        'type': raw['type'],
        'date': raw.get('date') or '',
        'venue': raw.get('venue') or '',
        'abstract': (raw.get('abstract') or '')[:500],
        'url': raw.get('url') or '',
        'category': raw['category'],
        'collections': list(raw.get('collections') or []),
    }


def load_public_papers(path=DEFAULT_PUBLIC_JSON):
    if not os.path.isfile(path):
        raise PublicPapersError('找不到公开文献源：%s' % path)
    try:
        with open(path, 'r', encoding='utf-8') as fh:
            data = json.load(fh)
    except (OSError, ValueError) as e:
        raise PublicPapersError('公开文献源 JSON 解析失败：%s (%s)' % (path, e))
    if not isinstance(data, list) or not data:
        raise PublicPapersError('公开文献源必须是非空数组：%s' % path)

    seen_ids = set()
    seen_dedup = {}
    out = []
    for idx, entry in enumerate(data):
        if not isinstance(entry, dict):
            raise PublicPapersError('entries[%d] 必须是对象' % idx)
        for field in REQUIRED_PUBLIC_FIELDS:
            val = entry.get(field)
            if not val:
                raise PublicPapersError('entries[%d] 缺少必填字段 %s' % (idx, field))
        pid = entry['id']
        if not isinstance(pid, str) or not PUB_ID_RE.match(pid):
            raise PublicPapersError('entries[%d].id 非法（必须匹配 ^pub-[a-z0-9][a-z0-9-]*$）：%r' % (idx, pid))
        if pid in seen_ids:
            raise PublicPapersError('公开文献源存在重复 ID：%s' % pid)
        seen_ids.add(pid)
        if entry['type'] not in ALLOWED_TYPES:
            raise PublicPapersError('%s 的 type 非法：%r' % (pid, entry['type']))
        if not isinstance(entry['collections'], list) or not all(isinstance(c, str) and c for c in entry['collections']):
            raise PublicPapersError('%s 的 collections 必须是非空字符串数组' % pid)
        for k in dedup_keys(entry):
            if k in seen_dedup:
                raise PublicPapersError('公开文献源内部存在重复文献（%s 与 %s 同键 %s）' % (seen_dedup[k], pid, k))
            seen_dedup[k] = pid
        out.append(entry)
    return out


def merge_papers(zotero_papers, public_papers, published_ids=None, allow_remove_published=False):
    """合并 Zotero 论文与公开文献源；已发布 ID 不可被跨源覆盖或静默删除，按 arXiv/DOI/IEEE/title 去重。"""
    if not zotero_papers:
        raise PublicPapersError('Zotero 论文列表为空，禁止仅凭公开文献源继续合并')
    pub_set = set(published_ids or [])
    if pub_set and not allow_remove_published:
        zot_ids = {p['id'] for p in zotero_papers}
        pub_ids = {p['id'] for p in public_papers}
        missing_zot = sorted(pid for pid in pub_set if ZOTERO_ID_RE.match(pid) and pid not in zot_ids)
        missing_pub = sorted(pid for pid in pub_set if PUB_ID_RE.match(pid) and pid not in pub_ids)
        if missing_zot:
            raise PublicPapersError(
                '以下已发布 Zotero paper-* 文献在新扫描结果中缺失（禁止静默删除）：%s'
                % ', '.join(missing_zot)
            )
        if missing_pub:
            raise PublicPapersError(
                '以下已发布 pub-* 文献在公开文献源中缺失（禁止静默删除）：%s'
                % ', '.join(missing_pub)
            )
    key_owner = {}
    used_ids = set()

    def _check_and_register(paper, strict_published_conflict=False):
        pid = paper['id']
        if pid in used_ids:
            raise PublicPapersError('文献 ID 冲突：%s' % pid)
        dkeys = dedup_keys(paper)
        for k in sorted(dkeys):
            if k in key_owner:
                other_id = key_owner[k]
                if strict_published_conflict and pid in pub_set and other_id in pub_set:
                    raise PublicPapersError(
                        '两个已发布文献发生跨源冲突：%s 与 %s（同键 %s）' % (other_id, pid, k)
                    )
                return False, k
        used_ids.add(pid)
        for k in dkeys:
            key_owner[k] = pid
        return True, ''

    # 1. 先锁定所有已发布的 Zotero 条目（例如 paper-74 OpenVLA）
    kept_zotero_ids = set()
    for p in zotero_papers:
        if p['id'] in pub_set:
            ok, _ = _check_and_register(p, strict_published_conflict=True)
            if ok:
                kept_zotero_ids.add(p['id'])

    # 2. 再锁定所有已发布的 pub-* 条目（例如 pub-rt1-2022），若与已发布 Zotero 冲突则安全拒绝
    kept_pub_ids = set()
    skipped = []
    for pub in public_papers:
        if pub['id'] in pub_set:
            ok, reason = _check_and_register(pub, strict_published_conflict=True)
            if ok:
                kept_pub_ids.add(pub['id'])
            else:
                skipped.append({'id': pub['id'], 'reason': reason})

    # 3. 接纳未发布过的新 Zotero 条目；若与已锁定 pub-* 重复则跳过，保留原 pub-* ID
    for p in zotero_papers:
        if p['id'] in pub_set:
            continue
        ok, reason = _check_and_register(p, strict_published_conflict=False)
        if ok:
            kept_zotero_ids.add(p['id'])
        else:
            skipped.append({'id': p['id'], 'reason': reason})

    # 4. 接纳未发布过的新 pub-* 条目；若与已保留 Zotero 重复则跳过
    for pub in public_papers:
        if pub['id'] in pub_set:
            continue
        ok, reason = _check_and_register(pub, strict_published_conflict=False)
        if ok:
            kept_pub_ids.add(pub['id'])
        else:
            skipped.append({'id': pub['id'], 'reason': reason})

    added = [pub['id'] for pub in public_papers if pub['id'] in kept_pub_ids]
    merged = (
        [project_paper(p) for p in zotero_papers if p['id'] in kept_zotero_ids]
        + [project_paper(pub) for pub in public_papers if pub['id'] in kept_pub_ids]
    )
    if pub_set and not allow_remove_published:
        merged_ids = {p['id'] for p in merged}
        dropped_pub = sorted(pid for pid in pub_set if PUB_ID_RE.match(pid) and pid not in merged_ids)
        dropped_zot = sorted(pid for pid in pub_set if ZOTERO_ID_RE.match(pid) and pid not in merged_ids)
        if dropped_pub or dropped_zot:
            raise PublicPapersError(
                '以下已发布文献未出现在最终合并结果中（禁止静默删除）：%s'
                % ', '.join(dropped_zot + dropped_pub)
            )
    return merged, added, skipped


def compute_paper_categories(papers):
    cats = {}
    for p in papers:
        cat = p['category']
        if cat not in cats:
            cats[cat] = {'count': 0, 'types': set()}
        cats[cat]['count'] += 1
        cats[cat]['types'].add(p['type'])
    return {
        k: {'count': v['count'], 'types': sorted(list(v['types']))}
        for k, v in cats.items()
    }


def _extract_js_json(text, var_name):
    key = 'const %s = ' % var_name
    if key not in text:
        raise PublicPapersError('js/papers.js 缺少 %s' % var_name)
    start = text.index(key) + len(key)
    opener = text[start]
    if opener not in '[{':
        raise PublicPapersError('%s 不是 JSON 字面量' % var_name)
    closer = ']' if opener == '[' else '}'
    depth = 0
    in_str = False
    esc = False
    for idx in range(start, len(text)):
        ch = text[idx]
        if in_str:
            if esc:
                esc = False
            elif ch == '\\':
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == opener:
            depth += 1
        elif ch == closer:
            depth -= 1
            if depth == 0:
                return json.loads(text[start:idx + 1])
    raise PublicPapersError('%s JSON 结构不完整' % var_name)


def load_existing_paper_ids(path=DEFAULT_PAPERS_JS):
    if not os.path.isfile(path):
        return set()
    with open(path, 'r', encoding='utf-8') as fh:
        text = fh.read()
    papers = _extract_js_json(text, 'PAPERS')
    return {str(p.get('id') or '') for p in papers if p.get('id')}


def load_existing_papers_js(path=DEFAULT_PAPERS_JS):
    if not os.path.isfile(path):
        raise PublicPapersError('找不到 js/papers.js：%s' % path)
    with open(path, 'r', encoding='utf-8') as fh:
        text = fh.read()
    papers = _extract_js_json(text, 'PAPERS')
    materials = _extract_js_json(text, 'LEARNING_MATERIALS')
    learn_categories = _extract_js_json(text, 'LEARN_CATEGORIES')
    zotero_papers = [p for p in papers if ZOTERO_ID_RE.match(str(p.get('id') or ''))]
    if not zotero_papers:
        raise PublicPapersError('js/papers.js 中未保留任何 Zotero paper-* 基线条目，拒绝覆盖')
    return text, zotero_papers, materials, learn_categories


def render_papers_js(papers, learning_materials, learn_categories):
    paper_categories = compute_paper_categories(papers)
    return (
        '/**\n'
        ' * Papers & Learning Materials Data\n'
        ' * Auto-generated by scripts/scan_papers.py + scripts/public_papers.py\n'
        ' * （Zotero 个人文献与学习资料不入仓库，公开增补源为 data/papers/public-papers.json）\n'
        f' * Papers: {len(papers)} | Learning materials: {len(learning_materials)} files\n'
        ' */\n\n'
        f'const PAPERS = {json.dumps(papers, ensure_ascii=False, indent=2)};\n\n'
        f'const PAPER_CATEGORIES = {json.dumps(paper_categories, ensure_ascii=False, indent=2)};\n\n'
        f'const LEARNING_MATERIALS = {json.dumps(learning_materials, ensure_ascii=False, indent=2)};\n\n'
        f'const LEARN_CATEGORIES = {json.dumps(learn_categories, ensure_ascii=False, indent=2)};\n'
    )


def _bib_escape(text):
    return str(text or '').replace('{', '\\{').replace('}', '\\}')


def render_bibtex(public_papers):
    lines = [
        '% Robotics, VLA, SLAM & Embodied AI Public Literature (Content-R1)',
        '% Generated from data/papers/public-papers.json',
        '',
    ]
    for p in public_papers:
        entry_type = 'article' if p['type'] == 'journalArticle' else (
            'inproceedings' if p['type'] == 'conferencePaper' else 'misc'
        )
        citekey = p['id'].replace('-', '_')
        year = str(p.get('date') or '')[:4]
        lines.append(f'@{entry_type}{{{citekey},')
        lines.append(f'  title = {{{_bib_escape(p["title"])}}},')
        lines.append(f'  author = {{{_bib_escape(p["authors"])}}},')
        if year:
            lines.append(f'  year = {{{year}}},')
        if p.get('venue'):
            venue_key = 'journal' if entry_type == 'article' else 'booktitle'
            lines.append(f'  {venue_key} = {{{_bib_escape(p["venue"])}}},')
        if p.get('arxivId'):
            lines.append(f'  eprint = {{{p["arxivId"]}}},')
            lines.append('  archivePrefix = {arXiv},')
        if p.get('doi'):
            lines.append(f'  doi = {{{p["doi"]}}},')
        if p.get('url'):
            lines.append(f'  url = {{{p["url"]}}},')
        lines.append(f'  note = {{ID: {p["id"]}; retrievedAt: {p["retrievedAt"]}}}')
        lines.append('}')
        lines.append('')
    return '\n'.join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description='公开文献源校验、合并与 BibTeX 导出')
    ap.add_argument('--public-json', default=DEFAULT_PUBLIC_JSON, help='公开文献源 JSON 路径')
    ap.add_argument('--papers-js', default=DEFAULT_PAPERS_JS, help='目标 js/papers.js 路径')
    ap.add_argument('--check', action='store_true', help='校验公开文献源及 js/papers.js 一致性（默认）')
    ap.add_argument('--dry-run', action='store_true', help='预演合并结果，不写入')
    ap.add_argument('--sync', action='store_true', help='将公开文献源合并写入 js/papers.js')
    ap.add_argument('--export-bib', help='导出可导入 Zotero 的 BibTeX 文件路径')
    ap.add_argument('--allow-remove-published', action='store_true',
                    help='允许删除或迁移已发布的 pub-*/paper-* 条目（默认拒绝）')
    args = ap.parse_args(argv)

    modes = [m for m, on in (('check', args.check), ('dry-run', args.dry_run), ('sync', args.sync)) if on]
    if len(modes) > 1:
        ap.error('--check / --dry-run / --sync 只能选一个')
    mode = modes[0] if modes else 'check'

    try:
        public_papers = load_public_papers(args.public_json)
        if args.export_bib:
            bib_dir = os.path.dirname(os.path.abspath(args.export_bib))
            if bib_dir:
                os.makedirs(bib_dir, exist_ok=True)
            with open(args.export_bib, 'w', encoding='utf-8', newline='\n') as fh:
                fh.write(render_bibtex(public_papers))
            print(f'Exported BibTeX ({len(public_papers)} entries) -> {args.export_bib}')
            if not modes:
                return 0

        current_text, zotero_papers, materials, learn_categories = load_existing_papers_js(args.papers_js)
        published_ids = load_existing_paper_ids(args.papers_js)
        merged, added, skipped = merge_papers(
            zotero_papers, public_papers,
            published_ids=published_ids,
            allow_remove_published=args.allow_remove_published,
        )
        rendered = render_papers_js(merged, materials, learn_categories)
    except PublicPapersError as e:
        print('[FAIL] ' + str(e), file=sys.stderr)
        return 1

    same = (current_text.replace('\r\n', '\n') == rendered.replace('\r\n', '\n'))
    summary = (f'Zotero {len(zotero_papers)} 篇 + 公开增补 {len(added)} 篇'
               f'（去重跳过 {len(skipped)} 篇）= 共 {len(merged)} 篇论文，{len(materials)} 份学习资料')

    if mode == 'check':
        if not same:
            print('[FAIL] js/papers.js 与公开文献源合并结果不一致（请运行 python scripts/public_papers.py --sync）', file=sys.stderr)
            print('  ' + summary, file=sys.stderr)
            return 1
        print('校验对象: ' + summary)
        print('OK: 公开文献源校验、去重与 js/papers.js 一致')
        return 0

    if mode == 'dry-run':
        print('预演: ' + summary)
        print('  文件变化: ' + ('无变化' if same else '待更新'))
        return 0

    tmp = args.papers_js + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(rendered)
    os.replace(tmp, args.papers_js)
    print('同步完成: ' + summary)
    return 0


if __name__ == '__main__':
    sys.exit(main())
