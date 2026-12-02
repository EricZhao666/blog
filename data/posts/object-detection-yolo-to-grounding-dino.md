# 从YOLO到Grounding DINO：目标检测与开放词汇识别

## 1. 研究背景与问题定义

在机器人抓取系统中，目标检测负责回答 **“图像里有什么（What）以及它们大致在哪里（2D Bounding Box）”**。工业工位通常面对固定几类工件，要求毫秒级延迟与高召回；而家庭与开放仓储环境则可能遇到从未进入训练集的新物体，需要用自然语言描述进行**开放词汇检测（Open-Vocabulary / Open-Set Detection）**。

---

## 2. 检测范式演进：Anchor-Based → Anchor-Free → 集合预测

### 2.1 YOLO 与单阶段 CNN 检测

2015 年 [YOLO](#/papers?kind=paper&target=pub-yolo-2015)（Redmon et al., `arXiv:1506.02640`）将图像划分为 `S×S` 网格，把目标检测统一为单次前向回归任务，摆脱了 R-CNN 系列的候选框枚举开销。现代单阶段检测器（如 YOLOv8/v11 等 Anchor-Free 变体）进一步去除预设 Anchor 尺寸超参，直接预测特征图网格点到四条边的距离 `(l, t, r, b)` 与分类置信度，并结合 CIoU / Distribution Focal Loss 提升边界框定位精度，仍需要 NMS（非极大值抑制）消除重叠框。

### 2.2 DETR：集合预测与二分图匹配

[DETR](#/papers?kind=paper&target=pub-detr-2020)（Carion et al., ECCV 2020, `arXiv:2005.12872`）首次用 Transformer 编解码器替代 Anchor 与 NMS。它维护固定数量 `N`（例如 `N=100`）的可学习 **Object Queries**，通过全局自注意力避免同一目标被重复预测，并在训练阶段使用**匈牙利算法（Hungarian Matching）**寻找预测集合 `ŷ` 与真值集合 `y`（用空类 `∅` 补齐到长度 `N`）之间的最小代价二分匹配：

```text
σ̂ = argmin_{σ ∈ S_N} Σ_{i=1..N} L_match(y_i, ŷ_{σ(i)})
L_match = -1_{c_i ≠ ∅} · p̂_{σ(i)}(c_i) + 1_{c_i ≠ ∅} · L_box(b_i, b̂_{σ(i)})
```

其中 `L_box` 为 L1 损失与广义交并比（GIoU）损失的加权和。

### 2.3 Grounding DINO：文本条件化开放集检测

DETR 的分类头只能输出固定维度的封闭类别索引。[Grounding DINO](#/papers?kind=paper&target=pub-grounding-dino-2023)（Liu et al., ECCV 2024, `arXiv:2303.05499`）将 DINO 检测器与视觉-语言接地预训练结合，在三个阶段完成图文紧耦合：

```text
图像骨干特征 ──┐
               ├──► 特征增强器 (双向 Cross-Attention) ──► 语言引导 Query 选择 ──► 跨模态解码器 ──► 框 + 词元相似度
文本骨干特征 ──┘
```

1. **Feature Enhancer**：图像多尺度特征与文本词元特征通过 Deformable Self-Attention 与双向 Cross-Attention 交互。
2. **Language-Guided Query Selection**：不再随机初始化 Query，而是挑选与输入文本最相关的图像特征作为初始 Object Queries。
3. **Cross-Modality Decoder**：每个解码层同时对图像特征和文本词元做 Cross-Attention，输出框位置及与文本子词（Token）的相似度分数，从而支持 `"the red mug on the left"` 等开放短语。

---

## 3. 评价指标的严格口径

在机器人工程评审中，必须分清以下指标边界：

| 指标 | 定义公式 | 机器人操作语义 |
| --- | --- | --- |
| **IoU** | `Area(B_pred ∩ B_gt) / Area(B_pred ∪ B_gt)` | 框位置重叠度；对细长斜放物体（如扳手）轴对齐框会包含大量背景 |
| **Precision / Recall** | `TP / (TP + FP)` 与 `TP / (TP + FN)` | 误检（FP）会导致抓空或碰撞夹爪；漏检（FN）导致目标遗漏 |
| **AP@0.5 / mAP@[0.5:0.95]** | 不同置信度阈值下 P-R 曲线面积及多 IoU 阈值均值 | 离线基准均值不能直接反映特定工位的极小目标/强反光失效模式 |

---

## 4. 2025–2026 代表性进展与工程选型

2025–2026 年开放词汇感知正进一步向**概念级检测分割一体化**与**边缘端轻量实时化**演进：例如 Meta 的 [SAM 3](#/papers?kind=paper&target=pub-sam3-2025)（`arXiv:2511.16719`, 2025-11）已将“名词短语检测”与“实例分割/视频跟踪”统一至同一 Presence Head 框架；同时实时开放词汇检测（如 YOLO-World / Grounding DINO 蒸馏变体）持续压缩文本编码开销。

| 场景特征 | 推荐方案 | 理由与合规提示 |
| --- | --- | --- |
| **工业固定工位（5–30 类零件，节拍 < 20 ms）** | YOLOv8/v11 或 RT-DETR 微调 | 吞吐高、TensorRT 部署成熟；注意 Ultralytics 采用 **AGPL-3.0**，闭源商业需购企业授权 |
| **开放环境 / 零样本多类物体定位** | Grounding DINO / SAM 3（PCS） | 无需为新物体重训检测头；Apache 2.0（Grounding DINO）商业友好 |
| **细长斜放物体或密集堆叠抓取** | 旋转框检测（OBB）或直接转入分割+点云 | 水平 2D 框会混入邻近物体与桌面点云 |

---

## 5. 局限与风险

1. **提示词敏感性**：开放词汇检测的召回率受英文名词短语措辞影响（如 `"stainless steel cup"` vs `"mug"`），建议结合预设同义词表或上层 VLM 校验。
2. **2D 框不等于可抓取区域**：检测框中心可能落在物体镂空处（如杯把空隙）或被其他物体遮挡的区域，必须交给 [[post:segment-anything-sam-to-sam3|实例分割]] 与 [[post:rgbd-pointcloud-open3d-processing|三维点云分析]] 做进一步过滤。

---

## 参考文献

1. Redmon J., et al. *You Only Look Once: Unified, Real-Time Object Detection*. CVPR 2016. [arXiv:1506.02640](https://arxiv.org/abs/1506.02640) | [站内条目](#/papers?kind=paper&target=pub-yolo-2015)
2. Carion N., et al. *End-to-End Object Detection with Transformers*. ECCV 2020. [arXiv:2005.12872](https://arxiv.org/abs/2005.12872) | [站内条目](#/papers?kind=paper&target=pub-detr-2020)
3. Liu S., et al. *Grounding DINO: Marrying DINO with Grounded Pre-Training for Open-Set Object Detection*. ECCV 2024. [arXiv:2303.05499](https://arxiv.org/abs/2303.05499) | [站内条目](#/papers?kind=paper&target=pub-grounding-dino-2023)
4. Carion N., et al. *SAM 3: Segment Anything with Concepts*. 2025. [arXiv:2511.16719](https://arxiv.org/abs/2511.16719) | [站内条目](#/papers?kind=paper&target=pub-sam3-2025)
