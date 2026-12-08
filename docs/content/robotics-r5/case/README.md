# R5 综合工程案例：模块化机器人软件系统教学仿真

本案例用一个**确定性、只依赖 Python 标准库**的教学仿真，把「感知输入 → 任务管理 → 规划 → 轨迹执行 → 反馈监控 → 日志回放 → 故障处理状态机」整条机器人软件链路跑通，覆盖六类验证场景与十一类可靠性反例（R5-R / R5-R2 整改）。它是[机器人软件综合工程案例](../../../data/posts/robot-software-engineering-case.md)正文的可运行配套。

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
# 隔离输出（不写仓库产物，供测试做字节级比较）：
python docs/content/robotics-r5/case/r5_robot_software_case.py --outdir <临时目录>
```

- 无需第三方依赖，固定随机种子 `20261207`，全部时间来自仿真时钟（与墙钟无关）。
- 脚本内置三项自检并在失败时以非零码退出：正逆运动学互验（< 1e-12 m）、确定性重跑（两次结果字节级一致）、日志回放（从 `/task/state` 消息重建的状态序列与状态机自身记录一致）。
- 输出：`r5_case_results.json`（完整场景、状态转换、拒绝原因、延迟统计、校验）与 `r5_case_results.csv`（逐次任务尝试）。

## 3. 模块与验证场景

模块：`PerceptionNode`（目标位姿输入）、`TaskManager`（状态机）、`PlannerNode`（解析 IK + quintic 轨迹）、`ExecutorNode`（离散 P+前馈跟踪、指令拒绝、扰动/崩溃注入）、`MonitorNode`（看门狗 + 误差监控）、`SafetyLayer`（安全停止）、`ReplayNode`（确定性网络复制/迟到投递）、`Bus`（确定性模拟总线 + 日志）。

| 场景 | 注入 | 期望行为 |
| --- | --- | --- |
| S1 正常任务 | 无 | DONE，末端误差 ~1e-6 m |
| S2 不可达目标 | 目标超出工作空间 | 规划拒绝 `unreachable-target`，随后正常目标 DONE |
| S3 通信超时 | 反馈延迟 +0.5 s | 看门狗 `FEEDBACK_TIMEOUT` → 安全停止 → 恢复重试 DONE |
| S4a 过期指令 | 指令延迟 0.6 s（> 0.25 s 年龄上限） | 拒绝 `expired-command`，新指令 DONE |
| S4b 乱序指令 | 旧指令延迟 0.12 s、新指令先到 | 拒绝 `stale-command`（stamp 单调性），新指令 DONE |
| S5 误差超限 | 关节 2 等效速度扰动 0.9 rad/s | `ERROR_LIMIT`（> 0.05 rad）→ 安全停止 → 恢复 DONE |
| S6 节点崩溃 | 执行节点中途失联 | 看门狗超时 → 停止确认超时 → 重启恢复 DONE |
| S7 重复指令 | 同 attempt 同 stamp 复制投递 | 幂等应答，轨迹启动次数=1，不重启，DONE |
| S8 已结束 attempt | 任务完成后迟到指令 | 拒绝 `attempt-closed`，不重执行，仅 1 条任务记录 |
| S9 accept 前崩溃 | 执行节点在接受前失联 | 接受超时重发耗尽 → `CMD_ACCEPT_TIMEOUT`（停止未确认）→ 受控恢复 DONE |
| S10 旧 attempt 迟到消息 | 旧故障/旧反馈延迟到当前 attempt | attempt 围栏忽略，当前 attempt 正常 DONE |
| S11 末端超容差 | 收敛期偏置扰动留下残差 | 轨迹结束但末端误差 > 容差 → `FAILED`（非 DONE） |
| S12 安全停止锁存 | 锁存期间投递新轨迹 | 拒绝 `safety-latched`，恢复不续跑旧轨迹 |
| S13 旧 stamp 反馈 | 反馈中断期投递旧 stamp 复制 | 不刷新看门狗，`FEEDBACK_TIMEOUT` 仍触发 |
| S14 连续正常目标 | 两个可达目标先后送达 | 两个目标均 DONE（attempt 1/2），自然回到 IDLE，不依赖 T_MAX |
| S15 失败后继续 | 目标 1 末端超容差失败 | `FAILED` 后仍启动目标 2 并 DONE（失败不吞掉排队任务） |
| S16 旧 monitor/event 重放 | 后续 attempt 执行期重投旧 attempt 事件 | 停止命令带 attempt 身份被围栏，当前 attempt 不被停止，两目标全 DONE |
| S17 输入目标未送达 | 第三个目标计划在 T_MAX 之后 | `all_targets_terminal=False`，未送达目标记 `NOT_STARTED/input-not-delivered` |

关键参数：仿真步长 5 ms、控制周期 10 ms、反馈周期 20 ms、看门狗阈值 0.15 s、误差上限 0.05 rad、指令年龄上限 0.25 s、P 增益 12 s⁻¹（dt·KP=0.12，稳定）、**末端到达容差 1e-4 m**、**指令接受超时 0.2 s（最大重发 2 次）**、**停止确认超时 0.25 s**。

恢复态重同步：重启时执行器上报当前位形，规划器按**单调时间戳**过滤迟到反馈，避免用过期状态重新规划（S3 重试因此不会误触发误差超限）。

### 3.1 R5-R 可靠性契约

- **安全停止锁存**：锁存期间执行器拒绝任何新轨迹（`safety-latched`）；`on_restart` 清空 active，恢复不得续跑停止前/停止期间收到的旧轨迹。
- **指令接受超时**：TaskManager 始终监控 accept；超时重发（新 stamp），重发耗尽判 `CMD_ACCEPT_TIMEOUT` 并走安全停止，不得无限停留 EXECUTING。
- **幂等与 attempt 围栏**：同 attempt 重复指令只幂等应答不重启轨迹；已结束 attempt 拒绝重执行（`attempt-closed`）；旧 attempt 的故障/反馈/结果/停止确认一律按 attempt 编号围栏忽略。
- **看门狗单调性**：仅当反馈 stamp 严格新于已记录 stamp 才刷新看门狗；旧/重复 stamp 不刷新。
- **停止确认 ≠ 超时**：收到 `stopped` 才置 `stop_confirmed=True`；停止确认超时仅触发受控重启恢复（仿真节点重新初始化），`stop_confirmed=False` 留痕，**不得据此推断真实硬件已制动**。
- **末端到达容差**：轨迹时间结束不等于成功；执行器按 `EE_TOL_M=1e-4 m` 判定最终末端误差，超容差返回失败结果，TaskManager 记 `FAILED/final-error-out-of-tolerance`，不得标 DONE。
- **T_MAX 终态化**：到达仿真上限时未完成任务记 `TIMEOUT`、未启动目标记 `NOT_STARTED`，每个场景必须具备明确终态与完整任务记录。

### 3.2 R5-R2 任务终态与故障围栏

- **终态离开执行态**：`DONE`、`FAILED`、`PLAN_FAILED` 都必须真正离开 `EXECUTING`，回到 `IDLE` 并处理排队目标；正常连续任务不得依赖 T_MAX 清理才结束。
- **目标身份贯穿**：`target_id` 随 `/perception/target` 进入任务记录；`all_targets_terminal` 按「输入目标全集 × 终态结果 × 状态机状态 × 待处理/未送达目标」真实核对，未送达输入也计入完整性。
- **attempt 贯穿停止链路**：`/safety/stop` 与 `/task/fault` 均携带 attempt；执行器只接受与当前 active attempt 匹配的停止，已结束 attempt 的迟到停止被忽略；任务侧故障/接受/反馈/停止确认继续按 attempt 围栏。
- **不削弱真实故障能力**：当前 attempt 的 `ERROR_LIMIT`/`FEEDBACK_TIMEOUT` 仍能立即停止并进入恢复；缺少 attempt 身份的停止按全局停止处理（保守失败安全）。
- **边界**：以上均为教学仿真的确定性消息语义，不是真实机器人功能安全（ISO 13849 / IEC 61508）实现。

### 3.3 产物验收（防过期）

浏览器专项不在仓库内直接重跑覆盖产物，而是 `--outdir` 隔离临时目录运行，再与已提交 `r5_case_results.json/csv` **字节级比较**；已提交产物过期必然导致测试失败。专项内置篡改反例（改一个字节必须被比较器拒绝），并断言运行后仓库产物零污染。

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