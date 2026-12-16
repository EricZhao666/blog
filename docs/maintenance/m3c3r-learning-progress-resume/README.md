# M3C3-R 证据目录

本目录保存「续读状态有效性与异步生命周期」整改的前后证据与定向回归结果。所有数据均由本地真实 Chromium（Playwright）调用实际 `kmMaybeResume()` / 页面点击处理器测得，未手工编造。

## 文件

| 文件 | 说明 |
| --- | --- |
| `before-resume-state.json` | 基线 `0e845c7` 整改前复现（`validReading` 正常恢复；`absentRecord` / `deletedDuringWait` / `unreadDuringWait` / `doneDuringWait` 仍恢复并提示；`progressUpdatedDuringWait` 仍用 0.4 旧进度；`staleDomAttribute` 仍写入并恢复过期 DOM 进度） |
| `after-resume-state.json` | 整改后同一批场景对照（无效场景 `scrollY=0`、无成功提示；等待期间进度更新为 0.8 时滚动目标 3235.42；旧 DOM 入口 `resumeWrites=[]`） |
| `learning-progress-output.txt` | 专项直跑输出：96/96 PASS（原 84 项断言全部保留 + E 组 12 项） |
| `targeted-core.md` / `targeted-core.json` | 核心定向回归：learning-progress / learning-connections / knowledge-center / tech-navigation，4/4 PASS（105.5 s） |
| `targeted-sw.md` / `targeted-sw.json` | SW 分组回归：test7 / browser / sw-consistency / sw-upgrade，4/4 PASS（158.1 s） |
| `targeted-search-discovery.md` / `targeted-search-discovery.json` | search-discovery 版本断言同步回归：73/73 PASS（28.7 s） |

## 复现说明

- 挂载时序由测试挂起 `window.requestAnimationFrame` 延迟 `scheduleAfterPaint` 的正文工具挂载（`buildReadingTools` 创建 `_readingState`），等待 `.article-detail-body` 与挂起队列出现后再修改 Knowledge 记录，随后释放挂起回调并等待 `#readingProgress` 出现；不依赖随机等待。
- 断言使用 `window.scrollTo` 调用记录核对恢复目标位置（避免页面加载后的布局回流影响 `scrollY` 读数）。