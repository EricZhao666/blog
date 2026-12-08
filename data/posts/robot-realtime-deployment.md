控制周期 4 ms，但回调偶尔 20 ms 才跑一次——这种抖动在仿真里看不出来，在真机上会变成力矩波动甚至失稳。实时部署的目标不是"平均快"，而是"最坏情况可预测"。本篇量化时延与抖动来源，给出调度与配置手段，是[[post:ros2-executor-lifecycle-concurrency|执行机制]]与[[post:ros2-control-hardware-interface|ros2_control]]的实时性落地。

## 时延与抖动的来源

```text
端到端时延 = 传感器采样 + 驱动/传输 + DDS 序列化/发现 + Executor 排队
            + 回调执行 + 控制计算 + 硬件通信
抖动来源：OS 调度抢占、内存分配/页错误、锁竞争、DDS 重传、回调组互斥、CPU 频率缩放
```

[ROS 2 实时通信评估](#/papers?kind=paper&target=pub-gutierrez-ros2-rt-2018)实测了 ROS 2 通信的时延与抖动，指出默认配置不满足硬实时。[ROS 2 设计论文](#/papers?kind=paper&target=pub-ros2-design-2022)也明确实时支持需要额外配置而非开箱即用。

## 实时调度基础

硬实时要求最坏执行时间（WCET）可界定、调度可分析。Linux 默认 CFS 调度器不保证这一点。手段：

| 手段 | 作用 |
| --- | --- |
| PREEMPT_RT 内核 | 把内核变成可抢占，降低中断/调度延迟 |
| SCHED_FIFO/RR + 优先级 | 控制线程抢占普通线程 |
| CPU 绑核（isolcpus/nohz_full） | 隔离控制核，减少干扰 |
| 锁内存（mlockall） | 避免页错误抖动 |
| 控制循环无分配/无阻塞 I/O | 消除不确定耗时 |

[处理链响应时间分析](#/papers?kind=paper&target=pub-blass-ros2-rta-2021)与 [PiCAS](#/papers?kind=paper&target=pub-choi-picas-2021) 给出 ROS 2 处理链的可调度性分析方法：沿链分配优先级、界定排队等待。

## DDS 实时配置

```text
传输：共享内存/UDP 单播优于多播；同机用 intra-process 零拷贝
QoS：控制指令 RELIABLE + KEEP_LAST(1)；传感器 BEST_EFFORT
发现：静态发现（discovery server）减少动态发现开销
线程：rmw 传输线程与控制线程优先级分离
```

ros2_control 的控制循环应跑在独立实时线程，与 ROS 通信线程隔离，避免 DDS 回调抢占控制周期。

## 确定性的量化

确定性不是"感觉稳"，要用数据说话：

```text
指标：周期抖动（jitter）= max|实际周期 − 标称周期|
      端到端时延的 p50 / p95 / p99 / max
      超时/丢帧率
方法：ros2_tracing 采集回调级时间线；硬件 GPIO 翻转测控制周期
```

[ros2_tracing](#/papers?kind=paper&target=pub-bedard-ros2tracing-2022) 提供低开销 LTTng 追踪，能定位排队段与抢占段（见[[post:robot-testing-rosbag2-diagnostics|测试诊断]]）。综合案例用确定性仿真时钟与重跑一致性自检，演示"同输入同输出"的确定性验收思路——但那是教学仿真的确定性，不等同于真机硬实时。

## 调试方法

- `cyclictest`（rt-tests）测内核调度延迟基线。
- ros2_tracing + Trace Compass 看回调时间线与抢占。
- 控制周期抖动：在 write() 翻转 GPIO，示波器测。
- 查 CPU 频率 governor 是否 performance、是否绑核。

## 常见故障与限制

- 只调平均时延不调最坏情况 → 偶发失稳。
- 控制循环里 new/malloc 或日志 I/O → 页错误/阻塞抖动。
- 未绑核未隔离 → 被其他进程抢占。
- 把仿真确定性当真机实时性 → 误判。

## 来源与延伸

- 论文：[ROS 2 实时评估](#/papers?kind=paper&target=pub-gutierrez-ros2-rt-2018)、[处理链分析](#/papers?kind=paper&target=pub-blass-ros2-rta-2021)、[PiCAS](#/papers?kind=paper&target=pub-choi-picas-2021)、[ros2_tracing](#/papers?kind=paper&target=pub-bedard-ros2tracing-2022)。
- 官方：[ROS 2 Real-Time](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Executors.html)、[PREEMPT_RT](https://wiki.linuxfoundation.org/realtime/start)。
- 执行模型见[[post:ros2-executor-lifecycle-concurrency|执行机制]]；控制循环见[[post:ros2-control-hardware-interface|ros2_control]]；策略推理实时性见[[post:robot-policy-inference-deployment|策略部署]]。
