工业通信的第一目标不是"快"，而是"可预测"：一个每 1 ms 刷新的伺服回路，宁可接受 200 μs 的固定延迟，也不接受 50 μs 到 2 ms 的随机抖动。本篇从时间预算出发，解释实时以太网、OPC UA、TSN 与消息协议各自的位置。

## 时间预算

```text
T_cycle  = T_tx + T_prop + T_switch * N_hops + T_rx + T_jitter
利用率 U = 帧长 * 每周期帧数 * 带宽开销 / (链路速率 * T_cycle)    （U 应留出余量，经验上 < 50%）
```

实时以太网的做法是让 `T_switch` 和 `T_jitter` 有上界：PROFINET IRT 与 EtherCAT 通过专用 ASIC、时隙或环上顺序处理实现微秒级确定性；标准交换机上的 PROFINET RT 则依赖优先级与带宽余量。所谓"实时"，是指最坏情况可被证明，而不是平均延迟小。

## 协议栈与分工

| 协议 | 层次 | 典型周期 | 适用 |
| --- | --- | --- | --- |
| EtherCAT | L1 实时以太网 | 100 μs – 10 ms | 伺服、IO 密集的多轴运动控制 |
| PROFINET RT / IRT | L1 实时以太网 | 250 μs – 10 ms | PLC 与远程 IO、驱动器 |
| OPC UA | L2 到 L3 的信息模型 | 100 ms 级以上 | SCADA、MES 读取设备模型与历史数据 |
| MQTT / Sparkplug | L3 到 L4 的消息 | 秒级 | 云端监控、告警、跨厂汇总 |
| TSN（IEEE 802.1） | L2 的确定性转发 | 由配置决定 | 在标准以太网上承载混合流量 |

OPC UA 提供的是类型化的信息模型（对象、变量、方法）与安全通道，并不保证实时；TSN 解决的是"在同一个以太网上让周期流量不被尽力而为流量阻塞"。两者经常被混为一谈。

## IT/OT 融合的边界

融合的难点在于：IT 关注数据完整性与可查询性，OT 关注可用性与确定性。工程上常见的做法是分层缓冲：L1 周期数据进入 PLC 缓冲区，L2 的边缘网关按秒级采样后写入时序库，L3 的 MES 按工单读取聚合结果。任何让 OT 网络依赖云端响应的架构，都会把不确定性带回 L1。

[Lee 2008](#/papers?kind=paper&target=pub-lee-cps-design-2008) 把这种"计算与物理过程的耦合"归纳为信息物理系统的三个设计挑战：抽象、时间与架构；[Rajkumar 2010](#/papers?kind=paper&target=pub-rajkumar-cps-2010) 进一步给出了 CPS 的研究议程。[Decotignie 2005](#/papers?kind=paper&target=pub-decotignie-ethernet-2005) 对比了多种实时以太网的确定性机制；[Willig 2008](#/papers?kind=paper&target=pub-willig-wireless-industrial-2008) 则讨论了工业无线在可靠性与实时性上的取舍。

## 用 Python 估算周期网络的排队时延

```python
def worst_case_latency(frame_bytes, n_frames, link_mbps, cycle_s, n_hops, switch_delay_s):
    link_bps = link_mbps * 1e6
    tx = frame_bytes * 8 / link_bps              # 一帧的发送时间
    queue = tx * n_frames                        # 同一周期内最坏排队：所有帧排在前面
    return queue + n_hops * switch_delay_s, (queue + n_hops * switch_delay_s) / cycle_s

# 64 台从站每周期各发一帧 64 B，100 Mbps 链路，1 ms 周期，经过 4 级交换机，每级 5 μs
lat, util = worst_case_latency(64 * 8, 64, 100, 1e-3, 4, 5e-6)
print('worst-case %.0f us, utilization %.2f' % (lat * 1e6, util))   # 约 334 us, 0.33
```

这个模型只算发送与交换机存储转发时延，忽略了传播、协议开销与排队策略，但它足以回答"这个网络还能不能加一台从站"。实际项目应使用厂商的规划工具与现场测量。

## 工程限制与故障模式

- **广播风暴**：冗余环网配置错误会产生广播风暴，必须启用生成树或环网协议。
- **拓扑混用**：把实时流量与办公流量放在同一交换机上，抖动会失去上界。
- **时间同步**：跨设备事件顺序依赖时钟同步，PTP 失步时日志顺序不可信。
- **安全边界**：工业协议的设计默认网络是可信的；OPC UA 的安全策略与 TLS 需要显式启用，不能以"内网"为由跳过。

## 对比与选择依据

| 需求 | 首选 | 不建议 |
| --- | --- | --- |
| 多轴伺服周期小于 1 ms | EtherCAT 或 PROFINET IRT | 标准以太网上的 RT |
| 远程 IO 与变频器，周期 1–10 ms | PROFINET RT 或 EtherNet/IP | 自定义 TCP 轮询 |
| MES 读取设备数据 | OPC UA | 直接写 PLC 数据块 |
| 跨厂告警汇总 | MQTT 加时序库 | 让 PLC 直接连接云端 |

[[post:ros2-dds-qos-communication|ROS 2 DDS 与 QOS]]里讨论的可靠性与时延折衷，与工业协议的取舍是同一类问题；[[post:industrial-protocols-notes|工业协议笔记]]是本篇的早期版本。

## 小结

工业通信的选型顺序是：先确定周期与抖动上界，再确定拓扑与冗余，最后才考虑带宽。IT/OT 融合是在 L2 与 L3 之间建立缓冲与信息模型，而不是把 OT 网络接入 IT 网络。
