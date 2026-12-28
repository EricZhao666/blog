# Content-R11-R1 报警状态机设计文档（ALARM_STATE_MACHINE_DESIGN）

- 阶段：Content-R11-R1 阶段 B（状态机重定义），先于仿真主脚本接入与实验重跑冻结。
- 上游依据：`STAGE_A_AUDIT_REPORT.md`（阶段 A 只读审计，缺陷 A/B 及扩展缺陷 C1–C8 的最小复现与调用链）。
- 历史边界：PR #84（`Content-R11-R`，merge commit `86b1984fc8876682794f7adc3aae9a389ee6f9b6`）的原始报告、基线、`evidence/*.json` 全部作为历史版本原样保留，并在 `history_r11_r/` 有字节级归档与 SHA-256 清单；本阶段所有新证据写入 `docs/content/robotics-r11/r11-r1/`。
- 数据与调参纪律：
  - 固定 `TRAIN_SEEDS = [10001, 10002]`、`CALIB_SEEDS = [20001, 20002]`、`TEST_SEEDS = [30001, 30002, 30003, 30004, 30005]`，切分不变。
  - 进入阈值仍完全来自原 `fit_and_calibrate_models`（TRAIN 拟合 + CALIB 99.5% 分位 × `1.06` 校准裕度及原物理下限），**一个数值都不改**。
  - 状态机的全部时间/滞回/缺失参数只取自**原代码既有常数**（`PERSIST_DURATION_S = 3.0`、校准裕度因子 `CALIB_MARGIN_FACTOR = 1.06`）、**物理采样周期 `1/fs`** 与**奈奎斯特半间隔容差 `1.5`**；**不新增任何经验系数，也不使用测试集调节任何参数**。
  - 纯合成物理近似仿真，不访问任何外部工业项目目录，不引入任何真实企业数据。

---

## 1. 总体三层解耦架构

报警链路严格拆成三个可独立审计的层次，禁止跨层共享计时器：

1. **第一层：单通道异常检测与持续状态机（Layer 1 — Channel Detection & Persistence）**
   - 每个参与诊断的物理/残差通道拥有**独立的状态实例、连续越限起点 `onset_t`、恢复计时起点 `recov_start_t`、最近有效观测时刻 `last_valid_t` 与高水位时钟 `last_t`**。
   - 通道必须在本通道内连续满足“已启用 + 数据有效 + 时间戳严格递增且间隔合规 + 当前越限”的真实时间跨度 `>= 3.0s` 才能进入确认锁存态。
2. **第二层：多变量综合异常判断（Layer 2 — Multivariate Alarm Fusion）**
   - 只允许**同一方法族内部**的通道状态进行逻辑融合（M1 族内 4 通道、M3 族内 3 通道、M4 族内 3 通道；M2 本身只有一个多维 Mahalanobis T² EWMA 统计通道，因此 M2 不存在跨通道拼接，仍经过同一状态机获得时间戳/缺失/滞回保护）。
   - 绝不跨 M1/M2/M3/M4 之间融合报警状态。
   - 融合只做**已各自完成时间持续确认的通道报警状态**的“或”（OR），融合层**没有任何持续时间累加器**，因此物理上不可能把两个通道的 `dur_s` 相加或拼接。
   - 每次融合报警从非锁存转为锁存时分配单调递增的新 `event_id`（从 1 开始），完全解除（全部通道脱离锁存）后 `event_id` 归零；下一次再触发分配新的 `event_id`。事件**绝不因 `fault_active` 边界被人为切开**。
3. **第三层：故障归因（Layer 3 — Fault Attribution with Uncertainty）**
   - 归因与报警确认解耦：通用异常报警是否成立只取决于第一、二层，**绝不依赖能否给出确定归因**。
   - 证据不足或多物理机制不可区分时输出带 `_ambiguous` 后缀的不确定标签；**保留 S6（热电偶漂移）与 S10（真实轴瓦发热）在单测温通道下不可可靠区分的结论**（两者均输出 `thermal_residual_ambiguous`）。
   - 通用异常报警状态下，如果所有锁存通道暂时处于滞回恢复尾段或缺失保持段（当前无 `ACTIVE` 通道），沿用本事件最近一次有效 `ACTIVE` 证据归因（`last_ev_attr`），事件完全解除后清空。

---

## 2. 第一层：通道注册表与信号定义

### 2.1 `enabled`（工况使能）与 `data_valid`（数据有效）严格区分

阶段 A 表明“缺失”与“工况不运行”混为一谈会制造假保持。本设计将两者彻底分开：

- **`enabled = False`（工况保护/通道退出，regime guard）**：如停机 `rpm <= 10` 时的低流量/低油压通道，或流量 `<= 1.0` 时的阻力比残差通道。该通道在当前工况下**本来就不参与异常判定**（基线此时硬编码 `a=False`），因此状态机执行干净的 `IDLE` 复位（若曾锁存，释放原因为 `regime_exit`），**不进入缺失保持 `HOLD_INVALID`**。
- **`enabled = True` 但 `data_valid = False`（已使能通道的观测缺失/非法）**：如 S6 中轴瓦热电偶 `bearing_temp is None`。此时该通道处于缺失失效规则管辖下（见第 5 节），**当前点绝不产生越限证据**。

### 2.2 通道清单（共 11 个通道，位序即位掩码 bit 位）

所有残差 EWMA 分数的计算方程与 R11-R 基线完全一致（在规则时间网格上逐点数值完全相同），确保修复前后对比只反映报警状态机与边界判定的变化，不混入信号处理算法变化。

| 方法族 | bit | 通道 ID | CSV 列前缀 | score 定义 | 比较模式 `mode` | `enter_th` 来源 | `enabled`（工况使能） | `data_valid` 附加条件（在 `enabled` 基础上） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1 固定阈值 | 0 | `dp` | `m1_dp` | `delta_p`（bar） | `gt` | `m1.dp_max = 2.15` | 恒 `True`（与基线一致） | `score` 有限 |
| M1 固定阈值 | 1 | `tb` | `m1_tb` | `bearing_temp`（°C，**只用实测热电偶原值，禁止前值填充 `last_tb`**） | `gt` | `m1.tb_max = 68.0` | 恒 `True` | `bearing_temp is not None` 且有限 |
| M1 固定阈值 | 2 | `flow` | `m1_flow` | `flow`（L/min） | `lt` | `m1.flow_min_running = 9.5` | `running`（`rpm > 10.0`） | `score` 有限 |
| M1 固定阈值 | 3 | `ppost` | `m1_ppost` | `p_post`（bar） | `lt` | `m1.ppost_min_running = 1.2` | `running` | `score` 有限 |
| M2 正则化 Mahalanobis+EWMA | 0 | `t2` | `m2_t2` | `ewma_t2`（`running` 时更新，否则按 `exp(-dt/DECAY_TAU_S)` 衰减） | `gt` | `m2.t2_thresh`（CALIB 冻结） | `running` | `bearing_temp is not None`（含热电偶的 8 维向量在温度缺失时不可作为新越限证据） |
| M3 工况归一化残差+EWMA | 0 | `dp` | `m3_dp` | `ewma_m3_dp` | `abs_gt` | `m3.dp_thresh`（CALIB 冻结） | `running and flow > 1.0` | 当前通道使能输入有效 |
| M3 工况归一化残差+EWMA | 1 | `q` | `m3_q` | `-ewma_m3_q`（低流量残差幅值方向，统一为 `gt`） | `gt` | `m3.q_thresh`（CALIB 冻结） | `running and flow > 1.0` | 当前通道使能输入有效 |
| M3 工况归一化残差+EWMA | 2 | `tb` | `m3_tb` | `ewma_m3_tb` | `abs_gt` | `m3.tb_thresh`（CALIB 冻结） | `running and flow > 1.0` | `bearing_temp is not None` 且输入有效 |
| M4 多变量物理残差+EWMA | 0 | `clog` | `m4_clog` | `ewma_m4_r`（等效阻力比残差 EWMA） | `gt` | `m4.r_thresh`（CALIB 冻结） | `running and flow > 1.0 and mu > 1.0` | 当前通道使能输入有效 |
| M4 多变量物理残差+EWMA | 1 | `flow` | `m4_flow` | `-ewma_m4_q`（低流量守恒残差方向，统一为 `gt`） | `gt` | `m4.q_thresh`（CALIB 冻结） | `running and flow > 1.0 and mu > 1.0` | 当前通道使能输入有效 |
| M4 多变量物理残差+EWMA | 2 | `tb` | `m4_tb` | `ewma_m4_tb`（热平衡观测器残差 EWMA，仅 `tb_raw is not None` 时更新，与基线一致） | `abs_gt` | `m4.tb_thresh`（CALIB 冻结） | 恒 `True`（停机冷却期观测器仍跟踪热状态，与基线一致） | `bearing_temp is not None` 且有限 |

说明：
- M1 的 `tb` 直接使用 `bearing_temp` 原值并令 `data_valid = (bearing_temp is not None)`，根除基线 `tb_val = last_tb` 在缺失期制造 M1 越限的假证据（阶段 A 最小反例 A-2）。
- M2/M3 的内部 EWMA 序列计算保留基线公式以维持可比性，但其热相关通道在 `tb` 缺失点 `data_valid=False`（且 `ts_ok` 或 `enabled` 不满足时 `exceed=0`），缺失样本不再作为越限证据进入状态机。
- `M3.dp` 与 `M3.tb`、`M4.tb` 为双侧残差用 `abs_gt`：`|score| > enter_th` 为越限，`|score| <= release_th` 为低于释放阈值。
- `M4.flow` 与 `M3.q` 的 `score` 列写入 `-ewma_q`（低流量异常为正方向），因此 `gt` 模式统一表达“分数越大越异常”。独立审计同时从逐点 CSV 的原始传感器列重算 EWMA 分数并与 `*_score` 列比对，防止分数列本身被篡改。

---

## 3. 时间规则、持续性与参数常数溯源（零新增经验常数）

### 3.1 状态机时间参数表

| 参数 | 精确公式/取值 | 1 Hz 数值 | 物理/代码溯源（非测试集调参） |
| --- | --- | --- | --- |
| `persist_s` | `PERSIST_DURATION_S` | `3.0 s` | 原冻结持续确认常数（规格书要求 3 秒持续越限） |
| `expected_dt_s` | `1.0 / fs` | `1.0 s` | 物理采样周期（10 Hz 为 `0.1s`、1 Hz 为 `1.0s`、0.2 Hz 为 `5.0s`） |
| `max_gap_s` | `1.5 * expected_dt_s` | `1.5 s` | 奈奎斯特半采样间隔容差：相邻真实间隔超过 1.5 个标称周期意味着丢失了未观测中间时刻，不允许跨空洞累计连续性；对 0.2 Hz 允许正常 5s 采样间隔（上限 7.5s） |
| `recovery_s` | `expected_dt_s` | `1.0 s` | 恢复解除需连续低于释放阈值的样本覆盖至少**一个完整标称采样周期**（在相邻两个有效低于释放阈值样本之间按真实时间差累计）。在任意采样率下都需要跨越 1 个采样间隔的持续健康证据，消除单点恢复抖动 |
| `max_missing_hold_s` | `PERSIST_DURATION_S` | `3.0 s` | 缺失保持预算不超过确认所需持续时长；按“距最后一次有效观测的真实经过时间 `t - last_valid_t`”计量，与缺失行数无关 |
| `CALIB_MARGIN_FACTOR` | `1.06` | `1.06` | 直接提取原 `fit_and_calibrate_models` 第 599–605 行既有的校准裕度因子 `1.06`（提取为同名常量，阈值数值完全不变） |
| 滞回释放阈值 `release_th`（`gt` / `abs_gt`） | `enter_th / CALIB_MARGIN_FACTOR` | M4 `tb`：`3.0 / 1.06 ≈ 2.8302` | 与进入阈值上方的 6% 校准安全裕度互逆对称，形成约 5.66% 幅值死区 |
| 滞回释放阈值 `release_th`（`lt`） | `enter_th * CALIB_MARGIN_FACTOR` | M1 `flow`：`9.5 × 1.06 = 10.07` | 低侧越限向上恢复 6% 后进入释放确认，方向严格相反且与越限区间互不重叠 |

### 3.2 为什么滞回幅值死区取窄带（`1/1.06`）而恢复确认采用时间维（`expected_dt_s`）

在方案探索阶段对物理机理与 S9 残差分布做过分析（非阈值寻优，最终规则未在测试集上搜索任何系数）：

1. **S9 误报的物理本质**：参数失配（热源 `+10%`、换热 `-8%`、环境 `+4°C`）使热残差 EWMA `ew_t` 的均值整体偏置到约 **2.60**，紧贴进入阈值 `3.0` 下方；而校准集正常热残差 EWMA 噪声标准差仅约 `0.19`，`clog` 与 `flow` 通道全程不越限（最大仅 `0.54` 与 `0.76`）。
2. **宽滞回的陷阱**：若按常见直觉取固定 `0.8 * enter_th = 2.4`（相当于十余倍 EWMA 噪声标准差宽），`2.4` 低于 S9 残差均值 `2.6`，一旦报警触发就很难回落到 `2.4` 以下，会把原本数秒的越限拉长成 `40–303s` 的长报警——虽然事件数下降，但误报持续时间与点级负担恶化（把“减少报警次数”异化成“锁死报警不放”）。
3. **校准 `q95` 直接做释放阈值的陷阱**：校准残差 `q95` 仅约 `0.37–1.59`，离进入阈值极远，同样构成过宽死区。
4. **最终采用的物理原则**：Schmitt 触发器的核心作用是消除阈值附近的往复抖动，因此采用**窄幅值死区（互逆校准裕度 `1/1.06`）+ 一个标称采样周期的时间恢复确认（`recovery_s = expected_dt_s`）**。这能消除基线在 S9 中大量出现的“0 秒首末跨度单采样脉冲事件”和 1 个采样点恢复抖动切分，同时不把远低于阈值的长期偏置锁存为报警。
5. **如实披露权衡**：该规则不靠事后合并独立报警事件压低次数（每次解除都是状态机真实的 `recov_s >= recovery_s` 释放，`event_id` 真实终结）；但由于恢复确认与窄死区客观存在，部分 S9 越限段的持续时间和点级 FAR 会高于零滞回基线。本修复在报告中**同时披露**每小时误报警事件数（主指标）与点级 FAR、误报持续时间、单种子最差值（辅助与约束指标），绝不隐藏代价。

### 3.3 时间戳合法性、高水位时钟与步长权重

- 每个通道维护 `last_t`（**高水位接受时钟**）：初始为 `None`，只在 `ts_ok=True` 的行更新为当前 `t`。
- `ts_ok = (t 非空且有限) and (last_t is None or t > last_t)`：
  - **重复时间戳**（`t == last_t`）→ `ts_ok=False`；
  - **乱序/回退时间戳**（`t < last_t`）→ `ts_ok=False`（与高水位比，而非仅与前一行比，因此回退后的下一行若仍低于历史最高时钟也不会被误认为恢复正常）；
  - **非有限时间戳**（`None / NaN / ±inf`）→ `ts_ok=False`。
- `ts_ok=False` 行：`onset_t` 与 `recov_start_t` 立即清空，`state` 保持原值（不累加任何时间、不改变报警锁存状态），`dur_s=0`、`recov_s=0`、`exceed=0`、`below_rel=0`、`retrigger=0`；`last_t` 与 `last_valid_t` 均**不更新**。若 `state` 原本在 `{IDLE, PENDING}`，输出 `alarm=0`。
- `dt_prev = t - last_t_prev`（相对上一接受时刻的真实时间差）；当 `last_t_prev is not None and dt_prev > max_gap_s + 1e-9` 时记 `gap_jump=True`（时间戳前向跳变超出允许采样间隔）。
- **持续越限时长 `dur_s`（纯证据链跨度，与锁存状态无关）**：
  - 在 `ts_ok=True` 且正常采样间隔（非 `TS_INVALID`、非 `REGIME_OFF`、非缺失）行，若当前有效越限 `ex=True`，则 `onset_t = onset_t if onset_t is not None else t`，链跨度 `span = t - onset_t`；否则 `onset_t = None`，`span = 0.0`。
  - 输出列 `*_dur`（`dur_s`）定义为：当 `ts_ok and ex` 时输出 `round(t - onset_t, 6)`，否则一律 `0.0`。
  - 含义：它严格等于“截至当前时刻连续有效越限链的真实秒数”，缺失样本、滞回带、时间跳变、非单调时间戳都会让它立刻归零，**任何时刻都不可能由无效数据或缺失样本累加出 `dur_s`**。
- **恢复时长 `recov_s`**：仅在 `state == RECOVERING` 且当前行为有效低于释放阈值样本（`ts_ok and bel`）时输出 `round(t - recov_start_t, 6)`，其他所有行输出 `0.0`。由于 `recov_start_t` 在当前 `bel` 连续段内保持不变（一旦遇到非 `bel` 行、滞回带行、缺失、无效时间戳或跳变即清空），`t - recov_start_t` 严格等于当前连续恢复段的真实经过秒数。
- **积分时长步长权重 `w[i]`（用于正常/故障持续秒数、误报持续时间、每小时频率分母）**：
  - `w[0] = expected_dt_s`（若 `ts[0]` 有限，否则 `0`）；
  - `i >= 1` 时令 `d = ts[i] - ts[i-1]`：若 `d > 0` 且 `d <= max_gap_s + 1e-9`，则 `w[i] = d`，否则 `w[i] = 0.0`。
  - 性质：在均匀规则网格上 `sum(w) = N * (1/fs)` 恰好等于仿真总时长；重复时间戳区间权重为 0（不重复计时），超出允许间隔的空洞权重为 0（不把缺失的数秒/数小时算进观测时长）。

---

## 4. 单通道五态机精确定义

### 4.1 状态编码与锁存集合

| 数值 | 常量 | 名称 | 语义 | 输出 `alarm` |
| --- | --- | --- | --- | --- |
| 0 | `ST_IDLE` | `IDLE` | 空闲，无越限证据链 | 0 |
| 1 | `ST_PENDING` | `PENDING` | 连续有效越限已建立但真实跨度 `< persist_s`（3.0s），尚未确认 | 0 |
| 2 | `ST_ACTIVE` | `ACTIVE` | 已确认报警，且持续链曾满足 `>= 3.0s`（当前可在 `ex` 或窄滞回带内） | 1 |
| 3 | `ST_RECOVERING` | `RECOVERING` | 已确认报警进入恢复确认过程（低于释放阈值但累计恢复时间 `< recovery_s`，或恢复中被滞回带短暂停顿） | 1 |
| 4 | `ST_HOLD_INVALID` | `HOLD_INVALID` | 已确认报警遇到使能通道数据缺失，在 `max_missing_hold_s` 预算内进行的有界保持（无新证据） | 1 |

锁存集合 `LATCHED = {ST_ACTIVE, ST_RECOVERING, ST_HOLD_INVALID}`，`alarm = int(state in LATCHED)`。

### 4.2 每个采样步的执行顺序（严格优先级，高优先级先匹配并返回）

记输入 `(t, enabled, data_valid, score)`：
1. 有效值判定：`v = bool(enabled and data_valid and score is not None and isfinite(score))`。
2. 时间门控：`ts_ok`（按 3.3 节高水位规则）。
   - 若 `not ts_ok`：执行 **`TS_INVALID` 分支**后输出返回（见表）。
3. 计算越限与恢复谓词（仅在 `v and ts_ok` 时有意义）：
   - `gt`：`ex = score > enter_th`，`bel = score <= release_th`；
   - `abs_gt`：`ex = abs(score) > enter_th`，`bel = abs(score) <= release_th`；
   - `lt`：`ex = score < enter_th`，`bel = score >= release_th`。
   - 由于 `release_th` 严格低于（`gt`/`abs_gt`）或高于（`lt`）`enter_th`，恒有 `ex` 与 `bel` 互斥；二者均不成立时为滞回带 `band`。
   - 若 `not v`（缺失），强制 `ex = False, bel = False`（缺失永不构成越限或恢复证据）。

### 4.3 完备状态转移表（5 状态 × 9 输入类别 = 45 格，另含 2 个阈值子分支共 47 叶）

下表中 `st'` 表示下一状态，`R` 表示 `release_reason`，`rt` 表示 `retrigger`（0/1）。`prev_latched` 指进入本步前 `state in {2,3,4}`。所有未显式列出的 `R` 均为 `""`（无释放）、`rt` 均为 `0`。各分支对内部计时锚点（`onset_t` / `recov_start_t` / `last_valid_t`）的更新与输出列公式在表后统一给出并由独立参考模型核对。

| 输入类别（按优先级从高到低互斥划分） | `IDLE` (0) | `PENDING` (1) | `ACTIVE` (2) | `RECOVERING` (3) | `HOLD_INVALID` (4) |
| --- | --- | --- | --- | --- | --- |
| **C1 `TS_INVALID`**（`not ts_ok` 或数据无效且未触发单调时钟超时：重复/回退/非有限时间戳） | `st'=0`, `alarm=0`（`state` 不变） | `st'=1`, `alarm=0`（`state` 不变） | `st'=2`, `alarm=1`（保持原锁存，`dur_s=0` 零时间推进） | `st'=3`, `alarm=1`（保持原锁存，`dur_s=0` 零时间推进） | `st'=4`, `alarm=1`（保持原锁存，`dur_s=0` 零时间推进）。注：若距最近有效新数据的本地单调时钟间隔 `stale_s > data_timeout_s + EPS`（默认预算 3.0s），C1 升级触发数据失效保护转 `IDLE`（`enabled=False` 时 `R='regime_exit'`、`enabled=True` 时 `R='data_invalid_timeout'`，绝不报 `recovered`），见附录 A.2。 |
| **C2 `REGIME_OFF`**（`ts_ok` 且 `enabled=False`） | `st'=0` | `st'=0` | `st'=0`, `R='regime_exit'` | `st'=0`, `R='regime_exit'` | `st'=0`, `R='regime_exit'` |
| **C3 `MISSING_BUDGET`**（`ts_ok`, `enabled=True`, `v=False`，`not gap_jump` 且 `hold_s <= max_missing_hold_s + 1e-9`） | `st'=0`, `alarm=0` | **`st'=0`, `alarm=0`（未确认直接作废，绝不确认！）** | `st'=4`, `alarm=1` | `st'=4`, `alarm=1` | `st'=4`, `alarm=1`（`hold_s` 持续按真实时间增长） |
| **C4 `MISSING_EXPIRE`**（`ts_ok`, `enabled=True`, `v=False`，且 `gap_jump` 或 `hold_s > max_missing_hold_s + 1e-9`） | `st'=0`, `alarm=0` | `st'=0`, `alarm=0` | `st'=0`, `alarm=0`（`gap_jump` 时 `R='time_gap_reset'`，否则 `R='evidence_expired'`） | 同 `ACTIVE` 列 | 同 `ACTIVE` 列 |
| **C5 `GAP_EX`**（`ts_ok`, `v=True`, `gap_jump=True`, `ex=True`） | `st'=1`（只进 `PENDING`，跳变后首点绝不直接确认） | `st'=1` | `st'=0`, `R='time_gap_reset'`（旧锁存先解除，新越限重起计时） | `st'=0`, `R='time_gap_reset'` | `st'=0`, `R='time_gap_reset'` |
| **C6 `GAP_NOEX`**（`ts_ok`, `v=True`, `gap_jump=True`, `ex=False`） | `st'=0` | `st'=0` | `st'=0`, `R='time_gap_reset'` | `st'=0`, `R='time_gap_reset'` | `st'=0`, `R='time_gap_reset'` |
| **C7 `EX`**（`ts_ok`, `v=True`, `not gap_jump`, `ex=True`） | 子分支：`dur_s + 1e-9 >= persist_s` → `st'=2`（`IDLE→ACTIVE` 直接确认，处理首段超长有效样本）；否则 `st'=1` | 同左：`dur_s` 达 3s 才转 `2`（`PENDING→ACTIVE` 唯一正常确认路径），否则保持 `1` | `st'=2`（带内越限持续） | `st'=2` 且 **`rt=1`**（恢复未完成的再越限记为事件内重触发，**不产生新 `event_id`**） | `st'=2`（有效越限恢复，若此前为缺失保持恢复则回正常活动） |
| **C8 `BEL`**（`ts_ok`, `v=True`, `not gap_jump`, `bel=True`） | `st'=0` | `st'=0`（未达持续确认即恢复 → 回空闲） | 子分支：`recov_s + 1e-9 >= recovery_s` → `st'=0`（`R='recovered'`），否则 `st'=3` | 同左：`recov_s` 达标 → `0`（`R='recovered'`），否则保持 `3` | 同左：恢复证据达标 → `0`（`R='recovered'`），否则转 `3`（脱离缺失进入恢复确认） |
| **C9 `BAND`**（`ts_ok`, `v=True`, `not gap_jump`，非 `ex` 非 `bel` 滞回带内） | `st'=0`（带内不算越限证据，未确认报警绝不因带内持续而确认） | `st'=0`（未确认时进入滞回带即断开越限链，回 `IDLE`） | `st'=2`（已确认报警在窄死区内保持，`dur_s` 输出因 `ex=False` 而为 `0`） | `st'=3`（恢复过程在窄死区内保持，`recov_s` 输出为 `0`，恢复连续段重新等待 `bel`） | `st'=2`（缺失解除后样本落在窄死区，回到 `ACTIVE`） |

内部锚点更新细则（与上表同步执行）：
- `onset_t`：仅在分支 `C5`（当前 `ex=True` 时）、`C7` 中建立或延续（`onset_t = onset_t if onset_t is not None else t`，其中 `C5` 进入前已强制清空旧 `onset_t`）；其余全部分支（含 `C1/C2/C3/C4/C6/C8/C9`）一律清空为 `None`。
  - 验证：`dur_s` 只在 `C5/C7` 非零，而 `C5` 恒为 `0.0`（刚重置起点），所以 **`dur_s > 0` 当且仅当从上一行到当前行是连续无间断的有效越限链**！在 `C9` 带内行 `onset_t=None` 因此 `state=ACTIVE` 保持期间 `dur_s` 显示 `0.0`（表示当前链不处于超阈值越限状态），一旦在带内后重新 `ex`（`C7`），由于 `onset_t` 在带内已清空，会从当前 `ex` 点重新起算 `dur_s=0` 而非累加旧链——**杜绝跨恢复间隙拼接越限时间**！
  - 语义约定：`dur_s` **严格且唯一等于当前连续超进入阈值（`score > enter_th` 或对应模式越限）有效链的真实时间跨度**（滞回带内清零重算）。它不限制已确认 `ACTIVE` 报警在窄死区内的合法保持（保持由 `state` 负责），但任何 `dur_s > 0` 都代表真实连续超阈值证据。该语义最干净、可独立复算、绝无虚假累计。
- `recov_start_t`：仅在 `C8` 中保留或新建（`recov_start_t = recov_start_t if recov_start_t is not None else t`）；其余全部分支一律清空为 `None`（含 `C9` 带内——恢复确认必须是无间断低于释放阈值的连续段，被带内或越限打断后重新积累，但滞回状态本身在带内仍按 C9 保持不抖断）。
- `last_valid_t`：仅在 `ts_ok=True` 且 `v=True`（`enabled=True` 且数据有效，含 `C5/C6/C7/C8/C9`）时更新为 `t`；其余分支保持不变。
- 输出字段统一公式：
  - `exceed = int(ex and v and ts_ok)`；`below_rel = int(bel and v and ts_ok)`（`not enabled` 时强制两者均为 0）；
  - `dur_s = round(t - onset_t, 6)` 若 `ts_ok and enabled and ex` 且 `onset_t is not None`，否则 `0.0`（由上述锚点更新可知只在 `C7` 非零且等于真实越限链跨度）；
  - `recov_s = round(t - recov_start_t, 6)` 若 `ts_ok and v and bel and st' == ST_RECOVERING and recov_start_t is not None`，否则 `0.0`；
  - `hold_s = round(max(0.0, t - last_valid_t), 6)` 若当前属于缺失分支（`C3` 或 `C4`）且 `last_valid_t is not None`，否则 `0.0`；
  - `alarm = int(st' in LATCHED)`；`retrigger = rt`；`release_reason = R`（非空时说明本行状态机发生了向 `IDLE` 的锁存释放/退出）。

---

## 5. 缺失样本与异常时间戳的分级失效规则（明确回答“不是全部缺失都重置全部报警”）

| 场景 | 对未确认链（`PENDING` / `IDLE`） | 对已确认锁存（`ACTIVE` / `RECOVERING` / `HOLD_INVALID`） | 物理与工程理由 |
| --- | --- | --- | --- |
| 单通道少量缺失（间隔 `<= max_gap_s`，累计缺失时长 `<= 3.0s`） | **立即回 `IDLE`**（`dur_s=0`），绝不在缺失期继续累计 3s 确认 | 转入 `HOLD_INVALID`（`state=4`，`alarm=1` 但 `dur_s=0`、`exceed=0`），最长保持到 `hold_s > 3.0s` | 已确认报警对短暂 1–3 帧丢包具备容错保持能力（避免丢包瞬间引起大面积报警闪断）；未确认过程则不容忍凭猜测确认（直接修复缺陷 A） |
| 缺失持续超过 3.0s（真实时间 `t - last_valid_t > max_missing_hold_s`） | 保持 `IDLE` | 转 `IDLE` 并发出 `R='evidence_expired'` | 超过保持预算仍无有效证据，必须解除，避免长时间盲信旧状态 |
| 采样间隔超 `max_gap_s`（前向大跳变，无论当前行是否缺失） | 清空链，从头起算（有效且越限进 `PENDING`，否则 `IDLE`） | 立即解除锁存（`R='time_gap_reset'`） | 大时间空洞前后的观测之间无连续性证据，禁止跨越空洞拼接或保持 |
| 重复/回退/非有限时间戳 | 清空 `onset_t`/`recov_start_t`，状态不变（`IDLE/PENDING` 仍 `alarm=0`） | 状态锁存不变，但 `dur_s=0`、`recov_s=0`、不推进时钟高水位 | 坏时钟帧不授权任何新的确认或解除计时，也不污染后续有效行的时间基准（高水位不回退） |
| 单通道缺失对其他通道的影响 | **零影响** | **零影响**（其他通道的 `state`、`onset_t`、`dur_s` 完全独立） | 通道之间绝不共享持续时间累计器或复位信号 |

同时，为杜绝 `HOLD_INVALID` 保持点被误读为“有效检出”：
1. 逐点 CSV 显式记录每个通道 `state`（`4` 即缺失保持）与 `*_valid_mask`、`*_exceed_mask`；
2. 方法级同时报告：
   - 全样本口径 `point_mdr_pct` / `point_far_pct`（传统点级分母，含所有故障/正常行）；
   - **有效观测口径** `point_mdr_valid_obs_pct` / `point_far_valid_obs_pct`（分母只包含该方法所有已使能通道均数据有效且时间戳合法的行，完全剔除缺失期）；
   - **缺失保持报警暴露量** `missing_held_alarm_points`（该方法 `alarm=1` 但 `valid_eval=0` 的点数）与 `valid_eval_points` 分母本身；
   三者并列公开，独立审计全部重算。任何读者都能一眼区分“真实有效观测命中”与“缺失保持锁存”。

---

## 6. 第二层：多变量综合异常融合规则

### 6.1 可融合通道集合与禁用拼接原则

- M1 族：`{dp, tb, flow, ppost}`（4 个独立物理阈值通道）。
- M2 族：`{t2}`（单通道多维马氏距离 EWMA 统计量，无跨通道时间拼接问题）。
- M3 族：`{dp, q, tb}`（3 个工况归一化残差通道）。
- M4 族：`{clog, flow, tb}`（3 个物理残差通道）。
- **禁止跨方法族融合**（M1–M4 是独立对比的诊断基线/方法，各自出报警序列）。

### 6.2 融合判据、融合窗口与事件切分

对方法 `m` 在采样点 `i`（以该行高水位时间戳规则判定 `ts_ok_row`）：

1. **通道锁存掩码** `ch_alarm_mask[i]`：第 `c` 位为 `1` 当且仅当通道 `c` 本行 `state ∈ LATCHED`。
2. **综合报警状态** `mX_alarm[i]`（第二轮 P1-1 修复后口径）：**无论 `ts_ok_row` 是否为真**，恒有 `mX_alarm[i] = 1` 当且仅当 `ch_alarm_mask[i] != 0`（至少一个独立通道自身已完成 3s 持续确认或处于锁存保持）。`ts_ok_row=False` 时各通道在 C1 分支内保持自身 `state` 锁存（或按超时规则解除），因此融合报警状态直接由本行通道锁存掩码 `ch_alarm_mask` 决定，不再人为保持上一行的融合标志（代码 `alarm_state_machine.py` 第 446–448 行）。
3. **融合瞬时原始越限** `mX_raw[i]`：仅作“首次越限”参考，定义为 `mX_exceed_mask[i] != 0`（至少一个通道本行有**有效、使能、时间戳合法**的瞬时超阈值 `exceed`，无保持、无填充）。
4. **事件切分与 `event_id`**：
   - 维护 `next_event_id`（初值 0）与 `cur_event_id`（初值 0）。
   - 当 `mX_alarm` 发生 `0 → 1` 上升沿：`next_event_id += 1`，`cur_event_id = next_event_id`，并记录 `start_channel_mask = ch_alarm_mask[i]`、`start_new_confirm_mask`（本行刚由 `PENDING` 或 `IDLE` 进入 `ACTIVE` 的通道集合——任何新事件必须有非空的 `start_new_confirm_mask`！独立审计强制核对：`mX_alarm` 每次新事件起点必须存在至少一个通道 `prev_state ∈ {IDLE, PENDING}` 且 `curr_state == ACTIVE`，即该通道在本行凭借 `dur_s >= 3.0s` 的有效越限刚完成确认）。
   - 当 `mX_alarm == 1`：`event_id = cur_event_id`；当 `mX_alarm == 0`：`cur_event_id = 0`、`event_id = 0`。该清零与分配逻辑在每行无条件执行（**不受 `ts_ok_row` 影响**，代码 `alarm_state_machine.py` 第 448–455 行），从而保证 `alarm=1 ⇒ event_id>0`、每个新事件 `event_id` 严格递增（`eid_{k+1} = eid_k + 1`）且已解除事件号绝不复用（第二轮 P1-1 修复）。
   - **事件只随融合报警的真实 `0→1` 和 `1→0` 产生与终结**，与 `fault_active` 何时翻转完全无关。一次报警跨越故障起点时仍是同一个 `event_id`（记 `crosses_fault_boundary=True`），既不重复计为两个新报警，也不把故障前的误报伪造成故障确认（见 7.3 预存在报警掩蔽规则）。
5. **融合时间窗口（用于多变量同期融合标记 `fusion_mode`）**：
   - 定义融合对齐窗口 `fusion_window_s = expected_dt_s`（一个标称采样周期，1 Hz 下为 1.0s）。
   - 每通道记录 `last_active_valid_t[c]`：最近一次处于 `state == ACTIVE` 且 `enabled`、数据有效、`ts_ok` 的采样时刻。
   - 在 `mX_alarm == 1` 且 `ts_ok_row` 时，计算 `recent_active_mask`：凡满足 `t[i] - last_active_valid_t[c] <= fusion_window_s + 1e-9` 的通道纳入该窗口内有效活动证据集。
     - 若 `popcount(recent_active_mask) >= 2` → `fusion_mode = 2`（**多通道融合确认/同期多变量异常**：至少两个独立通道在 1 个采样周期对齐窗口内各自具有有效 `ACTIVE` 证据）；
     - 否则 → `fusion_mode = 1`（**单通道确认的综合报警**：至少一个通道已满足 3s 持续条件但当前无第二个通道同期有效活动证据）。
   - `mX_alarm == 0` 时 `fusion_mode = 0`。
   - **与代码完全对齐的补充（P2-5，第二轮修复明确）**：`last_active_valid_t[c]` 只在该通道处于 `state == ST_ACTIVE` 且 `ts_ok`、`enabled`、数据有效时更新（代码第 457–467 行）；在 `mX_alarm == 1` 且 `ts_ok_row=False` 时，`recent_active_mask` 不纳入新窗口项，此时 `fusion_mode = 1`；`fusion_mode = 2` 的精确含义是「窗口内 `t[i] - last_active_valid_t[c] <= fusion_window_s + 1e-9` 的有效 `ACTIVE` 证据通道数 ≥2」，**允许某参与通道在本帧已处于恢复去抖 `RECOVERING`（或缺失锁存保持）而非字面 `ACTIVE`**——即 `fusion_mode=2` 表示窗口内多通道有效持续证据融合，而不是要求本帧所有参与通道的字面值状态都等于 `ACTIVE`。
   - **关于阶段 C 第 4 项测试（“两个独立通道分别满足持续条件，按融合规则确认综合报警”）**：
     - 融合规则是“各通道独立持续确认后再融合”，因此：两个独立通道各自连续越限 ≥3s 都确认时，综合报警必然确认且 `fusion_mode=2`（多变量同期融合）；若只有其中一个独立通道满足持续条件而另一个只在窗口内短暂交替，则综合报警仅由真正满足持续条件的那个通道触发（`fusion_mode=1`），交替越限通道自己的 `dur_s` 为 0、状态为 `PENDING/IDLE`——绝不共享 3s 时长。阶段 C 测试将同时验证这两种情况。

### 6.3 故障归因规则表（第三层，M4）

当 `m4_alarm[i] == 1` 时，令 `ev_mask` 为当前处于 `state == ST_ACTIVE`（状态码 2）的 M4 通道掩码（`clog` bit0、`flow` bit1、`tb` bit2）：

| 条件（按优先级） | 点归因输出 `m4_attr[i]` | 是否精确归因标签 | 是否不确定归因（`_ambiguous` 后缀） |
| --- | --- | --- | --- |
| `m4_alarm == 0` | `"none"` | 否 | 否（不计入报警归因统计） |
| `ev_mask` 仅 `tb`（热残差单独 `ACTIVE`） | `"thermal_residual_ambiguous"` | 否（刻意不判 `sensor_drift`） | 是（保留 S6/S10 单热电偶不可区分边界） |
| `ev_mask` 仅 `clog` | `"filter_clogging"` | 是（对应堵塞） | 否 |
| `ev_mask` 仅 `flow` | `"flow_anomaly"` | 是（对应流量异常） | 否 |
| `ev_mask` 含 `clog` 且含 `flow` 且不含 `tb` | `"hydraulic_compound_ambiguous"` | 否 | 是（液压复合异常不确定归因） |
| `ev_mask` 含 `tb` 且同时含 `clog` 或 `flow` | `"thermal_residual_ambiguous"` | 否 | 是（热残差参与时单热电偶不可单独区分热异常机理，不强行压制为液压标签） |
| `ev_mask == 0`（当前锁存但全部通道处于恢复尾段 `RECOVERING` 或缺失保持 `HOLD_INVALID`） | 沿用本连续事件最近一次非空 `ev_mask` 计算出的归因（`last_ev_attr`；若事件刚开始尚未有非空 `ev_mask`——理论上不可能因新事件必有新 `ACTIVE` 通道——兜底为 `"unknown_ambiguous"`） | 取决于该标签本身 | 按该标签后缀判定 |

当 `m4_alarm` 回 `0` 时 `last_ev_attr` 复位为 `"unknown_ambiguous"`（即下一个新事件重新积累证据）。

**归因统计口径（绝不因不确定归因否决合法报警）**：
- 报警状态与归因标签完全分离：`m4_alarm` 不读取 `attribution_exact_match`。一个 `thermal_residual_ambiguous` 报警是**合法的通用异常报警**（`detected=True`），只是在精确机理标签上与 `sensor_drift`/`thermal_anomaly` 不等。
- 运行级 `attribution_label` 沿用基线可复现规则：故障时段内确认报警点中非 `"none"` 标签的众数（票数相同时按标签字典序取最小者），未检出时为 `"none"`。
- 同时新增：
  - 事件级归因准确率（故障重叠报警事件中主标签等于真实 `fault_type` 的事件比例，以及 5 种子汇总）；
  - 不确定归因比例的多口径并列披露：种子主标签不确定率 `uncertain_attribution_rate_pct`（保持原口径，S6/S10 为 `100.0%`）、故障报警点中不确定标签占比 `uncertain_point_ratio_pct`（分母为 0 时记 `None` 而非误导性的 `0%`）、故障报警事件中主标签不确定的事件占比 `uncertain_event_ratio_pct`（分母为 0 时记 `None`）。这直接修复了阶段 A 发现的“S8 未检出时 `uncertain_attribution_rate_pct` 显示 0% 被误读为确定归因”的问题。

---

## 7. 第三阶段工程指标体系（事件切分与时长统一口径）

### 7.1 事件切分与四种“报警”状态的严格区分

从逐点 `mX_alarm`（0/1）与 `mX_event_id`（0 或非负整数）切分事件：
- 合法不变量（仿真与独立审计双向断言）：
  - `mX_alarm[i] == 0` 当且仅当 `mX_event_id[i] == 0`；
  - `mX_event_id` 的正值段为严格递增的连续整数 `1, 2, ..., alarm_count`，每个正整数占据一段连续行（不得同一 `event_id` 断成两段）；
  - 每个新 `event_id` 的首行必须存在通道级 `PENDING/IDLE → ACTIVE` 的新确认跳变。
- 事件记录字段（写入 `results_summary.json` 中对应运行的 `events[m_name]`，同时写入 `case/alarm_events_1hz.csv`，两者均被独立审计核对）：
  - `event_id`、`start_index`、`end_index`、`start_t`、`end_t`；
  - `span_s = round(end_t - start_t, 3)`（首末样本时间跨度；`span_s == 0` 表示单采样时刻报警，单独计数披露 `zero_span_event_count`）；
  - `duration_s = round(sum(w_st[s:e+1]), 3)`（按**状态覆盖权重** `w_st` 积分的报警占用秒数，代码第 89–118、646、562 行）：`w_st = compute_state_interval_weights` 与 `t[i]` 更新后的状态所覆盖的右开区间 `[t[i], t[i+1])` 对齐（`dn = t[i+1]-t[i]` 在 `(0, max_gap_s]` 内取 `dn`，超 `max_gap_s` 取 `min(expected_dt_s, max_gap_s)`，非正增量取 `0`，末行取 `expected_dt_s`）；正常观测时长分母（`normal_duration_s` 等）仍用观测步长权重 `w = compute_step_weights`。在均匀采样下 `w_st == w` 逐元素相等，在非均匀采样下旧口径用左区间 `w[i] = t[i]-t[i-1]` 乘在右区间状态上会产生平移偏差，第二轮 P2-7 已修正为 `w_st`；
  - `start_fault_active`、`end_fault_active`（布尔）；`crosses_fault_boundary`（布尔：事件从非故障起始并跨入故障期，或反之）；
  - `onset_class`：`"false_alarm"`（事件起点 `fault_active=False`）或 `"fault_alarm"`（事件起点 `fault_active=True`）——**事件归属由事件起点工况决定，绝不因中途 `fault_active` 翻转把一个连续事件切成两半或重复计数**；
  - `end_reason`：该事件最后一行 `end_index` 的下一行（`end_index + 1 < n`）的方法释放原因汇总字符串（由该时刻所有发生释放的通道以 `通道名:原因` 用 `|` 拼接而成，逐点记录在 CSV 的 `mX_rel` 列；若报警一直持续到记录末尾则为 `"end_of_record"`）；
  - `retrigger_count`：事件区间内各通道 `retrigger` 之和（恢复未完成再越限的内部次数，不产生新事件号）；
  - `start_channel_mask`、`fusion_mode_max`（事件内最大融合模式）；
  - `attribution_label`（M4 事件内非 `"none"` 点标签众数；其他方法为 `"none"`）。

四类概念区分表：
| 概念 | 精确定义 | 对应字段 |
| --- | --- | --- |
| **连续报警事件** | 一段 `mX_alarm` 持续为 1（含窄死区保持、合法恢复确认与合法缺失保持）且 `event_id` 不变的连续区间 | 单个事件记录 |
| **报警解除** | 从锁存态经恢复确认（`recovered`）/超预算缺失失效（`evidence_expired`）/大时间跳变（`time_gap_reset`）/工况退出（`regime_exit`）/数据长时间未有效更新超时（`data_invalid_timeout`）转为 `IDLE`，`mX_alarm` 由 1 变 0（其中只有 `recovered` 表示物理指标恢复确认，`data_invalid_timeout` 明确表示数据失效保护解除、非设备恢复） | `release_count`（在记录结束前解除的事件数）+ `end_reason` |
| **新报警事件** | 融合报警从 `0` 变 `1` 的上升沿，分配新的 `event_id`（要求至少一个通道刚从 `PENDING/IDLE` 经 ≥3s 有效越限进入 `ACTIVE`） | `alarm_count`（总报警事件数）、`new_alarm_rising_edges`（恒等于 `alarm_count`） |
| **同一故障的重复报警** | 在同一段连续 `fault_active=True` 故障区间内，第 1 个故障内起始的报警事件解除（或前一个故障内事件结束之后）又发生的第 2、第 3…个起始点落在该故障区间内的独立 `event_id` 事件 | `alarm_recurrence_count` 与 `alarm_recurrence_per_hour` |
| **事件内重触发（非新报警事件）** | 报警仍锁存时短暂进入 `RECOVERING`（未解除）又重新 `ex` 回到 `ACTIVE` | `chatter_retrigger_count`（与 `alarm_count` 严格分开统计！） |

### 7.2 时长、事件频率与误报指标公式

设正常行集合 `N = {i : fault_active[i] == False}`，故障行集合 `F = {i : fault_active[i] == True}`，步长权重 `w[i]` 见 3.3 节：
- `normal_duration_s = round(sum(w[i] for i in N), 3)`（真实观测正常时长，**不用 `len(N)*dt` 虚增跳变空洞时长**）；
- `fault_duration_s = round(sum(w[i] for i in F), 3)`；
- `valid_eval[i]`（方法级有效观测标记）：`ts_ok_row` 且对方法所有通道，凡 `enabled=True` 者均 `data_valid=True`（即所有当前参与诊断的通道都有有效观测）。`valid_eval_count` 为 `valid_eval` 为真的行数。
- **Point-wise FAR（点级误报率，辅助指标）**：`point_far_pct = round(100 * count(i in N if alarm[i]) / len(N), 2)`（`N` 为空时为 `0.0`）；
  - 补充 `point_far_time_weighted_pct`（按 `w[i]` 加权的时间占比误报率）与 `point_far_valid_obs_pct`（分母仅含 `N` 中 `valid_eval[i]=True` 的点）。
- **False Alarm Events（误报警事件数，按事件起点分类，不按 `fault_active` 切分）**：
  - `false_alarm_events` = 起点 `start_fault_active == False` 的事件数（`onset_class == "false_alarm"`）；
  - 补充披露 `false_alarm_events_overlap_normal` = 事件区间与正常时段有重叠的事件数（含从故障期跨回正常期的事件，避免隐藏跨界报警）；
  - 补充披露 `boundary_straddling_events` = `crosses_fault_boundary=True` 的事件数。
- **False Alarm Events/hour（每小时误报警事件数，主要工程指标之一）**：
  - `false_alarm_events_per_hour = round(false_alarm_events / (normal_duration_s / 3600.0), 2)`（`normal_duration_s <= 0` 时为 `0.0`）。
- **False Alarm Duration（误报警持续时间）**：
  - `false_alarm_duration_s` = `round(sum(w[i] for i in N if alarm[i]), 3)`（正常时段内报警实际占用的积分秒数）；
  - `false_alarm_duration_ratio_pct` = `round(100 * false_alarm_duration_s / normal_duration_s, 2)`（与 `point_far_time_weighted_pct` 同值，明确以“误报持续时间占比”命名）；
  - `false_alarm_mean_span_s` = FA 事件 `span_s` 的均值（无 FA 事件为 `None`）；`false_alarm_total_span_s` = FA 事件 `span_s` 总和（无 FA 事件为 `0.0`）。
- **Alarm Count（报警事件总数）**：`alarm_count = len(events)`；同步给出 `release_count`（记录内完成解除的事件数，`open_at_end_count` 为记录结束时仍锁存的事件数，恒满足 `release_count + open_at_end_count == alarm_count`）与 `alarm_events_per_hour_all`（全部事件数 / 全时段观测小时数 `sum(w)/3600`）。
- **Alarm Recurrence（重复报警频率）**：
  - 将 `fault_active==True` 的连续段切为故障区间列表 `F_list`（每段记录 `start_idx, end_idx, start_t, end_t`）；对每段 `F_k`，收集**事件起点索引 `s` 落在 `[start_idx_k, end_idx_k]` 内**的事件。第 1 个为该故障的首次报警，其余第 `2..m` 个均为该同一故障的重复报警事件。`alarm_recurrence_count = sum(max(0, m_k - 1) for m_k in counts_per_fault_segment)`（对正常场景 `F_list` 为空则为 `0`）。
  - `alarm_recurrence_per_hour = round(alarm_recurrence_count / (fault_duration_s / 3600.0), 2)`（`fault_duration_s > 0` 时，否则 `0.0`）。
  - 并列披露 `chatter_retrigger_count`（事件内 `RECOVERING→ACTIVE` 重触发次数，跨所有事件求和）和 `false_alarm_recurrence_count`（在全部为非故障的正常连续段 `N_list` 内，排除每段首个事件后的重复新报警事件数——衡量正常工况下反复拉起新报警的负担）。**不把 `RECOVERING` 内部重触发混成新报警事件，也不把事后合并独立事件用于降低事件数**。

### 7.3 首次越限延迟、确认延迟、漏检率与事件级漏检

对存在故障区间（`fault_type != "none"` 且 `F_list` 非空）的场景：
- `pre_fault_alarm_active`：故障开始前最后一个样本（首个 `fault_idx` 的前一行，若存在）`alarm` 是否为 1；补充 `pre_fault_alarm_event_id`。
- **First Exceedance Delay（首次越限延迟）** `first_exceed_delay_s`：故障期 `F` 内第一个满足 `raw_seq[i]`（瞬时有效越限并集）的样本时间减 `fault_start_s`（`fault_start_s` 非空时），无则 `None`。
- **Alarm Confirmation Delay（报警确认延迟）** `confirm_delay_s`：
  - 先按“**事件起点落在故障区间内的新确认报警**”定义：故障区间 `F_k` 被“新事件确认检出”当且仅当存在某个 `event_id` 事件的 `start_index` 落在 `[start_idx_k, end_idx_k]` 内；该事件起点样本时间 `ts[start_index]` 减故障起点基准时间（优先取 `fault_start_s`，若 `fault_start_s is None` 取 `ts[start_idx_k]`，四舍五入到 0.001s）。
  - 若该故障区间没有新事件确认（例如只有故障开始前就已存在的预存在误报在延续），则**不判为检出**：`confirm_delay_s = None`、`detected = False`，同时记录 `pre_fault_alarm_masking = True`（预存在报警掩蔽了故障确认）与 `any_alarm_first_delay_s`（故障期任意 `alarm=1` 首点时间差，用于透明对照旧口径）。这样彻底修复了阶段 A 发现的“预存在报警直接给 `confirm_delay_s=0.0, detected=True`”的假阳性检出！
- **MDR（点级漏检率）**：
  - `point_mdr_pct` = `round(100 * count(i in F if not alarm[i]) / len(F), 2)`（全点分母，兼容基线口径）；
  - `point_mdr_time_weighted_pct` = `round(100 * sum(w[i] for i in F if not alarm[i]) / fault_duration_s, 2)`；
  - `point_mdr_valid_obs_pct` = 仅在 `F` 中 `valid_eval[i]` 为真的点上计算的漏检率（排除缺失保持干扰；分母为 0 时 `None`）。
  - 缺失相关计数：`missing_invalid_eval_points`（`F` 中 `valid_eval=False` 的点数）与 `missing_held_alarm_points`（`F` 中 `valid_eval=False` 且 `alarm=True` 的点数）；对正常场景（`F` 为空）这些点级故障指标记 `None`（保持基线习惯）。
- **Event-level MDR（事件级漏检率）与漏检事件清单**：
  - 对每个连续故障区间 `F_k` 生成一个故障事件：`{"start_t": ..., "end_t": ..., "duration_s": ..., "detected": bool, "confirm_delay_s": ...}`；其中未检出者列入 `missed_fault_episodes`（含起止时间与持续秒数）。
  - `fault_episodes_total = len(F_list)`、`fault_episodes_detected`、`fault_episodes_missed`；单运行 `event_mdr_pct = round(100 * fault_episodes_missed / fault_episodes_total, 2)`（单故障场景与基线 `0.0/100.0` 完全一致；正常场景 `event_mdr_pct = None`）。
- **兼容函数契约**：
  - 保留 `compute_run_metrics(...)` 原位置参数与 `test_case_r11.py` 原断言直接调用方式；当调用方**不传 `event_id_seq`** 时走**完全相同的基线公式分支**（使原测试 4、5 关于 `len(normal_idx)*dt` 时长与预存在报警 `0.0s` 行为的旧契约断言继续原样通过、一字不改）；
  - 仿真生产路径 `evaluate_methods` 始终传入 `event_id_seq` 等扩展参数，产出上述 R11-R1 事件级真实时间口径指标；
  - 文档、正文与 PR 描述中明确声明：R11-R1 正式汇总指标（`perSeedRuns1Hz` 与 `scenariosAggregated`）全部采用 R11-R1 口径，旧版 `compute_run_metrics` 默认分支仅为不破坏外部直接函数调用契约的兼容层，不作为本阶段结果口径。

### 7.4 5 种子聚合与 S9 专项披露

`aggregate_seed_runs` 对全部 11 个场景、4 个方法输出：
- 所有核心工程指标的 **`mean`、`std`（总体标准差，与基线 `_mean_std` 一致）、`worst`（FAR/误报频率/误报时长/漏检率/延迟等取最大最差值）以及 `per_seed` 数组**（5 个独立种子按 `TEST_SEEDS` 顺序逐一列出）：
  - `point_far_pct_mean / _std / _worst / _per_seed`（原键保留并新增 `_per_seed`）
  - `false_alarm_events_per_hour_mean / _std / _worst / _min / _per_seed`（补齐 `std` 与逐种子值）
  - `false_alarm_events_mean / _std / _worst / _per_seed`、`alarm_count_mean / _std / _worst / _per_seed`
  - `false_alarm_duration_s_mean / _std / _worst / _per_seed`、`false_alarm_duration_ratio_pct_mean / _worst`
  - `alarm_recurrence_per_hour_mean / _std / _worst`、`chatter_retrigger_count_total`、`zero_span_event_count_total`、`false_alarm_zero_span_count_total`
  - `conditional_first_exceed_delay_s_mean / _std / _worst`（保留原键，条件为已出现首越限的种子）、`conditional_confirm_delay_s_mean / _std / _worst`（保留原键，严格为检出种子的条件均值，未检出为 `None`），并新增同值别名 `alarm_confirmation_delay_s_mean / _std / _worst` 以对应指标中文标准名；
  - `point_mdr_pct_mean / _std / _worst`、`point_mdr_valid_obs_pct_mean / _std / _worst`、`point_mdr_time_weighted_pct_mean`、`detected_events`、`total_events`、`event_mdr_pct`、`fault_episodes_total_sum / _detected_sum / _missed_sum`、跨种子合并的 `missed_fault_episodes_total` 与含 seed 标签的漏检事件列表。
- M4 附加：`attribution_accuracy_pct`、`uncertain_attribution_rate_pct`、`attribution_labels`（5 个种子主标签组成的 list，保持原测试契约）、`attribution_label_counts`、`event_attribution_accuracy_pct`（跨种子故障重叠事件口径）、`uncertain_point_ratio_pct_mean` 与 `uncertain_event_ratio_pct_mean`（分母全空时 `None`）。
- **S9 报告强制完整披露**：5 个独立测试种子各自的 `point_far_pct`、`false_alarm_events_per_hour`、`false_alarm_events`、`alarm_count`、`false_alarm_duration_s`、`false_alarm_mean_span_s`、事件逐条起止与时长清单，以及均值、标准差、最差值，全部同时写入正文表格、实验报告与差异报告。

---

## 8. 兼容包装函数 `apply_timestamp_persistence` 规则

保留该公共函数签名 `(timestamps, raw_seq, persist_duration_s=PERSIST_DURATION_S, expected_dt_s=None)`：
- 当显式传入 `expected_dt_s`（内部生产路径及新专项测试均显式传入 `1/fs`）时：`max_gap_s = 1.5 * expected_dt_s`，按严格递增真实时间戳连续 `raw=True` 链跨度 `t - onset_t >= persist_duration_s` 确认（缺失/False 断链、跳变断链、重复/回退时间戳不推进确认并清空链锚点）。例如 1 Hz 下 `[0,100]` 全 True 输出 `[False, False]`，不可能靠跳变确认。
- 当未传 `expected_dt_s`（兼容外部旧直接调用）时：取严格相邻正差值的中位数 `med_dt`（若无正差值则取 `persist_duration_s`），`max_gap_s = min(1.5 * med_dt, 2.0 * persist_duration_s)`，保持原测试 6 `ts=[0,5,10,15,20], raw=[F,T,T,F,T]` → `[F,F,T,F,F]` 的原行为。该包装仅用于兼容与单元契约，正式 R11-R1 实验结果由三层通道状态机产出。

---

## 9. 逻辑自检与测试验证计划（先于接入仿真执行）

在设计冻结后、修改 `simulate_lubrication_diagnosis.py` 前，执行并落盘 `evidence/state_machine_logic_selfcheck.json`：

1. **转移表穷举覆盖**：5 个状态 × 9 个输入类别（45 格）加上 `PENDING×EX` 持续时长 `>= 3s` 子分支（格内代表用 `< 3s`）与 `RECOVERING×BEL` 恢复时长 `< recovery_s` 子分支（格内代表用 `>= recovery_s`），共 **47 个可达转移叶**（锚点约束说明：`IDLE` 的 `onset_t` 恒为 `None`，故 `IDLE×EX` 首点 `dur_s=0` 只进 `PENDING`；`ACTIVE`/`HOLD_INVALID` 的 `recov_start_t` 在进入首个 `BEL` 前恒为 `None`，故其单步 `C8` 只进 `RECOVERING`，而 `RECOVERING` 已携带非空 `recov_start_t` 因此同时存在达/未达恢复阈值两叶——47 个转移叶全部实际可达），自检要求 **47/47 逐一构造前缀并断言精确期望输出**。
2. **双实现独立交叉验证**：将 `alarm_state_machine.py` 的生产实现与自检脚本中**独立编写的函数式参考模型**（显式区间链扫描 + 规则表，不共享任何代码）在 **≥ 200 万个随机对抗采样点**上逐字段比较 `(state, alarm, exceed, below_rel, dur_s, recov_s, hold_s, retrigger, release_reason)`，要求 **0 不一致**。
   - 对抗输入分布混合：规则 3s 越限、窄滞回带驻留、单样本/多帧缺失（含长缺失超预算）、采样空洞跳变（`2s/10s/50s/1000s`）、重复时间戳、连续回退后部分恢复（专门验证高水位时钟）、停机 `enabled=False` 切换、`lt/abs_gt` 三模式全覆盖、多采样率（`0.2, 1, 2, 5, 10 Hz`）。
3. **不变量属性检查**（对抗点全量逐点检查，要求 0 违规）：
   - `I1`：`state ∈ {0,1}` 时 `alarm == 0`；`state ∈ {2,3,4}` 时 `alarm == 1`。
   - `I2`：`exceed == 1` 必须有 `enabled and data_valid and ts_ok and ex`；任何缺失/无效时间戳/未使能点 `exceed == 0` 且 `dur_s == 0`。
   - `I3`：任何 `dur_s > 0` 的前一行也必然是有效越限行（且当前行 `ts_ok`、间隔 `<= max_gap_s`），且 `dur_s` 等于从链起点到当前的真实时间差（独立重算链跨度核对）。
   - `I4`：任何从非锁存到 `alarm=1` 的上升沿，本行 `state` 必须从 `PENDING` 或 `IDLE` 变为 `ACTIVE` 且本行满足 `ex` 且有效链真实跨度 `>= persist_s`（绝不存在未确认直接变 `alarm=1` 的边）。
   - `I5`：`recov_s > 0` 仅出现在 `state == RECOVERING` 且当前为连续 `bel` 行；`state == IDLE` 时 `recov_s == 0`。
   - `I6`：每次非空 `release_reason` 都对应本行脱离锁存态（`state` 变为 `IDLE` 或跳变重启的 `PENDING`，输出 `alarm == 0`）；反之，`alarm` 从上一行 `1` 变成本行 `0` 必有非空 `release_reason`。
   - `I7`：`retrigger == 1` 当且仅当上一状态为 `RECOVERING` 且本行有效越限转入 `ACTIVE`。
   - `I8`：跨通道隔离——两路不同随机序列分别送入两个通道实例，其输出与各自单独运行结果逐位相等（证明零共享状态）。
   - `I9`：交替越限免疫——`tb` 奇数秒越限、`flow` 偶数秒越限（任意错相占空比 < 100% 周期，且每通道单次连续跨度 `< 3s`）跑任意长度，两通道 `state` 永远到不了 `ACTIVE`，融合 `alarm` 恒为 `0`。
   - `I10`：不同采样率（`0.5, 1, 2, 5, 10 Hz`）下从同一物理起点 `t_on` 起连续有效越限，首次确认时刻的真实时间 `t_confirm - t_on` 落在 `[3.0, 3.0 + dt)` 区间（离散采样物理下界与上界严格一致，不靠点数近似）。

## 10. 风险与诚实披露声明

- 本修复针对报警持续性与误报工程边界，不宣称消除 S9 的物理参数失配偏差（`heat_mult=1.10` 等导致的观测器偏置依旧存在，S9 仍有一定误报事件与误报持续时间，全部公开）。
- S8 耦合抵消不可辨识反例预计在 `M4` 继续保持低/零检出（若重跑结果有变将按实测如实报告，不预设必然通过，但绝不修改阈值去迎合）。
- S6 与 S10 的不确定归因标签为**物理传感器配置决定的科学结论**，不是算法缺陷；修复后与 R11-R 一样保留 `thermal_residual_ambiguous` 及 `uncertain_attribution_rate_pct = 100%`，同时杜绝把缺失期保持点当作新证据。


---

## 附录 A. 第二轮状态机设计变更（Content-R11-R1 第二轮红队修复）

本附录与《第二轮修复设计评审》（`REDTEAM_ROUND2_DESIGN_REVIEW.md`）配套，记录第二轮修复相对 R11-R1 首轮设计的增量变更。所有变更不改变 5 态结构、不改变冻结阈值（`CALIB_MARGIN_FACTOR=1.06`、`persist_s=3.0s`、释放去抖时间预算、最大允许间隔因子 `MAX_GAP_FACTOR=1.5`），也不改变 `TRAIN/CALIB/TEST` 种子集。

### A.1 四个正交概念的严格分离

第二轮设计评审明确将以下四件事分开建模，禁止混为一个布尔量：

1. **设备采样时间戳 `t`（`ts`）**：决定物理持续时间 `dur_s` 与采样间隔有效性。只有满足有限值且严格递增（`t > last_t`）且相对前一行有效间隔不超过 `max_gap_s = 1.5 * expected_dt_s` 的时间戳，才构成有效物理时间推进；`ts_ok=False`（重复、回退、`NaN`、`Inf`、`None`）时一律清空 `onset_t` 与 `recov_start_t`、`dur_s=0.0`、不推进高水位 `last_t`。
2. **本地单调接收时钟 `rx_now_s`（默认 `time.monotonic()`）**：衡量距最近一次收到「时间戳有效且数据有效且工况启用」的新数据实际流逝了多少真实物理秒，与设备采样时间戳是否冻结、回退或重复帧数无关（2 帧间隔 10s 与 20 帧间隔 0.1s 在单调时钟下等价判定超时，绝不把重复帧数直接折算成物理秒）。
3. **数据有效性（`data_valid` 且 `score` 为有限值，记 `data_ok`）与数据质量状态 `data_quality`**：`data_quality` 覆盖全部 6 个代码枚举值——C1 时间戳异常分支（`ts_ok=False`）只会出现 `ts_invalid`（时间戳非有限或非递增且未超单调时钟预算）、`data_timeout`（启用态下超预算失效）、`regime_inactive`（`enabled=False` 下超预算退出）；`ts_ok=True` 分支按优先级取 `regime_inactive`（`enabled=False`，C2）、`time_gap_jump`（`dt > max_gap_s + EPS`，C5）、`missing_data`（启用态但数据缺失/无效，C3/C4）或 `ok`（正常有效观测，C7–C9）（代码第 214/221/224 与 328–335 行）。配套输出 `diag_valid = 1 if data_quality == "ok" else 0`（1 表示本帧存在基于新鲜有效观测数据的诊断依据，0 表示本帧无有效新诊断依据），与 `alarm` 锁存输出严格分离。
4. **工况启用状态（`enabled`）**：决定超时后走正常工况域退出（`regime_exit`）还是故障域数据失效保护（`data_invalid_timeout`），也决定非超时的短窗口内是否暂时保留锁存以防瞬态误释放。

### A.2 C1 分支与单调时钟超时保护真值表（P1-2）

设 `last_fresh_rx` 为最近一次「时间戳有效且数据有效且 `enabled=True`」帧的本地单调接收时刻，`stale_s = rx_now - last_fresh_rx`，默认超时预算 `data_timeout_s = persist_s = 3.0s`，严格超时判据为 `stale_s > data_timeout_s + EPS`（代码 `alarm_state_machine.py` 第 206 行）。

- **非超时窗口内（含 `ts_ok=False` 或启用态下 `data_valid=False` 但 `stale_s` 未超预算）**：保持原 `state` 与锁存 `alarm`（`PENDING` 保持 `PENDING` 但 `dur_s=0`、`alarm=0`；`ACTIVE/RECOVERING/HOLD_INVALID` 保持原锁存但 `dur_s=0`），`onset_t=None`、`recov_start_t=None`（因此恢复去抖计时器在无效期完全不推进，**绝不伪报 `recovered`**），输出 `data_quality='ts_invalid'`、`diag_valid=0`、`release_reason=''`。即使 `enabled=False` 出现在短暂无效窗口内，也不会在未超时前误清锁存。
- **超时后且 `enabled=False`**（或锁存态处于非启用域且单调时钟超预算）：强制转 `IDLE`（`st'=0, alarm=0, dur_s=0`），清空缺失保持锚点 `last_valid_t=None`（高水位 `last_t` 不回退；`last_fresh_rx` 保留最后有效新数据的单调时刻以持续统计 `stale_s`），`release_reason='regime_exit'`（仅对原先处于锁存态的通道给出；若原已是 `IDLE` 则给空串，避免重复制造释放事件），`data_quality='regime_inactive'`、`diag_valid=0`。**这消除了旧实现中「时间戳一冻结就永久屏蔽 `regime_exit`、非启用工况仍无限期锁存报警」的缺陷。**
- **超时后且 `enabled=True`**：强制转 `IDLE`（`st'=0, alarm=0, dur_s=0`），清 `last_valid_t=None`（使后续缺失保持预算不再引用失效前锚点；高水位 `last_t` 不回退），`release_reason='data_invalid_timeout'`（仅当原 `state != ST_IDLE` 时给出；持续处于 `IDLE` 的后续超时不重复发释放原因），`data_quality='data_timeout'`、`diag_valid=0`。**绝不输出 `recovered`**——数据失效解除不等于设备故障已恢复。
- **恢复有效时间戳后**：第一帧有效新数据以 `dur_s=0` 建立全新证据起点（`last_t=t`、`last_valid_t=t`、`onset_t` 重新按当前 `score` 起算），绝不继承失效前的持续时间；后续须重新积累满 3.0s 连续有效越限才能再次进入 `ACTIVE`。状态机输出的 `dur_s` 精确定义为「**本帧当前超阈证据链的持续时间**」（代码第 326 行：`dur_s = t - onset_t` 仅当本帧 `ts_ok` 且 `ex=True`（当前超阈成立）且 `onset_t` 非空时非零；在 C1 无效时间戳、滞回带保持（非 `ex` 非 `bel`）、恢复去抖（`bel`）、缺失保持、工况未启用或跳变帧，`dur_s` 一律为 `0.0`，而 `alarm` 锁存由 `state` 独立保持）。测试中对 `dur_s` 的断言与该精确定义一致。

| 场景（`ts_ok=False` 或数据无效） | 单调时钟状态 | 旧实现（首轮 HEAD）行为 | 第二轮修复后行为 |
|---|---|---|---|
| `PENDING`（`t=2.0` 已积累 `dur_s=2.0s`）后连续重复 `t=2.0` 20 帧，本地单调时钟每帧推进 0.2s（`rx=2.1..5.9`） | 自 `last_fresh_rx=2.0` 起 `stale_s` 在 `rx>5.0` 后超过 3.0s 预算 | 20 帧全程停留在 `PENDING (state=1)`，`R=''`，`dur_s=0`，无任何超时复位机制 | 前 15 个重复帧（`rx=2.1..4.9`，`stale_s<=2.9s`）保持 `PENDING, dur_s=0`；第 16 个重复帧（`rx=5.1`，`stale_s=3.1s>3.0s`）转 `IDLE, alarm=0, R='data_invalid_timeout', dq='data_timeout'`，后续 IDLE 重复帧 `R=''` |
| `ACTIVE (alarm=1)` 后 `t` 冻结、`enabled=False` | `stale_s` 超过 3.0s 预算 | 永久卡在 `ACTIVE, alarm=1, R=''`（`regime_exit` 被屏蔽） | 未超时前保持锁存；超预算后转 `IDLE, alarm=0, R='regime_exit', dq='regime_inactive'` |
| `ACTIVE (alarm=1)` 后 `t` 冻结、`score < release_th` 或 `data_valid=False` | `stale_s` 超过 3.0s 预算 | 永久卡在 `ACTIVE, alarm=1, R=''`，无任何数据失效保护 | 冻结期绝不报 `recovered`；超预算后转 `IDLE, alarm=0, R='data_invalid_timeout'`，不伪报 `recovered` |
| 连续 20 帧重复 `t` 但本地单调时钟仅推进约 0.2s（高密度突发帧） | `stale_s` 远小于预算 | 保持锁存，`dur_s=0` | 同样保持锁存、`alarm` 不变、帧间融合事件号稳定（`dur_s=0` 仅表示本帧无新增有效时间推进） |
| 恢复有效时间戳（`t` 重新严格递增） | `rx_now` 恢复正常 | 依赖残留 `last_valid_t` 判定间隔 | `last_valid_t` 已在超时时清空或重新以当前 `t` 对齐，从 `dur_s=0` 重新积累满 3.0s 才确认报警 |

### A.3 `MethodFusion` 事件号不变量（P1-1）

旧实现（首轮 `5465db6` 基线 `MethodFusion.step` 第 344–355 行）将 `event_id` 的清零/分配放在 `if ts_ok_row:` 内，却在 `else`（`ts_ok_row=False`）分支中照常输出 `alarm = int(ch_alarm_mask != 0)` 与 `event_id = self.cur_event_id if alarm else 0`，产生两个可复现破坏点：

- **Repro A**：某通道在 `ts_ok_row=False` 行首次满足 3.0s 持续条件进入 `ACTIVE`（另一通道 `t` 回退导致整行 `ts_ok_row=False`），输出 `alarm=1` 而 `cur_event_id` 仍为 0 → `event_id=0`，事件切分器抛出 `ValueError`。
- **Repro B**：事件的解除发生在 `ts_ok_row=False` 行，`cur_event_id` 未清零（残留 1）；后续 `ts_ok_row=False` 行再次出现 `alarm=1` 时直接复用已解除的事件号 `1` → 新事件 `event_id` 非严格递增，事件切分器抛出 `ValueError`。

第二轮修复（`alarm_state_machine.py` 第 448–455 行）将事件号维护移出 `if ts_ok_row:` 块，对**每一行无条件执行**：

1. 先计算本行锁存掩码 `ch_alarm_mask` 与 `alarm = int(ch_alarm_mask != 0)`（与 `ts_ok_row` 无关）；
2. 若 `alarm == 0`：无条件 `self.cur_event_id = 0`；
3. 若 `alarm == 1` 且 `self.cur_event_id == 0`（表示当前不处于任何已开启事件中）：无条件 `self.next_event_id += 1; self.cur_event_id = self.next_event_id`；
4. 输出行 `event_id = self.cur_event_id if alarm else 0`。

由此对任意输入序列（含时间戳回退、NaN/Inf、跨通道独立时戳）恒成立：`alarm == 1 ⇔ event_id > 0`；任意两个不同连续事件的事件号严格满足 `eid_{k+1} = eid_k + 1` 严格递增；已解除事件号永不复用；单通道与融合层的持续时间累计器从不跨通道共享。
