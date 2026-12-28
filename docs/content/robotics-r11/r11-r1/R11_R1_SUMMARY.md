# Content-R11-R1 报警持续性与工程误报边界修复摘要

## 1. 阶段定位与版本边界（R11-R 与 R11-R1 严格区分）

| 维度 | R11-R（PR #84，历史已合并） | R11-R1（本修复阶段，当前有效结果） |
| --- | --- | --- |
| 性质与状态 | 已合并到 `main` 的历史版本（merge commit `86b1984fc8876682794f7adc3aae9a389ee6f9b6`），报告与证据**逐字节冻结** | 独立修复分支 `fix/r11-alarm-persistence` 上的工程修复，不属于 R12，不启动 M5E，不自动合并，提交独立 PR 等待人工审核 |
| 报警持续机制 | 各通道先布尔 OR，再按样本/填充逻辑做单层持续判断；热残差用 `last_tb` 填充缺失 | **三层架构**：Layer 1 单通道五态状态机（`IDLE/PENDING/ACTIVE/RECOVERING/HOLD_INVALID`）→ Layer 2 方法族内锁存态融合（无独立计时器、绝不跨族融合）→ Layer 3 解耦规则归因（允许不确定归因） |
| 缺失与异常时间戳 | 缺失温度被 `last_tb` 填充当作越限（缺陷 A）；时间跳变/回退/重复缺乏分级防护 | 缺失绝不作为越限证据（`ch_valid=0`）：未确认态缺失立即回 `IDLE`，锁存态最多保持 `3.0s` 物理预算（`HOLD_INVALID`，`dur_s=0`）；`t` 非单调/非有限触发 C1 保持状态且高水位 `last_t` 不回退；`dt > 1.5*expected_dt_s` 中断连续性证据 |
| 解除与滞回 | 无独立滞回释放线与恢复去抖，产生大量单采样微脉冲误报 | 释放阈值 `enter/1.06`（`gt`/`abs_gt`）或 `enter*1.06`（`lt`）；连续低于释放阈值满 `recovery_s = expected_dt_s` 才解除；短暂恢复后重越限记 `retrigger` 且保持同一 `event_id` |
| 事件与误报口径 | `len(normal_idx)*dt` 计算正常时长；按 `fault_active` 切事件；故障前已有报警记 `confirm_delay=0` 且算检出 | 步长积分权重 `w[i]`（超 `1.5*Δt` 空洞不计时长）；按融合 `event_id` 切事件绝不按 `fault_active` 切断；检出必须由故障段内**新事件起点**触发（否则 `pre_fault_alarm_masking=True, detected=False`） |
| 正常工况误报（M4） | S1/S2/S3 在 1 Hz 下为 `0/h`；S9 参数失配正常 **均值 `10.8/h`、std `13.36`、最差 `36.0/h`**（点级 FAR 均值 `0.73%`） | S1/S2/S3 在 1 Hz 下保持 **`0.00%` FAR、`0/h` 误报事件频率**；S9 参数失配正常 **均值 `8.4/h`、std `8.98`、最差 `24.0/h`**（逐种子 `[12, 24, 0, 6, 0]` /h；代价：点级 FAR 均值 `2.33%`、误报积分时长均值 `14.0s`） |
| 逐点证据与独立审计 | 逐点 CSV 仅 13 列；独立审计主要依赖已算好的 `*_alarm` 列 | 逐点 CSV **33,000 行 × 126 列**（含原始传感器、11 通道 score/五态/时长/恢复/保持/7 位 flags、融合掩码/事件号、归因）；另有 152 行事件台账；独立审计器不 import 仿真/状态机模块，从原始传感器列重算全链路，0 偏差 |

### 1.1 已废止、不得作为当前实现或当前结论引用的历史口径

- **8 工况旧结果**：R11 初版（在 R11-R 扩展为 11 场景、5 独立测试种子之前）的 8 工况单种子结果**全部废止**，当前结论只基于 11 个场景（S1–S11）在 `TEST_SEEDS = [30001, 30002, 30003, 30004, 30005]` 5 个独立种子上的完整重跑。
- **S6 旧检测延迟结论**：初版/旧口径下将预故障已存在报警或填充后持续记为有效检出（甚至记 `0s` 延迟）的 S6 延迟结论**已废止**。当前有效 S6 指标只引用本摘要与 R11-R1 实验报告中的 R11-R1 口径（M4 首次越限延迟均值 `41.4s`、确认延迟均值 `44.40s`、5/5 检出、全点 MDR `11.69%`、有效观测 MDR `11.73%`，以及 M1 固定阈值在 S6 `0/5` 全漏检、事件级 MDR `100%`）。
- **非实现算法名称**：早期草稿曾出现的 `DPCA / SPE / CUSUM / RBC` 名称**不属于当前实现，严禁再引用**。当前四个方法的正式名称为：
  - **M1 固定阈值**（`M1_fixed_threshold`）：差压上限、轴瓦温度上限、运行流量下限、回油压力下限的独立阈值报警与融合；
  - **M2 正则化 Mahalanobis 距离 + EWMA**（`M2_reg_mahalanobis_ewma`）：训练集正则化协方差逆 + 校准集分位阈值的统计距离 EWMA 监测；
  - **M3 工况归一化残差 + EWMA**（`M3_regime_residual_ewma`）：工况归一化残差通道（`dp`、`q`、`tb`）EWMA 监测；
  - **M4 多变量物理残差 + EWMA + 规则归因**（`M4_multivariate_physics_ewma_rules`）：堵塞指示、流量残差与热残差三通道 EWMA + 规则融合与解耦归因。
  上述四方法的报警持续性与解除统一由 R11-R1 三层五态状态机承担（进入阈值保持 R11-R 校准冻结值，阈值本身未改动）。

## 2. R11-R1 关键实验结论速览（1 Hz，5 独立测试种子）

### 2.1 正常与失配正常场景（M4 及其他方法对比）

| 场景 | M1 点级 FAR 均值 / ev/h 均值 | M2 点级 FAR 均值 / ev/h 均值 | M3 点级 FAR 均值 / ev/h 均值 | M4 点级 FAR 均值(最差) / ev/h 均值(标准差, 最差) |
| --- | --- | --- | --- | --- |
| S1 正常温升 | `7.50%` / `6.00/h` | `0.00%` / `0.00/h` | `0.00%` / `0.00/h` | `0.00%`（最差 `0.00%`）/ **`0.00/h`**（std `0.00`，最差 `0.00/h`） |
| S2 间歇冷却 | `8.73%` / `6.00/h` | `0.00%` / `0.00/h` | `0.00%` / `0.00/h` | `0.00%`（最差 `0.00%`）/ **`0.00/h`**（std `0.00`，最差 `0.00/h`） |
| S3 转速+黏度偏移 | `30.23%` / `12.00/h` | `0.00%` / `0.00/h` | `0.00%` / `0.00/h` | `0.00%`（最差 `0.00%`）/ **`0.00/h`**（std `0.00`，最差 `0.00/h`） |
| S9 参数失配正常 | `0.00%` / `0.00/h` | `0.00%` / `0.00/h` | `0.00%` / `0.00/h` | `2.33%`（最差 `8.50%`）/ **`8.40/h`**（std `8.98`，最差 `24.00/h`） |

**S9 收益与代价并列结论**：相对 R11-R 历史基线，M4 在 S9 每小时误报警事件频率均值由 `10.8/h` 降至 `8.4/h`（-22.22%），标准差由 `13.36` 降至 `8.98`，最差值由 `36.0/h` 降至 `24.0/h`，`span_s=0` 单采样毛刺误报事件由 4 个降为 0 个，且未靠硬合并独立事件（报警总数 7、真实解除 6 次、结束仍激活 1 次，恒等成立）。代价是点级 FAR 均值由 `0.73%` 升至 `2.33%`、5 种子误报积分时长均值由 `4.40`s（22 个正常误报样本 × 1s ÷ 5 种子）升至 `14.0s`（逐种子 `[8, 51, 0, 11, 0]` 秒）。注意：R11-R1 S9 参数失配正常残余误报主要来自 M4 热残差阈值在模型失配偏置下的越限，工程现场部署仍需关注。

### 2.2 故障与反例场景（M4 主方法，M1–M3 全量见实验报告）

| 场景 | M4 检出 | M4 首次越限延迟均值 | M4 确认延迟均值 ± 标准差（最差） | M4 点级 MDR（全点口径） | M4 事件级 MDR | M4 归因标签（精确 / 不确定比例） |
| --- | ---: | ---: | --- | ---: | ---: | --- |
| S4 滤芯堵塞 | 5/5 | 32s | 35.00s (±1.10s，最差 36s) | 9.21% | 0.00% | `filter_clogging` / 精确 `100.00%`、不确定 `0.00%` |
| S5 流量异常 | 5/5 | 9.6s | 12.60s (±0.49s，最差 13s) | 3.50% | 0.00% | `flow_anomaly` / 精确 `100.00%`、不确定 `0.00%` |
| S6 漂移+8%缺失 | 5/5 | 41.4s | 44.40s (±1.02s，最差 46s) | 11.69% | 0.00% | `thermal_residual_ambiguous` / 精确 `0.00%`、不确定 `100.00%` |
| S7 变工况+堵塞 | 5/5 | 29.8s | 32.80s (±0.75s，最差 34s) | 9.65% | 0.00% | `filter_clogging` / 精确 `100.00%`、不确定 `0.00%` |
| S8 耦合抵消反例 | 0/5 | — | 未检出（—） | 100.00% | 100.00% | `none`（未检出，无归因评分对象） |
| S10 真实轴瓦发热 | 5/5 | 36.6s | 39.60s (±1.50s，最差 41s) | 10.70% | 0.00% | `thermal_residual_ambiguous` / 精确 `0.00%`、不确定 `100.00%` |
| S11 失配+堵塞 | 5/5 | 29.4s | 32.40s (±1.36s，最差 34s) | 9.00% | 0.00% | `filter_clogging` / 精确 `100.00%`、不确定 `0.00%` |

- **S6 特别说明**：M1 固定阈值在 S6 为 `0/5` 检出（5 个全漏检，事件级 MDR `100%`）；M4 检出 `5/5`，`HOLD_INVALID` 在故障段内缺失保持报警点合计 `150` 点，全点口径 MDR `11.69%`、有效观测口径 MDR `11.73%` 双口径披露。
- **S6/S10 不确定归因保留**：S6（传感器漂移+缺失）与 S10（真实轴瓦摩擦发热）M4 均输出 `thermal_residual_ambiguous`（5/5 种子一致，不确定比例 `100%`、精确归因 `0%`），通用报警确认不受影响；S8 耦合抵消反例 M1–M4 全部 `0/5` 检出，诚实保留不可辨识结论。

## 3. 用户 12 条最终验收条件逐条对照

| # | 验收条件 | 当前状态 | 证据与说明 |
| ---: | --- | --- | --- |
| 1 | 全部专项测试通过 | **本地已验证通过** | `test_alarm_persistence_r11_r1.py` 35/35 通过；已挂载进正式 `test68` P 组子进程门禁，CI 随 117 套正式回归复核 |
| 2 | S1–S11 全部实验重新完成 | **本地已完成** | S1–S11 全部 11 个场景、3 档采样率、4 组 S4 消融统一口径重跑；`verify_recompute.py` Stage A 内存全量重跑与磁盘 JSON 完全相等 |
| 3 | 5 个独立测试种子全部纳入统计 | **已验证** | `TEST_SEEDS = [30001..30005]`，每个场景、每个方法恰好 5 组独立运行（共 220 个方法运行），训练/校准/测试种子互不相交断言通过 |
| 4 | 独立指标复算无偏差 | **本地已验证 0 偏差** | 独立审计器不 import 仿真/状态机模块，核对 33,000 行逐点、220 项逐种子方法、44 项聚合、152 行事件 CSV，12 个偏差类别全 0，`mismatchCount=0`；14 项故障注入全部拦截、未篡改对照通过 |
| 5 | S6/S10 不确定归因结论得到保留 | **已验证** | S6 与 S10 的 M4 在全部 5 个测试种子上均输出 `thermal_residual_ambiguous`（不确定归因比例 100%、精确归因 0%），同时通用报警 5/5 检出；审计器 `s6S10UncertainAttributionIndependentlyVerified=True` |
| 6 | S9 误报警事件频率得到完整披露 | **本地已验证（独立审计 S9 `independentS9M4Summary` 非空且一致、S9 逐种子/均值/std/最差全量披露）** | 5 种子均值 `8.4/h`、标准差 `8.98`、最差 `24.0/h`、逐种子 `[12, 24, 0, 6, 0]` /h，以及 FAR 代价与积分时长代价并列披露 |
| 7 | 不存在跨通道错误累计持续时间 | **已验证** | 每通道独立状态机实例与独立 `onset_t/dur_s`；融合层无持续时间累加器；`test_03` 与 2,200,000 对抗点自检、33,000 行逐点融合起点复核（每次融合新事件起点均存在某独立通道 `dur_s >= 3s`）全部通过 |
| 8 | 缺失和异常时间戳不能制造虚假持续证据 | **已验证** | 缺失样本 `exceed=0`、`ch_valid=0`；未确认态缺失立即回 `IDLE`，锁存态缺失最多 3s 物理预算保持（`dur_s=0`）后失效；`t` 回退/重复/非有限触发 C1 清空锚点且不回退高水位 `last_t`；`dt>1.5*Δt` 触发跳变中断；`test_02/05/08`、性质测试与自检全部通过 |
| 9 | 全部 117 套正式测试通过 | **由最终 SHA 的 CI 正式验收（本地跑定向与 `test68`）** | `scripts/run_tests.py` 0 字节改动保持 117 套与四分片；原 10 项与新 35 项案例测试挂入 `test68` P 组随 CI 四分片执行；本地跑定向与 `test68` 预检，全量四分片以 PR 最终 SHA 的 `node-22 / python-3.12`（push 与 PR 事件）实际 Checks 结果为准 |
| 10 | Chromium、Firefox、WebKit 全部通过 | **由最终 SHA 的 CI 正式验收（本地做定向引擎检查）** | `cross-browser.yml` 在 push 非 main 分支与 PR 上运行 `cross-browser (chromium)`、`cross-browser (firefox)`、`cross-browser (webkit)` 三个 job；最终结果以最终 SHA Checks 为准 |
| 11 | 内容审计 0 BLOCKER | **本地门禁预检 + CI `content-gate` 双重确认** | 本地运行 `content_audit.py --ci`（含在本机基线上确认 `blockers=0`）及全部 `content-gate.yml` 检查项；PR 上 `content / python-3.12` 正式复核 |
| 12 | PR 描述与正式报告数据一致 | **保证一致（生成器同源读取 JSON）** | 5 份正式报告、正文、PR body 的关键数字均由同一 `results_summary.json` / 审计 JSON 程序读取生成，提交后核对无手抄偏差 |

## 4. 交付物索引（仓库相对路径）

- 阶段 A 只读审计报告：`docs/content/robotics-r11/r11-r1/STAGE_A_AUDIT_REPORT.md`（附 `evidence/stage-a-audit-reproductions.json`）
- 报警状态机设计文档：`docs/content/robotics-r11/r11-r1/ALARM_STATE_MACHINE_DESIGN.md`（附 `evidence/state_machine_logic_selfcheck.json` 与可复跑 `state_machine_selfcheck.py`）
- 修复前后差异报告：`docs/content/robotics-r11/r11-r1/BEFORE_AFTER_DIFF_REPORT.md`
- 五种子完整实验报告：`docs/content/robotics-r11/r11-r1/FIVE_SEED_EXPERIMENT_REPORT.md`
- 独立复算报告：`docs/content/robotics-r11/r11-r1/INDEPENDENT_RECOMPUTE_REPORT.md`（附 `evidence/independent-metrics-audit.json` 与 `evidence/case-recompute.json`）
- 专项测试报告：`docs/content/robotics-r11/r11-r1/SPECIALIZED_TEST_REPORT.md`（附测试日志 `.txt`、`fault-injection-results.json`）
- 逐点证据与台账：`docs/content/robotics-r11/case/pointwise_alarms_1hz.csv.gz`（33,000 行）、`alarm_events_1hz.csv`（152 行）、`results_per_seed.csv`（220 行）、`results_summary.csv`（44 行）、`results_summary.json`
- SVG 图件：`docs/content/robotics-r11/case/fig1_lubrication_comparison.svg`、`fig2_sampling_tradeoff.svg`、`fig3_false_alarm_boundary.svg`（仓库文档资产，正文不直接嵌入 `docs/` 路径图片以保证线上静态站点无坏图；关键结论与数值全部在正文表格完整呈现）
- 历史归档：`docs/content/robotics-r11/r11-r1/history_r11_r/`（16 个 R11-R 原始文件字节副本 + `archive_manifest.json`），线上原路径历史文件 0 字节改动

### 本地治理与搜索零退步补充实测（2026-12-28）

- 正式治理套件 `tests/test68_maintenance_governance.py`（内含 P1–P7 治理检查及 P5/P6/P7 子进程实跑原 10 项、新 35 项、`verify_recompute.py`）本地实跑 **`188 / 188 PASS，FAIL 0`**（退出码 `0`），证据见 `r11-r1/evidence/test68-governance-run.txt`；全量 117 套正式回归由最终 SHA 的 CI `node-22 / python-3.12` 四分片验收。
- 修改过版本字面量的 3 个 Chromium 套件经官方 `run_tests.py` 定向运行全过（`CACHE_VERSION=2026-12-28-2` 下复验）：`search-discovery` 73/73、`learning-connections` 全量通过、`learning-progress` 96/96（`PASS 3 / FAIL 0`）；按 CI 环境变量本地串行复跑 `cross-browser.yml` 对应脚本，Firefox（77+30+33）、WebKit（77+30+33）、Chromium（M5D 33）全部 `fail=0, RC=0`（证据 `targeted-chromium-specs-run.txt`、`cross-browser-local-run.txt`）。
- 冻结搜索评测：新证据写入 `r11-r1/evidence/search-eval-*-r11r1.json` 与 `search-regression-compare-r11r1.json`，58 条主集 + R7–R11 各 12 条共 118 条查询的 `overall` 与逐条 `rows` 同 R11-R 冻结基线 **`rowDiffCount=0`**，R11 领域 Top1/3/5 保持 100%，R7–R11 合计 60/60 召回，历史搜索证据 0 字节改动。
- 统一内容审计 `content_audit.py --ci` **`blockers=0`**（warnings=157 与基线一致），README 统计 `5/5 PASS`，`resource_budget.py --check` PASS，Pages 发布产物 `files=379` 双次构建可复现闭合，SW 版本按治理流程先升至 `2026-12-28-1`、随后因 `js/data.js` 的 `readingMinutes` 元数据修正引起资产摘要变化再升至 **`2026-12-28-2`**，M5C 冻结 tar 证据与历史 SW 基线 0 改动。

### 首轮 CI 3 项非状态机失败修复补充（2026-12-28）

- **首轮 CI 事实**：提交 `bf9d6967acf16bbf5caa81beab718a7401ac689f` 上，PR `content / python-3.12`、两侧 6 个 `cross-browser (...)`、`test shard 2` 与 `test shard 3`（含 `test68`）均通过；`test shard 0`（`test18`、`static-posts-seo`）与 `test shard 1`（`performance-accessibility`）共 3 个断言失败，与报警状态机无关。
- **根因与修复**：
  - `test18`：`js/data.js` 中本文 `readingMinutes` 因 `split_posts.normalize_meta` 的 `extras` 覆盖停留在旧值 `13`（实算应为 `31`）；已用 `render_data_js` 规范写回 `31` 并同步全部派生产物，`test18` 本地官方复跑 **18/18 PASS**（150/150 一致）。
  - `static-posts-seo` S5.2（390px）与 `performance-accessibility` V2.2（320px）：本文超长行内 `<code>` 路径与紧凑 LaTeX 源码串在窄视口下形成未裁剪横向溢出；已将完整路径/字段清单放入 `<pre>` 代码块、行内改短指代，并在 LaTeX 源码间距命令与逗号后补普通空格（数学语义与渲染不变）。未改任何测试断言、未改 CSS；本地官方复跑 `static-posts-seo` **60/60 PASS**、`performance-accessibility` **59/59 PASS**。
- **最终验收口径**：全量 117 套与三引擎最终结果以本修复提交（新 SHA）的 GitHub Actions CI 实测为准；详细定位与证据见 `SPECIALIZED_TEST_REPORT.md` 第 9 节。
