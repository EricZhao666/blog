# M4B-2 运行时性能、渲染效率与大规模内容扩展优化报告

## 0. 基线与结论摘要

- 仓库：`D:/workfunny/blog`
- 基线提交：`39ffbd379fe7606e577fd3758639b38e611f9131`（M4B-1 合并提交，PR #67 已合并）
- 分支：`perf/runtime-rendering-scalability`
- 正式回归基线：110 套 → 新增 `runtime-scalability` 1 套 = **111 套**
- 内容基线（保持不变）：90 篇文章、212 篇论文、447 个图谱节点、90 个静态文章页、107 条 sitemap
- 冻结 58 条搜索评测：internal / UI / legacy / DOM 三视图（默认/视口/展开）排名与结果键**逐条完全一致，0 退步**
- M4B-1 契约：49 项 `initial-load-performance` 断言全部保留并通过（首屏 JS 639,599B ≤ 640,000B）；按需加载、SW 预热、离线契约保持
- 最终状态：见 PR 与 CI 证据（`docs/maintenance/m4b2-runtime/ci-status.json`），交付状态 `M4B2_PR_READY`

### 建议目标达成情况

| 目标 | 实测结果 | 判定 |
| --- | --- | --- |
| 当前规模首屏主线程执行耗时改善 15%–30% | `TaskDuration` 280.72 → 198.97ms（**-29.1%**）；`LayoutDuration` -31.8%，`RecalcStyleDuration` -22.0%，TBT 104 → 2ms（-98.1%），LCP 292 → 188ms（-35.6%） | 达成 |
| 300 篇规模首页渲染耗时改善 ≥25% | 合成 B 规模：DOM 更新 9.8 → 7.2ms（**-26.5%**）；`renderHome` HTML 拼装 1.1 → 0.5ms（-54.5%）；Layout 24.2 → 1.0ms（-95.9%，离屏卡片延迟布局） | 达成 |
| 大规模搜索纯计算改善 20%–40% | C 规模冷计算：SLAM 14.4 → 10.4ms（**-27.8%**）、机器人 控制 12.7 → 8.6ms（**-32.3%**）、合成压力测试 5.3 → 2.0ms（-62.3%）、Kalman 6.8 → 3.8ms（-44.1%）、重复关键词 8.7 → 5.3ms（-39.1%）；结果缓存命中 warm 0.5ms | 达成 |
| 大规模图谱交互与重复计算改善 ≥25% | C 规模：模型构建 5217 → 403ms（**-92.3%**）、选中 100.4 → 0.9ms（-99.1%）、筛选 21.3 → 10.4ms（-51.2%）、搜索 84.4 → 2.1ms（-97.5%）、缩放 74.5 → 32.0ms（-57.0%）、列表 110.4 → 79.0ms（-28.4%） | 达成 |
| CSS 阻塞成本可测量改善 | Style Recalc 11.31 → 8.82ms（-22.0%），Trace Style 18.79 → 14.18ms（-24.5%）、Layout 222.7 → 153.87ms（-30.9%）、Paint 13.8 → 6.63ms（-52.0%）；静态删除 16 条确认未引用规则（-1518B） | 达成 |
| 不出现持续性的路由资源泄漏 | 预热后 50 轮循环：事件监听器 988 → 988 → 988，CDP Nodes 10727 → 10753 → 10753，live DOM 2561 → 2573 → 2573，堆内存 25→50 轮 +961KB（合理缓存+GC 波动），未决请求 0 | 达成 |
| M4B-1 主要收益不得明显退步 | 49/49 断言通过；首屏 `ScriptDuration` 20.31 → 18.84ms（-7.2%），Trace `jsParseCompile` 1.04 → 0.99ms，`jsEvaluate` 21.53 → 14.84ms（-31.1%），首屏 JS 639,599B ≤ 640,000B | 达成 |

> 说明：任务允许按第一阶段实测调整目标。实际测量表明 `app.js` 体积/解析不是首屏主线程瓶颈（见 §2），因此未拆分 `app.js`；首屏主要成本是 90 张卡片的 Style/Layout/Paint，通过浏览器原生 `content-visibility` 与保守 CSS 清理获得改善。

---

## 1. 测量方法与环境

- 运行环境：Windows + Node v22.23.5 + Playwright 真实 Chromium（本地 `PW_CHANNEL=chrome`，CI `chromium`）；固定视口 1440×900；本地测试服务器 `Cache-Control: no-store`、无压缩；首页性能场景阻断 Service Worker（`serviceWorkers: 'block'`）以测纯运行时；SW/离线场景单独开启 SW。
- 复用 M4B-1 测量工具链，新增 `tests/perf/m4b2-measure.js` 作为 M4B-2 统一入口（不重复建设框架）：
  - `--suite runtime --phase baseline|optimized --repeat 5 --trace-scenarios home,search,graph`
  - `--suite scalability --phase baseline|optimized --scales A,B,C`
  - 输出：`runtime-{phase}.json`、`scalability-{phase}.json`、`traces/{,optimized}/*.trace.json.gz`、`*.cpuprofile.json.gz`
- 指标口径：
  - **网络等待**：Trace 主线程 `networkWaitMs` / 资源 timing；场景级 wall 时间与 LCP。
  - **JS 解析/编译**：Trace `jsParseCompile`；**JS 执行**：Trace `jsEvaluate` + CPU Profile 自耗时 + `Performance.getMetrics().ScriptDuration`。
  - **搜索纯计算**：在页面内直接计时 `collectSearchResults` / `buildGlobalSearchHtml`；**冷/热分离**：cold 每次迭代前 `_searchResultCache.clear()`（等价于基线无缓存口径），warm 为结果缓存命中；warm 另测重复输入复用。
  - **Style Recalculation / Layout / Paint / DOM 更新**：`Performance.getMetrics`（`RecalcStyleDuration`、`LayoutDuration`、`TaskDuration`、`Nodes`、`JSEventListeners`、`Documents`）+ Trace 聚合事件（UpdateLayoutTree、Layout、Paint、UpdateLayerTree 等）+ `renderHome`/`domMs` 等页面内计时。
  - **GC 与内存**：`HeapProfiler.collectGarbage` 强制 GC 后采样 `JSHeapUsedSize` 与 CDP `Performance.getMetrics`；区分一次性预热、合理缓存增长与泄漏（见 §9）。
  - **Coverage**：`Profiler.startPreciseCoverage({ callCount: true, detailed: false })` 后按**最内层 range** 的 count 判定执行区间（修复“外层函数 count>0 覆盖整文件导致全部 100%”的口径问题；修正后 home JS 使用 23.8%、search 35.92%、graph 23.01%，未执行代码多为其他路由/编辑器按需功能）；**不把 Coverage 未执行代码认定为死代码**。
  - **CSS rule usage**：`DOM.enable` + `CSS.enable` + `CSS.startRuleUsageTracking`。本机 Chromium 的 `ruleUsage` 仅列出被匹配/使用的规则（home 61 条 / 10.4KB，全站 style.css 1518 条 / 206.5KB），已在原始 JSON 中标注，不能据此计算“未使用字节”；CSS 废弃规则由全仓 token 审计确认。
  - **重复与离散**：所有代表场景同环境重复 5 次，输出中位数；原始 JSON 保留每次样本数组。
- 重要测量发现：**Playwright `page.waitForSelector` / `page.$` 返回的 `ElementHandle` 会保留匹配到的 DOM 子树**，导致路由退出后 CDP `Nodes` 持续增长（假泄漏）。稳定性测试改用 `page.waitForFunction` + 页内点击，不持有 DOM 句柄；该假象在旧代码上同样可复现，已排除。

---

## 2. 第一阶段：运行时基线瓶颈清单（按实际耗时排序）

原始数据：`docs/maintenance/m4b2-runtime/runtime-baseline.json`、`traces/home.trace.json.gz`、`home.cpuprofile.json.gz`、`search.*`、`graph.*`。

| 排名 | 瓶颈 | 基线实测证据 | 占比/说明 |
| --- | --- | --- | --- |
| 1 | 首屏 90 张文章卡片的 Style/Layout/Paint | home 5 次中位：LayoutDuration 197.18ms、RecalcStyle 11.31ms、TaskDuration 280.72ms；Trace：Layout 222.7ms、Style 18.79ms、Paint 13.8ms | 主线程主要成本；离屏卡片仍同步布局/绘制 |
| 2 | 网络等待与资源加载 | Trace home：networkWait 349.64ms；search inputToResults 283ms（首次需加载搜索数据/语料）；LCP 292ms | 非 JS 执行瓶颈（优化后 Trace home networkWait 316.72ms） |
| 3 | JS 解析/编译 | Trace home：jsParseCompile 1.04ms；首屏 4 个 defer 脚本 + 路由感知早期按需加载 | 不是瓶颈 |
| 4 | JS 执行 | Trace home：jsEvaluate 21.53ms、ScriptDuration 17.76ms；CPU Profile app.js 约 4ms 级自耗时（其余为 (idle)/(program)） | 不是体积/解析问题；存在重复派生（见 #5） |
| 5 | 重复数据派生与搜索纯计算 | getAllPosts 重复排序/线性 find；搜索每次重新构建规格/归一化；A/B/C 搜索 SLAM 2.7/8.7/14.4ms | 大规模下线性增长 |
| 6 | 相关阅读全量 pair 评分 / 图谱 buildModel | A/B/C 图谱模型 111/1016/5217ms | 与内容规模超线性（全量 pair） |
| 7 | 图谱 DOM 重建与交互 | C 规模 select 100.4ms / search 84.4ms / filter 21.3ms / zoom 74.5ms / list 110.4ms；route DOM 26122 | 每次交互重建全部 SVG 节点/监听器 |
| 8 | 长文章与知识中心切换 | C 规模 knowledgeRoute 425.2ms；postSwitch long 333ms / second 79.1ms / back 135.3ms | 受列表布局/相关索引/缓存影响 |
| 9 | CSS 规则体积与重复 | 无完全重复规则；同 selector 重复声明 35 处；确认未引用 16 条（约 1.5KB）；其余样式被动态 class/其他页面/打印/深色/移动/无障碍依赖 | 原始字节下降空间有限；阻塞成本主要来自匹配数量而非文件大小 |
| 10 | 路由资源生命周期 | 旧代码在 graph/post 退出后 FinalizationRegistry 未回收；排查定位为 Playwright `ElementHandle` 保留假象 + 预热一次性模块；真实清理契约（GraphDemo.destroy、阅读工具移除、缓存上限）保持 | 见 §9 |

**结论**：`app.js` 约 506KB 不是主线程瓶颈（解析/编译约 1ms）；Coverage 未执行代码多为按需路由/编辑器功能，不作为死代码依据。

---

## 3. 第二阶段：大规模合成内容压力测试

- 工具：`tests/fixtures/synthetic-content.js`（固定种子 `0x4d344232`，mulberry32 确定性生成）；通过测试服务器 `state.files` 内存文件表提供（优先磁盘、不落盘、`no-store`），**不进入**正式文章、论文、RSS、sitemap、静态页、生产缓存或搜索索引产物。
- 规模：

| 规模 | 文章 | 论文 | 图谱节点 | 其他 |
| --- | --- | --- | --- | --- |
| A | 90 | 212 | 447 | 现有正式规模对照；explicit 418、series 90、isolated 171 |
| B | 300 | 1000 | 1500 | materials 129、courses 45、notes 14 |
| C | 500 | 2000 | 3000 | materials 429、courses 45、notes 14 |

- 合成数据包含：中英文混合标题与术语、多分类/多标签/多系列、相似标题与重复关键词、显式引用/反向链接/标签关联、孤立节点与高连接度节点、超长文章（≥60,000 字符）与短正文、多阶段学习路线、用户收藏（12）/阅读历史（30）/学习进度（10）。
- 确定性验证：同一 scale 两次生成 JSON 完全一致（RS1）；A/B/C 所有压力指标与增长曲线见 `M4B2_SCALABILITY_MATRIX.csv` 与 `scalability-{baseline,optimized}.json`。

---

## 4. 第三阶段：主线程与首屏执行优化（仅据测量证据）

1. **首页卡片缓存**：`homeCardHtml(post)` + `_homeCardCache`（上限 800，按 id/内容签名失效），`renderHome()` 复用；`renderHome` 0.3 → 0.1ms，A/B/C HTML 拼装 0.4/1.1/1.6 → 0.2/0.5/0.8ms。
2. **getAllPosts / getAllPostById**：`_allPostsCache{sig,list,byId}`，签名改为长度+首/中/末字符采样哈希；线性 `find` 全部替换为 O(1) `byId` 映射；签名对用户文章标题/摘要/正文长度/updatedAt 变更敏感（RS7.2 覆盖新增/修改/删除）。
3. **kmEnhance 批量刷新**：首页 90 张卡片的知识操作增强改为每轮只刷新一次 `getAllPosts()` 并直接读 `byId`，消除约 90 次签名重算（首轮优化 Trace 中 `_allPostsSignature` 31ms → 最终 Trace home `jsEvaluate` 14.84ms，比基线 -31.1%）。
4. **搜索规格/结果缓存**：见 §6。
5. **未拆分 app.js**：首屏 JS 解析/编译约 1ms，执行成本经局部优化后低于基线；拆分无收益且影响全局接口/动态加载/旧路由/知识库/编辑器兼容，禁止无收益大重构。
6. 全局接口、动态加载、旧路由、知识库及编辑器兼容性保持：相关 jsdom/browser 定向测试与 M4B-1 49 项断言全部通过。

---

## 5. 第四阶段：CSS 与渲染阻塞优化

- 全仓 token 审计（`html/js/sw/scripts/静态页`）确认未引用后删除 16 条规则：`.file-item-link*`、`.file-open-icon`、`.load-more-btn*`、`.learn-section`、`.learn-material-item*`、`.editor-label*`、`.series-nav-title`、`.related-title`、`.tn-route-continue-detail`；`style.css` 208,017B → 206,499B（-1,518B）。
- 保留动态 class（`.pid-chip--*`、`.pid-curve--*`、`.editor-status-*`、`.hljs-*`）、深色主题、移动端、键盘焦点、打印样式、静态文章页、实验室与错误降级样式；不引入 FOUC/布局跳变/无障碍降级。
- **content-visibility**：`.article-card { content-visibility: auto; contain-intrinsic-size: auto 200px; }`。离屏卡片延迟 Style/Layout/Paint，但保留全部 DOM 节点（浏览器查找、键盘导航、返回位置恢复、收藏状态与移动端体验不受影响；`home-experience` 32/32、`performance-accessibility` 59/59 通过）。
  - 实测：home LayoutDuration 197.18 → 134.54ms（-31.8%）、RecalcStyle 11.31 → 8.82ms（-22.0%）、Trace Paint 13.8 → 6.63ms（-52.0%）；B/C 规模首页 Layout 24.2/37.6 → 1.0/1.6ms。
  - 曾尝试对 `.home-personal` 加 `content-visibility`，导致离屏内容 `innerText` 不可见（`home-experience` H1.4 失败），已移除并复测通过。
- 非首屏路由样式继续沿用 M4B-1 的按需加载契约；未仅凭首页 Coverage 删除其他页面样式。

---

## 6. 第五阶段：搜索计算优化

保持现有算法语义、排序规则、置信度与召回范围不变（58 条冻结评测逐条验证，见 §10）。

- **预处理复用**：`buildSearchSpecs(posts)` 缓存（`_searchSpecsCache` 按 `searchDataSignature` 失效：POSTS/USER_POSTS、courses/notes/papers/materials 身份+长度+notes 哈希、dataReady、discovery、postContentState）；`searchLowerText` WeakMap 复用字段小写化结果。
- **减少重复计算**：拆分 `matchSearchFieldText` / `matchSearchTitleText`，`buildSearchResult` 直接使用 text 版本，避免同字段重复 `searchLowerText`；`buildSearchResult` 惰性分配命中数组/hits/fieldTexts（单 token 查询不再为未命中规格创建 4 个数组 + 对象）。
- **有界缓存**：`_searchResultCache` Map FIFO 上限 12，命中时更新 `query`/`sources` 元信息；重复输入/重渲染直接复用。
- **结果渲染**：`renderGlobalSearch` 输出 DOM 条数守恒（最佳匹配 + 技术入口 + 每类前 6 条精确匹配），DOM 节点数不增长。
- **过期任务隔离**：连续输入沿用现有输入防抖/结果隔离逻辑（`search-interaction` 56/56 通过）。
- **Web Worker 未采用**：C 规模冷计算最大约 10.4ms（warm 0.5ms），未达到明显阻塞阈值；Worker 的序列化开销、离线兼容与构建复杂度无收益（记录在瓶颈矩阵 B13）。
- 实测（runtime 规模 A）：SLAM 2.2 → 1.6ms（-27.3%）、机器人 控制 3.0 → 2.2ms（-26.7%）、VLA 2.0 → 1.6ms（-20%）；warm 0.1–0.2ms；HTML 渲染 2.4 → 1.7ms（warm 0.3ms）。C 规模冷计算 -27.8% ～ -62.3%（见目标表与 `M4B2_SCALABILITY_MATRIX.csv`）。

---

## 7. 第六阶段：首页与长文章渲染

- 首页：卡片缓存 + content-visibility + 完整 DOM 保留（未引入分页/虚拟列表，理由见瓶颈矩阵 B14）；A/B/C 规模 DOM 节点数保持稳定（A 2498 首页元素；卡片数量与基线一致），滚动/交互延迟由浏览器原生 content-visibility 改善；浏览器查找、键盘导航、返回位置恢复、收藏状态与移动端由 `home-experience`、`performance-accessibility`、`runtime-scalability` RS8 覆盖通过。
- 长文章：`renderMarkdown` 缓存保留版本身份（`_renderEpoch` 世代号）与容量上限（FIFO 40）；RS7.1 验证缓存 ≤40 且引用/图谱索引换代后失效，不出现旧正文覆盖新正文；目录/阅读进度事件沿用现有实现，`reading-experience` 47/47 通过；长文切换 C 规模 long 333 → 179.9ms（-46.0%）、second 79.1 → 57.1ms（-27.8%）、back 135.3 → 82.7ms（-38.9%）。

---

## 8. 第七阶段：知识图谱扩展

- **关系索引与评分（`js/related.js`）**：新增 `_indexMetaCache` WeakMap、`getIndexMeta` 倒排（byTag/bySeries/byCategory/byTech/byTitleToken）、`scorePairFast` 数值评分与 `scorePair` 分支完全一致、`recommend` 用倒排短名单生成候选 + Top-K 在线有序插入（仅对可能进 Top-K 的候选调用完整 `scorePair` 生成理由）、`_hitRegexCache` 上限 512。等价性校验：生产 447 节点全量 + 合成 A 全量 / B 抽样 old vs new 0 diff，索引 JSON 相同。
- **图谱交互层（`js/graph-demo.js`）**：字符串 `innerHTML` 一次性构建 SVG；事件委托（gNodes / listBox 各一组）；`currentSubgraph` 缓存（localMode/selected/types/kinds）；`oneHopCache` 上限 8；`select` 在非 localMode 下仅切换 `.selected` class/统计行/标签/列表选中，不重建 DOM；`applyQueryHighlight` 仅切换 `.match`；`updateLabels` 仅写变化项；列表视图惰性构建（开启时才构建全量节点）；`destroy()` 清空全部 Map/数组/缓存并移除监听。
- 语义保持：显式引用、同系列、标签关联、反向链接及边语义不变；真实引用/系列边永不裁剪，仅推断边受 300 上限约束并如实标注裁剪数（RS5.1 断言 `edgesTotal === visibleEdges` 且 `min(300, edges) ≤ visibleEdges ≤ max(300, edges)`）。未更换渲染框架；大规模默认仍展示全图（可筛选/一跳/列表/重置），未引入默认局部隐藏。
- 实测：C 规模模型 5217 → 403ms（-92.3%）、select 100.4 → 0.9ms（-99.1%）、search 84.4 → 2.1ms（-97.5%）、filter 21.3 → 10.4ms（-51.2%）、zoom 74.5 → 32.0ms（-57.0%）、list 110.4 → 79.0ms（-28.4%）；route 场景 DOM 26122 → 17122（-34.5%）；runtime graph route 176.1 → 77.6ms（-55.9%）、select 9.9 → 0.5ms。

---

## 9. 第八阶段：长期运行稳定性

- 新增 `runtime-scalability` RS9：7 类路由各 1 轮预热（装载按需脚本/搜索语料/个人模块）后，执行 **50 轮**代表性循环：首页↔文章（10）、搜索连续输入清空（8）、图谱进筛选退（8）、实验室进运行退（8）、知识中心/学习路线切换（8）、快速前进后退（4）、异步资源失败与恢复（4）。
- 每 25 轮检查点：CDP `Performance.getMetrics`（Nodes / JSEventListeners / Documents / JSHeapUsedSize）+ 强制 3 次 GC + 页内拦截统计（定时器 intervals、rAF、inflight fetch、Markdown 缓存、搜索缓存、卡片缓存、home 卡片数）。
- 结果（最终代码，`docs/maintenance/m4b2-runtime/runtime-scalability.txt`）：
  - 事件监听器：988（warmup）→ 988（25 轮）→ 988（50 轮）
  - CDP Nodes：10727 → 10753 → 10753；live DOM：2561 → 2573 → 2573（首页个人模块一次加载，随后平台稳定）
  - 定时器/动画帧：0/0；未决请求：0；首页卡片数稳定
  - 堆内存：8840KB → 10900KB → 11861KB（25→50 轮 +961KB；Markdown 缓存 2→7→10 条 ≤40、搜索缓存 ≤12、卡片缓存 90 ≤800；属于有界缓存增长与 GC 波动，斜率收敛，无持续泄漏）
  - 未捕获异常 0；故障注入后恢复正常
- 测试口径：不使用单次堆大小判断泄漏；以预热后平台值/斜率 + 结构性上限 + 强制 GC 后采样判定。清理契约（`GraphDemo.unmount/destroy`、阅读工具移除、监听器/定时器/rAF 解绑、缓存上限）在 RS9 与 RS10 中验证。

---

## 10. 第九阶段：专项测试、搜索评测与内容不变性

- 新增正式专项 `tests/browser/runtime-scalability.spec.js`（已注册到 `scripts/run_tests.py`，总套件 **111**），共 **61 项断言全部通过**（`docs/maintenance/m4b2-runtime/runtime-scalability.txt`）：
  - RS1 合成 fixture 隔离与确定性（3）
  - RS2 首页三规模（A/B/C）渲染一致性与数量守恒（6）
  - RS3 搜索排名/数量守恒、缓存有界、DOM 渲染精确条数（15）
  - RS4 技术导航与学习路线三规模（3）
  - RS5 大规模图谱（模型/DOM/选中局部更新/搜索/筛选/一跳/列表/边语义）（15）
  - RS6 知识中心与长文章（2）
  - RS7 缓存失效与内容更新（用户文章新增/修改/删除、Markdown 缓存有界与世代）（2）
  - RS8 移动端/深色模式/键盘与无障碍（4）
  - RS9 长期路由循环（预热 + 50 轮）（5）
  - RS10 SW 激活/离线首页/离线文章/更新换代 `-t2`/在线打开实验室后立即断网/恢复联网重载（6）
- M4B-1 `initial-load-performance`：**49/49 通过**（`initial-load-performance.txt`），仅将 3 处硬编码版本断言改为动态/当前版本（A3、I3、I4），断言数量不变。
- 冻结 58 条搜索评测（`search-eval.js` / `search-dom-eval.js`，baseline=基线 worktree `39ffbd3`，optimized=当前代码）：
  - internal / UI / legacy 排名：58/58 全部一致，0 退步、0 改进、top1 数量一致
  - DOM 默认/视口/展开排名与结果键列表：58/58 全部一致
  - 证据：`search-eval-{baseline,optimized}.json`、`search-dom-{baseline,optimized}.json`、`search-rank-invariance.json`
- 定向回归（最终代码）：jsdom `test39`(37)、`test40`(35)、`test52`(50)、`test53`(81)、`test55`(47) 全部通过；browser `search-discovery`(73/73)、`learning-progress`(96/96)、`learning-connections`(88/88)、`home-experience`(32/32) 通过（3 个版本断言随 `CACHE_VERSION` 递增更新）；优化后另已通过 `graph-experience`、`related-reading`、`search-ux`(30/30)、`search-interaction`(56/56)、`reading-experience`(47/47)、`performance-accessibility`(59/59)、`knowledge-center`。
- 内容不变性：正式内容 90 文章 / 212 论文 / 447 图谱节点 / 90 静态文章页 / 107 sitemap 未变；无新增正式文章、论文、实验室；未执行 Content-R7/R8；合成内容不进入正式产物（RS1 + `content-gate`）。

---

## 11. 已优化 / 未优化 / 未达目标 / 性能退步

### 已优化
- 首屏长列表渲染：`content-visibility: auto` + 卡片缓存（TaskDuration -29.1%、Layout -31.8%、RecalcStyle -22.0%、TBT -98.1%、LCP -35.6%）。
- CSS：删除 16 条确认未引用规则（-1518B）；不删动态/深色/移动/焦点/打印/静态页/实验室/降级样式。
- 数据派生：`getAllPosts` 缓存 + O(1) 映射 + 轻量签名；`kmEnhance` 批量刷新；`relatedIndexFor` 缓存。
- 搜索：规格缓存 + 结果 FIFO 12 + 文本归一化复用 + 惰性分配；冷计算大规模 -27.8%～-62.3%，warm 0.5ms；语义/排序/召回逐条不变。
- 图谱：倒排 + 精确等价 Top-K（模型 C -92.3%）；SVG innerHTML/事件委托/局部选中/缓存/惰性列表（交互 -28%～-99%）。
- 长文/知识中心切换：Markdown 缓存版本身份与容量保持，C 规模切换 -28%～-54%。
- 稳定性：无持续泄漏；缓存均有界（Markdown 40 / 搜索 12 / 卡片 800）。
- SW：`CACHE_VERSION` 2026-12-16-1 → **2026-12-17-1**，按既有契约递增。

### 未优化（实测无瓶颈或刻意不做）
- `app.js` 未拆分（解析/编译约 1ms，非主线程瓶颈；避免无收益重构）。
- 未引入 Web Worker（纯计算最大 ~10.4ms，未达阻塞阈值；序列化/离线成本不划算）。
- 未引入分页/虚拟列表（保留完整 DOM，content-visibility 已满足目标，避免破坏查找/键盘/返回位置）。
- 未按 Coverage 删除 JS/CSS 其他页面规则；未大规模重写 CSS。
- 未更换图谱渲染框架；未改变任何边/引用/标签/反向链接语义。

### 未达目标
- 无核心目标未达。补充说明：CSS 原始字节仅下降约 1.5KB（无大量重复/废弃规则），阻塞成本改善主要来自 `content-visibility` 对 Style/Layout/Paint 的削减；大规模搜索 cold 计算中 SLAM 在 B 规模为 -27.5%，均达成 ≥20%。

### 性能退步/波动（如实记录）
- runtime `knowledge` 路由 `routeMs` 66.1 → 70.4ms（+6.5%，+4.3ms）；`lab` 路由 `routeMs` 50.2 → 52.6ms（+4.8%，+2.4ms）；`graph` oneHop 1.2 → 1.6ms（+0.4ms）；`post-switch` longPost 184.6 → 177.5ms（-3.8%，仍改善）。这些为小幅波动/无对应直接代码路径，未做掩盖；B/C 规模 knowledgeRoute 分别 -48.2% / -53.5%。
- Trace search `jsEvaluate` 29.74 → 30.37ms（+2.1%，+0.63ms）属噪声；search 场景 `TaskDuration` 473.36 → 374.76ms（-20.8%）、`busy` 446.98 → 388.82ms（-13.0%）、TBT 120 → 20ms（-83.3%）。
- Trace graph `styleRecalc` 7.06 → 6.74ms（-4.5%），改善幅度有限（SVG 样式匹配仍存在成本）。
- B 规模图谱列表 `listMs` 31.9 → 34.4ms（+7.8%）与 A 规模 15.6 → 16.6ms（+6.4%），C 规模 110.4 → 79.0ms（-28.4%）；列表构建已改为 innerHTML 惰性构建，小规模样本波动在测量离散范围内。

### 后续建议
1. 为 `knowledge` / `lab` 路由做独立 CPU Profile，确认 2–4ms 波动是否来自知识模块初始化或样式匹配。
2. 图谱样式匹配（SVG class 选择器）可进一步减少，降低大规模 style recalc 成本。
3. 若未来内容规模继续上升（>500 文章 / >3000 节点），再评估搜索增量索引、图谱默认局部子图 + 明确范围提示（必须保留全图访问）。
4. 在性能门禁中保留确定性结构指标（本专项 61 项断言），避免单次毫秒阈值造成 CI 抖动；性能对照继续用同环境 5 次中位数与原始 JSON 证据。

---

## 12. 交付物与证据索引

| 文件 | 说明 |
| --- | --- |
| `docs/maintenance/M4B2_RUNTIME_REPORT.md` | 本报告 |
| `docs/maintenance/M4B2_BOTTLENECK_MATRIX.csv` | 20 项瓶颈/问题清单（基线证据、优化证据、决策、目标达成、文件） |
| `docs/maintenance/M4B2_SCALABILITY_MATRIX.csv` | A/B/C 三规模 × 场景/指标基线/优化/变化/缓存/说明（84 行） |
| `docs/maintenance/M4B2_TEST_MATRIX.csv` | 专项/回归/评测/CI 测试矩阵（32 行） |
| `docs/maintenance/m4b2-runtime/runtime-baseline.json` | 运行时基线原始数据（7 场景 × 5 次 + Trace + Coverage + CSS ruleUsage） |
| `docs/maintenance/m4b2-runtime/runtime-optimized.json` | 运行时优化后原始数据（含冷/热搜索） |
| `docs/maintenance/m4b2-runtime/scalability-baseline.json` | 合成 A/B/C 基线原始数据 |
| `docs/maintenance/m4b2-runtime/scalability-optimized.json` | 合成 A/B/C 优化后原始数据（含冷/热搜索） |
| `docs/maintenance/m4b2-runtime/traces/*.trace.json.gz`, `*.cpuprofile.json.gz` | 基线真实 Chromium Trace 与 CPU Profile（home/search/graph） |
| `docs/maintenance/m4b2-runtime/traces/optimized/*` | 优化后 Trace 与 CPU Profile |
| `docs/maintenance/m4b2-runtime/search-eval-{baseline,optimized}.json` | 58 条冻结搜索评测 internal/UI/legacy |
| `docs/maintenance/m4b2-runtime/search-dom-{baseline,optimized}.json` | 58 条冻结搜索评测 DOM 三视图 |
| `docs/maintenance/m4b2-runtime/search-rank-invariance.json` | 58 条逐条对比（0 退步） |
| `docs/maintenance/m4b2-runtime/runtime-scalability.txt` | 新专项 61 项断言 + PERF 指标原始输出 |
| `docs/maintenance/m4b2-runtime/initial-load-performance.txt` | M4B-1 49 项断言保留验证 |
| `docs/maintenance/m4b2-runtime/{search-discovery,learning-progress,learning-connections,home-experience}.txt` | 受影响定向回归证据（`.log` 被仓库 `.gitignore` 忽略，故以 `.txt` 提交） |
| `docs/maintenance/m4b2-runtime/ci-status.json` | 实现 SHA 的 push tests / PR tests / content-gate 状态、run ID、四分片与汇总门禁结果 |

代码/测试变更：`js/app.js`、`js/related.js`、`js/graph-demo.js`、`css/style.css`、`sw.js`、`scripts/run_tests.py`、`tests/browser/helpers/server.js`、`tests/browser/runtime-scalability.spec.js`（新增）、`tests/fixtures/synthetic-content.js`（新增）、`tests/perf/m4b2-measure.js`（新增）、`tests/browser/initial-load-performance.spec.js`、`tests/browser/{learning-progress,learning-connections,search-discovery}.spec.js`（版本断言随契约更新）。

---

## 13. CI 与最终验收

- 基线：`origin/main` = `39ffbd379fe7606e577fd3758639b38e611f9131`（PR #67 已合并，M4B-1 契约保留）。
- 分支：`perf/runtime-rendering-scalability`；PR：#68（https://github.com/EricZhao666/blog/pull/68），未自动合并。
- 实现提交：`e04141185796e35375d5c739e82b11edeccb4312`。
- 该提交三项 CI 全部成功（详见 `docs/maintenance/m4b2-runtime/ci-status.json`）：
  - `push tests`：run `49965084490`，`success`（plan + shard0–3 + 统一汇总门禁全部通过，111 套）。
  - `PR tests`：run `49965092940`，`success`（plan + shard0–3 + 统一汇总门禁全部通过）。
  - `content-gate`：run `49965092944`，`success`（实际执行并成功，非跳过）。
- 随后的 docs-only 提交仅记录 CI 证据、测试矩阵与报告状态，不修改生产资源、测试或正式内容；其最终 SHA 上的三项 CI 同样核实为 `success`（最终 SHA 见 PR 最新提交与 `git rev-parse HEAD`）。
- 冻结 58 条搜索评测 internal/UI/legacy 与 DOM 默认/视口/展开排名逐条一致，0 退步（`search-rank-invariance.json`）。
- 正式内容规模（90 文章、212 论文、447 图谱节点、90 静态文章页、107 条 sitemap）与稳定 ID 不变；合成内容仅存于内存 fixture，不进入正式产物。
- 生产静态资源已按契约递增 `CACHE_VERSION` 为 `2026-12-17-1`。
- 未自动合并、未直接推送 main、未修改 Pages 配置。
- 最终状态：`M4B2_PR_READY`。
