#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Content-R4 综合工程案例：平面三连杆机械臂的规划与控制教学仿真。

性质声明：这是**教学仿真**，在本地确定性运行，不涉及真实机器人或工业生产验证。

统一模型、约束、初值与评价标准：
  * 模型      平面 3R 机械臂（L1/L2/L3），含质量、惯量、重力与粘性摩擦；
              逆动力学用平面递推牛顿-欧拉（RNEA）实现，正动力学由 M/C/G 组装。
  * 约束      关节限位、关节速度上限、关节加速度上限、圆障碍物安全间距。
  * 初值      所有场景使用同一组机械臂参数、同一控制周期 dt 与同一随机种子。
  * 评价标准  到达判定、末端位姿误差、轨迹跟踪 RMSE、约束违反次数、
              最小障碍间距、规划耗时与轨迹总时间。

对比方案：
  * 规划  A=关节空间五次多项式直达；B=RRT-Connect 采样 + 捷径平滑 + 分段五次多项式。
  * 控制  1=PD + 重力补偿；2=计算力矩控制（CT）。

只依赖 Python 标准库，结果可逐位复现（除规划耗时为实测值）。
用法：
    python docs/content/robotics-r4/case/r4_planar_arm_case.py
    python docs/content/robotics-r4/case/r4_planar_arm_case.py --out-dir DIR
"""
import argparse
import csv
import json
import math
import os
import random
import time

# ----------------------------------------------------------------- 统一模型
L1, L2, L3 = 0.50, 0.40, 0.30          # 连杆长度 [m]
MASS = (2.0, 1.5, 1.0)                 # 连杆质量 [kg]
LC = (0.25, 0.20, 0.15)                # 质心到近端关节距离 [m]
INERTIA = (0.020, 0.012, 0.006)        # 连杆绕质心转动惯量 [kg·m^2]
GRAVITY = 9.81                         # [m/s^2]
VISCOUS = (0.05, 0.04, 0.03)           # 粘性摩擦系数 [N·m·s/rad]

Q_MIN = (math.radians(-170), math.radians(-150), math.radians(-120))
Q_MAX = (math.radians(170), math.radians(150), math.radians(120))
QD_MAX = (math.radians(120), math.radians(150), math.radians(180))
QDD_MAX = (math.radians(400), math.radians(600), math.radians(800))

DT = 0.001                             # 控制与仿真周期 [s]
SAFETY_MARGIN = 0.02                   # 障碍物安全间距 [m]
OBSTACLE = {'cx': 0.80, 'cy': 0.68, 'r': 0.08}
ARRIVE_POS_TOL = 1e-3                  # 到达位置容差 [m]
ARRIVE_ORI_TOL = math.radians(1.0)     # 到达姿态容差 [rad]
VIOL_TOL = 1e-6                        # 约束违反判定容差

SEED = 20261207


# ----------------------------------------------------------------- 基础运算
def v_add(a, b):
    return (a[0] + b[0], a[1] + b[1])


def v_sub(a, b):
    return (a[0] - b[0], a[1] - b[1])


def v_scale(a, s):
    return (a[0] * s, a[1] * s)


def cross2(a, b):
    """二维向量叉乘的 z 分量。"""
    return a[0] * b[1] - a[1] * b[0]


def rot(alpha, r):
    """把标量角 alpha 作用在向量 r 上：alpha × r。"""
    return (-alpha * r[1], alpha * r[0])


def norm(a):
    return math.hypot(a[0], a[1])


# ----------------------------------------------------------------- 运动学
def fk(q):
    """正运动学：返回 (关节位置列表, 末端位置, 末端姿态角)。"""
    p0 = (0.0, 0.0)
    a1 = q[0]
    a2 = q[0] + q[1]
    a3 = q[0] + q[1] + q[2]
    p1 = (L1 * math.cos(a1), L1 * math.sin(a1))
    p2 = v_add(p1, (L2 * math.cos(a2), L2 * math.sin(a2)))
    p3 = v_add(p2, (L3 * math.cos(a3), L3 * math.sin(a3)))
    return [p0, p1, p2, p3], p3, a3


def ik(x, y, phi):
    """逆运动学：给定末端位姿，返回全部解析解（两个分支）。

    末端姿态角 phi = q1 + q2 + q3，因此腕部位置唯一确定，再对腕部做 2R 解析求解。
    不可达时返回空列表。
    """
    wx = x - L3 * math.cos(phi)
    wy = y - L3 * math.sin(phi)
    d2 = wx * wx + wy * wy
    d = math.sqrt(d2)
    reach_max = L1 + L2
    reach_min = abs(L1 - L2)
    if d > reach_max + 1e-12 or d < reach_min - 1e-12:
        return []
    c2 = (d2 - L1 * L1 - L2 * L2) / (2.0 * L1 * L2)
    c2 = max(-1.0, min(1.0, c2))
    s2_abs = math.sqrt(max(0.0, 1.0 - c2 * c2))
    out = []
    for sign in (1.0, -1.0):
        q2 = sign * math.atan2(s2_abs, c2)
        q1 = math.atan2(wy, wx) - math.atan2(L2 * math.sin(q2), L1 + L2 * math.cos(q2))
        q3 = phi - q1 - q2
        q = (wrap(q1), wrap(q2), wrap(q3))
        out.append(q)
    return out


def wrap(angle):
    """把角度折回 (-pi, pi]。"""
    a = (angle + math.pi) % (2.0 * math.pi) - math.pi
    return a


def joints_within_limits(q):
    return all(Q_MIN[i] - VIOL_TOL <= q[i] <= Q_MAX[i] + VIOL_TOL for i in range(3))


# ----------------------------------------------------------------- 碰撞检测
def seg_point_dist(a, b, p):
    """点 p 到线段 ab 的最短距离。"""
    ab = v_sub(b, a)
    ap = v_sub(p, a)
    denom = ab[0] * ab[0] + ab[1] * ab[1]
    if denom <= 1e-18:
        return norm(ap)
    t = max(0.0, min(1.0, (ap[0] * ab[0] + ap[1] * ab[1]) / denom))
    proj = v_add(a, v_scale(ab, t))
    return norm(v_sub(p, proj))


def min_clearance(q, obstacle=OBSTACLE):
    """各连杆到障碍物表面的最小间距（负值表示穿透）。"""
    pts, _, _ = fk(q)
    center = (obstacle['cx'], obstacle['cy'])
    best = float('inf')
    for i in range(3):
        d = seg_point_dist(pts[i], pts[i + 1], center) - obstacle['r']
        best = min(best, d)
    return best


def config_free(q, margin=SAFETY_MARGIN, obstacle=OBSTACLE):
    return joints_within_limits(q) and min_clearance(q, obstacle) >= margin


def edge_free(qa, qb, step=0.02, margin=SAFETY_MARGIN, obstacle=OBSTACLE):
    """按关节空间步长采样检查整条边；返回 (是否无碰撞, 最小间距)。"""
    delta = [qb[i] - qa[i] for i in range(3)]
    n = max(1, int(math.ceil(max(abs(x) for x in delta) / step)))
    worst = float('inf')
    for k in range(n + 1):
        s = k / n
        q = tuple(qa[i] + s * delta[i] for i in range(3))
        if not joints_within_limits(q):
            return False, -1.0
        worst = min(worst, min_clearance(q, obstacle))
        if worst < margin:
            return False, worst
    return True, worst


# ----------------------------------------------------------------- 动力学
def inverse_dynamics(q, qd, qdd):
    """平面 RNEA 逆动力学：返回关节力矩 tau = M(q)·qdd + C(q,qd) + G(q)。

    重力通过把基座线加速度设为 (0, +g) 引入；其余项按平面递推计算。
    """
    pts, _, _ = fk(q)
    link_vec = [v_sub(pts[i + 1], pts[i]) for i in range(3)]
    com_off = []
    for i in range(3):
        a = sum(q[:i + 1])
        com_off.append((LC[i] * math.cos(a), LC[i] * math.sin(a)))

    omega = [0.0] * 3
    alpha = [0.0] * 3
    acc_joint = [None] * 3
    acc_com = [None] * 3
    a_prev = (0.0, GRAVITY)          # 基座加速度（含重力）
    w_prev = 0.0
    al_prev = 0.0
    for i in range(3):
        omega[i] = w_prev + qd[i]
        alpha[i] = al_prev + qdd[i]
        if i == 0:
            a_i = a_prev
        else:
            r_prev = link_vec[i - 1]
            a_i = v_add(a_prev, rot(al_prev, r_prev))
            a_i = v_add(a_i, v_scale(r_prev, -(w_prev * w_prev)))
        acc_joint[i] = a_i
        rc = com_off[i]
        a_c = v_add(a_i, rot(alpha[i], rc))
        a_c = v_add(a_c, v_scale(rc, -(omega[i] * omega[i])))
        acc_com[i] = a_c
        a_prev, w_prev, al_prev = a_i, omega[i], alpha[i]

    tau = [0.0] * 3
    f_next = (0.0, 0.0)
    n_next = 0.0
    for i in (2, 1, 0):
        force = v_scale(acc_com[i], MASS[i])
        moment = INERTIA[i] * alpha[i]
        f_i = v_add(force, f_next)
        # 关于近端关节的力矩：本连杆质心惯性力 + 远端连杆合力及其作用点力臂
        n_i = moment + n_next + cross2(com_off[i], force)
        if i < 2:
            n_i += cross2(link_vec[i], f_next)
        tau[i] = n_i
        f_next, n_next = f_i, n_i
    # 粘性摩擦
    return tuple(tau[i] + VISCOUS[i] * qd[i] for i in range(3))


def gravity_vector(q):
    return inverse_dynamics(q, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0))


def mass_matrix(q):
    g = gravity_vector(q)
    cols = []
    for k in range(3):
        e = [0.0, 0.0, 0.0]
        e[k] = 1.0
        col = inverse_dynamics(q, (0.0, 0.0, 0.0), tuple(e))
        cols.append([col[i] - g[i] for i in range(3)])
    # cols[k][i] = M[i][k]
    return [[cols[k][i] for k in range(3)] for i in range(3)]


def coriolis_vector(q, qd):
    g = gravity_vector(q)
    c = inverse_dynamics(q, qd, (0.0, 0.0, 0.0))
    return [c[i] - g[i] for i in range(3)]


def solve3(a, b):
    """解 3x3 线性方程组（列主元高斯消元）。"""
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(3):
        piv = max(range(col, 3), key=lambda r: abs(m[r][col]))
        m[col], m[piv] = m[piv], m[col]
        if abs(m[col][col]) < 1e-12:
            raise ValueError('质量矩阵奇异')
        for r in range(col + 1, 3):
            f = m[r][col] / m[col][col]
            for c in range(col, 4):
                m[r][c] -= f * m[col][c]
    x = [0.0] * 3
    for r in range(2, -1, -1):
        s = m[r][3] - sum(m[r][c] * x[c] for c in range(r + 1, 3))
        x[r] = s / m[r][r]
    return x


def forward_dynamics(q, qd, tau):
    m = mass_matrix(q)
    c = coriolis_vector(q, qd)
    g = gravity_vector(q)
    rhs = [tau[i] - c[i] - g[i] for i in range(3)]
    return solve3(m, rhs)


# ----------------------------------------------------------------- 轨迹
def quintic_coeffs(q0, qf, t_total):
    """零速度零加速度边界的五次多项式系数。"""
    d = [qf[i] - q0[i] for i in range(3)]
    t2 = t_total * t_total
    t3 = t2 * t_total
    t4 = t3 * t_total
    t5 = t4 * t_total
    return [(q0[i], 0.0, 0.0, 10.0 * d[i] / t3, -15.0 * d[i] / t4, 6.0 * d[i] / t5)
            for i in range(3)]


def quintic_eval(coeffs, t):
    q, qd, qdd = [], [], []
    for (a0, a1, a2, a3, a4, a5) in coeffs:
        q.append(a0 + a1 * t + a2 * t * t + a3 * t ** 3 + a4 * t ** 4 + a5 * t ** 5)
        qd.append(a1 + 2 * a2 * t + 3 * a3 * t * t + 4 * a4 * t ** 3 + 5 * a5 * t ** 4)
        qdd.append(2 * a2 + 6 * a3 * t + 12 * a4 * t * t + 20 * a5 * t ** 3)
    return tuple(q), tuple(qd), tuple(qdd)


def segment_duration(q0, qf):
    """按速度与加速度上限确定五次多项式段时长。

    零边界条件下 |qd|max = 15|Δ|/(8T)，|qdd|max = 10|Δ|/(sqrt(3)·T^2)。
    """
    t_need = 0.0
    for i in range(3):
        d = abs(qf[i] - q0[i])
        if d < 1e-12:
            continue
        t_v = 15.0 * d / (8.0 * QD_MAX[i])
        t_a = math.sqrt(10.0 * d / (math.sqrt(3.0) * QDD_MAX[i]))
        t_need = max(t_need, t_v, t_a)
    return max(t_need, 0.05)


class Trajectory(object):
    """分段五次多项式轨迹（段间速度与加速度为零）。"""

    def __init__(self, waypoints):
        self.waypoints = [tuple(w) for w in waypoints]
        self.segments = []
        t0 = 0.0
        for i in range(len(self.waypoints) - 1):
            qa, qb = self.waypoints[i], self.waypoints[i + 1]
            dur = segment_duration(qa, qb)
            self.segments.append((t0, dur, quintic_coeffs(qa, qb, dur)))
            t0 += dur
        self.total_time = t0

    def sample(self, t):
        if t <= 0.0:
            return quintic_eval(self.segments[0][2], 0.0)
        if t >= self.total_time:
            seg = self.segments[-1]
            return quintic_eval(seg[2], seg[1])
        for (t0, dur, coeffs) in self.segments:
            if t0 <= t <= t0 + dur:
                return quintic_eval(coeffs, t - t0)
        seg = self.segments[-1]
        return quintic_eval(seg[2], seg[1])


# ----------------------------------------------------------------- 规划器
def plan_direct(q_start, q_goal, obstacle=OBSTACLE):
    """方案 A：关节空间五次多项式直达。"""
    t0 = time.perf_counter()
    free, worst = edge_free(q_start, q_goal, obstacle=obstacle)
    traj = Trajectory([q_start, q_goal])
    plan_ms = (time.perf_counter() - t0) * 1000.0
    return {
        'planner': 'A-quintic-direct',
        'ok': bool(free),
        'reason': '' if free else 'collision-or-limit-on-direct-edge',
        'waypoints': [q_start, q_goal],
        'min_clearance': worst,
        'plan_ms': plan_ms,
        'trajectory': traj,
    }


def steer(q_from, q_to, step):
    delta = [q_to[i] - q_from[i] for i in range(3)]
    dist = math.sqrt(sum(x * x for x in delta))
    if dist <= step:
        return tuple(q_to)
    s = step / dist
    return tuple(q_from[i] + s * delta[i] for i in range(3))


def plan_rrt_connect(q_start, q_goal, rng, obstacle=OBSTACLE, step=0.18,
                     max_iter=4000, goal_bias=0.15):
    """方案 B：RRT-Connect 双向扩展 + 捷径平滑 + 分段五次多项式。

    两棵树各用独立节点对象（q + parent 引用），避免索引在树交换时错位。
    """
    t0 = time.perf_counter()

    class Node(object):
        __slots__ = ('q', 'parent')

        def __init__(self, q, parent):
            self.q = q
            self.parent = parent

    def nearest_node(tree, q):
        best = tree[0]
        best_d = float('inf')
        for node in tree:
            d = sum((node.q[i] - q[i]) ** 2 for i in range(3))
            if d < best_d:
                best_d = d
                best = node
        return best

    def extend(tree, q_target):
        near = nearest_node(tree, q_target)
        q_new = steer(near.q, q_target, step)
        if not config_free(q_new, obstacle=obstacle):
            return None
        ok, _ = edge_free(near.q, q_new, obstacle=obstacle)
        if not ok:
            return None
        node = Node(q_new, near)
        tree.append(node)
        return node

    def path_to_root(node):
        out = []
        while node is not None:
            out.append(node.q)
            node = node.parent
        return out[::-1]

    ta = [Node(q_start, None)]
    tb = [Node(q_goal, None)]
    link_a = link_b = None
    it = 0
    while it < max_iter and link_a is None:
        it += 1
        if rng.random() < goal_bias:
            q_rand = tb[0].q if len(ta) <= len(tb) else ta[0].q
        else:
            q_rand = tuple(rng.uniform(Q_MIN[i], Q_MAX[i]) for i in range(3))
        if not config_free(q_rand, obstacle=obstacle):
            continue
        na = extend(ta, q_rand)
        if na is None:
            ta, tb = tb, ta
            continue
        nb = extend(tb, na.q)
        if nb is not None:
            ok, _ = edge_free(nb.q, na.q, obstacle=obstacle)
            if ok:
                link_a, link_b = na, nb
                break
        ta, tb = tb, ta

    if link_a is None:
        plan_ms = (time.perf_counter() - t0) * 1000.0
        return {
            'planner': 'B-rrt-connect',
            'ok': False,
            'reason': 'rrt-connect-no-solution-in-%d-iterations' % max_iter,
            'waypoints': [],
            'min_clearance': float('nan'),
            'plan_ms': plan_ms,
            'trajectory': None,
            'iterations': it,
        }

    # 起点树从根到连接点；终点树从连接点回根（反转后接到起点树之后）
    waypoints = path_to_root(link_a) + path_to_root(link_b)[::-1][1:]
    if waypoints[0] != q_start:
        waypoints = waypoints[::-1]

    # 捷径平滑：随机尝试用直线替换中间段
    best = waypoints[:]
    for _ in range(300):
        if len(best) <= 2:
            break
        i = rng.randrange(0, len(best) - 2)
        j = rng.randrange(i + 2, len(best))
        ok, _ = edge_free(best[i], best[j], obstacle=obstacle)
        if ok:
            best = best[:i + 1] + best[j:]

    worst = float('inf')
    for i in range(len(best) - 1):
        _, w = edge_free(best[i], best[i + 1], obstacle=obstacle)
        worst = min(worst, w)
    traj = Trajectory(best)
    plan_ms = (time.perf_counter() - t0) * 1000.0
    return {
        'planner': 'B-rrt-connect',
        'ok': True,
        'reason': '',
        'waypoints': best,
        'min_clearance': worst,
        'plan_ms': plan_ms,
        'trajectory': traj,
        'iterations': it,
    }


# ----------------------------------------------------------------- 控制器
def control_pd(q, qd, q_des, qd_des, qdd_des, kp, kd):
    """方案 1：PD + 重力补偿（不含动力学前馈）。"""
    g = gravity_vector(q)
    return tuple(kp[i] * (q_des[i] - q[i]) + kd[i] * (qd_des[i] - qd[i]) + g[i]
                 for i in range(3))


def control_ct(q, qd, q_des, qd_des, qdd_des, kp_acc, kd_acc):
    """方案 2：计算力矩控制（动力学前馈 + 加速度域 PD 反馈）。"""
    m = mass_matrix(q)
    c = coriolis_vector(q, qd)
    g = gravity_vector(q)
    acc = [qdd_des[i] + kp_acc[i] * (q_des[i] - q[i])
           + kd_acc[i] * (qd_des[i] - qd[i]) for i in range(3)]
    tau = []
    for i in range(3):
        tau.append(sum(m[i][k] * acc[k] for k in range(3)) + c[i] + g[i])
    return tuple(tau)


CONTROLLERS = {
    '1-pd-gravity': control_pd,
    '2-computed-torque': control_ct,
}
# 两种控制器共享同一组固有频率 wn 与阻尼比 zeta，保证对比只反映结构差异：
#   PD + 重力补偿在力矩域取 KP_i = wn^2 * M_ii、KD_i = 2 * zeta * wn * M_ii；
#   计算力矩控制在加速度域取 KP_i = wn^2、KD_i = 2 * zeta * wn。
# 按各关节在参考位形处的有效惯量 M_ii 设定，可避免小惯量关节落入显式积分不稳定区。
WN = 20.0          # 固有频率 [rad/s]
ZETA = 1.0         # 临界阻尼
_M_REF = mass_matrix((0.0, 0.0, 0.0))
KP = tuple(WN * WN * _M_REF[i][i] for i in range(3))
KD = tuple(2.0 * ZETA * WN * _M_REF[i][i] for i in range(3))
KP_ACC = tuple(WN * WN for _ in range(3))
KD_ACC = tuple(2.0 * ZETA * WN for _ in range(3))


# ----------------------------------------------------------------- 仿真
def rk4_step(q, qd, tau, dt):
    def deriv(qq, qv):
        return qv, forward_dynamics(qq, qv, tau)

    k1q, k1v = deriv(q, qd)
    k2q, k2v = deriv(tuple(q[i] + 0.5 * dt * k1q[i] for i in range(3)),
                     tuple(qd[i] + 0.5 * dt * k1v[i] for i in range(3)))
    k3q, k3v = deriv(tuple(q[i] + 0.5 * dt * k2q[i] for i in range(3)),
                     tuple(qd[i] + 0.5 * dt * k2v[i] for i in range(3)))
    k4q, k4v = deriv(tuple(q[i] + dt * k3q[i] for i in range(3)),
                     tuple(qd[i] + dt * k3v[i] for i in range(3)))
    qn = tuple(q[i] + dt / 6.0 * (k1q[i] + 2 * k2q[i] + 2 * k3q[i] + k4q[i])
               for i in range(3))
    qdn = tuple(qd[i] + dt / 6.0 * (k1v[i] + 2 * k2v[i] + 2 * k3v[i] + k4v[i])
                for i in range(3))
    return qn, qdn


def simulate(traj, q0, controller_name, disturbance=None, obstacle=OBSTACLE,
             hold_time=0.4):
    """闭环跟踪仿真，返回指标字典。"""
    ctrl = CONTROLLERS[controller_name]
    gains = (KP_ACC, KD_ACC) if controller_name == '2-computed-torque' else (KP, KD)
    q = tuple(q0)
    qd = (0.0, 0.0, 0.0)
    steps = int(math.ceil((traj.total_time + hold_time) / DT))
    sq_err = 0.0
    max_err = 0.0
    n_err = 0
    viol_joint = viol_vel = viol_acc = viol_coll = 0
    min_clear = float('inf')
    peak_tau = 0.0
    for k in range(steps):
        t = k * DT
        q_des, qd_des, qdd_des = traj.sample(t)
        tau = ctrl(q, qd, q_des, qd_des, qdd_des, gains[0], gains[1])
        if disturbance is not None:
            tau = v_add_scalar(tau, disturbance(t))
        peak_tau = max(peak_tau, max(abs(x) for x in tau))
        q, qd = rk4_step(q, qd, tau, DT)
        # 指标统计（用实际状态与参考对比）
        err = math.sqrt(sum((q[i] - q_des[i]) ** 2 for i in range(3)))
        sq_err += err * err
        max_err = max(max_err, err)
        n_err += 1
        if not joints_within_limits(q):
            viol_joint += 1
        for i in range(3):
            if abs(qd[i]) > QD_MAX[i] + VIOL_TOL:
                viol_vel += 1
                break
        acc = forward_dynamics(q, qd, tau)
        for i in range(3):
            if abs(acc[i]) > QDD_MAX[i] + VIOL_TOL:
                viol_acc += 1
                break
        clear = min_clearance(q, obstacle)
        min_clear = min(min_clear, clear)
        if clear < 0.0:
            viol_coll += 1
    # 末端位姿误差
    _, p_end, phi_end = fk(q)
    _, p_des, phi_des = fk(traj.waypoints[-1])
    pos_err = norm(v_sub(p_end, p_des))
    ori_err = abs(wrap(phi_end - phi_des))
    arrived = pos_err <= ARRIVE_POS_TOL and ori_err <= ARRIVE_ORI_TOL
    return {
        'arrived': bool(arrived),
        'ee_pos_err_m': pos_err,
        'ee_ori_err_deg': math.degrees(ori_err),
        'rmse_track_rad': math.sqrt(sq_err / max(1, n_err)),
        'max_track_err_rad': max_err,
        'viol_joint': viol_joint,
        'viol_vel': viol_vel,
        'viol_acc': viol_acc,
        'viol_collision': viol_coll,
        'viol_total': viol_joint + viol_vel + viol_acc + viol_coll,
        'min_clearance_m': min_clear,
        'peak_torque_nm': peak_tau,
    }


def v_add_scalar(tau, extra):
    return tuple(tau[i] + extra[i] for i in range(3))


# ----------------------------------------------------------------- 场景
def build_scenarios():
    q_start = (0.0, 0.0, 0.0)
    scenes = []
    # 1) 需绕障的可达目标
    scenes.append({
        'name': 'S1-detour',
        'q_start': q_start,
        'target': (0.42, 0.62, math.radians(95)),
        'disturbance': None,
        'note': '障碍物位于起点与目标的直连路径上',
    })
    # 2) 不可达目标（超出工作空间）
    scenes.append({
        'name': 'S2-unreachable',
        'q_start': q_start,
        'target': (1.60, 0.80, math.radians(30)),
        'disturbance': None,
        'note': '目标超出 L1+L2+L3 可达范围',
    })
    # 3) 目标位形与障碍物重叠（碰撞风险）
    blocked = {'cx': 0.60, 'cy': 0.30, 'r': 0.10}
    scenes.append({
        'name': 'S3-target-in-obstacle',
        'q_start': q_start,
        'target': (blocked['cx'], blocked['cy'], math.radians(0)),
        'obstacle': blocked,
        'disturbance': None,
        'note': '目标末端位于障碍物内部（该场景使用独立障碍物）',
    })
    # 4) 目标要求超出关节限位
    q_bad = (0.0, 0.0, math.radians(150))
    _, p_bad, phi_bad = fk(q_bad)
    scenes.append({
        'name': 'S4-joint-limit',
        'q_start': q_start,
        'target': (p_bad[0], p_bad[1], phi_bad),
        'disturbance': None,
        'note': '目标位形要求 q3=150°，超出 ±120° 限位',
    })
    # 5) 扰动场景（外部力矩脉冲）
    def disturb(t):
        if 0.6 <= t <= 0.9:
            return (12.0, -9.0, 6.0)
        return (0.0, 0.0, 0.0)
    scenes.append({
        'name': 'S5-disturbance',
        'q_start': q_start,
        'target': (0.42, 0.62, math.radians(95)),
        'disturbance': disturb,
        'note': '0.6–0.9 s 施加 (12, -9, 6) N·m 外部力矩',
    })
    return scenes


# ----------------------------------------------------------------- 主流程
def verify_kinematics(rng, n=200):
    """正逆运动学互验：随机位形 → FK → IK → 回代。"""
    max_pos = 0.0
    max_ori = 0.0
    checked = 0
    for _ in range(n):
        q = tuple(rng.uniform(Q_MIN[i], Q_MAX[i]) for i in range(3))
        _, p, phi = fk(q)
        sols = ik(p[0], p[1], phi)
        if not sols:
            continue
        best = None
        for s in sols:
            _, p2, phi2 = fk(s)
            e = norm(v_sub(p, p2)) + abs(wrap(phi - phi2))
            if best is None or e < best[0]:
                best = (e, norm(v_sub(p, p2)), abs(wrap(phi - phi2)))
        max_pos = max(max_pos, best[1])
        max_ori = max(max_ori, best[2])
        checked += 1
    return {'samples': n, 'checked': checked,
            'max_pos_err_m': max_pos, 'max_ori_err_rad': max_ori}


def run(out_dir):
    rng = random.Random(SEED)
    kin = verify_kinematics(rng)
    print('== 正逆运动学互验 ==')
    print('  样本 %d，可解 %d，最大位置误差 %.3e m，最大姿态误差 %.3e rad'
          % (kin['samples'], kin['checked'], kin['max_pos_err_m'], kin['max_ori_err_rad']))

    rows = []
    scenes = build_scenarios()
    for sc in scenes:
        x, y, phi = sc['target']
        obstacle = sc.get('obstacle', OBSTACLE)
        sols = ik(x, y, phi)
        feasible = [s for s in sols if config_free(s, obstacle=obstacle)]
        print('\n== 场景 %s ==' % sc['name'])
        print('  目标 (%.3f, %.3f, %.1f°)，解析解 %d 个，满足限位与避障 %d 个'
              % (x, y, math.degrees(phi), len(sols), len(feasible)))
        if not sols:
            print('  [检测] 目标不可达：IK 无解')
            rows.append({
                'scenario': sc['name'], 'planner': '-', 'controller': '-',
                'status': 'REJECTED', 'reason': 'unreachable-target',
                'arrived': False, 'plan_ms': 0.0, 'traj_time_s': 0.0,
                'ee_pos_err_m': float('nan'), 'ee_ori_err_deg': float('nan'),
                'rmse_track_rad': float('nan'), 'max_track_err_rad': float('nan'),
                'viol_total': 0, 'viol_joint': 0, 'viol_vel': 0, 'viol_acc': 0,
                'viol_collision': 0, 'min_clearance_m': float('nan'),
                'peak_torque_nm': 0.0,
            })
            continue
        if not feasible:
            print('  [检测] 目标位形违反关节限位或与障碍物间距不足')
            rows.append({
                'scenario': sc['name'], 'planner': '-', 'controller': '-',
                'status': 'REJECTED', 'reason': 'target-violates-limits-or-collision',
                'arrived': False, 'plan_ms': 0.0, 'traj_time_s': 0.0,
                'ee_pos_err_m': float('nan'), 'ee_ori_err_deg': float('nan'),
                'rmse_track_rad': float('nan'), 'max_track_err_rad': float('nan'),
                'viol_total': 0, 'viol_joint': 0, 'viol_vel': 0, 'viol_acc': 0,
                'viol_collision': 0, 'min_clearance_m': float('nan'),
                'peak_torque_nm': 0.0,
            })
            continue

        q_goal = min(feasible, key=lambda s: sum((s[i] - sc['q_start'][i]) ** 2
                                                for i in range(3)))
        plans = [plan_direct(sc['q_start'], q_goal, obstacle=obstacle),
                 plan_rrt_connect(sc['q_start'], q_goal,
                                  random.Random(SEED + 1), obstacle=obstacle)]
        for plan in plans:
            if not plan['ok']:
                print('  规划 %-16s 失败：%s（耗时 %.2f ms）'
                      % (plan['planner'], plan['reason'], plan['plan_ms']))
                rows.append({
                    'scenario': sc['name'], 'planner': plan['planner'],
                    'controller': '-', 'status': 'PLAN_FAILED',
                    'reason': plan['reason'], 'arrived': False,
                    'plan_ms': plan['plan_ms'], 'traj_time_s': 0.0,
                    'ee_pos_err_m': float('nan'), 'ee_ori_err_deg': float('nan'),
                    'rmse_track_rad': float('nan'), 'max_track_err_rad': float('nan'),
                    'viol_total': 0, 'viol_joint': 0, 'viol_vel': 0,
                    'viol_acc': 0, 'viol_collision': 0,
                    'min_clearance_m': plan['min_clearance'],
                    'peak_torque_nm': 0.0,
                })
                continue
            traj = plan['trajectory']
            print('  规划 %-16s 成功：%d 个路点，轨迹 %.3f s，最小间距 %.4f m，耗时 %.2f ms'
                  % (plan['planner'], len(plan['waypoints']), traj.total_time,
                     plan['min_clearance'], plan['plan_ms']))
            for cname in ('1-pd-gravity', '2-computed-torque'):
                res = simulate(traj, sc['q_start'], cname, sc['disturbance'],
                               obstacle=obstacle)
                print('    控制 %-20s 到达=%s 末端误差 %.3e m / %.3e°  RMSE %.3e rad  违反 %d  最小间距 %.4f m'
                      % (cname, res['arrived'], res['ee_pos_err_m'],
                         res['ee_ori_err_deg'], res['rmse_track_rad'],
                         res['viol_total'], res['min_clearance_m']))
                row = {'scenario': sc['name'], 'planner': plan['planner'],
                       'controller': cname, 'status': 'RUN',
                       'reason': '', 'plan_ms': plan['plan_ms'],
                       'traj_time_s': traj.total_time}
                row.update(res)
                rows.append(row)

    os.makedirs(out_dir, exist_ok=True)
    csv_path = os.path.join(out_dir, 'r4_case_results.csv')
    fields = ['scenario', 'planner', 'controller', 'status', 'reason', 'arrived',
              'plan_ms', 'traj_time_s', 'ee_pos_err_m', 'ee_ori_err_deg',
              'rmse_track_rad', 'max_track_err_rad', 'viol_total', 'viol_joint',
              'viol_vel', 'viol_acc', 'viol_collision', 'min_clearance_m',
              'peak_torque_nm']
    with open(csv_path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, '') for k in fields})
    json_path = os.path.join(out_dir, 'r4_case_results.json')
    def _json_safe(value):
        """把 NaN/Inf 转为 None，保证输出是合法 JSON。"""
        if isinstance(value, float):
            return value if math.isfinite(value) else None
        if isinstance(value, dict):
            return {k: _json_safe(v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [_json_safe(v) for v in value]
        return value

    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(_json_safe({
            'model': {'L': [L1, L2, L3], 'mass': MASS, 'dt': DT,
                      'seed': SEED, 'obstacle': OBSTACLE,
                      'safety_margin': SAFETY_MARGIN},
            'scenarios': [{'name': s['name'], 'target': list(s['target']),
                           'obstacle': s.get('obstacle', OBSTACLE),
                           'note': s['note']} for s in scenes],
            'kinematics_check': kin,
            'rows': rows}), f, ensure_ascii=False, indent=2)
    print('\n已写入 %s 与 %s' % (csv_path, json_path))
    return rows


def main():
    ap = argparse.ArgumentParser(description='R4 平面机械臂规划控制教学仿真')
    ap.add_argument('--out-dir', default=os.path.dirname(os.path.abspath(__file__)))
    args = ap.parse_args()
    run(args.out_dir)


if __name__ == '__main__':
    main()
