# Content-R11-R1 第二轮修复：P1 缺陷与时间区间对齐设计评审文档

- 文档性质：代码修改前的设计评审与逻辑自检记录（第二轮独立工程红队后续修复）
- 适用分支：`fix/r11-alarm-persistence`（PR #85）
- 评审范围：P1-1（`MethodFusion` 事件 ID 不变量）、P1-2（时间戳异常下的本地单调接收时钟失效保护）、P2-7（非均匀采样积分权重与状态区间对齐）
- 前置约束：
  - 不修改 `TRAIN_SEEDS` / `CALIB_SEEDS` / `TEST_SEEDS`；
  - 不修改、不放宽任何冻结阈值与校准参数；
  - 不修改 `test_case_r11.py`（SHA-256 钉死）、`scripts/run_tests.py`（SHA-256 钉死，保持 117 套注册表）；
  - 不修改 `test_alarm_persistence_r11_r1.py` 的任何现有测试断言，且保持其测试方法总数为 35（满足 `tests/test68_maintenance_governance.py` P6 对子进程输出 `Ran 35 tests` 的硬断言）；
  - 不修改 `tests/test68_maintenance_governance.py` 的任何断言；
  - 不覆盖 R11-R 原始实验数据、历史冻结报告与 `history_r11_r` 归档证据；
  - 若修复导致当前 R11-R1 落盘的 33,000 行逐点结果或汇总指标发生变化，立即停止并解释原因，绝不直接覆盖原实验基线。
  - 所有正式报告与说明文档只使用仓库相对路径，不出现本机绝对盘符路径（规避 `test68` P1 检查）。

---

## 1. P1-2 设计评审：四个概念的严格解耦

原状态机在 C1 分支（`not ts_ok`）直接返回并保持状态，把「设备采样时间戳异常」与「本地实际时间没有推进」「工况未退出」「数据有效」「故障诊断仍有效」混为一谈，导致在时间戳重复/回退/冻结期间，`regime_exit`、恢复去抖和缺失保持过期全部被无限期屏蔽。

本次设计将以下四个概念严格解耦：

| 概念 | 代码载体 | 职责与边界 | 绝不允许的用法 |
| --- | --- | --- | --- |
| 设备采样时间戳 | `t_raw` / `self.last_t` / `self.last_valid_t` | 衡量已观测物理链的持续时间 `dur_s`、采样间隔跳变 `gap_jump`（> 1.5×expected_dt_s）和递增时间戳下的缺失保持跨度 `t - last_valid_t`。只有严格递增且有限的 `t_raw` 才推进物理时钟。 | 不得用设备时间戳差值判断采集链路是否在现实墙钟中卡死（设备时钟冻结时差值恒为 0）；不得因重复/回退/NaN/Inf 时间戳增加 `dur_s`。 |
| 本地单调接收时钟 | 可选入参 `rx_now_s`；缺省取 `time.monotonic()`；内部 `self.last_rx_now` | 衡量接收端自上次收到「有效新数据」以来真实流逝的本地单调时间，用于独立的数据失效超时保护与工况退出超时确认。 | 不允许用「异常帧连续计数 × expected_dt_s」替代本地单调时钟（20 帧密集重发不等于过去 20 秒，也不允许忽略这 20 帧跨真实 5 秒的事实）。 |
| 数据有效性 | `data_ok`（`data_valid` 为真且 `score` 为有限数值）与 `v = enabled_b and data_ok` | 判断本帧数值观测是否可作为有效物理样本参与状态评估。 | 数据无效时不得更新 `last_valid_t` 或增加 `dur_s`；数据失效解除时不得当作「低分恢复正常」。 |
| 工况启用状态 | `enabled` / `enabled_b` | 外部运行工况信号，独立于采样时间戳质量和观测数值质量。`enabled=False` 表示设备退出诊断工况，而非「设备恢复正常无故障」。 | 不得因为时间戳异常而无限期屏蔽 `regime_exit`；工况退出解除时 `release_reason` 应为 `regime_exit` 而非 `recovered`。 |

---

## 2. 报警锁存、持续时间证据、数据质量状态与故障诊断有效性的区分

`ChannelStateMachine.step` 返回字典在保留全部原有键的前提下，**纯增量增加两个正交状态字段**（不写入逐点 CSV 的固定 126 列，不改变 CSV schema）：

1. **报警锁存状态**：`state`（取值严格限于 `0=IDLE, 1=PENDING, 2=ACTIVE, 3=RECOVERING, 4=HOLD_INVALID`）与 `alarm = 1 if state in (2,3,4) else 0`。
2. **物理持续时间证据**：`dur_s`（仅在 `ts_ok=True` 且当前处于有效越限 `ex` 时为 `t - onset_t`，其余一律为 `0.0`）。
3. **数据质量状态 `data_quality`**（字符串枚举，只描述数据本身的质量与新鲜度，不表达设备有无故障）：
   - `"ok"`：本帧时间戳有效递增（`ts_ok=1`）且工况启用、数据有效（`v=True`），且未发生 `gap_jump`；
   - `"regime_inactive"`：本帧工况未启用（`enabled=False`）且触发工况退出（包括正常 C2 退出与超时工况退出）；
   - `"missing_data"`：本帧时间戳有效递增，但 `enabled=True` 且数据无效（缺失或 NaN/Inf 分数），未触发超时；
   - `"time_gap_jump"`：本帧时间戳有效递增但发生大间隔跳变（`gap_jump=True`）；
   - `"ts_invalid"`：本帧时间戳非递增/重复/回退/NaN/Inf（`ts_ok=False`），仍处于本地单调时钟超时预算内；
   - `"data_timeout"`：本地单调接收时钟确认已超过 `data_timeout_s` 未收到有效新数据，触发独立数据失效保护。
4. **故障诊断有效性 `diag_valid`**（`int`：`0` 或 `1`）：
   - 定义：`1` 表示本帧存在基于新鲜有效观测数据的诊断依据（`data_quality == "ok"`）；`0` 表示本帧**没有有效的新诊断依据**（时间戳异常、数据缺失、时间跳变空洞、工况未启用或数据失效超时）。
   - **关键安全语义**：当数据失效超时使状态退出到 `ST_IDLE`（`alarm=0`）时，`diag_valid=0` 且 `data_quality="data_timeout"`。这明确区分了「解除不可信的报警锁存（防止挂死）」与「宣布设备已恢复正常（`release_reason="recovered", diag_valid=1`）」——下游消费方看到 `diag_valid=0` 就知道不能把 `alarm=0` 解读为设备健康无故障。

---

## 3. C1 分支（`ts_ok=False`）精确状态转换规则

### 3.1 本地单调接收时钟的获取与单调性保护

1. 每次 `step` 调用（包括 `ts_ok=True` 的正常帧）都计算一次接收时钟读数 `rx_now`：
   - 若调用方显式传入 `rx_now_s` 且其为有限数值（非 `bool` 混淆，有限 `int/float` 且非 NaN/Inf），取 `rx_f = float(rx_now_s)`；
   - 否则取真实本地单调时钟 `time.monotonic()`；
   - 与内部高水位比较：`self.last_rx_now` 非空时取 `rx_now = max(rx_f, self.last_rx_now)`，并更新 `self.last_rx_now = rx_now`。这保证内部接收时钟严格单调不减，即使外部误传回退的 `rx_now_s` 也不会制造虚假超时或虚假时间倒流。
2. 内部状态 `self.last_fresh_rx` 记录最近一次收到「有效新数据」（`ts_ok=True` 且 `v=True`）时的本地单调接收时钟时刻；首次调用时若尚未有有效新数据，则初始化为首次 `rx_now`。正常有效样本帧（`ts_ok=True and v`）每帧刷新 `self.last_fresh_rx = rx_now`。
3. 独立数据失效超时阈值 `self.data_timeout_s`：构造参数 `data_timeout_s=None` 时默认取 `persist_s`（3.0s）。它是**本地单调时钟秒数**，与帧数无关。

### 3.2 C1 状态转换真值表

记 `prev_state = self.state`，`stale_s = rx_now - self.last_fresh_rx`，超时判据为 `stale_s > self.data_timeout_s + EPS`（`EPS = 1e-9`）。所有 C1 分支均固定：`self.onset_t = None`、`self.recov_start_t = None`（候选持续链和恢复去抖链不跨异常时间戳保留）、`dur_s = 0.0`、`recov_s = 0.0`、`hold_s = 0.0`、`exceed = 0`、`below_rel = 0`、`retrigger = 0`、`ts_ok = 0`、`ch_valid = int(data_ok)`、`enabled = int(enabled_b)`。

| 子规则 | 触发条件（均满足 `ts_ok=False`） | 新 `state` | `alarm` | `release_reason` | `data_quality` | `diag_valid` | 内部附加动作 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C1-ok（预算内时间戳异常，工况仍启用） | `enabled_b=True` 且 `stale_s <= data_timeout_s + EPS` | 保持 `prev_state`（0..4） | `1` iff `prev_state in {2,3,4}` | `""` | `"ts_invalid"` | `0` | 不推进任何时间戳高水位 |
| C1-timeout-disabled（时间戳异常 + 工况已退出 + 单调时钟超时） | `enabled_b=False` 且 `stale_s > data_timeout_s + EPS` | `ST_IDLE (0)` | `0` | `"regime_exit"`（仅当 `prev_state in {2,3,4}`；非锁存态给 `""`） | `"regime_inactive"` | `0` | `last_valid_t=None`（清除历史缺失锚点） |
| C1-timeout-invalid（时间戳异常 + 工况启用 + 单调时钟超时） | `enabled_b=True` 且 `stale_s > data_timeout_s + EPS` | `ST_IDLE (0)` | `0` | `"data_invalid_timeout"`（仅当 `prev_state != ST_IDLE`；已为 IDLE 给 `""`） | `"data_timeout"` | `0` | `last_valid_t=None`（清除历史缺失锚点） |

> 说明：`C1-timeout-disabled` 中 `stale_s` 仍自 `last_fresh_rx`（上次收到有效新数据的单调时刻）起算。时间戳异常期间工况一直处于非启用状态而持续未收到有效新数据，本质上也是「无有效新数据」超时，只是解除的直接归因是工况退出（`regime_exit`），因此比通用的 `data_invalid_timeout` 更准确地表达了退出原因；两者都绝不会返回 `recovered`。

### 3.3 `ts_ok=True` 分支（C2–C9）保持不变与字段补充

- 原代码 `ts_ok=True` 下的 C2（`regime_exit`）、C3/C4（缺失 `HOLD_INVALID` 与 `evidence_expired`）、C5/C6（`gap_jump` 与 `time_gap_reset`）、C7/C8/C9（越限确认、`recovered` 恢复去抖、滞回带保持与 `retrigger`）**状态转移代码一行不改**。
- 当 `ts_ok=True` 且 `v=True`（有效新数据）时，刷新 `self.last_fresh_rx = rx_now`。
- 在 `ts_ok=True` 返回字典中同样附带 `data_quality` 与 `diag_valid`：
  - `data_quality = "regime_inactive" if not enabled_b else ("time_gap_jump" if gap_jump else ("missing_data" if not v else "ok"))`；
  - `diag_valid = 1 if data_quality == "ok" else 0`。

### 3.4 恢复正常数据后的状态恢复规则（防止继承无效持续时间）

当数据失效超时解除（`state` 已回 `ST_IDLE`，`onset_t=None`，`recov_start_t=None`，`last_valid_t=None`）后，若重新收到有效递增时间戳且数据有效的样本（`ts_ok=True and v=True`）：
1. 首帧刷新 `last_fresh_rx = rx_now`，`last_valid_t = t`，`data_quality="ok"`，`diag_valid=1`；
2. 若样本越限（`ex=True`）：由于 `onset_t` 已被清空，新链锚点从当前恢复时刻 `t` 重新开始，`dur_s = 0.0`（随后依次为 `dt, 2*dt, ...`），必须重新满足 `dur_chain >= persist_s`（3.0s）才能从 `ST_IDLE` 进入 `ST_ACTIVE`，绝不继承冻结前的持续时间或 ACTIVE 锁存；
3. 若样本低于释放线或落在滞回带：保持 `ST_IDLE`，`alarm=0`；
4. 若恢复有效时间戳但首帧恰好数据缺失（`ts_ok=True, data_valid=False`）：由于 `last_valid_t` 在超时解除时已清空为 `None`，`hold_val` 取 `0.0`（而非 `t - 旧last_valid_t` 的大值），非锁存态保持 `ST_IDLE`，不会错误地把冻结期当成有效缺失保持期来继承。

---

## 4. 与现有正式测试断言的兼容性自检（逻辑证明）

### 4.1 属性测试 `test_property_random_adversarial_invariants_and_event_boundary_non_split`（L662–676）兼容性

旧断言要求：在直接调用 `sm.step(t, enabled, data_valid, score)`（不传 `rx_now_s`）的随机序列中，每个 `ts_ok=False` 帧满足 `state == prev_sm_state`、`alarm == (1 if prev_sm_state in (2,3,4) else 0)`。

- 本设计中不传 `rx_now_s` 时使用 `time.monotonic()`（真实本地单调时钟）。
- 该测试每条轨迹仅 220 次 `step` 调用，Python 单轨迹纯函数计算耗时为毫秒级（约 1–5 ms）。因此 `stale_s = rx_now - last_fresh_rx` 在整条轨迹内处于毫秒量级，远小于 `data_timeout_s = 3.0s`（余量超过 600 倍）。
- 故所有 `ts_ok=False` 帧均落入 `C1-ok`（预算内保持）子规则：`state = prev_state`、`alarm` 不变、`dur_s=0.0`、`exceed=0`、`release_reason=""`，与旧断言完全一致。
- 额外增加的 `data_quality`、`diag_valid` 键不被旧断言读取，也不影响 `o["state"] in (0,1,2,3,4)`、`o["alarm"]` 等不变量检查。
- 新增回归测试会包含对 35 项原有测试在完整属性测试下多次运行的实测确认。

### 4.2 其它既有断言兼容性

- `test_boundary_exact_max_gap_s_threshold`、`test_boundary_exact_missing_hold_budget`、`test_boundary_exact_recovery_debounce_threshold`、S9 统计测试等全部在 `ts_ok=True` 路径上运行：由于 C2–C9 状态逻辑 0 改动，输出完全不变。
- `MethodFusion` 事件 ID 规则合并后，在 `ts_ok_row=True` 时与原 `if ts_ok_row` 分支逐字符等价；正常 1Hz 实验 `ts_ok_row` 恒为 1，事件 ID 分配序列 0 变化。
- `test68` P6 要求 `test_alarm_persistence_r11_r1.py` 输出 `Ran 35 tests`：本轮**完全不改动该文件**。新增回归测试写入独立文件 `docs/content/robotics-r11/case/test_r11_r1_redteam_round2.py`。
- CI 117 套正式回归对新测试的强制执行：`tests/test68_maintenance_governance.py`（在 117 套注册表内，SHA/断言均不改）的 P7 步骤会通过子进程运行 `verify_recompute.py` 并要求 `CASE_R11_R1_VERIFY: PASS`。我们在 `verify_recompute.py` 中**保留原有 Stage A/B/H 全部检查项与断言不变**，新增 `Stage C` 调用 `unittest` 运行 `test_r11_r1_redteam_round2.py`，全部通过才允许总 `ok=True` 并打印 PASS 标记。如此既不修改任何现有测试断言，又让新增测试进入 CI 117 套正式回归链路。
- `run_tests.py` 与 `test_case_r11.py` 保持 0 字节改动（SHA-256 与钉住值一致），R11-R 原始冻结证据、16 个归档文件、`history_r11_r` 归档、`search-eval-r11.json` 全部保持 0 字节改动。

---

## 5. P1-1 设计：MethodFusion 事件 ID 生命周期不变量

### 5.1 设计规则

融合层 `MethodFusion` 的事件 ID 状态变量只有 `next_event_id`（单调递增计数器，只增不减）与 `cur_event_id`（当前活跃事件号，无活跃事件时为 0）。无论 `ts_ok_row` 为 True 还是 False，统一执行以下状态转移：

1. 综合锁存 `alarm = 1 if ch_alarm_mask != 0 else 0`；
2. 若 `alarm == 0`：`self.cur_event_id = 0`，输出 `event_id = 0`；
3. 若 `alarm == 1` 且 `self.cur_event_id == 0`（新报警段起点）：`self.next_event_id += 1`，`self.cur_event_id = self.next_event_id`，输出 `event_id = self.cur_event_id`；
4. 若 `alarm == 1` 且 `self.cur_event_id != 0`（同一连续报警段延续）：保持 `self.cur_event_id` 不变，输出 `event_id = self.cur_event_id`。

`fusion_mode`、`rel_str`（由各通道 `release_reason` 汇总）、归因和 `last_active_valid_t`（仅 `ts_ok` 且 `ST_ACTIVE` 时更新）的既有逻辑不变。

### 5.2 不变量证明

- **I1（报警必有正事件号）**：当 `alarm=1` 时，若进入前 `cur_event_id == 0` 则必分配 `next_event_id >= 1`；若非 0 则继承非零值，因此 `event_id >= 1` 恒成立。
- **I2（无报警必零事件号）**：当 `alarm=0` 时，`cur_event_id` 在同一帧被清零，输出 `event_id=0` 恒成立，且内部不留任何残留 `cur_event_id`。
- **I3（严格递增且不复用）**：每次新段分配都执行 `next_event_id += 1`，而 `next_event_id` 从不递减或复位；一旦事件解除（`alarm=0`）内部 `cur_event_id` 立即归零，后续任何新报警段只能从更大的 `next_event_id` 取值，因此不同事件的 `event_id` 严格递增且绝不复用。
- **I4（兼容连续事件切分）**：因为 `event_id` 在 `alarm=1` 连续段内恒定，在段间断为 0 并在下一段取下一个严格递增值 1, 2, ..., N，`slice_events` 与 `compute_engineering_metrics` 的严格单调递增校验恒能通过（包括 `ts_ok_row=False` 与部分通道时间戳异常的组合）。
- **独立审计器同步**：`independent_metrics_audit.py` 的 `_fuse_family_stream` 按同一规格独立编写 `cur_eid`/`next_eid` 维护代码，继续保持 0 导入 `simulate_lubrication_diagnosis`、`alarm_state_machine`、`state_machine_selfcheck`、`test_alarm_persistence_r11_r1`。

---

## 6. P2-7 设计：非均匀采样积分权重与状态区间的对齐

### 6.1 问题根因

原 `compute_step_weights` 计算的是**区间观测有效时长权重**（区间 `(t[i-1], t[i]]` 的时长，跳变区间计 0），代表「从上一采样时刻到本采样时刻过去了多少有效观测时间」。但状态机的输出 `confirmed_seq[i]` 是在时刻 `t[i]` **完成更新后**的状态。若直接把 `(t[i-1], t[i]]` 的长度乘到 `t[i]` 时刻的新状态上，在非均匀采样下就会出现「刚更新的状态倒回去占有刚结束的区间」的错位（例如 `t=[10.0,10.2,11.2,12.4]` 只有第 1 行点亮时，点亮区间 `[10.2,11.2)` 本应为 1.0s，旧公式用 `t[1]-t[0]=0.2` 算成 0.2s）。

### 6.2 双权重分离设计（物理暴露分母 vs 状态覆盖分子）

为了不破坏旧测试中关于跳变空洞不计入观测总时长的硬断言，同时严格对齐状态覆盖区间，将两类积分时长分离：

1. **观测有效时长权重 `w_obs`**（保持原 `compute_step_weights` 逻辑不变）：
   - 代表有效采样间隔 `(t[i-1], t[i]]` 的观测时间（跳变空洞区间不计入），用于计算**物理观测分母** `normal_duration_s`、`fault_duration_s`、`observed_duration_s`，以及故障漏检段的物理观测时长 `missed_fault_episodes[].duration_s` 和时间加权漏检率的观测分母 `fault_dur`。
2. **状态区间覆盖权重 `w_state`**（新增 `compute_state_interval_weights(timestamps, expected_dt_s, max_gap_s)`，与 `t[i]` 更新后的状态对齐）：
   - 样本 `i` 的状态覆盖区间定义为 `[t[i], t[i+1])`（左端点采样保持语义），最后一行覆盖到记录结束后的标称周期：
     - 若 `timestamps[i]` 非有限数值：`w_state[i] = 0.0`；
     - 若 `i == n - 1`（末行）：`w_state[i] = float(expected_dt_s)`；
     - 否则令 `t_next = timestamps[i+1]`，`d_next = t_next - t[i]`（若 `t_next` 有限）：
       - 当 `0 < d_next <= max_gap_s + EPS`（与下一观测无跳变）：`w_state[i] = d_next`（状态真实覆盖到下一次采样时刻）；
       - 当 `d_next` 超出 `max_gap_s + EPS`（即将进入未知时间跳变空洞）：`w_state[i] = min(float(expected_dt_s), float(max_gap_s))`（只保留当前已观测采样点的标称周期贡献，绝不把未知空洞时长计入状态点亮或漏检时长）；
       - 当 `d_next <= 0`（下一时间戳非递增/回退）：`w_state[i] = 0.0`（时间异常区间不计物理时长）。
   - 用于所有**与状态序列相乘的时长积分**：`slice_events` 的事件 `duration_s`（通过传入 `w_state` 实现）、`false_alarm_duration_s`（`fa_dur_w`）、`point_far_time_weighted_pct` 的分子 `fa_dur_w` 与 `point_mdr_time_weighted_pct` 的分子（漏检状态覆盖时长）。

### 6.3 自检手算验证

1. **均匀 1Hz 网格（当前全部 33,000 行实验数据）**：
   - 所有 `t[i+1] - t[i] = 1.0 = expected_dt_s`，且无跳变（`1.0 <= 1.5`），因此 `w_state` 所有元素均等于 `expected_dt_s = 1.0`；
   - 而 `w_obs` 在均匀 1Hz 下也全为 `1.0`（`w_obs[0] = expected_dt_s = 1.0`）；
   - 故 `w_state == w_obs` 逐项相等！所有指标数值、`duration_s`、CSV 和 `results_summary.json` 在均匀 1Hz 下**数学上严格 0 变化**。
2. **旧测试 L298–300 输入**（`ts=[0,1,2,100,101]`、`alarm=[1,1,1,0,0]`、`expected_dt_s=1.0, max_gap_s=1.5`）：
   - `w_obs = [1, 1, 1, 0, 1]` → `normal_duration_s = 4.0`（满足旧断言 4.0）；
   - `w_state`：`i=0` 取 `1-0=1`；`i=1` 取 `2-1=1`；`i=2` 的下一间隔 `100-2=98 > 1.5`，取 `min(1.0, 1.5)=1.0`；`i=3` 取 `101-100=1`；`i=4` 末行取 `1.0` → `w_state=[1,1,1,1,1]`；
   - `evs[0]`（索引 0..2）`duration_s = sum(w_state[0:3]) = 3.0`（满足旧断言 3.0），`span_s = 2.0`（满足旧断言 2.0）。**三项旧断言全部通过！**
3. **红队报告非均匀最小复现例**：
   - 例 1 `ts=[10.0,10.2,11.2,12.4]`、`alarm=[0,1,0,0]`：`w_state = [0.2, 1.0, 1.2, 1.0]` → `duration_s = w_state[1] = 1.0s`（与 `[10.2,11.2)` 物理点亮区间一致），`false_alarm_duration_s = 1.0s`（修复了旧值 0.2s）；
   - 例 2 `ts=[10.0,11.4,12.5,13.5]`、`alarm=[0,1,0,0]`：`w_state = [1.4, 1.1, 1.0, 1.0]` → `duration_s = w_state[1] = 1.1s`（与 `[11.4,12.5)` 物理点亮区间一致，修复了旧值 1.4s）。
4. **独立审计器同步**：在 `independent_metrics_audit.py` 内独立编写 `_state_cover_weights`（L496）并在 `_slice_and_metrics`（L547）中按相同口径分离观测分母 `w` 与状态覆盖分子 `w_st`。均匀 1Hz 下二者逐项相等，故对落盘 33,000 行的审计结果与 JSON 输出保持完全一致。

---

## 7. 设计评审结论

- P1-1、P1-2、P2-7 设计规则完备，覆盖用户要求的全部新增测试场景与断言维度（`alarm`、`event_id`、`dur_s`、`release_reason` 及 `diag_valid`、`data_quality`）。
- 设计在不削弱异常情况下保护能力的前提下，通过本地单调时钟超时与预算内保持的分离，严格兼容现有全部正式测试断言（特别是 L662–676 属性测试、L298–300 跳变积分断言、`test68` 的 `Ran 35 tests` 与历史文件 SHA 钉住）。
- 设计上可证明健康均匀 1Hz 数据流的状态转移与全部实验输出 0 变化；代码实现后将以全量 55 组（33,000 行 × 126 列）内存确定性重算验证该零差异断言，若发现任何差异立即停止并报告，绝不覆盖原实验基线。
