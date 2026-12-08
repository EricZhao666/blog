# Content-R5 机器人软件工程、ROS 2 与仿真部署体系

- 基线为 `main` 合并 PR #56 的 `a7a0485b27ebd5685338e8f35e75ad1170e9f169`。创建分支前工作树干净，本地 `main` 已快进同步，Pages 部署正常。
- 工作分支为 `content/r5-robot-software-and-simulation`，交付日期为 2026 年 12 月 7 日。
- 交付状态为 `CONTENT_R5_PR_READY`，等待人工 PR 审查。不自动合并、不直接推送 main、不修改 Pages 配置。

## 内容与知识图谱

| 指标 | PR #56 基线 | R5 | 增量 |
| --- | ---: | ---: | ---: |
| 文章 | 66 | 78 | +12 |
| 正文字数（字符） | 292,205 | 330,354 | +38,149 |
| 论文 | 152 | 182 | +30 |
| 公开论文 | 120 | 150 | +30 |
| 图谱节点 | 363 | 405 | +42 |
| 显式引用边 | 608 | 744 | +136 |
| 系列边 | 248 | 314 | +66 |
| 静态文章页 | 66 | 78 | +12 |
| Sitemap 条目 | 83 | 95 | +12 |
| 正式回归套件 | 100 | 101 | +1 |
| 无法解析的引用 / 无效 WikiLink | 0 / 0 | 0 / 0 | 0 / 0 |
| SW 缓存版本 | `2026-12-07-1` | `2026-12-07-2` | 按受影响资产递增 |

新增「机器人软件工程与仿真系列」12 篇，从软件工程全景进入，依次覆盖 ROS 2 通信机制（DDS/QoS/Topic/Service/Action）、执行机制（Executor/Callback Group/Lifecycle/并发）、模型描述（URDF/Xacro/SRDF/TF2）、MoveIt 2 规划架构、ros2_control 硬件接口、仿真平台对比、仿真物理引擎、Nav2 行为树导航、实时软件部署、测试与故障恢复，最后以感知—任务—规划—执行—监控—回放—故障状态机的综合工程案例收尾。文章 ID、技术增量与 R1–R4 原覆盖及实践入口见[覆盖矩阵](CONTENT_R5_COVERAGE_MATRIX.md)。

更新 9 篇既有文章形成双向技术关联：R1 具身智能全景、R2 感知操作全景与相机标定、R3 策略学习路线与策略推理部署、R4 运动规划控制全景与综合案例，以及原有的《数字孪生制造》《SLAM 概述》。这些文章按深入扩展与交叉引用处理，没有重复撰写其原有内容；旧文章的系列字段、稳定 ID 与全部已有图谱关系均保留。

新增节点包括 12 篇文章与 30 篇论文，旧节点、显式边和系列边均保留。R5 正文直接引用 30 条新增论文边。实验室沿用 `#/lab/` 路由，课程沿用 `#/course/` 路由，跨文章引用一律使用既有 `[[post:...]]` WikiLink 契约。正文与派生产物由 `import_post.py`、`public_papers.py`、`build_content.py` 与 `gen_post_pages.js` 生成，未手工修改派生 HTML。

## 论文和官方资料

[来源登记表](CONTENT_R5_SOURCE_REGISTER.csv)将 30 条新增论文与 12 条官方软件文档**分别登记**（`record_type` 区分），官方文档不伪装为学术论文。[本批 BibTeX](robotics_r5_papers.bib)含新增的 30 条记录，可以单独导入 Zotero。

新增论文覆盖六个方向，每方向 5 篇：

| 方向 | 代表记录 |
| --- | --- |
| 机器人中间件 | ROS 2 设计（Science Robotics 2022）、ROS 2 性能评测（EMSOFT 2016）、YARP、OROCOS、RT-Middleware |
| 实时通信与调度 | OMG DDS 架构概述、ROS 2 实时通信评测、ROS 2 响应时间分析（RTSS 2021）、PiCAS（RTAS 2021）、多线程 Executor 处理链调度（RTSS 2022） |
| 机器人软件架构 | 机器人软件架构系统映射研究、BRICS 组件模型、GenoM、SmartSoft、RobotML |
| 仿真物理引擎 | MuJoCo（IROS 2012）、Gazebo（IROS 2004）、Orbit/Isaac Lab（RA-L 2023）、接触 LCP（Anitescu–Potra）、隐式时间步进库仑摩擦（Stewart–Trinkle） |
| 导航与行为树 | Marathon 2/Nav2（IROS 2020）、行为树模块化（T-RO 2017）、蒙特卡洛定位、动态窗口法、SLAM Toolbox |
| 软件测试与可靠性 | ROSDiscover（ICSA 2022）、HAROS（RoSE 2021）、ros2_tracing（RA-L 2022）、RoboChart、SOTER 运行时保障 |

每条记录的题名、作者、发表年份与正式出版入口均经 Crossref DOI 或 arXiv API 核实；经典论文使用正式期刊或会议入口。深链接继续使用稳定的 `pub-*` ID。原有 152 条记录逐条保留，合并时按 arXiv/DOI/IEEE/题名规范化去重，跳过 0 篇。达到 30 篇有效论文且六方向覆盖满足后即停止扩展搜索。

版本兼容性描述以对应发行版官方资料核实：ROS 2 Jazzy/Humble 默认 RMW 为 `rmw_fastrtps_cpp`（Fast DDS）；rclcpp Executor 含 Single/Multi/StaticSingleThreaded 及实验性 EventsExecutor；Gazebo Classic 11 已于 2025-01-29 EOL 且从未发布到 Jazzy/Noble，新 Gazebo 使用 `gz_ros2_control`（Classic 用 `gazebo_ros2_control`）；新 Gazebo 字母版 Fortress/Harmonic(LTS)/Ionic/Jetty(LTS)；Isaac Sim（Omniverse/PhysX）与 Isaac Lab（原 Orbit，机器人学习框架）严格区分。

## 综合工程案例

在 `docs/content/robotics-r5/case/` 下建立确定性的模块化机器人软件系统教学仿真 `r5_robot_software_case.py`，只依赖 Python 标准库，固定随机种子 20261207，使用仿真时钟。系统包含感知/目标位姿输入、任务管理状态机、规划器（2R 解析 IK + 五次多项式）、轨迹执行器（离散 P + 前馈）、反馈监控（看门狗 + 误差上限）、日志与数据回放、故障处理状态机。

**真实性边界：这是教学仿真。本机 Windows 未安装 WSL2，无 ROS 2 环境，故按预案实现轻量确定性 Python 仿真，不安装大型仿真环境。通信延迟、反馈超时、节点崩溃均为模拟注入，不涉及真实 ROS 2、Gazebo、Isaac Sim 或机器人硬件。** `case/README.md` 给出真实性边界表与可迁移到 ROS 2 的节点/Topic/Action 设计映射。

实际运行结果（`r5_case_results.csv` 与 `r5_case_results.json`）：

### 数值验证

| 检查项 | 实测值 |
| --- | --- |
| 正逆运动学互验（200 个随机位形，134 接受 / 66 拒绝） | 最大位置误差 2.133e-16 m |
| 确定性重跑 | 字节级一致 |
| 六场景日志回放 | 全部一致 |
| 看门狗截止时间 / 指令最大年龄 / 误差上限 | 0.15 s / 0.25 s / 0.05 rad |

### 六类验证场景

| 场景 | 判定 | 关键实测 |
| --- | --- | --- |
| S1 正常任务执行 | DONE | 末端误差 2.792e-6 m，通信平均 2.05 ms / p95 3 ms |
| S2 不可达目标 | PLAN_FAILED → 续任务 DONE | 拒绝原因 unreachable-target，IK 无解 |
| S3 通信超时 | CANCELLED → 恢复 DONE | 看门狗间隔 0.155 s，SAFE_STOP→RECOVERING→IDLE |
| S4a 过期指令 | 拒绝后 DONE | 拒绝年龄 0.605 s（> 0.25 s），expired-command |
| S4b 乱序指令 | 拒绝后 DONE | 单调 stamp 过滤，stale-command |
| S5 执行误差超限 | CANCELLED → 恢复 DONE | 误差 0.0548 rad（> 0.05），ERROR_LIMIT |
| S6 节点崩溃 | CANCELLED → 重启 DONE | 停止确认超时路径，看门狗触发安全停止 |

状态机正常路径 IDLE→PLANNING→EXECUTING→IDLE，故障路径 EXECUTING→SAFE_STOP→RECOVERING→IDLE。S3/S5/S6 恢复后重试均 DONE。

### 复现

```bash
python docs/content/robotics-r5/case/r5_robot_software_case.py
```

## 验收及证据

运行 `python scripts/run_tests.py`（git/node 在 PATH 中），包含语法预检与 101 套正式回归。结果为 **PASS 101 / FAIL 0 / SKIP 0 / BLOCKED 0**。运行时为 Windows、Python 3.13.16、Node.js v22.23.2 与 Playwright 1.64.1 Chromium。逐套执行项与专项证据见[测试矩阵](CONTENT_R5_TEST_MATRIX.csv)。

- R5 浏览器专项 `robot-software-simulation-content` 通过（61/61），已注册为正式浏览器套件，同时加入 `browser` 与 `content` 分组。原 100 套测试全部保留。
- R4 专项 `robot-motion-control-content` 通过（61/61），R3 专项 `robot-learning-content` 通过（65/65），系列继承不受影响。
- 论文身份与深链 `papers-deeplink` 通过（63/63），含 30 条新增论文。
- 静态文章 SEO `static-posts-seo` 通过（60/60），含双视口布局、维护反例、幂等与 SW 离线。
- 静态页一致性 `static-posts-check`、引用契约 `content-links`、图谱 `knowledge-graph`/`graph-experience` 通过。
- SW 一致性、SW 升级与 SW 浏览器验收通过。

专项浏览器验收使用 Playwright 锁定的 Chromium，覆盖 12 篇 × 2 视口（1280 × 900、390 × 844）、30 条新增论文深链、论文列表完整性、实际搜索与推荐。逐段比较正文围栏内容与浏览器代码节点文字，检查 WikiLink、未渲染公式标记、页面横向溢出与运行时异常。专项同时实际执行案例脚本，核对六类场景的状态转换、拒绝原因、规划失败与恢复记录。先完成定向回归（R5 专项与 4 套修复定向重跑），稳定后再运行正式全量。

## 过程中发现并修正的问题

- **案例崩溃节点不应答安全停止**：初稿 TaskManager 等待执行器停止确认会挂起。增加停止确认超时（0.25 s）路径，崩溃场景经看门狗触发安全停止后可恢复。
- **S3 重试误触发误差超限**：延迟反馈使规划器持有过期位形，重试初稿误差 0.16 rad。修正为重启时执行器上报当前位形、规划器按单调 stamp 过滤迟到反馈。
- **5 个 DOI 解析错误**：PiCAS/RobotML/BRICS/行为树等初版 DOI 指向错误论文或 404。经第二轮定向核实修正为正式 DOI（PiCAS=10.1109/rtas52030.2021.00028、BRICS=10.1145/2480362.2480693、RobotML=10.1007/978-3-642-34327-8_16、行为树=10.1109/tro.2016.2633567），Casini 改用已验证的 RTSS 2021 响应时间分析。
- **3 个论文深链目标未入库**：文章 8 初稿引用候选池未入库的 Brax/Dojo/ADD。改为纯文本提及，保持恰好 30 篇且全被正文引用。
- **update 模式缺 id**：既有文章反向入口更新首次因 post 缺 id 失败，补 id 后 9 篇全部成功。
- **两篇文章移动端横向溢出**：MoveIt 2 与 Executor 文章正文中斜杠连接的长 Topic/转换名（如 `/attached_collision_object`、`configure/activate/...`）为不可断行 token，在 390px 撑破正文。加空格制造断行机会后溢出消除，断言强度未降低。
- **静态页布局测量竞态**：`static-posts-seo` S5 在无 JS 上下文以 `domcontentloaded` 测量布局，外部 CSS 尚未就绪时宽表格的 `.table-scroll` 裁剪未生效，误报 grasp 文章横向溢出。改为等待 `load`（含样式表）再测最终布局，溢出断言阈值不变。
- **git 不在子进程 PATH**：`test25`/`test26`/`test31` 与 `static-posts-seo` 的 release_candidate 反例需调用 git 导出源码，默认 PATH 无 git 触发 WinError 2。在 PATH 含 git/node 的环境下运行回归后全部通过（CI 环境天然满足）。

## 执行效率与平台记录

- 运行平台：豆包办公模式（本地 Windows 执行环境，PowerShell 7.6.4）。任务书以「Qwen4」指代本轮被测模型；按平台策略，模型实际名称与推理等级不对外披露。
- 可观测耗时：正式全量回归（101 套全通过）wall 约 1200 s，含语法预检；修复后 4 套定向重跑 139.7 s；R5 专项单跑约 11 s。批量检索/批量文件操作/批量校验贯穿论文核实与文章导入；达到 30 篇与覆盖要求后即停止搜索。
- Token 用量与平台额度：执行侧未获得可信的精确计数，标注为「不可得」，不做未经换算的跨平台额度比较。
- 主要返工原因：DOI 核实修正、案例故障路径数值修正、移动端长 token 溢出、静态页测量竞态与子进程 PATH。

## Content-R5-R 可靠性与验收契约整改

基于 PR #57 / `78c5f5b` 在原分支小范围整改，修复独立审查发现的真实缺陷，不新增文章/论文，保持 78 文章 / 182 论文 / 405 图谱节点与稳定 ID。

### 缺陷复现（整改前，确定性 harness 直接驱动案例模块）

| 缺陷 | 整改前实测 |
| --- | --- |
| D1 安全停止锁存缺失 | latch 期间接受新轨迹=True；restart 后续跑旧轨迹=True |
| D2 accept 前崩溃无接受超时 | 5 s 后仍停留 EXECUTING=True |
| D3 同 attempt 重复指令 | 重启轨迹=True（t0 0.120→0.200） |
| D4 旧 stamp 反馈 | 刷新看门狗=True |
| D5 末端容差缺失 | result `ok=True` 硬编码、无容差校验（源码级） |
| D6 旧 attempt 故障 | 取消当前 attempt=True |

### 修复与整改后证据

- 状态机/通信：安全停止锁存拒绝新轨迹且恢复不续跑旧轨迹；接受超时 0.2 s + 最大重发 2 次耗尽判 `CMD_ACCEPT_TIMEOUT`；同 attempt 幂等、已结束 attempt 拒绝（`attempt-closed`）；旧 attempt 故障/反馈/结果/停止确认按编号围栏；看门狗仅接受严格更新 stamp；停止确认与超时区分（`stop_confirmed` 留痕，超时不推断硬件已制动）。
- 成功判定：末端到达容差 `EE_TOL_M=1e-4 m`；执行器按容差返回 ok/失败结果，TaskManager 超容差记 `FAILED/final-error-out-of-tolerance`；T_MAX 未完成任务记 `TIMEOUT`/`NOT_STARTED`，每场景明确终态。
- 整改后 harness：D1/D2/D3/D4/D6 全部消失（latch 拒绝、恢复 IDLE、t0 不变、看门狗不刷新、旧故障被忽略）；D5 由 S11 实证（FAILED，末端误差 1.373e-3 m > 1e-4 m）。
- 新增七类确定性反例 S7–S13 全部通过；原 S1–S6 数值保持不变。案例自检（IK 互验、确定性重跑、日志回放）与 13 场景断言全过（R5-R2 后扩至 17 场景）。

### 产物验收防过期

浏览器专项改为 `--outdir` 隔离临时目录运行案例，与已提交 `r5_case_results.json/csv` **字节级比较**（已提交产物过期必然失败）；内置篡改反例（改一字节必须被比较器拒绝）与运行后仓库零污染断言。不再以运行结果掩盖产物过期。

### 整改回归

定向：Python 案例 13 场景全过（R5-R2 扩至 17）；R5 专项（含产物字节比较与七反例复核）通过；内容/静态校验通过。正式本地全量回归运行一次：**PASS 101 / FAIL 0 / SKIP 0 / BLOCKED 0**（见测试矩阵）。SW 按静态资产变化升至 `2026-12-07-3`。

## Content-R5-R2 任务终态与故障消息围栏补修

基线 `0c51991`，沿用 PR #57 原分支；仅修复独立审查确认的剩余问题，不新增文章/论文，保持 78 文章 / 182 论文 / 405 图谱节点与稳定 ID。

### 缺陷复现（整改前，确定性 harness 直接驱动案例模块）

| 缺陷 | 整改前实测 |
| --- | --- |
| D7 终态未离开 EXECUTING | 两个连续可达目标：仅 attempt 1 DONE，目标 2 到 T_MAX 仍 NOT_STARTED，`all_targets_terminal=True`，仿真 40.0 s |
| D8 旧 monitor/event 重放 | 旧 attempt 1 的 ERROR_LIMIT 重投后，新 attempt 2 被停止并以 TIMEOUT 收尾，完成率 0/1，`all_targets_terminal=True` |
| D9 未送达输入目标 | 第三个目标排在 T_MAX 之后，仅 2 条输入送达，`all_targets_terminal=True`（虚报完整） |

### 修复与整改后证据

- **终态与连续执行**：`finish()` 对 DONE/FAILED/PLAN_FAILED 一律离开 `EXECUTING` 回 `IDLE` 并调用 `try_start()` 处理排队目标；故障恢复路径 `SAFE_STOP → RECOVERING` 不受影响，不提前解除安全停止。
- **目标身份与完整性**：`target_id` 由 `/perception/target` 贯穿任务记录；`all_targets_terminal` 在清理前采样，核对「输入目标全集 = 终态目标全集」且无待处理 attempt/队列/未送达输入；未送达目标显式记 `NOT_STARTED/input-not-delivered`。
- **故障消息端到端围栏**：`/safety/stop` 与 `/task/fault` 均携带 attempt；执行器仅接受与 active attempt 匹配的停止，已结束 attempt 的迟到停止直接忽略；缺 attempt 时按全局停止（保守失败安全）。真实当前 attempt 的 `ERROR_LIMIT`/`FEEDBACK_TIMEOUT` 停止能力不变。
- **整改后 harness**：D7 → 2/2 DONE、3.04 s、IDLE；D8 → attempt 2 DONE、2.34 s、1/1；D9 → `all_targets_terminal=False`、`pending_inputs=[2]`。

### 新增确定性反例（S14–S17）

| 反例 | 实测 |
| --- | --- |
| S14 连续正常目标 | attempt 1/2 均 DONE，目标身份 [0,1]，3.04 s 自然结束于 IDLE |
| S15 失败后继续 | 目标 1 `FAILED`（1.373e-3 m）后目标 2 仍 DONE |
| S16 旧事件重放 | 旧 `/monitor/event` 在 3.19 s 投递，落在 attempt 3 执行区间 [2.345, 3.525]，attempt 3 未被停止并 DONE |
| S17 输入未送达 | `all_targets_terminal=False`，`pending_inputs=[2]`，未送达目标记 NOT_STARTED |

### 整改回归

Python 案例 17 场景（六类验证 + 十一类反例）全过；R5 专项 64/64（保留 `--outdir` 隔离与已提交产物字节级比较）；正式本地全量回归一次 **PASS 101 / FAIL 0 / SKIP 0 / BLOCKED 0**。SW 升至 `2026-12-08-1`。以上均为教学仿真，不是真实 ROS 2 / 硬件验证，也不构成功能安全实现。

## 风险和边界

- 案例为平面 2R 模块化软件系统教学仿真，通信与故障为模拟注入，不涉及真实 ROS 2、Gazebo、Isaac Sim 或机器人硬件验证。已实际执行的功能、模拟的通信/硬件行为、尚未运行的 ROS 2 示例在 `case/README.md` 明确区分。
- 案例未覆盖真实 DDS 网络、六轴机械臂、三维碰撞与力控、真实传感器噪声与硬件延迟。
- 论文题名、作者、发表年份与出版入口经 Crossref/arXiv API 核实；论文正文内容、实验结果与第三方性能未复验。
- 来源登记表对未确认的许可仅记录入口并标注「未确认」。
- 发布、PR 审查与合并由人工处理。