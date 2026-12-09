设备维护有三种模式：坏了再修（事后）、按日历换（定期）、按状态修（预测性）。预测性维护的目标是在故障发生前以最小代价干预，它由两部分组成：诊断（现在是什么状态）与预测（还能用多久）。本篇从振动信号出发解释这两个问题。

## 故障诊断：特征频率

滚动轴承的局部缺陷会在振动频谱中产生特征频率，它们由轴承几何与转速决定：

```text
BPFO = n/2 * (1 - d/D * cos(alpha)) * f_r      外圈
BPFI = n/2 * (1 + d/D * cos(alpha)) * f_r      内圈
BSF  = D/(2d) * (1 - (d/D * cos(alpha))^2) * f_r   滚动体
FTF  = 1/2 * (1 - d/D * cos(alpha)) * f_r      保持架
```

其中 `n` 为滚动体数，`d` 为滚动体直径，`D` 为节圆直径，`alpha` 为接触角，`f_r` 为轴转频。诊断的流程是：采样 → 去趋势 → 频谱或包络谱 → 与特征频率比对 → 判定故障部位。

## 剩余寿命预测

剩余寿命（RUL）预测在健康指标基础上建立退化模型：

```text
健康指标 HI(t)   : RMS、峭度、频带能量比或模型输出的异常得分
退化模型         : HI(t) = HI(0) + k * t^p + noise        （经验退化曲线）
RUL(t) = t_fail - t，其中 t_fail 为 HI 首次超过阈值的时刻
误差指标         : score = sum(exp(-d_i/13) - 1) 或 RMSE，d_i = RUL_pred - RUL_true
```

[Saxena 2008](#/papers?kind=paper&target=pub-saxena-cmapss-2008) 构建的 C-MAPSS 涡扇发动机仿真数据是 RUL 预测最常用的公开基准；[Lee 2014](#/papers?kind=paper&target=pub-lee-phm-rotary-2014) 系统综述了旋转机械 PHM 的方法与流程；[Lei 2018](#/papers?kind=paper&target=pub-lei-rul-review-2018) 从数据采集到 RUL 预测做了更完整的梳理。

## 用 Python 计算健康指标与特征频率

```python
import math
import numpy as np

def bearing_freqs(n, d, D, alpha_deg, rpm):
    c = math.cos(math.radians(alpha_deg))
    fr = rpm / 60.0
    return {'BPFO': n / 2 * (1 - d / D * c) * fr,
            'BPFI': n / 2 * (1 + d / D * c) * fr,
            'BSF': D / (2 * d) * (1 - (d / D * c) ** 2) * fr,
            'FTF': 0.5 * (1 - d / D * c) * fr}

def health(x):
    x = x - x.mean()
    rms = math.sqrt((x ** 2).mean())
    kurt = ((x - x.mean()) ** 4).mean() / (x.std() ** 4 + 1e-12)
    return rms, kurt

print(bearing_freqs(n=9, d=7.94, D=39.04, alpha_deg=0, rpm=1800))   # 示例轴承参数
rng = np.random.default_rng(0)
print('healthy', health(rng.normal(size=4096)))
print('worn   ', health(np.r_[rng.normal(size=4000), rng.normal(loc=6, size=96)]))   # 周期性冲击
```

加入周期性冲击后峭度显著上升而 RMS 变化较小，这正是为什么峭度对早期局部缺陷更敏感。

## 工程限制与故障模式

- **变工况**：转速与负载变化会移动特征频率，需要阶次分析或转速跟踪。
- **传感器安装**：加速度计安装位置与耦合方式会改变频谱，换传感器必须重新建立基线。
- **数据不平衡**：故障样本远少于正常样本，评估必须用召回率与误报率，而不是准确率。
- **阈值依赖经验**：退化模型的失效阈值往往来自历史事故，没有事故就没有标签。

## 方法对比

| 方法 | 需要故障样本 | 可解释性 | 适用 |
| --- | --- | --- | --- |
| 特征频率与包络分析 | 否 | 高 | 轴承、齿轮等旋转机械 |
| 统计指标与控制图 | 否 | 中 | 通用趋势监控 |
| 监督回归预测 RUL | 是 | 低 | 有退化标签的部件 |
| 相似度与健康管理 | 少量 | 中 | 多机组运行数据 |

## 与 R1–R5 的关联

- 站内 [卡尔曼滤波实验室](#/lab/kalman-filter)给出了退化状态估计的基础工具。
- [[post:industrial-digital-twin-discrete-event-simulation|工业数字孪生与离散事件仿真]]把预测结果接到产线仿真。
- [[post:robot-testing-rosbag2-diagnostics|机器人系统测试与诊断]]是软件侧的健康管理对照。

## 小结

诊断回答"哪里坏了"，预测回答"还能用多久"；前者依赖特征频率与包络分析，后者依赖退化模型与阈值，两者都必须在变工况下验证。
