从相机给出目标位姿到关节电机真正动起来，中间隔着运动学、动力学、规划、轨迹与控制五层。本系列按这个顺序展开：从[[post:robotics-embodied-ai-panorama|机器人与具身智能全景]]的六层结构进入，聚焦"给定目标位姿，如何让机器人安全、平滑、按时地到达"这条链路。

R1 讨论机器人整体技术版图，R2 讨论视觉感知与抓取，R3 讨论策略学习。本系列回到经典方法：这些方法有明确的数学形式、可证明的性质和可复现的工程行为，是学习策略与视觉伺服的基础设施。

## 一条链路的五个问题

| 层 | 输入 | 输出 | 关键约束 |
| --- | --- | --- | --- |
| 运动学 | 关节角 | 末端位姿 | 奇异位形、关节限位 |
| 动力学 | 关节角、速度、力矩 | 加速度 | 惯量耦合、重力、摩擦 |
| 路径规划 | 起止位形与障碍物 | 无碰撞位形路径 | 完备性、最优性、耗时 |
| 轨迹生成 | 路径与时间 | 位形-时间曲线 | 速度、加速度、加加速度上限 |
| 伺服控制 | 参考轨迹与状态 | 关节力矩 | 带宽、稳定性、抗扰 |

五层之间不是串行关系。规划器需要运动学做碰撞检测，控制器需要动力学做前馈，轨迹生成需要知道执行器的能力上限。选型时先看链路里最紧的那一环。

## 每一层的技术选择

### 运动学：解析还是数值

连杆机构有解析逆解时，解析法精确、耗时恒定、可枚举全部分支。数值法（雅可比迭代、阻尼最小二乘）通用但需要处理奇异性。冗余自由度机械臂没有唯一解，必须额外给出准则：最小范数、任务优先级或可操作度最大化。

### 规划：采样还是优化

采样式方法（[PRM](#/papers?kind=paper&target=pub-kavraki-prm-1996)、[RRT](#/papers?kind=paper&target=pub-lavalle-kuffner-rrt-1999)、[RRT*](#/papers?kind=paper&target=pub-karaman-frazzoli-rrt-star-2011)、[BIT*](#/papers?kind=paper&target=pub-gammell-bit-star-2015)）在高维空间里几乎总是能给出解，但路径粗糙、需要后处理。优化式方法（[CHOMP](#/papers?kind=paper&target=pub-zucker-chomp-2013)、[STOMP](#/papers?kind=paper&target=pub-kalakrishnan-stomp-2011)、[TrajOpt](#/papers?kind=paper&target=pub-schulman-trajopt-2014)）轨迹平滑但依赖初值、可能陷入局部极小。工程上常见组合是采样给初值、优化做平滑。

### 轨迹：多项式还是时间最优

多项式插值给出闭式表达，容易验证约束。时间最优参数化（[TOPP-RA](#/papers?kind=paper&target=pub-pham-toppra-2014)）在固定路径上把时间压到最短，代价是计算更复杂、且需要明确的速度与加速度边界。在线场景常用加加速度受限的即时生成（[Ruckig](#/papers?kind=paper&target=pub-berscheid-ruckig-2021)）。

### 控制：反馈还是模型

PD 加重力补偿结构简单、鲁棒，但高速时跟踪误差大。计算力矩控制用动力学模型做前馈，跟踪精度高但对模型误差敏感。模型预测控制能显式处理约束，代价是求解耗时与模型依赖。

## 什么情况下不要用复杂方法

```text
固定工位、固定节拍、无遮挡
  → 关节空间多项式 + PD，足够可靠

固定路径、要求最短时间
  → 时间最优参数化 + 动力学前馈

障碍物多、位形空间高维
  → 采样式规划 + 捷径平滑 + 轨迹优化

接触任务、环境刚度未知
  → 阻抗或导纳控制，位置精度让位于力安全
```

复杂度总是对应着可维护成本。把最简单能满足需求的方法写清楚，比堆叠先进算法更能在产线上活下来。

## 阅读和实践顺序

1. 先读[[post:robot-lie-groups-se3-kinematics|李群李代数与空间运动学]]，把位姿的表示和复合规则定下来。
2. 再读[[post:robot-inverse-kinematics-jacobian-singularity|逆运动学、雅可比与奇异性]]，理解冗余自由度与奇异的处理。
3. 接着读[[post:robot-rigid-body-dynamics-algorithms|刚体动力学与 RNEA、CRBA、ABA]]，为控制律准备模型。
4. 规划部分按[[post:robot-sampling-based-motion-planning|采样式运动规划]]与[[post:robot-optimization-based-motion-planning|优化式运动规划]]两篇对照。
5. 然后读[[post:robot-trajectory-time-parameterization|轨迹时间参数化]]与[[post:robot-collision-detection-realtime-planning|碰撞检测与实时规划]]。
6. 控制部分依次是[[post:robot-joint-servo-disturbance-compensation|关节伺服与扰动补偿]]、[[post:robot-lqr-ilqr-ddp-mpc|LQR、iLQR、DDP 与 MPC]]、[[post:robot-operational-space-impedance-control|操作空间与阻抗控制]]。
7. 最后用[[post:robot-motion-planning-control-case|端到端规划控制案例]]把整条链路跑通。

## 站内实践入口

- [二连杆运动学实验室](#/lab/robot-2r)：复查正逆运动学、双分支与奇异边界。
- [路径规划实验室](#/lab/path-planning)：对照 A* 与 Dijkstra 的搜索行为。
- [运动轨迹规划实验室](#/lab/motion-profile)：梯形与七段 S 曲线的约束与耗时。
- [PID 控制实验室](#/lab/pid-control)：离散 PID、饱和与抗饱和。

课程侧可以配合[机器人与自动化 (CS422)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%9C%BA%E5%99%A8%E4%BA%BA%E4%B8%8E%E8%87%AA%E5%8A%A8%E5%8C%96-(CS422))、[MECH7010 机器人学](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CMECH7010-%E6%9C%BA%E5%99%A8%E4%BA%BA%E5%AD%A6)与[控制系统设计 (EE311)](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%8E%A7%E5%88%B6%E7%B3%BB%E7%BB%9F%E8%AE%BE%E8%AE%A1-(EE311))。已有文章[[post:arm-trajectory-planning|机械臂轨迹规划简述]]是本系列的入门前置，[[post:force-compliance-control|机械臂力控与柔顺控制]]与[[post:rl-robot-control|强化学习在机器人控制中的应用]]分别在力控与学习控制方向做延伸。


## 软件工程延伸

规划与控制算法要落到系统，需要框架与中间件。[[post:robot-software-engineering-panorama|机器人软件工程全景]]展开整体架构，[[post:moveit2-planning-scene-execution|MoveIt 2]]与[[post:ros2-control-hardware-interface|ros2_control]]分别是规划与执行的软件载体。

## 产线集成延伸
运动规划走出单机、进入工作站时，还要校核负载、惯量、抓取力与节拍预算，见[[post:robot-workstation-end-effector-line-integration|工业机器人工作站、末端执行器与产线集成]]。
