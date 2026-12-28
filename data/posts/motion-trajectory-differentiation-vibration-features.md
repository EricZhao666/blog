# 运动轨迹微分、加速度与振动特征提取：Savitzky-Golay、卡尔曼跟踪微分与冲击特征

在伺服驱动、冲压曲柄滑块与工业机械臂诊断中，编码器通常只直接输出位置 $q[k]$，而机械冲击、摩擦力跃变与结构谐振往往直接体现在**速度 $\dot{q}$、加速度 $\ddot{q}$ 甚至加加速度（Jerk）$\dddot{q}$** 中。同时，加速度计采集的振动波形需要提炼为对工况变化稳健的特征量，才能输入后续的异常检测与健康评估管线。

数值微分是一个典型的**高频噪声放大器**。本文系统分析有限差分噪声放大的数学本质，对比 Savitzky-Golay 局部多项式微分与状态空间卡尔曼跟踪微分器，并给出工业振动时域/频域特征提取的工程准则。

## 1. 为什么直接有限差分会灾难性放大噪声？

设位置测量为 $y[k] = q(k\Delta t) + \varepsilon[k]$，其中 $\varepsilon[k] \sim \mathcal{N}(0, \sigma_q^2)$ 为独立编码器量化与电子噪声。一阶后向差分与二阶中心差分的噪声方差分别为：

$$\operatorname{Var}\!\left(\frac{y[k] - y[k-1]}{\Delta t}\right) = \frac{2\sigma_q^2}{\Delta t^2}, \qquad \operatorname{Var}\!\left(\frac{y[k+1] - 2y[k] + y[k-1]}{\Delta t^2}\right) = \frac{6\sigma_q^2}{\Delta t^4}$$

当采样周期 $\Delta t = 1\,\text{ms}$（$f_s = 1\,\text{kHz}$）且编码器噪声仅 $\sigma_q = 10^{-4}\,\text{rad}$ 时，直接二阶差分得到的加速度噪声标准差高达 $\sqrt{6} \times 10^{-4} / 10^{-6} \approx 245\,\text{rad/s}^2$，完全淹没真实机械加速度信号！采样率越高、$\Delta t$ 越小，未滤波差分的噪声放大越剧烈。

## 2. Savitzky-Golay 多项式微分 vs 状态空间跟踪微分

### 2.1 Savitzky-Golay（SG）局部多项式微分（离线/短延迟批处理）
[Savitzky 与 Golay，1964](#/papers?kind=paper&target=pub-savitzky-golay-1964) 在长度为 $2M+1$ 的滑动窗内用 $p$ 阶多项式 $P(u) = \sum_{j=0}^{p} c_j u^j$（$u \in [-M, M]$）做最小二乘拟合，窗口中心处的 $r$ 阶导数直接由解析系数 $r! \cdot c_r / \Delta t^r$ 给出。由于多项式基固定，SG 微分等价于一组预先算好的 FIR 卷积核，具有**零相位失真、保峰高**的优点，特别适合离线轨迹诊断与 Jerk 评估。

### 2.2 卡尔曼 / 无迹卡尔曼跟踪微分（在线实时因果）
对于闭环控制或在线报警，对称 SG 窗会引入 $M\Delta t$ 的纯延迟。此时可建立三阶恒加速度（CA）或恒加加速度（CJ）状态空间模型 $\mathbf{x}_k = [q_k, \dot{q}_k, \ddot{q}_k]^T$：

$$\mathbf{x}_{k+1} = \begin{bmatrix} 1 & \Delta t & \frac{1}{2}\Delta t^2 \\ 0 & 1 & \Delta t \\ 0 & 0 & 1 \end{bmatrix}\mathbf{x}_k + \mathbf{w}_k, \qquad y_k = \begin{bmatrix} 1 & 0 & 0 \end{bmatrix}\mathbf{x}_k + v_k$$

通过调节过程噪声方差 $q_a$ 与观测噪声方差 $R = \sigma_q^2$ 的比值，卡尔曼滤波器可自适应平衡平滑度与相位滞后；若系统存在非线性运动学映射（如曲柄连杆位移到角速度换算），则可采用 [Wan 与 van der Merwe，2000](#/papers?kind=paper&target=pub-wan-vandermerwe-ukf-2000) 提出的无迹卡尔曼滤波（UKF）直接传递 Sigma 点分布。

## 3. 工业振动特征提取：无量纲冲击指标与频带能量

从振动加速度序列 $a[n]$ 提取特征时，需同时覆盖**能量水平（有量纲）**与**冲击形态（无量纲，对转速/负载幅值变化相对不敏感）**：

- **有效值（RMS）**：$a_{\text{rms}} = \sqrt{\frac{1}{N}\sum_{n=1}^{N} a[n]^2}$，反映宽带总体振动烈度；
- **峰值因子（Crest Factor）**：$CF = \frac{\max |a[n]|}{a_{\text{rms}}}$，对早期局部冲击敏感，但故障发展到中后期 RMS 抬升后反而可能回落；
- **峭度（Kurtosis）**：$K = \frac{\frac{1}{N}\sum (a[n]-\bar{a})^4}{\left(\frac{1}{N}\sum (a[n]-\bar{a})^2\right)^2}$，高斯白噪声理论值为 $3$，周期性微弱冲击会显著推高 $K$；
- **分频带能量比**：结合 [Allen 与 Rabiner，1977](#/papers?kind=paper&target=pub-allen-rabiner-stft-1977) 的 STFT/Welch 频谱，将低频不平衡带（$1\times\text{--}3\times f_r$）、中频啮合带与高频共振冲击带分别积分。

## 4. 可复现示例：有限差分 vs SG 微分 vs 卡尔曼加速度估计

```python
import numpy as np

def sg_derivative_kernel(half_win: int, poly_order: int, deriv: int, dt: float) -> np.ndarray:
    """生成 Savitzky-Golay 中心微分卷积核（纯 NumPy）。"""
    u = np.arange(-half_win, half_win + 1, dtype=float)
    V = np.vander(u, N=poly_order + 1, increasing=True)
    pinv = np.linalg.pinv(V)
    fact = float(np.math.factorial(deriv)) if hasattr(np, "math") else float(__import__("math").factorial(deriv))
    return pinv[deriv] * fact / (dt ** deriv)

def kalman_ca_accel(y: np.ndarray, dt: float, r_var: float, q_jerk: float) -> np.ndarray:
    """恒加速度卡尔曼跟踪微分器（严格因果）。"""
    F = np.array([[1.0, dt, 0.5 * dt * dt], [0.0, 1.0, dt], [0.0, 0.0, 1.0]])
    G = np.array([[dt ** 3 / 6.0], [dt ** 2 / 2.0], [dt]])
    Q = (G @ G.T) * q_jerk
    H = np.array([[1.0, 0.0, 0.0]])
    x = np.array([[y[0]], [0.0], [0.0]])
    P = np.eye(3) * 10.0
    acc_est = np.zeros(len(y))
    for k in range(len(y)):
        x = F @ x
        P = F @ P @ F.T + Q
        S = (H @ P @ H.T)[0, 0] + r_var
        K = (P @ H.T) / S
        x = x + K * (y[k] - (H @ x)[0, 0])
        P = (np.eye(3) - K @ H) @ P
        acc_est[k] = x[2, 0]
    return acc_est

rng = np.random.default_rng(11)
dt = 0.002  # 500 Hz
t = np.arange(0, 2.0, dt)
q_true = 0.5 * np.sin(2 * np.pi * 1.5 * t)
a_true = -0.5 * (2 * np.pi * 1.5) ** 2 * np.sin(2 * np.pi * 1.5 * t)
q_meas = q_true + rng.normal(0.0, 2e-4, len(t))

a_fd = np.diff(q_meas, n=2) / (dt ** 2)
k_sg = sg_derivative_kernel(half_win=15, poly_order=3, deriv=2, dt=dt)
a_sg = np.convolve(q_meas, k_sg[::-1], mode="same")
a_kf = kalman_ca_accel(q_meas, dt=dt, r_var=(2e-4) ** 2, q_jerk=8e4)

sl = slice(30, -30)
print(f"RMSE FiniteDiff={np.sqrt(np.mean((a_fd[29:-29]-a_true[sl])**2)):.2f}, "
      f"SG={np.sqrt(np.mean((a_sg[sl]-a_true[sl])**2)):.2f}, "
      f"Kalman={np.sqrt(np.mean((a_kf[sl]-a_true[sl])**2)):.2f} rad/s^2")
```

## 5. 适用边界与常见错误

1. **忽略峭度与峰值因子的"非单调反转"**：轴承或齿轮在早期点蚀阶段峭度可达 $8\text{--}15$，但进入严重剥落后冲击连成宽带噪声，峭度反而跌回 $3\text{--}4$。因此**峭度绝不能单独作为停机联锁判据**，必须与 RMS 联合判断。
2. **SG 窗长过大削平真实急停冲击**：多项式阶数固定时，窗口越宽等效低通截止频率越低；对冲压机下死点冲击信号，必须校验 SG 等效 $-3\,\text{dB}$ 带宽高于目标冲击频带。
3. **卡尔曼 $Q/R$ 失配引发严重滞后**：过程噪声 $Q$ 设得过小会使跟踪微分器在换向加减速段滞后数十毫秒，产生虚假的残差尖峰。

## 相关文献与站内延伸

- [Savitzky 与 Golay，1964：局部最小二乘多项式平滑与微分](#/papers?kind=paper&target=pub-savitzky-golay-1964)
- [Wan 与 van der Merwe，2000：无迹卡尔曼滤波（UKF）非线性状态估计](#/papers?kind=paper&target=pub-wan-vandermerwe-ukf-2000)
- [Allen 与 Rabiner，1977：短时傅里叶分析与综合](#/papers?kind=paper&target=pub-allen-rabiner-stft-1977)

继续学习：

- [[post:fft-stft-time-frequency-analysis|FFT、STFT 与时频域分析]]
- [[post:industrial-steady-state-detection-regime-segmentation|工业过程稳态识别与工况分割]]
- [[post:robot-vibration-analysis-input-shaping|机器人结构振动分析与抑制]]
