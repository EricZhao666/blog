# Math-Q1-R1：修复前后 Token / HTML / DOM 对照

- 对照数据：`before-after-comparison-r1.json`
- 原始逐场景文件：`before/*`（修复前）与 `after/*`（修复后），每个场景含 `.md`、`.tokens.json`、`.html`、`.dom.json`
- 修复前模块：commit `7230025a292770f7bc9a4d670a644fc068b8ca0f` 的 `js/math-markdown.js`
- 修复后模块：本 R1 提交后的 `js/math-markdown.js`

## 1. 四空格缩进 `$$E=mc^2$$`（输入：`Example:\n\n    $$E=mc^2$$\n\nActual $y=2$.`）

| 维度 | 修复前 | 修复后 |
| --- | --- | --- |
| `protectMath` Token | `[{tex:"E=mc^2", delim:"$$", display:true}, {tex:"y=2", delim:"$", display:false}]` | `[{tex:"y=2", delim:"$", display:false}]` |
| 静态 HTML 中 `<pre><code>` | `<div class="math-block" data-math-tex="E=mc^2">…<math>…</math></div>`（非法嵌套） | `$$E=mc^2$$\n` 原文，与 CommonMark 解析一致 |
| `<pre><code>` textContent | `E=mc2E=mc^2\n`（源码重复/损坏） | `$$E=mc^2$$\n` |
| pre/code 内数学节点 | 3（`[data-math-tex]` + `<math>` + `.katex` 计数） | **0** |
| 正文数学节点数 | 2（含误入代码块） | 1（仅 `$y=2$`） |
| 页面总数学节点 | 2 | 1 |

## 2. 四空格缩进 `\[E=mc^2\]`

| 维度 | 修复前 | 修复后 |
| --- | --- | --- |
| Token | `E=mc^2`（`\[`，standalone）+ `y=2` | 仅 `y=2` |
| `<pre><code>` textContent | `E=mc2E=mc^2\n` | `\[E=mc^2\]\n`（与 CommonMark 一致） |
| pre/code 内数学节点 | 3 | **0** |
| 正文数学节点数 | 2 | 1 |

## 3. 缩进代码块内行内 `$...$` 与 `\(...\)`（对照）

输入 `Code:\n\n    inline $a+b$ and \(c=d\)\n\nNext $x$.`：

- 修复前：Token `["x"]`；pre/code 内 `inline $a+b$ and \(c=d\)\n`，0 数学节点。
- 修复后：Token `["x"]`；pre/code 内 `inline $a+b$ and \(c=d\)\n`，0 数学节点。
- 说明旧实现仅对”行首为 `$$`/`\[` 的缩进行“丢失代码掩码；本项作为回归对照保持正确。

## 4. 围栏代码块对照组（```latex）

输入 `Example:\n\n```latex\n$$E=mc^2$$\n```\n\nActual $y=2$.`：

- 修复前后一致：Token `["y=2"]`；pre/code 内 `$$E=mc^2$$\n`；pre/code 内 0 数学节点；正文 1 数学节点。

## 5. 修复前后测试证据

- 修复前 `test71`：18 项中 PASS 10 / FAIL 8（M01、M02、M03、M05、M09、M10、M11、M12 失败），日志 `evidence/test71-before-fix.log`。
- 修复后 `test71`：**18/18 PASS**，日志 `evidence/test71-after-fix.log`。
- 修复前浏览器专项（Chromium）：17 项中 16 PASS / 1 FAIL（B16 失败，pre/code 出现 `E=mc2E=mc^2` 与 `notmathnotmathnotmath`，`pipelineMathInCode=2`），日志 `evidence/math-rendering-chromium-before-fix.log`。
- 修复后浏览器专项：Chromium 17/17、Firefox 13/13、WebKit 13/13 全部 PASS，日志 `evidence/math-rendering-*-after-fix.log`。

## 6. 结论

修复前最小复现的 Token、HTML、DOM 三类错误（代码内数学节点、pre/code 源码损坏、Token 多出代码块公式）均已消除，且修复后与 CommonMark 正常解析的 `pre code` textContent 完全一致；围栏代码块与正文公式行为无回归。
