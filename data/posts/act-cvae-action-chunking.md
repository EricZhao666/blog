# ACT 的 CVAE、动作分块与时序集成

[[post:action-generation-act-diffusion-flow|R1 动作生成总览]]给出 ACT 的定位。本篇从同一条示教建立训练张量，再追踪多个动作块如何落到同一个执行时刻。

## 动作块与变分目标

设相机编码得到 I∈R^(B×N×F)，本体关节 q∈R^(B×D_q)，监督动作块 A∈R^(B×H×D_a)。原 ACT 用训练期 Transformer 编码器从 q 与真实动作 A 推断风格后验。解码器以视觉、本体状态和风格 token 为条件，用 H 个位置查询并行产生动作。双臂和夹爪的动作下标、绝对/增量约定应该随 checkpoint 固化。

```text
q_φ(z | A,q) = Normal(μ, diag(exp(ℓ)))， μ,ℓ ∈ R^(B×D_z)
z = μ + exp(ℓ/2) ⊙ ε，ε ∼ Normal(0,I)
L_KL = ½·Σ_j [exp(ℓ_j) + μ_j² − 1 − ℓ_j]
L = masked_L1(A_hat, A) + β · mean(L_KL)
```

ELBO 将条件对数似然下界写成重构对数似然减去后验到先验的 KL 散度。固定尺度的 Laplace 解码器对应 L1，β 引入独立权衡。KL 先沿潜维求和、再沿批均值。重构项在有效时间与全部动作维上归约，报告两个项的数量级，否则 H 增大时掩码平均的变化会被误读为 β 变化。后验注意力也要屏蔽 padding，推理不输入示教块。原论文部署将 z 固定为零，主动对先验采样是一个另需验证的变体。

```text
# 伪代码。A_pad 只表示缺失标签，mask=False 代表无效。
mu, logvar ← posterior(q, A_pad, mask)
z ← reparameterize(mu, logvar)
pred ← decoder(encode_cameras(images), q, z, H queries)
loss ← valid_l1(pred, A_pad, mask) + beta * kl(mu, logvar)
```

## 为每个执行时刻索引重叠预测

假设第 s 步查询的块 P_s 覆盖绝对步 s 到 s+H−1。执行步骤 t 收集所有有效的 P_s[t−s]，按生成顺序排列后计算归一权重。原 ACT 以候选从旧到新的序号 j 赋 exp(−m·j)，m 正时偏向旧预测。若工程上改用 exp(−m·(t−s))，则偏好新预测，必须单列消融。用显式布尔有效位保留物理值恰好为零的动作。

```text
valid = [(s, block[t-s]) for s, block in ordered_chunks
         if 0 <= t-s < H and block_valid[s, t-s]]
weights = softmax([-m*j for j in range(len(valid))])
a_t = weighted_sum(weights, [action for s, action in valid])
```

例如 s=8、9、10 的块对 t=10 的候选分别为 0.28、0.29、0.35，m=ln(2) 时权重为 4:2:1，加权值为 0.292857。错误地混合各块第零项会引入时间偏差。角度要防跨 ±π，二值夹爪可选最近稳定命令或用滞回状态机。对使用相对位姿的块，应先变换到同一参考系再比较。旧计划过于惯性会影响纠偏，接管后清空计划再重新锚定。

## 消融和故障决策

- 同一模型先做每 H 步查询与每步查询的对照，再开启时序集成。分别记录每步查询成本、接触前速度跳变与物体移动后的反应延迟。
- 后验 KL 接近零且不同 z 的重构一致时，检查编码器是否被掩码完全覆盖、β 是否太大以及任务是否实际只有单一风格。分别测训练后验重构与 z=0 的验证性能。
- 长块后半段动作总趋零时，按 k 统计有效样本与误差。短示教造成尾部稀少，需修改取样与掩码。用 [运动轨迹实验室](#/lab/motion-profile) 比较目标轨迹的速度与加速度约束。
- ACT 与扩散比较时固定观察窗、动作 H、执行 K 和控制频率，单独报告采样耗时。BiKC 使用关键姿态引导的一致性策略，适合对照关键姿态切分；它是不同的生成方案。

原始 [ACT/ALOHA 论文](#/papers?kind=paper&target=pub-act-aloha-2023)、[ACT 官方实现](https://github.com/tonyzhaozh/act)、[Mobile ALOHA](#/papers?kind=paper&target=pub-mobile-aloha-2024)与 [BiKC](#/papers?kind=paper&target=paper-14)提供对照。采集和部署分别见[[post:robot-teleoperation-demonstration-pipeline|示教工程]]和[[post:robot-policy-inference-deployment|队列与时序部署]]。
