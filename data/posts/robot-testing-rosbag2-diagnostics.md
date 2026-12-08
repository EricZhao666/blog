机器人软件 bug 的代价可能是撞机或停产，测试与可靠性手段因此比一般软件更关键。本篇覆盖静态分析、运行时保障、数据回放、诊断监控与故障恢复，是[[post:robot-software-engineering-panorama|软件工程全景]]的质量层，也是综合案例故障处理的理论背景。

## 静态分析与架构校验

[ROSDiscover](#/papers?kind=paper&target=pub-timperley-rosdiscover-2022) 静态提取 ROS 计算图并检测运行期架构配置错误（如 QoS 不匹配、Topic 类型不一致）——这类问题运行起来才暴露，静态分析能提前发现。[HAROS](#/papers?kind=paper&target=pub-santos-haros-2021) 提供 ROS 仓库的质量 assurance 框架：静态分析、属性规约、计算图提取。[RoboChart](#/papers?kind=paper&target=pub-miyazawa-robochart-2019) 用带形式语义的 DSL 建模并验证机器人应用的功能行为。

```text
测试层次
  单元：单节点逻辑（如 IK、状态机）
  集成：节点间消息契约（QoS/类型/时序）
  系统：端到端任务（含故障注入）
  静态：计算图/架构配置校验（ROSDiscover/HAROS）
  形式：模型验证（RoboChart）
```

## 运行时保障

[SOTER](#/papers?kind=paper&target=pub-desai-soter-2019) 是运行时保障框架：在高性能控制器与可证明安全的控制器之间切换，当高性能控制器可能违反安全约束时切到安全控制器。这种"简单安全内核 + 复杂高性能外层"的结构，是安全关键机器人的常见模式。综合案例的安全层（独立安全节点 + 速度清零）是其简化体现。

## rosbag2：录制与回放

rosbag2 录制 Topic 数据，回放复现时序，是机器人调试与回归的核心工具：

```bash
ros2 bag record -a                       # 录全部 Topic
ros2 bag record /joint_states /tf /scan  # 录指定 Topic
ros2 bag play recording --clock          # 回放并发布 /clock
ros2 bag info recording                  # 看时长/消息数/Topic
```

回放配合 `use_sim_time` 让节点用录制时间戳，复现现场问题。综合案例的日志回放校验（从 /task/state 消息重建状态序列）正是 rosbag2 回放思想的确定性简化版。

## 诊断与看门狗

```text
diagnostic_updater：节点周期上报健康状态 → /diagnostics
看门狗：检测反馈/心跳中断（deadline QoS 或定时器）
liveliness QoS：检测发布方失联
安全停止：独立节点 + TransientLocal 锁存停止态
```

看门狗阈值要大于正常反馈周期、小于危险累积时间。综合案例设反馈周期 20 ms、看门狗 150 ms，实测超时检测间隔约 155 ms（一个仿真步的量化误差），既不误报也不漏报。

## 故障恢复模式

```text
检测 → 安全停止 → 状态保持 → 重启/重同步 → 重试或上报
关键：恢复后必须用执行器真实状态重新规划，按 stamp 过滤迟到消息
```

综合案例 S3/S5/S6 演示了通信超时、误差超限、节点崩溃三类故障的检测—停止—恢复闭环，恢复后任务完成率回到 100%。

## 调试方法

- 复现现场：rosbag2 回放 + use_sim_time。
- 时延定位：ros2_tracing（见[[post:robot-realtime-deployment|实时部署]]）。
- 架构配置：ROSDiscover/HAROS 静态扫描。
- 健康监控：rqt_robot_monitor 看 /diagnostics。

## 常见故障与限制

- 只测正常路径不注入故障 → 恢复逻辑从未被验证。
- 看门狗阈值不当 → 误报或漏报。
- 回放未用 sim time → 时序错乱。
- 恢复后未重同步状态 → 用过期位形规划（综合案例 S3 初稿曾因此误触发误差超限，已修正）。

## 来源与延伸

- 论文：[ROSDiscover](#/papers?kind=paper&target=pub-timperley-rosdiscover-2022)、[HAROS](#/papers?kind=paper&target=pub-santos-haros-2021)、[RoboChart](#/papers?kind=paper&target=pub-miyazawa-robochart-2019)、[SOTER](#/papers?kind=paper&target=pub-desai-soter-2019)、[ros2_tracing](#/papers?kind=paper&target=pub-bedard-ros2tracing-2022)。
- 官方：[rosbag2](https://docs.ros.org/en/jazzy/Tutorials/Beginner-CLI-Tools/Recording-And-Playing-Back-Data/Recording-And-Playing-Back-Data.html)、[diagnostics](https://docs.ros.org/en/jazzy/Tutorials/Intermediate/Testing/Testing-Main.html)。
- 实时追踪见[[post:robot-realtime-deployment|实时部署]]；综合故障案例见[[post:robot-software-engineering-case|工程案例]]；学习系统评测见[[post:evaluating-vla-benchmarks-generalization-real-robot|VLA 评测]]。

## 预测性维护延伸
软件侧的诊断与设备侧的健康管理是同一问题的两面，见[[post:equipment-health-fault-diagnosis-predictive-maintenance|设备健康管理、故障诊断与预测性维护]]。
