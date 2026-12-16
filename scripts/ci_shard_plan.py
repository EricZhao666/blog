#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M4A-2：从正式测试注册表 deterministic 生成 CI 分片计划。

权威套件来源始终是 scripts/run_tests.py 的 TESTS 注册表；本模块不硬编码
套件总数或各分片套件名。默认使用四分片 + LPT（最长处理时间优先）贪心均衡，
套件耗时优先取 M4A-1 正式串行全量记录，缺失时按类型使用明确保守估计。

用法：
    python scripts/ci_shard_plan.py --mode parallel --shards 4 \
        --out shard-plan.json --matrix-out matrix.json
    python scripts/ci_shard_plan.py --mode serial --out serial-plan.json
    python scripts/ci_shard_plan.py --validate shard-plan.json
"""
import argparse
import hashlib
import importlib.util
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_TIMINGS = os.path.join(
    ROOT, 'docs', 'maintenance', 'm4a1-test-parallel', 'performance', 'full-serial.json')
DEFAULT_COMPARISON = os.path.join(
    ROOT, 'docs', 'maintenance', 'm4a1-test-parallel', 'M4A1_PERF_COMPARISON.json')
PLAN_SCHEMA_VERSION = 1

# 缺少历史耗时的新套件使用明确的保守估计（秒），按套件类型区分。
CONSERVATIVE_ESTIMATES = {
    'browser': 90.0,
    'jsdom': 30.0,
    'python': 30.0,
}


class PlanError(Exception):
    pass


def load_registry():
    """加载正式注册表（唯一权威来源）。"""
    script = os.path.join(ROOT, 'scripts', 'run_tests.py')
    spec = importlib.util.spec_from_file_location('m4a2_run_tests_registry', script)
    if spec is None or spec.loader is None:
        raise PlanError('无法加载正式注册表: %s' % script)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return list(getattr(mod, 'TESTS', []))


def validate_registry(registry):
    errors = []
    seen = set()
    if not isinstance(registry, list) or not registry:
        return ['注册表为空或不是列表']
    for i, t in enumerate(registry):
        if not isinstance(t, dict):
            errors.append('第 %d 项不是对象' % i)
            continue
        name = t.get('name')
        if not isinstance(name, str) or not name.strip():
            errors.append('第 %d 项缺少合法 name' % i)
            continue
        if name in seen:
            errors.append('注册表存在重复套件名: %s' % name)
        seen.add(name)
        if not isinstance(t.get('file'), str) or not t.get('file'):
            errors.append('套件 %s 缺少 file' % name)
        if t.get('kind') not in CONSERVATIVE_ESTIMATES:
            errors.append('套件 %s 的 kind 非法: %r' % (name, t.get('kind')))
    return errors


def _canonical(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def registry_digest(registry):
    core = []
    for t in registry:
        core.append({
            'name': t.get('name'), 'file': t.get('file'), 'kind': t.get('kind'),
            'args': list(t.get('args') or []),
        })
    return hashlib.sha256(_canonical(core).encode('utf-8')).hexdigest()


def load_timings(path=None):
    """读取历史串行耗时映射 name -> seconds。"""
    path = path or DEFAULT_TIMINGS
    if not os.path.isfile(path):
        return {}, []
    try:
        data = json.load(open(path, encoding='utf-8'))
    except Exception as e:
        raise PlanError('历史耗时文件无法解析 %s: %s' % (path, e))
    out = {}
    results = data.get('results') if isinstance(data, dict) else None
    if not isinstance(results, list):
        results = data.get('serial', {}).get('results') if isinstance(data, dict) else None
    if not isinstance(results, list):
        return {}, [path]
    for row in results:
        if not isinstance(row, dict):
            continue
        name, dur = row.get('name'), row.get('dur')
        if isinstance(name, str) and isinstance(dur, (int, float)) and dur > 0:
            out[name] = float(dur)
    return out, [path]


def load_comparison_reference(path=None):
    path = path or DEFAULT_COMPARISON
    if not os.path.isfile(path):
        return {}
    try:
        data = json.load(open(path, encoding='utf-8'))
    except Exception:
        return {}
    if not isinstance(data, dict):
        return {}
    ref = {}
    serial = data.get('serial')
    if isinstance(serial, dict):
        for k in ('wall_seconds', 'summed_suite_seconds'):
            if isinstance(serial.get(k), (int, float)):
                ref['serial_' + k] = serial[k]
    prop = data.get('m4a2_shard_proposal')
    if isinstance(prop, dict):
        for k in ('expected_max_shard_s_3', 'expected_max_shard_s_4'):
            if isinstance(prop.get(k), (int, float)):
                ref[k] = prop[k]
    return {'timing_source': os.path.relpath(path, ROOT).replace('\\', '/'), **ref}


def build_weights(registry, timings, conservative=None):
    est = dict(conservative or CONSERVATIVE_ESTIMATES)
    weights = {}
    weight_sources = {}
    names = set()
    for t in registry:
        name = t['name']
        names.add(name)
        if name in timings:
            weights[name] = round(float(timings[name]), 3)
            weight_sources[name] = 'historical_serial'
        else:
            w = float(est[t['kind']])
            weights[name] = round(w, 3)
            weight_sources[name] = 'conservative_%s_%ss' % (t['kind'], ('%g' % w))
    ignored = sorted(set(timings) - names)
    return weights, weight_sources, ignored


def generate_plan(registry, timings, mode='parallel', shards=4,
                  conservative=None, comparison_ref=None, timing_paths=None):
    reg_errors = validate_registry(registry)
    if reg_errors:
        raise PlanError('；'.join(reg_errors))
    if mode not in ('parallel', 'serial'):
        raise PlanError('mode 必须是 parallel 或 serial')
    if not isinstance(shards, int) or shards < 1:
        raise PlanError('shards 必须是正整数')
    if mode == 'serial':
        shard_count = 1
    else:
        shard_count = shards
        if shard_count > len(registry):
            raise PlanError('shards(%d) 不能超过套件数(%d)' % (shard_count, len(registry)))

    weights, weight_sources, ignored = build_weights(registry, timings, conservative)
    by_name = {t['name']: t for t in registry}
    order = {t['name']: i for i, t in enumerate(registry)}

    buckets = [[] for _ in range(shard_count)]
    loads = [0.0] * shard_count
    if mode == 'serial' or shard_count == 1:
        buckets[0] = [t['name'] for t in registry]
        loads[0] = sum(weights[n] for n in buckets[0])
    else:
        # LPT：按耗时降序处理，等耗时按注册顺序稳定排序；选当前负载最小的分片，
        # 负载相同选编号小的，确保完全确定。
        ranked = sorted(registry, key=lambda t: (-weights[t['name']], order[t['name']]))
        for t in ranked:
            idx = min(range(shard_count), key=lambda i: (loads[i], i))
            buckets[idx].append(t['name'])
            loads[idx] += weights[t['name']]
        # 分片内保持注册顺序，保留既有执行先后与显式屏障顺序。
        for b in buckets:
            b.sort(key=lambda n: order[n])

    plan_shards = []
    for i, names in enumerate(buckets):
        kinds = {}
        for n in names:
            k = by_name[n]['kind']
            kinds[k] = kinds.get(k, 0) + 1
        plan_shards.append({
            'id': i,
            'name': 'shard-%d' % i,
            'suites': names,
            'suite_count': len(names),
            'estimated_seconds': round(sum(weights[n] for n in names), 3),
            'kinds': kinds,
        })
    plan_shards.sort(key=lambda s: s['id'])
    total = round(sum(s['estimated_seconds'] for s in plan_shards), 3)
    loads = [s['estimated_seconds'] for s in plan_shards]
    mx, mn = max(loads), min(loads)
    avg = total / shard_count if shard_count else 0.0
    core = {
        'schema_version': PLAN_SCHEMA_VERSION,
        'kind': 'm4a2-shard-plan',
        'mode': mode,
        'shard_count': shard_count,
        'method': 'lpt_registry_order_sorted' if mode == 'parallel' else 'serial_all_registry_order',
        'registry_count': len(registry),
        'registry_digest': registry_digest(registry),
        'total_estimated_seconds': total,
        'max_shard_estimated_seconds': round(mx, 3),
        'min_shard_estimated_seconds': round(mn, 3),
        'mean_shard_estimated_seconds': round(avg, 3),
        'load_spread_seconds': round(mx - mn, 3),
        'imbalance_ratio': round(mx / mn, 3) if mn > 0 else None,
        'shards': plan_shards,
        'suite_weights': {t['name']: weights[t['name']] for t in registry},
        'weight_sources': weight_sources,
        'ignored_timing_entries': ignored,
        'timing_sources': [os.path.relpath(p, ROOT).replace('\\', '/') for p in (timing_paths or [])],
        'conservative_estimates': dict(conservative or CONSERVATIVE_ESTIMATES),
        'comparison_reference': comparison_ref or {},
    }
    core['plan_digest'] = compute_plan_digest(core)
    return core


def compute_plan_digest(plan):
    core = {k: v for k, v in plan.items() if k != 'plan_digest'}
    # 只把影响身份的核心字段纳入摘要；参考元数据变化不影响执行契约。
    identity = {
        'schema_version': core.get('schema_version'),
        'kind': core.get('kind'),
        'mode': core.get('mode'),
        'shard_count': core.get('shard_count'),
        'registry_count': core.get('registry_count'),
        'registry_digest': core.get('registry_digest'),
        'shards': [
            {'id': s.get('id'), 'name': s.get('name'), 'suites': s.get('suites')}
            for s in core.get('shards') or []
        ],
    }
    return hashlib.sha256(_canonical(identity).encode('utf-8')).hexdigest()


def validate_plan(plan, registry=None, expected_mode=None):
    """校验计划结构、摘要、覆盖全集且每套恰好一次（以及分片内注册顺序）。"""
    errors = []
    if not isinstance(plan, dict):
        return ['计划不是 JSON 对象']
    if plan.get('schema_version') != PLAN_SCHEMA_VERSION:
        errors.append('schema_version 不匹配')
    if plan.get('kind') != 'm4a2-shard-plan':
        errors.append('kind 不是 m4a2-shard-plan')
    mode = plan.get('mode')
    if mode not in ('parallel', 'serial'):
        errors.append('mode 非法: %r' % mode)
    if expected_mode and mode != expected_mode:
        errors.append('mode 期望 %s 实际 %r' % (expected_mode, mode))
    sc = plan.get('shard_count')
    shards = plan.get('shards')
    if not isinstance(sc, int) or sc < 1:
        errors.append('shard_count 必须是正整数')
    if not isinstance(shards, list) or not shards:
        errors.append('shards 必须是非空列表')
        return errors
    if isinstance(sc, int) and len(shards) != sc:
        errors.append('shard_count(%s) 与 shards 数量(%d) 不一致' % (sc, len(shards)))
    if mode == 'serial' and sc != 1:
        errors.append('serial 模式必须恰好 1 个分片')
    if mode == 'parallel' and isinstance(sc, int) and sc < 2:
        errors.append('parallel 模式至少需要 2 个分片')
    ids = []
    names_seen = {}
    for idx, shard in enumerate(shards):
        if not isinstance(shard, dict):
            errors.append('shards[%d] 不是对象' % idx)
            continue
        sid = shard.get('id')
        if not isinstance(sid, int) or isinstance(sid, bool):
            errors.append('shards[%d] id 非整数' % idx)
            sid = idx
        ids.append(sid)
        if not isinstance(shard.get('name'), str) or not shard.get('name'):
            errors.append('分片 %s 缺少 name' % sid)
        if shard.get('name') and shard.get('name') != 'shard-%d' % sid:
            errors.append('分片 %s name 与 id 不一致: %s' % (sid, shard.get('name')))
        suites = shard.get('suites')
        if not isinstance(suites, list) or not all(isinstance(x, str) for x in suites):
            errors.append('分片 %s suites 非法' % sid)
            continue
        if shard.get('suite_count') is not None and shard.get('suite_count') != len(suites):
            errors.append('分片 %s suite_count 不一致' % sid)
        est = shard.get('estimated_seconds')
        if isinstance(est, (int, float)) and est < 0:
            errors.append('分片 %s estimated_seconds 为负' % sid)
        local = set()
        for n in suites:
            if n in local:
                errors.append('分片 %s 内重复套件: %s' % (sid, n))
            local.add(n)
            if n in names_seen:
                errors.append('套件跨分片重复: %s（shard %s 与 shard %s）' %
                              (n, names_seen[n], sid))
            else:
                names_seen[n] = sid
    if len(ids) != len(set(ids)):
        errors.append('分片 id 重复: %r' % ids)
    if isinstance(sc, int) and set(ids) != set(range(sc)):
        errors.append('分片 id 必须为 0..%d' % (sc - 1))
    if registry is not None:
        reg_errors = validate_registry(registry)
        if reg_errors:
            errors.extend(reg_errors)
        reg_names = [t['name'] for t in registry]
        reg_set = set(reg_names)
        order = {n: i for i, n in enumerate(reg_names)}
        unknown = sorted(set(names_seen) - reg_set)
        missing = sorted(reg_set - set(names_seen))
        if unknown:
            errors.append('计划包含未知套件: %s' % ', '.join(unknown))
        if missing:
            errors.append('计划遗漏套件: %s' % ', '.join(missing))
        for shard in shards:
            if not isinstance(shard, dict) or not isinstance(shard.get('suites'), list):
                continue
            idxs = [order.get(n, -1) for n in shard['suites'] if n in order]
            if idxs != sorted(idxs):
                errors.append('分片 %s 未按注册顺序排序' % shard.get('id'))
        expected_reg_digest = registry_digest(registry)
        if plan.get('registry_digest') and plan.get('registry_digest') != expected_reg_digest:
            errors.append('registry_digest 与当前正式注册表不一致')
        if plan.get('registry_count') is not None and plan.get('registry_count') != len(registry):
            errors.append('registry_count 与当前注册表数量不一致')
    if plan.get('plan_digest'):
        actual = compute_plan_digest(plan)
        if plan.get('plan_digest') != actual:
            errors.append('plan_digest 校验失败')
    else:
        errors.append('缺少 plan_digest')
    return errors


def plan_to_matrix(plan):
    return {
        'include': [
            {
                'shard_id': s['id'],
                'shard_name': s['name'],
                'suite_count': s['suite_count'],
                'estimated_seconds': s['estimated_seconds'],
            }
            for s in plan['shards']
        ]
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description='M4A-2 CI 分片计划生成与校验')
    ap.add_argument('--mode', choices=['parallel', 'serial'], default=None)
    ap.add_argument('--shards', type=int, default=4)
    ap.add_argument('--timings', default=DEFAULT_TIMINGS)
    ap.add_argument('--comparison', default=DEFAULT_COMPARISON)
    ap.add_argument('--out', help='计划 JSON 输出路径')
    ap.add_argument('--matrix-out', help='GitHub Actions matrix JSON 输出路径')
    ap.add_argument('--validate', help='校验一个已有计划 JSON')
    args = ap.parse_args(argv)

    if args.validate:
        try:
            plan = json.load(open(args.validate, encoding='utf-8'))
        except Exception as e:
            print('SHARD_PLAN_INVALID: 无法读取计划: %s' % e)
            return 2
        errors = validate_plan(plan, load_registry(), expected_mode=args.mode)
        if errors:
            print('SHARD_PLAN_INVALID')
            for e in errors:
                print('  - ' + e)
            return 2
        print('SHARD_PLAN_VALID: mode=%s shards=%d suites=%d plan_digest=%s' % (
            plan['mode'], plan['shard_count'], plan.get('registry_count'),
            plan['plan_digest'][:12]))
        return 0

    if not args.out:
        print('错误: 需要 --out 或 --validate')
        return 2
    try:
        registry = load_registry()
        timings, timing_paths = load_timings(args.timings)
        if not timings and args.comparison and os.path.isfile(args.comparison):
            # 退化读取参考对比 JSON 的最慢 15 条耗时（仍以保守估计补齐其余套件）
            try:
                comp = json.load(open(args.comparison, encoding='utf-8'))
                for row in comp.get('slowest_15_serial') or []:
                    if isinstance(row, dict) and isinstance(row.get('dur'), (int, float)):
                        timings[row.get('name')] = float(row['dur'])
                timing_paths.append(args.comparison)
            except Exception:
                pass
        comparison_ref = load_comparison_reference(args.comparison)
        mode = args.mode or 'parallel'
        plan = generate_plan(registry, timings, mode=mode, shards=args.shards,
                             comparison_ref=comparison_ref, timing_paths=timing_paths)
        errors = validate_plan(plan, registry, expected_mode=mode)
        if errors:
            raise PlanError('；'.join(errors))
    except PlanError as e:
        print('SHARD_PLAN_FAILED: %s' % e)
        return 2

    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
    with open(args.out, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(plan, f, ensure_ascii=False, indent=2)
    if args.matrix_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.matrix_out)) or '.', exist_ok=True)
        with open(args.matrix_out, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(plan_to_matrix(plan), f, ensure_ascii=False)
    print('SHARD_PLAN_OK: mode=%s shards=%d suites=%d total_est=%.1fs spread=%.1fs plan_digest=%s' % (
        plan['mode'], plan['shard_count'], plan['registry_count'],
        plan['total_estimated_seconds'], plan['load_spread_seconds'], plan['plan_digest'][:12]))
    for s in plan['shards']:
        print('  %s: %d suites, est %.1fs %s' % (
            s['name'], s['suite_count'], s['estimated_seconds'], s['kinds']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
