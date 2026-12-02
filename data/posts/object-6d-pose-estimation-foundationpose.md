# 六自由度物体位姿估计：从PnP到FoundationPose

## 1. 研究背景与问题定义

已知物体三维模型（CAD Mesh）或若干参考视图时，**6-DoF 物体位姿估计**求解物体自身坐标系 `{O}` 相对相机坐标系 `{C}` 的刚体变换：

```text
T_camera_object = [ R   t ] ∈ SE(3),   R ∈ SO(3),  t ∈ R³
                  [ 0   1 ]
```

在标准工业料箱分拣、精密装配（如轴孔插配）中，若能精确还原物体 6-DoF 位姿，就能把预先标定在 CAD 模型上的**标准抓取位姿 `T_object_grasp`** 直接变换到相机与基座空间。

---

## 2. 技术路线：从传统 PnP 到 FoundationPose

### 2.1 2D-3D 对应与 PnP

对于有丰富纹理或已知标志点的刚体，先建立图像关键点 `u_i` 与 CAD 表面点 `P_i^O` 的对应关系，再通过 EPnP + RANSAC 最小化重投影误差求 `T_camera_object`。局限在于无纹理金属件、弱光照与部分遮挡下关键点匹配极易失效。

### 2.2 MegaPose（Render-and-Compare）

[MegaPose](#/papers?kind=paper&target=pub-megapose-2022)（Labbé et al., CoRL 2022, `arXiv:2212.06870`）面向**训练期未见过的未知物体（Novel Objects）**：
1. **粗位姿分类（Coarse Scoring）**：在物体周围采样多视角渲染模板，由网络评估各候选渲染与观测裁剪图块的匹配得分；
2. **迭代渲染对比细化（Refiner）**：对比真实观测与当前假设位姿渲染图，多步回归 `SE(3)` 位姿残差 `ΔT`。

### 2.3 FoundationPose（模型已知与少视图无模型统一）

[FoundationPose](#/papers?kind=paper&target=pub-foundationpose-2023)（Wen et al., CVPR 2024, `arXiv:2312.08344`）将**CAD 有模型**与**仅给少量参考图（Model-Free）**统一到同一大一统基础模型中：
- 若无 CAD 模型，先用若干带位姿的参考图像构建**物体级神经隐式场（Neural Object Field）**，以高效合成任意候选视角的高保真视图；
- 借助大规模 LLM 辅助生成的合成纹理/物体数据训练统一的位姿排序（Pose Selection）与迭代细化 Transformer，并支持时序 6D 位姿跟踪。

---

## 3. 评价口径与对称物体多解问题

### 3.1 ADD 与 ADD-S

给定物体模型顶点集 `M`、预测位姿 `(R̂, t̂)` 与真值位姿 `(R, t)`：

```text
ADD   = (1 / |M|) Σ_{x ∈ M} ‖ (R x + t) - (R̂ x + t̂) ‖
ADD-S = (1 / |M|) Σ_{x1 ∈ M} min_{x2 ∈ M} ‖ (R x1 + t) - (R̂ x2 + t̂) ‖
```

- **对称物体陷阱**：圆柱体、螺栓或无标记方盒存在连续或离散旋转对称性（`R` 与 `R · S` 在视觉上完全不可区分）。若强行用非对称 ADD 评判对称物体，模型即使输出物理上完全等价的朝向也会被判错；因此 **ADD-S**（及 **BOP Benchmark** 的 MSSD/MSPD/VSD 指标）通过最小最近点距离或最大对称等价表面距离消除对称惩罚。
- **工程注意**：即使外观轴对称（如带缺口的齿轮或单侧接口的瓶子），若微小非对称特征被遮挡，位姿依然存在多解，此时需要多假设追踪或主动切换观测视角。

---

## 4. 物体 6D 位姿 ≠ 夹爪抓取位姿

这是机器人新手最容易混淆的概念之一：
- **物体位姿 `T_camera_object`** 描述的是“物体本身在哪里、朝向哪”；
- **夹爪抓取位姿 `T_camera_grasp`** 取决于夹爪几何、物体可抓部位、周围障碍物及机械臂可达性：
  ```text
  T_camera_grasp = T_camera_object · T_object_grasp
  ```
- 如果物体缺乏 CAD 模型且无需固定语义朝向（如杂乱抓取未知日用品），往往不必先硬求 6-DoF 物体位姿，而可以直接采用 [[post:6d-grasp-detection-contact-graspnet-anygrasp|Contact-GraspNet / AnyGrasp]] 直接在点云上预测可抓 `SE(3)` 位姿。

---

## 参考文献

1. Labbé Y., et al. *MegaPose: 6D Pose Estimation of Novel Objects via Render & Compare*. CoRL 2022. [arXiv:2212.06870](https://arxiv.org/abs/2212.06870) | [站内条目](#/papers?kind=paper&target=pub-megapose-2022)
2. Wen B., et al. *FoundationPose: Unified 6D Pose Estimation and Tracking of Novel Objects*. CVPR 2024. [arXiv:2312.08344](https://arxiv.org/abs/2312.08344) | [站内条目](#/papers?kind=paper&target=pub-foundationpose-2023)
3. BOP Benchmark Toolkit. [github.com/thodan/bop_toolkit](https://github.com/thodan/bop_toolkit)
