# 视觉抓取系统工程实践：UR5、固定相机与闭环执行

> **声明**：本文使用公开技术资料（ROS 2、MoveIt 2、`Universal_Robots_ROS2_Driver`）与合成教学数值案例说明系统工程设计，不连接或控制真实硬件设备，不代表实机部署验收结论。

---

## 1. 固定顶部相机（Eye-to-Hand）系统架构

在常见 UR5 桌面分拣工位中，RGB-D 相机固定安装在工作台上方支架上（**Eye-to-Hand**，与相机装在机械臂末端的 Eye-in-Hand 严格区分）：

```text
[固定顶部 RGB-D] ──(内参 K, D)──► [目标检测/分割 + 深度/点云] ──► T_camera_grasp
                                                                       │
[标定好的 T_base_camera] ──────────────────────────────────────────────▼
                                                    T_base_grasp = T_base_camera · T_camera_grasp
                                                                       │
[固定夹爪偏置 T_grasp_tcp] ────────────────────────────────────────────▼
                                                    T_base_tcp = T_base_grasp · T_grasp_tcp
                                                                       │
[MoveIt 2 (IK + 碰撞体 + 轨迹规划)] ──► [ur_robot_driver / 力控 / 夹爪反馈]
```

---

## 2. 坐标系与刚体变换矩阵的严格定义

为防止矩阵乘法顺序或求逆方向写反，本文统一约定符号 **`T_A_B` 表示将坐标系 `{B}` 中的点/位姿变换到坐标系 `{A}` 中**（`p_A = T_A_B · p_B`）：

- `T_base_camera`：通过 Eye-to-Hand 手眼标定得到的**固定常数变换**，把相机系 `{camera}` 坐标变换到机械臂基座系 `{base}`；
- `T_camera_grasp`：由抓取检测算法在相机系下输出的目标夹爪指尖抓取位姿 `{grasp}`；
- `T_grasp_tcp`：由夹爪机械图纸或工具标定确定的**工具中心点（TCP/法兰末端）相对指尖抓取点的固定变换**（若已知 `T_tcp_grasp`，则 `T_grasp_tcp = (T_tcp_grasp)⁻¹`，不可在未求逆的情况下直接右乘）。

因此完整目标位姿链为：

```text
T_base_grasp = T_base_camera · T_camera_grasp
T_base_tcp   = T_base_grasp  · T_grasp_tcp
```

> **已实际执行的合成数值算例（Python 校验通过）**：
> 设顶部固定相机光心位于基座 `(0.50, 0.00, 1.10) m`，相机朝向桌面下方（`X_cam = +X_base, Y_cam = -Y_base, Z_cam = -Z_base`，旋转矩阵行列式 `+1`）。
> 视觉抓取模块在相机系测得目标抓取位姿 `p_cam = (0.04, -0.05, 0.72) m`（姿态与相机同向），夹爪指尖位于 TCP 沿 `+Z_tcp` 方向 `0.16 m` 处（故 `T_grasp_tcp` 平移为 `(0, 0, -0.16) m`）：
> 1. `p_base_grasp = T_base_camera · [0.04, -0.05, 0.72, 1]^T = (0.5400, 0.0500, 0.3800) m`；
> 2. `p_base_tcp   = T_base_grasp  · [0.00,  0.00, -0.16, 1]^T = (0.5400, 0.0500, 0.5400) m`。
> 注意不可交换 `T_base_camera` 与 `T_camera_grasp` 的乘法顺序，也不可把 Eye-in-Hand 的 `T_flange_camera` 直接套用在这里。

---

## 3. ROS 2、MoveIt 2 与轨迹规划链路

在基于 ROS 2 与 `Universal_Robots_ROS2_Driver`（Apache 2.0）的工程架构中：
1. **状态与 TF 树**：驱动通过 `ros2_control` 以固定控制周期上报 6 轴关节角，发布 `base_link → tool0` 实时 TF，静态节点发布标定后的 `base_link → camera_color_optical_frame`。
2. **两段式规划（Pre-Grasp → Grasp）与 `computeCartesianPath` 契约**：先由 MoveIt 2（OMPL / Pilz 工业规划器）在完整场景碰撞体（桌面、相机支架、围栏、点云 OctoMap）约束下规划到沿抓取接近轴后退 `8–12 cm` 的 `Pre-Grasp` 位姿，再调用 `MoveGroupInterface::computeCartesianPath` 生成沿接近轴的笛卡尔几何路径。需严格遵守 MoveIt 2 官方接口语义：
   - **`computeCartesianPath` 仅计算运动学几何路径，不自动保证恒定笛卡尔速度**，执行前必须经过时间参数化（如 TOTG / IPTP 或 Ruckig 平滑）分配时间戳、速度与加速度；
   - **路径完成比例（`fraction`）门禁**：仅当 `fraction == 1.0`（或明确达到任务要求的完整路径阈值）且通过碰撞检测、关节限位与跳变阈值核验后才允许下发执行，**绝不可把部分路径直接当作完整可执行轨迹**；随后闭合夹爪并垂直抬升（[[post:arm-trajectory-planning|机械臂轨迹规划]]）。

---

## 4. IBVS 与 PBVS 视觉伺服闭环

对于移动目标或要求亚毫米精细对准的场景，开环“看一次抓一次（Look-Then-Move）”往往不足，需引入经典视觉伺服（[Chaumette & Hutchinson, 2006](#/papers?kind=paper&target=pub-visual-servoing-2006)）：

| 类型 | 误差定义空间 | 控制律核心 | 优势与局限 |
| --- | --- | --- | --- |
| **IBVS（基于图像）** | 二维图像特征误差 `e = s - s*` | 经典相机运动形式 `v_c = -λ · L̂_s^+ · (s - s*)` | 对内参与手眼粗误差更鲁棒；`L_s` 仅局部有效，大旋转下可能退化或导致特征出视野 |
| **PBVS（基于位姿）** | 三维 `SE(3)` 空间位姿误差 | 直接在三维任务空间控制目标相对位姿趋近零 | 三维路径直观；但高度依赖标定与 6D 位姿估计精度，且特征可能中途移出视野 |

**Eye-to-Hand 固定相机关键修正**：经典 IBVS 公式 `v_c = -λ · L̂_s^+ · (s - s*)` 中的 `v_c` 是**相机自身运动的速度旋量（Eye-in-Hand 语义）**。在固定顶部相机（Eye-to-Hand）场景下，相机静止、目标位置在视野中固定而机械臂末端运动，若直接按经典相机速度控制律下发指令会导致运动方向符号错误与坐标系失配。

对于固定目标、静止相机与局部可微前提，更直接且不易写错符号的表述是追踪**机器人末端或夹爪上的特征点**，由正运动学经手眼变换投影到图像平面：

```text
p_C(q) = R_C_B · p_B(q) + t_C_B
s      = projection(p_C)
ṡ      = J_projection(p_C) · R_C_B · J_point(q) · q̇
```

其中 `(R_C_B, t_C_B)` 为从基座系 `{B}` 到固定相机系 `{C}` 的外参，**`J_point(q)` 为该末端特征点在基座系中的位置雅可比（已包含特征点相对末端原点的偏置杠杆臂影响 `ω × r`）**，`J_projection(p_C)` 为透视投影雅可比。若在表述中沿用经典图像交互矩阵 `L_s`，则必须明确**相机运动与观测目标相对相机运动的符号相反**（`ṡ = -L_s · V_feature_in_cam`，即把末端特征相对相机的速度旋量取反后再代入）。两类方法均受限于**局部收敛性、工作空间边界与奇异构型**，工业上常配合末端力/力矩限制（[[post:force-compliance-control|机械臂力控与柔顺控制]]）。

---

## 5. 误差预算、失败恢复与安全边界

> 说明：下表中的 `0.5 px`、`2 mm`、`0.5°`、`3–5 mm` 等数值均为**教学设计示例量级**，并非通用行业验收标准；实际产线指标必须根据具体工件公差、夹爪指尖容差与工艺节拍单独制定。

| 误差来源 | 教学设计示例指标 | 验证与失败恢复方法 |
| --- | --- | --- |
| **相机内参 + 去畸变** | 重投影 RMSE `< 0.5 px`（示例） | 独立已知间距靶标三维距离复测 |
| **Eye-to-Hand 手眼标定** | 平移 `< 2 mm`，旋转 `< 0.5°`（示例） | 在 [手眼标定实验室](#/lab/hand-eye-calibration) 验证 `AX=XB` 可观测性，并用末端探针轻触已知网格点核验 |
| **深度与分割边缘** | 腐蚀边缘 + 中值滤波 `< 3–5 mm`（示例） | 对反光/透明物体接入多帧或结构化约束 |
| **系统延迟与抓取状态闭环** | 急停/电子围栏 + 联合抓取确认 | 抓取成功判定不能仅看单一夹爪行程，应结合**夹爪几何与目标预期尺寸比对、手指电机电流/力反馈，以及抬升后的必要视觉确认**；判定抓空时退回安全高度重试 |

---

## 参考文献

1. Chaumette F., Hutchinson S. *Visual servo control. I. Basic approaches*. IEEE Robotics & Automation Magazine, 2006. DOI: `10.1109/MRA.2006.250573` | [站内条目](#/papers?kind=paper&target=pub-visual-servoing-2006)
2. Universal Robots. *Universal_Robots_ROS2_Driver*. [Universal Robots ROS 2 Driver](https://github.com/UniversalRobots/Universal_Robots_ROS2_Driver)
3. MoveIt 2 `MoveGroupInterface` API Reference (`computeCartesianPath`). [moveit.picknik.ai](https://moveit.picknik.ai/main/api/html/classmoveit_1_1planning__interface_1_1MoveGroupInterface.html)

验证学习策略接入同类固定相机工位时，可结合[[post:sim-to-real-randomization-system-identification|辨识与迁移]]及[[post:robot-policy-inference-deployment|动作队列与失效测试]]。
