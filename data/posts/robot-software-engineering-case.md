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

执行器用离散 P+速度前馈：q̇_cmd = q̇_ref + KP·(q_ref − q)，KP=12 s⁻¹，控制周期 10 ms（dt·KP=0.12，稳定）。规划用 quintic 多项式，闭式峰值 v_peak=1.875·dq/T、a_peak≈5.7735·dq/T² 反解时长。看门狗按反馈"到达时刻"计算（与消息 stamp 区分），阈值 150 ms；误差上限 0.05 rad；指令年龄上限 0.25 s。末端到达容差 1e-4 m；指令接受超时 0.2 s（最大重发 2 次）；停止确认超时 0.25 s。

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

## 可靠性契约与十一类反例（R5-R / R5-R2 整改）

独立审查发现初稿在状态机与通信边界上的真实缺陷，整改后以确定性反例固化：

- **安全停止锁存**：锁存期间拒绝新轨迹（safety-latched）；恢复清空 active，不得续跑停止前/停止期间的旧轨迹。
- **指令接受超时**：accept 前崩溃、指令未送达时按 0.2 s 超时重发，重发耗尽判 CMD_ACCEPT_TIMEOUT，不得无限停留 EXECUTING。
- **幂等与 attempt 围栏**：同 attempt 重复指令幂等应答不重启轨迹；已结束 attempt 拒绝重执行（attempt-closed）；旧 attempt 的故障/反馈/结果/停止确认按编号围栏忽略。
- **看门狗单调性**：旧/重复 stamp 反馈不刷新看门狗。
- **停止确认 ≠ 超时**：收到 stopped 才确认；超时仅触发受控重启（仿真节点重新初始化），stop_confirmed=False 留痕，不推断真实硬件已制动。
- **末端容差成功判定**：轨迹时间结束不等于成功；最终末端误差超 1e-4 m 记 FAILED，不得标 DONE；T_MAX 未完成任务记 TIMEOUT/NOT_STARTED，保证明确终态。
- **停止链路携带 attempt**：`/safety/stop` 不是无身份的全局命令；执行器只接受与当前 active attempt 匹配的停止，旧 attempt 的迟到停止既不锁存也不停当前轨迹。
- **终态必须离开执行态**：DONE、FAILED、PLAN_FAILED 都回到 IDLE 并继续处理排队目标；两个连续正常目标必须自然跑完，不能靠 T_MAX 清理。
- **目标完整性真实核对**：target_id 随输入贯穿任务记录；all_targets_terminal 按输入目标全集、终态结果、状态机与待处理任务核对，未送达的输入目标也计入并显式记 NOT_STARTED。

| 反例 | 注入 | 实测结果 |
| --- | --- | --- |
| S7 重复指令 | 同 attempt 同 stamp 复制 | 轨迹启动次数=1、幂等应答，DONE |
| S8 已结束 attempt | 完成后迟到指令 | 拒绝 attempt-closed，仅 1 条记录 |
| S9 accept 前崩溃 | 接受前失联 | CMD_ACCEPT_TIMEOUT（停止未确认）→ 恢复 DONE |
| S10 旧 attempt 迟到 | 旧故障/反馈延迟到当前 | 围栏忽略，当前 attempt DONE |
| S11 末端超容差 | 收敛期偏置残差 | FAILED（末端误差 1.373e-3 m > 1e-4 m），非 DONE |
| S12 锁存期新轨迹 | 锁存期间投递 | 拒绝 safety-latched，恢复不续跑 |
| S13 旧 stamp 反馈 | 中断期旧 stamp 复制 | 看门狗仍触发 FEEDBACK_TIMEOUT |
| S14 连续正常目标 | 两个可达目标先后送达 | attempt 1/2 均 DONE，3.0 s 自然结束于 IDLE |
| S15 失败后继续 | 目标 1 末端超容差 | FAILED 后目标 2 仍启动并 DONE |
| S16 旧事件重放 | 后续 attempt 执行期重投旧 monitor/event | 停止命令带 attempt 被围栏，当前 attempt 未被打断 |
| S17 输入未送达 | 第三目标排在 T_MAX 之后 | all_targets_terminal=False，未送达记 NOT_STARTED |

R5-R2 补修的核心是「身份与终态」：消息必须带 attempt，目标必须带 target_id，状态机必须真正走到终态。停止命令缺身份时按全局停止处理（保守失败安全），但不再允许旧 attempt 的事件借道停止新 attempt。

产物验收防过期：浏览器专项以 `--outdir` 隔离临时目录重跑，再与已提交 JSON/CSV 字节级比较，已提交产物过期必然失败；内置篡改反例与仓库零污染断言。

## 一个真实返工：恢复态重同步

S3 初稿重试时误触发 ERROR_LIMIT（误差 0.16 rad）。根因：延迟反馈使规划器持有过期位形，而执行器已冻结在另一位置，重试轨迹起点与真实状态不符。修正：重启时执行器上报当前位形，规划器按单调时间戳过滤迟到反馈。这正是[[post:robot-testing-rosbag2-diagnostics|测试诊断]]强调的"恢复后必须用真实状态重新规划"，也是过期消息处理的实例。

## 复现

```bash
python docs/content/robotics-r5/case/r5_robot_software_case.py
```

只依赖标准库，固定种子 20261207，输出 r5_case_results.json/csv；支持 `--outdir <目录>` 隔离输出供测试做字节级比较。脚本内置 IK 互验、确定性重跑、日志回放三项自检与六类场景+十一类反例断言，失败即非零退出。

## 局限

- 教学仿真：2R 平面臂、理想通信注入，不涉及真实接触、三维臂、传感器噪声、真实 DDS。
- 结论只在仿真模型与参数下成立；真机实时性需按[[post:robot-realtime-deployment|实时部署]]另行验证。
- ROS 2 迁移设计未在本机编译运行。

## 来源与延伸

- 案例源码：`docs/content/robotics-r5/case/r5_robot_software_case.py` 与 README。
- 链路各层：[[post:ros2-dds-qos-communication|通信]]、[[post:ros2-executor-lifecycle-concurrency|执行]]、[[post:moveit2-planning-scene-execution|规划]]、[[post:ros2-control-hardware-interface|控制]]、[[post:robot-testing-rosbag2-diagnostics|测试]]。
- 算法对照见 R4 [[post:robot-motion-planning-control-case|规划控制案例]]；学习链路见 R3 [[post:robot-learning-end-to-end-case|学习端到端案例]]；感知输入见 R2 [[post:robot-visual-grasping-ur5-system-design|UR5 视觉抓取]]。

## 制造联合仿真延伸
软件工程案例之后的下一步是把生产、物流、质量与调度放进同一个仿真，见[[post:smart-manufacturing-joint-simulation-case|智能制造综合工程实践：生产、物流、质量与调度联合仿真]]。
