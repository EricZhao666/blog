# Batch 9 Release Smoke：正式上线验收与结项报告

- **当前已部署 `main` SHA**：`ef6753d6788d9bc5b8c5d5d9500deda177e414c1`（PR #45 已合并）
- **PR #46 状态**：`OPEN`（分支 `chore/batch9-final-release-validation`，HEAD `269da482eff468539e18783ac118363e0493a8fa`，全部 3 项 CI 已通过：`content / python-3.12` 7s、`node-22 / python-3.12` 13m26s & 13m56s，尚未正式合入 `main`）
- **线上实际部署时间与状态**：`2026-11-30T08:30:02Z`（`pages-build-deployment` run `46382221495`，`completed / success`）
- **线上实际地址**：`https://ericzhao666.github.io/blog/`
- **线上实际 SW 版本**：`2026-11-30-2`（对应已部署的 `ef6753d6`；PR #46 中的 `2026-11-30-3` 尚未合入部署，按验收规则不误判为线上缺陷）
- **最终结项判定**：**`B9_RELEASE_PARTIAL`**（当前线上生产站点全部冒烟验收通过，PR #46 96 套 CI 全部通过，且已完成文档准确性修订；因 PR #46 尚未正式合入 `main` 并触发 `2026-11-30-3` 部署，暂不判定为 `B9_CLOSED`）

---

## 1. 线上冒烟验收明细（独立 Playwright 上下文）

在完全隔离的 Playwright Chromium 上下文（无本地用户真实存储、合成临时操作）中对 `https://ericzhao666.github.io/blog/` 执行冒烟测试：

| 验收项目 | 结果 | 实测摘要 |
| --- | --- | --- |
| 首页加载 (`#/`) | PASS | `status=200`，title `"Eric's Notebook"`，18 篇文章链接 |
| 全站搜索 | PASS | `#searchInput` 检索 `"PID"` 命中返回结果链接 |
| 文章详情与推荐内容 | PASS | 打开 `#/post/ml-fundamentals-overview`，推荐区域挂载 `10` 个元素 |
| 知识管理收藏/待读及跨标签同步 | PASS | 文章页点击收藏与待读后，新开 `#/knowledge` 标签页正常同步 |
| 课程与笔记入口 (`#/courses`) | PASS | 正文渲染（1,806 字符），含 `notes/` 入口链接 |
| 论文与学习资料 (`#/papers`) | PASS | 正常渲染（17,391 字符） |
| 代码库 (`#/code`) 与项目 (`#/projects`) | PASS | 正常渲染（1,178 / 1,274 字符） |
| 知识管理中心 (`#/knowledge`) | PASS | 正常渲染与交互 |
| 知识图谱 (`#/graph`) | PASS | 图谱画布/SVG 正常挂载 |
| 工程实验中心 (`#/lab`) | PASS | 9 张实验室卡片全部呈现 |
| 深链接刷新 | PASS | `#/lab/hand-eye-calibration` 刷新后路由与内容保持完整 |
| 移动端布局 (`390×844`) | PASS | 横向溢出 `0px` |
| 深色主题切换 | PASS | 点击 `#themeToggle` 后 `data-theme="dark"` |
| Service Worker 就绪与离线重载 | PASS | `swReady=true`（`2026-11-30-2`），离线 `reload` 正常渲染（2,566 字符） |
| 恢复联网重载 | PASS | 恢复联网后 `reload` 正常加载 |

- **浏览器控制台异常**：`0` 条 `console.error`，`0` 条 `pageerror`。
- **资源加载异常**：`0` 次 `requestfailed`，`0` 次同源 HTTP `>= 400` 响应。

---

## 2. 九个工程实验室线上实测

| 实验室路由 | 状态 | 实测内容摘要 |
| --- | --- | --- |
| `#/lab/robot-2r` | PASS | 标题“二连杆机器人运动学演示”，画布/SVG=1，交互按钮=3 |
| `#/lab/pid-control` | PASS | 标题“PID 控制系统交互实验室”，画布/SVG=2，交互按钮=5 |
| `#/lab/oee-analysis` | PASS | 标题“OEE 工业生产效率与损失分析实验室”，画布/SVG=1，交互按钮=2 |
| `#/lab/spc-analysis` | PASS | 标题“SPC 统计过程控制与过程能力实验室”，画布/SVG=3，交互按钮=3 |
| `#/lab/kalman-filter` | PASS | 正常渲染默认预测/更新卡片，画布/SVG=5，交互按钮=5 |
| `#/lab/path-planning` | PASS | 正常渲染“栅格地图与搜索过程”，画布/SVG=1，交互按钮=8 |
| `#/lab/motion-profile` | PASS | 正常渲染“运动学四联波形”，画布/SVG=4，交互按钮=5 |
| `#/lab/agv-scheduling` | PASS | 正常渲染“车间物流示意与实时回放”，画布/SVG=5，交互按钮=5 |
| `#/lab/hand-eye-calibration` | PASS | 正常渲染“三维坐标系与变换链”，画布/SVG=5，交互按钮=11 |

---

## 3. 文档准确性核对与修订

对照源码核查并完成以下仅限文档的准确性修订（未修改生产算法，无需递增 `CACHE_VERSION`）：
1. [BLOG_ARCHITECTURE_AND_MAINTENANCE.md](../../maintenance/BLOG_ARCHITECTURE_AND_MAINTENANCE.md)：将 `run_tests.py` 的列表参数更正为 `--list-groups`；明确说明 `js/knowledge.js` 在 IndexedDB 不可用时降级至内存，`localStorage` 用于跨标签同步通知回退与会话偏好等机制；明确区分 IndexedDB 结构版本 `DB_VERSION = 1` 与知识数据 Schema 版本 `SCHEMA_VERSION = 2`。
2. [BATCH9_FINAL_FINDINGS.csv](BATCH9_FINAL_FINDINGS.csv)：将手眼标定数学测试名称统一为实际注册名称 `hand-eye-calibration-math`。
3. [BATCH9_FINAL_REPORT.md](BATCH9_FINAL_REPORT.md)：明确说明 `verdict: BATCH6A_READY` 仅代表性能测量样本完整，不代表所有性能指标均已达标；并将整形移动网络冷首屏 LCP `7344ms` 记录为未来性能优化项，不宣称为已证实的新增回归。

---

## 4. 已知限制与剩余技术债务

- **已知限制**：`F-02`（手眼标定特定 180° 四元数符号歧义明确拒绝求解）、`F-03`（AGV/RGV 仅任务级互斥不含物理防碰撞）、`F-04`（`notes/*.html` 历史静态页保持独立生成）。
- **剩余技术债务**：
  1. 整形移动网络（`1638.4 kbps` + `150ms` RTT + `5.49x` CPU 节流）冷首屏 LCP `7344ms` 作为后续性能优化项跟踪。
  2. 待 PR #46 及本文档修订 PR 正式合入 `main` 并完成 `pages-build-deployment` 后，需确认线上 `sw.js` 更新至 `2026-11-30-3` 并最终结项为 `B9_CLOSED`。
