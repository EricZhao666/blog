# 从传统三维重建到VGGT：视觉几何基础模型

## 1. 研究背景：SfM / MVS 的工程痛点

传统多视图三维重建遵循 **SfM（Structure-from-Motion）→ MVS（Multi-View Stereo）** 串联管线：先提取 SIFT/SuperPoint 特征点并做极线几何 RANSAC 匹配、三角化与稀疏 Bundle Adjustment（BA），再以已知相机位姿逐像素稠密深度匹配与融合。这套管线在无纹理墙面、少视角大基线或未标定相机条件下极易匹配断裂。

---

## 2. 视觉几何基础模型的四次范式跃迁

| 代表工作 | 核心表示与输入范围 | 解决的关键瓶颈 | 典型工程边界 |
| --- | --- | --- | --- |
| **[DUSt3R](#/papers?kind=paper&target=pub-dust3r-2023)** (`2312.14132`, CVPR 2024) | 成对视图 → 同一参考系下的**稠密三维点图（Pointmap）** | 不依赖已知内参/外参即可联合恢复深度、内参与相对位姿 | 仅原生处理图像对；多视图需额外全局对齐优化；CC BY-NC-SA 4.0 |
| **[MASt3R](#/papers?kind=paper&target=pub-mast3r-2024)** (`2406.09756`, ECCV 2024) | Pointmap + 稠密局部匹配特征头 | 将三维几何先验注入二维匹配，提升大视角变化下的像素对应精度 | 仍以双视图匹配为核心，常作为 [MASt3R-SLAM](#/papers?kind=paper&target=pub-mast3r-slam-2024) 前端 |
| **[VGGT](#/papers?kind=paper&target=pub-vggt-2025)** (`2503.11651`, CVPR 2025) | **1 到数百视图**交替注意力 Transformer（~1B） | 单次前馈联合输出相机内外参、深度图、点图与三维轨迹 | 显存随视图数增长；长序列仍需分块子图对齐（如 [VGGT-SLAM](#/papers?kind=paper&target=pub-vggt-slam-2025)） |
| **[Depth Anything 3](#/papers?kind=paper&target=pub-depth-anything-3-2025)** (`2511.10647`, 2025-11) | 任意视图统一 `depth-ray` 预测目标 | 单一普通 ViT 骨干同时覆盖单目深度、多视图几何与位姿恢复 | 需结合相机标定或真实深度确定绝对度量尺度 |

---

## 3. 必须区分的四类三维表达与三类系统概念

### 3.1 稀疏地图 vs 稠密点云 vs NeRF vs 3D Gaussian Splatting

| 表达形式 | 几何/外观特点 | 机器人操作适用性 |
| --- | --- | --- |
| **稀疏特征地图** | 仅保留关键角点三维坐标（如 ORB-SLAM3） | 适合定位，无法直接提供表面抓取几何 |
| **稠密点云 / TSDF 网格** | 显式表面采样与占用体积 | 最适合直接做碰撞检查、法向估计与 6-DoF 抓取候选生成 |
| **NeRF** | 连续神经辐射场，视角合成质量高但渲染/更新较慢 | 适合物体级少视图重建（如 FoundationPose 无模型分支） |
| **3D Gaussian Splatting (3DGS)** | 显式各向异性高斯椭球，实时光栅化渲染 | 兼具新视角合成与显式空间中心/协方差，正用于语义 3D 操作地图 |

### 3.2 三维重建 vs 视觉里程计（VO） vs 完整 SLAM

- **三维重建（SfM/VGGT/DA3）**：通常面向离线或准离线多帧几何恢复，核心指标是场景完整度与几何精度。
- **视觉里程计（VO）**：增量式估计相邻帧相机运动，关注局部轨迹光滑，无全局回环消漂移。
- **完整 SLAM**：在实时前端之上包含局部 BA、回环检测（Loop Closure）与全局图优化，保证大范围长时间运行不漂移。

---

## 4. 尺度、坐标对齐与几何退化

1. **相对尺度 vs 度量尺度**：纯单目或未标定多视图前馈模型天然存在全局尺度自由度（`Sim(3)` 7 自由度，含 3 旋转 + 3 平移 + 1 尺度因子 `s`），而真实机械臂抓取要求 `SE(3)`（`s ≡ 1` 的米制尺度）。
2. **射影对齐（Projective Alignment, `SL(4)`）**：当相机内参未知或焦距漂移时，不同子图间的几何偏差可能是射影畸变而非纯粹刚体/相似变换（详见 R1 专题 [[post:droid-slam-to-vggt-slam-learned-3d|从DROID-SLAM到VGGT-SLAM：学习型三维空间感知]]）。
3. **几何退化**：纯旋转无平移视差、所有场景点共面或动态物体占据画面主导时，前馈模型与 BA 都可能出现尺度塌缩或深度翻转；工程上建议接入轮式里程计/IMU 或机械臂正运动学已知末端位移作为尺度约束。

---

## 参考文献

1. Wang S., et al. *DUSt3R: Geometric 3D Vision Made Easy*. CVPR 2024. [arXiv:2312.14132](https://arxiv.org/abs/2312.14132) | [站内条目](#/papers?kind=paper&target=pub-dust3r-2023)
2. Leroy V., Cabon Y., Revaud J. *Grounding Image Matching in 3D with MASt3R*. ECCV 2024. [arXiv:2406.09756](https://arxiv.org/abs/2406.09756) | [站内条目](#/papers?kind=paper&target=pub-mast3r-2024)
3. Wang J., et al. *VGGT: Visual Geometry Grounded Transformer*. CVPR 2025. [arXiv:2503.11651](https://arxiv.org/abs/2503.11651) | [站内条目](#/papers?kind=paper&target=pub-vggt-2025)
4. Lin H., et al. *Depth Anything 3: Recovering the Visual Space from Any Views*. 2025. [arXiv:2511.10647](https://arxiv.org/abs/2511.10647) | [站内条目](#/papers?kind=paper&target=pub-depth-anything-3-2025)
