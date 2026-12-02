# VLA模型入门：从RT-1到OpenVLA

Vision-Language-Action（VLA）模型正在重新定义机器人控制范式。本文梳理从Google RT-1到OpenVLA的技术演进路线。

## VLA是什么

VLA模型接收**视觉输入**（摄像头画面）和**语言指令**（"把红色方块放到蓝色碗里"），直接输出**机器人动作**（关节角度或末端执行器位姿）。

它本质上是把三个模态端到端地连在一起：

```
摄像头图像 + 语言指令 → [VLA模型] → 机械臂动作序列
```

## 技术演进路线

### 1. [RT-1](#/papers?kind=paper&target=pub-rt1-2022) (Google, 2022, arXiv:2212.06817)

RT-1 是早期在大规模真实机器人数据上验证多任务泛化的代表性 Transformer 控制模型。

- **架构**: 语言 FiLM 调制的 EfficientNet-B3 + TokenLearner 压缩 + Decoder-only Transformer（约 35M 参数）
- **输入**: 6 帧图像历史 + 语言指令
- **输出**: 11 维离散动作 token（7 维机械臂 + 3 维移动底座 + 1 维模式/终止，每维 256 桶）
- **数据量**: 约 130k 条真机演示（13 台机器人），真机闭环频率 **3 Hz**
- **意义**: 证明了端到端大规模真实数据驱动策略的工程可行性

### 2. [RT-2](#/papers?kind=paper&target=pub-rt2-2023) (Google DeepMind, 2023, arXiv:2307.15818)

RT-2 的核心创新是**把机器人动作表示为文本 token**，将互联网级 VLM 与机器人轨迹联合微调。

```python
# 概念示意（未运行）：RT-2 8 维动作文本 token 化
action_tokens = tokenize_action(
    terminate_flag,   # 1 维离散终止标志
    delta_pose_6dof,  # 6-DoF 末端位移与旋转增量（各 256 桶）
    gripper_action    # 1 维夹爪开合（256 桶）
)
# 复用 VLM 词表，模型像生成文本一样自回归输出动作串
```

- **优势**: 继承了 VLM（PaLI-X 5B/55B、PaLM-E 12B）的常识推理能力
- **突破**: 可以理解复杂指令（"拿那个不太像其他东西的物体"）
- **代价与口径**: 在论文多 TPU 云端部署条件下，RT-2-PaLI-X (55B) 推理仅 **1–3 Hz**（5B 变体约 **5 Hz**），且模型权重与训练集未开源

### 3. [OpenVLA](#/papers?kind=paper&target=paper-74) (Stanford / UC Berkeley 等, 2024, arXiv:2406.09246)

OpenVLA 是早期开源 VLA 的代表工作：

- **架构**: 基于 Prismatic VLM（DINOv2 + SigLIP 双视觉编码器 + Llama 2 7B 语言骨干）
- **数据**: Open X-Embodiment 清洗子集（约 970k 机器人演示轨迹）
- **开源口径**: 训练与推理代码采用 **MIT 协议**，权重公开并继承 **Llama-2 社区许可条款**，支持 LoRA/QLoRA 微调
- **性能口径**: 论文报告在 BridgeData V2（WidowX, 17 任务 170 次 rollout）零样本测试取得 **70.6%** 平均成功率（对比同期闭源 RT-2-X 的 50.6%），并在 SIMPLER Google Robot 评测中表现具竞争力；具体得分受本体与测试协议约束，不能直接跨基准横向排名

## 关键技术对比

| 模型 | 参数量 | 推理速度（含硬件/口径） | 开放范围 | 核心创新 |
|------|--------|---------|------|---------|
| RT-1 (`2212.06817`) | ~35M | 3 Hz（真机闭环） | 仅部分推理代码/框架 | EfficientNet-FiLM + TokenLearner |
| RT-2 (`2307.15818`) | PaLI-X 5B/55B、PaLM-E 12B | 1–3 Hz (55B) / ~5 Hz (5B，论文部署条件) | 闭源（仅论文） | 动作即文本 token + VLM 共微调 |
| OpenVLA (`2406.09246`) | 7B | ~6 Hz（RTX 4090, `bfloat16` 无量化） | 代码 MIT / 权重随 Llama-2 协议 | 双视觉编码器 + 开源可 LoRA 微调 |

## 实践建议

如果你想入门VLA：

1. **先读Open X-Embodiment论文**，了解数据集和benchmark
2. **跑通OpenVLA的推理demo**，建立直觉
3. **在自己的数据上做LoRA微调**，感受数据质量的重要性
4. **关注sim-to-real**，这是最大的工程挑战

## 总结

VLA模型正在快速演进。从RT-1的可行性验证，到RT-2的推理能力突破，再到OpenVLA的开源 democratization——这个领域每隔几个月就有新进展。

对于做产线智能化的同学来说，值得关注的是：**如何把VLA的通用能力适配到工业场景的精度和可靠性要求**。这中间的gap，就是我们的机会。

## 我的相关实战代码

> 我根据 OpenVLA 的思路手写过一份“迷你 VLA”，把“图像 + 指令 → 动作”端到端跑通。完整代码见 [代码库：pythoncodeplace](#/codelib/pythoncodeplace)。

### 1. 视觉 - 语言 - 动作 token 拼接（核心）

`openvla/models/openvla.py` 里的 `OpenVLAMiniLite`，把视觉特征投影成 token，和语言 token、动作 token 拼到一起喂给 Transformer：

```python
# 1. 视觉编码 -> 投影到 token 空间
v = self.vision_proj(self.vision(image))        # (B, 1, 768)
# 2. 三类 token 拼接（OpenVLA 的核心思想）
tokens = torch.cat([v, lang_embeds, action_embeds], dim=1)
# 3. Transformer 融合
h = self.transformer(tokens, attn_mask)
# 4. 取最后一个 token 预测动作
action = self.action_head(h[:, -1, :])
```

**含义**：这正是 RT-2 / OpenVLA“动作即 token”的思路——图像、语言、动作都被当作同一序列里的 token，让一个 Transformer 统一处理。和文章里“把三个模态端到端连起来”完全对应。

### 2. 动作头（Action Head）

`openvla/models/action_head.py` 是一个极简 MLP，把融合后的 768 维特征映射到 7 维机械臂动作：

```python
class ActionHead(nn.Module):
    def __init__(self, d_model=768, d_action=7):
        self.mlp = nn.Sequential(
            nn.Linear(d_model, 256), nn.GELU(),
            nn.Linear(256, d_action))
    def forward(self, h):
        return self.mlp(h)
```

### 3. 从零训练一个迷你 VLA

`openvla/full_openvla.py` 在 CartPole 环境上完整演示了：用 Gym 自动采集（图像, 指令, 动作）数据 → 字符级文本编码 → CNN + GRU 融合 → CrossEntropy 训练。是理解 VLA 数据流最好的最小可运行样例。

完整源码 → [代码库：pythoncodeplace](#/codelib/pythoncodeplace)

## 延伸阅读

- 完整演进到 π₀.₇ 与 GR00T N1.7：[[post:vla-evolution-rt1-to-pi07|VLA模型技术演进：从RT-1到π₀.₇]]
- 架构与动作头深挖：[[post:vla-architecture-vision-llm-action-head|VLA架构解析]]、[[post:action-generation-act-diffusion-flow|ACT、Diffusion Policy 与 Flow Matching]]
- 数据集与评测方法：[[post:robot-training-data-oxe-droid-lerobot|Open X-Embodiment、DROID 与 LeRobot]]、[[post:evaluating-vla-benchmarks-generalization-real-robot|如何正确评价 VLA]]
