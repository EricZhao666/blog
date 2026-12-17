PLC（可编程逻辑控制器）是工业现场确定性的基石：它以固定周期读取输入、执行程序、写出输出，不依赖通用操作系统的调度。本篇从扫描周期出发，解释为什么工业控制偏爱状态机，并用结构化文本（ST）实现一个完整的工作站状态机。

## 扫描周期与响应时间

```text
T_scan     = T_input_filter + T_logic + T_output
T_response <= T_input_filter + 2 * T_scan + T_output_delay    （最坏情况：输入刚好错过采样点）
```

输入滤波（典型 3–10 ms）用于去抖动，但会拉长响应时间；程序逻辑时间取决于指令数与浮点运算量；输出模块的延迟取决于负载类型。若某周期程序超过看门狗时间，PLC 会停机或切换到安全状态。因此工程上要监控扫描时间并在逻辑里留出余量。

## IEC 61131-3 的五种语言

| 语言 | 形态 | 适合 |
| --- | --- | --- |
| LD | 梯形图 | 联锁、互锁、急停回路 |
| FBD | 功能块图 | 模拟量处理、PID 回路 |
| SFC | 顺序功能图 | 顺序步骤明确的流程 |
| ST | 结构化文本 | 复杂计算、状态机、数据结构 |
| IL | 指令表 | 优化与移植（已少用） |

实际项目通常是"梯形图处理联锁、ST 处理状态机与算法"的混合。关键是把状态转移写在一处，让 HMI 与 SCADA 都读同一个状态字。

## 用结构化文本实现工位状态机

```iecst
TYPE E_StationState :
(
    IDLE, CLAMPING, PROCESSING, UNCLAMPING, DONE, FAULT
);
END_TYPE

FUNCTION_BLOCK FB_Station
VAR
    state     : E_StationState := IDLE;
    stepTimer : TON;                 (* 步骤定时器 *)
    cmdSeq    : UINT;                (* 命令序号：旧命令一律拒绝 *)
    lastSeq   : UINT;
    cmdStart  : BOOL;                (* HMI 发出的"开始"命令 *)
    partPresent : BOOL;              (* 工件到位传感器 *)
END_VAR
```

上面的声明演示了状态枚举、命令序号与定时器；下一段是状态转移主体，所有状态变化都集中在同一个 `CASE` 中：

```iecst
(* 教学示例：未经认证，不能作为安全逻辑使用 *)
IF cmdStart AND (cmdSeq > lastSeq) THEN
    lastSeq := cmdSeq;               (* 只接受递增序号，重复命令被忽略 *)
    IF state = IDLE AND partPresent THEN
        state := CLAMPING;
        stepTimer(IN := TRUE, PT := T#2S);
    END_IF;
END_IF;

CASE state OF
    CLAMPING:
        IF stepTimer.Q THEN
            stepTimer(IN := FALSE);
            state := PROCESSING;
        END_IF;
    PROCESSING:
        IF NOT partPresent THEN       (* 工件意外消失：进入故障态 *)
            state := FAULT;
        END_IF;
    FAULT:
        cmdStart := FALSE;            (* 故障态拒绝新命令，需人工复位 *)
END_CASE;
```

这个片段故意简化了加工完成与复位逻辑，目的是让读者看到状态机的骨架而不是复制即用。真正上线的实现必须经过代码审查、仿真验证与安全评估，并且不能把这种逻辑当作功能安全实现。

## 状态机设计要点

- **命令序号**：每条命令带递增序号，状态机只接受比上次大的序号，重复或过期命令直接拒绝。这与[[post:ros2-executor-lifecycle-concurrency|ROS 2 执行器与生命周期节点]]里"过期回调不得改变状态"的原则一致。
- **单一转移点**：所有状态变化写在同一个 `CASE` 中，HMI 只能读状态字，不能直接改状态。
- **故障态入口**：任何异常都汇聚到 `FAULT`，并且只有人工复位才能离开，避免"自愈"掩盖真实问题。

## 响应时间预算与常见故障

- **扫描超时**：循环中写了阻塞等待（例如等待传感器），导致看门狗复位。
- **竞态**：输入在同一周期内被多个程序段以不同顺序读取，应当在一处锁存后再使用。
- **通信抖动**：把实时逻辑放在依赖网络的变量上，会让响应时间失去上界。
- **误用浮点**：浮点比较没有死区，导致阈值附近反复切换状态。

## 控制方案对比

| 方案 | 适用场景 | 优势 | 限制 |
| --- | --- | --- | --- |
| 继电器硬逻辑 | 极简联锁 | 可预测、无需编程 | 无法扩展与诊断 |
| PLC（梯形图 + ST） | 绝大多数工作站 | 确定性扫描、成熟诊断 | 需要规范编程与版本管理 |
| 工业PC 软逻辑 | 高速视觉、复杂算法 | 算力强 | 实时性依赖操作系统 |
| 机器人控制器内置逻辑 | 单机工作站 | 集成度高 | 跨设备联锁不便 |

[Kopetz 2003](#/papers?kind=paper&target=pub-kopetz-tta-2003) 的时间触发架构说明了"全局时间 + 确定性调度"为何能构建可依赖的分布式实时系统；[Åström 1984](#/papers?kind=paper&target=pub-astrom-pid-autotuning-1984) 与[Skogestad 2003](#/papers?kind=paper&target=pub-skogestad-simc-2003) 则是 PLC 中 PID 回路整定的两篇经典依据。站内 [PID 控制实验室](#/lab/pid-control)给出了连续域的对应内容。

## 小结

PLC 的价值在于"可预测"：扫描周期有上界、状态转移有限、过期命令被拒绝。把这些约束写成显式的状态机与序号校验，比在梯形图里堆砌互锁更能避免现场故障。

## R7 延伸：控制权交接与安全监督

- [[post:industrial-closed-loop-control-architecture-engineering|工业闭环控制系统工程架构]]：PLC 状态机之外，控制器还需要测量有效性、执行器反馈和控制权交接。
- [[post:safety-supervisory-control-fault-degradation|安全约束、监督控制与故障降级]]：模式切换、未决命令清理、重启核对与独立安全层设计。
