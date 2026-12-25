#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C-P-A / M5C-P-A-R：受控自动生产发布资格判定、防过期/防回滚与二次主干核验。

核心职责：
1. 严格校验触发来源（仅允许 refs/heads/main 的 push 或显式 deploy=true 的 workflow_dispatch）；
2. 校验同一提交（SHA）下全部 5 项前置门禁（tests / cross-browser / content-gate / build / package-verify）
   均为严格 success，拒绝 failure / cancelled / skipped / timed_out / 空状态；
3. 严格校验 manifest.sourceRef 必须是合法 40 位 Git SHA 且与 target_sha 完全一致（缺失、空值、非法格式、
   不匹配一律拒绝；包括 deploy=false 手动预演也必须验证同次构建 manifest SHA 一致）；
4. 部署前在 eligibility-check 与 deploy Job 内分别通过 GitHub API 实时复查 refs/heads/main 最新 HEAD SHA，
   查询失败或目标提交已过期时一律拒绝部署，防止过期提交、乱序完成或旧工作流重跑覆盖新版本；
5. 无运行时变化跳过优化仅在“可信生产回执与最新实际生产部署记录（workflow 身份、main 分支、runId、
   deploy=success、live-verify=success、commitSha）可靠关联”时生效；若最近一次生产部署线上验收失败、
   回执来源不匹配、API 不可用或无法确认当前生产状态，一律正常执行部署，杜绝历史回执错误跳过；
6. force_deploy=true 仅覆盖“treeDigest 相同跳过”优化，绝不绕过任何分支、门禁、完整性或 SHA 新鲜度检查。
"""
import argparse
import datetime
import io
import json
import os
import re
import sys
import urllib.error
import urllib.request
import zipfile

HEX40_RE = re.compile(r'^[0-9a-f]{40}$')
HEX64_RE = re.compile(r'^[0-9a-f]{64}$')
REQUIRED_GATES = ('tests', 'cross_browser', 'content_gate', 'build', 'package_verify')
EXPECTED_WORKFLOW_PATH = '.github/workflows/pages-artifact-deploy.yml'
DEPLOY_JOB_NAME = 'deploy-github-pages'
LIVE_VERIFY_JOB_NAME = 'live-pages-acceptance'


def _is_hex40(val):
    return isinstance(val, str) and bool(HEX40_RE.match(val.strip().lower()))


def _is_hex64(val):
    return isinstance(val, str) and bool(HEX64_RE.match(val.strip().lower()))


def _normalize_sha_field(raw):
    """严格规范化 SHA 字段：仅接受非空字符串，不把非法格式静默清空以防止绕过。"""
    if not isinstance(raw, str):
        return ''
    return raw.strip().lower()


def verify_pre_deploy_main_head(target_sha, latest_main_sha):
    """deploy Job 内、actions/deploy-pages 执行前的二次主干 HEAD 核验（纯函数，便于测试）。"""
    t_sha = _normalize_sha_field(target_sha)
    m_sha = _normalize_sha_field(latest_main_sha)
    if not _is_hex40(t_sha):
        return {
            'ok': False,
            'decision': 'deny_invalid_target_sha',
            'reason': 'invalid target_sha for pre-deploy main HEAD check: %r' % (target_sha,),
            'targetSha': t_sha,
            'latestMainSha': m_sha,
            'exitCode': 1,
        }
    if not _is_hex40(m_sha):
        return {
            'ok': False,
            'decision': 'deny_main_head_unverified',
            'reason': 'unable to verify live refs/heads/main HEAD SHA before deploy-pages (fail-closed)',
            'targetSha': t_sha,
            'latestMainSha': m_sha,
            'exitCode': 1,
        }
    if m_sha != t_sha:
        return {
            'ok': False,
            'decision': 'deny_stale_commit_pre_deploy',
            'reason': 'target SHA %s superseded by latest main HEAD %s before deploy-pages; aborting deploy' % (
                t_sha[:12], m_sha[:12]),
            'targetSha': t_sha,
            'latestMainSha': m_sha,
            'exitCode': 1,
        }
    return {
        'ok': True,
        'decision': 'pre_deploy_main_head_verified',
        'reason': 'live refs/heads/main HEAD matches target SHA %s' % t_sha[:12],
        'targetSha': t_sha,
        'latestMainSha': m_sha,
        'exitCode': 0,
    }


def _evaluate_unchanged_skip(current_tree_digest, latest_deployment, last_receipt, force_deploy):
    """严格核验是否允许无运行时变化跳过；任一关联条件不满足即保守返回 (False, audit_reason)。"""
    if force_deploy:
        return False, 'force_deploy_requested'
    if not isinstance(latest_deployment, dict):
        return False, 'production_deployment_state_unavailable'
    wf_path = str(latest_deployment.get('workflowPath') or '').strip()
    branch = str(latest_deployment.get('branch') or '').strip()
    dep_run_id = str(latest_deployment.get('runId') or '').strip()
    dep_sha = _normalize_sha_field(latest_deployment.get('commitSha'))
    dep_conclusion = str(latest_deployment.get('deployConclusion') or '').strip()
    live_conclusion = str(latest_deployment.get('liveVerifyConclusion') or '').strip()

    if wf_path != EXPECTED_WORKFLOW_PATH:
        return False, 'deployment_workflow_mismatch'
    if branch != 'main':
        return False, 'deployment_branch_not_main'
    if not dep_run_id or not _is_hex40(dep_sha):
        return False, 'deployment_identity_invalid'
    if dep_conclusion != 'success':
        return False, 'latest_deploy_not_success'
    if live_conclusion != 'success':
        return False, 'latest_live_verify_not_success'

    if not isinstance(last_receipt, dict):
        return False, 'verified_receipt_missing'
    if last_receipt.get('liveVerified') is not True:
        return False, 'receipt_not_live_verified'

    rec_digest = _normalize_sha_field(last_receipt.get('treeDigest'))
    rec_sha = _normalize_sha_field(last_receipt.get('commitSha'))
    rec_run_id = str(last_receipt.get('runId') or '').strip()
    rec_wf_path = str(last_receipt.get('workflowPath') or '').strip()
    rec_branch = str(last_receipt.get('branch') or '').strip()

    if not _is_hex64(rec_digest) or not _is_hex40(rec_sha):
        return False, 'receipt_fields_invalid'
    if rec_sha != dep_sha:
        return False, 'receipt_commit_mismatch_latest_deployment'
    if rec_run_id != dep_run_id:
        return False, 'receipt_run_id_mismatch_latest_deployment'
    if rec_wf_path != EXPECTED_WORKFLOW_PATH:
        return False, 'receipt_workflow_mismatch'
    if rec_branch != 'main':
        return False, 'receipt_branch_not_main'
    if rec_digest != current_tree_digest:
        return False, 'tree_digest_changed'
    return True, 'verified_latest_deployment_digest_match'


def evaluate_release_eligibility(ctx):
    """纯函数发布资格判定，供 CI 与本地故障注入矩阵共用。"""
    event_name = str(ctx.get('event_name') or '').strip()
    ref = str(ctx.get('ref') or '').strip()
    deploy_input = str(ctx.get('deploy_input') or '').strip().lower()
    force_deploy = str(ctx.get('force_deploy') or '').strip().lower() == 'true'
    target_sha = _normalize_sha_field(ctx.get('target_sha'))
    raw_manifest_sha = ctx.get('manifest_sha')
    manifest_sha = _normalize_sha_field(raw_manifest_sha)
    latest_main_sha = _normalize_sha_field(ctx.get('latest_main_sha'))
    gates = ctx.get('gates') or {}
    artifact_check_ok = bool(ctx.get('artifact_check_ok'))
    publishing_audit_ok = bool(ctx.get('publishing_audit_ok'))
    tar_verification_ok = bool(ctx.get('tar_verification_ok'))
    current_tree_digest = _normalize_sha_field(ctx.get('current_tree_digest'))
    latest_deployment = ctx.get('latest_production_deployment')
    last_receipt = ctx.get('last_deployed_receipt')

    def result(allowed, should_deploy, decision, reason, exit_code=0, details=None):
        return {
            'schemaVersion': 2,
            'phase': 'M5C-P-A-R',
            'allowed': allowed,
            'shouldDeploy': should_deploy,
            'decision': decision,
            'reason': reason,
            'exitCode': exit_code,
            'eventName': event_name,
            'ref': ref,
            'targetSha': target_sha,
            'manifestSha': manifest_sha,
            'latestMainSha': latest_main_sha,
            'currentTreeDigest': current_tree_digest,
            'gates': {k: str(gates.get(k) or '') for k in REQUIRED_GATES},
            'integrity': {
                'artifactCheckOk': artifact_check_ok,
                'publishingAuditOk': publishing_audit_ok,
                'tarVerificationOk': tar_verification_ok,
            },
            'latestProductionDeployment': latest_deployment if isinstance(latest_deployment, dict) else None,
            'lastDeployedReceipt': last_receipt if isinstance(last_receipt, dict) else None,
            'details': details or {},
        }

    def validate_manifest_and_target_sha():
        if not _is_hex40(target_sha):
            return result(False, False, 'deny_sha_mismatch',
                          'invalid target_sha (must be 40-char hex Git SHA): %r' % (ctx.get('target_sha'),),
                          exit_code=1)
        if not isinstance(raw_manifest_sha, str) or not manifest_sha:
            return result(False, False, 'deny_manifest_sha_missing',
                          'manifest.sourceRef is missing or empty (must be 40-char hex Git SHA)',
                          exit_code=1)
        if not _is_hex40(manifest_sha):
            return result(False, False, 'deny_manifest_sha_invalid',
                          'manifest.sourceRef is not a valid 40-char hex Git SHA: %r' % (raw_manifest_sha,),
                          exit_code=1)
        if manifest_sha != target_sha:
            return result(False, False, 'deny_sha_mismatch',
                          'manifest source SHA %s != target SHA %s' % (manifest_sha, target_sha),
                          exit_code=1)
        return None

    # 1) 手动非部署预演：deploy=false 时无论分支如何，仅验证不部署；
    #    但必须校验全部 5 项门禁、构建完整性、有效 treeDigest 及同次 manifest SHA == target_sha，
    #    且不要求特性分支成为最新 main。
    if event_name == 'workflow_dispatch' and deploy_input != 'true':
        failed_gates = [k for k in REQUIRED_GATES if str(gates.get(k) or '').strip() != 'success']
        if failed_gates:
            return result(False, False, 'deny_gate_not_success',
                          'manual dry-run gates not all success: ' + ', '.join(failed_gates),
                          exit_code=1, details={'failedGates': failed_gates})
        if not (artifact_check_ok and publishing_audit_ok and tar_verification_ok and _is_hex64(current_tree_digest)):
            return result(False, False, 'deny_artifact_integrity',
                          'manual dry-run artifact/audit/tar/treeDigest verification failed', exit_code=1)
        sha_err = validate_manifest_and_target_sha()
        if sha_err is not None:
            return sha_err
        return result(False, False, 'skip_manual_dry_run',
                      'workflow_dispatch deploy=false: all gates and manifest SHA verified, production deploy skipped',
                      exit_code=0)

    # 2) 合法触发事件检查
    if event_name not in ('push', 'workflow_dispatch'):
        return result(False, False, 'deny_invalid_event',
                      'unsupported trigger event for production deploy: ' + event_name,
                      exit_code=1)

    # 3) 仅允许 refs/heads/main
    if ref != 'refs/heads/main':
        return result(False, False, 'deny_non_main_branch',
                      'production deploy only allowed on refs/heads/main, got: ' + ref,
                      exit_code=1)

    # 4) 全部 5 项前置门禁必须严格为 success
    failed_gates = []
    for k in REQUIRED_GATES:
        val = str(gates.get(k) or '').strip()
        if val != 'success':
            failed_gates.append('%s=%s' % (k, val or 'missing'))
    if failed_gates:
        return result(False, False, 'deny_gate_not_success',
                      'required gates not all success: ' + ', '.join(failed_gates),
                      exit_code=1, details={'failedGates': failed_gates})

    # 5) 同次构建完整性与安全边界校验
    if not (artifact_check_ok and publishing_audit_ok and tar_verification_ok and _is_hex64(current_tree_digest)):
        return result(False, False, 'deny_artifact_integrity',
                      'artifact check / publishing audit / actual tar verification / treeDigest invalid',
                      exit_code=1)

    # 6) 严格 Manifest SHA 与目标 SHA 一致性校验（缺失/空/非法格式/不匹配均拒绝）
    sha_err = validate_manifest_and_target_sha()
    if sha_err is not None:
        return sha_err

    # 7) 实时 main HEAD 新鲜度校验（防止过期提交/乱序完成/旧工作流重跑覆盖新版本）
    if not _is_hex40(latest_main_sha):
        return result(False, False, 'deny_main_head_unverified',
                      'unable to verify live refs/heads/main HEAD SHA (fail-closed)',
                      exit_code=1)
    if latest_main_sha != target_sha:
        return result(False, False, 'deny_stale_commit',
                      'target SHA %s superseded by latest main HEAD %s; deploy blocked to prevent rollback' % (
                          target_sha[:12], latest_main_sha[:12]),
                      exit_code=0, details={'supersededBy': latest_main_sha})

    # 8) 无运行时变化优化：仅在回执与“最新实际生产部署记录”严格关联且全部验收通过时才允许跳过
    can_skip, skip_audit = _evaluate_unchanged_skip(
        current_tree_digest, latest_deployment, last_receipt, force_deploy)
    if can_skip:
        return result(True, False, 'skip_unchanged_tree_digest',
                      'treeDigest %s matches latest live-verified production deployment (%s / run %s); skipping redundant deploy' % (
                          current_tree_digest[:16],
                          str(latest_deployment.get('commitSha') or '')[:12],
                          str(latest_deployment.get('runId') or '')),
                      exit_code=0, details={'receiptSkipAudit': skip_audit})

    return result(True, True, 'deploy_approved',
                  'all gates, strict manifest SHA, and main HEAD freshness passed; approved for production deploy (skip_audit=%s)' % skip_audit,
                  exit_code=0, details={'receiptSkipAudit': skip_audit})


def _github_api_request(url, token, accept='application/vnd.github+json'):
    req = urllib.request.Request(url, headers={
        'Authorization': 'Bearer ' + token,
        'Accept': accept,
        'User-Agent': 'M5C-P-A-R-Release-Eligibility/2.0',
        'X-GitHub-Api-Version': '2022-11-28',
    })
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read()


def fetch_latest_main_sha(repo, token):
    if not repo or not token:
        return ''
    url = 'https://api.github.com/repos/%s/git/ref/heads/main' % repo
    try:
        raw = _github_api_request(url, token)
        data = json.loads(raw.decode('utf-8'))
        return _normalize_sha_field((data.get('object') or {}).get('sha'))
    except Exception:
        return ''


def fetch_latest_production_state(repo, token, current_run_id=''):
    """查询最新一次实际执行过生产部署的 main 工作流及其同次线上验收回执。

    关键防误跳保证：
    - 仅扫描 main 分支的 .github/workflows/pages-artifact-deploy.yml 已完成运行（按新到旧）；
    - 找到第一个实际执行过 deploy-github-pages（conclusion != 'skipped'）的 run 即停止扫描；
    - 绝不越过最近一次生产部署去读取更早历史运行（如 A 成功 -> B 线上验收失败时，绝不返回 A 的回执）；
    - 仅当该最新部署 run 的 deploy-github-pages 与 live-pages-acceptance 均为 success 时，
      才从该精确 run_id 下载 pages-production-receipt artifact；
    - 任何 API 异常、状态不明确或验收失败均返回 (deployment_record_or_None, None)，确保保守执行部署。
    """
    if not repo or not token:
        return None, None
    runs_url = (
        'https://api.github.com/repos/%s/actions/workflows/pages-artifact-deploy.yml/runs'
        '?branch=main&status=completed&per_page=20' % repo
    )
    try:
        runs_data = json.loads(_github_api_request(runs_url, token).decode('utf-8'))
        runs = runs_data.get('workflow_runs') or []
        for run in runs:
            run_id = str(run.get('id') or '').strip()
            if not run_id or (current_run_id and run_id == str(current_run_id)):
                continue
            if str(run.get('head_branch') or '').strip() != 'main':
                continue
            wf_path = str(run.get('path') or '').strip()
            if wf_path != EXPECTED_WORKFLOW_PATH:
                continue

            jobs_url = 'https://api.github.com/repos/%s/actions/runs/%s/jobs?per_page=50' % (repo, run_id)
            jobs_data = json.loads(_github_api_request(jobs_url, token).decode('utf-8'))
            jobs = jobs_data.get('jobs') or []
            deploy_job = next((j for j in jobs if j.get('name') == DEPLOY_JOB_NAME), None)
            if not deploy_job:
                continue
            deploy_conclusion = str(deploy_job.get('conclusion') or '').strip()
            if deploy_conclusion in ('', 'skipped'):
                # 该次运行未触达生产部署（例如 dry-run 或前置跳过），继续向前查找最近一次实际生产部署
                continue

            live_job = next((j for j in jobs if j.get('name') == LIVE_VERIFY_JOB_NAME), None)
            live_conclusion = str((live_job or {}).get('conclusion') or '').strip()
            commit_sha = _normalize_sha_field(run.get('head_sha'))
            deployment_record = {
                'runId': run_id,
                'workflowPath': wf_path,
                'branch': 'main',
                'commitSha': commit_sha,
                'deployJobId': deploy_job.get('id'),
                'deployConclusion': deploy_conclusion,
                'liveVerifyJobId': (live_job or {}).get('id'),
                'liveVerifyConclusion': live_conclusion,
            }

            # 停止扫描！无论该次部署/验收是否成功，都不能越过它采用更早历史回执。
            if deploy_conclusion != 'success' or live_conclusion != 'success':
                return deployment_record, None

            art_url = (
                'https://api.github.com/repos/%s/actions/runs/%s/artifacts'
                '?name=pages-production-receipt&per_page=5' % (repo, run_id)
            )
            art_data = json.loads(_github_api_request(art_url, token).decode('utf-8'))
            artifacts = art_data.get('artifacts') or []
            for art in artifacts:
                if art.get('expired') or art.get('name') != 'pages-production-receipt':
                    continue
                dl_url = art.get('archive_download_url')
                if not dl_url:
                    continue
                raw_zip = _github_api_request(dl_url, token, accept='application/octet-stream')
                with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
                    for name in zf.namelist():
                        if name.endswith('.json'):
                            receipt = json.loads(zf.read(name).decode('utf-8'))
                            if isinstance(receipt, dict):
                                receipt.setdefault('runId', run_id)
                                receipt.setdefault('workflowPath', wf_path)
                                receipt.setdefault('branch', 'main')
                                receipt['_artifactId'] = art.get('id')
                                return deployment_record, receipt
            return deployment_record, None
    except Exception:
        return None, None
    return None, None


def _load_json_if_exists(path):
    if not path or not os.path.isfile(path):
        return None
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def main(argv=None):
    ap = argparse.ArgumentParser(description='M5C-P-A-R 受控自动生产发布资格判定与部署前二次主干核验')
    ap.add_argument('--verify-main-head-only', action='store_true',
                    help='deploy Job 内在 deploy-pages 前执行二次 refs/heads/main 最新 HEAD 核验')
    ap.add_argument('--event', default='')
    ap.add_argument('--ref', default='')
    ap.add_argument('--deploy-input', default='')
    ap.add_argument('--force-deploy', default='false')
    ap.add_argument('--target-sha', required=True)
    ap.add_argument('--repo', default='')
    ap.add_argument('--run-id', default='')
    ap.add_argument('--latest-main-sha', default='')
    ap.add_argument('--tests-result', default='')
    ap.add_argument('--cross-browser-result', default='')
    ap.add_argument('--content-gate-result', default='')
    ap.add_argument('--build-result', default='')
    ap.add_argument('--package-verify-result', default='')
    ap.add_argument('--manifest', default='')
    ap.add_argument('--artifact-check', default='')
    ap.add_argument('--publishing-audit', default='')
    ap.add_argument('--tar-verification', default='')
    ap.add_argument('--github-output', default='')
    ap.add_argument('--json', default='')
    args = ap.parse_args(argv)

    token = os.environ.get('GITHUB_TOKEN', '')
    latest_main_sha = _normalize_sha_field(args.latest_main_sha)
    if not latest_main_sha and args.repo and token:
        latest_main_sha = fetch_latest_main_sha(args.repo, token)

    if args.verify_main_head_only:
        res = verify_pre_deploy_main_head(args.target_sha, latest_main_sha)
        res['evaluatedAt'] = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
        if args.json:
            os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
            with open(args.json, 'w', encoding='utf-8', newline='\n') as f:
                json.dump(res, f, ensure_ascii=False, indent=2)
                f.write('\n')
        print('PRE_DEPLOY_MAIN_HEAD_CHECK: %s decision=%s reason=%s' % (
            'PASS' if res['ok'] else 'DENY', res['decision'], res['reason']))
        return res['exitCode']

    if not args.event or not args.ref:
        print('RELEASE_ELIGIBILITY: ERROR --event and --ref are required', file=sys.stderr)
        return 1

    manifest = _load_json_if_exists(args.manifest) or {}
    art_check = _load_json_if_exists(args.artifact_check) or {}
    pub_audit = _load_json_if_exists(args.publishing_audit) or {}
    tar_ver = _load_json_if_exists(args.tar_verification) or {}

    raw_manifest_sha = manifest.get('sourceRef')
    current_tree_digest = _normalize_sha_field((manifest.get('summary') or {}).get('treeDigest'))

    latest_deployment = None
    last_receipt = None
    if args.repo and token and args.ref == 'refs/heads/main':
        latest_deployment, last_receipt = fetch_latest_production_state(
            args.repo, token, current_run_id=args.run_id)

    res = evaluate_release_eligibility({
        'event_name': args.event,
        'ref': args.ref,
        'deploy_input': args.deploy_input,
        'force_deploy': args.force_deploy,
        'target_sha': args.target_sha,
        'manifest_sha': raw_manifest_sha,
        'latest_main_sha': latest_main_sha,
        'gates': {
            'tests': args.tests_result,
            'cross_browser': args.cross_browser_result,
            'content_gate': args.content_gate_result,
            'build': args.build_result,
            'package_verify': args.package_verify_result,
        },
        'artifact_check_ok': art_check.get('ok') is True,
        'publishing_audit_ok': (pub_audit.get('gate') or {}).get('ok') is True and (pub_audit.get('artifactScan') or {}).get('ok') is True,
        'tar_verification_ok': tar_ver.get('ok') is True,
        'current_tree_digest': current_tree_digest,
        'latest_production_deployment': latest_deployment,
        'last_deployed_receipt': last_receipt,
    })
    res['evaluatedAt'] = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()

    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(res, f, ensure_ascii=False, indent=2)
            f.write('\n')

    if args.github_output:
        with open(args.github_output, 'a', encoding='utf-8', newline='\n') as f:
            f.write('should_deploy=%s\n' % ('true' if res['shouldDeploy'] else 'false'))
            f.write('allowed=%s\n' % ('true' if res['allowed'] else 'false'))
            f.write('decision=%s\n' % res['decision'])
            f.write('reason=%s\n' % res['reason'].replace('\n', ' '))
            f.write('tree_digest=%s\n' % res['currentTreeDigest'])

    print('RELEASE_ELIGIBILITY: decision=%s shouldDeploy=%s reason=%s' % (
        res['decision'], str(res['shouldDeploy']).lower(), res['reason']))
    return res['exitCode']


if __name__ == '__main__':
    sys.exit(main())
