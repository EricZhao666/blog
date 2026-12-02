# 平面机器人抓取检测：GG-CNN与GR-ConvNet

## 1. 研究背景与 4-DoF 平面抓取参数化

在桌面垂直向下抓取（Top-Down Grasping）场景中，夹爪接近方向固定垂直于桌面（`-Z_base`），此时只需确定图像空间中的**平面抓取矩形**：

```text
g = (u, v, θ, w, q)
```

其中 `(u, v)` 为抓取中心像素坐标，`θ ∈ [-π/2, π/2)` 为夹爪闭合轴在图像平面内的旋转角，`w` 为像素或物理夹爪开合宽度，`q ∈ [0, 1]` 为该位置成功抓取的质量置信度。结合顶部已知桌面深度或深度图像素 `(u, v) → Z`，即可反投影恢复出 4-DoF 物理抓取姿态 `(X, Y, Z, yaw)`。

---

## 2. 核心数学技巧：为什么预测 `cos(2θ)` 与 `sin(2θ)`？

二指平行夹爪在物理上具有 **180° 旋转对称性**：抓取角 `θ = +90°` 与 `θ = -90°` 对应完全相同的物理抓取姿态！如果让神经网络直接回归标量角度 `θ ∈ [-π/2, π/2)`，就会在边界处发生灾难性的数值跳变（`-89°` 和 `+89°` 物理上只差 `2°`，L1/L2 损失却极大）。

为此，[GG-CNN](#/papers?kind=paper&target=pub-ggcnn-2018) 与 [GR-ConvNet](#/papers?kind=paper&target=pub-grconvnet-2019) 均将角度映射为倍角单位向量：

```text
c = cos(2θ),   s = sin(2θ)
```

- 当 `θ = +π/2` 与 `θ = -π/2` 时，`2θ = ±π`，`cos(±π) = -1`、`sin(±π) = 0` 完全重合，**彻底消除了周期边界不连续性**；
- 推理解码时通过四象限反正切还原唯一主值角：
  ```text
  θ = 0.5 · atan2(s, c)  ∈ [-π/2, π/2]
  ```

---

## 3. GG-CNN 与 GR-ConvNet 架构对比

| 维度 | [GG-CNN](#/papers?kind=paper&target=pub-ggcnn-2018) (Morrison et al., RSS 2018) | [GR-ConvNet](#/papers?kind=paper&target=pub-grconvnet-2019) (Kumra et al., IROS 2020) |
| --- | --- | --- |
| **输入模态** | 单通道归一化深度图 | RGB + Depth（4 通道，也支持仅 Depth 或仅 RGB） |
| **网络结构** | 极轻量全卷积编码器-解码器（约 62k 参数级） | 卷积下采样 + **多层残差块（Residual Blocks）** + 转置卷积上采样 |
| **输出图** | 像素级 `Q_map`、`cos(2θ)_map`、`sin(2θ)_map`、`W_map` | 像素级对称抓取 `Quality`、`Angle (cos/sin)`、`Width` 图像 |
| **工程优势** | 推理速度可达 ~50 Hz，适合 Eye-in-Hand 实时闭环视觉伺服追踪 | 残差结构表达能力更强，在多物体杂乱桌面表现更稳定 |

> **工程口径提醒**：本站如存在历史项目或代码库中的 `GRCNN` 相关实现，均代表对应工程或课程的独立实现版本，**不应与公开学术论文 GR-ConvNet（`arXiv:1909.04810`）的官方代码库默认视为完全一致**，参数配置、输入通道与后处理阈值需按实际代码分别核对。

---

## 4. Cornell 与 Jacquard 数据集口径

- **Cornell Grasping Dataset**：约 1,035 张真实桌面 RGB-D 图像（单物体为主，人工矩形标注），采用物体级或图像级 5 折交叉验证；注意该数据集未附带标准开源许可证文本（`UNKNOWN`）。
- **Jacquard Dataset**：基于仿真生成的 54k+ 场景与上百万自动物理验证抓取标注，覆盖更丰富的物体姿态，但受限于**学术/非商用 EULA**，不可直接用于商业产品训练或再分发。

---

## 5. 固定顶部 RGB-D 相机平面抓取算法流程（伪代码）

```python
# 伪代码（未运行）：固定顶部 Eye-to-Hand 平面抓取执行流程
# 1. 对齐 RGB-D 与深度修复（裁剪 ROI 到工作台区域，填充小空洞）
rgb_crop, depth_crop = crop_and_preprocess(rgb, depth_aligned, roi_box)
# 2. 网络前向预测四个稠密特征图
q_map, cos_map, sin_map, w_map = model(rgb_crop, depth_crop)
q_smooth = gaussian_blur(q_map, sigma=2.0)
# 3. 若结合分割掩膜，仅在目标掩膜内部寻找峰值
if target_mask is not None:
    q_smooth = q_smooth * target_mask
v_best, u_best = argmax_2d(q_smooth)
theta = 0.5 * atan2(sin_map[v_best, u_best], cos_map[v_best, u_best])
width_px = w_map[v_best, u_best]
# 4. 像素反投影与宽度物理换算（使用去畸变坐标与 Z）
Z = median_depth_patch(depth_crop, u_best, v_best, radius=2)
X = (u_full - cx) * Z / fx
Y = (v_full - cy) * Z / fy
width_m = width_px * (Z / fx)
# 5. 经 T_base_camera 变换到机械臂基座，并检查 IK 与夹爪开合范围 [w_min, w_max]
```

---

## 6. 检测精度 ≠ 物理执行成功率

在 Cornell/Jacquard 离线评测中，预测矩形与任一真值矩形满足“角度差 `< 30°` 且 Jaccard 指数 `> 0.25`”即计为正确。但真实机械臂抓取失败往往来自**离线指标未衡量的物理因素**：
1. **深度缺失或偏高/偏低**：黑色吸光或反光物体导致深度 `Z` 失真，夹爪抓空或撞击桌面；
2. **邻近物体碰撞**：`q_map` 峰值点两侧没有足够空间容纳指尖张开宽度；
3. **非垂直物体滑移**：斜坡或大曲率物体仅靠垂直向下 4-DoF 抓取会产生侧向挤推，此时必须升级到 [[post:6d-grasp-detection-contact-graspnet-anygrasp|六自由度空间抓取]]。

---

## 参考文献

1. Morrison D., Corke P., Leitner J. *Closing the Loop for Robotic Grasping: A Real-time, Generative Grasp Synthesis Approach*. RSS 2018. [arXiv:1804.05172](https://arxiv.org/abs/1804.05172) | [站内条目](#/papers?kind=paper&target=pub-ggcnn-2018)
2. Kumra S., Joshi S., Sahin F. *Antipodal Robotic Grasping using Generative Residual Convolutional Neural Network*. IROS 2020. [arXiv:1909.04810](https://arxiv.org/abs/1909.04810) | [站内条目](#/papers?kind=paper&target=pub-grconvnet-2019)
