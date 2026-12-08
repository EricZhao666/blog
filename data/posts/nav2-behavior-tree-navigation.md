移动机器人导航不是"跑一个 A* 就完事"，而是一套要处理定位漂移、动态障碍、任务失败与恢复的软件系统。Nav2 是 ROS 2 的导航栈，用行为树把定位、规划、控制、恢复编排成可取消、可恢复的任务。本篇是[[post:robot-software-engineering-panorama|软件工程全景]]在移动机器人上的实例，与[[post:slam-overview-filtering-to-graph|SLAM 概述]]的定位建图衔接。

## Nav2 架构

[Nav2 的前身 Marathon 2 论文](#/papers?kind=paper&target=pub-macenski-marathon2-2020)描述了这套架构：用行为树（BT）做任务编排，各能力做成 Lifecycle 管理的服务器。

```text
BT Navigator（行为树解释器）
  ├─ Planner Server   全局规划（NavFn / Smac / Theta*）
  ├─ Controller Server 局部控制（DWB / Regulated Pure Pursuit / MPPI）
  ├─ Smoother Server  路径平滑
  ├─ Behavior Server  恢复行为（旋转、后退、等待）
  └─ Waypoint Follower 航点跟随
定位：AMCL（粒子滤波）或 SLAM Toolbox（在线建图定位）
代价地图：global / local costmap，多层（静态/障碍/膨胀）
```

## 行为树：可恢复的任务编排

[行为树的形式化性质](#/papers?kind=paper&target=pub-colledanchise-bt-2017)证明 BT 能模块化混合控制系统，并泛化顺序行为组合、subsumption 架构与决策树。BT 用 Sequence（顺序）、Fallback（回退）、Parallel 等组合子表达任务逻辑：

```text
Fallback
  ├─ Sequence（正常导航）
  │    ├─ ComputePathToPose
  │    └─ FollowPath
  └─ Sequence（恢复）
       ├─ ClearCostmap
       ├─ Spin / BackUp
       └─ Wait
```

正常分支失败时，Fallback 自动切到恢复分支。这比手写状态机更易扩展、更易复用，也是 Nav2 可定制任务的核心。综合案例的任务状态机是这种思想的简化对照。

## 定位：AMCL 与 SLAM Toolbox

[蒙特卡洛定位](#/papers?kind=paper&target=pub-dellaert-mcl-1999)用粒子滤波估计位姿，是 AMCL 的基础：在已知地图上，用激光观测更新粒子权重。[SLAM Toolbox](#/papers?kind=paper&target=pub-macenski-slamtoolbox-2021) 则支持动态世界的终身建图与定位，用位姿图优化。已知地图用 AMCL，未知/变化环境用 SLAM Toolbox。

## 局部控制：动态窗口

[动态窗口法 DWA](#/papers?kind=paper&target=pub-fox-dwa-1997)在速度空间搜索：受机器人动力学约束的可达速度窗口内，按代价（朝向目标、避障、速度）选最优速度。Nav2 的 DWB 是其实现。Regulated Pure Pursuit 与 MPPI 是另两种局部控制器，分别偏几何跟踪与采样优化。

## 代价地图与恢复

代价地图把障碍膨胀成机器人半径外的安全区。局部代价地图用滚动窗口跟随机器人。恢复行为（清代价地图、旋转、后退）处理"规划失败/卡住"。恢复不是万能：若定位丢失，需重定位而非盲目恢复。

## 调试方法

- RViz2 Nav2 插件：看代价地图、全局/局部路径、粒子云。
- 导航失败：查 BT 日志（哪一步失败）、定位是否漂移、代价地图是否被动态障碍污染。
- `ros2 topic hz /scan` / `/odom`：查传感器与里程计频率。
- 行为树可视化：Nav2 提供 BT 日志与 Groot 集成，看节点 tick 状态。

## 常见故障与限制

- 定位漂移 → 规划路径与真实位置错位 → 撞障。
- 动态障碍未清 → 代价地图残留 → 反复规划失败。
- 恢复行为死循环 → 需设最大重试与超时。
- 把导航当开环：必须闭环定位 + 局部避障，不能只发全局路径。

## 来源与延伸

- 官方：[Nav2 文档](https://docs.nav2.org/)、[Nav2 Concepts](https://docs.nav2.org/concepts/index.html)。
- 论文：[Marathon 2/Nav2](#/papers?kind=paper&target=pub-macenski-marathon2-2020)、[行为树](#/papers?kind=paper&target=pub-colledanchise-bt-2017)、[MCL](#/papers?kind=paper&target=pub-dellaert-mcl-1999)、[DWA](#/papers?kind=paper&target=pub-fox-dwa-1997)、[SLAM Toolbox](#/papers?kind=paper&target=pub-macenski-slamtoolbox-2021)。
- 定位建图见[[post:slam-overview-filtering-to-graph|SLAM 概述]]；路径搜索见[路径规划实验室](#/lab/path-planning)；任务编排对照见[[post:robot-software-engineering-case|综合案例]]。

## 工厂物流延伸
移动机器人进入工厂后要解决车队规模、派车与死锁，见[[post:agv-amr-factory-logistics|AGV、AMR 与工厂智能物流]]。
