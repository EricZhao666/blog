#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4C：长期维护、内容治理与自动化发布体系专项（确定性，不启动浏览器）。

覆盖：
  - 当前内容基线不变量（126 文章 / 302 论文 / 573 图谱节点 / 126 静态页 / 143 sitemap / 58 冻结搜索评测）；
  - 统一内容审计入口：实时 0 BLOCKER、分级输出、统一派生重建一致；
  - 资源预算：M5B-R3 当前首屏 JS 591,232B / 640,000B / 剩余 48,768B（M5A 历史 576,625B / 63,375B；R9 567,196B / 72,804B），不擅自放宽；SW 版本与资源清单/基线一致；
  - M4CR 契约：js/editor.js 按需加载、五规模 A–E 隔离演练、58 条搜索零退步、M4CR 基线证据与报告；
  - Content-R7 契约：12 篇过程控制文章 / 30 篇核验论文、58 条冻结搜索零退步、12 条 R7 领域评测、552,142B 首屏与 SW 2026-12-17-3；
  - Content-R8 契约：12 篇设备健康评估与预测性维护文章 / 30 篇 Crossref 核验论文、114/272/531/114/131 规模、12 条 R8 领域评测、合成综合案例可复现、559,866B 首屏与 SW 2026-12-17-5；
  - Content-R9 契约：12 篇工业智能调度与生产系统优化文章 / 30 篇 OpenAlex/DOI 核验论文、126/302/573/126/143 规模、12 条 R9 领域评测、生产物流调度综合案例（A–D、7 场景×5 种子、17 项独立边界测试、独立复算）、567,196B 首屏与 SW 2026-12-18-1；
  - 10 类故障注入（隔离临时副本）：重复 ID、无效内部引用、缺失正文、重复论文、无效学习路线目标、
    静态页遗漏、sitemap 不一致、SW 版本不一致、合成数据污染、首屏预算超限，均需给出 code + location；
  - 测试治理：117 套注册表（M5B 新增 csp-security，M5B-R3 新增 version-handoff，M5C 新增 publishing-boundary，G5 新增 g3-quality-regression）、四分片计划覆盖全集且无重复/遗漏、新增套件自动入片、核心功能有覆盖；
  - M5B 前端安全契约：动态执行消除、严格 CSP meta、Report-Only 基线、真实浏览器安全专项、离线兜底 CSP；
  - 维护文档与交付物：MAINTENANCE_GUIDE / M4C 报告 / 治理矩阵 / 资源预算 / 测试矩阵 / 证据目录，
    演练记录验证 12 文章 + 30 论文 + 10/10 故障注入 + 正式内容不变。
"""
import csv
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(ROOT, 'scripts')
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
if SCRIPTS not in sys.path:
    sys.path.insert(0, SCRIPTS)
import gen_feed as g  # noqa: E402
import content_audit as ca  # noqa: E402
import resource_budget as rb  # noqa: E402
import maintenance_drill as drill  # noqa: E402
import ci_shard_plan as plan_mod  # noqa: E402

PASS = 0
FAIL = 0
FAILURES = []


def check(name, cond, extra=None):
    global PASS, FAIL
    if cond:
        PASS += 1
        print('PASS ' + name + ('' if extra is None else ' (' + str(extra)[:220] + ')'))
    else:
        FAIL += 1
        FAILURES.append(name)
        print('FAIL ' + name + ('' if extra is None else ' (' + str(extra)[:220] + ')'))


def load_run_tests():
    path = os.path.join(SCRIPTS, 'run_tests.py')
    spec = importlib.util.spec_from_file_location('m4c_run_tests_registry', path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def read(rel, root=ROOT):
    with open(os.path.join(root, rel.replace('/', os.sep)), encoding='utf-8') as f:
        return f.read()


def read_json(rel, root=ROOT):
    with open(os.path.join(root, rel.replace('/', os.sep)), encoding='utf-8') as f:
        return json.load(f)


def _fault_case(iso, codes, mutate, restore):
    """在隔离副本上执行一次故障注入，返回 (matched_findings, audit_status)。"""
    try:
        mutate()
        rep = ca.run_audit(iso)
    finally:
        restore()
    matched = [f for f in rep['findings'] if f['code'] in codes]
    return matched, rep['summary']['status']


def _backup_files(iso, rels):
    saved = {}
    for rel in rels:
        p = os.path.join(iso, rel.replace('/', os.sep))
        with open(p, 'rb') as f:
            saved[rel] = f.read()
    return saved


def _restore_files(iso, saved):
    for rel, raw in saved.items():
        p = os.path.join(iso, rel.replace('/', os.sep))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as f:
            f.write(raw)


def test_fault_injection(tmp_root):
    iso = os.path.join(tmp_root, 'iso')
    drill.make_isolated_copy(ROOT, iso)
    base = ca.run_audit(iso)
    check('F0 隔离副本基线审计 0 BLOCKER', base['summary']['blockers'] == 0,
          base['summary'])

    # 1. 重复 ID
    data_rel = 'js/data.js'
    saved = _backup_files(iso, [data_rel])
    text0 = saved[data_rel].decode('utf-8')
    m = re.search(r"  \{\n    id: '([^']+)',\n.*?\n  \}", text0, re.S)
    pid0 = m.group(1)
    block = m.group(0)
    _a = g.find_assignment(text0, 'POSTS')
    _arr, end = g._read_value(text0, _a)
    new_text = text0[:end - 1].rstrip() + ',\n' + block + '\n' + text0[end - 1:]

    def mut():
        with open(os.path.join(iso, data_rel), 'w', encoding='utf-8', newline='\n') as f:
            f.write(new_text)

    matched, status = _fault_case(iso, ['CONTENT_DUPLICATE_ID'], mut, lambda: _restore_files(iso, saved))
    check('F1 重复 ID 被识别为阻断且定位到 js/data.js',
          status == 'FAIL' and matched and matched[0]['severity'] == 'BLOCKER'
          and matched[0]['location'].startswith('js/data.js') and pid0 in matched[0]['message'],
          (matched[0]['location'], matched[0]['message'][:100]) if matched else 'no match')

    # 2. 无效内部引用
    posts_meta = read('js/data.js', iso)
    post_ids = re.findall(r"    id: '([^']+)',", posts_meta)
    pid1 = post_ids[0]
    body_rel = 'data/posts/%s.md' % pid1
    saved = _backup_files(iso, [body_rel])

    def mut():
        p = os.path.join(iso, body_rel.replace('/', os.sep))
        with open(p, 'a', encoding='utf-8', newline='\n') as f:
            f.write('\n\n[[post:m4c-missing-target-xyz]]\n')

    matched, status = _fault_case(iso, ['INTERNAL_LINK_INVALID'], mut, lambda: _restore_files(iso, saved))
    check('F2 无效内部引用被识别并定位到来源文章',
          status == 'FAIL' and matched and matched[0]['location'] == 'post:' + pid1
          and 'm4c-missing-target-xyz' in matched[0]['message'],
          matched[0]['location'] if matched else 'no match')

    # 3. 缺失正文
    pid2 = post_ids[1]
    body_rel2 = 'data/posts/%s.md' % pid2
    saved = _backup_files(iso, [body_rel2])
    os.remove(os.path.join(iso, body_rel2.replace('/', os.sep)))

    def mut_noop():
        pass

    matched, status = _fault_case(iso, ['POST_MISSING_BODY'], mut_noop, lambda: _restore_files(iso, saved))
    check('F3 缺失正文被识别并定位到 data/posts/<id>.md',
          status == 'FAIL' and matched and matched[0]['location'] == body_rel2,
          matched[0]['message'][:100] if matched else 'no match')

    # 4. 重复论文（重复 title 标识）
    papers_rel = 'js/papers.js'
    saved = _backup_files(iso, [papers_rel])
    ptext = saved[papers_rel].decode('utf-8')
    titles = re.findall(r'    "title": "((?:[^"\\]|\\.)*)",', ptext)
    t1, t2 = titles[0], titles[1]
    line2 = '    "title": "%s",' % t2
    line1 = '    "title": "%s",' % t1
    assert ptext.count(line2) == 1, 'second paper title not unique'

    def mut():
        with open(os.path.join(iso, papers_rel), 'w', encoding='utf-8', newline='\n') as f:
            f.write(ptext.replace(line2, line1, 1))

    matched, status = _fault_case(iso, ['PAPER_DUPLICATE_IDENTIFIER'], mut, lambda: _restore_files(iso, saved))
    check('F4 重复论文标识被识别并定位到 js/papers.js',
          status == 'FAIL' and matched and matched[0]['location'] == 'js/papers.js',
          matched[0]['message'][:120] if matched else 'no match')

    # 5. 无效学习路线目标
    nav_rel = 'js/tech-navigation.js'
    saved = _backup_files(iso, [nav_rel])
    nav = saved[nav_rel].decode('utf-8')
    anchor = "articleIds: ['robot-lie-groups-se3-kinematics'"
    assert anchor in nav
    nav_bad = nav.replace(anchor, "articleIds: ['m4c-missing-route-target', 'robot-lie-groups-se3-kinematics'", 1)

    def mut():
        with open(os.path.join(iso, nav_rel), 'w', encoding='utf-8', newline='\n') as f:
            f.write(nav_bad)

    matched, status = _fault_case(iso, ['ROUTE_INVALID_TARGET'], mut, lambda: _restore_files(iso, saved))
    check('F5 无效学习路线目标被识别并定位到路线/阶段',
          status == 'FAIL' and matched and matched[0]['location'].startswith('js/tech-navigation.js#')
          and 'm4c-missing-route-target' in matched[0]['message'],
          matched[0]['location'] if matched else 'no match')

    # 6. 静态页面遗漏
    reg = read_json('data/static-post-pages.json', iso)
    rel6 = reg['posts'][0]['rel']
    saved = _backup_files(iso, [rel6])
    os.remove(os.path.join(iso, rel6.replace('/', os.sep)))

    def mut_noop():
        pass

    matched, status = _fault_case(iso, ['STATIC_PAGE_MISSING'], mut_noop, lambda: _restore_files(iso, saved))
    check('F6 静态页面遗漏被识别并定位到 posts/<id>.html',
          status == 'FAIL' and matched and matched[0]['location'] == rel6,
          matched[0]['location'] if matched else 'no match')

    # 7. sitemap 不一致
    sm_rel = 'sitemap.xml'
    saved = _backup_files(iso, [sm_rel])
    sm = saved[sm_rel].decode('utf-8')
    mm = re.search(r'\s*<url>\s*<loc>[^<]*%s</loc>.*?</url>' % re.escape(rel6), sm, re.S)
    assert mm, 'sitemap entry not found'
    sm_bad = sm[:mm.start()] + sm[mm.end():]

    def mut():
        with open(os.path.join(iso, sm_rel), 'w', encoding='utf-8', newline='\n') as f:
            f.write(sm_bad)

    matched, status = _fault_case(iso, ['SITEMAP_MISMATCH'], mut, lambda: _restore_files(iso, saved))
    check('F7 sitemap 不一致被识别并定位到 sitemap.xml',
          status == 'FAIL' and matched and matched[0]['location'] == 'sitemap.xml',
          matched[0]['message'][:120] if matched else 'no match')

    # 8. SW 版本不一致
    sw_rel = 'sw.js'
    saved = _backup_files(iso, [sw_rel])
    sw = saved[sw_rel].decode('utf-8')
    vm = re.search(r"const CACHE_VERSION = '([^']+)';", sw)
    assert vm
    sw_bad = sw.replace(vm.group(0), "const CACHE_VERSION = '2099-01-01-9';", 1)

    def mut():
        with open(os.path.join(iso, sw_rel), 'w', encoding='utf-8', newline='\n') as f:
            f.write(sw_bad)

    matched, status = _fault_case(iso, ['SW_VERSION_MISMATCH'], mut, lambda: _restore_files(iso, saved))
    check('F8 SW 版本不一致被识别并定位到 sw.js',
          status == 'FAIL' and matched and matched[0]['location'] == 'sw.js'
          and '2099-01-01-9' in matched[0]['message'],
          matched[0]['message'][:120] if matched else 'no match')

    # 9. 合成数据污染正式产物
    si_rel = 'data/search-index.json'
    saved = _backup_files(iso, [si_rel])
    si = json.loads(saved[si_rel].decode('utf-8'))
    si['syn-post-0001'] = '# 合成压力测试：污染样本'

    def mut():
        with open(os.path.join(iso, si_rel), 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(si, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n')

    matched, status = _fault_case(iso, ['FIXTURE_CONTAMINATION'], mut, lambda: _restore_files(iso, saved))
    check('F9 合成数据污染被识别并定位到具体文件:行',
          status == 'FAIL' and matched and matched[0]['location'].startswith('data/search-index.json:'),
          matched[0]['location'] if matched else 'no match')

    # 10. 首屏资源预算超限
    saved = _backup_files(iso, ['index.html'])
    idx_text = saved['index.html'].decode('utf-8')
    bloat_rel = 'js/m4c-bloat-test.js'
    headroom = rb.compute_status(iso)['budget']['headroomBytes']
    pad_bytes = max(4096, headroom + 1024)
    bloat_bytes = b'// M4C governance test injected first-screen resource\n' + (b'// pad\n' * (pad_bytes // 7 + 1))
    idx_bad = idx_text.replace('</body>',
                               '  <script defer src="%s"></script>\n</body>' % bloat_rel, 1)

    def mut():
        with open(os.path.join(iso, bloat_rel.replace('/', os.sep)), 'wb') as f:
            f.write(bloat_bytes)
        with open(os.path.join(iso, 'index.html'), 'w', encoding='utf-8', newline='\n') as f:
            f.write(idx_bad)

    def restore():
        _restore_files(iso, saved)
        p = os.path.join(iso, bloat_rel.replace('/', os.sep))
        if os.path.exists(p):
            os.remove(p)

    matched, status = _fault_case(iso, ['RESOURCE_BUDGET_EXCEEDED'], mut, restore)
    check('F10 首屏资源预算超限被识别并定位到 index.html 与新增脚本',
          status == 'FAIL' and matched and matched[0]['location'] == 'index.html'
          and bloat_rel in matched[0]['message'],
          matched[0]['message'][:160] if matched else 'no match')

    shutil.rmtree(iso, ignore_errors=True)


def main():
    # ------------------------------------------------------------ A 基线不变量
    rep = ca.run_audit(ROOT)
    b = rep['baseline']
    check('A1 当前正式内容审计 0 BLOCKER',
          rep['summary']['status'] == 'PASS' and rep['summary']['blockers'] == 0,
          rep['summary'])
    check('A2 当前内容规模 150/362/657/150/167/58',
          b.get('posts') == 150 and b.get('papers') == 362 and b.get('graphNodes') == 657
          and b.get('staticPages') == 150 and b.get('sitemap') == 167
          and b.get('searchEvalCases') == 58,
          (b.get('posts'), b.get('papers'), b.get('graphNodes'), b.get('staticPages'),
           b.get('sitemap'), b.get('searchEvalCases')))
    check('A3 审计输出分级包含 BLOCKER/WARNING/MANUAL_REVIEW 三类',
          all(f['severity'] in ('BLOCKER', 'WARNING', 'MANUAL_REVIEW') for f in rep['findings'])
          and any(f['severity'] == 'MANUAL_REVIEW' for f in rep['findings'])
          and any(f['severity'] == 'WARNING' for f in rep['findings']))
    check('A4 审计 10 个领域检查项全部执行',
          len(rep['checks']) == 10 and all(c['status'] != 'FAIL' for c in rep['checks']),
          [c['area'][:6] for c in rep['checks']])

    # ------------------------------------------------------------ B 证据基线
    baseline_ev_path = os.path.join(ROOT, 'docs', 'maintenance', 'm4c-governance', 'baseline.json')
    check('B1 治理基线证据 baseline.json 存在', os.path.isfile(baseline_ev_path))
    if os.path.isfile(baseline_ev_path):
        ev = read_json('docs/maintenance/m4c-governance/baseline.json')
        evb = ev.get('baseline') or {}
        check('B2 M4C 历史快照稳定 ID 保持（不随 Content-R 改写）',
              evb.get('postIdsSha256') == '4ce0504ea47bd28346b138821f09c408b984adf31ad151c38f1aa1ba46b0c612'
              and evb.get('paperIdsSha256') == 'ce4455f88b28c45b70314746acad823143a739d93c15bffdee49b68366587831'
              and evb.get('idsDigest') == 'c41e88df8d500032f1e66d8bc947b4f5c1a86f881adf3a62d1868f13aeec2c87')
        check('B3 M4C 历史快照字段保持（639,599B / 401B / 2026-12-17-1）',
              evb.get('posts') == 90 and evb.get('papers') == 212 and evb.get('graphNodes') == 447
              and evb.get('swVersion') == '2026-12-17-1'
              and evb.get('firstScreenJsBytes') == 639599
              and evb.get('firstScreenJsBudgetBytes') == 640000
              and evb.get('firstScreenJsHeadroomBytes') == 401)
    m4cr_ev_path = os.path.join(ROOT, 'docs', 'maintenance', 'm4cr-growth', 'baseline.json')
    check('B5 M4CR 基线证据存在（历史快照保留）',
          os.path.isfile(m4cr_ev_path))
    if os.path.isfile(m4cr_ev_path):
        mev = read_json('docs/maintenance/m4cr-growth/baseline.json')
        check('B6 M4CR 历史基线稳定 ID 与规模保持 90/212/447',
              mev.get('postIdsSha256') == '4ce0504ea47bd28346b138821f09c408b984adf31ad151c38f1aa1ba46b0c612'
              and mev.get('paperIdsSha256') == 'ce4455f88b28c45b70314746acad823143a739d93c15bffdee49b68366587831'
              and mev.get('idsDigest') == 'c41e88df8d500032f1e66d8bc947b4f5c1a86f881adf3a62d1868f13aeec2c87'
              and mev.get('posts') == 90 and mev.get('papers') == 212
              and mev.get('graphNodes') == 447 and mev.get('staticPages') == 90
              and mev.get('sitemap') == 107 and mev.get('searchEvalCases') == 58)
        check('B7 M4CR 基线记录 544,319B / 640,000B / 95,681B / 2026-12-17-2',
              mev.get('firstScreenJsBytes') == 544319
              and mev.get('firstScreenJsBudgetBytes') == 640000
              and mev.get('firstScreenJsHeadroomBytes') == 95681
              and mev.get('swVersion') == '2026-12-17-2'
              and mev.get('suites') == 112)
    r7_ev_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r7', 'baseline.json')
    check('B8 Content-R7 当前基线证据存在', os.path.isfile(r7_ev_path))
    if os.path.isfile(r7_ev_path):
        r7ev = read_json('docs/content/robotics-r7/baseline.json')
        check('B9 Content-R7 历史基线证据保持（102/242/489/102/119/58 与 552,142B / SW 2026-12-17-3）',
              r7ev.get('posts') == 102 and r7ev.get('papers') == 242
              and r7ev.get('graphNodes') == 489 and r7ev.get('staticPages') == 102
              and r7ev.get('sitemap') == 119 and r7ev.get('searchEvalCases') == 58
              and r7ev.get('postIdsSha256') == '4db0a7e17fdf891abf52caf25ac64fcffae1cba25e720793002d63a013de025d'
              and r7ev.get('paperIdsSha256') == '2a5827a20dcbe9088e0cabcbc0b3d3610c539ceb18390d8776a72ac5d87debe1'
              and r7ev.get('idsDigest') == '888fdabefdde1228dfd85cd0d53ec65da162c6f999f84a54905bb914de8e7fc7'
              and r7ev.get('firstScreenJsBytes') == 552142
              and r7ev.get('firstScreenJsBudgetBytes') == 640000
              and r7ev.get('firstScreenJsHeadroomBytes') == 87858
              and r7ev.get('swVersion') == '2026-12-17-3')
    r8_ev_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r8', 'baseline.json')
    check('B10 Content-R8 当前基线证据存在', os.path.isfile(r8_ev_path))
    if os.path.isfile(r8_ev_path):
        r8ev = read_json('docs/content/robotics-r8/baseline.json')
        check('B11 Content-R8 历史基线证据保持（不随 Content-R9 改写）',
              r8ev.get('posts') == 114 and r8ev.get('papers') == 272
              and r8ev.get('graphNodes') == 531 and r8ev.get('graphExplicitEdges') == 1079
              and r8ev.get('graphSeriesEdges') == 512 and r8ev.get('graphIsolated') == 147
              and r8ev.get('staticPages') == 114 and r8ev.get('sitemap') == 131
              and r8ev.get('searchEvalCases') == 58 and r8ev.get('r8SearchEvalCases') == 12
              and r8ev.get('postIdsSha256') == 'ef303bb5385854e53a459f8d7d2448729cfe7ec3b921ae749e027a4b31f00555'
              and r8ev.get('paperIdsSha256') == 'd0ef85b1f248f591a5ab7d2afadbb0fd8b1497b90c002d8bda8d34818c1f9e6c'
              and r8ev.get('idsDigest') == 'c1cbe21bc1ac502d2ad59380df86b4572a841294bd17817e77f8597d99cd1c54'
              and r8ev.get('firstScreenJsBytes') == 559866
              and r8ev.get('firstScreenJsBudgetBytes') == 640000
              and r8ev.get('firstScreenJsHeadroomBytes') == 80134
              and r8ev.get('swVersion') == '2026-12-17-5')
    r9_ev_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r9', 'baseline.json')
    check('B12 Content-R9 当前基线证据存在', os.path.isfile(r9_ev_path))
    if os.path.isfile(r9_ev_path):
        r9ev = read_json('docs/content/robotics-r9/baseline.json')
        check('B13 Content-R9 历史基线证据保留未篡改',
              r9ev.get('phase') == 'Content-R9'
              and r9ev.get('posts') == 126 and r9ev.get('papers') == 302
              and r9ev.get('graphNodes') == 573 and r9ev.get('graphExplicitEdges') == 1195
              and r9ev.get('graphSeriesEdges') == 578 and r9ev.get('graphIsolated') == 147
              and r9ev.get('staticPages') == 126 and r9ev.get('sitemap') == 143
              and r9ev.get('searchEvalCases') == 58 and r9ev.get('r9SearchEvalCases') == 12
              and r9ev.get('postIdsSha256') == '70deae344b87e709f8b0235300d36ae34d59b758fbe946858df7c47b70d727b2'
              and r9ev.get('paperIdsSha256') == 'a972f7d7ef8c3ecf5bed26ea3c02db9d0f17067a486b34946c465479bfb9a0ba'
              and r9ev.get('idsDigest') == 'cac1e0e5c1f300d9c7a7953ad33243e3e9175d5928065f01947ca8719e9a202c'
              and r9ev.get('firstScreenJsBytes') == 567196
              and r9ev.get('firstScreenJsBudgetBytes') == 640000
              and r9ev.get('firstScreenJsHeadroomBytes') == 72804
              and r9ev.get('swVersion') == '2026-12-18-1')

    audit_ev_path = os.path.join(ROOT, 'docs', 'maintenance', 'm4c-governance', 'content-audit-baseline.json')
    check('B4 统一审计报告证据存在且 PASS', os.path.isfile(audit_ev_path) and
          read_json('docs/maintenance/m4c-governance/content-audit-baseline.json')['summary']['status'] == 'PASS')

    # ------------------------------------------------------------ C 资源与 SW
    st = rb.compute_status(ROOT)
    check('C1 首屏 JS 607,397 B / 预算 640,000 B / 剩余 32,603 B（未放宽预算）',
          st['budget']['firstScreenJsBytes'] == 607397
          and st['budget']['firstScreenJsBudgetBytes'] == 640000
          and st['budget']['headroomBytes'] == 32603)
    check('C2 首屏脚本集合为 5 个且字节与 R11 基线一致（early-loader 外置；editor.js 不在首屏）',
          [f['path'] for f in st['firstScreen']['scripts']] ==
          ['js/early-loader.js', 'js/data.js', 'js/user-posts.js', 'js/knowledge.js', 'js/app.js']
          and [f['bytes'] for f in st['firstScreen']['scripts']] == [2568, 80632, 205, 80483, 443509]
          and 'js/editor.js' not in [f['path'] for f in st['firstScreen']['scripts']])
    check('C3 首屏 CSS 209,251 B；搜索索引 1,231,326 B；图谱数据 739,087 B',
          st['firstScreen']['cssBytes'] == 209251
          and st['searchIndex']['bytes'] == 1231326
          and st['graph']['file']['bytes'] == 739087)
    check('C4 SW 版本基线一致（2026-12-28-1）且资源清单无缺口',
          st['sw']['cacheVersion'] == '2026-12-28-1'
          and (st['sw']['baseline'] or {}).get('cacheVersion') == '2026-12-28-1'
          and st['sw']['assetDigest']['digest'] == (st['sw']['baseline'] or {}).get('assetDigest')
          and st['status'] == 'PASS')
    check('C5 资源归因类别覆盖 6 类变更 + 人工审查',
          set(['功能新增', '内容自然增长', '重复资源', '无效代码', '构建方式变化', '资源调度变化']) <=
          set(rb.ATTRIBUTION_CATEGORIES))
    editor_path = os.path.join(ROOT, 'js', 'editor.js')
    check('C6 按需编辑器模块 js/editor.js 存在且大小 98,752 B',
          os.path.isfile(editor_path) and os.path.getsize(editor_path) == 98752)
    idx_src = read('index.html')
    sw_src = read('sw.js')
    app_src = read('js/app.js')
    early_src = read('js/early-loader.js')
    defer_scripts = re.findall(r'<script\s+defer\s+src="([^"]+)"', idx_src)
    check('C7 首页保持 4 个 defer 脚本 + 外置 early-loader，/editor 早期预加载包含 js/editor.js',
          defer_scripts == ['js/data.js', 'js/user-posts.js', 'js/knowledge.js', 'js/app.js']
          and '<script src="js/early-loader.js"></script>' in idx_src
          and "js/editor.js" in early_src and 'editorModuleReady' in app_src
          and 'loadEditorModule' in app_src and './js/editor.js' in sw_src
          and "CACHE_VERSION = '2026-12-28-1'" in sw_src)
    check('C8 SW OPTIONAL_ASSETS 含 ./js/editor.js 且仅登记一次',
          sw_src.count("'./js/editor.js'") == 1)
    # 资源预算与五规模基准（M4CR）
    m4cr_dir = os.path.join(ROOT, 'docs', 'maintenance', 'm4cr-growth')
    req_m4cr_ev = ['attribution.json', 'baseline.json', 'growth-scales.json', 'growth-matrix.csv',
                   'scale-A.json', 'scale-B.json', 'scale-C.json', 'scale-D.json', 'scale-E.json',
                   'search-invariance.json', 'resource-budget-after.json', 'sw-baseline.json',
                   'before/resource-baseline.json']
    missing_m4cr = [x for x in req_m4cr_ev if not os.path.isfile(os.path.join(m4cr_dir, x.replace('/', os.sep)))]
    check('C9 M4CR 机器可读证据文件齐全', not missing_m4cr, missing_m4cr[:5])
    gs = read_json('docs/maintenance/m4cr-growth/growth-scales.json')
    sc = {x['scenario']: x['structural']['firstScreenJsBytes'] for x in gs.get('scenarios', [])}
    hard = gs.get('hardTargets') or {}
    check('C10 五规模 A–E 首屏 JS 均有记录且 ≤ 640,000 B，正式内容未变',
          sc == {'A': 544319, 'B': 549611, 'C': 554867, 'D': 575891, 'E': 636371}
          and all(v <= 640000 for v in sc.values())
          and gs.get('formalUnchanged') is True
          and hard.get('AtoDWithinBudget') is True and hard.get('EWithinBudget') is True
          and hard.get('allProbesOk') is True and hard.get('allAuditsOk') is True)
    inv = read_json('docs/maintenance/m4cr-growth/search-invariance.json')
    inv_rows = [inv.get('search-eval') or {}, inv.get('search-dom') or {}]
    check('C11 58 条冻结搜索评测逐条一致（搜索零退步）',
          all(x.get('identical') is True and x.get('beforeRows') == 58 and x.get('afterRows') == 58
              and x.get('diffs') == [] for x in inv_rows))
    attr = read_json('docs/maintenance/m4cr-growth/attribution.json')
    r7 = attr.get('r7DrillAttribution') or {}
    check('C12 R7 归因记录 js/data.js +5,328 B 及字段来源',
          r7.get('deltaBytes') == 5328
          and r7.get('fieldLineBytesSum') == 5184 and r7.get('structuralAndTagOrderBytes') == 144
          and (r7.get('fieldLineBytes') or {}).get('excerpt') == 1548
          and (r7.get('fieldLineBytes') or {}).get('tags') == 924
          and (r7.get('fieldLineBytes') or {}).get('title') == 888)

    # ------------------------------------------------------------ D 故障注入
    tmp_root = tempfile.mkdtemp(prefix='m4c-test68-')
    try:
        test_fault_injection(tmp_root)
    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)

    # ------------------------------------------------------------ E 测试治理
    rt = load_run_tests()
    tests = rt.TESTS
    names = [t['name'] for t in tests]
    check('E1 正式套件 117 套（含 M5B csp-security、M5B-R3 version-handoff、M5C publishing-boundary、G5 g3-quality-regression）且包含 maintenance-governance 专项',
          len(tests) == 117 and 'maintenance-governance' in names and len(set(names)) == 117 and 'runtime-reliability' in names and 'csp-security' in names and 'version-handoff' in names and 'publishing-boundary' in names and 'g3-quality-regression' in names,
          len(tests))
    mg = next((t for t in tests if t['name'] == 'maintenance-governance'), {})
    check('E2 maintenance-governance 注册信息合法且文件存在',
          mg.get('kind') == 'python' and mg.get('file') == 'tests/test68_maintenance_governance.py'
          and os.path.isfile(os.path.join(ROOT, mg.get('file', ''))))
    missing_files = [t['name'] for t in tests
                     if not os.path.isfile(os.path.join(ROOT, t.get('file', '').replace('/', os.sep)))]
    check('E3 注册表所有套件文件均存在', not missing_files, missing_files[:5])
    check('E4 GROUPS 引用均为已注册套件', all(
        n in names for gname, members in rt.GROUPS.items() if gname != 'full' for n in members))

    registry = plan_mod.load_registry()
    timings = plan_mod.load_timings()[0]
    plan = plan_mod.generate_plan(registry, timings, mode='parallel', shards=4)
    errs = plan_mod.validate_plan(plan, registry, expected_mode='parallel')
    covered = [n for s in plan['shards'] for n in s['suites']]
    check('E5 四分片计划校验通过且覆盖 117 套无重复/遗漏',
          not errs and plan['shard_count'] == 4 and plan['registry_count'] == 117
          and sorted(covered) == sorted(names) and len(covered) == len(set(covered)),
          (plan.get('registry_count'), [s['suite_count'] for s in plan['shards']], errs[:2]))
    check('E6 新增套件自动进入既有四分片调度',
          'maintenance-governance' in covered)
    plan2 = plan_mod.generate_plan(registry, timings, mode='parallel', shards=4)
    check('E7 分片计划确定性（重复生成 digest 一致）',
          plan2['plan_digest'] == plan['plan_digest'])
    serial = plan_mod.generate_plan(registry, timings, mode='serial')
    serrs = plan_mod.validate_plan(serial, registry, expected_mode='serial')
    check('E8 串行回退计划校验通过且覆盖全集',
          not serrs and sorted(serial['shards'][0]['suites']) == sorted(names))
    # 核心功能对应测试
    core_map = {
        'sw': [n for n in ('sw-consistency', 'sw-upgrade', 'browser') if n in names],
        'static': [n for n in ('static-posts-check', 'static-posts-seo') if n in names],
        'search': [n for n in ('search-discovery', 'search-best-match', 'search-ux') if n in names],
        'graph': [n for n in ('content-links', 'knowledge-graph', 'graph-experience') if n in names],
        'knowledge': [n for n in ('knowledge-store', 'knowledge-center', 'learning-progress') if n in names],
        'route': [n for n in ('tech-navigation', 'learning-connections') if n in names],
        'lab': [n for n in ('robot-kinematics', 'pid-control', 'oee-analysis') if n in names],
    }
    check('E9 SW/静态化/搜索/图谱/知识中心/学习路线/实验室均有正式套件覆盖',
          all(core_map.values()), {k: len(v) for k, v in core_map.items()})
    tests_yml = read('.github/workflows/tests.yml')
    check('E10 CI 保持四分片（--shards 4）且未扩大分片数',
          '--shards 4' in tests_yml and '--shards 5' not in tests_yml
          and '--shards 6' not in tests_yml and '--shards 8' not in tests_yml)

    # ------------------------------------------------------------ F 文档与交付物
    req_docs = [
        'docs/maintenance/M4C_GOVERNANCE_REPORT.md',
        'docs/maintenance/M4C_GOVERNANCE_MATRIX.csv',
        'docs/maintenance/M4C_RESOURCE_BUDGET.csv',
        'docs/maintenance/M4C_TEST_MATRIX.csv',
        'docs/maintenance/MAINTENANCE_GUIDE.md',
    ]
    check('F1 M4C 五份文档交付物全部存在',
          all(os.path.isfile(os.path.join(ROOT, p.replace('/', os.sep))) for p in req_docs),
          [p for p in req_docs if not os.path.isfile(os.path.join(ROOT, p.replace('/', os.sep)))])
    guide = read('docs/maintenance/MAINTENANCE_GUIDE.md')
    guide_keys = ['目录', '内容新增', '论文', '实验室', '静态页', '搜索索引', '知识图谱',
                  'SW', '本地测试', 'CI', '性能', '发布验收', '故障', '资源预算', '扩展边界', '历史']
    check('F2 维护指南覆盖全部要求主题', all(k in guide for k in guide_keys),
          [k for k in guide_keys if k not in guide])
    steps_ok = all(re.search(r'(^|\n)\s*%d\.\s' % i, guide) for i in range(1, 15))
    check('F3 维护指南包含 Content-R 14 步统一发布契约', steps_ok)
    check('F4 维护指南区分当前有效契约与历史记录并引用 M4B 报告',
          '当前有效' in guide and '历史' in guide
          and 'M4B1_INITIAL_LOAD_REPORT.md' in guide and 'M4B2_RUNTIME_REPORT.md' in guide
          and 'M4A2_CI_SHARD_REPORT.md' in guide)

    report = read('docs/maintenance/M4C_GOVERNANCE_REPORT.md')
    for kw_name, kws in [
        ('复用能力', ['复用']), ('新增机制', ['新增']), ('消除重复', ['重复']),
        ('人工审查', ['人工']), ('未达成/限制', ['未达成', '限制']),
        ('维护成本', ['维护成本']), ('Content-R7 入口', ['Content-R7'])]:
        check('F5 报告包含“%s”章节要点' % kw_name, all(k in report for k in kws))

    # 资源预算 CSV
    with open(os.path.join(ROOT, 'docs', 'maintenance', 'M4C_RESOURCE_BUDGET.csv'), encoding='utf-8') as f:
        rb_rows = list(csv.DictReader(f))
    budget_cats = {r.get('category', '') for r in rb_rows}
    need_cats = ['首页关键JS', '首页关键CSS', '路由专属资源', '搜索索引', '知识图谱数据',
                 '实验室按需资源', 'SW 首次安装与预热', '正式缓存体积']
    joined_cats = ' '.join(budget_cats).replace(' ', '')
    check('F6 资源预算 CSV 覆盖 8 类资源且记录当前 594290/640000/45710（保留 M5A/M5B/M5B-R3 历史说明）',
          all(c.replace(' ', '') in joined_cats for c in need_cats)
          and any(r.get('current_bytes') == '594290' and r.get('budget_bytes') == '640000'
                  and r.get('headroom_bytes') == '45710' for r in rb_rows)
          and any(r.get('path') == 'js/editor.js' and r.get('current_bytes') == '98752' for r in rb_rows),
          sorted(budget_cats))
    attrib_text = read('docs/maintenance/M4C_RESOURCE_BUDGET.csv')
    check('F7 资源预算 CSV 记录 6 类归因类别',
          all(c in attrib_text for c in ['功能新增', '内容自然增长', '重复资源', '无效代码', '构建方式变化', '资源调度变化']))

    # 测试矩阵 CSV
    with open(os.path.join(ROOT, 'docs', 'maintenance', 'M4C_TEST_MATRIX.csv'), encoding='utf-8') as f:
        tm_rows = list(csv.DictReader(f))
    tm_names = [r.get('suite') for r in tm_rows]
    check('F8 测试矩阵 CSV 覆盖全部 117 套且无重复',
          len(tm_rows) == 117 and len(set(tm_names)) == 117 and set(tm_names) == set(names))
    check('F9 测试矩阵 CSV 含模块/功能/风险/分片映射',
          all(k in tm_rows[0] for k in ('suite', 'kind', 'shard', 'module', 'function', 'risk'))
          and any(r['suite'] == 'maintenance-governance' for r in tm_rows))

    # 治理矩阵 CSV
    with open(os.path.join(ROOT, 'docs', 'maintenance', 'M4C_GOVERNANCE_MATRIX.csv'), encoding='utf-8') as f:
        gm_rows = list(csv.DictReader(f))
    check('F10 治理矩阵 CSV 存在并区分执行方式/严重级别/人工审查项',
          len(gm_rows) >= 15
          and all(k in gm_rows[0] for k in ('id', 'area', 'check', 'severity', 'enforcement',
                                            'reused_capability', 'new_mechanism', 'evidence'))
          and any('BLOCKER' in r.get('severity', '') for r in gm_rows)
          and any('MANUAL_REVIEW' in r.get('severity', '') for r in gm_rows)
          and any('Content-R' in r.get('area', '') for r in gm_rows))

    # 证据目录
    ev_dir = os.path.join(ROOT, 'docs', 'maintenance', 'm4c-governance')
    ev_files = [
        'audit_inventory.csv', 'baseline.json', 'content-audit-baseline.json',
        'resource-baseline.json', 'sw-baseline.json', 'resource-budget-check.json',
        'performance-baseline.json', 'performance-baseline.csv',
        'shard-plan.json', 'shard-audit.json',
        'drill/drill-report.json', 'drill/drill-summary.md',
        'fault-injection/fault-injection.json', 'fault-injection/fault-injection.md',
        'tests/maintenance-governance.txt', 'ci-status.json',
    ]
    missing_ev = [p for p in ev_files if not os.path.isfile(os.path.join(ev_dir, p.replace('/', os.sep)))]
    check('F11 治理证据目录文件齐全', not missing_ev, missing_ev[:5])
    if os.path.isfile(os.path.join(ev_dir, 'drill', 'drill-report.json')):
        dr = read_json('docs/maintenance/m4c-governance/drill/drill-report.json')
        check('F12 演练证据：12 文章 + 30 论文 + 10/10 故障注入 + 正式内容不变',
              dr.get('verdict') == 'PASS'
              and dr['simulatedAdditions']['posts'] == 12
              and dr['simulatedAdditions']['papers'] == 30
              and dr['simulation']['delta'] == {'posts': 12, 'papers': 30, 'graphNodes': 42,
                                                'staticPages': 12, 'sitemap': 12}
              and dr['faultInjection']['total'] == 10 and dr['faultInjection']['detected'] == 10
              and dr['formalContent']['unchanged'] is True)
        check('F13 演练预算归因记录内容自然增长且未放宽 640,000 B 预算',
              any(a.get('attribution') == '内容自然增长' for a in
                  dr['simulation']['after']['resource']['attribution'])
              and dr['simulation']['after']['resource']['budgetBytes'] == 640000)
    if os.path.isfile(os.path.join(ev_dir, 'fault-injection', 'fault-injection.json')):
        fi = read_json('docs/maintenance/m4c-governance/fault-injection/fault-injection.json')
        check('F14 故障注入证据 10 个用例均识别且有定位',
              fi.get('total') == 10 and fi.get('detected') == 10
              and all(c.get('detected') and c.get('result', {}).get('matchedFindings')
                      for c in fi.get('cases', [])))

    # 辅助命令不自动提交/推送/合并/改 Pages
    helper_src = read('scripts/content_audit.py') + read('scripts/resource_budget.py') + \
        read('scripts/maintenance_drill.py')
    check('F15 发布辅助命令不含自动 git 提交/推送/PR 合并/Pages 配置操作',
          not re.search(r'\bgit\s+(push|commit|merge)\b', helper_src)
          and not re.search(r'\bgh\s+pr\s+merge\b', helper_src)
          and 'CNAME' not in helper_src)

    # 历史证据保留（抽查 M4A/M4B 报告仍在）
    hist = ['docs/maintenance/M4B1_INITIAL_LOAD_REPORT.md',
            'docs/maintenance/M4B2_RUNTIME_REPORT.md',
            'docs/maintenance/M4A2_CI_SHARD_REPORT.md',
            'docs/maintenance/M4B1_TEST_MATRIX.csv',
            'docs/maintenance/M4B2_TEST_MATRIX.csv',
            'docs/maintenance/M4B2_SCALABILITY_MATRIX.csv']
    check('F16 历史阶段报告/原始证据未删除', all(
        os.path.isfile(os.path.join(ROOT, h.replace('/', os.sep))) for h in hist))

    # 演练脚本/审计脚本语法可由 python 导入（已导入成功即为证据）
    check('F17 新增维护脚本导入成功（content_audit/resource_budget/maintenance_drill）',
          hasattr(ca, 'run_audit') and hasattr(rb, 'compute_status') and hasattr(drill, 'run_simulation_drill'))

    # M4CR 交付物与契约
    m4cr_docs = [
        'docs/maintenance/M4CR_CONTENT_GROWTH_REPORT.md',
    ]
    check('F18 M4CR 主报告存在', all(os.path.isfile(os.path.join(ROOT, p.replace('/', os.sep)))
                                      for p in m4cr_docs))
    m4cr_report = read('docs/maintenance/M4CR_CONTENT_GROWTH_REPORT.md')
    for kw_name, kws in [
        ('真实来源与归因', ['资源归因', '5,328', 'js/data.js']),
        ('方案及原因', ['最小范围', 'js/editor.js', '未选择的方案']),
        ('修改前后资源对比', ['639,599', '544,319', '95,681']),
        ('五规模实测', ['A 正式基线', 'B R7', 'C R8', 'D R12', 'E 中长期压力']),
        ('运行时与总资源', ['SW 缓存', '751,673', 'LCP', '离线']),
        ('未解决与目标未达成', ['未达成', '3,629', '尚未解决']),
        ('Content-R7 放行', ['Content-R7 可以直接启动']),
        ('治理总结要点', ['复用', '新增', '重复', '人工', '维护成本']),
    ]:
        check('F19 M4CR 报告包含“%s”' % kw_name, all(k in m4cr_report for k in kws),
              [k for k in kws if k not in m4cr_report])
    check('F20 维护指南更新为 M5A 当前值并保留 R9/M4CR/Content-R7/R8 历史值引用',
          '576,625' in guide and '63,375' in guide and '2026-12-18-2' in guide
          and '567,196' in guide and '72,804' in guide and '2026-12-18-1' in guide
          and '559,866' in guide and '80,134' in guide and '2026-12-17-5' in guide
          and 'js/editor.js' in guide and 'M4CR_CONTENT_GROWTH_REPORT.md' in guide
          and 'Content-R7' in guide and 'Content-R8' in guide and 'Content-R9' in guide)
    check('F21 M5C + G5 集成后当前 117 套且四分片不变',
          len(tests) == 117 and plan['shard_count'] == 4 and len(covered) == 117)

    # Content-R7 交付物与内容增长契约
    r7_report_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r7', 'CONTENT_R7_REPORT.md')
    check('G1 Content-R7 主报告存在', os.path.isfile(r7_report_path))
    if os.path.isfile(r7_report_path):
        r7_report = read('docs/content/robotics-r7/CONTENT_R7_REPORT.md')
        for kw_name, kws in [
            ('新增文章清单', ['新增文章清单', '12 篇']),
            ('新增论文清单与核验', ['新增论文清单', 'Crossref', '30 篇']),
            ('去重与替换说明', ['去重', '替换']),
            ('覆盖与关联变化', ['覆盖', '图谱', '489']),
            ('搜索评测前后对比', ['搜索评测', '58', '12']),
            ('规模与资源变化', ['首屏', '552,142', '2026-12-17-3']),
            ('测试与 CI', ['测试', 'CI', '112']),
            ('未解决与人工审查', ['未解决', '人工审查']),
        ]:
            check('G2 R7 报告包含“%s”' % kw_name, all(k in r7_report for k in kws),
                  [k for k in kws if k not in r7_report])
    r7_eval_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r7', 'search-eval-r7.json')
    r7_eval = read_json('docs/content/robotics-r7/search-eval-r7.json') if os.path.isfile(r7_eval_path) else {}
    check('G3 R7 领域搜索评测集 12 条且全部目标为新增文章',
          len(r7_eval.get('queries', [])) == 12
          and all(q.get('expect') and all(str(x).startswith('post:') for x in q['expect'])
                  for q in r7_eval.get('queries', [])))
    r7_after = read_json('docs/content/robotics-r7/evidence/search-eval-after.json')
    r7_before = read_json('docs/content/robotics-r7/evidence/search-eval-before.json')
    hit_keys = ('status', 'hit1', 'hit3', 'hit5', 'uiHit1', 'uiHit3', 'uiHit5')
    same_hits = (len(r7_before.get('rows', [])) == 58 and len(r7_after.get('rows', [])) == 58
                 and all(all(x.get(k) == y.get(k) for k in hit_keys)
                         for x, y in zip(r7_before['rows'], r7_after['rows'])))
    check('G4 58 条冻结搜索评测 Top-K 命中零退步（逐条状态一致）',
          same_hits and len(r7_after.get('failures', [])) == 0)
    r7_domain_after = read_json('docs/content/robotics-r7/evidence/search-eval-r7-after.json')
    check('G5 12 条 R7 领域搜索评测全部进入 Top-3',
          len(r7_domain_after.get('rows', [])) == 12
          and all(x.get('hit3') is True and x.get('uiHit3') is True
                  for x in r7_domain_after.get('rows', [])))
    aud_after = read_json('docs/content/robotics-r7/evidence/content-audit-after.json')
    check('G6 R7 统一内容审计 0 BLOCKER 且规模与当前基线一致',
          aud_after.get('summary', {}).get('status') == 'PASS'
          and aud_after.get('summary', {}).get('blockers') == 0
          and aud_after.get('baseline', {}).get('posts') == 102
          and aud_after.get('baseline', {}).get('papers') == 242
          and aud_after.get('baseline', {}).get('graphNodes') == 489)
    r7_pages = read_json('data/static-post-pages.json')
    r7_posts = r7_pages.get('posts', []) if isinstance(r7_pages, dict) else r7_pages
    new_ids = [
        'industrial-closed-loop-control-architecture-engineering',
        'industrial-process-system-identification-dynamic-modeling',
        'pid-anti-windup-bumpless-transfer-engineering',
        'adaptive-control-online-parameter-estimation',
        'industrial-mpc-multi-constraint-optimization',
        'data-driven-control-local-gain-estimation',
        'multivariable-decoupling-rga-control',
        'industrial-process-drift-detection-online-compensation',
        'safety-supervisory-control-fault-degradation',
        'iterative-learning-run-to-run-control',
        'soft-sensor-quality-prediction-closed-loop-control',
        'long-term-autonomous-industrial-control-architecture',
    ]
    post_ids = {p.get('id') for p in r7_posts}
    check('G7 12 篇 R7 文章均有正文、静态页与 SPA 映射',
          len(new_ids) == 12 and all(i in post_ids for i in new_ids)
          and all(os.path.isfile(os.path.join(ROOT, 'data', 'posts', i + '.md')) for i in new_ids)
          and all(os.path.isfile(os.path.join(ROOT, 'posts', i + '.html')) for i in new_ids))

    # Content-R8 交付物、搜索与综合案例契约
    r8_report_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r8', 'CONTENT_R8_REPORT.md')
    check('H1 Content-R8 主报告存在', os.path.isfile(r8_report_path))
    if os.path.isfile(r8_report_path):
        r8_report = read('docs/content/robotics-r8/CONTENT_R8_REPORT.md')
        for kw_name, kws in [
            ('新增文章清单', ['新增文章清单', '12 篇']),
            ('新增论文清单与核验', ['新增论文清单', 'Crossref', '30 篇']),
            ('去重与替换说明', ['去重', '替换']),
            ('覆盖与知识关联', ['覆盖', '图谱', '531']),
            ('综合案例与仿真边界', ['综合案例', '合成', '仿真']),
            ('搜索评测前后对比', ['搜索评测', '58', '12']),
            ('规模与资源变化', ['首屏', '559,866', '2026-12-17-5']),
            ('测试与 CI', ['测试', 'CI', '112']),
            ('未解决与人工审查', ['未解决', '人工审查']),
        ]:
            check('H2 R8 报告包含“%s”' % kw_name, all(k in r8_report for k in kws),
                  [k for k in kws if k not in r8_report])
    r8_eval = read_json('docs/content/robotics-r8/search-eval-r8.json')
    check('H3 R8 领域搜索评测集 12 条且全部目标为新增文章',
          len(r8_eval.get('queries', [])) == 12
          and all(q.get('expect') and all(str(x).startswith('post:') for x in q['expect'])
                  for q in r8_eval.get('queries', [])))
    r8_after = read_json('docs/content/robotics-r8/evidence/search-eval-r8-after.json')
    r8_rows = r8_after.get('rows', [])
    check('H4 12 条 R8 领域搜索评测全部有召回且 Top5 100%（UI Top3 100%、internal Top3≥11）',
          len(r8_rows) == 12 and r8_after.get('recall', {}).get('recalled') == 12
          and r8_after.get('recall', {}).get('unrecalled') == 0
          and all(r.get('hit5') is True and r.get('uiHit5') is True for r in r8_rows)
          and all(r.get('uiHit3') is True for r in r8_rows)
          and sum(1 for r in r8_rows if r.get('hit3') is True) >= 11)
    f_before = read_json('docs/content/robotics-r8/evidence/search-eval-before.json')
    f_after = read_json('docs/content/robotics-r8/evidence/search-eval-after.json')
    fb, fa = f_before.get('rows', []), f_after.get('rows', [])
    check('H5 58 条冻结评测 internal Top3/Top5 与 UI Top5 逐条零退步',
          len(fb) == 58 and len(fa) == 58
          and all(x.get('hit3') == y.get('hit3') and x.get('hit5') == y.get('hit5')
                  and x.get('uiHit5') == y.get('uiHit5') for x, y in zip(fb, fa)))
    changed_top1 = [y.get('id') for x, y in zip(fb, fa) if x.get('hit1') != y.get('hit1')]
    q13 = next((y for y in fa if y.get('id') == 'q13'), {})
    q53 = next((y for y in fa if y.get('id') == 'q53'), {})
    diff58 = read_json('docs/content/robotics-r8/evidence/search-diff-58.json')
    check('H6 冻结评测仅 q13 发生 Top1 合理演进且旧总览仍在 Top3（逐条证据保留）',
          changed_top1 == ['q13']
          and q13.get('top', [None])[0] == 'post:predictive-maintenance-decision-risk-cost'
          and 'post:equipment-health-fault-diagnosis-predictive-maintenance' in q13.get('top', [])[:3]
          and q53.get('top', [None])[0] == 'lab:kalman-filter'
          and len(diff58) == 2 and {d.get('id') for d in diff58} == {'q13', 'q53'})
    r7_before_now = read_json('docs/content/robotics-r8/evidence/search-eval-r7-before.json')
    r7_after_now = read_json('docs/content/robotics-r8/evidence/search-eval-r7-after.json')
    check('H7 R7 12 条领域评测在 R8 后逐条 Top-K 命中与排序无变化',
          len(r7_before_now.get('rows', [])) == 12
          and all(all(x.get(k) == y.get(k) for k in hit_keys + ('top', 'uiTop'))
                  for x, y in zip(r7_before_now['rows'], r7_after_now['rows']))
          and read_json('docs/content/robotics-r8/evidence/search-diff-r7.json') == [])
    aud8 = read_json('docs/content/robotics-r8/evidence/content-audit-after.json')
    check('H8 R8 统一内容审计 0 BLOCKER 且规模/告警来源与基线一致',
          aud8.get('summary', {}).get('status') == 'PASS'
          and aud8.get('summary', {}).get('blockers') == 0
          and aud8.get('summary', {}).get('warnings') == 102
          and aud8.get('summary', {}).get('manualReviews') == 4
          and aud8.get('baseline', {}).get('posts') == 114
          and aud8.get('baseline', {}).get('papers') == 272
          and aud8.get('baseline', {}).get('graphNodes') == 531)
    r8_ids = [
        'industrial-equipment-health-management-architecture',
        'multi-sensor-condition-monitoring-health-features',
        'rotating-machinery-vibration-envelope-order-analysis',
        'equipment-health-index-construction-validation',
        'industrial-time-series-anomaly-detection-unsupervised',
        'multi-condition-equipment-health-assessment-baseline',
        'physics-residual-model-fault-diagnosis',
        'data-driven-fault-diagnosis-deep-learning',
        'equipment-degradation-modeling-stochastic-process',
        'remaining-useful-life-prediction-uncertainty',
        'predictive-maintenance-decision-risk-cost',
        'long-term-autonomous-equipment-health-management-case',
    ]
    pages8 = read_json('data/static-post-pages.json')
    posts8 = pages8.get('posts', []) if isinstance(pages8, dict) else pages8
    post_ids8 = {p.get('id') for p in posts8}
    check('H9 12 篇 R8 文章均有正文、静态页与 SPA 映射',
          len(r8_ids) == 12 and all(i in post_ids8 for i in r8_ids)
          and all(os.path.isfile(os.path.join(ROOT, 'data', 'posts', i + '.md')) for i in r8_ids)
          and all(os.path.isfile(os.path.join(ROOT, 'posts', i + '.html')) for i in r8_ids))
    reg_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r8', 'CONTENT_R8_SOURCE_REGISTER.csv')
    with open(reg_path, encoding='utf-8-sig') as f:
        reg_rows = list(csv.DictReader(f))
    papers_js = read('js/papers.js')
    check('H10 R8 30 篇论文登记齐全、身份 DOI 完整且全部进入公开论文投影',
          len(reg_rows) == 30
          and len({r['id'] for r in reg_rows}) == 30
          and all(r.get('doi', '').startswith('10.') and r.get('title') and r.get('year')
                  for r in reg_rows)
          and all(r['id'] in papers_js for r in reg_rows))
    case_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r8', 'case', 'r8_phm_case.py')
    res_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r8', 'case', 'r8_phm_results.json')
    case_ok = False
    if os.path.isfile(case_path) and os.path.isfile(res_path):
        res = read_json('docs/content/robotics-r8/case/r8_phm_results.json')
        agg = res.get('aggregate', {})
        case_ok = ('synthetic' in str(res.get('dataNote', '')).lower()
                   and res.get('settings', {}).get('seeds') == [11, 22, 33, 44, 55]
                   and all(k in agg.get('detection', {}) for k in ('A', 'B', 'C', 'D'))
                   and agg.get('detection', {}).get('D', {}).get('f1', {}).get('mean', 0) > 0.8
                   and agg.get('rul', {}).get('stateSpace', {}).get('mae', {}).get('mean', 0) > 0
                   and 'maintenance' in agg)
    check('H11 R8 综合案例脚本与结果存在（固定 5 种子、A–D 对比、明确合成仿真）', case_ok)
    check('H12 R8 维护演练与资源预算证据通过且正式/合成增量分离',
          read_json('docs/content/robotics-r8/evidence/maintenance-drill.json').get('verdict') == 'PASS'
          and read_json('docs/content/robotics-r8/evidence/resource-budget-after.json').get('status') == 'PASS'
          and st['budget']['firstScreenJsBudgetBytes'] == 640000)
    boundary_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r8', 'case', 'test_r8_phm_boundaries.py')
    proc = subprocess.run([sys.executable, boundary_path], cwd=ROOT, capture_output=True,
                          text=True, encoding='utf-8', errors='replace', timeout=120)
    boundary_out = (proc.stdout or '') + '\n' + (proc.stderr or '')
    check('H13 R8-R 综合案例 12 项独立边界测试全部通过',
          proc.returncode == 0 and 'Ran 12 tests' in boundary_out and 'OK' in boundary_out,
          extra=(boundary_out.strip().splitlines()[-1] if boundary_out.strip() else 'no output'))
    case_res2 = read_json('docs/content/robotics-r8/case/r8_phm_results.json')
    settings2 = case_res2.get('settings', {})
    agg2 = case_res2.get('aggregate', {})
    pooled2 = agg2.get('pooledDetection', {})
    events_ok = True
    try:
        for seed_rec in case_res2.get('perSeed', []):
            for ev in seed_rec.get('faultEvents', []):
                for k in ('event_type', 'start', 'end', 'duration', 'detection_by_method'):
                    events_ok = events_ok and k in ev
                for m in 'ABCD':
                    dm = ev['detection_by_method'][m]
                    if dm['detected']:
                        events_ok = events_ok and ev['start'] <= dm['first_detection_time'] <= ev['end']
                        events_ok = events_ok and dm['detection_delay'] == dm['first_detection_time'] - ev['start']
                    else:
                        events_ok = events_ok and dm['first_detection_time'] is None and dm['detection_delay'] is None
    except Exception:
        events_ok = False
    check('H14 R8-R 案例结果采用统一 0.25/0.10/5 常量并输出事件级与点级分离指标',
          case_res2.get('schemaVersion') == 2
          and settings2.get('faultLabelD') == 0.25
          and settings2.get('hiEvalMinD') == 0.10
          and settings2.get('suddenAnomalyInjectionCycles') == 5
          and 'faultThresholdD' not in settings2
          and all(m in pooled2 for m in 'ABCD')
          and all(k in pooled2['D'] for k in ('tp', 'fp', 'tn', 'fn', 'precision', 'recall', 'f1',
                                              'eventTotal', 'eventDetected', 'eventMissed',
                                              'episodeDetectionRate', 'conditionalDetectionDelayMean',
                                              'unmatchedAlarmEpisodes'))
          and all(et in pooled2['D'].get('eventByType', {})
                  for et in ('degradation', 'sudden_anomaly', 'degradation_with_anomaly'))
          and events_ok)
    evid = read_json('docs/content/robotics-r8/evidence/case-repair-before-after.json')
    repair_md = read('docs/content/robotics-r8/CONTENT_R8R_REPAIR_REPORT.md')
    unchanged = evid.get('unchangedProof', {})
    check('H15 R8-R 修复报告、前后证据与统一常量一致（12 项边界测试、未受影响指标重跑证明）',
          evid.get('constants') == {'faultLabelD': 0.25, 'hiEvalMinD': 0.1,
                                    'suddenAnomalyInjectionCycles': 5}
          and evid.get('boundaryTests', {}).get('cases') == 12
          and evid.get('boundaryTests', {}).get('status') == 'PASS'
          and all(unchanged.get(k) is True for k in (
              'hiAggregateExactEqual', 'rulAggregateExactEqual',
              'maintenanceAggregateExactEqual', 'hiPerSeedAllEqual',
              'rulPerSeedAllEqual', 'maintenancePerSeedAllEqual',
              'calibrationPerSeedAllEqual'))
          and all(s in repair_md for s in ('0.25', '0.10', '5 周期', '事件级',
                                            '边界测试 12/12 PASS', '未检出')))
    ev58_old = read_json('docs/content/robotics-r8/evidence/search-eval-after.json')
    ev58_new = read_json('docs/content/robotics-r8/evidence/search-eval-58-r8r.json')
    evr7_old = read_json('docs/content/robotics-r8/evidence/search-eval-r7-after.json')
    evr7_new = read_json('docs/content/robotics-r8/evidence/search-eval-r7-r8r.json')
    evr8_old = read_json('docs/content/robotics-r8/evidence/search-eval-r8-after.json')
    evr8_new = read_json('docs/content/robotics-r8/evidence/search-eval-r8-r8r.json')
    dom_old = read_json('docs/content/robotics-r8/evidence/search-dom-after.json')
    dom_new = read_json('docs/content/robotics-r8/evidence/search-dom-r8r.json')
    r8_ui_changes = read_json('docs/content/robotics-r8/evidence/search-diff-r8-r8r.json')
    r8_no_regress = True
    for x, y in zip(evr8_old.get('rows', []), evr8_new.get('rows', [])):
        r8_no_regress = (r8_no_regress and x.get('top') == y.get('top')
                         and x.get('status') == y.get('status')
                         and x.get('uiTop', [])[:3] == y.get('uiTop', [])[:3])
    check('H16 R8-R 搜索评测无实质退步（58/R7 逐行一致，R8 internal/Top3 命中不变，DOM 一致）',
          ev58_old.get('rows') == ev58_new.get('rows')
          and ev58_old.get('overall') == ev58_new.get('overall')
          and read_json('docs/content/robotics-r8/evidence/search-diff-58-r8r.json') == []
          and evr7_old.get('rows') == evr7_new.get('rows')
          and evr7_old.get('overall') == evr7_new.get('overall')
          and evr8_old.get('overall') == evr8_new.get('overall')
          and r8_no_regress
          and read_json('docs/content/robotics-r8/evidence/search-diff-r7.json') == []
          and sorted(d.get('id') for d in r8_ui_changes) == ['e02', 'e09']
          and all(set(d.get('changedFields', [])) <= {'uiTop', 'total'}
                  and 'uiTop' in d.get('changedFields', []) for d in r8_ui_changes)
          and dom_old.get('rows') == dom_new.get('rows')
          and dom_old.get('overall') == dom_new.get('overall')
          and dom_old.get('byCategory') == dom_new.get('byCategory'))

    # Content-R9 工业智能调度交付物、综合案例、独立复算与搜索契约
    r9_report_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r9', 'CONTENT_R9_REPORT.md')
    check('I1 Content-R9 主报告存在', os.path.isfile(r9_report_path))
    if os.path.isfile(r9_report_path):
        r9_report = read('docs/content/robotics-r9/CONTENT_R9_REPORT.md')
        for kw_name, kws in [
            ('新增文章清单', ['新增文章清单', '12 篇']),
            ('新增论文清单与核验', ['新增论文清单', 'OpenAlex', '30 篇']),
            ('去重与替换说明', ['去重', '替换']),
            ('仿真物理模型与约束', ['物理模型', '物理约束', '实体载具守恒']),
            ('指标冻结与 A–D 结果', ['指标', '冻结', 'A–D', '合并计数']),
            ('不利场景与失败案例', ['不利场景', '失败案例', 'S7_tight_resources']),
            ('独立复算', ['独立复算', 'verify_r9_results.py']),
            ('搜索变化与证据', ['搜索', '58', '12', '逐条证据']),
            ('规模与资源变化', ['567,196', '72,804', '2026-12-18-1']),
            ('测试与 CI', ['测试', 'CI', '112', '17/17']),
            ('未解决与人工审查', ['未解决', '人工审查']),
        ]:
            check('I2 R9 报告包含“%s”' % kw_name, all(k in r9_report for k in kws),
                  [k for k in kws if k not in r9_report])

    r9_ids = [
        'industrial-production-scheduling-system-architecture',
        'job-shop-flexible-job-shop-modeling',
        'mixed-integer-programming-production-scheduling',
        'cp-sat-constraint-programming-scheduling',
        'real-time-heuristic-production-dispatching',
        'agv-rgv-multi-vehicle-coordination',
        'finite-buffer-production-logistics-optimization',
        'rolling-horizon-dynamic-rescheduling',
        'discrete-event-simulation-production-digital-twin',
        'production-bottleneck-identification-capacity',
        'reinforcement-learning-hybrid-production-scheduling',
        'multi-equipment-production-logistics-scheduling-case',
    ]
    data_src = read('js/data.js')
    nav_src = read('js/tech-navigation.js')
    sd_src = read('js/search-discovery.js')
    pages9 = read_json('data/static-post-pages.json')
    posts9 = pages9.get('posts', []) if isinstance(pages9, dict) else pages9
    post_ids9 = {p.get('id') for p in posts9}
    check('I3 12 篇 R9 文章有正文/静态页/SPA 映射并注册到 industrial-scheduling 系列',
          len(r9_ids) == 12 and all(i in post_ids9 for i in r9_ids)
          and all(os.path.isfile(os.path.join(ROOT, 'data', 'posts', i + '.md')) for i in r9_ids)
          and all(os.path.isfile(os.path.join(ROOT, 'posts', i + '.html')) for i in r9_ids)
          and all(i in data_src for i in r9_ids)
          and '工业智能调度与生产系统优化系列' in data_src
          and "slug: 'industrial-scheduling'" in nav_src
          and '生产调度建模与调度系统' in nav_src
          and '物流协同、动态重调度与生产优化' in nav_src
          and 'rolling-horizon' in sd_src and 'production-scheduling' in sd_src)

    reg9_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r9', 'CONTENT_R9_SOURCE_REGISTER.csv')
    with open(reg9_path, encoding='utf-8-sig') as f:
        reg9_rows = list(csv.DictReader(f))
    pv9 = read_json('docs/content/robotics-r9/evidence/paper-verification.json')
    public_papers = read_json('data/papers/public-papers.json')
    public_ids = {p.get('id') for p in public_papers}
    check('I4 R9 30 篇论文来源登记、DOI/OpenAlex 核验与公开投影齐全',
          len(reg9_rows) == 30 and len({r['id'] for r in reg9_rows}) == 30
          and all(r.get('doi', '').startswith('10.') and r.get('title') and r.get('year') for r in reg9_rows)
          and all(r['id'] in papers_js and r['id'] in public_ids for r in reg9_rows)
          and pv9.get('count') == 30 and len(pv9.get('papers', [])) == 30
          and all(str(p.get('doi', '')).startswith('10.') for p in pv9.get('papers', []))
          and all(p.get('isRetracted') is False for p in pv9.get('papers', []))
          and sum(1 for p in pv9.get('papers', []) if p.get('abstractAvailable')) == 19)

    ms9 = read_json('docs/content/robotics-r9/case/metrics_spec.json')
    check('I5 R9 指标定义在实验前冻结并明确分母/边界/未完成/合并规则',
          ms9.get('specId') == 'R9-SCHEDULING-METRICS-FREEZE-1'
          and ms9.get('frozenAt') == '2026-12-18'
          and ms9.get('dataNature') == 'SYNTHETIC_DISCRETE_EVENT_SIMULATION'
          and ms9.get('seeds') == [101, 202, 303, 404, 505]
          and 'unfinishedRule' in json.dumps(ms9, ensure_ascii=False)
          and 'zeroDenominatorRule' in json.dumps(ms9, ensure_ascii=False)
          and 'physicalConstraints' in ms9 and 'aggregationRules' in ms9
          and len(ms9.get('scenarios', [])) == 7)

    res9 = read_json('docs/content/robotics-r9/case/r9_scheduling_results.json')
    settings9 = res9.get('settings', {})
    all_runs = []
    for sc_name in settings9.get('scenarios', []):
        for st_name in 'ABCD':
            all_runs.extend(res9['scenarios'][sc_name]['strategies'][st_name]['perSeed'])
    check('I6 R9 综合案例 140 次运行、固定 5 种子×7 场景×4 策略且 0 物理约束违规',
          res9.get('totalRuns') == 140 and len(all_runs) == 140
          and settings9.get('seeds') == [101, 202, 303, 404, 505]
          and len(settings9.get('scenarios', [])) == 7
          and res9.get('totalConstraintViolations') == 0
          and all(x.get('constraintViolations') == 0 for x in all_runs)
          and 'SYNTHETIC' in str(res9.get('dataNote', '')).upper()
          and all(st in res9.get('overallByStrategy', {}) for st in 'ABCD'))
    d_runs = [x for x in all_runs if x.get('strategy') == 'D']
    d_opt = {
        'calls': sum(x['optimizerCalls'] for x in d_runs),
        'optimal': sum(x['optimizerOptimalCalls'] for x in d_runs),
        'feasible': sum(x['optimizerFeasibleCalls'] for x in d_runs),
        'timeouts': sum(x['optimizerTimeouts'] for x in d_runs),
        'infeasible': sum(x['optimizerInfeasible'] for x in d_runs),
        'fallbacks': sum(x['optimizerFallbackCount'] for x in d_runs),
    }
    check('I7 D 策略求解状态可复算且超时/不可行回退计数与运行记录一致',
          len(d_runs) == 35
          and d_opt == {'calls': 34434, 'optimal': 32553, 'feasible': 1012,
                        'timeouts': 0, 'infeasible': 869, 'fallbacks': 869}
          and res9['overallByStrategy']['D']['pooled']['optimizerFallbackCount'] == 869)

    prod9 = {st: res9['overallByStrategy'][st]['perSeedSummary']['completedProduction']['mean'] for st in 'ABCD'}
    s7 = res9['scenarios']['S7_tight_resources']
    s4 = res9['scenarios']['S4_stacker_degraded']
    check('I8 A–D 汇总结果与修复后真实结论一致（D 非全面最优：S4 C>D、S7 A>C>B>D）',
          abs(prod9['A'] - 1707.6285714285714) < 1e-6
          and abs(prod9['B'] - 1894.857142857143) < 1e-6
          and abs(prod9['C'] - 1914.142857142857) < 1e-6
          and abs(prod9['D'] - 1917.0285714285715) < 1e-6
          and s4['strategies']['C']['perSeedSummary']['completedProduction']['mean'] >
              s4['strategies']['D']['perSeedSummary']['completedProduction']['mean']
          and s7['strategies']['A']['perSeedSummary']['completedProduction']['mean'] >
              s7['strategies']['C']['perSeedSummary']['completedProduction']['mean'] >
              s7['strategies']['B']['perSeedSummary']['completedProduction']['mean'] >
              s7['strategies']['D']['perSeedSummary']['completedProduction']['mean']
          and s7['deltasVsA']['D']['throughputRelativePct'] < 0
          and s7['deltasVsA']['D']['pairedProductionWinsTiesLosses'] == [0, 0, 5])

    recompute_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r9', 'case', 'verify_r9_results.py')
    rec = subprocess.run([sys.executable, recompute_path], cwd=ROOT, capture_output=True,
                         text=True, encoding='utf-8', errors='replace', timeout=120)
    rec_ev = read_json('docs/content/robotics-r9/evidence/independent-recompute.json')
    check('I9 综合案例关键指标独立复算通过（均值/标准差/合并分子分母/相对百分比与百分点）',
          rec.returncode == 0 and rec_ev.get('passed') is True
          and rec_ev.get('failures') == [] and rec_ev.get('totalConstraintViolations') == 0
          and rec_ev.get('s7DvsA', {}).get('pairedWinsTiesLosses') == [0, 0, 5])

    boundary9_path = os.path.join(ROOT, 'docs', 'content', 'robotics-r9', 'case', 'test_r9_scheduling_boundaries.py')
    proc9 = subprocess.run([sys.executable, boundary9_path], cwd=ROOT, capture_output=True,
                           text=True, encoding='utf-8', errors='replace', timeout=180)
    boundary9_out = (proc9.stdout or '') + '\n' + (proc9.stderr or '')
    check('I10 R9 综合案例 17 项独立边界测试全部通过',
          proc9.returncode == 0 and 'Ran 17 tests' in boundary9_out and 'OK' in boundary9_out,
          extra=(boundary9_out.strip().splitlines()[-1] if boundary9_out.strip() else 'no output'))

    r9_eval = read_json('docs/content/robotics-r9/search-eval-r9.json')
    r9_after = read_json('docs/content/robotics-r9/evidence/search-eval-r9-r9.json')
    r9_rows = r9_after.get('rows', [])
    check('I11 R9 领域搜索评测 12 条（中英/缩写/混合）全部召回且 Top5 100%',
          len(r9_eval.get('queries', [])) == 12
          and all(q.get('expect') and all(str(x).startswith(('post:', 'series:')) for x in q['expect'])
                  for q in r9_eval.get('queries', []))
          and len(r9_rows) == 12 and r9_after.get('recall', {}).get('recalled') == 12
          and r9_after.get('recall', {}).get('unrecalled') == 0
          and all(r.get('hit5') is True and r.get('uiHit5') is True for r in r9_rows)
          and sum(1 for r in r9_rows if r.get('hit3') is True) >= 11
          and sum(1 for r in r9_rows if r.get('uiHit3') is True) >= 10)
    dom9 = read_json('docs/content/robotics-r9/evidence/search-dom-r9.json')
    dom9_diff = read_json('docs/content/robotics-r9/evidence/search-dom-diff.json')
    check('I12 R9 真实浏览器 DOM 搜索评测无重复/空结果正确且仅 q33/q36 更相关新专题接替 Top1',
          dom9.get('duplicates') == {'default': 0, 'viewport': 0, 'expanded': 0}
          and dom9.get('noResult', {}).get('passed') == 2
          and dom9['overall']['default']['top3'] == 0.9107
          and dom9['overall']['default']['top5'] == 0.9821
          and sorted(d.get('id') for d in dom9_diff.get('rowChanges', [])) == ['q33', 'q36']
          and all(any(r.get(k) is True for k in ('defaultTop3', 'defaultTop5'))
                  for r in dom9.get('rows', [])
                  if r.get('id') in ('q33', 'q36')))

    e58_base = read_json('docs/content/robotics-r8/evidence/search-eval-58-r8r.json')
    e58_now = read_json('docs/content/robotics-r9/evidence/search-eval-58-r9.json')
    no_regress58 = (len(e58_base.get('rows', [])) == 58 and len(e58_now.get('rows', [])) == 58
                    and all(x.get('hit3') == y.get('hit3') and x.get('hit5') == y.get('hit5')
                            and x.get('uiHit3') == y.get('uiHit3') and x.get('uiHit5') == y.get('uiHit5')
                            and x.get('legacyHit3') == y.get('legacyHit3')
                            and x.get('legacyHit5') == y.get('legacyHit5')
                            for x, y in zip(e58_base['rows'], e58_now['rows'])))
    changed_top1_58 = [y.get('id') for x, y in zip(e58_base['rows'], e58_now['rows'])
                       if x.get('hit1') != y.get('hit1')]
    q33 = next((y for y in e58_now['rows'] if y.get('id') == 'q33'), {})
    q36 = next((y for y in e58_now['rows'] if y.get('id') == 'q36'), {})
    diff58_r9 = read_json('docs/content/robotics-r9/evidence/search-diff-58.json')
    check('I13 58 条冻结评测 Top3/Top5 与 UI 零退步；q33/q36 Top1 由更相关新专题接替且旧目标仍在 Top3',
          no_regress58
          and sorted(changed_top1_58) == ['q33', 'q36']
          and q33.get('top', [None])[0] == 'post:agv-rgv-multi-vehicle-coordination'
          and 'lab:agv-scheduling' in q33.get('top', [])[:3]
          and q36.get('top', [None])[0] == 'post:agv-rgv-multi-vehicle-coordination'
          and 'lab:agv-scheduling' in q36.get('top', [])[:3]
          and len(diff58_r9.get('rowChanges', [])) >= 2
          and {'q33', 'q36'} <= {d.get('id') for d in diff58_r9.get('rowChanges', [])})

    e7_base = read_json('docs/content/robotics-r8/evidence/search-eval-r7-r8r.json')
    e7_now = read_json('docs/content/robotics-r9/evidence/search-eval-r7-r9.json')
    e8_base = read_json('docs/content/robotics-r8/evidence/search-eval-r8-r8r.json')
    e8_now = read_json('docs/content/robotics-r9/evidence/search-eval-r8-r9.json')
    check('I14 R7/R8 领域评测指标无实质退步（R7 Top-K 命中不变，R8 命中/Top 逐行一致）',
          e7_base.get('overall') == e7_now.get('overall')
          and len(e7_base.get('rows', [])) == 12 and len(e7_now.get('rows', [])) == 12
          and all(all(x.get(k) == y.get(k) for k in ('status', 'hit1', 'hit3', 'hit5', 'uiHit1', 'uiHit3', 'uiHit5'))
                  for x, y in zip(e7_base['rows'], e7_now['rows']))
          and e8_base.get('overall') == e8_now.get('overall')
          and len(e8_base.get('rows', [])) == 12
          and all(all(x.get(k) == y.get(k) for k in ('status', 'hit1', 'hit3', 'hit5', 'uiHit1', 'uiHit3', 'uiHit5',
                                                     'legacyHit1', 'legacyHit3', 'legacyHit5', 'top', 'uiTop'))
                  for x, y in zip(e8_base['rows'], e8_now['rows']))
          and read_json('docs/content/robotics-r9/evidence/search-diff-r8.json').get('rowChanges') == [])

    aud9 = read_json('docs/content/robotics-r9/evidence/content-audit-after.json')
    budget9 = read_json('docs/content/robotics-r9/evidence/resource-budget-after.json')
    drill9 = read_json('docs/content/robotics-r9/evidence/maintenance-drill.json')
    perf9 = read_json('docs/content/robotics-r9/evidence/performance-baseline.json')
    check('I15 R9 内容审计 0 BLOCKER、资源预算通过、维护演练 PASS 且正式/合成增量分离',
          aud9.get('summary', {}).get('status') == 'PASS'
          and aud9.get('summary', {}).get('blockers') == 0
          and aud9.get('summary', {}).get('warnings') == 113
          and aud9.get('baseline', {}).get('graphIsolated') == 147
          and budget9.get('status') == 'PASS'
          and budget9.get('budget', {}).get('firstScreenJsBytes') == 567196
          and drill9.get('verdict') == 'PASS'
          and drill9.get('simulatedAdditions', {}).get('posts') == 12
          and drill9.get('simulatedAdditions', {}).get('papers') == 30
          and drill9.get('simulation', {}).get('delta') == {'posts': 12, 'papers': 30, 'graphNodes': 42,
                                                            'staticPages': 12, 'sitemap': 12}
          and drill9.get('simulation', {}).get('after', {}).get('baseline', {}).get('firstScreenJsBytes') == 572524
          and drill9.get('formalContent', {}).get('unchanged') is True
          and drill9.get('faultInjection', {}).get('detected') == 10
          and perf9.get('structural', {}).get('firstScreen', {}).get('jsBytes') == 567196)

    ev9_dir = os.path.join(ROOT, 'docs', 'content', 'robotics-r9', 'evidence')
    req_r9_ev = ['content-audit-after.json', 'resource-budget-after.json', 'maintenance-drill.json',
                 'maintenance-drill.md', 'performance-baseline.json', 'performance-baseline.csv',
                 'paper-verification.json', 'independent-recompute.json',
                 'search-eval-58-r9.json', 'search-eval-r7-r9.json', 'search-eval-r8-r9.json',
                 'search-eval-r9-r9.json', 'search-diff-58.json', 'search-diff-r7.json',
                 'search-diff-r8.json', 'search-dom-r9.json', 'search-dom-diff.json']
    missing_r9_ev = [x for x in req_r9_ev if not os.path.isfile(os.path.join(ev9_dir, x))]
    check('I16 R9 交付证据文件齐全（审计/预算/演练/性能/论文核验/独立复算/搜索/浏览器 DOM）',
          not missing_r9_ev, missing_r9_ev[:5])
    check('I17 Content-R9 时 112 套，M5A 113 套，M5B 114 套，M5B-R3 115 套，M5C 116 套，G5 新增 g3-quality-regression 后 117 套，四分片不变',
          len(tests) == 117 and plan['shard_count'] == 4 and len(covered) == 117
          and 'maintenance-governance' in covered and 'csp-security' in covered and 'version-handoff' in covered and 'publishing-boundary' in covered and 'g3-quality-regression' in covered)

    # ------------------------------------------------------------ J M5A 交付物与契约
    m5a_report_path = os.path.join(ROOT, 'docs', 'maintenance', 'M5A_RUNTIME_RELIABILITY_REPORT.md')
    m5a_matrix_path = os.path.join(ROOT, 'docs', 'maintenance', 'M5A_TEST_MATRIX.csv')
    check('J1 M5A 主报告与测试矩阵存在', os.path.isfile(m5a_report_path) and os.path.isfile(m5a_matrix_path))
    if os.path.isfile(m5a_report_path):
        m5a_report = open(m5a_report_path, encoding='utf-8').read()
        check('J2 M5A 报告覆盖 M5A-1..M5A-5、修复前复现、方案选择、状态转换、安全与未解决风险',
              all(k in m5a_report for k in ('M5A-1', 'M5A-2', 'M5A-3', 'M5A-4', 'M5A-5',
                                            '修复前真实浏览器复现', '方案选择依据', '状态转换图',
                                            'safeDecodeURIComponent', 'safeExternalUrl',
                                            'offlineHomeHref', '未解决事项与风险说明')),
              [k for k in ('M5A-1', 'M5A-2', 'M5A-3', 'M5A-4', 'M5A-5', '状态转换图') if k not in m5a_report])
    if os.path.isfile(m5a_matrix_path):
        with open(m5a_matrix_path, encoding='utf-8', newline='') as f:
            m5a_rows = list(csv.DictReader(f))
        m5a_text = '\n'.join('|'.join(r.values()) for r in m5a_rows)
        check('J3 M5A 测试矩阵覆盖双版本/多标签页/草稿保留/非法路由/恶意外链/离线首页与远程 CI',
              len(m5a_rows) >= 20 and all(k in m5a_text for k in (
                  '双版本', '多标签页', '草稿', '非法路由', '外部链接', '离线', 'CI')),
              len(m5a_rows))
    m5a_ev_dir = os.path.join(ROOT, 'docs', 'maintenance', 'm5a-reliability')
    req_m5a_ev = ['repro_before_fix.js', 'before-fix-repro.json', 'before-fix-repro.log',
                  'before-fix-sw-mixed.png', 'runtime-reliability.log',
                  'content-audit-after.json', 'resource-budget-after.json',
                  'sw-baseline.json', 'resource-baseline.json',
                  'maintenance-drill.json', 'maintenance-drill.md', 'static-posts-check.log',
                  'search-eval-58-m5a.json', 'search-eval-r7-m5a.json',
                  'search-eval-r8-m5a.json', 'search-eval-r9-m5a.json',
                  'search-dom-58-m5a.json', 'search-compare-m5a.json',
                  'readme-stats-check.json', 'shard-plan.json']
    missing_m5a_ev = [x for x in req_m5a_ev if not os.path.isfile(os.path.join(m5a_ev_dir, x))]
    check('J4 M5A 证据目录齐全（修复前复现/浏览器日志/审计/预算/基线/演练/搜索/README/分片）',
          not missing_m5a_ev, missing_m5a_ev[:5])
    r_m5a = subprocess.run([sys.executable, os.path.join(SCRIPTS, 'check_readme_stats.py'), '--check'],
                           cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
    check('J5 README 内容统计一致性检查通过（5/5）',
          r_m5a.returncode == 0 and 'README_STATS: PASS (5/5)' in (r_m5a.stdout or ''))
    check('J6 维护指南包含 SW 发布更新流程、版本一致性、路由错误、外链安全与 M5B–M5E 待办',
          all(k in guide for k in ('发布与更新流程', '版本一致性契约', '路由错误处理契约',
                                   '外部链接安全契约', 'M5B–M5E', 'offlineHomeHref',
                                   'safeDecodeURIComponent', 'safeExternalUrl')))
    if os.path.isfile(os.path.join(m5a_ev_dir, 'sw-baseline.json')):
        m5a_sw = read_json('docs/maintenance/m5a-reliability/sw-baseline.json')
        gov_sw = read_json('docs/maintenance/m4c-governance/sw-baseline.json')
        check('J7 M5A 历史 SW 基线副本保留 2026-12-18-2，治理基线已同步到 Content-R11-R1 2026-12-28-1',
              m5a_sw.get('cacheVersion') == '2026-12-18-2'
              and m5a_sw.get('assetDigest') != gov_sw.get('assetDigest')
              and gov_sw.get('cacheVersion') == '2026-12-28-1'
              and gov_sw.get('assetDigest') == st['sw']['assetDigest']['digest'])

    # ------------------------------------------------------------ K M5B 前端安全交付物与契约
    m5b_report_path = os.path.join(ROOT, 'docs', 'maintenance', 'M5B_FRONTEND_SECURITY_REPORT.md')
    m5b_matrix_path = os.path.join(ROOT, 'docs', 'maintenance', 'M5B_TEST_MATRIX.csv')
    check('K1 M5B 主报告与测试矩阵存在', os.path.isfile(m5b_report_path) and os.path.isfile(m5b_matrix_path))
    if os.path.isfile(m5b_report_path):
        m5b_report = read('docs/maintenance/M5B_FRONTEND_SECURITY_REPORT.md')
        m5b_kws = ['动态执行点', 'CSP Report-Only', 'CSP 违规矩阵', '正式 CSP', 'DOM 安全',
                   '性能与资源预算', '已知限制', 'GitHub Pages', 'frame-ancestors', 'unsafe-eval',
                   'unsafe-inline', '143 页', 'M5B_PR_READY', 'csp-security', '49/49', '64/64']
        check('K2 M5B 报告覆盖动态执行审计/CSP 矩阵/Report-Only/正式策略/DOM/预算/限制/验收标记',
              all(k in m5b_report for k in m5b_kws),
              [k for k in m5b_kws if k not in m5b_report])
    m5b_ev_dir = os.path.join(ROOT, 'docs', 'maintenance', 'm5b-security')
    req_m5b_ev = ['dynamic-execution-audit.csv', 'csp-violation-matrix.csv', 'formal-csp.txt',
                  'csp-report-only-baseline.json', 'csp-report-only-baseline.log',
                  'csp-security.log', 'runtime-reliability.log',
                  'full-regression-summary.json', 'full-regression-summary.md',
                  'content-audit-after.json', 'resource-budget-after.json',
                  'resource-baseline.json', 'sw-baseline.json',
                  'maintenance-drill.json', 'maintenance-drill.md',
                  'search-compare-m5b.json', 'readme-stats-check.json', 'shard-plan.json']
    missing_m5b_ev = [x for x in req_m5b_ev if not os.path.isfile(os.path.join(m5b_ev_dir, x))]
    check('K3 M5B 证据目录齐全（审计/CSP 矩阵/基线/日志/回归/审计/预算/SW/演练/搜索/README/分片）',
          not missing_m5b_ev, missing_m5b_ev[:6])
    if os.path.isfile(os.path.join(m5b_ev_dir, 'csp-report-only-baseline.json')):
        ro = read_json('docs/maintenance/m5b-security/csp-report-only-baseline.json')
        idx_html = read('index.html')
        mm = re.search(r'<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"', idx_html)
        idx_policy = mm.group(1) if mm else ''
        check('K4 Report-Only 基线 13 场景 0 违规/0 上报/0 异常且策略与 index.html 正式 meta 一致',
              ro.get('scenarioCount') == 13
              and ro.get('totals') == {'pageViolations': 0, 'serverReports': 0, 'errors': 0}
              and ro.get('policy') == idx_policy
              and len(ro.get('scenarios', [])) == 13,
              ro.get('totals'))
    dyn = read('docs/maintenance/m5b-security/dynamic-execution-audit.csv') if os.path.isfile(
        os.path.join(m5b_ev_dir, 'dynamic-execution-audit.csv')) else ''
    check('K5 动态执行审计覆盖 D1-D9（D1 eval/D2 new Function/编辑器展示/可信实验室/可信加载）',
          all(k in dyn for k in ('D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9',
                                 'dataReady', 'parsePostsSource', '可信实验室代码', '代码编辑器展示文本')))
    js_files = sorted(f for f in os.listdir(os.path.join(ROOT, 'js')) if f.endswith('.js'))
    bad_dyn = []
    for f in js_files:
        src = read('js/' + f)
        if re.search(r'\beval\s*\(|new\s+Function\b|setTimeout\s*\(\s*["\'`]|setInterval\s*\(\s*["\'`]', src):
            bad_dyn.append(f)
    check('K6 42 个第一方 JS 无 eval/new Function/字符串定时器且 csp-security 实际 49 项检查',
          len(js_files) == 42 and not bad_dyn
          and len(re.findall(r"\bcheck\('", read('tests/browser/csp-security.spec.js'))) == 49,
          (len(js_files), bad_dyn[:3]))
    csp_src = read('tests/browser/csp-security.spec.js')
    formal = read('docs/maintenance/m5b-security/formal-csp.txt')
    check('K7 正式 CSP 文本与页面模板/安全专项一致，离线兜底 CSP 与 sw.js 一致',
          "default-src 'self'; script-src 'self' https://giscus.app" in idx_html
          and "default-src 'self'; script-src 'self' https://giscus.app" in formal
          and "style-src 'self' https://giscus.app" in formal
          and "img-src 'self' data: blob: https:" in formal
          and "object-src 'none'" in formal and "base-uri 'self'" in formal
          and "form-action 'self'" in formal and 'manifest-src' in formal
          and r"default-src \'none\'; style-src \'self\'; base-uri \'none\'; form-action \'none\'" in read('sw.js')
          and 'S5 SW 离线兜底页使用独立严格 CSP' in csp_src
          and 'default-src' in csp_src and 'style-src' in csp_src,
          'formal-csp/sw/spec alignment')
    m5b_m = read('docs/maintenance/M5B_TEST_MATRIX.csv')
    check('K8 M5B 测试矩阵覆盖动态执行/Report-Only/CSP 阻断/DOM 恶意输入/离线/回归且状态 PASS',
          m5b_m.count('PASS') >= 20 and all(k in m5b_m for k in (
              '动态执行消除', 'Report-Only', 'CSP 真实阻断', 'Markdown', 'DOMPurify', 'Unicode',
              '图谱节点', 'Giscus', 'M5A 运行可靠性', '资源预算', '维护治理')))

    # ------------------------------------------------------------ L M5B-R3 版本交接交付物与契约
    r3_report_path = os.path.join(ROOT, 'docs', 'maintenance', 'M5B_R3_VERSION_HANDOFF_REPORT.md')
    r3_ev_dir = os.path.join(ROOT, 'docs', 'maintenance', 'm5b-r3')
    check('L1 M5B-R3 主报告存在', os.path.isfile(r3_report_path))
    if os.path.isfile(r3_report_path):
        r3_report = read('docs/maintenance/M5B_R3_VERSION_HANDOFF_REPORT.md')
        r3_kws = ['修复根因', '文件变更', '复现证据', '测试数量', 'CI 链接', 'M5A → M5B',
                  '首次手动刷新', '503', 'version-handoff', '41/41', '64/64', '49/49',
                  '591,232', '48,768', '2026-12-22-1', 'M5B_R3_ACCEPTED', '已知限制']
        check('L2 M5B-R3 报告覆盖根因/文件/复现/测试/预算/CI/限制与验收标记',
              all(k in r3_report for k in r3_kws), [k for k in r3_kws if k not in r3_report])
    r3_ev_files = ['sw-baseline.json', 'resource-baseline.json', 'resource-budget-check.json',
                   'version-handoff.log', 'runtime-reliability.log', 'csp-security.log',
                   'm5b-r3-event-timeline.json', 'full-regression-summary.json',
                   'content-audit-after.json', 'resource-budget-after.json',
                   'search-compare-r3.json', 'readme-stats-check.json', 'shard-plan.json']
    missing_r3_ev = [x for x in r3_ev_files if not os.path.isfile(os.path.join(r3_ev_dir, x))]
    check('L3 M5B-R3 证据目录齐全（SW/预算/日志/时序/回归/搜索/分片）', not missing_r3_ev, missing_r3_ev[:5])
    r3_sw = read_json('docs/maintenance/m5b-r3/sw-baseline.json') if os.path.isfile(os.path.join(r3_ev_dir, 'sw-baseline.json')) else {}
    m5b_hist_sw = read_json('docs/maintenance/m5b-security/sw-baseline.json')
    check('L4 G5 版本契约一致且 M5A/M5B/M5B-R3 历史 SW 基线保留',
          r3_sw.get('cacheVersion') == '2026-12-22-1'
          and "const APP_VERSION = '2026-12-28-1'" in app_src
          and m5b_hist_sw.get('cacheVersion') == '2026-12-21-1'
          and m5a_sw.get('cacheVersion') == '2026-12-18-2'
          and gov_sw.get('assetDigest') == st['sw']['assetDigest']['digest'])
    r3_spec = read('tests/browser/version-handoff.spec.js')
    check('L5 M5B-R3 version-handoff 正式注册且覆盖 41 项真实浏览器断言',
          'version-handoff' in names and 'version-handoff' in rt.GROUPS.get('browser', [])
          and len(re.findall(r"\bcheck\('", r3_spec)) == 41
          and 'b65c962ff111f59ec42c7ba28b56e776657d773e' in r3_spec
          and 'archive' in r3_spec)

    # ------------------------------------------------------------ N M5C 发布边界与公开文件治理
    import pages_publish_artifact as ppa
    import audit_publishing_boundary as apb
    import verify_pages_tar as vpt

    m5c_report_path = os.path.join(ROOT, 'docs', 'maintenance', 'M5C_PUBLISHING_BOUNDARY_REPORT.md')
    m5c_ev_dir = os.path.join(ROOT, 'docs', 'maintenance', 'm5c-publishing')
    check('N1 M5C 主报告存在', os.path.isfile(m5c_report_path))
    if os.path.isfile(m5c_report_path):
        m5c_report = read('docs/maintenance/M5C_PUBLISHING_BOUNDARY_REPORT.md')
        m5c_kws = ['GitHub Pages', 'legacy', '来源', '真实 HTTP', '白名单', '默认拒绝', '脱敏',
                   '分类', '331', '8,394,309', '516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2',
                   '116', '38/38', '591,232', '640,000', '48,768', 'M5C_PR_READY',
                   'M5C_PRODUCTION_PENDING', 'M5C-R', 'include-hidden-files',
                   '330', '5b7647d2f0f2236f4dda1cb8087155eb61daa4e1e3126049c989cdb30920778d',
                   'pages-tar-verification.json', '离线部署验收通过', '生产发布边界尚未生效',
                   'CI 链接', '已知限制']
        check('N2 M5C 报告覆盖 Pages 机制/公开范围/审计/白名单/回归/CI/限制与验收标记',
              all(k in m5c_report for k in m5c_kws), [k for k in m5c_kws if k not in m5c_report])

    m5c_ev_files = ['pages-settings.json', 'live-pages-http-probe.json', 'live-exposure-summary.json',
                    'tracked-files-classification.csv', 'sensitive-scan.json', 'artifact-manifest.json',
                    'artifact-determinism.json', 'publishing-boundary-test.log', 'static-checks.log',
                    'sitemap-order-idempotency.log', 'static-posts-seo.log', 'full-regression-summary.json',
                    'content-audit.json', 'resource-budget.json', 'readme-stats-check.json',
                    'shard-plan.json', 'csp-security.log', 'runtime-reliability.log',
                    'version-handoff.log', 'search-compare-m5c.json', 'ci-runs.json',
                    'pages-tar-verification.json', 'pages-tar-verification.log']
    missing_m5c_ev = [x for x in m5c_ev_files if not os.path.isfile(os.path.join(m5c_ev_dir, x))]
    check('N3 M5C 证据目录齐全（Pages 基线/HTTP 探测/脱敏扫描/产物/回归/分片/日志/CI）',
          not missing_m5c_ev, missing_m5c_ev[:6])

    policy = read_json('scripts/pages_publish_policy.json')
    policy_deny_prefixes = set(policy.get('denyPrefixes', []))
    policy_deny_exact = set(policy.get('denyExact', []))
    policy_explicit = [x.get('path') for x in policy.get('explicitFiles', []) if isinstance(x, dict)]
    gen_cfg = policy.get('generatedContent', {})
    check('N4 发布策略为默认拒绝白名单（根文件/显式运行时/生成器清单；tests/scripts/docs/.github 等拒绝）',
          policy.get('sitePath') == '/blog/'
          and set(policy.get('rootFiles', [])) == set(
              ['.nojekyll', '404.html', 'feed.xml', 'index.html', 'manifest.json',
               'robots.txt', 'sitemap.xml', 'sw.js'])
          and all(p in policy_deny_prefixes for p in ('.git/', '.github/', 'tests/', 'scripts/', 'docs/', 'node_modules/'))
          and all(p in policy_deny_exact for p in ('README.md', 'package.json', 'package-lock.json',
                                                   'gen_notes_pages.js', 'gen_post_pages.js'))
          and gen_cfg.get('posts', {}).get('manifest') == 'data/static-post-pages.json'
          and gen_cfg.get('bodies', {}).get('manifest') == 'data/posts/manifest.json'
          and gen_cfg.get('notes', {}).get('module') == 'js/note-slugs.js'
          and len(policy_explicit) == 56
          and all(not any(p.startswith(pref) for pref in policy_deny_prefixes) for p in policy_explicit),
          (len(policy_explicit), len(policy.get('rootFiles', []))))

    m5c_manifest = read_json('docs/maintenance/m5c-publishing/artifact-manifest.json')
    m5c_det = read_json('docs/maintenance/m5c-publishing/artifact-determinism.json')
    rec_sum = m5c_manifest.get('summary', {})
    rec_files = m5c_manifest.get('files', [])
    rec_paths = set(f.get('path') for f in rec_files)
    closure = m5c_manifest.get('closure', {})
    det_ok = (m5c_det.get('ok') is True and m5c_det.get('fileCount') == rec_sum.get('fileCount')
              and m5c_det.get('totalBytes') == rec_sum.get('totalBytes')
              and m5c_det.get('treeDigest') == rec_sum.get('treeDigest'))
    check('N5 构建产物清单为 331 文件 / 8,394,309 B / 固定 treeDigest 且双次构建可复现',
          rec_sum.get('fileCount') == 331 and rec_sum.get('totalBytes') == 8394309
          and rec_sum.get('treeDigest') == '516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2'
          and det_ok and len(rec_files) == 331
          and not any(p.startswith(('.git/', '.github/', 'tests/', 'scripts/', 'docs/', 'node_modules/'))
                      for p in rec_paths)
          and not (rec_paths & {'README.md', 'package.json', 'package-lock.json',
                                'gen_notes_pages.js', 'gen_post_pages.js', 'data/static-post-pages.json',
                                'data/posts/manifest.json'})
          and m5c_manifest.get('policySha256') == ppa._sha256_file(os.path.join(SCRIPTS, 'pages_publish_policy.json'))
          and closure.get('missingReferences') == 0
          and closure.get('htmlPages') == 143 and closure.get('sitemapUrls') == 143
          and closure.get('feedInternalLinks') == 127
          and closure.get('versionContract') == {'appVersion': '2026-12-22-1',
                                                 'cacheVersion': '2026-12-22-1', 'consistent': True}
          and closure.get('firstScreenJs', {}).get('bytes') == 591232
          and closure.get('firstScreenJs', {}).get('budgetBytes') == 640000
          and closure.get('firstScreenJs', {}).get('headroomBytes') == 48768
          and m5c_manifest.get('categories', {}).get('static-post-page', {}).get('count') == 126
          and m5c_manifest.get('categories', {}).get('post-body', {}).get('count') == 126
          and m5c_manifest.get('categories', {}).get('static-note-page', {}).get('count') == 14)

    m5c_audit_ev = read_json('docs/maintenance/m5c-publishing/sensitive-scan.json')
    m5c_sum = m5c_audit_ev.get('summary', {})
    m5c_gate = m5c_audit_ev.get('gate', {})
    m5c_art_scan = m5c_audit_ev.get('artifactScan', {})
    with open(os.path.join(m5c_ev_dir, 'tracked-files-classification.csv'), encoding='utf-8', newline='') as f:
        m5c_rows = list(csv.DictReader(f))
    m5c_audit_ok = (
        m5c_gate.get('ok') is True and m5c_sum.get('secretRuleOccurrences') == 0
        and m5c_gate.get('artifactBlockers') == 0
        and m5c_sum.get('localPathInProposedArtifactOccurrences') == 0
        and m5c_sum.get('categoryFiles', {}).get('1') == 0
        and m5c_sum.get('categoryFiles', {}).get('2') == 0
        and m5c_sum.get('categoryFiles', {}).get('3', 0) > 0
        and m5c_sum.get('categoryFiles', {}).get('4', 0) > 0
        and m5c_sum.get('categoryFiles', {}).get('5', 0) >= 3
        and m5c_art_scan.get('ok') is True and m5c_art_scan.get('fileCount') == 331
        and m5c_art_scan.get('treeDigest') == rec_sum.get('treeDigest')
        and not m5c_art_scan.get('unexpectedFiles') and not m5c_art_scan.get('missingFiles')
        and all(w.get('kind') == 'network' for w in m5c_art_scan.get('warnings', []))
        and len(m5c_rows) == m5c_sum.get('trackedFiles')
        and all(r.get('classification') in ('none', '3', '4', '5') for r in m5c_rows))
    check('N6 脱敏审计 0 真实凭据、分类 1/2 为空、产物 0 阻断/0 未知/0 缺失且 CSV 覆盖全部跟踪文件',
          m5c_audit_ok,
          (m5c_sum.get('trackedFiles'), m5c_sum.get('categoryFiles'),
           m5c_sum.get('secretRuleOccurrences'), m5c_art_scan.get('blockers')))

    m5c_tmp = tempfile.mkdtemp(prefix='m5c-test68-artifact-')
    try:
        m5c_site = os.path.join(m5c_tmp, 'site')
        det_live = ppa.check_reproducible(ROOT)
        fresh_manifest = ppa.build_artifact(ROOT, m5c_site)
        fresh_sum = fresh_manifest.get('summary', {})
        fresh_files = fresh_manifest.get('files', [])
        fresh_paths = set(f.get('path') for f in fresh_files)
        fc = fresh_manifest.get('closure', {})
        fs_js = fc.get('firstScreenJs', {})
        vc = fc.get('versionContract', {})
        fresh_scan = apb.scan_artifact(m5c_site, ROOT)
        live_scan, _live_allowed = apb.scan_tracked(ROOT)
        live_ok = (det_live.get('ok') is True
                   and det_live.get('fileCount') == fresh_sum.get('fileCount')
                   and fresh_sum.get('fileCount', 0) >= 331
                   and det_live.get('totalBytes') == fresh_sum.get('totalBytes')
                   and fresh_sum.get('totalBytes', 0) > 0
                   and det_live.get('treeDigest') == fresh_sum.get('treeDigest')
                   and bool(fresh_sum.get('treeDigest'))
                   and {'.nojekyll', 'index.html', '404.html', 'sw.js', 'sitemap.xml', 'feed.xml'}.issubset(fresh_paths)
                   and fc.get('missingReferences') == 0
                   and fc.get('htmlPages') == fc.get('sitemapUrls')
                   and fc.get('htmlPages', 0) >= 143
                   and fc.get('feedInternalLinks', 0) >= 127
                   and vc.get('consistent') is True
                   and bool(vc.get('appVersion'))
                   and vc.get('appVersion') == vc.get('cacheVersion')
                   and fs_js.get('budgetBytes') == 640000
                   and 0 < fs_js.get('bytes', 0) <= 640000
                   and fs_js.get('headroomBytes') == fs_js.get('budgetBytes', 0) - fs_js.get('bytes', 0))
        check('N7 当前工作树双次构建可复现、白名单动态闭合与版本/预算契约一致且现场扫描 0 凭据/0 阻断（不锁死历史阶段固定文件数与字节数）',
              live_ok and fresh_scan.get('ok') is True
              and fresh_scan.get('fileCount') == fresh_sum.get('fileCount')
              and fresh_scan.get('treeDigest') == fresh_sum.get('treeDigest')
              and not fresh_scan.get('blockers')
              and live_scan.get('summary', {}).get('secretRuleOccurrences') == 0
              and live_scan.get('summary', {}).get('categoryFiles', {}).get('1') == 0
              and live_scan.get('summary', {}).get('categoryFiles', {}).get('2') == 0,
              (fresh_sum.get('fileCount'), fresh_sum.get('totalBytes'),
               fresh_sum.get('treeDigest'),
               live_scan.get('summary', {}).get('secretRuleOccurrences')))
    finally:
        shutil.rmtree(m5c_tmp, ignore_errors=True)

    deploy_wf = read('.github/workflows/pages-artifact-deploy.yml')
    gate_wf = read('.github/workflows/content-gate.yml')
    pb_spec = read('tests/browser/publishing-boundary.spec.js')
    deploy_inspect = vpt.inspect_workflow(os.path.join(ROOT, '.github', 'workflows', 'pages-artifact-deploy.yml'))
    deploy_step = deploy_inspect.get('uploadPagesArtifactStep', {})
    check('N8 独立部署工作流受控触发（main push + 手动默认 deploy=false）、全门禁与最小权限不变；upload-pages-artifact@v5 显式 include-hidden-files: true；content-gate 接入构建/审计门禁',
          deploy_inspect.get('ok') is True
          and deploy_inspect.get('controlledTriggersOk') is True
          and deploy_inspect.get('autoGatesOk') is True
          and deploy_inspect.get('hasEligibilityGate') is True
          and deploy_inspect.get('hasLiveVerifyGate') is True
          and deploy_inspect.get('deployDefaultFalse') is True
          and deploy_inspect.get('deployRequiresExplicitTrue') is True
          and deploy_inspect.get('githubPagesEnvironmentPreserved') is True
          and deploy_inspect.get('topLevelPermissionsEmpty') is True
          and deploy_inspect.get('buildJobPermissionsUnchanged') is True
          and deploy_inspect.get('packageVerifyJobPermissionsOk') is True
          and deploy_inspect.get('deployJobPermissionsUnchanged') is True
          and deploy_inspect.get('hasDownloadedDirManifestGate') is True
          and deploy_inspect.get('hasActualPagesTarGate') is True
          and deploy_inspect.get('deployBlockedOnPackageVerify') is True
          and deploy_step.get('found') is True and deploy_step.get('inPackagingChain') is True
          and deploy_step.get('path') == '_site' and deploy_step.get('includeHiddenFiles') is True
          and 'workflow_dispatch:' in deploy_wf
          and not re.search(r'^\s*(pull_request|schedule):', deploy_wf, re.M)
          and "default: 'false'" in deploy_wf
          and "inputs.deploy == 'true'" in deploy_wf
          and 'environment:' in deploy_wf and 'github-pages' in deploy_wf
          and 'actions/upload-pages-artifact@v5' in deploy_wf
          and 'actions/deploy-pages@v5' in deploy_wf
          and 'pages_publish_artifact.py' in gate_wf
          and 'audit_publishing_boundary.py --root . --ci' in gate_wf
          and 'pages_publish_artifact.py' in deploy_wf
          and 'audit_publishing_boundary.py --root . --ci' in deploy_wf
          and '--check' in deploy_wf)
    check('N9 publishing-boundary 正式注册为第 116 套且真实浏览器专项 38 项覆盖 P1-P8（含最终 Pages tar 打包/解包与未知隐藏文件）',
          'publishing-boundary' in names and 'publishing-boundary' in rt.GROUPS.get('browser', [])
          and len(re.findall(r"\bcheck\('", pb_spec)) == 38
          and all(('P%d.' % i) in pb_spec for i in range(1, 9))
          and 'b65c962ff111f59ec42c7ba28b56e776657d773e' in pb_spec
          and 'verify_pages_tar.py' in pb_spec
          and os.path.isfile(os.path.join(SCRIPTS, 'verify_pages_tar.py'))
          and os.path.isfile(os.path.join(ROOT, 'tests', 'browser', 'helpers', 'artifact-server.js')))

    m5c_summary_path = os.path.join(m5c_ev_dir, 'full-regression-summary.json')
    if os.path.isfile(m5c_summary_path):
        m5c_summ = read_json('docs/maintenance/m5c-publishing/full-regression-summary.json')
        check('N10 M5C-R 全量回归摘要记录 116 套/四分片/38 项新专项/最终 Pages tar 验证/静态检查/CI 记录',
              m5c_summ.get('registrySuites') == 116
              and m5c_summ.get('shardCount') == 4
              and m5c_summ.get('newSuite', {}).get('name') == 'publishing-boundary'
              and m5c_summ.get('newSuite', {}).get('checks') == 38
              and m5c_summ.get('newSuite', {}).get('passed') == 38
              and len(m5c_summ.get('localShards', [])) == 4
              and m5c_summ.get('pagesTarVerification', {}).get('ok') is True
              and m5c_summ.get('pagesTarVerification', {}).get('fileCount') == 331
              and m5c_summ.get('pagesTarVerification', {}).get('totalBytes') == 8394309
              and m5c_summ.get('pagesTarVerification', {}).get('treeDigest') == '516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2'
              and 'ci' in m5c_summ
              and m5c_summ.get('phase') == 'M5C-R')
    else:
        check('N10 M5C-R 全量回归摘要记录 116 套/四分片/38 项新专项/最终 Pages tar 验证/静态检查/CI 记录', False)
    readme = read('README.md')
    tm = read('docs/maintenance/M4C_TEST_MATRIX.csv')
    gm = read('docs/maintenance/M4C_GOVERNANCE_MATRIX.csv')
    check('N11 README/测试矩阵/治理矩阵已登记 M5C/M5C-R 与 G5（117 套、publishing-boundary、g3-quality-regression、38 项含 P8、G19-G21 含最终 Pages tar，预算未放宽）',
          '117 套' in readme and 'publishing-boundary' in readme and 'g3-quality-regression' in readme
          and 'publishing-boundary,browser' in tm
          and '38 项断言' in tm and 'P8' in tm and '最终 Pages tar' in tm
          and 'G19' in gm and 'G20' in gm and 'G21' in gm
          and 'verify_pages_tar.py' in gm and 'pages-tar-verification.json' in gm
          and st['budget']['firstScreenJsBudgetBytes'] == 640000)

    m5c_tar_ev = read_json('docs/maintenance/m5c-publishing/pages-tar-verification.json')
    tar_ev_neg = m5c_tar_ev.get('negativeCase', {})
    tar_ev_pos = m5c_tar_ev.get('positiveCase', {})
    tar_ev_unknown = m5c_tar_ev.get('unknownHiddenFileCase', {})
    tar_ev_wf = m5c_tar_ev.get('workflow', {})
    check('N12 M5C-R 最终 Pages tar 证据：官方 v5 tar 负例 330/仅缺 .nojekyll，正例 331/8,394,309 B/固定 treeDigest，逐文件哈希、.nojekyll 空内容与未知隐藏文件默认拒绝全部一致；workflow 显式保留隐藏文件',
          m5c_tar_ev.get('ok') is True and not m5c_tar_ev.get('errors')
          and tar_ev_wf.get('ok') is True
          and tar_ev_wf.get('manualDispatchOnly') is True
          and tar_ev_wf.get('deployDefaultFalse') is True
          and tar_ev_wf.get('deployRequiresExplicitTrue') is True
          and tar_ev_wf.get('uploadPagesArtifactStep', {}).get('includeHiddenFiles') is True
          and tar_ev_wf.get('uploadPagesArtifactStep', {}).get('inDeployJob') is True
          and tar_ev_neg.get('includeHiddenFiles') is False
          and tar_ev_neg.get('reproducesHiddenFileOmission') is True
          and tar_ev_neg.get('fileCount') == 330
          and tar_ev_neg.get('totalBytes') == 8394309
          and tar_ev_neg.get('treeDigest') == '5b7647d2f0f2236f4dda1cb8087155eb61daa4e1e3126049c989cdb30920778d'
          and tar_ev_neg.get('missingPaths') == ['.nojekyll']
          and tar_ev_neg.get('nojekyll', {}).get('present') is False
          and tar_ev_pos.get('includeHiddenFiles') is True
          and tar_ev_pos.get('fileCount') == 331
          and tar_ev_pos.get('totalBytes') == 8394309
          and tar_ev_pos.get('treeDigest') == '516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2'
          and tar_ev_pos.get('matchesManifest') is True
          and tar_ev_pos.get('expectedExactMatch') is True
          and len(tar_ev_pos.get('files', [])) == 331
          and all(re.match(r'^[0-9a-f]{64}$', f.get('sha256', '')) for f in tar_ev_pos.get('files', []))
          and tar_ev_pos.get('nojekyll', {}).get('present') is True
          and tar_ev_pos.get('nojekyll', {}).get('size') == 0
          and tar_ev_pos.get('nojekyll', {}).get('sha256') == 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
          and tar_ev_pos.get('nojekyll', {}).get('contentBase64') == ''
          and tar_ev_pos.get('nojekyll', {}).get('contentText') == ''
          and tar_ev_pos.get('hiddenFiles') == ['.nojekyll']
          and tar_ev_pos.get('hiddenTarEntries') == ['.nojekyll']
          and not tar_ev_pos.get('excludedPathsPresent')
          and not tar_ev_pos.get('forbiddenTarEntries')
          and not tar_ev_pos.get('symlinks')
          and not tar_ev_pos.get('specialFiles')
          and tar_ev_unknown.get('builderExcludesUnknownHidden') is True
          and tar_ev_unknown.get('tarExcludesUnknownHidden') is True
          and tar_ev_unknown.get('builderFileCount') == 331
          and tar_ev_unknown.get('tarFileCount') == 331
          and tar_ev_unknown.get('tarTotalBytes') == 8394309
          and tar_ev_unknown.get('tarTreeDigest') == '516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2',
          (m5c_tar_ev.get('ok'), tar_ev_pos.get('fileCount'), tar_ev_pos.get('treeDigest'),
           tar_ev_unknown.get('tarExcludesUnknownHidden')))

    # ------------------------------------------------------------ P Content-R11-R1 报警持续性与误报修复治理
    import hashlib as _hashlib

    r11_dir = os.path.join(ROOT, 'docs', 'content', 'robotics-r11')
    r11_case_dir = os.path.join(r11_dir, 'case')
    r11_r1_dir = os.path.join(r11_dir, 'r11-r1')
    r11_r1_ev = os.path.join(r11_r1_dir, 'evidence')
    r11_reports = [
        'STAGE_A_AUDIT_REPORT.md',
        'ALARM_STATE_MACHINE_DESIGN.md',
        'BEFORE_AFTER_DIFF_REPORT.md',
        'FIVE_SEED_EXPERIMENT_REPORT.md',
        'INDEPENDENT_RECOMPUTE_REPORT.md',
        'SPECIALIZED_TEST_REPORT.md',
        'R11_R1_SUMMARY.md',
    ]
    rep_missing = [fn for fn in r11_reports if not os.path.isfile(os.path.join(r11_r1_dir, fn)) or os.path.getsize(os.path.join(r11_r1_dir, fn)) == 0]
    rep_local_path_hits = []
    for fn in r11_reports:
        rp = os.path.join(r11_r1_dir, fn)
        if os.path.isfile(rp):
            rt = open(rp, 'r', encoding='utf-8').read()
            if ('D:' + chr(92) in rt) or ('D:/' in rt) or ('C:' + chr(92) + 'Users' in rt) or (('C:/' + 'Users') in rt):
                rep_local_path_hits.append(fn)
    check('P1 R11-R1 七份正式阶段/设计/实验/复算/测试/摘要报告齐全且不含本机绝对路径',
          not rep_missing and not rep_local_path_hits, {'missing': rep_missing, 'localPaths': rep_local_path_hits})

    def _sha256_file_local(p):
        return _hashlib.sha256(open(p, 'rb').read()).hexdigest()

    manifest_path = os.path.join(r11_r1_dir, 'history_r11_r', 'archive_manifest.json')
    manifest_ok = os.path.isfile(manifest_path)
    manifest = json.loads(open(manifest_path, encoding='utf-8').read()) if manifest_ok else {}
    arch_all_ok = manifest.get('sourceCommit') == '86b1984fc8876682794f7adc3aae9a389ee6f9b6' and len(manifest.get('archivedFiles', [])) == 16
    if arch_all_ok:
        for ent in manifest.get('archivedFiles', []):
            ap = os.path.join(ROOT, ent['archivedPath'].replace('/', os.sep))
            if not os.path.isfile(ap) or _sha256_file_local(ap) != ent['sha256']:
                arch_all_ok = False
                break
    test_c11_py = os.path.join(r11_case_dir, 'test_case_r11.py')
    run_tests_py = os.path.join(ROOT, 'scripts', 'run_tests.py')
    pins_ok = (
        os.path.isfile(test_c11_py)
        and _sha256_file_local(test_c11_py) == '37ddd7ea92090b72dfa4e48eddeee96f6a47a0d19d015eb15a3226238d657149'
        and os.path.isfile(run_tests_py)
        and _sha256_file_local(run_tests_py) == 'f9126c14e404b8d2b1b6fc66738afff8cb7b060f6cdd3883689d4f5ffbf2cd42'
    )
    hist_case_rec_path = os.path.join(r11_dir, 'evidence', 'case-recompute.json')
    hist_case_rec = read_json('docs/content/robotics-r11/evidence/case-recompute.json') if os.path.isfile(hist_case_rec_path) else {}
    check('P2 R11-R 16 个归档哈希、原 test_case_r11.py 0 字节改动、run_tests.py 117 套注册表与历史 case-recompute 未覆盖',
          bool(arch_all_ok) and pins_ok and hist_case_rec.get('phase') == 'Content-R11-R')

    cur_sum = read_json('docs/content/robotics-r11/case/results_summary.json')
    old_sum = read_json('docs/content/robotics-r11/r11-r1/history_r11_r/results_summary.json')
    sp = cur_sum.get('splits', {})
    train_s, cal_s, test_s = set(sp.get('trainSeeds', [])), set(sp.get('calibrationSeeds', [])), set(sp.get('testSeeds', []))
    m4k = 'M4_multivariate_physics_ewma_rules'
    s9_rows = [r for r in cur_sum.get('perSeedRuns1Hz', []) if r.get('scenario') == 'S9_model_mismatch_normal']
    s9_agg = next((r['methods'][m4k] for r in cur_sum.get('scenariosAggregated', []) if r.get('scenario') == 'S9_model_mismatch_normal'), {})
    evh_arr = [r['methods'][m4k].get('false_alarm_events_per_hour') for r in s9_rows if isinstance(r.get('methods'), dict) and m4k in r['methods']]
    s9_evh_ok = len(evh_arr) == 5 and all(isinstance(v, (int, float)) for v in evh_arr)
    if s9_evh_ok:
        _em = sum(evh_arr) / 5.0
        _es = max(1e-6, (sum((v - _em) ** 2 for v in evh_arr) / 5.0) ** 0.5)
        s9_evh_ok = (
            abs(round(_em, 2) - s9_agg.get('false_alarm_events_per_hour_mean', -1)) < 1e-9
            and abs(round(_es, 2) - s9_agg.get('false_alarm_events_per_hour_std', -1)) < 1e-9
            and abs(round(max(evh_arr), 2) - s9_agg.get('false_alarm_events_per_hour_worst', -1)) < 1e-9
            and s9_agg.get('alarm_count_total') == s9_agg.get('release_count_total') + s9_agg.get('open_at_end_count_total')
        )
    check('P3 R11-R1 数据切分/冻结阈值与 R11-R 完全一致（未测试集调参），S9 五种子均值/标准差/最差与事件恒等式成立',
          cur_sum.get('phase') == 'Content-R11-R1' and cur_sum.get('schemaVersion') == 3
          and sp.get('testSeeds') == [30001, 30002, 30003, 30004, 30005]
          and not (train_s & cal_s) and not (train_s & test_s) and not (cal_s & test_s)
          and cur_sum.get('frozenThresholds1Hz') == old_sum.get('frozenThresholds1Hz')
          and sp == old_sum.get('splits') and s9_evh_ok)

    unc_runs = [r for r in cur_sum.get('perSeedRuns1Hz', []) if r.get('scenario') in ('S6_sensor_drift_missing', 'S10_real_bearing_overheat')]
    unc_ok = len(unc_runs) == 10 and all(
        r['methods'][m4k].get('detected') is True
        and r['methods'][m4k].get('attribution_label') == 'thermal_residual_ambiguous'
        and r['methods'][m4k].get('attribution_uncertain') is True
        for r in unc_runs
    )
    ind_j = read_json('docs/content/robotics-r11/r11-r1/evidence/independent-metrics-audit.json') if os.path.isfile(os.path.join(r11_r1_ev, 'independent-metrics-audit.json')) else {}
    ind_s9 = ind_j.get('independentS9M4Summary') or {}
    ind_ok = (
        ind_j.get('ok') is True and ind_j.get('mismatchCount') == 0
        and all(bool(v) for v in (ind_j.get('checksPerformed') or {}).values())
        and bool(ind_j.get('checksPerformed', {}).get('s6S10UncertainAttributionIndependentlyVerified'))
        and ind_j.get('pointwiseRowsAudited') == 33000 and ind_j.get('eventsCsvRowsAudited') == 152
        and bool(ind_s9) and ind_s9.get('false_alarm_events_per_hour_mean') == s9_agg.get('false_alarm_events_per_hour_mean')
    )
    check('P4 S6/S10 不确定归因在全部 10 个运行保留且通用报警全检出；独立审计 JSON 全通过且 S9 独立汇总非空一致',
          unc_ok and ind_ok)

    def _run_case_subproc(script_name, expect_fragments, timeout_s):
        spath = os.path.join(r11_case_dir, script_name)
        pr = subprocess.run([sys.executable, spath], cwd=ROOT, capture_output=True,
                            text=True, encoding='utf-8', errors='replace', timeout=timeout_s)
        out = (pr.stdout or '') + '\n' + (pr.stderr or '')
        return pr.returncode == 0 and all(f in out for f in expect_fragments), out.strip().splitlines()[-3:]

    ok_c10, tail_c10 = _run_case_subproc('test_case_r11.py', ['Ran 10 tests', 'OK'], 300)
    check('P5 原 R11 案例 10 项测试在正式回归内子进程通过（0 字节改动契约）', ok_c10, tail_c10)

    ok_c35, tail_c35 = _run_case_subproc('test_alarm_persistence_r11_r1.py', ['Ran 35 tests', 'OK'], 300)
    check('P6 R11-R1 新增 35 项报警持续性/属性/边界/故障注入专项测试在正式回归内子进程通过', ok_c35, tail_c35)

    ok_vr, tail_vr = _run_case_subproc('verify_recompute.py', ['CASE_R11_R1_VERIFY: PASS', 'exact_json_recompute_match'], 300)
    check('P7 R11-R1 两阶段确定性重跑、独立逐点复算与历史完整性验证通过且不覆盖历史证据', ok_vr, tail_vr)

    print('')

    print('共 %d 项，PASS %d，FAIL %d' % (PASS + FAIL, PASS, FAIL))
    if FAILURES:
        print('失败项: ' + ', '.join(FAILURES))
    return 0 if FAIL == 0 else 1


if __name__ == '__main__':
    sys.exit(main())