# FFT、STFT 与时频域分析：窗函数泄漏、海森堡权衡与同步压缩谱

工业信号分析的第一步往往是把时域波形变换到频域，以识别电机转频、齿轮啮合频率、液压泵脉动或结构共振峰。然而，离散傅里叶变换（FFT）隐含两个在真实产线中频繁被违背的前提：**信号在观测窗口内平稳**，且**各频率分量恰好包含整数个周期**。一旦出现非整周期截断或转速/负载随时间变化，单纯的全局 FFT 就会产生频谱泄漏（Spectral Leakage）与频率涂抹。

本文与 [[post:rotating-machinery-vibration-envelope-order-analysis|旋转机械振动分析、包络谱与阶次故障识别]] 形成互补，从通用时频分析基础出发，系统推导窗函数与泄漏、短时傅里叶变换（STFT）的海森堡测不准权衡，以及面向非平稳调频信号的同步压缩变换（SST）。

## 1. FFT、频谱泄漏与窗函数选择

对长度为 $N$、采样率为 $f_s$ 的有限长序列 $x[n]$ 做 DFT，等价于对无限长信号乘以矩形窗 $w[n]$ 后再做连续频谱的离散采样：

$$X[k] = \sum_{n=0}^{N-1} x[n]\,w[n]\,e^{-j 2\pi k n / N}, \qquad \Delta f = \frac{f_s}{N}$$

时域乘窗对应频域与窗函数频谱 $W(\omega)$ 做卷积。当真实信号频率 $f_0$ 未落在离散频点 $k \Delta f$ 上时，矩形窗较高的第一旁瓣（$-13\,\text{dB}$）会将主峰能量大量泄漏到邻近频段，淹没附近的微弱故障边带（栅栏效应与泄漏）。

工程中需根据**频率分辨率（主瓣宽度）**与**幅值/动态范围精度（旁瓣衰减）**选择窗函数：

| 窗函数 | 主瓣宽度（bin） | 第一旁瓣衰减 | 典型工程用途 |
| --- | --- | --- | --- |
| Rectangular（矩形窗） | $2$ | $-13\,\text{dB}$ | 仅限严格整周期同步采样或短时瞬态冲击 |
| Hann（汉宁窗） | $4$ | $-31.5\,\text{dB}$ | 工业通用频谱与 Welch PSD 估计首选 |
| Blackman-Harris | $8$ | $-92\,\text{dB}$ | 强主频旁提取极微弱谐波/边带 |
| Flat-Top（平顶窗） | $9+$ | $-93\,\text{dB}$ | 高精度单频幅值标定（扇形误差 $<0.01\,\text{dB}$） |

使用窗函数后，必须按**相干增益** $CG = \frac{1}{N}\sum w[n]$ 校正正弦幅值，或按**等效噪声带宽** $ENBW = N \frac{\sum w[n]^2}{(\sum w[n])^2}$ 校正功率谱密度（PSD），否则不同窗函数下的幅值不可比。

## 2. 短时傅里叶变换（STFT）与海森堡权衡

对于启停升降速、变节拍冲压或变负载切削等非平稳过程，需要同时观测频率随时间的演化。[Allen 与 Rabiner，1977](#/papers?kind=paper&target=pub-allen-rabiner-stft-1977) 系统建立了 STFT 分析与综合的统一框架：

$$X(m, k) = \sum_{n=0}^{N_w - 1} x[mH + n]\,w[n]\,e^{-j 2\pi k n / N_w}$$

其中 $N_w$ 为窗长，$H$ 为帧移（通常取 $50\%\text{--}75\%$ 重叠，即 $H = N_w/2$ 或 $N_w/4$）。STFT 的核心局限来自**时间-频率海森堡测不准原理**：

$$\sigma_t \cdot \sigma_f \ge \frac{1}{4\pi}$$

- 增大窗长 $N_w$ 可提高频率分辨率 $\Delta f = f_s / N_w$，但时间分辨率变差，短时冲击被横向拖宽；
- 缩短窗长 $N_w$ 可精确定位瞬态事件时刻，但频率分辨率变粗，邻近谐波混叠在一起。

因此，STFT 无法在同一张谱图上同时以极高精度刻画"低频慢漂移"与"高频毫秒级冲击"。

## 3. 同步压缩变换（Synchrosqueezing）与瞬时频率锐化

为突破线性时频表示的模糊极限，[Daubechies、Lu 与 Wu，2011](#/papers?kind=paper&target=pub-daubechies-synchrosqueezed-2011) 提出了**同步压缩小波变换（SST）**（后来亦推广至基于 STFT 的 FSST）。其核心思想是对时频系数 $W_x(a, b)$ 沿时间求相位导数，估计局部瞬时频率：

$$\hat{\omega}(a, b) = \frac{1}{2\pi j \, W_x(a, b)} \frac{\partial W_x(a, b)}{\partial b} \quad (W_x(a, b) \neq 0)$$

随后仅沿**频率方向**将扩散在尺度带内的能量重新聚集（Squeeze）到瞬时频率 $\hat{\omega}$ 所在的精细频率格点上。与传统重排谱不同，同步压缩保持了**可逆重构性**，特别适合提取变转速机械的时变谐波轨迹。

## 4. 可复现示例：Chirp 变转速信号的窗长权衡与 Welch PSD

```python
import numpy as np

def stft_magnitude(x: np.ndarray, fs: float, n_win: int, hop: int):
    """纯 NumPy STFT 幅值谱计算（Hann 窗 + 相干增益归一化）。"""
    win = np.hanning(n_win)
    cg = win.mean()
    n_frames = 1 + (len(x) - n_win) // hop
    freqs = np.fft.rfftfreq(n_win, d=1.0 / fs)
    spec = np.empty((len(freqs), n_frames), dtype=float)
    for m in range(n_frames):
        seg = x[m * hop : m * hop + n_win] * win
        spec[:, m] = (2.0 / (n_win * cg)) * np.abs(np.fft.rfft(seg))
    times = (np.arange(n_frames) * hop + n_win / 2) / fs
    return times, freqs, spec

fs = 1000.0
t = np.arange(0, 4.0, 1.0 / fs)
# 线性扫频信号 40 Hz -> 140 Hz（模拟电机加速）+ 2.0s 处短时 260 Hz 冲击
chirp = 1.0 * np.sin(2 * np.pi * (40.0 * t + 12.5 * t ** 2))
burst = 0.8 * np.exp(-((t - 2.0) / 0.015) ** 2) * np.sin(2 * np.pi * 260.0 * t)
sig = chirp + burst

for n_win in (64, 512):
    times, freqs, spec = stft_magnitude(sig, fs, n_win=n_win, hop=n_win // 4)
    df = fs / n_win
    dt_win = n_win / fs * 1000
    peak_at_2s = freqs[np.argmax(spec[:, np.argmin(np.abs(times - 2.0))])]
    print(f"n_win={n_win:3d} | dt={dt_win:5.1f} ms | df={df:5.2f} Hz | dominant@2.0s={peak_at_2s:.1f} Hz")
```

## 5. 适用边界与常见错误

1. **补零（Zero-Padding）误当成提高真实频率分辨率**：对 $N=256$ 的短序列补零到 $4096$ 点再做 FFT，仅是在频域做了更密的 sinc 插值，视觉上更光滑，但**无法分辨间距小于 $f_s / N$ 的两个真实邻近频率**。真正提高频率分辨率只能增加有效观测时长 $T = N / f_s$。
2. **未去直流（DC）直接加窗做 FFT**：含有大直流偏置（如 $20\,\text{bar}$ 静态油压叠加 $0.2\,\text{bar}$ 脉动）的信号直接加窗，直流分量的旁瓣会严重污染低频段；必须先减去窗口均值或做去趋势。
3. **高噪声下盲用同步压缩**：同步压缩依赖局部相位导数，当信噪比过低（$\text{SNR} < 0\,\text{dB}$）时，相位估计方差急剧放大，能量聚集反而发散；低信噪比下应优先采用 Welch 平均功率谱或先做带通预滤。

## 相关文献与站内延伸

- [Allen 与 Rabiner，1977：短时傅里叶分析与综合的统一框架](#/papers?kind=paper&target=pub-allen-rabiner-stft-1977)
- [Daubechies、Lu 与 Wu，2011：同步压缩小波变换（SST）](#/papers?kind=paper&target=pub-daubechies-synchrosqueezed-2011)

继续学习：

- [[post:motion-trajectory-differentiation-vibration-features|运动轨迹微分、加速度与振动特征提取]]
- [[post:rotating-machinery-vibration-envelope-order-analysis|旋转机械振动分析、包络谱与阶次故障识别]]
- [[post:industrial-signal-preprocessing-filtering-outliers|工业信号预处理、滤波与异常值识别]]
