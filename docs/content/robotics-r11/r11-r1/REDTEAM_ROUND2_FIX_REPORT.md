# Content-R11-R1 第二轮红队修复报告（P1-1 / P1-2 / P2 治理）

- **关联 PR**：#85（`Content-R11-R1: Alarm Persistence and False Alarm Engineering Correction`，链接 `https://github.com/EricZhao666/blog/pull/85`）
- **修复分支**：`fix/r11-alarm-persistence`（本报告记录的是分支第二轮修复的设计、证据与验收结论；不在本报告内自引用包含本报告自身的提交 SHA，最终完整 40 位 head SHA 与对应远程 CI run ID 统一在 PR 描述和最终交付总结中列出）
- **本轮起点基线提交**：`5465db64a22a7dfd4c4acea5f15ff3ee74c3c65c`（首轮 R11-R1 修复后、第二轮红队审计针对的代码状态；上游 R11-R 合并提交为 `86b1984fc8876682794f7adc3aae9a389ee6f9b6`）
- **执行环境**：全部代码、测试与文档改动均在隔离 worktree（分支 `fix/r11-alarm-persistence`）中完成；未修改 `main`、未自动合并 PR、未推送 `main`、未访问任何其他工业项目目录、未引入真实企业数据（全部实验数据仍为明确标注的合成仿真数据）。
- **配套机器可读证据**：`docs/content/robotics-r11/r11-r1/evidence/round2-fix-verification.json`（逐行旧/新实测对照、SHA-256 与字节一致性证明，不含任何本机绝对路径）。

---

## 1. 交付项一：状态机设计变更说明

设计评审先于代码修改完成，完整设计评审文档见 `docs/content/robotics-r11/r11-r1/REDTEAM_ROUND2_DESIGN_REVIEW.md`，首轮设计基线文档 `ALARM_STATE_MACHINE_DESIGN.md` 已同步增补附录 A（第二轮设计变更）并修订 C1、融合事件号、`fusion_mode` 与 `duration_s` 公式条款。

### 1.1 四个正交概念的解耦（P1-2 核心）

| 概念 | 代码表示 | 设计职责与禁止事项 |
| --- | --- | --- |
| **设备采样时间戳 `t`** | `ChannelStateMachine.step(t_raw, ...)` 的 `t_raw`，内部高水位 `last_t` | 仅当 `t` 为有限实数且严格大于高水位 `last_t` 时 `ts_ok=True`。`ts_ok=False`（重复、回退、NaN、±Inf、None）时清 `onset_t` 与 `recov_start_t`、`dur_s=0.0`、绝不推进 `last_t` 高水位。 |
| **本地单调接收时钟** | `rx_now_s`（可选入参，缺省取 `time.monotonic()`），内部 `last_fresh_rx`、`last_rx_now`（调用方传入的单调时钟若回退会被钳制为单调不减） | 衡量距最近一次「`ts_ok` 且 `data_ok` 且 `enabled=True`」新数据到达所实际流逝的真实秒数，`stale_s = max(0, rx_now - last_fresh_rx)`。**绝不把重复帧数或异常帧数直接折算成物理经过时间**。 |
| **数据有效性与数据质量** | `data_valid` 与有限 `score` 合成 `data_ok`；输出 `data_quality`（6 枚举）与 `diag_valid`（0/1） | `data_quality ∈ {ok, ts_invalid, data_timeout, regime_inactive, missing_data, time_gap_jump}`；`diag_valid = 1 iff data_quality == "ok"`，仅表示本帧是否存在新鲜有效的新诊断依据，**不表达设备是否有故障**。 |
| **工况启用状态** | `enabled`（仿真中由工况守卫 `rpm/flow/mu` 阈值计算） | 决定正常有效帧下 `regime_exit` 的即时退出（C2），以及超时帧下走 `regime_exit`（`enabled=False`）还是 `data_invalid_timeout`（`enabled=True`）。 |

### 1.2 C1 失效保护状态转换真值表（`alarm_state_machine.py` 第 202–241 行）

设 `data_timeout_s = persist_s`（默认 `3.0s`），严格超时判据为 `stale_s > self.data_timeout_s + EPS`（第 206 行）。所有 C1 分支均满足：`onset_t = None`、`recov_start_t = None`、`dur_s = 0.0`、`exceed = 0`、`below_rel = 0`、`recov_s = 0.0`、`hold_s = 0.0`、`ts_ok = 0`，且不修改高水位 `last_t`。

| 条件 | 新 `state` | 新 `alarm` | `release_reason` | `data_quality` | `diag_valid` |
| --- | --- | --- | --- | --- | --- |
| 未超时（`stale_s <= data_timeout_s + EPS`），任意 `enabled` 与前一状态 | 保持 `prev_state` | `int(prev_state in {ACTIVE, RECOVERING, HOLD_INVALID})`（锁存保持） | `""` | `"ts_invalid"` | `0` |
| 超时（`stale_s > data_timeout_s + EPS`）且 `enabled=False` | `IDLE (0)`（清 `last_valid_t=None`） | `0` | `prev_state in LATCHED` 时 `"regime_exit"`，否则 `""` | `"regime_inactive"` | `0` |
| 超时（`stale_s > data_timeout_s + EPS`）且 `enabled=True` | `IDLE (0)`（清 `last_valid_t=None`） | `0` | `prev_state != IDLE` 时 `"data_invalid_timeout"`，否则 `""` | `"data_timeout"` | `0` |

**`ts_ok=True` 时的 `data_quality` 赋值（第 328–335 行）**：`not enabled_b → "regime_inactive"`（C2 即时 `regime_exit` 回 `IDLE`）；否则 `gap_jump`（`dt > max_gap_s + EPS`）→ `"time_gap_jump"`；否则 `not v`（启用但数据无效）→ `"missing_data"`（C3/C4 缺失规则）；否则 `"ok"`。

**三条不可违背的安全语义**：
1. **失效解除绝不伪报恢复**：`data_invalid_timeout` 与 `regime_exit` 是状态保护/工况域退出，与物理恢复确认的 `recovered`（需有效样本连续低于释放阈值满 `recovery_s`）严格分离；在 C1 未超时保持与超时退出的所有分支中，`release_reason` **永远不会是 `"recovered"`**，且 `diag_valid=0` 明确告知下游「报警消失源于数据失效，不可解读为设备已恢复健康」。
2. **不永久屏蔽 `regime_exit`**：即使时间戳持续冻结/回退/NaN/Inf，本地单调时钟仍继续推进，一旦 `stale_s` 超过 3.0s 预算，`enabled=False` 必定触发 `regime_exit` 回到 `IDLE`，修复了首轮代码「时间戳一异常就永久卡在 `ACTIVE`/`PENDING` 无法退出」的缺陷。
3. **恢复后不继承无效持续证据**：超时后 `last_valid_t=None`，恢复有效递增时间戳时 `onset_t` 从首个有效超阈时刻重新起算（`dur_s=0`），必须重新连续有效越限满 3.0s 才进入 `ACTIVE`（再报警时获得新的严格递增 `event_id`）。

### 1.3 `MethodFusion` 融合层设计变更（`alarm_state_machine.py` 第 414、446–467 行）

`MethodFusion.step(self, t, ch_steps)` 在第 446–455 行实现 P1-1 修复（代码原文）：

```python
alarm = int(ch_alarm_mask != 0)
if not alarm:
    self.cur_event_id = 0
elif self.cur_event_id == 0:
    self.next_event_id += 1
    self.cur_event_id = self.next_event_id
event_id = self.cur_event_id if alarm else 0
```

上述代码位于 `if ts_ok_row:` 块**之外**，对每一行无条件执行。第 457–467 行实现 `fusion_mode`：

- `alarm == 0` → `fusion_mode = 0`；
- `alarm == 1` 且 `ts_ok_row` 且 `t` 有限 → 统计 `t - last_active_valid_t[c] <= fusion_window_s + EPS`（默认 `fusion_window_s = expected_dt_s`）的通道数，`popcount >= 2` 记 `2`，否则记 `1`；
- `alarm == 1` 且 `ts_ok_row=False` → `fusion_mode = 1`。

即：`fusion_mode = 2` 表示「融合对齐窗口内具有 ≥2 个通道的有效 `ACTIVE` 证据」（允许某参与通道本帧处于恢复去抖 `RECOVERING` 而非字面 `ACTIVE`），正文 `fusion_mode` 定义已同步更新为该精确代码语义（P2-5）。

### 1.4 持续时间积分权重分离（P2-7，`alarm_state_machine.py` 第 69–118、590–676 行）

- `w = compute_step_weights(timestamps, expected_dt_s, max_gap_s)`（第 69 行）：左区间观测步长权重（`w[0] = expected_dt_s`，`w[i] = t[i]-t[i-1]` 仅当 `0 < t[i]-t[i-1] <= max_gap_s + EPS`，非有限时间戳权重 0）。在第二轮后**仅用作物理观测时长分母**（`normal_duration_s`、`fault_duration_s`、`obs_duration_s` 及 `false_alarm_events_per_hour` 分母 `normal_dur`）。
- `w_st = compute_state_interval_weights(timestamps, expected_dt_s, max_gap_s)`（第 89–118 行）：右开区间状态覆盖权重，与 `t[i]` 处 `step` 更新后的状态覆盖区间 `[t[i], t[i+1])` 对齐：`dn = t[i+1]-t[i]` 在 `(0, max_gap_s]` 取 `dn`；`dn > max_gap_s + EPS` 取 `min(expected_dt_s, max_gap_s)`（不把未知空洞积分成状态时长）；`dn <= 0`（非递增）或非有限取 `0.0`；末行取 `expected_dt_s`。
- `slice_events(..., w_st, ...)`（第 646 行传参，第 562 行 `sum(step_weights[i:j+1])`）与 `false_alarm_duration_s` / `point_far_tw_pct`（第 660、676 行）统一使用 `w_st`；`normal_st_dur = sum(w_st[i] for normal)`（第 654 行）作状态加权 FAR 分母。均匀 1 Hz 采样下 `w_st == w` 逐元素相等，因此主实验基线指标不变；非均匀采样下消除了旧口径「把 `[t[i-1], t[i])` 的间隔长度错配给 `t[i]` 更新后的状态」的平移偏差。

### 1.5 未改变的部分

五态结构（`IDLE=0, PENDING=1, ACTIVE=2, RECOVERING=3, HOLD_INVALID=4`）、滞回释放阈值（`enter/1.06` 或 `enter*1.06`）、释放去抖预算 `recovery_s = expected_dt_s`、缺失保持预算 `max_missing_hold_s = 3.0s`、最大间隔因子 `MAX_GAP_FACTOR = 1.5`、校准裕度因子 `CALIB_MARGIN_FACTOR = 1.06`、通道独立计时（无跨通道持续累计器）、方法族内融合（禁止跨 M1–M4 族融合）、Layer 3 规则归因与 S6/S10 `thermal_residual_ambiguous` 不确定归因结论均保持不变。

---

## 2. 交付项二：两个 P1 缺陷修复前后对照

### 2.1 P1-1：`MethodFusion` 在 `ts_ok_row=False` 时的事件号分配与清零缺陷

**修复前代码位置与根因**：首轮 HEAD（`5465db6`）`alarm_state_machine.py` 的 `MethodFusion.step`（旧文件第 344–355 行）：在 `if ts_ok_row:` 分支内部做 `cur_event_id` 的清零/分配，但在 `else:`（`ts_ok_row=False`）分支中仍执行 `alarm = int(ch_alarm_mask != 0)` 与 `event_id = self.cur_event_id if alarm else 0`——既不分配新号，也不清 `cur_event_id`。

**修复后代码位置**：`alarm_state_machine.py` 第 446–455 行（见 1.3 节代码原文），分配与清零与 `ts_ok_row` 完全解耦。`independent_metrics_audit.py` 的 `_fuse_family_stream`（第 382 行起）同步独立实现了该规则（未复用生产代码）。

**调用链**：`simulate_lubrication_diagnosis.py` / 测试脚本逐行调用各通道 `ChannelStateMachine.step` → 汇总 `ch_steps` 调用 `MethodFusion.step` → 输出逐行 `mX_alarm` / `mX_event_id` → `slice_events`（`alarm_state_machine.py` 第 527–587 行，第 551–559 行强校验 `eid == expected_eid`、`alarm=0` 时 `event_id=0`、`alarm=1` 内部连续）→ 若违反不变量直接抛 `ValueError`。

**Repro A 实测对照**（两通道参数 `enter_th=5.0, mode="gt", persist_s=3.0, expected_dt_s=1.0`）：

输入 `(tA, sA, tB, sB)`（`enabled=True, data_valid=True`）：

| 行索引 | `(tA, sA)` | `(tB, sB)` | 各通道 `ts_ok` `[A, B]` | 各通道 `state` `[A, B]` | 修复前 `(alarm, event_id)` | 修复后 `(alarm, event_id)` |
| ---: | --- | --- | --- | --- | --- | --- |
| 0 | `(0.0, 20.0)` | `(0.0, 0.0)` | `[1, 1]` | `[PENDING, IDLE]` | `(0, 0)` | `(0, 0)` |
| 1 | `(1.0, 20.0)` | `(1.0, 0.0)` | `[1, 1]` | `[PENDING, IDLE]` | `(0, 0)` | `(0, 0)` |
| 2 | `(2.0, 20.0)` | `(100.0, 0.0)` | `[1, 1]` | `[PENDING, IDLE]` | `(0, 0)` | `(0, 0)` |
| 3 | `(3.0, 20.0)` | `(3.0, 0.0)` | **`[1, 0]`**（`tB=3 < 100` 回退使 `ts_ok_row=False`） | **`[ACTIVE, IDLE]`**（A 在 `tA=3` 满 3s 确认！） | **`(1, 0)`** | **`(1, 1)`** |

- 修复前：`alarm=[0,0,0,1]`，`event_id=[0,0,0,0]`；调用 `slice_events` **抛出** `ValueError: Non-contiguous or non-monotonic event_id 0 at index 3 (expected 1)`。
- 修复后：`alarm=[0,0,0,1]`，`event_id=[0,0,0,1]`；`slice_events` 正常返回 **1 个事件**（`event_id=1`）。

**Repro B 实测对照**（输入 `(tA, enA, sA, tB, enB, sB)`）：

| 行索引 | `tA` (`enA`) | `tB` (`enB`, `sB`) | `ts_ok` `[A,B]` | `state` `[A,B]` | 通道 A 释放原因 | 修复前 `(alarm, eid)` | 修复后 `(alarm, eid)` |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 0 | 0.0 (`T`) | 0.0 (`T`, 1.0) | `[1,1]` | `[1,0]` | `""` | `(0,0)` | `(0,0)` |
| 1 | 1.0 (`T`) | 1.0 (`T`, 1.0) | `[1,1]` | `[1,0]` | `""` | `(0,0)` | `(0,0)` |
| 2 | 2.0 (`T`) | 2.0 (`T`, 1.0) | `[1,1]` | `[1,0]` | `""` | `(0,0)` | `(0,0)` |
| 3 | 3.0 (`T`) | 3.0 (`T`, 1.0) | `[1,1]` | `[2,0]` | `""` | `(1,1)` | `(1,1)` |
| 4 | 4.0 (**`F`**) | **3.0** (`T`, 1.0) | **`[1,0]`**（`tB` 重复） | `[0,0]` | `regime_exit` | `(0,0)` | `(0,0)` |
| 5 | **4.0** (`T`) | 4.0 (`T`, 20.0) | **`[0,1]`**（`tA` 重复） | `[0,1]` | `""` | `(0,0)` | `(0,0)` |
| 6 | **4.0** (`T`) | 5.0 (`T`, 20.0) | `[0,1]` | `[0,1]` | `""` | `(0,0)` | `(0,0)` |
| 7 | **4.0** (`T`) | 6.0 (`T`, 20.0) | `[0,1]` | `[0,1]` | `""` | `(0,0)` | `(0,0)` |
| 8 | **4.0** (`T`) | 7.0 (`T`, 20.0) | **`[0,1]`**（`ts_ok_row=False`） | **`[0,2]`**（B 满 3s 新确认） | `""` | **`(1,1)`（复用已解除号 1）** | **`(1,2)`（新分配号 2）** |

（第 4 行旧版内部 `cur_event_id` 未清零，残留 `1`；第 8 行 `ts_ok_row=False` 且 `alarm=1` 时直接读出残留 `cur_event_id=1`——尽管第 8 行 `event_id=1` 在单点数值上是正数，但它属于第 3 行已解除的旧事件。）
- 修复前：`event_id=[0,0,0,1,0,0,0,0,1]`；`slice_events` **抛出** `ValueError: Non-contiguous or non-monotonic event_id 1 at index 8 (expected 2)`。
- 修复后：`event_id=[0,0,0,1,0,0,0,0,2]`；`slice_events` 正常切出 **2 个事件**（事件号 `[1, 2]`）。

### 2.2 P1-2：时间戳异常缺乏独立数据失效保护、永久屏蔽 `regime_exit`

**修复前根因**（首轮 HEAD `ChannelStateMachine.step(self, t_raw, enabled, data_valid, score)`，旧文件 C1 段）：`if not ts_ok:` 直接清 `onset_t/recov_start_t` 后 `return` 原 `self.state` 和 `int(self.state in LATCHED_STATES)`，**完全没有单调接收时钟概念、没有数据失效超时预算判定，也不检查 `enabled` 是否已变为 False**——因此只要设备时间戳一直冻结、回退或重复，`ACTIVE` 报警锁存就永久挂起，`enabled=False` 的 `regime_exit` 永远执行不到，`PENDING` 永远卡在状态 1。

**修复后代码位置**：`alarm_state_machine.py` 第 179 行（新增可选参数 `rx_now_s=None`，缺省调用 `time.monotonic()`，内部单调时钟非递减保护见 `_resolve_rx_now`），第 202–241 行（C1 超时保护实现）。独立审计器 `_AuditChannelSM.update`（`independent_metrics_audit.py` 第 221 行）同步实现。

**八类指定场景修复前后逐帧实测对照**（下表全部数值取自 `round2-fix-verification.json` 对基线导出模块与当前模块的真实并行运行结果；参数 `enter_th=5.0`，释放阈值 `5.0/1.06≈4.717`，`persist_s=3.0s`，`data_timeout_s=3.0s`）：

| 场景 | 测试输入序列（先建立初态） | 修复前输出序列关键段 `(state, alarm, dur_s, release_reason)` | 修复后输出序列关键段 `(state, alarm, dur_s, release_reason, data_quality)` |
| --- | --- | --- | --- |
| **1. 重复时间戳连续 20 帧（超预算）** | `t=0,1,2` 建立 `PENDING(dur=2.0)`，`last_fresh_rx=2.0`；随后 20 帧 `t=2.0` 重复，`rx=2.1, 2.3, ..., 5.9`；再恢复 `t=3,4,5,5.99,6` | 20 帧全部为 `(1, 0, 0.0, '')`（永远卡在 `PENDING`，无超时机制） | `rx=2.1..4.9`（前 15 帧，`stale_s<=2.9s`）：`(1, 0, 0.0, '', ts_invalid)`；**`rx=5.1`（第 16 帧，`stale_s=3.1s`）起**：首帧 `(0, 0, 0.0, 'data_invalid_timeout', data_timeout)`，后续超时重复帧 `(0, 0, 0.0, '', data_timeout)` |
| **1b. 重复时间戳 20 帧（短时突发未超时）** | 先在 `t=3.0` 确认 `ACTIVE`，再 20 帧重复 `t=3.0` 但 `rx` 仅 `3.30..3.49`（实际只过 0.19s） | 全部 `(2, 1, 0.0, '')` | 全部 `(2, 1, 0.0, '', ts_invalid)`、`diag_valid=0`，锁存不误释放、融合 `event_id` 保持原值；恢复 `t=4.0` 后回 `data_quality='ok'` |
| **2. 时钟回退连续发生** | `ACTIVE`（`t=3`）后连续输入 `t=2.0, 1.5, 1.0, 0.0, -1.0, -5.0, 2.9`，对应 `rx=3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 6.05` | 7 帧全部 `(2, 1, 0.0, '')`（永久锁存） | 前 6 帧 `(2, 1, 0.0, '', ts_invalid)`；**`rx=6.05`（`stale_s=3.05s`）转为 `(0, 0, 0.0, 'data_invalid_timeout', data_timeout)`** |
| **3. 时间戳 `NaN / Inf`** | `ACTIVE` 后依次输入 `NaN, +Inf, -Inf, None`（`rx=3.1, 3.2, 3.3, 3.4`，未超时），随后恢复 `t=4.0` | 异常帧全部 `(2, 1, 0.0, '')` | 异常帧 `(2, 1, 0.0, '', ts_invalid)`、`diag_valid=0`；恢复 `t=4.0` 后 `(2, 1, 0.0, '', ok)`（本帧非超阈/或按间隔规则处理，锁存不丢） |
| **4. 时间戳冻结且 `enabled=False`** | `ACTIVE`（`t=3.0, rx=3.0`）后持续给 `t=3.0, enabled=False, score=1.0`，`rx` 从 `3.2` 以 0.2s 步长推进至 `6.4` | **全部 17 帧为 `(2, 1, 0.0, '')`——`regime_exit` 被永久屏蔽，直到 `rx=6.4` 仍在报警锁存！** | `rx=3.2..6.0`（`stale_s<=3.0s`）：`(2, 1, 0.0, '', ts_invalid)`；**`rx=6.2`（`stale_s=3.2s`）：`(0, 0, 0.0, 'regime_exit', regime_inactive)`**；`rx=6.4`：`(0, 0, 0.0, '', regime_inactive)` |
| **5. 时间戳冻结且 `score` 低于释放阈值** | `ACTIVE` 后持续给 `t=3.0, enabled=True, score=1.0`（远低于释放阈值 4.717），`rx=3.1..6.3` | 全部 `(2, 1, 0.0, '')`（永久锁死） | 所有帧 **`release_reason` 绝不等于 `'recovered'`**：超预算前 `(2, 1, 0.0, '', ts_invalid)`；**`rx=6.1`（`stale_s=3.1s`）起为 `(0, 0, 0.0, 'data_invalid_timeout', data_timeout)`，`diag_valid=0`** |
| **6. 时间戳冻结且 `data_ok=False`** | `ACTIVE` 后持续给 `t=3.0, enabled=True, data_valid=False, score=None` | 全部 `(2, 1, 0.0, '')` | 超预算前 `(2, 1, 0.0, '', ts_invalid)`；`rx=6.1` 起 `(0, 0, 0.0, 'data_invalid_timeout', data_timeout)`，`diag_valid=0` |
| **7. 本地单调时钟超时（默认时钟与帧数无关）** | 调用 `step(..., rx_now_s=None)` 内部取 `time.monotonic()`；测试中用 mock 序列 `[0,1,2,3,4,5,6.5]` 驱动 | 旧版无单调时钟超时保护 | `t=0,1,2,3` 正常 `ACTIVE`；`monotonic=4.0`（`stale=1`）保持 `ACTIVE, dur=0, R=''`；`monotonic=5.0`（`stale=2`）保持 `ACTIVE, dur=0, R=''`；`monotonic=6.5`（`stale=3.5>3.0`）转 `IDLE, alarm=0, dur=0, R='data_invalid_timeout'` |
| **8. 超时后恢复有效时间戳的状态恢复** | 超时回 `IDLE`（`rx=6.5`）后恢复有效采样 `t=11, 12, 13, 14`（`score=20`）及后续 `t=20,21`（`score=1`） | 旧版从未进入超时 `IDLE`，恢复后一直保持 `ACTIVE`（`dur_s` 直接延续旧链到 `3.0+` 以上） | 超时后已回 `IDLE`；`t=11` 首帧 `(1, 0, 0.0, '')`（`dur=0` 起新链）；`t=12, 13` `(1, 0, 1.0/2.0, '')`（`PENDING`）；**`t=14` 才 `(2, 1, 3.0, '')` 重新确认 `ACTIVE`**；后续低分正常去抖后 `release_reason='recovered'` 回 `IDLE` |

---

## 3. 交付项三：新增边界测试清单与测试结果

新增 **20 项**专项测试全部位于独立新文件 `docs/content/robotics-r11/case/test_r11_r1_redteam_round2.py`。为保护既有测试断言 0 改动，**没有**向 `test_alarm_persistence_r11_r1.py`（硬钉 `Ran 35 tests`）或 `test_case_r11.py`（硬钉 `Ran 10 tests`）添加用例，也**没有**改动 `test68_maintenance_governance.py` 或 `scripts/run_tests.py`。挂载链路为：

`test_r11_r1_redteam_round2.py`（20 项） → `verify_recompute.py` 的 `run_redteam_round2_stage()`（第 114 行起，要求 `testsRun==20` 且 `failures=0, errors=0`、无 skip，并校验旧 35 项与 `test68` 的 SHA-256） → 写入 `case-recompute.json` 的 `stageC_redteamRound2Regression`（第 256 行）并纳入 `verify_recompute.py` 退出码 → `test68` P7 在 117 套正式 CI 回归中子进程执行 `verify_recompute.py` 并要求退出码 0 → 新 20 项自动随正式 117 套 CI 强制执行。

### 3.1 20 项测试方法清单与断言矩阵

| # | 测试类.方法名 | 主要覆盖点 | 显式/辅助断言字段覆盖 |
| ---: | --- | --- | --- |
| 1 | `TestMethodFusionEventIdRedTeamR2.test_repro_A_alarm1_must_have_valid_event_id_when_ts_ok_row_false` | Repro A 回归：`ts_ok_row=False` 行 `alarm=1` 必带正 `event_id` | `alarm, event_id` + 切分成功 |
| 2 | `TestMethodFusionEventIdRedTeamR2.test_repro_B_released_event_id_cleared_and_never_reused_on_ts_row_not_ok` | Repro B 回归：已解除号清零不复用、严格递增 | `alarm, event_id` + 切分成功 |
| 3 | `TestMethodFusionEventIdRedTeamR2.test_independent_audit_fusion_event_id_parity_on_repros` | 独立审计融合器与生产在 Repro 及随机序列一致性 | `alarm, event_id`（生产 vs 独立审计对比） |
| 4 | `TestMethodFusionEventIdRedTeamR2.test_event_lifecycle_retrigger_recovery_and_nonmonotonic_property` | **属性测试**（多组随机种子 × 120 步含回退/NaN/Inf 与使能切换）：事件 ID 单调、无复用、`retrigger`/恢复/重报警生命周期 | `alarm, event_id, dur_s`（含非单调行 `dur_s=0`） |
| 5 | `TestMethodFusionEventIdRedTeamR2.test_family_isolation_no_shared_accumulators_or_fusion` | 跨通道交替越限不超 3s 不确认；跨方法族（M3/M4 模拟族）独立实例不共享累计器与状态 | `dur_s, alarm, state, ch_alarm_mask` |
| 6 | `TestTimestampAnomalyInvalidationP12.test_p12_01_duplicate_timestamps_20_consecutive_frames` | 重复时间戳连续 20 帧（预算内保持 + 超预算 `data_invalid_timeout`） | **`alarm, event_id, dur_s, release_reason`**（含融合层） |
| 7 | `TestTimestampAnomalyInvalidationP12.test_p12_02_clock_rollback_continuous_occurrence` | 时钟回退连续发生跨超时阈值 | **`alarm, event_id, dur_s, release_reason`** |
| 8 | `TestTimestampAnomalyInvalidationP12.test_p12_03_timestamp_nan_inf_never_progress` | `NaN / +Inf / -Inf` 等非有限时间戳不推进 `dur_s` | **`alarm, event_id, dur_s, release_reason`** |
| 9 | `TestTimestampAnomalyInvalidationP12.test_p12_04_timestamp_frozen_enabled_false` | 时间戳冻结且 `enabled=False`：超时触发 `regime_exit` 而非 `recovered` | **`alarm, event_id, dur_s, release_reason`** |
| 10 | `TestTimestampAnomalyInvalidationP12.test_p12_05_timestamp_frozen_below_release_score_never_reports_recovered` | 时间戳冻结且低分：绝不误报 `recovered` | **`alarm, event_id, dur_s, release_reason`** |
| 11 | `TestTimestampAnomalyInvalidationP12.test_p12_06_timestamp_frozen_data_invalid` | 时间戳冻结且 `data_ok=False`：走 `data_invalid_timeout` | **`alarm, event_id, dur_s, release_reason`** |
| 12 | `TestTimestampAnomalyInvalidationP12.test_p12_07_local_monotonic_clock_timeout_frame_count_independence_and_default_clock` | 本地单调时钟超时：帧数无关性、调用方 `rx_now_s` 回退钳制、缺省 `time.monotonic()` 路径（本轮已在 Part A/B/C 全部补强显式四字段断言） | **`alarm, event_id, dur_s, release_reason`**（方法体内每行显式断言） |
| 13 | `TestTimestampAnomalyInvalidationP12.test_p12_08_recovery_after_valid_timestamps_clean_state_no_inherited_duration` | 恢复有效时间戳后 `dur_s` 从 0 重新积累、新事件新 ID、不继承失效前持续时长 | **`alarm, event_id, dur_s, release_reason`** |
| 14 | `TestMissingAndHysteresisBoundaryMatrix.test_missing_samples_in_all_five_states` | 缺失样本在 `IDLE/PENDING/ACTIVE/RECOVERING/HOLD_INVALID` 五态下的转换（含连续、间歇缺失与 3.0s 保持边界） | `alarm, event_id, dur_s, release_reason` |
| 15 | `TestMissingAndHysteresisBoundaryMatrix.test_hold_invalid_recovery_duration_anchor_does_not_inherit_pre_missing_dur` | `HOLD_INVALID` 恢复采样后锚点不继承缺失前持续时长 | `alarm, dur_s, release_reason` |
| 16 | `TestMissingAndHysteresisBoundaryMatrix.test_exact_3s_and_exact_1p5x_expected_dt_boundaries` | 恰好 `3.0s` 确认边界、`dt` 恰好等于与略大于 `1.5 × expected_dt_s` 边界 | `alarm, dur_s, release_reason` |
| 17 | `TestNonUniformIntegrationP27.test_redteam_nonuniform_cases_exact_aligned_durations` | P2-7 非均匀采样精确时长算例（2.5s、1.0s、0.5s 等） | 指标 `duration_s / false_alarm_duration_s / normal_duration_s` 精确值 |
| 18 | `TestNonUniformIntegrationP27.test_nonuniform_integration_property_and_event_reconciliation` | 非均匀积分属性测试：事件积分与逐点 `w_st` 掩码对账、超 gap 空洞不计点亮时长 | 积分时长守恒与事件一致性属性 |
| 19 | `TestIndependentAuditAndGovernanceR2.test_audit_channel_c1_timeout_parity_and_ast_independence` | 独立审计 C1 超时一致性 + AST 静态隔离验证 | 审计器 `dur_s/alarm` 一致性与 import 黑名单 |
| 20 | `TestIndependentAuditAndGovernanceR2.test_frozen_legacy_tests_and_registry_zero_byte_change` | 治理钉：旧 35 项、`test_case_r11.py`、`test68`、`run_tests.py` 精确 SHA-256 | 4 份文件 SHA-256 与基线完全一致 |

> 用户要求的「P1-2 所有情况均检查 `alarm`、`event_id`、`dur_s` 和 `release_reason`」：P1-2 的 8 个测试方法（编号 6–13）现已全部在测试代码中直接/逐行同时断言这四个字段（本轮补强了 `test_p12_07` 的 Part A/B/C 显式断言，测试总数仍为 20 不变）。

### 3.2 新增测试及原测试实测结果（本地）

| 套件 | 结果 | 耗时 | 日志路径（`docs/content/robotics-r11/r11-r1/evidence/`） |
| --- | --- | --- | --- |
| 新增第二轮 20 项测试 | `Ran 20 tests in 0.078s` — **OK**（退出码 0） | 0.078s | `round2-redteam-tests.txt` |
| 首轮 35 项测试（SHA 未变） | `Ran 35 tests in 40.230s` — **OK**（35/35 PASS） | 40.230s | `r11-r1-tests-round2-rerun.txt` |
| 原始案例 10 项测试（SHA 未变） | `Ran 10 tests in 26.281s` — **OK**（10/10 PASS） | 26.281s | `case-tests-round2-rerun.txt` |

---

## 4. 交付项四：旧实验数据与新版本逐点差异

**结论：原有实验基线 100% 零差异，未发生任何实验指标变化，因此未触发「实验结果变化须停止并解释」的停止条件，也没有覆盖任何历史或首轮实验基线文件。**

### 4.1 实验产物与首轮 HEAD 逐字节对比（`git show HEAD:<path>` 实测）

| 文件（相对 `docs/content/robotics-r11/case/`） | 字节数 | 与首轮 HEAD 字节比较 | SHA-256 |
| --- | ---: | --- | --- |
| `pointwise_alarms_1hz.csv.gz`（33,000 行 × 126 列逐点证据） | 4,218,873 | **完全一致（连 gzip 压缩字节都相同）** | `c562d0594de3700f9d137ae2a3cc6ae256ad95106a2cbaabd7872a9847a7e2ea` |
| `results_summary.json` | 与 HEAD 相同 | **完全一致** | 同 HEAD |
| `results_summary.csv`（44 行聚合） | 与 HEAD 相同 | **完全一致** | 同 HEAD |
| `results_per_seed.csv`（220 行逐种子方法） | 与 HEAD 相同 | **完全一致** | 同 HEAD |
| `alarm_events_1hz.csv`（152 条事件记录） | 与 HEAD 相同 | **完全一致** | 同 HEAD |
| `fig1_lubrication_comparison.svg`、`fig2_sampling_tradeoff.svg`、`fig3_false_alarm_boundary.svg` | 与 HEAD 相同 | **全部 3 张 SVG 完全一致** | 同 HEAD |

- 以上逐字节相同结论已写入机器可读证据 `evidence/round2-fix-verification.json` 的 `experimentBaselineArtifactsByteIdenticalToHead`（8 项全部 `byteIdenticalToHead: true`）。
- **独立复算器落盘结果 `r11-r1/evidence/independent-metrics-audit.json` 重跑后与首轮 HEAD 0 字节差异**：说明 33,000 行逐点上的所有通道状态、`dur_s`、融合报警、`event_id`、融合模式、归因标签与全部工程指标均未发生任何变化。
- **`r11-r1/evidence/case-recompute.json` 差异**：相比首轮 HEAD **仅新增 `stageC_redteamRound2Regression` 字段**（12 行 JSON），原有 Stage A、Stage B、Stage H 数值 0 差异；`phase="Content-R11-R1"`、`schemaVersion=3` 保持不变。

### 4.2 为什么第二轮代码修复没有改变 S1–S11 实验结果（物理与代码机理说明）

1. **S1–S11 仿真时间戳链严格单调且采样间隔固定**：正常仿真网格 `dt = expected_dt_s`（远小于 `1.5 * expected_dt_s` 跳变阈值），无重复/回退/NaN 时间戳注入（S6 的 8% 缺失是传感器数据缺失 `data_valid=False` 而采样时间戳仍严格递增）。因此仿真主流程不进入 `ts_ok=False` 的 C1 超时分支，P1-2 的超时保护不改变这些正常时间戳序列的状态转移。
2. **均匀网格下 `w_st == w`**：在 `dt <= max_gap_s` 的均匀采样网格上，`compute_state_interval_weights` 与 `compute_step_weights` 逐元素相等，故事件 `duration_s`、`false_alarm_duration_s` 与正常时长分母完全一致。
3. **1 Hz 均匀采样主实验未触发 P1-1 的异常行融合缺陷**：在 S1–S11 各方法的正常采样行上，`ts_ok_row` 为真时首轮 `cur_event_id` 逻辑本来就正确执行；首轮 152 条事件台账本身满足 `event_id` 不变量，独立复算首轮也是 `mismatches=0`，因此 P1-1 修复只修正了对抗性的 `ts_ok_row=False` 边界行，不改变正常行的事件切分。

### 4.3 历史 R11-R 冻结证据与线上证据保留情况

- `docs/content/robotics-r11/r11-r1/history_r11_r/` 下 **16 个归档文件**与 `archive_manifest.json`（`sourceCommit = 86b1984fc8876682794f7adc3aae9a389ee6f9b6`）**全部 0 字节改动**，SHA-256 逐个匹配（`archive_manifest` 校验 True，`verify_recompute.py` Stage H 通过）。
- 线上 8 个 R11-R 冻结文件（`R11_CONTENT_REPORT.md`、`baseline.json` 与 6 个历史 `evidence/*.json`）以及历史 `docs/content/robotics-r11/evidence/case-recompute.json`（保持 `phase="Content-R11-R"`）**全部 0 字节改动**（Stage H `online_frozen_r11_r_reports_baselines_evidence_unchanged=True`）。
- `docs/content/robotics-r11/search-eval-r11.json` 冻结搜索评测文件 SHA-256 保持 `51c69835d60af6fd2cb81246d81ce894becb460c7be6e42a689b2e1937cbfa5b` 未变。
- 唯一涉及历史统计数字的文字改动是 `r11-r1/STAGE_A_AUDIT_REPORT.md` 中本阶段（R11-R1）审计报告自身的誊写笔误勘误（`3→2`、`5/55.6%→4/44.4%`），已附透明勘误注记，明确原始 JSON `stage-a-audit-reproductions.json` 与 R11-R 冻结报告未改。

---

## 5. 交付项五：冻结阈值及种子一致性证明

### 5.1 种子隔离与测试集零参与校准证明

| 证据项 | 实测值 / 代码位置 | 验证结论 |
| --- | --- | --- |
| 训练种子 `TRAIN_SEEDS` | `[10001, 10002]`（`simulate_lubrication_diagnosis.py` 第 50 行 AST 提取） | 与首轮及 R11-R 完全一致 |
| 校准种子 `CALIB_SEEDS` | `[20001, 20002]`（第 51 行） | 与首轮及 R11-R 完全一致 |
| 测试种子 `TEST_SEEDS` | `[30001, 30002, 30003, 30004, 30005]`（第 52 行） | 5 个独立测试种子原封不动全部纳入 |
| 三集合交集 | `trainCalibTestDisjoint = True`（两两交集均为空集） | 训练、校准、测试种子完全隔离 |
| 校准/拟合调用链 | `fit_and_calibrate_models(train_scenarios, calib_scenarios, ...)`（第 441–449 行定义），全部 5 处调用（第 1492、1523、1536、1540、1544 行）实参均仅为 `train_*` 与 `calib_*`（如 `train_1hz, calib_1hz`），测试列表在 `test_latents` / `smp` 中单独构建用于前向评估 | **测试集从未进入参数拟合或阈值校准** |
| 仿真源码改动 | `simulate_lubrication_diagnosis.py` 未出现在本分支改动列表中（相对基线 0 字节改动） | 种子、数据生成与校准代码逻辑零改动 |

### 5.2 冻结阈值与持续参数未放宽证明

- **冻结阈值完全一致**：`results_summary.json` 中的 `frozenThresholds1Hz` 与 `history_r11_r/results_summary.json`（R11-R 冻结归档）中的 `frozenThresholds1Hz` 经 JSON 深度比对 **`frozenThresholds1HzEqualToR11R = True`**（即阈值与 R11-R 冻结校准值完全相等，不仅未放宽，而是字面完全相同）。测试集阈值参与调优为 `False`。
- **持续与滞回参数不变**：`persist_s = 3.0s` 未变；校准裕度因子 `CALIB_MARGIN_FACTOR = 1.06`（与旧模块 `asm_old.CALIB_MARGIN_FACTOR` 相等，`marginFactorUnchanged=True`）；释放阈值比 `1.06`（`enter/1.06`）未变；释放去抖时间预算 `recovery_s = expected_dt_s` 未变；最大采样间隔因子 `MAX_GAP_FACTOR = 1.5`（`max_gap_s = 1.5 * expected_dt_s`）未变；缺失保持预算 `max_hold_s = persist_s = 3.0s`（代码属性名 `self.max_hold_s`，见第 144 行）未变。
- **新增参数的性质**：新增的 `data_timeout_s` 默认值取 `persist_s = 3.0s`（`alarm_state_machine.py` 初始化参数），它**不是报警触发或释放的物理阈值**，而是数据链路失效后的超时保护预算（防止坏时间戳永久挂死报警），且严格判据为 `>`（恰好在 3.0s 预算上仍按预算内保持，超过 3.0s 才触发失效保护）。

### 5.3 受保护测试与治理文件 0 字节改动证明（SHA-256 实测）

| 文件（仓库相对路径） | 实测 SHA-256 | 与首轮 HEAD 关系 |
| --- | --- | --- |
| `docs/content/robotics-r11/case/test_alarm_persistence_r11_r1.py` | `27e8cb3c6562668cbe05a6f3cc5ad00b9cc23898104a622855f1f2e447d562f5` | **0 字节改动（35 项原断言未动）** |
| `docs/content/robotics-r11/case/test_case_r11.py` | `37ddd7ea92090b72dfa4e48eddeee96f6a47a0d19d015eb15a3226238d657149` | **0 字节改动（10 项原断言未动）** |
| `scripts/run_tests.py` | `f9126c14e404b8d2b1b6fc66738afff8cb7b060f6cdd3883689d4f5ffbf2cd42` | **0 字节改动（保持 117 套注册表与四分片 30+29+28+30）** |
| `tests/test68_maintenance_governance.py` | `369c797973ccbae80f9d492b14c9c5abf55202fb52ea1b2a2c764c93f257f458` | **0 字节改动（188 项治理检查断言未动）** |
| `docs/content/robotics-r11/search-eval-r11.json` | `51c69835d60af6fd2cb81246d81ce894becb460c7be6e42a689b2e1937cbfa5b` | **0 字节改动** |

以上哈希同时由 `test_r11_r1_redteam_round2.py` 的 `EXPECTED_SHA256`（`test_frozen_legacy_tests_and_registry_zero_byte_change`）和 `verify_recompute.py` Stage C 双重钉死。

---

## 6. 交付项六：独立复算结果

### 6.1 独立性保证（不依赖仿真/生产状态机源码）

`independent_metrics_audit.py` 仅使用标准库与数学计算独立实现全部规则，AST 静态扫描确认没有 import `simulate_lubrication_diagnosis`、`alarm_state_machine`、`state_machine_selfcheck` 或 `test_alarm_persistence_r11_r1`（由 `test_audit_channel_c1_timeout_parity_and_ast_independence` 实跑断言通过）。

本轮同步更新的独立实现位置：
- `_AuditChannelSM.update`（`independent_metrics_audit.py:221`）：独立实现 P1-2 单调时钟超时、C1 清锚点与 `data_quality/diag_valid` 输出（接口 `update(self, t_raw, enabled, data_valid, score, rx_now_s=None)`）；
- `_fuse_family_stream`（第 382 行）：独立实现 P1-1 融合事件号分配/清零与 `ts_ok_row` 解耦；
- `_state_cover_weights`（第 496 行）与 `_step_weights`（第 479 行）：独立实现 P2-7 `w_st` 与 `w` 分离；
- `_slice_and_metrics`（第 547 行）：独立切分事件并计算 `duration_s`、`false_alarm_duration_s`、事件频率、延迟、MDR 与归因/不确定归因指标；
- 对外入口 `audit_pointwise_evidence(case_dir=...)`（第 1113 行）。

### 6.2 逐点证据核对范围与实测复算结论

`python docs/content/robotics-r11/case/verify_recompute.py` 完整运行 **exit code = 0**，末尾输出 **`CASE_R11_R1_VERIFY: PASS`**（日志：`r11-r1/evidence/verify-recompute-round2.txt`）：

| 阶段 | 核对对象与指标 | 实测结果 |
| --- | --- | --- |
| **Stage A** | 内存全量重跑 S1–S11 所有场景（3 档采样率、消融、5 测试种子）与磁盘 `results_summary.json` 深度比对 + 18 项契约检查 | `ok=True`，`exact_json_recompute_match=True`，**18/18 检查全部 True**（含种子隔离、`persist=3s` 与 `margin=1.06` 未变、S1–S3 M4 零误报、S9 五种子完整统计、S6/S10 不确定归因、S8 诚实反例未检出） |
| **Stage B** | 从原始传感器列独立重算全部点级报警状态、通道 `dur_s`、通道状态码、融合报警状态与掩码、事件切分与起止时间、S9 每小时误报频率与积分时长、漏检与检测/确认延迟、故障归因与不确定归因，核对逐点 CSV、逐种子指标、聚合指标和事件 CSV | `rows=33000`、`per_seed=220`、`agg=44`、`events_csv=152`、**`mismatches=0`（0 偏差）** |
| **Stage C（本轮新增）** | 独立子进程跑 20 项第二轮红队测试 + 校验旧 35 项与 `test68` 的 SHA-256 未变 | `stageC_redteamRound2Regression.ok=True`，3 项检查全 PASS，`Ran 20 tests, failures=0, errors=0` |
| **Stage H** | 16 个 `history_r11_r` 归档 SHA-256、线上 8 个 R11-R 冻结文件、`search-eval-r11.json`、`test_case_r11.py`、`run_tests.py` 注册表、历史 `case-recompute.json` | `ok=True`，6/6 检查全 True |

另外，首轮的 14 项故障注入测试（篡改逐点状态、`dur_s`、事件号、阈值、误报频率、归因、混入训练种子等）在首轮 35 项测试复跑中全部继续通过（`Ran 35 tests OK`），证明审计器在第二轮改动后依然能拦截一切数据篡改，且未篡改对照 `ok=True`。

---

## 7. 交付项七：117 套正式测试与跨浏览器 CI（本地验证证据与 CI 验收口径）

### 7.1 本地已完成的实测门禁结果（全部真实执行）

| 门禁项 | 本地实测结果 | 证据 |
| --- | --- | --- |
| 正式治理套件 `tests/test68_maintenance_governance.py` | **本地全量实测 `共 188 项，PASS 188，FAIL 0`（退出码 0）**：P1–P4 治理/冻结/种子/归因检查全 PASS，P5 子进程实跑原 10 项（`Ran 10 tests OK`）、P6 子进程实跑 35 项（`Ran 35 tests OK`）、P7 子进程实跑含 Stage C 的 `verify_recompute.py`（输出 `Ran 20 tests, failures=0, errors=0` 与 `CASE_R11_R1_VERIFY: PASS`） | `evidence/test68-governance-round2.txt` |
| 元数据与阅读时长 `test18` | **18/18 PASS**（`readingMinutes=31` 与 `app.js` 实算一致，150/150 文章一致） | `run_tests.py` 定向运行结果 |
| 静态文章页与 390px 窄屏 `static-posts-seo` | **60/60 PASS**（含 S5.2 390px 全部 150 篇静态页无横向溢出） | `run_tests.py` 定向运行结果 |
| 性能与可访问性 320px `performance-accessibility` | **59/59 PASS**（含 V2.2 320px 无文档横向溢出） | `run_tests.py` 定向运行结果 |
| 三套件官方运行器汇总 | `PASS 3 / FAIL 0 / SKIP 0 / BLOCKED 0`（`python scripts/run_tests.py --only test18 static-posts-seo performance-accessibility --skip-syntax --workers 1`） | 本轮预检 JSON 记录 |
| 统一内容审计 `python scripts/content_audit.py --ci` | **`SUMMARY: PASS (areas=10 blockers=0 warnings=157 manualReviews=4)`**（`blockers=0`；`warnings=157` 与首轮基线相同；首屏 JS `607397 / 640000` B，余量 `32603` B） | 本地命令输出 |
| 内容构建一致性 `python scripts/build_content.py --check` | **PASS** | 本地命令输出 |
| SW 与资源预算 | `js/data.js`（80,632 B）0 字节改动，资产摘要不变；`CACHE_VERSION = '2026-12-28-2'` 保持不变（无需升版）；`sw.js`、`docs/maintenance/m4c-governance/sw-baseline.json`、`data/content-links.json`（739,087 B）、`sitemap.xml`、`feed.xml` 均 0 diff；`data/search-index.json` 精确保持基线字节预算内配平 | `git diff` 与构建同步检查 |

### 7.2 远程 CI 验收工作流矩阵（最终 head SHA 必须全部实测 `success`）

正式 117 套全量与三浏览器测试**必须由最终 head 提交在 GitHub Actions 上实际运行通过**，本地定向复验不替代远程全量验收。需同时核验的 workflow 与 job（push 到 `fix/r11-alarm-persistence` 与 `pull_request`（PR #85）两侧事件）：

| 工作流文件 | 必须 `success` 的 Job | 覆盖内容 |
| --- | --- | --- |
| `.github/workflows/tests.yml` | `test shard 0`、`test shard 1`、`test shard 2`、`test shard 3`（30+29+28+30 = **117 套**）与汇总 job **`node-22 / python-3.12`** | 全部 117 套正式测试四分片；`test68`（内含 P7 执行含 Stage C 的 `verify_recompute.py`）在所属分片实跑 |
| `.github/workflows/cross-browser.yml` | **`cross-browser (chromium)`、`cross-browser (firefox)`、`cross-browser (webkit)`**（push 非 main 与 PR 两侧） | Chromium、Firefox、WebKit 三引擎交叉浏览器测试 |
| `.github/workflows/content-gate.yml` | **`content / python-3.12`** | 内容审计（0 BLOCKER）、冻结证据与搜索评测门禁、资源预算、SW 治理、Pages 发布边界 |

- **核验方式**：以最终 40 位 head SHA 调用 GitHub API `repos/EricZhao666/blog/commits/<SHA>/check-runs` 及 `gh pr checks 85`，逐项确认所有上述 job 的 `conclusion == success` 且 `head_sha` 与最终 head SHA 完全一致。
- **诚实声明**：若最终 SHA 的任何必需 CI job 失败或仍在运行，本任务不得宣称 117 套或跨浏览器 CI 已验收通过。由于报告自引用其所在 commit 的 SHA 会改变 commit SHA，最终 head SHA 对应的 CI run ID、job 链接与实测结论统一记录在 PR #85 正文与本任务的最终交付回复中。

---

## 8. 交付项八：最终验收结论与边界声明

### 8.1 用户第二轮修复 8 项交付/验收要求对照

| # | 要求 | 状态 | 依据 |
| ---: | --- | --- | --- |
| 1 | 状态机设计变更说明（先设计评审后改代码） | **已完成（本地证据齐备）** | `REDTEAM_ROUND2_DESIGN_REVIEW.md` 先行编写并自检；本报告第 1 节及 `ALARM_STATE_MACHINE_DESIGN.md` 附录 A 完整给出四概念分离、真值表与代码位置 |
| 2 | 两个 P1 缺陷修复前后对照 | **已完成（实测数据支撑）** | 本报告第 2 节及 `evidence/round2-fix-verification.json`：Repro A/B 旧版抛 `ValueError`、新版严格递增切分成功；P1-2 八类场景逐帧旧/新输出对照（含 `regime_exit` 不再被永久屏蔽、绝不伪报 `recovered`） |
| 3 | 新增边界测试清单（指定场景全含、同时断言四字段） | **已完成（20/20 PASS）** | 本报告第 3 节；`test_r11_r1_redteam_round2.py` 20 项全过（0.078s）；P1-2 的 8 个测试方法全部直接断言 `alarm/event_id/dur_s/release_reason`；旧 35 项与 10 项 0 字节改动复跑全过 |
| 4 | 旧实验数据与新版本逐点差异 | **已完成（基线 0 差异）** | 33,000 行 × 126 列逐点文件及全部实验 CSV/JSON/SVG 与 HEAD **0 字节差异**（未触发实验变化停止条件）；`independent-metrics-audit.json` 0 差异；`case-recompute.json` 仅多 Stage C 字段 |
| 5 | 冻结阈值及种子一致性证明 | **已完成** | 种子 AST 提取值与互不相交断言、`fit_and_calibrate_models` 5 处调用仅收 TRAIN/CALIB、`frozenThresholds1Hz` 与 R11-R 归档完全相等、`CALIB_MARGIN_FACTOR=1.06`/`persist_s=3.0` 未变、测试与 `run_tests.py` SHA 钉死 |
| 6 | 独立复算结果 | **已完成（mismatches=0）** | `verify_recompute.py` exit=0，`CASE_R11_R1_VERIFY: PASS`；独立审计器保持 AST 零依赖，独立实现 P1-1/P1-2/P2-7；Stage A/B/C/H 全 PASS |
| 7 | 117 套正式测试和跨浏览器 CI | **本地门禁已实测；远程全量以最终 head SHA 的 GitHub Actions 实测为准** | 本地 `test68` **188/188 PASS**、`test18` 18/18、`static-posts-seo` 60/60、`performance-accessibility` 59/59、内容审计 `blockers=0`；远程 push/PR 双侧 117 套四分片、三引擎、`content-gate` 的最终 run ID 与结论随 PR body 与最终交付给出（未通过项绝不标 PASS） |
| 8 | 最终 PR SHA 与明确验收结论 | **在 PR body 与交付总结给出最终完整 SHA** | PR #85 保持开启等待人工审核，不合并 `main`；报告不自引用自身 commit SHA |

### 8.2 P2 七项治理落点核对

| P2 编号 | 问题 | 修正后口径 | 落点文件 |
| --- | --- | --- | --- |
| P2-1 | `span_s<=1.0s` 由 6 降为 0 的错误描述 | **由 6 降为 1**（残余为种子 30001 `t=[393,394]`、`span_s=1.0s`、`duration_s=2.0s`；`span_s=0` 为 4→0） | `FIVE_SEED_EXPERIMENT_REPORT.md` 5.3/5.4 节、`R11_R1_SUMMARY.md`、`BEFORE_AFTER_DIFF_REPORT.md`（修正 L121 旧「span_s 均 ≥7s」误句）、综合案例正文 |
| P2-2 | 历史 R11-R 0 跨度写成「5 个、55.6%」（30002 行写 3） | **4 个、44.4%**；30002 行 `3→2`（原始 JSON `zeroSpanEpisodeCount=[2,2,0,0,0]` 本就正确，附勘误注记） | `STAGE_A_AUDIT_REPORT.md` L250/L254/L256 |
| P2-3 | 70s 误报点亮中非超阈保持占比未披露 | 披露 `70s` 中 `32s` 超阈、**`38s` 非超阈保持**，逐种子分解 `[3,24,0,5,0]` 与 `[5,27,0,6,0]`，解释 FAR `0.73%→2.33%` 与 ev/h `10.8→8.4/h` 背离 | `FIVE_SEED_EXPERIMENT_REPORT.md` 5.4.1、`R11_R1_SUMMARY.md`、正文 |
| P2-4 | 26s 事件合并现象未充分披露 | 披露 30002 `event_id=2` `t=[324,349]`（`span_s=25s, duration_s=26s`）桥接 R11-R 三簇（1s/1s/5s），内部 15s 超阈 + 11s 保持，滞回去抖自然桥接非硬合并未放宽阈值但拉长单次点亮 | `FIVE_SEED_EXPERIMENT_REPORT.md` 5.4.2、`R11_R1_SUMMARY.md`、正文 |
| P2-5 | `fusion_mode=2` 正文定义与代码语义不完全一致 | 明确窗口内 `last_active_valid_t` 有效证据计数 ≥2 且 `ts_ok_row=True` 记 `2`（允许通道本帧处于 `RECOVERING`）；`ts_ok_row=False` 有报警记 `1` | `ALARM_STATE_MACHINE_DESIGN.md`、`BEFORE_AFTER_DIFF_REPORT.md`、正文 |
| P2-6 | CSV `seed` 字段含义易被误读为独立种子序号 | 明确为派生种子 `s*100 + sc_idx`（`simulate_lubrication_diagnosis.py:1503`），S9 `sc_idx=8`，基础种子 `seed//100` | `FIVE_SEED_EXPERIMENT_REPORT.md` 5.4.4、正文 |
| P2-7 | 非均匀采样积分权重与状态区间未对齐 | `duration_s` 与 `false_alarm_duration_s` 分子改用 `w_st`（`compute_state_interval_weights`），`normal_duration_s` 分母保持 `w`，新增专项测试 | `alarm_state_machine.py`、`independent_metrics_audit.py`、`test_r11_r1_redteam_round2.py`、本报告 1.4 节与设计文档 7.1 节 |

### 8.3 工程与治理边界声明

1. 所有改动只在隔离 worktree 的分支 `fix/r11-alarm-persistence` 中提交并推送至同名远端分支；**不修改 `main`、不直推 `main`、不自动合并 PR #85**，仅提交独立 PR 更新等待人工审核。
2. 在全部验收完成前，**不启动 R12 或 M5E**。
3. 实验性质仍为合成物理信息仿真（synthetic simulation），未引入任何真实企业数据，未访问任何其他工业项目目录。
4. S6（传感器漂移）与 S10（真实轴瓦摩擦发热）的 M4 不确定归因结论完整保留（`thermal_residual_ambiguous`，5 种子不确定比例 `100%`、精确归因 `0%`，通用异常报警仍 `5/5` 检出）；S8 耦合抵消反例保持 `0/5` 未检出结论。S9 误报的 FAR 与积分时长上升代价如实披露，不以单一 `ev/h` 下降掩盖。
