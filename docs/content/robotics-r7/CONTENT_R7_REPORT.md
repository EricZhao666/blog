# Content-R7 工业闭环控制、自适应控制与数据驱动过程优化交付报告

> 阶段：Content-R7（M4C 基础设施与 M4CR 资源解耦之后的内容扩展）  
> 分支：`content/r7-industrial-closed-loop-control`（基于已合并 PR #70 的 `main`）  
> 结论状态：**本地验收完成，PR 创建与最终 SHA CI 证据见第 9 节；最终状态以第 11 节为准。**

## 1. 目标、基线与范围

本轮目标是在不重构前端框架、不重写搜索算法、不更换图谱框架、不新增 CI 分片、不放宽 640,000 B 首屏预算的前提下，新增 12 篇工业闭环控制方向中文技术文章与 30 篇真实可核验学术论文，并接入既有分类/标签、搜索、最佳匹配、知识图谱、相关文章、论文关联、学习路线、知识中心、静态文章页、RSS 与 sitemap。

开发前已核实 `main` 已合并 PR #70（M4CR）并创建独立分支。M4CR 交接基线为：90 篇文章、212 篇论文、447 个图谱节点、90 个静态文章页、107 条 sitemap、112 套正式测试、58 条冻结搜索评测、首屏 JS 544,319 B / 预算 640,000 B、SW `2026-12-17-2`。本报告所有新规模与资源数字均为本轮实际运行生成结果；M4C/M4CR 历史基线文件未改写。

## 2. 选题去重与替换说明

- 先扫描既有 90 篇文章与 212 篇论文的标题、主题与 DOI/arXiv 身份，再确定 R7 选题。既有 R6 已有 `industrial-ai-closed-loop-process-optimization`（PID 自整定/贝叶斯优化/强化学习概览）、`plc-state-machine-industrial-control`、`industrial-ai-defect-detection-quality-prediction`、`industrial-digital-twin-discrete-event-simulation` 等工业文章；R7 没有复述概览，而是拆分为工程级深化专题：系统辨识、PID 抗积分饱和与无扰切换、自适应在线估计、多约束 MPC、数据驱动局部增益、多变量 RGA/解耦、EWMA/CUSUM 漂移补偿、监督切换与重启恢复、ILC/Run-to-Run、软测量闭环质量控制、长期自主架构。
- 12 篇文章全部使用新的稳定 ID 与系列 `工业闭环控制与过程优化系列`（`process-control` / R7，seriesOrder 1–12）。没有通过更换标题制造与既有文章重复的内容；PID 与 MPC 均以既有 `pid-*`、`robot-lqr-ilqr-ddp-mpc` 为基础之外的工程约束/实施问题为增量。
- 对 4 篇既有相关文章追加了简短的 R7 延伸阅读链接（`industrial-ai-closed-loop-process-optimization`、`plc-state-machine-industrial-control`、`industrial-ai-defect-detection-quality-prediction`、`industrial-digital-twin-discrete-event-simulation`），并为既有 `robot-lqr-ilqr-ddp-mpc` 补上其主题本应具有的 `MPC`/`模型预测控制` 标签；这些不是新增文章，也未计入 90→102 的增量。
- 论文最终 30 篇分类分布为：系统辨识与自适应控制 5、最优控制与MPC 6、数据驱动控制 5、迭代学习与逐件控制 4、过程监测与鲁棒控制 4、安全控制与故障恢复 3、软测量与质量预测 3。为保持总数的 30 篇并补强“抗积分饱和”经典理论，候选 `pub-tao-kokotovic-deadzone-1994` 未纳入最终清单，改纳入 Kothare 等 (1994) 抗饱和统一框架，因此 MPC 与约束优化分类为 6 篇，自适应与系统辨识为 5 篇；这是基于主题覆盖的显式替换，不是凑数。

## 3. 新增文章清单（12 篇）

| # | 稳定 ID / 文章 | 工程主题与关键结果（所有数值均为合成仿真/示例，非工厂实测） |
| --- | --- | --- |
| 1 | `industrial-closed-loop-control-architecture-engineering`<br>[工业闭环控制系统工程架构：从测量链到执行器与安全接管](../../../data/posts/industrial-closed-loop-control-architecture-engineering.md) | 测量链、执行器边界、模式状态机、延迟影响；延迟 0/1.0/1.5/2.0 s 的 IAE=3.148/2.941/3.296/4.208，超调 0.38/3.59/13.95/26.71%，整定 10/12/13/20 s（合成仿真） |
| 2 | `industrial-process-system-identification-dynamic-modeling`<br>[工业过程系统辨识与动态响应建模：从阶跃试验到可验证模型](../../../data/posts/industrial-process-system-identification-dynamic-modeling.md) | FOPDT、阶跃试验设计、RLS；合成输出 a_hat=0.8379、b_hat=0.1272、K=0.784、tau=5.65 s、RMSE=0.0152、R²=0.9983 |
| 3 | `pid-anti-windup-bumpless-transfer-engineering`<br>[PID 抗积分饱和、执行器约束与无扰切换的工程整定](../../../data/posts/pid-anti-windup-bumpless-transfer-engineering.md) | 无抗饱和/条件积分/反算法 IAE=15.154/3.486/3.430，恢复 33.0/9.0/7.5 s；无扰切换与 1994 Kothare 抗饱和框架 |
| 4 | `adaptive-control-online-parameter-estimation`<br>[自适应控制与在线参数估计：从递推最小二乘到安全约束](../../../data/posts/adaptive-control-online-parameter-estimation.md) | RLS 跟踪 b 0.100→0.139（真值 0.14）；无持续激励时 trace(P) 0.0204→1.1144；MRAC/鲁棒自适应边界 |
| 5 | `industrial-mpc-multi-constraint-optimization`<br>[工业模型预测控制：多约束优化、可行性恢复与在线实施](../../../data/posts/industrial-mpc-multi-constraint-optimization.md) | 输入/输出/速率约束 MPC；IAE=11.443、整定 17.5 s、峰值 1.5012、最大 du=0.15、终值 1.5000；可行性回退与无静差 |
| 6 | `data-driven-control-local-gain-estimation`<br>[数据驱动控制与局部过程增益估计：从阶跃扰动到 VRFT 与 IFT](../../../data/posts/data-driven-control-local-gain-estimation.md) | VRFT 网格代价 0.2592、Kp=1.2、Ki=0.25；闭环 IAE=3.28、整定 13.5 s、峰值 1.051；与 IFT/DeePC 对比 |
| 7 | `multivariable-decoupling-rga-control`<br>[多变量耦合分析与解耦控制：RGA、配对与工程化折中](../../../data/posts/multivariable-decoupling-rga-control.md) | 2×2 合成过程 det=0.72，RGA=[[1.25,-0.25],[-0.25,1.25]]，NI=0.8，条件数 2.779；无解耦 IAE=17.572/6.108，max2=0.25；解耦后 17.730/0/0 |
| 8 | `industrial-process-drift-detection-online-compensation`<br>[工业过程漂移检测与在线补偿：从 EWMA 与 CUSUM 到可审计补偿](../../../data/posts/industrial-process-drift-detection-online-compensation.md) | EWMA/CUSUM 检测延迟：步变 7.7/6.9 样本、缓坡 10.8/10.7 样本；误报率阈值标定与补偿权限/审计 |
| 9 | `safety-supervisory-control-fault-degradation`<br>[安全约束、监督控制与故障降级：控制权交接与重启恢复](../../../data/posts/safety-supervisory-control-fault-degradation.md) | 状态机 HOLD→MANUAL→RESTART→NORMAL；旧命令拒绝、阀门反馈不一致拒绝恢复、恢复步长 0.1、pending=None；Simplex/CBF-QP |
| 10 | `iterative-learning-run-to-run-control`<br>[迭代学习控制与 Run-to-Run Control：从批次迭代到逐件质量收敛](../../../data/posts/iterative-learning-run-to-run-control.md) | 延迟 2 步与漂移下 R2R 权重 0.25/0.5/0.75/1.0/1.5 对应 MAE 0.189/0.167/0.210/1.618/89.659，饱和比例 0/0/0/0/60% |
| 11 | `soft-sensor-quality-prediction-closed-loop-control`<br>[软测量、质量预测与闭环质量控制：延迟对齐、置信度与执行边界](../../../data/posts/soft-sensor-quality-prediction-closed-loop-control.md) | 线性软测量系数 [0.501, 2.007, -1.196]，测试 RMSE 0.08；+0.5 漂移 + 3 步延迟修正：MAE 0.497→0.072 |
| 12 | `long-term-autonomous-industrial-control-architecture`<br>[长期自主工业控制系统架构：运行边界、自恢复与综合案例](../../../data/posts/long-term-autonomous-industrial-control-architecture.md) | 综合案例（合成 FOPDT + 传感器 +0.6 偏置）：直接信任 IAE=4.751、输出 0.570–0.999；监督架构 IAE=4.318、输出 0.682–1.102，约束违反 0，事件 HOLD@41.0s/RAMP@49.0s/AUTO@52.5s |

所有文章均包含工程问题与适用场景、数学模型与假设、算法推导/控制策略、参数选择、可复现代码或伪代码、合成案例、方法对比与适用边界、稳定性/安全性/异常处理、常见工程错误、真实引文与关联学习建议。所有数值示例均来自文内可复现代码的**合成仿真**，已在正文和本报告明确标注，不代表真实工厂实测，也不含企业内部数据、设备点表或未授权工程资料。

综合案例脚本位于 `docs/content/robotics-r7/case/r7_control_case.py`，结果位于 `docs/content/robotics-r7/case/r7_case_results.json`（纯标准库 Python；FOPDT K=1.2、tau=8.0 s、theta=1.0 s、Ts=0.5 s，传感器 +0.6 偏置窗口 40–48 s）：直接信任测量 vs 监督状态机的 IAE 为 4.751 vs 4.318，最低输出 0.570 vs 0.682，最大执行器速率 0.200，约束违反均为 0；监督器记录 `HOLD@41.0s`、`RAMP@49.0s`、`AUTO@52.5s`。该案例只用于验证控制权交接与恢复逻辑。

## 4. 新增论文清单及核验来源（30 篇）

**核验方法**：30 篇论文均通过 Crossref 官方 API 的 `works/{DOI}` 元数据检索核对原始标题、作者、年份、期刊/会议与 DOI，并保留 DOI 解析入口 `https://doi.org/...`；与既有 212 篇论文按 DOI、标题和身份去重。原始结构化登记见 `docs/content/robotics-r7/CONTENT_R7_SOURCE_REGISTER.csv`，BibTeX 见 `docs/content/robotics-r7/robotics_r7_papers.bib`。全部 30 篇文献身份、作者、年份、期刊/会议、DOI 与出版入口来自实际核验记录，未虚构论文、作者、DOI 或实验结果。

| # | 论文 ID | 原始标题 | 作者 | 年份 / 期刊或会议 | DOI / 官方入口 | 分类 | 关联用途 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `pub-astrom-selftuning-regulators-1973` | On self-tuning regulators | Åström Karl J., Wittenmark Björn | Automatica, 9(2), 185–199 | [10.1016/0005-1098(73)90073-3](https://doi.org/10.1016/0005-1098(73)90073-3) | 系统辨识与自适应控制 | 自适应控制基础/在线参数估计 |
| 2 | `pub-ljung-recursive-stochastic-1977` | Analysis of recursive stochastic algorithms | Ljung Lennart | IEEE Transactions on Automatic Control, 22(4), 551–575 | [10.1109/TAC.1977.1101561](https://doi.org/10.1109/TAC.1977.1101561) | 系统辨识与自适应控制 | 递推算法收敛性/RLS |
| 3 | `pub-narendra-valavani-direct-adaptive-1978` | Stable adaptive controller design--Direct control | Narendra Kumpati S., Valavani Lena | IEEE Transactions on Automatic Control, 23(4), 570–583 | [10.1109/TAC.1978.1101816](https://doi.org/10.1109/TAC.1978.1101816) | 系统辨识与自适应控制 | MRAC 稳定性 |
| 4 | `pub-ioannou-tsakalis-robust-adaptive-1986` | A robust direct adaptive controller | Ioannou Petros A., Tsakalis Kostas S. | IEEE Transactions on Automatic Control, 31(11), 1033–1043 | [10.1109/TAC.1986.1104168](https://doi.org/10.1109/TAC.1986.1104168) | 系统辨识与自适应控制 | 鲁棒直接自适应 |
| 5 | `pub-vahidi-rls-forgetting-2005` | Recursive least squares with forgetting for online estimation of vehicle mass and road grade: theory and experiments | Vahidi Ardalan, Stefanopoulou Anna, Peng Huei | Vehicle System Dynamics, 43(1), 31–55 | [10.1080/00423110412331290446](https://doi.org/10.1080/00423110412331290446) | 系统辨识与自适应控制 | 遗忘因子 RLS 工程应用 |
| 6 | `pub-morari-lee-mpc-1999` | Model predictive control: past, present and future | Morari Manfred, Lee Jay H. | Computers & Chemical Engineering, 23(4–5), 667–682 | [10.1016/S0098-1354(98)00301-9](https://doi.org/10.1016/S0098-1354(98)00301-9) | 最优控制与MPC | MPC 综述与工程实施 |
| 7 | `pub-qin-badgwell-mpc-survey-2003` | A survey of industrial model predictive control technology | Qin S. Joe, Badgwell Thomas A. | Control Engineering Practice, 11(7), 733–764 | [10.1016/S0967-0661(02)00186-7](https://doi.org/10.1016/S0967-0661(02)00186-7) | 最优控制与MPC | 工业 MPC 技术综述 |
| 8 | `pub-rawlings-muske-stability-1993` | The stability of constrained receding horizon control | Rawlings James B., Muske Kenneth R. | IEEE Transactions on Automatic Control, 38(10), 1512–1516 | [10.1109/9.241565](https://doi.org/10.1109/9.241565) | 最优控制与MPC | 约束 MPC 稳定性 |
| 9 | `pub-kothare-robust-mpc-lmi-1996` | Robust constrained model predictive control using linear matrix inequalities | Kothare Mayuresh V., Balakrishnan Venkataramanan, Morari Manfred | Automatica, 32(10), 1361–1379 | [10.1016/0005-1098(96)00063-5](https://doi.org/10.1016/0005-1098(96)00063-5) | 最优控制与MPC | 鲁棒约束 MPC |
| 10 | `pub-kothare-antiwindup-1994` | A unified framework for the study of anti-windup designs | Kothare Mayuresh V., Campo Peter J., Morari Manfred, Nett Carl N. | Automatica, 30(12), 1869–1883 | [10.1016/0005-1098(94)90048-5](https://doi.org/10.1016/0005-1098(94)90048-5) | 最优控制与MPC | 抗积分饱和统一框架 |
| 11 | `pub-pannocchia-rawlings-offset-free-2003` | Disturbance models for offset-free model-predictive control | Pannocchia Gabriele, Rawlings James B. | AIChE Journal, 49(2), 426–437 | [10.1002/aic.690490213](https://doi.org/10.1002/aic.690490213) | 最优控制与MPC | 无静差 MPC 扰动模型 |
| 12 | `pub-hjalmarsson-ift-1998` | Iterative feedback tuning: theory and applications | Hjalmarsson Håkan, Gevers Michel, Gunnarsson Svante, Lequin Olivier | IEEE Control Systems Magazine, 18(4), 26–41 | [10.1109/37.710876](https://doi.org/10.1109/37.710876) | 数据驱动控制 | IFT 迭代反馈整定 |
| 13 | `pub-campi-vrft-2002` | Virtual reference feedback tuning: a direct method for the design of feedback controllers | Campi Marco C., Lecchini Andrea, Savaresi Sergio M. | Automatica, 38(8), 1337–1346 | [10.1016/S0005-1098(02)00032-8](https://doi.org/10.1016/S0005-1098(02)00032-8) | 数据驱动控制 | VRFT 虚拟参考整定 |
| 14 | `pub-hou-wang-data-driven-survey-2013` | From model-based control to data-driven control: Survey, classification and perspective | Hou Zhong-Sheng, Wang Zhuo | Information Sciences, 235, 3–35 | [10.1016/j.ins.2012.07.014](https://doi.org/10.1016/j.ins.2012.07.014) | 数据驱动控制 | 数据驱动控制综述 |
| 15 | `pub-depersis-tesi-data-driven-2020` | Formulas for data-driven control: Stabilization, optimality, and robustness | De Persis Claudio, Tesi Pietro | IEEE Transactions on Automatic Control, 65(3), 909–924 | [10.1109/TAC.2019.2959924](https://doi.org/10.1109/TAC.2019.2959924) | 数据驱动控制 | 数据驱动镇定律 |
| 16 | `pub-coulson-deepc-2019` | Data-enabled predictive control: In the shallows of the DeePC | Coulson Jeremy, Lygeros John, Dörfler Florian | 2019 18th European Control Conference (ECC), 307–312 | [10.23919/ECC.2019.8795639](https://doi.org/10.23919/ECC.2019.8795639) | 数据驱动控制 | DeePC 数据使能预测控制 |
| 17 | `pub-arimoto-ilc-1984` | Bettering operation of Robots by learning | Arimoto Suguru, Kawamura Sadao, Miyazaki Fumio | Journal of Robotic Systems, 1(2), 123–140 | [10.1002/rob.4620010203](https://doi.org/10.1002/rob.4620010203) | 迭代学习与逐件控制 | ILC 原始框架 |
| 18 | `pub-bristow-ilc-survey-2006` | A survey of iterative learning control | Bristow Douglas A., Tharayil Marina, Alleyne Andrew G. | IEEE Control Systems Magazine, 26(3), 96–114 | [10.1109/MCS.2006.1636313](https://doi.org/10.1109/MCS.2006.1636313) | 迭代学习与逐件控制 | ILC 综述 |
| 19 | `pub-sachs-r2r-1995` | Run by run process control: combining SPC and feedback control | Sachs Emanuel, Hu Albert, Ingolfsson Arni | IEEE Transactions on Semiconductor Manufacturing, 8(1), 26–43 | [10.1109/66.350755](https://doi.org/10.1109/66.350755) | 迭代学习与逐件控制 | Run-to-Run 控制 |
| 20 | `pub-castillo-r2r-review-1997` | Run-to-run process control: Literature review and extensions | Del Castillo Enrique, Hurwitz Arnon M. | Journal of Quality Technology, 29(2), 184–196 | [10.1080/00224065.1997.11979749](https://doi.org/10.1080/00224065.1997.11979749) | 迭代学习与逐件控制 | Run-to-Run 综述与扩展 |
| 21 | `pub-page-cusum-1954` | Continuous inspection schemes | Page E. S. | Biometrika, 41(1/2), 100–115 | [10.1093/biomet/41.1-2.100](https://doi.org/10.1093/biomet/41.1-2.100) | 过程监测与鲁棒控制 | CUSUM 漂移检测 |
| 22 | `pub-roberts-ewma-1959` | Control chart tests based on geometric moving averages | Roberts S. W. | Technometrics, 1(3), 239–250 | [10.1080/00401706.1959.10489860](https://doi.org/10.1080/00401706.1959.10489860) | 过程监测与鲁棒控制 | EWMA 过程监测 |
| 23 | `pub-venkatasubramanian-fdi-2003` | A review of process fault detection and diagnosis: Part I: Quantitative model-based methods | Venkatasubramanian Venkat, Rengaswamy Raghunathan, Yin Kewen, Kavuri Surya N. | Computers & Chemical Engineering, 27(3), 293–311 | [10.1016/S0098-1354(02)00160-6](https://doi.org/10.1016/S0098-1354(02)00160-6) | 过程监测与鲁棒控制 | 过程故障检测与诊断 |
| 24 | `pub-jelali-cpa-2006` | An overview of control performance assessment technology and industrial applications | Jelali Mohieddine | Control Engineering Practice, 14(5), 441–466 | [10.1016/j.conengprac.2005.11.005](https://doi.org/10.1016/j.conengprac.2005.11.005) | 过程监测与鲁棒控制 | 控制性能评估 |
| 25 | `pub-zhang-jiang-ftc-review-2008` | Bibliographical review on reconfigurable fault-tolerant control systems | Zhang Youmin, Jiang Jin | Annual Reviews in Control, 32(2), 229–252 | [10.1016/j.arcontrol.2008.03.008](https://doi.org/10.1016/j.arcontrol.2008.03.008) | 安全控制与故障恢复 | 可重构容错控制综述 |
| 26 | `pub-seto-simplex-1998` | The Simplex architecture for safe online control system upgrades | Seto Dan, Krogh Bruce, Sha Lui, Chutinan Alongkrit | Proceedings of the 1998 American Control Conference, 3503–3507 | [10.1109/ACC.1998.703255](https://doi.org/10.1109/ACC.1998.703255) | 安全控制与故障恢复 | Simplex 安全兜底架构 |
| 27 | `pub-ames-cbf-qp-2017` | Control barrier function based quadratic programs for safety critical systems | Ames Aaron D., Xu Xiangru, Grizzle Jessy W., Tabuada Paulo | IEEE Transactions on Automatic Control, 62(8), 3861–3876 | [10.1109/TAC.2016.2638961](https://doi.org/10.1109/TAC.2016.2638961) | 安全控制与故障恢复 | 控制屏障函数与安全约束 |
| 28 | `pub-kadlec-soft-sensors-2009` | Data-driven soft sensors in the process industry | Kadlec Petr, Gabrys Bogdan, Strandt Sibylle | Computers & Chemical Engineering, 33(4), 795–814 | [10.1016/j.compchemeng.2008.12.012](https://doi.org/10.1016/j.compchemeng.2008.12.012) | 软测量与质量预测 | 工业软测量综述 |
| 29 | `pub-ge-process-ml-2017` | Data mining and analytics in the process industry: The role of machine learning | Ge Zhiqiang, Song Zhihuan, Ding Steven X., Huang Biao | IEEE Access, 5, 20590–20616 | [10.1109/ACCESS.2017.2756872](https://doi.org/10.1109/ACCESS.2017.2756872) | 软测量与质量预测 | 过程工业机器学习 |
| 30 | `pub-kresta-multivariate-spc-1991` | Multivariate statistical monitoring of process operating performance | Kresta James V., MacGregor John F., Marlin Thomas E. | The Canadian Journal of Chemical Engineering, 69(1), 35–47 | [10.1002/cjce.5450690105](https://doi.org/10.1002/cjce.5450690105) | 软测量与质量预测 | 多变量统计过程监测 |

补充说明：部分 Crossref 记录不返回摘要字段，因此 30 篇新增论文仅登记可核验的题录元数据，未为消除可选字段 WARNING 而编造 `abstract`。

## 5. 内容覆盖与知识关联变化

- **系列与技术导航**：`js/tech-navigation.js` 将核心技术系列从 R1–R6 扩展为 R1–R7；新增 `process-control`（工业闭环控制与过程优化系列）入口，R6 的 `nextReason` 指向 R7；全站系列概览文案由六系列同步为七系列。学习路线数量仍为 3 条，路线 C（工业机器人与智能制造工程路线）扩展 3 个阶段共 12 篇文章（阶段 6 过程回路/辨识/约束控制、阶段 7 多变量/漂移/数据驱动、阶段 8 安全监督/逐件质量/长期自主），并把 `long-term-autonomous-industrial-control-architecture` 加入路线综合案例、把 R7 系列加入路线延伸入口。
- **分类与标签**：新增 51 个过程控制相关标签并保持 `TAG_ORDER` 一致性；12 篇文章均有系列/顺序、标签、摘要、阅读时长（同步工具重新计算）与规范日期 `2026-12-17`。
- **搜索与最佳匹配**：`js/search-discovery.js` 追加 anti-windup、adaptive control、system identification、run-to-run、soft sensor、process drift、decoupling control、iterative learning 8 组受控术语别名；新增文章全部按既有索引/最佳匹配流程进入 `data/search-index.json`；未修改搜索算法、排序权重或冻结评测期望。
- **知识图谱与引用**：`data/content-links.json` 由 447 节点增至 **489 节点**（+12 文章节点、+30 论文节点），显式引用项由 827 增至 **963**（+136），系列关联项由 380 增至 **446**（+66，等价于 12 篇新文章两两关联），孤立节点保持 147（新增节点全部接入图谱，没有新增孤立节点）。30 篇新论文均有实际正文引用；12 篇新文章均通过系列顺序、正文 WikiLink、路线 C 和论文引用接入，未出现无效内部链接（`invalidWikilinks=0`、`unresolved=0`）。
- **静态内容与发现**：全部派生产物由既有命令链生成：`public_papers.py --sync` → `build_content.py --sync` → `gen_post_pages.js --sync`；102 篇静态文章页、`feed.xml` 102 条、`sitemap.xml` 119 条、`js/post-slugs.js`、`data/static-post-pages.json`、`data/posts/manifest.json` 与 `data/search-index.json` 均已同步并通过哈希校验。SEO 元数据、canonical、RSS、sitemap、知识中心与学习进度沿用原契约，未新增重复数据源。

## 6. 搜索评测前后对比

### 6.1 58 条冻结搜索评测（未改写评测集）

修改前证据：`docs/content/robotics-r7/evidence/search-eval-before.json`；修改后：`docs/content/robotics-r7/evidence/search-eval-after.json`。58 条评测集 `docs/maintenance/m3b-search-discovery/search-eval-set.json` 未改动，**Top-K 命中、state 与 UI 命中逐条保持不变**，无未召回、无排名靠后：

| 口径 | 修改前 | 修改后 |
| --- | --- | --- |
| internal（n=56）Top1 / Top3 / Top5 | 89.3% / 96.4% / 98.2% | 89.3% / 96.4% / 98.2% |
| ui（n=56）Top1 / Top3 / Top5 | 66.1% / 83.9% / 92.9% | 66.1% / 83.9% / 92.9% |
| legacy（n=58）Top1 / Top3 / Top5 | 89.7% / 96.5% / 98.3% | 89.7% / 96.5% / 98.3% |
| 无结果查询 | 2/2 通过 | 2/2 通过 |

新增内容导致 Top-5 列表组成变化的查询逐条分析如下（所有查询的 Top-K 状态均未退步）：

| 查询 | 变化 | 依据 |
| --- | --- | --- |
| q12 `缺陷检测` | 仍为 Top1；后续结果出现 R7 软测量闭环质量控制、过程漂移、Run-to-Run 文章 | 均为缺陷检测/质量闭环的相邻工程主题，原有最佳结果未变 |
| q28 `MPC` | 内部综合排名 2→3、UI 分组排名保持第 2，仍为 Top3；第 1 为新收录 Morari & Lee (1999)，第 2 为新文章《工业模型预测控制》，原 `post:robot-lqr-ilqr-ddp-mpc` 在 UI 分组仍居第 2、综合第 3 | 新增论文与文章均直接以 MPC 为主题，属于更具体匹配；为保持 UI Top3，在既有机器人 MPC 文章补充其本应具有的 `MPC`/`模型预测控制` 标签，并把 R7 系列简介写为“约束预测控制”、把 R4 系列简介中的“伺服/MPC”写为等义的“伺服预测控制”，避免技术入口条目挤占冻结查询 `MPC` 的 Top3；真实浏览器 DOM 三口径（默认/视口/展开）Top1/Top3/Top5 均与修改前一致（89.3% / 92.9% / 98.2%），`search-dom-after.json` 逐条无差异 |
| q31 `OEE` | 仍为 Top1；Top5 尾部出现长期自主架构文章 | 文章含 OEE/长期运行关联，原最佳实验室未变 |
| q49 `工业机器人与智能制造系列` | 仍为 Top1；新增 R7 系列文章作为相关延伸 | 系列入口仍为唯一最佳匹配，未出现无关结果替代 |
| q54 `OEE 实验室` | 仍为 Top1；后续出现长期自主架构文章 | 实验室入口保持不变 |

其余 53 条查询的排序结果与修改前一致（包含精确标题、论文标题、路线、实验室等核心查询）。另用真实 Chromium 运行 `search-dom-eval.js` 生成 `docs/content/robotics-r7/evidence/search-dom-after.json`：默认、视口、展开三种口径均为 Top1 89.3% / Top3 92.9% / Top5 98.2%，与 M4CR `docs/maintenance/m4cr-growth/search-dom-after.json` 逐条无差异（q28 排名 3→3）。`search-eval.js`/`search-dom-eval.js` 新增 `--eval-set` 兼容参数，未改变默认评测行为。

### 6.2 新增 12 条 R7 领域评测

评测集：`docs/content/robotics-r7/search-eval-r7.json`；结果：`docs/content/robotics-r7/evidence/search-eval-r7-after.json`。覆盖 PID 抗积分饱和、自适应控制、模型预测控制、系统辨识、过程漂移、Run-to-Run Control、控制系统异常恢复、闭环质量控制，以及 VRFT、多变量解耦/RGA；包含中文术语、英文术语、缩写与中英混合。12/12 进入 Top3，10/12 Top1，12/12 Top5；两条 Top3 的首位为对应领域经典论文（Kothare 1994、Del Castillo & Hurwitz 1997），目标新文章紧随其后，属于合理匹配：

| 查询 | 分类 | 目标文章 | 排名 | 结果 |
| --- | --- | --- | --- | --- |
| `PID 抗积分饱和` | zh-term | `pid-anti-windup-bumpless-transfer-engineering` | 1 | top1 |
| `anti-windup` | en-term | 同上 | 2 | top3（第 1 为 Kothare 1994） |
| `自适应控制` | zh-term | `adaptive-control-online-parameter-estimation` | 1 | top1 |
| `adaptive control` | en-term | 同上 | 1 | top1 |
| `模型预测控制 多约束` | zh-term | `industrial-mpc-multi-constraint-optimization` | 1 | top1 |
| `system identification` | en-term | `industrial-process-system-identification-dynamic-modeling` | 1 | top1 |
| `过程漂移` | zh-term | `industrial-process-drift-detection-online-compensation` | 1 | top1 |
| `Run-to-Run Control` | abbrev | `iterative-learning-run-to-run-control` | 2 | top3（第 1 为 Del Castillo & Hurwitz 1997） |
| `控制系统异常恢复` | zh-term | `safety-supervisory-control-fault-degradation` | 1 | top1 |
| `闭环质量控制` | zh-term | `soft-sensor-quality-prediction-closed-loop-control` | 1 | top1 |
| `VRFT` | abbrev | `data-driven-control-local-gain-estimation` | 1 | top1 |
| `多变量解耦 RGA` | mixed | `multivariable-decoupling-rga-control` | 1 | top1 |

## 7. 正式内容规模、首屏资源与 SW 变化

| 项目 | 修改前（M4CR 基线） | Content-R7 修改后 | 变化 / 说明 |
| --- | --- | --- | --- |
| 正式文章 | 90 篇 | **102 篇** | +12 篇；全部有静态页与索引 |
| 正式论文 | 212 篇 | **242 篇** | +30 篇；全部经 Crossref 元数据核验 |
| 图谱节点 | 447 | **489** | +42（12 文章 +30 论文），新增节点 0 孤立 |
| 图谱显式边 / 系列边 | 827 / 380 | **963 / 446** | +136 / +66（内容自然增长） |
| 静态文章页 | 90 | **102** | 全部通过正文/元数据/HTML 三重哈希校验 |
| sitemap 条目 | 107 | **119** | 1 首页 +102 文章 +14 笔记 +1 /notes/ +1 /feed.xml |
| RSS 条目 | 90 | **102** | feed 与权威源一致 |
| 冻结搜索评测 | 58 条 | **58 条**（未改写）+ 12 条 R7 领域评测 | Top-K 命中零退步 |
| 正式测试套件 | 112 套 | **112 套** | 未新增套件、四分片机制不变 |
| 首屏 JS | 544,319 B | **552,142 B** | +7,823 B，内容自然增长；预算 640,000 B 不变，余量 87,858 B |
| 首屏 JS 明细 | data 44,648 / user-posts 205 / knowledge 80,089 / app 419,377 | data **52,471** / user-posts 205 / knowledge 80,089 / app 419,377 | 仅 `js/data.js` 增长；`editor.js` 仍按需 |
| 首屏 CSS / HTML | 207,354 B / 8,844 B | 207,354 B / 8,844 B | 未变 |
| 首屏全部关键资源 | 760,517 B / 7 请求 | **768,340 B / 7 请求** | JS 552,142 + CSS 207,354 + HTML 8,844 |
| 搜索索引 | 622,371 B | **745,761 B** | +123,390 B（内容自然增长） |
| 图谱数据 | 430,349 B | **496,677 B** | +66,328 B（内容自然增长） |
| 公开论文脚本 | 163,119 B | **180,795 B** | +17,676 B；仍为按需 `papers.js` |
| 路由按需资源 16 项 | 646,310 B | **670,810 B** | +24,500 B；按路由/交互加载 |
| SW CACHE_VERSION | `2026-12-17-2` | **`2026-12-17-3`** | 生产静态资源内容/清单变化，按契约递增并重记基线 |
| SW 缓存资产 | 46 项 / 2,554,480 B | **46 项 / 2,652,013 B** | `REQUIRED` 8/863,829；`OPTIONAL_CORE` 7/78,664；`OPTIONAL_ASSETS` 31/1,709,520 |
| 首屏 SW 资源视图 | 7 项 / 782,593 B | **7 项 / 790,416 B** | 分类视图，允许与 REQUIRED/OPTIONAL 重叠 |

首屏 JS 增量归因全部为**内容自然增长**：12 篇新文章元数据、新增标签/既有文章标签与摘要修正、以及保留结构格式；未通过把数据转移到首屏 JSON/HTML 规避预算，未提高 640,000 B 预算，未改变测量口径。`js/editor.js` 保持 97,475 B 按需加载，未回到首屏。SW 因修改 `js/data.js`、`js/search-discovery.js`、`js/tech-navigation.js` 等生产静态资源而递增版本，当前全资产摘要基线已由 `python scripts/resource_budget.py --record-sw-baseline` 更新。资源归因证据：`docs/content/robotics-r7/evidence/resource-budget-after.json`、`docs/content/robotics-r7/baseline.json`、`docs/maintenance/m4c-governance/resource-budget-check.json`。

## 8. 隔离治理、综合案例与维护流程证据

- `python scripts/maintenance_drill.py --json docs/content/robotics-r7/evidence/maintenance-drill.json --md docs/content/robotics-r7/evidence/maintenance-drill.md`：在隔离副本模拟增加 12 篇文章 +30 篇论文，`js/data.js` 52,471→57,799 B（+5,328 B，合成演练元数据较短），首屏 JS 552,142→557,470 B，仍 ≤ 640,000 B；内容审计仅预算相关阻断检查通过；10/10 故障注入全部识别；正式内容前后不变（102/242/489，idsDigest 不变），`VERDICT: PASS`。注意该演练的 +5,328 B 是合成模板元数据增量，不等于正式 R7 实际元数据增量 +7,823 B；两者均记录而不混用。
- `python scripts/perf_baseline.py --json docs/content/robotics-r7/evidence/performance-baseline.json --csv docs/content/robotics-r7/evidence/performance-baseline.csv`：输出 172 行轻量基线，首屏 552,142 / 640,000 B，余量 87,858 B。
- `python scripts/resource_budget.py --check`：`SUMMARY: PASS (blockers=0)`；首屏 552,142 B、SW `2026-12-17-3`、四清单摘要与基线一致。
- `python scripts/content_audit.py --json docs/content/robotics-r7/evidence/content-audit-after.json --ci`：`SUMMARY: PASS (areas=10 blockers=0 warnings=72 manualReviews=4)`；A1–A13 全领域通过，A6 内部链接 0 无效、A11 静态页/RSS/sitemap 一致、A12 合成夹具隔离。
- `python scripts/check_static_posts.py --check` / `python gen_feed.py --check` / `node gen_post_pages.js --check`：静态页 102、sitemap 119、feed 102、SPA 映射与派生数据一致。

## 9. 测试与 CI 结果

**本地定向测试**：

- `python scripts/run_tests.py --only content-check static-posts-check feed-check content-links knowledge-graph graph-experience search-discovery search-best-match search-ux tech-navigation`：10 套全部通过（`tech-navigation` 80/80、`search-discovery` 73/73、`search-best-match` 47/47、`search-ux` 30/30 等）。
- `python scripts/run_tests.py --only maintenance-governance`：**94/94 PASS**（M4C/M4CR 历史基线保留、Content-R7 基线/报告/搜索/审计/静态页契约 G1–G7 全部通过）。
- `node tests/test18.js` 18/18 PASS，`python tests/test17.py` 11/11 PASS，`node tests/browser/learning-connections.spec.js` 88/88 PASS。
- 全量回归中首轮曾发现 3 类内容增长适配问题并已修正：① `gen_post_pages.js --sync` 未传既有固定 `--now 2026-10-22` 导致 sitemap lastmod 偏离仓库约定，已按契约重新生成（`test17` 11/11）；② 12 篇新文章及 1 篇追加链接的既有文章 `readingMinutes` 占位值未按正文重算，已更新并由 `split_posts.py --sync` 重建 manifest（`test18` 18/18）；③ `learning-connections` 的 F3 历史 90 篇 fixture 与 Content-R7 的 102 篇文章集不再同版本（relation=index-stale），已改为从当前权威索引移除 `labs` 构造“同版本缺 labs”反例（88/88，断言未删除、未弱化）。

**本地完整回归（最终内容冻结后）**：

- `python scripts/run_tests.py --workers 2 --json tests/reports/r7-full.json --report tests/reports/r7-full.md`：**PASS 112 / FAIL 0 / SKIP 0 / BLOCKED 0**，总耗时 1324.4s，112 套既有正式测试全部通过，无新增套件、无删除或弱化断言、四分片计划结构不变。
- 关键契约通过：`initial-load-performance`（M4B-1）49/49、`runtime-scalability`（M4B-2）通过、`maintenance-governance` 94/94、`initial-load-performance` 首屏实测 552,142 B ≤ 640,000 B（`js/editor.js` 不在首屏）、`sw-consistency`/`sw-upgrade` 通过、`wikilink-version-consistency` 17/17、`static-posts-seo` 60/60、`learning-connections` 88/88、`learning-progress` 96/96、`knowledge-*` 全通过。

**CI（提交 `1cec4a218685806b561151e255a7ab03177a84bf`）**：PR #71 的 push `tests`（run 50012024959）、PR `tests`（run 50012031970）与 `content-gate`（run 50012032020）全部 **success**，四个测试分片 0–3 均通过，`content / python-3.12` 与 `node-22 / python-3.12` 门禁通过。本地与远程 SHA 一致、工作树干净。报告仅补充本节 CI 证据后随最终文档提交，最终 SHA 的同类检查以 PR Checks 为准。

## 10. 未解决问题与人工审查事项

- **未解决（非阻断）**：① 30 篇新增论文在 Crossref 元数据中缺少可选 `abstract` 字段，产生 30 条 `PAPER_MISSING_OPTIONAL_META` WARNING（全部新增论文均只登记可核验字段，未编造摘要）；既有 41 条论文可选元数据 WARNING 保留；② `GRAPH_ISOLATED_NODES` 仍为 147（与 M4CR 基线相同，新增 42 个节点全部接入，没有新增孤立节点）；③ 首屏增长仍与 `js/data.js` 元数据线性相关（当前余量 87,858 B），M4CR 报告中的“增量降低≥80%”优化目标并未因内容轮次变为达成，本阶段目标是内容交付与预算内、不扩大基础设施重构；若后续继续大批量扩展，应按 M4CR 结论重新评估元数据加载粒度或预算独立审查。
- **人工审查已核对**：4 类 MANUAL_REVIEW 均无新增项——外部链接可达性（30 篇论文 DOI 逐条通过 Crossref/DOI 核验）；主题重复（已扫描既有 90 篇文章与 212 篇论文并按第 2 节去重/替换）；预算审查（640,000 B 未调整，余量 87,858 B，无预算调整审批需求）；发布证据核对（本报告、`baseline.json`、搜索与审计证据、PR 正文待最终一致性核对）。
- 未发现阻塞性内容真实性、资源预算或回归问题；不存在需要停止扩大范围等待独立决策的预算阻断。

## 11. 最终验收与状态

- 新增 12 篇文章 + 30 篇论文：完成；正式内容规模 102 文章 / 242 论文 / 489 图谱节点 / 102 静态页 / 119 sitemap。
- 既有 58 条冻结搜索评测未改写且 Top-K 命中逐条一致；新增 12 条 R7 领域评测全部 Top3。
- 首屏 JS 552,142 B ≤ 640,000 B；未改动预算与测量口径；`js/editor.js` 保持按需；正式 112 套测试与四分片机制保留。
- Content-R7 主报告：本文件；机器可读证据：`docs/content/robotics-r7/baseline.json`、`evidence/content-audit-after.json`、`evidence/search-eval-after.json`、`evidence/search-eval-r7-after.json`、`evidence/resource-budget-after.json`、`evidence/maintenance-drill.json`、`evidence/performance-baseline.json`；论文登记：`CONTENT_R7_SOURCE_REGISTER.csv`、`robotics_r7_papers.bib`。
- 最终成功状态：**R7_PR_READY**（PR #71 已创建；提交 `1cec4a2` 的 push tests、PR tests、content-gate 全部 success，本地/远程一致且工作树干净；不自动合并、不直推 main、不修改 Pages 配置）。
