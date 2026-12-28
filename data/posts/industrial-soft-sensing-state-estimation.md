# 工业过程软测量与状态估计：偏最小二乘、高斯过程与非线性观测器融合

工业现场中，最直接决定设备健康或工艺质量的关键变量往往无法以高频率在线测量——例如润滑油实际运行黏度、反应釜组分浓度、机械隐蔽部位真实油膜温度或滤芯等效渗透阻尼。为此，工程上通过容易获取的辅助过程变量（温度、压力、流量、转速、电流）构建**软测量（Soft Sensor / Inferential Sensor）**与**状态观测器（State Observer）**，实时推断不可测关键量。

本文与 [[post:soft-sensor-quality-prediction-closed-loop-control|软测量、质量预测与闭环质量控制]]（聚焦闭环质量控制与延迟对齐）形成互补，重点深入软测量与状态估计本身的建模方法论：偏最小二乘（PLS）、贝叶斯自适应软测量，以及物理-数据融合的非线性卡尔曼状态估计（UKF）。

## 1. 强共线性过程变量与偏最小二乘（PLS）

工业过程传感器之间通常高度共线性（例如多段油路压力、多点温度、转速与流量强相关）。普通最小二乘（OLS）在 $\mathbf{X}^T\mathbf{X}$ 接近奇异时方差爆炸。[Wold、Sjöström 与 Eriksson，2001](#/papers?kind=paper&target=pub-wold-pls-regression-2001) 系统总结了工业界最稳健的线性潜变量回归——**偏最小二乘（PLS）**：

$$\mathbf{X} = \mathbf{T}\mathbf{P}^T + \mathbf{E}, \qquad \mathbf{y} = \mathbf{T}\mathbf{q} + \mathbf{f}$$

与仅最大化输入方差的 PCA 不同，PLS 寻找潜变量得分 $\mathbf{t}_h = \mathbf{X}_{h-1}\mathbf{w}_h$ 使**输入与目标输出之间的协方差** $\operatorname{Cov}(\mathbf{t}_h, \mathbf{y})$ 最大化。其工程优势在于：
- 在 $A \ll p$ 个潜变量上同时实现降维、去噪与抗共线性；
- 天然附带输入空间监控量（$T^2$ 与 $SPE_X$），一旦当前工况偏离训练分布即可同步告警"软测量外推不可信"。

## 2. 过程漂移下的自适应软测量与贝叶斯推断

工业设备会因磨损、结垢、季节温差或换油而发生概念漂移，静态离线训练的软测量模型往往在上线数周后精度持续衰退。[Kadlec、Grbić 与 Gabrys，2011](#/papers?kind=paper&target=pub-kadlec-adaptive-softsensors-2011) 将工业软测量在线自适应机制分为三类：

| 自适应机制 | 核心思想 | 优点 | 典型风险 |
| --- | --- | --- | --- |
| 滑动窗口（Moving Window） | 定期用最近 $N$ 条化验/标定样本重训 | 跟踪慢漂移简单直观 | 遗忘历史稀有工况 |
| 递推更新（Recursive PLS） | 带遗忘因子 $\lambda \in (0.95, 0.999)$ 增量更新 | 计算极快、适合在线 | 若混入坏样本会污染模型 |
| 即时学习（JITL） | 查询时按相似度检索历史邻域建局部模型 | 兼顾多工况与非线性 | 检索延迟与局部样本稀疏 |

[Khatibisepehr、Huang 与 Khare，2013](#/papers?kind=paper&target=pub-khatibisepehr-bayesian-softsensor-2013) 进一步综述了贝叶斯框架（如高斯过程回归 GPR、变分贝叶斯与粒子滤波），其最大工程价值不仅是点估计 $\hat{y}_k$，而是同步给出**预测方差 $\sigma^2(\mathbf{x}_k)$**，当设备进入未见过的新工况时方差自动扩大，提醒下游诊断系统降级而非盲信。

## 3. 物理-数据混合状态估计：无迹卡尔曼滤波（UKF）

纯数据回归忽略了质量守恒、能量守恒与流体动力学微分约束。当能够写出近似一阶物理机理方程 $\mathbf{x}_{k+1} = f(\mathbf{x}_k, \mathbf{u}_k) + \mathbf{w}_k$ 与观测方程 $\mathbf{y}_k = h(\mathbf{x}_k, \mathbf{u}_k) + \mathbf{v}_k$ 时，可将不可测退化参数（如滤芯等效阻尼 $R_f$ 或油液黏度修正因子）增广为隐状态，通过 [Wan 与 van der Merwe，2000](#/papers?kind=paper&target=pub-wan-vandermerwe-ukf-2000) 的**无迹卡尔曼滤波（UKF）**递推估计。

UKF 围绕当前均值 $\hat{\mathbf{x}}$ 与协方差 $\mathbf{P}$ 确定性地构造 $2L+1$ 个 Sigma 点 $\mathcal{X}_i$，经非线性函数 $f(\cdot)$ 直接传播后再加权恢复后验均值与协方差：
- 无需手工求雅可比矩阵 $\partial f / \partial \mathbf{x}$，对强非线性（如指数黏温关系、饱和限幅）可达二阶以上泰勒精度；
- 可直接将残差新息 $\boldsymbol{\nu}_k = \mathbf{y}_k - \hat{\mathbf{y}}_{k|k-1}$ 及其协方差 $\mathbf{S}_k$ 用于实时故障诊断。

## 4. 可复现示例：递推增广状态估计（滤芯等效阻尼在线软测量）

```python
import numpy as np

def rls_filter_resistance(dp: np.ndarray, mu_est: np.ndarray, flow: np.ndarray, lam: float = 0.985):
    """用带遗忘因子的递推最小二乘在线估计滤芯阻尼 R_f（delta_p = R_f * mu * Q）。"""
    n = len(dp)
    theta = 0.00145  # 初始名义阻尼
    P = 1e-4
    r_hat = np.zeros(n)
    for k in range(n):
        phi = mu_est[k] * flow[k]
        if phi > 10.0:  # 仅在有有效流量时更新，防止空载发散
            gain = (P * phi) / (lam + phi * P * phi)
            err = dp[k] - theta * phi
            theta = theta + gain * err
            P = (P - gain * phi * P) / lam
        r_hat[k] = theta
    return r_hat

rng = np.random.default_rng(51)
t = np.arange(400)
mu = 68.0 * np.exp(-0.036 * (42.0 + 0.02 * t - 40.0))
flow = 14.0 + 2.5 * np.sin(2 * np.pi * t / 120.0)
r_true = np.where(t < 180, 0.00145, 0.00145 * (1.0 + 1.2 * np.minimum(1.0, (t - 180) / 120.0)))
dp_meas = r_true * mu * flow + rng.normal(0.0, 0.025, len(t))

r_est = rls_filter_resistance(dp_meas, mu, flow)
print(f"t=150: true={r_true[150]:.5f} est={r_est[150]:.5f} | t=350: true={r_true[350]:.5f} est={r_est[350]:.5f}")
```

## 5. 适用边界与常见错误

1. **忽略可观性条件**：若多个未知参数以乘积形式共同出现在唯一观测量中（例如 $\Delta P = R_f \cdot \mu \cdot Q$ 中 $R_f$ 与 $\mu$ 同时未知漂移），任何纯数学观测器都不具备联合可辨识性，必须引入额外独立传感器或化验标定。
2. **遗忘因子更新遭遇持续激励不足（Covariance Windup）**：设备长时间停机或恒定低载时，若无条件持续除以 $\lambda < 1$，协方差 $P_k$ 会指数级爆炸，恢复运行瞬间产生巨大跳变；必须施加"仅在有效激励区间更新"的门控。
3. **用未经校验的预测值直接反哺闭环**：软测量上线初期应先处于"影子模式（Shadow Mode）"，持续比对离线化验/真值并校验 $95\%$ 预测区间覆盖率达标后再接入决策链。

## 相关文献与站内延伸

- [Wold、Sjöström 与 Eriksson，2001：偏最小二乘回归（PLS）经典综述](#/papers?kind=paper&target=pub-wold-pls-regression-2001)
- [Kadlec、Grbić 与 Gabrys，2011：数据驱动软测量在线自适应机制综述](#/papers?kind=paper&target=pub-kadlec-adaptive-softsensors-2011)
- [Khatibisepehr、Huang 与 Khare，2013：工业过程贝叶斯软测量综述](#/papers?kind=paper&target=pub-khatibisepehr-bayesian-softsensor-2013)
- [Wan 与 van der Merwe，2000：无迹卡尔曼滤波（UKF）](#/papers?kind=paper&target=pub-wan-vandermerwe-ukf-2000)

继续学习：

- [[post:timeseries-forecasting-predictive-uncertainty|时序预测与预测不确定性]]
- [[post:soft-sensor-quality-prediction-closed-loop-control|软测量、质量预测与闭环质量控制]]
- [[post:stamping-press-lubrication-multivariate-diagnosis-case|综合工程案例：冲压机润滑系统多变量时序诊断]]
