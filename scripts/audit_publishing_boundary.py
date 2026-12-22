#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C：仓库本地路径 / 敏感信息只读审计与发布产物边界扫描。

特点
----
* 只读：不修改任何被扫描文件。
* 不泄露真实值：所有命中只记录规则名、文件、次数和不可逆摘要（SHA-256 前 10 位）
  与长度；报告/证据中不出现路径全文、Token、密码、Cookie 或连接串原文。
* 分类明确区分：真实凭据（BLOCKER）、历史证据中的本地路径（保留仓库但不发布）、
  测试夹具/技术示例（允许）、以及不会进入发布产物的普通排除文件。
* `--ci` 用于 content-gate：扫描整个跟踪文件集合，并实际构建/扫描发布产物；
  真实凭据或发布产物中的本地绝对路径/敏感模式都会使 CI 失败，绝不静默忽略。
"""
import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(SCRIPT_DIR)
DEFAULT_POLICY = os.path.join(SCRIPT_DIR, 'pages_publish_policy.json')
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import pages_publish_artifact as artifact  # noqa: E402

# 仅记录规则与命中计数，不输出原始敏感值。
PATTERNS = [
    ('github_token', re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b'),
     'secret', 'GitHub Token 形态'),
    ('aws_access_key', re.compile(r'\bAKIA[0-9A-Z]{16}\b'),
     'secret', 'AWS Access Key 形态'),
    ('cloud_token', re.compile(r'\b(?:xox[baprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35})\b'),
     'secret', '其他云/API Token 形态'),
    ('private_key_block', re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
     'secret', '私钥 PEM 块'),
    ('bearer_token', re.compile(r'(?i)\bBearer\s+[A-Za-z0-9._-]{16,}'),
     'secret', 'Bearer 凭据字面量'),
    ('connection_string_credentials', re.compile(r'(?i)\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|mssql|sqlserver)://[^\s:/@]+:[^\s@]+@[^\s]+'),
     'secret', '带口令的连接字符串'),
    ('cookie_value', re.compile(r'(?i)\b(?:cookie|set-cookie)\s*:\s*[A-Za-z0-9_.-]{2,}=[^;\s]{6,}'),
     'secret', 'Cookie/会话头字面量'),
    ('secret_literal_assignment', re.compile(r'''(?i)\b(?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|password|passwd)\b\s*[:=]\s*["']([^"'\s]{12,})["']'''),
     'secret', '配置/代码中的长字面量凭据赋值'),
    ('windows_user_or_project_path', re.compile(r'''(?i)(?:[A-Za-z]:[\\/](?:Users|work_funnycode|workfunny|sandbox_runtime)[\\/][^\s"'<>`|)]*|\\\\+(?:Users|work_funnycode|workfunny|sandbox_runtime)\\\\+[^\s"'<>`|)]*)'''),
     'local_path', 'Windows 用户目录/本地工程路径'),
    ('windows_temp_or_system_path', re.compile(r'''(?i)\b[A-Za-z]:[\\/](?:tmp|Program Files|Windows|ProgramData)[\\/][^\s"'<>`|)]*'''),
     'local_path', 'Windows 临时/系统路径'),
    ('posix_home_path', re.compile(r'''/(?:home|Users)/[A-Za-z0-9_.-]+(?:/[^\s"'<>`|)]*)?'''),
     'local_path', 'Linux/macOS 用户主目录路径'),
    ('private_ipv4', re.compile(r'\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b'),
     'network', 'RFC1918 内网 IPv4'),
    ('local_host', re.compile(r'\b(?:localhost|127\.0\.0\.1|[A-Za-z0-9-]+\.local)\b'),
     'network', '本机/局域网主机名'),
    ('email', re.compile(r'\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b'),
     'pii', '邮箱地址'),
]
SECRET_RULES = {name for name, _, kind, _ in PATTERNS if kind == 'secret'}
PATH_RULES = {name for name, _, kind, _ in PATTERNS if kind == 'local_path'}
PLACEHOLDER_RE = re.compile(r'(?i)(?:example|sample|fake|dummy|placeholder|changeme|your[_-]|test[\s_-]|\.\.\.|xxxx|<|\$\{|env)')
# 2026-12-22 实际 HTTP 探测：/.github/workflows/*.yml 返回 404（GitHub Pages legacy
# 构建不会公开 .github 目录），因此跟踪文件中的 .github/ 归入「已不受当前 Pages 范围覆盖」。
CURRENT_PAGES_UNSERVED_PREFIXES = ('.github/',)

CATEGORY_LABELS = {
    1: 'confirmed_sensitive_currently_public',
    2: 'potential_sensitive_manual_review',
    3: 'normal_technical_example_or_fixture',
    4: 'historical_evidence_keep_in_repo_do_not_publish',
    5: 'already_outside_current_pages_scope',
}


def _sha_prefix(value):
    return hashlib.sha256(value.encode('utf-8', 'replace')).hexdigest()[:10]


def _is_binary(raw):
    return b'\x00' in raw[:4096]


def _classify_hit(rel, rule, kind, allowed):
    """返回 (category, reason)。分类按「文件所在位置 + 规则类型」确定。"""
    in_artifact = rel in allowed
    if kind == 'secret':
        # 当前 Pages legacy 发布整个仓库根；任何真实凭据都按最高优先级人工处理。
        return 1, 'secret_pattern_in_tracked_file_currently_public'
    if rel.startswith(CURRENT_PAGES_UNSERVED_PREFIXES):
        return 5, 'confirmed_not_served_by_current_pages_http_and_excluded'
    if in_artifact:
        if kind == 'local_path':
            return 1, 'local_path_inside_proposed_public_artifact'
        if kind == 'network':
            return 3, 'network_example_inside_public_content_or_runtime'
        if kind == 'pii':
            return 2, 'email_like_text_inside_public_artifact_manual_review'
        return 2, 'manual_review_inside_public_artifact'
    if rel.startswith('docs/'):
        if kind == 'local_path':
            return 4, 'historical_report_or_evidence_local_path_allowed_in_repo_only'
        if rel.startswith(('docs/maintenance/', 'docs/batches/', 'docs/content/')):
            return 4, 'historical_report_or_evidence_allowed_in_repo_not_publish'
        return 3, 'technical_document_example'
    if rel.startswith(('tests/', 'scripts/')):
        return 3, 'test_fixture_or_tool_example'
    if kind == 'network':
        return 3, 'normal_technical_example'
    return 2, 'manual_review_outside_public_artifact'


def scan_text(rel, text, allowed):
    findings = []
    for name, rx, kind, desc in PATTERNS:
        matches = list(rx.finditer(text))
        if not matches:
            continue
        kept = []
        for m in matches:
            raw = m.group(1) if m.lastindex else m.group(0)
            if name == 'secret_literal_assignment' and PLACEHOLDER_RE.search(raw):
                continue
            kept.append(raw)
        if not kept:
            continue
        category, reason = _classify_hit(rel, name, kind, allowed)
        kept_unique = sorted(set(kept))
        findings.append({
            'rule': name,
            'kind': kind,
            'description': desc,
            'count': len(kept),
            'uniqueCount': len(kept_unique),
            'redactedDigests': [_sha_prefix(v) for v in kept_unique[:8]],
            'lengths': sorted(set(len(v) for v in kept_unique)),
            'category': category,
            'categoryLabel': CATEGORY_LABELS[category],
            'reason': reason,
            'inProposedArtifact': rel in allowed,
        })
    return findings


def scan_tracked(root, policy_path=DEFAULT_POLICY):
    root = os.path.abspath(root)
    policy, allowed, warnings, excluded_sources, generated = artifact.resolve_allowlist(root, policy_path)
    tracked = artifact.git_tracked_files(root) or []
    files = []
    summary = {
        'trackedFiles': len(tracked),
        'textFilesScanned': 0,
        'binaryFilesSkipped': 0,
        'filesWithFindings': 0,
        'occurrencesByRule': {},
        'filesByRule': {},
        'categoryFiles': {str(k): 0 for k in CATEGORY_LABELS},
        'categoryOccurrences': {str(k): 0 for k in CATEGORY_LABELS},
        'secretRuleOccurrences': 0,
        'localPathInProposedArtifactOccurrences': 0,
        'proposedArtifactFiles': len(allowed),
        'excludedTrackedFiles': sum(1 for f in tracked if f not in allowed),
        'trackedNotInPolicyWarnings': warnings,
    }
    for rel in tracked:
        full = os.path.join(root, rel.replace('/', os.sep))
        if not os.path.isfile(full):
            continue
        with open(full, 'rb') as f:
            raw = f.read()
        if _is_binary(raw):
            summary['binaryFilesSkipped'] += 1
            files.append({
                'path': rel, 'size': len(raw), 'binary': True, 'inProposedArtifact': rel in allowed,
                'rules': '', 'findingCount': 0, 'classification': 'none', 'reason':
                    'binary_asset_public' if rel in allowed else 'binary_asset_excluded_by_whitelist'
            })
            continue
        summary['textFilesScanned'] += 1
        text = raw.decode('utf-8', 'replace')
        findings = scan_text(rel, text, allowed)
        rules = sorted(set(f['rule'] for f in findings))
        cats = sorted(set(f['category'] for f in findings))
        for f in findings:
            summary['occurrencesByRule'][f['rule']] = summary['occurrencesByRule'].get(f['rule'], 0) + f['count']
            summary['filesByRule'][f['rule']] = summary['filesByRule'].get(f['rule'], 0) + 1
            summary['categoryOccurrences'][str(f['category'])] += f['count']
            if f['kind'] == 'secret':
                summary['secretRuleOccurrences'] += f['count']
            if f['inProposedArtifact'] and f['category'] == 1:
                summary['localPathInProposedArtifactOccurrences'] += 1
        if findings:
            summary['filesWithFindings'] += 1
            for c in cats:
                summary['categoryFiles'][str(c)] += 1
            cls = str(max(cats))  # 最高级别/最需要人工关注的分类优先
            reason = ';'.join(sorted(set(f['reason'] for f in findings)))
        elif rel.startswith(CURRENT_PAGES_UNSERVED_PREFIXES):
            cls = '5'
            summary['categoryFiles']['5'] += 1
            reason = 'confirmed_not_served_by_current_pages_http_and_excluded_by_new_whitelist'
        else:
            cls = 'none'
            reason = 'public_runtime_whitelisted' if rel in allowed else 'excluded_by_whitelist_default_deny'
        files.append({
            'path': rel,
            'size': len(raw),
            'binary': False,
            'inProposedArtifact': rel in allowed,
            'rules': ';'.join(rules),
            'findingCount': sum(f['count'] for f in findings),
            'classification': cls,
            'categoryLabel': CATEGORY_LABELS.get(int(cls), '') if cls != 'none' else '',
            'reason': reason,
            'findings': findings,
        })
    return {
        'policyId': policy.get('id'),
        'policySha256': artifact._sha256_file(policy_path),
        'summary': summary,
        'files': files,
        'generatedContent': generated,
        'excludedGeneratedSources': excluded_sources,
    }, allowed


def scan_artifact(artifact_dir, root, policy_path=DEFAULT_POLICY):
    artifact_dir = os.path.abspath(artifact_dir)
    root = os.path.abspath(root)
    policy, allowed, warnings, excluded_sources, generated = artifact.resolve_allowlist(root, policy_path)
    if not os.path.isdir(artifact_dir):
        raise artifact.ArtifactError('产物目录不存在: ' + artifact_dir)
    present = sorted(os.path.relpath(os.path.join(dp, fn), artifact_dir).replace(os.sep, '/')
                     for dp, _, fns in os.walk(artifact_dir) for fn in fns)
    unexpected = sorted(set(present) - set(allowed))
    missing = sorted(set(allowed) - set(present))
    blockers = []
    warnings_out = []
    tree = hashlib.sha256()
    total_bytes = 0
    for rel in present:
        full = os.path.join(artifact_dir, rel.replace('/', os.sep))
        if os.path.islink(full):
            blockers.append({'path': rel, 'rule': 'symlink_in_artifact', 'reason': '发布产物不得包含符号链接'})
            continue
        with open(full, 'rb') as f:
            raw = f.read()
        total_bytes += len(raw)
        tree.update(rel.encode('utf-8')); tree.update(b'\0')
        tree.update(hashlib.sha256(raw).hexdigest().encode('ascii')); tree.update(b'\n')
        if _is_binary(raw):
            continue
        text = raw.decode('utf-8', 'replace')
        findings = scan_text(rel, text, allowed)
        for f in findings:
            entry = {'path': rel, 'rule': f['rule'], 'kind': f['kind'], 'count': f['count'],
                     'redactedDigests': f['redactedDigests']}
            if f['kind'] in ('secret', 'local_path'):
                blockers.append(dict(entry, reason='发布产物不得包含凭据或本机绝对路径'))
            else:
                warnings_out.append(dict(entry, reason='正常技术样例/需人工确认的公开内容'))
    for rel in unexpected:
        blockers.append({'path': rel, 'rule': 'unexpected_artifact_file', 'reason': '未在发布白名单授权'})
    for rel in missing:
        blockers.append({'path': rel, 'rule': 'missing_whitelisted_file', 'reason': '白名单文件未进入产物'})
    return {
        'artifactDir': artifact_dir,
        'fileCount': len(present),
        'totalBytes': total_bytes,
        'treeDigest': tree.hexdigest(),
        'unexpectedFiles': unexpected,
        'missingFiles': missing,
        'blockers': blockers,
        'warnings': warnings_out,
        'ok': not blockers,
    }


def write_csv(path, files):
    path = os.path.abspath(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fields = ['path', 'size', 'binary', 'inProposedArtifact', 'rules', 'findingCount',
              'classification', 'categoryLabel', 'reason']
    with open(path, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for row in files:
            w.writerow({k: row.get(k, '') for k in fields})


def main(argv=None):
    ap = argparse.ArgumentParser(description='M5C 发布边界与敏感路径/凭据只读审计')
    ap.add_argument('--root', default=DEFAULT_ROOT)
    ap.add_argument('--policy', default=DEFAULT_POLICY)
    ap.add_argument('--artifact', help='扫描已构建产物目录；省略时 --ci 会临时构建一份')
    ap.add_argument('--json', help='完整脱敏审计结果输出路径')
    ap.add_argument('--csv', help='逐文件分类 CSV 输出路径')
    ap.add_argument('--ci', action='store_true', help='CI 门禁：真实凭据或产物阻断项返回 1')
    args = ap.parse_args(argv)
    try:
        scan, allowed = scan_tracked(args.root, args.policy)
        tmp_dir = None
        art_dir = args.artifact
        if not art_dir and args.ci:
            tmp_dir = tempfile.mkdtemp(prefix='m5c-audit-artifact-')
            art_dir = os.path.join(tmp_dir, 'site')
            artifact.build_artifact(args.root, art_dir, args.policy)
        art_scan = scan_artifact(art_dir, args.root, args.policy) if art_dir else None
    except artifact.ArtifactError as exc:
        print('PUBLISHING_AUDIT: FAIL ' + str(exc), file=sys.stderr)
        return 1

    try:
        result = {
            'schemaVersion': 1,
            'generator': 'scripts/audit_publishing_boundary.py',
            'redaction': '仅输出规则名、计数、SHA-256 前 10 位与长度；不输出凭据/路径原文',
            'policyId': scan['policyId'],
            'policySha256': scan['policySha256'],
            'summary': scan['summary'],
            'artifactScan': art_scan,
            'findings': [dict(f, path=f_row['path']) for f_row in scan['files'] for f in f_row.get('findings', [])],
        }
        secrets_anywhere = scan['summary']['secretRuleOccurrences'] > 0
        artifact_bad = bool(art_scan and not art_scan['ok'])
        ok = not secrets_anywhere and not artifact_bad
        result['gate'] = {
            'ok': ok,
            'secretRuleOccurrences': scan['summary']['secretRuleOccurrences'],
            'artifactBlockers': len(art_scan['blockers']) if art_scan else 0,
            'note': '真实凭据在仓库任何位置都会阻断；发布产物中的本机路径/未知文件/敏感模式也会阻断；历史证据中的路径仅记录不阻断且默认排除。',
        }
        if args.csv:
            write_csv(args.csv, scan['files'])
        if args.json:
            json_path = os.path.abspath(args.json)
            os.makedirs(os.path.dirname(json_path), exist_ok=True)
            with open(json_path, 'w', encoding='utf-8', newline='\n') as f:
                json.dump(result, f, ensure_ascii=False, indent=2, sort_keys=True)
                f.write('\n')
        s = scan['summary']
        print('PUBLISHING_AUDIT: %s tracked=%d scanned=%d withFindings=%d secrets=%d categories=%s' % (
            'PASS' if ok else 'FAIL', s['trackedFiles'], s['textFilesScanned'], s['filesWithFindings'],
            s['secretRuleOccurrences'], json.dumps(s['categoryFiles'], sort_keys=True)))
        if art_scan:
            print('ARTIFACT_SCAN: %s files=%d bytes=%d tree=%s blockers=%d warnings=%d' % (
                'PASS' if art_scan['ok'] else 'FAIL', art_scan['fileCount'], art_scan['totalBytes'],
                art_scan['treeDigest'], len(art_scan['blockers']), len(art_scan['warnings'])))
        if not ok:
            for b in (art_scan or {}).get('blockers', [])[:20]:
                print('BLOCKER %s %s %s' % (b.get('path'), b.get('rule'), b.get('reason')))
            if secrets_anywhere:
                print('BLOCKER 跟踪文件中发现真实凭据形态（详见脱敏 JSON）')
            return 1
        return 0
    finally:
        if tmp_dir:
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())