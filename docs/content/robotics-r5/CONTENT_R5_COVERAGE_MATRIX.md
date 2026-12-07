# Content-R5 覆盖矩阵

基线为 PR #56 合并后的 `a7a0485`。矩阵依据 R1/R2/R3/R4 交付报告与现有正文建立。R5 的共同工程单位是「可部署、可测试、可恢复的机器人软件系统」，把 R2 感知、R3 策略、R4 规划控制的算法黏合为运行系统。

| R5 | 已有覆盖 | R5 补充的技术证据 | 相关站内实践 |
| --- | --- | --- | --- |
| 01 · [机器人软件工程技术全景](../../../data/posts/robot-software-engineering-panorama.md) | R1 具身智能六层全景；R4 运动规划控制五层链路 | 软件分层、中间件选型、组件式/模型驱动架构与选型顺序 | 2R 运动学、路径规划实验室、CS422 |
| 02 · [ROS 2 通信机制](../../../data/posts/ros2-dds-qos-communication.md) | 已有工业协议笔记的产线通信背景 | DDS/DCPS、Topic/Service/Action、QoS 策略与兼容性匹配 | 工业协议笔记 |
| 03 · [ROS 2 执行机制](../../../data/posts/ros2-executor-lifecycle-concurrency.md) | R3 策略部署的实时推理时序 | Executor 类型、Callback Group 并发、Lifecycle、处理链响应时间分析 | CS422、EE311 |
| 04 · [URDF、Xacro、SRDF、TF2](../../../data/posts/urdf-xacro-srdf-tf2-model.md) | R2 相机标定与 SE(3) 位姿；R4 李群运动学 | 连杆/关节树、参数化宏、语义免检表、TF2 时间戳变换树 | 手眼标定实验室、2R 运动学 |
| 05 · [MoveIt 2 规划架构](../../../data/posts/moveit2-planning-scene-execution.md) | R4 采样式/优化式规划算法 | move_group、Planning Scene 世界模型、规划管线与轨迹执行 Action | 路径规划实验室、CS422 |
| 06 · [ros2_control 硬件接口](../../../data/posts/ros2-control-hardware-interface.md) | R4 关节伺服与力控算法 | Controller Manager、硬件抽象、控制器链与控制周期实时性 | PID 控制实验室、EE311 |
| 07 · [仿真平台对比](../../../data/posts/gazebo-mujoco-isaac-sim-comparison.md) | R3 域随机化与系统辨识；已有数字孪生 | Gazebo Classic vs 新 Gazebo、Isaac Sim vs Isaac Lab、GPU 并行取舍 | 数字孪生制造 |
| 08 · [仿真物理引擎](../../../data/posts/robot-simulation-physics-engines.md) | R4 刚体动力学算法与碰撞检测 | 接触互补/LCP、库仑摩擦、时间步进、穿透/抖动/能量漂移根源 | CS422 |
| 09 · [Nav2 行为树导航](../../../data/posts/nav2-behavior-tree-navigation.md) | 已有 SLAM 概述的定位建图 | 行为树任务编排、AMCL/SLAM Toolbox、DWA 局部控制与恢复行为 | 路径规划实验室、SLAM 概述 |
| 10 · [机器人实时软件部署](../../../data/posts/robot-realtime-deployment.md) | R3 策略推理部署；R4 伺服带宽 | 时延/抖动来源、PREEMPT_RT 与调度、DDS 实时配置、确定性量化 | EE311 |
| 11 · [测试、rosbag2、诊断与故障恢复](../../../data/posts/robot-testing-rosbag2-diagnostics.md) | R1 通用真机评测协议；已有 VLA 评测 | 静态分析/运行时保障、rosbag2 回放、看门狗与故障恢复模式 | VLA 评测 |
| 12 · [机器人软件综合工程案例](../../../data/posts/robot-software-engineering-case.md) | R4 端到端规划控制案例；R3 学习链路案例；R2 UR5 系统 | 确定性仿真跑通感知-任务-规划-执行-监控-回放-故障状态机，六类验证场景 | 2R 运动学、PID 实验室 |

## 系列关系

系列导航通过 R5-01 建立，细节文章按工程依赖交叉引用。R1–R4 与既有文章增补对应阅读入口，形成双向链接：

- R1 全景新增 R5 全景与综合案例入口。
- R2 感知全景新增模型描述与综合案例入口；相机标定新增 TF2 时间同步入口。
- R3 学习路线新增实时部署与综合案例入口；策略推理部署新增实时性入口。
- R4 规划控制全景新增软件工程全景、MoveIt 2 与 ros2_control 入口；R4 案例新增 R5 软件案例对照入口。
- 已有《数字孪生制造》新增仿真平台与物理引擎入口。
- 已有《SLAM 概述》新增 Nav2 导航入口。

实验室按现有 `#/lab/` 路由连接，课程按 `#/course/` 路由连接。图谱节点类型沿用既有契约。

## 论文引用

R5 正文直接引用 30 条新增论文边，全部来自本批 BibTeX，分布在六个分类：机器人中间件、实时通信与调度、机器人软件架构、仿真物理引擎、导航与行为树、软件测试与可靠性。论文与官方软件文档在[来源登记表](CONTENT_R5_SOURCE_REGISTER.csv)分别登记，官方文档不伪装为学术论文。