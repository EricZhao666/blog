机器人系统里"消息发出去了"和"消息按时、按序、可靠地到了"是两回事。控制指令丢一帧可能撞机，传感器流堵一帧可能拖垮整条链路。ROS 2 把这些取舍交给 QoS（服务质量）显式配置，而不是像 ROS 1 那样只有一种 TCP 可靠传输。本篇讲清 DDS 底座、三种通信原语与 QoS 策略，是[[post:robot-software-engineering-panorama|软件工程全景]]里通信层的展开。

## DDS：发布订阅的底座

ROS 2 不自己实现传输，而是通过 rmw（ROS Middleware）抽象层对接 DDS 实现。[DDS 的架构概述](#/papers?kind=paper&target=pub-pardo-dds-2003)定义了 DCPS（以数据为中心的发布订阅）模型：数据按 Topic 组织，带类型与键值，发布方与订阅方通过发现协议自动匹配，无需中心节点。

ROS 2 Jazzy/Humble 二进制包默认中间件是 Fast DDS（rmw_fastrtps_cpp），也可切换到 Cyclone DDS（rmw_cyclonedds_cpp）等，只需设置环境变量：

```bash
export RMW_IMPLEMENTATION=rmw_cyclonedds_cpp
```

[ROS 2 性能实测](#/papers?kind=paper&target=pub-maruyama-ros2-2016)比较了不同 DDS 实现与 ROS 1 的时延和吞吐，结论是中间件选择与配置对实时性影响显著，不能假设"换了 ROS 2 就实时了"。

## 三种通信原语

| 原语 | 语义 | 典型用途 | 是否有反馈 |
| --- | --- | --- | --- |
| Topic | 多对多单向流 | 传感器、关节态、位姿 | 无 |
| Service | 一对一请求/响应 | 查询、开关、瞬时计算 | 一次响应 |
| Action | 目标/反馈/结果，可取消 | 导航、轨迹执行 | 持续反馈 + 结果 |

Topic 适合持续数据流；Service 适合"问一下就走"；Action 适合"长时间任务且要中途反馈和取消"。把轨迹执行做成 Topic 是常见错误——你无法知道执行器是否接受、进度如何、能否取消。MoveIt 2 与 Nav2 的执行都用 Action，原因在此。

```python
# rclpy：发布关节态（BestEffort 传感器流）与订阅目标位姿（Reliable）
from rclpy.qos import QoSProfile, ReliabilityPolicy, HistoryPolicy
sensor_qos = QoSProfile(reliability=ReliabilityPolicy.BEST_EFFORT,
                        history=HistoryPolicy.KEEP_LAST, depth=1)
cmd_qos = QoSProfile(reliability=ReliabilityPolicy.RELIABLE,
                     history=HistoryPolicy.KEEP_LAST, depth=1)
pub = node.create_publisher(JointState, '/joint_states', sensor_qos)
sub = node.create_subscription(PoseStamped, '/target_pose', cb, cmd_qos)
```

## QoS 策略与取舍

DDS QoS 是一组可独立设置的策略，ROS 2 暴露其中最常用的几个：

```text
Reliability   RELIABLE（重传保证到达） / BEST_EFFORT（不重传，低时延）
Durability    VOLATILE（只发给在线订阅者） / TRANSIENT_LOCAL（锁存最后值，后到者也能收到）
History       KEEP_LAST(depth) / KEEP_ALL
Deadline      期望两次更新的最大间隔，超期触发回调
Lifespan      样本过期时间，超龄样本被丢弃
Liveliness    检测发布方是否存活
```

关键工程规则：

1. 传感器流（图像、点云、关节态）用 BEST_EFFORT + KEEP_LAST(1)：宁可丢旧帧也不要堆积时延。
2. 控制指令、目标位姿用 RELIABLE：不能丢。
3. 安全停止、模式锁存用 TRANSIENT_LOCAL：后启动的节点也必须收到当前停止状态。
4. 指令时效用 Lifespan 或节点侧 stamp 检查：过期指令必须拒绝（综合案例 S4 演示）。

发布方与订阅方的 QoS 必须兼容才能匹配：RELIABLE 发布可配 BEST_EFFORT 订阅，反之不行；Durability 同理。QoS 不匹配是"节点起来了却收不到消息"的头号原因。

## 时间戳与坐标变换

每条带 header 的消息都有 stamp 与 frame_id。机器人软件的正确性高度依赖时间戳同步与坐标变换一致：感知给出的位姿在相机系，规划要在基座系，执行要在关节空间。TF2 负责坐标变换（见[[post:urdf-xacro-srdf-tf2-model|模型描述]]），而时间戳决定"用哪个时刻的变换"。用过期 TF 或错帧位姿是隐蔽 bug 的温床。

## 调试方法

```bash
ros2 topic list                 # 看 Topic 是否注册
ros2 topic info /target_pose -v # 看发布/订阅数与 QoS（排查不匹配）
ros2 topic hz /joint_states     # 看实际频率
ros2 topic echo /target_pose    # 看内容与 stamp
ros2 doctor                     # 环境与中间件体检
```

收不到消息时，先 `topic info -v` 对比两端 QoS，再查 RMW 是否一致、是否同一 DDS domain（ROS_DOMAIN_ID）。

## 常见故障与限制

- QoS 不匹配：RELIABLE 订阅配 BEST_EFFORT 发布，静默不连通。
- KEEP_ALL + RELIABLE 用在高频传感器：队列无限增长，时延爆炸。
- 跨机通信未配 discovery：多播被交换机/防火墙拦截，节点互相看不见。
- 把 DDS 当硬实时：默认配置不保证确定性，实时部署需额外调度与配置，见[[post:robot-realtime-deployment|实时部署]]。

## 来源与延伸

- 官方：ROS 2 Jazzy [About QoS](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Quality-of-Service-Settings.html)、[About Interfaces](https://docs.ros.org/en/jazzy/Concepts/Basic/About-Interfaces.html)；[OMG DDS 规范](https://www.omg.org/spec/DDS/)。
- 论文：[ROS 2 设计](#/papers?kind=paper&target=pub-ros2-design-2022)、[DDS 架构](#/papers?kind=paper&target=pub-pardo-dds-2003)、[ROS 2 性能](#/papers?kind=paper&target=pub-maruyama-ros2-2016)。
- 执行侧并发见[[post:ros2-executor-lifecycle-concurrency|执行机制]]；通信时延的量化分析见[[post:robot-realtime-deployment|实时部署]]；已有[[post:industrial-protocols-notes|工业协议笔记]]可对照产线总线。

## 工业协议延伸
ROS 2 通信的取舍在工业协议中同样存在，见[[post:industrial-protocols-it-ot-convergence|工业通信协议与 IT/OT 融合]]。
