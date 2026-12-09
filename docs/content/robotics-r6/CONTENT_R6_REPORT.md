# Content-R6 工业机器人、工业自动化与智能制造体系

状态：`CONTENT_R6R_PR_READY`（R6 内容 + R6-R 统计口径整改，等待独立复验与人工合并；未自动合并、未推送 main、未修改 Pages 配置）。

分支：`content/r6-industrial-robotics-smart-manufacturing`，基于 `origin/main` 的 PR #57 合并提交 `225611b3694ab3bd91081ad4372bd4ec13f8c676`。

## 实际开发范围

本轮只建设内容、论文、综合案例、派生产物与专项测试，没有修改博客基础架构、生成器逻辑、Pages 配置、UI 或 SEO 功能。

| 项目 | 基线 | 本轮 |
| --- | --- | --- |
| 文章 | 78 | 90（+12，新系列「工业机器人与智能制造系列」） |
| 论文 | 182 | 212（+30） |
| 图谱节点 | 405 | 447 |
| 显式边 / 系列边 | 744 / 314 | 826 / 380 |
| 静态文章页 | 78 | 90 |
| sitemap 条目 | 95 | 107 |
| 未解析引用 / 无效 WikiLink | 0 / 0 | 0 / 0 |
| SW `CACHE_VERSION` | `2026-12-08-1` | `2026-12-08-3` |
| 正式套件 | 101 | 102（新增 `industrial-robotics-manufacturing-content`） |

权威内容源保持不变：文章以 `data/posts/*.md` 为准，论文以 `data/papers/public-papers.json` 为准。派生产物（`content-links.json`、`search-index.json`、`manifest.json`、`feed.xml`、`js/data.js`、`js/papers.js`、`posts/*.html`、`sitemap.xml`、静态页哈希）全部由现有生成器重建。

## 内容与知识图谱

12 篇文章按以下顺序构成系列（`seriesOrder` 1–12，日期 2026-12-08）：

1. `industrial-robot-smart-manufacturing-panorama` 技术全景
2. `robot-workstation-end-effector-line-integration` 工作站、末端执行器与产线集成
3. `plc-state-machine-industrial-control` PLC、状态机与工业控制
4. `industrial-protocols-it-ot-convergence` 工业通信协议与 IT/OT 融合
5. `industrial-machine-vision-calibration-inspection` 机器视觉、标定与精密检测
6. `industrial-ai-defect-detection-quality-prediction` 缺陷检测、异常检测与质量预测
7. `agv-amr-factory-logistics` AGV、AMR 与智能物流
8. `production-scheduling-resource-allocation` 生产调度与组合优化
9. `industrial-digital-twin-discrete-event-simulation` 数字孪生与离散事件仿真
10. `equipment-health-fault-diagnosis-predictive-maintenance` 设备健康与预测性维护
11. `industrial-ai-closed-loop-process-optimization` 生产闭环控制与优化
12. `smart-manufacturing-joint-simulation-case` 综合工程实践（联合仿真案例）

每篇均包含技术背景与适用场景、核心原理与公式、工程架构或流程、Python / PLC 结构化文本教学示例、工程限制与部署风险、方法对比与选择依据，以及对 R1–R5 文章和站内 lab 的关联。公式沿用现有文章风格放在 ```text 代码块中，不使用 LaTeX，以保证移动端不溢出。

与 R1–R5 的双向关联：

- 12 篇新文章均含指向 R1–R5 文章的 WikiLink 和站内 lab 链接（`oee-analysis`、`spc-analysis`、`kalman-filter`、`path-planning`、`motion-profile`、`agv-scheduling`、`hand-eye-calibration`、`pid-control`、`robot-2r`）。
- 16 篇 R1–R5 文章文末追加「延伸」小节指向对应 R6 文章：robotics-embodied-ai-panorama、robot-motion-planning-control-panorama、robot-perception-manipulation-panorama、robot-policy-learning-roadmap、robot-software-engineering-panorama、robot-software-engineering-case、ros2-executor-lifecycle-concurrency、ros2-dds-qos-communication、camera-model-calibration-geometry、robot-simulation-physics-engines、robot-testing-rosbag2-diagnostics、nav2-behavior-tree-navigation、rl-robot-control、digital-twin-manufacturing、smart-production-line、industrial-protocols-notes。

## 论文和官方资料

新增 30 篇论文，六个方向各 5 篇，沿用原稳定 ID 规则（`pub-` 前缀），与既有 182 篇无重复。完整登记见 `CONTENT_R6_SOURCE_REGISTER.csv`，引用格式见 `robotics_r6_papers.bib`。

来源核实记录：

- 30 篇论文的题名、作者、年份、DOI 与正式出版入口均通过 Crossref API（`api.crossref.org/works/{doi}` 及 `query.bibliographic`）逐条核对。最初凭记忆给出的 DOI 有多条与 Crossref 记录不符，已全部改为按题名检索后确认的记录，未保留任何未经核实的 DOI。
- PatchCore 一文的 arXiv ID `2106.08265`（首发 2021-06-15）通过 arXiv API 确认，并在登记中区分 arXiv 首发（2021）与 CVPR 正式出版（2022）。其余 29 篇未登记 arXiv ID，相应字段留空，不做推断。
- 每条记录在 `detail` 字段中记录核实方式、首发时间与正式出版时间。出版许可未独立确认，登记为「未确认」，不做声明。
- 8 项官方标准与技术页面（ISO 10218、ISO/TS 15066、IEC 61131-3、ISA-95 / IEC 62264、IEC 61158、IEC 62541 OPC UA、IEEE 802.1 TSN、MQTT Sparkplug B）单独登记，不计入 30 篇论文；仅登记编号与官方入口，条款内容未逐条核对。
- 30 篇论文均有图谱节点、深链（`pub-<id>`）和至少一篇正文引用；专项测试断言 bib、注册表与正文引用三者集合完全一致。

## 综合工程案例

案例位于 `docs/content/robotics-r6/case/`，全部为公开构造的合成数据，与任何真实工厂无关；纯 Python 标准库实现（`r6_manufacturing_case.py`），未接入真实 PLC、数据库或工厂网络。

系统构成：4 个串联加工工作站（各自有限缓存与出料口）、2 台搬运设备（负责原料上线、工序间搬运、成品下线、空载具回收）、原料供给、质量检测与 NG 处理（部分返修后复检）、任务到达与加工时间波动、设备暂时故障与恢复。

两类策略在同一外部订单序列与同一故障事件下运行：

- A. `fifo`：固定工序优先级 + FIFO 的基线策略。
- B. `dynamic`：按缺料风险、下游缓存状态、任务等待时间和运输距离加权的动态策略。

实验方法：离散事件仿真，仿真时钟，固定随机种子；6 类工况（normal、load-fluctuation、material-delay、equipment-fault、quality-abnormal、resource-tight）× 10 个固定种子 × 2 种策略 = 120 次运行；单次仿真时长 8 小时。

### 统计口径（R6-R 整改）

- **订单到达**：`arrival` 事件之后才进入系统；未到达订单不计入积压或在制品。
- **订单积压**：已到达、尚未装上载具（在原料库等物料或空载具）。
- **物理在制品**：已装上载具、离开原料库、尚未形成终态（缓存 / 加工 / 工位出料口等待 / 在途）。
- **等待时间**：只在等待状态内累计（原料库、缓存、工位出料口）；加工与运输不计入；仿真结束时所有仍等待的订单结算到 28800 s；等待统计总体为已到达订单。
- WIP、积压、未完成订单三类时间积分由事件循环累加，并在 `finish` 用每件订单的到达/投入/终态时间重建区间再算一遍做交叉校验。

### 数值结果（10 种子均值）

| 工况 | 策略 | 合格品产出 | 平均等待 (s) | P95 等待 (s) | 物理在制 | 积压 | 完成率 | 缺料停机 (s) | 堵塞 (s) | 搬运利用率 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| normal | fifo | 107.3 | 2725 | 4842 | 5.23 | 9.73 | 82.3% | 31879 | 30933 | 0.789 |
| normal | dynamic | 114.2 | 1994 | 3761 | 5.06 | 6.65 | 87.5% | 29670 | 30265 | 0.776 |
| load-fluctuation | fifo | 112.6 | 4002 | 6773 | 5.40 | 17.54 | 79.0% | 29285 | 31720 | 0.828 |
| load-fluctuation | dynamic | 120.6 | 3223 | 5425 | 5.33 | 13.83 | 84.5% | 25510 | 32004 | 0.815 |
| material-delay | fifo | 103.3 | 4276 | 6532 | 4.79 | 17.54 | 77.6% | 37541 | 27850 | 0.758 |
| material-delay | dynamic | 109.3 | 3671 | 5442 | 4.66 | 14.91 | 82.0% | 35357 | 27323 | 0.747 |
| equipment-fault | fifo | 73.2 | 6502 | 11774 | 5.45 | 25.67 | 56.6% | 33133 | 29366 | 0.514 |
| equipment-fault | dynamic | 76.4 | 6150 | 10992 | 5.43 | 24.26 | 59.1% | 32382 | 28654 | 0.506 |
| quality-abnormal | fifo | 92.1 | 4205 | 7578 | 5.42 | 17.00 | 73.6% | 31841 | 28554 | 0.775 |
| quality-abnormal | dynamic | 97.0 | 3652 | 6571 | 5.40 | 14.58 | 77.5% | 29499 | 28271 | 0.762 |
| resource-tight | fifo | 57.3 | 8099 | 14950 | 3.44 | 34.29 | 44.7% | 43118 | 42217 | 0.944 |
| resource-tight | dynamic | 66.0 | 7144 | 13242 | 3.18 | 30.45 | 51.5% | 43646 | 37805 | 0.945 |

结果解读（如实报告，未预设结论）：

- 物理在制只有 3.2–5.5 件、积压 6.6–34.3 件：产线内部在制量不高，系统里堆着的主要是未投入生产的订单。整改前的「在制品」把未到达订单也计入，得到 77–101 件的虚高数字，本轮已修正。
- **60 组配对实验**：同工况、同种子比较动态与 FIFO 的合格品产出，增产 57 组、持平 2 组、减产 1 组；减产在 equipment-fault 的 1 个种子（70 → 69 件），持平在 material-delay 与 equipment-fault 各 1 组。优势不稳定，不外推。
- 多数工况下动态策略产出更高、平均与 P95 等待更短；但种子间标准差较大（正常工况产出标准差 4.1–4.9 件），差距属于小幅优势。
- **反例**：资源紧张工况下动态策略的缺料停机时间（43646 s）略高于 FIFO（43118 s），吞吐与等待时间仍占优。案例未记录空驶里程与运输距离分布，因此不把「空驶变长」当作已实证的因果解释；只报告缺料与堵塞之间的权衡。该退步作为反例保留在产物与测试中。
- 设备故障工况下两种策略的完成率都只有 45%–59%，说明在故障频发时调度策略的作用有限，瓶颈来自设备可用性。
- 所有 120 次运行的硬约束违规计数为 0。

### 可靠性断言

以下约束从第一版起写入案例自检和专项测试（R5 整改经验）：

- 连续任务可完成：工位加工完成、出料口被搬运取走后恢复空闲并接收下一件，在 8 小时内持续产出（正常工况合格品约 107–114 件，远多于单件）；工位「加工中/已完成待取」状态与零件状态逐件核对。
- 缓存不超容量；载具与零件数量守恒（按状态计数 = 按位置计数 = 订单数 − 终态数）。
- 同一搬运设备不同时执行冲突任务。
- 同一任务不重复完成。
- 故障设备不参与正常生产（`starts_prevented_on_failed` 作为指标输出）。
- 恢复时不执行过期或已取消任务（`stale-after-recovery` 路径由测试中的独立 Python 片段验证）。
- NG 产品不计入合格品产出。
- 所有输入任务均有身份和可追踪的最终状态；未完成、未送达任务如实统计，仿真时长到达不视为成功。
- 未到达订单不计入积压/在制：`wip + backlog == 已到达且未完成订单数`，未到达订单不得出现投入时间。
- 等待区间进入/退出成对且不重叠；等待与加工/运输互斥；仿真结束时结算所有仍在等待的订单（含工位出料口）。
- 三类时间积分按每件订单的到达/投入/终态时间独立重建，与事件累加器比对，超过 1e-9 相对容差即失败。

### 产物与复现

`case/` 下包含：`r6_manufacturing_case.py`、`README.md`、`r6_case_results.json`（原始实验数据 + 60 组配对明细）、`r6_case_results.csv`（逐场景明细）、`r6_case_summary.csv`（每指标均值 / 标准差，含 `avg_wip` / `avg_backlog` / `avg_open_orders`）、`r6_case_chart.svg`（结果图表）。

```
python docs/content/robotics-r6/case/r6_manufacturing_case.py --outdir <临时目录>
```

支持 `--outdir` 独立输出目录。专项测试在临时目录重跑案例，并对 JSON、两份 CSV 与 SVG 四种产物做字节级比较，不覆盖仓库原始结果；确定性结果不包含墙钟时间。

## 验收及证据

专项 `industrial-robotics-manufacturing-content`（`tests/browser/industrial-robotics-manufacturing-content.spec.js`）已注册到默认全量、`content` 与 `browser` 分组，直接运行 71/71 通过。覆盖项与证据见 `CONTENT_R6_TEST_MATRIX.csv`。缓存容量、任务互斥、重复完成、故障设备隔离等约束由案例内的 `check()` 在每次状态迁移时断言并计入 `hard_violations`，专项测试断言 120 次运行该计数均为 0，并独立校验守恒、未完成统计、过期产物拒绝、`stale-after-recovery` 取消路径、WIP 统计边界与结束等待结算反例，以及 JSON/CSV/汇总 CSV/SVG 四产物字节一致。

定向回归（R6-R 修改后）：

- `python scripts\run_tests.py --group content`：29 套全部通过。
- 受影响套件 9 套全部通过：test13（40/40）、test17（11/11）、test18（18/18）、static-posts-check、static-posts-seo（60/60）、sw-consistency（37/37）、sw-upgrade（25/25）、papers-deeplink（63/63）、`industrial-robotics-manufacturing-content`（71/71）。
- 案例自检 `R6_CASE_OK`；两个新增反例片段 `WIP_MIN_OK`、`WAIT_SETTLE_OK`。

正式全量回归（仅执行一次）：`python scripts\run_tests.py`

结果：`PASS 102 / FAIL 0 / SKIP 0 / BLOCKED 0`，结论 PASS，总耗时 1223.5 s（browser 840.6 s / jsdom 209.8 s / python 166.4 s）。第 101 套 `industrial-robotics-manufacturing-content` 在浏览器阶段实际执行并 71/71 通过。日志与报告保存在仓库外（`r6r_full_regression.log`、`r6r_full_regression_report.txt`），未写入仓库。

说明：在此之前曾启动过一次全量回归，运行中我又改了文章正文（把在制/积压区间写成更精确的小数），这会使运行中的树与产物不一致，遂主动中止；该次运行无效、不计为正式回归。随后重建内容与静态页、复跑专项 71/71，才执行上述唯一一次正式全量回归。

## 过程中发现并修正的问题

1. 文章引用了不存在的 `[[post:hand-eye-calibration]]`、`[[post:kalman-filter-notes]]`、`[[post:pid-control-notes]]`（它们是站内 lab 而非文章），已改为 `#/lab/...` 链接，未解析引用保持 0。
2. 案例早期版本存在：工位产出直接推入下游导致出料口堵塞逻辑失效、原料件装载后状态不正确、原料缓存被当作取货点、故障率为 0 时 `expovariate` 除零、返修件复检状态流转错误等问题，均在自检中被断言捕获并修复。
3. 专项测试的论文搜索用例使用了错误的论文 ID（`pub-patchcore-2022`），已更正为登记 ID `pub-roth-patchcore-2022`。
4. `gen_post_pages.js --sync --now 2026-12-08` 重建后 sitemap 与 `gen_notes_pages.js` 固定日期（`--now 2026-10-22`）生成的 sitemap 不一致，导致 `test17` N4 失败；已按既有契约用固定日期重跑 `gen_notes_pages.js --sync`，sitemap 仍为 107 条，`test17` 11/11 通过。
5. `js/data.js` 中 4 篇文章的 `readingMinutes` 过期（1 篇新文章在导入后又追加了正文，3 篇 R1–R5 文章追加了 R6 延伸小节；`build_content.py --sync` 沿用元数据里的旧值而不重算），导致 `test18`「readingMinutes 与 app.js readingTime(正文) 完全相等」失败（86/90）。已按生成器同一规则重算并更新这 4 个值（4→5、3→4、4→5、13→14），重新同步与重建后 `test18` 18/18 通过。
6. 既有专项 `robot-motion-control-content` 在本 Windows 工作区重跑 R4 案例时会把 `docs/content/robotics-r4/case/r4_case_results.{csv,json}` 以 CRLF 写回，造成与已提交产物的换行差异；本轮未修改该专项，已在提交前把这两个文件恢复为已提交版本，不纳入本分支改动。

## 执行效率与平台记录

| 指标 | 记录 |
| --- | --- |
| 任务指定模型 | GLM 5.4 High（任务要求） |
| 实际执行模型 | 不可得（本环境无法读取自身模型标识） |
| 推理等级 | 不可得 |
| 执行总时长 | 不可得 |
| 积分消耗 | 不可得 |
| R6 正式全量回归次数 | 1 次通过（另有 1 次提前启动的全量运行因 test18 失败而中止，未计为正式回归） |
| R6-R 正式全量回归次数 | 1 次（结果见「验收及证据」） |
| R6-R 定向测试 | 案例自检 + 2 个反例片段 + 专项 71/71 + `--group content` 29 套 + 受影响 9 套 |
| 定向测试次数 | 专项直接运行多次、`--group content` 2 次、定向套件 2 次 |
| 主要返工 | 见上节 6 项 + R6-R 统计口径整改 |

## Content-R6-R 统计口径整改

R6-R 只整改统计口径与相应测试，不新增文章/论文，不改调度算法，不扩大仿真系统；订单、质量随机数、加工时间、故障输入与两种策略保持原样。

### 缺陷与复现（整改前）

1. **WIP 高估**。`wip_count()` 统计「`terminal is None`」的全部预生成订单，未区分是否已到达。订单在仿真开始时就全部存在于 `parts` 字典里，因此 `avg_wip` 等于「未完成订单数的时间平均」，而不是物理在制品。
   - 实测：`normal/fifo` 的 `avg_wip` 为 81.03 件；整改后为 5.23 件（物理在制），另有 9.73 件积压。
   - 最小反例（本分支新增测试）：一单在 `T_END − 10 s` 到达且物料始终未就绪，另一单在 `T_END + 50 s` 才到达；旧口径整段 28800 s 都按 2 件计，即 `avg_wip = 2.0`；新口径 `avg_wip = 0`、`avg_backlog = 10/28800 ≈ 0.0003`。
2. **结束等待未结算**。`finish()` 只对 `raw` / `in_buffer` 的未完成件补等待，停在工位出料口（`in_process` + `done_part`）的零件从 `proc_done` 到 `T_END` 的等待被漏计。
   - 最小反例：单件在 WS1 加工 28000 s，此后两台搬运设备均故障、无人取货；`proc_end ≈ 28029.33 s`，漏计 770.667 s。整改后 `wait_total = 装载前等待 8 s + 770.667 s`，平均等待与 P95 都与该值一致。

### 修复

- 零件增加 `arrived`、`release_time`、`waiting`、`wait_intervals` 字段；订单在 `arrival` 事件后才标记到达，装上载具时记录投入时间。
- `wip_count()` / `backlog_count()` 按「已到达、未终态」且「是否已投入」拆分；时间累加器分别累计物理 WIP、积压、未完成订单三条积分，并断言 `wip + backlog == 已到达且未完成订单数`。
- `enter_wait()` / `leave_wait()` 成对开闭区间，重复进入或未在等待时退出直接判违规；加工中、在途零件不得处于等待。
- `finish()` 结算所有仍等待的订单到 `T_END`（原料库、缓存、工位出料口），不重复结算已关闭区间。
- `check_time_integrals()` 用每件订单的到达/投入/终态时间重建三类区间并积分，与事件累加器比对（1e-9 相对容差）。
- 等待统计总体改为「已到达订单」；`orders_not_arrived` 单独输出。

### 整改后证据

- 案例自检：`R6_CASE_OK`，确定性重跑一致、硬约束违规 0、时间积分交叉校验通过。
- 60 组配对（合格品产出）：增产 57 / 持平 2 / 减产 1。
- 专项测试：71/71 通过，新增 WIP 最小反例、出料口等待反例、四产物字节比较与零污染断言。
- 数据规模保持：90 篇文章、212 篇论文、447 个图谱节点、90 个静态页、107 条 sitemap。

## 风险和边界

- 教学仿真、实际运行的 Python 实验与未经验证的工业方案三者严格区分。案例结果只在合成的 8 小时、4 工位、2 搬运设备场景下成立，不能外推为真实产线收益。
- PLC 结构化文本和通信流程均为教学示例，未在任何认证环境验证，不构成功能安全实现；涉及功能安全（ISO 10218、ISO/TS 15066）和工业协议的描述应以上述正式标准文本与专业评估为准。
- 标准类条目仅登记编号与官方入口，未逐条核对条款。
- 论文出版许可未确认；未在文章中引用任何未经核实的性能数据。
- 动态策略在资源紧张工况下存在缺料停机退步，已如实报告；案例未记录空驶里程、能耗与运输距离分布，报告不对这些因素做因果归因。
