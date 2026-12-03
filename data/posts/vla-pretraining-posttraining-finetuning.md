# VLA 模型预训练、后训练与微调

[[post:vla-architecture-vision-llm-action-head|R1 VLA 架构专题]]介绍视觉编码、语言骨干和动作头。本篇关注每阶段实际更新的参数、batch 路由、动作接口和训练发布证据。用同一候选 checkpoint 对照任务内适配和通用能力变化。

## 预训练和动作表示

语言/图文 batch 训练视觉语义；机器人 batch 增加本体状态、任务文本、动作块和机构标识。若 tokenizer 将动作离散化，先按机构和动作定义归一化，再转 token 序列。FAST 用时域动作块的 DCT 系数、量化和 BPE 压缩。动作块数字化后仍需测重构误差，例如夹爪切换或快速接触这类高频动作。连续流头接受带噪动作、观测及 τ，监督是[[post:flow-matching-robot-actions|条件速度]]。

```text
pixels      [B,N_cam,C,H_img,W_img]
input_ids   [B,L]， language/vision tokens
logits      [B,L,V]，V 为词表大小，按训练标签位对齐移位
A           [B,H,D_a]，正确机构的动作
a_valid     [B,H,D_a]，有效位置与自由度
L_action_CE = −Σ_mask log p(token_j | prompt, token_<j) / Σ_mask
L_mix       = w_vl L_vl + w_token L_action_CE + w_flow L_flow
```

L_mix 是可选组合示意。各来源有独立样本权重、归约分母及梯度路由，未提供某监督的样本不参与其分母。若 CE 被长文本支配，可分别记录每流 token 数、动作样本数和有效机构维数。[Knowledge Insulation](#/papers?kind=paper&target=pub-knowledge-insulation-2025)研究联合训练连续动作专家与 VLM，通过梯度隔离防止连续动作专家的梯度破坏骨干，而动作 token 等训练信号仍更新骨干。只冻结骨干时应在优化器和反向图检查所有可训练参数。

## 选择后训练路径

| 路径 | 改动 | 验证对象 |
| --- | --- | --- |
| 冻结骨干、训练新动作头 | 适配新动作空间和低预算 | 单回合过拟合、同任务重现、语言敏感性 |
| LoRA 或部分解冻 | 低秩或选定投影适配 | adapter 内存、合并前后输出、旧任务遗忘 |
| 全量微调 | 所有或大部可训练权重 | 固定预训练对照、梯度规模、分布外回归 |
| 示教纠偏与奖励后训练 | 收集部署分布上的数据、记录策略版本 | 数据滞后、接管率、成功和恢复 |

LoRA 用 W′=W+(α/r)BA，B∈R^(d_out×r)、A∈R^(r×d_in)。冻结基权重时仍有激活显存；配合低精度和梯度累积须记录真正的 optimizer step。新 action head 需要独立保存，尤其是 adapter 恢复包含 action head、归一化器和 processor 的场景。任务泛化下降时，比较语言 prompt 数据混合比例和梯度开关前后的对照。

[OpenVLA-OFT](#/papers?kind=paper&target=pub-openvla-oft-2025)提供并行解码和连续动作的微调范例，[π*₀.₆ / RECAP](#/papers?kind=paper&target=pub-pi-star-06-2025)用经验及优势条件后训练。[SOP](#/papers?kind=paper&target=pub-sop-2026)将 HG-DAgger 或 RECAP 放进分布式采集与学习循环。对持续采集系统记录 actor 版本、样本来源、接管与奖励版本，按回合固定策略切换点，再通过影子执行、回放和独立验证决定升版。

```text
基座版本 → 数据条目与动作协议 → 分流监督与更新项 → 验证快照
→ 导出 processor / normalizer / head / adapter → 同接口冷启动回放
→ 固定初态闭环测试 → 保留旧版本回退
```

部署成了错误机构、数据集统计值泄漏或动作恢复出现饱和时，先做一个已知动作的 encode→decode 往返。再将开放词汇、未见布置、异机器人、失败恢复分开验收。官方 [FAST tokenizer](https://huggingface.co/physical-intelligence/fast)、[openpi](https://github.com/Physical-Intelligence/openpi)、[OpenVLA-OFT](https://github.com/moojink/openvla-oft)分别提供 checkpoint 或微调入口，以各仓库和模型卡为准。[FAST 论文](#/papers?kind=paper&target=pub-fast-tokenizer-2025)与[[post:evaluating-vla-benchmarks-generalization-real-robot|R1 VLA 评测]]可核对实验口径，[工业场景 VLA 项目](#/project/vla-industrial)与[[post:robot-policy-inference-deployment|部署验收]]可用于接口对照。

模型选型见[[post:vla-evolution-rt1-to-pi07|R1 VLA 演进]]，语言定位和任务级接口见[[post:open-vocabulary-robotic-manipulation|R2 开放词汇操作]]。
