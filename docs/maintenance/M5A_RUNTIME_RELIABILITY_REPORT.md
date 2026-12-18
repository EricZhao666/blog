# M5A 运行可靠性、Service Worker 版本一致性与路由安全加固报告

> 基线：`bf132bad4b900863a89d6a75788e8f5fa8d61dd8`（PR #73 Content-R9 已合并后的最新 `main`）
> 分支：`fix/runtime-reliability-and-sw-consistency`
> 日期：2026-12-18
> 验收标记：**M5A_PR_READY**
> 代码与测试验证提交：`0380cc162a6183ef8996d1fad014081b0bdffbbf`（push tests `50264608078`、PR tests `50264615122`、content-gate `50264615115` 全部实际执行并成功；详见 7.2 与第 10 节）

## 1. 摘要与基线核查

M5A 在不新增正式文章/论文、不调整搜索算法、不进行大规模架构重构的前提下，针对 Opus 与 Codex 独立只读审查发现的问题完成五项工程加固：

1. **M5A-1 Service Worker 生命周期与版本一致性**：`sw.js` 立即激活（`skipWaiting`）并在 `activate` 清理旧缓存，同时通过 `GET_APP_VERSION` 握手识别旧窗口、对旧客户端版本敏感资源请求实施受控 `503` 隔离（`X-App-Version-Mismatch: 1`）与 `APP_VERSION_MISMATCH` 通知，旧页面显示不自动刷新的更新横幅，用户可选择稍后或点击“立即刷新”先落盘草稿再刷新；新 SW 对已知版本客户端在版本敏感请求前探测服务器 `sw.js` 版本，避免服务器已部署 V2 但旧页面尚未收到新 SW 时静默获取 V2 延迟模块。
2. **M5A-2 统一路由安全解码**：`js/app.js` 全部 18 处路由相关 `decodeURIComponent` 统一经 `safeDecodeURIComponent(value, fallback)`，非法输入进入受控未找到页面，不产生未捕获异常、不阻断知识中心挂载、不破坏后续导航，且未使用全局错误吞没。
3. **M5A-3 外部链接协议安全**：复用并加强 `safeExternalUrl`（仅允许 HTTP/HTTPS，拒绝控制字符/空白/引号/尖括号/反斜杠与非白名单协议），论文链接与 `renderLinks()` 动态外链统一走该校验，不安全链接降级为不可点击文本；站内 `#/` 链接与外部 `target="_blank" rel="noopener"` 链接明确区分。
4. **M5A-4 离线返回首页修复**：`offlineResponse()` 改用 `offlineHomeHref()`（`new URL('./', self.registration.scope).pathname`），移除 `href="./"`，兼容 `/blog` 子路径、根目录、`posts/`、`notes/`、SPA hash 路由与离线深链接，无硬编码个人域名或仓库路径。
5. **M5A-5 README 与维护文档同步**：README 更新至 126 篇文章、302 篇论文、573 图谱节点、126 静态文章页、143 条 sitemap、113 套测试、R1–R9 九个核心系列与当前首屏/SW 数据；新增 `scripts/check_readme_stats.py --check` 将 README 统计与实时内容清单/注册表/评测集绑定；`docs/maintenance/MAINTENANCE_GUIDE.md` 补齐 SW 发布更新流程、版本一致性约束、路由错误处理契约、外部链接安全契约与 M5B–M5E 待办。

基线核查（PR #73 合并后、改动前）：`main` 与远程同步至 `bf132bad4b900863a89d6a75788e8f5fa8d61dd8`，工作树干净；预期基线保持：

| 项目 | 基线值 | M5A 后现状 |
| --- | ---: | ---: |
| 技术文章 | 126 | 126（未改内容） |
| 论文 | 302 | 302（未改内容） |
| 知识图谱节点 | 573 | 573（1,195 显式边 / 578 系列边 / 147 历史孤立节点） |
| 静态文章页 | 126 | 126 |
| sitemap 条目 | 143 | 143 |
| 正式测试套件 | 112 | **113**（新增 `runtime-reliability`） |
| 冻结搜索评测 | 58 + R7/R8/R9 各 12 | 58 + R7/R8/R9 各 12（逐行无退步） |
| 首屏 JS | 567,196 B / 预算 640,000 B | **576,625 B** / 预算 640,000 B（余量 63,375 B） |
| SW `CACHE_VERSION` | 2026-12-18-1 | **2026-12-18-2**（`APP_VERSION` 同步） |

## 2. M5A-1 Service Worker 生命周期与版本一致性

### 2.1 修复前真实浏览器复现

复现脚本 `docs/maintenance/m5a-reliability/repro_before_fix.js` 在基线 `bf132ba` 的代码上用 `tests/browser/helpers/switch-server.js` 构造真实双版本站点（V1 `2026-12-17-9-repro`，V2 `2026-12-18-2-repro`），在真实 Chromium 中执行，证据：

- `docs/maintenance/m5a-reliability/before-fix-repro.json`
- `docs/maintenance/m5a-reliability/before-fix-repro.log`
- `docs/maintenance/m5a-reliability/before-fix-sw-mixed.png`

关键复现结果（`baselineSha=bf132bad4b900863a89d6a75788e8f5fa8d61dd8`）：

| 场景 | 修复前观测 |
| --- | --- |
| 双版本 SW + 未刷新 V1 页面 | V1 页面保持 `page_build=v1-repro` 未刷新；服务器部署 V2 并触发更新后，新 SW 安装激活并清理 V1 缓存（缓存仅剩 `blog-2026-12-18-2-repro` / `blog-rt-...`），但 V1 页面无更新提示（`hasBanner=false`）；随后首次打开 `#/tech` 与 `#/courses` 时静默加载并执行 V2 延迟模块，观测到 `page_build=v1-repro` + `lazy=v2-repro`，`mixedVersionObserved=true`。 |
| 非法课程路由 `#/course/%E0%A4%A` | 出现未捕获页面错误 `URI malformed`，页面进入通用“页面渲染出错: URI malformed”。 |
| 论文链接 `url` 注入 `javascript:window.__pwned=1` | 渲染为可点击 `<a class="paper-pdf-link" href="javascript:window.__pwned=1" target="_blank" rel="noopener">`，`unsafeAnchorRendered=true`。 |
| `/blog/posts/...` 离线兜底 | 兜底页出现 `href="./"`，解析到错误目录 `http://127.0.0.1:62959/blog/posts/`（`wrongDirectory=true`）。 |

### 2.2 方案选择依据

评估了五类备选方案：

| 方案 | 评估结论 | 不采用/采用理由 |
| --- | --- | --- |
| 延迟删除旧缓存 | 不解决旧页面继续拿到新版本延迟模块的问题；且旧缓存无限堆积或清理时机不可控 | **不采用**（任务明确禁止仅以此宣称解决版本一致性） |
| 等待激活（waiting） | V2 安装后停留在 waiting，旧页面仍可继续用 V1，但多标签页下更新时机依赖页面关闭，且不阻止服务器已更新而旧 SW 未切换期间旧页面发起的延迟请求读取新资源 | 不作为唯一方案；最终采用新 SW 立即激活 + 活跃客户端隔离，以覆盖“服务器已部署 V2 但旧页面未刷新”的窗口 |
| 用户确认更新（app 横幅） | 保护草稿/学习进度，但仅横幅不足以阻止旧页面延迟模块混版；且关闭/忽略提示后无隔离 | 与旧客户端隔离组合采用：横幅负责告知与受控刷新，隔离负责资源一致性 |
| 版本化资源 URL | 可彻底隔离，但需要修改全部资源 URL 生成/HTML 模板与 SW 清单，属于大规模架构改造 | 本阶段不做（禁止大规模架构重构） |
| 旧客户端隔离 + 受控刷新（采用） | 新 SW 可立即激活；旧窗口在版本敏感请求上收到受控 `503` 与 `APP_VERSION_MISMATCH`，页面展示可恢复横幅；用户确认后先落盘草稿再刷新；新标签页获得完整 V2；既有 M2C/M4B-1/M4C-R 机制保留 | **采用**；局限是未刷新旧页在刷新前无法加载新版延迟模块，但这是明确、可恢复的隔离状态，而非静默混合执行 |

### 2.3 状态转换图

```text
[V1 页面运行 / V1 SW 控制]
   |  服务器部署 V2（sw.js 版本变化）
   v
[版本敏感请求前探测服务器 sw.js 版本] -- 版本不兼容 --> [返回受控 503 JSON + X-App-Version-Mismatch: 1]
   |                                                       + postMessage(APP_VERSION_MISMATCH)
   |                                                       v
   |                                           [旧页面显示 #appUpdateBanner，不自动刷新、不清本地数据]
   |                                               |-- 用户点“稍后” --> [隐藏横幅，旧页面保持隔离，可稍后重试]
   |                                               |-- 用户点“立即刷新” --> [flushDraft(true) 保存草稿] --> [location.reload()]
   |                                                                                   v
   |                                                                         [V2 页面全新加载，清除 legacy 标记]
   |  服务器提供 V2 SW，浏览器开始安装
   v
[V2 SW installing] -- 必需资源 500 / 断网 --> [安装失败，V1 SW 与 V1 缓存保留；旧页面继续运行；恢复后可重试]
   |  必需资源全部成功（M2C 原子安装契约）
   |--> 安装阶段预分类现存窗口（GET_APP_VERSION 400ms 超时），将 legacy client IDs 写入当前版本缓存
   v
[V2 SW installed] --> skipWaiting() --> [activate]（先建立激活分类门闩，版本敏感请求等待分类完成）
   |
   |--> 清理旧 blog-* 缓存（仅保留当前 CACHE / CACHE_RT，RT 条目上限 120）
   |--> 再次 MessageChannel GET_APP_VERSION（400ms 超时）分类现存窗口并合并 legacy IDs
   |       |-- 返回兼容版本（等于新 SW 版本，或测试服务器兼容后缀） --> 记录已知版本
   |       |-- 超时/无响应/版本不兼容（含无握手旧页面） --> 记录 legacy client IDs（__m5a_legacy_clients__）
   |--> 向所有窗口 postMessage(SW_ACTIVATED)
   |--> 释放分类门闩 --> clients.claim()
   |--> 既有 M4B-1 warmOptionalAssets() 有界预热（失败不阻断）
   v
[V2 SW active]
   |-- legacy 客户端：所有版本敏感路径返回受控 503 + 通知，直到该窗口导航/刷新
   |-- 已知版本客户端：版本敏感请求前探测服务器版本；不兼容则拒绝并通知
   |-- 新开标签页：全新 V2 资源，握手为 V2 正常加载
   |-- 多标签页：旧标签页各自隔离；V2 标签页正常；刷新/导航后按 e.clientId/e.resultingClientId 清除旧标记
   v
[离线/失败恢复]
   离线时已加载资源继续可用；离线兜底返回 scope 根；安装期失败不破坏旧 SW；恢复后重新检查安装 V2
```

### 2.4 实现要点与既有机制保留

- **版本常量**：`sw.js` 的 `CACHE_VERSION = '2026-12-18-2'` 与 `js/app.js` 的 `APP_VERSION = '2026-12-18-2'` / `window.__APP_VERSION__` 一致；`runtime-reliability.spec.js` R0 守护一致性。
- **M2C 原子安装保护保留**：`REQUIRED_ASSETS` 任一失败则安装拒绝，旧 SW 与旧缓存保持不变；安装期断网/必需资源 500 在 A2 中真实浏览器验证。
- **M4B-1 按需预热保留**：`OPTIONAL_CORE` / `OPTIONAL_ASSETS` 仍在 `activate` 后执行有界预热，失败不阻断安装；缓存上限与离线覆盖保持。
- **M4B-2 / M4C-R 保留**：`js/editor.js` 仍为按需模块（97,475 B，不在首屏），编辑器加载路由和草稿存储逻辑未改；`runtime-reliability.spec.js` A1 验证受控刷新后编辑器真实恢复草稿。
- **版本敏感路径保护**：scope 内 `/js/`、`/css/`、`/vendor/`、`/data/`、`/posts/`、`/notes/`、scope 根与 `index.html`；对 legacy 客户端返回受控 `503` JSON（`X-App-Version-Mismatch: 1`）并发送 `APP_VERSION_MISMATCH`；对已知版本客户端使用单飞 `VERSION_PROBE_TTL=0` 探测服务器 `sw.js`，离线失败返回 `at:0` 不缓存空结果。
- **接管窗口无混版竞态**：新 SW 安装完成前即预分类现存窗口并把 legacy IDs 写入当前版本缓存；`activate` 开始时建立分类门闩（`waitForActivationClassification()`），所有版本敏感请求在门闩释放（分类完成、`clients.claim()` 前）前等待有界 400ms 的分类结果，避免“新 SW 已接管但 legacy 尚未记录”的时间窗内旧页面拿到新版本延迟模块；门闩异常路径会释放，避免请求挂死。
- **导航解除隔离**：导航请求清理 `e.clientId` / `e.resultingClientId` 的 legacy 与版本记录，并按既有导航缓存策略响应，保证刷新后恢复一致状态。
- **缓存不无限保留**：`activate` 清理所有非当前 `CACHE_VERSION` 的 `blog-*` 缓存；`CACHE_RT` 保持 120 条上限；A1 检查确认新旧缓存共存后仅保留当前版本缓存且 RT 不超限。
- **不自动刷新/不清数据**：`#appUpdateBanner` 文案明确“不会自动刷新，草稿与学习数据会保留”；`#appUpdateReload` 点击先调用 `flushDraft(true)` 再 `location.reload()`；`#appUpdateLater` 仅隐藏横幅并设置 `_appUpdateDismissed`，后续重复的 `update-ready` 通知不会再次弹出（`version-mismatch` 拒绝仍会提示），确保用户拒绝/延迟刷新后横幅保持隐藏；A1 测试确认草稿、Knowledge 学习进度与收藏在更新通知、延迟刷新与受控刷新后均保留。
- **修复后浏览器验证**：`tests/browser/runtime-reliability.spec.js` 在真实 Chrome 上运行 `共 64 项，PASS 64，FAIL 0`（日志 `docs/maintenance/m5a-reliability/runtime-reliability.log`，进程正常退出 `EXIT=0`），覆盖双版本、三旧/新标签页、无握手旧页面、草稿/Knowledge 进度收藏保留、稍后延迟刷新、受控刷新恢复、失败窗口隔离、离线/500 安装失败原子回退、故障恢复升级与延迟模块恢复、缓存清理与 RT 上限、零未捕获异常。

## 3. M5A-2 统一路由安全解码

- 在 `js/app.js` 顶部新增统一 `safeDecodeURIComponent(value, fallback)`：`value == null` 返回 fallback；`decodeURIComponent` 仅捕获 `URIError` 并在当前调用点返回 fallback，不安装全局 `window.onerror`/`unhandledrejection` 吞错。
- 全量替换 `js/app.js` 中 18 处 `decodeURIComponent`：`updateMetaForRoute` 的 post/project/course；`learningBodyPaperLinks`；`decodeSearchHistoryKey`；`kmPostIdFromHash`；`kmParseHref` 5 处；`kmMount` 3 处；主路由 `post/tags/course/project/codelib/editor`。无裸 `decodeURIComponent` 残留。
- 新增 `renderRouteNotFound()` 统一渲染“页面不存在或链接无效”受控页面；非法 `/course/`、`/codelib/`、`/editor/` 传 fallback `null`；非法 tags 进入统一未找到；post/project 传 `''` 走既有未找到页。
- 参数矩阵覆盖：正常英文、中文、Unicode 路由（如 `本科课程|机器人与自动化-(CS422)`、`生产调度`）；单独 `%`；不完整百分号编码；非法 UTF-8（`%E0%A4%A`）；双重编码；不存在的课程/文章/论文 ID；直接深链接、前进/后退、非法路由之后恢复正常导航；知识中心在非法课程后仍可正常挂载。
- 浏览器 B 组验证：非法路由无未捕获异常、有受控未找到页、知识中心挂载正常、恢复导航正常；`m5a-uncaught-probe` 仍触发 `pageerror`，证明未通过全局异常吞没掩盖真实程序错误。修复前 `#/course/%E0%A4%A` 的 `URI malformed` 未捕获错误在修复后消失。

## 4. M5A-3 外部链接协议安全

- `safeExternalUrl(url)` 规则：去除首尾空白；拒绝含 `[\u0000-\u001F\u007F\s"'<>\\]` 的输入；仅接受大小写不敏感的 `^https?://`；用 `new URL` 校验 `protocol` 为 `http:`/`https:` 且 `hostname` 非空；通过则返回 `https:`/`http:` URL 字符串，否则返回空字符串。
- 论文链接渲染先调用 `safeExternalUrl(paper.url)`：合法链接渲染 `<a class="paper-pdf-link" target="_blank" rel="noopener" ...>`；非法/空值/拒绝协议降级为不可点击 `<span class="paper-pdf-link ..." aria-disabled="true">🔗 PDF（链接不可用）</span>`，不再生成可执行锚点。
- `renderLinks()` 区分站内 `#/` 相对链接（无 `target`）与外部链接（必须通过 `safeExternalUrl`，`target="_blank" rel="noopener"`）；不安全外链降级为 `<span class="link-card-disabled">`。
- 验证矩阵覆盖：合法 HTTP/HTTPS、DOI（`https://doi.org/...`）、混合大小写协议、前导空白；`javascript:`、`data:`、`vbscript:`、控制字符、空白/制表符拆分、HTML 实体/百分号编码变体、反斜杠、`ftp:`、协议相对 `//host`、空值及非法 URL 全部拒绝；DOM 中无危险锚点、未执行不安全脚本。C 组共 20 例 `safeExternalUrl` 矩阵及真实论文页注入。
- 修复前 `javascript:` 论文链接可点击锚点复现已由修复后 C 组测试与 DOM 断言覆盖。

## 5. M5A-4 离线返回首页修复

- `sw.js` 新增 `offlineHomeHref()`：`new URL('./', self.registration.scope).pathname`，并做 HTML 属性转义；离线兜底页链接带 `data-offline-home="1"`，不再出现 `href="./"`，不硬编码域名/仓库路径。
- 验证：
  - `/blog` 项目子路径下 `/blog/posts/...` 与 `/blog/notes/...` 离线兜底均返回 `/blog/`（而非 `/blog/posts/`），点击返回首页打开缓存首页；SPA hash 深链接在离线状态下加载缓存外壳。
  - 根目录 scope `/` 下离线嵌套路由返回 `/` 并可点击返回离线首页；无个人域名/仓库路径硬编码。
- 既有首次安装、离线访问和 SW 原子安装契约由 `sw`、`sw-consistency`、`sw-upgrade` 与 `runtime-reliability` A2/D 组共同守护。

## 6. M5A-5 README 与维护文档同步

- README 更新：当前内容规模表（126 文章 / 302 论文 / 126 静态文章页 / 45 课程 / 74 学习资料 / 9 实验室 / 573 图谱节点 / 143 sitemap）、R1–R9 九个核心系列与 3 条学习路线、113 套正式测试、58 条冻结搜索评测 + R7/R8/R9 各 12 条领域评测、首屏 JS 576,625 B / 预算 640,000 B、M5A 架构与文档链接全部同步；历史阶段数字标注为历史快照。
- 新增 `scripts/check_readme_stats.py --check`：只读对比 README 内容统计表/系列范围/套装数/搜索评测口径/图谱统计与实时 `content_audit.run_audit()`、`run_tests.TESTS`、R7/R8/R9 评测集；本次输出 `README_STATS: PASS (5/5)`，证据 `docs/maintenance/m5a-reliability/readme-stats-check.json` 与 `.log`。`test68_maintenance_governance.py` 已加入 J 组守护该检查与 M5A 交付物；`.github/workflows/content-gate.yml` 已增加同一只读 `python scripts/check_readme_stats.py --check` 步骤，后续内容 PR 的内容门禁会主动发现 README 统计过期。
- `docs/maintenance/MAINTENANCE_GUIDE.md` 更新：当前基线、SW 发布与更新流程、版本一致性状态机、离线 scope 契约、路由错误处理契约、外部链接安全契约、M5B–M5E 待处理事项；保留 Content-R7/R8/R9/M4CR 历史基线引用与历史数字。
- 历史报告/证据不删除：`docs/content/robotics-r7/`、`robotics-r8/`、`robotics-r9/`、`docs/maintenance/m4c-governance/baseline.json` 等保持原样。

## 7. 测试、资源预算与治理结果

### 7.1 独立测试套件选择依据

M5A 选择新增独立正式套件 `tests/browser/runtime-reliability.spec.js`（注册到 `scripts/run_tests.py`，作为第 113 套），理由：

- 覆盖真实浏览器中的 SW 双版本生命周期、多标签页、IndexedDB 草稿/知识中心状态、离线 scope 与网络故障注入，属于既有 SW 单元/静态测试之外的跨模块运行时契约；
- 若强行并入 `sw-upgrade` 或 `sw-consistency` 会使套件职责混杂、执行时间与夹具跨度不可控；独立套件可复用 `openSite`/`switch-server` 等夹具并集中呈现 M5A 验收矩阵；
- 既有 112 套测试全部保留，`scripts/ci_shard_plan.py --shards 4` 确认 113 套四分片无重复遗漏，`runtime-reliability` 自动进入 shard-1（计划 `docs/maintenance/m5a-reliability/shard-plan.json`，plan_digest `da6440b70711`，shard 规模 29/27/28/29，四分片机制不变）。
- 套件 64 项检查：R0 静态契约（版本一致、离线 scope、路由统一解码、外链 helper）；A1 双版本与多标签页；A2 离线/安装失败/恢复；B1–B7 路由安全解码；C1–C5 外部链接协议；D1–D2 离线首页 scope。修正测试夹具 `tests/browser/helpers/version-server.js`、`tests/browser/fixtures/swsite/index.html`、`js/app.js` 以支持版本注入与 `GET_APP_VERSION`；既有硬编码 SW 版本的 `sw-upgrade.spec.js`、`learning-connections.spec.js`、`learning-progress.spec.js`、`search-discovery.spec.js` 同步更新至 `2026-12-18-2`，历史断言语义不变（`sw-upgrade` 25/25 PASS）。

### 7.2 本地检查与搜索评测（实测）

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 内容审计 `content_audit.py --ci` | `SUMMARY: PASS (areas=10 blockers=0 warnings=113 manualReviews=4)`；`posts=126 papers=302 graphNodes=573 staticPages=126 sitemap=143 eval=58 sw=2026-12-18-2 firstScreenJs=576625/640000 headroom=63375` | `content-audit-after.json/.log` |
| 资源预算 `resource_budget.py --check` | `SUMMARY: PASS (blockers=0)`；首屏 JS 576,625/640,000 B（余量 63,375 B）；首屏 CSS 208,859 B；搜索索引 1,005,104 B；图谱 630,956 B（573 节点）；`js/editor.js` 97,475 B 按需 | `resource-budget-after.json/.log` |
| 静态页一致性 `check_static_posts.py --check` | `校验对象: 静态文章 126 篇；sitemap 143 条`；`OK: 正文哈希 / 元数据哈希 / 静态页哈希 / SPA 映射 / sitemap 与权威源一致` | `static-posts-check.log` |
| SW 清单/版本一致性 | SW `2026-12-18-2`；`REQUIRED_ASSETS` 8/889,817 B、`OPTIONAL_CORE` 7/81,683 B、`OPTIONAL_ASSETS` 31/1,900,489 B、`FIRST_SCREEN_ASSETS` 7/816,404 B；全资产 46 项 / 2,871,989 B / digest `ea544248e7feb29a866ad5506100b67afbd3613cd2da63f6125918d2b4828dfd`；与 `sw-baseline.json` 一致 | `sw-baseline.json`、`resource-baseline.json`、`resource-budget-after.json` |
| 维护演练 `maintenance_drill.py` | `VERDICT: PASS`；模拟增量 `{'posts': 12, 'papers': 30, 'graphNodes': 42, 'staticPages': 12, 'sitemap': 12}`；故障注入 10/10 detected；正式内容不变 True | `maintenance-drill.json/.md/.log` |
| 58 条冻结搜索评测 | `dataReady=true`；`internal/UI/legacy` 指标及 58 条逐行结果与 Content-R9 证据完全一致（无变化） | `search-eval-58-m5a.json` |
| R7/R8/R9 各 12 条领域评测 | 各 12 行逐行结果、overall/recall/noResult 与 Content-R9 证据完全一致（`changedRows=[]`） | `search-eval-r7-m5a.json`、`search-eval-r8-m5a.json`、`search-eval-r9-m5a.json` |
| 真实 DOM 评测（58 条与 R9 领域） | DOM 58 结果与 Content-R9 证据逐行一致；DOM R9 12 条无重复/空结果正确，Top5 100% | `search-dom-58-m5a.json`、`search-dom-r9-m5a.json` |
| README 统计一致性 | `README_STATS: PASS (5/5)` | `readme-stats-check.json/.log` |
| 维护治理专项 `test68_maintenance_governance.py` | 156 项 PASS / 0 FAIL（含 113 套、四分片、当前基线、M5A 报告/矩阵/证据与契约） | `full-regression-summary.json/.md` |
| 完整本地回归（113 套，历史基线执行） | `PASS 113 / FAIL 0 / SKIP 0 / BLOCKED 0`（四分片 shard 0=29、1=27、2=28、3=29；`runtime-reliability` 64/64 PASS；总耗时 2064.2s，本地四分片并行）；最终代码提交 `0380cc1` 由远程 PR tests 四分片完整重跑全部 113 套并全绿 | `full-regression-summary.json/.md`、`local-shards/`、`full-regression-aggregate.log`、`ci-evidence.json` |
| 远程 CI（push tests / PR tests / content-gate） | 全部成功：push tests run [#50264608078](https://github.com/EricZhao666/blog/actions/runs/50264608078)（shard plan + shard 0/1/2/3 + 汇总门禁）；PR tests run [#50264615122](https://github.com/EricZhao666/blog/actions/runs/50264615122)（shard plan + shard 0/1/2/3 + 汇总门禁）；content-gate run [#50264615115](https://github.com/EricZhao666/blog/actions/runs/50264615115)（`relevant=true`，实际执行内容一致性/结构哈希/RSS/静态页/内容审计/README 统计一致性与隔离重建，`README_STATS: PASS (5/5)`） | PR #74 checks、`ci-evidence.json` |

### 7.3 资源与 SW 基线变化

- `js/app.js` 419,377→428,806 B（+9,429 B，功能新增：SW 版本握手/隔离/更新横幅、安全解码、外链协议校验）；`css/style.css` 206,498→208,003 B（+1,505 B，功能新增：横幅与降级链接样式）；首屏 JS 567,196→576,625 B，预算保持 **640,000 B** 未放宽；`js/editor.js` 保持 97,475 B 按需加载。
- SW `CACHE_VERSION` 按治理契约从 `2026-12-18-1` 递增至 `2026-12-18-2`，重记 `docs/maintenance/m4c-governance/sw-baseline.json` 与 `resource-baseline.json`；更新 `M4C_RESOURCE_BUDGET.csv`（B01/B05/B06/B07/B28/B31/B32/B33 等当前值与归因，保留历史版本数值）；`maintenance_drill.py` 的演练日期/SW 版本同步为 `2026-12-18` / `2026-12-18-3` 以避免与当前 SW 版本冲突（历史 R9 演练证据未改写）。

## 8. 未解决事项与风险说明

- 本阶段未发现阻断性未解决问题；真实浏览器 64 项、SW 既有套件、内容审计、资源预算、静态页、维护演练与搜索评测均通过。
- **已知设计权衡**：未刷新旧页面在隔离期间无法加载新版延迟模块（返回受控 503 并显示更新提示），需由用户确认后刷新恢复；这是为了避免静默混版、同时不自动刷新导致草稿/学习状态风险的有意设计。无 JS 的纯旧页面无法显示横幅时仍保持资源隔离，不会获得错误混版资源。
- **版本探测成本**：对已知版本客户端在每次版本敏感请求前探测服务器 `sw.js`（`VERSION_PROBE_TTL=0` 单飞，离线失败不缓存），换取服务器部署后旧页面能及时感知；后续若需要降低请求频率可在 M5B+ 评估，但需重新验证一致性窗口。
- **CI 稳定性整改记录**：首次推送 `f32bf72` 的远程 CI 暴露两处问题并已修复：① `.gitignore` 的 `*.log` 规则使 3 个证据日志未进入提交（J4 缺失 `before-fix-repro.log`/`runtime-reliability.log`/`static-posts-check.log`），已通过 `git add -f` 将 `docs/maintenance/m5a-reliability/` 及 `local-shards/` 下全部证据日志纳入版本控制；② 无握手旧页面 A1 测试在 CI 偶发命中“新 SW 已接管但 legacy 分类尚未完成”的时间窗而返回 200：已在安装阶段预分类并写入当前版本缓存，`activate` 建立分类门闩使版本敏感请求等待有界 400ms 分类结果，A1 同时改为 `polling:100` 显式等待旧窗口 controller 返回当前 `SW_VERSION` 后再请求；③ “稍后”延迟刷新偶发被延迟到达的 `update-ready` 通知重新弹起横幅：`showAppUpdateBanner` 尊重 `_appUpdateDismissed`（仅 `version-mismatch` 仍重新提示）；修复后 `runtime-reliability` 64/64、`sw-upgrade` 25/25、`sw-consistency`/`sw`/`initial-load-performance` 本地复测通过。
- **范围约束保留**：严格 CSP、`eval/new Function` 大规模替换、GitHub Pages 发布配置、分支/证据清理、147 个历史孤立节点、正式内容新增与搜索算法调整均未在 M5A 实施，留待 M5B–M5E（见维护指南第 15 节）。
- WARNING/MANUAL_REVIEW 保持既有内容现状（113 warnings、4 manual reviews，包含 147 个历史孤立节点与历史论文可选元数据缺失），未伪造元数据或批量改内容。

## 9. 交付物清单

- `docs/maintenance/M5A_RUNTIME_RELIABILITY_REPORT.md`（本报告）
- `docs/maintenance/M5A_TEST_MATRIX.csv`（22 行 M5A 测试矩阵）
- `docs/maintenance/m5a-reliability/`：
  - 修复前复现：`repro_before_fix.js`、`before-fix-repro.json`、`before-fix-repro.log`、`before-fix-sw-mixed.png`
  - 修复后浏览器验证：`runtime-reliability.log`
  - 审计/预算/基线：`content-audit-after.json/.log`、`resource-budget-after.json/.log`、`sw-baseline.json`、`resource-baseline.json`、`readme-stats-check.json/.log`、`static-posts-check.log`
  - 演练与搜索：`maintenance-drill.json/.md/.log`、`search-eval-58-m5a.json`、`search-eval-r7-m5a.json`、`search-eval-r8-m5a.json`、`search-eval-r9-m5a.json`、`search-dom-58-m5a.json`、`search-dom-r9-m5a.json`、`search-compare-m5a.json`
  - 分片与回归：`shard-plan.json`、`full-regression-summary.json/.md`、`full-regression-aggregate.log`、`local-shards/`（四片原始报告与封签）、`ci-evidence.json`（最终代码验证提交的 push tests / PR tests / content-gate 与 13 项 check-runs 证据）
- `README.md`、`docs/maintenance/MAINTENANCE_GUIDE.md`、`M4C_RESOURCE_BUDGET.csv`、`docs/maintenance/m4c-governance/{sw-baseline,resource-baseline,resource-budget-check}.json`、`tests/test68_maintenance_governance.py`、`scripts/check_readme_stats.py`、`scripts/maintenance_drill.py` 已同步。

## 10. 验收结论

验收结论：**M5A_PR_READY**。M5A-1～M5A-5 的实现、真实浏览器 64 项测试、既有 SW/功能回归、113 套完整四分片回归（本地历史基线 + 最终提交远程四分片全量重跑）、内容审计、资源预算、静态页一致性、SW 清单一致性、维护演练与搜索评测均已通过；远程 CI 对代码与测试验证提交 `0380cc162a6183ef8996d1fad014081b0bdffbbf` 的 push tests（run `50264608078`）、PR tests（run `50264615122`）、content-gate（run `50264615115`，`relevant=true` 且 `README_STATS: PASS (5/5)`）全部实际执行成功，证据固化于 `ci-evidence.json`。后续文档回填提交仅修改 `docs/maintenance/`，不改变已验收代码、测试与资源基线，PR #74 的最终状态以其 HEAD 的 checks 为准。

`M5A_PR_READY` 仅在全部本地检查、113 套完整回归、远程 push tests、PR tests、content-gate 全部实际执行并成功后写入；当前所有门禁均满足。
