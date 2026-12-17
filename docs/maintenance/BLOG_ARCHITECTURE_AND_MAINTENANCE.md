# Eric's Notebook 博客架构与维护指南

> **历史快照说明（M4C 2026-12-17）**：本文为历史阶段维护文档，其中测试套件数量（104 套）等数字为当时快照，不代表当前基线。**当前有效契约与统一维护入口请以 [MAINTENANCE_GUIDE.md](MAINTENANCE_GUIDE.md) 与 [M4C_GOVERNANCE_REPORT.md](M4C_GOVERNANCE_REPORT.md) 为准**；本文保留作历史参考，不删除原文。

> 本指南基于当前仓库实际源码（基线 `9859b7e`，PR #59 合并后 + M3A 技术导航）编写，面向后续维护与开发。

---

## 1. 仓库结构

| 目录 / 文件 | 用途 |
| --- | --- |
| [index.html](../../index.html) | 单页应用（SPA）入口外壳 |
| [css/style.css](../../css/style.css) | 全站样式（浅色/深色主题、响应式断点 `390px`/`768px`/`1440px`、实验室与图谱样式） |
| [js/app.js](../../js/app.js) | 核心路由器（hash 路由）、视图渲染、按需脚本加载器、知识管理 UI 挂载 |
| [js/data.js](../../js/data.js)、[data/posts/](../../data/posts/) | 文章元数据与按需加载的正文 Markdown（由 `scripts/split_posts.py` / `scripts/build_content.py` 管理） |
| [data/search-index.json](../../data/search-index.json)、[data/content-links.json](../../data/content-links.json) | 全文搜索语料与构建期内容引用/图谱索引 |
| [js/courses.js](../../js/courses.js)、[js/course-notes.js](../../js/course-notes.js)、[notes/](../../notes/) | 课程目录（45 门）、笔记数据与预渲染静态笔记 HTML（15 篇） |
| [js/papers.js](../../js/papers.js)、[js/codefiles.js](../../js/codefiles.js)、[js/projects.js](../../js/projects.js) | 论文/学习资料（212 篇 / 74 份）、代码库（6 个 / 7799 文件）、工程项目（6 个） |
| [js/knowledge.js](../../js/knowledge.js)、[js/learning-stats.js](../../js/learning-stats.js) | 本地知识管理（IndexedDB 主存储，不可用时降级至内存；`localStorage` 用于同步通知回退与会话偏好等机制；收藏/待读/历史/导入导出） |
| [js/tech-navigation.js](../../js/tech-navigation.js) | 技术导航编排与渲染（R1–R6 系列、三条学习路线、论文/案例入口）；只读进度由 `app.js` 填充，不写 IndexedDB |
| [js/search-discovery.js](../../js/search-discovery.js) | 搜索侧受控别名表（19 组 / 71 写法）与技术入口派生（系列 / 路线 / 实验室）；纯数据、无 DOM 依赖，可在 Node 里单测 |
| [js/related.js](../../js/related.js)、[js/knowledge-graph.js](../../js/knowledge-graph.js)、[js/graph-demo.js](../../js/graph-demo.js) | 相关推荐与知识图谱 |
| 九大工程实验室（`js/*`） | 纯计算模块 + 独立 UI 模块（按需加载） |
| [sw.js](../../sw.js) | Service Worker 离线缓存与版本切换 |
| [scripts/](../../scripts/) | 内容构建（`build_content.py`）、导入（`import_post.py`）、测试运行器（`run_tests.py`） |
| [tests/](../../tests/) | 正式回归测试（jsdom 数学/单元 + Python 内容门禁 + Playwright 浏览器验收） |

---

## 2. 内容生成与构建流程

- **统一内容构建**：`python scripts/build_content.py --sync`（校验使用 `--check`）。
- **输入与派生产物**：文章 Markdown 源、课程/论文/代码库元数据 $\to$ `js/data.js`、`data/posts/*.md`、`data/posts/manifest.json`、`data/search-index.json`、`data/content-links.json`、`feed.xml`。
- **并发与原子性**：`build_content.py` 通过文件锁（`tests/.build.lock` 契约）保护完整 sync 临界区，失败自动回滚临时文件。
- **新增/更新文章**：使用 `scripts/import_post.py` 导入本地导出的 JSON 稿件并运行 `python scripts/build_content.py --check`，不要手改 `js/data.js`、`data/search-index.json` 或 `data/content-links.json`。

---

## 3. 路由与按需加载

- `js/app.js` 维护 `STATIC_META` 与 hash 路由表（`#/`、`#/post/<id>`、`#/courses`、`#/course/<id>`、`#/papers`、`#/code`、`#/codelib/<id>`、`#/projects`、`#/project/<id>`、`#/tech`、`#/tech/series/<slug>`、`#/tech/route/<slug>`、`#/knowledge`、`#/graph`、`#/lab`、9 个 `#/lab/*`、`#/about`、`#/links`、`#/tags`、`#/archive`、`#/editor`）。
- **防串页契约**：每次路由切换递增 `_routeToken`，所有异步加载/渲染回调必须校验 `token === _routeToken`。
- **离开清理契约**：离开图谱或交互实验室时，在路由切换入口幂等调用对应模块的 `unmount()`，释放 `requestAnimationFrame`、定时器、事件监听与拖动状态。
- **按需脚本加载**：`loadScriptOnce(src)` 缓存 Promise；加载失败时清空缓存以便重试，并渲染明确降级提示（不阻塞首页）。

---

## 4. 工程实验室规范（纯计算 vs UI 分离）

所有九个实验室均严格遵循“纯计算模块 + UI 模块”分离契约：
1. **纯计算模块**（如 `js/path-planning.js`、`js/motion-profile.js`、`js/agv-scheduling.js`、`js/hand-eye-calibration.js`）：无 DOM、无网络请求、可被 Node.js 直接 `require` 进行单元测试；非法参数显式返回 `{ ok: false, error, message }`，不静默夹取。
2. **UI 模块**（`js/*-demo.js`）：导出 `{ renderPage, mount, unmount, getState }`；计算结果与动画回放解耦，参数修改使旧结果标脏或失效，非法输入禁用回放。
3. **新增/修改实验室**：若新增实验室或增删实验室卡片，需同步更新 `js/app.js`（`STATIC_META`、`renderLabLinks`、`renderLabHub`）、`sw.js`（`OPTIONAL_ASSETS` 与 `CACHE_VERSION`）、`scripts/run_tests.py` 以及既有实验室 spec 中的卡片/互链数量断言。

---

## 5. 知识管理、推荐与知识图谱

- **知识管理（`js/knowledge.js`）**：IndexedDB 主存储（IndexedDB 结构版本 `DB_VERSION = 1`，知识数据 Schema 版本 `SCHEMA_VERSION = 2`，含 v1→v2 迁移、未知未来版本保护、字段级并发安全）；IndexedDB 不可用时降级至内存态并明确提示非持久化，`localStorage` 用于跨标签同步通知回退（`storage` 事件）与会话偏好等机制；历史清理受保护规则约束，不会删除收藏或待读记录。
- **相关推荐（`js/related.js`）**：结合显式内链（最高权重）、同系列、同标签、同分类与标题相似度，支持跨内容类型推荐，排除当前页自身并保持确定性排序。
- **知识图谱（`js/knowledge-graph.js`）**：区分显式边（`explicit`）、系列边（`series`）与推断关联，避免将统计/标签共现误标为显式知识依赖。
- **技术导航（`js/tech-navigation.js`）**：`CORE_SERIES` / `ROUTES` 只保存定位文案与策展 ID；系列、文章数量、顺序、全景、案例与论文入口全部由 `POSTS` 和 `data/content-links.json` 运行时推导。阅读进度只读复用 `Knowledge.list({type:'post'})`，不得在导航页调用任何写入接口。
- **搜索与内容发现（`js/search-discovery.js` + `js/app.js`）**：`collectSearchResults` 是唯一聚合入口，四类结果（文章 / 课程 / 论文 / 学习资料）之外增加 `series` / `route` / `lab` 只读入口；别名只补召回、不产生 `TITLE_EXACT`、不参与 bonus，分档仍由 `SEARCH_RANK` 决定。新增或删除系列 / 路线 / 实验室后入口自动跟随运行时模型，不维护第二份索引；技术导航脚本加载失败只降级面板，不阻塞四类搜索。

---

## 6. Service Worker 与版本升级

- `sw.js` 采用三层资产集合：
  - `REQUIRED_ASSETS`（8 项核心资源）：安装期必须全部写入 `CACHE`，任一缺失即安装失败回退，防止半残版本上线。
  - `FIRST_SCREEN_ASSETS`（7 项首屏资源）：网络优先（`NAV_TIMEOUT_MS = 150ms` 超时回退同版本快照），防止“新 HTML + 旧脚本”混版。
  - `OPTIONAL_ASSETS`（29 项按需资源，含 9 个实验室双脚本、图谱、课程/论文、技术导航）：安装后后台预热，缺失不阻塞安装。
- **版本升级原则**：凡修改 `REQUIRED_ASSETS`、`FIRST_SCREEN_ASSETS`、`OPTIONAL_ASSETS` 或任一生产前端代码/静态资源，必须递增 `CACHE_VERSION`（格式 `YYYY-MM-DD-N`）；仅修改文档或测试文件时无需递增。

---

## 7. 测试运行器与 CI 门禁

- **统一入口**：`python scripts/run_tests.py`默认串行执行全部已注册套件（M3A 后 104 套）。用 `--list-groups` 查看当前套数，也可使用 `--workers 1`、`--only <names>`、`--group <name>`、`--report` 和 `--json`。
- **退出码**：`0` 全部通过、`1` 存在失败、`2` 环境或依赖阻塞。
- **CI 工作流**（`.github/workflows/`）：
  - `tests.yml`：固定 `ubuntu-24.04`（避免 `ubuntu-26.04` 源 403）、Node.js 22、Python 3.12、`npm ci`、Chromium、默认串行运行 `run_tests.py`。
  - `content-gate.yml`：无 `paths` 过滤（防止 required check 挂死），按变更路径运行 `build_content.py --check`。

---

## 8. 长期增补机器人/具身智能公开论文标准操作

当后续长期新增机器人、VLA、SLAM 或具身智能论文（不依赖或尚未录入本地 Zotero 库）时，按以下 8 步标准流程执行，**禁止手工直接修改 `js/papers.js`、禁止硬编码固定总数上限**：

1. **核实原始来源**：确认论文正式标题、作者、发布日期、会议/期刊版本与预印本区别（如 arXiv ID、DOI、官方仓库/主页及许可协议）。
2. **更新 `data/papers/public-papers.json`**：使用稳定 ID（`^pub-[a-z0-9][a-z0-9-]*$`）追加条目，补全必填字段与 `retrievedAt`；同 ID 仅允许合法元数据修订，禁止静默删除已发布 ID。
3. **遵循稳定 ID 与去重契约**：`scripts/public_papers.py` 按 `published_ids`、标准化 `arXiv ID`（仅识别 `arxiv.org` 路径/`arXiv:` 前缀与显式 `arxivId`）、`DOI`、`IEEE 文档号`与标准化标题执行跨源保护与去重，已发布的 `paper-*` 与 `pub-*` 均不会被新导入的重复条目覆盖。
4. **同步论文产物**：执行 `python scripts/public_papers.py --sync`（或同时 `--export-bib` 更新可导入 BibTeX），并运行 `python scripts/public_papers.py --check` 确认无冲突。
5. **构建搜索与知识图谱**：在文章中通过 `#/papers?kind=paper&target=pub-...` 引用后，执行 `python scripts/build_content.py --sync` 同步更新 `js/data.js`、`data/search-index.json`、`data/posts/manifest.json`（含最新 `source` 统计）、`feed.xml` 与 `data/content-links.json`。
6. **校验内容与论文引用**：执行 `python scripts/build_content.py --check`，并运行 `test13`、`test18`、`test21`、`test22`、`test23`、`content-links`、`knowledge-graph` 与 `papers-deeplink`。
7. **更新统计快照**：同步更新 `README.md` 与交付文档中的文章/论文统计快照（测试脚本本身通过权威源文件动态计算期望值，无需为新增论文反复修改固定数量断言）。
8. **按 SW 契约判断是否递增版本**：若本次变更修改了 `js/papers.js`、`js/data.js`、`data/content-links.json` 等生产资源，按第 6 节递增 `sw.js` 的 `CACHE_VERSION` 并复验 `sw-consistency` 与 `sw-upgrade`；仅改文档或测试时无需升级 SW。

---

## 9. 已知限制与技术债务

1. 历史静态课程笔记页（`notes/*.html`）存在独立于 SPA 模板的历史排版与无障碍限制，不在本轮重构范围。
2. 局部实验的特定数学边界属于既定教学范围限制：如手眼标定中部分恰好 180° 相对运动组合因四元数符号几何歧义返回 `rotation-sign-ambiguous` 并拒绝输出；AGV/RGV 调度仅实现任务级资源互斥，不含物理防碰撞与交叉口控制。
3. 所有工程实验室均使用合成教学数据，不代表真实工厂或硬件设备验证结论。
