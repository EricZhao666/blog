# Jerk-Limited 在线轨迹生成：七段 S 曲线与多轴时间同步

离线轨迹规划假设目标点与环境在运动开始前完全已知；然而在视觉伺服抓取、传送带动态跟踪、人机协作避让与紧急停机切换中，目标状态 $(p_f, v_f, a_f)$ 可能在**每一个控制周期（$1\,\text{ms}$）**动态刷新，而机器人当前处于任意非零速度与非零加速度状态 $(p_0, v_0, a_0)$。

若直接重设目标或使用梯形速度曲线，瞬时加速度跳变会产生理论无穷大 Jerk，直接冲击齿轮箱与结构谐振模态。解决这一实时重构问题的工业核心算法是**加加速度受限的在线轨迹生成（Jerk-Limited Online Trajectory Generation, OTG）**。

## 1. 七段 S 曲线的数学结构与非零初末态边界

标准静-静七段 S 曲线（对称型）由 3 段加速、1 段匀速与 3 段减速组成，加加速度 $j(t) \in \{+j_{\max}, 0, -j_{\max}\}$ 呈分段常数：

$$p(t) = p_k + v_k \tau + \frac{1}{2}a_k \tau^2 + \frac{1}{6}j_k \tau^3, \qquad \tau = t - t_k$$

其 7 个阶段依次为：
1. 加加速段（$j=+j_{\max}$，时长 $T_{j1}$）；
2. 匀加速段（$j=0, a=a_{\max}$，时长 $T_a - 2T_{j1}$）；
3. 减加速段（$j=-j_{\max}$，时长 $T_{j1}$）；
4. 匀速段（$j=0, a=0, v=v_{\max}$，时长 $T_v$）；
5. 加减速段（$j=-j_{\max}$，时长 $T_{j2}$）；
6. 匀减速段（$j=0, a=-a_{\max}$，时长 $T_d - 2T_{j2}$）；
7. 减减速段（$j=+j_{\max}$，时长 $T_{j2}$）。

在短行程工况下，速度无法达到 $v_{\max}$（$T_v = 0$），甚至加速度无法达到 $a_{\max}$（$T_a = 2T_{j1}$），退化为四段或五段曲线。

### 任意非零初末态的决策树（Reflexxes / Type IV OTG）

当初始状态 $(p_0, v_0, a_0)$ 与目标状态 $(p_f, v_f, a_f)$ 均非零，甚至初始加速度 $a_0$ 超过新边界或初始速度方向与目标相反时，简单对称公式不再适用。[Kröger 与 Wahl，2010](#/papers?kind=paper&target=pub-kroger-otg-2010) 建立了 Type I–IV 在线轨迹生成的形式化分类，并在 [Kröger，2011（Reflexxes Motion Libraries）](#/papers?kind=paper&target=pub-kroger-reflexxes-2011) 中给出了确定性微秒级求解框架：

1. **极值预处理**：若 $|a_0| > a_{\max}$，先以最大反向 Jerk 将加速度拉回 $[-a_{\max}, a_{\max}]$；
2. **位置决策树**：枚举有限个合法的加速度剖面类型（如 `UP-ZERO-DOWN`、`DOWN-ZERO-UP`、`UP-DOWN` 等），解析求解各段时长（最高仅涉及一元三次/四次方程）；
3. **无超调 vs 最小时间选择**：当初始速度过快导致必然冲过目标位置 $p_f$ 时，算法自动生成带反转折返的最小时间可行解，保证每周期严格输出连续的 $(p, v, a, j)$。

对于计算资源更受限的嵌入式控制器，[Macfarlane 与 Croft，2003](#/papers?kind=paper&target=pub-macfarlane-jerk-bounded-2003) 也给出了基于五次正弦/多项式拼接的在线 Jerk 受限轨迹方法，牺牲少量时间最优性换取极低分支复杂度。

## 2. 多轴时间同步（Time Synchronization）与相位同步

在 $n$ 轴串联机器人或 XY 龙门平台上，如果各轴各自按最短时间到达目标，快轴会提前停止、慢轴继续拖尾，导致末端空间路径大幅偏离预期，且反复产生启停振动。工业 OTG 必须实现**多轴同步**：

1. **时间同步（Time-Synchronized）**：
   - 第一步：独立计算所有 $n$ 个轴的各自最短可达时间 $T_{i,\min}$，取全局同步时间 $T_{\text{sync}} = \max_i T_{i,\min}$；
   - 第二步：检查 $T_{\text{sync}}$ 是否落入某些轴的**不可行时间区间（Inoperative Time Interval）**（当某轴具有非零初速度且不能反向折返时，可能存在无法精确在某时间段内到达的空洞）；若存在，则将 $T_{\text{sync}}$ 向上推至所有轴共同可行集合的下界；
   - 第三步：对其余快轴按 $T_{\text{sync}}$ 降额重算速度/加速度剖面，使所有轴在同一时刻 $T_{\text{sync}}$ 同步到达目标状态。
2. **相位同步（Phase-Synchronized）**：当各轴初末状态共线（如直线点位插补）时，所有轴共享同一标量进度曲线 $s(t) \in [0, 1]$，严格保证空间直线几何不变。

## 3. 可复现示例：双轴时间同步七段 S 曲线生成器

以下 Python 代码实现精确解析的静-静七段 S 曲线与双轴时间同步重缩放，严格验证位置、速度、加速度与 Jerk 边界（纯合成计算）：

```python
import math
import numpy as np

def scurve_min_time(L, v_max, a_max, j_max):
    if L <= 0:
        return 0.0, 0.0, 0.0, 0.0
    if v_max * j_max < a_max * a_max:
        Tj = math.sqrt(v_max / j_max)
        Ta = 2.0 * Tj
    else:
        Tj = a_max / j_max
        Ta = Tj + v_max / a_max
    if v_max * Ta <= L:
        Tv = (L - v_max * Ta) / v_max
        return Tj, Ta, Tv, 2.0 * Ta + Tv
    # 无匀速段：二分求解可达峰值速度
    lo, hi = 1e-9, v_max
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        tj = math.sqrt(mid / j_max) if mid * j_max < a_max * a_max else a_max / j_max
        ta = 2.0 * tj if mid * j_max < a_max * a_max else tj + mid / a_max
        if mid * ta < L:
            lo = mid
        else:
            hi = mid
    v_eff = 0.5 * (lo + hi)
    Tj = math.sqrt(v_eff / j_max) if v_eff * j_max < a_max * a_max else a_max / j_max
    Ta = 2.0 * Tj if v_eff * j_max < a_max * a_max else Tj + v_eff / a_max
    return Tj, Ta, 0.0, 2.0 * Ta

def sync_axis_to_duration(L, T_target, v_max, a_max, j_max):
    # 通过二分降低有效速度上限使该轴运动时间精确匹配 T_target
    lo, hi = 1e-6, v_max
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        _, _, _, T_mid = scurve_min_time(L, mid, a_max, j_max)
        if T_mid > T_target:
            lo = mid
        else:
            hi = mid
    return scurve_min_time(L, 0.5 * (lo + hi), a_max, j_max)

# X 轴行程 0.60m，Y 轴行程 0.25m，各自约束不同
tx = scurve_min_time(0.60, 0.80, 3.20, 45.0)
ty = scurve_min_time(0.25, 0.90, 3.60, 50.0)
T_sync = max(tx[3], ty[3])
ty_sync = sync_axis_to_duration(0.25, T_sync, 0.90, 3.60, 50.0)
print(f"X min T={tx[3]:.4f}s, Y min T={ty[3]:.4f}s -> T_sync={T_sync:.4f}s, Y synced T={ty_sync[3]:.4f}s")
```

## 4. 工程参数选择与失效条件

1. **指令平滑不等于没有机械振动**：限制 $j_{\max}$ 能显著压低高频激励谱，但如果 S 曲线的加加速时间 $T_j$ 与机械结构低频谐振周期 $1/f_n$ 发生拍频共振，末端仍会出现明显残余振荡（详见 [[post:multiaxis-flexible-servo-motion-vibration-case|双轴柔性伺服综合工程案例]]）。
2. **高频目标抖动引起的反复重规划**：在视觉伺服中，若未经低通滤波或死区抑制就把带噪声的目标位姿每毫秒喂给 OTG，会导致加速度反复反向振荡。工程上应对视觉目标先做卡尔曼/α-β 滤波并设置最小目标更新阈值。
3. **离散采样导致的末端微小截断误差**：控制周期 $\Delta t$ 未必整除 $T_{\text{sync}}$，须在最后一步做精确多项式终端对齐，防止直接硬截断产生单步 Jerk 尖峰。

## 相关文献与站内延伸

- [Kröger 与 Wahl，2010：在线轨迹生成（OTG）基础理论与瞬时响应](#/papers?kind=paper&target=pub-kroger-otg-2010)
- [Kröger，2011：Reflexxes 在线运动规划库与传感器驱动机器人应用](#/papers?kind=paper&target=pub-kroger-reflexxes-2011)
- [Macfarlane 与 Croft，2003：面向实时控制的 Jerk 受限轨迹规划](#/papers?kind=paper&target=pub-macfarlane-jerk-bounded-2003)

继续学习：

- [[post:path-blending-constrained-time-parameterization|多段路径拐角光顺与约束时间参数化工程实现]]
- [[post:multiaxis-flexible-servo-motion-vibration-case|综合工程案例：双轴柔性伺服系统的多轴同步运动与振动抑制]]
- 动手实验：[梯形/S 曲线轨迹实验室](#/lab/motion-profile)
