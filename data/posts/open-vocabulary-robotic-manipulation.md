# 开放词汇机器人操作：从视觉语言感知到任务级抓取

## 1. 研究背景与核心挑战

当用户发出自然语言指令 `“把靠近桌边的白色陶瓷杯拿到托盘里，抓杯身不要碰杯口”` 时，机器人不仅要完成开放词汇目标定位，还要把**语言中的部件约束、空间介词（靠近、内部、上方）与物理避障动作**连成完整任务。

---

## 2. 三大代表性模块化操作范式（2021–2024）

| 方法 | 核心架构 | 空间与语言耦合方式 | 主要适用边界 |
| --- | --- | --- | --- |
| **[CLIPort](#/papers?kind=paper&target=pub-cliport-2021)** (`2109.12098`, CoRL 2021) | 双流 **What (CLIP) + Where (Transporter)** | 在正交俯视图上做端到端像素级 Pick-and-Place 等变热图预测 | 适合固定俯视桌面二维平面拾取放置，不直接处理三维自由视角障碍 |
| **[VoxPoser](#/papers?kind=paper&target=pub-voxposer-2023)** (`2307.05973`, CoRL 2023) | **LLM 生成代码 + VLM 接地 → 3D 价值图** | 在三维体素栅格中组合生成 Affordance（吸引）与 Constraint（排斥）势场，交由轨迹规划器求解 | 零样本可组合空间约束，依赖准确的体素语义分割与路径优化 |
| **[OK-Robot](#/papers?kind=paper&target=pub-ok-robot-2024)** (`2401.12202`, RSS 2024) | 开源视觉语言地图 + **Lang-SAM + AnyGrasp** | 先用开放词汇体素地图导航到目标附近，再用 Lang-SAM 掩膜筛选 AnyGrasp 候选并执行拾放 | 在零任务微调下验证了开放知识模块化系统的真实家庭泛化能力 |

---

## 3. 2025–2026 前沿演进：部件级抓取与 3D 基础策略

2025–2026 年的研究进一步弥补“只抓物体整体”和“纯二维感知缺失深度”的短板：

1. **概念/部件级开放词汇抓取**：如 [SAM 3](#/papers?kind=paper&target=pub-sam3-2025)（`arXiv:2511.16719`）支持短语级概念分割与实例存在性校验；而 2025 年的 **AnyPart**（`arXiv:2509.13038`）将开放词汇部件分割与 6-DoF 抓取预测结合，支持“抓马克杯把手”或“抓刀具柄部”等细粒度指令。
2. **三维基础操作策略（3D Foundation Policy）**：如 [FP3](#/papers?kind=paper&target=pub-fp3-2025)（`arXiv:2503.08950`, 2025-03）直接在 ~1.3B 参数规模的 Diffusion Transformer 中以三维点云作为核心观测模态，在大规模三维轨迹上预训练后实现跨视角与少样本快速微调。

---

## 4. 模块化开放词汇操作 vs 端到端 VLA

| 对比维度 | 模块化管线（Grounded SAM + 6-DoF Grasp + 规划） | 端到端 VLA（[[post:vla-evolution-rt1-to-pi07|RT-2 / OpenVLA / π₀.₅]]） |
| --- | --- | --- |
| **可调试性** | 高：可独立检查语言框选、掩膜、点云、抓取分数与规划轨迹 | 低：动作耦合在隐空间中 |
| **长程与柔顺接触** | 弱于端到端策略（如折衣、插拔线束难以只靠几何原语表达） | 强：动作块流匹配可直接学习连续力/位耦合轨迹 |
| **安全约束** | 显式碰撞体、可达域与速度/力矩上限硬约束 | 必须依赖外部安全监控或分层底层控制器 |

---

## 5. 语言理解正确 ≠ 动作执行安全

工程落地必须坚守这条原则：**哪怕 Grounding DINO + SAM 3 100% 精准框出了 `"glass beaker"`，后续抓取仍可能因为透明深度空洞、周边碰撞、抓取重量超载或物体倾倒风险而造成损坏**。任何语言驱动的开放词汇任务，都必须经过物理几何、可达性与力矩安全门禁的独立校验。

---

## 参考文献

1. Shridhar M., Manuelli L., Fox D. *CLIPort: What and Where Pathways for Robotic Manipulation*. CoRL 2021. [arXiv:2109.12098](https://arxiv.org/abs/2109.12098) | [站内条目](#/papers?kind=paper&target=pub-cliport-2021)
2. Huang W., et al. *VoxPoser: Composable 3D Value Maps for Robotic Manipulation with Language Models*. CoRL 2023. [arXiv:2307.05973](https://arxiv.org/abs/2307.05973) | [站内条目](#/papers?kind=paper&target=pub-voxposer-2023)
3. Liu P., et al. *OK-Robot: What Really Matters in Integrating Open-Knowledge Models for Robotics*. RSS 2024. [arXiv:2401.12202](https://arxiv.org/abs/2401.12202) | [站内条目](#/papers?kind=paper&target=pub-ok-robot-2024)
4. Yang R., Chen G., Wen C., Gao Y. *FP3: A 3D Foundation Policy for Robotic Manipulation*. 2025. [arXiv:2503.08950](https://arxiv.org/abs/2503.08950) | [站内条目](#/papers?kind=paper&target=pub-fp3-2025)

当任务的低层操作需要学习时，可对照[[post:vla-pretraining-posttraining-finetuning|VLA 训练协议]]并用[[post:robot-learning-end-to-end-case|工程案例]]设计验收。
