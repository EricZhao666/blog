# Depth Anything与度量深度估计：从二维图像恢复空间距离

## 1. 研究背景与四类物理测距机制

机械臂要在三维空间抓取，必须获知目标表面到相机的真实物理距离 `Z`（单位：米）。工程上常见四类深度获取路径：

| 机制 | 物理原理 | 典型优势 | 典型失效场景 |
| --- | --- | --- | --- |
| **主动双目（Stereo + IR Pattern）** | 投射散斑辅助左右目匹配视差 `d` | 室内外通用、近距分辨率较好 | 强逆光、纯白无纹理（投射器失效时）、镜面/透明 |
| **结构光（Structured Light）** | 投射编码光栅解算三角测量 | 近距离静物表面精度高 | 强环境红外光（室外阳光）、多相机互相干扰 |
| **ToF（飞行时间）** | 调制光往返相位差 / 脉冲时间 | 无纹理平面稳定、无基线遮挡 | 多路径反射（墙角/反光桌面）、远距离信噪比下降 |
| **单目深度估计（MDE）** | 仅凭单帧 RGB 学习先验推断深度 | 仅需普通 RGB、可补全透明/反光缺洞 | 存在本质尺度歧义（小模型放大 vs 真实物体） |

---

## 2. 双目几何核心关系与数值边界

对于经极线校正（Stereo Rectification）的标准平行双目系统，基线长度 `B`（单位：m）、焦距 `f`（单位：px）、左右像素视差 `d = u_L - u_R`（单位：px），空间深度 `Z` 满足：

```text
Z = (f · B) / d
```

**工程边界条件**：
- **单位严格一致**：`f` 若以像素计，`d` 也必须以像素计，此时 `Z` 的单位与基线 `B` 完全一致（同为米或毫米）。
- **视差趋近于零的奇异性**：深度灵敏度满足 `|∂Z / ∂d| = Z² / (f · B)`。当 `d → 0`（远距离目标或弱纹理误匹配导致 `d ≤ 0`）时，深度估计呈平方级发散甚至除以零；工程实现必须设置最小有效视差阈值 `d_min` 与有效量程 `[Z_min, Z_max]` 掩码过滤。

---

## 3. 相对深度 vs 度量深度：不可混用的两条边界

1. **相对深度（Affine-Invariant / Relative Depth）**：网络仅输出尺度与平移未知的视差或逆深度 `d_rel`，与真实深度之间差一个未知仿射变换 `Z_true ≈ a · (1 / d_rel) + b`（或线性尺度 `s · Z_rel`）。**严禁将未经尺度校准的相对深度直接代入反投影公式 `(u - cx)Z / fx` 送给机械臂运动学求解！**
2. **度量深度（Metric Depth）**：输出直接以米为单位的绝对物理深度。单目图像本身缺少绝对尺度约束，学习型度量深度模型要么依赖固定训练域的先验物体尺寸与相机参数（内参微调），要么在模型内部显式建模相机射线几何。

---

## 4. Depth Anything V1 / V2 / 3 与 UniDepth 技术脉络

| 模型 | 核心定位 | 关键技术创新 | 度量尺度能力 |
| --- | --- | --- | --- |
| **[Depth Anything](#/papers?kind=paper&target=pub-depth-anything-2024)** (`2401.10891`, CVPR 2024) | 通用相对深度基础模型 | 数据引擎自动标注 ~62M 无标注图像 + DINOv2 语义对齐损失 | 基础版为相对深度；需在 NYUv2/KITTI 等数据集微调成度量版 |
| **[Depth Anything V2](#/papers?kind=paper&target=pub-depth-anything-v2-2024)** (`2406.09414`, NeurIPS 2024) | 高细节、高效率深度估计 | 主训练完全改用**高精度合成数据**训练 DINOv2-Giant 教师模型，再蒸馏至 25M–1.3B 学生模型 | 提供相对深度及微调后的度量深度 checkpoint（注意 Base/Large/Giant 为 CC BY-NC 4.0） |
| **[UniDepth](#/papers?kind=paper&target=pub-unidepth-2024)** (`2403.18913`, CVPR 2024) | **通用单目度量深度** | **Self-Promptable Camera Module** + 伪球面表示（Pseudo-Spherical Representation）解耦相机内参与深度 | 无需已知内参即可直接输出度量级 3D 点云 |
| **[Depth Anything 3](#/papers?kind=paper&target=pub-depth-anything-3-2025)** (`2511.10647`, 2025-11) | **任意视图几何恢复** | 统一 `depth-ray` 预测目标 + 单一普通 ViT 骨干，支持单图、多图与视频联合估计深度及相机位姿 | 支持已知/未知相机下的多视图一致几何恢复 |

---

## 5. 深度不确定性与传感器交叉验证

在机械臂物理抓取中，若使用单目度量深度或利用学习模型修补 RGB-D 传感器在反光/透明物体上的深度空洞（如 [ClearGrasp](#/papers?kind=paper&target=pub-cleargrasp-2019)），建议执行以下工程交叉验证：

1. **桌面背景锚定对齐（Scale-Shift Alignment）**：利用视觉分割掩膜选取可靠桌面背景像素，通过物理 RGB-D 传感器的有效深度值，对单目预测图做最小二乘/RANSAC 尺度与偏移拟合，再替换透明/反光物体区域缺失深度。
2. **多模态一致性检查**：若学习深度与物理传感器在有效非空洞区域的中位残差超过预设阈值（如 `> 2 cm`），触发告警并拒绝自动抓取，防止尺度漂移引发桌面撞击。

---

## 参考文献

1. Yang L., et al. *Depth Anything: Unleashing the Power of Large-Scale Unlabeled Data*. CVPR 2024. [arXiv:2401.10891](https://arxiv.org/abs/2401.10891) | [站内条目](#/papers?kind=paper&target=pub-depth-anything-2024)
2. Yang L., et al. *Depth Anything V2*. NeurIPS 2024. [arXiv:2406.09414](https://arxiv.org/abs/2406.09414) | [站内条目](#/papers?kind=paper&target=pub-depth-anything-v2-2024)
3. Lin H., et al. *Depth Anything 3: Recovering the Visual Space from Any Views*. 2025. [arXiv:2511.10647](https://arxiv.org/abs/2511.10647) | [站内条目](#/papers?kind=paper&target=pub-depth-anything-3-2025)
4. Piccinelli L., et al. *UniDepth: Universal Monocular Metric Depth Estimation*. CVPR 2024. [arXiv:2403.18913](https://arxiv.org/abs/2403.18913) | [站内条目](#/papers?kind=paper&target=pub-unidepth-2024)
