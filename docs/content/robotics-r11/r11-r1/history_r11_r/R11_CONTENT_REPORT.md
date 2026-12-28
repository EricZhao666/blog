# Content-R11 内容扩展与 Content-R11-R 修复报告：工业时序数据分析与过程诊断

- **阶段标识**：`Content-R11` + `Content-R11-R`（分支 `content/r11-industrial-time-series`，基于 `origin/main` `027607dc26c6f4eb6a87df08273d4394b01d00ee`）
- **交付日期**：2026-12-25
- **交付状态**：`R11_R_PR_READY`（待人工审核合并；本阶段未触碰生产 Pages 配置、未自动合并、未提前触发生产部署、未启动 M5E 或 Content-R12）

## 1. 规模与资源变化

| 指标 | R10-R1 / M5C-P-A 基线 | Content-R11-R 交付后 | 变化 |
| --- | ---: | ---: | ---: |
| 技术文章数 | 138 | **150** | +12 |
| 学术论文数（公开投影） | 332 (300) | **362 (330)** | +30 (+30) |
| 知识图谱节点数 | 615 | **657** | +42 |
| 图谱显式引用边 / 系列边 | 1,274 / 644 | **1,351 / 710** | +77 / +66 |
| 图谱孤立节点 | 147 | **147** | **+0（零新增孤立）** |
| 静态文章页 (`posts/*.html`) | 138 | **150** | +12 |
| Sitemap URL / RSS 条目 | 155 / 138 | **167 / 150** | +12 / +12 |
| 首屏 JS / 硬预算（剩余余量） | 600,650 / 640,000 B (39,350 B) | **607,397 / 640,000 B (32,603 B)** | +6,747 B（未放宽预算） |
| 白名单发布产物 | 355 文件 / 8,944,601 B | **379 文件 / 9,461,722 B** | +24 文件 / +517,121 B |
| `APP_VERSION` / `CACHE_VERSION` | `2026-12-25-2` | **`2026-12-25-4`** | 递增并同步 SW 基线 (`4a798454f36c2ebd`) |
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

## 4. Content-R11-R 综合工程案例技术准确性与实验可信度修复

针对独立审查指出的物理量单位、算法命名、数据集复用、模型失配、指标统计、采样率公平性与独立复算等 7 类技术缺陷，本轮（`Content-R11-R`）完成逐项修复并同步更新源码、图表、文章正文与证据：

### 4.1 逐项修复清单
1. **黏度物理量修正**：明确区分运动黏度 $\nu$（$\text{mm}^2/\text{s}$，ISO VG 68 在 $40\,^\circ\text{C}$ 名义运动黏度 $\nu_{40}=68.0\,\text{mm}^2/\text{s}$）、合成油液密度 $\rho(T)=0.875-0.00065(T-40)\,\text{g/cm}^3$ 与动力黏度 $\mu(T)=\rho(T)\cdot\nu(T)$（$\mu_{40}=59.50\,\text{mPa}\cdot\text{s}$），同步调整名义阻力系数 $R_0=0.00166$ 等相关系数，并明确声明指数黏温公式仅为合成近似而非商用 ISO VG 68 标定曲线。
2. **算法名称与实现严格一致**：统一更正为 **M1 固定阈值**、**M2 正则化 Mahalanobis 距离 + EWMA**、**M3 工况归一化残差 + EWMA**、**M4 多变量物理残差 + EWMA + 规则归因**，移除文中不符合实际实现的 DPCA、SPE、CUSUM、RBC 算法声称（相关论文仅作背景文献引用）。
3. **严格隔离的训练 / 校准 / 5 独立测试种子**：训练集 `TRAIN_SEEDS=[10001, 10002]`（仅拟合参数）、校准集 `CALIB_SEEDS=[20001, 20002]`（$99.5\%$ 分位加 $6\%$ 裕度冻结阈值）、独立测试集 `TEST_SEEDS=[30001..30005]`（5 组独立种子），全面报告均值、标准差与最差值。
4. **物理参数失配与单传感器归因边界**：新增 **S9（参数失配正常）**、**S10（真实轴瓦发热异常）** 与 **S11（参数失配 + 滤芯堵塞）**；确认单支轴瓦热电偶无法区分传感器漂移（S6）与真实轴瓦发热（S10），M4 如实输出 `thermal_residual_ambiguous`（归因不确定），不再强制输出 `sensor_drift`；并将 S8 反例结论严格限定于当前模型、传感器组合及实验条件。
5. **指标体系与图表修正**：完整报告首次超限延迟、报警确认延迟（时间戳连续 $\ge 3.0\,\text{s}$）、点级 FAR、每小时误报警事件数、点级 MDR、事件级 MDR、条件平均延迟（附 `检出数/总事件数`）、精确归因率及不确定归因比例；未检出事件严格保持 `None` 并显式标注 `未检出 (0/5)`，彻底消除 Python `or` 将 `0.0s` 与 `None` 混淆以及伪延迟问题。
6. **公平采样率对比与消融**：$10\,\text{Hz} / 1\,\text{Hz} / 0.2\,\text{Hz}$ 全部由同一 $10\,\text{Hz}$ 潜过程经因果盒式抗混叠抽取，统一物理时间常数 $\alpha = 1 - \exp(-\Delta t / 4.0)$ 与时间戳持续判据 $3.0\,\text{s}$，并在 S4 上做噪声、滤波器 $\tau$ 与抗混叠受控消融。
7. **两阶段独立验证与 10 项单元测试**：导出确定性逐点证据 `pointwise_alarms_1hz.csv.gz`（33,000 行，约 90 KB）；新增不导入仿真源码的独立审计脚本 `independent_metrics_audit.py`（核对 33,000 行逐点证据、220 项单种子指标与 44 项聚合指标，**0 偏差**）；`verify_recompute.py` 清晰区分 Stage A 确定性重跑与 Stage B 独立逐点指标复算；`test_case_r11.py` 扩展至 **10/10 PASS**（覆盖零延迟、未检出、连续多段报警、缺失样本、0.2 Hz 边界、黏度换算、种子隔离与热残差不确定归因）。

### 4.2 修复前后实验结果对照与不利结果如实披露
| 对比维度 | 修复前（R11 初版，单种子未隔离） | 修复后（R11-R，5 独立测试种子均值） | 差异原因与工程启示 |
| --- | --- | --- | --- |
| 40 °C 动力黏度 $\mu_{40}$ | 误用 `68.0 mPa·s` | `59.50 mPa·s`（$\nu=68.0\,\text{mm}^2/\text{s}$, $\rho=0.875\,\text{g/cm}^3$） | 物理单位与量纲修正 |
| M3 在 S3 正常变工况 FAR | `49.3%`（硬编码未校准阈值） | `0.00%`（独立校准集统一冻结） | 消除稻草人偏差，M3 在 S5 延迟 `12.2s` 与 M4 `12.6s` 相当 |
| **M4 在 S9 参数失配正常 FAR（不利结果）** | 未测试（植物与观测器同参数） | **`0.73±1.00%`（最差 `2.67%`，`10.8/h`，最差 `36.0/h`）** | 暴露紧致物理观测器对 6–10% 参数失配敏感，需自适应或裕度设计 |
| M4 在 S6 漂移 / S10 真实发热归因 | S6 强制输出 `sensor_drift` (100%) | **S6 与 S10 均为 `thermal_residual_ambiguous`（精确 `0%` / 不确定 `100%`）** | 诚实反映单热电偶不可区分传感器漂移与真实发热 |
| M4 在 S4/S5/S7 确认延迟 (1 Hz) | `41.0s / 11.0s / 38.0s`（回溯窗首） | `35.0±1.1s / 12.6±0.5s / 32.8±0.8s`（实际确认时刻，5/5） | 独立校准阈值 + 物理时间常数 + 真实确认时间戳 |
| 采样率对比 S4（10 / 1 / 0.2 Hz） | `37.2s / 39.0s / 55.0s`（未统一 $\alpha$） | `34.66s / 35.60s / 40.00s`（同 10 Hz 潜过程 + 统一 $\tau=4\,\text{s}$） | 消除滤波常数与窗长不一致后，0.2 Hz 真实代价约 `+5.3s` |

## 5. 搜索评测与回归验证

- 全站 118 条累计搜索评测（58 条冻结主集 + R7/R8/R9/R10/R11 各 12 条）保持零回归，R11 12 条查询持续维持 100% 召回。
- 全量门禁：`content_audit.py --ci`（0 BLOCKER）、`resource_budget.py --check`（`607,397 / 640,000 B`）、`pages_publish_artifact.py --check`（379 文件）、`check_readme_stats.py --check`（5/5）、`check_static_posts.py`、`test17.py`（11/11）、`test18.js`（18/18）、`test69_g3_quality_regression.js`（10/10）、`verify_recompute.py`（Stage A + Stage B PASS）、`test_case_r11.py`（10/10）。

## 6. 未解决风险与人工审查项

1. **首屏 JS 预算余量收窄**：当前 `607,397 / 640,000 B`（剩余 `32,603 B`）。后续扩充内容需优先对 `js/data.js` 元信息瘦身或分片，严禁放宽 640 KB 硬预算。
2. **物理观测器参数失配与可观测性边界**：S9 已如实暴露物理观测器在参数失配下的误报上升，S6/S10 暴露单测温通道的归因不确定性，S8 暴露当前简化模型与单通道传感器在乘性抵消退化下的局部盲区；相关边界均已在正文与报告中明确披露。
3. **历史孤立节点**：全站 147 个历史孤立节点维持原状（本轮零新增）。
