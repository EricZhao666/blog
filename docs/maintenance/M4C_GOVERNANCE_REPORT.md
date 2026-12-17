# M4C 交付报告：长期维护、内容治理与自动化发布体系

> 阶段：M4C（M4 系列基础设施收尾阶段）
> 仓库：`EricZhao666/blog`（本地 `D:/workfunny/blog`）
> 分支：`maintenance/content-governance`（基线 `main` = PR #68 合并提交 `da14e96`）
> 最终状态：**`M4C_PR_READY`**（不自动合并、不直接推送 main、不修改 Pages 配置；最终 SHA 的远程 CI 结果见 PR 正文）

---

## 1. 执行摘要

M4C 不继续做无明确收益的大规模性能重构，而是把 M1–M4 已有能力固化为可持续、可复现、低维护成本的长期机制，并恢复 Content-R 内容建设。本阶段完成：

| 项目 | 结果 |
| --- | --- |
| 正式内容基线（保持未变） | 90 篇文章 / 212 篇论文 / 74 份学习资料 / 45 门课程 / 14 篇笔记 / 447 个图谱节点 / 90 个静态文章页 / 107 条 sitemap / 58 条冻结搜索评测 |
| 正式测试套件 | **111 → 112 套**（新增 `maintenance-governance`，确定性，不启动浏览器） |
| 首屏 JS 预算（未放宽） | **639,599 B / 640,000 B，剩余 401 B**（`js/data.js` 44,648 + `js/user-posts.js` 205 + `js/knowledge.js` 80,089 + `js/app.js` 514,657）；首屏 CSS 207,354 B；搜索索引 622,371 B；图谱数据 430,349 B |
| SW 基线 | `CACHE_VERSION=2026-12-17-1` 保持不变（生产静态资源未改动）；资产摘要 `cca32c456912aa3c...` |
| 统一内容审计 | `python scripts/content_audit.py --ci`：0 BLOCKER / 42 WARNING / 4 MANUAL_REVIEW（10 个检查区） |
| 内容扩展演练 | 隔离副本新增 12 篇文章 + 30 篇论文；10 类故障注入 **10/10 正确识别**；正式内容规模与稳定 ID 摘要不变；`VERDICT=PASS` |
| 演练预算结论 | 12 篇文章使首屏 JS 增至 **644,927 B，超出 640,000 B 达 4,927 B**（`js/data.js` +5,328 B，归因：内容自然增长）；M4C 不放宽预算，Content-R7 需独立预算决策 |
| 测试四分片 | 112 套全部进入 4 分片、无遗漏/无重复，均衡 spread 0.0s；`maintenance-governance` 自动进入 shard-2；分片数未扩大 |
| 交付物 | 5 份文档/CSV + `docs/maintenance/m4c-governance/` 证据目录（审计、基线、预算、性能、分片、演练、故障注入、测试日志、CI 状态） |

---

## 2. 基线核对

- **PR #68 已合并**：`origin/main` 为 `da14e9673bb1ad0c9d6136d7ee5d1f500c03ae15`（`M4B-2: 运行时性能、渲染效率与大规模内容扩展优化 (#68)`）；本地 `main` 已 fast-forward 并切出 `maintenance/content-governance`。
- **工作区**：M4C 开始前干净；未触碰 `main` 分支历史。
- **内容规模**：与任务基线一致（90/212/447/90/107/58）；M4C 全程未新增正式文章、论文或实验室。
- **测试套件**：`scripts/run_tests.py` 的 `TESTS` 注册表核对为 111 套（M4C 前）；新增 `maintenance-governance` 后为 112 套。
- **SW 基线**：`CACHE_VERSION=2026-12-17-1`；四清单：`REQUIRED_ASSETS` 8 项/951,234 B、`OPTIONAL_CORE` 7 项/77,868 B、`OPTIONAL_ASSETS` 30 项/1,523,079 B、`FIRST_SCREEN_ASSETS` 7 项/877,873 B（分类视图，允许与 REQUIRED/OPTIONAL 重叠；互斥检查仅 REQUIRED vs OPTIONAL_CORE vs OPTIONAL_ASSETS）。
- **既有检查**：`build_content.py --check`、`split_posts.py --check`、`gen_feed.py --check`、`check_static_posts.py --check`、`public_papers.py --check`、`check_images.py --check`、`gen_post_pages.js --check` 全部通过。
- 基线证据：`docs/maintenance/m4c-governance/baseline.json`、`sw-baseline.json`、`resource-baseline.json`、`content-audit-baseline.json`。

---

## 3. 第一阶段：现有维护体系审计

完整 43 条清单见 `docs/maintenance/m4c-governance/audit_inventory.csv`，分类汇总：

| 类别 | 条数 | 关键发现 |
| --- | --- | --- |
| 已实现且有效 | 13 | `build_content/split_posts/gen_feed/check_static_posts/public_papers/check_images/gen_post_pages`、发布前测试门禁、M4A-2 四分片、M4B-1/M4B-2 契约、58 条搜索评测、SW 浏览器契约 |
| 已实现但重复 | 4 | `build_content` 已内联 `split_posts/gen_feed/content-links/feed`；`check_static_posts` 与 `gen_post_pages --check` 两层静态页校验；`tests/audit.js` 与多个 jsdom 测试重复巡检；`check_images` 与 `test45` 重叠（均保留互补） |
| 覆盖缺口 | 7 | `gen_notes_pages.js` 无 `--check`（误跑 `--help` 也会重写 `notes/` 与 `sitemap.xml`，已还原并立此证据）；SW 版本/清单/基线无统一只读校验；论文可选元数据不全无检查；学习路线引用缺失文章运行时被静默过滤（M4C 实测确认）；fixture 隔离无 CI 检查；资源预算未统一记录；正文↔索引双向/DOI 重复/图谱边一致性/反向链接无统一审计入口 |
| 依赖人工 | 7 | `--sync` 重建顺序、`CACHE_VERSION` 递增与 SW 清单修改、笔记页生成、外链可达性、主题/引用重复审查、预算超限审批、PR 正文与 CI 证据一致性核对 |
| 已过时文档 | 4 | `BLOG_ARCHITECTURE_AND_MAINTENANCE.md` 写 104 套；`M2B_STATIC_POST_MAINTENANCE.md` 写 54 篇与 `CACHE_VERSION 2026-12-04-1`；`docs/performance/*` 为 M3 基线；M4A/M4B 报告数字为阶段快照 |
| 不再适用历史命令 | 3 | `scripts/candidate_pr.py`、`scripts/process_content_queue.py`（B7C3B 发布队列已下线，仅兼容契约测试引用）；`.github/workflows/content-pipeline.yml` 仅 `workflow_dispatch` |
| 多入口同类操作 | 5 | `npm test` vs `scripts/run_tests.py`；`npm run test:js` / `test:browser` 局部清单（已落后于 112 套）；`content_state.py` / `check_static_posts.py` / `content_audit.py`；`release_candidate.py` vs content-gate；`ci_shard_plan.py` / `ci_shard_gate.py` / `run_tests.py` |

**复用原则**：未新建测试运行器、内容构建器或发布系统；新脚本只组合/解析既有模块与产物。

---

## 4. 第二阶段：统一内容审计入口

新增 `scripts/content_audit.py`（纯 Python、只读、可 `--json` / `--root` / `--ci`），10 个检查区：

| 领域 | 覆盖内容 | 级别 |
| --- | --- | --- |
| A1 稳定 ID·正文↔索引 | 文章 ID 唯一、正文文件与 `js/data.js` 双向对应、实体集合 | BLOCKER |
| A2/A3/A4 元数据·分类标签系列·日期 | 必填字段、分类/标签/系列合法性、日期格式与发布一致、论文可选元数据 | 非法 BLOCKER；可选缺失 WARNING |
| A1/A3 实体 | 论文/学习资料/课程/笔记实体与分类合法性 | BLOCKER |
| A7 论文重复 | 论文稳定 ID、arXiv/DOI/IEEE/标题去重键重复 | BLOCKER |
| A6 内部链接 | 路由/文章/论文/wikilink 引用目标有效性（代码块内示例链接不误报） | BLOCKER |
| A8/A9 引用与图谱 | 显式引用↔反向链接一致、图谱节点/边完整性、孤立节点报告 | 结构 BLOCKER；孤立 WARNING（147） |
| A10 学习路线 | `js/tech-navigation.js` 三条路线阶段目标有效性 | BLOCKER（补齐运行时静默过滤缺口） |
| A11 静态化与派生 | 静态文章页、RSS、sitemap 与正式内容一致，派生检查可达 | BLOCKER |
| A12 fixture 隔离 | 正式源/静态页/正式产物中合成标记（`syn-post-`、`syn-paper-`、`Synth Author`、`Synthetic Robotics Conf.`、`Synthetic abstract`、`SynthCourse-`、`合成标签-`、`合成压力测试：` 等） | BLOCKER |
| A13 资源预算与 SW | 首屏 JS 预算、SW `CACHE_VERSION`/四清单/资产摘要/基线一致 | BLOCKER |

**实时结果**：`status=PASS`、`blockers=0`、`warnings=42`（主要为论文可选 `venue` 缺失等非阻断项）、`manualReviews=4`。退出码约定：`--ci` 仅 `blockers>0` 返回 1。

**人工审查项（4 项）**：外部链接可达性（不引入依赖实时外网的强制 CI 门禁，外链暂不可达不等同内容无效）、语义主题/引用重复、预算超限/调整审批、发布证据（PR 正文/CI）人工核对。`content-audit-baseline.json` 保留完整机器可读基线；`content-gate.yml` 已新增 `python scripts/content_audit.py --ci` 步骤（受 `relevant == 'true'` 条件约束，保持只读与既有契约测试）。

---

## 5. 第三阶段：Content-R 统一发布契约

标准化 14 步流程已写入 `docs/maintenance/MAINTENANCE_GUIDE.md` 第 3 节：记录基线 → 确定新增内容及关联 → 检查已有内容避免重复 → 分配稳定 ID → 写正文/元数据 → 更新图谱与学习路线 → 更新搜索相关产物 → 生成静态页/RSS/sitemap → 检查 SW 版本与资源清单 → 执行内容审计 → 执行定向测试 → 创建 PR → 等待完整 CI → 输出统一交付报告。

- **入口**：以 `docs/maintenance/MAINTENANCE_GUIDE.md` 第 3 节与 `M4C_TEST_MATRIX.csv` 为准；优先组合既有命令（`public_papers --sync` → `build_content --sync` → `gen_post_pages --sync` → `content_audit --ci` → `run_tests.py --only ...` → 四分片 CI）。
- **边界**：新增的 `content_audit.py`、`resource_budget.py`、`maintenance_drill.py`、`perf_baseline.py` 不含任何自动 `git commit/push/merge`、`gh pr merge` 或 Pages 配置操作（由 `maintenance-governance` F15 扫描源码守护）。
- **消除的重复操作**：此前需要人工分散执行的 SW 版本/清单核对、多个内容一致性脚本结果汇总、论文重复/学习路线目标/fixture 隔离人工检查，现由 `content_audit.py` 一次汇总（不替代各细分 `--check`）；PR 前基线/审计/预算/测试矩阵记录统一到固定证据路径。

---

## 6. 第四阶段：资源预算治理

新增 `scripts/resource_budget.py`：只读解析 `index.html` 首屏脚本/样式与 `sw.js` 四清单、计算字节/摘要、校验预算与 SW 基线、输出归因类别；显式 `--record-sw-baseline` / `--record-resource-baseline` 才写基线文件；不修改 git 状态。

统一记录：`docs/maintenance/M4C_RESOURCE_BUDGET.csv`（类别覆盖：首页关键 JS、首页关键 CSS、路由专属资源、搜索索引、知识图谱数据、实验室按需资源、SW 首次安装与预热资源、正式缓存体积；共 44 行）。关键值：

| 资源 | 当前值 | 预算 / 门禁 | 剩余 | 说明 |
| --- | --- | --- | --- | --- |
| 首页关键 JS | **639,599 B**（4 脚本） | **640,000 B 硬门禁** | **401 B** | `js/data.js` 44,648 + `js/user-posts.js` 205 + `js/knowledge.js` 80,089 + `js/app.js` 514,657 |
| 首页关键 CSS | 207,354 B（2 文件） | 记录+人工审查 | — | `css/style.css` 206,498 + `atom-one-light.min.css` 856；相对 M4B-1 矩阵 -1,520 B（无效代码） |
| 路由专属资源 | 按需（15 项） | 记录+人工审查 | — | M4B-1 将 marked/purify/projects/related/post-slugs 等移出首屏（资源调度变化） |
| 搜索索引 | 622,371 B | 记录+人工审查 | — | 内容自然增长驱动；演练 +12 篇时 +8,246 B |
| 知识图谱数据 | 430,349 B | 记录+人工审查 | — | 447 节点 / 827 显式引用 / 380 系列关联 / 147 孤立；演练 +12 篇时 +46,856 B |
| 实验室按需资源 | 18 个脚本，仅实验室路由加载 | 不得进入首屏 | — | 9 个实验室各 2 个脚本 |
| SW 首次安装与预热 | REQUIRED 8/951,234 B；CORE 7/77,868 B；OPTIONAL 30/1,523,079 B；FIRST_SCREEN 视图 7/877,873 B | SW 基线一致性 BLOCKER | — | `CACHE_VERSION=2026-12-17-1`，摘要一致 |
| 正式缓存体积 | M4B-1 阶段记录 warmHome 等 50 entries / 2,645,913 B | 记录+人工审查（不设硬上限） | — | 来自 `cache-footprint-optimized.json`，离线行为由 SW 浏览器套件守护 |

**归因机制**：区分 `功能新增 / 内容自然增长 / 重复资源 / 无效代码 / 构建方式变化 / 资源调度变化 / 人工审查` 七类（`M4C_RESOURCE_BUDGET.csv` 含“归因规则”行与每行 `attribution`）。**预算调整**必须满足明确理由 + 前后证据 + 独立审查记录；**不得为了满足体积预算删除功能或降低离线覆盖**；**不得未经授权直接放宽 640,000 B**。M4C 没有放宽预算。

**401 B 余量记录**：当前首屏 JS 仅剩 401 B；`resource-budget-check.json` 记录 `status=PASS`、`headroomBytes=401`。M4C 演练证明新增 12 篇文章即超限 4,927 B（见第 8 节），这是后续 Content-R7 的已知阻断决策点。

---

## 7. 第五阶段：性能基线长期管理

新增 `scripts/perf_baseline.py`（不启动浏览器，读取既有 M4B-1/M4B-2 产物 + 实时确定性结构指标），产物：`docs/maintenance/m4c-governance/performance-baseline.json`、`performance-baseline.csv`（172 行）。

- **首页资源请求与字节**：本地首屏 html+js+css = 7 个请求 / 855,745 B；M4B-1 `cold-home` desktop optimized：7 requests、pageEncodedBytes 839,999 B、pageJsBytes 631,125 B、pageCssBytes 208,874 B；mobile-slow LCP 5,280 ms、FCP 1,788 ms。
- **LCP/FCP/TBT 与主线程 TaskDuration**：M4B-2 runtime A 规模：home LCP 188 ms、TaskDuration 198.97 ms、DOM 2,498 节点（M4B-1 中位数 LCP 284 ms、FCP 104 ms、TBT 102 ms desktop）；search wall 1,087 ms、LCP 864 ms；graph wall 1,123 ms、DOM 2,501；`post-switch` longPostMs 177.5 ms、secondPostMs 70.4 ms、backLongMs 27.5 ms。
- **搜索冷启动与热缓存**：M4B-2 runtime A：SLAM 冷计算 1.6 ms / 热缓存 0.2 ms，inputToResultsMs 中位数 278 ms；58 条冻结搜索评测保持无退步（测试套件覆盖）。
- **图谱构建与主要交互**：routeMs 77.6 ms、modelMs 26 ms（scalability A 模型 22 ms）、selectMs 0.5 ms、oneHopMs 1.6 ms、zoomMs 5.5 ms、listMs 7.0 ms；规模 A/B/C 图表见 `performance-baseline.json`。
- **路由生命周期资源**：tech-nav routeMs 64.9 ms、knowledge 70.4 ms、lab 52.6 ms、graph 77.6 ms；`runtime-scalability` 覆盖 50 轮路由稳定性。
- **DOM 规模**：home 2,498 / graph 2,834 / post 975；scalability A homeDomNodes 1,941。
- **SW 缓存与离线行为**：M4B-1 `cache-footprint-optimized.json` 记录预热 OPTIONAL 30 项全部存在（warmPresent=30，warmWaitMs=1,053 ms）、缓存阶段 50 entries / 2,645,913 B；离线/升级行为由 `browser`、`sw-consistency`、`sw-upgrade`、`wikilink-version-consistency`、`initial-load-performance`、`runtime-scalability` 覆盖。
- **A/B/C 三种确定性规模压力保持**：A=正式（90 篇文章 / 212 篇论文 / 447 图谱节点）；B=300 篇 / 1000 篇 / 1500 节点；C=500 篇 / 2000 篇 / 3000 节点。既有 M4B-2 产物记录 A/B/C 增长曲线，`runtime-scalability` 套件继续验证。
- **门禁分层**：确定性结构指标（首屏预算、SW 清单/摘要、索引/图谱字节、静态页/节点数）进入常规门禁；耗时型压力测试保留为独立可执行入口（`node tests/perf/m4b1-measure.js`、`node tests/perf/m4b2-measure.js`、`python scripts/run_tests.py --only initial-load-performance runtime-scalability`），不在每次普通内容提交时执行；不将单次波动作为唯一性能退步判据。

---

## 8. 第六阶段：测试治理 + 第八阶段：内容扩展演练

### 8.1 测试治理

- 注册表 **112 套**全部进入四分片；`ci_shard_plan.py --mode parallel --shards 4` 校验无错误：shard-0 29 套 / shard-1 28 套 / shard-2 28 套 / shard-3 27 套，预计均衡（spread 0.0s），计划摘要 `6485f4927e3d70a0…`；分片数保持 4，未扩大。
- 新套件自动进入既有调度：分片计划直接读取 `run_tests.py` 的 `TESTS`；`maintenance-governance` 自动进入 shard-2，无需手工修改工作流。
- 模块/功能/风险/套件/分片映射：`docs/maintenance/M4C_TEST_MATRIX.csv`（112 行）；SW/静态化/搜索/图谱/知识中心/学习路线/实验室均有明确套件覆盖。
- `tests/audit.js` 的实验室 slug 清单与 `app.js` 实际 9 个一致；其末尾 `process.exit(...?0:0)` 恒 0 的既有约定由 `run_tests.py` 的 pass_marker 判定（未改既有契约）。
- 未删除、弱化或跳过任何既有正式回归；`scripts/run_tests.py` 仅追加 `maintenance-governance` 注册项、GROUPS 与 `EXPLICIT_SERIAL`。新增 `tests/test68_maintenance_governance.py`（确定性，不启动浏览器，不依赖外网）。
- 失败报告定位：测试输出统一 `共 N 项，PASS n，FAIL m` 与失败项名称；内容审计每条 finding 含 `severity/code/location/message`。

### 8.2 隔离内容扩展演练（`scripts/maintenance_drill.py`）

- 在临时隔离副本中执行（复制 `js/`、`data/posts`、`notes/`、`index.html`、`sw.js`、`feed.xml`、`sitemap.xml` 等必要文件），**不触碰正式内容库**。
- 模拟新增：**12 篇文章**（`content-drill-post-01..12`，含既有系列续号、`内容治理演练` / `Content-R7` 标签、wikilink/论文链接/实验室路由链接、代码块内假 wikilink）与 **30 篇论文**（`pub-drill-paper-01..30`，新增分类 `内容治理演练`），更新 `js/tech-navigation.js` 学习路线 12 个 `articleIds`。
- 隔离演练流程执行 `public_papers --sync` → `build_content --sync` → `gen_post_pages --sync`、隔离 `sw.js` 版本改为 `2026-12-17-2` 并记录隔离 SW 基线，再跑内容审计与资源预算检查。
- **规模变化**：posts +12、papers +30、graphNodes +42、staticPages +12、sitemap +12；派生数据：`js/data.js` 44,648→49,976 B（+5,328）、`data/search-index.json` 622,371→630,617（+8,246）、`content-links` 430,349→477,205（+46,856）。
- **预算结果**：首屏 JS 639,599→644,927 B，超出 640,000 B **4,927 B**；归因全部为 **内容自然增长**（文章数 90→102）。这是唯一预期阻断，演练按此判定通过、M4C 不放宽预算。
- **正式内容不变**：演练前后正式内容 `idsDigest`、`postIdsSha256`、`paperIdsSha256` 与规模完全一致（`formalContent.unchanged=true`）。
- 证据：`docs/maintenance/m4c-governance/drill/drill-report.json`、`drill-summary.md`。

### 8.3 代表性故障注入（10/10 识别并定位）

在隔离演练副本上注入 10 类故障，全部为 BLOCKER 级并可定位（code + location）：

| # | 故障类别 | 命中 code | 定位示例 |
| --- | --- | --- | --- |
| 1 | 重复 ID | `CONTENT_DUPLICATE_ID` | `js/data.js[102]`，含重复 ID 值 |
| 2 | 无效内部引用 | `INTERNAL_LINK_INVALID` | `post:content-drill-post-01`，含无效目标 |
| 3 | 缺失正文 | `POST_MISSING_BODY` | `data/posts/<id>.md` |
| 4 | 重复论文 | `PAPER_DUPLICATE_IDENTIFIER` | `js/papers.js` + 重复键 |
| 5 | 无效学习路线目标 | `ROUTE_INVALID_TARGET` | `js/tech-navigation.js#路线/阶段` |
| 6 | 静态页面遗漏 | `STATIC_PAGE_MISSING` | `posts/<id>.html` |
| 7 | sitemap 不一致 | `SITEMAP_MISMATCH` | `sitemap.xml` |
| 8 | SW 版本不一致 | `SW_VERSION_MISMATCH` | `sw.js`，含前后版本 |
| 9 | 合成数据污染 | `FIXTURE_CONTAMINATION` | `data/search-index.json:<行>` |
| 10 | 首屏资源预算超限 | `RESOURCE_BUDGET_EXCEEDED` | `index.html` + 新增脚本路径，含超出字节 |

拆分证据：`docs/maintenance/m4c-governance/fault-injection/fault-injection.json`、`fault-injection.md`。测试专项 `test68` 在独立临时副本中用纯 Python 再次覆盖同类故障注入（不运行 Node 生成器），确保回归稳定。

---

## 9. 第七阶段：维护文档整合

- 建立统一入口 `docs/maintenance/MAINTENANCE_GUIDE.md`：目录与核心模块、Content-R 14 步标准流程、文章/论文/实验室维护、静态页、搜索索引、图谱、SW 与缓存版本、本地测试与 CI、性能测量、发布验收、常见故障定位、资源预算、内容扩展边界、历史报告索引；区分“当前有效契约”与“历史阶段记录”，引用既有有效文档，不复制大量历史内容。
- 更新 `docs/README.md`：维护目录入口补入 M4C 报告、维护指南、M4A/M4B 报告与证据目录链接。
- 为 `docs/maintenance/BLOG_ARCHITECTURE_AND_MAINTENANCE.md` 与 `docs/maintenance/M2B_STATIC_POST_MAINTENANCE.md` 添加历史快照提示（保留原文与历史数字，不删除历史证据）。
- 未删除任何历史阶段报告、原始证据和测试结果。

---

## 10. 第九阶段：专项验收（`maintenance-governance`）

新增 `tests/test68_maintenance_governance.py` 并注册为第 112 套正式专项，覆盖：

- **A 组**：实时内容审计 0 BLOCKER、规模 90/212/447/90/107/58、三级严重度、10 个检查区。
- **B 组**：`baseline.json` 中稳定 ID 摘要与当前一致、SW/预算字段一致、审计报告证据 PASS。
- **C 组**：首屏 JS 639,599/640,000/401、首屏 4 脚本及字节、CSS/搜索索引/图谱字节、SW 版本/清单/摘要/基线一致、6 类归因 + 人工审查。
- **D 组**：10 类故障注入在临时副本逐一识别并定位（见 8.3）。
- **E 组**：112 套无重复、`maintenance-governance` 注册合法、所有文件存在、GROUPS 引用合法、四分片计划校验通过且覆盖 112 套无遗漏重复、计划确定性、串行回退计划通过、核心模块覆盖、CI 保持 `--shards 4`。
- **F 组**：5 份交付文档存在、维护指南主题完整 + 14 步契约 + 历史区分、报告要点齐全、资源预算 CSV/测试矩阵 CSV/治理矩阵 CSV 校验、证据目录齐全、演练证据（12+30+10/10+正式不变+预算归因）、辅助命令无自动 git/PR/Pages 操作、历史报告未删除、新脚本可导入。

---

## 11. 交付物

| 交付物 | 说明 |
| --- | --- |
| `docs/maintenance/M4C_GOVERNANCE_REPORT.md` | 本报告 |
| `docs/maintenance/M4C_GOVERNANCE_MATRIX.csv` | 18 项治理契约矩阵（审计域/严重级别/执行入口/复用能力/新增机制/测试覆盖/证据） |
| `docs/maintenance/M4C_RESOURCE_BUDGET.csv` | 44 行统一资源预算与归因记录 |
| `docs/maintenance/M4C_TEST_MATRIX.csv` | 112 套测试 × 模块/功能/风险/分片/耗时/串行标记 |
| `docs/maintenance/MAINTENANCE_GUIDE.md` | 统一长期维护入口 |
| `docs/maintenance/m4c-governance/` | 证据目录：`baseline.json`、`audit_inventory.csv`、`content-audit-baseline.json`、`resource-baseline.json`、`sw-baseline.json`、`resource-budget-check.json`、`performance-baseline.json/.csv`、`shard-plan.json`、`shard-matrix.json`、`shard-audit.json`、`drill/`、`fault-injection/`、`tests/` 日志、`ci-status.json` |
| 新增脚本 | `scripts/content_audit.py`、`scripts/resource_budget.py`、`scripts/maintenance_drill.py`、`scripts/perf_baseline.py` |
| 新增测试 | `tests/test68_maintenance_governance.py`（第 112 套） |
| 修改 | `scripts/run_tests.py`（注册 + GROUPS + EXPLICIT_SERIAL）、`.github/workflows/content-gate.yml`（新增统一内容审计步骤）、`docs/README.md`、两份历史维护文档加提示 |

---

## 12. 复用、新增、消除重复、人工审查、未达成与维护成本

### 12.1 复用了哪些已有能力

- 内容构建与校验：`build_content.py`、`split_posts.py`、`gen_feed.py`、`check_static_posts.py`、`gen_post_pages.js`、`public_papers.py`、`check_images.py`、`content_links.py`。
- 测试与 CI：`run_tests.py` 注册表、`ci_shard_plan.py` 四分片器、`ci_shard_gate.py` 门禁、`tests.yml` 四分片工作流、`content-gate.yml` 路径判定（`gate_scope.py`）。
- 性能证据：M4B-1/M4B-2 测量脚本与 JSON 产物（`runtime-optimized.json`、`scalability-optimized.json`、`comparison.json`、`cache-footprint-optimized.json` 等），未重建测量框架。
- 内容与图谱：`js/data.js`、`data/posts/`、`js/papers.js`、`js/tech-navigation.js`、`data/content-links.json`、58 条冻结搜索评测基线。
- 契约文档：M4A/M4B 报告、规范文档、历史维护文档（保留并引用）。

### 12.2 新增了哪些维护机制

1. 统一只读内容审计入口 `scripts/content_audit.py`（10 个检查区 + BLOCKER/WARNING/MANUAL_REVIEW 分级 + `--json`/`--ci`）；并接入 `content-gate.yml`。
2. 统一资源预算与 SW 基线校验 `scripts/resource_budget.py` + `sw-baseline.json` / `resource-baseline.json` + 6 类归因 + 人工审查类。
3. 隔离内容扩展与故障注入演练 `scripts/maintenance_drill.py`（12+30 模拟、10 类故障注入、正式内容零污染验证）。
4. 轻量性能基线入口 `scripts/perf_baseline.py`（确定性结构指标 + 既有 M4B 产物汇总；耗时压力测试保持独立入口）。
5. 第 112 套正式专项 `maintenance-governance`（确定性）；四分片计划/审计证据 `shard-plan.json`、`shard-audit.json`。
6. 统一维护入口 `MAINTENANCE_GUIDE.md` 与交付矩阵/证据目录规范。

### 12.3 消除了哪些重复操作

- SW 版本、资源清单、资产摘要此前需人工比对，现由 `resource_budget.py --check` / `content_audit.py` A13 一次完成。
- 论文重复、学习路线无效目标、fixture 污染、正文↔索引双向、图谱引用↔反向链接此前分散在人工检查/零散测试或运行时静默过滤，现统一进 `content_audit.py` 单一报告。
- 资源预算此前分散在 M4B-1/M4B-2 报告与矩阵，现统一到 `M4C_RESOURCE_BUDGET.csv` 与 `resource-baseline.json`。
- 内容发布前“先跑什么、再跑什么”的隐性步骤，固化为 Content-R 14 步与 `M4C_TEST_MATRIX.csv` 定向测试映射。

### 12.4 哪些问题仍需人工审查

- 外部链接可达性（不引入依赖实时外部网络稳定性的强制 CI 门禁；外链暂不可达不等同内容无效）。
- 主题重复与重复引用（人工语义判断；机器仅给标题重复 WARNING）。
- 首屏预算超限/预算调整审批（401 B 余量下 Content-R7 几乎必然触发；须独立决策并留存理由、前后证据与审查记录）。
- `gen_notes_pages.js` 无 `--check`：仅在确需重建笔记页时人工执行并复核 `notes/` 与 `sitemap.xml` diff。
- 生产静态资源修改时的 `CACHE_VERSION` 递增与 `--record-sw-baseline` 显式执行。
- PR 正文数据、最终 SHA 远程 CI 结果与最终报告一致性核对（由本阶段交付流程人工/PR 检查完成）。

### 12.5 哪些目标未达成 / 限制

- **未给 `gen_notes_pages.js` 增加 `--check`**：为避免改动生成器行为与历史模板输出，本阶段只记录缺口并在内容审计 A11 校验 `sitemap.xml` 等一致性；笔记页重建仍需人工按指南操作。
- **未重新执行耗时型 A/B/C 浏览器压力测量**：复用 M4B-1/M4B-2 既有证据与 `runtime-scalability` 套件契约（本阶段范围与时间约束；测量入口保持可独立执行）。
- **未做预算放宽决策**：首屏 JS 640,000 B 保持不变；Content-R7 的新增内容需通过独立预算决策或先做代码拆分/按需化，否则会被门禁阻断（演练已量化为 4,927 B 超出）。
- **未引入自动 commit/push/PR/合并/Pages 工具**（按任务约束）：发布仍由人按 Content-R 14 步与 PR 流程执行。
- **未新增正式文章、论文、实验室，未执行 Content-R7/R8，未重做 UI/前端框架/搜索排序算法**（范围限制）。
- **人工审查项（外链、语义重复、预算决策）不可机器自动判定**，只提供证据与流程。

### 12.6 是否存在新的维护成本

存在，但可控且明显低于新增一套发布系统的成本：

- 新增 4 个 Python 维护脚本 + 1 个专项测试 + 5 份文档/CSV/证据文件，后续需随契约演进同步更新（主要是新 SW 资源时显式 `--record-sw-baseline`、新审计规则时补 `content_audit.py` 与 `test68` 用例、新内容阶段更新维护指南历史索引）。
- `maintenance-governance` 为确定性 Python 测试，含隔离副本复制与 10 类故障注入（不启动浏览器、不跑 Node 生成器），CI 耗时可控；未增加分片数量（保持 4），对既有 111 套 CI 并发结构无额外分片成本。
- `content_audit.py --ci` 加入 content-gate 相关分支，仅在内容/构建路径相关时执行，重复执行成本为纯 Python 读取与解析，秒级完成。
- `gen_notes_pages.js` 无 `--check` 的既有风险仍是人工操作成本，已在维护指南列为禁止无参数运行的显式警告。

---

## 13. 后续 Content-R7 标准执行入口

1. 阅读 `docs/maintenance/MAINTENANCE_GUIDE.md` 第 3 节，严格按 Content-R 14 步执行；基线用 `baseline.json` 对照，并在 PR 前运行 `python scripts/content_audit.py --json ...`。
2. **先解决预算阻断**：按 M4C 演练结论，在当前首屏 JS 639,599 B（余量 401 B）下新增约 12 篇文章会使首屏 JS 超出 4,927 B。Content-R7 启动前必须完成独立预算/实现决策（例如对 `js/data.js`/`js/app.js` 做既有契约允许的按需化/拆分，或走预算调整理由+前后证据+独立审查记录流程）；不得静默放宽或删减功能/离线覆盖。
3. 定向测试选择 `docs/maintenance/M4C_TEST_MATRIX.csv` 中对应模块套件 + `maintenance-governance`；完整回归使用 `tests.yml` 四分片（`ci_shard_plan.py --mode parallel --shards 4`）与 `content-gate.yml`。
4. 交付报告按阶段归档到 `docs/content/robotics-rN/`，最终 PR 正文核对最终 SHA、工作树、CI 状态；不自动合并、不直推 main、不改 Pages。

---

## 14. 最终交付与 CI 状态

- 本地验证（最终代码状态）：
  - 四分片完整回归（与 `.github/workflows/tests.yml` 相同的 `ci_shard_gate.py run-shard` + `aggregate` 命令）：shard-0 29/29、shard-1 28/28、shard-2 28/28、shard-3 27/27，合计 **112/112 PASS，FAIL 0 / SKIP 0 / BLOCKED 0**，汇总门禁 `M4A2_GATE_PASS`（exit 0），日志见 `docs/maintenance/m4c-governance/tests/shard-{0..3}.txt` 与 `local-ci-summary.{json,md}`。
  - `maintenance-governance`：57/57 PASS（`tests/maintenance-governance.txt`）。
  - M4B-1 `initial-load-performance`：49/49 PASS；M4B-2 `runtime-scalability`：PASS（`tests/initial-load-performance.txt`、`tests/runtime-scalability.txt`）。
  - 58 条冻结搜索评测：`search-eval.js` 与 `search-dom-eval.js` 重跑结果与 M4B-2 optimized 基线逐条完全一致（internal/UI/legacy 与 DOM 默认/视口/展开），`all58Retained=true`、`allNoRegression=true`（`search-rank-invariance.json`、`tests/search-eval.txt`、`tests/search-dom-eval.txt`）。
  - 定向内容/门禁/工作流契约测试（test29/test30/test31/ci-shard-gate/content-check/static-posts-check/feed-check）：8/8 套 PASS（`tests/targeted-ci-content.txt`）。
- 远程验收（PR #69，实现提交 `761b6f65ca943d1f21aec0c8eeb05b7c1f7974d8`）：
  - push tests：success（run `49977764197`：shard plan + 4 分片 + 汇总门禁 `node-22 / python-3.12` 全部 success）。
  - PR tests：success（run `49977796173`：shard plan + 4 分片 + 汇总门禁全部 success）。
  - content-gate：success（run `49977796206`，`relevant=true`，实际执行 build_content/split_posts/gen_feed/check_static_posts/统一内容审计 `SUMMARY: PASS (areas=10 blockers=0 warnings=42 manualReviews=4)`/release_candidate，非 skip）。
  - 随后的 docs-only 提交仅记录 CI 证据与本报告状态（不修改生产资源/测试/内容），其 push tests、PR tests、`content-gate` 同样在最终 SHA 上核实为 success，并记录于 PR 正文与 `docs/maintenance/m4c-governance/ci-status.json`。
- 最终 SHA 本地与远程一致、工作树干净；PR 正文数据与最终报告一致。
- 最终状态：**`M4C_PR_READY`**（不自动合并、不直接推送 main、不修改 Pages 配置）。