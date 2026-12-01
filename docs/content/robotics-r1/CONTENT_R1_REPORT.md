# Content-R1 交付报告：机器人、VLA、SLAM 与具身智能知识体系建设

- **执行日期**：2026-12-01
- **基线提交**：`51b712b`（`main`，含 PR #48）
- **工作分支**：`content/r1-robotics-embodied-ai`
- **交付状态**：`CONTENT_R1R2_PR_READY`（含 Content-R1-R2 CI 修复与长期内容维护契约收尾）

---

## 1. 实际内容规模对比（基线 → 本轮交付）

| 内容类型 | 基线规模（PR #48） | 本轮增量 | 交付规模 | 核实来源 |
| --- | ---: | ---: | ---: | --- |
| 技术文章 | 18 | +12（另修订 8 篇 + R1-R 修订 4 篇） | **30**（154,475 字符） | `build_content.py --check` / `js/data.js` |
| 论文条目 | 32 | +30（`pub-*` 公开源） | **62**（32 Zotero + 30 公开） | `public_papers.py --check` / `js/papers.js` |
| 学习资料 | 74 | 0（完整保留） | **74**（`lm-000001`–`lm-000074`） | `test22_registry_consistency.py` |
| 课程 / 静态笔记页 | 45 / 15 | 0 | **45 / 15** | `js/courses.js` / `notes/` |
| 代码库 / 示例工程 / 实验室 | 6 / 6 / 9 | 0 | **6 / 6 / 9** | `js/codefiles.js` / `js/projects.js` / `js/app.js` |
| 知识图谱节点 / 显式边 / 系列边 | 195 / 6 / 4 | +42 / +213 / +46 | **237 / 219 / 50** | `data/content-links.json` (`unresolved=0`, `invalidWikilinks=0`) |

---

## 2. 六层知识结构与新增 12 篇技术文章

以 `robotics-embodied-ai-panorama` 为主导航入口，复用既有 `series`（新增 `机器人与具身智能系列` 1–8 篇；延续 `SLAM 技术系列` 4–7 篇）与既有 `tags`（`机器人`、`具身智能`、`VLA`、`SLAM`、`机械臂`、`深度学习`、`机器学习`、`强化学习`、`运动控制`、`智能制造`、`技术笔记`，未破坏原 16 个标签排序），覆盖 A–F 六层体系：

| 编号 | 文章 ID | 标题 | 系列与序号 | 层级定位 | 正文规模（字符） |
| --- | --- | --- | --- | --- | ---: |
| R01 | `robotics-embodied-ai-panorama` | 机器人技术全景：从传统控制到具身智能 | 机器人与具身智能系列 #1 | A–F 总导航 & 27 项资源目录 | 13,310 |
| R02 | `vla-evolution-rt1-to-pi07` | VLA模型技术演进：从RT-1到π₀.₇ | 机器人与具身智能系列 #2 | B 认知与任务决策 | 8,648 |
| R03 | `action-generation-act-diffusion-flow` | ACT、Diffusion Policy与Flow Matching动作生成原理 | 机器人与具身智能系列 #3 | C 技能及动作生成 | 6,725 |
| R04 | `vla-architecture-vision-llm-action-head` | VLA架构解析：视觉编码器、语言骨干与Action Head | 机器人与具身智能系列 #4 | B/C 模型架构 | 6,494 |
| R05 | `robot-training-data-oxe-droid-lerobot` | 机器人训练数据体系：Open X-Embodiment、DROID与LeRobot | 机器人与具身智能系列 #5 | E 数据、训练及评测 | 6,412 |
| R06 | `evaluating-vla-benchmarks-generalization-real-robot` | 如何正确评价VLA：Benchmark、泛化与真实机器人验证 | 机器人与具身智能系列 #6 | E 数据、训练及评测 | 5,637 |
| R07 | `world-models-and-world-action-models` | World Model、World-Action Model与具身智能 | 机器人与具身智能系列 #7 | B 前沿决策与记忆 | 5,972 |
| R08 | `orb-slam3-vins-mono-visual-inertial` | ORB-SLAM3、VINS-Mono与视觉惯性定位 | SLAM 技术系列 #4 | A 感知与空间理解 | 5,924 |
| R09 | `fast-lio2-vs-lio-sam-math-architecture` | FAST-LIO2与LIO-SAM的数学及系统架构对比 | SLAM 技术系列 #5 | A 感知与空间理解 | 5,367 |
| R10 | `lvi-sam-and-fast-livo2-tightly-coupled` | LVI-SAM与FAST-LIVO2：多传感器紧耦合 | SLAM 技术系列 #6 | A 感知与空间理解 | 5,762 |
| R11 | `droid-slam-to-vggt-slam-learned-3d` | 从DROID-SLAM到VGGT-SLAM：学习型三维空间感知 | SLAM 技术系列 #7 | A 感知与空间理解 | 6,144 |
| R12 | `visual-grasping-graspnet-anygrasp-hand-eye` | 从视觉感知到机械臂抓取：GraspNet、AnyGrasp与手眼标定 | 机器人与具身智能系列 #8 | C/D 视觉抓取与标定 | 6,892 |

所有 12 篇文章均经 `scripts/import_post.py --apply` 导入，未手工修改任何派生构建产物。站内数学表达式统一采用站点已兼容的 Unicode 符号与代码块形式，未引入新的前端数学渲染框架；所有未运行代码均显式标注为概念示例/伪代码。

---

## 3. 论文库扩充与持久化契约专项说明

### 3.1 数据源核实与可用性判断

本机环境检测显示 `D:/zotero/zotero.sqlite` 与 `E:/杂项/个人资料/学习` 均不存在（`False`），无法直接读写本地 Zotero 数据库。为避免随意分配 `paper-75` 等冲突 ID 或在未来重扫 Zotero 时被覆盖，本轮落地了一套**独立公开文献源 + 可重复合并构建机制**，并同步交付可导入 Zotero 的 BibTeX 文件：

- 公开文献源权威文件：`data/papers/public-papers.json`（30 篇，检索核实日期 `2026-12-01`，包含 24 篇初始候选及 AnyGrasp、GR00T N1、π*₀.₆、DreamZero、EgoScale、MemoryVLA 共 6 篇 2025–2026 前沿论文）。
- 可导入 BibTeX：[robotics_r1_papers.bib](robotics_r1_papers.bib)（30 条）。
- 合并与校验脚本：`scripts/public_papers.py`（支持 `--check`、`--dry-run`、`--sync`、`--export-bib`），并已最小化接入 `scripts/scan_papers.py`。

### 3.2 ID 命名、去重、深链接与迁移兼容风险

1. **ID 命名隔离**：现有 Zotero 论文保留 `paper-<itemID>`（32 篇完整不动），学习资料保留 `lm-000001`–`lm-000074`（74 条完整不动）；公开增补文献使用独立前缀 `pub-<slug>`（匹配 `^pub-[a-z0-9][a-z0-9-]*$`），永不占用 `paper-N` 或 `lm-N` 号段。
2. **去重优先级与稳定 ID 契约（Content-R1-R 修订）**：`scripts/public_papers.py::merge_papers()` 对标准化 `arXiv ID`（限定 `arxiv.org` 路径/`arXiv:` 前缀与显式 `arxivId` 字段，避免误识别普通 URL/DOI 数字）、`DOI`、`IEEE 文档号` 与标准化标题建索引，并依据 `published_ids` 锁定已发布条目。已有 `paper-74`（OpenVLA）、`paper-38`（FAST-LIO2）、`paper-41`（ORB-SLAM）、`paper-42`（VINS-Mono）保留原 ID；已发布 `pub-*`（如 `pub-rt1-2022`）在未来被导入 Zotero 产生新 `paper-999` 时仍保留原 `pub-*` ID，不被覆盖；若两个冲突 ID 此前均已正式发布，则抛出 `PublicPapersError` 安全拒绝。
3. **生成器统一与零破坏保护**：`scripts/scan_papers.py` 与 `scripts/public_papers.py` 统一复用 `render_papers_js()`，确保两者输出结构与文件头完全一致（`scan_papers.py` 执行后 `public_papers.py --check` 直接通过）。当现有 `js/papers.js` 已含 `pub-*` 条目时，若 `public-papers.json` 缺失/损坏或传入 `--no-public-papers`，`scan_papers.py` 直接中止并拒绝覆盖写入。
4. **知识图谱与深链接**：`scripts/content_links.py` 直接读取 `js/papers.js`，为 30 篇新论文生成 `paper:pub-*` 节点；站内深链接 `#/papers?kind=paper&target=pub-...` 经 `papers-deeplink`（63/63）与 `content-links` 验证可精确解析。
5. **迁移兼容说明**：`tests/test22_registry_consistency.py` 通过合成 Zotero fixture（不接触真实文献库）端到端验证了批量导入 `robotics_r1_papers.bib` 后 30 个 `pub-*` ID 与 `paper-74` 全部稳定保留、非重复 Zotero 新增正常入库、资料 ID `lm-*` 不变。

---

## 4. 开源技术资源与 2026 前沿研究核实

- **开源技术资源（27 项）**：全部汇总于 R01 `robotics-embodied-ai-panorama` 第四章及 `CONTENT_R1_SOURCE_REGISTER.csv`，涵盖 OpenVLA/OFT、openpi、LeRobot、Isaac GR00T、RDT-1B、Octo、Diffusion Policy、ACT/ALOHA、GraspNet/AnyGrasp、Open X-Embodiment、DROID、LIBERO、RoboCasa、CALVIN、ORB-SLAM3、FAST-LIO2、LIO-SAM、LVI-SAM、FAST-LIVO2、DROID-SLAM、MASt3R-SLAM、VGGT-SLAM、ROS 2、MoveIt 2、Nav2、Isaac Lab、MuJoCo。严格区分开源代码、开放权重、公开技术报告与非商用/受控许可，未将第三方项目加入作者个人 `js/projects.js`。
- **2026 前沿研究核实（检索日期 2026-12-01）**：
  - Physical Intelligence `π₀.₇`（`arXiv:2604.15483`, 2026-04）与 `π*₀.₆ / RECAP`（`arXiv:2511.14759`, 2025-11），明确标注目前开放源码与权重集中于 `openpi` 中的 `π₀ / π₀-FAST / π₀.₅`，`π₀.₇` 尚未作为开放权重放入 `openpi`。
  - NVIDIA `Isaac GR00T N1`（`arXiv:2503.14734`）→ `GR00T N1.7`（~3B, Cosmos-Reason2-2B + Flow Matching DiT, 代码 Apache 2.0 / 权重 NVIDIA Open Model License）及 `DreamZero` WAM（`arXiv:2602.15922`, 2026-02）与 `EgoScale` 人类第一视角视频缩放研究（`arXiv:2602.16710`, 2026-02）。
  - VLA 长短期记忆 `MemoryVLA`（`arXiv:2508.19236`, ICLR 2026）与学习型三维感知 `VGGT-SLAM 2.0`（`arXiv:2601.19887`, 2026-01）。

---

## 5. 已有 8 篇文章最小修订汇总

全部通过 `scripts/import_post.py --mode update --apply` 保留原 ID 更新：

1. `vla-model-intro`：修正 RT-1 架构描述（从误写的 `ViT + Tokenizer` 更正为 **FiLM-conditioned EfficientNet-B3 + TokenLearner + Decoder-only Transformer**，约 35M 参数、11 维动作 256 桶、3 Hz 闭环）；更正 RT-2 动作维度描述（1 维终止标志 + 6-DoF 末端增量 + 1 维夹爪开合，共 8 维；补充 55B 1–3 Hz / 5B ~5 Hz 口径与闭源范围）；补充 OpenVLA 性能来源（`arXiv:2406.09246` BridgeData V2 70.6% vs RT-2-X 50.6%，RTX 4090 `bfloat16` ~6 Hz）及代码 MIT / 权重 Llama-2 社区协议；追加延伸阅读。
2. `embodied-ai-notes`：保留原文，追加全景、VLA 演进、World-Action Model 与 Sim-to-Real 链接。
3. `vla-industrial-challenges`：补充早期 RT-2 1–3 Hz 来源与新一代并行/流匹配方法边界（强调仍不可替代安全控制器/PLC），追加延伸阅读。
4. `slam-overview-filtering-to-graph`：追加 ORB-SLAM3/VINS-Mono、FAST-LIO2/LIO-SAM、LVI-SAM/FAST-LIVO2、学习型 3D SLAM 链接与卡尔曼实验室入口。
5. `visual-slam-frontend`：追加 VIO、学习型 3D SLAM 与系列导论互链。
6. `deep-learning-in-slam`：追加 2021–2026 学习型三维感知演进专题链接。
7. `robot-grasping-survey`：为 QT-Opt（580k 次抓取、96% 成功率）补齐原始论文来源（Kalashnikov et al., CoRL 2018, `arXiv:1806.10293`）及特定 bin-picking 协议说明，追加 6-DoF 抓取与手眼标定实验室链接。
8. `sim-to-real-gap`：追加六层全景、数据体系、评测方法及工业落地互链。

---

## 6. 知识图谱与 SW 变更

- **知识图谱（`data/content-links.json`）**：节点 `195 → 237`（含 30 篇新 `paper:pub-*` 与 12 篇新 `post:*`），显式引用边 `6 → 219`，系列边 `4 → 50`，孤立节点 `183 → 164`，`unresolved = 0`、`invalidWikilinks = 0`。
- **Service Worker（`sw.js`）**：因生产静态数据 `js/data.js`、`js/papers.js` 与 `data/content-links.json` 发生更新，按架构契约将 `CACHE_VERSION` 递增至 `2026-12-01-2`，并通过 `sw-consistency`（37/37）与 `sw-upgrade`（25/25）回归验证。
- **Content-R1-R 技术内容与文献元数据修订**：
  - **RT-2（`arXiv:2307.15818`）**：统一 `vla-evolution-rt1-to-pi07`、`vla-model-intro`、`vla-industrial-challenges` 与 `public-papers.json` 口径，明确覆盖 **PaLI-X 5B/55B** 与 **PaLM-E 12B**，并限定 `1–3 Hz`（55B）与 `~5 Hz`（5B）为论文多 TPU 云端部署条件下的推理速度；
  - **GraspNet-1Billion（`pub-graspnet-1b-2020`）**：保留稳定 ID 不变，区分 CVPR 2020 正式会议版（`10.1109/CVPR42600.2020.01146`, 2020-06-14）与早期 2019-12 `arXiv:1912.13470` 预印本（题为 *GraspNet: A Large-Scale Clustered and Densely Annotated Dataset for Object Grasping*），同步更新 `public-papers.json`、`visual-grasping-graspnet-anygrasp-hand-eye` 与 `CONTENT_R1_SOURCE_REGISTER.csv`；
  - **高风险数字核查**：`π₀.₇` 标注约 `5B` 参数量及尚未在 `openpi` 释放基础权重；`1–20` 小时真机微调数据建议明确限定为 `openpi` 单任务微调文档建议。
- **Content-R1-R2 CI 修复与长期维护契约收尾**：
  - `tests/test13.py`：将 `T29` 改为从权威源 `js/data.js` 与 `js/user-posts.js` 动态计算期望 RSS 条目数与 ID 集合（不再写死 18 条）；
  - `scripts/build_content.py` & `scripts/import_post.py`：抽出共享 `build_artifacts_synced()`，在 `--sync` 与导入更新时同步刷新 `manifest.source`（`posts`、`contentChars` 与规范化 `js/data.js` 哈希/字节数），同时在 `--check`/`--dry-run` 下兼容保留历史 `mode == 'extract'` 来源快照；并于 `tests/test23_content_build.py` 新增 `C25` 覆盖改正文、新增、删除、重复幂等与旧 `extract` 快照兼容；
  - `scripts/public_papers.py` & `scripts/scan_papers.py`：新增已发布 `pub-*`/`paper-*` ID 缺失前置校验（默认拒绝静默删除，显式 `--allow-remove-published` 才允许移除），并将 `scan_papers.py` 空库保护前置到合并公开论文之前（防止 Zotero 为空时仅凭公开论文通过空库保护）；
  - `tests/test22_registry_consistency.py`：更新 `C1`（保留稳定基线 ID 集合与权威源一致，不把 62 篇设为上限）、`C9`（隔离快照恢复，不依赖生产合并函数静默删除）、`C10/C10b`（新增部分删减、空 Zotero、遗漏 `paper-*` 拒绝与同 ID 元数据合法更新）与 `C11`（验证真实 `content-links.json` `nodes` 与 `explicit->paper:*` 引用非空且全解析，并以隔离 fixture 验证故意缺失目标必报错）；
  - `docs/maintenance/BLOG_ARCHITECTURE_AND_MAINTENANCE.md`：新增第 8 节「长期增补机器人/具身智能公开论文标准操作」。

---

## 7. 构建、定向测试与渲染验收

Content-R1-R2 修订后重新执行 `public_papers.py --check`、`build_content.py --check` 及 **13 套受影响定向回归测试（12 套 Python/JSDOM + `papers-deeplink` Chromium 浏览器测试）全部通过（PASS 13 / FAIL 0 / SKIP 0 / BLOCKED 0）**。详细逐套结果见 [CONTENT_R1_TEST_MATRIX.csv](CONTENT_R1_TEST_MATRIX.csv)。

> **说明**：完整 96 套回归交由最新 PR CI 执行，须全部通过后方可合并。

---

## 8. 已知限制与未完成项

- **未完成项**：无（12 篇技术文章、30 篇公开增补论文、27 项开源资源核实、8 篇旧文章修订、持久化方案与 BibTeX、定向测试及交付报告均已完成）。
- **已知限制**：
  1. 本机缺少 Zotero 个人库，本轮通过 `data/papers/public-papers.json` 集成公开文献并在 `scripts/scan_papers.py` 加入自动去重合并逻辑，实际本地重扫 Zotero 场景需后续在拥有 `zotero.sqlite` 的主机上运行确认；
  2. 若干 2026 前沿模型（如 `π₀.₇`、`π*₀.₆`）及商业受控工具（如 `AnyGrasp SDK`）受作者开源策略或非商用条款限制，仅作公开技术报告/非商用工具介绍，不宣称为可自由商用开源权重；
  3. 仅执行了 27 套定向相关回归与 12 篇文章实机浏览器抽查，其余 69 套非受影响实验室/编辑器/统计套件由 CI 执行完整 96 套回归门禁。
