# 性能与资源预算报告

- 基线：`dcb094ca4205383f449e4887aa4e56086e240ae0`
- 执行时间：`2026-12-29`
- 证据文件：
  - `docs/maintenance/math-q1/performance-budget-final.json`
  - `docs/maintenance/math-q1/perf-ondemand-final.json`
  - `docs/maintenance/math-q1/artifact-verification-final.json`
  - `docs/maintenance/math-q1/artifact-manifest-final.json`
  - `docs/maintenance/math-q1/logs/initial-load-performance.log`

## 1. 首屏资源硬预算（本轮重新实测）

本轮在最新 main 上重新运行 `scripts/resource_budget.py` / `compute_status` 实测，不直接沿用历史结果：

| 指标 | 数值 |
| --- | ---: |
| 首屏 JS 硬预算 | 640,000 B |
| 首屏 JS 实测 | **609,151 B** |
| 余量 | 30,849 B |
| 超预算 | 否（`status=PASS`，`findings=[]`） |
| 首屏脚本数量 | 5 |
| 首屏 CSS | 210,927 B（2 个请求） |
| 首屏 HTML | 6,671 B |
| 编辑器按需模块 `js/editor.js` | 98,858 B（不在首屏） |
| 第一方 JS 文件 | 44 个 |
| 搜索索引 `data/search-index.json` | 1,235,091 B |
| 图谱数据 `data/content-links.json` | 739,087 B |

首屏 5 个脚本构成（已复核）：

- `js/early-loader.js`：2,660 B
- `js/data.js`：80,632 B
- `js/user-posts.js`：205 B
- `js/knowledge.js`：80,483 B
- `js/app.js`：445,171 B

`js/editor.js`、`js/math-markdown.js`、`js/math-render.js`、`vendor/katex.min.js`、`vendor/katex.min.css` 与 13 个 WOFF2 字体均不在首屏；首屏 JS 预算未放宽。

## 2. SW 与资源基线

- `CACHE_VERSION` / `APP_VERSION` 同步为 `2026-12-29-1`。
- SW 资产基线：50 个资产，总 3,069,553 B，`assetDigest=8312c5064e605a0407334288285bcfddec4020d418aab8d8ca69657b755ec7be`，与 `docs/maintenance/m4c-governance/sw-baseline.json` 一致，缺失 0。
- `tests/browser/initial-load-performance.spec.js`：**49/49 PASS**（首屏资源集合与体积、按需加载、失败重试、快速路由、SW 有界预热与离线、兼容/SEO/移动端）。
- 浏览器性能实测（`perf-ondemand-final.json`，Chromium `156.0.8078.4`）：
  - A 无公式页面：首页 8 请求 / 826,749 B / 0 KaTeX 请求；无公式静态页 6 请求 / 280,724 B / 0 KaTeX 请求；无公式 SPA 20 请求 / 1,859,581 B / 0 KaTeX 请求。
  - B 含公式静态页冷启动（43 条公式）：网络空闲 1,215 ms，渲染完成 1,243 ms；17 请求 / 741,794 B，其中 KaTeX 相关 11 请求 / 429,851 B；43/43 渲染，0 CSP 违规。
  - C SPA 从无公式路由切换至含公式路由：切换前 0 KaTeX 请求；切换渲染完成 479 ms，按需加载 3 个 KaTeX 核心请求（脚本/CSS）/ 301,735 B，随后字体按需请求。
  - D 含公式页面刷新：776 ms 完成 43/43 渲染。
  - E SW 安装与离线：安装期 8 请求 / 826,656 B，0 KaTeX 预缓存；在线访问数学页触发 11 个 KaTeX 请求（429,851 B）；离线刷新仍 43/43 渲染。

## 3. 当前发布白名单、产物与 SHA-256 核验

- 当前发布策略 `scripts/pages_publish_policy.json`：`schemaVersion=1`、`sitePath=/blog/`、根文件 8、显式文件 74（含 Math-Q1 18 项：2 个 JS、2 个 KaTeX 资源、13 个字体、1 个许可证）、无重复/无通配符/目录授权匹配、拒绝边界完整。
- 策略 SHA-256：`5a0c4d018a7b77b056016e7112083bf4c41c2d6d746eeb268661aebc3cd2c9e2`。
- 当前构建产物：
  - 文件数：**397**
  - 总字节：**10,346,315 B**
  - treeDigest：`a4e0061b05fad4b57390e47737489321e4149da1ab8dd2b54a75fe2109bb21d3`
  - 双次隔离构建复现、逐文件 SHA-256 与 manifest 一致、运行时闭合 `missingReferences=0`。
- 自托管数学资源 16 文件 / 475,368 B（13 个 WOFF2 字体 179,328 B），全部哈希与 `katex-provenance-final.json` 一致。
- 历史 M5C 证据（331 文件 / 8,394,309 B / 固定 treeDigest）仍由 L1 不可变契约独立核验，不受当前演进策略影响。

## 4. 结论

首屏 JS 硬预算 640,000 B 保持不放宽，本轮实测 609,151 B（余量 30,849 B）；数学资源全部按需加载，无公式页面零数学资源请求，SW 安装零数学预下载；当前发布白名单与依赖闭合完整，产物 397 文件及逐文件 SHA-256 全部通过核验。
