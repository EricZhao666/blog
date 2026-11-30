# AGV/RGV 动态调度与生产物流离散事件仿真模型（Batch 9C-2E）

> **教学范围与合成数据声明**：本模型为简化生产物流离散事件仿真教学系统，全部采用合成参数与合成外生故障序列，不连接任何企业数据库、不实现真实 PLC/车辆控制、不实现物理道路防碰撞/交叉口控制，亦不代表真实生产系统的验证结果。

---

## 1. 系统对象与互斥状态

| 对象 | 互斥状态集 | 说明 |
| --- | --- | --- |
| 生产机台（Machine, 1–8 台） | `PRODUCING`、`STARVED`、`FAILED`、`RECOVERING` | 任意时刻各互斥状态持续时间之和严格等于仿真时长 $T_{\text{sim}}$ |
| 运输车（Vehicle, 1–2 台） | `IDLE`、`MOVING`、`WAITING_RESOURCE`、`LOADING`、`UNLOADING`、`RETURNING` | 任意时刻所有车辆各状态持续时间之和严格等于 $N_{\text{veh}} \times T_{\text{sim}}$ |
| 载具（Carrier, 1–40 个） | `WAREHOUSE_FULL`、`WAREHOUSE_EMPTY`、`VEHICLE_TRANSIT`、`MACHINE_FULL_BUFFER`、`MACHINE_CONSUMING`、`MACHINE_EMPTY_WAIT` | 任意时刻六类互斥物理状态载具数量之和恒等于初始载具池总数 $N_{\text{pool}}$ |

### 允许的状态转换
- **载具转换**：`WAREHOUSE_FULL` $\to$ `VEHICLE_TRANSIT`（满料装载） $\to$ `MACHINE_FULL_BUFFER`（机台卸料） $\to$ `MACHINE_CONSUMING`（上机消耗） $\to$ `MACHINE_EMPTY_WAIT`（物料耗尽） $\to$ `VEHICLE_TRANSIT`（空料回收） $\to$ `WAREHOUSE_EMPTY`（仓库卸空） $\to$ `WAREHOUSE_FULL`（仓库补料完成）。不允许凭空增删载具。
- **机台转换**：`STARVED` $\leftrightarrow$ `PRODUCING`（有/无满料载具）；任意正常/缺料状态 $\to$ `FAILED`（外生故障） $\to$ `RECOVERING`（可选恢复时长） $\to$ `PRODUCING` / `STARVED`。

---

## 2. 离散事件与同时刻优先级

事件队列采用不可变排序键二叉最小堆：`(time, priority, seq)`，其中 `seq` 为严格递增序列号，确保确定性排序。同一时刻优先级（数值越小越先执行）：
1. `CARRIER_REPLENISH_DONE` (10)
2. `RESOURCE_RELEASE` (15)
3. `MACHINE_FAULT` (20) —— 优先于同刻周期完成，故障发生瞬间中止/暂停当前周期，不计入故障时刻产量
4. `MACHINE_RECOVER` (30) / `MACHINE_RECOVER_DONE` (32)
5. `PROD_CYCLE_COMPLETE` (40)
6. `MATERIAL_DEPLETED` (45)
7. `VEHICLE_ARRIVE` (50)
8. `LOAD_COMPLETE` (60)
9. `UNLOAD_COMPLETE` (70)
10. `EMPTY_RETURN_COMPLETE` (75)
11. `VEHICLE_DEPART` (80)
12. `DISPATCH_TRIGGER` (90) —— 同刻所有状态变更处理完毕后再触发调度决策

### 故障停机进度契约
发生 `MACHINE_FAULT` 时暂停当前加工周期并记录剩余加工时间 `remainingCycleTime`，同时递增 `cycleToken` 使队列中已存在的旧 `PROD_CYCLE_COMPLETE` 自动失效；恢复后若仍有可用物料，继续完成 `remainingCycleTime`，否则进入 `STARVED`。所有策略共用同一契约。

---

## 3. 载具守恒、任务预留与未实现约束

- **载具守恒**：$\sum_{s \in \text{6 互斥状态}} |\text{Carrier}_s| \equiv N_{\text{pool}}$。`reservedByTaskId` 为逻辑预留属性，不计入物理归属统计。
- **双车任务预留互斥**：派发 `DELIVER_FULL` 前原子预留空闲车辆、未预留的 `WAREHOUSE_FULL` 载具及目标机台缓存槽位（`fullCount + reservedFullSlots < machineBufferCap`）；派发 `RETURN_EMPTY` 前原子预留未预留的 `MACHINE_EMPTY_WAIT` 载具。
- **共享仓库站台互斥**：仓库装满、卸空及补料操作共享 `warehouseDockCap`（1–2），超出容量时车辆进入 `WAITING_RESOURCE` 并按 FIFO 排队。
- **未实现的物理约束**：本实验仅做任务级资源互斥预留，不实现物理道路防碰撞、交叉口死锁控制及真实运动学加减速。

---

## 4. 三种调度策略与评分归一化

1. **策略 A（`fixed-cycle`）**：按循环指针 `rrCursor` 顺序扫描可行 `DELIVER_FULL` 任务，不可行则跳过；若无可行补料则按序扫描可行 `RETURN_EMPTY` 任务。
2. **策略 B（`urgent-starvation`）**：基于当前有效库存（消耗中剩余件数 + 缓存 + 在途预留）与机台周期估算预计缺料时间 $\text{TTS}(m)$，优先派发 $\text{TTS}$ 最小的可行补料任务（同分取编号较小机台）；无可行补料时保留基础空料回收。
3. **策略 C（`dynamic-priority`）**：对所有可行 `DELIVER_FULL` 与 `RETURN_EMPTY` 候选计算归一化综合评分：
   - 补料候选：$S_{\text{deliver}} = 0.45 \cdot \frac{1}{1 + \text{TTS}/T_c} + 0.20 \cdot \text{travelNorm} + 0.15 \cdot (1 - \frac{\text{full}}{\text{cap}}) + 0.10 \cdot \text{waitNorm} + 0.10 \cdot \text{dockAvail}$
   - 回收候选：$S_{\text{return}} = 0.55 \cdot \min(1, \frac{\text{emptyTotal}}{N_{\text{pool}}} + \mathbb{I}_{\text{whFull}=0}\cdot 0.55 + 0.05) + 0.30 \cdot \text{travelNorm} + 0.15 \cdot \text{dockAvail}$
   - 同分固定规则：总分高者优先 $\to$ `DELIVER_FULL` 优先 $\to$ 机台编号小者优先。本启发式策略不宣称全局最优。

---

## 5. 公平对照协议与统计口径

- **公平对照**：三种策略在独立仿真实例上运行，共用同一预生成外生故障序列 `exogenousFaults`、相同初始库存、相同载具池与相同随机种子。
- **截止时间截断**：仅统计 $t \le T_{\text{sim}}$ 内已完成的产量与任务；跨越 $T_{\text{sim}}$ 的状态持续时间按 $T_{\text{sim}}$ 截断；保留期末未完成任务并单独统计 `pendingTasks` 与 `pendingWaitDebt`。
- **利用率口径**：
  - 车辆忙碌率 = $(N_{\text{veh}} T_{\text{sim}} - T_{\text{IDLE}}) / (N_{\text{veh}} T_{\text{sim}})$（含等待共享站台时间）
  - 有效服务利用率 = $(T_{\text{MOVING}} + T_{\text{LOADING}} + T_{\text{UNLOADING}} + T_{\text{RETURNING}}) / (N_{\text{veh}} T_{\text{sim}})$（不含等待拥堵时间）

---

## 6. 精确时间语义、提前终止与恢复状态口径（Batch 9C-2E-R）

- **精确同刻判断**：`DISPATCH_TRIGGER` 的让出与冗余清理、零时间循环保护均采用严格精确相等（`===`），避免浮点近邻时间（如 `28.899999999999995` 与 `28.9`）被误判为同刻而触发伪 `zero-time-loop`。
- **提前终止截断**：若仿真因 `event-limit` 或 `zero-time-loop` 提前结束，`completed = false`、`actualEndTime = sim.now`（不补齐至 `plannedDuration`），且 `comparePolicies` 返回 `comparable = false`，禁止将未完成策略纳入正常性能对比。
- **故障恢复时间与重叠区间**：`recoveringTime` 纳入互斥机台状态统计（`producingTime + starvedTime + failedTime + recoveringTime === actualEndTime`）；同一机台的重叠故障区间先合并后再注入；通过 `hasPausedCycle` 标志精确区分 `remainingCycleTime === 0` 的暂停周期与新周期。
- **物理容器与预留一致性**：`verifyInvariants` 逐一核对非仓库载具的唯一物理容器归属、`state/locationType/locationId` 一致性、车辆与活动任务 1:1 映射、`reservedFullSlots` 一致性及共享站台 `dockHolders === dockInUse`。
