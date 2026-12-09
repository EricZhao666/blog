# Content-R6 覆盖矩阵

基线为 PR #57 合并后的 `225611b`。矩阵依据 R1–R5 交付报告与现有正文建立。R6 的共同工程单位是「可定义、可测量、可优化的智能制造系统」，把 R2 感知、R3 学习、R4 规划控制、R5 软件工程的算法放进设备层、控制层、执行层与信息系统的闭环，并用一个可复现的联合仿真案例收尾。

| R6 | 已有覆盖 | R6 补充的技术证据 | 相关站内实践 |
| --- | --- | --- | --- |
| 01 · [工业机器人与智能制造技术全景](../../../data/posts/industrial-robot-smart-manufacturing-panorama.md) | R1 具身智能六层全景；已有智能产线与工业协议笔记 | ISA-95 分层、OEE 与 Little 定律、工作站节拍预算、装备选型顺序 | OEE 分析实验室 |
| 02 · [工业机器人工作站、末端执行器与产线集成](../../../data/posts/robot-workstation-end-effector-line-integration.md) | R4 逆运动学与雅可比、MoveIt 2、ros2_control；R2 相机标定与手眼 | 负载/惯量校核、抓取力预算、TCP 坐标链、梯形速度节拍估算、末端执行器对比 | 手眼标定实验室 |
| 03 · [PLC、状态机与工业控制系统](../../../data/posts/plc-state-machine-industrial-control.md) | R5 ROS 2 执行器与生命周期节点；已有 PID 笔记 | 扫描周期与响应时间上界、IEC 61131-3 五种语言、ST 状态机与命令序号、故障模式 | PID 控制实验室 |
| 04 · [工业通信协议与 IT/OT 融合](../../../data/posts/industrial-protocols-it-ot-convergence.md) | R5 ROS 2 DDS 与 QoS；已有工业协议笔记 | 周期与排队时延预算、EtherCAT/PROFINET/OPC UA/TSN/MQTT 分工、IT/OT 分层缓冲 | 工业协议笔记 |
| 05 · [工业机器视觉、标定与精密检测](../../../data/posts/industrial-machine-vision-calibration-inspection.md) | R2 相机模型与标定、视觉抓取与手眼标定 | 针孔与畸变模型、重投影误差、检测不确定度合成、方案对比 | 手眼标定实验室 |
| 06 · [工业 AI 缺陷检测、异常检测与质量预测](../../../data/posts/industrial-ai-defect-detection-quality-prediction.md) | R2 目标检测与 SAM；R1 感知与操作全景 | 监督分割与无监督异常检测、记忆库打分、多变量 SPC（T²、SPE）、方法对比 | SPC 分析实验室 |
| 07 · [AGV、AMR 与工厂智能物流](../../../data/posts/agv-amr-factory-logistics.md) | R5 Nav2 行为树导航；R4 碰撞检测与实时规划 | 车队规模估算、派车规则、死锁规避、AGV/AMR 对比 | AGV 调度实验室 |
| 08 · [生产调度、资源分配与组合优化](../../../data/posts/production-scheduling-resource-allocation.md) | R3 策略学习路线图中的强化学习 | α|β|γ 记号、约翰逊法则、整数规划、派工规则与方法对比 | AGV 调度实验室 |
| 09 · [工业数字孪生与离散事件仿真](../../../data/posts/industrial-digital-twin-discrete-event-simulation.md) | R5 仿真物理引擎；已有数字孪生制造笔记 | 数字孪生三层次、事件日历仿真循环、仿真时钟与可复现性 | 数字孪生制造 |
| 10 · [设备健康管理、故障诊断与预测性维护](../../../data/posts/equipment-health-fault-diagnosis-predictive-maintenance.md) | R5 机器人测试与诊断 | 轴承特征频率、健康指标、退化模型与 RUL、方法对比 | 卡尔曼滤波实验室 |
| 11 · [工业 AI 生产闭环控制与优化](../../../data/posts/industrial-ai-closed-loop-process-optimization.md) | R3 强化学习从 MDP 到 PPO；R4 LQR/iLQR/DDP/MPC 与关节伺服 | SIMC 整定、贝叶斯优化与期望改进量、强化学习控制、安全包络 | PID 控制实验室 |
| 12 · [智能制造综合工程实践：生产、物流、质量与调度联合仿真](../../../data/posts/smart-manufacturing-joint-simulation-case.md) | R5 综合工程案例 | 四工位联合离散事件仿真、FIFO 与动态调度对照、六工况 × 10 种子、可靠性断言与反例 | AGV 调度实验室 |

## 系列间双向引用

R6 各篇均通过 WikiLink 引用 R1–R5 的既有文章；以下 R1–R5 文章在文末追加了指向 R6 的延伸小节，形成双向引用：

- `post:robotics-embodied-ai-panorama` → `post:industrial-robot-smart-manufacturing-panorama`
- `post:robot-motion-planning-control-panorama` → `post:robot-workstation-end-effector-line-integration`
- `post:robot-perception-manipulation-panorama` → `post:industrial-machine-vision-calibration-inspection`、`post:industrial-ai-defect-detection-quality-prediction`
- `post:robot-policy-learning-roadmap` → `post:production-scheduling-resource-allocation`
- `post:robot-software-engineering-panorama` → `post:plc-state-machine-industrial-control`、`post:industrial-protocols-it-ot-convergence`
- `post:robot-software-engineering-case` → `post:smart-manufacturing-joint-simulation-case`
- `post:ros2-executor-lifecycle-concurrency` → `post:plc-state-machine-industrial-control`
- `post:ros2-dds-qos-communication` → `post:industrial-protocols-it-ot-convergence`
- `post:camera-model-calibration-geometry` → `post:industrial-machine-vision-calibration-inspection`
- `post:robot-simulation-physics-engine` → `post:industrial-digital-twin-discrete-event-simulation`
- `post:robot-testing-rosbag2-diagnostics` → `post:equipment-health-fault-diagnosis-predictive-maintenance`
- `post:nav2-behavior-tree-navigation` → `post:agv-amr-factory-logistics`
- `post:rl-robot-control` → `post:industrial-ai-closed-loop-process-optimization`
- `post:digital-twin-manufacturing` → `post:industrial-digital-twin-discrete-event-simulation`
- `post:smart-production-line` → `post:industrial-robot-smart-manufacturing-panorama`
- `post:industrial-protocols-notes` → `post:industrial-protocols-it-ot-convergence`

## 新增论文（30 篇，六个方向各 5 篇）

| 方向 | 论文稳定 ID | 引用文章 |
| --- | --- | --- |
| 工业机器人与协作机器人 | `pub-brogardh-robot-control-2007` | `industrial-robot-smart-manufacturing-panorama` |
| 工业机器人与协作机器人 | `pub-monostori-ai-manufacturing-2003` | `industrial-robot-smart-manufacturing-panorama` |
| 工业机器人与协作机器人 | `pub-haddadin-safe-robots-2009` | `robot-workstation-end-effector-line-integration` |
| 工业机器人与协作机器人 | `pub-villani-hrc-survey-2018` | `robot-workstation-end-effector-line-integration` |
| 工业机器人与协作机器人 | `pub-elzaatari-cobot-programming-2019` | `robot-workstation-end-effector-line-integration` |
| 工业控制与网络物理系统 | `pub-kopetz-tta-2003` | `plc-state-machine-industrial-control` |
| 工业控制与网络物理系统 | `pub-decotignie-ethernet-2005` | `industrial-protocols-it-ot-convergence` |
| 工业控制与网络物理系统 | `pub-willig-wireless-industrial-2008` | `industrial-protocols-it-ot-convergence` |
| 工业控制与网络物理系统 | `pub-lee-cps-design-2008` | `industrial-protocols-it-ot-convergence` |
| 工业控制与网络物理系统 | `pub-rajkumar-cps-2010` | `industrial-protocols-it-ot-convergence` |
| 工业视觉与质量预测 | `pub-scholkopf-ocsvm-2001` | `industrial-ai-defect-detection-quality-prediction` |
| 工业视觉与质量预测 | `pub-macgregor-spc-multivariate-1995` | `industrial-ai-defect-detection-quality-prediction` |
| 工业视觉与质量预测 | `pub-mvtec-ad-2021` | `industrial-machine-vision-calibration-inspection` |
| 工业视觉与质量预测 | `pub-tabernik-segmentation-defect-2020` | `industrial-ai-defect-detection-quality-prediction` |
| 工业视觉与质量预测 | `pub-roth-patchcore-2022` | `industrial-ai-defect-detection-quality-prediction` |
| 智能物流与生产调度 | `pub-johnson-flowshop-1954` | `production-scheduling-resource-allocation` |
| 智能物流与生产调度 | `pub-panwalkar-scheduling-rules-1977` | `production-scheduling-resource-allocation`、`smart-manufacturing-joint-simulation-case` |
| 智能物流与生产调度 | `pub-graham-scheduling-survey-1979` | `production-scheduling-resource-allocation` |
| 智能物流与生产调度 | `pub-vis-agv-survey-2006` | `agv-amr-factory-logistics` |
| 智能物流与生产调度 | `pub-li-drl-agv-jsp-2025` | `agv-amr-factory-logistics` |
| 数字孪生与预测性维护 | `pub-saxena-cmapss-2008` | `equipment-health-fault-diagnosis-predictive-maintenance` |
| 数字孪生与预测性维护 | `pub-lee-phm-rotary-2014` | `equipment-health-fault-diagnosis-predictive-maintenance` |
| 数字孪生与预测性维护 | `pub-lei-rul-review-2018` | `equipment-health-fault-diagnosis-predictive-maintenance` |
| 数字孪生与预测性维护 | `pub-grieves-digital-twin-2017` | `industrial-digital-twin-discrete-event-simulation`、`smart-manufacturing-joint-simulation-case` |
| 数字孪生与预测性维护 | `pub-tao-digital-twin-industry-2019` | `industrial-digital-twin-discrete-event-simulation` |
| 工业AI与过程优化 | `pub-astrom-pid-autotuning-1984` | `industrial-ai-closed-loop-process-optimization`、`plc-state-machine-industrial-control` |
| 工业AI与过程优化 | `pub-skogestad-simc-2003` | `industrial-ai-closed-loop-process-optimization`、`plc-state-machine-industrial-control` |
| 工业AI与过程优化 | `pub-shahriari-bayesopt-2016` | `industrial-ai-closed-loop-process-optimization` |
| 工业AI与过程优化 | `pub-spielberg-selfdriving-drl-2019` | `industrial-ai-closed-loop-process-optimization` |
| 工业AI与过程优化 | `pub-nian-rl-process-control-review-2020` | `industrial-ai-closed-loop-process-optimization` |
