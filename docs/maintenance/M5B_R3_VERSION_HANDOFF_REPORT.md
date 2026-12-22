# M5B-R3：M5A → M5B 首次刷新版本交接修复报告

## 1. 问题与范围

真实 M5A → M5B 升级场景中，用户在 M5A 编辑器留下未保存草稿，服务器发布 M5B 后旧页面保持隔离；用户第一次点击“立即刷新”时，编辑器正文请求可能被旧 Service Worker 的版本隔离逻辑以 HTTP 503 拒绝，需要第二次刷新才恢复。本报告记录最小修复、真实浏览器回归与完整验收证据。

## 2. 修复根因

### 2.1 controller 握手时序竞态

旧 M5A 页面在 worker `statechange === 'installed'` 即显示“立即刷新”，同步点击后导航由旧 V1 SW 处理；V2 HTML/JS 从网络加载后，V2 `js/app.js` 直接向仍为 V1 的 controller 发送 `CLIENT_HELLO {version: V2}`，V1 判定不兼容并把新文档记入 `_legacyClientIds`，随后的正文请求被 V1 `guardVersionSensitive` 返回 503。

### 2.2 新 worker 在首屏加载链期间激活丢失

旧页面点击刷新发生 race 时，V2 worker 可能停在 waiting；在首屏延迟加载期间过早调用 `self.skipWaiting()`，Chromium 可能丢失激活机会，导致页面已是 V2 但 controller/active 仍为 V1、双版本缓存并存。修复后 `js/app.js` 在发送 `SKIP_WAITING` 前等待页面 `load`、已跟踪的 fetch/动态脚本请求落定并保持 350ms 网络静默窗口；`sw.js` 的 `SKIP_WAITING` 保持直接 `self.skipWaiting()`。

## 3. 文件变更

- `js/app.js`：发送 `CLIENT_HELLO` 前查询 controller 版本并仅在兼容且 controller 未变化时握手；引入页面网络静默门控（350ms）跟踪 5 处 fetch、动态脚本与 early script Promise；兼容 waiting worker 在静默后触发 `SKIP_WAITING` 并去重；APP_VERSION 升级为 `2026-12-22-1`。
- `sw.js`：新增 `_freshClientIds` 记录本 SW 处理导航的 `e.resultingClientId`；`classifyExistingClients()` 对兼容版本与本 SW 新文档不标记 legacy；`guardVersionSensitive()` 保留 server-newer 探测并增加 400ms 有界复核；`CLIENT_HELLO` 兼容时清理 legacy，导航时不清除旧 `e.clientId` 的 legacy 隔离；CACHE_VERSION 升级为 `2026-12-22-1`。
- `tests/browser/version-handoff.spec.js`：新增真实浏览器正式回归 41 项。
- 测试注册表、治理契约、资源预算/基线、README、CI checkout 历史深度与 R3 证据目录同步。

## 4. 复现证据与修复证据

V1 由实际 M5A 提交 `b65c962ff111f59ec42c7ba28b56e776657d773e` 经 `git archive` 导出（非字符串模拟），V2 使用 PR #75 工作树。`tests/browser/version-handoff.spec.js` 覆盖 A 首次手动刷新、B 旧页版本隔离、C 多标签页、D 弱网并发延迟、E 离线回退、F 安装失败回退，共 6 场景 41 项断言全部通过（41/41），并记录完整事件时序至 `docs/maintenance/m5b-r3/m5b-r3-event-timeline.json`。

- 首次手动刷新后编辑器正常加载，未保存草稿准确恢复，正文请求返回 200 无 503。
- 首次刷新后 active/controller 均为 V2、无 waiting worker、仅保留 V2 缓存实例。
- 旧页面在刷新前继续拒绝不兼容延迟资源（503 + `X-App-Version-Mismatch: 1`），未加载 V2 模块。
- 多标签页各自独立升级、弱网并发、离线/弱网及安装失败回退、无多余刷新、无未捕获异常。
- 已知限制：M5A 旧页面同步 installed 点击且首屏 HTML 网络延迟超过 M5A `NAV_TIMEOUT_MS=150ms` 时，旧 V1 SW 会按原有快照策略返回 V1 缓存页面；为保持旧版本不可变代码边界不修改 V1/旧缓存。

## 5. 测试数量与回归

- 正式套件总数：**115 套**（保留既有 114 套，新增第 115 套 `version-handoff`）；四分片调度结构保持不变。
- M5B-R3 真实浏览器回归：`version-handoff` **41/41**。
- M5A 运行可靠性：`runtime-reliability` **64/64**。
- M5B 安全专项：`csp-security` **49/49**。
- 搜索评测：58 条冻结集、R7/R8/R9 各 12 条领域集、DOM 58 条集，与 M5B 基线逐行相同、零退步。
- 本地四分片结果：shard 1 29/29、shard 3 29/29；shard 0 除 `static-posts-seo` 因本机宿主机 CPU 显著慢于 CI 预算触发 600s 单套件超时外其余 28/28 通过，随后单独运行 `static-posts-seo` 为 **60/60 PASS**；shard 2 仅 `audit` 首轮因本机访问外部 giscus 脚本瞬时失败，单独重试 `node tests/audit.js` 输出“未发现问题”通过，其余 27/27 通过。115 个独立套件在本地全部实际通过；运行器超时/外网瞬断仅属本地宿主环境差异，以最终 GitHub Actions 四分片结果为准。
- 静态页面与 sitemap：`check_static_posts`、`gen_post_pages --check --now 2026-10-22`、sitemap 双生成器顺序与幂等检查（sha256 `117a688eae5c8cba77241a92cb5abe963ce66bde68b7b22edff0afc771f016bc`）均通过；内容审计 0 BLOCKER，内容规模 126 文章 / 302 论文 / 573 图谱节点 / 143 页不变。

## 6. 性能与资源预算

- 首屏 JS **591,232 B / 640,000 B**，余量 **48,768 B**，未放宽预算；`js/app.js` 440,845 B（R3 网络静默门控/握手/激活保护 +5,213 B，归因功能新增）。
- 首屏 CSS 209,251 B；搜索索引 1,005,104 B；图谱数据 630,956 B（573 节点）。
- SW `CACHE_VERSION=2026-12-22-1`，assetDigest `6ed9b0d4376b10bd`；REQUIRED_ASSETS 10 项 / 902,917 B，OPTIONAL_CORE 9 项 / 83,204 B，OPTIONAL_ASSETS 31 项 / 1,901,766 B，FIRST_SCREEN_ASSETS 9 项 / 831,677 B；M5A 与 M5B 历史基线保持不覆盖。

## 7. 已知限制与未解决项

- 页签内网络静默门控覆盖 app.js 的 5 处 fetch、动态脚本与 early script Promise，不跟踪静态图片/字体懒加载及其他标签页同刻并发请求；行为已由正式浏览器套件覆盖。
- 旧 V1 SW 的 150ms 导航快照边界保留为已知限制。
- 不修改 M5B 已通过的 CSP、动态执行消除、外链和 M5A 生命周期规则；不自动合并、不直推 main、不改变 Pages 发布方式。

## 8. CI 链接与验收

功能与全部证据提交 `4728f5cd889e347daa6b135460bb3f7ad75f665e` 的远程 CI 全部 **SUCCESS**：

- Push tests：https://github.com/EricZhao666/blog/actions/runs/50968858362 （SUCCESS；四分片 shard 0/1/2/3 与 `node-22 / python-3.12` 全通过）
- PR tests：https://github.com/EricZhao666/blog/actions/runs/50968869363 （SUCCESS；四分片 shard 0/1/2/3 与 `node-22 / python-3.12` 全通过）
- Content-gate：https://github.com/EricZhao666/blog/actions/runs/50968869333 （SUCCESS）
- PR #75 Checks：https://github.com/EricZhao666/blog/pull/75/checks
- 分支 Actions 记录：https://github.com/EricZhao666/blog/actions?query=branch%3Asecurity%2Fcsp-and-dynamic-execution-hardening

说明：首个提交 `bd0dfba` 的 PR tests 曾失败于 shard 0 的治理测试 L3——`docs/maintenance/m5b-r3/` 下三份 `*.log` 被全局 `.gitignore` 忽略而未进入提交；提交 `4728f5c` 仅强制纳入证据日志及记录文件，随后上述最终代码/证据 SHA 的三项 CI 全部通过。后续若存在仅更新本报告 CI 链接的文档提交，不改变代码、测试、预算或产物，最终分支 HEAD 状态以 PR #75 Checks 页面为准。

验收结论：**首次手动刷新恢复与旧页版本隔离同时成立**；115 套正式测试（含新增 `version-handoff` 41/41、M5A `runtime-reliability` 64/64、M5B `csp-security` 49/49）、内容审计 0 BLOCKER、搜索零退步、资源预算 ≤640,000 B 与 SW 版本/摘要一致均已验证。满足标记 **`M5B_R3_ACCEPTED`**。不自动合并、不直推 `main`、不改变 Pages 发布方式。
