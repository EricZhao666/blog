# Eric's Notebook | 技术知识与工程实验平台

面向机器人、控制理论、人工智能与工业自动化的个人技术博客。将技术文章、课程笔记、论文资料、工程项目与交互式计算实验整合在一个轻量、可持续维护的学习平台中。

**[进入博客](https://ericzhao666.github.io/blog/)** · [技术导航](https://ericzhao666.github.io/blog/#/tech) · [工程实验室](https://ericzhao666.github.io/blog/#/lab) · [知识中心](https://ericzhao666.github.io/blog/#/knowledge) · [知识图谱](https://ericzhao666.github.io/blog/#/graph) · [项目展示](https://ericzhao666.github.io/blog/#/projects)

[![Tests](https://github.com/EricZhao666/blog/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/EricZhao666/blog/actions/workflows/tests.yml) [![Content gate](https://github.com/EricZhao666/blog/actions/workflows/content-gate.yml/badge.svg?branch=main)](https://github.com/EricZhao666/blog/actions/workflows/content-gate.yml)

## 01 · 内容与知识学习

| 功能 | 说明 |
| --- | --- |
| [技术文章](https://ericzhao666.github.io/blog/) | 机器人、具身智能、机器学习、控制与智能制造的技术笔记及研究记录 |
| [技术导航](https://ericzhao666.github.io/blog/#/tech) | R1–R6 六个机器人技术系列、技术全景、论文与案例入口，以及三条系统化学习路线 |
| [课程与笔记](https://ericzhao666.github.io/blog/#/courses) | 课程目录、学科笔记及独立静态课程页面 |
| [论文与学习资料](https://ericzhao666.github.io/blog/#/papers) | 论文、课件与相关技术学习资源 |
| [代码与文件库](https://ericzhao666.github.io/blog/#/code) | 工程代码、脚本和项目文件索引 |
| [工程项目](https://ericzhao666.github.io/blog/#/projects) | 机器人视觉抓取、SLAM、缺陷检测、数字孪生等项目展示 |
| 全文搜索与内容导航 | 关键词检索、分类、标签、归档、相关阅读及跨内容类型推荐 |
| [知识中心](https://ericzhao666.github.io/blog/#/knowledge) | 收藏、待读、阅读历史、阅读进度、分类、批量管理与 JSON 导入导出 |
| [知识图谱](https://ericzhao666.github.io/blog/#/graph) | 内容节点、显式引用、系列关联、反向链接及推断关系 |
| 学习统计与个性化首页 | 继续阅读、学习记录与统计、个人内容入口 |

### 内容规模

截至 **2026 年 12 月 10 日（M3A 技术导航快照）**：

| 文章 | 课程 | 静态笔记页 | 论文 | 学习资料 | 代码库 | 工程项目 | 工程实验 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 90 | 45 | 15 | 212 | 74 | 6 | 6 | 9 |

代码库索引覆盖 7,799 个文件，知识图谱包含 447 个节点。技术导航覆盖 R1–R6 六个核心系列（68 篇文章）与 3 条学习路线；交付记录见 [M3A 报告](docs/maintenance/M3A_TECH_NAVIGATION_REPORT.md)。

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

- **轻量前端**：原生 JavaScript、HTML、CSS，采用 SPA 与预渲染静态笔记页，无需后端服务。
- **本地知识管理**：IndexedDB 持久化、跨标签同步、JSON 导入导出；存储不可用时明确降级至非持久化内存状态。
- **内容关联**：显式内链、同系列、标签及跨类型推荐，知识图谱区分显式关系和推断关系。
- **交互工程计算**：数学模块与界面分离，支持独立数值验证、边界检测及可视化。
- **响应式与离线访问**：深浅主题、移动端布局、按需加载、Service Worker 缓存与版本升级；已缓存页面支持离线访问。
- **持续质量保障**：Python 内容一致性门禁、JavaScript 数学和单元测试、Playwright 浏览器测试及 GitHub Actions。

Batch 9 最终发布时，**96 套正式回归全部通过**，完成 Chromium、Firefox、WebKit 验证及线上冒烟验收。M3A 技术导航加入后，正式回归为 **104 套**（新增 `tech-navigation` 专项，M3A-R 后 75 项断言）。网站通过 GitHub Pages 发布。

## 04 · 仓库结构

```text
blog/
├── README.md          # 博客介绍与快速入口
├── index.html         # SPA 入口
├── js/                # 站点功能、数据索引、数学与交互模块
├── css/               # 响应式样式与主题
├── data/              # 正文 Markdown、搜索与内容关联索引
├── notes/             # 静态课程笔记
├── icons/             # 站点图标
├── vendor/            # 本地前端依赖
├── scripts/           # 内容构建、导入、检查与测试运行器
├── tests/             # 数学、单元、浏览器及性能测试
├── docs/              # 架构、规范、实验数学与历史研发资料
└── sw.js              # 离线缓存与版本管理
```

## 05 · 开发与文档

从仓库根目录运行（需要 Node.js、Python 及 Playwright 浏览器环境）：

```bash
npm ci
npx playwright install chromium firefox webkit
python scripts/build_content.py --check
python scripts/run_tests.py --workers 1
```

系统依赖、文章发布流程及维护契约请参见：

- [文档中心](docs/README.md)
- [架构与维护指南](docs/maintenance/BLOG_ARCHITECTURE_AND_MAINTENANCE.md)
- [完整开发指南（原 README）](docs/maintenance/DEVELOPMENT_GUIDE.md)
- [实验室数学说明](docs/labs/)
- [Batch 9 最终验收报告](docs/batches/batch-9/BATCH9_FINAL_REPORT.md)
- [线上发布验收记录](docs/batches/batch-9/BATCH9_RELEASE_SMOKE_REPORT.md)

## 项目状态

Batch 9 已于 2026 年 12 月 1 日正式结项（`B9_CLOSED`），项目进入稳定维护与持续内容积累阶段。

**[访问 Eric's Notebook](https://ericzhao666.github.io/blog/)**
