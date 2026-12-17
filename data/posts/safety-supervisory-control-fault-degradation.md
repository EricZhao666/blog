# 安全约束、监督控制与故障降级：控制权交接与重启恢复

工业控制系统的核心矛盾是：性能优化希望控制器尽量“能动”，而安全要求它在测量不可信、执行器异常或通信中断时“别乱动”。监督控制层的作用就是在两者之间做明确、可审计的切换：谁能写执行器、什么时候降级、如何从故障恢复、重启后哪些旧命令必须丢弃。本文用状态机、约束和合成示例说明控制权交接与重启恢复的设计方法；控制系统异常恢复必须把命令清理、反馈核对与恢复权限视为同一个状态机问题。

## 1. 工程问题与典型场景

监督控制需要处理：

- 正常自动、限定自动、保持、手动、降级、停机与重启之间的模式转换；
- 基础过程控制（BPCS）与安全仪表系统（SIS）的职责隔离；
- 传感器坏值、通信超时、执行器反馈不一致、控制器求解失败；
- 操作员接管、远程/就地控制权切换、维护旁路与恢复；
- 重启后未决控制动作、旧的队列命令和过期设定值。

一个常见事故链是：传感器故障 → 控制器继续追错误偏差 → 执行器饱和/卡涩 → 操作员切手动 → 故障清除后直接切自动，积分器或 MPC 内部状态仍停留在故障前 → 执行器跳变。监督控制必须在每个阶段切断这条链。

## 2. 数学模型与状态机表述

### 2.1 模式与转移

监督层可表示为有限状态机，状态集合例如：

```text
M = {INIT, AUTO, CONSTRAINED, HOLD, MANUAL, DEGRADED, TRIP, RESTART}
```

每次转移由守卫条件触发：

```text
guard(sensor_health, actuator_feedback, comm_ok, operator_cmd, fault_code)
```

关键约束：

- 只有 `AUTO / CONSTRAINED / MANUAL` 等明确状态可以写执行器，`TRIP` 下普通控制器只能读状态；
- 进入 `HOLD/DEGRADED` 时记录保持输出、原因、时间戳和已取消的未决命令；
- 从 `MANUAL/HOLD` 进入 `RESTART` 前，必须核对执行器反馈与输出一致、测量有效性恢复；
- 从 `RESTART` 回到 `AUTO` 采用斜坡或验证过的无扰恢复，不允许直接跳回旧输出。

### 2.2 安全约束与监督选择

可以用约束形式描述安全包络：

```text
g_j(x, u) <= 0,  j = 1..m
```

局部监督器可以采用选择器（低选/高选）、 override、速率限制或控制屏障函数（CBF）二次规划。CBF-QP 将性能目标与安全约束放在同一个优化中：

```text
min_u ||u - u_nominal||^2
s.t. L_f h(x) + L_g h(x) u + alpha(h(x)) >= 0
     u_min <= u <= u_max
```

但必须强调：**CBF/QP 不能替代独立安全仪表系统**。如果求解器不可行、状态估计错误或执行器不跟随，监督层要能退回经过验证的安全控制器或停车逻辑，而不是继续求解。Simplex 架构正是这种“高性能控制器 + 经过验证的安全基线 + 运行时切换”的工程范例。

## 3. 可复现示例：接管、过期命令与重启核对

下面代码为**合成示例**，演示一个最小 `Supervisor`：正常自动接受命令；传感器故障进入 `HOLD` 并清除未决命令；手动接管后，旧队列命令被拒绝；重启时先检查阀门反馈是否与保持输出一致，不一致则拒绝恢复；一致后进入 `RESTART` 并按限速斜坡恢复。

```python
class Supervisor:
    def __init__(self):
        self.mode = 'NORMAL'; self.out = 0.5
        self.pending = None; self.log = []

    def _go(self, mode, why):
        self.log.append((mode, why)); self.mode = mode

    def command(self, value, cmd_id):
        if self.mode == 'NORMAL':
            self.out = max(0.0, min(1.0, value))
            self.pending = cmd_id
            return 'accepted'
        if self.mode == 'MANUAL':
            self.pending = None
            return 'rejected_manual'
        return 'rejected_hold'

    def sensor_fault(self):
        self.pending = None
        self._go('HOLD', 'sensor_fault')

    def operator_manual(self):
        self.pending = None
        self._go('MANUAL', 'operator_takeover')

    def restart(self, valve_feedback):
        if self.mode != 'MANUAL':
            return 'not_ready'
        if abs(valve_feedback - self.out) > 0.02:
            return 'actuator_mismatch'
        self.pending = None
        self._go('RESTART', 'reconciled')
        return 'ok'

    def tick(self):
        if self.mode == 'RESTART':
            self.out = min(1.0, self.out + 0.1)
            self._go('NORMAL', 'ramp_complete')
        return round(self.out, 3)

s = Supervisor()
trace = [('init', s.mode, s.out)]
trace.append(('cmd_1', s.command(0.7, 1), s.out))
s.sensor_fault(); trace.append(('fault', s.mode, s.out))
trace.append(('stale_cmd', s.command(0.2, 0), s.out))
s.operator_manual(); trace.append(('manual', s.mode, s.out))
trace.append(('restart_mismatch', s.restart(0.9), s.mode))
trace.append(('restart_ok', s.restart(0.7), s.mode))
out_after = s.tick(); trace.append(('ramp', s.mode, out_after))
print([x[0] + ':' + x[1] for x in s.log])
print(trace)
print(round(abs(out_after - 0.7), 3), s.pending)
```

合成输出：

```text
['HOLD:sensor_fault', 'MANUAL:operator_takeover', 'RESTART:reconciled', 'NORMAL:ramp_complete']
...
0.1 None
```

结果说明：故障后旧命令被拒绝；重启前阀门反馈 `0.9` 与保持输出 `0.7` 不一致时被拒绝，反馈回到 `0.7` 后才允许进入 `RESTART`；恢复时输出按 0.1 步长斜坡上升，未决命令保持为空。示例只演示状态逻辑，真实系统还需加入计时器、权限校验、命令序列号、冗余确认和审计日志。

## 4. 控制权交接与重启恢复设计

1. **所有权唯一**：任一时刻明确唯一的输出写入者；操作员、自动控制器、监督器、维护工具之间通过所有权令牌/状态机交接，禁止多个模块同时写同一执行器。
2. **无扰交接**：手动时控制器跟踪实际输出；从手动切回自动前把积分器/预测状态初始化到当前输出，并限制第一步变化率。
3. **命令幂等与过期**：每个命令带序号与时间戳；重启后拒绝旧序号或超时命令，先核对执行器实际位置和模式。
4. **测量恢复确认**：测量恢复后先通过合理性/一致性检查，再经过确认窗口才允许退出 `HOLD`；不要仅凭单个采样恢复。
5. **重启流程**：加载上次批准参数与安全输出 → 核对阀门/电机反馈 → 清除未决动作 → 低速斜坡恢复 → 检查跟踪误差与质量响应 → 恢复监督优化。
6. **职责隔离**：SIS 独立完成安全停车；BPCS/监督层只负责过程优化与降级，不要把安全联锁旁路做成软件开关。

## 5. 稳定性、安全性与异常处理

- **求解器失败**：MPC/CBF-QP 超时或不可行时返回预定义安全动作，记录失败原因，停止继续写危险输出。
- **执行器故障**：阀门卡涩、反馈丢失、反转或定位器故障时切保持/手动；不能用积分器继续“推”。
- **通信与时钟**：心跳超时、时间戳倒序、网络抖动都应按故障处理；恢复后先同步时钟和状态。
- **操作员界面**：显示当前控制权、模式、限制原因和恢复条件，避免“看似自动、实际保持”的误判。
- **审计**：记录模式转换、命令、故障、接管、恢复和参数版本；事后分析必须能还原时间线。
- **质量确认**：控制权恢复不等于质量恢复，要等待质量结果或软测量置信度确认。

## 6. 常见工程错误

1. 手动/自动切换时直接清零积分器或 MPC 状态，造成输出跳变。
2. 故障时仅停止更新显示，不停止控制算法写执行器；或重启后自动重放旧命令队列。
3. 把“联锁已触发”与“控制器已降级”混为一谈，缺少状态同步。
4. 操作员切手动后，后台优化器仍计算并排队命令，切换回自动时一次性执行。
5. 未核对阀门实际反馈就恢复自动，或把反馈丢失当作“保持不动”的安全状态。
6. 把报警或软约束当作安全屏障，没有独立硬接线/安全仪表系统兜底。

## 7. 方法对比与适用边界

| 机制 | 解决的问题 | 边界 |
| --- | --- | --- |
| 状态机监督器 | 模式、权限、恢复流程可审计 | 需严格定义所有转移与默认安全状态 |
| 选择器/ override | 局部超限快速接管 | 多变量约束与复杂优先级需验证 |
| Simplex 架构 | 高性能控制器与安全基线切换 | 安全基线需独立验证，切换需满足时延 |
| CBF-QP | 连续安全约束下的性能优化 | 需可行性保障、状态估计与独立安全层 |
| 独立 SIS | 超压/超温等危险保护 | 不负责常规调节与优化 |

## 8. 参考论文与关联文章

- [Seto 等，1998：Simplex 安全在线升级架构](#/papers?kind=paper&target=pub-seto-simplex-1998)
- [Zhang 与 Jiang，2008：可重构容错控制综述](#/papers?kind=paper&target=pub-zhang-jiang-ftc-review-2008)
- [Ames 等，2017：控制屏障函数与安全关键二次规划](#/papers?kind=paper&target=pub-ames-cbf-qp-2017)
- 既有论文：[Desai 等，2019：SOTER 运行时可验证系统](#/papers?kind=paper&target=pub-desai-soter-2019)
- 既有文章：[[post:plc-state-machine-industrial-control|PLC 状态机与工业控制]]、[[post:industrial-closed-loop-control-architecture-engineering|工业闭环控制系统工程架构]]。

继续学习：

- [[post:pid-anti-windup-bumpless-transfer-engineering|PID 抗积分饱和、执行器约束与无扰切换]]
- [[post:industrial-process-drift-detection-online-compensation|工业过程漂移检测与在线补偿]]
- [[post:long-term-autonomous-industrial-control-architecture|长期自主工业控制系统架构]]