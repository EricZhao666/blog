# 工业时序数据库与实时分析架构：Gorilla/TSM 压缩、水位线窗口与乱序处理

当一座工厂接入数千台设备、数十万测点、每秒写入数百万采样点时，通用关系型数据库（B+ 树随机写与行存索引）会迅速遭遇写放大、存储膨胀与范围扫描雪崩。同时，在线过程诊断要求在毫秒到秒级完成多测点窗口聚合、残差计算与告警抑制，而工业网络又不可避免地带来乱序与迟到数据。

本文从存储引擎与流计算引擎两个维度，拆解工业时序数据平台的底层架构设计：Gorilla/TSM 列式压缩、LSM-Tree 与冷热分层，以及 Dataflow 水位线（Watermark）与在线多变量推理部署边界。

## 1. 时序存储引擎核心：为什么 TSDB 能把存储压小一个数量级？

工业时序具备极强的**写多读少、按时间顺序追加、相邻数值缓慢变化**特征。[Pelkonen 等，2015](#/papers?kind=paper&target=pub-pelkonen-gorilla-tsdb-2015) 在 Facebook **Gorilla** 论文中提出了两项奠定现代 TSDB（如 InfluxDB TSM、Prometheus TSDB、VictoriaMetrics、TDengine）基础的编码算法：

1. **时间戳 Delta-of-Delta 编码**：周期采样的二阶时间差 $D = (t_n - t_{n-1}) - (t_{n-1} - t_{n-2})$ 绝大多数情况下为 $0$，仅用 `1 bit` 即可表示一个 64 位时间戳！
2. **浮点值 XOR 压缩**：对相邻 IEEE-754 双精度浮点数做异或 $v_n \oplus v_{n-1}$；若结果全零（传感器读数不变），仅记 `1 bit`；若高位与低位存在大量公共零位，仅存储有意义比特段。实测工业温压与监控指标通常可从 `16 B/点` 压缩至 `1.3–2.5 B/点`。

存储组织上普遍采用 **Time-Structured Merge Tree（TSM / 分片 LSM）**：
- 写入先落 WAL + 内存跳表/缓冲块，顺序刷盘为不可变的时间分片文件（Shard / Partition，按小时或天切分）；
- 历史数据过期直接按分片目录 `DROP`，避免传统数据库 `DELETE` 带来的碎片与 Vacuum 抖动；
- 配合**降采样连续聚合（Continuous Aggregation / Rollup）**，将原始高频数据热存 7–30 天，同时把 1 分钟/1 小时统计摘要（均值、最大、最小、P95、RMS）冷存数年。

## 2. 实时流计算：水位线（Watermark）、窗口与乱序治理

离线批处理可以等数据全部到齐再排序，但在线诊断流引擎必须在**延迟（Latency）**与**完整性（Completeness）**之间做显式权衡。[Akidau 等，2015](#/papers?kind=paper&target=pub-akidau-dataflow-2015) 提出的 Dataflow 模型用四元组清晰解耦流式计算：

- **What（算什么）**：聚合指标、多变量残差或特征提取；
- **Where（时间窗口）**：滚动窗口（Tumbling）、滑动窗口（Sliding）或基于工况段的会话窗口（Session）；
- **When（何时触发）**：由**水位线** $W(t) = \max(\text{event\_ts}) - \Delta_{\text{out-of-order}}$ 驱动窗口关闭，支持早期推测输出（Early Firing）与迟到修正（Allowed Lateness）；
- **How（修正语义）**：丢弃、累加或撤回重算（Retraction）。

对于工业断网 10 分钟后补传的迟到数据，最佳实践是将**实时告警通道**（小允许延迟，如 $5\text{--}15\,\text{s}$，确保低延迟响应）与**历史回填修复通道**（侧输出旁路落盘，异步重算历史报表与模型训练集）分离，避免迟到数据拖垮实时内存状态。

## 3. 在线多变量异常检测推理的工程边界

将重型深度时序模型（如 [Su 等，2019](#/papers?kind=paper&target=pub-su-omnianomaly-2019) 提出的随机循环网络 OmniAnomaly）部署到实时流式管道时，必须正视**状态大小、P99 推理延迟与冷启动重启**约束：

| 计算层级 | 典型延迟目标 | 推荐承载算法 | 状态持久化要求 |
| --- | --- | --- | --- |
| 边缘 PLC / 网关 | $1\text{--}50\,\text{ms}$ | 物理硬联锁、Hampel、EWMA、简单残差 | 极轻（本地环形缓冲） |
| 流式引擎（Flink/Kafka Streams） | $0.2\text{--}5\,\text{s}$ | 多测点对齐、工况分割、PCA/物理观测器 | RocksDB 增量 Checkpoint |
| 近实时微服务 / 离线平台 | 分钟级–小时级 | 深度异常检测、CQR 重校准、PELT 回溯 | 对象存储 + 模型版本库 |

## 4. 可复现示例：Gorilla 时间戳 Delta-of-Delta 与水位线乱序窗口模拟

```python
def delta_of_delta_stats(timestamps_ms: list) -> dict:
    """统计 Gorilla 时间戳二阶差分布（衡量周期采集可压缩性）。"""
    d1 = [timestamps_ms[i] - timestamps_ms[i - 1] for i in range(1, len(timestamps_ms))]
    d2 = [d1[i] - d1[i - 1] for i in range(1, len(d1))]
    zero_ratio = sum(1 for x in d2 if x == 0) / max(1, len(d2))
    small_ratio = sum(1 for x in d2 if -63 <= x <= 64) / max(1, len(d2))
    return {"count": len(timestamps_ms), "dod_zero_ratio": round(zero_ratio, 3), "dod_small_ratio": round(small_ratio, 3)}

def tumbling_window_with_watermark(events: list, win_s: int = 10, max_oob_s: int = 3):
    """演示事件时间滚动窗口：区分按时触发、迟到容忍与超时旁路。"""
    max_ts = 0
    buckets = {}
    emitted = []
    late_dropped = []
    closed_before = -1
    for ev_ts, val in events:
        if ev_ts < closed_before:
            late_dropped.append((ev_ts, val))
            continue
        max_ts = max(max_ts, ev_ts)
        wm = max_ts - max_oob_s
        w_start = (ev_ts // win_s) * win_s
        buckets.setdefault(w_start, []).append(val)
        for ws in sorted(list(buckets.keys())):
            if ws + win_s <= wm:
                vals = buckets.pop(ws)
                emitted.append((ws, round(sum(vals) / len(vals), 2), len(vals)))
                closed_before = max(closed_before, ws + win_s)
    return emitted, late_dropped

ts = [1000 * i + (0 if i % 7 else 2) for i in range(200)]
print("DoD:", delta_of_delta_stats(ts))
evs = [(1, 10), (4, 12), (9, 14), (11, 20), (14, 22), (8, 13), (18, 25), (3, 99)]
print("Watermark windows:", tumbling_window_with_watermark(evs, win_s=10, max_oob_s=3))
```

## 5. 适用边界与常见错误

1. **高基数标签爆炸（High-Cardinality Tag Explosion）**：把工单号、UUID、每次冲压的唯一序列号写成 TSDB 的索引 Tag，会瞬间撑爆倒排索引内存导致 OOM；Tag 仅限低基数静态实体属性（厂区、产线、设备 ID、测点名），高基数字段必须作为 Field 或存入事件表。
2. **用单条 SQL 逐点写入**：工业采集若不做客户端批量打包（Batching，如每 500–5000 点或每 500 ms 刷一次），HTTP/RPC 协议开销会吞噬 90% 以上吞吐。
3. **缺少背压（Backpressure）与降级策略**：下游诊断服务变慢时若无有界队列与降级丢弃策略，会反向拖死边缘采集进程。

## 相关文献与站内延伸

- [Pelkonen 等，2015：Gorilla 高速可扩展内存时序数据库](#/papers?kind=paper&target=pub-pelkonen-gorilla-tsdb-2015)
- [Akidau 等，2015：Dataflow 模型与事件时间/水位线处理](#/papers?kind=paper&target=pub-akidau-dataflow-2015)
- [Su 等，2019：OmniAnomaly 多变量时序随机循环异常检测](#/papers?kind=paper&target=pub-su-omnianomaly-2019)

继续学习：

- [[post:industrial-timeseries-acquisition-time-sync|工业时序数据采集架构与时间同步]]
- [[post:stamping-press-lubrication-multivariate-diagnosis-case|综合工程案例：冲压机润滑系统多变量时序诊断]]
- [[post:industrial-equipment-health-management-architecture|工业设备健康管理系统架构]]
