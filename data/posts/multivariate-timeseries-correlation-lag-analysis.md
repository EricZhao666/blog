# 多变量时序相关性与时滞分析：互相关、预白化、Granger 因果与传递熵

在复杂工业装备与连续产线中，故障很少孤立发生：油泵流量跌落会在数十秒后引起主轴瓦温升；上游加热炉温度扰动会沿管道传输并在下游反应段体现。如果仅看零时滞（Lag-0）皮尔逊相关系数，不仅可能漏掉真正强耦合的延迟因果链，更可能因为两个变量共享同一慢变趋势或启停周期而得出大量**伪相关（Spurious Correlation）**。

本文系统梳理多变量时序的时滞估计与有向传播分析方法：从预白化互相关（CCF），到线性 Granger 因果与动态主元（DPCA），再到非线性信息论指标——传递熵（Transfer Entropy）。

## 1. 互相关函数（CCF）与预白化的必要性

对于平稳随机过程 $x_t$ 与 $y_t$，滞后 $k$ 步的样本互相关定义为：

$$\hat{\rho}_{xy}(k) = \frac{\sum_{t} (x_t - \bar{x})(y_{t+k} - \bar{y})}{\sqrt{\sum_t (x_t - \bar{x})^2 \sum_t (y_t - \bar{y})^2}}$$

**致命陷阱**：如果 $x_t$ 和 $y_t$ 各自具有很强的自相关性（例如两条独立的随机游走或缓慢温升曲线），即使两者物理上完全独立，其原始 CCF 在很宽的滞后区间内也会呈现高达 $0.7\text{--}0.9$ 的虚假显著相关！

工程标准解法是**预白化（Pre-whitening）**：先对输入序列 $x_t$ 拟合低阶 AR/ARMA 模型 $\phi(B) x_t = a_t$ 提取白噪声残差 $a_t$，再用**同一个滤波器** $\phi(B)$ 作用于 $y_t$ 得到 $b_t = \phi(B) y_t$，最后计算 $(a_t, b_t)$ 的互相关。此时在零假设（两者独立）下，$\hat{\rho}_{ab}(k)$ 渐近服从 $\mathcal{N}(0, 1/N)$，真实的物理传输时滞 $k^*$ 会以尖锐孤峰显现。

## 2. Granger 因果与动态主元分析（DPCA）

为了在多变量反馈系统中检验"变量 $x$ 的历史是否显著改善对 $y$ 未来的预测"，[Granger，1969](#/papers?kind=paper&target=pub-granger-causality-1969) 提出了向量自回归（VAR）框架下的预测因果检验：

$$y_t = \sum_{l=1}^{p} a_l y_{t-l} + \varepsilon_{1,t} \quad \text{vs.} \quad y_t = \sum_{l=1}^{p} a_l' y_{t-l} + \sum_{l=1}^{p} b_l x_{t-l} + \varepsilon_{2,t}$$

若受限模型与非受限模型的残差方差比通过 $F$-检验（或等价的 $G_{x \to y} = \ln\frac{\operatorname{Var}(\varepsilon_1)}{\operatorname{Var}(\varepsilon_2)}$ 显著大于 $0$），则称 $x$ 在统计预测意义下 Granger 导致 $y$。

在多变量过程监控中，[Ku、Storer 与 Georgakis，1995](#/papers?kind=paper&target=pub-ku-dynamic-pca-1995) 将时滞增广矩阵 $\mathbf{X}(l) = [\mathbf{x}_t, \mathbf{x}_{t-1}, \dots, \mathbf{x}_{t-l}]$ 引入主元分析，提出**动态主元分析（DPCA）**，同时捕捉变量间的静态代数约束与动态差分关系。

## 3. 非线性有向传播：传递熵（Transfer Entropy）

Granger 因果依赖线性高斯假设，面对液压饱和、热辐射非线性或阀门死区时容易失效。[Schreiber，2000](#/papers?kind=paper&target=pub-schreiber-transfer-entropy-2000) 从信息论出发定义了非参数有向信息流度量——**传递熵（TE）**：

$$T_{X \to Y} = \sum p\!\left(y_{t+1}, \mathbf{y}_t^{(k)}, \mathbf{x}_t^{(l)}\right) \log_2 \frac{p\!\left(y_{t+1} \mid \mathbf{y}_t^{(k)}, \mathbf{x}_t^{(l)}\right)}{p\!\left(y_{t+1} \mid \mathbf{y}_t^{(k)}\right)}$$

传递熵衡量在已知 $Y$ 自身历史 $\mathbf{y}_t^{(k)}$ 的条件下，引入 $X$ 的历史 $\mathbf{x}_t^{(l)}$ 所消除的关于 $y_{t+1}$ 的不确定性（条件互信息）。[Bauer 等，2007](#/papers?kind=paper&target=pub-bauer-disturbance-propagation-2007) 首次将其成功应用于真实工业化工过程的扰动传播路径追踪，通过计算净信息流 $t_{X \to Y} = T_{X \to Y} - T_{Y \to X}$ 与代理数据（Surrogate Data）显著性检验，精准定位全厂振荡的根因回路。

## 4. 可复现示例：预白化 CCF 与线性 Granger 时滞识别

```python
import numpy as np

def prewhiten_ccf(x: np.ndarray, y: np.ndarray, max_lag: int = 20):
    """用一阶差分预白化并计算滞后 [-max_lag, max_lag] 互相关。"""
    dx = np.diff(x)
    dy = np.diff(y)
    dx = (dx - dx.mean()) / (dx.std() + 1e-12)
    dy = (dy - dy.mean()) / (dy.std() + 1e-12)
    lags = np.arange(-max_lag, max_lag + 1)
    ccf = []
    for k in lags:
        if k >= 0:
            c = np.mean(dx[: len(dx) - k] * dy[k:]) if k > 0 else np.mean(dx * dy)
        else:
            c = np.mean(dx[-k:] * dy[: len(dy) + k])
        ccf.append(float(c))
    return lags, np.array(ccf)

rng = np.random.default_rng(42)
n = 600
# 模拟油泵流量扰动 x 经 6 步热惯性滞后影响轴瓦温升 y，并叠加共同慢漂移
drift = np.linspace(0, 4.0, n)
u = rng.normal(0, 1.0, n)
x = np.cumsum(0.2 * u) + drift
y = np.zeros(n)
for t in range(6, n):
    y[t] = 0.7 * y[t - 1] - 0.55 * (x[t - 6] - drift[t - 6]) + rng.normal(0, 0.25)
y = y + drift

raw_corr0 = np.corrcoef(x, y)[0, 1]
lags, ccf = prewhiten_ccf(x, y, max_lag=15)
best_lag = int(lags[np.argmax(np.abs(ccf))])
print(f"Raw Lag-0 corr={raw_corr0:.3f} (spurious!) | Prewhitened best lag={best_lag}, ccf={ccf[lags==best_lag][0]:.3f}")
```

## 5. 适用边界与常见错误

1. **把统计因果等同于物理因果**：Granger 因果与传递熵均无法排除**未观测共同混杂变量（Confounder）**。例如当曲轴转速同时驱动油压（时滞 $1\,\text{s}$）与轴承温度（时滞 $25\,\text{s}$）时，若遗漏转速变量，数据上会得出"油压强因果驱动温度"的误导结论。
2. **高维估计的维数灾难**：传递熵在直方图或核密度估计下需要大量样本（通常 $N \ge 1000\text{--}3000$）；小样本或高嵌入维下必须使用 Kraskov-Stögbauer-Grassberger（KSG）$k$-NN 估计器并配合置换检验控制假阳性。
3. **闭环反馈系统的双向耦合**：在 PID/MPC 闭环运行的工业回路中，控制输出与过程输出互为因果，需区分前向通道与反馈通道时滞，必要时引入外生激励或结合物理拓扑图约束。

## 相关文献与站内延伸

- [Granger，1969：计量经济模型与交叉谱因果关系检验](#/papers?kind=paper&target=pub-granger-causality-1969)
- [Schreiber，2000：传递熵（Transfer Entropy）信息流度量](#/papers?kind=paper&target=pub-schreiber-transfer-entropy-2000)
- [Bauer 等，2007：基于传递熵的工业过程扰动传播方向识别](#/papers?kind=paper&target=pub-bauer-disturbance-propagation-2007)
- [Ku、Storer 与 Georgakis，1995：动态主元分析（DPCA）扰动检测与隔离](#/papers?kind=paper&target=pub-ku-dynamic-pca-1995)

继续学习：

- [[post:industrial-soft-sensing-state-estimation|工业过程软测量与状态估计]]
- [[post:multivariable-decoupling-rga-control|多变量耦合分析与解耦控制]]
- [[post:stamping-press-lubrication-multivariate-diagnosis-case|综合工程案例：冲压机润滑系统多变量时序诊断]]
