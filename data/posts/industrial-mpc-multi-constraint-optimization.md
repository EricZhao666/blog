# 工业模型预测控制：多约束优化、可行性恢复与在线实施

模型预测控制（MPC）在工业过程控制中的价值，不在于“在线解一个优化题”，而在于把未来若干步的预测、输入/输出约束、执行器速率限制和扰动估计统一到一个可审计的滚动优化框架里。真正决定 MPC 能否长期运行的，通常是三件事：模型与延迟是否可信、优化不可行时怎么办、以及执行器约束和手动切换时如何保持无扰。本文给出工业 MPC 的工程化表述、一个纯 Python 的可复现示例和上线检查清单。

## 1. 工程问题与适用场景

适合使用 MPC 的场景：

- 多输入多输出过程存在耦合，单回路 PID 难以协调；
- 温度、压力、阀位、速率等存在明确硬约束；
- 需要提前利用纯滞后信息，减少超调；
- 需要把经济目标或质量约束纳入同一滚动优化；
- 操作工况变化后仍希望维持约束可行性。

不适合直接把 MPC 当作万能替代品的场景：

- 对象模型未经辨识和验证，或延迟估计严重偏差；
- 传感器、执行器没有有效性判断，坏值直接进入优化；
- 没有求解器监控、可行性回退、手动接管和审计；
- 把安全联锁交给 MPC 的软约束，而没有独立保护层。

## 2. 数学模型与优化表述

取离散状态空间模型：

```text
x[k+1] = A*x[k] + B*u[k] + B_d*d[k]
y[k]   = C*x[k] + C_d*d[k]
```

其中 `d` 为可测扰动或通过扰动观测器估计的等效扰动。目标函数常用增量形式：

```text
min_{ΔU} J = sum_{j=1}^{Np} || y[k+j|k] - r[k+j] ||_Q^2
             + sum_{j=0}^{Nc-1} || Δu[k+j|k] ||_R^2
```

约束包括：

```text
u_min <= u[k+j] <= u_max
Δu_min <= Δu[k+j] <= Δu_max
y_min - s_lo <= y[k+j|k] <= y_max + s_hi
s_lo, s_hi >= 0
```

工程实施要点：

- **预测时域** `Np` 应覆盖对象主要动态和纯滞后，通常至少覆盖 2–3 倍主导时间常数；**控制时域** `Nc` 可小于 `Np`，用分块控制减少变量数。
- **权重** `Q, R` 要按工程单位归一化；不同量纲直接比较会导致某个变量支配优化器。
- **输出约束软化**：传感器噪声或短暂扰动会使硬输出约束不可行，应使用带惩罚的松弛变量或明确可行性回退，同时不让安全联锁依赖软约束。
- **无静差**：模型增益/偏置失配会留下稳态偏差，应使用扰动模型与状态观测器（如增广状态估计），并检查可检测性。
- **滚动执行**：只施加第一步控制，下一步重新估计状态和扰动再优化；不能在优化不可行时停留在旧计划上。

## 3. 可复现示例：带输入与速率约束的 MPC

以下为**合成仿真示例**：一阶加纯滞后对象 `K=1.5, tau=8 s, theta=1 s`，采样 `Ts=0.5 s`，输入 `u ∈ [0, 1.2]`，速率 `|Δu| ≤ 0.15/步`。控制时域用两个增量块：前 3 步使用 `Δu0`，后 3 步使用 `Δu1`；预测时域 `Np=6`。目标为设定值 1.5（在最大输入对应的稳态 1.8 以内），优化器用带投影的坐标搜索演示约束优化过程。

```python
import math

K, tau, theta, dt = 1.5, 8.0, 1.0, 0.5
a = math.exp(-dt / tau); b = K * (1 - a)
d = 2; Np, Nc = 6, 2
umin, umax = 0.0, 1.2
dumin, dumax = -0.15, 0.15
Q, R = 1.0, 0.05

def rollout(x0, hist, u0, du, sp):
    x = x0; buf = list(hist); cost = 0.0
    u = u0 + du[0]
    for j in range(Np):
        if j == 3:
            u = max(umin, min(umax, u0 + du[0] + du[1]))
        u = max(umin, min(umax, u))
        u_d = buf[0]; buf = buf[1:] + [u]
        x = a*x + b*u_d
        cost += Q*(x - sp)**2 + R*((du[0] if j < 3 else du[1])**2)
    return cost

def solve_mpc(x, hist, u0, sp):
    du = [0.0, 0.0]
    lo = [max(dumin, umin - u0)] * Nc
    hi = [min(dumax, umax - u0)] * Nc
    lr = 0.03
    best = rollout(x, hist, u0, du, sp)
    for _ in range(80):
        improved = False
        for j in range(Nc):
            for step in (-lr, lr):
                cand = du[:]
                cand[j] = max(lo[j], min(hi[j], cand[j] + step))
                c = rollout(x, hist, u0, cand, sp)
                if c < best:
                    best, du, improved = c, cand, True
        if not improved:
            lr *= 0.5
        if lr < 1e-4:
            break
    return u0 + du[0]

x = 0.0; u = 0.0; hist = [0.0] * d; rows = []
for k in range(160):
    t = k * dt
    sp = 1.5 if t >= 2.0 else 0.0
    u_cmd = solve_mpc(x, hist, u, sp)
    u = max(umin, min(umax, u_cmd))
    u_d = hist[0]; hist = hist[1:] + [u]
    x = a*x + b*u_d
    rows.append((t, sp, x, u))

window = [r for r in rows if r[0] >= 2.0]
iae = sum(abs(r[1] - r[2]) for r in window) * dt
outside = [r[0] for r in rows if abs(r[1] - r[2]) > 0.03]
settle = outside[-1] if outside else 0.0
peak = max(r[2] for r in rows)
max_du = max(abs(rows[i][3] - rows[i-1][3]) for i in range(1, len(rows)))
print(round(iae, 3), round(settle, 2), round(peak, 4),
      round(max_du, 4), round(rows[-1][2], 4))
```

合成仿真结果：

| 指标 | 数值 |
| --- | --- |
| 2–80 s IAE | 11.443 |
| 进入 ±0.03 邻域并保持的整定时间 | 17.5 s |
| 最大输出 | 1.5012（超调约 0.08%） |
| 输入范围 | 0.0–1.2 |
| 最大单步 `|Δu|` | 0.15 |
| 终值 | 1.5000 |

这个示例只用于说明约束优化与滚动执行的关系。真实工业 MPC 还应加入状态估计、扰动模型、终端代价/约束、软约束和求解器状态监控；这里用一个 2 变量坐标搜索代替工业 QP 求解器，目的不是性能对比，而是让约束和可行性的数值关系透明可复现。

## 4. 在线实施与可行性恢复

上线前建议按下表逐项验收：

1. **模型与延迟核对**：开环预测与实测对比，重点检查纯滞后和增益误差；模型切换必须经审批与回滚准备。
2. **约束定义**：硬约束仅保留必须由设备/工艺保证的物理边界；易受噪声影响的输出上限使用软约束或滤波后约束。
3. **目标与量纲**：按工程单位缩放 `Q/R`，避免输入、输出量级差异造成数值病态；对重要变量检查优先级。
4. **状态与扰动估计**：观测器稳定、噪声模型合理；无静差要求下检查增广系统可检测性。
5. **可行性回退**：求解失败、超时或约束冲突时进入明确的降级动作（保持、切手动、放松软约束），并记录原因与最后一次可行解。
6. **无扰切换**：手动/自动切换时让 MPC 内部状态跟踪当前输入与输出，避免执行器阶跃；参数更新同样要走无扰路径。
7. **计算资源与超时**：监控求解时间、迭代次数、目标值和约束违反量；超过截止时间必须返回安全动作。

## 5. 稳定性、安全性与异常处理

- **稳定性**：有限时域滚动优化不一定天然稳定，需要终端约束、终端代价或足够长预测时域；模型失配和未建模延迟会削弱稳定性，应通过闭环验证和保守权重处理。
- **执行器饱和与速率**：约束必须覆盖绝对位置和增量速率；若优化失败或执行器反馈不跟随，应触发保持/降级，而不是继续累加控制量。
- **测量异常**：对输入测量做有效性检查、变化率限制与软测量置信度判断；坏值不应进入状态估计。
- **安全联锁**：独立于 MPC 的超压/超温保护不能被软约束替代；MPC 的约束违反报警不能当作安全屏障。
- **重启恢复**：重启后先同步执行器反馈与状态估计，确认无未决动作后再恢复滚动；禁止自动重放旧预测轨迹。

## 6. 常见工程错误

1. 预测时域短于纯滞后，控制器“看不到”已经发生的响应而继续加大输出。
2. 把不同量纲的误差直接加权，导致某个不重要的变量支配目标。
3. 输出约束处理为硬约束且噪声大，频繁不可行后求解器随机返回旧解。
4. 忽略稳态偏差，缺少扰动模型或积分作用，模型失配后长期偏离设定值。
5. 只做离线阶跃仿真就上线，没有在闭环小扰动、饱和、通信延迟和手动接管下检查。
6. 将 MPC 输出直接覆盖手动状态，或模式切换时不做无扰初始化。

## 7. 方法对比与适用边界

| 方法 | 多约束处理 | 多变量耦合 | 现场门槛 |
| --- | --- | --- | --- |
| PID + 选择器/前馈 | 通过限幅和逻辑间接处理 | 依赖配对与解耦 | 低，可预测性强 |
| 线性 MPC | 显式处理约束和速率 | 天然集中协调 | 需要模型、状态估计与求解器运维 |
| 鲁棒 MPC | 对不确定性做保守约束 | 同上，计算更重 | 适合模型不确定但安全裕度明确的场景 |
| 数据驱动预测控制 | 直接使用历史轨迹 | 依赖数据质量与激励 | 需要在线数据管道与适用域监测 |

## 8. 参考论文与关联文章

- [Morari 与 Lee，1999：MPC 的过去、现在与未来](#/papers?kind=paper&target=pub-morari-lee-mpc-1999)
- [Qin 与 Badgwell，2003：工业 MPC 技术综述](#/papers?kind=paper&target=pub-qin-badgwell-mpc-survey-2003)
- [Rawlings 与 Muske，1993：约束滚动时域控制稳定性](#/papers?kind=paper&target=pub-rawlings-muske-stability-1993)
- [Kothare 等，1996：基于 LMI 的鲁棒约束 MPC](#/papers?kind=paper&target=pub-kothare-robust-mpc-lmi-1996)
- [Kothare 等，1994：抗积分饱和统一框架](#/papers?kind=paper&target=pub-kothare-antiwindup-1994)
- [Pannocchia 与 Rawlings，2003：无静差 MPC 的扰动模型](#/papers?kind=paper&target=pub-pannocchia-rawlings-offset-free-2003)
- 既有论文：[Mayne 等，2000：约束 MPC 稳定性与最优性](#/papers?kind=paper&target=pub-mayne-constrained-mpc-2000)

继续学习：

- [[post:industrial-process-system-identification-dynamic-modeling|工业过程系统辨识与动态响应建模]]
- [[post:pid-anti-windup-bumpless-transfer-engineering|PID 抗积分饱和、执行器约束与无扰切换的工程整定]]
- [[post:multivariable-decoupling-rga-control|多变量耦合分析与解耦控制：RGA、配对与工程化折中]]
- 既有文章：[[post:robot-lqr-ilqr-ddp-mpc|LQR、iLQR、DDP 与 MPC]]、[[post:industrial-ai-closed-loop-process-optimization|工业 AI 生产闭环控制与优化]]。