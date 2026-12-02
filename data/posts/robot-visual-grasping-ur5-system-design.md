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
2. **两段式规划（Pre-Grasp → Grasp）**：先由 MoveIt 2（OMPL / Pilz 工业规划器）在完整场景碰撞体（桌面、相机支架、围栏、点云 OctoMap）约束下规划到沿抓取接近轴后退 `8–12 cm` 的 `Pre-Grasp` 位姿，再切换至笛卡尔直线插补（`computeCartesianPath`）匀速接近 `Grasp` 位姿，最后执行闭合夹爪并垂直抬升（[[post:arm-trajectory-planning|机械臂轨迹规划]]）。

---

## 4. IBVS 与 PBVS 视觉伺服闭环

对于移动目标或要求亚毫米精细对准的场景，开环“看一次抓一次（Look-Then-Move）”往往不足，需引入经典视觉伺服（[Chaumette & Hutchinson, 2006](#/papers?kind=paper&target=pub-visual-servoing-2006)）：

| 类型 | 误差定义空间 | 控制律核心 | 优势与局限 |
| --- | --- | --- | --- |
| **IBVS（基于图像）** | 二维图像特征误差 `e = s - s*` | `v_c = -λ · L̂_s^+ · (s - s*)` | 对相机内参和手眼粗误差鲁棒；但图像雅可比/交互矩阵 `L_s` 仅局部有效，大旋转下可能退化或把特征点移出视野 |
| **PBVS（基于位姿）** | 三维 `SE(3)` 空间位姿误差 | 直接在三维空间控制相机/末端沿直线趋近目标位姿 | 三维路径直观；但严重依赖外参标定与目标 6D 位姿估计精度，且图像特征可能中途跑出视野 |

两类方法均受限于**局部收敛性、机械臂工作空间边界与关节奇异点**，工业上通常在末端配备保护性力/力矩限制（[[post:force-compliance-control|机械臂力控与柔顺控制]]）。

---

## 5. 误差预算、失败恢复与安全边界

| 误差来源 | 典型量级控制目标 | 验证方法 |
| --- | --- | --- |
| **相机内参 + 去畸变** | 重投影 RMSE `< 0.5 px` | 独立已知间距靶标三维距离复测 |
| **Eye-to-Hand 手眼标定** | 平移 `< 2 mm`，旋转 `< 0.5°` | 在 [手眼标定实验室](#/lab/hand-eye-calibration) 验证 `AX=XB` 可观测性，并用末端探针轻触已知网格点核验 |
| **深度与分割边缘** | 腐蚀边缘 + 中值滤波 `< 3–5 mm` | 对反光/透明物体接入多帧或结构化约束 |
| **系统延迟与安全边界** | 急停/安全区域电子围栏、夹爪宽度/电流状态闭环 | 夹爪闭合后读取手指行程 `w_fb`：若 `w_fb ≈ 0` 说明抓空，立即退回安全高度重试 |

---

## 参考文献

1. Chaumette F., Hutchinson S. *Visual servo control. I. Basic approaches*. IEEE Robotics & Automation Magazine, 2006. DOI: `10.1109/MRA.2006.250573` | [站内条目](#/papers?kind=paper&target=pub-visual-servoing-2006)
2. Universal Robots. *Universal_Robots_ROS2_Driver*. [Universal Robots ROS 2 Driver](https://github.com/UniversalRobots/Universal_Robots_ROS2_Driver)
3. MoveIt 2 Documentation. [moveit.ros.org](https://moveit.ros.org/)
