# Math-Q1 最终交付与 PR 链接

## PR 信息

- **Math-Q1 PR**：https://github.com/EricZhao666/blog/pull/87
  - 分支：`fix/math-q1-rendering` → `main`
  - 状态：**OPEN**（不自动合并，不修改 `main`，不启动 R12/M5E/其他独立建设阶段）
- **前置 Governance-Q1 PR**：https://github.com/EricZhao666/blog/pull/86
  - 合并时间：`2026-12-29T05:49:07Z`
  - merge commit / 基线：`dcb094ca4205383f449e4887aa4e56086e240ae0`
  - 生产发布 run：https://github.com/EricZhao666/blog/actions/runs/52459376222 （`success`，含 `deploy-github-pages` 与 `live-pages-acceptance`）
- **代码/证据交付提交**：`035995a0189c8bf1d9e1c6f843b4f506261b288f`
- **最终 HEAD SHA**：以 PR #87 描述中的 `Final Head SHA` 字段为准（本文件最终提交推送后由 `git rev-parse HEAD` 写入 PR 描述与验收评论；Git 提交无法自引用自身哈希）。

## 交付物索引（`docs/maintenance/math-q1/`）

1. 治理基线核验：`GOVERNANCE_Q1_MERGE_AND_BASELINE_VERIFICATION.md`
2. 分支同步与冲突：`BRANCH_SYNC_AND_CONFLICT_RESOLUTION_REPORT.md`
3. 全站逐公式审计：`FORMULA_AUDIT_FINAL_REPORT.md`、`formula-audit-final.json`、`formula-audit-final.csv`
4. 修复前后截图：`SCREENSHOTS_BEFORE_AFTER.md`、`screenshots/before-*.png`、`screenshots/after-*.png`
5. 三浏览器数学渲染：`THREE_BROWSER_MATH_RENDERING_REPORT.md`
6. CSP、安全与离线：`CSP_SECURITY_AND_OFFLINE_REPORT.md`、`csp-report-only-final.json`、`csp-report-only-final.log`
7. 性能与资源预算：`PERFORMANCE_AND_RESOURCE_BUDGET_REPORT.md`、`performance-budget-final.json`、`perf-ondemand-final.json`、`artifact-manifest-final.json`、`artifact-verification-final.json`
8. 120 套回归与远程 CI：`FORMAL_REGRESSION_120_AND_REMOTE_CI_REPORT.md`、`logs/`
9. R11 历史冻结零差异：`R11_HISTORICAL_FREEZE_ZERO_DIFF_REPORT.md`、`r11-freeze-final.json`
10. PR 链接及最终 SHA：本文件 + PR #87 描述

## 最终验收摘要

- Governance-Q1 基线：`governance_contracts` 五项全 `ok`；`governance-freeze-contracts` 16/16；`maintenance-governance` 188/188；R11 冻结证据 26 文件零差异。
- 数学渲染：150 篇文章、14 篇课程笔记、32 篇受影响文章、850/850 公式渲染；850/850 静态/SPA/Chromium 逐条验证；无公式文章/笔记零误渲染；强调破坏 0；四种分隔符完整支持。
- 正式套件：120 套（117 历史 + `governance-freeze-contracts` + `math-markdown` + `math-rendering`）；四分片 31/29/30/30；远程 CI 四分片全量、content-gate、Chromium/Firefox/WebKit 三引擎全部 `success`。
- 安全：严格 CSP 无 `unsafe-inline`；KaTeX `trust=false`；无公式页零 KaTeX/CSS/字体请求；SW 安装零数学预下载；静态 MathML 可读；离线/无 JS 通过；KaTeX 0.19.4 16 文件含 MIT 许可证哈希全验证。
- 性能：首屏 JS 实测 609,151 B / 640,000 B（余量 30,849 B）；当前产物 397 文件 / 10,346,315 B / treeDigest `a4e0061b05fad4b57390e47737489321e4149da1ab8dd2b54a75fe2109bb21d3`，策略 SHA-256 `5a0c4d018a7b77b056016e7112083bf4c41c2d6d746eeb268661aebc3cd2c9e2`。
- 最终状态：**MATH_Q1_PR_READY**

## Math-Q1-R1 修复更新（2026-12-30）

- 独立解析器审查发现缩进代码块 `$$...$$`/`\[...\]` 数学渲染回归，状态调整为 `MATH_Q1_REPAIR_REQUIRED` 后已完成局部修复（基于前置 HEAD `7230025a292770f7bc9a4d670a644fc068b8ca0f`）：`js/math-markdown.js` 改用 marked Token 上下文掩码真实代码区域，修复缩进/Tab/嵌套列表与引用块代码块误渲染。
- 本次修复提交：`990405e51c59be19d43425aa80d4480dbc1b6b23`；完整 R1 报告与证据见 `docs/maintenance/math-q1-r1/`（根因与最小复现、修复前后 Token/HTML/DOM 对照、M01–M12、全站 850 公式与 516 代码块完整性、三浏览器/安全/性能、R11 冻结零差异、远程 CI 结果）。
- SW/APP 版本同步为 `2026-12-30-1`，当前产物 397 文件 / 10,356,177 B / treeDigest `e1ca0e95d9a667525e82bd041f6544eac7ebc5681e6852c12e2a654cea124f0e`；首屏 JS 609,151/640,000 B；R11 26 个冻结文件与 Governance-Q1 核心契约零修改。
- PR #87 保持 **OPEN**，不自动合并、不修改 `main`；本轮最终状态：**MATH_Q1_FINAL_PR_READY**（PR #87 新最终 HEAD SHA 记录于 PR 描述与验收评论）。
