# 工业时序数据采集架构与时间同步：PTP/NTP 时钟对齐、边缘缓冲与断点续传

在工业现场，决定后续诊断、控制与预测上限的往往不是算法复杂度，而是底层时序数据采集链路的**时间确定性**与**数据完整性**。当 PLC 周期扫描（$1\text{--}10\,\text{ms}$）、高频振动采集卡（$10\text{--}51.2\,\text{kHz}$）、温压仪表（$0.5\text{--}2\,\text{Hz}$）与 MES 生产事件共用一套分析平台时，只要边缘节点时钟漂移几十毫秒或网络抖动引发乱序补传，多变量相关性、时滞估计与故障根因定位就会系统性失真。

本文承接 [[post:industrial-protocols-it-ot-convergence|工业协议与 IT/OT 融合]] 与 [[post:multi-sensor-condition-monitoring-health-features|多传感器状态监测与健康特征工程]]，系统梳理工业时序采集的分层架构、NTP/PTP 时间同步数学模型、边缘环形缓冲与断点续传机制。

## 1. 工业时序采集的三层分层架构

面向连续运行产线的采集链路通常划分为三层，每一层承担不同的实时性与持久性职责：

| 层级 | 典型采样率 | 核心职责 | 关键约束 |
| --- | --- | --- | --- |
| 现场感知与 PLC 层 | $100\,\text{Hz}\text{--}51.2\,\text{kHz}$ | 硬件采样、DMA 搬运、周期扫描 | 确定性抖动、抗电磁干扰 |
| 边缘网关与缓冲层 | $1\,\text{Hz}\text{--}10\,\text{kHz}$ | 协议解析、本地落盘、时间打标 | 断网不丢数、有界内存 |
| 平台汇聚与存储层 | 聚合流 / 批量写 | 乱序重排、写放大控制、冷热分层 | 高吞吐、幂等去重 |

工程中最容易被忽视的区分是**事件时间（Event Time）**与**摄入时间（Ingestion Time）**。[Akidau 等，2015](#/papers?kind=paper&target=pub-akidau-dataflow-2015) 在 Dataflow 模型中指出，分布式与断网补传场景下，数据到达服务器的时刻必然滞后于物理测量时刻；若采集网关不保留源端单调时钟或硬件时间戳，而在云端以到达时刻覆盖，网络恢复后的批量补传会在时序库中制造虚假的"瞬时阶跃"。

## 2. 时钟偏移、频率漂移与 NTP/PTP 同步原理

设参考主时钟（Grandmaster）的真实物理时间为 $t$，某边缘采集节点的本地时钟读数为 $C(t)$。在短时间窗内，晶振偏差可建模为线性仿射模型：

$$C(t) = (1 + \rho)\,t + \theta_0 + \eta(t)$$

其中：
- $\theta_0$ 为初始时钟偏移（Clock Offset，单位 $\text{s}$）；
- $\rho$ 为相对频率漂移（Clock Skew，普通工业晶振典型值 $\pm 20\text{--}50\,\text{ppm}$，即每天可能漂移 $1.7\text{--}4.3\,\text{s}$）；
- $\eta(t)$ 为温度变化引起的非线性随机游走。

[Mills，1991](#/papers?kind=paper&target=pub-mills-ntp-1991) 提出的 NTP 通过四时间戳往返报文（$t_1$ 客户端发、$t_2$ 服务端收、$t_3$ 服务端发、$t_4$ 客户端收）估计往返延迟 $\delta$ 与时钟偏移 $\hat{\theta}$：

$$\delta = (t_4 - t_1) - (t_3 - t_2), \qquad \hat{\theta} = \frac{(t_2 - t_1) + (t_3 - t_4)}{2}$$

当上下行网络路径不对称（$\delta_{\text{up}} \neq \delta_{\text{down}}$）时，偏移估计存在不可消除的系统误差 $\Delta\theta = \frac{\delta_{\text{up}} - \delta_{\text{down}}}{2}$。因此在需要亚毫秒级对齐的运动控制、伺服同步或高频振动融合场景，必须采用 **IEEE 1588 PTP（硬件时间戳）**，由支持 PTP 的交换机（Transparent Clock / Boundary Clock）在 MAC 层记录驻留时间，将同步精度从 NTP 的 $1\text{--}20\,\text{ms}$ 收敛至 $<1\,\mu\text{s}$。

## 3. 边缘缓冲、断点续传与幂等写入

工业现场的网络中断、交换机重启或上游时序库维护属于常态，边缘采集器必须按"先本地持久、后异步上报"原则设计：

1. **双时钟打标**：每个采样块同时记录 `utc_ns`（经 NTP/PTP 驯服的墙钟）与 `mono_ns`（本地单调时钟 `CLOCK_MONOTONIC`），防止校时跳变导致采样间隔为负。
2. **分段预写日志（WAL）与水线淘汰**：断网时按固定时长或大小切分压缩块写入本地 NVMe/工业级 SLC 存储，设置磁盘上限（如 70% 容量）与 FIFO 淘汰策略，避免写满根分区导致系统崩溃。
3. **幂等键与水位确认**：每条记录以 `(asset_id, metric_id, event_ts_ns)` 作为逻辑主键，配合服务端 ACK 推进检查点（Checkpoint），允许断网重连后安全重传而不产生重复点。

```python
import time
from dataclasses import dataclass

@dataclass
class SamplePoint:
    asset_id: str
    metric: str
    event_ts_ns: int
    mono_ns: int
    value: float
    quality: int  # 0=GOOD, 1=STALE, 2=BAD

def estimate_ntp_offset_ms(t1_ms: float, t2_ms: float, t3_ms: float, t4_ms: float):
    """根据四时间戳计算往返延迟与时钟偏移（合成示例）。"""
    rtt = (t4_ms - t1_ms) - (t3_ms - t2_ms)
    offset = ((t2_ms - t1_ms) + (t3_ms - t4_ms)) / 2.0
    return rtt, offset

def detect_clock_step(prev_utc_ns: int, curr_utc_ns: int, prev_mono_ns: int, curr_mono_ns: int, tol_ms: float = 50.0) -> bool:
    """对比墙钟增量与单调时钟增量，识别非预期跳变校时。"""
    d_utc_ms = (curr_utc_ns - prev_utc_ns) / 1e6
    d_mono_ms = (curr_mono_ns - prev_mono_ns) / 1e6
    return abs(d_utc_ms - d_mono_ms) > tol_ms

rtt, off = estimate_ntp_offset_ms(1000.0, 1018.4, 1018.6, 1025.2)
print(f"RTT={rtt:.2f} ms, estimated offset={off:.2f} ms")
```

## 4. 适用边界与常见工程错误

1. **只靠 NTP 却做高频相位分析**：在 $10\,\text{kHz}$ 振动采集或跨控制器伺服同步中，$5\,\text{ms}$ 的 NTP 抖动已对应 $50$ 个采样点，直接摧毁跨通道互谱与相位差计算；此类场景必须使用 PTP 硬件同步或公共硬件触发线。
2. **使用 `ntpdate` 硬跳变校时**：运行期间直接大幅回拨墙钟会造成时序索引倒退、窗口计算异常；应使用 `chrony` / `ptp4l` 的平滑调频（Slew Mode）逐步收敛。
3. **忽略传感器质量码（Quality Flag）**：把断线保持值、超量程钳位值（如 `32767` 或 `-999.9`）当成有效测量入库，会在后续统计监控中制造极难排查的隐性污染，采集层必须显式保留质量位。

[Khaleghi 等，2013](#/papers?kind=paper&target=pub-khaleghi-multisensor-fusion-2013) 在多传感器融合综述中强调，时间配准与数据质量标注是所有上层融合算法的前提。

## 相关文献与站内延伸

- [Mills，1991：网络时间协议（NTP）时钟同步原理](#/papers?kind=paper&target=pub-mills-ntp-1991)
- [Akidau 等，2015：Dataflow 模型与事件时间/乱序处理](#/papers?kind=paper&target=pub-akidau-dataflow-2015)
- [Khaleghi 等，2013：多传感器数据融合综述](#/papers?kind=paper&target=pub-khaleghi-multisensor-fusion-2013)

继续学习：

- [[post:multirate-signal-alignment-resampling|多采样率信号对齐与数据重采样]]
- [[post:industrial-tsdb-realtime-streaming-architecture|工业时序数据库与实时分析架构]]
- [[post:industrial-protocols-it-ot-convergence|工业协议与 IT/OT 融合]]
