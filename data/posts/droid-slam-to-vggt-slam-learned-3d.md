# 从DROID-SLAM到VGGT-SLAM：学习型三维空间感知

在 [[post:deep-learning-in-slam|深度学习在SLAM中的应用]] 中，我们曾总结过一个阶段性共识：“端到端回归位姿泛化差，学习前端+几何后端更务实”。但 2021–2026 年间，两条重要技术路线改写了学习型视觉 SLAM 的边界：

1. **可微几何优化嵌入式网络**：以 [DROID-SLAM](#/papers?kind=paper&target=pub-droid-slam-2021) 为代表，将稠密光流相关性体与**可微密集束调整（Dense Bundle Adjustment, DBA）**绑定到循环迭代框架中；
2. **3D 基础模型先验驱动的前馈重建 SLAM**：以 [MASt3R-SLAM](#/papers?kind=paper&target=pub-mast3r-slam-2024)、[VGGT-SLAM](#/papers?kind=paper&target=pub-vggt-slam-2025) 和 [VGGT-SLAM 2.0](#/papers?kind=paper&target=pub-vggt-slam2-2026) 为代表，用大规模预训练的双视图/多视图几何 Transformer 直接预测点图（pointmap）与相机射线，再通过李群流形上的因子图对齐构建全局一致稠密地图。

## 1. 研究背景与问题定义

传统特征点法（如 [[post:orb-slam3-vins-mono-visual-inertial|ORB-SLAM3]]）在几何精密性上表现优异，但存在三个固有短板：
- 地图是稀疏路标点，无法直接服务于具身操作与避障所需的稠密几何表面；
- 依赖相机精确内参标定与充足纹理角点，弱纹理、运动模糊及未标定视频（in-the-wild video）下易跟踪丢失；
- 前端与后端割裂，光束法平差无法反传梯度改进像素对应质量。

学习型 SLAM 试图在保留几何优化数学严谨性的前提下，把“特征匹配、深度先验与多视图几何约束”交给可泛化的神经网络。

## 2. 技术演进与数学原理

### 2.1 DROID-SLAM：循环光流更新 + 可微 DBA 层

[DROID-SLAM](#/papers?kind=paper&target=pub-droid-slam-2021)（Teed & Deng, NeurIPS 2021）在帧图（Frame Graph）上联合维护每帧位姿 `T_i ∈ SE(3)` 与每像素逆深度 `d_i ∈ R^(H×W)`：

1. **多尺度相关性金字塔**：对边 `(i, j)` 计算图像特征间的 4D 相关体（correlation volume）。
2. **ConvGRU 迭代残差预测**：根据当前位姿与逆深度重投影得到的诱导光流，在相关体中采样特征，由 GRU 预测光流修正量 `r_ij` 与像素级置信权重 `w_ij`。
3. **可微 Dense Bundle Adjustment（DBA）**：求解 Gauss-Newton 线性系统，更新全图关键帧位姿修正 `Δξ` 与逆深度修正 `Δd`：

```text
min_{Δξ, Δd}  Σ_{(i,j)∈E} || p*_ij - Π( T_j · T_i^(-1) · Π^(-1)(p_i, d_i) ) ||²_{diag(w_ij)}
```

借助 Schur 补（Schur complement）消去高维稠密深度变量 `Δd`，仅需对规模远小于像素数的相机位姿块做一次 Cholesky 分解即可实现端到端反向传播。但 DROID-SLAM 仍要求已知相机内参 `K`，且单目尺度未知（评估需做 **Sim(3)** 对齐）。

### 2.2 MASt3R-SLAM：双视图 3D 先验 + Sim(3) 全局优化

[MASt3R-SLAM](#/papers?kind=paper&target=pub-mast3r-slam-2024)（Murai, Dexheimer & Davison, CVPR 2025 Highlight）直接建立在双视图 3D 基础模型 MASt3R 之上，彻底摆脱了对已知固定内参或针孔相机假设的强依赖：

- **点图（Pointmap）与射线匹配**：MASt3R 对两帧图像直接回归同一坐标系下的稠密三维点图 `X ∈ R^(H×W×3)` 及像素特征；系统通过特征点匹配 + 光线（ray）角度残差进行帧间跟踪，而非严格依赖提前标定的 `K`。
- **Sim(3) 局部/全局对齐**：由于单目双视图点图存在尺度不确定性，子图与回环约束定义在相似变换群 **`Sim(3)`**（7 自由度：3 旋转 + 3 平移 + 1 尺度）上，通过二阶 Gauss-Newton 因子图同时完成全局轨迹对齐与闭环一致性优化。

### 2.3 VGGT-SLAM 与 VGGT-SLAM 2.0：SL(4) 流形上的前馈子图对齐

当基础模型从双视图演化为多视图前馈 Transformer（如 VGGT）时，一次前向推理即可对一组 `N` 帧窗口直接输出一致的稠密 3D 点图与相机位姿，但在长序列扩展时出现了新的数学障碍：

- **射影歧义（Projective Ambiguity）**：当相机完全未标定时，前馈网络重建的局部子图在几何上仅在**射影变换群 `PGL(4)` / 特殊线性群 `SL(4)`**（15 自由度，即 `4×4` 齐次矩阵满足 `det(H) = 1`）意义下唯一，而不是仅差一个全局缩放的 `Sim(3)`（7 自由度）。若强行用 `Sim(3)` 拼接未标定子图，焦距预测波动引起的射影畸变会直接表现为轨迹弯曲与墙面翘曲。

[VGGT-SLAM](#/papers?kind=paper&target=pub-vggt-slam-2025)（Maggio, Lim & Carlone, 2025）提出在 **`SL(4)` 李群流形**上对齐重叠子图：

```text
子图 s_k 与 s_{k+1} 共享重叠帧及对应 3D 点 X_k, X_{k+1}
求每个子图的全局射影变换 H_k ∈ SL(4)（15-DoF）
使得齐次坐标下：X_global ≈ H_k · X_k
因子图残差：Σ || π_hom(H_k · X_k) - π_hom(H_j · X_j) ||²_{Σ}
```

然而原始 VGGT-SLAM 的 15-DoF `SL(4)` 优化引入了新的自由度风险：在**平面场景（planar degeneracy）**或视差不足的序列中，射影矩阵额外的 8 个非相似自由度缺乏观测约束，导致 15-DoF 漂移。

为此，[VGGT-SLAM 2.0](#/papers?kind=paper&target=pub-vggt-slam2-2026)（Maggio & Carlone, 2026-01）做了三项关键改进：
1. **重构因子图约束布局**：压缩未受约束的射影漂移模式，显著抑制平面退化；
2. **零训练注意力检索闭环**：直接复用 VGGT 内部 Transformer 注意力层特征进行图像检索与闭环几何验证，无需额外训练 DBoW 或 NetVLAD；
3. **边缘端实时部署**：经过工程优化后可在嵌入式边缘平台（如 Jetson Thor 类设备）上实时输出稠密重建。

### 2.4 架构对比示意

```text
传统/早期混合式 (ORB-SLAM3):
  RGB → 手工角点/词袋 → 对极/PnP (SE(3)) → 稀疏 BA + Sim(3)闭环 → 稀疏地图

可微几何网络 (DROID-SLAM):
  RGB → 特征+4D相关体 → ConvGRU 光流残差 → 可微 DBA (Schur补) → 稠密逆深度+SE(3)/Sim(3)

基础模型前馈对齐 (MASt3R-SLAM / VGGT-SLAM 2.0):
  RGB窗口 → 3D基础模型前馈点图/特征 → 帧间/子图对齐 (Sim(3) 或 SL(4) 因子图) → 稠密点云+全局轨迹
```

## 3. 四代系统关键特性对比

| 系统 | 开源与协议 | 先验形态 | 相机内参要求 | 全球对齐流形 | 闭环与地图形态 | 典型硬件需求 |
| --- | --- | --- | --- | --- | --- | --- |
| **DROID-SLAM** (`2108.10869`) | BSD-3-Clause | 自监督/监督光流相关性+GRU | 需已知内参 `K` | `SE(3)`（单目评估对齐 `Sim(3)`） | 全局 DBA 因子图；稠密关键帧深度 | 桌面/工作站 GPU |
| **MASt3R-SLAM** (`2412.12392`) | CC BY-NC-SA 4.0 | MASt3R 双视图 3D 点图 | 可无内参运行（射线匹配） | `Sim(3)` 二阶优化 | 视觉检索+二阶全局闭环；实时稠密 | 桌面 GPU（如 RTX 4090 级） |
| **VGGT-SLAM** (`2505.12549`) | BSD-2-Clause | VGGT 多视图前馈点图 | 无需已知内参 | `SL(4)` (15-DoF) | 子图重叠+外挂图像检索闭环；稠密 | 高显存 GPU |
| **VGGT-SLAM 2.0** (`2601.19887`) | BSD-2-Clause（演进） | VGGT 多视图前馈点图 | 无需已知内参 | 改进因子图约束下的 `SL(4)` | 零训练注意力检索闭环；实时稠密 | GPU / 边缘算力（论文测试含 Jetson Thor） |

## 4. 评测口径与真实工程局限

在对比上述系统与传统几何 SLAM 时，必须守住评测对齐口径：

1. **VO vs 完整 SLAM**：开启闭环与全局因子图优化后的 ATE RMSE（如 TUM RGB-D / EuRoC / 7-Scenes）不能直接与无闭环里程计横向混排。
2. **SE(3) vs Sim(3) vs SL(4) 对齐**：纯单目视觉没有真实物理尺度。测试集上用真值轨迹做 `Sim(3)` 对齐（允许全局缩放）得到的 ATE，必然显著小于固定度量尺度 `SE(3)` 对齐误差。如果下游任务需要厘米级度量建图与避障，仍需结合 IMU（VIO）、双目基线或 LiDAR（参见 [[post:lvi-sam-and-fast-livo2-tightly-coupled|LVI-SAM 与 FAST-LIVO2]]）。
3. **ATE vs RPE**：ATE 衡量全局轨迹一致性和闭环效果，RPE 衡量局部漂移速率；有些前馈方法局部几何连贯但长走廊存在全局尺度/射影漂移。
4. **算力与协议风险**：基础模型 SLAM 依赖大显存 GPU 推理，在无 GPU 的轻量移动平台无法运行；此外 MASt3R-SLAM 受 **CC BY-NC-SA 4.0** 非商业许可约束，商业产品集成前必须核查底座权重许可证。

## 5. 与已有知识内容的关系

- 承接先修阅读：[[post:visual-slam-frontend|视觉SLAM前端]] 与 [[post:deep-learning-in-slam|深度学习在SLAM中的应用]] 介绍了手工前端到 DROID-SLAM 之前的过渡。
- 与几何 SLAM 对照：[[post:orb-slam3-vins-mono-visual-inertial|ORB-SLAM3 与 VINS-Mono]] 代表成熟的可部署度量 VIO/VSLAM 工程基线。
- 向下游空间智能延伸：前馈三维重建的稠密点图与时空表征也是 [[post:world-models-and-world-action-models|World Model 与具身空间智能]] 的重要感知前置。

## 6. 参考文献与原始链接

1. Teed Z., Deng J. *DROID-SLAM: Deep Visual SLAM for Monocular, Stereo, and RGB-D Cameras*. NeurIPS 2021. [arXiv:2108.10869](https://arxiv.org/abs/2108.10869) | [站内论文条目](#/papers?kind=paper&target=pub-droid-slam-2021) | [GitHub](https://github.com/princeton-vl/DROID-SLAM)
2. Murai R., Dexheimer E., Davison A. J. *MASt3R-SLAM: Real-Time Dense SLAM with 3D Reconstruction Priors*. CVPR 2025 Highlight. [arXiv:2412.12392](https://arxiv.org/abs/2412.12392) | [站内论文条目](#/papers?kind=paper&target=pub-mast3r-slam-2024) | [GitHub](https://github.com/rmurai0610/MASt3R-SLAM)
3. Maggio D., Lim H., Carlone L. *VGGT-SLAM: Dense RGB SLAM Optimized on the SL(4) Manifold*. 2025. [arXiv:2505.12549](https://arxiv.org/abs/2505.12549) | [站内论文条目](#/papers?kind=paper&target=pub-vggt-slam-2025) | [GitHub](https://github.com/MIT-SPARK/VGGT-SLAM)
4. Maggio D., Carlone L. *VGGT-SLAM 2.0: Real-time Dense Feed-forward Scene Reconstruction*. 2026. [arXiv:2601.19887](https://arxiv.org/abs/2601.19887) | [站内论文条目](#/papers?kind=paper&target=pub-vggt-slam2-2026)
- 静态/多视图几何基础模型对照：[[post:3d-reconstruction-dust3r-mast3r-vggt|从传统三维重建到VGGT：视觉几何基础模型]]
