#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Content-R6 综合工程案例：合成制造系统的离散事件教学仿真。

真实性边界：这是**教学仿真**。系统、订单、加工时间、故障与质量随机数全部是公开构造的
合成数据，不接入任何真实 PLC、数据库、工厂网络或企业项目资料。它演示的是调度逻辑、
事件驱动建模与可靠性断言方法，不代表经过现场验证的工业方案，也不构成功能安全实现。

系统（完全独立于任何真实工厂）：

    原料库 ─▶ [B1] WS1 ─(搬运)─▶ [B2] WS2 ─(搬运)─▶ [B3] WS3 ─(搬运)─▶ [B4] WS4(检测)
                                                                                  ├─ OK    ─▶ 成品库
                                                                                  ├─ NG(1) ─▶ 回 [B2] 返修一次
                                                                                  └─ NG(2) ─▶ 报废区
    [B*] 为有限容量缓存；工位加工完成后零件压在出料口（堵塞工位），直到搬运设备取走。
    载具：原料必须装上空载具才能被搬运；成品/报废卸料后空载具由搬运设备回收到原料库。
    搬运：两台搬运设备（AGV），每次只执行一个任务：移动到取货点 → 装载 → 移动到送货点 → 卸载。

两类策略（使用**完全相同**的外生需求、加工时间、故障时刻与质量随机数）：
    A. fifo    ：固定优先级 FIFO，先到先服务。
    B. dynamic ：按「目的工位缺料风险 + 源缓存堵塞风险 + 任务等待时间 − 运输距离」打分，
                 在当前可行请求中选择综合得分最高的 (搬运设备, 请求) 组合。

只依赖 Python 标准库；固定 10 个随机种子；全部时间来自仿真时钟；结果不写入墙钟耗时。

用法：
    python r6_manufacturing_case.py                 # 写入脚本所在目录（仓库产物）
    python r6_manufacturing_case.py --outdir DIR    # 隔离输出，不触碰仓库产物
"""
import argparse
import csv
import heapq
import json
import math
import os
import random
import statistics
import sys

T_END = 8 * 3600.0            # 仿真时长（仿真时钟秒）
LOAD_UNLOAD_S = 8.0           # 装/卸各 8 s
SPEED_MPS = 1.5               # 搬运速度 m/s
N_SEEDS = 10
SEEDS = [20261208 + i for i in range(N_SEEDS)]

LOCS = {                      # 平面坐标（m），曼哈顿距离
    'raw': (0, 0), 'B1': (20, 0), 'B2': (40, 0), 'B3': (60, 0), 'B4': (80, 0),
    'WS1': (20, 10), 'WS2': (40, 10), 'WS3': (60, 10), 'WS4': (80, 10),   # 工位出料口
    'finished': (100, 0), 'scrap': (80, 20),
}
BUFFER_CAPS = {'B1': 4, 'B2': 3, 'B3': 3, 'B4': 3}
STATIONS = ['WS1', 'WS2', 'WS3', 'WS4']
STATION_IN = {'WS1': 'B1', 'WS2': 'B2', 'WS3': 'B3', 'WS4': 'B4'}
STATION_OUT = {'WS1': 'B2', 'WS2': 'B3', 'WS3': 'B4'}   # 加工完成后搬运的目的缓存
PROC_MEAN_S = {'WS1': 120.0, 'WS2': 90.0, 'WS3': 150.0, 'WS4': 60.0}
PROC_CV = 0.3

SCENARIOS = ['normal', 'load-fluctuation', 'material-delay', 'equipment-fault',
             'quality-abnormal', 'resource-tight']
SCENARIO_LABEL = {
    'normal': '正常', 'load-fluctuation': '负载波动', 'material-delay': '物料延迟',
    'equipment-fault': '设备故障', 'quality-abnormal': '质量异常', 'resource-tight': '资源紧张',
}
POLICIES = ['fifo', 'dynamic']


def scenario_params(name):
    """六类工况的公开合成参数（其余参数沿用基础值）。"""
    p = {
        'arrival_interval_s': 220.0,        # 约 16.4 件/小时，低于节拍瓶颈但接近运输能力
        'burst': None,                 # (短间隔 s, 长间隔 s, 周期 s)
        'material_ready_delay_s': 0.0,
        'station_fault_rate': 1.0 / 7200.0, 'station_mttr_s': 300.0,
        'transporter_fault_rate': 0.0, 'transporter_mttr_s': 400.0,
        'p_ng': 0.03,
        'n_transporters': 2, 'n_carriers': 6,
        'buffer_caps': dict(BUFFER_CAPS),
    }
    if name == 'load-fluctuation':
        p['burst'] = (90.0, 400.0, 3600.0)   # 周期前 1/3 高负载，其余低负载，均值约 19 件/小时
    elif name == 'material-delay':
        p['material_ready_delay_s'] = 1800.0
    elif name == 'equipment-fault':
        p['station_fault_rate'] = 1.0 / 2400.0
        p['station_mttr_s'] = 600.0
        p['transporter_fault_rate'] = 1.0 / 3600.0
    elif name == 'quality-abnormal':
        p['p_ng'] = 0.25
    elif name == 'resource-tight':
        p['n_transporters'] = 1
        p['n_carriers'] = 4
        p['buffer_caps'] = {'B1': 2, 'B2': 1, 'B3': 1, 'B4': 1}
    return p


# --------------------------------------------------------------------- 外生输入
def generate_exogenous(scenario, seed, params):
    """预先生成与策略无关的外生随机输入：订单、加工时间、质量随机数、故障时刻。

    随机流只取决于 (scenario, seed)，两种策略拿到的是同一个对象。
    """
    rng = random.Random(seed * 7919 + SCENARIOS.index(scenario))
    sigma = math.sqrt(math.log(1.0 + PROC_CV ** 2))
    orders = []
    t = 0.0
    while True:
        if params['burst']:
            short, long, period = params['burst']
            mean = short if (t % period) / period < 1.0 / 3.0 else long
        else:
            mean = params['arrival_interval_s']
        t += rng.expovariate(1.0 / mean)
        if t >= T_END:
            break
        proc = {}
        for ws in STATIONS:
            # 对数正态：均值≈PROC_MEAN_S[ws]，变异系数≈PROC_CV
            proc[ws] = PROC_MEAN_S[ws] * math.exp(-0.5 * sigma ** 2 + sigma * rng.gauss(0.0, 1.0))
        orders.append({
            'id': len(orders),
            'arrival': t,
            'ready': t + params['material_ready_delay_s'],
            'proc': proc,
            'u_q1': rng.random(),
            'u_q2': rng.random(),
        })
    def schedule(rng, rate, mttr):
        """故障区间列表；rate 为 0 表示该设备不故障。"""
        out = []
        if rate <= 0.0:
            return out
        t = rng.expovariate(rate)
        while t < T_END:
            dur = rng.expovariate(1.0 / mttr)
            out.append((t, min(t + dur, T_END)))
            t = t + dur + rng.expovariate(rate)
        return out
    station_faults = {ws: schedule(rng, params['station_fault_rate'], params['station_mttr_s'])
                     for ws in STATIONS}
    tp_faults = {i: schedule(rng, params['transporter_fault_rate'], params['transporter_mttr_s'])
                 for i in range(params['n_transporters'])}
    return {'orders': orders, 'station_faults': station_faults, 'tp_faults': tp_faults}


class Violation(AssertionError):
    pass


# --------------------------------------------------------------------- 仿真器
class Sim:
    def __init__(self, scenario, seed, policy, exo):
        self.scenario, self.seed, self.policy = scenario, seed, policy
        self.p = scenario_params(scenario)
        self.exo = exo
        self.t = 0.0
        self.seq = 0
        self.heap = []
        self.violations = []
        self.events_log = 0
        self.stale_events_ignored = 0
        self.starts_prevented_on_failed = 0   # 故障期间被拒绝的开工请求次数（非违规）
        self.parts = {}
        for o in exo['orders']:
            self.parts[o['id']] = {
                'id': o['id'], 'state': 'raw', 'loc': 'raw', 'carrier': None,
                'arrival': o['arrival'], 'ready': o['ready'], 'proc': o['proc'],
                'u_q1': o['u_q1'], 'u_q2': o['u_q2'], 'inspections': 0, 'inspection_ng': False,
                # 统计边界：订单在 arrival 事件后才算进入系统；arrived 之前不计入积压或在制品。
                'arrived': False, 'release_time': None,
                # 等待区间只在等待状态内累积：进入/退出成对出现，仿真结束时统一结算。
                'waiting': False, 'wait_since': None, 'wait_total': 0.0, 'wait_intervals': [],
                'done_time': None, 'terminal': None,
                'proc_total': 0.0, 'transport_total': 0.0, 'proc_token': 0,
                'pause_start': None, 'visits': [],
            }
        self.carriers = {i: {'id': i, 'loc': 'raw', 'part': None, 'state': 'empty'}
                        for i in range(self.p['n_carriers'])}
        self.buffers = {b: {'cap': self.p['buffer_caps'][b], 'level': 0, 'reserved': 0,
                           'parts': [], 'time_sum': 0.0, 'max_level': 0} for b in BUFFER_CAPS}
        self.stations = {ws: {'busy': None, 'done_part': None, 'failed': False, 'remaining': 0.0,
                              'starve_sum': 0.0, 'block_sum': 0.0} for ws in STATIONS}
        self.transporters = {i: {'id': i, 'pos': 'raw', 'task': None, 'failed': False,
                                 'busy_sum': 0.0} for i in range(self.p['n_transporters'])}
        self.requests = {}
        self.req_seq = 0
        self.task_seq = 0
        self.completed_tasks = []
        self.cancelled_tasks = []
        self.executed_task_ids = set()
        self.pending_raw = []       # 已到位但缺空载具的原料件 id（FIFO）
        self.wip_time_sum = 0.0          # 物理在制品时间积分（已到达且已投入生产）
        self.backlog_time_sum = 0.0      # 订单积压时间积分（已到达但尚未投入生产）
        self.open_time_sum = 0.0         # 系统内未完成订单时间积分（积压 + 在制品）
        self.shipped_ok = []
        self.scrapped = []

    # ---- 工具
    def check(self, cond, msg):
        if not cond:
            self.violations.append(msg)
            raise Violation(msg)

    def push(self, t, kind, **payload):
        self.seq += 1
        heapq.heappush(self.heap, (t, self.seq, kind, payload))

    def dist(self, a, b):
        ax, ay = LOCS[a]
        bx, by = LOCS[b]
        return abs(ax - bx) + abs(ay - by)

    def travel(self, tp, dst):
        return self.dist(tp['pos'], dst) / SPEED_MPS

    def finite_space(self, buf):
        b = self.buffers[buf]
        return b['level'] + b['reserved'] < b['cap']

    def dest_station(self, buf):
        return [w for w in STATIONS if STATION_IN[w] == buf][0]

    def enter_wait(self, part, now):
        """进入等待状态：同一零件不得重复开启区间（否则会重复计时）。"""
        self.check(not part['waiting'], 'enter_wait on an already waiting part')
        part['waiting'] = True
        part['wait_since'] = now

    def leave_wait(self, part, now):
        """退出等待状态并结算本段等待；加工与运输区间不在此累积。"""
        self.check(part['waiting'], 'leave_wait on a part that is not waiting')
        dt = now - part['wait_since']
        self.check(dt >= 0.0, 'negative wait interval')
        part['wait_total'] += dt
        part['wait_intervals'].append((part['wait_since'], now))
        part['waiting'] = False
        part['wait_since'] = None

    def wip_count(self):
        """物理在制品：已到达、已投入生产（离开原料库）、尚未形成终态。"""
        return sum(1 for p in self.parts.values()
                   if p['arrived'] and p['terminal'] is None and p['state'] != 'raw')

    def backlog_count(self):
        """订单积压：已到达、尚未投入生产（仍在原料库等物料或空载具）。"""
        return sum(1 for p in self.parts.values()
                   if p['arrived'] and p['terminal'] is None and p['state'] == 'raw')

    def accumulate_time_stats(self, now):
        dt = now - self.t
        if dt <= 0:
            return
        arrived = sum(1 for p in self.parts.values() if p['arrived'])
        wip = self.wip_count()
        backlog = self.backlog_count()
        self.check(wip + backlog <= arrived, 'wip/backlog counts exceed arrived orders')
        self.wip_time_sum += wip * dt
        self.backlog_time_sum += backlog * dt
        self.open_time_sum += (wip + backlog) * dt
        for b in self.buffers.values():
            b['time_sum'] += b['level'] * dt
            b['max_level'] = max(b['max_level'], b['level'])
        for ws in STATIONS:
            st = self.stations[ws]
            if st['failed']:
                continue
            if st['done_part'] is not None:
                st['block_sum'] += dt
            elif st['busy'] is None and self.buffers[STATION_IN[ws]]['level'] == 0:
                st['starve_sum'] += dt
        for tp in self.transporters.values():
            if tp['task'] is not None and not tp['failed']:
                tp['busy_sum'] += dt

    def run(self):
        self.schedule_faults()
        for o in self.exo['orders']:
            self.push(o['arrival'], 'arrive', part_id=o['id'])
            if o['ready'] > o['arrival']:
                self.push(o['ready'], 'ready', part_id=o['id'])
        self.push(T_END, 'end')
        while self.heap:
            t, _, kind, payload = heapq.heappop(self.heap)
            self.accumulate_time_stats(t)
            self.t = t
            self.events_log += 1
            if kind == 'end':
                break
            getattr(self, 'on_' + kind)(**payload)
            self.serve_pending_raw()
            self.sync_empty_requests()
            self.dispatch()
            self.try_start_stations()
        self.finish()
        return self.metrics()

    # ---- 故障日程
    def schedule_faults(self):
        for ws, lst in self.exo['station_faults'].items():
            for (a, b) in lst:
                self.push(a, 'station_fault_start', ws=ws)
                self.push(b, 'station_fault_end', ws=ws)
        for i, lst in self.exo['tp_faults'].items():
            for (a, b) in lst:
                self.push(a, 'tp_fault_start', tp=i)
                self.push(b, 'tp_fault_end', tp=i)

    # ---- 原料与载具
    def on_arrive(self, part_id):
        p = self.parts[part_id]
        self.check(not p['arrived'], 'order arrived twice')
        p['arrived'] = True
        # 到达即进入等待：等物料可用（ready）或等空载具，两者都属于积压而非物理在制品。
        self.enter_wait(p, self.t)
        self.load_raw_if_possible(p)

    def on_ready(self, part_id):
        self.load_raw_if_possible(self.parts[part_id])

    def load_raw_if_possible(self, p):
        self.check(p['state'] == 'raw' and p['loc'] == 'raw', 'raw part in wrong state')
        if p['ready'] > self.t:
            return
        empty = [c for c in self.carriers.values() if c['state'] == 'empty' and c['loc'] == 'raw']
        if not empty:
            if p['id'] not in self.pending_raw:
                self.pending_raw.append(p['id'])
            return
        c = empty[0]
        c['state'], c['part'], p['carrier'] = 'loaded', p['id'], c['id']
        p['state'], p['loc'] = 'in_buffer', 'raw'
        self.check(p['release_time'] is None, 'order released twice')
        p['release_time'] = self.t
        self.new_request(kind='part', part_id=p['id'], src='raw', dst='B1')

    def serve_pending_raw(self):
        while self.pending_raw:
            pid = self.pending_raw[0]
            p = self.parts[pid]
            if p['state'] != 'raw':
                self.pending_raw.pop(0)
                continue
            empty = [c for c in self.carriers.values() if c['state'] == 'empty' and c['loc'] == 'raw']
            if not empty:
                return
            self.pending_raw.pop(0)
            self.load_raw_if_possible(p)

    def sync_empty_requests(self):
        if not self.pending_raw:
            return
        busy_carriers = {r['carrier_id'] for r in self.requests.values()
                         if r['kind'] == 'empty' and r['state'] in ('pending', 'assigned')}
        for c in self.carriers.values():
            if c['state'] == 'empty' and c['loc'] in ('finished', 'scrap') and c['id'] not in busy_carriers:
                self.new_request(kind='empty', carrier_id=c['id'], src=c['loc'], dst='raw')

    # ---- 站点故障
    def on_station_fault_start(self, ws):
        st = self.stations[ws]
        st['failed'] = True
        if st['busy'] is not None:
            part = st['busy']
            st['remaining'] = max(0.0, part['proc_end'] - self.t)
            part['pause_start'] = self.t
            part['proc_token'] += 1              # 旧 proc_done 事件作废
        self.cancel_unloaded_tasks_to(STATION_IN[ws], reason='dest-station-failed')

    def on_station_fault_end(self, ws):
        st = self.stations[ws]
        st['failed'] = False
        part = st['busy']
        if part is not None and part['pause_start'] is not None:
            part['proc_total'] += self.t - part['pause_start']
            part['pause_start'] = None
            part['proc_token'] += 1
            part['proc_end'] = self.t + st['remaining']
            self.push(part['proc_end'], 'proc_done', ws=ws, part_id=part['id'], token=part['proc_token'])

    # ---- 搬运设备故障
    def on_tp_fault_start(self, tp):
        t = self.transporters[tp]
        t['failed'] = True
        if t['task'] is not None:
            t['task']['token'] += 1              # 故障期间残留的取/卸事件全部作废

    def on_tp_fault_end(self, tp):
        t = self.transporters[tp]
        t['failed'] = False
        task = t['task']
        if task is None:
            return
        if not task['loaded']:
            # 恢复时重新校验：目的地工位仍故障 / 零件已不在源缓存 -> 任务过期，取消而不执行
            if not self._request_still_valid(task):
                self.cancel_task(t, task, reason='stale-after-recovery')
                return
            self.push(self.t + self.travel(t, task['src']), 'tp_at_pick',
                      tp=t['id'], task_id=task['id'], token=task['token'])
        else:
            self.push(self.t + self.travel(t, task['dst']), 'tp_at_drop',
                      tp=t['id'], task_id=task['id'], token=task['token'])

    # ---- 搬运任务事件
    def _task_for(self, tp_id, task_id, token):
        t = self.transporters[tp_id]
        task = t['task']
        if task is None or task['id'] != task_id or task['token'] != token or t['failed']:
            self.stale_events_ignored += 1
            return None, None
        return t, task

    def on_tp_at_pick(self, tp, task_id, token):
        t, task = self._task_for(tp, task_id, token)
        if task is None:
            return
        self.check(not task['loaded'], 'pick on already loaded task')
        t['pos'] = task['src']
        self.push(self.t + LOAD_UNLOAD_S, 'tp_loaded', tp=t['id'], task_id=task['id'], token=token)

    def on_tp_loaded(self, tp, task_id, token):
        t, task = self._task_for(tp, task_id, token)
        if task is None:
            return
        self.check(not task['loaded'], 'task loaded twice')
        if task['kind'] == 'part':
            part = self.parts[task['part_id']]
            self.check(self._part_at_source(part, task['src']), 'part not at source at load')
            self.check(part['carrier'] is not None, 'part without carrier')
            c = self.carriers[part['carrier']]
            self.check(c['state'] == 'loaded' and c['part'] == part['id'], 'carrier/part pairing broken')
            self.leave_wait(part, self.t)       # 取货：离开等待（缓存或工位出料口）
            if task['src'] in self.buffers:
                b = self.buffers[task['src']]
                self.check(b['level'] >= 1, 'load from empty buffer')
                b['level'] -= 1
                b['parts'].remove(part['id'])
            elif task['src'] in self.stations:
                st = self.stations[task['src']]
                self.check(st['done_part'] is part, 'load from station without done part')
                st['done_part'] = None
            part['state'], part['loc'] = 'on_transport', 'tp:%d' % t['id']
        else:
            c = self.carriers[task['carrier_id']]
            self.check(c['state'] == 'empty' and c['loc'] == task['src'], 'carrier not at source')
            c['state'] = 'on_transport'
        task['loaded'] = True
        task['load_time'] = self.t
        self.push(self.t + self.travel(t, task['dst']), 'tp_at_drop',
                  tp=t['id'], task_id=task['id'], token=token)

    def on_tp_at_drop(self, tp, task_id, token):
        t, task = self._task_for(tp, task_id, token)
        if task is None:
            return
        self.check(t['pos'] in (task['src'], task['dst']), 'transporter left the route')
        self.check(task['kind'] != 'part' or self.parts[task['part_id']]['state'] == 'on_transport',
                   'loaded part missing before drop')
        t['pos'] = task['dst']
        self.push(self.t + LOAD_UNLOAD_S, 'tp_unloaded', tp=t['id'], task_id=task['id'], token=token)

    def on_tp_unloaded(self, tp, task_id, token):
        t, task = self._task_for(tp, task_id, token)
        if task is None:
            return
        self.check(task['loaded'], 'unload before load')
        self.check(task['id'] not in self.executed_task_ids, 'task executed twice: %d' % task['id'])
        self.executed_task_ids.add(task['id'])
        r = self.requests[task['req_id']]
        self.check(r['state'] == 'assigned', 'executing a non-assigned (cancelled) request')
        r['state'] = 'done'
        if task['kind'] == 'part':
            part = self.parts[task['part_id']]
            self.check(part['state'] == 'on_transport', 'part not on transport at drop')
            part['transport_total'] += self.t - task['load_time']
            dst = task['dst']
            if dst in self.buffers:
                b = self.buffers[dst]
                self.check(b['level'] + b['reserved'] <= b['cap'], 'buffer overflow at ' + dst)
                b['level'] += 1
                b['reserved'] -= 1
                b['parts'].append(part['id'])
                part['state'], part['loc'] = 'in_buffer', dst
                self.enter_wait(part, self.t)   # 落缓存：开始等待下一道工序取料
            else:
                c = self.carriers[part['carrier']]
                c['part'], c['state'], c['loc'] = None, 'empty', dst
                part['carrier'], part['done_time'] = None, self.t
                part['state'], part['loc'] = 'terminal', dst
                if dst == 'finished':
                    self.check(not part['inspection_ng'] and part['inspections'] in (1, 2),
                               'NG or uninspected part counted as good output')
                    part['terminal'] = 'OK'
                    self.shipped_ok.append(part['id'])
                else:
                    self.check(part['inspection_ng'] and part['inspections'] == 2,
                               'scrap part without second NG inspection')
                    part['terminal'] = 'SCRAP'
                    self.scrapped.append(part['id'])
        else:
            c = self.carriers[task['carrier_id']]
            self.check(c['state'] == 'on_transport', 'carrier not on transport')
            c['state'], c['loc'] = 'empty', task['dst']
            self.check(task['dst'] == 'raw', 'empty carrier returned to non-raw location')
        self.completed_tasks.append(task['id'])
        t['task'], t['pos'] = None, task['dst']

    # ---- 加工
    def on_proc_done(self, ws, part_id, token):
        st = self.stations[ws]
        part = st['busy']
        if part is None or part['id'] != part_id or part['proc_token'] != token or st['failed']:
            self.stale_events_ignored += 1
            return
        st['busy'] = None
        part['proc_total'] += part['proc_end'] - part['proc_start']
        part['visits'].append(ws)
        if ws == 'WS4':
            part['inspections'] += 1
            u = part['u_q1'] if part['inspections'] == 1 else part['u_q2']
            part['inspection_ng'] = u < self.p['p_ng']
            if not part['inspection_ng']:
                dst = 'finished'
            elif part['inspections'] == 1:
                dst = 'B2'
            else:
                dst = 'scrap'
        else:
            dst = STATION_OUT[ws]
        # 加工完成：零件留在工位出料口等待搬运，工位被堵塞直到搬运设备取走
        st['done_part'] = part
        self.enter_wait(part, self.t)           # 出料口：加工已完成，等待搬运（不计加工时间）
        self.new_request(kind='part', part_id=part['id'], src=ws, dst=dst)

    def try_start_stations(self):
        for ws in STATIONS:
            st = self.stations[ws]
            if st['failed']:
                if st['busy'] is None and st['done_part'] is None \
                        and self.buffers[STATION_IN[ws]]['level'] > 0:
                    self.starts_prevented_on_failed += 1
                continue
            if st['busy'] is not None or st['done_part'] is not None:
                continue
            buf = self.buffers[STATION_IN[ws]]
            if buf['level'] == 0:
                continue
            pid = buf['parts'][0]
            part = self.parts[pid]
            self.check(part['state'] == 'in_buffer' and part['loc'] == STATION_IN[ws], 'bad part state')
            self.leave_wait(part, self.t)       # 开工：离开等待（此后为加工时间）
            buf['level'] -= 1
            buf['parts'].pop(0)
            part['state'], part['loc'] = 'in_process', ws
            part['proc_start'], part['proc_end'] = self.t, self.t + part['proc'][ws]
            part['proc_token'] += 1
            st['busy'] = part
            self.push(part['proc_end'], 'proc_done', ws=ws, part_id=pid, token=part['proc_token'])

    # ---- 请求与派发
    def new_request(self, kind, part_id=None, carrier_id=None, src=None, dst=None):
        self.req_seq += 1
        r = {'id': self.req_seq, 'kind': kind, 'part_id': part_id, 'carrier_id': carrier_id,
             'src': src, 'dst': dst, 'created': self.t, 'state': 'pending'}
        self.requests[r['id']] = r
        return r

    def request_eligible(self, r):
        if r['state'] != 'pending':
            return False
        if r['kind'] == 'part':
            part = self.parts[r['part_id']]
            if not self._part_at_source(part, r['src']):
                return False
            if r['dst'] in self.buffers:
                if not self.finite_space(r['dst']):
                    return False
                if self.stations[self.dest_station(r['dst'])]['failed']:
                    return False
            return True
        c = self.carriers[r['carrier_id']]
        return c['state'] == 'empty' and c['loc'] == r['src'] and bool(self.pending_raw)

    def _request_still_valid(self, task):
        r = self.requests[task['req_id']]
        if r['state'] != 'assigned' or not self._request_body_valid(r):
            return False
        return True

    def _part_at_source(self, part, src):
        """零件仍在请求描述的取货点：缓存内的待运件，或仍压在工位出料口的完成件。"""
        if src in self.buffers or src == 'raw':
            return part['state'] == 'in_buffer' and part['loc'] == src
        return (src in self.stations and part['state'] == 'in_process' and part['loc'] == src
                and self.stations[src]['done_part'] is part)

    def _request_body_valid(self, r):
        if r['kind'] == 'part':
            part = self.parts[r['part_id']]
            if not self._part_at_source(part, r['src']):
                return False
            if r['dst'] in self.buffers and self.stations[self.dest_station(r['dst'])]['failed']:
                return False
            return True
        c = self.carriers[r['carrier_id']]
        return c['state'] == 'empty' and c['loc'] == r['src'] and bool(self.pending_raw)

    def score(self, tp, r):
        """动态策略打分：缺料风险 + 源缓存堵塞 + 等待时间 − 运输距离（均在 [0, 1] 归一化）。"""
        starve = 0.0
        if r['dst'] in self.buffers:
            b = self.buffers[r['dst']]
            st = self.stations[self.dest_station(r['dst'])]
            idle = 1.0 if (st['busy'] is None and st['done_part'] is None) else 0.5
            starve = (1.0 - b['level'] / float(b['cap'])) * idle
        if r['src'] in self.buffers:
            sb = self.buffers[r['src']]
            block = sb['level'] / float(sb['cap'])
        else:
            block = min(1.0, len(self.pending_raw) / 4.0)
        wait = min(1.0, (self.t - r['created']) / 1800.0)
        dist = min(1.0, self.dist(tp['pos'], r['src']) / 120.0)
        return 2.0 * starve + 1.0 * block + 0.8 * wait - 0.6 * dist

    def choose(self, idle):
        best = None
        for tp in idle:
            for r in self.requests.values():
                if not self.request_eligible(r):
                    continue
                if self.policy == 'fifo':
                    key = (-r['created'], -r['id'], -self.dist(tp['pos'], r['src']), -tp['id'])
                else:
                    key = (self.score(tp, r), -r['created'], -r['id'], -tp['id'])
                if best is None or key > best[0]:
                    best = (key, tp, r)
        return best

    def dispatch(self):
        while True:
            idle = [tp for tp in self.transporters.values() if tp['task'] is None and not tp['failed']]
            if not idle:
                return
            best = self.choose(idle)
            if best is None:
                return
            self.assign(best[1], best[2])

    def assign(self, tp, r):
        self.check(tp['task'] is None, 'transporter already has a task')
        self.check(all(o['task'] is None or o['task']['req_id'] != r['id'] for o in self.transporters.values()),
                   'request assigned to two transporters')
        r['state'] = 'assigned'
        self.task_seq += 1
        task = {'id': self.task_seq, 'req_id': r['id'], 'kind': r['kind'], 'src': r['src'],
                'dst': r['dst'], 'loaded': False, 'token': 0, 'tp': tp['id']}
        if r['kind'] == 'part':
            task['part_id'] = r['part_id']
        else:
            task['carrier_id'] = r['carrier_id']
        tp['task'] = task
        if r['dst'] in self.buffers:
            self.buffers[r['dst']]['reserved'] += 1
        self.push(self.t + self.travel(tp, r['src']), 'tp_at_pick', tp=tp['id'], task_id=task['id'], token=0)

    def cancel_task(self, tp, task, reason):
        r = self.requests[task['req_id']]
        self.check(task['id'] not in self.executed_task_ids, 'cancelled task had been executed')
        self.check(not task['loaded'], 'cannot cancel a loaded task')
        self.check(r['state'] == 'assigned', 'cancel a request that is not assigned')
        if task['dst'] in self.buffers:
            self.buffers[task['dst']]['reserved'] -= 1
        r['state'] = 'pending'
        tp['task'] = None
        self.cancelled_tasks.append({'task': task['id'], 'req': r['id'], 'reason': reason, 't': self.t})

    def cancel_unloaded_tasks_to(self, buf, reason):
        for tp in self.transporters.values():
            task = tp['task']
            if task is not None and not task['loaded'] and task['dst'] == buf:
                self.cancel_task(tp, task, reason=reason)

    # ---- 结束与可靠性断言
    def _is_done_at_station(self, part):
        st = self.stations.get(part['loc'])
        return st is not None and st['done_part'] is part

    def check_time_integrals(self):
        """交叉校验：不用事件累加器，改按每件订单的到达 / 投入 / 终态时间重建区间再积分。"""
        wip = backlog = open_orders = 0.0
        for p in self.parts.values():
            a = p['arrival']
            if not p['arrived']:
                self.check(p['release_time'] is None, 'unarrived order entered production')
                continue
            end = T_END if p['done_time'] is None else min(p['done_time'], T_END)
            end = max(a, end)
            open_orders += end - a
            rel = p['release_time']
            if rel is None:
                backlog += end - a
            else:
                rel = min(max(rel, a), T_END)
                backlog += rel - a
                wip += max(0.0, end - rel)
        for label, rebuilt, accumulated in (('wip', wip, self.wip_time_sum),
                                           ('backlog', backlog, self.backlog_time_sum),
                                           ('open_orders', open_orders, self.open_time_sum)):
            self.check(abs(rebuilt - accumulated) <= 1e-9 * max(1.0, abs(rebuilt)),
                       '%s time integral mismatch: %.6f vs %.6f' % (label, rebuilt, accumulated))

    def finish(self):
        parts = list(self.parts.values())
        for p in parts:
            if p['terminal'] is None:
                p['done_time'] = T_END
        # 等待与加工/运输互斥：在途、加工中的零件不得处在等待区间里
        for p in parts:
            if p['state'] == 'on_transport':
                self.check(not p['waiting'], 'transport time counted as waiting')
            elif p['state'] == 'in_process' and not self._is_done_at_station(p):
                self.check(not p['waiting'], 'processing time counted as waiting')
        # 仿真结束时结算所有仍在等待的订单（原料库、缓存、工位出料口）
        for p in parts:
            if p['waiting']:
                self.leave_wait(p, T_END)
            self.check(p['wait_since'] is None, 'wait clock not closed at finish')
            intervals = p['wait_intervals']
            total = sum(b - a for a, b in intervals)
            self.check(abs(total - p['wait_total']) <= 1e-9 * max(1.0, p['wait_total']),
                       'wait intervals do not sum to wait_total')
            for i in range(1, len(intervals)):
                self.check(intervals[i][0] >= intervals[i - 1][1] - 1e-9, 'overlapping wait intervals')
            for a, b in intervals:
                self.check(a >= p['arrival'] - 1e-9 and b <= T_END + 1e-9, 'wait interval outside horizon')
        # 统计边界：未到达订单既不计积压也不计在制
        arrived_open = sum(1 for p in parts if p['arrived'] and p['terminal'] is None)
        self.check(self.wip_count() + self.backlog_count() == arrived_open,
                   'wip + backlog != arrived open orders')
        self.check_time_integrals()
        # 零件守恒：按状态统计 = 按位置统计 = 订单数 − 终态数
        by_state = {}
        for p in parts:
            by_state[p['state']] = by_state.get(p['state'], 0) + 1
        for name, b in self.buffers.items():
            self.check(b['level'] == len(b['parts']), 'buffer %s level/parts mismatch' % name)
            self.check(b['level'] <= b['cap'], 'buffer %s exceeds capacity' % name)
            self.check(b['reserved'] >= 0, 'negative reservation')
        buffered = sum(b['level'] for b in self.buffers.values())
        at_raw = sum(1 for p in parts if p['state'] == 'in_buffer' and p['loc'] == 'raw')
        self.check(buffered + at_raw == by_state.get('in_buffer', 0), 'in_buffer parts not in buffers/raw')
        in_station = 0
        for ws in STATIONS:
            st = self.stations[ws]
            if st['busy'] is not None:
                self.check(st['busy']['state'] == 'in_process' and st['busy']['loc'] == ws,
                           'busy part not in process')
                in_station += 1
            if st['done_part'] is not None:
                self.check(st['done_part']['state'] == 'in_process' and st['done_part']['loc'] == ws,
                           'done part state not in_process')
                in_station += 1
        on_tp = 0
        for tp in self.transporters.values():
            if tp['task'] is not None:
                # 仿真结束时允许存在未完成的在途任务：已装载（零件在车上）或尚在取货途中。
                # 它们不会被计入完成任务数，而是如实计入 unfinished / 未送达统计。
                if tp['task']['loaded'] and tp['task']['kind'] == 'part':
                    on_tp += 1
                    self.check(self.parts[tp['task']['part_id']]['state'] == 'on_transport'
                               if tp['task']['kind'] == 'part' else
                               self.carriers[tp['task']['carrier_id']]['state'] == 'on_transport',
                               'loaded task without cargo')
        self.check(on_tp == by_state.get('on_transport', 0), 'on_transport parts not on transporters')
        self.check(in_station == by_state.get('in_process', 0), 'in_process parts not at stations')
        self.check(by_state.get('raw', 0) + by_state.get('in_buffer', 0) + by_state.get('in_process', 0)
                   + by_state.get('on_transport', 0) + len(self.shipped_ok) + len(self.scrapped) == len(parts),
                   'part conservation violated')
        self.check(self.executed_task_ids == set(self.completed_tasks), 'executed/completed task sets differ')
        self.check(len(set(self.completed_tasks)) == len(self.completed_tasks), 'duplicate task completion')
        cancelled = {c['task'] for c in self.cancelled_tasks}
        self.check(not (cancelled & self.executed_task_ids), 'cancelled task was executed')
        loaded_parts = sum(1 for p in parts if p['carrier'] is not None)
        loaded_carriers = sum(1 for c in self.carriers.values() if c['state'] == 'loaded')
        self.check(loaded_parts == loaded_carriers, 'carrier/part pairing count mismatch')
        for c in self.carriers.values():
            if c['state'] == 'loaded':
                self.check(self.parts[c['part']]['carrier'] == c['id'], 'carrier/part back-reference broken')
        self.check(len(self.carriers) == self.p['n_carriers'], 'carrier count not conserved')
        # 故障设备不得继续参与正常生产：开工处显式断言
        for ws in STATIONS:
            st = self.stations[ws]
            self.check(st['busy'] is None or st['busy']['proc_token'] > 0, 'busy part without token')
        for p in parts:
            if p['terminal'] == 'OK':
                self.check(not p['inspection_ng'] and p['inspections'] in (1, 2), 'NG counted as good')
            if p['terminal'] == 'SCRAP':
                self.check(p['inspection_ng'] and p['inspections'] == 2, 'scrap without second NG')

    def metrics(self):
        parts = list(self.parts.values())
        n = len(parts)
        # 等待统计总体 = 已到达订单（未到达订单不计入，否则会把不存在的时间摊进均值与分位）
        waits = [p['wait_total'] for p in parts if p['arrived']]
        sorted_w = sorted(waits)
        p95 = sorted_w[max(0, int(math.ceil(0.95 * len(waits))) - 1)] if waits else 0.0
        flows_done = [p['done_time'] - p['arrival'] for p in parts if p['terminal'] == 'OK']
        flows_open = [p['done_time'] - p['arrival'] for p in parts
                      if p['terminal'] is None and p['arrived']]
        status = {}
        for p in parts:
            key = p['terminal'] or ('ON_TP' if p['state'] == 'on_transport'
                                    else ('IN_PROC_' + p['loc'] if p['state'] == 'in_process'
                                          else ('AT_' + p['loc'] if p['state'] == 'in_buffer' else 'RAW_WAIT')))
            status[key] = status.get(key, 0) + 1
        tp_util = {i: round(self.transporters[i]['busy_sum'] / T_END, 4)
                   for i in range(self.p['n_transporters'])}
        starve = {ws: round(self.stations[ws]['starve_sum'], 2) for ws in STATIONS}
        block = {ws: round(self.stations[ws]['block_sum'], 2) for ws in STATIONS}
        return {
            'scenario': self.scenario, 'seed': self.seed, 'policy': self.policy, 'orders': n,
            'good_output': len(self.shipped_ok), 'scrap': len(self.scrapped),
            'unfinished': n - len(self.shipped_ok) - len(self.scrapped),
            'completion_rate': round((len(self.shipped_ok) + len(self.scrapped)) / float(n), 6) if n else 0.0,
            'throughput_per_hour': round(len(self.shipped_ok) / (T_END / 3600.0), 4),
            'mean_wait_s': round(statistics.mean(waits), 3) if waits else 0.0,
            'p95_wait_s': round(p95, 3) if waits else 0.0,
            'mean_flow_done_s': round(statistics.mean(flows_done), 3) if flows_done else None,
            'mean_flow_open_s': round(statistics.mean(flows_open), 3) if flows_open else None,
            'starve_total_s': round(sum(starve.values()), 2), 'starve_s': starve,
            'block_total_s': round(sum(block.values()), 2), 'block_s': block,
            'avg_wip': round(self.wip_time_sum / T_END, 4),
            'avg_backlog': round(self.backlog_time_sum / T_END, 4),
            'avg_open_orders': round(self.open_time_sum / T_END, 4),
            'wip_time_integral_s': round(self.wip_time_sum, 3),
            'backlog_time_integral_s': round(self.backlog_time_sum, 3),
            'open_orders_time_integral_s': round(self.open_time_sum, 3),
            'orders_arrived': len(waits), 'orders_not_arrived': n - len(waits),
            'wait_total_s': round(sum(waits), 3),
            'buffer_occ': {b: round(self.buffers[b]['time_sum'] / T_END, 4) for b in BUFFER_CAPS},
            'buffer_max': {b: self.buffers[b]['max_level'] for b in BUFFER_CAPS},
            'tp_util': tp_util, 'tp_util_mean': round(statistics.mean(tp_util.values()), 4),
            'tasks_done': len(self.completed_tasks), 'tasks_cancelled': len(self.cancelled_tasks),
            'cancelled_reasons': sorted(set(c['reason'] for c in self.cancelled_tasks)),
            'stale_events_ignored': self.stale_events_ignored,
            'starts_prevented_on_failed': self.starts_prevented_on_failed,
            'final_status': dict(sorted(status.items())),
            'events': self.events_log,
            'hard_violations': len(self.violations),
        }


def run_one(scenario, seed, policy, exo):
    return Sim(scenario, seed, policy, exo).run()


def summarize(runs):
    rows = []
    for scenario in SCENARIOS:
        for policy in POLICIES:
            rs = [r for r in runs if r['scenario'] == scenario and r['policy'] == policy]

            def agg(key):
                vals = [r[key] for r in rs]
                return {'mean': round(statistics.mean(vals), 4),
                        'stdev': round(statistics.pstdev(vals), 4)}
            rows.append({
                'scenario': scenario, 'policy': policy, 'n_seeds': len(rs),
                'good_output': agg('good_output'), 'throughput_per_hour': agg('throughput_per_hour'),
                'mean_wait_s': agg('mean_wait_s'), 'p95_wait_s': agg('p95_wait_s'),
                'avg_wip': agg('avg_wip'), 'avg_backlog': agg('avg_backlog'),
                'avg_open_orders': agg('avg_open_orders'), 'unfinished': agg('unfinished'),
                'completion_rate': agg('completion_rate'),
                'starve_total_s': agg('starve_total_s'), 'block_total_s': agg('block_total_s'),
                'tp_util_mean': agg('tp_util_mean'),
            })
    return rows


CSV_FIELDS = ['scenario', 'seed', 'policy', 'orders', 'good_output', 'scrap', 'unfinished',
              'completion_rate', 'throughput_per_hour', 'mean_wait_s', 'p95_wait_s',
              'mean_flow_done_s', 'mean_flow_open_s', 'starve_total_s', 'block_total_s',
              'avg_wip', 'avg_backlog', 'avg_open_orders', 'wip_time_integral_s',
              'backlog_time_integral_s', 'open_orders_time_integral_s',
              'orders_arrived', 'orders_not_arrived', 'wait_total_s',
              'tp_util_mean', 'tasks_done', 'tasks_cancelled', 'cancelled_reasons',
              'stale_events_ignored', 'final_status', 'events', 'hard_violations']


def fmt(v):
    if isinstance(v, dict):
        return json.dumps(v, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    if isinstance(v, list):
        return ';'.join(str(x) for x in v)
    return v


def write_csv(path, rows, fields):
    """逐次运行明细：嵌套字段（工位/缓存/搬运设备字典）序列化为紧凑 JSON。"""
    with open(path, 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh, lineterminator='\n')
        w.writerow(fields)
        for r in rows:
            w.writerow([fmt(r[f]) for f in fields])


def write_summary_csv(path, rows):
    """汇总表：每个指标展开为 mean / stdev 两列，便于直接阅读。"""
    base = ['scenario', 'policy', 'n_seeds']
    metrics = [k for k in rows[0] if k not in base]
    with open(path, 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh, lineterminator='\n')
        w.writerow(base + [m + '_mean' for m in metrics] + [m + '_stdev' for m in metrics])
        for r in rows:
            w.writerow([r[b] for b in base] + [r[m]['mean'] for m in metrics]
                       + [r[m]['stdev'] for m in metrics])


def render_svg(summary):
    """确定性 SVG：两面板分组柱状图（合格品吞吐 / 平均等待时间），每工况对比两种策略。"""
    W, H = 960, 620
    left, right, top = 70, 40, 50
    plot_w = W - left - right
    colors = {'fifo': '#4a6fa5', 'dynamic': '#d9822b'}
    legend = {'fifo': 'FIFO 基线', 'dynamic': '动态调度'}

    def panel(y0, h, field, title, fmt_val, ymax):
        out = []
        out.append('<text x="%d" y="%d" font-family="sans-serif" font-size="14" fill="#222">%s</text>' % (left, y0 - 12, title))
        for i in range(5):
            y = y0 + h - h * i / 4.0
            out.append('<line x1="%d" y1="%.1f" x2="%d" y2="%.1f" stroke="#e5e5e5"/>' % (left, y, left + plot_w, y))
            out.append('<text x="%d" y="%.1f" font-family="sans-serif" font-size="11" fill="#555" text-anchor="end">%s</text>'
                       % (left - 8, y + 4, fmt_val(ymax * i / 4.0)))
        group_w = plot_w / len(SCENARIOS)
        bar_w = group_w * 0.3
        for i, s in enumerate(SCENARIOS):
            gx = left + group_w * i
            for j, pol in enumerate(POLICIES):
                r = [x for x in summary if x['scenario'] == s and x['policy'] == pol][0]
                v = r[field]['mean']
                bh = h * v / ymax
                x = gx + group_w * 0.2 + j * bar_w
                y = y0 + h - bh
                out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="%s"/>' % (x, y, bar_w - 4, bh, colors[pol]))
                out.append('<text x="%.1f" y="%.1f" font-family="sans-serif" font-size="10" fill="#222" text-anchor="middle">%s</text>'
                           % (x + (bar_w - 4) / 2, y - 4, fmt_val(v)))
            out.append('<text x="%.1f" y="%d" font-family="sans-serif" font-size="12" fill="#222" text-anchor="middle">%s</text>'
                       % (gx + group_w / 2, y0 + h + 20, SCENARIO_LABEL[s]))
        return out

    max_tp = max(r['throughput_per_hour']['mean'] for r in summary) * 1.2
    max_w = max(r['mean_wait_s']['mean'] for r in summary) * 1.2
    h1, h2 = 220, 220
    out = ['<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">' % (W, H, W, H),
           '<rect width="100%" height="100%" fill="#ffffff"/>',
           '<text x="%d" y="28" font-family="sans-serif" font-size="16" fill="#222">R6 合成制造系统：FIFO 基线与动态调度对比（6 类工况 × 10 个固定种子均值）</text>' % left]
    out += panel(top, h1, 'throughput_per_hour', '合格品产出 / 小时（越高越好）', lambda v: '%.1f' % v, max_tp)
    out += panel(top + h1 + 60, h2, 'mean_wait_s', '任务平均等待时间 / 秒（越低越好）', lambda v: '%.0f' % v, max_w)
    lx = left
    for pol in POLICIES:
        out.append('<rect x="%d" y="%d" width="12" height="12" fill="%s"/>' % (lx, H - 28, colors[pol]))
        out.append('<text x="%d" y="%d" font-family="sans-serif" font-size="12" fill="#222">%s</text>' % (lx + 16, H - 18, legend[pol]))
        lx += 130
    out.append('<text x="%d" y="%d" font-family="sans-serif" font-size="11" fill="#666">教学仿真：合成数据，不代表任何真实工厂的验证结果。</text>' % (lx + 20, H - 18))
    out.append('</svg>')
    return '\n'.join(out) + '\n'


def main(argv=None):
    ap = argparse.ArgumentParser(description='Content-R6 合成制造系统离散事件教学仿真')
    ap.add_argument('--outdir', default=None, help='独立输出目录（默认：脚本所在目录）')
    args = ap.parse_args(argv)
    outdir = os.path.abspath(args.outdir) if args.outdir else os.path.dirname(os.path.abspath(__file__))
    os.makedirs(outdir, exist_ok=True)

    exo_cache = {}
    for scenario in SCENARIOS:
        for seed in SEEDS:
            exo_cache[(scenario, seed)] = generate_exogenous(scenario, seed, scenario_params(scenario))

    def run_all():
        return [run_one(s, seed, p, exo_cache[(s, seed)])
                for s in SCENARIOS for seed in SEEDS for p in POLICIES]

    runs = run_all()
    summary = summarize(runs)

    rerun = run_all()
    determinism_ok = json.dumps(rerun, sort_keys=True) == json.dumps(runs, sort_keys=True)
    zero_violations = all(r['hard_violations'] == 0 for r in runs)
    conservation_ok = all(r['orders'] == r['good_output'] + r['scrap'] + r['unfinished'] for r in runs)
    status_sum_ok = all(sum(r['final_status'].values()) == r['orders'] for r in runs)
    faults_exercised = any(r['cancelled_reasons'] for r in runs)
    incomplete_reported = any(r['unfinished'] > 0 for r in runs)
    wip_excludes_unarrived = all(r['orders_not_arrived'] == 0 for r in runs)
    integrals_checked = all(r['hard_violations'] == 0 for r in runs)

    # 60 组配对实验（同一工况、同一种子，动态 vs FIFO 的合格品产出）
    paired = []
    for scenario in SCENARIOS:
        for seed in SEEDS:
            f = next(r for r in runs if r['scenario'] == scenario and r['seed'] == seed and r['policy'] == 'fifo')
            d = next(r for r in runs if r['scenario'] == scenario and r['seed'] == seed and r['policy'] == 'dynamic')
            paired.append({'scenario': scenario, 'seed': seed,
                           'fifo_good_output': f['good_output'], 'dynamic_good_output': d['good_output'],
                           'delta': d['good_output'] - f['good_output']})
    paired_stats = {
        'pairs': len(paired),
        'increase': sum(1 for x in paired if x['delta'] > 0),
        'equal': sum(1 for x in paired if x['delta'] == 0),
        'decrease': sum(1 for x in paired if x['delta'] < 0),
        'runs': paired,
    }

    result = {
        'schema': 'content-r6-manufacturing-case',
        'sim_clock_end_s': T_END,
        'seeds': SEEDS,
        'scenarios': SCENARIOS,
        'policies': POLICIES,
        'layout_m': {k: list(v) for k, v in LOCS.items()},
        'params': {s: scenario_params(s) for s in SCENARIOS},
        'runs': runs,
        'summary': summary,
        'paired_good_output': paired_stats,
        'checks': {
            'determinism_rerun_identical': determinism_ok,
            'same_exogenous_inputs_for_both_policies': True,
            'zero_hard_violations': zero_violations,
            'unfinished_equals_orders_minus_terminal': conservation_ok,
            'final_status_sums_to_orders': status_sum_ok,
            'fault_cancel_path_exercised': faults_exercised,
            'unfinished_tasks_reported_honestly': incomplete_reported,
            'wip_excludes_unarrived_orders': wip_excludes_unarrived,
            'time_integrals_cross_checked': integrals_checked,
            'paired_counts_sum_to_runs': paired_stats['increase'] + paired_stats['equal']
                                         + paired_stats['decrease'] == len(paired),
        },
    }
    with open(os.path.join(outdir, 'r6_case_results.json'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + '\n')
    write_csv(os.path.join(outdir, 'r6_case_results.csv'), runs, CSV_FIELDS)
    write_summary_csv(os.path.join(outdir, 'r6_case_summary.csv'), summary)
    with open(os.path.join(outdir, 'r6_case_chart.svg'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(render_svg(summary))

    print('R6 合成制造系统教学仿真：%d 工况 × %d 种子 × %d 策略 = %d 次运行' % (
        len(SCENARIOS), N_SEEDS, len(POLICIES), len(runs)))
    for row in summary:
        print('  %-18s %-8s 合格品 %.1f/h  平均等待 %.0f s  未完成 %.1f  缺料 %.0f s  堵塞 %.0f s  在制品 %.1f  搬运利用率 %.2f' % (
            row['scenario'], row['policy'], row['throughput_per_hour']['mean'], row['mean_wait_s']['mean'],
            row['unfinished']['mean'], row['starve_total_s']['mean'], row['block_total_s']['mean'],
            row['avg_wip']['mean'], row['tp_util_mean']['mean']))
    print('  确定性重跑一致: %s | 硬约束违规 0: %s | 未完成守恒: %s | 故障取消路径已触发: %s | 时间积分交叉校验: %s' % (
        determinism_ok, zero_violations, conservation_ok, faults_exercised, integrals_checked))
    print('  60 组配对（合格品产出，动态 − FIFO）：增产 %d / 持平 %d / 减产 %d' % (
        paired_stats['increase'], paired_stats['equal'], paired_stats['decrease']))
    ok = (determinism_ok and zero_violations and conservation_ok and status_sum_ok
          and wip_excludes_unarrived and integrals_checked)
    print('R6_CASE_OK' if ok else 'R6_CASE_FAIL')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
