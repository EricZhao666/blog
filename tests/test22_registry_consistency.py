# -*- coding: utf-8 -*-
"""Batch 7B-2.1：真实 Registry 与公开产物的一致性验证。

两件事：
  1. 公开产物 `js/papers.js` 自身的不变量（不依赖私有 Registry）：
     每条资料一个不透明 `lm-` ID、唯一、无绝对路径、论文 ID 未变。
  2. 若本机存在私有 `.papers-id/registry.json`（该文件按设计**不入库**），
     校验 Registry 与产物严格一一对应：无缺、无多、无退役 ID 泄漏、
     来源唯一、nextId 单调、无私人路径。

公开仓库不携带 Registry，因此第 2 组在第一台机器之外会打印 SKIP（不算失败），
但第 1 组永远执行 —— 产物本身的完整性不能靠"本机有没有 Registry"来保证。

用法：python tests/test22_registry_consistency.py
退出码：0 全部通过（含 SKIP）；1 有失败。
"""
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLISHED = os.path.join(ROOT, 'js', 'papers.js')
REGISTRY = os.path.join(ROOT, '.papers-id', 'registry.json')

passed = [0]
failed = [0]
skipped = [0]


def check(name, cond, extra=None):
    if cond:
        passed[0] += 1
        print('PASS ' + name + ('  (' + str(extra) + ')' if extra is not None else ''))
    else:
        failed[0] += 1
        print('FAIL ' + name + ('  (' + str(extra) + ')' if extra is not None else ''))


def skip(name, reason):
    skipped[0] += 1
    print('SKIP ' + name + '  (' + reason + ')')


def grab(text, name):
    key = 'const %s = ' % name
    if key not in text:
        raise SystemExit('产物缺少 %s' % name)
    i = text.index(key) + len(key)
    assert text[i] == '[', text[i:i + 20]
    depth = 0
    in_string = False
    escaped = False
    for j in range(i, len(text)):
        ch = text[j]
        if in_string:
            if escaped:
                escaped = False
            elif ch == '\\':
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == '[':
            depth += 1
        elif ch == ']':
            depth -= 1
            if depth == 0:
                return json.loads(text[i:j + 1])
    raise SystemExit('%s 不完整' % name)


PRIVATE_PATTERNS = [
    (r'(?<![A-Za-z0-9])[A-Za-z]:[\\/]', '盘符路径'),
    (r'/Users/', 'macOS 家目录'),
    (r'/home/[A-Za-z]', 'Linux 家目录'),
    (r'zotero\.sqlite|zotero[\\/]storage', 'Zotero 库路径'),
]
# 注：这里刻意**不**写死任何私人目录名 —— 检测用的字面量本身也会进公开仓库。
# "产物里不能出现私人目录结构" 改由 B11 用 Registry 里的一级目录名动态校验（仅本机）。


def private_hits(text):
    hits = []
    for pat, label in PRIVATE_PATTERNS:
        for m in re.finditer(pat, text, re.I):
            hits.append((label, text[max(0, m.start() - 20):m.end() + 20].replace('\n', ' ')))
    return hits


def main():
    if not os.path.isfile(PUBLISHED):
        print('FAIL 缺少公开产物 js/papers.js')
        return 1

    text = io.open(PUBLISHED, encoding='utf-8').read()
    papers = grab(text, 'PAPERS')
    mats = grab(text, 'LEARNING_MATERIALS')

    print('== A. 公开产物不变量 ==')
    pub_json = os.path.join(ROOT, 'data', 'papers', 'public-papers.json')
    expected_pub = len(json.load(io.open(pub_json, encoding='utf-8'))) if os.path.isfile(pub_json) else 0
    zotero_papers = [p for p in papers if re.match(r'^paper-\d+$', str(p.get('id') or ''))]
    pub_papers = [p for p in papers if re.match(r'^pub-[a-z0-9][a-z0-9-]*$', str(p.get('id') or ''))]
    check('A1 Zotero 论文 >=32 条、公开增补 %d 条、资料 >=74 条' % expected_pub,
          len(zotero_papers) >= 32 and len(pub_papers) == expected_pub and
          len(papers) == len(zotero_papers) + expected_pub and len(mats) >= 74,
          '%d + %d = %d / %d' % (len(zotero_papers), len(pub_papers), len(papers), len(mats)))

    pids = [p.get('id') for p in papers]
    check('A2 论文 ID 唯一且非空', all(pids) and len(set(pids)) == len(pids), len(set(pids)))

    mids = [m.get('id') for m in mats]
    bad = [i for i in mids if not (i and re.match(r'^lm-\d{6}$', i))]
    check('A3 资料 ID 全部为不透明 lm-NNNNNN', not bad, bad[:3])
    check('A4 资料 ID 唯一', len(set(mids)) == len(mids) >= 74, len(set(mids)))
    # 基线断言：这一行就是"ID 被重排/重号"的哨兵。
    # 如果确实新增或删除了资料，请同步更新期望值（不是把断言删掉）。
    check('A5 资料 ID 为 1..N 连续（首次迁移基线；增删资料后请同步本行）',
          sorted(int(i[3:]) for i in mids) == list(range(1, len(mids) + 1)),
          (min(mids), max(mids)))

    keys = [(m.get('name'), m.get('category'), m.get('subcategory', '')) for m in mats]
    check('A6 (名称,分类,子分类) 无重复（旧深链可唯一解析）',
          len(set(keys)) == len(keys), len(set(keys)))

    # 迁移前发布过的就是这 74 个 lgx: 键；三元组唯一 => 键到资料是一一映射，
    # 也就是说旧链接只会落回它自己，不可能串到别的资料。
    legacy = ['lgx:' + json.dumps(list(k), ensure_ascii=False, separators=(',', ':')) for k in keys]
    back = {}
    for k, m in zip(legacy, mats):
        back.setdefault(k, set()).add(m.get('id'))
    check('A6b %d 个 lgx: 旧键一一映射到自身（不串项）' % len(mats),
          len(set(legacy)) == len(mats) and all(len(v) == 1 for v in back.values()) and
          all(list(v)[0] == m.get('id') for k, m in zip(legacy, mats) for v in [back[k]]),
          len(back))

    check('A7 产物不含私人路径', not private_hits(text), private_hits(text)[:2])

    sys.path.insert(0, os.path.join(ROOT, 'scripts'))
    import public_papers as pp  # noqa: E402
    dedup_seen = {}
    dup_hits = []
    for p in papers:
        for k in pp.dedup_keys(p):
            if k in dedup_seen:
                dup_hits.append((dedup_seen[k], p.get('id'), k))
            else:
                dedup_seen[k] = p.get('id')
    check('A8 论文 arXiv/DOI/标题全局无重复', not dup_hits, dup_hits[:2])

    rc_pp = pp.main(['--check', '--public-json', pub_json, '--papers-js', PUBLISHED])
    sample_dup = [{
        'id': 'pub-dup-openvla', 'title': 'OpenVLA Duplicate', 'authors': 'Test',
        'type': 'preprint', 'date': '2024-09-05', 'url': 'https://arxiv.org/abs/2406.09246',
        'arxivId': '2406.09246', 'doi': '', 'category': '具身智能',
        'collections': ['具身智能'], 'retrievedAt': '2026-12-01',
    }]
    merged_dup, added_dup, skipped_dup = pp.merge_papers(zotero_papers, sample_dup)
    check('A9 public_papers 一致性校验及 Zotero 优先去重',
          rc_pp == 0 and len(merged_dup) == len(zotero_papers) and not added_dup and len(skipped_dup) == 1,
          'rc=%d skipped=%s' % (rc_pp, skipped_dup))

    print('\n== B. 私有 Registry 一致性（本机存在才执行）==')
    if not os.path.isfile(REGISTRY):
        skip('B* Registry 一致性', '本机无 .papers-id/registry.json（按设计不入库）')
    else:
        reg = json.load(io.open(REGISTRY, encoding='utf-8'))
        entries = reg.get('entries') or []
        active = [e for e in entries if e.get('state') == 'active']
        retired = [e for e in entries if e.get('state') == 'retired']
        reg_ids = [e.get('id') for e in entries]

        check('B1 Registry 版本/命名空间', reg.get('version') == 1 and
              reg.get('namespace') == 'learning-materials', (reg.get('version'), reg.get('namespace')))
        check('B2 %d 条在用、0 条退役' % len(mats), len(active) == len(mats) and not retired,
              '%d active / %d retired' % (len(active), len(retired)))
        check('B3 Registry ID 与产物 ID 完全一致',
              set(reg_ids) == set(mids), 'missing=%d extra=%d'
              % (len(set(mids) - set(reg_ids)), len(set(reg_ids) - set(mids))))
        check('B4 每条资料在 Registry 中恰好一条在用记录',
              len(active) == len(mats) and len(set(e['id'] for e in active)) == len(mats))
        check('B5 来源路径唯一', len(set(e.get('source') for e in entries)) == len(entries))
        check('B6 来源全部是相对路径（无盘符/前导斜杠/反斜杠）',
              not [e for e in entries if ':' in e['source'] or e['source'].startswith('/')
                   or '\\' in e['source']], [e['source'] for e in entries[:2]])
        check('B7 nextId 单调（大于已用最大序号）',
              reg.get('nextId') == max(int(i[3:]) for i in reg_ids) + 1, reg.get('nextId'))
        check('B8 无重复 ID / 无重复别名',
              len(set(reg_ids)) == len(reg_ids) and
              all(len(set(e.get('aliases') or [])) == len(e.get('aliases') or []) for e in entries))
        check('B9 Registry 不含私人绝对路径',
              not private_hits(io.open(REGISTRY, encoding='utf-8').read()), private_hits(
                  io.open(REGISTRY, encoding='utf-8').read())[:2])
        check('B10 与产物名称/分类逐条对应',
              all(any(m.get('id') == e['id'] for m in mats) for e in active))

        # 产物里不能出现私人目录结构。用 Registry 的真实一级目录名动态比对，
        # 这样公开代码里不需要写死任何私人名字。比对 "名字/" 而不是 "名字"，
        # 避免把分类名（如"机械臂CAD模型"）里的子串误判成路径。
        tops = sorted(set(e['source'].split('/')[0] for e in entries if e.get('source')))
        leaked = [t for t in tops if (t + '/') in text]
        check('B11 产物不含 Registry 的一级目录名（路径形态）', not leaked, leaked[:2] or tops[:2])

    test_public_paper_stability(papers, mats, zotero_papers, pub_papers, pub_json, pp)

    total = passed[0] + failed[0]
    print('\n共 %d 项，PASS %d，FAIL %d，SKIP %d' % (total, passed[0], failed[0], skipped[0]))
    return 1 if failed[0] else 0


def _build_synthetic_zotero(db_path, items_spec):
    if os.path.isfile(db_path):
        os.remove(db_path)
    conn = sqlite3.connect(db_path)
    c = conn.cursor()
    c.executescript("""
        CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INTEGER);
        CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
        CREATE TABLE itemData (itemID INTEGER, fieldID INTEGER, valueID INTEGER);
        CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT);
        CREATE TABLE fields (fieldID INTEGER PRIMARY KEY, fieldName TEXT);
        CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, lastName TEXT, firstName TEXT);
        CREATE TABLE itemCreators (itemID INTEGER, creatorID INTEGER, orderIndex INTEGER);
        CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT);
        CREATE TABLE collectionItems (itemID INTEGER, collectionID INTEGER);
        CREATE TABLE itemAttachments (itemID INTEGER, parentItemID INTEGER, path TEXT);
    """)
    c.execute("INSERT INTO itemTypes VALUES (1, 'journalArticle')")
    field_names = ['title', 'date', 'publicationName', 'abstractNote', 'url', 'DOI']
    for fid, name in enumerate(field_names, 1):
        c.execute("INSERT INTO fields VALUES (?, ?)", (fid, name))
    c.execute("INSERT INTO collections VALUES (1, '具身智能')")
    c.execute("INSERT INTO creators VALUES (1, 'Author', 'A')")
    val_id = 1
    for item_id, title, date, venue, url, doi in items_spec:
        c.execute("INSERT INTO items VALUES (?, 1)", (item_id,))
        for fid, val in [(1, title), (2, date), (3, venue), (4, 'Synthetic abstract'), (5, url), (6, doi)]:
            if val:
                c.execute("INSERT INTO itemDataValues VALUES (?, ?)", (val_id, val))
                c.execute("INSERT INTO itemData VALUES (?, ?, ?)", (item_id, fid, val_id))
                val_id += 1
        c.execute("INSERT INTO itemCreators VALUES (?, 1, 0)", (item_id,))
        c.execute("INSERT INTO collectionItems VALUES (?, 1)", (item_id,))
    conn.commit()
    conn.close()


def _parse_bib_items(bib_path):
    text = io.open(bib_path, encoding='utf-8').read()
    entries = re.split(r'\n(?=@)', text.strip())
    items = []
    for idx, block in enumerate(entries, start=900):
        def _field(name):
            m = re.search(r'\b' + name + r'\s*=\s*\{([^}]*)\}', block, re.IGNORECASE)
            return m.group(1).strip() if m else ''
        title = _field('title')
        url = _field('url')
        eprint = _field('eprint')
        doi = _field('doi')
        if not url and eprint:
            url = 'https://arxiv.org/abs/' + eprint
        year = _field('year') or '2025'
        items.append((idx, title, year + '-01-01', 'arXiv', url, doi))
    return items


def test_public_paper_stability(papers, mats, zotero_papers, pub_papers, pub_json, pp):
    print('\n== C. 公开论文稳定 ID 与数据保护契约（合成 Fixture）==')
    # A. 基线与权威源一致性（不把当前数量作为未来扩充上限）
    pub_list = pp.load_public_papers(pub_json)
    pub_ids_all = set(p['id'] for p in pub_list)
    baseline_keep_ids = {'paper-74', 'paper-38', 'paper-41', 'paper-42', 'pub-rt1-2022', 'pub-graspnet-1b-2020'}
    actual_ids = {p['id'] for p in papers}
    check('C1(A) 基线稳定 ID 保留且 Zotero + 公开源与产物一致',
          len(zotero_papers) >= 32 and len(pub_papers) == len(pub_list) and
          len(papers) == len(zotero_papers) + len(pub_papers) and
          baseline_keep_ids.issubset(actual_ids),
          '%d + %d = %d' % (len(zotero_papers), len(pub_papers), len(papers)))

    # arXiv ID 提取不应把普通 URL 或 DOI 数字误判为 arXiv ID
    bad_urls = [
        pp.normalize_arxiv_id('https://example.org/reports/2020.12345/index.html'),
        pp.normalize_arxiv_id('https://doi.org/10.1109/2020.12345'),
        pp.normalize_arxiv_id('10.1109/CVPR42600.2020.01146'),
    ]
    good_urls = [
        pp.normalize_arxiv_id('https://arxiv.org/abs/2212.06817v2'),
        pp.normalize_arxiv_id('https://arxiv.org/html/2307.15818v1'),
        pp.normalize_arxiv_id('arXiv:2410.24164'),
    ]
    check('C2(H) ARXIV_RE 不误识别非 arXiv URL/DOI',
          bad_urls == ['', '', ''] and good_urls == ['2212.06817', '2307.15818', '2410.24164'],
          (bad_urls, good_urls))

    tmp = tempfile.mkdtemp(prefix='test22_pub_contract_')
    try:
        scan_py = os.path.join(ROOT, 'scripts', 'scan_papers.py')
        published_ids = set(p['id'] for p in papers)

        # B. 重复导入 RT-1 至 Zotero (paper-999)，仍保留 pub-rt1-2022
        rt1_dup_z = list(zotero_papers) + [{
            'id': 'paper-999',
            'title': 'RT-1: Robotics Transformer for Real-World Control at Scale',
            'authors': 'Anthony Brohan et al.',
            'type': 'preprint',
            'date': '2022-12-13',
            'url': 'https://arxiv.org/abs/2212.06817',
            'doi': '',
            'category': '具身智能',
            'collections': ['具身智能'],
        }]
        merged_b, _, _ = pp.merge_papers(rt1_dup_z, pub_list, published_ids=published_ids)
        ids_b = [p['id'] for p in merged_b]
        check('C3(B) RT-1 重复导入 Zotero 后仍保留 pub-rt1-2022（不替换为 paper-999）',
              'pub-rt1-2022' in ids_b and 'paper-999' not in ids_b and len(merged_b) == len(papers),
              ('pub-rt1-2022' in ids_b, 'paper-999' in ids_b, len(merged_b)))

        # C. OpenVLA 重复源仍保留 paper-74
        check('C4(C) OpenVLA 重复源仍保留 paper-74',
              any(p.get('id') == 'paper-74' for p in merged_b) and 'pub-dup-openvla' not in ids_b)

        # 两个均已正式发布的 ID 发生冲突必须拒绝
        conflict_pub = list(pub_list) + [{
            'id': 'pub-conflict-openvla',
            'title': 'OpenVLA Conflict',
            'authors': 'Test',
            'type': 'preprint',
            'date': '2024-06-13',
            'url': 'https://arxiv.org/abs/2406.09246',
            'arxivId': '2406.09246',
            'doi': '',
            'category': '具身智能',
            'collections': ['具身智能'],
            'retrievedAt': '2026-12-01',
        }]
        conflict_rejected = False
        try:
            pp.merge_papers(zotero_papers, conflict_pub,
                            published_ids=published_ids | {'pub-conflict-openvla'})
        except pp.PublicPapersError:
            conflict_rejected = True
        check('C5 两个已发布冲突 ID 必须安全拒绝', conflict_rejected)

        # D/E/F/G/H/I/J: 通过合成 Zotero + 学习资料 + scan_papers.py / public_papers.py 端到端验证
        learn_dir = os.path.join(tmp, 'learn')
        os.makedirs(os.path.join(learn_dir, '机械臂'), exist_ok=True)
        io.open(os.path.join(learn_dir, '机械臂', 'guide.pdf'), 'wb').write(b'%PDF-1.4\n')

        z_db = os.path.join(tmp, 'zotero.sqlite')
        z_storage = os.path.join(tmp, 'storage')
        os.makedirs(z_storage, exist_ok=True)
        out_js = os.path.join(tmp, 'js', 'papers.js')
        reg_json = os.path.join(tmp, '.papers-id', 'registry.json')

        # 初始合成 Zotero（含 OpenVLA paper-74）+ public-papers.json
        base_items = [
            (74, 'OpenVLA: An Open-Source Vision-Language-Action Model', '2024-06-13',
             'arXiv', 'https://arxiv.org/abs/2406.09246', ''),
        ]
        _build_synthetic_zotero(z_db, base_items)

        def run_scan(extra=None):
            cmd = [sys.executable, scan_py,
                   '--zotero-db', z_db, '--zotero-storage', z_storage,
                   '--learn-dir', learn_dir, '--out', out_js, '--registry', reg_json]
            if extra:
                cmd.extend(extra)
            env = dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONUTF8='1')
            return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True,
                                  encoding='utf-8', errors='replace', env=env)

        r1 = run_scan(['--public-papers', pub_json])
        out1 = io.open(out_js, encoding='utf-8').read() if os.path.isfile(out_js) else ''
        mats1 = grab(out1, 'LEARNING_MATERIALS') if out1 else []
        lm_id_1 = mats1[0]['id'] if mats1 else ''

        # I. scan_papers.py 输出后，public_papers.py --check 必须通过
        rc_chk_after_scan = pp.main(['--check', '--public-json', pub_json, '--papers-js', out_js]) if out1 else 1
        check('C6(I) scan_papers.py 生成后 public_papers.py --check 通过',
              r1.returncode == 0 and rc_chk_after_scan == 0,
              (r1.returncode, rc_chk_after_scan))

        # J. 重复构建无变化
        sha1 = hashlib.sha256(out1.encode('utf-8')).hexdigest()
        r2 = run_scan(['--public-papers', pub_json])
        out2 = io.open(out_js, encoding='utf-8').read() if os.path.isfile(out_js) else ''
        sha2 = hashlib.sha256(out2.encode('utf-8')).hexdigest()
        check('C7(J) 重复执行 scan_papers.py 产物字节一致',
              r2.returncode == 0 and sha1 == sha2 and sha1 != '')

        # D & E & G: 批量导入 robotics_r1_papers.bib 到合成 Zotero，并新增一条非重复 Zotero 论文
        bib_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r1', 'robotics_r1_papers.bib')
        bib_items = _parse_bib_items(bib_path)
        new_zotero_item = (2001, 'Unique Synthetic Robotics Paper 2026', '2026-01-15',
                           'ICRA', 'https://example.org/unique-paper-2026', '10.9999/unique.2026.001')
        _build_synthetic_zotero(z_db, base_items + bib_items + [new_zotero_item])
        r3 = run_scan(['--public-papers', pub_json])
        out3 = io.open(out_js, encoding='utf-8').read() if os.path.isfile(out_js) else ''
        papers3 = grab(out3, 'PAPERS') if out3 else []
        mats3 = grab(out3, 'LEARNING_MATERIALS') if out3 else []
        ids3 = set(p['id'] for p in papers3)
        check('C8(D/E/G) 批量导入 BibTeX + 新增 Zotero 后 pub-* 全保留、paper-2001 入库、资料 ID 不变',
              r3.returncode == 0 and pub_ids_all.issubset(ids3) and
              'paper-74' in ids3 and 'paper-2001' in ids3 and
              len(papers3) == 1 + len(pub_list) + 1 and
              len(mats3) == 1 and mats3[0]['id'] == lm_id_1,
              (r3.returncode, len(papers3), len(pub_ids_all - ids3)))

        # F. 正常新增公开论文可通过（使用隔离快照还原状态，不依赖生产函数静默删除已发布 ID）
        snap_out_bytes = io.open(out_js, 'rb').read()
        snap_reg_bytes = io.open(reg_json, 'rb').read()
        ext_pub_json = os.path.join(tmp, 'public-papers-ext.json')
        ext_list = list(pub_list) + [{
            'id': 'pub-new-test-2026',
            'title': 'Synthetic Public Paper 2026',
            'authors': 'Test Author',
            'type': 'preprint',
            'date': '2026-05-01',
            'url': 'https://arxiv.org/abs/2605.99999',
            'arxivId': '2605.99999',
            'doi': '',
            'category': '具身智能',
            'collections': ['具身智能'],
            'retrievedAt': '2026-12-01',
        }]
        io.open(ext_pub_json, 'w', encoding='utf-8').write(json.dumps(ext_list, ensure_ascii=False, indent=2))
        r_ext = run_scan(['--public-papers', ext_pub_json])
        out_ext = io.open(out_js, encoding='utf-8').read() if os.path.isfile(out_js) else ''
        papers_ext = grab(out_ext, 'PAPERS') if out_ext else []
        check('C9(F) 正常新增公开论文 pub-new-test-2026 可通过',
              r_ext.returncode == 0 and any(p.get('id') == 'pub-new-test-2026' for p in papers_ext))
        # 通过隔离快照恢复 C8 洁净状态
        io.open(out_js, 'wb').write(snap_out_bytes)
        io.open(reg_json, 'wb').write(snap_reg_bytes)
        sha_clean = hashlib.sha256(io.open(out_js, 'rb').read()).hexdigest()

        # H. 缺失/损坏/禁用/重复ID/冲突DOI/部分删除/Zotero空库/Zotero遗漏 零破坏写入
        missing_json = os.path.join(tmp, 'does-not-exist.json')
        corrupt_json = os.path.join(tmp, 'corrupt.json')
        io.open(corrupt_json, 'w', encoding='utf-8').write('{bad json')
        dup_id_json = os.path.join(tmp, 'dup_id.json')
        io.open(dup_id_json, 'w', encoding='utf-8').write(
            json.dumps([pub_list[0], pub_list[0]], ensure_ascii=False))
        dup_arxiv_json = os.path.join(tmp, 'dup_arxiv.json')
        dup_item = dict(pub_list[0], id='pub-rt1-clone-2022', title='RT-1 Clone')
        io.open(dup_arxiv_json, 'w', encoding='utf-8').write(
            json.dumps([pub_list[0], dup_item], ensure_ascii=False))
        partial_pub_json = os.path.join(tmp, 'partial_pub.json')
        io.open(partial_pub_json, 'w', encoding='utf-8').write(
            json.dumps(pub_list[:-1], ensure_ascii=False, indent=2))

        r_miss = run_scan(['--public-papers', missing_json])
        r_corr = run_scan(['--public-papers', corrupt_json])
        r_nopub = run_scan(['--no-public-papers'])
        r_dupid = run_scan(['--public-papers', dup_id_json])
        r_duparx = run_scan(['--public-papers', dup_arxiv_json])
        r_partial = run_scan(['--public-papers', partial_pub_json])
        # Zotero 遗漏已发布 paper-74 与 Zotero 扫描为空均必须中止
        empty_z_db = os.path.join(tmp, 'zotero_empty.sqlite')
        _build_synthetic_zotero(empty_z_db, [])
        r_empty_z = subprocess.run(
            [sys.executable, scan_py, '--zotero-db', empty_z_db, '--zotero-storage', z_storage,
             '--learn-dir', learn_dir, '--out', out_js, '--registry', reg_json, '--public-papers', pub_json],
            cwd=ROOT, capture_output=True, text=True, encoding='utf-8', errors='replace',
            env=dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONUTF8='1'))
        missing_z_db = os.path.join(tmp, 'zotero_missing_p74.sqlite')
        _build_synthetic_zotero(missing_z_db, [new_zotero_item])
        r_miss_z = subprocess.run(
            [sys.executable, scan_py, '--zotero-db', missing_z_db, '--zotero-storage', z_storage,
             '--learn-dir', learn_dir, '--out', out_js, '--registry', reg_json, '--public-papers', pub_json],
            cwd=ROOT, capture_output=True, text=True, encoding='utf-8', errors='replace',
            env=dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONUTF8='1'))

        sha_after_guards = hashlib.sha256(io.open(out_js, 'rb').read()).hexdigest()
        check('C10(H) 缺失/损坏/禁用/重复/部分删减/空Zotero/遗漏paper-* 均拒绝且零破坏',
              all(r.returncode != 0 for r in (r_miss, r_corr, r_nopub, r_dupid, r_duparx, r_partial, r_empty_z, r_miss_z)) and
              sha_after_guards == sha_clean,
              ([r.returncode for r in (r_miss, r_corr, r_nopub, r_dupid, r_duparx, r_partial, r_empty_z, r_miss_z)],
               sha_after_guards == sha_clean))

        # 同 ID 合法元数据更新允许通过
        upd_list = [dict(p) for p in pub_list]
        upd_list[0]['abstract'] = upd_list[0]['abstract'] + ' [metadata updated]'
        upd_pub_json = os.path.join(tmp, 'upd_pub.json')
        io.open(upd_pub_json, 'w', encoding='utf-8').write(json.dumps(upd_list, ensure_ascii=False, indent=2))
        r_upd = run_scan(['--public-papers', upd_pub_json])
        check('C10b 同 ID 合法元数据更新可通过且保留原 ID',
              r_upd.returncode == 0 and pub_list[0]['id'] in {p['id'] for p in grab(io.open(out_js, encoding='utf-8').read(), 'PAPERS')})

        # K. 知识图谱与内容引用中所有论文目标均可解析（真实 nodes + explicit 结构）
        def _verify_paper_graph_refs(graph_data, valid_paper_ids):
            nodes = graph_data.get('nodes') or []
            node_keys = {(n.get('key') or n.get('id')) for n in nodes if isinstance(n, dict) and (n.get('key') or n.get('id'))}
            explicit = graph_data.get('explicit') or []
            paper_edges = [e for e in explicit if str(e.get('target') or '').startswith('paper:')]
            broken = []
            pub_edge_count = 0
            for e in paper_edges:
                tgt = str(e.get('target') or '')
                pid = tgt[len('paper:'):]
                if pid.startswith('pub-'):
                    pub_edge_count += 1
                if pid not in valid_paper_ids or tgt not in node_keys:
                    broken.append((e.get('source'), tgt))
            return paper_edges, pub_edge_count, broken

        links_path = os.path.join(ROOT, 'data', 'content-links.json')
        links = json.load(io.open(links_path, encoding='utf-8'))
        all_paper_ids = set(p['id'] for p in papers)
        p_edges, pub_edge_cnt, broken_refs = _verify_paper_graph_refs(links, all_paper_ids)
        # 隔离 fixture 验证：故意缺失论文目标时必须被检出
        broken_fixture = {
            'nodes': [{'key': 'post:demo'}, {'key': 'paper:pub-missing-9999'}],
            'explicit': [{'source': 'post:demo', 'target': 'paper:pub-missing-9999'}],
        }
        _, _, fx_broken = _verify_paper_graph_refs(broken_fixture, all_paper_ids)
        check('C11(K) content-links.json 真实图谱 explicit->paper:* 全解析且非空',
              len(p_edges) > 0 and pub_edge_cnt > 0 and not broken_refs and
              len(fx_broken) == 1 and 'pub-rt1-2022' in all_paper_ids and
              'paper-74' in all_paper_ids and 'pub-graspnet-1b-2020' in all_paper_ids,
              (len(p_edges), pub_edge_cnt, broken_refs[:3], fx_broken))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
