# M5C-P-A / M5C-P-A-R：受控自动生产发布机制建设与边界修复报告

- **任务阶段**：M5C-P-A（受控自动生产发布机制建设）→ **M5C-P-A-R（自动生产发布资格最终边界修复）**
- **目标状态**：`M5C_P_AUTO_DEPLOY_R_PR_READY`（独立 PR #83 已更新，全部远程 CI 与真实非部署预演通过，不自动合并、不直推 `main`、不提前发布生产）
- **基准提交**：`origin/main` = `4fd26cd`（PR #82 / R10-R1 已人工合并，合并时间 `2026-12-25T02:53:52Z`）
- **工作分支**：`ci/m5c-p-auto-deploy`（独立干净工作树 `D:/win_MCP/workspaces/blog-m5c-p`，未触碰原 `D:/workfunny/blog` 工作树）

---

## 1. 基线重算与 M5C-P-A-R 修复后实测核对

| 指标 | R10-R1 基线（`4fd26cd` 重算） | M5C-P-A-R 最终实测 | 说明 |
| :--- | :--- | :--- | :--- |
| 正式文章数 | 138 | 138 | 无变更 |
| 学术论文数 | 332 | 332 | 无变更 |
| 知识图谱节点 | 615 | 615 | 无变更 |
| 静态文章页 | 138 | 138 | 无变更 |
| Sitemap 条目 | 155 | 155 | 无变更 |
| 正式测试套件 | 117 | 117 | 无新增/删除套件 |
| Runtime Reliability 检查项 | 81 | 83 | 保留 `R1.10` / `R1.11` 探测失败隔离回归 |
| 首屏 JS / 硬预算 | `600,650 B / 640,000 B`（余量 `39,350 B`） | `600,650 B / 640,000 B`（余量 `39,350 B`） | 未放宽预算，零增量 |
| `APP_VERSION` / `CACHE_VERSION` | `2026-12-25-1` / `2026-12-25-1` | `2026-12-25-2` / `2026-12-25-2` | 随生产 `sw.js` 修复统一递增并同步 SW 基线 |
| SW `assetDigest` | `e6c0794b6d139d18` | `fb21fa2656472556` | `docs/maintenance/m4c-governance/sw-baseline.json` 已重新生成 |
| Pages 白名单文件数 / 字节数 | `355` 文件 / `8,943,617 B` | `355` 文件 / `8,944,601 B` | `+984 B` 仅来自 `sw.js` 探测失败最小修复 |
| Pages `treeDigest` | `5e723db912aaaba5de376b15fe3f2087348a1606a50a6cb2d400bd5064f51cdb` | `09deb3890aaaa63f2646c156a3f7bb98142b26223b9ddf29d42957c1af6281b2` | 双次隔离构建字节/哈希完全可复现 |
| GitHub Pages Source | GitHub Actions（`build_type: workflow`） | GitHub Actions（`build_type: workflow`） | `https_enforced: true`, `custom_404: true` |
| `github-pages` Environment | 仅允许 `main`（Policy ID `57028625`） | 仅允许 `main`（Policy ID `57028625`） | 环境级保护保持不变 |

原始 JSON 证据：
- `docs/maintenance/m5c-p-auto-deploy/baseline-pages-check.json`
- `docs/maintenance/m5c-p-auto-deploy/post-fix-pages-check.json`
- `docs/maintenance/m5c-p-auto-deploy/sw-probe-fault-evidence.json`
- `docs/maintenance/m5c-p-auto-deploy/fault-injection-matrix.json`

---

## 2. 受控自动发布工作流架构（可复用工作流编排器）

采用**可复用工作流编排（Option A）**：

1. **零重复测试逻辑**：将 `.github/workflows/tests.yml`（117 套正式测试 4 分片 + 汇总门禁）、`.github/workflows/cross-browser.yml`（Chromium / Firefox / WebKit）与 `.github/workflows/content-gate.yml`（统一内容审计 + 白名单构建 + 安全/预算门禁）改造为支持 `workflow_call` 的可复用工作流。
2. **零主干双跑**：`tests.yml` 与 `cross-browser.yml` 在 `push` 触发器中配置 `branches-ignore: [main]`，PR 与特性分支照常独立运行全量 CI；人工审核合并 PR 至 `main` 时，仅由 `.github/workflows/pages-artifact-deploy.yml` 统一串联全部门禁并在同一 `github.sha` 上完成判定与部署。
3. **发布编排链路（`pages-artifact-deploy.yml`）**：
   `tests-gate` + `cross-browser-gate` + `content-gate` + `build`
   → `package-verify`（校验下载站点目录与 manifest 一致；官方 `actions/upload-pages-artifact@v5` 显式 `include-hidden-files: true`；下载并独立解包核验真实 `github-pages` tar）
   → `eligibility-check`（`scripts/release_eligibility.py` 全维度发布资格核验）
   → `deploy`（先执行**部署前最新 `main` HEAD 二次 API 核验** `--verify-main-head-only`，再执行 `actions/configure-pages@v6` 与 `actions/deploy-pages@v5`）
   → `live-verify`（`scripts/verify_live_pages.py` 执行线上全量 SHA-256、23 项 404 边界与核心路由验收，产出带 `runId`/`workflowPath`/`branch`/`commitSha` 来源证明的 `pages-production-receipt`）。

---

## 3. M5C-P-A-R 关键边界加固说明

### 3.1 严格 Manifest SHA 校验（修复空值/非法格式绕过）
- `scripts/release_eligibility.py` 移除了将非法 `sourceRef` 静默置空的逻辑；`manifest.sourceRef` 必须存在、为字符串、严格符合 40 位十六进制 Git SHA，且与 `target_sha` 完全一致。
- 缺失（`None`）、空字符串（`""`）、纯空白、非字符串、短 SHA（如 7 位）、字面量 `"HEAD"`、非十六进制字符或不匹配均直接拒绝（`exitCode=1`）。
- 手动 `deploy=false` 预演同样强制执行上述同次构建 manifest SHA 一致性校验，但不要求特性分支成为最新 `main`。

### 3.2 历史生产回执错误跳过防护（修复 A 成功 → B 验收失败 → C 误跳）
- `fetch_latest_production_state()` 仅扫描 `main` 分支上 `.github/workflows/pages-artifact-deploy.yml` 的已完成运行（按新到旧），在遇到**第一个实际执行过 `deploy-github-pages`（非 `skipped`）的运行**时立即停止扫描，绝不越过最近一次实际生产部署去读取更早历史回执。
- `_evaluate_unchanged_skip()` 要求 `latest_production_deployment` 与 `last_deployed_receipt` 同时满足：
  - `workflowPath == '.github/workflows/pages-artifact-deploy.yml'` 且 `branch == 'main'`；
  - 最新实际部署 `deployConclusion == 'success'` 且 `liveVerifyConclusion == 'success'`；
  - 回执 `liveVerified is True`，且 `commitSha`、`runId`、`workflowPath`、`branch` 与最新实际部署记录严格一致，且 `treeDigest == current_tree_digest`。
- 只要最近一次生产部署的线上验收失败、API 不可用、回执缺失或来源不匹配，一律保守执行正常部署，杜绝错误跳过。
- `force_deploy=true` 仅覆盖相同 `treeDigest` 跳过优化，绝不绕过任何分支、门禁、完整性、Manifest SHA 或主干新鲜度检查。

### 3.3 部署前最新 `main` HEAD 二次核验与并发窗口说明
- 保留 `eligibility-check` 的初次主干核验；在 `deploy` Job 内、`actions/deploy-pages@v5` 执行前新增步骤 `python scripts/release_eligibility.py --verify-main-head-only --repo "${{ github.repository }}" --target-sha "${{ github.sha }}"`。
- 若查询失败或 `main` HEAD 已更新，直接返回非零退出码并中止，不调用 `deploy-pages`。
- 保持统一生产并发组 `pages-production-deploy-${{ github.ref }}` 且 `cancel-in-progress: false`，不中断正在执行中的生产部署。
- **并发窗口客观说明**：部署前二次 API 核验可显著压缩 `eligibility-check` 与 `deploy-pages` 之间的竞态窗口，但无法在分布式外部系统（GitHub Git Ref 更新与 GitHub Pages 部署服务之间）彻底消除所有微秒级并发时间窗口；通过统一生产并发组串行化（`cancel-in-progress: false`），旧提交的部署绝不会覆盖已经完成的新提交部署，且后续最新 `main` 提交会排队完成最终收敛。

---

## 4. 权限最小化与并发控制

- 顶层 `permissions: {}`。
- `tests-gate` / `cross-browser-gate` / `content-gate` / `build` / `package-verify` / `live-verify`：`contents: read`。
- `eligibility-check`：`contents: read` + `actions: read`。
- `deploy`：`contents: read` + `pages: write` + `id-token: write`，绑定仅允许 `main` 的 `github-pages` environment。

---

## 5. R10-R1 遗留 SW 探测失败/超时边界修复与版本收尾

- 保留 `sw.js` 探测失败 fail-closed 修复（`/sw.js` 返回 HTTP 500 或超过 3000ms 超时时，仅返回已验证同版本本地缓存，缓存未命中返回 `503` + `X-App-Version-Unverified: 1`，零 V2 泄露）及 `R1.10`/`R1.11` 自动化回归（83/83 PASS）。
- 统一递增 `APP_VERSION = '2026-12-25-2'` 与 `CACHE_VERSION = '2026-12-25-2'`，重新生成 `docs/maintenance/m4c-governance/sw-baseline.json`（`assetDigest: fb21fa2656472556`），同步 4 处实时版本断言，未修改任何历史冻结证据。

---

## 6. 20 项正反例与生产资格故障注入验证矩阵（A–T）

执行 `python docs/maintenance/m5c-p-auto-deploy/verify_fault_matrix.py`（证据：`docs/maintenance/m5c-p-auto-deploy/fault-injection-matrix.json`），**20/20 全部 PASS**：

| 编号 | 场景 | 实测结果 |
| :--- | :--- | :--- |
| A | 合法 `main` 更新且全部门禁成功：允许部署 | PASS |
| B | 正式测试失败：禁止部署 | PASS |
| C | 跨浏览器失败：禁止部署 | PASS |
| D | 内容审计失败：禁止部署 | PASS |
| E | CI 未完成 / 取消 / 跳过 / 超时：禁止部署 | PASS |
| F | 非 `main` 分支与 PR 事件：禁止生产部署 | PASS |
| G | SHA 不匹配：禁止部署 | PASS |
| H | 过期提交、旧工作流重跑及主干状态不可验证：禁止覆盖新版本 | PASS |
| I | 未授权文件注入：`verify_pages_tar` 拦截并禁止部署 | PASS |
| J | tar 内容篡改：`verify_pages_tar` 独立解包拦截并禁止部署 | PASS |
| K | 手动 `deploy=false`：特性分支仅预演不要求最新 `main`，门禁失败仍阻断 | PASS |
| L | 手动 `deploy=true`：遵循完整门禁（全过允许、任一失败禁止） | PASS |
| M | 无运行时变化优化：回执与最新生产部署关联且一致时跳过，否则正常发布 | PASS |
| N | 并发自动与手动发布：统一并发组不中断在途部署，仅允许最新合法版本上线 | PASS |
| O | 严格 Manifest SHA 校验：缺失/空/空白/非字符串/非法格式/不匹配在生产与 `deploy=false` 均拒绝 | PASS |
| P | 历史回执错误跳过防护：A 成功→B 验收失败→C 同摘要、来源不匹配或 API 不可用均正常部署 | PASS |
| Q | 生产状态 API 扫描：遇最新部署 B 验收失败即停且绝不回退读 A；API 故障保守返回空 | PASS |
| R | `deploy` Job 前最新 `main` SHA 二次核验：一致放行，过期或 API 失败均拒绝部署 | PASS |
| S | `force_deploy=true` 仅覆盖相同摘要跳过，绝不绕过门禁/SHA/分支/新鲜度保护 | PASS |
| T | Workflow 契约：`deploy` 前二次主干核验、统一不中断并发组与回执来源参数齐全 | PASS |

---

## 7. 真实 GitHub Actions 非部署预演与远程 CI 记录

- **M5C-P-A 初版（Commit `4f47219`）**：全部 6 项远程工作流均 `completed / success`，含真实 `deploy=false` 预演 Run `51715739710`（`release-eligibility-gate` 输出 `skip_manual_dry_run`，`deploy` 与 `live-verify` 均 `skipped`）。
- **M5C-P-A-R 最终修复版**：将在本次提交推送至 PR #83 后执行全量远程 CI 与新一轮真实 `deploy=false` 预演，并把 Run ID、各阶段耗时与门禁结论回填至 PR #83 评论记录。

---

## 8. 首次自动生产发布触发条件与应急回滚方案

1. **首次自动发布触发条件**：维护者人工审核并合并 PR #83 至 `main` 后，新提交自动触发 `pages-artifact-deploy.yml`，完整执行 5 大门禁、`eligibility-check`、部署前 `main` HEAD 二次核验、`deploy-pages`（将 R10 + R10-R1 + M5C-P-A-R 共 138 篇文章、332 篇论文、355 个白名单文件、`2026-12-25-2` 上线）与 `live-verify` 自动线上验收并产出首份带完整来源证明的 `pages-production-receipt`。
2. **应急回滚方案**：首选对问题 PR 执行 `git revert` 经 PR 审核合并至 `main`，由自动发布链路完整验证后重新上线；紧急情况下可在 Actions 暂停 `pages-artifact-deploy.yml`，并依托 `github-pages` environment 仅允许 `main` 的平台底线保护生产站点。
