# 机器人策略学习技术全景与学习路线

一个抓取工位可以用几何规划完成大范围运动，用学习策略处理最后一段接触与恢复。决定要学哪一段，先看哪里缺少可靠的模型或手写规则，再看可获得的监督。从 R1 的[[post:robotics-embodied-ai-panorama|机器人与具身智能全景]]进入本系列后，建议始终用同一任务和动作接口比较训练方法。

## 先把任务写成接口

真实机器人的环境状态 s 通常不可全见。策略输入是观测历史 h_t，包含相机、关节、末端状态及任务文本。动作 a_t 可以是关节目标、基座系末端增量或速度。接口至少声明坐标系、单位、控制周期、有效期、夹爪语义和执行反馈。

```text
I         [B, T_obs, N_cam, C, H_img, W_img]  已对齐相机帧
q         [B, T_obs, D_q]                     观测时刻的本体状态
tokens    [B, L]                              可选任务指令
A         [B, H, D_a]                         从索引 t 开始的动作块
valid     [B, H]                              动作是否存在
elapsed   n × Δt                              从观测锚点到执行经过的控制周期
```

H 是预测长度，K 是重规划周期内实际执行的步数，通常 K ≤ H。若结果到达时已过去 n 步，要先判断剩余动作是否有效，才能选取对应索引。执行器用自己的频率跟踪命令，策略训练节拍和伺服周期分别记录。

## 用监督信号选择第一条路线

| 可获得的信号 | 起点与目标 | 主要诊断 |
| --- | --- | --- |
| 成功示教，动作分支少 | BC 最小化专家动作的负对数似然 | 回放误差低但闭环偏离时，检查状态覆盖 |
| 示教有多种解法或明显长时连续性 | ACT、扩散或 Flow Matching 训练条件动作块 | 块边界、多峰覆盖、生成耗时 |
| 策略运行时有专家接管 | DAgger 一类算法聚合访问状态及专家标签 | 区分建议动作与实际执行动作 |
| 固定转移数据含奖励及失败 | IQL 或 CQL 估计价值并约束外推 | 奖励质量、动作支持、数据切分 |
| 可在仿真反复交互 | PPO 用同策略 rollout，SAC 用回放 | 终止语义、奖励投机、Sim-to-Real |
| 新任务依赖语言与跨场景知识 | 以预训练 VLA 为起点，冻结基线再微调 | 语言扰动、动作反归一化和闭环开销 |

动作生成与学习信号是两条轴。扩散头可以通过模仿训练，也能用交互奖励微调，见 [DPPO](#/papers?kind=paper&target=pub-dppo-2024)。VLA 描述输入和模型的能力，训练仍要为每条样本规定监督项和有效掩码。

## 从单步损失到整回合证据

BC 的监督损失按专家状态分布求期望，部署成功率按策略自己访问的状态分布统计。即使假设每步在此前均正确时的错误概率至多 ε，长度 T 的轨迹中至少一次错误的概率仍可由 Tε 上界。这个粗界随时域增长，且一次偏离可能使后续条件分布变坏。用回合成功率、恢复率和超限次数观察闭环，用动作损失定位张量或标注问题。

```text
固定数据协议、切分和物理单位
→ 回放专家动作，验证控制接口
→ 训练单步 BC，过拟合单回合查实现
→ 固定评测初态与预算，加入一种动作块方法
→ 记录采样延迟、接管与失败类型
→ 只按验证集选择超参，冻结模型后评测保留集
```

调参顺序先查动作标签与对齐，再调整模型。若所有方法在相同位置终止，优先复查工作空间与接触状态。若只有更长的动作块在目标移动后出错，保持训练长度不变，单独缩短执行窗口。每轮实验保留数据版本、切分键、代码提交、随机种子、归一化文件和控制器版本。

## 阅读和实践顺序

1. 先读[[post:behavior-cloning-dagger-imitation|BC 与 DAgger]]，建立[[post:robot-teleoperation-demonstration-pipeline|采集与时间对齐]]基线。
2. 固定数据，比较[[post:act-cvae-action-chunking|ACT]]、[[post:diffusion-policy-training|扩散策略]]与[[post:flow-matching-robot-actions|Flow Matching]]。补上 [机器学习与神经网络](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%9C%BA%E5%99%A8%E5%AD%A6%E4%B9%A0%E4%B8%8E%E7%A5%9E%E7%BB%8F%E7%BD%91%E7%BB%9C) 的监督学习基础。
3. 再做[[post:ppo-sac-robot-reinforcement-learning|在线 RL]]、[[post:iql-cql-offline-robot-rl|离线 RL]]或[[post:vla-pretraining-posttraining-finetuning|VLA 后训练]]，每条路线保留同动作接口的 BC 对照。
4. 用[[post:sim-to-real-randomization-system-identification|系统辨识]]校准仿真，按[[post:robot-policy-inference-deployment|实时部署]]的时序协议验收，并跑通[[post:robot-learning-end-to-end-case|端到端案例]]。

[Robomimic 离线示教研究](#/papers?kind=paper&target=pub-robomimic-study-2021)提供可隔离数据来源与策略架构的实验起点，[LeRobot 论文](#/papers?kind=paper&target=pub-lerobot-2026)和[官方实现](https://github.com/huggingface/lerobot)覆盖采集到部署。要对照传统抓取链路，可先读[[post:robot-perception-manipulation-panorama|R2 感知与操作全景]]并在[二连杆运动学实验室](#/lab/robot-2r)复查工作空间。

学习策略最终要落到执行层：参考轨迹的生成见[[post:robot-trajectory-time-parameterization|机器人轨迹时间参数化、TOPP-RA、Ruckig 与速度、加速度、Jerk 约束]]，底层伺服见[[post:robot-joint-servo-disturbance-compensation|机器人关节伺服、PID、前馈、计算力矩控制与扰动补偿]]，经典链路的端到端对照见[[post:robot-motion-planning-control-case|从目标位姿到机器人执行的端到端规划控制案例]]。

## 部署与系统工程延伸

策略训练之后是实时推理与系统部署。[[post:robot-realtime-deployment|机器人实时软件部署]]量化通信时延、抖动与调度确定性，[[post:robot-software-engineering-case|综合工程案例]]给出感知-规划-执行-监控的可运行软件链路与故障恢复。

## 生产调度延伸
学习型策略进入车间后要与派工规则、整数规划等方法竞争，见[[post:production-scheduling-resource-allocation|生产调度、资源分配与组合优化]]。
