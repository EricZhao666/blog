# 机器人训练数据体系：Open X-Embodiment、DROID与LeRobot

大语言模型依赖互联网万亿级文本语料实现涌现，但物理机器人没有天然存量的“动作互联网”。如何采集、对齐、清洗并高效加载跨本体、跨场景、跨传感器频率的操作轨迹数据，直接决定了 VLA 模型的泛化上限。

本文围绕机器人训练数据的三大工程支柱——**[Open X-Embodiment (OXE)](#/papers?kind=paper&target=pub-open-x-embodiment-2023)**、**[DROID](#/papers?kind=paper&target=pub-droid-2024)** 与 **LeRobot**——展开格式、采集协议与混合采样策略的深度解析，并梳理 2026 年人类第一视角视频与合成数据的融合路径。

## 1. 研究背景：机器人数据的三重异构挑战

相比纯文本或二维图像，机器人轨迹数据集在存储与训练上面临三重固有异构性：

1. **本体与动作空间异构**：单臂 7-DoF（末端的 `Δx, Δy, Δz, Δroll, Δpitch, Δyaw, gripper`）、双臂 14-DoF、轮式底座或 22-DoF 灵巧手，坐标系朝向（手坐标系 vs 基座坐标系）与控制类型（位置/速度/绝对关节角）各不相同。
2. **视角与传感器异构**：第三人称固定相机（单视角或多视角）、腕部相机（Eye-in-Hand）、深度图、本体关节编码器以及触觉/力矩采样率并不对齐。
3. **时间序列 I/O 瓶颈**：百万级视频帧若按原始未压缩图像存储，训练吞吐会卡死在磁盘随机读取；而若把整条长轨迹切碎，又会破坏时序上下文与动作块（Action Chunk）索引。

## 2. 三大核心数据体系解析

### 2.1 Open X-Embodiment（OXE）：跨本体大规模聚合语料

[Open X-Embodiment](#/papers?kind=paper&target=pub-open-x-embodiment-2023)（Open X-Embodiment Collaboration, ICRA 2024, `arXiv:2310.08864`）联合全球 34 所机构，将 60 余个既有机器人数据集统一转换为 **RLDS（Reinforcement Learning Datasets）** 格式：
- **规模与覆盖**：包含超过 **100 万条真实机器人轨迹**，涵盖 **22 种不同机器人本体**（含单臂、双臂、四足等）与 527 种技能（如 RT-1 数据、BridgeData V2、BC-Z 等）。
- **历史定位**：它支撑了 RT-1-X / RT-2-X、Octo（800k 轨迹子集）与 OpenVLA（约 970k episodes 清洗混合集）的预训练，首次验证了跨机器人本体的正迁移效应。
- **核心局限**：由于聚合自历史各实验室独立采集的项目，各子集间相机安装角度、控制频率（如 3 Hz、5 Hz、10 Hz、20 Hz）、坐标系定义和标注粒度差异极大，训练时必须依赖人工调参的数据混合权重（Data Mixture Weights）。

### 2.2 DROID：统一硬件标准的“野外（In-the-Wild）”采集

针对 OXE 内部硬件与场景高度碎片化的问题，[DROID](#/papers?kind=paper&target=pub-droid-2024)（Khazatsky et al., RSS 2024, `arXiv:2403.12945`）采取了相反的策略——**硬件标准化 + 场景极度多样化**：
- **统一采集工作站**：13 所机构共 50 名采集员使用完全一致的移动工作站（Franka Panda 7-DoF 机械臂 + Robotiq 夹爪 + 2 个第三人称 ZED 立体相机 + 1 个腕部 ZED Mini 相机 + VR 遥操作手柄）。
- **规模与分布**：历时 12 个月采集约 **76,000 条轨迹（约 350 小时）**，覆盖 **564 个真实世界非受控场景**与 **86 个日常任务**。
- **工程价值**：由于本体与相机相对关系一致、提供标定好的外参及双目深度，DROID 成为评估**环境与视觉泛化**以及训练通用基础模型（如 π₀、π₀.₅、DreamZero 等）最核心的高质量公开数据集之一。

### 2.3 LeRobot（Hugging Face）：社区友好的现代存储与流水线标准

随着低成本开源硬件（如 ALOHA、SO-100/SO-101 机械臂）普及，传统 TensorFlow RLDS 对 PyTorch 生态开发者门槛偏高。Hugging Face 推出的 **LeRobot**（Apache 2.0 协议）逐渐成为社区事实标准（也是 [SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025) 等轻量模型与 `openpi` 生态支持的数据格式）：
- **双层存储结构（Parquet + MP4）**：低维状态、动作、时间戳与 Episode 索引写入列式 **Apache Parquet** 文件，高维多路摄像头画面编码为 **MP4 视频**（如 H.264/AV1），大幅降低磁盘体积并支持 Hugging Face Hub 流式读取与随机帧索引。
- **内置时序切片（`delta_timestamps`）**：训练时可直接按相对时间偏移声明多帧历史图像与未来动作块（Action Chunk），天然契合 ACT、Diffusion Policy 与 Flow Matching。

## 3. 三大数据体系对比

| 维度 | Open X-Embodiment (`2310.08864`) | DROID (`2403.12945`) | LeRobot 数据规范 (v2/v3) |
| --- | --- | --- | --- |
| **核心定位** | 跨机构、跨本体历史数据集大合集 | 单一标准化工作站的真实“野外”大规模采集 | 面向 PyTorch 生态的轻量、可流式传输数据标准 |
| **规模量级** | 1M+ 轨迹 / 22 种本体 / 60+ 子集 | ~76k 轨迹 (~350 h) / 564 场景 | 工具链与社区 Hub 托管大量开源遥操作数据集 |
| **存储格式** | TFRecord / RLDS | RLDS + 原始标定/SVO/HDF5 | Apache Parquet (张量/索引) + MP4 (多视角视频) |
| **相机标定与一致性** | 跨子集差异大（视角、控制频率不统一） | 统一双目立体+腕部相机，含完整标定 | 随 dataset meta 显式记录帧率、特征 shape 与统计量 |
| **开源协议** | 工具代码 Apache 2.0；子集多为 CC BY 4.0（需逐集核查） | 数据集 CC BY-NC-SA 4.0（非商业） | 代码库 Apache 2.0；各社区数据集遵循对应卡面协议 |

## 4. 数据清洗、混合权重与 2026 前沿数据来源

### 4.1 为什么数据不是“越多越好”：数据混合与动作归一化

1. **动作量纲与统计归一化**：不同任务、不同机械臂的关节速度/末端位移范围差异巨大。常用做法是对每个本体计算全局 `1%–99%` 分位数并做 `[-1, 1]` 归一化（或 Z-score 标准化），防止长尾异常遥操作尖峰挤占离散区间或破坏流匹配速度场尺度。
2. **去重与静止帧过滤（Idle Filtering）**：人类遥操作中常包含大量停顿、犹豫或无动作帧。若不过滤静止帧，自回归或扩散策略极易学到“输出零动作”的惰性模态。
3. **采样温度与混合配比**：防止单一高帧率、大体积子集（如某些单调重复抓取集）淹没高难度灵巧操作子集。

### 4.2 2026 前沿补齐：仿真合成 + 人类第一视角视频

纯靠人类遥操作难以线性扩展到千万小时级别，2025–2026 年的数据工程主要从两条通路破局：
- **仿真合成数据管线（Isaac Lab / RoboCasa / MimicGen）**：从少量人类示教出发，利用物体中心（object-centric）轨迹重放与域随机化生成海量多样化仿真轨迹；但需严格处理 [[post:sim-to-real-gap|Sim-to-Real Gap]]。
- **大规模人类第一视角视频（Egocentric Human Video）**：例如 NVIDIA 与 UC Berkeley 等于 2026 年 2 月发布的 **[EgoScale](#/papers?kind=paper&target=pub-egoscale-2026)**（`arXiv:2602.16710`），利用 **20,854 小时**带动作/手部姿态标注的人类视频进行预训练，再经轻量级人-机对齐 mid-training 迁移到 22-DoF 灵巧手，在实证上揭示了人类视频规模与动作预测损失之间的对数线性缩放规律。

## 5. 架构与数据流示意（未运行概念伪代码）

```text
多源原始采集 (遥操作 HDF5/ROS2 bag / 仿真 / 人类视频)
   │
   ▼  帧率重采样 + 相机外参/时间戳对齐 + 静止帧裁剪
统一数据容器 (RLDS 或 LeRobot Parquet+MP4 + stats.json)
   │
   ▼  本体动作空间映射 (如 RDT-1B 物理统一空间 / OXE 末端增量)
混合采样器 (Data Mixture Weights + 分位数归一化)
   │
   ▼  构造 (视觉历史帧, 语言指令/子任务提示, 未来 H 步动作块)
送入 VLA 预训练 / 微调 (如 openpi / OpenVLA-OFT / LeRobot)
```

```python
# 概念示例伪代码（未运行）：面向 Action Chunking 的分位数归一化与静止帧过滤
def preprocess_episode(states, actions, q01, q99, idle_eps=1e-4):
    # 1. 过滤机械臂几乎静止的冗余过渡步
    delta = norm(actions[:, :6], axis=-1)
    keep_mask = delta > idle_eps
    states, actions = states[keep_mask], actions[keep_mask]
    # 2. 分位数鲁棒归一化到 [-1, 1]，抑制遥操作异常尖峰
    denom = maximum(q99 - q01, 1e-6)
    norm_actions = clip(2.0 * (actions - q01) / denom - 1.0, -1.0, 1.0)
    return states, norm_actions
```

## 6. 工程适用条件、真实局限与风险

1. **数据许可与商业边界**：**DROID** 数据集遵循 **CC BY-NC-SA 4.0**（非商业且要求相同方式共享），**OXE** 内部各子集协议并不完全一致。商业团队直接用全量公开混合集训练闭源商业模型前，必须按子集逐一排查合规性。
2. **遥操作质量方差**：不同采集员的节奏、抓握习惯甚至误操作会直接导致动作分布多模态混杂，引发常规回归策略发生“模式平均”或犹豫震荡（见 [[post:action-generation-act-diffusion-flow|ACT、Diffusion Policy 与 Flow Matching]]）。
3. **安全控制器边界**：数据驱动模型学到的是统计动作先验，实际真机采数与策略回放必须依赖底层硬件力矩限幅、碰撞检测与工业安全控制器保护，避免高速误动作损毁硬件。

## 7. 与已有知识内容的关系

- 评测衔接：[[post:evaluating-vla-benchmarks-generalization-real-robot|如何正确评价 VLA]] 阐述了这些数据集与基准如何匹配正确的评估协议。
- 模型与架构衔接：[[post:vla-evolution-rt1-to-pi07|VLA 模型演进]] 与 [[post:vla-architecture-vision-llm-action-head|VLA 架构解析]] 展示了数据格式如何决定模型输入输出设计。
- 产线视角：[[post:vla-industrial-challenges|VLA模型在工业场景的落地挑战]] 讨论了产线场景下无法轻易停机遥操作的现实约束。

## 8. 参考文献与原始链接

1. Open X-Embodiment Collaboration. *Open X-Embodiment: Robotic Learning Datasets and RT-X Models*. ICRA 2024. [arXiv:2310.08864](https://arxiv.org/abs/2310.08864) | [站内论文条目](#/papers?kind=paper&target=pub-open-x-embodiment-2023) | [GitHub](https://github.com/google-deepmind/open_x_embodiment)
2. Khazatsky A., Pertsch K., Nair S., et al. *DROID: A Large-Scale In-The-Wild Robot Manipulation Dataset*. RSS 2024. [arXiv:2403.12945](https://arxiv.org/abs/2403.12945) | [站内论文条目](#/papers?kind=paper&target=pub-droid-2024) | [GitHub](https://github.com/droid-dataset/droid)
3. Hugging Face LeRobot. *LeRobot: Making AI for Robotics more accessible with end-to-end learning*. [GitHub](https://github.com/huggingface/lerobot)
4. Zheng R., Xu D., Fan L., Zhu Y., et al. *EgoScale: Scaling Dexterous Manipulation with Diverse Egocentric Human Data*. 2026. [arXiv:2602.16710](https://arxiv.org/abs/2602.16710) | [站内论文条目](#/papers?kind=paper&target=pub-egoscale-2026)

在自建工位应用这些格式时，见[[post:robot-teleoperation-demonstration-pipeline|遥操作日志、时钟同步和切分协议]]。
