# CSP、安全与离线验证报告

- 基线：`dcb094ca4205383f449e4887aa4e56086e240ae0`
- 执行时间：`2026-12-29`
- 证据文件：
  - `docs/maintenance/math-q1/csp-report-only-final.json`
  - `docs/maintenance/math-q1/csp-report-only-final.log`
  - `docs/maintenance/math-q1/katex-provenance-final.json`
  - `docs/maintenance/math-q1/logs/csp-security.log`
  - `docs/maintenance/math-q1/logs/math-rendering-chromium.log`

## 1. 严格 CSP

- 正式 CSP meta（与 `index.html` 及全站静态页一致）：
  `default-src 'self'; script-src 'self' https://giscus.app; style-src 'self' https://giscus.app; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-src https://giscus.app; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'`
- 未引入 `unsafe-inline` / `unsafe-eval`；`index.html` 无内联脚本；`js/` 44 个第一方模块无 `eval` / `new Function` / 字符串定时器。
- 安全专项 `tests/browser/csp-security.spec.js`：**49/49 PASS**（真实 Chromium，Enforce 模式，含动态执行消除、恶意输入净化、外部脚本阻断、Giscus 白名单、`base-uri`/`worker-src`/`font-src`/`object-src`/`form-action` 阻断、离线兜底等）。
- CSP Report-Only 审计（`scripts/csp_report_only_audit.js`，真实 Chrome `159.0.8154.113`，13 场景，剥离正式 meta 并注入与正式策略一致的 Report-Only 策略）：**pageViolations=0 / serverReports=0 / errors=0**，13/13 场景全部 PASS。
- 数学渲染路径：静态构建期 KaTeX `output: 'mathml'`，静态 HTML 中公式节点无内联 `style` 属性；SPA/静态页渐进增强使用 `katex.render()` CSSOM DOM API，浏览器全流程 0 `securitypolicyviolation`。
- KaTeX 安全选项：`trust: false`、`throwOnError: false`（静态构建期 `throwOnError: true` 以在失败时降级）、`strict: 'ignore'`、`maxSize: 500`、`maxExpand: 1000`，无自定义宏。非法公式、宏炸弹、`\href{javascript:...}`、`\htmlStyle` 等均被拒绝/降级，其余正文不丢失（`test71` M5）。

## 2. 按需加载与零额外请求

- 无公式首页 / 无公式静态页 / 无公式 SPA 页：0 KaTeX JS/CSS/字体请求（三种浏览器专项 B1–B3；性能实测 A 场景 0 请求）。
- SW 安装阶段：不将任何 KaTeX JS/CSS/字体加入预缓存清单；首页冷启动与 SW 安装后 `caches` 中 0 个 KaTeX/math-render 资源（专项 B12；性能实测 E 场景 `preCachedKatexCount=0`）。
- 仅在存在 `[data-math-tex]` 的页面按需加载 `js/math-render.js`、`vendor/katex.min.js`、`vendor/katex.min.css` 与所需 WOFF2 字体。

## 3. 降级与离线

- 静态页构建期已嵌入安全 MathML（无 JS 时仍可读）：
  - B11：禁用 JavaScript 时 `robot-kinematic-calibration-qp-ik` 保留 43 条原生 MathML，零源码泄漏（Chromium/Firefox/WebKit 均通过）。
  - B13：模拟 `vendor/katex.min.js` 离线/不可达（503）时静态页保留 43 条 MathML 与 43 个 fallback 标记，正文完整可读。
- 已访问含公式页面后切换离线：B14 刷新后 43/43 KaTeX 正常渲染；性能 E 场景离线刷新仍渲染 43/43。
- SW 版本升级（`2026-12-29-1` → 测试覆写下一版本）：B15 新页面数学公式 37/37 正常渲染。
- 静态 MathML 是静态 HTML 自带内容，不依赖 JS/CSS/网络；KaTeX 资源失败只影响渐进增强，不隐藏正文。

## 4. 自托管数学资源版本固定与许可证

- 包：`katex@0.19.4`（`package.json` / `package-lock.json` 固定版本；npm integrity `sha512-A6BFAST8DIJsneMOcyX59AYfUi7CMul1Mr37YVBLGtXNaSvhY0LBLZPffzlrLtWz2eAtV2DYrR6RkK1rvq2aXw==`）。
- 自托管资源 16 个文件，总 475,368 B：
  - `vendor/katex.min.js`：273,267 B
  - `vendor/katex.min.css`：21,666 B（WOFF2-only，13 条 `@font-face`，字体路径重写为 `katex-fonts/`）
  - `vendor/katex-fonts/*.woff2`：13 个核心字体，179,328 B
  - `vendor/katex.LICENSE.txt`：1,107 B（MIT 许可证原文，随发布白名单发布）
- `katex-provenance-final.json` 记录每个文件字节数、SHA-256、来源，全部 16 个文件哈希校验通过（`allHashesVerified: true`，无 mismatch）。
- `vendor/katex.LICENSE.txt` 已加入 `scripts/pages_publish_policy.json` 显式白名单（category `vendor`），当前产物 397 文件中包含该许可证；当前策略显式文件 74 项、根文件 8 项。

## 5. 结论

严格 CSP 保持不变，未引入 `unsafe-inline`；KaTeX `trust=false`；无公式页面零 KaTeX/CSS/字体请求；SW 安装阶段零数学资源无条件预下载；静态 MathML 降级可读；自托管数学资源版本固定且 MIT 许可证完整随产物发布；离线/降级路径全部通过。
