R4 讲了采样式与优化式规划的算法本身，但算法要落到机器人上，还需要一个框架管理世界模型、碰撞检测、规划器调度与轨迹执行。MoveIt 2 就是这个框架。本篇讲它的软件架构，是[[post:robot-sampling-based-motion-planning|采样式规划]]与[[post:robot-optimization-based-motion-planning|优化式规划]]的工程载体。

## move_group：核心节点

MoveIt 2 的中心是 move_group 节点，对外提供规划与执行的 Action/Service，对内协调几个组件：

```text
move_group
  ├─ Planning Scene     世界模型：机器人状态 + 环境物体 + 免检碰撞表
  ├─ Planning Pipeline  规划器链：OMPL / Pilz / CHOMP / STOMP / MoveIt Servo
  ├─ Collision Checking 基于 Planning Scene 的碰撞查询
  └─ Trajectory Execution  通过 FollowJointTrajectory Action 下发控制器
```

客户端（Python/C++/RViz）向 move_group 发规划请求，move_group 在 Planning Scene 上调用规划管线，得到轨迹后交给执行管理器，执行管理器通过 Action 把轨迹发给 ros2_control 的关节轨迹控制器（见[[post:ros2-control-hardware-interface|ros2_control]]）。

## Planning Scene：一致的世界模型

Planning Scene 是规划时刻的"世界快照"：机器人当前关节态、附着物体、环境碰撞体、SRDF 免检对。它由 /joint_states 、 /collision_object 、 /attached_collision_object 等 Topic 持续更新。

关键工程点：规划用的世界模型必须与执行时的真实世界一致。若规划后环境变了（人或物体进入），原轨迹可能碰撞。MoveIt 2 支持执行前重新校验、以及 Servo 的实时避障。Planning Scene 的时间戳与 TF 一致性直接决定碰撞检测正确性（见[[post:urdf-xacro-srdf-tf2-model|模型描述]]）。

## 规划管线与规划器

MoveIt 2 通过插件加载规划器：

| 管线 | 方法 | 适用 |
| --- | --- | --- |
| OMPL | 采样式（RRT-Connect、RRT*、BIT* 等） | 高维、复杂障碍 |
| Pilz Industrial Motion Planner | 确定性直线/圆弧/关节插值 | 工业固定路径 |
| CHOMP/STOMP | 优化式 | 平滑轨迹、代价优化 |
| MoveIt Servo | 实时速度级伺服 | 遥操作、视觉伺服 |

采样式与优化式的算法取舍见 R4 两篇；MoveIt 2 的价值是把它们统一在 Planning Scene 与执行接口之下，可切换、可组合（采样给初值、优化做平滑）。

```python
# MoveIt 2 Py：规划到目标位姿（概念示例，接口以 MoveIt 2 文档为准）
from moveit.planning import MoveItPy
moveit = MoveItPy(node_name="moveit_py")
arm = moveit.get_planning_component("manipulator")
arm.set_start_state_to_current_state()
arm.set_goal_state(pose_stamped_msg=goal_pose, pose_link="tool0")
plan = arm.plan()
if plan:
    arm.execute()
```

## 轨迹执行与时间参数化

规划器输出的几何路径要经过时间参数化（速度/加速度受限）才成为可执行轨迹。MoveIt 2 用 TOTG/Ruckig 等做时间参数化，对应[[post:robot-trajectory-time-parameterization|轨迹时间参数化]]。执行通过 control_msgs/FollowJointTrajectory Action：goal 是轨迹，feedback 是当前进度，result 是成功/失败码，可 cancel。这正是[[post:ros2-dds-qos-communication|通信机制]]里 Action 优于裸 Topic 的实例。

## 调试方法

- RViz Motion Planning 插件：可视化 Planning Scene、碰撞体、规划路径。
- 规划失败：先看 start state 是否在当前关节态、目标是否可达、碰撞是否误报（SRDF 免检表）。
- 执行失败：查控制器是否 active、FollowJointTrajectory 的 goal 时间戳是否过期、关节限位/速度是否越界。
- `ros2 action list` / `ros2 action info` 看执行 Action 状态。

## 常见故障与限制

- Planning Scene 与真实环境不同步 → 规划出的轨迹执行时碰撞。
- 规划器超时：高维 + 窄通道时 OMPL 可能耗时很长，需设 planning_time 与重试。
- 时间参数化越界：轨迹峰值速度/加速度超控制器能力 → 执行报错（R4 案例已量化此现象）。
- 把 MoveIt 当硬实时伺服：默认规划-执行链路非实时，实时避障要用 Servo。

## 来源与延伸

- 官方：[MoveIt 2 文档](https://moveit.picknik.ai/)、[MoveIt 2 Concepts](https://moveit.picknik.ai/main/doc/concepts/concepts.html)。
- 算法基础：[[post:robot-sampling-based-motion-planning|采样式规划]]、[[post:robot-optimization-based-motion-planning|优化式规划]]、[[post:robot-collision-detection-realtime-planning|碰撞检测]]、[[post:robot-trajectory-time-parameterization|时间参数化]]。
- 执行下游见[[post:ros2-control-hardware-interface|ros2_control]]；综合案例见[[post:robot-software-engineering-case|工程案例]]；R4 端到端对照见[[post:robot-motion-planning-control-case|规划控制案例]]。
