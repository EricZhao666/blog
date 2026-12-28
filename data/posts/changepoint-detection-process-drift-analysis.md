# 变化点检测与过程漂移识别：离线 PELT、在线 BOCPD 与渐进漂移解耦

工业过程异常按时间形态可分为两类截然不同的结构变化：**突变型变化点（Abrupt Changepoint）**（如阀门卡滞、传感器跳变、原料批次切换导致的均值/方差阶跃）与**渐进型过程漂移（Gradual Drift）**（如过滤器缓慢堵塞、刀具磨损、热电偶校准漂移）。

本文承接 [[post:industrial-process-drift-detection-online-compensation|工业过程漂移检测与在线补偿]]（聚焦 EWMA/CUSUM 闭环补偿），进一步系统展开通用变化点检测的两大现代支柱：**离线精确剪枝搜索（PELT）**与**在线贝叶斯变化点检测（BOCPD）**，并给出工程上解耦突变与慢漂移的实践方案。

## 1. 离线变化点检测与 PELT 线性复杂度算法

给定长度为 $T$ 的观测序列 $y_{1:T}$，离线多变化点检测旨在寻找分割点集合 $\tau = (\tau_1, \dots, \tau_m)$，最小化带复杂度惩罚的分段代价：

$$\min_{m,\; \tau_{1:m}} \sum_{i=1}^{m+1} \mathcal{C}\!\left(y_{(\tau_{i-1}+1):\tau_i}\right) + \beta\, m$$

其中 $\mathcal{C}(\cdot)$ 为段内负对数似然或二次残差代价（如高斯均值变化 $\mathcal{C} = \sum (y_t - \bar{y})^2$ 或均值-方差联合变化），$\beta > 0$ 为惩罚系数（常见 BIC 惩罚 $\beta = p \ln T$）。

传统精确动态规划（Optimal Partitioning）复杂度为 $O(T^2)$，难以处理百万点级工业日志。[Killick、Fearnhead 与 Eckley，2012](#/papers?kind=paper&target=pub-killick-pelt-changepoint-2012) 提出的 **PELT（Pruned Exact Linear Time）** 利用代价函数的次可加性剪枝条件：若存在常数 $K$ 使得对任意 $t < s < T$ 满足 $\mathcal{C}(y_{(t+1):s}) + \mathcal{C}(y_{(s+1):T}) + K \le \mathcal{C}(y_{(t+1):T})$，且在当前步 $s$ 已有

$$F(t) + \mathcal{C}(y_{(t+1):s}) + K \ge F(s)$$

则候选点 $t$ 在未来任意时刻都不可能成为最优前驱变化点，可永久剪枝。在变化点数随序列长度线性增长的工业工况日志中，PELT 保持**全局精确最优解**同时将平均复杂度降至 $O(T)$。[Truong、Oudre 与 Vayatis，2020](#/papers?kind=paper&target=pub-truong-changepoint-review-2020) 对离线代价函数、惩罚选择与核变化点检测给出了完整评测框架。

## 2. 在线贝叶斯变化点检测（BOCPD）

离线方法需要看到完整序列，无法直接用于实时告警。[Adams 与 MacKay，2007](#/papers?kind=paper&target=pub-adams-mackay-bocpd-2007) 提出的 **BOCPD** 维护一个隐状态——当前稳态段已持续的**运行长度（Run Length）** $r_t \in \{0, 1, \dots, t\}$，并在每个新样本 $x_t$ 到达时递推更新联合分布 $P(r_t, x_{1:t})$：

- **增长概率（未发生变点，$r_t = r_{t-1} + 1$）**：
  $$P(r_t = r_{t-1}+1, x_{1:t}) = P(r_{t-1}, x_{1:t-1})\,\pi_t^{(r)}\,(1 - H(r_{t-1}))$$
- **变点概率（重置运行长度，$r_t = 0$）**：
  $$P(r_t = 0, x_{1:t}) = \sum_{r_{t-1}} P(r_{t-1}, x_{1:t-1})\,\pi_t^{(r)}\,H(r_{t-1})$$

其中 $\pi_t^{(r)} = P(x_t \mid r_{t-1}, x_t^{(r)})$ 为共轭先验下的预测概率密度（如高斯-逆伽马共轭对应 Student-$t$ 预测分布），$H(\tau)$ 为风险率函数（恒定风险率 $H(\tau) = 1/\lambda_{\text{run}}$ 对应几何分布先验）。当短运行长度后验质量（例如 $P(r_t \le k_{\text{short}} \mid x_{1:t})$）超过告警阈值时，即触发低延迟在线变点报警。

## 3. 突变变化点与渐进漂移的工程解耦

| 特性 | 突变型变化点（Step / Shift） | 渐进型漂移（Ramp / Drift） |
| --- | --- | --- |
| 物理示例 | 换模、阀门卡死、传感器零点跳变 | 滤芯堵塞、轴承磨损、热漂移 |
| 敏感检测器 | PELT（离线）、BOCPD（在线）、大偏移 CUSUM | 长窗线性斜率检验、Mann-Kendall、低 $\lambda$ EWMA |
| 典型误判风险 | 把单点毛刺误当成变点 | 用分段常数模型把斜坡切成大量碎变点 |

工程实践建议并行运行两路监控：先经因果 Hampel 抑制单点毛刺，再由 **BOCPD/CUSUM** 捕获突变，由**低遗忘因子 EWMA 或分段线性趋势残差**追踪慢漂移；若短时间内触发多个同向阶梯变点，则自动合并归类为"渐进漂移"而非独立故障事件。

## 4. 可复现示例：带剪枝思想的分段均值变点检测（合成阶跃 + 漂移）

```python
import numpy as np

def pelt_mean_l2(y: np.ndarray, penalty: float, min_seg: int = 10) -> list:
    """简化版 PELT（L2 均值变化代价，固定已知或归一化方差），返回变化点索引。"""
    n = len(y)
    csum = np.concatenate([[0.0], np.cumsum(y)])
    csum2 = np.concatenate([[0.0], np.cumsum(y ** 2)])

    def seg_cost(a: int, b: int) -> float:
        m = b - a
        s = csum[b] - csum[a]
        s2 = csum2[b] - csum2[a]
        return float(s2 - (s * s) / m)

    F = np.full(n + 1, np.inf)
    F[0] = -penalty
    prev = np.zeros(n + 1, dtype=int)
    candidates = [0]

    for t in range(min_seg, n + 1):
        best_val = np.inf
        best_tau = 0
        for tau in candidates:
            if t - tau < min_seg:
                continue
            val = F[tau] + seg_cost(tau, t) + penalty
            if val < best_val:
                best_val = val
                best_tau = tau
        F[t] = best_val
        prev[t] = best_tau
        # PELT 剪枝（K = 0 对 L2 精确成立）
        candidates = [tau for tau in candidates if (t - tau < min_seg) or (F[tau] + seg_cost(tau, t) <= F[t])]
        candidates.append(t)

    cps = []
    cur = n
    while prev[cur] > 0:
        cps.append(int(prev[cur]))
        cur = int(prev[cur])
    return sorted(cps)

rng = np.random.default_rng(31)
sig = np.concatenate([
    rng.normal(0.0, 0.4, 120),
    rng.normal(1.8, 0.4, 130),
    rng.normal(0.5, 0.4, 150),
])
# 标准化后以 BIC 风格惩罚求解
z = (sig - sig.mean()) / sig.std()
cps = pelt_mean_l2(z, penalty=3.0 * np.log(len(z)), min_seg=15)
print("True changepoints: [120, 250] | Detected:", cps)
```

## 5. 适用边界与常见错误

1. **惩罚系数 $\beta$ 照搬理论 BIC 导致过分割**：工业时序存在显著自相关，有效独立样本数远小于 $T$；直接套用独立高斯假设的 $\beta = 2\ln T$ 会把正常的慢波动作大量误分割。[Blázquez-García 等，2021](#/papers?kind=paper&target=pub-blazquez-ts-anomaly-review-2021) 建议结合正常历史验证集标定 $\beta$ 或对序列先做预白化。
2. **BOCPD 未设运行长度截断导致内存与算力线性膨胀**：长期连续运行数月时，必须对后验质量低于 $10^{-6}$ 的长尾部运行长度做剪枝（保留 Top-$K$ 或最大窗口 $R_{\max}$），确保 $O(1)$ 稳态吞吐。
3. **未区分计划性工艺切换与异常变点**：换产、换料或设定值调整必然产生显著变点，在线报警系统必须接入 PLC/MES 事件掩码，避免把计划变点当成设备故障。

## 相关文献与站内延伸

- [Killick、Fearnhead 与 Eckley，2012：线性复杂度的最优变化点检测（PELT）](#/papers?kind=paper&target=pub-killick-pelt-changepoint-2012)
- [Adams 与 MacKay，2007：贝叶斯在线变化点检测（BOCPD）](#/papers?kind=paper&target=pub-adams-mackay-bocpd-2007)
- [Truong、Oudre 与 Vayatis，2020：离线变化点检测方法精选综述](#/papers?kind=paper&target=pub-truong-changepoint-review-2020)
- [Blázquez-García 等，2021：时序数据异常与离群值检测综述](#/papers?kind=paper&target=pub-blazquez-ts-anomaly-review-2021)

继续学习：

- [[post:industrial-process-drift-detection-online-compensation|工业过程漂移检测与在线补偿]]
- [[post:multivariate-timeseries-correlation-lag-analysis|多变量时序相关性与时滞分析]]
- [[post:industrial-steady-state-detection-regime-segmentation|工业过程稳态识别与工况分割]]
