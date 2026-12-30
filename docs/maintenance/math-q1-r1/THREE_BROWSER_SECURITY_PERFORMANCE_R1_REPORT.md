# Math-Q1-R1：三浏览器、安全与性能验收报告

- 基线：`7230025a292770f7bc9a4d670a644fc068b8ca0f`
- 审计时间：`2026-12-30`
- 浏览器版本：Chromium `156.0.8078.4`、Firefox `157.0`、WebKit `27.2`
- 证据：`csp-report-only-r1.json`、`performance-budget-r1.json`、`perf-ondemand-r1.json`、`artifact-manifest-r1.json`、`artifact-verification-r1.json`、`katex-provenance-r1.json`、`evidence/*.log`

## 1. 三浏览器数学渲染专项

| 引擎 | 断言数（原 → R1） | 结果 | 关键新增项 |
| --- | --- | --- | --- |
| Chromium | 15 → **17** | **17/17 PASS** | B16 编辑器预览 + SPA 分词一致性；B17 静态/SPA 真实代码块与 CommonMark 一致性 |
| Firefox | 11 → **13** | **13/13 PASS** | B16、B17 |
| WebKit | 11 → **13** | **13/13 PASS** | B16、B17 |
| 合计 | 37 → **43** | **43/43 PASS** | — |

- B1–B15 原有安全/按需/离线/无 JS/主题/移动端/编辑器/降级场景全部保持 PASS。
- 修复前 Chromium 对照为 16/17（B16 失败），修复后 3 引擎 43/43；新增 M12 在 SPA、静态页、编辑器预览三端共享同一分词规则并实测一致。
- 日志：`evidence/math-rendering-{chromium,firefox,webkit}-after-fix.log`；修复前失败日志 `evidence/math-rendering-chromium-before-fix.log`。

## 2. CSP、安全与离线

- 严格 CSP 不变：`script-src 'self' https://giscus.app`、`style-src 'self' https://giscus.app` 等；**未引入 `unsafe-inline`/`unsafe-eval`**；`index.html` 无内联脚本。
- `tests/browser/csp-security.spec.js`：**49/49 PASS**（Enforce 模式）；日志 `evidence/csp-security.log`。
- CSP Report-Only 审计（`scripts/csp_report_only_audit.js`，13 场景，与正式策略一致的 Report-Only 策略）：**pageViolations=0 / serverReports=0 / errors=0**；结果 `csp-report-only-r1.json`、日志 `evidence/csp-report-only.log`。
- KaTeX 安全参数不变：`trust: false`、`strict: 'ignore'`、`maxSize: 500`、`maxExpand: 1000`、无自定义宏；非法公式/宏炸弹可控降级，零 XSS、零内联 style；静态页公式节点零 style。
- 离线与降级：B11 无 JS 静态页 43 条原生 MathML；B13 KaTeX 503 时 43 条 MathML 可读；B14 已访问数学页离线刷新 43/43；B15 SW 版本升级后 37/37；SW 安装后预缓存 KaTeX 资源 0（B12 / perf E `preCachedKatexCount=0`）。
- 无公式页面零数学资源请求：B1–B3 PASS；perf A 场景首页/无公式静态页/无公式 SPA 均 0 KaTeX 请求。
- 自托管 KaTeX 版本仍为 `0.19.4`（MIT），16 个文件 / 475,368 B（JS/CSS + 13 WOFF2 + LICENSE），`katex-provenance-r1.json` 校验全部哈希一致（`allHashesVerified=true`）。

## 3. 性能与预算

- 首屏 JS 硬预算 **640,000 B** 未放宽；本轮重新实测 **609,151 B**（余量 30,849 B，`status=PASS`，`findings=[]`）。
- 首屏 CSS 210,927 B；第一方 JS 44 个；`js/editor.js` 98,858 B 按需；搜索索引 1,235,091 B；图谱 739,087 B。
- 由于 `js/math-markdown.js` 更新，SW/APP 版本递增为 **`2026-12-30-1`**（`sw.js`、`js/app.js` 及 3 个既有版本断言同步），SW 资产基线：50 资产 / 3,069,553 B / `assetDigest=4f13d27ecda229546ea312181ce7720170cb9e3eb3da71a07d34c68840a8b833`。
- `tests/browser/initial-load-performance.spec.js`：**49/49 PASS**，日志 `evidence/initial-load-performance.log`。
- 按需性能实测（`perf-ondemand-r1.json`）：
  - A 无公式页面：首页 8 请求 / 826,749 B / 0 KaTeX；无公式静态页 6 请求 / 280,724 B / 0 KaTeX；无公式 SPA 20 请求 / 1,869,443 B / 0 KaTeX。
  - B 含公式静态页冷启动（43 公式）：871 ms 网络空闲 / 885 ms 渲染完成；17 请求 / 741,794 B（KaTeX 11 请求 / 429,851 B）。
  - C SPA 无公式→数学路由：切换前 0 KaTeX 请求，553 ms 完成渲染，按需 3 个 KaTeX 核心请求 / 301,735 B。
  - D 刷新：721 ms 完成 43/43 渲染。
  - E SW 安装：8 请求 / 0 KaTeX 预缓存；离线刷新 43/43 渲染。

## 4. 发布产物、白名单与 SHA-256

- 策略 `scripts/pages_publish_policy.json`：显式文件 74、根文件 8、vendor 数学资源 16；无重复/通配符；`policySha256=5a0c4d018a7b77b056016e7112083bf4c41c2d6d746eeb268661aebc3cd2c9e2`；未新增或移除白名单路径。
- 当前重新生成产物：
  - 文件数：**397**
  - 总字节：**10,356,177 B**（相对 R1 前 10,346,315 B 增加 9,862 B，来自 `js/math-markdown.js` 修复代码）
  - treeDigest：`e1ca0e95d9a667525e82bd041f6544eac7ebc5681e6852c12e2a654cea124f0e`
  - 双次隔离构建可复现、逐文件 SHA-256 与 manifest 一致、运行时依赖闭合无缺失。
- 证据：`artifact-manifest-r1.json`、`artifact-verification-r1.json`、`evidence/pages-publish-artifact-check.log`。
- `tests/browser/publishing-boundary.spec.js`：**38/38 PASS**（含 P8.1–P8.5 动态白名单/tar/未知隐藏文件校验）；证据 `evidence/publishing-boundary.log`。

## 5. 结论

三浏览器数学渲染 43/43、CSP Enforce 49/49 与 Report-Only 13 场景零违规、首屏性能 49/49 且首屏 JS 609,151/640,000 B、无公式页面零数学请求、离线/无 JS/降级全部通过；当前产物 397 文件 / 10,356,177 B 与逐文件 SHA-256、白名单及 SW 基线均核验一致。
