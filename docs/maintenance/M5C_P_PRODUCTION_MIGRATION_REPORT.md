# M5C-P：GitHub Pages 正式生产发布迁移与线上验收报告

- **当前阶段状态**：`M5C_PRODUCTION_ACCEPTED`（已获用户明确授权，完成 GitHub Pages 来源切换、正式 `deploy=true` 生产部署、331 项线上发布边界核验与双上下文真实浏览器验收）
- **预演验收状态**：`M5C_P_PREFLIGHT_ACCEPTED`（已于 PR #78 合入 `main`）
- **生成/更新时间（UTC）**：2026-12-24
- **仓库与工作树**：基于最新远程 `origin/main` 创建独立干净工作树（验收报告提交分支 `maintenance/m5c-p-production-acceptance`，未触碰旧版 M5B 工作树 `D:/workfunny/blog`，未改写 `docs/maintenance/m5c-publishing/` 中的 M5C / M5C-R 历史证据）
- **证据目录**：`docs/maintenance/m5c-production/`

---

## 0. 前置条件核验

| 检查项 | 核验结果 | 证据 |
| --- | --- | --- |
| PR #76（M5C 发布边界治理） | `MERGED`（2026-12-23T07:51:37Z） | `pre-migration-baseline.json` |
| PR #77（G5E 统一集成） | `MERGED`（2026-12-24T00:55:24Z） | `pre-migration-baseline.json` |
| PR #78（M5C-P 门禁与预演） | `MERGED`（2026-12-24T01:39:27Z，合并提交 `e7e9b26`） | `main-preflight-run.json` |
| 远程 `origin/main` 最终提交 | `e7e9b262348975ce3e59426c7fa7d4f11377af31`（无未经验收新提交） | `deploy-run.json` |
| 远程 CI 全量门禁 | `tests` Run [#51484362166](https://github.com/EricZhao666/blog/actions/runs/51484362166)（Attempt 3 全 6 个 Job `success`；Attempt 1 曾因 `version-handoff` 在 runner 上 600s 瞬时超时失败，全量重跑后 117/117 全通过） | `main-ci-tests-run.json` |
| `github-pages` 环境分支保护 | 仅允许 `main` 分支部署（`branch_policies: [{"id": 57028625, "name": "main", "type": "branch"}]`） | `github-pages-branch-policies.json` |
| 工作树隔离 | 基于 `origin/main` 独立干净 worktree，未使用 `D:/workfunny/blog` 旧 M5B 工作树 | `git worktree` |
| M5C 历史证据保留 | `docs/maintenance/m5c-publishing/` 未修改，`test68_maintenance_governance.py` N10/N12 通过 | 本地回归 |

### G5E 统一集成后 `main` 实测基线（非复制报告）

全部指标均在基于最新 `origin/main` 的干净工作树中通过实际脚本运行重新核对：

| 指标 | G5E 期望基线 | 最新 `main` 实测结果 | 一致性 | 证据文件 |
| --- | --- | --- | --- | --- |
| 正式测试套件 | 117 套 | 117 套 | 一致 | `pre-migration-baseline.json` |
| 文章 | 126 篇 | 126 篇 | 一致 | `main-content-audit.json` |
| 论文 | 302 篇 | 302 篇 | 一致 | `main-content-audit.json` |
| 图谱节点 | 573 个 | 573 个 | 一致 | `main-content-audit.json` |
| 静态文章页 | 126 个 | 126 个 | 一致 | `main-content-audit.json` |
| Sitemap 条目 | 143 条 | 143 条 | 一致 | `main-content-audit.json` |
| 内容审计 BLOCKER | 0 | 0（113 warnings / 4 manualReviews） | 一致 | `main-content-audit.json` |
| 首屏 JS | 594,290 B | 594,290 B | 一致 | `main-resource-budget.json` |
| 首屏 JS 硬预算 | 640,000 B | 640,000 B | 一致 | `main-resource-budget.json` |
| 剩余预算 | 45,710 B | 45,710 B | 一致 | `main-resource-budget.json` |
| 白名单文件数 | 331 个 | 331 个 | 一致 | `main-artifact-check.json` |
| 白名单总字节数 | 8,401,545 B | 8,401,545 B | 一致 | `main-artifact-check.json` |
| `treeDigest` | `64f5bca01bc6bb2294d02db4baac9ff6ecd035052ddc0f7fa35b4c8046eb8bb6` | 完全匹配 | 一致 | `main-artifact-check.json` |
| `APP_VERSION` / `CACHE_VERSION` | `2026-12-23-1` | `2026-12-23-1` / `2026-12-23-1` | 一致 | `pre-migration-baseline.json` |
| `assetDigest` | `d3ccceddf3e1d6e6063bc80885e093f2e2b479ee687f69f580d717ccbcdf81a9` | 完全匹配 | 一致 | `main-resource-budget.json` |

**与原 M5C（PR #76）基线差异说明**：原 M5C / M5C-R 阶段（PR #76）白名单产物为 331 文件 / 8,394,309 B / `treeDigest` `516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2`。PR #77（G5E 统一集成）合入 G1–G5 质量修复后，白名单文件集合保持 331 个不变，8 个运行时 JS 文件更新使总字节数变为 8,401,545 B（+7,236 B），`treeDigest` 更新为 `64f5bca01bc6bb2294d02db4baac9ff6ecd035052ddc0f7fa35b4c8046eb8bb6`。

---

## 1. 生产迁移前真实基线

所有线上数据均在切换前通过 GitHub Pages API 与真实 HTTP 请求现场采集（见 `pre-migration-pages-settings.json`、`pre-switch-pages-settings.json` 与 `pre-migration-baseline.json`）：

- **切换前 Pages 配置**：`build_type: legacy`、`source: {"branch": "main", "path": "/"}`、`status: built`、`custom_404: true`、`https_enforced: true`、`html_url: https://ericzhao666.github.io/blog/`。
- **切换前最近生产部署**：Build ID `1498204828`（`2026-12-24T00:55:25Z` – `00:55:57Z`），Deployment ID `8808050968`（`2026-12-24T00:56:07Z`）。
- **切换前线上探活**：18/18 运行时核心路径 HTTP `200` 且 SHA-256 与 `origin/main` 一致；16/16 非运行时代表路径（`README.md`、`package.json`、`package-lock.json`、`.gitignore`、`.gitattributes`、`tests/test8.js`、`tests/browser/runtime-reliability.spec.js`、`scripts/run_tests.py`、`scripts/release_candidate.py`、`docs/maintenance/M5B_R3_VERSION_HANDOFF_REPORT.md`、`docs/maintenance/m5b-r3/full-regression-summary.json`、`gen_notes_pages.js`、`gen_post_pages.js`、`data/static-post-pages.json`、`data/posts/manifest.json`、`notes/../README.md`）均返回 HTTP `200` 且非自定义 404，确认处于公开暴露状态。

---

## 2. 实际部署链路完整性门禁改造与 `deploy=false` 预演

1. **三阶段门禁架构（`.github/workflows/pages-artifact-deploy.yml` + `scripts/verify_pages_tar.py`）**：
   - `build`：白名单构建 `_site`、生成 `artifact-manifest.json`、双次隔离闭合校验与脱敏审计。
   - `package-verify`（`deploy=false` 与 `deploy=true` 均强制执行）：下载同次 `pages-site` 与 `artifact-manifest.json` 执行 `--verify-dir` 逐文件核验；调用官方 `actions/upload-pages-artifact@v5`（`include-hidden-files: true`）实际打包上传 `github-pages`；下载真实 `github-pages` 中的 `artifact.tar` 执行 `--verify-tar` 独立解包核验。
   - `deploy`（仅 `workflow_dispatch && inputs.deploy == 'true'`，`needs: [build, package-verify]`）：任一前置门禁失败即阻断进入 `deploy-pages`。
2. **两次真实 `deploy=false` 预演全部通过**：
   - **PR 分支预演**：[Run #51482264613](https://github.com/EricZhao666/blog/actions/runs/51482264613)（`2026-12-24T01:25:41Z` – `01:26:31Z`，`build` & `package-verify` `success`，`deploy` `skipped`，证据见 `actions-preflight-evidence/`）。
   - **合并后 `main`（`e7e9b26`）切换前最终预演**：[Run #51484730072](https://github.com/EricZhao666/blog/actions/runs/51484730072)（`2026-12-24T01:41:52Z`，`build` & `package-verify` `success`，`deploy` `skipped`；`downloaded-site-verification.json` 与 `actual-pages-tar-verification.json` 均为 `ok: true`，实际 `artifact.tar` 大小 `8,663,040 B` / 331 文件 / 仅含 `.nojekyll` 隐藏文件 / `treeDigest` 精确一致，证据见 `main-preflight-evidence/`）。

---

## 3. 正式生产切换与 `deploy=true` 生产部署

在确认所有切换前门禁全部通过（含 `tests` CI 全绿、`main` `deploy=false` 预演通过、迁移前持续浏览器会话就绪）后，按用户授权执行正式切换与部署：

### 3.1 GitHub Pages 配置前后对比

| 配置项 | 迁移前（`pre-switch-pages-settings.json`） | 迁移后（`post-switch-pages-settings.json`） |
| --- | --- | --- |
| `build_type` | `legacy` | **`workflow`（GitHub Actions）** |
| `html_url` | `https://ericzhao666.github.io/blog/` | `https://ericzhao666.github.io/blog/`（保持不变） |
| `https_enforced` | `true` | `true`（保持不变） |
| `custom_404` | `true` | `true`（保持不变） |
| 站点路径 | `/blog/` | `/blog/`（保持不变） |

### 3.2 正式生产部署记录

- **Workflow Run**：[pages-artifact-deploy #51488836051](https://github.com/EricZhao666/blog/actions/runs/51488836051)（`workflow_dispatch`，`ref: main`，`inputs.deploy = 'true'`）
- **部署提交 SHA**：`e7e9b262348975ce3e59426c7fa7d4f11377af31`
- **执行时间（UTC）**：`2026-12-24T02:09:20Z` – `2026-12-24T02:10:15Z`（总结论 `success`）
- **GitHub Deployment ID**：`8809312080`（`environment: github-pages`，`ref: main`，`created_at: 2026-12-24T02:10:01Z`）
- **三阶段 Job 结果**：
  - `build-pages-artifact`（ID `159119304435`，`02:09:24Z` – `02:09:47Z`）：`success`
  - `package-and-verify-pages-tar`（ID `159119519555`，`02:09:49Z` – `02:10:01Z`）：`success`
  - `deploy-github-pages`（ID `159119635079`，`02:10:05Z` – `02:10:15Z`）：`success`
- **同次运行已验证与实际部署 Artifact**：
  - `pages-site`：Artifact ID `17729225325`（`3,083,763 B`）
  - `github-pages`（实际部署的 Pages tar）：Artifact ID `17729130255`（压缩 `2,604,311 B`，`artifact.tar` 未压缩 `8,663,040 B`，331 文件 / 8,401,545 B，`treeDigest = 64f5bca01bc6bb2294d02db4baac9ff6ecd035052ddc0f7fa35b4c8046eb8bb6`，`downloaded-site-verification.json` 与 `actual-pages-tar-verification.json` 均为 `ok: true`）
  - `pages-artifact-evidence`：Artifact ID `17729015469`（`52,389 B`）
  - `pages-tar-verification-evidence`：Artifact ID `17729240286`（`1,770 B`）

---

## 4. 真实线上发布边界验收（独立 HTTP 客户端）

使用独立 Python HTTP 客户端（禁用浏览器 Service Worker 缓存、`Cache-Control: no-cache`、`Accept-Encoding: identity`、带时间戳防缓存参数）对线上 `https://ericzhao666.github.io/blog/` 执行全量核验（完整逐项结果见 `docs/maintenance/m5c-production/post-migration-http-boundary.json`）：

| 验收维度 | 检查总数 | 通过数 | 失败/暴露数 | 结论 |
| --- | --- | --- | --- | --- |
| 白名单文件逐项 HTTP 200 与 SHA-256 核验 | 331 | **331**（逐字节完全一致，含 `.nojekyll` 与 `404.html`） | 0 | **PASS** |
| GitHub Pages 平台特殊响应转换项 | 331 | 0（全部 331 项均为原样字节返回） | 0 | **PASS** |
| 原先公开的 16 个非运行时代表路径 | 16 | **16**（全部返回 HTTP `404` 自定义 404 页，不再提供原始文件） | 0 | **PASS** |
| 额外未授权路径（`.github/workflows/`、`docs/`、`scripts/`、`tests/`） | 7 | **7**（全部返回 HTTP `404`） | 0 | **PASS** |

> **边界说明**：GitHub Pages 生产站点发布边界已收紧为 331 个白名单运行时文件，原有 16 个非运行时路径及仓库维护/测试/脚本目录均已不可通过 Pages 访问；公开 GitHub 仓库本身的历史代码与文档文件仍保持原有仓库可见性，两者概念不混淆。

---

## 5. 真实浏览器双上下文功能与迁移连续性验收

### 5.1 迁移前保留浏览器上下文连续性验收（`browser-continuity-verification.json`）

在切换 GitHub Pages 来源**之前**（`2026-12-24T02:08:02Z`，此时线上仍为 `legacy main:/`），使用 Playwright 持久化 Chromium 上下文打开 `https://ericzhao666.github.io/blog/` 与 `#/editor` 两个标签页：

- **切换前状态**：Service Worker 已接管页面（`controllerScript: https://ericzhao666.github.io/blog/sw.js`，缓存 `blog-2026-12-23-1`、`blog-rt-2026-12-23-1`），首页渲染 126 篇文章卡片；编辑器写入未保存本地草稿（标记 `M5C_P_CONTINUITY_MARKER_20261224`，确认写入 `localStorage.blog_draft`）；在两标签页注入内存态令牌 `window.__M5C_PRE_MIGRATION_TOKEN__`。
- **切换并完成 `deploy=true` 后（手动刷新前）**：
  - 首页与编辑器内存态令牌均保持完整（`tokenIntact: true`），`forcedReloadDetected: false`，`unexpectedNavsBeforeReload: []` — **证明旧页面未被强制刷新**。
  - 编辑器输入内容与 `localStorage.blog_draft` 均完整保留（`titleIntact: true`, `contentHasMarker: true`, `localStorageHasMarker: true`） — **证明未保存草稿未丢失**。
  - `errors503BeforeReload: []` — **无新增版本 503 错误**。
- **用户首次手动刷新后**：
  - 编辑器草稿标题与正文完整恢复（`titleRestored: true`, `contentRestored: true`, `localStorageIntact: true`）。
  - 首页正常加载 126 篇文章卡片（`bodyTextLen: 2382`），SW 持续健康接管，`total503Errors: 0`，`pageErrors: []`。

### 5.2 全新浏览器上下文全功能验收（`browser-fresh-verification.json`）

部署完成后启动全新隔离 Chromium 上下文，对 `https://ericzhao666.github.io/blog/` 执行全功能回归（**16/16 全部 PASS**，0 个 503 错误，0 个 `pageerror`，0 个 CSP 违规）：

- **首页与 CSP**：HTTP `200`，标题 `Eric's Notebook`，126 篇文章卡片正常渲染，严格 CSP `<meta http-equiv="Content-Security-Policy">` 生效且 0 违规。
- **Service Worker 首次安装、接管与离线访问**：首次访问自动注册激活 `sw.js`（缓存 `blog-2026-12-23-1`、`blog-rt-2026-12-23-1`）；刷新后获得 `controller`；切换 `offline=true` 离线重载首页成功渲染（`bodyLen: 1952`）。
- **搜索与核心 SPA 路由**：搜索 `RAG` 返回匹配条目；`#/knowledge`、`#/graph`（SVG/Canvas 渲染正常）、`#/courses`、`#/lab`、`#/notes`、`#/post/vla-model-intro` 全部正常渲染且 0 CSP 违规。
- **编辑器与草稿恢复**：`#/editor` 写入草稿后重载完整恢复（`restoredHasMarker: true`）。
- **静态文章页、笔记页、Canonical 与 Giscus**：`/posts/vla-model-intro.html`、`/posts/agv-amr-factory-logistics.html`、`/notes/index.html` 均返回 HTTP `200`；`link[rel="canonical"]`、CSP 与 Giscus 挂载配置均生效。
- **RSS 与 Sitemap**：`/feed.xml` HTTP `200`（`53,997 B` 合法 XML）；`/sitemap.xml` HTTP `200`（精确 **143** 条 `<url>`）。

---

## 6. 回滚方案与已知限制

### 6.1 可执行回滚方案

若后续发布出现核心页面不可访问、必要运行时资源缺失、产物与 manifest 不一致、CSP 阻断核心功能、SW 版本交接失败或草稿恢复异常，按以下优先级处理：

1. **优先方案（推荐）：重部署上一份已知正常的白名单产物**
   ```bash
   gh workflow run pages-artifact-deploy.yml --ref <LAST_KNOWN_GOOD_REF> -f deploy=true
   ```
2. **紧急兜底方案（仅在必要且经人工批准后执行）：恢复 legacy `main:/` 来源**
   ```bash
   gh api --method PUT repos/EricZhao666/blog/pages \
     -f build_type=legacy \
     -f "source[branch]=main" \
     -f "source[path]=/"
   ```
   > **风险提示**：恢复 legacy `main:/` 来源将导致仓库根目录下的非运行时文件重新对公网 Pages 可读，仅作为紧急恢复可用性的最后手段。

### 6.2 已知限制

- 生产发布已切换为显式手动触发（`workflow_dispatch` + `deploy=true`），后续合并到 `main` 的代码不会自动触发 Pages 发布，需按既定发布门禁手动执行 `pages-artifact-deploy.yml` 并传入 `deploy=true`。
- 公开 GitHub 仓库的源码可见性独立于 GitHub Pages 静态发布边界；Pages 发布边界仅控制 `https://ericzhao666.github.io/blog/` 站点对外托管的文件集合。

---

## 验收标记

- **最终验收状态**：`M5C_PRODUCTION_ACCEPTED`
- **基线保持确认**：117 套正式测试 / 126 篇文章 / 302 篇论文 / 573 个图谱节点 / 143 条 Sitemap / 首屏 JS `594,290 B`（≤ `640,000 B` 硬预算）/ 内容审计 0 BLOCKER / 331 白名单文件 100% 线上逐字节吻合 / 16 非运行时代表路径 100% 拦截。
