#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C-P-A：受控自动生产发布资格判定与过期提交/无运行时变更保护。

核心职责：
1. 严格校验触发来源（仅允许 refs/heads/main 的 push 或显式 deploy=true 的 workflow_dispatch）；
2. 校验同一提交（SHA）下全部 5 项前置门禁（tests / cross-browser / content-gate / build / package-verify）
   均为严格 success，拒绝 failure / cancelled / skipped / timed_out / 空状态；
3. 校验同次构建产物一致性（artifact-check / publishing-audit / actual-pages-tar 均为 ok）与 SHA 一致；
4. 部署前通过 GitHub API 实时复查 refs/heads/main 最新 HEAD SHA，阻断过期提交或旧工作流重跑覆盖新版本；
5. 基于上次已验证成功生产部署的可信 treeDigest 判定无运行时变更跳过；若无法可靠获取上次摘要，则正常发布。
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


def _is_hex40(val):
    return isinstance(val, str) and bool(HEX40_RE.match(val.strip().lower()))


def _is_hex64(val):
    return isinstance(val, str) and bool(HEX64_RE.match(val.strip().lower()))


def evaluate_release_eligibility(ctx):
    """纯函数发布资格判定，供 CI 与本地 14 项故障注入矩阵共用。"""
    event_name = str(ctx.get('event_name') or '').strip()
    ref = str(ctx.get('ref') or '').strip()
    deploy_input = str(ctx.get('deploy_input') or '').strip().lower()
    force_deploy = str(ctx.get('force_deploy') or '').strip().lower() == 'true'
    target_sha = str(ctx.get('target_sha') or '').strip().lower()
    manifest_sha = str(ctx.get('manifest_sha') or '').strip().lower()
    latest_main_sha = str(ctx.get('latest_main_sha') or '').strip().lower()
    gates = ctx.get('gates') or {}
    artifact_check_ok = bool(ctx.get('artifact_check_ok'))
    publishing_audit_ok = bool(ctx.get('publishing_audit_ok'))
    tar_verification_ok = bool(ctx.get('tar_verification_ok'))
    current_tree_digest = str(ctx.get('current_tree_digest') or '').strip().lower()
    last_receipt = ctx.get('last_deployed_receipt')

    def result(allowed, should_deploy, decision, reason, exit_code=0, details=None):
        return {
            'schemaVersion': 1,
            'phase': 'M5C-P-A',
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
            'lastDeployedReceipt': last_receipt if isinstance(last_receipt, dict) else None,
            'details': details or {},
        }

    # 1) 手动非部署预演：deploy=false 时无论分支如何，仅验证不部署（仍要求上游门禁在工作流中执行）
    if event_name == 'workflow_dispatch' and deploy_input != 'true':
        failed_gates = [k for k in REQUIRED_GATES if str(gates.get(k) or '').strip() != 'success']
        if failed_gates:
            return result(False, False, 'deny_gate_not_success',
                          'manual dry-run gates not all success: ' + ', '.join(failed_gates),
                          exit_code=1, details={'failedGates': failed_gates})
        if not (artifact_check_ok and publishing_audit_ok and tar_verification_ok):
            return result(False, False, 'deny_artifact_integrity',
                          'manual dry-run artifact/audit/tar verification failed', exit_code=1)
        return result(False, False, 'skip_manual_dry_run',
                      'workflow_dispatch deploy=false: all gates passed, production deploy skipped',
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

    # 6) SHA 一致性校验
    if not _is_hex40(target_sha):
        return result(False, False, 'deny_sha_mismatch',
                      'invalid target_sha: ' + target_sha, exit_code=1)
    if manifest_sha and manifest_sha != target_sha:
        return result(False, False, 'deny_sha_mismatch',
                      'manifest source SHA %s != target SHA %s' % (manifest_sha, target_sha),
                      exit_code=1)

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

    # 8) 无运行时变化优化：仅在存在可信、已线上验收的上次生产摘要且 treeDigest 完全一致时跳过
    if not force_deploy and isinstance(last_receipt, dict):
        prev_digest = str(last_receipt.get('treeDigest') or '').strip().lower()
        prev_verified = last_receipt.get('liveVerified') is True
        if prev_verified and _is_hex64(prev_digest) and prev_digest == current_tree_digest:
            return result(True, False, 'skip_unchanged_tree_digest',
                          'treeDigest %s matches last live-verified production deployment (%s); skipping redundant deploy' % (
                              current_tree_digest[:16], str(last_receipt.get('commitSha') or '')[:12]),
                          exit_code=0)

    return result(True, True, 'deploy_approved',
                  'all gates, SHA freshness, and artifact integrity checks passed; approved for production deploy',
                  exit_code=0)


def _github_api_request(url, token, accept='application/vnd.github+json'):
    req = urllib.request.Request(url, headers={
        'Authorization': 'Bearer ' + token,
        'Accept': accept,
        'User-Agent': 'M5C-P-A-Release-Eligibility/1.0',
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
        return str((data.get('object') or {}).get('sha') or '').strip().lower()
    except Exception:
        return ''


def fetch_last_verified_receipt(repo, token, current_run_id=''):
    """查询最近一次成功的 pages-production-receipt artifact，失败时返回 None（保守不跳过）。"""
    if not repo or not token:
        return None
    url = 'https://api.github.com/repos/%s/actions/artifacts?name=pages-production-receipt&per_page=10' % repo
    try:
        data = json.loads(_github_api_request(url, token).decode('utf-8'))
        artifacts = data.get('artifacts') or []
        for art in artifacts:
            if art.get('expired'):
                continue
            wf_run = art.get('workflow_run') or {}
            if current_run_id and str(wf_run.get('id') or '') == str(current_run_id):
                continue
            if wf_run.get('head_branch') and wf_run.get('head_branch') != 'main':
                continue
            dl_url = art.get('archive_download_url')
            if not dl_url:
                continue
            raw_zip = _github_api_request(dl_url, token, accept='application/octet-stream')
            with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
                for name in zf.namelist():
                    if name.endswith('.json'):
                        receipt = json.loads(zf.read(name).decode('utf-8'))
                        if isinstance(receipt, dict) and receipt.get('liveVerified') is True and _is_hex64(receipt.get('treeDigest')):
                            receipt['_artifactId'] = art.get('id')
                            return receipt
    except Exception:
        return None
    return None


def _load_json_if_exists(path):
    if not path or not os.path.isfile(path):
        return None
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def main(argv=None):
    ap = argparse.ArgumentParser(description='M5C-P-A 受控自动生产发布资格判定')
    ap.add_argument('--event', required=True)
    ap.add_argument('--ref', required=True)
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
    manifest = _load_json_if_exists(args.manifest) or {}
    art_check = _load_json_if_exists(args.artifact_check) or {}
    pub_audit = _load_json_if_exists(args.publishing_audit) or {}
    tar_ver = _load_json_if_exists(args.tar_verification) or {}

    manifest_sha = str(manifest.get('sourceRef') or '').strip().lower()
    if manifest_sha and not _is_hex40(manifest_sha):
        manifest_sha = ''
    current_tree_digest = str((manifest.get('summary') or {}).get('treeDigest') or '').strip().lower()

    latest_main_sha = args.latest_main_sha.strip().lower()
    if not latest_main_sha and args.repo and token:
        latest_main_sha = fetch_latest_main_sha(args.repo, token)

    last_receipt = None
    if args.repo and token and args.ref == 'refs/heads/main':
        last_receipt = fetch_last_verified_receipt(args.repo, token, current_run_id=args.run_id)

    res = evaluate_release_eligibility({
        'event_name': args.event,
        'ref': args.ref,
        'deploy_input': args.deploy_input,
        'force_deploy': args.force_deploy,
        'target_sha': args.target_sha,
        'manifest_sha': manifest_sha,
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
