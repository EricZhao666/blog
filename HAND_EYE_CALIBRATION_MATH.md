# 手眼标定与三维坐标变换数学模型（Batch 9C-2F）

> 本文档描述 `#/lab/hand-eye-calibration` 实验室背后的纯计算模型 `js/hand-eye-calibration.js`。
> 全部数据为**合成教学数据**，不涉及真实机器人、真实相机内参、真实标定文件或企业数据库。
> 本实验不代表任何真实生产系统的标定精度结论。

---

## 1. 坐标系与记号

### 1.1 约定

- 采用**列向量**与**左乘**齐次变换。
- 记号 `T_A_B`：把 **B 坐标系中的点**变换到 **A 坐标系**。
  `p_A = T_A_B · p_B`，因此 `T_A_B` 的旋转部分是 `R_AB`（把 B 的坐标轴方向表达到 A 中），平移部分是 B 原点在 A 中的位置。
- 组合：`T_A_C = T_A_B · T_B_C`。
- 逆变换：`R⁻¹ = Rᵀ`，`t⁻¹ = -Rᵀ t`。
- 所有矩阵的方向必须在代码与 UI 中显式标注，**禁止混用**"机器人到相机"与"相机到机器人"。

### 1.2 四个坐标系

| 记号 | 含义 |
| --- | --- |
| `B` | Robot Base（机器人基座） |
| `G` | Gripper / TCP（末端夹爪） |
| `C` | Camera（相机） |
| `T` | Calibration Target（标定板） |

### 1.3 单位

- 平移：**mm**
- 角度：内部一律 **rad**；UI 与文档展示为 **degree**
- 欧拉角：仅作为输入与展示形式，**不参与标定核心求解**

### 1.4 旋转表示

- 旋转矩阵 `R ∈ SO(3)`：`RᵀR = I`，`det(R) = +1`。
- 四元数 `q = [w, x, y, z]`，Hamilton 约定，`R(q₁)R(q₂) ↔ q₁*q₂`。
  `q` 与 `-q` 表示同一旋转；实现中用 `quatCanonical` 统一符号（绝对值最大的分量取正），
  使输出可复验，但**不改变**对应旋转矩阵。
- 轴角：`axisAngleToMat(axis, angle)`（Rodrigues），`matToAxisAngle` 在 `θ≈0` 与 `θ≈π` 两个奇点分别用约定轴与 `R = 2nnᵀ - I` 恢复。
- 欧拉角：`R = Rz(rz)·Ry(ry)·Rx(rx)`（主动旋转、固定轴 X→Y→Z 依次施加）；`matToEuler` 为其逆，`|cos(ry)|<1e-8` 时进入万向锁分支。

### 1.5 主动旋转 / 被动变换

本模块的 `R_AB` 同时承担"坐标系取向表达"（被动）与"绕轴旋转"（主动）两种角色，二者在数值上是转置关系。文档与代码统一采用：
`R_AB · p_B` 表示**同一点**在 A 中的坐标（被动视角）。因此 `T_A_B = T_B_A⁻¹` 恒成立，测试 M1.4 对此做了往返验证。

---

## 2. 刚体变换的合法性

`validateRigid(T)` 逐项检查：

1. `T` 是 4×4 数值数组；
2. 所有元素有限（拒绝 `NaN` / `Infinity`）；
3. 最后一行是 `[0,0,0,1]`（容差 1e-6）；
4. `‖RᵀR - I‖∞ ≤ 1e-6`；
5. `det(R) > 0`（否则是反射，明确拒绝 `reflection`）；
6. `|det(R) - 1| ≤ max(1e-6)`。

**不做静默修正**：`projectToSO3` 只在正交性误差 ≤1e-3 时执行极分解迭代
`R_{k+1} = (R_k + R_k^{-ᵀ})/2`，并把修正量记录在结果的 `rotation.correction` 中；
反射矩阵直接拒绝，不会被"投影成"合法旋转后宣称标定成功。

---

## 3. Eye-in-Hand（相机装在末端）

### 3.1 方程

- `G_i = T_B_G(i)`：机器人位姿（已知）
- `C_i = T_C_T(i)`：标定板在相机中的位姿（观测）
- `X = T_G_C`：**待求手眼变换**
- `Z = T_B_T`：标定板相对基座的固定变换（未知但恒定）

每组观测满足

```
G_i · X · C_i = Z
```

### 3.2 相对运动

由第 i、j 组观测消去 `Z`：

```
G_i X C_i = G_j X C_j
⇔ (G_j⁻¹ G_i) X = X (C_j C_i⁻¹)
```

即

```
A_ij = inv(G_j) · G_i
B_ij = C_j · inv(C_i)
A_ij · X = X · B_ij
```

### 3.3 合成观测构造

```
C_i = inv(X_true) · inv(G_i) · Z_true
```

验算：`G_i · X_true · C_i = G_i X_true inv(X_true) inv(G_i) Z_true = Z_true`。

**输出方向**：求解结果标注为 `T_G_C`（相机 → 夹爪），不是其逆。

---

## 4. Eye-to-Hand（相机固定在基座）

### 4.1 方程

- `X = T_B_C`：**待求固定相机变换**
- `Y = T_G_T`：标定板相对末端的固定变换
- `C_i = T_C_T(i)`：观测

```
X · C_i = G_i · Y
```

### 4.2 相对运动

```
X C_i = G_i Y,  X C_j = G_j Y
⇒ (G_j inv(G_i)) X = X (C_j inv(C_i))
```

即

```
A_ij = G_j · inv(G_i)
B_ij = C_j · inv(C_i)
A_ij · X = X · B_ij
```

注意与 Eye-in-Hand 的 `A` **不同**：`A` 来自机器人位姿的相对运动构造方式不同，`B` 相同。

### 4.3 合成观测构造

```
C_i = inv(X_true) · G_i · Y_true
```

**输出方向**：`T_B_C`（相机 → 基座）；测试 M3.2 显式检查结果与其逆矩阵相差 >100 mm。

两种模式共享同一个 `solveAXXB(pairs)` 求解接口，但相对运动的构造函数
（`relativeEyeInHand` / `relativeEyeToHand`）与输出方向标签完全独立，并通过
M2.1 / M3.1 / M3.3 分别验证。

---

## 5. AX = XB 数值求解

### 5.1 旋转：四元数齐次线性方程

设 `R_A R_X = R_X R_B`，对应单位四元数 `q_A=(a, α)`、`q_B=(b, β)`、`q_X=(x, u)`。
由 `q_A q_X = q_X q_B` 展开标量部分与向量部分：

```
(a - b) x + (β - α)·u = 0
(α - β) x + [ (a - b) I + skew(α + β) ] u = 0
```

其中 `skew(v)u = v × u`（见 §3.2 的展开推导，`α×u - u×β = (α+β)×u`）。每个相对运动贡献 4 行，
堆叠得到 `M q_X = 0`（`4N × 4`）。

求解：

1. 组装 `MᵀM`（4×4 对称）；
2. 用 **Jacobi 循环旋转** 做特征分解（升序特征值）；
3. 最小特征值对应的特征向量归一化即 `q_X`；
4. 规范化符号 → `R_X = quatToMat(q_X)`；
5. 用极分解做一次浮点舍入级投影并记录修正量。

**为什么用四元数法**：`q` 与 `-q` 表示同一旋转，因此该方法在 `R_X` 接近 180° 时**没有奇点**
（M5.2/M5.3 用 179.999° 与 180° 验证，误差 <1e-14°）；同时它天然给出 `SO(3)` 上的解，
不需要对 `SO(3)` 做参数化。

**设计中的目标零空间**：方程对 `X` 的旋转总是只确定到一个单位四元数方向，因此 `M` 的零空间维度
**至少为 1**，这是模型固有的，不是退化。退化判定只看**额外秩亏**：
第 2 小奇异值 `σ₂` 是否同样塌缩（`σ₂ ≤ σ_max × 1e-3`）。

### 5.1.1 四元数符号一致性（Batch 9C-2F-R 修复）

**根因**：`q` 与 `-q` 表示同一个 `SO(3)` 旋转，但齐次方程 `q_A q_X = q_X q_B` 只在 A、B 的符号**相容**时成立。
`quatFromMat` 按最大对角分支（trace / x / y / z 四支）恢复四元数，不同分支给出的标量符号不一致：

| 输入 | 标量部分 `w` |
| --- | --- |
| `Rz(120°)` | `+0.5` |
| `Rz(240°)`（与 −120° 同一矩阵） | `−0.5` |

修复前，若某一相对运动的 `A` 与 `B` 恰好落在不同分支，`M` 的零空间里就不再有真实 `q_X`，
最小特征向量给出一个**错误但看起来完全正常**的旋转，典型表现是**误差恰好 180°**且仍报告 `level=solved`。

**修复**：

1. 由 `A = X B X⁻¹` 可知共轭保持标量部分，因此恒有 `w_A = w_B`。
   对**非 180° 相对运动**（`|w| > 1e-7`）把 `q_A`、`q_B` 各自规范化为 `w ≥ 0`：
   两者必然**同时翻转或同时不翻转**，符号自动相容。
2. **相对旋转接近/恰好 180°**（`|w| ≤ 1e-7`）时标量符号不可判，改用"以当前解评估两种符号的
   4 维方程残差、逐对取更小者、最多 3 轮"的确定性迭代（`observability.ambiguousPairs` /
   `signIterations` 记录诊断）。
3. 迭代后仍无法得到低残差解 → 由 §6.3 的拟合一致性判定拒绝（`rotation-sign-ambiguous`），
   不返回伪成功。
4. 注意：**真实 `X` 接近 180°** 与**相对运动 `A`、`B` 接近 180°** 是两件不同的事。
   前者对本方法没有奇点（M5.2/M5.3 验证）；后者才是符号歧义来源（M9.5/M9.6 专项验证）。

### 5.2 平移：最小二乘

由 `R_A t_X + t_A = R_X t_B + t_X` 得

```
(R_A - I) t_X = R_X t_B - t_A
```

每个相对运动贡献 3 行，堆叠后用 **Householder QR** 求解（不对法方程求逆，避免平方条件数）：

- 逐列 Householder 反射把 `A` 化为上三角；
- 回代求解 `t_X`；
- 秩判定：对角元 `|R_ii| > max|R_jj| × 1e-10` 视为非零；秩 < 3 直接判为 `translation-not-unique`；
- 条件数估计 `max|R_ii| / min|R_ii|`（QR 对角比，非精确 SVD，用于教学量级判断）。

### 5.3 残差

- 旋转残差：`so3Angle(R_A R_X, R_X R_B)`，单位 degree；
- 平移残差：`‖(R_A t_X + t_A) - (R_X t_B + t_X)‖`，单位 mm。

二者**分别统计**均值 / RMS / 最大值，**绝不**相加成一个无量纲误差。

---

## 6. 可观测性与数值退化

### 6.1 判定量

| 量 | 含义 |
| --- | --- |
| `σ₁…σ₄` | `MᵀM` 特征值开方后的旋转信息奇异值（升序） |
| `nullDim` | 检测到的零空间维度（设计中应为 1） |
| `numericalNullDim` | `σ_i ≤ σ_max·1e-3` 的个数（无噪声精确数据通常为 1） |
| `extraNull` | `numericalNullDim > 1` ⇒ 额外秩亏 |
| `rotationCondition` | `σ₄/σ₂`（最小**非零**奇异值与最大奇异值之比，衡量解对扰动的放大） |
| `translationRank` | 平移系统 QR 秩（应为 3） |
| `translationCondition` | 平移 QR 对角条件数 |
| `maxAngleDeg` | 所有相对运动中的最大旋转角 |
| `axisSpreadDeg` / `axisMaxDeviationDeg` | 相对旋转轴相对"角度加权平均轴"的平均/最大偏离 |
| `axisCovarianceSpreadDeg` | **几何跨度**：`acos(R)`，`R = Σw|n_i·n_mean|/Σw`（只用机器人侧相对运动 `A`） |
| `ambiguousPairs` / `signIterations` | 相对运动处于 180° 符号歧义的对数 / 符号重选轮数 |
| `quality.relativeRotationFit` / `relativeTranslationFit` | `AX=XB` 残差相对运动幅度/平移尺度的比例 |
| `quality.outlierPairs` | 残差高于中位数 10 倍以上的相对运动对数 |

`axisCovarianceSpreadDeg` **刻意不用轴协方差矩阵的最小特征值**：只有 2 组相对运动时该矩阵必然秩 ≤ 2，
`λ_min` 恒为 0，会把任何"两运动"数据误判为共轴。改用平均合成长度 `R` 后，共轴时 `R≈1`、
三维充分分散时 `R≈0`，与运动组数无关。

### 6.2 判定规则

| 情形 | 判据 | 结论 |
| --- | --- | --- |
| 位姿数 < 3 | `poseCount < 3` | `unobservable / insufficient-samples` |
| 无有效旋转 | `maxAngle < 1e-4 rad`（0.0057°） | `unobservable / no-rotation`（纯平移） |
| 旋转不可唯一确定 | `σ₂ ≤ σ_max·1e-3` 或 `axisCovarianceSpread < 0.05°` | `unobservable / rotation-not-unique`（共轴） |
| 平移秩亏 | QR 秩 < 3 | `unobservable / translation-not-unique` |
| 数据不一致 | `relativeRotationFit > 8%` 或 `relativeTranslationFit > 25%` | `unobservable / inconsistent-data`（拒绝） |
| 稀疏离群 | 离群对占比 > 20% | `unobservable / outlier-observations`（拒绝） |
| 180° 符号歧义且拟合不精确 | `ambiguousPairs > 0` 且拟合非一致 | `unobservable / rotation-sign-ambiguous`（拒绝） |
| 旋转幅度过小 | `maxAngle < 2°` | `ill-conditioned` |
| 近似共轴 | `axisCovarianceSpread < 3°` | `ill-conditioned` |
| 旋转条件数过大 | `rotationCondition > 30` | `ill-conditioned` |
| 平移条件数过大 | `translationCondition > 50` | `ill-conditioned` |
| 拟合偏弱 | `relativeRotationFit > 5%` 或 `relativeTranslationFit > 10%` | `ill-conditioned` |
| 稀疏离群（未超 20%） | `outlierPairs > 0` | `ill-conditioned`（附计数） |

阈值均为**教学用经验阈值**（写在 `observability.thresholds` 中，随结果一起返回），
不代表任何物理极限。

### 6.3 拟合一致性诊断（Batch 9C-2F-R 新增）

对最终解 `X` 逐对计算 `R_A R_X` 与 `R_X R_B` 的测地角、以及 `(R_A t_X + t_A)` 与 `(R_X t_B + t_X)` 的距离，
再**除以运动幅度 / 平移尺度**得到无量纲比例，避免使用固定绝对残差门槛（否则会把正常带噪声数据全判死）：

```
relativeRotationFit    = RMS(旋转残差) / maxAngle
relativeTranslationFit = RMS(平移残差) / mean(|t_A| + |t_B|)
```

- `consistent`：两项均在阈值内 → 正常求解；
- `marginal`：旋转 > 5% 或平移 > 10% → `ill-conditioned`，返回结果并说明偏弱；
- `inconsistent`：旋转 > 8% 或平移 > 25% → **拒绝**（`X = null`），不返回伪完整标定。

另外按"残差 > 10×中位数且 > 1e-9 rad"标记离群对。**注意其局限**：当离群观测的比例较大时，
最小二乘解本身会被拉偏，所有对的残差会整体抬高，离群计数可能为 0；此时仍会由上面的
`inconsistent` 判据拒绝（M10.3/M10.4 是这种情形）。本轮**未实现** RANSAC 等鲁棒估计。

### 6.4 三种结论的含义

1. `solved`：秩满、条件数低，返回结果。
2. `ill-conditioned`：**返回结果但必须带警告**，`reasons` 列出具体原因；UI 状态为黄色警告而不是"成功"。
3. `unobservable`：**拒绝返回完整标定**，`X = null`，只返回可观测性诊断与原因。

**禁止**通过添加任意正则项把不可观测参数"撑"成看似已求解的结果；本模块没有任何正则化。

---

## 7. 合成数据生成

### 7.1 真值

| 模式 | `X_true` | 固定变换真值 |
| --- | --- | --- |
| Eye-in-Hand | `T_G_C`：绕 `(0.5,0.35,0.79)` 转 12°，`t=[8,-5,62]` mm | `Z_true = T_B_T`：绕 `(0.2,0.3,0.93)` 转 10°，`t=[320,60,140]` mm |
| Eye-to-Hand | `T_B_C`：绕 `(-0.3,0.62,0.72)` 转 25°，`t=[900,-200,600]` mm | `Y_true = T_G_T`：绕 `(0.1,-0.9,0.42)` 转 -8°，`t=[12,-6,46]` mm |

真值只在 `generateDataset` 与事后评估中使用。**求解器接口 `solveFromPoses(mode, G, C)` 只接受位姿与观测**，
无法访问 `X_true / Y_true / Z_true`（M7.4 与自审项均对此做了确认）。

### 7.2 位姿分布

- 旋转轴：球面黄金角螺旋（确定性、覆盖性好），有效避开"所有轴近似平行"；
- 旋转角：`range × (0.45 + 0.55 × frac(i·φ))`，保证最小角远离 0°；
- 平移：另一组球面螺旋方向 × `[0.35, 0.85] × workspaceMm`，并叠加固定基高 200 mm；
- 验证位姿用 `phaseOffset = 37` 的另一组螺旋生成，与训练位姿**不重叠**。

### 7.3 运动退化模式

| `motionMode` | 生成方式 | 预期判定 |
| --- | --- | --- |
| `multi-axis` | 球面螺旋轴 + 大角度 | `solved` |
| `single-axis` | 所有轴 = `[0,0,1]` | `unobservable`（`rotation-not-unique`） |
| `near-coaxial` | 轴绕 z 摆动 ±0.35° | `ill-conditioned` |
| `tiny-rotation` | 角度 0.05°–0.2° | `ill-conditioned` |
| `pure-translation` | 所有旋转为单位矩阵 | `unobservable`（`no-rotation`） |

### 7.4 随机数

`mulberry32` 线性同余 + `Math.imul` 混合，`seed` 直接决定序列；同样输入（含种子）结果**逐元素一致**（M6.2、M8.4）。

---

## 8. 噪声模型

- **只对相机观测施加噪声**：机器人位姿 `G_i` 保持精确（本轮默认，降低模型复杂度）。
- 施加方式：**右乘复合扰动**（在相机观测自身的坐标系内）

```
C_noisy = C_i · N,     N = [ Rot(n̂, θ),  Δt ]
θ  = N(0, σ_rot)          （n̂ 为随机单位轴）
Δt = [N(0, σ_t), N(0, σ_t), N(0, σ_t)]   （三个独立同分布高斯分量）
```

- **口径说明（Batch 9C-2F-R 修正）**：早期版本平移的 z 分量用 `U(-σ, σ)`，导致三轴实际标准差不同
  （x/y 为 σ，z 为 σ/√3）。现在统一为**三个独立高斯分量**，`translationNoiseMm` 就是每轴标准差。
- **不是严格的 SE(3) 指数映射**：旋转部分是 `exp([ω̂]θ)`，但平移是直接加性叠加，
  **没有**实现 `exp(ξ^)` 的旋转-平移耦合项（也没有对应 Jacobian）。文档与 UI 不再宣称"严格指数映射"。
- 旋转扰动通过 `axisAngleToMat` 构造后再相乘，因此**扰动后的旋转矩阵仍是合法 `SO(3)`**
  （不会出现"逐元素加高斯后不再正交"的非法矩阵）。M6.1 用 `validateRigid(C, 1e-9)` 逐条验证。
- 噪声序列由固定种子驱动，同种子完全确定（M6.2）。
- 噪声落在毫秒级不可见的位置：UI 只展示统计影响，不展示单条噪声实现。

---

## 9. 训练 / 验证分离

- 训练集：`poseCount` 个位姿，用于构造 `A·X = X·B` 与求解 `X`。
- 验证集：`validationCount` 个**独立生成**的位姿（不同螺旋相位），**不参与求解**。
- 固定变换估计（只用训练集）：
  - Eye-in-Hand：`Z_est = mean_SE3( G_i · X_est · C_i )`
  - Eye-to-Hand：`Y_est = mean_SE3( inv(G_i) · X_est · C_i )`
- 独立验证误差：对每个验证位姿计算 `implied = impliedFixed(mode, X_est, G_test, C_test)`，
  与 `Z_est`（或 `Y_est`）比较旋转/平移差异。

  - Eye-in-Hand：`Z_i' = G_test · X_est · C_test`
  - Eye-to-Hand：`Y_i' = inv(G_test) · X_est · C_test`

- `mean_SE3`：旋转用**四元数弦距离平均**（累加 `Σ q qᵀ` 的 4×4 矩阵，取最大特征向量），
  平移取算术平均。这保证旋转平均值仍是合法 `SO(3)` 元素，而不是逐元素平均后的非法矩阵。
- 验证集真值只用于"闭环 vs 真值"这一行展示，**不参与**固定变换估计。

**禁止**用训练残差冒充独立验证精度：UI 中"方程残差"与"独立验证"是两组独立显示的行。

---

## 10. 误差指标定义

| 指标 | 定义 | 单位 | 分母 / 样本 |
| --- | --- | --- | --- |
| 旋转真值误差 | `angle(R_estᵀ R_true)` 的测地角 | degree | 1（整体） |
| 平移真值误差 | `‖t_est - t_true‖₂` | mm | 1（整体） |
| 方程残差（旋转） | 每个相对运动 `so3Angle(R_A R_X, R_X R_B)` | degree | 所有 `i<j` 相对运动 |
| 方程残差（平移） | `‖t_左 - t_右‖₂` | mm | 同上 |
| 独立验证（旋转） | `so3Angle(implied_R, Z_est_R)` | degree | 验证位姿数 |
| 独立验证（平移） | `‖implied_t - Z_est_t‖₂` | mm | 验证位姿数 |
| 逐位姿残差 | 相邻位姿对 `(i-1, i)` 的残差 | degree / mm | 训练位姿数 - 1 |

旋转误差**必须**用旋转的测地角，`so3Angle` 使用 `atan2(‖skew‖/2, (tr-1)/2)`，在全角度区间稳定；
**不**使用欧拉角差值代替三维旋转误差。

---

## 11. 输入参数与边界

| 参数 | 范围 | 说明 |
| --- | --- | --- |
| `mode` | `eye-in-hand` / `eye-to-hand` | 手眼配置 |
| `poseCount` | 3–20（整数） | 标定位姿数 |
| `validationCount` | 0–8（整数） | 独立验证位姿数 |
| `rotationNoiseDeg` | 0–5 | 旋转观测噪声 σ（度） |
| `translationNoiseMm` | 0–5 | 平移观测噪声 σ（mm） |
| `rotationRangeDeg` | 1–170 | 运动角度上限 |
| `workspaceMm` | 20–500 | 位姿分布半径 |
| `motionMode` | 5 种 | 退化模式 |
| `seed` | 1–999999999（整数） | 随机种子 |

非法、非有限或越界输入返回**可理解的错误消息**（逐条列出），不会静默替换为默认值。
`calibrate()` 在参数非法时返回 `{ ok:false, code:'invalid-params' }`，UI 清除旧结果并禁用回放。

---

## 12. 适用条件与局限性

### 适用

- 教学演示 SE(3) 齐次变换方向、`AX=XB` 构造与求解、可观测性判据。
- 无噪声数据下的数值精度验证（实测旋转 ≤5e-14°、平移 ≤9e-13 mm）。
- 带噪声数据的误差量级与统计口径演示。

### 局限（本轮明确未实现）

- 不使用真实相机内参、不做棋盘格角点识别、不做 PnP 位姿估计，因此**没有**"像素重投影误差"。
- 不实现真实机器人运动学/运动控制，机器人位姿是合成的独立刚体变换（不做可达性检查）。
- 不实现多相机联合标定、手眼+机器人本体参数联合优化。
- 不实现鲁棒估计（M 估计 / RANSAC），因此离群观测会直接进入最小二乘；仅提供离群计数与拟合一致性诊断。
- 相对运动恰好 180° 时四元数符号只能靠"残差最小"判定；若数据同时无法约束该符号，
  只能拒绝（`rotation-sign-ambiguous`），不保证一定可解。
- 几何可观测性指标只使用机器人侧相对运动；若真实系统中机器人位姿本身有误差（本轮未建模），
  该指标会偏乐观。
- 旋转求解使用 `MᵀM` 的 Jacobi 特征分解，未使用 SVD；对极端病态（条件数 >1e8）只做拒绝/警告，不做高精度补救。
- 平移条件数由 QR 对角比估计，是量级指标而非精确 2-范数条件数。
- 噪声模型只覆盖相机观测的右扰动，不建模机器人位姿误差、时间同步误差或标定板热变形。
- 教学阈值（2° / 3° / 30 / 50）为经验值，不是任何行业标准。
