# 多轴运动同步与轮廓误差控制：交叉耦合控制（CCC）工程分析

在数控加工、激光切割、精密点胶与双驱龙门（Gantry）系统中，最终决定工艺良率的往往不是单轴各自在时间轴上的**跟踪误差（Tracking Error）**，而是多轴合成后的空间**轮廓误差（Contour Error）**与双驱横梁之间的**同步偏摆误差（Synchronization Error）**。

如果 X 轴与 Y 轴的伺服带宽、负载惯量或摩擦特性不完全一致，哪怕两轴单轴跟踪误差都只有 $0.3\,\text{mm}$，只要一轴滞后、一轴超前，合成轨迹就会在高速直线或圆弧拐角处明显偏离目标路径。本文系统分析跟踪误差与轮廓误差的几何区别，推导 [Koren，1980](#/papers?kind=paper&target=pub-koren-cross-coupled-1980) 经典交叉耦合控制（CCC）、[Koren 与 Lo，1991](#/papers?kind=paper&target=pub-koren-lo-variable-gain-ccc-1991) 变增益 CCC 与 [Sun，2003](#/papers?kind=paper&target=pub-sun-adaptive-sync-2003) 自适应多轴同步控制的工程实现。

## 1. 跟踪误差与轮廓误差的本质差异

设二维平面期望轨迹为 $(x_d(t), y_d(t))$，当前实际位置为 $(x(t), y(t))$：

- **轴向跟踪误差**：$e_x(t) = x_d(t) - x(t)$，$e_y(t) = y_d(t) - y(t)$，反映当前时刻实际点与理论点的**时空偏差**；
- **轮廓误差（Contour Error） $\varepsilon$**：定义为实际点 $(x, y)$ 到期望几何曲线 $\mathcal{C}$ 的**最短法向距离**。

对倾角为 $\theta$ 的直线轨迹，法向轮廓误差具有精确闭合表达式：

$$\varepsilon = -e_x \sin\theta + e_y \cos\theta$$

对半径为 $R$、瞬时切向角为 $\theta(t)$ 的圆弧轨迹，一阶切线近似与精确二阶几何公式分别为：

$$\varepsilon_{\text{lin}} = -e_x \sin\theta + e_y \cos\theta, \qquad \varepsilon_{\text{arc}} = \sqrt{(x - x_c)^2 + (y - y_c)^2} - R$$

关键工程洞察在于：**若两轴伺服动态完全一致且 $e_x / e_y = \cos\theta / \sin\theta$，则即使单轴跟踪滞后很大，轮廓误差 $\varepsilon$ 仍严格为零！** 反之，若 X 轴因负载加重产生动态滞后而 Y 轴响应更快，独立单轴控制只看到各自的 $e_x, e_y$，完全意识不到空间轮廓已经偏离，更不会主动让 Y 轴“等一等”或让 X 轴“追一追”。

## 2. 交叉耦合控制（CCC）与变增益推广

[Koren，1980](#/papers?kind=paper&target=pub-koren-cross-coupled-1980) 提出的**交叉耦合控制器（Cross-Coupled Controller, CCC）**在独立单轴伺服环之外并联一个共享的轮廓误差闭环：

1. **实时轮廓误差估计**：按当前路径几何计算耦合系数 $C_x(t), C_y(t)$，得到 $\hat{\varepsilon} = -C_x e_x + C_y e_y$；
2. **轮廓控制器计算**：通过 PID/超前滞后控制器计算标量修正量 $u_{\text{ccc}} = G_{\text{ccc}}(s)\,\hat{\varepsilon}$；
3. **法向力矩/速度分配**：将 $u_{\text{ccc}}$ 按法向分量反向叠加回两轴控制律：
   $$u_x = u_{x,\text{axis}} + C_x\,u_{\text{ccc}}, \qquad u_y = u_{y,\text{axis}} - C_y\,u_{\text{ccc}}$$

对于自由曲线与圆弧轨迹，切向角 $\theta(t)$ 随时间连续变化，[Koren 与 Lo，1991](#/papers?kind=paper&target=pub-koren-lo-variable-gain-ccc-1991) 提出了**变增益交叉耦合控制（Variable-Gain CCC）**，在每周期按局部切线与曲率半径实时更新 $(C_x(t), C_y(t))$：

$$C_x = \sin\theta - \frac{e_x}{2R}, \qquad C_y = \cos\theta + \frac{e_y}{2R}$$

从而在高速圆弧与样条曲线上保持精确的法向投影。

### 多轴耦合同步误差（耦合位置同步）

当扩展到 $n$ 轴同步（如双驱龙门、多臂搬运或电子凸轮）时，[Sun，2003](#/papers?kind=paper&target=pub-sun-adaptive-sync-2003) 构造了耦合同步误差向量 $\boldsymbol{\varepsilon} = \mathbf{T}\,\mathbf{e}$ 与复合误差 $\mathbf{e}^* = \mathbf{e} + \boldsymbol{\beta}\int \boldsymbol{\varepsilon}\,dt$，结合自适应动力学补偿，用李雅普诺夫方法证明：在存在惯量不确定性时，各轴跟踪误差与轴间同步误差均渐近收敛到零。

## 3. 工程实现与参数整定要点

1. **反馈源选择（电机侧 vs 负载侧）**：在半闭环伺服（仅电机编码器）中，CCC 只能消除两轴电机侧的不同步；若存在柔性传动链且负载侧共振剧烈，需配合光栅尺全闭环或前馈输入整形（详见 [[post:multiaxis-flexible-servo-motion-vibration-case|双轴柔性伺服综合工程案例]]）。
2. **耦合增益 $K_{\text{ccc}}$ 的稳定边界**：CCC 引入了轴间交叉通道。若 $K_{\text{ccc}}$ 过高，较弱轴（或低谐振频率轴）的高频抖动会通过交叉通道串扰到较强轴，导致两轴同时振荡。工程上通常从单轴位置环刚度的 30%–80% 起步整定，并对 $\hat{\varepsilon}$ 的微分项加一阶低通滤波。
3. **执行器饱和时的优先级保护**：当慢轴已经进入电流饱和时，仅靠加大 CCC 增益无法让慢轴加速，此时 CCC 会自动减速快轴以保住几何轮廓，但积分项必须严格抗饱和（Anti-Windup），避免退出饱和后产生大幅反向超调。

## 4. 可复现示例：异构双轴圆弧跟踪的独立控制 vs 变增益 CCC 对比

以下纯合成 Python 仿真对比两轴带宽不匹配（X 轴负载比 Y 轴重 50%）在半径 $R=0.15\,\text{m}$ 圆弧上的轮廓误差表现：

```python
import numpy as np

dt = 0.001
N = 2000
t = np.arange(N) * dt
R, w = 0.15, 2.5  # 圆弧半径 0.15m，角速度 2.5 rad/s
xd, yd = R * np.cos(w * t), R * np.sin(w * t)
vxd, vyd = -R * w * np.sin(w * t), R * w * np.cos(w * t)
axd, ayd = -R * w**2 * np.cos(w * t), -R * w**2 * np.sin(w * t)

def sim_circle(use_ccc=False):
    # X 轴真实惯量比名义重 50%，Y 轴名义匹配
    mx, my = 1.5, 1.0
    x, vx, y, vy = R, 0.0, 0.0, R * w
    ec_list = []
    for k in range(N):
        ex, ey = xd[k] - x, yd[k] - y
        evx, evy = vxd[k] - vx, vyd[k] - vy
        # 精确圆弧轮廓误差（实际半径 - 目标半径）
        ec = np.hypot(x, y) - R
        ec_list.append(ec)
        # 名义前馈 + 独立 PD
        ux = 1.0 * axd[k] + 400.0 * ex + 40.0 * evx
        uy = 1.0 * ayd[k] + 400.0 * ey + 40.0 * evy
        if use_ccc:
            # 沿径向方向将实际点拉回圆周
            r_now = max(1e-6, np.hypot(x, y))
            ux -= 650.0 * ec * (x / r_now)
            uy -= 650.0 * ec * (y / r_now)
        vx += (ux / mx) * dt
        vy += (uy / my) * dt
        x += vx * dt
        y += vy * dt
    ec_mm = np.array(ec_list) * 1000.0
    return np.max(np.abs(ec_mm)), np.sqrt(np.mean(ec_mm**2))

m0, r0 = sim_circle(False)
m1, r1 = sim_circle(True)
print(f"Uncoupled: max_ec={m0:.3f} mm, rms_ec={r0:.3f} mm")
print(f"With CCC : max_ec={m1:.3f} mm, rms_ec={r1:.3f} mm")
```

## 5. 局限性与失效条件

1. **强执行器饱和下无法替代规划降速**：若期望加速度本身超出电机物理力矩上限，CCC 虽能减轻轮廓误差，却会显著拉长整定时间，根本解法仍是轨迹重缩放。
2. **高频机械谐振无法仅靠 CCC 消除**：CCC 作用在运动学同步层，若某轴负载端存在低阻尼柔性谐振，还必须配合 [[post:robot-vibration-analysis-input-shaping|输入整形（ZVD/EI）]] 从指令源头消除谐振激励。

## 相关文献与站内延伸

- [Koren，1980：面向制造系统的双轴交叉耦合计算机控制](#/papers?kind=paper&target=pub-koren-cross-coupled-1980)
- [Koren 与 Lo，1991：面向轮廓加工的变增益交叉耦合控制器](#/papers?kind=paper&target=pub-koren-lo-variable-gain-ccc-1991)
- [Sun，2003：带自适应控制的多运动轴位置同步](#/papers?kind=paper&target=pub-sun-adaptive-sync-2003)

继续学习：

- [[post:robot-vibration-analysis-input-shaping|机器人结构振动分析与抑制：输入整形（ZV/ZVD/EI）与谐振阻尼]]
- [[post:multiaxis-flexible-servo-motion-vibration-case|综合工程案例：双轴柔性伺服系统的多轴同步运动与振动抑制]]
- 关联 R7：[[post:multivariable-decoupling-rga-control|多变量解耦控制与 RGA 配对分析]]
