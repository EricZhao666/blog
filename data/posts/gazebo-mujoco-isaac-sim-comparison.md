仿真平台是机器人软件的开发与验证底座，但"仿真"一词掩盖了巨大差异：有的偏传感器与 ROS 集成，有的偏接触动力学与学习，有的偏 GPU 大规模并行。选错平台会让后续工作事倍功半。本篇对比四类主流平台，并厘清两组常被混淆的名字。物理引擎的数学细节见[[post:robot-simulation-physics-engines|物理引擎]]。

## 先厘清两组名字

```text
Gazebo Classic（gazebo11，数字版本）  ≠  新 Gazebo（gz-sim，字母版本，原 Ignition）
  Classic 2025-01 EOL，从未发布到 Jazzy/Noble
  新 Gazebo：Fortress/Harmonic（LTS）、Ionic、Jetty（LTS）

Isaac Sim（Omniverse 仿真器，PhysX）  ≠  Isaac Lab（其上的机器人学习框架，原 Orbit）
  Isaac Sim 提供渲染/物理/传感器
  Isaac Lab 提供任务环境、RL/模仿学习训练接口
```

[Orbit 论文](#/papers?kind=paper&target=pub-mittal-orbit-2023)即 Isaac Lab 的前身，明确建立在 Isaac Sim/PhysX 之上。把 Isaac Sim 与 Isaac Lab 混为一谈，或把 Gazebo Classic 插件用在新 Gazebo 上，都是常见错误。

## 四平台对比

| 平台 | 物理引擎 | GPU 并行 | 强项 | 典型用途 |
| --- | --- | --- | --- | --- |
| 新 Gazebo (gz-sim) | DART/Bullet/TPE 可插拔 | 弱 | ROS 2 集成、传感器、多机器人 | 导航/移动机器人/系统集成 |
| MuJoCo | 广义坐标 + 凸接触 | 弱（MJX 可 GPU） | 接触动力学快且稳、模型简洁 | 操作/控制/强化学习 |
| Isaac Sim | PhysX | 强 | 高保真渲染、传感器、数字孪生 | 感知/合成数据/高保真验证 |
| Isaac Lab | PhysX（经 Isaac Sim） | 强（数千环境） | 大规模并行 RL/模仿训练 | 策略学习、sim-to-real |

[Gazebo 论文](#/papers?kind=paper&target=pub-koenig-gazebo-2004)奠定其多机器人仿真定位；[MuJoCo 论文](#/papers?kind=paper&target=pub-todorov-mujoco-2012)强调基于模型控制的快速稳定接触仿真。

## 选型决策

```text
要验证 ROS 2 导航/移动机器人/传感器链路
  → 新 Gazebo（gz-sim + gz_ros2_control）

要训练接触丰富的操作策略、要快接触求解
  → MuJoCo（或 MJX 做 GPU 批量）

要高保真视觉/合成数据/数字孪生
  → Isaac Sim

要大规模并行 RL（数千环境）+ PhysX 接触
  → Isaac Lab
```

没有"最好"，只有"最匹配任务"。感知重渲染选 Isaac Sim，控制重接触选 MuJoCo，系统集成重 ROS 选 Gazebo，学习重并行选 Isaac Lab。

## 与 ros2_control / 学习栈的衔接

仿真平台通过 Hardware Component 接口接入 ros2_control（见[[post:ros2-control-hardware-interface|ros2_control]]），让同一控制器跑仿真与真机。学习栈则把仿真当作策略训练环境：R3 的[[post:sim-to-real-randomization-system-identification|域随机化与系统辨识]]正是为弥合仿真与真机差距。仿真物理引擎的接触/摩擦模型差异，是 sim-to-real gap 的重要来源。

## 调试与验证

- 仿真不发关节态：查仿真插件是否加载、ros2_control 是否 active。
- 接触穿透/抖动：查物理步长、求解器迭代、接触刚度（见[[post:robot-simulation-physics-engines|物理引擎]]）。
- 渲染与物理不同步：Isaac Sim 中渲染帧率与物理步长独立，需对齐时间戳。
- 版本不匹配：Gazebo Classic 插件不能用于新 Gazebo；Isaac Lab 版本须匹配 Isaac Sim 版本。

## 常见故障与限制

- 用 Gazebo Classic 教程配 Jazzy → 包不存在（Classic 未到 Noble）。
- 把 Isaac Sim 当学习框架直接用 → 缺任务/训练接口，需 Isaac Lab。
- 仿真接触参数与真机不符 → 策略迁移失败。
- 大规模并行时 GPU 显存不足 → 减环境数或降分辨率。

## 来源与延伸

- 官方：[新 Gazebo](https://gazebosim.org/docs)、[MuJoCo](https://mujoco.readthedocs.io/)、[Isaac Sim](https://docs.isaacsim.omniverse.nvidia.com/)、[Isaac Lab](https://isaac-sim.github.io/IsaacLab/)。
- 论文：[Gazebo](#/papers?kind=paper&target=pub-koenig-gazebo-2004)、[MuJoCo](#/papers?kind=paper&target=pub-todorov-mujoco-2012)、[Orbit/Isaac Lab](#/papers?kind=paper&target=pub-mittal-orbit-2023)。
- 物理引擎数学见[[post:robot-simulation-physics-engines|物理引擎]]；迁移见[[post:sim-to-real-randomization-system-identification|仿真迁移]]；数字孪生背景见[[post:digital-twin-manufacturing|数字孪生制造]]。
