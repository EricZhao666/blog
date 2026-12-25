# 综合工程案例：双轴柔性伺服系统的多轴同步运动与振动抑制

前十一篇系统拆解了运动学标定与 QP-IK、动力学与摩擦前馈、拐角光顺与时间参数化、Jerk-limited 在线轨迹生成、伺服级联三环与 DOB、多轴交叉耦合控制（CCC）、输入整形（ZVD/EI）、无源阻抗与能量罐、实时 MPC、CBF 安全滤波以及执行监控与受控停机。

本篇将其中最核心的**轨迹规划、多轴同步控制与柔性结构振动抑制**三条主线汇入一个**纯合成、完全可复现的双轴柔性伺服运动实验**，在 6 类典型工业工况（含标称、频率正负漂移、负载惯量突增、执行器强饱和与短行程高频点位）下严格对照 4 种控制策略。

> **数据性质声明（SYNTHETIC_CONTROL_SIMULATION）**：本文全部物理参数、时序曲线、指标数值与敏感性对比均来自仓内可复现确定性 Python 仿真脚本（`docs/content/robotics-r10/case/simulate_multiaxis_motion.py`），并经独立二阶 Heun 积分器（`verify_recompute.py`）全量 24 组重算核验零误差一致；**不代表任何特定厂商伺服或真实工业现场实测数据**。

## 1. 合成物理对象与严格分层指标口径

### 1.1 双轴异构两质量柔性伺服模型

实验对象为一套 2 轴平面柔性伺服平台（如同步带/长悬臂 XY 龙门定位台），每轴均包含电机侧质量 $m_{m,i}$、负载侧质量 $m_{l,i}$、传动等效刚度 $K_{s,i} = m_{l,i}(2\pi f_{n,i})^2$、结构阻尼 $C_{s,i} = 2\zeta_i m_{l,i}(2\pi f_{n,i})$、粘性摩擦 $(B_{m,i}, B_{l,i})$ 与执行器推力饱和上限 $u_{\max}$：

| 参数 | X 轴（较重/较低谐振频） | Y 轴（较轻/较高谐振频） | 工程含义 |
| --- | --- | --- | --- |
| 电机等效质量 $m_m$ | $1.10\,\text{kg}$ | $0.95\,\text{kg}$ | 电机转子与联轴器折算惯量 |
| 标称负载质量 $m_l$ | $1.80\,\text{kg}$ | $1.20\,\text{kg}$ | 承载横梁与工件的异构不对称 |
| 标称固有频率 $f_n$ | $8.5\,\text{Hz}$ | $10.2\,\text{Hz}$ | 典型柔性同步带/细长臂主导模态 |
| 结构阻尼比 $\zeta$ | $0.03$ | $0.03$ | 轻阻尼机械结构，易产生长拖尾残振 |
| 伺服采样周期 $T_s$ | $1\,\text{ms}$ ($1\,\text{kHz}$) | $1\,\text{ms}$ ($1\,\text{kHz}$) | 4 子步 RK4 积分（独立核验为 8 子步 Heun） |
| 标称运动约束 | $v_{\max}=0.80\,\text{m/s}$ | $a_{\max}=3.20\,\text{m/s}^2$ | $j_{\max}=45.0\,\text{m/s}^3$，标称 $u_{\max}=22.0\,\text{N}$ |

标称任务为双轴协同斜线点位运动 $\Delta x = 0.60\,\text{m}, \Delta y = 0.45\,\text{m}$（合成行程 $L = 0.75\,\text{m}$）；短行程工况 `S6` 为 $\Delta x = 0.096\,\text{m}, \Delta y = 0.072\,\text{m}$（$L = 0.12\,\text{m}$）。底层伺服采用电机侧编码器半闭环（前馈 + PID）——这也是工业现场最常见的无负载端光栅尺配置。

### 1.2 四种对照策略

- **策略 A（Trapezoidal）**：经典梯形速度规划 + 独立单轴前馈/PID；指令最短，但加减速切换处存在加速度阶跃（Jerk 违约）。
- **策略 B（Quintic）**：五次多项式 $C^2$ 光滑轨迹 + 独立单轴前馈/PID；同时满足 $v_{\max}, a_{\max}, j_{\max}$，但峰值利用率低、指令时长显著拉长。
- **策略 C（Jerk-Limited S-Curve）**：精确解析七段 S 曲线 + 独立单轴前馈/PID；兼顾高时间利用率与严格 Jerk 上限（参考 [Kröger 与 Wahl，2010](#/papers?kind=paper&target=pub-kroger-otg-2010)）。
- **策略 D（S-Curve + ZVD + CCC）**：在策略 C 的七段 S 曲线上叠加按标称主导模态（$f_{n,x}=8.5\,\text{Hz}, \zeta=0.03$）设计的三脉冲 ZVD 输入整形器（[Singer 与 Seering，1990](#/papers?kind=paper&target=pub-singer-seering-input-shaping-1990)；[Singhose，2009](#/papers?kind=paper&target=pub-singhose-command-shaping-review-2009)），并在双轴伺服环并联 Koren 法向交叉耦合轮廓控制器（[Koren，1980](#/papers?kind=paper&target=pub-koren-cross-coupled-1980)；[Koren 与 Lo，1991](#/papers?kind=paper&target=pub-koren-lo-variable-gain-ccc-1991)）。

### 1.3 严格区分三层评价指标

为避免把“指令看起来平滑”误认为“末端没有振动”，实验严格将指标拆分为三层：

1. **指令层**：指令总时长 $T_{\text{cmd}}$、峰值加加速度 $j_{\text{peak}}$、运动学约束违约项数；
2. **伺服跟踪与同步层**：负载侧 2D 均方根跟踪误差 $\text{RMSE}_{\text{track}}$、最大法向轮廓误差 $e_{c,\max}$、执行器饱和占比；
3. **机械振动与整定层**：指令结束后负载侧残余振动最大幅值 $A_{\text{res}}$、进入并稳定保持在目标点 $\pm 0.20\,\text{mm}$ 容差带内的**真实整定时间 $T_{\text{settle}}$**。

## 2. S1 标称工况实测对比（合成仿真结果）

| 策略 | $T_{\text{cmd}}$ (s) | $j_{\text{peak}}$ ($\text{m/s}^3$) | 约束违约 | 跟踪 RMS (mm) | 最大轮廓误差 $e_{c,\max}$ (mm) | 残余振动 $A_{\text{res}}$ (mm) | $0.20\,\text{mm}$ 整定时间 $T_{\text{settle}}$ (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **A: Trapezoidal** | 1.188 | 1200.0 | 1 | 0.70 | 0.247 | 1.000 | 1.277 |
| **B: Quintic** | 1.758 | 8.2 | 0 | 0.33 | 0.077 | 0.047 | 1.693 |
| **C: S-Curve** | 1.259 | 45.0 | 0 | 0.67 | 0.236 | 0.221 | 1.319 |
| **D: S-Curve+ZVD+CCC** | 1.376 | 34.8 | 0 | 0.58 | 0.196 | 0.121 | 1.310 |

从 S1 标称工况可以看到三个关键物理事实：

1. **限制 Jerk 是有效但不充分的**：相比梯形曲线 A，七段 S 曲线 C 消除了 Jerk 违约，将残余振动大幅压低 78%（$1.000 \to 0.221\,\text{mm}$），但仍略高于 $0.20\,\text{mm}$ 整定带，指令结束后还需额外等待 $60\,\text{ms}$ 才彻底停稳（$T_{\text{settle}}=1.319\,\text{s}$）。
2. **指令变长不等于真实节拍变慢**：策略 D 因 ZVD 整形引入了 $+117\,\text{ms}$ 的指令延迟（$T_{\text{cmd}}$ 从 $1.259\,\text{s}$ 增至 $1.376\,\text{s}$），但因为把残余振动进一步压低 45%（$0.221 \to 0.121\,\text{mm}$）并将轮廓误差从 $0.236\,\text{mm}$ 降至 $0.196\,\text{mm}$，其真实到达 $0.20\,\text{mm}$ 整定带的时间为 **$1.310\,\text{s}$**，反而比不整形的策略 C（$1.319\,\text{s}$）更快！
3. **五次多项式 B 并非实用最优**：虽然 B 拥有最低残振（$0.047\,\text{mm}$）与最低轮廓误差（$0.077\,\text{mm}$），但其有效整定时间高达 $1.693\,\text{s}$，比策略 D 慢了 **29.2%**，对产线节拍代价过大。

## 3. 六工况多维敏感性分析与“无万能策略”反例

为避免“只在标称点报喜”，实验进一步在 5 个严苛失配与边界工况下评估全部 4 种策略：

| 工况 | 策略 A (Trap) `vib / ec / Tset` | 策略 B (Quintic) `vib / ec / Tset` | 策略 C (S-Curve) `vib / ec / Tset` | 策略 D (S+ZVD+CCC) `vib / ec / Tset` | 工程结论与胜出边界 |
| --- | --- | --- | --- | --- | --- |
| **S1 标称** | 1.000mm / 0.247mm / 1.277s | 0.047mm / 0.077mm / 1.693s | 0.221mm / 0.236mm / 1.319s | **0.121mm / 0.196mm / 1.310s** | D 在零违约下兼顾最快整定与低振低轮廓误差 |
| **S2 频率 -15%** | 1.376mm / 0.387mm / 1.317s | 0.075mm / 0.107mm / 1.689s | 0.385mm / 0.356mm / 1.355s | **0.188mm / 0.285mm / 1.302s** | 结构刚度退化时 ZVD 鲁棒性凸显，D 比 C 快 53 ms |
| **S3 频率 +15%** | 0.758mm / 0.180mm / 1.212s | 0.032mm / 0.058mm / 1.696s | **0.143mm / 0.171mm / 1.252s** | 0.089mm / 0.145mm / 1.315s | **反例 1**：刚度偏高时 C 已低于 0.20mm 带，D 固定延时反而慢 63 ms |
| **S4 X 负载 +35%** | 2.384mm / 1.205mm / 1.387s | 0.169mm / 0.459mm / 1.754s | 1.257mm / 1.186mm / 1.422s | **0.196mm / 0.781mm / 1.368s** | 强惯量不对称下，D 残振降 **84%**、轮廓误差降 **34%** 且全场整定最快 |
| **S5 强饱和 7.2 N** | 1.608mm / 9.441mm / 1.989s (sat 19.9%) | **0.047mm / 0.077mm / 1.693s (sat 0%)** | 0.657mm / 7.876mm / 2.060s (sat 16.2%) | 0.245mm / 2.914mm / 2.179s (sat 12.4%) | **反例 2**：严重执行器饱和破坏线性叠加，保守降加速度的 B 反而全场最快最稳 |
| **S6 短行程 0.12 m** | 1.032mm / 0.323mm / 0.490s | 0.177mm / 0.167mm / 0.543s | 0.232mm / 0.265mm / 0.532s | **0.128mm / 0.204mm / 0.514s** | D 整定仍快于 B/C，但指令延时占比高达 25%（$0.583$ vs $0.465\,\text{s}$） |

### 关键工程选型法则（不存在唯一最优解）

1. **当结构刚度偏低或负载波动剧烈（S1 / S2 / S4）**：优先选用 **S-Curve + ZVD + CCC（策略 D）**，其残余振动抑制与轮廓误差收敛收益足以完全抵消整形延时。
2. **当机械结构刚性足够高、未整形残振已小于工艺允许整定带（S3）**：**不必盲目叠加 ZVD 输入整形**，直接用七段 S 曲线（策略 C）+ 轻度 CCC 可获得更优节拍。
3. **当系统逼近或进入执行器力矩强饱和区（S5）**：任何事后反馈（包括 CCC）和开环线性整形都无法弥补物理推力缺口——策略 D 虽把轮廓误差从 C 的 $7.876\,\text{mm}$ 压低了 63% 至 $2.914\,\text{mm}$，但仍远逊于未触发饱和的策略 B（$0.077\,\text{mm}, 1.693\,\text{s}$）。工程上应优先通过**轨迹动力学时间重缩放（TOPP）**降低加速度需求，使指令停留在执行器线性区内。
4. **当工艺对末端残振不敏感（如粗搬运允许 $>1\,\text{mm}$ 摆动）且极限追节拍（S6）**：简单梯形/高 Jerk S 曲线在纯时间上仍有优势，但必须承担齿轮箱高频冲击与寿命折损风险。

## 4. 独立复现与验证证据

本案例全部脚本与数据位于仓内 `docs/content/robotics-r10/case/`：

- 主仿真与绘图脚本：`simulate_multiaxis_motion.py`（4 子步 RK4，产出 `results_summary.json`、`results_summary.csv`、`nominal_timeseries.csv` 及两张 SVG 矢量对比图 `fig1_nominal_comparison.svg`、`fig2_sensitivity_tradeoff.svg`）；
- 独立重算核验：`verify_recompute.py`（采用独立的 8 子步 Heun/RK2 积分器从头重算 6 工况 × 4 策略 = 24 组实验，全部指标最大绝对偏差 `0.000`）；
- 单元测试与边界断言：`test_case_r10.py`（校验 ZVD 脉冲和为 1、全工况 S 曲线边界零违约、标称降振降轮廓误差，以及 S3/S5 非万能策略反例断言，4/4 PASS）。

## 相关文献与站内延伸

- [Kröger 与 Wahl，2010：在线轨迹生成（OTG）基础概念](#/papers?kind=paper&target=pub-kroger-otg-2010)
- [Singer 与 Seering，1990：预整形控制输入以抑制系统振动](#/papers?kind=paper&target=pub-singer-seering-input-shaping-1990)
- [Singhose，2009：柔性系统指令整形综述](#/papers?kind=paper&target=pub-singhose-command-shaping-review-2009)
- [Koren，1980：面向制造系统的双轴交叉耦合控制（CCC）](#/papers?kind=paper&target=pub-koren-cross-coupled-1980)
- [Koren 与 Lo，1991：变增益交叉耦合轮廓控制](#/papers?kind=paper&target=pub-koren-lo-variable-gain-ccc-1991)
- [Tomizuka，1987：零相位误差跟踪算法（ZPETC）](#/papers?kind=paper&target=pub-tomizuka-zpetc-1987)

继续学习：

- [[post:jerk-limited-online-trajectory-generation|Jerk-Limited 在线轨迹生成：七段 S 曲线与多轴时间同步]]
- [[post:multiaxis-synchronization-contour-error-control|多轴运动同步与轮廓误差控制：交叉耦合控制（CCC）工程分析]]
- [[post:robot-vibration-analysis-input-shaping|机器人结构振动分析与抑制：输入整形（ZV/ZVD/EI）与谐振阻尼]]
- [[post:industrial-servo-cascade-zpetc-dob|工业伺服级联三环整定、零相位误差跟踪与扰动观测器]]
- 关联 R4：[[post:robot-motion-planning-control-case|机器人运动规划与控制端到端案例]]；关联 R9：[[post:multi-equipment-production-logistics-scheduling-case|多设备协同生产物流调度综合案例]]
- 动手实验：[梯形/S 曲线轨迹实验室](#/lab/motion-profile) · [PID 控制实验室](#/lab/pid-control)
