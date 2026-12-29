# Content-R11-R2 故障注入报告

## 1. 验证范围与诚实声明

本报告汇总 `SingleWriterWatchdogEngine` 在受控虚拟单调时钟与真实线程两种驱动方式下的故障注入结果。**诚实边界声明：** 所有场景均为仿真/进程内软件看门狗验证，不等同于真实 PLC 已部署硬件看门狗或通信链路看门狗；不宣称真实 PLC 通信系统已经部署 watchdog，也不代表任何现场安全认证。

证据文件：`docs/content/robotics-r11/r11-r2/evidence/watchdog-fault-injection-r11r2.json`（`phase = Content-R11-R2`，`allScenariosPassed = true`，每个轨迹点包含 `alarm`、`event_id`、`dur_s`、`data_quality`、`release_reason`）。运行时配置保持冻结值：`persist_s = 3.0`、`data_timeout_s = 3.0`、默认 `tick_period_s = data_timeout_s / 12 = 0.25`（显式传入时仍可覆盖）、`expected_dt_s = 1.0`，训练/校准/测试种子与 R11-R1 完全一致。

## 2. 场景 A–F 结果

| 场景 | 构造 | 实测结果（五元组要点） | 判定 |
| --- | --- | --- | --- |
| A 正常持续帧 | 1Hz 数据 t=0..7，rx=0..7，score=20 | t=0..2 PENDING `(0,0,0/1/2,ok,"")`；t=3 确认 `(1,1,3.0,ok,"")`；至 t=7 持续 `(1,1,7.0,ok,"")`，无超时/无 recovered | PASS |
| B 数据完全停止 3s 以上 | t=0..3 确认 ACTIVE 后无任何新帧，推进 rx 至 6.5 | tick 在 rx=6.25 自主超时，释放快照 `(0,0,0.0,"data_timeout","dp:data_invalid_timeout")`；后续保持 IDLE，无 recovered | PASS |
| C 数据完全停止 30s 以上 | 同上后推进至 rx=35.0 | rx=6.25 唯一一次超时释放；至 rx=10/30/35 全程 `alarm=0,event_id=0`、`data_timeout`、无第二次释放、无 recovered | PASS |
| D 设备时间戳冻结但帧持续到达 | 确认后 t 固定为 3.0，rx 以 0.25s 间隔持续投递至 8.0 | 重复/非递增时间戳不刷新 `last_fresh_rx`；rx=6.25 超时释放 `(0,0,0.0,"data_timeout","dp:data_invalid_timeout")`；后续 `alarm=0,event_id=0`，无 recovered | PASS |
| E watchdog 与数据恢复同刻 | rx=6.25 同时投递 `WatchdogTick` 与设备 t=4.0 的新鲜恢复帧；随后 t=5/6/7 | 同刻 tick 先执行并关闭旧事件 `(0,0,0.0,"data_timeout","dp:data_invalid_timeout")`；同 rx 数据行落新链 PENDING `(0,0,0.0,"ok","")`；t=7 确认新事件 `(1,2,3.0,"ok","")`，旧事件不复用 | PASS |
| F watchdog 期间 regime_exit | F1：rx=4.0 停用；F2：rx=6.25 超时同刻停用 | F1 单次 `regime_exit` 后 IDLE 且后续超时 tick 无标签漂移；F2 同刻优先级 regime 先执行，输出 `(0,0,0.0,"regime_inactive","dp:regime_exit")`，零次 `data_invalid_timeout`、无 recovered | PASS |

## 3. 附加强制场景

| 场景 | 实测结果 | 判定 |
| --- | --- | --- |
| 真实时间等待 3s 断流 | 后台线程真实 `time.monotonic()` 驱动，停止投递后约 3.0065s 自主释放 `data_invalid_timeout`，`alarm=0,event_id=0,dur_s=0`，dq=`data_timeout` | PASS |
| 300s 长断流 | 虚拟时钟推进至 300s，仅 rx=6.25 一次释放，最终 `(0,0,0.0,"data_timeout","")` | PASS |
| 采集线程异常退出 | 真实采集线程投递 4 帧后抛 `RuntimeError("simulated acquisition crash")` 退出；engine 独立 thread 在约 3s 后释放 `data_invalid_timeout`，dq=`data_timeout` | PASS |
| 采集线程静默退出 | 真实采集线程投递 4 帧后正常 return；engine 同样自主超时释放且无 recovered | PASS |
| watchdog 与恢复交错 | 见场景 E：旧事件以超时结束、新链从 0 积累、新事件 ID=2 | PASS |
| watchdog 与 regime_exit 交错 | 见场景 F：regime 优先单次 regime_exit，无重复释放 | PASS |
| enabled=False 无帧退出 | 确认后 rx=4.0 停用，立即 `(0,0,0.0,"regime_inactive","dp:regime_exit")`；推进至 12s 无 `data_invalid_timeout`、无 recovered | PASS |
| 时间戳冻结持续到达 | 见场景 D：持续帧洪泛仍由本地单调时钟超时解除，无 recovered | PASS |

## 4. 关键不变量核验

1. **事件 ID 不变量：** `alarm=1` 时 `event_id > 0` 且新事件严格递增；`alarm=0` 时 `event_id=0`；场景 E 中新事件获 ID=2，未复用旧 ID=1。
2. **持续时间不变量：** 时间戳重复、回退、NaN/Inf 和冻结帧不推进 `dur_s`；断流恢复后的新链从 `dur_s=0.0` 重新积累，不继承旧 `onset_t`。
3. **释放原因不变量：** 数据失效只输出 `data_invalid_timeout` / `evidence_expired` / `time_gap_reset`，停用输出 `regime_exit`，任何超时/watchdog 路径均不输出 `recovered`。
4. **单写者与顺序不变量：** 同刻优先级 `RegimeEvent(0) < WatchdogTick(1) < DataEvent(2)`；状态机只由 engine 消费者线程或手动模式所有者驱动；快照为原子深拷贝。
5. **非部署声明：** 证据 JSON 的 `honesty` 字段与各报告均明确本结果不等同于真实 PLC 部署 watchdog。

## 5. R11-R2-FINAL 默认周期软实时观测与快照健康边界

- 默认 `tick_period_s = data_timeout_s / 12` 在 `data_timeout_s = 3.0` 下为 `0.25`，显式传入自定义 `tick_period_s` 的调用契约保持不变。
- W3-11 以默认周期执行 3 次真实时间无新帧断流试验：实际超时释放延迟 `3.004844s / 3.011210s / 3.014437s`（最小/均值/最大），相对 3.0s 预算最大 overrun `0.014437s`，periodic tick 调度 lateness 最大 `0.014597s`，tick 周期绝对偏差最大 `0.013655s`；观测记录见 `evidence/watchdog-default-tick-realtime-r11r2.json`。这些数值是宿主与调度相关的软实时观测，**不构成严格实时保证**。
- Worker 停止或异常退出后，`get_snapshot()` 仅代表最后历史报警快照，不得被解释为当前实时诊断状态；只读 `get_health_status()` 以 `worker_state`、`worker_alive`、`snapshot_is_live_diagnostic` 提供最小健康限定，不扩大为完整服务监控重构。