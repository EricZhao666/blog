# 从SAM到SAM 3：提示分割、视频跟踪与概念感知

## 1. 研究背景与问题定义

2D 检测框只能粗略框出物体范围，当机械臂需要在杂乱桌面抓取紧挨着的物体时，矩形框内的背景桌面与相邻物体像素会污染后续点云质心、PCA 主轴与碰撞检测。**像素级实例分割**通过输出二值掩膜 `M ∈ {0, 1}^{H×W}`，把目标物体从背景中精确剥离出来。

---

## 2. SAM、SAM 2 与 SAM 3 的真实技术区别

| 模型 | 发布时间与论文 | 核心任务与提示方式 | 关键架构机制 | 训练数据规模 |
| --- | --- | --- | --- | --- |
| **SAM** | 2023-04 (`arXiv:2304.02643`) | 单帧**可提示图像分割**（点、框、粗掩膜） | ViT-H/L/B 图像编码器 + 提示编码器 + 轻量双向 Transformer 掩膜解码器（含 IoU 预测与多义性 3-mask 输出） | **SA-1B**：11M 图像、1B+ 掩膜 |
| **SAM 2** | 2024-08 (`arXiv:2408.00714`) | **图像与视频统一分割跟踪**（跨帧传播记忆） | 层次化 Hiera 编码器 + **流式记忆库（Memory Bank）与 Memory Attention** + 遮挡头（Occlusion Head） | **SA-V**：50.9K 视频、600K+ 掩膜轨迹 |
| **SAM 3** | 2025-11 (`arXiv:2511.16719`) | **可提示概念分割（PCS）**（短语、图像样例、点/框） | 在图像/视频跟踪基础上引入**文本/样例概念提示**与独立 **Presence Head**，解耦“目标是否存在”与“实例定位” | **SA-Co** 概念分割数据引擎与基准 |

### 2.1 三代演进的机器人工程含义

1. **SAM（2023）** 本身**不理解语义类别**——它只回答“点/框内部是什么物体”，因此必须依赖人工点击或外部检测器提供框提示。
2. **SAM 2（2024）** 引入流式记忆机制，把前一帧分割结果编码进 Memory Bank，在机械臂移动（尤其是 Eye-in-Hand 相机接近目标）时无需每帧重新检测，即可稳定跟踪同一目标实例，并处理短暂遮挡。
3. **SAM 3（2025）** 则直接支持用名词短语（如 `"blue cup"`）在图像或视频中同时检测、分割并跟踪匹配该概念的**所有实例**，从架构上打通了开放词汇检测与分割跟踪。

---

## 3. Grounded SAM 与“掩膜 → 目标点云”流水线

在 SAM 1/2 生态中，工程上最成熟的开源组合是 [Grounded SAM](#/papers?kind=paper&target=pub-grounded-sam-2024)（`arXiv:2401.14159`）：先由 Grounding DINO 根据文本输出候选框，再把候选框批量送入 SAM/SAM 2 解码出精确掩膜。

从目标掩膜 `M` 提取目标三维点云的标准流程如下（伪代码）：

```python
# 伪代码（未运行）：掩膜裁剪对齐后的 RGB-D 深度图并反投影为目标点云
# 前提：depth_aligned 已对齐到 RGB 坐标系，且 (u, v) 已去畸变
mask_eroded = erode(mask, kernel_3x3)          # 腐蚀 1-2 像素，削弱边缘深度飞点
valid = mask_eroded & (depth_aligned > z_min) & (depth_aligned < z_max)
u_idx, v_idx = where(valid)
Z = depth_aligned[v_idx, u_idx] * depth_scale  # 转换为米
X = (u_idx - cx) * Z / fx
Y = (v_idx - cy) * Z / fy
object_points = stack([X, Y, Z], axis=-1)
```

---

## 4. 遮挡、反光、透明物体与边缘误差

1. **掩膜边缘“飞点（Flying Pixels）”**：RGB 掩膜边缘常常包含 1–2 像素的前后景混合区域，对应结构光/双目深度图中处于物体边缘悬崖上的错误插值深度。**工程必做**：对掩膜做 1–3 像素形态学腐蚀，或随后在点云阶段执行统计离群点去除。
2. **反光金属与透明玻璃**：即使 SAM 把玻璃杯轮廓分割得非常完美，常规 RGB-D 相机在玻璃表面依然返回 `Z = 0` 或穿透到桌面背景的错误深度（见 [ClearGrasp](#/papers?kind=paper&target=pub-cleargrasp-2019) 对透明物体深度补全的研究，以及 [[post:depth-anything-metric-depth-estimation|深度估计专题]]）。
3. **语义置信度 ≠ 抓取成功率**：SAM 输出的 `predicted_iou = 0.98` 仅衡量二维像素掩膜内部一致性；它既不知道物体底部是否被桌面胶带粘住，也不知道目标点云背面是否有严重自遮挡或夹爪碰撞。

---

## 参考文献

1. Kirillov A., et al. *Segment Anything*. ICCV 2023. [arXiv:2304.02643](https://arxiv.org/abs/2304.02643) | [站内条目](#/papers?kind=paper&target=pub-sam-2023)
2. Ravi N., et al. *SAM 2: Segment Anything in Images and Videos*. ICLR 2025. [arXiv:2408.00714](https://arxiv.org/abs/2408.00714) | [站内条目](#/papers?kind=paper&target=pub-sam2-2024)
3. Carion N., et al. *SAM 3: Segment Anything with Concepts*. 2025. [arXiv:2511.16719](https://arxiv.org/abs/2511.16719) | [站内条目](#/papers?kind=paper&target=pub-sam3-2025)
4. Ren T., et al. *Grounded SAM: Assembling Open-World Models for Diverse Visual Tasks*. 2024. [arXiv:2401.14159](https://arxiv.org/abs/2401.14159) | [站内条目](#/papers?kind=paper&target=pub-grounded-sam-2024)
5. Sajjan S., et al. *ClearGrasp: 3D Shape Estimation of Transparent Objects for Manipulation*. ICRA 2020. [arXiv:1910.02550](https://arxiv.org/abs/1910.02550) | [站内条目](#/papers?kind=paper&target=pub-cleargrasp-2019)
