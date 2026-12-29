# Content-R11-R1 阶段 A 只读审计报告：报警持续性与工程误报边界

- **阶段标识**：`Content-R11-R1`（阶段 A：只读审计，**未修改任何业务代码、阈值、测试断言或既有报告**）
- **分支**：`fix/r11-alarm-persistence`
- **基线核验**：
  - PR #84（`Content-R11: 工业时序数据分析与过程诊断（12 篇文章 + 30 篇论文 + 综合案例）`）GitHub API 实测 `state=MERGED`，`mergedAt=2026-12-26T14:08:04Z`；
  - PR #84 合并提交 `86b1984fc8876682794f7adc3aae9a389ee6f9b6` 与执行时最新 `origin/main` HEAD **完全一致**（`git rev-parse origin/main` = `86b1984fc8876682794f7adc3aae9a389ee6f9b6`）；
  - 本地原主工作区停留在旧分支 `security/csp-and-dynamic-execution-hardening` 且存在大量未提交改动。为保护该未提交状态并避免混入无关改动，本次在同一仓库的隔离 Git worktree 中从 `origin/main` 建立 `fix/r11-alarm-persistence`；原主工作区文件、分支、索引均未触碰。
- **工作区与数据边界**：未访问任何其他工业项目目录，未引入真实企业数据；以下全部数值均来自仓库内**合成物理机理仿真**（`synthetic_physics_informed_simulation`）与函数最小反例。
- **机器可读证据**：`evidence/stage-a-audit-reproductions.json`（由只读脚本直接调用原函数输出，所有最小复现表均可在内存中重算）。
- **R11-R 历史保护**：`history_r11_r/` 通过 `git show 86b1984:<path>` 字节流归档了 R11-R 的 16 份原始产物/报告/正文/静态页/冻结证据（含 `results_summary.json`、`results_summary.csv`、`pointwise_alarms_1hz.csv.gz`、两张 SVG、`R11_CONTENT_REPORT.md`、`baseline.json`、`evidence/case-recompute.json` 等），并逐文件记录 SHA-256 与 Git blob SHA-1（`history_r11_r/archive_manifest.json`）；原位置历史报告 `R11_CONTENT_REPORT.md` 与 `evidence/*.json` 在本次修复中保持不变。

---

## 1. 基线自洽性结论：产物未过期，缺陷就在当前算法与审计契约中

只读核对得到三个关键事实（证据字段 `savedArtifactConsistency`）：

1. 磁盘上的 `results_summary.json` 与当前源码 `sim.run_all(write_outputs=False)` 输出 **完全相等**（`True`）。
2. `pointwise_alarms_1hz.csv.gz` 共 **33,000 行**（11 场景 × 5 测试种子 × 600 点），4 个方法的 `*_alarm` 列与 `sim.apply_timestamp_persistence(ts, *_raw, 3.0)` 逐点比对，偏差数均为 **0**（M1/M2/M3/M4 全部为 0）。
3. 现有 `independent_metrics_audit.py` 在同一基线上返回 `ok=True`、`perSeedMethodChecks=220`、`aggregatedMethodChecks=44`、`mismatchCount=0`；`content_audit.py --ci` 为 `PASS (areas=10 blockers=0 warnings=157 manualReviews=4)`，`resource_budget.py --check` 为 `PASS (blockers=0)`，`pages_publish_artifact.py --check` 为 `PASS files=379 bytes=9455542`。

**含义**：R11-R 的产物忠实反映了当前算法；现有独立审计与内容门禁在数学自洽层面全部通过，却无法发现报警持续性、跨通道累积与误报负担定义上的工程缺陷。此外实测白名单产物字节为 `9,455,542 B`，而历史 `R11_CONTENT_REPORT.md` 记为 `9,461,722 B`（历史报告时点值与后续基线提交后状态存在轻微漂移，本任务原样保留该历史报告、不覆写）。

---

## 2. 涉及代码、函数位置与完整调用链

以下行号经 Python `inspect.getsourcelines` 在基线提交 `86b1984` 上实测核对：

### 2.1 文件与函数行号表

| 文件 | 对象 | 行号范围 | 职责 |
| --- | --- | --- | --- |
| `docs/content/robotics-r11/case/simulate_lubrication_diagnosis.py` | 常量 `TRAIN_SEEDS` / `CALIB_SEEDS` / `TEST_SEEDS` | 40–42 | 训练 `[10001,10002]`、校准 `[20001,20002]`、测试 `[30001..30005]` |
| 同上 | `PERSIST_DURATION_S` / `EWMA_TAU_S` / `NOMINAL_FS_HZ` | 44–48 | 名义 1 Hz、`tau=4.0s`、持续窗口 `3.0s` |
| 同上 | `simulate_latent_10hz` | 125–320 | 10 Hz 潜过程、11 个场景物理注入 |
| 同上 | `sample_from_latent` | 323–400 | 抽取到目标采样率；366–369、383、387：缺失事件仅将 `bearing_temp` 置 `None` 并置 `missing=True` |
| 同上 | `fit_and_calibrate_models` | 429–632 | 仅用训练集拟合均值/协方差/基线，仅用校准集 99.5% 分位 + 6% 裕度冻结阈值 |
| 同上 | `apply_timestamp_persistence` | **635–650** | 单一 `onset_t` 时间差判定 `t - onset_t >= persist_duration_s`（核心缺陷函数） |
| 同上 | `compute_run_metrics` | **653–737** | 点级 FAR/MDR、误报事件数、延迟、多数票归因（指标口径缺陷） |
| 同上 | `evaluate_methods` | **740–908** | M1–M4 滤波与原始标志（772–861）、统一持续判定调用（863–866）、指标（869–879）、逐点行构造（881–897） |
| 同上 | `aggregate_seed_runs` | 911–987 | 跨 5 种子聚合均值/标准差/最差值，遗漏 `pre_fault_alarm_active` |
| 同上 | `write_svg_comparison` / `write_svg_sampling` | 990–1051 / 1054–1092 | 生成 `fig1_lubrication_comparison.svg` / `fig2_sampling_tradeoff.svg` |
| 同上 | `run_all` | 1095–1270 | 训练/校准冻结 → 5 种子 11 场景 → 采样率敏感性/消融 → 落盘（1219–1268） |
| `case/independent_metrics_audit.py` | `audit_pointwise_evidence` | 34–196 | 读取 `.csv.gz` 与 `results_summary.json` 比对（不导入仿真源码） |
| `case/verify_recompute.py` | `main` | 19–89 | Stage A 确定性重跑比对；Stage B 调用独立审计；68–79 覆写 `docs/content/robotics-r11/evidence/case-recompute.json` |
| `case/test_case_r11.py` | `TestLubricationDiagnosisCaseR11R` | 14–126 | 10 个 `unittest` 用例；未注册进 `scripts/run_tests.py`（当前正式注册表实测为 **117 套**） |

### 2.2 逐点数据生成与报警状态判定调用链

```text
run_all(write_outputs=True/False)                                  [1095–1270]
 ├─ simulate_latent_10hz(sc_name, seed=s*100 + sc_idx)             [125–320]  10 Hz 潜状态 + 场景注入
 │   └─ S6: 随机丢包标志（缺失概率 8%）；fault_active = (t >= fault_start_s)
 ├─ sample_from_latent(lat, fs=1.0, noise_seed=...)                [323–400]
 │   └─ 测量噪声 → bearing_temp=None (仅温度缺失，366–369)；r["missing"]=True (387)
 ├─ fit_and_calibrate_models(train_1hz, calib_1hz)                 [429–632]
 │   └─ 冻结 r_thresh=2.8, q_thresh=3.0, tb_thresh=3.0 等阈值（仅校准集，不用测试集）
 └─ evaluate_methods(sampled, frozen_models_1hz)                   [740–908]
     └─ for r in rows:                                             [772–861]
         ├─ tb_val = last_tb if tb_raw is None else tb_raw         [774]   ← 缺失前值填充
         ├─ M1 a1 = dp/tb_val/flow/ppost 阈值 OR                    [780–785] ← 4 通道布尔 OR
         ├─ M2 T² = _compute_m2_t2(r, tb_val, m2) → EWMA → a2      [789–796] ← 用填充后 tb_val
         ├─ M3 z_tb 用 tb_val，与 dp/q EWMA 做 OR → a3             [799–818] ← 3 通道布尔 OR
         ├─ M4 热平衡观测器 tb_obs 固定 dt 积分推进                  [825]    ← 缺失期仍积分
         │   ├─ if tb_raw is not None: 更新 ewma_m4_tb              [827–829] ← 缺失时冻结不衰减
         │   ├─ ewma_m4_r / ewma_m4_q 更新或衰减                    [831–839]
         │   ├─ clog_alarm / flow_alarm / tb_alarm                  [841–843] ← 局部布尔量，未导出
         │   ├─ a4 = clog_alarm or flow_alarm or tb_alarm           [844]    ← 跨通道先 OR 后持续!
         │   └─ m4_attr_raw 按当点瞬时 EWMA 比较给标签               [849–861] ← 归因与持续证据脱钩
     ├─ confirmed_alarms[m] = apply_timestamp_persistence(...)     [863–866]
     │   └─ for t, flag: if flag: t - onset_t >= 3.0 else reset    [642–649] ← 无缺失/间隔/乱序检查
     ├─ compute_run_metrics(..., confirmed_seq=confirmed_alarms)   [870–879 → 653–737]
     │   ├─ point_far_pct = fa_points / len(normal_idx)            [669–670]
     │   ├─ fa_events 在 fault_active 边界强制 in_ep=False 切分      [673–685] ← 固定 len*dt 时长
     │   ├─ first_exceed/confirm_delay 取故障窗内首个 True 时间差     [698–705] ← 预先存在报警算 0s 延迟
     │   └─ M4 归因取 confirmed 点的标签众数                        [723–735]
     └─ pointwise 行（13 列，无 missing/通道有效位/单通道证据/状态机状态） [881–897]
         └─ write_outputs 写入 .csv.gz、results_summary.json/.csv、SVG [1219–1268]

independent_metrics_audit.audit_pointwise_evidence(case_dir)        [34–196]
 ├─ csv.DictReader 读 .csv.gz，按 (scenario, seed) 分组（保持文件行序，不校验时间排序）[43–47, 62–68]
 ├─ 只信任并消费 CSV 已有的 m*_alarm / m*_raw 列重算 FAR/MDR/延迟/事件数 [74–138]
 └─ 与 results_summary.json 的 perSeedRuns1Hz / scenariosAggregated 比对 [140–186]
```

---

## 3. 缺陷 A 复现：热残差越限后，连续 3 个缺失采样仍确认报警

### 3.1 根因定位（4 个环节叠加）

1. **缺失时 EWMA 冻结而非失效**：`evaluate_methods` 第 827–829 行只在 `tb_raw is not None` 时更新 `ewma_m4_tb`；缺失时该 EWMA **原值冻结、不衰减**，第 843 行 `tb_alarm = abs(ewma_m4_tb) > m4["tb_thresh"]` 在随后的缺失采样上继续保持 `True`，第 844–845 行继续把 `a4=True` 写入 `m4_raw`。
2. **热平衡观测器在缺失期盲目积分**：第 825 行 `tb_obs` 按固定 `dt` 继续推进，但没有有效温度测量修正，残差序列在恢复采样后出现非物理跳变。
3. **前值填充污染 M1/M2/M3**：第 774 行 `tb_val = last_tb if tb_raw is None else tb_raw` 把最后一个温度值无限期当作当前实测值，M1 直接用于阈值（782 行），M2 用于 $T^2$（790 行），M3 用填充值继续更新 `ewma_m3_tb`（805、808 行）。缺失样本不仅没有标为无效，反而持续作为越限证据参与滤波。
4. **持续判定函数对缺失与时间连续性完全失明**：`apply_timestamp_persistence`（635–650 行）签名为 `(timestamps, raw_seq, persist_duration_s=3.0)`，没有 `valid_mask` / `missing` 参数；实测传入 `valid_mask=` 抛出 `TypeError: apply_timestamp_persistence() got an unexpected keyword argument 'valid_mask'`。只要 `flag` 为真，`onset_t` 就保留，直接计算 `t - onset_t`。

### 3.2 最小复现 A-1（端到端 `evaluate_methods`，真实校准模型、不改任何阈值）

**构造方式**：取 `S1_normal_thermal_ramp` 的 1 Hz 采样（`latent seed=999001, noise_seed=999002`），`fault_active` 全部置 `False`；仅对 `t=0,1,2` 的 `bearing_temp` 加 `+30°C`，对 `t=3,4,5,6` 设 `bearing_temp=None, missing=True`。阈值使用 `TRAIN_SEEDS` 拟合 + `CALIB_SEEDS` 校准得到的冻结模型（`r_thresh=2.8, q_thresh=3.0, tb_thresh=3.0, persist=3.0s`）。

```python
smp = sim.sample_from_latent(
    sim.simulate_latent_10hz('S1_normal_thermal_ramp', seed=999001), fs=1.0, noise_seed=999002)
rows = [dict(r, fault_active=False) for r in smp['rows']]
for i in (0, 1, 2):
    rows[i]['bearing_temp'] += 30.0
for i in (3, 4, 5, 6):
    rows[i]['bearing_temp'] = None
    rows[i]['missing'] = True
res, pw = sim.evaluate_methods(dict(smp, rows=rows, fault_start_s=None, fault_type='none'), models)
# pw 每行: [seed, scenario, t, fault_active, m1_raw, m1_alarm, ..., m4_raw(10), m4_alarm(11), m4_attr(12)]
```

**实测输出**：

| idx | t (s) | bearing_temp 存在 | m4_raw（1/0） | m4_alarm（1/0） | 说明 |
| ---: | ---: | :---: | ---: | ---: | --- |
| 0 | 0.0 | 是 | 0 | 0 | 正常 |
| 1 | 1.0 | 是 | 0 | 0 | 正常 |
| 2 | 2.0 | 是 | 1 | 0 | **唯一一个有效热残差越限样本**（`onset_t=2.0`） |
| 3 | 3.0 | **否（缺失）** | 1 | 0 | 第 1 个缺失样本，冻结的 EWMA 使 `m4_raw` 仍为 1 |
| 4 | 4.0 | **否（缺失）** | 1 | 0 | 第 2 个缺失样本 |
| **5** | **5.0** | **否（缺失）** | **1** | **1** | **第 3 个连续缺失样本：`5.0 - 2.0 = 3.0s`，错误确认报警！** |
| 6 | 6.0 | **否（缺失）** | 1 | 1 | 第 4 个缺失样本，报警继续保持 |
| 7 | 7.0 | 是 | 1 | 1 | 恢复采样后继承此前的虚假持续性 |

**结论**：从第 2 秒唯一的 1 个有效越限样本出发，后续没有任何新的热测量，仅靠连续 3 个缺失采样就在 `t=5.0s` 完成了“持续 3 秒”确认。Dot 报告的缺陷 A 得到精确复现。

### 3.3 最小复现 A-2（单次温度尖峰 + 连续缺失，M1/M2/M3 同时虚假确认）

`rows_sp` 仅在 `t=0` 令 `bearing_temp=90.0°C`，`t=1..5` 全部 `bearing_temp=None, missing=True`（其余通道保持 S1 正常采样值）：

| idx | t (s) | 温度存在 | m1_raw / m1_alarm | m2_raw / m2_alarm | m3_raw / m3_alarm | m4_raw |
| ---: | ---: | :---: | --- | --- | --- | ---: |
| 0 | 0.0 | 是 | 1 / 0 | 1 / 0 | 1 / 0 | 0 |
| 1 | 1.0 | 否 | 1 / 0 | 1 / 0 | 1 / 0 | 0 |
| 2 | 2.0 | 否 | 1 / 0 | 1 / 0 | 1 / 0 | 0 |
| **3** | **3.0** | **否** | **1 / 1** | **1 / 1** | **1 / 1** | 0 |
| 4 | 4.0 | 否 | 1 / 1 | 1 / 1 | 1 / 1 | 0 |
| 5 | 5.0 | 否 | 1 / 1 | 1 / 1 | 1 / 1 | 0 |

单个尖峰采样之后连续 3 个缺失样本，M1、M2、M3 三者同时确认报警（第 3 个缺失点 t=3.0s 全部 `*_alarm=1`），说明缺失传播不是 M4 独有，而是共性状态管理缺陷。

### 3.4 全量 S6 缺失期污染统计

直接对齐 `sample_from_latent` 中 `bearing_temp is None` 的真实缺失时刻与 CSV 逐点列（证据 `defectA.s6MissingSampleContamination`）：

| 场景内种子 | 热温度缺失点数 | 缺失点上 `m4_raw=1` | 缺失点上 `m4_alarm=1` |
| ---: | ---: | ---: | ---: |
| 3000105 | 54 | 34 | 34 |
| 3000205 | 47 | 28 | 28 |
| 3000305 | 43 | 27 | 27 |
| 3000405 | 58 | 33 | 33 |
| 3000505 | 54 | 28 | 28 |
| **合计** | **256** | **150** | **150** |

S6 中有 **58.59%（150/256）的温度缺失采样点被标记为 M4 已确认报警**，而导出的 CSV 根本没有 `missing` 或通道有效位列，外部审查者无法从逐点文件识别这些点没有热温度观测。`test_missing_samples_handling_in_s6` 只断言 S6 检出事件数为 5/5，从未约束缺失点不能充当持续证据。

---

## 4. 缺陷 B 复现：热残差与流量交替越限累计成通用持续报警

### 4.1 根因定位

`evaluate_methods` 第 841–844 行先计算三个独立通道的越限标志 `clog_alarm`（过滤阻力，物理上对应压差/黏度/流量综合的滤芯堵塞通道）、`flow_alarm`（流量残差）、`tb_alarm`（热残差），随后在第 844 行**先做布尔 OR** `a4 = clog_alarm or flow_alarm or tb_alarm` 存入 `raw_alarms["M4..."]`（845 行），第 863–865 行再对这条已经混合的布尔序列统一跑 `apply_timestamp_persistence`：

- 混合后的 `raw_seq` 只有一个共享的 `onset_t`（641 行）。只要任一通道在任一时刻为真，`onset_t` 就不重置。
- 通道 A 越限建立的 `onset_t` 被通道 B 后续的越限“接力”使用，完全没有“同一通道持续 3 秒”的约束。
- M1（780–785 行对 dp、tb、flow、ppost 做 OR）和 M3（809–813 行对 dp、q、tb 做 OR）存在完全相同的“先跨通道 OR、后时间持续”结构。
- 局部通道布尔量 `clog_alarm` / `flow_alarm` / `tb_alarm` 未写入逐点输出，外部和独立审计无法核查各通道自身的持续时间。
- 归因进一步错位：`m4_attr_raw`（849–859 行）根据**当点**哪个通道为真给标签，`pointwise` 第 896 行又仅在 `confirmed_alarms[i]` 为真时输出该标签。于是一条由流量越限开启 `onset_t`、热残差恰好在确认瞬间为真的序列，会在确认点被打上 `thermal_residual_ambiguous` 标签——确认的证据来源与归因标签不对应。

### 4.2 函数级最小复现 B-1（交替采样与两段接力）

**逐样本交替**（每通道从不连续出现两次）：

- `timestamps = [0, 1, 2, 3, 4, 5]`
- `thermal = [T, F, T, F, T, F]`（最大连续跨度 **0.0 s**，最长连续样本数 **1**）
- `flow    = [F, T, F, T, F, T]`（最大连续跨度 **0.0 s**，最长连续样本数 **1**）
- 实际调用 `apply_timestamp_persistence(ts, [a or b for a,b in zip(thermal, flow)], 3.0)` 输出：
  **`[False, False, False, True, True, True]`（t=3.0s 确认）**。

**两段各 2 秒跨度的接力**：

- `thermal = [T, T, T, F, F, F]`（连续跨度 2.0 s < 3.0 s）
- `flow    = [F, F, F, T, T, T]`（连续跨度 2.0 s < 3.0 s，t=3 起跳与 t=0..2 无重叠持续）
- 输出同样为 **`[False, False, False, True, True, True]`（t=3.0s 确认）**。

### 4.3 端到端最小复现 B-2（真实 `evaluate_methods` + 冻结模型，无任何阈值修改）

为证明该缺陷在完整滤波链路中真实发生（而非仅是函数玩具例子），用束搜索在保持压阻比 $R_{\text{eff}} = \Delta p / (\mu Q)$ 不变的前提下搜索动作序列（从而排除滤芯阻力通道干扰）：

- `tb_pos`：`bearing_temp += 40.0`
- `tb_neg`：`bearing_temp -= 40.0`
- `flow_xlow`：`flow *= 0.15` 且 `delta_p *= 0.15`（同比例缩放，`R_eff` 不变）
- `flow_high`：`flow *= 1.6` 且 `delta_p *= 1.6`（同比例缩放，`R_eff` 不变）
- `neutral`：保持原 S1 采样值

**动作序列**：`['flow_xlow', 'tb_neg', 'tb_pos', 'flow_high', 'flow_xlow', 'neutral', 'tb_neg', 'flow_high']`
（基底：`S1_normal_thermal_ramp`，`latent seed=123456, noise_seed=123457`，`fault_active=False`；模型为原训练/校准集冻结模型，阈值不变。）

**实测输出**（`clog/flow/tb` 按原代码 831–843 行同式逐通道复算，与 `m4_raw/m4_alarm` 同序列）：

| idx | t (s) | 动作 | clog | flow | tb（热残差） | 组合 `a4` | m4_raw | m4_alarm | 逐点 `m4_attr` |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 0 | 0.0 | flow_xlow | 0 | 1 | 0 | 1 | 1 | 0 | none |
| 1 | 1.0 | tb_neg | 0 | 1 | 1 | 1 | 1 | 0 | none |
| 2 | 2.0 | tb_pos | 0 | 1 | 1 | 1 | 1 | 0 | none |
| **3** | **3.0** | flow_high | 0 | **0** | 1 | 1 | 1 | **1** | **`thermal_residual_ambiguous`** |
| 4 | 4.0 | flow_xlow | 0 | 1 | 0 | 1 | 1 | 1 | `flow_anomaly` |
| 5 | 5.0 | neutral | 0 | 1 | 0 | 1 | 1 | 1 | `flow_anomaly` |
| 6 | 6.0 | tb_neg | 0 | 1 | 1 | 1 | 1 | 1 | `flow_anomaly` |
| 7 | 7.0 | flow_high | 0 | 0 | 1 | 1 | 1 | 1 | `thermal_residual_ambiguous` |

**关键事实**：

- 最大单通道连续越限跨度：`clog = 0.0 s`（从未越限）、`flow = 2.0 s`（`t=0..2` 与 `t=4..6` 两段，中间 t=3 明确回落到 0）、`thermal = 2.0 s`（`t=1..3` 一段，t=4、5 回落到 0）。**没有任何通道达到 3 秒持续越限**。
- 在确认时刻 `t=3.0s` 本身，流量已经恢复（`flow=0`），热残差自本次连续越限起点 `t=1.0s` 起只持续了 `3.0 - 1.0 = 2.0s`；报警却被确认为 `1`，并在 t=4、5 热残差为 0 时继续靠流量维持。同时归因标签完全取决于瞬时优先级 `clog&flow` → `clog` → `flow` → `tb`（源码第 850–857 行，注意 `flow` 判定在 `tb` 之前）：确认瞬间 t=3 因 `flow` 已回落而报 `thermal_residual_ambiguous`，t=4–6 因 `flow` 瞬时恢复越限且 `clog=0` 而报 `flow_anomaly`，t=7 又跳回 `thermal_residual_ambiguous`——持续证据来自哪个通道与标签之间没有任何因果一致性。
- Dot 报告的缺陷 B 在真实 `evaluate_methods` 端到端路径中被确定复现。

---

## 5. 相关扩展缺陷与工程误报边界审计（C1–C8）

除 Dot 的两个核心缺陷外，只读审计确认以下直接决定本次验收条件的问题：

### C1. 异常时间戳（跳变、乱序、重复）直接制造或扭曲持续证据

`apply_timestamp_persistence` 不检查单调性与允许采样间隔，实测（证据 `timestampAndMetricDefects.timestampAnomalies`）：

| 场景 | 输入 `timestamps` | `raw_seq` | 当前 `confirmed` 输出 | 问题 |
| --- | --- | --- | --- | --- |
| 100s 大跳变 | `[0.0, 100.0]` | `[T, T]` | `[False, True]` | 仅 2 个样本、中间 100s 无观测也直接确认 |
| 跳过 3 个采样槽 | `[0.0, 4.0, 5.0, 6.0]` | `[T, T, T, T]` | `[False, True, True, True]` | t=1,2,3 未观测仍从 t=0 连续计时，t=4 即确认 |
| 乱序回退 | `[0.0, 1.0, 2.0, 0.2, 3.0]` | 全 `T` | `[F, F, F, F, True]` | 时间从 2.0 倒退到 0.2 后未重置 `onset_t=0`，t=3.0 确认 |
| 乱序高起点 | `[10.0, 5.0, 6.0, 7.0, 8.0]` | 全 `T` | 全 `False` | 首样本 t=10 设 `onset_t=10`，后续 t=5..8 全部负时间差，状态卡死 |
| 重复时间戳 | `[0, 1, 2, 3, 3, 3, 4]` | 全 `T` | `[F, F, F, T, T, T, T]` | 重复样本被当作独立确认点输出，点数与持续时间失真 |

### C2. 报警解除无独立判据与滞回：单样本清除制造“0s 跨度脉冲事件”

- `apply_timestamp_persistence` 第 647–649 行：只要某一个样本 `raw=False`，**立即**输出 `confirmed=False` 并清空 `onset_t`，没有释放阈值（滞回带），也没有恢复持续时间要求。
- 在 1 Hz 下，原始越限只需维持到第 4 个点（`t_onset+3s`，跨度 3.0s）即触发确认，第 5 个点一旦回落就解除，产生**仅含 1 个确认点、首末时间跨度 0.0s 的确认脉冲**。
- S9（`S9_model_mismatch_normal`）M4 在 PR #84 中点级 FAR 看似极低，实际报警事件负担由短脉冲与反复重触发主导（证据 `s9M4PerSeedEpisodeBurden`）：

| 测试种子 | 点级 FAR | 确认报警点数 | 误报事件数 | 误报事件频率 (次/h) | 各事件首末时间跨度 (s) | 0 跨度事件数 | 按样本宽度折算总时长 (s) |
| ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| 30001（场景种子 3000108） | 0.33% | 2 | 2 | 12.0 | `[0.0, 0.0]` | 2 | 2.0 |
| 30002（场景种子 3000208） | 2.67% | 16 | 6 | 36.0 | `[1.0, 0.0, 0.0, 4.0, 4.0, 1.0]` | 2 | 16.0 |
| 30003（场景种子 3000308） | 0.00% | 0 | 0 | 0.0 | `[]` | 0 | 0 |
| 30004（场景种子 3000408） | 0.67% | 4 | 1 | 6.0 | `[3.0]` | 0 | 4.0 |
| 30005（场景种子 3000508） | 0.00% | 0 | 0 | 0.0 | `[]` | 0 | 0 |
| **5 种子汇总/均值** | **均值 0.73%、标准差 1.00%、最差 2.67%** | — | **均值 1.8 次/10min** | **均值 10.8/h、标准差 13.36/h、最差 36.0/h** | 共 9 个事件中 **4 个（44.4%）首末跨度为 0s** | **4** | 平均 4.4s/10min |

（注：上表 ev/h 均值、标准差 `13.36/h` 与最差值直接取自保存的 JSON 字段 `false_alarm_events_per_hour_mean/std/worst`；各事件按 1s 样本宽度折算即当前 `point_far_pct` 隐含的 2.0/16.0/0/4.0/0s。）

> 勘误注记（Content-R11-R1 第二轮红队复核，P2-2）：原稿本表 30002 行「0 跨度事件数」誊写为 `3`、合计誊写为 `5（55.6%）`，与同一行跨度数组 `[1.0, 0.0, 0.0, 4.0, 4.0, 1.0]`（仅含 2 个 `0.0`）自相矛盾。复现原始数据 `evidence/stage-a-audit-reproductions.json` 的 `s9M4PerSeedEpisodeBurden.zeroSpanEpisodeCount` 原始值本为 `[2, 2, 0, 0, 0]`，合计 **4 个（4/9 = 44.4%）**；`span_s<=1.0s` 共 **6 个**（4 个 0 跨度 + 30002 的 2 个 `1.0s` 跨度），两者此前被混淆。本次仅修正本报告（R11-R1 目录下审计报告）的文字誊写笔误，未改动 `evidence/` 下任何原始数据，亦未改动 R11-R 历史冻结报告与 `history_r11_r/` 16 个冻结归档（`test68` 与 `verify_recompute.py` Stage H 逐字节核验）。

- 正常工况 S1–S3 同样存在点级 FAR 与事件频率脱节：M1 在 S1 为 `FAR=4.67%` 但 `7.2 events/h`（最差 `12.0/h`），S2 为 `6.07% / 6.0 events/h`，S3 为 `25.73% / 16.8 events/h`（最差 `24.0/h`）；M4 在 S1–S3 为 `0.00% / 0.0 events/h`，但在 S9 暴露出 `10.8 events/h` 的脉冲式误报群。仅以点级 FAR 作为主要指标会掩盖操作员承受的反复报警中断负担。

### C3. 持续时间按固定 `len*dt` 计算，事件切分被 `fault_active` 标签硬切

- `compute_run_metrics` 第 684 行 `normal_duration_s = len(normal_idx) * dt`：用固定步长和点数代替真实时间戳。最小例 `timestamps=[0.0, 1.0, 100.0], dt=1.0`，3 个点被当成 3s 正常时间，报出 `fa_events_per_hour = 1200.0`，与真实时钟跨度完全脱节；第 670 行 `point_far_pct` 也是简单点数占比，未对不等间隔/跳变区间的时长加权。
- 第 675–683 行 `fa_events` 循环在 `fault_active[i]` 为真时强制 `in_ep = False`：一段跨越故障开始或故障结束的**同一连续报警**会被标签边界人为切断成两段（或故障前误报不结算、故障后残余段被另计一次新事件），混淆“连续报警事件”“报警解除”“新报警事件”。同时 `dt` 参数仅被用于固定时长乘法，不是真实时间积分。
- 代码中没有事件级清单（无每段报警的起止时间、持续时长、事件 ID、触发通道集合、重复报警标记），无法报告 False Alarm Duration 与 Alarm Recurrence。

### C4. 故障前已激活的误报会被计为“故障检出且延迟 0.0s”

- `compute_run_metrics` 第 696–697 行计算了 `pre_fault_alarm_active`，但第 698–706 行仍直接在 `fault_idx` 里找第一个 `raw_seq[i]` / `confirmed_seq[i]` 为真的点计算 `first_exceed_delay_s` 与 `confirm_delay_s`。
- 最小例：`ts=[0..5]`，`fa=[F,F,F,T,T,T]`，`raw=[T]*6`，`conf=[T]*6`，`fault_start_s=3.0`：返回 `pre_fault_alarm_active=True`，但同时返回 **`confirm_delay_s=0.0`、`detected=True`、`event_mdr_pct=0.0`**。这意味着故障发生前就已经存在的误报被记作该故障的成功检出！
- 更糟的是，`aggregate_seed_runs`（918–977 行）丢弃了 `pre_fault_alarm_active` 字段，`independent_metrics_audit.py` 的 `rec_m`（116–125 行）也不核对它。虽然基线 R11-R 保存的 220 个“运行×方法”记录中 `pre_fault_alarm_active=True` 出现次数为 0，但一旦为修复缺陷而引入滞回保持，故障前误报延续到故障起点就会成为现实风险，必须正面定义处理与披露规则，不能靠当前样本恰好为 0 蒙混过关。
- 另外，`first_exceed_delay_s` 遍历的是混合 `raw_seq`（如 M4 的 `a4` 或 M1 的四通道 OR），同样没有按通道区分，且未排除非有限值或无效数据。

### C5. 逐点证据只有 13 列，不能支撑独立复算所需的状态与时长核查

当前 `pointwise_alarms_1hz.csv.gz` 列（1250–1254 行）：
`seed, scenario, t, fault_active, m1_raw, m1_alarm, m2_raw, m2_alarm, m3_raw, m3_alarm, m4_raw, m4_alarm, m4_attr`。

缺失以下必要证据（对照阶段 F 九项核对要求）：

1. 采样时间戳异常标志、名义采样间隔 `expected_dt_s`、相邻真实时间间隔；
2. 各通道测量有效位（`tb_valid`、`flow_valid`、`dp_valid`、`ppost_valid` 等）与 `missing` 标志；
3. 各单通道原始越限标志（`r_eff` 堵塞通道、`flow` 流量通道、`tb` 热残差通道，以及 M1/M2/M3 的分通道越限标志）；
4. 各单通道持续越限累积秒数（`onset_t`、当前有效连续持续时长，或显式的 `pending_duration_s`）——**单通道持续时间**；
5. 单通道状态（如 `IDLE/PENDING/ACTIVE/RECOVERING/HOLD_INVALID`）、当前滞回带状态、恢复起始时间、恢复已累计秒数；
6. 多变量融合窗口起止、参与融合的各通道证据起点/有效时长、融合状态、融合确认时刻——**综合报警状态**；
7. 报警事件 ID、报警上升沿（确认事件）、报警下降沿（真实解除事件）、恢复完成时间——支撑**报警事件切分、报警起止时间**；
8. 报警事件属性：正常/故障区间归属、是否属于同一故障的重复报警（`same_fault_repeat`）、前序报警事件 ID；
9. 故障归因结果、是否不确定归因（显式布尔字段，而不是靠后缀判断或事后重算众数时丢弃）、候选通道集合、用于归因的证据时间窗。

### C6. 现有“独立审计”只核对汇总列自洽，无法发现任何状态机造假或缺陷

`independent_metrics_audit.py` 确实没有 `import simulate_lubrication_diagnosis`（imports 只有 `csv, gzip, json, math, sys, collections, pathlib`，第 9–15 行），具备模块级独立性；但其逻辑存在以下缺口：

- **从不核对 `*_alarm` 是否由状态机/持续规则从逐通道证据推出**：只要 `results_summary.json` 与 `m*_alarm` 列来自同一序列（哪怕 `m4_alarm` 在缺失期全为 1，或由外部任意写入后同步写 summary），它都报 `ok=True, mismatchCount=0`。基线上缺陷 A、B 和 150 个缺失期确认报警点全部存在，而它报告 0 偏差。
- **不检查时间戳合法性**：第 67–68 行直接按 CSV 行顺序读 `ts` 和 `fa`，不校验 `t` 是否严格递增、是否有重复/回退、相邻间隔是否超限，也不检查每个 run 是否恰好覆盖连续完整采样网格。
- **指标逻辑是旧代码的同构克隆**：第 94 行 `norm_hrs = (len(normal_idx) * dt) / 3600.0` 与旧代码完全相同的 `len*dt` 口径；第 85–93 行同样用 `fault_active` 强制切分 `active_ep`；第 31 行 `_mean_std_pop` 同样使用 `max(1e-6, math.sqrt(v))`。
- **核对范围远窄于验收要求**：只核对 7 个每种子标量与 8–10 个聚合标量；不核对逐点报警状态来源、单通道持续时间、综合状态机状态、事件切分与起止时间、每小时报警频率的事件定义、漏检事件清单、新确认延迟与故障前污染、逐点/逐事件故障归因与不确定归因。
- `verify_recompute.py` 第 68–79 行把 Stage B 结果固定写到 `docs/content/robotics-r11/evidence/case-recompute.json`——若直接运行会**覆写 R11-R 历史冻结证据**，违反本任务“不覆盖旧报告/保留历史冻结证据”的边界，必须改为写入 R11-R1 专属证据路径。

### C7. 故障归因与通用异常报警耦合，缺乏不确定归因独立维度

- `m4_attr` 第 896 行在未确认报警的点强制写 `"none"`；而融合通用报警（例如双通道融合确认的异常）若瞬时标签不匹配预期类别，没有独立的“不确定归因”状态与通用报警状态并存表达。
- 标签由瞬时阈值组合决定：`clog and flow` 输出 `hydraulic_compound_ambiguous`，单 `clog` 输出 `filter_clogging`，单 `flow` 输出 `flow_anomaly`，单 `tb` 输出 `thermal_residual_ambiguous`（849–859 行）。阈值跨越引起的标签抖动（如上表 t=3→4→6→7）在多数票投票下会受报警持续长度影响，而非取决于物理证据强度。
- S8 未检出（0/5）时 `attribution_label="none"`、`attribution_uncertain=False`，聚合 `uncertain_attribution_rate_pct=0.0`（实测 S8 聚合 `uncertain_attribution_rate_pct=0.0`）——未检出样本既不是精确归因也不是不确定归因，却混入 100% 分母，指标含义不清。
- 单轴承热电偶不可区分 S6 漂移与 S10 真实发热的结论本身在基线成立（S6、S10 M4 均为 `detected=5/5`、精确归因 `0%`、不确定归因 `100%`、标签全为 `thermal_residual_ambiguous`），本次修复必须**保留这一结论**，同时把“通用异常报警有效”与“故障归因不确定”解耦报告。

### C8. 工程指标体系缺口与 CI 接入盲区

- **缺失指标**（对照阶段 E 清单）：
  - `Point-wise FAR`：已有 `point_far_pct`（辅助指标），但按点数占比且受缺失点计入分母影响（`normal_idx` 包含缺失样本，line 665）。
  - `False Alarm Events/hour`：已有 `false_alarm_events_per_hour`（mean/std/worst 在 JSON 有），但 `results_summary.csv`（1227–1232 行）只输出 `mean` 和 `worst`，漏掉 `std`；且事件切分口径受 C2/C3 影响。
  - `False Alarm Duration`：**完全缺失**（只有点 FAR 与 ev/h，没有误报累计秒数/占正常时长比，也没有逐事件持续时长）。
  - `Alarm Count`：仅有 `false_alarm_events`（正常段内误报事件数），没有全部报警事件总数 `alarm_count`（含故障期确认事件与重复报警），也没有按状态机状态转换给出明确定义。
  - `Alarm Recurrence`：**完全缺失**（既无“完成解除后再次确认”的重触发率，也无“同一故障事件内的重复报警次数”）。
  - `First Exceedance Delay`：已有 `conditional_first_exceed_delay_s_mean/std/worst` 字段名与文章 `[首次]` 列，但底层基于跨通道 OR `raw_seq` 且不排除无效/缺失样本（C4）。
  - `Alarm Confirmation Delay`：已有 `cond_confirm_delay_s_*`，但底层未排除预存在误报（C4）。
  - `MDR` 与 `Event-level MDR`：有点级 `point_mdr_pct_*`（基于 `confirmed_seq` 点数）与 `event_mdr_pct`（按 5 个场景种子中是否检出计数，本质是每个种子 1 个故障场景的二值检出率；没有按“故障持续事件”显式列出每个事件的 `event_id, start, end, duration, detected, first_detection_time, delay` 与漏检事件清单）。
  - `Attribution Accuracy` 与 `Uncertain Attribution Ratio`：已有 `attribution_accuracy_pct` 与 `uncertain_attribution_rate_pct`，但仅在 `fault_type != "none"` 时输出，且归因统计受上述 C7 与预存在报警影响。
- **S9 披露不充分**：正文只给 M4 的 `0.73±1.00%`（最差 `2.67%`，`10.8/h`、最差 `36.0/h`），**没有列出 5 个独立种子的逐种子 FAR 与逐种子误报事件频率对照表**，也没有披露事件持续时间分布与孤立脉冲占比，读者难以看出 0.73% 与 10.8/h 的关系。且正文只有 1 Hz 表格，没有逐种子事件清单支撑。
- **SVG 图表内容过时口径**：`write_svg_comparison`（1004 行）左图只画正常 S1–S3 平均点级 FAR（M4 看起来几乎为 0），右图只画 S4–S7 确认延迟，完全看不出 S9 的参数失配误报事件频率、误报持续时间与跨通道/缺失边界；`write_svg_sampling` 仍沿用旧确认延迟数据。
- **CI 接入盲区（重要）**：`scripts/run_tests.py` 的 `TESTS` 在基线实测为 **117 套**，`test_case_r11.py` **不在** `TESTS` 中，`.github/workflows/tests.yml` 通过 `ci_shard_plan.py` / `run_tests.py` 分片运行正式注册表，因此 PR #84 合并后的正式 `tests` CI **不会运行** `test_case_r11.py` 或 `verify_recompute.py`；`content-gate.yml` 也未调用它们。这解释了为何缺陷 A、B 能随 PR #84 合并进入 `main` 而 CI 全绿。修复时必须在**不增加第 118 套**（保持验收“全部 117 套正式测试通过”）的前提下，把 R11-R1 专项测试与两阶段独立复算通过子进程挂载到既有 `maintenance-governance`（`tests/test68_maintenance_governance.py`）套件中，参照 R8-R `H13–H15` 的既有先例。

---

## 6. 对阶段 B–F 的强制设计约束（由审计结论导出）

1. **通道独立**：温度/热残差、流量、压力（泵压/压差/滤芯阻力通道须明确物理归属，防止与流量重复计票）、其他实际参与诊断变量各自拥有**独立的持续计时器与状态机实例**，绝不共享 `onset_t`。
2. **先单通道持续、后多变量融合**：单通道必须在真实时间戳上累积满足 `3.0s` 的有效连续越限才产生单通道确认；多变量融合只对**已满足单通道有效证据条件**（或在明确融合窗口内持有有效确认凭证且证据新鲜）的通道进行，禁止用未确认的瞬时越限 OR 结果做 3s 持续判定。
3. **缺失分级失效规则（非一刀切重置全部报警）**：
   - 缺失样本有效位 `valid=False`，不产生 `exceed=True`，对持续时间贡献为 **0 秒**；
   - 对 `PENDING`（尚未确认的累积过程），任何缺失/无效或超出允许采样间隔的中断都会**中断连续越限证据链**（不能跨未观测区间声称“连续越限 3 秒”）；
   - 对已经确认的 `ACTIVE` 报警，**不因单点缺失立即解除**，进入有界保持（`HOLD_INVALID` / `DEGRADED`），在通道特定的最大缺失保持时长内保留报警锁存，但标记当前点证据无效、不计为新的持续累积、不延长其他通道的融合窗口；超过保持时长仍未获得有效测量则触发通道证据失效（不再作为融合支撑，报警标记为证据失效或进入降级态），恢复采样后必须重新积累完整有效持续时间才能产生新的确认/新事件。
4. **时间戳硬性门禁**：有限性检查、`t_i > t_prev`（重复和倒退显式拦截并标记 `timestamp_invalid`，绝不推进持续时间，倒退事件不得沿用旧 `onset_t`）、相邻间隔 `dt <= max_allowed_gap_s`（超出则中断连续性）、显式接收 `expected_dt_s=1/fs`；不同采样率下 3s 物理窗口按真实秒数一致判定（兼容 0.2 Hz 标称 5s 采样间隔下的既有函数语义）。
5. **滞回与独立恢复判据**：释放阈值严格低于进入阈值（滞回带由物理噪声/校准残差分位确定，只用训练/校准集标定，绝不用测试集调参），解除需要**连续有效低于释放阈值达到 `recovery_duration_s`**；短暂回落/短暂重越限在滞回与恢复窗口内按状态转换处理，未真实解除前不生成新报警事件；只有完成真实解除后的再次确认才计为新报警事件。同一故障窗口内多次独立确认报警如实披露为**同一故障的重复报警**（计入 `alarm_count` 与 `alarm_recurrence`），绝不靠合并独立事件人为压低次数。
6. **预存在报警隔离**：`compute_run_metrics` 保留兼容的显式序列参数行为以满足 R11-R 既有未修改单元测试（`confirm_delay_s` 对直接传入 `confirmed_seq` 的既有语义），但在 R11-R1 正式流水线与报告中增加并并列披露由状态机事件推导的**新确认事件匹配延迟**（`first_new_confirmation_delay_s` / `matched_by_new_confirmation`）与 `pre_fault_alarm_active`、故障前报警覆盖点数，让预先存在误报无法隐藏。
7. **归因与通用报警解耦**：综合通用报警状态由状态机独立输出；归因模块基于**触发本次确认的通道证据时间窗**给出 `filter_clogging`、`flow_anomaly`、`thermal_residual_ambiguous` 或 `unknown_ambiguous` 等标签，不确定归因不取消也不强制改写通用异常报警；S6/S10 保持 `thermal_residual_ambiguous` 与不确定归因 100%（或如实披露实测比例并保持不可区分结论），S8 诚实反例不得为了精确率强制分类。
8. **历史证据零覆写**：`verify_recompute.py` 改写目标为 R11-R1 新证据路径；`R11_CONTENT_REPORT.md`、`docs/content/robotics-r11/baseline.json` 与 `docs/content/robotics-r11/evidence/*` 全部保持字节不变；R11-R 原始实验产物由 `history_r11_r/` 归档并可在测试中按 SHA-256 校验。
9. **指标独立复算**：`independent_metrics_audit.py` 保持不导入仿真源码，改为只从扩充后的逐点证据 CSV 与公开规则常量重算：单通道持续秒数与状态转移、综合融合状态、报警事件切分与起止时间、每小时误报频率、误报持续时间、报警总数与重复报警、首次越限延迟与新确认延迟、漏检事件与事件级 MDR、归因标签与不确定归因比例，再与 `results_summary.json` 全量比对。同时通过 `test68` 挂载到 117 套正式测试链路的 `maintenance-governance` 中执行。

---

## 7. 阶段 A 交付物清单与状态

1. 本报告：`docs/content/robotics-r11/r11-r1/STAGE_A_AUDIT_REPORT.md`
2. 最小复现机器证据：`docs/content/robotics-r11/r11-r1/evidence/stage-a-audit-reproductions.json`
3. R11-R 原始结果与历史冻结证据字节级归档：`docs/content/robotics-r11/r11-r1/history_r11_r/`（16 个文件 + `archive_manifest.json`）
4. 代码修改状态：**0 个已有代码/测试/正文/SVG/基线文件被修改**（本报告、证据 JSON 与历史归档均为新增文件）。

阶段 A 完成，按“先提交审计报告，不要直接修改代码”的要求先作为独立 Git 提交落盘，随后进入阶段 B 状态机设计文档与逻辑自检。
