# Behavior Cloning、DAgger 与机器人模仿学习

把遥操作示教变成策略时，最重要的区别是“专家在哪些状态给过动作”与“学生运行时会到哪些状态”。同一套网络即使把静态验证损失降得很低，也可能从未见过失败前的过渡状态。

## 从最大似然推导动作损失

给定观测历史 h、专家动作 a，BC 最小化数据集上的平均负对数似然。如果每个连续动作维度用固定方差的独立高斯，去掉与 θ 无关的项后得到加权平方误差。方差越小的维度权重越大。L1 对应固定尺度的独立 Laplace 假设。二值夹爪开关可另用 Bernoulli 交叉熵，回归连续开距时按毫米或归一化实值处理。

```text
p(a | h) = ∏_j Normal(a_j; μ_θ,j(h), σ_j²)
−log p(a | h) = ½·Σ_j (a_j − μ_θ,j)² / σ_j² + const
mu, target : [B, H, D]
valid      : [B, H, 1]
L          : sum(valid · squared_error / σ²) / (D · sum(valid))
```

例如左右绕行的动作标签在同一观测上是 ±1，等权 L2 最优输出为 0。先尝试补充缺失的目标或历史条件。歧义仍存在时，混合密度网络以 log-sum-exp 聚合各分支似然，[IBC](#/papers?kind=paper&target=pub-ibc-2021)则给观测和候选动作联合赋能量，训练区分示教与负样本，推理需要搜索低能量动作。对动作块的替代见[[post:act-cvae-action-chunking|ACT]]。

## 分布偏移与访问状态聚合

设专家分布上的每步分类错误率为 ε。一个错误可能导致余下 O(T) 步都比专家差，常见最坏情况分析因此得到 O(T²ε) 的数量级。这个结论依赖有界单步代价及分析假设。访问分布上监督误差下降，仍需要专家能在那些状态给出合理动作，且不把训练集以外的扰动误当成已解决。

[DAgger 原论文](#/papers?kind=paper&target=pub-dagger-2010)把策略训练转为多轮无悔学习问题。第 i 轮用专家与学生的混合策略收集状态，在访问状态查询专家，聚合训练数据并再次拟合。理论结论涉及学习器、专家的代价恢复界和迭代选择，不能从验证集 MSE 直接推出。

```text
D ← 专家示教
for i in 1..rounds:
    student ← fit(D)
    for h in rollout(mix(expert, student, beta[i])):
        expert_action ← label(h)     # 专家对同一观测时刻给的标签
        D.add(h, expert_action)      # executed_action 单独记录
    evaluate(student, frozen_scenes)
```

这个伪代码抽象了干预安全和时延。实时遥操作中，专家在看见状态以后才交出纠偏动作，关联标签要用观测时间、命令时间和实际执行时间追溯。不要把策略发出的命令填作专家标签。[HG-DAgger](#/papers?kind=paper&target=pub-hg-dagger-2018)按人类接管采集，接管覆盖有价值的危险边缘状态，同时形成选择偏差。记录接管开始与结束、触发原因、被取消命令以及冲突裁决。

## 比较协议与调试

| 配置 | 使用数据 | 判读重点 |
| --- | --- | --- |
| 初始 BC | 同一批成功示教 | 起始定位、相机偏移和状态覆盖 |
| BC 加更多示教 | 匹配交互标签预算，仍从标称起点采集 | 排除单纯样本量的影响 |
| DAgger／接管纠偏 | 学生访问状态对应的专家动作 | 测恢复率、接管率、混合系数 |
| 多峰策略 | 保持同样切分和专家标签 | 测轨迹分支的一致性及成功率 |

以整回合、操作者或日期切分，避免相邻帧进入不同集合。按回合统计纠偏位置，额外留出未见初态。拟合单回合失败时打印反归一化后的真值与预测。批内 padding 参与均值会对短回合产生假动作，先用[[post:robot-teleoperation-demonstration-pipeline|对齐与切分检查]]定位。真机接管应在有预先定义接管与停止机制的测试流程中评估。

复现实验可从 [imitation 的 DAgger 实现](https://github.com/HumanCompatibleAI/imitation)、[IBC 官方代码](https://github.com/google-research/ibc)和[Robomimic 数据文档](https://robomimic.github.io/docs/datasets/robomimic_v0.1.html)开始。[Robomimic 原始研究](#/papers?kind=paper&target=pub-robomimic-study-2021)区分操作者来源与样本规模，适合作为实验分组的参考。可用 [IDAT 7215 Python 与机器学习](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CIDAT-7215-Python%E4%B8%8E%E6%9C%BA%E5%99%A8%E5%AD%A6%E4%B9%A0)复习监督验证，再到[[post:robot-learning-end-to-end-case|工程案例]]比较数据偏移与实现错误。
