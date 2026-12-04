# Batch M2-A 实施报告：技术文章静态入口与 SEO 试点

分支：`feature/static-posts-seo-pilot`
基线：`9d6208a`（PR #52 合并后的 main，content-gate 漏检修复已入库）
范围：**只发布 3 篇试点静态文章**，不迁移全站、不改 Pages、不自动合并。

结果：**PASS 99 / FAIL 0 / SKIP 0 / BLOCKED 0**（正式回归 97 → 99 套）。

---

## 1. 交付内容

| 文件 | 类型 | 说明 |
|---|---|---|
| `gen_post_pages.js` | 新增 | 静态文章生成器（`--check` / `--dry-run` / `--sync`，`--root` / `--out-dir` / `--now`） |
| `scripts/sitemap.js` | 新增 | sitemap 统一契约（单一实现、两个入口、字节一致、重复即失败） |
| `scripts/check_static_posts.py` | 新增 | content-gate 用的 Python 哈希级校验 |
| `data/static-posts.json` | 新增 | 试点清单（3 篇） |
| `data/static-post-pages.json` | 新增（生成） | 注册表：id / rel / date / `sourceSha256` / `htmlSha256` |
| `js/post-slugs.js` | 新增（生成） | SPA 映射 `id → posts/<id>.html` |
| `posts/robotics-embodied-ai-panorama.html` | 新增（生成） | 试点页 |
| `posts/robot-perception-manipulation-panorama.html` | 新增（生成） | 试点页 |
| `posts/robot-policy-learning-roadmap.html` | 新增（生成） | 试点页 |
| `sitemap.xml` | 修改 | 17 → 20 条（课程条目顺序不变，新增 3 条文章） |
| `gen_notes_pages.js` | 修改 | sitemap 改为调用 `scripts/sitemap.js`（课程页产物字节未变） |
| `js/app.js` | 修改 | `/post/<id>` 的 canonical / og:url 指向已登记静态页；表格内 WikiLink 管道转义 |
| `index.html` | 修改 | 引入 `js/post-slugs.js`（defer，先于 app.js） |
| `sw.js` | 修改 | `OPTIONAL_ASSETS` 增加 `post-slugs.js`；`CACHE_VERSION` = `2026-12-03-3` |
| `.github/workflows/content-gate.yml` | 修改 | 新增「静态文章页」检查步骤（只读、受 `relevant` 控制） |
| `scripts/run_tests.py` | 修改 | 注册 2 套件（97 → 99），加入 `content` / `browser` 分组 |
| `tests/browser/static-posts-seo.spec.js` | 新增 | 38 项验收套件 |
| `docs/maintenance/M2A_STATIC_POST_ARCHITECTURE.md` | 新增 | 设计决策、源→产物、兼容边界、扩全量方案 |
| `docs/maintenance/M2A_STATIC_POST_TEST_MATRIX.csv` | 新增 | 用例矩阵 |

设计细节见架构文档；本报告只记录实施结果与证据。

---

## 2. 关键实现

1. **静态页与 SPA 同一份渲染流水线**：`marked` → `DOMPurify`（`SANITIZE_CONFIG` 与 `app.js` 一致）→ 链接/图片重写
   （`#/…` → `../#/…`，相对资源加 `../`，站外 `target=_blank rel=noopener noreferrer`）。
2. **去除重复标题**：正文开头的 `# 标题` 会被剥离，页面只保留一个 `<h1 class="article-detail-title">`。
3. **表格包裹**：宽表按 SPA `enhanceTables` 同样的方式包进 `.table-scroll`，修掉移动端横向溢出（390px 实测 396px → 0）。
4. **JSON-LD**：`Article` + `headline/description/datePublished/dateModified/inLanguage/keywords/author/publisher/image/mainEntityOfPage`，
   注入前转义 `< > &`。
5. **sitemap 统一**：`gen_notes_pages.js` 与 `gen_post_pages.js` 都调用 `scripts/sitemap.js`；
   文章条目统一排序，谁最后跑都得到相同字节。
6. **门禁双层校验**：`content-gate` 用 Python 比对双哈希与 sitemap 结构（不装 node_modules），
   `tests` 里真跑生成器做逐字节比对与失败反例。

---

## 3. 测试证据（本地）

### 3.1 新增套件

| 套件 | 项数 | 结果 |
|---|---|---|
| `static-posts-seo`（browser） | 38 | **PASS 38 / FAIL 0** |
| `static-posts-check`（python） | — | PASS |

覆盖摘要：原始 HTML 响应、禁用 JS 阅读（桌面 1440 / 移动 390）、canonical / og:url / OG / Twitter、
Article JSON-LD 语义与转义、sitemap 20 条（17 旧 + 3 新、无重复、无 hash）、
SPA ↔ 静态互通（含未登记文章回退）、hash 深链、生成器幂等、未重建失败反例、删除后不留入口、SW 版本与离线。

### 3.2 定向回归（改动直接影响面）

`test15 test17 content-check feed-check split-check static-posts-check course-seo audit test14 test13`
→ **PASS 10 / FAIL 0**
（含课程静态页生成一致性 `test17`、`course-seo 45/45`、`audit` 全站巡检）

### 3.3 全量正式回归

```
PASS 99 / FAIL 0 / SKIP 0 / BLOCKED 0
测试阶段 wall: 1016.9s；套件累计: 1016.8s；并行重叠: 0.0s
[99/99] static-posts-seo PASS 14.8s (38/38)
```

---

## 4. 不变项核对

| 项 | 结果 |
|---|---|
| 文章 / 论文 / 图谱节点 | 54 / 122 / 321 未变（未改内容源，`content-check`/`split-check`/`feed-check` 通过） |
| 文章 ID、hash 路由、稳定深链 | 未改动 |
| RSS | `feed.xml` 未变 |
| 课程静态页 | `notes/*.html`、`js/note-slugs.js` 与重建结果字节一致（零差异） |
| Sitemap 旧条目 | 17 条全部保留（顺序未变），仅新增 3 条文章 URL |
| SW | 版本递增 `2026-12-03-3`；缓存策略未改 |
| Pages / 自动合并 | 未触碰 |

---

## 5. 风险与边界

1. **静态页是镜像，不是第二套文章**：`#/post/<id>` 仍是唯一交互身份；静态页不实现知识中心/收藏，
   只提供明确的 SPA 入口，不虚构功能。
2. **canonical 只对试点生效**：未登记文章继续回退站点根，不会声明不存在的地址。
3. **sitemap 依赖两份注册表**：`js/note-slugs.js` 与 `data/static-post-pages.json`。
   任一缺失时按"该家族暂无静态页"处理（向后兼容），但 `--check` 会因条目缺失而失败。
4. **gate 的 Python 校验是哈希级**：能拦住"改正文没重建 / 手改产物 / 过期入口"，
   但不重渲染；真实重渲染由 `tests` 的 node 套件覆盖（两层互不替代）。
5. **`CACHE_VERSION` 已递增**：本次新增 `js/post-slugs.js` 且改了 `index.html`，属于静态资产变更。
6. **表格内 WikiLink 的修复同时改了 SPA**：`js/app.js` 增加表格行管道转义，
   与生成器同一规则，避免"静态页能点、SPA 不能点"的割裂。
7. **扩全量需分批**：54 篇预计 1.2 MB 静态 HTML、生成时间 < 30 s；建议按系列分批评审（详见架构文档 §6）。

---

## 6. 维护命令

```bash
node gen_post_pages.js --check                 # CI / 本地校验（默认）
node gen_post_pages.js --dry-run               # 预演
node gen_post_pages.js --sync --now 2026-10-22 # 重建（sitemap lastmod 固定）
node gen_notes_pages.js --now 2026-10-22       # 课程静态页（sitemap 同一实现）
python scripts/check_static_posts.py --check   # gate 用的哈希级校验
```

新增一篇静态文章：在 `data/static-posts.json` 追加 id → `--sync` → 提交 4 类产物（`posts/`、`js/post-slugs.js`、
`data/static-post-pages.json`、`sitemap.xml`）。
