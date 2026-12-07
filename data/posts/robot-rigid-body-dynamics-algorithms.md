控制器要算出"给定关节加速度需要多大电机力矩"，或者反过来"给定力矩关节会怎么加速"。前者是逆动力学，后者是正动力学。同一套动力学方程，三种算法分别针对不同的计算目标做了优化，选错算法会让实时控制超时。

## 动力学方程的标准形式

开链机械臂的动力学方程：

```text
M(q) q̈ + C(q, q̇) q̇ + G(q) + F(q̇) = τ
```

| 项 | 含义 | 维度 |
| --- | --- | --- |
| M(q) | 惯量矩阵，对称正定 | n × n |
| C(q, q̇) q̇ | 科氏力与离心力 | n |
| G(q) | 重力项 | n |
| F(q̇) | 摩擦（粘性、库仑、Stribeck） | n |
| τ | 关节力矩 | n |

M 对称正定意味着它总是可逆的，这是正动力学有唯一解的前提。科氏项 C(q,q̇) 本身不唯一（可以加上满足 Ṁ = C + Cᵀ 的任意项），但 C q̇ 是唯一的。

## 拉格朗日法：推导的通用路径

拉格朗日法从能量出发，不直接分析约束力。动能 T 与势能 V 给出：

```text
d/dt (∂L/∂q̇) − ∂L/∂q = τ ，L = T − V
```

动能是二次型：T = ½ q̇ᵀ M(q) q̇。把它代入并整理，就得到标准形式，且自动给出 M、C、G 的表达式。

拉格朗日法的价值在于通用性：任何构型（含闭链、含柔性关节）都能按同一套流程推导。代价是符号表达式随关节数迅速膨胀，且没有给出高效计算结构。对 n 个关节，拉格朗日法直接展开后的运算量是 O(n⁴) 量级。六轴机械臂尚可，十几轴的人形机器人就无法实时使用。

## RNEA：逆动力学的线性复杂度

[递推牛顿-欧拉算法](#/papers?kind=paper&target=pub-luh-rnea-1980)（RNEA）把牛顿-欧拉方程沿运动链递推，复杂度降到 O(n)。前向递推从基座到末端，由 q、q̇、q̈ 求各连杆的角速度、角加速度与质心加速度；后向递推从末端回到基座，由外力求各关节所需力矩。

```python
import math

def rnea_planar(q, qd, qdd, L, LC, M, I, g, viscous):
    """平面开链 RNEA：返回关节力矩 tau = M(q)qdd + C(q,qd)qd + G(q) + F。

    重力通过把基座线加速度设为 (0, +g) 引入。
    """
    n = len(L)

    def add(a, b): return (a[0] + b[0], a[1] + b[1])
    def sub(a, b): return (a[0] - b[0], a[1] - b[1])
    def scale(a, s): return (a[0] * s, a[1] * s)
    def cross2(a, b): return a[0] * b[1] - a[1] * b[0]
    def rot(ang, r): return (-ang * r[1], ang * r[0])

    ang = [sum(q[:i + 1]) for i in range(n)]
    pts = [(0.0, 0.0)]
    for i in range(n):
        prev = pts[-1]
        pts.append((prev[0] + L[i] * math.cos(ang[i]),
                    prev[1] + L[i] * math.sin(ang[i])))
    link = [sub(pts[i + 1], pts[i]) for i in range(n)]
    com = [(LC[i] * math.cos(ang[i]), LC[i] * math.sin(ang[i])) for i in range(n)]

    omega, alpha, acc_com = [], [], []
    a_prev, w_prev, al_prev = (0.0, g), 0.0, 0.0
    for i in range(n):
        w = w_prev + qd[i]
        al = al_prev + qdd[i]
        if i == 0:
            a_i = a_prev
        else:
            r_prev = link[i - 1]
            a_i = add(a_prev, rot(al_prev, r_prev))
            a_i = add(a_i, scale(r_prev, -(w_prev * w_prev)))
        a_c = add(a_i, rot(al, com[i]))
        a_c = add(a_c, scale(com[i], -(w * w)))
        omega.append(w); alpha.append(al); acc_com.append(a_c)
        a_prev, w_prev, al_prev = a_i, w, al

    tau = [0.0] * n
    f_next, n_next = (0.0, 0.0), 0.0
    for i in range(n - 1, -1, -1):
        force = scale(acc_com[i], M[i])
        moment = I[i] * alpha[i]
        f_i = add(force, f_next)
        n_i = moment + n_next + cross2(com[i], force)
        if i < n - 1:
            n_i += cross2(link[i], f_next)
        tau[i] = n_i + viscous[i] * qd[i]
        f_next, n_next = f_i, n_i
    return tuple(tau)
```

后向递推里最容易错的是力矩项：本连杆质心惯性力对近端关节的力矩是 `r_ci × F_i`（用**本连杆**的惯性力），远端连杆合力的力矩是 `r_link × f_next`。把两者混用会得到不对称的质量矩阵。

三条验证都值得做成单元测试：

```text
1. 质量矩阵对称性        max |M − Mᵀ| ≈ 1e-15
2. 重力项与势能梯度一致    G 与 dU/dq 数值差 ≈ 1e-9
3. 能量守恒              无重力无摩擦下相对漂移 ≈ 1e-14
```

第 3 条最严格：任何符号或力臂错误都会让能量迅速漂移。

## CRBA：质量矩阵的高效计算

复合刚体算法（CRBA）专门计算 M(q)。核心观察是：子树 i 的所有连杆在关节 i 之后运动，可以先把这棵子树聚合成一个"复合刚体"，算出它的惯量，再沿链向基座递推。复杂度 O(n²)，而直接由 RNEA 逐列求 M 需要 O(n³)。[Encyclopedia of Robotics 的 CRBA 条目](#/papers?kind=paper&target=pub-featherstone-crba-2021)给出了递推结构与复杂度分析。

## ABA：正动力学的线性复杂度

[铰接体算法](#/papers?kind=paper&target=pub-featherstone-aba-1983)（ABA）直接算 q̈ = M⁻¹(τ − C q̇ − G)，不需要显式构造 M，复杂度 O(n)。关键概念是"铰接体惯量"：把子树 i 在关节 i 处看作一个整体刚体，它对关节 i 的等效惯量只取决于子树结构，与基座一侧无关。这个分解让三次递推成为可能。

## 三种算法怎么选

| 需求 | 算法 | 复杂度 | 典型用途 |
| --- | --- | --- | --- |
| 逆动力学（已知 q̈ 求 τ） | RNEA | O(n) | 前馈控制、仿真校验 |
| 质量矩阵 M(q) | CRBA | O(n²) | 碰撞检测的逆惯量、操作空间惯量 |
| 正动力学（已知 τ 求 q̈） | ABA | O(n) | 仿真器、基于模型的规划 |
| 符号推导与教学 | 拉格朗日 | O(n⁴) | 验证实现、离线生成代码 |

选择原则：

- 只做前馈补偿 → RNEA，不必构造 M。
- 需要操作空间惯量 Λ = (J M⁻¹ Jᵀ)⁻¹ → 先 CRBA 求 M，再分解。
- 仿真循环里同时需要 τ 与 q̈ → RNEA 与 ABA 都要。
- 需要梯度（模型预测控制、轨迹优化）→ 用可微分的自动生成代码，而不是手写解析导数。

## 计算量与实时性

以 n = 6、1 kHz 控制周期为例：

```text
RNEA  O(n)      约数百次浮点运算，耗时远小于 1 ms
CRBA  O(n²)     约数千次，仍在预算内
拉格朗日展开 O(n⁴)  数万次以上，且含大量三角函数
```

对人形机器人（n ≈ 30）差距更明显。工程实现上还要注意：

- 三角函数用查表或 SIMD 近似可显著提速，但会引入可预测的精度损失。
- 参数（质量、惯量、摩擦）必须与真实机器人一致，否则前馈补偿失效。参数辨识本身是一个独立问题。
- 柔性关节与谐波减速器会引入额外自由度与摩擦，理想刚体模型在高速时会失配。

## 摩擦模型

粘性摩擦 F_v q̇ 只是最简单的一阶近似。更完整的模型包含库仑项与 Stribeck 效应：

```text
F(q̇) = F_c · sign(q̇) + F_v · q̇ + (F_s − F_c) · exp(−|q̇|/v_s) · sign(q̇)
```

库仑项在零速附近不连续，会引起极限环与抖振。工程上常用平滑近似（tanh(q̇/ε)）替代 sign，并把补偿误差留给反馈控制器。谐波减速器的摩擦通常占关节力矩的相当比例，不能忽略。

## 适用条件与限制

- RNEA/CRBA/ABA 假设刚体连杆、理想旋转关节。开链是前提；闭链需要额外约束处理。
- 动力学参数存在可辨识性问题：并非所有参数都能从测量中唯一确定，需要重组为基本参数集。
- 模型误差在高速、大负载时放大。计算力矩控制对模型精度的依赖见[[post:robot-joint-servo-disturbance-compensation|关节伺服与扰动补偿]]。
- 数值积分的步长与阶数影响仿真可信度：显式方法在刚度大时不稳定。

## 与站内内容的关联

本文是[[post:robot-motion-planning-control-panorama|机器人运动规划与控制技术全景]]的第四篇。雅可比与奇异性的前置见[[post:robot-inverse-kinematics-jacobian-singularity|逆运动学、雅可比与奇异性]]，动力学在控制律中的使用见[[post:robot-joint-servo-disturbance-compensation|关节伺服与扰动补偿]]与[[post:robot-lqr-ilqr-ddp-mpc|LQR、iLQR、DDP 与 MPC]]，在操作空间的投影见[[post:robot-operational-space-impedance-control|操作空间与阻抗控制]]。本系列的[[post:robot-motion-planning-control-case|端到端规划控制案例]]给出平面三连杆 RNEA 的完整实现与验证。课程侧配合[机器人与自动化 (CS422)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%9C%BA%E5%99%A8%E4%BA%BA%E4%B8%8E%E8%87%AA%E5%8A%A8%E5%8C%96-(CS422))与[机器运动与传感 (EE413)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%9C%BA%E5%99%A8%E8%BF%90%E5%8A%A8%E4%B8%8E%E4%BC%A0%E6%84%9F-(EE413))。
