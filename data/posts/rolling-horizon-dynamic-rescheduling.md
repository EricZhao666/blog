# 滚动时域优化与动态重调度：事件触发、冻结任务与稳定性

静态排程假设世界按计划运行；真实车间会在半小时内出现设备故障、插单、物料迟到、车辆被困和堆垛机降级。动态重调度的目标不是“每次扰动都从零重新优化”，而是在有限计算预算内保持可执行、相对稳定且可解释的计划。滚动时域优化（Rolling Horizon Optimization）是工业调度最常用的折中：只优化未来一小段时间窗口，周期或事件触发，冻结已经执行的物理动作，并记录每次变更的原因。

## 1. 工程问题与适用场景

以下场景适合滚动时域重调度：

- 设备故障或降级导致可用能力变化；
- 订单插单、取消、优先级或交期变更；
- 物料延迟、车辆故障、共享堆垛机能力下降；
- 原计划因随机波动出现交期风险；
- 多品种混线需要持续平衡换型、缺料与交付。

不适合的情况：扰动极少且计划冻结后才允许执行；或者重调度计算时间超过现场决策间隔且没有安全回退。此时应使用固定排程加局部人工调整，而不是形式上“动态”却不可用。

动态调度文献通常把策略分为完全反应式（扰动后修复）、预测—反应式（先建立鲁棒/预测模型，再修复）和鲁棒调度。Vieira 等给出了重调度框架，Aytuğ 等综述了不确定性下计划执行，Ouelhadj 与 Petrović 系统总结了动态调度方法；这些综述提供了术语与分类框架，但具体策略仍要在明确实例和扰动分布下验证。

## 2. 两种触发机制与预测窗口

**周期触发**：每隔 `Δt`（如 5 分钟）触发一次重调度。优点是计算可预测、实现简单；缺点是对突发事件反应慢，且在无变化时浪费算力。

**事件触发**：设备故障、任务完成、缺料、插单、运输超时等事件到达时触发。优点是响应及时；缺点是事件风暴时可能频繁重算、计划抖动。

工程上常用混合触发：

- 高优先级事件（关键设备故障、物料耗尽、车辆故障）立即触发；
- 中低优先级事件聚合到下一周期或最小重调度间隔 `Δmin`；
- 设置冷却时间与最大重调度频率，避免“抖动式重调度”。

预测窗口长度 `L` 需要覆盖关键工序或运输的提前期，同时不能长到求解器无法在预算内完成。窗口太短会让算法看不见即将到来的缺料，窗口太长会引入不必要的不确定性并增大模型。窗口内应包含：已知冻结任务、可用设备时间窗、在途物料与车辆状态、预测的需求/故障分布（若使用）。

## 3. 冻结执行中任务与稳定性

最容易被忽略的硬约束是：**重调度不能取消已经开始执行的物理动作**。设备已经加工到一半的工序、车辆已经装载并离开装卸点的任务、堆垛机正在提升的载具，都不能被新计划“改派”或“取消”。它们必须作为固定区间进入模型：

- 已开始加工：固定设备与开工时间，占用区间 `[start, end]`；
- 已分配但尚未开始物理动作的任务：允许在满足资源与缓冲约束下重新分配，但必须释放原预留；
- 正在进行搬运：固定车辆与路径占用，不能改写其目的地；
- 已到达但未卸货：需要根据现场状态定义可调整范围，不能凭空消失。

计划稳定性是第二个约束。频繁变更会让现场无法执行，也增加换型与搬运浪费。可定义变更成本：

`ChangeCost = sum_{ops not started} [assignment changed] * c_a + [start shifted > δ] * c_s`

其中 `c_a`、`c_s` 是权重，`δ` 是不计变更的容差。目标函数可以是 `ProductionCost + λ * ChangeCost`，也可以先以冻结/稳定约束限制变更次数，再优化交期与产量。λ 与阈值必须冻结在实验配置中；若为了得到某策略好看的排名反复调参，实验无效。

## 4. 重调度算法骨架

```python
def reschedule(snapshot, trigger, horizon, budget_ms):
    # 1) 锁定已执行物理动作：不可取消、不可改派
    frozen = snapshot.lock_started_actions()
    pending = snapshot.pending_actions()

    # 2) 构造滚动窗口模型：窗口 [now, now + horizon]
    model = build_window_model(
        frozen=frozen,
        pending=pending,
        available_machines=snapshot.machine_windows(now, horizon),
        vehicles=snapshot.vehicle_states(now),
        buffers=snapshot.buffer_state(),
        change_cost_weight=CHANGE_COST_WEIGHT,
    )

    # 3) 求解器带硬时间预算
    result = solve(model, time_limit_ms=budget_ms)

    if result.status in ("OPTIMAL", "FEASIBLE") and result.actions:
        actions = result.actions
        # 4) 独立物理可行性校验，任何违规都不可下发
        if physical_check(snapshot, frozen, actions):
            return {
                "status": result.status,
                "actions": actions,
                "fallback": None,
                "frozen_count": len(frozen),
            }

    # 5) 超时/不可行/校验失败：回退到确定性启发式
    fallback = heuristic_repair(snapshot, frozen, pending, deadline_ms=budget_ms)
    return {
        "status": "FALLBACK",
        "actions": fallback,
        "fallback": result.status if result else "PHYSICAL_CHECK_FAILED",
        "frozen_count": len(frozen),
    }
```

这段骨架中每个步骤都可以独立测试：冻结任务是否保留、窗口外任务是否保留、回退动作是否满足物理约束、事件触发是否被合并、求解器超时是否在预算内返回。综合案例的 D 策略采用滚动时域约束优化，并定义超时/无可行解回退到 C；为了与 A–C 公平比较，所有策略共享同一物理执行器、初始条件与外部扰动轨迹。

## 5. 时间预算与求解状态

重调度的实时预算取决于触发场景：

- 派工级（毫秒）：通常只用确定性规则，不做完整重优化；
- 滚动窗口（百毫秒—几秒）：CP-SAT/MILP 或局部搜索，必须设置硬时间上限；
- 班次计划（分钟）：可以运行更完整模型，但仍需保留可行回退。

报告必须分开记录：

- 调度/求解平均计算时间与 P95；
- 求解器调用次数、超时次数与超时率；
- 不可行/校验失败回退次数；
- 每次求解状态（`OPTIMAL / FEASIBLE / INFEASIBLE / TIMEOUT`）。

注意：`FEASIBLE` 只说明找到可行解，不等于全局最优；超时截断后返回的可行解也只能按可行解报告。条件平均延迟/成本等指标若排除了失败调用，必须同时报告失败率，不能只说“平均求解时间 0.2 ms”而隐去超时与回退。

## 6. 工程案例：滚动重调度的收益与代价

综合案例中，D 策略用滚动时域约束优化在每次派工窗口内组合车辆与任务，并在无可行即时动作或超时时回退到 C。在 7 类场景 × 5 种子共 140 次运行中：

- D 的优化器共调用 34434 次，超时为 0 次；仍有 869 次因即时可行集为空或搜索失败触发安全回退（回退到 C），全部记录；
- D 的平均计算耗时 0.193 ms、P95 1.34 ms，显著高于 C 的 0.006 ms / 0.032 ms，但仍处于毫秒级；
- D 在正常、高负荷、车辆故障与需求变化场景产量最高，但在 S4 堆垛机降级和 S7 紧资源场景低于 C、B 或 A；
- S7 中 D 的完成产量 1926.6 件，低于 A 的 2058.8 件（相对 -6.42%），缺料停机率高 6.60 个百分点。

这些结果说明滚动优化不是免费午餐：更复杂的模型需要计算预算、回退设计与稳定性成本；在紧资源耦合下，短视窗口目标可能产生反效果。详细数值与失败案例见 [[post:multi-equipment-production-logistics-scheduling-case|综合案例]]。

## 7. 常见工程错误

1. **重调度取消已执行任务**：违反物理不可逆性；
2. **事件风暴无冷却**：计算资源耗尽、现场计划不断跳动；
3. **求解超时无回退**：调度链路延迟甚至停摆；
4. **把冻结任务漏出模型**：新计划与现场执行冲突，产生重复占用；
5. **只优化目标不惩罚变更**：计划稳定性差，班组拒绝执行；
6. **用条件平均计算时间掩盖超时**：超时调用被排除后统计失真；
7. **窗口长度拍脑袋**：看不到即将缺料或模型规模爆炸；
8. **把 FEASIBLE 写成最优**：结论超出求解证据。

## 8. 参考论文与关联文章

- [Vieira 等，2003：制造系统重调度策略、方法与框架](#/papers?kind=paper&target=pub-vieira-rescheduling-framework-2003)
- [Aytuğ 等，2003：不确定环境下执行生产计划](#/papers?kind=paper&target=pub-aytug-uncertain-production-schedules-2003)
- [Ouelhadj 与 Petrović，2008：制造系统动态调度综述](#/papers?kind=paper&target=pub-ouelhadj-dynamic-scheduling-survey-2008)
- [Elkamel 与 Mohindra，1999：批过程反应式调度的滚动时域启发式](#/papers?kind=paper&target=pub-elkamel-rolling-horizon-reactive-1999)

继续学习：

- [[post:mixed-integer-programming-production-scheduling|混合整数规划与生产系统优化]]
- [[post:cp-sat-constraint-programming-scheduling|CP-SAT 约束规划与工业调度]]
- [[post:discrete-event-simulation-production-digital-twin|离散事件仿真与生产数字孪生]]
- [[post:multi-equipment-production-logistics-scheduling-case|多设备协同生产物流调度综合案例]]
- 关联 R7：[[post:industrial-mpc-multi-constraint-optimization|工业模型预测控制与多约束优化]]。