# 动态环境安全运动规划与碰撞规避：控制障碍函数（CBF）与在线重规划

在人机协作装配、移动操作臂（Mobile Manipulator）与动态多机共享工作空间中，障碍物位置不再静止，而是随人员移动、传送带工件或相邻机械臂实时变化。依赖离线一次性全局路径规划（RRT* / CHOMP）已经无法应对百毫秒级突发入侵；而单纯依赖急停（E-Stop）又会造成产线频繁中断。

工业与机器人前沿的主流工程架构采用**分层在线重规划 + 底层实时安全滤波器（Safety Filter）**：上层以 5–20 Hz 局部重规划躲避动态障碍，底层以 500–1000 Hz 通过人工势场或**控制障碍函数二次规划（CBF-QP）**为任何上层名义控制指令提供可证明的前向不变性安全兜底。

## 1. 从人工势场（APF）到控制障碍函数（CBF）的演进

[Khatib，1986](#/papers?kind=paper&target=pub-khatib-potential-field-1986) 提出的操作空间**人工势场法（Artificial Potential Field, APF）**奠定了实时反应式避障的基础：目标产生引力，障碍物在影响半径 $\rho_0$ 内产生排斥力：

$$\mathbf{F}_{\text{rep}}(\mathbf{x}) = \eta \left(\frac{1}{\rho(\mathbf{x})} - \frac{1}{\rho_0}\right)\frac{1}{\rho^2(\mathbf{x})}\nabla \rho(\mathbf{x}), \qquad \rho(\mathbf{x}) \le \rho_0$$

APF 计算极快、可无缝融入操作空间控制，但在工程中存在两个经典痛点：
1. 引力与斥力抵消时容易陷入**局部极小点**（如窄通道或对称障碍物前方）；
2. 排斥力在障碍边界发散且缺乏与执行器限幅耦合的严格安全边界证明。

为弥补反应式势场缺乏严格安全集保证的短板，[Ames 等，2019](#/papers?kind=paper&target=pub-ames-cbf-ecc-2019) 系统建立了**控制障碍函数（Control Barrier Functions, CBF）**理论框架。

### 控制障碍函数（CBF）的前向不变性条件

定义安全集合 $\mathcal{C} = \{ \mathbf{x} \in \mathbb{R}^n : h(\mathbf{x}) \ge 0 \}$，其中 $h(\mathbf{x})$ 为连续可微的距离/安全裕度函数（例如末端或连杆胶囊体到障碍物的有符号距离减去安全半径）。对控制仿射系统 $\dot{\mathbf{x}} = f(\mathbf{x}) + g(\mathbf{x})\mathbf{u}$，若存在扩展 $\mathcal{K}_\infty$ 类函数 $\alpha(\cdot)$（工程中最常用线性衰减 $\alpha(h) = \gamma h, \gamma > 0$），使得每一步控制输入 $\mathbf{u}$ 满足线性不等式：

$$\dot{h}(\mathbf{x}, \mathbf{u}) = L_f h(\mathbf{x}) + L_g h(\mathbf{x})\mathbf{u} \ge -\gamma\,h(\mathbf{x})$$

则只要初始状态 $\mathbf{x}(0) \in \mathcal{C}$，系统状态在任意时刻都将**严格留在安全集 $\mathcal{C}$ 内**（不会发生碰撞），且越靠近障碍物边界（$h \to 0^+$），允许朝障碍物接近的速度越严格趋近于零！

### 最小侵入式 CBF-QP 安全滤波器

给定上层轨迹跟踪、MPC 或遥操作输出的名义控制指令 $\mathbf{u}_{\text{nom}}$，CBF-QP 在每个毫秒周期求解一个极小规模凸二次规划：

$$\mathbf{u}^* = \arg\min_{\mathbf{u}} \;\; \frac{1}{2}\|\mathbf{u} - \mathbf{u}_{\text{nom}}\|_2^2 \qquad \text{s.t.} \;\; \begin{cases} L_f h_j(\mathbf{x}) + L_g h_j(\mathbf{x})\mathbf{u} \ge -\gamma_j h_j(\mathbf{x}), \;\; \forall j=1,\dots,M \\ \mathbf{u}_{\min} \le \mathbf{u} \le \mathbf{u}_{\max} \end{cases}$$

当机器人远离障碍物时，CBF 约束不激活，$\mathbf{u}^* \equiv \mathbf{u}_{\text{nom}}$（**零侵入**）；当逼近障碍物时，CBF-QP 自动以最小改动幅度将指令投影到安全半空间内，实现丝滑绕障或提前减速。

## 2. 二阶系统的高阶 CBF（HOCBF）与动态障碍补偿

对于带加速度/力矩输入的真实机器人（相对阶 $r=2$，即位置距离函数 $h(\mathbf{p})$ 的一阶导数 $\dot{h}$ 中还不显含加速度 $\mathbf{u}$），直接用一阶 CBF 失效，必须采用**指数/高阶 CBF（HOCBF）**，同时考虑当前制动速度：

$$\ddot{h}(\mathbf{p}, \dot{\mathbf{p}}, \mathbf{u}) + (k_1 + k_2)\dot{h} + k_1 k_2 h \ge 0$$

对于运动速度为 $\mathbf{v}_{\text{obs}}$ 的动态障碍物（例如作业人员伸手进入工位），距离函数显式含时 $h(\mathbf{x}, t)$，只需在不等式左侧补上偏导项 $\frac{\partial h}{\partial t} = -\mathbf{n}^T \mathbf{v}_{\text{obs}}$（外加人员加速度保守裕度），即可在动态入侵时主动后撤避让。

## 3. 可复现示例：动态障碍物下的 2D 速度控制 CBF-QP 安全滤波器

以下纯合成 Python 仿真演示一个 2D 末端在执行直线点位跟踪时，遭遇横穿路径的动态圆盘障碍物：对比无保护名义控制与 CBF-QP 安全滤波器的最小净距与任务完成表现：

```python
import numpy as np

dt = 0.01
N = 450
p_goal = np.array([1.2, 0.0])
r_safe = 0.18  # 障碍物半径 + 机器人包络 + 安全裕度 (m)
v_max = 0.65

def obs_state(t):
    # 动态障碍物沿 Y 轴横穿 X=0.60 处
    p_o = np.array([0.60, -0.35 + 0.30 * t])
    v_o = np.array([0.0, 0.30])
    return p_o, v_o

def solve_cbf_single(u_nom, a_vec, b_rhs, v_lim):
    # 单约束闭式投影 + 速度幅值限幅：求 min 0.5||u - u_nom||^2 s.t. a^T u >= b
    if np.dot(a_vec, u_nom) >= b_rhs:
        u = u_nom
    else:
        denom = max(1e-9, np.dot(a_vec, a_vec))
        u = u_nom + ((b_rhs - np.dot(a_vec, u_nom)) / denom) * a_vec
    norm_u = np.linalg.norm(u)
    return u * (v_lim / norm_u) if norm_u > v_lim else u

def run_sim(use_cbf=True):
    p = np.array([0.0, 0.0])
    min_clearance = np.inf
    for k in range(N):
        t = k * dt
        p_o, v_o = obs_state(t)
        diff = p - p_o
        dist = np.linalg.norm(diff)
        min_clearance = min(min_clearance, dist - r_safe)

        # 名义比例趋近控制器
        err = p_goal - p
        u_nom = np.clip(1.6 * err, -v_max, v_max)
        if use_cbf:
            h = dist**2 - r_safe**2
            # dh/dt = 2*(p - p_o)^T (u - v_o) >= -gamma * h
            a_vec = 2.0 * diff
            b_rhs = 2.0 * np.dot(diff, v_o) - 3.5 * h
            u = solve_cbf_single(u_nom, a_vec, b_rhs, v_max)
        else:
            u = u_nom
        p = p + u * dt
    return min_clearance, np.linalg.norm(p_goal - p)

c0, e0 = run_sim(False)
c1, e1 = run_sim(True)
print(f"No CBF : min_clearance={c0*1000:+.1f} mm (collision={c0<0}), goal_err={e0*1000:.2f} mm")
print(f"WithCBF: min_clearance={c1*1000:+.1f} mm (collision={c1<0}), goal_err={e1*1000:.2f} mm")
```

## 4. 局限性与失效条件

1. **多障碍物与执行器饱和导致的不可行（Infeasibility）**：当机器人在狭窄通道中被多个障碍物夹击且电机加速度受限时，CBF 约束与 $\mathbf{u} \in [\mathbf{u}_{\min}, \mathbf{u}_{\max}]$ 的交集可能为空！工程上必须给 CBF 准备安全停机备份策略（Backup Controller）并在外层由局部重规划绕开死胡同。
2. **感知噪声与遮挡边界**：CBF 保证的是“关于估计障碍位置 $\hat{\mathbf{p}}_{\text{obs}}$ 的安全”。若深度相机/激光雷达存在测距延迟或遮挡盲区，必须按最大延迟 $\tau_{\text{sens}}$ 与最大相对速度膨胀安全半径 $r_{\text{safe}} \leftarrow r_{\text{geom}} + v_{\text{rel,max}}\tau_{\text{sens}}$。
3. **死锁（Deadlock）问题**：纯局部 CBF-QP 遇到对称迎面障碍物可能停在零速平衡点，需要叠加切向微偏置或交由上层局部重规划打破对称性。

## 相关文献与站内延伸

- [Khatib，1986：机械臂与移动机器人的实时人工势场避障](#/papers?kind=paper&target=pub-khatib-potential-field-1986)
- [Ames 等，2019：控制障碍函数（CBF）理论与工程应用综述](#/papers?kind=paper&target=pub-ames-cbf-ecc-2019)

继续学习：

- [[post:robot-execution-monitoring-collision-fault-recovery|机器人执行监控、碰撞检测与安全故障恢复：广义动量残差与受控停机]]
- [[post:robot-collision-detection-realtime-planning|碰撞检测与实时运动规划基础]]
- [[post:realtime-mpc-motion-control-solvers|面向高频运动控制的实时 MPC：约束松弛、热启动与确定性求解]]
