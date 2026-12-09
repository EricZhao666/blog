# 相机模型、畸变与标定的数学原理

## 1. 研究背景与问题定义

视觉抓取与三维定位的起点，是回答一个精确的几何问题：**图像平面上的像素坐标 `(u, v)` 究竟对应三维空间中的哪一条射线？** 如果不经过严谨的内参标定与畸变校正，直接把像素坐标送入反投影或 PnP 求解，哪怕 5–10 像素的镜头径向畸变，在 0.8 m 工作距离下也会造成数毫米乃至厘米级的抓取偏移。

---

## 2. 针孔相机投影与内外参数

设空间点在世界坐标系 `{W}` 下的齐次坐标为 `P_W = [X_W, Y_W, Z_W, 1]^T`，通过相机外参 `[R | t] ∈ SE(3)` 变换到相机坐标系 `{C}`（`Z_C > 0` 为光轴前方）：

```text
[X_C, Y_C, Z_C]^T = R · [X_W, Y_W, Z_W]^T + t
```

定义归一化平面坐标 `x_n = X_C / Z_C`、`y_n = Y_C / Z_C`。在理想无畸变针孔模型下，像素坐标 `(u, v)` 由相机内参矩阵 `K` 给出：

```text
        [ fx   0   cx ]   [ x_n ]     u = fx · x_n + cx
[u, v, 1]^T = [  0  fy   cy ] · [ y_n ]  ⇒
        [  0   0    1 ]   [  1  ]     v = fy · y_n + cy
```

其中 `fx = f / dx`、`fy = f / dy` 为以像素为单位的等效焦距，`(cx, cy)` 为主点（Principal Point）像素坐标。

---

## 3. 径向与切向畸变模型

真实工业镜头（尤其是广角或短焦镜头）存在两类主要几何畸变，均定义在**归一化图像平面** `(x_n, y_n)` 上，令 `r² = x_n² + y_n²`：

1. **径向畸变（Radial Distortion）**：由透镜曲率导致，表现为桶形或枕形畸变，常用偶次多项式（Brown-Conrady 模型）描述：
   ```text
   x_rad = x_n · (1 + k1·r² + k2·r⁴ + k3·r⁶)
   y_rad = y_n · (1 + k1·r² + k2·r⁴ + k3·r⁶)
   ```
2. **切向畸变（Tangential Distortion）**：由透镜与 CMOS 传感器平面不完全平行导致：
   ```text
   x_tan = 2·p1·x_n·y_n + p2·(r² + 2·x_n²)
   y_tan = p1·(r² + 2·y_n²) + 2·p2·x_n·y_n
   ```

叠加后得到畸变归一化坐标 `x_d = x_rad + x_tan`、`y_d = y_rad + y_tan`，再经内参 `K` 投影得到实际观测像素 `(u_d, v_d)`。**关键工程原则**：所有后续三角测量、PnP 求解与反投影公式 `X = (u - cx)Z / fx`，都必须作用于**去畸变后的像素坐标 `(u, v)`**（或直接使用 `cv2.undistortPoints` 得到的归一化坐标），绝不能把带畸变的原始像素直接代入理想针孔公式。

---

## 4. 张正友平面标定法（Zhang, 2000）

[张正友标定法](#/papers?kind=paper&target=pub-zhang-calib-2000)（Zhang, *IEEE TPAMI*, 2000）将昂贵的三维正交标定架简化为多姿态拍摄的**平面棋盘格**（设标定板位于世界平面 `Z_W = 0`）：

1. **单应矩阵估计**：平面点 `[X_W, Y_W, 1]^T` 到像素 `[u, v, 1]^T` 满足 `s · m = H · M`，其中 `H = K [r1, r2, t]` 为 `3×3` 单应矩阵（每张标定图可解出一个 `H`）。
2. **绝对二次曲线约束（闭式初值）**：利用旋转列向量正交且等模长（`r1^T r2 = 0`、`‖r1‖ = ‖r2‖`），消去外参得到对 `B = K^(-T) K^(-1)` 的两个线性约束：
   ```text
   h1^T B h2 = 0
   h1^T B h1 = h2^T B h2
   ```
   至少 3 张不同倾斜角度的图像即可线性求解对称矩阵 `B`，再经 Cholesky 分解恢复内参 `K` 初值与每帧外参 `(R_i, t_i)`。
3. **最大似然非线性优化（Bundle Adjustment）**：以所有图像 `N` 与所有角点 `M` 的重投影误差平方和为目标，联合精修 `K`、畸变系数 `D = (k1, k2, p1, p2, k3)` 与每帧外参：
   ```text
   min_{K, D, R_i, t_i}  Σ_{i=1..N} Σ_{j=1..M} ‖ m_{ij} - π(K, D, R_i, t_i, M_j) ‖²
   ```

---

## 5. PnP、重投影误差与 RGB-Depth 对齐

- **PnP（Perspective-n-Point）**：当内参 `(K, D)` 已知且存在 `n ≥ 4` 组非共面 3D-2D 对应点 `(P_W, m)` 时，可通过 EPnP + RANSAC + Levenberg-Marquardt 迭代最小化重投影误差，求得物体或标定板相对相机的位姿 `T_camera_object`。
- **重投影误差（Reprojection Error）的意义**：标定结束后若重投影 RMSE 为 `0.3 px`，仅说明图像平面角点拟合良好；如果标定板姿态缺乏足够俯仰/偏航变化（全部正对相机），`fx/fy` 与工作距离 `t_z` 会强耦合，导致重投影误差很小但真实三维尺度偏差较大。
- **RGB 与 Depth 对齐（Registration）**：在 RealSense D435 等双传感器 RGB-D 相机中，左红外/深度相机与彩色相机物理光心并不重合（存在基线平移 `t_rgb_ir` 与微小旋转 `R_rgb_ir`）。直接用彩色图分割掩膜去索引**未对齐的原始深度图**，会因视差偏移而把背景桌面深度误归为前景物体。正确做法是先将深度图反投影至深度相机系，再经工厂/联合标定的外参 `T_rgb_depth` 变换并重投影至彩色相机像素栅格。

---

## 6. 相机标定 vs 手眼标定：必须严格区分

| 对比项 | 相机标定（Camera Calibration） | 手眼标定（Hand-Eye Calibration） |
| --- | --- | --- |
| **求解对象** | 相机内参 `K`、畸变 `D`（以及每帧标定板外参） | 相机坐标系与机器人基座/法兰间的刚体变换 `T_base_camera` 或 `T_flange_camera` |
| **数学核心** | 单应分解 + 非线性重投影优化 | 李群方程 `A X = X B`（[Tsai-Lenz](#/papers?kind=paper&target=pub-tsai-lenz-1989)） |
| **常见工程误区** | 只标 3 张正视图导致焦距退化 | 把 Eye-in-Hand 与 Eye-to-Hand 矩阵方向写反 |

关于 `A X = X B` 的双旋转轴可观测性条件与 180° 符号歧义，可在站内交互式 [[post:visual-grasping-graspnet-anygrasp-hand-eye|手眼标定专题]] 与 [手眼标定实验室](#/lab/hand-eye-calibration) 中进一步实验验证。

---

## 7. 误差对物理定位的影响与局限

1. **角度多样性决定可观测性**：棋盘格应覆盖图像中心与四角边缘（充分激励径向畸变 `k1, k2`），并包含 20°–45° 倾斜视角以解耦焦距与深度。
2. **温度与机械松动漂移**：工业现场温度变化或镜头调焦环轻微震动都会改变 `fx, cx`；严禁在拧动变焦/对焦环后继续复用旧标定参数。
3. **重投影误差 ≠ 三维定位精度**：必须另用已知尺寸标准块或双目/机器人工装做独立三维距离核验。

---

## 参考文献

1. Zhang Z. *A Flexible New Technique for Camera Calibration*. IEEE TPAMI, 2000. DOI: `10.1109/34.888718` | [站内条目](#/papers?kind=paper&target=pub-zhang-calib-2000)
2. Tsai R. Y., Lenz R. K. *A new technique for fully autonomous and efficient 3D robotics hand/eye calibration*. IEEE TRA, 1989. DOI: `10.1109/70.34770` | [站内条目](#/papers?kind=paper&target=pub-tsai-lenz-1989)
3. OpenCV Documentation. *Camera Calibration and 3D Reconstruction*. [opencv.org](https://opencv.org/)

下游示教需要追溯外参版本和帧时龄，见[[post:robot-teleoperation-demonstration-pipeline|遥操作数据协议]]。


## 系统工程延伸

标定给出相机内外参，但运行期位姿要在统一坐标与时间基准下传递。[[post:urdf-xacro-srdf-tf2-model|TF2 与机器人模型描述]]说明坐标变换树与时间戳同步如何避免用错时刻的变换，是标定之外的另一类系统误差来源。

## 工业检测延伸
标定误差如何进入工业精密检测的不确定度预算，见[[post:industrial-machine-vision-calibration-inspection|工业机器视觉、标定与精密检测]]。
