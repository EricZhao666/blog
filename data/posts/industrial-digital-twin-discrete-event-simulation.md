数字孪生是物理系统的一个可计算映射，用来回答"如果……会怎样"的问题。工厂里它通常有三种形态：设计阶段的几何与工艺孪生、产线运行前的流程孪生、运行中的实时孪生。三者用的模型不同，但核心都是"用仿真替代试错"。

## 数字孪生的层次

| 类型 | 数据来源 | 更新频率 | 典型用途 |
| --- | --- | --- | --- |
| 产品孪生 | CAD、材料、工艺 | 设计时 | 可制造性、装配验证 |
| 流程孪生 | 工艺参数、节拍 | 小时到天 | 产能评估、布局优化 |
| 运行孪生 | PLC、SCADA、MES | 秒到分钟 | 实时监控、异常回放、预测 |

[Grieves 2017](#/papers?kind=paper&target=pub-grieves-digital-twin-2017) 给出了数字孪生的概念框架；[Tao 2019](#/papers?kind=paper&target=pub-tao-digital-twin-industry-2019) 综述了工业数字孪生的现状与参考架构。

## 离散事件仿真的四个要素

```text
实体 (entity)   : 在系统中流动的对象，如工件、载具、订单
资源 (resource) : 提供服务的对象，如工位、搬运设备、检测台
队列 (queue)    : 等待资源的实体集合，容量可为有限
事件 (event)    : 在某一仿真时刻改变系统状态的动作，如到达、加工完成、故障
```

仿真核心是一个**事件日历**（优先队列），每次取出最早的事件，把仿真时钟推进到该时刻，执行事件处理函数，并由处理函数产生新事件。

## 用 Python 实现最小事件循环

```python
import heapq

def simulate(arrivals, service_s):
    clock, queue, events, waits = 0.0, [], [], []
    for t in arrivals:
        heapq.heappush(events, (t, 'arrive'))
    heapq.heappush(events, (float('inf'), 'end'))
    free_at = 0.0
    while True:
        t, kind = heapq.heappop(events)
        if kind == 'end':
            break
        start = max(t, free_at)
        waits.append(start - t)
        free_at = start + service_s
        heapq.heappush(events, (free_at, 'done'))
    return sum(waits) / len(waits)

print('mean wait', simulate([0, 10, 12, 30, 31], 15.0))   # 10.8 s
```

这 20 行代码包含事件日历、资源占用与等待统计，是第 12 篇综合案例的骨架。真实系统需要加入多资源、有限缓存、故障与取消，这些都会让状态管理成为主要工作量。

## 仿真时钟与可复现性

- **仿真时钟**只由事件推进，与真实时间无关；不要把墙钟耗时写入结果。
- **随机数**必须与策略无关地预先生成或按流分离，否则两种策略得不到相同的外生输入。
- **事件顺序**要确定：同一时刻的事件用递增序号打破平局。

## 工程限制与故障模式

- **模型漂移**：产线改造后仿真模型未更新，预测会系统性偏乐观。
- **验证不足**：仿真输出与实测节拍、等待时间未对账，模型只是"看起来合理"。
- **状态管理错误**：取消、故障与恢复路径容易留下悬挂状态，需要断言守恒与唯一完成。
- **过度建模**：把所有细节放进模型会让仿真变慢且难以验证，应只建模与问题相关的部分。

## 方法对比

| 方法 | 适用 | 优点 | 限制 |
| --- | --- | --- | --- |
| 离散事件仿真 | 排队、物流、调度 | 直观、可复现 | 需要准确的到达与服务分布 |
| 系统动力学 | 长期产能与库存 | 适合宏观策略 | 不适合单件级决策 |
| 基于代理的仿真 | 多主体交互 | 灵活 | 参数校准困难 |

[[post:digital-twin-manufacturing|数字孪生制造]]是本篇的早期笔记；[[post:robot-simulation-physics-engines|机器人仿真与物理引擎]]对应机器人级的连续时间仿真，与本篇的离散事件视角互补。

## 小结

数字孪生的价值取决于模型是否被验证、数据是否及时、状态是否可守恒。离散事件仿真用事件日历把这三点变成可以测试的代码，而不是停留在概念层。

## R7 延伸：长期自主运行架构

- [[post:long-term-autonomous-industrial-control-architecture|长期自主工业控制系统架构]]：数字孪生与监督恢复如何共同支持模型生命周期和运行边界。
- [[post:industrial-process-drift-detection-online-compensation|工业过程漂移检测与在线补偿]]：模型失配与过程漂移的在线监测和降级处理。
