# World Model、World-Action Model与具身智能

反应式 VLA 模型（如早期 RT-2、OpenVLA）的核心范式是“当前观测 + 语言指令 → 直接输出动作”，缺乏对物理世界演化规律的显式推演：机械臂推倒水杯后液体会洒、布料折叠后局部会自遮挡、未接触前无法直接“脑补”物体背面几何与力学响应。

为了补足这一缺失，具身智能在 2024–2026 年形成了两条汇流主线：一条是以潜在动力学预测为核心的 **World Model（世界模型）**，另一条则是将大规模视频扩散先验与策略生成统一于同一模型的 **World-Action Model（WAM）**。

## 1. 研究背景与问题定义

### 1.1 从反应式策略到“预测未来再行动”

设环境状态（或潜在表征）为 `s_t`、高维观测为 `o_t`、动作块为 `a_{t:t+H}`、任务指令为 `l`。传统行为克隆（BC）直接拟合条件映射 `π(a_{t:t+H} | o_t, l)`，只受动作标签稀疏梯度监督；而真实机器人示教数据远少于互联网视频中蕴含的物理交互规律。

**世界模型（World Model）**将核心学习目标转化为**转移建模**：

```text
潜在/像素状态预测：p(o_{t+1:t+K} | o_{<=t}, a_{t:t+K})   或   p(z_{t+1} | z_t, a_t)
```

当模型既能预测“如果我做这个动作，世界会变成什么样”，又能据此生成或筛选控制动作时，就构成了 **World-Action Model（WAM）**。

## 2. 技术路线演化：三类具身世界模型架构

### 2.1 潜在动力学世界模型（Latent World Models + MPC / RL）

以 Dreamer 系列、TD-MPC2 以及足式地形去噪世界模型（如站内论文 [Advancing Humanoid Locomotion with Denoising World Model Learning](#/papers?kind=paper&target=paper-7)）为代表：
- 在紧凑潜在空间 `z_t = E(o_t)` 内预测下一状态 `z_{t+1}` 与奖励 `r_t`，避免像素重建冗余；
- 在推理或训练期通过模型预测控制（MPC）或策略蒸馏在“想象轨迹（Imagination Rollouts）”中优化动作，显著降低真机试错成本。

### 2.2 分离式视频生成引导（Video Subgoal + 逆动力学/VLA）

先利用图像/视频扩散模型生成未来关键子目标帧（Subgoal Image）或参考视频，再由低层策略或逆动力学模型（IDM）追踪到达该目标。这一思路在物理智能体（Physical Intelligence）的 [π₀.₇](#/papers?kind=paper&target=pub-pi07-2026) 中也有体现：模型将**世界模型生成的子目标图像**作为运行时多模态条件上下文输入给主 VLA 策略，提升长程任务的可引导性。

### 2.3 统一 World-Action Model（联合视频-动作扩散，WAM）

以 NVIDIA GEAR 团队于 2026 年 2 月发表的 **[DreamZero](#/papers?kind=paper&target=pub-dreamzero-2026)**（*World Action Models are Zero-shot Policies*, `arXiv:2602.15922`）为代表，代表了 2026 年最受关注的新范式：

- **核心思想**：直接建立在预训练视频扩散模型骨干（14B 自回归视频扩散架构）之上，将**未来视频帧 `O^+`** 与 **连续机器人动作序列 `A`** 放入同一个联合去噪扩散/流匹配序列中协同生成。
- **为什么联合建模比纯 VLA 更强**：
  1. 预训练视频模型已经从海量真实视频中习得物体刚体运动、重力、遮挡与物理因果；
  2. 联合预测迫使表征必须编码场景的物理动态一致性，而不是过拟合训练数据里的静态背景捷径；
  3. 支持从**纯视频（无动作标签的人类或跨本体视频）**中进行迁移与少样本微调。
- **工程加速**：通过自回归 KV-cache 与扩散采样步数压缩（少步去噪/一致性加速），DreamZero 论文报告可在真实硬件闭环控制中达到约 **7 Hz** 的实时推理频率（特定 GPU 集群配置下）。

```text
传统反应式 VLA:
  (o_t, 指令) ──► [VLM 骨干 + Action Head] ──► 动作块 a_{t:t+H}

分离式 Subgoal 引导:
  (o_t, 指令) ──► [视频/世界模型] ──► 子目标图 o_{t+Δ} ──► [VLA/IDM] ──► a_{t:t+H}

统一 World-Action Model (如 DreamZero):
  (历史帧 o_{<=t}, 指令) ──► [自回归视频-动作联合扩散骨干]
                              ├──► 预测未来视频帧 o_{t+1:t+K} (物理动态监督)
                              └──► 同步去噪生成连续动作 a_{t:t+K} (闭环控制)
```

## 3. 前沿延伸：长短期记忆与人类视频数据缩放

### 3.1 从马尔可夫到非马尔可夫：VLA 的长短期记忆

在长程多步骤操作（如“打开抽屉→放入物体→关闭抽屉→擦桌面”）中，单帧局部画面往往无法判断“抽屉里刚才是否已经放过东西”，即任务具有**非马尔可夫（Non-Markovian）**特性。若简单拼接几十帧历史图像，视觉 token 数量会线性暴涨，破坏实时频率。

2025–2026 年的记忆增强工作（如 ICLR 2026 收录的 **[MemoryVLA](#/papers?kind=paper&target=pub-memoryvla-2025)**，`arXiv:2508.19236`）提出了**“认知-记忆-动作（Cognition-Memory-Action）”**双层记忆架构：
- **短期工作记忆（Working Memory）**：缓存近期高分辨率感知与本体状态，保证毫秒级精细控制；
- **长期感知-认知记忆库（Perceptual-Cognitive Memory Bank）**：对历史关键事件与认知特征做压缩、检索与合并去重，在长程操作中无需爆显存即可回忆关键前置状态。

### 3.2 人类第一视角视频与物理先验

WAM 与世界模型天然适合消化非机器人本体的人类视频数据。2026 年 2 月发布的 **[EgoScale](#/papers?kind=paper&target=pub-egoscale-2026)**（`arXiv:2602.16710`）将带动作标注的人类第一视角（Egocentric）视频规模推至 **20,854 小时**（超此前同类数据集 20 倍以上），在 22-DoF 灵巧手等高维操作任务上揭示了人类视频规模与动作预测损失之间的**对数线性缩放规律（Log-linear Scaling Law）**。

## 4. 概念算法流程示意（未运行）

```python
# 概念示例伪代码（未运行）：联合视频-动作世界模型（WAM）闭环推理
def wam_closed_loop_step(wam_model, obs_history, instruction, horizon=16):
    # 1. 编码历史视觉帧与文本指令，维护自回归 KV-cache
    context_kv = wam_model.encode_context(obs_history, instruction)
    # 2. 初始化未来潜在视频状态与动作块的随机噪声
    z_future = randn_like_latent_frames(horizon)
    a_chunk = randn_like_actions(horizon)
    # 3. 联合多步去噪 / Flow Matching 积分
    for step in range(num_denoise_steps):
        v_video, v_action = wam_model.predict_velocity(
            z_future, a_chunk, context_kv, t=step / num_denoise_steps
        )
        z_future = z_future + dt * v_video
        a_chunk = a_chunk + dt * v_action
    # 4. 仅下发前 k 步动作，同时可保留 z_future 用于异常比对/子目标校验
    return a_chunk[:execute_steps], wam_model.decode_preview(z_future)
```

## 5. 工程适用条件、真实局限与风险

1. **物理幻觉（Physical Hallucination）**：视频扩散世界模型虽然能生成视觉上极度逼真的未来帧，但并不保证严格遵守质量守恒、刚体不可穿透或接触摩擦定律。在精密装配、过盈配合等毫米/亚毫米任务中，不能依赖想象帧代替力传感器与触觉反馈。
2. **推理算力与时延壁垒**：以 14B 参数量级的视频扩散 WAM 为例，即使做到 \~7 Hz 闭环，也高度依赖数据中心级多卡/高端 GPU 加速与深度算子裁剪，短期内难以直接部署在功耗受限的移动机器人端侧（对比 [[post:vla-evolution-rt1-to-pi07|SmolVLA (~450M)]] 的轻量化路线）。
3. **时间一致性与安全边界**：世界模型的反事实推演可用于高层路径筛查与异常告警，但**绝对不能**替代工业控制器底层的安全限幅、力矩监测、碰撞急停与安全 PLC。

## 6. 与已有知识内容的关系

- 上游演进：[[post:vla-evolution-rt1-to-pi07|VLA模型技术演进：从RT-1到π₀.₇]] 与 [[post:action-generation-act-diffusion-flow|ACT、Diffusion Policy与Flow Matching]] 分别梳理了 VLA 与连续动作扩散的理论基础。
- 强化学习视角：可结合 [[post:rl-from-mdp-to-ppo|强化学习入门]]、[[post:rl-robot-control|强化学习在机器人控制中的应用]] 与 [π*₀.₆ (RECAP)](#/papers?kind=paper&target=pub-pi-star-06-2025) 理解“在线经验 + 世界模型”的结合点。
- 空间感知关联：三维物理一致的几何先验同样连接了 [[post:droid-slam-to-vggt-slam-learned-3d|学习型三维空间感知]] 与 [[post:sim-to-real-gap|Sim-to-Real Gap]]。

## 7. 参考文献与原始链接

1. Ye S., Ge Y., Zheng K., et al. *World Action Models are Zero-shot Policies* (DreamZero). 2026. [arXiv:2602.15922](https://arxiv.org/abs/2602.15922) | [站内论文条目](#/papers?kind=paper&target=pub-dreamzero-2026) | [GitHub](https://github.com/dreamzero0/dreamzero)
2. Shi H., Xie B., Liu Y., et al. *MemoryVLA: Perceptual-Cognitive Memory in Vision-Language-Action Models for Robotic Manipulation*. ICLR 2026. [arXiv:2508.19236](https://arxiv.org/abs/2508.19236) | [站内论文条目](#/papers?kind=paper&target=pub-memoryvla-2025)
3. Zheng R., Xu D., Fan L., Zhu Y., et al. *EgoScale: Scaling Dexterous Manipulation with Diverse Egocentric Human Data*. 2026. [arXiv:2602.16710](https://arxiv.org/abs/2602.16710) | [站内论文条目](#/papers?kind=paper&target=pub-egoscale-2026)
4. Physical Intelligence. *π₀.₇: a Steerable Generalist Robotic Foundation Model with Emergent Capabilities*. 2026. [arXiv:2604.15483](https://arxiv.org/abs/2604.15483) | [站内论文条目](#/papers?kind=paper&target=pub-pi07-2026)
5. Gu X., Wang Y.-J., Zhu X., et al. *Advancing Humanoid Locomotion: Mastering Challenging Terrains with Denoising World Model Learning*. RSS 2024. [站内论文条目](#/papers?kind=paper&target=paper-7)
