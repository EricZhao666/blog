# Diffusion Policy 的数学原理与训练实现

[[post:action-generation-act-diffusion-flow|R1 动作生成总览]]给出三类动作头的比较。本篇的扩散策略学习给定观测的动作块分布。模型必须同时回答两个不同的时间问题：动作块里的第 k 个控制步，以及生成算法的扩散步 n。将 n 写入物理执行索引，会让训练和部署都在形状正确的情况下失效。

## 从加噪马尔可夫链得到训练样本

设干净动作 x₀=A，扩散噪声计划为 β₁…β_N，α_n=1−β_n，ᾱ_n=∏_{i≤n}α_i。过程每步将上一步乘 √α_n 再叠加方差 β_n 的高斯噪声。独立高斯叠加后，方差递推为 α_n(1−ᾱ_{n−1})+β_n=1−ᾱ_n。因此训练可一步采任意 n 的带噪动作。

```text
q(x_n | x_0) = Normal(√ᾱ_n · x_0, (1−ᾱ_n) · I)
x_n = √ᾱ_n · x_0 + √(1−ᾱ_n) · ε，ε ∼ Normal(0,I)
ε_hat = denoiser(x_n, n, c)
L_simple = E[ ||ε_hat − ε||²_valid ]
```

DDPM 的变分下界包含各步反向条件分布与真实后验之间的 KL 项。在固定反向方差并用 ε 参数化均值时，这些 KL 给出依赖 n 的加权 MSE，常用 L_simple 省略这组权重。上式预测 ε，若使用预测 x₀ 或 v 的 scheduler，必须同时更换训练目标和反推公式。以预测 ε 的常见反向形式为例，均值为下式，反向方差由所选 scheduler 定义，最终一步不再加噪。

```text
mu_theta(x_n,n,c) = (x_n − β_n·ε_hat/√(1−ᾱ_n)) / √α_n
x_(n−1) = mu_theta + sigma_n · z
```

## 批次、条件和动作掩码

动作形状常用 [B,H,D]，时序 U-Net 的 Conv1d 接口通常交换为 [B,D,H]。扩散步索引 [B]，从日程表取系数后重塑为 [B,1,1]。观测编码 c 可由多个相机与最近 T_obs 帧的本体状态融合，训练与推理必须使用相同的视角顺序和历史窗口。归一化器只在训练回合上拟合，账号、坐标系、动作维顺序随模型版本固定。

```text
# 伪代码，alpha_bar[0] 对应无噪声，最后一个索引为 N
n ← sample_integer(B, low=1, high_inclusive=N)
ab ← alpha_bar[n].reshape(B,1,1)
noise ← normal_like(action)
x ← sqrt(ab)*action + sqrt(1-ab)*noise
e ← model(x, n, encode(observation_history))
loss ← sum(valid*(e-noise)^2) / (D*sum(valid))
```

掩码可防止 padding 被当作监督，不能自动消除 U-Net 中零填充通过卷积进入邻域的问题。可先用固定完整窗口建立基线，再比较显式有效长度条件、填充规则与尾部执行掩码。原实现的预测、观测、执行 horizon 分开，观察窗含历史帧时应核对起始步索引，不能默认截取 A 的第零项。真机只执行 K 步，随后观测更新并重采样。

## 定位误差与采样成本

| 选项 | 改变的环节 | 应对照的指标 |
| --- | --- | --- |
| [DDPM](#/papers?kind=paper&target=pub-ddpm-2020) | 随机反向过程 | 固定种子可复现性、多模态覆盖 |
| [DDIM](#/papers?kind=paper&target=pub-ddim-2020) | 共享训练目标的非马尔可夫采样族，可降低步数 | 固定初始噪声，比较不同离散步数和闭环成功率 |
| [Consistency Policy](#/papers?kind=paper&target=pub-consistency-policy-2024) | 对已训练生成策略做一致性蒸馏 | 实测时延与动作分布偏移 |
| [DPPO](#/papers?kind=paper&target=pub-dppo-2024) | 用交互奖励微调扩散策略，优化过程考虑去噪链 | 比较同初始化 BC、交互预算与部署采样配置 |

单位检查先在小批上用已知 ε 恢复 x₀，确认 scheduler 和网络参数一致。小 n 下的噪声目标与大 n 的难度不同，分别记录误差。图像栈顺序错误时，同一帧复制到所有时间位置常能暴露评测与训练的预处理分歧。若回放误差改善而执行抖动，记录相邻 chunk 在同一绝对时刻的动作差、执行 K 和采样耗时。对推理步数的加速评估同时包含编码、采样、传输与队列等待。

可对照 [Diffusion Policy 原论文](#/papers?kind=paper&target=pub-diffusion-policy-2023)、[官方实现与 checkpoint 入口](https://github.com/real-stanford/diffusion_policy)、[DPPO 官方实现](https://github.com/irom-princeton/dppo)。[[post:flow-matching-robot-actions|Flow Matching]]给出连续向量场的训练目标，[[post:robot-policy-inference-deployment|实时部署]]给出统一延迟口径。用 [概率论](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E6%A6%82%E7%8E%87%E8%AE%BA-%28EE304%29)回顾高斯线性组合。
