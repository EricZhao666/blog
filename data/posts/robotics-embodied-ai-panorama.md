# 机器人技术全景：从传统控制到具身智能

过去半个世纪，工业机器人靠“高精度结构化环境 + 离线示教轨迹 + 经典伺服控制”建立了现代制造业底座；而近五年兴起的**具身智能（Embodied AI）**与 **Vision-Language-Action（VLA）**，则试图把大模型的语义泛化、多传感器 SLAM 的三维空间理解、学习型动作生成与传统实时控制连接成一条可工程落地的完整闭环。

本文作为站内机器人与具身智能方向的**知识导航入口**，建立从底层感知到系统集成的**六层技术体系（A–F）**，并在文末收录经核实的 **27 项核心开源技术资源目录**（检索核实日期：2026-12-01）。

## 1. 研究背景与问题定义

### 1.1 传统自动化 vs 具身智能的数学本质差异

在经典机器人控制体系中，环境状态 `s_env` 与目标位姿 `T_target` 被假定为事先已知且高度可重复，控制律围绕标称动力学与几何模型设计：

```text
传统分层控制闭环：
  已知CAD/标定坐标 ──► 运动规划 q*(t) ──► PID / 计算力矩 / 阻抗控制 τ(t) ──► 机器人本体
```

而在开放半结构化环境中，机器人无法预先知道物体形状、摆放位姿、光照干扰或任务语义，必须在**部分可观测马尔可夫决策过程（POMDP）**与**几何不确定性**下完成“感知—认知—行动—控制”一体化闭环：

```text
给定多模态观测序列 o_{<=t} (RGB-D / LiDAR / IMU / 力矩 / 关节角 q_t) 与自然语言指令 l：
1. 空间状态估计：p(T_{W,B}^t, Map | o_{<=t})                （SLAM / 3D 重建 / 手眼标定）
2. 技能与策略生成：p(A_{t:t+H} | o_{<=t}, T_{W,B}^t, l)       （VLA / World-Action Model / 抓取）
3. 底层安全与伺服跟踪：u_t = SafetyFilter( Ctrl(A_t, q_t, F_ext) ) （运动规划 / 力控 / 硬实时保护）
```

## 2. 六层机器人技术知识体系（A–F）与站内导航

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ F. 系统集成与工程验证（ROS2 / MoveIt2 / Nav2 / Sim-to-Real / 工业产线）     │
├─────────────────────────────────────────────────────────────────────────┤
│ E. 数据、训练及评测（OXE / DROID / LeRobot / LIBERO / EgoScale / 评测协议） │
├─────────────────────────────────────────────────────────────────────────┤
│ D. 运动规划与控制（正逆运动学 / PID / 轨迹规划 / S曲线 / 阻抗导纳力控）       │
├─────────────────────────────────────────────────────────────────────────┤
│ C. 技能及动作生成（ACT / Diffusion / Flow Matching / GraspNet / AnyGrasp）│
├─────────────────────────────────────────────────────────────────────────┤
│ B. 认知与任务决策（VLA 演进 / 双系统架构 / 记忆 MemoryVLA / World-Action）  │
├─────────────────────────────────────────────────────────────────────────┤
│ A. 感知与空间理解（ORB-SLAM3 / VINS / LIO-SAM / FAST-LIO2 / VGGT-SLAM）  │
└─────────────────────────────────────────────────────────────────────────┘
```

### A. 感知与空间理解

解决“机器人在哪、周围三维几何与语义是什么”：
- 全景与前端基石：[[post:slam-overview-filtering-to-graph|SLAM技术全景：从滤波到图优化]]、[[post:visual-slam-frontend|视觉SLAM前端：特征提取与匹配]]、[[post:deep-learning-in-slam|深度学习在SLAM中的应用]]
- 视觉惯性定位：[[post:orb-slam3-vins-mono-visual-inertial|ORB-SLAM3、VINS-Mono与视觉惯性定位]]
- 激光惯性定位：[[post:fast-lio2-vs-lio-sam-math-architecture|FAST-LIO2与LIO-SAM的数学及系统架构对比]]
- 多传感器紧耦合：[[post:lvi-sam-and-fast-livo2-tightly-coupled|LVI-SAM与FAST-LIVO2：多传感器紧耦合]]
- 学习型三维空间感知：[[post:droid-slam-to-vggt-slam-learned-3d|从DROID-SLAM到VGGT-SLAM：学习型三维空间感知]]
- 交互实验：[卡尔曼滤波与传感器融合实验室](#/lab/kalman-filter)

### B. 认知与任务决策

解决“如何把自然语言意图、历史记忆与物理因果推演转化为技能策略”：
- 领域概览与演进：[[post:embodied-ai-notes|具身智能：让AI真正"住进"物理世界]]、[[post:vla-model-intro|VLA模型入门：从RT-1到OpenVLA]]、[[post:vla-evolution-rt1-to-pi07|VLA模型技术演进：从RT-1到π₀.₇]]
- 模型内部解构：[[post:vla-architecture-vision-llm-action-head|VLA架构解析：视觉编码器、语言骨干与Action Head]]
- 世界模型与长短期记忆：[[post:world-models-and-world-action-models|World Model、World-Action Model与具身智能]]
- 强化学习基础：[[post:rl-from-mdp-to-ppo|强化学习入门：从MDP到PPO]]、[[post:rl-robot-control|强化学习在机器人控制中的应用]]

### C. 技能及动作生成

解决“如何在高维连续空间高效生成多模态、可接触的操作动作”：
- 动作生成数学原理：[[post:action-generation-act-diffusion-flow|ACT、Diffusion Policy与Flow Matching动作生成原理]]
- 视觉抓取与坐标打通：[[post:robot-grasping-survey|机械臂抓取技术：从解析法到学习方法]]、[[post:visual-grasping-graspnet-anygrasp-hand-eye|从视觉感知到机械臂抓取：GraspNet、AnyGrasp与手眼标定]]
- 关联课程与实验：[GRCNN 抓取检测](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CGRCNN-%E6%8A%93%E5%8F%96%E6%A3%80%E6%B5%8B)、[手眼标定与三维坐标变换实验室](#/lab/hand-eye-calibration)

### D. 运动规划与控制

解决“如何以硬实时节拍安全、平滑、柔顺地驱动关节与执行器”：
- 站内基础笔记：[[post:robotics-textbook-notes|《机器人学导论》重点梳理]]、[[post:arm-trajectory-planning|机械臂轨迹规划简述]]、[[post:force-compliance-control|机械臂力控与柔顺控制]]
- 关联课程：[机器人与自动化 (CS422)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%9C%BA%E5%99%A8%E4%BA%BA%E4%B8%8E%E8%87%AA%E5%8A%A8%E5%8C%96-(CS422))、[MECH7010 机器人学](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CMECH7010-%E6%9C%BA%E5%99%A8%E4%BA%BA%E5%AD%A6)
- 交互实验：[二连杆机器人运动学](#/lab/robot-2r)、[PID 控制系统](#/lab/pid-control)、[A* / Dijkstra 路径规划](#/lab/path-planning)、[梯形与七段 S 曲线](#/lab/motion-profile)

### E. 数据、训练及评测

解决“数据从哪来、怎么混合归一化、如何在公平协议下验证真机泛化”：
- 数据底座：[[post:robot-training-data-oxe-droid-lerobot|机器人训练数据体系：Open X-Embodiment、DROID与LeRobot]]
- 评测体系：[[post:evaluating-vla-benchmarks-generalization-real-robot|如何正确评价VLA：Benchmark、泛化与真实机器人验证]]
- 过程监控实验：[OEE 生产效率分析](#/lab/oee-analysis)、[SPC 统计过程控制](#/lab/spc-analysis)

### F. 系统集成与工程验证

解决“实验室策略如何跨过 Sim-to-Real、工业通信、多车调度与产线安全门禁”：
- 站内工程文章：[[post:sim-to-real-gap|Sim-to-Real Gap：具身智能落地的最后一公里]]、[[post:vla-industrial-challenges|VLA模型在工业场景的落地挑战与思考]]、[[post:industrial-protocols-notes|工业通信协议实战笔记]]、[[post:smart-production-line|从传统产线到智能产线]]、[[post:digital-twin-manufacturing|数字孪生在产线中的应用]]
- 调度与系统实验：[AGV/RGV 动态调度实验室](#/lab/agv-scheduling)

## 3. 核心算法与数据流闭环示意（概念示例，未运行）

```python
# 概念示例伪代码（未运行）：六层闭环的最小系统主循环
def embodied_control_tick(sensors, instruction, slam_est, vla_policy, safety_ctrl):
    # A 感知层：高频里程计/点云地图位姿估计
    T_world_base = slam_est.update(sensors.imu, sensors.camera_or_lidar)
    # B+C 认知与动作生成层（低频或异步：5-50 Hz）
    action_chunk = vla_policy.predict_chunk(
        images=sensors.rgb_views,
        proprio=sensors.joint_pos,
        instruction=instruction,
        pose_context=T_world_base
    )
    # D+F 运动规划、力控与工业安全硬限幅层（高频：200-1000 Hz）
    safe_cmd = safety_ctrl.filter_and_track(
        target_chunk=action_chunk,
        joint_state=sensors.joint_state,
        wrench=sensors.ft_sensor
    )
    return safe_cmd
```

## 4. 开源技术资源全景清单（27 项，检索核实日期：2026-12-01）

> **口径说明**：下表全部为第三方开源项目、数据集、仿真基准或公开研究框架（非博客作者个人工程作品）。列表严格区分**开源代码（Open Code）**、**开放权重（Open Weights）**、**公开技术报告（Public Tech Report）**与**非商用/受控授权（Non-Commercial / Gated SDK）**，不将演示报告写成已完全开放商用权重。

### 4.1 机器人策略与 VLA 框架（9 项）

| 名称 | 类型 | 维护方 | 主要用途 | 官方链接与对应论文 | 许可证与开放范围（2026-12-01） |
| --- | --- | --- | --- | --- | --- |
| **OpenVLA & OpenVLA-OFT** | VLA 模型/微调 | Stanford / UC Berkeley 等 | 7B 开源 VLA 及并行连续高效微调 | [openvla](https://github.com/openvla/openvla) · [openvla-oft](https://github.com/moojink/openvla-oft) · [OpenVLA](#/papers?kind=paper&target=paper-74) · [OFT](#/papers?kind=paper&target=pub-openvla-oft-2025) | 代码 MIT；权重公开（继承 Llama-2 社区协议） |
| **openpi** | VLA 框架/权重 | Physical Intelligence | π₀、π₀-FAST、π₀.₅ 推理与微调（含服务端） | [openpi](https://github.com/Physical-Intelligence/openpi) · [π₀](#/papers?kind=paper&target=pub-pi0-2024) · [π₀.₅](#/papers?kind=paper&target=pub-pi05-2025) | 代码 Apache 2.0；π₀/π₀.₅ 权重公开（随 Gemma 条款）；π₀.₇ 仅公开报告/API |
| **LeRobot** | 机器人学习框架 | Hugging Face | PyTorch 数据标准、ACT/Diffusion/SmolVLA 统一训练与真机接入 | [lerobot](https://github.com/huggingface/lerobot) · [SmolVLA](#/papers?kind=paper&target=pub-smolvla-2025) | 代码 Apache 2.0；SmolVLA 权重 Apache 2.0（部分社区权重随卡面条款） |
| **Isaac GR00T** | 通用人形 VLA | NVIDIA | GR00T N1–N1.7 双系统人形/跨本体 VLA 与微调工具链 | [Isaac-GR00T](https://github.com/NVIDIA/Isaac-GR00T) · [GR00T N1](#/papers?kind=paper&target=pub-groot-n1-2025) | 代码 Apache 2.0；N1.7 权重采用 NVIDIA Open Model License（允许商用微调） |
| **RDT-1B** | 双臂扩散 VLA | 清华大学 TSAIL | 1.2B 双臂统一动作空间 Diffusion Transformer | [RoboticsDiffusionTransformer](https://github.com/thu-ml/RoboticsDiffusionTransformer) · [论文](#/papers?kind=paper&target=pub-rdt1b-2024) | 开源代码 + 开放权重（MIT） |
| **Octo** | 通用机器人策略 | Octo Team (Berkeley 等) | 27M/93M 块注意力跨本体扩散策略基准 | [octo](https://github.com/octo-models/octo) · [论文](#/papers?kind=paper&target=pub-octo-2024) | 开源代码 + 开放权重（MIT） |
| **Diffusion Policy** | 动作扩散策略 | Columbia / Stanford / TRI | 经典视觉-动作 DDPM/DDIM 滚动时域策略实现 | [diffusion_policy](https://github.com/real-stanford/diffusion_policy) · [论文](#/papers?kind=paper&target=pub-diffusion-policy-2023) | 开源代码（MIT） |
| **ACT / ALOHA** | 动作分块模仿学习 | Stanford / UC Berkeley | CVAE + Transformer 双臂精细操作与低成本遥操作硬件 | [act](https://github.com/tonyzhaozh/act) · [论文](#/papers?kind=paper&target=pub-act-aloha-2023) | 开源代码与硬件设计（MIT） |
| **GraspNet & AnyGrasp** | 6-DoF/7-DoF 视觉抓取 | 上海交通大学 MVIG | 10 亿标注点云抓取基准与时空连续抓取检测 SDK | [graspnetAPI](https://github.com/graspnet/graspnetAPI) · [anygrasp_sdk](https://github.com/graspnet/anygrasp_sdk) · [GraspNet](#/papers?kind=paper&target=pub-graspnet-1b-2020) · [AnyGrasp](#/papers?kind=paper&target=pub-anygrasp-2023) | graspnetAPI 为 MIT；graspnet-baseline 与数据集限非商用研究；AnyGrasp 为绑定机器指纹的非商用受控 SDK |

### 4.2 数据集与评测基准（5 项）

| 名称 | 类型 | 维护方 | 主要用途 | 官方链接与对应论文 | 许可证与开放范围（2026-12-01） |
| --- | --- | --- | --- | --- | --- |
| **Open X-Embodiment** | 跨本体数据集 | OXE Collaboration | 1M+ 轨迹、22 本体 RLDS 大规模预训练语料 | [open_x_embodiment](https://github.com/google-deepmind/open_x_embodiment) · [论文](#/papers?kind=paper&target=pub-open-x-embodiment-2023) | 代码 Apache 2.0；子集多为 CC BY 4.0（需逐集核查） |
| **DROID** | 野外操作数据集 | Stanford / Berkeley 等 | 76k 轨迹、564 真实场景统一 Franka 工作站数据 | [droid](https://github.com/droid-dataset/droid) · [论文](#/papers?kind=paper&target=pub-droid-2024) | 数据集 CC BY-NC-SA 4.0（非商业） |
| **LIBERO** | 终身学习仿真基准 | UT Austin | 130 个 MuJoCo 操纵任务（Spatial/Object/Goal/100） | [LIBERO](https://github.com/Lifelong-Robot-Learning/LIBERO) · [论文](#/papers?kind=paper&target=pub-libero-2023) | 代码 MIT；数据集 CC BY 4.0 |
| **RoboCasa** | 家庭厨房仿真平台 | UT Austin / NVIDIA | 大规模厨房移动操作场景与合成演示基准 | [robocasa](https://github.com/robocasa/robocasa) | 代码 MIT；资产/数据按对应条款（CC BY 4.0 等） |
| **CALVIN** | 长序列语言指令基准 | Freiburg / Bosch | PyBullet 下连续 5 任务自然语言操纵评测 | [calvin](https://github.com/mees/calvin) | 开源代码与基准（MIT） |

### 4.3 SLAM 与三维空间感知系统（8 项）

| 名称 | 类型 | 维护方 | 主要用途 | 官方链接与对应论文 | 许可证与开放范围（2026-12-01） |
| --- | --- | --- | --- | --- | --- |
| **ORB-SLAM3** | 视觉/VI-SLAM | Univ. of Zaragoza | 单/双目/RGB-D + IMU 多地图 Atlas 完整 SLAM | [ORB_SLAM3](https://github.com/UZ-SLAMLab/ORB_SLAM3) · [论文](#/papers?kind=paper&target=pub-orb-slam3-2020) | GPLv3（商业闭源需授权） |
| **FAST-LIO2** | 激光惯性里程计 | HKU MaRS Lab | 直接法 ESIKF + `ikd-Tree` 高频低漂移 LIO | [FAST_LIO](https://github.com/hku-mars/FAST_LIO) · [论文](#/papers?kind=paper&target=paper-38) | GPLv2 |
| **LIO-SAM** | 激光惯性 SLAM | Tixiao Shan 等 | GTSAM 因子图紧耦合 LIO + GPS + 闭环 | [LIO-SAM](https://github.com/TixiaoShan/LIO-SAM) · [论文](#/papers?kind=paper&target=pub-lio-sam-2020) | BSD-3-Clause |
| **LVI-SAM** | 多传感器 SLAM | Tixiao Shan 等 | VIS+LIS 双向协作因子图紧耦合 LVI-SLAM | [LVI-SAM](https://github.com/TixiaoShan/LVI-SAM) · [论文](#/papers?kind=paper&target=pub-lvi-sam-2021) | BSD-3-Clause |
| **FAST-LIVO2** | 直接法 LIVO | HKU MaRS Lab | 顺序 ESIKF 直接法 LiDAR-Inertial-Visual 彩色建图 | [FAST-LIVO2](https://github.com/hku-mars/FAST-LIVO2) · [论文](#/papers?kind=paper&target=pub-fast-livo2-2024) | GPLv2（商业授权需联系作者） |
| **DROID-SLAM** | 学习型视觉 SLAM | Princeton VL | 光流相关体 + 可微 Dense BA 端到端 SLAM | [DROID-SLAM](https://github.com/princeton-vl/DROID-SLAM) · [论文](#/papers?kind=paper&target=pub-droid-slam-2021) | 开源代码与权重（BSD-3-Clause） |
| **MASt3R-SLAM** | 3D 先验稠密 SLAM | Imperial College (Dyson Lab) | 基于 MASt3R 先验的无内参单目实时 Sim(3) 稠密 SLAM | [MASt3R-SLAM](https://github.com/rmurai0610/MASt3R-SLAM) · [论文](#/papers?kind=paper&target=pub-mast3r-slam-2024) | CC BY-NC-SA 4.0（非商业） |
| **VGGT-SLAM** | 前馈 SL(4) SLAM | MIT SPARK Lab | 基于 VGGT 的 `SL(4)` 流形前馈子图对齐稠密 SLAM | [VGGT-SLAM](https://github.com/MIT-SPARK/VGGT-SLAM) · [论文](#/papers?kind=paper&target=pub-vggt-slam-2025) · [2.0](#/papers?kind=paper&target=pub-vggt-slam2-2026) | 代码 BSD-2-Clause（底座 VGGT 模型权重另遵循对应许可） |

### 4.4 机器人中间件、规划与物理仿真底座（5 项）

| 名称 | 类型 | 维护方 | 主要用途 | 官方链接与对应论文 | 许可证与开放范围（2026-12-01） |
| --- | --- | --- | --- | --- | --- |
| **ROS 2** | 机器人中间件 | Open Robotics / OSRF | 基于 DDS 的分布式通信、生命周期节点与硬件抽象 | [docs.ros.org](https://docs.ros.org/) · [GitHub](https://github.com/ros2) | Apache 2.0 |
| **MoveIt 2** | 机械臂运动规划 | PickNik / ROS 生态 | 运动学求解、OMPL/CHOMP 避障轨迹规划与控制接口 | [moveit.ros.org](https://moveit.ros.org/) · [GitHub](https://github.com/ros-planning/moveit2) | Apache 2.0 |
| **Nav2** | 移动机器人导航栈 | Open Navigation / ROS 生态 | 代价地图、行为树、全局/局部规划与恢复行为 | [docs.nav2.org](https://docs.nav2.org/) · [GitHub](https://github.com/ros-navigation/navigation2) | Apache 2.0 |
| **Isaac Lab** | GPU 并行仿真与 RL | NVIDIA | 基于 Isaac Sim 的大规模 GPU 并行强化学习与模仿学习框架 | [IsaacLab](https://github.com/isaac-sim/IsaacLab) | 框架主体 BSD-3-Clause（部分扩展 Apache 2.0；依赖 Isaac Sim NVIDIA 软件许可） |
| **MuJoCo** | 物理仿真引擎 | Google DeepMind | 高精度多体接触动力学仿真（LIBERO/RoboCasa/ALOHA 底座） | [mujoco](https://github.com/deepmind/mujoco) | Apache 2.0 |

## 5. 工程适用条件、真实局限与安全红线

1. **合规先于部署**：部分主流科研资产（如 ORB-SLAM3/FAST-LIVO2 的 GPLv2/v3、DROID/GraspNet/MASt3R-SLAM 的非商用条款、AnyGrasp 的机器绑定 SDK）存在明确的商业使用限制，工程选型必须在 PoC 阶段先行完成法务核查。
2. **能力边界与安全控制器**：无论是 VLA 策略、SLAM 状态估计还是世界模型预测，都属于存在长尾不确定性的感知与决策模块，**绝对不可替代符合工业安全标准（如 ISO 10218 / ISO/TS 15066 / SIL/PL 安全 PLC）的硬实时安全控制器与物理急停回路**。
3. **推荐阅读路线**：建议初学者按 **D 层（运动学/控制/实验室）→ A 层（SLAM 演进）→ C 层（抓取与动作生成）→ B 层（VLA 与世界模型）→ E 层（数据与评测）→ F 层（产线与 Sim-to-Real）** 循序构建完整知识图谱。

## 6. 参考文献与原始链接

1. Open Robotics. *ROS 2 / MoveIt 2 / Nav2 Documentation*. [docs.ros.org](https://docs.ros.org/) | [moveit.ros.org](https://moveit.ros.org/) | [docs.nav2.org](https://docs.nav2.org/)
2. Google DeepMind. *MuJoCo Physics Engine*. [github.com/deepmind/mujoco](https://github.com/deepmind/mujoco)
3. NVIDIA. *Isaac Lab & Isaac GR00T*. [github.com/isaac-sim/IsaacLab](https://github.com/isaac-sim/IsaacLab) | [github.com/NVIDIA/Isaac-GR00T](https://github.com/NVIDIA/Isaac-GR00T)
4. Hugging Face. *LeRobot*. [github.com/huggingface/lerobot](https://github.com/huggingface/lerobot)
5. Physical Intelligence. *openpi & π₀ / π₀.₅ / π₀.₇*. [github.com/Physical-Intelligence/openpi](https://github.com/Physical-Intelligence/openpi)
- 视觉感知与操作全链路专题（R2 系列）：[[post:robot-perception-manipulation-panorama|机器人视觉感知系统全景：从图像到物理动作]]

从[[post:robot-policy-learning-roadmap|机器人策略学习路线]]选择训练与验证路径。

运动规划与控制的完整链路见[[post:robot-motion-planning-control-panorama|机器人运动规划与控制技术全景]]，它把本系列的六层结构落到运动学、动力学、规划、轨迹与控制五层。

## 机器人软件工程延伸

算法之外，把这些能力黏合成可部署系统的是软件工程层。[[post:robot-software-engineering-panorama|机器人软件工程技术全景]]展开 ROS 2 通信、执行、模型、仿真、实时与测试的完整链路，[[post:robot-software-engineering-case|综合工程案例]]用一个确定性仿真跑通感知到监控的全链路与故障恢复。

## 工业制造延伸
具身智能的工业落点见[[post:industrial-robot-smart-manufacturing-panorama|工业机器人与智能制造技术全景]]，它从 ISA-95 分层、工作站节拍与 OEE 出发，梳理从设备层到执行层的技术链路。
