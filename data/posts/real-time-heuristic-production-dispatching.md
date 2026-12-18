# 工业实时启发式调度：FIFO、SPT、EDD 与缺料风险优先

求解器能给出更优的排程，但现场往往没有时间等它：设备 30 秒后空出来、AGV 已经在路口等待、下一批物料 10 秒后到仓库。实时调度层需要在毫秒级完成派工，并且任何异常下都能退回确定性规则。FIFO、SPT、EDD、缺料风险优先和动态复合优先级是工业现场最常见的几类启发式；它们不是“低端替代品”，而是复杂调度系统的基础设施与安全网。

## 1. 工程问题与适用场景

实时启发式适用于：

- 设备/车辆任务完成或物料到达后的即时派工；
- 求解器超时、不可行或输入过期时的安全回退；
- 与滚动时域优化配合，把长时域计划拆成短周期决策；
- 多目标权重难以快速标定、或对可解释性要求高的场景；
- 无历史数据、冷启动或需要人工可复核规则的生产单元。

它们不擅长处理强耦合全局约束（例如多车路径冲突、跨班次交期优化），也不保证全局最优。若业务要求在严格时间窗内最小化总延迟，启发式可能显著劣于精确优化；若系统存在随机故障和物流波动，简洁规则常常比脆弱的最优排程更稳健。

## 2. 常用规则的定义与适用条件

设待派工任务集合为 `T`，任务 `i` 的处理/加工时间为 `p_i`，交期为 `d_i`，释放时间为 `r_i`，当前时刻为 `t`，估计缺料时间为 `eta_i`。

| 规则 | 排序依据 | 优点 | 适用条件 | 主要失效模式 |
| --- | --- | --- | --- | --- |
| FIFO | 到达时间 `r_i` 升序 | 简单、公平、可审计 | 任务差异小、负荷平稳 | 紧急任务被长任务阻塞 |
| SPT | 加工时间 `p_i` 升序 | 缩短平均流程时间与平均等待 | 单机/并行机、交期差异不大 | 长任务饥饿、交期违约 |
| EDD | 交期 `d_i` 升序 | 降低最大延迟风险 | 交期可信、任务可选 | 早期大任务阻塞后续紧急任务 |
| 缺料风险优先 | 预计缺料时间 `eta_i` 升序 | 减少瓶颈前缺料停机 | 可估计消耗速率与在途量 | `eta` 估计噪声大、忽略车辆距离 |
| 动态复合 | `alpha*紧迫度 - beta*距离 + gamma*等待 - delta*资源竞争` | 兼顾多因素 | 有可解释特征与冻结权重 | 权重敏感、局部最优、难验证泛化 |

这里没有“最好规则”的普遍排序。规则表现取决于负荷、任务结构、资源数量、缓冲区和扰动类型。论文中的规则比较必须给出实例分布、目标与时间预算；只报某个规则在自选案例上胜出不足以支撑普遍结论。

## 3. 实时派工的数学模型

对于单车辆/单设备派工，规则可以视为一个在线排序函数 `score(v, task, t)`，每次选择得分最高的可行 `(v, task)` 对。可行性过滤至少包括：

- 设备/车辆空闲且未故障；
- 任务仍为 `PENDING` 且未被其他车辆抢占；
- 载荷 `payload <= capacity`；
- 目标缓冲区预留后不超过容量；
- 共享资源（堆垛机、充电位、路口区段）可用；
- 物料在车辆到达前可到达（不能凭空使用未到物料）。

多项式形式的一个可解释动态优先级：

`score(i) = w1 * urgency(eta_i) + w2 * wait_i - w3 * deadhead_i - w4 * stacker_queue_i`

其中 `urgency` 可以用缺料剩余时间倒数或分段线性函数；`wait_i = t - r_i` 防止长时间等待；`deadhead_i` 是车辆从当前位置到任务起点的空载距离；`stacker_queue_i` 是共享堆垛机队列等待时间。所有权重必须冻结并在报告中给出，不能看到结果后反复调权重以制造某策略优势。

## 4. 可运行的派工实现

```python
def dispatch(now, vehicles, pending_tasks, buffers, policy="dynamic"):
    # 过滤出当前可行的 (vehicle, task) 对
    candidates = []
    for v in vehicles:
        if not v.available(now):
            continue
        for tk in pending_tasks:
            if not tk.is_pending() or tk.payload > v.capacity:
                continue
            if not tk.target_buffer.has_reservation_slot(tk):
                continue
            if not tk.materials_released(now):
                continue
            candidates.append((v, tk))
    if not candidates:
        return []

    def score(pair):
        v, tk = pair
        if policy == "fifo":
            return (-tk.created_at, tk.id)
        if policy == "spt":
            return (tk.processing_time, -tk.created_at, tk.id)
        if policy == "edd":
            return (tk.due_time, tk.processing_time, tk.id)
        eta = tk.estimated_stockout_time(now, buffers)
        if policy == "stockout":
            return (eta, tk.created_at, tk.id)
        # dynamic composite: 越大越优先
        wait = max(0.0, now - tk.created_at)
        deadhead = v.travel_time(now, v.pos, tk.origin)
        urgency = 120.0 / max(8.0, eta)
        return (-(urgency + 0.015 * wait - 0.025 * deadhead), tk.id)

    chosen, used_v, used_t = [], set(), set()
    for v, tk in sorted(candidates, key=score):
        if v.id in used_v or tk.id in used_t:
            continue
        chosen.append((v.id, tk.id))
        used_v.add(v.id)
        used_t.add(tk.id)
    return chosen
```

实现细节决定正确性：

1. **先过滤后排序**：不可行任务不能进入得分比较；
2. **一车一任务**：同一轮派工中车辆和任务均不能重复分配；
3. **预留资源**：分配时立即占用车辆、缓冲区预留位与载具，避免并发派工超卖；
4. **稳定排序键**：分数相同用 `task.id` 打破平局，保证相同输入可复现；
5. **记录决策原因**：保存每轮候选、分数、被过滤原因与最终选择，便于审计。

## 5. 复杂度与实时性

单轮派工的朴素实现为 `O(|V| * |T| log(|V| * |T|))`：生成可行对后排序。若车辆数固定（例如 2–10 台）且任务数几十到几百，通常远低于 1 ms。动态复合规则的瓶颈在 `estimated_stockout_time` 与 `travel_time` 的查询；如果每次都扫描历史数据或调用远程服务，毫秒级预算会被 I/O 吃掉。工程上应缓存设备消耗速率、在途物料与距离矩阵，并设置计算超时。

启发式不提供最优性证明，也不保证总延迟最小；它提供的是可预测的计算时间、可解释的决策与在异常下的可用性。定量比较时至少报告完成产量、缺料停机率、全部任务平均等待、未完成任务、空载比例与计算耗时 P95。

## 6. 典型工程案例与基准比较

本系列合成案例中，四类策略共享同一物理执行器与外生扰动轨迹：

- A FIFO 在正常场景完成产量 1783.8 件/8h，但缺料停机率 43.93%，平均全部任务等待 264.5 s；
- B 缺料时间优先把人造约束下的运行保持在较低缺料风险，正常场景完成 2026.8 件，缺料停机率 37.62%，但运输波动和堆垛机降级场景下相对 C 不占优；
- C 动态复合优先级在正常场景完成 2051.0 件，缺料停机率 36.98%，空载比例从 A 的 32.1% 降到 16.9%；
- 在紧资源 S7 场景，A 的完成产量 2058.8 反而高于 B 的 2002.8、C 的 2036.2 和 D 的 1926.6，说明在多约束紧耦合下“看起来更聪明”的优先级可能改变载具循环节奏并产生反效果。

这些是纯合成仿真结果，不是工厂收益；它们只用于说明：简单的 FIFO 在特定场景可能优于更复杂规则，实时调度系统应保留多策略与可回退机制。完整设置见 [[post:multi-equipment-production-logistics-scheduling-case|综合案例]]。

## 7. 常见工程错误

1. **用平均服务时间替代任务级可行性**：忽略载荷、缓冲区、共享资源与物料到达；
2. **排序前不做硬约束过滤**：选出的任务执行不了，再回滚造成抖动；
3. **没有低负载回退**：求解器不可用时系统停摆；
4. **动态优先级权重不冻结**：结果无法复现，也无法判断收益来源；
5. **用“条件平均等待”掩盖未完成任务**：只统计已完成任务会让指标虚好；
6. **忽略同分任务的稳定排序**：同一输入多次运行产生不同结果；
7. **把局部规则收益写成全局最优**：规则没有最优性保证；
8. **不记录决策日志**：现场争议时无法追溯为何派了这辆车。

## 8. 参考论文与关联文章

- [Qiu 等，2002：AGV 调度与路径算法综述](#/papers?kind=paper&target=pub-qiu-agv-scheduling-survey-2002)
- [Aytuğ 等，2003：不确定生产计划执行综述](#/papers?kind=paper&target=pub-aytug-uncertain-production-schedules-2003)
- [Ouelhadj 与 Petrović，2008：动态调度综述](#/papers?kind=paper&target=pub-ouelhadj-dynamic-scheduling-survey-2008)
- [Li、Chang 与 Ni，2009：数据驱动制造系统瓶颈检测](#/papers?kind=paper&target=pub-li-data-driven-bottleneck-2009)

继续学习：

- [[post:production-scheduling-resource-allocation|生产调度与资源分配（基础概览）]]
- [[post:smart-manufacturing-joint-simulation-case|智能制造联合仿真综合案例（R6）]]
- [[post:agv-rgv-multi-vehicle-coordination|AGV/RGV 多车协同调度]]
- [[post:rolling-horizon-dynamic-rescheduling|滚动时域优化与动态重调度]]
- [[post:multi-equipment-production-logistics-scheduling-case|多设备协同生产物流调度综合案例]]