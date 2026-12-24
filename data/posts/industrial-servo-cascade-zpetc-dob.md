# 工业伺服级联三环整定、零相位误差跟踪与扰动观测器

无论上层规划出的轨迹多么平滑，最终都必须由底层的**工业伺服驱动系统**转化为电机电磁转矩与机械运动。现场工程中常见一个误区：把单轴跟踪滞后、低频负载扰动与高频电流噪声混为一谈，一味调大位置环增益，最终引发伺服啸叫或过流报警。

本文从工业伺服经典的**电流-速度-位置级联三环（P-PI-PI）**带宽分层出发，结合 [Tomizuka，1987（ZPETC）](#/papers?kind=paper&target=pub-tomizuka-zpetc-1987)、[Ohnishi 等，1996（DOB）](#/papers?kind=paper&target=pub-ohnishi-mechatronics-dob-1996) 与 [Chen 等，2016（DOBC 综述）](#/papers?kind=paper&target=pub-chen-dobc-overview-2016)，拆解前馈相位补偿与扰动观测器的工程实现。

## 1. 级联三环结构与带宽 5 倍分层法则

标准永磁同步电机（PMSM）伺服驱动采用由内向外的三层级联结构：

1. **电流环（力矩环，16–32 kHz）**：经 Clarke/Park 变换在 $d\text{-}q$ 轴实现 $i_d=0$ 与 $i_q$ 的 PI 跟踪，闭环带宽通常在 $800\text{--}2000\,\text{Hz}$；
2. **速度环（4–8 kHz）**：采用 PI 控制（含低通与陷波滤波器抑制机械反谐振/谐振峰），带宽通常为电流环的 $1/5\text{--}1/10$（约 $80\text{--}300\,\text{Hz}$）；
3. **位置环（1–4 kHz）**：通常采用纯比例 $K_{pp}$ 配合**速度前馈 $K_{\text{vff}}$ 与加速度前馈 $K_{\text{aff}}$**，位置环闭环带宽约为速度环的 $1/4\text{--}1/5$（约 $15\text{--}60\,\text{Hz}$）。

### 为什么位置环通常不加积分？

若位置环直接加积分，速度环已含积分形成双积分串联，极易诱发低频相位滞后与超调，且在遇到机械限位或摩擦死区时产生严重积分饱和。稳态抗负载扰动应交给**速度环积分**或**扰动观测器（DOB）**，而动态跟踪滞后应交给**前馈**。

## 2. 零相位误差跟踪控制（ZPETC）

在数字伺服位置环中，闭环传递函数可写为离散形式：

$$G_{\text{cl}}(z^{-1}) = \frac{z^{-d} B_a(z^{-1}) B_u(z^{-1})}{A(z^{-1})}$$

其中 $d$ 为纯延时步数，$B_a(z^{-1})$ 包含单位圆内稳定零点，$B_u(z^{-1})$ 包含单位圆外（或负实轴高频振荡）**不稳定零点**（非最小相位零点，离散化高阶系统几乎必然出现）。若直接求逆 $G_{\text{cl}}^{-1}(z^{-1})$ 做前馈，不稳定零点会变成不稳定极点导致发散。

[Tomizuka，1987](#/papers?kind=paper&target=pub-tomizuka-zpetc-1987) 提出的**零相位误差跟踪控制器（ZPETC）**巧妙绕开了不稳定逆：对可逆部分精确求逆，对不可逆部分 $B_u(z^{-1})$ 用其**共轭镜像多项式** $B_u(z)$ 抵消全部相位滞后，并除以直流增益 $[B_u(1)]^2$：

$$G_{\text{ZPETC}}(z) = \frac{z^{d}\,A(z^{-1})\,B_u(z)}{B_a(z^{-1})\,[B_u(1)]^2}$$

串联后总传递函数为 $G_{\text{ZPETC}}(z)G_{\text{cl}}(z^{-1}) = \frac{B_u(z)B_u(z^{-1})}{[B_u(1)]^2}$，在全频段**相位误差严格为零**，低中频段幅值增益近似为 1！只需提前预览 $d + \deg(B_u)$ 步参考轨迹（在离线或缓冲插补中极易获得），即可成倍压低动态跟踪滞后。

## 3. 扰动观测器（DOB）与 Q 滤波器权衡

即使做了速度/加速度前馈与 ZPETC，外部切削力、未知负载惯量变化与未建模摩擦仍会造成跟踪偏差。[Ohnishi 等，1996](#/papers?kind=paper&target=pub-ohnishi-mechatronics-dob-1996) 提出的**扰动观测器（Disturbance Observer, DOB）**将所有外部扰动与模型失配统一折算为等效集总扰动力矩 $\hat{d}$：

$$\hat{d}(s) = Q(s)\left[\tau_{\text{cmd}}(s) - \left(J_n s + B_n\right)\omega(s)\right]$$

并将 $\hat{d}$ 直接前馈回力矩输入端抵消扰动。核心设计自由度是低通滤波器 $Q(s)$（常用二阶或三阶二项式滤波器 $Q(s) = \frac{3\tau_q s + 1}{(\tau_q s + 1)^3}$，保证 $Q(s)P_n^{-1}(s)$ 严格正则且物理可实现）：

- **截止频率 $\omega_q = 1/\tau_q$ 越高**：低频扰动抑制越强、刚度越高；
- **截止频率 $\omega_q$ 过高**：会直接放大编码器量化/微分噪声，并降低系统对高频未建模柔性模态的鲁棒稳定裕度（[Chen 等，2016](#/papers?kind=paper&target=pub-chen-dobc-overview-2016) 指出，DOB 本质上是在低频灵敏度 $S(j\omega)\approx 1-Q(j\omega)$ 与高频补灵敏度 $T(j\omega)\approx Q(j\omega)$ 之间做水床权衡）。

## 4. 可复现示例：带阶跃负载扰动的伺服速度环 + DOB 仿真

以下纯合成 Python 仿真对比普通 PI 速度环与 PI+DOB 在 $t=0.4\,\text{s}$ 突加外部负载扰动下的转速跌落与恢复速度：

```python
import numpy as np

dt = 0.001
N = 1000
t = np.arange(N) * dt
J_true, B_true = 0.015, 0.02  # 真实转动惯量比名义大 25%
J_nom, B_nom = 0.012, 0.018
w_ref = np.ones(N) * 10.0     # 目标角速度 10 rad/s
d_ext = np.where(t >= 0.4, 0.6, 0.0)  # t=0.4s 突加 0.6 N·m 负载扰动

def run_servo(use_dob=False):
    w = 0.0
    i_err = 0.0
    # 一阶 Q 滤波器状态：tau_q = 0.008 s (fc ~ 20 Hz)
    tau_q = 0.008
    z_q = 0.0
    w_hist = np.zeros(N)
    for k in range(N):
        w_hist[k] = w
        e = w_ref[k] - w
        i_err += e * dt
        u_pi = 0.45 * e + 12.0 * i_err
        if use_dob:
            # 工程等价无微分实现：d_hat = Q(u - B_n w) - J_n * (s*Q)*w
            # 一阶 Q(s)=1/(tau_q s + 1) => d_hat = z_q - (J_nom/tau_q)*w
            d_hat = z_q - (J_nom / tau_q) * w
            u = np.clip(u_pi + d_hat, -4.0, 4.0)
            # 更新滤波器状态 z_q_dot = (u - B_nom*w + (J_nom/tau_q)*w - z_q)/tau_q
            z_q += ((u - B_nom * w + (J_nom / tau_q) * w - z_q) / tau_q) * dt
        else:
            u = np.clip(u_pi, -4.0, 4.0)
        dw = (u - d_ext[k] - B_true * w) / J_true
        w += dw * dt
    drop = 10.0 - np.min(w_hist[400:])
    return drop, w_hist

drop_pi, _ = run_servo(False)
drop_dob, _ = run_servo(True)
print(f"Load step speed drop: PI={drop_pi:.3f} rad/s vs PI+DOB={drop_dob:.3f} rad/s")
```

## 5. 局限性与失效条件

1. **执行器饱和导致 DOB 失真**：当驱动器进入电流/力矩限幅时，进入 DOB 的输入必须取**限幅后的实际力矩 $u_{\text{sat}}$**，而非未限幅指令 $u_{\text{cmd}}$，否则观测器会把饱和差值误判为持续外扰引发发散。
2. **ZPETC 对闭环模型失配敏感**：若负载惯量大幅变化导致真实闭环极零点漂移，固定参数的 ZPETC 前馈可能引入幅值过冲，通常需要与 DOB（将受控对象强行“名义化”）联用。
3. **编码器分辨率与采样抖动**：在低线数增量编码器上直接提高速度环或 DOB 带宽，量化噪声会引起电机发热与声学噪音。

## 相关文献与站内延伸

- [Tomizuka，1987：数字控制中的零相位误差跟踪算法（ZPETC）](#/papers?kind=paper&target=pub-tomizuka-zpetc-1987)
- [Ohnishi 等，1996：先进机电一体化中的运动控制与扰动观测器](#/papers?kind=paper&target=pub-ohnishi-mechatronics-dob-1996)
- [Chen 等，2016：基于扰动观测器的控制方法系统综述](#/papers?kind=paper&target=pub-chen-dobc-overview-2016)

继续学习：

- [[post:multiaxis-synchronization-contour-error-control|多轴运动同步与轮廓误差控制：交叉耦合控制（CCC）工程分析]]
- [[post:robot-joint-servo-disturbance-compensation|关节伺服与扰动补偿基础]]
- 关联 R7：[[post:pid-anti-windup-bumpless-transfer-engineering|PID 抗积分饱和与无扰切换工程实践]]
- 动手实验：[PID 控制实验室](#/lab/pid-control)
