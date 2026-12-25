# 机器人结构振动分析与抑制：输入整形（ZV/ZVD/EI）与谐振阻尼

轻量化协作臂、长悬臂 SCARA、同步带龙门与柔性减速器（谐波减速器扭转刚度有限）在高速点位运动结束时，电机编码器往往已经“精准到位”，但末端工具仍在以 $5\text{--}25\,\text{Hz}$ 的低频持续摆动数个毫米，迫使工艺等待数百毫秒整定时间。

工程上常见的一个误判是“把轨迹做成 S 曲线就能彻底消灭振动”。实际上，**平滑轨迹只能衰减高频激励能量，无法针对特定低频固有模态做精确相消**。系统解决这一问题需要结合**两质量柔性体频域建模**、**开环输入整形（Input Shaping）**与**闭环谐振阻尼（陷波滤波/主动阻尼）**。

## 1. 两质量柔性传动模型与反谐振/谐振频率

将单轴柔性关节或皮带传动简化为电机侧惯量 $J_m$、负载侧惯量 $J_l$、连接刚度 $K_s$ 与内部阻尼 $C_s$ 组成的两质量系统：

$$\begin{cases} J_m \ddot{\theta}_m + B_m \dot{\theta}_m + K_s(\theta_m - \theta_l) + C_s(\dot{\theta}_m - \dot{\theta}_l) = u \\ J_l \ddot{\theta}_l + B_l \dot{\theta}_l - K_s(\theta_m - \theta_l) - C_s(\dot{\theta}_m - \dot{\theta}_l) = 0 \end{cases}$$

忽略小阻尼时，从电机力矩 $u$ 到电机角速度 $\dot{\theta}_m$ 的传递函数存在一对关键极零点：

- **反谐振频率（Anti-resonance，零点）**：$\omega_a = \sqrt{\frac{K_s}{J_l}}$；
- **谐振频率（Resonance，极点）**：$\omega_r = \sqrt{K_s \left(\frac{1}{J_m} + \frac{1}{J_l}\right)} = \omega_a \sqrt{1 + \frac{J_l}{J_m}}$。

负载-电机惯量比 $R_J = J_l / J_m$ 越大，$\omega_r$ 与 $\omega_a$ 分离越明显，电机端与负载端相位差越显著。仅仅在电机编码器上提高 PID 增益，无法直接观测并阻尼位于 $\omega_a$ 处的负载侧自由振荡！

## 2. 输入整形原理：ZV、ZVD 与 EI 整形器

[Singer 与 Seering，1990](#/papers?kind=paper&target=pub-singer-seering-input-shaping-1990) 提出了经典的**指令预整形（Input Shaping）**思想：将原始参考指令与一组离散正脉冲序列 $\{A_i, t_i\}_{i=1}^m$ 卷积，利用**相消干涉**使各脉冲激发出的残余振动在最后一个脉冲结束时恰好互相抵消。

设受控柔性模态的固有频率为 $f_n$、阻尼比为 $\zeta$，阻尼振荡周期为 $T_d = \frac{1}{f_n\sqrt{1-\zeta^2}}$，衰减因子 $K = \exp\!\left(\frac{-\zeta \pi}{\sqrt{1-\zeta^2}}\right)$：

| 整形器类型 | 脉冲数 | 脉冲时刻 $t_i$ | 脉冲幅值 $A_i$（$\sum A_i = 1$） | 引入延时 | 5% 残余振动允许频率失配 |
| --- | --- | --- | --- | --- | --- |
| **ZV**（零振动） | 2 | $0,\; \frac{T_d}{2}$ | $\frac{1}{1+K},\; \frac{K}{1+K}$ | $0.5\,T_d$ | 约 $\pm 5\%$ |
| **ZVD**（零振动微分） | 3 | $0,\; \frac{T_d}{2},\; T_d$ | $\frac{1}{(1+K)^2},\; \frac{2K}{(1+K)^2},\; \frac{K^2}{(1+K)^2}$ | $1.0\,T_d$ | 约 $\pm 20\%$ |
| **EI**（超不敏感，[Singhose 等，1994](#/papers?kind=paper&target=pub-singhose-ei-shaper-1994)） | 3 | $0,\; \approx \frac{T_d}{2},\; T_d$ | 在标称频率允许 $V_{\text{tol}}=5\%$ 残振换取更宽零点带 | $1.0\,T_d$ | 约 $\pm 40\%$ |

[Singhose，2009](#/papers?kind=paper&target=pub-singhose-command-shaping-review-2009) 在二十年综述中总结了输入整形的核心工程优势与权衡：

- **优势**：纯前馈卷积不改变闭环特征根，**绝对不会破坏闭环稳定性**；计算量极小（每周期仅数次乘加）；天然适用于无末端传感器的半闭环系统；
- **代价**：必然引入 $0.5\,T_d$（ZV）或 $1.0\,T_d$（ZVD/EI）的指令时间延迟；且对多轴系统，如果各轴采用不同延时长的整形器，会破坏几何同步（通常需要对各轴采用统一延时或按最慢模态同步整形）。

## 3. 闭环谐振抑制：陷波滤波器与负载侧状态反馈

输入整形只能消除**指令引发的振动**，无法抑制外部冲击或切削力激发的振动。因此工业伺服常将前馈输入整形与闭环抑制组合使用：

1. **双二阶陷波滤波器（Bi-quad Notch Filter）**：串接在速度环输出端，精确衰减 $\omega_r$ 处的闭环幅值峰，允许把速度环带宽再提高 30%–50%；但陷波过深或带宽过宽会引入严重相位滞后，反而削弱相位裕度；
2. **双编码器/加速度计主动阻尼**：在末端加装 IMU 或负载侧光栅尺，提取相对扭转角速度 $(\dot{\theta}_m - \dot{\theta}_l)$ 注入阻尼项，直接增大等效结构阻尼 $\zeta_{\text{eff}}$。

## 4. 可复现示例：ZV vs ZVD 整形器频率敏感度曲线对比

以下纯合成 Python 脚本计算 ZV 与 ZVD 整形器在结构固有频率偏移 $-30\%$ 到 $+30\%$ 时的理论残余振动百分比 $V(\omega)$：

```python
import math
import numpy as np

def zvd_params(fn, zeta):
    K = math.exp(-zeta * math.pi / math.sqrt(1 - zeta**2))
    td = 1.0 / (fn * math.sqrt(1 - zeta**2))
    zv = ([1 / (1 + K), K / (1 + K)], [0.0, 0.5 * td])
    zvd = ([1 / (1 + K)**2, 2 * K / (1 + K)**2, K**2 / (1 + K)**2], [0.0, 0.5 * td, td])
    return zv, zvd

def residual_vib_pct(amps, times, f_actual, zeta):
    wn = 2 * math.pi * f_actual
    wd = wn * math.sqrt(1 - zeta**2)
    tn = times[-1]
    C = sum(A * math.exp(-zeta * wn * (tn - ti)) * math.cos(wd * ti) for A, ti in zip(amps, times))
    S = sum(A * math.exp(-zeta * wn * (tn - ti)) * math.sin(wd * ti) for A, ti in zip(amps, times))
    return math.hypot(C, S) * 100.0

zv, zvd = zvd_params(8.5, 0.03)
for ratio in [0.80, 0.85, 0.95, 1.00, 1.05, 1.15, 1.20]:
    v_zv = residual_vib_pct(*zv, 8.5 * ratio, 0.03)
    v_zvd = residual_vib_pct(*zvd, 8.5 * ratio, 0.03)
    print(f"freq={ratio*100:5.1f}% | ZV residual={v_zv:5.2f}% | ZVD residual={v_zvd:5.2f}%")
```

运行结果直观印证了理论：在 $\pm 15\%$ 频率失配下，ZV 的残余振动飙升至约 23%，而 ZVD 仍控制在 5% 以下。

## 5. 局限性与失效条件

1. **大范围姿态变化导致的频率漂移**：6R 机械臂伸直与收缩时，末端等效惯量变化可达 4–10 倍，固有频率偏移超过 $\pm 40\%$，单一固定频率 ZVD 效果退化，需采用**查表/姿态自适应输入整形（Adaptive Input Shaping）**。
2. **短行程高频点位的节拍权衡**：当单次点位时间本身只有 $0.3\text{--}0.4\,\text{s}$ 时，ZVD 引入的 $100\text{--}120\,\text{ms}$ 延迟占比高达 25%–35%，须结合实际整定带宽度评估是否合算（详见 [[post:multiaxis-flexible-servo-motion-vibration-case|综合工程案例]]）。
3. **执行器饱和破坏线性叠加**：输入整形依赖线性系统叠加原理；如果伺服进入严重力矩饱和，脉冲幅值被削波，振动相消条件随之失效。

## 相关文献与站内延伸

- [Singer 与 Seering，1990：预整形控制输入以抑制系统振动（ZV/ZVD）](#/papers?kind=paper&target=pub-singer-seering-input-shaping-1990)
- [Singhose 等，1994：基于矢量图的超不敏感输入整形器（EI Shaper）](#/papers?kind=paper&target=pub-singhose-ei-shaper-1994)
- [Singhose，2009：柔性系统指令整形二十年工程综述](#/papers?kind=paper&target=pub-singhose-command-shaping-review-2009)

继续学习：

- [[post:multiaxis-flexible-servo-motion-vibration-case|综合工程案例：双轴柔性伺服系统的多轴同步运动与振动抑制]]
- [[post:multiaxis-synchronization-contour-error-control|多轴运动同步与轮廓误差控制：交叉耦合控制（CCC）工程分析]]
- 关联 R8：[[post:rotating-machinery-vibration-envelope-order-analysis|旋转机械振动信号包络解调与阶次分析]]
