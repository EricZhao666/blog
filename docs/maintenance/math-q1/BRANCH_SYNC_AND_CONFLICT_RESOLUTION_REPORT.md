# Math-Q1 分支同步与冲突处理报告

## 1. 同步方式

- 旧 Math-Q1 基线：`8543c3417164104fb7c57bcd6c7679ae13d659a3`
- 新基线：`dcb094ca4205383f449e4887aa4e56086e240ae0`（Governance-Q1 合并后的 `origin/main`）
- 在独立新 worktree 中基于最新 `origin/main` 重新应用 Math-Q1 源码与资源，手工合并全部共享治理文件；原始 Math-Q1 worktree 与其未提交改动、原始脏工作区均保持只读/未修改。
- 分支最终推送为 `origin/fix/math-q1-rendering`，独立 Math-Q1 PR 保持 OPEN，不修改 `main`。

## 2. 共享文件冲突处理

| 文件 | 处理结果 |
| --- | --- |
| `scripts/run_tests.py` | 保留 Governance-Q1 的 118 套基线（全部 117 套历史身份 + `governance-freeze-contracts`），新增 `math-markdown`（`tests/test71_math_markdown.js`）与 `math-rendering`（`tests/browser/math-rendering.spec.js`），最终 **120 套**；`content`/`browser` 分组同步登记；保留 `EXPLICIT_SERIAL` 与 `maintenance-governance`。未恢复任何旧字节哈希锁。 |
| `tests/test68_maintenance_governance.py` | 保留 Governance-Q1 全部 188 项检查与动态语义断言（C1–C6 非固定字节、E/F/I `>=` + 契约、N4/N5/N6/N7 语义/双轨校验、P1–P7）。仅扩展 Math-Q1 注册与文档检查（E1/E5/F21/I17/N11：`>=120`、`math-markdown`/`math-rendering`、README/矩阵登记）。未恢复固定 56 项白名单或历史策略字节相等断言。 |
| `scripts/pages_publish_policy.json` | 保留 Governance-Q1 严格默认拒绝白名单结构与类别约束；新增 Math-Q1 资源 18 项（`js/math-markdown.js`、`js/math-render.js`、`vendor/katex.min.js`、`vendor/katex.min.css`、13 个 WOFF2 字体、`vendor/katex.LICENSE.txt`），全部为规范化显式路径、无通配符、分类与目录前缀授权一致。当前 `explicitFiles=74`、`rootFiles=8`，`policySha256=5a0c4d018a7b77b056016e7112083bf4c41c2d6d746eeb268661aebc3cd2c9e2`。 |
| `README.md` | 保留 Governance-Q1 118 套说明与历史记录，更新为 **120 套正式回归**（含 `governance-freeze-contracts`、`math-markdown`、`math-rendering`），首屏 JS 使用本轮重新实测值 **609,151 B / 640,000 B（余量 30,849 B）**。 |
| `docs/maintenance/M4C_TEST_MATRIX.csv` | 保留 Governance-Q1 `governance-freeze-contracts` 行；新增 `math-markdown`（`tests/test71_math_markdown.js`）与 `math-rendering`（`tests/browser/math-rendering.spec.js`）两行，矩阵 120 行与注册表 120 套一致、无重复。 |
| `.github/workflows/cross-browser.yml` | 保留三引擎 M5D 跨浏览器门禁；在每个 engine job 追加 `node tests/browser/math-rendering.spec.js --engines=${{ matrix.engine }}`。 |
| `tests/browser/publishing-boundary.spec.js` | 不弱化 P8：仅将写死的旧产物计数 378/379（及 331 标签）改为从当前实时白名单 manifest 动态计算 `manifestPaths.length`，仍严格校验 `.nojekyll` 缺省排除负例、白名单全部文件正例、逐文件 SHA-256/treeDigest、未知隐藏文件拒绝与 workflow `include-hidden-files: true`。历史 M5C 331 文件证据由 L1/Governance 另行不可变校验。 |
| `tests/browser/learning-connections.spec.js`、`learning-progress.spec.js`、`search-discovery.spec.js` | 按既有每次 SW 版本递增惯例，将本轮 `CACHE_VERSION` 精确断言更新为 `2026-12-29-1`（仍为精确版本断言，未放宽）。 |
| `sw.js` / `tests/browser/sw.spec.js` / `tests/browser/runtime-reliability.spec.js` | Math-Q1 按需数学资源将 `RUNTIME_CACHE_CAP` 由 120 调整为 160（给按需数学脚本/CSS/字体留出运行期缓存余量）；容量专项同步改为写入 170 条并严格断言上限 160 与最旧淘汰/最新保留；运行期缓存上限断言同步为 160。`sw-baseline.json` 刷新为当前 50 资产 / 3,069,553 B / `assetDigest=8312c506...`。 |
| `css/style.css` | 内联公式容器 `.math-inline` 增加 `display:inline-block; max-width:100%; overflow-x:auto`，修复无 JavaScript 静态页在 390px 视口下长行内公式导致整页横向溢出的问题（`static-posts-seo` S5.2 390px 全站 150 篇由 1 篇溢出修复为 0；`math-rendering` 三浏览器移动端仍通过）。 |
| `tests/browser/publishing-boundary.spec.js`（Python 解析） | 在 Windows 上默认 `python3` 会命中系统商店别名，改为 `process.platform === 'win32' ? 'python' : 'python3'`，Linux/CI 默认行为不变；未改变任何断言。 |

## 3. 测试重命名与引用同步

- `tests/test70_math_markdown.js` 重命名为 `tests/test71_math_markdown.js`，避免与 Governance-Q1 的 `tests/test70_governance_freeze_contracts.py` 冲突。
- 同步更新：`scripts/run_tests.py`、`docs/maintenance/M4C_TEST_MATRIX.csv`、README 说明及最终证据文档；全仓库无遗留 `test70_math_markdown` 引用。

## 4. 零改动边界

- `docs/content/robotics-r11/` 相对 `dcb094ca4205383f449e4887aa4e56086e240ae0` 差异文件数：**0**。
- 历史 R11 L1/L2 26 个冻结文件 SHA-256 全部一致；R11 冻结证据零差异。
- 未恢复旧的共享文件字节哈希锁、固定 56 项资源白名单断言或历史策略与当前策略字节相等断言。

## 5. 冲突后验证摘要

- 正式套件：120 套（117 历史 + `governance-freeze-contracts` + `math-markdown` + `math-rendering`）。
- 四分片：31 / 29 / 30 / 30，合计 120，无重复/遗漏。
- Governance 故障注入：`governance-freeze-contracts` 16/16；`maintenance-governance` 188/188。
- 数学专项：`math-markdown` 6/6；`math-rendering` Chromium 15/15、Firefox 11/11、WebKit 11/11。
