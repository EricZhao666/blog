规划器给出轨迹，谁来把它变成电机电流？ros2_control 是 ROS 2 的控制框架，用统一的硬件抽象把"控制器算法"与"真实硬件/仿真"解耦。本篇是[[post:moveit2-planning-scene-execution|MoveIt 2]]的执行下游，也是[[post:robot-joint-servo-disturbance-compensation|关节伺服]]算法的软件载体。

## 三层结构

```text
Controller Manager（节点）
  ├─ 加载/切换控制器（chainable controllers）
  ├─ 以固定周期 read() → update() → write()
  └─ Resource Manager：管理状态/命令接口
Hardware Component（硬件抽象）
  ├─ StateInterface：关节位置/速度/力矩反馈
  └─ CommandInterface：位置/速度/力矩指令
真实硬件驱动 或 仿真插件（gz_ros2_control / mujoco_ros2_control）
```

Controller Manager 以固定控制周期（如 100 Hz–1 kHz）循环：从硬件 read 状态 → 调用控制器 update 计算命令 → write 到硬件。控制器只读写抽象接口，不关心背后是真实电机还是仿真。

## 控制器与接口

常见控制器：joint_trajectory_controller（接收 FollowJointTrajectory）、forward_command_controller（直接转发命令）、diff_drive_controller（差速底盘）、admittance_controller（导纳）。控制器可链式串接（chainable）：例如位置控制器输出作为速度控制器的参考。

```yaml
# ros2_control 控制器配置（概念示例）
controller_manager:
  ros__parameters:
    update_rate: 250  # Hz
    joint_state_broadcaster:
      type: joint_state_broadcaster/JointStateBroadcaster
    arm_controller:
      type: joint_trajectory_controller/JointTrajectoryController
arm_controller:
  ros__parameters:
    joints: [joint1, joint2]
    command_interfaces: [position]
    state_interfaces: [position, velocity]
```

硬件抽象通过 URDF 的 <ros2_control> 标签声明接口类型与参数，驱动插件实现 read/write。这种声明式接口让同一控制器既能跑真机也能跑仿真。

## 实时性

控制循环是硬实时路径：read/update/write 必须在周期内完成，抖动会直接变成力矩抖动。[OROCOS 的实时运动控制内核](#/papers?kind=paper&target=pub-bruyninckx-orocos-2001)早就强调这一点。ros2_control 的实时性依赖：PREEMPT_RT 内核、控制线程绑核与实时优先级、避免在控制循环里分配内存或加锁等待。详见[[post:robot-realtime-deployment|实时部署]]。

```text
控制周期预算（250 Hz → 4 ms）
  read（硬件通信） + update（控制律） + write（硬件通信） < 4 ms
  任一环节超时 → 周期抖动 → 跟踪误差与力矩波动
```

## 仿真接入

新 Gazebo 用 gz_ros2_control 插件，MuJoCo 用 mujoco_ros2_control，它们实现同一 Hardware Component 接口，把仿真状态喂给 Controller Manager。注意 Gazebo Classic 的 gazebo_ros2_control 已随 Classic 于 2025 年 1 月 EOL，且从未发布到 Jazzy/Noble，新项目应使用 gz_ros2_control（见[[post:gazebo-mujoco-isaac-sim-comparison|仿真平台对比]]）。

## 调试方法

```bash
ros2 control list_controllers          # 控制器状态（active/inactive）
ros2 control list_hardware_interfaces  # 状态/命令接口与可用性
ros2 control switch_controllers --activate arm_controller
ros2 topic hz /joint_states            # 状态广播频率
```

- 控制器加载失败：查类型名拼写与参数 yaml。
- 接口冲突：两个控制器抢同一 command interface → Resource Manager 拒绝。
- 周期抖动：查控制线程优先级、是否被其他回调抢占（见[[post:ros2-executor-lifecycle-concurrency|执行机制]]）。

## 常见故障与限制

- 控制循环里做阻塞 I/O 或内存分配 → 抖动。
- 命令接口与控制器不匹配（位置控制器配速度接口）。
- 仿真与真机接口参数不一致 → sim-to-real 偏差（见[[post:sim-to-real-randomization-system-identification|仿真迁移]]）。
- 把 ros2_control 当规划器：它只做跟踪，不做避障规划。

## 来源与延伸

- 官方：[ros2_control 文档](https://control.ros.org/)、[ros2_control Concepts](https://control.ros.org/master/doc/ros2_control/controller_manager/doc/userdoc.html)。
- 论文：[OROCOS 实时控制](#/papers?kind=paper&target=pub-bruyninckx-orocos-2001)、[ROS 2 设计](#/papers?kind=paper&target=pub-ros2-design-2022)。
- 控制算法见[[post:robot-joint-servo-disturbance-compensation|关节伺服]]与[[post:force-compliance-control|力控柔顺]]；上游规划见[[post:moveit2-planning-scene-execution|MoveIt 2]]；实时性见[[post:robot-realtime-deployment|实时部署]]。
