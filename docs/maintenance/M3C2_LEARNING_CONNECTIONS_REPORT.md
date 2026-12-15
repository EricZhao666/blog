# M3C-2 文章、论文、实验室与学习路线联动报告

- 阶段：M3C-2
- 仓库：`EricZhao666/blog`
- 本地项目：`D:/workfunny/blog`
- 基线：PR #62 合并后的 `main`，`cc2908e4e60c33bd6920837b9f8c54956f1ad925`
- 分支：`feature/content-learning-connections`
- 交付状态：PR #63；M3C-2 提交 `5424515` / 文档提交 `a7e176a` 的三项 CI 全绿（`M3C2_PR_READY`）；M3C2-R 整改在同一 PR 上继续，见第 13 节

## 1. 执行摘要

本轮把已有的文章、论文、实验室与学习路线数据接成了双向学习导航，没有新增文章、论文、实验室，也没有建立第二套搜索或索引。

- 文章详情页新增紧凑「学习资源」区：本文引用的论文、可配合学习的实验、所属技术系列、所属学习路线与实际阶段。
- 论文卡片展开时新增「引用该论文的站内文章」反向区，只读取既有 `content-links.byTarget` 的真实文章引用。
- 九个实验室页面新增「相关理论」与「学习路线」入口，理论文章通过同一份正文派生索引反向可达。
- 文章、实验室页面根据 `TechNavigation.buildModel()` 派生路线、阶段与路线内实验室归属；不把同系列或主题相似自动标注成引用或验证关系。
- 关联模块按需异步渲染，失败不阻塞正文、论文信息或实验室演示。

## 2. 基线与规模核验

| 项目 | 基线值 | 本轮结果 |
| --- | ---: | ---: |
| 文章 | 90 | 90 |
| 论文 | 212 | 212 |
| 图谱节点 | 447 | 447 |
| 显式边 | 827 | 827 |
| 系列边 | 380 | 380 |
| 文章 → 论文显式引用 | 320 条 / 72 篇文章 / 187 篇论文 | 未变 |
| 有站内引用的论文 / 无引用论文 | 187 / 25 | 187 / 25 |
| 交互实验室 | 9 | 9 |
| 学习路线 | 3 | 3 |
| 静态文章页 | 90 | 90 |
| sitemap URL | 107 | 107 |

生产逻辑没有写死上述数量；它们只用于本轮基线核验和报告。

## 3. 关联数据契约

| 关系 | 数据源 | 语义 |
| --- | --- | --- |
| 文章 → 论文 | `content-links.bySource['post:<id>']` 中的 `paper:*` | 正文显式引用 |
| 论文 → 文章 | `content-links.byTarget['paper:<id>']` 中的 `post:*` | 反向显式引用 |
| 文章 → 实验室 | `content-links.labs.byPost[postId]` | 仅在正文真实存在 `#/lab/<slug>` 链接时生成 |
| 实验室 → 文章 | `content-links.labs.byLab[slug]` | 由同一份正文索引反向汇总 |
| 文章 / 实验室 → 系列、路线、阶段 | `TechNavigation.buildModel()` 与 `POSTS.series` | 现有编排关系，随内容增删动态变化 |
| 算法相关阅读 | 既有 `Related` 模块 | 单独区域，不混入上述显式关联 |

`labs` 是 `content-links.json` 的顶层展示索引，不新增 `lab` 图谱节点类型，也不改变 `nodes`、`explicit`、`series` 或原有拓扑契约。

## 4. 实现内容

### 4.1 文章学习资源区

`renderPostView()` 在正文与系列导航之后插入按需加载的学习资源槽；`learningResourcesApply()` 在路由完成后并行复用既有 `loadContentLinksIndex()` 与 `loadTechNav()`。

四个分组分别是「本文引用的论文」「可配合学习的实验」「所属技术系列」「学习路线」。分组只接受真实存在且带稳定深链的目标；算法推荐不会进入这些分组。内容超过 5 项时使用 `<details>` 折叠，折叠剩余数量按实际数量计算；无任何显式关联时整区保持隐藏，不生成空白栏目。

### 4.2 论文反向学习入口

`togglePaperCard()` 与旧深链 `locatePapersTarget()` 在卡片展开时调用 `paperLearningLoad()`，收起时隐藏。反向区是 `.paper-card` 的兄弟 `<section>`，不是 `role=button` 卡片内部的嵌套链接，因此：

- 点击关联文章不会触发父卡片收起；
- 键盘焦点可以从卡片自然进入反向区；
- 未展开的 212 篇论文不生成反向内容，按需渲染。

反向区只读取 `byTarget['paper:<id>']` 的 `post:*`：多引用论文显示实际数量与文章列表，零引用论文显示「站内引用 0 篇」且不生成虚构链接。外部论文 PDF 链接保持原有 `target="_blank"` 与 `rel="noopener"`。

### 4.3 实验室与理论文章双向导航

`LAB_LEARNING_DEFS` 统一维护 9 个实验室的 slug、导航短名、完整标题与教学概念。`renderLabPageHtml()` 保持实验室导航、原有演示、学习导航的次序：学习导航放在演示之后，避免异步插入把演示区域推到首屏之外，也避免拖动/触摸坐标在异步填充时发生漂移。`learningLabHtml()` 展示：

- 「相关理论」：来自 `labs.byLab` 的真实文章；
- 「学习路线」：来自 `TechNavigation` 阶段中真实包含该实验室的路线与阶段。

`hand-eye-calibration`、`kalman-filter` 在当前 M3A 路线中没有阶段归属，因此不硬造路线分组；`hand-eye-calibration` 仍显示真实理论文章。九个实验室的数值计算、教学示例与实验状态均未修改。

### 4.4 学习路线上下文

`learningPostRoutes()` 从 `TechNavigation.buildModel()` 的 `intro / stages / cases` 派生文章归属：

- 同一文章可以进入多条真实路线；
- 同一路线已有阶段归属时优先显示阶段，避免「路线导览 + 阶段」重复；
- 文章删除、移动或重命名后，模型不再生成过期入口；
- 不自动标记文章、论文或实验为已完成，也不写入 Knowledge Center 个人阅读进度。

## 5. 加载、缓存与兼容

- 文章区与实验室区并行复用现有索引和导航加载 Promise，不新增重复网络请求。
- 路由 token 与节点 `isConnected` 双重校验，快速切换路由时不会把旧结果写入新页面。
- 文章索引失败时，仍可从正文 DOM 回退已渲染的论文 / 实验室链接；实验室索引失败但有路线时显示「理论学习索引暂不可用，当前只显示可验证的学习路线入口」；索引和路线都不可用时显示「学习导航暂不可用，实验室演示不受影响」。
- 论文反向区索引失败时显示「站内引用索引暂不可用」，不阻塞论文卡片与正文。
- `CACHE_VERSION` 按既有缓存契约由 `2026-12-14-1` 递增为 `2026-12-14-2`，SW 仍预缓存 `./data/content-links.json`。
- 不清理 `localStorage`、IndexedDB 或个人数据；不新增个人记录键。

## 6. 冻结搜索评测

冻结评测集仍为 `M3B-SEARCH-EVAL-1`，58 条查询由 44 条既有有效内容查询、12 条新增入口查询和 2 条无结果查询组成。M3C-2 没有修改评分、别名、排序或搜索架构。

| 口径 | 查询数 | Top-1 | Top-3 | Top-5 |
| --- | ---: | ---: | ---: | ---: |
| Internal（整改前后逐条不变） | 56 | 89.3% | 98.2% | 100.0% |
| 原 UI 顺序 | 56 | 66.1% | 85.7% | 92.9% |
| 真实 DOM 默认已渲染 | 56 | 89.3% | 92.9% | 98.2% |
| 真实 DOM 视口首屏 | 56 | 89.3% | 92.9% | 98.2% |
| 真实 DOM 全部展开 | 56 | 89.3% | 92.9% | 98.2% |
| 无结果查询 | 2 | 2/2 通过 | — | — |

- 逐条对比结果：`internalRankChanges = []`、`uiRankChanges = []`、`domRankChanges = []`。
- 9 条精确文章标题 Internal 与 UI Top-1 均为 100%。
- 6 条论文标题 Internal Top-1 为 83.3%，真实 DOM 三种口径 Top-1 均为 83.3%。
- 真实 DOM 重复计数为 0；仅 `q39` 一条在默认视口首屏未出现，与 M3C1-R 基线相同。

证据文件：

- `docs/maintenance/m3c2-learning-connections/search-eval-after-m3c2.json`
- `docs/maintenance/m3c2-learning-connections/search-dom-after-m3c2.json`
- `docs/maintenance/m3c2-learning-connections/rank-invariance.json`

## 7. 关联覆盖与代表性路径

整改前覆盖基线固化在 `docs/maintenance/m3c2-learning-connections/baseline-coverage.json`，包含 16 条代表性路径（P01–P16），覆盖 R1–R6、路线 A/B/C 的不同阶段、9 个实验室、论文多引用 / 零引用、无显式关联文章等正反例。

整改后覆盖：

| 指标 | 结果 |
| --- | ---: |
| 正文含实验室链接的文章 | 36 |
| `labs.byLab` 覆盖实验室 | 9 / 9 |
| 有站内引用的论文 | 187 |
| 无站内引用的论文 | 25 |
| 代表性路径检查通过 | 16 / 16 |

`labs.byLab` 反向文章数：`robot-2r` 8、`pid-control` 8、`oee-analysis` 3、`spc-analysis` 3、`kalman-filter` 8、`path-planning` 6、`motion-profile` 7、`agv-scheduling` 3、`hand-eye-calibration` 11。

| 路径 | 场景 | 整改前步骤 | 整改后步骤 | 结果 |
| --- | --- | ---: | ---: | --- |
| P01 | 文章 → 二连杆实验室 | 1 | 1 | 通过 |
| P02 | 文章 → 路径规划实验室 | 1 | 1 | 通过 |
| P03 | 文章 → 轨迹实验室 | 1 | 1 | 通过 |
| P04 | 文章 → 路线 B 上下文 + 多实验室 | 1 | 1 | 通过 |
| P05 | 文章 → 路线 B 阶段 4 | 3 | 1 | 通过（减少 2 步） |
| P06 | 文章 → 手眼标定实验室 | 1 | 1 | 通过 |
| P07 | 文章 → 软件工程系列与实验室 | 1 | 1 | 通过 |
| P08 | 文章 → SPC 实验室 | 1 | 1 | 通过 |
| P09 | 文章 → 路线 C 阶段 5 | 1 | 1 | 通过 |
| P10 | 文章 → AGV 调度实验室 | 1 | 1 | 通过 |
| P11 | 卡尔曼实验室 → 滤波理论文章 | 不可直接发现 | 1 | 通过（新增入口） |
| P12 | 手眼标定实验室 → 标定理论文章 | 不可直接发现 | 1 | 通过（新增入口） |
| P13 | `paper-74` → 5 篇引用文章 | 不可直接发现 | 1 | 通过（新增入口） |
| P14 | `paper-13` 无引用论文反例 | 0 | 0 | 通过（显示 0 篇，不生成链接） |
| P15 | 无显式论文/实验室关联文章反例 | 0 | 0 | 通过（整区隐藏） |
| P16 | 文章 → OEE 实验室与多实验室入口 | 1 | 1 | 通过 |

结论：1 条路径由 3 步降为 1 步；3 条原本不可直接发现的路径变为 1 步可达；10 条保持原有 1 步可达；2 条负向反例保持无关联且不生成入口。

## 8. 测试与验收

新增正式专项 `learning-connections`，注册到 `scripts/run_tests.py`，正式套件数由 106 增至 107。

专项 `learning-connections` 覆盖 55 项断言：

- 文章四分组、稳定深链、数量守恒、区域内去重、9 个目标可解析；
- 多实验室文章默认展示 5 项、折叠剩余 4 项、折叠数量正确；
- 无关联文章隐藏学习区且正文、相关阅读仍存在；
- 论文多引用、零引用、旧深链自动展开、键盘 Tab、点击文章不收起父卡片、展开/收起无重复；
- 搜索结果、分类切换后的论文反向区；
- 实验室相关理论、路线、双向闭环、九实验室覆盖；
- 动态删除文章、快速路由、XSS、索引 500、旧索引缺 `labs`、实验室双重降级；
- 390px、深色主题、个人记录不写入、SW 版本与预缓存。

`content-links` 扩展了 `D2b`、`D17b`、`D17c`，验证 `labs` 存在且覆盖 9 个实验室、正文真实实验室链接进入双向索引、围栏代码块中的链接不解析。

定向回归包括 `learning-connections`、`content-links`、`related-content`、`related-reading`、`search-best-match`、`search-discovery`、`search-interaction`、`tech-navigation`、`papers-deeplink`、`sw-consistency`、`sw-upgrade`、`performance-accessibility`。

| 套件 | 通过 / 总数 | 结果 |
| --- | ---: | --- |
| `learning-connections` | 55 / 55 | PASS |
| `content-links` | 38 / 38 | PASS |
| `related-content` | 1 / 1 | PASS |
| `related-reading` | 22 / 22 | PASS |
| `search-best-match` | 47 / 47 | PASS |
| `search-discovery` | 73 / 73 | PASS |
| `search-interaction` | 56 / 56 | PASS |
| `tech-navigation` | 75 / 75 | PASS |
| `papers-deeplink` | 63 / 63 | PASS |
| `sw-consistency` | 37 / 37 | PASS |
| `sw-upgrade` | 25 / 25 | PASS |
| `performance-accessibility` | 59 / 59 | PASS |

### 8.1 回归中发现并修正的显示层问题

1. `search-discovery` 的 B29 仍硬编码 `2026-12-14-1`。缓存版本按既有契约递增到 `2026-12-14-2` 后，断言更新为本轮版本，但继续保留「版本已递增」的契约；复跑 73/73 通过。
2. 全站 `audit` 原先只白名单旧路由，文章学习资源区暴露了真实的 `#/tech`、`#/tech/series/*`、`#/tech/route/*` 链接后，审计将其误报为 12 条未知路由。已在审计中仅补充这三类既有技术导航路由，未放宽其他路由；`audit` 复跑输出「未发现问题」。
3. 首次全量回归中 `robot-kinematics` 的 R2.1/R2.2/R7.3 拖动/触摸断言失败。原因是学习导航最初放在演示之前，异步渲染完成后把演示区域向下推移，测试算出的坐标不再对应演示画布。已把学习导航移到演示之后，保持九个实验室首屏布局与演示坐标不变；`robot-kinematics` 与 `learning-connections` 复跑均通过。

这三项都是展示层或测试契约修正，没有修改评分、搜索排序、实验室数值计算或内容数据。

完整回归由最终提交的 GitHub CI 执行 107 套；本地在代码冻结后执行一次正式全量回归，最终结果见 `docs/maintenance/m3c2-learning-connections/full-regression.json` 与本报告第 8.2 节。

### 8.2 最终本地全量回归

在最终代码上执行 `python scripts/run_tests.py --report ... --json ...`，结果为 **107 PASS / 0 FAIL / 0 SKIP / 0 BLOCKED**，总耗时 1393.1 秒（测试阶段 1387.4 秒）。关键套件：`audit` 22.0 秒 PASS，`robot-kinematics` 13.4 秒 PASS，`learning-connections` 12.5 秒 PASS，`search-discovery` 22.7 秒 PASS（73/73），`search-best-match` 54.5 秒 PASS（47/47），`papers-deeplink` 45.7 秒 PASS（63/63），`sw-consistency` 85.3 秒 PASS（37/37），`sw-upgrade` 24.8 秒 PASS（25/25），`performance-accessibility` 51.9 秒 PASS（59/59）。

首次全量曾在修复前出现 105 PASS / 2 FAIL；该结果保存在 `full-regression-pre-fix.json` 供追踪。修复后已在同一代码状态上重跑并通过，因此交付证据采用 `full-regression.json`。

## 9. 性能记录

测量环境为当前 Windows 本地环境，Chrome 通道，本地 HTTP 服务。所有数值是单机样本，不代表线上 SLA。

| 指标 | 基线 `cc2908e` | 整改后 | 判断 |
| --- | ---: | ---: | --- |
| `build_content.py --check` 中位（3 次） | 0.43 s | 0.47 s | +0.04 s，属本地噪声范围 |
| 冻结搜索评测脚本（2 次） | 2.60 s | 2.55 s | 无回归 |
| `data/content-links.json` | 425,389 B | 430,349 B | +4,960 B（+1.17%） |
| `js/app.js` | 444,989 B | 465,793 B | +20,804 B（+4.67%） |
| `css/style.css` | 196,127 B | 201,323 B | +5,196 B（+2.65%） |
| `sw.js` | 23,987 B | 23,987 B | 仅 `CACHE_VERSION` 变更 |

学习关联区 ready 延迟（导航开始到 `data-learning-state=ready`，5 次）：

| 场景 | 首次访问 | 后续 4 次 | 热缓存中位 |
| --- | ---: | ---: | ---: |
| 文章 `P01` 学习资源区 | 448 ms | 40 / 21 / 7 / 7 ms | 21 ms |
| `robot-2r` 实验室学习导航 | 54 ms | 7 / 8 / 7 / 7 ms | 7 ms |
| `paper-74` 反向学习入口 | 143 ms | 8 / 6 / 8 / 10 ms | 8 ms |

关联区按需异步填充，不阻塞正文、论文卡片或实验室演示首屏。复用既有 `loadContentLinksIndex()` 与 `loadTechNav()`，没有新增重复索引请求；索引加载失败时按第 5 节降级。原始数据见 `perf-build-check.json` 与 `perf-learning-ready.json`。

搜索评测仍使用同一冻结评测集和同一真实 DOM 脚本；本轮未修改评分、别名、排序或索引构建，internal / UI / DOM 口径均与整改前逐条一致，结果见 `search-eval-after-m3c2.json`、`search-dom-after-m3c2.json` 与 `rank-invariance.json`。

## 10. 视觉证据

| 场景 | 文件 |
| --- | --- |
| 整改前文章页（正文/系列导航，无学习资源区） | `evidence/before-article-desktop-1280.png` |
| 整改前文章尾部（无学习资源区） | `evidence/before-article-bottom-1280.png` |
| 整改后文章学习资源区 1280 | `evidence/after-article-learning-1280.png` |
| 整改后文章尾部 1280 | `evidence/after-article-bottom-1280.png` |
| 整改后文章学习资源区 390 | `evidence/after-article-learning-390.png` |
| 整改后文章学习资源区深色主题 1280 | `evidence/after-article-learning-dark-1280.png` |
| 整改前论文展开（无反向区） | `evidence/before-paper-open-1280.png` |
| 整改后论文反向学习入口 1280 | `evidence/after-paper-reverse-1280.png` |
| 整改前手眼标定实验室（无学习导航） | `evidence/before-lab-hand-eye-1280.png` |
| 整改后二连杆实验室学习导航 | `evidence/after-lab-robot-2r-1280.png` |
| 整改后手眼标定实验室学习导航 | `evidence/after-lab-hand-eye-1280.png` |
| 整改前 / 后工业路线页 | `evidence/before-route-industrial-1280.png` / `evidence/after-route-industrial-1280.png` |

所有截图均在真实 Chromium 中生成；文章、实验室、论文与路线截图使用本地站点与真实 DOM，不经过静态拼图。

## 11. 范围与限制

- 未新增文章、论文或实验室；未修改知识图谱节点类型或拓扑。
- 未修改搜索评分、别名、排序、最佳匹配逻辑。
- 未执行 M3C-3、M4、Content-R7；未引入新框架、后端、向量搜索或大模型搜索。
- 实验室数值计算、教学示例、实验状态和既有路线进度均未改变。
- 模型 token / 积分消耗无法从当前执行环境取得，未虚构数值；本报告不把无法取得的计量写成 0。
- 不自动合并、不直接推 `main`、不修改 Pages 配置。

## 12. 交付状态

- PR：#63 `https://github.com/EricZhao666/blog/pull/63`，base `main`，分支 `feature/content-learning-connections`。
- 代码提交：`5424515676d50df2c4077a04d2a2a2aa294469a4`。
- push tests：run `49237689904`，success。
- PR tests：run `49237745994`，success。
- content-gate：run `49237746014`，success。
- 本报告在代码验收后做状态回填；本报告所在文档提交的最终三项 CI 由同一 PR 复核。
- 不自动合并，不直接推 `main`，不修改 Pages 配置；合并由人工完成。

## 13. M3C2-R 整改：目标权威性与降级语义

### 13.1 问题与反例

M3C-2 把索引节点当成目标存在的证据，于是三类脏数据会被渲染成看似确定的关联：

| 反例 | 复现方式 | 整改前 |
| --- | --- | --- |
| AGV/RGV 实验室两条失效文章链接 | 真实 Content-R5 历史 POSTS（78 篇，`225611b`）+ 当前索引 | 输出 3 条理论链接，其中 `agv-amr-factory-logistics`、`production-scheduling-resource-allocation` 在当前文章集中不存在 |
| `pub-astrom-pid-autotuning-1984` 虚假零引用 | 真实 R5 历史索引（未收录该论文）+ 当前论文数据 | 显示「站内引用 0 篇 · 暂无站内文章引用该论文」，而当前索引实际有 2 篇引用 |
| 历史索引缺 `labs` | PR #62 合并提交 `cc2908e` 的真实索引（无 `labs` 字段） | 实验室学习区 `hidden` + `data-learning-state="empty"`，把「无法确认」显示成「已确认无关联」 |
| 同 ID 正文关联已变化、旧索引仍被缓存 | 当前索引的人为 `bySource` 追加 2 篇正文没有的论文 | 4 条全部标注「正文显式引用」，其中 2 条已不再存在于当前正文 |

反例原始记录：`before-authority.json`（整改前）、`after-authority.json`（整改后），均由真实 Chromium 测得。

### 13.2 D1：学习关联目标权威性

- `learningPostAuthority()` 以当前 `POSTS`（含 `USER_POSTS`）为文章唯一权威；实验室理论文章、论文反向引用一律按当前稳定 ID 重新生成 `#/post/<id>`，索引里的 `href` 与节点存在性不再作为有效证据。
- `learningLabTheory()` 现在返回 `{ items, confirmed, dropped }`：目标不在当前文章集时丢弃并计数，`confirmed` 只在索引真的收录该实验室时为真。
- `paperCitationView()` 对 `byTarget` 的 `post:*` 去重并按当前 POSTS 过滤；文章的论文入口在 `PAPERS` 已加载时校验论文 ID 是否存在，未加载时不触发加载。
- 未改动 M2C-R2 的请求上限（`_versionProbeAttempts ≤ 3`、`_onlineRecheckCount ≤ 2`）、版本复核顺序与受控刷新机制，也未改写 WikiLink 解析。

整改后：AGV 实验室只保留 `#/post/robotics-embodied-ai-panorama` 一条，死链 0；旧 POSTS 场景下九个实验室均无死链。

### 13.3 D2：区分无关联与无法确认

判定规则收敛到同一处：

- 文章的论文/实验分组以当前正文链接为准；索引里多出的条目视为过期关联，不再标注「正文显式引用」；正文有、索引缺的条目仍会补上。
- 文章学习区、实验室学习区、论文反向区都按「索引存在 + 索引收录该目标 + 索引与当前文章集 `relation === 'same'`」三条同时成立才承认空态；任一不成立就输出明确降级提示。
- 论文反向区新增“尚未覆盖该论文，无法确认是否存在站内引用”；实验室新增“索引未收录该实验室”“索引与当前文章版本不一致”两类提示。
- 文章仍可从真实正文 `#/lab/...` 链接恢复实验室入口；索引缺失、旧索引缺 `labs`、重取失败、离线（索引已缓存）都有各自的确定性结果。

整改后：`pub-astrom` 场景显示「无法确认」；`cc2908e` 索引下实验室显示 `degraded` 且演示不受影响；同 ID 正文变化场景只保留 2 条与正文一致的论文。

### 13.4 测试与验收

`learning-connections` 由 55 项扩到 **73 项**，新增 F 组全部为真实 Chromium 反例：

- F1 旧 POSTS + 新索引：AGV 单条结果、九实验室无死链、不出现伪空态、不安排刷新、索引请求 ≤ 4 次；
- F2 新论文 + 旧索引：无法确认（非 0 篇）、卡片与 PDF 外链保持、同索引下零引用也标为无法确认；F2.4 与有效索引下的真实零引用对照；
- F3 `cc2908e` 真实历史索引缺 `labs`：实验室降级且演示在；同版本文章仍从正文恢复实验室入口；
- F4 同 ID 正文关联变化：过期条目不再冒充正文显式引用，正文一致的 2 条全部保留；
- F5 索引重取失败（连接中断）：显式降级、演示仍在、无未捕获异常；
- F6 离线且索引已缓存：学习导航保持可用；
- F7 目标从当前文章集删除后，过滤层立即不再输出该目标。

D5.2 的错误断言已修正：旧索引缺 `labs` 时状态必须是 `degraded`（可见 + 明确文案），而不是 `empty`。D3 的 XSS 用例改为先登记一条当前文章，再注入恶意标题，转义强度不变并追加同键去重断言；D4.1 按新语义要求 `degraded` + 可见降级文案，正文入口仍必须存在。

定向回归 12 套全部通过：`learning-connections` 73/73、`content-links` 38/38、`wikilink-version-consistency` 17/17、`tech-navigation` 75/75、`papers-deeplink` 63/63、`sw-consistency` 37/37、`sw-upgrade` 25/25、`search-best-match` 47/47、`search-discovery` 73/73、`search-interaction` 56/56、`search-ux` 30/30、`related-content` 1/1，合计 380.5 秒。

冻结评测 58 条逐条 rank 变化为 0：Internal 89.3% / 98.2% / 100.0%，UI 66.1% / 85.7% / 92.9%，真实 DOM 89.3% / 92.9% / 98.2%；无结果查询 2/2 通过，重复计数 0。对比数据见 `rank-invariance.json`。

`CACHE_VERSION` 由 `2026-12-14-2` 递增为 **`2026-12-14-3`**，预缓存清单不变。本轮不新增测试套件（仍 107 套），不修改评分、别名、实验室算法与个人知识记录；本地不重复执行全量，由最终 SHA 的 CI 执行完整回归。

### 13.5 交付状态

- 分支 `feature/content-learning-connections`，PR **#63**（OPEN，base `main`），未新建 PR。
- M3C2-R 提交 `dbfcc78d874fe075c615907a9f3fc7e13d60642d`：17 个文件，+10908 / −93，含代码、两个 spec、报告、矩阵与证据目录。
- push tests：run `49248288444`，success（19m 11s）。
- PR tests：run `49248295941`，success（19m 30s）。
- content-gate：run `49248296244`，success（18s），107 套全量回归在 CI 中通过。
- 本节的 CI 记录针对上面这个代码提交；随后仅做状态回填（报告与矩阵），该文档提交的三项 CI 由同一 PR 复核。
- 不自动合并、不直接推 `main`、不修改 Pages 配置；合并由人工完成。模型 token / 积分消耗仍无法从当前执行环境取得，未虚构。

## 14. M3C2-R2 最终收尾：部分关联、结构检查与正文一致性

基线：`01d60fa460ae32068445763fe11a1c73a29b2e17`（同一分支、同一 PR）。独立复审与函数级复核确认了两处旧缺陷，并追加一处正文一致性缺陷，本轮一并修复。

### 14.1 D3：部分关联不再是「完整」

`learningLabView()` 原先只在「过滤后为空」时才降级。R5 真实 POSTS + 当前索引下 AGV 实验室仍有 1 条有效文章，于是整块被标成 `ready`，被过滤的 2 条关系被静默丢弃。

现在：索引与当前文章集版本不一致，或存在被过滤目标（`dropped > 0`）时，始终保留有效链接、保持区域可见，并标记 `degraded`，文案明确说明「部分相关理论文章可能未列出」以及「另有 N 条理论关联指向当前不存在的文章，已过滤」。目标权威性过滤本身未改动。

真实 fixtures 验证（`before-partial.json` → `after-partial.json`）：AGV 从 `ready / 1 条` 变为 `degraded / 1 条`，文案给出被过滤的 2 条；版本一致但索引里混入未知文章 ID 时同样降级（`agvDroppedOnly`，3 条有效链接全部保留）。

### 14.2 D4：反向索引结构检查

`paperCitationView()` 原先只看 `byTarget[targetKey]`，`byTarget` 整体缺失时读到空列表，又因为「论文在索引中 + 版本一致」而判定为真实零引用。

现在确认零引用需要四个条件同时成立：`byTarget` 结构有效、论文在索引节点中存在、索引与当前文章集一致、没有任何目标被过滤。缺失 `byTarget`、`byTarget` 不是对象、键存在但不是数组，一律返回「无法确认」。

正反例：`paperNoByTarget` 由 `ready / 「站内引用 0 篇」` 变为 `degraded / 无法确认`；`paperBadByTarget`（`'oops'`）由异常兜底文案变为同一条无法确认；有效索引下 `paper-13` 仍显示真实零记录；引用完整的 `paper-74` 仍是 `ready / 5 条`。

### 14.3 D5：论文反向引用与当前正文一致

`contentLinksRelation()` 只比较文章 ID 集合，正文在同 ID 下增删引用时它仍是 `same`，于是论文页继续把旧索引关系标成「正文显式引用」，正文新增的引用在论文页看不到。

实现：

- 新增会话级正文记录 `_bodyRefRecords`：文章正文真正渲染后，按稳定文章 ID 记录该正文里的论文链接与实验室链接，覆盖式更新；只存内存，不写 localStorage / IndexedDB，不新增持久化个人记录。
- 论文反向引用核对记录：正文已确认删除的引用移除（不生成死链），正文已确认新增的引用补入，两侧都按稳定 ID 去重。
- 来源分级：正文核对过的条目标注「正文显式引用」，只来自索引的条目标注「索引记录」，并在区域底部说明「索引记录」的含义。
- 零关联措辞改为「索引记录 0 篇 · 当前索引中没有站内文章引用该论文」，不再承诺当前正文没有引用；索引不可用仍是「无法确认」。
- 不逐篇请求正文：只有当前会话真正渲染过的文章才有记录，未访问的文章保持索引来源。

### 14.4 前后对照（真实 Chromium，同一批场景）

| 场景 | 整改前 | 整改后 |
| --- | --- | --- |
| R5 POSTS + 当前索引的 AGV 实验室 | ready / 1 条 / 静默丢弃 2 条 | degraded / 1 条 / 明示 2 条已过滤 |
| 版本一致但索引混入未知文章 | ready / 3 条 / 无提示 | degraded / 3 条 / 明示 1 条已过滤 |
| `byTarget` 整体缺失 | ready / 「站内引用 0 篇」 | degraded / 无法确认 |
| `byTarget` 键为字符串 | 加载兜底降级（文案不对应结构问题） | degraded / 无法确认 |
| 引用列表含 1 条失效目标 | ready / 5 条 / 全部「正文显式引用」 | degraded / 5 条 / 全部「索引记录」+ 过滤说明 |
| 未核对正文的 5 条引用 | ready / 全部「正文显式引用」 | ready / 全部「索引记录」+ 来源说明 |
| 正文删除引用（同 ID） | ready / 1 条 / 「正文显式引用」 | degraded / 0 条 / 「已按正文移除」 |
| 正文新增引用（同 ID） | ready / 0 条 / 「站内引用 0 篇」 | degraded / 1 条 / 「正文显式引用」 |

### 14.5 测试与交付

- `learning-connections` 73 → **88 项**：G 组 7 项覆盖 D3 部分降级与 D4 结构检查，H 组 8 项覆盖 D5（正文删除、正文新增、索引来源标注、重新加载覆盖、零记录与不可用区分）。
- 定向回归 7 套全通过（287.2s）：`learning-connections` 88、`content-links` 38、`wikilink-version-consistency` 17、`papers-deeplink` 63、`sw-consistency` 37、`sw-upgrade` 25、`search-discovery` 73。
- `CACHE_VERSION` 递增为 `2026-12-15-1`；套件数仍 107，不新增测试套件；搜索评分、正文、图谱拓扑、实验室算法与个人知识记录均未改动。
- 本地不重复执行全量回归，由最终 SHA 的 CI 完成 107 套验收。

### 14.6 交付状态

- 分支 `feature/content-learning-connections`，PR **#63**（OPEN，base `main`），未新建 PR、未合并。
- M3C2-R2 提交 `9c811a11d61074e14e8b42ec8ed352b76b7c53c0`：代码（`js/app.js`、`css/style.css`、`sw.js`）、两个 spec、报告、矩阵与证据。
- push tests：run `49433112081`，success（107 套 `PASS 107 / FAIL 0 / SKIP 0 / BLOCKED 0`）。
- PR tests：run `49433119736`，success。
- content-gate：run `49433119725`，success。
- 本条状态回填仅修改报告与矩阵，其三项 CI 由同一 PR 复核；三项全绿后交付 `M3C2_MERGE_READY`，等待人工合并。
