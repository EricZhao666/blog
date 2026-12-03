# 如何正确评价VLA：Benchmark、泛化与真实机器人验证

当一篇论文宣称“在 LIBERO 上达到 97.1% 成功率”，另一篇宣称“在真实厨房任务上零样本达到 80%”时，初学者很容易直接把数字排成排行榜。但**脱离本体、协议、微调方式与环境分布谈成功率，在机器人领域几乎没有参考意义**。

本文系统梳理如何科学评测 VLA 与机器人操纵策略，明确仿真 Benchmark、零样本/微调、真实硬件测试及工业落地验证之间的边界。

## 1. 研究背景与“虚高分数”的常见陷阱

与静态图像分类（ImageNet）或文本问答不同，机器人策略评测处于**闭环物理交互**中，存在四类极易混淆的实验变量：

1. **零样本（Zero-shot）vs 任务内微调（In-domain Fine-tuning）**：LIBERO 上的常见高分（如 [OpenVLA-OFT](#/papers?kind=paper&target=pub-openvla-oft-2025) 的 97.1% 平均成功率）是在对应任务套件的演示数据上**有监督微调后**的评估结果，不能与跨场景零样本测试直接混为一谈。
2. **固定背景过拟合**：如果模型只记忆了“红色方块在桌面左前方”的像素分布，测试时仅微调相机俯仰角 `5°` 或更换桌布纹理就可能让 95% 的成功率跌至 20% 以下。
3. **开环动作块（Open-loop Chunk）对时延的掩盖**：高频动作块如果设定较长执行步数且不做中途重规划，在静态环境得分很高，一旦目标物体发生轻微滑动便会彻底抓空。
4. **只测平均成功率，不报方差与失败模式**：真实机器人测试通常每个任务只跑 `10–20` 次 rollout，小样本二项分布置信区间极宽，若不报告随机种子、初始位姿范围与失败归因（感知漏检 / 抓取滑落 / 碰撞 / 超时），结果极难复现。

## 2. 主流仿真 Benchmark 协议解析

不同的仿真 Benchmark 测试的是完全不同的能力切片，**严禁跨不同 Benchmark 直接比较绝对成功率**。

| Benchmark / 套件 | 仿真物理引擎 | 核心评测维度 | 任务规模与典型协议 | 官方/主流参考（注出处） |
| --- | --- | --- | --- | --- |
| **[LIBERO](#/papers?kind=paper&target=pub-libero-2023)** (`2306.03310`) | MuJoCo (robosuite) | 知识迁移与终身学习（Spatial / Object / Goal / Long-100） | 130 个任务，4 个套件；常汇报各套件微调后成功率与前向/后向迁移率 | OpenVLA-OFT (微调, `2502.19645`) 报告四套件均值 `97.1%` |
| **CALVIN** | PyBullet | 长序列自然语言指令链连续执行 | ABCD 四个环境分区；常见 `ABC→D` 零样本泛化与连续 5 任务链完成长度（`0–5`） | 衡量语言条件化与长程状态切换能力 |
| **RoboCasa** | MuJoCo (robosuite) | 大规模日常厨房复合场景与移动操作 | 120 个交互场景、100 个原子/复合任务（含合成生成演示） | 强调跨厨房布局的视觉与操作泛化 |
| **SIMPLER** | SAPIEN / ManiSkill | 真实机器人的“Real-to-Sim”高保真镜像评测 | 对齐 Google Robot 与 WidowX/Bridge 的相机、动力学与控制频率 | OpenVLA 论文 (`2406.09246`) 用于可复现对照 RT-2-X |

> **原则提醒**：即使在同一 Benchmark 上，也必须核对观测视角（第三人称+腕部相机 vs 仅第三人称）、输入分辨率（`224×224` vs `256×256`）、是否使用本体状态（Proprioception）以及最大回合步数上限。

## 3. 泛化能力拆解：五维泛化评测矩阵

参考 Open X-Embodiment、DROID 与 [OpenVLA](#/papers?kind=paper&target=paper-74) 等工作的标准划分，合理的真机泛化评测至少应拆分为以下五个正交维度：

```text
[分布内基线 (In-Distribution)]
   ├── 视觉泛化 (Visual)：未见背景桌布、光照强度变化、相机轻微偏移、干扰杂物
   ├── 运动泛化 (Motion)：未见初始物体坐标与朝向、目标容器位置大范围移动
   ├── 物理泛化 (Physical)：物体尺寸/重量/表面材质（光滑/软体）变化
   ├── 语义泛化 (Semantic)：未见物体类别（如训练见苹果，测试见梨）或同义指令改写
   └── 跨本体泛化 (Cross-Embodiment)：同一权重零样本或极少样本迁移到未见机械臂/夹爪
```

例如在 [OpenVLA](#/papers?kind=paper&target=paper-74) 论文（`arXiv:2406.09246`）的真机评估中，作者针对 BridgeData V2（WidowX 机械臂，17 任务 170 次 rollout）明确分项报告了各泛化轴得分（总体 `70.6%` vs RT-2-X `50.6%`），同时指出在纯语义/生僻概念识别上，参数量更大的 web 联合微调模型 RT-2-X（55B）仍保留先验优势。只有分维度汇报，才能看出模型真正的短板。

## 4. 真实机器人验证工程规范

### 4.1 实验控制变量与硬件对齐

- **控制频率与延迟抖动（Latency Jitter）**：明确区分“GPU 端前向推理延迟（ms）”与“端到端闭环控制周期（含相机采集、图像传输、预处理、推理、网络通讯与底层插补）”。在真实臂上，网络延迟波动往往比平均 FPS 更致命。
- **同步评测 vs 异步评测**：若采用 [SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025) 式的异步推理队列，必须记录动作块边界处的平滑度与视觉响应滞后时间。
- **统计显著性**：至少对每组实验进行固定初始位姿网格（Grid）或成对随机化（Paired Randomization，即模型 A 与 B 在完全相同的摆放位置上各测一次），并报告均值与标准差或二项置信区间。

### 4.2 工业产线可靠性门槛（区别于学术演示）

如 [[post:vla-industrial-challenges|VLA模型在工业场景的落地挑战]] 所述，工业部署与学术基准的评价逻辑截然不同：

- **成功率长尾**：实验室 85% 成功率已足够论文亮点，但产线要求 99.9%+ 甚至连续数万次无故障（MTBF）。
- **最坏情况边界**：不仅看平均成功率，更要测“失败时的物理后果”——是否出现高速撞击桌面、过载报警或夹碎工件。
- **安全控制独立性**：任何基于 VLA 或视觉策略的真机验证，都必须运行在硬实时运动控制器、关节力矩限幅、碰撞检测与安全急停回路之上；**VLA 策略本身绝不能替代工业安全控制器**。

## 5. 评测核查清单（概念伪代码/脚本协议，未运行）

```python
# 概念示例（未运行）：标准化的真机评测记录数据结构
def evaluate_episode(policy, env, task_spec, seed, paired_layout):
    obs = env.reset(seed=seed, layout=paired_layout)
    latencies_ms = []
    max_force_n = 0.0
    for step in range(task_spec.max_steps):
        t0 = monotonic_ms()
        action = policy.predict(obs, task_spec.instruction)  # 应包含外部安全限幅
        latencies_ms.append(monotonic_ms() - t0)
        obs, done, info = env.step_with_safety_guard(action)
        max_force_n = max(max_force_n, info.ee_force_norm)
        if info.safety_triggered:
            return {'success': False, 'fail_mode': 'safety_stop', 'max_force_n': max_force_n}
        if done:
            return {'success': info.task_passed, 'steps': step + 1,
                    'p95_latency_ms': percentile(latencies_ms, 95),
                    'max_force_n': max_force_n}
    return {'success': False, 'fail_mode': 'timeout', 'max_force_n': max_force_n}
```

## 6. 与已有知识内容的关系

- 数据集前置：[[post:robot-training-data-oxe-droid-lerobot|Open X-Embodiment、DROID 与 LeRobot]] 说明了评测对象各自对应的训练数据分布。
- 工业落地对照：[[post:vla-industrial-challenges|VLA模型在工业场景的落地挑战]] 与 [[post:sim-to-real-gap|Sim-to-Real Gap]] 进一步展开了实验室到产线的鸿沟。
- 质量与过程控制类比：工业现场的长期稳定性监控逻辑可参考站内 [SPC 统计过程控制实验室](#/lab/spc-analysis) 与 [OEE 生产效率分析实验室](#/lab/oee-analysis)。

## 7. 参考文献与原始链接

1. Liu B., Zhu Y., Gao C., et al. *LIBERO: Benchmarking Knowledge Transfer for Lifelong Robot Learning*. NeurIPS 2023. [arXiv:2306.03310](https://arxiv.org/abs/2306.03310) | [站内论文条目](#/papers?kind=paper&target=pub-libero-2023)
2. Kim M. J., Pertsch K., Karamcheti S., et al. *OpenVLA: An Open-Source Vision-Language-Action Model*. CoRL 2024. [arXiv:2406.09246](http://arxiv.org/abs/2406.09246) | [站内论文条目](#/papers?kind=paper&target=paper-74)
3. Kim M. J., Finn C., Liang P. *Fine-Tuning Vision-Language-Action Models: Optimizing Speed and Success* (OpenVLA-OFT). RSS 2025. [arXiv:2502.19645](https://arxiv.org/abs/2502.19645) | [站内论文条目](#/papers?kind=paper&target=pub-openvla-oft-2025)
4. Mees O., Hermann L., Rosete-Beas E., Burgard W. *CALVIN: A Benchmark for Language-Conditioned Policy Learning for Long-Horizon Robot Manipulation Tasks*. IEEE RA-L, 2022. [GitHub](https://github.com/mees/calvin)
5. Nasiriany S., Maddukuri A., Zhang L., et al. *RoboCasa: Large-Scale Simulation of Everyday Tasks for Generalist Robots*. RSS 2024. [GitHub](https://github.com/robocasa/robocasa)
6. Li X., Hsu K., Gu J., et al. *Evaluating Real-World Robot Manipulation Policies in Simulation* (SIMPLER). CoRL 2024.

从评测协议进入[[post:vla-pretraining-posttraining-finetuning|VLA 训练对照]]及[[post:robot-learning-end-to-end-case|工程案例]]。
