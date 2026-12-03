# ACT、Diffusion Policy与Flow Matching动作生成原理

为什么机器人模仿学习不能直接用一个普通 MLP 或 ResNet 回归下一帧的关节角？因为真实机器人操作同时存在两个顽疾：**复合误差（Compounding Errors）**与**多模态动作分布（Multimodal Action Distributions）**。围绕这两个核心问题，现代机器人策略与 VLA 的动作生成演进出了三种基石方法：**ACT**、**Diffusion Policy** 与 **Flow Matching**。

## 1. 研究背景与问题定义

### 1.1 为什么确定性单步行为克隆（BC）会失败

1. **复合误差（Covariate Shift）**：单步预测 `π(a_t | o_t)` 每步微小的预测偏差会不断把机器人推向示教分布之外，误差随时间步超线性放大。
2. **多模态平均灾难（Mode Averaging）**：假设人类示教面对障碍物时，一半样本从左侧绕行、一半样本从右侧绕行。如果使用确定性 L2 均方误差直接回归单峰输出 `μ(o_t)`，网络的最优解会指向左右均值——**直接撞上正前方的障碍物**！

### 1.2 核心破局思路：Action Chunking + 生成式分布建模

记当前视觉与本体观测为 `o_t`，未来长度 `H` 的连续动作块为 `A_t = (a_t, a_{t+1}, ..., a_{t+H-1}) ∈ R^(H × d)`。
- **Action Chunking（动作分块）**：每次预测整段长度为 `H` 的动作序列而非单步，等效把长序列决策的有效视界缩短为 `T / H`，并天然提升时序一致性；
- **条件生成模型**：学习条件概率分布 `p(A_t | o_t)` 而非单点均值，从而无损表征多条合法操作轨迹。

## 2. ACT（Action Chunking with Transformers）

[ACT / ALOHA](#/papers?kind=paper&target=pub-act-aloha-2023)（Zhao et al., RSS 2023, `arXiv:2304.13705`）专为双臂精细操作（如插线、装电池、撕胶带）设计，采用 **条件变分自编码器（CVAE）+ Transformer** 结构：

### 2.1 训练与推理结构

- **训练期（CVAE 编码器 + 解码器）**：引入风格隐变量 `z ~ q_φ(z | A_t, q_t)`，由一个仅在训练期使用的 Transformer Encoder 从当前本体状态与真实未来动作块中提取人类操作“风格编码 `z`”；Transformer Decoder 再以图像特征、本体状态 `q_t` 与 `z` 为条件重构动作块 `Â_t`。损失函数为重构 L1 损失 + KL 散度正则：

```text
L_ACT = || A_t - Â_t ||_1 + β · D_KL( q_φ(z | A_t, q_t) || N(0, I) )
```

采用 **L1 损失** 而非 L2 损失可提高精细接触边界的定位锐度。推理时直接令先验均值 `z = 0`，实现单次前向快速确定性解码。

- **时间集成（Temporal Ensembling）**：每一步都重新预测未来 `H` 步动作块；于是时刻 `t` 的最终执行命令可以由历史最近 `H` 次预测对时刻 `t` 的输出做指数加权平均：

```text
a_t^{exec} = Σ_i w_i · Â_{t-i}[i],   其中 w_i = exp(-m · i) / Σ_j exp(-m · j)
```

这种重叠平滑机制显著消除了动作块切换边界的抖动，但在多模态剧烈切换时需谨慎调节衰减系数 `m`（`m` 过小会再度引发跨模态平均）。

## 3. Diffusion Policy：动作空间条件去噪扩散

[Diffusion Policy](#/papers?kind=paper&target=pub-diffusion-policy-2023)（Chi et al., RSS 2023, `arXiv:2303.04137`）将图像生成领域的 DDPM 引入机器人连续动作序列生成，通过**滚动时域控制（Receding Horizon Control）**执行：`H_o` 步观测历史 → 预测 `H_p` 步动作块 → 执行其中 `H_a` 步（`H_a <= H_p`）后重新观测重规划。

### 3.1 数学表达：DDPM 逆向 Langevin 梯度去噪

前向加噪过程将真实动作块 `A_t^0` 逐步注入高斯噪声至 `A_t^K ~ N(0, I)`；神经网络 `ε_θ(A_t^k, o_t, k)` 预测第 `k` 步注入的噪声（等价于估计条件对数密度得分函数 `∇_A log p(A | o_t)`）：

```text
训练损失：L_Diff = E_{k, A^0, ε} [ || ε - ε_θ( √(ᾱ_k) A^0 + √(1 - ᾱ_k) ε, o_t, k ) ||² ]

推理采样（DDPM 迭代更新）：
A_t^{k-1} = α_k · ( A_t^k - γ_k · ε_θ(A_t^k, o_t, k) ) + σ_k · z,   z ~ N(0, I)
```

相比基于隐变量离散化或混合高斯密度网络（GMM），能量场/得分匹配能够自然表达任意复杂的非凸多模态流形（如左手拿或右手拿、顺时针或逆时针拧盖），且训练极其稳定。

## 4. Flow Matching：从弯曲扩散路径到直线常微分流

DDPM/DDIM 通常需要 10–100 步迭代采样，对于需要 20–50 Hz 控制频率的灵巧机器人仍是负担。物理智能体（Physical Intelligence）的 **[π₀](#/papers?kind=paper&target=pub-pi0-2024)**、**[SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025)** 与 NVIDIA **[GR00T N1/N1.7](#/papers?kind=paper&target=pub-groot-n1-2025)** 等新一代 VLA 普遍从 DDPM 转向 **条件流匹配（Conditional Flow Matching, CFM）**。

### 4.1 核心数学推导：最优传输直线速度场

Flow Matching 不再模拟随机扩散 SDE，而是直接构造从标准高斯噪声 `A^0 ~ N(0, I)` 到真实动作块 `A^1`（注：文献中时间 `τ ∈ [0, 1]` 方向记号略有差异，这里取 `τ=0` 为噪声、`τ=1` 为真实动作，也可反向定义）之间的**线性插值路径**：

```text
线性插值状态：A^τ = τ · A^1 + (1 - τ) · A^0,   τ ∈ [0, 1]
目标条件速度场：u(A^τ | A^1, A^0) = dA^τ / dτ = A^1 - A^0

条件流匹配训练损失：
L_CFM(θ) = E_{τ, A^0, A^1} [ || v_θ(A^τ, o_t, τ) - (A^1 - A^0) ||² ]
```

### 4.2 为什么 Flow Matching 在推理期更快

由于条件插值轨迹是直线，学习到的边际向量场 `v_θ` 曲率远小于传统方差保留扩散（VP-SDE），推理时只需用简单欧拉积分（Euler Integration）或中点法跑 **`5–10` 步 ODE** 即可生成高精度连续动作块：

```text
初始化 A^{τ=0} ~ N(0, I)
for step in range(N):    # 例如 N = 10, Δτ = 0.1
    A <- A + Δτ · v_θ(A, o_t, τ)
    τ <- τ + Δτ
```

## 5. 三大动作生成范式对比与架构示意

```text
ACT (CVAE):        (o_t, z=0) ──────────────────────────► [1步 Transformer 解码] ──► Â_{t:t+H}

Diffusion Policy:  A^K ~ N(0,I) ─► [去噪步 K..1: ε_θ] ───► (随机/确定DDIM采样) ──► Â_{t:t+H}

Flow Matching:     A^0 ~ N(0,I) ─► [ODE直线积分 5~10步: v_θ] ───────────────────► Â_{t:t+H}
```

| 对比维度 | ACT (`2304.13705`) | Diffusion Policy (`2303.04137`) | Flow Matching (`2410.24164` 等) |
| --- | --- | --- | --- |
| **概率建模机制** | CVAE（高斯隐变量 `z`） | DDPM / DDIM 分数去噪 | 连续正规化流 / 直线速度场回归 |
| **多模态表征能力** | 推理置 `z=0` 偏单峰中心模态 | 强（任意多模态几何分布） | 强（任意多模态连续分布） |
| **典型采样步数** | 1 步（极快） | 10–100 步（DDIM 可降至 ~10–15 步） | 5–10 步欧拉积分 |
| **训练数据规模适应性** | 擅长数十至数百条精细单任务示教 | 中等至大规模多任务 | 极易扩展至十亿级 VLA 跨本体预训练 |
| **代表模型** | ALOHA, Mobile ALOHA | Diffusion Policy (CNN/Transformer) | π₀, π₀.₅, π₀.₇, GR00T N1/N1.7, SmolVLA |

## 6. 概念算法流程伪代码（未运行）

```python
# 概念示例伪代码（未运行）：条件流匹配（CFM）训练与欧拉推理
def cfm_training_loss(model, obs, real_action_chunk):
    # tau=0 噪声, tau=1 真实动作块（也可以反向定义 tau=1 噪声 -> 0 动作）
    tau = sample_uniform_or_beta(batch_size, low=0.0, high=1.0)
    noise = randn_like(real_action_chunk)
    interpolated = tau * real_action_chunk + (1.0 - tau) * noise
    target_velocity = real_action_chunk - noise
    pred_velocity = model.predict_velocity(interpolated, obs, tau)
    return mean_squared_error(pred_velocity, target_velocity)

def cfm_euler_inference(model, obs, chunk_shape, num_steps=10):
    x = randn(chunk_shape)
    dt = 1.0 / num_steps
    for k in range(num_steps):
        tau = k * dt
        x = x + dt * model.predict_velocity(x, obs, tau)
    return x
```

## 7. 工程适用条件、真实局限与风险

1. **Action Horizon 过长的盲目开环风险**：一次预测并连续执行过长的动作块（如 `H_a = 30` 步不更新视觉观测）会在动态物体移动、人为干扰或抓取打滑时表现迟钝；需结合**异步重规划**或缩短执行窗 `H_a`。
2. **高频动作抖动与平滑滤波**：未加平滑的独立 chunk 拼接会在块边界产生加速度跳变，损坏减速器或引起末端震颤，实际下发伺服前需经过 S 曲线/低通平滑或动作块重叠融合（参考 [梯形与七段 S 曲线运动规划实验室](#/lab/motion-profile) 与 [[post:arm-trajectory-planning|机械臂轨迹规划简述]]）。
3. **采样随机性带来复现测试波动**：随机初始噪声 `A^0` 会导致相同画面下采样出不同合法路径，给工业产线节拍一致性与异常审计带来挑战。
4. **安全控制边界**：生成式动作序列必须由独立的底层关节限位、速度/加速度限制及安全急停控制器兜底，不得直接驱动无保护工业机械臂。

## 8. 与已有知识内容的关系

- 上游演化：[[post:vla-evolution-rt1-to-pi07|VLA 模型技术演进]] 与 [[post:vla-architecture-vision-llm-action-head|VLA 架构解析]]。
- 运动控制下游衔接：[[post:arm-trajectory-planning|机械臂轨迹规划简述]]、[[post:force-compliance-control|机械臂力控与柔顺控制]] 与 [运动轨迹规划实验室](#/lab/motion-profile)。
- 课程与抓取衔接：[[post:robot-grasping-survey|机械臂抓取技术综述]]。

## 9. 参考文献与原始链接

1. Zhao T. Z., Kumar V., Levine S., Finn C. *Learning Fine-Grained Bimanual Manipulation with Low-Cost Hardware* (ACT/ALOHA). RSS 2023. [arXiv:2304.13705](https://arxiv.org/abs/2304.13705) | [站内论文条目](#/papers?kind=paper&target=pub-act-aloha-2023) | [GitHub](https://github.com/tonyzhaozh/act)
2. Chi C., Feng S., Du Y., et al. *Diffusion Policy: Visuomotor Policy Learning via Action Diffusion*. RSS 2023 / IJRR. [arXiv:2303.04137](https://arxiv.org/abs/2303.04137) | [站内论文条目](#/papers?kind=paper&target=pub-diffusion-policy-2023) | [GitHub](https://github.com/real-stanford/diffusion_policy)
3. Black K., Brown N., Driess D., et al. *π₀: A Vision-Language-Action Flow Model for General Robot Control*. 2024. [arXiv:2410.24164](https://arxiv.org/abs/2410.24164) | [站内论文条目](#/papers?kind=paper&target=pub-pi0-2024)
4. Lipman Y., Chen R. T. Q., Ben-Hamu H., Nickel M., Le M. *Flow Matching for Generative Modeling*. ICLR 2023.

展开动作头实现时，可分别对照[[post:act-cvae-action-chunking|ACT 掩码与时序索引]]、[[post:diffusion-policy-training|扩散训练和 scheduler]]及[[post:flow-matching-robot-actions|向量场与 ODE 数值检查]]。
