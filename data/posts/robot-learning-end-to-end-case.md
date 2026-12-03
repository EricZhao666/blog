# 从数据采集到部署验证的机器人学习工程案例

本案例先用可运行的一维仿真复现“示教到闭环”的证据链，再给出将其扩展为带相机桌面到位任务的验收协议。模拟量和验收示例用于教学，涉及碰撞、相机、真实机器人和模型泛化的指标需在对应实验里另测。

## 工位目标与记录接口

工位接收“将工具移动到指定标记”的目标。目标在机器人基座坐标系内，真实场景可以由固定相机产生，距离由手眼外参和标定决定。该例把主任务限制在一轴，让观测先于控制命令记录，示教策略给出速度，控制器报告实际接受命令。后续扩展到多自由度时，保留同一时间索引及动作接口。

```text
每条样本   episode, tick, capture_time, goal, measured_x, accepted_velocity
监督输入   error [B,1] = goal − measured_x
监督输出   velocity [B,1]，物理速度上限 0.8 m/s
动态模型   x_(t+1) = x_t + Δ · gain · u_t，Δ = 0.05 s
闭环验收   |goal − x| ≤ 0.01 m，100 步内到达
```

普通 BC 用平方损失学习 u=w·e。最小化 Σ(w e−u)² 对 w 求导给出 w=Σ(eu)/Σ(e²)。训练与验证均从 x=0.0 m 开始。训练示教的目标为 −0.30 m 和 +0.30 m，驱动增益为 1.0。闭环验证使用两组训练中未出现的目标与增益，分别是 (−0.50 m, 0.65) 和 (+0.55 m, 1.15)。示教的 |e|≤0.30 m，用于学习未饱和区间的斜率。验证选用更远的目标以触发速度限幅。实际应用应按完整回合和工位划分，并记录动作归一化、时间间隔和物体状态。

## 标准库可运行的闭环示例

```python
from math import isclose, isfinite

DT = 0.05
LIMIT = 0.8
MAX_AGE = 2

def clip(u):
    return max(-LIMIT, min(LIMIT, u))

def demo(goal, gain):
    x = 0.0
    rows = []
    for tick in range(45):
        error = goal - x
        action = clip(2.0 * error)
        rows.append((tick, error, action))
        x += DT * gain * action
    return rows

def guard(action, now, observed_at):
    # 教学仿真里的停机动作为零速度。
    if not isfinite(action) or not 0 <= now - observed_at <= MAX_AGE:
        return 0.0, True
    return clip(action), False

def rollout(goal, gain, weight, stale_at=None):
    x = 0.0
    faults = 0
    for tick in range(100):
        observed = tick - MAX_AGE - 1 if tick == stale_at else tick
        action, blocked = guard(weight * (goal - x), tick, observed)
        faults += int(blocked)
        x += DT * gain * action
        if abs(goal - x) <= 0.01:
            return tick + 1, abs(goal - x), faults
    return None, abs(goal - x), faults

train = demo(-0.30, 1.0) + demo(0.30, 1.0)
weight = sum(e * a for _, e, a in train) / sum(e * e for _, e, _ in train)
assert isclose(weight, 2.0)
assert guard(float("nan"), 10, 10) == (0.0, True)
assert guard(2.0, 10, 10) == (0.8, False)

for goal, gain in ((-0.50, 0.65), (0.55, 1.15)):
    step, err, faults = rollout(goal, gain, weight, stale_at=3)
    assert step is not None and faults == 1
    print(f"goal={goal:+.2f} gain={gain:.2f} settle={step} error={err:.4f} faults={faults}")
```

示例强制把一次过期命令置为零，然后继续测试。真实工位的失效恢复可能需要重置任务、人工复位、重新定位并校验负载状态。轨迹、限幅与错误检测分别记录，方便判断“成功”是否依赖频繁拦截。

## 扩展到实际工位的验收设计

| 阶段 | 实物输入与证据 | 失败后排查 |
| --- | --- | --- |
| 采集 | 原始相机、机械臂轨迹、接受命令、回合日志、独立场景切分 | 对齐脉冲、基座变换、动作正向、丢帧率 |
| 训练 | 同切分 BC 与动作块对照、数据哈希、种子、模型与归一化器 | 单回合过拟合、padding、场景泄漏 |
| 离线回放 | 同一日志重放，比较反归一化目标和关节约束 | 旧标定、夹爪语义不一致、模型输入换序 |
| 仿真闭环 | 保留域、不同初态和延迟，统计成功率、接管、到位误差与周期 | 系统辨识残差、动作正方向和迟滞 |
| 现场验证 | 按工位风险分析先做影子模式，再做受控速度验证；独立看门狗及回退记录 | 日志按 epoch 聚合，保留失败和超限样本 |

动作简单时可用这里的 BC；示教存在绕行和长时协调时比较[[post:act-cvae-action-chunking|ACT]]与[[post:diffusion-policy-training|扩散策略]]。涉及多物体指令后，再用[[post:vla-pretraining-posttraining-finetuning|VLA 微调]]与已有模型对照。对真实成功率要报告试验分母、保留场景分层和区间，对 p99 记录测量样本与硬件配置。

[Robomimic 研究](#/papers?kind=paper&target=pub-robomimic-study-2021)、[MimicGen](#/papers?kind=paper&target=pub-mimicgen-2023)及[官方环境](https://github.com/NVlabs/mimicgen)适合扩展到仿真操作。可参照[[post:robot-teleoperation-demonstration-pipeline|采集协议]]、[[post:sim-to-real-randomization-system-identification|仿真迁移]]和[[post:robot-policy-inference-deployment|实时准入]]，并与[视觉抓取](#/project/arm-visual-grasping)、[柔顺装配](#/project/force-assembly)的侧重点比较。

真实试验口径见[[post:evaluating-vla-benchmarks-generalization-real-robot|VLA 评测协议]]，抓取基线见[[post:robot-grasping-survey|抓取技术综述]]和[[post:open-vocabulary-robotic-manipulation|开放词汇抓取]]。
