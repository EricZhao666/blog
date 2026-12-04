# Batch M2-A：技术文章静态入口架构

范围：为**三篇试点文章**建立可长期复用的静态页生成体系。
不迁移全站、不改 SPA 架构、不引入前端框架、不改 Pages 配置。

---

## 1. 现有体系调查

| 组件 | 权威源 | 产物 | 所有权 |
|---|---|---|---|
| `scripts/build_content.py` | `js/data.js` + `data/posts/*.md` + `js/user-posts.js` | `js/data.js`（规范化）、`data/search-index.json`、`data/posts/manifest.json`、`feed.xml`、`data/content-links.json` | B 类派生产物唯一清单 `DERIVED_ARTIFACTS` |
| `scripts/split_posts.py` | 同上 | 结构/哈希校验 | 元数据解析实现（`build_content` 复用） |
| `gen_feed.py` | 元数据 | RSS | `--check` 只读 |
| `gen_notes_pages.js` | `js/course-notes.js` + `js/courses.js` | `notes/*.html`、`js/note-slugs.js`、**`sitemap.xml`** | 课程静态页；此前**独占** sitemap |
| `js/app.js` | 运行时 | hash 路由 SPA、`setMeta` / `setCanonical` | 文章身份的唯一交互入口 |
| `sw.js` | 静态资源清单 | 离线缓存（`CACHE` / `CACHE_RT`） | 版本随资产变更递增 |
| `scripts/gate_scope.py` | 变更路径 | content-gate 判定 | 内容优先、未知路径一律检查 |

结论（决定了本轮的设计）：

1. **正文与元数据是同一份权威源**，静态页只是它的派生产物，必须可重建、可校验。
2. **sitemap 是共享产物**：课程生成器已经在写它，文章生成器再写一次就会出现"谁最后跑谁赢"。
3. **文章身份来自 hash 路由 `#/post/<id>`**；静态页只能作为可索引镜像，不能另造一套 id。
4. **SW 缓存版本必须随静态资产变化递增**，否则老访客拿不到新页面。
5. **CI 门禁只装 Python**（`content-gate` 无 `node_modules`），需要一个不依赖 node 的校验入口。

---

## 2. 设计决策

### D1 复用现有 Markdown 安全流水线（不引入框架）

`gen_post_pages.js` 与 `gen_notes_pages.js`、`js/app.js` 使用**同一套**：
`vendor/marked.min.js` 解析 → `DOMPurify`（`SANITIZE_CONFIG` 与 app.js 逐字一致）→ 链接/图片重写。
没有新增运行时依赖，静态页不加载 `js/app.js`。

### D2 试点清单驱动，产物与 ID 一一对应

- 权威清单：`data/static-posts.json` 的 `pilot` 数组（本轮 3 篇）。
- 产物：`posts/<id>.html`（slug 直接取文章 id，避免第二套命名与跳转）。
- 生成器只处理清单内文章；**未登记的文章不生成任何静态页**，也不会出现在 sitemap。

### D3 SPA 侧映射与 canonical

- 生成 `js/post-slugs.js`（`const POST_PAGES = { "<id>": "posts/<id>.html" }`），
  由 `index.html` 在 `app.js` 之前以 `defer` 加载。
- `js/app.js` 的 `updateMetaForRoute('/post/<id>')`：
  已登记 → `canonical` / `og:url` = 静态页；未登记 → 回退站点根（**绝不声明不存在的地址**）。

### D4 Sitemap 统一契约（本轮核心修复）

`scripts/sitemap.js` 是唯一实现：

```
条目 = 首页 + 笔记索引 + 14 篇课程笔记(js/note-slugs.js) + N 篇静态文章(注册表) + feed.xml
```

- **两个入口**：`gen_notes_pages.js`（传入自己算出的课程页）与 `gen_post_pages.js`（传入本次算出的文章页）。
- **按字节相同**：文章条目在合成前统一按路径排序，因此"按日期排序的调用方"和"读注册表的调用方"得到同一份输出。
- **谁最后跑都收敛**，不再出现互相覆盖。
- 重复 URL 直接抛错（不静默去重）；缺失注册表按"该家族暂无静态页"处理（向后兼容 M2-A 之前只有课程）。
- `lastmod` 仍由 `--now` 决定（仓库固定 `2026-10-22`），比较时归一化，避免"每天都要重建"。

### D5 单一文章身份

| 入口 | 身份 | canonical |
|---|---|---|
| `#/post/<id>`（SPA） | 交互版：评论、收藏、知识库、推荐 | 指向 `posts/<id>.html`（仅试点） |
| `posts/<id>.html`（静态） | 可索引镜像，正文 + 导航 + JSON-LD | 指向自身 |

静态页顶部提供「返回全部文章」，页尾固定「交互版（评论、收藏、知识库与相关推荐）→」，
即静态页**不虚构**知识中心能力，只把人送进 SPA。

### D6 双层校验

| 层 | 位置 | 手段 | 特点 |
|---|---|---|---|
| 便宜且必过 | `content-gate` 第 5 步 `scripts/check_static_posts.py` | 注册表里的 `sourceSha256` / `htmlSha256` + sitemap 结构 | 纯 Python，不装 node_modules，秒级 |
| 真实重建 | `tests` 套件 `static-posts-seo` | 真跑 `gen_post_pages.js --check/--sync`，比对逐字节产物 | 覆盖渲染、幂等、失败反例 |

`content-gate` 仍保持"只在相关路径上跑重活"的既有契约；新步骤同样受 `relevant` 控制。

### D7 Service Worker

- `js/post-slugs.js` 加入 `OPTIONAL_ASSETS`（与 `note-slugs.js` 同级，随 `warmOptionalAssets` 预热）。
- `CACHE_VERSION` 递增（`2026-12-03-2` → `2026-12-03-3`）：本次确有静态资产变化（新 HTML + 新 JS + `index.html`）。
- `posts/*.html` 走既有"其他导航 network-first + 运行时缓存"分支，未新增缓存策略。

### D8 内容级修复：表格内的 WikiLink

GFM 表格行的 `|` 会在行内解析之前切断单元格，`[[post:id|显示文本]]` 因此被拆开
（试点文章里 11 处命中，SPA 与静态页都会渲染成字面量）。
本轮在 **`js/app.js` 与 `gen_post_pages.js` 使用同一条规则**修复：

```
只对以 | 开头的行，把 [[post:<id>| 的显示分隔符转义为 \|
```

非表格行的 WikiLink 不受影响（否则扩展匹配不到）。

---

## 3. 源文件与产物关系

```
权威源                               生成器                     产物
────────────────────────────────────────────────────────────────────────────
js/data.js (元数据)  ─┐
data/posts/<id>.md   ─┴─▶ gen_post_pages.js ─┬─▶ posts/<id>.html          (静态页)
data/static-posts.json                       ├─▶ js/post-slugs.js        (SPA 映射)
                       ┌─────────────────────┴─▶ data/static-post-pages.json (注册表: 双哈希)
js/note-slugs.js ──────┤
(课程页列表)           └─▶ scripts/sitemap.js ──▶ sitemap.xml（20 条：17 旧 + 3 新）
js/course-notes.js ──▶ gen_notes_pages.js ──▶ notes/*.html（不重建则字节不变）
```

生成器模式（与 `build_content.py` 对齐）：

| 模式 | 行为 | 退出码 |
|---|---|---|
| `--check`（默认） | 只读比对 HTML / 映射 / 注册表 / sitemap，报告差异 | 0 一致，1 不一致，2 缺依赖 |
| `--dry-run` | 只报告将变更哪些产物 | 0 |
| `--sync` | 原子写入（临时文件 + rename）并清理过期入口 | 0 |
| `--root DIR` | 指定权威源树（测试用） | — |
| `--out-dir DIR` | 指定产物目录（测试用） | — |
| `--now YYYY-MM-DD` | 固定 sitemap `lastmod`（可重复构建） | — |

---

## 4. 兼容边界

| 契约 | 处理 |
|---|---|
| 54 篇文章 / 122 条论文 / 321 个图谱节点 | 未改动任何内容源与索引；`content-check` / `split-check` / `feed-check` 全通过 |
| 文章 ID 与 hash 路由 | 完全保留；`#/post/<id>` 仍是唯一交互身份 |
| RSS | `feed.xml` 未变；静态页只额外声明 `alternate` 链接 |
| 知识中心 / 收藏 / 待读 / 继续阅读 | 仍只在 SPA 内；静态页明确给出交互入口，不宣称离线可用 |
| 搜索 / 推荐 / 反向链接 | 仍由 SPA 运行时提供；静态页不伪造这些数据 |
| 课程静态页 | `notes/*.html`、`js/note-slugs.js` 字节未变（本次重建零差异） |
| Hash 路由不生成静态页 | 生成器只写 `posts/<id>.html`；sitemap 断言禁止 `#` |
| SW | 版本递增；缓存策略未改 |
| Pages / 自动合并 | 未触碰 |

---

## 5. 失败语义

| 场景 | `--check` | `content-gate` |
|---|---|---|
| 正文改了但静态页没重建 | `[FAIL] 正文...` + `exit 1` | 失败（`sourceSha256` 不匹配） |
| 手改生成物 / 半途写坏 | `[FAIL] 产物与当前正文不一致` | 失败（`htmlSha256` 不匹配） |
| 文章移出试点 / 被删除 | 缺正文 → 失败；`--sync` 清理过期 HTML | 失败（注册表引用不存在 / 过期入口） |
| sitemap 重复或含 hash | 合成时抛错 | 失败 |
| 缺 `node_modules` | `exit 2`（BLOCKED，不伪装成功） | 不适用（gate 用 Python 层） |

---

## 6. 扩展到全部文章

1. 在 `data/static-posts.json` 的 `pilot` 追加 id（可分批）。
2. `node gen_post_pages.js --sync --now <固定日期>` 生成；`sitemap.xml` 自动扩容。
3. 提交 `posts/`、`js/post-slugs.js`、`data/static-post-pages.json`、`sitemap.xml`。
4. CI 现有两层校验自动覆盖，无需改门禁。

需要注意的规模问题（本轮实测提示）：

- 当前 3 篇 HTML 合计约 67 KB；54 篇按同样密度约 1.2 MB，仓库可接受，但需分批评审。
- 生成耗时线性增长（3 篇约 1.5 s，Node + jsdom 主导），54 篇预计 < 30 s，仍在 gate 分钟级预算内。
- 静态页与 SPA 的 canonical 只对已登记文章生效，分批发布不会产生"半套 canonical"。
