# Math-Q1-R1：全站公式完整性报告

- 基线：`7230025a292770f7bc9a4d670a644fc068b8ca0f`（修复前）→ 本 R1 提交
- 审计时间：`2026-12-30`
- 证据文件：
  - `formula-audit-r1.json`（850 条逐公式清单 + 150 篇文章状态 + 32 篇浏览器结果）
  - `formula-audit-r1.csv`
  - `code-block-integrity-r1.json`
  - `evidence/formula-audit.log`、`evidence/code-block-integrity.log`
  - 历史对照：`docs/maintenance/math-q1/formula-audit-manifest.json`（Phase 3 原始证据）

## 1. 全站文章与公式复算结果

| 指标 | 结果 |
| --- | ---: |
| 文章总数 | 150 |
| 受影响文章（含公式） | 32 |
| 无公式文章 | 118 |
| 课程笔记 | 14 |
| 数学公式总数 | **850** |
| `$...$` / `$$...$$` / `\(...\)` / `\[...\]`（站内语料） | 773 / 58 / 19 / 0（`\[` 由 M1 合成用例验证支持） |
| 解析成功 | 850 / 850 |
| 静态页 MathML 成功 | 850 / 850 |
| SPA 渲染成功 | 850 / 850 |
| Chromium 静态页 + SPA 逐条浏览器验证 | 850 / 850 |
| 静态/浏览器公式内 `<em>` | 0 |
| 静态公式内联 `style` | 0 |
| 无公式文章误渲染 / 课程笔记误渲染 | 0 / 0 |
| 特殊无公式文章 `urdf-xacro-srdf-tf2-model` 误渲染 | 0 |
| 页面未捕获异常 | 0 |

## 2. 代码示例完整性（全站 150 篇 + 14 篇笔记）

- 含代码块文章：143 篇；静态页 `pre code` 块总数：**516**。
- 与 CommonMark 正常 `marked.parse` 参考的 `pre code` textContent 逐块对比：**0 处不一致**。
- `pre/code` 内数学节点（`[data-math-tex]` / `<math>` / `.katex`）总数：**0**。
- 代码块中仅 1 个块包含 `$` 类字符：`urdf-xacro-srdf-tf2-model` 的 fenced XML 块（Xacro 模板 `${name}`、`${length}`），完整保留为代码原文，未生成任何数学节点。
- 课程笔记 14 篇：3 个代码块，代码内数学节点 0，数学节点总数 0。
- 修复前后合法公式集合逐条对比：`formulaSetUnchangedVsPreR1=true`（850 条 `(postId, formulaIndex, delimiter, rawLatex)` 完全一致，R1 增删 0 条）。

## 3. 初始 858 条候选表达式与最终 850 条合法公式的差异解释

以下解释保留自历史基线证据 `docs/maintenance/math-q1/formula-audit-manifest.json` 的 `stageABaselineDiff`，本轮 R1 未修改任何文章正文，差异保持 -8 且不通过修改预期数量掩盖：

- 初始审计 commit：`86b1984fc8876682794f7adc3aae9a389ee6f9b6`，候选表达式 **858** 条。
- Math-Q1 Phase 3 基线 commit：`8543c3417164104fb7c57bcd6c7679ae13d659a3`，合法公式 **850** 条，差值 **-8**。
- 原因：PR #85（Content-R11-R1/R2）在 Math-Q1 之前重构了 `data/posts/stamping-press-lubrication-multivariate-diagnosis-case.md`，其行内 `$...$` 公式数由 61 变为 53（-8 条），行间公式保持 2 条（总数 63 → 55）；其余 31 篇受影响文章与 118 篇无公式文章公式数均未变化。
- R1 修复仅改变代码区域掩码，不改变正文与公式分词集合：850 → 850（`r1Delta=0`）。

## 4. 历史强调解析破坏（42 处口径）复核

- 任务给定历史口径：42 处 Markdown 强调解析破坏。
- 在最新 main 基线 `dcb094c` 上独立复算修复前旧静态页：58 个 `<em>` 标签、13 篇文章 / 41 个内容块（对应当前内容完整计数）。
- 本轮 R1 后：850 条公式静态节点与浏览器渲染节点内 `<em>` 仍为 **0**；历史强调破坏保持全部消除。

## 5. 无公式页面与资源加载

- 118 篇无公式文章、14 篇课程笔记均无 `[data-math-tex]` / `<math>` 节点。
- 浏览器专项 B1–B3 与按需性能测量 A 场景确认：首页、无公式静态页、无公式 SPA 页均 **0 KaTeX JS/CSS/字体请求**。

## 6. 结论

全站 150 篇文章与 14 篇课程笔记重新扫描完成：原有 850 条合法公式逐条完整保留、32 篇受影响文章正常渲染、42 处历史强调破坏保持零残留、516 个代码块与 CommonMark 语义完全一致且代码内零数学节点、无公式页面零误渲染；858→850 历史差异解释完整保留。
