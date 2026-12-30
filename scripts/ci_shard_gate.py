#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4A-2：CI 分片执行封签与统一汇总验收门禁。

两个子命令：
  run-shard  在分片 job 内调用既有 scripts/run_tests.py（--workers 1），
             然后把 runner 原始 JSON 连同身份元数据封签为 shard-report.json；
  aggregate  在汇总 job 内校验全部分片报告的身份/覆盖/状态/断言，输出兼容
             既有消费者的总 JSON + Markdown；任何缺失、过期、重复、失败、
             SKIP/BLOCKED、超时/中断、身份不一致都会失败（退出码 1）。

负向测试使用隔离目录与模拟报告，不依赖真实 GitHub Actions。
"""
import argparse
import copy
import importlib.util
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.dirname(os.path.abspath(__file__))
if SCRIPTS not in sys.path:
    sys.path.insert(0, SCRIPTS)

import ci_shard_plan as plan_mod  # noqa: E402

REPORT_SCHEMA_VERSION = 1
REPORT_KIND = 'm4a2-shard-report'
PLAN_IDENTITY_SCHEMA_VERSION = 1
PLAN_IDENTITY_KIND = 'm4a2-plan-identity'


class GateError(Exception):
    pass


def _runner():
    script = os.path.join(ROOT, 'scripts', 'run_tests.py')
    spec = importlib.util.spec_from_file_location('m4a2_gate_runner', script)
    if spec is None or spec.loader is None:
        raise GateError('无法加载 run_tests.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _registry():
    return plan_mod.load_registry()


def _is_int(value):
    """严格整数：排除 bool（Python 中 True/False 是 int 子类）。"""
    return isinstance(value, int) and not isinstance(value, bool)


def _is_nonneg_int(value):
    return _is_int(value) and value >= 0


def _expected_syntax_files():
    """与 runner 的 syntax_checks() 使用同一文件发现契约，不硬编码文件数量。"""
    runner = _runner()
    files = []
    for f in runner.collect_files(['js', '', 'tests', 'scripts'], '.js'):
        files.append(os.path.relpath(f, runner.ROOT))
    for f in runner.collect_files(['', 'tests', 'scripts'], '.py'):
        files.append(os.path.relpath(f, runner.ROOT))
    return files


def _validate_counts_value(counts):
    """counts 允许 None（不可解析口径），否则必须是自洽的三元非负整数。"""
    if counts is None:
        return None
    if not isinstance(counts, (list, tuple)) or len(counts) != 3:
        return '断言计数结构非法（必须为长度 3 的非负整数列表或 null）: %r' % (counts,)
    if not all(_is_nonneg_int(x) for x in counts):
        return '断言计数类型非法（必须为非负整数，禁止 bool/null/负数）: %r' % (counts,)
    total, passed, failed = counts
    if total != passed + failed:
        return '断言计数不自洽: total=%d passed=%d failed=%d' % (total, passed, failed)
    return None


def _validate_syntax_block(syntax, shard_id, expected_files):
    """D2：校验语法检查清单真实完成、结构合法、覆盖 runner 发现契约且全成功。"""
    errors = []
    if not isinstance(syntax, list):
        return ['分片 %s 语法检查清单不是列表' % shard_id]
    if not syntax:
        return ['分片 %s 语法检查清单为空（必须真实完成语法检查）' % shard_id]
    seen = []
    seen_set = set()
    for idx, item in enumerate(syntax):
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            errors.append('分片 %s 语法检查第 %d 项结构非法' % (shard_id, idx + 1))
            continue
        rel, ok, errs = item[0], item[1], item[2]
        if not isinstance(rel, str) or not rel:
            errors.append('分片 %s 语法检查第 %d 项路径非法: %r' % (shard_id, idx + 1, rel))
            continue
        if rel in seen_set:
            errors.append('分片 %s 语法检查存在重复文件项: %s' % (shard_id, rel))
        seen.append(rel)
        seen_set.add(rel)
        if not isinstance(errs, list):
            errors.append('分片 %s 语法检查 %s 错误列表结构非法' % (shard_id, rel))
        if ok is True:
            continue
        if ok is False:
            errors.append('分片 %s 语法检查失败: %s' % (shard_id, rel))
        elif ok is None:
            errors.append('分片 %s 语法检查存在 SKIP: %s' % (shard_id, rel))
        else:
            errors.append('分片 %s 语法检查结果状态非法: %s (%r)' % (shard_id, rel, ok))
    expected_list = list(expected_files or [])
    expected_set = set(expected_list)
    missing = [f for f in expected_list if f not in seen_set]
    extra = [f for f in seen if f not in expected_set]
    if missing:
        errors.append('分片 %s 语法检查缺失文件: %s' % (shard_id, ', '.join(missing[:5])))
    if extra:
        errors.append('分片 %s 语法检查包含未知/多余文件: %s' % (shard_id, ', '.join(extra[:5])))
    return errors


def find_shard(plan, shard_id):
    for shard in plan.get('shards') or []:
        if shard.get('id') == shard_id:
            return shard
    raise GateError('分片不存在: %r' % shard_id)


def _parse_positive_int_str(value):
    """严格解析正整数代次/编号字符串；拒绝空值、前导零、负数与非数字。"""
    if not isinstance(value, str) or not value:
        return None
    if not value.isdigit() or value.startswith('0'):
        return None
    try:
        num = int(value)
    except (TypeError, ValueError):
        return None
    return num if num >= 1 else None


def seal_plan(plan, out_path, run_id, run_attempt, head_sha,
              workflow='tests', registry=None):
    """生成分片计划身份封签：把计划绑定到 workflow/run_id/run_attempt/head_sha。"""
    registry = registry if registry is not None else _registry()
    errors = plan_mod.validate_plan(plan, registry)
    if errors:
        raise GateError('分片计划无效: ' + '；'.join(errors))
    for key, val in (('run_id', run_id), ('run_attempt', run_attempt),
                     ('head_sha', head_sha)):
        if val is None or str(val) == '':
            raise GateError('计划身份封签缺少字段 %s' % key)
    if _parse_positive_int_str(str(run_attempt)) is None:
        raise GateError('计划身份 run_attempt 必须为正整数字符串: %r' % (run_attempt,))
    identity = {
        'workflow': str(workflow),
        'run_id': str(run_id),
        'run_attempt': str(run_attempt),
        'head_sha': str(head_sha),
        'plan_digest': plan['plan_digest'],
        'registry_digest': plan['registry_digest'],
        'mode': plan['mode'],
        'shard_count': plan['shard_count'],
        'registry_count': plan['registry_count'],
    }
    payload = {
        'schema_version': PLAN_IDENTITY_SCHEMA_VERSION,
        'kind': PLAN_IDENTITY_KIND,
        'identity': identity,
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_path)) or '.', exist_ok=True)
    with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    return payload


def validate_plan_identity(payload, plan, expected_run_id, expected_run_attempt,
                           expected_sha, workflow='tests'):
    """校验计划身份封签：同一 run、同一 SHA、同一计划/注册表摘要，且不超前于当前代次。"""
    errors = []
    if not isinstance(payload, dict):
        return ['计划身份不是 JSON 对象']
    if payload.get('schema_version') != PLAN_IDENTITY_SCHEMA_VERSION:
        errors.append('计划身份 schema_version 不匹配')
    if payload.get('kind') != PLAN_IDENTITY_KIND:
        errors.append('计划身份 kind 不匹配')
    ident = payload.get('identity')
    if not isinstance(ident, dict):
        return errors + ['计划身份缺少 identity 对象']
    for key in ('workflow', 'run_id', 'run_attempt', 'head_sha',
                'plan_digest', 'registry_digest', 'mode'):
        val = ident.get(key)
        if not isinstance(val, str) or not val:
            errors.append('计划身份 %s 必须是非空字符串' % key)
    for key in ('shard_count', 'registry_count'):
        if not _is_int(ident.get(key)):
            errors.append('计划身份 %s 必须是整数' % key)
    if ident.get('workflow') != workflow:
        errors.append('计划身份 workflow 不一致: %r != %r' % (ident.get('workflow'), workflow))
    if ident.get('run_id') != str(expected_run_id):
        errors.append('计划身份 run_id 与当前工作流不一致: %r != %r' % (
            ident.get('run_id'), expected_run_id))
    if ident.get('head_sha') != str(expected_sha):
        errors.append('计划身份提交不一致: %r != %r' % (ident.get('head_sha'), expected_sha))
    if isinstance(plan, dict):
        for key in ('plan_digest', 'registry_digest', 'mode', 'shard_count', 'registry_count'):
            if ident.get(key) != plan.get(key):
                errors.append('计划身份 %s 与分片计划不一致' % key)
    plan_attempt = _parse_positive_int_str(str(ident.get('run_attempt')))
    expected_attempt = _parse_positive_int_str(str(expected_run_attempt))
    if plan_attempt is None:
        errors.append('计划身份 run_attempt 非法: %r' % (ident.get('run_attempt'),))
    elif expected_attempt is not None and plan_attempt > expected_attempt:
        errors.append('计划身份 run_attempt 超前/过期: %s > %s' % (
            plan_attempt, expected_attempt))
    return errors


def _load_plan_identity_file(path):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f), None
    except Exception as e:
        return None, '分片计划身份文件不可读取: %s' % e


def seal_shard(raw, plan, shard_id, run_id, run_attempt, head_sha,
               workflow='tests', runner_exit_code=None, registry=None):
    registry = registry if registry is not None else _registry()
    errors = plan_mod.validate_plan(plan, registry)
    if errors:
        raise GateError('分片计划无效: ' + '；'.join(errors))
    shard = find_shard(plan, shard_id)
    if not isinstance(raw, dict):
        raise GateError('runner 原始报告不是 JSON 对象')
    results = raw.get('results')
    if not isinstance(results, list):
        raise GateError('runner 原始报告缺少 results 列表')
    names = []
    for row in results:
        if not isinstance(row, dict) or not isinstance(row.get('name'), str):
            raise GateError('runner results 结构非法')
        names.append(row['name'])
    if names != shard['suites']:
        raise GateError('分片 %s 实际执行套件与计划不一致: 计划=%s 实际=%s' % (
            shard_id, shard['suites'], names))
    if raw.get('selection') is not None and raw.get('selection') != shard['suites']:
        raise GateError('分片 %s selection 与计划不一致' % shard_id)
    for key, expected in (('run_id', run_id), ('run_attempt', run_attempt),
                          ('head_sha', head_sha)):
        if expected is None or str(expected) == '':
            raise GateError('封签缺少身份字段 %s' % key)
    if not _is_int(runner_exit_code):
        raise GateError('封签 runner_exit_code 必须是整数，实际: %r' % (runner_exit_code,))
    report = {
        'schema_version': REPORT_SCHEMA_VERSION,
        'kind': REPORT_KIND,
        'identity': {
            'workflow': workflow,
            'run_id': str(run_id),
            'run_attempt': str(run_attempt),
            'head_sha': str(head_sha),
            'plan_digest': plan['plan_digest'],
            'registry_digest': plan['registry_digest'],
            'mode': plan['mode'],
            'shard_id': shard['id'],
            'shard_name': shard['name'],
        },
        'plan_shard': copy.deepcopy(shard),
        'runner_exit_code': runner_exit_code,
        'runner': raw,
    }
    return report


def _validate_report_structure(report):
    errors = []
    if not isinstance(report, dict):
        return ['报告不是 JSON 对象']
    if report.get('schema_version') != REPORT_SCHEMA_VERSION:
        errors.append('schema_version 不匹配')
    if report.get('kind') != REPORT_KIND:
        errors.append('kind 不匹配')
    ident = report.get('identity')
    if not isinstance(ident, dict):
        errors.append('缺少 identity 对象')
    else:
        for key in ('workflow', 'run_id', 'run_attempt', 'head_sha',
                    'plan_digest', 'registry_digest', 'mode',
                    'shard_id', 'shard_name'):
            if key not in ident:
                errors.append('identity 缺少 %s' % key)
        for key in ('workflow', 'run_id', 'run_attempt', 'head_sha',
                    'plan_digest', 'registry_digest', 'mode', 'shard_name'):
            if key in ident and (not isinstance(ident.get(key), str) or not ident.get(key)):
                errors.append('identity.%s 必须是非空字符串' % key)
        if not _is_int(ident.get('shard_id')):
            errors.append('identity.shard_id 非整数')
    if 'runner_exit_code' not in report:
        errors.append('缺少 runner_exit_code')
    elif not _is_int(report.get('runner_exit_code')):
        errors.append('runner_exit_code 非整数')
    runner = report.get('runner')
    if not isinstance(runner, dict):
        errors.append('缺少 runner 对象')
    else:
        if not isinstance(runner.get('results'), list):
            errors.append('runner.results 非列表')
        if not isinstance(runner.get('syntax'), list):
            errors.append('runner.syntax 非列表')
        for key in ('verdict', 'pass', 'fail', 'skip', 'blocked_total',
                    'blocked', 'blocked_tests', 'timeouts', 'syntax',
                    'interrupted', 'interrupted_count', 'selection',
                    'suite_execution_order'):
            if key not in runner:
                errors.append('runner 缺少字段 %s' % key)
    return errors


def _validate_runner_payload(runner, shard, expected_suites, registry=None):
    sid = shard['id']
    errors = []
    if not isinstance(runner, dict):
        return ['runner 不是对象']
    results = runner.get('results')
    if not isinstance(results, list):
        return ['runner.results 非列表']

    # D1：汇总计数必须是合法非负整数（禁止 bool/null 等异常数据冒充 0）
    for key in ('pass', 'fail', 'skip', 'blocked_total', 'interrupted_count'):
        val = runner.get(key)
        if not _is_nonneg_int(val):
            errors.append('分片 %s runner.%s 计数类型非法（必须为非负整数，禁止 bool/null）: %r' % (
                sid, key, val))
    for key in ('blocked', 'blocked_tests', 'timeouts'):
        if not isinstance(runner.get(key), list):
            errors.append('分片 %s runner.%s 必须是列表: %r' % (sid, key, runner.get(key)))
    if not isinstance(runner.get('interrupted'), bool):
        errors.append('分片 %s runner.interrupted 状态类型非法（必须为布尔）: %r' % (
            sid, runner.get('interrupted')))

    # D3：selection 与执行顺序必须存在且与权威计划一致
    sel = runner.get('selection')
    if not isinstance(sel, list) or not all(isinstance(x, str) for x in sel):
        errors.append('分片 %s selection 缺失或结构非法' % sid)
    elif sel != expected_suites:
        errors.append('分片 %s selection 与计划不一致' % sid)
    order = runner.get('suite_execution_order')
    if not isinstance(order, list) or not all(isinstance(x, str) for x in order):
        errors.append('分片 %s suite_execution_order 缺失或结构非法' % sid)
    elif order != expected_suites:
        errors.append('分片 %s suite_execution_order 与计划执行顺序不一致' % sid)

    reg_by_name = {t['name']: t for t in registry} if registry is not None else {}
    names = []
    for row in results:
        if not isinstance(row, dict) or not isinstance(row.get('name'), str):
            errors.append('分片 %s runner.results 项结构非法' % sid)
            continue
        names.append(row['name'])
    if names != expected_suites:
        if len(names) != len(set(names)):
            errors.append('分片 %s 实际执行套件 ID 重复: %s' % (sid, names))
        if sorted(names) == sorted(expected_suites):
            errors.append('分片 %s 套件顺序与计划不一致' % sid)
        else:
            errors.append('分片 %s 实际套件集合与计划不一致: 计划=%s 实际=%s' % (
                sid, expected_suites, names))
    if not isinstance(runner.get('verdict'), str) or runner.get('verdict') != 'PASS':
        errors.append('分片 %s runner 结论非 PASS: %r' % (sid, runner.get('verdict')))
    if runner.get('interrupted') is not False:
        errors.append('分片 %s 存在中断: interrupted=%r' % (sid, runner.get('interrupted')))
    if runner.get('timeouts'):
        errors.append('分片 %s 存在超时: %s' % (sid, runner.get('timeouts')))
    if runner.get('blocked_tests') or runner.get('blocked') or runner.get('blocked_total'):
        errors.append('分片 %s 存在 BLOCKED' % sid)
    if runner.get('fail') or runner.get('skip'):
        errors.append('分片 %s 存在 FAIL/SKIP: fail=%s skip=%s' % (
            sid, runner.get('fail'), runner.get('skip')))
    if runner.get('pass') != len(expected_suites):
        errors.append('分片 %s PASS 数量不等于分片套件数: %s/%d' % (
            sid, runner.get('pass'), len(expected_suites)))

    actual_pass = 0
    actual_fail = 0
    actual_skip = 0
    actual_blocked = 0
    for row in results:
        if not isinstance(row, dict) or not isinstance(row.get('name'), str):
            continue
        name = row['name']
        reg_entry = reg_by_name.get(name)
        if registry is not None:
            if reg_entry is None:
                errors.append('分片 %s 套件 %s 不在当前正式注册表' % (sid, name))
            else:
                if row.get('file') != reg_entry.get('file'):
                    errors.append('分片 %s 套件 %s file 与正式注册表不一致: %r != %r' % (
                        sid, name, row.get('file'), reg_entry.get('file')))
                if row.get('kind') != reg_entry.get('kind'):
                    errors.append('分片 %s 套件 %s kind 与正式注册表不一致: %r != %r' % (
                        sid, name, row.get('kind'), reg_entry.get('kind')))
        # 逐字段严格类型校验
        row_ok = row.get('ok')
        row_blocked = row.get('blocked')
        row_exit = row.get('exit')
        row_timeout = row.get('timeout')
        if not isinstance(row_ok, bool):
            errors.append('分片 %s 套件 %s ok 状态类型非法: %r' % (sid, name, row_ok))
        if not isinstance(row_blocked, bool):
            errors.append('分片 %s 套件 %s blocked 状态类型非法: %r' % (sid, name, row_blocked))
        if not _is_int(row_exit):
            errors.append('分片 %s 套件 %s exit 退出码类型非法: %r' % (sid, name, row_exit))
        if not isinstance(row_timeout, bool):
            errors.append('分片 %s 套件 %s timeout 状态类型非法: %r' % (sid, name, row_timeout))
        counts_err = _validate_counts_value(row.get('counts'))
        if counts_err:
            errors.append('分片 %s 套件 %s %s' % (sid, name, counts_err))
        else:
            counts = row.get('counts')
            if row_ok is True and counts is not None:
                total, passed, failed = counts
                if failed != 0 or passed != total:
                    errors.append('分片 %s 套件 %s PASS 与断言计数矛盾（失败数必须为 0 且通过数等于总数）: %r' % (
                        sid, name, counts))

        # D1：PASS 套件的退出码/阻塞/中断/超时/FAIL 状态必须一致
        if row_ok is True:
            if row_blocked is not False:
                errors.append('分片 %s 套件 %s PASS 与 blocked 状态矛盾: %r' % (
                    sid, name, row_blocked))
            if not _is_int(row_exit) or row_exit != 0:
                errors.append('分片 %s 套件 %s PASS 与退出码矛盾: exit=%r' % (
                    sid, name, row_exit))
            if row_timeout is not False:
                errors.append('分片 %s 套件 %s PASS 与超时状态矛盾: timeout=%r' % (
                    sid, name, row_timeout))
            reason_text = str(row.get('reason') or '')
            if reason_text.startswith('timeout') or reason_text == 'interrupted':
                errors.append('分片 %s 套件 %s PASS 与中断/超时 reason 矛盾: %s' % (
                    sid, name, reason_text))
        else:
            if row_ok is False and row_blocked is False and row_exit == 0:
                errors.append('分片 %s 套件 %s 非 PASS 状态与退出码 0 矛盾' % (sid, name))

        if row_blocked is True or row_exit == 2:
            actual_blocked += 1
        elif row_exit == 130:
            actual_skip += 1
            errors.append('分片 %s 套件被中断/跳过: %s' % (sid, name))
        elif row_ok is not True:
            actual_fail += 1
        if row_ok is True and not row_blocked:
            actual_pass += 1
        if row_ok is not True:
            errors.append('分片 %s 套件未通过: %s (exit=%s)' % (sid, name, row_exit))
        if not _is_int(row_exit) or row_exit != 0:
            errors.append('分片 %s 套件退出码非 0: %s (exit=%s)' % (sid, name, row_exit))
        if row_timeout:
            errors.append('分片 %s 套件超时: %s' % (sid, name))
        reason = str(row.get('reason') or '')
        if reason.startswith('timeout') or reason == 'interrupted':
            errors.append('分片 %s 套件 reason 异常: %s (%s)' % (sid, name, reason))

    if _is_nonneg_int(runner.get('pass')) and runner.get('pass') != actual_pass:
        errors.append('分片 %s 报告 PASS 数与实际结果不符' % sid)
    if _is_nonneg_int(runner.get('fail')) and runner.get('fail') != actual_fail:
        errors.append('分片 %s 报告 FAIL 数与实际结果不符' % sid)
    if _is_nonneg_int(runner.get('skip')) and runner.get('skip') != actual_skip:
        errors.append('分片 %s 报告 SKIP 数与实际结果不符' % sid)
    if _is_nonneg_int(runner.get('blocked_total')) and runner.get('blocked_total') != actual_blocked:
        errors.append('分片 %s 报告 BLOCKED 数与实际结果不符' % sid)
    if _is_nonneg_int(runner.get('interrupted_count')) and runner.get('interrupted_count') != actual_skip:
        errors.append('分片 %s 报告中断计数与实际结果不符' % sid)
    return errors


def _merge_syntax(merged, syntax):
    seen = {x[0] for x in merged}
    for item in syntax or []:
        if isinstance(item, list) and len(item) >= 2 and item[0] not in seen:
            merged.append(item)
            seen.add(item[0])


def _write_combined_markdown(path, payload):
    runner = _runner()
    os.makedirs(os.path.dirname(os.path.abspath(path)) or '.', exist_ok=True)
    runner.write_report(path, payload)
    gate = payload.get('m4a2_gate') or {}
    wf = payload.get('workflow') or {}
    lines = ['', '## CI 分片验收（M4A-2）', '']
    lines.append('- 身份：run_id=%s / run_attempt=%s / head_sha=%s' % (
        wf.get('run_id'), wf.get('run_attempt'), wf.get('head_sha')))
    lines.append('- 计划：mode=%s / shards=%s / plan_digest=%s / registry_digest=%s' % (
        wf.get('mode'), wf.get('shard_count'), (wf.get('plan_digest') or '')[:16],
        (wf.get('registry_digest') or '')[:16]))
    lines.append('- 分片 job 状态：%s；计划 job 状态：%s' % (
        wf.get('shard_jobs_status'), wf.get('plan_job_status')))
    lines.append('- 门禁结论：**%s**' % ('PASS' if gate.get('ok') else 'FAIL'))
    lines.append('- 跨分片 wall：累计 %.1fs / 最慢 %.1fs / 平均 %.1fs' % (
        payload.get('shard_wall_sum_seconds', 0.0),
        payload.get('shard_wall_max_seconds', 0.0),
        payload.get('shard_wall_avg_seconds', 0.0)))
    shards = gate.get('shards') or []
    if shards:
        lines.extend(['', '| 分片 | 套件数 | 预计(s) | runner wall(s) | 状态 |',
                      '| --- | --- | --- | --- | --- |'])
        for s in shards:
            lines.append('| `%s` | %s | %.1f | %.1f | %s |' % (
                s.get('shard_name'), s.get('suite_count'),
                s.get('estimated_seconds') or 0.0, s.get('wall_seconds') or 0.0,
                s.get('status')))
    if gate.get('checks'):
        lines.extend(['', '### 门禁检查', ''])
        for k, v in sorted(gate['checks'].items()):
            lines.append('- %s：%s' % (k, 'OK' if v else 'FAIL'))
    if gate.get('errors'):
        lines.extend(['', '### 门禁失败原因', ''])
        for e in gate['errors']:
            lines.append('- %s' % e)
    with open(path, 'a', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines) + '\n')


def _write_failure_report(out_json, out_md, errors, wf_meta):
    payload = {
        'started': 'CI 分片汇总门禁', 'verdict': 'FAIL', 'pass': 0, 'fail': 0,
        'skip': 0, 'blocked': [], 'blocked_total': 0, 'blocked_tests': [],
        'syntax': [], 'results': [], 'wall_seconds': 0.0, 'env_seconds': 0.0,
        'syntax_seconds': 0.0, 'by_kind': {}, 'slowest': [], 'timeouts': [],
        'group': 'full', 'selection': [], 'requested_workers': 1,
        'effective_workers': 0, 'parallel_pairs': [], 'serial_suites': [],
        'suite_execution_order': [], 'peak_active_suites': 0,
        'serial_fallback_reasons': [], 'summed_suite_seconds': 0.0,
        'test_wall_seconds': 0.0, 'parallel_overlap_seconds': 0.0,
        'parallel_intervals': [], 'interrupted': False, 'interrupted_count': 0,
        'execution_mode': 'sharded', 'shard_count': wf_meta.get('shard_count'),
        'shard_wall_sum_seconds': 0.0, 'shard_wall_max_seconds': 0.0,
        'shard_wall_avg_seconds': 0.0, 'workflow': wf_meta,
        'm4a2_gate': {'schema_version': 1, 'ok': False, 'errors': list(errors),
                      'checks': {'gate_errors': False}, 'shards': []},
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_json)) or '.', exist_ok=True)
    with open(out_json, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    _write_combined_markdown(out_md, payload)
    return payload


def aggregate_gate(plan_path, reports_dir, out_json, out_md,
                   expected_run_id, expected_run_attempt, expected_sha,
                   shard_jobs_status='success', plan_job_status='success',
                   registry=None, expected_mode=None, workflow='tests',
                   plan_identity_path=None, strict_artifact_layout=False):
    errors = []
    checks = {}
    registry = registry if registry is not None else _registry()
    wf_meta = {
        'workflow': workflow,
        'run_id': str(expected_run_id) if expected_run_id is not None else '',
        'run_attempt': str(expected_run_attempt) if expected_run_attempt is not None else '',
        'plan_run_attempt': '',
        'head_sha': str(expected_sha) if expected_sha is not None else '',
        'shard_jobs_status': shard_jobs_status,
        'plan_job_status': plan_job_status,
        'plan_digest': '', 'registry_digest': '', 'mode': '', 'shard_count': 0,
        'plan_identity_verified': False,
        'artifact_layout_strict': bool(strict_artifact_layout),
    }
    expected_attempt_num = (_parse_positive_int_str(str(expected_run_attempt))
                            if expected_run_attempt is not None else None)
    if expected_run_attempt is not None and expected_attempt_num is None:
        errors.append('当前工作流 run_attempt 非法: %r' % (expected_run_attempt,))
    if plan_job_status != 'success':
        errors.append('计划 job 未成功: %s' % plan_job_status)
    checks['plan_job_success'] = plan_job_status == 'success'
    if shard_jobs_status != 'success':
        errors.append('分片 job 未全部成功: %s' % shard_jobs_status)
    checks['all_shard_jobs_success'] = shard_jobs_status == 'success'
    for key, val in (('run_id', expected_run_id), ('run_attempt', expected_run_attempt),
                     ('head_sha', expected_sha)):
        if val is None or str(val) == '':
            errors.append('缺少当前工作流身份字段 %s' % key)
    checks['workflow_identity_present'] = bool(
        expected_run_id and expected_run_attempt and expected_sha)

    plan = None
    try:
        if not os.path.isfile(plan_path):
            raise GateError('分片计划文件缺失: %s' % plan_path)
        plan = json.load(open(plan_path, encoding='utf-8'))
    except Exception as e:
        errors.append('分片计划不可读取: %s' % e)
    if plan is not None:
        plan_errors = plan_mod.validate_plan(plan, registry, expected_mode=expected_mode)
        if plan_errors:
            errors.extend('分片计划无效: ' + x for x in plan_errors)
            checks['plan_valid'] = False
        else:
            checks['plan_valid'] = True
            wf_meta.update({
                'plan_digest': plan['plan_digest'],
                'registry_digest': plan['registry_digest'],
                'mode': plan['mode'], 'shard_count': plan['shard_count'],
            })
    else:
        checks['plan_valid'] = False

    if plan is None or not checks.get('plan_valid'):
        _write_failure_report(out_json, out_md, errors, wf_meta)
        return 1, errors

    # 计划身份封签（生产工作流必传）：计划绑定当前 run_id / head_sha / 计划摘要；
    # 允许计划来自此前 attempt（局部重跑复用计划 job），但不得超前当前代次。
    plan_identity = None
    plan_attempt_num = None
    checks['plan_identity_valid'] = True
    if plan_identity_path is not None:
        checks['plan_identity_valid'] = False
        payload, load_err = _load_plan_identity_file(plan_identity_path)
        if load_err:
            errors.append(load_err)
        else:
            id_errors = validate_plan_identity(
                payload, plan, expected_run_id, expected_run_attempt, expected_sha,
                workflow=workflow)
            if id_errors:
                errors.extend('分片计划身份无效: ' + x for x in id_errors)
            else:
                checks['plan_identity_valid'] = True
                plan_identity = payload['identity']
                plan_attempt_num = _parse_positive_int_str(plan_identity['run_attempt'])
                wf_meta['plan_run_attempt'] = plan_identity['run_attempt']
                wf_meta['plan_identity_verified'] = True
        if not checks.get('plan_identity_valid'):
            _write_failure_report(out_json, out_md, errors, wf_meta)
            return 1, errors

    expected_shards = {s['id']: s for s in plan['shards']}
    report_paths = []
    report_topdirs = {}
    artifact_layout_ok = True
    if os.path.isdir(reports_dir):
        if strict_artifact_layout:
            expected_dirs = {
                'test-shard-%d-%s' % (sid, expected_run_id): sid
                for sid in expected_shards
            }
            seen_dirs = set()
            for name in sorted(os.listdir(reports_dir)):
                full = os.path.join(reports_dir, name)
                if not os.path.isdir(full):
                    errors.append('分片产物布局非法：顶层出现非目录项 %s' % name)
                    artifact_layout_ok = False
                    continue
                if name not in expected_dirs:
                    errors.append('分片产物布局非法：未知/过期/非稳定命名产物目录 %s（期望 test-shard-<id>-%s）' % (
                        name, expected_run_id))
                    artifact_layout_ok = False
                    continue
                seen_dirs.add(name)
                found = []
                for dp, _dn, fs in os.walk(full):
                    if 'shard-report.json' in fs:
                        found.append(os.path.join(dp, 'shard-report.json'))
                if len(found) != 1:
                    errors.append('分片产物 %s 必须恰好包含一个 shard-report.json，实际 %d' % (
                        name, len(found)))
                    artifact_layout_ok = False
            for name in sorted(expected_dirs):
                if name not in seen_dirs:
                    errors.append('缺少分片产物目录: %s' % name)
                    artifact_layout_ok = False
        for dirpath, _dirnames, files in os.walk(reports_dir):
            if 'shard-report.json' in files:
                rp = os.path.join(dirpath, 'shard-report.json')
                report_paths.append(rp)
                rel = os.path.relpath(dirpath, reports_dir)
                report_topdirs[rp] = '' if rel == '.' else rel.split(os.sep)[0]
    else:
        errors.append('分片报告目录缺失: %s（请重新运行缺失分片或全量重跑）' % reports_dir)
        if strict_artifact_layout:
            artifact_layout_ok = False
    checks['artifact_layout_valid'] = artifact_layout_ok
    report_paths.sort()
    reports = {}
    seen_paths = {}
    report_identity_ok = {}
    structural_ok = True
    identity_ok = True

    def _attempt_error(sid, attempt_value):
        attempt_num = _parse_positive_int_str(str(attempt_value))
        if attempt_num is None:
            return '分片 %s 报告 run_attempt 非法: %r' % (sid, attempt_value)
        if expected_attempt_num is not None and attempt_num > expected_attempt_num:
            return '分片 %s 报告 run_attempt 超前/过期: %s > %s' % (
                sid, attempt_value, expected_run_attempt)
        if plan_identity is None:
            if attempt_num != expected_attempt_num:
                return '分片 %s 报告 run_attempt 过期/不兼容: %s != %s（如为部分重跑请执行全量重跑）' % (
                    sid, attempt_value, expected_run_attempt)
            return None
        if plan_attempt_num is not None:
            if attempt_num < plan_attempt_num:
                return '分片 %s 报告 run_attempt 早于计划身份（过期）: %s < %s' % (
                    sid, attempt_value, plan_attempt_num)
            if plan_attempt_num == expected_attempt_num and attempt_num != expected_attempt_num:
                return '分片 %s 报告 run_attempt 过期/不兼容: %s != %s（计划已在当前代次执行，分片结果必须为当前代次）' % (
                    sid, attempt_value, expected_run_attempt)
        return None

    for path in report_paths:
        try:
            rep = json.load(open(path, encoding='utf-8'))
        except Exception as e:
            errors.append('分片报告损坏/非法 JSON: %s (%s)' % (path, e))
            structural_ok = False
            continue
        serr = _validate_report_structure(rep)
        if serr:
            errors.extend('分片报告结构不合法 %s: %s' % (path, x) for x in serr)
            structural_ok = False
            continue
        ident = rep['identity']
        sid = ident['shard_id']
        if strict_artifact_layout:
            top = report_topdirs.get(path, '')
            expected_name = 'test-shard-%d-%s' % (sid, expected_run_id)
            if top != expected_name:
                errors.append('分片 %s 报告所在产物目录与身份不一致: %s != %s' % (
                    sid, top, expected_name))
                identity_ok = False
        if sid in reports:
            errors.append('分片报告重复（同一分片多个报告）: shard %s @ %s 与 %s' % (
                sid, seen_paths[sid], path))
            structural_ok = False
            continue
        reports[sid] = rep
        seen_paths[sid] = path
        if sid not in expected_shards:
            errors.append('出现计划外分片报告: shard %s @ %s' % (sid, path))
            identity_ok = False
            report_identity_ok[sid] = False
            continue
        shard = expected_shards[sid]
        sid_identity_ok = True
        if ident.get('run_id') != str(expected_run_id):
            errors.append('分片 %s 报告 run_id 与当前工作流不一致: %s != %s' % (
                sid, ident.get('run_id'), expected_run_id))
            sid_identity_ok = False
        attempt_err = _attempt_error(sid, ident.get('run_attempt'))
        if attempt_err:
            errors.append(attempt_err)
            sid_identity_ok = False
        if ident.get('head_sha') != str(expected_sha):
            errors.append('分片 %s 报告提交不一致: %s != %s' % (
                sid, ident.get('head_sha'), expected_sha))
            sid_identity_ok = False
        if ident.get('plan_digest') != plan['plan_digest']:
            errors.append('分片 %s 报告 plan_digest 不一致' % sid)
            sid_identity_ok = False
        if ident.get('registry_digest') != plan['registry_digest']:
            errors.append('分片 %s 报告 registry_digest 不一致' % sid)
            sid_identity_ok = False
        if ident.get('mode') != plan['mode']:
            errors.append('分片 %s 报告 mode 与计划不一致' % sid)
            sid_identity_ok = False
        if ident.get('shard_name') != shard['name']:
            errors.append('分片 %s 报告 shard_name 不一致' % sid)
            sid_identity_ok = False
        if ident.get('workflow') != workflow:
            errors.append('分片 %s 报告 workflow 不一致' % sid)
            sid_identity_ok = False
        report_identity_ok[sid] = sid_identity_ok
        if not sid_identity_ok:
            identity_ok = False
    # 严格布局下若目录内出现未知 shard 报告，report_topdir 会校验失败并计入 identity_ok
    checks['shard_job_status_success'] = shard_jobs_status == 'success'
    checks['reports_structurally_valid'] = structural_ok
    all_identity = identity_ok and bool(reports)
    checks['report_identity_valid'] = all_identity

    shard_summaries = []
    combined_by_name = {}
    merged_syntax = []
    valid_results = True
    plan_shard_ok = True
    runner_exit_ok = True
    syntax_ok = True
    try:
        expected_syntax = _expected_syntax_files()
    except Exception as e:
        expected_syntax = []
        errors.append('无法按 runner 契约计算语法检查文件清单: %s' % e)
        syntax_ok = False
    if not expected_syntax:
        errors.append('语法检查期望文件清单为空（文件发现契约异常）')
        syntax_ok = False
    for sid in sorted(expected_shards):
        shard = expected_shards[sid]
        rep = reports.get(sid)
        if rep is None:
            errors.append('缺少分片 %s 的报告（请重新运行缺失分片或全量重跑）' % sid)
            valid_results = False
            shard_summaries.append({
                'shard_id': sid, 'shard_name': shard['name'],
                'suite_count': shard['suite_count'],
                'estimated_seconds': shard.get('estimated_seconds'),
                'wall_seconds': None, 'status': 'MISSING',
            })
            continue
        ident = rep.get('identity') or {}
        if not report_identity_ok.get(sid, False):
            # 身份已报错；不把不可信报告并入通过结果
            valid_results = False
            shard_summaries.append({
                'shard_id': sid, 'shard_name': shard.get('name'),
                'suite_count': shard['suite_count'],
                'estimated_seconds': shard.get('estimated_seconds'),
                'wall_seconds': None, 'status': 'INVALID_IDENTITY',
            })
            continue
        # D1：runner 退出码必须显式存在且为整数 0，不能仅依赖 GitHub job 状态
        rc = rep.get('runner_exit_code')
        if not _is_int(rc) or rc != 0:
            errors.append('分片 %s runner_exit_code 必须为整数 0，实际: %r' % (sid, rc))
            runner_exit_ok = False
            valid_results = False
        # D3：封签的 plan_shard 必须与当前权威计划中的分片完全一致
        if not isinstance(rep.get('plan_shard'), dict) or rep.get('plan_shard') != shard:
            errors.append('分片 %s plan_shard 封签与当前权威计划不一致' % sid)
            plan_shard_ok = False
            valid_results = False
        runner = rep.get('runner') or {}
        # D2：语法检查清单必须真实完成、结构合法、覆盖完整且全部成功
        synerr = _validate_syntax_block(runner.get('syntax'), sid, expected_syntax)
        if synerr:
            errors.extend(synerr)
            syntax_ok = False
            valid_results = False
        rerr = _validate_runner_payload(runner, shard, shard['suites'], registry=registry)
        if rerr:
            errors.extend(rerr)
            valid_results = False
        _merge_syntax(merged_syntax, runner.get('syntax'))
        shard_ok = not rerr and not synerr and rep.get('runner_exit_code') == 0 \
            and isinstance(rep.get('plan_shard'), dict) and rep.get('plan_shard') == shard
        shard_summaries.append({
            'shard_id': sid, 'shard_name': shard['name'],
            'suite_count': shard['suite_count'],
            'estimated_seconds': shard.get('estimated_seconds'),
            'wall_seconds': round(float(runner.get('wall_seconds') or 0.0), 3),
            'status': 'PASS' if shard_ok else 'FAIL',
            'runner_verdict': runner.get('verdict'),
            'pass': runner.get('pass'), 'fail': runner.get('fail'),
            'skip': runner.get('skip'),
            'blocked_total': runner.get('blocked_total'),
            'test_wall_seconds': round(float(runner.get('test_wall_seconds') or 0.0), 3),
        })
        for row in runner.get('results') or []:
            if not isinstance(row, dict) or not isinstance(row.get('name'), str):
                continue
            name = row['name']
            if name in combined_by_name:
                errors.append('跨分片套件 ID 重复: %s' % name)
                valid_results = False
                continue
            item = copy.deepcopy(row)
            item['shard_id'] = sid
            combined_by_name[name] = item
    reg_names = [t['name'] for t in registry]
    actual_names = list(combined_by_name.keys())
    if len(actual_names) != len(set(actual_names)):
        errors.append('实际执行套件 ID 存在重复')
        valid_results = False
    missing_actual = [n for n in reg_names if n not in combined_by_name]
    extra_actual = [n for n in combined_by_name if n not in set(reg_names)]
    if missing_actual:
        errors.append('实际执行套件遗漏: %s' % ', '.join(missing_actual))
        valid_results = False
    if extra_actual:
        errors.append('实际执行存在未知套件: %s' % ', '.join(extra_actual))
        valid_results = False
    if sorted(actual_names) != sorted(reg_names):
        checks['suite_set_matches_registry'] = False
    else:
        checks['suite_set_matches_registry'] = True
    checks['each_suite_once'] = (
        len(actual_names) == len(set(actual_names)) == len(reg_names)
        and sorted(actual_names) == sorted(reg_names))
    checks['all_shards_present'] = all(
        sid in reports for sid in expected_shards)
    checks['reports_identity_match'] = all_identity and bool(reports)
    checks['no_duplicate_suite_ids'] = checks['each_suite_once']
    checks['runner_exit_codes_zero'] = runner_exit_ok
    checks['plan_shard_matches'] = plan_shard_ok
    checks['syntax_checks_valid'] = syntax_ok
    checks['all_suites_pass'] = bool(valid_results) and not errors

    combined_results = [combined_by_name[n] for n in reg_names if n in combined_by_name]
    n_pass = sum(1 for r in combined_results if r.get('ok') is True and not r.get('blocked'))
    n_fail = sum(1 for r in combined_results
                 if r.get('ok') is not True and not r.get('blocked') and r.get('exit') != 130)
    n_skip = sum(1 for r in combined_results if r.get('exit') == 130)
    n_blocked = sum(1 for r in combined_results
                    if r.get('blocked') or r.get('exit') == 2)
    gate_ok = (
        not errors and checks.get('plan_job_success') and checks.get('all_shard_jobs_success')
        and checks.get('workflow_identity_present') and checks.get('plan_valid')
        and checks.get('plan_identity_valid') and checks.get('artifact_layout_valid')
        and checks.get('all_shards_present') and checks.get('reports_structurally_valid')
        and checks.get('reports_identity_match') and checks.get('suite_set_matches_registry')
        and checks.get('each_suite_once') and valid_results
        and checks.get('runner_exit_codes_zero') and checks.get('plan_shard_matches')
        and checks.get('syntax_checks_valid')
        and n_pass == len(reg_names) and n_fail == 0 and n_skip == 0 and n_blocked == 0
        and len(combined_results) == len(reg_names)
    )
    if not gate_ok and not errors:
        errors.append('汇总门禁未满足全部通过条件')
    by_kind = {}
    for r in combined_results:
        by_kind[r.get('kind')] = by_kind.get(r.get('kind'), 0.0) + float(r.get('dur') or 0.0)
    shard_walls = [s['wall_seconds'] or 0.0 for s in shard_summaries
                   if s.get('wall_seconds') is not None]
    wall_sum = round(sum(shard_walls), 3)
    wall_max = round(max(shard_walls), 3) if shard_walls else 0.0
    wall_avg = round(wall_sum / len(shard_walls), 3) if shard_walls else 0.0
    first_started = ''
    for sid, rep in sorted(reports.items()):
        started = (rep.get('runner') or {}).get('started')
        if started:
            first_started = started
            break
    payload = {
        'started': first_started or 'CI 分片汇总门禁',
        'verdict': 'PASS' if gate_ok else 'FAIL',
        'pass': n_pass, 'fail': n_fail, 'skip': n_skip,
        'blocked': [], 'blocked_total': n_blocked,
        'blocked_tests': [r for r in combined_results
                          if r.get('blocked') or r.get('exit') == 2],
        'syntax': merged_syntax,
        'results': combined_results,
        'wall_seconds': wall_sum,
        'env_seconds': round(sum(float((reports[sid].get('runner') or {}).get('env_seconds') or 0.0)
                                 for sid in sorted(reports)), 3),
        'syntax_seconds': round(sum(float((reports[sid].get('runner') or {}).get('syntax_seconds') or 0.0)
                                    for sid in sorted(reports)), 3),
        'by_kind': by_kind,
        'slowest': sorted(combined_results, key=lambda r: float(r.get('dur') or 0.0),
                          reverse=True)[:10],
        'timeouts': [r for r in combined_results if r.get('timeout')],
        'group': 'full',
        'selection': [r['name'] for r in combined_results],
        'requested_workers': 1, 'effective_workers': 1,
        'parallel_pairs': [], 'serial_suites': reg_names,
        'suite_execution_order': reg_names, 'peak_active_suites': 1,
        'serial_fallback_reasons': [],
        'summed_suite_seconds': round(sum(float(r.get('dur') or 0.0)
                                          for r in combined_results), 3),
        'test_wall_seconds': round(sum(float((reports[sid].get('runner') or {}).get(
            'test_wall_seconds') or 0.0) for sid in sorted(reports)), 3),
        'parallel_overlap_seconds': 0.0, 'parallel_intervals': [],
        'interrupted': any(bool((reports[sid].get('runner') or {}).get('interrupted'))
                           for sid in reports),
        'interrupted_count': sum(int((reports[sid].get('runner') or {}).get(
            'interrupted_count') or 0) for sid in reports),
        'execution_mode': 'sharded' if plan['shard_count'] > 1 else 'serial-fallback',
        'shard_count': plan['shard_count'],
        'shard_wall_sum_seconds': wall_sum,
        'shard_wall_max_seconds': wall_max,
        'shard_wall_avg_seconds': wall_avg,
        'registry_count': len(reg_names),
        'workflow': wf_meta,
        'm4a2_gate': {
            'schema_version': 1,
            'ok': gate_ok,
            'errors': errors,
            'checks': checks,
            'shards': shard_summaries,
        },
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_json)) or '.', exist_ok=True)
    with open(out_json, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    _write_combined_markdown(out_md, payload)
    return (0 if gate_ok else 1), errors


def _remove_target_file(path):
    """只清理本次明确目标路径上的旧文件；不递归、不触碰其他分片或用户文件。"""
    try:
        if os.path.isfile(path) or os.path.islink(path):
            os.remove(path)
            return True
    except OSError:
        pass
    return False


def run_shard(plan_path, shard_id, raw_json, raw_md, out_dir,
              run_id=None, run_attempt=None, head_sha=None, workflow='tests',
              plan_identity_path=None):
    registry = _registry()
    try:
        plan = json.load(open(plan_path, encoding='utf-8'))
    except Exception as e:
        print('SHARD_RUN_FAILED: 无法读取分片计划: %s' % e)
        return 125
    errors = plan_mod.validate_plan(plan, registry, expected_mode=None)
    if errors:
        print('SHARD_RUN_FAILED: 分片计划无效: ' + '；'.join(errors))
        return 125
    try:
        shard = find_shard(plan, shard_id)
    except GateError as e:
        print('SHARD_RUN_FAILED: %s' % e)
        return 125
    run_id = run_id or os.environ.get('GITHUB_RUN_ID') or 'local'
    run_attempt = run_attempt or os.environ.get('GITHUB_RUN_ATTEMPT') or '1'
    head_sha = head_sha or os.environ.get('GITHUB_SHA') or 'local'
    if plan_identity_path is not None:
        payload, load_err = _load_plan_identity_file(plan_identity_path)
        if load_err:
            print('SHARD_RUN_FAILED: %s' % load_err)
            return 125
        id_errors = validate_plan_identity(
            payload, plan, run_id, run_attempt, head_sha, workflow=workflow)
        if id_errors:
            print('SHARD_RUN_FAILED: 分片计划身份无效: ' + '；'.join(id_errors))
            return 125
    report_path = os.path.join(out_dir, 'shard-report.json')
    summary_path = os.path.join(out_dir, 'shard-summary.md')
    # D4：运行 runner 前先清理本次目标路径上的旧报告，确保本次结果只来自本轮执行，
    # 不会把历史成功 JSON 重新封签为当前 run_id/run_attempt/head_sha。
    for stale in (raw_json, raw_md, report_path, summary_path):
        _remove_target_file(stale)
    os.makedirs(os.path.dirname(os.path.abspath(raw_json)) or '.', exist_ok=True)
    os.makedirs(os.path.dirname(os.path.abspath(raw_md)) or '.', exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)
    cmd = [sys.executable, os.path.join(ROOT, 'scripts', 'run_tests.py'),
           '--only', *shard['suites'], '--workers', '1',
           '--report', raw_md, '--json', raw_json]
    print('== M4A-2 shard %s (%s) ==' % (shard_id, shard['name']), flush=True)
    print('  套件数: %d；预计: %.1fs；计划摘要: %s' % (
        shard['suite_count'], shard['estimated_seconds'], plan['plan_digest'][:12]), flush=True)
    proc = subprocess.run(cmd, cwd=ROOT)
    runner_rc = proc.returncode
    if not os.path.isfile(raw_json) or os.path.getsize(raw_json) == 0:
        print('SHARD_RUN_FAILED: runner 未生成本次新的原始 JSON（exit=%s；旧报告已清理）' % runner_rc)
        return 125
    try:
        raw = json.load(open(raw_json, encoding='utf-8'))
        report = seal_shard(raw, plan, shard_id, run_id, run_attempt, head_sha,
                            workflow=workflow, runner_exit_code=runner_rc, registry=registry)
    except Exception as e:
        print('SHARD_RUN_FAILED: 封签失败（原始证据保留用于诊断）: %s' % e)
        return 125
    with open(report_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    if os.path.isfile(raw_md):
        shutil.copyfile(raw_md, summary_path)
    print('  封签: %s（runner exit=%s）' % (report_path, runner_rc), flush=True)
    return runner_rc


def main(argv=None):
    ap = argparse.ArgumentParser(description='M4A-2 CI 分片封签与汇总门禁')
    sub = ap.add_subparsers(dest='cmd', required=True)

    rs = sub.add_parser('run-shard')
    rs.add_argument('--plan', required=True)
    rs.add_argument('--shard-id', type=int, required=True)
    rs.add_argument('--raw-json', required=True)
    rs.add_argument('--raw-md', required=True)
    rs.add_argument('--out-dir', required=True)
    rs.add_argument('--run-id', default=None)
    rs.add_argument('--run-attempt', default=None)
    rs.add_argument('--head-sha', default=None)
    rs.add_argument('--workflow', default='tests')
    rs.add_argument('--plan-identity', default=None)

    sp = sub.add_parser('seal-plan')
    sp.add_argument('--plan', required=True)
    sp.add_argument('--out', required=True)
    sp.add_argument('--run-id', default=None)
    sp.add_argument('--run-attempt', default=None)
    sp.add_argument('--head-sha', default=None)
    sp.add_argument('--workflow', default='tests')

    ag = sub.add_parser('aggregate')
    ag.add_argument('--plan', required=True)
    ag.add_argument('--plan-identity', default=None)
    ag.add_argument('--reports-dir', required=True)
    ag.add_argument('--out-json', required=True)
    ag.add_argument('--out-md', required=True)
    ag.add_argument('--expected-run-id', default=None)
    ag.add_argument('--expected-run-attempt', default=None)
    ag.add_argument('--expected-sha', default=None)
    ag.add_argument('--shard-jobs-status', default='success')
    ag.add_argument('--plan-job-status', default='success')
    ag.add_argument('--expected-mode', choices=['parallel', 'serial'], default=None)
    ag.add_argument('--strict-artifact-layout', action='store_true')

    vp = sub.add_parser('verify-plan')
    vp.add_argument('--plan', required=True)
    vp.add_argument('--expected-mode', choices=['parallel', 'serial'], default=None)

    args = ap.parse_args(argv)
    if args.cmd == 'run-shard':
        return run_shard(args.plan, args.shard_id, args.raw_json, args.raw_md,
                         args.out_dir, run_id=args.run_id,
                         run_attempt=args.run_attempt, head_sha=args.head_sha,
                         workflow=args.workflow,
                         plan_identity_path=args.plan_identity)
    if args.cmd == 'seal-plan':
        try:
            plan = json.load(open(args.plan, encoding='utf-8'))
            payload = seal_plan(
                plan, args.out,
                args.run_id or os.environ.get('GITHUB_RUN_ID') or 'local',
                args.run_attempt or os.environ.get('GITHUB_RUN_ATTEMPT') or '1',
                args.head_sha or os.environ.get('GITHUB_SHA') or 'local',
                workflow=args.workflow)
        except Exception as e:
            print('PLAN_IDENTITY_FAILED: %s' % e)
            return 2
        print('PLAN_IDENTITY_SEALED: plan_digest=%s run_attempt=%s' % (
            payload['identity']['plan_digest'],
            payload['identity']['run_attempt']))
        return 0
    if args.cmd == 'verify-plan':
        try:
            plan = json.load(open(args.plan, encoding='utf-8'))
        except Exception as e:
            print('PLAN_INVALID: %s' % e)
            return 2
        errors = plan_mod.validate_plan(plan, _registry(), expected_mode=args.expected_mode)
        if errors:
            print('PLAN_INVALID')
            for e in errors:
                print('  - ' + e)
            return 2
        print('PLAN_VALID: %s shards=%d suites=%d' % (
            plan['mode'], plan['shard_count'], plan.get('registry_count')))
        return 0
    if args.cmd == 'aggregate':
        run_id = args.expected_run_id or os.environ.get('GITHUB_RUN_ID')
        attempt = args.expected_run_attempt or os.environ.get('GITHUB_RUN_ATTEMPT')
        sha = args.expected_sha or os.environ.get('GITHUB_SHA')
        code, errors = aggregate_gate(
            args.plan, args.reports_dir, args.out_json, args.out_md,
            run_id, attempt, sha,
            shard_jobs_status=args.shard_jobs_status,
            plan_job_status=args.plan_job_status,
            expected_mode=args.expected_mode,
            plan_identity_path=args.plan_identity,
            strict_artifact_layout=args.strict_artifact_layout)
        print('M4A2_GATE_%s: report=%s' % ('PASS' if code == 0 else 'FAIL', args.out_md))
        for e in errors:
            print('  - ' + e)
        return code
    return 2


if __name__ == '__main__':
    sys.exit(main())
