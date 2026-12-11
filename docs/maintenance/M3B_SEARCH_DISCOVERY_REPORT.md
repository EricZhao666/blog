# M3B：跨类型搜索与内容发现优化报告

> 日期：2026-12-10（M3B） / 2026-12-11（M3B-R、M3B-R2 整改）
> 基线：PR #60 合并后的 `origin/main`（`8949888`）；M3B-R 基线为 PR #61 首版 `87739d9`；M3B-R2 基线为 M3B-R 最终 `c448486`
> 分支：`feature/search-content-discovery`
> 范围：在既有四类搜索（文章 / 课程 / 论文 / 学习资料）之上补技术术语归一化、受控别名与技术导航入口检索；不新增文章或论文，不改 Pages 配置，不自动合并。

> **M3B-R 修订说明（2026-12-11）**：第 1–10 节保留 M3B 首版原文与旧口径数据，作为历史记录；缓存一致性、别名分档与评测契约的整改见第 11 节。\n> **M3B-R2 修订说明（2026-12-11）**：第 12 节记录评分拼接契约（D4/D5/D6）的分层修复、真实前后评分、70 项套件与冻结评测零退步结果。M3B-R2 只修评分组合逻辑，不扩大搜索功能，不改变第 11 节既有结论。

## 0. 结论

M3B 没有重建搜索：`collectSearchResults` 仍然是唯一的聚合入口，四类结果模型、排序分档、筛选 / 排序 / 折叠 / 历史 / 键盘导航、XSS 与竞态防护全部沿用。本轮只做三件事：

1. **术语归一化与受控别名**（`js/search-discovery.js`，19 组 / 71 个写法）：别名只补召回，不产生 `TITLE_EXACT`，且别名派生的字段命中不加分，因此精确标题契约与"字面命中优先"都没有被稀释。
2. **技术导航入口检索**：把 M3A 的六核心系列、两扩展系列、三条路线与九个交互实验室派生为 `series` / `route` / `lab` 三类只读条目，渲染成结果页顶部的「技术入口」面板；条目全部由运行时模型生成，内容删除后入口随之消失。
3. **评测与回归**：先冻结 58 条人工策展查询，在 `origin/main` 独立 worktree 上跑整改前基线，再跑整改后，对照结果为 **Top-1 62.1% → 89.7%、Top-3 67.2% → 98.3%、Top-5 70.7% → 100%**，19 条查询名次提升、0 条名次下降（详见第 6 节）。新增专项套件 `search-discovery`（40 项）并注册，正式回归由 104 套增至 **105 套**。

## 1. 基线核对

| 项目 | 任务预期 | 实际（改造前） | 结论 |
| --- | ---: | ---: | --- |
| 文章 | 90 | 90 | 一致 |
| 论文 | 212 | 212 | 一致 |
| 知识图谱节点 | 447 | 447 | 一致 |
| 静态文章页 | 90 | 90 | 一致 |
| sitemap 条目 | 107 | 107 | 一致 |
| 正式回归套件 | 104 | 104 | 一致 |
| 正式回归套件（改造后） | — | **105**（新增 `search-discovery`） | 已注册 |

分支从 `origin/main`（`8949888`，即 PR #60「M3A: 技术知识导航与系统化学习路线」的合并提交）创建，改造期间文章、论文、静态页与 sitemap 数量均未变化。

## 2. 现状评估（改造前）

### 2.1 既有能力（保留，不重复建设）

| 层 | 现状 | 结论 |
| --- | --- | --- |
| 入口 | SPA 首页搜索框 `#searchInput`，输入即搜（去抖 + 竞态序列号） | 沿用 |
| 聚合 | `collectSearchResults(query)` 遍历 `getAllPosts()` / `COURSES` + `COURSE_NOTES` / `PAPERS` / `LEARNING_MATERIALS` | 沿用，仅追加 discovery 分支 |
| 结果模型 | `{type,id,title,description,matchedFields,score,targetUrl,snippet,order,hits}` | 沿用 |
| 排序 | `SEARCH_RANK_SCALE=1000`；`TITLE_EXACT 6 / PREFIX 5 / PARTIAL 4 / META 3 / DESC 2 / BODY 1`，bonus 远小于 1000 | 沿用，新增两条不越档的约束 |
| 数据源 | `SEARCH_SOURCE_KEYS=['posts','courses','notes','papers','docs']`，逐源 ready/loading/error + 重试 | 沿用（仍 5 类，状态条不变） |
| 正文索引 | `data/search-index.json` 挂回 `post.content`，`WeakMap` 缓存小写文本 | 沿用 |
| 交互 | 5 个筛选按钮、3 种排序、每组 6 条折叠、`localStorage` 历史、↑↓/Enter/Esc、IME 组合期不重绘 | 沿用 |

### 2.2 改造前的能力缺口

- **术语写法不同即漏召回**：查询 `ROS2` 完全找不到《ROS 2 通信机制》（标题里是带空格的 "ROS 2"）；`MPC` 只靠正文命中《LQR、iLQR、DDP 与模型预测控制》；`离线 RL` 找不到《IQL、CQL 与离线机器人强化学习》。
- **导航内容不可搜索**：M3A 已建成六系列 + 两扩展系列 + 三路线 + 九实验室，但搜索只覆盖四种"内容类型"，输入系列名 / 路线名 / 实验室名没有任何导航入口。
- **类型不可辨**：除图标外，结果没有显式类型标识，也没有"这篇文章属于哪个技术系列"的归属信息。

### 2.3 改造前基线（冻结评测集，n=58）

| 指标 | 整改前 |
| --- | ---: |
| Top-1 | 62.1%（36/58） |
| Top-3 | 67.2%（39/58） |
| Top-5 | 70.7%（41/58） |
| 精确文章标题 Top-1 | 100%（9/9） |
| 系列 / 路线 / 实验室查询 | 0%（0/12） |

典型失败：`ROS2` 命中 0 条目标文章（返回 `ros2-control-hardware-interface` 等正文命中）；`OEE` / `RGV` / `AGV 调度` 完全没有实验室入口；五条系列查询、三条路线查询全部为空或只返回不相关文章。

## 3. 技术术语匹配

### 3.1 受控别名表

`js/search-discovery.js` 内置 19 组、71 个写法，只覆盖任务点名的机器人 / 具身智能 / 工业自动化概念：

| 组 | 写法（首项为规范形式） |
| --- | --- |
| ros2 | `ros2` / `ros 2` / `ros-2` / `ros2.0` / `ros 二` |
| vla | `vla` / `vision-language-action` / `vision language action` / `视觉语言动作` / `视觉-语言-动作` |
| mpc | `mpc` / `model predictive control` / `模型预测控制` |
| slam | `slam` / `simultaneous localization and mapping` / `同步定位与建图` |
| agv | `agv` / `rgv` / `agv/rgv` / `自动导引车` / `自动导引运输车` |
| oee | `oee` / `overall equipment effectiveness` / `设备综合效率` / `全局设备效率` |
| plc | `plc` / `programmable logic controller` / `可编程逻辑控制器` |
| hand-eye | `手眼标定` / `hand-eye calibration` / `hand eye calibration` / `eye-in-hand` / `eye-to-hand` |
| offline-rl | `离线强化学习` / `离线 rl` / `offline rl` / `offline reinforcement learning` / `离线机器人强化学习` / `iql` / `cql` |
| 其余 10 组 | 强化学习、模仿学习、Sim-to-Real、DDS、QoS、具身智能、正/逆运动学、运动规划、抓取 |

有界性由三条硬约束保证：

1. 拉丁字母写法至少 3 字符才参与扩展（`rl`、`ik`、`bc` 这类两字符词不扩展，避免在长正文里命中 `world`、`like`）。
2. 单次查询最多生成 6 个等价整串（`MAX_QUERY_VARIANTS`），不做通配、不做编辑距离、不做拼音模糊。
3. 只做"同一概念的等价写法"，不生成新的内容查询。

### 3.2 排序契约如何保持不变

- `matchSearchTitle` 先做 raw 的精确 / 前缀 / 部分匹配；别名只在前三者都未命中时才尝试，且**永远不返回 `TITLE_EXACT`**，最多 `TITLE_PREFIX` / `TITLE_PARTIAL`。
- `matchSearchField` 同理：raw → 别名整串 → 多词 AND（每个 token 可带别名）。
- `buildSearchResult` 里**别名派生的非标题命中不加 bonus**，只用于提档；同时非精确标题的 bonus 封顶 900，并给"标题里原样写出的查询词"留 90 的档内倾斜。因此分档严格保持 `TITLE_EXACT > PREFIX > PARTIAL > META > DESC > BODY`，别名再多字段命中也不会跨档。

## 4. 技术导航与实验室检索

### 4.1 条目来源（不建第二份内容库）

| 类型 | 来源 | 数量 | 链接 |
| --- | --- | ---: | --- |
| `series` | `TechNavigation.buildModel()` 的 `core` + `extras`（名称、slug、code、定位文案） | 6 + 2 | `#/tech/series/<slug>` |
| `route` | 同一模型的 `routes`（标题、code、short、goal、阶段实验室标签） | 3 | `#/tech/route/<slug>` |
| `lab` | `js/app.js` 的 `STATIC_META` 里所有 `/lab/*` 键（标题 + 描述） | 9 | `#/lab/<slug>` |

派生逻辑放在 `js/search-discovery.js` 的 `buildEntries({model, labs})`，模型为空时返回空数组；`app.js` 侧只在 `TechNavigation` 可用时构建，并按"文章数量 + 模型身份"缓存，访问 `/tech` 重建模型时主动失效。

### 4.2 稳定链接与动态增删

- 条目只在模型里存在对应系列 / 路线时生成，实验室只在 `STATIC_META` 有对应路由时生成，**不存在"索引里留着、页面已经删掉"的入口**。
- `search-discovery.spec.js` 的 A9 用一个删掉 `motion` 系列、清空扩展系列的合成模型验证：入口集合里不再出现 `series:motion` / `series:slam`。
- 所有入口链接在浏览器里被真实点击验证（B7 系列页、B9 路线页、B10 实验室页、B20 键盘 Enter），并断言落地页确实渲染内容。

### 4.3 加载失败 / 旧缓存 / 离线

- 技术导航脚本由搜索侧按需加载（`loadTechNavForSearch`），与四类数据源并行；**不计入** `SEARCH_SOURCE_KEYS`，状态条仍是「已加载 5/5 类」。
- 加载失败时本会话内不再重试（避免每次输入都打坏链接），结果页给出一次性提示「技术导航索引暂不可用…文章、课程、论文与学习资料搜索不受影响」，四类结果照常返回（`search-discovery.spec.js` B22–B24 注入 `js/tech-navigation.js` 500 验证）。
- 旧版本缓存里没有 `search-discovery.js` 时，`searchDiscoveryApi()` 返回 `null`，别名与技术入口整体退化为纯字面搜索，页面不报错。
- `search-discovery.js` 进入 SW `OPTIONAL_CORE` 预缓存（安装期可选，失败不阻断），离线首访仍可搜索。

## 5. 搜索体验

- **技术入口面板**：结果页顶部最多 4 条，带「系列 / 路线 / 实验室」徽标与 `R4 · 技术系列` 副标题，右侧「进入 →」；标题行给出「N 个匹配的系列 / 路线 / 实验室」与「浏览全部技术导航 →」。
- **类型标识**：四类结果各加 `文章 / 课程 / 论文 / 资料` 徽标（`.search-type-badge`），不改变原有卡片结构与选择器。
- **系列归属**：文章卡片 meta 行展示 `R5 · 机器人软件工程与仿真系列` 徽标链接，直达 `#/tech/series/...`；只在文章确有系列且系列在模型内时出现。
- **筛选语义不变**：`SEARCH_FILTER_TYPES` 仍是 5 个按钮（全部 / 文章 / 课程 / 论文 / 学习资料），面板只在「全部」下显示，切换到单类型时隐藏（B13/B14）。
- **键盘契约不变**：面板条目与四类结果共用 `data-search-result` / `data-result-index` / `aria-activedescendant`，↑↓、Enter、Esc 行为一致（B19/B20）。
- 没有引入框架、外部搜索服务或付费 API；没有为个别查询改版式。

## 6. 评测：冻结集与前后对照

### 6.1 评测集

`docs/maintenance/m3b-search-discovery/search-eval-set.json`（`M3B-SEARCH-EVAL-1`，58 条）在写任何检索代码之前人工策展：先按站点内容确定"正确答案"，再冻结文件；期望集合不参考算法实际返回。覆盖 11 类：精确文章标题 9、标题片段 6、中文技术词 6、英文技术词 4、缩写 8、中英混合 5、论文标题 6、技术系列 5、学习路线 3、交互实验室 4、无结果 2。

判定口径写在文件里：把 discovery 与四类结果合并，按 `score` 降序 → 类型序 → `order` → `id` 排序，期望 ID 首次出现在第 k 位即 Top-k 命中；空期望集合要求排序结果为空。

### 6.2 前后对比

| 指标 | 整改前 | 整改后 | 变化 |
| --- | ---: | ---: | ---: |
| Top-1 | 62.1% | **89.7%** | +27.6pp |
| Top-3 | 67.2% | **98.3%** | +31.1pp |
| Top-5 | 70.7% | **100%** | +29.3pp |

分类（整改前 → 整改后，Top-1）：

| 类别 | n | Top-1 前 | Top-1 后 | Top-3 后 | Top-5 后 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 精确文章标题 | 9 | 100% | 100% | 100% | 100% |
| 文章标题片段 | 6 | 83.3% | 83.3% | 100% | 100% |
| 中文技术词 | 6 | 100% | 100% | 100% | 100% |
| 英文技术词 | 4 | 75.0% | 75.0% | 100% | 100% |
| 缩写 / 别名 | 8 | 50.0% | 75.0% | 87.5% | 100% |
| 中英混合 | 5 | 40.0% | 80.0% | 100% | 100% |
| 论文标题 | 6 | 83.3% | 83.3% | 100% | 100% |
| 技术系列 | 5 | 0% | 100% | 100% | 100% |
| 学习路线 | 3 | 0% | 100% | 100% | 100% |
| 交互实验室 | 4 | 0% | 100% | 100% | 100% |
| 无结果 | 2 | 100% | 100% | 100% | 100% |

**名次提升的 19 条**：q26 ROS2（未命中 → 第 4）、q28 MPC（第 4 → 第 2）、q31 OEE（未命中 → 第 1）、q33 RGV（未命中 → 第 1）、q34 ROS2 DDS QoS（第 6 → 第 1）、q36 AGV 调度（未命中 → 第 1）、q38 离线 RL（第 5 → 第 2），以及全部 12 条系列 / 路线 / 实验室查询（未命中 → 第 1）。

**名次下降的查询：0 条。** 58 条查询全部在 Top-5 内，57 条在 Top-3 内。

### 6.3 仍然不理想的地方（不隐去）

6 条查询没有拿到 Top-1，逐一说明理由，均属于"同级更字面"的排序结果，没有做特例调参：

| 查询 | 名次 | 第 1 名 | 原因 |
| --- | ---: | --- | --- |
| 抓取检测 | 2 | 课程《GRCNN 抓取检测》 | 课程标题完整包含该短语，且笔记正文命中更多 |
| Sim-to-Real | 2 | 文章《Sim-to-Real 的鸿沟》 | 标题前缀更短、字面更贴近 |
| ROS2 | 4 | 文章《ros2_control、Controller Manager…》 | 三个结果的标题里原样写着 `ROS2`，目标文章标题写的是 `ROS 2`，同档（前缀）下字面命中优先 |
| MPC | 2 | 论文《Constrained MPC…》 | 论文标题原样含 `MPC`，目标文章标题是中文「模型预测控制」 |
| 离线 RL | 2 | 论文《IQL…》 | 论文标题含 `IQL`，目标文章标题是「IQL、CQL 与离线机器人强化学习」，同档按分数与顺序排列 |
| ORB-SLAM3 | 2 | 文章《ORB-SLAM3、VINS-Mono 与视觉惯性定位》 | 文章标题前缀命中，论文排第 2，属于合理的内容优先 |

`ROS2` 是唯一掉出 Top-3 的查询（第 4）。这不影响"能搜到"（目标文章在 Top-5 且高亮 `ROS 2`），但确实说明：本轮选择"字面命中优先于别名"的排序策略，`ROS2` 这种"用户写缩写、标题写全称带空格"的场景会排在同档字面命中之后。若后续要把这类查询顶到第 1，需要引入词级权重或点击反馈，属于检索模型升级，不在本轮"不引入外部搜索服务"的范围内。

## 7. 性能与兼容

### 7.1 查询耗时（真实 Chromium，100 次取平均，单位 ms）

| 查询 | 整改前 | 整改后 |
| --- | ---: | ---: |
| 机器人（宽泛） | 1.81 | 1.88 |
| ROS2（别名 + 技术入口） | 1.15 | 2.20 |
| 机器人运动规划与控制系列 | 0.70 | 0.68 |
| 手眼标定（含实验室） | 0.92 | 1.99 |
| 量子退火芯片封装（无结果） | 0.58 | 0.58 |
| 120 字符长查询 | 0.73 | 0.70 |

最坏 2.2ms/次（`ROS2`：别名整串扫描 + 21 条入口评分），仍远低于既有 `search-ux` 的 100 次 800ms 预算（实测 134ms）。技术入口索引按"文章数量 + 模型身份"缓存，只在首次搜索构建一次。

### 7.2 兼容与安全

| 契约 | 验证 |
| --- | --- |
| XSS / HTML 转义 | `search-ux` U6/U6b/U6c 全 PASS；新套件 B15/B16 用 `<img onerror>` 查询验证不创建元素 |
| 异步竞态（快速输入只显示最新查询） | `search-ux` U10、`search-interaction` 全 PASS |
| 旧 hash 路由 / 前进后退 | `search-ux` U9、`tech-navigation` 全 PASS |
| 论文 / 资料深链（持久 ID） | `search-ux` U7/U7b/U8、`search-interaction` A32 全 PASS |
| 静态 SEO / RSS / sitemap | 无内容变更，`content` 组与 `feed-check` 不变 |
| 用户个人数据（历史 / 进度只读） | `search-interaction` 历史用例、`tech-navigation` 进度用例全 PASS |
| SW 契约 | `CACHE_VERSION` `2026-12-10-2` → `2026-12-10-3`；`sw-consistency` 37 项、`sw-upgrade` 25 项、`browser` 37 项全 PASS |
| 移动端 | 390px 搜索页 `scrollWidth == clientWidth`（B25）；`search-interaction` 375/390/768/1280 全 PASS |

## 8. 测试

- 新增 `tests/browser/search-discovery.spec.js`：40 项，A 段在 Node 里直接验证别名与入口派生（不依赖浏览器），B 段在真实 Chromium 里验证召回、跳转、降级、XSS、键盘、筛选、移动端与耗时。
- 评测跑分器 `tests/browser/search-eval.js`：可对任意工作树运行（`--root`），产出逐条名次与失败清单，整改前后各跑一次。
- 注册进 `scripts/run_tests.py`：`search` 组与 `browser` 组，正式回归 104 → **105** 套。
- 先行定向：`search-ux` 30/30、`search-interaction` 56/56、`search-discovery` 40/40、`tech-navigation` 75/75、`browser` 37/37、`sw-consistency` 37/37、`sw-upgrade` 25/25、`ui-refresh` 59/59、`performance-accessibility` 59/59、内容门禁 4 套全 PASS。
- 代码冻结后执行一次全量回归：**105 套全部 PASS**（`python scripts/run_tests.py`，1256.5s，报告 `tests/reports/m3b-full.md`）。之后只更新了本报告、测试矩阵与评测 JSON 等文档，未再改动生产代码。

## 9. 限制与后续

- 别名表是人工维护的受控表，不覆盖拼写错误与拼音；新增术语需要改 `ALIAS_GROUPS` 并补评测条目。
- 技术入口面板不参与 5 个筛选按钮的计数（`全部 (N)` 仍是四类之和），面板自带「N 个匹配」说明；如果后续希望把导航也变成一类可筛选结果，需要同步调整既有筛选契约与测试。
- 本轮没有引入排序学习、点击反馈或外部搜索服务；`ROS2` 这类"缩写 vs 展开写法"的同档排序仍是字面优先。

## 10. 交付物

| 文件 | 说明 |
| --- | --- |
| `js/search-discovery.js` | 别名表 + 技术入口派生（UMD，可在 Node 里单测） |
| `js/app.js` | 别名接入匹配、discovery 聚合、面板 / 类型标识 / 系列归属渲染、按需加载与降级 |
| `css/style.css` | 类型徽标、系列徽标、技术入口面板样式（含 640px 断点） |
| `index.html` / `sw.js` | 首屏引入新脚本；`CACHE_VERSION` 递增；`OPTIONAL_CORE` 预缓存 |
| `tests/browser/search-discovery.spec.js` | 新增专项回归 40 项 |
| `tests/browser/search-eval.js` | 冻结评测集跑分器 |
| `scripts/run_tests.py` | 注册新套件（104 → 105） |
| `docs/maintenance/m3b-search-discovery/search-eval-set.json` | 58 条人工策展评测集 |
| `docs/maintenance/m3b-search-discovery/search-eval-before.json` / `-after.json` | 前后逐条排名 |
| `docs/maintenance/m3b-search-discovery/evidence/*.png` | 整改后截图（桌面 / 移动 / 系列页） |
| `docs/maintenance/M3B_SEARCH_DISCOVERY_TEST_MATRIX.csv` | 验收维度 → 测试 → 断言 → 证据 |

## 11. M3B-R 整改（2026-12-11）

### 11.1 整改基线

- PR #61 仍为 OPEN，head `87739d911e94d5e584d7ee5f2bf3a57768527db3`，工作区干净，`origin/main` 仍为 `8949888`。
- 本轮只修三个已证实的缺陷：D1 缓存一致性、D2 别名与评分一致性、D3 评测工具契约；不新增文章 / 论文、不引新框架、不扩大 UI 改造、不拆 PR。

### 11.2 D1：搜索入口缓存一致性

**缺陷（整改前实测）**：`searchDiscoveryStore()` 的缓存戳是 `posts.length + '|' + (_techModel ? 'model' : 'local')`，并且优先复用 `_techModel`。文章总数不变时：

| 反例 | 整改前 | 整改后 |
| --- | --- | --- |
| 把 R3 的 8 篇文章系列整体改名（篇数不变），再查“机器人” | 仍返回旧 `series:learning` 入口，新系列名查不到 | 旧入口消失，新系列入口立即可检索 |
| 文章新增 / 删除 | 依赖 length 变化才失效 | 指纹变化即收敛，无残留死链 |
| 先进 `#/tech` 构建 `_techModel`，再改文章系列 | 搜索复用陈旧模型，入口与真实数据不一致 | 构建指纹不匹配即重建，不再覆盖真实数据 |

**修复**：

1. 新增 `searchDiscoverySignature(posts)`：对 `id / series / seriesOrder` 做 FNV-1a 内容指纹，不再用文章总数。
2. `_techModel` 增加构建指纹 `_techModelSig`；只有“构建时指纹 === 当前文章指纹”才允许复用，否则用当前 `getAllPosts()` 重建。
3. `_searchDiscoveryStore` 以指纹为键；指纹未变直接复用，只有内容变化才重建模型，避免每次输入无条件重建。
4. 入口仍由 `buildEntries({model, labs})` 从运行时模型派生，模型里没有的系列不会生成入口；`TechNavigation` 缺失时仍返回 `null`，保留原有降级（B22–B24 继续通过）。
5. 未新增任何持久化存储，个人数据路径未触碰。

**成本**：100 次 `collectSearchResults` 平均耗时（Chromium，ms）——`机器人` 1.88→1.91、`ROS2` 2.24→2.22、系列名 0.69→0.78、`手眼标定` 1.95→1.47、无结果查询 0.56→0.64。指纹计算相对正文扫描可忽略。

### 11.3 D2：别名与评分一致性

**缺陷（整改前实测）**：

- `AGV RGV`：仅含 AGV 的《AGV、AMR 与工厂智能物流》得分 4194 排第 1；同时含 AGV/RGV 的“AGV/RGV 动态调度实验室”4090 排第 3。原因是 `agv` 组把 `rgv` 当等价写法，单概念标题通过 token AND 同时“满足”两个 token，且返回值没有 `via`，被当成字面标题命中并拿到 90 分倾斜。
- `IQL CQL`：单概念论文《Offline Reinforcement Learning with Implicit Q-Learning》与《Conservative Q-Learning for Offline RL》各得 4090，和真正同时讲 IQL、CQL 的文章同档；原因是 `offline-rl` 组把 `iql`、`cql` 都收作等价写法。

**修复**：

1. `ALIAS_GROUPS` 只保留严格等价写法（ROS2 / ROS 2、MPC / 模型预测控制等）；新增 `RELATED_PAIRS` 表达相关概念（AGV↔RGV、离线 RL↔IQL/CQL、IQL↔CQL、模仿学习↔行为克隆、手眼标定↔eye-in-hand、抓取↔抓取检测）。
2. `tokenGroups` 同时返回 `variants`（严格等价）与 `related`（相关概念）；`expandQuery` 只使用严格等价组，相关概念不生成整串候选。
3. 新增 `searchTokenMatch()`，返回 `{ok, literal, alias, related}`，保留每个 token 的匹配来源；`searchTokenMatch` 替代原先只返回布尔值的 `searchTokensPresent`。
4. `matchSearchTitle`：相关概念一律不产生标题分；严格等价的 token 命中仍可到 `TITLE_PARTIAL`，但带 `via`，不再获得 90 分字面倾斜。
5. `matchSearchField`：相关概念命中固定压到 `BODY` 档且不加分；严格等价命中带 `via: 'alias'`，同样不加分。
6. 结果对象新增 `aliasFields` / `relatedFields`，保留来源，便于回归断言与报告核对。
7. 查询入口把全角字母 / 数字折叠为半角（全角标点保持原样），`ＲＯＳ２` 与 `ROS2` 排序完全一致。

**整改后反例结果**：

- `AGV RGV`：`lab:agv-scheduling` 第 1（4090，title）；仅含 AGV 的文章降到第 7（1000，tags+excerpt+content，**无 title**），仍保留相关召回。
- `IQL CQL`：《IQL、CQL 与离线机器人强化学习》第 1（4132）；两篇单概念论文降到第 7 / 第 8（均为 1000，无 title 分）。
- `ROS2 通信` 对《ROS 2 通信机制》仍是标题前缀匹配（rank 5，`via: ros 2 通信`），精确标题仍是 `TITLE_EXACT`（rank 6）。
- 全角 `ＲＯＳ２` 与半角 `ROS2` 对目标文章的排名完全一致。

### 11.4 D3：评测工具整改

`tests/browser/search-eval.js` 改为 `M3BR-EVAL-1` 契约：

1. 排名基于**完整结果集**，不再 `slice(0, 8)`；目标不在完整结果中才记“未召回”。
2. 新增 `unrecalled`（完整结果中没有目标）与 `ranked-low`（召回了但 Top-5 之外）两种状态，失败列表逐条给出原因。
3. 分类 Top-1 / Top-3 / Top-5 分别输出，且同时给 `internal`（内部综合排名）与 `ui`（真实 UI 分组顺序：技术入口面板最多 4 条 → 文章 → 课程 → 论文 → 学习资料，组内按相关性）。
4. 数据源未到 5/5 或任一查询 `incomplete=true` 时直接失败（退出码 3），不再 `.catch(() => {})` 静默继续。
5. 无结果查询单独统计（2/2），不计入 Top-K 分母；同时保留 `legacy` 旧口径（只看前 8 项、含无结果查询），供与 M3B 首版报告对照。
6. 基线与最终结果均用同一契约重算；58 条冻结查询文本与预期目标一字未改。

### 11.5 评测对照（同一契约，n=56 有目标查询 + 2 条无结果）

| 口径 | origin/main `8949888`（整改前基线） | M3B 首版 `87739d9` | M3B-R 最终 |
| --- | ---: | ---: | ---: |
| internal Top-1 / 3 / 5 | 60.7% / 66.1% / 69.6% | 89.3% / 98.2% / 100% | **89.3% / 98.2% / 100%** |
| ui Top-1 / 3 / 5 | 55.4% / 58.9% / 62.5% | 66.1% / 85.7% / 92.9% | **66.1% / 85.7% / 92.9%** |
| legacy Top-1 / 3 / 5（旧口径，n=58） | 62.1% / 67.2% / 70.7% | 89.7% / 98.3% / 100% | **89.7% / 98.3% / 100%** |
| 召回 | 41 / 56（未召回 15，靠后 2） | 56 / 56 | **56 / 56（未召回 0，靠后 0）** |
| 无结果查询 | 2 / 2 | 2 / 2 | **2 / 2** |

- 相对 `origin/main`：19 条名次提升、0 条下降、39 条不变；相对 M3B 首版：58 条 internal / ui 排名**逐条一致，0 退步**。
- 分类 Top-1（internal，最终）：精确标题 100%、标题片段 83.3%、中文术语 100%、英文术语 75%、缩写 75%、混合 80%、论文标题 83.3%、系列 100%、路线 100%、实验室 100%。
- UI 口径低于 internal 的主因是分组展示顺序固定：论文目标排在文章 / 课程之后，`paper-title` 类 UI Top-1 为 0%、Top-5 为 33.3%。这是真实 UI 限制，评测工具如实暴露，不用内部综合排名掩盖。
- M3B 首版报告第 6.3 节列出的 6 条非 Top-1 与 q26 排名问题在本轮冻结集上排名未变（q26 仍为第 4）；本轮修的是“单概念标题冒充双概念字面命中”的评分错误，不针对单条查询硬编码提分。

### 11.6 测试

`search-discovery` 套件由 40 项增至 **59 项**（保留原 40 项，新增 3 项模型层反例 + 16 项浏览器反例）：

- 模型层：IQL/CQL、AGV/RGV 不再是等价组而是相关组；ROS2/ROS 2 仍等价；全角与半角得到同一组等价写法。
- 浏览器层：`AGV RGV` 双概念标题第 1、单概念标题无 title 分；`IQL CQL` 双概念文章第 1、单概念论文无 title 分；全角 `ＲＯＳ２` 与半角排名一致；相关概念不产生标题分；同数量系列改名、文章增删、先构建 `/tech` 模型再改文章三种缓存反例均自动收敛。

定向套件结果（代码冻结前）：

| 套件 | 结果 |
| --- | --- |
| search-discovery | 59 / 59 PASS |
| search-ux | 30 / 30 PASS |
| search-interaction | 56 / 56 PASS |
| tech-navigation | 75 / 75 PASS |
| wikilink-version-consistency | 17 / 17 PASS |
| performance-accessibility | 59 / 59 PASS |
| sw-consistency | 37 / 37 PASS |
| sw-upgrade | 25 / 25 PASS |
| robot-learning-content | 65 / 65 PASS |
| robot-motion-control-content | 61 / 61 PASS |
| robot-software-simulation-content | 64 / 64 PASS |
| industrial-robotics-manufacturing-content | 71 / 71 PASS |
| related-content | 22 / 22 PASS |

SW：`js/app.js`、`js/search-discovery.js` 变更后 `CACHE_VERSION` 已由 `2026-12-10-3` 升为 `2026-12-11-1`。

代码冻结后只执行一次正式全量回归：**PASS 105 / FAIL 0 / SKIP 0 / BLOCKED 0**（1270.5s；日志 `tests/reports/m3br-full.log`，摘要 `tests/reports/last-run.md`）。

### 11.7 不变项与范围

90 篇文章 / 212 篇论文 / 447 个图谱节点 / 90 篇静态页 / 107 条 sitemap / 105 套正式回归均未变化；稳定 ID、旧 hash 路由、静态 SEO、个人知识记录全部保留。未执行 M3C 或 Content-R7，未引入新框架，未自动合并、未推 main、未改 Pages 配置。

## 12. M3B-R2：评分拼接契约整改

> 基线：M3B-R 最终 `c448486554f516247390e229776397a1df509a0d`；分支与 PR 不变（`feature/search-content-discovery` / PR #61）。本轮只修评分组合逻辑，不重建搜索、不新增内容。

### 12.1 整改前反例（真实 `buildSearchResult`，非模拟）

| 契约 | 反例 | 整改前真实得分 | 问题 |
| --- | --- | ---: | --- |
| D4 | 查询 `MPC`：标题「MPC 与控制」 vs 标题「模型预测控制入门」+ 标签/摘要含 MPC | 5090 | 别名标题靠标签/摘要辅助分得到 5093，反超字面标题 |
| D4 | 查询 `MPC 控制`：标题「入门 MPC 控制实践」 vs 标题「模型预测控制与运动控制」+ 标签/摘要 | 4090 | 同上，4093 反超 4090 |
| D5 | 查询 `MPC`：标题「模型预测控制入门」（别名前缀）+ code「入门 MPC 与控制」（字面部分） | 5000（仅标题） | 组合后被拼成 5090，借 code 的字面部分把别名前缀抬成“字面前缀” |
| D6 | 查询 `AGV RGV`：标题 AGV + 标签 RGV / 标题 AGV + 标签 AGV / 仅标签 RGV | 1000 / 1000 / 1000 | 跨字段覆盖两概念与只覆盖单概念同分，related 命中提前跳过覆盖计算 |

复现方式：在 `c448486` 独立 worktree 上加载真实页面，调用 `window.buildSearchResult`；完整输出已固化为 `m3br2-probe-before.json` / `m3br2-probe-after.json`。

### 12.2 分层评分契约

`score = rank × 1000 + band × 100 + min(max(bonus, 0), 99)`。

- `rank` 仍为精确标题 6 / 前缀 5 / 部分 4 / META 3 / DESC 2 / BODY 1，原等级契约不变。
- 标题等级内的 `band`：字面 5、别名 3；辅助字段 bonus 封顶 99，**永远不能跨过一个 100 分宽的来源层**，因此同档字面标题必然高于别名标题，不需要靠加大固定 bonus。
- BODY 的 `band`：跨字段完整覆盖 4、单字段全字面 2、单字段别名 1、纯 related 0；跨字段覆盖（1400）高于单概念相关召回（1000），但低于 DESC（2000）与任何标题等级，不冒充标题或纯字面短语命中。
- D5：最高标题等级与“是否字面”由**同一个标题字段**给出；只有更高等级或同等级字面才替换当前标题证据，字段 A 的别名等级不能借字段 B 的字面部分升级。
- D6：逐 token 记录 `literal / alias / related` 与字段序号；存在字面命中时仍收集严格等价别名字段，覆盖判断使用字面与别名字段的并集。只有每个 token 都由 literal 或严格等价写法覆盖、且没有任何一个字段能单独覆盖全部 token 时才算 `crossFieldCoverage`；related 不能顶替覆盖。单字段覆盖再区分“该字段全字面（band 2）”与“该字段含别名（band 1）”，不会因为另一字段有字面命中而把别名单字段覆盖抬成字面层。该计算独立于单字段 `matched/related`，不会因已存在 related 命中而跳过。
- 等价写法（如 `ROS2` / `ROS 2`）可参与覆盖；`AGV` / `RGV`、`IQL` / `CQL` 仍是相关概念而非等价，不能互相冒充，也不能把同一概念在两个字段重复出现算成双概念。

### 12.3 整改前后真实评分

| 场景 | 整改前 `c448486` | 整改后（本 PR） | 结论 |
| --- | ---: | ---: | --- |
| D4a `MPC` 字面标题 / 别名标题+辅助分 | 5090 / 5093 | **5500 / 5393** | 同档字面优先，辅助分封顶 99 不跨层 |
| D4b `MPC 控制` 字面部分 / 别名部分+辅助分 | 4090 / 4093 | **4500 / 4393** | 同上 |
| D4 最大辅助分：别名前缀 / 字面前缀 | — | **5399 / 5599** | 别名即使打满 bonus 也低于字面层 |
| D5 别名前缀 + code 字面部分 | 5090（= 拼接后） | **5300** | 与仅别名标题 5300 相同，不再拼成 5500 |
| D5 字段顺序反转 | 5090 | **5300** | 字段遍历顺序不影响评分 |
| D6 标题 AGV + 标签 RGV / 标题 AGV + 标签 AGV / 仅标签 RGV | 1000 / 1000 / 1000 | **1400 / 1000 / 1000** | 双概念跨字段覆盖优先，单概念不冒充 |
| D6 单标题同时含 AGV、RGV | — | **4500** | 标题等级仍高于 BODY 覆盖层 |
| D6 等价写法 `ROS2` + `DDS` 跨字段 | — | **1400** | 等价归一可覆盖，顺序无关 |
| D6 `MPC DDS`：A「模型预测控制 和 DDS」+ B「MPC」 | 误判为 **1400** | **1100（band 1，coverage=false）** | 字面命中仍收集别名，A 已独立覆盖两概念，不算跨字段；反转同分 |
| D6 `MPC DDS`：A「MPC 和 DDS」+ B「MPC」 | — | **1211（band 2，coverage=false）** | 单字段全字面覆盖仍保持字面层 |

### 12.4 新增测试

`search-discovery` 套件由 59 项增至 **73 项**，原 59 项全部保留；新增 B47–B60 共 14 项：

1. B47 字面标题 vs 高辅助分别名标题（D4a）。
2. B48 多词字面部分 vs 别名部分 + 辅助分（D4b）。
3. B49 最大 bonus 下不得跨档（别名 5399 < 字面 5599）。
4. B50 标题等级与来源绑定（别名前缀 + code 字面部分 = 5300，不拼成 5500）。
5. B51 字段遍历顺序不影响评分。
6. B52 标题字面前缀仍保持字面层。
7. B53 跨字段完整覆盖高于单概念 related 召回，且低于 DESC/标题。
8. B54 同一概念在两个字段重复出现仍是 1000，不凑成双概念。
9. B55 真正同时含两概念的标题仍走标题等级。
10. B56 等价写法 `ROS 2` + `DDS` 可跨字段覆盖，字段顺序无关。
11. B57 单个字段已覆盖两概念时不得冒充跨字段，字段顺序反转同分。
12. B58 纯 BODY 跨字段覆盖顺序无关，且高于单字段命中。
13. B59 评分反例路径无页面脚本错误。
14. B60 `MPC DDS` 字面命中仍收集等价别名字段：单字段别名覆盖不冒充跨字段（band 1），单字段全字面仍为 band 2。

原有精确标题、AGV/RGV、IQL/CQL、ROS2 全半角契约由 B1–B46 继续覆盖并全部通过。

### 12.5 冻结评测（58 条，文本与期望值未改）

同一 `M3BR-EVAL-1` 契约、同一 58 条冻结查询；`after` 为本轮 R2 评分，`m3br` 保留 `c448486` 旧评分。

| 口径 | origin/main `8949888` | M3B `87739d9` | M3B-R `c448486` | **M3B-R2（本 PR）** |
| --- | ---: | ---: | ---: | ---: |
| internal Top-1 / 3 / 5（n=56） | 60.7% / 66.1% / 69.6% | 89.3% / 98.2% / 100% | 89.3% / 98.2% / 100% | **89.3% / 98.2% / 100%** |
| ui Top-1 / 3 / 5（n=56） | 55.4% / 58.9% / 62.5% | 66.1% / 85.7% / 92.9% | 66.1% / 85.7% / 92.9% | **66.1% / 85.7% / 92.9%** |
| legacy Top-1 / 3 / 5（n=58） | 62.1% / 67.2% / 70.7% | 89.7% / 98.3% / 100% | 89.7% / 98.3% / 100% | **89.7% / 98.3% / 100%** |
| 召回 | 41 / 56 | 56 / 56 | 56 / 56 | **56 / 56（未召回 0、靠后 0）** |
| 无结果查询 | 2 / 2 | 2 / 2 | 2 / 2 | **2 / 2** |

分类汇总（R2，internal / ui / legacy Top-1）：

| 分组 | 查询数 | internal | ui | legacy |
| --- | ---: | ---: | ---: | ---: |
| 既有内容（精确标题 / 标题片段 / 中英术语 / 缩写 / 混合 / 论文标题） | 44 | 86.4% | 56.8% | 86.4% |
| 新增技术入口（系列 / 路线 / 实验室） | 12 | 100% | 100% | 100% |
| 无结果查询 | 2 | 2 / 2 通过 | 2 / 2 通过 | 2 / 2 通过 |

> 分类口径：44 条既有有效查询 + 12 条新增技术入口 + 2 条无结果查询 = 58 条。此前的 46 条把 2 条无结果查询误计入既有内容分母，导致 87.0% / 58.7% 的旧口径；本表已修正为 86.4% / 56.8%，无结果查询不参与 Top-K 分母。

- 相对 `c448486`：`internalRank` / `uiRank` **逐条 0 变化，0 退步**；相对 M3B 首版同样 0 变化。
- 排名未变的原因：分层只改变同等级内的次序与 BODY 覆盖层，本冻结集中同等级反例的既有顺序没有被反转；D4/D5/D6 的反例由新增合成测试与真实评分探针覆盖。
- 未修改任何评测查询文本或期望值；没有为单条查询加硬编码。

### 12.6 定向套件与正式全量

| 套件 | 结果 |
| --- | --- |
| search-discovery | **73 / 73 PASS** |
| search-ux | 30 / 30 PASS |
| search-interaction | 56 / 56 PASS |
| tech-navigation | 75 / 75 PASS（首跑一次环境残留失败，随后连续两次 75/75；无代码改动） |
| wikilink-version-consistency | 17 / 17 PASS |
| performance-accessibility | 59 / 59 PASS |
| sw-consistency | 37 / 37 PASS |
| sw-upgrade | 25 / 25 PASS |
| sw | 37 / 37 PASS |
| sw-snapshot-unit | 15 / 15 PASS |
| robot-learning-content | 65 / 65 PASS |
| robot-motion-control-content | 61 / 61 PASS |
| robot-software-simulation-content | 64 / 64 PASS |
| industrial-robotics-manufacturing-content | 71 / 71 PASS |
| related-content | 22 / 22 PASS |
| test39_search_ranking | 37 / 37 PASS |

`2f4191a` 代码冻结后曾完成一次本地全量回归：**PASS 105 / FAIL 0 / SKIP 0 / BLOCKED 0**（1294.4s；详见 `tests/reports/m3br2-full.log` 与 `last-run.md`）。本轮最终收尾按约定不再重复执行本地 105 套，由最终提交的 GitHub CI 完成完整回归。

### 12.7 范围与不变项

- `js/app.js` 仅改评分组合与新增 `searchTokenEvidence`；未改 UI 分组顺序、结果模型字段、筛选/排序/历史/键盘交互。
- 未引入新搜索框架，未新增文章/论文，未执行 M3C / Content-R7。
- 90 文章 / 212 论文 / 447 图谱节点 / 90 静态页 / 107 sitemap / 105 套正式回归不变；稳定 ID、旧 hash 路由、静态 SEO、知识中心个人数据不变。
- `js/app.js` 变更后 `CACHE_VERSION` 由 `2026-12-11-1` 递增为 **`2026-12-11-2`**；SW 一致性与升级套件通过。
- 未自动合并、未推 main、未修改 Pages；PR #61 保持 OPEN，等待三项 CI。

### 12.8 最终收尾（2026-12-11）

在 `2f4191a` 上做最后一次小范围修正，不扩大功能：

- `searchTokenEvidence()` 在存在字面命中时仍收集严格等价别名字段；覆盖判断使用字面 + 别名字段并集，但来源权重仍按字面优先。单字段已覆盖全部概念时，再区分该字段“全字面（band 2）”与“含别名（band 1）”，避免另一字段的字面命中把别名单字段覆盖抬成字面层。
- 新增反例 `MPC DDS`：A「模型预测控制 和 DDS」+ B「MPC」。A 已独立覆盖两概念，修正前误判 `crossFieldCoverage` 得 1400；修正后 **1100（band 1、coverage=false）**，字段反转同为 1100；A 改为「MPC 和 DDS」时单字段全字面为 **1211（band 2）**。
- 报告分类口径修正为 **44 条既有有效查询 + 12 条新增入口 + 2 条无结果查询 = 58 条**；既有内容 Top-1 为 internal **86.4%**、ui **56.8%**、legacy **86.4%**，不再把 2 条无结果查询计入既有内容分母。
- `search-discovery` **73 / 73 PASS**；冻结 58 条评测三口径排名仍为 **0 变化 / 0 退步**；受影响 SW 检查：search-ux 30/30、search-interaction 56/56、sw-consistency 37/37、sw-upgrade 25/25、sw 37/37、sw-snapshot-unit 15/15。
- 本轮按约定不重复本地 105 套全量，由最终提交的 GitHub CI 完成完整回归。
- `CACHE_VERSION` 由 `2026-12-11-2` 递增为 **`2026-12-11-3`**。
- 未改 UI 分组顺序、未引入新搜索框架、未新增文章/论文、未执行 M3C / Content-R7；未自动合并、未推 main、未修改 Pages。

**最终状态：`M3B_MERGE_READY`**
