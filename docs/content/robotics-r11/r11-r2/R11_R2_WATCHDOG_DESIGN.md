# Content-R11-R2 独立 Watchdog 与数据完全中断保护设计变更说明

## 1. 范围与前置结论

本文件记录 Content-R11-R2 第二阶段在既有 Content-R11-R1 状态机基础上新增的双时间基准与独立看门狗设计。设计已通过人工审核，实施遵循批准方案：单写者事件队列、独立 `tick(rx_now_s)` 接口、前置 `stale` 检查、断流恢复不继承旧事件链、独立审计器同步。离线 1Hz 实验路径与冻结证据文件不作任何覆盖。

**诚实边界声明：** 本设计与验证只针对 Python 仿真/进程内软件看门狗，不等同于真实 PLC 已部署硬件看门狗或通信链路看门狗，也不构成任何现场安全认证结论。

## 2. 双时间基准与数据有效性分离

状态机明确区分四个概念：

| 概念 | 载体 | 用途 |
| --- | --- | --- |
| 设备采样时间戳 | `t_raw` / `last_t` / `last_valid_t` | 计算连续越限证据链跨度 `dur_s`、恢复跨度 `recov_s` 与设备侧缺口 `gap_jump` |
| 本地单调接收时钟 | `rx_now_s` / `last_rx_now` / `last_fresh_rx` | 计算真实接收 staleness `stale_s` 与数据超时 `timed_out` |
| 数据有效性 | `data_valid`、`score` 有限性、`ts_ok`、`data_quality`、`diag_valid` | 区分有效数据、缺失、时间戳异常、超时与工况未启用 |
| 工况启用状态 | `enabled` / `_last_enabled` | 独立于数据到达执行 `regime_exit`；停用后不继承历史锁存 |

非有限、重复、回退的采样时间戳不得推进 `dur_s`；重复帧数量不得等价为物理经过时间。只有本地单调接收时钟持续观察到的无有效新数据时长超过 `data_timeout_s + EPS` 才触发数据失效超时。

## 3. 状态机分层与变更

### 3.1 L1：确定性通道状态机（`docs/content/robotics-r11/case/alarm_state_machine.py`）

1. 新增 `stale_s` 与 `timed_out` 预检查，位于 `ts_ok` 分支判断之前（S3）。
2. 新增 `tick(rx_now_s=None)`：纯时间观察，不调用 `step()`、不伪造数据帧、不刷新 `last_t` / `last_valid_t` / `last_fresh_rx`。未超时时严格非破坏；超时时清除锁存与链锚点，只可能输出 `data_invalid_timeout`、`regime_exit` 或空释放原因，永不输出 `recovered`。
3. 新增 `set_enabled(enabled, rx_now_s=None)`：停用立即 IDLE 并清链；重新启用边沿强制从 IDLE 开始，不继承旧 `onset_t` 或旧持续时间。
4. 保持 `step(t_raw, enabled, data_valid, score, rx_now_s=None)` 位置参数兼容；S4a 处理超时且时间戳无效，S4b 处理超时后到达的新鲜有效帧（先终止旧链，本帧作为新链第 0 秒，`alarm=0, event_id=0, dur_s=0`）。
5. 新增纯增量观测键：`stale_s`、`event_elapsed_rx_s`、`is_data_invalidation_release`。原有字段、语义和 CSV schema 不变。
6. `MethodFusion` 抽取 `_fuse_rows`，新增 `tick(ch_steps)`（`ts_ok_row=0`，不刷新 `last_active_valid_t`）；`event_id` 分配与 `ts_ok_row` 解耦，保证 `alarm=1` 必有合法且严格递增的 `event_id`。

### 3.2 L2：单写者 Watchdog 引擎（`docs/content/robotics-r11/case/alarm_watchdog_engine.py`）

- 事件类型：`RegimeEvent`、`WatchdogTick`、`DataEvent`。
- 堆键：`(key_rx, priority_rank, seq)`；同一时刻优先级 `RegimeEvent(0) < WatchdogTick(1) < DataEvent(2)`。
- 入口：`submit_data()`、`submit_regime()`、`submit_watchdog_tick()`、`start()`、`stop()`、`get_snapshot()`；手动确定性模式另提供 `advance_to()`、`pump_once()`、`drain()`。
- 唯一消费者线程使用 `Condition.wait(timeout)` 按 `tick_period_s = data_timeout_s / 12` 自唤醒（批准的默认 `data_timeout_s = 3.0s` 对应 `tick_period_s = 0.25s`；显式传入 `tick_period_s` 时保持调用方值不变），在零新帧时持续读取本地单调时钟并生成周期 `WatchdogTick`；因此完全断流时仍可自主解除过期报警。
- 单写者线程亲和性断言阻止跨线程直接驱动状态机；快照返回深拷贝，监听器异常被捕获不杀死看门狗线程。
- **软实时与快照健康边界：**线程唤醒与超时释放是软实时观测，实际延迟与调度抖动受宿主和线程调度影响，不构成严格实时保证；实测观测值记录在实施报告与 `evidence/watchdog-default-tick-realtime-r11r2.json`。新增最小只读 `get_health_status()`（`worker_state`、`worker_alive`、`snapshot_is_live_diagnostic` 等）；Worker 停止或异常退出后，`get_snapshot()` 只是最后历史快照，**不得被解释为当前实时诊断状态**，该健康接口不扩展为完整服务监控重构。

### 3.3 独立审计器（`docs/content/robotics-r11/case/independent_metrics_audit.py`）

同步手写独立实现：`_AuditChannelSM.tick()`、`set_enabled()`、前置 `stale`、S4a/S4b，以及 `_fuse_nondata_tick()`、`_fuse_data_row()`；并补充可选 `data_timeout_s` 参数使随机差分测试与生产显式超时预算一致（默认仍等于 `persist_s`，不改变既有 33,000 行审计路径）。模块保持仅导入标准库，不导入任何生产状态机/引擎模块。

## 4. 关键状态转换契约

| 当前状态 | 事件 | 条件 | 结果（alarm / event_id / dur_s / dq / release_reason） |
| --- | --- | --- | --- |
| IDLE | 超时 `tick` | enabled=True | 0 / 0 / 0.0 / data_timeout / "" |
| PENDING | 超时 `tick` | enabled=True | 0 / 0 / 0.0 / data_timeout / data_invalid_timeout |
| ACTIVE/RECOVERING/HOLD_INVALID | 超时 `tick` | enabled=True | 0 / 0 / 0.0 / data_timeout / data_invalid_timeout |
| 任意锁存态 | 超时 `tick` | enabled=False | 0 / 0 / 0.0 / regime_inactive / regime_exit |
| 任意锁存态 | 超时后新鲜有效恢复帧 | ts_ok 且 enabled 且有效 | 0 / 0 / 0.0 / ok 或 time_gap_jump / data_invalid_timeout，状态落 PENDING 或 IDLE，`onset_t=t` |
| 任意锁存态 | `set_enabled(False)` | 无数据帧 | 0 / 0 / 0.0 / regime_inactive / regime_exit |
| IDLE | `set_enabled(True)` 启用边沿 | 之前停用 | 0 / 0 / 0.0 / regime_inactive / "" |
| 任意状态 | 未超时 `tick` | enabled=True | 保持原状态与全部锚点，不产生 released 事件 |

**事件 ID 不变量：** `alarm=1` 必须携带正整数且严格递增的 `event_id`；解除行 `event_id=0`；已解除事件永不复用；`retrigger` 仅在 RECOVERING 期间再次越限确认时计数。

## 5. 并发时序（同一 `rx` 同时发生事件）

```text
heap key order: (rx, rank, seq)
  rank 0 RegimeEvent  -> set_enabled(False): ACTIVE -> IDLE, R=regime_exit
  rank 1 WatchdogTick -> time-only release (if still latched), R=data_invalid_timeout
  rank 2 DataEvent    -> pre-ts_ok stale check -> S4a/S4b or normal C2-C9
```

所有状态变更仅由唯一消费者线程执行；发布快照后调用监听器。停止时支持 `drain=True/False`，停止后拒绝新事件且不可重启。

## 6. 测试矩阵摘要

- W1–W2：`tick` 非破坏、前置 stale、时间戳异常、五态恢复防继承、regime 边界、默认周期契约与报告公式守卫（31 项）。
- W3：真实时间等待、后台自唤醒、采集线程停止、启动停止与监听顺序、默认周期真实释放延迟/调度抖动观测（11 项）。
- W4：可控时钟 A–F、3s/30s/3600s 断流、同刻全排列、方法族隔离、非均匀积分对齐（16 项）。
- W5：并发提交、快照原子性、单写者越权拒绝、监听器故障、冻结时间戳洪泛（10 项）。
- W6：融合分区、事件切片与工程指标契约（10 项）。
- W7：独立审计 AST 独立性与随机差分（8 项）。
- W8：33,000 行 / 152 事件 / 44 聚合 / SHA 冻结证据零差异（10 项）。
- W9：报告诚实声明、故障注入证据 Schema、测试计数与改动范围白名单（4 项）。

合计 100 项新增测试，通过 `verify_recompute.py` Stage W 接入正式 117 套 CI 的 `maintenance-governance` 套件。

## 7. 非目标与诚实边界

本设计不修改任何训练/校准/测试种子，不放宽任何冻结阈值，不修改原始 R11-R 或 R11-R1 证据与报告，不声称仿真看门狗等于真实 PLC 通信系统已部署 watchdog，不声称线程调度具备严格实时保证；Worker 停止或异常退出后历史报警快照不得被解释为当前实时诊断状态；也不启动 Content-R12 或 M5E。