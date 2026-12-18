# Content-R9 交付报告：工业智能调度与生产系统优化

- 阶段：Content-R9（分支 `content/r9-industrial-scheduling-optimization`，正式基线 `R9_PR_READY` 目标）
- 正式基线（2026-12-18）：文章 126 篇、论文 302 篇、图谱节点 573、静态文章页 126、sitemap 143、RSS 126、搜索评测 58 条冻结 + 12 条 R7 + 12 条 R8 + 12 条 R9。
- 资源：首屏 JS **567,196 B / 640,000 B**（剩余 72,804 B；较 R8 +7,330 B，预算未调整），SW `CACHE_VERSION=2026-12-18-1`，全资产 46 项 / 2,861,055 B，digest `c77c5bcb3de403687f70b953523017d9cad0b9c89f373f6e632dfd44b4bcdc23`。
- 综合案例：纯合成生产物流离散事件仿真，4 台设备 / 2 台车辆 / 1 个共享堆垛机 / 有限实体载具池 / 有限缓冲，A–D 四策略 × 7 场景 × 5 固定种子 = 140 次运行，**物理约束违规 0**；全部结果来自重新执行的 `case/r9_scheduling_case.py`，不是现场收益。
- 关键结论：**D 滚动时域约束优化并非全面最优**。D 在 S1/S2/S5/S6 产量最高，但 S3 略低于 C，S4 堆垛机降级场景 B/C 均优于 D（C 1533.8 vs D 1457.0），S7 紧资源场景 A 最高且 D 比 A 低 6.42%（5 个种子全部为负）。结论以修复后实际结果为准，未调整权重、阈值或场景来维持原排名。

## 1. 开发基线与去重

- 开发前核实 main 已包含 R8-R（PR #72 已合并），基线为 114 篇文章 / 272 篇论文 / 531 图谱节点 / 114 静态页 / 131 sitemap / 112 套测试 / 首屏 JS 559,866 B / SW `2026-12-17-5`。
- **去重与替换说明**：写作前扫描现有 114 篇文章、272 篇论文的标题、算法、技术主题、案例和论文 DOI/标题。现有内容已有生产调度资源分配、设备综合效率、AGV/AMR 物流、数字孪生、智能工厂仿真、R7 过程控制与 R8 设备健康管理等基础文章；本轮不更换标题制造伪新增，而是把选题深化为工业调度工程专题与专门系列 `industrial-scheduling`（`工业智能调度与生产系统优化系列`），共 12 篇，覆盖架构、JSSP/FJSP 建模、MILP、CP-SAT、实时启发式、AGV/RGV 多车协同、有限缓冲区、滚动时域重调度、离散事件仿真与数字孪生、瓶颈识别、混合 RL 调度和综合案例。
- 新增 30 篇论文均先与既有 272 篇按 DOI 与规范化标题去重（0 条 DOI/标题冲突），再通过 OpenAlex DOI 记录与 DOI 解析核验；未收录、未撤稿（`isRetracted=false`，30/30），其中 19 篇有可用开放摘要、11 篇无可用摘要时仅记为缺失 WARNING，**不编造摘要**。
- 新增论文分类配额：生产调度理论与建模 5 篇；MILP 与约束规划 5 篇；AGV/RGV 协同与物流调度 6 篇；动态调度与滚动优化 4 篇；离散事件仿真与数字孪生 4 篇；瓶颈分析与生产优化 3 篇；强化学习与混合智能调度 3 篇，合计 30 篇。

## 2. 新增文章清单（12 篇）

系列：`工业智能调度与生产系统优化系列`（slug `industrial-scheduling`，代码 R9）；发布日期 2026-12-18；顺序 1–12。每篇均包含问题与场景、模型/假设、决策变量/目标/约束、算法与推导、可复现代码或伪代码、工程案例与基准对比、复杂度与实时性、适用边界、常见工程错误、真实参考文献与学习建议，并明确区分静态/动态调度、可行解/最优解、求解器证明/有限时间近似、数学最优/现场最优、理论产能/实际吞吐、设备利用率/系统效率、仿真验证/现场验证、调度计算时间/设备执行时间。

| # | 文章 ID | 标题 |
| --- | --- | --- |
| 1 | `industrial-production-scheduling-system-architecture` | 智能制造生产调度系统架构：从订单到设备执行的闭环 |
| 2 | `job-shop-flexible-job-shop-modeling` | 车间生产调度建模：JSSP 与 FJSP 的变量、约束与目标 |
| 3 | `mixed-integer-programming-production-scheduling` | 混合整数规划与生产系统优化：从 Big-M 到时间索引模型 |
| 4 | `cp-sat-constraint-programming-scheduling` | CP-SAT 约束规划与工业调度：区间变量、累积约束与求解预算 |
| 5 | `real-time-heuristic-production-dispatching` | 工业实时启发式调度：FIFO、SPT、EDD 与缺料风险优先 |
| 6 | `agv-rgv-multi-vehicle-coordination` | AGV/RGV 多车协同调度：任务分配、路径冲突与载具守恒 |
| 7 | `finite-buffer-production-logistics-optimization` | 有限缓冲区与生产物流优化：阻塞、饥饿与在制品控制 |
| 8 | `rolling-horizon-dynamic-rescheduling` | 滚动时域优化与动态重调度：事件触发、冻结任务与稳定性 |
| 9 | `discrete-event-simulation-production-digital-twin` | 离散事件仿真与生产数字孪生：事件排序、状态机与验证标定 |
| 10 | `production-bottleneck-identification-capacity` | 生产瓶颈识别与设备能力优化：从利用率到系统吞吐 |
| 11 | `reinforcement-learning-hybrid-production-scheduling` | 强化学习与混合智能调度：图状态、动作空间与安全回退 |
| 12 | `multi-equipment-production-logistics-scheduling-case` | 多设备协同生产物流调度综合案例：A–D 策略的同输入对照 |

## 3. 新增论文清单（30 篇，OpenAlex/DOI 核验）

证据：`evidence/paper-verification.json`（30 条 OpenAlex 记录、DOI、撤稿状态、摘要可用性）、`CONTENT_R9_SOURCE_REGISTER.csv`（作者/年份/期刊/DOI/分类/关联文章）、`robotics_r9_papers.bib`。全部 30 篇均已写入 `data/papers/public-papers.json` 并经 `scripts/public_papers.py --sync` 投影到 `js/papers.js`（总公开 270 篇 + Zotero 32 篇 = 302 篇）。

| # | 分类 | 年份 | 标题 | DOI | 论文 ID |
| --- | --- | --- | --- | --- | --- |
| 1 | 生产调度理论与建模 | 1976 | The Complexity of Flowshop and Jobshop Scheduling | `10.1287/moor.1.2.117` | `pub-garey-flowshop-jobshop-complexity-1976` |
| 2 | 生产调度理论与建模 | 1988 | The Shifting Bottleneck Procedure for Job Shop Scheduling | `10.1287/mnsc.34.3.391` | `pub-adams-shifting-bottleneck-1988` |
| 3 | 生产调度理论与建模 | 1989 | An Algorithm for Solving the Job-Shop Problem | `10.1287/mnsc.35.2.164` | `pub-carlier-pinson-jobshop-1989` |
| 4 | 生产调度理论与建模 | 1990 | Job-shop scheduling with multi-purpose machines | `10.1007/BF02238804` | `pub-brucker-schlie-multipurpose-1990` |
| 5 | 生产调度理论与建模 | 2023 | The flexible job shop scheduling problem: A review | `10.1016/j.ejor.2023.05.017` | `pub-dauzere-peres-fjsp-review-2023` |
| 6 | MILP与约束规划 | 1960 | On the Job-Shop Scheduling Problem | `10.1287/opre.8.2.219` | `pub-manne-jobshop-milp-1960` |
| 7 | MILP与约束规划 | 1959 | An integer linear-programming model for machine scheduling | `10.1002/nav.3800060205` | `pub-wagner-machine-scheduling-ilp-1959` |
| 8 | MILP与约束规划 | 2000 | Constraint Propagation and Decomposition Techniques for Highly Disjunctive and Highly Cumulative Project Scheduling Problems | `10.1023/A:1009822502231` | `pub-baptiste-lepape-constraint-decomposition-2000` |
| 9 | MILP与约束规划 | 2016 | Mixed Integer Programming models for job shop scheduling: A computational analysis | `10.1016/j.cor.2016.04.006` | `pub-ku-beck-mip-jobshop-2016` |
| 10 | MILP与约束规划 | 2022 | Industrial-size job shop scheduling with constraint programming | `10.1016/j.orp.2022.100249` | `pub-dacol-teppan-industrial-cp-2022` |
| 11 | AGV与RGV物流调度 | 2002 | Scheduling and routing algorithms for AGVs: A survey | `10.1080/00207540110091712` | `pub-qiu-agv-scheduling-survey-2002` |
| 12 | AGV与RGV物流调度 | 2003 | Dispatching and Conflict-Free Routing of Automated Guided Vehicles: An Exact Approach | `10.1023/B:FLEX.0000036032.41757.3D` | `pub-desaulniers-agv-exact-2003` |
| 13 | AGV与RGV物流调度 | 2005 | Scheduling and routing of automated guided vehicles: A hybrid approach | `10.1016/j.cor.2005.07.004` | `pub-correa-agv-hybrid-2007` |
| 14 | AGV与RGV物流调度 | 2021 | A matheuristic for AGV scheduling with battery constraints | `10.1016/j.ejor.2021.08.008` | `pub-singh-agv-battery-matheuristic-2021` |
| 15 | AGV与RGV物流调度 | 2023 | Simultaneous Scheduling of Processing Machines and Automated Guided Vehicles via a Multi-View Modeling-Based Hybrid Algorithm | `10.1109/TASE.2023.3301656` | `pub-xin-fjsp-agv-coscheduling-2023` |
| 16 | AGV与RGV物流调度 | 2024 | Bi-Objective Circular Multi-Rail-Guided Vehicle Scheduling Optimization Considering Multi-Type Entry and Delivery Tasks | `10.3390/sym16091205` | `pub-li-rmgv-biobjective-2024` |
| 17 | 动态调度与滚动优化 | 2003 | Rescheduling Manufacturing Systems: A Framework of Strategies, Policies, and Methods | `10.1023/A:1022235519958` | `pub-vieira-rescheduling-framework-2003` |
| 18 | 动态调度与滚动优化 | 2003 | Executing production schedules in the face of uncertainties: A review and some future directions | `10.1016/j.ejor.2003.08.027` | `pub-aytug-uncertain-production-schedules-2003` |
| 19 | 动态调度与滚动优化 | 2008 | A survey of dynamic scheduling in manufacturing systems | `10.1007/s10951-008-0090-8` | `pub-ouelhadj-dynamic-scheduling-survey-2008` |
| 20 | 动态调度与滚动优化 | 1999 | A Rolling Horizon Heuristic for Reactive Scheduling of Batch Process Operations | `10.1080/03052159908941396` | `pub-elkamel-rolling-horizon-reactive-1999` |
| 21 | 离散事件仿真与数字孪生 | 2017 | A Review of the Roles of Digital Twin in CPS-based Production Systems | `10.1016/j.promfg.2017.07.198` | `pub-negri-digital-twin-cps-2017` |
| 22 | 离散事件仿真与数字孪生 | 2018 | Digital Twin in manufacturing: A categorical literature review and classification | `10.1016/j.ifacol.2018.08.474` | `pub-kritzinger-digital-twin-review-2018` |
| 23 | 离散事件仿真与数字孪生 | 2020 | Characterising the Digital Twin: A systematic literature review | `10.1016/j.cirpj.2020.02.002` | `pub-jones-digital-twin-review-2020` |
| 24 | 离散事件仿真与数字孪生 | 2021 | A Discrete Event Simulation Based Approach for Digital Twin Implementation | `10.1016/j.ifacol.2021.08.164` | `pub-morabito-des-digital-twin-2021` |
| 25 | 瓶颈分析与生产优化 | 2009 | Data driven bottleneck detection of manufacturing systems | `10.1080/00207540701881860` | `pub-li-data-driven-bottleneck-2009` |
| 26 | 瓶颈分析与生产优化 | 2015 | A Quantitative Comparison of Bottleneck Detection Methods in Manufacturing Systems with Particular Consideration for Shifting Bottlenecks | `10.1007/978-3-319-22759-7_32` | `pub-roser-nakano-bottleneck-comparison-2015` |
| 27 | 瓶颈分析与生产优化 | 2022 | A digital twin based framework for detection, diagnosis, and improvement of throughput bottlenecks | `10.1016/j.jmsy.2022.11.016` | `pub-kumbhar-digital-twin-bottleneck-2022` |
| 28 | 强化学习与混合调度 | 2020 | Learning to Dispatch for Job Shop Scheduling via Deep Reinforcement Learning | `10.48550/arXiv.2010.12367` | `pub-zhang-learning-dispatch-jsp-2020` |
| 29 | 强化学习与混合调度 | 2022 | Flexible Job-Shop Scheduling via Graph Neural Network and Deep Reinforcement Learning | `10.1109/TII.2022.3189725` | `pub-song-fjsp-gnn-drl-2022` |
| 30 | 强化学习与混合调度 | 2020 | Dynamic scheduling for flexible job shop with new job insertions by deep reinforcement learning | `10.1016/j.asoc.2020.106208` | `pub-luo-dynamic-fjsp-drl-2020` |

## 4. 综合案例：物理模型、约束与指标冻结

### 4.1 合成物理模型

- 数据性质：`SYNTHETIC_DISCRETE_EVENT_SIMULATION`，不使用企业内部设备参数、专有调度策略或未经授权生产数据；只依赖 Python 标准库（运行环境 Python 3.13.16，无第三方 MILP/CP-SAT 求解器依赖）。
- 生产设备：4 台异构设备 M0–M3，基础加工时间 26/30/34/38 s，随外生轨迹波动；设备故障会中断加工，修复后按剩余时间恢复。
- 运输车辆：2 台 V0/V1，载荷上限 1 个实体载具，装载/卸载各 6 s；存在空载行驶与空载具回收任务。
- 共享资源：1 个仓库堆垛机，基准周期 16 s；S2/S4/S7 分别为 17/34/18 s，互斥服务取货/入库。
- 缓冲与载具：默认 10 个实体载具（S7 为 6 个），每个载具含 4 个物料单位；设备缓冲区默认 3 个载具槽位（S7 为 2）。
- 距离/时间：仓库到 4 台设备单程 16/22/28/34 s，设备间最短 10 s，按场景乘数波动。
- 仿真窗口：预热 3600 s，结束 32400 s，有效统计窗口 28800 s（8 h）；统计边界 `T_WARMUP < t_complete <= T_END`。
- 同时刻事件优先级：`WARMUP_END 0, MACHINE_REPAIR 1, MACHINE_BREAKDOWN 2, JOB_COMPLETE 3, STACKER_COMPLETE 4, VEHICLE_ARRIVE_UNLOAD 5, DEMAND_CHANGE 6, VEHICLE_RECOVER 7, VEHICLE_OUTAGE 8, DISPATCH_TICK 9, SIM_END 10`。
- 固定种子：`101, 202, 303, 404, 505`；不挑选种子，不修改随机流。

### 4.2 场景与 A–D 策略

- 场景（7 类）：`S1_normal`、`S2_high_load`、`S3_travel_volatility`、`S4_stacker_degraded`、`S5_vehicle_outage`、`S6_demand_shift`、`S7_tight_resources`。
- 所有策略共享同一物理执行器、初始条件、预生成外生事件轨迹（同种子下不同策略看到相同需求、加工、故障与运输时间序列）与评价口径，不通过不同设备能力制造优化收益。
- A：FIFO 基准；B：最短预计缺料时间优先；C：综合缺料风险、运输距离、资源竞争、任务等待与载具池压力的动态复合优先级；D：滚动时域分支定界约束优化，保留冻结在途任务，求解预算 4 ms，超时/不可行/搜索失败时回退 C 并计数。D 的 `OPTIMAL` 仅表示替代模型候选/搜索深度内搜索完成，不表示真实生产系统全局最优；`FEASIBLE` 仅是预算内可行滚动动作。

### 4.3 预冻结指标定义（`case/metrics_spec.json`）

正式实验前已建立唯一指标规范 `R9-SCHEDULING-METRICS-FREEZE-1`（schemaVersion 1，frozenAt 2026-12-18，`dataNature=SYNTHETIC_DISCRETE_EVENT_SIMULATION`），要点：

- 完成产量：`(T_warmup, T_end]` 内 `JOB_COMPLETE` 结算的生产数量，每个 job ID 最多结算一次；未完成任务不计入完成量。
- 吞吐量：完成产量 / 有效窗口小时数（8 h）；零分母返回 null。
- 缺料停机率：`starvationDowntimeSec / (4 × effectiveWindowSec)`；另报告以设备可用时间为分母的辅助口径 `starvationRateOverUpTime`。设备故障停机与缺料停机分别记录。
- 运输完成率：`completedTransportTasks / eligibleTransportTasks`；分母包含窗口开始时的在途/待执行任务与窗口内新建任务，未完成任务保留在分母。
- 空载运输比例：无载具空驶时间 / 总车辆行驶时间；回收空载具回仓库属于有效载货 `EMPTY_RETURN`，不计为空驶。
- 车辆利用率 = 车辆忙碌时间 / 可用时间；堆垛机利用率 = 堆垛机忙碌时间 / 有效窗口；平均/峰值库存分别统计设备缓冲载具与仓库满料载具。
- 平均任务等待：`allTasksWaitTimeMeanSec` 包含所有合格运输任务，未完成任务等待截断到 `T_end` 且计入分母；另报告仅完成任务条件平均 `completedTasksWaitTimeMeanSec`，不替代全部任务平均。
- 调度计算时间：每次决策墙钟均值与 P95；优化器超时率、超时次数、不可行次数与回退次数分开报告。
- 未完成任务数：结束时未完成运输任务与未完成生产需求/在制任务保留；约束违规数独立校验，必须为 0。
- **聚合规则**：按种子平均 = 5 个种子均值与样本标准差（ddof=1）；**合并计数** = 分子求和 / 分母求和；百分比变化为相对变化，百分点变化为 pp，二者明确区分；所有零分母与空任务情况显式返回 null 或 0。

### 4.4 物理约束验证

所有运行必须满足：实体载具守恒、库存非负、设备缓冲容量不超限、车辆载荷不超限、共享堆垛机互斥、不重复分配/运输任务、生产完成事件不重复结算、不使用尚未到达的物料、设备故障期间不执行禁止操作、不取消已执行物理动作、仿真终止时保留未完成任务。140 次正式运行合计 **0 次约束违规**；独立边界测试 17/17 PASS。

## 5. A–D 策略实验结果（固定 5 种子，重新运行）

运行命令：`python docs/content/robotics-r9/case/r9_scheduling_case.py --out docs/content/robotics-r9/case/r9_scheduling_results.json`；140 次运行，`totalConstraintViolations=0`，运行耗时约 105.17 s。

### 5.1 总体描述（35 次运行按种子均值；混合场景，仅作描述）

| 指标 | A FIFO | B 缺料优先 | C 动态复合 | D 滚动优化 |
| --- | ---: | ---: | ---: | ---: |
| 完成产量（件，均值±样本标准差） | 1707.6±218.6 | 1894.9±174.1 | 1914.1±180.6 | 1917.0±220.7 |
| 吞吐量（件/h） | 213.45 | 236.86 | 239.27 | 239.63 |
| 缺料停机率（%） | 45.86 | 40.99 | 40.49 | 42.16 |
| 运输完成率（%） | 98.89 | 98.89 | 98.89 | 99.35 |
| 空载运输比例（%） | 29.16 | 17.20 | 14.74 | 20.46 |
| 车辆利用率（%） | 99.04 | 99.11 | 99.10 | 98.71 |
| 堆垛机利用率（%） | 54.74 | 60.93 | 61.51 | 61.19 |
| 平均设备缓冲载具数 | 5.63 | 7.42 | 7.32 | 4.63 |
| 全部任务平均等待（s） | 268.9 | 268.5 | 266.7 | 143.7 |
| 已完成任务条件平均等待（s） | 270.3 | 269.7 | 267.8 | 132.6 |
| 未完成运输任务（均值） | 9.34 | 10.51 | 10.54 | 6.23 |
| 调度计算均值（ms） | 0.0036 | 0.0052 | 0.0062 | 0.1934 |
| 调度计算 P95（ms） | 0.0206 | 0.0274 | 0.0321 | 1.3428 |

### 5.2 合并计数（35 次运行合并，不作为简单平均替代）

| 指标 | A | B | C | D |
| --- | ---: | ---: | ---: | ---: |
| 合并完成产量（件） | 59,767 | 66,320 | 66,995 | 67,096 |
| 合并缺料停机率（%） | 45.86 | 40.99 | 40.49 | 42.16 |
| 合并运输完成率（%） | 98.92 | 98.90 | 98.91 | 99.35 |
| 合并空载运输比例（%） | 29.32 | 17.36 | 15.05 | 20.25 |
| 全部任务平均等待（s） | 261.4 | 264.5 | 262.3 | 141.2 |
| 合格 / 完成 / 未完成运输任务数 | 30,206 / 29,879 / 327 | 33,535 / 33,167 / 368 | 33,854 / 33,485 / 369 | 33,747 / 33,529 / 218 |

按种子均值与合并计数的差异说明（例如全部任务等待 A 268.9 vs 261.4）来自不同种子任务量与未完成等待截断的加权差异，二者均按预冻结规则报告，不能互相替代。

### 5.3 分场景完成产量（5 种子均值，件/8 h）与不利场景

| 场景 | A | B | C | D | 观察 |
| --- | ---: | ---: | ---: | ---: | --- |
| S1_normal | 1783.8 | 2026.8 | 2051.0 | 2120.2 | D 最高 |
| S2_high_load | 1748.0 | 1980.4 | 2005.6 | 2062.0 | D 最高 |
| S3_travel_volatility | 1549.2 | 1787.2 | 1798.4 | 1796.2 | C 略高于 D |
| S4_stacker_degraded | 1315.0 | 1526.8 | 1533.8 | 1457.0 | B/C 优于 D，C 最高 |
| S5_vehicle_outage | 1698.2 | 1908.8 | 1919.6 | 1975.8 | D 最高 |
| S6_demand_shift | 1800.4 | 2031.2 | 2054.4 | 2081.4 | D 最高 |
| S7_tight_resources | 2058.8 | 2002.8 | 2036.2 | 1926.6 | A 最高，D 最低 |

- **不利场景 S4（堆垛机降级）**：相对 A，B 产量 +16.11%（缺料率 -5.81 pp）、C +16.64%（-5.98 pp）、D 仅 +10.80%（-1.11 pp）；D 缺料停机率 55.64% 高于 C 的 50.77%。
- **不利场景 S7（紧资源）**：相对 A，B 产量 -2.72%（+1.85 pp，配对胜/平/负 [1,0,4]）、C -1.10%（+0.92 pp，[1,0,4]）、D -6.42%（+6.60 pp，[0,0,5]）。D 把全部任务平均等待从 142.5 s 降到 110.2 s，但空载比例从 12.2% 升到 23.2%，完成产量下降 132.2 件，说明缩短等待不等于提高系统吞吐。
- **失败案例/反例结论**：不能将复杂优化器视为默认优于启发式；D 在紧资源与共享资源降级场景均出现真实劣势，且相对 A 的收益并非所有场景正相关；也未发现“D 处处优于 C”的证据。

### 5.4 D 优化器状态与回退（35 次运行合计）

- `optimizerCalls` 34434；`OPTIMAL` 32553；`FEASIBLE` 1012；`TIMEOUT` 0（超时率 0.0）；`INFEASIBLE` 869；`fallbackCount` 869（全部由 `INFEASIBLE` 触发并回退到 C，未隐藏）。
- S7 每种子平均回退 159.8 次（5 种子共 799 次），说明紧资源场景下替代模型频繁无可行候选；`OPTIMAL` 只表示替代模型候选搜索完成，不等同于现场全局最优证明。

### 5.5 独立复算（`case/verify_r9_results.py`）

独立脚本不导入 `r9_scheduling_case.py`，仅从 `perSeed` 原始记录与分子/分母重算：5 种子均值与样本标准差、合并完成产量、合并缺料停机率、合并全部任务平均等待与已完成条件等待、合并空载比例、相对 A 百分比变化与百分点变化，并校验 `constraintViolations` 全 0、`eligibleTransportTasks == completedTransportTasks + unfinishedTransportTasks`、D 的调用状态和回退等式。输出 `evidence/independent-recompute.json`：**PASS，failures=[]**，并复算 S7 D vs A = -6.4212%（+6.6041 pp，[0,0,5]）与结果 JSON 一致。

## 6. 独立边界测试与正式测试

`case/test_r9_scheduling_boundaries.py` 直接调用实际仿真/指标函数（不是检查报告字符串），共 17 项，**17/17 PASS**：

1. 单任务、单设备手工可验证结果；
2. 两任务竞争同一共享资源；
3. 缓冲区已满禁止继续入库；
4. 库存不足禁止虚假生产；
5. 实体载具不足禁止无限供应；
6. 空载具回收后恢复供应；
7. 车辆载荷超限拒绝任务；
8. 设备故障停机与缺料停机区分；
9. 同时刻事件按优先级与序号排序；
10. 生产完成事件只结算一次（重复完工事件被拒绝）；
11. 仿真结束时未完成任务不计入完成量；
12. 无任务与零分母处理正确；
13. 优化器超时后的安全回退（负预算触发 TIMEOUT 并回退 C）；
14. 重调度不取消已执行任务；
15. 相同外部事件轨迹下策略结果可复现；
16. 按种子平均与合并统计可独立复算；
17. 未完成任务等待截断到 `T_end` 并计入全部任务平均。

测试注册：17 项边界测试作为 `maintenance-governance` 正式套件的子进程断言（test68 I10）注册到既有测试体系，并新增 I1–I17 覆盖 R9 基线/文章/论文/案例/复算/搜索/审计/资源；未删除任何原有断言，正式套件仍为 **112 套**，四分片计划不变。修复测试时同时修复了测试文件导入注册与 4 项真实语义断言（重复完工、超时回退、原始分子复算、未完成任务等待截断），未降低断言强度。

本地完整回归结果：**112/112 PASS，FAIL 0，SKIP 0，BLOCKED 0**（`python scripts/run_tests.py`，耗时 1580.8 s；证据 `evidence/full-regression-summary.json`）。首次完整回归发现 4 处随正式内容规模演进的测试契约需要同步（不删除、不放宽任何断言）：`test22` 的公开产物 JSON 括号扫描需要跳过字符串内部字符（新增 Manne 1960 摘要含 `[` 引用）；`tech-navigation` 核心系列由 R1–R8 更新为 R1–R9（R9 `industrial-scheduling` 已正式成为第 9 个核心系列，反例移除 R2 后由 7 改为 8）；`runtime-scalability` 正式规模基线由 114/272/531/114/131 更新为 126/302/573/126/143、离线首页卡片由 114 更新为 126；`search-discovery` B31 的“同时含两概念的标题排第 1”现由 R9 专门文章 `post:agv-rgv-multi-vehicle-coordination` 排第 1（4500 分，标题命中 AGV 与 RGV），原实验室 `lab:agv-scheduling` 保持第 2（4500 分），B32/B33 原断言不变。同步后重跑全部 112 套通过。

## 7. 知识体系集成与搜索变化

- 集成：`js/tech-navigation.js` 增加 R9 `CORE_SERIES`（`industrial-scheduling`）与路线 C 新阶段“生产调度建模与调度系统”“物流协同、动态重调度与生产优化”，更新 caseIds/extensions；`js/search-discovery.js` 增加 14 组 R9 中英/缩写别名词组与 2 个相关对（AGV↔RGV、rolling-horizon↔rescheduling）；12 篇文章注册标签/系列/日期/顺序，全部生成静态文章页；`data/content-links.json` 573 节点 / 1,195 显式边 / 578 系列边 / 147 孤立节点（新增 42 个节点全部被引用，孤立数保持历史 147）；RSS 126 条，sitemap 143 条；新增论文全部关联至对应文章与 R7/R8/R9 语义引用。
- **搜索验证（逐条证据见 `evidence/search-diff-*.json`、`search-dom-diff.json` 与 `search-eval-*-r9.json`）**：
  - 58 条冻结评测：internal Top3 98.21% / Top5 100% 不变，legacy Top3 98.28% / Top5 100% 不变，UI Top1/Top3/Top5（64.29%/83.93%/92.86%）不变；Top1 仅 q33（RGV）与 q36（AGV 调度）从旧实验室入口变为新的专门文章 `post:agv-rgv-multi-vehicle-coordination`，旧目标仍居 Top3；另有 q14/q19/q30/q31/q38 仅 Top5 候选组成变化而无命中变化，均保留逐条前后对比。internal Top1 由 87.50% 变为 83.93%（-3.57 pp），legacy Top1 由 87.93% 变为 84.48%，属于新专题更相关导致的合理排序变化，未修改旧期望。
  - 真实浏览器 DOM（56 条可评测查询，1280×900）：默认/视口/展开 Top3 91.07%、Top5 98.21% 不变；Top1 87.50%→83.93%，仅 q33/q36 的专门新文章接替 Top1（旧目标 Top3 内）；重复计数 0，2/2 无结果查询通过；差异逐条记录于 `evidence/search-dom-diff.json`。
  - R7 12 条：总体 Top1 83.33% / Top3 100% / Top5 100% 不变；r05（模型预测控制 多约束）仍 Top1 命中，但第 2/3 位因新文章关联 R7 文章链接文本而变为调度建模/滚动时域文章，命中指标不变，逐条差异保留于 `search-diff-r7.json`。
  - R8 12 条：overall 与逐行命中指标/Top/UI Top 与 R8-R 基线一致（`search-diff-r8.json` 空；仅每行候选总数 `total` 字段因正式内容增加而变化）。
  - 新增 R9 12 条（中/英/缩写/混合）：召回 12/12，Top5 internal 100%、UI 100%；internal Top1 83.33%、Top3 91.67%（e09 `rolling horizon 滚动时域` 第 5，Elkamel 论文第 1）；UI Top1 16.67%、Top3 83.33%（e06/e09 被系列/路线/实验室入口占据前列）。该结果如实记录，未删除关键词或修改期望以掩盖差距。

## 8. 资源、审计、治理与演练

| 指标 | Content-R8 基线 | Content-R9 当前 | 变化 |
| --- | ---: | ---: | --- |
| 文章 / 论文 | 114 / 272 | 126 / 302 | +12 / +30 |
| 图谱节点 / 显式边 / 系列边 / 孤立 | 531 / 1079 / 512 / 147 | 573 / 1195 / 578 / 147 | +42 / +116 / +66 / 0 |
| 静态文章页 / sitemap / RSS | 114 / 131 / 114 | 126 / 143 / 126 | +12 / +12 / +12 |
| 首屏 JS / 预算 / 余量（B） | 559,866 / 640,000 / 80,134 | 567,196 / 640,000 / 72,804 | +7,330 |
| 首屏 CSS（B） | 207,354 | 207,354 | 0 |
| 搜索索引（B） | 869,358 | 1,005,104 | +135,746 |
| 内容图谱数据（B） | 559,830 | 630,956 | +71,126 |
| SW CACHE_VERSION | 2026-12-17-5 | 2026-12-18-1 | 递增 |
| SW 全资产（46 项，B） | 2,747,904 | 2,861,055 | +113,151 |

- 首屏 JS 增长归因：`内容自然增长`（`js/data.js` 60,195→67,525 B，+7,330 B）；`js/app.js` 419,377 B、`js/knowledge.js` 80,089 B、`js/user-posts.js` 205 B 不变；`js/editor.js` 97,475 B 保持按需；预算仍 640,000 B 未调整。
- 隔离演练（`evidence/maintenance-drill.json`）：合成增加 12 篇 + 30 篇，`delta={posts:12, papers:30, graphNodes:42, staticPages:12, sitemap:12}`，隔离首屏 JS 567,196→572,524 B（+5,328 B，合成增量单独记录，不与正式内容 +7,330 B 混用）；10/10 故障注入识别；正式内容不变；VERDICT PASS。演练因存在预期预算超限注入而记录 `auditBlockersOnlyBudget`。
- 内容审计：`evidence/content-audit-after.json` 为 **PASS，0 BLOCKER，113 WARNING，4 MANUAL_REVIEW**；WARNING 为既有/新增论文缺可选摘要（112 条，含 R9 11 篇无摘要不编造）与图谱孤立节点 147 条（历史现状，新增节点无新增孤立）；人工审查 4 项已核对：外链可达性采用 DOI/OpenAlex 记录、主题去重扫描、预算未调整审批、PR 证据核对。
- 资源与 SW：`python scripts/resource_budget.py --check` PASS；`sw-baseline.json` 与 `resource-baseline.json` 已重记；`M4C_RESOURCE_BUDGET.csv`、`MAINTENANCE_GUIDE.md` 已更新为 R9 当前值并保留历史基线。

## 9. CI 与交付

- 测试与治理证据：`evidence/full-regression-summary.json`（112/112 PASS）、`evidence/performance-baseline.json/.csv`（172 行）、`maintenance-drill.json/.md`、`resource-budget-after.json`、`content-audit-after.json`、`paper-verification.json`、`independent-recompute.json`、搜索/ DOM 前后证据与差异文件齐备。
- CI（最终内容提交 `c136defc70c73234d7ab095c0f8d3f65776861f3`）：push tests run `50231897947` **success**（四分片 test shard 0–3 + shard plan + 汇总）；PR tests run `50231947936` **success**（四分片 test shard 0–3 + shard plan + 汇总）；content-gate run `50231947884` **success**（实际执行 `content / python-3.12`，非跳过）。本地与远程 SHA 一致，工作树干净；本报告仅补充 CI 记录，随后以纯文档提交更新，不改变任何内容、脚本、资源或 SW，新 SHA 按同一门禁再次核验。PR：[https://github.com/EricZhao666/blog/pull/73](https://github.com/EricZhao666/blog/pull/73)（独立 PR，未合并，未推送 main，未修改 Pages）。
- 未解决问题 / 人工审查：
  1. 11 篇新增论文无可用开放摘要，保留为非阻断 WARNING，未编造；
  2. 图谱孤立节点仍 147（历史课程/材料现状），未开展大规模历史清理（符合开发边界）；
  3. 搜索 q33/q36 Top1 下降与 R7 r05 第 2/3 位组成变化属新内容更相关排序演进，已提供逐条证据与真实浏览器验证，旧期望未改；
  4. R9 领域 e09 internal Top3 与 e06/e09 UI Top3 未命中为当前检索/入口排序揭示的真实差距，未通过删词掩盖；
  5. 综合案例为合成仿真验证，不能当作现场收益；现场部署前仍需设备/车辆/堆垛机能力标定、历史回放、影子模式、安全联锁与通信延迟/定位误差测量；
  6. D 的策略权重与滚动窗口未为追求 D 最优而调参，后续可在冻结规范版本下开展敏感性分析。

## 10. 交付结论

Content-R9 的 12 篇文章、30 篇论文、可复现综合案例（140 次运行 0 违规）、17/17 独立边界测试、独立复算、R9 搜索评测、知识体系集成、审计 0 BLOCKER、资源预算与 SW 基线及维护治理证据均已落地；本地完整回归 112/112 通过，最终提交的 push tests、PR tests、content-gate 全部 success，本地与远程 SHA 一致，工作树干净。交付状态：**`R9_PR_READY`**（PR #73，等待人工审核合并，未自动合并）。