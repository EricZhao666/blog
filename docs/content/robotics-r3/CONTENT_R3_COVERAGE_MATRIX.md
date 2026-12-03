# Content-R3 覆盖矩阵

基线为 PR #50 合并后的 `3769c67`。矩阵依据 R1/R2 交付报告与现有正文建立。R3 的共同实验单位是带时间锚点、显式动作定义及回合边界的策略接口。

| R3 | 已有覆盖 | R3 补充的技术证据 | 相关站内实践 |
| --- | --- | --- | --- |
| 01 · [学习路线](../../../data/posts/robot-policy-learning-roadmap.md) | R1 具身智能六层全景；R2 感知到执行五层结构 | 观测和动作张量契约、按监督选型、固定闭环评估路线 | 机器学习课程、2R 运动学 |
| 02 · [BC / DAgger](../../../data/posts/behavior-cloning-dagger-imitation.md) | R1 动作生成综述介绍复合误差；R2 视觉抓取以感知和几何为主 | 高斯/Laplace 似然、访问分布和纠偏标签、匹配预算的对照实验 | IDAT 7215、采集与案例 |
| 03 · [ACT](../../../data/posts/act-cvae-action-chunking.md) | R1 CVAE 与动作分块概念及三法对比 | ELBO、有效长度、潜变量部署、绝对索引和新旧权重算例 | 运动轨迹实验室、BiKC |
| 04 · [扩散策略](../../../data/posts/diffusion-policy-training.md) | R1 条件动作去噪与概念流程 | 方差递推、反推均值、轴顺序、scheduler 对齐和 NFE/闭环消融 | 概率论课程、DPPO |
| 05 · [Flow Matching](../../../data/posts/flow-matching-robot-actions.md) | R1 直线插值、向量场与推理概览 | 条件回归到边缘场、连续性方程、统一时间约定、求解器与数值检查 | 微分方程课程、R3 部署 |
| 06 · [PPO / SAC](../../../data/posts/ppo-sac-robot-reinforcement-learning.md) | MDP/PPO 历史、机器人 RL 奖励及仿真 | GAE 终止/截断与批轴、SAC 温度和压缩概率、接管动作一致性 | PID 实验室、HIL-SERL |
| 07 · [IQL / CQL](../../../data/posts/iql-cql-offline-robot-rl.md) | 已有 RL 文章概述价值学习；R1 关注示教数据 | expectile、优势重加权、连续候选重要性、固定数据审计 | 概率论课程、AWAC |
| 08 · [VLA 训练](../../../data/posts/vla-pretraining-posttraining-finetuning.md) | R1 发展史、骨干和动作头、VLA 评测；R2 开放词汇操作 | 按来源路由监督和梯度、LoRA/全量、动作往返与后训练版本 | 工业 VLA 项目、FAST、SOP |
| 09 · [示教采集](../../../data/posts/robot-teleoperation-demonstration-pipeline.md) | R1 OXE/DROID/LeRobot 与清洗；R2 相机/手眼标定 | 设备时钟对齐、接受命令、SE(3) 增量、分组切分与脱钩数据流 | ROS 机械臂课程、手眼实验 |
| 10 · [Sim-to-Real](../../../data/posts/sim-to-real-randomization-system-identification.md) | 已有 Sim-to-Real 总览；R2 固定相机的几何误差 | 延迟搜索、可辨识性与残差、参数相关性和验证矩阵 | 产线数字孪生、卡尔曼实验 |
| 11 · [实时部署](../../../data/posts/robot-policy-inference-deployment.md) | R1 工业 VLA 时延讨论；R2 MoveIt 及视觉伺服 | 观测锚点、截止期、已承诺前缀、故障注入与回退 | 运动轨迹实验、视觉抓取项目 |
| 12 · [工程案例](../../../data/posts/robot-learning-end-to-end-case.md) | R1 通用真机评测协议；R2 UR5 几何与伺服案例 | 可执行一维示教/训练/闭环演示，桌面工位验收矩阵 | Robomimic、视觉抓取、柔顺装配 |

系列导航通过 R3-01 建立，细节文章按工程依赖交叉引用。R1、R2 的切入点及原有 RL/迁移文章增补对应阅读入口。实验室按现有 `#/lab/` 路由连接。当前知识图谱支持文章、论文、课程、项目等节点，实验室链接通过浏览器路由验证。
