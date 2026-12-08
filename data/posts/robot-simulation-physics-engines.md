仿真里物体穿透桌面、抓取抖动、能量莫名增长，往往不是模型错，而是接触与摩擦的数值求解方式使然。理解物理引擎如何把非光滑接触变成可解的数学问题，才能正确调参并判断仿真可信度。本篇是[[post:gazebo-mujoco-isaac-sim-comparison|仿真平台对比]]的数学内核，与[[post:robot-rigid-body-dynamics-algorithms|刚体动力学算法]]衔接。

## 接触为什么难

刚体接触是非光滑的：接触力只在穿透趋势出现时产生，且不能"拉"物体（单侧约束）；摩擦受库仑锥约束，方向随滑动切换。这导致动力学不是普通 ODE，而是带不等式约束的微分包含。直接显式积分会穿透或发散。

[Anitescu 与 Potra](#/papers?kind=paper&target=pub-anitescu-potra-1997)把多刚体接触摩擦问题表述为可解的线性互补问题（LCP）：

```text
接触互补条件（法向）：
  0 ≤ 间隙 φ(q)  ⊥  法向冲量 λ_n ≥ 0
  含义：间隙>0 则无力；有力则间隙=0（不穿透）
库仑摩擦（切向）：
  |λ_t| ≤ μ λ_n，滑动时取等号且方向与滑动相反
```

## 时间步进 vs 事件驱动

两类求解范式：

| 范式 | 思路 | 优点 | 缺点 |
| --- | --- | --- | --- |
| 事件驱动 | 精确检测碰撞时刻，分段积分 | 精度高 | 频繁碰撞时事件爆炸 |
| 时间步进 | 固定步长，每步解一个互补问题求冲量 | 稳健、适合密集接触 | 步长敏感、可能穿透 |

[Stewart 与 Trinkle](#/papers?kind=paper&target=pub-stewart-trinkle-2000)的隐式时间步进是主流引擎的基础：每步把接触/摩擦写成互补约束，解出冲量后更新速度。MuJoCo 用凸接触模型把互补问题软化成正则化凸优化，换取速度与可微性；PhysX/Bullet 多用迭代投影求解。

## 关键参数与数值现象

```text
步长 dt：太大 → 穿透/抖动；太小 → 慢。MuJoCo 默认 2 ms，PhysX 常用 1/60 s
求解迭代：迭代不足 → 约束未满足 → 穿透/能量漂移
接触刚度/阻尼（软接触）：太软 → 穿透；太硬 → 数值刚性需小步长
摩擦系数 μ：决定滑动/静摩擦切换，影响抓取稳定性
```

- 穿透：步长过大或迭代不足，约束没解到位。
- 抖动：接触面反复激活/释放，或刚度与步长不匹配。
- 能量漂移：非辛积分 + 约束投影误差累积；无耗散系统长时间仿真尤其明显。

R4 案例里能量守恒相对漂移 1.4e-14 是在无接触无摩擦的理想条件下；一旦引入接触，漂移量级会显著上升，这是判断仿真可信度时必须区分的。

## 可微仿真

Brax、Dojo、ADD 等可微引擎让接触动力学可求梯度，用于基于梯度的控制与系统辨识。代价是接触模型需平滑化，与真实非光滑接触有偏差。可微仿真适合优化与辨识，不等同于高保真验证。

## 调试方法

- 穿透：减小步长、增加求解迭代、检查碰撞几何是否凸/闭合。
- 抖动：调接触刚度阻尼、加摩擦、检查初始穿透。
- 能量漂移：用更小步长或辛积分器，区分数值耗散与物理耗散。
- 抓取滑落：查摩擦系数、接触点法向、抓取力是否足够。

## 常见故障与限制

- 用默认步长跑高速碰撞 → 穿透漏检。
- 把软接触穿透当物理真实 → 误判抓取可行性。
- 可微仿真的平滑接触直接当真实接触验证 → 偏差。
- 不同引擎接触模型不同 → 同一任务跨引擎结果不可直接比较。

## 来源与延伸

- 论文：[接触 LCP](#/papers?kind=paper&target=pub-anitescu-potra-1997)、[隐式时间步进](#/papers?kind=paper&target=pub-stewart-trinkle-2000)、[MuJoCo](#/papers?kind=paper&target=pub-todorov-mujoco-2012)。可微引擎 Brax/Dojo/ADD 仅作方向性提及，未纳入本批论文库。
- 官方：[MuJoCo Computation](https://mujoco.readthedocs.io/en/stable/computation/index.html)。
- 动力学算法见[[post:robot-rigid-body-dynamics-algorithms|刚体动力学]]；平台见[[post:gazebo-mujoco-isaac-sim-comparison|仿真平台]]；碰撞检测见[[post:robot-collision-detection-realtime-planning|碰撞检测]]；力控见[[post:force-compliance-control|力控柔顺]]。

## 离散事件仿真延伸
连续时间物理仿真之外，产线级问题用离散事件仿真更合适，见[[post:industrial-digital-twin-discrete-event-simulation|工业数字孪生与离散事件仿真]]。
