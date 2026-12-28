/**
 * 技术导航（M3A）
 *
 * 目标：为现有 R1–R9 九个工业控制与机器人技术系列提供统一入口，并给出三条有明确
 * 阶段目标的学习路线。本模块只做“编排 + 渲染”，不复制文章库：
 *
 *   - 系列、文章、数量、顺序：全部来自运行时传入的 POSTS（权威元数据）；
 *   - 论文：来自 data/content-links.json 的显式引用边（bySource）；
 *   - CORE_SERIES / ROUTES 只保存定位文案、策展顺序与稳定文章 ID。
 *
 * 边界：
 *   - 不读写 IndexedDB，不修改个人阅读数据；
 *   - 不注册路由、不访问 DOM；app.js 负责路由与只读进度填充；
 *   - 不硬编码文章总数或各系列文章数；新增/移除文章后模型自动重算。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TechNavigation = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // ---------------------------------------------------------------- 系列定位
  // name 必须与 js/data.js 中的 series 字段逐字一致；slug 只用于新路由。
  const CORE_SERIES = [
    {
      slug: 'embodied',
      code: 'R1',
      name: '机器人与具身智能系列',
      positioning: '体系的入口层：从传统控制栈讲到 VLA、世界模型与具身智能，建立“感知—决策—动作—评价”的全局坐标系。',
      prereq: ['线性代数与概率基础', 'Python 基础', '机器人或深度学习任一方向的基础即可'],
      outcomes: ['画出机器人系统从传感器到执行器的完整链路', '区分 VLA、世界模型与端到端策略的边界', '为后续系列选择深入方向'],
      nextReason: 'R2 把全景中的“感知”展开为相机、检测、位姿、抓取与手眼标定。'
    },
    {
      slug: 'vision',
      code: 'R2',
      name: '机器人视觉与操作系列',
      positioning: '把 R1 全景中的感知环节展开：相机成像与标定、检测/分割/深度、三维重建、6D 位姿、抓取检测，最终落到 UR5 视觉抓取系统。',
      prereq: ['R1 全景或等价的机器人导论', '线性代数与三维几何', 'Python 与深度学习基础'],
      outcomes: ['完成相机标定与重投影误差评估', '按任务选择 2D/6D 抓取与位姿方法', '设计视觉抓取系统的闭环'],
      nextReason: 'R3 消费视觉与位姿输出，把感知结果训练成可执行策略。'
    },
    {
      slug: 'learning',
      code: 'R3',
      name: '机器人学习与策略训练系列',
      positioning: '把感知与示教转成策略：模仿学习、ACT/Diffusion/Flow 动作生成、在线与离线 RL、VLA 预训练/后训练、Sim-to-Real 与推理部署。',
      prereq: ['R1、R2 的感知与 VLA 全景', '深度学习基础（CNN/Transformer）', '概率与优化基础'],
      outcomes: ['区分模仿学习、在线 RL 与离线 RL 的适用边界', '理解动作分块、扩散与流匹配的建模差异', '完成从数据采集到部署验证的学习闭环'],
      nextReason: 'R4 提供底层运动学、规划与跟踪控制，是策略真正落脚的执行层。'
    },
    {
      slug: 'motion',
      code: 'R4',
      name: '机器人运动规划与控制系列',
      positioning: '机械臂的数学与执行主干：SE(3) 运动学、刚体动力学、采样/优化规划、轨迹参数化、碰撞检测、伺服预测控制与力控。',
      prereq: ['线性代数、微积分与刚体力学', '自动控制原理', 'Python/C++ 编程基础'],
      outcomes: ['推导 SE(3) 位姿变换与雅可比、判断奇异位形', '按问题规模选择采样或优化规划器', '生成满足速度/加速度/jerk 约束的轨迹并设计跟踪控制器'],
      nextReason: 'R5 把规划与控制算法装进 ROS 2、仿真、实时部署与测试体系。'
    },
    {
      slug: 'software',
      code: 'R5',
      name: '机器人软件工程与仿真系列',
      positioning: '把算法变成可运行系统：ROS 2 通信与执行、URDF/TF2、MoveIt 2、ros2_control、仿真引擎、Nav2、实时部署、测试与故障恢复。',
      prereq: ['R4 或等价的运动规划基础', 'Linux 与 C++/Python', '计算机网络基础'],
      outcomes: ['设计 ROS 2 通信、执行器与生命周期边界', '用 MoveIt 2 与 ros2_control 串起规划执行链路', '为实时部署建立延迟、抖动与故障恢复预算'],
      nextReason: 'R6 把运动控制与 ROS 2 软件体系放进真实产线的工作站、PLC、视觉、质量与调度闭环。'
    },
    {
      slug: 'industrial',
      code: 'R6',
      name: '工业机器人与智能制造系列',
      positioning: '面向产线的工程落地：工作站与末端执行器、PLC/工业通信、机器视觉、质量与设备健康、AGV/调度、数字孪生与闭环优化。',
      prereq: ['R4 的运动控制基础', 'R5 的软件与通信基础', '工业工程常识（节拍、OEE、SPC）'],
      outcomes: ['完成工作站负载、TCP、节拍与安全接口校核', '把 PLC、视觉与质量系统接成可运行产线', '用同一外生输入对比调度/优化策略并如实报告'],
      nextReason: 'R7 把闭环优化推进到过程辨识、约束控制、安全监督与逐件质量闭环。'
    },
    {
      slug: 'process-control',
      code: 'R7',
      name: '工业闭环控制与过程优化系列',
      positioning: '从测量链与系统辨识出发，覆盖 PID 抗饱和、自适应、约束预测控制、数据驱动控制、多变量解耦、漂移补偿、安全监督、Run-to-Run、软测量与长期自主架构。',
      prereq: ['自动控制原理或过程控制基础', 'Python 与矩阵运算基础', 'R6 的工业现场、OEE 与 SPC 基础'],
      outcomes: ['建立可验证的过程模型并设计带执行器约束的闭环控制策略', '在多变量耦合、漂移、延迟和故障下做稳定与控制权交接决策', '把质量预测、逐件控制与监督恢复接入可长期运行的架构'],
      nextReason: 'R8 把设备状态监测、故障诊断、退化预测与预测性维护接入同一工业知识体系。'
    },
    {
      slug: 'equipment-health',
      code: 'R8',
      name: '设备健康评估与预测性维护系列',
      positioning: '从多传感器状态监测、振动包络与阶次分析、健康指数、异常检测和多工况基线，延伸到物理残差诊断、时序深度学习、退化建模、RUL 不确定性、维护决策与长期自主 EHM 架构。',
      prereq: ['概率统计与信号处理基础', 'Python 数据分析基础', 'R6 的设备健康与 SPC 基础、R7 的过程建模与监督控制基础'],
      outcomes: ['建立带工况补偿和数据质量门控的健康指数与异常检测流程', '区分异常检测、故障诊断、退化评估与 RUL 预测的证据边界', '把预测不确定性接入人工复核、维修窗口与安全联锁边界'],
      nextReason: 'R9 把调度建模、约束优化、AGV/RGV 协同、滚动重调度与离散事件仿真接到同一智能制造知识体系。'
    },
    {
      slug: 'industrial-scheduling',
      code: 'R9',
      name: '工业智能调度与生产系统优化系列',
      positioning: '面向多品种混线与生产物流：从 JSSP/FJSP 建模、MILP 与 CP-SAT、实时启发式、AGV/RGV 多车协同、有限缓冲区、滚动时域重调度，到离散事件仿真、瓶颈识别、强化学习与 A–D 同输入综合案例。',
      prereq: ['线性代数、概率统计与 Python 基础', '组合优化或运筹学基础', 'R6 的产线、OEE 与基础调度概览，R8 的设备健康与故障意识'],
      outcomes: ['建立可执行的 JSSP/FJSP/物流约束模型并区分可行解与最优解', '在实时预算内组合启发式、约束优化与安全回退', '用同一物理执行器、外生轨迹与冻结指标比较调度策略，如实报告不利场景'],
      nextReason: 'R10 回到底层机器人执行链，把运动学标定、动力学前馈、Jerk 受限轨迹、伺服多轴同步、振动抑制与安全故障恢复做成可复现工程体系。'
    },
    {
      slug: 'robot-motion-control',
      code: 'R10',
      name: '机器人运动控制与可靠执行系列',
      positioning: '聚焦高精度、高动态与安全可靠的执行层：运动学标定与 QP-IK、动力学辨识与摩擦前馈、拐角光顺与时间参数化、Jerk-limited 在线轨迹、伺服三环与 DOB、多轴 CCC 轮廓控制、ZVD/EI 振动抑制、能量罐阻抗控制、实时 MPC、CBF 安全滤波、广义动量碰撞监控与双轴柔性伺服综合案例。',
      prereq: ['R4 的运动学、动力学与基础控制', '自动控制原理与线性代数', 'Python 数值仿真基础'],
      outcomes: ['区分指令平滑性、伺服跟踪/轮廓误差与机械结构残余振动三层口径', '设计并调优 Jerk 受限轨迹、ZVD 输入整形、CCC 与无源能量罐控制律', '建立广义动量碰撞检测与 STO/SS1/SS2 分层安全恢复边界'],
      nextReason: 'R11 聚焦工业时序数据工程、信号预处理、稳态/变化点/因果诊断、软测量与实时流计算架构，补齐从采集到过程诊断的数据闭环。'
    },
    {
      slug: 'industrial-time-series',
      code: 'R11',
      name: '工业时序数据分析与过程诊断系列',
      positioning: '面向高噪声、多采样率、非平稳与多变量耦合的工业过程数据：从 PTP/NTP 时间同步、重采样与零相位/Hampel 预处理、STFT 与数值微分特征，到稳态分割、PELT/BOCPD 变化点、Granger/传递熵时滞因果、软测量、CQR 预测区间、TSDB 流计算架构与冲压机润滑系统多变量诊断综合案例。',
      prereq: ['概率统计、信号处理与线性代数基础', 'Python 数据分析基础', 'R6/R7/R8 的工业现场、过程控制与设备健康基础'],
      outcomes: ['构建从时钟同步、多采样率对齐到抗野值预处理的工业时序数据底座', '区分工况切换、阶跃突变、渐进漂移与多变量因果传播并量化不确定性', '在同输入与反例验证框架下设计可复现的多变量过程诊断流水线'],
      nextReason: ''
    }
  ];

  // 非 R1–R9 的既有系列：不抢主入口，但保持完整可访问。
  const EXTRA_SERIES = [
    {
      slug: 'slam',
      name: 'SLAM 技术系列',
      positioning: '移动机器人的定位与建图主线：滤波/图优化、视觉前端、学习型 SLAM 与多传感器紧耦合；与 R1 全景、R2 三维视觉交叉。',
      related: ['embodied', 'vision']
    },
    {
      slug: 'rl',
      name: '强化学习系列',
      positioning: '强化学习基础与机器人控制应用：MDP、PPO/SAC 与机器人控制；是 R3 在线/离线 RL 的前置读物。',
      related: ['learning']
    }
  ];

  const EXTRA_ORDER = ['SLAM 技术系列', '强化学习系列'];

  // ---------------------------------------------------------------- 三条路线
  // articleIds 是策展顺序（不是文章库）。运行时按 ID 解析；缺失即过滤。
  const ROUTES = [
    {
      slug: 'fundamentals',
      code: '路线 A',
      title: '机器人基础与运动控制路线',
      short: '从空间描述到轨迹执行',
      goal: '从空间描述走到轨迹执行，建立可独立完成机械臂点位规划、轨迹生成与跟踪控制的数学和工程能力。',
      audience: '机器人方向入门者；控制、自动化、机械工程师转机器人。',
      prereq: ['线性代数与微积分', '刚体力学基础', '自动控制原理', 'Python/C++ 编程'],
      outcomes: ['能独立推导位姿变换、雅可比与奇异判断', '能按问题选择采样/优化规划器并解释代价', '能生成满足 jerk 约束的轨迹并设计跟踪控制器'],
      introIds: ['robot-motion-planning-control-panorama'],
      stages: [
        {
          title: '空间描述与运动学',
          goal: '把末端位姿、关节速度与奇异点用统一的数学语言描述。',
          prereq: '线性代数、微积分；矩阵与向量运算。',
          note: '先建立 SE(3)/李代数语言，再进入逆解与雅可比，避免把奇异性当成调参问题。',
          articleIds: ['robot-lie-groups-se3-kinematics', 'robot-inverse-kinematics-jacobian-singularity'],
          labs: [{ href: '#/lab/robot-2r', label: '二连杆运动学实验室' }]
        },
        {
          title: '刚体动力学与运动规划',
          goal: '理解关节力矩来源，并能按自由度、障碍与实时性选择采样或优化规划器。',
          prereq: '刚体力学、图搜索基础；理解代价函数与约束。',
          note: '动力学解释“为什么需要力矩”，采样与优化解释“怎样在约束下找路”，碰撞检测是两者共同的可行性边界。',
          articleIds: ['robot-rigid-body-dynamics-algorithms', 'robot-sampling-based-motion-planning', 'robot-optimization-based-motion-planning', 'robot-collision-detection-realtime-planning'],
          labs: [{ href: '#/lab/path-planning', label: 'A*/Dijkstra 路径规划实验室' }]
        },
        {
          title: '轨迹生成与跟踪控制',
          goal: '生成满足速度、加速度与 jerk 约束的轨迹，并用伺服、MPC 或力控跟踪。',
          prereq: '自动控制原理、状态空间；微积分与数值计算。',
          note: '轨迹参数化决定“能不能执行”，伺服与 MPC 决定“执行得多准”，阻抗/导纳控制补上接触任务的力维度。',
          articleIds: ['robot-trajectory-time-parameterization', 'robot-joint-servo-disturbance-compensation', 'robot-lqr-ilqr-ddp-mpc', 'robot-operational-space-impedance-control'],
          labs: [
            { href: '#/lab/motion-profile', label: '梯形/S 曲线轨迹实验室' },
            { href: '#/lab/pid-control', label: 'PID 控制实验室' }
          ]
        },
        {
          title: '端到端规划控制案例',
          goal: '从目标位姿走到真实执行链路，核对每一层的输入、输出与失败模式。',
          prereq: '完成前三阶段；能读懂轨迹、控制器与执行器的接口。',
          note: '案例把运动学、规划、轨迹与控制串成一条可复现链路，也是进入 R5 软件工程的交接点。',
          articleIds: ['robot-motion-planning-control-case'],
          labs: [],
          caseIds: ['robot-motion-planning-control-case']
        },
        {
          title: '运动学标定、动力学辨识与平滑轨迹进阶',
          goal: '把绝对定位标定、QP-IK、摩擦前馈、拐角光顺与多轴时间同步 S 曲线落到工业执行层。',
          prereq: '完成 R4 运动规划与控制基础。',
          note: '先解决几何与动力学模型误差，再用约束时间参数化与 OTG 把指令做到毫秒级确定性平滑。',
          articleIds: ['robot-kinematic-calibration-qp-ik', 'robot-dynamics-identification-friction-feedforward', 'path-blending-constrained-time-parameterization', 'jerk-limited-online-trajectory-generation', 'industrial-servo-cascade-zpetc-dob'],
          labs: [{ href: '#/lab/motion-profile', label: '梯形/S 曲线轨迹实验室' }]
        },
        {
          title: '多轴同步、振动抑制、安全滤波与可靠执行',
          goal: '综合运用 CCC 轮廓控制、ZVD 输入整形、能量罐力控、实时 MPC、CBF 安全滤波与广义动量监控完成可靠闭环。',
          prereq: '完成平滑轨迹进阶与工业伺服基础。',
          note: '最终落到双轴柔性伺服 6 工况对比实验，严格区分指令平滑、轮廓跟踪与残余振动三层口径。',
          articleIds: ['multiaxis-synchronization-contour-error-control', 'robot-vibration-analysis-input-shaping', 'passivity-impedance-admittance-energy-tank', 'realtime-mpc-motion-control-solvers', 'dynamic-motion-planning-cbf-collision-avoidance', 'robot-execution-monitoring-collision-fault-recovery', 'multiaxis-flexible-servo-motion-vibration-case'],
          labs: [{ href: '#/lab/pid-control', label: 'PID 控制实验室' }],
          caseIds: ['multiaxis-flexible-servo-motion-vibration-case']
        }
      ],
      caseIds: ['robot-motion-planning-control-case', 'multiaxis-flexible-servo-motion-vibration-case'],
      extensions: [
        { label: 'R10 · 机器人运动控制与可靠执行系列', href: '#/tech/series/robot-motion-control', note: '系统掌握标定、前馈、S 曲线 OTG、CCC、ZVD、CBF 与安全故障恢复。' },
        { label: 'R5 · 机器人软件工程与仿真系列', href: '#/tech/series/software', note: '把规划与控制装进 ROS 2、MoveIt 2、仿真与实时部署。' },
        { label: 'R2 · 机器人视觉与操作系列', href: '#/tech/series/vision', note: '让目标位姿来自真实感知，而不是手工输入。' },
        { label: 'R6 · 工业机器人与智能制造系列', href: '#/tech/series/industrial', note: '把运动控制放进产线节拍、安全与质量约束。' }
      ]
    },
    {
      slug: 'embodied-learning',
      code: '路线 B',
      title: '具身智能与机器人学习路线',
      short: '从示教数据到可部署策略',
      goal: '走通“示教数据 → 策略训练 → 仿真迁移 → 真机部署”的闭环，并能解释 VLA 的能力边界与评价方式。',
      audience: '已有深度学习基础、希望进入具身智能/VLA 的工程师与研究者。',
      prereq: ['Python 与深度学习（CNN/Transformer）', '概率与优化基础', '建议先读 R1 全景与 R2 感知'],
      outcomes: ['能设计遥操作采集与数据清洗流程', '能区分 BC、ACT、Diffusion、Flow 与 RL 的适用场景', '能完成 VLA 微调、Sim-to-Real 与推理失效检测'],
      introIds: ['robot-policy-learning-roadmap'],
      stages: [
        {
          title: '具身智能全景与 VLA 架构',
          goal: '说清感知—语言—动作链路，以及 VLA 从 RT-1 到 π₀.₇ 的代际差异。',
          prereq: 'Transformer 基础；了解视觉编码器与语言模型。',
          note: '先读全景与演进，再拆架构，最后用世界模型一章建立“预测未来”与“直接出动作”的区别。',
          articleIds: ['robotics-embodied-ai-panorama', 'vla-evolution-rt1-to-pi07', 'vla-architecture-vision-llm-action-head', 'world-models-and-world-action-models'],
          labs: []
        },
        {
          title: '示教数据管线',
          goal: '把遥操作与公开数据集变成可训练、可评价的动作片段。',
          prereq: '了解轨迹、时间同步与坐标系；基础数据工程。',
          note: '数据质量先于模型结构：先解决采集频率、对齐与失败样本，再进入动作生成。',
          articleIds: ['robot-training-data-oxe-droid-lerobot', 'robot-teleoperation-demonstration-pipeline'],
          labs: []
        },
        {
          title: '模仿学习与动作生成',
          goal: '理解行为克隆、动作分块、扩散与流匹配如何建模多峰动作分布。',
          prereq: '概率生成模型基础；BC 与序列建模。',
          note: '按“单步回归 → 动作分块 → 生成式策略”的顺序推进，才能看清每种方法的假设与失效模式。',
          articleIds: ['action-generation-act-diffusion-flow', 'behavior-cloning-dagger-imitation', 'act-cvae-action-chunking', 'diffusion-policy-training', 'flow-matching-robot-actions'],
          labs: []
        },
        {
          title: '强化学习与离线 RL',
          goal: '区分在线 RL 的探索成本与离线 RL 的分布约束，判断何时不该用 RL。',
          prereq: 'MDP、策略梯度与价值函数基础。',
          note: '按“MDP → PPO → 在线/离线算法 → 机器人控制”推进：先用 MDP 与 PPO 建立策略梯度与信任域基础，再看 SAC/PPO 在机器人控制中的用法，然后进入 IQL/CQL 的离线数据约束，最后回到机器人任务判断数据覆盖是否足够。',
          articleIds: ['rl-from-mdp-to-ppo', 'ppo-sac-robot-reinforcement-learning', 'iql-cql-offline-robot-rl', 'rl-robot-control'],
          labs: []
        },
        {
          title: 'VLA 训练、Sim-to-Real 与部署',
          goal: '完成预训练/后训练/微调，识别仿真到现实的落差，并设计推理失效检测。',
          prereq: '完成动作生成与 RL 阶段；了解模型量化与实时推理。',
          note: '训练、迁移、部署三步分开验证：训练看损失与泛化，迁移看随机化与系统辨识，部署看延迟与失效。',
          articleIds: ['vla-pretraining-posttraining-finetuning', 'sim-to-real-randomization-system-identification', 'robot-policy-inference-deployment', 'evaluating-vla-benchmarks-generalization-real-robot'],
          labs: []
        },
        {
          title: '端到端学习案例',
          goal: '从数据采集到部署验证复现一条完整链路，并记录失败与回退。',
          prereq: '完成前五阶段。',
          note: '案例是路线的验收：能否把数据、训练、迁移、部署与评价串成可复现实验。',
          articleIds: ['robot-learning-end-to-end-case'],
          labs: [],
          caseIds: ['robot-learning-end-to-end-case']
        }
      ],
      caseIds: ['robot-learning-end-to-end-case'],
      extensions: [
        { label: 'R2 · 机器人视觉与操作系列', href: '#/tech/series/vision', note: '补上检测、分割、位姿与抓取的感知前端。' },
        { label: 'R5 · 机器人软件工程与仿真系列', href: '#/tech/series/software', note: '把策略推理接进 ROS 2 与实时部署。' },
        { label: 'R6 · 工业机器人与智能制造系列', href: '#/tech/series/industrial', note: '理解 VLA 在工业节拍、安全与数据闭环中的真实约束。' },
        { label: 'VLA 的工业落地挑战', href: '#/post/vla-industrial-challenges', note: '从产线视角审视泛化、节拍与安全边界。' }
      ]
    },
    {
      slug: 'industrial',
      code: '路线 C',
      title: '工业机器人与智能制造工程路线',
      short: '从工作站到产线数据闭环',
      goal: '把机器人工作站接入产线，并用数据闭环持续改善 OEE、质量、物流与设备可靠性；进一步掌握过程辨识、约束控制、监督恢复、逐件质量闭环与设备健康管理。',
      audience: '自动化/制造工程师、产线集成商、工业 AI、设备运维与质量管理从业者。',
      prereq: ['路线 A 的运动控制基础', 'ROS 2 或工业通信基础', '工业工程常识：节拍、OEE、SPC'],
      outcomes: ['完成工作站负载、TCP、节拍与安全接口校核', '设计 PLC 状态机与确定性网络，接入视觉检测', '用离散事件仿真验证物流/调度，并用同一外生输入对比改善', '能建立可验证过程模型并设计带约束、监督与恢复的闭环控制', '能区分健康评估、故障诊断与 RUL 预测并接入维护决策边界'],
      introIds: ['industrial-robot-smart-manufacturing-panorama'],
      stages: [
        {
          title: '工作站与产线集成',
          goal: '完成负载/惯量、TCP/手眼、抓取力、节拍与安全接口的选型与校核。',
          prereq: '运动学与静力学；节拍与工时计算。',
          note: '先用 R6 全景建立产线坐标系，再用 UR5 视觉抓取案例看一个真实工作站的闭环。',
          articleIds: ['industrial-robot-smart-manufacturing-panorama', 'robot-workstation-end-effector-line-integration', 'robot-visual-grasping-ur5-system-design'],
          labs: [{ href: '#/lab/robot-2r', label: '二连杆运动学实验室' }]
        },
        {
          title: '控制、通信与视觉',
          goal: '设计可恢复的 PLC 状态机、确定性工业网络与可标定的视觉检测。',
          prereq: '数字电路/控制基础；计算机网络与时钟同步。',
          note: 'PLC 负责逻辑与安全，工业网络负责确定性，视觉负责测量；三者的周期与抖动预算必须一起算。',
          articleIds: ['plc-state-machine-industrial-control', 'industrial-protocols-it-ot-convergence', 'industrial-machine-vision-calibration-inspection', 'ros2-dds-qos-communication'],
          labs: [{ href: '#/lab/pid-control', label: 'PID 控制实验室' }]
        },
        {
          title: '质量与设备健康',
          goal: '把缺陷检测、SPC 与预测性维护接入质量闭环。',
          prereq: '统计过程控制基础；异常检测/回归评价指标。',
          note: '检测解决“当下是否合格”，SPC 解决“过程是否稳定”，预测性维护解决“设备何时会坏”，三者口径不能混。',
          articleIds: ['industrial-ai-defect-detection-quality-prediction', 'equipment-health-fault-diagnosis-predictive-maintenance', 'object-detection-yolo-to-grounding-dino'],
          labs: [{ href: '#/lab/spc-analysis', label: 'SPC 过程控制实验室' }]
        },
        {
          title: '物流、调度与数字孪生',
          goal: '用离散事件仿真验证物流与调度策略，而不是只凭经验。',
          prereq: '排队论/Little 定律；组合优化基础。',
          note: '先估算车队与缓存，再比较派工规则，最后用数字孪生做同输入对照；顺序错了会把仿真当成动画。',
          articleIds: ['agv-amr-factory-logistics', 'production-scheduling-resource-allocation', 'industrial-digital-twin-discrete-event-simulation'],
          labs: [{ href: '#/lab/agv-scheduling', label: 'AGV/RGV 调度实验室' }]
        },
        {
          title: '闭环优化与综合案例',
          goal: '在同一外生输入下对比策略，如实报告未改善的指标。',
          prereq: '完成前四阶段；能读懂 OEE 与损失分解。',
          note: '闭环优化必须带反例：没有改善的工况要保留，否则结论不可信。',
          articleIds: ['industrial-ai-closed-loop-process-optimization', 'smart-manufacturing-joint-simulation-case'],
          labs: [{ href: '#/lab/oee-analysis', label: 'OEE 生产效率实验室' }],
          caseIds: ['smart-manufacturing-joint-simulation-case']
        },
        {
          title: '过程回路、辨识与约束控制',
          goal: '把现场测量链、动态模型、执行器约束和自适应边界连成可验证的底层控制回路。',
          prereq: '自动控制原理；完成前面产线与质量阶段。',
          note: '先辨识延迟与增益，再讨论整定、自适应与约束优化；模型不可信时不要直接上 MPC。',
          articleIds: ['industrial-closed-loop-control-architecture-engineering', 'industrial-process-system-identification-dynamic-modeling', 'pid-anti-windup-bumpless-transfer-engineering', 'adaptive-control-online-parameter-estimation'],
          labs: [{ href: '#/lab/pid-control', label: 'PID 控制实验室' }]
        },
        {
          title: '多变量、漂移与数据驱动控制',
          goal: '在多变量耦合、过程漂移和有限模型信息下选择可解释、可回退的控制策略。',
          prereq: '完成过程回路与辨识阶段；掌握矩阵与统计基础。',
          note: '解耦、数据驱动和在线补偿都要以激励、约束与置信度为边界。',
          articleIds: ['industrial-mpc-multi-constraint-optimization', 'data-driven-control-local-gain-estimation', 'multivariable-decoupling-rga-control', 'industrial-process-drift-detection-online-compensation'],
          labs: [{ href: '#/lab/spc-analysis', label: 'SPC 过程控制实验室' }]
        },
        {
          title: '安全监督、逐件质量与长期自主',
          goal: '把控制权交接、重启恢复、逐件质量收敛和软测量接入可审计的长期运行架构。',
          prereq: '完成前面阶段；理解安全仪表系统与质量放行边界。',
          note: '监督层必须独立于优化器，控制响应确认与质量结果确认分开验收。',
          articleIds: ['safety-supervisory-control-fault-degradation', 'iterative-learning-run-to-run-control', 'soft-sensor-quality-prediction-closed-loop-control', 'long-term-autonomous-industrial-control-architecture'],
          labs: [{ href: '#/lab/oee-analysis', label: 'OEE 生产效率实验室' }, { href: '#/lab/spc-analysis', label: 'SPC 过程控制实验室' }],
          caseIds: ['long-term-autonomous-industrial-control-architecture']
        },
        {
          title: '设备状态监测与健康评估',
          goal: '建立多传感器特征、振动信号分析、健康指数和多工况基线，识别数据质量与工况变化对健康评估的影响。',
          prereq: '概率统计、信号处理与 Python 基础；完成过程控制阶段。',
          note: '健康指数不是剩余寿命百分比；异常检测不等于故障诊断。先处理工况与传感器偏置，再谈预警。',
          articleIds: ['industrial-equipment-health-management-architecture', 'multi-sensor-condition-monitoring-health-features', 'rotating-machinery-vibration-envelope-order-analysis', 'equipment-health-index-construction-validation', 'industrial-time-series-anomaly-detection-unsupervised', 'multi-condition-equipment-health-assessment-baseline'],
          labs: [{ href: '#/lab/spc-analysis', label: 'SPC 过程控制实验室' }]
        },
        {
          title: '故障诊断、寿命预测与维护决策',
          goal: '组合物理残差、时序深度学习、退化模型与不确定性量化，把预测结果接入可审计的维护决策。',
          prereq: '完成设备状态监测与健康评估阶段；理解失效数据、删失与维修重置。',
          note: '预测模型不能替代安全联锁；RUL 要报告区间、覆盖率与证据范围，并保留人工复核边界。',
          articleIds: ['physics-residual-model-fault-diagnosis', 'data-driven-fault-diagnosis-deep-learning', 'equipment-degradation-modeling-stochastic-process', 'remaining-useful-life-prediction-uncertainty', 'predictive-maintenance-decision-risk-cost', 'long-term-autonomous-equipment-health-management-case'],
          labs: [{ href: '#/lab/oee-analysis', label: 'OEE 生产效率实验室' }, { href: '#/lab/spc-analysis', label: 'SPC 过程控制实验室' }],
          caseIds: ['long-term-autonomous-equipment-health-management-case']
        },
        {
          title: '生产调度建模与调度系统',
          goal: '建立生产调度系统分层契约，掌握 JSSP/FJSP、MILP、CP-SAT 与实时启发式派工的建模、求解预算和回退边界。',
          prereq: '组合优化或运筹学基础；完成前面产线、控制与设备健康阶段。',
          note: '求解器返回 FEASIBLE 不等于全局最优；实时派工必须有物理可行性闸门与回退规则。',
          articleIds: ['industrial-production-scheduling-system-architecture', 'job-shop-flexible-job-shop-modeling', 'mixed-integer-programming-production-scheduling', 'cp-sat-constraint-programming-scheduling', 'real-time-heuristic-production-dispatching'],
          labs: [{ href: '#/lab/agv-scheduling', label: 'AGV/RGV 调度实验室' }, { href: '#/lab/oee-analysis', label: 'OEE 生产效率实验室' }]
        },
        {
          title: '物流协同、动态重调度与生产优化',
          goal: '把有限缓冲区、AGV/RGV、多设备协同、动态重调度、离散事件仿真、瓶颈分析与强化学习接入同一套同输入仿真评价。',
          prereq: '完成生产调度建模阶段；理解事件驱动仿真与约束优化基础。',
          note: '同输入、同物理约束、冻结指标是策略比较前提；合成收益不是现场收益，不利场景必须如实保留。',
          articleIds: ['agv-rgv-multi-vehicle-coordination', 'finite-buffer-production-logistics-optimization', 'rolling-horizon-dynamic-rescheduling', 'discrete-event-simulation-production-digital-twin', 'production-bottleneck-identification-capacity', 'reinforcement-learning-hybrid-production-scheduling', 'multi-equipment-production-logistics-scheduling-case'],
          labs: [{ href: '#/lab/agv-scheduling', label: 'AGV/RGV 调度实验室' }, { href: '#/lab/oee-analysis', label: 'OEE 生产效率实验室' }],
          caseIds: ['multi-equipment-production-logistics-scheduling-case']
        },
        {
          title: '工业时序采集、预处理与频域特征',
          goal: '把多源时钟同步、多采样率重采样、抗野值滤波、STFT 时频分析、运动微分特征与稳态工况分割做成可靠的数据底座。',
          prereq: '信号处理、概率统计与 Python 基础；了解工业传感与过程控制基础。',
          note: '时间不同步与未抗混叠重采样会直接污染后续因果与诊断结论；先守住采集与稳态边界，再建诊断模型。',
          articleIds: ['industrial-timeseries-acquisition-time-sync', 'multirate-signal-alignment-resampling', 'industrial-signal-preprocessing-filtering-outliers', 'fft-stft-time-frequency-analysis', 'motion-trajectory-differentiation-vibration-features', 'industrial-steady-state-detection-regime-segmentation'],
          labs: [{ href: '#/lab/spc-analysis', label: 'SPC 过程控制实验室' }]
        },
        {
          title: '过程变化点、因果诊断、软测量与实时流架构',
          goal: '综合运用 PELT/BOCPD 变化点、预白化时滞与传递熵、PLS/UKF 软测量、CQR 预测区间与 TSDB 流架构完成多变量过程诊断。',
          prereq: '完成工业时序采集与稳态分割阶段；掌握多元统计与状态估计基础。',
          note: '最终落到冲压机润滑系统 8 工况与 3 采样率对照案例，并明确耦合退化的可观测性反例边界。',
          articleIds: ['changepoint-detection-process-drift-analysis', 'multivariate-timeseries-correlation-lag-analysis', 'industrial-soft-sensing-state-estimation', 'timeseries-forecasting-predictive-uncertainty', 'industrial-tsdb-realtime-streaming-architecture', 'stamping-press-lubrication-multivariate-diagnosis-case'],
          labs: [{ href: '#/lab/kalman-filter', label: '卡尔曼滤波实验室' }, { href: '#/lab/spc-analysis', label: 'SPC 过程控制实验室' }],
          caseIds: ['stamping-press-lubrication-multivariate-diagnosis-case']
        }
      ],
      caseIds: ['smart-manufacturing-joint-simulation-case', 'long-term-autonomous-industrial-control-architecture', 'long-term-autonomous-equipment-health-management-case', 'multi-equipment-production-logistics-scheduling-case', 'stamping-press-lubrication-multivariate-diagnosis-case'],
      extensions: [
        { label: 'R11 · 工业时序数据分析与过程诊断系列', href: '#/tech/series/industrial-time-series', note: '系统掌握时间同步、多采样率对齐、预处理、变化点、因果时滞、软测量与 TSDB 流式诊断。' },
        { label: 'R9 · 工业智能调度与生产系统优化系列', href: '#/tech/series/industrial-scheduling', note: '把调度建模、约束优化、物流协同与仿真评价接到同一产线优化体系。' },
        { label: 'R8 · 设备健康评估与预测性维护系列', href: '#/tech/series/equipment-health', note: '把设备状态监测、诊断、RUL 与维护决策接入长期自主架构。' },
        { label: 'R7 · 工业闭环控制与过程优化系列', href: '#/tech/series/process-control', note: '把闭环优化展开为辨识、约束、监督与逐件质量闭环。' },
        { label: 'R3 · 机器人学习与策略训练系列', href: '#/tech/series/learning', note: '补上工业 AI 与 VLA 的学习方法。' },
        { label: 'R5 · 机器人软件工程与仿真系列', href: '#/tech/series/software', note: '把产线仿真、实时部署与测试做扎实。' },
        { label: 'R2 · 机器人视觉与操作系列', href: '#/tech/series/vision', note: '深入标定、位姿与抓取选型。' }
      ]
    }
  ];

  // ---------------------------------------------------------------- 工具
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pad2(n) {
    const num = Number(n);
    return Number.isFinite(num) && num >= 0 && num < 10 ? '0' + num : String(n == null ? '' : n);
  }

  function decodeSlug(raw) {
    try { return decodeURIComponent(String(raw || '')); } catch (e) { return String(raw || ''); }
  }

  function hashName(name) {
    let h = 2166136261;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  function fmtDateShort(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
  }

  function truncate(text, max) {
    const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return s.length <= max ? s : s.slice(0, max - 1) + '…';
  }

  function paperHref(key) {
    const id = String(key || '').replace(/^paper:/, '');
    return '#/papers?kind=paper&target=' + encodeURIComponent(id);
  }

  function postHref(id) {
    return '#/post/' + encodeURIComponent(String(id));
  }

  function seriesHref(slug) {
    return '#/tech/series/' + encodeURIComponent(String(slug));
  }

  function routeHref(slug) {
    return '#/tech/route/' + encodeURIComponent(String(slug));
  }

  function coreMetaByName(name) {
    for (let i = 0; i < CORE_SERIES.length; i++) if (CORE_SERIES[i].name === name) return CORE_SERIES[i];
    return null;
  }

  // 体系顺序下标：-1 表示不是 R1–R8 核心系列。
  // 前后关系只能用它判断“是否真的相邻”，不能拿过滤后的数组下标代替。
  function canonicalIndex(name) {
    for (let i = 0; i < CORE_SERIES.length; i++) if (CORE_SERIES[i].name === name) return i;
    return -1;
  }

  function extraMetaByName(name) {
    for (let i = 0; i < EXTRA_SERIES.length; i++) if (EXTRA_SERIES[i].name === name) return EXTRA_SERIES[i];
    return null;
  }

  function normalizeIndex(index) {
    if (!index || typeof index !== 'object') return null;
    let byKey = index._byKey;
    if (!byKey && Array.isArray(index.nodes)) {
      byKey = Object.create(null);
      index.nodes.forEach(function (n) { if (n && n.key) byKey[n.key] = n; });
    }
    return { bySource: index.bySource || {}, byKey: byKey || Object.create(null) };
  }

  function compareArticles(a, b) {
    const ao = Number(a.seriesOrder);
    const bo = Number(b.seriesOrder);
    const av = Number.isFinite(ao) ? ao : Number.MAX_SAFE_INTEGER;
    const bv = Number.isFinite(bo) ? bo : Number.MAX_SAFE_INTEGER;
    if (av !== bv) return av - bv;
    const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dateCmp) return dateCmp;
    return String(a.id || '').localeCompare(String(b.id || ''));
  }

  function articleModel(post) {
    return {
      id: String(post.id || ''),
      title: String(post.title || post.id || ''),
      date: String(post.date || ''),
      tags: Array.isArray(post.tags) ? post.tags.slice() : [],
      excerpt: String(post.excerpt || ''),
      readingMinutes: Number(post.readingMinutes) || 0,
      seriesOrder: Number(post.seriesOrder)
    };
  }

  // 案例识别分档，语义必须与内容实际标注一致（M3A-R）：
  //   case        —— 文章自身带「综合案例」标签，或稳定 -case 命名（显式案例）；
  //   practice    —— 文章带「工程实践」标签（显式工程实践）；
  //   inferred    —— 仅标题含“综合/实践/系统设计”，属于按标题推断，不是内容标注；
  //   recommended —— 以上都没有时的收官阅读：只是推荐读的最后一篇，不是案例。
  // 只有前两档可以称为“案例”；inferred 与 recommended 的文案不得宣称可复现实验。
  function detectCases(articles) {
    const hasTag = function (a, tag) { return a.tags.indexOf(tag) !== -1; };
    const tagged = articles.filter(function (a) { return hasTag(a, '综合案例'); });
    if (tagged.length) return { items: tagged, label: '综合案例', kind: 'case', explicit: true, fallback: false };
    const caseId = articles.filter(function (a) { return /-case$/.test(a.id); });
    if (caseId.length) return { items: caseId, label: '端到端案例', kind: 'case', explicit: true, fallback: false };
    const practice = articles.filter(function (a) { return hasTag(a, '工程实践'); });
    if (practice.length) return { items: practice, label: '工程实践', kind: 'practice', explicit: true, fallback: false };
    const titled = articles.filter(function (a) { return /综合|实践|系统设计/.test(a.title); });
    if (titled.length) return { items: titled, label: '系统实践', kind: 'inferred', explicit: false, fallback: false };
    if (articles.length) return { items: [articles[articles.length - 1]], label: '推荐收官阅读', kind: 'recommended', explicit: false, fallback: true };
    return { items: [], label: '', kind: '', explicit: false, fallback: false };
  }

  function collectPapers(posts, idx) {
    if (!idx || !idx.bySource) return { list: [], count: 0, ready: false };
    const counts = new Map();
    posts.forEach(function (post) {
      const seen = new Set();
      const targets = idx.bySource['post:' + post.id] || [];
      targets.forEach(function (key) {
        if (!String(key).startsWith('paper:') || seen.has(key)) return;
        seen.add(key);
        counts.set(key, (counts.get(key) || 0) + 1);
      });
    });
    const list = [];
    counts.forEach(function (count, key) {
      const node = idx.byKey[key];
      if (!node || !node.href) return;      // 索引中没有可点击目标：不生成入口
      list.push({ key: key, title: String(node.title || key), href: String(node.href), count: count });
    });
    list.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return a.title.localeCompare(b.title, 'zh');
    });
    return { list: list, count: list.length, ready: true };
  }

  function countCrossLinks(from, to, idx) {
    if (!idx || !idx.bySource || !from || !to) return null;
    const toKeys = new Set(to.articles.map(function (a) { return 'post:' + a.id; }));
    let n = 0;
    from.articles.forEach(function (a) {
      (idx.bySource['post:' + a.id] || []).forEach(function (key) {
        if (toKeys.has(key)) n++;
      });
    });
    return n;
  }

  function buildSeriesGroup(name, posts) {
    const articles = posts.slice().sort(compareArticles).map(articleModel);
    const meta = coreMetaByName(name) || extraMetaByName(name);
    const slug = meta ? meta.slug : 'series-' + hashName(name);
    const cases = detectCases(articles);
    const minutes = articles.reduce(function (sum, a) { return sum + (a.readingMinutes || 0); }, 0);
    return {
      slug: slug,
      code: meta && meta.code ? meta.code : '扩展',
      order: canonicalIndex(name),        // 体系下标；非核心系列为 -1
      name: name,
      core: !!coreMetaByName(name),
      positioning: meta ? meta.positioning : '该系列尚未登记定位文案；文章列表与数量仍按现有元数据动态生成。',
      prereq: meta && meta.prereq ? meta.prereq.slice() : [],
      outcomes: meta && meta.outcomes ? meta.outcomes.slice() : [],
      relatedSlugs: meta && Array.isArray(meta.related) ? meta.related.slice() : [],
      count: articles.length,
      minutes: minutes,
      articles: articles,
      panorama: articles.length ? articles[0] : null,
      cases: cases.items,
      caseLabel: cases.label,
      caseKind: cases.kind,
      caseExplicit: cases.explicit,
      caseFallback: cases.fallback,
      papers: [],
      paperCount: 0,
      paperReady: false,
      prev: null,
      next: null,
      routes: []
    };
  }

  function buildRoutes(posts, allSeries) {
    const byId = new Map();
    posts.forEach(function (p) { if (p && p.id) byId.set(String(p.id), p); });
    const seriesBySlug = new Map();
    (allSeries || []).forEach(function (s) { seriesBySlug.set(s.slug, s); });

    // 延伸入口是策展文案，但目标是否存在必须按当前模型判断（M3A-R）。
    // 目标已被移除时直接不生成入口，避免留下 404 式死链。
    function resolveExtension(ext) {
      const href = String((ext && ext.href) || '');
      const seriesMatch = /^#\/tech\/series\/([^/?#]+)/.exec(href);
      if (seriesMatch) {
        const target = seriesBySlug.get(decodeSlug(seriesMatch[1]));
        if (!target) return null;
        return { label: ext.label, href: seriesHref(target.slug), note: ext.note || '', kind: 'series', target: target.slug, title: target.name };
      }
      const postMatch = /^#\/post\/([^/?#]+)/.exec(href);
      if (postMatch) {
        const id = decodeSlug(postMatch[1]);
        const target = byId.get(id);
        if (!target) return null;
        return { label: ext.label, href: postHref(id), note: ext.note || '', kind: 'post', target: id, title: String(target.title || id) };
      }
      // 其他站内路由（论文/实验室等）不是本模块维护的目标，原样保留；
      // 外部链接本轮不新增，也不在技术导航里生成。
      if (href.indexOf('#/') === 0) return { label: ext.label, href: href, note: ext.note || '', kind: 'internal', target: href, title: '' };
      return null;
    }

    return ROUTES.map(function (def) {
      const missing = [];
      const resolve = function (ids, allowMissing) {
        return (ids || []).map(function (id) {
          const p = byId.get(String(id));
          if (!p) { if (allowMissing) missing.push(String(id)); return null; }
          return articleModel(p);
        }).filter(Boolean);
      };
      const intro = resolve(def.introIds, true);
      const stages = def.stages.map(function (stage, i) {
        const articles = resolve(stage.articleIds, true);
        return {
          index: i + 1,
          title: stage.title,
          goal: stage.goal,
          prereq: stage.prereq,
          note: stage.note || '',
          articles: articles,
          labs: (stage.labs || []).slice(),
          cases: resolve(stage.caseIds, true)
        };
      });
      const cases = resolve(def.caseIds, true);
      const used = new Set();
      stages.forEach(function (s) { s.articles.forEach(function (a) { used.add(a.id); }); });
      intro.forEach(function (a) { used.add(a.id); });
      cases.forEach(function (a) { used.add(a.id); });
      const seriesNames = [];
      const seriesSlugs = [];
      const known = new Map();
      function noteSeries(a) {
        const p = byId.get(a.id);
        if (!p || !p.series) return;
        if (!known.has(p.series)) {
          known.set(p.series, true);
          seriesNames.push(p.series);
          const meta = coreMetaByName(p.series) || extraMetaByName(p.series);
          if (meta) seriesSlugs.push(meta.slug);
        }
      }
      intro.forEach(noteSeries);
      stages.forEach(function (s) { s.articles.forEach(noteSeries); });
      cases.forEach(noteSeries);
      const uniqueMinutes = Array.from(used).reduce(function (sum, id) {
        const p = byId.get(id);
        return sum + (p && Number(p.readingMinutes) ? Number(p.readingMinutes) : 0);
      }, 0);
      const extensions = [];
      const missingExtensions = [];
      (def.extensions || []).forEach(function (ext) {
        const item = resolveExtension(ext);
        if (item) extensions.push(item);
        else missingExtensions.push(String((ext && ext.href) || ''));
      });
      return {
        slug: def.slug,
        code: def.code,
        title: def.title,
        short: def.short,
        goal: def.goal,
        audience: def.audience,
        prereq: def.prereq.slice(),
        outcomes: def.outcomes.slice(),
        intro: intro,
        stages: stages,
        cases: cases,
        extensions: extensions,
        missingExtensions: missingExtensions,
        articleCount: used.size,
        uniqueIds: Array.from(used),
        minutes: uniqueMinutes,
        seriesNames: seriesNames,
        seriesSlugs: seriesSlugs,
        missingIds: missing
      };
    });
  }

  function buildModel(posts, index) {
    const list = Array.isArray(posts) ? posts.filter(function (p) { return p && p.id; }) : [];
    const idx = normalizeIndex(index);
    const groups = new Map();
    list.forEach(function (p) {
      if (!p.series) return;
      const name = String(p.series);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(p);
    });

    const core = [];
    CORE_SERIES.forEach(function (meta) {
      const group = groups.get(meta.name);
      if (group && group.length) core.push(buildSeriesGroup(meta.name, group));
    });

    const extras = [];
    const extraNames = [];
    groups.forEach(function (_, name) { if (!coreMetaByName(name)) extraNames.push(name); });
    extraNames.sort(function (a, b) {
      const ai = EXTRA_ORDER.indexOf(a), bi = EXTRA_ORDER.indexOf(b);
      if (ai !== -1 || bi !== -1) {
        if (ai === -1) return 1;
        if (bi === -1) return -1;
        return ai - bi;
      }
      const ca = groups.get(a).length, cb = groups.get(b).length;
      if (cb !== ca) return cb - ca;
      return a.localeCompare(b, 'zh');
    });
    extraNames.forEach(function (name) { extras.push(buildSeriesGroup(name, groups.get(name))); });

    const allSeries = core.concat(extras);
    allSeries.forEach(function (s) {
      const papers = collectPapers(s.articles.map(function (a) { return { id: a.id }; }), idx);
      s.papers = papers.list;
      s.paperCount = papers.count;
      s.paperReady = papers.ready;
    });

    // 前后关系：八个核心系列按 R1→R8 的体系顺序；跨系列互链计数来自正文显式边。
    // M3A-R：策展文案只在“体系相邻且两端都收录”时复用；有系列被移除后必须按
    // 实际指向重写描述，不能用过滤后数组下标去取 CORE_SERIES 的 nextReason。
    function relationBetween(fromSeries, toSeries) {
      if (!fromSeries || !toSeries) return null;
      const fromIdx = canonicalIndex(fromSeries.name);
      const toIdx = canonicalIndex(toSeries.name);
      const fromMeta = coreMetaByName(fromSeries.name);
      const toMeta = coreMetaByName(toSeries.name);
      const adjacent = fromIdx !== -1 && toIdx !== -1 && toIdx === fromIdx + 1;
      const skipped = (fromIdx !== -1 && toIdx !== -1 && toIdx > fromIdx)
        ? CORE_SERIES.slice(fromIdx + 1, toIdx).map(function (m) { return m.code; })
        : [];
      const fromCode = fromMeta ? fromMeta.code : '当前系列';
      const toCode = toMeta ? toMeta.code : '目标系列';
      let reason;
      if (adjacent && fromMeta && fromMeta.nextReason) {
        reason = fromMeta.nextReason;
      } else {
        reason = fromCode + ' 之后直接进入 ' + toCode +
          (skipped.length ? '（' + skipped.join('、') + ' 未收录）' : '') +
          '：跳过未收录的系列，先按 ' + toCode + ' 的先修建议补齐对应基础。';
      }
      return { reason: reason, canonical: adjacent, skipped: skipped };
    }

    core.forEach(function (s, i) {
      const prevSeries = i > 0 ? core[i - 1] : null;
      const nextSeries = i < core.length - 1 ? core[i + 1] : null;
      const prevRel = relationBetween(prevSeries, s);
      const nextRel = relationBetween(s, nextSeries);
      s.prev = prevSeries ? {
        slug: prevSeries.slug, code: prevSeries.code, name: prevSeries.name,
        reason: prevRel.reason, canonical: prevRel.canonical, skipped: prevRel.skipped,
        outCount: countCrossLinks(s, prevSeries, idx),
        inCount: countCrossLinks(prevSeries, s, idx)
      } : null;
      s.next = nextSeries ? {
        slug: nextSeries.slug, code: nextSeries.code, name: nextSeries.name,
        reason: nextRel.reason, canonical: nextRel.canonical, skipped: nextRel.skipped,
        outCount: countCrossLinks(s, nextSeries, idx),
        inCount: countCrossLinks(nextSeries, s, idx)
      } : null;
    });

    const routes = buildRoutes(list, allSeries);
    routes.forEach(function (route) {
      route.seriesSlugs.forEach(function (slug) {
        const series = allSeries.filter(function (s) { return s.slug === slug; })[0];
        if (series && series.routes.indexOf(route.slug) === -1) series.routes.push(route.slug);
      });
    });

    let latestDate = '';
    list.forEach(function (p) { if (String(p.date || '') > latestDate) latestDate = String(p.date); });

    const coreArticleCount = core.reduce(function (sum, s) { return sum + s.count; }, 0);
    const extrasArticleCount = extras.reduce(function (sum, s) { return sum + s.count; }, 0);
    const corePaperKeys = new Set();
    core.forEach(function (s) { s.papers.forEach(function (p) { corePaperKeys.add(p.key); }); });

    return {
      core: core,
      extras: extras,
      routes: routes,
      indexReady: !!idx,
      stats: {
        posts: list.length,
        coreSeries: core.length,
        coreArticles: coreArticleCount,
        extrasSeries: extras.length,
        extrasArticles: extrasArticleCount,
        unassigned: list.length - coreArticleCount - extrasArticleCount,
        corePapers: corePaperKeys.size,
        routes: routes.length,
        latestDate: latestDate
      },
      bySlug: allSeries.reduce(function (map, s) { map[s.slug] = s; return map; }, Object.create(null)),
      routeBySlug: routes.reduce(function (map, r) { map[r.slug] = r; return map; }, Object.create(null))
    };
  }

  // ---------------------------------------------------------------- 渲染
  function seriesTabs(tab) {
    const active = tab === 'routes' ? 'routes' : 'series';
    return '<nav class="tn-tabs" role="tablist" aria-label="技术导航视图">' +
      '<a class="tn-tab' + (active === 'series' ? ' active' : '') + '" role="tab" aria-selected="' + (active === 'series') + '" href="#/tech">技术系列</a>' +
      '<a class="tn-tab' + (active === 'routes' ? ' active' : '') + '" role="tab" aria-selected="' + (active === 'routes') + '" href="#/tech?tab=routes">学习路线</a>' +
      '</nav>';
  }

  function coreRange(model) {
    const list = (model && Array.isArray(model.core) && model.core.length) ? model.core : CORE_SERIES;
    if (!list.length) return '';
    if (list.length === 1) return list[0].code;
    return list[0].code + '–' + list[list.length - 1].code;
  }

  function hubHeader(model) {
    const s = model.stats;
    const range = coreRange(model);
    return '<header class="tn-head">' +
      '<p class="tn-kicker">TECH KNOWLEDGE NAVIGATION</p>' +
      '<h1 class="page-title">技术导航</h1>' +
      '<p class="page-desc">按技术体系而不是发布时间组织机器人与工业自动化内容：' + esc(s.coreSeries) + ' 个核心系列' + (range ? '（' + esc(range) + '）' : '') + '、' + esc(s.routes) + ' 条学习路线，以及每个系列的论文与综合案例入口。</p>' +
      '<div class="tn-summary" aria-label="技术导航概览">' +
        '<span><strong>' + esc(s.coreSeries) + '</strong> 个核心技术系列</span>' +
        '<span><strong>' + esc(s.coreArticles) + '</strong> 篇系列文章</span>' +
        '<span><strong>' + esc(s.routes) + '</strong> 条学习路线</span>' +
        '<span>' + (model.indexReady ? '正文引用 <strong>' + esc(s.corePapers) + '</strong> 篇论文' : '论文索引加载中') + '</span>' +
      '</div>' +
      '<p class="tn-source-note">系列名称、文章顺序与数量实时来自文章元数据（series / seriesOrder），本页不维护第二份文章库。' +
        (s.latestDate ? ' 内容更新至 ' + esc(fmtDateShort(s.latestDate)) + '。' : '') + '</p>' +
    '</header>';
  }

  function progressBlock(kind, slug, total) {
    return '<div class="tn-progress" data-tn-' + kind + '-progress="' + esc(slug) + '" data-tn-' + kind + '-total="' + esc(total) + '">' +
      '<div class="tn-progress-head"><span class="tn-progress-text" role="status">正在读取本地阅读进度…</span></div>' +
      '<div class="tn-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="' + esc(total) + '" aria-valuenow="0">' +
        '<span class="tn-progress-bar"></span></div>' +
    '</div>';
  }

  // M3C-3：路线卡片 / 路线详情的「开始学习 / 继续学习」槽位。
  // 只读进度由 app.js 在同一份知识快照上计算后填充；这里不读写个人数据。
  function continueBlock(place, slug) {
    return '<div class="tn-route-continue tn-route-continue-' + esc(place) + '"' +
      ' data-tn-route-continue="' + esc(slug) + '" data-tn-continue-state="loading" role="status">' +
      '正在读取学习进度…</div>';
  }

  // 案例文案按识别档位分派：只有显式案例/显式工程实践可以称为案例；
  // 标题推断与“推荐收官阅读”必须明确说明没有标注案例，避免把末篇伪装成可复现案例。
  const CASE_COPY = {
    case: '显式综合案例：把系列方法落到一个可核对输入的工程案例，复现条件与结果见文章正文。',
    practice: '显式工程实践：记录可核对的工程过程；复现条件与数据以文章正文为准。',
    inferred: '按标题识别为系统实践，正文未标注「综合案例 / 工程实践」；是否附带可复现实验以正文为准。',
    recommended: '本系列尚未标注显式综合案例或工程实践；以下是按 seriesOrder 排定的收官阅读，属于推荐阅读，不是可复现的综合工程案例。'
  };

  function caseIcon(kind) {
    if (kind === 'recommended') return '📖';
    if (kind === 'inferred') return '📐';
    return '🧪';
  }

  function seriesCard(s) {
    const caseLink = s.cases.length
      ? '<a href="' + esc(postHref(s.cases[0].id)) + '" data-tn-case-kind="' + esc(s.caseKind) + '">' +
          caseIcon(s.caseKind) + ' ' + esc(s.caseLabel) + '</a>'
      : '';
    const paperLink = s.paperReady
      ? '<a href="' + esc(seriesHref(s.slug)) + '?focus=papers">📄 论文 ' + esc(s.paperCount) + ' 篇</a>'
      : '<a href="' + esc(seriesHref(s.slug)) + '">📄 论文索引加载中</a>';
    return '<article class="tn-series-card" data-tn-series="' + esc(s.slug) + '">' +
      '<div class="tn-card-top"><span class="tn-code">' + esc(s.code) + '</span><span class="tn-card-count">' + esc(s.count) + ' 篇 · 约 ' + esc(s.minutes) + ' 分钟</span></div>' +
      '<h2 class="tn-card-title"><a href="' + esc(seriesHref(s.slug)) + '">' + esc(s.name) + '</a></h2>' +
      '<p class="tn-positioning">' + esc(s.positioning) + '</p>' +
      progressBlock('series', s.slug, s.count) +
      '<div class="tn-card-links">' +
        (s.panorama ? '<a href="' + esc(postHref(s.panorama.id)) + '">🧭 技术全景</a>' : '') +
        caseLink + paperLink +
        '<a class="tn-primary-link" href="' + esc(seriesHref(s.slug)) + '">系列详情 →</a>' +
      '</div>' +
    '</article>';
  }

  function extraCard(s) {
    return '<article class="tn-extra-card" data-tn-series-extra="' + esc(s.slug) + '">' +
      '<div class="tn-extra-main"><h3><a href="' + esc(seriesHref(s.slug)) + '">' + esc(s.name) + '</a></h3>' +
      '<p>' + esc(truncate(s.positioning, 96)) + '</p></div>' +
      '<span class="tn-extra-count">' + esc(s.count) + ' 篇</span>' +
    '</article>';
  }

  function routeCard(r) {
    return '<article class="tn-route-card" data-tn-route="' + esc(r.slug) + '">' +
      '<div class="tn-card-top"><span class="tn-code">' + esc(r.code) + '</span><span class="tn-card-count">' + esc(r.stages.length) + ' 阶段 · ' + esc(r.articleCount) + ' 篇核心文章</span></div>' +
      '<h2 class="tn-card-title"><a href="' + esc(routeHref(r.slug)) + '">' + esc(r.title) + '</a></h2>' +
      '<p class="tn-positioning">' + esc(r.goal) + '</p>' +
      '<div class="tn-chiprow">' + r.prereq.slice(0, 3).map(function (p) { return '<span class="tn-chip">' + esc(p) + '</span>'; }).join('') + '</div>' +
      progressBlock('route', r.slug, r.articleCount) +
      continueBlock('card', r.slug) +
      '<div class="tn-card-links"><a class="tn-primary-link" href="' + esc(routeHref(r.slug)) + '">进入路线 →</a><span class="tn-muted">' + esc(r.short) + '</span></div>' +
    '</article>';
  }

  function renderHub(model, tab) {
    const range = coreRange(model);
    const body = tab === 'routes'
      ? '<section class="tn-section" aria-labelledby="tnRoutesTitle">' +
          '<div class="tn-section-head"><h2 id="tnRoutesTitle">' + esc(model.routes.length) + ' 条系统化学习路线</h2><p>路线是策展顺序，不替代系列；每条路线都标注阶段目标、先修知识、核心文章、案例与后续延伸。</p></div>' +
          '<div class="tn-route-grid">' + model.routes.map(routeCard).join('') + '</div>' +
        '</section>'
      : '<section class="tn-section" aria-labelledby="tnCoreTitle">' +
          '<div class="tn-section-head"><h2 id="tnCoreTitle">' + esc(model.core.length) + ' 个核心技术系列' + (range ? '（' + esc(range) + '）' : '') + '</h2><p>从体系全景到工业落地。每个系列都可直接进入技术全景、按序文章、对应论文与综合案例。</p></div>' +
          '<div class="tn-series-grid">' + model.core.map(seriesCard).join('') + '</div>' +
          (model.extras.length ? '<details class="tn-extra"><summary>其他技术系列（' + model.extras.length + '）</summary><div class="tn-extra-list">' + model.extras.map(extraCard).join('') + '</div></details>' : '') +
        '</section>';

    return '<div class="tn-page" data-tn-view="hub" data-tn-tab="' + esc(tab) + '">' +
      hubHeader(model) + seriesTabs(tab) + body +
    '</div>';
  }

  function articleRow(a, number) {
    const tags = a.tags.slice(0, 3).map(function (t) { return '<span class="tn-tag">' + esc(t) + '</span>'; }).join('');
    const meta = [];
    if (a.readingMinutes) meta.push(esc(a.readingMinutes) + ' 分钟');
    if (a.date) meta.push(esc(fmtDateShort(a.date)));
    return '<li class="tn-article" data-tn-post="' + esc(a.id) + '">' +
      '<span class="tn-order">' + esc(number) + '</span>' +
      '<div class="tn-article-main">' +
        '<a class="tn-article-title" href="' + esc(postHref(a.id)) + '">' + esc(a.title) + '</a>' +
        '<span class="tn-article-meta">' + meta.join(' · ') + '</span>' +
        (tags ? '<span class="tn-article-tags">' + tags + '</span>' : '') +
      '</div>' +
      '<span class="tn-status tn-status-loading" data-tn-status>···</span>' +
    '</li>';
  }

  function paperSection(s) {
    if (!s.paperReady) {
      return '<section class="tn-section tn-papers-section" data-tn-papers="0" aria-labelledby="tnPapersTitle">' +
        '<h2 id="tnPapersTitle">对应论文</h2>' +
        '<p class="tn-empty">论文索引尚未加载；联网后重新进入本页即可显示本系列正文显式引用的论文。</p>' +
        '<p><a href="#/papers">前往论文与学习资料 →</a></p>' +
      '</section>';
    }
    if (!s.papers.length) {
      return '<section class="tn-section tn-papers-section" data-tn-papers="0" aria-labelledby="tnPapersTitle">' +
        '<h2 id="tnPapersTitle">对应论文</h2>' +
        '<p class="tn-empty">本系列正文尚未显式引用论文；可先浏览 <a href="#/papers">论文与学习资料</a>。</p>' +
      '</section>';
    }
    const top = s.papers.slice(0, 4);
    const all = s.papers;
    return '<section class="tn-section tn-papers-section" data-tn-papers="' + esc(s.papers.length) + '" aria-labelledby="tnPapersTitle">' +
      '<div class="tn-section-head"><h2 id="tnPapersTitle">对应论文</h2><p>按本系列正文的显式引用统计，共 ' + esc(s.papers.length) + ' 篇；链接直接打开论文深链。</p></div>' +
      '<div class="tn-paper-top">' + top.map(function (p) {
        return '<a class="tn-paper-chip" href="' + esc(p.href) + '" title="' + esc(p.title) + '">' + esc(p.title) + '<span>引用 ' + esc(p.count) + ' 篇</span></a>';
      }).join('') + '</div>' +
      '<details class="tn-paper-details"><summary>查看全部 ' + esc(all.length) + ' 篇论文</summary>' +
        '<ol class="tn-paper-list">' + all.map(function (p) {
          return '<li><a href="' + esc(p.href) + '">' + esc(p.title) + '</a><span>引用 ' + esc(p.count) + ' 篇</span></li>';
        }).join('') + '</ol>' +
      '</details>' +
    '</section>';
  }

  function relationCard(rel, direction, series) {
    if (!rel) {
      const idx = series ? canonicalIndex(series.name) : -1;
      const text = direction === '前置系列'
        ? (idx === 0
            ? '体系入口，无前置系列；建议先读本系列全景。'
            : '体系顺序中更靠前的系列暂未收录；建议先读本系列全景，并按「先修建议」补齐基础。')
        : (idx === CORE_SERIES.length - 1
            ? '体系终点；可回到 R3/R5 继续深入。'
            : '体系顺序中更靠后的系列暂未收录；可先按本系列的产出继续实践。');
      return '<div class="tn-rel-card tn-rel-empty"><span class="tn-rel-dir">' + direction + '</span><p>' + text + '</p></div>';
    }
    const linkCount = rel.outCount == null
      ? '正文互链计数需论文/引用索引'
      : '正文互链：本系列 → ' + esc(rel.outCount) + ' 处，反向 ' + esc(rel.inCount) + ' 处';
    // 有系列未收录时把“跳过了谁”写清楚，读者才知道描述指向的是实际下一站。
    const skipNote = rel.skipped && rel.skipped.length
      ? '<p class="tn-rel-count">体系顺序中 ' + esc(rel.skipped.join('、')) + ' 未收录，已按实际指向重写描述。</p>'
      : '';
    return '<div class="tn-rel-card' + (rel.canonical ? '' : ' tn-rel-rewritten') + '" data-tn-rel-canonical="' + (rel.canonical ? '1' : '0') + '">' +
      '<span class="tn-rel-dir">' + direction + ' · ' + esc(rel.code || '') + '</span>' +
      '<h3><a href="' + esc(seriesHref(rel.slug)) + '">' + esc(rel.name) + '</a></h3>' +
      '<p>' + esc(rel.reason || '') + '</p>' + skipNote +
      '<p class="tn-rel-count">' + linkCount + '</p></div>';
  }

  function renderSeries(s, model) {
    const sib = s.core;
    const routeChips = s.routes.map(function (slug) {
      const r = model.routeBySlug[slug];
      return r ? '<a class="tn-chip tn-chip-link" href="' + esc(routeHref(r.slug)) + '">' + esc(r.code) + ' · ' + esc(r.title) + '</a>' : '';
    }).join('');
    const overview = s.panorama
      ? '<section class="tn-panorama" aria-labelledby="tnPanoramaTitle">' +
          '<div><p class="tn-kicker">TECH OVERVIEW</p><h2 id="tnPanoramaTitle">技术全景 / 路线图</h2>' +
          '<a class="tn-panorama-link" href="' + esc(postHref(s.panorama.id)) + '">' + esc(s.panorama.title) + '</a>' +
          '<p class="tn-muted">先读全景建立术语与分层，再按 seriesOrder 向下推进。</p></div>' +
          '<span class="tn-panorama-badge">第 ' + esc(s.panorama.seriesOrder || 1) + ' 篇</span>' +
        '</section>'
      : '';
    const cases = s.cases.length
      ? '<section class="tn-section tn-cases" data-tn-case-kind="' + esc(s.caseKind) + '" aria-labelledby="tnCasesTitle"><div class="tn-section-head"><h2 id="tnCasesTitle">' + esc(s.caseLabel) + '</h2><p>' + esc(CASE_COPY[s.caseKind] || '') + '</p></div>' +
          '<div class="tn-case-grid">' + s.cases.map(function (c) {
            return '<article class="tn-case-card" data-tn-case-kind="' + esc(s.caseKind) + '"><a href="' + esc(postHref(c.id)) + '">' + esc(c.title) + '</a>' +
              '<p>' + esc(truncate(c.excerpt, 140)) + '</p>' +
              '<span class="tn-article-meta">' + esc(c.readingMinutes || 0) + ' 分钟 · ' + esc(c.tags.slice(0, 3).join(' / ')) + '</span></article>';
          }).join('') + '</div></section>'
      : '';
    const relations = sib
      ? '<section class="tn-section" aria-labelledby="tnRelTitle"><div class="tn-section-head"><h2 id="tnRelTitle">与前后系列的真实关联</h2><p>顺序来自 ' + esc(coreRange(model)) + ' 体系；互链数量来自正文显式链接索引，不是按编号推断。</p></div>' +
          '<div class="tn-rel-grid">' + relationCard(s.prev, '前置系列', s) + relationCard(s.next, '后续系列', s) + '</div></section>'
      : (s.relatedSlugs.length ? '<section class="tn-section" aria-labelledby="tnRelTitle"><div class="tn-section-head"><h2 id="tnRelTitle">关联系列</h2><p>补充系列与核心技术系列的真实交叉。</p></div><div class="tn-rel-grid">' +
          s.relatedSlugs.map(function (slug) { const rel = model.bySlug[slug]; return rel ? '<div class="tn-rel-card"><span class="tn-rel-dir">关联</span><h3><a href="' + esc(seriesHref(rel.slug)) + '">' + esc(rel.name) + '</a></h3><p>' + esc(rel.positioning) + '</p></div>' : ''; }).join('') +
        '</div></section>' : '');

    return '<div class="tn-page tn-series-detail" data-tn-series-detail="' + esc(s.slug) + '">' +
      '<nav class="tn-breadcrumb" aria-label="面包屑"><a href="#/tech">技术导航</a><span>›</span><span>' + esc(s.code) + '</span></nav>' +
      '<header class="tn-detail-head">' +
        '<div class="tn-detail-title"><span class="tn-code tn-code-lg">' + esc(s.code) + '</span><h1 class="page-title">' + esc(s.name) + '</h1></div>' +
        '<p class="page-desc">' + esc(s.positioning) + '</p>' +
        '<div class="tn-facts"><span><strong>' + esc(s.count) + '</strong> 篇文章</span><span>约 ' + esc(s.minutes) + ' 分钟</span><span>' + (s.paperReady ? '<strong>' + esc(s.paperCount) + '</strong> 篇对应论文' : '论文索引加载中') + '</span>' +
          (s.cases.length
            ? '<span><strong>' + esc(s.cases.length) + '</strong> ' + (s.caseKind === 'recommended' ? '篇推荐收官阅读' : '个' + esc(s.caseLabel)) + '</span>'
            : '') + '</div>' +
        progressBlock('series', s.slug, s.count) +
        '<p class="tn-muted tn-progress-note">阅读进度只读自本地知识库；进入本页不会写入、修改或清空你的阅读记录。</p>' +
      '</header>' +
      '<div class="tn-detail-grid">' +
        '<section class="tn-info-card"><h2>先修建议</h2><ul>' + s.prereq.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></section>' +
        '<section class="tn-info-card"><h2>读完能做到</h2><ul>' + s.outcomes.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></section>' +
      '</div>' +
      overview +
      '<section class="tn-section" aria-labelledby="tnRoadmapTitle">' +
        '<div class="tn-section-head"><h2 id="tnRoadmapTitle">系列路线图</h2><p>严格按现有 seriesOrder 排序；序号即系列内顺序，不从总数或固定清单推导。</p></div>' +
        '<ol class="tn-article-list">' + s.articles.map(function (a, i) { return articleRow(a, pad2(a.seriesOrder || i + 1)); }).join('') + '</ol>' +
      '</section>' +
      cases +
      paperSection(s) +
      relations +
      (routeChips ? '<section class="tn-section"><h2>收录本系列的学习路线</h2><div class="tn-chiprow">' + routeChips + '</div></section>' : '') +
      '<p class="tn-back"><a href="#/tech">← 返回技术导航</a></p>' +
    '</div>';
  }

  function stageCard(stage, routeSlug) {
    const articles = stage.articles.length
      ? '<ol class="tn-article-list tn-stage-articles">' + stage.articles.map(function (a, i) { return articleRow(a, pad2(i + 1)); }).join('') + '</ol>'
      : '<p class="tn-empty">本阶段文章暂不可用。</p>';
    const labs = stage.labs.length
      ? '<div class="tn-stage-labs"><span>动手实验：</span>' + stage.labs.map(function (l) { return '<a href="' + esc(l.href) + '">' + esc(l.label) + ' →</a>'; }).join('') + '</div>'
      : '';
    const cases = stage.cases.length
      ? '<p class="tn-stage-case">阶段案例：' + stage.cases.map(function (c) { return '<a href="' + esc(postHref(c.id)) + '">' + esc(c.title) + '</a>'; }).join('、') + '</p>'
      : '';
    const stageProgress = '<div class="tn-stage-progress" data-tn-stage-progress="' +
      esc(routeSlug + ':' + stage.index) + '" data-tn-stage-state="loading" role="status">正在读取阶段进度…</div>';
    return '<li class="tn-stage" data-tn-stage="' + esc(routeSlug + ':' + stage.index) + '">' +
      '<div class="tn-stage-head"><span class="tn-stage-num">阶段 ' + esc(stage.index) + '</span><h3>' + esc(stage.title) + '</h3></div>' +
      stageProgress +
      '<p class="tn-stage-goal"><strong>阶段目标：</strong>' + esc(stage.goal) + '</p>' +
      '<p class="tn-stage-prereq"><strong>先修：</strong>' + esc(stage.prereq) + '</p>' +
      (stage.note ? '<p class="tn-stage-note">为什么这样排：' + esc(stage.note) + '</p>' : '') +
      articles + labs + cases +
    '</li>';
  }

  function renderRoute(r, model) {
    const intro = r.intro.length
      ? '<section class="tn-route-intro"><div><p class="tn-kicker">ROUTE OVERVIEW</p><h2>路线导览</h2><a href="' + esc(postHref(r.intro[0].id)) + '">' + esc(r.intro[0].title) + '</a><p class="tn-muted">先读导览建立整体地图，再按阶段推进。</p></div></section>'
      : '';
    const cases = r.cases.length
      ? '<section class="tn-section" aria-labelledby="tnRouteCaseTitle"><div class="tn-section-head"><h2 id="tnRouteCaseTitle">路线案例</h2><p>路线终点必须落到一个可复现、可核对的工程案例。</p></div><div class="tn-case-grid">' +
          r.cases.map(function (c) {
            return '<article class="tn-case-card"><a href="' + esc(postHref(c.id)) + '">' + esc(c.title) + '</a><p>' + esc(truncate(c.excerpt, 140)) + '</p></article>';
          }).join('') + '</div></section>'
      : '';
    const extension = r.extensions.length
      ? '<section class="tn-section" aria-labelledby="tnExtensionTitle"><div class="tn-section-head"><h2 id="tnExtensionTitle">后续延伸</h2><p>完成本路线后，按目标选择下一段。</p></div><div class="tn-extension-list">' +
          r.extensions.map(function (e) {
            const internal = String(e.href || '').indexOf('#/') === 0;
            return '<a class="tn-extension" href="' + esc(e.href) + '"' + (internal ? '' : ' rel="noopener"') + '><strong>' + esc(e.label) + '</strong><span>' + esc(e.note || '') + '</span></a>';
          }).join('') + '</div></section>'
      : '';
    const seriesLinks = r.seriesSlugs.length
      ? '<section class="tn-section" aria-labelledby="tnRouteSeriesTitle"><h2 id="tnRouteSeriesTitle">涉及系列</h2><div class="tn-chiprow">' +
          r.seriesSlugs.map(function (slug) {
            const s = model.bySlug[slug];
            return s ? '<a class="tn-chip tn-chip-link" href="' + esc(seriesHref(s.slug)) + '">' + esc(s.code) + ' · ' + esc(s.name) + '</a>' : '';
          }).join('') + '</div></section>'
      : '';
    return '<div class="tn-page tn-route-detail" data-tn-route-detail="' + esc(r.slug) + '">' +
      '<nav class="tn-breadcrumb" aria-label="面包屑"><a href="#/tech?tab=routes">学习路线</a><span>›</span><span>' + esc(r.code) + '</span></nav>' +
      '<header class="tn-detail-head">' +
        '<div class="tn-detail-title"><span class="tn-code tn-code-lg">' + esc(r.code) + '</span><h1 class="page-title">' + esc(r.title) + '</h1></div>' +
        '<p class="page-desc">' + esc(r.goal) + '</p>' +
        '<div class="tn-facts"><span><strong>' + esc(r.stages.length) + '</strong> 个阶段</span><span><strong>' + esc(r.articleCount) + '</strong> 篇核心文章</span><span>约 ' + esc(r.minutes) + ' 分钟</span><span><strong>' + esc(r.cases.length) + '</strong> 个案例</span></div>' +
        '<p class="tn-muted">适合：' + esc(r.audience) + '</p>' +
        progressBlock('route', r.slug, r.articleCount) +
        continueBlock('detail', r.slug) +
        '<p class="tn-muted tn-progress-note">阅读进度只读自本地知识库；进入本页不会写入、修改或清空你的阅读记录。</p>' +
      '</header>' +
      '<div class="tn-detail-grid">' +
        '<section class="tn-info-card"><h2>先修知识</h2><ul>' + r.prereq.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></section>' +
        '<section class="tn-info-card"><h2>完成后能做到</h2><ul>' + r.outcomes.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></section>' +
      '</div>' +
      intro +
      '<section class="tn-section" aria-labelledby="tnStagesTitle"><div class="tn-section-head"><h2 id="tnStagesTitle">阶段路线</h2><p>每个阶段只放该目标必需的文章；读完再进入下一阶段。</p></div>' +
        '<ol class="tn-stages">' + r.stages.map(function (stage) { return stageCard(stage, r.slug); }).join('') + '</ol>' +
      '</section>' +
      cases + extension +
      seriesLinks +
      '<p class="tn-back"><a href="#/tech?tab=routes">← 返回学习路线</a> · <a href="#/tech">技术系列</a></p>' +
    '</div>';
  }

  function renderNotFound(parsed) {
    return '<div class="tn-page tn-notfound"><h1 class="page-title">技术导航页面不存在</h1>' +
      '<p>没有找到 <code>' + esc(parsed && parsed.path ? parsed.path : '') + '</code> 对应的系列或路线。</p>' +
      '<p><a href="#/tech">返回技术导航</a> · <a href="#/tech?tab=routes">查看学习路线</a></p></div>';
  }

  function parseHash(hash) {
    let h = String(hash == null ? '' : hash).replace(/^#/, '');
    let query = '';
    const q = h.indexOf('?');
    if (q !== -1) { query = h.slice(q + 1); h = h.slice(0, q); }
    const params = new URLSearchParams(query);
    if (h === '/tech' || h === '/tech/' || h === '') {
      if (h === '') return { kind: 'unknown', path: h };
      return { kind: 'hub', tab: params.get('tab') === 'routes' ? 'routes' : 'series', focus: '' };
    }
    const seriesMatch = /^\/tech\/series\/([^/]+)$/.exec(h);
    if (seriesMatch) {
      return {
        kind: 'series',
        slug: decodeSlug(seriesMatch[1]),
        focus: params.get('focus') === 'papers' ? 'papers' : '',
        path: h
      };
    }
    const routeMatch = /^\/tech\/route\/([^/]+)$/.exec(h);
    if (routeMatch) {
      return { kind: 'route', slug: decodeSlug(routeMatch[1]), focus: '', path: h };
    }
    return { kind: 'unknown', path: h };
  }

  function renderPage(parsed, model) {
    if (!parsed || parsed.kind === 'unknown') {
      return { html: renderNotFound(parsed), title: '技术导航', desc: '技术导航页面不存在', kind: 'unknown' };
    }
    if (parsed.kind === 'hub') {
      const range = coreRange(model);
      return {
        html: renderHub(model, parsed.tab),
        title: '技术导航',
        desc: '机器人与工业自动化 ' + (range ? range + ' ' : '') + '系列与 ' + model.stats.routes + ' 条学习路线的统一入口',
        kind: 'hub'
      };
    }
    if (parsed.kind === 'series') {
      const s = model.bySlug[parsed.slug];
      if (!s) return { html: renderNotFound(parsed), title: '系列不存在', desc: '没有找到对应的技术系列', kind: 'unknown' };
      return { html: renderSeries(s, model), title: s.code + ' · ' + s.name, desc: truncate(s.positioning, 120), kind: 'series' };
    }
    if (parsed.kind === 'route') {
      const r = model.routeBySlug[parsed.slug];
      if (!r) return { html: renderNotFound(parsed), title: '路线不存在', desc: '没有找到对应的学习路线', kind: 'unknown' };
      return { html: renderRoute(r, model), title: r.title, desc: truncate(r.goal, 120), kind: 'route' };
    }
    return { html: renderNotFound(parsed), title: '技术导航', desc: '', kind: 'unknown' };
  }

  return {
    CORE_SERIES: CORE_SERIES,
    EXTRA_SERIES: EXTRA_SERIES,
    ROUTES: ROUTES,
    buildModel: buildModel,
    renderPage: renderPage,
    parseHash: parseHash,
    _internals: { esc: esc, detectCases: detectCases, collectPapers: collectPapers, compareArticles: compareArticles }
  };
});
