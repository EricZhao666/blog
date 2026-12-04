# Batch M2-B 实施报告：全站文章静态化与 SEO 维护闭环

分支：`feature/static-posts-seo-full`
基线：`b2d6f84`（PR #53 合并后的 main；`tests` / `content-gate` / Pages 部署均成功）
范围：把 M2-A 的 3 篇试点扩到**全部 54 篇**，补齐生成/更新/删除/校验闭环。
不新增文章、不扩充论文、不重构 SPA、不改 Pages、不自动合并。

结果：**PASS 99 / FAIL 0 / SKIP 0 / BLOCKED 0**（1102.3s），`static-posts-seo` **60/60**。
（M2-B 首轮 54/54；M2-B-R 追加 6 项动态契约与维护门禁负向用例，见 §9。）

---

## 1. 基线确认

| 项 | 结果 |
|---|---|
| PR #53 | MERGED（`b2d6f84`，2026-12-04T00:58:41Z） |
| main CI | `tests` / `content-gate` 均 success |
| Pages 部署 | `pages-build-deployment` success |
| 三篇试点在线 | `posts/{robotics-embodied-ai-panorama, robot-perception-manipulation-panorama, robot-policy-learning-roadmap}.html` 均 HTTP 200，canonical 正确，正文与样式正常 |

---

## 2. 全量静态生成

### 2.1 策略：从"试点白名单"改为"全量策略"

`data/static-posts.json` → `schemaVersion: 2`：

```json
{ "mode": "all", "exclude": [] }
```

- `mode=all`：`js/data.js` 里每篇正式文章都生成静态页，**新增文章自动纳入**，不会因为忘记登记而漏入口。
- `exclude`：临时下线（必须写真实 id，写错直接失败）；下线后 `--sync` 清理其页面/注册表/映射/sitemap。
- 草稿只存在于编辑器 IndexedDB，不在 `data.js`，因此不会进入公开静态页。
- 兼容 M2-A 的 `pilot` 白名单。

### 2.2 产物规模（实测）

| 指标 | 数值 |
|---|---|
| 静态页 | 54 个，合计 **956.9 KB**（平均 17.7 KB，最小 12.0 KB，最大 38.4 KB） |
| `data/static-post-pages.json` | 37,356 B（54 条，含三重哈希） |
| `js/post-slugs.js` | 4,606 B |
| `sitemap.xml` | 14,562 B，**71 条**（17 基础 + 54 文章） |
| 生成耗时 | **2.0–2.2 s**（冷目录完整重建 2.04 s） |

### 2.3 站内链接策略

- 目标文章已静态化 → `../posts/<id>.html`（实测 **235 条**真实 HTML 内链）。
- 未静态化的站内功能（实验室/论文/课程/标签）→ `../#/…`（实测 **733 条**深链）。
- 站外链接统一 `target="_blank" rel="noopener noreferrer"`。

---

## 3. 门禁与维护闭环

| 改进 | 实现 |
|---|---|
| **元数据纳入校验** | 注册表新增 `metaSha256`（标题/摘要/日期/标签/系列/阅读时长，稳定序列化）；只改 `js/data.js` 不重建 → 失败 |
| **正文哈希跨平台一致** | 哈希前归一化：去 BOM、`CRLF/CR → LF`；Windows 检出与 Linux CI 得到同一哈希 |
| **`release_candidate` 覆盖静态产物** | 隔离树里跑 `check_static_posts.py --check`，过期静态页无法拿到 `CANDIDATE_READY`；隔离目录无 `data/static-posts.json` 时显式 `[SKIP]`（不静默） |
| **删除/重命名清理** | `--sync` 清理 `posts/*.html`、注册表、映射、sitemap；遗留入口由校验器以"过期静态入口"拦下 |
| **发布流程契约** | `build_content.py --sync` 成功后提示需要重建静态页；CI 的 `content-gate`（哈希级）与 `release_candidate`（隔离树）双重拒绝 |
| **只读/隔离/BuildLock** | 全部保留：`--check` 不写盘、`BuildLock` 未改、`release_candidate` 仍先 `git archive` 再重建 |
| **缺依赖** | 生成器缺 `dompurify/jsdom` → `exit 2`（BLOCKED）；CI 的 Python 校验层不依赖 node |
| **不启用自动发布** | `content-pipeline.yml` 未改动 |

---

## 4. 静态页体验与 SEO

- 每页独立 `title` / `description` / `canonical` / OG / Twitter / Article JSON-LD（`datePublished` = 文章日期）。
- 保留返回首页、文章列表、**交互版**入口；页尾说明"静态版本"的性质。
- SPA 文章头部新增「🔗 静态页（分享用）」，指向正式静态 URL；未静态化文章不显示该入口。
- 54 个旧 hash 深链全部可渲染，canonical 指向对应静态页。
- 静态页不实现知识中心/收藏/评论，只提供 SPA 入口——不虚构能力。
- 修复项（本轮）：表格内 WikiLink 管道转义（M2-A 已引入，本轮全量验证）、宽表 `.table-scroll` 包裹（54 页 0 溢出）。
- Service Worker：`js/post-slugs.js` 入预缓存，**不预缓存 54 篇静态页**（走 network-first + 运行时缓存）；`CACHE_VERSION` → `2026-12-04-1`。

---

## 5. 测试证据

### 5.1 新增/改造套件（`static-posts-seo`，60 项）

覆盖 S1 产物契约、S2 原始响应与资源、S3 正文完整性、S4 链接策略、S5 全量双视口布局、
S6 主题、S7 SPA↔静态互通、S8 旧功能兼容、S9 生成器与 8 类反例、S10 SW、S11 规模不变项。
详细矩阵见 `M2B_STATIC_POST_TEST_MATRIX.csv`。

关键反例（全部在临时目录，仓库零改动）：

| 反例 | 结果 |
|---|---|
| 只改正文未重建 | `--check` 失败 |
| 只改元数据（标题）未重建 | `--check` 失败 |
| 手改生成 HTML | `--check` 失败 |
| 新增正式文章未生成 | `--check` 失败；`--sync` 后自动纳入（55 篇） |
| 删除文章并重建 | 页面/注册表/映射/sitemap 全清理（53 篇 / 70 条） |
| 重命名文章并重建 | 新入口存在、旧入口消失 |
| 冷目录完整重建 | 两次逐字节一致，且与仓库产物一致 |
| 生成器执行顺序 | 课程先行 / 文章先行，sitemap 字节一致 |

### 5.2 定向回归

`test15 test17 test19 test23 test25 test27 test29 test30 content-check feed-check split-check static-posts-check course-seo audit test14 sw-consistency`
→ **PASS 16 / FAIL 0**

### 5.3 全量正式回归

```
PASS 99 / FAIL 0 / SKIP 0 / BLOCKED 0
总耗时 1130.8s；测试阶段 wall 1125.6s
[99/99] static-posts-seo PASS 53.8s (54/54)
Top 5 最慢: sw-consistency 85.6s, static-posts-seo 53.8s, performance-accessibility 50.9s,
            papers-deeplink 44.9s, test34 37.5s
```

---

## 6. 兼容性与不变项

| 项 | 结果 |
|---|---|
| 文章 / 论文 / 图谱节点 | 54 / 122 / 321 未变（未改内容源；`content-check`/`split-check`/`feed-check` 通过） |
| 文章 ID、hash 路由 | 未改动；54 个深链逐一验证 |
| RSS | 54 条不变，`feed.xml` 未改 |
| 搜索 / 推荐 / 图谱 / 知识中心 | 逐项冒烟通过 |
| 课程静态页 | `notes/*.html`、`js/note-slugs.js` 字节未变（`test17` / `course-seo` 通过） |
| Sitemap 旧条目 | 17 条全部保留，顺序未变 |
| 回归套件数 | 99 套（未增删；`static-posts-seo` 改为全量动态） |

---

## 7. 已知限制

1. **单波浪线删除线歧义已修复（M2-B-R）**：`world-models-and-world-action-models` 中 `~7 Hz` 与后文 `(~450M)` 被 GFM 当作删除线配对，
   吞掉中间的一处 WikiLink。已只修订 Markdown 语法（`\~7 Hz` 转义），技术结论与可见文字不变；
   现 SPA 与静态页均渲染为真实链接（`../posts/vla-evolution-rt1-to-pi07.html`）。
   测试改为 **代码块外零残留** 的严格断言（代码块里的教学用 `[[post:...]]` 字面量仍允许）。
2. **`lastmod` 固定为 `2026-10-22`**：与课程静态页共用同一约定（可重复构建）；比较时归一化，不随日期漂移。
3. **静态页不承载交互**：知识中心/收藏/评论仍只在 SPA，静态页只提供入口。

---

## 8. 交付

- 代码：`gen_post_pages.js`（全量策略 + 元数据哈希 + 归一化 + 静态内链 + 统计输出）、
  `scripts/check_static_posts.py`（元数据/跨平台哈希/过期入口）、
  `scripts/release_candidate.py`（隔离树静态校验）、`scripts/build_content.py`（维护提示）、
  `js/app.js`（静态页分享入口）、`sw.js`（版本）、`data/static-posts.json`（策略）。
- 产物：`posts/*.html` ×54、`js/post-slugs.js`、`data/static-post-pages.json`、`sitemap.xml`。
- 文档：本报告、`M2B_STATIC_POST_MAINTENANCE.md`、`M2B_STATIC_POST_TEST_MATRIX.csv`。
- 流程：分支 → 本地测试 → commit → push → `gh pr create` → 等待 push tests / PR tests / content-gate 全绿；不自动合并。

---

## 9. M2-B-R 整改（扩展契约收尾）

基线：`56401c0`（PR #54 首轮提交）。本轮只做最小范围整改，不扩大 SEO 功能范围、不新增内容。

### 9.1 去掉固定规模，改为权威源推导

| 用例 | 改动前 | 改动后 |
|---|---|---|
| S1.1 | `ENTRIES.length === 54 && >= 54` | 注册表 ID **集合** == `data.js` POSTS 按策略（`mode=all` ∪ `exclude`）推导的集合 |
| S2.5 | `locs.length === 17 + 54` | sitemap URL 集合 == 固定 3 条 + `js/note-slugs.js` 全部课程页 + 全部文章页（缺一/多一都失败） |
| S8.3 | `nodes === 321` | 渲染节点数 == `data/content-links.json` 的 `stats.nodes` 与 `nodes` 键数 |
| S11.1 | `54 / 71 / 321` | 每篇正式文章都有 页面/映射/注册表/sitemap 四件套（集合推导，无固定上限） |
| 其他 | 正则数 `id:` 行数 | 直接 `vm` 执行 `js/data.js` 取 `POSTS`（与生成器同一份数据） |

新增 **S1.5**：在临时目录把某篇加入 `exclude` → 该文章退出静态页/映射/注册表/sitemap，`--check` 仍通过；
生产清单不受影响。54 / 122 / 321 仅作为**本轮交付记录**保留在本报告与矩阵中，不再是测试契约。

### 9.2 修复 Markdown 单波浪线歧义

- 改动：`data/posts/world-models-and-world-action-models.md` 的 `~7 Hz` → `\~7 Hz`（仅转义，文字不变）。
- 效果：不再与后文 `(~450M)` 组成 `<del>`；该 WikiLink 渲染为真实链接
  `<a href="../posts/vla-evolution-rt1-to-pi07.html" class="wikilink">SmolVLA (~450M)</a>`。
- 全仓核验：54 页**代码块外零** `[[post:` 残留（`<del>` 计数 0）。
- 测试：S3.4 由"每页允许 1 处且需 `<del>` 上下文"改为**严格零残留**；代码块内教学用字面量先剔除再判定。

### 9.3 维护门禁负向测试（新增 6 项）

| 用例 | 场景 | 期望 |
|---|---|---|
| S9.15 | 临时树只改元数据，跑 `check_static_posts.py --check` | 失败（`元数据已变更`） |
| S9.16 | 临时树新增正式文章但未生成静态页，跑 Python 校验 | 失败（`缺少静态页`） |
| S9.17 | 新增文章完成全量重建后，Python 校验 | 通过（`静态文章 55 篇；sitemap 72 条`，动态集合） |
| S9.18 | 临时仓库副本正文过期，跑 `release_candidate.py` | 失败，**不输出** `CANDIDATE_READY` |
| S9.19 | 副本重建后再次跑 `release_candidate.py` | 通过，输出 `CANDIDATE_READY` |
| S9.20 | 全部反例只发生临时目录 | 仓库产物哈希零变化 |

临时文章（`m2br-gate-new-post` 等）只存在于临时目录，未进入 `js/data.js`、`data/posts/` 或任何提交。

### 9.4 重建与验收

```bash
python scripts/build_content.py --sync           # 正文修订 → 更新 manifest / search-index（2 个文件）
node gen_post_pages.js --sync --now 2026-10-22   # 54 页静态页重建（957 KB，2.2s）
```

| 执行 | 结果 |
|---|---|
| `content-check` / `feed-check` / `split-check` / `static-posts-check` | 全部通过（正文/元数据/HTML 三重哈希 + sitemap 71 条） |
| `static-posts-seo` | **60/60**（87.2s） |
| `sw-consistency` / `sw-upgrade` / `test14` | 通过（`CACHE_VERSION` 保持 `2026-12-04-1`，本轮未改变静态资产形态） |
| 全量正式回归 | **PASS 99 / FAIL 0 / SKIP 0 / BLOCKED 0**（1102.3s） |

不变项：54 篇文章、122 篇论文、321 个图谱节点、全部稳定 ID 未变；未新增文章/论文，未改 Pages。

