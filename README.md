# Eric's Notebook | 技术知识与工程实验平台

面向机器人、控制理论、人工智能与工业自动化的个人技术博客。将技术文章、课程笔记、论文资料、工程项目与交互式计算实验整合在一个轻量、可持续维护的学习平台中。

**[进入博客](https://ericzhao666.github.io/blog/)** · [技术导航](https://ericzhao666.github.io/blog/#/tech) · [工程实验室](https://ericzhao666.github.io/blog/#/lab) · [知识中心](https://ericzhao666.github.io/blog/#/knowledge) · [知识图谱](https://ericzhao666.github.io/blog/#/graph) · [项目展示](https://ericzhao666.github.io/blog/#/projects)

[![Tests](https://github.com/EricZhao666/blog/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/EricZhao666/blog/actions/workflows/tests.yml) [![Content gate](https://github.com/EricZhao666/blog/actions/workflows/content-gate.yml/badge.svg?branch=main)](https://github.com/EricZhao666/blog/actions/workflows/content-gate.yml)

## 01 · 内容与知识学习

| 功能 | 说明 |
| --- | --- |
| [技术文章](https://ericzhao666.github.io/blog/) | 机器人、具身智能、机器学习、控制与智能制造的技术笔记及研究记录 |
| [技术导航](https://ericzhao666.github.io/blog/#/tech) | R1–R11 十一个机器人与工业自动化技术系列、技术全景、论文与案例入口，以及三条系统化学习路线 |
| [课程与笔记](https://ericzhao666.github.io/blog/#/courses) | 45 门课程目录、学科笔记、14 篇静态课程笔记及独立静态课程页面 |
| [论文与学习资料](https://ericzhao666.github.io/blog/#/papers) | 362 篇论文、74 份课件与相关技术学习资源 |
| [代码与文件库](https://ericzhao666.github.io/blog/#/code) | 工程代码、脚本和项目文件索引 |
| [工程项目](https://ericzhao666.github.io/blog/#/projects) | 机器人视觉抓取、SLAM、缺陷检测、数字孪生等项目展示 |
| 全文搜索与内容导航 | 关键词检索、分类、标签、归档、相关阅读及跨内容类型推荐；保留 58 条冻结搜索评测及 R7/R8/R9/R10/R11 各 12 条领域评测 |
| [知识中心](https://ericzhao666.github.io/blog/#/knowledge) | 收藏、待读、阅读历史、阅读进度、分类、批量管理与 JSON 导入导出 |
| [知识图谱](https://ericzhao666.github.io/blog/#/graph) | 内容节点、显式引用、系列关联、反向链接及推断关系 |
| 学习统计与个性化首页 | 继续阅读、学习记录与统计、个人内容入口 |

### 内容规模

当前内容基线（**2026-12-25，Content-R11 扩展后**）：

| 文章 | 论文 | 静态文章页 | 课程 | 学习资料 | 工程实验 | 图谱节点 | sitemap |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 150 | 362 | 150 | 45 | 74 | 9 | 657 | 167 |

另含 14 篇静态课程笔记、6 个工程项目与代码/文件库入口。知识图谱包含 657 个节点（1,351 条显式边、710 条系列关联边、147 个历史孤立节点）。技术导航覆盖 R1–R11 十一个核心系列与 3 条学习路线。上述统计由 `python scripts/check_readme_stats.py --check` 对照内容清单自动校验，避免内容批次升级后 README 与机器基线漂移。

## 02 · 九大交互式工程实验室

在浏览器中调整参数、执行计算、观察图表与交互结果，理解工程模型及算法的实际行为。

| 实验室 | 核心内容 |
| --- | --- |
| [二连杆机器人运动学](https://ericzhao666.github.io/blog/#/lab/robot-2r) | 正逆运动学、肘上/肘下解、工作空间与不可达目标 |
| [PID 控制系统](https://ericzhao666.github.io/blog/#/lab/pid-control) | 阶跃响应、P/PI/PID 对比、输出饱和及抗积分饱和 |
| [OEE 生产效率分析](https://ericzhao666.github.io/blog/#/lab/oee-analysis) | 可用率、性能率、质量率、时间损失分解与改善情景 |
| [SPC 统计过程控制](https://ericzhao666.github.io/blog/#/lab/spc-analysis) | I-MR 控制图、Cp/Cpk、Pp/Ppk、异常规则与冻结基线 |
| [卡尔曼滤波与传感器融合](https://ericzhao666.github.io/blog/#/lab/kalman-filter) | 状态估计、预测更新、创新门控与缺失观测 |
| [A* / Dijkstra 路径规划](https://ericzhao666.github.io/blog/#/lab/path-planning) | 加权栅格、四/八邻域、路径代价与搜索过程回放 |
| [梯形与七段 S 曲线](https://ericzhao666.github.io/blog/#/lab/motion-profile) | 单轴运动规划、速度与加速度约束、jerk、阶段边界 |
| [AGV/RGV 动态调度](https://ericzhao666.github.io/blog/#/lab/agv-scheduling) | 离散事件仿真、三种调度策略、有限载具池与资源互斥 |
| [手眼标定与三维坐标变换](https://ericzhao666.github.io/blog/#/lab/hand-eye-calibration) | SE(3)、AX=XB、Eye-in-Hand / Eye-to-Hand、可观测性与退化检测 |

> 实验使用合成教学数据，旨在解释数学与工程原理，不代表真实设备控制、现场标定或工厂生产验证。AGV/RGV 实验不包含物理车辆防碰撞控制；部分恰好 180° 的手眼标定相对运动会明确拒绝求解。

## 03 · 技术特点与工程质量

- **轻量前端**：原生 JavaScript、HTML、CSS，采用 SPA 与预渲染静态文章页，无需后端服务；首屏 JS 609,151 B / 预算 640,000 B（余量 30,849 B），编辑器模块 `js/editor.js`、数学公式渲染模块与路由模块按需加载。
- **本地知识管理**：IndexedDB 持久化、跨标签同步、JSON 导入导出；存储不可用时明确降级至非持久化内存状态。
- **内容关联**：显式内链、同系列、标签及跨类型推荐，知识图谱区分显式关系和推断关系。
- **交互工程计算**：数学模块与界面分离，支持独立数值验证、边界检测及可视化。
- **响应式与离线访问**：深浅主题、移动端布局、按需加载、Service Worker 缓存与版本升级；版本更新采用“新 SW 立即激活 + 旧客户端资源隔离 + 用户确认后受控刷新”，离线兜底首页按注册 scope 解析，兼容项目子路径与根目录部署。
- **安全路由与外部链接**：所有路由参数经统一 `safeDecodeURIComponent` 解码，非法编码进入受控未找到页面；动态外部链接统一经 `safeExternalUrl` 校验，仅允许 HTTP/HTTPS，不安全协议降级为普通文本。
- **持续质量保障**：Python 内容一致性门禁、JavaScript 数学和单元测试、Playwright 真实浏览器测试（Chromium、Firefox、WebKit）及 GitHub Actions；当前 **120 套正式回归**（M5A 新增第 113 套 `runtime-reliability`，M5B 新增第 114 套 `csp-security`，M5B-R3 新增第 115 套 `version-handoff`，M5C 新增第 116 套 `publishing-boundary`，G5 新增第 117 套 `g3-quality-regression`，Governance-Q1 新增第 118 套 `governance-freeze-contracts`，Math-Q1 新增第 119 套 `math-markdown` 与第 120 套 `math-rendering`，四分片机制保持不变）。

> 历史阶段记录：Batch 9 结项时 96 套回归、M3A 后 104 套、Content-R9 时 112 套、G5/R11 时 117 套、Governance-Q1 时 118 套均保留在对应历史报告与证据目录中；当前门禁以 120 套为准。

## 04 · 仓库结构

```text
blog/
├── README.md          # 博客介绍与快速入口
├── index.html         # SPA 入口
├── js/                # 站点功能、数据索引、数学与交互模块
├── css/               # 响应式样式与主题
├── data/              # 正文 Markdown、搜索与内容关联索引
├── posts/             # 预渲染静态文章页
├── notes/             # 静态课程笔记
├── icons/             # 站点图标
├── vendor/            # 本地前端依赖
├── scripts/           # 内容构建、导入、检查与测试运行器
├── tests/             # 数学、单元、浏览器及性能测试
├── docs/              # 架构、规范、实验数学与历史研发资料
└── sw.js              # 离线缓存、版本管理与旧客户端隔离
```

## 05 · 开发与文档

从仓库根目录运行（需要 Node.js、Python 及 Playwright 浏览器环境）：

```bash
npm ci
npx playwright install chromium firefox webkit
python scripts/build_content.py --check
python scripts/check_readme_stats.py --check
python scripts/run_tests.py --workers 1
```

系统依赖、文章发布流程及维护契约请参见：

- [文档中心](docs/README.md)
- [长期维护指南](docs/maintenance/MAINTENANCE_GUIDE.md)
- [M5A 运行可靠性、Service Worker 版本一致性与路由安全加固报告](docs/maintenance/M5A_RUNTIME_RELIABILITY_REPORT.md)
- [Content-R9 内容扩展报告](docs/content/robotics-r9/CONTENT_R9_REPORT.md)
- [完整开发指南（原 README）](docs/maintenance/DEVELOPMENT_GUIDE.md)
- [实验室数学说明](docs/labs/)
- [历史架构文档（Batch 9 快照，仅追溯）](docs/maintenance/BLOG_ARCHITECTURE_AND_MAINTENANCE.md)

## 项目状态

Batch 9 已于 2026 年 12 月 1 日结项（`B9_CLOSED`）；Content-R1 至 Content-R9 内容扩展已合并，当前进入 M5A 运行可靠性加固后的稳定维护阶段。M5B–M5E 待处理事项见长期维护指南。

**[访问 Eric's Notebook](https://ericzhao666.github.io/blog/)**
