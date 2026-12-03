# VLA架构解析：视觉编码器、语言骨干与Action Head

如果把 [[post:vla-evolution-rt1-to-pi07|VLA 模型演进]] 看作一条时间轴，那么几乎所有主流 VLA（RT-2、Octo、OpenVLA、OpenVLA-OFT、π₀、π₀.₅、Isaac GR00T N1/N1.7、SmolVLA）都可以被解构为三大工程模块与两条核心数据流：

1. **多视角视觉编码器（Vision Encoder）**；
2. **语言与跨模态推理骨干（VLM Backbone / System 2）**；
3. **动作解码头（Action Head / System 1）**，以及连接 2 与 3 的**知识隔离（Knowledge Insulation）**与**状态注入机制**。

## 1. 研究背景与问题定义

早期 VLM（Vision-Language Model）面向“图生文”设计：输入分辨率适中即可、允许单次自回归输出数秒完成、不关心亚厘米级空间坐标与 20–50 Hz 控制节拍。而将 VLM 改造成物理机器人策略时，立刻面临三重架构矛盾：

- **语义感知 vs 几何空间精度**：CLIP/SigLIP 擅长“这是杯子”，但往往丢失边缘深度与精准空间相对位置；
- **大模型通用知识遗忘**：若用有限的机器人窄分布轨迹直接全参微调 VLM，会破坏其预训练语义推理能力；
- **自回归串行瓶颈**：标准逐 token 解码每步输出 1 个动作维度（7 步/动作），在 7B 模型上延迟达百毫秒级，无法支撑动态连续控制。

## 2. 模块一：视觉编码器（Vision Encoder）

### 2.1 单编码器 vs 双编码器融合（SigLIP + DINOv2）

[OpenVLA](#/papers?kind=paper&target=paper-74) 基于 Prismatic VLM 发现了一个经典现象：仅用 CLIP/SigLIP 语义预训练编码器在细粒度空间定位上偏弱，而仅用自监督几何编码器 DINOv2 又缺乏语言对齐能力。因此 OpenVLA 将图像分别送入 **DINOv2**（捕获几何/空间结构）与 **SigLIP**（捕获高层语言对齐语义），将两路 patch tokens 沿特征维度拼接后再通过 MLP 投影器映射入 LLM 嵌入空间。

### 2.2 多视角输入与高分辨率局部感知

- **第三人称全局相机 + 腕部相机（Wrist Camera）**：单靠桌面固定视角极易被机械臂自身遮挡；加入腕部第一视角图像后，视觉编码器需区分视角角色（通过视角位置编码或 token 分隔符），同时避免腕部图像的高频剧烈晃动干扰高层推理。
- **Token 压缩与层跳过（Layer Skipping）**：RT-1 使用 **TokenLearner** 将空间特征压缩至少量 token；[SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025) 结合图像分块/下采样与 VLM 浅层特征提取，在 ~450M 参数下维持实时吞吐。

## 3. 模块二：语言骨干、多模态融合与“知识隔离”

### 3.1 统一序列拼接 vs 双系统（System 2 + System 1）

```text
[范式 A：单流离散自回归 (RT-2 / OpenVLA)]
  [Image Tokens] + [Text Tokens] ──► [LLM (如 Llama-2 7B)] ──► 离散 Action Tokens

[范式 B：双流混合/动作专家 (π₀ / π₀.₅ / GR00T N1 & N1.7 / SmolVLA)]
  [Image + Text] ──► [VLM 骨干 (System 2, e.g. PaliGemma / Cosmos-Reason2)]
                          │ KV-cache / Cross-Attention
                          ▼
  [本体状态 q_t + 噪声动作块] ──► [Action Expert (System 1, 300M DiT/Flow)] ──► 连续动作块
```

### 3.2 为什么需要“知识隔离（Knowledge Insulation）”

在 π₀.₅（`arXiv:2504.16054`）及现代双系统 VLA（如 Isaac GR00T N1 `arXiv:2503.14734`）中，**动作专家（Action Expert）**是一个独立参数子网络（通常 100M–300M 参数），通过交叉注意力或共享 KV-cache 读取 VLM 骨干层的隐藏表征：

1. **保护预训练 VLM 语义**：训练初期随机初始化的连续动作头梯度噪声很大，若不阻断或限制动作损失对 VLM 权重的剧烈冲击（或在特定阶段停止反向传播到 VLM 权重，即 Knowledge Insulation），VLM 很容易忘记原有的物体识别与指令推理能力。
2. **解耦推理频率**：在异步推理框架下，厚重的 VLM 骨干可以较低频率刷新场景语义与子任务 KV-cache，而轻量的 Action Expert 可以较高频率结合最新本体关节状态 `q_t` 进行连续去噪生成（参考 [SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025) 与 [GR00T N1](#/papers?kind=paper&target=pub-groot-n1-2025)）。

### 3.3 本体状态（Proprioception）注入位置

若直接把当前关节角 `q_t` 拼入 VLM 文本提示，模型易产生**状态捷径过拟合（State Shortcut）**——忽略视觉画面而仅依据上一帧关节角外推下一帧。常见解法包括：
- 将 `q_t` 经线性投影后**仅注入 Action Expert**，而不暴露给 VLM 语义层；
- 训练时对历史状态施加随机 Dropout（如部分步置零），强迫模型真正依赖视觉反馈完成闭环对齐。

## 4. 模块三：Action Head 演进与加速机制

Action Head 是决定推理频率、动作精度与多模态拟合能力的关键部件，目前已有四条清晰演进路线：

| Action Head 路线 | 代表模型 | 动作表示与损失函数 | 推理延迟与特征 |
| --- | --- | --- | --- |
| **自回归离散 Bin Token** | RT-2, OpenVLA | 每维 256 桶离散分类，Cross-Entropy 损失 | 串行解码 `D` 次前向；单峰离散误差，~3–6 Hz |
| **FAST 频域动作分词** | π₀-FAST | 对动作块做 DCT 离散余弦变换 + BPE 压缩为少量离散 token | 显著缩短自回归步数，兼顾高频灵巧块与离散交叉熵训练 |
| **并行解码 + L1 连续回归** | OpenVLA-OFT (`2502.19645`) | 一次前向并行输出整个 Action Chunk (`H×D`)，连续 L1/MSE 回归 | 相比串行解码最高提速 **26×**，LIBERO 四套件均分 **97.1%** |
| **Flow Matching / Diffusion DiT** | π₀, π₀.₅, RDT-1B, GR00T N1/N1.7, SmolVLA | 连续动作块条件速度场/噪声回归，5–10 步 ODE/SDE 采样 | 保留完整多模态动作分布，可配合异步执行实现 20–50 Hz 控制 |

> **前沿权衡注记（2026）**：2026 年已有探索将多步扩散/流匹配 Action Head 压缩为单步生成（如 *One-Step Drifting Action Heads for GR00T N1.7*, `arXiv:2609.18108`），报告了在缩短动作头前向延迟的同时，也可能因确定性单步回归引发模式平均（mode averaging）而导致部分长程基准成功率下降——多模态表达与推理步数之间的工程权衡仍在持续演进。

## 5. 数学与伪代码示意：OpenVLA-OFT 并行连续解码 vs 双系统 Cross-Attention

```python
# 概念示例伪代码（未运行）：双系统 VLA（VLM 骨干 + 流匹配 Action Expert）
class DualSystemVLA:
    def encode_vlm(self, images, text_prompt):
        # 1. 多视角图像编码（如 SigLIP+DINOv2 或 ViT）
        vis_tokens = self.vision_proj(self.vision_encoder(images))
        txt_tokens = self.tokenizer_embed(text_prompt)
        # 2. System 2 前向传播，缓存跨模态 KV
        kv_cache = self.vlm_backbone(concat(vis_tokens, txt_tokens), return_kv=True)
        return kv_cache

    def sample_action_chunk(self, kv_cache, proprio_state, chunk_len=16, n_steps=10):
        # 3. System 1（轻量 Action Expert）通过 KV/Cross-Attn 迭代去噪
        x = randn(chunk_len, action_dim)
        dt = 1.0 / n_steps
        s_emb = self.state_proj(proprio_state)
        for i in range(n_steps):
            t = i * dt
            v = self.action_expert(x, t, s_emb, context_kv=kv_cache)
            x = x + dt * v
        return x  # 连续动作块 [chunk_len, action_dim]
```

## 6. 工程适用条件、真实局限与风险

1. **显存与部署算力**：7B 级 VLA（如 OpenVLA `bfloat16` 推理约需 ~15 GB 显存）难以直接放入无独立大显存的嵌入式工控机；边缘部署往往需采用轻量骨干（如 [SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025) ~450M）、INT4/FP8 量化或“远端 GPU 推理服务器 + 机械臂端轻量接收器”架构（参见 `openpi` WebSocket 策略服务）。
2. **高频力控缺失**：即使 Action Head 达到 50 Hz 动作块输出，常规视觉 VLA 仍缺少微秒/千赫兹级的关节电流与六维力闭环（[[post:force-compliance-control|机械臂力控与柔顺控制]]）。
3. **安全控制边界**：VLA 输出的高层或连续轨迹必须经运动学限幅、奇异点检测与硬实时安全控制器校验，不可直接替代安全 PLC 或机械硬限位。

## 7. 与已有知识内容的关系

- 上游演进与原理：[[post:vla-evolution-rt1-to-pi07|VLA 模型技术演进]] 与 [[post:action-generation-act-diffusion-flow|ACT、Diffusion Policy 与 Flow Matching]]。
- 站内基础对照：对比 [[post:vla-model-intro|VLA 模型入门]] 中展示的早期迷你教学代码（[pythoncodeplace](#/codelib/pythoncodeplace)），理解真实大模型与教学原型的差异。
- 评测与数据衔接：[[post:robot-training-data-oxe-droid-lerobot|机器人训练数据体系]] 与 [[post:evaluating-vla-benchmarks-generalization-real-robot|如何正确评价 VLA]]。

## 8. 参考文献与原始链接

1. Kim M. J., Pertsch K., Karamcheti S., et al. *OpenVLA: An Open-Source Vision-Language-Action Model*. CoRL 2024. [arXiv:2406.09246](http://arxiv.org/abs/2406.09246) | [站内论文条目](#/papers?kind=paper&target=paper-74)
2. Kim M. J., Finn C., Liang P. *Fine-Tuning Vision-Language-Action Models: Optimizing Speed and Success* (OpenVLA-OFT). RSS 2025. [arXiv:2502.19645](https://arxiv.org/abs/2502.19645) | [站内论文条目](#/papers?kind=paper&target=pub-openvla-oft-2025)
3. Black K., Brown N., Driess D., et al. *π₀: A Vision-Language-Action Flow Model for General Robot Control*. 2024. [arXiv:2410.24164](https://arxiv.org/abs/2410.24164) | [站内论文条目](#/papers?kind=paper&target=pub-pi0-2024)
4. NVIDIA. *GR00T N1: An Open Foundation Model for Generalist Humanoid Robots*. 2025. [arXiv:2503.14734](https://arxiv.org/abs/2503.14734) | [站内论文条目](#/papers?kind=paper&target=pub-groot-n1-2025)
5. Shukor M., Aubakirova D., Capuano F., et al. *SmolVLA: A Vision-Language-Action Model for Affordable and Efficient Robotics*. 2025. [arXiv:2506.01844](https://arxiv.org/abs/2506.01844) | [站内论文条目](#/papers?kind=paper&target=pub-smolvla-2025)
- 模块化开放词汇操作对照：[[post:open-vocabulary-robotic-manipulation|开放词汇机器人操作：从视觉语言感知到任务级抓取]]

进一步检查数据分流、冻结和梯度路由，见[[post:vla-pretraining-posttraining-finetuning|VLA 预训练与后训练]]。
