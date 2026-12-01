# Batch 9C-2F 交付报告：手眼标定与三维坐标变换实验室

- 分支：`feat/batch9c2f-hand-eye-calibration-lab`
- 路由：`#/lab/hand-eye-calibration`
- 提交信息：`feat: Batch 9C-2F add hand-eye calibration and 3D transformation lab`
- 最终状态：见文末「最终状态」

---

## 1. 工程耗时

| 项目 | 实测 |
| --- | --- |
| 会话开始（建分支/基线核对） | 约 13:52 |
| 数学模块 `js/hand-eye-calibration.js` 落盘 | 14:02:28 |
| 演示模块 `js/hand-eye-calibration-demo.js` 落盘 | 14:10:45 |
| 定向回归结束（webKit 三引擎完成） | 14:24 |
| 文档 + 提交 + 推送 + PR | 约 14:25–14:40 |
| **合计 wall-clock** | **约 45 分钟**（含一次 ui-refresh 偶发失败的重跑） |

到达 45 分钟检查点时主体功能与数学验证已完成，剩余为文档与提交流程；**没有为压缩时间削减任何数学验证项**。

平台 Token / 积分：**未知**（当前环境不暴露计费与用量指标，未做估算）。

---

## 2. 返工记录

| # | 问题 | 处理 |
| --- | --- | --- |
| 1 | `PARAM_SPECS.seed` 上限 9999999 与场景默认种子 20261130 冲突，首轮标定直接返回"参数非法" | 上限改为 999999999，并保留 `validateConfig` 的严格校验 |
| 2 | 退化检测初版用"零空间维度 != 1"，导致带噪声数据（λ₁ 不再精确为 0）被误判为 `rotation-not-unique`，nullDim=0 | 改为"额外秩亏"判据：看第 2 小奇异值 `σ₂ ≤ σ_max·1e-3`，把设计中必需的 1 维零空间与真实退化分开 |
| 3 | 轴向离散度初版取"所有相对运动轴的最大两两夹角"，受小角度相对运动的离群轴影响（近共轴场景报 77°） | 改为以旋转角加权的平均轴为参考，同时报告平均偏离与最大偏离；退化判定改用条件数 |
| 4 | 近似共轴场景初版轴摆幅 1.5°，条件数仅 8.9，被判 `solved`（与场景教学目标不符） | 摆幅收敛到 0.35°，条件数 38.8；并把 `ill-conditioned` 阈值定为教学口径 30/50，写入 `observability.thresholds` |
| 5 | 样本数扫描的标准差用 `sqrt(rms²-mean²)`，浮点下出现负值 → `sqrt(NaN)` → SVG `y1="NaN"` 控制台报错 | 改为按样本直接计算 `sd = sqrt(Σ(x-x̄)²/(n-1))`；复测控制台 0 错误 |
| 6 | 测试文件里用 3×3 旋转矩阵乘 4×4 参考实现，`refMul` 崩在 `undefined` | 新增 `refMul3`，6 处调用改为 3×3 版本 |
| 7 | 浏览器用例 K4.fail 在场景循环之后才读取失败态，读到的是最后一个成功场景 | 把失败态断言移入 `degenerate-single-axis` 分支内 |
| 8 | `page.fill('NaN')` 对 `input[type=number]` 不合法（Playwright 直接抛错） | 改为 `evaluate` 置空值，走"非有限输入"分支 |

---

## 3. 数学测试与独立参考证据

### 3.1 独立参考实现

`tests/test66_hand_eye_calibration_math.js` 内部自带一套**与被测模块完全独立**的参考实现：
`refMul`（4×4）、`refMul3`（3×3）、`refInv`（`Rᵀ/-Rᵀt`）、`refApply`、`refRot`（直接写死的单轴旋转公式）。

- M1 的期望值全部来自参考实现或写死的解析值（如 `Rz(90°)` 把 `(1,0,0)` 映射为 `(0,1,0)`）。
- M2/M3 的合成数据用参考实现构造（`C = inv(X)·inv(G)·Z` 与 `C = inv(X)·G·Y`），
  再交给被测求解器；**没有**用被测的 `relativeEyeInHand` 生成期望值。
- M7.4 单独复述"手工 90°/180° 矩阵"核心案例，明确真值来源不是被测求解器。

### 3.2 无噪声实测精度

| 案例 | 旋转误差 | 平移误差 | 门禁 |
| --- | --- | --- | --- |
| M2 Eye-in-Hand（手工矩阵） | 2.68e-14° | 1.48e-14 mm | ≤1e-4° / ≤1e-6 mm |
| M3 Eye-to-Hand（手工矩阵） | 9.30e-15° | 1.61e-13 mm | ≤1e-4° / ≤1e-6 mm |
| M8 200 次随机最差值 | 4.47e-14° | 8.90e-13 mm | ≤1e-4° / ≤1e-6 mm |

门禁为**独立阈值**，未通过"强制修正结果"达标；结果也未做任何后处理贴合真值。

### 3.3 测试结果

`hand-eye-calibration-math`：**47 / 47 PASS**（M1–M8 全覆盖）。

关键统计：

- 200 次无噪声标定（100 种子 × 2 模式）：**200 求解成功、200 合法旋转、200 全部门禁通过、200 完全确定**。
- 200 次中最差方程残差：旋转 5.87e-14°、平移 1.56e-12 mm；最差独立验证：2.68e-14° / 2.57e-12 mm。
- 30 组带噪声（0.4° / 0.4mm，8 位姿）：**0 失败**；旋转均值 0.2149°（RMS 0.2355，max 0.4929），平移均值 2.883 mm（RMS 3.501，max 8.361）。
- 退化数据：12 组单轴 → 12 组 `rotation-not-unique`；8 组纯平移 → 8 组 `no-rotation`；**0 例伪成功**。

---

## 4. 每个预设场景的三策略实测结果

> 本批次是标定实验室，对照维度为"配置 / 噪声 / 退化"，不存在调度策略对照。
> 下表为六个预设场景的**实际运行数值**（Chromium 实测，同时由数学套件复核）。

| 场景 | 模式 | 位姿/验证 | 噪声 σ | 结论 | 旋转真值误差 | 平移真值误差 | 方程残差 max（旋转/平移） | 独立验证均值（旋转/平移） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A `eih-clean` | Eye-in-Hand | 10 / 4 | 0 / 0 | `solved` | 4.60e-15° | 4.96e-14 mm | 2.07e-14° / 2.15e-13 mm | 6.30e-15° / 8.24e-14 mm |
| B `eth-clean` | Eye-to-Hand | 10 / 4 | 0 / 0 | `solved` | 1.50e-14° | 5.80e-13 mm | 2.36e-14° / 9.96e-13 mm | 1.02e-14° / 7.63e-13 mm |
| C `noisy` | Eye-in-Hand | 12 / 4 | 0.5° / 0.5 mm | `solved` | 0.1859° | 0.8975 mm | 1.037° / 5.911 mm | 0.6385° / 3.717 mm |
| D `few-noisy` | Eye-in-Hand | 3 / 3 | 2° / 2 mm | `solved` | 2.603° | 10.30 mm | 2.145° / 13.91 mm | 3.743° / 86.97 mm |
| E `degenerate-single-axis` | Eye-in-Hand | 8 / 0 | 0 / 0 | `unobservable` | —（拒绝） | — | — | — |
| F `ill-near-coaxial` | Eye-in-Hand | 8 / 3 | 0 / 0 | `ill-conditioned` | 5.62e-14° | 1.02e-12 mm | 8.74e-15° / 2.92e-13 mm | 3.71e-15° / 5.52e-13 mm |

说明：

- 场景 D 只有 2 组相对运动 + 2° 噪声，独立验证平移均值放大到 82 mm —— **如实展示**"样本少 + 噪声大时误差显著放大"，未通过挑种子或删样本美化。
- 场景 F 秩仍满（`nullDim=1`）但条件数 38.75 > 阈值 30，因此判 `ill-conditioned` 并给出原因，而不是宣称成功。
- 场景 E 在数学层面属于设计零空间之外的**额外秩亏**（`numericalNullDim=2`），直接拒绝输出 `X`。

---

## 5. 硬约束 / 不变量检查

本实验室没有生产物流意义上的"硬约束违规"计数，等价项为**刚体合法性 + 数值不变量**：

| 检查 | 结果 |
| --- | --- |
| 输出 `X` 满足 `RᵀR=I`、`det=+1`、底行 `[0,0,0,1]` | 200/200 通过 |
| 噪声扰动后的观测 `C_i` 仍是合法 `SO(3)` | 14/14 通过（M6.1） |
| 时间/事件类不变量 | 不适用（无离散事件仿真） |
| 求解器接触真值 | **否**（`solveFromPoses(mode, G, C)` 接口无真值参数） |

---

## 6. 期末空料积压

**不适用**：本实验室不建模载具、物料池或期末库存（那是 Batch 9C-2E AGV 实验室的指标）。

---

## 7. 三引擎测试结果

| 引擎 | 版本 | 结果 |
| --- | --- | --- |
| Chromium（本机 chrome 通道） | 158.0.8127.89 | **44 / 44 PASS**（含 SW 预热 + 真实离线重载） |
| Firefox | Playwright 自带版本 | PASS：标定成功、三维 34 条线、矩阵 16 格、0 pageerror |
| WebKit | Playwright 自带版本 | PASS：同上 |

三引擎均为**本地实际执行**，非跳过；未出现"已安装但启动失败被吞掉"的情况。

---

## 8. 离线验证

1. 允许 Service Worker，等待 `navigator.serviceWorker.controller` 就绪；
2. **轮询等待** `/blog/js/hand-eye-calibration.js` 与 `/blog/js/hand-eye-calibration-demo.js` **实际进入 Cache Storage**（不是固定 `sleep`）；
3. 缓存未就绪时输出诊断（SW controller、active state、cache 名单、逐项命中）；
4. 切换离线后 `reload()`，等待 `hyeDemoRoot` 状态就绪；
5. 断言标定仍能完成且旋转误差 <1e-6°。

实测：两个脚本均命中缓存，离线重载后标定正常（K13.1 / K13.2 PASS）。

---

## 9. 受影响回归

| 套件 | 结果 | 备注 |
| --- | --- | --- |
| `hand-eye-calibration-math` | PASS 47/47 | 新增 |
| `hand-eye-calibration` | PASS 44/44 | 新增 |
| `lab` 分组（18 套） | PASS 18/18（123.7s） | 含 7 个既有实验室浏览器 spec（已同步卡片/互链数量断言） |
| `audit` | PASS（13.8s） | |
| `content-check` | PASS（0.4s） | |
| `ui-refresh` | 首轮 FAIL 1 项 → **重跑 PASS 59/59** | U1.3「文章详情渲染标题/目录/阅读进度」首轮 `toc=false, progress=false`；立即单跑 59/59 全通过 |
| `performance-accessibility` | PASS 59/59 | |
| `sw-consistency` | PASS 37/37 | |
| `sw-upgrade` | PASS 25/25 | |

### 关于 ui-refresh 的偶发失败（保留证据，不掩盖）

- 首轮失败详情：`FAIL U1.3 文章详情渲染标题/目录/阅读进度 ({title:"数字孪生在产线中的应用：不只是好看的3D", toc:false, tocLinks:0, progress:false, pad:"40px"})`
- 同一次运行中其余 58 项全部通过；**立即重跑该套件 59/59 全通过**。
- 该用例渲染路径与本批次改动（新增实验路由、CSS 追加块、SW 可选资产）无交集；判定为**测试时序偶发**，未修改断言、未增加固定等待。
- 风险：CI 上若再次命中同一偶发，需按同一证据链判断，不视为本批次产品缺陷。

---

## 10. 路由 / 缓存 / 套件集成

| 项 | 变更 |
| --- | --- |
| `js/app.js` | 新增 `STATIC_META` 条目、`/lab` 描述、`loadHandEyeLab()` 按需加载、`renderLabLinks` 第 10 项、`renderLabHub` 第 9 张卡片、`router` 分支、`unmount` 清理调用 |
| `css/style.css` | 新增 `/* Batch 9C-2F */` 样式块（三维视图、矩阵表、图表、状态与响应式） |
| `sw.js` | `OPTIONAL_ASSETS` 追加两个脚本；`CACHE_VERSION` `2026-11-30-1` → `2026-11-30-2`；`REQUIRED_ASSETS` / `FIRST_SCREEN_ASSETS` 与缓存策略未改 |
| `scripts/run_tests.py` | `TESTS` 注册 2 套（92→...→**96**）；`GROUPS.browser` 与 `GROUPS.lab` 同步 |
| 既有浏览器 spec | 7 个文件同步：`agv-scheduling` / `kalman-filter` / `motion-profile` / `oee-analysis` / `path-planning` / `pid-control` / `spc-analysis`（卡片 8→9、互链 9→10、`linkCount` 9→10、`hub.length` 8→9） |

正式套件数量核对：`python -c "import run_tests"` → `TESTS 96`、无重名。

---

## 11. 提交、PR 与 CI 状态

- 基线核对：开发开始时 `git fetch origin` 失败（`RPC failed; curl 28 … github.com:443`），
  本地最新可用提交为 `61bd83f`（Batch 9C-2E-R，含 9C-2E 全部内容），据此创建分支。
- 推送阶段网络恢复，`git fetch` 得到 `origin/main = 6d7fb40`（PR #44 squash 合并）。
  核对 `git diff --stat origin/main HEAD`：**只有本批次 18 个文件**（4299 insertions / 32 deletions），
  说明 9C-2E 内容与 main 完全一致，本批次没有夹带前一批次改动。
- PR 初次创建后 GitHub 报 `CONFLICTING`（squash 合并导致 9C-2E 提交在两侧重复）。
  处理：`git merge -X ours origin/main` 生成同步提交 `7fd03ff`，内容 diff 与合并前**逐文件相同**，
  PR 状态变为 `MERGEABLE`。未使用 force-push，未改写已有提交。
- 提交链：`79465b5`（功能提交）→ `7fd03ff`（同步 main 的合并提交）。

| 项 | 值 |
| --- | --- |
| PR | https://github.com/EricZhao666/blog/pull/45 |
| 状态 | OPEN / MERGEABLE |
| CI 工作流 | `content-gate` **PASS（7s）**；`tests`（node-22 / python-3.12，96 套串行）**in progress** |
| 云端完整回归结论 | **未知**（按交付约定不等待云端全量 CI 结束） |

CI 补记（以 PR 页面为准）：若云端出现失败，需与本地定向回归结果对照判断是环境差异还是产品缺陷；
本地 `lab`/`audit`/`content-check`/`performance-accessibility`/`sw-consistency`/`sw-upgrade` 均已通过。

---

## 12. 剩余限制与风险

1. **历史形态风险**：本分支相对 main 的提交列表包含 9C-2E 的两个提交（squash 合并导致），但**文件树差异只有本批次内容**；
   建议按 squash 方式合并，避免把 9C-2E 提交重复带入历史。
2. **ui-refresh 偶发**：见 §9，属测试时序，仍可能在 CI 复现。
3. **数学方法局限**：旋转用 `MᵀM` + Jacobi，非 SVD；条件数 >1e8 时只拒绝/警告。平移条件数为 QR 对角比估计。
4. **噪声模型**：仅相机观测右扰动，不建模机器人位姿误差与时间同步误差。
5. **无真实相机链路**：无内参、无棋盘格识别、无 PnP，因此不提供"像素重投影误差"（这是刻意不做，而不是未完成）。
6. **教学阈值**：2° / 3° / 30 / 50 为经验值，非行业标准。
7. **性能**：每次"重新生成并标定"会额外跑 5×3 次样本数扫描（15 次标定），页面首帧约 6 s 内可交互；未做大样本优化（位姿上限 20）。

---

## 13. 提交前自审对照

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| Eye-in-Hand 方程正确 | 是 | M2.1/M2.4；文档 §3 |
| Eye-to-Hand 方程正确 | 是 | M3.1/M3.3；文档 §4 |
| 变换输出方向正确 | 是 | M2.3（T_G_C）、M3.2（T_B_C 与其逆相差 2010 mm） |
| 真实数值求解而非真值回显 | 是 | 求解器接口只接收 G/C；200 次随机标定 |
| 求解器不访问合成真值 | 是 | `solveFromPoses(mode, G, C)` 无 truth 参数 |
| 非共轴三维运动验证 | 是 | 轴离散度 89.8°、最大相对旋转 98.4° |
| 旋转矩阵合法 | 是 | 200/200 `RᵀR=I`、`det=+1` |
| 无噪声独立精度门禁 | 是 | 2.68e-14° / 1.48e-14 mm（门禁 1e-4 / 1e-6） |
| 接近 180° 及微小角度处理 | 是 | M5.1–M5.3 |
| 退化检测有效 | 是 | M4.1–M4.8、M8.6 |
| 病态结果有明确警告 | 是 | 场景 F：`ill-conditioned` + 原因 |
| 旋转噪声保持 SO(3) | 是 | M6.1 |
| 独立验证样本不参与求解 | 是 | M7.1/M7.2 |
| 200 次无噪声随机标定 | 是 | M8.1–M8.4 |
| 带噪声统计验证 | 是 | M8.5（30 组） |
| 三维坐标变换交互 | 是 | K7.2–K7.4、K8.1–K8.3 |
| 非法输入及旧结果失效 | 是 | K5.1、K6.1、K6.2 |
| 三浏览器实际验证 | 是 | K14 + Chromium 全程 |
| SW 缓存就绪与离线重载 | 是 | K13.1/K13.2 |
| 九张卡片及十项互链 | 是 | K1.2/K1.3 + 7 个旧 spec 同步 |
| 96 套正式测试注册 | 是 | `TESTS 96`、无重名 |
| 三份完整交付文档 | 是 | 本文件、`HAND_EYE_CALIBRATION_MATH.md`、`BATCH9C2F_TEST_MATRIX.csv` |

---

## 14. Batch 9C-2F-R 修订记录（四元数符号一致性 + 可观测性）

### 14.1 缺陷复现（修复前，实际执行当前模块）

随机化真实手眼变换、固定标定板与机器人位姿（角度覆盖 0–180°），各 100 次无噪声标定：

| 模式 | 失败次数 | 最大旋转误差 | 最大平移误差 | 失败中仍报 `solved` |
| --- | --- | --- | --- | --- |
| Eye-in-Hand | 29 / 100 | 180° | 542.08 mm | 29 |
| Eye-to-Hand | 22 / 100 | 180° | 424.83 mm | 22 |

（任务书给出的参考为 28/35 → 63/200；本次用不同随机流复现到 51/200，缺陷性质与量级一致。）

**确定性最小反例**（独立参考矩阵构造，已固化为 M9.2/M9.3）：

- `X = Rot(z,180°), t=[20,-30,40] mm`
- 固定标定板 `= Rot(x,20°), t=[100,50,80] mm`
- `G0=I`，`G1=Rot(x,150°),t=[20,0,0]`，`G2=Rot(y,60°),t=[0,30,0]`，`G3=Rot(z,70°),t=[0,0,40]`

| 修复前 | Eye-in-Hand | Eye-to-Hand |
| --- | --- | --- |
| 结果 | `ok=true, level=solved` | `ok=true, level=solved` |
| 旋转误差 | **180°** | **180°** |
| 平移误差 | **75.46788378327 mm** | **38.74708198421662 mm** |

两个平移误差与任务书数值**逐位一致**，确认复现成功。

### 14.2 根因

`quatFromMat` 按 trace / x / y / z 四个分支恢复四元数，不同分支的标量符号不一致
（实测 `Rz(120°) → w=+0.5`，`Rz(240°) → w=−0.5`）。而 `q_A q_X = q_X q_B` 要求 A、B 符号相容；
一旦某对相对运动的 A、B 落在不同分支，线性系统的零空间里就没有真实 `q_X`，
最小特征向量给出一个"看起来正常但旋转差了 180°"的解，且残差判据当时不足以发现问题。

隔离实验（任务书）：**仅统一 `q_A`、`q_B` 的标量符号**即可让 63 次失败降为 0 次，据此定位根因。

### 14.3 修复

1. 非 180° 相对运动：利用共轭保持标量部分（`w_A = w_B`），把两侧统一规范化为 `w ≥ 0`，符号自动相容。
2. 相对旋转 `|w| ≤ 1e-7`（接近/恰好 180°）：符号不可由几何判定，改为按"当前解下 4 维方程残差更小"
   逐对选择符号，最多 3 轮（`ambiguousPairs` / `signIterations` 暴露给 UI 与测试）。
3. 修复后仍不一致 → 由拟合一致性判据拒绝（`rotation-sign-ambiguous` / `inconsistent-data`），不返回伪成功。
4. **未修改任何合成真值**，未改数据生成，未加正则项。

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| 最小反例 Eye-in-Hand | 180° / 75.4679 mm | 1.96e-15° / 3.73e-14 mm |
| 最小反例 Eye-to-Hand | 180° / 38.7471 mm | 2.41e-15° / 4.56e-14 mm |
| 随机 100 + 100（随机真值） | 51 失败 | **0 失败** |
| M11 独立随机 200 次 | — | 200/200 正常求解，最差 8.77e-14° / 9.90e-13 mm |
| 相对运动 179.999° | — | `solved`，误差 1.0e-14° |
| 相对运动恰好 180° | — | `solved`，误差 4.5e-15°，`ambiguousPairs=3` 已记录 |

### 14.4 可观测性与拟合一致性（新增）

- **几何跨度** `axisCovarianceSpreadDeg = acos(Σw|n·n̄|/Σw)`，只用机器人侧相对运动（本轮噪声不作用于 G），
  因此**不会被相机噪声抬起的数值秩掩盖**：含噪单轴运动 `numericalNullDim` 从 2 变成 0，
  但几何跨度仍为 0.000°，依旧判 `unobservable / rotation-not-unique`（M10.1）。
- **拟合一致性**：`relativeRotationFit = RMS(旋转残差)/maxAngle`、`relativeTranslationFit = RMS(平移残差)/平移尺度`。
  一致 / 偏弱（>5%、>10%）/ 不一致（>8%、>25%）三级；不一致时**拒绝**输出（M10.3）。
- **离群诊断**：残差 > 10×中位数且 > 1e-9 rad 记为离群对；占比 > 20% 直接拒绝。
- 修正了早期"把轴协方差最小特征值当共轴判据"的缺陷：只有 2 组相对运动时该矩阵必然秩 ≤ 2，
  会把正常数据误判为共轴（修复前会让 10/200 个 3 位姿用例降级为 ill-conditioned）。

### 14.5 噪声模型口径（Task 5）

- 平移噪声原为 `x,y ~ N(0,σ)`、`z ~ U(-σ,σ)`，三轴标准差不同（z 为 σ/√3）。
  **已统一为三个独立高斯分量**，`translationNoiseMm` 即每轴标准差。
- 文档明确：只实现了 `Rot(n̂,θ)` 右乘 + 加性平移，**不是**严格 SE(3) 指数映射（无耦合项、无 Jacobian）。
- 噪声口径变化导致场景 C/D 的实测数值变化（见 §4 已更新），分类不变。

### 14.6 ui-refresh U1.3 时序问题（Task 6）

- 检查结论：`hashTo()` 只等 `.article-detail` 出现，而目录/阅读进度在正文（`data/posts/<id>.md`）
  按需加载完成后才创建，因此确实存在**真实时序缺陷**（断言点早于组件就绪）。
- 最小修复：在该用例内等待 `.toc-panel .toc-link` 与 `.reading-progress` 同时出现（上限 15 s），
  超时被 `catch` 吞掉后仍由**原断言**给出明确 FAIL。未加固定 sleep、未降低断言、未修改阅读体验生产代码。
- 重跑 `ui-refresh`：59/59 PASS。

### 14.7 新增数学断言（47 → 64）

| 段 | 内容 |
| --- | --- |
| M9.1 | 根因复现：`quatFromMat` 对 Rz(120°)/Rz(240°) 给出相反标量符号 |
| M9.2 / M9.3 | 最小反例 Eye-in-Hand / Eye-to-Hand（独立参考矩阵构造），门禁 1e-4° / 1e-6 mm |
| M9.4 | 反例满足 `A·X_true = X_true·B`，证明失败只能来自符号处理 |
| M9.5 / M9.6 | 相对运动 179.999° 与恰好 180° 专项边界 |
| M10.1 | 含噪共轴：数值秩被噪声抬起但几何跨度=0，仍判不可观测 |
| M10.2 | 含噪近似共轴：不得报告 solved |
| M10.3 / M10.4 | 错误对应数据被拒绝；且该案例奇异值全部远离 0 |
| M10.5 | 2° 噪声的正常几何数据不被绝对残差门槛误杀 |
| M10.6 | 无噪声正常数据仍满足原 1e-4°/1e-6mm 门禁 |
| M11.1–M11.5 | 200 次随机真值（随机 X / 随机标定板 / 随机位姿）：无静默丢失、全部门禁、方向一致、确定性、正常求解占多数 |

### 14.8 修订后回归

| 套件 | 结果 |
| --- | --- |
| `hand-eye-calibration-math` | **64 / 64 PASS**（原 47 项全部保留） |
| `hand-eye-calibration` | **44 / 44 PASS**（Chromium + Firefox + WebKit，含 SW 离线） |
| `lab` 分组 | 18 / 18 PASS（113.7 s） |
| `ui-refresh` | 59 / 59 PASS |
| `performance-accessibility` | PASS |
| `sw-consistency` | PASS |

`CACHE_VERSION` 保持 `2026-11-30-2`；未改其他实验算法、SW 策略、知识管理与 CI 配置。

### 14.10 云端 CI 证据（修订前 head 326ed32）

PR #45 在修订前提交 `326ed32` 上的 **96 套串行回归已全部通过**：

| 工作流 / 任务 | 结果 | 耗时 |
| --- | --- | --- |
| `content-gate` / python-3.12 | **pass** | 7 s |
| `tests` / node-22 · python-3.12（PR 触发） | **pass** | 12 m 49 s |
| `tests` / node-22 · python-3.12（push 触发） | **pass** | 13 m 35 s |

本次修订提交 `23e67bc` 的云端回归需在推送成功后重新触发；推送时 GitHub 连接被重置
（`Recv failure: Connection was reset` / `Failed to connect to github.com:443`），已按"不伪造状态"原则如实记录。

### 14.9 返工耗时与平台成本

| 项目 | 实测 |
| --- | --- |
| 本次修订 wall-clock | 约 15 分钟（14:45–15:00，含复现、修复、新增断言、回归） |
| 平台 Token / 积分 | **未知**（环境不暴露用量） |
| 返工轮次 | 修复过程中 3 次迭代：①仅符号规范化（M8 出现 10 例外误判）②改为平均合成长度判定共轴 ③平移残差阈值单独放宽 |

---

## 最终状态

```
B9C2FR_PARTIAL
```

- 修订代码、测试与文档已**全部本地完成并通过定向回归**，但**推送被网络阻断**：
  `github.com:443` 连接被重置/超时（`Recv failure: Connection was reset`、`Failed to connect … after 21099 ms`），
  先后重试 6 次（含 90–100 s 间隔与 `http.version=HTTP/1.1`）均失败。
- 本地领先 `origin/feat/batch9c2f-hand-eye-calibration-lab` **3 个提交**（修订实现、修正文档、CI/成本补记），
  网络恢复后执行 `git push` 即可完成交付，无需再次改动。
- PR #45：https://github.com/EricZhao666/blog/pull/45（在本分支追加修订提交，未新建分支；未自动合并、未部署）
- 数学专项：**64 / 64 PASS**（原 47 项 + 新增 M9–M11 共 17 项）
- 浏览器验收：**44 / 44 PASS**（Chromium + Firefox + WebKit）
- 定向回归：`lab` 18/18、`ui-refresh` 59/59、`performance-accessibility`、`sw-consistency` 全部 PASS
- 修订前 head `326ed32` 的云端 96 套回归已 PASS（见 §14.10）；修订提交的云端回归需推送后触发
