工作站是机器人真正"干活"的地方：机器人本体只是执行机构，决定成败的是末端执行器、工装夹具、上下料接口、安全接口与 PLC 联锁。本篇把工作站拆成可校核的量，并给出一个用 Python 做节拍与抓取力预算的示例。

## 负载、惯量与工作范围校核

机器人数据表给出额定负载 `m_rated` 与额定惯量 `J_rated`，但真正要校核的是组合值：

```text
m_total = m_gripper + m_workpiece + m_tooling
J_total = J_gripper + m_gripper * d_g^2 + J_workpiece * d_w^2   （平行轴定理，对法兰轴）
要求:  m_total <= m_rated      J_total <= J_rated
加速度约束:  |a_tcp| <= a_max(m_total)    （负载越大，允许加速度越小）
```

抓取力不足是最常见的现场问题。平行夹爪在竖直搬运时需要的夹紧力：

```text
F_grip >= k_s * m * (g + a_max) / mu      （mu 为摩擦系数，取保守值；k_s 为安全系数，k_s >= 2）
```

## TCP、手眼与工件坐标链

机器人把工具中心点（TCP）从一个坐标系变换到另一个坐标系，整条链路是：

```text
T_base->tool  = T_base->flange(q) * T_flange->tool
T_base->part  = T_base->camera * T_camera->part
T_flange->tool = inv(T_base->flange) * T_base->camera * T_camera->tool     （手眼标定）
```

手眼标定求解的是 `AX = XB`，其中 `A` 是机器人法兰两次位姿之间的相对变换，`B` 是相机两次观测之间的相对变换，`X` 是法兰到相机（Eye-in-Hand）或相机到基座（Eye-to-Hand）的变换。标定质量直接决定视觉引导的绝对精度。[[post:camera-model-calibration-geometry|相机模型与标定]]讲内参，[[post:visual-grasping-graspnet-anygrasp-hand-eye|视觉抓取与手眼标定]]讲外参，站内实验室 [手眼标定](#/lab/hand-eye-calibration)可以拖动参数看退化条件。

## 用 Python 做节拍与抓取力预算

```python
import math

def grip_force(m, a_max, mu=0.3, k_s=2.0, g=9.81):
    return k_s * m * (g + a_max) / mu

def approach_time(distance, v_max, a_max):
    # 梯形速度曲线：先加速到 v_max，再匀速，再减速；距离不足时退化为三角形曲线
    d_acc = v_max ** 2 / (2 * a_max)
    if 2 * d_acc <= distance:
        return 2 * v_max / a_max + (distance - 2 * d_acc) / v_max
    return 2 * math.sqrt(distance / a_max)

# 5 kg 工件，最大加速度 2 m/s^2，摩擦系数 0.3
print('grip force N:', grip_force(5.0, 2.0))                        # 约 392 N
print('approach 0.3 m, 1 m/s, 4 m/s^2:', approach_time(0.3, 1.0, 4.0))  # 约 0.65 s
```

节拍预算把每一段的时间加起来，再与工艺时间取 `max`。若发现机器人是瓶颈，优先级是：缩短空行程（优化 Home 位与接近点）、提高加速度（受负载限制）、再考虑更换更大机器人。

## 工程限制与故障模式

- **电缆与气管拖链**：六轴机器人第 6 轴旋转范围常被拖链限制，规划时要检查正负 360 度的可达性。
- **工件公差**：来料位置偏差超出夹爪补偿范围会导致抓空或碰撞，视觉引导与到位检测必须覆盖最坏工况。
- **碰撞与过载**：伺服过载报警多数来自加速度设定过高或 TCP 惯量被低估。
- **安全接口**：工作站必须把安全 PLC 或驱动器的 STO 信号接入机器人，急停与安全门不是"软联锁"。功能安全回路的设计与验证必须由专业人员按适用标准完成。

## 末端执行器对比

| 类型 | 适用工件 | 优势 | 限制 |
| --- | --- | --- | --- |
| 平行夹爪 | 规则几何、有平行面 | 夹紧力可控、成本低 | 形状敏感、易夹伤 |
| 真空吸盘 | 平面或光滑表面（玻璃、钣金） | 轻量、快速 | 需要密封，多孔材料失效 |
| 电动多指或软爪 | 异形、易碎 | 适应性高 | 节拍慢、成本高 |
| 磁力或专用工装 | 磁性材料、特定工序 | 结构简单 | 通用性差 |

[Haddadin 2009](#/papers?kind=paper&target=pub-haddadin-safe-robots-2009) 通过碰撞测量分析了人与机器人接触的安全需求；[Villani 2018](#/papers?kind=paper&target=pub-villani-hrc-survey-2018) 综述了工业场景人机协作的安全、交互接口与应用；[El Zaatari 2019](#/papers?kind=paper&target=pub-elzaatari-cobot-programming-2019) 对比了协作机器人从传统编程到示教与传感编程的多种方式。

## 与 R1–R5 的关联

- [[post:robot-inverse-kinematics-jacobian-singularity|逆运动学、雅可比与奇异性]]决定 TCP 能否在目标位姿被解算。
- [[post:moveit2-planning-scene-execution|MoveIt 2 规划场景与执行]]是工作站级运动规划的软件落点。
- [[post:ros2-control-hardware-interface|ros2_control 硬件接口]]说明如何把关节级伺服接入统一控制器。

## 小结

工作站设计的核心是把"机器人能不能做"拆成负载、惯量、速度、加速度、抓取力、坐标链与节拍七个可校核量。校核通过后再谈程序与节拍优化，否则只是在错误的瓶颈上花时间。
