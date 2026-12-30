# 三浏览器数学渲染报告

- 测试脚本：`tests/browser/math-rendering.spec.js`
- 运行方式：`node tests/browser/math-rendering.spec.js --engines=<engine>`
- 浏览器版本（本轮实测）：
  - Chromium `156.0.8078.4`
  - Firefox `157.0`
  - WebKit `27.2`
- 执行时间：`2026-12-29`
- 日志：`docs/maintenance/math-q1/logs/math-rendering-{chromium,firefox,webkit}.log`

## 结果

| 引擎 | 断言数 | 通过 | 失败 | 覆盖范围 |
| --- | ---: | ---: | ---: | --- |
| Chromium | 15 | 15 | 0 | B1–B15（含 SW 安装/离线/升级 B12–B15） |
| Firefox | 11 | 11 | 0 | B1–B11（含无 JS 静态 MathML） |
| WebKit | 11 | 11 | 0 | B1–B11（含无 JS 静态 MathML） |
| 合计 | 37 | 37 | 0 | — |

## 覆盖场景

- B1 首页冷启动 0 KaTeX JS/CSS/字体请求
- B2 无公式静态页 0 KaTeX JS/CSS/字体请求
- B3 无公式 SPA 页 0 KaTeX JS/CSS/字体请求
- B4 SPA 路由切换至 R10 43 条公式全渲染、无障碍语义 1:1（`.katex-html[aria-hidden="true"]`）、0 泄漏、0 CSP 违规
- B5 快速路由切换（R11 → R8 `\(...\)`）防竞态且 4/4 渲染
- B6 浏览器后退/前进/刷新后公式正常初始化
- B7 深浅主题切换后公式文字色跟随主题变化
- B8 移动端 390px 静态页长公式容器横向滚动且整页零横向溢出、0 CSP 违规
- B9 编辑器实时预览支持合法公式、非法公式降级、货币/代码防误渲染且 0 CSP 违规
- B10 全流程零未捕获 pageerror
- B11 禁用 JavaScript 时静态页保留 43 条原生 MathML 且零源码泄漏
- B12 SW 安装与首页访问不无条件预下载 KaTeX 资源（仅 Chromium，SW 专项）
- B13 KaTeX 不可达（503）时静态页保留 43 条 MathML 且正文完整可读
- B14 已访问数学页面离线刷新后 43/43 KaTeX 正常渲染
- B15 SW 版本升级激活后新页面数学公式 37/37 正常渲染

## 结论

Chromium、Firefox、WebKit 三浏览器数学渲染专项全部通过（37/37），无引擎差异失败或跳过。
