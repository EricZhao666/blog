前面十一篇分别讲通信、执行、模型、规划、控制、仿真、导航、实时与测试。本篇用一个可运行的综合案例把它们串起来：感知输入 → 任务管理 → 规划 → 轨迹执行 → 反馈监控 → 日志回放 → 故障处理状态机。案例源码与复现说明在 `docs/content/robotics-r5/case/`，是[[post:robot-software-engineering-panorama|软件工程全景]]的落地，与 R4 的[[post:robot-motion-planning-control-case|规划控制案例]]互补——R4 聚焦算法对照，本篇聚焦软件链路与故障处理。

## 真实性边界（务必区分）

| 类别 | 内容 |
| --- | --- |
| 已实际执行 | 案例脚本全部逻辑：确定性总线、任务状态机、2R 解析 IK、quintic 轨迹、P+前馈执行、看门狗/误差监控、安全停止与恢复、日志回放、确定性重跑自检，均在本机真实运行。 |
| 模拟行为 | 通信延迟、反馈超时、节点崩溃、扰动、指令乱序/超龄，都是确定性注入的模拟事件，非真实 DDS 网络或硬件。 |
| 尚未运行 | 任何真实 ROS 2 / Gazebo / Isaac Sim / 硬件。本机 Windows 无 WSL2/ROS 2；迁移设计见案例 README，相关 rclpy 代码未执行。 |

不得把本仿真结果当作真实 ROS 2 或硬件验证结果。

## 系统结构

```text
PerceptionNode ─/perception/target─▶ TaskManager ─/planner/request─▶ PlannerNode
                                          │◀────/planner/result──────┘
                                          └─/executor/goal─▶ ExecutorNode
MonitorNode ◀─/executor/feedback─ ExecutorNode      │
     └─/monitor/event─▶ SafetyLayer ─/safety/stop─▶ ExecutorNode
TaskManager：IDLE→PLANNING→EXECUTING→IDLE；故障 SAFE_STOP→RECOVERING→IDLE
Bus：确定性模拟总线 + 全量日志（rosbag2 思想）
```

模块到 ROS 2 节点/Topic/Action 的迁移映射见案例 README：规划/执行用 Action 获得接受/拒绝/反馈/取消语义，指令时效用 stamp + 年龄/单调性检查，看门狗用 deadline QoS，安全停止用 TransientLocal。

## 关键机制与数值

执行器用离散 P+速度前馈：q̇_cmd = q̇_ref + KP·(q_ref − q)，KP=12 s⁻¹，控制周期 10 ms（dt·KP=0.12，稳定）。规划用 quintic 多项式，闭式峰值 v_peak=1.875·dq/T、a_peak≈5.7735·dq/T² 反解时长。看门狗按反馈"到达时刻"计算（与消息 stamp 区分），阈值 150 ms；误差上限 0.05 rad；指令年龄上限 0.25 s。

正逆运动学互验（200 个固定种子随机目标）：最大位置误差 2.133e-16 m。确定性重跑两次结果字节级一致；日志回放重建的状态序列与状态机记录一致。

## 六类验证场景（实测）

| 场景 | 注入 | 实测结果 |
| --- | --- | --- |
| S1 正常 | 无 | DONE，末端误差 2.792e-6 m，最大跟踪误差 0.0147 rad |
| S2 不可达 | 目标超工作空间 | PLAN_FAILED（unreachable-target），随后正常目标 DONE |
| S3 通信超时 | 反馈延迟 +0.5 s | FEEDBACK_TIMEOUT（检测间隔 0.155 s）→ 安全停止 → 恢复 DONE |
| S4a 过期指令 | 指令延迟 0.6 s | 拒绝 expired-command（年龄 0.603 s > 0.25 s），新指令 DONE |
| S4b 乱序指令 | 旧指令延迟 0.12 s | 拒绝 stale-command（stamp 单调性），新指令 DONE |
| S5 误差超限 | 关节 2 扰动 0.9 rad/s | ERROR_LIMIT（误差 0.0548 rad > 0.05）→ 安全停止 → 恢复 DONE |
| S6 节点崩溃 | 执行节点中途失联 | 看门狗超时 → 停止确认超时 → 重启恢复 DONE |

S3/S5/S6 恢复后任务完成率回到 100%。延迟统计：正常场景 mean≈2 ms、p95≈3 ms；S3 注入后 p95≈502 ms，如实反映通信劣化。

## 一个真实返工：恢复态重同步

S3 初稿重试时误触发 ERROR_LIMIT（误差 0.16 rad）。根因：延迟反馈使规划器持有过期位形，而执行器已冻结在另一位置，重试轨迹起点与真实状态不符。修正：重启时执行器上报当前位形，规划器按单调时间戳过滤迟到反馈。这正是[[post:robot-testing-rosbag2-diagnostics|测试诊断]]强调的"恢复后必须用真实状态重新规划"，也是过期消息处理的实例。

## 复现

```bash
python docs/content/robotics-r5/case/r5_robot_software_case.py
```

只依赖标准库，固定种子 20261207，输出 r5_case_results.json/csv。脚本内置 IK 互验、确定性重跑、日志回放三项自检，失败即非零退出。

## 局限

- 教学仿真：2R 平面臂、理想通信注入，不涉及真实接触、三维臂、传感器噪声、真实 DDS。
- 结论只在仿真模型与参数下成立；真机实时性需按[[post:robot-realtime-deployment|实时部署]]另行验证。
- ROS 2 迁移设计未在本机编译运行。

## 来源与延伸

- 案例源码：`docs/content/robotics-r5/case/r5_robot_software_case.py` 与 README。
- 链路各层：[[post:ros2-dds-qos-communication|通信]]、[[post:ros2-executor-lifecycle-concurrency|执行]]、[[post:moveit2-planning-scene-execution|规划]]、[[post:ros2-control-hardware-interface|控制]]、[[post:robot-testing-rosbag2-diagnostics|测试]]。
- 算法对照见 R4 [[post:robot-motion-planning-control-case|规划控制案例]]；学习链路见 R3 [[post:robot-learning-end-to-end-case|学习端到端案例]]；感知输入见 R2 [[post:robot-visual-grasping-ur5-system-design|UR5 视觉抓取]]。
