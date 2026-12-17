# 长期自主工业控制系统架构：运行边界、自恢复与综合案例

前面几篇分别讨论了辨识、PID 抗饱和、自适应、MPC、解耦、漂移检测、安全监督、Run-to-Run 与软测量。真实工业系统的挑战不是单独使用其中某一项，而是让它们在数月乃至数年的运行中协同工作：模型会老化、传感器会偏、阀门会卡、操作员会介入、控制器会升级。长期自主控制架构要回答的核心问题是：**在明确的安全边界内，系统可以自主决定什么；超过边界时如何降级、如何恢复、如何留下可审计的证据。**

## 1. 工程问题与自主等级

“自主”不等于无人值守，也不等于让算法绕过安全保护。可把过程控制自主性分为几个工程等级：

| 等级 | 系统行为 | 人机职责 |
| --- | --- | --- |
| L0 | 固定回路 + 人工操作 | 人设定、整定、处理异常 |
| L1 | 自动整定/参数建议 | 人审批参数变更 |
| L2 | 监督优化 + 自动降级 | 人处理超出边界的告警 |
| L3 | 在批准包络内自适应/在线补偿 | 人设定边界、审计与接管 |
| L4 | 跨工况自主协调与恢复 | 人负责安全目标与例外管理 |

多数工业过程在相当长时间内会停留在 L1–L3，而不是追求“完全无人”。自主等级越高，越需要独立安全层、可解释的运行时决策、模型/参数版本管理和可回退机制。

## 2. 分层架构与时间尺度

建议将长期自主系统分为五个协同层：

1. **安全层（毫秒–秒）**：独立联锁、硬限位、看门狗与安全仪表系统；不依赖上层优化器。
2. **实时控制层（0.1–1 s）**：PID/串级/选择器/约束 MPC；处理执行器限幅、速率、抗饱和。
3. **监督与诊断层（秒–分钟）**：数据有效性、模式管理、漂移检测、残差监控、故障降级与接管。
4. **优化与质量层（分钟–小时/批次）**：R2R、软测量、设定值优化、模型更新建议。
5. **生命周期治理层（天–月）**：模型版本、参数审批、审计、回归验证、变更回滚与知识归档。

不同层的时间尺度必须分离。若让快速回路每一步都跟着慢层参数跳动，会把优化噪声放大成执行器振荡；反之，若慢层不检查实时层约束，可能给出不可行的设定值。

## 3. 自主决策的边界与模型生命周期

一个可审计的自主控制架构至少包含以下对象：

- **安全包络**：温度、压力、流量、阀位、速率等硬约束，独立于优化目标；
- **运行包络**：控制器允许的工况范围、模型适用域与置信度阈值；
- **权限表**：哪些模块可以写设定值、哪些只能建议、哪些必须人工审批；
- **模型注册表**：每个模型的训练数据版本、验证结果、适用工况、批准人和回退版本；
- **审计日志**：模式变化、参数更新、补偿量、人工接管、故障与恢复时间线。

自主决策函数可以概念化表示为：

```text
action = policy(health, confidence, constraint_margin, model_residual, mode)
```

其中任何关键健康指标恶化、置信度下降、约束裕度不足或残差持续超限，都应降低自主等级或进入安全状态，而不是继续“优化”。

## 4. 综合案例：传感器偏置下的监督与恢复

本节使用仓库中的**合成仿真脚本** `docs/content/robotics-r7/case/r7_control_case.py`（不是任何真实工厂数据）。对象为 FOPDT：`K=1.2, tau=8 s, theta=1 s, Ts=0.5 s`，PI 参数 `Kc=1.0, Ti=8 s`，带反算法抗饱和 `Tt=4 s`，输出约束 `[0, 1.5]`、速率约束 `0.2/步`。在 40–48 s 注入 +0.6 的传感器偏置，比较：

- **直接信任测量**：PI 继续按错误测量调节；
- **监督架构**：用标称模型一步预测与测量残差判断异常，连续 3 步超阈值进入 `HOLD`，测量恢复并持续 3 步正常后进入 `RAMP`，斜坡 8 步后回 `AUTO`。

核心监督逻辑可简化为：

```python
# 每个采样周期：
residual = abs(y_meas - x_model)
if mode == 'AUTO':
    suspect = suspect + 1 if residual > 0.25 else 0
    if suspect >= 3:
        mode = 'HOLD'; held_u = u; suspect = 0
elif mode == 'HOLD':
    u = held_u
    if residual < 0.12:
        good += 1
        if good >= 3:
            mode = 'RAMP'; good = 0
```

运行脚本（Python，标准库即可）得到的结果：

| 指标（40–70 s 窗口） | 直接信任测量 | 监督架构 |
| --- | --- | --- |
| 真实输出 IAE | 4.751 | 4.318 |
| 真实输出最低值 | 0.570 | 0.682 |
| 真实输出最高值 | 0.999 | 1.102 |
| 最大执行器变化率 | 0.200 | 0.200 |
| 约束违反次数 | 0 | 0 |
| 模式事件 | 无 | `HOLD@41.0s`、`RAMP@49.0s`、`AUTO@52.5s` |

这个案例的数值并不夸张，但它揭示了长期自主架构的关键价值：监督层在传感器偏置时阻止控制器追逐坏值，使真实输出最低点从 0.570 提高到 0.682，并在测量恢复后经过确认与斜坡自动回到闭环；同时没有引入新的执行器速率违反。需要强调，示例中的“模型状态”与对象完全匹配，真实装置存在模型失配、噪声、多个故障叠加和执行器卡涩，阈值与确认时间必须通过现场试验与风险评估确定。

## 5. 长期稳定性与异常处理

- **模型老化**：定期用验证集检查残差、增益与延迟；残差持续超限时降级到固定保守参数，安排重新辨识。
- **多故障叠加**：传感器坏 + 执行器饱和 + 通信延迟同时出现时，监督器优先级必须明确：安全层 > 实时限幅 > 保持/降级 > 优化。
- **人工接管**：操作员接管应是一等状态，后台优化器停止写执行器；恢复自动前核对反馈、清除队列、无扰初始化。
- **重启恢复**：先加载已批准参数和模型版本，核对执行器反馈，禁止重放故障前的未决动作；恢复后从低速斜坡开始。
- **漂移与自适应交互**：漂移补偿、R2R、自适应参数、MPC 扰动模型都可能修偏差，必须设权限与速率，防止重复补偿。
- **质量确认延迟**：控制响应确认与质量结果确认分开记录；在质量结果返回前不得宣称闭环质量已恢复。
- **审计与回滚**：任何自动修改参数/模型的动作都要可追溯、可回滚；升级先在隔离环境或旁路验证，再小范围上线。

## 6. 常见工程错误

1. 把“自主”理解为取消人工接管或绕过安全联锁，未设置明确运行包络。
2. 模型/参数在线更新没有版本管理和回退，故障后无法解释或恢复。
3. 监督层只看单个异常点，确认窗口/回差设置不当导致频繁切模式。
4. 把多个补偿器的输出直接相加，造成过补偿与执行器饱和。
5. 重启后重新执行旧的队列命令，或未核对阀门反馈就恢复自动。
6. 只记录控制器输出，不记录测量有效性、模型残差、模式切换与质量确认时间线。

## 7. 方法对比与落地边界

| 能力 | 长期自主架构中的角色 | 不能替代 |
| --- | --- | --- |
| PID/抗饱和 | 快速稳定底层回路 | 多变量约束协调 |
| MPC | 多约束滚动优化 | 独立安全联锁、异常数据处理 |
| 自适应/RLS | 跟踪缓变参数 | 激励不足时不可辨识，需边界与回退 |
| 漂移检测/补偿 | 发现慢漂移并有限补偿 | 根因诊断与传感器校准 |
| R2R/软测量 | 批次间质量收敛与预测 | 质量放行与安全保护 |
| 监督状态机/Simplex | 模式、权限、降级与恢复 | 设备本质安全设计 |

## 8. 参考论文与关联文章

- [Seto 等，1998：Simplex 安全在线升级架构](#/papers?kind=paper&target=pub-seto-simplex-1998)
- [Zhang 与 Jiang，2008：可重构容错控制综述](#/papers?kind=paper&target=pub-zhang-jiang-ftc-review-2008)
- [Ames 等，2017：控制屏障函数与安全关键二次规划](#/papers?kind=paper&target=pub-ames-cbf-qp-2017)
- [Jelali，2006：控制性能评估技术综述](#/papers?kind=paper&target=pub-jelali-cpa-2006)
- [Kadlec 等，2009：工业软测量综述](#/papers?kind=paper&target=pub-kadlec-soft-sensors-2009)
- [Del Castillo 与 Hurwitz，1997：Run-to-Run 控制综述](#/papers?kind=paper&target=pub-castillo-r2r-review-1997)
- 既有论文：[Desai 等，2019：SOTER 运行时可验证系统](#/papers?kind=paper&target=pub-desai-soter-2019)、[Tao 等，2019：工业数字孪生](#/papers?kind=paper&target=pub-tao-digital-twin-industry-2019)

综合案例文件：

- `docs/content/robotics-r7/case/r7_control_case.py`
- `docs/content/robotics-r7/case/r7_case_results.json`

继续学习：

- [[post:industrial-robot-smart-manufacturing-panorama|工业机器人与智能制造系列全景]]
- [[post:industrial-ai-closed-loop-process-optimization|工业 AI 生产闭环控制与优化]]
- [[post:plc-state-machine-industrial-control|PLC 状态机与工业控制]]
- [[post:industrial-closed-loop-control-architecture-engineering|工业闭环控制系统工程架构]]
- [[post:industrial-process-system-identification-dynamic-modeling|工业过程系统辨识与动态响应建模]]
- [[post:pid-anti-windup-bumpless-transfer-engineering|PID 抗积分饱和、执行器约束与无扰切换的工程整定]]
- [[post:adaptive-control-online-parameter-estimation|自适应控制与在线参数估计]]
- [[post:industrial-mpc-multi-constraint-optimization|工业模型预测控制：多约束优化、可行性恢复与在线实施]]
- [[post:data-driven-control-local-gain-estimation|数据驱动控制与局部过程增益估计]]
- [[post:multivariable-decoupling-rga-control|多变量耦合分析与解耦控制]]
- [[post:industrial-process-drift-detection-online-compensation|工业过程漂移检测与在线补偿]]
- [[post:safety-supervisory-control-fault-degradation|安全约束、监督控制与故障降级]]
- [[post:iterative-learning-run-to-run-control|迭代学习控制与 Run-to-Run Control]]
- [[post:soft-sensor-quality-prediction-closed-loop-control|软测量、质量预测与闭环质量控制]]
- 在 [OEE 分析实验室](#/lab/oee-analysis)、[SPC 分析实验室](#/lab/spc-analysis) 与 [PID 控制实验室](#/lab/pid-control) 中串联运行监测、质量与控制实验。

长期自主控制不是“一次性调好就结束”，而是把安全边界、模型生命周期、监督恢复和人工职责设计成可验证、可审计、可回退的闭环系统。完成本篇后，下一步应在真实约束下选择一个小回路做隔离试点：先建立可验证模型和基线性能，再逐级开放自适应、R2R 与监督优化。