# 时序预测与预测不确定性：状态空间、分位数回归与共形预测区间校准

在工业过程预警、能耗负荷预测与设备性能趋势外推中，仅输出单一的"点预测值" $\hat{y}_{t+h}$ 远远不够。两条点预测完全相同的温升曲线，一条不确定性仅 $\pm 0.5\,^\circ\text{C}$，另一条在工况剧烈切换下不确定性达 $\pm 8\,^\circ\text{C}$——两者对应的维修与停机决策截然不同。同时，在基于预测残差的异常检测中，**动态预测区间**直接决定了误报率与漏报率的平衡。

本文承接 [[post:remaining-useful-life-prediction-uncertainty|剩余使用寿命预测与不确定性量化]]，系统梳理工业时序概率预测的三类核心方法：创新状态空间模型（ETS）、神经概率自回归预测（DeepAR）与无分布假设的共形预测（Conformalized Quantile Regression, CQR）。

## 1. 状态空间概率预测（ETS）与经典基线

对于具有明确水平、趋势与季节周期的工业过程序列（如昼夜环境温差、班次负荷、周期性润滑温升），[Hyndman 等，2002](#/papers?kind=paper&target=pub-hyndman-ets-statespace-2002) 将指数平滑统一进了**单源误差创新状态空间（ETS）框架**：

$$y_t = w(\mathbf{x}_{t-1}) + r(\mathbf{x}_{t-1})\varepsilon_t, \qquad \mathbf{x}_t = f(\mathbf{x}_{t-1}) + g(\mathbf{x}_{t-1})\varepsilon_t, \qquad \varepsilon_t \sim \mathcal{N}(0, \sigma^2)$$

其核心工程优势是**解析可得多步预测分布**：随着预测步长 $h$ 增大，预测方差自然发散，且支持加性误差（恒定方差）与乘性误差（异方差，幅值越大波动越大）自动选择。在任何复杂深度学习模型上线前，ETS 与季节朴素法都是必须保留的强基线。

## 2. 概率深度学习与动态非参数阈值

当产线包含数百台关联设备或存在复杂外部协变量（排程计划、工艺配方、环境温湿度）时，[Salinas 等，2020](#/papers?kind=paper&target=pub-salinas-deepar-2020) 提出的 **DeepAR** 通过自回归循环网络直接输出未来每一步的参数化概率分布（如高斯分布均值 $\mu_t$ 与标准差 $\sigma_t$，或负二项分布参数），通过最大化对数似然训练，并在推理时通过蒙特卡洛路径采样生成多步联合预测分位数。

在基于预测误差的工业异常检测中，[Hundman 等，2018](#/papers?kind=paper&target=pub-hundman-telemanom-2018) 针对航天器遥测时序提出 **LSTM + 非参数动态阈值（NDT）**：先对预测误差做 EWMA 平滑，再在滑动历史窗内按最大化"剪枝后均值/方差下降幅度"自动搜索动态阈值，有效避免了人工拍脑袋设定固定报警线的脆弱性。

## 3. 无分布假设的区间校准：共形分位数回归（CQR）

参数化模型与神经网络输出的预测区间在真实工业数据中常常**严重欠覆盖（Under-coverage）**（例如标称 $90\%$ 区间实际只覆盖 $72\%$），原因在于非高斯重尾噪声与有限样本过拟合。

[Romano、Patterson 与 Candès，2019](#/papers?kind=paper&target=pub-romano-cqr-2019) 提出的**共形分位数回归（CQR）**将分位数回归（Pinball Loss）与分裂共形预测（Split Conformal Prediction）结合：

1. 在训练集上拟合下分位与上分位模型 $[\hat{q}_{\alpha/2}(\mathbf{x}),\, \hat{q}_{1-\alpha/2}(\mathbf{x})]$；
2. 在独立校准集（Calibration Set）上计算非一致性得分（Conformity Score）：
   $$E_i = \max\!\left(\hat{q}_{\alpha/2}(\mathbf{x}_i) - y_i,\;\; y_i - \hat{q}_{1-\alpha/2}(\mathbf{x}_i)\right)$$
3. 取校准集得分的 $(1-\alpha)(1 + 1/n_{\text{cal}})$ 分位数 $Q_{1-\alpha}(E)$，构造最终校准区间：
   $$C(\mathbf{x}_{\text{new}}) = \left[\hat{q}_{\alpha/2}(\mathbf{x}_{\text{new}}) - Q_{1-\alpha}(E),\;\; \hat{q}_{1-\alpha/2}(\mathbf{x}_{\text{new}}) + Q_{1-\alpha}(E)\right]$$

CQR 既保留了分位数回归**随输入局部异方差自适应宽窄**的能力，又在可交换假设下提供严格的有限样本边际覆盖保证；在存在慢漂移的在线时序中，可配合**滚动校准窗（Rolling Conformal Calibration）**或自适应共形推断（ACI）维持长期目标覆盖率。

## 4. 评估指标：绝不只看 RMSE/MAE

概率预测必须同时评估**校准度（Calibration）**与**锐度（Sharpness）**：
- **经验覆盖率（PICP）**：真实值落入名义 $(1-\alpha)$ 预测区间的实际比例，应紧贴 $1-\alpha$；
- **平均区间宽度（MPIW）**：在满足覆盖率前提下，区间越窄越有决策价值；
- **分位数损失（Pinball Loss / Winkler Score）**：同时惩罚欠覆盖与过宽区间的严格适当评分规则（Proper Scoring Rule）。

```python
import numpy as np

def conformal_calibrate(y_cal: np.ndarray, lo_cal: np.ndarray, hi_cal: np.ndarray, alpha: float = 0.10) -> float:
    """Romano et al. (2019) CQR 校准偏移量 Q_{1-alpha}。"""
    scores = np.maximum(lo_cal - y_cal, y_cal - hi_cal)
    n = len(scores)
    level = min(1.0, np.ceil((n + 1) * (1.0 - alpha)) / n)
    return float(np.quantile(scores, level, method="higher"))

rng = np.random.default_rng(61)
# 合成异方差工业温升残差（非高斯重尾 t 分布噪声）
n_cal, n_test = 300, 400
scale_cal = 0.5 + 0.8 * rng.uniform(0, 1, n_cal)
scale_test = 0.5 + 0.8 * rng.uniform(0, 1, n_test)
y_cal = scale_cal * rng.standard_t(df=3, size=n_cal)
y_test = scale_test * rng.standard_t(df=3, size=n_test)

# 名义高斯 90% 区间（±1.645 * scale）在重尾下会欠覆盖
raw_lo_cal, raw_hi_cal = -1.645 * scale_cal, 1.645 * scale_cal
raw_lo_test, raw_hi_test = -1.645 * scale_test, 1.645 * scale_test
q_hat = conformal_calibrate(y_cal, raw_lo_cal, raw_hi_cal, alpha=0.10)

raw_cov = np.mean((y_test >= raw_lo_test) & (y_test <= raw_hi_test))
cqr_cov = np.mean((y_test >= raw_lo_test - q_hat) & (y_test <= raw_hi_test + q_hat))
print(f"Target=0.90 | Raw Gaussian PICP={raw_cov:.3f} | CQR Calibrated PICP={cqr_cov:.3f} (q_hat={q_hat:.3f})")
```

## 5. 适用边界与常见错误

1. **用随机 K 折交叉验证评估时序预测**：随机打乱时间戳会造成严重的未来泄漏，验证误差虚低数倍；必须采用**时间展开滚动窗口（Expanding / Rolling Origin Backtesting）**。
2. **多步递归预测的误差累积与区间坍缩**：用单步模型滚动自回归预测未来 24 步时，把预测值当成真实值喂回输入会低估真实不确定性；应使用直接多步分位数输出或蒙特卡洛路径抽样。
3. **工况突变时共形覆盖保证失效**：标准 CQR 依赖样本可交换性，一旦设备发生不可逆结构变点，静态历史校准集不再代表当前分布，必须结合变点检测触发校准集刷新。

## 相关文献与站内延伸

- [Hyndman 等，2002：基于指数平滑的状态空间自动预测框架（ETS）](#/papers?kind=paper&target=pub-hyndman-ets-statespace-2002)
- [Salinas 等，2020：DeepAR 自回归概率时序预测](#/papers?kind=paper&target=pub-salinas-deepar-2020)
- [Romano、Patterson 与 Candès，2019：共形分位数回归（CQR）](#/papers?kind=paper&target=pub-romano-cqr-2019)
- [Hundman 等，2018：LSTM 与非参数动态阈值时序异常检测](#/papers?kind=paper&target=pub-hundman-telemanom-2018)

继续学习：

- [[post:industrial-tsdb-realtime-streaming-architecture|工业时序数据库与实时分析架构]]
- [[post:remaining-useful-life-prediction-uncertainty|剩余使用寿命预测与不确定性量化]]
- [[post:changepoint-detection-process-drift-analysis|变化点检测与过程漂移识别]]
