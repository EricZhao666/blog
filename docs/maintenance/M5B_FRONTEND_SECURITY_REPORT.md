# M5B：前端动态执行消除与 CSP 安全加固报告

> 阶段：M5B（前端安全加固）  
> 分支：`security/csp-and-dynamic-execution-hardening`（基于 `main` `b65c962ff111f59ec42c7ba28b56e776657d773e`，PR #74 已合并）  
> 状态标记：**`M5B_PR_READY`**（待完整验收与 CI 成功后确认；不自动合并、不推送 main、不改变 GitHub Pages 发布方式）

## 1. 目标、基线与结论

### 1.1 基线与范围核对

- 内容基线未改变：**126 篇文章、302 篇论文、573 个图谱节点**；静态 HTML 共 **143 页**（126 篇 `posts/*.html` + 14 篇 `notes/*.html` 详情 + `notes/index.html` + `index.html` + `404.html`）。
- 正式测试注册表原为 **113 套**（M5A 结束后），M5B 新增第 114 套 `csp-security`，总数 **114 套**；CI 四分片调度结构保持 `--shards 4` 不变。
- 首屏 JS（部署前基线，M5A）：**576,625 B** / 硬预算 **640,000 B** / 余量 **63,375 B**；SW `CACHE_VERSION=2026-12-18-2`。
- 部署路径：GitHub Pages 项目子路径 `/blog/`，无法设置 HTTP 响应头；正式 CSP 通过页面 `<meta http-equiv="Content-Security-Policy">` 下发，Report-Only 与可控响应头验证在本地测试服务器进行。
- M5A 契约完整保留：SW 立即激活 + 旧客户端版本隔离 + 用户受控刷新、`safeDecodeURIComponent` 路由安全解码、`safeExternalUrl` 外链协议白名单、`offlineHomeHref()` 离线首页 scope 处理。

### 1.2 验收结论

| 项目 | 结果 |
| --- | --- |
| 生产第一方 JS 动态执行点 | 移除 `js/app.js` 两处（`eval` 全局探测、`new Function` 解析 `POSTS`），42 个第一方 JS 静态扫描无 `eval`/`new Function`/字符串定时器/`document.write` |
| 143 页 CSP meta | 全部统一部署最终严格策略，无内联 `<script>`/内联事件属性/内联 `<style>`/`style="..."`（仅保留非执行 JSON-LD） |
| CSP Report-Only 基线 | 可控响应头服务器 + 真实浏览器 13 场景：**0 页面违规 / 0 服务器上报 / 0 场景异常** |
| 正式 CSP 真实阻断 | 内联脚本、`eval`/`new Function`、字符串 `setTimeout`、`onclick`、外域脚本、外域 `connect-src`/`img-src`/`frame-src`、内联样式、`base-uri`、`worker-src`/`font-src`/`object-src`/`form-action` 均真实阻断且恶意代码未执行 |
| DOM 恶意输入 | Markdown 11 类恶意输入、DOMPurify 缺失/加载失败降级、危险 URL 协议、课程/文章元数据、搜索反射、图谱节点、非法 Unicode、SVG/内联事件均安全净化或转义，无执行 |
| 安全专项测试 | `tests/browser/csp-security.spec.js` **49/49 PASS** |
| M5A 浏览器断言 | `tests/browser/runtime-reliability.spec.js` **64/64 PASS** |
| 既有 113 套正式回归 | 全部通过（详见第 7 节与 `m5b-security/full-regression*.log`） |
| 内容审计 | **0 BLOCKER**（113 WARNING / 4 MANUAL_REVIEW，均为既有内容现状与人工确认项） |
| 首屏 JS | **586,019 B ≤ 640,000 B**，余量 **53,981 B**（预算未放宽） |
| SW 版本与摘要 | `CACHE_VERSION=APP_VERSION=2026-12-21-1`；治理基线与 M5B 证据副本一致，50 项 / 2,882,674 B / digest `7dc1675f038cc3f39a74c9b7833f6941a2fda0930cb3a753612112ce3e68d5a6` |
| 搜索评测 | 58 条冻结评测 + R7/R8/R9 各 12 条领域评测无实质退步（逐行结果与 Content-R9 基线一致） |
| CI | push tests / PR tests / content-gate 结果见 PR 与最终 CI 证据（本报告不代替 CI 实际执行） |

## 2. 安全审计：生产加载链与动态执行点

审计范围覆盖 `index.html`、`404.html`、`posts/*.html`、`notes/*.html`、`notes/index.html`、`js/app.js`、`js/editor.js`、课程/知识中心/搜索/知识图谱/实验室按需脚本、Markdown 渲染与 DOMPurify 净化、Giscus 第三方脚本/样式/iframe、Service Worker 与 manifest、内联脚本/样式/事件处理器及 `vendor/*`。完整机器可读清单见 `docs/maintenance/m5b-security/dynamic-execution-audit.csv`。

### 2.1 动态执行点与替代方案

| 编号 | 原位置 | 调用链与实际用途 | 分类 | M5B 处理 |
| --- | --- | --- | --- | --- |
| D1 | `js/app.js` `dataReady(key)` 的 `eval('typeof ' + DATA_GLOBALS[key])` | 路由/按需资源就绪检查 → 判断 `COURSES`/`COURSE_NOTES`/`PAPERS`/`CODE_LIBS` 是否已加载 | **真正的动态代码执行**（可用静态映射替代） | 改为静态映射 `DATA_READY`：每个 key 对应 `function(){ return typeof X !== 'undefined'; }`；未知 key 安全返回 `false`；无任何代码求值 |
| D2 | `js/app.js` `parsePostsSource(text)` 的 `new Function(...)` | `probeDeploymentVersion` 获取部署端 `js/data.js` → 解析 `POSTS` 用于旧版本/缺失引用确认 | **真正的动态代码执行**（解析数据却执行整段 JS） | 替换为受限递归下降字面量解析器：仅支持单/双引号字符串及转义、数字、`true/false/null`、数组、对象、注释、尾逗号；支持受限 `POSTS.push(<字面量>)` 追加（版本探测合成新文章场景）；拒绝函数、模板字符串、任意表达式；跳过 `__proto__`；绝不执行输入 |
| D3 | `js/editor.js` textarea、预览与导出 | 编辑器路由 → 用户 Markdown/代码文本展示、DOMPurify 预览、Blob 导出 | **代码编辑器中展示的文本**（非动态执行） | 保持文本展示/导出语义；无 `eval`/`new Function`；预览继续经 DOMPurify 严格净化；事件改 `data-editor-action` 委托 |
| D4 | 18 个实验室脚本（`js/robot-*`、`pid-*`、`oee-*`、`spc-*`、`kalman-*`、`path-planning-*`、`motion-profile-*`、`agv-*`、`hand-eye-*`） | 实验室路由 → early-loader 按需预加载 → app 路由渲染 → 确定性计算 + Canvas/SVG 演示 | **必须运行的可信同源代码**（非用户代码执行） | 全部保留，不删功能；同源静态脚本，无用户可控动态执行入口；CSP `script-src 'self'` 约束；SW `OPTIONAL_ASSETS` 离线覆盖保持 |
| D5 | `js/early-loader.js`、`js/app.js` 的 `loadScriptOnce`/`injectScriptTag` | 按路由构造同源 `<script src="相对路径">` 按需加载 Markdown/净化/编辑器/搜索/实验室脚本 | 可信脚本加载（不是动态代码执行替代品） | 路径全部硬编码为同源相对路径；未使用 `document.write` 或字符串定时器；失败有界重试；CSP 只允许 'self' |
| D6 | Giscus 评论（`setupGiscus`） | 文章页 → 创建 `https://giscus.app/client.js` 脚本及评论 iframe | 显式第三方信任组件 | CSP `script-src`/`style-src`/`frame-src` 仅显式白名单 `https://giscus.app`；不放宽为通用 https 或 `unsafe-inline` |
| D7 | Markdown 渲染 `renderMarkdown` | `marked.parse` → `DOMPurify.sanitize` → DOM；库缺失/加载失败降级 | 净化后的展示文本 | DOMPurify 严格配置；失败降级为转义 `<pre class="markdown-fallback">`；CSP 作为第二道防线 |
| D8 | `vendor/marked.min.js`、`vendor/purify.min.js`、`vendor/highlight.min.js` | 同源按需加载的第三方库 | 可信同源 vendor | 固定版本随仓库托管；扫描无动态执行原语；不引入远程 CDN |
| D9 | 内联脚本/内联事件/内联样式（`index.html`、`404.html`、静态页模板、`app.js` 动态 HTML） | 页面加载初始化、主题切换、移动端菜单、代码高亮、动态卡片交互与柱状宽度 | 需要移除的 CSP 阻断点 | 外置 `js/early-loader.js`、`js/theme-init.js`、`js/static-page.js`、`js/404.js`、`css/404.css`；动态 HTML 改 `data-*` 事件委托；柱宽改 CSSOM `style.width`；搜索/代码库/编辑器提示改工具类 |

### 2.2 未发现的其他动态执行点

- 42 个第一方生产 JS 文件静态扫描未发现 `eval(`、`new Function`、字符串 `setTimeout`/`setInterval`、`document.write`；未发现 `srcdoc`/`javascript:` 可执行拼接。
- `vendor/*` 与实验室脚本为可信同源脚本；安全专项保留动态执行探针，验证即使有注入也会首先被 CSP 阻断。
- 没有用 `setTimeout(string)`、字符串 Function 构造器、动态 script 注入等方式绕过“移除 eval/new Function”的要求；同源动态 script 注入只用于加载硬编码静态资源，且被 `script-src 'self'` 约束。

## 3. CSP Report-Only 兼容性基线

### 3.1 方法

- 新增可控响应头本地测试服务器 `tests/browser/helpers/csp-server.js`：可设置响应头 CSP / Report-Only、剥离页面 meta CSP、收集 `report-uri` 上报、支持故障注入与内存覆盖。
- 新增真实浏览器审计脚本 `scripts/csp_report_only_audit.js`：从 `index.html` 读取最终策略，以 `Content-Security-Policy-Report-Only` 响应头（等值策略、剥离 meta）遍历生产场景，同时采集页面 `securitypolicyviolation` 事件与服务器上报。
- 证据：`docs/maintenance/m5b-security/csp-report-only-baseline.json` 与 `.log`。环境：真实 Chromium 146（本地 VM 通过系统 Chromium；CI 使用 Playwright 锁定 Chromium）。

### 3.2 覆盖场景与结果

13 个场景：`home-search-deeplink`、`spa-routes`、`static-article`、`static-notes`、`knowledge-center`、`knowledge-graph`、`editor`、`labs`、`external-paper-links`、`giscus-mock`、`sw-initial-install`、`sw-upgrade`、`sw-offline`。最终策略下：

- 页面违规事件：**0**
- 服务器 Report 上报：**0**
- 场景异常/错误：**0**
- 外部主机拦截到：`giscus.app`（仅 mock 的评论依赖，策略显式白名单）

### 3.3 首轮审计发现与处理

首轮 Report-Only 审计发现 Giscus 评论区会从 `https://giscus.app/default.css` 注入样式表，在 `style-src 'self'` 下触发 `style-src-elem` 违规。处理：将 `https://giscus.app` 显式加入 `style-src`（与 `script-src`、`frame-src` 一致的最小域白名单），随后重跑 13 场景基线为 0 违规；未使用通用 `unsafe-inline`。

### 3.4 按指令分类的违规矩阵

完整矩阵见 `docs/maintenance/m5b-security/csp-violation-matrix.csv`，摘要如下：

| 指令 | 最终策略 | 当前基线违规 | 生产来源与处理 |
| --- | --- | --- | --- |
| `default-src` | `'self'` | 0 | 兜底默认同源 |
| `script-src` | `'self' https://giscus.app` | 0 | 内联脚本全部外置；动态事件改 data 属性委托；Giscus 显式白名单；无 `unsafe-inline`/`unsafe-eval` |
| `style-src` | `'self' https://giscus.app` | 0（首轮 Giscus 样式表违规已通过白名单修复） | 内联样式改工具类/CSSOM；离线页改外置 `css/offline.css`；无内联 `<style>` |
| `connect-src` | `'self'` | 0 | 全部同源 fetch（data.js、content-links.json、文章正文、搜索索引、SW 版本检查）；无第三方遥测 |
| `img-src` | `'self' data: blob: https:` | 0 | 本地图标/data/blob；外链图片（Markdown 与编辑器预览）需 `https:`，不使用 `http:` 或通配 `*` |
| `font-src` | `'self'` | 0 | 无远程字体/CDN，收敛同源 |
| `frame-src` | `https://giscus.app` | 0 | 仅 Giscus 评论 iframe；Markdown iframe 被净化 |
| `worker-src` | `'self'` | 0 | 不允许 blob/data Worker 执行不可信脚本；blob Worker 被真实阻断 |
| `object-src` | `'none'` | 0 | 禁止 object/embed 插件内容 |
| `base-uri` | `'self'` | 0 | 阻止注入 `<base>` 劫持相对脚本路径 |
| `form-action` | `'self'` | 0 | 阻止恶意外部表单提交/外泄 |
| `manifest-src` | `'self'` | 0 | 同源 manifest |
| 离线兜底页 | `default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'` | 0 | 离线页无脚本执行面；样式外置 |

## 4. 正式 CSP 策略与适用范围

### 4.1 正式策略

```text
default-src 'self'; script-src 'self' https://giscus.app; style-src 'self' https://giscus.app; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-src https://giscus.app; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'
```

### 4.2 部署范围与实现位置

- `index.html`、`404.html`、`gen_post_pages.js` 的 `pageShell`、`gen_notes_pages.js` 的 `pageShell`；重建后覆盖 126 篇静态文章页 + 14 篇笔记详情页 + 笔记索引 + 首页 + 404，共 **143 页**，策略字符串完全一致。
- 模板重建流程：`node gen_notes_pages.js` 与 `node gen_post_pages.js --sync`；`data/static-post-pages.json`、`js/post-slugs.js`、`sitemap.xml` 已同步重建。
- 离线兜底页：`sw.js offlineResponse()` 使用独立严格 CSP `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'">`，通过 `new URL('./css/offline.css', self.registration.scope).href` 加载外置样式，移除原内联 `<style>`。
- 策略只使用标准指令；无 `unsafe-eval`、无通用 `unsafe-inline`；`img-src` 的 `https:` 是对编辑器/Markdown 外链图片预览的显式折中，不扩大脚本/样式/连接来源。

### 4.3 meta CSP 与 GitHub Pages 限制（如实记录）

- GitHub Pages 标准部署**不能配置 HTTP 响应头**，因此正式策略是页面内 `<meta http-equiv="Content-Security-Policy">`，不是声称已部署响应头策略。
- meta 形式不支持 `frame-ancestors`、`report-uri`、`report-to`、`sandbox` 指令；也不支持 Report-Only 模式。本阶段未在正式页面加入这些无效指令（安全专项 S2 会静态断言其不存在）；`frame-ancestors` 等防点击劫持能力需在未来支持响应头的托管平台上才能真正落地，当前仍受 GitHub Pages 平台能力限制。
- 正式页面不发送生产 CSP 报告（无 `report-uri`）；Report-Only 采集仅在本地可控响应头测试环境完成，证据已归档。
- 不存在“响应头已配置”的虚假声明；所有正式策略均可在页面源码和 143 页静态扫描中核对。

## 5. DOM 安全与恶意输入测试

安全专项 `tests/browser/csp-security.spec.js` 共 49 项检查（S1–S15），全部在真实 Chromium 中执行，验证“恶意代码没有执行”而非只匹配 CSP 字符串：

- **S1–S5 静态治理**：143 页同一 CSP meta、126 文章页/14 笔记详情纳入扫描；要求原则指令齐全且无 `unsafe-eval`/`unsafe-inline`；meta 不含不支持指令；42 个第一方 JS 无动态执行原语；`dataReady`/`parsePostsSource` 替代验证；`editor.js` 仅展示/导出；`early-loader`/404 外置；SW 离线严格 CSP、新增资源纳入预缓存、18 个实验室脚本全部保留。
- **S6–S8 CSP 生效与报告链路**：Report-Only 下内联脚本不阻断但产生 `disposition=report` 事件并通过 `report-uri` 到达服务端；无响应头时仅页面 meta 生效；正式策略下真实阻断内联 `<script>`、`eval`/`new Function`、字符串 `setTimeout`、内联事件 `onclick`、外域脚本、外域 `fetch`、外域图片与 iframe、内联 `<style>`；同时验证可信 CSSOM `style.width`（`data-bar-width`）仍工作、首页无 pageerror。
- **S9 解析替代**：受限字面量解析支持注释/尾逗号/转义，拒绝函数表达式/模板字符串且不执行；`dataReady` 对未知键返回 `false`。
- **S10 Markdown 注入**：覆盖 `<script>`、`img onerror`、`svg onload`、`iframe`、`javascript:`、`data:`、`onclick`、mXSS、`details`、`video`、`form` 等 11 类恶意输入，净化后无脚本节点/事件属性/危险协议且未执行；正常标题/表格/代码/外链保持；代码块中的 `<script>` 只作为文本；DOMPurify 缺失与脚本加载 500 时均降级为转义 `<pre>` 且不执行危险 HTML。
- **S11 搜索与 Unicode**：搜索关键词反射恶意 HTML/SVG 被转义不执行，正常搜索仍返回结果；孤立代理 `\uD800`、NUL `\u0000`、RLO `\u202E` 不抛错；非法 percent 路由经安全解码不崩溃。
- **S12 元数据与图谱**：课程元数据、课程详情页、用户文章元数据与内联正文、服务端 `data/posts/<id>.md` 覆盖正文、图谱节点文本/标题/非法 href 均按不可信数据处理。审计中还发现并修复了 `renderCourses`/`renderCourseDetail` 中 `course.year` 未转义的产品问题（两处改为 `escapeHtml(course.year)`），使恶意课程元数据无法注入 SVG/HTML。
- **S13–S15 编辑器、Giscus 与剩余指令**：编辑器 DOM 无内联 `onclick/onchange/onkeydown`，设置面板与预览交互保持；Giscus 白名单内脚本/样式/iframe 零 CSP 违规，白名单外脚本仍被阻断；`base-uri` 阻止外部 `<base>`；`worker-src`/`font-src`/`object-src`/`form-action` 均产生阻断违规。

## 6. 产品修复与兼容性改造

1. **`js/app.js`**：移除两处动态执行；所有动态 HTML 内联事件改为 `data-*` 属性 + `initDelegatedActions()`（click + Enter/Space 委托）；柱状宽度改 `data-bar-width` + `applyBarWidths(root)`（覆盖首页、学习路线进度、统计填充）；内联 margin 改 `.search-wrap--spaced`/`--spaced-lg`；代码库提示改 `.code-lib-note`；修复 `course.year` 两处 XSS 转义缺口。
2. **`js/editor.js`**：`#editorPostPicker` 改 `data-editor-post-picker="1"`；动作按钮改 `data-editor-action="exit-edit/save-draft/save-history/toggle-history/export/toggle-settings/clear-legacy"`；`#editorSettings` 改用 `hidden` 属性；预览错误改 `.editor-preview-error`；新增 `setupEditorActions()` 委托并在 `setupEditorListeners()` 调用。
3. **`css/style.css`**：追加 `.search-wrap--spaced`、`.search-wrap--spaced-lg`、`.code-lib-note`、`.editor-preview-error` 及 `[hidden]` 显示规则，保持视觉一致。
4. **模板与静态页**：`index.html` 外置 M4B-1 early-loader；`404.html` 外置 `/blog/js/404.js` 与 `/blog/css/404.css`（子路径安全）；`gen_post_pages.js`/`gen_notes_pages.js` 外置主题初始化与静态页交互脚本，统一 pageShell 含 CSP meta。
5. **`sw.js`**：版本与 `APP_VERSION` 同步为 `2026-12-21-1`；`REQUIRED_ASSETS` 增加 `./css/offline.css`、`./js/early-loader.js`；`OPTIONAL_CORE` 增加 `./js/theme-init.js`、`./js/static-page.js`；`FIRST_SCREEN_ASSETS` 增加 `css/offline.css`、`js/early-loader.js`；离线兜底页独立严格 CSP 并外置样式。
6. **测试适配**：旧测试中的 `button[onclick="..."]` 选择器改 `data-editor-action`；SW 版本期望更新为 `2026-12-21-1`；`runtime-reliability.spec.js` 的 `buildVersionedSite()` 不再向 `index.html` 注入内联脚本，而是把版本标记追加到已预缓存的 `js/early-loader.js`（严格 CSP 下离线仍可用）；`initial-load-performance.spec.js` 首屏脚本集合更新为 5 项（新增外置 early-loader）；`test7.js` 静态页主题初始化断言更新为外置脚本；历史 `legacy-v1.html` 保持无 CSP 以继续测试旧客户端隔离。

## 7. 回归、资源预算与治理基线

### 7.1 测试与 CI

- 新增正式套件：`csp-security`（`tests/browser/csp-security.spec.js`，49 项真实浏览器断言，注册在 `scripts/run_tests.py`，进入 `GROUPS['browser']`）；注册表总数 114，四分片计划自动将其分入 shard-2（`maintenance-governance` 同片），机制未改。
- 新增辅助：`tests/browser/helpers/csp-server.js`（可控 CSP 响应头/Report-Only 服务器）、`scripts/csp_report_only_audit.js`（13 场景基线采集）。
- 本地验证环境说明：VM 中 Playwright 1.64.1 期望 revision 1248 与预装浏览器 revision 1169 不匹配，本地回归通过 `PW_EXECUTABLE=/usr/local/bin/chromium`（新脚本）与临时 `NODE_OPTIONS=--require /tmp/pw-patch.js` shim（既有测试）使用系统 Chromium 146 执行；该 shim **不在仓库内**、不提交。CI 按既有 workflow 使用 `npx playwright install --with-deps chromium` 与 `PW_CHANNEL=chromium`。
- 全量结果（本地，详见 `m5b-security/full-regression-summary.json/.md`）：114 套注册表全部 PASS；M5A `runtime-reliability` 64/64；M5B `csp-security` 49/49；`static-posts-seo` 60/60（最终树直接 spec 运行，2 核 VM 耗时 606.7s，`run_tests.py` 默认 600s 超时仅是本机慢机/并发限制）；`initial-load-performance` 49/49；`wikilink-version-consistency` 17/17。失败套件均已在最终树隔离重跑通过，完整逐套结果见 JSON。
- 本地 Chromium 146 兼容性适配（不降低断言）：`runtime-reliability.spec.js` 在导航到 SW 503 兜底文档后重新切换 offline 状态以保持离线模拟（64 项断言不变）；`image-lightbox.spec.js` 的 reduced-motion 滚动恢复测试先将目标图片滚入视口再记录 y0（原写法在未改动的 M5A 基线上同样复现 `240 -> 575`，属本地 Chromium 自动滚动/平滑滚动行为，断言未弱化）。
- 修复的真实回归：受限 `parsePostsSource` 在初版仅解析初始数组后，`wikilink-version-consistency` 第 17 项暴露部署端 `POSTS.push({...})` 增量场景未被识别；已扩展为仅接受受限 `POSTS.push(<字面量>)` 追加（仍拒绝函数/模板字符串/任意表达式并跳过 `__proto__`），该套件重跑 17/17 PASS，并在 `csp-security` S9 增加对应解析与拒绝函数表达式断言。
- GitHub Actions push tests / PR tests / content-gate 尚未执行：当前 VM 无 GitHub 凭据（`GITHUB_TOKEN` 为空、`gh auth status` 未登录、HTTPS 远端无法认证），已在限制章节如实记录，未虚假宣称 CI 成功。

### 7.2 内容/静态/搜索与 SW 一致性

- `python scripts/content_audit.py --ci`：**0 BLOCKER**，126/302/573/126/143/58 规模与稳定 ID 摘要不变；WARNING 113（论文可选摘要既有缺失等）、MANUAL_REVIEW 4（外链/主题/预算/人工核对）。
- 静态页/RSS/sitemap/图片：`check_static_posts.py --check`、`node gen_post_pages.js --check`、`node gen_notes_pages.js --check`、`python gen_feed.py --check`、`scripts/check_images.py` 全部 PASS。
- 搜索评测：58 条冻结评测与 R7/R8/R9 各 12 条领域评测逐行结果与 Content-R9 基线一致（无实质退步，证据见 `docs/maintenance/m5b-security/search-*`）。
- SW：`CACHE_VERSION=APP_VERSION=2026-12-21-1`；`docs/maintenance/m4c-governance/sw-baseline.json`、`resource-baseline.json` 已刷新；M5B 副本保存于 `docs/maintenance/m5b-security/`；M5A 历史快照 `docs/maintenance/m5a-reliability/sw-baseline.json` 保留为 `2026-12-18-2` 未被覆盖。

### 7.3 性能与资源预算变化

| 指标 | M5A 基线 | M5B 当前 | 变化 | 归因 |
| --- | ---: | ---: | ---: | --- |
| 首屏 JS 合计 | 576,625 B | **586,019 B** | +9,394 B | 资源调度变化 + 功能新增 |
| 首屏 JS 预算 | 640,000 B | 640,000 B | 0 | 未放宽 |
| 首屏 JS 余量 | 63,375 B | **53,981 B** | -9,394 B | — |
| `js/early-loader.js` | 0（内联） | 2,568 B | +2,568 B | 内联脚本外置（资源调度变化） |
| `js/app.js` | 428,806 B | 435,632 B | +6,826 B | 动态执行消除 / 事件委托 / 转义修复 |
| `js/data.js` / `js/user-posts.js` / `js/knowledge.js` | 67,525 / 205 / 80,089 | 不变 | 0 | 内容未改 |
| 首屏 CSS | 208,859 B | 209,251 B | +392 B | 安全工具类与离线/404 样式语义 |
| `js/editor.js`（按需） | 97,475 B | 98,752 B | +1,277 B | 编辑器事件委托改造 |
| 搜索索引 / 图谱数据 | 1,005,104 / 630,956 B | 不变 | 0 | 内容未改 |
| SW 全资产 | 46 项 / 2,871,989 B | 50 项 / 2,882,674 B | +4 项 / +10,685 B | 新增 CSP 外置资源与 SW 清单同步 |
| SW 清单 REQUIRED / CORE / OPTIONAL / FIRST_SCREEN | 8/7/31/7 项 | 10/9/31/9 项 | +2/+2/0/+2 | 离线与首屏外置资源纳入 |

更新后的统一预算表：`docs/maintenance/M4C_RESOURCE_BUDGET.csv`（B01/B05/B06/B07/B09/B28–B33/B47 等当前行已同步）；M5B 证据副本：`docs/maintenance/m5b-security/resource-budget-after.json`、`resource-baseline.json`、`sw-baseline.json`。

## 8. 已知限制与未解决问题

1. **GitHub Pages 响应头能力限制**：无法设置 CSP 响应头，只能页面 meta；meta 不支持 `frame-ancestors`、`report-uri`、`report-to`、`sandbox`，也无法在生产启用 Report-Only。若未来迁移到支持响应头的托管平台，应将 143 页 meta 策略提升为响应头并补充 `frame-ancestors 'none'`（或按站点嵌入需求评估）与受控报告端点。
2. **Giscus 白名单**：`https://giscus.app` 必须保留在 `script-src`、`style-src`、`frame-src`；若 Giscus 更改资源域名，CSP 会阻断评论组件，需要重新评估并更新策略、基线与报告。
3. **`img-src` 保留 `https:`**：为保留编辑器外链图片预览及 Markdown 外链图片功能，显式允许任意 `https:` 图片（不含 `http:`/通配 `*`）。这是功能与安全的折中；若后续改为同源图片代理或严格仅允许本地图片，可收紧为 `'self' data: blob:`，但需同步修改编辑器预览契约与测试。
4. **无生产 CSP 违规遥测**：meta CSP 不支持 report-uri，生产端无法自动采集违规；回归依赖 `csp-security` 真实浏览器测试与本地 Report-Only 审计。后续新增第三方资源时必须人工更新策略并重跑基线。
5. **实验室可信代码**：实验室脚本仍为可执行同源 JS（受控于同源与 CSP）；若未来允许用户自定义 JavaScript 实验，必须单独设计 iframe sandbox/独立源等沙箱执行边界，不得直接在主页面执行不可信代码。
6. **147 个历史孤立图谱节点**与论文可选摘要缺失等 113 条 WARNING 属既有内容现状，不在 M5B 范围批量修改，保留人工审查项。
7. **本地验证环境**：VM 预装浏览器修订与 Playwright 锁定修订不一致，本地使用系统 Chromium 146 与临时 shim 完成验证；CI 使用标准 `npx playwright install chromium`。该环境差异不影响仓库契约，但本地未替代最终 CI 结论。
8. **远程推送与 PR 未完成**：当前执行环境 `GITHUB_TOKEN` 长度为 0、`GH_TOKEN` 为空、`gh auth status` 未登录，`git push --dry-run` 因无法读取 HTTPS 用户名失败；因此未创建远端分支/PR，也未触发 push tests、PR tests、content-gate。代码与证据已提交到本地独立分支 `security/csp-and-dynamic-execution-hardening`；配置有效 GitHub 凭据后需执行 push 并创建独立 PR，以仓库 CI 结果作为最终远程验收。

## 9. 交付物与证据索引

- 主报告：`docs/maintenance/M5B_FRONTEND_SECURITY_REPORT.md`（本文）
- 测试矩阵：`docs/maintenance/M5B_TEST_MATRIX.csv`
- 动态执行点审计：`docs/maintenance/m5b-security/dynamic-execution-audit.csv`
- CSP 违规矩阵：`docs/maintenance/m5b-security/csp-violation-matrix.csv`
- 正式 CSP 文本：`docs/maintenance/m5b-security/formal-csp.txt`
- Report-Only 基线：`docs/maintenance/m5b-security/csp-report-only-baseline.json`、`.log`
- 安全专项测试日志：`docs/maintenance/m5b-security/csp-security.log`
- 运行可靠性（M5A 64 项）日志：`docs/maintenance/m5b-security/runtime-reliability.log`
- 全量回归证据：`docs/maintenance/m5b-security/full-regression*.log`、`full-regression-summary.json/.md`
- 内容审计：`docs/maintenance/m5b-security/content-audit-after.json`、`.log`
- 资源预算/SW：`docs/maintenance/m5b-security/resource-budget-after.json`、`.log`、`resource-baseline.json`、`sw-baseline.json`
- 维护演练：`docs/maintenance/m5b-security/maintenance-drill.json`、`.md`、`.log`
- 搜索评测与比较：`docs/maintenance/m5b-security/search-eval-*.json`、`search-dom-*.json`、`search-compare-m5b.json`
- README 统计检查：`docs/maintenance/m5b-security/readme-stats-check.json`
- 分片计划：`docs/maintenance/m5b-security/shard-plan.json`
- 历史证据保留：`docs/maintenance/m5a-reliability/`（2026-12-18-2 快照）、`docs/maintenance/m4c-governance/`、`docs/maintenance/m4cr-growth/`、`docs/content/robotics-r9/` 等未删除。
- 分支与 PR：独立分支 `security/csp-and-dynamic-execution-hardening` 上创建独立 PR；**不自动合并、不推送 main、不改变 Pages 发布方式、不删除正式功能或历史证据**。验收通过后由交付标记 `M5B_PR_READY` 标识。
