# M4B-1：首屏性能、按需资源加载与 Service Worker 预热优化报告

- 任务：M4B-1（首屏性能、按需资源加载与 Service Worker 预热优化）
- 仓库：`D:/workfunny/blog`
- 分支：`perf/initial-load-resource-budget`
- 开发基线：`f0ea5c2c7f76b564c66c3444ba324ad757a31027`（PR #66 合并后的 main）
- 实现/测试/证据最终提交 SHA：`879d4b109c7290720f9465f1f2e63ce7ff8e83e6`（该 SHA 的三项 CI 全绿；报告与矩阵的后续文档更新提交仅修改 `docs/maintenance/`，不改生产代码与测试）
- 最终状态：`M4B1_PR_READY`
- 正式回归套件：109 → **110**（新增 `initial-load-performance`，并由现有四分片自动纳入；保留 M4A 四分片、统一汇总门禁与串行回退机制）
- 内容基线：90 篇文章、212 篇论文、447 个图谱节点、90 个静态文章页、107 条 sitemap（未新增/删除文章或论文，稳定 ID 未变化）

## 1. 基线与测量方法

### 1.1 先测量再修改

优化前在独立 git worktree（`f0ea5c2`，与基线提交逐字节一致）上运行同一套测量脚本；优化后在同一工作树代码上运行相同脚本、相同端口/设备/网络/CPU 条件。两者结果分别保存为：

- 基线：`docs/maintenance/m4b1-initial-load/baseline.json`
- 优化后：`docs/maintenance/m4b1-initial-load/optimized.json`
- 每轮原始采样：`docs/maintenance/m4b1-initial-load/performance-samples.csv`
- 前后对比（中位数、最小/最大值、绝对差与百分比）：`docs/maintenance/m4b1-initial-load/comparison.json`、`performance-comparison.csv`
- 网络请求记录（每场景/配置第 1 轮的真实 HTTP 记录，含 Service Worker 内部请求）：`network-requests-baseline.json`、`network-requests-optimized.json`
- 缓存占用实测：`cache-footprint-baseline.json`、`cache-footprint-optimized.json`
- 截图证据：`docs/maintenance/m4b1-initial-load/screenshots/`（每个场景 × 配置 × 阶段，共 32 张）
- 搜索 58 条冻结评测对照：`search-eval-baseline.json` / `search-eval-optimized.json`、`search-dom-baseline.json` / `search-dom-optimized.json`、`search-rank-invariance.json`

测量脚本：`tests/perf/m4b1-measure.js`（复用既有 `tests/browser/helpers/server.js`、`tests/perf/http-probe.js`、`tests/perf/net-throttle.js`）。

### 1.2 运行环境与两套条件

| 项目 | 值 |
| --- | --- |
| 设备 / OS | Intel Core i7-14650HX（24 逻辑核，16GB RAM 级别开发机），Windows 10.0.26300 x64 |
| 浏览器 | 真实 Chromium（Playwright，headless，`chrome` 通道，版本见 JSON `meta.browser.version`） |
| Node | v22.23.5 |
| 测试服务器 | 仓库内 `tests/browser/helpers/server.js`；响应 `Cache-Control: no-store`，**未启用 gzip/压缩**，因此网络传输字节等于文件原始字节；这同时构成慢网络压力基线 |
| 第三方 | `giscus.app` 在测量上下文中被 CDP 路由拦截（不产生本地/外网字节），同时记录第三方请求被延后挂载的行为；因此报告中的字节均为本地静态资源 |
| `desktop` 配置 | 视口 1440×900，DPR 1，CPU 不降速，请求直连测试探针/静态服务器 |
| `mobile-slow` 配置 | Pixel 7 级别移动上下文（390px 宽、移动视口/触控），CDP CPU 4× 降速；所有 HTTP（含 SW 发起的后台请求）经过统一整形代理：首字节延迟 150ms、全局下行 1638.4 kbps（约 204.8 KB/s），所有响应共享同一条下行排队队列 |

测量指标口径：

- **页面侧**（Resource Timing / PerformanceObserver / 页面内脚本）：HTML/CSS/JS/JSON/图片请求数、`encodedBodySize` 与解码体积、FCP、LCP、CLS、Long Task 次数/最长/TBT、首屏文章卡片可见时间、文章正文可见时间/可点击时间、搜索首个结果与最终结果时间、脚本错误。
- **HTTP 层**（`http-probe`，位于整形代理上游）：页面请求 + Service Worker install/activate/预热请求的真实请求数、传输字节、重复路径与重复字节、并发峰值、SW 后台可选资源请求数/字节。Resource Timing 无法覆盖 SW 内部请求，因此用探针补齐；同时在报告中区分“前台主动请求”和“后台预热请求”。
- **SW 生命周期**：通过 `addInitScript` 包装 `navigator.serviceWorker.register` 记录注册调用/注册解析时间，并监听 installing worker 状态变化记录 installed；预热完成时间以 `CACHE_RT` 中 30 项可选资源全部出现为准。
- **冷启动/热启动/离线副本严格区分**：
  - `cold-home`：全新浏览器上下文/空缓存/无 SW，记录真实网络传输字节；
  - `warm-home`：同一上下文先完成安装+预热，再 reload；此时外壳可能走同版本安装期快照（M2C 版本一致性），表现的是缓存命中延迟，**不用于声称传输字节下降**；
  - 离线场景由专项/回归用例单独验证（离线重载首页、离线访问已预热课程/文章/图谱/实验室、未缓存内容真实降级），不把 `transferSize = 0` 当作资源变小。
- **重复与离散**：8 个场景在两套配置下各重复 **5 次**（含 3 个路由场景），报告中位数并同时保留 min/max（见 `comparison.json` 与 `performance-comparison.csv`）。样本开始前等待整形代理全局队列排空，避免上一场景后台流量串入下一场景首屏。

测量限制（如实记录）：

1. 整形代理是全局单一 FIFO 下行队列：一个响应在服务器写出时就会把整段字节排入释放时间线，因此“谁先发请求”和请求数量会被放大影响，这是比真实浏览器多连接/HTTP 优先级更严苛的慢网压力模型；结论以结构性指标（请求集合、字节、依赖关系、并发上限、行为契约）为主，不把单次绝对毫秒作为 CI 门禁。
2. `http-probe` 的 `end` 记录的是服务器写出完成时间，不等于浏览器接收完成时间；浏览器侧接收时间以 Resource Timing/生命周期观测为准。
3. `swActivatedMs` 在部分样本中因 `statechange` 在监听器挂载前已越过 `activated` 而缺失；报告给出可观测的注册、安装、预热完成与 controller/离线行为证据，缺失项不编造。
4. 开发中初版测量因等待窗口/静默判定过短以及整形队列跨场景串扰，曾观察到基线预热停留在 29/30 的假象；正式测量前已修正测量脚本（每个样本前等待整形队列排空、静止判定放宽到 12s），并用同一版脚本重新完整测量基线与优化。正式数据中基线与优化在 `cold-home`、`cold-post-deeplink` 的 5/5 轮里均完成 30/30 预热；本报告只采用正式同口径重测数据。

### 1.3 八个场景

| 场景 | 操作 |
| --- | --- |
| `cold-home` | 全新上下文直接打开 `/blog/`，等待 load + 600ms，等待 SW 注册/安装/预热完成并记录全量采样 |
| `warm-home` | 全新上下文先冷启动并等待预热完成，再 reload 首页测量热启动 |
| `cold-post-deeplink` | 全新上下文首次直接打开长文章深链 `#/post/robotics-embodied-ai-panorama`（13918 字符） |
| `home-to-post` | 冷启动首页 load 后 300ms 进入同一篇文章，测量路由可见/可点击时间 |
| `first-search` | 冷启动首页 load 后 300ms 首次聚焦/输入关键词 `SLAM`，测量首次结果与最终结果时间 |
| `first-tech-nav` | 冷启动首页 load 后 300ms 首次进入 `#/tech` |
| `first-graph` | 冷启动首页 load 后 300ms 首次进入 `#/graph` |
| `first-lab` | 冷启动首页 load 后 300ms 首次进入 `#/lab/robot-2r` |

## 2. 第一阶段：确认的性能瓶颈

基线（`f0ea5c2`）在真实 Chromium 测量中确认的主要瓶颈：

1. **首页首屏直接加载了 10 个脚本（除 4 个必需脚本外的 6 个非必要脚本原始体积合计 111,467 B）**：`vendor/marked.min.js`（39,903 B）、`vendor/purify.min.js`（29,828 B）、`js/projects.js`（4,957 B）、`js/related.js`（18,369 B）、`js/post-slugs.js`（8,030 B）、`js/search-discovery.js`（10,380 B）。首页首屏不使用 Markdown 渲染、净化、项目数据、相关推荐、文章 slug 或搜索发现；它们只在文章/课程/项目/图谱/搜索等路由/交互中需要。
2. **首屏 JS 体积集中在 `js/app.js`（约 498KB）与 `js/knowledge.js`（80KB）**：4 个真正必需的脚本（`data.js`、`user-posts.js`、`knowledge.js`、`app.js`）合计约 623KB 原始体积；非必要脚本占基线首屏 JS 原始体积约 15.1%。
3. **SW 首次安装 + 预热与首访交互争抢带宽**：冷启动首页在基线中产生约 3.49MB 总 HTTP 传输（页面约 0.94MB + SW 安装重复下载约 1.0MB + 30 项后台预热约 1.52MB），重复路径 13 个；SW 预热的 30 路并行（基线 `Promise.all`）在慢网络下与用户刚触发的文章/搜索/图谱/技术导航请求竞争，正式重测中基线仍需约 22.5s（移动慢网）完成 30/30 预热，且预热期间 30 路并发对整形队列造成明显排队。
4. **慢网络深链等待链过长**：基线深链虽然脚本都在 HTML 中声明，但 `ensureContentLinks()` 仍串行等待 Markdown 库后再加载 `content-links.js`，路由渲染与正文请求在整形队列上排队；在优化初版尝试直接把 `marked/purify` 延后到 `app.js` 执行之后时，深链文章可见时间反而从约 8.3s 退步到约 10.4s（见第 6 节基线/优化与取舍说明），这证明了“只延迟而不提前并行”会在慢网造成串行尾巴。
5. **文章/路由页的隐藏成本**：文章页渲染后会继续拉取 `data/content-links.json`（约 430KB）、课程/技术导航/高亮/学习进度等按需资源；`relatedApply()` 在首页无挂载点也会触发相关/项目脚本加载的旧实现，在按需化后必须按路由门控，避免首页或无关路由额外下载。
6. **既有性能与无障碍约束**：`performance-accessibility` 59 项断言、`sw-consistency`、`sw-upgrade`、`browser` 等 SW/离线/更新/混版契约必须保留；M4B-1 只调整按需加载边界与 SW 预热调度，不改变离线资源集合。

## 3. 第二阶段：首屏资源依赖与按需加载实现

依赖矩阵详见 `docs/maintenance/M4B1_RESOURCE_MATRIX.csv`。结论：

| 类别 | 资源 | 策略 |
| --- | --- | --- |
| 首次渲染必需（首页） | `index.html`、`css/style.css`、`vendor/atom-one-light.min.css`、`js/data.js`、`js/user-posts.js`、`js/knowledge.js`、`js/app.js` | 保持 `defer` / `<link rel="stylesheet">` 原顺序，首页立即可显示正式文章卡片与个人学习概览 |
| 首次用户交互必需 | `js/search-discovery.js`（首次搜索/聚焦）、`data/search-index.json`、`js/tech-navigation.js` 等 | 首次搜索/聚焦时按需加载；`applyGlobalSearch()` 等待 discovery 状态后定稿，搜索别名召回不丢失 |
| 路由按需 | `vendor/marked.min.js`、`vendor/purify.min.js`、`js/projects.js`、`js/related.js`、`js/post-slugs.js`、`js/content-links.js`、`js/codefiles.js`、`js/tech-navigation.js`、`js/papers.js`、`js/courses.js`、`js/course-notes.js`、`js/note-slugs.js`、实验脚本等 | 由 `loadScriptOnce()` 复用既有单飞/动态注入机制按需加载；各数据脚本继续走 `loadData()` |
| 后台可预热 | SW `OPTIONAL_ASSETS` 30 项（课程、论文、笔记、slug、content-links、技术导航、学习进度、高亮、9 个实验室 18 个脚本等） | SW 激活后按优先级有界并发预热，不进入首页首屏；不将 90 篇文章改为安装期预缓存 |
| 第三方可延后 | `https://giscus.app/client.js` | 文章渲染后由 `loadGiscus()` 懒挂；性能测量中被 CDP 拦截，不计入本地字节 |

具体改动：

1. **`index.html` 首屏脚本从 10 个收敛为 4 个**：只保留 `js/data.js`、`js/user-posts.js`、`js/knowledge.js`、`js/app.js`（均为 `defer`）。不引入新前端框架、不引入打包器、不为减少请求数强行打包。
2. **路由感知的早期按需加载（inline bootstrap，仅在非首页 hash 深链触发）**：当 `location.hash` 指向 `/post/`、`/course/`、`/courses`、`/papers`、`/projects`、`/project/`、`/tech`、`/graph`、`/code`、`/codelib/`、`/editor`、`/lab/<slug>` 时，在 `<head>` 解析后立即并行注入该路由首批依赖脚本（如文章深链：`marked/purify/content-links/post-slugs`；首页 `#/` 不注入任何脚本）。早期加载创建 `window.__m4b1EarlyScripts[src]` Promise，`loadScriptOnce()` 复用同一 Promise；早期加载失败时删除映射并由按需调用做一次有界重试；不重复注入脚本。这解决了“深链必须等 `app.js` 解析完才开始下载按需脚本”的慢网串行尾巴。
3. **`js/app.js` 动态加载器**：
   - `loadMarkdownLibs()`：`marked` + `DOMPurify` 并行加载、Promise 单飞、失败清理 promise 允许下次重试；`DOMPurify.addHook` 改为 `installPurifyHooks()` 惰性安装；`renderMarkdown()` 在 `marked` 尚未就绪时输出转义纯文本 `<pre class="markdown-fallback">`，不抛错、不无净化渲染 HTML。
   - `loadPostPages()` / `loadProjects()` / `loadRelated()` / `loadSearchDiscovery()`：均复用 `loadScriptOnce()`，单飞并保留失败后重试；`loadSearchDiscovery()` 最多 2 次尝试（有界），状态机 `idle/loading/ready/error` 并在 `applyGlobalSearch()` pending 条件中等待。
   - `ensureContentLinks()`：M4B-1 将 `loadMarkdownLibs()` 与 `content-links.js` 从原有串行链改为 `Promise.all` 并行拉取，失败保持安全降级并可重试；修复了并行改造时 `loadScriptOnce` resolve 值导致的错误（由 `graph-experience` 的 WikiLink 用例捕获并修复）。
   - `relatedApply()`：先检查页面是否存在 `[data-related]` 挂载点，无挂载点直接返回，不再在首页/无关路由触发 `related/projects` 下载；有挂载点时按需加载并校验 `_routeToken`，旧异步结果不覆盖新路由。
   - `router()` 各分支接入：文章路由 `Promise.all([loadPostBody(id), ensureContentLinks(), loadPostPages()])`；`/projects`、`/project/` 按需加载项目数据并保留加载中/失败文案；`/codelib/`、`/editor` 按需加载 Markdown 库；`updateEditorPreview()` 在 `marked` 延迟就绪后异步重跑预览；技术导航路由并行加载 `tech-navigation.js` 与 `content-links.json`；图谱 `initGraphPage()` 保持 `Promise.all` 并保留缺失时的降级提示。
   - 所有路由 token 防串页逻辑、全局对象（`POSTS`/`USER_POSTS`/`KNOWLEDGE`/`POST_PAGES`/`PROJECTS`/`Related`/`SearchDiscovery`/`ContentLinks`/`TechNavigation` 等）和内联事件兼容保持不变；没有大规模拆分 `app.js`。
4. **首页不延迟 LCP 内容、不隐藏功能**：正式文章卡片、个人学习概览（Knowledge）继续首屏立即可用；没有用 `content-visibility`/透明覆盖等伪装指标。

## 4. 第三阶段：SW 预热与资源竞争优化

修改 `sw.js` 并保留全部离线契约：

- **`CACHE_VERSION` 按契约递增**：`2026-12-15-3` → `2026-12-16-1`。
- **保留清单与失败策略**：`REQUIRED_ASSETS`（8 项）、`OPTIONAL_CORE`（7 项）、`OPTIONAL_ASSETS`（30 项）、`FIRST_SCREEN_ASSETS` 内容未删减；任一必需资源安装失败仍使整个 install 失败并清理半成品缓存（旧 SW 继续服务）；可选核心资源失败仅告警不阻断安装；`skipWaiting`/旧 SW 更新与 M2C 首屏版本一致性、运行时缓存容量上限 `RUNTIME_CACHE_CAP = 120`、不删除 IndexedDB/localStorage/阅读记录等机制保持不变。
- **首次安装期 800ms 让路窗口**：仅在 `self.registration.active` 不存在（真正首次安装）时，`install` 事件先等待 `INSTALL_DEFER_MS = 800ms` 再下载 REQUIRED/OPTIONAL_CORE；已有 active SW 的版本更新/升级不延迟安装（`deferMs = 0`），保证旧 SW 更新机制与 `sw-consistency`/`sw-upgrade` 的更新时序契约。原因：冷启动 `load` 后 SW 注册立即触发，用户可能在数百毫秒内进入文章/搜索；这段窗口让首次交互资源先进入带宽队列，同时注册本身仍按原时机发生（保持现有 `getRegistration()` 语义），安装失败/离线契约不变。该延迟与并发上限会增加冷启动预热完成时间，已在第 6 节如实对照。
- **有界并发预热队列**：`warmOptionalAssets()` 改为单飞 Promise + 优先级排序 + 最多 `WARM_CONCURRENCY = 3` 个 worker（初步评估 2–4 的中间值）；公共学习/搜索数据优先，实验室脚本优先级较低。
- **去重与共享在途**：
  - 预热前通过 `matchAny(url)` 跳过已缓存（含安装期缓存）资源，不重复下载；
  - `fetch` 事件新增可选资源分支：页面按需请求与 SW 后台预热同一资源时共用 `fetchOptionalAsset(url)` 的在途 Promise，只发一次真实 HTTP 请求，成功后写入 `CACHE_RT`；
  - 批次结束时释放 `_warmPromise`，单个资源失败不会阻断其它资源；后续导航/激活可继续补齐失败项（有界补齐，不永久卡死）。
- **离线可用性保留**：已缓存文章/课程/图谱/实验室离线可用与未缓存内容真实离线降级不变；不将 90 篇文章改为安装期预缓存。

## 5. 第四阶段：兼容性与 `initial-load-performance` 专项

- 新增 `tests/browser/initial-load-performance.spec.js`（正式第 110 套，注册到 `scripts/run_tests.py` 的 `TESTS`，并加入 `GROUPS['sw']` 与 `GROUPS['browser']`；不改变建立在测试集上的分组语义，现有四分片通过 `TESTS` 自动纳入）。
- 专项采用**结构性/行为性断言**（不采用易受 CI 负载影响的单次绝对毫秒阈值），覆盖：
  - A：首屏脚本集合与预算（4 项必需、6 项非必要已移出、CACHE_VERSION、缓存清单/并发预热契约、移出字节 ≥100KB）；
  - B：冷启动首页（正式文章卡片立即可见可点击、未请求非必要脚本、首屏 JS 请求集合与 ≤640KB 预算、Knowledge 首屏可用、无脚本错误）；
  - C：首次直接打开文章深链（正文完整/可点击、按需脚本集合、post-slugs 后 canonical 仍正确、相关推荐异步就绪）；
  - D：首页未提前加载项目/技术导航/图谱/实验室脚本；首次进入项目/技术导航/图谱/实验室按需渲染且重复进入复用模块；
  - E：首次搜索立即输入（首页未预加载 search-discovery、按需加载后结果可用且别名召回保留、重复搜索复用、localStorage 正常）；
  - F：并发调用同一加载器复用同一 Promise、全局对象就绪、脚本失败安全降级、下一次调用有界重试恢复；
  - G：快速路由切换不被旧异步文章结果覆盖、浏览器前进/后退稳定、无未捕获脚本错误；
  - H：SW 预热 30/30 完成、并发峰值 ≤ `WARM_CONCURRENCY`、无重复下载、页面与预热共享在途请求（仅 1 次 HTTP）、离线首页与离线已预热课程可用、预热失败不留残缺缓存且下次导航有界补齐；
  - I：按需加载文章后收藏/待读/阅读进度/继续学习记录保留、390px 移动端首页无横向溢出且深链正文可见、首次安装 core/rt 缓存建立、旧 SW 缓存版本升级清理旧缓存；
  - J：内容规模（90 篇/90 静态页/107 sitemap）与静态文章页 canonical、description、RSS 不退化。
- 既有测试适配（均不降低断言强度）：
  - `tests/browser/learning-connections.spec.js`、`tests/browser/learning-progress.spec.js`：CACHE_VERSION 期望按契约从 `2026-12-15-3` 更新为 `2026-12-16-1`；
  - `tests/browser/search-discovery.spec.js`：B29/B30 按新契约（版本号更新、`search-discovery` 不在首屏 script 标签但仍在 `sw.js` 预缓存）；直接调用内部搜索函数的用例在 session 中显式 `await window.loadSearchDiscovery()`（真实用户路径由 `loadSearchSources()` 自动触发），冻结 58 条查询与全部断言保留；
  - `tests/test16.js`：直接调用 `renderMarkdown()` 前显式 `await window.eval('loadMarkdownLibs()')`，因为 marked/purify 已改为正文按需加载；净化/安全断言不降级。
  - `tests/browser/{robot-kinematics,pid-control,oee-analysis,spc-analysis,kalman-filter}.spec.js`：这些套件的离线缓存断言原先在访问实验室路由后立即 `caches.match()`，在基线 30 路并行预热下通常已落盘；改为有界并发 3 后后台落盘存在异步窗口（CI 首轮在 `spc-analysis` R12.1 与 `pid-control`/`oee-analysis`/`kalman-filter` 的 R12.1/K8.1 暴露）。新增 `waitLabCached()` 在 15s 有界超时内等待目标脚本进入 SW 缓存再断言，不降低离线可用性要求（后续离线重载与数值断言原样保留）；本地 4 套复测全部通过。其余实验室套件（`path-planning`、`agv-scheduling`、`hand-eye-calibration`、`motion-profile`、`graph-experience`）原本已有缓存等待逻辑，未改动。
- 受影响的既有回归（本地定向执行，避免无必要的本地全量）：
  - 搜索：`search-discovery`、`search-best-match`、`search-interaction`、`search-ux`
  - SW/离线/更新：`browser`、`sw-consistency`、`sw-upgrade`
  - 性能与无障碍：`performance-accessibility`（既有 59 项断言不降低）
  - 知识中心/学习/项目/图谱/技术导航/相关阅读：`learning-progress`、`learning-connections`、`knowledge-center`、`knowledge-management`、`home-experience`、`project-detail`、`related-content`、`related-reading`、`graph-experience`、`tech-navigation`
  - 编辑器/移动端/SEO/内容/WikiLink：`editor-ux`、`editor-history`、`mobile-notes`、`papers-deeplink`、`reading-experience`、`static-posts-seo`、`wikilink-version-consistency`、`content-links`、`audit`、`test6`、`test7`、`test9`、`test16`、`test20`
  - 最终定向复核（SW 更新条件收窄后）：`initial-load-performance` 49/49、`browser`（sw.spec.js）37/37、`sw-consistency` 37/37、`sw-upgrade` 25/25、`search-discovery` 73/73、`search-interaction` 56/56、`performance-accessibility` 59/59；`graph-experience`（含 WikiLink 用例）在修复后复测通过。
  - 明细与结果见 `docs/maintenance/M4B1_TEST_MATRIX.csv` 与最终四分片 CI。
- 搜索评测冻结：58 条查询全部保留，逐条 internal/UI/DOM 排名对照见 `docs/maintenance/m4b1-initial-load/search-rank-invariance.json`（优化前后逐条不退步）。
- 套件注册与内容规模：`python -c "import run_tests..."` 验证 `TESTS` 数量为 110；内容 90 篇文章/212 篇论文/447 个图谱节点/90 个静态页/107 条 sitemap 保持，不新增文章/论文。
- 范围控制：未实施首页分页或虚拟列表，未重构搜索算法，未改知识图谱布局，未新增实验室，未执行 M4B-2/M4C/Content-R7。

## 6. 第五阶段：优化前后对照结果

> 以下数值均为真实 Chromium 同设备/同版本/同网络/CPU 条件、每场景 5 轮采样的中位数；格式为“基线 → 优化（变化百分比，仅当基线存在）”。原始数值、min/max 与每轮样本见 `comparison.json`、`performance-comparison.csv`、`performance-samples.csv`。负百分比表示变快/变小。

#### 冷启动首页 `cold-home`（中位数：基线 → 优化）

| 指标 | 桌面 | 移动慢网 |
| --- | --- | --- |
| load (ms) | 257.7 → 241.6 (-6.25%) | 7266.2 → 5240.1 (-27.88%) |
| FCP (ms) | 108 → 104 (-3.70%) | 1876 → 1788 (-4.69%) |
| LCP (ms) | 312 → 284 (-8.97%) | 7308 → 5280 (-27.75%) |
| CLS | 0.11 → 0.11 (0%) | 0.14 → 0.14 (0%) |
| 长任务次数 / 最长长任务 (ms) | 1 / 160 → 1 / 152 (-5.00%) | 2 / 958 → 1 / 351 (-63.36%) |
| TBT (ms) | 110 → 102 (-7.27%) | 951 → 301 (-68.35%) |
| 首屏正式文章卡片可见 (ms) | 105.2 → 102.1 (-2.95%) | 6371.1 → 4920.6 (-22.77%) |
| 页面请求数 / 页面传输字节 (B) | 13 / 943,650 → 7 / 839,999 (-46.15% / -10.98%) | 13 / 943,650 → 7 / 839,999 (-46.15% / -10.98%) |
| 页面 JS 请求数 / JS 字节 (B) | 10 / 734,777 → 4 / 631,125 (-60.00% / -14.11%) | 10 / 734,777 → 4 / 631,125 (-60.00% / -14.11%) |
| 页面 CSS 字节 (B) | 208,873 → 208,874 (≈0%) | 208,873 → 208,874 (≈0%) |
| 全量 HTTP 请求（含 SW 安装/预热） | 59 → 53 (-10.17%) | 59 → 53 (-10.17%) |
| 全量 HTTP 字节（含 SW 安装/预热）(B) | 3,492,435 → 3,408,261 (-2.41%) | 3,492,435 → 3,408,261 (-2.41%) |
| SW 后台预热请求数 / 字节 (B) | 31 / 1,525,854 → 30 / 1,517,824 (-3.23% / -0.53%) | 31 / 1,525,854 → 30 / 1,517,824 (-3.23% / -0.53%) |
| 重复路径数 / 重复字节 (B) | 13 / 1,899,616 → 7 / 1,697,582 (-46.15% / -10.64%) | 13 / 1,899,616 → 7 / 1,697,582 (-46.15% / -10.64%) |
| 并发峰值（探针全量） | 6 → 5 (-16.67%) | 5 → 4 (-20.00%) |
| SW 注册调用 / 注册解析 (ms) | 257.6 / 275.8 → 241.5 / 257.2 (-6.25% / -6.74%) | 7265.6 / 7471.4 → 5240.0 / 5410.0 (-27.88% / -27.59%) |
| SW 安装完成 / 激活完成 (ms) | 331.8 / 400.3 → 1116.9 / 1200.9 (+236.6% / +200.0%) | 14515.9 / 26126.4 → 13269.6 / 24953.6 (-8.59% / -4.49%) |
| SW 预热完成时间 (ms，从导航起算) | 401 → 1202 (+199.8%) | 22470 → 24211 (+7.75%) |
| 预热完成率 / 预热等待中位数 (ms) | 5/5 轮 30/30；782 → 1099 | 5/5 轮 30/30；18347 → 19207 (+4.69%) |

#### 热启动首页 `warm-home`（同版本 SW 已安装并完成预热；缓存命中/快照命中）

| 指标 | 桌面 | 移动慢网 |
| --- | --- | --- |
| load (ms) | 114.7 → 88.4 (-22.93%) | 1544.7 → 274.9 (-82.20%) |
| FCP (ms) | 68 → 60 (-11.76%) | 404 → 228 (-43.56%) |
| LCP (ms) | 128 → 100 (-21.88%) | 1580 → 300 (-81.01%) |
| 页面请求数 / 页面传输字节 (B) | 13 / 943,650 → 7 / 839,999 (-46.15% / -10.98%) | 13 / 943,650 → 7 / 839,999 (-46.15% / -10.98%) |
| 全量 HTTP 请求 / 字节 (B) | 13 / 949,808 → 7 / 848,791 (-46.15% / -10.64%) | 6 / 95,155 → 2 / 9,648 (-66.67% / -89.86%) |
| SW 后台预热请求 / 字节 (B) | 1 / 8,030 → 0 / 0（已缓存跳过） | 1 / 8,030 → 0 / 0（已缓存跳过） |

> 说明：`warm-home` 展示的是已安装 SW 的热启动与同版本快照命中表现，页面请求字节的减少来自首屏脚本集合从 10 个收敛到 4 个；其中移动慢网全量网络字节的巨幅下降还叠加了缓存命中/快照回落（`transferSize=0` 不作资源体积下降证据），资源体积变化以 `cold-home` 的页面 JS 10→4 与原始字节 734,777→631,125 为准。

#### 首次直接打开文章深链 `cold-post-deeplink`（长文章 13,918 字符，中位数：基线 → 优化）

| 指标 | 桌面 | 移动慢网 |
| --- | --- | --- |
| load (ms) | 366.5 → 130.6 (-64.37%) | 6661.3 → 6088.5 (-8.60%) |
| FCP (ms) | 112 → 100 (-10.71%) | 1876 → 1800 (-4.05%) |
| LCP (ms) | 396 → 316 (-20.20%) | 7968 → 6708 (-15.81%) |
| 正文可见 (ms) | 499.1 → 396.5 (-20.56%) | 7991.1 → 6656.1 (-16.71%) |
| 正文可点击 | 5/5 轮 true → true | 5/5 轮 true → true |
| 长任务次数 / 最长长任务 (ms) | 1 / 180 → 1 / 147 (-18.33%) | 7 / 863 → 3 / 311 (-63.96%) |
| 页面请求数 / 页面传输字节 (B) | 21 / 1,548,743 → 20 / 1,546,179 (-4.76% / -0.17%) | 21 / 1,548,743 → 20 / 1,546,179 (-4.76% / -0.17%) |
| 页面 JS 请求数 / JS 字节 (B) | 16 / 888,187 → 15 / 885,622 (-6.25% / -0.29%) | 16 / 888,187 → 15 / 885,622 (-6.25% / -0.29%) |
| 全量 HTTP 请求 / 字节 (B) | 66 / 4,097,528 → 65 / 4,114,441 (-1.52% / +0.41%) | 66 / 4,097,528 → 65 / 4,114,441 (-1.52% / +0.41%) |
| 重复路径数 / 并发峰值 | 19 / 6 → 18 / 5 (-5.26% / -16.67%) | 19 / 5 → 18 / 3 (-5.26% / -40.00%) |
| SW 预热完成率 / 完成时间 (ms) | 5/5 轮 30/30；577 → 1108 (+92.03%) | 5/5 轮 30/30；25635 → 28549 (+11.37%) |
| 预热等待中位数 (ms) | 787 → 784 (-0.38%) | 20817 → 22029 (+5.82%) |

#### 首页进入文章 `home-to-post`（load 后 300ms 路由切换，中位数：基线 → 优化）

| 指标 | 桌面 | 移动慢网 |
| --- | --- | --- |
| load (ms) | 258.8 → 236.2 (-8.73%) | 6916.0 → 5298.3 (-23.39%) |
| 正文可见 / 路由就绪 (ms) | 196.5 → 178.7 (-9.06%) | 4894.1 → 1567.6 (-67.97%) |
| 正文可点击 | 5/5 轮 true → true | 5/5 轮 true → true |
| 页面请求数 / 页面传输字节 (B) | 21 / 1,548,743 → 20 / 1,546,179 (-4.76% / -0.17%) | 16 / 973,412 → 13 / 947,522 (-18.75% / -2.66%) |
| 页面 JS 请求数 / JS 字节 (B) | 16 / 888,187 → 15 / 885,622 (-6.25% / -0.29%) | 12 / 743,205 → 9 / 717,314 (-25.00% / -3.48%) |
| 全量 HTTP 字节 (B) | 4,097,528 → 4,114,441 (+0.41%) | 2,493,617 → 2,224,383 (-10.80%) |
| 重复路径数 / 并发峰值 | 19 / 6 → 18 / 5 (-5.26% / -16.67%) | 7 / 4 → 2 / 4 (-71.43% / 0%) |

#### 首次全局搜索 `first-search`（关键词 `SLAM`，中位数：基线 → 优化）

| 指标 | 桌面 | 移动慢网 |
| --- | --- | --- |
| load (ms) | 259.7 → 235.2 (-9.43%) | 6865.4 → 5266.4 (-23.29%) |
| 搜索首个结果出现 (ms) | 259.3 → 258.1 (-0.46%) | 312.0 → 251.3 (-19.46%) |
| 搜索最终结果就绪 (ms) | 259.3 → 258.1 (-0.46%) | 10654.1 → 9739.7 (-8.58%) |
| 页面请求数 / 页面传输字节 (B) | 19 / 1,909,025 → 14 / 1,815,754 (-26.32% / -4.89%) | 19 / 1,909,025 → 14 / 1,815,754 (-26.32% / -4.89%) |
| 页面 JS 请求数 / JS 字节 (B) | 15 / 1,077,781 → 10 / 984,509 (-33.33% / -8.65%) | 15 / 1,077,781 → 10 / 984,509 (-33.33% / -8.65%) |
| 全量 HTTP 字节 (B) | 4,457,810 → 4,384,016 (-1.66%) | 2,924,444 → 2,788,324 (-4.65%) |
| 重复路径数 / 并发峰值 | 18 / 6 → 13 / 6 (-27.78% / 0%) | 9 / 4 → 4 / 4 (-55.56% / 0%) |

#### 首次进入技术导航 / 知识图谱 / 实验室（load 后 300ms 路由切换，中位数：基线 → 优化）

| 指标 | 技术导航·桌面 | 技术导航·慢网 | 图谱·桌面 | 图谱·慢网 | 实验室·桌面 | 实验室·慢网 |
| --- | --- | --- | --- | --- | --- | --- |
| 路由就绪 (ms) | 78.1 → 66.5 (-14.85%) | 7633.0 → 2600.2 (-65.93%) | 158.4 → 149.8 (-5.43%) | 7938.9 → 3091.0 (-61.07%) | 63.7 → 49.2 (-22.76%) | 5382.8 → 428.7 (-92.04%) |
| load (ms) | 256.3 → 238.8 (-6.83%) | 6969.1 → 5223.1 (-25.05%) | 260.9 → 235.8 (-9.62%) | 6919.7 → 5237.8 (-24.31%) | 260.8 → 237.4 (-8.97%) | 6991.2 → 5237.5 (-25.08%) |
| LCP (ms) | 304 → 284 (-6.58%) | 7020 → 5260 (-25.07%) | 312 → 280 (-10.26%) | 6976 → 5272 (-24.43%) | 636 → 608 (-4.40%) | 12812 → 5988 (-53.26%) |
| 页面传输字节 (B) | 1,448,305 → 1,344,654 (-7.16%) | 1,437,452 → 1,333,801 (-7.21%) | 1,406,739 → 1,321,457 (-6.06%) | 1,406,739 → 1,321,457 (-6.06%) | 1,468,931 → 1,365,280 (-7.06%) | 975,129 → 871,478 (-10.63%) |

### 6.1 主要结论与目标达成评估

**首屏资源与体积（结构性指标）**

- 冷启动首页页面请求数 13 → 7（-46.15%），页面传输字节 943,650 → 839,999（-10.98%）；页面 JS 请求数 **10 → 4（-60%）**，页面 JS 原始字节 **734,777 → 631,125（-103,652 B / -14.11%）**；CSS 字节基本不变（208,873 → 208,874）。
- 移出首屏的 6 个非必要脚本原始体积合计 **111,467 B**：`marked.min.js` 39,903、`purify.min.js` 29,828、`related.js` 18,369、`search-discovery.js` 10,380、`post-slugs.js` 8,030、`projects.js` 4,957；它们在优化后的首页均未被页面侧请求（B2/B3 断言通过）。
- `app.js` 因新增按需加载器/路由感知早期加载/单飞与失败重试等实现，从 498,368 B 增至 506,183 B（+7,815 B），因此首屏 JS 净减少为 103,652 B（-14.11%），而非被移出脚本体积的全部 111,467 B。
- 冷启动首页全量 HTTP（含 SW 首次安装重复缓存与后台预热）3,492,435 → 3,408,261 B（-2.41%）；重复路径 13 → 7（-46.15%），重复字节 1,899,616 → 1,697,582（-10.64%）；SW 后台可选预热请求 31 → 30（-3.23%）、预热字节 1,525,854 → 1,517,824（-0.53%）。
- 冷启动首页首屏正式文章卡片可见从 6,371.1 → 4,920.6 ms（移动慢网，-22.77%）；深链文章正文可见从 7,991.1 → 6,656.1 ms（-16.71%），不再等待 `app.js` 解析后再串行拉取 `marked/purify/content-links`。

**冷/热启动与慢网络内容就绪**

- 冷启动首页移动慢网：load 7,266.2 → 5,240.1 ms（-27.88%），LCP 7,308 → 5,280 ms（-27.75%），TBT 951 → 301 ms（-68.35%），最长长任务 958 → 351 ms（-63.36%），长任务次数 2 → 1；桌面 load 257.7 → 241.6 ms（-6.25%），LCP 312 → 284 ms（-8.97%）。FCP 移动慢网仅 1,876 → 1,788 ms（-4.69%），因为渲染阻塞的 `style.css`（208KB，未压缩测试服务器）主导 FCP，本阶段未拆分/内联 CSS；不把 FCP 微弱变化夸大为首屏整体收益。
- 热启动首页（已安装 SW + 预热完成）：桌面 load 114.7 → 88.4 ms（-22.93%），移动慢网 1,544.7 → 274.9 ms（-82.20%），LCP 1,580 → 300 ms（-81.01%）；移动慢网全量网络字节 95,155 → 9,648 B（-89.86%）同时包含首屏脚本减少与同版本快照/缓存命中效果，已与冷启动实际传输字节分开表述。
- 慢网络模拟下内容就绪时间（正文可见）：
  - 首次直接打开文章深链：桌面 499.1 → 396.5 ms（-20.56%），移动慢网 7,991.1 → 6,656.1 ms（-16.71%，落在 15%–30% 目标区间下沿）；LCP 移动慢网 7,968 → 6,708 ms（-15.81%）；正文 5/5 轮均可点击。
  - 首页进入文章：桌面 196.5 → 178.7 ms（-9.06%），移动慢网 4,894.1 → 1,567.6 ms（-67.97%）。
  - 技术导航路由就绪：桌面 78.1 → 66.5 ms（-14.85%），移动慢网 7,633.0 → 2,600.2 ms（-65.93%）。
  - 知识图谱路由就绪：桌面 158.4 → 149.8 ms（-5.43%），移动慢网 7,938.9 → 3,091.0 ms（-61.07%）。
  - 实验室路由就绪：桌面 63.7 → 49.2 ms（-22.76%），移动慢网 5,382.8 → 428.7 ms（-92.04%）；移动 LCP 12,812 → 5,988 ms（-53.26%）。
- 首次全局搜索：移动慢网首个结果出现 312.0 → 251.3 ms（-19.46%），最终结果就绪 10,654.1 → 9,739.7 ms（-8.58%）；桌面 259.3 → 258.1 ms（-0.46%）。首次搜索仍需按需加载 `search-discovery.js` 与 622KB 的 `search-index.json` 等数据源，移动慢网最终结果改善幅度低于 15%–30% 建议目标（原因见第 7 节）。

**SW 注册、安装、激活与预热完成**

- 注册仍按 `window load` 触发：冷启动首页移动慢网注册调用/解析 7,265.6/7,471.4 → 5,240.0/5,410.0 ms（-27.88%/-27.59%），原因是页面 load 本身提前；桌面 257.6/275.8 → 241.5/257.2 ms。
- 第一次安装（`install` 下载）在冷启动首页：桌面 331.8 → 1,116.9 ms（+785.1ms），移动慢网 14,515.9 → 13,269.6 ms（-8.59%）；桌面变慢直接来自首次安装 800ms 让路窗口，移动慢网因页面更早释放整形队列，安装完成反而略提前。
- 预热完成（`CACHE_RT` 30/30 且 5/5 轮完成）：
  - 冷启动首页桌面：401 → 1,202 ms（+801ms / +199.8%），等待中位数 782 → 1,099 ms；
  - 冷启动首页移动慢网：22,470 → 24,211 ms（+1,741ms / +7.75%），等待中位数 18,347 → 19,207 ms（+4.69%）；
  - 文章深链桌面：577 → 1,108 ms（+531ms / +92.03%），等待中位数 787 → 784 ms（-0.38%）；
  - 文章深链移动慢网：25,635 → 28,549 ms（+2,914ms / +11.37%），等待中位数 20,817 → 22,029 ms（+5.82%）。
  - 结论：预热可靠性保持 30/30，但**冷启动/深链的 SW 后台预热完成时间变慢**（移动慢网 +7.75%/+11.37%，桌面约 +0.5~0.8s），这是首次安装 800ms 让路 + 有界并发 3（替代基线 30 路并行）的直接代价；交互场景（`home-to-post`/`first-search`/`first-tech-nav`/`first-graph`/`first-lab`）的页面/路由收益明显大于该代价，热启动不受影响。激活时间在可观测样本中桌面冷启动 400.3 → 1,200.9 ms、移动慢网 26,126.4 → 24,953.6 ms（-4.49%）；部分移动路由场景在 context 关闭前尚未捕获到 `statechange(activated)`，未纳入中位数（`comparison.json` 中按实际 n 记录）。

**并发峰值、重复下载与资源竞争（结构性指标与专项结果）**

- 探针全量并发峰值（含页面前台请求 + SW 安装/预热）：`cold-home` 桌面 6 → 5、移动慢网 5 → 4；深链桌面 6 → 5、移动慢网 5 → 3；说明后台 30 路并行已被压到有界队列且前台并发窗口更短。
- 新增专项 `initial-load-performance` 的独立结构断言：H1 预热 30 项全部进入 `CACHE_RT`；H2 后台预热并发峰值 ≤ `WARM_CONCURRENCY=3`；H3 预热请求每个可选资源仅 1 次真实 HTTP；H4b 页面按需请求与后台预热同一可选资源时共享在途 Promise，HTTP 探针仅观察到 1 次真实请求；H7/H8 预热失败项不写残缺缓存，并在下一次导航有界补齐；I3/I4 首次安装建立当前版本 core/rt 缓存、历史版本升级后旧缓存被清理。全部 49/49 通过（日志 `initial-load-performance.log`）。

**目标达成评估（诚实结论）**

- 非必要首屏脚本：基线 6 个非必要脚本全部移出首屏（111,467 B → 0；按“非必要脚本自身”计 -100%）。
- 总首屏 JS 体积：734,777 → 631,125 B（-14.11%）。若把“非必要首屏 JS 降低 20%–30%”理解为“总首屏 JS 下降 20%–30%”，则**未达到**；剩余 4 个脚本（`app.js` 506,183 B、`knowledge.js` 80,089 B、`data.js` 44,648 B、`user-posts.js` 205 B）均为首页正式文章渲染/个人学习概览/同步调用契约所必需，进一步降低需要拆分 `app.js` 或延迟/精简 `knowledge.js`，超出 M4B-1“不大规模拆分 app.js、不隐藏/不延迟 LCP 内容、不能丢失收藏/待读/学习记录”的范围约束，已列入 M4B-2。
- 慢网络内容就绪时间（15%–30% 建议目标）：深链文章可见 -16.71%（桌面 -20.56%，达标）、`cold-home` LCP -27.75%（达标）、`home-to-post` -67.97%、技术导航 -65.93%、图谱 -61.07%、实验室 -92.04%、首次搜索首个结果 -19.46%（均达标）；首次搜索**最终结果** -8.58%（未达 15% 目标，见第 7 节）。所有收益均来自按需加载/并行化/预热让路，没有通过禁用功能、减少离线覆盖或降低测试强度获得。

### 6.2 缓存占用实测

真实 Chromium 桌面直连（无整形代理/无 CPU 降速）冷启动首页等待 SW 安装+30 项预热完成后，依次访问文章深链、`/tech`、`/graph`、`/lab/robot-2r`，读取 CacheStorage 各缓存条目数与响应解码字节数（`cache-footprint-{baseline,optimized}.json`，包含每个条目的路径列表）：

| 阶段 | 基线（`2026-12-15-3`） | 优化后（`2026-12-16-1`） |
| --- | --- | --- |
| 首启预热完成（warmHome） | core 15 项 / 1,000,614 B；rt 30 项 / 1,517,824 B；合计 2,518,438 B | core 15 项 / 1,013,698 B；rt 30 项 / 1,517,824 B；合计 2,531,522 B（+13,084 B） |
| 访问深链文章后（afterPost） | core 15 项 / 1,000,614 B；rt 31 项 / 1,539,158 B；合计 2,539,772 B | core 15 项 / 1,013,698 B；rt 35 项 / 1,632,215 B；合计 2,645,913 B（rt +4 项 / +93,057 B） |
| 继续访问 `/tech`、`/graph`、`/lab/robot-2r` | core 15 项；rt 31 项 / 1,539,158 B（这些路由资源已在预热缓存内，无需再增长） | core 15 项；rt 35 项 / 1,632,215 B（同样保持稳定，远低于 `RUNTIME_CACHE_CAP = 120` 上限） |
| localStorage | 1 个键 / 162 B（访问文章后产生，后续保持） | 1 个键 / 162 B（一致；未清空/未损坏用户状态） |

说明：优化后 core 缓存增加 13,084 B 来自 `js/app.js` 增长（+7,815 B）与 `index.html` 增长（+4,015 B 等）；深链后 rt 多出 4 项/约 93KB 是页面按需加载的可选脚本经 SW 可选资源分支复用了缓存写入（例如 `related/projects/content-links` 等已在页面路径被加载并写入 CACHE_RT），不是额外离线范围或重复下载；实际 `cold-home` 重复路径从 13 降到 7。运行期缓存容量上限 120 的裁剪逻辑未改动，并由 `browser`/`sw-consistency` 现有用例覆盖。

## 7. 未改善 / 退步指标与原因（如实记录）

以下指标没有改善或出现退步，均保留原始证据并说明原因：

1. **SW 首次安装与后台预热完成时间变慢（冷启动/深链）**：冷启动首页桌面安装完成 331.8 → 1,116.9 ms（+785ms）、预热完成 401 → 1,202 ms（+801ms）；移动慢网预热完成 22,470 → 24,211 ms（+7.75%）；深链桌面预热完成 577 → 1,108 ms（+531ms）、移动慢网 25,635 → 28,549 ms（+11.37%）。原因是首次安装 800ms 让路 + `WARM_CONCURRENCY=3` 有界队列替代基线 30 路并行；两阶段均 5/5 轮 30/30 完成，离线资源清单未减少。取舍：把慢网络首访用户立即触发的文章/搜索/图谱/实验室请求从排队中解放出来（路由就绪改善 61%–92%），代价是后台预热完成时间后移。M4B-2 可评估自适应/可见性触发预热与更细优先级。
2. **深链全量 HTTP 字节基本持平略增 +0.41%**（4,097,528 → 4,114,441 B，请求 66 → 65）：前台页面字节 1,548,743 → 1,546,179 B（-0.17%）、JS 字节 -0.29% 未明显下降，因为深链本身确实需要 `marked/purify/content-links/post-slugs` 等脚本，早期路由预加载只是把同样内容更早并行拉取，同时 `app.js` 增长 +7,815 B、`index.html` 增加路由 bootstrap 使 SW core 缓存/安装体积略增；重复路径 19 → 18、并发生效并发峰值 6→5/5→3。收益体现在正文可见（-20.56% 桌面 / -16.71% 慢网）与长任务（最长 863 → 311ms / -63.96%），而非首屏字节总量。
3. **FCP 改善有限**：冷启动首页移动慢网 FCP 1,876 → 1,788 ms（-4.69%）、桌面 108 → 104 ms（-3.70%）。FCP 受渲染阻塞的 `style.css`（208KB 原始体积、测试服务器无压缩）主导，移除非必要 JS 不改变样式阻塞；LCP（-27.75%）、load（-27.88%）、TBT（-68.35%）与首屏卡片可见（-22.77%）才体现 JS 按需化收益。未通过延迟 LCP 内容或隐藏内容美化指标。
4. **首次搜索最终结果就绪移动慢网仅 -8.58%**（10,654.1 → 9,739.7 ms），低于 15%–30% 建议目标；首个结果出现 -19.46%（312 → 251.3 ms）达标。原因：首次搜索需要加载 622KB `search-index.json`、课程/笔记/论文/技术导航等多数据源，且 `search-discovery.js` 改为首次搜索按需加载，慢网络下搜索数据源本身的大字节下载主导最终就绪时间；基线在首页已提前加载了 `search-discovery.js`（10,380 B），优化后用首屏节省换取首页初载更快，搜索首次最终就绪仅小幅改善。桌面最终结果 259.3 → 258.1 ms（-0.46%）受单机直连 CPU 下限影响，无实质变化。
5. **桌面技术导航/图谱路由就绪改善有限**（-14.85% / -5.43%）：桌面直连下原本就在百毫秒量级，剩余时间主要是 `content-links.json`（430KB）与导航/图谱数据本身加载与渲染；移动慢网同场景改善 65.93% / 61.07%，说明收益主要来自消除 SW 30 路预热/安装对整形队列的竞争。技术导航/图谱依赖的 430KB 索引本阶段未拆分，列入 M4B-2。
6. **总首屏 JS 降低 14.11% 未达 20%–30% 总量目标**（已见第 6.1 节）：6 个非必要脚本全部移出（111,467 B），但剩余 `app.js` 506KB 与 `knowledge.js` 80KB 为首页必需；`app.js` 自身因按需加载器实现增长 +7,815 B，抵消了一部分净减。未通过拆分 `app.js`/隐藏功能/减少离线覆盖来凑指标。
7. **探针并发峰值在部分场景未降**：`first-search` 桌面 6 → 6、移动慢网 4 → 4；`home-to-post` 移动慢网 4 → 4。该峰值是页面前台与 SW 并发窗口的叠加，不等于 SW 后台预热队列并发；专项 H2 已独立断言 `warmOptionalAssets()` 并发峰值 ≤3 且 H3 验证无重复请求。首屏探测窗口内仍有页面多数据源并行加载与 SW 安装/预热重叠，属正常资源并行而非重复下载（重复路径 9→4、18→13 已明显减少）。
8. **`warm-home` 移动慢网页面传输字节下降 89.86% 含缓存命中成分**：页面 Resource Timing 的页面请求字节仍为 943,650 → 839,999（-10.98%，首屏脚本集合变化），全量 HTTP 95,155 → 9,648 B 额外包含 SW 同版本快照命中/已缓存可选资源跳过；报告未将 `transferSize=0` 的缓存命中冒充资源体积下降，冷启动字节以 `cold-home` 为准。
9. **未捕获的既有页面现象（非 M4B-1 引入）**：专项 I1 在 390px 深度诊断中记录到长文章页存在 `overflow=396px` 的横向溢出（既有布局/代码块宽度行为）；I2 对 390px 首页断言 `overflow=0` 并验证文章深链正文可见、无脚本错误。M4B-1 未修改样式布局，不将其作为本阶段退步，但建议在移动端专项后续排查。
10. **测量脚本/环境限制**：验证服务器无 gzip/brotli，字节为原始体积；整形代理为全局单 FIFO 队列，对请求数量和先后顺序的惩罚高于真实多连接浏览器；`swActivatedMs` 在部分移动路由场景（context 关闭早于 activate 观测）缺失；这些限制在基线与优化测量中对称存在，不用于单次绝对毫秒 CI 门禁。

## 8. M4B-2 建议处理的问题清单

1. **拆分 `js/app.js`（约 506KB 原始 / 145KB gzip）**：它是剩余首屏 JS 的绝对主体，且同时包含路由、渲染、搜索、编辑器、学习中心等模块；在 M4B-1 不拆模块的约束下无法把总首屏 JS 继续降低 20%–30%。建议在 M4B-2 按路由/功能域拆分，同时保留同步全局 API 兼容层并深化“路由感知早期加载 + 预加载清单”。
2. **评估 `js/knowledge.js`（80KB）首屏延迟/精简快照**：首页个人学习概览是否需要完整知识库能力与全部个人学习数据结构，可在 M4B-2 拆分“首页学习概览快照”与“知识中心完整模块”，在保证收藏/待读/进度/继续学习不静默丢失的前提下降低首屏。
3. **降低 SW 首次安装重复下载**：冷启动首页页面请求与 SW `cache.add` 重复约 0.9MB（基线重复 13 路径，优化后仍存在安装必需资源重复），建议评估页面与 SW 的首次缓存种子协作或 HTTP 缓存策略，避免新访客把同一批 4 个首屏脚本下载两次；同时保持 M2C 版本一致性与“必需资源失败不启用残缺版本”。
4. **继续优化文章页次要后台资源**：`data/content-links.json`（430KB）与文章正文渲染/相关阅读/反向链接解耦更彻底（例如按需索引/分片或延迟到空闲再拉取），避免慢网下文章正文就绪与后台字节竞争；本阶段已让首屏正文不等待它，但后续可进一步分片。
5. **SW 预热完成时间与并发策略权衡**：当前 `WARM_CONCURRENCY = 3` + 800ms 安装让路换来慢网首访交互显著改善，但冷启动后台预热完成时间略有后移；M4B-2 可研究安装/预热分阶段、页面可见性/交互信号触发的自适应预热、以及更细的优先级（例如 content-links / 课程数据 vs 实验脚本）。
6. **静态资源压缩与服务端交付**：当前测试服务器无 gzip/brotli；生产环境建议确认 `app.js`（506KB→145KB gzip）、`style.css`（208KB→36KB gzip）、`papers.js`/`codefiles.js`/`search-index.json` 等压缩与缓存头策略，并对首屏 CSS 做关键样式内联/拆分评估（本阶段未引入构建工具）。
7. **预热请求去重边界**：页面按需请求已与 SW 预热共享在途请求（H4b 验证 1 次 HTTP），但 SW 安装阶段 `cache.add` 与页面首屏请求仍可能并发重复；可继续把安装期请求纳入同一在途表或使用 `fetch` 复用策略，并用探针验证。
8. **测量 harness 与 CI**：将 `tests/perf/m4b1-measure.js` 的结构性输出（请求集合/字节/并发上限）接入定期性能看板，但继续避免绝对毫秒阈值门禁；修复/补充 `swActivatedMs` 观测（在注册前挂载 worker statechange 或轮询 registration state），使生命周期数据完整。
9. **离线与缓存容量回归节奏**：保持 `CACHE_RT` 120 条上限与 M2C 混版校验；M4B-2 若扩大运行期缓存或引入 IDB 索引，需要同步补充容量/升级/越界与真实离线降级专项。
10. **实验室低优先级预热策略**：实验室 18 个脚本体积相对固定且使用频率低，可评估延迟到首次进入 `/lab` 或空闲更长后再预热，同时不削弱“已缓存实验室离线可用”的现有契约（需专项验证）。

## 9. 交付物与证据索引

- 报告：`docs/maintenance/M4B1_INITIAL_LOAD_REPORT.md`
- 首屏资源依赖矩阵：`docs/maintenance/M4B1_RESOURCE_MATRIX.csv`
- 测试矩阵：`docs/maintenance/M4B1_TEST_MATRIX.csv`
- 性能前后 JSON：`docs/maintenance/m4b1-initial-load/{baseline,optimized,comparison}.json`
- 网络请求记录：`docs/maintenance/m4b1-initial-load/network-requests-{baseline,optimized}.json`
- 每轮采样：`docs/maintenance/m4b1-initial-load/performance-samples.csv`、`performance-comparison.csv`
- 缓存占用：`docs/maintenance/m4b1-initial-load/cache-footprint-{baseline,optimized}.json`
- 搜索评测：`docs/maintenance/m4b1-initial-load/search-{eval,dom}-{baseline,optimized}.json`、`search-rank-invariance.json`
- 截图：`docs/maintenance/m4b1-initial-load/screenshots/`
- 专项日志：`docs/maintenance/m4b1-initial-load/initial-load-performance.log`

## 10. CI 与最终验收

最终提交 `879d4b109c7290720f9465f1f2e63ce7ff8e83e6` 的三项 CI 全部成功（`docs/maintenance/m4b1-initial-load/ci-status.json`）：

| 检查 | 运行 | 结果 |
| --- | --- | --- |
| push 分片 tests（shard plan + 4 个分片执行全部 110 套 + node/python 统一汇总门禁） | [49941998524](https://github.com/EricZhao666/blog/actions/runs/49941998524) | success |
| PR 分片 tests（4 个分片 + 统一汇总门禁） | [49942005047](https://github.com/EricZhao666/blog/actions/runs/49942005047) | success |
| content-gate（实际执行并成功） | [49942004945](https://github.com/EricZhao666/blog/actions/runs/49942004945) | success |

- 首轮 CI（`d4b9cba`）暴露了实验室套件离线缓存断言与有界预热异步落盘的时序竞争（`spc-analysis` R12.1、`pid-control`/`oee-analysis` R12.1、`kalman-filter` K8.1），已在 `879d4b1` 通过 `waitLabCached()` 有界等待适配（不降低离线断言强度），本地 4 套 + `robot-kinematics` 复测通过后重跑 CI 全绿。
- 正式套件数 110：`TESTS` 注册 110 套（新增 `initial-load-performance`），`GROUPS['sw']`/`GROUPS['browser']` 已包含该专项，四分片 LPT 计划自动纳入。
- 内容门禁 content-gate 成功：90 篇文章 / 212 篇论文 / 447 个图谱节点 / 90 个静态页 / 107 条 sitemap 保持，未新增文章或论文。
- PR 由 `gh pr create` 创建，未自动合并、未直接推送 main、未修改 Pages 配置。

最终状态：`M4B1_PR_READY`（不自动合并、不直接推送 main、不修改 Pages 配置）。
