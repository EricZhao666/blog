# Content-R11-R2 实施与验收报告

## 1. 实施目标与范围

本报告记录 PR #85（分支 `fix/r11-alarm-persistence`，基线提交 `09591a81`）上追加的 Content-R11-R2 独立看门狗与数据完全中断保护实现。改动只涉及：

- `docs/content/robotics-r11/case/alarm_state_machine.py`
- `docs/content/robotics-r11/case/alarm_watchdog_engine.py`（新增）
- `docs/content/robotics-r11/case/independent_metrics_audit.py`
- `docs/content/robotics-r11/case/verify_recompute.py`
- `docs/content/robotics-r11/case/test_r11_r2_watchdog.py`（新增）
- `docs/content/robotics-r11/r11-r2/`（新增报告与证据）

未触碰 `main`，未修改 `scripts/run_tests.py`、`tests/test68_maintenance_governance.py`、`test_alarm_persistence_r11_r1.py`、`test_case_r11.py`、`test_r11_r1_redteam_round2.py`、历史归档与 R11-R1 正式报告；所有修改均位于隔离 worktree。

**诚实边界声明：** 本实现交付的是仿真/进程内软件看门狗及可重复测试，不等同于真实 PLC 已部署通信看门狗或硬件看门狗，不构成真实 PLC 现场验证结论。

## 2. 红队缺陷修复前后对照

| 缺陷 | 修复前（基线 `09591a81`） | 修复后（本轮） | 验证组 |
| --- | --- | --- | --- |
| RT-WD-P1-1 完全断流无自主超时 | 状态机只在 `step()` 被外部调用时检查 stale；零新帧时 ACTIVE 可无限期保持 | 新增 `ChannelStateMachine.tick(rx_now_s)` 与单写者后台线程周期 `WatchdogTick`，零帧仍由 `Condition.wait` 自唤醒，超时输出 `data_invalid_timeout` 且不输出 `recovered` | W1、W3、W4-B/C、故障场景 B/C/300s |
| RT-WD-P1-2 递增设备时间戳恢复帧绕过超时并继承旧 `onset_t` | 超时判据位于 `if not ts_ok` 内部；`ts_ok=True` 时先刷新 `last_fresh_rx` 后走原 C7，沿用旧 `onset_t` | S3 在 `ts_ok` 判断前计算 `stale_s/timed_out`；S4b 对超时后新鲜有效帧先终止旧链，本帧落 PENDING/IDLE 且 `dur_s=0`、`event_id=0`，后续满 3.0s 才确认新事件号 | W2、W6、W7、故障场景 E |
| RT-WD-P2-1 watchdog 伪造数据帧 / `onset_t` 生命周期 | 无独立 tick 接口；伪造 `step()` 落入非超时 C1 清 `onset_t` 并输出 `ts_invalid`，导致同事件 `dur_s` 回落 | `tick()` 严格非破坏且不刷新 `last_t/last_valid_t/last_fresh_rx`；`MethodFusion.tick()` 不刷新 `last_active_valid_t`；新增单调 `event_elapsed_rx_s` | W1、W2-11、W6 |
| RT-WD-P2-2 状态标签/释放原因/并发契约漂移 | `tick` 依赖伪造 enabled 破坏 dq；无统一失效分类；无单写者并发契约 | `_last_enabled`/`_last_obs_dq` 内部锚点；`set_enabled` 独立处理工况；新增 `is_data_invalidation_release`；单写者断言与原子快照 | W2、W4-F、W5、W7 |
| R11-R2-FINAL 默认周期契约 | 源码默认按 4 等分计算，3.0s 超时下实际为 0.75s，与已批准 0.25s 及报告不一致；W3-01 写死 0.75s 未覆盖默认路径 | 默认改为 `tick_period_s = data_timeout_s / 12`（3.0s → 0.25s），显式参数契约不变；W1-15 守卫默认值与报告公式，W3-11 以默认周期实测超时释放延迟与调度抖动 | W1-15、W3-01、W3-11、W9 |

## 3. 核心实现摘要

- L1 新增 `ChannelStateMachine.step()` 前置 stale 分支（S3/S4a/S4b）、`tick(rx_now_s=None)`、`set_enabled(enabled, rx_now_s=None)`；`MethodFusion.step(t, ch_steps)` 签名保持不变，新增非数据融合 `tick(ch_steps)`。
- 新建 `SingleWriterWatchdogEngine`：frozen dataclass 事件、极小堆 `(key_rx, rank, seq)`、同刻优先级 `RegimeEvent(0) < WatchdogTick(1) < DataEvent(2)`、线程亲和性断言、手动虚拟时钟 `advance_to/pump_once/drain` 与线程模式 `start/stop`、监听器故障隔离、事件生命周期追踪器。默认 `tick_period_s = data_timeout_s / 12`（3.0s 超时配置下为 0.25s），显式传入 `tick_period_s` 时保持调用方值不变。
- 新增只读 `get_health_status()`：返回 `worker_state`、`worker_alive`、`stop_requested`、`snapshot_seq`、`snapshot_rx_now_s`、`snapshot_is_live_diagnostic`，仅作为快照健康限定，不扩大为服务监控重构。**Worker 停止或异常退出后，`get_snapshot()` 只是最后历史报警快照，不得被解释为当前实时诊断状态。**
- 明确软实时边界：线程调度、超时释放延迟与 tick 调度抖动只是宿主相关的观测值，不是严格实时保证；实测观测见第 9 节与 `evidence/watchdog-default-tick-realtime-r11r2.json`。
- `independent_metrics_audit.py` 保持零生产模块 import；同步 `_AuditChannelSM.tick/set_enabled/前置 stale/S4a/S4b` 与独立融合函数；为 `_AuditChannelSM` 增加可选 `data_timeout_s` 参数，使随机差分在显式超时预算下严格同参比较；既有 33,000 行审计路径与已提交 JSON 完全一致。
- `verify_recompute.py` 新增 Stage W `run_watchdog_r11r2_stage()`：以 3 个隔离子进程分组并行执行全部 100 项新测试并与主进程 Stage A/B/H/C 并发（旧证据写入延后到全部子进程 join 后），断言 100 项、0 failures/errors/skipped；结果纳入退出码与 stdout `CASE_R11_R2_WATCHDOG_VERIFY`，并单独写入 `docs/content/robotics-r11/r11-r2/evidence/verify-recompute-r11r2.json`，不修改 R11-R1 `case-recompute.json` 的键集与字节。
- 修复过程中对新增测试自身三处场景构造错误进行了修正（未修改任何历史/冻结测试断言）：`persist` 与超时预算对齐、冻结时间戳洪泛下允许数据路径 S4a 或 watchdog tick 释放、随机差分审计超时参数显式对齐；另将引擎入队日志事件类型统一为 `tick`。

## 4. 新增边界测试清单（100 项）

| 组 | 数量 | 覆盖要点 |
| --- | --- | --- |
| W1 Tick 只读 | 15 | AST 禁止调用 step/谓词、五态锚点不变、不分配事件号、3.0s 与 EPS 边界、幂等超时、回退钳制、NaN/Inf 回退、首次 tick 诚实、融合不刷新 active window、永不 recovered、elapsed 单调、默认周期 3.0→0.25 与文档公式守卫 |
| W2 前置 stale 与恢复 | 16 | 五态恢复不继承、低分/迟滞带/gap_jump 恢复、重复 20 帧/回退/NaN/Inf、冻结+enabled=False/低分/data_ok=False、间歇缺失、AST 顺序、不重复释放、regime 立即退出、30s 后重新启用不复用旧事件 |
| W3 真实时间线程 | 11 | 零帧真实超时自主释放（默认 0.25s tick）、4s 连续流无误超时、采集线程静默、stop drain、regime_exit 单次、真实超时后恢复小 persist、启停幂等、监听顺序、tick 周期上界、外部 tick、默认周期 3 次实测释放延迟/调度抖动/最大观测 |
| W4 可控时钟与场景 | 16 | 场景 A/B/C(30s,3600s)/D/E/F、部分通道断流、方法族隔离、40 次重启事件 ID 严格递增、非均匀积分权重对齐、无错误 recovered、dq 枚举稳定 |
| W5 并发 | 10 | 8 提交线程连续 ack、1 万快照并发读、不变量与 tracker、50 轮交错、跨线程 manual 拒绝、stop drain 拒新、同 key 优先级、冻结时间戳洪泛释放、启停拒绝、50 生命周期无线程泄漏 |
| W6 融合/切片/指标 | 10 | 签名不变、融合 family 隔离、event_id 不变量、retrigger/恢复新号、四方法族事件切片、工程指标权重对齐、release 分类 |
| W7 审计独立性 | 8 | AST 仅标准库/禁 import 生产、独立 tick/set_enabled、5000 行随机数据差分、混合 tick/regime 差分、10000 行融合差分、纯函数行为、live audit 匹配已提交报告、checksPerformed 全真 |
| W8 冻结证据零差异 | 10 | 33000 行/152 事件/220 per-seed/44 聚合、`sim.run_all` 等值、CSV/摘要 SHA、引擎数据行与直接 L1 一致、live audit 与已提交 JSON 相等且 mismatch=0、历史完整性、封签 SHA 与 35/20/10 测试计数、R11-R1 证据/报告 SHA 不变、路径清洁 |
| W9 交付门禁 | 4 | 报告存在与非 PLC 部署诚实声明、故障注入证据 A–F 五元组、100 项计数常量、git 改动范围白名单 |

## 5. 旧实验数据与新版本逐点差异

- 训练种子：`[10001, 10002]`；校准种子：`[20001, 20002]`；测试种子：`[30001, 30002, 30003, 30004, 30005]`，与基线完全一致且三者互不相交。
- 冻结阈值：`persist_duration_s = 3.0`、`calibMarginFactor = 1.06`、`maxGapFactor = 1.5`、`EPS = 1e-9`、默认 `data_timeout_s = 3.0`、`tick_period_s = data_timeout_s / 12 = 0.25`，未放宽或修改；显式 `tick_period_s` 覆盖契约保持不变。
- 离线 1Hz 结果：`sim.run_all(write_outputs=False)` 与已提交 `docs/content/robotics-r11/case/results_summary.json` 完全相等；33,000 行逐点证据、152 条事件、220 项 per-seed 方法核对、44 项聚合核对均为 0 差异；以下 SHA-256 保持基线值：
  - `pointwise_alarms_1hz.csv.gz`: `c562d0594de3700f9d137ae2a3cc6ae256ad95106a2cbaabd7872a9847a7e2ea`
  - `alarm_events_1hz.csv`: `7d03b3bfeabe0cb6c3ff35f62df2287022fb5a5c76f4142c17abd490532a0063`
  - `results_summary.json`: `1ebb4b62485e7629f685185e88590c59a3147e4846093f263519791f7ecc4530`
  - `results_summary.csv`: `76ea131ffa16bff95034b0f3909ce35cd0a91c63cdaecca2ab6829f45e9c3f7c`
  - `r11-r1/evidence/case-recompute.json`: `a8d6ebe35fa2be60285fe5d9de74543625f65f36170ce19bb7f92b1b6a580e2e`
  - `r11-r1/evidence/independent-metrics-audit.json`: `ded2d41756bc142d6b995f9a62a16eb64664ffccbc479df287a3b80b30c2c1e7`
- 新版本逐点差异：0 行内容变化、0 条事件变化、0 项聚合变化；新增观测键仅存在于状态机返回字典，不进入固定 126 列 CSV。

## 6. 独立复算结果

`independent_metrics_audit.py` 仍保持纯标准库与生产模块隔离；独立复算结果与已提交 R11-R1 审计报告键值完全相等：`pointwiseRowsAudited = 33000`、`eventsCsvRowsAudited = 152`、`perSeedMethodChecks = 220`、`aggregatedMethodChecks = 44`、`mismatchCount = 0`、`ok = true`。实时审计复核通过 W8-01/W8-05 与随机差分 W7-03/04/05 验证。

## 7. 测试与门禁

- R11-R2 新增测试：`docs/content/robotics-r11/case/test_r11_r2_watchdog.py`，共 100 项，单独运行与 Stage W 中均应 100/100 通过、0 failures/errors/skipped。
- 历史冻结测试：35 项 R11-R1 报警持续性测试、20 项第二轮红队回归、10 项 R11 案例测试，文件字节与断言均未修改。
- 正式 117 套测试与 Chromium/Firefox/WebKit 跨浏览器、content-gate 由最终提交在 PR #85 的 GitHub Actions 中核验；本报告不提前声明未完成的 CI 结果。
- 故障注入实测见 `docs/content/robotics-r11/r11-r2/FAULT_INJECTION_REPORT.md` 与 `docs/content/robotics-r11/r11-r2/evidence/watchdog-fault-injection-r11r2.json`。

## 8. 约束与验收结论口径

代码修改在隔离 worktree 的独立提交中完成，PR #85 保持 OPEN，未推到 main，未自动合并，未启动 Content-R12 或 M5E。只有在最终 SHA 的 117 套 CI、三浏览器与 content-gate 实际成功后，才可给出验收通过结论；任何未验证项均不标记 PASS。

## 9. R11-R2-FINAL 默认周期修正与实测观测

- **默认配置守卫（W1-15）：** `SingleWriterWatchdogEngine([_spec()])` 在默认 `data_timeout_s = 3.0` 下断言 `tick_period_s == 0.25`、`DEFAULT_TICK_PERIOD_DIVISOR == 12.0`、`tick_period_s == data_timeout_s / 12`；显式 `tick_period_s=0.4` 仍被原样保留。同时守卫源码文档、设计报告与实施报告中 `tick_period_s = data_timeout_s / 12` 公式、`0.25` 数值、无旧 `/ 4` 错误表达式，并确认 `get_health_status` 与历史快照声明存在。
- **默认周期真实时间专项（W3-11）：** 不显式传 `tick_period_s`，在 3.0s 超时下执行 3 次无新帧断流真实等待试验，记录实际释放延迟、超出 3.0s 预算的 overrun、periodic tick 调度 lateness 与周期偏差的均值/最大值。本地隔离 worktree 观测结果：

| 指标 | 最小 | 均值 | 最大 |
| --- | ---: | ---: | ---: |
| 实际超时释放延迟（s） | 3.004844 | 3.011210 | 3.014437 |
| 释放超出 3.0s 预算（s） | 0.004844 | 0.011210 | 0.014437 |
| periodic tick 调度 lateness（s） | 0.007817（均值） | 0.008280（3 次均值） | 0.014597（单次最大） |
| periodic tick 周期绝对偏差（s） | — | — | 0.013655 |

- **观测证据与边界：** 上述观测值保存在 `evidence/watchdog-default-tick-realtime-r11r2.json`。它们只是本地 Python 进程内软件看门狗在特定宿主与线程调度下的软实时观测，**不是严格实时保证**，不同机器、负载和 CI runner 上会有差异；W3-11 对合理边界作断言并输出当次 `R11R2_REALTIME_METRICS`，不把本地数值硬编码为跨环境保证。
- **Worker 健康声明：** `get_health_status()` 返回 `worker_state`、`worker_alive`、`stop_requested`、`snapshot_seq`、`snapshot_rx_now_s`、`snapshot_is_live_diagnostic`。W3-11 在运行中确认 `worker_state="running"` 且 `snapshot_is_live_diagnostic=true`，停止后确认 `"stopped"` 且 `false`。Worker 停止或异常退出后，历史 `get_snapshot()` 不得被解释为当前实时诊断状态；该接口仅为最小只读健康限定，不扩展为完整服务监控重构。