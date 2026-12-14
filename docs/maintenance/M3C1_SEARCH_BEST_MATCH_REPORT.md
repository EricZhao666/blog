# M3C-1 最佳匹配与跨类型内容发现报告

- 仓库：`EricZhao666/blog`
- 开发分支：`feature/search-best-match-presentation`
- 基线：PR #61 合并后的 `main`，合并提交 `8716301f2d9d1dc2b42f19933df68dc86edc27c8`
- 基线 Pages：`8716301` / `built`，站点 `https://ericzhao666.github.io/blog/`
- 推荐模型：DeepSeek V4.1 Flash
- PR：[#62](https://github.com/EricZhao666/blog/pull/62)
- M3C-1 代码提交：`0fbe492a8863f5a9249513953cca828855d8a09c`
- M3C-1 文档回填：`193f56c24b32014f4bd9e0aa75e120520ee206be`
- M3C1-R 整改提交：`15bb023c15bee426f4262a629317d5f74b50ffc3`
- 交付状态：`M3C1_R_DOCS_READY`（代码提交 106/106 + 三项 CI 全绿；最终文档提交 CI 复核后输出 `M3C1_MERGE_READY`）
- CI：M3C-1 三项 success；M3C1-R 代码提交 106/106 PASS + 三项 success；最终文档提交由同 PR CI 复核

## 1. 结论

本轮只改搜索结果**展示层**，没有修改 `buildSearchResult()`、`compareSearchResults()`、术语表、匹配等级或任何权重。搜索结果顶部新增单条「最佳匹配」，直接复用 `collectSearchResults()` 的候选集合与统一排序，按 `type + 稳定 ID` 在原分组去重，并在数据源或技术导航未就绪时明确降级。

核心结果：

- Internal 排名逐条不变：58 条冻结查询的 `internalRank / uiRank / status` 差异 **0**；Internal Top-1/3/5 保持 **89.3% / 98.2% / 100%**。
- **默认 DOM 已渲染顺序（非视口首屏）** Top-1：**66.1% → 89.3%**；Top-3：**85.7% → 92.9%**；Top-5：**92.9% → 98.2%**。
- **默认视口首屏可见顺序（1280×900）** Top-1：**66.1% → 89.3%**；Top-3：**85.7% → 92.9%**；Top-5：**92.9% → 98.2%**。两者数值一致，但不是同一口径：前者包含折叠组中已渲染但未进入首屏的结果，后者只统计与视口相交的结果。
- 既有内容 44 条：默认 DOM 已渲染 Top-1 **56.8% → 86.4%**；Top-3 **81.8% → 90.9%**；Top-5 **90.9% → 97.7%**；Internal Top-1 为 **86.4%**，旧 UI 口径 Top-1 为 **56.8%**。
- 论文标题 6 条：默认 DOM 已渲染 Top-1 **0% → 83.3%**；Top-3 **16.7% → 83.3%**；Top-5 **33.3% → 83.3%**。
- 9 条精确文章标题：Top-1/3/5 均 **100%**，与基线一致。
- 12 条技术入口：series / route / lab 三组 Top-1/3/5 均 **100%**，不退化。
- 2 条无结果查询：**2/2** 通过；默认、视口与展开重复计数均为 **0**。
- 排名变化：**13 条提升 / 4 条退步 / 41 条不变**。4 条退步均未丢失 Top-1；q38 从第 3 退到第 4，跨出 Top-3；q39 从第 8 退到第 9，跨出 Top-5，并在默认视口首屏不可见。原因逐条见第 6 节。
- 既有 `search-discovery` 73 项全部保留；M3C-1 新增专项 `search-best-match` **38/38 PASS**，M3C1-R 后为 **47/47 PASS**；M3C1-R 定向 7 套 **341/341 PASS**。
- M3C-1 正式全量：**106/106 PASS**，FAIL 0 / SKIP 0 / BLOCKED 0（1361.5s）；M3C1-R 本地不重复 106 套，由最终提交 CI 完成。

### 1.1 M3C1-R 收尾结论

本轮只修两个展示层契约问题，没有改评分、加分、别名归一化或任何冻结期望值。

- **D1 技术入口真实去重**：被提升的技术入口在原面板不再生成第二个 `<a href>`，改为 `div.search-discovery-promoted`（`role="note"`），无 `href` / `data-href` / `tabindex` / `aria-hidden` / `data-search-result`，内部也没有任何可点击或可聚焦元素。测试以真实 Chromium 断言「结果区只有一个可点击入口」，不再靠 `data-search-result` 数量证明去重；同时验证数量守恒 `面板可点击入口 + 指路文本 = 技术入口总数`、≤4 条上限，以及 ↓ 键盘跳过指路文本。
- **D2 匹配原因准确性**：`searchBestMatchReason()` 改为完全由最终 `score` 的 `rank + band` 生成解释，不再读取 `matchedFields` / `aliasFields` 猜测。三个反例均通过：字面完全匹配 + 其他标题字段别名 →「标题完全匹配」；字面前缀匹配 + 其他标题字段别名 →「标题前缀匹配」；真正别名前缀 →「等价术语命中标题」。
- **指标不退化**：以 `193f56c` 为 M3C1-R 整改前基线、当前工作区为整改后，58 条冻结查询三种 DOM 口径逐条差异 **0**，默认/视口/展开 Top-1/3/5 均保持 **89.3% / 92.9% / 98.2%**；Internal 逐条差异 **0**；无结果 **2/2**；重复计数 **0**；无任何已渲染目标丢失。唯一视口首屏未出现的仍是 q39「ORB-SLAM3」，与整改前相同。
- **定向回归**：`search-best-match 47/47`、`search-discovery 73/73`、`search-interaction 56/56`、`test41 44/44`、`sw-consistency 37/37`、`sw-upgrade 25/25`、`performance-accessibility 59/59`，合计 **7 套 341/341 PASS**。

## 2. 基线与范围

开发前执行 `git fetch origin`，确认：

- PR #61 已合并，merge commit 为 `8716301f2d9d1dc2b42f19933df68dc86edc27c8`，第一父提交为 `8949888`（M3A #60）。
- 最新 GitHub Pages 构建对应 `8716301`，状态 `built`。
- 从 `origin/main` 创建 `feature/search-best-match-presentation`，起点即 `8716301`。

本轮范围严格限定为搜索展示层：

- 不修改搜索评分、术语表、别名归一化、匹配等级。
- 不建第二套索引，不重新搜索，不引入向量搜索或大模型搜索。
- 不新增文章 / 论文，不修改内容规模、稳定 ID、旧 hash 路由、静态 SEO、知识中心个人数据。
- 不修改 UI 分组顺序；技术入口、文章、课程、论文、学习资料五组顺序保持原样。
- 不执行 M3C-2、M3C-3、M4、Content-R7。

## 3. 实现

### 3.1 数据流

`buildGlobalSearchHtml()` 内：

1. `collectSearchResults(q)` 得到四类 `groups` 与技术导航 `discovery`，行为与 M3B 完全一致。
2. `collectSearchCandidates(bundle)` 合并 `post / course / paper / material / series / route / lab`，用 `type + '\u0000' + id` 去重。
3. `candidates.sort(compareSearchResults)` 复用既有统一排序；只取 `SEARCH_BEST_MATCH_LIMIT = 1` 条。
4. 资格校验通过后渲染 `<section data-best-match="1" aria-label="最佳匹配">`。
5. 原 `renderSearchGroup()` 接收最佳匹配 key，按 `type + id` 从分组移除；技术入口面板接收同一 key，避免重复结果卡片。

没有新增第二套搜索、索引或评分函数。

### 3.2 最佳匹配资格

统一、可解释、可测试的资格链：

- 只在 `_searchFilterType === 'all'` 且 `_searchSort === 'relevance'` 时考虑。
- `bundle.incomplete` 时降级：部分数据源加载失败 / 仍在加载，不展示。
- `bundle.discoveryState !== 'ready'` 时降级：技术导航索引未就绪，不展示。
- 候选按既有 `compareSearchResults` 排序，只取全局第 1。
- 高置信度要求：`score // 1000 >= SEARCH_RANK.TITLE_PARTIAL`（rank ≥ 4），且存在非 `related` 的 `title` / `code` 字段。
- 低置信度、仅 related 召回、或全局首位不满足条件时返回 `none`，不拿第二名冒充最佳匹配。
- 匹配原因只使用既有证据：标题字段存在别名时显示「等价术语命中标题」，否则按等级显示「标题完全匹配 / 标题前缀匹配 / 标题片段匹配」。

因此最佳匹配不会把仅靠相关概念召回的结果包装成高置信度结果，也不会在局部数据上冒充全局最优。

### 3.3 去重、数量与空分组

- 去重键：`type + '\u0000' + id`，不是标题。
- 被提升结果从原分组移除；分组标题显示 `显示 X / 共 remaining`，X 与 remaining 都按移除后的集合计算。
- 总数文案仍使用 `bundle.total`，提升前后「找到 N 条」不变。
- 单组唯一结果被提升后，该分组不渲染，不产生空白标题或空列表。
- 技术入口被提升时，原面板保留一个**真正不可交互**的指路文本 `div.search-discovery-promoted`（`role="note"`、`data-search-promoted="1"`）：没有 `href` / `data-href` / `tabindex` / `aria-hidden` / `data-search-result`，内部没有链接、按钮或可聚焦元素，只显示「已在最佳匹配中展示 · 见页面顶部 / ↑ 置顶」。它保持面板顺序与「技术入口总数」的可解释性，但不是第二个结果入口，也不进入键盘序列；不能再用 `tabindex="-1"` 或 `aria-hidden` 掩盖一个仍可点击的重复链接。
- 取消最佳匹配（切分类、切非相关性排序）时，原分组重新使用完整 `bundle.groups` 渲染，不丢结果。

### 3.4 降级

- 数据源加载中：`仍有数据源正在加载，最佳匹配暂不展示，避免用局部结果冒充全局最优。`
- 数据源失败：`部分数据源加载失败，最佳匹配暂不展示……可先重试失败的数据源。`
- 技术导航未就绪：`技术导航索引尚未就绪，最佳匹配暂不展示；文章、课程、论文与学习资料搜索不受影响。`

降级提示使用 `role="status"`，不阻塞其余结果；没有最佳匹配时不渲染空 section。

### 3.5 展示与兼容

- 沿用现有视觉变量：`--color-surface`、`--color-border`、`--color-primary`、`--color-text-muted` 等。
- 桌面端、平板、390px 移动端均可用；移动端论文/课程卡片允许操作按钮换行，避免主标题被挤成逐字换行。
- 深色主题沿用现有变量，不新增主题分支。
- 最佳匹配卡片复用原 renderer，标题高亮、类型徽标、系列归属、知识中心操作按钮均保持。
- 最佳匹配是结果区第一个 `[data-search-result]`；↓ 首先选中它，第二次 ↓ 到下一个结果，不产生重复焦点。
- 恶意查询仍走既有 `escapeHtml` / `highlightMatch` 路径；本轮未新增未转义插值。

### 3.6 SW

`CACHE_VERSION` 在 M3C-1 由 `2026-12-11-3` 递增为 `2026-12-11-4`；M3C1-R 因 `js/app.js` / `css/style.css` 再次变更，按既有缓存契约递增为 **`2026-12-14-1`**。`js/app.js`、`css/style.css` 已进入预缓存。新增专项验证 Cache Storage 中存在当前版本，且离线状态下已加载搜索数据仍能展示最佳匹配。旧版本缓存清理与真实 SW 升级由既有 `browser` / `sw-consistency` / `sw-upgrade` 套件继续覆盖。

## 4. 真实 DOM 评测方法

既有 `search-eval.js` 的 UI 口径由分组逻辑推导，不是真实 DOM，也不完全体现默认折叠。M3C-1 新增 `tests/browser/search-dom-eval.js`（M3C-1 时为契约 `M3C1-DOM-1`）；M3C1-R 将其升级为 **`M3C1-DOM-2`**，把「已渲染顺序」与「视口首屏可见顺序」明确拆开：

1. 读取 `docs/maintenance/m3b-search-discovery/search-eval-set.json` 的 58 条冻结查询（44 条既有内容 + 12 条技术入口 + 2 条无结果）。
2. 在真实 Chromium（1280×900）逐条输入，等待 `data-query` 与 5/5 数据源就绪。
3. 每次测量前 `window.scrollTo(0, 0)`，排除上一条查询遗留的滚动位置。
4. 读取三种口径：
   - **默认已渲染**：默认状态下 `getClientRects().length > 0` 的 `[data-search-result]` 顺序；包含折叠组首段已渲染项，**不代表视口首屏**。
   - **默认视口首屏可见**：默认状态下结果卡片矩形与 1280×900 视口相交（`bottom > 0 && top < innerHeight`）的顺序；折叠未渲染项不会出现。
   - **全部展开已渲染**：点击所有 `[data-search-expand]` 后的已渲染顺序。
5. 用 `data-result-type + data-result-id` 识别目标；基线没有新属性时回退到统一 `targetUrl`。
6. 最佳匹配区与原分组按 `type + 稳定 ID` 只计一次；同时记录重复计数。
7. 空结果查询单独统计；三种口径分别记录目标是否展示、排名与首屏未出现情况。

M3C1-R 的整改前基线是独立 worktree `C:\Users\13392\AppData\Local\Temp\m3c1r-base`（detached at `193f56c`，即 PR #62 最终提交），整改后在当前工作区运行。两次使用相同契约、视口、查询、滚动位置与识别方式；M3C-1 历史数据（`8716301 → 0fbe492`，DOM-1）单独保留，不与 M3C1-R 混算。

## 5. 指标

### 5.1 M3C-1 历史口径（8716301 → 0fbe492，DOM-1）

| 口径 | 整改前 Top-1 | 整改后 Top-1 | 整改前 Top-3 | 整改后 Top-3 | 整改前 Top-5 | 整改后 Top-5 |
|---|---:|---:|---:|---:|---:|---:|
| Internal（n=56） | 89.3% | 89.3% | 98.2% | 98.2% | 100% | 100% |
| 旧 UI 推导（n=56） | 66.1% | 66.1% | 85.7% | 85.7% | 92.9% | 92.9% |
| 默认 DOM 已渲染（非视口首屏，n=56） | 66.1% | **89.3%** | 85.7% | **92.9%** | 92.9% | **98.2%** |

Internal 与旧 UI 口径逐条完全一致，说明 M3C-1 没有通过改评分或改分组顺序提升指标；提升全部来自默认 DOM 已渲染展示层。`legacy` 口径（n=58，含无结果查询）保持 **89.7% / 98.3% / 100%**。该历史表没有视口首屏口径，不能把这里的「默认 DOM」当作「用户首屏一定可见」。

### 5.1A M3C1-R 同口径复核（193f56c → 当前，DOM-2）

| 口径（n=56） | 整改前 Top-1 | 整改后 Top-1 | 整改前 Top-3 | 整改后 Top-3 | 整改前 Top-5 | 整改后 Top-5 |
|---|---:|---:|---:|---:|---:|---:|
| Internal | 89.3% | 89.3% | 98.2% | 98.2% | 100% | 100% |
| 默认 DOM 已渲染（非视口首屏） | 89.3% | 89.3% | 92.9% | 92.9% | 98.2% | 98.2% |
| 默认视口首屏可见 | 89.3% | 89.3% | 92.9% | 92.9% | 98.2% | 98.2% |
| 全部展开已渲染 | 89.3% | 89.3% | 92.9% | 92.9% | 98.2% | 98.2% |

58 条逐条 `defaultRank / viewportRank / expandedRank / 展示状态` 差异 **0**；无结果 **2/2**；三种口径重复计数均为 **0**；已渲染目标丢失 **0**。默认视口首屏未出现的目标仅 **q39「ORB-SLAM3」1 条**，整改前后相同：其论文目标默认排名第 9，落在首屏之外，但展开后仍存在于 DOM，不属于目标丢失。

### 5.2 分类口径

| 分类 | n | 默认 DOM 已渲染 Top-1 前 → 后 | Top-3 前 → 后 | Top-5 前 → 后 |
|---|---:|---:|---:|---:|
| 精确文章标题 | 9 | 100% → 100% | 100% → 100% | 100% → 100% |
| 文章标题片段 | 6 | 66.7% → 83.3% | 100% → 100% | 100% → 100% |
| 中文术语 | 6 | 50% → 100% | 100% → 100% | 100% → 100% |
| 英文术语 | 4 | 25% → 75% | 75% → 75% | 100% → 100% |
| 缩写 | 8 | 50% → 75% | 75% → 87.5% | 100% → 100% |
| 混合词 | 5 | 80% → 80% | 100% → 80% | 100% → 100% |
| 论文标题 | 6 | 0% → 83.3% | 16.7% → 83.3% | 33.3% → 83.3% |
| 技术系列 | 5 | 100% → 100% | 100% → 100% | 100% → 100% |
| 学习路线 | 3 | 100% → 100% | 100% → 100% | 100% → 100% |
| 实验室 | 4 | 100% → 100% | 100% → 100% | 100% → 100% |

`混合词` 的 Top-3 从 100% 降到 80%，对应 q38「离线 RL」从第 3 退到第 4；总体 Top-3 仍从 85.7% 提升到 92.9%。该退步未被隐藏，见第 6 节。

### 5.3 验收分段

| 分段 | n | 默认 DOM 已渲染 Top-1 前 → 后 | Top-3 前 → 后 | Top-5 前 → 后 |
|---|---:|---:|---:|---:|
| 既有内容 | 44 | **56.8% → 86.4%** | 81.8% → 90.9% | 90.9% → 97.7% |
| 新增技术入口 | 12 | 100% → 100% | 100% → 100% | 100% → 100% |
| 无结果查询 | 2 | 2/2 通过 | — | — |

- 既有内容 Internal Top-1 为 **86.4%**（38/44），旧 UI 口径 Top-1 为 **56.8%**（25/44），与 M3B 收尾口径一致。
- 9 条精确文章标题全部保持 Top-1。
- 12 条技术入口全部保持 Top-1，且技术入口面板仍保持最多 4 条与真实跳转。
- 两条无结果查询仍为空，不硬凑最佳匹配。

## 6. 排名变化与退步原因

默认 DOM 已渲染排名逐条对照（非视口首屏，`search-dom-rank-changes.csv`）：

- 提升 13 条
- 退步 4 条
- 不变 41 条

### 6.1 提升 13 条

| 查询 | 分类 | 前 → 后 |
|---|---|---:|
| 数字孪生 | 文章标题片段 | 2 → 1 |
| 具身智能 | 中文术语 | 3 → 1 |
| 轨迹规划 | 中文术语 | 2 → 1 |
| 力控 | 中文术语 | 2 → 1 |
| MoveIt 2 | 英文术语 | 2 → 1 |
| Nav2 | 英文术语 | 2 → 1 |
| VLA | 缩写 | 4 → 1 |
| PLC | 缩写 | 2 → 1 |
| OpenVLA | 论文标题 | 7 → 1 |
| SmolVLA | 论文标题 | 7 → 1 |
| GraspNet-1Billion | 论文标题 | 4 → 1 |
| VGGT-SLAM | 论文标题 | 7 → 1 |
| Diffusion Policy Visuomotor | 论文标题 | 2 → 1 |

论文标题提升最明显：6 条中 5 条进入 Top-1，OpenVLA / SmolVLA / VGGT-SLAM 从第 7 直接到第 1。

### 6.2 退步 4 条

| 查询 | 分类 | 前 → 后 | 原因 |
|---|---|---:|---|
| 抓取检测 | 文章标题片段 | 2 → 3 | 全局首位是课程《GRCNN-抓取检测》，被提升为最佳匹配；期望文章内部第 2，最佳匹配移除课程后，技术入口系列排在文章之前。 |
| MPC | 缩写 | 2 → 3 | 全局首位是论文《Constrained model predictive control...》（等价术语标题，4362），被提升为最佳匹配；期望文章内部第 2，最佳匹配移除论文后仍排在技术入口系列之后。 |
| 离线 RL | 混合词 | 3 → 4 | 全局首位是论文 IQL（5300，等价术语标题），被提升为最佳匹配；期望文章内部第 2，移除 IQL 后技术入口序列与文章顺序使目标退到第 4，跨出 Top-3。 |
| ORB-SLAM3 | 论文标题 | 8 → 9 | 全局首位是文章《ORB-SLAM3 + VINS-Mono...》，被提升为最佳匹配；期望论文内部第 2，但论文分组整体排在全部文章分组之后，目标仍在第 9。 |

这 4 条退步均来自“把既有内部首位提前展示”的展示层行为，不是评分变化；4 条在整改前也都不在 Top-1，因此没有丢失 Top-1。q38「离线 RL」从第 3 退到第 4，跨出 Top-3；**q39「ORB-SLAM3」从第 8 退到第 9，已跨出 Top-5**，并在默认视口首屏不可见。两者都不是目标丢失：展开后仍能在 DOM 中找到对应结果；q39 是论文分组整体排在全部文章分组之后的展示结构个例，M3C1-R 未扩大范围处理。

### 6.3 不变 41 条

包括 9 条精确文章标题、全部 12 条技术入口、以及多数原本已在 Top-1 的查询。未修改任何冻结期望值，也未删除失败查询。

## 7. 交互、视觉与兼容

新增专项 `search-best-match.spec.js` 在 M3C-1 为 **38 项**，M3C1-R 增至 **47 项**。覆盖：

- 七类候选：post / course / paper / material / series / route / lab 均可正确成为最佳匹配。
- 高置信度与低置信度：低置信度、仅 related 召回不包装；数据源未就绪明确降级。
- 去重与数量守恒：type + ID 唯一；被提升结果不在原分组重复；总数文案不变；单组唯一提升后无空白分组。
- 展开/折叠：默认 6 条、剩余 13 条时展开 7 条，按钮文案与 `aria-expanded` 同步，收起回 6 条。
- 分类/排序：文章分类、标题排序、日期排序隐藏最佳匹配；回「全部 + 相关性」恢复；原结果回到分组。
- 键盘：↓ 首先选中最佳匹配，第二次 ↓ 到下一个结果；`aria-activedescendant` 同步；Enter 打开真实深链接；无重复焦点。
- 返回恢复：浏览器返回搜索结果后查询值与最佳匹配恢复。
- 快速输入：连续查询只保留最终查询，不残留旧最佳匹配。
- 异步加载：`papers.js` 延迟时先降级，5/5 就绪后补全。
- 数据源失败：`papers.js` 500 时最佳匹配降级，文章结果仍可用。
- 移动端：390px 可见、无横向溢出、头部换行、论文卡片正常换行。
- 深色主题：深色背景 `rgb(26, 29, 35)`，非白底。
- XSS：恶意查询不创建元素、不执行脚本、文本转义。
- 技术入口上限：面板 ≤4 条，保留「浏览全部技术导航」。
- D1 技术入口真实去重：被提升入口在 `[data-search-root]` 内只有一个可点击入口；指路条为 `DIV[role=note]`，无 `href` / `data-href` / `tabindex` / `aria-hidden` / `data-search-result`，内部 0 个可交互元素；面板可点击入口 + 指路条 = 技术入口总数；键盘 ↓ 首个选中最佳匹配，指路条不进入 `.search-result-active`，第二次 ↓ 不重复。
- D2 匹配原因准确性：字面完全匹配 + 其他标题字段别名 →「标题完全匹配」；字面前缀匹配 + 其他标题字段别名 →「标题前缀匹配」；真正别名前缀 →「等价术语命中标题」；真实 MPC 论文仍按最终 `rank + band` 解释为「等价术语命中标题」。
- SW / 离线：缓存版本 `2026-12-14-1`，app.js / style.css 已缓存；离线仍展示最佳匹配。

截图：

- 桌面最佳匹配：`evidence/desktop-best-match-1280.png`
- 技术入口去重与指路文本：`evidence/desktop-route-promoted-note-1280.png`
- 390px 移动端：`evidence/mobile-best-match-390.png`
- 深色主题：`evidence/dark-best-match-1280.png`
- 论文查询整改前：`evidence/paper-openvla-before-1280.png`
- 论文查询整改后：`evidence/paper-openvla-after-1280.png`

论文 OpenVLA：整改前只能看到文章分组，论文目标排在第 7；整改后论文作为最佳匹配出现在顶部，标题高亮「OpenVLA」，原文章分组仍从第 1 条开始、仍为 11 条；被提升的论文不在论文分组重复。

## 8. 测试

### 8.1 M3C-1 受影响套件（历史，代码冻结前）

`python scripts/run_tests.py --only search-discovery search-best-match search-ux search-interaction browser sw-consistency sw-upgrade performance-accessibility`

| 套件 | 结果 |
|---|---|
| browser | 37/37 PASS |
| sw-consistency | 37/37 PASS |
| sw-upgrade | 25/25 PASS |
| search-ux | 30/30 PASS |
| search-interaction | 56/56 PASS |
| search-discovery | 73/73 PASS |
| search-best-match | 38/38 PASS |
| performance-accessibility | 59/59 PASS |
| **合计** | **8 套 355/355 PASS，FAIL 0 / SKIP 0 / BLOCKED 0** |

既有 `search-discovery` 的 D4/D5/D6 评分契约、AGV/RGV、IQL/CQL、ROS2 全半角契约全部保留。`search-interaction` 仅将文章卡片计数与顺序断言收窄到 `.article-list` 内，以反映“最佳匹配不在原分组重复”的新展示契约；分组 6 条上限、排序复用、键盘与深链断言未放宽。

全量前预跑还暴露 `test41` 的同类旧计数假设：它把最佳匹配文章也算进文章组，导致 C1/C3/C5/C7 期望 9/3/6 失真。已将 `test41` 的折叠计数收窄到 `.article-list`，并按“原组总数减 1 条被提升结果”计算剩余数量；6 条默认上限、展开/折叠和搜索计算不截断的契约保持不变，`test41` **44/44 PASS**。

### 8.1A M3C1-R 定向回归（D1 / D2）

`python scripts/run_tests.py --only search-best-match search-discovery search-interaction test41_search_filters performance-accessibility sw-consistency sw-upgrade --report docs/maintenance/m3c1-search-best-match/targeted-tests-m3c1r.md --json docs/maintenance/m3c1-search-best-match/targeted-tests-m3c1r.json`

| 套件 | 结果 |
|---|---|
| search-best-match | 47/47 PASS |
| search-discovery | 73/73 PASS |
| search-interaction | 56/56 PASS |
| test41 | 44/44 PASS |
| performance-accessibility | 59/59 PASS |
| sw-consistency | 37/37 PASS |
| sw-upgrade | 25/25 PASS |
| **合计** | **7 套 341/341 PASS，FAIL 0 / SKIP 0 / BLOCKED 0，总耗时 268.2s** |

`search-best-match` 新增 D19–D22（原因准确性三反例 + 真实论文原因）、D23–D27（单入口去重、指路条不可交互、数量守恒、键盘跳过指路文本）；D17/D18 同步改为同时识别最佳匹配区与原面板。`search-discovery` 的 B5/B6/B25 改为跨「最佳匹配 + 原面板」识别被提升入口，不依赖旧链接结构；B29 缓存版本断言同步为 `2026-12-14-1`。

### 8.2 新增专项

`node tests/browser/search-best-match.spec.js`：M3C-1 **38/38 PASS**；M3C1-R **47/47 PASS**（新增 D19–D27）。

### 8.3 M3C-1 正式全量（历史）

代码冻结后执行最终一次：

`python scripts/run_tests.py --report docs/maintenance/m3c1-search-best-match/full-regression.md --json docs/maintenance/m3c1-search-best-match/full-regression.json`

结果：**106/106 PASS，FAIL 0 / SKIP 0 / BLOCKED 0**，总耗时 **1361.5s**。

- `search-best-match`：38/38 PASS，48.9s。
- `search-discovery`：73/73 PASS。
- `search-interaction`：56/56 PASS。
- `test41`：44/44 PASS。
- 内容规模、静态 SEO、SW、技术导航、知识中心与 90 篇文章渲染相关套件全部 PASS。

完整逐套结果见 `full-regression.md` / `full-regression.json`。

首轮全量预跑曾因 `test41` 的旧计数假设得到 105/106；修正测试口径后，最终正式全量为 106/106。该修正只改测试对“最佳匹配不在原分组重复”的计数方式，没有修改搜索实现、评分、冻结查询期望值或 6 条折叠契约。

按 M3C1-R 约束，本轮本地不重复执行 106 套全量，只跑 7 套定向回归（341/341 PASS）；最终 106 套正式回归由提交后的 GitHub CI 完成，结果记录在第 12 节。

## 9. 性能与模型消耗

### 9.1 构建耗时

同一台机器、同一 Chromium、1280×900，5 条代表查询各 15 次，取中位数（毫秒）：

| 查询 | collect 前 → 后 | build 前 → 后 | build 变化 |
|---|---:|---:|---:|
| 机器人运动规划与控制技术全景 | 1.30 → 1.20 | 1.10 → 1.20 | +0.10ms（+9.1%） |
| MPC | 1.30 → 1.40 | 1.40 → 1.50 | +0.10ms（+7.1%） |
| AGV RGV | 5.30 → 5.40 | 5.60 → 5.10 | -0.50ms（-8.9%） |
| OpenVLA | 1.20 → 1.20 | 1.30 → 1.30 | 0 |
| 机器人 | 1.90 → 2.00 | 2.00 → 2.10 | +0.10ms（+5.0%） |

最佳匹配增加的主要是一次候选合并与一次既有比较排序，绝对增量不超过 0.1ms（AGV RGV 反而下降）；未观察到明显构建耗时回归。数据详见 `evidence/performance.json`。

### 9.1A M3C1-R 构建耗时复核（193f56c → 当前）

同一环境、同一 Chromium、1280×900，5 条代表查询各 15 次，取 build 中位数（毫秒）：

| 查询 | 整改前 | 整改后 | 变化 |
|---|---:|---:|---:|
| 机器人运动规划与控制技术全景 | 1.20 | 1.30 | +0.10ms |
| MPC | 1.50 | 1.50 | 0 |
| AGV RGV | 5.30 | 5.20 | -0.10ms |
| OpenVLA | 1.30 | 1.30 | 0 |
| 路线 | 1.00 | 1.10 | +0.10ms |

D1 只是把被提升入口的渲染分支从链接换成提示文本，D2 只对单条最佳匹配计算一次原因字符串；绝对增量不超过 0.1ms，未观察到构建耗时回归。数据详见 `evidence/performance-m3c1r.json`。

### 9.2 运行时与开发期消耗

- 运行时搜索：**0 次模型调用、0 次向量检索、0 次外部 API**；最佳匹配完全由前端既有结果计算。
- 开发期模型：按任务推荐使用 DeepSeek V4.1 Flash。
- 当前执行环境未暴露 token usage 字段，因此不填写虚构的 token 数；测试与评测次数、套件耗时均记录在 `targeted-tests.json`、`full-regression.json`。

## 10. 范围核对

| 约束 | 状态 |
|---|---|
| 90 篇文章 | 未新增 / 未删除；全量 content 检查复核 |
| 212 篇论文 | 未新增 / 未删除；全量 content 检查复核 |
| 447 个图谱节点 | 未修改 |
| 90 个静态页 | 未修改 |
| 107 条 sitemap | 未修改 |
| 既有搜索评分 / 别名契约 | 逐条 internal 差异 0；search-discovery 73/73 |
| D1 技术入口去重 | 被提升入口只保留 1 个可点击入口；原面板提示文本 `DIV[role=note]` 不可点击、不可聚焦；数量守恒；≤4 条上限 |
| D2 原因准确性 | 只按最终 `score` 的 `rank + band` 解释；不改评分、加分、别名或匹配等级；三反例 + 真实 MPC 论文通过 |
| 58 条冻结查询与期望值 | 未修改；三种 DOM 口径逐条差异 0；Internal 逐条差异 0 |
| 原有知识中心和个人记录 | 未修改数据层；performance-accessibility / knowledge 套件覆盖 |
| 稳定 ID、旧 hash 路由、静态 SEO | 未修改 |
| UI 分组顺序 | 未修改；只在结果区顶部新增最佳匹配 section |
| M3C-2 / M3C-3 / M4 / Content-R7 | 未执行 |
| 新框架 / 向量 / 大模型搜索 | 未引入 |
| 自动合并 / 推 main / 改 Pages | 未执行 |

## 11. 交付物

- `docs/maintenance/M3C1_SEARCH_BEST_MATCH_REPORT.md`（本文件）
- `docs/maintenance/M3C1_SEARCH_BEST_MATCH_TEST_MATRIX.csv`
- `docs/maintenance/m3c1-search-best-match/search-eval-before.json`
- `docs/maintenance/m3c1-search-best-match/search-eval-after.json`
- `docs/maintenance/m3c1-search-best-match/search-eval-before-m3c1r.json`
- `docs/maintenance/m3c1-search-best-match/search-eval-after-m3c1r.json`
- `docs/maintenance/m3c1-search-best-match/search-dom-before.json`
- `docs/maintenance/m3c1-search-best-match/search-dom-after.json`
- `docs/maintenance/m3c1-search-best-match/search-dom-before-m3c1r.json`
- `docs/maintenance/m3c1-search-best-match/search-dom-after-m3c1r.json`
- `docs/maintenance/m3c1-search-best-match/search-dom-summary.json`
- `docs/maintenance/m3c1-search-best-match/search-dom-summary-m3c1r.json`
- `docs/maintenance/m3c1-search-best-match/search-dom-rank-changes.csv`
- `docs/maintenance/m3c1-search-best-match/search-dom-rank-changes-m3c1r.csv`
- `docs/maintenance/m3c1-search-best-match/targeted-tests.md` / `.json` / `.log`
- `docs/maintenance/m3c1-search-best-match/targeted-tests-m3c1r.md` / `.json`
- `docs/maintenance/m3c1-search-best-match/full-regression.md` / `.json` / `.log`
- `docs/maintenance/m3c1-search-best-match/evidence/performance.json`
- `docs/maintenance/m3c1-search-best-match/evidence/performance-m3c1r.json`
- `docs/maintenance/m3c1-search-best-match/evidence/desktop-best-match-1280.png`
- `docs/maintenance/m3c1-search-best-match/evidence/desktop-route-promoted-note-1280.png`
- `docs/maintenance/m3c1-search-best-match/evidence/mobile-best-match-390.png`
- `docs/maintenance/m3c1-search-best-match/evidence/dark-best-match-1280.png`
- `docs/maintenance/m3c1-search-best-match/evidence/paper-openvla-before-1280.png`
- `docs/maintenance/m3c1-search-best-match/evidence/paper-openvla-after-1280.png`
- 变更文件：`js/app.js`、`css/style.css`、`sw.js`、`tests/browser/search-best-match.spec.js`、`tests/browser/search-dom-eval.js`、`tests/browser/search-discovery.spec.js`、`tests/browser/search-interaction.spec.js`、`tests/test41_search_filters.js`、`scripts/run_tests.py`
- `tests/browser/search-best-match.spec.js`（新增专项，注册为第 106 套）
- `tests/browser/search-dom-eval.js`（真实 DOM 评测器，M3C1-R 契约为 `M3C1-DOM-2`）

## 12. PR 与 CI

### 12.1 M3C-1（历史）

- PR：[#62](https://github.com/EricZhao666/blog/pull/62)，base `main`，head `feature/search-best-match-presentation`。
- 代码提交：`0fbe492a8863f5a9249513953cca828855d8a09c`。
- push tests：success（run [48741840266](https://github.com/EricZhao666/blog/actions/runs/48741840266)）。
- PR tests：success（run [48741900907](https://github.com/EricZhao666/blog/actions/runs/48741900907)）。
- content-gate：success（run [48741901025](https://github.com/EricZhao666/blog/actions/runs/48741901025)）。
- 106 套正式全量：106/106 PASS。

### 12.2 M3C1-R（本轮）

- 整改前基线：`193f56c24b32014f4bd9e0aa75e120520ee206be`（M3C-1 最终文档提交）。
- 代码与测试提交：`15bb023c15bee426f4262a629317d5f74b50ffc3`。
- push tests：[49197559345](https://github.com/EricZhao666/blog/actions/runs/49197559345)，success（18m53s，106/106 PASS / FAIL 0 / SKIP 0 / BLOCKED 0，1064.8s）。
- PR tests：[49197562456](https://github.com/EricZhao666/blog/actions/runs/49197562456)，success（18m39s）。
- content-gate：[49197562416](https://github.com/EricZhao666/blog/actions/runs/49197562416)，success（12s）。
- 代码提交 CI 全绿后，再提交本报告、测试矩阵与评测证据（文档提交），由最终提交 CI 完成 106 套正式回归复核。
- 未自动合并、未直接推 `main`、未修改 Pages 配置；等待独立审查与人工合并。
