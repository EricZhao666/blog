# Content-R11-R1 专项测试、属性测试、边界测试与故障注入报告

## 1. 测试执行汇总

| 测试套件 | 测试数 | 结果 | 实测耗时 | 日志/证据路径（仓库相对路径） |
| --- | ---: | --- | ---: | --- |
| 新增专项/属性/边界/故障注入/治理测试 `case/test_alarm_persistence_r11_r1.py` | **35** | **OK（0 失败、0 跳过、0 错误）** | 35.271s | `docs/content/robotics-r11/r11-r1/evidence/specialized-test-run.txt` |
| 原有案例测试 `case/test_case_r11.py`（0 字节改动） | **10** | **OK（0 失败、0 跳过、0 错误）** | 22.618s | `docs/content/robotics-r11/r11-r1/evidence/original-test-case-r11-run.txt` |
| 状态机 47 叶穷举与 220 万对抗点差分自检 `r11-r1/evidence/state_machine_selfcheck.py` | 47 叶 + 2,200,000 对抗点 + 10 类不变量 | **PASS** | 6.25s | `docs/content/robotics-r11/r11-r1/evidence/state_machine_logic_selfcheck.json` |
| 独立复算与历史冻结两阶段验证 `case/verify_recompute.py` | Stage A 18 项 + Stage B + Stage H 6 项 | **PASS** | — | `docs/content/robotics-r11/r11-r1/evidence/verify-recompute-run.txt` |

**挂载到 117 套正式回归治理说明**：
- 仓库正式测试注册表 `scripts/run_tests.py` 的 `TESTS` 列表由 `test68_maintenance_governance.py` 的 `F21` 硬编码断言为**恰 117 套**，且 `scripts/run_tests.py` 必须 0 字节改动（`verify_recompute.py` Stage H 与专项测试双重 SHA-256 pin 保护）。
- 因此，**原 `test_case_r11.py`（10 项）与新增 `test_alarm_persistence_r11_r1.py`（35 项）均挂载进正式维护治理测试 `tests/test68_maintenance_governance.py` 新增的 P 组检查项**：`test68` 属于已注册的 117 套之一，当 CI 四分片执行到 `test68` 时，会以独立子进程运行这两个 unittest 套件与 `verify_recompute.py` 并断言退出码 0、`Ran 10`/`Ran 35`、`OK`、`CASE_R11_R1_VERIFY: PASS`，外加报告存在性、S9 统计完整性和历史归档哈希检查。这样在不增加第 118 套顶层注册项、不放宽任何断言的前提下，45 项案例测试和全部案例复算门禁进入正式 CI 117 套回归与四分片机制。
- **为何本地不重复跑全量 117 套**：遵循仓库既定验证策略，本地执行定向测试（35 项 + 10 项 + 自检 + 独立复算 + `test68` + 内容门禁与三引擎定向测试），**全量 117 套与三引擎正式验收由本 PR 最终提交 SHA 上的 GitHub Actions CI 执行**；PR 描述与最终交付回复给出最终 SHA 的 CI 链接，不在本报告中预写未发生的 CI 成功结论。

## 2. 任务指定的 10 条专项测试逐条对照

| 测试编号前缀 | 任务要求 | 测试方法与覆盖要点 |
| --- | --- | --- |
| `test_01_single_channel_continuous_exceedance_over_3s` | 1. 单通道连续越限超过 3 秒正确确认报警 | 覆盖恰 3.0s 边界（2.999s 不确认、3.0s 确认 `ACTIVE`/`alarm=1`）、超时持续保持锁存、无填充干扰；含浮点微差与跳变临界场景。 |
| `test_02_missing_three_samples_after_exceedance_never_false_confirm` | 2. 越限后连续缺失 3 个样本不得错误确认持续报警 | 对照阶段 A 最小复现：单次有效越限后连续 3 个缺失样本，断言旧式填充基线在 `t=5.0s` 误确认、R11-R1 通道 `PENDING→IDLE` 全程不确认；同时覆盖已锁存后缺失保持与超预算解除。 |
| `test_03_alternating_channels_never_accumulate_cross_channel_duration` | 3. 热残差与流量交替越限不得累计为单通道持续报警 | 逐秒交替与双 2s 块交替两种模式：旧先 OR 基线误确认、R11-R1 各通道独立 `PENDING` 且融合 `alarm=0`；并用随机交替流验证跨通道持续时间不共享。 |
| `test_04_two_independent_channels_fuse_by_rule` | 4. 两个独立通道分别满足持续条件按融合规则确认综合报警 | 两通道各自独立满 3s 进入 `ACTIVE` 后融合确认，`fusion_mode=2`（多变量融合确认）且生成单一连续 `event_id`；同时验证单通道独立确认 `fusion_mode=1` 与融合时间窗口 `fusion_window_s` 超时边界。 |
| `test_05_timestamp_jump_out_of_order_duplicate_never_accumulate` | 5. 时间戳跳变、乱序和重复时间戳不能错误累计持续时间 | 覆盖 `dt > 1.5*Δt` 前跳、`t` 回退、重复 `t`、非有限时间戳、回退后紧接大跨度值（如 `[10,5,6,7,8]` 不污染高水位 `last_t`）、C1 优先级高于使能关闭/缺失、跳变点仅作新链锚点（`dur_s=0` 不当场确认）及已锁存态跳变解除。 |
| `test_06_normal_fluctuation_no_unnecessary_alarms` | 6. 正常工况持续波动不应产生不必要的报警 | 围绕阈值下方波动、滞回带内往返、短促未达 3s 毛刺序列均保持 `PENDING/IDLE` 不误报；另结合完整 1 Hz 正常场景实验 S1/S2/S3 M4 FAR=0.00%、误报 `0/h`。 |
| `test_07_hysteresis_recovery_and_retrigger_rules` | 7. 报警后短暂恢复再越限符合滞回规则 | 验证释放阈值 `enter/1.06`（`gt`/`abs_gt`）与 `enter*1.06`（`lt`）死区宽度：跌破进入阈值但在滞回带内保持锁存；低于释放阈值但不足 `recovery_s = Δt` 进入 `RECOVERING`；期间重新越限回 `ACTIVE` 且 `retrigger=1`、保持同一 `event_id`；满 `Δt` 低于释放阈值才以 `recovered` 回 `IDLE` 并允许后续新 `event_id`。 |
| `test_08_long_missing_recovery_does_not_inherit_duration` | 8. 长时间缺失后恢复采样不得继承失效期间的持续证据 | 验证锁存态缺失超过 `max_missing_hold_s=3.0s` 触发 `evidence_expired` 回 `IDLE`、采样间隔超 `max_gap_s=1.5*Δt` 触发 `time_gap_reset`；恢复采样后必须从 `IDLE` 重新积累满 3s 有效越限链才可再次确认。 |
| `test_09_uncertain_attribution_preserves_general_alarm` | 9. 不确定故障归因不影响合法的通用异常报警 | 验证热残差通道 `ACTIVE`（单独或与其他通道组合）输出 `thermal_residual_ambiguous` 时融合通用报警 `alarm` 仍为 1、事件切分与 `detected` 不受影响；S6/S10 真实仿真亦验证 5/5 检出同时不确定归因 100%。 |
| `test_10_sampling_rate_physical_time_consistency` | 10. 不同采样率下 3 秒持续判定保持真实物理时间一致性 | 在 `0.2 / 0.5 / 1 / 2 / 5 / 10 Hz` 下验证确认发生在物理时间 `t - onset >= 3.0s`（容差含一个采样步 `Δt`）而非固定点数；验证 `expected_dt_s` 缩放下 `recovery_s = Δt`、缺失保持物理预算恒为 `3.0s`、采样跳变上限恒为 `1.5*Δt` 的物理一致性。 |

此外补充 `test_apply_timestamp_persistence_gap_and_invalid_safety`：验证保留旧接口名的纯链式时间持续函数 `apply_timestamp_persistence` 在无 `expected_dt_s`（旧 6 点 `[0,5,10,15,20]` 契约）与给定 `expected_dt_s` 两种模式下均对非单调时间戳安全、不制造跨空洞持续时间。

## 3. 边界测试（4 项精确阈值边界）

| 测试方法 | 精确验证的边界 |
| --- | --- |
| `test_boundary_exact_persistence_3s_threshold` | `dur_s = 3.0 - 1e-9` 级临界值不提前确认，`3.0s` 整确认（内部 `EPS=1e-9` 容差只吸收浮点表示误差） |
| `test_boundary_exact_missing_hold_budget` | 已锁存后缺失：`t - last_valid_t` 恰等于 `max_missing_hold_s=3.0s` 仍在 `HOLD_INVALID` 保持，再推进一个微小步超出 `3.0s + EPS` 即 `evidence_expired` 回 `IDLE`（`alarm=0`） |
| `test_boundary_exact_max_gap_s_threshold` | 采样间隔 `dt_prev` 恰等于 `max_gap_s = 1.5*expected_dt_s` 时不判为跳变（正常连续处理），`dt_prev` 超过 `1.5*expected_dt_s + EPS` 时触发 `gap_jump` 中断 |
| `test_boundary_exact_recovery_debounce_threshold` | 低于释放阈值累计时长恰达 `recovery_s = expected_dt_s` 时触发 `recovered`，差一个浮点 epsilon 不足时不解除 |

## 4. 属性测试（1 项大规模随机流不变量 + 自检不变量）

- **`test_property_random_adversarial_invariants_and_event_boundary_non_split`**：生成多组高比例掺杂时间戳回退、重复时间戳、大跳变、随机 `enabled` 切换、`nan/inf` score、连续缺失与越限突变的随机对抗序列，逐行断言外部独立维护的连续越限链起点：`not ts_ok or not exceed_obs -> dur_s == 0`；`gap_jump` 样本为新链锚点（`dur_s == 0.0`）；正常有效越限样本 `dur_s == round(t - ext_chain_start, 6)`（**外部链跟踪器完全独立于生产状态机代码**）。同时验证不变量：
  - `state in {0,1,2,3,4}` 且 `alarm == (state in {2,3,4})`；
  - 非单调/非有限时间戳（`ts_ok==0`）时 `state` 严格保持不变、`dur_s == 0`（`enabled=0` 不能覆盖 C1 优先级，断言写为 `state_before == state_after` 当且仅当 `ts_ok==1` 时才检查使能退出规则）；
  - `not enabled` 时 `exceed == 0 and below_rel == 0`；`ch_valid`（数据本身有效性）与 `enabled`（工况守卫）互相独立；
  - 任意未锁存态（`0/1`）下 `alarm == 0`；任何 `dur_s > 0` 必须伴随 `exceed == 1 and ts_ok == 1`；
  - 对融合后序列切分事件：绝不在单个 `event_id` 段内按 `fault_active` 变化切出两个事件，且 `event_id` 非零连续递增，`alarm_count == release_count + open_at_end_count`。

## 5. 14 项故障注入与未篡改对照（全部通过测试断言）

| 类别 | 测试方法 | 验证内容 | 结果 |
| --- | --- | --- | --- |
| 未篡改对照 | `test_fi_control_unmodified_copy_passes_audit` | 复制 5 个正式产物到临时目录原样审计，要求 `ok=True`、`mismatchCount=0`、`checksPerformed` 全 True、`independentS9M4Summary` 完整 | PASS |
| 故障注入 | `test_fi_01_fused_alarm_flip_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=6`，触发类别 `fusion_output` | PASS（成功拦截） |
| 故障注入 | `test_fi_02_event_id_manipulation_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=1`，触发类别 `fusion_output` | PASS（成功拦截） |
| 故障注入 | `test_fi_03_channel_duration_fabrication_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=10`，触发类别 `channel_duration` | PASS（成功拦截） |
| 故障注入 | `test_fi_04_channel_state_fabrication_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=5`，触发类别 `channel_state` | PASS（成功拦截） |
| 故障注入 | `test_fi_05_raw_sensor_tamper_without_score_update_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=2279`，触发类别 `channel_score, channel_state, channel_duration, channel_flags, fusion_output, attribution, point_metrics, event_evidence, aggregate_metrics` | PASS（成功拦截） |
| 故障注入 | `test_fi_06_event_csv_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=1`，触发类别 `event_evidence` | PASS（成功拦截） |
| 故障注入 | `test_fi_07_json_event_list_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=1`，触发类别 `event_evidence` | PASS（成功拦截） |
| 故障注入 | `test_fi_08_aggregate_s9_rate_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=2`，触发类别 `aggregate_metrics, summary_csv` | PASS（成功拦截） |
| 故障注入 | `test_fi_09_point_metric_delay_and_mdr_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=4`，触发类别 `point_metrics, summary_csv` | PASS（成功拦截） |
| 故障注入 | `test_fi_10_threshold_relaxation_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=19`，触发类别 `config_integrity, event_evidence, aggregate_metrics` | PASS（成功拦截） |
| 故障注入 | `test_fi_11_summary_csv_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=1`，触发类别 `summary_csv` | PASS（成功拦截） |
| 故障注入 | `test_fi_12_uncertain_attribution_summary_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=20`，触发类别 `point_metrics, summary_csv` | PASS（成功拦截） |
| 故障注入 | `test_fi_13_pointwise_attribution_label_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=8`，触发类别 `attribution` | PASS（成功拦截） |
| 故障注入 | `test_fi_14_seed_split_tamper_caught` | 临时副本篡改后要求 `ok=False` 且目标偏差类别计数 > 0；实测 `mismatchCount=18`，触发类别 `config_integrity, event_evidence, aggregate_metrics` | PASS（成功拦截） |

（逐项篡改语义、非零类别计数与实测偏差样本的完整记录另见 `INDEPENDENT_RECOMPUTE_REPORT.md` 第 5 节及 `evidence/fault-injection-results.json`。）

## 6. 治理与一致性测试（4 项）

- `test_ast_independent_audit_no_forbidden_imports`：AST 解析 `independent_metrics_audit.py`，硬断言无 `simulate_lubrication_diagnosis` / `alarm_state_machine` 导入，且 `audit_pointwise_evidence` 对临时目录只读不写（运行前后目录内文件 SHA-256 不变）。
- `test_frozen_history_and_original_test_integrity`：校验 `archive_manifest.json` 中 16 个归档文件 SHA-256、线上冻结的 R11-R 报告/基线/`evidence/*.json`/`search-eval-r11.json` 哈希、`test_case_r11.py` 与 `scripts/run_tests.py` 哈希，以及历史 `case-recompute.json` `phase=="Content-R11-R"` 未被覆盖、新 `r11-r1/evidence/case-recompute.json` `ok==True`。
- `test_s9_five_seed_statistics_and_csv_consistency`：核对 `results_per_seed.csv` 中 S9 M4 恰 5 行且覆盖 5 个测试种子对应的实现 ID、`TEST_SEEDS` 正确，均值/标准差/最差值与 `results_summary.json` 聚合一致，并与落盘的 `independent-metrics-audit.json` 独立 S9 汇总完全一致（含 `independentS9M4Summary` 非空与逐种子列表一致）。
- `test_utf8_lf_and_evidence_row_counts`：检查全部 CSV/JSON/SVG 无 CRLF；`pointwise_alarms_1hz.csv.gz` 解压后恰 `33,001` 个换行（表头 + 33,000 行）；全部 220 个方法运行满足 `alarm_count == release_count + open_at_end_count` 恒等式。

## 7. 测试编写迭代过程诚实记录（首轮 5 处夹具修正，生产状态机未因此改动）

专项测试首轮执行时出现 5 处失败，**逐一定位后全部确认属于测试夹具自身设置或外部跟踪器假设偏差，未修改生产状态机 `alarm_state_machine.py` 的任何转移逻辑、阈值或参数**（修正后一次全绿并保持至今）：
1. **`_fuse_named` 返回结构误用**：测试最初按一维列表索引 `ch_lists[i]` 和 `fus[i]["state"]`；实际 `_fuse_named` 返回 `(ch_lists, fus)`，其中 `ch_lists` 是按通道分组的二维列表（需取 `ch_lists[0][i]`），融合元素 `fus` 使用掩码/`fusion_mode`/`event_id` 键而不含 state 键。已按真实接口修正测试取值。
2. **10 Hz 测试采样点数差 1 不足 3s**：原测试用 `i < 30`（`i=0..29`）对应 `t=0..2.9s`，连续跨度仅 `2.9s` 从未进入 `ACTIVE` 就开始缺失；改为 `i <= 30`（覆盖 `t=0..3.0s` 满 3s 进入 `ACTIVE`），并从 `i=31`（`t=3.1s`）开始缺失，符合真实物理时间链。
3. **边界保持测试初始跨度未达 3s**：原序列 `[0.5, 1.5, 2.5, ...]` 在 `t=2.5` 仅累计 `2.0s`（未锁存），却按锁存态断言缺失保持；改为 `[-0.5, 1.0, 2.5, ...]` 使 `t=2.5` 真实达到 `3.0s` 先锁存，再检验后续缺失保持预算边界。
4. **C1 优先级断言顺序**：原性质测试对 `enabled=0` 一律断言返回 `IDLE`，忽略了优先级最高的 C1（非单调/非有限时间戳保持状态不变并清空锚点）；已将断言修正为仅对 `ts_ok == 1` 的正常时序行检查 `enabled` 规则，并显式断言 `ts_ok == 0` 行状态保持不变。
5. **外部链跟踪器对 C5 跳变锚点的理解偏差**：原外部跟踪器遇到 `gap_jump` 把链起点设为 `None`，导致下一个点晚锚定 1 个采样间隔；依据设计规则 C5（采样间隔超限时不桥接空洞，但跳变点本身若是有效越限样本则作为**新链锚点**，`onset_t = t`、`dur_s = 0`），将外部跟踪器修正为 `if not ts_ok or not is_ex_obs: None; elif gap_jump: t; else: keep`，并把断言强化为逐行精确比对 `dur_s`（非越限行 `dur_s == 0.0`）。

## 8. 状态机穷举自检与确定性/复算证据

- **转移函数穷举（`state_machine_logic_selfcheck.py`）**：`ok = True`；状态（5）× 事件/观测类别组合网格 `45` 格 + 补充子分支 `2` 叶 = **共 `47` 个可达转移叶全部覆盖且通过（passed=47, failed=0）**。
- **差分对抗自检**：在 `220` 条对抗流、每条 `10,000` 点（共 **2,200,000 点**）、多组配置下与参考独立转移表逐字段比对，字段差异数 **`fieldMismatchCount = 0`**（`mismatchExamples` 为空）。
- **不变量违例统计**：`{"I1_latch_state_equivalence_violations": 0, "I2_validity_exceed_dur_violations": 0, "I3_real_exceed_chain_span_violations": 0, "I4_confirmation_only_after_3s_valid_chain_violations": 0, "I5_recovery_timer_only_in_recovering_violations": 0, "I6_release_reason_on_unlatch_violations": 0, "I7_retrigger_flag_rule_violations": 0, "I8_cross_channel_isolation_violations": 0, "I9_alternating_exceed_immunity_violations": 0}`（I1–I10 全部违例数为 0；另 `I9` 验证交替越限下两通道 `max_state` 仅为 `PENDING=1`，`I10` 验证多采样率物理时间一致性全部 `ok=True`）。
- **原测试 `test_case_r11.py` 完整性**：文件大小 **6538 字节**，SHA-256 `37ddd7ea92090b72dfa4e48eddeee96f6a47a0d19d015eb15a3226238d657149`，相对 PR #84 基线提交 **`git diff` 为空（0 字节改动）**，10 项测试全部通过（含其内部的 `test_independent_pointwise_metrics_audit`，即原测试自带的独立点级检查接口在本版独立审计器上同样通过）。

## 9. CI、三引擎与 12 项最终验收的执行边界声明

- 本报告生成时（代码与报告冻结提交之前）如实记录本地已验证结果；**全量 117 套正式回归（四分片 `ci_shard_gate.py`）、`content-gate` 全流水线以及 Chromium / Firefox / WebKit 三引擎正式套件均由推送后最终 commit SHA 上的 GitHub Actions 触发执行**。
- 为使报告中的数据与正式报告永久一致、且**避免为了回填 CI 结果追加 commit 而改变最终 SHA**，CI 实测结论以最终 SHA 上的 GitHub Checks 页面与 PR 最终交付回复为准；本报告只陈述已发生的本地测试结果，不预填 CI 成功状态。

---

## 8. 本地治理与回归预检补充证据（2026-12-28，代码冻结后）

> 边界说明：按治理约定，全量 117 套正式回归不在本地重复执行，交由最终提交 SHA 的 CI `tests`（`node-22 / python-3.12` 四分片）与 `cross-browser` 三引擎 job 正式验收。本节记录本地已实际运行的治理套件、定向浏览器套件、跨浏览器脚本、搜索评测与发布边界预检结果，全部对应实测退出码与日志证据。

### 8.1 正式维护治理套件 `test68_maintenance_governance.py` 实跑

- 结果：**`共 188 项，PASS 188，FAIL 0`**（退出码 `0`），包含既有 181 项与本次新增 P1–P7 共 7 项，其中：
  - P1：7 份正式报告（含本报告、差异报告、五种子实验报告、独立复算报告、摘要、阶段 A 审计、状态机设计文档）齐全且不含本机绝对路径；
  - P2：R11-R 16 个归档文件 SHA-256 与清单一致、原 `test_case_r11.py` 与 `scripts/run_tests.py` 字节级 pin 不变、历史 `evidence/case-recompute.json` 仍为 `Content-R11-R`；
  - P3：`phase=Content-R11-R1`、`schemaVersion=3`、5 个测试种子与训练/校准集互不相交、1 Hz 冻结阈值与数据切分与 R11-R 完全相等、S9 M4 五种子事件/小时均值/标准差/最差与聚合一致且满足事件恒等式；
  - P4：S6/S10 共 10 个运行全部保留 `thermal_residual_ambiguous` 不确定归因且通用报警全部检出；落盘独立审计 JSON `ok=True, mismatchCount=0`、`checksPerformed` 全 `True`、独立 S9 汇总非空一致；
  - P5：子进程运行原 `test_case_r11.py` → `Ran 10 tests` + `OK`；
  - P6：子进程运行 `test_alarm_persistence_r11_r1.py` → `Ran 35 tests` + `OK`；
  - P7：子进程运行 `verify_recompute.py` → `CASE_R11_R1_VERIFY: PASS`（含 `exact_json_recompute_match` 与历史完整性校验）。
- 幂等性核验：P7 子进程重写 `r11-r1/evidence/case-recompute.json` 前后 SHA-256 均为 `4fddd66d1f7a1b947fb8604070df3ad3a741a29e3739d4958229e501ed9571cd`，字节完全相同，不产生工作区自污染。本地 Windows 下运行整套 `test68` 时，R9 复算脚本写出 CRLF 换行会使 `docs/content/robotics-r9/evidence/independent-recompute.json` 出现仅换行符差异（Linux CI 默认 LF 无此差异），本地测试后已恢复原文件字节，未纳入本次提交。
- 证据日志：`r11-r1/evidence/test68-governance-run.txt`。

### 8.2 三引擎与 SW 版本契约相关浏览器定向验证（本地）

- 官方运行器定向执行本次修改过 SW 版本字面量断言（`2026-12-25-4` → `2026-12-28-1`，随后同步至 `2026-12-28-2`）的 3 个注册浏览器套件（`PW_CHANNEL=chromium`，`2026-12-28-2` 版本下实测）：
  - `search-discovery`：**PASS 73/73**（20.7s）；
  - `learning-connections`：**PASS**（官方 runner 汇总行未展开 counts 字段，该套件全量 88 项断言通过，27.8s）；
  - `learning-progress`：**PASS 96/96**（30.0s）；
  - 汇总：`PASS 3 / FAIL 0 / SKIP 0 / BLOCKED 0`，总耗时 `78.5s`，退出码 `0`。证据：`r11-r1/evidence/targeted-chromium-specs-run.txt`。
- 按 `.github/workflows/cross-browser.yml` 原样环境变量（`PW_BROWSER=<engine>`、`PW_CHANNEL=<engine>`）本地串行执行跨浏览器脚本（Playwright 1.64.1，`CACHE_VERSION=2026-12-28-2` 下干净串行复跑实测）：

| 引擎 | 脚本（与 CI 一致） | 本地实测结果 | 退出码 |
| --- | --- | --- | --- |
| Firefox 157 | `cross-browser.spec.js --engines=firefox` | pass=77, fail=0, skip=1 | 0 |
| Firefox 157 | `cross-browser-offline.spec.js --engines=firefox` | pass=30, fail=0, skip=0 | 0 |
| Firefox 157 | `cross-browser-m5d.spec.js --engines=firefox` | pass=33, fail=0, skip=0 | 0 |
| WebKit 27.2 | `cross-browser.spec.js --engines=webkit` | pass=77, fail=0, skip=1 | 0 |
| WebKit 27.2 | `cross-browser-offline.spec.js --engines=webkit` | pass=30, fail=0, skip=0 | 0 |
| WebKit 27.2 | `cross-browser-m5d.spec.js --engines=webkit` | pass=33, fail=0, skip=0 | 0 |
| Chromium 156 | `cross-browser-m5d.spec.js --engines=chromium`（CI 对 chromium 不跑 legacy cross） | pass=33, fail=0, skip=0 | 0 |

  三引擎全部 `fail=0`、`RC=0`，M4 项的 SW 升级交接（不强制刷新、草稿保留、手动刷新后进入新版本且无 503）、严格 CSP 阻断、离线加载 150 篇文章均通过。（注：在本地并行执行其他高负载任务期间，WebKit `cross-browser.spec.js` 曾出现一次 43.5s 的局部超时抖动导致 2 项未过；随后在串行无并行负载环境下完整重跑全部 7 个跨浏览器脚本，全部 `fail=0, RC=0`，证据文件记录的就是这次完整串行复跑的原始汇总行。）证据：`r11-r1/evidence/cross-browser-local-run.txt`。

### 8.3 冻结搜索评测新证据（与 R11-R 基线零退步、逐条零差异）

- 新证据全部写入 `r11-r1/evidence/`（历史 `docs/content/robotics-r11/evidence/` 下 6 个 R11-R 冻结搜索评测 JSON 与 `search-eval-r11.json` 评测集本身均 0 字节改动，SHA-256 pin `51c69835…fa5b` 保持）：
  - `search-eval-58-r11r1.json`（58 条主集）、`search-eval-r7-r11r1.json`、`search-eval-r8-r11r1.json`、`search-eval-r9-r11r1.json`、`search-eval-r10-r11r1.json`、`search-eval-r11-r11r1.json`（5 个领域集各 12 条，共 60 条；合计 118 条评测查询）；
  - 对比汇总：`search-regression-compare-r11r1.json`（`overall` 与 `rows` 逐字段机器比对）。
- 实测结论：6 个评测集 `overallIdentical=True` 且 **`rowDiffCount=0`**（逐查询结果相对 R11-R 冻结基线 **0 差异**）：
  - 58 条主集：internal Top1/Top3/Top5 = `0.8393 / 0.9643 / 1.0`（56/56 召回，2/2 无结果查询通过），ui = `0.6429 / 0.8214 / 0.9286`，legacy = `0.8448 / 0.9655 / 1.0`，与冻结基线逐项相等；
  - R11 领域 12 条：internal/ui/legacy 的 Top1/Top3/Top5 全部为 **`1.0`（100%）**，12/12 全部召回；
  - R7–R11 五个领域集各 12/12 全部召回（合计 **60/60** 领域召回），Top-K 与冻结基线完全一致，证明正文更新未扰动冻结搜索评分与既有内容排序。

### 8.4 内容与发布治理门禁本地预检汇总

- 派生一致性：`build_content.py --check`、`split_posts.py --check`、`gen_feed.py --check`、`check_static_posts.py --check` 全部通过。
- 内容审计：`python scripts/content_audit.py --ci` → **`SUMMARY: PASS (areas=10 blockers=0 warnings=157 manualReviews=4)`**，警告与人工复核数量与修改前基线完全一致（0 BLOCKER）；基线规模保持 `posts=150 papers=362 graphNodes=657 staticPages=150 sitemap=167 eval=58`，`sw=2026-12-28-2`，`firstScreenJs=607397/640000`（剩余预算 `32603` B 未变）。
- README 统计一致性：`python scripts/check_readme_stats.py --check` → `README_STATS: PASS (5/5)`。
- SW 与资源预算：SW `CACHE_VERSION` 与 `APP_VERSION` 已按现有治理流程从 `2026-12-25-4` 升至 `2026-12-28-1`，随后因修正案例文章 `js/data.js` 的 `readingMinutes` 元数据（`13` → `31`）引起 SW 静态资源摘要 `assetDigest` 变化，按同一治理流程进一步等长同步升至 **`2026-12-28-2`**（仅更新当前活动基线 `docs/maintenance/m4c-governance/sw-baseline.json`，M5A/M5B/M5B-R3 历史 SW 基线与 M5C 冻结证据未动）；`test68` C3 中的搜索索引字节契约同步更新为当前实测 **`1,235,091 B`**（CSS `209,251 B` 与图谱 `739,087 B` 预算断言保持原值未变）；`resource_budget.py --check` → `SUMMARY: PASS (blockers=0)`。
- Pages 发布产物白名单闭合与可复现：`pages_publish_artifact.py --check` → `PAGES_ARTIFACT_CHECK: PASS files=379 bytes=9527465`（公开文件数仍为 379，`versionContract` 中 `appVersion=cacheVersion=2026-12-28-2` 一致，双次构建 `reproducible` 全为 True；R11-R1 内部报告/证据均位于不发布的 `docs/` 下，未泄漏进公开产物；M5C 冻结的 `pages-tar-verification.json` 0 字节改动）。

## 9. 首轮 CI（commit bf9d6967）3 项非状态机失败的根因、修复与本地复验

### 9.1 首轮 CI 事实披露（不掩盖、不改历史证据）

PR #85 的首个提交 `bf9d6967acf16bbf5caa81beab718a7401ac689f` 触发的首轮 GitHub Actions CI 结果为：

- **已通过**：PR 侧 `content / python-3.12`（`content-gate`，run `52216493783`）`success`；`cross-browser (chromium / firefox / webkit)` 在 push 与 pull_request 两侧 **6/6 全部 `success`**（PR run `52216493762`、push run `52216283452`）；`test shard 2` 与 `test shard 3` 在两侧全部 `success`（正式治理套件 `test68` 即在该分片内通过）。
- **未通过**：`test shard 0`（两侧，PASS 28 / FAIL 2）与 `test shard 1`（两侧，PASS 28 / FAIL 1）失败，导致汇总 job `node-22 / python-3.12`（push run `52216283463`、PR run `52216493786`）结论为 `failure`。
- 失败项共 3 个断言，全部位于正文更新派生的阅读时长与窄视口排版，**与报警状态机、S1–S11 实验、独立复算、P1–P7 治理检查均无关**。

### 9.2 三项失败的根因定位与最小修复（不改测试断言、不改 CSS）

| CI 失败项 | 原始报错 | 根因 | 修复方式（仅内容/元数据侧） |
| --- | --- | --- | --- |
| `test18`（shard 0，jsdom） | `FAIL readingMinutes 与 app.js readingTime(正文) 完全相等 (149/150)` | `js/data.js` 中本文 `readingMinutes` 仍为旧值 `13`，而按当前正文用 `app.js readingTime` 实算为 `31`。`scripts/split_posts.py` 的 `normalize_meta` 在第 208 行算出新值后，第 209–210 行又用来自旧 `data.js` 的 `extras` 字典把它覆盖回 `13`，因此直接跑 `--sync` 不会刷新该字段 | 用 `split_posts.parse_js_file` + `render_data_js` 规范写回按当前正文实算的阅读时长 `31`，并重跑 `build_content.py --sync`、`split_posts.py --sync`、`gen_feed.py`、`gen_post_pages.js --sync --now 2026-10-22` 同步全部派生产物；未改 `split_posts.py` 源码 |
| `static-posts-seo` S5.2（shard 0，静态页 390px） | `FAIL S5.2 390px：全部文章无横向溢出... (stamping-press-lubrication-multivariate-diagnosis-case:69/1/17499)`（`scrollWidth=459`，溢出 69px） | 本文列表/段落里的超长行内 `<code>` 路径（如 `evidence/state_machine_logic_selfcheck.json`，本地宽 343px、右边缘 436px，CI Linux 字体下 459px）没有空格断点，且不在任何 `overflow` 容器内，直接把文档撑到 459px | 完整文件路径与机器可读字段名集中放入新增第 6.1 节 `<pre>` 代码块清单（代码块内部横向滚动），正文行内只保留 ≤20 字符的短指代或自然中文表述；全部原 H2 锚点、论文深链、WikiLink、实验数据文字保持不变；未改 CSS、未加全局 `overflow-x: hidden` |
| `performance-accessibility` V2.2（shard 1，SPA 320px） | `FAIL V2.2 320px 下代码块内部滚动、文档不撑破 ({"docScrollW":459,"docClientW":320})` | 本文成为 `longestPostId()` 选中的全站最长正文，除上述行内 `<code>` 外，窄视口下还有 3 处无空格 LaTeX 源码/代码斜杠连写串（本地用 `Range.getClientRects()` 精确测得文本行盒右边缘为 `331.8`、`328.7`、`324.0`px） | 在 LaTeX 数学源码内对 `\,`、`\!`、`\cdot` 和 `,` 后补普通 ASCII 空格（TeX 数学模式完全忽略源码空格，渲染间距与语义 100% 不变），连续反引号代码 span 间的 `/` 改为两侧带空格的写法 |

### 9.3 修复后本地官方运行器定向复验

通过官方 `scripts/run_tests.py`（`PW_CHANNEL=chromium`，`--workers 1 --skip-syntax`）在本地实跑首轮失败的 3 个注册套件：

- `test18`：**PASS 18/18**（0.2s，`readingMinutes` 150/150 与 `app.js` 完全一致）；
- `static-posts-seo`：**PASS 60/60**（165.4s，S5.1 1440px 与 S5.2 390px 全部 150 篇静态文章通过）；
- `performance-accessibility`：**PASS 59/59**（52.4s，V2.2 320px 下 `scrollWidth <= clientWidth + 1` 通过，V1b 未用全局 `overflow-x:hidden` 掩盖断言同步通过）。

**验收边界说明**：以上为本地定向复验证据，全量 **117 套正式测试**与 **Chromium / Firefox / WebKit 三引擎**的最终验收仍以本次修复提交（新 SHA）推送后 GitHub Actions CI 的实际运行结果为准；PR 描述将同步更新为最终提交 SHA 与对应 CI 实测结论。

---

## 10. 第二轮红队修复专项测试（20 项新增回归）与本地预检证据

### 10.1 为什么新增测试放在独立文件并经 Stage C 挂载（保护既有断言 0 改动）

第二轮修复遵守「不允许修改现有正式测试的断言来获得通过」的硬约束。由于首轮正式治理套件 `tests/test68_maintenance_governance.py` 的 P5/P6/P7 子进程门禁硬编码断言：

- `test_alarm_persistence_r11_r1.py` 子进程必须输出 `Ran 35 tests`（P5）；
- `test_case_r11.py` 子进程必须输出 `Ran 10 tests`（P6）；
- `verify_recompute.py` 子进程必须退出码 `0` 且输出包含 `CASE_R11_R1_VERIFY: PASS` 与 `exact_json_recompute_match`（P7）；

同时 `test68_maintenance_governance.py` 自身的 SHA-256 又被新测试钉住以防篡改，因此**绝不能向 35 项文件塞入第 36 个测试，也不能改 `test68` 放宽计数**。采用的结构是：

1. 20 项新测试全部放在独立新文件 `docs/content/robotics-r11/case/test_r11_r1_redteam_round2.py`（`unittest` 标准套件）；
2. 在 `verify_recompute.py` 新增 `run_redteam_round2_stage()`（第 114 行起）并以 `stageC_redteamRound2Regression` 键写入 `case-recompute.json`、并入主函数 `ok` 与退出码判定（要求新测试精确为 **20 个且 failures=0、errors=0、skipped=0**），同时用 SHA-256 钉住旧 35 项文件与 `test68` 文件；原有 `CASE_R11_R1_VERIFY: PASS` 与 `exact_json_recompute_match` 打印保持不变；
3. 由于 `test68` P7 会在 117 套正式回归中子进程调用 `verify_recompute.py` 并要求退出码 0，这 20 项新测试由此**自动纳入 CI 的 117 套四分片正式回归**（在 `test68` 所属分片执行），无需改动 `scripts/run_tests.py` 的 117 套清单，也无需改动 `test68` 的任何一行。

### 10.2 新增 20 项测试清单（精确类名与方法名，全部实跑通过）

| # | 测试类与测试方法 | 覆盖要求与核心断言维度 |
| ---: | --- | --- |
| 1 | `TestMethodFusionEventIdRedTeamR2.test_repro_A_alarm1_must_have_valid_event_id_when_ts_ok_row_false` | Repro A 回归：`ts_ok_row=False` 行 `alarm=1` 必须 `event_id>0`，事件号严格递增，切事件无异常 |
| 2 | `TestMethodFusionEventIdRedTeamR2.test_repro_B_released_event_id_cleared_and_never_reused_on_ts_row_not_ok` | Repro B 回归：`ts_ok_row=False` 行解除时 `cur_event_id` 清零，新事件获得严格递增新号（`1→2`），已解除号绝不复用 |
| 3 | `TestMethodFusionEventIdRedTeamR2.test_independent_audit_fusion_event_id_parity_on_repros` | 独立审计器 `_fuse_family_stream` 在 Repro A/B 及随机序列上与生产融合 `alarm/event_id` 完全一致 |
| 4 | `TestMethodFusionEventIdRedTeamR2.test_event_lifecycle_retrigger_recovery_and_nonmonotonic_property` | **属性测试**：60 组随机对抗序列 × 120 步（混合时间戳回退/重复/NaN/Inf、使能开关、高低分、随机单调接收时钟），验证 `alarm=1 ⇔ event_id>0`、新事件号严格递增、切分器零异常、`retrigger` 与恢复重新报警生命周期；非单调时间戳行不增 `dur_s` |
| 5 | `TestMethodFusionEventIdRedTeamR2.test_family_isolation_no_shared_accumulators_or_fusion` | 多通道融合边界：热残差与流量残差交替越限（各自 <3s）不累积；两通道各自满 3s 但时间区间不重叠不按单通道持续累加；跨方法族无共享累计器与错误融合 |
| 6 | `TestTimestampAnomalyInvalidationP12.test_p12_01_duplicate_timestamps_20_consecutive_frames` | 指定场景 1：**重复时间戳连续 20 帧**（含未超时预算内保持、单调时钟超预算后 `data_invalid_timeout`、恢复后无继承重捕），同时断言 `alarm`、`event_id`（融合层）、`dur_s`、`release_reason` |
| 7 | `TestTimestampAnomalyInvalidationP12.test_p12_02_clock_rollback_continuous_occurrence` | 指定场景 2：**时钟回退连续发生**（连续回退跨超预算点），同时断言 `alarm/event_id/dur_s/release_reason` |
| 8 | `TestTimestampAnomalyInvalidationP12.test_p12_03_timestamp_nan_inf_never_progress` | 指定场景 3：**时间戳 `NaN` / `Inf` / `-Inf` / `None`** 不增加 `dur_s`、不回退 `last_t`、不污染后续锚点，同时断言 `alarm/event_id/dur_s/release_reason` |
| 9 | `TestTimestampAnomalyInvalidationP12.test_p12_04_timestamp_frozen_enabled_false` | 指定场景 4：**时间戳冻结且 `enabled=False`**：未超时保持、`stale_s > 3.0s` 超时后以 `release_reason='regime_exit'`（非 `recovered`）回 `IDLE`，`dq='regime_inactive'`，同时断言四字段 |
| 10 | `TestTimestampAnomalyInvalidationP12.test_p12_05_timestamp_frozen_below_release_score_never_reports_recovered` | 指定场景 5：**时间戳冻结且 `score` 低于释放阈值**：冻结期与超时后均**绝不输出 `recovered`**；超预算后以 `data_invalid_timeout` 保护解除（`dq='data_timeout', diag_valid=0`），同时断言四字段 |
| 11 | `TestTimestampAnomalyInvalidationP12.test_p12_06_timestamp_frozen_data_invalid` | 指定场景 6：**时间戳冻结且 `data_ok=False`（`data_valid=False` / `score=None`）**：不增加持续时间，超预算后走 `data_invalid_timeout`，同时断言四字段 |
| 12 | `TestTimestampAnomalyInvalidationP12.test_p12_07_local_monotonic_clock_timeout_frame_count_independence_and_default_clock` | 指定场景 7：**本地单调时钟超时**：证明帧数多但单调时钟间隔短时不超时、帧数少但单调时钟间隔长时超时（帧数无关性），并验证 `rx_now_s=None` 时默认 `time.monotonic()` 时钟路径正常工作 |
| 13 | `TestTimestampAnomalyInvalidationP12.test_p12_08_recovery_after_valid_timestamps_clean_state_no_inherited_duration` | 指定场景 8（兼覆盖恢复要求）：**恢复有效时间戳后的状态恢复**：从 `dur_s=0` 重新积累满 3.0s 才再确认，不继承失效前持续时间，并验证 `retrigger` 与 `recovered` 正常释放 |
| 14 | `TestMissingAndHysteresisBoundaryMatrix.test_missing_samples_in_all_five_states` | 红队边界矩阵：缺失样本发生在 `IDLE`、`PENDING`、`ACTIVE`、`RECOVERING`、`HOLD_INVALID` 五个状态下的状态转换，含连续缺失、间歇缺失与恰好 `3.0s` 保持预算边界（缺失不是有效越限证据） |
| 15 | `TestMissingAndHysteresisBoundaryMatrix.test_hold_invalid_recovery_duration_anchor_does_not_inherit_pre_missing_dur` | `HOLD_INVALID` 恢复采样后不错误继承缺失前持续时间（`onset_t` 锚点规则） |
| 16 | `TestMissingAndHysteresisBoundaryMatrix.test_exact_3s_and_exact_1p5x_expected_dt_boundaries` | 精确数值边界：`dur` 恰好 `3.0s` 确认、`dt` 恰好 `1.5 * expected_dt_s`（合法）与略大于（`+1e-6` 等超限）触发跳变中断；滞回恢复再越限符合规则 |
| 17 | `TestNonUniformIntegrationP27.test_redteam_nonuniform_cases_exact_aligned_durations` | P2-7 非均匀采样专项：精确断言本报告与 `BEFORE_AFTER_DIFF_REPORT.md` 表列的非均匀算例积分时长（2.5s、1.0s、0.5s 等）及 `span_s` 不变性 |
| 18 | `TestNonUniformIntegrationP27.test_nonuniform_integration_property_and_event_reconciliation` | **属性测试**：随机非均匀网格与随机报警序列下，`sum(事件 duration_s)`、`normal_duration_s`、`fault_duration_s` 与逐点 `w_st` 掩码积分严格对账，超 `max_gap_s` 空洞不被积分成点亮时长 |
| 19 | `TestIndependentAuditAndGovernanceR2.test_audit_channel_c1_timeout_parity_and_ast_independence` | 独立审计器 `_AuditChannelSM.update` 与生产 C1 超时一致性抽查 + **AST 静态检查**确认审计器未 import 仿真、生产状态机、自检或旧测试模块 |
| 20 | `TestIndependentAuditAndGovernanceR2.test_frozen_legacy_tests_and_registry_zero_byte_change` | 治理保护：钉死旧 35 项测试文件、`test_case_r11.py`、`test68_maintenance_governance.py`、`scripts/run_tests.py` 的精确 SHA-256 与 `search-eval-r11.json` 哈希，任何篡改旧断言行为立即失败 |

> 注：P1-2 共 8 个测试方法覆盖用户要求的 8 个显式时间戳场景 + 本地单调时钟超时共 9 类测试条目（其中「恢复有效时间戳后的状态恢复」在 `test_p12_08` 中作为完整链路断言，并在 `test_p12_01/02/05/06/07` 中交叉复验；指定「9 类新测试」中的「所有情况均检查 `alarm`、`event_id`、`dur_s`、`release_reason`」由通道级四字段 + 融合/重触发链路 `event_id` 断言共同覆盖）。

### 10.3 本地实跑结果与证据日志（全部 UTF-8 无 BOM、LF）

| 测试 / 门禁项 | 实测命令对象 | 实测结果 | 耗时 | 证据文件（相对 `docs/content/robotics-r11/r11-r1/`） |
| --- | --- | --- | --- | --- |
| 第二轮新增红队专项 20 项 | `case/test_r11_r1_redteam_round2.py` | **Ran 20 tests，OK**（failures=0, errors=0, skipped=0），退出码 0 | `0.078s` | `evidence/round2-redteam-tests.txt` |
| 首轮 35 项专项（文件 0 字节改动复跑） | `case/test_alarm_persistence_r11_r1.py` | **Ran 35 tests，OK**（35/35 PASS） | `40.230s` | `evidence/r11-r1-tests-round2-rerun.txt` |
| 原案例 10 项（文件 0 字节改动复跑） | `case/test_case_r11.py` | **Ran 10 tests，OK**（10/10 PASS） | `26.281s` | `evidence/case-tests-round2-rerun.txt` |
| 完整复算 + Stage A/B/C/H | `case/verify_recompute.py` | 退出码 `0`，打印 `CASE_R11_R1_VERIFY: PASS`；Stage A 18 项 True、Stage B `mismatches=0`、Stage C 3 项 PASS（`Ran 20 tests`）、Stage H 6 项 PASS | — | `evidence/verify-recompute-round2.txt` 与 `evidence/case-recompute.json` |
| 机器可读前后实测对照与基线证明 | 临时脚本对比基线 `asm_old` 与当前模块 | Repro A/B、9 类 P1-2 场景逐帧对照、P2-7 四算例、实验产物 0 字节差异、受保护 SHA、16 归档 SHA、种子/阈值一致 | — | `evidence/round2-fix-verification.json` |
| 正式治理套件 `test68` | `python tests/test68_maintenance_governance.py` | **共 188 项，PASS 188，FAIL 0**（退出码 0；P5/P6/P7 子进程内全部通过） | 数分钟（含 3 个子进程套件） | `evidence/test68-governance-round2.txt` |
| 内容审计 | `python scripts/content_audit.py --ci` | **`SUMMARY: PASS (areas=10 blockers=0 warnings=157 manualReviews=4)`**（`warnings=157` 与基线一致，`firstScreenJs=607397/640000`） | — | 本地运行输出（见本节说明） |
| 构建一致性 | `python scripts/build_content.py --check` | **PASS** | — | 本地运行输出 |
| 正文元数据与窄屏三套件（官方运行器 `run_tests.py`） | `python scripts/run_tests.py --only test18 static-posts-seo performance-accessibility --skip-syntax --workers 1` | **`PASS 3 / FAIL 0 / SKIP 0 / BLOCKED 0`**：`test18` **18/18 PASS**（`readingMinutes=31` 一致）、`static-posts-seo` **60/60 PASS**（390px `S5.2` 无横向溢出）、`performance-accessibility` **59/59 PASS**（320px `V2.2` 通过） | 三套件分别约 0.2s / 192s / 54s | 机器可读结果另存于运行报告（不入库覆盖历史证据） |

### 10.4 正式 `test68` 治理门禁与远程 CI 核验口径

- 本地 `tests/test68_maintenance_governance.py` 全量实跑日志已保存为 `r11-r1/evidence/test68-governance-round2.txt`：**实测 `共 188 项，PASS 188，FAIL 0`（退出码 0）**。其中 P1（报告齐全且无本机路径）、P2（历史归档/测试/注册表 0 改动）、P3（切分/冻结阈值一致）、P4（S6/S10 不确定归因与独立审计一致）全部 PASS；P5 子进程实测 `Ran 10 tests in 26.300s OK`；P6 子进程实测 `Ran 35 tests in 40.488s OK`；P7 子进程实跑 `verify_recompute.py` 捕获 `Ran 20 tests, failures=0, errors=0` 与 `CASE_R11_R1_VERIFY: PASS`。
- **正式 117 套与跨浏览器 CI 验收口径**：不在报告内自引用包含报告自身的提交 SHA。正式验收以 PR #85 最终 head 提交上的 GitHub Actions 实际 Checks 为准：
  - `tests.yml`：`test shard 0..3`（`30+29+28+30=117` 套正式测试）与汇总 job `node-22 / python-3.12`，在 **push 到 `fix/r11-alarm-persistence`** 与 **pull_request（#85）两侧**均需 `success`；
  - `cross-browser.yml`：`cross-browser (chromium)`、`cross-browser (firefox)`、`cross-browser (webkit)` 在 **push 非 main 分支**与 **pull_request** 两侧均需 `success`；
  - `content-gate.yml`：`content / python-3.12` 需 `success`（含内容审计 `blockers=0`、SW 与资源预算、冻结基线等门禁）。
- 上述远程 CI 的具体 run ID、job 结论与最终 40 位 head SHA 统一在 PR #85 描述与本阶段交付总结中同步更新，确保报告数据与正式 CI 证据一致且不产生自引用哈希悖论。
