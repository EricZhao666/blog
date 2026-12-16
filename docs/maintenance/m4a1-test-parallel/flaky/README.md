# tech-navigation 只读快照 flaky 复现与整改记录

- 套件：`tests/browser/tech-navigation.spec.js` → `inspectProgressReadOnly`
- 现象：进入技术导航前写入的人工 done/fav 记录，在进入技术导航后读取的
  `Knowledge.snapshot().rows` 与基线不再逐字节一致，断言
  `进入技术导航不得写入或改写任何阅读记录` 偶发失败；PR #64 曾出现同一问题。

## 1. 复现

- 2026-12-16 本地基线 `39ce073`（整改前测试文件，`PW_CHANNEL=chromium`）：
  - 顺序执行 5 次首轮抽样中第 4 次失败（1/5）；
  - 失败快照中目标记录出现 `readState:"done", progress:1`，
    `updatedAt` 比 `manualStateAt` 晚约 5501ms；说明有文章页自身的异步阅读进度写入
    在测试建立基线快照之后提交。
- 随后串行 15 次 + 4 并发 × 4 轮 16 次未再次命中，说明竞态窗口依赖时序；
  不把这次未命中当作已修复，仍按根因整改。

## 2. 根因

文章页挂载时 `buildReadingTools()/updateReadingUi()` 会调用
`Knowledge.scheduleProgress()`，并且 `ResizeObserver → scheduleReadingMeasure()`
会在约 80ms 后再次测量并刷新进度；路由切换时 `router()` 又会调用
`Knowledge.flushProgress()`（不 await）。原测试只等待 `.article-detail-body`
可见就写入 recordView/setReadState/setFlag 并抓基线快照，随后立即跳到技术导航页，
因此文章页的异步进度写入可能在基线快照之后落盘，改写 `progress/updatedAt`，
形成只读快照断言的竞态。

## 3. 整改（仅测试就绪条件，不改生产代码/不放宽断言）

1. 等待 `#readingProgress` 就绪，并显式触发/等待一次阅读进度测量真正调用
   `Knowledge.scheduleProgress()`（异步完成信号），确保文章页自身的定时测量已结束；
2. 在建立基线前显式 `await Knowledge.flushProgress()`，把文章页已有的待写进度落盘并等待完成，
   之后再读取基线快照；
3. 进入技术导航页后、读取 `after` 快照前再次 `await Knowledge.flushProgress()`，
   确保路由切换触发的进度落盘已结束；
4. 保留核心断言 `assert.equal(after.rows, setup.rows, '进入技术导航不得写入或改写任何阅读记录')`
   与 `after.fav && after.state === 'done'`，未删除/放宽任何字段或断言，未增加随机等待/自动重试。

## 4. 整改后验证

- 定向串行 20 次：20/20 PASS（75/75 项，含核心逐字节一致断言）；
- 整改后再抽样 10 次：10/10 PASS（75/75），见 `post-fix-stress.log`；
- 正式配对实验（`tech-navigation+static-posts-seo`）串行 1 次 + 并行 2 次：
  均 75/75 PASS，见 `../pairs/`。
