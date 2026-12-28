# Content-R11-R1 独立复算与逐点证据审计报告

## 1. 独立性与零代码复用证明

- **审计脚本**：`docs/content/robotics-r11/case/independent_metrics_audit.py`（独立纯标准库实现）。
- **AST 静态验证的完整 import 集合**：`['collections', 'csv', 'gzip', 'json', 'math', 'pathlib', 'sys']`。
- **禁止导入项**：审计脚本**不导入** `simulate_lubrication_diagnosis`、`alarm_state_machine` 或仿真目录下任何其他业务模块；不调用仿真代码里的阈值、EWMA、残差模型、状态机或指标函数；不重跑仿真，只对已保存的逐点原始传感器观测和证据文件做独立数学重算。该约束由专项测试 `test_ast_independent_audit_no_forbidden_imports` 通过 AST 解析硬断言。
- **调用关系边界**：`audit_pointwise_evidence(case_dir)` 函数本身**只读不写**（在临时目录上执行 14 组故障注入证明它对传入目录只做读取比对），CLI 入口默认才把审计报告写入 `docs/content/robotics-r11/r11-r1/evidence/independent-metrics-audit.json`。
- **历史冻结证据不覆盖**：`verify_recompute.py` 的结果只写入 `r11-r1/evidence/case-recompute.json`（`phase = "Content-R11-R1"`），历史 `docs/content/robotics-r11/evidence/case-recompute.json` 保持 `phase = "Content-R11-R"` 原字节不变。

## 2. 从原始传感器到汇总指标的独立复算链路

### 2.1 逐点证据文件结构

- `pointwise_alarms_1hz.csv.gz`：确定性 gzip（`mtime=0`, `compresslevel=9`），解压后 **33,000 数据行 + 1 表头行（共 33,001 行）**、**126 列**、全 UTF-8 LF。
- 55 个独立实现流 = 11 个场景 × 5 个独立测试种子，每个实现流恰好 600 个采样行（1 Hz 网格 `t = 0..599s`）。CSV 中 `seed` 列采用 R11-R 以来的实现标识约定 `test_seed*100 + sc_idx`（保证 55 个实现流 ID 全局唯一、不碰撞，且可无损还原 `TEST_SEEDS = [30001..30005]` 与场景序号），`splits.testSeeds` 在 JSON 中单独显式声明并由审计器校验。
- 非 `m1_`–`m4_` 前缀的列（共 15 列，含基础时间与工况/传感器原始列）：`seed`, `scenario`, `t`, `fault_active`, `fault_type`, `fault_start_s`, `rpm`, `torque`, `oil_temp`, `mu_est_mpas`, `p_pump`, `p_post`, `delta_p`, `flow`, `bearing_temp` 等（其余 9 个物理量测/派生输入列为 `rpm`（主轴转速）、`torque`（负载扭矩）、`oil_temp`（油温）、`mu_est_mpas`（动力黏度估计）、`p_pump`（泵出口压力）、`p_post`（滤芯后压力）、`delta_p`（滤芯差压）、`flow`（流量）、`bearing_temp`（轴瓦温度）；其余 6 列为 `seed`/`scenario`/`t`/`fault_active`/`fault_type`/`fault_start_s` 元数据列。审计器直接从这些物理输入列（而非保存的 score 列）按运动/动力黏度换算与物理残差公式重算各通道原始特征，再做 EWMA 递推）。
- 每个通道的逐点字段（11 个通道，覆盖 M1 的 `dp/tb/flow/ppost` 四个物理阈值通道、M2 的统计综合异常量/Mahalanobis 量、M3 的三通道归一化残差、M4 的 `clog/flow/tb` 三个物理残差通道）包含：通道 score、五态整数 `state`、持续证据时长 `dur_s`、恢复累计 `recov_s`、无效保持时长 `hold_s`、布尔 `exceed`/`below_rel`/`retrigger` 以及打包的 7 位标志位 `*_flags`；每个方法族融合结果包含 `raw`、`alarm`、`event_id`、`fusion_mode`、通道使能/有效/越限/锁存/新确认掩码与归因列（M4 归因列 `m4_attr`）；行级另含 `fault_active`、`fault_type`、`fault_start_s`、`expected_dt_s` 与 `valid_eval` 等评价字段。

标志位编码（`*_flags`）：bit0 `enabled`(1)、bit1 `ch_valid`(2)、bit2 `ts_ok`(4)、bit3 `exceed`(8)、bit4 `below_rel`(16)、bit5 `alarm`(32)、bit6 `retrigger`(64)；五态编码 `IDLE=0, PENDING=1, ACTIVE=2, RECOVERING=3, HOLD_INVALID=4`。

### 2.2 八步独立重算与核对链

| 步骤 | 独立重算内容 | 核对对象 | 容差/规则 |
| --- | --- | --- | --- |
| 1. 配置与种子完整性 | 核对训练/校准/测试种子互不相交且 `TEST_SEEDS` 恰为 5 个指定独立种子；核对 `frozenThresholds1Hz` 所有阈值与校准裕度 `1.06`、`persistDurationS=3.0s`、`max_gap_s=1.5*expected_dt_s` 一致 | `results_summary.json` `splits` / `frozenThresholds1Hz` / `stateMachineConfig` | 严格相等；任何放宽阈值立即报 `config_integrity` |
| 2. 原始物理量与 11 通道 score | 直接从原始传感器列重算黏度/压力差/残差/统计距离，按 $\alpha=1-\exp(-\Delta t/4)$ 递推 EWMA 或方差，与 CSV 各通道 score 列比对 | CSV 各通道 score 列 | 绝对容差 `1e-9`；缺失点不得伪造 score 越限 |
| 3. 11 个独立通道状态机 | 用审计器自写的 `_AuditChannelSM` 按 C1–C9 优先级（时间戳非单调/非有限最高优先级、使能退出、缺失分级失效与 3s 保持预算、跳变中断、持续确认、滞回释放与重触发）逐行推进 | 11 通道 `state`/`alarm`/`dur_s`/`recov_s`/`hold_s`/`exceed`/`below_rel`/`retrigger`/`*_flags` | `dur_s` 仅在当行 `exceed=1` 时非零且等于 `t - onset_t`；错误累计归入 `channel_state`/`channel_duration`/`channel_flags` |
| 4. 方法族内融合与事件编号 | 用 `_fuse_family_stream` 独立计算窗口 `fusion_window_s = expected_dt_s` 内锁存态通道融合；只在融合 `alarm` 由 0→1 时递增 `event_id`，同一段持续报警保持同一 `event_id`，恢复尾继承最近事件归因 | CSV `m*_raw`、`m*_alarm`、`m*_event_id`、`m*_fusion_mode` 及掩码列 | 融合层无独立计时器；跨通道持续时间零共享 |
| 5. 故障归因与不确定归因 | 独立按 `ACTIVE`（`state==2`）通道组合计算归因标签：`tb` 参与或组合歧义 → `thermal_residual_ambiguous` / `hydraulic_compound_ambiguous`；单一 `clog` → `filter_clogging`；单一 `flow` → `flow_anomaly`；无锁存证据 → 继承当前事件归因或 `none` | CSV `m4_attr`、`attribution_exact_match`、`attribution_uncertain` 及 JSON 事件/运行归因字段 | 归因有歧义不阻塞通用报警；不允许把 `thermal_residual_ambiguous` 强改为精确类别 |
| 6. 独立报警事件切分 | 用 `_slice_and_metrics` 从逐点 `alarm`/`event_id` 序列切事件：绝不按 `fault_active` 边界强行切断连续报警；记录起止索引、`start_t/end_t`、`span_s`、`duration_s`（步长积分权重）、`onset_class`、`end_reason`、`retrigger_count`、最大融合模式与起止跨越故障边界标志 | `alarm_events_1hz.csv` 全部 152 行 22 列 与 JSON 内嵌 `events` 列表 | 任何篡改起止时间、时长、结束原因均被 `event_evidence` 捕获 |
| 7. 点级与事件级指标 | 步长权重 `w[0]=expected_dt_s`、`w[i]=t[i]-t[i-1]`（仅当 `0<d<=1.5*expected_dt_s` 否则 0），独立计算正常时长与误报时长、点级 FAR、误报事件频率 `/h`、Alarm Count / Release / open_at_end、零跨度事件、重触发、首次越限延迟、确认延迟、全点 MDR 与有效观测 MDR、预故障报警掩盖标记 | `results_per_seed.csv`（220 行）与 `results_summary.json` `perSeedRuns1Hz`（55 组 × 4 方法 = 220 项方法运行） | 预故障已有报警延续不计新事件检出（`pre_fault_alarm_masking`）；未检出延迟为 `null` |
| 8. 跨种子聚合与 CSV 一致性 | 独立对 5 个测试种子计算均值、总体标准差（除以 N）、最差值（FAR/误报频率/漏检率取 max，确认延迟 worst 取检出种子最大值）、总计字段、标签计数，并与聚合表和两张汇总 CSV 全列比对 | `scenariosAggregated`（44 项方法聚合）与 `results_summary.csv`（44 行） | 12 个偏差类别分别计数；非零即 `ok=False` |

## 3. 全量独立复算实测结果

- **总体判定**：`ok = True`，`mismatchCount = 0`，`phase = Content-R11-R1`，`independentOfSimulator = True`。
- **核对规模**：逐点行数 `33,000`；逐种子方法运行核对 `220` 项（55 组 × 4 方法）；跨种子聚合方法核对 `44` 项（11 场景 × 4 方法）；事件 CSV 核对 `152` 行。
- **审计器自检布尔项 `checksPerformed`**：

| 检查标志 | 值 |
| --- | --- |
| `configThresholdsAndSeedGuardPassed` | `True` |
| `channelScoresRecomputedFromRawSensors` | `True` |
| `channelStateMachinesIndependentlyRecomputed` | `True` |
| `fusionEventIdsAndMasksIndependentlyRecomputed` | `True` |
| `eventSlicingNeverSplitByFaultBoundary` | `True` |
| `s6S10UncertainAttributionIndependentlyVerified` | `True` |
| `independentS9FiveSeedSummaryComplete` | `True` |

`ok` 的判定逻辑已硬编码为 `mismatchCount == 0` **且** `all(checksPerformed.values())` 为真，杜绝“局部标志失败但总体报通过”的情况。

### 3.1 12 个偏差类别计数表（全部为 0）

| 偏差类别 (`categoryCounts` 键) | 核对内容 | 实测偏差数 |
| --- | --- | ---: |
| `config_integrity` | 阈值、3s 持续、1.06 裕度、训练/校准/测试种子隔离与 5 测试种子完整性 | **0** |
| `pointwise_structure` | 逐点行数、55 个 (scenario, seed) 分组唯一性、600 点/组结构完整性 | **0** |
| `channel_score` | 从原始传感器列重算的 11 通道 score / EWMA / 残差数值 | **0** |
| `channel_state` | 11 通道五态状态机状态值与通道报警状态 | **0** |
| `channel_duration` | 单通道 `dur_s`、`recov_s`、`hold_s` 持续/恢复/无效保持时间 | **0** |
| `channel_flags` | `*_flags` 7 位掩码（使能、有效、时间合法、越限、释放、报警、重触发） | **0** |
| `fusion_output` | 各方法族融合报警、`raw`、`event_id`、`fusion_mode` 与融合掩码 | **0** |
| `attribution` | 逐点 `m4_attr` 与归因一致性标志 | **0** |
| `point_metrics` | 逐种子 220 项方法运行的 FAR、延迟、MDR、归因准确率与不确定比例等点/事件指标 | **0** |
| `event_evidence` | `alarm_events_1hz.csv`（152 行）及 JSON 内嵌事件的切分、起止、跨度、积分时长与结束原因 | **0** |
| `aggregate_metrics` | `scenariosAggregated` 44 项跨 5 种子聚合指标与 S6/S10 不确定归因结论 | **0** |
| `summary_csv` | `results_per_seed.csv`（220 行）与 `results_summary.csv`（44 行）全字段一致性 | **0** |

### 3.2 S9 独立重算值与保存值一致性

| 指标 | 独立审计器从逐点重算 | 保存的聚合 JSON | 一致 |
| --- | --- | --- | --- |
| S9 M4 每小时误报事件频率逐种子 (/h) | `[12, 24, 0, 6, 0]` | `[12, 24, 0, 6, 0]` | 是 |
| S9 M4 每小时误报事件频率均值 / 标准差 / 最差 | `8.4` / `8.98` / `24.0` | `8.4` / `8.98` / `24.0` | 是 |
| S9 M4 点级 FAR 逐种子 (%) | `[1.33, 8.5, 0, 1.83, 0]` | `[1.33, 8.5, 0, 1.83, 0]` | 是 |
| S9 M4 点级 FAR 均值 / 标准差 / 最差 (%) | `2.33` / `3.17` / `8.5` | `2.33` / `3.17` / `8.5` | 是 |
| S9 M4 误报警积分时长逐种子 (s) | `[8, 51, 0, 11, 0]` | — | 已纳入 `false_alarm_duration_s_mean` 核对 |

### 3.3 S6 / S10 不确定归因与通用报警独立确认

- **S6 漂移+8%缺失**：独立重算 5 个测试种子 `detected` 全为 `True`（`5/5`），`attribution_label` 序列（5 个测试种子）为 `["thermal_residual_ambiguous", "thermal_residual_ambiguous", "thermal_residual_ambiguous", "thermal_residual_ambiguous", "thermal_residual_ambiguous"]`（其中 `thermal_residual_ambiguous` 出现 **5/5** 次），`attribution_accuracy_pct = 0.0%`、`uncertain_attribution_rate_pct = 100.0%`。独立审计器直接从 CSV 重算的 `all_run_recs` 中对这 10 个运行逐一断言 `detected==True and attribution_label=="thermal_residual_ambiguous" and attribution_uncertain==True`，全部成立（`s6S10UncertainAttributionIndependentlyVerified = True`）。
- **S10 真实轴瓦发热**：独立重算 5 个测试种子 `detected` 全为 `True`（`5/5`），`attribution_label` 序列（5 个测试种子）为 `["thermal_residual_ambiguous", "thermal_residual_ambiguous", "thermal_residual_ambiguous", "thermal_residual_ambiguous", "thermal_residual_ambiguous"]`（其中 `thermal_residual_ambiguous` 出现 **5/5** 次），`attribution_accuracy_pct = 0.0%`、`uncertain_attribution_rate_pct = 100.0%`。独立审计器直接从 CSV 重算的 `all_run_recs` 中对这 10 个运行逐一断言 `detected==True and attribution_label=="thermal_residual_ambiguous" and attribution_uncertain==True`，全部成立（`s6S10UncertainAttributionIndependentlyVerified = True`）。

## 4. 审计脚本自身治理修正记录（诚实披露）

在最终报告生成前的自检复核中，发现 `independent_metrics_audit.py` 末尾汇总辅助段存在一处**不影响逐点/逐种子核心比对、但影响两个汇总展示字段**的缺陷：
- `all_run_recs` 字典按 `(scenario, run_seed)`（`perSeedRuns1Hz` 中的 `seed` 字段）建键，而汇总段的 S6/S10 不确定归因检查与 `independentS9M4Summary` 曾误用 `test_seed`（如 `30001`）直接 `.get(...)` 查找，导致查找未命中；
- 其中 S6/S10 查找未命中分支仅把局部布尔量 `s6_s10_unc_ok` 置为 `False` 而未调用 `col.add(...)` 记入偏差，顶层 `"ok"` 又只判断了 `col.total == 0`，导致旧输出出现 `ok=True` 同时 `checksPerformed.s6S10UncertainAttributionIndependentlyVerified=False`、`independentS9M4Summary=null` 的矛盾表象。
- **修复措施**：改用 `run_keys_by_sc` 按场景索引真实 run 键并与 `EXPECTED_TEST_SEEDS` 顺序对齐；查找未命中显式调用 `col.add("aggregate_metrics", ...)` 记入偏差；顶层 `ok` 硬绑定为 `mismatchCount == 0 and all(checksPerformed.values())`；新增 `independentS9FiveSeedSummaryComplete` 布尔检查。
- **防回归**：在 `test_fi_control_unmodified_copy_passes_audit` 和 `test_s9_five_seed_statistics_and_csv_consistency` 中增加对 `checksPerformed` 全 True、`independentS9M4Summary` 非空且与逐种子/聚合指标一致的强断言，并重跑独立审计、35 项专项测试、原 10 项测试与完整复算验证全部通过。核心逐点重算逻辑在此修正前后未发生任何变化，33,000 行核心复算结果始终保持 0 偏差。

## 5. 故障注入拦截实测证据

以下数据来自 `r11-r1/evidence/fault-injection-results.json`：该证据通过代理包装 `audit_pointwise_evidence` 后真实运行对应的 unittest 测试方法采集，**测试自身的断言同步运行并全部通过**；每项注入均在操作系统临时目录中复制真实产物后篡改，绝不触碰仓库内正式证据。

- **未篡改对照**（`test_fi_control_unmodified_copy_passes_audit`）：`ok = True`，`mismatchCount = 0`（预期通过，未产生误报拦截）。

| 编号 | 测试方法 | 注入的篡改内容 | 审计 `ok` | 实测 `mismatchCount` | 非零偏差类别（计数） |
| ---: | --- | --- | --- | ---: | --- |
| 1 | `test_fi_01_fused_alarm_flip_caught` | 逐点 CSV 翻转 `m4_alarm` 状态位（制造虚假融合报警） | `False` | 6 | `fusion_output`(6) |
| 2 | `test_fi_02_event_id_manipulation_caught` | 篡改逐点 `m4_event_id=42`（伪造事件编号） | `False` | 1 | `fusion_output`(1) |
| 3 | `test_fi_03_channel_duration_fabrication_caught` | 篡改热残差通道持续时间 `m4_tb_dur=99.5`（伪造持续证据） | `False` | 10 | `channel_duration`(10) |
| 4 | `test_fi_04_channel_state_fabrication_caught` | 篡改 `m4_tb_state` 状态编号（伪造 ACTIVE 状态） | `False` | 5 | `channel_state`(5) |
| 5 | `test_fi_05_raw_sensor_tamper_without_score_update_caught` | 原始传感器 `bearing_temp` 整体偏移 +50 而不同步改 score 列 | `False` | 2279 | `channel_score`(395), `channel_state`(130), `channel_duration`(96), `channel_flags`(130), `fusion_output`(1307), `attribution`(36), `point_metrics`(60), `event_evidence`(5), `aggregate_metrics`(120) |
| 6 | `test_fi_06_event_csv_tamper_caught` | 篡改 `alarm_events_1hz.csv` 的 `start_t` 与 `end_reason` | `False` | 1 | `event_evidence`(1) |
| 7 | `test_fi_07_json_event_list_tamper_caught` | 篡改 `results_summary.json` 内嵌事件的 `duration_s` 增加 13s | `False` | 1 | `event_evidence`(1) |
| 8 | `test_fi_08_aggregate_s9_rate_tamper_caught` | 篡改 S9 M4 聚合 `false_alarm_events_per_hour_mean` 加 1.5（人为压低误报频率） | `False` | 2 | `aggregate_metrics`(1), `summary_csv`(1) |
| 9 | `test_fi_09_point_metric_delay_and_mdr_tamper_caught` | 篡改 S4 M4 `confirm_delay_s` 减 1 且 `point_mdr_pct` 加 2 | `False` | 4 | `point_metrics`(2), `summary_csv`(2) |
| 10 | `test_fi_10_threshold_relaxation_tamper_caught` | 篡改冻结配置 `persist_duration_s=1.0`（放宽持续判据） | `False` | 19 | `config_integrity`(2), `event_evidence`(1), `aggregate_metrics`(16) |
| 11 | `test_fi_11_summary_csv_tamper_caught` | 篡改 `results_summary.csv` 中 `fa_events_per_hr_mean` 加 5 | `False` | 1 | `summary_csv`(1) |
| 12 | `test_fi_12_uncertain_attribution_summary_tamper_caught` | 将 S10 摘要归因标签伪改为 `thermal_anomaly` 并置 `attribution_exact_match=True`（强造精确归因） | `False` | 20 | `point_metrics`(15), `summary_csv`(5) |
| 13 | `test_fi_13_pointwise_attribution_label_tamper_caught` | 逐点篡改 `m4_attr` 由 `filter_clogging` 改为 `flow_anomaly` | `False` | 8 | `attribution`(8) |
| 14 | `test_fi_14_seed_split_tamper_caught` | 向 `splits.testSeeds` 混入训练种子 `10001`（破坏种子隔离） | `False` | 18 | `config_integrity`(1), `event_evidence`(1), `aggregate_metrics`(16) |

结论：14 项故障注入**全部被独立审计捕获并返回 `ok=False`**，覆盖了逐点状态、通道持续时间、状态编号、原始传感器分数链、事件切分台账、JSON 事件时长、S9 误报频率、延迟/MDR、持续判据阈值、汇总 CSV、不确定归因强制伪造、逐点归因篡改和种子隔离污染；未篡改对照 `ok=True`。

## 6. 两阶段重跑验证与历史完整性校验（`verify_recompute.py`）

`verify_recompute.py` 首轮按三个阶段（Stage A/B/H）执行（首轮日志在 `r11-r1/evidence/verify-recompute-run.txt`）；第二轮红队修复新增 **Stage C**（第二轮 20 项回归与受保护文件 SHA 钉，详见第 7 节），现按 **Stage A、Stage B、Stage C、Stage H** 四部分执行（为保证既有检查代码顺序与 Stage H 末尾锚点语义不变，代码内执行顺序为 A → B → H → C），输出**只写** `r11-r1/evidence/case-recompute.json`；第二轮完整实跑日志保存在 `r11-r1/evidence/verify-recompute-round2.txt`：

1. **Stage A：确定性重算与契约自检**（调用 `sim.run_all(write_outputs=False)` 在内存中完整重跑全部实验，与磁盘已保存的 `results_summary.json` 做**深度完全相等**比对，并执行全部契约检查）：`ok = True`，共 **18 项**检查全部为 `True`：

   - `exact_json_recompute_match`: `True`
   - `schema_v3_r11_r1`: `True`
   - `exact_preserved_train_seeds`: `True`
   - `exact_preserved_calibration_seeds`: `True`
   - `exact_preserved_five_test_seeds`: `True`
   - `disjoint_train_calib_test_splits`: `True`
   - `persist_duration_3s_and_margin_1_06_unchanged`: `True`
   - `synthetic_label_explicit`: `True`
   - `viscosity_kinematic_dynamic_distinguished`: `True`
   - `scenarios_count_11_including_mismatch_and_overheat`: `True`
   - `every_scenario_evaluated_on_all_5_test_seeds`: `True`
   - `sampling_rates_3_from_same_latent`: `True`
   - `s1_s2_s3_m4_zero_false_alarm_events`: `True`
   - `s9_5seed_mean_std_worst_and_event_frequency_complete`: `True`
   - `s6_and_s10_honest_ambiguous_thermal_attribution`: `True`
   - `s8_honest_counterexample_none_delay`: `True`
   - `svg_figures_and_pointwise_gz_present`: `True`
   - `r11_r_frozen_evidence_path_not_overwritten`: `True`

2. **Stage B：独立逐点与指标审计**：调用 `independent_metrics_audit.audit_pointwise_evidence`（只读不写）对磁盘逐点证据重算核对，`ok = True`、偏差 0。
3. **Stage H：历史冻结证据与旧测试/注册表完整性**：`ok = True`，共 **6 项**检查全为 `True`：

   - `archive_manifest_present`: `True`
   - `all_16_archived_files_sha256_match_manifest`: `True`
   - `online_frozen_r11_r_reports_baselines_evidence_unchanged`: `True`
   - `search_eval_r11_frozen_json_unchanged`: `True`
   - `original_test_case_r11_py_0_byte_change`: `True`
   - `run_tests_registry_0_byte_change_117_suites`: `True`

- `archive_manifest.json` 共核验 `16` 个归档文件 SHA-256 与字节数，全部匹配（`archivedFilesVerified` 列表 16 项全 `true`）；线上 8 个冻结文件（`R11_CONTENT_REPORT.md`、`baseline.json` 与 6 个历史 `evidence/*.json`）SHA-256 与基线提交完全一致。
- 历史 `docs/content/robotics-r11/evidence/case-recompute.json` 保持 `phase = "Content-R11-R"` 未覆盖；`test_case_r11.py`（6,538 B，SHA-256 `37ddd7ea92090b72dfa4e48eddeee96f6a47a0d19d015eb15a3226238d657149`）与 `scripts/run_tests.py`（117 套注册表，SHA-256 `f9126c14e404b8d2b1b6fc66738afff8cb7b060f6cdd3883689d4f5ffbf2cd42`）均 0 字节改动。

---

## 7. 第二轮修复后的独立复算与 Stage C 扩展（Content-R11-R1 Round 2）

第二轮修复保持「独立复算器绝不 import 仿真或生产状态机源码」的硬边界，同时让独立实现覆盖本轮新增的三项规则（P1-1 事件号解耦、P1-2 单调时钟超时失效保护、P2-7 非均匀积分权重分离）。所有复算结果均可复现，落盘日志见 `evidence/verify-recompute-round2.txt`，JSON 证据见 `evidence/case-recompute.json` 与 `evidence/round2-fix-verification.json`。

### 7.1 独立复算器 `independent_metrics_audit.py` 的同步独立实现

| 修复项 | 独立审计器中的独立实现位置与函数 | 与生产实现的隔离方式 |
| --- | --- | --- |
| P1-1 `MethodFusion` 事件号不变量（`ts_ok_row=False` 下分配与清零解耦） | `_fuse_family_stream`（`independent_metrics_audit.py` 第 382 行起）：每行独立由通道审计状态机结果计算锁存掩码与报警位，随后在 `ts_ok_row` 分支外统一执行 `event_id` 归零与递增分配 | 纯 Python 独立编写，不调用 `alarm_state_machine.MethodFusion` 或 `slice_events` |
| P1-2 时间戳异常与本地单调时钟超时（`data_timeout_s`、`regime_exit` / `data_invalid_timeout`、`data_quality`、`diag_valid`） | `_AuditChannelSM.update`（第 221 行起，签名 `update(self, t_raw, enabled, data_valid, score, rx_now_s=None)`）：独立实现 C1 清锚点、`stale_s` 单调时钟超时判据与 `data_quality`/`diag_valid` 输出 | 仅使用 Python 标准库 `time` 等基础库；AST 静态检查禁止 import `simulate_lubrication_diagnosis`、`alarm_state_machine`、`test_alarm_persistence_r11_r1`、`state_machine_selfcheck`（由 `test_audit_channel_c1_timeout_parity_and_ast_independence` 实测通过） |
| P2-7 非均匀采样状态覆盖权重 `w_st` | `_step_weights`（第 479 行，对应观测权重 `w`）与 `_state_cover_weights`（第 496 行，独立推导状态覆盖权重 `w_st`）：在 `_slice_and_metrics`（第 547 行）中事件 `duration_s` 与 `false_alarm_duration_s` 用状态覆盖权重积分、正常时长分母用观测权重 | 独立按右开区间 `[t[i], t[i+1])` 数学定义重写，未复制生产 `slice_events` / `compute_engineering_metrics` 调用结构 |

### 7.2 重跑实测结果（第二轮完整复算）

`python docs/content/robotics-r11/case/verify_recompute.py` 完整执行退出码为 `0`，末尾打印 `CASE_R11_R1_VERIFY: PASS`，四个阶段结果如下：

1. **Stage A（确定性重算与契约自检）**：`ok=True`，全部 **18 项**契约检查全部为 `True`，`exact_json_recompute_match=True`（在内存中以固定种子重新运行 S1–S11 全部实验，与磁盘 `results_summary.json` 深度完全相等）。
2. **Stage B（独立逐点与指标审计）**：`rows=33000`、`per_seed=220`、`agg=44`、`events_csv=152`、`mismatches=0`。所有点级报警状态、单通道持续时间、状态编号、综合报警掩码与事件切分、报警事件起止时间、误报频率、漏检与延迟、故障归因与不确定归因均由独立审计器从原始传感器列重算得到且 **0 偏差**。重跑生成的落盘审计结果 `independent-metrics-audit.json` 与首轮 HEAD **0 字节差异**（证明 33,000 行均匀 1Hz 实验网格上的逐点状态、事件号、指标在第二轮修复后完全不变）。
3. **Stage C（第二轮红队回归套件，新增 `stageC_redteamRound2Regression`）**：`ok=True`，3 项检查全部通过：
   - `round2_suite_exact_20_tests_present_and_passing`：子进程执行 `test_r11_r1_redteam_round2.py`，实测 `Ran 20 tests`，`failures=0, errors=0`，跳过数为 0；
   - `original_r11_r1_35_test_file_sha_untouched`：原 35 项测试文件 SHA-256 等于首轮基线（断言 0 字节未改）；
   - `test68_governance_sha_untouched`：`tests/test68_maintenance_governance.py` 的 SHA-256 等于基线（确保 Stage C 挂载代码不篡改正式治理套件）。
4. **Stage H（历史冻结证据与旧测试/注册表完整性）**：`ok=True`，原有 **6 项**历史冻结检查全部为 `True`（16 个 `history_r11_r` 归档 SHA-256 与 `archive_manifest.json` 完全匹配、线上 8 个 R11-R 冻结文件 0 字节改动、`search-eval-r11.json` 0 字节改动、`test_case_r11.py` 0 字节改动、`scripts/run_tests.py` 117 套注册表 0 字节改动、历史 `docs/content/robotics-r11/evidence/case-recompute.json` 保持 `phase="Content-R11-R"`）。

`case-recompute.json` 与首轮 HEAD 相比**仅新增 `stageC_redteamRound2Regression` 对象字段**（12 行），原有 Stage A、Stage B、Stage H 数值 0 差异，`phase` 仍为 `"Content-R11-R1"`、`schemaVersion` 仍为 `3`。
