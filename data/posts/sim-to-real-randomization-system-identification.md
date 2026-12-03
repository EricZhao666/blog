# Sim-to-Real 的域随机化与系统辨识

[[post:sim-to-real-gap|Sim-to-Real 差距总览]]列出迁移方法。工程上先量化真实系统和仿真之间的差异，再让随机化覆盖剩余不确定性。相机、驱动和接触同时扰动虽然容易实现，但失败后无法判断该收窄哪个范围。

## 把执行链纳入动力学参数

状态方程可以写成 x_(t+1)=f(x_t,u_(t−d);θ)+w_t，观测 y_t=g(x_t;φ)+v_t。θ 包括质量、摩擦、刚度、阻尼、驱动器增益与时延 d；φ 包括相机、偏置、噪声和测量延迟。标定集用安全范围内的多段频率或速度激励，保持激励幅值、工况与控制器配置可追溯。准静态数据通常无法区分惯性和黏性阻尼，需增加不同频率或者负载条件。

一个单轴教学模型用 τ=J·q̈+b·q̇+k·q，观测回归矩阵 Φ=[q̈,q̇,q]∈R^(N×3)。目标是带正值约束的加权残差平方和。运动区间近水平且惯性等条件适用时才简化到这个方程；有重力、死区或库仑摩擦应增加相应项。直接两次差分 q 会放大噪声，优先使用标定过的速度、扭矩传感、积分形式或带相位控制的滤波。

```text
J(θ,d) = Σ_t || W^(1/2) · [y_t − y_hat_t(θ,d)] ||²
for d in physical_delay_candidates:
    fit θ with bounded least_squares on identification trajectories
    score on heldout trajectories (step response, residual autocorrelation)
choose delay and parameter region using heldout error and observability
```

检查 Φ 的奇异值和残差随频率的分布。参数不可辨识时，重设计激励或固定独立测得的参数。将跨负载/设备的估计差异作为参数区间依据。滚动仿真状态必须由相同初态出发，用多步预测另测误差，因为单步重置会隐藏累积偏差。

## 训练时随机化与上线核对

```text
episode_params   [N_env,D_param]   质量、摩擦、增益、设备间偏置
step_noise       [T,N_env,D_obs]   逐步噪声，含经验相关性
delay_queue      [N_env,D_delay,D_a]
policy_obs       [T,N_env,D_deploy]
privileged_obs   [T,N_env,D_priv]  仅训练时供 critic / teacher 使用
θ_e ~ calibrated_distribution
maximize E_{θ_e,trajectory}[Σ_t γ^t r_t]
```

把刚体惯性、物体材质和相机外参按 episode 固定，避免在一个 episode 每帧重抽惯性。模拟每帧感测噪声时考虑相关性、时钟漂移和丢帧突发。质量与惯性、摩擦和材料应按物理关系耦合。保留标称参数、单因素扰动、联合扰动三个验证组。若极端扰动看起来都成功，要检查任务成功判定是否能被穿透、摩擦或碰撞求解异常绕过。

[Tobin 等人的视觉域随机化](#/papers?kind=paper&target=pub-visual-domain-randomization-2017)研究通过合成外观扰动训练视觉定位，[Peng 等人的动力学随机化](#/papers?kind=paper&target=pub-dynamics-randomization-2017)面向机器人控制，二者对应不同扰动对象。[RMA](#/papers?kind=paper&target=pub-rma-2021)使用近期历史推断适应隐变量。当初始化历史不足、地面材料骤变或超出训练范围时，适应模块可能滞后。先看动作滞后、滑移率、接触峰值和保护触发，再对比各域成功分布。

最后对照标定、随机化、二者结合三个配置，固定同一策略架构和实机评测协议。低速、卸载隔离和受控工装逐步验证，保留人工接管与独立安全控制。可从 [MuJoCo](https://github.com/google-deepmind/mujoco)或 [Isaac Lab](https://github.com/isaac-sim/IsaacLab)构造仿真，与[产线数字孪生](#/project/digital-twin-line)对照参数版本。用[卡尔曼滤波实验室](#/lab/kalman-filter)比较传感噪声与错误动力学的创新表现，并参考[[post:robot-visual-grasping-ur5-system-design|R2 固定相机抓取]]的几何误差预算。
