# FAST-LIO2与LIO-SAM的数学及系统架构对比

在工业 AGV、园区巡检四足与无人机自主导航中，**LiDAR + IMU（激光惯性里程计/SLAM）** 是工程部署最成熟、受光照影响最小的状态估计底座。在诸多开源方案里，**[LIO-SAM](#/papers?kind=paper&target=pub-lio-sam-2020)** 与 **[FAST-LIO2](#/papers?kind=paper&target=paper-38)** 分别代表了当前两大主流学派：

- **LIO-SAM**：基于**因子图优化（Factor Graph / iSAM2）**的完整紧耦合 SLAM，显式提取角点与平面特征并内建闭环因子；
- **FAST-LIO2**：基于**流形迭代误差状态卡尔曼滤波（ESIKF）**的直接法激光惯性里程计（LIO），不提取特征、直接把去畸变原始点云注册到增量 k-d 树（`ikd-Tree`）地图中。

## 1. 问题定义：连续 IMU 与扫描激光的异步对齐

机械旋转或固态激光雷达并非瞬间完成一次扫描，而是在一个扫描周期（如 `100 ms`）内逐点采样；当载体快速旋转或平移时，一帧点云内部存在严重的运动畸变（Motion Distortion）。同时，IMU 以 `100–500 Hz` 连续输出角速度 `ω_m` 与比力加速度 `a_m`。因此 LIO 核心要解决三个问题：

1. 利用高频 IMU 运动积分对激光扫描内每个点做反向运动补偿（去畸变）；
2. 将惯性动力学先验与激光几何观测紧耦合融合，估计 `SE(3)` 位姿、速度及 IMU 零偏 `(b_g, b_a)`；
3. 高效维护随机器人移动不断扩大的三维环境点云地图。

## 2. 数学表达对比

### 2.1 LIO-SAM：基于 GTSAM 因子图的最大后验估计

LIO-SAM 将关键帧状态 `x_k = [R_k, p_k, v_k, b_k]` 建模为因子图节点，通过 GTSAM 中的 **iSAM2（增量平滑与建图）** 求解非线性最小二乘：

```text
min_{X}  ||r_prior||²_{Σ_0}
       + Σ ||r_IMU(x_k, x_{k+1})||²_{Σ_IMU}        (IMU 预积分因子)
       + Σ ||r_LiDAR(x_k, x_{k+1})||²_{Σ_L}        (扫描匹配相对位姿因子)
       + Σ ||r_GPS(x_k)||²_{Σ_GPS}                 (可选绝对 GPS 因子)
       + Σ ||r_loop(x_i, x_j)||²_{Σ_loop}          (半径搜索+ICP 闭环因子)
```

注意一个工程细节：虽然 LIO-SAM 在论文标题中被称为紧耦合，但在**因子图后端层面**，激光模块（提取边缘点/平面点做 Scan-to-Map 匹配）先输出相对位姿观测再作为 `BetweenFactor` 插入图优化，并用图优化后的更新零偏反向重新触发 IMU 预积分（形成闭环反馈）。局部激光前端的精度直接决定了因子图边约束的质量。

### 2.2 FAST-LIO2：流形上的迭代误差状态卡尔曼滤波（ESIKF）

FAST-LIO2 定义在组合流形 `M = SO(3) × R^15`（姿态、位置、速度、陀螺零偏、加计零偏、外参或重力向量）上，用箱加/箱减算子 `⊞ / ⊟` 保持流形一致性：

1. **前向传播与反向传播（去畸变）**：每个 IMU 测量到来时递推状态并累积协方差；扫描结束时沿时间反向插值每个激光点到帧尾时刻的相对位姿，消除运动畸变。
2. **迭代测量更新（等价于局部高斯-牛顿 MAP 优化）**：
   设当前第 `κ` 次迭代的估计为 `x̂_k^κ`，其与预测均值 `x̂_k^pred` 之间的误差为 `δx^κ = x̂_k^κ ⊟ x̂_k^pred`。对点云中每个在 `ikd-Tree` 中找到 `5` 个近邻且拟合出可靠平面（法向量 `u_j`、中心点 `q_j`）的点 `p_j`，建立**点到平面残差**：

```text
z_j^κ = u_j^T · ( T̂_{W,I}^κ · T_{I,L} · p_j - q_j )
```

每次迭代线性化雅可比 `H_j^κ`，利用 **Kalman 增益矩阵求逆恒等式（Woodbury Identity）** 把测量维度的求逆转化为**状态维度（~18×18 或 24×24）求逆**：

```text
K = (H^T R^(-1) H + P^(-1))^(-1) H^T R^(-1)
``` 

这一数学技巧极为关键：即使单帧参与匹配的点高达数千个，矩阵求逆规模仍被锁死在 18~24 维，复杂度与点数 `m` 呈**线性 `O(m)`** 而非立方 `O(m³)`！

## 3. 核心数据结构与系统架构对比

```text
[LIO-SAM 架构]
  LiDAR ──► 线/面特征提取 ──► 滑窗关键帧局部地图(k-d tree 重建) ──► 相对位姿
                                                                         │
  IMU ───► 去畸变 + 预积分因子 ─────────────────────────► [iSAM2 因子图] ◄──┘
                                                              ▲  ▲
                                                  GPS 因子 ───┘  └── 闭环因子(ICP)

[FAST-LIO2 架构]
  LiDAR ──► 降采样原始点 ──► IMU 反向传播去畸变 ──► 点到面残差 (直接法)
                                                            │
  IMU ───► 正向流形预测 (P, x̂) ────────────────────► [ESIKF 迭代更新] (状态维求逆)
                                                            │
                                            更新全局点云 ──► [ikd-Tree 增量树]
                                            (动态插入 / 下采样剪枝 / 局部重平衡)
```

`ikd-Tree` 是 FAST-LIO2 的另一大支柱：传统基于 `pcl::KdTreeFLANN` 的静态树在局部地图新增点后需要全树重建；而 `ikd-Tree` 支持增量点插入、盒状区域删除（Box-wise Delete）和懒惰标签降采样，只在子树的失衡度超过阈值时才做局部重建，使单帧更新耗时稳定在毫秒级。

| 对比维度 | LIO-SAM (`2007.00258`) | FAST-LIO2 (`2107.06829`) |
| --- | --- | --- |
| **核心估计方法** | 因子图优化（GTSAM / iSAM2） | 流形迭代误差状态卡尔曼滤波（ESIKF） |
| **点云前端方式** | 提取曲率角点与平面点（继承自 LOAM） | 直接法：降采样原始点直接配准平面 |
| **地图数据结构** | 关键帧拼接局部点云 + 周期重建 KD-Tree | `ikd-Tree` 增量动态平衡 KD-Tree |
| **闭环与全局一致性** | 原生支持距离+ICP 闭环因子及 GPS 融合（完整 SLAM） | 原生为高频 LIO（无内置全局闭环，可外接回环/图优化） |
| **开源协议** | BSD-3-Clause | GPLv2 |
| **适用雷达类型** | 主打 16/32/64 线机械旋转雷达（依赖 ring 线号与扫描规律） | 原生适配机械旋转雷达与非重复扫描固态雷达（如 Livox Avia/Mid-360） |

## 4. 工程适用条件、真实局限与风险

1. **非重复扫描固态雷达适配性**：以 Livox Mid-360 / Avia 为代表的固态激光雷达没有传统机械雷达的规则环号（ring），且视场角较小、扫描图案非周期；LIO-SAM 的曲率特征提取极易丢失大量有效结构点，而 FAST-LIO2 的直接点到面方法能够充分利用细微的非平面散点几何。
2. **退化场景（走廊/隧道/空旷室外）**：两者在缺少沿着运动方向约束的几何环境中均会发生纵向漂移；此时需升级为结合视觉的紧耦合方案（见 [[post:lvi-sam-and-fast-livo2-tightly-coupled|LVI-SAM 与 FAST-LIVO2]]）或融合轮速计/GNSS。
3. **VO/LIO 与完整 SLAM 的评测区分**：FAST-LIO2 默认不带闭环检测，在大尺度长闭环场景评估全局 ATE 时若不外接闭环后端，自然会有累积漂移；而 LIO-SAM 开启回环后属于完整 SLAM，比较时需注明是否启用回环与 GPS 因子。
4. **安全控制器边界**：激光惯性定位的局部点云与轨迹不可替代安全激光扫描仪（Safety LiDAR，具备 PL d / SIL 2 安全认证）及硬件急停系统。

## 5. 与已有知识内容的关系

- 基础理论与实验：建议先阅读 [[post:slam-overview-filtering-to-graph|SLAM技术全景：从滤波到图优化]]，并在 [卡尔曼滤波与传感器融合实验室](#/lab/kalman-filter) 理解预测更新与误差状态概念。
- 多传感器扩展：向视觉-激光-惯性三模态演进见 [[post:lvi-sam-and-fast-livo2-tightly-coupled|LVI-SAM与FAST-LIVO2：多传感器紧耦合]]。
- 课程延伸：参考 [MECH7010 机器人学](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CMECH7010-%E6%9C%BA%E5%99%A8%E4%BA%BA%E5%AD%A6) 与 [自主移动机器人](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E8%87%AA%E4%B8%BB%E7%A7%BB%E5%8A%A8%E6%9C%BA%E5%99%A8%E4%BA%BA)。

## 6. 参考文献与原始链接

1. Xu W., Cai Y., He D., Lin J., Zhang F. *FAST-LIO2: Fast Direct LiDAR-inertial Odometry*. IEEE Transactions on Robotics, 2022. [arXiv:2107.06829](http://arxiv.org/abs/2107.06829) | [站内论文条目](#/papers?kind=paper&target=paper-38) | [GitHub](https://github.com/hku-mars/FAST_LIO)
2. Shan T., Englot B., Meyers D., Wang W., Ratti C., Rus D. *LIO-SAM: Tightly-coupled Lidar Inertial Odometry via Smoothing and Mapping*. IROS 2020. [arXiv:2007.00258](https://arxiv.org/abs/2007.00258) | DOI: `10.1109/IROS45743.2020.9341176` | [站内论文条目](#/papers?kind=paper&target=pub-lio-sam-2020) | [GitHub](https://github.com/TixiaoShan/LIO-SAM)
3. Xu W., Zhang F. *FAST-LIO: A Fast, Robust LiDAR-inertial Odometry Package by Tightly-Coupled Iterated Kalman Filter*. IEEE RA-L, 2021.
