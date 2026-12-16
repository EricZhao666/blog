# M3C-3 个人学习进度与继续学习闭环报告

- 阶段：M3C-3
- 仓库：`EricZhao666/blog`
- 本地项目：`D:/workfunny/blog`
- 基线：PR #63 合并后的 `main`，`88c88d0b3068a8ff2d00666698220995e396295e`；M3C3-R 整改基线为 `0e845c7ce106813c6c48eb64c5833bf3dca263e1`
- 分支：`feature/personal-learning-progress`
- PR：#64（base `main`，OPEN，等待独立审查与人工合并）
- 代码提交：`20cc26ef4a6f61c45c69a830c0a049167384ee35`；M3C3-R 整改见第 13 节
- 交付状态：`M3C3_MERGE_READY`（M3C3-R 整改完成，三项 CI 以最终 SHA 为准；等待人工合并，详见第 13 节）

## 1. 执行摘要

本轮在现有技术导航、Knowledge Center 与 M3C-2 学习资源关联的基础上，把「发现学习路线 → 阅读文章 → 继续学习 → 完成阶段 → 推进路线」接成只读闭环：

- 只新增一个纯计算层 `js/learning-progress.js`，复用 `TechNavigation.buildModel()`、`route.uniqueIds`、`stages[].articles`、`Knowledge.snapshot()` 与既有 `data-km-resume` / `kmMaybeResume()`；未建立第二套个人学习数据库。
- 路线卡片与路线详情新增「开始学习 / 继续学习」入口、下一学习目标提示与阶段进度；路线详情阶段增加已读/在读/总数、未开始/学习中/已完成语义和当前阶段标记。
- 知识中心新增紧凑「学习路线进度」区域：展示三条既有路线，已开始/已完成路线优先，提供进入路线、继续下一篇与完成后回顾；全部未开始时提供技术导航入口；不重复堆叠继续阅读、收藏及待读列表。
- 文章页既有 M3C-2 学习路线上下文增加对应阶段/路线进度，保留返回路线入口；同一文章属于多条路线时逐条展示真实归属，不擅自选择唯一路线。
- 进度只读 `Knowledge.snapshot()`，`complete === true` 才确认统计；不完整/不可用/本地存储降级时给出明确提示，不把缺少记录当作未读，不清理个人记录。
- 复用既有 `Knowledge.subscribe()` 与 `kmScheduleDataRefresh()` 刷新调度；单轮刷新只读一份快照，使用请求代次 + 路由 token + 节点连接状态防止异步结果乱序和快速路由串页。
- `IndexedDB DB_VERSION=1`、`SCHEMA_VERSION=2`、object store、导入导出格式、人工状态优先级、节流与历史裁剪契约全部保持不变；`js/knowledge.js` 未修改。
- 新增正式专项 `learning-progress`（84 项，纯函数 + 真实 Chromium），正式套件由 107 增至 108；`CACHE_VERSION` 由 `2026-12-15-1` 递增为 `2026-12-15-2`。

## 2. 基线核验

| 项目 | 基线值 | 本轮结果 |
| --- | ---: | ---: |
| 文章 | 90 | 90 |
| 论文 | 212 | 212 |
| 图谱节点 | 447 | 447 |
| 显式边 | 827 | 827 |
| 系列边 | 380 | 380 |
| 实验室 | 9 | 9 |
| 学习路线 | 3 | 3 |
| 正式回归套件 | 107 | 108 |
| 静态文章页 / 搜索排名口径 | 保持 | 保持 |

未新增文章、论文、实验室、图谱节点或学习路线；未执行 M4A、M4B、Content-R7。

## 3. 进度计算规则

### 3.1 数据来源与口径

| 项目 | 来源 / 规则 |
| --- | --- |
| 路线模型 | `TechNavigation.buildModel(getAllPosts(), index)`；路线顺序、`uniqueIds`、`stages[].articles` 全部来自现有编排；缺失目标由模型解析后自动过滤 |
| 路线分母 | `route.uniqueIds` 中当前有效核心文章稳定 ID 去重集合 |
| 阶段分母 | 该阶段 `stages[].articles` 中当前有效核心文章稳定 ID 去重集合；阶段 `cases`、路线导览、路线终点案例按现有模型职责处理，不重复计入阶段分母 |
| 阅读记录 | 仅使用 `Knowledge.snapshot()` 返回的 `type === 'post'` 记录；`readState === 'done'` 计为已读完成，`readState === 'reading'` 计为阅读中并读取 `progress`（0–1，展示为百分比）；无记录或 `readState === 'none'` 显示未开始 |
| 禁止推断 | 浏览次数（`lastSeenAt`）、收藏（`fav`）、待读（`later`）不参与完成率或阅读中推断；论文打开、实验室访问不计入核心文章完成率 |
| 状态语义 | 阶段/路线：无可确认统计时专用状态；有核心文章且全读为 `已完成`，否则有 done/reading 为 `学习中`，全部无记录为 `未开始`；空阶段/空路线显示 `暂不可用`，绝不自动标记已完成 |
| 多路线复用 | 同一篇文章只读同一 `post:<id>` 记录；跨路线/跨阶段共享同一阅读状态 |

### 3.2 阶段进度与当前阶段

- 每条路线 `/tech/route/<slug>` 的每个阶段新增 `data-tn-stage-progress="<route>:<stageIndex>"`，明确文本形如 `阶段进度：已读 0 / 2 · 在读 1（40%） · 学习中 · 当前阶段`。
- 当前阶段由「下一篇学习目标」落在哪个阶段决定；下一目标为不属于任何阶段的路线导览/案例时不伪造当前阶段，只在学习入口提示下一学习目标。
- 阶段/路线进度块同时设置 `data-tn-progress-state` / `data-tn-stage-state` 与文本状态，不只依赖颜色。

## 4. 继续学习推荐规则

1. 按路线导览（`route.intro`）→ 阶段核心文章（按阶段顺序遍历 `stages[].articles`）→ 路线终点案例（`route.cases`）的既有编排顺序建立学习序列。
2. 全序列按稳定文章 ID 去重并保留首次出现；导览与阶段重叠、阶段与案例重叠、重复文章均不会重复进入序列。
3. 跳过 `readState === 'done'` 的文章及模型中不存在的目标；选择最早尚未完成的核心学习内容。
4. 存在可恢复阅读位置时（`readState === 'reading'` 且 `0.05 <= progress < 0.95`），入口带 `data-km-resume="post:<id>"` 与 `data-km-progress`，点击复用既有 `data-km-resume` 全局处理器与 `kmMaybeResume()` 恢复滚动位置；同时校验当前记录仍为 `reading` 且进度在有效区间，已完成、已标未读或进度越界时不恢复。
5. 不存在有效续读位置时，入口为普通 `#/post/<id>` 链接，正常进入文章，不写入伪造进度；真正进入文章时的浏览记录沿用既有 `kmMount()` / `Knowledge.recordView()` 机制。
6. 全部核心文章已读时生成零个虚假下一篇，入口区域显示「路线核心阅读已完成」并提供「回顾路线」链接（路线详情页同时保留现有后续延伸区），并明确提示「完成核心文章阅读不代表已掌握技术、完成实验或具备实际工程能力」。
7. 路由快速切换时 `kmMaybeResume()` 继续绑定 `_routeToken` 与目标文章键；新进度刷新使用 `_lpRefreshGen` 与 `_routeToken` 双重校验，旧异步结果不会恢复或写入已离开页面。

## 5. 个人知识中心联动

- `renderKnowledgeShell()` 在知识中心顶部增加紧凑 `#kmRouteProgress` 区域（不改四个既有管理 tab 与统计视图结构），展示三条既有路线：
  - 已开始（有 `done` 或 `reading` 记录 / 学习中 / 已完成）的路线排在前面，其余保持既有路线顺序；
  - 每条显示路线代码与标题链接、状态文本、进度文本 `已读 X / Y · 在读 Z（进度%） · 状态`、进度条与下一步入口；
  - 未完成路线提供「开始学习：… / 继续学习：…」链接；有效续读位置复用 `data-km-resume`；完成路线显示「路线核心阅读已完成」与「回顾路线」；
  - 全部未开始（无任何 started 路线）时额外显示 `data-km-route-all-idle` 的技术导航入口 `#/tech?tab=routes`；
  - 不重复堆叠已有继续阅读、收藏或待读列表，不新增路线收藏/学习计划/用户账户/云同步。
- 文章页既有 M3C-2「学习路线」分组中，每个路线归属条目追加只读进度 span（阶段归属显示阶段进度，导览/案例归属显示路线进度）；同一文章属于多条路线时分别列出每一条真实归属并各自展示进度，不替用户选择唯一路线。
- 论文与实验室继续复用 M3C-2 既有关联入口；本轮不新增 `lab` 持久化类型、实验完成记录或论文个人状态扩展。

## 6. 数据完整性、同步与持久化边界

### 6.1 快照完整性与降级语义

| 场景 | 判定 | 技术导航 / 知识中心 / 文章路线上下文表现 |
| --- | --- | --- |
| 正常 | `Knowledge.snapshot()` 返回 `complete === true` | 确认统计与下一步，显示已读/在读/未开始/学习中/已完成 |
| 读取不完整 | `complete === false`（缓存回退、本地存储内存降级或缺少 `complete`） | 显示「本地阅读进度数据不完整，暂无法确认完成情况」等明确提示；不把缺少记录当作未开始/未读；不生成确认的下一步或续读入口；仍保留路线/文章导航链接 |
| 数据库读取失败 | `Knowledge.snapshot()` reject/返回 `null` | 显示「本地阅读进度暂不可用」；不生成无效学习入口；不自动清除或重建个人记录；恢复后重新读取即可恢复 |
| Knowledge 不可用 | `window.Knowledge` 不存在或脚本加载失败 | 路线/系列页面与文章链接正常工作；进度槽显示暂不可用；不抛未捕获异常 |
| 离线 | SW 预热后离线重载 | 从本地 IndexedDB 快照只读计算并展示进度；不出现无效入口 |

- 只读边界：查看路线、阶段、知识中心或学习统计只调用 `Knowledge.snapshot()` / 既有只读列表接口，不调用 `recordView`、`setReadState`、`flushProgress`，不写数据库；验证快照 token 与 rows 前后逐字节一致。
- 持久化边界：`js/knowledge.js` 未修改，`DB_VERSION=1`、`SCHEMA_VERSION=2`、object store、导入导出格式、人工状态优先级、5s 进度节流、历史裁剪与写入闸门均保持原契约。

### 6.2 进度同步与异步保护

- 不新增订阅：沿用 `kmBoot()` 中唯一的 `Knowledge.subscribe(function(){ kmScheduleDataRefresh(); })`；在 `kmScheduleDataRefresh()` 去抖回调中调用 `lpRefreshSurfaces()`。
- 覆盖同步来源：文章阅读状态变化、人工标记已读/未读、记录删除、导入/清理、其他标签页 BroadcastChannel/storage 通知、离开页面后重新进入。
- 单轮单快照：`lpRefreshSurfaces()` 每一轮只调用一次 `Knowledge.snapshot()`，再把同一份结果用于当前页面的技术导航、知识中心路线区或文章路线上下文，避免按阶段分别读库。
- 顺序保护：全局 `_lpRefreshGen` 递增代次与 `_routeToken` 双重校验，快照/模型异步返回时若已过期则丢弃；更新前再检查目标节点 `isConnected`，不向已离开页面写入。
- 不产生循环刷新：刷新只读快照并就地更新既有槽位文本/属性，不插入重复节点、不新增订阅、空闲时不轮询。

## 7. 加载、缓存与兼容

- `js/learning-progress.js` 按需加载，仅包含纯计算函数；纳入 SW `OPTIONAL_ASSETS` 随 `warmOptionalAssets()` 预热，保证离线可用；`REQUIRED_ASSETS` 与 `FIRST_SCREEN_ASSETS`（7 项）不变。
- 展示进度时只加载 `js/tech-navigation.js` 与 `js/learning-progress.js`（以及技术导航既有的 `data/content-links.json`）；不预加载 `js/papers.js`、文章正文 `data/posts/*` 或任何实验室脚本（已由 D4.1 实测网络请求验证）。
- `CACHE_VERSION` 按契约由 `2026-12-15-1` 递增为 `2026-12-15-2`；保留原有 URL、hash 解析、搜索评分/别名/排序、静态文章页、WikiLink 与 SW 版本管理契约。
- 旧专项中唯一硬编码旧版本的断言（`search-discovery` B29、`learning-connections` D7.1）只更新期望版本，断言强度未降低；其余既有专项断言未修改。

## 8. 冻结搜索评测

冻结评测集保持 `M3B-SEARCH-EVAL-1`（58 条查询），M3C-3 未修改搜索评分、别名、排序、最佳匹配或索引构建。

| 口径 | 查询数 | 整改前 Top-1 / Top-3 / Top-5 | 整改后 Top-1 / Top-3 / Top-5 | 逐条排名变化 |
| --- | ---: | --- | --- | ---: |
| Internal | 56 | 89.3% / 98.2% / 100.0% | 89.3% / 98.2% / 100.0% | 0 |
| 原 UI 顺序 | 56 | 66.1% / 85.7% / 92.9% | 66.1% / 85.7% / 92.9% | 0 |
| 真实 DOM（默认已渲染） | 56 | 89.3% / 92.9% / 98.2% | 89.3% / 92.9% / 98.2% | 0 |
| 真实 DOM（视口首屏） | 56 | 89.3% / 92.9% / 98.2% | 89.3% / 92.9% / 98.2% | 0 |
| 真实 DOM（全部展开） | 56 | 89.3% / 92.9% / 98.2% | 89.3% / 92.9% / 98.2% | 0 |
| 无结果查询 | 2 | 2/2 通过 | 2/2 通过 | 0 |

证据：`evidence/search-eval-before.json`、`evidence/search-eval-after.json`、`evidence/search-dom-before.json`、`evidence/search-dom-after.json`、`evidence/rank-invariance.json`。真实 DOM 重复计数三种口径均为 0；视口首屏未出现仍仅 `q39`，与基线一致。

## 9. 测试与验收

### 9.1 新增专项 `learning-progress`

注册到 `scripts/run_tests.py`（`browser`、`knowledge` 分组），正式套件由 107 增至 **108**。专项共 **84 项**断言：

- A 组 19 项（纯函数）：序列/去重、空/部分/全部记录、fav/later/访问不冒充已读、跨路线共享、缺失目标/空阶段/空路线、人工 done/none、续读边界、快照完整性、确定性；
- B 组 27 项（真实 Chromium）：路线卡片/详情开始学习、正常进入不伪造进度、阶段进度/当前阶段/下一目标、键盘可达、跳过已完成、有效续读恢复、无效/过期/已完成续读、快速路由切换、路线完成态与回顾；
- C 组 21 项（真实 Chromium）：只读一致性、跨路线/多归属同步、人工标记已读/未读、删除、导入、跨标签页、离开后重进、异步乱序、快速路由不串页、不完整快照、数据库失败、存储降级、Knowledge 不可用；
- D 组 17 项（真实 Chromium）：文本语义与有效入口、390px/深色无溢出、知识中心全部未开始入口/已开始优先/完成态/继续下一篇、按需加载不预取论文正文与实验室、无重复节点/无轮询/单轮单快照、SW 版本与选项预热、离线重载。

### 9.2 定向回归

| 套件分组 | 套件数 | 结果 | 耗时 | 证据 |
| --- | ---: | --- | ---: | --- |
| 核心定向：learning-progress / learning-connections / knowledge-center / tech-navigation | 4 | PASS 4 / FAIL 0 | 92.4 s | `targeted-core.json` |
| knowledge 分组（个人知识库/统计/导入/首页/图谱） | 15 | PASS 15 / FAIL 0 | 183.0 s | `targeted-knowledge.json` |
| search 分组（含冻结排行相关套件） | 10 | PASS 10 / FAIL 0 | 176.1 s | `targeted-search.json` |
| SW / 巡检 / 性能无障碍 / 读取工具 / UI | 9 | PASS 9 / FAIL 0 | 264.7 s | `targeted-sw-perf.json` |

其中关键既有套件结果：`learning-connections` 88/88、`knowledge-center` 通过、`tech-navigation` 75/75、`performance-accessibility` 59/59、`sw-consistency` 37/37、`sw-upgrade` 25/25、`audit` 通过。

### 9.3 最终本地全量回归

在代码冻结后执行一次正式本地全量回归：

```bash
PW_CHANNEL=chromium python scripts/run_tests.py \
  --report docs/maintenance/m3c3-learning-progress/evidence/full-regression.md \
  --json docs/maintenance/m3c3-learning-progress/evidence/full-regression.json
```

结果：**PASS 108 / FAIL 0 / SKIP 0 / BLOCKED 0**，总耗时 **1454.3 s**（测试阶段 wall 1449.7 s；语法检查 4.4 s；环境 0.1 s；分类耗时 browser 1036.2 s / jsdom 226.4 s / python 186.8 s）。关键套件：`learning-progress` 23.6 s PASS、`learning-connections` 29.4 s PASS、`tech-navigation` 7.8 s PASS、`knowledge-center` 28.2 s PASS、`search-discovery` 21.3 s PASS、`search-best-match` 52.9 s PASS、`sw-consistency` 84.7 s PASS、`sw-upgrade` 21.7 s PASS、`performance-accessibility` 51.5 s PASS、`audit` 23.1 s PASS。

## 10. 性能记录与视觉证据

### 10.1 性能

| 指标 | 整改前基线 | 整改后 | 说明 |
| --- | ---: | ---: | --- |
| `build_content.py --check` 中位（3 次） | 0.451 s | 0.449 s | 本地噪声范围 |
| `js/app.js` | 475,827 B | 497,330 B | +21,503 B（+4.52%） |
| `js/tech-navigation.js` | 62,562 B | 63,453 B | +891 B（+1.42%） |
| `js/learning-progress.js` | 0 | 10,853 B | 新增纯计算模块 |
| `css/style.css` | 201,516 B | 208,018 B | +6,502 B（+3.23%） |
| `sw.js` | 23,987 B | 24,189 B | 版本与可选预热清单 |

Chrome/Chromium 156 本地单机样本（`evidence/perf-progress-ready.json`）：

- 路线详情从导航开始到路线/全部阶段进度 `ready`：首次 96.0 ms，后续 4 次 18.1 / 17.2 / 16.0 / 16.3 ms（中位 16.8 ms）；
- 知识中心从导航开始到路线进度区 `ready`：首次 33.7 ms，后续 4 次 21.6 / 15.3 / 16.0 / 15.5 ms（中位 15.8 ms）；
- 进度区异步填充，不阻塞路线/文章/知识中心首屏；D4.1 验证不触发论文、正文或实验室脚本加载。

### 10.2 视觉证据（真实 Chromium）

| 场景 | 文件 |
| --- | --- |
| 整改前技术导航学习路线卡片 | `evidence/before-tech-routes-1280.png` |
| 整改后技术导航学习路线卡片（开始/继续学习 + 状态语义） | `evidence/after-tech-routes-1280.png` |
| 整改前路线详情（无继续学习/阶段进度） | `evidence/before-route-detail-1280.png` |
| 整改后路线详情（继续学习 + 当前阶段） | `evidence/after-route-detail-1280.png` |
| 整改前路线详情阶段区域 | `evidence/before-route-stage-1280.png` |
| 整改后路线详情阶段进度 | `evidence/after-route-stage-1280.png` |
| 整改前知识中心（无路线进度区） | `evidence/before-knowledge-center-1280.png` |
| 整改后知识中心学习路线进度区 | `evidence/after-knowledge-center-1280.png` |
| 整改前文章页学习路线上下文 | `evidence/before-article-route-1280.png` |
| 整改后文章页学习路线上下文（含阶段进度） | `evidence/after-article-route-1280.png` |
| 整改后 390px 深色路线页 | `evidence/after-tech-routes-390-dark.png` |
| 整改后 390px 深色知识中心 | `evidence/after-knowledge-center-390-dark.png` |

前后 DOM 观测：`before-ui-observations.json` / `after-ui-observations.json`（整改前无 continue 槽位/阶段进度/知识中心路线区；整改后分别为 3 个路线卡片入口、4 个阶段进度、知识中心 3 条路线）。

## 11. 范围与限制

- 未新增文章、论文、实验室、图谱节点或学习路线；未执行 M4A、M4B、Content-R7。
- 未重构整个 Knowledge Center；未增加云同步、账户、排行榜、学习积分或新的持久化体系。
- 未修改搜索评分、别名、排序、最佳匹配、静态文章页、WikiLink 或实验室数值计算。
- 进度只反映核心文章阅读状态，不代表技术掌握、实验完成或实际工程能力；界面文案已明确提示。
- 不自动合并、不直接推 `main`、不修改 Pages 配置。
- 模型 token / 积分消耗无法从当前执行环境取得，未虚构数值。

## 12. 交付状态

- PR：#64 `https://github.com/EricZhao666/blog/pull/64`，base `main`，分支 `feature/personal-learning-progress`。
- 代码提交：`20cc26ef4a6f61c45c69a830c0a049167384ee35`。
- 本地全量回归：`PASS 108 / FAIL 0 / SKIP 0 / BLOCKED 0`，1454.3 s。
- push tests：run `49500174788`，completed / success。
- PR tests：run `49500184060`，completed / success。
- content-gate：run `49500184036`，completed / success。
- 本报告在代码验收后做状态回填；本报告所在文档提交的最终三项 CI 由同一 PR 复核。
- 本地全量回归结果：`docs/maintenance/m3c3-learning-progress/evidence/full-regression.json` / `full-regression.md`（PASS 108 / FAIL 0 / SKIP 0 / BLOCKED 0，1454.3 s）。
- 不自动合并，不直接推 `main`，不修改 Pages 配置；合并由人工完成。交付状态：`M3C3_PR_READY`，等待独立审查与人工合并。

## 13. M3C3-R 续读状态有效性与异步生命周期整改

- 基线：`0e845c7ce106813c6c48eb64c5833bf3dca263e1`；沿用 PR #64 与分支 `feature/personal-learning-progress`，不新建 PR、不自动合并、不直接推 `main`。
- 缺陷复现（真实 Chromium 调用实际 `kmMaybeResume()`，挂起 `requestAnimationFrame` 延迟 `scheduleAfterPaint` 正文工具挂载，证据 `docs/maintenance/m3c3r-learning-progress-resume/before-resume-state.json`）：
  - 当前阅读记录不存在：过期 sessionStorage 进度 0.4 仍触发滚动（最终 scrollY=1254）并显示「已恢复到上次阅读位置」。
  - 等待正文挂载期间：删除记录（scrollY=1070）、标记未读（1254）、标记已完成（1254）均仍按旧位置滚动并显示成功提示。
  - 等待期间进度由 0.4 有效更新为 0.8：仍使用此前捕获的 0.4 滚动（`scrollTo` 目标 1828.48，而非 0.8 对应位置）。
  - 旧 DOM `data-km-progress="0.4"` + 当前已删除记录：点击仍写入过期 sessionStorage 并按 0.4 恢复滚动（scrollY=1324 + 提示）。

### 13.1 修复

- `js/app.js` 新增 `kmResumeProgress()` 统一判定：仅 `type === 'post'`、Knowledge 可用、当前记录存在、`readState === 'reading'` 且 `0.05 <= progress < 0.95` 才返回有效进度；记录不存在、状态不可用、非 `reading` 或进度越界一律取消续读。
- `kmMaybeResume()` 仅以当前有效阅读记录作为进度来源，不再信任 pending/sessionStorage 中携带的旧进度；轮询期间每次按当前记录重新确认，并在正文挂载完成、真正执行滚动之前再次校验 route token、当前文章 ID（`_kmActiveKey` 与 hash）、`_readingState.body` 是否为当前 `.article-detail-body`、阅读状态与最新有效进度；等待期间进度有效更新时使用最新值；取消时不滚动、不出现成功提示。
- `kmHandleRowAction()` 的 `data-km-resume` 分支移除旧 `data-km-progress` 属性兜底，只按当前有效 `reading` 记录写入续读意图；当前状态无效时清理过期续读键并正常导航。
- 不修改 `js/knowledge.js`、DB/Schema、object store 或导入导出格式，不新增持久化存储；正常进入文章仍通过既有 `Knowledge.recordView()` 保留浏览历史；既有知识中心与学习路线行为保持。
- `CACHE_VERSION` 由 `2026-12-15-2` 递增为 `2026-12-15-3`；相关硬编码契约断言（`learning-progress` D4.3、`learning-connections` D7.1、`search-discovery` B29）仅同步期望版本，断言强度未降低。

### 13.2 回归测试

- 在既有 `learning-progress` 专项新增 E 组 12 项真实 Chromium 回归，异步场景通过可控挂载时序触发（挂起 `requestAnimationFrame` 延迟正文工具挂载，等待 `.article-detail-body` 与挂起队列标记后再修改记录/释放），不依赖随机等待：
  - E1.1–E1.2：有效阅读状态正常恢复，位置取当前有效记录进度（0.45）而非过期 sessionStorage 进度（0.2）；
  - E2.1–E2.2：当前阅读记录不存在时不恢复、不提示，正常进入文章并保留浏览历史记录；
  - E3.1–E3.3：等待正文挂载期间删除记录 / 标记未读 / 标记已完成，均不恢复位置且不提示；
  - E3.4–E3.5：等待正文挂载期间进度有效更新为 0.8，滚动前使用最新有效进度（目标 3235.42）并正常提示；
  - E3.6：等待正文挂载期间快速切换路由，不产生错误滚动与成功提示；
  - E4.1–E4.2：旧 DOM 属性与过期进度不覆盖已删除记录状态（无续读写入、无恢复、无提示），正常进入文章并保留历史记录。
- 原 84 项断言全部保留（逐条标签核对 84/84 一致）；专项由 84 项增至 **96 项**：`96/96 PASS`，输出证据 `docs/maintenance/m3c3r-learning-progress-resume/learning-progress-output.txt`。
- 整改后对照（`after-resume-state.json`）：记录不存在、等待期间删除/未读/完成均 `scrollY=0`、无成功提示；等待期间进度更新为 0.8 时 `scrollTo` 目标 3235.42 且正常提示；旧 DOM 入口 `resumeWrites=[]`、`scrollY=0`。

### 13.3 定向验证与范围

| 套件分组 | 套件数 | 结果 | 耗时 | 证据 |
| --- | ---: | --- | ---: | --- |
| 核心定向：learning-progress / learning-connections / knowledge-center / tech-navigation | 4 | PASS 4 / FAIL 0（learning-progress 96/96、tech-navigation 75/75） | 100.3 s | `targeted-core.md/json` |
| SW 分组：test7 / browser(37/37) / sw-consistency(37/37) / sw-upgrade(25/25) | 4 | PASS 4 / FAIL 0 | 158.1 s | `targeted-sw.md/json` |
| search-discovery（SW 版本断言同步） | 1 | PASS 1 / FAIL 0（73/73） | 28.7 s | `targeted-search-discovery.md/json` |

- 正式回归注册保持 **108 套**，不新增套件、不执行 M4、不新增文章/论文或其他功能；本地不重复执行全量回归，由最终 SHA 的 CI 完成 108 套正式全量验收。
- 证据目录：`docs/maintenance/m3c3r-learning-progress-resume/`（含整改前后探针结果、learning-progress 输出与三组定向报告）。

### 13.4 交付状态

- 分支：`feature/personal-learning-progress`，PR #64（OPEN，base `main`），未新建 PR、未自动合并、未直接推 `main`。
- 最终状态：`M3C3_MERGE_READY`，等待人工合并；最终 SHA 的 push tests / PR tests / content-gate 由同一 PR 复核。
