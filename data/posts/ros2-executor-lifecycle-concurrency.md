ROS 2 节点收到消息后，回调在哪个线程、按什么顺序、能不能并发执行，由 Executor 与 Callback Group 决定。这套执行模型直接决定系统的时延与确定性，也是"为什么我的回调被阻塞"这类问题的根源。本篇是[[post:ros2-dds-qos-communication|通信机制]]的执行侧对应，并为[[post:robot-realtime-deployment|实时部署]]打基础。

## Executor：回调的调度器

Executor 用一个或多个操作系统线程调用订阅、定时器、服务、动作的回调。rclcpp 提供几种 Executor（Jazzy 官方文档）：

| Executor | 线程 | 特点 |
| --- | --- | --- |
| SingleThreadedExecutor | 1 | 所有回调串行，最简单 |
| MultiThreadedExecutor | 可配 N | 回调可并行，受 Callback Group 约束 |
| StaticSingleThreadedExecutor | 1 | 只在 add_node 时扫描一次结构，运行期开销低 |
| EventsExecutor（experimental） | 事件驱动 | 减少轮询扫描开销 |

`rclcpp::spin(node)` 等价于单线程 Executor。StaticSingleThreadedExecutor 适合所有订阅/定时器都在初始化时创建好的节点；运行期动态增删订阅的节点不能用它。

```cpp
rclcpp::executors::MultiThreadedExecutor exec(rclcpp::ExecutorOptions(), 4);
exec.add_node(node_a);
exec.add_node(node_b);
exec.spin();
```

## Callback Group：并发的边界

MultiThreadedExecutor 的并行度不是"线程数"，而是由 Callback Group 决定：

```text
MutuallyExclusive（默认）：同一组内回调互斥，同一时刻最多一个在跑
Reentrant：同一组内回调可并发（甚至同一回调重入）
```

每个节点有一个默认 MutuallyExclusive 组。若把订阅和定时器都放默认组，即使开 8 线程它们也串行。要让感知回调与控制回调真正并行，需把它们放进不同的组，或显式用 Reentrant 组。

```python
from rclpy.callback_groups import ReentrantCallbackGroup, MutuallyExclusiveCallbackGroup
cb_group = ReentrantCallbackGroup()
node.create_subscription(JointState, '/joint_states', fb_cb, 10, callback_group=cb_group)
node.create_timer(0.01, ctrl_cb, callback_group=MutuallyExclusiveCallbackGroup())
```

陷阱：Reentrant 组里若回调访问共享状态，必须自己加锁；Executor 不再替你互斥。

## 处理链与实时性分析

机器人功能往往是"处理链"：感知回调 → 规划回调 → 控制回调，跨节点跨线程。链的端到端时延不等于各段时延简单相加，因为存在排队、抢占与回调组互斥。

[ROS 2 处理链的响应时间分析](#/papers?kind=paper&target=pub-blass-ros2-rta-2021)利用饥饿自由与执行时间方差给出更紧的实时界；[PiCAS](#/papers?kind=paper&target=pub-choi-picas-2021) 沿处理链分配优先级以降低端到端时延；[多线程 Executor 的调度分析](#/papers?kind=paper&target=pub-tang-ros2-executor-2022)建模回调并发与竞争。这些工作的共同启示：默认 Executor 不为硬实时设计，关键链需要显式优先级与调度配置。

```text
端到端时延 = Σ(各段执行时间) + Σ(排队等待) + 调度/抢占开销
默认 Executor 的排队等待不可忽略，尤其当高优先级回调与低优先级回调同组互斥时
```

## Lifecycle：受管节点

Lifecycle Node 把节点生命周期标准化为状态机：Unconfigured → Inactive → Active → Finalized，转换由外部触发（configure / activate / deactivate / cleanup / shutdown）。Nav2、ros2_control 的组件多为 Lifecycle 节点，好处是启动顺序可控、可整体激活/去激活、故障时可干净下线。

```bash
ros2 lifecycle set /planner_node configure
ros2 lifecycle set /planner_node activate
ros2 lifecycle get /planner_node
```

把"节点进程在跑"和"节点功能就绪"分开，是大型系统可编排的前提。综合案例的任务状态机正是这种受管思想的简化版。

## 调试方法

- 回调被阻塞：检查是否同处默认 MutuallyExclusive 组；用 `ros2 topic hz` 看回调实际触发频率。
- 时延抖动：用 [ros2_tracing](#/papers?kind=paper&target=pub-bedard-ros2tracing-2022)（LTTng）采集回调级时间线，定位排队段（见[[post:robot-testing-rosbag2-diagnostics|测试诊断]]）。
- CPU 占满但吞吐低：多半是 Executor 反复扫描节点结构，换 StaticSingleThreadedExecutor 或 EventsExecutor。

## 常见故障与限制

- 默认组互斥导致"多线程不并行"。
- Reentrant 组共享状态未加锁 → 数据竞争。
- StaticSingleThreadedExecutor 用于动态订阅节点 → 新订阅不被调度。
- 把回调当硬实时任务：默认调度无优先级保证，需 PREEMPT_RT + 显式调度策略。

## 来源与延伸

- 官方：ROS 2 Jazzy [About Executors](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Executors.html)、[Managed Nodes](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Managed-Nodes.html)。
- 论文：[处理链响应时间分析](#/papers?kind=paper&target=pub-blass-ros2-rta-2021)、[PiCAS](#/papers?kind=paper&target=pub-choi-picas-2021)、[多线程 Executor 分析](#/papers?kind=paper&target=pub-tang-ros2-executor-2022)。
- 通信底座见[[post:ros2-dds-qos-communication|通信机制]]；实时调度与确定性见[[post:robot-realtime-deployment|实时部署]]；控制周期与伺服见[[post:robot-joint-servo-disturbance-compensation|关节伺服]]。

## PLC 状态机延伸
同样的确定性思想在 PLC 中表现为扫描周期与显式状态机，见[[post:plc-state-machine-industrial-control|PLC、状态机与工业控制系统]]。
