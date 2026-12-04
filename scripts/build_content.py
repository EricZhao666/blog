#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""统一内容构建器（Batch 7C-2）。

一条命令把"权威源"编译成"派生数据"，并在**全量计算 + 全量校验之后**才写盘：

    权威源（A 类）
        js/data.js            文章元数据（id/title/date/tags/excerpt/series…）
        data/posts/<id>.md    正文（Markdown）
        js/user-posts.js      旧编辑器文章（元数据 + 正文内联）—— 兼容期输入，可为空
    派生产物（B 类）
        js/data.js                    规范化后的元数据（只补 readingMinutes、固定字段顺序）
        data/search-index.json        全文搜索语料（内置 + 旧编辑器文章，同一个 id 集合）
        data/posts/manifest.json      完整性锚点（哈希/字节/字符数）
        feed.xml                      RSS 2.0
        data/content-links.json       引用索引（Batch 9B-2：显式引用/同系列/反向索引/诊断，确定性）

统一文章契约（id 全局唯一，缺一即失败）
----------------------------------------
    id      必填，^[a-z0-9][a-z0-9-]*$，跨**全部来源**唯一
    title   必填，非空字符串
    date    必填，YYYY-MM-DD 且必须是真实日期
    tags    必填，非空字符串数组
    excerpt 必填，字符串（可为空串）
    content 必填，对应 data/posts/<id>.md（旧编辑器文章为内联 content），必须非空
    其余字段（series / seriesOrder / 未来新增）原样保留

失败策略（与 split_posts.py / gen_feed.py 保持一致）
--------------------------------------------------
  * 任何校验失败都在写盘前抛出，已有产物**一个字节都不会变**；
  * 非法数据返回非零退出码，绝不静默跳过、绝不静默删除历史文章；
  * 逐文件写临时文件 + os.replace —— 这是**单文件原子**，
    **不宣称**整个文件集合是一次事务：中途崩溃可能留下"部分新、部分旧"，
    这种情况由下一次 `--check` 检出并由 CI 拦下（见报告"失败原子性边界"）。

用法：
    python scripts/build_content.py --check              # 只校验（默认，不写任何文件）
    python scripts/build_content.py --dry-run            # 只报告将变更哪些文件
    python scripts/build_content.py --sync               # 重建全部派生产物
    python scripts/build_content.py --sync --root DIR    # 在临时副本上工作（测试用）
    python scripts/build_content.py --check --now 2026-11-09T00:00:00Z   # 固定 feed 时间戳
"""
import argparse
import datetime
import errno
import json
import os
import re
import sys
import tempfile
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(SCRIPT_DIR)
sys.path.insert(0, REPO_DIR)
sys.path.insert(0, SCRIPT_DIR)

import gen_feed as g          # noqa: E402  结构化 JS 字面量扫描 + RSS 渲染
import split_posts as sp      # noqa: E402  元数据/正文解析 + 序列化（Batch 6 已验证）
import content_links as cl    # noqa: E402  Batch 9B-2：引用契约 + 确定性反向索引（不执行代码）

GENERATOR = 'scripts/build_content.py'
LOCK_NAME = '.content-build.lock'
FEED_STAMP_RE = re.compile(r'<lastBuildDate>[^<]*</lastBuildDate>')
USER_POSTS_LABEL = 'js/user-posts.js'


class BuildError(Exception):
    """输入不合法 / 契约被破坏：必须中止，且不得写盘。"""


class LockBusy(Exception):
    """另一个构建进程正在同一个 root 上工作。"""


# --------------------------------------------------------------------- 路径
def paths(root):
    p = sp.paths(root)
    p['user_posts'] = os.path.join(root, 'js', 'user-posts.js')
    p['feed'] = os.path.join(root, 'feed.xml')
    p['lock'] = os.path.join(root, LOCK_NAME)
    return p


# --------------------------------------------------------------------- 读取
def _read_text(path):
    try:
        with open(path, 'rb') as f:
            raw = f.read()
    except OSError as e:
        raise BuildError('无法读取 %s：%s' % (path, e))
    try:
        return raw.decode('utf-8').lstrip('\ufeff')
    except UnicodeDecodeError as e:
        raise BuildError('不是合法 UTF-8：%s（%s）' % (path, e))



# --------------------------------------------------------------------- 装配
def _ensure_real_date(pid, date, where):
    try:
        datetime.datetime.strptime(date, '%Y-%m-%d')
    except ValueError:
        raise BuildError('%s（%s）的 date 不是真实日期：%r' % (where, pid, date))


def assemble(metas, bodies, tag_order, legacy=None):
    """把「元数据 + 正文 + 兼容期文章」装配成构建所需的统一视图。

    抽出来是为了让 scripts/import_post.py 复用**同一套**装配/派生逻辑：
    导入器不允许另写一套 data.js / 搜索语料 / feed 生成器。
    """
    legacy = legacy or []
    origin = {m['id']: 'data/posts/%s.md' % m['id'] for m in metas}
    for post in legacy:
        origin[post['id']] = USER_POSTS_LABEL

    built_in = [{
        'id': m['id'],
        'title': m['title'],
        'date': m['date'],
        'tags': list(m['tags']),
        'excerpt': m['excerpt'],
        'content': bodies[m['id']],
        'origin': origin[m['id']],
        'readingMinutes': m['readingMinutes'],
    } for m in metas]

    return {
        'metas': metas,
        'built_in': built_in,
        'legacy': legacy,
        'all': built_in + legacy,
        'bodies': bodies,
        'tag_order': tag_order,
        'origin': origin,
    }


def collect(p):
    """读取全部权威源。

    解析/校验复用 split_posts.collect（内置 + 兼容期旧编辑器文章），
    这里只补两条它不管的规则：真实日期、跨源 id 唯一性（它在 sp 里已保证，
    这里再给出统一的错误措辞）。
    """
    try:
        metas, bodies, tag_order, source_info, orphans, legacy = sp.collect(p, 'check')
    except sp.SplitError as e:
        raise BuildError(str(e))
    except Exception as e:
        raise BuildError('解析权威源失败：%s' % e)

    for meta in metas:
        _ensure_real_date(meta['id'], str(meta.get('date')), 'js/data.js')
    for post in legacy:
        _ensure_real_date(post['id'], post['date'], USER_POSTS_LABEL)

    state = assemble(metas, bodies, tag_order, legacy)
    state['source_info'] = source_info
    state['orphans'] = orphans
    return state


def resolve_source_info(p, fallback, mode='sync'):
    """manifest 里的 source 块记录来源统计；仅在非 sync 模式下兼容保留历史 extract 快照。"""
    if mode != 'sync' and os.path.exists(p['manifest']):
        try:
            disk = json.loads(_read_text(p['manifest']))
            src = disk.get('source')
            if isinstance(src, dict) and src.get('mode') == 'extract':
                return src
        except Exception:
            pass
    return fallback


# --------------------------------------------------------------------- 生成
def build_artifacts(p, state, source_info):
    """3 份产物交给 split_posts.build（与 split_posts.py 逐字节一致），feed 由这里补。"""
    artifacts, manifest = sp.build(p, state['metas'], state['bodies'],
                                   state['tag_order'], source_info, state['legacy'])

    # 我们不重写正文文件（正文是权威源，不是产物）
    for meta in state['metas']:
        artifacts.pop('data/posts/%s.md' % meta['id'], None)

    feed_posts = sorted(
        ({'id': post['id'], 'title': post['title'], 'date': post['date'],
          'excerpt': post['excerpt']} for post in state['all']),
        key=lambda x: x['date'], reverse=True)
    artifacts['feed.xml'] = g.build_feed(feed_posts, _parse_now(p)).encode('utf-8')

    # Batch 9B-2：内容引用索引（显式引用 + 同系列 + 反向索引 + 诊断）。
    # 确定性字节输出（无时间戳）；读取的都是正式权威源，临界区由调用方保证：
    # --sync 在 BuildLock 内调用本函数；--check/--dry-run 保持只读无锁契约。
    artifacts['data/content-links.json'] = cl.build_artifact(p, state)

    return artifacts, manifest


def build_artifacts_synced(p, state, fallback_source=None, mode='sync'):
    """生成全部派生产物并同步更新 manifest.source（兼容保留非 sync 模式下的历史 extract 快照）。"""
    computed_source = {
        'mode': 'sync',
        'path': 'js/data.js',
        'sha256': '',
        'bytes': 0,
        'posts': len(state['metas']),
        'contentChars': sum(len(state['bodies'][m['id']]) for m in state['metas']),
    }
    if fallback_source and fallback_source.get('sha256'):
        computed_source['sha256'] = fallback_source['sha256']
        computed_source['bytes'] = fallback_source.get('bytes', 0)
    source_info = resolve_source_info(p, computed_source, mode=mode)
    artifacts, manifest = build_artifacts(p, state, source_info)
    if source_info.get('mode') != 'extract' and 'js/data.js' in artifacts:
        data_bytes = artifacts['js/data.js']
        updated_source = {
            'mode': 'sync',
            'path': 'js/data.js',
            'sha256': sp.sha256_bytes(data_bytes),
            'bytes': len(data_bytes),
            'posts': len(state['metas']),
            'contentChars': sum(len(state['bodies'][m['id']]) for m in state['metas']),
        }
        if updated_source != source_info:
            artifacts, manifest = build_artifacts(p, state, updated_source)
    return artifacts, manifest


# 全部 B 类派生产物（相对路径，固定顺序）。这里是**唯一权威清单**：
# import_post 的备份/回滚、release_candidate 的快照/过期检测、CI 候选哈希
# 都复用它，避免各处再手写"四个文件"造成遗漏（Batch 9B-2R）。
DERIVED_ARTIFACTS = (
    'js/data.js',
    'data/search-index.json',
    'data/posts/manifest.json',
    'feed.xml',
    'data/content-links.json',
)


def _parse_now(p):
    return p.get('now')


def _build_bundle(p, args):
    """读取权威源并计算全部派生产物（不含任何写盘动作）。

    调用方负责决定临界区：--sync 必须在 BuildLock 内调用本函数，确保
    读取权威源、解析 manifest、计算产物与后续 diff 不被另一个 sync 的
    os.replace 打断；--check / --dry-run 保持原有只读、无锁契约。
    """
    state = collect(p)
    if state['orphans'] and not args.allow_orphans:
        raise BuildError('存在没有元数据引用的正文文件（不会被自动删除）：' +
                         '、'.join('data/posts/%s.md' % o for o in state['orphans']))

    artifacts, manifest = build_artifacts_synced(p, state, state['source_info'], mode=args.mode)
    ids = [post['id'] for post in state['all']]
    summary = ('文章 %d 篇（内置 %d + 旧编辑器 %d），正文 %d 字符'
               % (len(ids), len(state['built_in']), len(state['legacy']),
                  sum(len(post['content']) for post in state['all'])))
    return artifacts, manifest, ids, summary


# --------------------------------------------------------------------- 落盘
def diff_artifacts(root, artifacts):
    """返回 [(rel, old_bytes|None, new_bytes)]，顺序稳定。"""
    out = []
    for rel in sorted(artifacts):
        path = os.path.join(root, rel.replace('/', os.sep))
        old = None
        if os.path.exists(path):
            with open(path, 'rb') as f:
                old = f.read()
        new = artifacts[rel]
        same = old is not None and _same_bytes(rel, old, new)
        if not same:
            out.append((rel, old, new))
    return out


def _same_bytes(rel, old, new):
    if rel != 'feed.xml':
        return old == new
    # feed 的 lastBuildDate 允许变化（构建时间戳不是内容）
    return (FEED_STAMP_RE.sub('<lastBuildDate/>', old.decode('utf-8', 'replace')) ==
            FEED_STAMP_RE.sub('<lastBuildDate/>', new.decode('utf-8', 'replace')))


def write_artifacts(root, artifacts):
    """逐文件临时文件 + os.replace（单文件原子；不是多文件事务）。"""
    staged = []
    try:
        for rel in sorted(artifacts):
            target = os.path.join(root, rel.replace('/', os.sep))
            os.makedirs(os.path.dirname(target), exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=os.path.dirname(target), prefix='.tmp-build-', suffix='.part')
            try:
                with os.fdopen(fd, 'wb') as f:
                    f.write(artifacts[rel])
                    f.flush()
                    os.fsync(f.fileno())
            except BaseException:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
                raise
            staged.append((tmp, target))
    except BaseException:
        for tmp, _ in staged:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        raise
    try:
        for tmp, target in staged:
            os.replace(tmp, target)
        # 回读校验：写进去的必须和算出来的一致
        for rel in sorted(artifacts):
            path = os.path.join(root, rel.replace('/', os.sep))
            with open(path, 'rb') as f:
                if f.read() != artifacts[rel]:
                    raise BuildError('写入后校验失败：%s' % rel)
    except BaseException:
        # 单文件原子替换不是多文件事务：已替换的目标保持现状，未替换的
        # staged 临时文件必须清理，避免异常退出后留下 .tmp-build-*.part。
        for tmp, _ in staged:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        raise


# --------------------------------------------------------------------- 锁
class BuildLock(object):
    """同 root 上只允许一个 --sync；陈旧锁（进程已死 / 超过 10 分钟）自动清理。"""

    def __init__(self, path, timeout=0):
        self.path = path
        self.timeout = timeout
        self.fd = None

    def __enter__(self):
        deadline = time.time() + max(0, self.timeout)
        while True:
            try:
                self.fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(self.fd, ('%d\n' % os.getpid()).encode('ascii'))
                return self
            except OSError as e:
                if e.errno != errno.EEXIST:
                    raise
                if _lock_is_stale(self.path):
                    try:
                        os.unlink(self.path)
                    except OSError:
                        pass
                    continue
                if time.time() >= deadline:
                    raise LockBusy('另一个构建进程正在工作（锁文件 %s）' % self.path)
                time.sleep(0.1)

    def __exit__(self, *exc):
        if self.fd is not None:
            try:
                os.close(self.fd)
            finally:
                self.fd = None
        try:
            os.unlink(self.path)
        except OSError:
            pass
        return False


def _lock_is_stale(path, max_age=600):
    """只按年龄判定陈旧。

    刻意**不**用 os.kill(pid, 0) 做存活探测：Windows 上 os.kill 会把 0 当成
    退出码去 TerminateProcess，等于把另一个正在构建的进程杀掉。
    """
    try:
        return time.time() - os.path.getmtime(path) > max_age
    except OSError:
        return True


# --------------------------------------------------------------------- CLI
def parse_args(argv):
    ap = argparse.ArgumentParser(description='统一内容构建器：权威源 → 派生数据')
    ap.add_argument('--check', action='store_true', help='只校验（默认），不写任何文件')
    ap.add_argument('--dry-run', action='store_true', help='只报告将变更的文件，不落盘')
    ap.add_argument('--sync', action='store_true', help='重建全部派生产物')
    ap.add_argument('--root', default=REPO_DIR, help='仓库根目录（默认脚本所在仓库）')
    ap.add_argument('--now', help='固定 feed 的 lastBuildDate（ISO8601），用于可重复构建')
    ap.add_argument('--lock-timeout', type=float, default=0, help='等待构建锁的秒数（默认不等）')
    ap.add_argument('--allow-orphans', action='store_true',
                    help='允许存在没有元数据引用的正文（默认视为错误；不会删除任何文件）')
    args = ap.parse_args(argv)
    modes = [m for m, on in (('check', args.check), ('dry-run', args.dry_run), ('sync', args.sync)) if on]
    if len(modes) > 1:
        ap.error('--check / --dry-run / --sync 只能选一个')
    args.mode = modes[0] if modes else 'check'
    return args


def main(argv=None):
    args = parse_args(argv)
    root = os.path.abspath(args.root)
    p = paths(root)
    p['now'] = g.parse_now(args.now) if args.now else None

    # 只读模式保持原契约：不取构建锁，不写任何文件。
    if args.mode in ('check', 'dry-run'):
        try:
            artifacts, manifest, ids, summary = _build_bundle(p, args)
        except (BuildError, sp.SplitError, g.FeedError) as e:
            print('[FAIL] ' + str(e), file=sys.stderr)
            return 1

        changes = diff_artifacts(root, artifacts)
        if args.mode == 'check':
            if changes:
                print('校验对象: ' + summary)
                for rel, _old, _new in changes:
                    print('  [FAIL] 产物与当前输入不一致（请跑 --sync）：' + rel)
                return 1
            print('校验对象: ' + summary)
            print('OK: 元数据 / 正文 / 搜索语料 / 完整性清单 / feed 一致，且可由当前输入重新生成')
            return 0

        print('预演：%s' % summary)
        print('  待更新 %d 个文件' % len(changes))
        for rel, _old, new in changes:
            print('    %-32s %8d B' % (rel, len(new)))
        print('（--dry-run，未写入）')
        return 0

    # --sync：锁覆盖完整构建临界区（读取权威源 → 计算 → diff → 写入/回读）。
    # 锁内重新读取状态，不能复用锁外预计算结果；锁外不读取任何受保护产物。
    try:
        with BuildLock(p['lock'], args.lock_timeout):
            artifacts, manifest, ids, summary = _build_bundle(p, args)
            changes = diff_artifacts(root, artifacts)
            print('重建：%s' % summary)
            print('  待更新 %d 个文件' % len(changes))
            for rel, _old, new in changes:
                print('    %-32s %8d B' % (rel, len(new)))
            write_artifacts(root, artifacts)
    except LockBusy as e:
        print('[BUSY] ' + str(e), file=sys.stderr)
        return 3
    except (BuildError, sp.SplitError, g.FeedError) as e:
        print('[FAIL] ' + str(e), file=sys.stderr)
        return 1
    except OSError as e:
        print('[FAIL] 构建失败：%s' % e, file=sys.stderr)
        return 1

    if not changes:
        print('  产物已是最新，无写入')
    print('OK: 已写入 %d 个文件（id 集合 %d 篇，feed %d 条）'
          % (len(changes), len(manifest['posts']), len(ids)))
    # Batch M2-B 维护契约：静态文章页也是正文/元数据的派生产物。
    # 这里只提示、不自动执行（构建器保持只读职责边界；执行由维护者/CI 决定）。
    if os.path.exists(os.path.join(root, 'data', 'static-posts.json')):
        print('提示: 本条命令不生成静态文章页；如正文或元数据有变化，请运行 '
              'node gen_post_pages.js --sync 更新 posts/ 与 sitemap.xml')
    return 0


if __name__ == '__main__':
    sys.exit(main())
