# 静态文章页维护契约（M2-B）

> **历史快照说明（M4C 2026-12-17）**：本文为 M2-B 阶段维护契约，文中“当前 54 篇”与 SW 版本示例（`2026-12-04-1`）为当时快照；当前正式内容为 90 篇文章、90 个静态文章页、107 条 sitemap、`CACHE_VERSION=2026-12-17-2`。**当前有效契约请以 [MAINTENANCE_GUIDE.md](MAINTENANCE_GUIDE.md)、[M4CR_CONTENT_GROWTH_REPORT.md](M4CR_CONTENT_GROWTH_REPORT.md) 与 [M4C_GOVERNANCE_REPORT.md](M4C_GOVERNANCE_REPORT.md) 为准**；本文保留作历史参考，不删除原文。

适用：所有正式文章（当前 54 篇）。**静态页是派生数据，永远不要手改。**

---

## 1. 数据流与责任边界

```
权威源（只读，人工维护）                 生成器                派生数据（提交，勿手改）
js/data.js            ─┐
data/posts/<id>.md    ─┼─▶ gen_post_pages.js ─┬─▶ posts/<id>.html
data/static-posts.json ┘                     ├─▶ js/post-slugs.js
                                             ├─▶ data/static-post-pages.json
js/note-slugs.js ─▶ scripts/sitemap.js ──────┴─▶ sitemap.xml（17 + N 条）
```

| 文件 | 谁写 | 可否手改 |
|---|---|---|
| `js/data.js`、`data/posts/*.md` | 作者 / `import_post.py` / `build_content --sync` | 是（但改完必须重建） |
| `data/static-posts.json` | 人工（策略） | 是 |
| `posts/*.html`、`js/post-slugs.js`、`data/static-post-pages.json`、`sitemap.xml` | 生成器 | **否** |
| `notes/*.html`、`js/note-slugs.js` | `gen_notes_pages.js` | **否** |

---

## 2. 日常命令

```bash
# 校验（CI 的 content-gate 第 5 步就是它，本地也可随时跑）
python scripts/check_static_posts.py --check

# 真实重建（会重算 54 篇 HTML + 映射 + 注册表 + sitemap）
node gen_post_pages.js --sync --now 2026-10-22

# 只预演，不写盘
node gen_post_pages.js --dry-run

# 课程静态页（同一个 sitemap 实现；改课程笔记时跑）
node gen_notes_pages.js --now 2026-10-22
```

`--now` 固定 sitemap 的 `lastmod`：仓库沿用 `2026-10-22`，
这样"相同输入 → 相同字节"，`--check` 不会因为日期变化天天报错。
（`lastmod` 不参与内容比较，比较时会被归一化。）

---

## 3. 策略：为什么新增文章不会漏

`data/static-posts.json` 现在是策略文件：

```json
{ "schemaVersion": 2, "mode": "all", "exclude": [] }
```

- `mode=all`：`js/data.js` 里的**每一篇**正式文章都要有静态页。
  新增文章后忘记生成 → CI 直接失败（不是慢慢腐烂）。
- `exclude`：临时下线某篇（必须写真实存在的 id，否则生成器/校验器报错）。
  下线后 `--sync` 会删除它的 HTML、注册表条目、SPA 映射和 sitemap 条目。
- 草稿只存在于编辑器 IndexedDB，**不在** `js/data.js`，因此不会被生成到公开页面。
- 仍兼容 M2-A 的 `pilot` 白名单（`mode` 不是 `all` 时生效）。

---

## 4. 四种常见改动

### 4.1 新增文章

1. 走正常发布流程（`import_post.py` 或手工改 `data.js` + 放 `data/posts/<id>.md`）。
2. `python scripts/build_content.py --sync`（正文/搜索语料/清单/RSS）。
3. `node gen_post_pages.js --sync --now 2026-10-22`（静态页/映射/注册表/sitemap）。
4. 一起提交：正文、元数据、`posts/`、`js/post-slugs.js`、`data/static-post-pages.json`、`sitemap.xml`。

### 4.2 修改正文

只改 `.md` → 跑第 2、3 步。若跳过第 3 步，`content-gate` 会报
`正文已变更但静态页未重建`，`release_candidate` 也不会给出 `CANDIDATE_READY`。

### 4.3 修改元数据（标题/摘要/日期/标签/系列/阅读时长）

这些字段参与 `<title>`、`description`、OG/Twitter、JSON-LD、导航与页面头部。
注册表里存了 `metaSha256`，只改 `js/data.js` 而不重建同样会被拦下。

> 阅读时长由正文推导：`build_content --sync` 会先更新 `readingMinutes`，
> 因此改正文时也请按"先 build_content 再 gen_post_pages"的顺序执行。

### 4.4 删除 / 重命名文章

- 删除：从 `js/data.js` 删元数据 + 删 `data/posts/<id>.md` → `build_content --sync --prune` → `gen_post_pages --sync`。
- 重命名 id：改 `data.js` 的 id + 重命名 `.md` → 两步 `--sync`。
- 两种情况的旧入口（`posts/<旧id>.html`、映射、注册表、sitemap）会在 `--sync` 时自动清理；
  若遗留，`check_static_posts` 会以"过期静态入口"失败。

---

## 5. CI 如何把关（两层，互不替代）

| 层 | 位置 | 检查内容 |
|---|---|---|
| 哈希级（便宜） | `content-gate` 的 `check_static_posts --check` | 正文哈希（归一化）、元数据哈希、HTML 哈希、映射、sitemap、过期入口 |
| 隔离树 | `release_candidate.py` 的隔离校验 | 导出源码树后跑同一个校验脚本，过期产物无法拿到 `CANDIDATE_READY` |
| 真实重建（严格） | `tests` 的 `static-posts-seo` 套件 | 真跑生成器 `--check/--sync`，逐字节比对、幂等、冷重建、8 类反例、54 页渲染 |

门禁仍然只在相关路径上跑重活（`gate_scope.py` 的既有契约未变），
`posts/`、`js/post-slugs.js`、`data/static-post-pages.json` 都属于"未知路径 → 检查"。

---

## 6. 跨平台一致性

- 正文哈希前统一：去 BOM、`CRLF/CR → LF`、UTF-8 解码失败直接报错。
- 元数据哈希用稳定序列化（键排序、紧凑分隔符、非 ASCII 原样），
  JS 的 `stableJson` 与 Python 的 `stable_json` 逐字节一致。
- 因此 Windows 检出（CRLF）与 Linux CI（LF）得到相同哈希，不会出现"本地过、CI 挂"。

---

## 7. 页面与 SEO 约定

- 每页：独立 `title`、`description`、`canonical`、OG、Twitter、Article JSON-LD（`datePublished` = 文章日期）。
- 站内链接：目标已静态化 → `../posts/<id>.html`；其余（`#/lab/…`、`#/papers?…`、`#/course/…`）→ `../#/…`。
- 每页保留：返回首页、文章列表、**交互版**入口（`../#/post/<id>`）。
- SPA 侧：`#/post/<id>` 的 canonical / og:url 指向静态页，并在文章头部提供「🔗 静态页（分享用）」。
- 静态页不实现知识中心/收藏/评论，只把人送回 SPA——不虚构能力。
- Sitemap 只收真实 HTML（绝不收 hash 路由），课程与文章条目共用 `scripts/sitemap.js`。

---

## 8. Service Worker

- `js/post-slugs.js` 进 `OPTIONAL_ASSETS`（首屏 canonical 依赖它）。
- **不预缓存 54 篇静态页**：它们走"其他导航 network-first + 运行时缓存"，访问过的页面离线可读。
- 静态资产有变化（新增/删除文章、映射变化、`index.html` 变化）时递增 `CACHE_VERSION`。
  当前：`2026-12-04-1`。

---

## 9. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| `[BLOCKED] 缺少 node 依赖` | 没装 `dompurify/jsdom` | `npm ci` |
| `缺少产物 / 与权威源不一致` | 改了源没重建 | `node gen_post_pages.js --sync` |
| `过期静态入口` | 删了文章没清理 | 同上（`--sync` 会删除） |
| `sitemap 有重复 URL` | 两个注册表重叠 | 检查 `js/note-slugs.js` 与注册表是否串了路径 |
| `exclude 引用了不存在的文章` | 策略写错 id | 修正 `data/static-posts.json` |
| 页面移动端横向溢出 | 表格没包裹 | 生成器会自动包 `.table-scroll`；若手改了 HTML 请重建 |
| 正文里某段被误划删除线、链接不渲染 | GFM 把两个孤立的 `~` 配对成 `<del>`（如 `~7 Hz` 与 `(~450M)`） | 用 `\~` 转义其中一个（`\~7 Hz`），或 `~~` 表示真正的删除线；重建后静态页与 SPA 同步生效 |

---

## 10. 扩展与回退

- **扩到更多文章**：无需改代码——`mode=all` 已覆盖 `js/data.js` 的全部文章。
- **回退到白名单**：把 `mode` 改成 `pilot` 并给出 `pilot` 数组，`--sync` 后会清理其余静态页。
- **紧急下线单篇**：加入 `exclude` → 两步 `--sync` → 提交。
- **不启用的能力**：自动候选发布流水线保持关闭（本批次未改 `content-pipeline.yml`）。
