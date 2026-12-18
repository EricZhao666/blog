#!/usr/bin/env python3
"""Content-R9 reproducible synthetic multi-equipment production logistics scheduling case.

Pure standard-library Python. All data are SYNTHETIC discrete-event simulations
generated from fixed seeds; nothing here uses real factory data, enterprise
parameters, or proprietary scheduling rules.

Physical system:
  - 4 heterogeneous production machines (M0..M3) with finite carrier buffers
  - 2 transport vehicles (V0, V1) with finite payload capacity
  - 1 shared warehouse AS/RS stacker (mutually exclusive retrieval & store/refill)
  - Finite conserved pool of physical material carriers (full <-> in_use <-> empty)
  - Dynamic material consumption, machine breakdowns, travel time volatility,
    stacker degradation, vehicle short outages, and demand shifts

Four compared strategies (identical simulator, initial state, exogenous traces, and metrics):
  A. FIFO baseline
  B. Shortest estimated stockout time priority
  C. Dynamic composite priority (stockout risk + buffer/pool blocking + travel + stacker queue + wait)
  D. Rolling-horizon branch-and-bound constraint optimization (with frozen in-flight tasks,
     explicit time budget, OPTIMAL/FEASIBLE/TIMEOUT/INFEASIBLE status, and Strategy C safety fallback)

Authoritative specs & outputs:
  docs/content/robotics-r9/case/metrics_spec.json
  docs/content/robotics-r9/case/r9_scheduling_results.json
"""
from __future__ import annotations

import argparse
import heapq
import json
import math
import os
import random
import statistics
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

SEEDS = (101, 202, 303, 404, 505)
STRATEGIES = ("A", "B", "C", "D")
SCENARIOS = (
    "S1_normal",
    "S2_high_load",
    "S3_travel_volatility",
    "S4_stacker_degraded",
    "S5_vehicle_outage",
    "S6_demand_shift",
    "S7_tight_resources",
)

NUM_MACHINES = 4
NUM_VEHICLES = 2
CARRIER_UNITS = 4
LOAD_UNLOAD_SEC = 6.0
DEFAULT_WARMUP_SEC = 3600.0
DEFAULT_END_SEC = 32400.0  # 1h warmup + 8h effective window = 9h total
MACHINE_BASE_PROC = (26.0, 30.0, 34.0, 38.0)

# Locations: 0 = WH, 1..4 = M0..M3
LOC_WH = 0
BASE_DIST = (
    (0.0, 16.0, 22.0, 28.0, 34.0),
    (16.0, 0.0, 10.0, 16.0, 22.0),
    (22.0, 10.0, 0.0, 10.0, 16.0),
    (28.0, 16.0, 10.0, 0.0, 10.0),
    (34.0, 22.0, 16.0, 10.0, 0.0),
)

# Deterministic same-timestamp event priority (smaller = processed first)
PRIO_WARMUP_END = 0
PRIO_MACHINE_REPAIR = 1
PRIO_MACHINE_BREAKDOWN = 2
PRIO_JOB_COMPLETE = 3
PRIO_STACKER_COMPLETE = 4
PRIO_VEHICLE_ARRIVE = 5
PRIO_DEMAND_EVENT = 6
PRIO_VEHICLE_RECOVER = 7
PRIO_VEHICLE_OUTAGE = 8
PRIO_DISPATCH = 9
PRIO_SIM_END = 10


def safe_div(num: float, den: float) -> Optional[float]:
    if den <= 0.0:
        return None
    return num / den


def mean_opt(vals: List[Optional[float]]) -> Optional[float]:
    valid = [v for v in vals if v is not None]
    if not valid:
        return None
    return sum(valid) / len(valid)


def std_opt(vals: List[Optional[float]]) -> Optional[float]:
    valid = [v for v in vals if v is not None]
    if len(valid) < 2:
        return 0.0 if len(valid) == 1 else None
    m = sum(valid) / len(valid)
    return math.sqrt(sum((v - m) ** 2 for v in valid) / (len(valid) - 1))


def percentile(vals: List[float], p: float) -> Optional[float]:
    if not vals:
        return None
    s = sorted(vals)
    k = (len(s) - 1) * p / 100.0
    lo = int(math.floor(k))
    hi = int(math.ceil(k))
    if lo == hi:
        return s[lo]
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


@dataclass
class ScenarioConfig:
    name: str
    num_carriers: int = 10
    buffer_cap: int = 3
    vehicle_payload: int = 1
    stacker_cycle_sec: float = 16.0
    demand_interval_sec: Tuple[float, float, float, float] = (30.0, 34.0, 38.0, 42.0)
    demand_shift_intervals_sec: Optional[Tuple[float, float, float, float]] = None
    demand_shift_time_sec: float = 16200.0
    travel_mult_buckets: Optional[List[float]] = None
    machine_breakdown_rate: float = 1.0 / 5400.0
    machine_mttr_sec: float = 420.0
    vehicle_outages: Tuple[Tuple[Tuple[float, float], ...], ...] = ((), ())
    warmup_sec: float = DEFAULT_WARMUP_SEC
    end_sec: float = DEFAULT_END_SEC
    solver_time_limit_ms: float = 4.0


def build_scenario_config(name: str) -> ScenarioConfig:
    if name == "S1_normal":
        return ScenarioConfig(name=name)
    if name == "S2_high_load":
        return ScenarioConfig(
            name=name,
            num_carriers=10,
            buffer_cap=3,
            stacker_cycle_sec=17.0,
            demand_interval_sec=(26.0, 30.0, 34.0, 38.0),
        )
    if name == "S3_travel_volatility":
        return ScenarioConfig(
            name=name,
            num_carriers=10,
            buffer_cap=3,
            demand_interval_sec=(28.0, 32.0, 36.0, 40.0),
        )
    if name == "S4_stacker_degraded":
        return ScenarioConfig(
            name=name,
            num_carriers=10,
            buffer_cap=3,
            stacker_cycle_sec=34.0,
            demand_interval_sec=(28.0, 32.0, 36.0, 40.0),
        )
    if name == "S5_vehicle_outage":
        return ScenarioConfig(
            name=name,
            num_carriers=10,
            buffer_cap=3,
            demand_interval_sec=(29.0, 33.0, 37.0, 41.0),
            vehicle_outages=(
                (),
                ((7200.0, 9000.0), (19800.0, 21600.0)),
            ),
        )
    if name == "S6_demand_shift":
        return ScenarioConfig(
            name=name,
            num_carriers=10,
            buffer_cap=3,
            demand_interval_sec=(26.0, 28.0, 48.0, 52.0),
            demand_shift_intervals_sec=(50.0, 48.0, 26.0, 28.0),
            demand_shift_time_sec=16200.0,
        )
    if name == "S7_tight_resources":
        return ScenarioConfig(
            name=name,
            num_carriers=6,
            buffer_cap=2,
            stacker_cycle_sec=18.0,
            demand_interval_sec=(28.0, 32.0, 36.0, 40.0),
        )
    raise ValueError(f"Unknown scenario: {name}")


@dataclass
class ExogenousTrace:
    scenario: str
    seed: int
    job_proc_times: List[List[float]]
    order_arrivals: List[List[float]]
    machine_breakdowns: List[List[Tuple[float, float]]]
    vehicle_outages: List[List[Tuple[float, float]]]
    travel_bucket_mults: List[float]
    travel_bucket_sec: float = 300.0


def generate_exogenous_trace(cfg: ScenarioConfig, seed: int) -> ExogenousTrace:
    rng = random.Random(seed)
    job_proc_times: List[List[float]] = []
    for m in range(NUM_MACHINES):
        base = MACHINE_BASE_PROC[m]
        times = [max(10.0, base * rng.lognormvariate(0.0, 0.08)) for _ in range(2000)]
        job_proc_times.append(times)

    order_arrivals: List[List[float]] = []
    for m in range(NUM_MACHINES):
        arrs: List[float] = []
        t = 0.0
        while t < cfg.end_sec:
            if cfg.demand_shift_intervals_sec is not None and t >= cfg.demand_shift_time_sec:
                mean_iv = cfg.demand_shift_intervals_sec[m]
            else:
                mean_iv = cfg.demand_interval_sec[m]
            iv = max(8.0, mean_iv * rng.uniform(0.8, 1.2))
            t += iv
            if t < cfg.end_sec:
                arrs.append(t)
        order_arrivals.append(arrs)

    machine_breakdowns: List[List[Tuple[float, float]]] = []
    for m in range(NUM_MACHINES):
        wins: List[Tuple[float, float]] = []
        if cfg.machine_breakdown_rate > 0.0:
            t = 1200.0
            while t < cfg.end_sec - 600.0:
                gap = rng.expovariate(cfg.machine_breakdown_rate)
                t += gap
                if t >= cfg.end_sec - 600.0:
                    break
                dur = max(120.0, cfg.machine_mttr_sec * rng.lognormvariate(0.0, 0.25))
                end_t = min(cfg.end_sec - 60.0, t + dur)
                if end_t > t + 30.0:
                    wins.append((t, end_t))
                t = end_t + 900.0
        machine_breakdowns.append(wins)

    # Time-bucketed travel time multiplier so different dispatch schedules share exact congestion
    n_buckets = int(math.ceil(cfg.end_sec / 300.0)) + 2
    if cfg.name == "S3_travel_volatility":
        mults = [rng.choice([0.75, 0.90, 1.0, 1.4, 1.8, 2.2]) for _ in range(n_buckets)]
    else:
        mults = [rng.uniform(0.92, 1.08) for _ in range(n_buckets)]

    v_outages = [list(cfg.vehicle_outages[v]) for v in range(NUM_VEHICLES)]
    return ExogenousTrace(
        scenario=cfg.name,
        seed=seed,
        job_proc_times=job_proc_times,
        order_arrivals=order_arrivals,
        machine_breakdowns=machine_breakdowns,
        vehicle_outages=v_outages,
        travel_bucket_mults=mults,
    )


@dataclass
class Carrier:
    cid: int
    state: str  # WH_FULL, WH_EMPTY, IN_TRANSIT_FULL, IN_TRANSIT_EMPTY, AT_MACHINE_FULL, AT_MACHINE_EMPTY, AT_STACKER_REFILL, AT_STACKER_RETRIEVE
    units: int
    location: int  # 0=WH, 1..4=M0..M3, -1=vehicle/stacker
    assigned_task_id: Optional[int] = None


@dataclass
class TransportTask:
    tid: int
    kind: str  # FULL_TO_MACHINE | EMPTY_FROM_MACHINE
    machine_id: int
    created_at: float
    payload: int = 1
    carrier_id: Optional[int] = None
    status: str = "PENDING"  # PENDING, IN_PROGRESS, COMPLETED, CANCELLED
    frozen: bool = False
    assigned_vehicle: Optional[int] = None
    assigned_at: Optional[float] = None
    service_start_at: Optional[float] = None
    completed_at: Optional[float] = None
    in_window_cohort: bool = False


@dataclass
class Vehicle:
    vid: int
    max_payload: int = 1
    pos: int = LOC_WH
    state: str = "IDLE"  # IDLE, BUSY, OUTAGE
    down: bool = False
    task_id: Optional[int] = None
    busy_since: Optional[float] = None
    busy_until: float = 0.0
    free_pos: int = LOC_WH
    leg_phase: str = ""  # DEADHEAD, WAIT_STACKER, LOADED_TRAVEL, UNLOAD


@dataclass
class Machine:
    mid: int
    buffer_cap: int
    up: bool = True
    processing: bool = False
    paused_job_rem: float = 0.0
    active_job_id: Optional[int] = None
    active_job_token: int = 0
    demand_backlog: int = 0
    carrier_ids: List[int] = field(default_factory=list)
    reserved_inbound: int = 0
    job_seq: int = 0
    last_starve_check_t: float = 0.0


class SchedulingSimulator:
    """Discrete-event simulator with exact physical invariants and strategy hooks."""

    def __init__(
        self,
        cfg: ScenarioConfig,
        trace: ExogenousTrace,
        strategy: str,
        init_full_per_machine: int = 1,
        init_wh_empty: int = 0,
        init_demand_backlog: int = 1,
        dispatch_interval_sec: float = 10.0,
        allow_auto_requests: bool = True,
    ) -> None:
        self.cfg = cfg
        self.trace = trace
        self.strategy = strategy
        self.allow_auto_requests = allow_auto_requests
        self.dispatch_interval_sec = dispatch_interval_sec

        self.now: float = 0.0
        self.eq: List[Tuple[float, int, int, str, Dict[str, Any]]] = []
        self._seq: int = 0
        self._next_tid: int = 1
        self._next_job_id: int = 1

        # Carriers
        self.carriers: Dict[int, Carrier] = {}
        self.wh_full_ids: List[int] = []
        self.wh_empty_ids: List[int] = []

        # Machines
        self.machines: List[Machine] = [
            Machine(mid=m, buffer_cap=cfg.buffer_cap, demand_backlog=init_demand_backlog)
            for m in range(NUM_MACHINES)
        ]

        cid = 0
        for m in range(NUM_MACHINES):
            for _ in range(init_full_per_machine):
                if cid >= cfg.num_carriers:
                    break
                c = Carrier(cid=cid, state="AT_MACHINE_FULL", units=CARRIER_UNITS, location=m + 1)
                self.carriers[cid] = c
                self.machines[m].carrier_ids.append(cid)
                cid += 1

        # Remaining carriers go to warehouse (empty first if requested, else full)
        remaining = cfg.num_carriers - cid
        n_empty = min(init_wh_empty, remaining)
        for _ in range(n_empty):
            c = Carrier(cid=cid, state="WH_EMPTY", units=0, location=LOC_WH)
            self.carriers[cid] = c
            self.wh_empty_ids.append(cid)
            cid += 1
        while cid < cfg.num_carriers:
            c = Carrier(cid=cid, state="WH_FULL", units=CARRIER_UNITS, location=LOC_WH)
            self.carriers[cid] = c
            self.wh_full_ids.append(cid)
            cid += 1

        # Vehicles
        self.vehicles: List[Vehicle] = [
            Vehicle(vid=v, max_payload=cfg.vehicle_payload) for v in range(NUM_VEHICLES)
        ]

        # Shared stacker
        self.stacker_busy: bool = False
        self.stacker_busy_until: float = 0.0
        self.stacker_queue: List[Dict[str, Any]] = []
        self.stacker_current_op: Optional[Dict[str, Any]] = None

        # Tasks
        self.tasks: Dict[int, TransportTask] = {}
        self.settled_job_ids: set[int] = set()
        self.started_job_ids: set[int] = set()
        self.completed_jobs_in_window: int = 0
        self.warmup_done: bool = (cfg.warmup_sec <= 0.0)

        # Window metrics accumulators (reset at T_WARMUP)
        self.last_stat_t: float = 0.0
        self.starvation_time_sec: float = 0.0
        self.breakdown_time_sec: float = 0.0
        self.vehicle_busy_time_sec: float = 0.0
        self.vehicle_deadhead_time_sec: float = 0.0
        self.vehicle_total_travel_time_sec: float = 0.0
        self.stacker_busy_time_sec: float = 0.0
        self.area_machine_carriers: float = 0.0
        self.peak_machine_carriers: int = 0
        self.area_wh_full: float = 0.0
        self.peak_wh_full: int = 0
        self.completed_full_tasks_window: int = 0
        self.completed_empty_tasks_window: int = 0

        # Scheduler & optimizer telemetry (only counted inside effective window)
        self.scheduler_times_ms: List[float] = []
        self.optimizer_calls: int = 0
        self.optimizer_optimal: int = 0
        self.optimizer_feasible: int = 0
        self.optimizer_timeouts: int = 0
        self.optimizer_infeasible: int = 0
        self.optimizer_fallbacks: int = 0

        self.violations: List[str] = []

    def push_event(self, t: float, prio: int, kind: str, payload: Optional[Dict[str, Any]] = None) -> None:
        self._seq += 1
        heapq.heappush(self.eq, (float(t), int(prio), self._seq, kind, payload or {}))

    def travel_time(self, loc_a: int, loc_b: int, t: float) -> float:
        base = BASE_DIST[loc_a][loc_b]
        if base <= 0.0:
            return 0.0
        idx = min(len(self.trace.travel_bucket_mults) - 1, max(0, int(t // self.trace.travel_bucket_sec)))
        return base * self.trace.travel_bucket_mults[idx]

    def machine_units(self, mid: int) -> int:
        return sum(self.carriers[cid].units for cid in self.machines[mid].carrier_ids)

    def machine_occupied_slots(self, mid: int) -> int:
        m = self.machines[mid]
        return len(m.carrier_ids) + m.reserved_inbound

    def _record_time_integrals(self, new_t: float) -> None:
        dt = new_t - self.last_stat_t
        if dt < -1e-9:
            self.violations.append(f"time_backward:{new_t}<{self.last_stat_t}")
            return
        if dt <= 0.0 or not self.warmup_done:
            self.last_stat_t = new_t
            return

        # Machine breakdown vs starvation
        for m in self.machines:
            if not m.up:
                self.breakdown_time_sec += dt
            elif not m.processing and m.demand_backlog > 0 and self.machine_units(m.mid) == 0:
                self.starvation_time_sec += dt

        # Vehicle busy & travel breakdown
        for v in self.vehicles:
            if v.state == "BUSY":
                self.vehicle_busy_time_sec += dt
                if v.leg_phase == "DEADHEAD":
                    self.vehicle_deadhead_time_sec += dt
                    self.vehicle_total_travel_time_sec += dt
                elif v.leg_phase == "LOADED_TRAVEL":
                    self.vehicle_total_travel_time_sec += dt

        # Stacker busy
        if self.stacker_busy:
            self.stacker_busy_time_sec += dt

        # Inventory integrals
        mach_carriers = sum(len(m.carrier_ids) for m in self.machines)
        wh_full = len(self.wh_full_ids)
        self.area_machine_carriers += mach_carriers * dt
        self.area_wh_full += wh_full * dt
        if mach_carriers > self.peak_machine_carriers:
            self.peak_machine_carriers = mach_carriers
        if wh_full > self.peak_wh_full:
            self.peak_wh_full = wh_full

        self.last_stat_t = new_t

    def check_invariants(self) -> None:
        # 1. Carrier conservation
        if len(self.carriers) != self.cfg.num_carriers:
            self.violations.append(f"carrier_count_mismatch:{len(self.carriers)}!={self.cfg.num_carriers}")
        seen_cids = set()
        for cid in self.wh_full_ids:
            seen_cids.add(cid)
        for cid in self.wh_empty_ids:
            if cid in seen_cids:
                self.violations.append(f"duplicate_carrier:{cid}")
            seen_cids.add(cid)
        for m in self.machines:
            for cid in m.carrier_ids:
                if cid in seen_cids:
                    self.violations.append(f"duplicate_carrier:{cid}")
                seen_cids.add(cid)
            if len(m.carrier_ids) > m.buffer_cap:
                self.violations.append(f"buffer_overflow:M{m.mid}:{len(m.carrier_ids)}>{m.buffer_cap}")
            if len(m.carrier_ids) + m.reserved_inbound > m.buffer_cap:
                self.violations.append(f"buffer_reservation_overflow:M{m.mid}")
        for c in self.carriers.values():
            if c.units < 0:
                self.violations.append(f"negative_units:C{c.cid}:{c.units}")
            if c.state in ("IN_TRANSIT_FULL", "IN_TRANSIT_EMPTY", "AT_STACKER_REFILL", "AT_STACKER_RETRIEVE"):
                if c.cid in seen_cids:
                    self.violations.append(f"duplicate_carrier_active:{c.cid}")
                seen_cids.add(c.cid)
        if len(seen_cids) != self.cfg.num_carriers:
            self.violations.append(f"carrier_conservation_broken:{len(seen_cids)}!={self.cfg.num_carriers}")

    def create_task(self, kind: str, machine_id: int, carrier_id: Optional[int] = None, payload: int = 1) -> TransportTask:
        tid = self._next_tid
        self._next_tid += 1
        t = TransportTask(
            tid=tid,
            kind=kind,
            machine_id=machine_id,
            created_at=self.now,
            payload=payload,
            carrier_id=carrier_id,
            in_window_cohort=self.warmup_done,
        )
        self.tasks[tid] = t
        return t

    def _maybe_generate_requests(self) -> None:
        if not self.allow_auto_requests:
            return
        for m in self.machines:
            # Generate EMPTY_FROM_MACHINE for any empty carrier at machine without a task
            for cid in m.carrier_ids:
                c = self.carriers[cid]
                if c.state == "AT_MACHINE_EMPTY" and c.assigned_task_id is None:
                    tk = self.create_task("EMPTY_FROM_MACHINE", m.mid, carrier_id=cid)
                    c.assigned_task_id = tk.tid

            # Generate at most 1 pending FULL_TO_MACHINE if machine needs replenishment and buffer has room
            has_pending_full = any(
                t.status == "PENDING" and t.kind == "FULL_TO_MACHINE" and t.machine_id == m.mid
                for t in self.tasks.values()
            )
            if not has_pending_full and m.demand_backlog > 0:
                if self.machine_occupied_slots(m.mid) < m.buffer_cap and self.machine_units(m.mid) <= CARRIER_UNITS:
                    self.create_task("FULL_TO_MACHINE", m.mid)

    def is_task_feasible_for_vehicle(self, v: Vehicle, tk: TransportTask) -> Tuple[bool, str]:
        if v.state != "IDLE" or v.down:
            return False, "vehicle_unavailable"
        if tk.status != "PENDING":
            return False, "task_not_pending"
        if tk.payload > v.max_payload:
            return False, "payload_exceeded"
        if tk.kind == "FULL_TO_MACHINE":
            if self.machine_occupied_slots(tk.machine_id) >= self.machines[tk.machine_id].buffer_cap:
                return False, "buffer_full"
            if not self.wh_full_ids:
                return False, "no_wh_full_carrier"
        elif tk.kind == "EMPTY_FROM_MACHINE":
            if tk.carrier_id is None or tk.carrier_id not in self.machines[tk.machine_id].carrier_ids:
                return False, "empty_carrier_missing"
        else:
            return False, "unknown_task_kind"
        return True, "ok"

    def assign_vehicle_task(self, vid: int, tid: int) -> Tuple[bool, str]:
        v = self.vehicles[vid]
        tk = self.tasks.get(tid)
        if tk is None:
            return False, "missing_task"
        ok, reason = self.is_task_feasible_for_vehicle(v, tk)
        if not ok:
            return False, reason

        # Reserve physical resources immediately so no duplicate or over-capacity assignment occurs
        tk.status = "IN_PROGRESS"
        tk.frozen = True
        tk.assigned_vehicle = vid
        tk.assigned_at = self.now
        v.state = "BUSY"
        v.task_id = tid
        v.busy_since = self.now

        if tk.kind == "FULL_TO_MACHINE":
            cid = self.wh_full_ids.pop(0)
            c = self.carriers[cid]
            c.state = "AT_STACKER_RETRIEVE"
            c.location = -1
            c.assigned_task_id = tid
            tk.carrier_id = cid
            self.machines[tk.machine_id].reserved_inbound += 1

            # Vehicle deadheads to WH first (if not at WH), then requests stacker retrieve
            d_time = self.travel_time(v.pos, LOC_WH, self.now)
            v.free_pos = tk.machine_id + 1
            if d_time > 0.0:
                v.leg_phase = "DEADHEAD"
                self.push_event(self.now + d_time, PRIO_VEHICLE_ARRIVE, "V_ARRIVE_WH_PICKUP", {"vid": vid, "tid": tid})
            else:
                v.leg_phase = "WAIT_STACKER"
                self._request_stacker({"op": "RETRIEVE_FULL", "vid": vid, "tid": tid, "cid": cid})
        else:
            # EMPTY_FROM_MACHINE: vehicle deadheads to machine, loads empty carrier, travels to WH
            dest_loc = tk.machine_id + 1
            d_time = self.travel_time(v.pos, dest_loc, self.now)
            v.free_pos = LOC_WH
            if d_time > 0.0:
                v.leg_phase = "DEADHEAD"
                self.push_event(self.now + d_time, PRIO_VEHICLE_ARRIVE, "V_ARRIVE_M_PICKUP", {"vid": vid, "tid": tid})
            else:
                self._start_empty_pickup_at_machine(v, tk)
        return True, "assigned"

    def _start_empty_pickup_at_machine(self, v: Vehicle, tk: TransportTask) -> None:
        m = self.machines[tk.machine_id]
        cid = tk.carrier_id
        assert cid is not None and cid in m.carrier_ids
        m.carrier_ids.remove(cid)
        c = self.carriers[cid]
        c.state = "IN_TRANSIT_EMPTY"
        c.location = -1
        tk.service_start_at = self.now
        v.pos = tk.machine_id + 1
        v.leg_phase = "LOADED_TRAVEL"
        t_trip = LOAD_UNLOAD_SEC + self.travel_time(tk.machine_id + 1, LOC_WH, self.now)
        self.push_event(self.now + t_trip, PRIO_VEHICLE_ARRIVE, "V_ARRIVE_WH_DROPOFF", {"vid": v.vid, "tid": tk.tid})

    def _request_stacker(self, req: Dict[str, Any]) -> None:
        if not self.stacker_busy:
            self._start_stacker_op(req)
        else:
            self.stacker_queue.append(req)

    def _start_stacker_op(self, req: Dict[str, Any]) -> None:
        self.stacker_busy = True
        self.stacker_current_op = req
        dur = self.cfg.stacker_cycle_sec
        self.stacker_busy_until = self.now + dur
        self.push_event(self.now + dur, PRIO_STACKER_COMPLETE, "STACKER_COMPLETE", dict(req))

    def _estimate_stockout_eta(self, mid: int) -> float:
        m = self.machines[mid]
        units = self.machine_units(mid)
        rate = 1.0 / MACHINE_BASE_PROC[mid]
        if m.processing:
            units_eff = float(units) + 0.5
        else:
            units_eff = float(units)
        eta = units_eff / rate
        if not m.up:
            eta += 120.0
        return eta

    def _score_dynamic_c(self, v: Vehicle, tk: TransportTask) -> float:
        wait = max(0.0, self.now - tk.created_at)
        if tk.kind == "FULL_TO_MACHINE":
            eta = self._estimate_stockout_eta(tk.machine_id)
            urgency = 120.0 / max(8.0, eta)
            deadhead = self.travel_time(v.pos, LOC_WH, self.now)
            loaded = self.travel_time(LOC_WH, tk.machine_id + 1, self.now)
            stacker_q = len(self.stacker_queue) * self.cfg.stacker_cycle_sec
            return urgency + 0.015 * wait - 0.025 * (deadhead + 0.5 * loaded) - 0.02 * stacker_q
        else:
            m = self.machines[tk.machine_id]
            blocked = 1.0 if self.machine_occupied_slots(m.mid) >= m.buffer_cap else 0.0
            low_pool = 1.0 if len(self.wh_full_ids) <= 1 else 0.0
            deadhead = self.travel_time(v.pos, tk.machine_id + 1, self.now)
            return 1.2 + 3.5 * blocked + 4.0 * low_pool + 0.015 * wait - 0.025 * deadhead

    def _select_dispatch_action(self) -> List[Tuple[int, int]]:
        idle_vs = [v for v in self.vehicles if v.state == "IDLE" and not v.down]
        if not idle_vs:
            return []
        pending = [t for t in self.tasks.values() if t.status == "PENDING"]
        if not pending:
            return []

        if self.strategy == "A":
            # Pure FIFO
            ordered_tasks = sorted(pending, key=lambda t: (t.created_at, t.tid))
            actions = []
            used_v = set()
            for tk in ordered_tasks:
                for v in idle_vs:
                    if v.vid in used_v:
                        continue
                    ok, _ = self.is_task_feasible_for_vehicle(v, tk)
                    if ok:
                        actions.append((v.vid, tk.tid))
                        used_v.add(v.vid)
                        break
            return actions

        if self.strategy == "B":
            # Shortest estimated stockout time priority
            def b_key(tk: TransportTask) -> Tuple[float, float, int]:
                if tk.kind == "FULL_TO_MACHINE":
                    return (self._estimate_stockout_eta(tk.machine_id), tk.created_at, tk.tid)
                # Empty returns get moderate urgency, higher only if buffer is full or wh_full == 0
                m = self.machines[tk.machine_id]
                if len(self.wh_full_ids) == 0 or self.machine_occupied_slots(m.mid) >= m.buffer_cap:
                    return (15.0, tk.created_at, tk.tid)
                return (140.0, tk.created_at, tk.tid)

            ordered = sorted(pending, key=b_key)
            actions = []
            used_v = set()
            for tk in ordered:
                best_v = None
                best_dist = 1e18
                for v in idle_vs:
                    if v.vid in used_v:
                        continue
                    ok, _ = self.is_task_feasible_for_vehicle(v, tk)
                    if ok:
                        origin = LOC_WH if tk.kind == "FULL_TO_MACHINE" else tk.machine_id + 1
                        d = self.travel_time(v.pos, origin, self.now)
                        if d < best_dist:
                            best_dist = d
                            best_v = v
                if best_v is not None:
                    actions.append((best_v.vid, tk.tid))
                    used_v.add(best_v.vid)
            return actions

        if self.strategy == "C":
            return self._greedy_c_actions(idle_vs, pending)

        if self.strategy == "D":
            return self._rolling_horizon_opt(idle_vs, pending)

        raise ValueError(f"Unknown strategy: {self.strategy}")

    def _greedy_c_actions(self, idle_vs: List[Vehicle], pending: List[TransportTask]) -> List[Tuple[int, int]]:
        actions: List[Tuple[int, int]] = []
        used_v = set()
        used_t = set()
        while True:
            best_pair = None
            best_score = -1e18
            for v in idle_vs:
                if v.vid in used_v:
                    continue
                for tk in pending:
                    if tk.tid in used_t:
                        continue
                    ok, _ = self.is_task_feasible_for_vehicle(v, tk)
                    if not ok:
                        continue
                    sc = self._score_dynamic_c(v, tk)
                    if sc > best_score:
                        best_score = sc
                        best_pair = (v.vid, tk.tid)
            if best_pair is None:
                break
            actions.append(best_pair)
            used_v.add(best_pair[0])
            used_t.add(best_pair[1])
        return actions

    def _rolling_horizon_opt(self, idle_vs: List[Vehicle], pending: List[TransportTask]) -> List[Tuple[int, int]]:
        """Rolling-horizon branch-and-bound constraint optimizer over feasible/sequenced tasks.

        Models:
          - Frozen already-started vehicle & stacker intervals (never cancelled)
          - Disjunctive shared stacker queue timing
          - Warehouse full-carrier conservation (empty return unlocks full dispatch)
          - Machine buffer capacity & predicted starvation cost
          - Strict wall-clock budget -> status OPTIMAL / FEASIBLE / TIMEOUT -> fallback to C
        """
        t_start = time.perf_counter()
        limit_s = self.cfg.solver_time_limit_ms / 1000.0
        if self.warmup_done:
            self.optimizer_calls += 1

        # Candidate pool: top 7 urgent pending tasks
        cand = sorted(
            pending,
            key=lambda tk: (-self._score_dynamic_c(idle_vs[0], tk), tk.tid),
        )[:7]

        # Initial frozen state for vehicles and stacker
        v_avail = [self.now if (v.state == "IDLE" and not v.down) else (v.busy_until if v.state == "BUSY" else self.now + 9999.0) for v in self.vehicles]
        v_pos = [v.pos if v.state == "IDLE" else v.free_pos for v in self.vehicles]
        stacker_free = self.stacker_busy_until if self.stacker_busy else self.now
        wh_full_cnt = len(self.wh_full_ids)
        mach_occ = [self.machine_occupied_slots(m.mid) for m in self.machines]
        mach_stockout = [self.now + self._estimate_stockout_eta(m.mid) for m in self.machines]

        # Pre-check if any immediate assignment is even feasible
        any_imm = any(self.is_task_feasible_for_vehicle(v, tk)[0] for v in idle_vs for tk in cand)
        if not any_imm:
            if self.warmup_done:
                self.optimizer_infeasible += 1
                self.optimizer_fallbacks += 1
            return self._greedy_c_actions(idle_vs, pending)

        best_cost = 1e18
        best_first_actions: Optional[List[Tuple[int, int]]] = None
        timed_out = False
        nodes_visited = 0
        max_depth = min(len(cand), 4)

        def dfs(
            depth: int,
            cost_so_far: float,
            used_mask: int,
            va: List[float],
            vp: List[int],
            sf: float,
            whf: int,
            m_occ: List[int],
            m_so: List[float],
            first_acts: List[Tuple[int, int]],
            idle_assigned_mask: int,
        ) -> None:
            nonlocal best_cost, best_first_actions, timed_out, nodes_visited
            nodes_visited += 1
            if (nodes_visited & 15) == 0 and (time.perf_counter() - t_start) > limit_s:
                timed_out = True
                return
            if cost_so_far >= best_cost:
                return
            if depth == max_depth or used_mask == (1 << len(cand)) - 1:
                if first_acts:
                    best_cost = cost_so_far
                    best_first_actions = list(first_acts)
                return

            # Also allow ending lookahead once at least all currently idle vehicles have an assignment
            if first_acts and idle_assigned_mask == sum(1 << v.vid for v in idle_vs):
                # Add remaining unserved urgency lower bound
                rem_pen = 0.0
                for idx, tk in enumerate(cand):
                    if not (used_mask & (1 << idx)):
                        if tk.kind == "FULL_TO_MACHINE":
                            rem_pen += max(0.0, (self.now + 40.0) - m_so[tk.machine_id]) * 1.2 + 12.0
                        else:
                            rem_pen += 6.0
                tot = cost_so_far + rem_pen
                if tot < best_cost:
                    best_cost = tot
                    best_first_actions = list(first_acts)

            # Branch on next (vehicle, task) assignment
            progressed = False
            for idx, tk in enumerate(cand):
                if used_mask & (1 << idx):
                    continue
                for vid in range(NUM_VEHICLES):
                    if va[vid] >= self.now + 600.0:
                        continue
                    # First assignment for a currently idle vehicle must satisfy exact immediate feasibility if assigned now
                    is_imm_idle = (self.vehicles[vid].state == "IDLE" and not self.vehicles[vid].down and not (idle_assigned_mask & (1 << vid)))
                    if tk.kind == "FULL_TO_MACHINE":
                        if whf <= 0 or m_occ[tk.machine_id] >= self.machines[tk.machine_id].buffer_cap:
                            continue
                        dead = self.travel_time(vp[vid], LOC_WH, va[vid])
                        arr_wh = va[vid] + dead
                        st_start = max(arr_wh, sf)
                        st_end = st_start + self.cfg.stacker_cycle_sec
                        loaded = self.travel_time(LOC_WH, tk.machine_id + 1, st_end)
                        arr_m = st_end + loaded + LOAD_UNLOAD_SEC
                        starve_pen = max(0.0, arr_m - m_so[tk.machine_id]) * 2.5
                        step_cost = starve_pen + 0.35 * dead + 0.15 * (st_start - arr_wh) + 0.1 * (arr_m - tk.created_at)

                        n_va = list(va); n_va[vid] = arr_m
                        n_vp = list(vp); n_vp[vid] = tk.machine_id + 1
                        n_mocc = list(m_occ); n_mocc[tk.machine_id] += 1
                        n_mso = list(m_so); n_mso[tk.machine_id] = max(m_so[tk.machine_id], arr_m) + CARRIER_UNITS * MACHINE_BASE_PROC[tk.machine_id]
                        n_first = list(first_acts)
                        n_idle_mask = idle_assigned_mask
                        if is_imm_idle and len(first_acts) < len(idle_vs):
                            n_first.append((vid, tk.tid))
                            n_idle_mask |= (1 << vid)
                        progressed = True
                        dfs(depth + 1, cost_so_far + step_cost, used_mask | (1 << idx),
                            n_va, n_vp, st_end, whf - 1, n_mocc, n_mso, n_first, n_idle_mask)
                    else:
                        # EMPTY_FROM_MACHINE
                        dead = self.travel_time(vp[vid], tk.machine_id + 1, va[vid])
                        pick_t = va[vid] + dead
                        loaded = self.travel_time(tk.machine_id + 1, LOC_WH, pick_t)
                        arr_wh = pick_t + LOAD_UNLOAD_SEC + loaded
                        st_start = max(arr_wh, sf)
                        st_end = st_start + self.cfg.stacker_cycle_sec
                        v_done = st_start + LOAD_UNLOAD_SEC
                        block_bonus = -14.0 if m_occ[tk.machine_id] >= self.machines[tk.machine_id].buffer_cap else 0.0
                        pool_bonus = -16.0 if whf <= 1 else 0.0
                        step_cost = max(1.0, 10.0 + 0.35 * dead + 0.1 * (arr_wh - tk.created_at) + block_bonus + pool_bonus)

                        n_va = list(va); n_va[vid] = v_done
                        n_vp = list(vp); n_vp[vid] = LOC_WH
                        n_mocc = list(m_occ); n_mocc[tk.machine_id] = max(0, n_mocc[tk.machine_id] - 1)
                        n_first = list(first_acts)
                        n_idle_mask = idle_assigned_mask
                        if is_imm_idle and len(first_acts) < len(idle_vs):
                            n_first.append((vid, tk.tid))
                            n_idle_mask |= (1 << vid)
                        progressed = True
                        dfs(depth + 1, cost_so_far + step_cost, used_mask | (1 << idx),
                            n_va, n_vp, st_end, whf + 1, n_mocc, m_so, n_first, n_idle_mask)
                    if timed_out:
                        return
            if not progressed and first_acts:
                if cost_so_far < best_cost:
                    best_cost = cost_so_far
                    best_first_actions = list(first_acts)

        # Check immediate wall-clock budget before starting (handles tiny timeout limits cleanly)
        if (time.perf_counter() - t_start) > limit_s:
            timed_out = True
        else:
            dfs(0, 0.0, 0, v_avail, v_pos, stacker_free, wh_full_cnt, mach_occ, mach_stockout, [], 0)

        if timed_out:
            if best_first_actions is not None:
                if self.warmup_done:
                    self.optimizer_feasible += 1
                # Incumbent is valid and respects immediate feasibility, return it (not claiming OPTIMAL)
                return self._filter_valid_actions(best_first_actions)
            if self.warmup_done:
                self.optimizer_timeouts += 1
                self.optimizer_fallbacks += 1
            return self._greedy_c_actions(idle_vs, pending)

        if best_first_actions is None:
            if self.warmup_done:
                self.optimizer_infeasible += 1
                self.optimizer_fallbacks += 1
            return self._greedy_c_actions(idle_vs, pending)

        if self.warmup_done:
            self.optimizer_optimal += 1
        return self._filter_valid_actions(best_first_actions)

    def _filter_valid_actions(self, actions: List[Tuple[int, int]]) -> List[Tuple[int, int]]:
        valid = []
        used_v = set()
        used_t = set()
        for vid, tid in actions:
            if vid in used_v or tid in used_t:
                continue
            v = self.vehicles[vid]
            tk = self.tasks.get(tid)
            if tk and self.is_task_feasible_for_vehicle(v, tk)[0]:
                valid.append((vid, tid))
                used_v.add(vid)
                used_t.add(tid)
        return valid

    def run_dispatch(self) -> None:
        self._maybe_generate_requests()
        t0 = time.perf_counter()
        actions = self._select_dispatch_action()
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if self.warmup_done:
            self.scheduler_times_ms.append(elapsed_ms)
        for vid, tid in actions:
            self.assign_vehicle_task(vid, tid)

    def _schedule_initial_events(self) -> None:
        if self.cfg.warmup_sec > 0.0:
            self.push_event(self.cfg.warmup_sec, PRIO_WARMUP_END, "WARMUP_END")
        self.push_event(self.cfg.end_sec, PRIO_SIM_END, "SIM_END")

        for m in range(NUM_MACHINES):
            for t in self.trace.order_arrivals[m]:
                self.push_event(t, PRIO_DEMAND_EVENT, "DEMAND_ARRIVAL", {"mid": m})
            for t_start, t_end in self.trace.machine_breakdowns[m]:
                self.push_event(t_start, PRIO_MACHINE_BREAKDOWN, "MACHINE_BREAKDOWN", {"mid": m})
                self.push_event(t_end, PRIO_MACHINE_REPAIR, "MACHINE_REPAIR", {"mid": m})

        for v in range(NUM_VEHICLES):
            for t_start, t_end in self.trace.vehicle_outages[v]:
                self.push_event(t_start, PRIO_VEHICLE_OUTAGE, "VEHICLE_OUTAGE", {"vid": v})
                self.push_event(t_end, PRIO_VEHICLE_RECOVER, "VEHICLE_RECOVER", {"vid": v})

        if self.dispatch_interval_sec > 0.0:
            t = 0.0
            while t < self.cfg.end_sec:
                self.push_event(t, PRIO_DISPATCH, "DISPATCH_TICK")
                t += self.dispatch_interval_sec

        # Start initial jobs if machines have initial units & demand
        for m in range(NUM_MACHINES):
            self._try_start_machine_job(m)

    def run(self) -> Dict[str, Any]:
        self._schedule_initial_events()
        self.check_invariants()

        while self.eq:
            t, prio, _, kind, payload = heapq.heappop(self.eq)
            if t > self.cfg.end_sec + 1e-9:
                break
            self._record_time_integrals(t)
            self.now = t

            if kind == "WARMUP_END":
                self.warmup_done = True
                self.last_stat_t = t
                # Mark already active/pending tasks as part of the window cohort
                for tk in self.tasks.values():
                    if tk.status in ("PENDING", "IN_PROGRESS"):
                        tk.in_window_cohort = True
                continue

            if kind == "SIM_END":
                break

            if kind == "MACHINE_BREAKDOWN":
                mid = payload["mid"]
                m = self.machines[mid]
                if m.up:
                    m.up = False
                    if m.processing:
                        # Pause remaining job; invalidate old completion token
                        # Find matching scheduled completion? We track via active_job_token!
                        m.active_job_token += 1
                        m.processing = False
                        m.paused_job_rem = max(0.0, payload.get("resume_rem", 0.0))
                        # If we didn't store expected_complete_t on machine, store it!
                        if hasattr(m, "_expected_complete_t"):
                            m.paused_job_rem = max(0.0, m._expected_complete_t - self.now)

            elif kind == "MACHINE_REPAIR":
                mid = payload["mid"]
                m = self.machines[mid]
                m.up = True
                if m.paused_job_rem > 0.0:
                    m.processing = True
                    m.active_job_token += 1
                    rem = m.paused_job_rem
                    m.paused_job_rem = 0.0
                    m._expected_complete_t = self.now + rem
                    self.push_event(
                        self.now + rem,
                        PRIO_JOB_COMPLETE,
                        "JOB_COMPLETE",
                        {"mid": mid, "job_id": m.active_job_id, "token": m.active_job_token},
                    )
                else:
                    self._try_start_machine_job(mid)

            elif kind == "JOB_COMPLETE":
                mid = payload["mid"]
                jid = payload["job_id"]
                tok = payload["token"]
                m = self.machines[mid]
                if tok != m.active_job_token or not m.up:
                    # Stale completion from before breakdown
                    continue
                if jid in self.settled_job_ids:
                    self.violations.append(f"duplicate_job_settlement:{jid}")
                    continue
                self.settled_job_ids.add(jid)
                m.processing = False
                m.active_job_id = None
                if self.warmup_done:
                    self.completed_jobs_in_window += 1
                self._try_start_machine_job(mid)

            elif kind == "V_ARRIVE_WH_PICKUP":
                vid = payload["vid"]
                tid = payload["tid"]
                v = self.vehicles[vid]
                tk = self.tasks[tid]
                v.pos = LOC_WH
                v.leg_phase = "WAIT_STACKER"
                self._request_stacker({"op": "RETRIEVE_FULL", "vid": vid, "tid": tid, "cid": tk.carrier_id})

            elif kind == "V_ARRIVE_M_PICKUP":
                vid = payload["vid"]
                tid = payload["tid"]
                v = self.vehicles[vid]
                tk = self.tasks[tid]
                self._start_empty_pickup_at_machine(v, tk)

            elif kind == "V_ARRIVE_M_UNLOAD":
                vid = payload["vid"]
                tid = payload["tid"]
                v = self.vehicles[vid]
                tk = self.tasks[tid]
                mid = tk.machine_id
                m = self.machines[mid]
                cid = tk.carrier_id
                assert cid is not None
                c = self.carriers[cid]

                # Deliver full carrier to machine buffer
                m.reserved_inbound = max(0, m.reserved_inbound - 1)
                if len(m.carrier_ids) >= m.buffer_cap:
                    self.violations.append(f"unload_buffer_overflow:M{mid}")
                m.carrier_ids.append(cid)
                c.state = "AT_MACHINE_FULL"
                c.location = mid + 1
                c.assigned_task_id = None

                tk.status = "COMPLETED"
                tk.completed_at = self.now
                if self.warmup_done and tk.in_window_cohort:
                    self.completed_full_tasks_window += 1

                v.pos = mid + 1
                v.state = "IDLE"
                v.task_id = None
                v.leg_phase = ""
                if v.down:
                    v.state = "OUTAGE"

                self._try_start_machine_job(mid)
                self.run_dispatch()

            elif kind == "V_ARRIVE_WH_DROPOFF":
                vid = payload["vid"]
                tid = payload["tid"]
                v = self.vehicles[vid]
                tk = self.tasks[tid]
                v.pos = LOC_WH
                v.leg_phase = "WAIT_STACKER"
                self._request_stacker({"op": "STORE_REFILL_EMPTY", "vid": vid, "tid": tid, "cid": tk.carrier_id})

            elif kind == "STACKER_COMPLETE":
                op = payload["op"]
                vid = payload["vid"]
                tid = payload["tid"]
                cid = payload["cid"]
                v = self.vehicles[vid]
                tk = self.tasks[tid]
                c = self.carriers[cid]

                self.stacker_busy = False
                self.stacker_current_op = None

                if op == "RETRIEVE_FULL":
                    c.state = "IN_TRANSIT_FULL"
                    tk.service_start_at = self.now
                    v.leg_phase = "LOADED_TRAVEL"
                    t_trip = LOAD_UNLOAD_SEC + self.travel_time(LOC_WH, tk.machine_id + 1, self.now)
                    v.busy_until = self.now + t_trip
                    self.push_event(
                        self.now + t_trip,
                        PRIO_VEHICLE_ARRIVE,
                        "V_ARRIVE_M_UNLOAD",
                        {"vid": vid, "tid": tid},
                    )
                elif op == "STORE_REFILL_EMPTY":
                    c.state = "WH_FULL"
                    c.units = CARRIER_UNITS
                    c.location = LOC_WH
                    c.assigned_task_id = None
                    self.wh_full_ids.append(cid)

                    tk.status = "COMPLETED"
                    tk.completed_at = self.now
                    if self.warmup_done and tk.in_window_cohort:
                        self.completed_empty_tasks_window += 1

                    v.state = "IDLE"
                    v.task_id = None
                    v.leg_phase = ""
                    if v.down:
                        v.state = "OUTAGE"

                if self.stacker_queue:
                    nxt = self.stacker_queue.pop(0)
                    self._start_stacker_op(nxt)
                self.run_dispatch()

            elif kind == "DEMAND_ARRIVAL":
                mid = payload["mid"]
                self.machines[mid].demand_backlog += 1
                self._try_start_machine_job(mid)

            elif kind == "VEHICLE_OUTAGE":
                vid = payload["vid"]
                v = self.vehicles[vid]
                v.down = True
                if v.state == "IDLE":
                    v.state = "OUTAGE"
                # If BUSY, frozen leg finishes before entering OUTAGE (never cancels started action)

            elif kind == "VEHICLE_RECOVER":
                vid = payload["vid"]
                v = self.vehicles[vid]
                v.down = False
                if v.state == "OUTAGE":
                    v.state = "IDLE"
                self.run_dispatch()

            elif kind == "DISPATCH_TICK":
                if self.now < self.cfg.end_sec:
                    self.run_dispatch()

            self.check_invariants()

        self._record_time_integrals(self.cfg.end_sec)
        self.check_invariants()
        return self.collect_metrics()

    # Override _try_start_machine_job slightly to store _expected_complete_t for exact pause/resume
    def _try_start_machine_job(self, mid: int) -> bool:
        m = self.machines[mid]
        if not m.up or m.processing or m.paused_job_rem > 0.0:
            return False
        if m.demand_backlog <= 0:
            return False
        chosen_cid = None
        for cid in m.carrier_ids:
            if self.carriers[cid].units > 0:
                chosen_cid = cid
                break
        if chosen_cid is None:
            return False

        c = self.carriers[chosen_cid]
        c.units -= 1
        if c.units == 0:
            c.state = "AT_MACHINE_EMPTY"
            self._maybe_generate_requests()

        m.demand_backlog -= 1
        m.processing = True
        jid = self._next_job_id
        self._next_job_id += 1
        m.active_job_id = jid
        m.active_job_token += 1
        self.started_job_ids.add(jid)

        seq_idx = m.job_seq % len(self.trace.job_proc_times[mid])
        m.job_seq += 1
        dur = self.trace.job_proc_times[mid][seq_idx]
        m._expected_complete_t = self.now + dur
        self.push_event(
            self.now + dur,
            PRIO_JOB_COMPLETE,
            "JOB_COMPLETE",
            {"mid": mid, "job_id": jid, "token": m.active_job_token},
        )
        return True

    def collect_metrics(self) -> Dict[str, Any]:
        t_w = self.cfg.warmup_sec
        t_e = self.cfg.end_sec
        eff_sec = max(0.0, t_e - t_w)
        eff_hours = eff_sec / 3600.0
        sched_mach_sec = NUM_MACHINES * eff_sec
        up_mach_sec = max(0.0, sched_mach_sec - self.breakdown_time_sec)
        sched_veh_sec = NUM_VEHICLES * eff_sec

        cohort_tasks = [t for t in self.tasks.values() if t.in_window_cohort]
        completed_tasks = [t for t in cohort_tasks if t.status == "COMPLETED"]
        unfinished_tasks = [t for t in cohort_tasks if t.status != "COMPLETED"]

        all_waits = []
        comp_waits = []
        for t in cohort_tasks:
            start_ref = max(t.created_at, t_w)
            end_ref = min(t.service_start_at if t.service_start_at is not None else t_e, t_e)
            w = max(0.0, end_ref - start_ref)
            all_waits.append(w)
            if t.status == "COMPLETED":
                comp_waits.append(w)

        unfinished_jobs = sum(1 for m in self.machines if m.processing or m.paused_job_rem > 0.0) + sum(
            m.demand_backlog for m in self.machines
        )

        n_eligible = len(cohort_tasks)
        n_comp = len(completed_tasks)
        n_unfin = len(unfinished_tasks)

        return {
            "scenario": self.cfg.name,
            "seed": self.trace.seed,
            "strategy": self.strategy,
            "effectiveWindowSec": eff_sec,
            "completedProduction": self.completed_jobs_in_window,
            "throughputPerHour": safe_div(self.completed_jobs_in_window, eff_hours),
            "starvationDowntimeSec": round(self.starvation_time_sec, 4),
            "breakdownDowntimeSec": round(self.breakdown_time_sec, 4),
            "starvationRate": safe_div(self.starvation_time_sec, sched_mach_sec),
            "starvationRateOverUpTime": safe_div(self.starvation_time_sec, up_mach_sec),
            "eligibleTransportTasks": n_eligible,
            "completedTransportTasks": n_comp,
            "completedFullTasks": self.completed_full_tasks_window,
            "completedEmptyTasks": self.completed_empty_tasks_window,
            "unfinishedTransportTasks": n_unfin,
            "unfinishedProductionJobs": unfinished_jobs,
            "transportCompletionRate": safe_div(n_comp, n_eligible),
            "emptyCarrierReturnTaskRatio": safe_div(self.completed_empty_tasks_window, n_comp),
            "emptyTravelTimeSec": round(self.vehicle_deadhead_time_sec, 4),
            "totalVehicleTravelTimeSec": round(self.vehicle_total_travel_time_sec, 4),
            "emptyTravelRatio": safe_div(self.vehicle_deadhead_time_sec, self.vehicle_total_travel_time_sec),
            "vehicleBusyTimeSec": round(self.vehicle_busy_time_sec, 4),
            "vehicleUtilization": safe_div(self.vehicle_busy_time_sec, sched_veh_sec),
            "stackerBusyTimeSec": round(self.stacker_busy_time_sec, 4),
            "stackerUtilization": safe_div(self.stacker_busy_time_sec, eff_sec),
            "avgMachineBufferCarriers": safe_div(self.area_machine_carriers, eff_sec),
            "peakMachineBufferCarriers": self.peak_machine_carriers,
            "avgWarehouseFullCarriers": safe_div(self.area_wh_full, eff_sec),
            "peakWarehouseFullCarriers": self.peak_wh_full,
            "allTasksWaitTimeSumSec": round(sum(all_waits), 4),
            "allTasksWaitTimeMeanSec": safe_div(sum(all_waits), n_eligible),
            "completedTasksWaitTimeSumSec": round(sum(comp_waits), 4),
            "completedTasksWaitTimeMeanSec": safe_div(sum(comp_waits), n_comp),
            "schedulerCalls": len(self.scheduler_times_ms),
            "schedulerComputeTimeMeanMs": mean_opt(self.scheduler_times_ms),
            "schedulerComputeTimeP95Ms": percentile(self.scheduler_times_ms, 95.0),
            "optimizerCalls": self.optimizer_calls,
            "optimizerOptimalCalls": self.optimizer_optimal,
            "optimizerFeasibleCalls": self.optimizer_feasible,
            "optimizerTimeouts": self.optimizer_timeouts,
            "optimizerInfeasible": self.optimizer_infeasible,
            "optimizerTimeoutRate": safe_div(self.optimizer_timeouts, self.optimizer_calls),
            "optimizerFallbackCount": self.optimizer_fallbacks,
            "constraintViolations": len(self.violations),
            "violationsDetail": list(self.violations),
            # Raw numerators/denominators for exact pooled recomputation
            "numerators": {
                "completedProduction": self.completed_jobs_in_window,
                "starvationDowntimeSec": self.starvation_time_sec,
                "completedTransportTasks": n_comp,
                "emptyTravelTimeSec": self.vehicle_deadhead_time_sec,
                "vehicleBusyTimeSec": self.vehicle_busy_time_sec,
                "stackerBusyTimeSec": self.stacker_busy_time_sec,
                "allTasksWaitTimeSumSec": sum(all_waits),
                "completedTasksWaitTimeSumSec": sum(comp_waits),
                "optimizerTimeouts": self.optimizer_timeouts,
            },
            "denominators": {
                "effectiveWindowHours": eff_hours,
                "scheduledMachineTimeSec": sched_mach_sec,
                "upMachineTimeSec": up_mach_sec,
                "eligibleTransportTasks": n_eligible,
                "totalVehicleTravelTimeSec": self.vehicle_total_travel_time_sec,
                "scheduledVehicleTimeSec": sched_veh_sec,
                "effectiveWindowSec": eff_sec,
                "completedTransportTasks": n_comp,
                "optimizerCalls": self.optimizer_calls,
            },
        }


def aggregate_runs(runs: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Compute both per-seed mean/std and pooled ratio aggregates from run records."""
    scalar_keys = [
        "completedProduction",
        "throughputPerHour",
        "starvationDowntimeSec",
        "starvationRate",
        "starvationRateOverUpTime",
        "transportCompletionRate",
        "emptyTravelRatio",
        "emptyCarrierReturnTaskRatio",
        "vehicleUtilization",
        "stackerUtilization",
        "avgMachineBufferCarriers",
        "peakMachineBufferCarriers",
        "avgWarehouseFullCarriers",
        "peakWarehouseFullCarriers",
        "allTasksWaitTimeMeanSec",
        "completedTasksWaitTimeMeanSec",
        "unfinishedTransportTasks",
        "unfinishedProductionJobs",
        "schedulerComputeTimeMeanMs",
        "schedulerComputeTimeP95Ms",
        "optimizerTimeoutRate",
        "optimizerFallbackCount",
        "constraintViolations",
    ]
    per_seed_agg: Dict[str, Any] = {}
    for k in scalar_keys:
        vals = [r[k] for r in runs]
        per_seed_agg[k] = {
            "mean": mean_opt(vals),
            "std": std_opt(vals),
            "min": min([v for v in vals if v is not None], default=None),
            "max": max([v for v in vals if v is not None], default=None),
        }

    # Pooled sums
    num_keys = list(runs[0]["numerators"].keys()) if runs else []
    den_keys = list(runs[0]["denominators"].keys()) if runs else []
    p_num = {k: sum(r["numerators"][k] for r in runs) for k in num_keys}
    p_den = {k: sum(r["denominators"][k] for r in runs) for k in den_keys}

    pooled = {
        "completedProduction": p_num.get("completedProduction", 0),
        "throughputPerHour": safe_div(p_num.get("completedProduction", 0.0), p_den.get("effectiveWindowHours", 0.0)),
        "starvationRate": safe_div(p_num.get("starvationDowntimeSec", 0.0), p_den.get("scheduledMachineTimeSec", 0.0)),
        "starvationRateOverUpTime": safe_div(p_num.get("starvationDowntimeSec", 0.0), p_den.get("upMachineTimeSec", 0.0)),
        "transportCompletionRate": safe_div(p_num.get("completedTransportTasks", 0.0), p_den.get("eligibleTransportTasks", 0.0)),
        "emptyTravelRatio": safe_div(p_num.get("emptyTravelTimeSec", 0.0), p_den.get("totalVehicleTravelTimeSec", 0.0)),
        "vehicleUtilization": safe_div(p_num.get("vehicleBusyTimeSec", 0.0), p_den.get("scheduledVehicleTimeSec", 0.0)),
        "stackerUtilization": safe_div(p_num.get("stackerBusyTimeSec", 0.0), p_den.get("effectiveWindowSec", 0.0)),
        "allTasksWaitTimeMeanSec": safe_div(p_num.get("allTasksWaitTimeSumSec", 0.0), p_den.get("eligibleTransportTasks", 0.0)),
        "completedTasksWaitTimeMeanSec": safe_div(p_num.get("completedTasksWaitTimeSumSec", 0.0), p_den.get("completedTransportTasks", 0.0)),
        "optimizerTimeoutRate": safe_div(p_num.get("optimizerTimeouts", 0.0), p_den.get("optimizerCalls", 0.0)),
        "unfinishedTransportTasks": sum(r["unfinishedTransportTasks"] for r in runs),
        "unfinishedProductionJobs": sum(r["unfinishedProductionJobs"] for r in runs),
        "optimizerFallbackCount": sum(r["optimizerFallbackCount"] for r in runs),
        "constraintViolations": sum(r["constraintViolations"] for r in runs),
        "numerators": p_num,
        "denominators": p_den,
    }
    return {"perSeedSummary": per_seed_agg, "pooled": pooled}


def run_all_experiments() -> Dict[str, Any]:
    import sys
    results_by_scenario: Dict[str, Any] = {}
    all_runs: List[Dict[str, Any]] = []
    total_violations = 0

    for sc_name in SCENARIOS:
        cfg = build_scenario_config(sc_name)
        traces = {seed: generate_exogenous_trace(cfg, seed) for seed in SEEDS}
        sc_block: Dict[str, Any] = {"config": {
            "numCarriers": cfg.num_carriers,
            "bufferCap": cfg.buffer_cap,
            "vehiclePayload": cfg.vehicle_payload,
            "stackerCycleSec": cfg.stacker_cycle_sec,
            "warmupSec": cfg.warmup_sec,
            "endSec": cfg.end_sec,
            "solverTimeLimitMs": cfg.solver_time_limit_ms,
        }, "strategies": {}}

        for strat in STRATEGIES:
            strat_runs = []
            for seed in SEEDS:
                sim = SchedulingSimulator(cfg, traces[seed], strat)
                res = sim.run()
                total_violations += res["constraintViolations"]
                strat_runs.append(res)
                all_runs.append(res)
            agg = aggregate_runs(strat_runs)
            sc_block["strategies"][strat] = {
                "perSeed": strat_runs,
                "perSeedSummary": agg["perSeedSummary"],
                "pooled": agg["pooled"],
            }

        # Paired delta vs A
        a_runs = sc_block["strategies"]["A"]["perSeed"]
        deltas_vs_a: Dict[str, Any] = {}
        for strat in ("B", "C", "D"):
            s_runs = sc_block["strategies"][strat]["perSeed"]
            prod_diffs = [s["completedProduction"] - a["completedProduction"] for s, a in zip(s_runs, a_runs)]
            wins = sum(1 for d in prod_diffs if d > 0)
            ties = sum(1 for d in prod_diffs if d == 0)
            losses = sum(1 for d in prod_diffs if d < 0)
            a_sum = sc_block["strategies"]["A"]["perSeedSummary"]
            s_sum = sc_block["strategies"][strat]["perSeedSummary"]
            a_tp = a_sum["throughputPerHour"]["mean"]
            s_tp = s_sum["throughputPerHour"]["mean"]
            a_sr = a_sum["starvationRate"]["mean"]
            s_sr = s_sum["starvationRate"]["mean"]
            deltas_vs_a[strat] = {
                "pairedProductionWinsTiesLosses": [wins, ties, losses],
                "pairedProductionDiffs": prod_diffs,
                "throughputRelativePct": safe_div((s_tp - a_tp) * 100.0, a_tp) if (a_tp and s_tp is not None) else None,
                "starvationRateDeltaPP": (s_sr - a_sr) * 100.0 if (a_sr is not None and s_sr is not None) else None,
            }
        sc_block["deltasVsA"] = deltas_vs_a
        results_by_scenario[sc_name] = sc_block

    overall_by_strategy: Dict[str, Any] = {}
    for strat in STRATEGIES:
        s_runs = [r for r in all_runs if r["strategy"] == strat]
        overall_by_strategy[strat] = aggregate_runs(s_runs)

    return {
        "schemaVersion": 1,
        "caseId": "R9-SCHEDULING-CASE-1",
        "dataNote": "SYNTHETIC discrete-event simulation results from fixed seeds [101, 202, 303, 404, 505]; not real factory data.",
        "environment": {
            "pythonVersion": sys.version.split()[0],
            "dependencies": "Python standard library only (no third-party solver packages required)",
            "optimizer": "Rolling-horizon branch-and-bound constraint optimizer with frozen in-flight tasks and Strategy C safety fallback",
        },
        "settings": {
            "seeds": list(SEEDS),
            "scenarios": list(SCENARIOS),
            "strategies": list(STRATEGIES),
            "numMachines": NUM_MACHINES,
            "numVehicles": NUM_VEHICLES,
            "carrierUnits": CARRIER_UNITS,
            "warmupSec": DEFAULT_WARMUP_SEC,
            "endSec": DEFAULT_END_SEC,
            "effectiveWindowSec": DEFAULT_END_SEC - DEFAULT_WARMUP_SEC,
        },
        "totalRuns": len(all_runs),
        "totalConstraintViolations": total_violations,
        "overallByStrategy": overall_by_strategy,
        "scenarios": results_by_scenario,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run R9 synthetic production logistics scheduling case.")
    parser.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "r9_scheduling_results.json"))
    args = parser.parse_args()

    t0 = time.perf_counter()
    results = run_all_experiments()
    elapsed = time.perf_counter() - t0
    results["wallClockSec"] = round(elapsed, 3)

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)

    print(f"Completed {results['totalRuns']} runs in {elapsed:.2f}s | violations={results['totalConstraintViolations']}")
    for sc in SCENARIOS:
        row = []
        for s in STRATEGIES:
            st = results["scenarios"][sc]["strategies"][s]["perSeedSummary"]
            row.append(f"{s}:prod={st['completedProduction']['mean']:.1f},starv={st['starvationRate']['mean']*100:.2f}%")
        print(f"  {sc:22s} | " + " | ".join(row))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
