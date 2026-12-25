/**
 * Blog Posts Data（元数据）
 *
 * 该文件由 scripts/split_posts.py 生成，请勿手工编辑：
 *   - 正文在 data/posts/<id>.md，按需加载（首次进入文章时）
 *   - 全文搜索语料在 data/search-index.json，首次搜索时加载
 *   - 完整性锚点在 data/posts/manifest.json
 *
 * 每篇文章包含: id, title, date, tags, excerpt, readingMinutes（正文由 id 索引）
 */

const POSTS = [
  {
    id: 'smart-manufacturing-joint-simulation-case',
    title: '智能制造综合工程实践：生产、物流、质量与调度联合仿真',
    date: '2026-12-08',
    tags: ['综合案例', '离散事件仿真', '调度对比', '可靠性断言', '智能制造'],
    excerpt: '用一个完全合成的四工位产线仿真，在相同外生输入下对比 FIFO 基线与动态调度，覆盖六类工况与 10 个种子，并给出可靠性断言与真实结果，包括无改善的指标。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 12,
    readingMinutes: 6
  },
  {
    id: 'industrial-ai-closed-loop-process-optimization',
    title: '工业 AI 生产闭环控制与优化',
    date: '2026-12-08',
    tags: ['闭环控制', 'PID 整定', '贝叶斯优化', '强化学习', '过程优化'],
    excerpt: '从 PID 整定与响应时间预算出发，说明贝叶斯优化与强化学习在过程优化中的位置，并给出 SIMC 整定与期望改进量计算的 Python 示例。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 11,
    readingMinutes: 4
  },
  {
    id: 'equipment-health-fault-diagnosis-predictive-maintenance',
    title: '设备健康管理、故障诊断与预测性维护',
    date: '2026-12-08',
    tags: ['预测性维护', '故障诊断', '剩余寿命', '振动分析', 'C-MAPSS'],
    excerpt: '从振动特征频率与统计指标出发，说明故障诊断与剩余寿命预测的区别，并用 Python 计算轴承特征频率与 RMS、峭度等健康指标。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 10,
    readingMinutes: 4
  },
  {
    id: 'industrial-digital-twin-discrete-event-simulation',
    title: '工业数字孪生与离散事件仿真',
    date: '2026-12-08',
    tags: ['数字孪生', '离散事件仿真', '事件日历', '模型验证', '仿真时钟'],
    excerpt: '从数字孪生的三类形态出发，解释离散事件仿真的实体、资源、队列与事件日历，并用 Python 标准库实现一个最小的事件驱动仿真循环。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 9,
    readingMinutes: 4
  },
  {
    id: 'production-scheduling-resource-allocation',
    title: '生产调度、资源分配与组合优化',
    date: '2026-12-08',
    tags: ['生产调度', '组合优化', '派工规则', '约翰逊法则', '作业车间'],
    excerpt: '从 Graham 等人的 α|β|γ 记号出发，对比派工规则、精确算法（约翰逊法则与整数规划）和强化学习调度，说明何时该用哪种方法。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 8,
    readingMinutes: 4
  },
  {
    id: 'agv-amr-factory-logistics',
    title: 'AGV、AMR 与工厂智能物流',
    date: '2026-12-08',
    tags: ['AGV', 'AMR', '智能物流', '调度规则', '载具管理'],
    excerpt: '从车队规模估算、派车规则与死锁规避出发，说明 AGV 与 AMR 在工厂物流中的分工，并给出一个用 Little 定律估算车队规模与运输能力的 Python 示例。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 7,
    readingMinutes: 3
  },
  {
    id: 'industrial-ai-defect-detection-quality-prediction',
    title: '工业 AI 缺陷检测、异常检测与质量预测',
    date: '2026-12-08',
    tags: ['缺陷检测', '异常检测', '质量预测', 'PatchCore', 'SPC'],
    excerpt: '从工业缺陷样本稀缺出发，对比监督分割、单类方法与基于记忆库的无监督异常检测，并把统计过程控制与回归预测接到质量闭环。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 6,
    readingMinutes: 4
  },
  {
    id: 'industrial-machine-vision-calibration-inspection',
    title: '工业机器视觉、标定与精密检测',
    date: '2026-12-08',
    tags: ['机器视觉', '相机标定', '精密检测', '手眼标定', '远心镜头'],
    excerpt: '从针孔模型、畸变与重投影误差出发，说明工业视觉系统如何通过标定把像素测量转换为毫米级结论，并给出一个用 Python 计算重投影误差的示例。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 5,
    readingMinutes: 3
  },
  {
    id: 'industrial-protocols-it-ot-convergence',
    title: '工业通信协议与 IT/OT 融合',
    date: '2026-12-08',
    tags: ['工业通信', 'PROFINET', 'OPC UA', 'TSN', 'IT/OT 融合'],
    excerpt: '从周期、抖动与带宽预算出发，对比 PROFINET、EtherCAT、OPC UA、TSN 与 MQTT 的适用边界，并用 Python 估算周期网络的最坏排队时延。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 4,
    readingMinutes: 4
  },
  {
    id: 'plc-state-machine-industrial-control',
    title: 'PLC、状态机与工业控制系统',
    date: '2026-12-08',
    tags: ['PLC', '状态机', 'IEC 61131-3', '工业控制', '扫描周期'],
    excerpt: '从 PLC 扫描周期、IEC 61131-3 五种编程语言与确定性出发，用结构化文本实现一个可恢复、可拒绝过期命令的工位状态机，并说明响应时间预算与常见故障模式。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 3,
    readingMinutes: 4
  },
  {
    id: 'robot-workstation-end-effector-line-integration',
    title: '工业机器人工作站、末端执行器与产线集成',
    date: '2026-12-08',
    tags: ['工业机器人', '末端执行器', '工作站', '节拍', '产线集成'],
    excerpt: '从负载与惯量校核、TCP 与手眼标定、抓取力预算到节拍预算与安全接口，说明一个机器人工作站如何从机械选型走到可运行的产线单元。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 2,
    readingMinutes: 4
  },
  {
    id: 'industrial-robot-smart-manufacturing-panorama',
    title: '工业机器人与智能制造技术全景',
    date: '2026-12-08',
    tags: ['工业机器人', '智能制造', '全景', '产线集成', 'OEE'],
    excerpt: '从 ISA-95 分层、机器人工作站节拍与 OEE 出发，梳理工业机器人、PLC、工业通信、机器视觉、智能物流、调度、数字孪生与工业 AI 的技术全景与选型顺序。',
    series: '工业机器人与智能制造系列',
    seriesOrder: 1,
    readingMinutes: 5
  },
  {
    id: 'robot-software-engineering-case',
    title: '从感知输入到规划、执行和监控的机器人软件综合工程案例',
    date: '2026-12-07',
    tags: ['机器人', '软件工程', '综合案例', '故障恢复'],
    excerpt: '一个确定性 Python 教学仿真，跑通感知-任务-规划-执行-监控-回放-故障状态机全链路，覆盖六类验证场景。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 12,
    readingMinutes: 7
  },
  {
    id: 'robot-testing-rosbag2-diagnostics',
    title: '机器人系统测试、rosbag2、诊断、监控与故障恢复',
    date: '2026-12-07',
    tags: ['机器人', '测试', 'rosbag2', '可靠性'],
    excerpt: '机器人软件的静态分析、运行时保障、rosbag2 录制回放、诊断与看门狗，构建可验证、可恢复的可靠系统。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 11,
    readingMinutes: 4
  },
  {
    id: 'robot-realtime-deployment',
    title: '机器人实时软件部署：通信延迟、抖动、调度与确定性',
    date: '2026-12-07',
    tags: ['机器人', '实时系统', '调度', '部署'],
    excerpt: '机器人软件的时延与抖动来源、PREEMPT_RT 与调度策略、DDS 实时配置，以及如何量化与保证确定性。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 10,
    readingMinutes: 3
  },
  {
    id: 'nav2-behavior-tree-navigation',
    title: 'Nav2、行为树、移动机器人定位导航与任务执行',
    date: '2026-12-07',
    tags: ['机器人', 'Nav2', '行为树', '导航'],
    excerpt: 'Nav2 的行为树任务编排、定位（AMCL/SLAM Toolbox）、全局/局部规划与恢复行为，移动机器人导航的软件架构。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 9,
    readingMinutes: 4
  },
  {
    id: 'robot-simulation-physics-engines',
    title: '机器人仿真物理引擎：接触、约束、摩擦与数值求解',
    date: '2026-12-07',
    tags: ['机器人', '仿真', '物理引擎', '接触动力学'],
    excerpt: '刚体仿真的接触互补、库仑摩擦、时间步进与约束求解，解释仿真穿透、抖动与能量漂移的数值根源。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 8,
    readingMinutes: 4
  },
  {
    id: 'gazebo-mujoco-isaac-sim-comparison',
    title: 'Gazebo、MuJoCo、Isaac Sim 与 Isaac Lab 仿真平台对比',
    date: '2026-12-07',
    tags: ['机器人', '仿真', 'Gazebo', 'Isaac Sim'],
    excerpt: '四类机器人仿真平台的定位、物理引擎、GPU 加速与适用场景，厘清 Gazebo Classic 与新 Gazebo、Isaac Sim 与 Isaac Lab 的区别。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 7,
    readingMinutes: 4
  },
  {
    id: 'ros2-control-hardware-interface',
    title: 'ros2_control、Controller Manager 与机器人硬件接口',
    date: '2026-12-07',
    tags: ['机器人', 'ros2_control', '控制', '实时'],
    excerpt: 'ros2_control 的 Controller Manager、硬件抽象与控制器链，把规划轨迹变成关节力矩/速度，并隔离真实硬件与仿真。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 6,
    readingMinutes: 3
  },
  {
    id: 'moveit2-planning-scene-execution',
    title: 'MoveIt 2 运动规划架构、Planning Scene 与轨迹执行',
    date: '2026-12-07',
    tags: ['机器人', 'MoveIt 2', '运动规划', 'ROS 2'],
    excerpt: 'MoveIt 2 的 move_group 架构、Planning Scene 世界模型、规划管线与轨迹执行，把 R4 的规划算法接入软件系统。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 5,
    readingMinutes: 4
  },
  {
    id: 'urdf-xacro-srdf-tf2-model',
    title: 'URDF、Xacro、SRDF、TF2 与机器人模型描述',
    date: '2026-12-07',
    tags: ['机器人', 'URDF', 'TF2', '运动学'],
    excerpt: 'URDF/Xacro 描述连杆与关节，SRDF 补充语义，TF2 维护坐标变换树，构成规划、控制与仿真共用的几何基础。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 4,
    readingMinutes: 4
  },
  {
    id: 'ros2-executor-lifecycle-concurrency',
    title: 'ROS 2 执行机制：Executor、Callback Group、Lifecycle 与并发',
    date: '2026-12-07',
    tags: ['机器人', 'ROS 2', 'Executor', '实时调度'],
    excerpt: 'Executor 如何调度回调、Callback Group 如何控制并发、Lifecycle 如何管理节点状态，以及处理链的实时性分析。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 3,
    readingMinutes: 4
  },
  {
    id: 'ros2-dds-qos-communication',
    title: 'ROS 2 通信机制：DDS、QoS、Topic、Service 与 Action',
    date: '2026-12-07',
    tags: ['机器人', 'ROS 2', 'DDS', 'QoS'],
    excerpt: 'ROS 2 以 DDS 为底座的发布订阅、服务与动作通信，QoS 策略如何决定可靠性、时延与资源占用。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 2,
    readingMinutes: 5
  },
  {
    id: 'robot-software-engineering-panorama',
    title: '机器人软件工程技术全景与系统架构',
    date: '2026-12-07',
    tags: ['机器人', '软件工程', 'ROS 2', '系统架构'],
    excerpt: '从感知到执行的机器人软件分层、中间件选型与模块化架构，把算法落到可部署、可测试、可维护的工程系统。',
    series: '机器人软件工程与仿真系列',
    seriesOrder: 1,
    readingMinutes: 5
  },
  {
    id: 'robot-trajectory-time-parameterization',
    title: '机器人轨迹时间参数化、TOPP-RA、Ruckig 与速度、加速度、Jerk 约束',
    date: '2026-12-07',
    tags: ['机器人', '运动规划', '运动控制', '机械臂'],
    excerpt: '从五次多项式的闭式峰值到 TOPP-RA 的可达性分析与 Ruckig 的即时生成，说明约束来源与退化情形。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 7,
    readingMinutes: 6
  },
  {
    id: 'robot-sampling-based-motion-planning',
    title: 'PRM、RRT、RRT* 与 BIT* 等采样式运动规划算法',
    date: '2026-12-07',
    tags: ['机器人', '运动规划', '算法', '机械臂'],
    excerpt: '按概率完备与渐近最优区分 PRM、RRT、RRT*、BIT* 与 FMT*，并给出捷径平滑的实用后处理。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 5,
    readingMinutes: 7
  },
  {
    id: 'robot-rigid-body-dynamics-algorithms',
    title: '机器人刚体动力学、拉格朗日法、RNEA、CRBA 与 ABA',
    date: '2026-12-07',
    tags: ['机器人', '动力学', '数学', '机械臂'],
    excerpt: '对比拉格朗日法与三种递推算法，给出 RNEA 的实现要点与对称性、能量守恒验证。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 4,
    readingMinutes: 7
  },
  {
    id: 'robot-optimization-based-motion-planning',
    title: 'CHOMP、STOMP、TrajOpt 与优化式运动规划',
    date: '2026-12-07',
    tags: ['机器人', '运动规划', '优化', '机械臂'],
    excerpt: '比较协变梯度、随机探索与序列凸优化三条路线，给出信赖域与碰撞回退的实现骨架。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 6,
    readingMinutes: 6
  },
  {
    id: 'robot-operational-space-impedance-control',
    title: '操作空间控制、混合位置力控制、阻抗与导纳控制的进阶工程应用',
    date: '2026-12-07',
    tags: ['机器人', '运动控制', '力控', '机械臂'],
    excerpt: '以末端动力学矩阵统一运动与力控制，说明选择矩阵、阻抗参数整定与接触稳定性的工程边界。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 11,
    readingMinutes: 5
  },
  {
    id: 'robot-motion-planning-control-panorama',
    title: '机器人运动规划与控制技术全景',
    date: '2026-12-07',
    tags: ['机器人', '运动规划', '运动控制', '机械臂'],
    excerpt: '从目标位姿到关节执行的五层链路，按运动学、动力学、规划、轨迹与控制的依赖关系给出选型顺序。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 1,
    readingMinutes: 5
  },
  {
    id: 'robot-motion-planning-control-case',
    title: '从目标位姿到机器人执行的端到端规划控制案例',
    date: '2026-12-07',
    tags: ['机器人', '运动规划', '运动控制', '工程实践'],
    excerpt: '在平面三连杆教学仿真中实测两种规划与两种控制方案，记录失败检测、约束违反与扰动下的反转结果。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 12,
    readingMinutes: 7
  },
  {
    id: 'robot-lqr-ilqr-ddp-mpc',
    title: 'LQR、iLQR、DDP 与模型预测控制',
    date: '2026-12-07',
    tags: ['机器人', '运动控制', '优化', '数学', 'MPC', '模型预测控制'],
    excerpt: '从 Riccati 递推到 iLQR 线性化与带控制约束的 DDP，再讨论 MPC 的终端项与实时性手段。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 10,
    readingMinutes: 7
  },
  {
    id: 'robot-lie-groups-se3-kinematics',
    title: 'SO(3)、SE(3)、李群李代数与机器人空间运动学',
    date: '2026-12-07',
    tags: ['机器人', '数学', '运动学', '机械臂'],
    excerpt: '确定位姿的表示、复合、求逆与微分约定，给出指数与对数映射在零角与平角处的分支处理。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 2,
    readingMinutes: 6
  },
  {
    id: 'robot-joint-servo-disturbance-compensation',
    title: '机器人关节伺服、PID、前馈、计算力矩控制与扰动补偿',
    date: '2026-12-07',
    tags: ['机器人', '运动控制', '机械臂', 'PID'],
    excerpt: '按反馈、前馈与扰动补偿三层组织伺服设计，给出按关节惯量设定增益的公式与验证清单。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 9,
    readingMinutes: 6
  },
  {
    id: 'robot-inverse-kinematics-jacobian-singularity',
    title: '机械臂逆运动学、雅可比矩阵、奇异性与冗余自由度控制',
    date: '2026-12-07',
    tags: ['机器人', '运动学', '机械臂', '数学'],
    excerpt: '解析与数值逆解、阻尼最小二乘、三类奇异性，以及任务优先级下的冗余自由度分配。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 3,
    readingMinutes: 7
  },
  {
    id: 'robot-collision-detection-realtime-planning',
    title: '机器人碰撞检测、距离场、连续碰撞检测与实时 GPU 规划',
    date: '2026-12-07',
    tags: ['机器人', '运动规划', '算法', '机械臂'],
    excerpt: '区分相交、距离与穿透三类查询，说明离散检测的漏检条件、距离场权衡与 GPU 批量化的前提。',
    series: '机器人运动规划与控制系列',
    seriesOrder: 8,
    readingMinutes: 6
  },
  {
    id: 'robot-policy-learning-roadmap',
    title: '机器人策略学习技术全景与学习路线',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', '深度学习', '强化学习'],
    excerpt: '从观测、动作接口和监督信号选择 BC、生成式策略、强化学习或 VLA，以固定闭环协议串起本系列。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 1,
    readingMinutes: 5
  },
  {
    id: 'behavior-cloning-dagger-imitation',
    title: 'Behavior Cloning、DAgger 与机器人模仿学习',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', '机器学习'],
    excerpt: '推导行为克隆的最大似然目标，分析访问分布偏移，设计专家查询、接管记录和恢复实验。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 2,
    readingMinutes: 4
  },
  {
    id: 'act-cvae-action-chunking',
    title: 'ACT 的 CVAE、动作分块与时序集成',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', '深度学习', '机械臂'],
    excerpt: '从变分目标、动作掩码及张量索引实现 ACT，计算不同动作块在同一执行时刻的时序集成。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 3,
    readingMinutes: 4
  },
  {
    id: 'diffusion-policy-training',
    title: 'Diffusion Policy 的数学原理与训练实现',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', '深度学习'],
    excerpt: '从高斯加噪推导扩散训练目标，核对反向采样、动作窗口和 DDPM、DDIM、蒸馏的工程取舍。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 4,
    readingMinutes: 4
  },
  {
    id: 'flow-matching-robot-actions',
    title: 'Flow Matching 的连续向量场与机器人动作生成',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', '深度学习', 'VLA'],
    excerpt: '推导条件路径的边缘向量场和训练目标，用数值积分检查生成时间方向、动作张量与采样成本。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 5,
    readingMinutes: 4
  },
  {
    id: 'ppo-sac-robot-reinforcement-learning',
    title: 'PPO、SAC 与机器人强化学习',
    date: '2026-12-03',
    tags: ['机器人', '强化学习', '运动控制'],
    excerpt: '对照 PPO 与 SAC 的采样和训练更新，从终止掩码、连续动作密度与奖励日志定位机器人强化学习故障。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 6,
    readingMinutes: 4
  },
  {
    id: 'iql-cql-offline-robot-rl',
    title: 'IQL、CQL 与离线机器人强化学习',
    date: '2026-12-03',
    tags: ['机器人', '强化学习', '机器学习'],
    excerpt: '以固定回放说明 IQL 的 expectile 与 CQL 的保守正则，给出数据覆盖、价值估计和闭环评测核查。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 7,
    readingMinutes: 4
  },
  {
    id: 'vla-pretraining-posttraining-finetuning',
    title: 'VLA 模型预训练、后训练与微调',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', 'VLA', '深度学习'],
    excerpt: '对照动作 token、连续动作专家及梯度路由，分阶段设计预训练、参数高效微调和在线后训练。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 8,
    readingMinutes: 4
  },
  {
    id: 'robot-teleoperation-demonstration-pipeline',
    title: '机器人遥操作、示教数据采集与数据处理',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', '机械臂', '技术笔记'],
    excerpt: '从主从遥操作或手持夹具建立可追溯示教，以因果对齐、坐标变换和回合切分生成训练样本。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 9,
    readingMinutes: 4
  },
  {
    id: 'sim-to-real-randomization-system-identification',
    title: 'Sim-to-Real 的域随机化与系统辨识',
    date: '2026-12-03',
    tags: ['机器人', '强化学习', '运动控制'],
    excerpt: '以辨识残差和物理参数范围设计域随机化，隔离视角、执行链及动力学误差并验证迁移。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 10,
    readingMinutes: 3
  },
  {
    id: 'robot-policy-inference-deployment',
    title: '机器人策略实时推理、部署与失效检测',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', 'VLA', '运动控制'],
    excerpt: '为动作块建立绝对时序、延迟预算、异步队列和失效检测，使用故障注入验收部署。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 11,
    readingMinutes: 4
  },
  {
    id: 'robot-learning-end-to-end-case',
    title: '从数据采集到部署验证的机器人学习工程案例',
    date: '2026-12-03',
    tags: ['机器人', '具身智能', '机械臂', '智能制造'],
    excerpt: '可运行的一维教学案例串起示教、行为克隆、受限闭环和过期指令检测，并给出桌面到位工位验收设计。',
    series: '机器人学习与策略训练系列',
    seriesOrder: 12,
    readingMinutes: 5
  },
  {
    id: 'robot-visual-grasping-ur5-system-design',
    title: '视觉抓取系统工程实践：UR5、固定相机与闭环执行',
    date: '2026-12-02',
    tags: ['机器人', '机械臂', '运动控制', '智能制造'],
    excerpt: '基于公开资料与合成教学案例，完整拆解UR5固定顶部Eye-to-Hand视觉抓取架构、T_base_grasp/T_grasp_tcp严格定义、ROS 2/MoveIt 2规划链路、IBVS/PBVS视觉伺服与误差预算。',
    series: '机器人视觉与操作系列',
    seriesOrder: 12,
    readingMinutes: 6
  },
  {
    id: 'open-vocabulary-robotic-manipulation',
    title: '开放词汇机器人操作：从视觉语言感知到任务级抓取',
    date: '2026-12-02',
    tags: ['机器人', '具身智能', 'VLA', '技术笔记'],
    excerpt: '对比CLIPort、VoxPoser、OK-Robot与2025–2026开放词汇操作/三维策略（FP3/AnyPart），阐明语言定位、空间关系、操作约束与安全执行之间的工程边界。',
    series: '机器人视觉与操作系列',
    seriesOrder: 11,
    readingMinutes: 4
  },
  {
    id: '6d-grasp-detection-contact-graspnet-anygrasp',
    title: '六自由度机器人抓取：Contact-GraspNet、GraspNet与AnyGrasp',
    date: '2026-12-02',
    tags: ['机器人', '机械臂', '深度学习', '技术笔记'],
    excerpt: '深入对比Contact-GraspNet、GraspNet-1Billion与AnyGrasp的SE(3)抓取表示、接触点约束、防碰撞筛选、可达性过滤，以及平面4-DoF与空间6-DoF抓取的选型边界。',
    series: '机器人视觉与操作系列',
    seriesOrder: 10,
    readingMinutes: 4
  },
  {
    id: 'planar-grasp-detection-ggcnn-grconvnet',
    title: '平面机器人抓取检测：GG-CNN与GR-ConvNet',
    date: '2026-12-02',
    tags: ['机器人', '机械臂', '深度学习', '技术笔记'],
    excerpt: '深入解析4-DoF平面抓取矩形参数、为何采用(cos 2θ, sin 2θ)消除角度跳变、GG-CNN与GR-ConvNet网络结构、Cornell/Jacquard数据集差异，以及固定顶部RGB-D抓取流程。',
    series: '机器人视觉与操作系列',
    seriesOrder: 9,
    readingMinutes: 8
  },
  {
    id: 'object-6d-pose-estimation-foundationpose',
    title: '六自由度物体位姿估计：从PnP到FoundationPose',
    date: '2026-12-02',
    tags: ['机器人', '三维视觉', '深度学习', '技术笔记'],
    excerpt: '解析SE(3)物体6D位姿估计、2D-3D PnP、MegaPose渲染对比与FoundationPose统一框架，深入讨论对称多解、ADD/ADD-S与BOP评测口径，以及物体位姿与夹爪抓取位姿的区别。',
    series: '机器人视觉与操作系列',
    seriesOrder: 8,
    readingMinutes: 4
  },
  {
    id: '3d-reconstruction-dust3r-mast3r-vggt',
    title: '从传统三维重建到VGGT：视觉几何基础模型',
    date: '2026-12-02',
    tags: ['机器人', 'SLAM', '深度学习', '技术笔记'],
    excerpt: '系统梳理SfM/MVS、DUSt3R点图预测、MASt3R三维匹配、VGGT多视图前馈重建与Depth Anything 3，严格区分重建/VO/SLAM与相对/度量/Sim(3)/SE(3)/SL(4)对齐边界。',
    series: '机器人视觉与操作系列',
    seriesOrder: 7,
    readingMinutes: 4
  },
  {
    id: 'rgbd-pointcloud-open3d-processing',
    title: 'RGB-D点云处理与Open3D：从深度图到三维几何分析',
    date: '2026-12-02',
    tags: ['机器人', '机械臂', '技术笔记'],
    excerpt: '详细推导RGB-D反投影、误差传播、Open3D体素滤波/离群点去除/RANSAC平面分割、PCA主方向估计与180°/特征值退化歧义，以及点到点/点到面ICP配准，附已验证最小数值示例。',
    series: '机器人视觉与操作系列',
    seriesOrder: 6,
    readingMinutes: 5
  },
  {
    id: 'depth-anything-metric-depth-estimation',
    title: 'Depth Anything与度量深度估计：从二维图像恢复空间距离',
    date: '2026-12-02',
    tags: ['机器人', '三维视觉', '深度学习', '技术笔记'],
    excerpt: '对比单目、双目、结构光与ToF传感原理，严格区分相对深度与度量深度，解析Depth Anything V1/V2/3与UniDepth的技术路线及传感器交叉验证方法。',
    series: '机器人视觉与操作系列',
    seriesOrder: 5,
    readingMinutes: 5
  },
  {
    id: 'segment-anything-sam-to-sam3',
    title: '从SAM到SAM 3：提示分割、视频跟踪与概念感知',
    date: '2026-12-02',
    tags: ['机器人', '深度学习', '具身智能', '技术笔记'],
    excerpt: '解析SAM、SAM 2与SAM 3的真实架构演进（图像提示分割、流式视频记忆与可提示概念分割），说明Grounded SAM集成与掩膜裁剪三维点云的工程边界。',
    series: '机器人视觉与操作系列',
    seriesOrder: 4,
    readingMinutes: 4
  },
  {
    id: 'object-detection-yolo-to-grounding-dino',
    title: '从YOLO到Grounding DINO：目标检测与开放词汇识别',
    date: '2026-12-02',
    tags: ['机器人', '深度学习', '具身智能', '技术笔记'],
    excerpt: '系统对比单阶段YOLO、集合预测DETR与开放集Grounding DINO的架构与损失函数，厘清Precision/Recall/IoU/mAP口径，给出工业固定类别与开放环境检测的选型边界。',
    series: '机器人视觉与操作系列',
    seriesOrder: 3,
    readingMinutes: 5
  },
  {
    id: 'camera-model-calibration-geometry',
    title: '相机模型、畸变与标定的数学原理',
    date: '2026-12-02',
    tags: ['机器人', '机械臂', '技术笔记'],
    excerpt: '系统推导针孔投影、内参矩阵K、径向与切向畸变模型、张正友平面棋盘格标定法、PnP与重投影误差、RGB-Depth对齐，以及相机标定与手眼标定的严格区分。',
    series: '机器人视觉与操作系列',
    seriesOrder: 2,
    readingMinutes: 6
  },
  {
    id: 'robot-perception-manipulation-panorama',
    title: '机器人视觉感知系统全景：从图像到物理动作',
    date: '2026-12-02',
    tags: ['机器人', '机械臂', '具身智能', '技术笔记'],
    excerpt: '系统梳理从相机成像、目标检测/分割、深度与三维重建、6-DoF位姿估计到平面/空间抓取、视觉伺服与UR5闭环集成的模块化技术栈，并对照端到端VLA的工程边界。',
    series: '机器人视觉与操作系列',
    seriesOrder: 1,
    readingMinutes: 14
  },
  {
    id: 'robotics-embodied-ai-panorama',
    title: '机器人技术全景：从传统控制到具身智能',
    date: '2026-12-01',
    tags: ['机器人', '具身智能', 'VLA', 'SLAM', '技术笔记'],
    excerpt: '机器人、VLA、SLAM 与具身智能六层技术体系总导航：贯通空间感知、任务认知、动作生成、运动规划与控制、数据评测及系统集成，并收录 27 项经核实的开源技术资源清单。',
    series: '机器人与具身智能系列',
    seriesOrder: 1,
    readingMinutes: 15
  },
  {
    id: 'vla-evolution-rt1-to-pi07',
    title: 'VLA模型技术演进：从RT-1到π₀.₇',
    date: '2026-11-30',
    tags: ['VLA', '具身智能', '机器人', '深度学习'],
    excerpt: '系统梳理 2022–2026 年 Vision-Language-Action（VLA）四代演进脉络：从 RT-1/RT-2 的离散动作 Token，到 Octo/OpenVLA/RDT-1B 开源跨本体，再到 π₀/π₀.₅/OFT/SmolVLA、GR00T N1.7 与 π*₀.₆/π₀.₇ 的在线经验学习与可引导基础模型。',
    series: '机器人与具身智能系列',
    seriesOrder: 2,
    readingMinutes: 10
  },
  {
    id: 'action-generation-act-diffusion-flow',
    title: 'ACT、Diffusion Policy与Flow Matching动作生成原理',
    date: '2026-11-29',
    tags: ['VLA', '具身智能', '机械臂', '深度学习'],
    excerpt: '深入推导机器人动作生成的三大核心数学范式：ACT 的动作分块与 CVAE、Diffusion Policy 的条件去噪 DDPM/DDIM 滚动时域控制，以及 π₀ 等采用的条件 Flow Matching。',
    series: '机器人与具身智能系列',
    seriesOrder: 3,
    readingMinutes: 9
  },
  {
    id: 'vla-architecture-vision-llm-action-head',
    title: 'VLA架构解析：视觉编码器、语言骨干与Action Head',
    date: '2026-11-28',
    tags: ['VLA', '具身智能', '深度学习', '技术笔记'],
    excerpt: '拆解现代 Vision-Language-Action 模型的三大核心模块：多视角视觉编码器（SigLIP/DINOv2/ViT）、语言推理骨干与知识隔离、动作表示与并行/流式 Action Head。',
    series: '机器人与具身智能系列',
    seriesOrder: 4,
    readingMinutes: 8
  },
  {
    id: 'robot-training-data-oxe-droid-lerobot',
    title: '机器人训练数据体系：Open X-Embodiment、DROID与LeRobot',
    date: '2026-11-27',
    tags: ['VLA', '具身智能', '机器人', '技术笔记'],
    excerpt: '解析具身智能数据底座：从 Open X-Embodiment 的跨本体 RLDS 混合语料、DROID 的全球标准化现场采集，到 LeRobot 数据格式与 2026 年大规模人类视频（EgoScale）与仿真数据补齐。',
    series: '机器人与具身智能系列',
    seriesOrder: 5,
    readingMinutes: 9
  },
  {
    id: 'evaluating-vla-benchmarks-generalization-real-robot',
    title: '如何正确评价VLA：Benchmark、泛化与真实机器人验证',
    date: '2026-11-26',
    tags: ['VLA', '具身智能', '机器人', '智能制造'],
    excerpt: '建立严谨的机器人策略评价框架：剖析 LIBERO、CALVIN、RoboCasa 与 SIMPLER 等基准的协议差异，拆解零样本与微调、多维泛化轴、延迟抖动以及工业级可靠性要求。',
    series: '机器人与具身智能系列',
    seriesOrder: 6,
    readingMinutes: 7
  },
  {
    id: 'world-models-and-world-action-models',
    title: 'World Model、World-Action Model与具身智能',
    date: '2026-11-25',
    tags: ['具身智能', 'VLA', '强化学习', '深度学习'],
    excerpt: '解析具身智能中的世界模型与 2026 年前沿 World-Action Model（WAM）：从潜在空间动力学、视频生成先验到 DreamZero 联合视频-动作预测及长短期记忆机制。',
    series: '机器人与具身智能系列',
    seriesOrder: 7,
    readingMinutes: 8
  },
  {
    id: 'orb-slam3-vins-mono-visual-inertial',
    title: 'ORB-SLAM3、VINS-Mono与视觉惯性定位',
    date: '2026-11-24',
    tags: ['SLAM', '机器人', '技术笔记'],
    excerpt: '解析视觉惯性定位（VIO / VI-SLAM）的核心数学与系统设计：IMU 预积分、VINS-Mono 滑窗边缘化与初始化、ORB-SLAM3 多地图 Atlas 及 MSCKF 滤波对比。',
    series: 'SLAM 技术系列',
    seriesOrder: 4,
    readingMinutes: 8
  },
  {
    id: 'fast-lio2-vs-lio-sam-math-architecture',
    title: 'FAST-LIO2与LIO-SAM的数学及系统架构对比',
    date: '2026-11-23',
    tags: ['SLAM', '机器人', '运动控制', '技术笔记'],
    excerpt: '从估计理论与数据结构深层对比激光惯性两大标杆：FAST-LIO2 的流形迭代误差卡尔曼滤波（ESIKF）+ ikd-Tree，与 LIO-SAM 的紧耦合因子图（iSAM2）+ 特征扫描匹配。',
    series: 'SLAM 技术系列',
    seriesOrder: 5,
    readingMinutes: 7
  },
  {
    id: 'lvi-sam-and-fast-livo2-tightly-coupled',
    title: 'LVI-SAM与FAST-LIVO2：多传感器紧耦合',
    date: '2026-11-22',
    tags: ['SLAM', '机器人', '技术笔记'],
    excerpt: '深入剖析 LiDAR + 视觉 + IMU 三模态紧耦合架构：对比 LVI-SAM 的双子系统协作因子图与 FAST-LIVO / FAST-LIVO2 的单流形稀疏直接法 ESIKF，分析退化接管与工程标定门槛。',
    series: 'SLAM 技术系列',
    seriesOrder: 6,
    readingMinutes: 8
  },
  {
    id: 'droid-slam-to-vggt-slam-learned-3d',
    title: '从DROID-SLAM到VGGT-SLAM：学习型三维空间感知',
    date: '2026-11-21',
    tags: ['SLAM', '深度学习', '机器学习', '机器人'],
    excerpt: '解析学习型三维空间感知的范式跃迁：从 DROID-SLAM 的可微光流密集束调整，到 MASt3R-SLAM 的双视图先验 Sim(3) 优化，再到 VGGT-SLAM 与 VGGT-SLAM 2.0 在 SL(4) 流形上的前馈子图对齐。',
    series: 'SLAM 技术系列',
    seriesOrder: 7,
    readingMinutes: 9
  },
  {
    id: 'visual-grasping-graspnet-anygrasp-hand-eye',
    title: '从视觉感知到机械臂抓取：GraspNet、AnyGrasp与手眼标定',
    date: '2026-11-20',
    tags: ['机械臂', '具身智能', '深度学习', '运动控制'],
    excerpt: '打通机械臂抓取的完整坐标与感知链路：从六维抓取位姿参数化、GraspNet-1Billion 与 AnyGrasp 的几何感知，到 Eye-in-Hand / Eye-to-Hand 手眼标定与力控安全兜底。',
    series: '机器人与具身智能系列',
    seriesOrder: 8,
    readingMinutes: 10
  },
  {
    id: 'embodied-ai-notes',
    title: '具身智能：让AI真正"住进"物理世界',
    date: '2026-08-09',
    tags: ['具身智能', 'AI', '机器人'],
    excerpt: '当大语言模型学会了推理与对话，下一步是什么？具身智能（Embodied AI）试图回答这个问题——让AI不仅能思考，还能在物理世界中感知、交互和行动。',
    readingMinutes: 3
  },
  {
    id: 'vla-model-intro',
    title: 'VLA模型入门：从RT-1到OpenVLA',
    date: '2026-07-28',
    tags: ['VLA', '深度学习', '机器人'],
    excerpt: 'Vision-Language-Action模型正在重新定义机器人控制范式。本文梳理从Google RT-1到OpenVLA的技术演进路线，帮助你快速建立对这个领域的认知框架。',
    readingMinutes: 5
  },
  {
    id: 'arm-trajectory-planning',
    title: '机械臂轨迹规划简述：从多项式到优化方法',
    date: '2026-07-15',
    tags: ['机械臂', '运动控制', '技术笔记'],
    excerpt: '机械臂的运动控制中，轨迹规划是核心环节之一。本文从最基础的多项式插值讲起，到现代优化方法，梳理一条清晰的学习路径。',
    readingMinutes: 3
  },
  {
    id: 'smart-production-line',
    title: '从传统产线到智能产线：我做产线智能化三年的总结',
    date: '2026-06-20',
    tags: ['智能制造', '产线', '随笔'],
    excerpt: '在产线智能化这个领域摸爬滚打了三年，踩过不少坑，也有一些自己的思考。这篇文章不是技术教程，更像是一份"经验沉淀"。',
    readingMinutes: 3
  },
  {
    id: 'shenzhen-weekend',
    title: '深圳周末好去处：我的私藏清单',
    date: '2026-06-08',
    tags: ['生活', '深圳', '随笔'],
    excerpt: '工作日在香港，周末回深圳。这半年探索了不少深圳周边的好地方，整理成一份清单，既是记录，也分享给同样在深港两地跑的朋友。',
    readingMinutes: 2
  },
  {
    id: 'robotics-textbook-notes',
    title: '读书笔记：《机器人学导论》前三章重点梳理',
    date: '2026-05-30',
    tags: ['读书笔记', '机器人', '技术笔记'],
    excerpt: 'Craig的《Introduction to Robotics》是机器人领域的经典教材。最近重新翻了一遍前三章，把核心概念和公式整理成笔记，方便查阅。',
    readingMinutes: 4
  },
  {
    id: 'sim-to-real-gap',
    title: 'Sim-to-Real Gap：具身智能落地的最后一公里',
    date: '2026-08-05',
    tags: ['具身智能', '深度学习', '技术笔记'],
    excerpt: '仿真环境里百战百胜的机器人策略，一到真实世界就拉胯。Sim-to-Real Gap是具身智能最硬的工程骨头之一，本文梳理主流的跨越方法。',
    readingMinutes: 3
  },
  {
    id: 'vla-industrial-challenges',
    title: 'VLA模型在工业场景的落地挑战与思考',
    date: '2026-07-25',
    tags: ['VLA', '智能制造', '产线'],
    excerpt: 'VLA模型在实验室里已经能倒水、收衣服了，但放到产线上做装配、检测、上下料？还差得远。本文聊聊VLA落地工业场景的几道硬坎。',
    readingMinutes: 4
  },
  {
    id: 'robot-grasping-survey',
    title: '机械臂抓取技术：从解析法到学习方法',
    date: '2026-07-10',
    tags: ['机械臂', '深度学习', '技术笔记'],
    excerpt: '抓取是机械臂最基础也最难的技能之一。从经典的力闭合分析到现在的端到端学习，本文梳理抓取技术的完整演进脉络。',
    readingMinutes: 4
  },
  {
    id: 'industrial-protocols-notes',
    title: '工业通信协议实战笔记：OPC UA、Modbus与Profinet',
    date: '2026-06-15',
    tags: ['智能制造', '产线', '技术笔记'],
    excerpt: '做产线智能化，绕不开设备通信。这篇整理我在实际项目中用过的三种主流工业协议——OPC UA、Modbus、Profinet的实战经验。',
    readingMinutes: 4
  },
  {
    id: 'force-compliance-control',
    title: '机械臂力控与柔顺控制：从阻抗控制到导纳控制',
    date: '2026-06-01',
    tags: ['机械臂', '运动控制', '技术笔记'],
    excerpt: '纯位置控制在接触任务中会"硬碰硬"——力控与柔顺控制让机械臂学会"温柔"。本文梳理阻抗控制、导纳控制和混合力位控制的核心原理。',
    readingMinutes: 4
  },
  {
    id: 'digital-twin-manufacturing',
    title: '数字孪生在产线中的应用：不只是好看的3D',
    date: '2026-05-15',
    tags: ['智能制造', '产线', '技术笔记'],
    excerpt: '数字孪生被炒得很热，但大部分项目最后只做出了一个"好看的3D看板"。本文聊聊数字孪生在产线中真正有价值的几个应用场景。',
    readingMinutes: 4
  },
  {
    id: 'ml-fundamentals-overview',
    title: '机器学习入门：从线性回归到深度学习',
    date: '2026-08-10',
    tags: ['机器学习', '深度学习', '技术笔记'],
    excerpt: '机器学习的概念满天飞，但底层逻辑其实很朴素。本文从一个线性回归讲起，一步步到深度学习，帮你建立完整的认知框架。',
    readingMinutes: 6
  },
  {
    id: 'rl-from-mdp-to-ppo',
    title: '强化学习入门：从MDP到PPO',
    date: '2026-08-03',
    tags: ['强化学习', '机器学习', '技术笔记'],
    excerpt: '强化学习是让AI学会"做决策"的框架。本文从马尔可夫决策过程讲起，一步步到当前最主流的PPO算法，帮你建立完整认知。',
    series: '强化学习系列',
    seriesOrder: 1,
    readingMinutes: 7
  },
  {
    id: 'slam-overview-filtering-to-graph',
    title: 'SLAM技术全景：从滤波到图优化',
    date: '2026-07-28',
    tags: ['SLAM', '机器人', '技术笔记'],
    excerpt: 'SLAM（同时定位与建图）是移动机器人的核心技术。本文从贝叶斯滤波讲到因子图优化，梳理SLAM的完整技术脉络。',
    series: 'SLAM 技术系列',
    seriesOrder: 1,
    readingMinutes: 9
  },
  {
    id: 'rl-robot-control',
    title: '强化学习在机器人控制中的应用',
    date: '2026-07-20',
    tags: ['强化学习', '机器人', '技术笔记'],
    excerpt: '强化学习让机器人不需要精确的动力学模型就能学会复杂技能。本文梳理RL在机器人控制中的应用实践，从仿真训练到真实部署。',
    series: '强化学习系列',
    seriesOrder: 2,
    readingMinutes: 6
  },
  {
    id: 'visual-slam-frontend',
    title: '视觉SLAM前端：特征提取与匹配',
    date: '2026-07-05',
    tags: ['SLAM', '深度学习', '技术笔记'],
    excerpt: '视觉SLAM的前端决定了系统的鲁棒性。本文从ORB特征讲到SuperPoint+SuperGlue，梳理特征提取与匹配的完整技术链路。',
    series: 'SLAM 技术系列',
    seriesOrder: 2,
    readingMinutes: 6
  },
  {
    id: 'deep-learning-in-slam',
    title: '深度学习在SLAM中的应用',
    date: '2026-06-25',
    tags: ['SLAM', '深度学习', '机器学习'],
    excerpt: '传统SLAM的瓶颈在哪？深度学习能解决什么？本文梳理深度学习在SLAM各个环节中的应用现状与落地挑战。',
    series: 'SLAM 技术系列',
    seriesOrder: 3,
    readingMinutes: 7
  },
  {
    id: 'industrial-closed-loop-control-architecture-engineering',
    title: '工业闭环控制系统工程架构：从测量链到执行器与安全接管',
    date: '2026-12-17',
    tags: ['工业闭环控制', '工业控制', '控制系统架构', '测量与执行器', '安全接管', '过程控制'],
    excerpt: '工业闭环控制在现场常败于时间链、执行器约束和模式交接。本文给出从测量、实时控制、监督到质量确认的分层架构，并用合成仿真量化测量延迟与接管恢复。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 1,
    readingMinutes: 9
  },
  {
    id: 'industrial-process-system-identification-dynamic-modeling',
    title: '工业过程系统辨识与动态响应建模：从阶跃试验到可验证模型',
    date: '2026-12-17',
    tags: ['系统辨识', '过程建模', '阶跃响应', '递推最小二乘', 'FOPDT', '工业闭环控制'],
    excerpt: '围绕 FOPDT、阶跃试验与遗忘因子 RLS 讲清过程建模、延迟估计、残差检查与激励条件，明确高 R² 不等于模型可外推。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 2,
    readingMinutes: 9
  },
  {
    id: 'pid-anti-windup-bumpless-transfer-engineering',
    title: 'PID 抗积分饱和、执行器约束与无扰切换的工程整定',
    date: '2026-12-17',
    tags: ['PID', '抗积分饱和', '无扰切换', '执行器约束', '过程控制', '工业闭环控制'],
    excerpt: '把 PID 抗积分饱和、速率限制、手动跟踪与串级配合放在同一个模式状态机下，对比无抗饱和、条件积分与反算法的合成仿真结果。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 3,
    readingMinutes: 8
  },
  {
    id: 'adaptive-control-online-parameter-estimation',
    title: '自适应控制与在线参数估计：从递推最小二乘到安全约束',
    date: '2026-12-17',
    tags: ['自适应控制', '在线参数估计', '递推最小二乘', 'MRAC', '遗忘因子', '工业闭环控制'],
    excerpt: '从 RLS、STR 与 MRAC 出发讨论在线参数估计的激励条件、协方差管理、投影边界与无扰更新，强调自适应模块是受监督的参数服务。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 4,
    readingMinutes: 8
  },
  {
    id: 'industrial-mpc-multi-constraint-optimization',
    title: '工业模型预测控制：多约束优化、可行性恢复与在线实施',
    date: '2026-12-17',
    tags: ['模型预测控制', 'MPC', '约束优化', '无静差控制', '过程控制', '工业闭环控制'],
    excerpt: '系统说明工业 MPC 的预测模型、目标函数、输入/输出约束、无静差扰动模型与可行性回退，并给出带输入和速率约束的可复现示例。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 5,
    readingMinutes: 9
  },
  {
    id: 'data-driven-control-local-gain-estimation',
    title: '数据驱动控制与局部过程增益估计：从阶跃扰动到 VRFT 与 IFT',
    date: '2026-12-17',
    tags: ['数据驱动控制', 'VRFT', 'IFT', '增益估计', '过程控制', '工业闭环控制'],
    excerpt: '辨析局部增益估计的动态对齐与闭环偏差，比较 VRFT、IFT 与 DeePC 的数据需求与边界，并给出 VRFT 设计 PI 的合成示例。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 6,
    readingMinutes: 8
  },
  {
    id: 'multivariable-decoupling-rga-control',
    title: '多变量耦合分析与解耦控制：RGA、配对与工程化折中',
    date: '2026-12-17',
    tags: ['多变量控制', '多变量解耦', '解耦控制', 'RGA', '过程耦合', '配对分析', '工业闭环控制'],
    excerpt: '用 RGA、Niederlinski 指标与 2×2 合成过程说明多变量解耦、配对、静态解耦、条件数与执行器约束之间的工程折中。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 7,
    readingMinutes: 8
  },
  {
    id: 'industrial-process-drift-detection-online-compensation',
    title: '工业过程漂移检测与在线补偿：从 EWMA 与 CUSUM 到可审计补偿',
    date: '2026-12-17',
    tags: ['过程漂移', '漂移监测', 'EWMA', 'CUSUM', '在线补偿', '工业闭环控制'],
    excerpt: '比较 EWMA 与 CUSUM 对缓坡、阶跃和噪声的响应，讨论量测延迟、误报率、补偿权限、审计与故障降级，避免多重补偿相互叠加。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 8,
    readingMinutes: 7
  },
  {
    id: 'safety-supervisory-control-fault-degradation',
    title: '安全约束、监督控制与故障降级：控制权交接与重启恢复',
    date: '2026-12-17',
    tags: ['安全控制', '监督控制', '故障降级', '控制权交接', '重启恢复', '工业闭环控制'],
    excerpt: '从模式状态机、Simplex 架构与 CBF-QP 讨论监督控制如何隔离安全层，处理人工接管、过期命令、重启核对、控制系统异常恢复与斜坡恢复。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 9,
    readingMinutes: 7
  },
  {
    id: 'iterative-learning-run-to-run-control',
    title: '迭代学习控制与 Run-to-Run Control：从批次迭代到逐件质量收敛',
    date: '2026-12-17',
    tags: ['迭代学习控制', 'Run-to-Run', '逐件控制', '批次控制', '收敛性', '工业闭环控制'],
    excerpt: '梳理 ILC 收敛条件与 R2R 递推，重点分析量测延迟、漂移、异常批次和重复补偿对批次稳定性的影响，并给出合成对比。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 10,
    readingMinutes: 8
  },
  {
    id: 'soft-sensor-quality-prediction-closed-loop-control',
    title: '软测量、质量预测与闭环质量控制：延迟对齐、置信度与执行边界',
    date: '2026-12-17',
    tags: ['软测量', '质量预测', '闭环质量控制', '延迟对齐', '置信度', '工业闭环控制'],
    excerpt: '从回归/PLS、时间对齐和延迟偏差修正讲起，讨论软测量置信度、适用域、级联质量控制与质量放行边界，避免把预测值当实测值。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 11,
    readingMinutes: 8
  },
  {
    id: 'long-term-autonomous-industrial-control-architecture',
    title: '长期自主工业控制系统架构：运行边界、自恢复与综合案例',
    date: '2026-12-17',
    tags: ['自主控制', '长期运行', '系统架构', '综合案例', '工程实践', '工业闭环控制'],
    excerpt: '综合前面各专题，讨论分层自主架构、安全包络、模型生命周期与监督恢复，并用合成传感器偏置案例量化 HOLD/RAMP/AUTO 恢复效果。',
    series: '工业闭环控制与过程优化系列',
    seriesOrder: 12,
    readingMinutes: 8
  },
  {
    id: 'industrial-equipment-health-management-architecture',
    title: '工业设备健康管理系统架构：从状态监测到预测性维护',
    date: '2026-12-17',
    tags: ['设备健康管理', 'PHM', '状态监测', '系统架构', '预测性维护', '设备健康评估'],
    excerpt: '区分监测、诊断、预测与维护决策的边界，给出分层架构、数据质量门控和长期运行闭环，并汇总合成多工况综合案例的四方法结果。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 1,
    readingMinutes: 9
  },
  {
    id: 'multi-sensor-condition-monitoring-health-features',
    title: '多传感器状态监测与健康特征工程：同步、缺失、泄漏与特征选择',
    date: '2026-12-17',
    tags: ['多传感器', '特征工程', '状态监测', '数据质量', '数据泄漏', '设备健康评估'],
    excerpt: '从同步、缺失与异常值处理讲到工况条件特征、数据泄漏防范和特征选择，并给出合成多传感器特征基准与常见工程错误。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 2,
    readingMinutes: 8
  },
  {
    id: 'rotating-machinery-vibration-envelope-order-analysis',
    title: '旋转机械振动分析、包络谱与阶次故障识别',
    date: '2026-12-17',
    tags: ['振动分析', '包络解调', '阶次分析', '频谱分析', '旋转机械', '设备健康评估'],
    excerpt: '梳理 RMS、峰值、峭度、FFT、包络解调与阶次跟踪的适用故障模式，用合成信号复现包络谱和变转速阶次识别，并明确数值微分与采样边界。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 3,
    readingMinutes: 8
  },
  {
    id: 'equipment-health-index-construction-validation',
    title: '设备健康指数构建、归一化及有效性评价',
    date: '2026-12-17',
    tags: ['健康指数', '归一化', '有效性评价', '阈值标定', '基线更新', '设备健康评估'],
    excerpt: '讲清健康指数 HI 的构建、工况补偿、阈值标定与单调性/趋势性/跟踪误差评价，剖析基线更新掩盖退化与 HI 不等于剩余寿命的边界。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 4,
    readingMinutes: 7
  },
  {
    id: 'industrial-time-series-anomaly-detection-unsupervised',
    title: '工业时序异常检测与无监督学习：阈值、PCA、隔离森林与自编码器',
    date: '2026-12-17',
    tags: ['异常检测', '无监督学习', '隔离森林', '自编码器', 'PCA', '设备健康评估'],
    excerpt: '比较阈值、EWMA/CUSUM、PCA 残差、孤立森林、单类 SVM 与自编码器的适用条件，强调异常检测不等于故障诊断并用合成案例说明数据质量门控。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 5,
    readingMinutes: 9
  },
  {
    id: 'multi-condition-equipment-health-assessment-baseline',
    title: '多工况设备健康评估与条件基线建模',
    date: '2026-12-17',
    tags: ['多工况', '条件基线', '工况补偿', '健康评估', '外推诊断', '设备健康评估'],
    excerpt: '讨论多工况下正常基线建模、分层/聚类风险、杠杆值外推与条件残差，对比无补偿、条件补偿及偏置隔离方法的合成结果。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 6,
    readingMinutes: 7
  },
  {
    id: 'physics-residual-model-fault-diagnosis',
    title: '基于物理模型与残差分析的设备故障诊断',
    date: '2026-12-17',
    tags: ['物理模型', '残差分析', '故障诊断', '传感器偏置', '可解释性', '设备健康评估'],
    excerpt: '从电机传动方程与观测器新息出发，说明残差白化、CUSUM 检验和故障隔离表，并结合合成案例讨论如何区分传感器偏置与机械故障。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 7,
    readingMinutes: 7
  },
  {
    id: 'data-driven-fault-diagnosis-deep-learning',
    title: '数据驱动故障诊断与时序深度学习：标签稀缺、跨设备泛化与未知故障',
    date: '2026-12-17',
    tags: ['深度学习', '卷积神经网络', 'TCN', '迁移学习', '故障诊断', '设备健康评估'],
    excerpt: '审视 CNN/TCN 在故障诊断中的工程条件，讨论标签稀缺、类别不平衡、跨设备泛化与未知故障拒识，并给出设备级隔离的特征分类基线。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 8,
    readingMinutes: 7
  },
  {
    id: 'equipment-degradation-modeling-stochastic-process',
    title: '设备性能退化建模与随机过程分析：Wiener、Gamma 与状态空间',
    date: '2026-12-17',
    tags: ['退化建模', 'Wiener过程', 'Gamma过程', '状态空间', '粒子滤波', '设备健康评估'],
    excerpt: '介绍 Wiener 首达分布、Gamma 单调退化过程、Kalman/粒子滤波与维修重置，区分失效、删失和合成轨迹，并总结合成案例的状态空间 RUL 结果。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 9,
    readingMinutes: 7
  },
  {
    id: 'remaining-useful-life-prediction-uncertainty',
    title: '剩余使用寿命预测与不确定性量化：区间、删失与失效证据',
    date: '2026-12-17',
    tags: ['RUL', '不确定性量化', '预测区间', '删失数据', '剩余寿命', '设备健康评估'],
    excerpt: '明确 RUL 的统计定义、失效证据前提与不确定性来源，讨论删失数据、换件重置和区间覆盖率，并解释合成案例中名义 90% 区间欠覆盖的含义。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 10,
    readingMinutes: 6
  },
  {
    id: 'predictive-maintenance-decision-risk-cost',
    title: '预测性维护决策、风险评估及成本优化',
    date: '2026-12-17',
    tags: ['预测性维护', '维护决策', '成本优化', '风险评估', '人工复核', '设备健康评估'],
    excerpt: '把健康预测转化为维护决策，讨论误报/漏报代价、维护窗口、人工复核与安全边界，并用合成案例对比四种策略的维护成本构成。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 11,
    readingMinutes: 8
  },
  {
    id: 'long-term-autonomous-equipment-health-management-case',
    title: '长期自主设备健康管理系统架构与综合案例',
    date: '2026-12-17',
    tags: ['自主运维', '长期运行', '综合案例', '系统架构', '预测性维护', '设备健康评估'],
    excerpt: '整合长期自主设备健康管理架构，完整呈现合成多工况综合案例的数据协议、5 种子检测/HI/RUL/维护成本结果、失败模式与可复现边界。',
    series: '设备健康评估与预测性维护系列',
    seriesOrder: 12,
    readingMinutes: 15
  },
  {
    id: 'industrial-production-scheduling-system-architecture',
    title: '智能制造生产调度系统架构：从订单到设备执行的闭环',
    date: '2026-12-18',
    tags: ['生产调度', '系统架构', 'APS', 'MES', '动态调度', '智能制造'],
    excerpt: '从订单池、有限产能排程到派工与执行反馈，拆解生产调度系统的分层职责、时间尺度、数据契约与故障回退，并说明静态排程与动态调度的边界。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 1,
    readingMinutes: 10
  },
  {
    id: 'job-shop-flexible-job-shop-modeling',
    title: '车间生产调度建模：JSSP 与 FJSP 的变量、约束与目标',
    date: '2026-12-18',
    tags: ['生产调度', 'JSSP', 'FJSP', '作业车间', '组合优化', '数学建模'],
    excerpt: '建立 JSSP/FJSP 的析取图与混合整数模型，区分设备分配、工序先后、资源互斥与运输约束，并讨论 makespan、延迟与多目标的冲突。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 2,
    readingMinutes: 9
  },
  {
    id: 'mixed-integer-programming-production-scheduling',
    title: '混合整数规划与生产系统优化：从 Big-M 到时间索引模型',
    date: '2026-12-18',
    tags: ['生产调度', 'MILP', '组合优化', '数学建模', '求解器', '优化'],
    excerpt: '比较 Big-M 析取、网络与时间索引 MILP 建模的紧致性，给出 JSSP 示例、求解状态解释与工业规模下的分解边界。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 3,
    readingMinutes: 8
  },
  {
    id: 'cp-sat-constraint-programming-scheduling',
    title: 'CP-SAT 约束规划与工业调度：区间变量、累积约束与求解预算',
    date: '2026-12-18',
    tags: ['生产调度', 'CP-SAT', '约束规划', 'OR-Tools', '求解器', '作业车间'],
    excerpt: '用区间变量、NoOverlap 与 Cumulative 建模车间调度，讲清可行性传播、目标下界、时间预算、回退策略，以及 FEASIBLE 不等于全局最优。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 4,
    readingMinutes: 7
  },
  {
    id: 'real-time-heuristic-production-dispatching',
    title: '工业实时启发式调度：FIFO、SPT、EDD 与缺料风险优先',
    date: '2026-12-18',
    tags: ['生产调度', '派工规则', '启发式算法', '实时调度', '缺料风险', '生产物流'],
    excerpt: '比较 FIFO、SPT、EDD、缺料风险优先和动态复合优先级的计算复杂度、适用条件与失效模式，给出可直接运行的派工伪代码和回退设计。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 5,
    readingMinutes: 7
  },
  {
    id: 'agv-rgv-multi-vehicle-coordination',
    title: 'AGV/RGV 多车协同调度：任务分配、路径冲突与载具守恒',
    date: '2026-12-18',
    tags: ['AGV', 'RGV', '多车协同', '生产物流', '调度', '防死锁'],
    excerpt: '从单车派工走向多车协同：统一建模任务分配、路径冲突、有限载荷、空载回收与充电约束，并说明死锁、饥饿和通信延迟的工程处理。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 6,
    readingMinutes: 8
  },
  {
    id: 'finite-buffer-production-logistics-optimization',
    title: '有限缓冲区与生产物流优化：阻塞、饥饿与在制品控制',
    date: '2026-12-18',
    tags: ['生产物流', '有限缓冲区', '在制品', '阻塞与饥饿', 'CONWIP', '载具管理'],
    excerpt: '解释缓冲区容量如何同时影响阻塞、饥饿、库存与吞吐，给出有限缓存排队模型、载具回收闭环和仿真对比方法。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 7,
    readingMinutes: 7
  },
  {
    id: 'rolling-horizon-dynamic-rescheduling',
    title: '滚动时域优化与动态重调度：事件触发、冻结任务与稳定性',
    date: '2026-12-18',
    tags: ['动态调度', '滚动时域', '重调度', '计划稳定性', '调度对比', '约束优化'],
    excerpt: '拆解周期触发与事件触发的重调度机制，定义预测窗口、冻结任务、变更成本与安全回退，说明为何重调度不能取消已执行的物理动作。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 8,
    readingMinutes: 7
  },
  {
    id: 'discrete-event-simulation-production-digital-twin',
    title: '离散事件仿真与生产数字孪生：事件排序、状态机与验证标定',
    date: '2026-12-18',
    tags: ['离散事件仿真', '数字孪生', '事件日历', '模型验证', '同刻事件', '仿真时钟'],
    excerpt: '从事件时间推进、同刻事件排序和设备状态机出发，给出防重复结算、防虚假库存的仿真内核，并区分模型验证、仿真验证与现场标定。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 9,
    readingMinutes: 8
  },
  {
    id: 'production-bottleneck-identification-capacity',
    title: '生产瓶颈识别与设备能力优化：从利用率到系统吞吐',
    date: '2026-12-18',
    tags: ['生产瓶颈', '系统吞吐量', '设备利用率', '约束理论', 'OEE', '生产优化'],
    excerpt: '说明设备利用率、OEE 与系统瓶颈的区别，比较转移瓶颈、排队/阻塞分析与数据驱动检测，并给出瓶颈改善的约束验证流程。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 10,
    readingMinutes: 8
  },
  {
    id: 'reinforcement-learning-hybrid-production-scheduling',
    title: '强化学习与混合智能调度：图状态、动作空间与安全回退',
    date: '2026-12-18',
    tags: ['强化学习', '智能调度', '图神经网络', 'DRL', '混合智能', '调度规则'],
    excerpt: '梳理 DRL 求解 JSSP/FJSP 的状态表示、动作与奖励设计，讨论约束不可满足、泛化与仿真到现场差距，并给出与启发式/CP 的组合架构。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 11,
    readingMinutes: 7
  },
  {
    id: 'multi-equipment-production-logistics-scheduling-case',
    title: '多设备协同生产物流调度综合案例：A–D 策略的同输入对照',
    date: '2026-12-18',
    tags: ['综合案例', '生产调度', '生产物流', 'AGV', 'RGV', '离散事件仿真'],
    excerpt: '完整呈现 R9 合成生产物流仿真：7 类场景 × 5 固定种子、A–D 四策略、预冻结指标、物理约束验证与真实结果，包括 D 在紧资源场景下劣于 A 的反例。',
    series: '工业智能调度与生产系统优化系列',
    seriesOrder: 12,
    readingMinutes: 15
  },
  {
    id: 'robot-kinematic-calibration-qp-ik',
    title: '机器人运动学标定、雅可比误差模型与约束微分运动学（QP-IK）',
    date: '2026-12-24',
    tags: ['运动控制', '运动学', '雅可比', 'QP-IK', '机器人标定'],
    excerpt: '解析改良 MDH 几何误差标定、SVD 可辨识性与观测指数，推导带位置/速度/加速度硬约束与奇异阻尼的 QP-IK 微分逆解。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 1,
    readingMinutes: 9
  },
  {
    id: 'robot-dynamics-identification-friction-feedforward',
    title: '机器人动力学参数辨识、摩擦建模与计算力矩前馈控制',
    date: '2026-12-24',
    tags: ['运动控制', '动力学', '系统辨识', '摩擦建模', '前馈控制'],
    excerpt: '涵盖最小惯性参数集、傅里叶激励轨迹、Stribeck/LuGre 摩擦建模，以及计算力矩与指令前馈在工业伺服中的工程边界。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 2,
    readingMinutes: 7
  },
  {
    id: 'path-blending-constrained-time-parameterization',
    title: '多段路径拐角光顺与约束时间参数化工程实现',
    date: '2026-12-24',
    tags: ['运动控制', '轨迹规划', '时间参数化', 'B样条', 'FIR滤波'],
    excerpt: '从轮廓公差受限的圆弧/B 样条拐角过渡出发，对比 Convex TOPP 凸优化、最小 Jerk 规划与 O(1) 级联 FIR 滤波实现。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 3,
    readingMinutes: 7
  },
  {
    id: 'jerk-limited-online-trajectory-generation',
    title: 'Jerk-Limited 在线轨迹生成：七段 S 曲线与多轴时间同步',
    date: '2026-12-24',
    tags: ['运动控制', '轨迹规划', 'S曲线', 'OTG', '多轴同步'],
    excerpt: '拆解七段 S 曲线解析剖面、非零初末态 Type IV 在线轨迹生成（Reflexxes）以及多轴时间同步与不可行时间区间处理。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 4,
    readingMinutes: 7
  },
  {
    id: 'industrial-servo-cascade-zpetc-dob',
    title: '工业伺服级联三环整定、零相位误差跟踪与扰动观测器',
    date: '2026-12-24',
    tags: ['运动控制', '伺服控制', 'ZPETC', 'DOB', '前馈控制'],
    excerpt: '系统梳理电流-速度-位置三环带宽 5 倍分层、ZPETC 零相位前馈与 DOB 扰动观测器 Q 滤波器权衡及饱和保护。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 5,
    readingMinutes: 7
  },
  {
    id: 'multiaxis-synchronization-contour-error-control',
    title: '多轴运动同步与轮廓误差控制：交叉耦合控制（CCC）工程分析',
    date: '2026-12-24',
    tags: ['运动控制', '多轴同步', '轮廓误差', 'CCC', '伺服控制'],
    excerpt: '区分轴向跟踪误差与法向轮廓误差，推导 Koren 交叉耦合控制、变增益 CCC 与自适应多轴同步的增益边界与饱和行为。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 6,
    readingMinutes: 7
  },
  {
    id: 'robot-vibration-analysis-input-shaping',
    title: '机器人结构振动分析与抑制：输入整形（ZV/ZVD/EI）与谐振阻尼',
    date: '2026-12-24',
    tags: ['运动控制', '振动抑制', '输入整形', 'ZVD', '柔性关节'],
    excerpt: '建立两质量柔性传动反谐振/谐振模型，对比 ZV、ZVD 与 EI 输入整形器的频率失配鲁棒性、延时权衡与陷波阻尼组合。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 7,
    readingMinutes: 7
  },
  {
    id: 'passivity-impedance-admittance-energy-tank',
    title: '无源性约束下的阻抗与导纳控制：接触稳定与能量罐方法',
    date: '2026-12-24',
    tags: ['运动控制', '力控', '阻抗控制', '导纳控制', '能量罐'],
    excerpt: '对比阻抗与导纳控制的工业因果接口边界，解析交互无源性定理与变刚度能量罐（Energy Tank）的硬无源稳定门控。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 8,
    readingMinutes: 7
  },
  {
    id: 'realtime-mpc-motion-control-solvers',
    title: '面向高频运动控制的实时 MPC：约束松弛、热启动与确定性求解',
    date: '2026-12-24',
    tags: ['运动控制', 'MPC', 'OSQP', 'HPIPM', '实时系统'],
    excerpt: '聚焦 100 Hz–1 kHz 运动控制 MPC 落地：L1/L2 软约束松弛、RTI 实时迭代、OSQP 与 HPIPM 选型及确定性超时回退。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 9,
    readingMinutes: 7
  },
  {
    id: 'dynamic-motion-planning-cbf-collision-avoidance',
    title: '动态环境安全运动规划与碰撞规避：控制障碍函数（CBF）与在线重规划',
    date: '2026-12-24',
    tags: ['运动控制', '运动规划', '碰撞规避', 'CBF', '安全控制'],
    excerpt: '从人工势场演进到最小侵入式 CBF-QP 实时安全滤波器与高阶 HOCBF，分析动态障碍补偿、感知延迟膨胀与不可行退避。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 10,
    readingMinutes: 7
  },
  {
    id: 'robot-execution-monitoring-collision-fault-recovery',
    title: '机器人执行监控、碰撞检测与安全故障恢复：广义动量残差与受控停机',
    date: '2026-12-24',
    tags: ['运动控制', '碰撞检测', '故障恢复', '安全控制', '可靠性'],
    excerpt: '构建无需加速度测量的广义动量观测器（GMO）与动态包络阈值，结合 STO/SS1/SS2 分层停机与无冲击恢复状态机。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 11,
    readingMinutes: 8
  },
  {
    id: 'multiaxis-flexible-servo-motion-vibration-case',
    title: '综合工程案例：双轴柔性伺服系统的多轴同步运动与振动抑制',
    date: '2026-12-24',
    tags: ['综合案例', '运动控制', '多轴同步', '振动抑制', 'ZVD', 'CCC'],
    excerpt: '基于可复现双轴柔性伺服合成仿真，在 6 类工况下分层对照梯形、五次多项式、S 曲线与 S+ZVD+CCC 策略并呈现反例边界。',
    series: '机器人运动控制与可靠执行系列',
    seriesOrder: 12,
    readingMinutes: 10
  },
  {
    id: 'industrial-timeseries-acquisition-time-sync',
    title: '工业时序数据采集架构与时间同步：PTP/NTP 时钟对齐、边缘缓冲与断点续传',
    date: '2026-12-25',
    tags: ['工业时序', '时间同步', 'PTP', '边缘采集', '工业通信'],
    excerpt: '解析产线多源采集中的时钟漂移、NTP/PTP 同步误差、边缘环形缓冲与乱序断点续传架构，避免多变量时滞与诊断失真。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 1,
    readingMinutes: 9
  },
  {
    id: 'multirate-signal-alignment-resampling',
    title: '多采样率信号对齐与数据重采样：抗混叠滤波、多相抽取插值与非均匀网格对齐',
    date: '2026-12-25',
    tags: ['工业时序', '多采样率', '重采样', '信号处理', '抗混叠'],
    excerpt: '建立多采样率异构传感信号的抗混叠抽取、多相插值与事件驱动非均匀网格对齐方法，量化重采样引起的相位与幅值畸变。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 2,
    readingMinutes: 9
  },
  {
    id: 'industrial-signal-preprocessing-filtering-outliers',
    title: '工业信号预处理、滤波与异常值识别：零相位 IIR/FIR、Hampel 滤波与去趋势',
    date: '2026-12-25',
    tags: ['工业时序', '信号预处理', '异常值识别', '滤波', '数据质量'],
    excerpt: '对比离线零相位滤波与在线低延迟因果滤波，结合 Hampel 抗野值滤波、缺失值插补与基线去趋势构建稳健预处理流水线。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 3,
    readingMinutes: 9
  },
  {
    id: 'fft-stft-time-frequency-analysis',
    title: 'FFT、STFT 与时频域分析：窗函数泄漏、海森堡权衡与同步压缩谱',
    date: '2026-12-25',
    tags: ['工业时序', '频谱分析', 'STFT', '时频分析', '信号处理'],
    excerpt: '剖析工业非平稳信号频谱泄漏、窗函数主旁瓣权衡、STFT 时频分辨率极限与同步压缩变换，并给出工程诊断判据。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 4,
    readingMinutes: 9
  },
  {
    id: 'motion-trajectory-differentiation-vibration-features',
    title: '运动轨迹微分、加速度与振动特征提取：Savitzky-Golay、卡尔曼跟踪微分与冲击特征',
    date: '2026-12-25',
    tags: ['工业时序', '数值微分', '振动分析', '特征工程', '信号处理'],
    excerpt: '解决编码器位置数值微分的高频噪声放大问题，对比 Savitzky-Golay 与卡尔曼跟踪微分，并系统提炼时频域冲击振动特征。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 5,
    readingMinutes: 10
  },
  {
    id: 'industrial-steady-state-detection-regime-segmentation',
    title: '工业过程稳态识别与工况分割：R 统计量、滑动方差比与多变量工况聚类',
    date: '2026-12-25',
    tags: ['工业时序', '稳态识别', '工况分割', '多工况', '过程监控'],
    excerpt: '利用 Cao-Rhinehart R 统计量与多变量工况聚类区分稳态与过渡态，消除换型与启停引发的过程监控误报。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 6,
    readingMinutes: 9
  },
  {
    id: 'changepoint-detection-process-drift-analysis',
    title: '变化点检测与过程漂移识别：离线 PELT、在线 BOCPD 与渐进漂移解耦',
    date: '2026-12-25',
    tags: ['工业时序', '变化点检测', '过程漂移', 'PELT', 'BOCPD'],
    excerpt: '对比离线 PELT 与在线贝叶斯变化点检测 BOCPD，结合多变量重构贡献度解耦阶跃突变、渐进漂移与工况切换。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 7,
    readingMinutes: 10
  },
  {
    id: 'multivariate-timeseries-correlation-lag-analysis',
    title: '多变量时序相关性与时滞分析：互相关、预白化、Granger 因果与传递熵',
    date: '2026-12-25',
    tags: ['工业时序', '时滞分析', '因果推断', '传递熵', '多变量'],
    excerpt: '通过预白化互相关、Granger 因果检验与非线性传递熵定位工业扰动传播路径与纯滞后，避免伪相关与反馈闭环误判。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 8,
    readingMinutes: 9
  },
  {
    id: 'industrial-soft-sensing-state-estimation',
    title: '工业过程软测量与状态估计：偏最小二乘、高斯过程与非线性观测器融合',
    date: '2026-12-25',
    tags: ['工业时序', '软测量', '状态估计', 'PLS', 'UKF'],
    excerpt: '面向难以在线高频测量的工业关键质量与隐含状态，融合 PLS、自适应软测量、贝叶斯推理与无迹卡尔曼滤波实现可信估计。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 9,
    readingMinutes: 10
  },
  {
    id: 'timeseries-forecasting-predictive-uncertainty',
    title: '时序预测与预测不确定性：状态空间、分位数回归与共形预测区间校准',
    date: '2026-12-25',
    tags: ['工业时序', '时序预测', '不确定性量化', '共形预测', '预测区间'],
    excerpt: '从 ETS 状态空间与概率预测出发，引入分位数共形回归 CQR 校准工业多步预测区间覆盖率，并明确分布漂移下的失效边界。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 10,
    readingMinutes: 10
  },
  {
    id: 'industrial-tsdb-realtime-streaming-architecture',
    title: '工业时序数据库与实时分析架构：Gorilla/TSM 压缩、水位线窗口与乱序处理',
    date: '2026-12-25',
    tags: ['工业时序', '时序数据库', '流计算', '系统架构', '实时分析'],
    excerpt: '剖析 Gorilla 压缩、LSM/TSM 存储引擎、Dataflow 水位线与延迟数据处理机制，构建低延迟可回放的工业实时诊断流水线。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 11,
    readingMinutes: 10
  },
  {
    id: 'stamping-press-lubrication-multivariate-diagnosis-case',
    title: '综合工程案例：冲压机润滑系统多变量时序诊断（四类方法同输入对照）',
    date: '2026-12-25',
    tags: ['工业时序', '综合案例', '过程诊断', '多变量', '故障诊断'],
    excerpt: '基于可复现冲压机润滑系统合成仿真，在 8 类工况与 3 种采样率下同输入对照四类诊断方法，并呈现耦合漂移反例边界。',
    series: '工业时序数据分析与过程诊断系列',
    seriesOrder: 12,
    readingMinutes: 12
  }
];

// 标签信息（自动从文章中提取，这里用于排序）
const TAG_ORDER = ['具身智能', 'VLA', '机械臂', '智能制造', '机器人', '深度学习', '机器学习', '强化学习', 'SLAM', '运动控制', '读书笔记', '技术笔记', '随笔', '生活', '深圳', '产线', 'AI', '三维视觉', '运动规划', '算法', '运动学', '数学', 'PID', '优化', '工程实践', '力控', '动力学', '软件工程', 'ROS 2', '系统架构', 'DDS', 'QoS', 'Executor', '实时调度', 'URDF', 'TF2', 'MoveIt 2', 'ros2_control', '控制', '实时', '仿真', 'Gazebo', 'Isaac Sim', '物理引擎', '接触动力学', 'Nav2', '行为树', '导航', '实时系统', '调度', '部署', '测试', 'rosbag2', '可靠性', '综合案例', '故障恢复', '工业机器人', '全景', '产线集成', 'OEE', '末端执行器', '工作站', '节拍', 'PLC', '状态机', 'IEC 61131-3', '工业控制', '扫描周期', '工业通信', 'PROFINET', 'OPC UA', 'TSN', 'IT/OT 融合', '机器视觉', '相机标定', '精密检测', '手眼标定', '远心镜头', '缺陷检测', '异常检测', '质量预测', 'PatchCore', 'SPC', 'AGV', 'AMR', '智能物流', '调度规则', '载具管理', '生产调度', '组合优化', '派工规则', '约翰逊法则', '作业车间', '数字孪生', '离散事件仿真', '事件日历', '模型验证', '仿真时钟', '预测性维护', '故障诊断', '剩余寿命', '振动分析', 'C-MAPSS', '闭环控制', 'PID 整定', '贝叶斯优化', '过程优化', '调度对比', '可靠性断言', '工业闭环控制', '控制系统架构', '测量与执行器', '安全接管', '过程控制', '系统辨识', '过程建模', '阶跃响应', '递推最小二乘', 'FOPDT', '抗积分饱和', '无扰切换', '执行器约束', '自适应控制', '在线参数估计', 'MRAC', '遗忘因子', '模型预测控制', 'MPC', '约束优化', '无静差控制', '数据驱动控制', 'VRFT', 'IFT', '增益估计', '多变量控制', '解耦控制', 'RGA', '过程耦合', '配对分析', '过程漂移', '漂移监测', 'EWMA', 'CUSUM', '在线补偿', '安全控制', '监督控制', '故障降级', '控制权交接', '重启恢复', '迭代学习控制', 'Run-to-Run', '逐件控制', '批次控制', '收敛性', '软测量', '闭环质量控制', '延迟对齐', '置信度', '自主控制', '长期运行', '设备健康管理', 'PHM', '状态监测', '设备健康评估', '多传感器', '特征工程', '数据质量', '数据泄漏', '包络解调', '阶次分析', '频谱分析', '旋转机械', '健康指数', '归一化', '有效性评价', '阈值标定', '基线更新', '无监督学习', '隔离森林', '自编码器', '多工况', '条件基线', '工况补偿', '健康评估', '外推诊断', '物理模型', '残差分析', '传感器偏置', '可解释性', '卷积神经网络', 'TCN', '迁移学习', '退化建模', 'Wiener过程', 'Gamma过程', '状态空间', '粒子滤波', 'RUL', '不确定性量化', '预测区间', '删失数据', '维护决策', '成本优化', '风险评估', '人工复核', '自主运维', 'APS', 'MES', '动态调度', 'JSSP', 'FJSP', '数学建模', 'MILP', '求解器', 'CP-SAT', '约束规划', 'OR-Tools', '启发式算法', '缺料风险', '生产物流', 'RGV', '多车协同', '防死锁', '有限缓冲区', '在制品', '阻塞与饥饿', 'CONWIP', '滚动时域', '重调度', '计划稳定性', '同刻事件', '生产瓶颈', '系统吞吐量', '设备利用率', '约束理论', '生产优化', '智能调度', '图神经网络', 'DRL', '混合智能'];
