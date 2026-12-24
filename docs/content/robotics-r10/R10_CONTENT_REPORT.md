# Content-R10 交付报告：机器人运动控制、轨迹规划与可靠执行

- **阶段**：Content-R10（分支 `content/r10-robot-motion-control`，基于最新 `origin/main` `87d5606` / PR #80 干净工作树构建，交付状态目标 `R10_PR_READY`）
- **正式基线（2026-12-24）**：文章 **138 篇**（+12）、论文 **332 篇**（+30，32 Zotero + 300 公开，0 重复）、图谱节点 **615 个**（+42，0 新增孤立）、静态文章页 **138 个**、sitemap **155 条**（+12）、RSS **138 条**、正式测试套件 **117 套**。
- **资源与版本契约**：首屏 JS **600,652 B / 640,000 B**（剩余 **39,348 B**；较 M5D 基线 594,290 B 仅因 `js/data.js` 内容自然增长 +6,362 B，硬预算未放宽）；`APP_VERSION` 与 SW `CACHE_VERSION` 同步递增为 **`2026-12-24-1`**，SW 全资产 50 项 / 2,980,091 B，digest `7a1195af7c12edb178e215f9d10dc648e42b78acc435edb274576d1eb7e34d78`。
- **生产发布白名单**：`pages_publish_artifact.py --check` PASS，白名单 **355 个文件 / 8,940,217 B**，`treeDigest = 0db798970f8b50c3811598deaa507e1abc9b13fc0ff7b9e1cb1acd95b4124a52`，引用闭包缺失 0，可复现构建通过。本阶段不修改生产 Pages 配置，不执行正式线上部署。
- **综合工程案例**：纯合成双轴柔性龙门伺服闭环仿真（`fn_x=8.5 Hz`, `fn_y=10.2 Hz`, `zeta=0.03`），4 策略 × 6 场景 = 24 次运行，严格区分指令平滑度、伺服跟踪/轮廓误差与机械残余振动；独立复算 24/24 匹配（`maxAbsDiff = 0.0`），单元测试 4/4 PASS；包含两个诚实反例（`S3_freq_plus15` 与 `S5_tight_saturation`），未将合成仿真数据描述为真实现场实测。

## 1. 开发基线与内容查重

- 起点严格基于最新远程 `origin/main`（`87d5606`，已人工合并 PR #80 / M5D），未使用 `D:/workfunny/blog` 旧工作树，未修改任何已冻结的 M4C/R7/R8/R9/M5A/M5B/M5C/M5D 历史证据。
- **全站查重与知识缺口分析**：
  - 既有 126 篇文章中，R4 系列已涵盖李群 `SE(3)` 几何、RNEA/ABA 刚体动力学基础、基础采样式运动规划与传统 PID/CTC 控制，R7 系列涵盖过程闭环控制与基础 MPC。
  - **缺口定位**：缺少面向工业机器人高精度与高可靠执行层的关键工程主题——运动学标定与多约束 QP-IK、动力学参数辨识与 LuGre 摩擦前馈、路径圆角过渡与约束时间参数化、Jerk-limited 在线轨迹生成（OTG）、工业伺服级联控制（ZPETC + DOB）、多轴同步与轮廓误差控制（CCC）、柔性结构振动分析与输入整形（ZV/ZVD/EI）、无源阻抗/导纳与能量罐、实时 MPC 求解器（RTI/OSQP/HPIPM）、基于 CBF 的动态避障、碰撞检测与故障恢复。
  - 全部 12 篇新文章均以独立核心系列 **R10**（`slug: robot-motion-control`，名称 `机器人运动控制与可靠执行系列`）注册，与现有 R4/R7 形成互补并建立双向 WikiLink 引用，无标题或核心内容重复。
- **论文去重与真实性核验**：
  - 30 篇新增论文在合入前全部与既有 302 篇按 DOI 和规范化标题查重（查出并替换了 1 篇已存在的 `pub-pham-toppra-2018`，替换为 `pub-piazzi-visioli-minjerk-2000`，DOI `10.1109/41.824136`）。
  - 30 篇论文均经 DOI Content Negotiation (CSL)、Semantic Scholar DOI Batch 或 arXiv Atom API 实时核验（证据见 `evidence/papers-verification.json`）。其中 **11 篇**有真实开放摘要，**19 篇**无开放摘要时诚实留空（计入内容审计非阻断 WARNING），**绝不编造摘要或元数据**。

## 2. 新增技术文章清单（12 篇）

系列：`机器人运动控制与可靠执行系列`（代码 `R10`，slug `robot-motion-control`），发布日期 `2026-12-24`，顺序 `1–12`。每篇均包含工程背景、数学模型与公式、算法原理与适用条件、工程参数整定、可复现代码示例、局限性与失效条件，以及站内 WikiLink 与 R10 真实学术论文引用。

| # | 文章 ID | 标题 |
| --- | --- | --- |
| 1 | `robot-kinematic-calibration-qp-ik` | 机器人运动学标定、奇异规避与多约束 QP 逆运动学 |
| 2 | `robot-dynamics-identification-friction-feedforward` | 机器人动力学最小惯性参数辨识、摩擦建模与前馈补偿 |
| 3 | `path-blending-constrained-time-parameterization` | 路径圆角过渡与多约束时间最优参数化工程实践 |
| 4 | `jerk-limited-online-trajectory-generation` | Jerk-Limited 在线轨迹生成（OTG）：时间同步与瞬时重规划 |
| 5 | `industrial-servo-cascade-zpetc-dob` | 工业伺服级联控制架构：ZPETC 零相位前馈与扰动观测器 |
| 6 | `multiaxis-synchronization-contour-error-control` | 多轴运动同步与交叉耦合轮廓误差控制（CCC） |
| 7 | `robot-vibration-analysis-input-shaping` | 机器人柔性结构振动分析与零振动输入整形（ZV/ZVD/EI） |
| 8 | `passivity-impedance-admittance-energy-tank` | 阻抗控制、导纳控制与基于能量罐的无源性安全边界 |
| 9 | `realtime-mpc-motion-control-solvers` | 机器人运动控制中的实时 MPC：RTI、OSQP 与 HPIPM 工程落地 |
| 10 | `dynamic-motion-planning-cbf-collision-avoidance` | 动态运动规划与控制障碍函数（CBF）实时碰撞规避 |
| 11 | `robot-execution-monitoring-collision-fault-recovery` | 机器人执行监控、广义动量碰撞检测与安全故障恢复 |
| 12 | `multiaxis-flexible-servo-motion-vibration-case` | 综合工程案例：双轴柔性伺服多轴同步、轮廓误差与振动抑制对比 |

## 3. 新增学术论文清单（30 篇，实时核验 0 重复）

完整记录见 `CONTENT_R10_SOURCE_REGISTER.csv`、`robotics_r10_papers.bib` 与 `evidence/papers-verification.json`；已合入 `data/papers/public-papers.json` 并通过 `python scripts/public_papers.py --sync` 同步至 `js/papers.js`（总计 332 篇，全部 30 篇均已被 R10 文章显式引用，0 新增孤立节点）。

| # | 论文 ID | 年份 | 标题 | DOI | 摘要 |
| --- | --- | ---: | --- | --- | --- |
| 1 | `pub-hayati-mirmirani-calibration-1985` | 1985 | Improving the absolute positioning accuracy of robot manipulators | `10.1002/rob.4620020406` | 无 |
| 2 | `pub-hollerbach-wampler-calibration-1996` | 1996 | The Calibration Index and Taxonomy for Robot Kinematic Calibration Methods | `10.1177/027836499601500604` | 有 |
| 3 | `pub-chiaverini-dls-ik-1994` | 1994 | Review of the damped least-squares inverse kinematics with experiments on an industrial robot manipulator | `10.1109/87.294335` | 无 |
| 4 | `pub-gautier-khalil-inertial-params-1990` | 1990 | Direct calculation of minimum set of inertial parameters of serial robots | `10.1109/70.56655` | 有 |
| 5 | `pub-armstrong-friction-survey-1994` | 1994 | A survey of models, analysis tools and compensation methods for the control of machines with friction | `10.1016/0005-1098(94)90209-7` | 有 |
| 6 | `pub-canudas-lugre-friction-1995` | 1995 | A new model for control of systems with friction | `10.1109/9.376053` | 无 |
| 7 | `pub-piazzi-visioli-minjerk-2000` | 2000 | Global minimum-jerk trajectory planning of robot manipulators | `10.1109/41.824136` | 无 |
| 8 | `pub-verscheure-convex-topp-2009` | 2009 | Time-Optimal Path Tracking for Robots: A Convex Optimization Approach | `10.1109/TAC.2009.2028959` | 无 |
| 9 | `pub-biagiotti-fir-trajectory-2019` | 2019 | Trajectory generation via FIR filters: A procedure for time-optimization under kinematic and frequency constraints | `10.1016/j.conengprac.2019.03.017` | 有 |
| 10 | `pub-kroger-otg-2010` | 2010 | Online Trajectory Generation: Basic Concepts for Instantaneous Reactions to Unforeseen Events | `10.1109/TRO.2009.2035744` | 无 |
| 11 | `pub-kroger-reflexxes-2011` | 2011 | Opening the door to new sensor-based robot applications—The Reflexxes Motion Libraries | `10.1109/ICRA.2011.5980578` | 无 |
| 12 | `pub-macfarlane-jerk-bounded-2003` | 2003 | Jerk-bounded manipulator trajectory planning: design for real-time applications | `10.1109/TRA.2002.807548` | 无 |
| 13 | `pub-tomizuka-zpetc-1987` | 1987 | Zero Phase Error Tracking Algorithm for Digital Control | `10.1115/1.3143822` | 无 |
| 14 | `pub-ohnishi-mechatronics-dob-1996` | 1996 | Motion Control for Advanced Mechatronics | `10.1109/3516.491410` | 有 |
| 15 | `pub-chen-dobc-overview-2016` | 2016 | Disturbance-Observer-Based Control and Related Methods—An Overview | `10.1109/TIE.2015.2478397` | 有 |
| 16 | `pub-koren-cross-coupled-1980` | 1980 | Cross-Coupled Biaxial Computer Control for Manufacturing Systems | `10.1115/1.3149612` | 无 |
| 17 | `pub-koren-lo-variable-gain-ccc-1991` | 1991 | Variable-Gain Cross-Coupling Controller for Contouring | `10.1016/S0007-8506(07)62009-5` | 无 |
| 18 | `pub-sun-adaptive-sync-2003` | 2003 | Position synchronization of multiple motion axes with adaptive coupling control | `10.1016/S0005-1098(03)00037-2` | 无 |
| 19 | `pub-singer-seering-input-shaping-1990` | 1990 | Preshaping Command Inputs to Reduce System Vibration | `10.1115/1.2894142` | 无 |
| 20 | `pub-singhose-ei-shaper-1994` | 1994 | Residual Vibration Reduction Using Vector Diagrams to Generate Shaped Inputs | `10.1115/1.2919428` | 有 |
| 21 | `pub-singhose-command-shaping-review-2009` | 2009 | Command shaping for flexible systems: A review of the first 50 years | `10.1007/s12541-009-0084-2` | 无 |
| 22 | `pub-hogan-impedance-control-1985` | 1985 | Impedance Control: An Approach to Manipulation: Part I—Theory | `10.1115/1.3140702` | 无 |
| 23 | `pub-colgate-hogan-passivity-1988` | 1988 | Robust control of dynamically interacting systems | `10.1080/00207178808906161` | 无 |
| 24 | `pub-ferraguti-energy-tank-2013` | 2013 | A tank-based approach to impedance control with variable stiffness | `10.1109/ICRA.2013.6631284` | 有 |
| 25 | `pub-diehl-rti-nmpc-2002` | 2000 | Real-time optimization and nonlinear model predictive control of processes governed by differential-algebraic equations | `10.1016/S0959-1524(01)00023-3` | 无 |
| 26 | `pub-stellato-osqp-2020` | 2020 | OSQP: an operator splitting solver for quadratic programs | `10.1007/s12532-020-00179-2` | 有 |
| 27 | `pub-frison-hpipm-2020` | 2020 | HPIPM: a high-performance quadratic programming framework for model predictive control | `10.48550/arXiv.2003.02547` | 有 |
| 28 | `pub-khatib-potential-field-1986` | 1985 | Real-Time Obstacle Avoidance for Manipulators and Mobile Robots | `10.1177/027836498600500106` | 无 |
| 29 | `pub-ames-cbf-ecc-2019` | 2019 | Control Barrier Functions: Theory and Applications | `10.23919/ECC.2019.8796030` | 有 |
| 30 | `pub-haddadin-collision-survey-2017` | 2017 | Robot Collisions: A Survey on Detection, Isolation, and Identification | `10.1109/TRO.2017.2723903` | 无 |

## 4. 综合工程案例：双轴柔性伺服同步与振动抑制

- **代码与产出**：`case/simulate_multiaxis_motion.py`（主仿真）、`case/verify_recompute.py`（独立 8 子步 Heun/RK2 复算）、`case/test_case_r10.py`（4 项单元测试）、`case/results_summary.json/.csv`、`case/nominal_timeseries.csv`、`case/fig1_nominal_comparison.svg`、`case/fig2_sensitivity_tradeoff.svg`。
- **数据性质**：纯合成双轴柔性龙门伺服物理仿真（`fn_x = 8.5 Hz`, `fn_y = 10.2 Hz`, `zeta = 0.03`），所有结论仅限本合成动力学模型，不代表真实现场实测收益。
- **对比策略**：A（梯形速度规划）、B（五次多项式）、C（Jerk-limited S 曲线）、D（S 曲线 + ZVD 输入整形 + 交叉耦合轮廓控制 CCC）。
- **核心量化对比（`results_summary.json`）**：

| 场景 | 策略 A（梯形） | 策略 B（五次多项式） | 策略 C（S 曲线） | 策略 D（S 曲线+ZVD+CCC） | 关键观察 |
| --- | --- | --- | --- | --- | --- |
| `S1_nominal` | `Tset=1.277s`, `vib=1.000mm`, `ec=0.247mm` | `Tset=1.693s`, `vib=0.047mm`, `ec=0.077mm` | `Tset=1.319s`, `vib=0.221mm`, `ec=0.236mm` | `Tset=1.310s`, `vib=0.121mm`, `ec=0.196mm` | D 残余振动较 C 降 45%，轮廓误差降 17% |
| `S2_freq_minus15` | 振动恶化 | 慢但稳 | `Tset=1.355s`, `vib=0.385mm` | `Tset=1.302s`, `vib=0.188mm` | 频率偏低 15% 时 ZVD 鲁棒性显著，D 提前 53ms 整定 |
| `S3_freq_plus15`（反例 1） | — | — | `Tset=1.252s`, `vib=0.143mm` | `Tset=1.315s` | 未整形振动已低于 0.20mm 阈值，ZVD 纯延迟反致 D 慢 63ms |
| `S4_load_mass_plus35` | — | — | `vib=1.257mm`, `ec=1.186mm` | `Tset=1.368s`, `vib=0.196mm`, `ec=0.781mm` | 负载增重 35% 下 D 抑振 84%、降轮廓误差 34%，整定最快 |
| `S5_tight_saturation`（反例 2） | `sat=19.9%`, `ec=9.441mm`, `Tset=1.989s` | `sat=0.0%`, `ec=0.077mm`, `Tset=1.693s` | `sat=16.2%`, `ec=7.876mm`, `Tset=2.060s` | `sat=12.4%`, `ec=2.914mm`, `Tset=2.179s` | 执行器紧饱和下保守的 B 无饱和且最快整定，D 并非最优 |
| `S6_short_stroke` | `Tset=0.490s`, `vib=1.032mm` | `Tset=0.543s` | `Tcmd=0.465s`, `Tset=0.532s` | `Tcmd=0.583s`, `Tset=0.514s`, `vib=0.128mm` | 短行程下 ZVD 指令时间多 25%，综合整定时间略优 |

- **复算与单元测试**：`verify_recompute.py` 独立复算 **24/24 运行全部一致（`maxAbsDiff = 0.0`）**，输出 `evidence/case-recompute.json`；`test_case_r10.py` **4/4 PASS**。

## 5. 知识体系集成与搜索评测

- **导航与路线**：`js/tech-navigation.js` 注册 `R10`（`robot-motion-control`）为第 10 个核心系列，并在路线 A（`fundamentals`）追加 2 个 R10 阶段与综合案例入口；`tests/browser/tech-navigation.spec.js` **95/95 PASS**，`tests/browser/search-discovery.spec.js` **73/73 PASS**。
- **全量搜索评测（真实 Chromium，`tests/browser/search-eval.js`）**：

| 评测集 | 查询数 | 召回 | Internal Top-1 / Top-3 / Top-5 | UI Top-1 / Top-3 / Top-5 | 证据文件 |
| --- | ---: | --- | --- | --- | --- |
| 冻结基线集（M3B-R） | 58（56+2 无结果） | 56/56（2/2 无结果通过） | 83.9% / 96.4% / 100.0% | 64.3% / 82.1% / 92.9% | `evidence/search-eval-58-r10.json` |
| R7 领域集 | 12 | 12/12 | 83.3% / 100.0% / 100.0% | 83.3% / 100.0% / 100.0% | `evidence/search-eval-r7-r10.json` |
| R8 领域集 | 12 | 12/12 | 66.7% / 91.7% / 100.0% | 66.7% / 100.0% / 100.0% | `evidence/search-eval-r8-r10.json` |
| R9 领域集 | 12 | 12/12 | 83.3% / 91.7% / 100.0% | 16.7% / 83.3% / 100.0% | `evidence/search-eval-r9-r10.json` |
| **R10 领域集（新增）** | **12** | **12/12** | **100.0% / 100.0% / 100.0%** | **91.7% / 100.0% / 100.0%** | `evidence/search-eval-r10-r10.json` |

## 6. 审计、资源预算与发布白名单

| 指标 | M5D 正式基线 | Content-R10 当前 | 变化 |
| --- | ---: | ---: | ---: |
| 文章 / 论文 | 126 / 302 | 138 / 332 | +12 / +30 |
| 图谱节点 / 显式边 / 系列边 / 孤立 | 573 / 1195 / 578 / 147 | 615 / 1274 / 644 / 147 | +42 / +79 / +66 / 0 |
| 静态文章页 / sitemap / RSS | 126 / 143 / 126 | 138 / 155 / 138 | +12 / +12 / +12 |
| 首屏 JS / 硬预算 / 剩余（B） | 594,290 / 640,000 / 45,710 | 600,652 / 640,000 / 39,348 | +6,362 |
| 搜索索引 / 内容图谱（B） | 1,005,104 / 630,956 | 1,113,741 / 685,870 | +108,637 / +54,914 |
| APP_VERSION / CACHE_VERSION | 2026-12-23-1 | 2026-12-24-1 | 同步递增 |
| 白名单文件数 / 总字节数 | 331 / 8,401,545 B | 355 / 8,940,217 B | +24 / +538,672 B |

- `scripts/content_audit.py`：**PASS**（10/10 区域，0 BLOCKER，132 WARNING，4 MANUAL_REVIEW；证据 `evidence/content-audit-after.json`）。
- `scripts/resource_budget.py --check`：**PASS**（0 BLOCKER；证据 `evidence/resource-budget-after.json`）。
- `scripts/pages_publish_artifact.py --check`：**PASS**（355 文件 / 8,940,217 B，确定性与闭包通过；证据 `evidence/pages-artifact-check.json`）。
- `scripts/check_readme_stats.py`：**PASS (5/5)**。

## 7. 交付状态与发布边界说明

- 本阶段提交独立 PR 接受 GitHub Actions 远程全量门禁（Push tests、PR tests、Content-gate、Cross-browser）验证。
- 依据 M5C-P 生产发布策略，GitHub Pages 生产站点采用受控的 GitHub Actions 手动工作流发布；**人工合并本 PR 不会自动覆盖线上生产站点**，正式上线需在另行授权后通过 `pages-artifact-deploy` 触发。
- 最终交付状态：**`R10_PR_READY`**（不自动合并 PR，不直接推送 `main`，不启动 M5E 或 Content-R11）。
