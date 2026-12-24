# 机器人动力学参数辨识、摩擦建模与计算力矩前馈控制

纯反馈 PID 控制必须等待跟踪误差出现后才能产生纠正力矩，在高速、变负载或大惯量耦合的工业机械臂上，滞后跟踪误差与低速爬行（Stick-Slip）难以仅靠调高反馈增益消除——高增益会直接激发减速器与连杆的结构谐振。工程上突破这一瓶颈的核心手段是**基于辨识动力学与摩擦模型的前馈力矩补偿（Computed Torque / Inverse Dynamics Feedforward）**。

本文承接 [[post:robot-rigid-body-dynamics-algorithms|刚体动力学算法]]，重点讨论最小惯性参数集辨识、非线性摩擦（Stribeck / LuGre）建模以及前馈-反馈解耦架构的工程实现与失效边界。

## 1. 刚体动力学线性化与最小惯性参数集

$n$ 自由度串联机械臂的拉格朗日动力学方程为：

$$\mathbf{M}(\mathbf{q})\ddot{\mathbf{q}} + \mathbf{C}(\mathbf{q}, \dot{\mathbf{q}})\dot{\mathbf{q}} + \mathbf{g}(\mathbf{q}) + \boldsymbol{\tau}_f(\dot{\mathbf{q}}, \mathbf{z}) = \boldsymbol{\tau}$$

其中：
- $\mathbf{M}(\mathbf{q}) \in \mathbb{R}^{n\times n}$ 为对称正定惯性矩阵；
- $\mathbf{C}(\mathbf{q},\dot{\mathbf{q}})\dot{\mathbf{q}}$ 为科里奥利力与离心力项；
- $\mathbf{g}(\mathbf{q})$ 为重力矩项；
- $\boldsymbol{\tau}_f$ 为关节减速器与轴承摩擦阻力矩。

虽然每个刚体有 10 个标准惯性参数（质量、一阶矩 3 个、惯性张量 6 个），但刚体动力学关于惯性参数向量 $\boldsymbol{\pi}$ 是**严格线性**的：

$$\boldsymbol{\tau}_{\text{rb}} = \mathbf{Y}(\mathbf{q}, \dot{\mathbf{q}}, \ddot{\mathbf{q}})\,\boldsymbol{\pi}$$

由于运动学约束，许多连杆惯性参数无法独立激励或与相邻连杆线性相关。[Gautier 与 Khalil，1990](#/papers?kind=paper&target=pub-gautier-khalil-inertial-params-1990) 提出了直接计算**最小惯性参数集（Base Inertial Parameters, $\boldsymbol{\pi}_b$）**的解析与数值 QR 分解方法，将回归方程缩减为满秩形式 $\boldsymbol{\tau} = \mathbf{Y}_b(\mathbf{q},\dot{\mathbf{q}},\ddot{\mathbf{q}})\boldsymbol{\pi}_b$。

### 激励轨迹设计与物理一致性约束

辨识精度高度依赖激励轨迹的持续激励性。工业标准做法是设计有限项傅里叶级数周期轨迹：

$$q_i(t) = q_{i,0} + \sum_{l=1}^{L}\left[\frac{a_{i,l}}{\omega_f l}\sin(\omega_f l t) - \frac{b_{i,l}}{\omega_f l}\cos(\omega_f l t)\right]$$

通过非线性优化最小化观测矩阵条件数 $\kappa(\mathbf{W}_b)$，同时满足关节位置、速度、加速度与自碰撞约束。周期轨迹允许在频域进行**零相位低通滤波与精确解析求导**，避免对编码器信号直接数值微分放大高频噪声。此外，直接最小二乘估计可能违背物理正定性（例如估计出负质量或非正定惯性张量），现代辨识常结合线性矩阵不等式（LMI）约束保证辨识出的 $\hat{\mathbf{M}}(\mathbf{q}) \succ 0$。

## 2. 工业关节摩擦建模：从 Stribeck 到 LuGre

减速器摩擦在低速换向区可占总驱动力矩的 30%–60%，是引起“象限突起（Quadrant Glitch）”与低速爬行的主因。[Armstrong-Hélouvry 等，1994](#/papers?kind=paper&target=pub-armstrong-friction-survey-1994) 系统综述了摩擦机理与补偿方法，指出静摩擦向动摩擦过渡的负斜率区（Stribeck 效应）会产生极限环振荡：

$$\tau_{f,\text{static}}(\dot{q}) = \left[f_c + (f_s - f_c)\exp\!\left(-\left|\frac{\dot{q}}{v_s}\right|^{\delta_s}\right)\right]\operatorname{sgn}(\dot{q}) + f_v \dot{q}$$

静态模型在 $\dot{q} = 0$ 处存在不连续跳变，无法描述预滑移刚度与摩擦滞后。[Canudas de Wit 等，1995](#/papers?kind=paper&target=pub-canudas-lugre-friction-1995) 提出的 **LuGre 动态摩擦模型** 用平均鬃毛挠度状态 $z$ 连续刻画预滑移与滑动过渡：

$$\dot{z} = \dot{q} - \frac{\sigma_0 |\dot{q}|}{g(\dot{q})} z, \qquad \tau_f = \sigma_0 z + \sigma_1 \dot{z} + f_v \dot{q}$$

其中 $\sigma_0$ 为微位移刚度，$\sigma_1$ 为阻尼系数，$g(\dot{q}) = f_c + (f_s - f_c)e^{-(\dot{q}/v_s)^2}$。在低速高精度定位与力控示教（拖动示教）中，引入 LuGre 观测器或光滑双曲正切前馈补偿能显著减轻换向死区。

## 3. 计算力矩控制（CTC）与前馈-反馈解耦

工业伺服通常采用两种动力学补偿结构：

1. **计算力矩控制（Computed Torque Control）**：在非线性闭环中实时以当前状态 $\mathbf{q}$ 计算 $\hat{\mathbf{M}}(\mathbf{q})$：
   $$\boldsymbol{\tau} = \hat{\mathbf{M}}(\mathbf{q})\left(\ddot{\mathbf{q}}_d + \mathbf{K}_d \dot{\mathbf{e}} + \mathbf{K}_p \mathbf{e}\right) + \hat{\mathbf{C}}(\mathbf{q},\dot{\mathbf{q}})\dot{\mathbf{q}} + \hat{\mathbf{g}}(\mathbf{q}) + \hat{\boldsymbol{\tau}}_f(\dot{\mathbf{q}})$$
2. **指令前馈控制（Desired-State Feedforward）**：直接用平滑的期望轨迹 $(\mathbf{q}_d, \dot{\mathbf{q}}_d, \ddot{\mathbf{q}}_d)$ 计算名义前馈力矩 $\boldsymbol{\tau}_{\text{ff}} = \hat{\mathbf{M}}(\mathbf{q}_d)\ddot{\mathbf{q}}_d + \hat{\mathbf{C}}(\mathbf{q}_d,\dot{\mathbf{q}}_d)\dot{\mathbf{q}}_d + \hat{\mathbf{g}}(\mathbf{q}_d) + \hat{\boldsymbol{\tau}}_f(\dot{\mathbf{q}}_d)$，再叠加固定或增益调度的反馈 PD/PID 力矩。

在高速工业控制器中，**指令前馈**往往比直接状态计算力矩更稳健，因为期望速度 $\dot{\mathbf{q}}_d$ 与加速度 $\ddot{\mathbf{q}}_d$ 无传感器噪声，不会把编码器量化噪声通过 $\hat{\mathbf{M}}$ 与 $\hat{\mathbf{C}}$ 反馈回力矩环。

## 4. 可复现示例：单关节重力-惯量-库伦/粘性摩擦最小二乘辨识

以下合成实验演示单连杆旋转关节在傅里叶激励轨迹下的动力学与摩擦联合辨识（数据为合成仿真，不含真实机械臂测量值）：

```python
import numpy as np

rng = np.random.default_rng(7)
t = np.linspace(0, 6.0, 6001)
wf = 2 * np.pi / 6.0
# 多谐波周期激励轨迹（解析求导无噪声）
q = 0.6 * np.sin(wf * t) - 0.25 * np.cos(2 * wf * t) + 0.15 * np.sin(3 * wf * t)
dq = 0.6 * wf * np.cos(wf * t) + 0.50 * wf * np.sin(2 * wf * t) + 0.45 * wf * np.cos(3 * wf * t)
ddq = -0.6 * wf**2 * np.sin(wf * t) + 1.00 * wf**2 * np.cos(2 * wf * t) - 1.35 * wf**2 * np.sin(3 * wf * t)

# 真实参数: [J, mgl, fc, fv]
theta_true = np.array([0.42, 3.85, 1.15, 0.32])
Phi = np.column_stack([ddq, np.cos(q), np.tanh(dq / 0.03), dq])
tau_meas = Phi @ theta_true + rng.normal(0.0, 0.08, size=len(t))

theta_hat, *_ = np.linalg.lstsq(Phi, tau_meas, rcond=None)
rel_err = np.abs(theta_hat - theta_true) / theta_true * 100.0
print("True:", np.round(theta_true, 4))
print("Est :", np.round(theta_hat, 4))
print("RelErr (%):", np.round(rel_err, 3))
```

## 5. 工程局限性与失效条件

1. **负载变化与工具切换**：若末端抓手夹取未知质量工件，名义 $\hat{\mathbf{M}}$ 与 $\hat{\mathbf{g}}$ 失配会导致前馈过补或欠补，需配合在线负载辨识或 [[post:industrial-servo-cascade-zpetc-dob|扰动观测器（DOB）]] 吸收残余模型误差。
2. **摩擦随温度与润滑状态漂移**：冷机启动与连续运行 4 小时后的减速器油脂粘度变化可使粘性摩擦系数漂移 30%–50%，过度补偿库伦摩擦会在零速附近引发持续高频抖振。
3. **柔性关节未建模效应**：刚体假设在轻量化协作臂与长悬臂结构上会在谐振频段失效，需要进入 [[post:robot-vibration-analysis-input-shaping|结构振动分析与输入整形]] 联合治理。

## 相关文献与站内延伸

- [Gautier 与 Khalil，1990：串联机器人最小惯性参数集直接计算方法](#/papers?kind=paper&target=pub-gautier-khalil-inertial-params-1990)
- [Armstrong-Hélouvry 等，1994：摩擦模型、分析工具与补偿方法综述](#/papers?kind=paper&target=pub-armstrong-friction-survey-1994)
- [Canudas de Wit 等，1995：LuGre 动态摩擦模型与控制](#/papers?kind=paper&target=pub-canudas-lugre-friction-1995)

继续学习：

- [[post:robot-kinematic-calibration-qp-ik|机器人运动学标定、雅可比误差模型与约束微分运动学（QP-IK）]]
- [[post:industrial-servo-cascade-zpetc-dob|工业伺服级联三环整定、零相位误差跟踪与扰动观测器]]
- [[post:robot-rigid-body-dynamics-algorithms|刚体动力学算法]]
- 关联 R7：[[post:industrial-process-system-identification-dynamic-modeling|工业过程系统辨识与动态建模]]
