# M4A-1：全量回归性能基线、资源隔离与安全并行优化报告

## 1. 基线与范围

- 仓库：`D:/workfunny/blog`
- 开发基线：`39ce0731c985314ca3c0eff6aeb76e59658cf0f3`（PR #64 已合并）
- 工作分支：`perf/test-runner-safe-parallel`
- 正式回归基线：108 套，全部通过；本阶段保持 108 套，不新增/删除套件。
- 冻结代码提交：`3cfefe8c2053457f8781161b1123a7c20cac3c9f`
- 范围：仅测试基础设施（`scripts/run_tests.py`、定向测试与维护文档/证据），
  未执行 M4A-2 / M4B / Content-R7，未修改生产页面、文章、论文、SPA、`sw.js` 或 Pages 配置，
  未修改 `.github/workflows`，未自动合并或推送 `main`。
- 开发前已执行 `git fetch` 核对 `origin/main`、PR #64 的 MERGED 状态与干净工作树，
  并从基线创建分支。

## 2. 第一阶段：现有基础设施审计

审计对象：`scripts/run_tests.py`、`.github/workflows/tests.yml`、
`tests/test48_port_isolation.py`、`tests/test50_parallel_scheduler.py`、
Batch 8E 系列报告、浏览器测试服务器/临时目录/产物公共模块。

既有契约全部保留并复用，未重写 runner：

- `--workers 1/2`、`PAIR_LICENSES` 精确相邻配对、`EXPLICIT_SERIAL` 独占屏障；
- 进程树清理、超时、Ctrl+C 中断、`PASS/FAIL/SKIP/BLOCKED` 汇总与退出码契约；
- 浏览器套件一律独占，仅允许已许可的 browser+browser 相邻精确配对。

完整 108 套资源清单见 `docs/maintenance/m4a1-test-parallel/M4A1_TEST_RESOURCE_MATRIX.csv`
（列覆盖：类型、正式串行耗时、断言计数、端口模式/覆盖、临时目录、产物输出、
浏览器上下文、是否修改生产文件、环境变量依赖、顺序依赖、并行分类/配对/原因）。
资源分布：browser 约 1003.6s（72.3%）、jsdom 211.9s、python 169.4s；
最慢套件见第 7 节。扫描发现两处需整改的资源隔离问题：

1. `learning-connections` 调用 `listen(server)` 未显式传入 `requestedPort()`；
2. R4 内容套件 `robot-motion-control-content` 直接运行案例脚本写入仓库
   `docs/content/robotics-r4/case/r4_case_results.{json,csv}`，导致每次回归污染工作树。

## 3. 第二阶段：测试资源隔离整改

1. **端口**：所有服务器套件统一使用 OS 临时端口（`listen(0)` 或
   `requestedPort()` 默认 0，显式 `TEST_PORT/B3_PORT` 可覆盖）；修复
   `learning-connections` 改用 `requestedPort()`。`port-isolation` 全量 12/12 通过，
   显式端口冲突在 test50 P17/P21 证实安全回退串行。
2. **临时目录与产物**：Python/JS 测试使用每套件 `tempfile.mkdtemp`；
   浏览器产物位于 `tests/browser/artifacts/`（已 gitignore），文件名按套件前缀区分，
   新增 4 组配对无同名产物覆盖；配对证据中对两侧目录/产物无交叉修改。
3. **浏览器隔离**：每套浏览器测试独立 `chromium.launch` + 独立 `BrowserContext`，
   server 绑定 `127.0.0.1:<随机端口>`，Service Worker / IndexedDB / localStorage
   按 origin（端口）天然隔离；配对连续两次运行断言数与串行一致。
4. **写文件套件**：
   - `robot-motion-control-content`（R4）改为在独立临时目录执行
     `--out-dir`，保留原有参数化断言并新增仓库 JSON/CSV 字节不变（零污染）断言，
     计数保持 61/61；R5/R6 已为同构临时输出实现。
   - `EXPLICIT_SERIAL` 增补 `parallel-scheduler` 以及写/门禁相关
     `content-check`、`feed-check`、`image-check`、`static-posts-check`，与原有
     `test23`、`build-lock`、`runner-infrastructure` 一起保持独占屏障。
5. **超时/中断/进程树清理**：`test47` 18/18、`test50` 27/27 全部通过；
   串行与并行全量的 `timeouts` 为空、`interrupted=false`。
6. **结束后状态**：全量运行后测试残留进程检查为 0；`git status` 无生产文件变化；
   R4 产物未变化。
7. 未删除或放宽任何既有断言。

## 4. 第三阶段：安全并行许可扩展

在 2-worker 精确相邻配对体系上新增 4 组浏览器许可；每组均执行
“串行对照 1 次 + 真实并行 2 次”（命令：
`python scripts/run_tests.py --only <A> <B> --workers 1|2 --skip-syntax`），
证据见 `M4A1_PAIR_EVIDENCE.csv` 与 `pairs/`：

| 配对 | 串行 wall | 并行 run1/run2 | 加速比 | 实际重叠 | 断言数（串行→并行） | 结果 |
|---|---:|---:|---:|---:|---|---|
| `search-discovery+search-best-match` | 77.0s | 54.8s / 54.9s | 1.40x | 22.8s / 22.8s | 73/73、47/47 一致 | PASS |
| `learning-connections+learning-progress` | 57.4s | 30.6s / 30.6s | 1.88x | 27.9s / 27.7s | 88 passed、96/96 一致 | PASS |
| `ui-refresh+performance-accessibility` | 85.1s | 52.8s / 52.8s | 1.61x | 32.2s / 32.3s | 59/59、59/59 一致 | PASS |
| `tech-navigation+static-posts-seo` | 97.8s | 90.4s / 96.4s | 1.08x / 1.02x | 7.6s / 7.7s | 75/75、60/60 一致 | PASS |

验证结论：两侧测试全部 PASS、退出码 0；`parallel_pairs` 精确对应获许可组合；
`effective_workers=2`；重叠时间 >0 且并行 wall 小于串行（收益为正）；
无端口冲突（均为 OS 临时端口）、无超时/孤儿进程、无断言数量差异、无产物/文件覆盖。
未从已有配对推导任意组合；未获证据的相邻组合保持串行（其余浏览器 29 套继续独占，
37 套无已验证相邻配对保持串行，8 套显式串行）。默认 `--workers 1` 行为兼容。

## 5. 第四阶段：Flaky 测试定向处理（tech-navigation）

完整记录见 `docs/maintenance/m4a1-test-parallel/flaky/README.md`。

- **复现**：整改前测试文件在 `PW_CHANNEL=chromium` 下顺序抽样首轮 5 次中第 4 次失败
  （1/5）；失败快照显示目标记录 `progress:1`，`updatedAt` 比 `manualStateAt` 晚约
  5501ms，证明存在基线快照之后落盘的文章页异步进度写入。
- **根因**：文章页挂载后 `updateReadingUi()` 会 `scheduleProgress()`，且
  `ResizeObserver → scheduleReadingMeasure()` 约 80ms 后再次刷新进度；路由切换时
  `router()` 又会异步调用 `flushProgress()`（未 await）。原测试仅等待
  `.article-detail-body` 可见即写入人工状态并抓基线，随后跳到技术导航页，
  导致进度写入与只读快照竞争。
- **整改（仅测试就绪条件）**：等待 `#readingProgress` 就绪；显式触发/等待一次
  `Knowledge.scheduleProgress()` 完成信号确保文章页定时测量已结束；建立基线前
  `await Knowledge.flushProgress()`；进入技术导航页后读取 `after` 前再次
  `await Knowledge.flushProgress()`。保留核心断言
  `进入技术导航不得写入或改写任何阅读记录`（`after.rows === setup.rows` 逐字节一致），
  未删除时间字段、未放宽断言、未增加随机等待或自动重试。
- **验证**：整改后定向串行 20/20 + 10/10 全部 75/75 PASS
  （`flaky/post-fix-stress.log`）；配对串行/并行 3 次均 75/75 PASS。

## 6. 第五阶段：调度器自身回归

在既有 `tests/test47_runner_infrastructure.py`（18/18）与
`tests/test50_parallel_scheduler.py` 中补充断言，套件仍为 108：

- P19：`EXPLICIT_SERIAL`（含递归许可注入的反例）不被配对许可绕过，计划为全串行；
- P20：显式串行套件实际执行与其他任务无时间重叠（计划 + 实测 overlap=0）；
- P21：显式 `TEST_PORT` 环境下真实执行回退串行（`effective_workers=1`、按序执行）；
- P22：PASS/FAIL/BLOCKED/SKIP 混合汇总准确，`BLOCKED` 退出码 2 优先于 1；
- P23：并/串行各自 `--report/--json` 互不覆盖、内容完整。
- 既有 P1–P18 继续覆盖：选中套件恰好执行一次、未许可不并行、独占/浏览器不重叠、
  端口冲突计划回退、失败/超时/中断清理与报告、`--only`/`--group`、退出码与 SKIP/BLOCKED 契约。
- `parallel-scheduler` 27/27 通过（全量串行/并行均 27/27），`runner-infrastructure` 18/18 通过。

## 7. 第六阶段：性能验收（同版本、同设备、同依赖）

环境：同一主机顺序两次本地全量，`PW_CHANNEL=chromium`，命令
`python scripts/run_tests.py --workers 1|2 --report ... --json ...`（含 syntax 检查）。
原始数据：`performance/full-serial.json`、`performance/full-parallel.json`、
`performance/resource-serial.csv`、`performance/resource-parallel.csv`、
`M4A1_PERF_COMPARISON.json`。

| 指标 | 串行 `--workers 1` | 并行 `--workers 2` | 差异 |
|---|---:|---:|---:|
| 套件覆盖 | 108/108 PASS | 108/108 PASS | 0 缺失/0 多余 |
| 汇总 | 108 PASS / 0 FAIL / 0 SKIP / 0 BLOCKED | 同左 | 退出码 0 |
| 全量 wall time | 1388.469s（23m08s） | 1203.640s（20m04s） | -184.829s（-13.31%） |
| 测试 phase wall | 1384.812s | 1199.718s | -185.094s（-13.37%） |
| 全部套件累计耗时 | 1384.796s | 1391.467s | +6.671s（并发调度开销） |
| 实际并行重叠时间 | 0 | 191.749s | — |
| 有效 workers 峰值 | 1 | 2 | 2 |
| 实际并行配对数 | 0 | 17 | 新增 4 组 |
| 串行回退套件数 | 108 | 74 | 无许可/独占/浏览器独占 |
| 回退原因 | — | `no_verified_adjacent_pair`=37、`browser_exclusive`=29、`explicit_serial`=8 | — |
| 断言计数差异 | — | — | 0 套差异（含 learning-connections 88、learning-progress 96/96） |
| 系统 CPU 峰值/均值 | 24.4% / 6.2% | 24.2% / 7.1% | 系统级采样 |
| 可用内存最低 | 2912.5 MB | 2767.2 MB | 物理内存 |
| 内存负载峰值 | 81% | 82% | 其余为宿主占用 |

资源采样方法：运行期间每 2s 读取 Windows 系统级 CPU（`GetSystemTimes` 差分，跨全部逻辑核）
与可用物理内存（`GlobalMemoryStatusEx`）。

最慢 15 套（串行）：

| 排名 | 套件 | 类型 | 耗时(s) | 断言 |
|---:|---|---|---:|---|
| 1 | static-posts-seo | browser | 93.7 | 60/60 |
| 2 | sw-consistency | browser | 85.8 | 37/37 |
| 3 | wikilink-version-consistency | browser | 70.4 | 17/17 |
| 4 | performance-accessibility | browser | 52.9 | 59/59 |
| 5 | search-best-match | browser | 52.9 | 47/47 |
| 6 | industrial-robotics-manufacturing-content | browser | 45.4 | 71/71 |
| 7 | papers-deeplink | browser | 43.9 | 63/63 |
| 8 | test34 | python | 37.5 | 82/82 |
| 9 | test33 | python | 33.2 | 95/95 |
| 10 | ui-refresh | browser | 32.4 | 59/59 |
| 11 | learning-progress | browser | 30.0 | 96/96 |
| 12 | learning-connections | browser | 29.7 | 88 passed（无总计行） |
| 13 | knowledge-center | browser | 29.5 | 逐项 PASS（无总计行） |
| 14 | browser | browser | 26.7 | 37/37 |
| 15 | audit | jsdom | 23.0 | 逐项 PASS（无总计行） |

## 8. 目标达成与瓶颈分析

- 本地目标为 wall time 降低 20%–30%（目标 ≤ ~971.9s，争取接近 17min）。
- 实际降低 **13.31%**（1388.5s → 1203.6s），**未达到 20% 目标**。未以牺牲可靠性强行达标。
- 原因量化：
  1. 浏览器套件独占 1003.6s（72.3%），且精确相邻配对是硬契约；
  2. 17 组许可的实际重叠 191.75s 已几乎等于这 17 组理论最小耗时之和 191.77s，
     即当前配对表下重叠已饱和；
  3. 仍有 29 套浏览器套件因 SW/性能/长链路/相邻被 jsdom 隔断而无法配对，
     可配对浏览器时长仅约 383s，另有大量相邻位置被短 jsdom/python 套件占用；
  4. 全量累计耗时仅从 1384.8s 变 1391.5s（+6.7s），并发本身没有明显拖慢套件，
     瓶颈是“可并行覆盖面”而非 worker 争用（系统 CPU 峰值 ~24%，内存仍余 2.7GB+）；
  5. 若要接近 17min 需扩大配对覆盖（重新评估相邻顺序/允许非相邻精确配对）或引入
     M4A-2 多 worker/CI 分片；本阶段按约束不贸然开放 4/8 workers。

## 9. 后续 M4A-2 分片候选方案（仅提案，未实施）

基于本次串行全量耗时的 LPT 贪心均衡（详见 `M4A1_PERF_COMPARISON.json` →
`m4a2_shard_proposal`，包含每个分片的完整套件列表）：

| 方案 | 分片 | 套件数 | 预计套件累计 | 预计 wall（+10s 启动开销） | 浏览器累计 |
|---|---:|---:|---:|---:|---:|
| 3 分片 | 1 | 34 | 461.6s | 471.6s | 320.1s |
| 3 分片 | 2 | 35 | 461.6s | 471.6s | 308.9s |
| 3 分片 | 3 | 39 | 461.5s | 471.5s | 374.6s |
| 4 分片 | 1 | 26 | 346.2s | 356.2s | 239.4s |
| 4 分片 | 2 | 27 | 346.2s | 356.2s | 244.3s |
| 4 分片 | 3 | 25 | 346.2s | 356.2s | 269.0s |
| 4 分片 | 4 | 30 | 346.1s | 356.1s | 250.9s |

候选建议：优先评估 4 分片矩阵（预计每分片 ~6min + CI 依赖安装/启动开销），
每分片内部默认 `--workers 1`、保持现有串行屏障与完整套件注册；
需在 M4A-2 单独验证 CI 总时长、三处门禁保持、分片报告汇总与失败传播。
（未修改 CI 为分片或矩阵。）

## 10. 交付物索引

- 报告：`docs/maintenance/M4A1_TEST_PARALLEL_REPORT.md`
- 资源矩阵（108 套）：`docs/maintenance/m4a1-test-parallel/M4A1_TEST_RESOURCE_MATRIX.csv`
- 验收矩阵：`docs/maintenance/m4a1-test-parallel/M4A1_TEST_MATRIX.csv`
- 性能对照 JSON：`docs/maintenance/m4a1-test-parallel/M4A1_PERF_COMPARISON.json`
- 串行/并行全量原始 JSON/报告与资源采样：`docs/maintenance/m4a1-test-parallel/performance/`
- 新增配对证据：`docs/maintenance/m4a1-test-parallel/M4A1_PAIR_EVIDENCE.csv` 与 `pairs/`
- Flaky 复现与整改记录：`docs/maintenance/m4a1-test-parallel/flaky/README.md`、`flaky/post-fix-stress.log`

## 11. CI / 发布边界与最终状态

- 未修改 `.github/workflows`；保留 push tests、PR tests、content-gate 三项门禁。
- 正式回归套件保持 108 套且全量通过；无生产文件/SPA/SW/Pages 变更，SW 版本未递增。
- 最终代码冻结提交 `3cfefe8`；全量串行与并行验收均在该提交完成，随后仅新增文档与证据。
- 通过 `gh` 创建 PR 到 `main`，等待三项 CI 在最终 SHA 完成并核实本地=远程、工作树干净；
  不自动合并、不直接推送 `main`。
- **最终状态：`M4A1_PR_READY`**。

## 12. 额度说明

本环境未提供模型/积分/token 用量查询接口，无法获取相关数值，未做虚构估算。
