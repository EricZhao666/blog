# Math-Q1-P：生产发布与最终线上验收报告

- **阶段状态**：`MATH_Q1_PRODUCTION_ACCEPTED`（Math-Q1 建设阶段正式关闭）
- **验收时间（UTC）**：2026-12-30
- **生产地址**：https://ericzhao666.github.io/blog/
- **报告分支**：`maintenance/math-q1-production-acceptance`（基于 `main` 合并提交 `f81dc5d` 创建，未修改 `main`）
- **证据目录**：`docs/maintenance/math-q1-production/`
- **边界声明**：本轮仅执行合并后的生产发布与线上验收；不启动 Math-Q1-R2，不修改 `main`，不自动启动 R12 或其他独立任务；等待用户确认后恢复 Content-R12。

---

## 1. 合并核验（PR #87）

| 检查项 | 核验结果 | 证据 |
| --- | --- | --- |
| PR #87 状态 | `MERGED`（`merged=true`，`merged_at=2026-12-30T02:47:11Z`） | `pr87-merge.json` |
| PR #87 链接 | https://github.com/EricZhao666/blog/pull/87 | — |
| PR #87 审核最终 HEAD | `ea4ede4cc959f6c86ac828156e5df491842f7c8a` | `pr87-merge.json` |
| **PR #87 合并 SHA（merge commit）** | **`f81dc5da1a5d33f6de8759548e5091f4fdaa0005`** | `pr87-merge.json` |
| 最新 `origin/main` SHA | `f81dc5da1a5d33f6de8759548e5091f4fdaa0005`（与合并提交一致，无后续新提交） | `git rev-parse origin/main` |
| 合并树与 PR 审核 HEAD 树 | 完全一致（`git diff ea4ede4 f81dc5d` 为空） | 合并未引入版本/摘要漂移 |
| PR 前序基线 | `7230025a292770f7bc9a4d670a644fc068b8ca0f`（Math-Q1 Phase 5）→ R1 `990405e` | — |

---

## 2. 生产部署与自动发布流程（M5C-P）

| 检查项 | 核验结果 |
| --- | --- |
| 自动发布触发 | `pages-artifact-deploy` 工作流由 `push` 到 `main` 自动触发（event=`push`，head SHA=`f81dc5d`，run number 11） |
| **生产部署 Run ID** | **`52665632506`** |
| Run 链接 | https://github.com/EricZhao666/blog/actions/runs/52665632506 |
| Run 整体结论 | `success`（started `2026-12-30T02:47:14Z`，completed `2026-12-30T02:59:43Z`） |
| 门禁作业 | `content-gate`、`tests-gate`（4 分片 + shard plan + node-22/python-3.12）、`cross-browser-gate`（Chromium/Firefox/WebKit）、`build-pages-artifact`、`package-and-verify-pages-tar`、`release-eligibility-gate` 全部 `success` |
| **deploy-github-pages** | `success`（job 162989487622）https://github.com/EricZhao666/blog/actions/runs/52665632506/job/162989487622 |
| **live-pages-acceptance** | `success`（job 162989630100）https://github.com/EricZhao666/blog/actions/runs/52665632506/job/162989630100 |
| GitHub Pages Deployment | Deployment id `8948522987`，`sha=f81dc5da1a5d33f6de8759548e5091f4fdaa0005`，`environment=github-pages`，最新状态 `success`（`2026-12-30T02:59:29Z`） |
| GitHub Pages 设置 | `build_type=workflow`、`source.branch=main`、`https_enforced=true`、`status=built` |
| 实际生产发布 SHA | `f81dc5da1a5d33f6de8759548e5091f4fdaa0005`，与最新 `origin/main` 完全一致（生产回执 `commitSha`、Deployment API、Run head SHA 三处一致） |
| 是否绕过发布门禁 | 否；未手动触发或绕过现有发布门禁，全部由 M5C-P 自动流程完成 |

- 证据：`deploy-run.json`、`deploy-jobs.json`、`deployments.json`、`deployment-statuses.json`、`pages-settings.json`、`production-receipt.json`、`live-verification.json`。

---

## 3. 实际线上版本与资源完整性

### 3.1 可信生产回执（M5C-P-A 自动生成）

- 回执文件：`production-receipt.json`（`liveVerified=true`，`verifiedAt=2026-12-30T02:59:39+00:00`，`runId=52665632506`）
- `commitSha=f81dc5da1a5d33f6de8759548e5091f4fdaa0005`
- **APP/CACHE 版本**：`APP_VERSION=2026-12-30-1`、`CACHE_VERSION=2026-12-30-1`
- **授权文件数**：**397**（与预期一致）
- **总大小**：**10,356,177 B**（与预期一致）
- **treeDigest**：**`e1ca0e95d9a667525e82bd041f6544eac7ebc5681e6852c12e2a654cea124f0e`**（与 PR 构建参考一致）
- **发布策略**：`scripts/pages_publish_policy.json` SHA-256 `5a0c4d018a7b77b056016e7112083bf4c41c2d6d746eeb268661aebc3cd2c9e2`（manifest `policySha256`、仓库策略文件、live CSP/策略证据一致）
- **合并构建差异**：无。合并提交树与 PR 审核 HEAD `ea4ede4` 树一致；同次构建 manifest 与 PR #87 中 `docs/maintenance/math-q1-r1/artifact-manifest-r1.json` 逐文件 `(path, sha256, size)` 完全一致（397/397）。无需解释版本或摘要差异。

### 3.2 独立线上全量核验（不受工作流自身结论替代）

在报告分支独立执行 `scripts/verify_live_pages.py`（使用同次构建 manifest，`--expected-sha f81dc5d`，`--run-id 52665632506`，HTTPS 生产地址）：

- **授权资源**：397/397 全部 HTTP 200 且 SHA-256 与 manifest 一致（0 失败、0 漂移；CDN 传播第 1 次尝试即收敛到 `2026-12-30-1` 版本与全部哈希）
- **禁止发布资源**：历史 16 个非运行时路径 16/16 返回 404；额外 7 个未授权路径 7/7 返回 404（自定义 404 页正常）
- **首页 / 代表性静态页**：首页 200 且 `#app` 正常；`smart-manufacturing-joint-simulation-case`、`robot-kinematic-calibration-qp-ik`、`multiaxis-flexible-servo-motion-vibration-case` 静态页 200 且结构完整
- **RSS / Sitemap**：`feed.xml` 200，150 items（预期 150）；`sitemap.xml` 200，167 URLs（预期 167）
- **独立验收结论**：`ok=true`、`errors=[]`（`independent-live-verification.json`、`independent-production-receipt.json`）
- **工作流线上验收**：`live-verification.json` 同步显示 397/397、16/16、7/7、150、167 全部通过
- **Artifact tar 核验**：下载的 GitHub Pages artifact 解包后 397 文件 / 10,356,177 B / treeDigest `e1ca0e95...`，逐文件哈希与 manifest 完全一致，`.nojekyll` 存在且无缺失/多余/符号链接（`tar-verification.json`、`downloaded-site-verification.json`）

---

## 4. 线上数学公式验收（850 条）

证据：`production-live-acceptance.json`、`math-feature-verification.json`

### 4.1 32 篇含公式文章与 850 条公式

| 验核项 | 结果 |
| --- | --- |
| 含数学公式文章 | **32/32** 可访问（HTTP 200） |
| 线上静态页公式节点 | **850 / 850**（每篇 `[data-math-tex]` 数量与 R1 审计清单一致，原始 LaTeX 逐条完全一致） |
| 静态 MathML | 850 / 850 含原生 `<math>`，0 个 `data-math-error`，0 个公式内 `<em>`，0 个公式内联 style |
| 静态页原始 LaTeX 泄漏 | 0（去除 `pre/code/math/annotation` 后无 `\frac/\mathbf/\boldsymbol/\begin/...` 或 `$$` 泄漏） |
| 静态页代码块内数学节点 | 0（32 篇共 58 个 `pre code`；代码原文保持） |
| **SPA 逐篇一致性** | **32/32** 全部通过：850/850 公式重新渲染，KaTeX=850、MathML=850、`data-math-rendered=1`=850；TeX 列表与静态页完全一致；0 错误、0 零高度、0 em、0 泄漏、0 代码块内数学节点、0 CSP 违规 |
| 代表性文章公式 | R10 `robot-kinematic-calibration-qp-ik` 43/43；R8 `rotating-machinery-vibration-envelope-order-analysis` 4/4；R11 `multivariate-timeseries-correlation-lag-analysis` 37/37；M5A `multiaxis-flexible-servo-motion-vibration-case` 71/71；全部 0 错误/0 泄漏 |

### 4.2 机器人几何误差线性化与可辨识性分析

文章 `robot-kinematic-calibration-qp-ik`（线上静态页）：

- 章节”几何误差线性化模型与可辨识性分析”存在；正文包含”奇异值分解（SVD）”、”Levenberg-Marquardt（LM）”、可辨识性说明。
- 关键公式全部渲染（KaTeX + MathML，高度>0，无错误）：
  - 几何误差线性化模型 `ΔP = Φ Δξ + E`；
  - SVD 分解 `Φ = U Σ V^T`；
  - 奇异值剔除准则 `σ_j < τ_svd`；
  - LM 正则化正规方程 `(Φ^T W Φ + λ I) ...`；
  - 可观测量指标 `O_1`、`O_2`；
  - 阻尼 QP-IK 分段阻尼函数 `\begin{cases}`（含 `<mtable>` 表格结构）。
- 上下标：43 条公式中 31 条含 `_`/`^`，MathML 中共 94 个 `msub/msup/msubsup`。

### 4.3 矩阵、SVD、LM、分段函数、上下标

- **矩阵**：`motion-trajectory-differentiation-vibration-features` 35 条公式全部渲染，含 `\begin{bmatrix}` 公式，MathML 中 `mtable` 存在、KaTeX 矩阵显示正常。
- **SVD / LM**：机器人标定文章中 `UΣV^T`、`σ_j < τ_svd` 与 LM 正则化迭代公式均正确渲染（同上）。
- **分段函数**：`robot-kinematic-calibration-qp-ik` 1 条 `cases`、`dynamic-motion-planning-cbf-collision-avoidance`（28/28 公式）1 条 `cases`，均渲染为 `mtable` 且高度正常。
- **上下标**：机器人文章 31 条公式含上下标（94 个 MathML 上下标节点），渲染正常。
- 以上页面均 0 错误、0 零高度、0 可见 LaTeX 泄漏、0 CSP 违规。

### 4.4 主题、移动端、编辑器与代码块

- **深色/浅色主题**：线上 `robot-kinematic-calibration-qp-ik` 切换 `#themeToggle` 后 `data-theme=dark`，公式文字色由 `rgb(22, 24, 29)` 变为 `rgb(230, 232, 235)`，对比正常。
- **移动端 390px**：`robot-kinematic-calibration-qp-ik` 在 390×844 视口 `scrollWidth=390/clientWidth=390`（整页无横向溢出），4 个 `.math-block` 中 3 个长公式块 `overflow-x:auto` 可横向滚动，43/43 KaTeX 渲染、0 CSP 违规。
- **代码块中的 TeX 示例保持原文**：
  - 线上编辑器实时预览注入包含四空格缩进 `$$E=mc^2$$` 与引用块缩进 `\[notmath\]` 的 Markdown：预览 4/4 合法公式渲染，`pre code` 原文保留 `$$E=mc^2$$\n` 与 `\[notmath\]\n`，代码块内数学节点 0，CSP 0；
  - 线上 `stamping-press-lubrication-multivariate-diagnosis-case`：55 条公式正确渲染，3 个代码块保持原文，代码内数学节点 0；
  - 全站 32 篇含公式文章静态代码块共 58 个，代码内数学节点 0，且 manifest 逐文件哈希与通过 CommonMark 代码块完整性审计的 R1 产物一致。

### 4.5 线上代表性截图（共 12 张，均位于 `screenshots/`）

| # | 截图文件 | 内容 |
| --- | --- | --- |
| 1 | `live-desktop-light-R10-robot-kinematic-calibration-qp-ik.png` | 桌面浅色：机器人运动学标定/几何误差与 QP-IK 公式 |
| 2 | `live-desktop-light-R10-SVD-LM-formulas.png` | 桌面浅色：`UΣV^T` SVD 与 LM 正则化公式 |
| 3 | `live-desktop-dark-R10-robot-kinematic-formulas.png` | 桌面深色：机器人标定公式主题切换 |
| 4 | `live-mobile-R10-robot-kinematic-formula-scroll.png` | 移动端 390px：长公式容器横向滚动且页面不溢出 |
| 5 | `live-desktop-light-R8-rotating-machinery-vibration-envelope-order-analysis.png` | R8 旋转机械包络阶次分析代表性公式 |
| 6 | `live-desktop-light-R11-multivariate-timeseries-correlation-lag-analysis.png` | R11 多变量时序互相关分析代表性公式 |
| 7 | `live-desktop-light-M5A-multiaxis-flexible-servo-motion-vibration-case.png` | M5A 多轴柔性伺服 71 条复杂公式页面 |
| 8 | `live-desktop-light-FFT-STFT-formulas.png` | FFT/STFT 时频分析行间公式 |
| 9 | `live-desktop-light-stamping-list-formula.png` | 列表缩进公式与代码块并存页面（55 公式） |
| 10 | `live-desktop-light-matrix-bmatrix.png` | 轨迹微分振动特征文章 `bmatrix` 矩阵公式 |
| 11 | `live-desktop-light-piecewise-cases.png` | 动态运动规划 CBF 分段函数 `cases` 公式 |
| 12 | `live-editor-preview-indented-code-tex.png` | 线上编辑器预览：缩进代码块 TeX 原文保留 + 正文公式渲染（R1 修复线上验证） |

---

## 5. 缓存、CSP、性能与离线验收

证据：`production-live-acceptance.json`、`sw-upgrade-local-evidence.json`、`live-csp-and-policy.json`

### 5.1 新浏览器首次访问与缓存

- 全新隔离浏览器上下文首次访问首页：HTTP 200，150 篇文章卡片正常渲染；SW 自动安装并接管，缓存键为 `blog-2026-12-30-1` 与 `blog-rt-2026-12-30-1`。
- SW 安装后缓存中 KaTeX/数学渲染资源数：**0**（无数学资源无条件预下载）。
- 首页请求中 KaTeX/数学渲染资源：0；无公式静态页（`shenzhen-weekend.html`）请求：0；无公式 SPA 页（`#/post/shenzhen-weekend`）：0。
- 首次访问与上述页面 CSP 违规：**0**；未捕获 pageerror：**0**。

### 5.2 旧版本 Service Worker 更新

- 使用 `pages-artifact-deploy` 同次构建下载的精确生产 artifact（397 文件，与线上哈希一致）搭配上一版本生产 `sw.js`（`2026-12-28-2`，来自上一生产提交 `dcb094c`）在本地安全上下文进行旧→新升级验证：
  - 旧版本激活后缓存为 `blog-2026-12-28-2` / `blog-rt-2026-12-28-2`；
  - 切换新版本 `2026-12-30-1` 并触发 update 后：收到 `controllerchange`，新 SW 进入 `activated`，缓存切换为 `blog-2026-12-30-1` / `blog-rt-2026-12-30-1`，旧缓存被清理（`oldCacheCleaned=true`）；
  - 新缓存中数学资源预缓存 0；随后加载机器人标定数学页 43/43 KaTeX 与 43/43 MathML 正常，CSP 0，pageErrors 0（`sw-upgrade-local-evidence.json`）。

### 5.3 离线与静态 MathML 降级

- 已访问含公式页面（SPA 机器人标定页，43 公式）：在线访问触发 11 个按需 KaTeX 资源请求并写入缓存（`katexCached=11`）；切换离线后刷新页面：**43/43 KaTeX、43/43 MathML** 正常渲染，正文长度 7352，CSP 0。
- 未缓存/不可达 KaTeX：全新上下文拦截 `vendor/katex.min.js` 返回 503，线上静态页仍保留 **43 条原生 MathML** 与 43 个降级标记，正文可读（长度 6742），CSP 0。

### 5.4 CSP 与首屏预算

- 线上首屏 CSP meta：
  `default-src 'self'; script-src 'self' https://giscus.app; style-src 'self' https://giscus.app; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-src https://giscus.app; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'`
  - `unsafe-inline`：**无**；`unsafe-eval`：**无**；未修改任何安全策略。
  - 发布策略 SHA-256 与 `artifact-manifest.json` 一致：`5a0c4d018a7b77b056016e7112083bf4c41c2d6d746eeb268661aebc3cd2c9e2`。
  - 线上验收全流程（32 SPA、代表性静态页、编辑器预览、离线、SW 升级）CSP 违规均为 **0**。
- 首屏 JS：按生产 manifest 中 `closure.firstScreenJs.files` 5 个文件实测 `609,151 B`（与声明一致），硬预算 `640,000 B`，余量 `30,849 B`，未超预算；首屏文件集合与哈希已由 397/397 线上哈希核验通过。

---

## 6. 历史证据保护

证据：`governance-contracts-main.json`、`r11-freeze-main.json`、`test70-main.log`、`test68-main.log`

| 检查项 | 结果 |
| --- | --- |
| R11 26 个 L1/L2 冻结文件 SHA-256 | **26/26 一致**（`verify_r11_l1_l2_freeze`：`ok=true`、`errors=[]`） |
| R11 冻结目录改动 | `git diff dcb094c..f81dc5d -- docs/content/robotics-r11` **0 文件**；`git diff ea4ede4..f81dc5d -- docs/content/robotics-r11` 0 文件 |
| Governance-Q1 核心契约文件 | `scripts/governance_contracts.py`、`tests/test70_governance_freeze_contracts.py`、`docs/maintenance/governance-q1/legacy-117-suites-manifest.json` 在 `dcb094c..f81dc5d` **0 改动** |
| Governance 契约检查（合并后 main） | 五项全部 `ok`：`runTestsContract`（suiteCount=120、legacyCount=117、newSuites=`governance-freeze-contracts`/`math-markdown`/`math-rendering`）、`test68R11Contract`、`r11L1L2Freeze`（26）、`m5cHistoricalEvidence`、`m5cLivePolicy` |
| Governance-Q1 16 项故障注入 | `tests/test70_governance_freeze_contracts.py`：**16/16 PASS**（合并后 main 实测） |
| maintenance-governance | `tests/test68_maintenance_governance.py`：**188/188 PASS**（合并后 main 实测） |
| 正式回归 120 套身份 | 完整保留（117 历史 + 3 新增），四分片计划覆盖 120 套无重复/遗漏 |
| 历史实验数据与历史发布回执 | `docs/maintenance/m5c-publishing/` 等历史证据 0 改动；未修改任何历史实验数据、历史 CSV/JSON 阈值或历史发布回执 |
| 合并树一致性 | `git diff ea4ede4 f81dc5d` 为空，PR 已验收内容原样进入 main |

---

## 7. 最终验收结论

- PR #87 已按人工批准合并，合并提交 `f81dc5da1a5d33f6de8759548e5091f4fdaa0005`；
- M5C-P 自动发布流程正常触发并成功完成：Run `52665632506` 全部门禁、`deploy-github-pages`、`live-pages-acceptance` 均 `success`；实际生产发布 SHA 与最新 `origin/main` 一致；
- 实际发布产物 397 文件 / 10,356,177 B / treeDigest `e1ca0e95...` / APP 与 SW 版本 `2026-12-30-1` 全部与预期一致；397 个授权资源 HTTP 200 且 SHA-256 全部正确，23 个禁止路径全部 404；
- 线上 32 篇公式文章 / 850 条合法公式静态与 SPA 逐条一致、渲染完整，机器人几何误差/SVD/LM/矩阵/分段函数/上下标正常，无原始 LaTeX 泄漏，代码块 TeX 示例保持原文，深浅主题与移动端长公式正常；提供 12 张线上代表性截图；
- 新浏览器首次访问、旧 SW 升级、离线数学页、KaTeX 不可达 MathML 降级、无公式零数学请求、SW 零数学预下载、CSP 无新增违规、首屏 JS 预算全部通过；
- R11 26 个历史冻结文件 SHA-256 保持原始一致，Governance-Q1 契约完整保留，120 套正式回归身份完整，历史实验数据及历史发布回执未修改。

**最终状态：`MATH_Q1_PRODUCTION_ACCEPTED`。正式关闭 Math-Q1 建设阶段。未启动 Math-Q1-R2，未修改 `main`，未自动启动 R12 或其他独立任务；等待用户确认后恢复 Content-R12。**
