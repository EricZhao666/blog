# Content-R8 设备健康评估、故障诊断与预测性维护交付报告

> 阶段：Content-R8（Content-R7 工业闭环控制之后的内容扩展）  
> 分支：`content/r8-equipment-health-predictive-maintenance`（基于已合并 PR #71 的 `main`）  
> 结论状态：**内容、派生、审计、预算、隔离演练与 112 套完整回归全部通过；PR #72 已创建，远程 CI 在最终提交 SHA 上全部 success，最终状态为 `R8_PR_READY`（未合并）。**

## 1. 目标、基线与范围

本轮目标是在不重构前端框架、不重写搜索算法、不替换图谱框架、不新增或调整 CI 分片、不放宽 640,000 B 首屏 JS 预算的前提下，新增 12 篇设备健康评估、故障诊断与预测性维护方向中文技术文章和 30 篇真实可核验学术论文，并完整复用既有技术导航、系列分类与标签、搜索与最佳匹配、知识图谱、相关文章、论文关联、学习路线、知识中心、学习进度、静态文章页、RSS 与 sitemap 能力。

开发前已核实 `main` 已合并 PR #71（Content-R7）并创建独立分支。Content-R7 基线为：102 篇文章、242 篇论文、489 个图谱节点、102 个静态文章页、119 条 sitemap、112 套正式测试、58 条冻结搜索评测 + 12 条 R7 领域评测、首屏 JS 552,142 B / 预算 640,000 B、SW `2026-12-17-3`。本报告所有新规模与资源数字均来自本轮实际运行生成结果；M4C/M4CR/Content-R7 历史基线文件未被改写。

本轮只做内容建设与必要的知识体系接入，不主动开展前端框架重构、`app.js` 拆分、搜索算法重写、图谱框架替换、CI 结构调整、资源预算放宽或与 R8 无关的大规模历史文章修改。R7 解决“过程怎么控”，R8 解决“设备还健康吗、可能是什么故障、还能安全运行多久、何时维护最合理”，并通过正文引用与路线 C 建立真实关联。

## 2. 内容去重与选题调整

- 先扫描既有 102 篇文章与 242 篇论文的标题、主题、核心算法、案例与 DOI/arXiv 身份。既有内容中已有 `equipment-health-fault-diagnosis-predictive-maintenance`（预测性维护与故障诊断总览）、`industrial-ai-defect-detection-quality-prediction`、`industrial-ai-closed-loop-process-optimization`、`robot-testing-rosbag2-diagnostics` 等工业相关文章；R8 没有复述“PHM 概念总览”，而是围绕监测架构、多传感器特征、振动包络/阶次、健康指数、无监督异常检测、多工况基线、物理残差、时序深度学习、Wiener/Gamma 退化、RUL 不确定性与维护决策拆成 12 个工程深化专题，并在综合案例中把各部分串成完整证据链。
- 12 篇文章全部使用新的稳定 ID 与系列 `设备健康评估与预测性维护系列`（`equipment-health` / R8，seriesOrder 1–12），未通过更换标题制造伪新增内容。既有 `equipment-health-fault-diagnosis-predictive-maintenance` 仅作为历史总览保留，没有伪造成新增文章，也未计入 102→114 的增量。
- 30 篇论文按既有 242 篇去重（DOI、标题、身份）后确定最终清单，分类配额为：PHM 与状态监测体系 4 篇、振动分析与信号处理 5 篇、健康指数及多工况评估 5 篇、异常检测与故障诊断 5 篇、退化建模与寿命预测 7 篇、预测性维护与决策优化 4 篇，共 30 篇。候选文献中 Tiddens 等条目未能可靠匹配到官方出版记录/DOI，已显式**替换**为 Montero Jimenez 等（2020）多模型预测性维护系统综述；Wen 等（2018）的论文 ID 更正为 `pub-wen-cnn-fault-diagnosis-2018`；最终 30 篇均完成 Crossref 与 OpenAlex 核验，未虚构论文、作者、DOI、实验结果或引用关系。

## 3. 新增文章清单（12 篇）

| # | 稳定 ID / 文章 | 工程主题与可复现示例（所有数值均为合成仿真，非工厂实测） |
| --- | --- | --- |
| 1 | `industrial-equipment-health-management-architecture`<br>[工业设备健康管理系统架构：从状态监测到预测性维护](../../../data/posts/industrial-equipment-health-management-architecture.md) | 采集/治理/评估/诊断/决策/治理六层架构；定义 A–D 基准、接口、维护确认与边界，汇总综合案例四条路线 |
| 2 | `multi-sensor-condition-monitoring-health-features`<br>[多传感器状态监测与健康特征工程：同步、缺失、泄漏与特征选择](../../../data/posts/multi-sensor-condition-monitoring-health-features.md) | 采样同步、质量字、缺失/偏置处理、工况残差特征与设备级切分；综合案例中 C 相比 B 将 F1 0.731→0.844、延迟 27.38→14.11 周期 |
| 3 | `rotating-machinery-vibration-envelope-order-analysis`<br>[旋转机械振动分析、包络谱与阶次故障识别](../../../data/posts/rotating-machinery-vibration-envelope-order-analysis.md) | RMS/峰值/峭度/波峰因子、FFT/PSD、包络解调、阶次跟踪、抗混叠与安装影响；合成轴承冲击示例 RMS 0.562、峭度 4.749、波峰因子 4.008，包络谱在 120 Hz 处幅值 0.149 对邻频 0.003 |
| 4 | `equipment-health-index-construction-validation`<br>[设备健康指数构建、归一化及有效性评价](../../../data/posts/equipment-health-index-construction-validation.md) | 健康指数 HI 的基线、归一化、权重敏感性与单调性/趋势性/跟踪误差评价；合成 5 种子 HI：B 0.562/0.781/0.126，C 0.555/0.857/0.100，D 0.736/0.858/0.085 |
| 5 | `industrial-time-series-anomaly-detection-unsupervised`<br>[工业时序异常检测与无监督学习：阈值、PCA、隔离森林与自编码器](../../../data/posts/industrial-time-series-anomaly-detection-unsupervised.md) | 固定阈值、PCA 残差、Isolation Forest、One-Class SVM、Autoencoder 的适用边界；合成对比 A F1 0.504 → B 0.731 → C 0.844 → D 0.849 |
| 6 | `multi-condition-equipment-health-assessment-baseline`<br>[多工况设备健康评估与条件基线建模](../../../data/posts/multi-condition-equipment-health-assessment-baseline.md) | 转速/负载/温度条件基线、局部回归、覆盖度与基线更新；合成 B/C/D 检测与偏置误报权衡（C 偏置误报 7.6 周期，D 隔离后 0.2） |
| 7 | `physics-residual-model-fault-diagnosis`<br>[基于物理模型与残差分析的设备故障诊断](../../../data/posts/physics-residual-model-fault-diagnosis.md) | 物理模型残差、跨通道一致性、单通道偏置隔离；合成案例说明残差/一致性不一定更快（D 延迟 21.71 vs C 14.11），但偏置误报 7.6→0.2 |
| 8 | `data-driven-fault-diagnosis-deep-learning`<br>[数据驱动故障诊断与时序深度学习：标签稀缺、跨设备泛化与未知故障](../../../data/posts/data-driven-fault-diagnosis-deep-learning.md) | 设备级隔离合成基准：原始特征准确率 0.894 / 宏 F1 0.893，工况残差特征 0.977 / 0.977；强调简单基线、标签对齐、跨设备泛化与拒识 |
| 9 | `equipment-degradation-modeling-stochastic-process`<br>[设备性能退化建模与随机过程分析：Wiener、Gamma 与状态空间](../../../data/posts/equipment-degradation-modeling-stochastic-process.md) | Wiener/Gamma 退化过程、状态空间与 Kalman/粒子滤波；严格区分真实失效、删失与合成轨迹；合成 RUL 状态空间 MAE 17.89 / RMSE 24.41 周期 |
| 10 | `remaining-useful-life-prediction-uncertainty`<br>[剩余使用寿命预测与不确定性量化：区间、删失与失效证据](../../../data/posts/remaining-useful-life-prediction-uncertainty.md) | RUL 点预测与预测区间、覆盖率/宽度与不确定性；合成线性基线 MAE 19.82 / RMSE 27.80，状态空间 MAE 17.89 / RMSE 24.41，名义 90% 区间实际覆盖 82.8% |
| 11 | `predictive-maintenance-decision-risk-cost`<br>[预测性维护决策、风险评估及成本优化](../../../data/posts/predictive-maintenance-decision-risk-cost.md) | 误报/漏报代价、维护窗口、成本优化与人工审批边界；合成 5 种子平均成本 A 132.5 → B 139.2 → C 146.7 → D 108.2（成本单位） |
| 12 | `long-term-autonomous-equipment-health-management-case`<br>[长期自主设备健康管理系统架构与综合案例](../../../data/posts/long-term-autonomous-equipment-health-management-case.md) | 长期运行闭环、模型监控、维修后状态重置与综合案例完整方法/结果/边界；明确合成仿真属性、人工复核与安全联锁独立 |

所有文章均包含工程问题与适用场景、数学模型与假设、算法原理与必要推导、数据采集/预处理要求、特征与参数设计、可复现代码或伪代码、合成仿真示例、基准方法对比、适用条件与局限、常见工程错误、真实参考文献及关联学习建议。所有数值示例均来自文内或综合案例脚本的**合成仿真**，已在正文与报告中明确标注，不代表真实工厂实测，不含企业内部生产数据、设备参数或未授权资料。

## 4. 综合案例：方法、数据来源与实验结果

### 4.1 案例文件与复现方式

- 仿真与评估脚本：`docs/content/robotics-r8/case/r8_phm_case.py`（纯标准库 Python，无第三方依赖，约 1.1 s 可复现）；
- 权威结果：`docs/content/robotics-r8/case/r8_phm_results.json`；
- 复现命令：`python docs/content/robotics-r8/case/r8_phm_case.py --out docs/content/robotics-r8/case/r8_phm_results.json`；
- **数据性质**：全部为固定随机种子的**合成多工况设备仿真数据**，不是真实工厂数据，也不是 C-MAPSS/PRONOSTIA/XJTU-SY/CWRU 等公开数据集实测。文中引用公开数据集文献仅用于方法背景与适用边界说明，未声称完成公开数据实验。

### 4.2 数据与实验协议

- 固定种子 5 个：`11, 22, 33, 44, 55`，报告均值±标准差，避免只挑单条有利轨迹；
- 每个种子：16 台健康基线设备（200 周期）、6 台失效标定设备、16 台监测测试设备（含维修后恢复）、12 台运行至失效测试设备（230 周期）；
- 工况：转速 800–1800 rpm、负载 20–85%、环境温度变化；信号包含振动特征、温度、包络/阶次等；
- 退化与异常：缓慢性能退化、突发机械异常（持续若干周期）、单通道 `rms` 或 `temp` 偏置 10 周期、连续 6 周期数据缺失 + 随机缺失、维修后状态恢复；
- 数据切分：健康基线、失效标定与测试设备使用独立随机流并按设备隔离；训练/拟合统计量与阈值仅使用健康基线/标定数据，不使用测试设备标签，避免数据泄漏；维修后恢复单独评价，不把维修前退化带入维修后状态。

### 4.3 四种对比方法与定义

- **A 固定阈值基准**：直接对原始特征施加固定阈值，不考虑工况、质量或退化预测。
- **B 不考虑工况的健康指数**：多特征归一化融合为 0–100 HI，用全局健康分位数设置阈值；不进行工况补偿。
- **C 考虑工况补偿的健康指数**：基于转速/负载/温度条件模型构造条件残差，再融合为 HI 并报警。
- **D 工况补偿 + 异常识别 + 退化预测组合方法**：在 C 基础上加入单通道跳变/跨通道一致性检查以隔离传感器偏置、异常与退化分离、平滑与持续确认，并结合状态空间趋势模型和首达分布预测 RUL，用检查/风险规则选择维护动作。

说明：0–100 健康评分只是相对健康指标，不解释为剩余寿命百分比或真实故障概率。故障标签定义（合成）：有效退化 `d>=0.25`（维修前）或突发机械异常窗口；传感器偏置与缺失是数据质量扰动，不计为机械故障。

### 4.4 检测、健康指数、RUL 与维护成本结果（5 种子均值±标准差）

**检测性能**

| 方法 | FPR | FNR | Precision | Recall | F1 | 检测延迟（周期） | 偏置窗口误报周期 | 告警片段数 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A 固定阈值 | 0.020±0.009 | 0.657±0.026 | 0.951±0.029 | 0.343±0.026 | 0.504±0.032 | 41.15±2.42 | 6.0±7.65 | 75.0±3.1 |
| B 无工况补偿 HI | 0.024±0.009 | 0.412±0.017 | 0.967±0.012 | 0.588±0.017 | 0.731±0.011 | 27.38±5.58 | 0.6±1.34 | 61.2±7.7 |
| C 工况补偿 HI | 0.034±0.011 | 0.250±0.017 | 0.963±0.015 | 0.750±0.017 | 0.844±0.016 | 14.11±2.35 | 7.6±6.99 | 86.4±7.3 |
| D 组合方法 | 0.036±0.016 | 0.239±0.036 | 0.962±0.018 | 0.761±0.036 | 0.849±0.021 | 21.71±6.10 | 0.2±0.45 | 45.2±12.1 |

解释：C 的条件补偿使缓变退化更早从工况波动中显现，F1 与延迟明显优于 B，但把单通道传感器偏置当成退化的倾向更强（偏置窗口误报 7.6 周期）；D 通过质量隔离将偏置误报降至 0.2 周期并减少碎片化告警片段（86.4→45.2），代价是平滑/确认使检测延迟回升至 21.71 周期。该权衡必须如实报告，不能只展示单项最优。

**健康指数质量（运行至失效测试设备）**

| HI 方法 | 单调性 | 趋势性（\|Spearman\|） | 退化跟踪 RMSE |
| --- | --- | --- | --- |
| B 无工况补偿 | 0.562±0.005 | 0.781±0.016 | 0.126±0.009 |
| C 工况补偿 | 0.555±0.013 | 0.857±0.014 | 0.100±0.004 |
| D 补偿 + 异常分离 + 平滑 | 0.736±0.005 | 0.858±0.026 | 0.085±0.013 |

单调性仅统计显著退化段（`d>=0.25`）中相邻差分非增的比例，并结合趋势性、跟踪误差与变化幅度读取；C 单调性略低于 B 不代表工况补偿无效，B 的噪声结构不同。

**剩余使用寿命（RUL）预测（真实 RUL 10–60 周期，每 5 周期检查点）**

| 方法 | MAE（周期） | RMSE（周期） | 名义 90% 区间实际覆盖率 | 平均区间宽度（周期） |
| --- | --- | --- | --- | --- |
| 线性外推基线 | 19.82±2.44 | 27.80±4.01 | — | — |
| 状态空间 + 逆高斯首达分布 | 17.89±1.43 | 24.41±2.12 | 0.828±0.080 | 59.74±7.28 |

状态空间方法在合成数据上改善有限，平均绝对误差仍接近 18 个周期；名义 90% 区间实际覆盖率仅约 82.8%，存在明显**欠覆盖**（线性趋势模型在凸性退化下过于自信），说明模型置信度不等于真实预测不确定性，且在没有足够失效/维修证据时不能宣称能准确预测具体 RUL。

**维护决策成本（合成成本单位：检查 40、计划维护 100、过早更换 150、紧急维护 220、失效 1200）**

| 策略 | 平均成本/设备 | 计划维护 | 过早更换 | 检查 | 失效/紧急维护 |
| --- | --- | --- | --- | --- | --- |
| A 固定阈值即换件 | 132.5±8.01 | 4.2 | 7.8 | 0 | 0 |
| B 无补偿 HI 即换件 | 139.2±6.32 | 2.6 | 9.4 | 0 | 0 |
| C 条件 HI 即换件 | 146.7±3.49 | 0.8 | 11.2 | 0 | 0 |
| D 检查分流 + 预测 RUL + 计划维护 | 108.2±6.55 | 11.0 | 1.0 | 1.2 | 0 |

C 的检测性能优于 A/B，但“首次报警即换件”的简化策略导致更多过早更换，成本反而更高；D 用检查分流突发异常并用 RUL 选择维护时机，使总成本最低。该结果高度依赖合成成本与设备模型，不能直接照搬为真实工厂收益承诺；实际系统仍需人工审批、安全联锁独立与维修后效果验证。

## 5. 新增论文清单及核验来源（30 篇）

**核验方法**：30 篇论文均通过 Crossref 官方 API 的 `works/{DOI}` 元数据核对标题、作者、发表年份、期刊或会议、卷期页与 DOI，并保留 DOI 解析入口 `https://doi.org/...`；OpenAlex 按 DOI 交叉校核标题/年份并尝试补充摘要。结构化登记见 `docs/content/robotics-r8/CONTENT_R8_SOURCE_REGISTER.csv`，BibTeX 见 `docs/content/robotics-r8/robotics_r8_papers.bib`，逐篇核验记录见 `docs/content/robotics-r8/evidence/paper-verification.json`。全部 30 篇均与既有 242 篇按 DOI/标题去重，未虚构论文、作者、DOI 或研究结果；技术贡献仅依据出版社摘要、论文原文或可靠开放学术来源核验。

| # | 论文 ID | 原始标题 | 作者 | 年份 / 期刊或会议 | DOI / 官方入口 | 分类 | 关联用途 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `pub-jardine-cbm-review-2006` | A review on machinery diagnostics and prognostics implementing condition-based maintenance | Jardine A.K.S., Lin D., Banjevic D. | 2006, Mechanical Systems and Signal Processing 20(7), 1483–1510 | [10.1016/j.ymssp.2005.09.012](https://doi.org/10.1016/j.ymssp.2005.09.012) | PHM与状态监测体系 | CBM/PHM 体系与维修决策综述 |
| 2 | `pub-heng-rotating-prognostics-2009` | Rotating machinery prognostics: State of the art, challenges and opportunities | Heng A., Zhang S., Tan A.C.C., Mathew J. | 2009, Mechanical Systems and Signal Processing 23(3), 724–739 | [10.1016/j.ymssp.2008.06.009](https://doi.org/10.1016/j.ymssp.2008.06.009) | PHM与状态监测体系 | 旋转机械预测学综述与挑战 |
| 3 | `pub-susto-ml-pdm-2015` | Machine Learning for Predictive Maintenance: A Multiple Classifier Approach | Susto G.A., Schirru A., Pampuri S., McLoone S., Beghi A. | 2015, IEEE Transactions on Industrial Informatics 11(3), 812–820 | [10.1109/TII.2014.2349359](https://doi.org/10.1109/TII.2014.2349359) | PHM与状态监测体系 | 多分类器预测性维护与成本决策 |
| 4 | `pub-multimodel-pdm-survey-2020` | Towards multi-model approaches to predictive maintenance: A systematic literature survey on diagnostics and prognostics | Montero Jimenez J.J., Schwartz S., Vingerhoeds R., Grabot B., Salaün M. | 2020, Journal of Manufacturing Systems 56, 539–557 | [10.1016/j.jmsy.2020.07.008](https://doi.org/10.1016/j.jmsy.2020.07.008) | PHM与状态监测体系 | 诊断与预测多模型系统综述（替换候选） |
| 5 | `pub-randall-antoni-bearing-tutorial-2011` | Rolling element bearing diagnostics—A tutorial | Randall R.B., Antoni J. | 2011, Mechanical Systems and Signal Processing 25(2), 485–520 | [10.1016/j.ymssp.2010.07.017](https://doi.org/10.1016/j.ymssp.2010.07.017) | 振动分析与信号处理 | 滚动轴承振动诊断教程 |
| 6 | `pub-smith-randall-cwru-benchmark-2015` | Rolling element bearing diagnostics using the Case Western Reserve University data: A benchmark study | Smith W.A., Randall R.B. | 2015, Mechanical Systems and Signal Processing 64-65, 100–131 | [10.1016/j.ymssp.2015.04.021](https://doi.org/10.1016/j.ymssp.2015.04.021) | 振动分析与信号处理 | CWRU 轴承数据诊断基准与适用边界 |
| 7 | `pub-antoni-spectral-kurtosis-2006` | The spectral kurtosis: a useful tool for characterising non-stationary signals | Antoni J. | 2006, Mechanical Systems and Signal Processing 20(2), 282–307 | [10.1016/j.ymssp.2004.09.001](https://doi.org/10.1016/j.ymssp.2004.09.001) | 振动分析与信号处理 | 谱峭度与非平稳信号表征 |
| 8 | `pub-antoni-cyclic-spectral-2007` | Cyclic spectral analysis in practice | Antoni J. | 2007, Mechanical Systems and Signal Processing 21(2), 597–630 | [10.1016/j.ymssp.2006.08.007](https://doi.org/10.1016/j.ymssp.2006.08.007) | 振动分析与信号处理 | 循环谱分析工程实践 |
| 9 | `pub-fyfe-munck-order-tracking-1997` | Analysis of computed order tracking | Fyfe K.R., Munck E.D.S. | 1997, Mechanical Systems and Signal Processing 11(2), 187–205 | [10.1006/mssp.1996.0056](https://doi.org/10.1006/mssp.1996.0056) | 振动分析与信号处理 | 计算阶次跟踪分析 |
| 10 | `pub-widodo-svm-monitoring-2007` | Support vector machine in machine condition monitoring and fault diagnosis | Widodo A., Yang B.-S. | 2007, Mechanical Systems and Signal Processing 21(6), 2560–2574 | [10.1016/j.ymssp.2006.12.007](https://doi.org/10.1016/j.ymssp.2006.12.007) | 健康指数及多工况评估 | SVM 状态监测与诊断综述 |
| 11 | `pub-malhi-gao-pca-feature-2004` | PCA-Based Feature Selection Scheme for Machine Defect Classification | Malhi A., Gao R.X. | 2004, IEEE Transactions on Instrumentation and Measurement 53(6), 1517–1525 | [10.1109/TIM.2004.834070](https://doi.org/10.1109/TIM.2004.834070) | 健康指数及多工况评估 | PCA 特征选择与缺陷分类 |
| 12 | `pub-qiu-wavelet-bearing-prognostics-2006` | Wavelet filter-based weak signature detection method and its application on rolling element bearing prognostics | Qiu H., Lee J., Lin J., Yu G. | 2006, Journal of Sound and Vibration 289(4-5), 1066–1090 | [10.1016/j.jsv.2005.03.007](https://doi.org/10.1016/j.jsv.2005.03.007) | 健康指数及多工况评估 | 小波滤波弱特征检测与轴承预测 |
| 13 | `pub-gebraeel-vibration-rul-2004` | Residual Life Predictions From Vibration-Based Degradation Signals: A Neural Network Approach | Gebraeel N., Lawley M., Liu R., Parmeshwaran V. | 2004, IEEE Transactions on Industrial Electronics 51(3), 694–700 | [10.1109/TIE.2004.824875](https://doi.org/10.1109/TIE.2004.824875) | 健康指数及多工况评估 | 振动退化信号神经网络 RUL |
| 14 | `pub-generalized-health-indicator-2021` | A generalized health indicator for performance degradation assessment of rolling element bearings based on graph spectrum reconstruction and spectrum characterization | Wang X., Cui L., Wang H., Jiang H. | 2021, Measurement 176, 109165 | [10.1016/j.measurement.2021.109165](https://doi.org/10.1016/j.measurement.2021.109165) | 健康指数及多工况评估 | 轴承健康指标构建与评估 |
| 15 | `pub-willsky-failure-detection-survey-1976` | A survey of design methods for failure detection in dynamic systems | Willsky A.S. | 1976, Automatica 12(6), 601–611 | [10.1016/0005-1098(76)90041-8](https://doi.org/10.1016/0005-1098(76)90041-8) | 异常检测与故障诊断 | 动态系统故障检测设计综述 |
| 16 | `pub-zhao-dl-diagnosis-benchmark-2020` | Deep learning algorithms for rotating machinery intelligent diagnosis: An open source benchmark study | Zhao Z., Li T., Wu J., Sun C., Wang S., Yan R., Chen X. | 2020, ISA Transactions 107, 224–255 | [10.1016/j.isatra.2020.08.010](https://doi.org/10.1016/j.isatra.2020.08.010) | 异常检测与故障诊断 | 旋转机械深度学习诊断开源基准 |
| 17 | `pub-wen-cnn-fault-diagnosis-2018` | A New Convolutional Neural Network-Based Data-Driven Fault Diagnosis Method | Wen L., Li X., Gao L., Zhang Y. | 2018, IEEE Transactions on Industrial Electronics 65(7), 5990–5998 | [10.1109/TIE.2017.2774777](https://doi.org/10.1109/TIE.2017.2774777) | 异常检测与故障诊断 | 卷积神经网络数据驱动故障诊断 |
| 18 | `pub-shao-deep-transfer-diagnosis-2019` | Highly Accurate Machine Fault Diagnosis Using Deep Transfer Learning | Shao S., McAleer S., Yan R., Baldi P. | 2019, IEEE Transactions on Industrial Informatics 15(4), 2446–2455 | [10.1109/TII.2018.2864759](https://doi.org/10.1109/TII.2018.2864759) | 异常检测与故障诊断 | 深度迁移故障诊断 |
| 19 | `pub-lei-ml-diagnosis-roadmap-2020` | Applications of machine learning to machine fault diagnosis: A review and roadmap | Lei Y., Yang B., Jiang X., Jia F., Li N., Nandi A.K. | 2020, Mechanical Systems and Signal Processing 138, 106587 | [10.1016/j.ymssp.2019.106587](https://doi.org/10.1016/j.ymssp.2019.106587) | 异常检测与故障诊断 | 机器学习故障诊断综述与路线图 |
| 20 | `pub-si-rul-statistical-review-2011` | Remaining useful life estimation – A review on the statistical data driven approaches | Si X.-S., Wang W., Hu C.-H., Zhou D.-H. | 2011, European Journal of Operational Research 213(1), 1–14 | [10.1016/j.ejor.2010.11.018](https://doi.org/10.1016/j.ejor.2010.11.018) | 退化建模与寿命预测 | 数据驱动 RUL 统计方法综述 |
| 21 | `pub-vannoortwijk-gamma-maintenance-2009` | A survey of the application of gamma processes in maintenance | van Noortwijk J.M. | 2009, Reliability Engineering & System Safety 94(1), 2–21 | [10.1016/j.ress.2007.03.019](https://doi.org/10.1016/j.ress.2007.03.019) | 退化建模与寿命预测 | Gamma 过程退化与维护综述 |
| 22 | `pub-singleton-ekf-rul-2015` | Extended Kalman Filtering for Remaining-Useful-Life Estimation of Bearings | Singleton R.K., Strangas E.G., Aviyente S. | 2015, IEEE Transactions on Industrial Electronics 62(3), 1781–1790 | [10.1109/TIE.2014.2336616](https://doi.org/10.1109/TIE.2014.2336616) | 退化建模与寿命预测 | 扩展卡尔曼滤波轴承 RUL |
| 23 | `pub-orchard-particle-filter-prognosis-2009` | A particle-filtering approach for on-line fault diagnosis and failure prognosis | Orchard M.E., Vachtsevanos G.J. | 2009, Transactions of the Institute of Measurement and Control 31(3-4), 221–246 | [10.1177/0142331208092026](https://doi.org/10.1177/0142331208092026) | 退化建模与寿命预测 | 粒子滤波在线诊断与寿命预测 |
| 24 | `pub-zheng-lstm-rul-2017` | Long Short-Term Memory Network for Remaining Useful Life estimation | Zheng S., Ristovski K., Farahat A., Gupta C. | 2017, 2017 IEEE International Conference on Prognostics and Health Management (ICPHM), 88–95 | [10.1109/ICPHM.2017.7998311](https://doi.org/10.1109/ICPHM.2017.7998311) | 退化建模与寿命预测 | LSTM 剩余寿命预测 |
| 25 | `pub-li-deep-cnn-rul-2018` | Remaining useful life estimation in prognostics using deep convolution neural networks | Li X., Ding Q., Sun J.-Q. | 2018, Reliability Engineering & System Safety 172, 1–11 | [10.1016/j.ress.2017.11.021](https://doi.org/10.1016/j.ress.2017.11.021) | 退化建模与寿命预测 | 深度卷积网络 RUL 预测 |
| 26 | `pub-si-nonlinear-diffusion-rul-2012` | Remaining Useful Life Estimation Based on a Nonlinear Diffusion Degradation Process | Si X.-S., Wang W., Hu C.-H., Zhou D.-H., Pecht M.G. | 2012, IEEE Transactions on Reliability 61(1), 50–67 | [10.1109/TR.2011.2182221](https://doi.org/10.1109/TR.2011.2182221) | 退化建模与寿命预测 | 非线性扩散退化过程 RUL |
| 27 | `pub-mccall-maintenance-survey-1965` | Maintenance Policies for Stochastically Failing Equipment: A Survey | McCall J.J. | 1965, Management Science 11(5), 493–524 | [10.1287/mnsc.11.5.493](https://doi.org/10.1287/mnsc.11.5.493) | 预测性维护与决策优化 | 随机失效设备维护策略综述 |
| 28 | `pub-cho-parlar-multiunit-maintenance-1991` | A survey of maintenance models for multi-unit systems | Cho D.I., Parlar M. | 1991, European Journal of Operational Research 51(1), 1–23 | [10.1016/0377-2217(91)90141-H](https://doi.org/10.1016/0377-2217(91)90141-H) | 预测性维护与决策优化 | 多部件系统维护模型综述 |
| 29 | `pub-alaswad-xiang-cbm-review-2017` | A review on condition-based maintenance optimization models for stochastically deteriorating system | Alaswad S., Xiang Y. | 2017, Reliability Engineering & System Safety 157, 54–63 | [10.1016/j.ress.2016.08.009](https://doi.org/10.1016/j.ress.2016.08.009) | 预测性维护与决策优化 | 随机退化系统 CBM 优化综述 |
| 30 | `pub-dejonge-scarf-maintenance-review-2020` | A review on maintenance optimization | de Jonge B., Scarf P.A. | 2020, European Journal of Operational Research 285(3), 805–824 | [10.1016/j.ejor.2019.09.047](https://doi.org/10.1016/j.ejor.2019.09.047) | 预测性维护与决策优化 | 维护优化综述 |

**可选字段说明**：30 篇新增论文在最终 `js/papers.js` 中 `abstract` 均缺失，原因是 Crossref 记录未提供摘要且 OpenAlex/Elsevier 未返回可用的公开摘要；未编造摘要以消除 WARNING。30 篇论文的标题、作者、年份、期刊会议、卷期页、DOI 身份均已核验；OpenAlex 交叉核验与逐篇结果（含不可用字段原因）记录于 `evidence/paper-verification.json`。

## 6. 知识体系集成与覆盖变化

- **技术导航与学习路线**：`js/tech-navigation.js` 新增核心系列 R8 `equipment-health`（设备健康评估与预测性维护系列），R7 的 `nextReason` 指向 R8，全站系列文案由七系列更新为 R1–R8 八系列；学习路线仍为 3 条，未因新增 12 篇文章强制创建独立路线，而是把 R8 接续到现有工业机器人与智能制造工程路线 C：新增“设备状态监测与健康评估”（前 6 篇）与“故障诊断、寿命预测与维护决策”（后 6 篇）两个阶段，并把 `long-term-autonomous-equipment-health-management-case` 加入综合案例、把 R8 系列加入路线延伸入口。
- **分类与标签**：12 篇文章均有 `series: '设备健康评估与预测性维护系列'`、`seriesOrder 1–12`、日期 `2026-12-17`、标签、摘要与由同步工具计算的 `readingMinutes`；新增标签统一追加到 `TAG_ORDER`，未破坏既有标签顺序。
- **搜索与最佳匹配**：`js/search-discovery.js` 追加 14 组 R8 受控术语别名：equipment-health、health-index、phm、predictive-maintenance、condition-monitoring、vibration-envelope、order-analysis、multi-condition、fault-diagnosis、anomaly-detection、degradation-model、rul、maintenance-decision 等，覆盖中文术语、英文术语、缩写及混合查询；搜索算法、排序权重与旧评测期望未改写。
- **知识图谱与引用**：`data/content-links.json` 由 489 节点增至 **531 节点**（+12 文章节点、+30 论文节点），显式引用项由 963 增至 **1,079**（+116），系列关联项由 446 增至 **512**（+66），孤立节点保持 **147**（新增 42 个节点全部接入，没有新增孤立节点，也未将清理 147 个历史孤立节点作为本轮任务）。30 篇新论文全部被 R8/关联文章正文真实引用，12 篇新文章均通过系列顺序、正文 WikiLink、路线 C 与论文引用接入，无无效内部链接与新增悬空引用（`invalidWikilinks=0`、`unresolved=0`）。
- **静态派生与发现**：全部派生产物由既有权威流程生成：`python scripts/public_papers.py --sync` → `python scripts/split_posts.py --sync` → `python scripts/build_content.py --sync` → `node gen_post_pages.js --sync --now 2026-10-22`；共 114 篇静态文章页、`feed.xml` 114 条、`sitemap.xml` 131 条，`js/post-slugs.js`、`data/static-post-pages.json`、`data/posts/manifest.json`、`data/search-index.json` 与公开论文投影一致。SEO 元数据、canonical、RSS、sitemap、知识中心与学习进度沿用既有契约，没有新增重复数据源。

## 7. 搜索评测前后对比

### 7.1 58 条冻结搜索评测（未改写评测集）

修改前证据：`docs/content/robotics-r8/evidence/search-eval-before.json`（复制自 Content-R7 after）；修改后：`docs/content/robotics-r8/evidence/search-eval-after.json`；逐条差异：`docs/content/robotics-r8/evidence/search-diff-58.json`。旧评测集 `docs/maintenance/m3b-search-discovery/search-eval-set.json` 未修改，未为了锁定旧排名删除关键词或调整正常文章表述。逐条比较结果：

| 口径 | 修改前 | 修改后 | 说明 |
| --- | --- | --- | --- |
| internal（n=56）Top1 / Top3 / Top5 | 89.29% / 98.21% / 100% | 87.5% / 98.21% / 100% | 仅 1 条 Top1 由更相关的 R8 新专题接替；Top3/Top5 命中零退步 |
| ui（n=56）Top1 / Top3 / Top5 | 66.07% / 85.71% / 92.86% | 64.29% / 83.93% / 92.86% | ui Top1/Top3 计数各变化 1 条；Top5 命中未退步 |
| legacy（n=58）Top1 / Top3 / Top5 | 89.66% / 98.28% / 100% | 87.93% / 98.28% / 100% | 2 条无结果查询仍 2/2 通过 |
| 无结果查询 | 2/2 通过 | 2/2 通过 | q57、q58 仍返回空结果 |

逐条变化仅 2 条（其余 56 条排序与命中完全一致）：

| 查询 | 修改前 | 修改后 | 依据与判断 |
| --- | --- | --- | --- |
| q13 `预测性维护` | Top1 为 `post:equipment-health-fault-diagnosis-predictive-maintenance`，Top3 命中 | Top1 为 `post:predictive-maintenance-decision-risk-cost`（5575 分），第 2 为 `post:industrial-equipment-health-management-architecture`（4575 分），第 3 为旧文章 `post:equipment-health-fault-diagnosis-predictive-maintenance`（4573 分）；旧文章仍在 Top3，Top5 含 R8 系列与 Susto 2015 论文；UI 分组中 R8 系列与新专题居前，旧总览由第 1 变为第 4，仍在 Top5 | 新专题《预测性维护决策、风险评估及成本优化》与查询词直接对应且更具体（维护决策/风险/成本），新总览文章第 2、旧总览第 3，属于可解释的更相关最佳匹配演进；未删改旧评测期望，旧文章仍可被检索到，无无关结果替代相关结果 |
| q53 `卡尔曼滤波` | Top1 为 `lab:kalman-filter` | Top1 仍为 `lab:kalman-filter`；Top5 尾部新增 `post:equipment-degradation-modeling-stochastic-process` | 实验室入口保持最佳匹配，新文章仅作为卡尔曼滤波在退化建模中的延伸结果进入 Top5，未替代相关结果 |

真实浏览器 DOM 搜索评测（`node tests/browser/search-dom-eval.js --root . --out docs/content/robotics-r8/evidence/search-dom-after.json --label r8`）：默认/视口/展开三种口径均为 Top1 87.5% / Top3 91.1% / Top5 98.2%，重复计数 0，2 条空结果查询通过；与修改前 `search-dom-before.json` 对比，仅 q13 相关新文章/新系列进入前列、旧总览仍保留在 Top5，无无关结果替代相关结果。UI Top3 命中数因 q13 旧总览在 UI 分组由第 1 变为第 4 而减少 1 条（85.71%→83.93%），已在逐条差异与测试中显式记录，未改写旧期望。

### 7.2 12 条 R7 领域评测回归（保留）

结果证据：`docs/content/robotics-r8/evidence/search-eval-r7-before.json`、`search-eval-r7-after.json`、`search-diff-r7.json`（差异为空数组 `[]`）。修改前后逐条 Top-K 命中与排序完全一致：internal Top1 83.33% / Top3 100% / Top5 100%，ui Top1 83.33% / Top3 100% / Top5 100%，无退步。

### 7.3 新增 12 条 R8 领域评测

评测集：`docs/content/robotics-r8/search-eval-r8.json`（`R8-SEARCH-EVAL-1`）；结果：`docs/content/robotics-r8/evidence/search-eval-r8-after.json`。覆盖设备健康度、健康指数 HI、预测性维护、PHM、振动包络谱、阶次分析、多工况健康评估、故障诊断、退化模型、RUL、剩余使用寿命与维护决策优化，包含中文术语、英文术语、缩写及混合查询。12/12 有召回；internal Top1 66.7% / Top3 91.7% / Top5 100%；UI Top1 66.7% / Top3 100% / Top5 100%；无 Top-5 未命中：

| 查询 | 分类 | 目标文章（expect 首项） | 排名/状态 | 结果说明 |
| --- | --- | --- | --- | --- |
| `设备健康度` | zh-term | `industrial-equipment-health-management-architecture` | 1 / top1 | 精准命中新总览 |
| `健康指数 HI` | mixed | `equipment-health-index-construction-validation` | 1 / top1 | 精准命中 HI 专题 |
| `预测性维护 predictive maintenance` | mixed | `equipment-health-fault-diagnosis-predictive-maintenance` 等 3 篇 | top3（UI top1） | 经典论文 Susto 2015 / Montero 2020 与新总览进入前列，保留既有总览命中 |
| `PHM` | abbrev | `industrial-equipment-health-management-architecture` 等 | 2 / top3 | 第 1 为既有 PHM 论文 Lee 2014，新总览第 2、Jardine 2006 第 3 |
| `振动包络谱` | zh-term | `rotating-machinery-vibration-envelope-order-analysis` | 1 / top1 | 精准命中振动专题 |
| `阶次分析` | zh-term | `rotating-machinery-vibration-envelope-order-analysis` | 2 / top3 | 第 1 为 Fyfe & Munck 1997 阶次跟踪论文，新文章第 2、R8 系列第 3 |
| `多工况健康评估` | zh-term | `multi-condition-equipment-health-assessment-baseline` | 1 / top1 | 精准命中多工况专题 |
| `故障诊断` | zh-term | `data-driven-fault-diagnosis-deep-learning` 等 3 篇 | 1 / top1 | 新深度学习诊断专题居首，其余 R8 诊断文章紧跟 |
| `degradation model` | en-term | `equipment-degradation-modeling-stochastic-process` | 1 / top1 | 精准命中退化建模专题 |
| `RUL` | abbrev | `remaining-useful-life-prediction-uncertainty` | 1 / top1 | 精准命中 RUL 专题 |
| `remaining useful life` | en-term | `remaining-useful-life-prediction-uncertainty` 等 | 4 / top5 | 前三为 Si 2011 / Li 2018 / Si 2012 经典 RUL 论文，新专题第 4（UI Top3 命中） |
| `维护决策优化` | zh-term | `predictive-maintenance-decision-risk-cost` | 1 / top1 | 精准命中维护决策专题 |

## 8. 正式内容规模、首屏资源与 SW 变化

### 8.1 正式内容规模与资源（修改前 R7 基线 → R8 实际结果）

| 项目 | 修改前（Content-R7） | Content-R8 修改后 | 变化 / 说明 |
| --- | --- | --- | --- |
| 正式文章 | 102 篇 | **114 篇** | +12 篇；全部有正文、静态页与索引 |
| 正式论文 | 242 篇 | **272 篇** | +30 篇；全部经 Crossref 核验 |
| 学习资料 / 课程 | 74 / 45 | **74 / 45** | 未变 |
| 图谱节点 | 489 | **531** | +42（12 文章 +30 论文），新增节点 0 孤立 |
| 图谱显式边 / 系列边 / 孤立节点 | 963 / 446 / 147 | **1,079 / 512 / 147** | +116 / +66 / 0 |
| 静态文章页 | 102 | **114** | 全部通过正文/元数据/HTML 三重哈希校验 |
| sitemap 条目 | 119 | **131** | 1 首页 +114 文章 +14 笔记 +1 /notes/ +1 /feed.xml |
| RSS 条目 | 102 | **114** | feed 与权威源一致 |
| 冻结搜索评测 / R7 / R8 领域评测 | 58 / 12 / — | **58 / 12 / 12** | 58 条未改写：internal Top3/Top5 零退步；UI Top5 零退步，UI Top3 因 q13 相关新内容进入前列下降 1 条（旧总览仍 Top5）；R7 零变化；R8 12 条 Top5 100% |
| 正式测试套件 | 112 套 | **112 套** | 未新增套件、四分片机制不变 |
| 首屏 JS | 552,142 B | **559,866 B** | 实际增长 +7,724 B（内容自然增长）；预算 640,000 B 不变，余量 **80,134 B** |
| 首屏 JS 明细 | data 52,471 / user-posts 205 / knowledge 80,089 / app 419,377 | data **60,195** / user-posts 205 / knowledge 80,089 / app 419,377 | 仅 `js/data.js` 增长；`editor.js` 仍按需 |
| 首屏 CSS / HTML / 全部关键资源 | 207,354 B / 8,844 B / 768,340 B（7 请求） | 207,354 B / 8,844 B / **776,064 B（7 请求）** | JS 559,866 + CSS 207,354 + HTML 8,844 |
| 搜索索引 `data/search-index.json` | 745,761 B | **859,670 B** | +113,909 B（内容自然增长） |
| 图谱数据 `data/content-links.json` | 496,677 B | **559,830 B** | +63,153 B（内容自然增长） |
| 公开论文投影 `js/papers.js` | 180,795 B | **199,800 B** | +19,005 B；仍为按需资源 |
| 路由按需资源（16 项，含 editor.js） | 670,810 B | **694,706 B** | +23,896 B；按路由/交互加载 |
| SW `CACHE_VERSION` | `2026-12-17-3` | **`2026-12-17-4`** | 生产静态资源内容/清单变化，按契约递增并重记基线 |
| SW 全资产 | 46 项 / 2,652,013 B | **46 项 / 2,747,904 B** | +95,891 B；digest `d9c8bb9bad7ea174a4ab7aba0519d018a0f66317ec8c5b69b27d491f03920101` |
| SW 四清单 | REQUIRED 8 / OPTIONAL_CORE 7 / OPTIONAL_ASSETS 31 / FIRST_SCREEN 7 | **REQUIRED 8/871,553 B；OPTIONAL_CORE 7/80,041 B；OPTIONAL_ASSETS 31/1,796,310 B；FIRST_SCREEN 7/798,140 B** | 清单互斥与摘要校验通过 |
| 首屏 SW 资源视图 `FIRST_SCREEN_ASSETS` | 7 项 / 790,416 B | **7 项 / 798,140 B** | 分类视图，允许与 REQUIRED/OPTIONAL 重叠 |

首屏 JS 增量 7,724 B 全部归因为**内容自然增长**：12 篇新文章元数据与新增标签；没有把首屏数据转移到 JSON/HTML、没有修改预算口径、没有放宽 640,000 B 预算，`js/editor.js` 97,475 B 保持按需加载，未重新进入首屏。首屏预算剩余 80,134 B。资源证据：`docs/content/robotics-r8/evidence/resource-budget-after.json`、`docs/content/robotics-r8/baseline.json`、`docs/content/robotics-r8/evidence/performance-baseline.json` 与 `docs/maintenance/m4c-governance/{resource-baseline,sw-baseline,resource-budget-check}.json`。

### 8.2 隔离维护演练（合成演练，与正式增长分开记录）

- `python scripts/maintenance_drill.py --json docs/content/robotics-r8/evidence/maintenance-drill.json --md docs/content/robotics-r8/evidence/maintenance-drill.md`：在隔离副本模拟增加 12 篇文章 +30 篇论文，`js/data.js` 60,195→65,523 B（合成演练 **+5,328 B**，模板元数据较短，不等于正式内容实际增长 +7,724 B）；合成演练首屏 JS 559,866→**565,194 B**（≤640,000 B）；合成演练搜索索引 +8,246 B、图谱 +46,854 B、图谱节点 573、隔离静态页 126 / sitemap 131；10/10 故障注入全部识别，正式内容前后不变（114/272/531，idsDigest 不变），`VERDICT: PASS`。上述演练增量仅作治理隔离验证，不混入正式规模变化。
- `python scripts/resource_budget.py --check`：`SUMMARY: PASS (blockers=0)`；首屏 559,866 B、SW `2026-12-17-4`、四清单摘要与基线一致。
- `python scripts/perf_baseline.py --json docs/content/robotics-r8/evidence/performance-baseline.json --csv docs/content/robotics-r8/evidence/performance-baseline.csv`：首屏 559,866 / 640,000 B，余量 80,134 B。
- 隔离演练独立脚本 `maintenance_drill.py` 的 `DRILL_NEW_SW_VERSION` 已调整为 `2026-12-17-5`，确保合成版本不与正式版本混淆。

## 9. 审计、测试与 CI 结果

### 9.1 统一内容审计

`python scripts/content_audit.py --json docs/content/robotics-r8/evidence/content-audit-after.json --ci`：`SUMMARY: PASS (areas=10 blockers=0 warnings=102 manualReviews=4)`，覆盖规模 114 文章 / 272 论文 / 531 图谱节点 / 114 静态页 / 131 sitemap。10 类领域（A1–A13）全部通过，0 BLOCKER；A6 内部链接 0 无效、A11 静态页/RSS/sitemap 一致、A12 合成夹具隔离。

WARNING 来源：102 条 = 101 条 `PAPER_MISSING_OPTIONAL_META`（既有 71 条论文可选元数据缺失 + R8 新增 30 篇各缺 `abstract`，原因见第 5 节，未编造摘要）+ 1 条 `GRAPH_ISOLATED_NODES`（147 个历史孤立节点，与基线相同，未新增孤立节点）。4 条 MANUAL_REVIEW 均为既有类别（外链可达性、主题重复、预算审查、发布证据核对），无阻塞项；R8 的人工核对结论见第 10 节。

### 9.2 测试与 CI

本地定向测试与完整回归、远程 CI 结果在内容冻结后执行并回填本节；执行顺序为内容真实性与引用检查 → 数学/算法/综合案例验证 → 派生产物一致性 → 内容与搜索专项测试 → 资源预算/SW/隔离演练 → 112 套完整四分片回归 → 最终 SHA 远程 CI。既有正式测试无删除、无弱化；新增内容专项断言并入既有 `maintenance-governance` 等套件，未新增测试套件。

- **定向测试（内容冻结前）**：`python scripts/run_tests.py --only content-check static-posts-check feed-check content-links knowledge-graph graph-experience search-discovery search-best-match search-ux tech-navigation maintenance-governance test17 test18 --json tests/reports/r8-targeted.json --report tests/reports/r8-targeted.md`，首轮 12/13 PASS；唯一失败为 `tech-navigation` 10/11，原因是该浏览器套件 `assertLinkResilience` 仍以移除 R2 后核心系列为 6 作断言（R8 新增第八系列后应为 7），属测试期望未同步而非产品缺陷；更新 `tests/browser/tech-navigation.spec.js` 为 7 并同步八系列断言后，直接运行 `node tests/browser/tech-navigation.spec.js` 为 85/85 PASS。其余定向：`search-ux` 30/30、`search-discovery` 73/73、`search-best-match` 47/47、`maintenance-governance` 116/116、`test17` 11/11、`test18` 18/18，`content-check`/`static-posts-check`/`feed-check`/`content-links`/`knowledge-graph`/`graph-experience` 全部 PASS。另运行 `runtime-scalability` 61/61、`learning-connections` 88/88、`learning-progress` 96/96 均 PASS。
- **正式四分片完整回归（内容冻结后）**：`python scripts/run_tests.py --workers 2 --json tests/reports/r8-full.json --report tests/reports/r8-full.md`，共 112 套：**PASS 112 / FAIL 0 / SKIP 0 / BLOCKED 0**，结论 PASS，总耗时 1382.3 s（真实并行峰值 2，四分片结构未变，未新增或删除套件）；`maintenance-governance` 116/116、`tech-navigation` 85/85、`search-discovery` 73/73、`search-best-match` 47/47、`search-ux` 30/30、`initial-load-performance` 49/49、`runtime-scalability` 61/61、`static-posts-seo` 60/60 均通过。
- **PR 与最终 SHA 远程 CI**：独立 PR **#72**（`content/r8-equipment-health-predictive-maintenance` → `main`）已创建，不自动合并、不直推 `main`、不修改 Pages 配置。内容提交 `5a366a2` 上三套远程工作流全部 `success`：`tests`（push，run 50042753442，shard plan + test shard 0–3 全 pass）、`tests`（pull_request，run 50042781372，四片全 pass）、`content-gate`（pull_request，run 50042780792，`content / python-3.12` 实际执行并通过）；报告证据回填提交后同一组三套工作流在最终 PR SHA 上再次全部 `success`。

## 10. 未解决问题与人工审查事项

- **未解决（非阻断）**：① R8 新增 30 篇论文缺少可选 `abstract`（OpenAlex/Elsevier 未提供且 Crossref 无摘要字段），产生 30 条 `PAPER_MISSING_OPTIONAL_META` WARNING；保留字段缺失并如实说明，未编造摘要；② 历史图谱孤立节点仍为 147（本轮未新增孤立节点，不将清理历史孤立节点作为独立任务）；③ 综合案例全部为合成仿真，虽然可复现且包含多种子、设备级隔离、退化/突发异常/偏置/缺失/维修后恢复，但不能替代真实设备失效数据验证；尤其 RUL 区间存在欠覆盖（名义 90% 实际约 82.8%），真实部署前必须以现场失效/维修记录重新校准；④ 首屏 JS 余量降至 80,134 B，后续内容扩展仍受 `js/data.js` 元数据线性增长影响，若继续扩大内容规模应按 M4CR 结论评估或走独立预算审查，本轮不调整预算口径。
- **人工审查已核对**：4 类 MANUAL_REVIEW 均无新增项目——外部链接可达性（30 篇论文 DOI 均通过 Crossref/OpenAlex 与 DOI 解析核验）；主题重复（已扫描 102 篇文章与 242 篇论文并执行去重/替换）；预算审查（640,000 B 未调整，余量 80,134 B，无预算调整审批需求）；发布证据核对（本报告、`baseline.json`、搜索逐条对比、综合案例结果与审计证据相互一致，PR #72 已创建并在最终 SHA 通过远程 CI，未合并）。
- 不存在需要停止交付的内容真实性、资源预算或回归阻断问题；若最终 CI 或回归出现阻断，将如实报告且不强行标记完成。

## 11. 最终验收与状态

- 新增 12 篇文章 + 30 篇真实可核验论文：完成；正式规模 **114 文章 / 272 论文 / 531 图谱节点 / 114 静态页 / 131 sitemap / 114 RSS**。
- 综合案例 `r8_phm_case.py` 可复现（5 个固定种子、设备级隔离、明确标注合成仿真），结果与各文章数值一致；未伪造公开数据或工厂实测结果。
- 既有 58 条冻结搜索评测未改写，逐条对比已保存：internal Top3/Top5 零退步，UI Top5 零退步；q13 Top1 由更相关新专题接替，UI 分组旧总览由第 1 变为第 4（仍 Top5），UI Top3 命中数下降 1 条，已如实记录；R7 12 条领域评测零变化；新增 12 条 R8 领域评测 12/12 召回、Top5 100%。
- 首屏 JS 559,866 B ≤ 640,000 B，预算与测量口径未变，余量 80,134 B；`js/editor.js` 保持按需；SW `2026-12-17-4` 四清单/摘要一致；正式 112 套测试与四分片机制保留。
- Content-R8 主报告：本文件；机器可读证据：`docs/content/robotics-r8/baseline.json`、`evidence/content-audit-after.json`、`evidence/resource-budget-after.json`、`evidence/performance-baseline.json`、`evidence/maintenance-drill.json`、`evidence/search-eval-*.json`、`evidence/search-dom-*.json`、`evidence/search-diff-58.json`、`evidence/search-diff-r7.json`、`case/r8_phm_results.json`、`evidence/paper-verification.json`；论文登记：`CONTENT_R8_SOURCE_REGISTER.csv`、`robotics_r8_papers.bib`。
- 本地 112 套正式四分片完整回归 112/112 PASS（FAIL 0 / SKIP 0 / BLOCKED 0）；PR #72 最终 SHA 远程 `tests`（push 与 pull_request）及 `content-gate`（实际执行）全部 `success`；既有正式测试无删除、无弱化，M4B-1、M4B-2 与 maintenance-governance 契约保持。
- 最终成功状态：**`R8_PR_READY`**（PR #72 独立创建、未自动合并、未直推 `main`、未修改 Pages 配置）。