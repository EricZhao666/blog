# IQL、CQL 与离线机器人强化学习

离线 RL 从固定数据集 D={(s,a,r,s′,terminal)} 学策略。示教、接管、失败和重置必须分开标注。只给成功轨迹且缺少可区分的奖励时，BC 是重要基线。将某个未访问动作赋较高 Q，再让 actor 偏向它，是典型的外推反馈回路。

## IQL：用已见动作塑造价值

在每个状态，用目标 Q 在数据动作上的值拟合 expectile。设 u=Q_target(s,a)−V(s)。τ 越高，对 u>0 的残差惩罚越重，V 倾向较高的已见 Q 值。expectile 是不对称平方损失的最优解，和分位数的分段线性损失不同。

```text
L_V = E_D[ |τ − 1(u<0)| · u² ]
y   = r + γ·(1−terminal)·V(s′)
L_Q = E_D[(Q(s,a)−stopgrad(y))²]
w   = min(w_max, exp(β·stopgrad(Q_target(s,a)−V(s))))
L_π = −E_D[w · log π(a|s)]
```

部分实现把 β 写成温度的倒数。检查代码中指数实际乘的是哪个量。critic bootstrap 无需查询当前 policy 提出的新动作，actor 仍可能通过函数逼近外推出数据支持。s′ 跨真实 terminal 时遮掉价值，time-limit 截断需有最后状态。价值、奖励、权重 [B,1]，连续动作 [B,D_a]。双 Q 的 min 和目标参数更新按实现设定。

## CQL：把高价值但少见的动作向下拉

离散动作可直接计算如下正则，配合标准 TD 目标。提高所有候选动作的 Q 会增加 logsumexp，数据动作的平均 Q 被减掉，因此梯度倾向压低相对高估的其他动作。所谓保守下界有论文明确的条件，独立验证不能省略。

```text
R_CQL = E_s[log Σ_a exp(Q(s,a)) − E_{a~D|s} Q(s,a)]
L_critic = L_TD + α_CQL · R_CQL
```

连续动作将求和换成相对于参考测度的积分，按适当提议分布采样做重要性近似。例如来自固定分布 q(a|s) 的 K 个候选，使用 logsumexp(Q_j−log q_j)−log K 近似对数积分。多提议分布应按各自估计式或混合密度处理，且分布需覆盖目标区域。候选张量 [B,K,D_a]，Q 候选 [B,K]，logsumexp 沿 K 且用稳定实现。部署时高维动作或狭窄接触窗口容易令采样估计欠稳，观察数据动作 Q 和候选动作 Q 的差值，而不要只看 TD loss。

## 数据审计与工程对照

```text
split by operator / scene / collection batch
fit normalizer on train, export its checksum
train BC, IQL, CQL on the same transitions and reward version
plot actor advantage weights or conservative gap by source
evaluate closed-loop on identical starts if the environment is available
```

- 当失败日志在人工按停后直接拼接到新回合时，先修正终止与来源标记，防止价值跨复位泄漏。
- IQL 的优势权重集中在极少样本时，记录有效样本量 (Σw)²/Σw² 与对应片段，查奖励标错或 β 过大。按示教、接管、普通执行分别统计。
- CQL 过强时，策略可能在任务关键动作上也保守。对照数据 Q、保留集模拟回报及覆盖，不以 Q 的绝对大小选模型。
- 如果用 OPE 评估，按回合切分并声明行为概率或动力学假设。低覆盖任务上的估计不确定性要随结果报告。

[AWAC](#/papers?kind=paper&target=pub-awac-2020)同样用优势加权更新 actor，目标包含由离线数据加速后续在线学习。将离线策略转入在线阶段时，先冻结离线对照，记录线上新增数据与混合比例，再与[[post:ppo-sac-robot-reinforcement-learning|在线 SAC]]比较。原始 [IQL](#/papers?kind=paper&target=pub-iql-2021)、[CQL](#/papers?kind=paper&target=pub-cql-2020)与 [IQL 作者代码](https://github.com/ikostrikov/implicit_q_learning)、[CQL 作者代码](https://github.com/aviralkumar2907/CQL)可复查损失。数据语义对照[[post:robot-teleoperation-demonstration-pipeline|示教采集]]，[概率论](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%A6%82%E7%8E%87%E8%AE%BA-%28EE304%29)提供期望和重要性抽样基础。

机器人控制奖励与任务终止建模可回看[[post:rl-robot-control|强化学习机器人控制]]。
