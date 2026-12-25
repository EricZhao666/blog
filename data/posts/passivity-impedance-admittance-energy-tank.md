# 无源性约束下的阻抗与导纳控制：接触稳定与能量罐方法

在轴孔装配、表面打磨、焊接跟踪与人机协作中，机器人不再是在自由空间里“孤立走轨迹”，而是与刚度未知且剧烈变化的外部环境发生物理接触。纯位置控制一旦遇到刚性工件，微小的定位偏差就会产生数百牛顿的冲击力导致报废或过载；而变刚度柔顺控制若缺乏能量边界约束，在接触/脱离切换瞬间或高刚度表面极易发生**接触弹跳与失稳振荡**。

本文在 [[post:robot-operational-space-impedance-control|操作空间与阻抗控制基础]] 之上，从 [Hogan，1985](#/papers?kind=paper&target=pub-hogan-impedance-control-1985)、[Colgate 与 Hogan，1988](#/papers?kind=paper&target=pub-colgate-hogan-passivity-1988) 的**交互无源性理论**出发，对比阻抗与导纳控制的对偶边界，并详解工业可落地的**变阻抗能量罐（Energy Tank）**稳定性保障机制。

## 1. 阻抗控制与导纳控制的物理对偶与选型

[Hogan，1985](#/papers?kind=paper&target=pub-hogan-impedance-control-1985) 指出：机械交互不是单向控制位置或力，而是调节端口处的动态关系（机械阻抗）：

$$\mathbf{M}_d \ddot{\tilde{\mathbf{x}}} + \mathbf{D}_d \dot{\tilde{\mathbf{x}}} + \mathbf{K}_d \tilde{\mathbf{x}} = \mathbf{F}_{\text{ext}}, \qquad \tilde{\mathbf{x}} = \mathbf{x}_d - \mathbf{x}$$

其中 $\mathbf{M}_d, \mathbf{D}_d, \mathbf{K}_d$ 分别为期望虚拟惯量、阻尼与刚度矩阵，$\mathbf{F}_{\text{ext}}$ 为末端外部接触力。工程实现存在两种截然不同的因果结构：

| 维度 | 阻抗控制（Impedance Control） | 导纳控制（Admittance Control） |
| --- | --- | --- |
| **因果输入/输出** | 测位置/速度 $\to$ 输出关节力矩 $\boldsymbol{\tau}$ | 测末端接触力 $\mathbf{F}_{\text{ext}}$ $\to$ 输出修正位置 $\mathbf{x}_c$ |
| **底层接口要求** | 需直接力矩控制接口（如协作臂 1 kHz 力矩环） | 仅需标准位置/速度接口（适配绝大多数工业 6R 机器人） |
| **接触高刚度环境** | **天然稳定**（柔顺性好，不易弹跳） | **易发散振荡**（力传感器噪声与位置环延迟引发极限环） |
| **自由空间精度** | 受未建模关节摩擦影响较大 | **极高**（保留内环高刚度位置伺服抗摩擦优势） |

简言之：**工业高减速比位置型机器人几乎必须用导纳控制（外加六维力传感器）**，但接触超硬金属表面时必须降低虚拟刚度/增大虚拟惯量与阻尼；而直驱或带关节力矩传感器的协作臂优先选用阻抗控制。

## 2. 接触稳定性与耦合无源性条件

为什么在自由空间绝对稳定的控制器，一碰到硬桌面就会剧烈抖动？[Colgate 与 Hogan，1988](#/papers?kind=paper&target=pub-colgate-hogan-passivity-1988) 给出了经典的**交互无源性定理（Coupled Stability）**：

> 一个线性或非线性机械臂控制器与**任意无源未知环境**耦合后保持稳定的充要（对 LTI）/充分条件，是控制器交互端口本身满足**无源性（Passivity）**——即对外输出的净机械功不超过系统初始存储能量：
> $$\int_0^t \mathbf{F}_{\text{ext}}^T(\sigma)\,\dot{\mathbf{x}}(\sigma)\,d\sigma \ge -E(0)$$

在离散采样控制中，零阶保持器（ZOH）与力传感器低通滤波会引入相位滞后，在高频段破坏无源性。对虚拟质量-阻尼-刚度导纳律，采样周期 $T_s$ 与环境刚度 $K_e$ 共同决定稳定上界：当 $K_e$ 增大或虚拟惯量 $M_d$ 过小时，闭环极点会迅速越出单位圆。工程上至少要保证等效阻尼比 $\zeta_{\text{contact}} = \frac{D_d}{2\sqrt{M_d(K_d + K_e)}} \ge 0.7$。

## 3. 变阻抗控制与能量罐（Energy Tank）无源化

实际工艺常需要**在线动态调节刚度** $\mathbf{K}_d(t)$（例如自由接近时低刚度防撞、插入装配时高刚度对准）。然而，在存在位置偏差 $\tilde{\mathbf{x}} \neq 0$ 时突然调高刚度（$\dot{K}_d > 0$），会凭空向系统注入能量 $\frac{1}{2}\tilde{\mathbf{x}}^T \dot{\mathbf{K}}_d \tilde{\mathbf{x}} > 0$，破坏无源性并引发弹跳！

[Ferraguti 等，2013](#/papers?kind=paper&target=pub-ferraguti-energy-tank-2013) 提出了极具工程价值的**能量罐（Energy Tank）方法**：在控制器内部维护一个虚拟能量池 $T(x_t) = \frac{1}{2}x_t^2 \in [T_{\min}, T_{\max}]$：

1. **能量回收**：控制器正常阻尼耗散的能量 $P_{\text{diss}} = \dot{\tilde{\mathbf{x}}}^T \mathbf{D}_d \dot{\tilde{\mathbf{x}}} \ge 0$ 不断存入能量罐（上限截断于 $T_{\max}$ 防止无限制储能）；
2. **刚度变化支取**：当上层策略请求增大刚度（$\dot{\mathbf{K}}_d > 0$）时，所需注入功率 $P_{\text{inj}} = \frac{1}{2}\tilde{\mathbf{x}}^T \dot{\mathbf{K}}_d \tilde{\mathbf{x}}$ 必须从能量罐中支取；
3. **硬无源门控**：一旦能量罐耗尽（$T \le T_{\min}$），门控自动冻结刚度增长（强制 $\dot{\mathbf{K}}_d = 0$ 或回退至安全常量刚度），从而在数学上**严格保证无论上层如何切换刚度、无论环境刚度如何突变，整个交互系统始终无源稳定**。

## 4. 可复现示例：硬接触冲击下恒刚度 vs 能量罐变刚度导纳仿真

以下纯合成 1D 接触仿真演示机器人在 $x \ge 0.05\,\text{m}$ 处撞击硬壁面（$K_e = 20{,}000\,\text{N/m}$）时，直接阶跃抬高刚度与带能量罐门控的稳定性对比：

```python
import numpy as np

dt = 0.001
N = 1500
t = np.arange(N) * dt
x_wall = 0.05
Ke = 20000.0  # 硬接触环境刚度 (N/m)

def sim_contact(use_tank=True):
    x, v = 0.0, 0.0
    Md, Dd = 2.0, 90.0
    Kd = 400.0
    T_tank, T_min, T_max = 0.30, 0.05, 1.50
    f_hist = np.zeros(N)
    kd_hist = np.zeros(N)
    for k in range(N):
        # 期望轨迹平滑穿透壁面 3mm 以施加接触力
        xd = min(0.053, 0.08 * t[k])
        f_ext = Ke * (x - x_wall) if x > x_wall else 0.0
        f_hist[k] = f_ext

        # t=0.8s 上层请求突然将刚度从 400 抬升至 2500 N/m
        kd_target = 2500.0 if t[k] >= 0.8 else 400.0
        dkd_req = np.clip((kd_target - Kd) / dt, -5000.0, 5000.0)

        # 能量罐更新：回收阻尼耗散，审查刚度上升支取
        p_diss = Dd * v * v
        p_inj = 0.5 * ((xd - x) ** 2) * max(0.0, dkd_req)
        if use_tank:
            if T_tank + (p_diss - p_inj) * dt < T_min and dkd_req > 0:
                dkd_eff = 0.0  # 能量不足，门控限幅刚度抬升
            else:
                dkd_eff = dkd_req
                T_tank = np.clip(T_tank + (p_diss - 0.5 * ((xd - x)**2) * dkd_eff) * dt, T_min, T_max)
        else:
            dkd_eff = dkd_req

        Kd += dkd_eff * dt
        kd_hist[k] = Kd
        # 导纳/阻抗一体化动力学步进
        a = (Kd * (xd - x) - Dd * v - f_ext) / Md
        v += a * dt
        x += v * dt
    return np.max(f_hist), np.std(f_hist[900:]), kd_hist[-1]

f0, s0, k0 = sim_contact(False)
f1, s1, k1 = sim_contact(True)
print(f"No Tank  : F_peak={f0:.2f} N, post_std={s0:.3f} N, final_Kd={k0:.1f}")
print(f"With Tank: F_peak={f1:.2f} N, post_std={s1:.3f} N, final_Kd={k1:.1f}")
```

## 5. 局限性与失效条件

1. **能量罐上限 $T_{\max}$ 设置过大等于形同虚设**：若 $T_{\max}$ 远大于实际交互能量尺度，系统可在瞬间释放巨额储存能量导致剧烈冲击，虽然仍满足名义无源性，却可能超出工艺力安全上限。
2. **导纳内环延时不可忽略**：若工业机器人位置环存在 $8\text{--}16\,\text{ms}$ 的通信与插补延迟，即便外环满足连续时间无源性，高刚度接触下仍可能发生高频颤振，必须在力传感器侧做重力补偿、零偏标定与低延迟滤波。

## 相关文献与站内延伸

- [Hogan，1985：操作中的阻抗控制理论基础](#/papers?kind=paper&target=pub-hogan-impedance-control-1985)
- [Colgate 与 Hogan，1988：动态交互系统的鲁棒无源控制](#/papers?kind=paper&target=pub-colgate-hogan-passivity-1988)
- [Ferraguti 等，2013：基于能量罐的变刚度无源阻抗控制](#/papers?kind=paper&target=pub-ferraguti-energy-tank-2013)

继续学习：

- [[post:robot-execution-monitoring-collision-fault-recovery|机器人执行监控、碰撞检测与安全故障恢复：广义动量残差与受控停机]]
- [[post:robot-operational-space-impedance-control|操作空间与阻抗控制基础]]
