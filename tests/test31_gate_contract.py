# -*- coding: utf-8 -*-
"""Batch 7C-4B：门禁与候选状态发布契约（静态 + 本地模拟，不联网）。

覆盖：
    R1  content-gate **不再**在 workflow 层做 paths 过滤（required check 不会永久 Pending）
    R2  content-gate 内部按路径判定，无关变更时明确跳过且 job 仍成功
    R3  content-gate 只读（无 contents: write / pull-requests: write）
    R4  content-pipeline 给候选 SHA 发布 commit status（不依赖 PR 自动触发）
    R5  statuses: write 只出现在 candidate job
    R6  队列为空时 candidate / open-pr 都不会执行（零写入前提）
    R7  全仓库没有个人 PAT / 自动合并 / Pages 改写
    R8  权限矩阵保持：全局空、validate 只读、open-pr 只加 pull-requests
    R9  队列为空时 process_content_queue 返回 NO_CHANGES（真实执行，非文字断言）
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GATE = os.path.join(ROOT, '.github', 'workflows', 'content-gate.yml')
PIPE = os.path.join(ROOT, '.github', 'workflows', 'content-pipeline.yml')
PCQ = os.path.join(ROOT, 'scripts', 'process_content_queue.py')
GATE_SCOPE = os.path.join(ROOT, 'scripts', 'gate_scope.py')
BUILD = os.path.join(ROOT, 'scripts', 'build_content.py')

# 判定规则只有一份：这里直接 import 工作流调用的同一个模块，
# 不再在测试里另写一套正则（M1 的漏检就是被复制出来的规则掩盖的）。
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import gate_scope as gs  # noqa: E402

passed = [0]
failed = [0]


def check(name, cond, extra=None):
    if cond:
        passed[0] += 1
        print('PASS ' + name + ('  (' + str(extra) + ')' if extra is not None else ''))
    else:
        failed[0] += 1
        print('FAIL ' + name + ('  (' + str(extra) + ')' if extra is not None else ''))


def read(p):
    return io.open(p, encoding='utf-8').read()


gate = read(GATE)
pipe = read(PIPE)
gate_code = '\n'.join(l for l in gate.splitlines() if not l.strip().startswith('#'))
pipe_code = '\n'.join(l for l in pipe.splitlines() if not l.strip().startswith('#'))
gate_scope_src = read(GATE_SCOPE)


def relevant(*paths):
    """用工作流同一份规则判定：给定变更文件清单是否要跑重活。"""
    return gs.classify(list(paths))['relevant']


def run_scope(stdin_text, args=None):
    env = dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONUTF8='1')
    return subprocess.run([sys.executable, GATE_SCOPE] + list(args or []),
                          cwd=ROOT, capture_output=True, text=True, encoding='utf-8',
                          errors='replace', env=env, input=stdin_text)


def run_build(mode, root, extra=None):
    env = dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONUTF8='1')
    return subprocess.run([sys.executable, BUILD, mode, '--root', root] + list(extra or []),
                          cwd=ROOT, capture_output=True, text=True, encoding='utf-8',
                          errors='replace', env=env)


def job(text, name):
    idx = text.index('\n  ' + name + ':')
    names = ['validate', 'candidate', 'open-pr', 'report-failure']
    nxt = [text.index('\n  ' + j + ':') for j in names if text.find('\n  ' + j + ':') > idx]
    return text[idx:min(nxt) if nxt else len(text)]


cand = job(pipe_code, 'candidate')
opr = job(pipe_code, 'open-pr')
val = job(pipe_code, 'validate')

# R1：on.pull_request 下面不能有 paths 过滤
on_block = gate_code.split('on:')[1].split('permissions:')[0]
check('R1 content-gate 不再用 paths 过滤（required check 不会永久 Pending）',
      'paths:' not in on_block, on_block.strip().replace('\n', ' | ')[:60])
check('R1b 仍然由 pull_request 触发', 'pull_request:' in on_block)

# R2：内部判定 + 跳过分支
check('R2 内部按路径判定并显式跳过',
      'steps.scope.outputs.relevant' in gate and '无内容变更' in gate)
check('R2b 重活都有 relevant 条件',
      gate.count("if: steps.scope.outputs.relevant == 'true'") >= 4,
      gate.count("if: steps.scope.outputs.relevant == 'true'"))

# R2c-R2e：diff 计算的失败语义（7C-4B.1）+ 重命名边界（M1-R）
DIFF_LINE = [l.strip() for l in gate.splitlines() if 'git diff' in l and 'name-only' in l]
check('R2c diff 命令不再带 || true（不得把算错当成无关）',
      bool(DIFF_LINE) and all('|| true' not in l for l in DIFF_LINE), DIFF_LINE)
check('R2d diff 失败必须失败，不得当成"无关文件"跳过',
      re.search(r'if ! CHANGED=\$\(git diff [^)]*\);\s*then', gate) is not None
      and '按失败处理' in gate and 'exit 1' in gate)
check('R2k diff 关闭重命名检测（跨目录移动不被折叠成单一路径）',
      bool(DIFF_LINE) and all('--no-renames' in l for l in DIFF_LINE), DIFF_LINE)
check('R2e 采用白名单之外一律检查的保守策略（漏加路径不会静默跳过）',
      relevant('scripts/never-listed-helper.py') is True
      and '保守策略' in gate_scope_src and '未知路径' in gate_scope_src)
check('R2f 覆盖根目录生成器（gen_feed / gen_notes_pages 不被白名单排除）',
      relevant('gen_feed.py') is True and relevant('gen_notes_pages.js') is True)
check('R2g 覆盖管道自身工作流与测试（不在可忽略名单里）',
      relevant('.github/workflows/content-gate.yml') is True
      and relevant('tests/test31_gate_contract.py') is True)
check('R2j 判定规则只有一份（workflow 调用 scripts/gate_scope.py，不内联复制）',
      'scripts/gate_scope.py' in gate and 'IGNORABLE=' not in gate
      and 'grep -Ev' not in gate)

# R2h：必需检查策略 —— content-candidate 只由候选流水线产生，不能对所有 PR 设成必需
check('R2h content-candidate 只在 content-pipeline 里产生（gate 不产）',
      'content-candidate' in pipe and 'content-candidate' not in gate_code)
check('R2i 文档写明检查策略（普通 PR 用 content-gate，候选 PR 用 content-candidate）',
      'Branch Protection' in gate and 'content-candidate' in pipe)

# R3：只读
check('R3 content-gate 只读', 'contents: read' in gate_code
      and 'contents: write' not in gate_code
      and 'pull-requests: write' not in gate_code)

# R4/R5：候选状态发布
check('R4 候选 SHA 会收到正式 commit status',
      '/statuses/' in pipe and 'content-candidate' in pipe)
check('R4b 状态发布只在候选 SHA 存在时执行',
      "if: steps.push.outputs.candidate_sha != ''" in pipe)
check('R5 statuses: write 只在 candidate job',
      'statuses: write' in cand and 'statuses: write' not in val
      and 'statuses: write' not in opr)

# R6：空队列不进入写路径
check('R6 空队列时 candidate 不执行（items 为空即跳过）',
      "needs.validate.outputs.items != ''" in cand)
check('R6b open-pr 需要候选分支输出', "needs.candidate.outputs.head != ''" in opr)

# R7：无 PAT / 自动合并 / Pages 改写
for name, pat in [('个人 PAT', r'secrets\.PAT|GH_PAT|personal_access_token'),
                  ('自动合并', r'gh pr merge|--auto\b'),
                  ('改 Pages 来源', r'pages build|actions/deploy-pages|enable_pages')]:
    check('R7 无' + name, re.search(pat, pipe) is None)

# R8：权限矩阵
check('R8 全局 permissions 为空', '\npermissions: {}' in pipe)
check('R8b validate 只读', 'contents: read' in val and 'contents: write' not in val)
check('R8c open-pr 只多 pull-requests: write',
      'pull-requests: write' in opr and 'contents: write' not in opr)

# R9：空队列真实执行
tmp = tempfile.mkdtemp(prefix='b7c4b_')
for rel in ['js/data.js', 'js/user-posts.js', 'data/search-index.json',
            'data/posts/manifest.json', 'feed.xml', 'gen_feed.py',
            'scripts/build_content.py', 'scripts/split_posts.py']:
    dst = os.path.join(tmp, rel.replace('/', os.sep))
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(os.path.join(ROOT, rel.replace('/', os.sep)), dst)
for name in os.listdir(os.path.join(ROOT, 'data', 'posts')):
    if name.endswith('.md'):
        shutil.copy2(os.path.join(ROOT, 'data', 'posts', name),
                     os.path.join(tmp, 'data', 'posts', name))
os.makedirs(os.path.join(tmp, 'content', 'queue'), exist_ok=True)
env = dict(os.environ, PYTHONIOENCODING='utf-8', PYTHONUTF8='1')
r = subprocess.run([sys.executable, PCQ, '--root', tmp, '--check', '--dry-run'],
                   cwd=ROOT, capture_output=True, text=True, encoding='utf-8',
                   errors='replace', env=env)
check('R9 空队列 → NO_CHANGES（零写入，不建候选）',
      r.returncode == 0 and 'NO_CHANGES' in r.stdout and
      not os.path.exists(os.path.join(tmp, 'content', 'ledger.json')),
      (r.stderr or '').strip()[-40:])
shutil.rmtree(tmp, ignore_errors=True)

# ------------------------------------------------------------------ M1：正文 Markdown
# 生产正文是权威源：增/改/删/重命名都必须触发重活，不能被 `.*\.md$` 吃掉。
BODY_ID = 'act-cvae-action-chunking'
BODY = 'data/posts/%s.md' % BODY_ID
BODY_FILE = os.path.join(ROOT, 'data', 'posts', BODY_ID + '.md')
DOC = 'docs/maintenance/DEVELOPMENT_GUIDE.md'

check('M1-1 README-only 跳过重活', relevant('README.md') is False)
check('M1-2 docs-only 跳过重活', relevant(DOC) is False)
check('M1-3 CSS-only 跳过重活', relevant('css/app.css') is False)
check('M1-4 正文修改触发门禁', relevant(BODY) is True)
check('M1-5 正文新增触发门禁', relevant('data/posts/m1-new-article.md') is True)
check('M1-6 正文删除触发门禁（删除在 --name-only 里就是原路径）', relevant(BODY) is True)
check('M1-7 正文重命名触发门禁（旧路径 + 新路径）',
      relevant(BODY) is True and relevant('data/posts/m1-renamed-article.md') is True)
check('M1-8 正文与普通文档混合修改触发门禁',
      relevant(BODY, DOC, 'README.md') is True)
check('M1-9 未知路径触发门禁', relevant('scripts/unknown-new-script.py') is True)
check('M1-10 正文配套产物同样触发门禁（manifest / search-index）',
      relevant('data/posts/manifest.json') is True
      and relevant('data/search-index.json') is True)

outdir = tempfile.mkdtemp(prefix='m1_out_')
out_file = os.path.join(outdir, 'gh_output.txt')
r = run_scope('README.md\ncss/app.css\n', ['--github-output', out_file])
check('M1-11 文档/样式清单 → relevant=false 且写入 $GITHUB_OUTPUT',
      r.returncode == 0 and 'relevant=false' in r.stdout
      and read(out_file).strip() == 'relevant=false')
os.remove(out_file)
r = run_scope('README.md\n%s\n' % BODY, ['--github-output', out_file])
check('M1-12 正文与文档混合 → relevant=true 且写入 $GITHUB_OUTPUT',
      r.returncode == 0 and 'relevant=true' in r.stdout
      and read(out_file).strip() == 'relevant=true')
shutil.rmtree(outdir, ignore_errors=True)

r = run_scope('', ['--changed-file', os.path.join(ROOT, 'm1-no-such-list.txt')])
check('M1-13 清单不可读 → 拒绝放行（exit 2，不按无关跳过）',
      r.returncode == 2 and '按失败处理' in r.stderr, r.returncode)
r = run_scope('')
check('M1-14 空清单不被当成无关（保守检查，relevant=true）',
      r.returncode == 0 and 'relevant=true' in r.stdout)

# 真实反例：隔离副本里只改正文、不重建派生数据 → 门禁必须失败。
tmp = tempfile.mkdtemp(prefix='m1_body_')
# js/ 整目录都要：引用索引还会读 course-notes/projects/papers 等权威源。
shutil.copytree(os.path.join(ROOT, 'js'), os.path.join(tmp, 'js'))
for rel in ['data/search-index.json', 'data/posts/manifest.json',
            'feed.xml', 'data/content-links.json']:
    dst = os.path.join(tmp, rel.replace('/', os.sep))
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(os.path.join(ROOT, rel.replace('/', os.sep)), dst)
for name in os.listdir(os.path.join(ROOT, 'data', 'posts')):
    if name.endswith('.md'):
        shutil.copy2(os.path.join(ROOT, 'data', 'posts', name),
                     os.path.join(tmp, 'data', 'posts', name))

base = run_build('--check', tmp)
check('M1-15 隔离副本基线一致（未改正文时 --check 通过）',
      base.returncode == 0 and 'OK:' in base.stdout,
      (base.stdout or base.stderr).strip()[-60:])

before = io.open(BODY_FILE, 'rb').read()
tmp_body = os.path.join(tmp, 'data', 'posts', BODY_ID + '.md')
with io.open(tmp_body, 'a', encoding='utf-8', newline='') as f:
    f.write('\n\nM1 反例：只改正文，不重建派生数据。\n')

check('M1-16 反例路径本身会触发门禁', relevant(BODY) is True)
bad = run_build('--check', tmp)
check('M1-17 只改正文不重建 → 因哈希/索引不一致失败',
      bad.returncode == 1 and '产物与当前输入不一致' in bad.stdout
      and ('data/posts/manifest.json' in bad.stdout
           or 'data/search-index.json' in bad.stdout),
      (bad.stdout or '').strip().splitlines()[-1:])

sync = run_build('--sync', tmp)
check('M1-18 正确重建（--sync）成功', sync.returncode == 0, (sync.stderr or '').strip()[-60:])
good = run_build('--check', tmp)
check('M1-19 重建后恢复通过', good.returncode == 0 and 'OK:' in good.stdout)
check('M1-20 真实生产正文未被改动（反例只在临时目录）',
      io.open(BODY_FILE, 'rb').read() == before)
shutil.rmtree(tmp, ignore_errors=True)

# ------------------------------------------------------- M1-R：真实 Git 路径提取
# 跨目录移动的边界：默认重命名检测只给目标路径，正文删除会被折叠成"改文档"。
# 这里用真实临时仓库 + 从 workflow 里提取的同一条 diff 命令行来验证。
DIFF_CMD_RE = re.compile(r'git diff ((?:--[\w-]+ )*)"origin/\$BASE\.\.\.HEAD"')
_diff_match = DIFF_CMD_RE.search(gate)
DIFF_FLAGS = _diff_match.group(1).split() if _diff_match else []

check('M1R-0 从 workflow 提取到真实 diff flags（含 --no-renames）',
      '--name-only' in DIFF_FLAGS and '--no-renames' in DIFF_FLAGS, DIFF_FLAGS)


def git(repo, *args):
    cmd = ['git', '-c', 'user.name=M1R', '-c', 'user.email=m1r@example.invalid',
           '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false'] + list(args)
    return subprocess.run(cmd, cwd=repo, capture_output=True, text=True,
                          encoding='utf-8', errors='replace')


def git_write(repo, rel, text='# body\n'):
    path = os.path.join(repo, rel.replace('/', os.sep))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, 'w', encoding='utf-8', newline='') as f:
        f.write(text)


repo = tempfile.mkdtemp(prefix='m1r_git_')
try:
    git(repo, 'init', '-q')
    # 显式打开重命名检测：让"默认行为"本身也成为可重复断言，不受机器 git 配置影响。
    git(repo, 'config', 'diff.renames', 'true')
    for rel in ('data/posts/cross-out.md', 'docs/cross-in.md',
                'data/posts/rename-internal-old.md', 'docs/rename-internal-old.md'):
        git_write(repo, rel)
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'base')

    def changed(flags):
        r = git(repo, 'diff', '--name-only', *flags, 'HEAD~1...HEAD')
        return r.returncode, r.stdout.splitlines()

    def move(src, dst, msg):
        r = git(repo, 'mv', src, dst)
        check('M1R 预置：%s → %s' % (src, dst), r.returncode == 0, (r.stderr or '').strip()[:60])
        git(repo, 'commit', '-q', '-m', msg)

    move('data/posts/cross-out.md', 'docs/cross-out.md', 'move body -> docs')
    code, paths_default = changed([])
    check('M1R-1 前提：默认重命名检测只给出目标路径（原路径被折叠）',
          code == 0 and paths_default == ['docs/cross-out.md'], paths_default)
    code, paths = changed(DIFF_FLAGS)
    check('M1R-2 data/posts → docs 跨目录移动必须触发门禁',
          code == 0 and 'data/posts/cross-out.md' in paths
          and gs.classify(paths)['relevant'] is True, paths)

    move('docs/cross-in.md', 'data/posts/cross-in.md', 'move doc -> body dir')
    code, paths = changed(DIFF_FLAGS)
    check('M1R-3 docs → data/posts 跨目录移动必须触发门禁',
          code == 0 and 'data/posts/cross-in.md' in paths
          and gs.classify(paths)['relevant'] is True, paths)

    move('data/posts/rename-internal-old.md', 'data/posts/rename-internal-new.md',
         'rename inside body dir')
    code, paths = changed(DIFF_FLAGS)
    check('M1R-4 data/posts 内部重命名必须触发门禁',
          code == 0 and gs.classify(paths)['relevant'] is True, paths)

    move('docs/rename-internal-old.md', 'docs/rename-internal-new.md', 'rename inside docs')
    code, paths = changed(DIFF_FLAGS)
    check('M1R-5 docs 内部重命名允许跳过重型检查',
          code == 0 and gs.classify(paths)['relevant'] is False, paths)
finally:
    shutil.rmtree(repo, ignore_errors=True)

print('\n共 %d 项，PASS %d，FAIL %d' % (passed[0] + failed[0], passed[0], failed[0]))
sys.exit(1 if failed[0] else 0)
