# 修复前后截图清单

截图位于 `docs/maintenance/math-q1/screenshots/`，均为真实 Chromium 渲染的 viewport 截图（阻塞外部请求，使用仓库实际静态页），修复前取自最新 main 基线 `dcb094ca4205383f449e4887aa4e56086e240ae0`，修复后取自本 Math-Q1 分支。

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 桌面 1280×900 · 机器人运动学标定 QP-IK（公式与 `<em>` 破坏） | `screenshots/before-desktop-robot-kinematic.png` | `screenshots/after-desktop-robot-kinematic.png` |
| 移动 390×844 · 机器人运动学标定 QP-IK | `screenshots/before-mobile-robot-kinematic.png` | `screenshots/after-mobile-robot-kinematic.png` |
| 桌面 1280×900 · FFT/STFT 时频分析（行间公式与 `$$...$$` 源码泄漏） | `screenshots/before-desktop-fft-stft.png` | `screenshots/after-desktop-fft-stft.png` |
| 桌面 1280×900 · 动态运动规划 CBF（长公式与强调破坏） | `screenshots/before-desktop-dynamic-motion.png` | `screenshots/after-desktop-dynamic-motion.png` |

观察要点：

- 修复前：公式以 `$...$` / `$$...$$` 原始 LaTeX 源码呈现，部分下标下划线被 Markdown 解析为 `<em>`，表格/段落结构被反斜杠转义与管道符破坏。
- 修复后：公式渲染为 KaTeX（MathML + HTML），无源码泄漏、无 `<em>` 破坏，移动端长公式容器横向滚动且整页无横向溢出。
