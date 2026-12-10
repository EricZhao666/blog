# M3B：跨类型搜索与内容发现优化报告

> 日期：2026-12-10
> 基线：PR #60 合并后的 `origin/main`（`8949888`）
> 分支：`feature/search-content-discovery`
> 范围：在既有四类搜索（文章 / 课程 / 论文 / 学习资料）之上补技术术语归一化、受控别名与技术导航入口检索；不新增文章或论文，不改 Pages 配置，不自动合并。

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
