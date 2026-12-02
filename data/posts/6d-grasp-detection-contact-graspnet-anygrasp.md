# 六自由度机器人抓取：Contact-GraspNet、GraspNet与AnyGrasp

## 1. 为什么需要六自由度（SE(3)）抓取？

当物体侧卧在杂乱料箱、靠墙摆放或需要从侧面抓取杯柄/货架深处物品时，垂直向下的 4-DoF 平面抓取受限于单一接近方向，极易与周边容器壁发生碰撞或无法形成稳定力闭合。**6-DoF 抓取**直接在三维空间 `SE(3)` 中搜索夹爪位姿 `(R, t)` 及开合宽度 `w`。

---

## 2. Contact-GraspNet、GraspNet-1Billion 与 AnyGrasp 对比

| 方法 | 核心几何表示 | 关键技术特点 | 许可与开放边界（2026-12-02） |
| --- | --- | --- | --- |
| **[Contact-GraspNet](#/papers?kind=paper&target=pub-contact-graspnet-2021)** (`2103.14127`, ICRA 2021) | 将可见点云上的每个 3D 点作为**夹爪潜在接触点** | 把 6-DoF 抓取降维锚定为“接触点 + 基线方向 + 接近方向 + 宽度”（每点 4-DoF），PointNet++ 主干无需体素化 | NVIDIA Source Code License（非商用研究） |
| **[GraspNet-1Billion](#/papers?kind=paper&target=pub-graspnet-1b-2020)** (`10.1109/CVPR42600.2020.01146`, CVPR 2020；预印本 `arXiv:1912.13470`) | 97,280 张真实 RGB-D 与 10 亿+ 6-DoF 抓取标注 | 提出基于物体精准位姿与摩擦系数 `μ` 的解析力闭合评价协议（`AP_μ`），端到端接近向量+旋转评分网络 | `graspnetAPI` 为 MIT；`graspnet-baseline` 代码/权重为上海交通大学学术与非营利机构**非商用研究许可**；数据集遵循官方非商用条款 |
| **[AnyGrasp](#/papers?kind=paper&target=pub-anygrasp-2023)** (`2212.08333`, IEEE T-RO 2023) | 时空连续 7-DoF（`(R, t, w)` + 时序一致性） | 在 GraspNet 基础上引入**柱面分组（Cylinder Grouping）**、重心感知评分与跨帧抓取轨迹跟踪 | 受控机器指纹绑定 SDK（非商用/需授权） |

---

## 3. 工程候选筛选：抓取评分高 ≠ 规划可行

网络输出的前 50 个高分 `SE(3)` 抓取候选，在送入机械臂执行前必须经过**四级物理可行性过滤**：

1. **夹爪几何与场景碰撞检测（Collision Checking）**：将二指夹爪简化为手指+手掌包围盒，检查在待抓位姿及沿接近轴回退 `5–10 cm` 的预抓取（Pre-Grasp）通道内是否与场景点云或桌面发生穿透。
2. **目标掩膜归属过滤**：仅保留接触点或抓取中心落在目标分割掩膜点云内的候选，避免抓起旁边干扰物。
3. **运动学逆解与关节限位（IK & Reachability）**：经 `T_base_grasp` 变换到机器人基座后，许多侧向或倒扣抓取位姿虽然几何评分很高，但会超出 UR5/UR10 腕部关节限位或接近奇异构型。
4. **接近方向与路径代价排序**：优先选择与桌面法向夹角适中、预抓取到抓取之间无障碍平滑可达、且远离奇异点的可行解。

---

## 4. 平面 4-DoF 抓取 vs 空间 6-DoF 抓取选型

| 工程场景 | 推荐范式 | 原因 |
| --- | --- | --- |
| **流水线传送带、浅托盘平放规则零件** | **4-DoF 平面抓取**（[[post:planar-grasp-detection-ggcnn-grconvnet|GG-CNN / GR-ConvNet]]） | 自由度少、IK 稳定、推理解算快、对单视角背面遮挡不敏感 |
| **深料箱散乱堆叠、侧壁遮挡、货架侧抓** | **6-DoF 空间抓取**（Contact-GraspNet / GraspNet / AnyGrasp） | 允许倾斜/侧向避障进入，抓取可达率显著更高 |
| **需要严格定位到具体零部件 CAD 基准** | **6-DoF 物体位姿**（[[post:object-6d-pose-estimation-foundationpose|FoundationPose]]）+ 预设抓取 | 装配孔位与特定抓持面精度可控 |

更多点云碰撞建模与手眼坐标落地细节，可结合 [[post:visual-grasping-graspnet-anygrasp-hand-eye|从视觉感知到机械臂抓取：GraspNet、AnyGrasp与手眼标定]] 阅读。

---

## 参考文献

1. Sundermeyer M., et al. *Contact-GraspNet: Efficient 6-DoF Grasp Generation in Cluttered Scenes*. ICRA 2021. [arXiv:2103.14127](https://arxiv.org/abs/2103.14127) | [站内条目](#/papers?kind=paper&target=pub-contact-graspnet-2021)
2. Fang H.-S., et al. *GraspNet-1Billion: A Large-Scale Benchmark for General Object Grasping*. CVPR 2020 (DOI: `10.1109/CVPR42600.2020.01146`; preprint `arXiv:1912.13470`). | [站内条目](#/papers?kind=paper&target=pub-graspnet-1b-2020)
3. Fang H.-S., et al. *AnyGrasp: Robust and Efficient Grasp Perception in Spatial and Temporal Domains*. IEEE T-RO 2023. [arXiv:2212.08333](https://arxiv.org/abs/2212.08333) | [站内条目](#/papers?kind=paper&target=pub-anygrasp-2023)
