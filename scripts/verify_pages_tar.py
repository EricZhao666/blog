#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""M5C-R / M5C-P：按 actions/upload-pages-artifact@v5 的真实打包行为验证最终 GitHub Pages tar 与部署链路完整性。

官方 v5（actions/upload-pages-artifact@184611a949513b20f61dfa428290541c8711cfdf）
在 Linux runner 上执行的是复合 action 的 GNU tar 命令：

    tar --dereference --hard-dereference --directory "$INPUT_PATH" \
        -cvf "$RUNNER_TEMP/artifact.tar" --exclude=.git --exclude=.github \
        [include-hidden-files != 'true' ? --exclude=.[^/]* : none] .

也就是说默认 include-hidden-files=false 时 `--exclude=.[^/]*` 会排除 `.nojekyll`；
只有 package-verify / deploy 的 upload-pages-artifact@v5 步骤显式 include-hidden-files=true 才能保留。

本脚本支持三种模式：
1. 默认模式（`--root . --json ...`）：M5C-R 受控正负例 + 未知隐藏文件 + workflow 静态契约验证；
2. `--verify-dir <SITE_DIR> --manifest <MANIFEST_JSON>`：M5C-P 校验下载后的白名单站点 artifact 目录与同次构建 manifest 完全一致；
3. `--verify-tar <ARTIFACT_TAR> --manifest <MANIFEST_JSON>`：M5C-P 对官方 upload-pages-artifact@v5 实际上传的最终 Pages tar 做归档成员审计与独立解包逐文件核验。
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(SCRIPT_DIR)
DEFAULT_WORKFLOW = '.github/workflows/pages-artifact-deploy.yml'
sys.path.insert(0, SCRIPT_DIR)
import pages_publish_artifact as ppa  # noqa: E402

EXPECTED = {
    'minFileCount': 331,
    'nojekyllSize': 0,
    'nojekyllSha256': hashlib.sha256(b'').hexdigest(),
}
OFFICIAL_ACTION = {
    'repository': 'https://github.com/actions/upload-pages-artifact',
    'tag': 'v5',
    'commit': '184611a949513b20f61dfa428290541c8711cfdf',
    'linuxArchiveCommand': (
        'tar --dereference --hard-dereference --directory "$INPUT_PATH" '
        '-cvf "$RUNNER_TEMP/artifact.tar" --exclude=.git --exclude=.github '
        "[--exclude=.[^/]* when include-hidden-files != 'true'] ."
    ),
}
TAR_COMMAND_SHAPE = [
    'tar', '--dereference', '--hard-dereference', '--directory', '<SITE_DIR>',
    '-cvf', '<ARTIFACT_TAR>', '--exclude=.git', '--exclude=.github',
    '[--exclude=.[^/]* when include-hidden-files != true]', '.'
]
EXCLUDED_PATH_PROBES = [
    '.git', '.github', 'tests', 'scripts', 'docs', 'node_modules',
    'README.md', 'package.json', 'package-lock.json', '.gitignore', '.gitattributes',
    'gen_notes_pages.js', 'gen_post_pages.js', 'gen_feed.py', 'scan_codefiles.py',
    'data/static-post-pages.json', 'data/static-posts.json', 'data/posts/manifest.json',
]
UNKNOWN_HIDDEN_REL = '.m5c-unknown-hidden'
UNKNOWN_HIDDEN_CONTENT = b'M5C-R unknown hidden file must be denied by the default-deny whitelist\n'


def sha256_bytes(raw):
    return hashlib.sha256(raw).hexdigest()


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def read_text(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def run_checked(cmd, stdout=True):
    p = subprocess.run(cmd, stdout=subprocess.PIPE if stdout else subprocess.DEVNULL,
                       stderr=subprocess.PIPE, check=False)
    if p.returncode != 0:
        raise RuntimeError('command failed (%d): %s :: %s' % (
            p.returncode, ' '.join(cmd), p.stderr.decode('utf-8', 'replace')[:600]))
    return p.stdout.decode('utf-8', 'replace') if stdout else ''


def _tar_bin():
    if os.environ.get('TAR_BIN'):
        return os.environ['TAR_BIN']
    if os.name == 'nt':
        git_bin = shutil.which('git')
        if git_bin:
            cand = os.path.join(os.path.dirname(os.path.dirname(git_bin)), 'usr', 'bin', 'tar.exe')
            if os.path.isfile(cand):
                return cand
    return shutil.which('tar') or 'tar'


def _tar_path(p, tar_bin):
    if os.name == 'nt' and 'Git' in tar_bin:
        s = os.path.abspath(p).replace('\\', '/')
        if len(s) >= 2 and s[1] == ':':
            return '/' + s[0].lower() + s[2:]
        return s
    return p


def pack_like_official_action_v5(site_dir, tar_path, include_hidden_files):
    """与官方 action.yml 的 Linux tar 分支逐项同参，唯一差异是具体路径。"""
    tar_bin = _tar_bin()
    cmd = [
        tar_bin, '--dereference', '--hard-dereference',
        '--directory', _tar_path(site_dir, tar_bin), '-cvf', _tar_path(tar_path, tar_bin),
        '--exclude=.git', '--exclude=.github',
    ]
    if not include_hidden_files:
        cmd.append('--exclude=.[^/]*')
    cmd.append('.')
    run_checked(cmd)
    listing = run_checked([tar_bin, '-tf', _tar_path(tar_path, tar_bin)]).splitlines()
    entries = []
    for raw in listing:
        item = raw.strip()
        if item.startswith('./'):
            item = item[2:]
        if item in ('', '.'):
            continue
        item = item.rstrip('/')
        if item:
            entries.append(item)
    return {
        'includeHiddenFiles': include_hidden_files,
        'tarBytes': os.path.getsize(tar_path),
        'tarSha256': sha256_file(tar_path),
        'tarEntryCount': len(entries),
        'tarEntries': entries,
    }


def _is_forbidden_tar_entry(entry):
    for probe in EXCLUDED_PATH_PROBES:
        if entry == probe or entry.startswith(probe + '/'):
            return True
    return False


def measure_directory(dest_dir):
    """独立读取目录文件系统，计算文件数/逐文件哈希/总字节/treeDigest 与安全边界。"""
    files = []
    symlinks = []
    special_files = []
    directories = 0
    for dirpath, dirnames, filenames in os.walk(dest_dir, followlinks=False):
        dirnames.sort()
        filenames.sort()
        for name in dirnames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, dest_dir).replace(os.sep, '/')
            if stat.S_ISLNK(os.lstat(full).st_mode):
                symlinks.append(rel)
            else:
                directories += 1
        for name in filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, dest_dir).replace(os.sep, '/')
            st = os.lstat(full)
            if stat.S_ISLNK(st.st_mode):
                symlinks.append(rel)
                continue
            if not stat.S_ISREG(st.st_mode):
                special_files.append(rel)
                continue
            with open(full, 'rb') as f:
                raw = f.read()
            files.append({'path': rel, 'size': len(raw), 'sha256': sha256_bytes(raw)})
    files.sort(key=lambda x: x['path'])
    tree = hashlib.sha256()
    for item in files:
        tree.update(item['path'].encode('utf-8'))
        tree.update(b'\0')
        tree.update(item['sha256'].encode('ascii'))
        tree.update(b'\n')
    n_file = os.path.join(dest_dir, '.nojekyll')
    if os.path.isfile(n_file) and not os.path.islink(n_file):
        raw = open(n_file, 'rb').read()
        try:
            content_text = raw.decode('utf-8')
        except UnicodeDecodeError:
            content_text = None
        nojekyll = {
            'present': True,
            'isRegularFile': True,
            'size': len(raw),
            'sha256': sha256_bytes(raw),
            'contentBase64': base64.b64encode(raw).decode('ascii'),
            'contentText': content_text,
            'empty': len(raw) == 0,
        }
    else:
        nojekyll = {
            'present': False,
            'isRegularFile': False,
            'size': None,
            'sha256': None,
            'contentBase64': None,
            'contentText': None,
            'empty': None,
        }
    present_excluded = [rel for rel in EXCLUDED_PATH_PROBES
                        if os.path.lexists(os.path.join(dest_dir, rel))]
    hidden_files = [item['path'] for item in files
                    if any(part.startswith('.') for part in item['path'].split('/'))]
    return {
        'fileCount': len(files),
        'totalBytes': sum(item['size'] for item in files),
        'treeDigest': tree.hexdigest(),
        'files': files,
        'directories': directories,
        'symlinks': symlinks,
        'specialFiles': special_files,
        'nojekyll': nojekyll,
        'excludedPathsPresent': present_excluded,
        'hiddenFiles': hidden_files,
    }


def unpack_and_measure(tar_path, dest_dir):
    """解包到全新目录后独立读取文件系统，计算文件数/逐文件哈希/总字节/treeDigest。"""
    os.makedirs(dest_dir, exist_ok=True)
    _tb = _tar_bin()
    run_checked([_tb, '-xf', _tar_path(tar_path, _tb), '-C', _tar_path(dest_dir, _tb), '--no-same-owner'], stdout=False)
    return measure_directory(dest_dir)


def inspect_tar_members(tar_path):
    """在解包前逐条检查真实 tar 归档元数据：路径合法性、文件类型、隐藏项与禁止路径。"""
    abnormal_paths = []
    forbidden_types = []
    forbidden_entries = []
    hidden_file_entries = []
    duplicate_paths = []
    seen_files = set()
    member_count = 0
    file_member_count = 0
    dir_member_count = 0

    with tarfile.open(tar_path, 'r:*') as tf:
        for member in tf.getmembers():
            member_count += 1
            raw_name = member.name
            if '\\' in raw_name or raw_name.startswith('/') or re.match(r'^[A-Za-z]:', raw_name):
                abnormal_paths.append(raw_name)
                continue
            norm = raw_name
            while norm.startswith('./'):
                norm = norm[2:]
            norm = norm.rstrip('/')
            if norm in ('', '.'):
                if not member.isdir():
                    forbidden_types.append({'path': raw_name, 'type': 'non-dir-root'})
                else:
                    dir_member_count += 1
                continue
            parts = norm.split('/')
            if any(part in ('', '.', '..') for part in parts):
                abnormal_paths.append(raw_name)
                continue
            if member.issym() or member.islnk() or member.ischr() or member.isblk() or member.isfifo() or member.isdev():
                forbidden_types.append({'path': norm, 'type': repr(member.type), 'linkname': member.linkname})
                continue
            if member.isdir():
                dir_member_count += 1
                if _is_forbidden_tar_entry(norm):
                    forbidden_entries.append(norm)
                continue
            if not member.isreg():
                forbidden_types.append({'path': norm, 'type': repr(member.type)})
                continue
            file_member_count += 1
            if norm in seen_files:
                duplicate_paths.append(norm)
            seen_files.add(norm)
            if _is_forbidden_tar_entry(norm):
                forbidden_entries.append(norm)
            if any(part.startswith('.') for part in parts):
                hidden_file_entries.append(norm)

    return {
        'tarBytes': os.path.getsize(tar_path),
        'tarSha256': sha256_file(tar_path),
        'tarMemberCount': member_count,
        'tarFileMemberCount': file_member_count,
        'tarDirMemberCount': dir_member_count,
        'abnormalPaths': abnormal_paths,
        'forbiddenTypes': forbidden_types,
        'forbiddenEntries': sorted(set(forbidden_entries)),
        'hiddenFileEntries': sorted(set(hidden_file_entries)),
        'duplicatePaths': sorted(set(duplicate_paths)),
    }


def inspect_workflow(path):
    text = read_text(path)
    lines = text.splitlines()
    errors = []
    uses_re = re.compile(r'^\s*uses:\s*actions/upload-pages-artifact@v5\s*(?:#.*)?$')
    uses_indices = [i for i, line in enumerate(lines) if uses_re.match(line)]
    package_job_index = next((i for i, line in enumerate(lines) if re.match(r'^  package-verify:\s*$', line)), -1)
    deploy_job_index = next((i for i, line in enumerate(lines) if re.match(r'^  deploy:\s*$', line)), -1)
    step_info = {
        'found': False,
        'inDeployJob': False,
        'inPackageVerifyJob': False,
        'inPackagingChain': False,
        'jobName': '',
        'name': '',
        'uses': '',
        'path': '',
        'includeHiddenFiles': False,
        'includeHiddenFilesLine': None,
        'line': None,
    }
    if len(uses_indices) != 1:
        errors.append('expected exactly one actions/upload-pages-artifact@v5 step, found %d' % len(uses_indices))
    else:
        idx = uses_indices[0]
        start = idx
        while start >= 0 and not re.match(r'^\s*-\s+', lines[start]):
            start -= 1
        if start < 0:
            errors.append('cannot locate upload-pages-artifact step start')
        else:
            indent = len(re.match(r'^(\s*)', lines[start]).group(1))
            end = idx + 1
            while end < len(lines):
                line = lines[end]
                if line.strip() == '':
                    end += 1
                    continue
                ind = len(line) - len(line.lstrip(' '))
                if ind <= indent:
                    break
                end += 1
            block = lines[start:end]
            block_text = '\n'.join(block)
            name_m = re.match(r'^\s*-\s+name:\s*(.+?)\s*$', lines[start])
            path_m = re.search(r'^\s+path:\s*(\S+)\s*(?:#.*)?$', block_text, re.M)
            with_m = re.search(r'^\s+with:\s*$', block_text, re.M)
            include_line = None
            for offset, line in enumerate(block):
                if re.match(r'^\s*include-hidden-files:\s*true\s*(?:#.*)?$', line):
                    include_line = start + offset + 1
                    break
            in_deploy = deploy_job_index >= 0 and start > deploy_job_index
            in_pkg = (package_job_index >= 0 and start > package_job_index and
                      (deploy_job_index < 0 or start < deploy_job_index))
            job_name = 'deploy' if in_deploy else ('package-verify' if in_pkg else '')
            step_info = {
                'found': True,
                'inDeployJob': in_deploy,
                'inPackageVerifyJob': in_pkg,
                'inPackagingChain': in_deploy or in_pkg,
                'jobName': job_name,
                'name': name_m.group(1).strip() if name_m else '',
                'uses': 'actions/upload-pages-artifact@v5',
                'path': path_m.group(1) if path_m else '',
                'includeHiddenFiles': include_line is not None,
                'includeHiddenFilesLine': include_line,
                'line': start + 1,
                'hasWithBlock': bool(with_m),
            }
            if not step_info['inPackagingChain']:
                errors.append('upload-pages-artifact@v5 step is not inside package-verify or deploy job')
            if step_info['path'] != '_site':
                errors.append('upload-pages-artifact@v5 path is not _site: %r' % step_info['path'])
            if not with_m:
                errors.append('upload-pages-artifact@v5 step missing with block')
            if not step_info['includeHiddenFiles']:
                errors.append('upload-pages-artifact@v5 step missing include-hidden-files: true')

    on_block = ''
    if '\non:\n' in text:
        on_block = text.split('\non:\n', 1)[1].split('\npermissions:', 1)[0]
    has_dispatch = 'workflow_dispatch:' in on_block
    has_forbidden_triggers = bool(re.search(r'^\s+(pull_request|schedule|release):', on_block, re.M))
    push_main_only = bool(re.search(r'^\s+push:\s*\n\s+branches:\s*\n\s+-\s+main\s*(?:\n|$)', on_block, re.M))
    manual_only = has_dispatch and not re.search(r'^\s+(push|pull_request|schedule|release):', on_block, re.M)
    controlled_triggers_ok = has_dispatch and not has_forbidden_triggers and (manual_only or push_main_only)
    deploy_default_false = bool(re.search(r"^\s+default:\s*'false'\s*$", text, re.M))
    deploy_requires_true = ("github.event_name == 'workflow_dispatch'" in text and
                            "inputs.deploy == 'true'" in text)
    environment_ok = bool(re.search(r'environment:\s*\n\s*name:\s*github-pages\s*$', text, re.M))
    top_permissions_empty = bool(re.search(r'^permissions:\s*\{\}\s*$', text, re.M))
    unified_concurrency_ok = bool(re.search(
        r'^concurrency:\s*\n\s+group:\s*pages-production-deploy-\$\{\{\s*github\.ref\s*\}\}\s*\n\s+cancel-in-progress:\s*false\s*$',
        text, re.M))

    def _job_block(job_name):
        marker = '\n  %s:\n' % job_name
        if marker not in text:
            return None
        part = text.split(marker, 1)[1]
        m_next = re.search(r'\n  [A-Za-z0-9_-]+:\s*\n', part)
        if m_next:
            part = part[:m_next.start()]
        return part

    def _job_permissions(job_name):
        part = _job_block(job_name)
        if not part:
            return None
        m = re.search(r'^    permissions:\n((?:      \S+:\s*\S+\s*\n)+)', part, re.M)
        if not m:
            return None
        return dict(re.findall(r'^\s+(\S+):\s*(\S+)\s*$', m.group(1), re.M))

    build_perms = _job_permissions('build')
    pkg_perms = _job_permissions('package-verify')
    deploy_perms = _job_permissions('deploy')
    build_permissions_unchanged = build_perms == {'contents': 'read'}
    pkg_permissions_ok = (pkg_perms == {'contents': 'read'}) if package_job_index >= 0 else True
    deploy_permissions_unchanged = deploy_perms == {
        'contents': 'read', 'pages': 'write', 'id-token': 'write'}

    pkg_block = _job_block('package-verify') or ''
    deploy_block = _job_block('deploy') or ''
    elig_block = _job_block('eligibility-check') or ''
    live_block = _job_block('live-verify') or ''
    has_dir_manifest_gate = ('--verify-dir' in pkg_block and '--manifest' in pkg_block)
    has_actual_tar_gate = ('--verify-tar' in pkg_block and 'name: github-pages' in pkg_block)
    deploy_blocked_on_pkg = (package_job_index < 0) or bool(re.search(r'^\s+needs:\s*\[[^\]]*package-verify[^\]]*\]', deploy_block, re.M))
    has_eligibility_gate = ('release_eligibility.py' in elig_block and
                            'eligibility-check' in deploy_block and
                            "needs.eligibility-check.outputs.should_deploy == 'true'" in deploy_block)
    has_live_verify_gate = ('verify_live_pages.py' in live_block and
                            "needs.deploy.result == 'success'" in live_block)
    has_pre_deploy_head_check = (
        '--verify-main-head-only' in deploy_block and
        'actions/deploy-pages' in deploy_block and
        deploy_block.find('--verify-main-head-only') < deploy_block.find('actions/deploy-pages')
    )
    auto_gates_ok = (not push_main_only) or (
        'tests-gate' in deploy_block and 'cross-browser-gate' in deploy_block and
        'content-gate' in deploy_block and has_eligibility_gate and
        has_pre_deploy_head_check and
        "github.ref == 'refs/heads/main'" in deploy_block and unified_concurrency_ok
    )

    for name, ok in [
        ('workflow triggers restricted to main push and/or workflow_dispatch', controlled_triggers_ok),
        ('deploy input default is false', deploy_default_false),
        ('deploy job requires explicit workflow_dispatch deploy=true for manual runs', deploy_requires_true),
        ('github-pages environment preserved', environment_ok),
        ('top-level permissions: {} preserved', top_permissions_empty),
        ('build job permissions unchanged (contents: read)', build_permissions_unchanged),
        ('package-verify job permissions least-privilege (contents: read)', pkg_permissions_ok),
        ('deploy job permissions unchanged (contents:read, pages:write, id-token:write)', deploy_permissions_unchanged),
        ('deploy job requires package-verify gate before deploy-pages', deploy_blocked_on_pkg),
        ('controlled auto-deploy gates and unified concurrency preserved', auto_gates_ok),
    ]:
        if not ok:
            errors.append('workflow contract failed: ' + name)

    return {
        'path': DEFAULT_WORKFLOW,
        'sha256': sha256_file(path),
        'manualDispatchOnly': manual_only,
        'controlledTriggersOk': controlled_triggers_ok,
        'pushMainOnly': push_main_only,
        'deployDefaultFalse': deploy_default_false,
        'deployRequiresExplicitTrue': deploy_requires_true,
        'githubPagesEnvironmentPreserved': environment_ok,
        'topLevelPermissionsEmpty': top_permissions_empty,
        'unifiedConcurrencyOk': unified_concurrency_ok,
        'buildJobPermissions': build_perms or {},
        'packageVerifyJobPermissions': pkg_perms or {},
        'deployJobPermissions': deploy_perms or {},
        'buildJobPermissionsUnchanged': build_permissions_unchanged,
        'packageVerifyJobPermissionsOk': pkg_permissions_ok,
        'deployJobPermissionsUnchanged': deploy_permissions_unchanged,
        'hasDownloadedDirManifestGate': has_dir_manifest_gate,
        'hasActualPagesTarGate': has_actual_tar_gate,
        'deployBlockedOnPackageVerify': deploy_blocked_on_pkg,
        'hasEligibilityGate': has_eligibility_gate,
        'hasLiveVerifyGate': has_live_verify_gate,
        'autoGatesOk': auto_gates_ok,
        'uploadPagesArtifactStep': step_info,
        'ok': not errors,
        'errors': errors,
    }


def _compare_manifest(extracted, manifest):
    manifest_files = {item['path']: item for item in manifest['files']}
    extracted_files = {item['path']: item for item in extracted['files']}
    missing = sorted(set(manifest_files) - set(extracted_files))
    unexpected = sorted(set(extracted_files) - set(manifest_files))
    hash_mismatches = []
    for rel in sorted(set(manifest_files) & set(extracted_files)):
        a = manifest_files[rel]
        b = extracted_files[rel]
        if a['size'] != b['size'] or a['sha256'] != b['sha256']:
            hash_mismatches.append({'path': rel, 'manifest': {'size': a['size'], 'sha256': a['sha256']},
                                    'tar': {'size': b['size'], 'sha256': b['sha256']}})
    return {
        'pathsExactlyMatchManifest': not missing and not unexpected,
        'fileHashesExactlyMatchManifest': not missing and not unexpected and not hash_mismatches,
        'missingPaths': missing,
        'unexpectedPaths': unexpected,
        'hashMismatches': hash_mismatches[:20],
    }


def verify_unknown_hidden_file(root, manifest, temp_root):
    """在临时仓库副本新增未知隐藏文件，验证白名单构建器默认拒绝且最终 tar 也不包含。"""
    staging = os.path.join(temp_root, 'unknown-hidden-source')
    out = os.path.join(temp_root, 'unknown-hidden-site')
    tar_path = os.path.join(temp_root, 'unknown-hidden.tar')
    extract_dir = os.path.join(temp_root, 'unknown-hidden-extracted')
    for item in manifest['files']:
        rel = item['path']
        src = os.path.join(root, rel.replace('/', os.sep))
        dst = os.path.join(staging, rel.replace('/', os.sep))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
    for extra in ('data/static-post-pages.json', 'data/posts/manifest.json'):
        src = os.path.join(root, extra.replace('/', os.sep))
        dst = os.path.join(staging, extra.replace('/', os.sep))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
    unknown_path = os.path.join(staging, UNKNOWN_HIDDEN_REL)
    with open(unknown_path, 'wb') as f:
        f.write(UNKNOWN_HIDDEN_CONTENT)
    built = ppa.build_artifact(staging, out)
    built_paths = [x['path'] for x in built['files']]
    source_in_built = UNKNOWN_HIDDEN_REL in built_paths or os.path.lexists(os.path.join(out, UNKNOWN_HIDDEN_REL))
    pack = pack_like_official_action_v5(out, tar_path, include_hidden_files=True)
    extracted = unpack_and_measure(tar_path, extract_dir)
    tar_unknown = (UNKNOWN_HIDDEN_REL in [x['path'] for x in extracted['files']] or
                   os.path.lexists(os.path.join(extract_dir, UNKNOWN_HIDDEN_REL)))
    summary = built['summary']
    return {
        'unknownHiddenFile': UNKNOWN_HIDDEN_REL,
        'unknownHiddenSha256': sha256_bytes(UNKNOWN_HIDDEN_CONTENT),
        'includeHiddenFiles': True,
        'builderFileCount': summary['fileCount'],
        'builderTotalBytes': summary['totalBytes'],
        'builderTreeDigest': summary['treeDigest'],
        'builderSourceRef': built.get('sourceRef', ''),
        'builderExcludesUnknownHidden': not source_in_built,
        'tarFileCount': extracted['fileCount'],
        'tarTotalBytes': extracted['totalBytes'],
        'tarTreeDigest': extracted['treeDigest'],
        'tarExcludesUnknownHidden': not tar_unknown,
        'tarNojekyllPresent': extracted['nojekyll']['present'],
        'builderMatchesExpected': (
            summary['fileCount'] == manifest['summary']['fileCount'] and
            summary['totalBytes'] == manifest['summary']['totalBytes'] and
            summary['treeDigest'] == manifest['summary']['treeDigest']
        ),
        'tarMatchesExpected': (
            extracted['fileCount'] == manifest['summary']['fileCount'] and
            extracted['totalBytes'] == manifest['summary']['totalBytes'] and
            extracted['treeDigest'] == manifest['summary']['treeDigest']
        ),
    }


def _write_json(path, payload):
    path = os.path.abspath(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2, sort_keys=True)
        f.write('\n')


def _validate_measured_against_manifest(measured, manifest, label):
    errors = []
    summary = manifest.get('summary', {})
    cmp = _compare_manifest(measured, manifest)
    if not cmp['pathsExactlyMatchManifest']:
        errors.append('%s paths mismatch manifest: missing=%s unexpected=%s' % (
            label, cmp['missingPaths'][:5], cmp['unexpectedPaths'][:5]))
    if not cmp['fileHashesExactlyMatchManifest']:
        errors.append('%s file hashes/sizes mismatch manifest: count=%d' % (
            label, len(cmp['hashMismatches'])))
    if measured['fileCount'] != summary.get('fileCount'):
        errors.append('%s fileCount %s != manifest %s' % (
            label, measured['fileCount'], summary.get('fileCount')))
    if measured['totalBytes'] != summary.get('totalBytes'):
        errors.append('%s totalBytes %s != manifest %s' % (
            label, measured['totalBytes'], summary.get('totalBytes')))
    if measured['treeDigest'] != summary.get('treeDigest'):
        errors.append('%s treeDigest %s != manifest %s' % (
            label, measured['treeDigest'], summary.get('treeDigest')))
    nj = measured['nojekyll']
    if not (nj['present'] and nj['isRegularFile'] and nj['size'] == EXPECTED['nojekyllSize'] and
            nj['sha256'] == EXPECTED['nojekyllSha256'] and nj['empty']):
        errors.append('%s .nojekyll check failed: %r' % (label, nj))
    if measured['hiddenFiles'] != ['.nojekyll']:
        errors.append('%s unexpected hidden files: %r' % (label, measured['hiddenFiles']))
    if measured['excludedPathsPresent']:
        errors.append('%s excluded paths present: %r' % (label, measured['excludedPathsPresent']))
    if measured['symlinks']:
        errors.append('%s contains symlinks: %r' % (label, measured['symlinks'][:10]))
    if measured['specialFiles']:
        errors.append('%s contains special files: %r' % (label, measured['specialFiles'][:10]))
    return cmp, errors


def verify_directory_against_manifest(site_dir, manifest_path, json_out=None):
    """M5C-P：校验下载后的白名单站点 artifact 目录与同次构建 manifest 完全一致。"""
    site_dir = os.path.abspath(site_dir)
    manifest_path = os.path.abspath(manifest_path)
    if not os.path.isdir(site_dir):
        raise RuntimeError('site directory not found: ' + site_dir)
    manifest = json.load(open(manifest_path, encoding='utf-8'))
    measured = measure_directory(site_dir)
    cmp, errors = _validate_measured_against_manifest(measured, manifest, 'downloaded-artifact-dir')
    result = {
        'schemaVersion': 1,
        'task': 'M5C-P',
        'mode': 'verify-dir',
        'generator': 'scripts/verify_pages_tar.py',
        'generatedAt': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
        'manifestPath': os.path.basename(manifest_path),
        'manifestSha256': sha256_file(manifest_path),
        'manifest': {
            'fileCount': manifest['summary']['fileCount'],
            'totalBytes': manifest['summary']['totalBytes'],
            'treeDigest': manifest['summary']['treeDigest'],
            'policySha256': manifest.get('policySha256'),
            'sourceRef': manifest.get('sourceRef'),
        },
        'actual': {
            'fileCount': measured['fileCount'],
            'totalBytes': measured['totalBytes'],
            'treeDigest': measured['treeDigest'],
            'directories': measured['directories'],
            'nojekyll': measured['nojekyll'],
            'hiddenFiles': measured['hiddenFiles'],
            'excludedPathsPresent': measured['excludedPathsPresent'],
            'symlinks': measured['symlinks'],
            'specialFiles': measured['specialFiles'],
        },
        'comparison': cmp,
        'ok': not errors,
        'errors': errors,
    }
    if json_out:
        _write_json(json_out, result)
    return result


def verify_actual_tar_against_manifest(tar_path, manifest_path, json_out=None):
    """M5C-P：独立核验官方 upload-pages-artifact@v5 实际生成的最终 Pages tar。"""
    tar_path = os.path.abspath(tar_path)
    manifest_path = os.path.abspath(manifest_path)
    if not os.path.isfile(tar_path):
        raise RuntimeError('pages tar not found: ' + tar_path)
    manifest = json.load(open(manifest_path, encoding='utf-8'))
    tar_meta = inspect_tar_members(tar_path)
    errors = []
    if tar_meta['abnormalPaths']:
        errors.append('tar contains abnormal paths: %r' % tar_meta['abnormalPaths'][:10])
    if tar_meta['forbiddenTypes']:
        errors.append('tar contains forbidden member types (symlink/hardlink/device/fifo): %r' % tar_meta['forbiddenTypes'][:10])
    if tar_meta['forbiddenEntries']:
        errors.append('tar contains forbidden entries: %r' % tar_meta['forbiddenEntries'][:10])
    if tar_meta['duplicatePaths']:
        errors.append('tar contains duplicate file paths: %r' % tar_meta['duplicatePaths'][:10])
    if tar_meta['hiddenFileEntries'] != ['.nojekyll']:
        errors.append('tar hidden file entries are not exactly [.nojekyll]: %r' % tar_meta['hiddenFileEntries'])

    temp_root = tempfile.mkdtemp(prefix='m5c-p-actual-tar-')
    try:
        if not errors:
            extracted = unpack_and_measure(tar_path, os.path.join(temp_root, 'extracted'))
            cmp, cmp_errors = _validate_measured_against_manifest(extracted, manifest, 'actual-pages-tar')
            errors.extend(cmp_errors)
            extracted_summary = {
                'fileCount': extracted['fileCount'],
                'totalBytes': extracted['totalBytes'],
                'treeDigest': extracted['treeDigest'],
                'directories': extracted['directories'],
                'nojekyll': extracted['nojekyll'],
                'hiddenFiles': extracted['hiddenFiles'],
                'excludedPathsPresent': extracted['excludedPathsPresent'],
                'symlinks': extracted['symlinks'],
                'specialFiles': extracted['specialFiles'],
            }
        else:
            cmp = {'pathsExactlyMatchManifest': False, 'fileHashesExactlyMatchManifest': False,
                   'missingPaths': [], 'unexpectedPaths': [], 'hashMismatches': []}
            extracted_summary = None
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)

    result = {
        'schemaVersion': 1,
        'task': 'M5C-P',
        'mode': 'verify-tar',
        'generator': 'scripts/verify_pages_tar.py',
        'generatedAt': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
        'tar': tar_meta,
        'manifestPath': os.path.basename(manifest_path),
        'manifestSha256': sha256_file(manifest_path),
        'manifest': {
            'fileCount': manifest['summary']['fileCount'],
            'totalBytes': manifest['summary']['totalBytes'],
            'treeDigest': manifest['summary']['treeDigest'],
            'policySha256': manifest.get('policySha256'),
            'sourceRef': manifest.get('sourceRef'),
        },
        'extracted': extracted_summary,
        'comparison': cmp,
        'ok': not errors,
        'errors': errors,
    }
    if json_out:
        _write_json(json_out, result)
    return result


def verify_pages_tar(root, workflow_path=None, json_out=None):
    root = os.path.abspath(root)
    workflow_abs = os.path.join(root, DEFAULT_WORKFLOW) if workflow_path is None else os.path.abspath(workflow_path)
    temp_root = tempfile.mkdtemp(prefix='m5c-pages-tar-')
    errors = []
    try:
        site_dir = os.path.join(temp_root, '_site')
        manifest = ppa.build_artifact(root, site_dir)
        manifest_summary = manifest['summary']
        if manifest_summary['fileCount'] < EXPECTED['minFileCount']:
            errors.append('manifest fileCount %s < minFileCount %s' % (manifest_summary['fileCount'], EXPECTED['minFileCount']))

        # 负例：官方 action v5 默认 include-hidden-files=false
        neg_tar = os.path.join(temp_root, 'default-hidden-false.tar')
        neg_pack = pack_like_official_action_v5(site_dir, neg_tar, include_hidden_files=False)
        neg_extract = unpack_and_measure(neg_tar, os.path.join(temp_root, 'default-hidden-false-extracted'))
        neg_compare = _compare_manifest(neg_extract, manifest)
        neg_forbidden = [e for e in neg_pack['tarEntries'] if _is_forbidden_tar_entry(e)]
        negative_case = {
            'includeHiddenFiles': False,
            'optionArgument': '--exclude=.[^/]*',
            'matchesManifest': neg_compare['pathsExactlyMatchManifest'] and neg_compare['fileHashesExactlyMatchManifest'],
            'fileCount': neg_extract['fileCount'],
            'totalBytes': neg_extract['totalBytes'],
            'treeDigest': neg_extract['treeDigest'],
            'nojekyll': neg_extract['nojekyll'],
            'missingPaths': neg_compare['missingPaths'],
            'unexpectedPaths': neg_compare['unexpectedPaths'],
            'hashMismatches': neg_compare['hashMismatches'],
            'hiddenFiles': neg_extract['hiddenFiles'],
            'tarBytes': neg_pack['tarBytes'],
            'tarSha256': neg_pack['tarSha256'],
            'tarEntryCount': neg_pack['tarEntryCount'],
            'forbiddenTarEntries': neg_forbidden,
            'reproducesHiddenFileOmission': (
                neg_extract['fileCount'] == manifest_summary['fileCount'] - 1 and
                neg_compare['missingPaths'] == ['.nojekyll'] and
                not neg_extract['nojekyll']['present'] and
                neg_extract['treeDigest'] != manifest_summary['treeDigest'] and
                not neg_compare['pathsExactlyMatchManifest']
            ),
        }
        if not negative_case['reproducesHiddenFileOmission']:
            errors.append('negative default case did not reproduce the expected .nojekyll omission')

        # 正例：显式 include-hidden-files=true
        pos_tar = os.path.join(temp_root, 'hidden-true.tar')
        pos_pack = pack_like_official_action_v5(site_dir, pos_tar, include_hidden_files=True)
        pos_extract = unpack_and_measure(pos_tar, os.path.join(temp_root, 'hidden-true-extracted'))
        pos_compare = _compare_manifest(pos_extract, manifest)
        pos_forbidden = [e for e in pos_pack['tarEntries'] if _is_forbidden_tar_entry(e)]
        pos_hidden_tar_entries = [e for e in pos_pack['tarEntries']
                                  if any(part.startswith('.') for part in e.split('/'))]
        positive_case = {
            'includeHiddenFiles': True,
            'optionArgument': None,
            'fileCount': pos_extract['fileCount'],
            'totalBytes': pos_extract['totalBytes'],
            'treeDigest': pos_extract['treeDigest'],
            'files': pos_extract['files'],
            'nojekyll': pos_extract['nojekyll'],
            'hiddenFiles': pos_extract['hiddenFiles'],
            'hiddenTarEntries': pos_hidden_tar_entries,
            'excludedPathsPresent': pos_extract['excludedPathsPresent'],
            'forbiddenTarEntries': pos_forbidden,
            'symlinks': pos_extract['symlinks'],
            'specialFiles': pos_extract['specialFiles'],
            'tarBytes': pos_pack['tarBytes'],
            'tarSha256': pos_pack['tarSha256'],
            'tarEntryCount': pos_pack['tarEntryCount'],
            'pathsExactlyMatchManifest': pos_compare['pathsExactlyMatchManifest'],
            'fileHashesExactlyMatchManifest': pos_compare['fileHashesExactlyMatchManifest'],
            'matchesManifest': (pos_compare['pathsExactlyMatchManifest'] and
                                pos_compare['fileHashesExactlyMatchManifest']),
            'missingPaths': pos_compare['missingPaths'],
            'unexpectedPaths': pos_compare['unexpectedPaths'],
            'hashMismatches': pos_compare['hashMismatches'],
            'expectedExactMatch': (
                pos_extract['fileCount'] == manifest_summary['fileCount'] and
                pos_extract['totalBytes'] == manifest_summary['totalBytes'] and
                pos_extract['treeDigest'] == manifest_summary['treeDigest'] and
                pos_extract['nojekyll']['present'] and
                pos_extract['nojekyll']['isRegularFile'] and
                pos_extract['nojekyll']['size'] == EXPECTED['nojekyllSize'] and
                pos_extract['nojekyll']['sha256'] == EXPECTED['nojekyllSha256'] and
                pos_extract['nojekyll']['empty'] and
                pos_extract['nojekyll']['contentBase64'] == '' and
                pos_extract['nojekyll']['contentText'] == ''
            ),
        }
        if not positive_case['matchesManifest']:
            errors.append('positive tar extraction does not exactly match manifest: %s' % json.dumps({
                'missing': positive_case['missingPaths'][:5],
                'unexpected': positive_case['unexpectedPaths'][:5],
                'hashMismatches': positive_case['hashMismatches'][:3],
            }))
        if not positive_case['expectedExactMatch']:
            errors.append('positive tar extraction does not match expected count/bytes/treeDigest/.nojekyll')
        if positive_case['forbiddenTarEntries']:
            errors.append('positive tar contains forbidden entries: %s' % positive_case['forbiddenTarEntries'][:5])
        if positive_case['excludedPathsPresent']:
            errors.append('positive tar contains excluded paths: %s' % positive_case['excludedPathsPresent'][:5])
        if positive_case['hiddenFiles'] != ['.nojekyll'] or pos_hidden_tar_entries != ['.nojekyll']:
            errors.append('positive tar hidden files are not exactly [.nojekyll]: files=%r tar=%r' % (
                positive_case['hiddenFiles'], pos_hidden_tar_entries))
        if positive_case['symlinks'] or positive_case['specialFiles']:
            errors.append('positive tar contains symlinks/special files')

        workflow = inspect_workflow(workflow_abs)
        if not workflow['ok']:
            errors.extend(workflow['errors'])

        unknown_case = verify_unknown_hidden_file(root, manifest, temp_root)
        if not unknown_case['builderExcludesUnknownHidden']:
            errors.append('unknown hidden file bypassed whitelist builder')
        if not unknown_case['builderMatchesExpected'] or not unknown_case['tarMatchesExpected']:
            errors.append('unknown hidden file changed artifact count/bytes/treeDigest')
        if not unknown_case['tarExcludesUnknownHidden']:
            errors.append('unknown hidden file appeared in final Pages tar with include-hidden-files=true')
        if not unknown_case['tarNojekyllPresent']:
            errors.append('unknown hidden case lost .nojekyll')

        result = {
            'schemaVersion': 1,
            'task': 'M5C-R',
            'generator': 'scripts/verify_pages_tar.py',
            'generatedAt': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
            'commit': manifest.get('sourceRef', ''),
            'officialAction': OFFICIAL_ACTION,
            'method': (
                '独立执行 actions/upload-pages-artifact@v5 Linux 复合 action 的 GNU tar 命令；'
                '分别以 include-hidden-files=false 与 true 生成真实 Pages tar，'
                '解包到全新目录后独立遍历文件系统计算逐文件 SHA-256、总字节与 treeDigest，'
                '不依赖 _site 目录清单或仅检查 YAML 文本。'
            ),
            'tarCommandShape': TAR_COMMAND_SHAPE,
            'manifest': {
                'fileCount': manifest_summary['fileCount'],
                'totalBytes': manifest_summary['totalBytes'],
                'treeDigest': manifest_summary['treeDigest'],
                'policySha256': manifest.get('policySha256'),
            },
            'expected': {
                **EXPECTED,
                'fileCount': manifest_summary['fileCount'],
                'totalBytes': manifest_summary['totalBytes'],
                'treeDigest': manifest_summary['treeDigest'],
            },
            'workflow': workflow,
            'negativeCase': negative_case,
            'positiveCase': positive_case,
            'unknownHiddenFileCase': unknown_case,
            'ok': not errors,
            'errors': errors,
        }
        if json_out:
            _write_json(json_out, result)
        return result
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description='M5C-R / M5C-P 最终 GitHub Pages tar 与部署链路完整性验证')
    ap.add_argument('--root', default=DEFAULT_ROOT, help='仓库根目录')
    ap.add_argument('--workflow', default=None, help='部署 workflow 路径（默认 <root>/.github/workflows/pages-artifact-deploy.yml）')
    ap.add_argument('--verify-dir', default=None, help='M5C-P：校验已下载的白名单站点目录（需配合 --manifest）')
    ap.add_argument('--verify-tar', default=None, help='M5C-P：独立校验官方 Action 实际生成的 Pages tar（需配合 --manifest）')
    ap.add_argument('--manifest', default=None, help='同次构建生成的 artifact-manifest.json 路径')
    ap.add_argument('--json', help='验证结果 JSON 输出路径')
    args = ap.parse_args(argv)

    if args.verify_dir or args.verify_tar:
        if args.verify_dir and args.verify_tar:
            print('PAGES_VERIFICATION: FAIL cannot specify both --verify-dir and --verify-tar', file=sys.stderr)
            return 1
        if not args.manifest:
            print('PAGES_VERIFICATION: FAIL --manifest is required with --verify-dir/--verify-tar', file=sys.stderr)
            return 1
        try:
            if args.verify_dir:
                res = verify_directory_against_manifest(args.verify_dir, args.manifest, json_out=args.json)
                a = res['actual']
                print('PAGES_DIR_VERIFICATION: %s files=%d bytes=%d tree=%s nojekyll=%s' % (
                    'PASS' if res['ok'] else 'FAIL', a['fileCount'], a['totalBytes'], a['treeDigest'],
                    str(a['nojekyll']['present']).lower()))
            else:
                res = verify_actual_tar_against_manifest(args.verify_tar, args.manifest, json_out=args.json)
                ex = res['extracted'] or {}
                print('ACTUAL_PAGES_TAR_VERIFICATION: %s tarBytes=%d files=%s bytes=%s tree=%s' % (
                    'PASS' if res['ok'] else 'FAIL', res['tar']['tarBytes'],
                    ex.get('fileCount', 'n/a'), ex.get('totalBytes', 'n/a'), ex.get('treeDigest', 'n/a')))
        except Exception as exc:
            print('PAGES_VERIFICATION: FAIL ' + str(exc), file=sys.stderr)
            return 1
        if res['errors']:
            for err in res['errors']:
                print('ERROR ' + err, file=sys.stderr)
        return 0 if res['ok'] else 1

    try:
        result = verify_pages_tar(args.root, args.workflow, json_out=args.json)
    except Exception as exc:
        print('PAGES_TAR_VERIFICATION: FAIL ' + str(exc), file=sys.stderr)
        return 1
    p = result['positiveCase']
    neg = result['negativeCase']
    print('PAGES_TAR_VERIFICATION: %s files=%d bytes=%d tree=%s defaultFiles=%d defaultMissing=%s unknownHiddenExcluded=%s' % (
        'PASS' if result['ok'] else 'FAIL', p['fileCount'], p['totalBytes'], p['treeDigest'],
        neg['fileCount'], ','.join(neg['missingPaths']) or 'none',
        str(result['unknownHiddenFileCase']['tarExcludesUnknownHidden']).lower()))
    if result['errors']:
        for err in result['errors']:
            print('ERROR ' + err, file=sys.stderr)
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
