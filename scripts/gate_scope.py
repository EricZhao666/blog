#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""content-gate 路径判定（Batch M1：正文 Markdown 漏检修复）。

背景（M1 复现的缺陷）
--------------------
旧规则把 `.*\\.md$` 放在通用忽略名单里，导致生产文章正文
`data/posts/<id>.md` 也被归类为"可忽略文档"：只改正文、不重建派生数据的
PR 会整体跳过 content-gate 的重活，哈希/索引/清单不一致也能合入。

判定顺序（内容优先，顺序本身是契约）
------------------------------------
    1. CONTENT_PATTERNS 命中 → **内容相关**，必须执行重活，
       不受 IGNORABLE_PATTERNS 中通用 Markdown 规则影响；
    2. IGNORABLE_PATTERNS 命中 → 明确可跳过（文档/样式/无关前端资源）；
    3. 其余（含未知路径）→ 内容相关。白名单之外一律检查：
       漏加路径只会多跑检查，不会静默跳过。

规则只有这一份：workflow 只负责算 diff 并把清单喂进来，
tests/test31_gate_contract.py 直接 import 本模块做行为断言，
避免测试另抄一套规则后与线上判定漂移。

退出码：
    0  完成判定（结论写入 --github-output 与 stdout）
    2  拿不到变更清单（文件缺失/不可读）——不允许按"无关"静默放行；空清单按保守策略检查

用法：
    python scripts/gate_scope.py --changed-file changed.txt --github-output "$GITHUB_OUTPUT"
    git diff --name-only origin/main...HEAD | python scripts/gate_scope.py
"""
import argparse
import os
import re
import sys

# 生产文章正文（权威源）。正文改动必然要求重建搜索语料/完整性清单/feed。
CONTENT_PATTERNS = (
    r'^data/posts/',
)

# 已知可以跳过重活的路径（文档 / 样式 / 与派生数据无关的前端资源）。
IGNORABLE_PATTERNS = (
    r'^docs/',
    r'.*\.md$',
    r'^css/',
    r'^vendor/',
    r'^js/(app|projects|courses|course-notes|note-slugs)\.js',
    r'^index\.html',
    r'^sw\.js',
    r'^manifest\.json',
    r'^sitemap\.xml',
    r'^notes/',
    r'^tests/browser/',
    r'^README',
)

CONTENT_RE = tuple(re.compile(p) for p in CONTENT_PATTERNS)
IGNORABLE_RE = tuple(re.compile(p) for p in IGNORABLE_PATTERNS)

MSG_EMPTY = '变更清单为空：按保守策略执行检查（不视为无关文件）'


def normalize(path):
    """统一分隔符并去掉首尾空白：git 输出是 `/`，Windows 传入可能是 `\\`。"""
    return str(path).strip().replace('\\', '/')


def is_content_path(path):
    """正文/内容源路径：优先级高于忽略名单。"""
    p = normalize(path)
    return bool(p) and any(r.search(p) for r in CONTENT_RE)


def is_ignorable_path(path):
    """明确可跳过的路径；内容路径不参与该判定（调用方保证顺序）。"""
    p = normalize(path)
    return bool(p) and not is_content_path(p) and any(r.search(p) for r in IGNORABLE_RE)


def classify(paths):
    """返回判定结果字典。

    relevant 为 True 的条件（任一）：命中内容路径、存在未知路径、清单为空。
    清单为空按保守策略检查：空结果是"没有可比对的变更"或"上游给错了"，
    两种情况都不该被当成"确认无关"而跳过。
    """
    content, ignored, unknown = [], [], []
    for raw in paths:
        p = normalize(raw)
        if not p:
            continue
        if is_content_path(p):
            content.append(p)
        elif is_ignorable_path(p):
            ignored.append(p)
        else:
            unknown.append(p)
    empty = not (content or ignored or unknown)
    return {
        'relevant': bool(content or unknown) or empty,
        'content': content,
        'ignored': ignored,
        'unknown': unknown,
        'empty': empty,
    }


def format_report(result):
    lines = ['变更文件 %d 个' % (len(result['content']) + len(result['ignored'])
                                + len(result['unknown']))]
    if result['content']:
        lines.append('内容路径（正文/内容源，必须执行重活）：')
        lines.extend('  ' + p for p in result['content'])
    if result['unknown']:
        lines.append('未知路径（按保守策略检查）：')
        lines.extend('  ' + p for p in result['unknown'])
    if result['ignored']:
        lines.append('明确可忽略：')
        lines.extend('  ' + p for p in result['ignored'])
    if result['empty']:
        lines.append(MSG_EMPTY)
    return '\n'.join(lines)


def read_changed(path):
    if path in (None, '', '-'):
        return sys.stdin.read().splitlines()
    with open(path, encoding='utf-8') as f:
        return f.read().splitlines()


def write_github_output(path, relevant):
    if not path:
        return
    # GitHub 的 output 文件是追加语义；这里只写一行 relevant。
    with open(path, 'a', encoding='utf-8') as f:
        f.write('relevant=%s\n' % ('true' if relevant else 'false'))


def main(argv=None):
    ap = argparse.ArgumentParser(description='content-gate 路径判定（唯一权威规则）')
    ap.add_argument('--changed-file', default='-',
                    help='变更文件清单（每行一个路径）；默认从 stdin 读取')
    ap.add_argument('--github-output', help='写入 $GITHUB_OUTPUT（relevant=true/false）')
    args = ap.parse_args(argv)

    try:
        lines = read_changed(args.changed_file)
    except OSError as e:
        print('[FAIL] 无法读取变更清单（%s）：按失败处理，不跳过任何检查' % e,
              file=sys.stderr)
        return 2

    result = classify(lines)
    print(format_report(result))
    if result['relevant']:
        print('结论: relevant=true（执行内容一致性/结构哈希/RSS/隔离重建）')
    else:
        print('结论: relevant=false（仅文档/样式/无关前端资源，跳过重活，job 仍成功）')
    write_github_output(args.github_output, result['relevant'])
    return 0


if __name__ == '__main__':
    sys.exit(main())
