# M4CR：首屏资源增长解耦与内容扩展放行报告

- 阶段：M4C-R（M4C 定向收尾）
- 仓库：`D:/workfunny/blog`
- 分支：`perf/content-growth-decoupling`
- 基线：PR #69 已合并，`main` 基线 `d4b10f9af05cf83b59d6003865d44d6f61360f65`
- 日期：2026-12-17
- 结论状态：**`M4CR_PR_READY`**（最终 SHA 的 CI 状态以 `docs/maintenance/m4cr-growth/ci-status.json` 与本 PR 检查为准）

> 当前有效契约以本报告、`docs/maintenance/MAINTENANCE_GUIDE.md`、`docs/maintenance/m4cr-growth/baseline.json` 与刷新后的 `docs/maintenance/m4c-governance/{resource-baseline,sw-baseline,resource-budget-check}.json` 为准。M4C 历史报告与 `docs/maintenance/m4c-governance/` 中的历史证据保留，不改变其历史语义；M4CR 前的资源快照备份在 `docs/maintenance/m4cr-growth/before/`。

## 1. 基线核实与目标

开始前已核对：正式文章 90 篇、论文 212 篇、图谱节点 447 个、静态文章页 90 个、sitemap 107 条、冻结搜索评测 58 条、正式测试套件 112 套；M4CR 前首屏 JS 639,599 B（预算 640,000 B，余量 401 B），SW `CACHE_VERSION=2026-12-17-1`。R7 隔离演练（+12 篇文章、+30 篇论文）首屏 JS 为 644,927 B，超出预算 4,927 B。

硬性目标全部满足：

- 正式基线首屏 JS 544,319 B ≤ 640,000 B（剩余 95,681 B）；
- B（R7 102/242）549,611 B、C（R8 114/272）554,867 B、D（R12 162/392）575,891 B、E（300/1000）636,371 B，均 ≤ 640,000 B；
- 58 条冻结搜索评测逐条一致（`search-invariance.json` 两份 `identical: true`）；
- M4B-1 的 49 项断言通过（`initial-load-performance` 未修改，49/49）；
- M4B-2 既有正式性能及生命周期契约保留并通过（`runtime-scalability` 未修改）；
- 无新增资源加载失败、深链接失败或离线功能退步；112 套正式测试全部通过，四分片机制不变。

优化目标如实报告：

| 优化目标 | 结果 | 说明 |
| --- | --- | --- |
| 正式基线首屏 JS 尽量降至 < 620,000 B | **达成** | 544,319 B，较原基线下降 95,280 B |
| 内容增长引起的首屏 JS 增量降低 ≥ 80% | **未达成** | 增量仍来自 `js/data.js` 内容元数据，每 12 篇约 +5,328 B；本阶段通过降低基线释放空间，未改变增量斜率，也未调整测量口径 |
| 300 篇/1000 篇场景尽量保持现行首屏预算 | **达成** | E=300/1000 为 636,371 B，余量 3,629 B，离线首页成功 |
| 不增加显著的首屏总资源成本或主线程开销 | **基本达成（需说明）** | 首屏静态关键资源 760,517 B（较 855,745 B 减少 95,228 B），首屏请求仍 7 个；全量 SW 缓存因新增按需模块净增 2,299 B（46 项 / 2,554,480 B）；编辑器仅在 `/editor` 增加 1 个按需请求（97,475 B 模块），首页不加载 |

## 2. 第一阶段：精确资源归因

直接复用 M4C 的 `scripts/resource_budget.py`、`scripts/maintenance_drill.py` 及 M4B 证据，归因数据归档于 `docs/maintenance/m4cr-growth/attribution.json`。

### 2.1 首屏 JS 组成（修改前）

| 文件 | 字节 | 归类 | 首屏用途 |
| --- | ---: | --- | --- |
| `js/data.js` | 44,648 | 内容元数据 + 标签顺序 | 首页卡片/归档/搜索发现所需的标题、标签、摘要等 |
| `js/user-posts.js` | 205 | 本地用户数据桩（固定运行时） | 用户文章覆盖入口 |
| `js/knowledge.js` | 80,089 | 固定运行时（知识中心/学习进度相关公共能力） | 首页导航与知识中心基础能力 |
| `js/app.js` | 514,657 | 固定运行时 + 路由代码（含原编辑器/DraftHistory） | 首页渲染、路由、搜索入口等；其中编辑器约 97 KB 仅在 `/editor` 使用 |
| **合计** | **639,599** | — | 预算 640,000 B，余量 401 B |

`js/data.js` 的内部拆分参考 `attribution.json`：header 433 B、`POSTS` 字面量 42,663 B、尾部 1,552 B（其中 `TAG_ORDER` 1,481 B）。`POSTS` 字段行字节参考：excerpt 14,980、title 5,046、tags 4,755、id 3,168、series 2,689、date 1,080、seriesOrder 144、readingMinutes 94，剩余为键名/引号/标点/换行等 JSON 结构开销。首屏没有发现重复打包、重复 `<script>` 或同内容多 URL 的首屏重复资源；非首屏派生索引（搜索索引、图谱、论文/实验室资源）已有独立按需加载路径，未发现可无风险删除的首屏重复项。

### 2.2 R7 演练新增 5,328 B 的文件与字段来源

R7 演练（+12 篇文章、+30 篇论文）只让 `js/data.js` 从 44,648 B 增至 49,976 B（+5,328 B），从而把首屏 JS 推到 644,927 B（+5,328 B）：

| 字段/来源 | 字节 | 占增量 |
| --- | ---: | ---: |
| excerpt | 1,548 | 29.1% |
| tags | 924 | 17.3% |
| title | 888 | 16.7% |
| series | 624 | 11.7% |
| id | 396 | 7.4% |
| date | 288 | 5.4% |
| readingMinutes | 264 | 5.0% |
| seriesOrder | 252 | 4.7% |
| 结构/标签排序（`TAG_ORDER` 等） | 144 | 2.7% |
| **合计** | **5,328** | **100%** |

同一演练还带来非首屏增长：`data/search-index.json` +8,246 B、`data/content-links.json` +46,856 B；它们不进入首屏 JS 路径，不是本次阻断来源。

### 2.3 非首屏资源与可延迟项

`attribution.json` 的 `lazyResourceCategories` 记录现有按需资源约为：编辑器 97,475 B、Markdown/渲染 125,844 B、搜索/发现 73,833 B、按需内容数据 292,538 B、图谱/关联 503,591 B、学习进度 10,853 B、实验室 628,307 B。首屏必须保留的是 `data.js`、`user-posts.js`、`knowledge.js`、精简后的 `app.js`，以及首屏 CSS（207,354 B）与 HTML（8,844 B）。

归因结论：R7 阻断的直接来源是内容元数据自然增长（`js/data.js` +5,328 B），不是 app.js 新增业务；但原 `js/app.js` 内确实包含仅 `/editor` 使用的编辑器/DraftHistory 大块路由代码，在首屏同步执行，是收益最大且风险最小的非首屏必要代码。将编辑器移到按需加载不改变内容元数据、不改变搜索/图谱/离线覆盖，可使首屏基线一次性下降约 9.5 万字节，从而为 R7–R12 及 300/1000 规模留出安全余量。

## 3. 第二阶段：最小范围解耦方案

采用的方案（只改必要文件，不重构整个 `app.js`、不换框架、不重写搜索/图谱、不引入 Web Worker）：

1. **拆分编辑器模块**：将 `js/app.js` 中原 Editor 区（含 `DraftHistory`、编辑器渲染/导出/草稿逻辑，约 97 KB）拆为独立 `js/editor.js`（97,475 B，gzip 28,834 B）；`js/app.js` 保留路由入口、公共 helper（`isEditorRoute()`、`_currentRoute`、`downloadText()`/`window.__downloadText`）以及 `editorModuleReady()`/`loadEditorModule()`。
2. **复用既有按需加载机制**：`/editor` 与 `/editor/<id>` 路由先渲染 `renderLoading('编辑器')`，再 `await loadEditorModule()`；加载成功执行原渲染逻辑，失败显示 `renderLoadError('编辑器')` 并允许后续重试。首页不加载 `editor.js`。
3. **保持公共能力保护**：离开编辑器时的 `flushDraft` 调用和 `beforeunload` 处理增加 `typeof flushDraft === 'function'` 保护；`downloadText` 保留在公共侧，避免其他路由使用回归。
4. **预加载与离线覆盖**：`index.html` 的 `/editor` 路由 early-preload 列表加入 `js/editor.js`（首页静态首屏脚本仍为 4 个：`data.js`、`user-posts.js`、`knowledge.js`、`app.js`）；`sw.js` 的 `OPTIONAL_ASSETS` 加入 `./js/editor.js`（31 项），并将 `CACHE_VERSION` 按既有契约从 `2026-12-17-1` 递增为 `2026-12-17-2`，重新记录 SW 资产摘要。
5. **保持搜索/图谱/实验室不变**：`search-index.json`、`content-links.json`、搜索排序、图谱框架、实验室按需资源、离线和深链接逻辑均未修改。没有把数据搬到首屏 JSON/HTML，没有提高 640,000 B 预算，也没有删除功能。

未选择的方案及原因：把 `js/data.js` 移出首屏会直接破坏首页卡片/归档/搜索首屏语义，且属于把数据转到其他首屏资源，违背约束；直接放宽预算未经授权；拆分搜索或图谱收益小且触及高风险契约，不符合“最小范围、收益明确”。

### 3.1 修改前后资源对比

| 指标 | M4CR 前（M4C 基线） | M4CR 后 | 变化 |
| --- | ---: | ---: | ---: |
| 首屏 JS | 639,599 B | **544,319 B** | **-95,280 B** |
| 首屏 JS 明细 | `app.js` 514,657 + `knowledge.js` 80,089 + `data.js` 44,648 + `user-posts.js` 205 | `app.js` 419,377 + `knowledge.js` 80,089 + `data.js` 44,648 + `user-posts.js` 205 | `app.js` -95,280 B |
| 首屏 JS 预算余量 | 401 B | **95,681 B** | +95,280 B |
| 首屏 CSS | 207,354 B | 207,354 B | 0 |
| 首屏 HTML | 8,792 B | 8,844 B | +52 B（`/editor` 早期预加载列表） |
| 首屏静态关键资源（HTML+CSS+JS） | 855,745 B | **760,517 B** | **-95,228 B** |
| 首屏请求数 | 7（HTML 1 + JS 4 + CSS 2） | **7** | 0 |
| 首屏运行时子资源（不含 HTML，Resource Timing） | 846,953 B | **751,673 B** | -95,280 B（运行时 6 个子资源） |
| `/editor` 按需模块 | 含于 `app.js` | `js/editor.js` 97,475 B（gzip 28,834 B） | 新增 1 个按需脚本，仅编辑器路由请求 |
| 搜索索引 | 622,371 B | 622,371 B | 0 |
| 图谱数据 | 430,349 B / 447 节点 | 430,349 B / 447 节点 | 0 |
| SW 版本 | `2026-12-17-1` | `2026-12-17-2` | 按生产静态资源变更契约递增 |
| SW 资产清单（全量） | 45 项 / 2,552,181 B（历史基线） | **46 项 / 2,554,480 B** | +1 项 / +2,299 B（新增 editor.js，app.js 减小，index.html +52 B） |
| SW 清单分项 | `REQUIRED_ASSETS` 8 / 951,234；`OPTIONAL_CORE` 7 / 77,868；`OPTIONAL_ASSETS` 30 / 1,523,079；`FIRST_SCREEN_ASSETS` 7 / 877,873 | `REQUIRED_ASSETS` 8 / 856,006；`OPTIONAL_CORE` 7 / 77,920；`OPTIONAL_ASSETS` 31 / 1,620,554；`FIRST_SCREEN_ASSETS` 7 / 782,593 | 全资产摘要见 `m4cr-growth/sw-baseline.json`（digest 前缀 `65eb9bd054540a5d`） |

说明：SW 全量缓存净增 2,299 B 是编辑模块从 `app.js`（首屏）移到 `OPTIONAL_ASSETS`（有界预热，离线仍覆盖 `/editor`）的调度结果；`REQUIRED_ASSETS` 首屏安装体积反而下降 95,228 B（`app.js` -95,280 + `index.html` +52），首屏静态关键资源与请求数均未增加。归因类别按 M4C 既有机制记为**资源调度变化**（首屏↔按需，不删除功能、不降低离线覆盖）。

## 4. 第三阶段：内容增长验证（A–E 五规模）

新增 `scripts/content_growth_drill.py`（复用 `maintenance_drill.make_isolated_copy`、`public_papers --sync`、`build_content --sync`、`gen_post_pages --sync`、隔离树 `record-sw-baseline`/`content_audit.py`/`resource_budget.py`）与 `tests/perf/m4cr-growth-probe.js`（Playwright 探针）。每次演练只操作系统临时隔离目录，结束后核对正式内容规模、稳定 ID 摘要与 `formalUnchanged=true`；产物在 `docs/maintenance/m4cr-growth/growth-scales.json`、`growth-matrix.csv`、`scale-A..E.json`。

| 场景 | 文章/论文 | 首屏 JS (B) | 较 A 增量 (B) | 首屏余量 (B) | 静态关键资源 (B) | 请求数 | 搜索冷/热 (ms) | 搜索冷加载 (B) | 静态文章直达 (ms) | SW 缓存（项/B） | 离线首页 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | --- |
| A 正式基线 | 90 / 212 | 544,319 | 0 | 95,681 | 760,517 | 7 | 287 / 202 | 975,755 | 361 | 46 / 2,554,480 | 成功（90 卡片） |
| B R7 | 102 / 242 | 549,611 | +5,292 | 90,389 | 765,809 | 7 | 287 / 205 | 1,001,456 | 332 | 46 / 2,624,641 | 成功 |
| C R8 | 114 / 272 | 554,867 | +10,548 | 85,133 | 771,065 | 7 | 299 / 203 | 1,027,140 | 333 | 46 / 2,703,287 | 成功 |
| D R12 | 162 / 392 | 575,891 | +31,572 | 64,109 | 792,089 | 7 | 297 / 203 | 1,129,877 | 364 | 46 / 3,101,394 | 成功 |
| E 中长期压力 | 300 / 1000 | 636,371 | +92,052 | 3,629 | 852,569 | 7 | 345 / 204 | 1,571,294 | 371 | 46 / 5,247,654 | 成功（300 卡片） |

所有场景 `auditOk=true`（`content_audit.py --ci`: blockers=0）、`countsOk=true`、`budgetOk=true`、`probeOk=true`，`hardTargets` 汇总 `AtoDWithinBudget=true`、`EWithinBudget=true`、`allProbesOk=true`、`allAuditsOk=true`；热缓存搜索增量均为 0 B / 0 请求；编辑器按需加载在 A/E 均成功（约 250–252 ms），首页未请求 `js/editor.js`；静态文章直达均成功；页面无错误。

运行时性能补充（`m4cr-growth/scale-A.json`）：首页冷启动 265 ms、热启动 48 ms；搜索冷 287 ms / 热 202 ms；静态文章直达 361 ms；SW 缓存 46 项 / 2,554,480 B，离线首页成功。复用 M4B-1 测量工具在 M4CR 基线生成的桌面产物见 `docs/maintenance/m4cr-growth/m4b1/m4cr.json`（2 次样本中位数，用于参考波动，不作为唯一门禁；确定性结构指标仍为预算主判据）：cold-home FCP 240 ms / LCP 322 ms / TBT 6.5 ms；first-search FCP 118 ms / LCP 770 ms / TBT 18.5 ms；cold-post-deeplink FCP 132 ms / LCP 420 ms / TBT 147.5 ms。M4B-2 运行时及 A/B/C 规模契约由既有 `runtime-scalability` 与 M4B-2 套件保持通过。

## 5. 功能与兼容性验证

复用现有正式测试套件，未新增独立测试套件（总套数保持 112）：

- 编辑器按需化相关 jsdom 覆盖：`test8`、`test10`、`test11`、`test20`、`test24`、`test32`、`test35`、`test36`、`test37`、`test16`、`test18` 通过（其中 `test24` 静态源码检查改为拼接 `js/app.js` + `js/editor.js`，未弱化断言；`test38` 59/59）。
- M4B-1：`initial-load-performance` 49/49 通过（仍断言首屏 4 个 defer 脚本与首屏 JS ≤ 640,000 B）。
- M4B-2：`runtime-scalability` 61/61 通过，既有运行时/规模扩展契约保留；`tests/test68_maintenance_governance.py` 同步 M4CR 当前基线与 M4CR 新增治理断言后 78/78 通过，继续作为唯一 `maintenance-governance` 套件（第 112 套）。
- 搜索：`search-eval.js` 与 `search-dom-eval.js` 的 58 条结果逐行一致，归档 `search-eval-after.json`、`search-dom-after.json`、`search-invariance.json`；召回 56/56、无结果 2/2、Top1 legacy 89.7% / internal 89.3% 与基线一致。
- 浏览器契约：`tests/browser/search-discovery.spec.js`、`learning-progress.spec.js`、`learning-connections.spec.js` 的 SW 版本断言按 M4CR 契约更新为 `2026-12-17-2`；`browser`、`sw-consistency`、`sw-upgrade`、`wikilink-version-consistency` 等既有套件纳入完整四分片回归。
- 功能面覆盖：首页冷/热启动、文章静态页直达、搜索首次打开及重复查询、知识中心、知识图谱、学习路线、实验室、前进/后退、SW 新旧版本切换、弱网/离线、路由资源生命周期由既有正式套件与 `m4cr-growth-probe.js` 共同覆盖。
- 完整本地四分片回归（与 `.github/workflows/tests.yml` 相同命令）：`ci_shard_gate.py run-shard` 0–3 + `aggregate` 输出 `M4A2_GATE_PASS`，112/112 套通过、0 FAIL、0 BLOCKED，4 分片分别 29/28/28/27 套；日志与封签报告归档 `docs/maintenance/m4cr-growth/tests/`，计划 `docs/maintenance/m4cr-growth/shard-plan.json`（plan_digest `6485f4927e3d`）。
- `scripts/content_audit.py --ci` PASS：areas=10、blockers=0、warnings=42、manualReviews=4；正式内容 90/212/447/90/107/58 与稳定 ID 摘要不变。
- `scripts/resource_budget.py --check` PASS；`CACHE_VERSION=2026-12-17-2` 与资产摘要一致；`maintenance_drill.py` 已适配当前 headroom（注入规模按当前余量动态计算，避免旧固定注入脚本在新基线下不再超限），其正常/故障演练证据归档 `docs/maintenance/m4cr-growth/drill/`（10/10 故障注入识别、12 文章 + 30 论文、正式内容不变），不覆盖 M4C 历史 `m4c-governance/` 证据。

## 6. 治理视角总结（复用、机制、重复、人工项、未达成与成本）

- **复用了哪些已有能力**：`content_audit.py`（A1–A13 统一内容审计）、`resource_budget.py`（首屏/路由/索引/图谱/SW 清单与摘要、基线记录）、`maintenance_drill.py`（隔离副本与故障注入）、`perf_baseline.py` 与 `m4b1-measure.js` 性能工具、`M4B-1` 49 项断言、`M4B-2` 运行时与 A/B/C 压力套件、`tests/run_tests.py` 112 套注册表与四分片机制、既有 `loadScriptOnce` 按需加载、`sw.js` 四清单与 `OPTIONAL_ASSETS` 预热。未新建独立测试框架、内容构建系统或发布系统。
- **新增了哪些维护机制**：`scripts/content_growth_drill.py`（A–E 五规模隔离验证，一条命令复用既有同步/审计/预算/探针流程）、`tests/perf/m4cr-growth-probe.js`（运行时与 SW/离线探针）、`resource_budget.py` 当前基线记录与 `M4CR_CONTENT_GROWTH_REPORT.md`/`m4cr-growth/` 证据目录；`MAINTENANCE_GUIDE.md` 增补 M4CR 当前基线与扩展边界；`M4C_RESOURCE_BUDGET.csv` 更新当前值。未另建重复维护体系。
- **消除了哪些重复操作**：将 R7/R8/R12/300–1000 规模演练原先需要手工准备隔离副本、手工同步派生、手工对比审计/预算结果的步骤收敛为 `content_growth_drill.py` 一次执行；SW 版本/摘要与资源预算基线通过 `resource_budget.py --record-sw-baseline` / `--record-resource-baseline` 单入口刷新，避免手改多个 JSON 不一致；`maintenance_drill.py` 自适应 headroom 注入，避免旧固定注入脚本随预算变化失效；M4CR 只更新同一份 `M4C_RESOURCE_BUDGET.csv` 与 `MAINTENANCE_GUIDE.md`，不新增重复资源表或指南。
- **哪些问题仍需人工审查**：`content_audit.py` 的 4 项 MANUAL_REVIEW 与 42 项 WARNING（语义主题重复、外部链接可达性、论文元数据提示等；外部链接暂时不可达不等同内容无效，不纳入实时网络强制 CI）；资源预算调整须独立审查；SW/离线行为在真实客户端弱网/SW 升级切换仍需发布前后人工抽查；编辑器模块 UI 交互（草稿、导出、导入）在人工点击路径的体验需在 R7 前抽查；性能探针单次耗时存在环境波动，不能以单次波动判退步。
- **哪些目标未达成**：优化目标“内容增长导致首屏 JS 增量降低 ≥ 80%”未达成（当前增量仍为每 12 篇约 +5,292～5,328 B，来源于 `js/data.js` 元数据）；E=300/1000 虽在预算内但余量仅 3,629 B，说明进一步大规模扩展前仍需处理元数据加载粒度或走预算独立审批；M4CR 未重写搜索排序、未重构 `app.js`、未改变图谱框架（按范围限制不做）。其余硬性目标均达成。
- **是否存在新的维护成本**：新增一份五规模演练脚本、一个探针与一份阶段报告/证据目录，维护成本有限；按需编辑器模块使 `/editor` 首次打开增加 1 次脚本请求和模块加载等待（A/E 实测约 250 ms），离线由 SW 预热覆盖；SW 全量缓存净增 2,299 B（46 项/2,554,480 B），首屏静态关键资源与请求数未增。长期看需要维护“首屏脚本不得重新合并编辑器”的回归断言（已落入 `maintenance-governance` 与 `initial-load-performance` 既有门禁）以及 `data.js` 增长监控。
- **后续 Content-R7 的标准执行入口**：继续严格按 `MAINTENANCE_GUIDE.md` 第 3 节 14 步 Content-R 契约执行；基线记录用 `python scripts/content_audit.py --json <before.json>`，派生生成用 `python scripts/public_papers.py --sync` → `python scripts/build_content.py --sync` → `node gen_post_pages.js --sync`，审计用 `python scripts/content_audit.py --ci`，资源预算用 `python scripts/resource_budget.py --check`，完整回归用 `python scripts/ci_shard_plan.py --mode parallel --shards 4` + `ci_shard_gate.py`；如改动静态资源才递增 SW 并记录摘要。**Content-R7 可以直接启动**，无需再先做基础设施优化；但 R7 开始前仍应运行内容基线审计并在 PR 中记录首屏余量（当前 95,681 B）。

## 7. 尚未解决的问题与后续边界

1. 首屏 JS 增量斜率仍由 `js/data.js` 内容元数据决定（本阶段未改），R7–R12 共约 +31,572 B 可被吸收，但 300 篇/1000 篇时只剩 3,629 B；若后续超过 E 规模或文章元数据继续增字段，应独立评估 `data.js` 懒加载/分片方案，并遵循“不把同体积数据搬到首屏 JSON/HTML、不降低首页/搜索/离线功能”的约束。
2. `test68_maintenance_governance.py` 的 M4C 历史快照检查继续读取 `m4c-governance/baseline.json`（有意保留），M4CR 当前值通过 `m4cr-growth/baseline.json` 与刷新后的资源/审计基线校验；历史报告与原始证据未删除或改写。
3. 外部链接可用性、语义主题重复和预算调整仍是人工审查项；性能耗时型指标仍为独立审计入口，常规门禁仅采纳确定性结构指标与既有阈值。

## 8. 交付物与证据索引

- 本报告：`docs/maintenance/M4CR_CONTENT_GROWTH_REPORT.md`
- 机器可读基线：`docs/maintenance/m4cr-growth/baseline.json`
- 归因：`docs/maintenance/m4cr-growth/attribution.json`
- 五规模：`docs/maintenance/m4cr-growth/growth-scales.json`、`growth-matrix.csv`、`scale-A.json` … `scale-E.json`
- 审计/预算：`docs/maintenance/m4cr-growth/content-audit-after.json`、`resource-budget-after.json`、`resource-budget-check.json`、`resource-baseline.json`、`sw-baseline.json`，以及 `before/` 下 M4CR 前快照
- 搜索：`docs/maintenance/m4cr-growth/search-eval-after.json`、`search-dom-after.json`、`search-invariance.json`
- 性能测量：`docs/maintenance/m4cr-growth/m4b1/m4cr.json`
- 测试日志与 CI 状态：`docs/maintenance/m4cr-growth/tests/`、`docs/maintenance/m4cr-growth/ci-status.json`（最终四分片、push tests、PR tests、content-gate 结果随最终 SHA 归档）
- 更新后的现有记录：`docs/maintenance/MAINTENANCE_GUIDE.md`、`docs/maintenance/M4C_RESOURCE_BUDGET.csv`；SW/资源基线 `docs/maintenance/m4c-governance/{resource-baseline,sw-baseline,resource-budget-check}.json`
