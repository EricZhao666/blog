# 机器人策略实时推理、部署与失效检测

动作块在离线回放里很顺滑，到了真实工位可能因相机积压、推理重尾或任务切换而过期。部署应先定义每条命令的有效执行时刻和策略状态，再考虑压缩模型或增加预测跨度。

## 区分三条时钟

感测、策略和底层执行使用对齐过的时钟纪元。一个推理请求绑定观测锚点 t_obs 和任务 epoch，响应携带预测块 [H,D_a]、周期 Δ、首个目标绝对执行步 start 与有效范围。队列在控制循环逐步消费，过期动作不再补发。有 k 个承诺动作时，更新队列保留已承诺前缀，替换其后尚未承诺的有效部分。

```text
L_e2e = L_capture + L_preprocess + L_wait + L_model + L_transport + L_dispatch
age   = t_execute − t_obs
D     = ceil(L_e2e / Δ) + scheduling_margin_steps
H     > D                       # 延迟后还需要剩余预测
queue_remaining ≥ D             # 触发时仍有足够步数等待新块
```

例如 20 Hz 时 Δ=50 ms，总延迟预算 130 ms，另留一控制周期，D=4。若 H=12，锚点在第 100 步且结果已错过第 100–103 步，新块从第 104 步才可能消费。应在实际剩余步数降到覆盖这段延迟前触发推理，并检查传输乱序、推理时任务 epoch 改变及队列的最大观测时龄。端到端 P95/P99 直接从完整轨迹统计，不将各阶段分位数简单相加当成总分位数。

## 降低块边界跳变

同步采样在换块时可能等待。ACT 时序集成按绝对步融合候选，适合动作表示允许插值、延迟可控的情况。直接异步替换可减少等待，也可能跳到观测等价但轨迹分支不同的模式。[RTC](#/papers?kind=paper&target=pub-rtc-2025)在采样时约束先前承诺的动作前缀并生成其余动作；[训练期 RTC](#/papers?kind=paper&target=pub-training-time-rtc-2025)在训练模拟推理时延，通过前缀条件减少额外推理开销。[Legato](#/papers?kind=paper&target=pub-legato-2026)研究把可用旧动作和噪声混合成训练与推理的续接条件。较长重叠会降低对新障碍与接触变化的反应速度，需要按等待时间、动作跳变和任务反应三项验收。

```text
# 队列状态机伪代码，底层受独立工作空间及控制约束
on_response(epoch, observation_tick, chunk):
    if epoch != current_epoch or observation_tick <= accepted_obs: discard
    if out_of_deadline(chunk) or any_nonfinite(chunk): discard
    merge_at_absolute_steps_preserving_committed_prefix(chunk)
on_tick(now):
    if sensor_stale or queue_underrun or controller_fault: transition_to_fallback
    else: dispatch_guarded(queue.at(now))
```

## 失效信号与准入测试

| 故障 | 可观测量 | 测试注入 |
| --- | --- | --- |
| 输入陈旧或不同步 | 相机时龄、时间戳差、序号间隙 | 延迟、乱序、遮挡、断流 |
| 模型异常及动作不可达 | 非有限值、归一化后越界、速度/加速度跳变 | 坏帧、错误动作尺度、长时 GPU 抖动 |
| 接触或设备异常 | 力阈值、跟踪误差、驱动保护位 | 仿真阻挡与设备接口回放 |
| 混淆任务或失去进展 | 独立的工位状态机、阶段超时、连续回撤次数 | 指令切换、错误物体、初始位姿漂移 |

记录 fault code、触发率、误报率、诊断延迟与停止距离。安全控制由独立限制、控制器和经验证的停止机制处理。fallback 要根据负载、重力和接触状态选择受控停止或安全工序，不能把“重发最后一次命令”视为默认保持。恢复后换 epoch、清队列，并重新验证观测与任务状态。连续动作的非有限值和越界应在反归一化后再次检查。

[RTC 作者项目](https://pi.website/research/real_time_chunking)和[仿真代码](https://github.com/Physical-Intelligence/real-time-chunking-kinetix)提供复现实验入口，[LeRobot 论文](#/papers?kind=paper&target=pub-lerobot-2026)及[异步推理文档](https://huggingface.co/docs/lerobot/async)提供工程接口。[较新的异步分布对齐研究](https://arxiv.org/abs/2609.36540)讨论非马尔可夫示教与异步动作分布差异。对照[本地视觉抓取项目](#/project/arm-visual-grasping)、[运动轨迹实验室](#/lab/motion-profile)和[[post:robot-visual-grasping-ur5-system-design|R2 固定相机抓取工程]]，在共同物理边界下评估[[post:robot-learning-end-to-end-case|从数据到验收流程]]。

工业应用的精度、产线节拍与任务边界见[[post:vla-industrial-challenges|工业 VLA 工程挑战]]。


## 实时性延伸

推理时延只是部署实时性的一环。[[post:robot-realtime-deployment|机器人实时软件部署]]从操作系统调度、DDS 配置到控制循环确定性，给出端到端时延与抖动的量化与保证手段。
