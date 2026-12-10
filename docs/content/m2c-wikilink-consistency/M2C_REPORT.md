# M2C / M2C-R：WikiLink 解析与版本缓存一致性整改

状态：`M2CR_PR_READY`（M2C 已交付；M2C-R 的 D1/D2/D3 已整改，最终 CI 结果见 PR #59）

分支：`fix/wikilink-version-consistency`，基于 PR #58 合并后的 `origin/main`（`84572eed068ba93b747f501e8a7e1012725dce41`）。

本轮只修复 WikiLink 解析优先级、版本混用与渲染缓存，不新增文章/论文、不扩充 UI/SEO、不重跑 R1–R6 研究。真实浏览器回归已纳入正式测试清单。

## 1. 基线与规模核对

- PR #58 已合并（merge commit `84572ee`），main 的 `tests` 工作流与 `pages build and deployment` 均 success，Pages 状态 `built`（`legacy` 构建）。
- 本地工作区干净；新分支从 `origin/main` 创建。
- 数据规模：文章 90、论文 212、图谱节点 447（显式边 827 / 系列边 380）、静态文章页 90、sitemap 107、正式套件 102（本轮新增 1 套后为 103）。
- `python scripts/build_content.py --check` 通过（90 篇，正文 366691 字符）。

## 2. 真实复现（修复前）

工具：真实 Chromium（Playwright）+ 历史版本资产。

资产：`tests/browser/fixtures/content-links-legacy.json` 取自 PR #58 合并前的 `225611b`（405 节点，缺少 R6 的 12 篇文章）；`data-legacy.js` 为同版本 POSTS（78 篇）。

复现路径与真实用户一致：先打开 `#/graph`（旧索引进入 `_contentLinksIndex`），再进入 R6 综合案例 `smart-manufacturing-joint-simulation-case`。

结果：4 条当前 POSTS 中真实存在的文章引用被渲染为红色未解析：

| 引用目标 | 文本 | 浏览器计算色 |
| --- | --- | --- |
| `post:production-scheduling-resource-allocation` | 生产调度与组合优化 | `rgb(180, 35, 24)` |
| `post:industrial-digital-twin-discrete-event-simulation` | 数字孪生与离散事件仿真 | `rgb(180, 35, 24)` |
| `post:agv-amr-factory-logistics` | AGV、AMR 与工厂智能物流 | `rgb(180, 35, 24)` |
| `post:industrial-ai-defect-detection-quality-prediction` | 缺陷检测与质量预测 | `rgb(180, 35, 24)` |

同页仅有 1 条链接可解析（`post:robot-software-engineering-case`）。

证据：`evidence/before-historical-graph.png`、`evidence/before.json`。

无图谱时的对照：同一文章直接进入、不先访问图谱时 5 条全部正常，说明缺陷只在「索引先加载且版本陈旧」的组合下触发，符合此前的现象描述。

## 3. 根因

1. **解析优先级倒置**：`resolveWikiLinkTarget()` 只要索引存在就以索引为准；旧索引缺少新文章节点时直接返回 `null`，不再回退当前 POSTS。真实存在的文章因此显示「引用目标不存在」。
2. **渲染缓存不区分解析环境**：`renderMarkdown()` 只用正文文本做缓存键。一次在旧索引下渲染出的红色 HTML 会被后续路由/刷新复用；索引后来更新也不会让缓存失效。
3. **索引只加载一次、不做版本校验**：`loadContentLinksIndex()` 首次 fetch 后永久记忆；SW 首屏快照与运行期缓存又可能在版本切换时提供旧 `content-links.json`，与新的 `data.js`/正文混用，且没有任何指纹或版本比对。

## 4. 修复

### 4.1 文章引用以当前 POSTS 为权威

- `post:` 引用先在 `POSTS` 中按稳定 ID 精确匹配，命中即解析为链接；未命中一律判定不存在（真实不存在的目标仍显示「引用目标不存在」）。
- 旧图谱不再能否定 POSTS 中存在的文章；也不拿旧图谱“补”出已被删除的文章。
- 论文、lab、课程等非文章引用仍走构建索引，`resolveWikiLinkTarget('paper:…')` 等兼容行为保持不变。

### 4.2 版本指纹与受控刷新

- `scripts/content_links.py` 生成索引时增加 `postFingerprint`（post ID 排序后的 FNV-1a 32 位）与 `postCount`；`js/app.js` 用同一算法计算当前 POSTS 指纹。
- 加载索引后判定关系：`same` / `index-stale`（旧图谱+新 POSTS）/ `index-ahead`（旧 POSTS+新索引）/ `diverged`。
- 非 `same` 时只做一次带 `?m2c=<fingerprint>` 的 `cache: 'no-store'` 重取，绕过浏览器 HTTP 缓存与 SW 旧运行期副本；成功且换代才采纳。
- `index-ahead`（当前元数据比部署版本旧）时最多触发一次 `location.reload()`，用 `sessionStorage` 记录指纹组合作为守卫；离线、存储不可用或已尝试过都不刷新，避免刷新环。

### 4.3 渲染缓存按解析世代失效

- 新增 `_renderEpoch`：WikiLink 扩展注册、索引首次采纳或重取换代时 +1；`renderMarkdown` 缓存键变为 `epoch + 正文`。
- 缓存仍有 40 条上限，不做无条件清空；不触碰 SW 全部缓存，也不删除任何用户个人数据。

### 4.4 SW 版本

- `sw.js` 的 `CACHE_VERSION` 在本轮从 `2026-12-08-3` 升至 `2026-12-09-1`；M2C-R 再按同一契约升至 `2026-12-09-2`，未修改缓存策略与 Pages 配置。

## 5. 前后对比

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 历史图谱 + 新 POSTS（综合案例） | 4 条误判红色，仅 1 条链接 | 0 条误判，5 条链接全部可点击 |
| 全站 90 篇实际渲染（502 处 WikiLink） | 存在同类风险（索引先加载即可能触发） | 0 处未解析；链接目标全部在 POSTS 内 |
| 静态文章页 90 篇 | 无未解析（构建期解析） | 仍为 0；所有 `data-wikilink` 目标存在，静态互链文件存在 |
| 旧 POSTS + 新正文 | 新目标按索引可显示但点击 404，版本继续混用 | 至多一次受控刷新；无法解析的目标明确标记；元数据更新后 0 未解析 |
| 索引加载失败（500） | 正文有误判风险；图谱页报错/空白 | 正文 0 未解析；图谱页明确降级；恢复联网后正常挂载 |
| 已缓存用户重复打开 | 旧解析 HTML 可能残留 | 引用集合稳定，0 未解析 |
| 新访客离线 | 依赖缓存，未验证 | 已缓存文章离线可读，0 未解析；恢复联网后图谱可用 |
| 真实不存在的目标 | 正确提示 | 仍正确提示（未放宽断言、未隐藏红色） |

指定三页定位：`robot-motion-planning-control-panorama`、`robot-software-engineering-panorama`、`smart-manufacturing-joint-simulation-case` 均逐页断言 0 未解析。

## 6. 测试

新增正式套件 `wikilink-version-consistency`（`tests/browser/wikilink-version-consistency.spec.js`），注册到 `full` / `content` / `browser`：

1. 历史图谱 + 新 POSTS：0 误判、链接可点击、陈旧索引触发一次带版本参数的重取。
2. 存在/不存在目标判定与论文引用兼容。
3. 索引 500：正文不受影响；图谱页明确降级；恢复后挂载。
4. 旧 POSTS + 新正文：至多一次刷新、一次性守卫、无法解析目标明确标记；元数据恢复后 0 未解析。
5. 已缓存用户重复打开：引用集合稳定。
6. 新访客 + SW 控制 + 离线读取 + 恢复联网。
7. 全站 90 篇逐篇真实渲染审计、三页定位、90 个静态页与 sitemap 链接检查。
8. 动态规模契约：manifest、POSTS、图谱节点、静态页数量一致，索引指纹与 POSTS 一致；不写死 90。

定向结果：

- 新套件：8/8 PASS。
- 受影响 6 套：`content-links`、`knowledge-graph`、`graph-experience`、`static-posts-check`、`industrial-robotics-manufacturing-content`（71/71）、新套件，全部 PASS。
- `--group content`：30/30 PASS。
- `--group sw`：4/4 PASS（旧 SW 升级、离线、快照一致性契约保持）。

正式全量回归（仅执行一次）：`PASS 103 / FAIL 0 / SKIP 0 / BLOCKED 0`，总耗时 1210.6 s（browser 831.0 s / jsdom 210.7 s / python 163.3 s）。第 102 套 `wikilink-version-consistency` 实际执行 8/8。

说明：正式回归前曾启动过一次全量运行，发现工作区残留定向测试写回的 R4 案例 CRLF 产物后立即中止；该次未产生结果、不计为正式回归。恢复干净工作区后才执行上述唯一一次正式全量回归。

CI 预算：新增真实浏览器套件后，103 套在 GitHub 托管机上接近 20 分钟；首次 PR Tests 在 20 分钟 job 上限处于第 101/103 套被平台取消（`The operation was canceled`，非测试失败）。已将 `.github/workflows/tests.yml` 的 `timeout-minutes` 从 20 调到 25，保留原测试步骤与环境不变；最终三工作流结果以 PR 页面为准。

## 7. 边界

- 本轮不新增文章、论文，不扩充 UI/SEO，不重跑 R1–R6 研究。
- 不改 SW 缓存策略，不无条件清空全部缓存，不删除用户个人数据；仅按版本契约换代。
- 未合并、未推送 main、未修改 Pages 配置。
- 旧 POSTS + 新正文在离线且元数据无法更新时无法自行“变出”新文章，页面给出明确未解析提示；联网后的受控刷新用于恢复一致版本。

## 8. M2C-R：混版恢复与刷新守卫整改

基线：`6737d568eec1b307db5abfa57d06abddb295ad5f`（PR #59 已 OPEN/CLEAN 的 M2C 版本）。独立审查确认 M2C 对文章引用权威来源的修复正确，但 D1/D2/D3 三项缺陷仍存在。

### 8.1 D1：旧 POSTS + 旧图谱 + 新正文

**缺陷机制**：`contentLinksRelation()` 只比较 POSTS 与索引的 post 集合。历史 78 篇 POSTS 与历史 405 节点索引的 post 集合相同，因此返回 `same`；当前正文 `camera-model-calibration-geometry.md` 引用的 R6 文章 `post:industrial-machine-vision-calibration-inspection` 既不触发重取，也不触发刷新，仍显示未解析。

**修复**：

- `resolveWikiLinkTarget()` 对当前 POSTS 未命中的 `post:` 目标调用 `noteUnresolvedPost()`，登记缺失 ID；渲染路径只登记，不发请求。
- 异步执行有界版本确认：同时以 `cache:'reload'` 取部署端 `js/data.js`、以 `no-store` 取 `data/content-links.json`。
- 只有当部署端 POSTS 指纹与当前不同、且部署端确实包含该缺失目标时，才判定“当前元数据过期”，允许受控刷新一次。
- 部署端同样不存在该目标时，维持“引用目标不存在”，不刷新。
- 页面打开期间部署更新：15s 一次有界重试；切回前台、`online` 也会触发复核；单文档探测最多 3 次。

**反例前后**：

| 阶段 | 未解析 | 自动刷新 | sessionStorage 守卫 | 加载次数 |
| --- | --- | --- | --- | --- |
| 旧 POSTS + 旧图谱 + 新正文，部署未更新 | 1 | 0 | 无 | 1 |
| 部署更新后切回前台 | 0 | 1 | 有 | 2 |

### 8.2 D2：离线转在线

**缺陷机制**：`maybeReloadForVersionMix()` 在离线时直接 return；恢复联网后没有监听 `online`，`_contentLinksIndex` / Promise 继续复用旧值，混版不恢复。

**修复**：

- 增加 `online` 监听：仅在存在未解析目标或索引仍超前时复核；先重置单次索引重取额度并重取索引，再确认部署端 POSTS。
- 单文档在线复核最多 2 次；版本探测总次数仍受 3 次上限约束。
- 离线时探测直接返回且不写守卫；恢复联网后由真实 `online` 事件完成恢复，不依赖测试主动 `page.reload()`。

**真实浏览器结果**：初始旧 POSTS + 旧图谱 + 新正文、部署在离线期间更新；`context.setOffline(false)` 后触发 1 次自动刷新，未解析 1 → 0，加载次数 1 → 2，测试未调用 `page.reload()`。

### 8.3 D3：刷新守卫顺序

**缺陷机制**：初载判定 `index-ahead` 时先 `maybeReloadForVersionMix()` 安排刷新，再 `refreshContentLinksIndex()`；即使重取后版本已一致，也已安排刷新。

**修复**：

- 载入索引后先重取、采纳、再判定关系；初载路径不再直接刷新。
- 重取后关系为 `same` → 零刷新；`index-stale`（旧图谱 + 新 POSTS）→ 只重取，不刷新；`index-ahead` → 再向部署端确认 POSTS 是否真的更新。
- 只有“重取后仍超前 + 部署端确认存在新文章”才安排刷新。
- 同一文档 `_versionReloadScheduled` 保证最多一次；跨文档保留 `m2c-version-reload` sessionStorage 守卫，值包含部署指纹与当前指纹。
- 离线、网络失败、真实不存在、sessionStorage 不可用时均安全降级（不刷新、不删用户数据、不清空缓存）。

### 8.4 M2C-R 新增回归（并入原套件，原 8 项保留）

| # | 用例 | 关键断言 |
| --- | --- | --- |
| 9 | 旧 POSTS + 旧图谱 + 新正文（D1） | 初始 1 未解析 / 0 刷新 / 无守卫；部署更新后 1 次刷新、0 未解析 |
| 10 | 长时间打开旧页面期间更新部署 | 不触发 focus，仅靠 15s 有界重试；1 次刷新恢复 |
| 11 | 混版状态下离线转在线（D2） | 真实 `online` 事件；无 `page.reload()`；1 次刷新、0 未解析 |
| 12 | 首次索引超前、重取后一致（D3） | 重取 ≥1 次、加载次数 =1、无守卫、零刷新 |
| 13 | 两次返回不同超前版本（D3） | 重取后仍超前且部署确认更新；最多 1 次刷新，之后不再刷新 |
| 14 | 真正不存在的引用 | 加载次数 =1、无守卫、版本探测 ≤3、错误提示保留 |
| 15 | 真实 Service Worker 历史版本升级 | 旧缓存 + 旧资产 + 新正文 → 新 SW/新资产；刷新后 0 未解析、无应用刷新环 |
| 16 | 用户个人数据完整保留 | 版本刷新后 localStorage 与 IndexedDB 记录均保留 |
| 17 | M2C-R2 复核额度（本轮） | 两次无异常 offline/online 后 `_onlineRecheckCount` 仍为 0、加载次数 =1；随后注入新文章引用并恢复联网 → 加载次数 =2、0 未解析、localStorage 保留、2.5s 内不再刷新 |

### 8.1 M2C-R2 复核额度后置（本轮整改）

`recheckVersionAfterOnline()` 原先在资格检查之前执行 `_onlineRecheckCount++`：两次“无异常”的断网重连就会耗尽两次复核额度，真正出现新文章引用时不再复核。现改为先做全部资格检查（已安排刷新、额度、未解析引用/索引超前、probe 次数），全部通过后才计数并执行复核。

反例（旧实现实测）：两次无异常重连后 `_onlineRecheckCount = 2`；随后出现新引用且部署端已含该文章，页面未刷新（加载次数 1、未解析 1）。整改后：额度 0 → 确认部署端存在目标 → 单次自动刷新（加载次数 2、未解析 0）。请求上限（2 次复核 / 3 次 probe）、`m2c-version-reload` 守卫与用户数据保护均未改动。

专项结果：`wikilink-version-consistency` 17/17 PASS。定向 6 套（`content-links`、`knowledge-graph`、`graph-experience`、`static-posts-check`、`industrial-robotics-manufacturing-content` 71/71、新套件）全 PASS；`--group sw` 4/4 PASS。

正式全量回归（代码冻结后仅一次）：`PASS 103 / FAIL 0 / SKIP 0 / BLOCKED 0`，总耗时 **1271.3 s**（browser 897.9 s / jsdom 210.6 s / python 157.4 s）。第 102 套 `wikilink-version-consistency` 执行 16/16（67.7 s）；全站规模与静态页契约保持。日志 `m2cr_full_regression.log`、报告 `m2cr_full_regression_report.txt`（任务目录）。

## 9. 记录

| 项目 | 记录 |
| --- | --- |
| 任务指定模型 | 未指定 |
| 实际执行模型 / 推理等级 | 不可得（环境未提供） |
| 积分消耗 | 不可得 |
| 会话耗时 | 约 80 分钟（本地会话起止估算，非平台计费口径） |
| 正式全量回归耗时 | M2C：1210.6 s（103 套，8/8 新专项）<br>M2C-R：1271.3 s（103 套，16/16 新专项） |
| M2C-R 最终提交 / CI | 见 PR #59；最终 SHA 对应 Push Tests、PR Tests、Content Gate |
