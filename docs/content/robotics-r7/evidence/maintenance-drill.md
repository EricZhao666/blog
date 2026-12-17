# M4C 隔离内容扩展演练与故障注入结果

- 演练日期: 2026-12-17
- 结论: **PASS**

## 模拟 Content-R 发布

| 项目 | 演练前 | 演练后 | 增量 | 期望增量 |
|---|---:|---:|---:|---:|
| 文章 | 102 | 114 | +12 | +12 |
| 论文 | 242 | 272 | +30 | +30 |
| 图谱节点 | 489 | 531 | +42 | +42 |
| 静态文章页 | 102 | 114 | +12 | +12 |
| sitemap | 119 | 131 | +12 | +12 |

- 新增标签: 内容治理演练、Content-R7；新增论文分类: 内容治理演练；新增学习路线关联: 12 篇
- 演练后内容审计唯一阻断: 首屏 JS 资源预算超限（557470 B / 640000 B，超出 -82530 B，归因: 内容自然增长）
- 隔离 SW 版本已按发布步骤更新为 2026-12-17-4，派生产物重建后无其他阻断
- 正式内容库演练前后稳定 ID 摘要与规模不变: **是**

## 故障注入（10/10 识别）

| # | 故障 | 期望 code | 识别 | 定位 |
|---:|---|---|---|---|
| 1 | 重复 ID | CONTENT_DUPLICATE_ID | PASS | js/data.js[114] |
| 2 | 无效内部引用 | INTERNAL_LINK_INVALID | PASS | post:content-drill-post-01 |
| 3 | 缺失正文 | POST_MISSING_BODY | PASS | data/posts/content-drill-post-05.md |
| 4 | 重复论文 | PAPER_DUPLICATE_IDENTIFIER | PASS | js/papers.js |
| 5 | 无效学习路线目标 | ROUTE_INVALID_TARGET | PASS | js/tech-navigation.js#fundamentals/空间描述与运动学.articleIds |
| 6 | 静态页面遗漏 | STATIC_PAGE_MISSING | PASS | posts/content-drill-post-03.html |
| 7 | sitemap 不一致 | SITEMAP_MISMATCH | PASS | sitemap.xml |
| 8 | SW 版本不一致 | SW_VERSION_MISMATCH | PASS | sw.js |
| 9 | 合成数据污染正式产物 | FIXTURE_CONTAMINATION | PASS | data/search-index.json:1 |
| 10 | 首屏资源预算超限 | RESOURCE_BUDGET_EXCEEDED | PASS | index.html |
