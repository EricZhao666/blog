# CP-SAT 约束规划与工业调度：区间变量、累积约束与求解预算

车间调度里有大量“区间不能重叠”“某些工序必须由某类设备完成”“同一时刻最多几个操作员”这类逻辑约束。用混合整数规划写当然可以，但往往需要大常数和大量成对约束；约束规划（Constraint Programming，CP）用区间变量和全局约束直接表达这些结构，尤其适合工序排序、资源累积、时间窗与可选任务。Google OR-Tools 的 CP-SAT 是工业界常用的开源 CP-SAT 求解器之一。本文说明它适合什么问题、如何建模、怎样正确处理时间预算与求解状态，避免把 `FEASIBLE` 当作全局最优。

## 1. 工程问题与适用场景

CP-SAT 适合以下调度问题：

- 作业车间/柔性作业车间的中等规模排程，特别是带复杂逻辑约束与时间窗；
- 需要同时决定“做不做、何时做、用哪台设备、由谁做”的可选任务；
- 带累积资源（人员、模具、AGV、功率）的调度；
- 多目标分层或需要在短时间内返回可行解的场景；
- 与规则引擎、滚动时域、仿真器耦合的在线/准在线决策。

不适合把它当作万能实时控制器：求解时间随问题和模型波动，时间预算内可能只返回 `FEASIBLE` 或 `UNKNOWN`。现场派工仍应保留毫秒级安全回退规则。

依赖与复现说明：示例使用 Python 与 `ortools` 的 CP-SAT 接口；安装方式通常为 `pip install ortools`。不同 OR-Tools 版本的 API 与默认搜索参数可能变化，复现时应固定版本并在报告中记录。本文示例是建模骨架，不声称特定版本的性能数字。

## 2. 核心变量与全局约束

CP-SAT 调度的三个基本构件：

1. **区间变量** `NewIntervalVar(start, size, end, name)`：表示一段不可中断的占用时间，满足 `end = start + size`；可选任务使用 `NewOptionalIntervalVar` 并配合布尔 presence 变量；
2. **`AddNoOverlap(intervals)`**：同一设备上的工序区间两两不重叠，直接对应设备互斥；
3. **`AddCumulative(intervals, demands, capacity)`**：同一时刻总需求不超过容量，对应人员、模具、缓冲位或功率等累积资源。

工件工序先后用线性约束 `start[next] >= end[prev]` 表达；释放时间用 `start >= release`；交期用 `end <= due` 或对延迟变量 `tardiness >= end - due` 做目标。FJSP 的设备选择可用可选区间：每道工序在每个候选设备上建一个可选区间，并约束这些 presence 之和为 1；也可用整数分配变量加条件约束。

## 3. 可运行建模骨架（JSSP）

```python
from ortools.sat.python import cp_model

def solve_jssp(jobs, machines, time_limit_s=5.0, seed=0):
    # jobs: list[list[(machine_idx, duration, release, due)]]
    model = cp_model.CpModel()
    horizon = sum(d for job in jobs for _, d, _, _ in job)
    starts, ends, intervals_by_machine = {}, {}, {m: [] for m in range(machines)}
    ends_all, tardy_vars = [], []

    for j, job in enumerate(jobs):
        prev_end = None
        for k, (m, dur, rel, due) in enumerate(job):
            s = model.NewIntVar(rel, horizon, f"s_{j}_{k}")
            e = model.NewIntVar(rel + dur, horizon, f"e_{j}_{k}")
            iv = model.NewIntervalVar(s, dur, e, f"iv_{j}_{k}")
            starts[(j, k)], ends[(j, k)] = s, e
            intervals_by_machine[m].append(iv)
            if prev_end is not None:
                model.Add(s >= prev_end)
            prev_end = e
            ends_all.append(e)
            tardy = model.NewIntVar(0, max(0, horizon - due), f"t_{j}_{k}")
            model.Add(tardy >= e - due)
            tardy_vars.append(tardy)

    for m, ivs in intervals_by_machine.items():
        model.AddNoOverlap(ivs)

    cmax = model.NewIntVar(0, horizon, "cmax")
    model.AddMaxEquality(cmax, ends_all)
    # 示例分层/加权目标：makespan 优先，其次总延迟
    model.Minimize(cmax * (len(tardy_vars) + 1) + sum(tardy_vars))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit_s
    solver.parameters.num_search_workers = 1   # 单线程更利于确定性复现
    solver.parameters.random_seed = seed
    status = solver.Solve(model)

    status_name = solver.StatusName(status)
    if status_name not in ("OPTIMAL", "FEASIBLE"):
        return {"status": status_name, "actions": [], "objective": None}

    actions = []
    for (j, k), s in starts.items():
        actions.append({"job": j, "op": k, "start": solver.Value(s), "end": solver.Value(ends[(j, k)])})
    return {
        "status": status_name,
        "objective": solver.ObjectiveValue(),
        "bestBound": solver.BestObjectiveBound(),
        "actions": sorted(actions, key=lambda a: (a["start"], a["job"], a["op"])),
    }
```

这段代码只覆盖 JSSP 基本模型。加上 FJSP 时，为每道工序建立候选设备可选区间、加入 presence 和分配约束；加上人员/模具时，把对应区间传入 `AddCumulative`；加上冻结任务时，把已开始工序的 `start` 与 `end` 固定为已知区间，并禁止重分配。模型层面必须包含物理约束，不能只靠模型外的“看起来合理”。

## 4. 求解预算、状态与回退

CP-SAT 的求解状态必须原样进入结果记录：

- `OPTIMAL`：在给定模型、时间预算与参数下证明当前目标最优；`BestObjectiveBound` 可用于检查下界，但要注意优化目标经过加权缩放；
- `FEASIBLE`：找到可行解但未证明最优。只能写“可行排程”，不能写“全局最优”；
- `INFEASIBLE`：模型约束不可满足，先检查是否时间窗冲突、冻结区间冲突、资源容量或数据错误，再回退；
- `UNKNOWN`：时间预算内未找到可行解，可能是模型难或预算太短；
- `MODEL_INVALID`：模型构造错误，必须修复而不是继续运行。

时间预算要按现场周期设定。例如派工周期为 200 ms，就不能给求解器 5 秒预算；可以设 50–100 ms 并保留回退规则。生产排程若允许秒级，可设 1–5 秒并记录 `FEASIBLE/OPTIMAL` 比例。固定 `num_search_workers=1` 与 `random_seed` 有助于复现，但并行搜索会更快且结果可能不同；复现协议必须固定线程数，不能只固定随机种子。

## 5. 一个可复现的小例子与验证

考虑 2 台设备、2 个工件，每个工件两道工序：J1 为 M1(3)→M2(2)，J2 为 M2(2)→M1(4)，释放时间均为 0，交期分别 8 与 7。上面的模型可得到 makespan 7 的排程：J2 的 M2(0–2) 与 M1(0–4)，J1 的 M1(4–7) 与 M2(4–6) 或类似可行安排。这里数值只是说明模型行为，不代表任何工厂性能；实际运行应记录求解器版本、状态、目标值和独立校验结果。

建模后必须有独立校验器检查：

1. 每道工序恰好出现一次且被分配到可行设备；
2. 同一工件的工序顺序与最小间隔满足；
3. 同一设备上的区间不重叠；
4. 累积资源任意时刻不超过容量；
5. 冻结任务未被移动或重新分配；
6. 释放时间、交期、缓冲区预留与车辆载荷等硬约束满足。

校验器不能只检查目标值，也不能复用模型内部的表达式。模型与校验同时漏掉某个约束的情况非常常见，必须用独立事件扫描或边界测试发现。

## 6. 计算复杂度与性能边界

车间调度是 NP-hard 问题；CP-SAT 的优势在于传播与学习能力强，但最坏情况下仍可能指数爆炸。影响性能的关键因素：

- **模型规模**：工序数、候选设备数、时间窗宽度与可选区间数量；
- **对称性**：等价设备、等价工件会产生大量对称解，需要通过对称破缺或合并候选降低成本；
- **目标结构**：强时间窗与紧约束可能让可行域缩小，反而更容易；松约束加复杂目标容易使上下界接近缓慢；
- **时间离散化**：CP-SAT 使用整数时间单位；若工艺时间有小数，要统一缩放（如秒×10），并在输出时还原，避免取整导致不可执行；
- **全局约束实现**：`AddNoOverlap`、`AddCumulative` 通常比手工布尔成对约束更高效。

## 7. 常见工程错误

1. **把 `FEASIBLE` 写成全局最优**：忽略最优性间隙与模型边界；
2. **时间窗口硬编码过窄**：包含冻结任务后模型直接 `INFEASIBLE`；
3. **没有回退策略**：求解器超时导致现场停摆；
4. **可选区间漏加 `OnlyEnforceIf`**：未选设备也被计入占用或目标；
5. **时间缩放不一致**：分钟、秒、毫秒混用；
6. **多线程结果不可复现却只固定 seed**：没有固定搜索线程数；
7. **模型约束与现场物理检查不一致**：例如模型不含缓冲区容量或载荷；
8. **把模型最优当现场最优**：现场存在模型未表达的不确定性与执行约束。

## 8. 参考论文与关联文章

- [Baptiste 与 Le Pape，2000：高度析取与累积调度问题的约束传播和分解](#/papers?kind=paper&target=pub-baptiste-lepape-constraint-decomposition-2000)
- [Da Col 与 Teppan，2022：工业规模作业车间调度中的约束规划](#/papers?kind=paper&target=pub-dacol-teppan-industrial-cp-2022)
- [Ku 与 Beck，2016：JSSP 混合整数模型的计算分析](#/papers?kind=paper&target=pub-ku-beck-mip-jobshop-2016)

继续学习：

- [[post:job-shop-flexible-job-shop-modeling|车间调度建模：JSSP 与 FJSP]]
- [[post:mixed-integer-programming-production-scheduling|混合整数规划与生产系统优化]]
- [[post:rolling-horizon-dynamic-rescheduling|滚动时域优化与动态重调度]]
- [[post:multi-equipment-production-logistics-scheduling-case|多设备协同生产物流调度综合案例]]
- 关联 R6：[[post:production-scheduling-resource-allocation|生产调度与资源分配]]。