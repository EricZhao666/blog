# M5C-P：GitHub Pages 正式生产发布迁移报告（预演验收阶段）

- **当前阶段状态**：`M5C_P_PREFLIGHT_ACCEPTED`（**已停止，等待用户明确批准生产 Pages 来源切换，尚未执行正式生产部署**）
- **生成时间（UTC）**：2026-12-24
- **仓库与工作树**：基于最新远程 `origin/main` 创建独立干净工作树（分支 `maintenance/m5c-p-production-migration-preflight`），未触碰旧版 M5B 工作树 `D:/workfunny/blog`，未改写 `docs/maintenance/m5c-publishing/` 中的 M5C / M5C-R 历史证据。
- **证据目录**：`docs/maintenance/m5c-production/`

---

## 0. 前置条件核验

| 检查项 | 核验结果 | 证据 |
| --- | --- | --- |
| PR #76（M5C 发布边界治理） | `MERGED`（2026-12-23T07:51:37Z） | `pre-migration-baseline.json` |
| PR #77（G5E 统一集成） | `MERGED`（2026-12-24T00:55:24Z） | `pre-migration-baseline.json` |
| 远程 `origin/main` 提交 | `9f8d01a`（`feat(g5): integrate G1-G5 quality fixes with M5C publishing boundary governance (#77)`） | `pre-migration-baseline.json` |
| 工作树隔离 | 基于 `origin/main` 独立新建干净 worktree，未使用 `D:/workfunny/blog` 旧 M5B 工作树 | `git worktree` |
| M5C 历史证据保留 | `docs/maintenance/m5c-publishing/` 未修改，`test68_maintenance_governance.py` N10/N12 通过 | 本地回归 |

### G5E 统一集成后 `main` 实测基线（非复制报告）

全部指标均在基于最新 `origin/main`（`9f8d01a`）的干净工作树中通过实际脚本运行重新核对：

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

**与原 M5C（PR #76）基线差异说明**：原 M5C / M5C-R 阶段（PR #76）白名单产物为 331 文件 / 8,394,309 B / `treeDigest` `516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2`。PR #77（G5E 统一集成）合入 G1–G5 质量修复后，白名单文件集合保持 331 个不变，8 个运行时 JS 文件更新使总字节数变为 8,401,545 B（+7,236 B），`treeDigest` 更新为 `64f5bca01bc6bb2294d02db4baac9ff6ecd035052ddc0f7fa35b4c8046eb8bb6`。本阶段以最新 `main` 实测为准，未硬编码历史哈希，且完整保留 `docs/maintenance/m5c-publishing/` 历史记录。

---

## 1. 生产迁移前真实基线

所有线上数据均通过 GitHub Pages API 与真实 HTTP 请求现场采集（完整数据见 `docs/maintenance/m5c-production/pre-migration-pages-settings.json` 与 `pre-migration-baseline.json`）：

### 1.1 当前 Pages 配置与最近成功部署

- **站点 URL**：`https://ericzhao666.github.io/blog/`
- **build_type**：`legacy`
- **source**：`{"branch": "main", "path": "/"}`
- **status**：`built`
- **custom_404**：`true`
- **https_enforced**：`true`
- **最近成功 Pages 构建**：Build ID `1498204828`（`status: built`，`created_at: 2026-12-24T00:55:25Z`，`updated_at: 2026-12-24T00:55:57Z`，对应 PR #77 合并后的最新 `main` 提交）
- **最近生产部署**：Deployment ID `8808050968`（`environment: github-pages`，`ref: main`，`updated_at: 2026-12-24T00:56:07Z`）
- **线上版本**：实测 `/js/app.js` 中 `APP_VERSION = 2026-12-23-1`，`/sw.js` 中 `CACHE_VERSION = 2026-12-23-1`（与 `origin/main` 一致）。

### 1.2 线上运行时资源与 16 个非运行时代表路径现场探活

- **运行时路径（18/18 通过）**：`/`、`/index.html`、`/404.html`、`/robots.txt`、`/sitemap.xml`、`/feed.xml`、`/manifest.json`、`/.nojekyll`、`/sw.js`、`/css/style.css`、`/css/404.css`、`/js/app.js`、`/js/editor.js`、`/data/search-index.json`、`/data/papers/public-papers.json`、`/data/posts/robotics-embodied-ai-panorama.md`、`/posts/robotics-embodied-ai-panorama.html`、`/notes/index.html` 全部返回 HTTP `200`，且响应体 SHA-256 与最新 `origin/main` 逐字节一致。
- **16 个非运行时代表路径（16/16 确认仍公开暴露）**：以下路径在线上均返回 HTTP `200` 且响应体哈希不等于自定义 404 页面（与仓库原始文件一致）：
  1. `README.md`
  2. `package.json`
  3. `package-lock.json`
  4. `.gitignore`
  5. `.gitattributes`
  6. `tests/test8.js`
  7. `tests/browser/runtime-reliability.spec.js`
  8. `scripts/run_tests.py`
  9. `scripts/release_candidate.py`
  10. `docs/maintenance/M5B_R3_VERSION_HANDOFF_REPORT.md`
  11. `docs/maintenance/m5b-r3/full-regression-summary.json`
  12. `gen_notes_pages.js`
  13. `gen_post_pages.js`
  14. `data/static-post-pages.json`
  15. `data/posts/manifest.json`
  16. `notes/../README.md`

---

## 2. 实际部署链路完整性门禁改造

遵循“复用现有 `scripts/verify_pages_tar.py`、不重复实现”原则，完成以下最小、强约束改造：

1. **扩展 `scripts/verify_pages_tar.py`（保留原有 M5C-R 默认全量正负例验证模式）**：
   - 新增 `--verify-dir <SITE_DIR> --manifest <MANIFEST_JSON>`：对下载后的白名单站点 artifact 目录做独立文件系统遍历（`followlinks=False`），校验完整相对路径集合、文件数、逐文件大小与 SHA-256、总字节数、`treeDigest`、`.nojekyll` 为空常规文件、隐藏文件严格仅为 `['.nojekyll']`，并拒绝任何未授权文件、符号链接或特殊文件。
   - 新增 `--verify-tar <ARTIFACT_TAR> --manifest <MANIFEST_JSON>`：在解包前通过 `tarfile` 逐条审计真实 `artifact.tar` 归档成员（拒绝绝对路径、`..` 遍历、反斜杠、重复路径、符号链接/硬链接/设备/FIFO、禁止路径、未授权隐藏项），再解包到全新临时目录并独立复算逐文件 SHA-256、文件数、总字节数与 `treeDigest`，与同次构建 `artifact-manifest.json` 强一致比对。
   - 更新 `inspect_workflow`：锁定 `workflow_dispatch` 唯一触发、`deploy` 默认 `'false'`、顶层 `permissions: {}`、`build` 与 `package-verify` 仅 `contents: read`、`deploy` 需显式 `deploy == 'true'` 且 `needs: [build, package-verify]`、`upload-pages-artifact@v5` 显式 `include-hidden-files: true`。
2. **完善 `.github/workflows/pages-artifact-deploy.yml`**：
   - `build` job（`permissions: {contents: read}`）：构建 `_site` 与 `artifact-manifest.json`，执行双次隔离构建闭合校验与敏感路径脱敏审计，上传 `pages-site`（保留隐藏文件）与 `pages-artifact-evidence`。
   - 新增 `package-verify` job（`needs: [build]`，**`deploy=false` 与 `deploy=true` 均执行**，`permissions: {contents: read}`）：
     - 下载 `pages-site`（`_site`）与 `pages-artifact-evidence`（`evidence/artifact-manifest.json`）。
     - 运行 `verify_pages_tar.py --verify-dir _site --manifest evidence/artifact-manifest.json`。
     - 调用官方 `actions/upload-pages-artifact@v5`（`path: _site`，`include-hidden-files: true`）实际打包并上传 `github-pages` artifact。
     - 通过 `actions/download-artifact@v6` 下载官方 Action **实际上传的 `github-pages` artifact**（`actual-pages-artifact/artifact.tar`）。
     - 运行 `verify_pages_tar.py --verify-tar actual-pages-artifact/artifact.tar --manifest evidence/artifact-manifest.json` 对真实 Pages tar 做独立核验。
     - 上传 `pages-tar-verification-evidence` 证据包。
   - `deploy` job（`needs: [build, package-verify]`，`if: github.event_name == 'workflow_dispatch' && inputs.deploy == 'true'`，`environment: github-pages`）：任一前置构建或 tar 完整性校验失败均直接阻断 `deploy-pages`；通过时直接部署 `package-verify` 已核验的同一份 `github-pages` artifact。
3. **本地回归验证**：
   - `scripts/verify_pages_tar.py --root .`：`PASS`（331 文件 / 8,401,545 B / G5E `treeDigest` 一致；负例复现 `.nojekyll` 缺失；未知隐藏文件被默认拒绝）。
   - `--verify-dir` / `--verify-tar` 自测：正常产物均 `PASS`，注入未授权文件后目录与 tar 校验均失败阻断（`TAMPER_DIR_BLOCKED=True`, `TAMPER_TAR_BLOCKED=True`）。
   - `tests/test68_maintenance_governance.py`：**181/181 PASS，0 FAIL**。
   - `tests/browser/publishing-boundary.spec.js`：**38/38 PASS，0 FAIL**。

---

## 3. 真实 GitHub Actions 非部署预演（`deploy=false`）

已在真实 GitHub Actions `ubuntu-24.04` runner 上触发并完成 `deploy=false` 全链路预演（完整元数据与下载证据保存在 `docs/maintenance/m5c-production/actions-preflight-run.json`、`actions-preflight-artifacts.json` 及 `actions-preflight-evidence/`）：

- **Workflow Run**：[pages-artifact-deploy #51482264613](https://github.com/EricZhao666/blog/actions/runs/51482264613)
- **触发方式与分支**：`workflow_dispatch`（`inputs.deploy = 'false'`），分支 `maintenance/m5c-p-production-migration-preflight`
- **执行时间（UTC）**：2026-12-24T01:25:41Z – 2026-12-24T01:26:31Z
- **总结论**：`success`

### Job 执行结果

| Job | ID | 结论 | 覆盖门禁 |
| --- | --- | --- | --- |
| `build-pages-artifact` | `159097501995` | `success` | 白名单构建、双次隔离闭合校验、敏感信息脱敏审计、上传 `pages-site` 与 `pages-artifact-evidence` |
| `package-and-verify-pages-tar` | `159097782614` | `success` | 下载 `pages-site` 与 `artifact-manifest.json` 逐文件校验；官方 `upload-pages-artifact@v5` 实际打包；下载真实 `github-pages` artifact 中的 `artifact.tar` 独立解包核验 |
| `deploy-github-pages` | `159097915479` | `skipped` | `deploy=false` 保护生效，**未执行任何正式部署** |

### 真实预演产物清单与核验摘要

| Artifact 名称 | Artifact ID | 大小（压缩后） | 核验摘要 |
| --- | --- | --- | --- |
| `pages-site` | `17725304279` | 3,083,763 B | 下载后 331 文件 / 8,401,545 B / `treeDigest` 与 `artifact-manifest.json` 逐文件完全一致，`.nojekyll` 保留 |
| `pages-artifact-evidence` | `17725259439` | 52,191 B | 含 `artifact-manifest.json`、`artifact-check.json`、`publishing-audit.json`、`tracked-files-classification.csv`（0 BLOCKER / 0 凭据） |
| `github-pages` | `17724854013` | 2,604,299 B | 官方 `upload-pages-artifact@v5` 实际生成的 `artifact.tar`（未压缩 8,663,040 B，331 文件成员，0 异常路径，0 符号链接/硬链接，0 禁止路径，隐藏项严格为 `['.nojekyll']`，解包后 331 文件 / 8,401,545 B / `treeDigest` 与 manifest 完全一致） |
| `pages-tar-verification-evidence` | `17726440819` | 1,767 B | 含 `downloaded-site-verification.json`（`ok: true`）与 `actual-pages-tar-verification.json`（`ok: true`） |

---

## 4. 正式生产切换与 5. 真实线上验收（待用户批准）

- **当前状态**：**未执行**。仓库 Pages 设置仍为 `legacy`（`main:/`），未调用任何变更 Pages 来源或 `deploy=true` 的操作。
- **批准后执行步骤**：
  1. 人工审查并合并本独立 PR 到 `main`；
  2. 将仓库 GitHub Pages `build_type` 从 `legacy`（`main:/`）切换为 `workflow`（GitHub Actions），保持原站点 URL `https://ericzhao666.github.io/blog/` 与 `/blog/` 路径不变；
  3. 在最新 `main` 上手动触发 `pages-artifact-deploy.yml`（`deploy=true`）并确认 `deploy-pages` 成功；
  4. 执行 Section 5 真实线上验收（331 个白名单文件逐项 HTTP 核查、16 个非运行时代表路径与未授权目录 404/不可访问验证、126 篇静态页/SPA/搜索/图谱/课程/实验室/编辑器草稿/RSS/sitemap/Giscus/CSP/SW 真实浏览器回归、旧页不强刷与首次手动刷新连续性验证）；
  5. 全部通过后补充最终记录并更新状态为 `M5C_PRODUCTION_ACCEPTED`。

---

## 6. 回滚方案（可执行步骤）

触发任一回滚条件（首页或主要静态页不可访问、必要运行时资源缺失、部署产物与 manifest 不一致、CSP 阻断核心功能、SW 版本交接失败、草稿恢复失败或发布边界未达预期）时，立即暂停验收并按优先级处理：

1. **优先方案（推荐）：重部署上一份已知正常的白名单产物**
   - 保持 GitHub Actions 发布边界不变，在上一已知正常的 `main` 提交上手动触发 `pages-artifact-deploy.yml`（`deploy=true`）：
     ```bash
     gh workflow run pages-artifact-deploy.yml --ref <LAST_KNOWN_GOOD_REF> -f deploy=true
     ```
2. **紧急兜底方案（仅在必要且经用户明确授权后执行）：恢复 legacy `main:/` 来源**
   - 恢复前原始配置记录见 `docs/maintenance/m5c-production/pre-migration-pages-settings.json`（`build_type: legacy`, `source: {branch: "main", path: "/"}`, `https_enforced: true`）。
   - 执行命令（需用户授权）：
     ```bash
     gh api --method PUT repos/EricZhao666/blog/pages \
       -f build_type=legacy \
       -f "source[branch]=main" \
       -f "source[path]=/"
     ```
   - **风险提示**：恢复 legacy `main:/` 来源后，仓库根目录下的 16 个历史非运行时文件（如 `README.md`、`package.json`、`tests/`、`scripts/`、`docs/` 等）将再次对公网可读，仅作为紧急恢复可用性的最后手段。

---

## 验收标记

- **当前验收状态**：`M5C_P_PREFLIGHT_ACCEPTED`
- **生产切换状态**：`M5C_PRODUCTION_PENDING`（等待用户明确批准）
