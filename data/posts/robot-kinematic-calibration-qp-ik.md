# 机器人运动学标定、雅可比误差模型与约束微分运动学（QP-IK）

工业机器人出厂标称的重复定位精度通常可达 $\pm 0.02\text{--}0.05\,\text{mm}$，但绝对定位精度往往只有 $0.5\text{--}2.0\,\text{mm}$。在离线编程（OLP）、视觉引导装配、多机器人协同焊接或大行程龙门联动场景下，重复精度再高也无法弥补名义运动学参数与真实机械几何之间的系统偏差。同时，在线轨迹执行阶段，传统伪逆逆运动学在接近奇异位形、关节限位或速度边界时容易出现关节速度爆炸与非预期构型跳变。

本文承接 [[post:robot-lie-groups-se3-kinematics|李群 SE(3) 与机器人运动学]] 与 [[post:robot-inverse-kinematics-jacobian-singularity|逆运动学、雅可比与奇异性]]，聚焦工程落地中最关键的两个运动学闭环问题：**全几何参数运动学标定**与**带不等式约束的二次规划微分逆运动学（QP-IK）**。

## 1. 工程背景与误差来源分解

工业机械臂末端绝对位姿误差主要来自三层物理来源：

1. **几何参数误差（约占 75%–85%）**：连杆加工公差、减速器与编码器零位偏置（$\Delta \theta_i$）、相邻关节轴线不平行/不垂直误差，以及工具坐标系（TCP）安装误差。
2. **非几何柔性与热漂移误差（约占 10%–20%）**：谐波/RV 减速器扭转柔度、负载重力引起的连杆弹性变形、齿轮背隙以及连续运行后的热伸长。
3. **测量与同步误差（约占 5%）**：激光跟踪仪/视觉靶标噪声、采样时间戳不同步。

标准 D-H 参数在相邻两关节轴线近似平行（如 6R 工业臂的 2、3 轴）时存在**参数奇异性**：微小的平行度误差会导致公垂线交点跑向无穷远，使最小二乘辨识病态。为此，[Hayati 与 Mirmirani，1985](#/papers?kind=paper&target=pub-hayati-mirmirani-calibration-1985) 提出了引入绕 $y$ 轴微转角 $\beta_i$ 的改良 MDH（Hayati）模型，彻底消除平行轴标定奇异；[Hollerbach 与 Wampler，1996](#/papers?kind=paper&target=pub-hollerbach-wampler-calibration-1996) 进一步建立了完整的标定指数与可辨识性分类体系。

## 2. 几何误差线性化模型与可辨识性分析

设机器人的名义几何参数向量为 $\boldsymbol{\xi}_0 \in \mathbb{R}^{m}$，真实参数为 $\boldsymbol{\xi} = \boldsymbol{\xi}_0 + \Delta\boldsymbol{\xi}$。在构型 $\mathbf{q}_k \in \mathbb{R}^n$ 下，实测末端位置 $\mathbf{p}_k^{\text{meas}} \in \mathbb{R}^3$ 与名义正运动学计算值 $\mathbf{p}(\mathbf{q}_k, \boldsymbol{\xi}_0)$ 的残差可一阶线性化为：

$$\Delta \mathbf{p}_k = \mathbf{p}_k^{\text{meas}} - \mathbf{p}(\mathbf{q}_k, \boldsymbol{\xi}_0) \approx \mathbf{J}_{\xi}(\mathbf{q}_k, \boldsymbol{\xi}_0)\,\Delta\boldsymbol{\xi} + \boldsymbol{\varepsilon}_k$$

其中：
- $\mathbf{J}_{\xi}(\mathbf{q}_k, \boldsymbol{\xi}_0) = \frac{\partial \mathbf{p}}{\partial \boldsymbol{\xi}}\big|_{\boldsymbol{\xi}_0} \in \mathbb{R}^{3 \times m}$ 为构型 $\mathbf{q}_k$ 处关于几何参数的辨识雅可比矩阵；
- $\boldsymbol{\varepsilon}_k \in \mathbb{R}^3$ 为测量噪声与未建模柔性误差。

堆叠 $N$ 组采样构型得到 $\Delta\mathbf{P} = \boldsymbol{\Phi}\Delta\boldsymbol{\xi} + \mathbf{E}$。由于基座坐标系、末端靶标坐标系与连杆参数之间存在冗余自由度，$\boldsymbol{\Phi} \in \mathbb{R}^{3N \times m}$ 往往列不满秩。工程中必须对 $\boldsymbol{\Phi}$ 做奇异值分解（SVD）$\boldsymbol{\Phi} = \mathbf{U}\boldsymbol{\Sigma}\mathbf{V}^T$，剔除奇异值 $\sigma_j < \tau_{\text{svd}}$ 对应的不可辨识组合，或使用带正则项的 Levenberg-Marquardt（LM）迭代更新：

$$\Delta\boldsymbol{\xi}^{(t+1)} = \left(\boldsymbol{\Phi}^T \mathbf{W} \boldsymbol{\Phi} + \lambda \mathbf{I}\right)^{-1} \boldsymbol{\Phi}^T \mathbf{W} \Delta\mathbf{P}^{(t)}$$

衡量采样构型集优劣的核心指标是**观测指数（Observability Index）**，如 Borm-Menq 指数 $O_1 = \frac{(\sigma_1 \sigma_2 \cdots \sigma_r)^{1/r}}{\sqrt{N}}$ 或条件数倒数 $O_2 = \sigma_r / \sigma_1$。采样点若仅集中在单一局部工作空间，辨识矩阵条件数会急剧恶化，导致外推区域精度反而变差。

## 3. 阻尼最小二乘与约束微分运动学（QP-IK）

在实时控制周期（如 $1\,\text{ms}$ 或 $4\,\text{ms}$）内，机器人需要将任务空间期望速度 $\mathbf{v}_d \in \mathbb{R}^6$（含闭环位置反馈 $\mathbf{v}_d = \dot{\mathbf{x}}_d + \mathbf{K}_p \mathbf{e}_x$）映射为关节速度 $\dot{\mathbf{q}} \in \mathbb{R}^n$。

无约束伪逆 $\dot{\mathbf{q}} = \mathbf{J}^+ \mathbf{v}_d$ 在最小奇异值 $\sigma_{\min}(\mathbf{J}) \to 0$ 时会产生极大关节速度。[Chiaverini 等，1994](#/papers?kind=paper&target=pub-chiaverini-dls-ik-1994) 系统对比了阻尼最小二乘（DLS）方案：

$$\dot{\mathbf{q}} = \mathbf{J}^T \left(\mathbf{J}\mathbf{J}^T + \lambda^2 \mathbf{I}\right)^{-1} \mathbf{v}_d, \qquad \lambda^2(\sigma_{\min}) = \begin{cases} 0, & \sigma_{\min} \ge \epsilon \\ \lambda_{\max}^2 \left(1 - \left(\frac{\sigma_{\min}}{\epsilon}\right)^2\right), & \sigma_{\min} < \epsilon \end{cases}$$

然而 DLS 仍无法显式处理**关节位置硬限位、速度限位、加速度限位与避障半空间约束**。工业伺服控制中更通用的做法是将微分运动学写成凸二次规划（QP-IK）：

$$\min_{\dot{\mathbf{q}},\, \mathbf{s}} \;\; \frac{1}{2}\left\|\mathbf{W}_t\left(\mathbf{J}(\mathbf{q})\dot{\mathbf{q}} - \mathbf{v}_d\right)\right\|_2^2 + \frac{1}{2}\lambda^2 \|\dot{\mathbf{q}}\|_2^2 + \frac{1}{2}w_n \|\dot{\mathbf{q}} - \dot{\mathbf{q}}_{\text{null}}\|_2^2 + \frac{1}{2}w_s \|\mathbf{s}\|_2^2$$

受限于线性不等式：
- **速度与加速度边界**：$\max\left(\dot{\mathbf{q}}_{\min},\, \dot{\mathbf{q}}_{k-1} + \ddot{\mathbf{q}}_{\min}\Delta t\right) \le \dot{\mathbf{q}} \le \min\left(\dot{\mathbf{q}}_{\max},\, \dot{\mathbf{q}}_{k-1} + \ddot{\mathbf{q}}_{\max}\Delta t\right)$；
- **位置软/硬防撞边界（速度阻尼器）**：$\frac{\mathbf{q}_{\min} - \mathbf{q}}{\Delta t_h} \le \dot{\mathbf{q}} \le \frac{\mathbf{q}_{\max} - \mathbf{q}}{\Delta t_h}$，其中前瞻时间 $\Delta t_h \in [5\Delta t, 20\Delta t]$ 避免在限位处急停冲击；
- **任务松弛变量** $\mathbf{s}$：保证在极端约束冲突时 QP 始终可行，不因无解触发控制器宕机。

## 4. 可复现工程示例：2R 平面臂几何标定与条件数检验

下面用纯 Python 合成实验演示平面 2R 机械臂在连杆长度偏差 $(\Delta l_1, \Delta l_2)$ 与零位偏置 $(\Delta\theta_1, \Delta\theta_2)$ 下的高斯-牛顿/LM 标定过程，对比随机全域采样与局部聚集采样的可辨识性差异（数据为合成仿真，非真实设备测量）。

```python
import numpy as np

def fk_2r(q, params):
    l1, l2, dq1, dq2 = params
    t1 = q[:, 0] + dq1
    t12 = t1 + q[:, 1] + dq2
    x = l1 * np.cos(t1) + l2 * np.cos(t12)
    y = l1 * np.sin(t1) + l2 * np.sin(t12)
    return np.column_stack([x, y])

def jacobian_params_2r(q, params):
    l1, l2, dq1, dq2 = params
    t1 = q[:, 0] + dq1
    t12 = t1 + q[:, 1] + dq2
    n = len(q)
    J = np.zeros((2 * n, 4))
    # dx/d[l1, l2, dq1, dq2]
    J[0::2, 0] = np.cos(t1)
    J[0::2, 1] = np.cos(t12)
    J[0::2, 2] = -l1 * np.sin(t1) - l2 * np.sin(t12)
    J[0::2, 3] = -l2 * np.sin(t12)
    # dy/d[l1, l2, dq1, dq2]
    J[1::2, 0] = np.sin(t1)
    J[1::2, 1] = np.sin(t12)
    J[1::2, 2] = l1 * np.cos(t1) + l2 * np.cos(t12)
    J[1::2, 3] = l2 * np.cos(t12)
    return J

rng = np.random.default_rng(42)
nominal = np.array([0.500, 0.400, 0.0, 0.0])
true_p = np.array([0.5018, 0.3986, np.deg2rad(0.35), np.deg2rad(-0.42)])

# 全域充分激励采样 40 组构型
q_wide = np.column_stack([rng.uniform(-2.0, 2.0, 40), rng.uniform(0.3, 2.5, 40)])
p_meas = fk_2r(q_wide, true_p) + rng.normal(0.0, 3e-5, (40, 2))

est = nominal.copy()
for _ in range(8):
    err = (p_meas - fk_2r(q_wide, est)).reshape(-1)
    J = jacobian_params_2r(q_wide, est)
    dp = np.linalg.solve(J.T @ J + 1e-8 * np.eye(4), J.T @ err)
    est += dp

cond_wide = np.linalg.cond(jacobian_params_2r(q_wide, est))
before_rms = np.sqrt(np.mean(np.sum((p_meas - fk_2r(q_wide, nominal)) ** 2, axis=1))) * 1000
after_rms = np.sqrt(np.mean(np.sum((p_meas - fk_2r(q_wide, est)) ** 2, axis=1))) * 1000
print(f"cond={cond_wide:.2f}, RMS before={before_rms:.3f} mm -> after={after_rms:.4f} mm")
```

在实际工程标定验收中，必须划分**辨识集（Calibration Set）**与**独立验证集（Validation Set）**，避免过拟合局部测量噪声。

## 5. 局限性与失效条件

1. **纯几何标定无法消除负载引起的柔性漂移**：重载机械臂（如 $>50\,\text{kg}$）在不同臂展下的关节弹性下垂可达 $0.3\text{--}1.0\,\text{mm}$，需耦合关节柔度系数 $c_i$ 做刚柔联合标定，或配合外部视觉/激光闭环。
2. **QP-IK 的局部近视性**：单步微分 QP-IK 是贪心局部求解器，遇到全局构型翻转或非凸障碍物通道时可能陷入局部极小停滞，必须与上层全局路径规划或滚动时域 MPC 配合。
3. **数值病态与高频抖振**：若阻尼阈值 $\epsilon$ 设置过小，进入奇异边界时会触发关节速度阶跃；若 $\lambda_{\max}$ 过大，则会牺牲正常区域的路径跟踪精度。

## 相关文献与站内延伸

- [Hayati 与 Mirmirani，1985：消除平行轴奇异的机器人几何标定模型](#/papers?kind=paper&target=pub-hayati-mirmirani-calibration-1985)
- [Hollerbach 与 Wampler，1996：机器人运动学标定指数与分类体系](#/papers?kind=paper&target=pub-hollerbach-wampler-calibration-1996)
- [Chiaverini 等，1994：阻尼最小二乘逆运动学综述与奇异处理](#/papers?kind=paper&target=pub-chiaverini-dls-ik-1994)

继续学习：

- [[post:robot-dynamics-identification-friction-feedforward|机器人动力学参数辨识、摩擦建模与计算力矩前馈控制]]
- [[post:robot-lie-groups-se3-kinematics|李群 SE(3) 与机器人运动学]]
- [[post:robot-inverse-kinematics-jacobian-singularity|逆运动学、雅可比与奇异性]]
- 动手实验：[二连杆运动学实验室](#/lab/robot-2r)
