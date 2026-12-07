规划器要做碰撞检测、控制器要算雅可比、仿真器要生成刚体、可视化要画模型——它们都需要同一份机器人几何与坐标描述。ROS 生态用 URDF/Xacro/SRDF 描述模型，用 TF2 维护运行期坐标变换。模型描述错了，上层算法再对也白搭。本篇是[[post:robot-software-engineering-panorama|软件工程全景]]的几何基础层，与[[post:robot-lie-groups-se3-kinematics|李群与空间运动学]]的数学表示衔接。

## URDF：连杆与关节的树

URDF（Unified Robot Description Format）用 XML 描述一棵刚体树：link（连杆，含惯性、视觉、碰撞几何）与 joint（关节，含类型、父子、轴、限位）。

```xml
<link name="link1">
  <inertial><mass value="2.0"/>
    <inertia ixx="0.01" ixy="0" ixz="0" iyy="0.01" iyz="0" izz="0.01"/></inertial>
  <visual><geometry><cylinder radius="0.04" length="0.4"/></geometry></visual>
  <collision><geometry><cylinder radius="0.04" length="0.4"/></geometry></collision>
</link>
<joint name="joint1" type="revolute">
  <parent link="base_link"/><child link="link1"/>
  <axis xyz="0 0 1"/>
  <limit lower="-2.6" upper="2.6" effort="50" velocity="1.5"/>
</joint>
```

关节类型：revolute（有限位旋转）、continuous（无限位旋转）、prismatic（移动）、fixed（固定）。URDF 是树，不能表达闭链；闭链机构需额外约束或改用 SDF。

## Xacro：可参数化的 URDF

手写 URDF 重复且易错。Xacro 用宏、属性与数学表达式生成 URDF：

```xml
<xacro:property name="arm_len" value="0.4"/>
<xacro:macro name="arm_link" params="name length">
  <link name="${name}">
    <visual><geometry><cylinder radius="0.04" length="${length}"/></geometry></visual>
  </link>
</xacro:macro>
<xacro:arm_link name="link1" length="${arm_len}"/>
```

`xacro model.xacro` 展开为纯 URDF。改一个参数即可缩放整臂，避免多处不一致。

## SRDF：语义补充

URDF 只有几何，没有"哪些连杆之间不必检测碰撞""哪个位形是 home""末端执行器是哪个"。SRDF（Semantic Robot Description Format）补充这些语义：group（规划组）、group_state（命名位形）、disable_collisions（免检碰撞对）、end_effector。MoveIt 2 的 Planning Scene 依赖 SRDF 的免检表来避免相邻连杆误报碰撞。

## TF2：运行期坐标变换树

模型描述给出静态结构，TF2 维护运行期各坐标系随时间的变换。每个变换带时间戳，订阅方可查询"某时刻 camera_link 到 base_link 的变换"。

```python
from tf2_ros import Buffer, TransformListener
buf = Buffer(); TransformListener(buf, node)
# 查询目标时刻的变换（外推/插值由 TF2 处理）
tf = buf.lookup_transform('base_link', 'camera_link', stamp, timeout)
```

TF2 是一棵树（每个 frame 只有一个父），保证变换唯一。感知位姿在相机系、规划在基座系、执行在关节空间，全靠 TF2 串联。时间戳不同步会导致用错时刻的变换——这是[[post:camera-model-calibration-geometry|相机标定]]与手眼标定之外的另一类系统误差。

```text
base_link ──(joint1)── link1 ──(joint2)── link2 ──(fixed)── tool0
   └──(fixed)── camera_link ──(感知估计)── object_frame
TF2 查询：object_frame → base_link = T_base_camera · T_camera_object
```

## 模型驱动与一致性

[RobotML](#/papers?kind=paper&target=pub-dhouib-robotml-2012) 这类模型驱动语言试图用统一 DSL 设计、仿真、部署机器人应用，跨中间件生成代码。工程上更朴素的一致性原则是：URDF 是规划、控制、仿真、可视化的单一几何权威源，任何一方私改几何都会引入不一致。综合案例的 2R 臂连杆长度 L1=0.40、L2=0.35 m 就是这种单一参数源的简化体现。

## 调试方法

```bash
ros2 run xacro xacro model.xacro          # 展开检查
check_urdf model.urdf                      # 校验树结构
ros2 run tf2_tools view_frames             # 导出 TF 树 PDF
ros2 run tf2_ros tf2_echo base_link tool0  # 实时看变换
```

- 碰撞误报：检查 SRDF disable_collisions 是否覆盖相邻连杆。
- TF 报错 "frame does not exist"：查 frame_id 拼写与发布节点是否存活。
- TF 外推失败：查时间戳同步与 lookup 的 timeout。

## 常见故障与限制

- URDF 惯性张量缺省或为零 → 仿真动力学异常。
- 用 URDF 表达闭链 → 无法描述，需 SDF 或约束。
- TF 多父节点 → 树断裂，变换不唯一。
- 视觉几何与碰撞几何不一致 → 看着没碰其实碰了。

## 来源与延伸

- 官方：ROS 2 Jazzy [URDF](https://docs.ros.org/en/jazzy/Tutorials/Intermediate/URDF/URDF-Main.html)、[TF2](https://docs.ros.org/en/jazzy/Tutorials/Intermediate/Tf2/Tf2-Main.html)；[MoveIt 2 SRDF](https://moveit.picknik.ai/)。
- 论文：[RobotML 模型驱动](#/papers?kind=paper&target=pub-dhouib-robotml-2012)。
- 数学表示见[[post:robot-lie-groups-se3-kinematics|李群与空间运动学]]与[[post:robot-inverse-kinematics-jacobian-singularity|逆运动学与奇异性]]；感知坐标链路见[[post:robot-visual-grasping-ur5-system-design|UR5 视觉抓取系统]]；碰撞检测见[[post:robot-collision-detection-realtime-planning|碰撞检测与实时规划]]。
