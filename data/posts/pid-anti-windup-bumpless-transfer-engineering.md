# PID 抗积分饱和、执行器约束与无扰切换的工程整定

PID 在工业现场失效，很多时候不是因为比例、积分、微分三项不会算，而是因为执行器有上下限和速率限制、模式会切换、传感器会坏、操作员会接管。积分器在输出饱和期间继续累积，等误差反向时控制器要花很长时间“退饱和”，表现为长时间不动作或大幅过冲；手动切回自动时如果积分器初值不对，输出会发生跳变。本文把抗积分饱和、执行器约束和无扰切换放在同一个回路状态机下讨论。

## 1. 工程问题与典型场景

适用场景包括：

- 调节阀、变频器、加热器存在明确输出上下限和速率限制；
- 串级控制中副回路饱和导致主回路积分继续增长；
- 操作员频繁在手动与自动之间切换；
- 分程控制、阀位限幅、启动升温和紧急降负荷；
- 控制器输出正常，但执行器反馈卡涩、死区或反向动作。

核心问题可以概括为：**控制器内部状态必须知道执行器实际能做什么**。如果控制器以为自己输出了 150%，而阀门只能开到 100%，那么多出来的 50% 并没有变成过程作用，却可能变成积分器里的“欠账”。

## 2. 数学模型与离散实现

连续 PID 的常用形式为：

```text
u(t) = Kc * [ e(t) + (1/Ti) * integral(e) + Td * de(t)/dt ]
```

离散实现时，微分项应加滤波，通常只对测量值微分以避免设定值阶跃造成的微分冲击：

```text
e[k] = sp[k] - y[k]
P[k] = Kc * e[k]
I[k] = I[k-1] + (Kc*Ts/Ti) * e[k] + aw[k]
D[k] = -Kc*Td/(Td + N*Ts) * (y[k] - y[k-1]) + ...
u_unsat[k] = P[k] + I[k] + D[k]
u[k] = clip(u_unsat[k], u_min, u_max)
u[k] = clip(u[k], u[k-1] - rate*Ts, u[k-1] + rate*Ts)
```

### 2.1 反算法（back-calculation）

反算法通过把“未限幅输出”与“实际输出”的差反馈到积分器：

```text
aw[k] = (u[k] - u_unsat[k]) / (Kc * Tt) * Ts
```

其中 `Tt` 为跟踪时间常数。`Tt` 越小，积分器被拉回得越快；工程上常取 `Tt ≈ sqrt(Ti*Td)` 或 `Tt ≈ Ti`，没有微分项时可取 `Tt ≈ Ti` 或更小并验证稳定性。若控制器含前馈，反算项应基于“反馈控制器输出”和总输出限幅后的差，避免把前馈量误算成积分欠账。

### 2.2 条件积分与钳位

条件积分在输出已饱和且误差仍推动饱和方向时冻结积分：

```text
if (u_unsat > u_max and e > 0) or (u_unsat < u_min and e < 0):
    do not integrate
else:
    I[k] = I[k-1] + Ki * Ts * e[k]
```

钳位实现简单，但在饱和边界附近可能出现抖振；反算法通常更平滑，且便于与模式跟踪统一。

### 2.3 无扰切换

手动时令积分器/内部状态跟踪实际输出：

```text
I_track = u_manual - P[k] - D[k]
```

切换回自动时直接以 `I_track` 作为初值，或先进入 `TRACK` 状态若干周期再切 `AUTO`。为减少噪声引起的误切换，可加入回差和最短保持时间；设定值变化宜经过斜坡或设定值权重处理。

## 3. 参数选择与工程整定

1. 先用对象模型做保守整定。以 FOPDT 为例，SIMC 规则可作为起点：`Kc = tau / (K*(tau_c + theta))`，`Ti = min(tau, 4*(tau_c + theta))`，其中 `tau_c` 是期望闭环时间常数，取 `tau_c >= theta` 可避免过激。
2. `Tt` 先取 `Ti` 或 `sqrt(Ti*Td)`，在饱和到退饱和工况下比较超调与恢复时间；不要为了“快”把 `Tt` 设得过小而引入积分环振荡。
3. 微分滤波系数 `N` 常取 8–20（或按 `Td/N` 不超过采样周期的数倍）；采样周期通常不大于 `Ti/10` 与 `Td/2` 的较小者。
4. 对执行器速率限制，限幅应按工程单位/秒定义，并与阀门行程时间、变频器加减速时间一致；不要把“位置限幅”和“速率限幅”混成一个系数。
5. 设定值斜坡时间应大于对象主导时间常数的若干分之一，避免一上来就把积分器推到饱和区。

## 4. 可复现示例：无抗饱和、钳位与反算法对比

下面为**合成仿真示例**：FOPDT 对象取 `K=1.5, tau=8 s, theta=1 s`，采样 `Ts=0.5 s`，PI 取 `Kc=1.5, Ti=8 s`，输出限幅 `[0, 1.2]`。初始 2–25 s 设定值 2.0 使回路长期饱和，25 s 后设定值降到 0.8，观察退饱和和恢复过程。比较三种实现：`none`（无抗饱和）、`clamp`（条件积分）、`backcalc`（反算法，`Tt=4 s`）。

```python
import math

def run(mode='none', T=70.0, dt=0.5):
    K, tau, theta = 1.5, 8.0, 1.0
    Kc, Ti, Tt = 1.5, 8.0, 4.0
    umin, umax = 0.0, 1.2
    a = math.exp(-dt / tau); b = K * (1 - a); d = 2
    ubuf = [0.0] * d; x = 0.0; integ = 0.0; rows = []
    for k in range(int(T / dt)):
        t = k * dt
        sp = 2.0 if 2.0 <= t < 25.0 else 0.8
        e = sp - x
        u_unsat = Kc * (e + integ)
        u_sat = max(umin, min(umax, u_unsat))
        if mode == 'none':
            integ += dt * e / Ti
        elif mode == 'clamp':
            if not ((u_unsat > umax and e > 0) or (u_unsat < umin and e < 0)):
                integ += dt * e / Ti
        elif mode == 'backcalc':
            integ += dt * (e / Ti + (u_sat - u_unsat) / (Kc * Tt))
        u_d = ubuf[0]; ubuf = ubuf[1:] + [u_sat]
        x = a * x + b * u_d
        rows.append((t, sp, x, u_sat))
    win = [r for r in rows if r[0] >= 25.0]
    iae = sum(abs(r[1] - r[2]) for r in win) * dt
    settle = None
    for i, r in enumerate(win):
        if all(abs(q[2] - 0.8) <= 0.04 for q in win[i:i+6]):
            settle = round(r[0] - 25.0, 2); break
    return round(iae, 3), settle, round(max(r[2] for r in win), 3), round(min(r[2] for r in win), 3)

for mode in ('none', 'clamp', 'backcalc'):
    print(mode, run(mode))
```

示例输出（合成数据）：

| 策略 | 25–70 s IAE | 恢复至 ±5% 时间 / s | 窗口最大输出 | 窗口最小输出 |
| --- | --- | --- | --- | --- |
| 无抗饱和 | 15.154 | 33.0 | 1.758 | 0.808 |
| 条件积分钳位 | 3.486 | 9.0 | 1.716 | 0.800 |
| 反算法 `Tt=4` | 3.430 | 7.5 | 1.721 | 0.789 |

在同样的控制器增益下，无抗饱和策略在设定值回落后用了 33 s 才回到 ±5%，而反算法只用了 7.5 s，IAE 从 15.154 降到 3.430。这个结果只说明抗饱和处理了“积分欠账”，并不意味着可以随意提高 `Kc`；如果对象延迟被低估或整定过于激进，即使有抗饱和仍会振荡。因此整定顺序应是：先保证模型和增益合理，再处理饱和，最后检查扰动与模式切换。

## 5. 稳定性、安全性与异常处理

- **执行器反馈**：定期比较控制器输出与阀位/转速反馈，偏差过大时报警并限制继续积分；反馈丢失时保持安全输出或切手动。
- **模式切换**：手动时积分器跟踪输出；切回自动前检查过程偏差、输出速率和设定值斜坡。不要在自动切换时重置 PID 参数或把积分器清零。
- **饱和与积分分离**：输出限幅后仍要检查“输出变化是否真正作用于过程”。例如阀门已卡死，控制器输出变化不会带来过程变化，此时继续积分是危险的。
- **重启恢复**：重启后先恢复限幅、速率和输出保持值，再按斜坡进入自动；禁止直接恢复故障前的高输出。
- **串级结构**：副回路饱和时，主回路输出也要进入跟踪/限幅状态，否则主回路积分会累积；副回路切手动时主回路应同步降级。
- **独立安全**：PID 限幅不是安全联锁。超压、超温等保护必须由独立逻辑或安全仪表系统完成。

## 6. 常见工程错误

1. 只在最后一行对 `u` 限幅，却继续用未限幅输出更新积分器。
2. 手动切自动时把积分器清零，导致输出从手动值突跳到比例项。
3. 忽略速率限制，只检查位置上限，造成阀门或电机频繁饱和。
4. 设定值阶跃时直接对误差微分，产生巨大微分冲击；应使用测量微分或设定值斜坡。
5. 正反作用搞错，或串级回路方向不一致，导致积分单调饱和。
6. 将输出反馈误认为流量/质量反馈；阀门开度变化不等于质量达标。

## 7. 方法对比与适用边界

| 方法 | 优点 | 不足/适用条件 |
| --- | --- | --- |
| 条件积分钳位 | 实现简单，易审计 | 边界附近可能抖振；多约束/前馈下需仔细定义条件 |
| 反算法 | 退饱和平滑，便于统一手动跟踪 | 需要合理选择 `Tt`，与前馈/限幅结构配合 |
| 积分分离/设定值斜坡 | 减少大阶跃冲击 | 不解决执行器卡涩和执行器速率约束 |
| 模型预测控制 | 可显式处理多变量与多约束 | 需要模型、求解器和可行性回退，不能替代安全联锁 |

## 8. 参考论文与关联文章

- [Kothare 等，1994：抗积分饱和设计的统一框架](#/papers?kind=paper&target=pub-kothare-antiwindup-1994)
- 既有论文：[Åström 与 Hägglund，1984：PID 自整定](#/papers?kind=paper&target=pub-astrom-pid-autotuning-1984)、[Skogestad，2003：SIMC 整定规则](#/papers?kind=paper&target=pub-skogestad-simc-2003)、[Mayne 等，2000：约束 MPC 稳定性](#/papers?kind=paper&target=pub-mayne-constrained-mpc-2000)
- 关联文章：[[post:industrial-closed-loop-control-architecture-engineering|工业闭环控制系统工程架构]]、[[post:industrial-process-system-identification-dynamic-modeling|工业过程系统辨识与动态响应建模]]、[[post:industrial-mpc-multi-constraint-optimization|工业模型预测控制：多约束优化、可行性恢复与在线实施]]、[[post:industrial-ai-closed-loop-process-optimization|工业 AI 生产闭环控制与优化]]。

后续学习：在 [PID 控制实验室](#/lab/pid-control) 中对比饱和工况下的积分钳位与反算法；然后进入 [[post:iterative-learning-run-to-run-control|迭代学习控制与 Run-to-Run Control]] 观察批次间偏移如何与底层回路饱和相互作用。