# PPO、SAC 与机器人强化学习

[[post:rl-from-mdp-to-ppo|从 MDP 到 PPO]]梳理了算法历史。把 PPO 与 SAC 跑在机器人任务上时，首先要定义采样、复位、时间截断和实际执行动作，这些细节和优化目标一起决定是否学得出策略。

## 从轨迹算出 PPO 的优势

有 N_env 个并行环境，每次采 T 步。观测形状 [T,N_env,D_s]，动作 [T,N_env,D_a]，奖励、价值、旧对数概率形状 [T,N_env]。将真正的 terminal 与 time-limit 截断分开。前者不给后继价值，后者可用截断前的最终观测 bootstrap。GAE 的递推在两种回合边界都停止，下一帧可能已属于复位后的新回合。

```text
δ_t = r_t + γ·(1−terminated_t)·V(s_next_final) − V(s_t)
A_t = δ_t + γλ·(1−episode_boundary_t)·A_(t+1)
ρ_t = exp(log π_θ(a_t|s_t) − log π_old(a_t|s_t))
J_clip = E[min(ρ_t A_t, clip(ρ_t,1−ε,1+ε) A_t)]
target_V = A_t + V_old(s_t)
```

概率比是对同一个动作和观测计算的，连续多维动作的 log-prob 沿动作维求和。裁剪后的最小值保守地限制改善过大的样本贡献，仍要监控近似 KL 和 clip fraction。收集后的同一批次可以多 epoch 小批优化，下一轮用更新后的策略重新采集。回放过旧经验会破坏此配对。

## SAC 的最大熵价值与策略

SAC 用 replay 中的 (s,a,r,s′,terminal)，动作 [B,D_a]，双 Q、奖励和 log-prob 建议都对齐为 [B,1]，防止 [B] 与 [B,1] 广播成 [B,B]。下式使用当前常见的双目标 Q 版本，早期 SAC 论文还包含单独的 value 网络。

```text
a′ ~ π_θ(·|s′)
y = r + γ·(1−terminal)·[min_i Q_target,i(s′,a′) − α log π(a′|s′)]
L_Q = Σ_i E[(Q_i(s,a)−stopgrad(y))²]
L_π = E[α log π(a_θ|s) − min_i Q_i(s,a_θ)]
```

对 tanh 压缩的高斯动作，a=tanh(u)，有 log π(a|s)=log N(u;μ,σ)−Σ log(1−tanh²(u))。应使用数值稳定的 Jacobian 校正，显式仿射缩放到物理区间时另有常数项，熵度量要与动作空间一致。actor 更新需要 Q 对动作的梯度，可冻结 Q 参数而保留动作计算图。目标 Q 用 Polyak 平滑，温度可学习并监控其与奖励尺度的关系。

```text
PPO: rollout(policy_old) → GAE → shuffle batch → clipped update → reset buffer
SAC: collect executed transitions → replay sample → target Q → critic
     → reparameterized actor → entropy temperature → Polyak update
```

## 训练选择与故障信号

并行仿真足够多、复位便宜时，PPO 的同策略采样便于管理。可复用交互样本时，SAC 往往更贴合受限预算，但依赖 critic 和 replay 的覆盖。对真实机器人可参考 [HIL-SERL](#/papers?kind=paper&target=pub-hil-serl-2024)中示教、人工干预与稀疏奖励机制，干预后需使用实际动作和真实的后继状态。动作由安全层改写时，要定义策略接口和 MDP 转移。PPO 不能把被替换的动作当成由原策略按已记录概率采样。

奖励漂移时同时画任务成功、每类奖励和接触超限。若仿真中原地反复完成子目标，检查事件奖励是否只在首次触发。PPO 的 critic 在回合尾部跳变，优先复查终止/截断。SAC 的 Q 迅速发散时，先核对动作缩放、回放覆盖与温度。比较同一几何场景、实际执行步数和训练评测随机种子，避免将高并行度当成样本效率。

原始 [PPO](#/papers?kind=paper&target=pub-ppo-2017)、[GAE](#/papers?kind=paper&target=pub-gae-2015)、[SAC](#/papers?kind=paper&target=pub-sac-2018)，以及 [OpenAI Baselines](https://github.com/openai/baselines)、[SAC 作者实现](https://github.com/haarnoja/sac)可用于核对计算。动作为位置目标时可在 [PID 控制实验室](#/lab/pid-control)查看伺服饱和；[[post:iql-cql-offline-robot-rl|离线 RL]]和[[post:sim-to-real-randomization-system-identification|仿真迁移]]讨论固定回放与域差异。
