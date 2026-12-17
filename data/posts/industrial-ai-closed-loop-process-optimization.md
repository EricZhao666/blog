过程控制分两层：底层回路把被控量稳定在设定值（PID），上层优化器决定设定值取多少（实时优化、贝叶斯优化或强化学习）。工业 AI 的作用主要在上层，但它必须尊重底层回路的时间尺度与约束。

## 底层：PID 整定

```text
u(t) = K_p (e(t) + 1/T_i ∫ e dτ + T_d de/dt)
SIMC 整定（一阶惯性加纯滞后模型 K / (τ s + 1) e^{-θ s}）:
K_c = τ / (K * (τ_c + θ)),   T_i = min(τ, 4 * (τ_c + θ)),   τ_c = θ（推荐）
```

[Åström 1984](#/papers?kind=paper&target=pub-astrom-pid-autotuning-1984) 提出了基于继电反馈的自整定方法，让回路在闭环中自行获得临界增益；[Skogestad 2003](#/papers?kind=paper&target=pub-skogestad-simc-2003) 给出了可直接计算的 SIMC 整定规则。

## 上层：贝叶斯优化

当目标函数昂贵（一次试验代表一次生产）时，贝叶斯优化用高斯过程代理模型选择下一个试验点：

```text
代理模型:  f(x) ~ GP(m(x), k(x, x'))
采集函数:  EI(x) = E[max(f(x) - f_best, 0)]
         = (mu - f_best) Φ(z) + sigma φ(z),  z = (mu - f_best) / sigma
```

[Shahriari 2016](#/papers?kind=paper&target=pub-shahriari-bayesopt-2016) 系统综述了贝叶斯优化的模型与采集函数。

## 上层：强化学习

强化学习把过程当作马尔可夫决策过程，通过与环境交互学习策略。它适合高维状态与长期目标，但需要安全探索与约束处理。[Spielberg 2019](#/papers?kind=paper&target=pub-spielberg-selfdriving-drl-2019) 展示了深度强化学习在过程控制中的应用与挑战；[Nian 2020](#/papers?kind=paper&target=pub-nian-rl-process-control-review-2020) 综述了强化学习在工业过程控制中的应用。

## 用 Python 实现 SIMC 整定与期望改进量

```python
import math

def simc(K, tau, theta, tau_c=None):
    tau_c = theta if tau_c is None else tau_c
    kc = tau / (K * (tau_c + theta))
    ti = min(tau, 4 * (tau_c + theta))
    return kc, ti

def expected_improvement(mu, sigma, f_best):
    if sigma <= 0:
        return 0.0
    z = (mu - f_best) / sigma
    return (mu - f_best) * 0.5 * (1 + math.erf(z / math.sqrt(2))) + sigma * math.exp(-z * z / 2) / math.sqrt(2 * math.pi)

print('SIMC', simc(K=2.0, tau=10.0, theta=1.0))              # (0.4545, 4.0)
print('EI', expected_improvement(mu=1.2, sigma=0.5, f_best=1.0))   # 约 0.39
```

这些公式只覆盖一阶惯性对象；实际对象有积分、非最小相位或高阶特性时，必须用更完整的模型与现场试验验证。

## 工程限制与故障模式

- **约束违反**：无约束的优化器会把设定值推到设备极限，必须有硬约束与安全包络。
- **模型失配**：过程漂移让代理模型失效，需要在线更新与不确定性估计。
- **探索代价**：一次失败的试验可能意味着报废或停线，探索预算必须由生产部门决定。
- **职责边界**：优化器给出的设定值仍需经过操作员确认，自动闭环需经过风险评估。

## 方法对比

| 方法 | 需要模型 | 试验成本 | 适用 |
| --- | --- | --- | --- |
| PID 与前馈 | 低阶模型 | 低 | 回路稳定 |
| 实时优化（RTO） | 机理模型 | 中 | 已知稳态模型 |
| 贝叶斯优化 | 代理模型 | 每次试验昂贵 | 参数调优、配方优化 |
| 强化学习 | 无（需仿真或现场数据） | 高 | 高维动态决策 |

站内 [PID 控制实验室](#/lab/pid-control)可以交互验证本篇的整定结果。

## 与 R1–R5 的关联

- [[post:rl-from-mdp-to-ppo|强化学习从 MDP 到 PPO]]是本篇强化学习部分的基础。
- [[post:robot-lqr-ilqr-ddp-mpc|LQR、iLQR、DDP 与 MPC]]给出了基于模型的最优控制对照。
- [[post:robot-joint-servo-disturbance-compensation|关节伺服与扰动补偿]]是底层回路在机器人上的实现。

## 小结

工业 AI 的闭环控制必须分两层看：底层回路保证稳定与可预测，上层优化在安全包络内选择设定值。两层之间的时间尺度与约束是任何"自学习工厂"方案的前提。

## R7 延伸：过程闭环控制

- [[post:industrial-closed-loop-control-architecture-engineering|工业闭环控制系统工程架构]]：把测量链、执行器约束、模式状态机与质量确认放在同一个闭环架构下。
- [[post:industrial-mpc-multi-constraint-optimization|工业模型预测控制：多约束优化与可行性恢复]]：从过程模型到输入/输出约束和无静差扰动模型。
- [[post:data-driven-control-local-gain-estimation|数据驱动控制与局部过程增益估计]]：当模型不完整时如何用数据设计并验证控制器。
- [[post:long-term-autonomous-industrial-control-architecture|长期自主工业控制系统架构]]：把辨识、监督、逐件质量与恢复流程接入可审计的长期运行架构。
