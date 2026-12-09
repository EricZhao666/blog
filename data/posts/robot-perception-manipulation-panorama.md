# 机器人视觉感知系统全景：从图像到物理动作

> **系列导读**：本篇是 **「机器人视觉与操作系列」**（R2-01–R2-12）的总导航入口，并与 [[post:robotics-embodied-ai-panorama|机器人技术全景：从传统控制到具身智能]] 共同构成机器人在**感知—空间—抓取—控制**链路上的完整知识地图。

---

## 1. 研究背景与系统链路

在真实工业产线、实验室桌面与半结构化服务环境中，机械臂要把“相机里看到的目标”变成“物理空间中安全、稳定、可重复的抓取与操作”，必须跨越五道连续工程关卡：

```text
[1. 成像与标定] RGB / Depth / ToF / 双目 ──► 内参 K、畸变 D、手眼变换 T_base_camera
       │
       ▼
[2. 二维/开放词汇感知] 检测 (YOLO/DETR/Grounding DINO) + 分割 (SAM/SAM2/SAM3)
       │
       ▼
[3. 深度与三维几何] 度量深度 (Depth Anything/UniDepth) + 点云 (Open3D) + 多视图 (VGGT)
       │
       ▼
[4. 位姿与抓取生成] 6-DoF 物体位姿 (MegaPose/FoundationPose) / 平面抓取 (GG-CNN/GR-ConvNet) / 6-DoF 抓取 (Contact-GraspNet/GraspNet/AnyGrasp)
       │
       ▼
[5. 规划、伺服与执行] 坐标变换 T_base_grasp ──► IK/避障 (MoveIt 2) + IBVS/PBVS 视觉伺服 + 力控与夹爪反馈
```

本系列 12 篇文章按这一信息流逐层拆解数学原理、算法边界与工程误差传播：

| 序号 | 专题文章 | 核心解决的问题 | 关键论文 / 工具 |
| :---: | --- | --- | --- |
| **R2-01** | **机器人视觉感知系统全景**（本篇） | 全链路架构、模块化 vs VLA、开源资源目录 | — |
| **R2-02** | [[post:camera-model-calibration-geometry|相机模型、畸变与标定的数学原理]] | 像素如何映射到射线、张正友标定、PnP 与手眼区分 | [Zhang 2000](#/papers?kind=paper&target=pub-zhang-calib-2000)、[Tsai-Lenz](#/papers?kind=paper&target=pub-tsai-lenz-1989) |
| **R2-03** | [[post:object-detection-yolo-to-grounding-dino|从YOLO到Grounding DINO：目标检测与开放词汇识别]] | 固定类别高速检测 vs 文本提示开放集检测 | [YOLO](#/papers?kind=paper&target=pub-yolo-2015)、[DETR](#/papers?kind=paper&target=pub-detr-2020)、[Grounding DINO](#/papers?kind=paper&target=pub-grounding-dino-2023) |
| **R2-04** | [[post:segment-anything-sam-to-sam3|从SAM到SAM 3：提示分割、视频跟踪与概念感知]] | 像素掩膜提取、视频记忆跟踪与目标点云裁剪 | [SAM](#/papers?kind=paper&target=pub-sam-2023)、[SAM 2](#/papers?kind=paper&target=pub-sam2-2024)、[SAM 3](#/papers?kind=paper&target=pub-sam3-2025) |
| **R2-05** | [[post:depth-anything-metric-depth-estimation|Depth Anything与度量深度估计：从二维图像恢复空间距离]] | 相对深度 vs 度量深度、双目/ToF 交叉验证 | [Depth Anything](#/papers?kind=paper&target=pub-depth-anything-2024)、[V2](#/papers?kind=paper&target=pub-depth-anything-v2-2024)、[UniDepth](#/papers?kind=paper&target=pub-unidepth-2024) |
| **R2-06** | [[post:rgbd-pointcloud-open3d-processing|RGB-D点云处理与Open3D：从深度图到三维几何分析]] | 反投影、体素滤波、RANSAC、PCA 歧义与 ICP | [Open3D](#/papers?kind=paper&target=pub-open3d-2018)、[PointNet](#/papers?kind=paper&target=pub-pointnet-2016) |
| **R2-07** | [[post:3d-reconstruction-dust3r-mast3r-vggt|从传统三维重建到VGGT：视觉几何基础模型]] | SfM/MVS 到 DUSt3R/MASt3R/VGGT/DA3 与 SLAM 边界 | [DUSt3R](#/papers?kind=paper&target=pub-dust3r-2023)、[VGGT](#/papers?kind=paper&target=pub-vggt-2025)、[DA3](#/papers?kind=paper&target=pub-depth-anything-3-2025) |
| **R2-08** | [[post:object-6d-pose-estimation-foundationpose|六自由度物体位姿估计：从PnP到FoundationPose]] | SE(3) 物体位姿、对称多解、ADD/ADD-S 与 BOP 口径 | [MegaPose](#/papers?kind=paper&target=pub-megapose-2022)、[FoundationPose](#/papers?kind=paper&target=pub-foundationpose-2023) |
| **R2-09** | [[post:planar-grasp-detection-ggcnn-grconvnet|平面机器人抓取检测：GG-CNN与GR-ConvNet]] | 4-DoF 抓取矩形、(sin 2θ, cos 2θ) 与顶部相机流程 | [GG-CNN](#/papers?kind=paper&target=pub-ggcnn-2018)、[GR-ConvNet](#/papers?kind=paper&target=pub-grconvnet-2019) |
| **R2-10** | [[post:6d-grasp-detection-contact-graspnet-anygrasp|六自由度机器人抓取：Contact-GraspNet、GraspNet与AnyGrasp]] | SE(3) 抓取候选、碰撞与可达性、平面 vs 空间选型 | [Contact-GraspNet](#/papers?kind=paper&target=pub-contact-graspnet-2021)、[GraspNet](#/papers?kind=paper&target=pub-graspnet-1b-2020)、[AnyGrasp](#/papers?kind=paper&target=pub-anygrasp-2023) |
| **R2-11** | [[post:open-vocabulary-robotic-manipulation|开放词汇机器人操作：从视觉语言感知到任务级抓取]] | Grounded SAM + 空间约束、CLIPort、VoxPoser、OK-Robot | [CLIPort](#/papers?kind=paper&target=pub-cliport-2021)、[VoxPoser](#/papers?kind=paper&target=pub-voxposer-2023)、[OK-Robot](#/papers?kind=paper&target=pub-ok-robot-2024) |
| **R2-12** | [[post:robot-visual-grasping-ur5-system-design|视觉抓取系统工程实践：UR5、固定相机与闭环执行]] | Eye-to-Hand 变换链、MoveIt 2、IBVS/PBVS 与安全边界 | [Visual Servoing](#/papers?kind=paper&target=pub-visual-servoing-2006) |

---

## 2. 模块化视觉抓取 vs 端到端 VLA

在 R1 系列的 [[post:vla-evolution-rt1-to-pi07|VLA模型技术演进]] 与 [[post:vla-architecture-vision-llm-action-head|VLA架构解析]] 中，端到端 VLA 直接把图像和文本映射为机器人关节或末端增量动作；而本系列讨论的**模块化视觉操作管线**则将问题显式拆解为标定、分割、深度/点云、抓取检测与运动规划。二者并非互相取代，而是工程权衡不同：

| 对比维度 | 模块化视觉抓取管线 | 端到端 VLA（如 OpenVLA / π₀ / FP3） |
| --- | --- | --- |
| **几何精度与可追溯性** | 高；内参、手眼矩阵、碰撞体积与 IK 均可独立标定和单步排查 | 依赖隐式表征对齐；相机位姿变化往往需要微调或重采演示 |
| **泛化方式** | 复用开放词汇视觉基础模型（Grounding DINO / SAM 3 / AnyGrasp）实现零样本目标定位 | 依赖跨本体大规模轨迹预训练（OXE / DROID）与动作分块流匹配 |
| **安全与工业可验证性** | MoveIt 2 碰撞检测、关节限位与力控保护边界清晰，易过产线验收 | 输出为连续动作序列，仍需外置底层安全控制器与力矩限幅 |
| **非刚体/灵巧操作** | 弱于端到端策略（缺少连续接触状态闭环表征） | 更适合折布、倒水、插拔等难以用刚体位姿描述的灵巧任务 |
| **典型融合方向** | 用 VLA/3D 策略（如 [FP3](#/papers?kind=paper&target=pub-fp3-2025)）处理接触阶段，用模块化几何做全局可达性与碰撞约束 | 将模块化感知输出（掩膜、关键点、子目标）作为 VLA 条件上下文 |

---

## 3. 核心数学主线与误差传递视角

无论采用哪种上层算法，物理执行误差始终受最薄弱环节约束。在固定顶部相机（Eye-to-Hand）抓取场景中，单帧感知到末端位姿的传播链路可写为：

```text
像素误差 (δu, δv) + 深度误差 δZ
    ──[K⁻¹ 反投影]──► 相机系位置误差 δp_cam
    ──[手眼外参 δT_base_camera]──► 基座系抓取位姿误差 δT_base_grasp
    ──[夹爪偏置 T_grasp_tcp + 运动学/控制误差]──► 实际接触偏差 δp_contact
```

因此，**不能把“网络 mAP 高”或“抓取分数 s = 0.95”直接等同于物理成功率**；必须把相机去畸变、度量深度有效性、点云离群点过滤、运动学可达性与视觉伺服闭环放在同一误差预算里评估。

---

## 4. 开源技术资源全景（R2 新增 28 项，核实日期 2026-12-02）

下表仅收录**外部开源工具、基础模型与公开数据集**（与 R1 的 27 项资源去重，不把外部项目伪装为本站作者自研成果；未确认到明确许可证文本的条目统一标注 `UNKNOWN`）：

### 4.1 相机、点云与三维视觉基础设施

| 资源名称 | 类型 | 维护方 | 主要用途 | 官方地址与对应论文 | 许可证与开放范围（2026-12-02） |
| --- | --- | --- | --- | --- | --- |
| **OpenCV** | 视觉与标定库 | OpenCV.org | 棋盘格内参标定、PnP、`calibrateHandEye`、图像处理 | [opencv.org](https://opencv.org/) · [Zhang 2000](#/papers?kind=paper&target=pub-zhang-calib-2000) | Apache 2.0（4.5+ 版本） |
| **Open3D** | 三维几何库 | Intel / ISL | 点云滤波、法向估计、RANSAC、ICP 配准与网格处理 | [open3d.org](https://www.open3d.org/) · [论文](#/papers?kind=paper&target=pub-open3d-2018) | MIT |
| **librealsense (RealSense SDK)** | RGB-D 驱动 SDK | Intel | D400 系列深度流、对齐深度图与相机内参读取 | [librealsense](https://github.com/IntelRealSense/librealsense) | Apache 2.0 |
| **PointNet / PointNet++** | 点云网络参考实现 | Stanford | 点云分类、部件分割与三维特征编码基础骨干 | [pointnet2](https://github.com/charlesq34/pointnet2) · [PointNet++](#/papers?kind=paper&target=pub-pointnet2-2017) | MIT |

### 4.2 目标检测、开放词汇与分割模型

| 资源名称 | 类型 | 维护方 | 主要用途 | 官方地址与对应论文 | 许可证与开放范围（2026-12-02） |
| --- | --- | --- | --- | --- | --- |
| **Ultralytics YOLO** | 实时检测框架 | Ultralytics | 工业固定类别高速目标检测与实例分割 | [ultralytics](https://github.com/ultralytics/ultralytics) · [YOLO](#/papers?kind=paper&target=pub-yolo-2015) | AGPL-3.0（闭源商业需购企业授权） |
| **DETR** | Transformer 检测 | Meta AI | 无锚框集合预测目标检测基线 | [detr](https://github.com/facebookresearch/detr) · [论文](#/papers?kind=paper&target=pub-detr-2020) | Apache 2.0 |
| **Grounding DINO** | 开放集检测 | IDEA-Research | 基于自然语言短语的零样本边界框检测 | [GroundingDINO](https://github.com/IDEA-Research/GroundingDINO) · [论文](#/papers?kind=paper&target=pub-grounding-dino-2023) | Apache 2.0 |
| **Segment Anything (SAM)** | 提示分割 | Meta AI | 点/框提示零样本图像掩膜生成 | [segment-anything](https://github.com/facebookresearch/segment-anything) · [论文](#/papers?kind=paper&target=pub-sam-2023) | Apache 2.0 |
| **SAM 2** | 图像/视频分割 | Meta AI | 流式记忆视频目标分割与交互掩膜传播 | [sam2](https://github.com/facebookresearch/sam2) · [论文](#/papers?kind=paper&target=pub-sam2-2024) | Apache 2.0 |
| **SAM 3** | 概念分割 | Meta AI | 名词短语与样例提示的可提示概念分割（PCS） | [sam3](https://github.com/facebookresearch/sam3) · [论文](#/papers?kind=paper&target=pub-sam3-2025) | 代码/权重条款以仓库发布为准（商业前核查） |
| **Grounded-Segment-Anything** | 组合开放感知 | IDEA-Research | Grounding DINO + SAM 端到端文本到掩膜流水线 | [Grounded-SAM](https://github.com/IDEA-Research/Grounded-Segment-Anything) · [论文](#/papers?kind=paper&target=pub-grounded-sam-2024) | Apache 2.0（底层各子模型各自遵循其协议） |

### 4.3 深度估计、多视图几何与 6-DoF 位姿

| 资源名称 | 类型 | 维护方 | 主要用途 | 官方地址与对应论文 | 许可证与开放范围（2026-12-02） |
| --- | --- | --- | --- | --- | --- |
| **Depth Anything V2** | 单目深度估计 | HKU / TikTok | 相对深度与微调度量深度（25M–1.3B） | [Depth-Anything-V2](https://github.com/DepthAnything/Depth-Anything-V2) · [论文](#/papers?kind=paper&target=pub-depth-anything-v2-2024) | 代码与 Small 权重 Apache 2.0；Base/Large/Giant 为 CC BY-NC 4.0 |
| **Depth Anything 3** | 任意视图几何 | ByteDance Seed | 任意视角深度与相机位姿联合恢复 | [Depth-Anything-3](https://github.com/ByteDance-Seed/Depth-Anything-3) · [论文](#/papers?kind=paper&target=pub-depth-anything-3-2025) | Apache 2.0（部分权重另随模型条款） |
| **UniDepth** | 通用度量深度 | ETH Zürich | 无已知内参的单目度量深度与相机射线估计 | [UniDepth](https://github.com/lpiccinelli-eth/UniDepth) · [论文](#/papers?kind=paper&target=pub-unidepth-2024) | CC BY-NC 4.0（非商用） |
| **DUSt3R** | 双视图点图重建 | Naver Labs Europe | 无标定图像对的稠密三维点图与位姿回归 | [dust3r](https://github.com/naver/dust3r) · [论文](#/papers?kind=paper&target=pub-dust3r-2023) | CC BY-NC-SA 4.0（非商用） |
| **MASt3R** | 三维匹配基础模型 | Naver Labs Europe | 结合三维几何先验的稠密局部特征匹配 | [mast3r](https://github.com/naver/mast3r) · [论文](#/papers?kind=paper&target=pub-mast3r-2024) | CC BY-NC-SA 4.0（非商用） |
| **VGGT** | 多视图前馈几何 | Meta AI / Oxford VGG | 单次前馈联合输出多视角相机、深度与点图 | [vggt](https://github.com/facebookresearch/vggt) · [论文](#/papers?kind=paper&target=pub-vggt-2025) | 代码 BSD/MIT 类；权重另遵循模型许可（商用前核查） |
| **MegaPose** | 6D 位姿估计 | Inria / Willow | 基于渲染-对比的未知物体 6-DoF 位姿估计 | [megapose6d](https://github.com/megapose6d/megapose6d) · [论文](#/papers?kind=paper&target=pub-megapose-2022) | BSD-3-Clause |
| **FoundationPose** | 统一 6D 位姿/跟踪 | NVIDIA | 支持 CAD 有模型与少视图无模型的 6D 位姿与跟踪 | [FoundationPose](https://github.com/NVlabs/FoundationPose) · [论文](#/papers?kind=paper&target=pub-foundationpose-2023) | NVIDIA Source Code License（非商用研究） |

### 4.4 抓取检测、开放词汇操作、基准数据集与机械臂驱动

| 资源名称 | 类型 | 维护方 | 主要用途 | 官方地址与对应论文 | 许可证与开放范围（2026-12-02） |
| --- | --- | --- | --- | --- | --- |
| **GG-CNN** | 平面抓取网络 | QUT / ACRV | 轻量全卷积深度图闭环抓取预测（~50 Hz） | [ggcnn](https://github.com/dougsm/ggcnn) · [论文](#/papers?kind=paper&target=pub-ggcnn-2018) | BSD-3-Clause |
| **GR-ConvNet** | 平面抓取网络 | RIT / MVRL | 残差生成式 RGB-D 对称抓取检测 | [robotic-grasping](https://github.com/skumra/robotic-grasping) · [论文](#/papers?kind=paper&target=pub-grconvnet-2019) | MIT（代码）；依赖训练数据集条款 |
| **Contact-GraspNet** | 6-DoF 点云抓取 | NVIDIA / DLR | 基于观察接触点的杂乱场景 6-DoF 抓取生成 | [contact_graspnet](https://github.com/NVlabs/contact_graspnet) · [论文](#/papers?kind=paper&target=pub-contact-graspnet-2021) | NVIDIA Source Code License（非商用研究） |
| **CLIPort** | 语言条件操作 | UW / NVIDIA | CLIP 语义 + Transporter 空间等变桌面操作 | [cliport](https://github.com/cliport/cliport) · [论文](#/papers?kind=paper&target=pub-cliport-2021) | Apache 2.0 |
| **VoxPoser** | 三维价值图操作 | Stanford | LLM + VLM 合成三维可组合价值图轨迹规划 | [VoxPoser](https://github.com/huangwl18/VoxPoser) · [论文](#/papers?kind=paper&target=pub-voxposer-2023) | MIT |
| **OK-Robot** | 开放词汇移动抓取 | NYU / Meta | 模块化组合 VLM 与 AnyGrasp 的家庭零样本抓取 | [ok-robot](https://github.com/ok-robot/ok-robot) · [论文](#/papers?kind=paper&target=pub-ok-robot-2024) | MIT（依赖模型各自协议） |
| **Universal_Robots_ROS2_Driver** | UR 机械臂 ROS 2 驱动 | Universal Robots | UR3/UR5/UR10 等机械臂 ROS 2 `ros2_control` 硬件接口 | [Universal_Robots_ROS2_Driver](https://github.com/UniversalRobots/Universal_Robots_ROS2_Driver) | Apache 2.0 |
| **BOP Benchmark** | 6D 位姿评测基准 | BOP / CTU | 6D 物体位姿统一评测协议（VSD/MSSD/MSPD）与多数据集集合 | [bop_toolkit](https://github.com/thodan/bop_toolkit) | 工具链 MIT；各子数据集协议不一（含 CC BY 4.0 / CC BY-NC-SA 4.0） |
| **Cornell Grasping Dataset** | 平面抓取数据集 | Cornell University | 1035 张 RGB-D 图像的 2D 抓取矩形基准 | [Cornell Dataset](https://pr.cs.cornell.edu/grasping/rect_data/data.php) | `UNKNOWN`（历史学术页发布，无正式标准开源许可证文本） |
| **Jacquard Dataset** | 平面抓取数据集 | LIRIS, CNRS | 54k+ 仿真合成 RGB-D 场景与自动抓取标注 | [jacquard.liris.cnrs.fr](https://jacquard.liris.cnrs.fr/) | 学术与非商用 EULA（需机构邮箱签署协议且禁止再分发） |

---

## 5. 与站内交互式实验室及 R1 知识的关联

- **交互实验室**：学习本系列时可对照站内数学实验进行数值验证：[手眼标定与三维坐标变换实验室](#/lab/hand-eye-calibration)、[二连杆机器人运动学实验室](#/lab/robot-2r)、[卡尔曼滤波实验室](#/lab/kalman-filter)、[A*/Dijkstra 路径规划实验室](#/lab/path-planning)、[梯形与 S 曲线运动规划实验室](#/lab/motion-profile) 与 [PID 控制系统实验室](#/lab/pid-control)。
- **承上启下文章**：[[post:robotics-embodied-ai-panorama|机器人技术全景：从传统控制到具身智能]]、[[post:robot-grasping-survey|机械臂抓取技术：从解析法到学习方法]]、[[post:visual-grasping-graspnet-anygrasp-hand-eye|从视觉感知到机械臂抓取：GraspNet、AnyGrasp与手眼标定]]、[[post:droid-slam-to-vggt-slam-learned-3d|从DROID-SLAM到VGGT-SLAM：学习型三维空间感知]]。

感知与经典规划跑通后，可按[[post:robot-policy-learning-roadmap|R3 学习路线]]比较训练策略。

感知给出目标位姿后，如何安全按时地到达见[[post:robot-motion-planning-control-panorama|机器人运动规划与控制技术全景]]；固定相机与闭环执行的具体工程链路见[[post:robot-visual-grasping-ur5-system-design|视觉抓取系统工程实践]]，逆运动学与奇异性见[[post:robot-inverse-kinematics-jacobian-singularity|机械臂逆运动学、雅可比矩阵、奇异性与冗余自由度控制]]。

## 软件工程延伸

感知位姿要进入规划与执行，离不开坐标变换与通信契约。[[post:urdf-xacro-srdf-tf2-model|URDF、Xacro、SRDF 与 TF2]]给出几何与坐标基础，[[post:robot-software-engineering-panorama|机器人软件工程全景]]与[[post:robot-software-engineering-case|综合工程案例]]给出从感知输入到执行监控的系统链路。

## 工业视觉延伸
工业场景的视觉不只是识别，还要把像素可信地换成毫米，见[[post:industrial-machine-vision-calibration-inspection|工业机器视觉、标定与精密检测]]与[[post:industrial-ai-defect-detection-quality-prediction|工业 AI 缺陷检测、异常检测与质量预测]]。
