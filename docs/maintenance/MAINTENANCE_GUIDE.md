# 长期维护指南（统一入口，M5B 前端 CSP 安全加固更新）

> **适用范围**：本指南是 Eric's Notebook（M4C 长期维护治理、M4CR 首屏增长解耦、Content-R9 内容扩展、M5A 运行可靠性/Service Worker 版本一致性/路由安全加固与 M5B 前端动态执行消除/严格 CSP 安全加固后）的长期维护统一入口。
> 文中“当前有效契约”描述仓库**现在**必须遵守的规则；“历史阶段记录”只用于追溯，不得把历史数字当作当前门禁。
> 历史报告、原始证据与测试结果全部保留，不因本指南而删除。

---

## 1. 当前有效契约与历史记录边界

| 类型 | 以什么为准 | 说明 |
| --- | --- | --- |
| 当前内容基线（2026-12-18 Content-R9 内容规模，M5A/M5B 未改内容） | 126 篇文章、302 篇论文、74 份学习资料、45 门课程、14 篇笔记、573 个图谱节点、126 个静态文章页、143 条 sitemap、58 条冻结搜索评测 + 12 条 R7 领域评测 + 12 条 R8 领域评测 + 12 条 R9 领域评测 | 机器可读证据：`docs/content/robotics-r9/baseline.json`；README 统计由 `python scripts/check_readme_stats.py --check` 对照实时内容审计校验；M5B 当前 SW/预算基线见 `docs/maintenance/m4c-governance/sw-baseline.json`、`resource-baseline.json`（M5B 证据副本在 `docs/maintenance/m5b-security/`）；M4C 历史快照保留在 `m4c-governance/baseline.json`，M4CR/Content-R7/Content-R8 快照保留在各自目录 |
| 测试套件 | `scripts/run_tests.py` 的 `TESTS` 注册表（当前 **114 套**；M5B 新增第 114 套正式安全套件 `csp-security`；M5A 第 113 套 `runtime-reliability`，Content-R9 时为 112 套） | 以 `python scripts/ci_shard_plan.py --mode parallel --shards 4` 输出为准；四分片机制保持不变，`runtime-reliability` 进入 shard-1，`csp-security` 进入 shard-2 |
| 首屏 JS 预算 | **640,000 B 硬门禁**；M5B 当前 **586,019 B**，剩余 **53,981 B**（M5B 外置 `js/early-loader.js` 2,568 B + `js/app.js` +6,826 B；M5A 历史基线 576,625 B / 余量 63,375 B；Content-R9 历史 567,196 B / 72,804 B；预算未调整） | 门禁：`tests/browser/initial-load-performance.spec.js`；结构化记录：`docs/maintenance/M4C_RESOURCE_BUDGET.csv`；M5B 证据：`docs/maintenance/m5b-security/resource-budget-after.json`；M5A 证据保留在 `docs/maintenance/m5a-reliability/resource-budget-after.json` |
| SW 缓存版本 | `CACHE_VERSION=2026-12-21-1`，必须与 `js/app.js` 的 `APP_VERSION` 严格一致（M5B 因严格 CSP 外置资源与 SW 清单/离线页调整递增；M5A 历史值 `2026-12-18-2`；Content-R9 历史值 `2026-12-18-1`；Content-R8 历史值 `2026-12-17-5`） | 基线：`docs/maintenance/m4c-governance/sw-baseline.json`（当前值，全资产 50 项 / 2,882,674 B / digest `7dc1675f038cc3f3...`）；M5B 证据副本 `docs/maintenance/m5b-security/sw-baseline.json`；历史 sw-baseline 保留在 M5A/M4CR/Content-R7/R8/R9 证据目录 |
| 发布流程 | 本指南第 3 节的 Content-R 14 步流程 | 辅助命令默认不 commit / 不 push / 不合并 PR / 不改 Pages |
| 当前运行可靠性/安全契约 | 第 6、12、13、14、16 节：SW 立即激活 + 旧客户端隔离 + 用户受控刷新；统一 `safeDecodeURIComponent` 路由解码；统一 `safeExternalUrl` 外部链接协议白名单（仅 HTTP/HTTPS）；M5B 严格 CSP（143 页统一 meta + 离线兜底独立 CSP）、无生产 eval/new Function、无内联脚本/事件/样式 | M5A 报告：`docs/maintenance/M5A_RUNTIME_RELIABILITY_REPORT.md`；M5B 报告：`docs/maintenance/M5B_FRONTEND_SECURITY_REPORT.md`；证据：`docs/maintenance/m5a-reliability/`、`docs/maintenance/m5b-security/` |
| 历史阶段记录 | M4A/M4B/M4C/M4CR、Content-R7/R8/R9、M5A/M5B 报告与证据、`docs/maintenance/m4b1-initial-load/`、`docs/maintenance/m4b2-runtime/`、`docs/maintenance/m4c-governance/`、`docs/maintenance/m4cr-growth/`、`docs/maintenance/m5a-reliability/`、`docs/performance/`、`docs/content/robotics-r1/`…`robotics-r9/` | 只作阶段验收与追溯证据，数字可能已过时；M5A 为当前运行可靠性契约，Content-R9 为当前内容基线 |

> 特别注意：`BLOG_ARCHITECTURE_AND_MAINTENANCE.md`（写 104 套测试）与 `M2B_STATIC_POST_MAINTENANCE.md`（写 54 篇文章、`CACHE_VERSION 2026-12-04-1`）是历史快照文档，已加提示；当前契约以本指南和机器可读基线为准。

---

## 2. 项目目录及核心模块

| 目录 / 模块 | 职责 | 权威文件 / 入口 |
| --- | --- | --- |
| 文章正文与索引 | 正文 Markdown 与 `POSTS` 元数据、拆分产物、搜索语料 | `data/posts/<id>.md`、`js/data.js`、`data/search-index.json`、`data/posts/manifest.json` |
| 论文与学习资料 | 302 篇论文、74 份学习资料的公开投影与稳定 ID | `js/papers.js`、`data/public-papers.json`（`scripts/public_papers.py`）、`js/papers-id-registry.json` |
| 技术导航与学习路线 | R1–R9 系列、三条学习路线、论文/实验室入口 | `js/tech-navigation.js` |
| 知识图谱与引用 | 双向引用、wikilink 解析、图谱节点/边 | `data/content-links.json`、`scripts/content_links.py`、`js/content-links.js`、`js/knowledge-graph.js`、`docs/specifications/KNOWLEDGE_GRAPH_SPEC.md` |
| 搜索 | 搜索索引、别名/发现、最佳匹配、58 条冻结评测 + 12 条 R7 领域评测 + 12 条 R8 领域评测 + 12 条 R9 领域评测 | `data/search-index.json`、`js/search-discovery.js`、`tests/browser/search-*.spec.js`、`docs/maintenance/m3b-search-discovery/search-eval-set.json`、`docs/content/robotics-r7/search-eval-r7.json`、`docs/content/robotics-r8/search-eval-r8.json`、`docs/content/robotics-r9/search-eval-r9.json` |
| 静态化 | 文章静态页、笔记静态页、sitemap | `posts/<id>.html`、`notes/*.html`、`sitemap.xml`、`data/static-posts.json`、`data/static-post-pages.json`、`gen_post_pages.js`、`gen_notes_pages.js`、`scripts/sitemap.js`、`scripts/check_static_posts.py` |
| 知识中心 / 学习闭环 | IndexedDB 收藏/待读/历史/进度/统计 | `js/knowledge.js`、`js/learning-progress.js`、`js/tech-navigation.js`、`app.js` 挂载 |
| 九大工程实验室 | 纯计算模块 + UI 模块，按需加载 | `js/robot-kinematics.js`、`pid-*`、`oee-*`、`spc-*`、`kalman-*`、`path-planning*`、`motion-profile*`、`agv-scheduling*`、`hand-eye-calibration*`；边界说明见 `docs/labs/` |
| 编辑器 / 导入 | Markdown 编辑、草稿历史、本地导入器 | `js/editor.js`（M4CR 从 `js/app.js` 拆出的按需模块，仅 `/editor` 路由加载）；`js/app.js` 保留路由入口与 `loadEditorModule()`；导入器 `scripts/import_post.py` |
| 构建脚本 | 统一派生构建、拆分、RSS、公开论文、链接图谱 | `scripts/build_content.py`、`scripts/split_posts.py`、`gen_feed.py`、`scripts/public_papers.py`、`scripts/content_links.py` |
| 维护治理脚本 | 统一内容审计、资源预算、发布/扩展演练、性能基线、README 统计校验 | `scripts/content_audit.py`、`scripts/resource_budget.py`、`scripts/maintenance_drill.py`、`scripts/content_growth_drill.py`、`scripts/perf_baseline.py`、`scripts/check_readme_stats.py`、`tests/perf/m4cr-growth-probe.js` |
| 运行可靠性 / 安全 | SW 生命周期与旧客户端隔离、离线 scope 兜底、统一安全路由解码、外部链接协议白名单 | `sw.js`、`js/app.js` 的 `APP_VERSION`/`safeDecodeURIComponent`/`safeExternalUrl`/更新横幅、`css/style.css`、`tests/browser/runtime-reliability.spec.js` |
| 前端安全 / CSP | M5B：统一页面 CSP meta、外置初始化脚本、事件委托、受控 POSTS 字面量解析、CSP Report-Only 基线与真实浏览器安全专项 | `index.html`、`404.html`、`gen_post_pages.js`、`gen_notes_pages.js`、`js/early-loader.js`、`js/theme-init.js`、`js/static-page.js`、`js/404.js`、`js/app.js`、`js/editor.js`、`sw.js`、`tests/browser/csp-security.spec.js`、`scripts/csp_report_only_audit.js`、`docs/maintenance/m5b-security/` |
| 测试与 CI | 正式注册表、四分片计划、门禁 | `scripts/run_tests.py`、`scripts/ci_shard_plan.py`、`scripts/ci_shard_gate.py`、`.github/workflows/tests.yml`、`.github/workflows/content-gate.yml` |

---

## 3. 内容新增标准流程（Content-R 统一发布契约）

适用：Content-R7/R8/R9 及后续所有正式内容新增。优先通过既有命令组合实现，**不引入大型发布工具**；任何辅助命令都不得默认提交、推送、合并 PR 或修改 Pages 配置。

1. **记录正式内容基线**：运行 `python scripts/content_audit.py --json docs/maintenance/content-rN/content-audit-before.json`，记录文章/论文/图谱节点/静态页/sitemap/搜索评测数量与稳定 ID 摘要（`postIdsSha256`、`paperIdsSha256`、`idsDigest`）。
2. **确定本批新增文章、论文及关联关系**：列出新增文章稳定 ID、论文 ID、所属系列/分类/标签、引用关系、需要更新的学习路线与实验室入口。
3. **检查已有内容，避免重复主题与重复引用**：先跑 `python scripts/content_audit.py --ci`（0 BLOCKER 才继续）；再人工比对本批标题/主题/论文 DOI/arXiv 与既有索引（对应审计输出中的 MANUAL_REVIEW 项）。
4. **分配稳定 ID**：文章 ID 一经发布不可复用/不改名；论文 ID 按 `public_papers.py` 投影规则与 `dedup_keys` 检查；确认 `js/data.js`、`js/papers.js`、`data/content-links.json` 中无冲突。
5. **写入正文及元数据**：写 `data/posts/<id>.md`（正文与 frontmatter），在 `js/data.js` 的 `POSTS` 与 `data/static-posts.json` 写入/更新本批条目；论文写入 `js/papers.js`，由公开投影生成 `data/public-papers.json`。
6. **更新知识图谱与学习路线**：补正文中的 `[[post:...]]` / `[[paper:...]]` / 站内链接；更新 `js/tech-navigation.js` 的 `CORE_SERIES` / `EXTRA_SERIES` / `ROUTES` 中系列顺序、学习路线阶段 `articleIds`、论文/实验室入口；按需更新实验室关联入口（不改实验室算法）。
7. **更新搜索相关产物**：运行 `python scripts/public_papers.py --sync` → `python scripts/build_content.py --sync` → `node gen_post_pages.js --sync`（三者顺序执行，`build_content --sync` 生成 `js/data.js` 派生块、`data/search-index.json`、`data/posts/manifest.json`、`feed.xml`、`data/content-links.json`）。
8. **生成静态文章页、RSS 与 sitemap**：确认 `posts/<id>.html`、`data/static-post-pages.json`、`js/post-slugs.js`、`feed.xml`、`sitemap.xml` 已同步；运行 `python scripts/check_static_posts.py --check`、`node gen_post_pages.js --check`、`python gen_feed.py --check`。
9. **检查 SW 版本及资源清单**：运行 `python scripts/resource_budget.py --check`。任何生产静态资源的路径/内容/清单变化（包括内容派生数据、`sw.js`、`js/app.js`、`css/style.css`）都必须按第 6/12 节同步递增 `sw.js` 的 `CACHE_VERSION` 和 `js/app.js` 的 `APP_VERSION`，再运行 `python scripts/resource_budget.py --record-sw-baseline`（必要时同时 `--record-resource-baseline`）重记基线。Content-R8 历史版本为 `2026-12-17-4`→`2026-12-17-5`；Content-R9 历史版本 `2026-12-18-1`；M5A 历史版本 `2026-12-18-2`；M5B 当前版本 `2026-12-21-1`。当前首屏 JS 586,019 B，余量 53,981 B（M5A 历史 576,625 B / 余量 63,375 B；Content-R9 历史值 567,196 B / 余量 72,804 B），按每 12 篇文章约 +5,000–8,000 B 估算可持续扩展；编辑器模块（`js/editor.js`）保持按需加载，不得重新塞回首屏。
10. **执行内容审计**：运行 `python scripts/content_audit.py --ci`，要求 `blockers=0`；查看 WARNING 与 MANUAL_REVIEW（外链可达性、主题重复、预算审批），逐项记录处理结论。
11. **执行定向测试**：按 `docs/maintenance/M4C_TEST_MATRIX.csv` 选择模块对应套件（M4CR 内容/增长演练见第 8 节），例如：
    - 内容/构建：`python scripts/run_tests.py --only content-check static-posts-check feed-check`
    - 搜索：`python scripts/run_tests.py --only search-discovery search-best-match search-ux`
    - 图谱/引用：`python scripts/run_tests.py --only content-links knowledge-graph graph-experience`
    - 路线/实验室：`python scripts/run_tests.py --only tech-navigation learning-connections`（实验室按变更路由选对应套件）
    - 治理：`python scripts/run_tests.py --only maintenance-governance`
    - 浏览器/性能：按改动运行 `initial-load-performance`、`runtime-scalability` 或对应 Playwright spec
12. **创建 PR**：基于 `main` 新建 `content/rN...` 分支；提交前确认工作树仅含本批正式内容与派生产物；PR 正文写明内容规模前后值、稳定 ID 摘要、审计结果、定向测试结果、资源预算影响（首屏 JS 余量）。
13. **等待完整 CI**：使用现有四分片 `tests.yml` 全量回归；`content-gate.yml` 必须实际执行并成功（非跳过）；不得为通过而删减测试、降低预算或跳过门禁。
14. **输出统一交付报告**：在 `docs/content/robotics-rN/` 输出交付报告与测试矩阵；核对 PR 正文数据与最终报告、最终 SHA 本地与远程一致、工作树干净；完成合并需由人工按仓库策略执行，**辅助流程不自动合并**。

> M4CR（首屏增长解耦）后，Content-R7 与 Content-R8 已按以上 14 步完成内容扩展；后续 Content-R 可继续直接按以上流程启动。预算现状与 M4CR 五规模实测见 `docs/maintenance/M4CR_CONTENT_GROWTH_REPORT.md`，Content-R7 交付见 `docs/content/robotics-r7/CONTENT_R7_REPORT.md`，Content-R8 交付见 `docs/content/robotics-r8/CONTENT_R8_REPORT.md`。

### 3.1 辅助命令边界

- `scripts/content_audit.py`、`scripts/resource_budget.py`、`scripts/maintenance_drill.py`、`scripts/content_growth_drill.py`、`scripts/perf_baseline.py` 均为只读或显式写证据文件：不执行 `git commit/push/merge`、不调用 `gh pr merge`、不修改 Pages 配置。
- `scripts/content_growth_drill.py` 只在系统临时目录创建隔离副本（A–E 合成规模），不会写入正式内容库；正式内容规模与稳定 ID 摘要必须保持不变。
- 需要写入基线的两个开关必须显式传入：`python scripts/resource_budget.py --record-sw-baseline`、`python scripts/resource_budget.py --record-resource-baseline`。
- 严禁无参数运行 `node gen_notes_pages.js`：当前无 `--check` 模式（连 `--help` 也会重写 `notes/*.html` 与 `sitemap.xml` 日期），只有在确实要重建笔记页时才运行并逐项复核 diff。

---

## 4. 文章、论文及实验室维护

### 4.1 文章

- 权威源：`data/posts/<id>.md` 正文 + `js/data.js` 中 `POSTS` 元数据 + `data/static-posts.json` 策略条目；派生数据（`js/data.js` 派生块、`data/search-index.json`、`data/posts/manifest.json`、`data/content-links.json`、`feed.xml`、`posts/<id>.html`、`sitemap.xml`）不得手改。
- 新增/修改/删除后必须重建并运行 `python scripts/content_audit.py --ci`；稳定 ID 不复用。
- 引用语法见 `docs/specifications/CONTENT_LINK_FORMAT.md`；正文链接支持 `#/post/<id>`、`[[post:<id>]]`、`[[paper:<id>]]`（代码块内的示例链接会被审计忽略，但仍建议避免歧义）。

### 4.2 论文与学习资料

- 权威源：`js/papers.js`（公开论文/资料）；公开投影 `data/public-papers.json` 由 `python scripts/public_papers.py --sync` 生成。
- 必填字段：`id/title/authors/type/date/url/category/collections/retrievedAt`；`type` 仅允许 `preprint/conferencePaper/journalArticle/bookSection`。
- 去重键：`public_papers.dedup_keys` 覆盖 `arxiv:`、`doi:`、`ieee:`、`title:`；重复会被 `content_audit.py` A7 阻断。
- 日期格式允许 `YYYY`、`YYYY-MM`、`YYYY-MM-DD`（历史论文存在 `YYYY-MM`/`YYYY`；新论文推荐 `YYYY-MM-DD` 或与既有风格一致并保持可解析）。
- 学习资料稳定 ID registry 由 `scripts/papers_id_registry.py` 与 `tests/test21/test22` 守护；新增/重排需尊重 registry。
- 历史论文缺失 `venue` 等可选字段只产出 WARNING，不阻断；不要为消警告伪造元数据。

### 4.3 实验室

- 目录与数学边界：`docs/labs/`；每个实验室为“纯计算模块 + UI 演示模块”按需加载（`sw.js` 的 `OPTIONAL_ASSETS` 中 18 个实验室脚本）。
- 9 个稳定 slug：`robot-2r`、`pid-control`、`oee-analysis`、`spc-analysis`、`kalman-filter`、`path-planning`、`motion-profile`、`agv-scheduling`、`hand-eye-calibration`；`tests/audit.js` 的实验室清单与 `app.js` 必须一致（M4C 审计已核对 9 个一致）。
- 维护实验室时运行对应数学套件 + 浏览器验收套件（见 `M4C_TEST_MATRIX.csv`），并保持离线/多视口/深色/键盘无障碍契约；M4C 本身不新增或改造实验室。

---

## 5. 静态页面生成与搜索索引、图谱更新

### 5.1 静态页

- 文章静态页：`node gen_post_pages.js --sync` 生成 `posts/<id>.html`、`js/post-slugs.js`、`data/static-post-pages.json`；只读校验用 `python scripts/check_static_posts.py --check`（content-gate 使用的 Python 哈希级校验）与 `node gen_post_pages.js --check`（模板层，定向测试使用）；离线嵌套文章路径的兜底返回首页按 SW 注册 scope 计算（见第 6/12 节）。
- 笔记静态页：`node gen_notes_pages.js`（**无 `--check`，慎用**，见 3.1）；维护时同时复核 `notes/` 与 `sitemap.xml`。
- sitemap：`sitemap.xml` 由 `scripts/sitemap.js` 参与生成；当前 143 条 = 1 首页 + 126 文章 + 14 笔记 + 1 `/notes/` + 1 `/feed.xml`。`content_audit.py` A11 与 `check_static_posts.py` 校验其与正式内容一致。

### 5.2 搜索索引

- 生成：`python scripts/build_content.py --sync` 重建 `data/search-index.json`（当前 1,005,104 B）；只读校验 `python scripts/split_posts.py --check` / `build_content.py --check`。
- 搜索发现别名：`js/search-discovery.js`（纯数据、无 DOM；Content-R8 追加设备健康/PHM/RUL/振动包络等术语别名组，R1–R8 注释更新）；修改后跑 `search-discovery`、`search-best-match`、`search-ux`。
- 冻结评测：58 条基线在 `docs/maintenance/m3b-search-discovery/search-eval-set.json`（Content-R8 未改写期望；仅 q13「预测性维护」由新专题文章成为 Top1、旧总览保持 Top3，逐条证据见 `docs/content/robotics-r8/evidence/search-diff-58.json`；Top3/Top5 命中零退步）；R7 领域 12 条在 `docs/content/robotics-r7/search-eval-r7.json`（R8 后零变化）；R8 领域 12 条在 `docs/content/robotics-r8/search-eval-r8.json`；M4B-1/M4B-2 搜索快照保留在 `docs/maintenance/m4b1-initial-load/search-eval-*.json`、`docs/maintenance/m4b2-runtime/search-eval-*.json`；任何搜索改动必须保持冻结评测无退步。

### 5.3 知识图谱

- 生成：`python scripts/content_links.py --check`（或随 `build_content.py --sync`）生成 `data/content-links.json`（当前 630,956 B，573 节点 / 1,195 显式引用项 / 578 系列关联项 / 147 历史孤立节点；M5A 不批量修改历史孤立节点）。
- 规范：`docs/specifications/KNOWLEDGE_GRAPH_SPEC.md`；`content_audit.py` A8/A9 校验显式引用↔反向链接一致、图谱节点/边完整性、孤立节点（WARNING）。
- 变更后跑 `content-links`、`knowledge-graph`、`graph-experience`；图谱数据增长会直接影响首屏 `js/data.js` 间接预算/索引体积，按第 9 节归因。

---

## 6. SW 更新、缓存版本与版本一致性契约

### 6.1 当前 SW 基线（M5B；保留 M5A 历史值）

- 权威文件：`sw.js`。`CACHE_VERSION = '2026-12-21-1'`（M5B 由 M5A 的 `2026-12-18-2` 递增），必须与 `js/app.js` 顶部 `APP_VERSION`（以及 `window.__APP_VERSION__`）**完全一致**；`tests/browser/runtime-reliability.spec.js` R0 校验两者一致。
- 四个资源清单（M5B 当前值，`tests/browser/sw.spec.js` 与 `sw-consistency.spec.js` 校验；M5A 历史：8/889,817、7/81,683、31/1,900,489、7/816,404）：
  - `REQUIRED_ASSETS`：10 项 / 896,530 B（新增 `css/offline.css`、`js/early-loader.js`；安装原子阻塞；失败时旧 SW 与旧缓存保持不变）
  - `OPTIONAL_CORE`：9 项 / 83,204 B（新增 `js/theme-init.js`、`js/static-page.js`；有界预热，失败不阻断安装）
  - `OPTIONAL_ASSETS`：31 项 / 1,901,766 B（含 `js/editor.js` 98,752 B、18 个实验室脚本、内容派生按需模块）
  - `FIRST_SCREEN_ASSETS`：9 项 / 825,290 B（分类视图，允许与 REQUIRED/OPTIONAL 重叠）
- 全资产基线：50 项 / 2,882,674 B / digest `7dc1675f038cc3f39a74c9b7833f6941a2fda0930cb3a753612112ce3e68d5a6`（`docs/maintenance/m4c-governance/sw-baseline.json`；M5B 证据副本 `docs/maintenance/m5b-security/sw-baseline.json`；M5A 历史 46 项 / 2,871,989 B / digest `ea544248...` 保留在 `docs/maintenance/m5a-reliability/sw-baseline.json`）。
- 资源互斥约束保持：`REQUIRED_ASSETS`、`OPTIONAL_CORE`、`OPTIONAL_ASSETS` 互不重复；不得通过删减离线覆盖、实验室脚本或编辑器模块来凑体积。

### 6.2 发布与更新流程（强制）

1. 修改任何生产静态资源（`sw.js`、`js/*`、`css/*`、`data/*`、`vendor/*`、静态页模板等）后，先递增日期型版本号：同步修改 `sw.js` 的 `CACHE_VERSION` 与 `js/app.js` 的 `APP_VERSION`（格式 `YYYY-MM-DD-N`，M5A 契约要求两处始终相同）。
2. 运行 `python scripts/resource_budget.py --check`：若出现 `SW_VERSION_MISMATCH` / `SW_ASSET_DIGEST_MISMATCH`，确认版本递增与清单改动符合预期后，显式运行 `python scripts/resource_budget.py --record-sw-baseline --now YYYY-MM-DD` 重记 `docs/maintenance/m4c-governance/sw-baseline.json`；如首屏资源字节变化，同时运行 `--record-resource-baseline --now YYYY-MM-DD` 并更新 `docs/maintenance/M4C_RESOURCE_BUDGET.csv` 的归因列。
3. 更新 `docs/maintenance/M4C_RESOURCE_BUDGET.csv` 当前行以及当阶段交付证据目录中的预算/SW 基线副本；历史阶段基线文件（`docs/maintenance/m4c-governance/baseline.json`、`m4cr-growth/`、`docs/content/robotics-r*/`、`m5a-reliability/` 的修复前证据）只追加不覆盖。
4. 运行 SW 定向套件：`python scripts/run_tests.py --only runtime-reliability sw sw-consistency sw-upgrade sw-snapshot-unit`（以及变更涉及的 `wikilink-version-consistency`、`initial-load-performance`、`runtime-scalability`）。
5. 运行 `python scripts/content_audit.py --ci` 与 `python scripts/resource_budget.py --check`，要求 `blockers=0`；执行全部正式回归与 CI（push tests、PR tests、content-gate）全部实际成功，不自动合并。
6. 发布部署时**不删除旧缓存来“假装解决”版本一致性**：新 SW 安装成功后立即 `skipWaiting()`，`activate` 阶段清理所有旧 `blog-*` 缓存（仅保留当前 `CACHE_VERSION` 的 `blog-<ver>` 与 `blog-rt-<ver>`，不无限保留历史缓存），再按旧客户端隔离策略处理尚未刷新的页面。

### 6.3 版本一致性状态机（M5A-1 方案）

M5A 采用“**新 SW 立即激活 + 旧客户端版本隔离 + 用户受控刷新**”，不采用“延迟删除旧缓存”作为版本一致性方案，也不允许旧页面静默混用新版本延迟加载资源：

1. **V1 页面运行、服务器部署 V2**：V1 页面保留 `APP_VERSION=V1`；V1 SW 对已注册客户端在版本敏感请求前探测服务器 `sw.js` 版本（`VERSION_PROBE_TTL=0` 单飞，离线失败不缓存空结果），发现服务器版本与客户端不兼容时拒绝返回错误混合资源并通知页面显示更新提示。
2. **V2 SW 安装与激活**：V2 SW 通过既有 M2C 原子安装契约安装（`REQUIRED_ASSETS` 全部成功才安装；断网/资源 500 时安装失败，旧 SW 与旧缓存保持可用）。安装成功后 `skipWaiting()` 立即激活；`activate` 清理旧缓存，使用 `MessageChannel` 向所有现有窗口查询 `GET_APP_VERSION`（400ms 超时），将无法确认当前版本的窗口（含无握手旧页面）标记为 legacy 客户端并发送 `SW_ACTIVATED`，随后 `clients.claim()`，再执行既有 M4B-1 `warmOptionalAssets()` 有界预热；不更改 M4B-2 与 M4C-R 编辑器按需加载机制。
3. **旧页面首次打开延迟模块**：对新 SW 下的 legacy 客户端，版本敏感路径（scope 内 `/js/`、`/css/`、`/vendor/`、`/data/`、`/posts/`、`/notes/`、scope 根与 `index.html`）返回受控 `503` JSON（响应头 `X-App-Version-Mismatch: 1`）并发送 `APP_VERSION_MISMATCH`；不会返回 V2 的 JS/CSS/数据与旧 V1 页面混跑。旧页面显示 `#appUpdateBanner`，不自动刷新、不清除 `localStorage` / IndexedDB，草稿、学习进度、收藏保持不变。
4. **用户选择**：点击“稍后”只隐藏横幅（可延迟刷新）；点击“立即刷新”先 `flushDraft(true)` 落盘未保存草稿再 `location.reload()`，重新导航后清除该窗口 legacy 标记并加载一致版本的 V2 资源。若用户继续不刷新，旧页面保持受控隔离并保留可恢复提示，而不是静默混合执行。
5. **多标签页**：各标签页独立握手与标记；新开标签页直接获得 V2 完整资源；旧标签页刷新/导航后解除隔离。导航请求会清理对应 `e.clientId`/`e.resultingClientId` 的旧版本记录后按既有导航缓存策略响应。
6. **离线与失败恢复**：安装期断网/必需资源 500 失败保持 V1 正常；故障恢复后再次检查升级至 V2，延迟模块恢复正常；离线已加载页面继续可用，跨版本隔离期间旧页面不会拿到不完整 V2。

状态转换图与设计取舍、修复前后真实浏览器证据见 `docs/maintenance/M5A_RUNTIME_RELIABILITY_REPORT.md` 与 `docs/maintenance/m5a-reliability/`。额外约束：`fetchServerVersion()` 失败必须返回 `at: 0` 不缓存空结果；`versionCompatible()` 允许测试服务器 `-t2` 测试后缀兼容，但生产版本治理仍严格要求同格式递增且 `CACHE_VERSION === APP_VERSION`。

### 6.4 离线兜底首页与部署 scope（M5A-4）

- `offlineResponse()` 不再使用 `href="./"`（嵌套路由会解析到错误目录），改为 `offlineHomeHref()`：用 `new URL('./', self.registration.scope).pathname` 计算当前注册 scope 的绝对路径并做 HTML 属性转义，链接带 `data-offline-home="1"`。
- 兼容 GitHub Pages 项目子路径（如 `/blog/posts/foo` 离线兜底返回 `/blog/`）、根目录部署（返回 `/`）、`posts/`、`notes/` 静态页面、SPA hash 路由和不同部署 scope；**不得硬编码个人 GitHub Pages 域名或仓库路径**。
- 保留原有首次安装、离线访问和 SW 原子安装契约；离线测试覆盖见 `runtime-reliability.spec.js` D1/D2。

---

## 7. 本地测试与 CI

| 场景 | 命令 | 说明 |
| --- | --- | --- |
| 全量本地回归 | `python scripts/run_tests.py` | 全量（最终验收使用四分片计划执行，见下） |
| 定向套件 | `python scripts/run_tests.py --only <name1> <name2>` | 名称来自 `scripts/run_tests.py` 的 `TESTS`（空格分隔） |
| 治理专项 | `python scripts/run_tests.py --only maintenance-governance` | 确定性内容/治理/文档门禁 |
| 运行可靠性专项（M5A 第 113 套） | `python scripts/run_tests.py --only runtime-reliability` | 真实浏览器双版本 SW、多标签页、延迟加载隔离、草稿/学习进度保留、离线与失败恢复、路由解码、外链协议、离线首页 scope，共 64 项断言 |
| 前端安全 / CSP 专项（M5B 第 114 套） | `python scripts/run_tests.py --only csp-security` | 真实 Chromium 下 49 项断言：143 页 CSP meta/无内联脚本事件样式、动态执行静态扫描、Report-Only 报告链路、CSP 真实阻断、11 类 Markdown 恶意输入净化、搜索/课程/图谱/编辑器注入与离线兜底 |
| CSP Report-Only 审计 | `node scripts/csp_report_only_audit.js --out docs/maintenance/m5b-security/csp-report-only-baseline.json` | 可控响应头服务器下发与正式策略一致的 Report-Only，遍历 13 个生产场景收集页面/服务器违规 |
| 四分片计划（与 CI 一致） | `python scripts/ci_shard_plan.py --mode parallel --shards 4 --out plan.json` | 从 `TESTS` 注册表全量生成；新套件自动进入既有分片 |
| 校验分片计划 | `python scripts/ci_shard_plan.py --validate plan.json --mode parallel --shards 4` | 封签身份/无遗漏/无重复/均衡 |
| 运行单个分片 | `python scripts/ci_shard_gate.py run-shard --shard-id <0..3>` | CI 由 `tests.yml` 矩阵调用并统一汇总 |
| 统一内容审计 | `python scripts/content_audit.py --ci` | 0 BLOCKER 返回 0；`--json` 写完整报告 |
| 资源预算 / SW 基线 | `python scripts/resource_budget.py --check` | 首屏 JS 640,000 B 硬门禁、SW 版本/清单/基线 |
| 门禁相关 | `.github/workflows/tests.yml`（push/pull_request/workflow_dispatch） | 4 分片 + 汇总 job `node-22 / python-3.12` |
| 内容门禁 | `.github/workflows/content-gate.yml`（pull_request/workflow_dispatch） | 只读；`gate_scope.py` 判定 relevant 后执行 `build_content/split_posts/gen_feed/check_static_posts/content_audit/release_candidate` |

测试治理要点：

- 当前 114 套全部进入 CI 四分片（四分片机制不变）；`runtime-reliability` 进入 shard-1，`csp-security` 与 `maintenance-governance` 进入 shard-2（114 套计划摘要见 `docs/maintenance/m5b-security/shard-plan.json`，113 套历史 M5A 计划摘要见 `docs/maintenance/m5a-reliability/shard-plan.json`，历史 M4C 计划摘要见 `docs/maintenance/m4c-governance/shard-audit.json`）。
- 模块↔功能↔风险↔套件↔分片映射见 `docs/maintenance/M4C_TEST_MATRIX.csv`。
- **不得再次扩大 CI 分片数量**（保持 4），除非发现实际阻断问题并获得独立授权；不得删除、弱化或跳过既有正式回归。
- `npm test` 等价于 `python scripts/run_tests.py`；`npm run test:js` / `npm run test:browser` 是落后的局部清单，不能当作完整回归入口。

---

## 8. 性能测量

- **常规门禁只保留确定性结构指标**：`python scripts/content_audit.py --ci` A13 + `python scripts/resource_budget.py --check` + 既有 `initial-load-performance` 首屏 640,000 B 硬门禁；结构指标每次内容提交可跑。
- **轻量基线入口**（读取既有 M4B-1/M4B-2 产物，不启动浏览器）：
  `python scripts/perf_baseline.py --json docs/maintenance/m4c-governance/performance-baseline.json --csv docs/maintenance/m4c-governance/performance-baseline.csv`
- **内容增长五规模隔离演练（M4CR 新增，独立性能/治理审计入口）**：
  `python scripts/content_growth_drill.py --out-dir docs/maintenance/m4cr-growth`
  复用 `scripts/maintenance_drill.py` 的隔离副本机制，验证 A(90/212)、B R7(102/242)、C R8(114/272)、D R12(162/392)、E(300/1000)；输出 `growth-scales.json`、`growth-matrix.csv`、`scale-A..E.json`，正式内容不会被修改。结果：五场景首屏 JS 分别为 544,319 / 549,611 / 554,867 / 575,891 / 636,371 B，均 ≤ 640,000 B。
- **耗时型压力测试（独立性能审计入口，不必每次内容提交执行）**：
  - `node tests/perf/m4b1-measure.js`（首屏网络/性能测量，复用 `tests/perf/http-probe.js`、`net-throttle.js`、`tests/browser/helpers/server.js`）
  - `node tests/perf/m4b2-measure.js`（运行时与 A/B/C 规模压力）
  - `python scripts/run_tests.py --only initial-load-performance runtime-scalability`（M4B-1 49 项断言、M4B-2 61 项断言）
- M4CR 浏览器探针（`tests/perf/m4cr-growth-probe.js`）已记录首页冷/热、搜索冷/热、静态文章直达、编辑器按需加载、SW 预热/离线与前进后退，结果归档 `docs/maintenance/m4cr-growth/scale-A..E.json`；M4B-1 测量工具在 M4CR 基线的产物见 `docs/maintenance/m4cr-growth/m4b1/m4cr.json`。
- 性能基线记录内容：首页资源请求/字节、LCP/FCP/TBT、主线程 TaskDuration、搜索冷启动与热缓存耗时、图谱构建与主要交互耗时、DOM 规模、路由生命周期资源、SW 缓存与离线行为；A=正式内容规模、B=300 篇文章/1000 篇论文/1500 图谱节点、C=500 篇文章/2000 篇论文/3000 图谱节点。
- **判据**：不得将单次波动作为唯一性能退步判据；结合确定性结构指标、固定规模压力与多轮中位数/基线对比；测量脚本模式见 `tests/perf/m4b1-measure.js`、`tests/perf/m4b2-measure.js` 与 M4B-2 报告。

---

## 9. 资源预算治理

- 当前预算：首屏 JS **640,000 B**（硬门禁，`initial-load-performance` 断言 `homeInfo.jsBytes <= 640000`）；M5B 当前 **586,019 B**（`js/early-loader.js` 2,568 + `js/data.js` 67,525 + `js/user-posts.js` 205 + `js/knowledge.js` 80,089 + `js/app.js` 435,632），剩余 **53,981 B**；M5A 历史 576,625 B / 余量 63,375 B、Content-R9 历史值 567,196 B / 余量 72,804 B 保留。首屏 CSS 209,251 B；`js/editor.js` 98,752 B 为 `/editor` 按需资源，不在首屏。
- 统一预算表：`docs/maintenance/M4C_RESOURCE_BUDGET.csv`（已按 M5B 当前值更新：覆盖首页关键 JS/CSS、路由专属资源含 `editor.js`、搜索索引、知识图谱数据、实验室按需资源、SW 首次安装与预热资源、正式缓存体积）；结构化摘要：`docs/maintenance/m4c-governance/resource-baseline.json`、`sw-baseline.json`、`resource-budget-check.json`（均已刷新为 M5B 当前基线；M5B 证据副本 `docs/maintenance/m5b-security/resource-budget-after.json`、`sw-baseline.json`、`resource-baseline.json`；M5A 历史证据保留在 `docs/maintenance/m5a-reliability/`；M4C 旧值保存在 `docs/maintenance/m4cr-growth/before/`，M4CR/Content-R7/R8/R9 证据保留在各自目录）。
- **归因机制**：体积变化必须归入以下类别之一并附前后证据：
  1. `功能新增`：新增脚本/模块或既有模块新增运行时能力；
  2. `内容自然增长`：新增文章/论文/学习资料导致 `data.js`/搜索索引/图谱数据增长；
  3. `重复资源`：同一资源重复加载/打包或 SW 清单互斥破坏（必须修复，不得用预算解释）；
  4. `无效代码`：死代码/冗余样式清理；
  5. `构建方式变化`：打包/拆分/压缩策略调整；
  6. `资源调度变化`：首屏↔按需、SW 清单/预热策略调整（不得降低离线覆盖）；
  7. `人工审查`：外链、主题重复、预算调整审批等非自动项。
- **预算调整规则**：不得未经授权直接放宽既有 640,000 B 预算；预算调整必须有明确理由、前后字节证据与独立审查记录；不得为了满足体积预算删除功能或降低离线覆盖。
- **M4C 历史演练（保留证据）**：新增 12 篇文章 + 30 篇论文后，`js/data.js` 44,648→49,976 B（+5,328 B，内容自然增长），首屏 JS 644,927 B，超出 640,000 B **4,927 B**。该问题已由 M4CR 解耦处理。
- **M4CR 归因与解耦结果**：把仅 `/editor` 使用且首屏执行的编辑器/草稿历史代码拆至按需 `js/editor.js`（97,475 B），`js/app.js` 514,657→419,377 B（-95,280 B），首屏 JS 639,599→544,319 B（-95,280 B）；SW `CACHE_VERSION` 递增为 `2026-12-17-2`，全缓存 46 项 / 2,554,480 B。归因类别为“资源调度变化”（首屏↔按需，非删功能）。
- **M4CR 内容增长实测**：A 90/212 → 544,319 B；B R7 102/242 → 549,611 B（+5,292）；C R8 114/272 → 554,867 B（+10,548）；D R12 162/392 → 575,891 B（+31,572）；E 300/1000 → 636,371 B（+92,052，余量 3,629 B）。五场景均 ≤ 640,000 B 且离线首页成功。**优化目标中“内容增长导致首屏 JS 增量降低≥80%”未达成**：增量仍来自 `js/data.js` 内容元数据，本阶段通过降低基线而非改变增量斜率来释放增长空间。
- **Content-R7 内容增长实测**：新增 12 篇文章 + 30 篇论文（含 4 篇既有文章补充 R7 延伸链接与标签），`js/data.js` 44,648→52,471 B（+7,823 B，内容自然增长：12 篇元数据、标签顺序、既有文章标签/摘要更新），首屏 JS 544,319→552,142 B，剩余 87,858 B；预算仍 640,000 B。搜索索引 622,371→745,761 B，图谱 430,349→496,677 B（489 节点 / 963 显式边 / 446 系列边），均为内容自然增长。SW `CACHE_VERSION` 因生产静态资源修改递增为 `2026-12-17-3`，全资产 46 项 / 2,652,013 B。五规模 M4CR 演练结果保留于 `docs/maintenance/m4cr-growth/`，Content-R7 见 `docs/content/robotics-r7/CONTENT_R7_REPORT.md`。
- **Content-R8 内容增长实测**：新增 12 篇设备健康评估与预测性维护文章 + 30 篇 Crossref 核验论文，`js/data.js` 52,471→60,195 B（+7,724 B，内容自然增长：12 篇元数据与新增标签），首屏 JS 552,142→559,866 B，剩余 80,134 B；预算仍 640,000 B。搜索索引 745,761→859,670 B（Content-R8-R 案例正文修订后 869,358 B，+9,688 B），图谱 496,677→559,830 B（531 节点 / 1,079 显式边 / 512 系列边 / 147 孤立节点），均为内容自然增长。SW `CACHE_VERSION` R8 递增为 `2026-12-17-4`，R8-R 因 `readingMinutes` 元数据修正递增为 `2026-12-17-5`，全资产 46 项 / 2,747,904 B，digest `bda995469015d7b44c27c16a169f6bafad54c4635d88c4b15fc4db4944b6a39c`。隔离演练的合成增量（12 文章 + 30 论文，首屏 JS +5,328 B 至 565,194 B）单独记录于 `docs/content/robotics-r8/evidence/maintenance-drill.json`，不与正式内容增长混用。报告见 `docs/content/robotics-r8/CONTENT_R8_REPORT.md`；R8-R 综合案例故障标签与检测延迟口径修复见 `docs/content/robotics-r8/CONTENT_R8R_REPAIR_REPORT.md` 与 `docs/content/robotics-r8/evidence/case-repair-before-after.json`。
- **M5B 前端安全加固实测**：未新增正式文章/论文，内容数据不变；严格 CSP 外置 `js/early-loader.js` 2,568 B、`js/app.js` 因动态执行消除/CSP 事件委托/转义修复 +6,826 B（428,806→435,632 B，归因：功能新增），首屏 JS 576,625→**586,019 B**（剩余 **53,981 B**，预算仍 640,000 B）。`css/style.css` +392 B（208,003→208,395 B），首屏 CSS 208,859→209,251 B；`js/editor.js` 97,475→98,752 B（+1,277 B，按需不变）；搜索索引 1,005,104 B、图谱 630,956 B（573 节点）不变。SW `CACHE_VERSION` 与 `APP_VERSION` 由 `2026-12-18-2` 递增为 `2026-12-21-1`；全资产 50 项 / **2,882,674 B**，digest `7dc1675f038cc3f39a74c9b7833f6941a2fda0930cb3a753612112ce3e68d5a6`。报告见 `docs/maintenance/M5B_FRONTEND_SECURITY_REPORT.md`。
- **M5A 运行可靠性加固实测**（历史）：未新增正式文章/论文，`js/data.js` 等首屏内容数据不变；`js/app.js` 因 SW 生命周期版本握手、旧客户端隔离、受控刷新横幅、统一路由安全解码与外部链接协议校验增加 **+9,429 B**（419,377→428,806 B，归因：功能新增），`css/style.css` 因更新横幅与降级链接样式增加 **+1,505 B**（206,498→208,003 B，归因：功能新增），首屏 JS 567,196→**576,625 B**（剩余 **63,375 B**，预算仍 640,000 B）。`js/editor.js` 97,475 B 保持按需加载不变；搜索索引 1,005,104 B、图谱 630,956 B（573 节点）不变。SW `CACHE_VERSION` 由 `2026-12-18-1` 递增为 `2026-12-18-2`，`APP_VERSION` 同步为 `2026-12-18-2`；全资产 46 项 / **2,871,989 B**，digest `ea544248e7feb29a866ad5506100b67afbd3613cd2da63f6125918d2b4828dfd`。报告见 `docs/maintenance/M5A_RUNTIME_RELIABILITY_REPORT.md`。
- **Content-R9 内容增长实测**：新增 12 篇工业智能调度与生产系统优化文章 + 30 篇 OpenAlex/DOI 核验论文，`js/data.js` 60,195→67,525 B（+7,330 B，内容自然增长：12 篇元数据与新增标签；`js/tech-navigation.js`、`js/search-discovery.js` 为导航与别名的功能新增/内容同步），首屏 JS 559,866→567,196 B，剩余 72,804 B；预算仍 640,000 B。搜索索引 869,358→1,005,104 B（+135,746 B），图谱 559,830→630,956 B（573 节点 / 1,195 显式边 / 578 系列边 / 147 孤立节点），均为内容自然增长；12 条 R9 领域评测 Top5 100%，58 条冻结评测 Top3/Top5 与 R8/R7 领域评测指标不退化。SW `CACHE_VERSION` 从 `2026-12-17-5` 递增为 `2026-12-18-1`，全资产 46 项 / 2,861,055 B，digest `c77c5bcb3de403687f70b953523017d9cad0b9c89f373f6e632dfd44b4bcdc23`。隔离演练合成增量单独记录于 `docs/content/robotics-r9/evidence/maintenance-drill.json`，不与正式内容增长混用。报告见 `docs/content/robotics-r9/CONTENT_R9_REPORT.md`。

---

## 10. 发布验收

- 内容审计：`python scripts/content_audit.py --ci` 输出 `blockers=0`，WARNING/MANUAL_REVIEW 已逐项处理并在交付报告记录（Content-R8 的 30 条新增摘要缺失 WARNING 来自 Elsevier/OpenAlex 无可用摘要，未编造摘要）。
- 定向测试 + 完整四分片回归通过；`M4B-1` 49 项、`M4B-2` 61 项断言通过；58 条冻结搜索评测 Top3/Top5 无退步，R7/R8 领域评测逐条证据保留。
- 正式内容规模与稳定 ID 摘要与发布前基线一致（除本批预期新增）；无模拟/合成数据残留（`content_audit.py` A12）。
- 静态页/RSS/sitemap/搜索索引/图谱与正式内容一致；SW 版本与资源清单符合第 6 节；首屏 JS 未超 640,000 B（或已取得预算调整独立审查批准）。
- 最终 SHA：本地=远程、工作树干净；PR 正文数据与最终报告一致；`tests.yml` 四分片成功、`content-gate` 明确实际执行且成功；PR 不自动合并、不直推 main、不改 Pages 配置。
- **114 套**正式测试全部通过（既有 112 套 + M5A `runtime-reliability` 第 113 套 + M5B 新增 `csp-security` 第 114 套）；四分片机制与分片数量保持不变。M5B 还需核验：动态执行审计与 CSP 阻断点清单、CSP Report-Only 13 场景真实浏览器证据、严格 CSP 真实阻断（恶意代码未执行）与 DOM 恶意输入专项、143 页无内联脚本/事件/样式、首屏 JS ≤640,000 B、SW 版本/摘要一致、M5A 64 项浏览器断言与 113 套既有回归全部通过、搜索评测无实质退步、内容审计 0 BLOCKER。M5A 历史核验项：修复前真实浏览器问题复现记录、SW 版本一致性与离线 scope 浏览器验证、路由安全解码与外链协议验证、README 统计一致性检查、`python scripts/content_audit.py --ci` 0 BLOCKER、`python scripts/resource_budget.py --check` PASS、维护演练、全部搜索评测无未解释退步。
- 交付物按阶段归档：报告、矩阵 CSV、证据目录（M4C 见 `docs/maintenance/m4c-governance/`；M4CR 见 `docs/maintenance/M4CR_CONTENT_GROWTH_REPORT.md` 与 `docs/maintenance/m4cr-growth/`；Content-R7 见 `docs/content/robotics-r7/`；Content-R8 见 `docs/content/robotics-r8/`；Content-R9 见 `docs/content/robotics-r9/`；M5A 见 `docs/maintenance/M5A_RUNTIME_RELIABILITY_REPORT.md`、`docs/maintenance/M5A_TEST_MATRIX.csv` 与 `docs/maintenance/m5a-reliability/`；M5B 见 `docs/maintenance/M5B_FRONTEND_SECURITY_REPORT.md`、`docs/maintenance/M5B_TEST_MATRIX.csv` 与 `docs/maintenance/m5b-security/`）。

---

## 11. 常见故障及定位方法

| 现象 / 错误 code | 定位方法 | 处理 |
| --- | --- | --- |
| 首屏 JS 超过 640,000 B（`RESOURCE_BUDGET_EXCEEDED`） | `python scripts/resource_budget.py --check` 查看超出字节与 `attribution`；打开 `index.html` 看首屏脚本集合 | 按归因类别处理：内容自然增长需预算独立决策；重复资源/无效代码须修复；不得擅自放宽预算 |
| SW 版本/资源清单不一致（`SW_VERSION_MISMATCH` / `SW_ASSET_MISSING` / `SW_ASSET_BASELINE_MISMATCH`） | `python scripts/resource_budget.py --check`；比对 `docs/maintenance/m4c-governance/sw-baseline.json` | 若确为生产静态资源变更：改 `sw.js` 清单与 `CACHE_VERSION` 后显式 `--record-sw-baseline`；否则恢复误改 |
| SW 更新后旧页面提示更新 / `APP_VERSION_MISMATCH` / 延迟模块 503 | `runtime-reliability` 浏览器套件；检查 `CACHE_VERSION === APP_VERSION`；查看页面 `#appUpdateBanner`；确认旧页面未拿到新版延迟模块 | 属预期版本隔离：提示用户点击“立即刷新”（先落盘草稿再刷新）；不得自动刷新或清理本地数据；若二者版本不一致，同步版本号并重记 SW 基线 |
| 非法路由编码（`URI malformed` / 页面空白） | `runtime-reliability` B 组；确认所有 `decodeURIComponent` 经 `safeDecodeURIComponent`，非法输入进入 `renderRouteNotFound` 受控页面 | 不得用全局 `window.onerror` 吞错；修复具体调用点并用 fallback 处理，不阻断知识中心挂载与后续导航 |
| 动态外部链接出现 `javascript:` / `data:` 等协议 | `runtime-reliability` C 组；检查论文链接与 `renderLinks` 是否调用 `safeExternalUrl` | 不安全链接必须降级为不可点击文本（`aria-disabled="true"` / `.link-card-disabled`），不得只依赖 HTML 转义；外部安全链接保留 `target="_blank" rel="noopener"` |
| 离线兜底页返回错误目录（如 `/blog/posts/` 而非 `/blog/`） | `runtime-reliability` D 组；检查 `offlineHomeHref()` 与响应中 `data-offline-home="1"` 链接 | 使用 `new URL('./', self.registration.scope).pathname`，禁止硬编码域名/仓库路径或恢复 `href="./"` |
| 内容审计 `CONTENT_DUPLICATE_ID` | 报告 `location` 指向 `js/data.js[行]` 或正文/索引位置 | 稳定 ID 唯一；检查是否重复添加文章或复制粘贴索引块 |
| `INTERNAL_LINK_INVALID` | 报告 `location` 指向 `post:<id>` / 路线 / 文档位置与无效目标 | 修链接/补目标；代码块示例链接被忽略，但仍会被 A6 按正文链接检查（真实正文链接必须可解析） |
| `POST_MISSING_BODY` | 报告定位 `data/posts/<id>.md` | 从 `js/data.js` 删除误留条目或补回正文文件，再 `--sync` |
| `PAPER_DUPLICATE_IDENTIFIER` | 报告定位 `js/papers.js` 与重复键（`arxiv:`/`doi:`/`ieee:`/`title:`） | 合并/删重；同步 `public_papers.py --sync` |
| `ROUTE_INVALID_TARGET` | 报告定位 `js/tech-navigation.js#路线/阶段` 与缺失目标 ID | 修正路线 `articleIds`/论文/实验室目标，或补齐对应内容 |
| `STATIC_PAGE_MISSING` / `SITEMAP_MISMATCH` | 报告定位 `posts/<id>.html` / `sitemap.xml` | 重新 `node gen_post_pages.js --sync`（sitemap 按实际生成器重建），复核 `check_static_posts --check` |
| `FIXTURE_CONTAMINATION` | 报告定位 `文件:行`（如 `data/search-index.json:<行>`） | 移除合成数据标记（`syn-post-`/`syn-paper-`/`Synth Author`/`合成标签-` 等）；演练只在隔离目录进行 |
| 派生数据过期（`content-check` / `split-check` / `feed-check` 失败） | `python scripts/build_content.py --check` 给出差异文件 | 按顺序 `python scripts/public_papers.py --sync` → `python scripts/build_content.py --sync` → `node gen_post_pages.js --sync` |
| 静态页哈希不一致 | `python scripts/check_static_posts.py --check`；`node gen_post_pages.js --check` | 禁止手改 `posts/*.html`；重建后复核 |
| 学习路线引用被运行时静默过滤 | `python scripts/content_audit.py --json` 搜索 `ROUTE_INVALID_TARGET` | 运行时不再静默：审计先阻断，修路线引用 |
| `gen_notes_pages.js` 误改 `notes/` 与 `sitemap.xml` | `git status` / `git diff -- notes sitemap.xml` | `git checkout -- notes sitemap.xml` 还原；只有确需重建笔记页时才运行并复核 |
| 测试计划校验失败 / 分片遗漏 | `python scripts/ci_shard_plan.py --mode parallel --shards 4`；`ci_shard_gate.py verify-plan` | 检查 `scripts/run_tests.py` 注册表 `name/file/kind` 合法且唯一、文件存在；新套件无需手工塞分片 |
| 浏览器测试失败 | `python scripts/run_tests.py --only <suite>`；查看对应 `docs/maintenance/<phase>/*.txt` 或测试工作目录输出 | 核对是否端口/构建锁/依赖浏览器安装；不得跳过测试或弱化断言 |

---

## 12. 内容扩展边界

- 当前基础设施为纯静态站点：内容规模增长会直接推高 `js/data.js`（首屏）、`data/search-index.json`、`data/content-links.json`、静态页与 sitemap 数量；发布前必须评估首屏 640,000 B 预算与 SW 清单变化。Content-R7 后首屏余量 87,858 B（552,142 B），按每 12 篇文章约 +7,823 B（含本轮摘要/标签增量）估算，可吸收约 11 批同类增量；E=300/1000 的 M4CR 实测量级已接近预算边界（旧基线余量 3,629 B），不得默认继续无限扩展。
- 确定性规模边界来自 M4B-2：A=正式规模（90/212/447）、B=300 篇文章/1000 篇论文/1500 图谱节点、C=500 篇文章/2000 篇论文/3000 图谱节点；超过 C 的规模未纳入既有验证，不应假设性能/交互仍然成立，需要独立性能审计。
- SW 预缓存为**有界预热**：新增生产静态资源要评估 `REQUIRED_ASSETS`/`OPTIONAL_CORE`/`OPTIONAL_ASSETS` 体积与首次安装/离线覆盖；不得为省体积删减必要离线资源。
- 实验室按需资源有 18 个脚本（约 700KB 级），继续坚持只在实验室路由按需加载，不进入首屏。
- 编辑器模块 `js/editor.js`（97,475 B）自 M4CR 起仅 `/editor`/`/editor/<id>` 路由按需加载（`index.html` 已加 `/editor` 早期预加载，`sw.js` `OPTIONAL_ASSETS` 预热），不得重新合并回 `js/app.js` 首屏执行。
- 不重做 UI、不引入大型前端框架、不重构整个 `app.js`、不重新设计搜索排序算法（M4C 范围约束，除非后续阶段独立立项）。
- 语义主题重复、外链可达性、预算调整属于人工审查/独立决策边界，机器审计只提供证据与警告，不替代人工判断。

---

## 13. 历史报告索引

> 以下为**历史阶段记录**（只读保留，不删除；数字为对应阶段快照，不代表当前基线）。

| 阶段 / 主题 | 报告 / 证据 | 备注 |
| --- | --- | --- |
| M4B-2 运行时性能与规模扩展 | [M4B2_RUNTIME_REPORT.md](M4B2_RUNTIME_REPORT.md)、`M4B2_BOTTLENECK_MATRIX.csv`、`M4B2_SCALABILITY_MATRIX.csv`、`M4B2_TEST_MATRIX.csv`、`m4b2-runtime/` | 111 套测试、A/B/C 规模、61 项断言 |
| M4B-1 首屏加载与资源调度 | [M4B1_INITIAL_LOAD_REPORT.md](M4B1_INITIAL_LOAD_REPORT.md)、`M4B1_RESOURCE_MATRIX.csv`、`M4B1_TEST_MATRIX.csv`、`m4b1-initial-load/` | 49 项断言、640,000 B 门禁建立 |
| M4A-2 CI 四分片 | [M4A2_CI_SHARD_REPORT.md](M4A2_CI_SHARD_REPORT.md)、`M4A2_CI_SHARD_TEST_MATRIX.csv`、`m4a2-ci-shards/` | 四分片与统一汇总门禁 |
| M4A-1 测试并行 | [M4A1_TEST_PARALLEL_REPORT.md](M4A1_TEST_PARALLEL_REPORT.md)、`m4a1-test-parallel/` | 测试运行器并行能力 |
| M3A–M3C 技术导航/搜索/学习闭环 | [M3A_TECH_NAVIGATION_REPORT.md](M3A_TECH_NAVIGATION_REPORT.md)、[M3B_SEARCH_DISCOVERY_REPORT.md](M3B_SEARCH_DISCOVERY_REPORT.md)、[M3C1_SEARCH_BEST_MATCH_REPORT.md](M3C1_SEARCH_BEST_MATCH_REPORT.md)、[M3C2_LEARNING_CONNECTIONS_REPORT.md](M3C2_LEARNING_CONNECTIONS_REPORT.md)、[M3C3_LEARNING_PROGRESS_REPORT.md](M3C3_LEARNING_PROGRESS_REPORT.md) | 历史 G 系列基础设施阶段 |
| M2A/M2B 静态文章页 | [M2A_STATIC_POST_REPORT.md](M2A_STATIC_POST_REPORT.md)、[M2B_STATIC_POST_REPORT.md](M2B_STATIC_POST_REPORT.md)、[M2B_STATIC_POST_MAINTENANCE.md](M2B_STATIC_POST_MAINTENANCE.md) | 维护契约历史快照（54 篇/旧缓存版本） |
| 架构与开发指南（历史） | [BLOG_ARCHITECTURE_AND_MAINTENANCE.md](BLOG_ARCHITECTURE_AND_MAINTENANCE.md)、[DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md) | 写 104 套测试，为历史快照 |
| 性能基线（M3 历史） | `docs/performance/PERF_BASELINE.md`、`PERF_BOTTLENECKS.md`、`PERF_DATA_SPLIT_COMPARISON.md`、`PERF_SW_COMPARISON.md` | 历史性能分析 |
| Content-R1–R6 内容建设 | `docs/content/robotics-r1/` … `docs/content/robotics-r6/` | 各批交付报告、论文清单与测试矩阵 |
| Batch 6–9 历史阶段 | `docs/batches/batch-6/` … `batch-9/` | 历史批次验收证据 |
| M4C 长期维护治理（历史） | [M4C_GOVERNANCE_REPORT.md](M4C_GOVERNANCE_REPORT.md)、`M4C_GOVERNANCE_MATRIX.csv`、`M4C_RESOURCE_BUDGET.csv`、`M4C_TEST_MATRIX.csv`、`m4c-governance/` | 长期治理契约与 M4C 历史证据（资源矩阵 CSV 已按 M4CR 当前值更新） |
| **M4CR 首屏资源增长解耦（历史）** | [M4CR_CONTENT_GROWTH_REPORT.md](M4CR_CONTENT_GROWTH_REPORT.md)、`m4cr-growth/` | 历史基线 544,319 B、预算 640,000 B、SW `2026-12-17-2`、A–E 五规模演练与搜索零退步证据 |
| Content-R7 工业闭环控制 | [CONTENT_R7_REPORT.md](../content/robotics-r7/CONTENT_R7_REPORT.md)、`docs/content/robotics-r7/` | 历史基线 102 文章 / 242 论文 / 489 图谱节点 / 552,142 B 首屏 / SW `2026-12-17-3`；30 篇论文 Crossref 核验、12 条 R7 搜索评测与隔离演练证据 |
| Content-R8 设备健康评估与预测性维护 | [CONTENT_R8_REPORT.md](../content/robotics-r8/CONTENT_R8_REPORT.md)、`docs/content/robotics-r8/` | 历史基线 114 文章 / 272 论文 / 531 图谱节点 / 559,866 B 首屏 / SW `2026-12-17-5`；30 篇论文 Crossref 核验、12 条 R8 搜索评测、合成综合案例与隔离演练证据；Content-R8-R 案例口径修复 |
| **M5B 前端动态执行消除与 CSP 安全加固（当前）** | [M5B_FRONTEND_SECURITY_REPORT.md](M5B_FRONTEND_SECURITY_REPORT.md)、`M5B_TEST_MATRIX.csv`、`m5b-security/` | 当前安全基线：143 页统一 meta CSP、无生产 eval/new Function、无内联脚本/事件/样式、首屏 JS 586,019 B / SW `2026-12-21-1`；13 场景 Report-Only 0 违规、安全专项 49 项 |
| **Content-R9 工业智能调度与生产系统优化（内容基线）** | [CONTENT_R9_REPORT.md](../content/robotics-r9/CONTENT_R9_REPORT.md)、`docs/content/robotics-r9/` | 当前基线 126 文章 / 302 论文 / 573 图谱节点 / 567,196 B 首屏 / SW `2026-12-18-1`；30 篇论文 OpenAlex/DOI 核验、12 条 R9 搜索评测、合成生产物流调度综合案例（A–D 四策略、7 场景×5 种子、独立边界测试）与隔离演练证据 |

---

*本指南由 M4C 阶段建立，M4CR 阶段增补当前基线、五规模演练与按需编辑器模块说明，Content-R7 与 Content-R8 阶段更新内容基线、资源预算与 SW 版本；后续阶段只增补变更记录，不删除历史索引与证据。*
---

## 12. Service Worker 发布与版本一致性检查清单（M5A）

发布前逐项确认：

1. `sw.js` 的 `CACHE_VERSION` 与 `js/app.js` 的 `APP_VERSION` 相同，并满足日期型递增格式 `YYYY-MM-DD-N`；`window.__APP_VERSION__` 与之一致。
2. `REQUIRED_ASSETS`、`OPTIONAL_CORE`、`OPTIONAL_ASSETS` 互斥且全部文件存在；不删除 `js/editor.js`、实验室脚本或离线覆盖资源；`REQUIRED_ASSETS` 保持原子安装，安装失败不清理旧缓存。
3. `activate` 清理旧 `blog-*` 缓存（不无限保留历史缓存），但**不是**以此替代版本一致性：必须先完成现有窗口版本握手，向无法确认版本的旧窗口标记 legacy，并发送 `SW_ACTIVATED` / `APP_VERSION_MISMATCH` 提示。
4. 旧客户端隔离必须覆盖所有版本敏感路径（scope 内 `/js/`、`/css/`、`/vendor/`、`/data/`、`/posts/`、`/notes/`、scope 根与 `index.html`），返回受控 `503` JSON + `X-App-Version-Mismatch: 1`，不得静默返回新版本资源；已知版本客户端在版本敏感请求前探测服务器 `sw.js` 版本（`VERSION_PROBE_TTL=0`，离线失败不缓存空结果）。
5. 页面更新横幅（`#appUpdateBanner`）不自动刷新、不清除 `localStorage`/IndexedDB；点击“稍后”仅隐藏；“立即刷新”先 `flushDraft(true)` 保存草稿再 `location.reload()`；草稿、学习进度、收藏和其他本地数据必须保留。
6. 多标签页各自独立握手；新标签页获取新版本完整资源，旧标签页维持隔离，刷新或导航后解除隔离；导航请求按既有缓存策略响应并清理旧客户端标记。
7. 离线兜底首页使用 `new URL('./', self.registration.scope).pathname` 计算 scope 路径（`data-offline-home="1"`），兼容 GitHub Pages 子路径、根目录、`posts/`、`notes/` 与 SPA hash 路由；不得硬编码域名/仓库路径或使用 `href="./"`。
8. 运行 `python scripts/resource_budget.py --check` 后按第 6.2 节显式重记基线，并执行 `runtime-reliability`、`sw`、`sw-consistency`、`sw-upgrade`、`sw-snapshot-unit`、`wikilink-version-consistency`、`initial-load-performance` 与 `runtime-scalability` 等回归。

---

## 13. 路由错误处理契约（M5A-2）

- `js/app.js` 中所有 URL 路由参数解码统一调用 `safeDecodeURIComponent(value, fallback)`；禁止新增裸 `decodeURIComponent` 用于路由解析。
- `safeDecodeURIComponent` 对 `null/undefined` 返回 fallback，捕获 `URIError` 返回 fallback；调用方根据参数语义传入 `null` 或 `''`，由路由进入统一未找到页面 `renderRouteNotFound()`（如“页面不存在或链接无效”）或既有受控错误状态。
- 覆盖范围包括主路由（`post`、`tags`、`course`、`project`、`codelib`、`editor`）、`updateMetaForRoute`、知识中心挂载与搜索历史解析、知识图谱路由解析、论文链接渲染中的解码点，而不仅是课程路由。
- 输入契约：正常英文、中文及 Unicode 路由必须正常解码；单独 `%`、不完整百分号编码、非法 UTF-8（如 `%E0%A4%A`）、双重编码、不存在的课程/文章/论文 ID 均不得产生未捕获异常，不得阻断知识中心挂载，不得破坏前进/后退/直接深链接之后的导航。
- 禁止通过全局 `window.onerror`/`unhandledrejection` 吞掉异常来掩盖真实程序错误；只有明确参数解码失败在调用点降级。回归测试 `runtime-reliability.spec.js` B 组包含“错误吞没探针”（未捕获异常仍会触发 `pageerror`）。

---

## 14. 外部链接安全契约（M5A-3）

- 所有动态生成的外部链接必须复用 `js/app.js` 的 `safeExternalUrl(url)`，不得另建不同规则；`safeExternalUrl` 先去除首尾空白并拒绝含控制字符/空白/引号/尖括号/反斜杠的输入（`[\u0000-\u001F\u007F\s"'<>\\]`），仅允许 `http://` 或 `https://`（大小写不敏感），再通过 `new URL()` 校验 `protocol` 为 `http:`/`https:` 且 `hostname` 非空。
- 合法范围：HTTP/HTTPS 外链、混合大小写协议（规范化为可解析 URL）、空值与非法 URL（拒绝）、DOI 链接应使用 `https://doi.org/...` 形式通过校验。
- 拒绝范围：`javascript:`、`data:`、`vbscript:`、`file:`、`ftp:`、协议相对 `//host`、前导空白、制表符/换行拆分、HTML 实体/百分号编码变体、反斜杠等；**不得仅依赖 HTML 转义替代 URL 协议验证**。
- 区分内外链：站内 `#/` 相对路由链接按站内链接渲染（无 `target="_blank"`）；外部链接必须通过 `safeExternalUrl` 且带 `target="_blank" rel="noopener"`。
- 不安全链接不得生成可点击 `<a>` 或可执行协议，必须降级为普通不可点击文本：论文链接降级为 `<span class="paper-pdf-link ... " aria-disabled="true">`，链接卡降级为 `<span class="link-card-disabled">`；空值/非法 URL 同样降级。
- 论文链接渲染（`learningBodyPaperLinks` 等）与 `renderLinks()` 必须在使用 `paper.url` 前校验；新增动态外链点须补充 `runtime-reliability.spec.js` C 组用例。

---

## 15. M5B–M5E 阶段待处理事项（M5B 已完成项在下方标注）

以下事项在 M5A 中按任务约束保持原状，留待后续阶段分项评估与独立授权，不得在 M5A 中顺手扩大范围：

- **严格 CSP**：M5A 未引入；M5B 已完成 143 页统一严格 CSP meta、离线兜底独立策略、Report-Only 13 场景基线与真实阻断测试；GitHub Pages 无法下发响应头，meta 不支持 `frame-ancestors`/`report-uri`/`report-to`/`sandbox` 的限制已如实记录，需后续部署平台若支持响应头时再评估响应头策略。
- **`eval` / `new Function` 替换**：M5A 未做；M5B 已移除 `dataReady` eval 与 `parsePostsSource` new Function（静态映射 + 受限字面量解析器），并静态扫描 42 个第一方 JS 无动态执行原语；后续新增代码必须遵守第 16 节并继续跑 `csp-security`。
- **GitHub Pages 发布配置**：M5A 不改变 Pages 发布配置、部署路径假设或工作流权限。
- **分支与 PR 治理**：M5A 不删除本地/远程分支、不自动合并 PR；后续分支清理与合并策略需人工审批。
- **历史证据与测试/文档清理**：M5A 不批量删除 `docs/`、`tests/` 或历史证据；后续如需归档只能追加索引/说明，保留可追溯性。
- **147 个历史孤立节点**：M5A 不批量修改；后续在图谱/内容治理阶段逐个核对引用价值，不得以批量脚本直接改写。
- **正式内容与搜索算法**：M5A 不新增正式文章/论文、不调整搜索算法、不削弱既有评测；后续 Content-R 内容扩展仍按第 3 节 14 步流程执行。
- **阶段衔接**：M5A 遗留风险、验证证据与发布记录见 `docs/maintenance/M5A_RUNTIME_RELIABILITY_REPORT.md`、`docs/maintenance/M5A_TEST_MATRIX.csv` 和 `docs/maintenance/m5a-reliability/`；后续放宽任何约束前必须重新评审安全与兼容性影响。


---

## 16. 前端 CSP 与安全执行边界契约（M5B）

- **正式 CSP（143 页统一 meta）**：`default-src 'self'; script-src 'self' https://giscus.app; style-src 'self' https://giscus.app; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-src https://giscus.app; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'`。来源：`index.html`、`404.html`、`gen_post_pages.js` pageShell、`gen_notes_pages.js` pageShell；修改模板后必须重新运行 `node gen_notes_pages.js` 与 `node gen_post_pages.js --sync` 重建静态页，保持 143 页策略字符串完全一致。
- **离线兜底页**：`sw.js offlineResponse()` 使用独立严格 CSP `default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'`，样式外置 `./css/offline.css`，禁止新增内联 `<style>`/脚本。
- **禁止事项**：生产第一方 JS 不得使用 `eval`、`new Function`、字符串 `setTimeout`/`setInterval`、`document.write`、内联 `onclick`/`onerror` 等事件属性、内联 `<style>`/`style="..."`；不得添加 `unsafe-inline` / `unsafe-eval`；新增第三方源必须单独论证并同步 CSP、Report-Only 基线、安全专项与报告。
- **允许的可信执行**：同源外置脚本、同源 vendor 库、可信同源实验室脚本、白名单 `https://giscus.app` 评论组件；Markdown 输出必须经 `DOMPurify` 严格净化，库加载失败降级为转义 `<pre>`；编辑器只展示/导出代码文本，不执行用户 JavaScript。
- **新增/修改安全点必跑**：`python scripts/run_tests.py --only csp-security runtime-reliability maintenance-governance`、`PW_EXECUTABLE=<chromium> node scripts/csp_report_only_audit.js --out docs/maintenance/m5b-security/csp-report-only-baseline.json`（或 CI 环境 `PW_CHANNEL=chromium`）、`python scripts/resource_budget.py --check`、`python scripts/content_audit.py --ci`。
- **限制如实记录**：GitHub Pages 标准部署无法设置 HTTP 响应头，CSP 以 `<meta http-equiv>` 下发；meta 形式不支持 `frame-ancestors`、`report-uri`、`report-to`、`sandbox`，也不支持 Report-Only 模式；`img-src` 保留 `https:` 是为兼容编辑器外链图片预览/Markdown 外链图片的显式折中，不放宽 `script-src` 或 `style-src`。
