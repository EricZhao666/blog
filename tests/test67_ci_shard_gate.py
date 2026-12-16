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
        'blocked_tests': [], 'syntax': [['js/a.js', True, []]],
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
                  mutate_raw=None):
    reports_dir = os.path.join(tmp, 'reports')
    os.makedirs(reports_dir, exist_ok=True)
    for shard in plan['shards']:
        raw = make_raw(reg, plan, shard, run_id=run_id, attempt=attempt, sha=sha)
        if mutate_raw:
            mutate_raw(shard, raw)
        rep = gate_mod.seal_shard(raw, plan, shard['id'], run_id, attempt, sha,
                                  runner_exit_code=0, registry=reg)
        sub = os.path.join(reports_dir, 'test-shard-%d-%s-%s' % (shard['id'], run_id, attempt))
        os.makedirs(sub, exist_ok=True)
        with open(os.path.join(sub, 'shard-report.json'), 'w', encoding='utf-8') as f:
            json.dump(rep, f, ensure_ascii=False, indent=2)
    return reports_dir


def run_aggregate(tmp, plan, reg, reports_dir, tag='out', run_id='100',
                  attempt='1', sha='a' * 40, shard_jobs_status='success',
                  plan_job_status='success', plan_path=None):
    out_json = os.path.join(tmp, tag + '.json')
    out_md = os.path.join(tmp, tag + '.md')
    pp = plan_path or os.path.join(tmp, tag + '-plan.json')
    if plan is not None and plan_path is None:
        with open(pp, 'w', encoding='utf-8') as f:
            json.dump(plan, f, ensure_ascii=False)
    code, errors = gate_mod.aggregate_gate(
        pp, reports_dir, out_json, out_md, run_id, attempt, sha,
        shard_jobs_status=shard_jobs_status, plan_job_status=plan_job_status,
        registry=reg)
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
    check('A25 分片产物名称唯一（含 shard_id/run_id/run_attempt）且独立上传',
          'test-shard-${{ matrix.shard_id }}-${{ github.run_id }}-${{ github.run_attempt }}'
          in wf and 'shard-plan-${{ github.run_id }}-${{ github.run_attempt }}' in wf
          and 'test-report-${{ github.run_id }}-${{ github.run_attempt }}' in wf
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

    # 清理临时目录
    shutil.rmtree(tmp, ignore_errors=True)
    print('')
    print('共 %d 项，PASS %d，FAIL %d' % (PASS + FAIL, PASS, FAIL))
    if FAILURES:
        print('失败项: ' + ', '.join(FAILURES))
    return 0 if FAIL == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
