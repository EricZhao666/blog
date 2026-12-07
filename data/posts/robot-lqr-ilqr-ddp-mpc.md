反馈控制只对当前误差做出反应。如果能在每一步都向前看一段、考虑未来的约束与代价，控制决策会更合理。这正是最优控制与模型预测控制的核心想法：把控制问题写成优化问题，在每个周期求解一次。

## 问题的统一表述

离散时间最优控制：

```text
min  Σ_{k=0}^{N-1}  l(x_k, u_k)  +  l_N(x_N)
s.t. x_{k+1} = f(x_k, u_k)
     x_k 属于 X,  u_k 属于 U
```

四类方法的差别在于：动力学是否线性、代价是否二次、约束是否显式处理。

| 方法 | 动力学 | 代价 | 约束 | 求解方式 |
| --- | --- | --- | --- | --- |
| LQR | 线性 | 二次 | 无 | 一次 Riccati 递推 |
| iLQR | 非线性 | 二次近似 | 无 | 迭代线性化 |
| DDP | 非线性 | 二次近似 | 可加控制盒约束 | 二阶动力学近似 |
| MPC | 任意 | 任意 | 显式 | 每周期求解优化 |

## LQR：线性二次调节器

线性系统 x_{k+1} = A x_k + B u_k，二次代价：

```text
J = Σ  (x_k^T Q x_k + u_k^T R u_k)  +  x_N^T Q_N x_N
```

最优控制是状态反馈 u_k = -K_k x_k，其中 K_k 由 Riccati 递推给出：

```text
P_N = Q_N
P_k = Q + A^T P_{k+1} A - A^T P_{k+1} B (R + B^T P_{k+1} B)^{-1} B^T P_{k+1} A
K_k = (R + B^T P_{k+1} B)^{-1} B^T P_{k+1} A
```

无限时域下 P 收敛到常值，K 成为常增益，可以离线计算。LQR 的价值在于：它是 iLQR 与 DDP 的子问题，也是 MPC 终端代价的常见选择。

Q 与 R 的权衡：

```text
Q 大  状态误差惩罚重，收敛快，控制量变化剧烈
R 大  控制量惩罚重，动作平滑，收敛慢
```

实用做法是按状态与控制的量纲归一化后调比值，而不是直接比较原始数值。

## iLQR：非线性系统的迭代线性化

[iLQG 方法](#/papers?kind=paper&target=pub-todorov-ilqg-2005)把 LQR 扩展到非线性系统。每一轮在当前轨迹处线性化动力学与代价，求一个 LQR 子问题，执行后重新线性化。

```text
初始化名义轨迹 (x_bar, u_bar)
重复：
  1. 前向 rollout：按当前 u_bar 积分动力学，记录 x_bar
  2. 线性化：    A_k = df/dx,  B_k = df/du
  3. 二次近似：  代价的梯度与 Hessian
  4. 后向递推：  求反馈增益 K_k 与前馈 k_k
  5. 前向更新：  u_new = u_bar + alpha*k + K*(x - x_bar)，带线搜索
直到代价不再下降
```

第 5 步的线搜索是必需的：线性化只在名义轨迹附近有效，整步更新可能让代价上升。iLQR 只用一阶动力学导数，收敛是线性速率。

## DDP：二阶动力学近似

微分动态规划（DDP）在 iLQR 基础上加入动力学的二阶导数项，收敛达到牛顿速率。代价是每步需要计算二阶张量，实现与计算都更重。

[带控制约束的 DDP](#/papers?kind=paper&target=pub-tassa-cl-ddp-2014)处理了控制上限这一实际需求：

```text
盒约束处理：
  后向递推时，对超出边界的控制分量做投影
  用投影后的控制重新计算价值函数的梯度与 Hessian
  保证前向更新不会违反约束
```

控制限幅是机械臂控制里必须处理的，因为力矩上限是硬约束。带约束的 DDP 在此基础上保持收敛性，是腿足与机械臂运动规划里的常用工具。

## MPC：显式处理约束

模型预测控制在每个周期求解一个有限时域优化问题，只执行第一步，下一周期重新求解。

```text
每周期：
  读取当前状态 x_0
  求解：min Σ l(x_k, u_k) + l_N(x_N)
        s.t. x_{k+1} = f(x_k, u_k),  x 属于 X,  u 属于 U
  执行 u_0
  下一周期重复（滚动时域）
```

核心优势是约束显式进入优化：关节限位、速度上限、力矩上限、避障距离都可以写成不等式。

### 稳定性保证

[约束 MPC 的稳定性与最优性](#/papers?kind=paper&target=pub-mayne-constrained-mpc-2000)系统整理了保证条件：

```text
终端代价   l_N 取无穷时域 LQR 的价值函数（保证终端后仍稳定）
终端约束   x_N 属于一个控制不变集
终端区域   状态进入该区域后改用局部反馈律
```

缺少终端项时，MPC 可能为了短期代价把状态带到不可恢复的区域。工程实现里常用 LQR 的 Riccati 解作为终端代价。

[Mayne 的综述](https://doi.org/10.1016/j.automatica.2014.10.128)讨论了稳定性、鲁棒性与计算效率的进展，[工业 MPC 技术调研](https://doi.org/10.1016/S0967-0661(02)00186-7)给出了实际产品的算法结构与实施现状。

### 全身 MPC 的实时性

[高冗余腿足机械臂的全身 MPC](https://doi.org/10.1109/Humanoids57100.2023.10375215)在 37 自由度双机械臂四足平台上做了实验评估，讨论了实时性与跟踪性能的折中。

实时性的三个手段：

1. 缩短预测时域，降低变量数。
2. 用简化动力学模型（如单刚体模型）。
3. 热启动：以上一周期的解作为初值。

## 对照与选择

```text
线性系统、无约束、需要常增益        -> LQR
非线性、无约束、追求收敛速度        -> iLQR / DDP
非线性、有控制约束                  -> 带约束的 DDP
有状态约束、约束复杂、需要显式保证  -> MPC
```

| 维度 | LQR | iLQR/DDP | MPC |
| --- | --- | --- | --- |
| 约束处理 | 无 | 控制盒约束 | 任意不等式 |
| 求解频率 | 离线一次 | 每轮规划 | 每控制周期 |
| 计算量 | 小 | 中 | 大 |
| 实时性 | 极高 | 中 | 受限时域与模型 |
| 模型依赖 | 线性模型 | 可微模型 | 任意可预测模型 |

## 伪代码：iLQR 骨架

```python
def ilqr(f, cost, x0, u_init, iters=50, alphas=(1.0, 0.5, 0.25, 0.1)):
    """iLQR 骨架：前向 rollout + 后向递推 + 线搜索。"""
    u = list(u_init)
    x, J = rollout(f, cost, x0, u)
    for _ in range(iters):
        As, Bs = linearize(f, x, u)
        Ks, ks = backward(As, Bs, cost, x, u)
        improved = False
        for a in alphas:
            u_new = forward_update(f, x0, u, Ks, ks, a)
            x_new, J_new = rollout(f, cost, x0, u_new)
            if J_new < J:
                x, u, J = x_new, u_new, J_new
                improved = True
                break
        if not improved:
            break
    return x, u, J
```

线搜索失败即终止是标准做法：说明线性化已经无法带来改善，继续迭代没有意义。

## 适用条件与工程限制

- LQR 需要线性模型；机械臂在工作点附近线性化后可用，但大范围运动失效。
- iLQR/DDP 需要动力学可微且二阶导可算（对 DDP）。不可微的接触与碰撞需要特殊处理。
- MPC 的计算量随时域与变量数增长，实时性是最主要的限制。
- 终端项缺失时 MPC 可能不稳定，这是最常见的实现错误。
- 全部方法都依赖模型。模型失配时的表现需要仿真验证，不能只看名义结果。
- 优化求解器可能失败。工程实现必须有兜底策略（保持上一周期指令、切回反馈控制）。

## 经典方法与现代方法的对比

| 维度 | 经典最优控制 | 现代做法 |
| --- | --- | --- |
| 求解 | 离线 Riccati | 在线滚动优化 |
| 约束 | 事后限幅 | 显式进入优化 |
| 模型 | 线性 | 非线性、学习得到的模型 |
| 鲁棒性 | 增益裕度 | 鲁棒 MPC、随机 MPC |

## 与站内内容的关联

本文是[[post:robot-motion-planning-control-panorama|机器人运动规划与控制技术全景]]的第十篇。动力学模型见[[post:robot-rigid-body-dynamics-algorithms|刚体动力学与 RNEA、CRBA、ABA]]，底层伺服见[[post:robot-joint-servo-disturbance-compensation|关节伺服与扰动补偿]]，带代价与约束的轨迹优化见[[post:robot-optimization-based-motion-planning|优化式运动规划]]。已有的[[post:rl-from-mdp-to-ppo|强化学习入门：从 MDP 到 PPO]]给出 MDP 视角下的策略优化，可与最优控制对照。课程侧配合[控制系统设计 (EE311)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%8E%A7%E5%88%B6%E7%B3%BB%E7%BB%9F%E8%AE%BE%E8%AE%A1-(EE311))与[微分方程及其变换 (EE206)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E5%BE%AE%E5%88%86%E6%96%B9%E7%A8%8B%E5%8F%8A%E5%85%B6%E5%8F%98%E6%8D%A2-(EE206))。
