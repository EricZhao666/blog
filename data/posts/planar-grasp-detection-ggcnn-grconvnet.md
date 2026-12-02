# 平面机器人抓取检测：GG-CNN与GR-ConvNet

## 1. 研究背景与 4-DoF 平面抓取参数化

在桌面垂直向下抓取（Top-Down Grasping）场景中，夹爪接近方向固定垂直于桌面（`-Z_base`），此时只需确定图像空间中的**平面抓取矩形**：

```text
g = (u, v, θ, w, q)
```

其中 `(u, v)` 为抓取中心像素坐标，`θ ∈ [-π/2, π/2)` 为夹爪闭合轴在图像平面内的旋转角，`w` 为像素或物理夹爪开合宽度，`q ∈ [0, 1]` 为该位置成功抓取的质量置信度。结合顶部已知桌面深度或深度图像素 `(u, v) → Z`，即可反投影恢复出 4-DoF 物理抓取姿态 `(X, Y, Z, yaw)`。

---

## 2. 核心数学技巧：为什么预测 `cos(2θ)` 与 `sin(2θ)`？

二指平行夹爪在物理上具有 **180° 旋转对称性**：抓取角 `θ = +90°` 与 `θ = -90°` 对应完全相同的物理抓取姿态！如果让神经网络直接回归标量角度 `θ ∈ [-π/2, π/2)`，就会在边界处发生灾难性的数值跳变（`-89°` 和 `+89°` 物理上只差 `2°`，L1/L2 损失却极大）。

为此，[GG-CNN](#/papers?kind=paper&target=pub-ggcnn-2018) 与 [GR-ConvNet](#/papers?kind=paper&target=pub-grconvnet-2019) 均将角度映射为倍角单位向量：

```text
c = cos(2θ),   s = sin(2θ)
```

- 当 `θ = +π/2` 与 `θ = -π/2` 时，`2θ = ±π`，`cos(±π) = -1`、`sin(±π) = 0` 完全重合，**彻底消除了周期边界不连续性**；
- 推理解码时通过四象限反正切还原唯一主值角：
  ```text
  θ = 0.5 · atan2(s, c)  ∈ [-π/2, π/2]
  ```

---

## 3. GG-CNN 与 GR-ConvNet 架构对比

| 维度 | [GG-CNN](#/papers?kind=paper&target=pub-ggcnn-2018) (Morrison et al., RSS 2018) | [GR-ConvNet](#/papers?kind=paper&target=pub-grconvnet-2019) (Kumra et al., IROS 2020) |
| --- | --- | --- |
| **输入模态** | 单通道归一化深度图 | RGB + Depth（4 通道，也支持仅 Depth 或仅 RGB） |
| **网络结构** | 极轻量全卷积编码器-解码器（约 62k 参数级） | 卷积下采样 + **多层残差块（Residual Blocks）** + 转置卷积上采样 |
| **输出图** | 像素级 `Q_map`、`cos(2θ)_map`、`sin(2θ)_map`、`W_map` | 像素级对称抓取 `Quality`、`Angle (cos/sin)`、`Width` 图像 |
| **工程优势** | 推理速度可达 ~50 Hz，适合 Eye-in-Hand 实时闭环视觉伺服追踪 | 残差结构表达能力更强，在多物体杂乱桌面表现更稳定 |

> **工程口径提醒**：本站如存在历史项目或代码库中的 `GRCNN` 相关实现，均代表对应工程或课程的独立实现版本，**不应与公开学术论文 GR-ConvNet（`arXiv:1909.04810`）的官方代码库默认视为完全一致**，参数配置、输入通道与后处理阈值需按实际代码分别核对。

---

## 4. Cornell 与 Jacquard 数据集口径

- **Cornell Grasping Dataset**：约 1,035 张真实桌面 RGB-D 图像（单物体为主，人工矩形标注），采用物体级或图像级 5 折交叉验证；注意该数据集未附带标准开源许可证文本（`UNKNOWN`）。
- **Jacquard Dataset**：基于仿真生成的 54k+ 场景与上百万自动物理验证抓取标注，覆盖更丰富的物体姿态，但受限于**学术/非商用 EULA**，不可直接用于商业产品训练或再分发。

---

## 5. 像素宽度到物理宽度的换算与方向变换

### 5.1 一般宽度换算公式与适用条件

仅当 `fx = fy` 或抓取角 `θ = 0` 时，才可简化为 `width_m = width_px · Z / fx`。在一般内参（允许 `fx ≠ fy`）及任意平面方向 `θ` 下，若满足以下条件：
1. 像素坐标 `(u, v)` 与抓取宽度均处于**已去畸变**的成像平面；
2. 抓取局部区域满足**近似等深度 `Z`**（平面或平缓顶面）；
3. `width_px` 定义为**沿夹爪闭合方向（角度 `θ`）的真实原图像素长度**；

则物理抓取宽度为：

```text
width_m = Z · width_px · sqrt(cos(θ)² / fx² + sin(θ)² / fy²)
```

**工程关键注意点**：
- **裁剪与缩放还原**：若网络输入是经过 `ROI` 裁剪（偏移 `(u_roi, v_roi)`）并缩放到固定尺寸（如 `224×224` 或 `300×300`，缩放比例 `s_x, s_y`）的特征图，必须先把峰值恢复到原图去畸变像素坐标 `(u_full, v_full)`，并在 `s_x ≠ s_y` 时把 `(cos θ, sin θ)` 与 `width_px` 映射回原图尺度后再代入公式。
- **端点深度不一致**：若抓取两指尖落点处的局部深度 `Z_1, Z_2` 存在明显差异（例如斜坡或阶梯边缘），上述局部等深度公式不再准确，应分别对两端点像素 `(u_1, v_1, Z_1)` 与 `(u_2, v_2, Z_2)` 反投影为三维点 `P_1, P_2`，取欧氏距离 `‖P_2 - P_1‖` 并核查指尖倾斜角是否仍在夹爪可包容范围内。

### 5.2 统一几何向量：从非等比例 ROI 到 `d_cam`、`width_m` 与 `SO(3)` 姿态

**不能直接把图像抓取角 `θ` 当作机器人基座 `yaw`，也不能在 `fx ≠ fy` 或 `sx ≠ sy` 时直接写 `d_cam = [cos θ, sin θ, 0]^T`！**

设网络输入图相对原图去畸变 ROI 的缩放比例为 `(sx, sy)`，网络预测方向角为 `θ_net`、预测宽度为 `width_net`。先将位移向量还原到原图去畸变像素坐标，再由相机内参映射为相机系三维闭合位移向量 `delta_p_camera`：

```text
delta_u = width_net · cos(θ_net) / sx
delta_v = width_net · sin(θ_net) / sy
delta_p_camera = Z · [delta_u / fx,  delta_v / fy,  0]^T
width_m = norm(delta_p_camera)
d_cam   = normalize(delta_p_camera)
```

当 `sx = sy = 1` 时，上式自然退化为 `d_cam = normalize([cos(θ)/fx, sin(θ)/fy, 0]^T)` 与 `width_m = Z · width_px · sqrt(cos(θ)²/fx² + sin(θ)²/fy²)`，**保证宽度与方向由同一个真实几何向量导出**。

随后由闭合方向 `d_cam` 与固定平面抓取接近轴 `a_cam` 构造右手正交旋转矩阵 `R_camera_grasp`：
- 若相机光轴未严格垂直桌面，平面抓取接近轴 `a_cam` 应取**由标定或点云平面拟合得到的实际工作台法向**（指向桌面方向），而不是默认 `[0, 0, 1]^T`；
- 先将 `d_cam` 投影到垂直于 `a_cam` 的切平面并归一化得 `x_axis`，再取 `y_axis = normalize(a_cam × x_axis)` 与 `x_axis = y_axis × a_cam`，组成 `R_camera_grasp = [x_axis, y_axis, a_cam]` 并核验 `det(R_camera_grasp) = +1`；
- 最后左乘手眼标定旋转矩阵得 `R_base_grasp = R_base_camera · R_camera_grasp`，再转换为末端欧拉角或四元数。

### 5.3 已实际执行的合成数值验证（Python 校验通过）

使用统一向量 `delta_p_camera` 与右手系构造在 `Z = 0.60 m` 下验证结果如下：

| 测试条件 | 物理宽度 `width_m` | 相机系空间方向角 | `det(R)` / 状态 |
| --- | :---: | :---: | :---: |
| `fx = 600, fy = 450, θ = 45°, width = 50 px` | `0.058925565 m` | `53.130102°` | `1.000000`（各向异性内参修正） |
| `fx = fy = 600, θ = 45°, width = 50 px` | `0.050000000 m` | `45.000000°` | `1.000000`（各向同性基准） |
| 非等比例缩放 `sx=0.5, sy=0.75, width_net=30 px, θ_net=45°` (`fx=fy=600`) | `0.050990195 m` | `33.690068°` | `1.000000`（先还原位移向量） |
| 端点深度差（`Z1=0.60, Z2=0.64 m`） | `0.066667 m`（3D 距） | `—` | 深度差显著时需改用两端点反投影 |
| 无效深度 `Z = 0` / 退化向量 `(1e-5, 1e-5)` | `—` | `—` | `invalid-depth` / `degenerate-angle-vector` |

---

## 6. 固定顶部 RGB-D 相机平面抓取算法流程（伪代码）

```python
# 伪代码（未运行）：固定顶部 Eye-to-Hand 平面抓取执行流程
# 1. 对齐 RGB-D，按相同 ROI 与缩放映射同步处理 target_mask
rgb_in, depth_in, mask_in, tf_roi = preprocess_roi_and_resize(
    rgb, depth_aligned, target_mask, roi_box, net_size=(300, 300)
)
# 2. 网络前向预测四张稠密特征图
q_map, cos_map, sin_map, w_map = model(rgb_in, depth_in)
q_smooth = gaussian_blur(q_map, sigma=2.0)
if mask_in is not None:
    q_smooth = where(mask_in > 0, q_smooth, -inf)
# 3. 拒绝无有效候选的情况
if max(q_smooth) <= q_min_threshold:
    return reject("no-valid-grasp-candidate")
v_net, u_net = argmax_2d(q_smooth)
c_val, s_val = cos_map[v_net, u_net], sin_map[v_net, u_net]
if hypot(s_val, c_val) < 1e-3:
    return reject("degenerate-angle-vector")
theta = 0.5 * atan2(s_val, c_val)
# 4. 恢复原图去畸变中心 (u_full, v_full) 与原图尺度下的像素位移向量 (delta_u, delta_v)
u_full, v_full, delta_u, delta_v = restore_to_full_undistorted_pixels(
    u_net, v_net, w_map[v_net, u_net], theta, tf_roi
)
# 5. 检查有效度量深度，由统一几何向量计算 3D 位置、物理宽度与相机系闭合方向
Z = median_valid_depth_patch(depth_aligned, u_full, v_full, radius=2)
if Z is None or Z < z_min or Z > z_max:
    return reject("invalid-metric-depth")
X = (u_full - cx) * Z / fx
Y = (v_full - cy) * Z / fy
delta_p_camera = Z * array([delta_u / fx, delta_v / fy, 0.0])
width_m = norm(delta_p_camera)
if width_m < w_min or width_m > w_max:
    return reject("width-out-of-gripper-range")
d_cam = delta_p_camera / width_m
# 6. 结合桌面法向接近轴 a_cam 与 d_cam 构造右手正交 R_camera_grasp（det=+1），经 T_base_camera 变换至基座做 IK 与碰撞校验
```

---

## 7. 检测精度 ≠ 物理执行成功率

在 Cornell/Jacquard 离线评测中，预测矩形与任一真值矩形满足“角度差 `< 30°` 且 Jaccard 指数 `> 0.25`”即计为正确。但真实机械臂抓取失败往往来自**离线指标未衡量的物理因素**：
1. **深度缺失或偏高/偏低**：黑色吸光或反光物体导致深度 `Z` 失真，夹爪抓空或撞击桌面；
2. **邻近物体碰撞**：`q_map` 峰值点两侧没有足够空间容纳指尖张开宽度；
3. **非垂直物体滑移**：斜坡或大曲率物体仅靠垂直向下 4-DoF 抓取会产生侧向挤推，此时必须升级到 [[post:6d-grasp-detection-contact-graspnet-anygrasp|六自由度空间抓取]]。

---

## 参考文献

1. Morrison D., Corke P., Leitner J. *Closing the Loop for Robotic Grasping: A Real-time, Generative Grasp Synthesis Approach*. RSS 2018. [arXiv:1804.05172](https://arxiv.org/abs/1804.05172) | [站内条目](#/papers?kind=paper&target=pub-ggcnn-2018)
2. Kumra S., Joshi S., Sahin F. *Antipodal Robotic Grasping using Generative Residual Convolutional Neural Network*. IROS 2020. [arXiv:1909.04810](https://arxiv.org/abs/1909.04810) | [站内条目](#/papers?kind=paper&target=pub-grconvnet-2019)
