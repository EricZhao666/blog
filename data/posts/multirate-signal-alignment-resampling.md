# 多采样率信号对齐与数据重采样：抗混叠滤波、多相抽取插值与非均匀网格对齐

工业设备的多源数据天然存在显著的**采样率异构性**：轴承加速度计可能以 $10\,\text{kHz}$ 采样，伺服扭矩与编码器以 $1\,\text{kHz}$ 采样，液压压力传感器以 $20\,\text{Hz}$ 采样，而温度热电偶或 PLC 工艺状态则以 $1\,\text{Hz}$ 甚至事件触发方式上报。要将这些信号送入统一的多变量残差模型或过程诊断管线，必须经过严格的多采样率重采样与时间网格对齐。

如果直接用简单的"每隔 $M$ 点取一个点"做降采样，或对非均匀采样直接做高阶多项式插值，会引入严重的频谱混叠（Aliasing）与龙格振荡。本文结合经典多采样率信号处理理论与工业工程实践，给出可落地的重采样与对齐方法。

## 1. 抽取（Decimation）与抗混叠滤波

设原始离散信号 $x[n]$ 的采样率为 $f_s$，需要按整数倍 $M$ 降采样至 $f_s' = f_s / M$。若直接抽取 $y[m] = x[mM]$，其频谱满足：

$$Y(e^{j\omega}) = \frac{1}{M}\sum_{k=0}^{M-1} X\!\left(e^{j(\omega - 2\pi k)/M}\right)$$

当原始信号在 $|f| > f_s / (2M)$ 频段存在能量（如工业高频机械冲击、变频器开关谐波或电磁噪声）时，这些高频分量会折叠回低频基带，变成无法事后剥离的伪信号。

[Crochiere 与 Rabiner，1981](#/papers?kind=paper&target=pub-crochiere-rabiner-multirate-1981) 在经典多采样率综述中给出了标准两步抽取架构：

1. **前置抗混叠低通滤波**：使用截止频率 $\omega_c \le \pi / M$（工程上常取 $0.8 \cdot \pi/M$ 以留出过渡带）的线性相位 FIR 滤波器 $h[n]$ 对 $x[n]$ 滤波；
2. **多相结构（Polyphase）抽取**：将滤波与 $M$ 倍抽取合并，仅在输出采样时刻计算卷积，使计算量下降为原来的 $1/M$。

对于大倍率降采样（如 $10\,\text{kHz} \to 10\,\text{Hz}$，$M=1000$），单级 FIR 滤波器阶数会高达数千阶，工程上必须采用**多级级联抽取**（例如 $10 \times 10 \times 10$ 或 CIC + 半带滤波器 + 补偿 FIR），在保证阻带衰减（$\ge 60\text{--}80\,\text{dB}$）的同时将群延迟与算力降至最低。

## 2. 插值（Interpolation）与有理倍重采样

将低速信号按整数倍 $L$ 升采样至 $L f_s$ 时，先在相邻样本间插入 $L-1$ 个零值，再通过增益为 $L$、截止频率为 $\pi/L$ 的抗镜像低通滤波器平滑。若需要将采样率变换为有理倍数 $L/M$（例如 $48\,\text{kHz} \leftrightarrow 44.1\,\text{kHz}$ 或 $25\,\text{Hz} \to 10\,\text{Hz}$），应采用先 $L$ 倍插值、单级低通滤波（截止频率 $\min(\pi/L, \pi/M)$）、再 $M$ 倍抽取的结构。

需要特别区分**物理连续量**与**离散状态量**的重采样语义：

| 信号类型 | 推荐重采样 / 对齐方式 | 禁止操作 |
| --- | --- | --- |
| 振动/电流/高频压力（降采样） | 抗混叠 FIR + 抽取，或窗口 RMS/峰值聚合 | 直接隔点抽样（严重混叠） |
| 温度/慢变压力（升采样对齐） | 线性插值或保单调 PCHIP（分段三次埃尔米特） | 高阶多项式/自然样条（易过冲） |
| PLC 开关量/工况模式/报警位 | 零阶保持（ZOH / `ffill`，受最大过期时长限制） | 线性插值（产生无意义的 0.5 状态） |
| 累积量（能耗、流量计脉冲） | 区间差分对齐后再按时间占比分配 | 直接点采样丢弃脉冲 |

## 3. 非均匀时间戳与多源网格对齐

工业 OPC UA / MQTT 上报的数据往往采用"死区压缩（Report-by-Exception）"，导致时间戳非均匀。对齐到统一分析网格 $\{t_k = k\Delta t\}$ 时，必须同时处理**时间偏置、缺失上限与因果性**：

- **在线实时场景（严格因果）**：在时刻 $t_k$ 只能使用 $t \le t_k$ 的历史样本，不能向未来插值，否则会在离线回测中引入"未来信息泄漏（Look-ahead Leakage）"。
- **离线诊断场景（非因果允许）**：可使用双向线性插值或 PCHIP，但当相邻有效点间隔超过最大允许空洞 $\Delta t_{\max}$（如传感器断线 $30\,\text{s}$）时，必须显式保留 `NaN` 掩码，而不能强行拉直线填补。

```python
import numpy as np

def causal_asof_align(grid_t: np.ndarray, src_t: np.ndarray, src_y: np.ndarray, max_age: float) -> np.ndarray:
    """严格因果的前向最近邻对齐（带最大有效期限制，防止过期值污染）。"""
    out = np.full(len(grid_t), np.nan, dtype=float)
    idx = np.searchsorted(src_t, grid_t, side="right") - 1
    valid = idx >= 0
    ages = np.where(valid, grid_t - src_t[np.maximum(idx, 0)], np.inf)
    ok = valid & (ages <= max_age)
    out[ok] = src_y[idx[ok]]
    return out

def block_rms_downsample(x: np.ndarray, factor: int) -> np.ndarray:
    """高频振动信号降采样到低频诊断网格时，保留能量特征而非直接抽点。"""
    n_blocks = len(x) // factor
    trimmed = x[: n_blocks * factor].reshape(n_blocks, factor)
    return np.sqrt(np.mean(trimmed ** 2, axis=1))

# 合成演示：对比 100 Hz 高频正弦直接 10 倍抽样（混叠）与 RMS 能量保留
t_hi = np.arange(0, 2.0, 0.01)  # 100 Hz
sig_hi = np.sin(2 * np.pi * 43.0 * t_hi)  # 43 Hz > 10 Hz / 2 = 5 Hz (必然混叠)
aliased = sig_hi[::10]  # 折叠成伪 3 Hz 慢变信号
rms_10hz = block_rms_downsample(sig_hi, 10)
print(f"Direct decimate std={aliased.std():.3f}, RMS envelope mean={rms_10hz.mean():.3f}")
```

## 4. 适用边界与常见错误

1. **对高频振动直接低通降采样到 $1\,\text{Hz}$**：虽然消除了混叠，但也把原本承载故障信息的 $1\text{--}5\,\text{kHz}$ 冲击能量全部滤除。正确做法是在高频侧先提取 RMS、峭度、包络能量等特征，再将特征序列对齐到 $1\,\text{Hz}$ 过程网格。
2. **忽略滤波器群延迟（Group Delay）**：阶数为 $N$ 的对称 FIR 滤波器引入 $N / (2 f_s)$ 的恒定延迟；若不同通道采用了不同阶数的滤波与抽取链，未做群延迟补偿就会在多变量时滞分析中制造虚假的"因果先后"。
3. **无界前向填充（Unbounded `ffill`）**：传感器掉线数小时后仍沿用最后一个读数，会导致控制或诊断模型误判工况稳定。[Khaleghi 等，2013](#/papers?kind=paper&target=pub-khaleghi-multisensor-fusion-2013) 指出，多源对齐必须同步传递数据新鲜度与不确定性。

## 相关文献与站内延伸

- [Crochiere 与 Rabiner，1981：数字信号插值与抽取经典综述](#/papers?kind=paper&target=pub-crochiere-rabiner-multirate-1981)
- [Khaleghi 等，2013：多传感器数据融合综述](#/papers?kind=paper&target=pub-khaleghi-multisensor-fusion-2013)

继续学习：

- [[post:industrial-timeseries-acquisition-time-sync|工业时序数据采集架构与时间同步]]
- [[post:industrial-signal-preprocessing-filtering-outliers|工业信号预处理、滤波与异常值识别]]
- [[post:multivariate-timeseries-correlation-lag-analysis|多变量时序相关性与时滞分析]]
