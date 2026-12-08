算法跑通和系统能部署是两件事。一个在 notebook 里成功的抓取策略，要变成产线上 7×24 小时运行的机器人，中间隔着进程管理、通信中间件、实时调度、模型描述、测试与故障恢复一整套软件工程。本系列从[[post:robotics-embodied-ai-panorama|机器人与具身智能全景]]的六层结构进入，聚焦"算法如何变成可靠运行的软件系统"这条链路，与[[post:robot-motion-planning-control-panorama|运动规划与控制全景]]的算法链路互补。

R2 讲视觉感知与抓取，R3 讲策略学习与部署，R4 讲运动规划与控制算法。本系列回到把这些算法黏合起来的软件基础设施：ROS 2 通信与执行、模型描述、规划与控制框架、仿真平台、实时部署、测试诊断，最后用一个综合工程案例收尾。

## 机器人软件的分层

| 层 | 职责 | 典型组件 | 关键约束 |
| --- | --- | --- | --- |
| 感知 | 传感器驱动、标定、位姿估计 | 相机/激光驱动、[[post:object-6d-pose-estimation-foundationpose|6D 位姿]] | 时延、时间戳同步 |
| 任务 | 目标管理、状态机、行为树 | Nav2 BT、任务调度器 | 可取消、可恢复 |
| 规划 | 路径/轨迹生成 | MoveIt 2、[[post:robot-sampling-based-motion-planning|采样式规划]] | 完备性、耗时 |
| 执行 | 轨迹跟踪、伺服 | ros2_control、[[post:robot-joint-servo-disturbance-compensation|关节伺服]] | 带宽、确定性 |
| 监控 | 诊断、看门狗、安全停止 | diagnostic_updater、安全层 | 失效检测、安全态 |

这些层不是串行流水线，而是通过中间件解耦的并发节点集合。感知节点不知道规划器是谁，规划器不关心执行器用什么电机——它们只约定消息接口。这种解耦是机器人软件可维护性的根源。

## 为什么需要中间件

直接写 socket 或共享内存也能通信，但机器人系统有一组特殊需求：多对多发现（节点动态上下线）、服务质量分级（传感器流可以丢、控制指令不能丢）、跨语言跨进程、时间戳与坐标变换贯穿全链路。机器人中间件就是把这些需求标准化。

[ROS 2 的设计论文](#/papers?kind=paper&target=pub-ros2-design-2022)系统说明了这套架构：以 DDS 为传输底座，rcl/rclcpp/rclpy 为客户端库，rmw 为可替换中间件抽象层。历史上还有几条路线：[YARP](#/papers?kind=paper&target=pub-metta-yarp-2006) 面向人形机器人的便携组件框架，[OROCOS](#/papers?kind=paper&target=pub-bruyninckx-orocos-2001) 强调实时运动控制内核，[RT-Middleware](#/papers?kind=paper&target=pub-ando-rtm-2005) 走分布式组件标准化（OMG RTC）。它们的取舍不同，但都指向同一个结论：机器人软件需要组件化与通信抽象。

## 架构风格：组件、分层与模型驱动

[机器人软件架构的系统映射研究](#/papers?kind=paper&target=pub-ahmad-robot-arch-2016)把文献中的架构归纳为几类：分层式、组件式、面向服务、模型驱动。工程上最常见的是组件式——每个节点是一个组件，通过受约束的接口交互。

[BRICS 组件模型](#/papers?kind=paper&target=pub-bruyninckx-brics-2013)把关注点拆成计算、通信、协调、配置四个正交维度，避免把业务逻辑和通信胶水混在一起。[GenoM](#/papers?kind=paper&target=pub-fleury-genom-1997) 用代码生成标准化模块骨架与控制流，[SmartSoft](#/papers?kind=paper&target=pub-schlegel-smartsoft-2006) 则把组件交互限制在少数几种通信模式（send/query/push）以保证互操作。这些思想的共同点是：用结构约束换可预测性。

```text
组件式机器人系统的典型数据流
  感知节点 ──(PoseStamped)──▶ 任务节点 ──(PlanMotion.Action)──▶ 规划节点
                                  │                              │
                                  │◀──────(trajectory)───────────┘
                                  └──(FollowJointTrajectory.Action)──▶ 执行节点
  监控节点 ◀──(JointState / diagnostics)── 执行节点
  安全节点 ──(stop, TransientLocal)──▶ 执行节点
```

## 选型顺序

1. 先定接口契约：消息类型、Topic/Service/Action 划分、QoS 等级。接口稳定后各层可独立替换。
2. 再定执行模型：哪些回调要并发、哪些必须互斥、哪些节点要 Lifecycle 管理。见[[post:ros2-executor-lifecycle-concurrency|ROS 2 执行机制]]。
3. 然后定模型描述：URDF/TF2 是规划、控制、仿真共用的几何与坐标基础。见[[post:urdf-xacro-srdf-tf2-model|机器人模型描述]]。
4. 最后选仿真与部署平台：见[[post:gazebo-mujoco-isaac-sim-comparison|仿真平台对比]]与[[post:robot-realtime-deployment|实时部署]]。

不要反过来——先堆算法再补架构，往往要把通信和时序推倒重来。

## 什么情况下不要用复杂架构

```text
单工位、固定节拍、单进程足够
  → 一个节点 + 定时器，不必拆微服务

需要多传感器融合、多任务、团队协作
  → 组件化 + ROS 2 + 明确 QoS

安全关键、需要证明正确性
  → 模型驱动 + 运行时保障（见测试篇）
```

复杂度对应维护成本。把最简单能满足需求的结构写清楚，比追求"先进架构"更能在现场活下来。这与[[post:digital-twin-manufacturing|数字孪生制造]]和[[post:smart-production-line|智能产线]]里强调的工程克制一致。

## 站内实践与延伸

- [二连杆运动学实验室](#/lab/robot-2r)与[路径规划实验室](#/lab/path-planning)：理解被软件调度的算法对象。
- 课程[机器人与自动化 (CS422)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%9C%BA%E5%99%A8%E4%BA%BA%E4%B8%8E%E8%87%AA%E5%8A%A8%E5%8C%96-(CS422))。
- 已有[[post:industrial-protocols-notes|工业协议笔记]]给出产线通信背景，[[post:robot-policy-inference-deployment|策略推理部署]]给出学习模型的部署视角。
- 本系列后续依次是[[post:ros2-dds-qos-communication|ROS 2 通信机制]]、[[post:ros2-executor-lifecycle-concurrency|执行机制]]、[[post:urdf-xacro-srdf-tf2-model|模型描述]]、[[post:moveit2-planning-scene-execution|MoveIt 2]]、[[post:ros2-control-hardware-interface|ros2_control]]、[[post:gazebo-mujoco-isaac-sim-comparison|仿真平台]]、[[post:robot-simulation-physics-engines|物理引擎]]、[[post:nav2-behavior-tree-navigation|Nav2 导航]]、[[post:robot-realtime-deployment|实时部署]]、[[post:robot-testing-rosbag2-diagnostics|测试诊断]]，最后用[[post:robot-software-engineering-case|综合工程案例]]跑通整条链路。

## 工业控制延伸
机器人软件之外，工作站与产线依赖 PLC、状态机与工业协议，见[[post:plc-state-machine-industrial-control|PLC、状态机与工业控制系统]]与[[post:industrial-protocols-it-ot-convergence|工业通信协议与 IT/OT 融合]]。
