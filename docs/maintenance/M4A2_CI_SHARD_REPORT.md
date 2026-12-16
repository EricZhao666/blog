# M4A-2：CI 四分片并行、负载均衡与统一验收门禁报告

## 1. 基线与范围

- 仓库：`D:/workfunny/blog`
- 开发基线：`9af1904ca048906265fb442cca025af683ce4ebe`（PR #65 已合并，M4A-1 已合入）
- 工作分支：`perf/ci-sharded-regression`
- 冻结代码提交：`9c62b4929cfe3f903b99c41a67364e8cd7332fad`
  （包含首轮串行回退 CI 暴露的 shard job timeout 修复；仅测试基础设施与 CI 工作流）
- 正式回归套件：原有 108 套全部保留，新增独立专项 `ci-shard-gate` 后共 **109 套**。
- 复用：`scripts/run_tests.py`、M4A-1 调度器/资源矩阵/串行耗时与四分片参考方案。
- 未执行 M4B/M4C/Content-R7；未修改生产页面/SPA/文章/论文/`sw.js`/`CACHE_VERSION`/Pages 配置；
  未修改独立 `content-gate` 工作流；未自动合并或推送 `main`。

## 2. 分片计划生成（`scripts/ci_shard_plan.py`）

- 权威来源：直接加载 `scripts/run_tests.py` 的 `TESTS` 正式注册表；不硬编码 108/109 或分片套件名。
- 方法：默认四分片，LPT（最长处理时间优先）贪心均衡；按耗时降序、等耗时按注册顺序稳定排序，
  选当前负载最小分片、同负载取小编号分片，保证完全确定性；分片内按注册顺序排序，
  保留既有执行先后与显式串行屏障顺序。
- 耗时来源：`docs/maintenance/m4a1-test-parallel/performance/full-serial.json`（108 套正式串行耗时），
  参考 `docs/maintenance/m4a1-test-parallel/M4A1_PERF_COMPARISON.json` 的串行汇总与四分片方案。
- 新套件保守估计：`browser=90s`、`jsdom=30s`、`python=30s`；本次新增 `ci-shard-gate` 使用
  `conservative_python_30s` 并记录在 `weight_sources`。
- 校验：覆盖全集、每套恰好一次、无未知/重复/遗漏、分片 id 为 `0..n-1`、分片内注册顺序、
  `registry_digest` 与当前注册表一致、`plan_digest` 重算一致；否则直接失败（退出码 2）。
- 自动收敛：新增套件自动纳入（保守估计），删除/重命名套件时旧耗时进入 `ignored_timing_entries`，
  计划按当前注册表重新生成并覆盖全集；已由专项 P6/P7 验证。
- 计划产物：
  - 并行计划：[shard-plan.json](m4a2-ci-shards/shard-plan.json)（matrix：`shard-matrix.json`）
  - 串行回退计划：[shard-plan-serial.json](m4a2-ci-shards/shard-plan-serial.json)

| 分片 | 套件数 | 类型分布 | 预计耗时(s) |
|---|---:|---|---:|
| `shard-0` | 27 | jsdom 11 / python 6 / browser 10 | 353.686 |
| `shard-1` | 26 | jsdom 11 / python 6 / browser 9 | 353.706 |
| `shard-2` | 28 | jsdom 11 / python 6 / browser 11 | 353.720 |
| `shard-3` | 28 | jsdom 7 / python 10 / browser 11 | 353.684 |

- 总预计：1414.796s；最大 353.720s；最小 353.684s；负载差 0.036s；不均衡比 1.000。
- 计划摘要：`plan_digest=57480942ccf0ee7c987181f59760af8e08049cd8b99090bea51a751422fc9fd8`；
  注册表摘要：`registry_digest=c02aac00922c4bec376ca8928044f7bd5ec27d545cc5b3e284aad28fab2c76aa`。
- 串行回退计划：`mode=serial`、单分片 `shard-0`、保持 109 套完整注册顺序，
  摘要 `plan_digest=636e1add33eee00a81fd2733f396567df4c7836f0a9104d26525caf7c04b4d3d`。

## 3. GitHub Actions 矩阵改造（`.github/workflows/tests.yml`）

结构：`plan` → 四个独立 `shard` 矩阵 job → 统一 `summary` 验收 job。

- 触发：保留 `push`、`pull_request`、`workflow_dispatch`；`workflow_dispatch.inputs.mode`
  支持 `parallel`（默认四分片）与 `serial`（完整串行回退）。
- 权限：`permissions: contents: read`（最小只读，无 Secrets 依赖）；保留同分支 concurrency 自动取消。
- `plan`：Python 3.12，生成并校验计划，输出 matrix/mode/shard_count/plan_digest/registry_count，
  上传 `shard-plan-<run_id>-<run_attempt>`。
- `shard` 矩阵：`fail-fast: false`；独立 checkout、Node.js 22、Python 3.12、Ubuntu 24.04、
  `npm ci`、`npx playwright install --with-deps chromium`（`PW_CHANNEL=chromium`）；
  复用现有 runner 经 `ci_shard_gate.py run-shard` 执行 `--only <本分片套件> --workers 1`
  （不叠加未在 CI 实测的单机并行）；保留完整语法检查（不跳过）；
  `run-shard` 以 runner 原始退出码失败 job，同时在 `if: always()` 步骤上传 JSON、Markdown、
  浏览器证据到唯一 artifact `test-shard-<shard_id>-<run_id>-<run_attempt>`。
- `summary`：job 名称保留 **`node-22 / python-3.12`**（既有 required check 名称），
  `needs: [plan, shard]`、`if: always()`；下载当前执行代次的计划与分片报告，
  运行统一验收门禁并上传 `test-report-<run_id>-<run_attempt>`。
  测试/门禁步骤无 `continue-on-error`；仅产物下载步骤使用 `continue-on-error` 以便前序失败时
  仍能产出失败原因，但最终放行完全由 `aggregate` 退出码决定。
- 未修改独立 `content-gate` 或 Pages 配置。

## 4. 汇总验收与失败安全（`scripts/ci_shard_gate.py`）

- 分片封签 `seal_shard` 写入身份：`workflow/run_id/run_attempt/head_sha/plan_digest/registry_digest/
  mode/shard_id/shard_name`，并校验实际执行套件顺序与计划分片完全一致。
- 汇总门禁同时要求：
  1. `plan_job_status=success` 且 `shard_jobs_status=success`（仅报告 PASS 但 job 失败仍拒绝）；
  2. 计划文件存在、结构合法、与当前正式注册表一致、`plan_digest`/`registry_digest` 匹配；
  3. 全部分片报告存在、JSON 可解析、结构合法、无重复分片报告、无计划外分片；
  4. 每份报告身份与当前 `GITHUB_RUN_ID / GITHUB_RUN_ATTEMPT / GITHUB_SHA / plan_digest /
     registry_digest / mode / shard_name` 完全一致（错误提交、旧执行代次、篡改报告均拒绝）；
  5. 每分片实际结果套件序列与计划分片完全一致；全局实际套件 ID 集合与 109 套注册表完全一致、
     每个恰好一次、无重复/遗漏/未知（不是只看报告数量或 PASS 总数）；
  6. runner 结论 PASS、分片 PASS 数等于分片套件数；逐结果 `ok=true`、`exit=0`、无 blocked、
     无 timeout、无 interrupted；FAIL/SKIP/BLOCKED 均为 0；语法检查全部 OK；
     汇总前校验 runner 报告的 pass/fail/skip/blocked 计数与逐结果实际一致；
  7. 无中断、无超时、无未完成分片；`interrupted_count=0`；
  8. M4A2-R 新增（见 §9）：`runner_exit_code` 必须显式为整数 0；汇总/行计数必须是非负整数
     （拒绝 bool/null/负数冒充）；PASS 套件退出码/阻塞/超时/中断状态一致；断言计数存在时
     自洽且 PASS 要求失败数 0、通过数等于总数（`counts=None` 合法保留）；语法检查清单非空、
     结构合法、覆盖 runner 文件发现契约且全部为 True；`plan_shard` 与权威计划完全一致；
     结果的 `name/file/kind` 与正式注册表一致；`selection`/`suite_execution_order` 校验；
     `run_shard` 运行前清理本次目标旧报告，本轮未生成新报告直接失败（不复用旧 JSON 封签）。
- 输出：`tests/reports/last-run.json` 与 `last-run.md`，复用现有 `run_tests.write_report`
  生成兼容既有消费者的字段（`started/verdict/pass/fail/skip/blocked/results/syntax/wall_seconds/
  by_kind/slowest/timeouts` 等）与 Markdown 表格，并追加 CI 分片验收/身份/检查/失败原因章节；
  汇总只写入独立输出文件，不覆盖各分片原始 JSON/Markdown（专项 A3 哈希校验）。
- **部分重跑与执行代次契约**：
  - 计划和分片产物名称均包含 `run_id`、`run_attempt`；报告内也封签 `run_attempt`；
  - 汇总只下载 `test-shard-*-<run_id>-<run_attempt>` 当前执行代次的产物；
  - 旧执行代次成功报告不会被本次失败报告覆盖，也不可能混入当前汇总；
  - GitHub 上只重跑部分分片时，未重跑分片在当前 `run_attempt` 下没有报告，汇总会保守失败并
    提示全量重跑；完整重跑全部 job 后四份当前代次报告齐全方可放行。

## 5. 负向回归专项（`ci-shard-gate`，原 41 项 + M4A2-R 新增 36 项 = 77 项）

新增独立套件 `tests/test67_ci_shard_gate.py` 并正式注册为第 109 套（未删除原有 108 套）。
- 整改前原始输出：[negative-tests-result.txt](m4a2-ci-shards/negative-tests-result.txt)（41/41 PASS）；
- 整改后原始输出：[negative-tests-result-r1.txt](m4a2-ci-shards/negative-tests-result-r1.txt)（77/77 PASS）；
- 原有 41 项断言全部保留，未删除或改写。

覆盖矩阵（原有 41 项）：

| 类别 | 覆盖点 | 用例 |
|---|---|---|
| 分片计划 | 四分片覆盖全集每套一次、确定性/摘要稳定、LPT 均衡、分片内注册顺序、缺失耗时保守估计、新增自动纳入、删除/重命名自动收敛、serial 计划 | P1–P8 |
| 计划负向 | 注册表重复、计划遗漏/未知/跨分片重复/顺序与摘要篡改直接失败 | P9–P13 |
| 正常汇总 | 四分片完整汇总 PASS、退出码 0、兼容字段/Markdown、兼容既有消费者、保留分片元数据与 wall 统计、不覆盖分片原始证据 | A1–A4 |
| 覆盖/计数 | 串行与分片套件覆盖及可核实断言计数一致；无聚合计数的套件保持 `None` 不伪造 | A5 |
| 汇总负向 | 报告缺失/损坏/结构非法/重复；错误提交；旧 run_attempt；错误 run_id；报告 PASS 但分片 job 失败；FAIL/SKIP/中断/BLOCKED/超时；数量正确但 ID 重复/遗漏；计划 job 失败；计划缺失；计划与当前注册表不一致 | A6–A21 |
| 工作流静态契约 | push/PR/dispatch、只读权限、四矩阵 fail-fast=false、`--workers 1`/run-shard、`node-22 / python3.12` 汇总名称、唯一产物命名、串行回退输入、Node22/Python3.12/Ubuntu24.04/npm ci/Chromium、测试与门禁步骤无 continue-on-error | A22–A28 |

覆盖矩阵（M4A2-R 新增 36 项，D1–D4）：

| 类别 | 覆盖点 | 用例 |
|---|---|---|
| D1 状态/退出码/计数 | runner_exit_code 非零/缺失直接失败（不依赖 job 状态）；封签拒绝 None/bool/str/float 退出码；PASS 与失败断言计数矛盾、计数不自洽；PASS 套件 exit 非 0/blocked/timeout/reason 矛盾；报告 pass=True、skip=null、fail=-1 类型非法；行 counts 含 bool、exit=False、ok=1、timeout=null 类型非法；counts=None 合法保留 | D1-1–D1-18 |
| D2 语法检查覆盖 | 空语法检查清单失败且 `syntax_checks_valid=false`；缺失文件；SKIP；FAIL；结果状态非法；条目结构非法（按 runner 文件发现契约动态计算覆盖，不硬编码 127 个文件） | D2-1–D2-7 |
| D3 封签计划/注册表一致 | `plan_shard` 被篡改或缺失失败且 `plan_shard_matches=false`；套件 ID 正确但 file/kind 与正式注册表不一致；`selection` 不一致/缺失；`suite_execution_order` 不一致 | D3-1–D3-8 |
| D4 报告新鲜度 | 隔离目录模拟 runner：已有旧成功报告且本轮 runner 返回 0 但未生成新报告 → 返回 125、不重新封签、旧 raw 清理、不误删同目录用户文件与其他分片；本轮生成新报告 → 正常封签当前 run_id/attempt/SHA 并通过统一门禁 | D4-1–D4-3 |

定向运行结果（本地，M4A2-R 整改后）：
- `python scripts/run_tests.py --only ci-shard-gate --workers 1`：`PASS 1 / FAIL 0`，
  `ci-shard-gate` 77/77，测试阶段 2.5s，总耗时 6.1s；
- 整改前独立审查确认 41/41 PASS 但额外反例存在错误放行；新增 36 项针对 D1–D4 的负向反例
  整改后全部按预期失败/通过（输出见 `negative-tests-result-r1.txt`）；
- 使用整改后门禁对既有真实串行回退证据（109 套、`run_id=local-serial`）重跑 `aggregate`：
  `PASS 109 / FAIL 0 / SKIP 0 / BLOCKED 0`，16 项门禁检查（含新增 `runner_exit_codes_zero`、
  `plan_shard_matches`、`syntax_checks_valid`）全 true，确认未误伤真实全量报告；
- 未重复执行本地 109 套全量；正式 109 套回归仍由 CI 全量分片/串行完成。

## 6. 本地回退路径兼容与串行回退验证

- 未修改 `scripts/run_tests.py` 的本地行为：默认完整串行、`--workers 2` 安全并行、`--only`、
  `--group`、Markdown/JSON 报告、原退出码（0/1/2/130）与进程树清理均保留；test47/test50 全部通过。
- **本地完整串行回退验证**（同一 `run-shard` + `aggregate` 门禁路径，`mode=serial`）：
  - 计划：`shard-plan-serial.json`；`run-shard` 运行 109 套（`--workers 1`）→ 封签报告；
  - `aggregate` 严格校验通过，`runner wall=1464.562s`、`PASS 109 / FAIL 0 / SKIP 0 / BLOCKED 0`、
    `gate=true`；记录见 [serial-fallback/summary.json](m4a2-ci-shards/serial-fallback/summary.json)、
    `serial-run.txt`、`last-run.md/json`。
  - 同环境覆盖与断言计数核对：本地 Windows 串行运行 `test45` 因平台资源条件内部 SKIP 1
    （73/73，suite 仍 PASS），与 Linux CI 的 74/74 不可直接比较；同平台（Linux CI）串行与分片
    对比见第 7 节，套件顺序与所有可核实计数差异为 0。
- **GitHub Actions `workflow_dispatch` 串行回退验证**：
  - 首轮发现：`timeout-minutes: 20` 会误杀完整串行回退（PR #65 基线串行 CI 约 20–23 分钟），
    首轮 run `49732352800` 在 19m54s 超时失败；已修正 `shard` job 超时上限为 35 分钟并保留注释
    （提交 `9c62b49`）。
  - 修复后 run：https://github.com/EricZhao666/blog/actions/runs/49736843913
    （`workflow_dispatch`、`mode=serial`、SHA `9c62b49`、`run_attempt=1`）：
    - 计划 job 7s（计划生成 0s）→ `test shard 0` 1304s → 汇总 job 8s；
    - runner wall `1266.517s`，109/109 PASS，FAIL/SKIP/BLOCKED=0，`gate=true`；
    - 工作流 wall `1329s`（22m09s），累计 job 1319s ≈ 21.98 runner 分钟；
    - 汇总身份 `mode=serial`、`shard_count=1`、`plan_digest=636e1add…`、`registry_digest=c02aac00…`，
      与并行模式通过同等强度门禁。
    - 产物证据：`ci-evidence/serial-fallback-run-49736843913-last-run.{md,json}`。

## 7. 完整 CI 分片性能对照

基线：PR #65（`fce28a1`）CI 单 job 串行；新实现：冻结代码 `9c62b49` 正式 CI。
原始数据与逐 job/step 明细：[ci-performance-comparison.json](m4a2-ci-shards/ci-performance-comparison.json)
（`baseline`、`new_ci`、`plan`、`comparison`、`coverage` 完整字段）。

### 7.1 工作流整体（同事件对照）

| 事件 | 基线 run | 基线 wall | 新 run | 新 wall | wall 降低 | 基线 runner 分钟 | 新 runner 分钟 | 增量 |
|---|---|---:|---|---:|---:|---:|---:|---:|
| PR | 49722010682 | 1210s (20m10s) | 49735483782 | 401s (6m41s) | -809s (-66.86%) | 20.10 | 23.23 | +3.13 (+15.6%) |
| Push | 49721988626 | 1362s (22m42s) | 49735476201 | 403s (6m43s) | -959s (-70.41%) | 22.63 | 23.88 | +1.25 (+5.5%) |

- 目标 8–10 分钟：**达成**（实际 6m41s / 6m43s）；未减少任何测试或检查覆盖。
- 覆盖与结果：PR 分片汇总 `PASS 109 / FAIL 0 / SKIP 0 / BLOCKED 0`，55 项门禁检查全 true；
  串行回退 CI 同平台结果同为 109/109 PASS。
- 同平台串行 vs 分片（CI Linux，9c62b49）：套件名称/顺序完全一致；可核实断言计数差异 0；
  65 套有 COUNT_RE 聚合计数的套件元组一致（如 `test45 74/74`、`tech-navigation 75/75`、
  `ci-shard-gate 41/41`）；44 套仅有套件级 PASS/无聚合计数（`audit`、`learning-connections`、
  `knowledge-center` 等）保持 `null`，不冒充逐条计数一致。
- 聚合报告产物：[pr-run-49735483782-last-run.md](m4a2-ci-shards/ci-evidence/pr-run-49735483782-last-run.md)
  与对应 JSON；串行回退报告见上一节。

### 7.2 计划 / 分片 / 汇总拆解（新 CI）

| 项目 | PR run 49735483782 | Push run 49735476201 | 说明 |
|---|---:|---:|---|
| 计划生成 job | 6s（计划步骤 <1s，队列 2s） | 14s（计划步骤 2s，队列 2s） | checkout+python+生成+上传 |
| 分片 job（j0/j1/j2/j3） | 310 / 342 / 370 / 348s | 344 / 343 / 361 / 350s | 含安装、测试、上传全部步骤 |
| 分片测试步骤（j0/j1/j2/j3） | 282 / 282 / 300 / 293s | 287 / 307 / 298 / 318s | 不均衡波动主要在此 |
| 分片 runner wall（j0/j1/j2/j3） | 281.8 / 280.8 / 298.3 / 292.6s | — | 来自 PR 聚合报告 |
| 汇总 job（`node-22 / python-3.12`） | 18s（aggregate 步骤 1s） | 21s（aggregate 步骤 2s） | 下载计划/报告、汇总、上传 |
| 每分片安装依赖 `npm ci` | 1–3s | 1–3s | 4 份独立环境 |
| 每分片 Chromium 安装 | 17–44s | 22–42s | 4 份独立环境主要开销 |
| 每分片证据上传 | 1–2s | 1–2s | 唯一产物名 |
| 首次 job 排队时间 | 2s | 3s | run 创建到首个 job 开始 |
| 分片 job 排队时间 | 1–3s | 2s | 无显著排队积压 |
| 全部 job 累计 | 1394s ≈ 23.23 runner 分钟 | 1433s ≈ 23.88 runner 分钟 | plan+4 shards+summary |

### 7.3 分片负载均衡

- 计划预计：四片 353.686–353.720s，差 0.036s，不均衡比 1.000（按 M4A-1 串行耗时）。
- 实际测试负载（runner wall）：
  - PR：min 280.8s / max 298.3s / avg 288.4s，极差 17.5s（6.1% of avg），
    max/avg +3.4%，max/min 1.062；
  - Push：min 287s / max 318s / avg 302.5s，极差 31.0s（10.2% of avg），
    max/avg +5.1%，max/min 1.108。
- 偏差来源：新套件 `ci-shard-gate` 计划按保守 30s 估计但实际 <1s（`shard-1` 实际偏轻）；
  各 GitHub runner 的 Chromium/浏览器用例耗时波动与 `static-posts-seo` 等长套件波动；
  整体仍处于较均衡区间，最慢分片仅比平均高 3.4%–5.1%。
- runner 分钟增量与等待收益权衡：每 run 多约 1.25–3.13 分钟（+5.5%–15.6%，主要是 4×
  checkout/Chromium/上传与 4× 语法/环境检查），换取 wall 降低 809–959s（-66.9% 至 -70.4%）；
  以 PR 事件 4 个分片并发计，墙钟收益约 13.5 分钟 vs 额外全 job 累计约 3 分钟。
  若进一步压缩 runner 分钟，可在后续优化语法检查只跑一次或产物/依赖缓存，但不得减少覆盖。

## 8. M4A-1 证据归档收尾

- `docs/maintenance/m4a1-test-parallel/M4A1_PAIR_EVIDENCE.csv`：
  - 8 条 `evidence` 路径由错误的 `parallel_run*.json` 修正为实际文件名 `parallel-run1.json` /
    `parallel-run2.json`；
  - 新增 `count_comparability`、`count_semantics` 两列：`search-*`/`ui-refresh+performance-*`/
    `tech-navigation+static-posts-*` 为 `comparable_aggregate`（COUNT_RE 聚合计数）；
    `learning-connections+learning-progress` 标记 `suite_level_total_only`——learning-connections
    仅输出 `PASS learning-connections: 88 passed, 0 failed` 的套件级汇总，不是 COUNT_RE 聚合格式，
    不冒充逐条可比较断言计数一致；learning-progress 仍为 96/96 聚合计数。
- Flaky 压力测试原始日志：`docs/maintenance/m4a1-test-parallel/flaky/post-fix-stress.log`
  是 M4A-1 已生成且存在于工作树的 10 次逐轮结果+汇总日志，此前因 `.gitignore` 的 `*.log`
  规则未被 Git 跟踪；本次用 `git add -f` 补交，未改写或补造内容。M4A-1 报告中的首轮 20 次
  “20/20 PASS”仅存在于当时控制台输出，未落盘为独立原始日志文件，此处明确说明该份原始输出
  无法取得，不补造历史证据。

## 9. M4A2-R 整改：CI 汇总报告一致性与新鲜度门禁

- 基线：`71615de06c0937231aed6641f59a7f311fd75f8d`（PR #66）；整改分支仍为
  `perf/ci-sharded-regression`；整改代码提交：`8f5d9d841d4537fc05e5e3773a53b0f572653d1f`。
- 范围：保留四分片方案、LPT 负载均衡、串行回退、109 套正式回归与 required check
  `node-22 / python-3.12`；仅修改 `scripts/ci_shard_gate.py` 与 `tests/test67_ci_shard_gate.py`，
  未改生产页面/文章/论文/SPA/SW，未改 runner 本地行为与工作流结构。

### 9.1 D1：报告状态及退出码一致性

- `runner_exit_code` 必须存在且为严格整数（拒绝 bool/None/字符串/浮点）；封签阶段与汇总阶段
  均要求其为 `0`，不只依赖 GitHub job 状态。
- 汇总计数 `pass/fail/skip/blocked_total/interrupted_count` 必须是严格非负整数，
  `blocked/blocked_tests/timeouts/interrupted` 类型必须合法，禁止 bool/null/负数冒充 0。
- PASS 套件必须满足 `ok=True`、`blocked=False`、`exit` 严格整数 0、`timeout=False`、
  `reason` 不得为 timeout/interrupted；非 PASS 且非阻塞套件不得配 exit=0。
- 行 `counts` 仅允许 `None` 或长度 3 的非负整数列表：必须 `total=passed+failed`；
  PASS 套件要求 `failed=0` 且 `passed=total`；`counts=None` 保留为不可聚合口径，不虚构数量。
- 状态矛盾或结构非法时门禁明确 FAIL 并输出具体原因。

### 9.2 D2：语法检查覆盖完整性

- 汇总器不再放行 `syntax=[]`、状态为 None（SKIP）或结构非法报告；
- 通过加载既有 `run_tests.py` 的 `collect_files(['js','','tests','scripts'], '.js')` 与
  `collect_files(['','tests','scripts'], '.py')` 动态计算期望文件清单（不写死 127 个文件），
  与 runner 文件发现契约保持一致；
- 每个分片语法清单必须非空、无重复、条目结构合法、覆盖期望文件全集且每项结果严格为 True；
  缺失项、额外未知文件、SKIP、FAIL、非法状态均失败；新增检查 `syntax_checks_valid`；
- 未修改 `run_tests.py` 的语法检查强度，分片与串行模式均执行完整语法检查（不跳过）。

### 9.3 D3：封签计划与正式注册表一致性

- 汇总校验报告内 `plan_shard` 与当前权威计划对应分片完全一致（缺失/篡改/估算耗时被改均失败），
  新增检查 `plan_shard_matches`；
- 每条实际结果的 `name/file/kind` 必须与当前正式注册表一致（套件 ID 正确但文件或类型错误直接失败）；
- `selection` 必须存在且与计划分片套件序列完全一致；`suite_execution_order` 必须存在且等于
  预期串行执行顺序（`--workers 1`）；
- 保留原有 `run_id`、`run_attempt`、`head_sha`、`plan_digest`、`registry_digest`、`mode`、
  `shard_name`、`workflow` 的严格校验与身份类型非空字符串校验。

### 9.4 D4：报告新鲜度

- `run_shard()` 启动 runner 前只清理本次明确的输出目标路径（`raw_json`、`raw_md`、
  `out_dir/shard-report.json`、`out_dir/shard-summary.md`），不递归、不触碰其他分片或用户文件；
- runner 返回 0 但未生成新原始 JSON（或文件为空）时直接失败（退出码 125），不会把旧报告
  重新封签为当前 run_id/attempt/SHA；失败时保留新产生的原始证据用于诊断；封签失败提示保留原始证据。

### 9.5 整改前后验证

- 整改前（独立审查 + 原专项）：`ci-shard-gate` 41/41 PASS，但 D1–D4 额外反例存在错误放行
  （原输出保存在 `negative-tests-result.txt`）；
- 整改后定向运行：`python scripts/run_tests.py --only ci-shard-gate --workers 1`
  → `ci-shard-gate` **77/77 PASS**（原 41 项全部保留 + 新增 36 项 D1–D4 正负向），
  测试阶段 2.5s、总耗时 6.1s（输出 `negative-tests-result-r1.txt`）；
- 用整改后门禁重放既有真实串行回退证据（109 套、`run_id=local-serial`）：
  `PASS 109 / FAIL 0 / SKIP 0 / BLOCKED 0`，全部 16 项 gate checks（含新增
  `runner_exit_codes_zero`、`plan_shard_matches`、`syntax_checks_valid`）为 true，
  确认未误伤真实全量报告；
- 未重复执行本地 109 套全量；CI 仍保持四分片约 6–7 分钟加速成果与 109 套全量覆盖；
- 整改后 CI：
  - workflow_dispatch 串行回退：https://github.com/EricZhao666/blog/actions/runs/49745904963
    （`mode=serial`，SHA `8f5d9d8`，经统一门禁验收 109/109 PASS，详见交付记录）；
  - PR 分片 tests：https://github.com/EricZhao666/blog/actions/runs/49745890133
  - content-gate（PR）：https://github.com/EricZhao666/blog/actions/runs/49745890095
  - 最终文档提交（PR #66 当前头部）的 push 分片 tests、PR 分片 tests、content-gate 均以
    PR 头部 SHA 的检查结果为准（全绿后方进入 `M4A2_MERGE_READY`）。
  - 注：触发 `workflow_dispatch` 时与同分支 push tests 共享 concurrency 组，push run
    `49745879232` 被自动取消（并非门禁失败）；最终文档提交会重新触发完整 push/PR tests 与
    content-gate 并全部通过。

## 10. 交付物与最终状态

- 报告：`docs/maintenance/M4A2_CI_SHARD_REPORT.md`
- 验收矩阵：`docs/maintenance/M4A2_CI_SHARD_TEST_MATRIX.csv`
- 分片计划 JSON：`docs/maintenance/m4a2-ci-shards/shard-plan.json`、
  `shard-matrix.json`、`shard-plan-serial.json`
- 负向测试结果：`docs/maintenance/m4a2-ci-shards/negative-tests-result.txt`（原 41 项）、
  `negative-tests-result-r1.txt`（M4A2-R 77 项）
- 性能对照 JSON：`docs/maintenance/m4a2-ci-shards/ci-performance-comparison.json`
- CI 证据：`docs/maintenance/m4a2-ci-shards/ci-evidence/`（PR 分片聚合报告、串行回退聚合报告）
- 串行回退验证记录：`docs/maintenance/m4a2-ci-shards/serial-fallback/`
- M4A-2 原冻结代码提交 `9c62b4929cfe3f903b99c41a67364e8cd7332fad` 的正式 CI：
  - PR 分片：https://github.com/EricZhao666/blog/actions/runs/49735483782
  - Push 分片：https://github.com/EricZhao666/blog/actions/runs/49735476201
  - workflow_dispatch 串行回退：https://github.com/EricZhao666/blog/actions/runs/49736843913
  - content-gate：https://github.com/EricZhao666/blog/actions/runs/49735483740
- M4A2-R 整改代码提交 `8f5d9d841d4537fc05e5e3773a53b0f572653d1f` 的 CI：
  - workflow_dispatch 串行回退：https://github.com/EricZhao666/blog/actions/runs/49745904963
  - PR 分片：https://github.com/EricZhao666/blog/actions/runs/49745890133
  - content-gate（PR）：https://github.com/EricZhao666/blog/actions/runs/49745890095
- PR：https://github.com/EricZhao666/blog/pull/66（沿用原分支，不新建 PR、不自动合并、
  不直接推送 `main`；最终文档提交的 SHA 以 PR 头部与三项 workflow 检查为准）。
- **最终状态：`M4A2_MERGE_READY`**。
