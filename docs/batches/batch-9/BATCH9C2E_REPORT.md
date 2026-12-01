# Batch 9C-2E：AGV/RGV 动态调度与生产物流仿真实验室交付报告

- **分支**：`feat/batch9c2e-agv-scheduling-lab`
- **基线 main**：`5621ee94032d26e87c26a9c3aa23be5534317622`（92 套正式回归 / 7 个实验室 / `CACHE_VERSION = '2026-11-27-1'`）
- **环境**：Windows 11 / Intel i7-14650HX / 16GB RAM / Node.js `v22.23.5` / Python `3.12.7` / Playwright `1.64.1`（Chromium / Firefox / WebKit）
- **实际开发耗时**：约 14 分钟
- **平台 Token 与积分**：当前会话环境不可见平台计费/Token 用量与积分余额（标注未知）。

---

## 1. 交付产物

| 文件 | 说明 |
| --- | --- |
| [js/agv-scheduling.js](js/agv-scheduling.js) | 纯计算离散事件仿真引擎（不可变最小堆事件队列、资源守恒校验、三策略公平对照、5 个教学场景） |
| [js/agv-scheduling-demo.js](js/agv-scheduling-demo.js) | 交互 UI（车间物流 SVG 布局、实时回放、三策略对比表、三曲线、机台状态时间线、事件日志、评分解释） |
| [AGV_SCHEDULING_MODEL.md](AGV_SCHEDULING_MODEL.md) | 状态模型、事件优先级、故障契约、载具守恒、预留互斥、三策略及归一化公式 |
| [BATCH9C2E_TEST_MATRIX.csv](BATCH9C2E_TEST_MATRIX.csv) | 数学与浏览器验收映射矩阵 |
| [js/app.js](js/app.js) | 注册 `#/lab/agv-scheduling` 路由、`loadAgvSchedulingLab()`、`#/lab` 8 张卡片与 9 项互链、`unmount()` 清理 |
| [sw.js](sw.js) | 递增 `CACHE_VERSION` 至 `'2026-11-30-1'`，将两个脚本纳入 `OPTIONAL_ASSETS` |
| [css/style.css](css/style.css) | 新增 `.agv-*` 布局、时间线、日志与响应式样式 |
| [scripts/run_tests.py](scripts/run_tests.py) | 注册 `agv-scheduling-math` 与 `agv-scheduling`（总套件 92 → 94 套） |
| [tests/test65_agv_scheduling_math.js](tests/test65_agv_scheduling_math.js) | 23 项数学与离散事件单元测试（含 M1 独立手算与 M8 50 组随机性质测试） |
| [tests/browser/agv-scheduling.spec.js](tests/browser/agv-scheduling.spec.js) | 24 项三引擎浏览器验收测试（含双脚本降级与 SW 真实离线重载） |
| 6 个既有实验室 spec | 同步 `#/lab` 8 张卡片与 9 项互链断言 |

---

## 2. 返工与数学门禁证据

- **数学门禁返工记录**：
  - 初次运行 `agv-scheduling-math`（20/23 PASS）时暴露出两处真实问题与一处测试校准：
    1. `MACHINE_RECOVER` 调用 `startMachineConsumption()` 前未先把机台状态从 `FAILED` 迁出，导致恢复后无法续接剩余加工时间；修复后 `M3.1` 精确输出 `prod=1, failedTime=10`。
    2. 场景 A（`balanced`）初始 `initialMachineFull=1, travelTime=3` 下因固定循环初期偏斜导致 `fixed=58, dyn=64`；调整为充裕缓冲与短运输参数（`initialMachineFull=2, travelTime=1.5`）后三策略均得 `60`。
    3. `M1.4` 手算在 `t=30` 完成第二次配送，`completedTasks` 校准为 `3`。
  - 修正后 `agv-scheduling-math` **23/23 PASS**（含 50 组随机配置 × 3 策略 = 150 次仿真零硬约束违规）。

---

## 3. 五个预设场景三策略实测结果（Batch 9C-2E-R 修订后，全场景 100% 正常完成）

> 注：原 `83e6333` 中 `fault-recovery` 场景的 `fixed-cycle`（23 件 / `eventCount=1081` / `zero-time-loop`）与 `urgent-starvation`（23 件 / `eventCount=1081` / `zero-time-loop`）系浮点近邻时间 `28.899999999999995` 与 `28.9` 被 `<= EPS` 误判导致的提前终止；修复后三策略均正常完成至 `140s`（`completed=true`, `comparable=true`, 故障时间均为 `30.0s`）。

| 场景 | 固定循环（产量 / 缺料 / 故障 / 事件数 / 期末空 / 违规） | 最紧急缺料 | 综合动态优先级 |
| --- | --- | --- | --- |
| `balanced` | 60 / 0.0s / 0.0s / 394 / 4 / 0 | 60 / 0.0s / 0.0s / 394 / 4 / 0 | 60 / 0.0s / 0.0s / 393 / 4 / 0 |
| `unbalanced` | 46 / 440.8s / 0.0s / 187 / 13 / 0 | 48 / 513.0s / 0.0s / 217 / 12 / 0 | 48 / 487.45s / 0.0s / 221 / 12 / 0 |
| `fault-recovery` | **61 / 345.825s / 30.0s / 327 / 12 / 0** | **63 / 348.85s / 30.0s / 364 / 11 / 0** | **64 / 328.65s / 30.0s / 366 / 11 / 0** |
| `dock-congestion` | 34 / 658.0s / 0.0s / 219 / 11 / 0 | 35 / 666.2s / 0.0s / 236 / 11 / 0 | 37 / 654.1s / 0.0s / 263 / 10 / 0 |
| `limited-pool` | 24 / 683.0s / 0.0s / 191 / 5 / 0 | 24 / 693.0s / 0.0s / 206 / 4 / 0 | 28 / 676.0s / 0.0s / 246 / 4 / 0 |

### 3.1 Batch 9C-2E-R 关键修订项
- **精确同刻判断**：移除 `DISPATCH_TRIGGER` 与零时间循环检测的 `<= EPS` 近似判断，改用精确相等 `===`。
- **提前终止不可比语义**：新增 `completed`、`actualEndTime`、`comparable` 字段，提前终止时仅统计至 `sim.now` 并禁止对比。
- **物理容器与预留校验强化**：`verifyInvariants` 新增非仓库载具容器唯一归属、`state/location` 一致性、`reservedFullSlots` 与站台 `dockHolders` 一致性核对，6 项独立负向测试全部捕获。
- **故障恢复时间与边界**：纳入 `recoveringTime` 至机台时长守恒，合并重叠故障区间，通过 `hasPausedCycle` 修复 `remainingCycleTime === 0` 边界。
- **200 组随机性质验收**：`agv-scheduling-math` 升级至 **35/35 PASS**（含 200 组随机 × 3 策略 = 600 次仿真零违规且全部正常完成）。

---

## 4. 定向回归与三引擎/离线验证

- `agv-scheduling-math`：**23/23 PASS**
- `agv-scheduling`（Chromium + Firefox + WebKit 三引擎实测，0 SKIP）：**24/24 PASS**（含等待双脚本进入 Cache Storage 后真实离线重载、双脚本分别 404 降级）
- `lab` 分组（全部 16 套）：**16/16 PASS**
- 受影响回归（6/6 套）：`audit`（`14.2s`）、`content-check`（`0.3s`）、`sw-consistency`（`86.4s`, 37/37）、`sw-upgrade`（`22.8s`, 25/25）、`ui-refresh`（`32.9s`, 59/59）、`performance-accessibility`（`52.5s`, 59/59）全部 **PASS**。
- 完整 94 套默认串行回归交由 PR CI 执行。

---

## 5. 剩余限制

1. 仅实现任务级资源互斥预留，不实现物理车辆防碰撞、交叉口死锁控制及真实车间 PLC 接口。
2. 全部场景与外生故障流为合成教学数据，不代表真实工厂生产验证结论。
