# Math-Q1-R1：M01–M12 专项回归测试报告

- 基线：`7230025a292770f7bc9a4d670a644fc068b8ca0f`
- 执行日期：`2026-12-30`
- 入口：`tests/test71_math_markdown.js` 新增 M01–M12；`tests/browser/math-rendering.spec.js` 新增 B16–B17
- 测试总数更新：`math-markdown` 由 6 项扩展为 **18 项**；`math-rendering` Chromium 由 15 项扩展为 **17 项**，Firefox/WebKit 由 11 项扩展为 **13 项**

## 1. 修复前失败 / 修复后通过机器证据

| 测试运行 | 修复前（HEAD `7230025`） | 修复后 |
| --- | --- | --- |
| `tests/test71_math_markdown.js` | PASS 10 / **FAIL 8**（M01/M02/M03/M05/M09/M10/M11/M12） | **PASS 18 / FAIL 0** |
| `tests/browser/math-rendering.spec.js --engines=chromium` | PASS 16 / **FAIL 1**（B16） | **PASS 17 / FAIL 0** |
| 日志 | `evidence/test71-before-fix.log`、`evidence/math-rendering-chromium-before-fix.log` | `evidence/test71-after-fix.log`、`evidence/math-rendering-*-after-fix.log` |

修复前失败证据要点：M01 静态 pre/code 文本 `E=mc2E=mc^2\n`、`sInCode=3`；M02/M03/M05/M09/M10/M11/M12 出现代码块内公式被 token 化、pre/code 文本损坏；B16 编辑器预览 pre/code 原文缺失、SPA pipeline 代码内数学节点 2。修复后全部通过。

## 2. M01–M12 覆盖矩阵（修复后全部 PASS）

| 编号 | 场景 | 关键断言 | 结果 |
| --- | --- | --- | --- |
| M01 | 四空格缩进 `$$...$$` | code textContent 与 CommonMark 一致为 `$$E=mc^2$$\n`；pre/code 无数学节点；仅正文 `$y=2$` 渲染 | PASS |
| M02 | 四空格缩进 `\[...\]` | code 原文 `\[E=mc^2\]\n`；无数学节点；正文公式正常 | PASS |
| M03 | Tab 缩进代码块 | `\t$$E=mc^2$$` 作为代码原文保留；无数学节点；仅正文 `$t=1$` 渲染 | PASS |
| M04 | 缩进代码块中的 `$...$` 与 `\(...\)` | 两者均不识别；仅正文 `$x$` 渲染 | PASS |
| M05 | 多行缩进代码块、空行与连续代码行 | 多行 code 与 CommonMark 完全一致；代码内四种潜在公式均不渲染；仅正文 `$z=5$` 渲染 | PASS |
| M06 | 反引号及波浪号围栏代码块 | ``` 与 ~~~ 两个代码块原文保留；代码内 `$$`/`\[`/`$`/`\(` 不渲染；正文 `$ok=1$` 保留 | PASS |
| M07 | 行内代码及不同长度反引号 | 1/2/3/4 个反引号包裹的四种定界符均不渲染且 code 原文保留；正文 `$y=2$` 保留 | PASS |
| M08 | 有序、无序、嵌套列表中的合法公式 | 8 条合法公式（含行内/行间/四空格续行列表项）全部识别；0 pre/code 误判；静态 MathML 8/8 | PASS |
| M09 | 列表/有序列表内部嵌套缩进代码块 | 2 个嵌套代码块原文保留、无数学节点；列表合法公式 `keep`/`keep2` 保留 | PASS |
| M10 | 引用块内合法公式及引用块内代码块 | 引用块内 3 条合法公式保留；围栏与缩进代码块均不误渲染；2 个 code 块原文与 CommonMark 一致 | PASS |
| M11 | 代码块前后相邻的正文公式 | 前后正文 `a=1`/`\(b=2\)`/`c=3` 全部保留；代码块原文保留且代码内 0 节点 | PASS |
| M12 | SPA、静态页面、编辑器预览解析一致性 | 静态 prerenderMathML 与 SPA tokens 完全一致；code textContent 与 CommonMark 一致；编辑器预览与 SPA 共用 `renderMarkdown`/`MathMarkdown.protectMath`（浏览器 B16 实测） | PASS |
| 附加 | 原有 M1–M6 | 四种分隔符、CommonMark 破坏免疫、命令覆盖、货币/代码防误渲染、XSS/宏炸弹、全站 850 条公式完整性全部保持 PASS | 6/6 PASS |

## 3. 浏览器专项覆盖（Chromium / Firefox / WebKit）

- **B1–B15** 原有 15 项（Firefox/WebKit 为 B1–B11 共 11 项）全部保持 PASS。
- **B16（新增）**：编辑器实时预览注入包含四空格缩进 `$$E=mc^2$$`、列表公式、引用块公式与引用块缩进 `\[notmath\]` 的 Markdown：
  - 预览 `.katex` 4/4（合法正文/列表/引用公式）；
  - pre/code 原文为 `$$E=mc^2$$\n` 与 `\[notmath\]\n`，与 SPA 分词 pipeline 产出的 pre/code 完全一致；
  - pre/code 内 `.katex`/MathML/data-math-tex = 0；
  - tokens `["y=2","a=1","b=2","c=3"]`；新增 CSP 违规 delta=0；零未捕获 pageerror。
- **B17（新增）**：真实文章 `stamping-press-lubrication-multivariate-diagnosis-case`（含列表续行四空格合法公式与 3 个代码块、55 条公式）：
  - 静态页、SPA 路由与 CommonMark 参考解析的 3 个 `pre code` textContent 完全一致；
  - 代码块内数学节点 0；55/55 公式完整渲染；0 CSP 违规。

## 4. 结果汇总

| 引擎 / 套件 | 修复后结果 |
| --- | --- |
| `math-markdown` (test71) | **18/18 PASS** |
| `math-rendering` Chromium | **17/17 PASS** |
| `math-rendering` Firefox | **13/13 PASS** |
| `math-rendering` WebKit | **13/13 PASS** |

M01–M12 要求全部满足：代码块 textContent 与 CommonMark 一致；pre/code 内零 MathML/KaTeX/数学占位节点；合法正文/列表/引用块公式未丢失；列表合法公式未被误排除；四种分隔符继续正常；未引入新增 XSS 或 CSP 问题。
