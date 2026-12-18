# AGV/RGV 多车协同调度：任务分配、路径冲突与载具守恒

当产线只有一台搬运车时，调度问题近似“选下一个任务”；当车队变成两台、四台甚至更多，问题立刻变成任务分配、路径冲突、共享装卸点、有限载荷与空载回收的耦合优化。很多项目只做了“最近车优先”，却忽略了车辆之间会互相堵、共享堆垛机会排队、空载具回收不及时会导致满车无法装货。本文聚焦多车协同调度层的建模与工程约束；导航、SLAM 与单车路径规划不在本文展开。

## 1. 工程问题与适用场景

AGV（自动导引车）与 RGV（有轨制导车辆）在调度层的差异：

- AGV 路径通常可动态选择，交叉口、单行通道、装卸点与充电位是共享资源；
- RGV 多沿固定轨道或环路运行，轨道区段容量与避碰规则更刚性，常出现在自动化仓储和环形输送场景。

共同问题包括：

1. 将运输任务分配给哪辆车、何时执行；
2. 车辆走哪条路径、如何避免同刻占用同一区段或交叉口；
3. 装卸点、堆垛机、充电位如何排队；
4. 单车载荷有限时，大任务是否需要拆分或多次运输；
5. 空载具如何回收、空载行驶如何减少；
6. 任务重复派发、车辆故障、通信延迟与死锁如何处理；
7. 任务完成时间与生产设备缺料风险如何耦合。

典型场景包括机加工单元物料补给、装配线边仓配送、自动化立体库出入库、卷料/托盘搬运与环形 RGV 分拣。既有概览 [[post:agv-amr-factory-logistics|AGV/AMR 工厂物流]] 已讨论车队规模与派车规则基础，本文进一步给出多车协同的约束与算法接口。

## 2. 多车协同模型

设运输任务集合 `R`，车辆集合 `V`，位置节点集合 `N`，路径边集合 `E`。任务 `r` 有起点 `o_r`、终点 `d_r`、载荷 `q_r`、释放时间 `rel_r`、截止时间 `due_r`。决策变量可分层：

- 分配变量 `x_{r,v} ∈ {0,1}`：任务 `r` 是否由车辆 `v` 执行；
- 路径/时序变量：车辆 `v` 到达节点 `n` 的时刻 `T_{v,n}` 与占用路径区段 `e` 的时间窗；
- 载荷约束：`sum` 或单车执行时 `q_r <= cap_v`；
- 任务先后：同一车辆执行的任务序列满足时间与位置衔接；
- 路径冲突：同一有向区段/交叉口/装卸位在同一时刻最多允许规定数量的车辆占用；
- 共享资源：堆垛机、充电桩、提升机的服务区间互斥或容量受限；
- 空载具守恒：空载具数量 = 初始空载具 + 回收入库量 - 发出量，任何时刻不得为负，也不得凭空生成。

一个简化的时间窗冲突约束写作：对共享区段 `e` 上任意两辆车的占用区间 `[a1,b1]`、`[a2,b2]`，要求 `b1 <= a2` 或 `b2 <= a1`（若区段容量为 1）；若区段允许双向通行，还要加入方向切换清空时间。实际求解时可用时间扩展图、冲突图着色或 CP-SAT 的 `NoOverlap` 表达。

## 3. 任务生命周期与物理约束

每个运输任务必须走完整状态机，而不是“派发即完成”：

`PENDING → ASSIGNED → EN_ROUTE_PICKUP → LOADING → EN_ROUTE_DROPOFF → UNLOADING → COMPLETED`

若发生故障或取消，只能从未开始物理动作的状态取消；已经开始装载或行驶的任务不能凭空取消，必须执行安全停车、卸载或回收流程。物理约束清单：

- **载具守恒**：每个实体载具在任意时刻只处于一个位置或状态（仓库满载、仓库空载、车辆运输中、设备缓冲、堆垛机处理中）；
- **载荷限制**：车辆单次载荷不得超过额定容量，超载任务必须拒绝或拆分；
- **缓冲容量**：目标设备预留进料位后仍不得超过缓冲区上限；
- **共享资源互斥**：堆垛机同一时刻只执行一个取/放动作，交叉口/轨道区段容量受限；
- **物料可用性**：车辆到达设备前物料必须已存在或已到达，不得使用“尚未到达”的物料；
- **防重复运输**：同一任务只能分配给一辆车，任务完成只能结算一次；
- **故障期间限制**：车辆故障或充电期间不得接受新任务，已开始动作按安全策略完成或暂停。

这些约束看似基础，但在仿真和真实调度系统中一旦漏掉，就会产生“产量更高”的假象：重复结算、超载运输、超容量入库或凭空生成空载具都会让指标虚高。

## 4. 冲突避免与死锁

多车系统最危险的状态不是“慢”，而是死锁：两辆车互相等待对方占据的资源，或所有缓冲位被占满导致装卸无法进行。常见防死锁方法：

1. **资源预留/预约表**：车辆进入交叉口、单行区段或装卸位前先申请时间窗预约；申请失败则等待或改道；
2. **原子取放**：装卸动作要么成功改变资源状态，要么完全不改变，不能“半占用”；
3. **资源顺序偏序**：为共享资源规定统一申请顺序，破坏循环等待条件；
4. **超时与恢复**：等待超过阈值触发重规划或人工介入，而不是无限阻塞；
5. **容量预留**：向设备送料前先预留缓冲区槽位，避免车到了却无法卸货；
6. **死锁检测**：周期性构建等待图，发现环后按优先级回滚未开始的任务。

对于固定轨道 RGV，轨道区段容量和避碰距离可以直接建模为区段占用时间窗；对于自由路径 AGV，还需要考虑路径长度不确定性、定位误差与通信延迟。本文不展开定位算法，但调度层必须给配送任务预留时间不确定性裕量，不能承诺精确到秒的到达时刻。

## 5. 实现骨架：派工与路径预约

```python
def assign_transport_tasks(now, vehicles, pending, reservations):
    actions = []
    used_vehicles, used_tasks = set(), set()
    for task in sorted(pending, key=lambda t: t.priority_key(now)):
        if task.status != "PENDING":
            continue
        best = None
        for v in vehicles:
            if v.id in used_vehicles or not v.available(now):
                continue
            if task.payload > v.capacity:
                continue
            if not task.destination_buffer.can_reserve(task):
                continue
            route = plan_route(v.pos, task.origin, task.destination, now)
            if route is None:
                continue
            if not reservations.can_reserve(v.id, route, now):
                continue
            cost = route.distance + 0.5 * route.wait_time + task.urgency(now)
            if best is None or cost < best[0]:
                best = (cost, v, route)
        if best is None:
            continue
        _, v, route = best
        reservations.reserve(v.id, route, now)
        task.mark_assigned(v.id)
        used_vehicles.add(v.id)
        used_tasks.add(task.id)
        actions.append((v.id, task.id, route))
    return actions
```

这里的核心是 **reservation**：分配车辆的同时预约路径和缓冲区槽位；任务取消或车辆故障时释放预约，避免幽灵占位。派工函数必须只做“可行才分配”，而不是先分配后在执行层再补救。

## 6. 计算复杂度与算法选择

多车调度可以分解为三层：

- **任务分配层**：指派问题/匹配问题，规模为 `|R| × |V|`，可用匈牙利算法、贪心或 MILP；
- **路径与冲突层**：带时间窗的最短路或时间扩展图，冲突约束可用 CP-SAT/预约表/优先级规划；
- **执行层**：车辆控制器按轨迹行驶，调度器只负责下发与确认，不直接控制电机。

整体问题通常 NP-hard，尤其当任务分配与路径冲突耦合时。工程上常用“分层 + 滚动修复”：分钟级/秒级重排任务分配，毫秒级预约路径，冲突时局部等待或改道。若必须精确求解，应限制车辆数、关键区段和时间窗，并明确时间预算；超时回退到预约表 + 规则派工。

文献提供了多条可验证路线：Qiu 等综述了 AGV 调度与路径算法；Desaulniers 等给出带时间窗与冲突约束的精确调度/路径模型；Corréa 等提出 CP 与 MIP 混合方法；Singh 等研究带电池约束的 AGV 调度 matheuristic；Xin 等研究加工设备与 AGV 联合调度；Li 等研究环形多 RGV 双目标调度。它们的具体实例、假设与结果不能直接互相比较，必须说明模型边界。

## 7. 常见工程错误

1. **把车辆当无限容量**：未检查 `payload` 或未拆分超载任务；
2. **只做路径最短，不看共享资源冲突**：多车同时到达同一交叉口/堆垛机；
3. **派发时不做缓冲槽位预留**：车到达后无法卸货，形成阻塞；
4. **忽略空载具回收**：仓库没有空载具可用，满车运输任务排队；
5. **车辆故障期间继续派单**：出现物理上无法执行的任务；
6. **任务完成重复结算**：同一运输任务被两次计为完成；
7. **等待时间不计未完成任务**：造成“平均等待很短”的假象；
8. **把仿真中的吞吐提升直接写为现场收益**：现场存在定位误差、人工干预、通信延迟与安全降速。

## 8. 参考论文与关联文章

- [Qiu 等，2002：AGV 调度与路径算法综述](#/papers?kind=paper&target=pub-qiu-agv-scheduling-survey-2002)
- [Desaulniers 等，2003：AGV 调度与无冲突路径的精确方法](#/papers?kind=paper&target=pub-desaulniers-agv-exact-2003)
- [Corréa 等，2005：AGV 调度与路径的混合方法](#/papers?kind=paper&target=pub-correa-agv-hybrid-2007)
- [Singh 等，2021：带电池约束的 AGV 调度 matheuristic](#/papers?kind=paper&target=pub-singh-agv-battery-matheuristic-2021)
- [Xin 等，2023：加工设备与 AGV 联合调度](#/papers?kind=paper&target=pub-xin-fjsp-agv-coscheduling-2023)
- [Li 等，2024：环形多 RGV 双目标调度](#/papers?kind=paper&target=pub-li-rmgv-biobjective-2024)

继续学习：

- [[post:agv-amr-factory-logistics|AGV/AMR 工厂物流（R6 概览）]]
- [[post:finite-buffer-production-logistics-optimization|有限缓冲区与生产物流优化]]
- [[post:real-time-heuristic-production-dispatching|工业实时启发式调度]]
- [[post:multi-equipment-production-logistics-scheduling-case|多设备协同生产物流调度综合案例]]
- 关联 R6：[[post:production-scheduling-resource-allocation|生产调度与资源分配]]。