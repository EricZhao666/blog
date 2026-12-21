# M5B-R2：PR #75 远程 CI sitemap 一致性修复报告

> 阶段：M5B-R2（修复 PR #75 远程 CI 阻断）  
> 仓库/分支：`EricZhao666/blog` → `security/csp-and-dynamic-execution-hardening`（PR #75，base `main`）  
> 失败提交：`77b4b73140dd5ea2e49c1ef2ba58bbd3afeaa971`  
> 基线提交：`b65c962ff111f59ec42c7ba28b56e776657d773e`  
> 范围：仅修复 sitemap/静态笔记页的固定构建日期产物漂移；不修改 CSP、动态执行消除、外链安全、M5A 生命周期、测试断言或内容规模。

## 1. 结论

PR #75 远程 CI 的 sitemap 一致性阻断已定位并修复：

- **根因**：M5B 提交中的 14 个 `notes/*.html` 的 JSON-LD `dateModified` 与 `sitemap.xml` 的 143 条 `<lastmod>` 被生成器按默认系统日期写成了 `2026-12-21`，偏离仓库既有的固定构建日期契约 `2026-10-22`；`test17` N4 与 `static-posts-seo` S9.3 均按固定日期生成/比较原始字节，因此稳定失败。
- **修复**：以固定日期 `2026-10-22` 重新生成静态笔记页与 sitemap；仅 15 个生成产物文件变化，`sitemap.xml` 与 base `b65c962` 字节一致（blob `89deaf75a7e0e474f13cadf61f002ebaacd258cd`，SHA-256 `117a688eae5c8cba77241a92cb5abe963ce66bde68b7b22edff0afc771f016bc`）。
- **验证**：定向的 `test17`（11/11）、`test15`（32/32）、`static-posts-seo`（60/60）、`course-seo`（45/45）均通过；本地正式四分片全量回归 **114/114 套通过（FAIL 0）**，含 M5B `csp-security` 49/49 与 M5A `runtime-reliability` 64/64；内容审计 0 BLOCKER；首屏 JS 586,019 B / 640,000 B；搜索评测逐行无退步。
- **CI**：修复提交推送至 PR #75 后，以该 PR 最终 SHA 的 Push tests、PR tests、Content-gate 三项实际结果为准（链接见第 8 节）；三项全部 SUCCESS 后由交付回复标记 `M5B_PR_READY`。

## 2. CI 失败现象（失败提交 `77b4b73`）

| 工作流 | 运行链接 | 结果 | 失败点 |
| --- | --- | --- | --- |
| Push tests | https://github.com/EricZhao666/blog/actions/runs/50767071108 | FAILURE | shard 3 `test17`：N4 sitemap 与仓库不一致（10/11） |
| PR tests | https://github.com/EricZhao666/blog/actions/runs/50767128974 | FAILURE | shard 0 `static-posts-seo` S9.3 冷目录重建 `sitemap.xml` 与仓库不一致（59/60）；shard 3 `test17` N4 失败 |
| Content-gate | https://github.com/EricZhao666/blog/actions/runs/50767128768 | SUCCESS | — |

- shard 1、shard 2 通过；Push tests 与 PR tests 均出现同一 sitemap 字节比较失败，不是偶发网络/并发问题。
- 失败 run 的 job：PR tests shard 0 `156660654548`，shard 3 `156660654527`；Push tests shard 0 `156660458755`，shard 3 `156660458759`。
- 未跳过测试、未删除/弱化 N4/S9.3、未改为永远 PASS。

## 3. 根因调查与复现证据

### 3.1 失败复现

在 `77b4b73` 的工作树直接执行：

```text
python3 tests/test17.py
→ 10/11 PASS，FAIL：N4 sitemap 与仓库一致
```

- 仓库提交版 `sitemap.xml`（`77b4b73`）：SHA-256 `c0b0181085f8f2c09137f37d6195fef98d2bef792fac0ab63319d1094710b566`，143 条 `<lastmod>` 全部为 `2026-12-21`。
- 以 `--now 2026-10-22` 重新生成的 `sitemap.xml`：SHA-256 `117a688eae5c8cba77241a92cb5abe963ce66bde68b7b22edff0afc771f016bc`，143 条 `<lastmod>` 全部为 `2026-10-22`。
- `b65c962`（base）的 `sitemap.xml`：143 条 `<lastmod>` 全部为 `2026-10-22`，SHA-256 与上面固定日期重建结果完全一致。

`git diff b65c962..77b4b73 -- sitemap.xml` 只有 143 行 `lastmod` 变化；14 个 `notes/*.html` 的 JSON-LD `dateModified` 也从 `2026-10-22` 变为 `2026-12-21`，其余 CSP/静态页内容未变。

### 3.2 契约与生成链

- `scripts/sitemap.js` 头部注释明确：`lastmod` 由调用方 `--now` 决定，仓库固定 `2026-10-22`。
- `gen_notes_pages.js` 第 23 行：`const TODAY = argValue('--now', new Date().toISOString().slice(0, 10));`；未传 `--now` 时取系统当天日期，并写入笔记页 JSON-LD `dateModified` 与 sitemap `lastmod`。
- `gen_post_pages.js` 同样以未传 `--now` 时取系统当天日期；其推荐重建命令写明 `--now 2026-10-22`，`--check` 比较 sitemap 时会对 `lastmod` 归一化，因此只跑 `--check` 不会暴露日期漂移。
- `tests/test17.py` 与 `tests/browser/static-posts-seo.spec.js` 均将固定日期设为 `2026-10-22`，并做原始字节/冷目录重建一致性比较，因此严格捕获该漂移。
- 历史契约先例：`docs/content/robotics-r6/CONTENT_R6_REPORT.md`、`docs/content/robotics-r7/CONTENT_R7_REPORT.md` 已记录过未传固定 `--now` 导致生成日期漂移、按 `2026-10-22` 重生成后修复的同类事故。

### 3.3 排除项

- URL 集合：143 条，与 base 完全一致，无重复、无增删。
- URL 顺序：双生成器（notes → posts 与 posts → notes）输出的 URL 顺序一致。
- 换行/编码/空白：仓库与生成结果均为 UTF-8/LF，除 `lastmod` 外无字节差异；不是 CRLF 或编码问题。
- 时区差异：CI 与本地运行日期均为 `2026-12-21`，但根因是生成物没有遵守仓库固定日期契约，换成任何非 `2026-10-22` 的系统日期都会触发；不依赖特定时区。
- 生成器逻辑：未发现非确定性排序、重复项或空白漂移；固定 `--now 2026-10-22` 时双生成器产物可复现且字节一致。

## 4. 修复内容

在 PR #75 分支工作树执行：

```text
node gen_notes_pages.js --now 2026-10-22
node gen_post_pages.js --sync --now 2026-10-22
```

实际变更仅 15 个生成产物文件（未修改生成器源码、测试、CSP 策略、JS/CSS 或 SW）：

| 文件 | 变更 |
| --- | --- |
| `notes/capd.html`、`notes/cs422.html`、`notes/grcnn.html`、`notes/idat7212.html`、`notes/idat7215.html`、`notes/idat7216.html`、`notes/materials.html`、`notes/mech7010.html`、`notes/mems.html`、`notes/nctu-robotics.html`、`notes/railway.html`、`notes/robotic-ambassador.html`、`notes/ros-moveit.html`、`notes/uav.html`（14 个） | 每个文件仅 JSON-LD `dateModified` 从 `2026-12-21` 恢复为 `2026-10-22`（各 1 行） |
| `sitemap.xml` | 143 条 `<lastmod>` 从 `2026-12-21` 恢复为 `2026-10-22`（143 行替换），与 base 字节一致 |

- `notes/index.html`、`posts/*.html` 未变化；内容规模保持 **126 篇文章、302 篇论文、573 个图谱节点、143 条 sitemap URL、14 篇笔记详情**。
- 因 `notes/*.html` 与 `sitemap.xml` 不在 SW precache 资产清单内，且 `sw.js`/资产摘要未变，**无需更新 SW `CACHE_VERSION` 或资源摘要**：SW 仍为 `2026-12-21-1`，资产 50 项 / 2,882,674 B，digest `7dc1675f038cc3f39a74c9b7833f6941a2fda0930cb3a753612112ce3e68d5a6`。

## 5. 生成器幂等与双顺序验证

独立临时目录复现（仓库工作树只读参与比较）：

```text
notes 生成两次：diff 字节数 = 0
notes 与仓库 notes 产物：diff 行数 = 0
posts 冷目录生成两次：diff 字节数 = 0
posts 与仓库 posts/sitemap/registry/slugs：diff 行数 = 0
顺序 A（先 posts 后 notes）sitemap SHA-256 = 117a688e...
顺序 B（先 notes 后 posts）sitemap SHA-256 = 117a688e...
仓库 sitemap SHA-256 = 117a688e...
唯一 lastmod 日期 = 2026-10-22（143 条）
```

结论：固定输入 `--now 2026-10-22` 下，两个生成器输出确定性一致，与仓库产物零差异；生成器自身无需改动，修复为恢复正确产物。

## 6. 本地回归、安全与预算验收

### 6.1 定向检查

| 检查 | 结果 |
| --- | --- |
| `python3 tests/test17.py` | 11/11 PASS（含 N4 sitemap 一致） |
| `python3 tests/test15.py` | 32/32 PASS |
| `tests/browser/static-posts-seo.spec.js` | 60/60 PASS（含 S9.3 冷目录重建 sitemap 一致、S9.13、S11.1 126 篇/143 条） |
| `tests/browser/course-seo.spec.js` | 45/45 PASS |
| `python3 scripts/check_static_posts.py --check` | PASS：静态文章 126 篇；sitemap 143 条；正文/元数据/静态页/SPA 映射/sitemap 与权威源一致 |
| `node gen_post_pages.js --check --now 2026-10-22` | PASS：126 篇静态页 / 143 条 sitemap / SPA 映射 / 注册表一致 |
| `node tests/audit.js` | PASS |

### 6.2 正式四分片全量回归（114 套）

按正式四分片调度计划（4 shards，114 套，`plan_digest=ba6c848550d758891da3fc8ca186ceb801c7d3aa2c8b549535e9fbb55e856670`）在本地 VM 顺序执行全部门禁：

| Shard | 通过/总数 | 关键套件 |
| --- | ---: | --- |
| shard 0 | 30/30 PASS | `static-posts-seo` 60/60、`audit` 通过；耗时 1043.6s |
| shard 1 | 28/28 PASS | `runtime-reliability` 64/64（M5A）；耗时 556.4s |
| shard 2 | 28/28 PASS | `csp-security` 49/49（M5B）；耗时 557.7s |
| shard 3 | 28/28 PASS | `test15` 32/32、`test17` 11/11、`course-seo` 45/45；耗时 545.7s |
| **合计** | **114/114 PASS，FAIL 0 / SKIP 0 / BLOCKED 0** | 四分片结构未变 |

### 6.3 内容审计、资源预算与治理

| 检查 | 结果 |
| --- | --- |
| `python3 scripts/content_audit.py --ci` | **PASS**：areas=10，blockers=0，warnings=113，manualReviews=4；基线 posts=126 / papers=302 / graphNodes=573 / staticPages=126 / sitemap=143 / eval=58 |
| `python3 scripts/resource_budget.py --check` | **PASS**：首屏 JS **586,019 B / 640,000 B**（余量 53,981 B，预算未放宽）；SW `CACHE_VERSION=2026-12-21-1` 与基线一致；assetDigest `7dc1675f038cc3f3` 一致；首屏 CSS 209,251 B，搜索索引 1,005,104 B，图谱数据 630,956 B |
| `python3 tests/test68_maintenance_governance.py` | **164/164 PASS**（含 K1–K8 M5B 治理与安全契约、J7 M5A 历史 SW 基线保留） |
| `python3 scripts/check_readme_stats.py --check` | 5/5 PASS |
| `python3 scripts/build_content.py --check` | PASS（126 篇，正文 560,702 字符，输入可重建） |
| `python3 scripts/split_posts.py --check` | PASS（126 篇，元数据/正文/索引/完整性清单一致） |
| `python3 gen_feed.py --check` | PASS（126 条） |

### 6.4 安全专项与搜索评测

- M5B 正式安全专项 `tests/browser/csp-security.spec.js`：**49/49 PASS**，覆盖动态执行探针被 CSP 阻断、内联脚本/事件/样式、外域 `connect-src`/`img-src`/`frame-src`、`base-uri`、`worker-src`/`font-src`/`object-src`/`form-action`、Markdown/DOMPurify 降级、危险协议、反射与 SVG/Unicode 恶意输入；未修改相关生产逻辑。
- M5A 浏览器断言 `tests/browser/runtime-reliability.spec.js`：**64/64 PASS**；M5A 的版本隔离、路由解码、外链安全与离线首页契约无退步。
- 搜索评测（修复后工作树，真实 Chromium）：58 条冻结集、R7/R8/R9 各 12 条领域集、DOM 58 条集，与 M5B 基线逐行比较均 `identicalAllRows=true`、`changedRows=0`、`sameOverall=true`、`identicalExceptMeta=true`，`noUnexplainedRegress=true`。

## 7. 变更文件总表

本 R2 修复提交包含：

1. 14 个 `notes/*.html`：仅 JSON-LD `dateModified` 恢复 `2026-10-22`。
2. `sitemap.xml`：143 条 `lastmod` 恢复 `2026-10-22`，与 base 字节一致。
3. 本报告：`docs/maintenance/M5B_R2_SITEMAP_FIX_REPORT.md`。

未修改：`index.html`、`404.html`、`posts/*.html`、JS/CSS、CSP 策略、Service Worker、生成器源码、测试注册表/测试文件、资源预算与基线、内容数据、README 统计。

## 8. CI 链接与验收状态

**修复前（失败提交 `77b4b73`）实际运行：**

- Push tests：https://github.com/EricZhao666/blog/actions/runs/50767071108 （FAILURE，shard 3 `test17` N4）
- PR tests：https://github.com/EricZhao666/blog/actions/runs/50767128974 （FAILURE，shard 0 `static-posts-seo` S9.3、shard 3 `test17` N4）
- Content-gate：https://github.com/EricZhao666/blog/actions/runs/50767128768 （SUCCESS）

**修复提交 `f06c53b41af8ab9a4f9494077c0b8f49632d6124` 实际运行（全部 SUCCESS）：**

- Push tests：https://github.com/EricZhao666/blog/actions/runs/50782998031 （SUCCESS；shard plan、test shard 0/1/2/3、node-22 / python-3.12 全部 success）
- PR tests：https://github.com/EricZhao666/blog/actions/runs/50783007989 （SUCCESS；shard plan、test shard 0/1/2/3、node-22 / python-3.12 全部 success）
- Content-gate：https://github.com/EricZhao666/blog/actions/runs/50783008043 （SUCCESS）
- PR #75 Checks（最终分支 HEAD 入口）：https://github.com/EricZhao666/blog/pull/75/checks
- 分支 Actions 运行记录：https://github.com/EricZhao666/blog/actions?query=branch%3Asecurity%2Fcsp-and-dynamic-execution-hardening

说明：上述三项 CI 已在功能修复提交 `f06c53b` 上全部通过；后续仅追加本报告 CI 链接记录的文档提交不改变代码与产物，最终分支 HEAD 以 PR #75 Checks 页面实际状态为准。验收结论：**Push tests SUCCESS、PR tests SUCCESS、Content-gate SUCCESS**，满足标记 `M5B_PR_READY` 的条件；不跳过门禁、不降低安全边界。

## 9. 已知限制与未解决项

1. **固定构建日期契约是人工传参**：生成器仍默认取系统当天日期；未来重建静态笔记页或 sitemap 必须显式传入 `--now 2026-10-22`，否则会再次产生同类漂移。本次按最小修复原则不改生成器默认行为，也不改历史内容日期契约。
2. **本地浏览器环境差异**：本地 VM 使用系统 Chromium 146 与临时 Playwright shim 执行浏览器测试（未提交 shim）；最终以 GitHub Actions 标准 Playwright Chromium 的 CI 结果为准。
3. **原 M5B 报告的历史远程状态**：`docs/maintenance/M5B_FRONTEND_SECURITY_REPORT.md` 第 8 节第 8 条记录的是 M5B 初次本地交付时“尚未推送/未创建 PR”的历史状态；后续已通过 Windows 凭据环境创建 PR #75 并触发远程 CI，本次 R2 即修复其暴露的 sitemap 漂移。原报告 CSP/动态执行/风险限制等结论不变，本报告作为 R2 远程 CI 修复记录。
4. **无新增未决安全问题**：M5B 的 GitHub Pages meta CSP 限制（无响应头、无 report-uri、Giscus 白名单、`img-src https:` 折中、实验室可信同源脚本边界）保持原报告记录，不在 R2 范围变更。
5. **交付边界**：不自动合并 PR、不直推 `main`、不改变 GitHub Pages 发布方式、不删除正式功能或历史证据。