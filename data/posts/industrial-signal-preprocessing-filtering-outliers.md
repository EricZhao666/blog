# 工业信号预处理、滤波与异常值识别：零相位 IIR/FIR、Hampel 滤波与去趋势

工业传感器的原始输出极少直接满足高斯白噪声假设。现场常见干扰包括：单点电磁毛刺（Impulsive Spikes）、传感器瞬时掉线导致的零值/满量程跳变、工频 $50/60\,\text{Hz}$ 及其谐波耦合、以及由环境温度缓慢变化引起的低频基线漂移。如果未经严谨预处理就直接计算均值、方差、相关系数或送入主元分析，仅仅 $1\%$ 的离群点就足以彻底扭曲样本协方差矩阵。

[Pearson，2002](#/papers?kind=paper&target=pub-pearson-outliers-process-2002) 系统论证了过程建模与辨识中离群值的破坏机理，并强调线性滤波与稳健非线性滤波必须按正确顺序串联。本文给出工业时序预处理的标准管线、数学原理与工程避坑准则。

## 1. 标准预处理管线顺序：为什么先去毛刺再做线性滤波？

许多工程代码会先做巴特沃斯低通滤波，再用 $3\sigma$ 准则剔除异常值——这是**本末倒置**的。线性滤波本质上是卷积运算，单个大幅值毛刺进入 IIR/FIR 滤波器后，会激发滤波器的冲激响应（Ringing），把一个 $1$ 点异常扩散成持续数十个采样点的"伪振荡波包"，反而让后续阈值更难辨认。

稳健的工业预处理顺序应为：
1. **物理合理性与质量码校验**：依据量程硬边界（如油温 $[-20, 150]\,^\circ\text{C}$、压力 $[0, 25]\,\text{bar}$）与通信质量位标记硬无效点；
2. **稳健局部离群点识别（Hampel 滤波）**：先抑制孤立毛刺；
3. **去趋势与基线校正（按需）**：在频谱分析或纯动态分析前移除直流偏置或慢漂移；
4. **线性频率滤波（FIR / 零相位 IIR）**：按目标频带抑制宽带噪声或工频干扰。

## 2. 稳健异常值识别：MAD 与 Hampel 滤波器

传统的均值 $\mu$ 与标准差 $\sigma$ 崩溃点（Breakdown Point）为 $0\%$——单个无穷大毛刺就能把 $\mu$ 和 $\sigma$ 拉偏到任意值。工程上应使用崩溃点高达 $50\%$ 的滑动中位数与中位绝对偏差（MAD）：

$$m_k = \operatorname{median}\!\left(x_{k-W}, \dots, x_{k+W}\right), \qquad \text{MAD}_k = \operatorname{median}_{j \in [k-W, k+W]} \left|x_j - m_k\right|$$

对于高斯分布，尺度一致性估计为 $\hat{\sigma}_k = 1.4826 \cdot \text{MAD}_k$。Hampel 滤波器判定准则为：

$$\left|x_k - m_k\right| > n_\sigma \cdot \hat{\sigma}_k \quad (n_\sigma \in [3.0, 4.5])$$

当判定为局部毛刺时，将其替换为 $m_k$ 并记录清洗标志位（`cleaned_flag=1`）。在线实时场景下，需将对称窗口 $[k-W, k+W]$ 改为**单侧因果窗口** $[k-2W, k]$，以零未来延迟运行。需要注意：当信号处于阶跃跳变或高动态脉冲阶段，若局部常数导致 $\text{MAD}_k = 0$，必须引入最小噪声底噪 $\sigma_{\min}$ 防止将正常微小变化误判为异常。

## 3. 线性滤波：FIR、IIR 与零相位滤波（`filtfilt`）

| 滤波器类型 | 相位特性 | 阶数与算力 | 适用场景 |
| --- | --- | --- | --- |
| 线性相位 FIR | 严格恒定群延迟 | 阶数较高 | 离线批处理、多通道相位对齐 |
| 因果 IIR（Butterworth/Bessel） | 非线性相位失真 | 阶数低、延迟小 | 实时闭环控制与在线报警 |
| 双向零相位 IIR（`filtfilt`） | 零相位失真、幅频平方 | 仅限离线/分段批处理 | 离线故障回溯、波形峰值精确定位 |
| Savitzky-Golay 多项式滤波 | 保峰高与峰宽 | 局部多项式卷积 | 光滑曲线去噪与高阶求导 |

[Savitzky 与 Golay，1964](#/papers?kind=paper&target=pub-savitzky-golay-1964) 提出的局部最小二乘多项式平滑在保留窄峰幅值方面显著优于简单滑动平均，后者会严重削平冲击峰值。同时必须牢记：**`filtfilt` 使用了未来样本，严禁直接用于在线实时控制或实时告警的仿真评估**，否则会虚报检测延迟。

## 4. 可复现示例：先 Hampel 后滤波 vs 先滤波后去噪

```python
import numpy as np

def hampel_filter_causal(x: np.ndarray, window: int = 11, n_sigma: float = 3.5, sigma_floor: float = 1e-3):
    """因果 Hampel 滤波器：仅利用过去 window 个点抑制单点毛刺。"""
    y = x.astype(float).copy()
    flags = np.zeros(len(x), dtype=bool)
    for k in range(window, len(x)):
        seg = y[k - window : k + 1]
        med = np.median(seg)
        mad = np.median(np.abs(seg - med))
        sigma = max(1.4826 * mad, sigma_floor)
        if abs(y[k] - med) > n_sigma * sigma:
            y[k] = med
            flags[k] = True
    return y, flags

rng = np.random.default_rng(7)
t = np.linspace(0, 10, 500)
clean = 2.0 + 0.5 * np.sin(2 * np.pi * 0.4 * t)
noisy = clean + rng.normal(0, 0.05, size=len(t))
# 注入 4 个工业电磁毛刺
spike_idx = [80, 180, 310, 420]
noisy[spike_idx] += np.array([6.5, -5.8, 7.2, -6.0])

# 方案 A：直接 9 点移动平均（毛刺被扩散）
kernel = np.ones(9) / 9.0
ma_only = np.convolve(noisy, kernel, mode="same")
# 方案 B：先因果 Hampel 再移动平均
hampel_y, flags = hampel_filter_causal(noisy, window=11, n_sigma=3.5, sigma_floor=0.02)
hampel_then_ma = np.convolve(hampel_y, kernel, mode="same")

rmse_a = np.sqrt(np.mean((ma_only[15:-15] - clean[15:-15]) ** 2))
rmse_b = np.sqrt(np.mean((hampel_then_ma[15:-15] - clean[15:-15]) ** 2))
print(f"Spikes caught={flags.sum()}, RMSE(MA only)={rmse_a:.4f}, RMSE(Hampel+MA)={rmse_b:.4f}")
```

## 5. 适用边界与常见错误

1. **把真实设备冲击当成异常毛刺抹掉**：如冲压机合模瞬间、阀门启闭水锤或轴承早期剥落冲击，其物理特征本身就是短时尖峰。[Blázquez-García 等，2021](#/papers?kind=paper&target=pub-blazquez-ts-anomaly-review-2021) 指出，点异常与上下文异常必须结合物理机理区分；在冲压润滑与振动监测中，绝不能对高频冲击通道盲目施加短窗中值滤波。
2. **过度去趋势掩盖慢退化**：对轴承温升或过滤器压差做盲目高通去趋势，会把真正代表磨损与堵塞的缓慢上升趋势一起抹平。去趋势仅适用于需要提取高频周期/随机残差的环节，慢退化监控必须保留原始物理基线。
3. **未保留原始值与清洗审计**：任何清洗替换都应以派生列存储，保留原始测量流与清洗比例指标；若清洗比例短时间内从 $0.1\%$ 飙升至 $10\%$，本身就是传感器接线松动或供电异常的强烈预警。

## 相关文献与站内延伸

- [Pearson，2002：过程建模与辨识中的离群值分析](#/papers?kind=paper&target=pub-pearson-outliers-process-2002)
- [Savitzky 与 Golay，1964：局部最小二乘多项式平滑与微分](#/papers?kind=paper&target=pub-savitzky-golay-1964)
- [Blázquez-García 等，2021：时序数据异常与离群值检测综述](#/papers?kind=paper&target=pub-blazquez-ts-anomaly-review-2021)

继续学习：

- [[post:fft-stft-time-frequency-analysis|FFT、STFT 与时频域分析]]
- [[post:motion-trajectory-differentiation-vibration-features|运动轨迹微分、加速度与振动特征提取]]
- [[post:industrial-time-series-anomaly-detection-unsupervised|工业时序异常检测与无监督学习]]
