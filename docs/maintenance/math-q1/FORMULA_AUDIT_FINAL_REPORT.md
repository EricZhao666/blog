# 全站逐公式审计报告（Math-Q1 Phase 5 Final）

- 审计基线：`dcb094ca4205383f449e4887aa4e56086e240ae0`
- 审计时间：`2026-12-29`
- 逐条清单：`docs/maintenance/math-q1/formula-audit-final.json`（850 条公式明细 + 32 篇浏览器结果 + 150 篇文章状态）
- 逐条 CSV：`docs/maintenance/math-q1/formula-audit-final.csv`
- 历史基线证据：`docs/maintenance/math-q1/formula-audit-manifest.json`（Phase 3 原始证据，保留不改）

## 1. 范围与计数（最新 main 重新复算）

| 指标 | 结果 |
| --- | ---: |
| 文章总数 | 150 |
| 受影响文章（含公式） | 32 |
| 无公式文章 | 118 |
| 课程笔记 | 14 |
| 数学公式总数 | 850 |
| `$...$` 行内公式 | 773 |
| `$$...$$` 行间公式 | 58 |
| `\(...\)` 行内公式 | 19 |
| `\[...\]` 行间公式（站内语料） | 0（M1 合成用例已单独验证完整支持） |
| KaTeX 解析成功 | 850 / 850 |
| 静态页 MathML 渲染成功 | 850 / 850 |
| SPA 路由渲染成功 | 850 / 850 |
| 真实 Chromium 静态页 + SPA 逐条验证 | 850 / 850 |
| 静态页公式节点内 `<em>` | 0 |
| 静态页公式节点内内联 `style` | 0 |
| 无公式文章误渲染 | 0 |
| 课程笔记误渲染 | 0 |
| 特殊无公式文章 `urdf-xacro-srdf-tf2-model` 误渲染 | 0 |
| 页面未捕获异常 | 0 |

## 2. 四种分隔符与解析保护

- `tests/test71_math_markdown.js` M1 以合成用例同时覆盖 `$...$`、`$$...$$`、`\(...\)`、`\[...\]` 四种分隔符，静态页（MathML）与 SPA token 一一对应。
- M2 覆盖 CommonMark 下划线/星号/双反斜杠/矩阵与 cases 换行/粗体紧邻上标/表格管道符保护；M3 覆盖 `\boldsymbol`、`\mathbf`、`\mathbb`、`\mathrm`、`\text`、`\left/\right`、`\frac`、`\sqrt`、`\int`、`\sum`、`\dddot` 与中英文混排；M4 覆盖货币符号与代码块/行内代码零误渲染；M5 覆盖非法 LaTeX 降级、XSS、宏炸弹与零 `style` 属性。
- 四种分隔符在 `js/math-markdown.js` 中统一分词并在还原阶段输出语义容器，静态构建期使用 `output: 'mathml'`，SPA 使用 `katex.render()` CSSOM 渐进增强。

## 3. Markdown 强调解析破坏消除

- 任务给定历史口径：42 处 Markdown 强调解析破坏。
- 在最新 main（`dcb094c`）上独立复算修复前静态页：旧渲染共产生 **58 个 `<em>` 标签**，分布于 13 篇文章 / 41 个内容块（全部位于公式语境）；这是同一类强调破坏在当前内容上的完整计数。
- 修复后：
  - 850 个静态公式节点内 `<em>` = **0**；
  - 850 个 SPA/浏览器渲染公式节点内 `<em>` = **0**；
  - 全站 32 篇受影响文章公式节点外无新增/丢失 `<strong>`、`<code>` 等标签（旧/新对比 `strong` 531→531、`code` 455→455）。
- 因此历史 42 处口径与最新复算 58 个标签口径均已全部消除，剩余 0。

## 4. 静态页 / SPA / 浏览器逐条验证方法

- 静态：逐篇读取 Markdown → `protectMath` → 校验静态 HTML `.article-detail-body` 中 `[data-math-tex]` 节点数量、顺序、`data-math-delim`、`data-math-tex`、`<math>`、无 `data-math-error`、无 `<em>`、无内联 `style`。
- SPA + 真实浏览器：Chromium 逐篇加载 32 篇静态页与 32 条 SPA 路由，等待 `[data-math-rendered="1"]` 达到预期，逐条检查 `.katex`、MathML、`.katex-html[aria-hidden="true"]`、可见高度 > 0、无错误、无 `<em>`、无 CSP 违规。
- 无公式文章与课程笔记：118 篇文章与 14 篇笔记静态 DOM 中 `[data-math-tex]` / `<math>` 数量均为 0；浏览器专项 B1–B3 验证首页/无公式静态页/无公式 SPA 均 0 KaTeX JS/CSS/字体请求。

## 5. 结论

150 篇文章 / 14 篇课程笔记 / 32 篇受影响文章 / 850 条公式全部重新核验通过；850/850 正确渲染，强调解析破坏全部消除，无公式文章与课程笔记零误渲染，四种分隔符完整支持。
