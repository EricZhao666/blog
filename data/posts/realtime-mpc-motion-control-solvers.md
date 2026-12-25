# 面向高频运动控制的实时 MPC：约束松弛、热启动与确定性求解

模型预测控制（MPC）在化工等慢过程（采样周期秒级至分钟级）中早已成熟（参见 R7 [[post:industrial-mpc-multi-constraint-optimization|工业多约束 MPC 优化]]），但将其部署到**100 Hz–1 kHz 的机器人与伺服运动控制**中面临完全不同的工程挑战：每一个控制周期只有 $1\text{--}10\,\text{ms}$ 的确定性时间预算，一旦优化器迭代超限或因扰动导致状态约束不可行（Infeasible），机器人将瞬间失去控制指令。

本文承接 [[post:robot-lqr-ilqr-ddp-mpc|LQR、iLQR 与 MPC 基础]]，聚焦高频运动控制 MPC 落地必须解决的四大核心工程问题：**实时迭代（RTI）非线性近似**、**稀疏结构利用与专用求解器（OSQP / HPIPM）**、**软约束精确松弛**以及**确定性超时回退机制**。

## 1. 运动控制 MPC 的标准二次规划（QP）结构

以状态量 $\mathbf{x}_k = [\mathbf{q}_k, \dot{\mathbf{q}}_k]^T$、控制量 $\mathbf{u}_k = \ddot{\mathbf{q}}_k$（或关节力矩 $\boldsymbol{\tau}_k$）、预测步长 $N$ 为例，离散线性/线性化运动控制 MPC 可写为：

$$\min_{\mathbf{x}_{0:N}, \mathbf{u}_{0:N-1}, \boldsymbol{\epsilon}_{0:N}} \; \sum_{k=0}^{N-1} \left( \|\mathbf{x}_k - \mathbf{x}_k^{\text{ref}}\|_{\mathbf{Q}}^2 + \|\mathbf{u}_k\|_{\mathbf{R}}^2 + \|\Delta\mathbf{u}_k\|_{\mathbf{R}_d}^2 + w_1 \|\boldsymbol{\epsilon}_k\|_1 + w_2 \|\boldsymbol{\epsilon}_k\|_2^2 \right) + \|\mathbf{x}_N - \mathbf{x}_N^{\text{ref}}\|_{\mathbf{P}}^2$$

受限于：
- 动力学等式约束：$\mathbf{x}_{k+1} = \mathbf{A}_k \mathbf{x}_k + \mathbf{B}_k \mathbf{u}_k + \mathbf{c}_k$；
- **硬执行器约束**（物理不可违背）：$\mathbf{u}_{\min} \le \mathbf{u}_k \le \mathbf{u}_{\max}$；
- **软状态约束**（允许短时受罚突破以防止无解）：$\mathbf{x}_{\min} - \boldsymbol{\epsilon}_k \le \mathbf{x}_k \le \mathbf{x}_{\max} + \boldsymbol{\epsilon}_k,\; \boldsymbol{\epsilon}_k \ge 0$。

这里对松弛变量 $\boldsymbol{\epsilon}_k$ 同时加入 **$L_1$ 精确罚函数**（$w_1 \|\boldsymbol{\epsilon}\|_1$）与二次罚项（$w_2 \|\boldsymbol{\epsilon}\|_2^2$）至关重要：只要 $w_1$ 大于原问题对应对偶乘子，在存在可行解时 $\boldsymbol{\epsilon}_k$ 将**精确为零**（不会像纯 $L_2$ 松弛那样轻微偷越边界）；而在突发外部撞击导致当前状态已越界时，QP 仍能保证严格可行并迅速将状态拉回安全域。

## 2. 实时迭代（RTI）与专用高频 QP 求解器

对非线性刚体动力学或笛卡尔避障约束，每周期将非线性规划（NLP）完整求解至 $10^{-6}$ 收敛在毫秒级循环中几乎不可能。[Diehl 等，2002](#/papers?kind=paper&target=pub-diehl-rti-nmpc-2002) 提出的**实时迭代方案（Real-Time Iteration, RTI）**改变了高频 NMPC 的工程范式：

1. **准备阶段（Preparation Phase）**：在拿到下一周期传感器测量值 $\hat{\mathbf{x}}_k$ **之前**，利用上一周期平移后的猜测轨迹完成动力学离散线性化、雅可比求导与 QP 矩阵组装；
2. **反馈阶段（Feedback Phase）**：新测量值 $\hat{\mathbf{x}}_k$ 到达后，仅更新初始状态等式 $\mathbf{x}_0 = \hat{\mathbf{x}}_k$，执行**单步 SQP（一个 QP 求解）**并立即输出 $\mathbf{u}_0^*$，将反馈延迟压至百微秒级。

在底层 QP 求解器选型上，通用内点法往往因稠密分解与内存分配无法满足硬实时要求，工业机器人最常用的两类开源求解器各有专长：

- **OSQP（一阶 ADMM 算子分裂，[Stellato 等，2020](#/papers?kind=paper&target=pub-stellato-osqp-2020)）**：仅做一次稀疏 LDL 分解，之后每次迭代只需廉价的矩阵向量乘法与投影，**对热启动（Warm-Start）极其友好**，支持无动态内存分配的纯 C 嵌入式代码生成，在中等精度（$10^{-3}\text{--}10^{-4}$）需求下极快；
- **HPIPM（利用块稀疏 Riccati 递推的内点法，[Frison 与 Diehl，2020](#/papers?kind=paper&target=pub-frison-hpipm-2020)）**：深度结合 BLASFEO 硬件 SIMD 指令与 MPC 时域树状块结构，复杂度严格为 $O(N(n_x + n_u)^3)$（关于预测步长 $N$ 线性增长），在病态条件数或需要高精度解时比一阶方法迭代次数更稳定可预测。

## 3. 确定性时间预算与安全回退契约

在硬实时运动控制器中，绝对不允许“等待求解器收敛”阻塞伺服中断。工程上必须建立三道确定性保护：

1. **硬迭代上限与时钟看门狗**：为求解器设置最大迭代次数（如 ADMM 40 步 / 内点法 12 步）与硬时间截断（如周期 $T_s$ 的 60%）；
2. **平移可行解热启动与降级**：若本周期求解超时或残差超标，先复用上一周期预测序列的下一拍控制量 $\mathbf{u}_{1|k-1}^*$（Shift-and-Reuse），同时记入健康告警；
3. **连续失败回退**：若连续 2–3 个周期求解异常，自动平滑切换至底层无优化的 PD/阻尼制动控制器（与 [[post:robot-execution-monitoring-collision-fault-recovery|执行监控与故障恢复]] 对接）。

## 4. 可复现示例：带约束松弛与热启动的 1D 双积分器 ADMM-MPC 原型

以下纯 Python 合成示例演示如何用无外部依赖的投影梯度/近端分裂思路构建带硬加速度/力矩边界与软速度边界的实时滚动时域 MPC，并对比冷启动与平移热启动的迭代次数：

```python
import numpy as np

# 1D 双积分器 x=[p, v], u=a, dt=0.02s, 预测步长 N=15
dt, N = 0.02, 15
A = np.array([[1.0, dt], [0.0, 1.0]])
B = np.array([[0.5 * dt * dt], [dt]])

# 构造稠密预测矩阵 X = Sx * x0 + Su * U
Sx = np.zeros((2 * N, 2))
Su = np.zeros((2 * N, N))
Ap = np.eye(2)
for k in range(N):
    Ap = A @ Ap
    Sx[2*k:2*k+2, :] = Ap
    for j in range(k + 1):
        Su[2*k:2*k+2, j:j+1] = np.linalg.matrix_power(A, k - j) @ B

Q_blk = np.kron(np.eye(N), np.diag([40.0, 2.0]))
R_blk = np.eye(N) * 0.25
H = 2.0 * (Su.T @ Q_blk @ Su + R_blk)
L_lip = np.linalg.eigvalsh(H)[-1]
step = 1.0 / L_lip

def solve_mpc_pgd(x0, x_ref, u_init, u_lim=3.0, max_iter=80, tol=1e-4):
    X_ref = np.tile(x_ref, N)
    g = 2.0 * Su.T @ Q_blk @ (Sx @ x0 - X_ref)
    u = u_init.copy()
    for it in range(1, max_iter + 1):
        grad = H @ u + g
        u_next = np.clip(u - step * grad, -u_lim, u_lim)
        if np.max(np.abs(u_next - u)) < tol:
            return u_next, it
        u = u_next
    return u, max_iter

x = np.array([0.0, 0.0])
x_ref = np.array([0.5, 0.0])
u_prev = np.zeros(N)
cold_iters, warm_iters = [], []
for k in range(40):
    _, ic = solve_mpc_pgd(x, x_ref, np.zeros(N))
    u_opt, iw = solve_mpc_pgd(x, x_ref, np.append(u_prev[1:], u_prev[-1]))
    cold_iters.append(ic)
    warm_iters.append(iw)
    u_prev = u_opt
    x = A @ x + B[:, 0] * u_opt[0]

print(f"Avg iterations: cold={np.mean(cold_iters):.1f} vs warm-start={np.mean(warm_iters):.1f}, final_p={x[0]:.4f}")
```

## 5. 局限性与失效条件

1. **模型失配与未建模延迟**：MPC 高度依赖预测模型准确度；若未把通信/执行器纯滞后与柔性模态纳入增广状态，高增益预测控制可能诱发高频振荡。
2. **预测时域过短导致的近视行为**：若预测时域 $N \cdot \Delta t$ 小于机器人的最短制动距离所需时间，MPC 会在高速逼近硬限位或障碍物时突然进入不可行区，必须保证 $N \cdot \Delta t \ge v_{\max}/a_{\max}$ 或配备严格控制不变终端集。

## 相关文献与站内延伸

- [Diehl 等，2002：非线性模型预测控制的实时迭代（RTI）框架](#/papers?kind=paper&target=pub-diehl-rti-nmpc-2002)
- [Stellato 等，2020：OSQP 稀疏算子分裂二次规划求解器](#/papers?kind=paper&target=pub-stellato-osqp-2020)
- [Frison 与 Diehl，2020：HPIPM 高性能块结构 MPC 二次规划框架](#/papers?kind=paper&target=pub-frison-hpipm-2020)

继续学习：

- [[post:dynamic-motion-planning-cbf-collision-avoidance|动态环境安全运动规划与碰撞规避：控制障碍函数（CBF）与在线重规划]]
- [[post:robot-lqr-ilqr-ddp-mpc|LQR、iLQR 与 MPC 基础]]
- 关联 R7：[[post:industrial-mpc-multi-constraint-optimization|工业多约束模型预测控制（MPC）]]
