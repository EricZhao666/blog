# R11 历史冻结证据零差异报告

- 对比基线：`dcb094ca4205383f449e4887aa4e56086e240ae0`
- 执行时间：`2026-12-29`
- 证据文件：
  - `docs/maintenance/math-q1/r11-freeze-final.json`
  - `docs/maintenance/math-q1/governance-contracts-final.json`
  - `docs/maintenance/math-q1/logs/r11-verify-recompute.log`
  - `docs/maintenance/math-q1/logs/r11-watchdog-100.log`

## 1. 目录级零差异

- `git diff --name-only dcb094ca4205383f449e4887aa4e56086e240ae0 -- docs/content/robotics-r11`：**空输出（0 个文件改动）**。
- Math-Q1 未修改 `docs/content/robotics-r11/` 下任何文件（含正文案例、脚本、证据、报告、归档）。

## 2. L1/L2 冻结文件 SHA-256

`scripts/governance_contracts.py` 的 `verify_r11_l1_l2_freeze` 校验 **26 个** L1/L2 冻结文件（R11 仿真、状态机、Watchdog 引擎、独立指标审计、`test_case_r11.py`、`test_alarm_persistence_r11_r1.py`、冻结 CSV/JSON 数据与 R11-R1/R11-R2 报告/证据）：

- 结果：**26/26 一致**，`errors=[]`，`ok=true`。
- `HISTORICAL_R11_RUN_TESTS_SHA256` / `HISTORICAL_R11_TEST68_SHA256` 仅作为历史审计来源记录，不再作为共享文件实时字节锁；117 套历史测试身份由 `docs/maintenance/governance-q1/legacy-117-suites-manifest.json` 的 tamper-evident digest 语义契约保护。

## 3. 独立复算与专项测试

- `python docs/content/robotics-r11/case/verify_recompute.py`：退出码 0：
  - Stage A/B/H：`CASE_R11_R1_VERIFY: PASS`、`exact_json_recompute_match`（33,000 点逐行、152 事件、152 聚合行、mismatchCount=0）。
  - Stage C：红队第二轮 20 项回归全部通过，原 R11-R1 35 项测试文件 SHA 未变。
  - Stage W：`CASE_R11_R2_WATCHDOG_VERIFY: PASS`，Watchdog 100/100 通过、0 skipped。
- `docs/content/robotics-r11/case/test_r11_r2_watchdog.py` 独立执行：**Ran 100 tests in 65.972s，OK**（0 failures / 0 errors / 0 skipped）。
- `tests/test68_maintenance_governance.py` P1–P7 全部通过（`tests/test68` 总计 188/188）：
  - P1 R11-R1 七份正式报告齐全、无本机绝对路径；
  - P2 16 个 R11-R 归档哈希、原 `test_case_r11.py` 0 字节改动、`run_tests` 117 套历史契约与历史 `case-recompute` 未覆盖；
  - P3 R11-R1 冻结指标与基线未篡改；
  - P4 独立审计计数（mismatchCount/pointwiseRowsAudited/eventsCsvRowsAudited）正确；
  - P5 原 R11 10 项测试通过；
  - P6 R11-R1 新增 35 项报警持续性专项通过；
  - P7 两阶段复算与历史完整性验证通过。
- `tests/test70_governance_freeze_contracts.py` 中 G5/G6/G7/G13/G15 证明历史 L1 证据单字节篡改/阈值种子修改/M5C 历史回执篡改被拒绝，同时共享脚本/当前策略合法演进通过。

## 4. 结论

R11 历史冻结证据零差异（26 个冻结文件 SHA-256 全部一致，`docs/content/robotics-r11/` 0 文件改动）；独立复算、Watchdog 100 项专项与 test68 P1–P7 全部通过。
