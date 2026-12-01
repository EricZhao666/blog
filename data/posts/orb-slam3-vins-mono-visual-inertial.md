# ORB-SLAM3、VINS-Mono与视觉惯性定位

在移动机器人、无人机与头戴式计算设备上，仅使用单目相机存在绝对尺度不可观（Scale Ambiguity）以及快速旋转/弱纹理跟踪易丢失的缺陷；仅使用低成本 MEMS IMU 又会因积分二次漂移在几秒内发散。将相机与 IMU 融合构成**视觉惯性系统（Visual-Inertial Odometry / SLAM）**，可以在最小传感器体积与功耗下实现精确的 6-DoF 度量尺度状态估计。

本文聚焦两套最具代表性的开源优化式系统——[VINS-Mono](#/papers?kind=paper&target=paper-42) 与 [ORB-SLAM3](#/papers?kind=paper&target=pub-orb-slam3-2020)，并与经典滤波路线 [MSCKF](#/papers?kind=paper&target=paper-43) 进行对照。

## 1. 研究背景与问题定义

### 1.1 为什么“单目 + IMU”可观测物理尺度

单目相机对同一路标点观测到的仅是方向射线，无法区分“物体在 1 m 外移动 0.1 m/s”和“物体在 10 m 外移动 1 m/s”。而 IMU 加速度计直接测量包含真实物理单位（m/s²）的比力：

```text
a_world = R_{WB} · (a_m - b_a - n_a) + g_world
```

当载体经历充分的**三轴非零加速度激励**（例如水平加速或转向）时，IMU 积分产生的真实物理位移变化与视觉重投影视差形成交叉约束，从而唯一恢复出单目尺度 `s`、重力方向 `g` 与 IMU 零偏 `(b_g, b_a)`。相反，若载体一直以恒定速度直线运动或静止，尺度将退化为不可观。

### 1.2 VIO（里程计）与 VI-SLAM（完整建图）的边界

- **VIO（如无回环模式 VINS-Mono / MSCKF）**：只维护滑动窗口内的近期状态与局部路标，计算复杂度有界，但长期运行会产生累积漂移（通常用 RPE 或无回环轨迹误差评价）。
- **完整 VI-SLAM（如 ORB-SLAM3、启用回环的 VINS-Mono）**：维护长期共视地图与词袋（DBoW2）位置识别，在重访历史区域时触发闭环校正与全局束调整（BA），消除累积漂移。

## 2. 数学表达：IMU 预积分与滑窗 MAP 优化

### 2.1 Forster / Lupton IMU 预积分模型

IMU 采样率通常为 `200–500 Hz`，相机帧率为 `20–30 Hz`。如果在非线性优化每次迭代改变关键帧姿态 `R_i` 时都重新对两帧间数百条 IMU 测量积分，计算开销将难以承受。**流形上的 IMU 预积分**将相邻两图像帧 `b_k` 与 `b_{k+1}` 之间的惯性增量构造为**与全局起始位姿无关的局部相对测量**：

```text
ΔR_{k,k+1} = Π_{t∈[k,k+1)} Exp( (ω_m(t) - b_g) · Δt )
Δv_{k,k+1} = Σ R_k^t · (a_m(t) - b_a) · Δt
Δp_{k,k+1} = Σ ( Δv_k^t · Δt + 0.5 · R_k^t · (a_m(t) - b_a) · Δt² )
```

当优化器微调零偏 `b_g, b_a` 时，只需使用一阶泰勒展开雅可比修正预积分增量，而无需重新逐点积分原始采样。

### 2.2 紧耦合滑窗非线性优化目标

在滑动窗口 `X = {x_0, ..., x_n, λ_0, ..., λ_m}`（含位姿、速度、零偏与路标逆深度 `λ_l`）上，最小化如下加权残差之和：

```text
min_{X}  || r_p - H_p X ||²                      (边缘化先验残差，Marginalization Prior)
       + Σ_{k} || r_B(z^k_{k+1}, X) ||²_{Σ_B}     (IMU 预积分残差)
       + Σ_{(l,j)} ρ( || r_C(z^l_j, X) ||²_{Σ_C} ) (视觉重投影残差 + Huber 核函数)
```

### 2.3 边缘化（Marginalization）与 Schur 补

滑窗踢出最旧的关键帧 `x_0` 时，如果直接丢弃它相关的约束，会丧失历史上积累的尺度与方向信息；若全部保留，状态维度将无限膨胀。通过 **Schur 补（边缘化）**，将旧状态及仅被其观测的路标消元，把信息压缩为保留在剩余窗口变量上的先验矩阵 `H_p` 与向量 `b_p`（注意需固定线性化点或采用 FEJ 一致性处理，防止产生虚假信息）。

## 3. ORB-SLAM3 vs VINS-Mono vs MSCKF 系统架构

```text
[VINS-Mono (滑窗优化式 VIO + 独立 4-DoF 闭环)]
  RGB → Shi-Tomasi角点 + KLT稀疏光流跟踪 ──┐
  IMU → 预积分 + 松耦合SfM对齐初始化 ──────┼─► 滑窗紧耦合 BA + Schur边缘化 → VIO位姿
                                            └─► DBoW2回环 + 4-DoF (x,y,z,yaw) 位姿图

[ORB-SLAM3 (多地图 Atlas + MAP-IMU 紧耦合 SLAM)]
  RGB(单/双目/RGB-D) → ORB描述子共视跟踪 ───┐
  IMU → 预积分 + 最大后验(MAP)多步尺度初始化 ─┼─► Atlas 多地图管理 (Active + Non-active Maps)
                                            └─► DBoW2重定位/跨图合并 + 惯性全局BA
```

| 对比维度 | VINS-Mono (`paper-42`) | ORB-SLAM3 (`pub-orb-slam3-2020`) | MSCKF (`paper-43`) |
| --- | --- | --- | --- |
| **核心估计架构** | 滑窗非线性优化 + 边缘化 | 图优化 + 局部/全局惯性 BA | 滑动窗口 EKF（零空间投影消去路标） |
| **视觉前端方式** | Shi-Tomasi 角点 + KLT 光流 | ORB 特征提取与描述子匹配 | Shi-Tomasi + KLT 光流 |
| **相机支持** | 单目 + IMU（后续扩展见 VINS-Fusion） | 单/双目/RGB-D + 针孔/鱼眼 + IMU | 单/双目 + IMU |
| **地图与多会话能力** | 滑窗局部路标 + 外部 4-DoF 位姿图闭环 | **Atlas 多地图系统**，支持丢失后新建子图与重访合并 | 无持久特征地图（纯里程计） |
| **IMU 初始化方式** | 纯视觉 SfM + 惯性陀螺/尺度/重力松耦合对齐 | **最大后验（MAP）紧耦合**惯性初始化 | 外部静止或已知初值初始化 |
| **开源协议** | GPLv3 | GPLv3（商业闭源需单独授权） | 学术论文原算法（多种开源实现） |

### 3.1 为什么 ORB-SLAM3 能更稳健地应对短时遮挡与丢失

在真实机器人穿过无纹理区域或被遮挡几秒后，VINS-Mono 若未开启重定位，里程计会直接积累误差；而 ORB-SLAM3 的 **Atlas 多地图机制**允许系统在跟踪失败时立即冻结当前子图并开启一张新的活跃子图继续工作；一旦机器人回到旧地图曾覆盖的区域，DBoW2 触发**跨子图合并（Map Merging）**并通过 Welch / Sim(3) 或 SE(3)（IMU 已初始化后）对齐融合成完整一致地图。

### 3.2 为什么 VINS-Mono 的光流前端在纹理较弱或低算力上仍受青睐

ORB 描述子在纯白墙或重复弱纹理环境提取数量骤减且汉明距离匹配算力不低；KLT 光流追踪 Shi-Tomasi 角点在计算耗时上往往更低，并且 VINS-Mono 支持相机-IMU 外参旋转在线标定与时间偏移估计（`td`），对未经过精密硬件触发的低成本模组更加友好。

## 4. 评测口径与真实工程局限

1. **SE(3) vs Sim(3) 对齐**：由于 VIO / VI-SLAM 通过 IMU 恢复了真实度量尺度，在 EuRoC MAV、TUM-VI 等基准上评测 **ATE RMSE** 时应使用 **`SE(3)` 刚体对齐（仅旋转+平移，不允许缩放尺度）**，而不是单目视觉使用的 `Sim(3)`；同时可汇报尺度误差（Scale Error %）来单独检验 IMU 初始化质量。
2. **零激励退化**：地面差速 AGV 在平坦厂房长期匀速直线行驶或静止停靠时，加速度激励接近零，单目 VIO 极易出现尺度漂移或零偏发散——因此轮式/AGV 场景常需融合轮速里程计（Wheel Odometry）或改用激光惯性方案（参见 [[post:fast-lio2-vs-lio-sam-math-architecture|FAST-LIO2 与 LIO-SAM 对比]]）。
3. **时间同步与外参漂移**：VINS-Mono 虽然支持软件在线估计时间偏移 `td`，但剧烈机动下仍远不如硬件触发同步稳定；另外两套开源官方仓库均采用 **GPLv3** 许可证，闭源商业产品集成需严格评估开源合规义务。
4. **安全控制边界**：VIO/VI-SLAM 输出仅用于导航定位与规划参考，不可直接作为工业设备或协作机器人安全认证控制器。

## 5. 与已有知识内容的关系

- 上游视觉前端：[[post:visual-slam-frontend|视觉SLAM前端：特征提取与匹配]] 详细拆解了 ORB、PnP 与三角化，[[post:slam-overview-filtering-to-graph|SLAM技术全景：从滤波到图优化]] 给出了滤波到因子图的脉络。
- 课程与实验室：可结合 [MECH7010 机器人学](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CMECH7010-%E6%9C%BA%E5%99%A8%E4%BA%BA%E5%AD%A6) 与 [卡尔曼滤波实验室](#/lab/kalman-filter)（以及 [MATLAB EKF 备份代码](#/codelib/matlab_backup)）巩固 IMU 惯性误差状态传播。
- 后续演进：与激光雷达融合见 [[post:lvi-sam-and-fast-livo2-tightly-coupled|LVI-SAM 与 FAST-LIVO2]]，学习型稠密视觉 SLAM 见 [[post:droid-slam-to-vggt-slam-learned-3d|从 DROID-SLAM 到 VGGT-SLAM]]。

## 6. 参考文献与原始链接

1. Campos C., Elvira R., Gomez Rodriguez J. J., Montiel J. M. M., Tardos J. D. *ORB-SLAM3: An Accurate Open-Source Library for Visual, Visual-Inertial and Multi-Map SLAM*. IEEE Transactions on Robotics, 2021. [arXiv:2007.11898](https://arxiv.org/abs/2007.11898) | DOI: `10.1109/TRO.2021.3075644` | [站内论文条目](#/papers?kind=paper&target=pub-orb-slam3-2020) | [GitHub](https://github.com/UZ-SLAMLab/ORB_SLAM3)
2. Qin T., Li P., Shen S. *VINS-Mono: A Robust and Versatile Monocular Visual-Inertial State Estimator*. IEEE Transactions on Robotics, 2018. [IEEE 8421746](https://ieeexplore.ieee.org/document/8421746/) | [站内论文条目](#/papers?kind=paper&target=paper-42)
3. Mourikis A. I., Roumeliotis S. I. *A Multi-State Constraint Kalman Filter for Vision-aided Inertial Navigation*. ICRA 2007. [IEEE 4209642](http://ieeexplore.ieee.org/document/4209642/) | [站内论文条目](#/papers?kind=paper&target=paper-43)
4. Mur-Artal R., Montiel J. M. M., Tardos J. D. *ORB-SLAM: A Versatile and Accurate Monocular SLAM System*. IEEE T-RO, 2015. [站内论文条目](#/papers?kind=paper&target=paper-41)
5. Forster C., Carlone L., Dellaert F., Scaramuzza D. *On-Manifold Preintegration for Real-Time Visual--Inertial Odometry*. IEEE T-RO, 2017.
