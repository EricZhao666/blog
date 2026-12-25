#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C-P-A / M5C-P-A-R：20 项受控自动生产发布资格与故障注入验收矩阵（A–T）。"""
import datetime
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import pages_publish_artifact as ppa  # noqa: E402
import release_eligibility as re_mod  # noqa: E402
import verify_pages_tar as vpt  # noqa: E402

SHA_A = 'a' * 40
SHA_B = 'b' * 40
SHA_C = 'c' * 40
DIGEST_1 = '1' * 64
DIGEST_2 = '2' * 64
WF_PATH = '.github/workflows/pages-artifact-deploy.yml'


def make_deployment(run_id='1001', sha=SHA_B, deploy_conc='success', live_conc='success',
                    wf_path=WF_PATH, branch='main'):
    return {
        'runId': str(run_id),
        'workflowPath': wf_path,
        'branch': branch,
        'commitSha': sha,
        'deployConclusion': deploy_conc,
        'liveVerifyConclusion': live_conc,
    }


def make_receipt(run_id='1001', sha=SHA_B, digest=DIGEST_1, live_verified=True,
                 wf_path=WF_PATH, branch='main'):
    return {
        'runId': str(run_id),
        'workflowPath': wf_path,
        'branch': branch,
        'commitSha': sha,
        'treeDigest': digest,
        'liveVerified': live_verified,
    }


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
        'latest_production_deployment': None,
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

    # K. 手动 deploy=false：特性分支可正常预演（不要求最新 main），门禁失败阻断
    r_k_ok = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch',
        ref='refs/heads/ci/m5c-p-auto-deploy',
        deploy_input='false',
        target_sha=SHA_A,
        manifest_sha=SHA_A,
        latest_main_sha=SHA_B))
    r_k_bad = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', deploy_input='false',
        gates=dict(base_ctx()['gates'], tests='failure')))
    record('K', '手动 deploy=false：特性分支仅预演不要求最新 main，门禁失败仍阻断',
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

    # M. 无运行时变化优化：仅在回执与最新实际生产部署完全关联且验收成功时跳过
    r_m_skip = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_1,
        latest_production_deployment=make_deployment(run_id='1001', sha=SHA_B),
        last_deployed_receipt=make_receipt(run_id='1001', sha=SHA_B, digest=DIGEST_1, live_verified=True)))
    r_m_unverified = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_1,
        latest_production_deployment=make_deployment(run_id='1001', sha=SHA_B, live_conc='failure'),
        last_deployed_receipt=make_receipt(run_id='1001', sha=SHA_B, digest=DIGEST_1, live_verified=False)))
    r_m_changed = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_2,
        latest_production_deployment=make_deployment(run_id='1001', sha=SHA_B),
        last_deployed_receipt=make_receipt(run_id='1001', sha=SHA_B, digest=DIGEST_1, live_verified=True)))
    record('M', '无运行时变化优化：回执与最新生产部署关联且一致时跳过，否则正常发布',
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

    # O. M5C-P-A-R：严格 Manifest SHA 校验（缺失/空/非法格式/不匹配在生产与 deploy=false 均拒绝）
    bad_manifest_inputs = [
        ('missing_none', None, 'deny_manifest_sha_missing'),
        ('empty_str', '', 'deny_manifest_sha_missing'),
        ('spaces', '   ', 'deny_manifest_sha_missing'),
        ('non_string_int', 123456, 'deny_manifest_sha_missing'),
        ('short_sha', 'abcdef1', 'deny_manifest_sha_invalid'),
        ('literal_head', 'HEAD', 'deny_manifest_sha_invalid'),
        ('non_hex_40', 'z' * 40, 'deny_manifest_sha_invalid'),
        ('mismatch_40', SHA_B, 'deny_sha_mismatch'),
    ]
    o_prod = []
    o_dry = []
    for label, bad_val, expected_dec in bad_manifest_inputs:
        rp = re_mod.evaluate_release_eligibility(base_ctx(manifest_sha=bad_val))
        rd = re_mod.evaluate_release_eligibility(base_ctx(
            event_name='workflow_dispatch',
            ref='refs/heads/ci/m5c-p-auto-deploy',
            deploy_input='false',
            manifest_sha=bad_val,
            latest_main_sha=SHA_B))
        o_prod.append((label, rp['shouldDeploy'], rp['decision'], rp['exitCode'], rp['decision'] == expected_dec))
        o_dry.append((label, rd['shouldDeploy'], rd['decision'], rd['exitCode'], rd['decision'] == expected_dec))
    record('O', '严格 Manifest SHA 校验：缺失/空/非法格式/不匹配在生产与 deploy=false 均拒绝',
           all((not sd and ec == 1 and matched) for _, sd, _, ec, matched in o_prod) and
           all((not sd and ec == 1 and matched) for _, sd, _, ec, matched in o_dry),
           {'prod': o_prod, 'dryRun': o_dry})

    # P. M5C-P-A-R：历史生产回执错误跳过防护（A 成功 -> B 部署成功但验收失败 -> C 与 A 同 digest 绝不跳过）
    r_p_abc = re_mod.evaluate_release_eligibility(base_ctx(
        target_sha=SHA_C, manifest_sha=SHA_C, latest_main_sha=SHA_C,
        current_tree_digest=DIGEST_1,
        latest_production_deployment=make_deployment(run_id='2002', sha=SHA_B, deploy_conc='success', live_conc='failure'),
        last_deployed_receipt=make_receipt(run_id='1001', sha=SHA_A, digest=DIGEST_1, live_verified=True)))
    r_p_sha_mismatch = re_mod.evaluate_release_eligibility(base_ctx(
        target_sha=SHA_C, manifest_sha=SHA_C, latest_main_sha=SHA_C,
        current_tree_digest=DIGEST_1,
        latest_production_deployment=make_deployment(run_id='2002', sha=SHA_B, deploy_conc='success', live_conc='success'),
        last_deployed_receipt=make_receipt(run_id='1001', sha=SHA_A, digest=DIGEST_1, live_verified=True)))
    r_p_wf_mismatch = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_1,
        latest_production_deployment=make_deployment(run_id='2002', sha=SHA_B, wf_path='.github/workflows/other.yml'),
        last_deployed_receipt=make_receipt(run_id='2002', sha=SHA_B, digest=DIGEST_1)))
    r_p_api_unavail = re_mod.evaluate_release_eligibility(base_ctx(
        current_tree_digest=DIGEST_1,
        latest_production_deployment=None,
        last_deployed_receipt=make_receipt(run_id='1001', sha=SHA_A, digest=DIGEST_1)))
    record('P', '历史回执错误跳过防护：A成功→B验收失败→C同摘要、来源不匹配或API不可用均正常部署',
           r_p_abc['shouldDeploy'] and r_p_abc['decision'] == 'deploy_approved' and
           r_p_sha_mismatch['shouldDeploy'] and r_p_sha_mismatch['decision'] == 'deploy_approved' and
           r_p_wf_mismatch['shouldDeploy'] and r_p_wf_mismatch['decision'] == 'deploy_approved' and
           r_p_api_unavail['shouldDeploy'] and r_p_api_unavail['decision'] == 'deploy_approved',
           {
               'abcLiveFail': r_p_abc['details'].get('receiptSkipAudit'),
               'shaMismatch': r_p_sha_mismatch['details'].get('receiptSkipAudit'),
               'wfMismatch': r_p_wf_mismatch['details'].get('receiptSkipAudit'),
               'apiUnavailable': r_p_api_unavail['details'].get('receiptSkipAudit'),
           })

    # Q. M5C-P-A-R：fetch_latest_production_state 真实 API 扫描逻辑模拟（遇 B 失败立即停止，绝不回退读 A；API 故障返回 None）
    orig_req = re_mod._github_api_request
    try:
        buf_a = io.BytesIO()
        with zipfile.ZipFile(buf_a, 'w') as zf:
            zf.writestr('production-receipt.json', json.dumps(make_receipt(run_id='1001', sha=SHA_A, digest=DIGEST_1)))
        zip_a_bytes = buf_a.getvalue()

        def mock_api_b_live_fail(url, token, accept='application/vnd.github+json'):
            if '/workflows/pages-artifact-deploy.yml/runs' in url:
                return json.dumps({'workflow_runs': [
                    {'id': 2002, 'head_branch': 'main', 'path': WF_PATH, 'head_sha': SHA_B},
                    {'id': 1001, 'head_branch': 'main', 'path': WF_PATH, 'head_sha': SHA_A},
                ]}).encode('utf-8')
            if '/runs/2002/jobs' in url:
                return json.dumps({'jobs': [
                    {'id': 21, 'name': 'deploy-github-pages', 'conclusion': 'success'},
                    {'id': 22, 'name': 'live-pages-acceptance', 'conclusion': 'failure'},
                ]}).encode('utf-8')
            if '/runs/1001/jobs' in url:
                raise AssertionError('must NOT scan older run A after latest deploy B failed live-verify')
            if '/runs/1001/artifacts' in url:
                return json.dumps({'artifacts': [{'id': 91, 'name': 'pages-production-receipt', 'expired': False, 'archive_download_url': 'https://dl/a'}]}).encode('utf-8')
            if url == 'https://dl/a':
                return zip_a_bytes
            raise RuntimeError('unexpected url: ' + url)

        re_mod._github_api_request = mock_api_b_live_fail
        dep_b, rec_b = re_mod.fetch_latest_production_state('EricZhao666/blog', 'fake-token', current_run_id='3003')

        def mock_api_down(url, token, accept='application/vnd.github+json'):
            raise OSError('simulated GitHub API outage')

        re_mod._github_api_request = mock_api_down
        dep_err, rec_err = re_mod.fetch_latest_production_state('EricZhao666/blog', 'fake-token', current_run_id='3003')

        record('Q', '生产状态 API 扫描：遇最新部署 B 验收失败即停且绝不回退读 A；API 故障保守返回空',
               isinstance(dep_b, dict) and dep_b['runId'] == '2002' and dep_b['liveVerifyConclusion'] == 'failure' and rec_b is None and
               dep_err is None and rec_err is None,
               {'depB': dep_b, 'recB': rec_b, 'apiDown': (dep_err, rec_err)})
    finally:
        re_mod._github_api_request = orig_req

    # R. M5C-P-A-R：eligibility-check 后、deploy Job 前 main 发生更新 → 二次核验拦截
    r_pre_pass = re_mod.verify_pre_deploy_main_head(SHA_A, SHA_A)
    r_pre_stale = re_mod.verify_pre_deploy_main_head(SHA_A, SHA_B)
    r_pre_api_fail = re_mod.verify_pre_deploy_main_head(SHA_A, '')
    cli_stale = subprocess.run(
        [sys.executable, os.path.join(ROOT, 'scripts', 'release_eligibility.py'),
         '--verify-main-head-only', '--target-sha', SHA_A, '--latest-main-sha', SHA_B],
        capture_output=True, text=True, check=False)
    cli_pass = subprocess.run(
        [sys.executable, os.path.join(ROOT, 'scripts', 'release_eligibility.py'),
         '--verify-main-head-only', '--target-sha', SHA_A, '--latest-main-sha', SHA_A],
        capture_output=True, text=True, check=False)
    record('R', 'deploy Job 前最新 main SHA 二次核验：一致放行，过期或 API 失败均拒绝部署',
           r_pre_pass['ok'] and r_pre_pass['exitCode'] == 0 and
           not r_pre_stale['ok'] and r_pre_stale['exitCode'] == 1 and
           not r_pre_api_fail['ok'] and r_pre_api_fail['exitCode'] == 1 and
           cli_stale.returncode == 1 and cli_pass.returncode == 0,
           {'pass': r_pre_pass['decision'], 'stale': r_pre_stale['decision'], 'apiFail': r_pre_api_fail['decision'],
            'cliStaleRc': cli_stale.returncode, 'cliPassRc': cli_pass.returncode})

    # S. M5C-P-A-R：force_deploy=true 仅跳过同摘要优化，绝不绕过安全门禁
    r_s_override_skip = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', deploy_input='true', force_deploy='true',
        current_tree_digest=DIGEST_1,
        latest_production_deployment=make_deployment(run_id='1001', sha=SHA_A),
        last_deployed_receipt=make_receipt(run_id='1001', sha=SHA_A, digest=DIGEST_1)))
    r_s_no_bypass_gate = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', deploy_input='true', force_deploy='true',
        gates=dict(base_ctx()['gates'], tests='failure')))
    r_s_no_bypass_sha = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', deploy_input='true', force_deploy='true',
        manifest_sha=''))
    r_s_no_bypass_branch = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', ref='refs/heads/ci/m5c-p-auto-deploy',
        deploy_input='true', force_deploy='true'))
    r_s_no_bypass_stale = re_mod.evaluate_release_eligibility(base_ctx(
        event_name='workflow_dispatch', deploy_input='true', force_deploy='true',
        target_sha=SHA_A, manifest_sha=SHA_A, latest_main_sha=SHA_B))
    record('S', 'force_deploy=true 仅覆盖相同摘要跳过，绝不绕过门禁/SHA/分支/新鲜度保护',
           r_s_override_skip['shouldDeploy'] and r_s_override_skip['decision'] == 'deploy_approved' and
           not r_s_no_bypass_gate['shouldDeploy'] and r_s_no_bypass_gate['exitCode'] == 1 and
           not r_s_no_bypass_sha['shouldDeploy'] and r_s_no_bypass_sha['exitCode'] == 1 and
           not r_s_no_bypass_branch['shouldDeploy'] and r_s_no_bypass_branch['exitCode'] == 1 and
           not r_s_no_bypass_stale['shouldDeploy'] and r_s_no_bypass_stale['decision'] == 'deny_stale_commit',
           {
               'overrideSkip': r_s_override_skip['decision'],
               'gateFail': r_s_no_bypass_gate['decision'],
               'manifestMissing': r_s_no_bypass_sha['decision'],
               'nonMain': r_s_no_bypass_branch['decision'],
               'stale': r_s_no_bypass_stale['decision'],
           })

    # T. M5C-P-A-R：Workflow 契约复核（deploy 前置二次核验 + 统一并发 + live-verify 回执来源参数）
    wf_text = open(os.path.join(ROOT, '.github', 'workflows', 'pages-artifact-deploy.yml'), encoding='utf-8').read()
    has_pre_check_before_deploy = (
        '--verify-main-head-only' in wf_text and
        'actions/deploy-pages' in wf_text and
        wf_text.find('--verify-main-head-only') < wf_text.find('actions/deploy-pages')
    )
    has_receipt_provenance_args = ('--run-id' in wf_text and '--workflow-path' in wf_text and '--branch' in wf_text)
    record('T', 'Workflow 契约：deploy 前二次主干核验、统一不中断并发组与回执来源参数齐全',
           wf_inspect['ok'] and wf_inspect['autoGatesOk'] and has_pre_check_before_deploy and has_receipt_provenance_args,
           {'workflowOk': wf_inspect['ok'], 'hasPreCheckBeforeDeploy': has_pre_check_before_deploy,
            'hasReceiptProvenanceArgs': has_receipt_provenance_args})

    out = {
        'schemaVersion': 2,
        'phase': 'M5C-P-A-R',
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
