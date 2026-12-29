# Governance-Q1 合并及基线核验报告

## 1. 前置门禁

| 项目 | 核验结果 |
| --- | --- |
| Governance-Q1 PR | #86 已正式合并（`state=MERGED`） |
| PR 链接 | https://github.com/EricZhao666/blog/pull/86 |
| 合并时间 | `2026-12-29T05:49:07Z` |
| 合并提交（origin/main SHA） | `dcb094ca4205383f449e4887aa4e56086e240ae0` |
| 基线核验时间 | `2026-12-29` |
| 原始 Math-Q1 worktree | 保留原路径与全部未提交改动/Phase 0–4 证据，未写入、未重置 |
| 原始脏工作区 | 未做任何修改 |

`git fetch origin --prune` 后确认 `origin/main == dcb094ca4205383f449e4887aa4e56086e240ae0`；PR #86 head 为 `ff0bd2fd3154080d49d530d1ad27bd930da5ccdc`，merge commit 与 `origin/main` 一致。

## 2. Governance-Q1 生产发布与线上验收

- 生产发布工作流：`pages-artifact-deploy`，run [52459376222](https://github.com/EricZhao666/blog/actions/runs/52459376222)，head SHA `dcb094ca4205383f449e4887aa4e56086e240ae0`，整体结论 `success`。
- 关键 job 全部 `success`：
  - `build-pages-artifact`
  - `package-and-verify-pages-tar`（下载后站点 artifact 与 manifest 一致、官方 `upload-pages-artifact@v5` tar 独立核验）
  - `deploy-github-pages`
  - `live-pages-acceptance`（线上发布验收）
  - `content-gate`、`tests-gate` 四分片、`cross-browser-gate`（Chromium/Firefox/WebKit）、`release-eligibility-gate`

## 3. Governance-Q1 治理基线（最新 main 实测）

在新 worktree（基于 `dcb094c`）上独立复核：

- `python scripts/governance_contracts.py`：退出码 0，五项契约全部 `ok`：
  - `runTestsContract`：L3 语义契约通过，117 套历史身份完整保留，当前 120 套，四分片覆盖 `[31, 29, 30, 30]`，无重复/遗漏。
  - `test68R11Contract`：AST 语义契约通过。
  - `r11L1L2Freeze`：26 个 L1/L2 冻结文件 SHA-256 零差异。
  - `m5cHistoricalEvidence`：历史 M5C 331 文件 / 8,394,309 B / 固定 treeDigest 与历史策略快照（`3dee18d`）一致。
  - `m5cLivePolicy`：当前发布策略语义校验与当前产物逐文件 SHA-256 校验通过。
- `python tests/test70_governance_freeze_contracts.py`：**16/16**（G0 + G1–G15；负向故障注入全部拒绝，合法演进全部通过）。
- `python tests/test68_maintenance_governance.py`：**188/188**（含 N4/N5/N6/N7 治理检查与 P1–P7 R11 专项）。
- 原先阻塞 Math-Q1 Phase 5 的四项结构性锁定已由 Governance-Q1 新治理机制解决，且未跳过或弱化测试：
  - **N4**：旧的固定 56 项资源白名单计数断言，替换为 `verify_live_publish_policy` 的语义校验（schema/分类/路径规范化/无重复/无通配符/目录授权/拒绝边界）。
  - **N5**：旧的要求历史 M5C manifest 与当前策略字节相等断言，替换为历史证据绑定历史策略快照（并与 git `3dee18d` 交叉核验）；当前演进策略走独立实时校验。
  - **P2 / R11 共享文件锁**：`run_tests.py` / `test68` 的旧字节哈希锁替换为 L3 语义契约 + 117 套历史身份清单（tamper-evident digest）。
  - **R11-R2 差异范围锁 / `verify_recompute.py` 覆盖证据**：共享脚本变动不再误伤 R11 冻结证据；复算默认不再覆盖已提交 L1 证据，需显式 `--write-evidence`；`test_w9_04` 校验历史 PR 范围叠加 L1/L2 冻结。
- 原始 Math-Q1 worktree 中 Phase 0–4 证据文件（`formula-audit-manifest.json`、`csp-report-only-math-q1.json/.log`、`katex-provenance.json`、`perf-ondemand-report.json`）均已原样保留，并复制到本 PR 证据目录作为历史基线；本轮重新生成 `*-final` 证据，不复用旧测试结果作为新基线。

## 4. 结论

前置门禁全部满足：PR #86 正式合并、`origin/main` SHA 已核验、Governance-Q1 生产发布与线上验收成功、L1–L4 契约与 G0–G15 全部通过；可以进入 Math-Q1 分支同步与最终交付。
