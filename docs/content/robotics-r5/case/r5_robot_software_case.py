#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Content-R5 综合工程案例：模块化机器人软件系统教学仿真。

定位（务必如实区分）：
  - 已实际执行：本脚本的全部逻辑——确定性消息总线、任务状态机、2R 平面臂
    解析 IK 规划、 quintic 轨迹、离散 P+前馈执行、看门狗/误差监控、
    故障安全停止与恢复、日志记录与回放校验，均在本机真实运行。
  - 模拟行为：通信延迟、反馈超时、节点崩溃、外部扰动都是确定性注入的
    模拟事件，不是真实 DDS 网络或真实硬件行为。
  - 未运行：任何真实 ROS 2 / Gazebo / Isaac Sim / 机器人硬件。
    节点/Topic/Action 到 ROS 2 的迁移设计见同目录 README.md。

只依赖 Python 标准库；固定随机种子；全部时间来自仿真时钟，
结果与真实墙钟无关，两次运行字节级一致（脚本内自检）。

运行：python docs/content/robotics-r5/case/r5_robot_software_case.py
输出：同目录 r5_case_results.json / r5_case_results.csv
"""
import csv
import heapq
import json
import math
import os
import random

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- 全局常量
DT = 0.005                 # 仿真步长 200 Hz
DT_CTRL = 0.01             # 执行器控制周期 100 Hz
FEEDBACK_PERIOD = 0.02     # 反馈发布周期 50 Hz
FEEDBACK_DEADLINE = 0.15   # 看门狗：反馈到达间隔上限（s）
ERR_LIMIT = 0.05           # 跟踪误差上限（rad）
MAX_COMMAND_AGE = 0.25     # 指令最大允许年龄（s），超过即过期拒绝
KP = 12.0                  # 执行器 P 增益（1/s），dt*KP=0.12 稳定
VMAX_CMD = 2.0             # 关节速度指令限幅（rad/s）
VMAX_PLAN = 1.5            # 规划速度上限（rad/s）
AMAX_PLAN = 4.0            # 规划加速度上限（rad/s^2）
SETTLE_TIME = 0.3          # 轨迹终点后的收敛等待（s）
RECOVERY_DELAY = 0.3       # 安全停止后到重启节点的间隔（s）
EE_TOL_M = 1e-4            # 末端到达容差（m）：最终末端误差 <= 该值才判 DONE
ACCEPT_TIMEOUT = 0.2       # 指令接受超时（s）：超时必须重发或判故障，不得停留 EXECUTING
MAX_RESENDS = 2            # 接受超时最大重发次数，耗尽即 CMD_ACCEPT_TIMEOUT
STOP_CONFIRM_TIMEOUT = 0.25  # 停止确认超时（s）：超时!=已制动，仅触发受控重启恢复
L1, L2 = 0.40, 0.35        # 2R 平面臂连杆长度（m）
Q_LIMIT = 2.6              # 关节限位（rad）
HOME = (0.3, 0.5)          # 初始位形（rad）
T_MAX = 40.0               # 单场景仿真时长上限（s）
# 目标级终态：每个输入目标（按 target_id 身份）必须落到其中一种；
# CANCELLED 是尝试级结果（目标仍会重试），不算目标终态。
TARGET_TERMINAL_STATUSES = ('DONE', 'FAILED', 'PLAN_FAILED', 'TIMEOUT', 'NOT_STARTED')

# 各 Topic 的基础传输延迟（s）——模拟值，非真实网络测量
BASE_LATENCY = {
    '/perception/target': 0.004,
    '/planner/request': 0.003,
    '/planner/result': 0.003,
    '/executor/goal': 0.003,
    '/executor/accept': 0.003,
    '/executor/reject': 0.003,
    '/executor/feedback': 0.002,
    '/executor/result': 0.003,
    '/executor/stopped': 0.002,
    '/executor/restart': 0.002,
    '/executor/restarted': 0.002,
    '/monitor/event': 0.001,
    '/safety/stop': 0.001,
    '/task/fault': 0.001,
    '/task/state': 0.001,
}


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# ---------------------------------------------------------------- 运动学
def fk(q):
    x = L1 * math.cos(q[0]) + L2 * math.cos(q[0] + q[1])
    y = L1 * math.sin(q[0]) + L2 * math.sin(q[0] + q[1])
    return x, y


def ik(x, y):
    """解析 IK（肘上分支）。不可达或超限位返回 (None, reason)。"""
    r2 = x * x + y * y
    c2 = (r2 - L1 * L1 - L2 * L2) / (2 * L1 * L2)
    if c2 > 1.0 - 1e-9 or c2 < -1.0 + 1e-9:
        return None, 'unreachable-target'
    q2 = math.acos(clamp(c2, -1.0, 1.0))
    q1 = math.atan2(y, x) - math.atan2(L2 * math.sin(q2), L1 + L2 * math.cos(q2))
    q1 = math.atan2(math.sin(q1), math.cos(q1))
    if abs(q1) > Q_LIMIT or abs(q2) > Q_LIMIT:
        return None, 'joint-limit'
    return (q1, q2), ''


def quintic(q0, q1, T):
    """五次多项式：端点速度/加速度为 0。返回采样函数 t -> (q, qd)。"""
    dq = q1 - q0

    def sample(t):
        s = clamp(t / T, 0.0, 1.0)
        a = 10 * s ** 3 - 15 * s ** 4 + 6 * s ** 5
        ad = (30 * s ** 2 - 60 * s ** 3 + 30 * s ** 4) / T
        return q0 + dq * a, dq * ad
    return sample


def plan_duration(dq_max):
    """quintic 闭式峰值：v_peak=1.875*dq/T，a_peak≈5.7735*dq/T²。"""
    if dq_max < 1e-9:
        return 0.2
    t_v = 1.875 * dq_max / VMAX_PLAN
    t_a = math.sqrt(5.7735 * dq_max / AMAX_PLAN)
    return max(t_v, t_a, 0.2)


# ---------------------------------------------------------------- 消息总线
class Bus:
    """确定性模拟总线：发布即排程，到达时刻 = 发布时刻 + 基础延迟 + 注入延迟。

    对应 ROS 2 的 DDS pub/sub；注入窗口对应网络劣化，均为模拟。
    """

    def __init__(self, injections=None):
        self.subs = {}
        self.queue = []
        self.log = []
        self.seq = 0
        self.injections = injections or []   # (topic, t0, t1, extra_delay)

    def subscribe(self, topic, fn):
        self.subs.setdefault(topic, []).append(fn)

    def publish(self, topic, payload, now, sender, stamp=None):
        delay = BASE_LATENCY[topic]
        for itopic, t0, t1, extra in self.injections:
            if itopic == topic and t0 <= now <= t1:
                delay += extra
        self.seq += 1
        # stamp 默认=发布时刻；重放/重复投递可保留原始 stamp（模拟网络复制/迟到）
        msg = {'seq': self.seq, 'topic': topic, 'stamp': now if stamp is None else stamp,
               'deliver_at': now + delay, 'sender': sender, 'payload': payload}
        heapq.heappush(self.queue, (msg['deliver_at'], self.seq, msg))

    def step(self, now):
        while self.queue and self.queue[0][0] <= now + 1e-12:
            _, _, msg = heapq.heappop(self.queue)
            self.log.append(msg)
            for fn in self.subs.get(msg['topic'], []):
                fn(msg, now)

    def latency_stats(self):
        lat = sorted((m['deliver_at'] - m['stamp']) * 1000.0 for m in self.log)
        if not lat:
            return {'count': 0, 'mean_ms': 0.0, 'p95_ms': 0.0, 'max_ms': 0.0}
        p95 = lat[min(len(lat) - 1, int(math.ceil(0.95 * len(lat))) - 1)]
        return {'count': len(lat), 'mean_ms': sum(lat) / len(lat),
                'p95_ms': p95, 'max_ms': lat[-1]}


# ---------------------------------------------------------------- 重放/重复投递节点
class ReplayNode:
    """确定性模拟网络复制/迟到投递：捕获某 topic 第 index 条消息，
    在 delay 后以**原始 stamp** 重新投递同一 payload。用于构造幂等、
    旧 attempt 围栏、旧 stamp 看门狗、锁存拒绝等反例。非真实网络行为。"""

    def __init__(self, bus, replays):
        self.bus = bus
        self.specs = list(replays or [])     # [{'topic','index','delay'}]
        self.count = {}
        self.pending = []                    # (due, topic, payload, stamp)
        self.delivered = []                  # 实际重放投递记录（用于反例命中校验）
        for sp in self.specs:
            bus.subscribe(sp['topic'], self._make_capture(sp))

    def _make_capture(self, sp):
        def cap(msg, now):
            k = sp['topic']
            self.count[k] = self.count.get(k, 0) + 1
            if self.count[k] - 1 == sp.get('index', 0):
                self.pending.append((now + sp['delay'], k, msg['payload'], msg['stamp']))
        return cap

    def tick(self, now):
        due = [p for p in self.pending if p[0] <= now + 1e-12]
        self.pending = [p for p in self.pending if p[0] > now + 1e-12]
        for _, topic, payload, stamp in due:
            self.bus.publish(topic, payload, now, 'replay', stamp=stamp)
            self.delivered.append({'topic': topic, 't': round(now, 6),
                                   'stamp': round(stamp, 6),
                                   'attempt': payload.get('attempt')
                                   if isinstance(payload, dict) else None})


# ---------------------------------------------------------------- 感知节点
class PerceptionNode:
    """模拟目标位姿输入：按场景配置的时刻发布目标（非真实相机）。"""

    def __init__(self, bus, targets):
        self.bus = bus
        # (target_id, t, x, y)：身份随消息贯穿到任务记录，便于终态核对
        self.targets = [(i, t, x, y) for i, (t, x, y) in enumerate(targets)]

    def tick(self, now):
        while self.targets and self.targets[0][1] <= now + 1e-12:
            tid, _, x, y = self.targets.pop(0)
            self.bus.publish('/perception/target',
                             {'target_id': tid, 'x': x, 'y': y}, now, 'perception')


# ---------------------------------------------------------------- 规划节点
class PlannerNode:
    def __init__(self, bus):
        self.bus = bus
        self.q_now = HOME
        self.last_stamp = -1.0
        bus.subscribe('/planner/request', self.on_request)
        bus.subscribe('/executor/feedback', self.on_feedback)
        bus.subscribe('/executor/restarted', self.on_restarted)

    def on_feedback(self, msg, now):
        # 单调时间戳过滤：丢弃乱序/迟到的过期反馈，避免用旧状态规划
        if msg['stamp'] > self.last_stamp:
            self.last_stamp = msg['stamp']
            self.q_now = tuple(msg['payload']['q'])

    def on_restarted(self, msg, now):
        # 恢复后以执行器上报的真实位形重新同步状态
        self.last_stamp = msg['stamp']
        self.q_now = tuple(msg['payload']['q'])

    def on_request(self, msg, now):
        p = msg['payload']
        q_goal, reason = ik(p['x'], p['y'])
        if q_goal is None:
            self.bus.publish('/planner/result',
                             {'attempt': p['attempt'], 'ok': False, 'reason': reason},
                             now, 'planner')
            return
        dq = max(abs(q_goal[i] - self.q_now[i]) for i in range(2))
        T = plan_duration(dq)
        samples = [quintic(self.q_now[i], q_goal[i], T) for i in range(2)]
        n = int(math.ceil(T / DT_CTRL))
        traj = []
        for k in range(n + 1):
            t = min(k * DT_CTRL, T)
            qa, va = samples[0](t)
            qb, vb = samples[1](t)
            traj.append([t, qa, qb, va, vb])
        self.bus.publish('/planner/result',
                         {'attempt': p['attempt'], 'ok': True, 'T': T,
                          'traj': traj, 'q_goal': list(q_goal)}, now, 'planner')


# ---------------------------------------------------------------- 执行节点
class ExecutorNode:
    """离散 P+速度前馈跟踪；过期/乱序指令拒绝；扰动与崩溃为模拟注入。"""

    def __init__(self, bus, disturbance=None, crash_at=None):
        self.bus = bus
        self.q = list(HOME)
        self.active = None                   # {'attempt','traj','T','t0','stamp'}
        self.last_accepted_stamp = -1.0
        self.safe_stopped = False
        self.crashed = False
        self.crash_at = crash_at             # 仿真时刻（绝对），到点崩溃
        self.disturbance = disturbance       # (t_start, t_end, qd_dist) 相对轨迹起点
        self.last_fb = -1.0
        self.max_err = 0.0
        self.closed_attempts = set()         # 已结束的 attempt：拒绝重新执行
        self.dup_acks = 0                    # 同 attempt 重复指令的幂等应答计数
        self.traj_starts = {}                # attempt -> 轨迹启动次数（幂等证据）
        self.stop_attempt = None             # 最近一次安全停止对应的 attempt
        bus.subscribe('/executor/goal', self.on_goal)
        bus.subscribe('/safety/stop', self.on_stop)
        bus.subscribe('/executor/restart', self.on_restart)

    def on_goal(self, msg, now):
        p = msg['payload']
        age = now - msg['stamp']
        if self.crashed:
            return                           # 崩溃节点不响应（模拟失联）
        if self.safe_stopped:
            # 安全停止锁存期间拒绝任何新轨迹，恢复也不得续跑旧轨迹
            self.bus.publish('/executor/reject',
                             {'attempt': p['attempt'], 'reason': 'safety-latched',
                              'age_s': age}, now, 'executor')
            return
        if p['attempt'] in self.closed_attempts:
            self.bus.publish('/executor/reject',
                             {'attempt': p['attempt'], 'reason': 'attempt-closed',
                              'age_s': age}, now, 'executor')
            return
        if age > MAX_COMMAND_AGE:
            self.bus.publish('/executor/reject',
                             {'attempt': p['attempt'], 'reason': 'expired-command',
                              'age_s': age}, now, 'executor')
            return
        if msg['stamp'] < self.last_accepted_stamp - 1e-12:
            self.bus.publish('/executor/reject',
                             {'attempt': p['attempt'], 'reason': 'stale-command',
                              'age_s': age}, now, 'executor')
            return
        if self.active is not None and self.active['attempt'] == p['attempt']:
            # 同 attempt 重复指令：幂等应答，不重启轨迹
            self.dup_acks += 1
            self.bus.publish('/executor/accept', {'attempt': p['attempt']}, now, 'executor')
            return
        self.last_accepted_stamp = msg['stamp']
        self.active = {'attempt': p['attempt'], 'traj': p['traj'], 'T': p['T'],
                       't0': now, 'stamp': msg['stamp']}
        self.traj_starts[p['attempt']] = self.traj_starts.get(p['attempt'], 0) + 1
        self.max_err = 0.0
        self.last_fb = now
        self.bus.publish('/executor/accept', {'attempt': p['attempt']}, now, 'executor')

    def on_stop(self, msg, now):
        if self.crashed:
            return                           # 崩溃节点不响应，任务侧走停止确认超时
        a_no = msg['payload'].get('attempt')
        if a_no is not None:
            # attempt 身份围栏：已结束 attempt 的迟到停止、或与当前执行 attempt
            # 不匹配的停止，一律忽略——不得锁存安全态，更不得停掉当前轨迹。
            if a_no in self.closed_attempts:
                return
            if self.active is None or self.active['attempt'] != a_no:
                return
        self.stop_attempt = self.active['attempt'] if self.active else a_no
        if self.active is not None:
            self.closed_attempts.add(self.active['attempt'])
        self.safe_stopped = True
        self.active = None                   # 速度指令清零，位形冻结
        self.bus.publish('/executor/stopped',
                         {'q': list(self.q), 'attempt': self.stop_attempt}, now, 'executor')

    def on_restart(self, msg, now):
        self.crashed = False
        self.safe_stopped = False
        self.active = None                   # 恢复不得续跑停止前/停止期间的旧轨迹
        self.bus.publish('/executor/restarted', {'q': list(self.q)}, now, 'executor')

    def sample_traj(self, traj, t):
        if t >= traj[-1][0]:
            return traj[-1][1], traj[-1][2], 0.0, 0.0
        k = int(t / DT_CTRL)
        k = min(k, len(traj) - 2)
        t0, qa0, qb0, va0, vb0 = traj[k]
        t1, qa1, qb1, va1, vb1 = traj[k + 1]
        w = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
        return (qa0 + w * (qa1 - qa0), qb0 + w * (qb1 - qb0),
                va0 + w * (va1 - va0), vb0 + w * (vb1 - vb0))

    def tick(self, now):
        if self.crash_at is not None and now >= self.crash_at and not self.crashed:
            self.crashed = True              # 模拟节点崩溃：停止反馈与运动
            self.active = None
        if self.crashed or self.safe_stopped or self.active is None:
            return
        a = self.active
        t = now - a['t0']
        if int(round(now / DT)) % int(round(DT_CTRL / DT)) != 0:
            return                           # 控制周期 100 Hz
        qa, qb, va, vb = self.sample_traj(a['traj'], t)
        qref = (qa, qb)
        qdref = (va, vb)
        dist = 0.0
        if self.disturbance:
            d0, d1, dv = self.disturbance
            if d0 <= t <= d1:
                dist = dv                    # 模拟外部扰动（关节2等效速度）
        for i in range(2):
            cmd = qdref[i] + KP * (qref[i] - self.q[i]) + (dist if i == 1 else 0.0)
            self.q[i] += DT_CTRL * clamp(cmd, -VMAX_CMD, VMAX_CMD)
        err = max(abs(qref[i] - self.q[i]) for i in range(2))
        self.max_err = max(self.max_err, err)
        if now - self.last_fb >= FEEDBACK_PERIOD - 1e-9:
            self.last_fb = now
            self.bus.publish('/executor/feedback',
                             {'attempt': a['attempt'], 't': t, 'q': list(self.q),
                              'err': err}, now, 'executor')
        if t >= a['T'] + SETTLE_TIME:
            # 轨迹时间结束 != 任务成功：按末端到达容差判定最终结果
            qg = (a['traj'][-1][1], a['traj'][-1][2])
            xg, yg = fk(qg)
            xa, ya = fk(self.q)
            ee_err = math.hypot(xa - xg, ya - yg)
            ok = ee_err <= EE_TOL_M
            self.closed_attempts.add(a['attempt'])
            self.bus.publish('/executor/result',
                             {'attempt': a['attempt'], 'ok': ok, 'ee_err_m': ee_err,
                              'q': list(self.q), 'max_err': self.max_err},
                             now, 'executor')
            self.active = None


# ---------------------------------------------------------------- 监控节点
class MonitorNode:
    """看门狗 + 误差监控。看门狗按反馈“到达时刻”计算，与消息 stamp 区分。"""

    def __init__(self, bus):
        self.bus = bus
        self.watching = None                 # 当前监控的 attempt
        self.high_attempt = 0                # 已接受的最高 attempt（高水位围栏）
        self.last_arrival = 0.0
        self.last_stamp = 0.0
        self.fired = set()
        bus.subscribe('/executor/accept', self.on_accept)
        bus.subscribe('/executor/feedback', self.on_feedback)
        bus.subscribe('/executor/result', self.on_result)
        bus.subscribe('/executor/stopped', self.on_stopped)

    def on_accept(self, msg, now):
        a = msg['payload']['attempt']
        # 只接受严格更新的 attempt 的首次接受确认：旧 attempt 的迟到 accept
        # 不得改写监控对象，重复 accept 也不得刷新看门狗窗口。
        if a <= self.high_attempt:
            return
        self.high_attempt = a
        self.watching = a
        self.last_arrival = now
        self.last_stamp = msg['stamp']
        self.fired = set()

    def on_feedback(self, msg, now):
        if msg['payload']['attempt'] != self.watching:
            return                           # 过期 attempt 的迟到反馈直接忽略
        if msg['stamp'] <= self.last_stamp + 1e-12:
            return                           # 旧/重复时间戳反馈不得刷新看门狗
        self.last_arrival = now
        self.last_stamp = msg['stamp']
        if msg['payload']['err'] > ERR_LIMIT and 'ERROR_LIMIT' not in self.fired:
            self.fired.add('ERROR_LIMIT')
            self.bus.publish('/monitor/event',
                             {'type': 'ERROR_LIMIT', 'attempt': self.watching,
                              'err': msg['payload']['err']}, now, 'monitor')

    def on_result(self, msg, now):
        if msg['payload']['attempt'] == self.watching:
            self.watching = None

    def on_stopped(self, msg, now):
        if msg['payload'].get('attempt') == self.watching:
            self.watching = None

    def tick(self, now):
        if self.watching is None or 'FEEDBACK_TIMEOUT' in self.fired:
            return
        gap = now - self.last_arrival
        if gap > FEEDBACK_DEADLINE:
            self.fired.add('FEEDBACK_TIMEOUT')
            self.bus.publish('/monitor/event',
                             {'type': 'FEEDBACK_TIMEOUT', 'attempt': self.watching,
                              'gap_s': gap,
                              'staleness_s': now - self.last_stamp}, now, 'monitor')


# ---------------------------------------------------------------- 安全层
class SafetyLayer:
    def __init__(self, bus):
        self.bus = bus
        bus.subscribe('/monitor/event', self.on_event)

    def on_event(self, msg, now):
        p = msg['payload']
        # attempt 身份必须随停止命令下发：执行器据此拒绝旧 attempt 的迟到停止，
        # 任务管理器据此围栏旧故障；缺少身份时按全局停止处理（保守失败安全）。
        self.bus.publish('/safety/stop',
                         {'cause': p['type'], 'attempt': p.get('attempt')},
                         now, 'safety')
        self.bus.publish('/task/fault', dict(p), now, 'safety')


# ---------------------------------------------------------------- 任务管理
class TaskManager:
    """状态机：IDLE→PLANNING→EXECUTING→IDLE；故障走 SAFE_STOP→RECOVERING。"""

    def __init__(self, bus, retries=1, resend_after=None, max_resends=MAX_RESENDS):
        self.bus = bus
        self.state = 'IDLE'
        self.queue = []
        self.attempt = None
        self.attempt_no = 0
        self.retries_left = retries
        self.accept_deadline = resend_after if resend_after is not None else ACCEPT_TIMEOUT
        self.max_resends = max_resends
        self.resends = 0
        self.accepted = False
        self.goal_sent = 0.0
        self.pending_goal = None
        self.restart_at = None
        self.fault_time = None
        self.stop_confirmed = False
        self.transitions = []
        self.rows = []
        self.rejections = []
        self.targets_done = 0
        self.targets_total = 0
        bus.subscribe('/perception/target', self.on_target)
        bus.subscribe('/planner/result', self.on_plan)
        bus.subscribe('/executor/accept', self.on_accept)
        bus.subscribe('/executor/reject', self.on_reject)
        bus.subscribe('/executor/feedback', self.on_feedback)
        bus.subscribe('/executor/result', self.on_result)
        bus.subscribe('/task/fault', self.on_fault)
        bus.subscribe('/executor/stopped', self.on_stopped)
        bus.subscribe('/executor/restarted', self.on_restarted)

    def goto(self, to, trigger, now):
        self.transitions.append({'t': round(now, 6), 'from': self.state,
                                 'to': to, 'trigger': trigger})
        self.bus.publish('/task/state', {'from': self.state, 'to': to,
                                         'trigger': trigger}, now, 'task_manager')
        self.state = to

    def on_target(self, msg, now):
        tgt = dict(msg['payload'])
        tgt.setdefault('target_id', self.targets_total)
        self.targets_total += 1
        self.queue.append(tgt)
        self.try_start(now)

    def try_start(self, now):
        if self.state != 'IDLE' or not self.queue:
            return
        target = self.queue.pop(0)
        self.attempt_no += 1
        self.attempt = {'no': self.attempt_no, 'target': target, 'start': now,
                        'rejects': [], 'max_err': 0.0}
        if not target.get('_retry'):
            self.retries_left = 1
        self.goto('PLANNING', 'target', now)
        self.bus.publish('/planner/request',
                         {'attempt': self.attempt_no, 'x': target['x'],
                          'y': target['y']}, now, 'task_manager')

    def on_plan(self, msg, now):
        p = msg['payload']
        if self.state != 'PLANNING' or p['attempt'] != self.attempt_no:
            return
        if not p['ok']:
            self.finish('PLAN_FAILED', p['reason'], now)
            return
        self.pending_goal = {'attempt': self.attempt_no, 'T': p['T'],
                             'traj': p['traj']}
        self.resends = 0
        self.accepted = False
        self.send_goal(now)
        self.goto('EXECUTING', 'plan-ok', now)

    def send_goal(self, now):
        self.goal_sent = now
        self.bus.publish('/executor/goal', dict(self.pending_goal), now, 'task_manager')

    def on_accept(self, msg, now):
        if self.state == 'EXECUTING' and msg['payload']['attempt'] == self.attempt_no:
            self.accepted = True

    def on_reject(self, msg, now):
        p = msg['payload']
        # 全局拒绝日志始终记录（含已结束 attempt 的迟到指令拒绝）
        self.rejections.append({'attempt': p['attempt'], 'reason': p['reason'],
                                'age_s': round(p['age_s'], 6), 't': round(now, 6)})
        if p['attempt'] != self.attempt_no or self.attempt is None:
            return
        self.attempt['rejects'].append(p['reason'])

    def on_feedback(self, msg, now):
        if self.attempt is not None and msg['payload']['attempt'] == self.attempt_no:
            self.attempt['max_err'] = max(self.attempt['max_err'],
                                          msg['payload']['err'])

    def on_result(self, msg, now):
        p = msg['payload']
        if self.state != 'EXECUTING' or p['attempt'] != self.attempt_no:
            return                           # 旧 attempt 的迟到结果不得影响当前任务
        self.attempt['max_err'] = p['max_err']
        self.attempt['q_final'] = p['q']
        self.attempt['ee_err_m'] = p.get('ee_err_m')
        if p['ok']:
            self.finish('DONE', '', now)
        else:
            # 轨迹时间结束但末端未达容差：明确失败终态，不得标记 DONE
            self.finish('FAILED', 'final-error-out-of-tolerance', now)

    def on_fault(self, msg, now):
        if self.state != 'EXECUTING':
            return
        if msg['payload'].get('attempt') != self.attempt_no:
            return                           # 旧 attempt 的迟到故障不得取消当前任务
        self.attempt['fault'] = msg['payload']['type']
        self.attempt['fault_detail'] = {k: v for k, v in msg['payload'].items()
                                        if k not in ('type', 'attempt')}
        self.fault_time = now
        self.stop_confirmed = False
        self.goto('SAFE_STOP', msg['payload']['type'], now)

    def raise_fault(self, ftype, now):
        """任务侧自发故障（如接受超时）：请求安全停止并进入故障处理。"""
        self.bus.publish('/safety/stop',
                         {'cause': ftype, 'attempt': self.attempt_no},
                         now, 'task_manager')
        self.bus.publish('/task/fault', {'type': ftype, 'attempt': self.attempt_no},
                         now, 'task_manager')

    def on_stopped(self, msg, now):
        if self.state != 'SAFE_STOP':
            return
        if msg['payload'].get('attempt') != self.attempt_no:
            return                           # 旧 attempt 的迟到停止确认不得触发当前恢复
        self.stop_confirmed = True
        self.enter_recovery(now, confirmed=True)

    def enter_recovery(self, now, confirmed):
        self.attempt['stop_confirmed'] = confirmed
        self.finish('CANCELLED', self.attempt.get('fault', 'fault'), now,
                    keep_target=True)
        self.goto('RECOVERING', 'stopped' if confirmed else 'stop-unconfirmed', now)
        self.restart_at = now + RECOVERY_DELAY
        self.fault_time = None

    def on_restarted(self, msg, now):
        if self.state != 'RECOVERING':
            return
        self.goto('IDLE', 'restarted', now)
        self.try_start(now)

    def finish(self, status, reason, now, keep_target=False, advance=True):
        a = self.attempt
        ee_err = None
        if status == 'DONE':
            x, y = fk(a['q_final'])
            ee_err = math.hypot(x - a['target']['x'], y - a['target']['y'])
            if ee_err > EE_TOL_M:
                # 双重保险：末端未达容差不得标记 DONE
                status, reason = 'FAILED', 'final-error-out-of-tolerance'
        row = {'attempt': a['no'], 'status': status, 'reason': reason,
               'target_id': a['target'].get('target_id'),
               'target_x': a['target']['x'], 'target_y': a['target']['y'],
               'duration_s': round(now - a['start'], 6),
               'max_track_err_rad': round(a.get('max_err', 0.0), 9),
               'goal_rejects': len(a['rejects']),
               'reject_reasons': ';'.join(a['rejects'])}
        if status == 'DONE':
            row['ee_pos_err_m'] = ee_err
            self.targets_done += 1
        else:
            row['ee_pos_err_m'] = ee_err if ee_err is not None else a.get('ee_err_m')
        if 'stop_confirmed' in a:
            row['stop_confirmed'] = a['stop_confirmed']
        if 'fault_detail' in a:
            row['fault_detail'] = a['fault_detail']
        self.rows.append(row)
        if keep_target and self.retries_left > 0:
            self.retries_left -= 1
            retry = dict(a['target'])
            retry['_retry'] = True
            self.queue.insert(0, retry)
        self.attempt = None
        # 终态必须真正离开执行态：DONE/FAILED/PLAN_FAILED 回到 IDLE 并处理排队目标，
        # 不得停留在 EXECUTING 依赖 T_MAX 清理；故障恢复路径（SAFE_STOP）不在此转移。
        if self.state == 'PLANNING':
            self.goto('IDLE', 'plan-failed', now)
        elif self.state == 'EXECUTING':
            trigger = 'done' if status == 'DONE' else (
                'failed' if status == 'FAILED' else 'aborted')
            self.goto('IDLE', trigger, now)
        if advance and self.state == 'IDLE':
            self.try_start(now)

    def tick(self, now):
        # 指令接受超时：始终生效。超时必须重发；重发耗尽判故障，不得停留 EXECUTING
        if self.state == 'EXECUTING' and not self.accepted \
                and now - self.goal_sent >= self.accept_deadline:
            if self.resends < self.max_resends:
                self.resends += 1
                self.send_goal(now)          # 重发携带新 stamp 的同一目标
            else:
                self.raise_fault('CMD_ACCEPT_TIMEOUT', now)
        if (self.state == 'SAFE_STOP' and self.fault_time is not None
                and not self.stop_confirmed
                and now - self.fault_time > STOP_CONFIRM_TIMEOUT):
            # 停止确认超时 != 已制动：仅触发受控重启恢复（仿真节点重新初始化），
            # 不得据此推断真实硬件已制动；stop_confirmed 保持 False 留痕。
            self.enter_recovery(now, confirmed=False)
        if self.state == 'RECOVERING' and self.restart_at is not None \
                and now >= self.restart_at:
            self.restart_at = None
            self.bus.publish('/executor/restart', {}, now, 'task_manager')

    def idle_and_empty(self):
        return self.state == 'IDLE' and not self.queue and self.attempt is None


# ---------------------------------------------------------------- 场景运行
SCENARIOS = [
    {'name': 'S1-normal', 'desc': '正常任务执行',
     'targets': [(0.1, 0.45, 0.25)]},
    {'name': 'S2-unreachable', 'desc': '不可达目标后继续正常任务',
     'targets': [(0.1, 0.95, 0.10), (0.5, 0.30, 0.45)]},
    {'name': 'S3-feedback-timeout', 'desc': '通信超时→安全停止→恢复重试',
     'targets': [(0.1, 0.45, 0.25)],
     'injections': [('/executor/feedback', 0.9, 1.6, 0.5)]},
    {'name': 'S4a-expired-command', 'desc': '延迟指令超龄拒绝',
     'targets': [(0.1, 0.45, 0.25)],
     'injections': [('/executor/goal', 0.0, 0.35, 0.6)],
     'resend_after': 0.3},
    {'name': 'S4b-stale-command', 'desc': '乱序旧指令拒绝',
     'targets': [(0.1, 0.45, 0.25)],
     'injections': [('/executor/goal', 0.0, 0.15, 0.12)],
     'resend_after': 0.05},
    {'name': 'S5-error-limit', 'desc': '执行误差超限→安全停止→恢复重试',
     'targets': [(0.1, 0.45, 0.25)],
     'disturbance_runs': [0], 'disturbance': (0.4, 1.2, 0.9)},
    {'name': 'S6-node-crash', 'desc': '执行节点崩溃→看门狗→重启恢复',
     'targets': [(0.1, 0.45, 0.25)],
     'crash_runs': [0], 'crash_at': 1.2},
    # ---- R5-R 整改新增确定性反例 ----
    {'name': 'S7-duplicate-command', 'desc': '同 attempt 重复指令幂等，不重启轨迹',
     'targets': [(0.1, 0.45, 0.25)],
     'replays': [{'topic': '/executor/goal', 'index': 0, 'delay': 0.05}]},
    {'name': 'S8-closed-attempt', 'desc': '已结束 attempt 的迟到指令拒绝重执行',
     'targets': [(0.1, 0.45, 0.25)],
     'replays': [{'topic': '/executor/goal', 'index': 0, 'delay': 3.0}]},
    {'name': 'S9-accept-timeout', 'desc': 'accept 前崩溃→接受超时重发耗尽→受控恢复',
     'targets': [(0.1, 0.45, 0.25)],
     'crash_runs': [0], 'crash_at': 0.115},
    {'name': 'S10-late-old-attempt', 'desc': '旧 attempt 迟到故障/反馈不得影响当前 attempt',
     'targets': [(0.1, 0.45, 0.25)],
     'disturbance_runs': [0], 'disturbance': (0.4, 1.2, 0.9),
     'replays': [{'topic': '/task/fault', 'index': 0, 'delay': 1.2},
                 {'topic': '/executor/feedback', 'index': 0, 'delay': 1.2}]},
    {'name': 'S11-final-error-tolerance', 'desc': '轨迹结束但末端超容差→FAILED 非 DONE',
     'targets': [(0.1, 0.45, 0.25)],
     'disturbance_runs': [0], 'disturbance': (1.5, 2.0, 0.05)},
    {'name': 'S12-safe-stop-latch', 'desc': '安全停止锁存期间拒绝新轨迹',
     'targets': [(0.1, 0.45, 0.25)],
     'disturbance_runs': [0], 'disturbance': (0.4, 1.2, 0.9),
     'replays': [{'topic': '/executor/goal', 'index': 0, 'delay': 0.6}]},
    {'name': 'S13-old-stamp-watchdog', 'desc': '旧时间戳反馈不得刷新看门狗',
     'targets': [(0.1, 0.45, 0.25)],
     'injections': [('/executor/feedback', 0.9, 1.6, 0.5)],
     'replays': [{'topic': '/executor/feedback', 'index': 20, 'delay': 0.7}]},
    # ---- R5-R2 补修新增反例 ----
    {'name': 'S14-sequential-targets', 'desc': '两个连续正常目标均 DONE，自然结束',
     'targets': [(0.1, 0.45, 0.25), (1.6, 0.30, 0.45)]},
    {'name': 'S15-failed-then-next', 'desc': '失败目标后继续处理下一目标',
     'targets': [(0.1, 0.45, 0.25), (1.4, 0.30, 0.45)],
     'disturbance_runs': [0], 'disturbance': (1.5, 2.0, 0.05)},
    {'name': 'S16-old-monitor-replay', 'desc': '重放旧 attempt 的 monitor/event 不得停止当前 attempt',
     'targets': [(0.1, 0.45, 0.25), (1.4, 0.30, 0.45)],
     'disturbance_runs': [0], 'disturbance': (0.4, 1.2, 0.9),
     'replays': [{'topic': '/monitor/event', 'index': 0, 'delay': 2.6}]},
    {'name': 'S17-input-not-delivered', 'desc': '输入目标超时未送达不得虚报全部终态',
     'targets': [(0.1, 0.45, 0.25), (0.5, 0.30, 0.45), (45.0, 0.10, 0.20)],
     'expect_all_terminal': False},
]


def run_scenario(cfg):
    bus = Bus(cfg.get('injections'))
    perception = PerceptionNode(bus, cfg['targets'])
    planner = PlannerNode(bus)
    run_count = {'n': 0}
    disturbance = None
    crash_at = None
    if 'disturbance' in cfg and run_count['n'] in cfg.get('disturbance_runs', [0]):
        disturbance = cfg['disturbance']
    if 'crash_at' in cfg and run_count['n'] in cfg.get('crash_runs', [0]):
        crash_at = cfg['crash_at']
    executor = ExecutorNode(bus, disturbance=disturbance, crash_at=crash_at)
    monitor = MonitorNode(bus)
    safety = SafetyLayer(bus)
    tm = TaskManager(bus, resend_after=cfg.get('resend_after'),
                     max_resends=cfg.get('max_resends', MAX_RESENDS))
    replay = ReplayNode(bus, cfg.get('replays'))

    # 首次 attempt 结束后关闭一次性注入（故障重试与失败后继续下一目标都适用）
    orig_finish = tm.finish

    def finish_with_reconf(status, reason, now, keep_target=False, advance=True):
        orig_finish(status, reason, now, keep_target=keep_target, advance=advance)
        if run_count['n'] == 0 and tm.queue:
            run_count['n'] += 1
            executor.disturbance = None
            executor.crash_at = None
            bus.injections = []
    tm.finish = finish_with_reconf

    now = 0.0
    while now <= T_MAX:
        bus.step(now)
        perception.tick(now)
        replay.tick(now)
        executor.tick(now)
        monitor.tick(now)
        tm.tick(now)
        if tm.targets_total == len(cfg['targets']) and tm.idle_and_empty() \
                and not bus.queue and not replay.pending and now > 0.5:
            break
        now += DT

    # ---- 任务完整性核对（在清理前采样，避免清理后自证全部终态）
    queued_inputs = [m['payload'] for (_, _, m) in bus.queue
                     if m['topic'] == '/perception/target']
    pending_inputs = ([{'target_id': tid} for tid, _, _, _ in perception.targets]
                      + [{'target_id': p.get('target_id')} for p in queued_inputs])
    pending_queue = list(tm.queue)
    pending_attempt = tm.attempt

    # T_MAX 终态化：不得因到达仿真上限而把未完成任务视为通过
    if tm.attempt is not None:
        tm.finish('TIMEOUT', 't-max-reached', now, advance=False)
    for tgt in pending_queue:
        tm.rows.append({'attempt': None, 'status': 'NOT_STARTED', 'reason': 't-max-reached',
                        'target_id': tgt.get('target_id'),
                        'target_x': tgt['x'], 'target_y': tgt['y'], 'duration_s': 0.0,
                        'max_track_err_rad': 0.0, 'goal_rejects': 0, 'reject_reasons': '',
                        'ee_pos_err_m': None})
    tm.queue = []
    for p in pending_inputs:
        tm.rows.append({'attempt': None, 'status': 'NOT_STARTED',
                        'reason': 'input-not-delivered',
                        'target_id': p.get('target_id'),
                        'target_x': None, 'target_y': None, 'duration_s': 0.0,
                        'max_track_err_rad': 0.0, 'goal_rejects': 0, 'reject_reasons': '',
                        'ee_pos_err_m': None})

    # 真实核对：输入目标身份全集 == 已落终态的目标身份全集，且无待处理任务/未送达输入
    terminal_ids = {r['target_id'] for r in tm.rows
                    if r.get('target_id') is not None
                    and r['status'] in TARGET_TERMINAL_STATUSES}
    expected_ids = set(range(len(cfg['targets'])))
    all_terminal = (pending_attempt is None and not pending_queue
                    and not pending_inputs and tm.state == 'IDLE'
                    and terminal_ids == expected_ids)

    # 日志回放校验：从 /task/state 消息重建状态序列，与状态机自身记录一致
    replayed = [{'t': round(m['stamp'], 6), 'from': m['payload']['from'],
                 'to': m['payload']['to'], 'trigger': m['payload']['trigger']}
                for m in bus.log if m['topic'] == '/task/state']
    replay_ok = replayed == tm.transitions

    # 执行区间（用于校验反例重放确实落在后续 attempt 的执行期内）
    exec_intervals = []
    opened = None
    for tr in tm.transitions:
        if tr['to'] == 'EXECUTING' and opened is None:
            opened = tr['t']
        elif tr['from'] == 'EXECUTING' and opened is not None:
            exec_intervals.append([opened, tr['t']])
            opened = None

    rows = []
    for row in tm.rows:
        rows.append({'scenario': cfg['name'], **row})
    return {
        'name': cfg['name'], 'desc': cfg['desc'],
        'sim_duration_s': round(now, 6),
        'targets_total': len(cfg['targets']), 'targets_delivered': tm.targets_total,
        'targets_done': tm.targets_done,
        'completion_rate': (tm.targets_done / len(cfg['targets'])
                            if cfg['targets'] else 0.0),
        'rows': rows, 'rejections': tm.rejections,
        'transitions': tm.transitions,
        'final_state': tm.state,
        'traj_starts': executor.traj_starts, 'dup_acks': executor.dup_acks,
        'all_targets_terminal': all_terminal,
        'terminal_target_ids': sorted(terminal_ids),
        'pending_inputs': [p.get('target_id') for p in pending_inputs],
        'replays': replay.delivered,
        'executing_intervals': exec_intervals,
        'latency': bus.latency_stats(),
        'message_count': len(bus.log),
        'replay_ok': replay_ok,
    }


def ik_roundtrip_check():
    rng = random.Random(20261207)
    max_err = 0.0
    accepted = 0
    rejected = 0
    for _ in range(200):
        r = rng.uniform(0.08, 0.74)
        th = rng.uniform(-math.pi, math.pi)
        x, y = r * math.cos(th), r * math.sin(th)
        q, reason = ik(x, y)
        if q is None:
            rejected += 1
            continue
        accepted += 1
        xr, yr = fk(q)
        max_err = max(max_err, math.hypot(xr - x, yr - y))
    return {'samples': 200, 'accepted': accepted, 'rejected': rejected,
            'max_pos_err_m': max_err}


def json_safe(obj):
    if isinstance(obj, float) and not math.isfinite(obj):
        return None
    if isinstance(obj, dict):
        return {k: json_safe(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [json_safe(v) for v in obj]
    return obj


def main(outdir=None):
    outdir = outdir or HERE
    print('=== Content-R5 模块化机器人软件系统教学仿真 ===')
    print('（通信延迟/超时/崩溃/扰动均为确定性模拟注入；无真实 ROS 2 或硬件）')

    ikc = ik_roundtrip_check()
    print('正逆运动学互验：%d 样本（接受 %d / 拒绝 %d），最大位置误差 %.3e m'
          % (ikc['samples'], ikc['accepted'], ikc['rejected'], ikc['max_pos_err_m']))
    assert ikc['max_pos_err_m'] < 1e-12, 'IK/FK 互验失败'

    results = [run_scenario(cfg) for cfg in SCENARIOS]
    # 确定性自检：同配置重跑一遍，结果必须完全一致
    results2 = [run_scenario(cfg) for cfg in SCENARIOS]
    determinism_ok = json.dumps(results, sort_keys=True) == json.dumps(results2, sort_keys=True)
    print('确定性重跑校验：%s' % ('一致' if determinism_ok else '不一致'))
    assert determinism_ok, '两次运行结果不一致'

    all_rows = []
    for res in results:
        all_rows.extend(res['rows'])
        print('\n[%s] %s  完成率 %d/%d  消息 %d 条  延迟 mean %.2f / p95 %.2f / max %.2f ms  回放 %s'
              % (res['name'], res['desc'], res['targets_done'], res['targets_total'],
                 res['message_count'], res['latency']['mean_ms'],
                 res['latency']['p95_ms'], res['latency']['max_ms'],
                 '一致' if res['replay_ok'] else '不一致'))
        for row in res['rows']:
            extra = ''
            if row['ee_pos_err_m'] is not None:
                extra = '  末端误差 %.3e m' % row['ee_pos_err_m']
            if row['goal_rejects']:
                extra += '  拒绝指令 %d（%s）' % (row['goal_rejects'], row['reject_reasons'])
            if 'fault_detail' in row:
                extra += '  故障细节 %s' % json.dumps(row['fault_detail'], ensure_ascii=False)
            print('  attempt %s  %-12s %-22s 时长 %.3f s  最大跟踪误差 %.4f rad%s'
                  % ('-' if row['attempt'] is None else row['attempt'],
                     row['status'], row['reason'] or '-',
                     row['duration_s'], row['max_track_err_rad'], extra))
        assert res['replay_ok'], res['name'] + ' 日志回放不一致'

    # 场景级断言：六类验证情形必须真实出现
    by_name = {r['name']: r for r in results}
    assert by_name['S1-normal']['rows'][0]['status'] == 'DONE'
    assert any(r['status'] == 'PLAN_FAILED' and r['reason'] == 'unreachable-target'
               for r in by_name['S2-unreachable']['rows'])
    assert any(r['reason'] == 'FEEDBACK_TIMEOUT'
               for r in by_name['S3-feedback-timeout']['rows'])
    assert any(r['reason'] == 'expired-command'
               for r in by_name['S4a-expired-command']['rejections'])
    assert any(r['reason'] == 'stale-command'
               for r in by_name['S4b-stale-command']['rejections'])
    assert any(r['reason'] == 'ERROR_LIMIT'
               for r in by_name['S5-error-limit']['rows'])
    assert any(r['reason'] == 'FEEDBACK_TIMEOUT'
               for r in by_name['S6-node-crash']['rows'])
    for name in ('S3-feedback-timeout', 'S5-error-limit', 'S6-node-crash'):
        assert by_name[name]['rows'][-1]['status'] == 'DONE', name + ' 恢复后未完成'

    # ---- R5-R 整改反例断言 ----
    s7 = by_name['S7-duplicate-command']
    assert s7['traj_starts'][1] == 1 and s7['dup_acks'] >= 1, '重复指令应幂等不重启'
    assert s7['rows'][-1]['status'] == 'DONE'
    s8 = by_name['S8-closed-attempt']
    assert any(r['reason'] == 'attempt-closed' for r in s8['rejections']), '已结束 attempt 应拒绝'
    assert s8['targets_done'] == 1 and len(s8['rows']) == 1, '已结束 attempt 不得重执行'
    s9 = by_name['S9-accept-timeout']
    assert any(r['reason'] == 'CMD_ACCEPT_TIMEOUT' and r.get('stop_confirmed') is False
               for r in s9['rows']), '接受超时应判故障且停止未确认'
    assert s9['rows'][-1]['status'] == 'DONE', '接受超时恢复后应完成'
    s10 = by_name['S10-late-old-attempt']
    assert s10['rows'][-1]['status'] == 'DONE' and s10['rows'][-1]['attempt'] == 2, \
        '旧 attempt 迟到消息不得取消当前 attempt'
    s11 = by_name['S11-final-error-tolerance']
    assert s11['rows'][0]['status'] == 'FAILED' \
        and s11['rows'][0]['reason'] == 'final-error-out-of-tolerance', '末端超容差应 FAILED'
    assert s11['rows'][0]['ee_pos_err_m'] > EE_TOL_M, 'FAILED 行应记录超容差末端误差'
    s12 = by_name['S12-safe-stop-latch']
    assert any(r['reason'] == 'safety-latched' for r in s12['rejections']), '锁存期间应拒绝新轨迹'
    assert s12['rows'][-1]['status'] == 'DONE'
    s13 = by_name['S13-old-stamp-watchdog']
    assert any(r['reason'] == 'FEEDBACK_TIMEOUT' for r in s13['rows']), \
        '旧 stamp 反馈不得抑制看门狗'

    # ---- R5-R2 补修反例断言 ----
    s14 = by_name['S14-sequential-targets']
    assert len(s14['rows']) == 2 and all(r['status'] == 'DONE' for r in s14['rows']), \
        '两个连续正常目标必须全部 DONE'
    assert [r['attempt'] for r in s14['rows']] == [1, 2], '连续目标应各执行一次'
    assert [r['target_id'] for r in s14['rows']] == [0, 1], '目标身份必须连续完整'
    assert s14['sim_duration_s'] < T_MAX - 1.0, '连续目标不得依赖 T_MAX 清理'
    s15 = by_name['S15-failed-then-next']
    assert s15['rows'][0]['status'] == 'FAILED', '首个目标应明确失败（FAILED）'
    assert s15['rows'][-1]['status'] == 'DONE' and s15['rows'][-1]['target_id'] == 1, \
        '失败目标后必须继续处理下一目标'
    s16 = by_name['S16-old-monitor-replay']
    assert not any(r['reason'] == 'ERROR_LIMIT' and r['status'] == 'CANCELLED'
                   and r['attempt'] >= 2 for r in s16['rows']), \
        '旧 monitor/event 重放不得停止当前 attempt'
    assert s16['targets_done'] == 2 and s16['rows'][-1]['status'] == 'DONE', \
        '旧 monitor/event 重放后两个目标都应完成'
    replay_hits = [d for d in s16['replays']
                   if d['topic'] == '/monitor/event' and d['attempt'] == 1]
    assert replay_hits, '反例必须真实投递旧 monitor/event'
    assert any(iv[0] <= replay_hits[0]['t'] <= iv[1]
               for iv in s16['executing_intervals'][1:]), \
        '旧事件必须落在后续 attempt 执行期内，反例才有意义'
    s17 = by_name['S17-input-not-delivered']
    assert s17['all_targets_terminal'] is False, '未送达输入目标不得虚报全部终态'
    assert any(r['status'] == 'NOT_STARTED' and r['reason'] == 'input-not-delivered'
               and r['target_id'] == 2 for r in s17['rows']), '未送达目标必须有显式记录'
    assert s17['pending_inputs'] == [2], '待处理输入目标身份必须可核对'

    cfg_by_name = {c['name']: c for c in SCENARIOS}
    for res in results:
        assert res['all_targets_terminal'] == cfg_by_name[res['name']].get(
            'expect_all_terminal', True), res['name'] + ' 终态核对与实际不符'
        assert res['final_state'] == 'IDLE', res['name'] + ' 未自然回到 IDLE'
    print('\n六类验证场景 + 十一类整改反例断言全部通过。')

    checks = {
        'ik_roundtrip': ikc,
        'determinism_rerun_identical': determinism_ok,
        'replay_all_ok': all(r['replay_ok'] for r in results),
        'watchdog_deadline_s': FEEDBACK_DEADLINE,
        'err_limit_rad': ERR_LIMIT,
        'max_command_age_s': MAX_COMMAND_AGE,
        'ee_tol_m': EE_TOL_M,
        'accept_timeout_s': ACCEPT_TIMEOUT,
        'max_resends': MAX_RESENDS,
        'stop_confirm_timeout_s': STOP_CONFIRM_TIMEOUT,
        'target_terminal_statuses': list(TARGET_TERMINAL_STATUSES),
    }
    out = json_safe({'meta': {'case': 'r5-robot-software', 'dt_s': DT,
                              'arm': {'L1_m': L1, 'L2_m': L2, 'q_limit_rad': Q_LIMIT},
                              'note': '教学仿真；通信/故障为模拟注入；无真实 ROS 2/硬件'},
                     'checks': checks, 'scenarios': results, 'rows': all_rows})
    json_path = os.path.join(outdir, 'r5_case_results.json')
    with open(json_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write('\n')

    csv_path = os.path.join(outdir, 'r5_case_results.csv')
    fields = ['scenario', 'attempt', 'target_id', 'status', 'reason', 'target_x', 'target_y',
              'duration_s', 'ee_pos_err_m', 'max_track_err_rad',
              'goal_rejects', 'reject_reasons']
    with open(csv_path, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction='ignore', lineterminator='\n')
        w.writeheader()
        for row in all_rows:
            w.writerow(row)
    print('结果已写出：%s / %s' % (os.path.basename(json_path), os.path.basename(csv_path)))


if __name__ == '__main__':
    import sys
    _outdir = None
    if '--outdir' in sys.argv:
        _outdir = sys.argv[sys.argv.index('--outdir') + 1]
    main(_outdir)