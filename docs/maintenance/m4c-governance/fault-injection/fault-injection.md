# M4C 故障注入结果（隔离副本）

- 演练环境：临时隔离副本；正式内容未改动（`formalContent.unchanged = True`）
- 结果：**10 / 10 识别**，全部给出检查 code、严重级别与定位。

| # | 故障类别 | 注入位置 | 预期 code | 实际命中 | 严重级别 | 定位信息 | 结论 |
|---|---|---|---|---|---|---|---|
| 1 | 重复 ID | js/data.js | CONTENT_DUPLICATE_ID | CONTENT_DUPLICATE_ID | BLOCKER | `js/data.js[102]` | 识别 ✓ |
| 2 | 无效内部引用 | post:content-drill-post-01 | INTERNAL_LINK_INVALID | INTERNAL_LINK_INVALID | BLOCKER | `post:content-drill-post-01` | 识别 ✓ |
| 3 | 缺失正文 | data/posts/content-drill-post-05.md | POST_MISSING_BODY | POST_MISSING_BODY | BLOCKER | `data/posts/content-drill-post-05.md` | 识别 ✓ |
| 4 | 重复论文 | js/papers.js | PAPER_DUPLICATE_IDENTIFIER | PAPER_DUPLICATE_IDENTIFIER | BLOCKER | `js/papers.js` | 识别 ✓ |
| 5 | 无效学习路线目标 | js/tech-navigation.js#fundamentals | ROUTE_INVALID_TARGET | ROUTE_INVALID_TARGET | BLOCKER | `js/tech-navigation.js#fundamentals/空间描述与运动学.articleIds` | 识别 ✓ |
| 6 | 静态页面遗漏 | posts/content-drill-post-03.html | STATIC_PAGE_MISSING | STATIC_PAGE_MISSING | BLOCKER | `posts/content-drill-post-03.html` | 识别 ✓ |
| 7 | sitemap 不一致 | sitemap.xml | SITEMAP_MISMATCH | SITEMAP_MISMATCH | BLOCKER | `sitemap.xml` | 识别 ✓ |
| 8 | SW 版本不一致 | sw.js | SW_VERSION_MISMATCH | SW_VERSION_MISMATCH | BLOCKER | `sw.js` | 识别 ✓ |
| 9 | 合成数据污染正式产物 | data/search-index.json | FIXTURE_CONTAMINATION | FIXTURE_CONTAMINATION | BLOCKER | `data/search-index.json:1` | 识别 ✓ |
| 10 | 首屏资源预算超限 | index.html | RESOURCE_BUDGET_EXCEEDED | RESOURCE_BUDGET_EXCEEDED | BLOCKER | `index.html` | 识别 ✓ |
