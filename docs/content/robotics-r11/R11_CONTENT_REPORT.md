# Content-R11 内容扩展报告：工业时序数据分析与过程诊断

- **阶段标识**：`Content-R11`（分支 `content/r11-industrial-time-series`，基于 `origin/main` `027607dc26c6f4eb6a87df08273d4394b01d00ee`）
- **交付日期**：2026-12-25
- **交付状态**：`R11_PR_READY`（待人工审核合并；本阶段未触碰生产 Pages 配置、未自动合并、未启动 M5E 或 R12）

## 1. 规模与资源变化

| 指标 | R10-R1 / M5C-P-A 基线 | Content-R11 交付后 | 变化 |
| --- | ---: | ---: | ---: |
| 技术文章数 | 138 | **150** | +12 |
| 学术论文数（公开投影） | 332 (300) | **362 (330)** | +30 (+30) |
| 知识图谱节点数 | 615 | **657** | +42 |
| 图谱显式引用边 / 系列边 | 1,274 / 644 | **1,351 / 710** | +77 / +66 |
| 图谱孤立节点 | 147 | **147** | **+0（零新增孤立）** |
| 静态文章页 (`posts/*.html`) | 138 | **150** | +12 |
| Sitemap URL / RSS 条目 | 155 / 138 | **167 / 150** | +12 / +12 |
| 首屏 JS / 硬预算（剩余余量） | 600,650 / 640,000 B (39,350 B) | **607,383 / 640,000 B (32,617 B)** | +6,733 B（未放宽预算） |
| 白名单发布产物 | 355 文件 / 8,944,601 B | **379 文件 / 9,444,491 B** | +24 文件 / +499,890 B |
| `APP_VERSION` / `CACHE_VERSION` | `2026-12-25-2` | **`2026-12-25-3`** | 递增并同步 SW 基线 |
| 内容审计 BLOCKER / 论文重复组 | 0 / 0 | **0 / 0** | 保持 0 |

## 2. 新增 12 篇技术文章与知识体系接入

全部 12 篇文章以 `series: '工业时序数据分析与过程诊断系列'`（`code: 'R11'`, `slug: 'industrial-time-series'`）接入技术导航，并在路线 C（工业机器人与智能制造工程路线）中新增 2 个阶段与综合案例终点：

1. `industrial-timeseries-acquisition-time-sync` — 工业时序数据采集架构与时间同步：PTP/NTP 时钟对齐、边缘缓冲与断点续传
2. `multirate-signal-alignment-resampling` — 多采样率信号对齐与数据重采样：抗混叠滤波、多相抽取插值与非均匀网格对齐
3. `industrial-signal-preprocessing-filtering-outliers` — 工业信号预处理、滤波与异常值识别：零相位 IIR/FIR、Hampel 滤波与去趋势
4. `fft-stft-time-frequency-analysis` — FFT、STFT 与时频域分析：窗函数泄漏、海森堡权衡与同步压缩谱
5. `motion-trajectory-differentiation-vibration-features` — 运动轨迹微分、加速度与振动特征提取：Savitzky-Golay、卡尔曼跟踪微分与冲击特征
6. `industrial-steady-state-detection-regime-segmentation` — 工业过程稳态识别与工况分割：R 统计量、滑动方差比与多变量工况聚类
7. `changepoint-detection-process-drift-analysis` — 变化点检测与过程漂移识别：离线 PELT、在线 BOCPD 与渐进漂移解耦
8. `multivariate-timeseries-correlation-lag-analysis` — 多变量时序相关性与时滞分析：互相关、预白化、Granger 因果与传递熵
9. `industrial-soft-sensing-state-estimation` — 工业过程软测量与状态估计：偏最小二乘、高斯过程与非线性观测器融合
10. `timeseries-forecasting-predictive-uncertainty` — 时序预测与预测不确定性：状态空间、分位数回归与共形预测区间校准
11. `industrial-tsdb-realtime-streaming-architecture` — 工业时序数据库与实时分析架构：Gorilla/TSM 压缩、水位线窗口与乱序处理
12. `stamping-press-lubrication-multivariate-diagnosis-case` — 综合工程案例：冲压机润滑系统多变量时序诊断（四类方法同输入对照）

## 3. 30 篇学术论文核验

- 核验脚本：`docs/content/robotics-r11/verify_papers_r11.py`（针对 Crossref / arXiv 实时 API 逐篇核验 DOI/arXiv、年份、标题、作者与 URL）。
- 核验结果：**30/30 全部核验通过，0 重复组，0 错误**（证据：`docs/content/robotics-r11/evidence/papers-verification.json`，来源登记：`CONTENT_R11_SOURCE_REGISTER.csv`，BibTeX：`robotics_r11_papers.bib`）。
- 全部 30 篇新论文均在 12 篇 R11 正文中显式引用，知识图谱新增 0 个孤立节点。

## 4. 综合工程案例：冲压机润滑系统多变量时序诊断

- **定位与声明**：全部实验数据均为确定性物理启发合成仿真（`docs/content/robotics-r11/case/simulate_lubrication_diagnosis.py`，固定种子 `seed=20261225`），不包含任何真实工厂/企业数据。
- **对比设计**：9 维耦合变量、8 类工况（S1–S8，含诚实反例 S8）、4 类诊断方法（M1 单变量静态阈值、M2 动态 PCA $T^2$/SPE、M3 残差 CUSUM、M4 多变量工况条件残差 + CUSUM/RBC 联合诊断）、3 档采样率（10 Hz / 1 Hz / 0.2 Hz）。
- **核心复现结论（1 Hz 标称）**：
  - 正常变工况（S1/S2/S3）：M1 误报率最高 28.3%，M3 在 S3 转速/黏度切换时误报 49.3%；M2 与 M4 保持 0.0% 误报。
  - 滤芯堵塞（S4）与流量异常（S5）：M4 误报 0.0%，检测延迟分别为 41.0 s（准确归因 `filter_clogging`）与 11.0 s（`flow_anomaly`）。
  - 8% 丢包下传感器漂移（S6）：M1/M3 漏报，M2 延迟 268.0 s，M4 仅 52.0 s 检出并归因 `sensor_drift`。
  - 工况切换叠加滤芯堵塞（S7）：M1/M3 误报超 43%，M4 误报 0.0%、延迟 38.0 s。
  - **诚实反例（S8，-18% 黏度劣化 + +22% 滤芯堵塞耦合抵消）**：M1–M4 全部漏报（MDR=100%），证明仅凭温度推算黏度无法解耦乘性抵消退化，必须引入在线黏度计或离线油液化验。
- **独立复算与单元测试**：`verify_recompute.py` **10/10 PASS**（`evidence/case-recompute.json`），`test_case_r11.py` **6/6 PASS**。

## 5. 搜索评测与回归验证

| 评测集 | 条数 | 召回 | Internal Top1 / Top3 / Top5 | UI Top1 / Top3 / Top5 | 证据 |
| --- | ---: | ---: | --- | --- | --- |
| 58 条冻结主集 | 58 (56+2空) | 56/56 + 2/2 | 83.9% / 96.4% / 100.0% | 64.3% / 82.1% / 92.9% | `evidence/search-eval-58-r11.json` |
| R7 领域集 | 12 | 12/12 | 75.0% / 100.0% / 100.0% | 75.0% / 100.0% / 100.0% | `evidence/search-eval-r7-r11.json` |
| R8 领域集 | 12 | 12/12 | 66.7% / 91.7% / 100.0% | 66.7% / 100.0% / 100.0% | `evidence/search-eval-r8-r11.json` |
| R9 领域集 | 12 | 12/12 | 83.3% / 91.7% / 100.0% | 16.7% / 83.3% / 100.0% | `evidence/search-eval-r9-r11.json` |
| R10 领域集 | 12 | 12/12 | 100.0% / 100.0% / 100.0% | 91.7% / 100.0% / 100.0% | `evidence/search-eval-r10-r11.json` |
| **R11 领域集（新增）** | **12** | **12/12** | **100.0% / 100.0% / 100.0%** | **100.0% / 100.0% / 100.0%** | `evidence/search-eval-r11-r11.json` |

## 6. 未解决风险与人工审查项

1. **首屏 JS 预算余量收窄**：当前 `607,383 / 640,000 B`（剩余 `32,617 B`，较 R10 增加 6,733 B）。后续若继续扩展多轮内容系列，需优先考虑对 `js/data.js` 做元信息瘦身或按需分片，严禁放宽 640 KB 硬预算。
2. **合成仿真边界**：冲压机润滑系统案例为合成机理仿真，不代表真实产线标定结果；尤其在 S8 耦合抵消退化场景下，纯软测量方案存在固有可观测性盲区，需人工复核并配合离线油液化验。
3. **历史孤立节点**：全站 147 个历史孤立节点维持原状（本轮零新增），不作跨批次强行补链。
