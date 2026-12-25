#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C-P-A：14 项自动发布故障注入与验收矩阵（A–N）本地实测脚本。"""
import datetime
import hashlib
import io
import json
import os
import shutil
import sys
import tarfile
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import pages_publish_artifact as ppa  # noqa: E402
import release_eligibility as re_mod  # noqa: E402
import verify_pages_tar as vpt  # noqa: E402

SHA_A = 'a' * 40
SHA_B = 'b' * 40
DIGEST_1 = '1' * 64
DIGEST_2 = '2' * 64


def base_ctx(**overrides):
    ctx = {
        'event_name': 'push',
        'ref': 'refs/heads/main',
        'deploy_input': '',
        'force_deploy': 'false',
        'target_sha': SHA_A,
        'manifest_sha': SHA_A,
        'latest_main_sha': SHA_A,
        'gates': {
            'tests': 'success',
            'cross_browser': 'success',
            'content_gate': 'success',
            'build': 'success',
            'package_verify': 'success',
        },
        'artifact_check_ok': True,
        'publishing_audit_ok': True,
        'tar_verification_ok': True,
        'current_tree_digest': DIGEST_1,
        'last_deployed_receipt': None,
    }
    ctx.update(overrides)
    return ctx


def main():
    cases = []

    def record(code, title, ok, detail):
        cases.append({'id': code, 'title': title, 'ok': bool(ok), 'detail': detail})
        print('%s %s %s' % ('PASS' if ok else 'FAIL', code, title))

    # A. 合法 main 更新且全部门禁成功 -> 允许部署
    r = re_mod.evaluate_release_eligibility(base_ctx())
    record('A', '合法 main 更新且全部门禁成功：允许部署',
           r['allowed'] and r['shouldDeploy'] and r['decision'] == 'deploy_approved' and r['exitCode'] == 0,
           {'decision': r['decision'], 'shouldDeploy': r['shouldDeploy']})

    # B. 正式测试失败 -> 禁止部署
    g = dict(base_ctx()['gates'], tests='failure')
    r = re_mod.evaluate_release_eligibility(base_ctx(gates=g))
    record('B', '正式测试失败：禁止部署',
           not r['allowed'] and not r['shouldDeploy'] and r['decision'] == 'deny_gate_not_success' and r['exitCode'] == 1,
           {'decision': r['decision'], 'failedGates': r['details'].get('failedGates')})

    # C. 跨浏览器失败 -> 禁止部署
    g = dict(base_ctx()['gates'], cross_browser='failure')
    r = re_mod.evaluate_release_eligibility(base_ctx(gates=g))
    record('C', '跨浏览器失败：禁止部署',
           not r['allowed'] and not r['shouldDeploy'] and r['decision'] == 'deny_gate_not_success' and r['exitCode'] == 1,
           {'decision': r['decision'], 'failedGates': r['details'].get('failedGates')})

    # D. 内容审计失败 -> 禁止部署
    g = dict(base_ctx()['gates'], content_gate='failure')
    r = re_mod.evaluate_release_eligibility(base_ctx(gates=g))
    record('D', '内容审计失败：禁止部署',
           not r['allowed'] and not r['shouldDeploy'] and r['decision'] == 'deny_gate_not_success' and r['exitCode'] == 1,
           {'decision': r['decision'], 'failedGates': r['details'].get('failedGates')})

    # E. CI 未完成、取消、跳过或超时 -> 禁止部署
    e_results = []
    for bad_state in ('cancelled', 'skipped', 'timed_out', ''):
        g = dict(base_ctx()['gates'], tests=bad_state)
        rr = re_mod.evaluate_release_eligibility(base_ctx(gates=g))
        e_results.append((bad_state, rr['shouldDeploy'], rr['decision'], rr['exitCode']))
    record('E', 'CI 未完成/取消/跳过/超时：禁止部署',
           all((not sd and dec == 'deny_gate_not_success' and ec == 1) for _, sd, dec, ec in e_results),
           {'states': e_results})

    # F. 非 main 分支 / pull_request -> 禁止生产部署
    r1 = re_mod.evaluate_release_eligibility(base_ctx(event_name='workflow_dispatch', ref='refs/heads/ci/m5c-p-auto-deploy', deploy_input='true'))
    r2 = re_mod.evaluate_release_eligibility(base_ctx(event_name='pull_request', ref='refs/pull/83/merge'))
    record('F', '非 main 分支与 PR 事件：禁止生产部署',
           not r1['shouldDeploy'] and r1['decision'] == 'deny_non_main_branch' and
           not r2['shouldDeploy'] and r2['decision'] == 'deny_invalid_event',
           {'branchCase': r1['decision'], 'prCase': r2['decision']})

    # G. SHA 不匹配 -> 禁止部署
    r = re_mod.evaluate_release_eligibility(base_ctx(target_sha=SHA_A, manifest_sha=SHA_B))
    record('G', 'SHA 不匹配：禁止部署',
           not r['shouldDeploy'] and r['decision'] == 'deny_sha_mismatch' and r['exitCode'] == 1,
           {'decision': r['decision']})

    # H. 过期提交 / 旧工作流重跑 / 无法验证最新 main -> 禁止覆盖新版本
    r_stale = re_mod.evaluate_release_eligibility(base_ctx(target_sha=SHA_A, manifest_sha=SHA_A, latest_main_sha=SHA_B))
    r_unver = re_mod.evaluate_release_eligibility(base_ctx(latest_main_sha=''))
    record('H', '过期提交、旧工作流重跑及主干状态不可验证：禁止覆盖新版本',
           not r_stale['shouldDeploy'] and r_stale['decision'] == 'deny_stale_commit' and
           not r_unver['shouldDeploy'] and r_unver['decision'] == 'deny_main_head_unverified',
           {'stale': r_stale['decision'], 'unverified': r_unver['decision']})

    # I & J. 真实产物未授权文件注入 + 真实 tar 内容篡改
    tmp = tempfile.mkdtemp(prefix='m5c-pa-matrix-')
    try:
        site_dir = os.path.join(tmp, '_site')
        manifest_path = os.path.join(tmp, 'artifact-manifest.json')
        manifest = ppa.build_artifact(ROOT, site_dir)
        with open(manifest_path, 'w', encoding='utf-8') as f:
            json.dump(manifest, f)

        # I: 注入未授权文件到 _site
        injected_dir = os.path.join(tmp, '_site_injected')
        shutil.copytree(site_dir, injected_dir)
        with open(os.path.join(injected_dir, 'README.md'), 'wb') as f:
            f.write(b'# injected unauthorized file\n')
        res_dir = vpt.verify_directory_against_manifest(injected_dir, manifest_path)
        r_elig_i = re_mod.evaluate_release_eligibility(base_ctx(
            gates=dict(base_ctx()['gates'], package_verify='failure'),
            tar_verification_ok=res_dir['ok']))
        record('I', '未授权文件注入：verify_pages_tar 拦截并禁止部署',
               res_dir['ok'] is False and 'README.md' in res_dir['comparison']['unexpectedPaths'] and not r_elig_i['shouldDeploy'],
               {'unexpectedPaths': res_dir['comparison']['unexpectedPaths'], 'decision': r_elig_i['decision']})

        # J: 真实 tar 内容篡改（修改 index.html 1 字节）
        tar_orig = os.path.join(tmp, 'orig.tar')
        tar_tampered = os.path.join(tmp, 'tampered.tar')
        vpt.pack_like_official_action_v5(site_dir, tar_orig, include_hidden_files=True)
        with tarfile.open(tar_orig, 'r') as src_tf, tarfile.open(tar_tampered, 'w') as dst_tf:
            for m in src_tf.getmembers():
                if m.isfile():
                    raw = src_tf.extractfile(m).read()
                    if m.name.lstrip('./') == 'index.html':
                        raw = raw + b'<!-- tampered -->'
                        m.size = len(raw)
                    dst_tf.addfile(m, io.BytesIO(raw))
                else:
                    dst_tf.addfile(m)
        res_tar = vpt.verify_actual_tar_against_manifest(tar_tampered, manifest_path)
        r_elig_j = re_mod.evaluate_release_eligibility(base_ctx(
            gates=dict(base_ctx()['gates'], package_verify='failure'),
            tar_verification_ok=res_tar['ok']))
        record('J', 'tar 内容篡改：verify_pages_tar 独立解包拦截并禁止部署',
               res_tar['ok'] is False and len(res_tar['comparison']['hashMismatches']) == 1 and not r_elig_j['shouldDeploy'],
               {'hashMismatches': [x['path'] for x in res_tar['comparison']['hashMismatches']], 'decision': r_elig_j['decision']})
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # K. 手动 deploy=false：跳过生产部署（门禁失败时仍返回失败）
    r_k_ok = re_mod.evaluate_release_eligibility(base_ctx(event_name='workflow_dispatch', ref='refs/heads/ci/m5c-p-auto-deploy', deploy_input='false'))
    r_k_bad = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', deploy_input='false',
        gates=dict(base_ctx()['gates'], tests='failure')))
    record('K', '手动 deploy=false：仅预演并跳过生产部署（门禁失败仍阻断）',
           not r_k_ok['shouldDeploy'] and r_k_ok['decision'] == 'skip_manual_dry_run' and r_k_ok['exitCode'] == 0 and
           r_k_bad['exitCode'] == 1 and r_k_bad['decision'] == 'deny_gate_not_success',
           {'okCase': r_k_ok['decision'], 'failCase': r_k_bad['decision']})

    # L. 手动 deploy=true：遵循完整门禁
    r_l_ok = re_mod.evaluate_release_eligibility(base_ctx(event_name='workflow_dispatch', deploy_input='true'))
    r_l_bad = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', deploy_input='true',
        gates=dict(base_ctx()['gates'], cross_browser='failure')))
    record('L', '手动 deploy=true：遵循完整门禁（全过允许、任一失败禁止）',
           r_l_ok['shouldDeploy'] and r_l_ok['decision'] == 'deploy_approved' and
           not r_l_bad['shouldDeploy'] and r_l_bad['decision'] == 'deny_gate_not_success',
           {'passCase': r_l_ok['decision'], 'failCase': r_l_bad['decision']})

    # M. 无运行时变化提交：可信摘要一致时跳过；不可信/缺失时保守正常发布
    r_m_skip = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_1,
        last_deployed_receipt={'treeDigest': DIGEST_1, 'liveVerified': True, 'commitSha': SHA_B}))
    r_m_unverified = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_1,
        last_deployed_receipt={'treeDigest': DIGEST_1, 'liveVerified': False, 'commitSha': SHA_B}))
    r_m_changed = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_2,
        last_deployed_receipt={'treeDigest': DIGEST_1, 'liveVerified': True, 'commitSha': SHA_B}))
    record('M', '无运行时变化优化：可信摘要一致跳过，缺失或未验收时正常发布',
           not r_m_skip['shouldDeploy'] and r_m_skip['decision'] == 'skip_unchanged_tree_digest' and
           r_m_unverified['shouldDeploy'] and r_m_unverified['decision'] == 'deploy_approved' and
           r_m_changed['shouldDeploy'] and r_m_changed['decision'] == 'deploy_approved',
           {'skip': r_m_skip['decision'], 'unverifiedFallback': r_m_unverified['decision'], 'changed': r_m_changed['decision']})

    # N. 并发自动与手动发布 + 统一并发组契约
    wf_inspect = vpt.inspect_workflow(os.path.join(ROOT, '.github', 'workflows', 'pages-artifact-deploy.yml'))
    r_n_old = re_mod.evaluate_release_eligibility(base_ctx(event_name='push', target_sha=SHA_A, manifest_sha=SHA_A, latest_main_sha=SHA_B))
    r_n_new = re_mod.evaluate_release_eligibility(base_ctx(event_name='workflow_dispatch', deploy_input='true', target_sha=SHA_B, manifest_sha=SHA_B, latest_main_sha=SHA_B))
    record('N', '并发自动与手动发布：统一并发组不中断在途部署，仅允许最新合法版本上线',
           wf_inspect['ok'] and wf_inspect['unifiedConcurrencyOk'] and
           not r_n_old['shouldDeploy'] and r_n_old['decision'] == 'deny_stale_commit' and
           r_n_new['shouldDeploy'] and r_n_new['decision'] == 'deploy_approved',
           {'unifiedConcurrencyOk': wf_inspect['unifiedConcurrencyOk'], 'oldSha': r_n_old['decision'], 'newSha': r_n_new['decision']})

    out = {
        'schemaVersion': 1,
        'phase': 'M5C-P-A',
        'generatedAt': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
        'total': len(cases),
        'passed': sum(1 for c in cases if c['ok']),
        'failed': sum(1 for c in cases if not c['ok']),
        'cases': cases,
    }
    out_path = os.path.join(os.path.dirname(__file__), 'fault-injection-matrix.json')
    with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print('\nSUMMARY: %d/%d PASS' % (out['passed'], out['total']))
    return 0 if out['failed'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
