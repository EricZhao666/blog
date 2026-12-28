# 工业过程稳态识别与工况分割：R 统计量、滑动方差比与多变量工况聚类

工业设备很少永远停留在单一额定工况下。冲压机有待机、低速试模、额定连续冲压、高速冲压与停机冷却；化工与热工过程有冷态启机、变负荷爬坡、稳定运行与清洗切换。如果把所有时刻混在一起计算均值、协方差或训练异常检测模型，**正常的工况切换与启停瞬态就会成为最大的误报来源**。

本文承接 [[post:multi-condition-equipment-health-assessment-baseline|多工况设备健康评估与条件基线建模]]，系统推导在线稳态识别的经典 $R$-统计量方法、多变量工况分割策略，以及工况边界缓冲的工程实现。

## 1. 为什么先做稳态识别与工况分割？

许多工业物理关系（如静态热平衡、稳态压差-流量特性、效率曲线）只在**准稳态（Quasi-Steady State）**下成立。在转速阶跃或冷启动温升阶段，热容与流体容积效应会导致输入与输出之间出现显著动态滞后：

- 若在瞬态段强行评估静态基线，误报率（FAR）常飙升至 $20\%\text{--}50\%$；
- 反之，若为了压低瞬态误报而粗暴放宽全局阈值，稳态下的早期微弱故障（如过滤器缓慢堵塞、轻微泄漏）又会被彻底漏报。

[Qin，2012](#/papers?kind=paper&target=pub-qin-process-monitoring-survey-2012) 与 [Ge、Song 与 Gao，2013](#/papers?kind=paper&target=pub-ge-databased-monitoring-2013) 在多变量过程监控综述中均指出，多模态/多工况分割是工业数据驱动诊断从实验室走向产线的首要前置步骤。

## 2. 在线稳态识别：Cao-Rhinehart $R$-统计量

传统滑动窗口回归斜率检验需要缓存长窗口并手工设定阈值，对噪声方差变化敏感。[Cao 与 Rhinehart，1995](#/papers?kind=paper&target=pub-cao-rhinehart-steady-state-1995) 提出了计算极简且对绝对噪声幅值尺度不变的**滤波方差比（$R$-Statistic）**方法。

对单变量过程信号 $x_k$，递推计算三个指数加权平滑量（滤波因子 $\lambda_1, \lambda_2, \lambda_3 \in (0, 1)$）：

1. 滤波均值：$x_{f,k} = \lambda_1 x_k + (1 - \lambda_1) x_{f,k-1}$；
2. 均方偏差估计（反映趋势 + 噪声）：$v_{f,k}^2 = \lambda_2 (x_k - x_{f,k-1})^2 + (1 - \lambda_2) v_{f,k-1}^2$；
3. 相邻一阶差分均方估计（主要反映高频噪声）：$\delta_{f,k}^2 = \lambda_3 (x_k - x_{k-1})^2 + (1 - \lambda_3) \delta_{f,k-1}^2$。

定义 $R$-统计量：

$$R_k = \frac{(2 - \lambda_1)\, v_{f,k}^2}{\delta_{f,k}^2}$$

- 当过程处于**纯稳态**（无趋势，仅独立同分布白噪声）时，分子与分母均为真实方差 $\sigma^2$ 的无偏比例估计，$R_k$ 在 $1.0$ 附近波动；
- 当过程处于**爬坡、阶跃或慢漂移瞬态**时，$(x_k - x_{f,k-1})^2$ 显著大于相邻差分 $(x_k - x_{k-1})^2$，$R_k$ 会迅速跃升远大于 $1$（如 $R_k > R_{\text{crit}} \approx 2.0\text{--}3.0$）。

该方法仅需 $O(1)$ 内存与常数次浮点运算，非常适合部署在 PLC、边缘网关或高频流式作业中。

## 3. 多变量工况分割：物理状态机 + 聚类协同

在多传感器系统中，单变量稳态不足以界定工况。工程上推荐采用**两级混合分割**：

1. **一级物理状态机（硬边界）**：依据主驱动/控制变量（如曲轴转速 `rpm`、主电机电流、阀门开度或 PLC 工艺段号）划分明确模式（`STOP` / `IDLE` / `LOW` / `NOMINAL` / `HIGH`），并引入**迟滞带（Hysteresis）**与**最小驻留时长（Min Dwell Time）**防止边界抖动；
2. **二级无监督细分子工况**：在连续运行模式内，对核心工况自变量（注意：**仅使用驱动/设定类工况变量，严禁把被监测的故障响应变量如轴承温升、过滤压差混入聚类特征**）使用 GMM 或 K-Means 划分局部工况簇，为每个簇分别拟合条件基线。

## 4. 可复现示例：Cao-Rhinehart $R$-统计量稳态检测

```python
import numpy as np

def cao_rhinehart_r_stat(x: np.ndarray, l1: float = 0.2, l2: float = 0.1, l3: float = 0.1) -> np.ndarray:
    """递推计算 Cao-Rhinehart (1995) R-统计量。"""
    n = len(x)
    r_vals = np.ones(n, dtype=float)
    xf = x[0]
    vf2 = 1e-4
    df2 = 1e-4
    for k in range(1, n):
        vf2 = l2 * ((x[k] - xf) ** 2) + (1.0 - l2) * vf2
        xf = l1 * x[k] + (1.0 - l1) * xf
        df2 = l3 * ((x[k] - x[k - 1]) ** 2) + (1.0 - l3) * df2
        r_vals[k] = (2.0 - l1) * vf2 / max(df2, 1e-9)
    return r_vals

rng = np.random.default_rng(21)
# 0-120s 稳态 50 rpm -> 120-200s 爬坡到 100 rpm -> 200-350s 稳态 100 rpm
t = np.arange(350)
rpm_true = np.where(t < 120, 50.0, np.where(t < 200, 50.0 + 50.0 * (t - 120) / 80.0, 100.0))
rpm_meas = rpm_true + rng.normal(0.0, 0.35, len(t))

r_stat = cao_rhinehart_r_stat(rpm_meas)
is_steady = r_stat < 2.2
print(f"Steady ratio [20..115]={is_steady[20:115].mean():.2f}, "
      f"Ramp [130..195]={is_steady[130:195].mean():.2f}, "
      f"Steady [230..345]={is_steady[230:345].mean():.2f}")
```

## 5. 适用边界与常见错误

1. **强自相关采样破坏 $R$-统计量假设**：如果传感器采样率远高于过程带宽（或信号先经过了重度低通滤波），相邻差分 $(x_k - x_{k-1})^2$ 会被极度压小，导致 $R_k$ 即使在稳态下也远大于 $1$。解决方法是对 $R$-统计量计算前先降采样至过程时间常数的合理比例，或以步长 $d$ 差分 $(x_k - x_{k-d})^2$ 替代一阶差分。
2. **把故障响应变量放进工况聚类**：若把轴承温度或过滤器压差也作为聚类特征，设备发生堵塞后会被模型"自动归类为一个新正常工况"，从而彻底屏蔽报警！工况特征必须严格限定于外生设定/负载变量。
3. **缺少切换过渡期隔离（Blanking / Transient Guard）**：刚完成工况切换的 $10\text{--}30\,\text{s}$ 内，热/液动态尚未平衡，稳态模型应暂停触发硬告警或切换至动态观测器模式。

## 相关文献与站内延伸

- [Cao 与 Rhinehart，1995：在线稳态识别的 R-统计量高效算法](#/papers?kind=paper&target=pub-cao-rhinehart-steady-state-1995)
- [Qin，2012：数据驱动工业过程监控与诊断综述](#/papers?kind=paper&target=pub-qin-process-monitoring-survey-2012)
- [Ge、Song 与 Gao，2013：基于数据的工业过程监控近期进展综述](#/papers?kind=paper&target=pub-ge-databased-monitoring-2013)

继续学习：

- [[post:changepoint-detection-process-drift-analysis|变化点检测与过程漂移识别]]
- [[post:multi-condition-equipment-health-assessment-baseline|多工况设备健康评估与条件基线建模]]
- [[post:stamping-press-lubrication-multivariate-diagnosis-case|综合工程案例：冲压机润滑系统多变量时序诊断]]
