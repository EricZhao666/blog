# 从视觉感知到机械臂抓取：GraspNet、AnyGrasp与手眼标定

在 [[post:robot-grasping-survey|机械臂抓取技术综述]] 中，我们讨论过抓取从解析力闭合向数据驱动检测的演进。然而在实际机器人系统里，模型预测出“图像或点云里的一个抓取框”只是第一步——如果不能把相机坐标系下的 6-DoF 抓取位姿精确变换到机械臂基座坐标系，并结合运动规划与接触力控制完成闭环执行，再高的网络离线分数也无法转化为可靠抓取。

本文围绕**“点云 6-DoF 抓取检测（GraspNet-1Billion / AnyGrasp）+ 手眼标定 SE(3) 变换 + 碰撞与控制执行”**这条完整链路展开技术拆解。

## 1. 研究背景与问题定义

### 1.1 为什么平面 4-DoF 抓取不够用

早期视觉抓取方法（如 Cornell / Jacquard 数据集上的 2D 平面抓取框 `(x, y, w, h, θ)`）隐含了“相机垂直桌面俯拍、夹爪竖直向下接近”的假设。在桌面散乱堆叠（bin-picking）、侧向取放货架或斜角插入场景中，夹爪必须具备完整的三维位置与三维姿态自由度：

- **6-DoF 抓取位姿**：`G = (R, t) ∈ SE(3)`，其中 `t ∈ R³` 为夹爪参考点位置，`R ∈ SO(3)` 为接近方向（approach）与指尖开合方向（binormal）。
- **7-DoF 广义抓取表示**：在 `SE(3)` 基础上增加夹爪开合宽度 `w ∈ [0, w_max]`（如 GraspNet-1Billion 与 AnyGrasp 采用 `(R, t, w)` 及抓取质量分数 `s`）。

### 1.2 从相机坐标到机器人基座的刚体变换

感知网络输出的抓取位姿通常定义在**相机坐标系 `{C}`** 下，即 `^C T_G ∈ SE(3)`；而机械臂逆运动学求解的是**末端法兰 `{E}`** 相对于**机器人基座 `{B}`** 的目标位姿 `^B T_E`。连接两者的桥梁正是手眼标定矩阵：

1. **Eye-in-Hand（眼在手上）**：相机固连于机械臂末端，未知恒定外参为 `^E T_C`：

```text
^B T_G = ^B T_E · ^E T_C · ^C T_G
```

2. **Eye-to-Hand（眼在手外）**：相机固定在工位支架上，未知恒定外参为 `^B T_C`：

```text
^B T_G = ^B T_C · ^C T_G
```

标定误差会直接叠加在最终指尖定位上：若相机距目标 `0.8 m`，`1°` 的旋转标定偏差即可造成约 `0.8 × sin(1°) ≈ 14 mm` 的末端位置偏移，足以导致窄指尖夹爪漏抓或撞击工件。

## 2. 技术原理：GraspNet-1Billion 与 AnyGrasp

### 2.1 GraspNet-1Billion：大规模基准与可微力闭合评价

[GraspNet-1Billion](#/papers?kind=paper&target=pub-graspnet-1b-2020)（Fang et al., CVPR 2020 正式会议版；早期 2019-12 arXiv 预印本 `arXiv:1912.13470` 题为 *GraspNet: A Large-Scale Clustered and Densely Annotated Dataset for Object Grasping*）解决了 6-DoF 抓取长期缺乏统一真实数据与物理一致评价指标的瓶颈：

- **数据规模**：包含 190 个真实杂乱桌面场景、88 个日常物体、97,280 帧 RGB-D 图像（RealSense D435 与 Kinect Azure），并利用物体精确 3D 模型和力闭合分析自动标注超过 10 亿个 6-DoF 抓取候选。
- **端到端网络结构**：输入单视角点云，先用 PointNet++ 提取局部几何特征并预测可能抓点（ApproachNet 评估各接近方向的抓取概率），再围绕每个候选抓点构建局部圆柱体区域（Cylinder Grouping）并由 OperationNet 与 ToleranceNet 联合回归夹爪平面内旋转角、抓取深度、宽度以及抓取置信度。
- **解析评估协议**：与仅靠人工标注 IoU 的 2D 指标不同，GraspNet-1Billion 在测试时结合物体精确位姿与摩擦系数（`μ` 取不同阈值）计算解析力闭合得分（AP_μ），衡量预测抓取在物理力学上的抗扰动能力。

### 2.2 AnyGrasp：时空联合感知与动态抓取追踪

[AnyGrasp](#/papers?kind=paper&target=pub-anygrasp-2023)（Fang et al., IEEE T-RO 2023）在 GraspNet-1Billion 的基础上针对实际部署痛点进行了两项核心升级：

1. **空间几何密集表示与重心先验**：
   - 采用稀疏 3D 卷积（Minkowski Engine）处理全场景点云，直接对每个空间体素输出多方向抓取密度场。
   - 显式引入物体质心估计与几何对称性先验，缓解纯局部接触几何导致的“抓在细长物体边缘而发生翻转”问题。
2. **时间域连续抓取追踪（Temporal Grasp Tracking）**：
   - 单帧 RGB-D 点云存在深度缺失、飞点抖动与局部遮挡，相邻帧单独推理常导致候选位姿在多模态解之间剧烈跳变。
   - AnyGrasp 在特征空间中利用跨帧点云运动关联追踪候选抓取，保证动态输送带或相机移动过程中的位姿时间连续性。
   - 论文报告在真实机械臂对未见物体的动态抓取实验中取得 93.3% 成功率（具体取决于测试集、物体材质与相机视角，不能跨硬件平台直接横向对比）。

### 2.3 架构示意：三维点云抓取与坐标系流转

```text
RGB-D 相机帧 (Depth + RGB + 内参 K)
   │
   ▼  反投影点云 P_C ⊂ R^(N×3)
[3D 骨干特征提取 (PointNet++ / Sparse Conv)]
   │
   ├──► 抓点与接近向量预测 (Approach / Centerness)
   │         │
   │         ▼  Cylinder Grouping 局部体素聚合
   ├──► 7-DoF 参数头 (In-plane Angle, Depth, Width, Score)
   │
   ▼  候选集 { ^C T_G_i, w_i, s_i }
[手眼外参变换 (^E T_C 或 ^B T_C) + 台面/机械臂碰撞过滤]
   │
   ▼  运动学可达性筛选 + 预抓取(Pre-grasp)退避位姿
[轨迹规划 (MoveIt2 / S-Curve) → 接近 → 夹爪闭合/力控监测]
```

## 3. 数学表达：手眼标定 AX = XB 与抓取评分

### 3.1 手眼标定的李群方程

在 Eye-in-Hand 配置下，机械臂驱动标定板（如 ChArUco / AprilTag）处于静止状态，移动机械臂到第 `i` 与第 `j` 个位姿。记基座到末端变换为 `A_k = ^B T_{E,k}`，相机到标定板变换为 `B_k = ^C T_{O,k}`，待求手眼外参为 `X = ^E T_C`：

```text
^B T_O = A_i · X · B_i = A_j · X · B_j
令 A_ij = A_j^(-1) · A_i,   B_ij = B_j · B_i^(-1)
则有标准 Sylvester 李群方程：A_ij · X = X · B_ij
```

将该方程分解为旋转部分 `SO(3)` 与平移部分 `R³`：

```text
R_A · R_X = R_X · R_B
(R_A - I) · t_X = R_X · t_B - t_A
```

关于该方程的经典求解（Tsai-Lenz 两步法、Park-Martin 李代数 `so(3)` 闭式解、Daniilidis 对偶四元数法）以及**旋转轴共线退化、180° 符号歧义与可观测性条件**，可直接在站内交互实验室 [[post:robotics-embodied-ai-panorama|全景入口]] 链接的 [手眼标定与三维坐标变换实验室](#/lab/hand-eye-calibration) 与 [手眼标定数学说明](file:///docs/labs/HAND_EYE_CALIBRATION_MATH.md) 中通过合成数据直观验证。

### 3.2 抓取候选过滤与预抓取退避算法流程

下面的伪代码展示了从相机输出到安全抓取规划的完整决策管线（**概念示例，未在实机运行**）：

```python
# 概念示例伪代码（未运行）：6-DoF 抓取过滤与执行流水线
def select_and_plan_grasp(
    candidates_cam,      # [(T_C_G, width, score), ...]
    T_B_E_curr,          # 当前机械臂末端在基座下的位姿 4x4 SE(3)
    T_hand_eye,          # 已标定外参（Eye-in-Hand: T_E_C；Eye-to-Hand: T_B_C）
    eye_in_hand=True,
    pre_grasp_offset=0.08
):
    ranked = sorted(candidates_cam, key=lambda c: c[2], reverse=True)
    for T_C_G, width, score in ranked:
        if width > GRIPPER_MAX_WIDTH or score < SCORE_THRESHOLD:
            continue
        # 1. 坐标变换至机器人基座系 {B}
        T_B_G = (T_B_E_curr @ T_hand_eye @ T_C_G) if eye_in_hand else (T_hand_eye @ T_C_G)
        # 2. 沿接近轴（通常为局部 Z 轴负向）后退构造预抓取位姿
        T_pre = T_B_G @ se3_translate(0.0, 0.0, -pre_grasp_offset)
        # 3. 环境点云碰撞检查与逆运动学可达性校验
        if collision_free(T_pre, width) and collision_free(T_B_G, width):
            q_pre = solve_ik(T_pre)
            q_grasp = solve_ik(T_B_G)
            if q_pre is not None and q_grasp is not None:
                return q_pre, q_grasp, width
    return None
```

## 4. 工程适用条件、真实局限与风险

### 4.1 许可证与商用边界

- **GraspNet / GraspNetAPI / graspnet-baseline**：`graspnetAPI` 仓库为 **MIT**；`graspnet-baseline` 代码与权重遵循上海交通大学**学术/非营利非商用研究许可**（`GRASPNET-BASELINE SOFTWARE LICENSE AGREEMENT`）；`GraspNet-1Billion` 数据集遵循官方非商用研究条款（核实于 2026-12-02）。
- **AnyGrasp SDK**：官方以绑定硬件指纹的闭源授权文件形式分发（Machine-Locked Research License），仅限非商业学术研究，**不可直接用于商业产线量产交付**。

### 4.2 传感器与物理局限

1. **透明、高反光与纯黑材质**：结构光与双目红外 RGB-D 相机在玻璃、金属高光或吸光黑色塑料表面会产生大面积深度空洞，导致点云抓取网络失效，需配合多视角融合、偏振/条纹光相机或触觉闭环（见 [[post:robot-grasping-survey|机械臂抓取技术综述]]）。
2. **手眼标定退化与温漂**：标定采集中若末端旋转轴过于单一（如仅绕同一轴旋转），`R_A` 旋转轴张成的矩阵条件数急剧恶化，平移外参 `t_X` 将不可观测；现场长期运行后相机支架微变形也会使外参漂移。
3. **缺少语义与后续操作意图**：纯几何抓取只回答“哪里能抓稳”，不回答“应该抓物体哪一端才能接着倒水或装配”。这类语义与任务约束正逐渐由 [[post:vla-architecture-vision-llm-action-head|VLA 架构]] 或语言条件化抓取网络承接。
4. **安全控制边界**：视觉抓取算法与轨迹规划器不能替代符合工业安全标准的硬限位、力矩安全监控与安全 PLC（如 ISO 10218 / ISO/TS 15066 要求）。

## 5. 与已有知识内容的关系

- 理论与实验衔接：可结合课程 [GRCNN 抓取检测](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CGRCNN-%E6%8A%93%E5%8F%96%E6%A3%80%E6%B5%8B) 与 [MECH7010 机器人学](#/course/%E9%A6%99%E6%B8%AF%E5%A4%A7%E5%AD%A6%7CMECH7010-%E6%9C%BA%E5%99%A8%E4%BA%BA%E5%AD%A6) 理解从 2D 像素抓取到 6-DoF 刚体变换的演进。
- 交互实验验证：[手眼标定与三维坐标变换实验室](#/lab/hand-eye-calibration) 与 [二连杆机器人运动学实验室](#/lab/robot-2r) 分别验证外参求解与逆运动学可达性。
- 后续控制执行：抓取接触阶段的柔顺控制与单轴加减速约束见 [[post:force-compliance-control|机械臂力控与柔顺控制]] 与 [[post:arm-trajectory-planning|机械臂轨迹规划简述]]。

## 6. 参考文献与原始链接

1. Fang H.-S., Wang C., Gou M., Lu C. *GraspNet-1Billion: A Large-Scale Benchmark for General Object Grasping*. CVPR 2020 正式会议版（DOI: `10.1109/CVPR42600.2020.01146`；早期 2019-12 预印本为 *GraspNet: A Large-Scale Clustered and Densely Annotated Dataset for Object Grasping*, [arXiv:1912.13470](https://arxiv.org/abs/1912.13470)） | [站内论文条目](#/papers?kind=paper&target=pub-graspnet-1b-2020)
2. Fang H.-S., Wang C., Fang H., et al. *AnyGrasp: Robust and Efficient Grasp Perception in Spatial and Temporal Domains*. IEEE Transactions on Robotics, 2023. [arXiv:2212.08333](https://arxiv.org/abs/2212.08333) | DOI: `10.1109/TRO.2023.3281153` | [站内论文条目](#/papers?kind=paper&target=pub-anygrasp-2023)
3. Park F. C., Martin B. J. *Robot sensor calibration: solving AX = XB on the Euclidean group*. IEEE Transactions on Robotics and Automation, 1994.
4. Daniilidis K. *Hand-eye calibration using dual quaternions*. IJRR, 1999.
5. 官方项目与仓库：[GraspNet 官方页](https://graspnet.net/) | [graspnetAPI](https://github.com/graspnet/graspnetAPI) | [anygrasp_sdk](https://github.com/graspnet/anygrasp_sdk)
- R2 视觉与抓取延伸：[[post:camera-model-calibration-geometry|相机模型、畸变与标定的数学原理]]、[[post:6d-grasp-detection-contact-graspnet-anygrasp|六自由度机器人抓取：Contact-GraspNet、GraspNet与AnyGrasp]]、[[post:robot-visual-grasping-ur5-system-design|视觉抓取系统工程实践：UR5、固定相机与闭环执行]]
