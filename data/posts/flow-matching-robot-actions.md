# Flow Matching 的连续向量场与机器人动作生成

[[post:action-generation-act-diffusion-flow|R1 动作生成总览]]从生成方法选型介绍了 Flow Matching。本篇固定时间为 τ=0 噪声、τ=1 动作，并从这个约定推导训练、求解与检查。具体模型库可能使用反向的时间标号，移植时需同时对齐输入时间和速度方向。

## 从条件路径到边缘向量场

给定观测 c，采样真实动作块 A∼p_data(·|c) 和独立噪声 Z∼N(0,I)。选择最简单的直线路径 x_τ=(1−τ)Z+τA，导数 u=A−Z。虽然每对端点走直线，同一 x_τ 上可能有许多相交的条件路径。对平方损失在给定 x_τ、τ、c 下求极小，得到边缘最优场 v*=E[u | x_τ,τ,c]。

```text
x′_τ = v_θ(x_τ, τ, c)
L_CFM = E_{c,A,Z,τ} [ Σ_valid (v_θ(x_τ,τ,c) − (A−Z))² ]
∂_τ p_τ(x|c) + div_x(p_τ(x|c) · v_τ(x,c)) = 0
```

连续性方程来自对每条路径做流量守恒再取期望，允许用条件速度目标拟合边缘场。对于一般路径 a(τ)Z+b(τ)A，目标改为 a′(τ)Z+b′(τ)A。训练 endpoint coupling、噪声日程和 rollout 的求解器各自会改变结果。独立耦合与通过 mini-batch OT 匹配噪声和动作端点的构造需要分别描述，直线插值不自动保证整个边缘 ODE 的轨迹笔直或一步精确。

## 实现约定和最小数值检查

Z、A、v 均是 [B,H,D]，τ 为 [B,1,1] 用于广播，传入时间嵌入时可为 [B]。同一块共用一个 τ。观测 c 在采样的全部 ODE 步保持固定。对不同机器人机构，应使用明确的动作维掩码，同时控制归一化后速度尺度。下列标准库片段模拟已知常向量场，用来检查积分方向与步长，未拟合模型。

```python
from math import isclose

def solve(x, steps, velocity):
    dt = 1 / steps
    for k in range(steps):
        x += dt * velocity(x, k * dt)
    return x

z, action = -1.0, 0.5
for count in (1, 4, 20):
    assert isclose(solve(z, count, lambda x, t: action - z), action)
```

真实策略推理从噪声采样，通过 Euler 或 Heun 积分到 1，然后解归一化并执行有效子段。Euler 用开头斜率，Heun 再估计终点斜率后平均，后者每步通常要两次网络求值。比较预算用网络求值次数 NFE 和端到端耗时；更高阶求解器可能放大分布外速度误差。数值步 τ 与机械臂控制时间没有直接对应关系。

## 面向机器人动作的诊断

| 条件或方法 | 分析重点 |
| --- | --- |
| 直线 CFM | 先对齐时间方向、归一化与掩码，再测长块和短块 |
| Rectified Flow | 用当前生成映射重新形成耦合，再拟合更直的传输；比较 reflow 数据生成成本 |
| 扩散策略 | 在相同 H、K 和观测编码下对比采样质量、随机性与延迟 |
| VLA 流头 | 测语言条件切换、不同动作空间下的标定和 cross-attention 成本 |
| 有动作前缀的流 | 对齐绝对执行步、将已承诺动作与可编辑窗口区分 |

检查预测速度在 τ 分桶上的均值、方差与范数。若 τ 从 1 积到 0 却仍用 A−Z，会朝噪声侧继续移动。从同一噪声起点比较 NFE 并记录机械动作序列，可区分数值收敛和动作模式切换。无条件模型的积分检查通过，也应验证策略随任务语言改变动作。接触阶段的少步生成可能影响连续性，需要用手眼偏差和相机延迟做独立实验。

原始 [Flow Matching](#/papers?kind=paper&target=pub-flow-matching-2022)、[Rectified Flow](#/papers?kind=paper&target=pub-rectified-flow-2022)、[π₀](#/papers?kind=paper&target=pub-pi0-2024)及 [Flow Matching 作者库](https://github.com/facebookresearch/flow_matching)提供模型和求解接口。可从[[post:vla-pretraining-posttraining-finetuning|VLA 训练]]和[[post:robot-policy-inference-deployment|RT Chunking]]继续阅读，[微分方程及其变换](#/course/%E6%9C%AC%E7%A7%91%E8%AF%BE%E7%A8%8B%7C%E5%BE%AE%E5%88%86%E6%96%B9%E7%A8%8B%E5%8F%8A%E5%85%B6%E5%8F%98%E6%8D%A2-%28EE206%29)对应连续性方程的基础。
