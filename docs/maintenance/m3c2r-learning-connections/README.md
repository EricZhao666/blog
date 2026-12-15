# M3C2-R 证据目录

本目录保存「学习关联目标权威性与降级语义」整改的前后证据。所有数据都由本地真实 Chromium 与真实仓库产物测得，没有手工编造。

## fixtures/

| 文件 | 来源 | 用途 |
| --- | --- | --- |
| `posts-r5-225611b.json` | `git show 225611b:js/data.js` 的 POSTS 投影（78 篇，保留 id/title/date/series/category/tags/excerpt） | 复现「旧 POSTS + 新索引」 |
| `content-links-r5-225611b.json` | `git show 225611b:data/content-links.json` 原样 | 复现「新论文 + 旧索引」 |
| `content-links-cc2908e.json` | `git show cc2908e:data/content-links.json` 原样（PR #62 合并提交） | 复现「历史索引缺 labs」 |

投影只裁剪字段、不改 id 集合：`fingerprintPosts()` 只按 id 排序拼接计算指纹，因此 `posts-r5-225611b.json` 与 R5 索引自身的 post 指纹一致（`eb46695d`），可与真实 R5 索引配对使用。已核对：78 个 id 与 R5 索引的 post 节点集合完全相同。

## 证据文件

| 文件 | 说明 |
| --- | --- |
| `before-authority.json` | M3C2-R 整改前四个反例的真实 DOM 观测结果 |
| `after-authority.json` | M3C2-R 整改后同一批反例的真实 DOM 观测结果 |
| `before-partial.json` | M3C2-R2 整改前（`01d60fa`）：部分关联仍标 ready、失效引用仍标「正文显式引用」、缺 `byTarget` 被当成 0 篇 |
| `after-partial.json` | M3C2-R2 整改后同一批场景：部分关联降级、来源分为「索引记录 / 正文显式引用」、结构损坏返回无法确认 |
| `targeted-tests.json` / `.md` | M3C2-R 的 12 套定向回归（380.5s，全部 PASS） |
| `targeted-tests-r2.json` / `.md` | M3C2-R2 的 6 套定向回归（263.7s，全部 PASS） |
| `search-eval-after-m3c2r.json` | 冻结 58 条查询的 internal / UI 口径 |
| `search-dom-after-m3c2r.json` | 同一评测集的真实 DOM 三口径 |
| `rank-invariance.json` | 与 M3C-2 结果逐条对比：internal / UI / DOM rank 变化均为 0 |

`before-partial.json` 由 `01d60fa` 的独立 worktree 测得（`--root` 指向该基线，主工作区不受影响），`after-partial.json` 由当前代码测得；两边跑的是同一份探针场景。

## 复现命令

```bash
git show 225611b:js/data.js > /tmp/r5-data.js          # R5 历史 POSTS
git show 225611b:data/content-links.json > /tmp/r5-index.json
git show cc2908e:data/content-links.json > /tmp/cc62-index.json
node tests/browser/learning-connections.spec.js        # F 组反例
node tests/browser/search-eval.js --root . --out out.json
node tests/browser/search-dom-eval.js --root . --out dom.json
```