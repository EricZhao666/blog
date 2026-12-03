# Batch M1：内容门禁对生产文章正文的漏检修复

分支：`fix/content-gate-markdown-source`
基线：`6ac517e`（PR #51 合并后的正式 main）
范围：只修 content-gate 的路径判定，不动内容、不做 SEO、不新增文章/论文、不改 SW 版本、不改 Pages 配置。

结果：**PASS 97 / FAIL 0 / SKIP 0 / BLOCKED 0**（97 套正式回归），`test31` **56/56**。

补充：§6 记录 M1-R 追加的跨目录重命名边界修复（`--no-renames`），同一 PR 内交付。

---

## 1. 缺陷

`content-gate.yml` 的「判定是否涉及内容/构建路径」一步把通用 Markdown 规则
`.*\.md$` 放进了忽略名单：

```text
IGNORABLE='^(docs/|.*\.md$|css/|vendor/|...|tests/browser/|README)'
OTHER=$(echo "$CHANGED" | grep -Ev "$IGNORABLE" || true)
```

生产正文 `data/posts/<id>.md` 同样以 `.md` 结尾，于是整条链路的"内容"被当成
"可忽略文档"：只改正文、不重建 `data/search-index.json` / `data/posts/manifest.json`
的 PR 会让四步重活（`build_content --check`、`split_posts --check`、
`gen_feed --check`、`release_candidate`）全部跳过，job 依然显示成功。

### 1.1 整改前反例（用整改前的真实规则直接跑）

规则取自整改前的 workflow，逐行对变更清单做 `grep -Ev` 等价判定：

| 变更清单 | 整改前 `relevant` | 后果 |
|---|---|---|
| `data/posts/robot-learning-policy-basics.md` | **false** | 正文改动整体跳过重活 |
| `data/posts/new-post.md` | **false** | 新增正文跳过重活 |
| `data/posts/act-cvae-action-chunking.md` + `docs/x.md` | **false** | 混合修改被文档"带走" |
| `README.md` / `docs/maintenance/X.md` / `css/app.css` | false | 预期行为 |
| `js/data.js` / `tests/test31_gate_contract.py` | true | 预期行为 |

即：缺陷不是"判定太严"，而是**内容源被判成了文档**，且失败方向是静默放行。

---

## 2. 修复

### 2.1 单一权威规则

新增 `scripts/gate_scope.py`，把判定从 YAML 里的 shell 正则搬到可 import 的模块，
workflow 只负责算 diff 与喂清单：

```text
1. CONTENT_PATTERNS 命中（^data/posts/）→ 内容相关，必须跑重活
2. IGNORABLE_PATTERNS 命中           → 明确可跳过
3. 其余（含未知路径）                → 内容相关（白名单之外一律检查）
```

顺序本身就是契约：正文路径**优先**于 `.*\.md$`，通用 Markdown 规则不再有机会
吞掉内容源。`data/posts/manifest.json`、`data/search-index.json` 等派生锚点同样
落在内容分支（保守方向）。

### 2.2 workflow 变更（只改判定调用）

```diff
-          IGNORABLE='^(docs/|.*\.md$|css/|...)'
-          OTHER=$(echo "$CHANGED" | grep -Ev "$IGNORABLE" || true)
-          if [ -n "$OTHER" ]; then ... relevant=true ... else ... relevant=false
+          printf '%s\n' "$CHANGED" | python scripts/gate_scope.py \
+            --github-output "$GITHUB_OUTPUT"
```

### 2.3 既有契约逐条保留

| 契约 | 保留方式 |
|---|---|
| 不在 workflow 触发层加 `paths` 过滤 | `on.pull_request` 未改；`test31` R1/R1b |
| 无关文档可显式跳过 | `docs/`、`README`、`css/` 等仍在忽略名单；M1-1～M1-3 |
| 未知路径默认检查 | 规则第 3 条；R2e、M1-9 |
| 无法计算 diff 必须失败 | `if ! CHANGED=$(git diff ...)` + `exit 1` 原样保留；清单不可读 → `gate_scope` exit 2；R2c/R2d、M1-13 |
| 只读权限 | `permissions: {}` + job `contents: read` 未改；R3 |
| 不启用自动发布流水线 | `content-pipeline.yml` 未改；R4～R8 |

---

## 3. 测试

### 3.1 `tests/test31_gate_contract.py`（56 项，全部通过；M1 20 项 + M1-R 11 项）

测试直接 `import gate_scope`，与工作流共用同一份判定，不再复制规则（R2j 会检查
workflow 里没有内联 `IGNORABLE=` / `grep -Ev`）。

| 用例 | 场景 | 期望 |
|---|---|---|
| M1-1 | README-only | 跳过重活（false） |
| M1-2 | docs-only | 跳过重活（false） |
| M1-3 | CSS-only | 跳过重活（false） |
| M1-4 | 正文修改 | 触发（true） |
| M1-5 | 正文新增 | 触发（true） |
| M1-6 | 正文删除（`--name-only` 中即原路径） | 触发（true） |
| M1-7 | 正文重命名（旧 + 新路径） | 触发（true） |
| M1-8 | 正文 + 普通文档混合 | 触发（true） |
| M1-9 | 未知路径 | 触发（true） |
| M1-10 | `data/posts/manifest.json`、`data/search-index.json` | 触发（true） |
| M1-11 | 文档/样式清单 → CLI + `$GITHUB_OUTPUT` | `relevant=false` |
| M1-12 | 正文与文档混合 → CLI + `$GITHUB_OUTPUT` | `relevant=true` |
| M1-13 | 清单不可读 | exit 2（拒绝放行） |
| M1-14 | 空清单 | `relevant=true`（不当作"确认无关"） |
| M1-15 | 隔离副本基线 | `--check` 通过 |
| M1-16 | 反例路径本身 | 触发门禁 |
| M1-17 | 只改正文不重建 | `--check` 失败（清单/索引不一致） |
| M1-18 | 正确重建 | `--sync` exit 0 |
| M1-19 | 重建后 | `--check` 通过 |
| M1-20 | 真实生产正文 | 字节未被改动 |

### 3.2 真实反例（隔离临时目录，未触碰生产文章）

把 `js/` 与 `data/posts/*.md`、`manifest.json`、`search-index.json`、`feed.xml`、
`content-links.json` 复制到临时目录，基线 `--check` 通过后**只**在副本正文追加一行：

```text
exit: 1
校验对象: 文章 54 篇（内置 54 + 旧编辑器 0），正文 240752 字符
  [FAIL] 产物与当前输入不一致（请跑 --sync）：data/posts/manifest.json
  [FAIL] 产物与当前输入不一致（请跑 --sync）：data/search-index.json
```

随后 `--sync` 重建 → `--check` 恢复 `OK`。这正是整改前会被静默放行的场景，
现在由内容一致性门禁真实拦下（哈希/索引不一致，而非文字断言）。

### 3.3 定向与全量

| 执行 | 结果 |
|---|---|
| `--only test19 test23 test25 test29 test30 test31 content-check feed-check split-check` | PASS 9 / FAIL 0 |
| `python scripts/run_tests.py`（full） | **PASS 97 / FAIL 0 / SKIP 0 / BLOCKED 0**，1022.8s |
| `robot-learning-content`（97/97） | PASS 65/65 |

---

## 4. 不变项核对

| 项 | 结果 |
|---|---|
| 文章 | 54 篇（`manifest.posts` 与临时校验输出一致） |
| 论文 | 122 条（`js/papers.js` 的 `PAPERS`） |
| 图谱节点 | 321（`data/content-links.json` 的 `nodes`） |
| 稳定 ID | 未改动任何 `data/posts/*.md` 与 `js/data.js`，`content-check` 通过 |
| SW 版本 | 未递增：本次无生产静态资产变化（仍为 `2026-12-03-2`） |
| 派生产物 | `content-check` / `feed-check` / `split-check` 全通过，无产物差异 |

本轮 `git diff` 只涉及：`scripts/gate_scope.py`（新增）、`content-gate.yml`、
`tests/test31_gate_contract.py`、本报告。

---

## 5. 风险与边界

1. **重命名必须靠 `--no-renames` 展平**（M1-R）：默认重命名检测只输出目标路径，
   `data/posts/x.md` → `docs/x.md` 会被折叠成"改一份文档"，删除侧被静默忽略。
   门禁因此在 diff 命令上关闭重命名检测，移动表示为「原路径删除 + 新路径新增」，
   删除侧命中内容路径即触发重活；仍然不需要 `--name-status`。
2. **`.*\.md$` 仍然保留**：它继续服务 `docs/`、`notes/` 等文档；安全性来自"内容优先"
   的顺序，而不是删掉这条规则，避免扩大跳过面。
3. **新增内容目录需登记**：若将来出现 `data/posts/` 之外的正文源，必须加入
   `CONTENT_PATTERNS`；在登记之前它也会因为"未知路径一律检查"而触发重活，
   漏检风险是"多跑"而非"跳过"。
4. **空清单按保守策略检查**：正常 PR 不会产生空 diff；若上游给出空清单，
   门禁会执行重活而不是跳过，代价是几十秒 CI 时间。
5. **`release_candidate` 仍是四步重活之一**：它验证"这棵树自洽"，不声称多文件事务；
   本轮未改动其语义。
6. **不改 Pages/不自动合并**：本分支只提交代码与文档，PR 由人工合并。

---

## 6. M1-R 补充修复：跨目录重命名的门禁边界

### 6.1 缺陷

`git diff --name-only` 默认开启重命名检测。把 `data/posts/test.md` 移到 `docs/test.md`
时只输出目标路径，判定模块只看到 `docs/test.md`，于是 `relevant=false`，正文删除被静默忽略。

用真实临时仓库复现（`diff.renames=true`，与默认一致）：

```text
flags=(default)        paths=['docs/moved-body.md']                              relevant=False
flags=--no-renames     paths=['data/posts/test.md', 'docs/moved-body.md']        relevant=True
```

### 6.2 修复

`.github/workflows/content-gate.yml` 的 diff 命令加 `--no-renames`：

```diff
-          if ! CHANGED=$(git diff --name-only "origin/$BASE...HEAD"); then
+          if ! CHANGED=$(git diff --name-only --no-renames "origin/$BASE...HEAD"); then
```

- `git mv` 的移动被表示为「原路径删除 + 新路径新增」，删除侧命中 `^data/posts/`；
- 失败语义不变：仍然 `if ! CHANGED=...; then exit 1`，仍无 `|| true`；
- `gate_scope.py` 规则与所有失败安全契约未改动。

### 6.3 测试（`test31` 56/56）

从 workflow 里提取**真实命令行**（`--name-only --no-renames`）在真实临时 Git 仓库上执行，
把输出直接喂给 `gate_scope.classify`，不是手写路径列表：

| 用例 | 场景 | 期望 |
|---|---|---|
| M1R-0 | 从 workflow 提取 diff flags | 含 `--name-only`、`--no-renames` |
| M1R-1 | 前提：默认检测折叠原路径 | 只有 `docs/cross-out.md` |
| M1R-2 | `data/posts` → `docs` 跨目录移动 | 触发（看到原路径） |
| M1R-3 | `docs` → `data/posts` 跨目录移动 | 触发 |
| M1R-4 | `data/posts` 内部重命名 | 触发 |
| M1R-5 | `docs` 内部重命名 | 允许跳过（false） |

契约断言同步更新（未削弱）：

| 断言 | 变化 |
|---|---|
| R2c | 由"匹配特定字符串"改为"所有 `git diff` 行都不得含 `|| true`"（更强） |
| R2d | 仍要求 `if ! CHANGED=$(git diff …)` + `按失败处理` + `exit 1`；正则接受新 flag |
| R2k（新增） | diff 行必须带 `--no-renames` |

定向回归：`test19 test23 test25 test29 test30 test31 content-check feed-check split-check`
→ **PASS 9 / FAIL 0**；`test31` **56/56**。

### 6.4 风险

1. **路径数量略增**：移动会同时出现两条路径，判定成本可忽略，方向是"多检查"。
2. **重命名检测被全局关闭**：只影响门禁的 diff 视图，不影响 `release_candidate` 的
   `git archive` 与产物哈希。
3. **纯同目录重命名**（`data/posts/a.md` → `data/posts/b.md`）展平后两条路径都在
   内容目录内，仍然触发；`docs` 内部重命名两条都在忽略名单内，仍然跳过。
4. 临时仓库通过仓库级 `diff.renames=true` 固定前提，不依赖开发机/CI 的全局配置。
