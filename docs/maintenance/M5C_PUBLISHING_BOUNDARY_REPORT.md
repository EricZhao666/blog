# M5C — GitHub Pages 发布边界与公开文件治理报告

- 阶段：M5C（GitHub Pages 发布边界与公开文件治理，含 M5C-R 最终 Pages tar 打包完整性修复）
- 分支：`maintenance/m5c-pages-publishing-boundary`
- 基线：PR #75 人工合并后的 `main` (`e2f9580e2d3a4df5224a176e5c6636a0a10b7171`)
- 证据目录：`docs/maintenance/m5c-publishing/`
- 最终验收标记：**`M5C_PR_READY`**（代码与离线部署验收通过：M5C-R 功能/证据提交的 Push tests、PR tests、Content-gate 三项均 SUCCESS，见第 9 节真实远程 CI 记录）
- 部署状态标记：**`M5C_PRODUCTION_PENDING`**（正式生产 Pages 尚未切换，生产发布边界尚未生效）
- 部署状态声明：**离线部署验收通过**（白名单产物构建、可复现性、受控产物服务器、真实浏览器发布边界回归与最终 Pages tar 解包验证通过）；**尚未验证真实线上 Pages 新产物部署，生产 Pages 来源未切换，生产发布边界尚未生效**。当前生产仍为 legacy `main` 分支根目录发布。

## 1. 结论摘要

1. **真实发布机制已由 API 与真实 HTTP 双向确认**：GitHub Pages `build_type=legacy`、`source={branch: main, path: /}`、`https_enforced=true`、`custom_404=true`，当前仓库根目录（含 `.nojekyll`）被直接作为公开站点；实测 46 个路径中 35 个 200、11 个 404，`README.md`、`package.json`、`package-lock.json`、`tests/`、`scripts/`、`docs/maintenance/` 历史证据、生成器与构建清单等共 16 个非运行时路径均实际可公开访问。
2. **默认拒绝的白名单发布产物已建立**：`scripts/pages_publish_policy.json` 只允许 8 个根公开文件、56 个显式运行时文件与由权威生成清单/索引声明的 126 篇静态文章页、126 篇正文、14 篇笔记详情加笔记索引；未知新增文件默认排除。可复现构建得到 **331 个文件 / 8,394,309 B**，固定 treeDigest `516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2`，双次隔离构建逐字节/清单一致，运行时闭合 0 缺失引用。
3. **只读脱敏审计完成**：扫描全部跟踪文本文件，真实凭据类规则命中 **0**；分类 1/2（确认敏感/待人工判断）为空；历史本机路径归入类别 4（保留仓库证据但默认不发布），测试/脚本/内容技术样例归入类别 3；构建产物扫描 0 BLOCKER、0 未授权/缺失文件，仅 4 条正常网络字段 warning（已脱敏，仅规则名/计数/哈希前 10 位，不输出任何原始凭据值）。
4. **独立部署方案与门禁已接入但未执行正式切换**：新增仅手动 `workflow_dispatch` 的 `pages-artifact-deploy.yml`，`deploy` 默认 `false`，只有显式 `true` 才进入 `github-pages` environment；未修改仓库 Pages 设置。`content-gate.yml` 已接入白名单构建 `--check` 与脱敏审计 `--ci`，结果不可忽略。
5. **发布边界专项回归与既有正式测试全部保留**：新增第 116 套正式套件 `publishing-boundary`，M5C-R 后真实浏览器 **38/38 PASS**（P1–P8，含最终 Pages tar 负例/正例解包与未知隐藏文件）；测试注册表 116 套（原 115 套全部保留），四分片计划覆盖无重复遗漏；首屏 JS 仍为 **591,232 B / 640,000 B / 剩余 48,768 B**，未放宽预算。
6. **M5C-R 最终 Pages tar 遗漏隐藏文件已修复并验证**：根因是 `actions/upload-pages-artifact@v5` 默认 `include-hidden-files=false`，其 Linux 打包命令以 `--exclude=.[^/]*` 把 `.nojekyll` 从最终 Pages tar 排除（默认负例 330 文件、仅缺 `.nojekyll`、treeDigest `5b7647...`）。deploy job 的该步骤已显式 `include-hidden-files: true`；按官方 tar 命令解包验证正例 **331 文件 / 8,394,309 B / treeDigest `516d...`**，`.nojekyll` 为空文件且 `tests/`、`scripts/`、`docs/` 等不存在，未知隐藏文件仍被默认拒绝白名单排除。证据：`docs/maintenance/m5c-publishing/pages-tar-verification.json`。
7. **如实边界**：本报告不宣称生产发布边界已生效；生产仍公开当前 legacy Pages 的仓库根文件。实际切换 Pages 来源必须单独立项、单独部署验证与人工审批；确认离线验收/PR 就绪不能替代真实生产 Pages 切换与线上验证。

## 2. M5C-A：真实 Pages 发布机制与当前公开范围基线

### 2.1 GitHub API 确认的仓库 Pages 设置

证据：`docs/maintenance/m5c-publishing/pages-settings.json`（2026-12-22 通过已登录 GitHub CLI 查询，API 只读）。

| 字段 | 实际值 |
| --- | --- |
| `build_type` | `legacy` |
| `source.branch` / `source.path` | `main` / `/` |
| `status` | `built` |
| `html_url` | `https://ericzhao666.github.io/blog/` |
| `custom_404` / `https_enforced` | `true` / `true` |
| `public` / `cname` | `true` / `null` |
| latest build | id `1491395063`，status `built`，commit `e2f9580e2d3a4df5224a176e5c6636a0a10b7171`，created `2026-12-22T06:22:36Z`，updated `06:23:05Z`，duration `29866ms` |
| Actions permissions | `enabled=true`、`allowed_actions=all` |
| environments | `github-pages`（`branch_policy`，`custom_branch_policies=true`） |
| main 基线 workflows | `content-gate.yml`、`content-pipeline.yml`、`tests.yml` |

额外核对：`content-pipeline.yml` 仅 `workflow_dispatch`，默认 `dry_run=true`、`allow_write=false`；`content-gate.yml` 仅 PR 门禁只读；`tests.yml` 为 push/PR 测试门禁；仓库中未发现其他自动部署或发布脚本。结论：当前真实发布来源是 **legacy 分支根目录**（`main` + `/` + `.nojekyll`），不是 `docs/`，也不是已验证的 Actions 部署产物。

### 2.2 真实 HTTP 公开访问验证

证据：`docs/maintenance/m5c-publishing/live-pages-http-probe.json`（46 个路径逐个真实 GET，含重试，不依赖目录结构推断）与 `live-exposure-summary.json`。

- 200 共 **35** 个、404 共 **11** 个。
- 运行时必要公开路径均可访问：`/`、`/index.html`、`/404.html`、`/robots.txt`、`/sitemap.xml`、`/feed.xml`、`/manifest.json`、`/.nojekyll`、`/sw.js`、`/css/style.css`、`/css/404.css`、`/js/app.js`、`/js/editor.js`、`/data/search-index.json`、`/data/papers/public-papers.json`、文章正文与静态文章页、`/notes/index.html`、`/notes/`。
- **超出运行时却被公开的跟踪文件（16 个代表路径实测 200）**：`/README.md`、`/package.json`、`/package-lock.json`、`/.gitignore`、`/.gitattributes`、`/tests/test8.js`、`/tests/browser/runtime-reliability.spec.js`、`/scripts/run_tests.py`、`/scripts/release_candidate.py`、`/docs/maintenance/M5B_R3_VERSION_HANDOFF_REPORT.md`、`/docs/maintenance/m5b-r3/full-regression-summary.json`、`/gen_notes_pages.js`、`/gen_post_pages.js`、`/data/static-post-pages.json`、`/data/posts/manifest.json`，以及经服务器路径规范化访问的 `/notes/../README.md`（同样 200）。
- 404 代表：`/.github/workflows/tests.yml`、`/.github/workflows/content-gate.yml`、`/posts/`、`/data/`、`/js/`、`/docs/`、`/tests/`、`/scripts/`、`/.git/HEAD`、`/.git/config`、`/how-to-build`（SPA 未知路径不生成文件）。其中 `.github/` 根据实测 404 归为类别 5（当前 Pages 不提供，且新白名单排除）。

结论：legacy Pages 的公开面是整个仓库根下可被构建器发布的跟踪文件；单靠路径/目录结构推断不可靠，必须默认拒绝并改为白名单产物发布。

## 3. M5C-B：仓库本地路径与敏感信息只读审计

执行入口：`scripts/audit_publishing_boundary.py --root . --ci --json docs/maintenance/m5c-publishing/sensitive-scan.json --csv docs/maintenance/m5c-publishing/tracked-files-classification.csv`。

证据：`sensitive-scan.json`（脱敏结果）与 `tracked-files-classification.csv`（逐文件分类）。

### 3.1 扫描范围与脱敏规则

- 只读扫描 `git ls-files` 全部跟踪文件；最终快照（M5C-R 新增 3 个脚本/证据文件后）：**1,407** 个跟踪文件，其中文本文件 **1,296**、二进制跳过 **111**、有发现文件 **408**。
- 规则覆盖：GitHub/AWS/云访问令牌、私钥块、Bearer、连接字符串、Cookie、长字面量凭据赋值、Windows 用户/工程路径与临时/系统路径、Linux/macOS 用户主目录、RFC1918 私网 IPv4、本机 host、邮箱地址。
- 输出严格脱敏：只输出规则名、命中次数、文件仓库相对路径、SHA-256 前 10 位与长度；**不输出原文**。报告与命令输出不含任何 Token、密码、Cookie、连接串或真实凭据值。

### 3.2 五类分类结果（最终快照）

| 分类 | 定义 | 文件数 | 处理结论 |
| --- | --- | ---: | --- |
| 1 | 确认敏感且当前公开 | 0 | 无；如出现有效凭据必须立即停止使用并轮换，不能仅靠新部署排除 |
| 2 | 潜在敏感，需人工判断 | 0 | 无 |
| 3 | 正常技术示例或测试夹具 | 139 | 如 RFC1918 示例地址、localhost、测试/脚本中的本地路径；允许留在仓库，不进入部署产物或作为技术 warning |
| 4 | 历史证据，允许留在仓库但不应发布 | 269 | 历史报告/证据中的本机路径；保留历史记录不批量改写，默认不进入白名单产物 |
| 5 | 已不受当前 Pages 发布范围覆盖 | 4 | `.github/` 下 workflow 文件，实测当前 Pages HTTP 404 且新白名单排除 |

规则命中统计（最终快照，脱敏摘要）：`email` 4 次/4 文件；`local_host` 1,284 次/182 文件；`posix_home_path` 135 次/34 文件；`private_ipv4` 9 次/3 文件；`windows_temp_or_system_path` 6 次/5 文件；`windows_user_or_project_path` 452 次/209 文件；`secretRuleOccurrences=0`。

关键核对：**真实凭据类规则命中 0**；`categoryFiles['1']=0`、`categoryFiles['2']=0`；产物内本机绝对路径命中 0；分类 4 历史证据不阻断但默认排除；不把 `C:\Users\...` 一类历史证据直接删除，也不把示例代码中的私网地址误判为生产凭据。

### 3.3 发布产物扫描

- 构建产物 **331 文件 / 8,394,309 B**，`artifactScan.ok=true`、`blockers=0`、`unexpectedFiles=[]`、`missingFiles=[]`、`treeDigest=516d...`。
- 仅 4 条 `kind=network` warning（2 类正常示例）：`data/posts/industrial-protocols-notes.md`、`data/search-index.json`、`posts/industrial-protocols-notes.html` 的 RFC1918 示例地址各 3 次，以及 `vendor/purify.min.js` 的本机 host 示例 1 次；均只记录规则/计数/脱敏哈希前缀。
- 未发现真实泄露凭据，因此无凭据轮换项；**但历史文件目前在 legacy Pages 公开可访问是真实暴露面**，仅从新版本部署排除不能撤销历史公开暴露，需通过后续人工评审切换 Pages 来源消除当前公开面。

## 4. M5C-C：默认拒绝白名单与可复现部署产物

### 4.1 策略与生成器

- 策略：`scripts/pages_publish_policy.json`（id `m5c-github-pages-public-artifact-whitelist`，`sitePath=/blog/`）。
- 构建器：`scripts/pages_publish_artifact.py`（支持构建、`--check` 双次隔离构建、`--manifest-out`）。
- 默认拒绝机制：
  - 只允许策略列出的路径：8 个根文件（`.nojekyll`、`404.html`、`feed.xml`、`index.html`、`manifest.json`、`robots.txt`、`sitemap.xml`、`sw.js`）、56 个显式运行时文件（CSS 3、JS 42、图标 4、运行时 data 3、vendor 4）；
  - 生成内容只从权威清单/索引读取：`data/static-post-pages.json` → 126 个 `posts/*.html`，`data/posts/manifest.json` → 126 个 `data/posts/*.md`，`notes/index.html` + `js/note-slugs.js` → 15 个 `notes/*.html`（14 详情 + 索引）；
  - `denyPrefixes`：`.git/`、`.github/`、`tests/`、`scripts/`、`docs/`、`node_modules/`、`__pycache__/`；`denyExact`：`.gitattributes`、`.gitignore`、`README.md`、`package.json`、`package-lock.json`、生成器源码、`scan_codefiles.py`、`knowledge-import-sample.json`、生成器输入/测试清单等；
  - **未知文件默认不进入产物**：不得因目录中多出文件而被隐式纳入；增加新的公开文件必须显式修改策略并经过评审。
- 可复现命令：

```bash
python3 scripts/pages_publish_artifact.py --root . --out /tmp/m5c-site --manifest-out artifact-manifest.json
python3 scripts/pages_publish_artifact.py --root . --check --json artifact-determinism.json
python3 scripts/audit_publishing_boundary.py --root . --ci --json sensitive-scan.json --csv tracked-files-classification.csv
```

### 4.2 产物清单、哈希与闭合

证据：`artifact-manifest.json`（完整 331 个文件逐项 size/sha256 与分类）、`artifact-determinism.json`（双次隔离构建）。

| 类别 | 文件数 | 字节数 |
| --- | ---: | ---: |
| root-public | 8 | 152,881 |
| stylesheet | 3 | 209,131 |
| runtime-js | 42 | 2,252,901 |
| icon | 4 | 533,303 |
| runtime-data | 3 | 1,861,327 |
| vendor | 4 | 126,700 |
| static-post-page | 126 | 2,072,712 |
| notes-index | 1 | 7,674 |
| static-note-page | 14 | 194,559 |
| post-body | 126 | 983,121 |
| **合计** | **331** | **8,394,309** |

- treeDigest：`516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2`（`sha256(sorted(path + NUL + file_sha256 + LF))`）。
- 双次构建：`sameDigest=true`、`sameCount=true`、`sameBytes=true`、`sameFileHashes=true`、`sameOutputListing=true`，`determinism.ok=true`。
- 运行时闭合：HTML 143 页、HTML 引用 4,432 条、CSS 引用 0、feed 内部链接 127 条、manifest 图标 3、sitemap URL 143 条、缺失引用 **0**；SW 资产数组 `FIRST_SCREEN_ASSETS=9`、`OPTIONAL_ASSETS=31`、`OPTIONAL_CORE=9`、`REQUIRED_ASSETS=10` 中所有 `./` 资产均在白名单；`CACHE_VERSION=2026-12-22-1` 与 `js/app.js` 的 `APP_VERSION=2026-12-22-1` 一致。
- 首屏 JS：`591,232 B / 640,000 B`，剩余 `48,768 B`（与 `scripts/resource_budget.py` 同口径，5 个首屏脚本）；**不放宽 640,000 B 预算**。
- 生成内容规模保持：126 篇文章静态页与正文、14 篇笔记详情 + 索引（15 个 notes HTML）；文章/论文总数、搜索索引、图谱节点、sitemap 均未改变。

### 4.3 独立部署方案（未执行正式切换）

新增 `.github/workflows/pages-artifact-deploy.yml`：

- 触发：仅 `workflow_dispatch`，不响应 `push` / `pull_request` / `schedule`，不自动部署；
- 输入：`deploy` 为 `choice`，默认 `'false'`，仅显式 `'true'` 且 `github.event_name == 'workflow_dispatch'` 才运行 deploy job；
- build job：白名单构建 `_site` + manifest → `--check` 双次可复现/运行时闭合 → 脱敏审计 `--ci --artifact _site` → 核对 `.nojekyll` 及排除目录 → 上传 `pages-site`（`include-hidden-files: true` 保留 `.nojekyll`）与审计证据；
- deploy job：进入 `github-pages` environment，校验产物后使用 `actions/configure-pages`、`actions/upload-pages-artifact`、`actions/deploy-pages`；
- **未在本 PR 中执行该 workflow，未修改仓库 Pages 设置，未切换正式 Pages 来源**。若未来直接部署而未切换 Pages Source，GitHub 可能拒绝，这是预期保护；正式迁移需单独部署验证。

### 4.4 发布门禁接入

`.github/workflows/content-gate.yml` 在 `release_candidate` 后增加两步（仅在相关变更范围执行，结果不可忽略）：

```bash
python scripts/pages_publish_artifact.py --root . --check --json "$RUNNER_TEMP/pages-artifact-check.json"
python scripts/audit_publishing_boundary.py --root . --ci --json "$RUNNER_TEMP/publishing-audit.json" --csv "$RUNNER_TEMP/tracked-files-classification.csv"
```

真实凭据、产物内本机绝对路径、未知/缺失白名单文件或闭合失败都会使门禁非 0 失败；不通过忽略扫描结果来通过 CI。

### 4.5 M5C-R：GitHub Pages 最终打包完整性修复（2026-12-23）

#### 4.5.1 根因与最小修复

- **根因（已复现）**：`actions/upload-pages-artifact@v5` 的 `include-hidden-files` 输入默认值为 `"false"`。其 Linux 复合 action（`actions/upload-pages-artifact` v5，commit `184611a949513b20f61dfa428290541c8711cfdf`）执行：
  `tar --dereference --hard-dereference --directory "$INPUT_PATH" -cvf "$RUNNER_TEMP/artifact.tar" --exclude=.git --exclude=.github ${{ inputs.include-hidden-files != 'true' && '--exclude=.[^/]*' || '' }} .`
  默认情况下 `--exclude=.[^/]*` 会排除全部隐藏文件/目录。旧 deploy job 的 `upload-pages-artifact@v5` 步骤仅设置 `path: _site`，因此即使 `_site` 与 build job 上传的 `pages-site` artifact 都含 `.nojekyll`，最终 Pages tar 仍会遗漏 `.nojekyll`。
- **最小工作流修复**：仅修改 `.github/workflows/pages-artifact-deploy.yml` 的 deploy job「打包 Pages 部署产物」步骤，在 `actions/upload-pages-artifact@v5` 下显式增加 `include-hidden-files: true`，并补充根因注释。原有保护全部保持不变：
  - 仅 `workflow_dispatch` 手动触发；
  - `deploy` 默认 `'false'`，只有 `github.event_name == 'workflow_dispatch' && inputs.deploy == 'true'` 才运行 deploy job；
  - 保留 `github-pages` environment，不修改仓库 Pages 设置；
  - 不放宽 Actions 权限：顶层 `permissions: {}`，build job `contents: read`，deploy job `contents: read` + `pages: write` + `id-token: write`；
  - 未修改文章、论文、图谱、CSP、Service Worker、正式 Pages 设置，未执行该 workflow。

#### 4.5.2 受控环境最终 Pages tar 核查

证据：`docs/maintenance/m5c-publishing/pages-tar-verification.json`、`docs/maintenance/m5c-publishing/pages-tar-verification.log`；验证入口：`scripts/verify_pages_tar.py`。

验证不是读取 `_site` 清单或仅检查 YAML 文本：脚本按官方 v5 Linux tar 命令逐项同参（仅替换实际目录/文件名）生成真实 `artifact.tar`，分别解包到全新目录后独立遍历文件系统计算文件数、每个相对路径、每个文件 SHA-256、总字节数、treeDigest、`.nojekyll` 存在性与内容及排除路径。

| 场景 | 官方参数 | 解包文件数 | 总字节 | treeDigest | `.nojekyll` / 关键结果 |
| --- | --- | ---: | ---: | --- | --- |
| 默认负例（复现根因） | `include-hidden-files=false`（默认） | 330 | 8,394,309 | `5b7647d2f0f2236f4dda1cb8087155eb61daa4e1e3126049c989cdb30920778d` | 缺失且唯一缺失 `/.nojekyll`；隐藏文件 0 个；与白名单不一致 |
| 显式正例（修复后） | `include-hidden-files=true` | **331** | **8,394,309** | **`516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2`** | 与白名单 manifest 的 331 个路径、逐文件 SHA-256/大小完全一致；`.nojekyll` 位于根、普通文件、0 B、SHA-256 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`、`contentBase64=""`、`contentText=""`；唯一隐藏项 `.nojekyll` |
| 新增未知隐藏文件 | `include-hidden-files=true` | **331** | **8,394,309** | **`516d...`** | 在临时仓库副本新增 `.m5c-unknown-hidden` 后，白名单构建器仍只输出 331 文件/固定 digest；最终 tar 仍 331/固定 digest 且不含该未知文件，`.nojekyll` 保留 |

- 正例 tar 解包后 `tests/`、`scripts/`、`docs/`、`.github/`、`.git/`、`README.md`、`package.json`、`package-lock.json`、生成器与构建清单等排除路径均不存在；无禁用 tar 条目、无符号链接、无特殊文件。
- 默认负例总字节仍为 8,394,309 B，因为唯一被遗漏的 `.nojekyll` 是 0 字节空文件；但文件数 330、隐藏文件 0、treeDigest 变化且缺失 `.nojekyll`，所以必须在最终 tar 层校验，不能只看字节数或 `_site`。
- 未知隐藏文件验证说明：`include-hidden-files: true` 只负责保留 `_site` 中已由白名单授权的隐藏文件（`.nojekyll`），不会把未知源文件带入产物；新增未知隐藏文件仍被默认拒绝白名单排除，不能绕过发布白名单。
- 证据 JSON 的 `positiveCase.files` 记录了从最终 tar 解包目录独立计算的 331 项 `{path,size,sha256}`；`workflow.uploadPagesArtifactStep` 记录实际 deploy job 步骤在行 150、`path=_site`、`include-hidden-files: true`（行 154）且 workflow 保护/权限校验通过。

#### 4.5.3 状态区分

- **`M5C_PR_READY`**：代码、离线白名单产物、最终 Pages tar 解包验证与正式回归通过，PR 可评审。
- **`M5C_PRODUCTION_PENDING`**：正式生产 Pages 尚未切换，生产发布边界尚未生效；当前线上仍为 legacy `main` 根目录发布，不能因 CI 全绿或 tar 验证通过而宣称生产 Pages 已迁移。

## 5. M5C-D：发布边界与安全回归套件

新增：

- `tests/browser/helpers/artifact-server.js`：仅服务白名单产物根 `/blog/` scope 的受控静态服务器，严格解析路径、禁止越界/符号链接，未知路径返回 404 并模拟自定义 404 页面，记录命中与请求 URL；
- `tests/browser/publishing-boundary.spec.js`：正式注册为 `publishing-boundary`（第 116 套），**38 项检查**（P1–P8），真实 Chromium + 受控产物服务器 + 官方 tar 真实打包/解包核对，不是仅检查目录清单或 YAML 文本。

本地命令与结果：

```bash
PW_EXECUTABLE=/usr/local/bin/chromium node tests/browser/publishing-boundary.spec.js
# 共 38 项，PASS 38，FAIL 0
```

覆盖分组：

- **P1（6 项）**：白名单构建/双次可复现/Python 双构建逐字节比较/Node 独立重算 331 文件与 treeDigest/SW·APP 版本一致/运行时闭合/生成内容规模 126+126+15。
- **P2（3 项）**：默认拒绝——产物与跟踪文件集合无交集泄漏（排除 1,076 个未授权跟踪文件于最终快照）、禁止路径命中 0、8 个根文件与空 `.nojekyll` 完整保留。
- **P3（4 项）**：只读脱敏审计 `--ci --artifact`——0 真实凭据、0 产物阻断、无未授权/缺失、五分类无 1/2 类、4 条 network warning、输出无原始敏感字段（验证脱敏契约）。
- **P4（2 项）**：受控产物服务器逐个 HTTP GET 全部 331 个白名单文件均 200 且字节/哈希匹配 manifest；31 个代表排除路径/目录/未知路径均 404 且返回自定义 404。
- **P5（5 项）**：143 个 HTML 严格 CSP meta 一致（无 `unsafe-inline`/`unsafe-eval`）；canonical 142 条自洽；sitemap 143 条全部有效；feed 126 个 item；搜索索引 126、图谱 573 节点、公开论文 270。
- **P6（6 项）**：真实 Chromium 无响应头 CSP 下仅靠严格 meta 阻断内联与 `https://evil.example/m5c.js` 注入（evil 命中 0，CSP 事件为 `script-src-elem`/enforce）；首页 200/版本/126 卡片/无坏请求；SPA 路由文章/图谱/论文/知识统计/编辑器均渲染；静态文章页/笔记页/自定义 404（404.js 跳回入口）正常；SW 首次安装/接管/缓存名 `blog-2026-12-22-1` 与 `blog-rt-2026-12-22-1`，所有缓存 URL 位于 `/blog/` scope 且在白名单产物内；离线恢复首页与已访问深链，无 pageerror。
- **P7（6 项）**：真实版本交接——用真实 M5A 提交 `b65c962ff111f59ec42c7ba28b56e776657d773e`（V1 版本 `2026-12-18-2`）的 `git archive` 产物与当前 M5C 产物（V2 `2026-12-22-1`）通过 switch-server 切换；V1 编辑器草稿 `M5C-ARTIFACT-FIRST-REFRESH-DRAFT` 写入后发布 V2，旧页不自动刷新、草稿保留、更新横幅可见，旧页请求 `js/tech-navigation.js` 被 503 拒绝且带 `X-App-Version-Mismatch:1`；用户首次手动刷新仅 1 次导航进入 V2，编辑器正文请求 200，草稿值完整恢复，无 503/版本不匹配/4xx/5xx 与未捕获异常，缓存清理后仅剩 V2 两份。
- 事件时序证据：`docs/maintenance/m5c-publishing/version-handoff-artifact-timeline.json`（记录导航、客户端分类、握手、资源请求及结果；原始自动产物位于 `tests/browser/artifacts/m5c-publishing-boundary-timeline.json`，不纳入部署产物）。
- **P8（6 项，M5C-R 新增）**：最终 Pages tar——P8.0 直接与脚本双重校验 deploy job 的 `upload-pages-artifact@v5` 步骤 `path=_site`/`include-hidden-files: true`，且 workflow 仅手动触发、`deploy` 默认 false、显式 true 才部署、`github-pages` environment 与三层权限不变；P8.1 JavaScript 独立按官方 tar 命令执行默认负例，解包为 330 文件、仅缺 `.nojekyll`、digest 与白名单不一致；P8.2 独立执行显式 true 正例，解包 331 文件 / 8,394,309 B / treeDigest `516d...` 且逐文件 SHA-256 与 manifest 完全一致；P8.3 验证 `.nojekyll` 根目录空文件与唯一隐藏项、排除目录/符号链接不存在；P8.4 交叉核对 `verify_pages_tar.py` 的完整结果与 331 项逐文件哈希；P8.5 在临时源副本新增 `.m5c-unknown-hidden`，验证白名单构建器与最终 tar 仍为 331/固定 digest/不含未知隐藏文件。

## 6. 发布前后功能对比与兼容性

| 项目 | 当前 legacy Pages 基线 | 新白名单产物（受控服务器） |
| --- | --- | --- |
| 首页/404/robots/sitemap/feed/manifest/.nojekyll/SW | 200 | 全部在白名单且 200 |
| 运行时 CSS/JS/vendor/图标 | 200 | 仅已使用/声明文件 200，闭合 0 缺失 |
| 静态文章页/正文/笔记页 | 200（126/126/15） | 126/126/15 全部保留，字节与产物清单一致 |
| 搜索/知识图谱/论文公开数据 | 200 | `data/search-index.json`、`data/content-links.json`、`data/papers/public-papers.json` 保留；126/573/270 不变 |
| 历史 docs/tests/scripts/README/package/生成器/构建清单 | **实际公开 200（16 个代表路径）** | **不在产物中，受控服务器 404**；未知路径同样 404 |
| SPA 路由/静态页/canonical/sitemap/RSS | 正常 | P5/P6 验证正常 |
| CSP | 严格 meta | 143 HTML 严格 meta 一致；真实注入阻断通过 |
| SW 离线与升级 | 正常 | 首次安装、离线首页/深链、真实 M5A→产物首次刷新与草稿恢复通过 |
| 内容规模 | 126 文章 / 302 论文 / 573 图谱节点 / 126 静态页 / 143 sitemap | 完全相同，未新增正式文章或论文 |

## 7. 测试与治理同步（M5C-E）

- 注册表：**116 套**正式测试（原 115 套 + 新增第 116 套 `publishing-boundary`），`scripts/run_tests.py` 注册 browser 分组；`ci_shard_plan.py --mode parallel --shards 4` 计划 `registry_count=116`、`plan_digest=16419a1e5acf2473041279470f38e4af1de1475bc88b8f9befaf299ffa83d17e`、四分片数量 `[29, 28, 30, 29]`，`publishing-boundary` 位于 shard 1。证据：`shard-plan.json`。
- 历史测试保留：114 套 M5B-R3 基线测试与第 115 套 `version-handoff` 全部保留；新增 M5C 专项探测 38 项（M5C-R 扩展 P8 共 6 项，原 P1–P7 32 项全部保留）；`tests/test68_maintenance_governance.py` 新增 N1–N12 M5C/M5C-R 治理契约检查（覆盖报告/证据/默认拒绝策略/产物清单现场复算/脱敏审计/部署工作流/专项注册/回归摘要/矩阵，并含最终 Pages tar 证据、workflow 精确步骤与未知隐藏文件默认拒绝）。
- README 内容统计更新为 116 套并通过 `scripts/check_readme_stats.py --check`（5/5 PASS，证据 `readme-stats-check.json`）；`M4C_TEST_MATRIX.csv` 追加 `publishing-boundary` 行；`M4C_GOVERNANCE_MATRIX.csv` 追加并更新 G19（发布白名单产物与最终 Pages tar）、G20（公开文件与敏感信息治理）、G21（部署边界、`include-hidden-files: true` 与线上切换保护）；`M4C_TEST_MATRIX.csv` 的 `publishing-boundary` 行更新为 38 项（含 P8）。
- 未修改：CSP 策略、动态代码执行边界、M5A 生命周期与版本隔离逻辑、文章/论文规模、知识图谱孤立节点、历史正式测试与 640,000 B 预算；不删仓库历史、不批量改写旧报告、不清理分支。

## 8. 本地验收记录（离线部署验收通过）

- 定向静态与生成器检查：`tests/test17.py` 11/11 PASS；`scripts/check_static_posts.py --check` PASS（126 篇/143 条）；`node gen_post_pages.js --check --now 2026-10-22` PASS；双生成器顺序与幂等（notes→posts 与 posts→notes 各两次）全部 `sitemap.xml` SHA-256 = `117a688eae5c8cba77241a92cb5abe963ce66bde68b7b22edff0afc771f016bc`，与仓库一致，143 条 `lastmod` 唯一值 `2026-10-22`（`static-checks.log`、`sitemap-order-idempotency.log`）；`static-posts-seo` 60/60 PASS（`static-posts-seo.log`）。
- 新发布边界专项：`publishing-boundary` 38/38 PASS（`publishing-boundary-test.log`、`version-handoff-artifact-timeline.json`）。
- 最终 Pages tar 受控验证：`verify_pages_tar.py` PASS；默认负例 330 文件/仅缺 `.nojekyll`/digest `5b7647...`，显式 true 正例 331 文件/8,394,309 B/digest `516d...`，`.nojekyll` 为空文件，未知隐藏文件不绕过白名单（`pages-tar-verification.json`、`pages-tar-verification.log`）。
- 安全与版本交接专项：`csp-security` 49/49 PASS、`runtime-reliability` 64/64 PASS、`version-handoff` 41/41 PASS（各自 `.log` 证据）。
- 全量正式四分片（116 套，M5C-R 最终代码）：shard 0 28/29（1430.2s；`static-posts-seo` 在 2 核慢速 VM 中触达 runner 600s 超时被终止于 603.1s，终止前已通过 S9.8 及之前全部断言，其余 28 套全部 PASS），随后单独直接运行 `node tests/browser/static-posts-seo.spec.js` → **60/60 PASS，975.3s**（`static-posts-seo.log`）；shard 1 28/28 PASS（740.7s，含 `publishing-boundary` 38/38 39.2s、`runtime-reliability` 64/64）；shard 2 30/30 PASS（716.6s，含 `csp-security` 49/49）；shard 3 29/29 PASS（746.7s，含 `version-handoff` 41/41、`maintenance-governance` 181/181）。**116 套 distinct suite 全部实际通过**（115 套在分片内通过 + `static-posts-seo` 独立直跑通过），最终以真实远程 CI 四分片全绿为准。
- 内容审计：`content_audit.py --ci` 0 BLOCKER、10 areas、warnings=113、manualReviews=4；基线规模 126/302/573/126/143/58，SW `2026-12-22-1`，首屏 `591,232/640,000`，剩余 `48,768`（`content-audit.json`）。
- 资源预算：`resource_budget.py --check` PASS；首屏 JS 591,232 B / 640,000 B / 剩余 48,768 B；assetDigest `6ed9b0d4376b10bdb75945be78f9c68eb333c8f0089238f2c96335e44cf08711`；`resource-budget.json`。
- 搜索评测：沿用 M5C 对比证据（冻结 58 条 + R7/R8/R9 各 12 条 + DOM 58 条逐行与 M5B-R3 基线完全一致，`noUnexplainedRegress=true`，`search-compare-m5c.json`）；M5C-R 未修改搜索代码或正式内容，全量测试中搜索相关套件全部通过。
- 构建产物：双次可复现 331/8,394,309/`516d...`（`artifact-determinism.json`、`artifact-manifest.json`）。

## 9. 真实远程 CI 记录（CI 链接）

- 独立 PR：https://github.com/EricZhao666/blog/pull/76
- 最终 SHA：01117dc2119a614ccc0bf521346d8da948c4c5c8
- 三项门禁（同一 SHA）：

| 门禁 | 状态 | 运行 ID / CI 链接 |
| --- | --- | --- |
| Push tests | SUCCESS | https://github.com/EricZhao666/blog/actions/runs/51011620776 |
| PR tests | SUCCESS | https://github.com/EricZhao666/blog/actions/runs/51011682207 |
| Content-gate | SUCCESS | https://github.com/EricZhao666/blog/actions/runs/51011682215 |

证据：`docs/maintenance/m5c-publishing/ci-runs.json`。说明：PR Checks：https://github.com/EricZhao666/blog/pull/76/checks；功能与全部证据提交 `01117dc2119a614ccc0bf521346d8da948c4c5c8` 的三项远程 CI 均 SUCCESS。后续仅更新本报告/证据 CI 记录的文档提交不改变代码、测试、预算或产物，最终分支 HEAD 状态以 PR #76 Checks 页面为准。

> 注：上表为 M5C 首轮功能/全部证据提交 `01117dc` 的真实记录；M5C-R 在同一 PR #76 分支追加提交后的两轮记录见 9.1（代码/测试/证据/report 提交与仅记录 CI 的最终 HEAD 提交）。

### 9.1 M5C-R 最终 Pages tar 修复验证

- 仓库/分支：`EricZhao666/blog`，`maintenance/m5c-pages-publishing-boundary`，沿用现有 PR #76（不创建新 PR，不自动合并，不推 `main`）。
- M5C-R 代码/测试/工作流/证据/报告提交：`951aa860637ac63ad27b768060e34ac138c0873e`（最小工作流修复、`scripts/verify_pages_tar.py`、P8 正负例与未知隐藏文件回归、治理契约、报告与证据）。
- 该提交真实远程 CI（同一 SHA）：

| 门禁 | 状态 | 运行 ID / CI 链接 |
| --- | --- | --- |
| Push tests | SUCCESS | https://github.com/EricZhao666/blog/actions/runs/51239890410 |
| PR tests | SUCCESS | https://github.com/EricZhao666/blog/actions/runs/51239897233 |
| Content-gate | SUCCESS | https://github.com/EricZhao666/blog/actions/runs/51239897208 |

证据：`docs/maintenance/m5c-publishing/ci-runs.json`。说明：M5C-R 提交 `951aa86` 的 Push tests（四分片 4/4 含 shard 0、汇总 job 均 success）、PR tests（四分片 4/4 含 shard 0、汇总 job 均 success）与 Content-gate 均 SUCCESS。后续仅补写本节与 `ci-runs.json` CI 记录的文档提交不改变代码、测试、预算或产物，最终分支 HEAD 状态以 PR #76 Checks 页面为准。状态始终保持 **`M5C_PR_READY`**（代码与离线部署验收通过）与 **`M5C_PRODUCTION_PENDING`**（正式生产 Pages 尚未切换，生产发布边界尚未生效）区分。

## 10. 文件变更

新增：
- `scripts/pages_publish_policy.json`：默认拒绝发布白名单策略；
- `scripts/pages_publish_artifact.py`：白名单构建、双次可复现与运行时闭合校验；
- `scripts/audit_publishing_boundary.py`：跟踪文件只读脱敏审计与产物扫描；
- `scripts/verify_pages_tar.py`：M5C-R 按官方 `upload-pages-artifact@v5` tar 语义的真实打包/解包验证器；
- `docs/maintenance/m5c-publishing/pages-tar-verification.json`、`pages-tar-verification.log`：M5C-R 最终 Pages tar 证据；
- `.github/workflows/pages-artifact-deploy.yml`：手动且默认不部署的独立 Pages 产物工作流；
- `tests/browser/helpers/artifact-server.js`：受控产物测试服务器；
- `tests/browser/publishing-boundary.spec.js`：38 项发布边界/安全真实浏览器专项（含 P8 最终 Pages tar）；
- `docs/maintenance/M5C_PUBLISHING_BOUNDARY_REPORT.md` 与 `docs/maintenance/m5c-publishing/` 证据目录。

修改：
- `.github/workflows/content-gate.yml`：接入 `pages_publish_artifact.py --check` 与 `audit_publishing_boundary.py --ci`；
- `.github/workflows/pages-artifact-deploy.yml`：M5C-R 在 deploy job 的 `actions/upload-pages-artifact@v5` 步骤显式增加 `include-hidden-files: true`，其余保护不变；
- `scripts/run_tests.py`：注册第 116 套 `publishing-boundary`；
- `README.md`：115→116 套正式测试说明；
- `tests/test68_maintenance_governance.py`：套件数同步与 M5C/M5C-R N1–N12 治理契约（N8 精确校验 deploy step，N9 38 项 P1–P8，N12 最终 tar 证据）；
- `docs/maintenance/M4C_TEST_MATRIX.csv`、`docs/maintenance/M4C_GOVERNANCE_MATRIX.csv`：M5C/M5C-R 测试与治理条目 G19–G21。

## 11. 已知限制、未解决问题与部署风险

1. **生产发布边界尚未生效（`M5C_PRODUCTION_PENDING`）**：正式 GitHub Pages 来源仍是 legacy `main` 根目录；历史 docs/tests/scripts/README/package/生成器等仍可通过当前线上 URL 访问，直到人工评审并切换 Pages 来源。新白名单与最终 Pages tar 只在离线受控服务器、本地真实 Chromium 与受控 tar 验证中通过，不能宣称生产已排除。
2. **未执行真实线上新产物部署**：`pages-artifact-deploy.yml` 未运行，未修改 Pages 设置；M5C-R 已在受控环境验证最终 tar 的 331 文件/固定 digest/`.nojekyll` 空文件，但不等于真实线上部署。未来切换前需要单独部署验证、人工确认和在 `github-pages` environment 中显式 `deploy=true`，并重新验证账号/权限与真实 HTTP 公开边界。
3. **历史透明性限制**：即使未来切换为白名单产物，仓库 Git 历史中的历史证据/路径仍存在；本次扫描未发现真实凭据，无需轮换，但若未来发现有效凭据必须立即停用并轮换，排除文件不能撤销历史泄露。
4. **本地环境差异与慢速超时**：本地 2 核 4GB VM 使用系统 Chromium 146 与临时 Playwright 浏览器路径 shim 执行浏览器测试，本轮整体较上一轮慢约 40%；shard 0 的 `static-posts-seo` 在小分片 runner 单套 600s 上限处被终止（603.1s），随后直接运行该套件 60/60 PASS（975.3s），未修改测试超时或跳过断言。CI 使用 `npm ci` 与 Playwright 自带 Chromium，最终以 GitHub Actions 结果为准。
5. **静态生成日期契约**：sitemap/笔记页固定日期 `2026-10-22` 契约保持不变，生成器仍默认系统日期，需显式 `--now 2026-10-22`；本次未改生成器，避免扩大范围。
6. **Warnings**：内容审计既有 113 warnings（112 论文可选元数据 + 1 图谱 147 孤立节点）与产物 4 条正常网络 warning 均未阻断且与历史基线一致；未通过忽略扫描结果来放行。
7. **未自动合并/不推 main**：PR 独立提交、不自动合并；不清理本地或远程分支；不批量改写旧报告；不修改知识图谱孤立节点。

## 12. 验收结论

- 本地定向、真实浏览器发布边界、安全专项、全量 116 套正式测试、内容审计 0 BLOCKER、资源预算 591,232/640,000、构建产物可复现与受控最终 Pages tar 解包验证（331/8,394,309/516d...）全部满足；
- 远程最终 SHA 的 Push tests、PR tests、Content-gate 三项全绿（见第 9 节与 `ci-runs.json`）→ 标记 **`M5C_PR_READY`**；
- **`M5C_PR_READY`：代码与离线部署验收通过；`M5C_PRODUCTION_PENDING`：正式生产 Pages 尚未切换，尚未验证真实线上 Pages 新产物部署，生产发布边界尚未生效。** 只有完成独立人工部署验证并真实切换/验证线上 Pages 后，才能宣称生产发布边界已生效。
