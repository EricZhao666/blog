# R5 综合工程案例：模块化机器人软件系统教学仿真

本案例用一个**确定性、只依赖 Python 标准库**的教学仿真，把「感知输入 → 任务管理 → 规划 → 轨迹执行 → 反馈监控 → 日志回放 → 故障处理状态机」整条机器人软件链路跑通，并覆盖六类验证场景。它是[机器人软件综合工程案例](../../../data/posts/robot-software-engineering-case.md)正文的可运行配套。

## 1. 真实性边界（务必区分）

| 类别 | 内容 |
| --- | --- |
| **已实际执行** | 本脚本全部逻辑：确定性消息总线、任务状态机、2R 平面臂解析 IK、quintic 轨迹、离散 P+速度前馈执行、看门狗与误差监控、安全停止与恢复、日志记录与回放校验、确定性重跑自检。均在本机真实运行并产出 `r5_case_results.json/csv`。 |
| **模拟行为** | 通信延迟、反馈超时、节点崩溃、外部扰动、指令乱序/超龄，都是按场景配置**确定性注入**的模拟事件，不是真实 DDS 网络测量，也不是真实硬件行为。 |
| **尚未运行** | 任何真实 ROS 2 / Gazebo / Isaac Sim / Isaac Lab / 机器人硬件。本机为 Windows 且未安装 WSL2，无 ROS 2 环境；第 4 节给出可迁移设计，但相关 rclpy 代码**未在本机执行**。 |

不得把本仿真结果当作真实 ROS 2、Gazebo、Isaac Sim 或硬件验证结果。

## 2. 复现

```bash
python docs/content/robotics-r5/case/r5_robot_software_case.py
```

- 无需第三方依赖，固定随机种子 `20261207`，全部时间来自仿真时钟（与墙钟无关）。
- 脚本内置三项自检并在失败时以非零码退出：正逆运动学互验（< 1e-12 m）、确定性重跑（两次结果字节级一致）、日志回放（从 `/task/state` 消息重建的状态序列与状态机自身记录一致）。
- 输出：`r5_case_results.json`（完整场景、状态转换、拒绝原因、延迟统计、校验）与 `r5_case_results.csv`（逐次任务尝试）。

## 3. 模块与六类验证场景

模块：`PerceptionNode`（目标位姿输入）、`TaskManager`（状态机）、`PlannerNode`（解析 IK + quintic 轨迹）、`ExecutorNode`（离散 P+前馈跟踪、指令拒绝、扰动/崩溃注入）、`MonitorNode`（看门狗 + 误差监控）、`SafetyLayer`（安全停止）、`Bus`（确定性模拟总线 + 日志）。

| 场景 | 注入 | 期望行为 |
| --- | --- | --- |
| S1 正常任务 | 无 | DONE，末端误差 ~1e-6 m |
| S2 不可达目标 | 目标超出工作空间 | 规划拒绝 `unreachable-target`，随后正常目标 DONE |
| S3 通信超时 | 反馈延迟 +0.5 s | 看门狗 `FEEDBACK_TIMEOUT` → 安全停止 → 恢复重试 DONE |
| S4a 过期指令 | 指令延迟 0.6 s（> 0.25 s 年龄上限） | 拒绝 `expired-command`，新指令 DONE |
| S4b 乱序指令 | 旧指令延迟 0.12 s、新指令先到 | 拒绝 `stale-command`（stamp 单调性），新指令 DONE |
| S5 误差超限 | 关节 2 等效速度扰动 0.9 rad/s | `ERROR_LIMIT`（> 0.05 rad）→ 安全停止 → 恢复 DONE |
| S6 节点崩溃 | 执行节点中途失联 | 看门狗超时 → 停止确认超时 → 重启恢复 DONE |

关键参数：仿真步长 5 ms、控制周期 10 ms、反馈周期 20 ms、看门狗阈值 0.15 s、误差上限 0.05 rad、指令年龄上限 0.25 s、P 增益 12 s⁻¹（dt·KP=0.12，稳定）。

恢复态重同步：重启时执行器上报当前位形，规划器按**单调时间戳**过滤迟到反馈，避免用过期状态重新规划（S3 重试因此不会误触发误差超限）。

## 4. 到 ROS 2 的迁移设计（未在本机运行）

下表把教学模块映射到 ROS 2（Humble/Jazzy）节点、Topic 与 Action。消息类型为建议设计，接口名以对应发行版官方文档为准。

| 教学模块 | ROS 2 节点 | 接口 | 类型 / 语义 |
| --- | --- | --- | --- |
| PerceptionNode | `perception_node` | `/perception/target_pose` (pub) | `geometry_msgs/PoseStamped`，QoS Reliable + KeepLast(1) |
| TaskManager | `task_manager` | `/task/state` (pub) | 自定义 `TaskState`，Lifecycle 管理 |
| PlannerNode | `planner_node` | `/planner/plan` (action server) | 自定义 `PlanMotion.Action`（goal: 目标位姿；result: 轨迹/失败原因） |
| ExecutorNode | `executor_node` | `/executor/follow` (action server) | `control_msgs/FollowJointTrajectory`；feedback: 当前关节态 |
| ExecutorNode 反馈 | `executor_node` | `/executor/feedback` (pub) | `sensor_msgs/JointState`，QoS BestEffort + KeepLast(1) |
| MonitorNode | `monitor_node` | `/diagnostics` (pub) | `diagnostic_msgs/DiagnosticArray`；看门狗用 deadline QoS |
| SafetyLayer | `safety_node` | `/safety/stop` (pub) | `std_msgs/Bool` 或 `std_srvs/Trigger`，Reliable + TransientLocal |
| Bus 日志 | `rosbag2` | 录制全部 Topic | `ros2 bag record`，回放 `ros2 bag play` |

迁移要点（详见正文第 12 篇）：

1. **Action 替代裸 Topic 传轨迹**：规划/执行用 Action 获得 goal 接受/拒绝、feedback、result 与 cancel 语义，对应本案例的 accept/reject/result。
2. **指令时效**：用消息 `header.stamp` + 节点侧年龄/单调性检查实现过期与乱序拒绝（本案例 S4）；DDS 的 `lifespan` QoS 可丢弃超龄样本。
3. **看门狗**：用 DDS `deadline` QoS 或节点侧定时器检测反馈中断（本案例 S3/S6）；`liveliness` QoS 检测节点失联。
4. **安全停止**：独立安全节点 + `TransientLocal` 保证后启动节点也能收到停止锁存；执行器侧速度指令清零。
5. **恢复重同步**：重启后以执行器上报的真实状态重新规划，按 stamp 过滤迟到消息。
6. **确定性回放**：`rosbag2` 录制 + `--clock` 回放复现时序；本案例的确定性重跑对应「同输入同输出」验收。

> 以上 rclpy / DDS QoS 设计为迁移蓝图，本机无 ROS 2，未编译或运行。