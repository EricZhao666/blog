# 多段路径拐角光顺与约束时间参数化工程实现

上层运动规划器（RRT*、PRM 或 CAM 刀轨生成器）输出的往往是一系列离散折线路径点 $\{\mathbf{q}_0, \mathbf{q}_1, \dots, \mathbf{q}_M\}$。如果机器人按折线逐段启停，节拍会严重受损；若直接以非零速度通过拐角，则曲率无穷大导致加速度理论无穷大、伺服饱和与剧烈机械冲击。工业控制器通常将这一过程解耦为两步：**几何层拐角光顺（Corner Blending / B-Spline Smoothing）**与**时间层约束时间参数化（Constrained Time Parameterization）**。

本文在 [[post:robot-trajectory-time-parameterization|轨迹时间参数化基础]] 之上，深入工程中可落地的曲率受限拐角过渡、凸优化时间最优参数化（Convex TOPP）、全局最小 Jerk 规划与 FIR 滤波器实现。

## 1. 路径-时间解耦与几何拐角光顺

设参数化路径 $\mathbf{q}(s)$ 关于路径弧长/进度变量 $s \in [0, S]$ 二阶连续可微。由链式法则，关节速度、加速度与加加速度（Jerk）与路径几何导数 $(\mathbf{q}', \mathbf{q}'', \mathbf{q}''')$ 满足：

$$\dot{\mathbf{q}} = \mathbf{q}'(s)\dot{s}, \qquad \ddot{\mathbf{q}} = \mathbf{q}'(s)\ddot{s} + \mathbf{q}''(s)\dot{s}^2, \qquad \dddot{\mathbf{q}} = \mathbf{q}'(s)\dddot{s} + 3\mathbf{q}''(s)\dot{s}\ddot{s} + \mathbf{q}'''(s)\dot{s}^3$$

可以看出：只要几何路径在拐角处存在 $\mathbf{q}''(s)$ 脉冲（即仅 $C^0$ 连续），任何 $\dot{s} > 0$ 的时间参数化都不可能保证有限加速度。

工程中在相邻两段单位方向向量 $\mathbf{u}_1, \mathbf{u}_2$ 的拐角 $\mathbf{p}_k$ 处，常用**对称五次 B 样条或局部圆弧/回旋线过渡**，在允许轮廓公差 $\delta_{\max}$（即工业机器人常见的 `Zone` / `CNT` 过渡半径）约束下限制最大曲率 $\kappa_{\max}$：

- 对圆弧过渡，若切点回退距离为 $d_b$，转折角为 $\alpha = \arccos(\mathbf{u}_1 \cdot \mathbf{u}_2)$，则最大偏差与圆弧半径满足：
  $$R = \frac{d_b}{\tan(\alpha/2)}, \qquad \delta = R\left(\frac{1}{\cos(\alpha/2)} - 1\right) \le \delta_{\max}$$
- 为保证相邻两段过渡区不重叠，必须强制 $d_b \le \frac{1}{2}\min(L_1, L_2)$；
- 若要求加速度连续（$C^2$）以适配高频伺服，则用五次 Bézier 或三次/五次 B 样条替代圆弧，使切点处曲率为零且平滑过渡。

## 2. 凸优化时间参数化（Convex TOPP）与最小 Jerk 规划

在给定 $C^2$ 几何路径 $\mathbf{q}(s)$ 后，时间参数化即寻找最优单调映射 $s(t)$。引入平方伪速度变量 $b(s) = \dot{s}^2 \ge 0$ 与伪加速度 $a(s) = \ddot{s} = \frac{1}{2}b'(s)$，[Verscheure 等，2009](#/papers?kind=paper&target=pub-verscheure-convex-topp-2009) 证明：刚体动力学力矩约束 $\boldsymbol{\tau}_{\min} \le \boldsymbol{\tau}(s) \le \boldsymbol{\tau}_{\max}$ 关于 $(a(s), b(s))$ 完全是**线性不等式**：

$$\boldsymbol{\tau}(s) = \mathbf{m}(s)\,a(s) + \mathbf{c}(s)\,b(s) + \mathbf{g}(s)$$

其中 $\mathbf{m}(s) = \mathbf{M}(\mathbf{q})\mathbf{q}'$，$\mathbf{c}(s) = \mathbf{M}(\mathbf{q})\mathbf{q}'' + \mathbf{C}(\mathbf{q},\mathbf{q}')\mathbf{q}'$。于是时间最优目标 $T = \int_0^S \frac{1}{\sqrt{b(s)}}\,ds$ 在离散网格 $s_0, \dots, s_K$ 上可转化为严格**二阶锥规划（SOCP）**，不存在局部极小值，且天然支持加入能量惩罚项 $\gamma \int \|\boldsymbol{\tau}(s)\|^2 ds$ 或力矩变化率平滑项。

当应用场景更关注平滑性与抑制机械冲击（而非极限最短时间）时，[Piazzi 与 Visioli，2000](#/papers?kind=paper&target=pub-piazzi-visioli-minjerk-2000) 提出了基于区间分析的全局最小 Jerk 立方样条轨迹规划，将关节峰值 Jerk 作为优化目标，在给定总时长或节点时间约束下实现全局平滑最优。

## 3. 基于级联 FIR 滤波器的实时轨迹平滑

在 PLC 与嵌入式运动控制卡上求解大型 SOCP 往往超出微秒级实时预算。[Biagiotti 等，2019](#/papers?kind=paper&target=pub-biagiotti-fir-trajectory-2019) 系统阐述了**级联有限脉冲响应（FIR）滑动平均滤波器**生成高阶平滑轨迹的工程方法：

将最简单的矩形速度指令连续通过 $p$ 个长度为 $T_i$ 的单位增益滑动平均滤波器：

$$H_i(s) = \frac{1 - e^{-s T_i}}{s T_i}$$

- 通过 1 级滤波器得到梯形速度曲线（$C^1$）；
- 通过 2 级滤波器得到 Jerk 受限的 S 曲线（$C^2$）；
- 通过 3 级滤波器得到 Snap 受限曲线（$C^3$）；
- 更关键的是，FIR 滤波器的零点精确位于 $f = k / T_i$，若将滤波器时间常数 $T_i$ 设为机械结构主导谐振周期 $1/f_n$，即可在单次前馈卷积中**同时完成 Jerk 限制与窄带振动抑制**，计算复杂度仅为 $O(1)$ 每周期！

## 4. 可复现示例：多段路径前瞻速度规划与 FIR 级联滤波

以下合成实验演示三段折线在最大轮廓误差 $\delta_{\max}=8\,\text{mm}$ 下的圆弧拐角降速限幅，以及两级 FIR 滤波器对梯形速度指令的实时 Jerk 整形效果（纯合成数值实验）：

```python
import numpy as np

def max_corner_speed(u1, u2, l1, l2, delta_max, a_lat_max):
    cos_a = np.clip(np.dot(u1, u2), -1.0, 1.0)
    alpha = np.arccos(cos_a)  # 转折角
    if alpha < 1e-6:
        return np.inf, 0.0
    # 由偏差约束反推最大圆弧半径 R
    r_from_delta = delta_max / (1.0 / np.cos(alpha / 2.0) - 1.0)
    d_max = 0.45 * min(l1, l2)
    r_from_len = d_max / np.tan(alpha / 2.0)
    R = min(r_from_delta, r_from_len)
    v_corner = np.sqrt(a_lat_max * R)
    return v_corner, R

def fir_moving_average(sig, win_samples):
    kernel = np.ones(win_samples) / win_samples
    return np.convolve(sig, kernel, mode="full")

# 示例：90° 拐角在 8 mm 公差与 3.0 m/s^2 向心加速度限制下的拐角速度上限
v_c, R_c = max_corner_speed(np.array([1.0, 0.0]), np.array([0.0, 1.0]), 0.4, 0.4, 0.008, 3.0)
print(f"90 deg corner: R={R_c*1000:.2f} mm, v_corner_max={v_c:.3f} m/s")

# 级联 FIR 生成 S 曲线速度（dt=1ms）
dt = 0.001
v_rect = np.ones(800) * 0.60  # 0.48 m 行程矩形速度
v_trap = fir_moving_average(v_rect, 200)  # 加减速时间 0.2s -> a_max=3.0 m/s^2
v_scurve = fir_moving_average(v_trap, 80)  # Jerk 滤波窗 0.08s -> j_max=37.5 m/s^3
a_scurve = np.gradient(v_scurve, dt)
j_scurve = np.gradient(a_scurve, dt)
print(f"S-curve via FIR: T={len(v_scurve)*dt:.3f}s, a_peak={np.max(np.abs(a_scurve)):.2f} m/s^2, j_peak={np.max(np.abs(j_scurve)):.1f} m/s^3")
```

## 5. 局限性与失效条件

1. **几何-时间解耦的次优性**：先固定几何过渡半径再做时间参数化，在强动力学耦合路段可能不是全局时间最优，但换来了确定的轮廓公差界与可审计性。
2. **微小线段密集处的速度塌陷**：CAD/CAM 生成的毫米级密集小线段会因 $d_b \le 0.5\min(L_1, L_2)$ 导致过渡半径极小、频繁减速，必须在进入规划器前做**弦高误差重采样与样条压缩（Spline Compression）**。
3. **FIR 滤波的时间滞后**：每增加一级宽度为 $T_i$ 的 FIR 滤波器，总运动时长严格增加 $T_i$；在超短行程高频点位（如高速拾放）中，滤波延迟可能显著拖慢节拍。

## 相关文献与站内延伸

- [Verscheure 等，2009：基于凸优化的机器人时间最优路径跟踪（Convex TOPP）](#/papers?kind=paper&target=pub-verscheure-convex-topp-2009)
- [Piazzi 与 Visioli，2000：机械臂全局最小 Jerk 轨迹规划](#/papers?kind=paper&target=pub-piazzi-visioli-minjerk-2000)
- [Biagiotti 等，2019：基于 FIR 滤波器的时间最优平滑轨迹生成](#/papers?kind=paper&target=pub-biagiotti-fir-trajectory-2019)

继续学习：

- [[post:jerk-limited-online-trajectory-generation|Jerk-Limited 在线轨迹生成：七段 S 曲线与多轴时间同步]]
- [[post:robot-trajectory-time-parameterization|轨迹时间参数化基础]]
- 动手实验：[梯形/S 曲线轨迹实验室](#/lab/motion-profile)
