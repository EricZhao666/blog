# M3A：技术知识导航与学习路线建设报告

> 日期：2026-12-10
> 基线：PR #59 合并后的 `origin/main`（`9859b7e`）
> 分支：`feature/robotics-knowledge-navigation`
> 范围：只做技术导航、学习路线与只读进度联动；不新增文章/论文，不改 SEO 架构、Pages 配置或知识中心存储。

## 0. 结论

M3A 在现有博客上新增了统一的「技术导航」入口：把现有 R1–R6 六个机器人技术系列按 `seriesOrder` 组织起来，并提供技术全景、论文、综合案例、前后系列关联与三条有阶段目标的学习路线。所有文章数量、顺序与论文入口均在运行时从 `POSTS` 与 `data/content-links.json` 推导，没有建立第二份文章数据库，也没有硬编码 90 篇文章或各系列数量。

新增专项套件 `tech-navigation`（71 项，M3A-R 后 75 项）并注册进正式回归；正式回归由 103 套增至 **104 套**。受影响套件先行通过，代码冻结后执行一次全量回归（结果见第 8 节与 `tests/reports/last-run.md`）。M3A-R 的四项精准整改见第 12 节。

## 1. 基线核对

| 项目 | 任务预期 | 实际（2026-12-10） | 结论 |
| --- | ---: | ---: | --- |
| 文章 | 90 | 90 | 一致 |
| 论文 | 212 | 212 | 一致 |
| 知识图谱节点 | 447 | 447（post 90 / paper 212 / course 45 / material 74 / note 14 / lib 6 / project 6） | 一致 |
| 静态文章页 | 90 | 90 | 一致 |
| sitemap 条目 | 107 | 107（90 静态文章 + 15 静态笔记 + 2 入口） | 一致 |
| 正式回归套件（改造前） | 103 | 103 | 一致 |
| 正式回归套件（改造后） | — | **104**（新增 `tech-navigation`） | 已注册 |

内容分布（动态核对）：R1 8 篇、R2–R6 各 12 篇，共 68 篇进入六个核心系列；SLAM 7 篇、强化学习 2 篇作为扩展系列；其余 13 篇为未归系列的单篇笔记。核心技术系列正文共显式引用 183 篇不同论文。

## 2. 现状审计

### 2.1 改造前的实际阅读路径

| 目标 | 改造前路径 | 操作步数 |
| --- | --- | --- |
| 从首页进入某个机器人系列 | 首页 90 张卡片（无系列分组）→ 扫描/搜索找到目标文章 → 打开文章 → 滚到文末「本系列文章」→ 再选下一篇 | **4–5 步，≥3 次点击 + 1 次长滚动** |
| 发现先修内容 | 只能逐篇读正文，或看文末系列列表的顺序；无「先修/前后系列」结构化入口 | **无固定路径**，依赖人工判断 |
| 定位综合案例 | 在搜索框搜「案例/实践」，或打开系列末篇后自行识别 | **≥5 步**，且不一定命中 |
| 找到系列对应论文 | 打开文章 → 点正文论文链接；系列级论文集合不存在 | **≥4 步/篇** |

改造前证据：

- `docs/maintenance/m3a-tech-navigation/evidence/before-home-1280.png`：首页是 90 张文章卡片的平铺列表，无系列入口。
- `before-article-series-nav.png`：系列信息只在文章详情页末尾出现，且只有标题列表，没有案例、论文与前后关系。
- `before-knowledge.png`：知识库是个人收藏/历史，不是技术知识导航。

### 2.2 改造后的实际阅读路径

| 目标 | 改造后路径 | 操作步数 |
| --- | --- | --- |
| 从首页进入某个机器人系列 | 顶部「技术导航」→ 六个系列卡片 → 选择 R1–R6 | **2 次点击**；系列排序、数量、全景、案例、论文一次可见 |
| 发现先修内容 | 系列详情「先修建议 / 读完能做到」+「前置系列 / 后续系列」+ 学习路线阶段先修 | **1–2 次点击** |
| 定位综合案例 | 系列卡片「综合案例/工程实践」入口，或系列详情案例卡 | **0–1 次点击** |
| 找系列对应论文 | 系列卡片论文数 / 详情「对应论文」区（按正文显式引用统计，含深链） | **0 次点击查看入口，1 次点击打开论文** |
| 系统学习 | 「学习路线」标签 → 三条路线 → 阶段目标/先修/核心文章/案例/延伸 | **2 次点击** |

改造后证据：

- `after-hub-1280.png`、`after-hub-390.png`：六个系列卡片与概览，动态显示 6 / 68 / 3 / 183。
- `after-series-motion-1280.png`、`after-series-motion-390.png`：R4 系列页的全景、按 `seriesOrder` 的 12 篇文章、案例、30 篇论文、前后关系。
- `after-series-embodied-1280.png`：R1 系列页的「推荐收官阅读」区，暖色提示说明它不是可复现案例（M3A-R 案例语义）。
- `after-routes-1280.png`：三条学习路线。
- `after-route-embodied-1280.png`、`after-route-industrial-1280.png`：阶段目标、先修、文章、实验与案例。
- `after-series-progress-1280.png`：只读阅读进度（测试前置一条已读记录，展示「已读 1/12」，不写回数据）。
- `after-dark-1280.png`：深色主题下的技术导航。

## 3. 数据契约

新增 `js/tech-navigation.js`（纯数据 + 渲染模块，无 DOM/IndexedDB/网络访问）：

| 数据 | 来源 | 用法 |
| --- | --- | --- |
| 系列、文章、顺序、阅读时长 | `POSTS`（`js/data.js`） | 运行时分组；按 `seriesOrder` 升序；数量 `count` 每次重算 |
| 技术全景 | 系列内 `seriesOrder` 最小的一篇 | 不硬编码文章 ID |
| 综合案例 | 标签 `综合案例` → id `-case` → 标签 `工程实践` → 标题含「综合/实践/系统设计」→ 现存末篇回退 | 移除后自动回退，不留失效入口 |
| 对应论文 | `data/content-links.json` 的 `bySource['post:<id>']` 中 `paper:` 目标 | 按系列正文引用次数聚合；只保留有 `href` 的节点 |
| 前后关系 | R1→R6 体系顺序 + 正文跨系列显式互链计数 | 显示「本系列→后续 N 处 / 反向 M 处」，不伪造关系 |
| 学习路线 | `ROUTES` 只保存策展顺序（稳定文章 ID）与阶段文案 | 解析时过滤缺失 ID，`missingIds` 仅用于诊断与测试 |

模块导出 `buildModel(posts, index)` / `renderPage(parsed, model)` / `parseHash(hash)`，可被 Node.js 直接 `require`，专项测试的纯模型部分无浏览器依赖。

## 4. 技术导航实现

### 4.1 路由

| 路由 | 页面 |
| --- | --- |
| `#/tech` | 统一入口，默认「技术系列」标签 |
| `#/tech?tab=routes` | 「学习路线」标签 |
| `#/tech/series/<slug>` | 系列详情：全景、路线图、案例、论文、前后关联、收录路线 |
| `#/tech/route/<slug>` | 路线详情：目标、先修、阶段、实验、案例、延伸 |

旧 hash 路由、静态文章链接（`posts/<id>.html`）与既有 SEO/canonical 逻辑未改动；`/tech` 只在 SPA 内提供，不新增静态页或 sitemap 条目。

### 4.2 六个核心系列（运行时快照）

| 编号 | 系列 | 文章 | 对应论文 | 案例入口 | 前后关系 |
| --- | --- | ---: | ---: | --- | --- |
| R1 | 机器人与具身智能系列 | 8 | 32 | 推荐收官阅读（视觉抓取，非案例） | 入口 → R2 |
| R2 | 机器人视觉与操作系列 | 12 | 34 | 系统实践（UR5 视觉抓取，标题推断） | R1 → R3 |
| R3 | 机器人学习与策略训练系列 | 12 | 36 | 端到端案例 | R2 → R4 |
| R4 | 机器人运动规划与控制系列 | 12 | 30 | 端到端规划控制案例 | R3 → R5 |
| R5 | 机器人软件工程与仿真系列 | 12 | 30 | 综合案例 | R4 → R6 |
| R6 | 工业机器人与智能制造系列 | 12 | 30 | 综合案例 | R5 → 终点 |

论文数与案例数均为运行时统计，不是产品内硬编码常量；上表仅是本快照的核对结果。SLAM（7 篇）与强化学习（2 篇）放在「其他技术系列」折叠区，保持可访问但不抢主入口。

## 5. 三条系统化学习路线

| 路线 | 阶段 | 核心文章 | 案例 | 后续延伸 |
| --- | ---: | ---: | --- | --- |
| A 机器人基础与运动控制 | 4（空间与运动学 / 动力学与规划 / 轨迹与控制 / 端到端） | 12 | R4 规划控制案例 | R5 软件、R2 视觉、R6 工业 |
| B 具身智能与机器人学习 | 6（全景与 VLA / 数据管线 / 模仿学习 / RL / 训练与部署 / 案例） | 21 | R3 端到端学习案例 | R2、R5、R6、VLA 工业挑战 |
| C 工业机器人与智能制造工程 | 5（工作站 / 控制通信视觉 / 质量健康 / 物流调度孪生 / 闭环案例） | 15 | R6 联合仿真案例 | R3、R5、R2 |

路线 B 的强化学习阶段（M3A-R 修正）按 `rl-from-mdp-to-ppo` → `ppo-sac-robot-reinforcement-learning` → `iql-cql-offline-robot-rl` → `rl-robot-control` 推进，阶段说明与阅读顺序一致。

每条路线的阶段都有「阶段目标、先修、核心文章、实验/案例」，并附「为什么这样排」的教学理由；路线只选该目标必需的文章，不把 90 篇简单重复罗列。三条路线共覆盖 12/21/15 篇（存在跨路线复用，但同一路线内不重复）。

## 6. 阅读进度只读联动

- 数据只通过 `Knowledge.list({type:'post'})` 读取；系列卡/系列页/路线卡/路线页显示「已读 X / N · 在读 Y」。
- 文章行状态显示「已读 / 在读 xx% / 未读」，来自同一份本地记录。
- 不调用 `recordView`、`setReadState`、`setFlag`、`flushProgress` 等写入接口；不新增存储、不迁移 schema、不清空历史。
- 专项测试先写入一条已读+收藏记录，再依次进入系列页与路线页，断言进度显示「已读 1/12」且快照 JSON 逐字节不变、收藏与已读状态保持。

## 7. UI 与兼容性

- 延续现有色彩变量、卡片圆角、字体与深色主题；未引入框架或全站重设计。
- 新增 `tn-*` 命名空间样式，桌面两列/移动单列；在 1280、1024、768、390 宽度均无横向溢出（769–1024 导航紧凑档同步收紧，避免 12 个菜单项换行）。
- 导航入口「技术导航」位于首页之后；移动端沿用既有汉堡菜单。
- 所有入口为原生 `<a>` / `<details>` / `<summary>`，支持 Tab + Enter；新增 `:focus-visible` 轮廓。
- 离线：`js/tech-navigation.js` 进入 SW `OPTIONAL_ASSETS` 预热；脚本失败显示明确兜底与刷新入口；引用索引失败时仍渲染系列，论文区说明「论文索引尚未加载」。
- 静态文章页、canonical、JSON-LD、`sitemap.xml`、RSS、搜索、WikiLink、相关推荐保持不变；技术导航不新增静态 SEO 页面。

## 8. 测试与验收

### 8.1 最小反例（改造前基线）

在 `origin/main` 上核对：

- `js/app.js` 中 `/tech` 路由命中数 **0**；
- `index.html` 中 `href="#/tech"` 数量 **0**；
- `js/tech-navigation.js` **不存在**（`git cat-file` 返回 absent）。

即改造前访问 `#/tech` 会落入 SPA 的未知路由兜底，这与现状审计的「无统一入口」一致。专项测试中的「新增文章自动纳入 / 移除后无失效入口」即为对数据驱动的反例回归，先于实现写成断言。

### 8.2 专项套件

- 文件：`tests/browser/tech-navigation.spec.js`
- 注册：`scripts/run_tests.py` → `tech-navigation`
- 结果：**75/75 PASS**，覆盖 Chromium 1280/1024/768/390 四档（M3A 初版 71 项，M3A-R 增补 4 组断言）
- 覆盖：六系列可访问与排序、路线目标存在且可点、新增/移除文章、论文/案例入口、桌面与移动无溢出、进度只读且个人数据不变、旧 hash/静态页、WikiLink/搜索/推荐/SW 契约、脚本与索引降级；M3A-R 追加：路线 B 的 RL 阶段顺序、案例语义四档、删除 vla 目标与整系列 R2 的链接隔离反例。

详细断言见 `docs/maintenance/M3A_TECH_NAVIGATION_TEST_MATRIX.csv`。

### 8.3 受影响套件与全量回归

受影响套件（先行执行，12 套全部 PASS）：

`tech-navigation`、`ui-refresh`、`wikilink-version-consistency`、`content-links`、`knowledge-graph`、`search-ux`、`related-reading`、`sw-consistency`、`mobile-notes`、`static-posts-check`、`content-check`、`feed-check`。

全量回归：**104/104 PASS**，0 FAIL / 0 SKIP / 0 BLOCKED，总耗时 **1283.5s**（21 分 23 秒，串行；browser 892.9s / jsdom 219.7s / python 165.6s），报告见 `tests/reports/last-run.md`。

## 9. 维护操作

- **新增文章**：照常写入 `js/data.js` / `POSTS`，填写既有 `series` 与 `seriesOrder`；技术导航自动纳入并重算数量，无需改导航代码。
- **新增系列**：若为新核心系列，在 `js/tech-navigation.js` 的 `CORE_SERIES` 增加定位文案与 slug；未登记系列会自动进入「其他技术系列」，不会丢失。
- **移除/改 id**：系列页与路线页只渲染现存文章；路线中缺失的策展 ID 会进入 `missingIds`，路线延伸中缺失的目标会进入 `missingExtensions` 且不生成链接；移除整个核心系列后，前后系列描述按实际指向重写，不残留被移除系列的文案。发布前跑 `tech-navigation` 与全量回归。
- **SW**：修改 `js/tech-navigation.js`、`css/style.css`、`js/app.js` 或 `index.html` 后按契约递增 `CACHE_VERSION`；M3A 为 `2026-12-10-1`，M3A-R / M2C-R2 改为 `2026-12-10-2`。

## 10. 已知限制

1. 技术导航只有 SPA 路由，没有独立静态页；关闭 JavaScript 时不可用，这与本站既有 SPA 架构一致，不是本轮新增的 SEO 入口。
2. 论文关联只统计正文显式 `paper:` 引用；系列内未被正文引用的论文不会出现在「对应论文」中，避免把全库论文错误归到系列。
3. 路线策展是编辑判断，不是自动推荐算法；新增文章不会自动插入既有路线，需人工决定是否纳入阶段。
4. 本页进度为只读快照；在技术导航打开期间，其他标签页的进度变化需刷新或重新进入本页才会反映。
5. 案例入口分四档：显式「综合案例」/「端到端案例」（内容标签或 `-case` 命名）、显式「工程实践」（内容标签）、「系统实践」（仅标题推断，文案明确说明未标注案例）、「推荐收官阅读」（无任何案例时为系列末篇，文案明确说明不是可复现案例）。R1、SLAM、强化学习三个系列属于「推荐收官阅读」档，不宣称可复现实验。

## 11. 交付记录

- 分支：`feature/robotics-knowledge-navigation`
- 基线：`9859b7e`（PR #59）
- PR / 最终 SHA / CI：见最终交付消息与 PR 页面（禁止自动合并、禁止直接推 main、未修改 Pages 配置）。

## 12. M3A-R + M2C-R2 精准收尾整改

沿用 PR #60 与同一分支，基线 `f918927`。只修四项，不重做技术导航、不改 UI、不新增内容。

### 12.1 A. 动态链接完整性

| 问题 | 整改 |
| --- | --- |
| 路线 `extensions` 是硬编码 href，目标文章被删后仍生成链接 | `buildRoutes(posts, allSeries)` 内 `resolveExtension()` 按当前模型校验：`#/tech/series/<slug>` 查 `bySlug`，`#/post/<id>` 查 `POSTS`；目标不存在直接不生成入口，并记入 `route.missingExtensions` 供诊断 |
| 移除整个核心系列后，前后关系仍用过滤后数组下标取 `CORE_SERIES[i-1].nextReason` | 新增 `relationBetween(from, to)`：只有“体系下标相邻且两端都收录”才复用策展文案；否则按实际指向重写为「R1 之后直接进入 R3（R2 未收录）…」，并带 `canonical=false`、`skipped:['R2']`，页面额外标注跳过了哪个系列 |
| 空态文案把任意末位系列说成“体系入口/体系终点” | `relationCard` 按该系列的 `canonicalIndex` 判定：仅 R1 用“体系入口”，仅 R6 用“体系终点”；被移除后改为“更靠前的系列暂未收录” |

反例（整改前 `HEAD` 模块实测）：移除 `vla-industrial-challenges` 后路线 B 仍输出该链接（`true`）；移除 R2 后 R1 的后续指向 R3，但文案仍是「R2 把全景中的“感知”展开…」（错误引用被移除系列）。整改后两者分别为“不生成链接”与“R1 之后直接进入 R3（R2 未收录）”。

### 12.2 B. 路线 B 强化学习编排

原顺序为 PPO/SAC → IQL/CQL → MDP 基础 → 机器人控制，与“先补基础再看算法”的阶段说明冲突。现按 `rl-from-mdp-to-ppo` → `ppo-sac-robot-reinforcement-learning` → `iql-cql-offline-robot-rl` → `rl-robot-control` 排列，阶段说明同步改写为同一顺序，并有断言锁定 `articleIds` 顺序与说明文案。

### 12.3 C. 案例回退语义

`detectCases` 输出 `kind` 与 `explicit` 两列，页面按档位渲染不同标题与说明：

| 档位 | 判定 | 文案 |
| --- | --- | --- |
| `case` | 标签「综合案例」，或 id 以 `-case` 结尾 | 显式综合案例：复现条件与结果见正文 |
| `practice` | 标签「工程实践」 | 显式工程实践：复现条件以正文为准 |
| `inferred` | 仅标题含“综合/实践/系统设计” | 按标题识别，正文未标注案例，是否可复现以正文为准 |
| `recommended` | 以上都没有，回退为 seriesOrder 末篇 | 本系列尚未标注显式案例；这是推荐收官阅读，**不是可复现的综合工程案例** |

入口与可访问性不变（仍是同一个文章链接），仅标题、图标与说明改变；`data-tn-case-kind` 供测试断言。当前 R1、SLAM、强化学习为 `recommended`，R2 为 `inferred`，R3/R4 为 `case`（`-case` 命名），R5/R6 为 `case`（综合案例标签）。证据：`after-hub-1280.png`（R1 卡片显示「推荐收官阅读」）、`after-series-embodied-1280.png`（R1 详情页回退档说明）。

### 12.4 D. M2C-R2 复核额度后置

`recheckVersionAfterOnline()` 原先把 `_onlineRecheckCount++` 放在资格检查之前，两次“无异常”的断网重连就会把两次额度耗尽。现改为：

```
if (_versionReloadScheduled) return;
if (_onlineRecheckCount >= 2) return;
const relation = ...;
if (!hasUnresolvedPosts() && relation !== 'index-ahead') return;  // 无矛盾，不扣额度
if (_versionProbeAttempts >= 3) return;
_onlineRecheckCount++;   // 资格检查全部通过、即将真正复核时才计数
```

请求上限（2 次复核 / 3 次 probe）、自动刷新守卫（`m2c-version-reload`）与用户数据保护（localStorage / IndexedDB 不动）全部保留。

反例（把计数放回原位置的旧实现实测）：两次无异常重连后 `_onlineRecheckCount = 2`；随后出现新文章引用且部署端已包含该文章，页面**未**自动刷新（文档加载次数 1、未解析 1）。整改后同一场景为额度 0、确认后单次刷新、刷新后未解析 0。

### 12.5 本轮测试

定向（先行）：`tech-navigation`、`wikilink-version-consistency`、`sw-consistency`、`sw-upgrade`、`ui-refresh`、`content-links` 共 **6/6 PASS，0 FAIL / 0 SKIP / 0 BLOCKED，235.6s**。

代码冻结后唯一一次正式全量回归：**104/104 PASS，0 FAIL / 0 SKIP / 0 BLOCKED，总耗时 1267.2s**（browser 878.5s / jsdom 219.9s / python 163.2s）。其中 `tech-navigation` **75/75**（7.5s）、`wikilink-version-consistency` **17/17**（68.9s）、`sw-consistency` 37/37（85.1s）。正式回归套件数保持 **104**，未新增/删除套件，只在两个既有专项内补充断言。

### 12.6 约束确认

- 文章 90 / 论文 212 / 图谱节点 447 / 静态页 90 / sitemap 107 全部未变；未新增文章、论文或静态页。
- 未重构 UI、未改 SEO 架构、未改 Pages 配置、未提前执行 M3B 或 Content-R7。
- 未自动合并、未直接推 `main`；两个整改各自独立提交，沿用 PR #60。
