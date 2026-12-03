# VLA模型技术演进：从RT-1到π₀.₇

在 [[post:vla-model-intro|VLA模型入门：从RT-1到OpenVLA]] 的基础之上，2024 年末至 2026 年之间，Vision-Language-Action（VLA）模型经历了从“离散动作自回归”向“连续流匹配/扩散专家”、从“静态行为克隆”向“经验强化学习（RL）+ 可引导多模态上下文 + 世界动作联合模型”的深刻跃迁。

本文按时间与范式梳理从 **RT-1（2022）到 π₀.₇（2026）** 的完整技术谱系，明确区分各代模型的架构、数据、开源口径与实证边界。

## 1. 研究背景与演进主线

VLA 发展的核心驱动力始终围绕三个问题展开：
1. **语义泛化从哪来**：如何让机器人继承互联网级 VLM 的视觉常识与语言推理；
2. **动作控制怎么稳**：如何从 1–5 Hz 粗粒度离散跳变动作升级到 20–50 Hz 高频连续灵巧操控；
3. **如何突破纯模仿上限**：当静态遥操作示教碰到天花板时，如何通过人类视频、在线真实经验 RL 与世界模型实现持续自我改进。

```text
第一代 (2022–2023): 端到端离散先驱
  RT-1 (35M, EfficientNet+TokenLearner) ──► RT-2 (PaLI-X 5B/55B, PaLM-E 12B 共微调, 动作=文本Token)

第二代 (2024): 开源跨本体基础模型
  Octo (Diffusion Head, 800k OXE) ──► OpenVLA (7B Llama-2, 970k OXE) ──► RDT-1B (1.2B 双臂扩散)

第三代 (2024末–2025): 连续流匹配、高效微调与轻量端侧
  π₀ (PaliGemma+300M Flow Expert) ──► OpenVLA-OFT (并行连续, 26×提速) ──► SmolVLA (450M)
  π₀.₅ (异构协同+知识隔离) ──► Isaac GR00T N1 (2025.03) / N1.7 (Cosmos-Reason2+EgoScale)

第四代 (2025末–2026): 在线经验 RL 与可引导通用基底
  π*₀.₆ / RECAP (经验强化学习自改进) ──► π₀.₇ (2026.04, 多模态运行时上下文可引导)
  并行分支: DreamZero (2026.02, 14B World-Action Model) & MemoryVLA (长短期记忆)
```

## 2. 四代代表性模型技术拆解

### 2.1 第一代：RT-1 与 RT-2（确立范式）

- **[RT-1](#/papers?kind=paper&target=pub-rt1-2022)**（Brohan et al., `arXiv:2212.06817`, 2022-12）：约 **35M** 参数，使用经语言 FiLM 调制的 **EfficientNet-B3** 提取图像特征、**TokenLearner** 压缩 token，再经 Decoder-only Transformer 输出 **11 维** 256 桶离散动作（7 维机械臂 + 3 维移动底座 + 1 维模式/终止），在 13 台机器人收集的约 130k 条轨迹上以 **3 Hz** 闭环运行。
- **[RT-2](#/papers?kind=paper&target=pub-rt2-2023)**（Brohan et al., `arXiv:2307.15818`, 2023-07）：首次将 8 维动作（1 维终止标志 + 6-DoF 末端位移与旋转 + 1 维夹爪开合，连续维度均分为 256 桶）直接表示为文本 Token，与互联网图文问答数据联合微调 **PaLI-X (5B/55B)** 与 **PaLM-E (12B)**，使机器人涌现出视觉推理能力；代价是在论文多 TPU 云端部署条件下，55B 版本推理速度仅 **1–3 Hz**（5B 版本约 **5 Hz**），且权重与训练数据闭源。

### 2.2 第二代：Octo、OpenVLA 与 RDT-1B（开源与统一动作空间）

- **[Octo](#/papers?kind=paper&target=pub-octo-2024)**（Octo Team, RSS 2024, `arXiv:2405.12213`）：在 800k OXE 轨迹上预训练的块注意力 Transformer（MIT 开源），引入扩散 Action Head，支持灵活增减相机视角与语言/目标图条件输入。
- **[OpenVLA](#/papers?kind=paper&target=paper-74)**（Kim et al., CoRL 2024, `arXiv:2406.09246`）：7B 参数开源模型（DINOv2 + SigLIP 双视觉编码 + Llama-2 7B，训练于 ~970k OXE 轨迹；代码 MIT、权重继承 Llama Community License）。在 BridgeData V2（WidowX, 17 任务 170 次 rollout）真机评测平均成功率 **70.6%**（对比同期闭源 RT-2-X 的 50.6%），在 RTX 4090 `bfloat16` 无量化下推理约 **6 Hz**。
- **[RDT-1B](#/papers?kind=paper&target=pub-rdt1b-2024)**（清华刘宋明等, ICLR 2025, `arXiv:2410.07864`）：**1.2B** 参数的 Diffusion Transformer（MIT 开源代码与权重），专为双臂高自由度操作设计了**物理可解释统一动作空间（128 维物理量槽位对齐）**，在 46 个多机器人数据集上预训练。

### 2.3 第三代：连续流匹配、OFT 加速与轻量端侧（2024 末–2025）

- **[π₀](#/papers?kind=paper&target=pub-pi0-2024)**（Physical Intelligence, `arXiv:2410.24164`, 2024-10）：将预训练 VLM（PaliGemma 3B 级）与 ~300M 动作专家结合，使用**条件流匹配（Flow Matching）**在 50 Hz 频段直接输出连续动作块；后续衍生出用 DCT 频域压缩快速自回归的 `π₀-FAST`（以上均在 `openpi` 仓库按 Apache 2.0 开源代码，权重随 Gemma 条款开放）。
- **[OpenVLA-OFT](#/papers?kind=paper&target=pub-openvla-oft-2025)**（Kim, Finn, Liang, RSS 2025, `arXiv:2502.19645`）：证明在 OpenVLA 上通过**并行解码 + 动作分块 + 连续动作 L1 回归 + FiLM 注入**，不改底座即可实现最高 **26×** 动作生成吞吐加速，并在 LIBERO 四个任务套件微调后取得 **97.1%** 平均成功率。
- **[π₀.₅](#/papers?kind=paper&target=pub-pi05-2025)**（Physical Intelligence, `arXiv:2504.16054`, 2025-04）：引入异构协同训练（Web 数据 + 检测框 + 语义子任务预测 + 跨本体机器人轨迹）与**知识隔离**，实现向完全未见真实家庭场景的开环长程移动端操作迁移（已在 `openpi` 开放基准检查点）。
- **[SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025)**（Shukor et al., Hugging Face, `arXiv:2506.01844`, 2025-06）：约 **450M** 参数轻量开源 VLA（Apache 2.0），通过 VLM 跳层裁剪、Flow Matching 连续块与异步推理栈，可在单张消费级 GPU 甚至 CPU 上驱动 SO-100 等低成本臂。
- **NVIDIA Isaac GR00T N1 → N1.7（2025.03–2026）**：[GR00T N1](#/papers?kind=paper&target=pub-groot-n1-2025)（`arXiv:2503.14734`）确立 System 2 + System 1 架构；2026 年迭代发布的 **GR00T N1.7**（~3B 参数）采用 **Cosmos-Reason2-2B** 推理骨干与流匹配 DiT 动作头，融入大规模人类第一视角视频训练（参见 [EgoScale](#/papers?kind=paper&target=pub-egoscale-2026)），代码采用 Apache 2.0，权重在 NVIDIA Open Model License 下允许商用微调。

### 2.4 第四代（2025 末–2026）：经验强化学习与可引导基础模型

- **[π*₀.₆ / RECAP](#/papers?kind=paper&target=pub-pi-star-06-2025)**（Physical Intelligence, `arXiv:2511.14759`, 2025-11）：提出 **RECAP（优势条件化策略的经验与纠正强化学习）**，允许模型在真实物理世界执行中从失败、人类中途接管纠正（Corrections）与稀疏奖励信号中迭代微调，突破纯行为克隆上限。
- **[π₀.₇](#/papers?kind=paper&target=pub-pi07-2026)**（Physical Intelligence, `arXiv:2604.15483`, 2026-04）：针对混合质量异构数据训练容易产生的“策略平均效应”，π₀.₇（约 5B 参数级）引入**多样化运行时上下文条件化（Steerable Context Conditioning）**——在训练与推理提示中融合子任务文本、世界模型生成的子目标图像、速度/质量元标签与控制模式，并结合随机 Dropout。论文报告其具备显著的零样本跨本体泛化能力（如在未显式针对该构型做专项微调的机械臂上零样本叠衣服、操作咖啡机）。目前该版本主要通过技术报告与受控研究/API（Pi API beta）形式发布，**尚未像 π₀ / π₀.₅ 那样在 `openpi` 中完全释放基础权重**。

## 3. 核心模型参数与开放范围对比表

| 模型 | 论文/发布时间 | 参数量级 | 动作头范式 | 代码 / 权重开放状态（2026-12-01 核实） |
| --- | --- | --- | --- | --- |
| **RT-1** (`2212.06817`) | 2022-12 | ~35M | 11 维离散 Token (256 桶) | 部分开源推理框架，原完整权重与全量数据未完全开放 |
| **RT-2** (`2307.15818`) | 2023-07 | PaLI-X 5B/55B、PaLM-E 12B | 8 维离散文本 Token | 闭源（仅论文技术报告） |
| **Octo** (`2405.12213`) | 2024-05 | 27M / 93M | Diffusion Head | 代码与权重全开源（MIT） |
| **OpenVLA** (`2406.09246`) | 2024-06 (v2 09) | 7B | 7 维离散自回归 Token | 代码 MIT；权重公开（继承 Llama-2 社区协议） |
| **RDT-1B** (`2410.07864`) | 2024-10 | 1.2B | Diffusion Transformer | 代码与权重全开源（MIT） |
| **π₀ / π₀.₅** (`2410.24164`, `2504.16054`) | 2024-10 / 2025-04 | ~3.3B | Flow Matching（及 FAST） | 代码 Apache 2.0（`openpi`）；权重随 Gemma 条款公开 |
| **OpenVLA-OFT** (`2502.19645`) | 2025-02 | 7B | 并行解码连续 L1 回归 | 代码 MIT；微调脚本与权重公开 |
| **SmolVLA** (`2506.01844`) | 2025-06 | ~450M | Flow Matching + 异步栈 | 代码与权重全开源（Apache 2.0） |
| **GR00T N1.7** | 2026 | ~3B | Flow Matching DiT | 代码 Apache 2.0；权重为 NVIDIA Open Model License |
| **π*₀.₆ / π₀.₇** (`2511.14759`, `2604.15483`) | 2025-11 / 2026-04 | ~5B (π₀.₇) | 可引导 Flow Matching / RECAP | 公开技术报告；前沿权重/API 尚未完全放入 `openpi` 公开下载 |

## 4. 工程适用条件、真实局限与风险

1. **不可混淆“论文演示”与“开放权重”**：在项目选型时，π₀.₇、RT-2 等属于前沿研究报告/受控 API，实际可本地部署微调的开放主力是 `openpi`（π₀ / π₀.₅）、OpenVLA-OFT、SmolVLA、RDT-1B 与 GR00T N1.7。
2. **跨本体零样本仍受运动学与传感器拓扑限制**：如果目标机械臂的工作空间比例、相机安装位姿与预训练分布差距过大，零样本成功率会急剧下降，通常仍需收集真机演示做轻量微调（例如 `openpi` 文档建议在单任务微调中使用约 `1–20` 小时真实数据，具体需求随任务复杂度与本体差异而变化，参见 [[post:evaluating-vla-benchmarks-generalization-real-robot|如何正确评价 VLA]]）。
3. **安全控制器边界**：无论模型演化到第几代，视觉-语言-动作策略属于概率推断器，**绝不能替代工业安全控制器**、力矩硬限幅或人类安全防护区互锁。

## 5. 与已有知识内容的关系

- 入门前置：[[post:vla-model-intro|VLA模型入门：从RT-1到OpenVLA]] 与 [[post:embodied-ai-notes|具身智能笔记]]。
- 深入拆解：[[post:action-generation-act-diffusion-flow|ACT、Diffusion Policy 与 Flow Matching]]、[[post:vla-architecture-vision-llm-action-head|VLA 架构解析]]、[[post:world-models-and-world-action-models|World-Action Model]]。
- 数据与评测：[[post:robot-training-data-oxe-droid-lerobot|训练数据体系]] 与 [[post:evaluating-vla-benchmarks-generalization-real-robot|VLA 评价方法]]。

## 6. 参考文献与原始链接

1. Brohan A., et al. *RT-1: Robotics Transformer for Real-World Control at Scale*. [arXiv:2212.06817](https://arxiv.org/abs/2212.06817) | [站内条目](#/papers?kind=paper&target=pub-rt1-2022)
2. Brohan A., et al. *RT-2: Vision-Language-Action Models Transfer Web Knowledge to Robotic Control*. [arXiv:2307.15818](https://arxiv.org/abs/2307.15818) | [站内条目](#/papers?kind=paper&target=pub-rt2-2023)
3. Octo Model Team. *Octo: An Open-Source Generalist Robot Policy*. [arXiv:2405.12213](https://arxiv.org/abs/2405.12213) | [站内条目](#/papers?kind=paper&target=pub-octo-2024)
4. Kim M. J., et al. *OpenVLA: An Open-Source Vision-Language-Action Model*. [arXiv:2406.09246](http://arxiv.org/abs/2406.09246) | [站内条目](#/papers?kind=paper&target=paper-74)
5. Liu S., et al. *RDT-1B: a Diffusion Foundation Model for Bimanual Manipulation*. [arXiv:2410.07864](https://arxiv.org/abs/2410.07864) | [站内条目](#/papers?kind=paper&target=pub-rdt1b-2024)
6. Black K., et al. *π₀: A Vision-Language-Action Flow Model for General Robot Control*. [arXiv:2410.24164](https://arxiv.org/abs/2410.24164) | [站内条目](#/papers?kind=paper&target=pub-pi0-2024)
7. Kim M. J., Finn C., Liang P. *Fine-Tuning Vision-Language-Action Models: Optimizing Speed and Success* (OFT). [arXiv:2502.19645](https://arxiv.org/abs/2502.19645) | [站内条目](#/papers?kind=paper&target=pub-openvla-oft-2025)
8. Physical Intelligence. *π₀.₅: a Vision-Language-Action Model with Open-World Generalization*. [arXiv:2504.16054](https://arxiv.org/abs/2504.16054) | [站内条目](#/papers?kind=paper&target=pub-pi05-2025)
9. Shukor M., et al. *SmolVLA: A Vision-Language-Action Model for Affordable and Efficient Robotics*. [arXiv:2506.01844](https://arxiv.org/abs/2506.01844) | [站内条目](#/papers?kind=paper&target=pub-smolvla-2025)
10. Physical Intelligence. *π*₀.₆: a VLA That Learns From Experience*. [arXiv:2511.14759](https://arxiv.org/abs/2511.14759) | [站内条目](#/papers?kind=paper&target=pub-pi-star-06-2025)
11. Physical Intelligence. *π₀.₇: a Steerable Generalist Robotic Foundation Model with Emergent Capabilities*. [arXiv:2604.15483](https://arxiv.org/abs/2604.15483) | [站内条目](#/papers?kind=paper&target=pub-pi07-2026)

从开源权重落地时，见[[post:vla-pretraining-posttraining-finetuning|VLA 训练阶段与可更新参数]]。
