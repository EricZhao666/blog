# Content-R2 交付报告：机器人感知、三维视觉与智能抓取知识体系建设

- **执行日期**：2026-12-02
- **基线提交**：`50864b7`（`main`，含已合并 PR #49）
- **线上确认**：`https://ericzhao666.github.io/blog/` 返回 `200 OK`，`sw.js` 为 `2026-12-01-2`，R1 导航文章 `robotics-embodied-ai-panorama` 与公开论文 `pub-rt1-2022` 均已在线可访问
- **工作分支**：`content/r2-robotics-perception-and-grasping`
- **实际耗时**：约 25 分钟（60 分钟预算内完成）
- **Token / 平台积分**：`UNKNOWN`
- **交付状态**：`CONTENT_R2R_PR_READY`（含 Content-R2-R 数学、MoveIt 2/IBVS、许可与文献日期修订）

---

## 1. 实际内容规模对比（R1 基线 → R2 交付）

| 内容类型 | R1 基线（`50864b7`） | 本轮增量 | R2 交付规模 | 核实来源 |
| --- | ---: | ---: | ---: | --- |
| 技术文章 | 30 | +12（另双向互链更新 9 篇；R2-R 修订 6 篇） | **42**（207,980 字符） | `build_content.py --check` / `js/data.js` |
| 论文条目 | 62（32 Zotero + 30 `pub-*`） | +30（`pub-*` 公开源） | **92**（32 Zotero + 60 `pub-*`） | `public_papers.py --check` / `js/papers.js` |
| 学习资料 | 74 | 0（完整保留） | **74**（`lm-000001`–`lm-000074`） | `test22_registry_consistency.py` |
| 课程 / 静态笔记页 | 45 / 15 | 0 | **45 / 15** | `js/courses.js` / `notes/` |
| 代码库 / 示例工程 / 实验室 | 6 / 6 / 9 | 0 | **6 / 6 / 9** | `js/codefiles.js` / `js/projects.js` / `js/app.js` |
| 知识图谱节点 / 显式边 / 系列边 | 237 / 219 / 50 | +42 / +111 / +66 | **279 / 330 / 116** | `data/content-links.json` (`unresolved=0`, `invalidWikilinks=0`) |
| Service Worker 版本 | `2026-12-01-2` | 递增至 `2026-12-02-2` | **`2026-12-02-2`** | `sw.js` (`sw-consistency` 37/37, `sw-upgrade` 25/25) |

---

## 2. 新增 12 篇技术文章（机器人视觉与操作系列）

全部通过 `scripts/import_post.py --mode add --apply` 正式导入，保留原有 30 篇文章 ID 与正文，并为 9 篇既有文章补充双向阅读互链：

| 编号 | 文章 ID | 标题 | 系列序号 | 核心主题 |
| :---: | --- | --- | :---: | --- |
| R2-01 | `robot-perception-manipulation-panorama` | 机器人视觉感知系统全景：从图像到物理动作 | #1 | 五层感知-抓取-控制链路、模块化 vs VLA、28 项开源资源 |
| R2-02 | `camera-model-calibration-geometry` | 相机模型、畸变与标定的数学原理 | #2 | 针孔投影、`K`、径向/切向畸变、张正友标定、PnP、RGB-D 对齐、相机 vs 手眼 |
| R2-03 | `object-detection-yolo-to-grounding-dino` | 从YOLO到Grounding DINO：目标检测与开放词汇识别 | #3 | Anchor-free YOLO、DETR 二分匹配、Grounding DINO、mAP 口径 |
| R2-04 | `segment-anything-sam-to-sam3` | 从SAM到SAM 3：提示分割、视频跟踪与概念感知 | #4 | SAM/SAM 2/SAM 3 架构对比、Grounded SAM、掩膜点云裁剪与透明误差 |
| R2-05 | `depth-anything-metric-depth-estimation` | Depth Anything与度量深度估计：从二维图像恢复空间距离 | #5 | 双目/结构光/ToF/单目、相对 vs 度量深度、DA V1/V2/3、UniDepth |
| R2-06 | `rgbd-pointcloud-open3d-processing` | RGB-D点云处理与Open3D：从深度图到三维几何分析 | #6 | 反投影误差传播、SOR/RANSAC、PCA 180°/退化歧义、Point-to-Plane ICP |
| R2-07 | `3d-reconstruction-dust3r-mast3r-vggt` | 从传统三维重建到VGGT：视觉几何基础模型 | #7 | SfM/MVS 到 DUSt3R/MASt3R/VGGT/DA3、表达对比、`Sim(3)/SE(3)/SL(4)` |
| R2-08 | `object-6d-pose-estimation-foundationpose` | 六自由度物体位姿估计：从PnP到FoundationPose | #8 | `SE(3)` 位姿、MegaPose、FoundationPose、对称多解、ADD/ADD-S 与 BOP |
| R2-09 | `planar-grasp-detection-ggcnn-grconvnet` | 平面机器人抓取检测：GG-CNN与GR-ConvNet | #9 | 4-DoF 抓取矩形、`(cos 2θ, sin 2θ)`、Cornell/Jacquard、与本地 GRCNN 区分 |
| R2-10 | `6d-grasp-detection-contact-graspnet-anygrasp` | 六自由度机器人抓取：Contact-GraspNet、GraspNet与AnyGrasp | #10 | Contact-GraspNet/GraspNet/AnyGrasp、碰撞/可达性过滤、4-DoF vs 6-DoF |
| R2-11 | `open-vocabulary-robotic-manipulation` | 开放词汇机器人操作：从视觉语言感知到任务级抓取 | #11 | CLIPort、VoxPoser、OK-Robot、AnyPart/FP3、语言定位与安全执行边界 |
| R2-12 | `robot-visual-grasping-ur5-system-design` | 视觉抓取系统工程实践：UR5、固定相机与闭环执行 | #12 | Eye-to-Hand `T_base_grasp` 链路、MoveIt 2、IBVS/PBVS、误差预算与安全边界 |

---

## 3. 论文库扩充与稳定 ID 保护

- **新增 30 篇公开论文**（`data/papers/public-papers.json` 由 30 增至 **60** 篇 `pub-*`，总计 **92** 篇），包括 26 篇初始候选及 4 篇代表性研究（Chaumette & Hutchinson 2006 视觉伺服、ClearGrasp、Grounded SAM、FP3）。
- **原有 62 篇论文身份零变更**：`paper-1`–`paper-74`（32 篇 Zotero）与 R1 的 30 篇 `pub-*` 全部保留原 ID，未触碰真实 Zotero 数据库，未使用 `--allow-remove-published`。
- **独立新增 BibTeX**：[robotics_r2_papers.bib](robotics_r2_papers.bib) 仅包含本轮新增的 30 条 R2 论文，已明确标注非累计子集。

---

## 4. 数学准确性与代码区分核查

- **A–H 专项核查全部完成**：像素反投影去畸变前提、双目 `Z = fB/d` 单位与 `d → 0` 保护、Eye-to-Hand `T_base_grasp = T_base_camera · T_camera_grasp` 与 `T_base_tcp = T_base_grasp · T_grasp_tcp` 矩阵顺序、PCA 180° 符号与 `λ1 ≈ λ2` 退化歧义、2D/6D 抓取评分与物理成功率区分、`Sim(3)/SE(3)/SL(4)` 尺度区分、物体对称多解与 ADD-S/BOP 口径、IBVS vs PBVS 局部收敛限制。
- **已实际执行的最小示例**：R2-06 的像素反投影（`X=0.0433 m`, `dX_u=1.62 mm`, `dX_Z=0.33 mm`）与合成 2D PCA（`major_angle=30.00°`, `λ1=0.005000`, `λ2=0.000600`）、R2-09 的一般宽度公式合成验证（`fx=fy=600` 与 `fx=600, fy=450` 各角度、`0.066667 m` 端点深度差三维距离、无效深度与退化向量拒绝）以及 R2-12 的 Eye-to-Hand 齐次变换算例（`p_base_grasp=(0.54, 0.05, 0.38)`, `p_base_tcp=(0.54, 0.05, 0.54)`）均经本地 Python 脚本实际计算验证；未运行模板均已显式标注为伪代码或概念示例。
- **Content-R2-R 补充核查修订**：
  - **R2-09**：补充一般宽度公式 `width_m = Z · width_px · sqrt(cos(θ)²/fx² + sin(θ)²/fy²)` 及适用前提（去畸变、局部等深度、闭合方向像素长度）、裁剪缩放还原、端点深度差异时的 3D 距离、图像角 `θ` 到相机/基座姿态转换及完整校验伪代码；
  - **R2-12**：明确经典 IBVS `v_c` 为相机运动控制律，Eye-to-Hand 固定相机下需追踪末端/夹爪特征并通过机器人运动学雅可比与手眼变换映射关节速度；核对 MoveIt 2 `MoveGroupInterface::computeCartesianPath`（不自动保证恒速，需检查 `fraction`、时间参数化、碰撞与关节限位）；明确 `0.5 px / 2 mm / 0.5° / 3–5 mm` 为教学设计示例，抓取成功判定需结合几何、尺寸、力/电流与视觉确认；
  - **许可与文献元数据**：核对 `graspnet/graspnet-baseline/LICENSE` 与 `graspnetAPI/LICENSE`，分别标注 `graspnetAPI`（MIT）、`graspnet-baseline`（上海交大学术/非营利非商用软件许可）与数据集/权重非商用条款；统一 `pub-fp3-2025` 提交日期为 `2025-03-11`（UTC），统一 R2 资源清单为 **28** 项。

---

## 5. 测试基础设施适配与页面验收

- **图谱展示裁剪断言适配**：因 R2 真实边达到 `330 explicit + 116 series = 446 > 300`，而 `js/knowledge-graph.js::capEdges()` 按设计永不隐藏真实关系、仅截断推断边，因此同步更新 `tests/test60_knowledge_graph.js`（`G24`）与 `tests/browser/graph-experience.spec.js`（`R1.5`）以验证 `Math.max(300, realCount)` 真实契约，未改动生产算法，未降低验证标准。
- **Chromium 实机抽查（12 篇全覆盖 + 移动端 390px）**：全部 12 篇新文章桌面端加载正常、0 `pageerror`、0 未解析 WikiLink、0 原始 `$$` 泄漏、`overflow=false`；R2-01/R2-06/R2-12 移动端 `390×844` 均 `scrollWidth=390` 无横向溢出。
- **定向回归**：详见证据矩阵 [CONTENT_R2_TEST_MATRIX.csv](CONTENT_R2_TEST_MATRIX.csv)。完整 96 套回归交由 PR CI 执行。

---

## 6. 已知限制与未完成项

- **未完成项**：无（12 篇技术文章、30 篇公开论文、28 项开源资源/数据集核实、9 篇互链更新、R2-R 修订、构建门禁、定向回归与交付归档均已完成）。
- **已知限制**：
  1. 本机未运行真实 UR5 或安装 Open3D 运行环境，Open3D 示例与 UR5 系统算例分别为概念模板与合成算例；
  2. 部分 2025–2026 前沿或商业受控资源（如 FoundationPose、Contact-GraspNet、DUSt3R/MASt3R、UniDepth、Jacquard）受非商用条款限制，Cornell 数据集无正式开源许可证文本（标注为 `UNKNOWN`）。
