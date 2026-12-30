# Math-Q1-R1：Markdown 缩进代码块数学渲染回归——根因与最小复现报告

- 修复前 HEAD：`7230025a292770f7bc9a4d670a644fc068b8ca0f`（PR #87）
- 本轮基线：基于上述 HEAD 的 PR #87 分支 `fix/math-q1-rendering`
- 状态流转：`MATH_Q1_REPAIR_REQUIRED` → `MATH_Q1_FINAL_PR_READY`

## 1. 最小缺陷复现（修复前，先复现后修改）

最小 Markdown：

```markdown
Example:

    $$E=mc^2$$

Actual $y=2$.
```

在当前 HEAD 上独立执行最小复现（未先修改任何代码），保存了 Markdown、Token、HTML、DOM 四类机器可读证据：`before/reproduction-before.json` 及 `before/indented-display-*.{md,tokens.json,html,dom.json}`。

修复前实际行为（证据摘录）：

- `protectMath` Token：`["E=mc^2", "y=2"]`（错误多出缩进代码块内的 `$$E=mc^2$$`）。
- 静态 HTML 的 `<pre><code>` 中出现 `<div class="math-block" data-math-tex="E=mc^2">…<math>…</math></div>`；`mathNodesInsidePreOrCode=3`、`pre code textContent` 变为 `E=mc2E=mc^2\n`（而非 CommonMark 的 `$$E=mc^2$$\n`）。
- 四空格缩进 `\[E=mc^2\]` 同样复现（Token 多出 `E=mc^2`，pre/code 内数学节点 3 个）。
- 围栏代码块对照组（```latex）正常：仅正文 `$y=2$` 被识别、pre/code 内 0 数学节点。
- 缩进代码块内行内 `$a+b$` / `\(c=d\)` 在旧代码中已被掩码（仅正文 `$x$` 渲染），说明旧代码只在”代码行以 `$$`/`\[` 开头“时绕过掩码。

修复后同样输入（`after/reproduction-after.json`）：

- Token 仅 `["y=2"]`。
- `<pre><code>$$E=mc^2$$\n</code></pre>`，与 CommonMark 正常解析 textContent 完全一致；pre/code 内数学节点 0。
- 相邻正文 `$y=2$` 正常渲染为 MathML/KaTeX。
- `\[...\]`、Tab 缩进、围栏对照同样正确。

## 2. 根因分析

缺陷位于 `js/math-markdown.js` 的第一阶段代码区域掩码函数 `maskCodeRegions()`（旧实现）：

1. 旧实现是逐行扫描器，优先按行识别围栏代码块、缩进代码块与行内代码；在缩进代码块分支中加入了例外条件：
   `! /^[ \t]*(?:\$\$|\\\[)/.test(line)`。
   该例外原本用于兼容”列表项续行中以 4 空格缩进的合法行间公式“，但它没有识别 CommonMark 的块级容器上下文，导致：
   - 顶层四空格缩进代码块 `    $$...$$` / `    \[...\]`；
   - Tab 缩进代码块 `\t$$...$$`；
   - 多行缩进代码块中以 `$$`/`\[` 开头的行；
   - 列表/引用块内部嵌套缩进代码块中以 `$$`/`\[` 开头的行；
   全部绕过代码掩码，进入后续数学分词器。
2. 数学分词器看到未被掩码的 `$$...$$` / `\[...\]` 后按独立块级公式生成占位标记，`restoreMath()` 在 marked 解析出的 `<pre><code>` 内恢复出 `<div class="math-block">` 与 MathML/KaTeX 节点，破坏了 `<pre><code>` 的 CommonMark 语义与合法 HTML 结构，同时 `textContent` 混入重复源码。
3. 同样的规则由 SPA（`js/app.js` 的 `renderMarkdown`）、静态构建（`gen_post_pages.js` / `gen_notes_pages.js`）与编辑器预览（`js/editor.js` 调用共享 `renderMarkdown`）共同使用，因此缺陷会同时影响三端。

## 3. 修复方案（最小局部修复，不重构架构）

修改 `js/math-markdown.js`：

- 新增基于 Markdown 解析器 Token 的代码区域定位（`resolveMarkedLexer` / `scanBlockCodeTokens` / `scanInlineCodeTokens` / `maskCodeRegionsByTokens`）：
  - 使用 `marked` 的 `lexer`（解析器自身已有的块级/行内语义）识别真实 `code`（缩进/围栏代码块）与 `codespan`（行内代码）Token；
  - 递归处理 blockquote / list / list_item / table 以及段落内联 Token，并维护从容器去前缀视图回到原始 Markdown 的索引映射（处理 `>` 引用前缀、列表标记与续行缩进）；
  - 仅掩码真实代码 Token 对应的源区间，保留尾部换行，避免破坏块结构与列表/引用块内部合法公式。
- 保留原逐行扫描器作为回退（`maskCodeRegionsLegacy`），并移除导致缺陷的”以 `$$`/`\[` 开头缩进行豁免代码块“例外条件；在 Node 与浏览器环境中均优先解析 marked Token（`globalThis.marked` 或 `require('../vendor/marked.min.js')`）。
- 不通过全局正则忽略四空格缩进内容：列表续行中的合法缩进公式（如 `stamping-press-lubrication-multivariate-diagnosis-case.md` 第 18 行列表项续行四空格 `$$...$$`）仍由 marked 判为段落而非代码块，保持正常渲染。
- 不删除公式、不隐藏数学节点、不修改任何历史文章正文；四种分隔符 `$...$`、`$$...$$`、`\(...\)`、`\[...\]` 语义不变；KaTeX 版本与渲染架构、CSP、预算均不变。

### 与本次修复配套的最小发布同步

- 因 `js/math-markdown.js` 属于 SW 预缓存/离线资源，更新 `sw.js` `CACHE_VERSION` 与 `js/app.js` `APP_VERSION` 为 `2026-12-30-1`（沿用既有每次资源更新递增版本规则），并同步更新 3 个既有版本的精确断言测试（`learning-connections.spec.js` / `learning-progress.spec.js` / `search-discovery.spec.js`）与 `docs/maintenance/m4c-governance/sw-baseline.json`（50 资产 / 3,069,553 B / `assetDigest=4f13d27ecda229546ea312181ce7720170cb9e3eb3da71a07d34c68840a8b833`）。
- 未修改 Governance-Q1 核心契约、未修改 R11 26 个 L1/L2 冻结文件、未修改 KaTeX 版本或 CSP/预算。

## 4. 修改文件清单

- `js/math-markdown.js`：Token 上下文代码区域掩码 + 回退扫描器修复
- `tests/test71_math_markdown.js`：新增 M01–M12 专项（共 18 项）
- `tests/browser/math-rendering.spec.js`：新增 B16/B17 编辑器预览、静态页与 SPA 一致性专项
- `sw.js`、`js/app.js`：缓存/应用版本同步为 `2026-12-30-1`
- `tests/browser/learning-connections.spec.js`、`learning-progress.spec.js`、`search-discovery.spec.js`：版本精确断言同步
- `docs/maintenance/m4c-governance/sw-baseline.json`：SW 资产基线刷新
- `docs/maintenance/math-q1-r1/**`：R1 全部证据与报告

## 5. 结论

根因已定位为 `js/math-markdown.js` 旧缩进代码块掩码中的 `$$`/`\[` 例外与缺少 Markdown 块级容器语义；已按 marked 解析器 Token 语义做最小修复，修复前最小复现与新增 M01–M12/B16 失败证据均保留在 `before/` 与 `evidence/`，修复后对应全部通过。
