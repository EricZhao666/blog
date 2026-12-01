# LVI-SAM与FAST-LIVO2：多传感器紧耦合

在 [[post:fast-lio2-vs-lio-sam-math-architecture|FAST-LIO2 与 LIO-SAM 对比]] 中，我们看到 LiDAR + IMU（LIO）在结构化环境中极其稳健，但面对长隧道、空旷草坪、光滑长走廊时，点云面/线特征约束会在沿着走廊方向出现退化（几何不可观）；而单靠相机 + IMU（VIO）在剧烈光照变化、暗光或高速运动模糊下同样容易丢帧。

将 **LiDAR + Camera + IMU** 三者深度融合（LVI），正是为了在传感器物理互补层面彻底消除单模态盲区。代表性的两种工程范式分别是因子图路线 **[LVI-SAM](#/papers?kind=paper&target=pub-lvi-sam-2021)** 与直接法滤波路线 **[FAST-LIVO](#/papers?kind=paper&target=pub-fast-livo-2022) / [FAST-LIVO2](#/papers?kind=paper&target=pub-fast-livo2-2024)**。

## 1. 研究背景与紧耦合的本质

所谓**松耦合（Loosely Coupled）**，是让 VIO 和 LIO 各自独立解算位姿后再做一次融合；一旦其中一条链路退化输出错误位姿，融合器很难分辨谁可信。而**紧耦合（Tightly Coupled）**直接在原始观测层面（视觉重投影/光度残差、激光点到面残差、IMU 惯性预测）构建联合估计目标，使单一传感器在局部特征缺失时仍能借用另一传感器的观测自由度：
- **LiDAR 退化（长直走廊）**：激光约束矩阵沿走廊轴向特征值接近 0，视觉沿走廊壁面纹理或地面特征提供纵向运动约束；
- **视觉退化（弱纹理/强曝光变化）**：相机特征跟踪数目骤降，激光雷达依然可以稳定完成几何配准，并为恢复后的视觉关键帧直接赋予精确的深度。

## 2. LVI-SAM：双向协作的双子系统因子图

[LVI-SAM](#/papers?kind=paper&target=pub-lvi-sam-2021)（Shan et al., ICRA 2021）在 [LIO-SAM](#/papers?kind=paper&target=pub-lio-sam-2020) 与 [VINS-Mono](#/papers?kind=paper&target=paper-42) 的基础上搭建了一套**紧耦合平滑与建图（Smoothing and Mapping）**系统，核心设计是 VIS（Visual-Inertial System）与 LIS（LiDAR-Inertial System）的双向信息共享：

1. **LIS 辅助 VIS**：
   - LIS 连续输出的精准高频位姿与偏差估计直接作为 VIS 滑窗非线性优化的初始初值，大幅加快 VIO 初始化与收敛；
   - 将累计激光局部点云投影至相机图像平面（经外参变换与球面插值），为特征点提供可靠深度，缓解纯单目尺度模糊。
2. **VIS 辅助 LIS**：
   - VIS 提供的 6-DoF 运动预测替代纯 IMU 积分，为高速旋转或振动下的激光点云去畸变提供更准确的初值；
   - **退化检测与回环**：当 LIS 点云配准海森矩阵最小特征值低于阈值（检测到几何退化）时，系统保留 VIS 约束维持状态；回环检测由 VIS（词袋 DBoW2）初筛候选，再交由 LIS 执行 ICP 几何验证确认，兼顾外观召回与几何精度。

```text
IMU ──────┬─────────────────────────────┐
          ▼                             ▼
Camera ─► [VIS 视觉惯性子系统] ◄──互助──► [LIS 激光惯性子系统] ◄─ LiDAR
          │  (光流角点+滑窗BA)   初值/深度    (因子图+iSAM2)       │
          └────────► DBoW2 回环候选 ──────► ICP 验证与全局因子图 ◄─┘
```

## 3. FAST-LIVO 与 FAST-LIVO2：共享体素地图的直接法 ESIKF

与 LVI-SAM 仍保留视觉角点提取+描述+两个子系统各自维护的思路不同，港大 MaRS Lab 提出的 [FAST-LIVO](#/papers?kind=paper&target=pub-fast-livo-2022)（ICRA 2022）和升级版 [FAST-LIVO2](#/papers?kind=paper&target=pub-fast-livo2-2024)（IEEE T-RO 2024）沿袭了 [FAST-LIO2](#/papers?kind=paper&target=paper-38) 的**直接法 + 误差状态迭代卡尔曼滤波（ESIKF）**哲学：

### 3.1 核心架构差异

- **彻底抛弃视觉角点与描述子**：FAST-LIVO 直接从共享的激光体素地图中选取与图像平面重合的 3D 点，在图像金字塔上构建 **Sparse-Direct 光度误差**（图像块 Patch 之间的灰度/RGB 差异），直接参与状态更新。
- **单统一状态向量与顺序更新（FAST-LIVO2）**：
  在 FAST-LIVO2 中，IMU 预测后，系统在同一误差状态 `δx` 上**顺序执行（Sequential Update）**激光点到面更新与视觉块光度更新，避免了将不同量纲的大矩阵拼接求逆带来的开销；同时在状态中显式联合估计**相机实时曝光时间（exposure time）**，防止自动曝光引发光度跳变导致直接法崩溃。
- **平面先验引导与按需体素射线投射（On-Demand Raycasting）**：
  FAST-LIVO2 从局部平面几何先验构造图像块朝向，使跨视角仿射畸变显著减小；并通过按需体素网格查询实时生成带颜色的高精度稠密点云（可直接导出供 3D Gaussian Splatting 或 Mesh 重建使用）。

### 3.2 数学表达对比

以单帧联合估计误差状态 `δx = [δR, δp, δv, δb_g, δb_a, δτ_exp]^T` 为例：

**1. 激光点到面残差（与 FAST-LIO2 同构）**：

```text
r_L(x_k, p_i) = u_i^T · ( T_{W,I_k} · T_{I,L} · p_i - q_i )
其中 u_i 为地图局部平面单位法向量，q_i 为平面上一点
```

**2. 视觉直接法块光度残差（FAST-LIVO2）**：
对于从地图选取并已赋参考图像块 `I_ref` 的 3D 地图点 `P_j`（附局部平面法向量），投影到当前相机帧图像 `I_cur`：

```text
r_V(x_k, P_j) = (I_cur( π(T_{C,I} · T_{I_k,W} · P_j) ) - τ_k · I_ref(P_j))
联合卡尔曼测量更新：在流形切空间上依次迭代更新，或等价最小化：
min_{δx} ||δx||²_{P^(-1)} + Σ ||r_L||²_{R_L^(-1)} + Σ ||r_V||²_{R_V^(-1)}
```

其中曝光比例项 `τ_k` 与状态同步更新，使直接法能够在户外顺光/逆光切换下保持稳定。

## 4. 系统维度横评与选型指南

| 对比维度 | LVI-SAM (`2104.10831`) | FAST-LIVO (`2203.00893`) | FAST-LIVO2 (`2408.14035`) |
| --- | --- | --- | --- |
| **后端估计框架** | 双子系统紧耦合 + GTSAM/iSAM2 因子图 | 单 ESIKF 联合观测更新 | 单 ESIKF 顺序更新（Sequential） |
| **视觉前端形态** | 特征点光流跟踪（VINS-Mono 式） | 稀疏直接法（图像块光度误差） | 平面先验引导直接法 + 曝光时间估计 |
| **闭环与全局优化** | 完整 SLAM（含 DBoW2+ICP 全局闭环） | 里程计（无内置全局闭环） | 里程计（侧重高频无闭环精度与稠密着色建图） |
| **开源协议** | BSD-3-Clause | GPLv2 | GPLv2（商业授权需联系作者） |
| **典型场景强项** | 需长期大环路闭环的室外/园区巡检 | 算力受限平台上的退化环境 | 纹理丰富、光照变化剧烈的机载彩色三维建图 |

> **注**：FAST-LIVO / FAST-LIVO2 主体定位是**紧耦合里程计（Odometry）**，在无额外回环模块时存在长程微小漂移累积；LVI-SAM 则是包含完整全局闭环的 **SLAM** 系统。评测时需区分 VO/LIO 序列与带闭环 SLAM 的 ATE 口径。

## 5. 工程适用条件、标定门槛与风险

三传感器紧耦合系统的最大失败原因往往不是算法本身，而是**时空标定与同步**：

1. **时间同步误差**：LiDAR、相机与 IMU 必须具备硬件级 PPS/触发同步（同步误差建议 `< 1 ms`）。若依靠软件时间戳对齐且机器人做高角速度机动，直接法块投影会瞬间错位，造成滤波发散。
2. **六自由度外参标定**：不仅要标定 `T_{IMU, LiDAR}`，还必须精准标定 `T_{LiDAR, Camera}`（包括相机内参 `K` 与畸变系数），微小像素重投影偏移都会破坏 FAST-LIVO2 的直接法灰度匹配与 LVI-SAM 的深度关联。
3. **卷帘快门（Rolling Shutter）与运动模糊**：普通低成本工业相机若非全局快门，高速振动下会产生果冻效应，极易污染紧耦合估计。
4. **安全控制边界**：多传感器 SLAM 输出的定位与三维地图用于感知与规划参考，不得绕过工业机器人的安全控制器、防碰撞急停回路与硬件限位。

## 6. 与已有知识内容的关系

- 上游对比：[[post:fast-lio2-vs-lio-sam-math-architecture|FAST-LIO2 与 LIO-SAM 对比]] 与 [[post:orb-slam3-vins-mono-visual-inertial|ORB-SLAM3 与 VINS-Mono]] 分别是 LIO 与 VIO 两条分支的理论基石。
- 卡尔曼数学基础：可通过 [卡尔曼滤波与传感器融合实验室](#/lab/kalman-filter) 体验预测/更新分离、协方差传播与观测丢失退化。
- 相机与外部坐标变换：[[post:visual-grasping-graspnet-anygrasp-hand-eye|手眼标定与机械臂抓取]] 与 [手眼标定实验室](#/lab/hand-eye-calibration) 演示了刚体 `SE(3)` 外参求解逻辑。

## 7. 参考文献与原始链接

1. Shan T., Englot B., Ratti C., Rus D. *LVI-SAM: Tightly-coupled Lidar-Visual-Inertial Odometry via Smoothing and Mapping*. ICRA 2021. [arXiv:2104.10831](https://arxiv.org/abs/2104.10831) | DOI: `10.1109/ICRA48506.2021.9561996` | [站内论文条目](#/papers?kind=paper&target=pub-lvi-sam-2021) | [GitHub](https://github.com/TixiaoShan/LVI-SAM)
2. Zheng C., Zhu Q., Xu W., Liu X., Guo Q., Zhang F. *FAST-LIVO: Fast and Tightly-coupled Sparse-Direct LiDAR-Inertial-Visual Odometry*. ICRA 2022. [arXiv:2203.00893](https://arxiv.org/abs/2203.00893) | [站内论文条目](#/papers?kind=paper&target=pub-fast-livo-2022)
3. Zheng C., Xu W., Zou Z., et al. *FAST-LIVO2: Fast, Direct LiDAR-Inertial-Visual Odometry*. IEEE T-RO, 2024. [arXiv:2408.14035](https://arxiv.org/abs/2408.14035) | [站内论文条目](#/papers?kind=paper&target=pub-fast-livo2-2024) | [GitHub](https://github.com/hku-mars/FAST-LIVO2)
4. Xu W., Cai Y., He D., et al. *FAST-LIO2: Fast Direct LiDAR-inertial Odometry*. [arXiv:2107.06829](http://arxiv.org/abs/2107.06829) | [站内论文条目](#/papers?kind=paper&target=paper-38)
