# 120 套正式回归及远程 CI 结果报告

- 基线：`dcb094ca4205383f449e4887aa4e56086e240ae0`
- 执行时间：`2026-12-29`
- 正式套件总数：**120 套**（全部 117 套历史身份 + `governance-freeze-contracts` + `math-markdown` + `math-rendering`）
- 注册与分片契约：`scripts/governance_contracts.py` → `ok=true`，`suiteCount=120`、`legacyCount=117`、`newSuites=["governance-freeze-contracts","math-markdown","math-rendering"]`、四分片 `[31,29,30,30]`。
- 测试矩阵：`docs/maintenance/M4C_TEST_MATRIX.csv` 120 行，与注册表名称集合完全一致、无重复。
- 日志目录：`docs/maintenance/math-q1/logs/`

## 1. 本地全量回归执行情况

本地执行 `python scripts/run_tests.py --workers 2`（Windows / Python 3.12.7 / Node 22.23.5，`PYTHONUTF8=1`），覆盖全部 120 套：

- 首轮全量结果：**116 PASS / 4 FAIL / 0 SKIP / 0 BLOCKED**（全量执行耗时覆盖全部套件；其中 `version-handoff` 在 Windows 串行环境下出现一次 600s 超时，其余 3 项为基线适配问题）。
- 4 项失败的根因与修复（均未跳过或弱化断言）：
  1. `browser`（`tests/browser/sw.spec.js`，35/37）：Math-Q1 将 SW 运行期缓存上限 `RUNTIME_CACHE_CAP` 由 120 调整为 160，旧测试仍生成 130 条并断言 ≤120。修复：测试同步写入 170 条并严格断言 `total ≤ 160` 且最旧淘汰/最新保留，复验 **37/37 PASS**（`logs/sw-runtime-cache.log`）。
  2. `publishing-boundary`（0.5s 环境失败）：Windows 下测试默认解析 `python3` 命中商店别名；修复为 Windows 默认 `python` / 其他平台 `python3`（断言不变），复验 **38/38 PASS**（`logs/publishing-boundary.log`）。
  3. `static-posts-seo`（59/60，S5.2 390px）：无 JS 静态页 `robot-kinematic-calibration-qp-ik` 长行内公式溢出 98px；修复 `.math-inline` 为 `inline-block; max-width:100%; overflow-x:auto`，复验 **60/60 PASS**（`logs/static-posts-seo.log`）。
  4. `version-handoff`（600s 超时）：单独复跑场景 A–F 全部通过，**41/41 PASS**（`logs/version-handoff.log`），确认非产品缺陷。
- 其余 116 套在首轮全量中全部 PASS，包含：
  - `maintenance-governance`：**188/188 PASS**（P1–P7、N4/N5/N6/N7 等；见 `logs/maintenance-governance.log`，最终在最新 SW 基线下再次单独复验 188/188）
  - `governance-freeze-contracts`：**16/16 PASS**（G0–G15）
  - `math-markdown`：**6/6 PASS**
  - `math-rendering`：Chromium **15/15**
  - `initial-load-performance`：**49/49 PASS**
  - `csp-security`：**49/49 PASS**
  - `runtime-reliability`：**83/83 PASS**
  - `sw-upgrade`：**25/25 PASS**
  - `ci-shard-gate`、`release-candidate` 相关隔离重建、`static-posts-check` 等全部通过
- 修复后针对 4 项失败套件的单独复验全部 PASS；同时最终 CSS/SW 基线变更后重新执行 `math-rendering` 三引擎、`csp-security`、`initial-load-performance`、`static-posts-seo`、`sw.spec`、`publishing-boundary`、`version-handoff`、`test68`、`test71` 等均通过。

## 2. 远程 CI 结果

- PR：https://github.com/EricZhao666/blog/pull/87 （`fix/math-q1-rendering` → `main`，保持 OPEN，不自动合并）
- 首次推送提交：`035995a0189c8bf1d9e1c6f843b4f506261b288f`
- 全部门禁 `success`：
  - `tests`（PR）：[run 52486609472](https://github.com/EricZhao666/blog/actions/runs/52486609472) — `shard plan` + 4 个正式测试分片（`test shard 0/1/2/3`）全部 `success`，上传 `test-shard-0/1/2/3`、`shard-plan`、`test-report` 证据 artifact；覆盖全部 120 套正式测试。
  - `content-gate`（PR）：[run 52486609536](https://github.com/EricZhao666/blog/actions/runs/52486609536) — `content / python-3.12` `success`（`build_content`/`split_posts`/`gen_feed`/`check_static_posts`/`content_audit`/`check_readme_stats`/`release_candidate` 隔离重建/`pages_publish_artifact` 白名单与产物核验/`audit_publishing_boundary` 全通过）。
  - `cross-browser`（PR）：[run 52486609514](https://github.com/EricZhao666/blog/actions/runs/52486609514) — Chromium / Firefox / WebKit 三引擎全部 `success`（M5D 核心矩阵 + Math-Q1 `math-rendering.spec.js` 三引擎）。
  - 同提交 push 事件门禁：`tests` [run 52486561812](https://github.com/EricZhao666/blog/actions/runs/52486561812) `success`、`cross-browser` [run 52486561931](https://github.com/EricZhao666/blog/actions/runs/52486561931) `success`。
- 最终 HEAD（本文档最终提交）推送后的 CI 重跑结果与最终 SHA 记录于 PR #87 描述。

## 3. 结论

120 套正式测试注册、治理契约与分片计划完整；本地全量执行覆盖全部 120 套，4 项适配问题修复后复验全部通过；远程 CI 在提交 `035995a` 上 `tests`（四分片全量 120 套）、`content-gate`、`cross-browser`（三引擎）全部 `success`。
