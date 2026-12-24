# 机器人执行监控、碰撞检测与安全故障恢复：广义动量残差与受控停机

即使上层规划、轨迹生成、伺服控制与避障滤波器都经过严格验证，真实工业现场仍不可避免会出现未预见的异常：工件来料错位导致机械臂意外顶死、人员越界碰触连杆、编码器跳变、伺服驱动器过流或总线上丢帧。**“可靠执行”的底线不是假设永不出错，而是在毫秒级检测到异常、以受控方式安全停机，并在人工或监督确认后无损恢复作业。**

本文结合 [Haddadin 等，2017](#/papers?kind=paper&target=pub-haddadin-collision-survey-2017) 的机器人碰撞检测/隔离/辨识五阶段管线、[Chen 等，2016](#/papers?kind=paper&target=pub-chen-dobc-overview-2016) 的残差观测器框架与 IEC 61800-5-2 / ISO 10218 工业安全停机分层，拆解执行层监控与故障恢复的工程设计。

## 1. 无需加速度测量的广义动量观测器（GMO）

在没有昂贵全臂电子皮肤或末端六维力传感器的工业机械臂上，如何仅用电机电流（驱动力矩 $\boldsymbol{\tau}$）与关节编码器（$\mathbf{q}, \dot{\mathbf{q}}$）在 $5\text{--}15\,\text{ms}$ 内检测全连杆任意位置的意外碰撞？

直接套用逆动力学 $\hat{\boldsymbol{\tau}}_{\text{ext}} = \mathbf{M}(\mathbf{q})\ddot{\mathbf{q}} + \mathbf{C}(\mathbf{q},\dot{\mathbf{q}})\dot{\mathbf{q}} + \mathbf{g}(\mathbf{q}) + \boldsymbol{\tau}_f - \boldsymbol{\tau}$ 需要对编码器位置做二阶微分求 $\ddot{\mathbf{q}}$，高频噪声会瞬间淹没碰撞信号。

[Haddadin 等，2017](#/papers?kind=paper&target=pub-haddadin-collision-survey-2017) 系统阐述了工业界广泛采用的**广义动量观测器（Generalized Momentum Observer, GMO）**。定义广义动量 $\mathbf{p} = \mathbf{M}(\mathbf{q})\dot{\mathbf{q}}$，利用刚体动力学反对称性质 $\dot{\mathbf{M}} = \mathbf{C} + \mathbf{C}^T$，其导数为：

$$\dot{\mathbf{p}} = \boldsymbol{\tau} + \mathbf{C}^T(\mathbf{q}, \dot{\mathbf{q}})\dot{\mathbf{q}} - \mathbf{g}(\mathbf{q}) - \boldsymbol{\tau}_f + \boldsymbol{\tau}_{\text{ext}}$$

构造一阶过滤残差向量 $\mathbf{r}(t) \in \mathbb{R}^n$：

$$\mathbf{r}(t) = \mathbf{K}_O \left[ \mathbf{p}(t) - \mathbf{p}(0) - \int_0^t \left( \boldsymbol{\tau} + \mathbf{C}^T\dot{\mathbf{q}} - \mathbf{g} - \boldsymbol{\tau}_f + \mathbf{r} \right) d\sigma \right]$$

对其求导可得精确的一阶低通线性关系：

$$\dot{\mathbf{r}} = \mathbf{K}_O\left(\boldsymbol{\tau}_{\text{ext}} - \mathbf{r}\right) \implies \mathbf{r}(s) = \frac{\mathbf{K}_O}{s\mathbf{I} + \mathbf{K}_O}\,\boldsymbol{\tau}_{\text{ext}}(s)$$

**GMO 的核心工程优势**：
1. **彻底消除加速度 $\ddot{\mathbf{q}}$ 测量**，抗编码器噪声能力成倍提升；
2. 对 $\mathbf{M}(\mathbf{q})$ 无需实时求逆，单周期运算量极低；
3. 与 [Chen 等，2016](#/papers?kind=paper&target=pub-chen-dobc-overview-2016) 综述的非线性扰动观测器在结构上等价，可直接作为碰撞检测、连杆隔离（判断哪一轴之后发生碰撞）与外力辨识的统一残差源。

## 2. 动态自适应阈值与多通道执行监控

若对残差 $\|\mathbf{r}(t)\|$ 采用单一固定阈值，高速加减速阶段因动力学与摩擦模型失配极易误报，而低速阶段又会漏报软碰撞。工程中必须采用**随速度/加速度调度的动态包络阈值**：

$$\theta_i(\dot{q}_i, \ddot{q}_i) = \theta_{i,0} + c_{v,i}|\dot{q}_i| + c_{a,i}|\ddot{q}_i|$$

并同步监控 5 类独立执行健康通道，避免单点盲区：
- **位置跟踪误差包络**（$|q_d - q| > e_{\max}$）；
- **广义动量残差包络**（$|r_i| > \theta_i$，持续 $N_{\text{deb}}$ 个周期防单点毛刺）；
- **实时周期抖动与通信看门狗**（EtherCAT/PROFINET 丢帧计数、控制循环超时）；
- **执行器持续饱和时长**（防止顶死烧毁电机绕组）；
- **交互能量边界**（结合 [[post:passivity-impedance-admittance-energy-tank|能量罐]] 监控异常能量注入）。

## 3. 安全停机分层（STO / SS1 / SS2）与无冲击故障恢复

检测到异常后，“一刀切直接断电抱闸（Category 0 / STO）”在高速重载下往往是**次优甚至危险的**：机械抱闸锁死瞬间会产生巨大惯性冲击、缩短减速器寿命，并导致机器人偏离原路径扫撞夹具。IEC 61800-5-2 定义了三级标准安全停机响应：

| 停机等级 | 物理动作 | 适用故障场景 | 恢复复杂度 |
| --- | --- | --- | --- |
| **STO**（Safe Torque Off，0 类停机） | 立即切断驱动器功率输出，机械抱闸自由刹停 | 硬件急停拍下、电源/编码器彻底失效、过压短路 | 高（偏离原路径，需人工确认清场重回零） |
| **SS1**（Safe Stop 1，1 类停机） | 伺服沿**原路径**执行受控最大减速度刹车至零速，随后触发 STO 抱闸 | 软碰撞触发、安全光幕入侵、严重跟踪超差 | 中（保持在路径上，清障后可安全复位） |
| **SS2 / SOS**（Safe Stop 2，2 类停机） | 伺服受控减速至零速并保持闭环位置锁紧（不断电抱闸） | 协作区人员靠近、轻微力矩异常、等待工艺互锁 | 低（条件解除后可直接平滑继续执行） |

### 碰撞后的安全退避与无扰恢复状态机

碰撞触发后，标准工业恢复状态机依次执行：
1. **冻结与零重力退避（Reflex Retraction）**：检测到碰撞方向 $\operatorname{sgn}(\mathbf{r})$ 后，短暂切入低刚度阻抗或沿残差反方向微退 $2\text{--}5\,\text{mm}$，迅速释放夹持挤压伤风险；
2. **安全保持（SS2/SS1）与根因锁存**：锁定故障码与事发前后 $2\,\text{s}$ 高频黑匣子环形缓冲区（参考 R5 `rosbag2` 追溯体系）；
3. **人工/监督确认复位**：由操作员或安全 PLC 发出确认信号后，利用 [[post:jerk-limited-online-trajectory-generation|Jerk-limited OTG]] 从当前真实静止位姿平滑重规划回安全衔接点，禁止直接跳回旧轨迹设定值引发阶跃冲击。

## 4. 可复现示例：单轴广义动量观测器（GMO）碰撞检测与 SS1 受控停机仿真

以下纯合成 Python 仿真演示单轴机械臂在匀速运动中于 $t=0.50\,\text{s}$ 遭遇未知刚性碰撞，GMO 在 $10\,\text{ms}$ 内检出残差越界并自动触发沿路径 SS1 受控减速与退避：

```python
import numpy as np

dt = 0.001
N = 1000
J, B = 0.25, 0.08
Ko = 80.0  # 观测器带宽 80 rad/s (~12.7 Hz)

q, dq = 0.0, 0.0
r = 0.0
integral_term = 0.0
state = "RUN"  # RUN -> SS1_STOP -> RETRACT
detect_time = None
q_ref = 0.0
v_cmd = 1.2  # 名义目标速度 1.2 rad/s

for k in range(N):
    t = k * dt
    # t=0.50s 在位置 q~0.55 rad 处发生意外刚性碰撞外力矩 (-3.5 N·m)
    tau_ext = -3.5 if (0.50 <= t <= 0.58 and state == "RUN") else 0.0

    if state == "RUN":
        q_ref += v_cmd * dt
        tau = 120.0 * (q_ref - q) + 18.0 * (v_cmd - dq) + B * v_cmd
    elif state == "SS1_STOP":
        # 受控减速至零速
        v_cmd = max(0.0, v_cmd - 12.0 * dt)
        q_ref += v_cmd * dt
        tau = 120.0 * (q_ref - q) + 18.0 * (v_cmd - dq)
        if abs(dq) < 0.02:
            state = "RETRACT"
    else:
        # 停稳后保持微退安全位
        tau = 40.0 * (q_ref - 0.01 - q) - 10.0 * dq

    # 真实动力学步进
    ddq = (tau + tau_ext - B * dq) / J
    dq += ddq * dt
    q += dq * dt

    # 广义动量观测器更新（仅使用 q, dq, tau，无需 ddq）
    p = J * dq
    integral_term += (tau - B * dq + r) * dt
    r = Ko * (p - integral_term)

    # 动态阈值检测
    thresh = 0.65 + 0.15 * abs(dq)
    if state == "RUN" and abs(r) > thresh:
        state = "SS1_STOP"
        detect_time = t

print(f"Collision at 0.500s -> GMO detected at {detect_time:.3f}s (latency={(detect_time-0.5)*1000:.1f} ms), final_state={state}")
```

## 5. 局限性与失效条件

1. **低速高摩擦区盲区**：在极低速或换向区，未建模静摩擦突变会产生与轻碰撞量级相近的残差尖峰，导致动态阈值被迫抬高，降低对软接触的灵敏度。
2. **多点同时碰撞的不可隔离性**：单靠关节空间残差 $\mathbf{r} \in \mathbb{R}^n$ 只能定位到最远离基座的受力连杆，无法区分同一连杆上的精确接触点坐标或同时发生的多点碰撞。
3. **软件安全监控不能替代硬件安全认证**：应用层控制器的 GMO 与 SS1 属于功能增强层；涉及人身安全的高风险场景，必须配备符合 ISO 13849 PL d/e 或 IEC 61508 SIL 2/3 的独立硬件安全 PLC 与安全扭矩关断回路。

## 相关文献与站内延伸

- [Haddadin 等，2017：机器人碰撞检测、隔离、辨识与反应控制综述](#/papers?kind=paper&target=pub-haddadin-collision-survey-2017)
- [Chen 等，2016：基于扰动观测器的控制方法综述](#/papers?kind=paper&target=pub-chen-dobc-overview-2016)
- [Ferraguti 等，2013：基于能量罐的变刚度无源阻抗控制](#/papers?kind=paper&target=pub-ferraguti-energy-tank-2013)

继续学习：

- [[post:multiaxis-flexible-servo-motion-vibration-case|综合工程案例：双轴柔性伺服系统的多轴同步运动与振动抑制]]
- [[post:passivity-impedance-admittance-energy-tank|无源性约束下的阻抗与导纳控制：接触稳定与能量罐方法]]
- 关联 R7：[[post:safety-supervisory-control-fault-degradation|安全监督控制、故障降级与控制权交接]]
- 关联 R8：[[post:physics-residual-model-fault-diagnosis|物理残差模型与可解释故障诊断]]
