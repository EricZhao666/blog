#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4A-2：CI 四分片计划生成、分片封签与统一汇总门禁专项（轻量，不启动浏览器）。

覆盖：
- 分片计划：覆盖全集/每套一次/注册顺序/确定性/LPT 均衡/缺失耗时保守估计/
  新增删除重命名自动收敛/重复遗漏未知直接失败/serial 回退计划；
- 汇总门禁：正常四分片完整汇总、串行与分片覆盖与可核实断言计数一致、
  报告缺失/损坏/结构非法/重复/过期代次/错误提交/分片 job 失败/FAIL/SKIP/
  BLOCKED/超时/中断/数量正确但 ID 重复、报告不覆盖分片原始证据；
- tests.yml 静态契约（触发、权限、node-22 / python-3.12 总门禁、四矩阵、
  fail-fast false、唯一产物名、串行回退模式输入）。
"""
import copy
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(ROOT, 'scripts')
if SCRIPTS not in sys.path:
    sys.path.insert(0, SCRIPTS)
import ci_shard_plan as plan_mod  # noqa: E402
import ci_shard_gate as gate_mod  # noqa: E402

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


def make_registry(names, kinds=None):
    kinds = kinds or {}
    out = []
    for i, n in enumerate(names):
        out.append({'name': n, 'file': 'tests/test_fake_%d.py' % i,
                    'kind': kinds.get(n, 'python'), 'desc': 'fixture ' + n,
                    'args': []})
    return out


_SYNTAX_CACHE = None


def expected_syntax_snapshot():
    """按 runner 的文件发现契约构造合法语法检查清单（不硬编码文件数）。"""
    global _SYNTAX_CACHE
    if _SYNTAX_CACHE is None:
        runner = gate_mod._runner()
        entries = []
        for f in runner.collect_files(['js', '', 'tests', 'scripts'], '.js'):
            entries.append([os.path.relpath(f, runner.ROOT), True, []])
        for f in runner.collect_files(['', 'tests', 'scripts'], '.py'):
            entries.append([os.path.relpath(f, runner.ROOT), True, []])
        _SYNTAX_CACHE = entries
    return copy.deepcopy(_SYNTAX_CACHE)


def make_raw(reg, plan, shard, run_id='100', attempt='1', sha='a' * 40,
             results_override=None):
    by_name = {t['name']: t for t in reg}
    results = []
    for n in shard['suites']:
        t = by_name[n]
        results.append({
            'name': n, 'file': t['file'], 'desc': t['desc'], 'kind': t['kind'],
            'ok': True, 'blocked': False, 'exit': 0, 'dur': 1.5,
            'counts': [3, 3, 0], 'fails': [], 'timeout': False, 'reason': '',
            'tail': '共 3 项，PASS 3，FAIL 0',
        })
    if results_override is not None:
        results = results_override
    names = [r['name'] for r in results]
    return {
        'started': '2026-12-16 00:00:00', 'verdict': 'PASS',
        'pass': sum(1 for r in results if r.get('ok') and not r.get('blocked')),
        'fail': 0, 'skip': 0, 'blocked': [], 'blocked_total': 0,
        'blocked_tests': [], 'syntax': expected_syntax_snapshot(),
        'results': results, 'wall_seconds': 10.0, 'env_seconds': 0.1,
        'syntax_seconds': 0.2, 'by_kind': {}, 'slowest': results[:10],
        'timeouts': [], 'group': 'full', 'selection': names,
        'requested_workers': 1, 'effective_workers': 1, 'parallel_pairs': [],
        'serial_suites': names, 'suite_execution_order': names,
        'peak_active_suites': 1, 'serial_fallback_reasons': [],
        'summed_suite_seconds': round(1.5 * len(results), 3),
        'test_wall_seconds': 10.0, 'parallel_overlap_seconds': 0.0,
        'parallel_intervals': [], 'interrupted': False, 'interrupted_count': 0,
    }


def write_reports(tmp, plan, reg, run_id='100', attempt='1', sha='a' * 40,
                  mutate_raw=None, mutate_report=None, attempts=None,
                  layout='legacy', report_subpath=''):
    reports_dir = os.path.join(tmp, 'reports')
    os.makedirs(reports_dir, exist_ok=True)
    for shard in plan['shards']:
        att = (attempts or {}).get(shard['id'], attempt)
        raw = make_raw(reg, plan, shard, run_id=run_id, attempt=att, sha=sha)
        if mutate_raw:
            mutate_raw(shard, raw)
        rep = gate_mod.seal_shard(raw, plan, shard['id'], run_id, att, sha,
                                  runner_exit_code=0, registry=reg)
        if mutate_report:
            mutate_report(shard, rep)
        if layout == 'stable':
            sub = os.path.join(reports_dir, 'test-shard-%d-%s' % (shard['id'], run_id))
        else:
            sub = os.path.join(reports_dir, 'test-shard-%d-%s-%s' % (shard['id'], run_id, att))
        if report_subpath:
            sub = os.path.join(sub, report_subpath)
        os.makedirs(sub, exist_ok=True)
        with open(os.path.join(sub, 'shard-report.json'), 'w', encoding='utf-8') as f:
            json.dump(rep, f, ensure_ascii=False, indent=2)
    return reports_dir


def run_aggregate(tmp, plan, reg, reports_dir, tag='out', run_id='100',
                  attempt='1', sha='a' * 40, shard_jobs_status='success',
                  plan_job_status='success', plan_path=None,
                  plan_identity=None, plan_identity_path=None,
                  strict_artifact_layout=False):
    out_json = os.path.join(tmp, tag + '.json')
    out_md = os.path.join(tmp, tag + '.md')
    pp = plan_path or os.path.join(tmp, tag + '-plan.json')
    if plan is not None and plan_path is None:
        with open(pp, 'w', encoding='utf-8') as f:
            json.dump(plan, f, ensure_ascii=False)
    if plan_identity is not None and plan_identity_path is None:
        plan_identity_path = os.path.join(tmp, tag + '-plan-identity.json')
        if plan_identity is True:
            payload = gate_mod.seal_plan(plan, plan_identity_path, run_id, attempt, sha,
                                         registry=reg)
        else:
            payload = plan_identity
            with open(plan_identity_path, 'w', encoding='utf-8') as f:
                json.dump(payload, f, ensure_ascii=False)
    code, errors = gate_mod.aggregate_gate(
        pp, reports_dir, out_json, out_md, run_id, attempt, sha,
        shard_jobs_status=shard_jobs_status, plan_job_status=plan_job_status,
        registry=reg,
        plan_identity_path=plan_identity_path,
        strict_artifact_layout=strict_artifact_layout)
    payload = json.load(open(out_json, encoding='utf-8')) if os.path.isfile(out_json) else None
    return code, errors, payload, out_json, out_md


def main():
    tmp = tempfile.mkdtemp(prefix='m4a2_gate_')
    reg = make_registry(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
                        {'a': 'browser', 'e': 'jsdom'})
    timings = {'a': 50.0, 'b': 40.0, 'c': 30.0, 'd': 20.0,
               'e': 15.0, 'f': 10.0, 'g': 5.0}  # h 无历史耗时

    # P1-P8 分片计划
    p1 = plan_mod.generate_plan(reg, timings, mode='parallel', shards=4)
    p2 = plan_mod.generate_plan(reg, timings, mode='parallel', shards=4)
    er = plan_mod.validate_plan(p1, reg, expected_mode='parallel')
    check('P1 四分片计划校验通过且覆盖全集每套一次',
          not er and p1['registry_count'] == 8 and p1['shard_count'] == 4
          and sorted(n for s in p1['shards'] for n in s['suites']) ==
          sorted(t['name'] for t in reg), er)
    check('P2 计划完全确定（重复生成字节/摘要一致）',
          json.dumps(p1, sort_keys=True) == json.dumps(p2, sort_keys=True)
          and p1['plan_digest'] == p2['plan_digest'])
    check('P3 分片内保持注册顺序',
          all([s['suites']] and
              [ [t['name'] for t in reg].index(n) for n in s['suites'] ] ==
              sorted([t['name'] for t in reg].index(n) for n in s['suites'])
              for s in p1['shards']))
    loads = [s['estimated_seconds'] for s in p1['shards']]
    check('P4 LPT 负载均衡：最大最小差 <= 最大单套耗时',
          max(loads) - min(loads) <= max(timings.values())
          and p1['load_spread_seconds'] == round(max(loads) - min(loads), 3),
          loads)
    check('P5 缺失历史耗时的套件使用明确保守估计并标注来源',
          p1['suite_weights']['h'] == plan_mod.CONSERVATIVE_ESTIMATES['python']
          and p1['weight_sources']['h'].startswith('conservative_python_')
          and p1['weight_sources']['a'] == 'historical_serial',
          p1['weight_sources']['h'])
    reg_new = make_registry(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'new-suite'])
    p_new = plan_mod.generate_plan(reg_new, timings, mode='parallel', shards=4)
    check('P6 新增套件自动纳入计划且每套恰好一次',
          not plan_mod.validate_plan(p_new, reg_new)
          and sorted(n for s in p_new['shards'] for n in s['suites']) ==
          sorted(t['name'] for t in reg_new)
          and p_new['weight_sources']['new-suite'].startswith('conservative_'),
          p_new['suite_count'] if 'suite_count' in p_new else p_new['registry_count'])
    timings_old = dict(timings, old_name=12.0)
    reg_renamed = make_registry(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'renamed'])
    p_ren = plan_mod.generate_plan(reg_renamed, timings_old, mode='parallel', shards=4)
    check('P7 删除/重命名套件自动收敛：旧耗时忽略、新套件保守估计',
          not plan_mod.validate_plan(p_ren, reg_renamed)
          and 'old_name' in p_ren['ignored_timing_entries']
          and p_ren['weight_sources']['renamed'].startswith('conservative_'),
          p_ren['ignored_timing_entries'])
    p_serial = plan_mod.generate_plan(reg, timings, mode='serial')
    check('P8 serial 回退计划为单分片且保持全集注册顺序',
          not plan_mod.validate_plan(p_serial, reg, expected_mode='serial')
          and p_serial['shard_count'] == 1
          and p_serial['shards'][0]['suites'] == [t['name'] for t in reg]
          and p_serial['plan_digest'] != p1['plan_digest'])

    # P9-P13 计划负向
    dup_reg = make_registry(['a', 'a', 'b'])
    try:
        plan_mod.generate_plan(dup_reg, {}, shards=2)
        dup_ok = False
    except plan_mod.PlanError as e:
        dup_ok = '重复' in str(e)
    check('P9 计划生成拒绝注册表重复套件', dup_ok)

    bad_missing = copy.deepcopy(p1)
    bad_missing['shards'][0]['suites'] = bad_missing['shards'][0]['suites'][1:]
    bad_missing['shards'][0]['suite_count'] -= 1
    bad_missing['plan_digest'] = plan_mod.compute_plan_digest(bad_missing)
    errs = plan_mod.validate_plan(bad_missing, reg)
    check('P10 计划遗漏套件直接失败', any('遗漏' in e for e in errs), errs)

    bad_unknown = copy.deepcopy(p1)
    bad_unknown['shards'][0]['suites'].append('ghost')
    bad_unknown['shards'][0]['suite_count'] += 1
    bad_unknown['plan_digest'] = plan_mod.compute_plan_digest(bad_unknown)
    errs = plan_mod.validate_plan(bad_unknown, reg)
    check('P11 计划未知套件直接失败', any('未知套件' in e for e in errs), errs)

    bad_dup = copy.deepcopy(p1)
    target = bad_dup['shards'][1]['suites'][0]
    bad_dup['shards'][0]['suites'].append(target)
    bad_dup['shards'][0]['suite_count'] += 1
    bad_dup['plan_digest'] = plan_mod.compute_plan_digest(bad_dup)
    errs = plan_mod.validate_plan(bad_dup, reg)
    check('P12 计划跨分片重复套件直接失败', any('重复' in e for e in errs), errs)

    tampered = copy.deepcopy(p1)
    multi = next(s for s in tampered['shards'] if len(s['suites']) >= 2)
    multi['suites'] = list(reversed(multi['suites']))
    errs = plan_mod.validate_plan(tampered, reg)
    check('P13 计划摘要/顺序被篡改直接失败',
          any('plan_digest' in e for e in errs)
          and any('注册顺序' in e for e in errs), errs)

    # A1 正常四分片完整汇总 + 兼容输出 + 不覆盖分片原始证据
    reports_dir = write_reports(tmp, p1, reg)
    hashes_before = {}
    for dp, _dn, fs in os.walk(reports_dir):
        for fn in fs:
            fp = os.path.join(dp, fn)
            hashes_before[fp] = hashlib.sha256(open(fp, 'rb').read()).hexdigest()
    code, errs, payload, oj, om = run_aggregate(tmp, p1, reg, reports_dir, tag='normal')
    md = open(om, encoding='utf-8').read()
    check('A1 正常四分片完整汇总 PASS 且退出码 0',
          code == 0 and payload['verdict'] == 'PASS' and payload['pass'] == 8
          and payload['fail'] == 0 and payload['skip'] == 0
          and payload['blocked_total'] == 0 and payload['m4a2_gate']['ok']
          and not errs, errs)
    check('A2 汇总输出兼容既有 JSON/Markdown 消费者字段',
          all(k in payload for k in ('started', 'verdict', 'pass', 'fail', 'skip',
                                     'blocked', 'results', 'syntax', 'wall_seconds',
                                     'by_kind', 'slowest', 'timeouts'))
          and md.startswith('# 测试报告') and 'CI 分片验收' in md
          and '`a`' in md and '`h`' in md)
    check('A3 汇总报告不覆盖各分片原始证据（文件哈希不变且写到独立输出）',
          all(hashlib.sha256(open(fp, 'rb').read()).hexdigest() == h
              for fp, h in hashes_before.items())
          and os.path.abspath(oj) != os.path.abspath(reports_dir)
          and os.path.abspath(om) != os.path.abspath(reports_dir))
    check('A4 汇总保留各分片元数据与跨分片 wall 统计',
          payload['shard_count'] == 4 and payload['execution_mode'] == 'sharded'
          and len(payload['m4a2_gate']['shards']) == 4
          and payload['shard_wall_sum_seconds'] == 40.0
          and payload['shard_wall_max_seconds'] == 10.0)

    # A5 串行与分片套件覆盖/可核实断言计数一致（含无聚合计数套件不被伪造）
    reg_c = make_registry(['c1', 'c2', 'c3', 'c4'])
    plan_c_serial = plan_mod.generate_plan(reg_c, {}, mode='serial')
    plan_c_shards = plan_mod.generate_plan(reg_c, {}, mode='parallel', shards=2)

    def counts_for(shard, raw):
        for row in raw['results']:
            if row['name'] == 'c2':
                row['counts'] = None
                row['tail'] = 'PASS c2: 7 passed, 0 failed'
    sdir = write_reports(os.path.join(tmp, 'serial'), plan_c_serial, reg_c,
                         mutate_raw=counts_for)
    code_s, errs_s, ps, _ojs, _oms = run_aggregate(
        os.path.join(tmp, 'serial'), plan_c_serial, reg_c, sdir, tag='ser')
    ddir = write_reports(os.path.join(tmp, 'sharded'), plan_c_shards, reg_c,
                         mutate_raw=counts_for)
    code_d, errs_d, pd, _ojd, _omd = run_aggregate(
        os.path.join(tmp, 'sharded'), plan_c_shards, reg_c, ddir, tag='sh')
    cs = {r['name']: r.get('counts') for r in ps['results']}
    cd = {r['name']: r.get('counts') for r in pd['results']}
    check('A5 串行与分片套件覆盖、可核实断言计数一致且 None 不被伪造',
          code_s == 0 and code_d == 0 and cs == cd
          and cs['c1'] == [3, 3, 0] and cs['c2'] is None
          and [r['name'] for r in ps['results']] == [r['name'] for r in pd['results']],
          (cs, cd))

    # A6-A17 负向：计划/报告/身份/状态/数量与重复
    def expect_fail(name, tag, cond_builder, keyword=None):
        tdir = os.path.join(tmp, tag)
        os.makedirs(tdir, exist_ok=True)
        res = cond_builder(tdir)
        code, errs, payload, _oj, _om = res
        ok = code != 0 and payload is not None and payload['verdict'] != 'PASS'
        if keyword:
            ok = ok and any(keyword in e for e in errs)
        check(name, ok, (code, errs[:3]))

    def case_missing(d):
        rd = write_reports(d, p1, reg)
        for dp, _dn, fs in list(os.walk(rd)):
            if 'shard-report.json' in fs:
                os.remove(os.path.join(dp, 'shard-report.json'))
                break
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_corrupt(d):
        rd = write_reports(d, p1, reg)
        for dp, _dn, fs in os.walk(rd):
            if 'shard-report.json' in fs:
                open(os.path.join(dp, 'shard-report.json'), 'w').write('{bad json')
                break
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_bad_structure(d):
        rd = write_reports(d, p1, reg)
        for dp, _dn, fs in os.walk(rd):
            if 'shard-report.json' in fs:
                json.dump({'kind': 'wrong'}, open(os.path.join(dp, 'shard-report.json'), 'w'))
                break
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_duplicate_report(d):
        rd = write_reports(d, p1, reg)
        src = None
        for dp, _dn, fs in os.walk(rd):
            if 'shard-report.json' in fs:
                src = os.path.join(dp, 'shard-report.json')
                break
        dup = os.path.join(rd, 'dup')
        os.makedirs(dup, exist_ok=True)
        shutil.copyfile(src, os.path.join(dup, 'shard-report.json'))
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_wrong_sha(d):
        rd = write_reports(d, p1, reg, sha='b' * 40)
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_old_attempt(d):
        rd = write_reports(d, p1, reg, attempt='1')
        return run_aggregate(d, p1, reg, rd, tag='x', attempt='2')

    def case_old_run(d):
        rd = write_reports(d, p1, reg, run_id='99')
        return run_aggregate(d, p1, reg, rd, tag='x', run_id='100')

    def case_job_failed(d):
        rd = write_reports(d, p1, reg)
        return run_aggregate(d, p1, reg, rd, tag='x', shard_jobs_status='failure')

    def case_fail_report(d):
        def mut(shard, raw):
            if shard['id'] == 0:
                raw['results'][0].update({'ok': False, 'exit': 1,
                                          'fails': ['FAIL demo']})
                raw['verdict'] = 'FAIL'
                raw['fail'] = 1
                raw['pass'] -= 1
        rd = write_reports(d, p1, reg, mutate_raw=mut)
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_skip_report(d):
        def mut(shard, raw):
            if shard['id'] == 0:
                raw['results'][0].update({'ok': False, 'exit': 130,
                                          'reason': 'interrupted'})
                raw['verdict'] = 'INTERRUPTED'
                raw['skip'] = 1
                raw['pass'] -= 1
                raw['interrupted'] = True
        rd = write_reports(d, p1, reg, mutate_raw=mut)
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_blocked_report(d):
        def mut(shard, raw):
            if shard['id'] == 0:
                raw['results'][0].update({'ok': False, 'blocked': True, 'exit': 2})
                raw['verdict'] = 'BLOCKED'
                raw['blocked_total'] = 1
                raw['pass'] -= 1
        rd = write_reports(d, p1, reg, mutate_raw=mut)
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_timeout_report(d):
        def mut(shard, raw):
            if shard['id'] == 0:
                raw['results'][0].update({'ok': False, 'exit': 124,
                                          'timeout': True, 'reason': 'timeout after 1s'})
                raw['verdict'] = 'FAIL'
                raw['fail'] = 1
                raw['pass'] -= 1
                raw['timeouts'] = [{'name': raw['results'][0]['name'], 'reason': 'timeout'}]
        rd = write_reports(d, p1, reg, mutate_raw=mut)
        return run_aggregate(d, p1, reg, rd, tag='x')

    def case_duplicate_ids(d):
        # 2 分片、每片 2 套；篡改后总结果数仍为 4、PASS 总数仍为 4，但 ID 重复。
        reg2 = make_registry(['a', 'b', 'c', 'd'])
        plan2 = plan_mod.generate_plan(reg2, {}, mode='parallel', shards=2)

        def mut(shard, raw):
            names = [r['name'] for r in raw['results']]
            if shard['id'] == 0:
                raw['results'][1]['name'] = raw['results'][0]['name']
                raw['selection'] = [r['name'] for r in raw['results']]
            elif shard['id'] == 1:
                raw['results'][1]['name'] = 'b'
                raw['selection'] = [r['name'] for r in raw['results']]
        rd = os.path.join(d, 'reports')
        os.makedirs(rd, exist_ok=True)
        for shard in plan2['shards']:
            raw = make_raw(reg2, plan2, shard)
            mut(shard, raw)
            rep = gate_mod.seal_shard(raw, plan2, shard['id'], '100', '1',
                                      'a' * 40, runner_exit_code=0, registry=reg2) \
                if False else None
            # seal 会拒绝套件集合不一致，因此直接构造结构合法的伪造报告
            rep = {
                'schema_version': 1, 'kind': 'm4a2-shard-report',
                'identity': {'workflow': 'tests', 'run_id': '100', 'run_attempt': '1',
                             'head_sha': 'a' * 40, 'plan_digest': plan2['plan_digest'],
                             'registry_digest': plan2['registry_digest'],
                             'mode': 'parallel', 'shard_id': shard['id'],
                             'shard_name': shard['name']},
                'plan_shard': shard, 'runner_exit_code': 0, 'runner': raw,
            }
            sub = os.path.join(rd, 'fake-%d' % shard['id'])
            os.makedirs(sub, exist_ok=True)
            json.dump(rep, open(os.path.join(sub, 'shard-report.json'), 'w'))
        return run_aggregate(d, plan2, reg2, rd, tag='x')

    cases = [
        ('A6 分片报告缺失直接失败', 'missing', case_missing, '缺少分片'),
        ('A7 分片报告损坏 JSON 直接失败', 'corrupt', case_corrupt, '损坏'),
        ('A8 分片报告结构不合法直接失败', 'badstruct', case_bad_structure, '结构不合法'),
        ('A9 同一分片重复报告直接失败', 'dupreport', case_duplicate_report, '重复'),
        ('A10 分片报告来自错误提交直接失败', 'wrongsha', case_wrong_sha, '提交不一致'),
        ('A11 旧 run_attempt 成功报告被拒绝（部分重跑保守失败）', 'oldattempt',
         case_old_attempt, '过期'),
        ('A12 错误 run_id 报告被拒绝', 'oldrun', case_old_run, 'run_id'),
        ('A13 报告声称全部 PASS 但分片 job 失败仍失败', 'jobfail', case_job_failed,
         '分片 job'),
        ('A14 分片返回 FAIL 汇总失败', 'fail', case_fail_report, '未通过'),
        ('A15 分片返回 SKIP/中断汇总失败', 'skip', case_skip_report, '中断'),
        ('A16 分片返回 BLOCKED 汇总失败', 'blocked', case_blocked_report, 'BLOCKED'),
        ('A17 分片超时汇总失败', 'timeout', case_timeout_report, '超时'),
        ('A18 数量正确但实际套件 ID 重复/遗漏仍失败', 'dupid', case_duplicate_ids,
         '重复'),
    ]
    for name, tag, fn, kw in cases:
        d = os.path.join(tmp, tag)
        os.makedirs(d, exist_ok=True)
        code, errs, payload, _oj, _om = fn(d)
        ok = code != 0 and payload is not None and payload['verdict'] != 'PASS'
        if kw:
            ok = ok and any(kw in e for e in errs)
        check(name, ok, (code, errs[:3]))

    # A19 计划 job 失败/计划文件缺失也输出失败报告
    d = os.path.join(tmp, 'planfail')
    os.makedirs(d, exist_ok=True)
    code, errs, payload, _oj, _om = run_aggregate(
        d, p1, reg, os.path.join(d, 'none'), tag='pf', plan_job_status='failure')
    check('A19 计划 job 失败仍输出失败汇总报告',
          code != 0 and payload['verdict'] == 'FAIL'
          and any('计划 job' in e for e in errs), errs[:3])
    code_missing, errs_missing, payload_missing, oj_m, _om = run_aggregate(
        d, None, reg, os.path.join(d, 'none'), tag='noplan',
        plan_path=os.path.join(d, 'does-not-exist.json'))
    check('A20 计划文件缺失时安全失败且不崩溃',
          code_missing != 0 and payload_missing['verdict'] == 'FAIL'
          and any('计划文件缺失' in e for e in errs_missing), errs_missing[:2])

    # A21 计划与当前注册表不一致（计划未知/遗漏）在汇总阶段失败
    reg_changed = make_registry(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'extra'])
    code, errs, payload, _oj, _om = run_aggregate(
        os.path.join(tmp, 'regchange'), p1, reg_changed,
        write_reports(os.path.join(tmp, 'regchange'), p1, reg),
        tag='rc')
    check('A21 计划与当前注册表不一致时汇总失败（新增套件未纳入）',
          code != 0 and any('遗漏' in e or 'registry' in e for e in errs), errs[:3])

    # A22 tests.yml 静态契约
    wf = open(os.path.join(ROOT, '.github', 'workflows', 'tests.yml'),
              encoding='utf-8').read()
    summary_part = wf.split('summary:')[1] if '\nsummary:' in ('\n' + wf) else wf[-4000:]
    shard_part = wf.split('\n  shard:')[1].split('\n  summary:')[0] if '\n  shard:' in wf else wf
    check('A22 workflow 保留 push/pull_request/workflow_dispatch 与只读权限',
          'push:' in wf and 'pull_request:' in wf and 'workflow_dispatch:' in wf
          and 'contents: read' in wf and 'contents: write' not in wf)
    check('A23 workflow 四分片矩阵 fail-fast=false 且复用 runner --workers 1',
          'fail-fast: false' in wf and 'fromJson(needs.plan.outputs.matrix)' in wf
          and 'ci_shard_gate.py run-shard' in wf and '--shards 4' in wf)
    check('A24 workflow 保留 node-22 / python-3.12 总门禁名称且由汇总 job 承担',
          'name: node-22 / python-3.12' in summary_part
          and 'ci_shard_gate.py aggregate' in summary_part
          and 'needs:' in summary_part and 'if: always()' in summary_part)
    check('A25 分片产物名称按 run 稳定并使用显式 overwrite，plan 身份与严格布局接入汇总',
          'test-shard-${{ matrix.shard_id }}-${{ github.run_id }}' in wf
          and 'shard-plan-${{ github.run_id }}' in wf
          and 'test-report-${{ github.run_id }}' in wf
          and 'test-shard-${{ matrix.shard_id }}-${{ github.run_id }}-${{ github.run_attempt }}' not in wf
          and 'shard-plan-${{ github.run_id }}-${{ github.run_attempt }}' not in wf
          and 'test-report-${{ github.run_id }}-${{ github.run_attempt }}' not in wf
          and 'overwrite: true' in wf
          and 'ci_shard_gate.py seal-plan' in wf
          and 'plan-identity.json' in wf
          and '--plan-identity ci-artifacts/plan-identity.json' in wf
          and 'pattern: test-shard-*-${{ github.run_id }}' in wf
          and '--strict-artifact-layout' in wf
          and 'tests/browser/artifacts/' in wf)
    check('A26 workflow 提供 workflow_dispatch 串行回退模式且使用同一汇总门禁',
          'mode:' in wf and 'serial' in wf and '--mode "$MODE"' in wf
          and "inputs.mode" in wf)
    check('A27 workflow 保持 Node22/Python3.12/Ubuntu24.04/npm ci/Playwright Chromium 锁定',
          "node-version: '22'" in wf and "python-version: '3.12'" in wf
          and 'runs-on: ubuntu-24.04' in wf and 'npm ci' in wf
          and 'npx playwright install --with-deps chromium' in wf
          and 'PW_CHANNEL: chromium' in wf)
    agg_part = (summary_part.split('ci_shard_gate.py aggregate')[1]
                if 'ci_shard_gate.py aggregate' in summary_part else summary_part)
    check('A28 workflow 不掩盖测试失败（测试/门禁步骤无 continue-on-error）',
          'ci_shard_gate.py run-shard' in wf
          and 'continue-on-error: true' not in shard_part
          and 'continue-on-error: true' not in agg_part)

    # ================= M4A2-R：D1-D4 整改负向回归 =================
    def fail_case(name, tag, builder, keyword):
        d = os.path.join(tmp, tag)
        os.makedirs(d, exist_ok=True)
        code, errs, payload, _oj, _om = builder(d)
        ok = (code != 0 and payload is not None and payload['verdict'] != 'PASS'
              and any(keyword in e for e in errs))
        check(name, ok, (code, [e[:120] for e in errs[:2]]))
        return payload

    # D1-1 runner_exit_code 非零
    p_rc = fail_case(
        'D1-1 runner_exit_code 非零直接失败（不依赖 GitHub job 状态）', 'd1_rc_nonzero',
        lambda d: run_aggregate(d, p1, reg, write_reports(
            d, p1, reg,
            mutate_report=lambda sh, rep: rep.update({'runner_exit_code': 1})
            if sh['id'] == 0 else None), tag='x'),
        'runner_exit_code')
    check('D1-2 非零 runner_exit_code 使 runner_exit_codes_zero 检查为 FAIL',
          p_rc is not None and p_rc['m4a2_gate']['checks'].get('runner_exit_codes_zero') is False,
          p_rc and p_rc['m4a2_gate']['checks'].get('runner_exit_codes_zero'))

    # D1-3 runner_exit_code 缺失
    def case_missing_rc(d):
        def mut_rep(sh, rep):
            if sh['id'] == 0:
                rep.pop('runner_exit_code', None)
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_report=mut_rep), tag='x')
    fail_case('D1-3 runner_exit_code 缺失直接失败', 'd1_rc_missing', case_missing_rc, 'runner_exit_code')

    # D1-4 封签阶段拒绝缺失/非整数 runner 退出码
    seal_reject_ok = True
    for bad_rc in (None, True, '0', 0.0):
        try:
            gate_mod.seal_shard(make_raw(reg, p1, p1['shards'][0]), p1, 0, '100', '1',
                                'a' * 40, runner_exit_code=bad_rc, registry=reg)
            seal_reject_ok = False
        except gate_mod.GateError:
            pass
    check('D1-4 封签拒绝缺失/布尔/字符串/浮点 runner_exit_code', seal_reject_ok)

    # D1-5 PASS 与失败断言计数矛盾（total 自洽但 failed>0）
    def case_counts_failed(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['counts'] = [3, 2, 1]
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-5 PASS 套件断言计数失败数非 0 直接失败', 'd1_counts_failed',
              case_counts_failed, '断言计数')

    # D1-6 断言计数总数不自洽
    def case_counts_inconsistent(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['counts'] = [5, 3, 0]
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-6 断言计数不自洽（total != passed+failed）直接失败',
              'd1_counts_inconsistent', case_counts_inconsistent, '断言计数')

    # D1-7 PASS 套件退出码/阻塞/超时/中断状态矛盾
    def case_pass_exit_mismatch(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['exit'] = 1
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-7 PASS 套件退出码非 0 状态矛盾直接失败', 'd1_pass_exit',
              case_pass_exit_mismatch, '退出码')

    def case_pass_blocked_mismatch(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['blocked'] = True
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-8 PASS 套件 blocked=True 状态矛盾直接失败', 'd1_pass_blocked',
              case_pass_blocked_mismatch, 'blocked')

    def case_pass_timeout_mismatch(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['timeout'] = True
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-9 PASS 套件 timeout=True 状态矛盾直接失败', 'd1_pass_timeout',
              case_pass_timeout_mismatch, '超时')

    def case_pass_reason_mismatch(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['reason'] = 'timeout after 1s'
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-10 PASS 套件 reason 为 timeout/interrupted 矛盾直接失败', 'd1_pass_reason',
              case_pass_reason_mismatch, 'reason')

    # D1-11 关键计数/状态字段类型非法（bool/null/字符串/负数冒充 0）
    def case_raw_count_bool(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['pass'] = True
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-11 报告 pass=True（bool 冒充整数）直接失败', 'd1_pass_bool',
              case_raw_count_bool, '计数类型非法')

    def case_raw_skip_null(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['skip'] = None
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-12 报告 skip=null（异常数据冒充 0）直接失败', 'd1_skip_null',
              case_raw_skip_null, '计数类型非法')

    def case_raw_neg_count(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['fail'] = -1
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-13 报告 fail=-1（负整数）直接失败', 'd1_neg_count',
              case_raw_neg_count, '计数类型非法')

    def case_row_counts_bool(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['counts'] = [True, True, False]
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-14 行断言计数含 bool 直接失败', 'd1_row_counts_bool',
              case_row_counts_bool, '断言计数')

    def case_row_exit_bool(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['exit'] = False
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-15 行 exit=False（bool 冒充 0）直接失败', 'd1_row_exit_bool',
              case_row_exit_bool, 'exit')

    def case_row_ok_int(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['ok'] = 1
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-16 行 ok=1（非布尔状态）直接失败', 'd1_row_ok_int',
              case_row_ok_int, '状态类型非法')

    def case_row_timeout_null(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['timeout'] = None
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D1-17 行 timeout=null（非布尔状态）直接失败', 'd1_row_timeout_null',
              case_row_timeout_null, 'timeout')

    # D2 语法检查完整性
    def case_syntax_empty(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['syntax'] = []
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    p_syn = fail_case('D2-1 语法检查清单为空直接失败', 'd2_syntax_empty',
                      case_syntax_empty, '语法检查')
    check('D2-2 空语法检查使 syntax_checks_valid 检查为 FAIL',
          p_syn is not None and p_syn['m4a2_gate']['checks'].get('syntax_checks_valid') is False,
          p_syn and p_syn['m4a2_gate']['checks'].get('syntax_checks_valid'))

    def case_syntax_missing(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['syntax'] = raw['syntax'][:-1]
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D2-3 语法检查缺失文件直接失败', 'd2_syntax_missing',
              case_syntax_missing, '语法检查缺失文件')

    def case_syntax_skip(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['syntax'][0] = [raw['syntax'][0][0], None, ['SKIP: 未找到 node']]
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D2-4 语法检查存在 SKIP 直接失败', 'd2_syntax_skip',
              case_syntax_skip, 'SKIP')

    def case_syntax_fail(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['syntax'][0] = [raw['syntax'][0][0], False, ['SyntaxError']]
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D2-5 语法检查存在 FAIL 直接失败', 'd2_syntax_fail',
              case_syntax_fail, '语法检查失败')

    def case_syntax_bad_status(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['syntax'][0] = [raw['syntax'][0][0], 'yes', []]
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D2-6 语法检查结果状态非法直接失败', 'd2_syntax_bad_status',
              case_syntax_bad_status, '语法检查结果状态非法')

    def case_syntax_bad_item(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['syntax'][0] = ['only-rel-path']
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D2-7 语法检查条目结构非法直接失败', 'd2_syntax_bad_item',
              case_syntax_bad_item, '语法检查')

    # D3 封签计划与注册表一致性
    def case_plan_shard_mismatch(d):
        def mut_rep(sh, rep):
            if sh['id'] == 0:
                rep['plan_shard']['estimated_seconds'] = 9999.0
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_report=mut_rep), tag='x')
    p_ps = fail_case('D3-1 plan_shard 封签与权威计划不一致直接失败', 'd3_plan_shard',
                     case_plan_shard_mismatch, 'plan_shard')
    check('D3-2 plan_shard 不一致使 plan_shard_matches 检查为 FAIL',
          p_ps is not None and p_ps['m4a2_gate']['checks'].get('plan_shard_matches') is False,
          p_ps and p_ps['m4a2_gate']['checks'].get('plan_shard_matches'))

    def case_plan_shard_missing(d):
        def mut_rep(sh, rep):
            if sh['id'] == 0:
                rep.pop('plan_shard', None)
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_report=mut_rep), tag='x')
    fail_case('D3-3 plan_shard 缺失直接失败', 'd3_plan_shard_missing',
              case_plan_shard_missing, 'plan_shard')

    def case_wrong_file(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['file'] = 'tests/wrong_file.py'
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D3-4 套件 ID 正确但 file 与正式注册表不一致直接失败', 'd3_wrong_file',
              case_wrong_file, 'file 与正式注册表不一致')

    def case_wrong_kind(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['kind'] = 'bogus-kind'
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D3-5 套件 ID 正确但 kind 与正式注册表不一致直接失败', 'd3_wrong_kind',
              case_wrong_kind, 'kind 与正式注册表不一致')

    multi_shard_id = next(s['id'] for s in p1['shards'] if len(s['suites']) >= 2)

    def case_selection_mismatch(d):
        def mut_rep(sh, rep):
            if sh['id'] == multi_shard_id:
                rep['runner']['selection'] = list(reversed(rep['runner']['selection']))
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_report=mut_rep), tag='x')
    fail_case('D3-6 selection 与计划不一致直接失败', 'd3_selection',
              case_selection_mismatch, 'selection')

    def case_selection_missing(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw.pop('selection', None)
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D3-7 selection 缺失直接失败', 'd3_selection_missing',
              case_selection_missing, 'selection')

    def case_order_mismatch(d):
        def mut(sh, raw):
            if sh['id'] == multi_shard_id:
                raw['suite_execution_order'] = list(reversed(raw['suite_execution_order']))
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    fail_case('D3-8 suite_execution_order 与计划执行顺序不一致直接失败', 'd3_order',
              case_order_mismatch, 'suite_execution_order')

    # D1-18 不可解析断言计数 None 继续合法保留
    def case_counts_none_ok(d):
        def mut(sh, raw):
            if sh['id'] == 0:
                raw['results'][0]['counts'] = None
        return run_aggregate(d, p1, reg, write_reports(d, p1, reg, mutate_raw=mut), tag='x')
    code_n, errs_n, payload_n, _ojn, _omn = case_counts_none_ok(os.path.join(tmp, 'd1_none_counts'))
    n_counts = next((r.get('counts') for r in payload_n['results']
                     if r['name'] == p1['shards'][0]['suites'][0]), 'MISSING') \
        if payload_n else 'NO_PAYLOAD'
    check('D1-18 不可解析断言计数 counts=None 继续合法保留且不虚构数量',
          code_n == 0 and payload_n is not None and payload_n['verdict'] == 'PASS'
          and n_counts is None and not errs_n, (code_n, n_counts, errs_n[:2]))

    # D4 报告新鲜度（隔离目录 + 模拟 runner，不启动真实测试）
    reg_f = make_registry(['f1', 'f2'])
    plan_f = plan_mod.generate_plan(reg_f, {'f1': 10.0, 'f2': 5.0}, mode='serial')
    fresh_root = os.path.join(tmp, 'freshness')
    os.makedirs(fresh_root, exist_ok=True)
    plan_f_path = os.path.join(fresh_root, 'plan.json')
    with open(plan_f_path, 'w', encoding='utf-8') as f:
        json.dump(plan_f, f, ensure_ascii=False)
    orig_registry = gate_mod._registry
    orig_subprocess_run = gate_mod.subprocess.run

    class _Proc(object):
        def __init__(self, rc):
            self.returncode = rc

    try:
        gate_mod._registry = lambda: reg_f
        d_stale = os.path.join(fresh_root, 'stale')
        out_stale = os.path.join(d_stale, 'shard-0')
        raw_stale_json = os.path.join(d_stale, 'shard-0.raw.json')
        raw_stale_md = os.path.join(d_stale, 'shard-0.raw.md')
        os.makedirs(out_stale, exist_ok=True)
        old_raw = make_raw(reg_f, plan_f, plan_f['shards'][0])
        with open(raw_stale_json, 'w', encoding='utf-8') as f:
            json.dump(old_raw, f, ensure_ascii=False)
        stale_report_path = os.path.join(out_stale, 'shard-report.json')
        with open(stale_report_path, 'w', encoding='utf-8') as f:
            json.dump({'stale': 'old-success-report'}, f)
        keep_user = os.path.join(out_stale, 'user-keep.txt')
        with open(keep_user, 'w', encoding='utf-8') as f:
            f.write('keep-me')
        other_shard = os.path.join(d_stale, 'shard-1')
        os.makedirs(other_shard, exist_ok=True)
        other_report = os.path.join(other_shard, 'shard-report.json')
        with open(other_report, 'w', encoding='utf-8') as f:
            f.write('{"other":"shard"}')

        gate_mod.subprocess.run = lambda cmd, cwd=None, **kw: _Proc(0)
        rc_stale = gate_mod.run_shard(plan_f_path, 0, raw_stale_json, raw_stale_md,
                                      out_stale, run_id='200', run_attempt='2',
                                      head_sha='c' * 40)
        check('D4-1 旧报告已存在且本轮 runner 返回 0 但未生成新报告 → 失败且不重新封签',
              rc_stale == 125 and not os.path.exists(stale_report_path)
              and not os.path.exists(raw_stale_json)
              and open(keep_user, encoding='utf-8').read() == 'keep-me'
              and open(other_report, encoding='utf-8').read() == '{"other":"shard"}',
              (rc_stale, os.path.exists(stale_report_path)))

        d_new = os.path.join(fresh_root, 'fresh')
        out_new = os.path.join(d_new, 'shard-0')
        raw_new_json = os.path.join(d_new, 'shard-0.raw.json')
        raw_new_md = os.path.join(d_new, 'shard-0.raw.md')
        os.makedirs(out_new, exist_ok=True)
        with open(os.path.join(out_new, 'shard-report.json'), 'w', encoding='utf-8') as f:
            json.dump({'stale': 'old'}, f)

        def _fake_write(cmd, cwd=None, **kw):
            i_json = cmd.index('--json') + 1
            i_md = cmd.index('--report') + 1
            raw = make_raw(reg_f, plan_f, plan_f['shards'][0])
            with open(cmd[i_json], 'w', encoding='utf-8') as f:
                json.dump(raw, f, ensure_ascii=False)
            with open(cmd[i_md], 'w', encoding='utf-8') as f:
                f.write('# fresh report\n')
            return _Proc(0)

        gate_mod.subprocess.run = _fake_write
        rc_new = gate_mod.run_shard(plan_f_path, 0, raw_new_json, raw_new_md, out_new,
                                    run_id='200', run_attempt='2', head_sha='c' * 40)
        rep_new_path = os.path.join(out_new, 'shard-report.json')
        rep_new = json.load(open(rep_new_path, encoding='utf-8')) \
            if os.path.isfile(rep_new_path) else {}
        check('D4-2 本轮生成新报告 → 正常封签为当前 run_id/attempt/SHA 且证据写入',
              rc_new == 0 and rep_new.get('identity', {}).get('run_id') == '200'
              and rep_new.get('identity', {}).get('run_attempt') == '2'
              and rep_new.get('identity', {}).get('head_sha') == 'c' * 40
              and rep_new.get('runner_exit_code') == 0
              and os.path.isfile(raw_new_json)
              and os.path.isfile(os.path.join(out_new, 'shard-summary.md')),
              (rc_new, rep_new.get('identity')))
        code_f, errs_f, payload_f, _ojf, _omf = run_aggregate(
            d_new, plan_f, reg_f, out_new, tag='fresh', run_id='200',
            attempt='2', sha='c' * 40)
        check('D4-3 本轮新报告经统一汇总门禁仍正常 PASS（串行回退口径）',
              code_f == 0 and payload_f is not None and payload_f['verdict'] == 'PASS'
              and payload_f['pass'] == 2 and not errs_f, (code_f, errs_f[:2]))
    finally:
        gate_mod._registry = orig_registry
        gate_mod.subprocess.run = orig_subprocess_run

    # ================= CI-Q1：artifact 重跑兼容性专项故障注入 =================
    orig_registry_q = gate_mod._registry
    orig_run_q = gate_mod.subprocess.run
    try:
        q_root = os.path.join(tmp, 'ciq1')
        os.makedirs(q_root, exist_ok=True)

        def qdir(name):
            d = os.path.join(q_root, name)
            os.makedirs(d, exist_ok=True)
            return d

        def q_plan(d, plan=p1):
            path = os.path.join(d, 'plan.json')
            with open(path, 'w', encoding='utf-8') as f:
                json.dump(plan, f, ensure_ascii=False)
            return path

        def q_identity(d, plan=p1, attempt='1', run_id='100', sha='a' * 40,
                       tag='identity', mutate=None):
            path = os.path.join(d, tag + '.json')
            payload = gate_mod.seal_plan(plan, path, run_id, attempt, sha, registry=reg)
            if mutate:
                mutate(payload)
                with open(path, 'w', encoding='utf-8') as f:
                    json.dump(payload, f, ensure_ascii=False)
            return path

        def q_reports(d, attempts=None, mutate_raw=None, mutate_report=None,
                      run_id='100', sha='a' * 40, skip=None, nested=True,
                      extra_dirs=None, duplicate_sub=None,
                      extra_dir_report=None):
            rd = os.path.join(d, 'downloaded-shards')
            os.makedirs(rd, exist_ok=True)
            attempts = attempts or {}
            skip = set(skip or [])
            for shard in p1['shards']:
                sid = shard['id']
                if sid in skip:
                    continue
                att = str(attempts.get(sid, '1'))
                raw = make_raw(reg, p1, shard, run_id=run_id, attempt=att, sha=sha)
                if mutate_raw:
                    mutate_raw(shard, raw)
                rep = gate_mod.seal_shard(raw, p1, sid, run_id, att, sha,
                                          runner_exit_code=0, registry=reg)
                if mutate_report:
                    mutate_report(shard, rep)
                art = 'test-shard-%d-%s' % (sid, run_id)
                sub = (os.path.join(rd, art, 'ci-artifacts', 'shard-%d' % sid)
                       if nested else os.path.join(rd, art))
                os.makedirs(sub, exist_ok=True)
                with open(os.path.join(sub, 'shard-report.json'), 'w', encoding='utf-8') as f:
                    json.dump(rep, f, ensure_ascii=False, indent=2)
                if duplicate_sub is not None and sid == duplicate_sub:
                    dup = os.path.join(rd, art, 'dup')
                    os.makedirs(dup, exist_ok=True)
                    with open(os.path.join(dup, 'shard-report.json'), 'w', encoding='utf-8') as f:
                        json.dump(rep, f, ensure_ascii=False)
            for name in (extra_dirs or {}):
                full = os.path.join(rd, name)
                os.makedirs(full, exist_ok=True)
                with open(os.path.join(full, 'note.txt'), 'w', encoding='utf-8') as f:
                    f.write('extra')
            if extra_dir_report:
                for name, rep in extra_dir_report.items():
                    full = os.path.join(rd, name)
                    os.makedirs(full, exist_ok=True)
                    with open(os.path.join(full, 'shard-report.json'), 'w', encoding='utf-8') as f:
                        json.dump(rep, f, ensure_ascii=False)
            return rd

        def q_run(d, tag, rd, pp, ip, attempt='1', run_id='100', sha='a' * 40,
                  shard_jobs_status='success', plan_job_status='success'):
            oj = os.path.join(d, tag + '.json')
            om = os.path.join(d, tag + '.md')
            code, errs = gate_mod.aggregate_gate(
                pp, rd, oj, om, run_id, attempt, sha,
                shard_jobs_status=shard_jobs_status,
                plan_job_status=plan_job_status,
                registry=reg, plan_identity_path=ip,
                strict_artifact_layout=True)
            payload = json.load(open(oj, encoding='utf-8')) if os.path.isfile(oj) else None
            return code, errs, payload

        # Q1 正常首次运行
        d = qdir('normal')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, pp, ip)
        check('Q1 正常首次运行：稳定命名+计划身份+严格布局 PASS',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs
              and payload['workflow']['plan_run_attempt'] == '1'
              and payload['m4a2_gate']['checks'].get('plan_identity_valid') is True
              and payload['m4a2_gate']['checks'].get('artifact_layout_valid') is True
              and payload['pass'] == 8, (code, errs[:2]))

        # Q2 第一次成功计划 + 第二次单个分片重跑（plan attempt=1，shard3=2）
        d = qdir('single_rerun')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        rd = q_reports(d, attempts={3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='2')
        check('Q2 首次成功计划 + 第二次单分片重跑 PASS（混合可信代次）',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs
              and payload['pass'] == 8, (code, errs[:2]))

        # Q3 第三次重复重跑：多分片先后重跑（attempt 1/2/3 混合）
        d = qdir('third_rerun')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        rd = q_reports(d, attempts={2: '2', 3: '3'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='3')
        check('Q3 第三次重复重跑 PASS（plan=1，shards 1/2/3 混合）',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs,
              (code, errs[:2]))

        # Q3b 多个分片重跑
        d = qdir('multi_rerun')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        rd = q_reports(d, attempts={1: '2', 3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='2')
        check('Q3b 多个分片同时重跑 PASS',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs,
              (code, errs[:2]))

        # Q3c 最终汇总 job 单独重跑（plan=1，shards=1/2，expected=3）
        d = qdir('summary_only')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        rd = q_reports(d, attempts={2: '2', 3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='3')
        check('Q3c 最终汇总 Job 单独重跑 PASS（不要求分片重跑）',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs,
              (code, errs[:2]))

        # Q4 全量重跑与 artifact 重名（plan attempt=2 + 全部分片 attempt=2）
        d = qdir('full_rerun')
        pp = q_plan(d); ip = q_identity(d, attempt='2')
        rd = q_reports(d, attempts={0: '2', 1: '2', 2: '2', 3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='2')
        check('Q4 全量重跑（稳定 artifact 名 overwrite 覆盖）PASS',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs
              and payload['workflow']['plan_run_attempt'] == '2', (code, errs[:2]))

        # Q4b 计划在当前代次重跑时，旧代次分片结果必须拒绝（不可混用旧成功）
        d = qdir('full_rerun_stale')
        pp = q_plan(d); ip = q_identity(d, attempt='2')
        rd = q_reports(d, attempts={0: '1', 1: '2', 2: '2', 3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='2')
        check('Q4b 当前代次计划 + 旧代次分片报告被拒绝（过期）',
              code != 0 and payload and payload['verdict'] == 'FAIL'
              and any('过期' in e for e in errs), (code, errs[:2]))

        # Q5 单个分片结果覆盖：旧成功被新成功覆盖，最终按当前稳定产物 PASS
        d = qdir('single_overwrite')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        q_reports(d, attempts={3: '1'},
                  mutate_report=lambda sh, rep: rep.update({'runner_exit_code': 1})
                  if sh['id'] == 3 else None)
        rd = q_reports(d, attempts={3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='2')
        check('Q5 单个分片结果覆盖（同一稳定 artifact 仅保留最新 attempt=2）PASS',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs,
              (code, errs[:2]))

        # Q6 缺失 shard plan / 缺失计划身份
        d = qdir('missing_plan_identity')
        pp = q_plan(d); ip = os.path.join(d, 'not-exist-identity.json')
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q6 缺失计划身份封签直接失败关闭',
              code != 0 and payload and payload['verdict'] == 'FAIL'
              and any('计划身份文件不可读取' in e for e in errs), (code, errs[:2]))
        d = qdir('missing_plan_file')
        ip = q_identity(d)
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, os.path.join(d, 'missing-plan.json'), ip, attempt='1')
        check('Q6b 缺失分片计划文件直接失败关闭',
              code != 0 and payload and payload['verdict'] == 'FAIL'
              and any('计划文件缺失' in e or '计划不可读取' in e for e in errs), (code, errs[:2]))

        # Q7 缺失分片结果 / 缺失产物目录
        d = qdir('missing_shard')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d, skip={3})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q7 缺失分片结果/产物目录失败（严格布局）',
              code != 0 and payload and payload['verdict'] == 'FAIL'
              and any('缺少分片' in e for e in errs), (code, errs[:3]))

        # Q8 错误 commit SHA（计划身份与报告两层）
        d = qdir('wrong_sha')
        pp = q_plan(d); ip = q_identity(d, sha='b' * 40)
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q8 计划身份错误 commit SHA 被拒绝',
              code != 0 and payload and any('提交不一致' in e for e in errs), (code, errs[:2]))
        d = qdir('wrong_report_sha')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d, sha='b' * 40)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q8b 分片报告错误 commit SHA 被拒绝',
              code != 0 and payload and any('提交不一致' in e for e in errs), (code, errs[:2]))

        # Q9 错误 run ID（计划身份与报告）
        d = qdir('wrong_run')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d, run_id='99')
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q9 分片报告错误 run_id 被拒绝',
              code != 0 and payload and any('run_id' in e for e in errs), (code, errs[:2]))
        d = qdir('wrong_plan_run')
        pp = q_plan(d); ip = q_identity(d, run_id='99')
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q9b 计划身份错误 run_id 被拒绝',
              code != 0 and payload and any('run_id' in e for e in errs), (code, errs[:2]))

        # Q10 错误计划摘要（报告 plan_digest 与计划身份 plan_digest）
        d = qdir('wrong_plan_digest_report')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d, mutate_report=lambda sh, rep: rep['identity'].update(
            {'plan_digest': '0' * 64}) if sh['id'] == 0 else None)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q10 分片报告错误 plan_digest 被拒绝',
              code != 0 and payload and any('plan_digest' in e for e in errs), (code, errs[:2]))
        d = qdir('wrong_plan_digest_identity')
        pp = q_plan(d)
        ip = q_identity(d, mutate=lambda p: p['identity'].update({'plan_digest': '0' * 64}))
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q10b 计划身份错误 plan_digest 被拒绝',
              code != 0 and payload and any('计划身份' in e and 'plan_digest' in e for e in errs),
              (code, errs[:2]))

        # Q11 重复分片 / 未知或过期命名产物目录
        d = qdir('dup_shard')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d, duplicate_sub=0)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q11 同一分片产物内重复 shard-report.json 被拒绝',
              code != 0 and payload and any('必须恰好包含一个' in e or '重复' in e for e in errs),
              (code, errs[:2]))
        d = qdir('legacy_dir')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d, extra_dirs={'test-shard-0-100-1': True})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q11b 旧 attempt 命名/未知分片产物目录被严格布局拒绝',
              code != 0 and payload and any('布局' in e for e in errs), (code, errs[:2]))

        # Q12 失败结果不能被旧成功结果掩盖
        d = qdir('fail_not_masked')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        # 先写入全部分片 attempt=1 成功产物，再让 shard3 在 attempt=2 失败覆盖同目录
        old_rd = q_reports(d, attempts={})
        # 保存 shard3 旧成功报告用于尝试“历史成功”并存
        old_rep_path = os.path.join(old_rd, 'test-shard-3-100', 'ci-artifacts', 'shard-3', 'shard-report.json')
        old_success = json.load(open(old_rep_path, encoding='utf-8'))
        # 读取全部 shard 旧成功报告以便构造并存旧成功目录
        old_reports = {}
        for sid in range(4):
            p = os.path.join(old_rd, 'test-shard-%d-100' % sid, 'ci-artifacts', 'shard-%d' % sid, 'shard-report.json')
            old_reports['test-shard-%d-100-1' % sid] = json.load(open(p, encoding='utf-8'))
        rd = q_reports(d, attempts={3: '2'},
                       mutate_raw=lambda sh, raw: raw['results'][0].update(
                           {'ok': False, 'exit': 1, 'fails': ['FAIL CI-Q1 proof']}) if sh['id'] == 3 else None,
                       mutate_report=lambda sh, rep: rep.update({'runner_exit_code': 1})
                       if sh['id'] == 3 else None,
                       extra_dir_report=old_reports)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='2')
        check('Q12 attempt=2 失败分片不得被 attempt=1 历史成功掩盖（同时旧命名目录被拒绝）',
              code != 0 and payload and payload['verdict'] == 'FAIL'
              and any('布局' in e or '未通过' in e or 'runner_exit_code' in e for e in errs),
              (code, errs[:3]))

        # Q13 计划身份 run_attempt 超前于当前代次
        d = qdir('future_plan_attempt')
        pp = q_plan(d); ip = q_identity(d, attempt='3')
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='2')
        check('Q13 计划身份 run_attempt 超前当前代次被拒绝',
              code != 0 and payload and any('超前' in e or '过期' in e for e in errs), (code, errs[:2]))

        # Q14 计划身份封签 API 校验
        d = qdir('seal_api')
        good = gate_mod.seal_plan(p1, os.path.join(d, 'id.json'), '100', '1', 'a' * 40, registry=reg)
        bad_attempt = False
        try:
            gate_mod.seal_plan(p1, os.path.join(d, 'bad.json'), '100', '0', 'a' * 40, registry=reg)
        except Exception:
            bad_attempt = True
        check('Q14 seal_plan 生成合法身份并拒绝非法 run_attempt',
              good['kind'] == 'm4a2-plan-identity' and good['identity']['run_attempt'] == '1'
              and good['identity']['plan_digest'] == p1['plan_digest'] and bad_attempt,
              good['identity'])

        # Q15 run_shard：接受复用旧计划身份（attempt=1 < 当前=2），拒绝错误身份且不执行测试
        d = qdir('run_shard_identity')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        gate_mod._registry = lambda: reg
        raw_json = os.path.join(d, 'shard-0.raw.json')
        raw_md = os.path.join(d, 'shard-0.raw.md')
        out_dir = os.path.join(d, 'shard-0')
        called = {'n': 0}

        def _fake_run_q(cmd, cwd=None, **kw):
            called['n'] += 1
            i_json = cmd.index('--json') + 1
            i_md = cmd.index('--report') + 1
            raw = make_raw(reg, p1, p1['shards'][0])
            with open(cmd[i_json], 'w', encoding='utf-8') as f:
                json.dump(raw, f, ensure_ascii=False)
            with open(cmd[i_md], 'w', encoding='utf-8') as f:
                f.write('# q report\n')
            return _Proc(0)

        gate_mod.subprocess.run = _fake_run_q
        rc_ok = gate_mod.run_shard(pp, 0, raw_json, raw_md, out_dir,
                                   run_id='100', run_attempt='2', head_sha='a' * 40,
                                   plan_identity_path=ip)
        rep_ok = json.load(open(os.path.join(out_dir, 'shard-report.json'), encoding='utf-8')) \
            if os.path.isfile(os.path.join(out_dir, 'shard-report.json')) else {}
        check('Q15 run_shard 接受复用的旧计划身份并封签当前 attempt=2',
              rc_ok == 0 and called['n'] == 1
              and rep_ok.get('identity', {}).get('run_attempt') == '2'
              and rep_ok.get('identity', {}).get('run_id') == '100',
              (rc_ok, called, rep_ok.get('identity')))
        # 错误身份：错误 SHA，必须在执行 runner 前失败
        bad_ip = q_identity(d, attempt='1', sha='b' * 40, tag='bad-identity')
        called['n'] = 0
        rc_bad = gate_mod.run_shard(pp, 0, os.path.join(d, 'bad.raw.json'),
                                    os.path.join(d, 'bad.raw.md'),
                                    os.path.join(d, 'bad-out'),
                                    run_id='100', run_attempt='2', head_sha='a' * 40,
                                    plan_identity_path=bad_ip)
        check('Q15b run_shard 错误计划身份在运行测试前失败关闭',
              rc_bad == 125 and called['n'] == 0, (rc_bad, called))
        # 缺失身份文件
        rc_missing = gate_mod.run_shard(pp, 0, os.path.join(d, 'miss.raw.json'),
                                        os.path.join(d, 'miss.raw.md'),
                                        os.path.join(d, 'miss-out'),
                                        run_id='100', run_attempt='2', head_sha='a' * 40,
                                        plan_identity_path=os.path.join(d, 'missing-id.json'))
        check('Q15c run_shard 缺失计划身份文件失败关闭',
              rc_missing == 125 and called['n'] == 0, (rc_missing, called))

        # Q16 重跑分片在运行/上传前异常退出：旧代次成功产物仍在，但分片 job 失败必须失败关闭
        d = qdir('stale_success_job_failed')
        pp = q_plan(d); ip = q_identity(d, attempt='1')
        rd = q_reports(d)  # 仅保留 attempt=1 的旧成功产物（本轮重跑未上传新产物）
        code, errs, payload = q_run(d, 'out_fail', rd, pp, ip, attempt='2',
                                    shard_jobs_status='failure')
        check('Q16 重跑分片未上传新产物、旧成功产物仍在但 job 失败 → 失败关闭',
              code != 0 and payload and payload['verdict'] == 'FAIL'
              and any('分片 job' in e for e in errs)
              and payload['m4a2_gate']['checks'].get('all_shard_jobs_success') is False,
              (code, errs[:2]))
        code, errs, payload = q_run(d, 'out_ok', rd, pp, ip, attempt='2')
        check('Q16b 同一旧成功产物在分片 job 全部成功时可合法复用（对照）',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs,
              (code, errs[:2]))

        # Q17 Attempt 2 重新生成计划，Attempt 3 单独重跑 aggregate
        d = qdir('plan2_agg3')
        pp = q_plan(d); ip = q_identity(d, attempt='2')
        rd = q_reports(d, attempts={0: '2', 1: '2', 2: '2', 3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='3')
        check('Q17 计划在 attempt=2 重新生成、attempt=3 单独重跑 aggregate PASS',
              code == 0 and payload and payload['verdict'] == 'PASS' and not errs
              and payload['workflow']['plan_run_attempt'] == '2', (code, errs[:2]))
        d = qdir('plan2_agg3_stale')
        pp = q_plan(d); ip = q_identity(d, attempt='2')
        rd = q_reports(d, attempts={0: '1', 1: '2', 2: '2', 3: '2'})
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='3')
        check('Q17b 计划在 attempt=2 重新生成后，attempt=1 旧分片在 attempt=3 被拒绝',
              code != 0 and payload and payload['verdict'] == 'FAIL'
              and any('早于计划身份' in e or '过期' in e for e in errs), (code, errs[:2]))

        # Q18 当前有效计划与分片报告的 registry_digest 必须一致
        d = qdir('wrong_registry_report')
        pp = q_plan(d); ip = q_identity(d)
        rd = q_reports(d, mutate_report=lambda sh, rep: rep['identity'].update(
            {'registry_digest': '0' * 64}) if sh['id'] == 0 else None)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q18a 分片报告错误 registry_digest 被拒绝',
              code != 0 and payload and any('registry_digest' in e for e in errs),
              (code, errs[:2]))
        d = qdir('wrong_registry_identity')
        pp = q_plan(d)
        ip = q_identity(d, mutate=lambda p: p['identity'].update(
            {'registry_digest': '0' * 64}))
        rd = q_reports(d)
        code, errs, payload = q_run(d, 'out', rd, pp, ip, attempt='1')
        check('Q18b 计划身份错误 registry_digest 被拒绝',
              code != 0 and payload and any('registry_digest' in e for e in errs),
              (code, errs[:2]))

        # Q19 PR 合成 merge commit 与 push commit 共用同一事件 SHA 口径
        wf_text = open(os.path.join(ROOT, '.github', 'workflows', 'tests.yml'),
                       encoding='utf-8').read()
        check('Q19 workflow 三处身份统一使用事件 GITHUB_SHA（PR merge commit / push 同口径）',
              wf_text.count('--head-sha "$GITHUB_SHA"') == 2
              and wf_text.count('--expected-sha "$GITHUB_SHA"') == 1
              and wf_text.count('--run-id "$GITHUB_RUN_ID"') == 2
              and wf_text.count('--run-attempt "$GITHUB_RUN_ATTEMPT"') == 2
              and '--expected-run-id "$GITHUB_RUN_ID"' in wf_text
              and '--expected-run-attempt "$GITHUB_RUN_ATTEMPT"' in wf_text
              and 'pull_request.head.sha' not in wf_text
              and 'github.head_ref' not in wf_text,
              (wf_text.count('--head-sha "$GITHUB_SHA"'),
               wf_text.count('--expected-sha "$GITHUB_SHA"')))
    finally:
        gate_mod._registry = orig_registry_q
        gate_mod.subprocess.run = orig_run_q

    # 清理临时目录
    shutil.rmtree(tmp, ignore_errors=True)
    print('')
    print('共 %d 项，PASS %d，FAIL %d' % (PASS + FAIL, PASS, FAIL))
    if FAILURES:
        print('失败项: ' + ', '.join(FAILURES))
    return 0 if FAIL == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
