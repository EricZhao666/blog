# M5D：跨浏览器兼容性验证与最终工程治理收尾报告

- **阶段状态**：`M5D_PR_READY`（独立分支 `test/m5d-cross-browser-compatibility`，不自动合并、不直接推送 `main`、不变更 GitHub Pages 生产配置）
- **基线提交**：`origin/main` = `be3da20`（PR #79 已人工合并，`2026-12-24T05:14:25Z`）
- **生产发布状态**：GitHub Pages `build_type = workflow`（GitHub Actions 白名单静态产物发布，HTTPS 强制开启，自定义 404 启用，`https://ericzhao666.github.io/blog/`）

---

## 1. 前置基线实时核对（基于最新 `origin/main`）

以下数据全部在干净工作树（`test/m5d-cross-browser-compatibility`，基线 `be3da20`）中实际运行脚本核对生成，证据保存在 `docs/maintenance/m5d-cross-browser/`：

| 基线指标 | 实测值 | 核对脚本与证据文件 |
| --- | --- | --- |
| 文章 / 论文 / 图谱节点 | `126` 篇 / `302` 篇 / `573` 个 | `scripts/content_audit.py` → `baseline-content-audit.json` |
| 静态文章页 / Sitemap | `126` 个 / `143` 条 | `scripts/content_audit.py` → `baseline-content-audit.json` |
| 正式注册测试套件 | `117` 套（Chromium 四分片） | `tests/test68_maintenance_governance.py` |
| 首屏 JS / 硬预算 / 剩余预算 | `594,290 B` / `640,000 B` / `45,710 B` | `scripts/resource_budget.py` → `baseline-resource-budget.json` |
| `APP_VERSION` / `CACHE_VERSION` | `2026-12-23-1` | `scripts/resource_budget.py` → `baseline-resource-budget.json` |
| `assetDigest` | `d3ccceddf3e1d6e6063bc80885e093f2e2b479ee687f69f580d717ccbcdf81a9` | `scripts/resource_budget.py` → `baseline-resource-budget.json` |
| 生产白名单产物 | `331` 文件 / `8,401,545 B` / `treeDigest = 64f5bca01bc6bb2294d02db4baac9ff6ecd035052ddc0f7fa35b4c8046eb8bb6` | `scripts/pages_publish_artifact.py` → `baseline-artifact-check.json` |
| README 统计一致性 | `5/5 PASS` | `scripts/check_readme_stats.py` → `baseline-readme-stats.json` |
| GitHub Pages 来源 | `build_type: workflow`（GitHub Actions） | GitHub API 实查确认 |

---

## 2. 现有跨浏览器测试与引擎能力摸底

### 2.1 运行环境与引擎版本
- **Node.js**：`v22.23.5`
- **Playwright**：`1.64.1`
- **本地实测真实浏览器引擎**：
  - **Chromium**：`156.0.8078.4`
  - **Firefox**：`157.0`
  - **WebKit**：`27.2`

### 2.2 既有测试与 CDP 依赖审计
- **CI 现状**：`.github/workflows/tests.yml` 仅执行 Chromium 四分片（`PW_CHANNEL: chromium`），Firefox 与 WebKit 此前未接入远程 CI 门禁。
- **CDP 专属 API 审计**：扫描 `tests/browser/` 全部 86 个测试文件，仅 2 处使用 Chromium 专属 `newCDPSession`（`runtime-scalability.spec.js:673` 与 `sw-consistency.spec.js:427`），其余核心交互、安全、离线与发布边界套件均不依赖 CDP。
- **能力探测矩阵**（实测证据：`capabilities-chromium.json`、`capabilities-firefox.json`、`capabilities-webkit.json`）：
  - `serviceWorker`、`caches`、`indexedDB`、`localStorage`、`BroadcastChannel`、`crypto.getRandomValues`、`crypto.subtle`、`HTMLDialogElement`、`ResizeObserver`、`IntersectionObserver`、`backdrop-filter` 在三大引擎均为 `true`。
  - 严格 CSP（无 `unsafe-inline`/`unsafe-eval`）在三大引擎均真实阻断内联脚本执行（`inlineBlocked: true`），DOMPurify 均正确过滤 XSS 与 `javascript:` 协议。

---

## 3. 跨浏览器核心验证结果（A–F 矩阵）

新增跨浏览器核心专项 `tests/browser/cross-browser-m5d.spec.js`，直接基于 `scripts/pages_publish_artifact.py` 现场构建的 331 文件白名单产物在 `/blog/` 子路径启动真实 HTTP 服务器，系统覆盖 A–F 六大验证维度（M0–M6 共 33 项断言），并与既有 `cross-browser.spec.js`（77 项）和 `cross-browser-offline.spec.js`（30 项）联合在三大引擎实测：

| 套件 | 断言数 | Chromium 156 | Firefox 157 | WebKit 27.2 |
| --- | ---: | --- | --- | --- |
| `tests/browser/cross-browser.spec.js` | 77（+1 真机 OS IME 预期跳过） | **77/77 PASS** (21.5s) | **77/77 PASS** (26.9s) | **77/77 PASS** (25.0s) |
| `tests/browser/cross-browser-offline.spec.js` | 30 | **30/30 PASS** (25.3s) | **30/30 PASS** (36.2s) | **30/30 PASS** (25.8s) |
| `tests/browser/cross-browser-m5d.spec.js`（新增） | 33 | **33/33 PASS** (17.3s) | **33/33 PASS** (21.9s) | **33/33 PASS** (17.8s) |
| **合计** | **140** | **140/140 PASS** | **140/140 PASS** | **140/140 PASS** |

完整逐项矩阵见 `docs/maintenance/M5D_BROWSER_COMPATIBILITY_MATRIX.csv`。

### 3.1 缺陷与测试夹具发现
- **生产前端代码零兼容性缺陷**：三大引擎在核心页面、搜索、图谱、学习进度、跨标签页同步、编辑器懒加载、XSS/外链安全、严格 CSP、SW 离线与双版本交接、白名单产物边界、Giscus 外部阻断降级及桌面/移动响应式布局中均 **0 FAIL**。因此未对运行时 JS/CSS 做无谓改动，首屏 JS（`594,290 B`）、`APP_VERSION` / `CACHE_VERSION`（`2026-12-23-1`）与 `assetDigest` 保持零回归。
- **Playwright Firefox 离线模拟差异（测试夹具层）**：在 Playwright Firefox 157 中调用 `context.setOffline(true)` 会令网络栈在到达 Service Worker 前直接对 `127.0.0.1` 抛出 `NS_ERROR_OFFLINE`；改为在本地测试服务器侧主动断连（`setNetworkDown(true)`，与 `cross-browser-offline.spec.js` 一致）后，Firefox 真实命中 Service Worker 缓存并返回 126 篇已缓存首页内容。
- **WebKit 边界声明**：Playwright WebKit（`27.2`）基于桌面 WebKit 内核，可用于持续自动化回归验证，但**不等同于真机 iOS Safari / macOS Safari 完整验收**（例如 iOS 独立 PWA 生命周期、系统级软键盘视口回弹与 Safari ITP 存储配额策略仍需真机抽检）。

---

## 4. 跨浏览器 CI 门禁集成

新增独立工作流 `.github/workflows/cross-browser.yml`：
- **不改动既有 Chromium 四分片全量回归**：`.github/workflows/tests.yml` 保持 117 套 / 4 分片原样不变。
- **低成本精准矩阵**：仅在 `firefox`、`webkit` 上运行代表性跨浏览器核心三套件（`cross-browser.spec.js`、`cross-browser-offline.spec.js`、`cross-browser-m5d.spec.js`），并在 `chromium` 上运行新增的 `cross-browser-m5d.spec.js`，避免把 117 套全量测试在三引擎间重复三倍。
- **严格阻断策略**：不使用 `continue-on-error` 掩盖失败，`fail-fast: false` 保留多引擎诊断证据，最小只读权限 `permissions: { contents: read }`，不触碰 `pages-artifact-deploy.yml` 或 GitHub Pages 生产配置。

---

## 5. 最终工程治理收尾与内容增长演练

### 5.1 治理耦合清理（历史证据 vs 动态基线）
审查历史维护治理门禁发现两处将 G5E 时期固定文件数/变更集硬编码为当前永真等式的耦合点，会导致未来正常新增文章或论文时出现误报阻断：
1. **`tests/test68_maintenance_governance.py`（`N7`）**：移除对当前工作树硬编码 `331` 文件、`8,401,545 B`、与历史快照路径集完全相等以及固定 `expected_g5_changed` 的校验；保留冻结历史证据校验（`N5` / `N10` / `N12`），并对当前工作树保持双次构建可复现、白名单动态闭合、`APP_VERSION`/`CACHE_VERSION` 一致、首屏 JS ≤ `640,000 B` 以及 0 凭据/0 阻断审计。
2. **`scripts/verify_pages_tar.py`**：将 `EXPECTED['fileCount'] == 331` 固定等值改为 `EXPECTED['minFileCount'] = 331` 基线下限，正/负例与未知隐藏文件验证均以当次构建 `manifest['summary']` 为权威对照基准，同时继续严格拦截 `.nojekyll` 缺失、未知隐藏文件、禁止路径、符号链接与内容篡改。

### 5.2 隔离内容增长演练与回归结果
在独立临时副本中模拟新增 1 篇合成文章（`data/posts/<slug>.md` + `posts/<slug>.html` + 清单与 `sitemap.xml` 更新），证据记录于 `docs/maintenance/m5d-cross-browser/content-growth-drill.json`：
- **增长构建与可复现性**：白名单文件数由 `331` 自然增长至 `333`（`8,407,929 B`），HTML 页 `144`，Sitemap `144`，缺失引用 `0`，双次构建 `treeDigest` 完全一致且相对基线正确变化。
- **Pages tar 门禁**：`scripts/verify_pages_tar.py` 在增长副本上 **PASS**（`tarVerifyOk: true`）。
- **篡改负例验证**：向已打包目录注入未授权文件 `UNAUTHORIZED_DRILL.txt` 后，`verify_pages_tar.py --verify-dir` 立即阻断并报告精确路径与数量偏差（`blockedAsExpected: true`）。
- **本地回归验证**：
  - `python scripts/verify_pages_tar.py --root .`：**PASS**（`331` 文件、`8,401,545 B`、未知隐藏文件拒绝）
  - `python tests/test68_maintenance_governance.py`：**181/181 PASS, 0 FAIL**
  - `node tests/browser/publishing-boundary.spec.js`（Chromium）：**38/38 PASS, 0 FAIL**

---

## 6. 交付证据清单（`docs/maintenance/m5d-cross-browser/`）

- `baseline-artifact-check.json`：最新 `origin/main` 白名单产物双次构建核对结果
- `baseline-resource-budget.json`：首屏 JS/CSS/搜索/图谱与 `APP_VERSION`/`CACHE_VERSION`/`assetDigest` 基线
- `baseline-content-audit.json`：126 文章 / 302 论文 / 573 图谱节点 / 143 Sitemap 审计结果（0 BLOCKER）
- `baseline-readme-stats.json`：README 统计一致性核对（5/5 PASS）
- `capabilities-chromium.json` / `capabilities-firefox.json` / `capabilities-webkit.json`：三大引擎能力探测证据
- `pages-tar-verification.json`：去硬编码后的 Pages tar 正/负例与未知隐藏文件验证证据
- `content-growth-drill.json`：隔离内容增长（331 → 333）与篡改阻断演练证据

---

## 7. 已知限制与长期维护建议

1. **真机 Safari 抽检**：CI 中的 WebKit 覆盖桌面 WebKit 引擎回归，重大布局或 SW/PWA 改动发布前建议在真机 iOS Safari 与 macOS Safari 做一次手动抽检。
2. **跨浏览器套件边界**：新增通用交互、安全或发布边界断言优先沉淀到 `tests/browser/cross-browser-m5d.spec.js`；仅依赖 Chromium CDP 的底层性能剖析测试保留在既有 Chromium 四分片套件中。
3. **内容增长发布流程**：后续进入 Content-R10 等常规内容更新时，只需按统一发布契约更新内容与派生文件（静态页、sitemap、feed、搜索索引、图谱数据），动态白名单与 Pages tar 门禁将自动适配新规模，无需修改历史阶段证据文件。
