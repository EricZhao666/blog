# M5C-P-A：受控自动生产发布机制建设报告

- **任务阶段**：M5C-P-A（受控自动生产发布机制建设）
- **目标状态**：`M5C_P_AUTO_DEPLOY_PR_READY`（独立 PR 已开启，全部远程 CI 与真实非部署预演通过，不自动合并、不直推 `main`、不提前发布生产）
- **基准提交**：`origin/main` = `4fd26cd`（PR #82 / R10-R1 已人工合并，合并时间 `2026-12-25T02:53:52Z`）
- **工作分支**：`ci/m5c-p-auto-deploy`（独立干净工作树 `D:/win_MCP/workspaces/blog-m5c-p`，未触碰原 `D:/workfunny/blog` 工作树）

---

## 1. 基线重算与修复后实测核对

| 指标 | R10-R1 基线（`4fd26cd` 重算） | M5C-P-A 修复后实测 | 说明 |
| :--- | :--- | :--- | :--- |
| 正式文章数 | 138 | 138 | 无变更 |
| 学术论文数 | 332 | 332 | 无变更 |
| 知识图谱节点 | 615 | 615 | 无变更 |
| 静态文章页 | 138 | 138 | 无变更 |
| Sitemap 条目 | 155 | 155 | 无变更 |
| 正式测试套件 | 117 | 117 | 无新增/删除套件 |
| Runtime Reliability 检查项 | 81 | 83 | 新增 `R1.10` / `R1.11` 探测失败隔离回归 |
| 首屏 JS / 硬预算 | `600,650 B / 640,000 B`（余量 `39,350 B`） | `600,650 B / 640,000 B`（余量 `39,350 B`） | 未放宽预算，零增量 |
| `APP_VERSION` / `CACHE_VERSION` | `2026-12-25-1` / `2026-12-25-1` | `2026-12-25-1` / `2026-12-25-1` | 保持一致 |
| Pages 白名单文件数 / 字节数 | `355` 文件 / `8,943,617 B` | `355` 文件 / `8,944,601 B` | `+984 B` 仅来自 `sw.js` 探测失败最小修复 |
| Pages `treeDigest` | `5e723db912aaaba5de376b15fe3f2087348a1606a50a6cb2d400bd5064f51cdb` | `06c9c47481901718b3df114cc5b82d578e58076335cbae10a66b0e86139bf4b8` | 两次构建字节/哈希完全可复现 |
| GitHub Pages Source | GitHub Actions（`build_type: workflow`） | GitHub Actions（`build_type: workflow`） | `https_enforced: true`, `custom_404: true` |
| `github-pages` Environment | 仅允许 `main`（Policy ID `57028625`） | 仅允许 `main`（Policy ID `57028625`） | 环境级保护保持不变 |

基线重算与修复后产物核验原始 JSON 证据分别保存在：
- `docs/maintenance/m5c-p-auto-deploy/baseline-pages-check.json`
- `docs/maintenance/m5c-p-auto-deploy/post-fix-pages-check.json`

---

## 2. 受控自动发布工作流架构（可复用工作流编排器）

经过评估，采用**可复用工作流编排（Option A）**：

1. **零重复测试逻辑**：将现有 `.github/workflows/tests.yml`（117 套正式测试 4 分片 + 汇总门禁）、`.github/workflows/cross-browser.yml`（Chromium / Firefox / WebKit 跨浏览器矩阵）与 `.github/workflows/content-gate.yml`（统一内容审计 + 白名单构建 + 安全/预算门禁）统一改造为支持 `workflow_call` 的可复用工作流。
2. **零主干双跑**：`tests.yml` 与 `cross-browser.yml` 在 `push` 触发器中配置 `branches-ignore: [main]`，确保 PR 与特性分支仍独立运行全量 CI；当人工审核合并 PR 到 `main` 时，仅由 `.github/workflows/pages-artifact-deploy.yml` 作为唯一编排器触发，在同一 `github.sha` 上串联全部门禁并决定是否执行生产部署。
3. **发布编排链路（`pages-artifact-deploy.yml`）**：
   - **触发器**：`push: branches: [main]` + `workflow_dispatch`（`deploy` 默认 `'false'`，`force_deploy` 默认 `'false'`）；禁止 `pull_request` / `schedule` / `release` 触发生产部署。
   - **完整有向无环图**：
     `tests-gate` + `cross-browser-gate` + `content-gate` + `build`
     → `package-verify`（下载同次白名单站点产物并校验目录与 manifest 一致；使用官方 `actions/upload-pages-artifact@v5` 且显式 `include-hidden-files: true` 打包 `github-pages` tar；独立解包并逐文件校验 tar SHA-256 与安全边界）
     → `eligibility-check`（运行 `scripts/release_eligibility.py` 执行全维度发布资格与防回滚核验）
     → `deploy`（仅当 `eligibility-check` 输出 `should_deploy == 'true'`、`github.ref == 'refs/heads/main'`、且全部前置门禁 `result == 'success'` 时执行 `actions/deploy-pages@v4`）
     → `live-verify`（仅当 `deploy` 成功时运行 `scripts/verify_live_pages.py` 执行真实线上验收并上传可信回执 `pages-production-receipt`）。

---

## 3. 自动发布资格规则与防过期/防回滚保护（`scripts/release_eligibility.py`）

`scripts/release_eligibility.py` 作为确定性门禁决策器，严格执行以下准入条件（任一不满足即阻断部署，不允许静默绕过）：

1. **分支与事件约束**：生产部署仅允许 `refs/heads/main` 上的 `push` 事件，或 `refs/heads/main` 上显式指定 `deploy=true` 的 `workflow_dispatch` 事件；任何非 `main` 分支、`pull_request` 事件、或手动 `deploy=false` 均不允许进入 `deploy`（`deploy=false` 返回 `skip_manual_dry_run` 仅完成预演）。
2. **同提交全部门禁强制成功**：`tests-gate`、`cross-browser-gate`、`content-gate`、`build`、`package-verify` 五大前置 job 结论必须全部为 `success`（`failure` / `cancelled` / `skipped` / `timed_out` 一律阻断），且 `manifest.sourceRef`（构建 SHA）与当前 `github.sha` 严格一致。
3. **防过期提交与防旧工作流重跑**：调用 GitHub API 实时校验 `refs/heads/main` 当前最新 HEAD SHA；若当前运行 SHA 与实时 `main` HEAD 不一致（旧提交排队或旧运行手动重跑），直接拒绝部署（`stale_commit`）；若无法验证实时 `main` HEAD（API 失败或缺失），默认保守拒绝（`main_head_unverifiable`），绝不覆盖已上线的新版本。
4. **无运行时变化智能跳过（安全降级）**：仅当存在上一份**经过线上验收通过**的 `pages-production-receipt` 且其 `verified == true`、`treeDigest` 与本次 `manifest.summary.treeDigest` 完全一致、且未指定 `force_deploy=true` 时，才输出 `skip_unchanged_tree_digest` 跳过重复部署；若历史回执缺失、损坏或未通过线上验收，则按正常流程发布。

---

## 4. 权限最小化与并发控制

- **顶层零权限**：`pages-artifact-deploy.yml` 顶层强制声明 `permissions: {}`。
- **分 job 最小权限**：
  - `tests-gate` / `cross-browser-gate` / `content-gate` / `build` / `package-verify` / `live-verify`：仅 `contents: read`。
  - `eligibility-check`：`contents: read` + `actions: read`（用于读取最新 `pages-production-receipt` 与校验 `main` HEAD）。
  - `deploy`：仅 `contents: read`、`pages: write`、`id-token: write`，且绑定受保护的 `github-pages` environment（仅允许 `main` 分支部署）。
- **统一并发控制**：
  ```yaml
  concurrency:
    group: pages-production-deploy-${{ github.ref }}
    cancel-in-progress: false
  ```
  自动 `push` 与手动 `workflow_dispatch` 共享同一并发组且设置 `cancel-in-progress: false`，确保在途部署不被半途打断；后续排队运行启动后，由 `eligibility-check` 的实时 `main` HEAD 校验自动拦截过期提交，只允许最新合法版本上线。

---

## 5. 部署后自动线上验收（`scripts/verify_live_pages.py`）

生产部署完成后，`live-verify` job 自动对 `https://ericzhao666.github.io/blog/` 执行独立 HTTP 客户端验收（带 `Cache-Control: no-cache` 与有界 CDN 传播重试，默认最多 8 轮、间隔 15s）：

1. **HTTPS 与版本契约**：验证站点为 HTTPS 200，`index.html` 与 `sw.js` 的 `APP_VERSION` / `CACHE_VERSION` 均与本次发布一致。
2. **全量白名单 SHA-256 逐项核对**：对本次 `artifact-manifest.json` 全部 355 个白名单文件逐一拉取并核对 SHA-256（含 `.nojekyll` 存在性及自定义 404 识别）。
3. **发布边界 404 核验**：核验 16 个历史公开非运行时路径 + 7 个额外敏感/构建路径（`docs/`、`tests/`、`scripts/`、`README.md`、`package.json`、`gen_post_pages.js`、`data/posts/manifest.json` 等共 23 项）均返回 404 且不暴露原始文件。
4. **核心入口可用性**：核验首页、抽样静态文章页、笔记页、`rss.xml` 与 `sitemap.xml` 状态与内容完整性。
5. **可信发布回执**：仅当全部验收项 PASS 时输出 `verified: true` 的 `pages-production-receipt.json` 并上传为 Actions artifact，供后续发布的无变化跳过逻辑作为唯一可信依据。

---

## 6. R10-R1 遗留 SW 探测失败/超时边界验证与最小修复

针对 R10-R1 遗留的“当旧版客户端 `V1` 存活、服务端升级至 `V2`，但 `/sw.js` 探测请求返回 HTTP 500 或超过 3000ms 超时、而新版 `V2` 延迟资源本身可访问”边界场景：

- **修复前缺陷实测复现**：在真实 Chromium 中注入上述故障后，原 `sw.js` 的 `guardVersionSensitive` 在 `fetchServerVersion()` 返回 `null` 时按离线宽容逻辑直接放行网络请求，导致 `V1` 页面拉取到了 `V2` 的 `js/codefiles.js`（HTTP 200，`window.__CODEFILES_MARK__ = "V2"`），并将 `V2` 的 `js/tech-navigation.js` 写入了 `V1` 的 `CACHE_RT`。
- **最小 fail-closed 修复（`sw.js`）**：
  - 新增 `versionUnverifiedResponse()`（返回 HTTP `503`、`X-App-Version-Unverified: 1`、`Cache-Control: no-store`、`{"error":"version_probe_failed","version":CACHE_VERSION}`）。
  - 为 `guardVersionSensitive` 增加 `cacheFallback` 参数并在全部 5 条版本敏感 `fetch` 路由中传入 `matchAny(req)` / `matchCore(key)`：当 `fetchServerVersion()` 返回 `null`（HTTP 500、3000ms 超时或离线）时，**仅返回已验证的同版本本地缓存**（HTTP 200，零网络请求）；本地缓存未命中时直接返回 `503` 阻止未验证网络资源（零 `V2` 泄露）。
- **真实 Chromium 故障注入复测结果**（证据：`docs/maintenance/m5c-p-auto-deploy/sw-probe-fault-evidence.json`，`allChecksPassed: true`，`v2NetworkLeaksCount: 0`）：
  - `/sw.js` HTTP 500 + 未缓存资源 → `503`（`X-App-Version-Unverified: 1`），无 `V2` 泄露。
  - `/sw.js` HTTP 500 + 已缓存资源 → `200`（`hasV1: true, hasV2: false`）。
  - `/sw.js` 4000ms 延迟（>3000ms 超时）+ 未缓存资源 → `3013ms` 返回 `503`，无 `V2` 泄露；已缓存资源 → `3015ms` 返回 `200`（`V1` 本地缓存）。
  - 真实离线 + 已缓存资源 → `200`（`V1` 本地缓存）；未缓存资源 → `503`。
  - 正常版本切换（`/sw.js` 返回 `V2`）→ `503`（`X-App-Version-Mismatch: 1`）。
- **自动化回归纳入**：在 `tests/browser/runtime-reliability.spec.js` 新增 `R1.10` 与 `R1.11`（总检查项由 81 项增至 83 项），全量通过。

---

## 7. 14 项正反例与故障注入验证矩阵（A–N）

执行 `python docs/maintenance/m5c-p-auto-deploy/verify_fault_matrix.py`（证据：`docs/maintenance/m5c-p-auto-deploy/fault-injection-matrix.json`），**14/14 全部 PASS**：

| 编号 | 场景 | 预期结果 | 实测结果 |
| :--- | :--- | :--- | :--- |
| A | 合法 `main` 更新且全部门禁成功 | 允许部署 | PASS |
| B | 正式测试失败 | 禁止部署 | PASS |
| C | 跨浏览器失败 | 禁止部署 | PASS |
| D | 内容审计失败 | 禁止部署 | PASS |
| E | CI 未完成 / 取消 / 跳过 / 超时 | 禁止部署 | PASS |
| F | 非 `main` 分支与 PR 事件 | 禁止生产部署 | PASS |
| G | SHA 不匹配（manifest SHA ≠ 当前 SHA） | 禁止部署 | PASS |
| H | 过期提交、旧工作流重跑及主干状态不可验证 | 禁止覆盖新版本 | PASS |
| I | 未授权文件注入 | `verify_pages_tar` 拦截并禁止部署 | PASS |
| J | tar 内容篡改 | `verify_pages_tar` 独立解包拦截并禁止部署 | PASS |
| K | 手动 `deploy=false` | 仅预演并跳过生产部署（门禁失败仍阻断） | PASS |
| L | 手动 `deploy=true` | 遵循完整门禁（全过允许、任一失败禁止） | PASS |
| M | 无运行时变化优化 | 可信摘要一致跳过；缺失或未验收时正常发布 | PASS |
| N | 并发自动与手动发布 | 统一并发组不中断在途部署，仅允许最新合法版本上线 | PASS |

---

## 8. 真实 GitHub Actions 非部署预演与远程 CI 记录

> 注：本节将在 PR 创建并在分支 `ci/m5c-p-auto-deploy` 上执行真实 `workflow_dispatch (deploy=false)` 预演后回填实际 Run ID、各阶段耗时与门禁结论。

---

## 9. 首次自动生产发布触发条件与应急回滚方案

### 首次自动发布触发条件
1. 本 PR（`ci/m5c-p-auto-deploy` → `main`）由维护者人工审核并点击 **Merge** 后，`main` 分支产生新提交。
2. 新提交自动触发 `.github/workflows/pages-artifact-deploy.yml`：
   - 依次完成 `tests-gate`（117 套 4 分片）、`cross-browser-gate`（Chromium/Firefox/WebKit）、`content-gate`、`build`、`package-verify`、`eligibility-check`。
   - 由于本次 `treeDigest`（`06c9c474...`）与上一生产版本不同，且为 `main` 最新 HEAD，`eligibility-check` 输出 `should_deploy=true`。
   - `deploy` 将 R10 + R10-R1 + M5C-P-A（138 篇文章、332 篇论文、355 个白名单文件）自动发布至生产 GitHub Pages。
   - `live-verify` 自动完成线上全量 SHA-256、23 项 404 边界与核心路由验收并生成首份可信 `pages-production-receipt`。

### 应急回滚方案
1. **代码级回滚（首选）**：对问题 PR 执行 `git revert <merge_sha>` 经 PR 审核合并至 `main`，自动发布链路将走完完整门禁并把回滚后的合法版本重新部署上线。
2. **紧急止血（暂停自动发布）**：在 GitHub Actions 界面临时禁用 `pages-artifact-deploy.yml` 工作流，或通过 `workflow_dispatch` 在 `main` 的上一个已验收提交上（经 `git revert` 后）执行 `deploy=true` + `force_deploy=true` 重发。
3. **Pages 环境底线保护**：`github-pages` environment 始终锁定仅允许 `main` 分支部署，任何非 `main` 分支或未合并 PR 均无法触达生产站点。
