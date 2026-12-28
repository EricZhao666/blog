#!/usr/bin/env python3
"""Standalone Independent Metrics & State Audit for Content-R11-R1.

CRITICAL DESIGN RULE:
This module NEVER imports `simulate_lubrication_diagnosis`, `alarm_state_machine`, or any
self-check script. It is implemented directly from the frozen specification in
`docs/content/robotics-r11/r11-r1/ALARM_STATE_MACHINE_DESIGN.md` using Python stdlib only.

What it independently recomputes from per-point evidence (pointwise_alarms_1hz.csv.gz):
  1. Raw sensor -> EWMA / Mahalanobis T2 / physics residual channel scores (using frozen model
     statistics stored in results_summary.json and independently written filter equations),
     cross-checked against JSON frozen threshold metadata and published physical constants.
  2. Per-channel single-variable 5-state machine (state, latch alarm, dur_s, recov_s, hold_s,
     enabled/ch_valid/ts_ok/exceed/below_rel/retrigger flags).
  3. Method-family-local fusion outputs, event ids, masks, new-confirmation masks, release strings.
  4. M4 attribution label stream and last-active-evidence inheritance.
  5. Independent event slicing (never split by fault_active) -> start/end indices, timestamps,
     span/duration seconds, onset class, end reason, recurrence & overlap flags.
  6. Full engineering metric suite for all 55 runs x 4 methods and 5-seed aggregation for all
     11 scenarios x 4 methods (compared against results_summary.json).
  7. Cross-checks alarm_events_1hz.csv, results_per_seed.csv, and results_summary.csv against
     independently computed evidence.

CLI writes its JSON report to docs/content/robotics-r11/r11-r1/evidence/independent-metrics-audit.json
(or --output <path>) and never overwrites R11-R historical frozen evidence.
"""
import csv
import gzip
import json
import math
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
R11_DIR = CASE_DIR.parent
DEFAULT_REPORT_PATH = R11_DIR / "r11-r1" / "evidence" / "independent-metrics-audit.json"

METHOD_SPECS = [
    ("M1_fixed_threshold", "m1", 4, False),
    ("M2_reg_mahalanobis_ewma", "m2", 1, False),
    ("M3_regime_residual_ewma", "m3", 3, False),
    ("M4_multivariate_physics_ewma_rules", "m4", 3, True),
]

EXPECTED_TRAIN_SEEDS = [10001, 10002]
EXPECTED_CALIB_SEEDS = [20001, 20002]
EXPECTED_TEST_SEEDS = [30001, 30002, 30003, 30004, 30005]

# Physical model constants independently transcribed from the published model specification
P_R0_FILTER = 0.00166
P_Q_PER_RPM = 0.18
P_K_HEAT_MECH = 0.00290
P_K_HEAT_VISC = 0.00017
P_H_COOL_BASE = 0.0120
P_H_COOL_FLOW = 0.0022
P_H_AMB = 0.0030
P_T_AMB = 24.0

EXPECTED_R11R_M1_FIXED = {
    "dp_max": 2.15,
    "tb_max": 68.0,
    "flow_min_running": 9.5,
    "ppost_min_running": 1.2,
}

# Expected static channel metadata independent of per-run JSON (prefix, family, mode, enabled_rule, needs_tb)
STATIC_CHANNEL_SPEC = {
    "m1_dp": ("m1", "gt", "always", False),
    "m1_tb": ("m1", "gt", "always", True),
    "m1_flow": ("m1", "lt", "running", False),
    "m1_ppost": ("m1", "lt", "running", False),
    "m2_t2": ("m2", "gt", "running", True),
    "m3_dp": ("m3", "abs_gt", "regime_guard", False),
    "m3_q": ("m3", "gt", "regime_guard", False),
    "m3_tb": ("m3", "abs_gt", "regime_guard", True),
    "m4_clog": ("m4", "gt", "m4_guard", False),
    "m4_flow": ("m4", "gt", "m4_guard", False),
    "m4_tb": ("m4", "abs_gt", "always", True),
}

CATEGORIES = [
    "config_integrity",
    "pointwise_structure",
    "channel_score",
    "channel_state",
    "channel_duration",
    "channel_flags",
    "fusion_output",
    "attribution",
    "point_metrics",
    "event_evidence",
    "aggregate_metrics",
    "summary_csv",
]

ALL_CATEGORIES = {c: 0 for c in CATEGORIES}


def _eq(a, b, tol: float = 1e-9) -> bool:
    """Strict structural equality: None/bool/int type-sensitive, float numeric tolerance."""
    if a is None or b is None:
        return a is None and b is None
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(float(a) - float(b)) <= tol
    if isinstance(a, str) and isinstance(b, str):
        return a == b
    return False


def _deep_eq(a, b, tol: float = 1e-9) -> bool:
    if isinstance(a, dict) and isinstance(b, dict):
        if set(a.keys()) != set(b.keys()):
            return False
        return all(_deep_eq(a[k], b[k], tol) for k in a)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        if len(a) != len(b):
            return False
        return all(_deep_eq(x, y, tol) for x, y in zip(a, b))
    return _eq(a, b, tol)


def _pop_mean_std(vals):
    n = len(vals)
    m = sum(vals) / n
    v = sum((x - m) ** 2 for x in vals) / n
    return m, max(1e-6, math.sqrt(v))


def _fnum(val, allow_blank: bool = False):
    if val is None or val == "":
        if allow_blank:
            return None
        raise ValueError("Blank numeric field")
    return float(val)


def _fint(val) -> int:
    return int(val)


class _MismatchCollector:
    def __init__(self):
        self.total = 0
        self.counts = dict(ALL_CATEGORIES)
        self.samples = []
        self.category_samples = {}

    def add(self, category: str, message: str):
        self.total += 1
        if category not in self.counts:
            self.counts[category] = 0
        self.counts[category] += 1
        if len(self.samples) < 50:
            self.samples.append(f"[{category}] {message}")
        bucket = self.category_samples.setdefault(category, [])
        if len(bucket) < 5:
            bucket.append(message)


class _AuditChannelSM:
    """Independent single-channel 5-state reference machine (written from spec table C1-C9)."""

    def __init__(self, enter_th: float, mode: str, persist_s: float, expected_dt_s: float, margin: float, max_gap_factor: float, data_timeout_s=None):
        self.enter = float(enter_th)
        if mode == "lt":
            self.rel_th = float(enter_th) * margin
        else:
            self.rel_th = float(enter_th) / margin
        self.mode = mode
        self.persist = float(persist_s)
        self.edt = float(expected_dt_s)
        self.recov_target = float(expected_dt_s)
        self.hold_limit = float(persist_s)
        self.timeout = float(persist_s) if data_timeout_s is None else float(data_timeout_s)
        self.max_gap = float(max_gap_factor * expected_dt_s)

        self.st = 0
        self.onset = None
        self.rec_start = None
        self.hw_last = None
        self.last_good_t = None
        # 独立实现的本地单调接收时钟（不依赖设备采样时间戳）
        self.rx_hw = None
        self.rx_fresh = None
        # R11-R2 独立状态锚点（仅标准库实现，不导入生产模块）
        self._en_known = True
        self._dq_known = "missing_data"
        self._latch_rx0 = None

    def _rx_clock(self, rx_now_s):
        cand = None
        if rx_now_s is not None and not isinstance(rx_now_s, bool):
            try:
                val = float(rx_now_s)
                if math.isfinite(val):
                    cand = val
            except (TypeError, ValueError):
                cand = None
        if cand is None:
            cand = time.monotonic()
        if self.rx_hw is not None and cand < self.rx_hw:
            cand = self.rx_hw
        self.rx_hw = cand
        if self.rx_fresh is None:
            self.rx_fresh = cand
        return cand

    def _predicates(self, s_val):
        if s_val is None or not math.isfinite(s_val):
            return False, False
        if self.mode == "gt":
            ex = s_val > self.enter
            bel = s_val <= self.rel_th
        elif self.mode == "abs_gt":
            ex = abs(s_val) > self.enter
            bel = abs(s_val) <= self.rel_th
        else:
            ex = s_val < self.enter
            bel = s_val >= self.rel_th
        return ex, bel

    def _finish(self, out, rx_now, stale, prev_alm):
        """追加 R11-R2 观测键并维护锁存锚点/最近 dq（独立实现，不调用生产模块）。"""
        if out["alarm"] == 0:
            self._latch_rx0 = None
        elif prev_alm == 0:
            self._latch_rx0 = rx_now
        self._dq_known = out["data_quality"]
        out["stale_s"] = round(max(0.0, stale), 6) + 0.0
        out["event_elapsed_rx_s"] = (
            round(rx_now - self._latch_rx0, 6) + 0.0
            if self._latch_rx0 is not None else 0.0
        )
        out["is_data_invalidation_release"] = (
            1 if out["rel"] in ("data_invalid_timeout", "evidence_expired", "time_gap_reset") else 0
        )
        return out

    def update(self, t_raw, enabled, data_valid, score, rx_now_s=None):
        if data_valid and score is not None:
            try:
                sv = float(score)
                ok = math.isfinite(sv)
            except (TypeError, ValueError):
                sv = None
                ok = False
        else:
            sv = None
            ok = False
        enabled_b = bool(enabled)
        self._en_known = enabled_b

        rx_now = self._rx_clock(rx_now_s)
        stale = max(0.0, rx_now - (self.rx_fresh if self.rx_fresh is not None else rx_now))
        timed_out = stale > self.timeout + 1e-9
        ts_ok = t_raw is not None and isinstance(t_raw, (int, float)) and math.isfinite(t_raw) and (self.hw_last is None or float(t_raw) > self.hw_last)
        prev_alm = 1 if self.st in (2, 3, 4) else 0

        # S4a: 本地单调时钟超时 + 时间戳无效 -> 清除不可信锁存
        if timed_out and not ts_ok:
            self.onset = None
            self.rec_start = None
            self.last_good_t = None
            prev_st = self.st
            rel = ""
            if not enabled_b:
                self.st = 0
                rel = "regime_exit" if prev_st in (2, 3, 4) else ""
                dq = "regime_inactive"
            else:
                self.st = 0
                rel = "data_invalid_timeout" if prev_st != 0 else ""
                dq = "data_timeout"
            out = {
                "state": self.st,
                "enabled": 1 if enabled_b else 0,
                "ch_valid": 1 if ok else 0,
                "ts_ok": 0,
                "exceed": 0,
                "below_rel": 0,
                "alarm": 1 if self.st in (2, 3, 4) else 0,
                "retrigger": 0,
                "dur_s": 0.0,
                "recov_s": 0.0,
                "hold_s": 0.0,
                "rel": rel,
                "data_quality": dq,
                "diag_valid": 1 if dq == "ok" else 0,
            }
            return self._finish(out, rx_now, stale, prev_alm)

        # S4b: 超时后到达的新鲜有效帧 -> 旧事件终止，本帧作为新链第 0 秒
        if timed_out and ts_ok and enabled_b and ok:
            prev_st = self.st
            timeout_rel = "data_invalid_timeout" if prev_st != 0 else ""
            self.st = 0
            self.onset = None
            self.rec_start = None
            self.last_good_t = None
            t = float(t_raw)
            prev = self.hw_last
            dt_step = (t - prev) if prev is not None else self.edt
            jumped = prev is not None and dt_step > self.max_gap + 1e-9
            self.hw_last = t
            self.rx_fresh = rx_now
            self.last_good_t = t
            ex_f, bel_f = self._predicates(sv)
            self.onset = t if ex_f else None
            self.rec_start = t if (bel_f and not ex_f) else None
            self.st = 1 if ex_f else 0
            dq = "time_gap_jump" if jumped else "ok"
            out = {
                "state": self.st,
                "enabled": 1,
                "ch_valid": 1,
                "ts_ok": 1,
                "exceed": 1 if ex_f else 0,
                "below_rel": 1 if (bel_f and not ex_f) else 0,
                "alarm": 0,
                "retrigger": 0,
                "dur_s": 0.0,
                "recov_s": 0.0,
                "hold_s": 0.0,
                "rel": timeout_rel,
                "data_quality": dq,
                "diag_valid": 1 if dq == "ok" else 0,
            }
            return self._finish(out, rx_now, stale, prev_alm)

        # S5: 非超时的时间戳无效 -> 清链但保持状态锁存
        if not ts_ok:
            self.onset = None
            self.rec_start = None
            out = {
                "state": self.st,
                "enabled": 1 if enabled_b else 0,
                "ch_valid": 1 if ok else 0,
                "ts_ok": 0,
                "exceed": 0,
                "below_rel": 0,
                "alarm": 1 if self.st in (2, 3, 4) else 0,
                "retrigger": 0,
                "dur_s": 0.0,
                "recov_s": 0.0,
                "hold_s": 0.0,
                "rel": "",
                "data_quality": "ts_invalid",
                "diag_valid": 0,
            }
            return self._finish(out, rx_now, stale, prev_alm)

        if enabled_b and ok:
            self.rx_fresh = rx_now

        t = float(t_raw)
        prev = self.hw_last
        dt_step = (t - prev) if prev is not None else self.edt
        jumped = prev is not None and dt_step > self.max_gap + 1e-9
        self.hw_last = t

        ex0, bel0 = self._predicates(sv)
        ex = bool(ok and ex0)
        bel = bool(ok and bel0)
        R = ""
        rt = 0
        hold_out = 0.0

        if not enabled_b:
            if self.st in (2, 3, 4):
                R = "regime_exit"
            self.st = 0
            self.onset = None
            self.rec_start = None
            ex = False
            bel = False
        elif not ok:
            hold_val = max(0.0, t - self.last_good_t) if self.last_good_t is not None else 0.0
            hold_out = round(hold_val, 6)
            self.onset = None
            self.rec_start = None
            ex = False
            bel = False
            if self.st in (0, 1):
                self.st = 0
            elif jumped:
                self.st = 0
                R = "time_gap_reset"
            elif hold_val > self.hold_limit + 1e-9:
                self.st = 0
                R = "evidence_expired"
            else:
                self.st = 4
        elif jumped:
            if self.st in (2, 3, 4):
                R = "time_gap_reset"
            self.st = 1 if ex else 0
            self.onset = t if ex else None
            self.rec_start = None
            self.last_good_t = t
        else:
            self.last_good_t = t
            if ex:
                self.onset = self.onset if self.onset is not None else t
            else:
                self.onset = None
            if bel:
                self.rec_start = self.rec_start if self.rec_start is not None else t
            else:
                self.rec_start = None
            dur_c = (t - self.onset) if self.onset is not None else 0.0
            rec_c = (t - self.rec_start) if self.rec_start is not None else 0.0
            if ex:
                if self.st in (0, 1):
                    self.st = 2 if dur_c + 1e-9 >= self.persist else 1
                else:
                    if self.st == 3:
                        rt = 1
                    self.st = 2
            elif bel:
                if self.st in (0, 1):
                    self.st = 0
                elif rec_c + 1e-9 >= self.recov_target:
                    self.st = 0
                    R = "recovered"
                    self.rec_start = None
                else:
                    self.st = 3
            else:
                if self.st in (0, 1):
                    self.st = 0
                elif self.st == 4:
                    self.st = 2

        dur_out = round(t - self.onset, 6) if (ex and self.onset is not None) else 0.0
        rec_out = round(t - self.rec_start, 6) if (self.st == 3 and bel and self.rec_start is not None) else 0.0
        if not enabled_b:
            dq = "regime_inactive"
        elif jumped:
            dq = "time_gap_jump"
        elif not ok:
            dq = "missing_data"
        else:
            dq = "ok"
        out = {
            "state": self.st,
            "enabled": 1 if enabled_b else 0,
            "ch_valid": 1 if ok else 0,
            "ts_ok": 1,
            "exceed": 1 if (ex and enabled_b and ok) else 0,
            "below_rel": 1 if (bel and enabled_b and ok) else 0,
            "alarm": 1 if self.st in (2, 3, 4) else 0,
            "retrigger": rt,
            "dur_s": dur_out,
            "recov_s": rec_out,
            "hold_s": hold_out,
            "rel": R,
            "data_quality": dq,
            "diag_valid": 1 if dq == "ok" else 0,
        }
        return self._finish(out, rx_now, stale, prev_alm)

    def tick(self, rx_now_s=None):
        """独立 watchdog tick：非超时严格非破坏；超时仅凭本地单调时钟解除锁存，不报 recovered。"""
        fresh_was_none = self.rx_fresh is None
        rx_now = self._rx_clock(rx_now_s)
        if fresh_was_none:
            self.rx_fresh = None
            stale = 0.0
        else:
            stale = max(0.0, rx_now - self.rx_fresh)
        timed_out = stale > self.timeout + 1e-9
        enabled_b = bool(self._en_known)
        prev_st = self.st
        prev_alm = 1 if prev_st in (2, 3, 4) else 0
        rel = ""
        if timed_out:
            self.st = 0
            self.onset = None
            self.rec_start = None
            self.last_good_t = None
            self._latch_rx0 = None
            if not enabled_b:
                dq = "regime_inactive"
                rel = "regime_exit" if prev_st in (2, 3, 4) else ""
            else:
                dq = "data_timeout"
                rel = "data_invalid_timeout" if prev_st != 0 else ""
        else:
            dq = "regime_inactive" if not enabled_b else self._dq_known
        out = {
            "state": self.st,
            "enabled": 1 if enabled_b else 0,
            "ch_valid": 0,
            "ts_ok": 0,
            "exceed": 0,
            "below_rel": 0,
            "alarm": 1 if self.st in (2, 3, 4) else 0,
            "retrigger": 0,
            "dur_s": 0.0,
            "recov_s": 0.0,
            "hold_s": 0.0,
            "rel": rel,
            "data_quality": dq,
            "diag_valid": 1 if dq == "ok" else 0,
        }
        return self._finish(out, rx_now, stale, prev_alm)

    def set_enabled(self, enabled, rx_now_s=None):
        """独立 regime 事件接口：与数据到达解耦，禁用立即退出并清链。"""
        enabled_b = bool(enabled)
        was_enabled = bool(self._en_known)
        self._en_known = enabled_b
        fresh_was_none = self.rx_fresh is None
        rx_now = self._rx_clock(rx_now_s)
        if fresh_was_none:
            self.rx_fresh = None
            stale = 0.0
        else:
            stale = max(0.0, rx_now - self.rx_fresh)
        prev_st = self.st
        prev_alm = 1 if prev_st in (2, 3, 4) else 0
        rel = ""
        if not enabled_b:
            self.st = 0
            self.onset = None
            self.rec_start = None
            self.last_good_t = None
            self._latch_rx0 = None
            dq = "regime_inactive"
            rel = "regime_exit" if prev_st in (2, 3, 4) else ""
        elif not was_enabled:
            self.st = 0
            self.onset = None
            self.rec_start = None
            self.last_good_t = None
            self._latch_rx0 = None
            dq = "regime_inactive"
        else:
            dq = "regime_inactive" if not enabled_b else self._dq_known
        out = {
            "state": self.st,
            "enabled": 1 if enabled_b else 0,
            "ch_valid": 0,
            "ts_ok": 0,
            "exceed": 0,
            "below_rel": 0,
            "alarm": 1 if self.st in (2, 3, 4) else 0,
            "retrigger": 0,
            "dur_s": 0.0,
            "recov_s": 0.0,
            "hold_s": 0.0,
            "rel": rel,
            "data_quality": dq,
            "diag_valid": 1 if dq == "ok" else 0,
        }
        return self._finish(out, rx_now, stale, prev_alm)


def _fuse_family_stream(names, ch_out_series, timestamps, expected_dt_s, do_attr):
    """Independent fusion per spec: OR of latched channel alarms, no duration accumulators."""
    n = len(timestamps)
    prev_states = [0] * len(names)
    last_active_valid = [None] * len(names)
    cur_eid = 0
    next_eid = 0
    last_ev_attr = "unknown_ambiguous"
    out = []
    for i in range(n):
        steps = [ch_out_series[c][i] for c in range(len(names))]
        ts_ok_row = all(s["ts_ok"] == 1 for s in steps)
        en_m = va_m = ex_m = ca_m = nc_m = 0
        rel_items = []
        for c, s in enumerate(steps):
            bit = 1 << c
            if s["enabled"]:
                en_m |= bit
            if s["enabled"] and s["ch_valid"]:
                va_m |= bit
            if s["exceed"]:
                ex_m |= bit
            if s["alarm"]:
                ca_m |= bit
            if s["state"] == 2:
                if s["ts_ok"] == 1 and s["enabled"] and s["ch_valid"]:
                    last_active_valid[c] = float(timestamps[i])
            if s["state"] == 2 and prev_states[c] in (0, 1):
                nc_m |= bit
            if s["rel"]:
                rel_items.append(f"{names[c]}:{s['rel']}")
            prev_states[c] = s["state"]

        # 独立事件编号不变量：与 ts_ok_row 解耦，新事件分配严格递增不复用 id，解除立即归零
        alm = 1 if ca_m != 0 else 0
        if alm and cur_eid == 0:
            next_eid += 1
            cur_eid = next_eid
        elif not alm:
            cur_eid = 0
        eid = cur_eid if alm else 0

        if not alm:
            fmode = 0
        else:
            rec_mask = 0
            t_f = float(timestamps[i]) if ts_ok_row else None
            if t_f is not None:
                for c in range(len(names)):
                    if last_active_valid[c] is not None and (t_f - last_active_valid[c]) <= expected_dt_s + 1e-9:
                        rec_mask |= (1 << c)
            fmode = 2 if bin(rec_mask).count("1") >= 2 else 1

        if do_attr:
            if not alm:
                attr = "none"
                last_ev_attr = "unknown_ambiguous"
            else:
                c_act = steps[0]["state"] == 2
                f_act = steps[1]["state"] == 2
                t_act = steps[2]["state"] == 2
                if not (c_act or f_act or t_act):
                    attr = last_ev_attr
                elif t_act and (c_act or f_act):
                    attr = "thermal_residual_ambiguous"
                elif t_act:
                    attr = "thermal_residual_ambiguous"
                elif c_act and not f_act:
                    attr = "filter_clogging"
                elif f_act and not c_act:
                    attr = "flow_anomaly"
                elif c_act and f_act:
                    attr = "hydraulic_compound_ambiguous"
                else:
                    attr = "unknown_ambiguous"
                last_ev_attr = attr
        else:
            attr = "none"

        out.append({
            "raw": 1 if ex_m != 0 else 0,
            "alarm": alm,
            "event_id": eid,
            "fusion_mode": fmode,
            "enabled_mask": en_m,
            "valid_mask": va_m,
            "exceed_mask": ex_m,
            "ch_alarm_mask": ca_m,
            "new_confirm_mask": nc_m,
            "rel": "|".join(rel_items),
            "valid_eval": 1 if (en_m == va_m and ts_ok_row) else 0,
            "attr": attr,
            "ts_ok_row": 1 if ts_ok_row else 0,
        })
    return out


def _fuse_nondata_tick(
    prev_states,
    last_ev_attr,
    ch_ticks,
    names,
    attribution=False,
    cur_event_id=0,
    next_event_id=0,
):
    """独立实现的非数据行（watchdog tick / regime event）融合。

    ts_ok_row 恒为 0：不刷新 last_active_valid_t，fusion_mode 只要锁存即为 1，
    事件编号照常分配/清零（与 ts_ok_row 解耦），归因沿用上次有效标签。
    返回融合字段并在附加键中点出更新后的 prev_states/事件编号状态。
    """
    prev = list(prev_states)
    en_m = va_m = ex_m = ca_m = act_m = nc_m = 0
    rel_items = []
    retrig_tot = 0
    states = [s["state"] for s in ch_ticks]
    for c, s in enumerate(ch_ticks):
        bit = 1 << c
        if s["enabled"]:
            en_m |= bit
        if s["enabled"] and s["ch_valid"]:
            va_m |= bit
        if s["exceed"]:
            ex_m |= bit
        if s["alarm"]:
            ca_m |= bit
        if s["state"] == 2:
            act_m |= bit
        if s["state"] == 2 and prev[c] in (0, 1):
            nc_m |= bit
        if s["rel"]:
            rel_items.append(f"{names[c]}:{s['rel']}")
        retrig_tot += int(s.get("retrigger", 0))
        prev[c] = s["state"]

    alm = 1 if ca_m != 0 else 0
    if not alm:
        cur_eid = 0
        nxt_eid = int(next_event_id)
    elif int(cur_event_id) == 0:
        nxt_eid = int(next_event_id) + 1
        cur_eid = nxt_eid
    else:
        nxt_eid = int(next_event_id)
        cur_eid = int(cur_event_id)
    eid = cur_eid if alm else 0
    fmode = 0 if not alm else 1

    if attribution:
        if not alm:
            attr = "none"
            last_attr = "unknown_ambiguous"
        else:
            c_act = states[0] == 2
            f_act = states[1] == 2
            t_act = states[2] == 2
            if not (c_act or f_act or t_act):
                attr = last_ev_attr
            elif t_act and (c_act or f_act):
                attr = "thermal_residual_ambiguous"
            elif t_act:
                attr = "thermal_residual_ambiguous"
            elif c_act and not f_act:
                attr = "filter_clogging"
            elif f_act and not c_act:
                attr = "flow_anomaly"
            elif c_act and f_act:
                attr = "hydraulic_compound_ambiguous"
            else:
                attr = "unknown_ambiguous"
            last_attr = attr
    else:
        attr = "none"
        last_attr = last_ev_attr

    return {
        "raw": 1 if ex_m != 0 else 0,
        "alarm": alm,
        "event_id": eid,
        "fusion_mode": fmode,
        "enabled_mask": en_m,
        "valid_mask": va_m,
        "exceed_mask": ex_m,
        "ch_alarm_mask": ca_m,
        "active_state_mask": act_m,
        "new_confirm_mask": nc_m,
        "rel": "|".join(rel_items),
        "retrig": retrig_tot,
        "attr": attr,
        "ts_ok_row": 0,
        "prev_states": prev,
        "last_ev_attr": last_attr,
        "cur_event_id": cur_eid,
        "next_event_id": nxt_eid,
    }


def _fuse_data_row(
    prev_states,
    last_active_valid,
    last_ev_attr,
    cur_event_id,
    next_event_id,
    t,
    ch_steps,
    do_attr=False,
    expected_dt_s=1.0,
    names=None,
):
    """独立实现的单数据行融合（供 R11-R2 随机交错差分使用；不参与既有 33,000 行审计路径）。"""
    prev = list(prev_states)
    lav = list(last_active_valid)
    names = list(names) if names is not None else [
        s.get("name", f"c{c}") for c, s in enumerate(ch_steps)
    ]
    ts_ok_row = all(s["ts_ok"] == 1 for s in ch_steps)
    en_m = va_m = ex_m = ca_m = act_m = nc_m = 0
    rel_items = []
    retrig_tot = 0
    states = [s["state"] for s in ch_steps]
    for c, s in enumerate(ch_steps):
        bit = 1 << c
        if s["enabled"]:
            en_m |= bit
        if s["enabled"] and s["ch_valid"]:
            va_m |= bit
        if s["exceed"]:
            ex_m |= bit
        if s["alarm"]:
            ca_m |= bit
        if s["state"] == 2:
            act_m |= bit
            if s["ts_ok"] == 1 and s["enabled"] and s["ch_valid"]:
                lav[c] = float(t)
        if s["state"] == 2 and prev[c] in (0, 1):
            nc_m |= bit
        if s["rel"]:
            rel_items.append(f"{names[c]}:{s['rel']}")
        retrig_tot += int(s.get("retrigger", 0))
        prev[c] = s["state"]

    alm = 1 if ca_m != 0 else 0
    if not alm:
        cur_eid = 0
        nxt_eid = int(next_event_id)
    elif int(cur_event_id) == 0:
        nxt_eid = int(next_event_id) + 1
        cur_eid = nxt_eid
    else:
        nxt_eid = int(next_event_id)
        cur_eid = int(cur_event_id)
    eid = cur_eid if alm else 0

    if not alm:
        fmode = 0
    else:
        rec_mask = 0
        t_f = (
            float(t)
            if (ts_ok_row and isinstance(t, (int, float)) and math.isfinite(t))
            else None
        )
        if t_f is not None:
            for c in range(len(ch_steps)):
                if lav[c] is not None and (t_f - lav[c]) <= float(expected_dt_s) + 1e-9:
                    rec_mask |= (1 << c)
        fmode = 2 if bin(rec_mask).count("1") >= 2 else 1

    if do_attr:
        if not alm:
            attr = "none"
            last_attr = "unknown_ambiguous"
        else:
            c_act = states[0] == 2
            f_act = states[1] == 2
            t_act = states[2] == 2
            if not (c_act or f_act or t_act):
                attr = last_ev_attr
            elif t_act and (c_act or f_act):
                attr = "thermal_residual_ambiguous"
            elif t_act:
                attr = "thermal_residual_ambiguous"
            elif c_act and not f_act:
                attr = "filter_clogging"
            elif f_act and not c_act:
                attr = "flow_anomaly"
            elif c_act and f_act:
                attr = "hydraulic_compound_ambiguous"
            else:
                attr = "unknown_ambiguous"
            last_attr = attr
    else:
        attr = "none"
        last_attr = last_ev_attr

    return {
        "raw": 1 if ex_m != 0 else 0,
        "alarm": alm,
        "event_id": eid,
        "fusion_mode": fmode,
        "enabled_mask": en_m,
        "valid_mask": va_m,
        "exceed_mask": ex_m,
        "ch_alarm_mask": ca_m,
        "active_state_mask": act_m,
        "new_confirm_mask": nc_m,
        "rel": "|".join(rel_items),
        "retrig": retrig_tot,
        "attr": attr,
        "ts_ok_row": 1 if ts_ok_row else 0,
        "prev_states": prev,
        "last_active_valid": lav,
        "last_ev_attr": last_attr,
        "cur_event_id": cur_eid,
        "next_event_id": nxt_eid,
    }


def _step_weights(ts, expected_dt_s, max_gap_s):
    w = []
    for i, t in enumerate(ts):
        if t is None or not isinstance(t, (int, float)) or not math.isfinite(t):
            w.append(0.0)
        elif i == 0:
            w.append(float(expected_dt_s))
        else:
            tp = ts[i - 1]
            if tp is None or not isinstance(tp, (int, float)) or not math.isfinite(tp):
                w.append(0.0)
            else:
                d = float(t) - float(tp)
                w.append(d if (d > 0.0 and d <= max_gap_s + 1e-9) else 0.0)
    return w


def _state_cover_weights(ts, expected_dt_s, max_gap_s):
    """独立编写的状态覆盖区间权重：[t[i], t[i+1]) 的覆盖长度（跳变空洞不扩张，最多标称周期）。"""
    out = []
    n = len(ts)
    edt = float(expected_dt_s)
    for i in range(n):
        t0 = ts[i]
        if t0 is None or not isinstance(t0, (int, float)) or not math.isfinite(t0):
            out.append(0.0)
            continue
        if i + 1 >= n:
            out.append(edt)
            continue
        t1 = ts[i + 1]
        if t1 is None or not isinstance(t1, (int, float)) or not math.isfinite(t1):
            out.append(0.0)
            continue
        dn = float(t1) - float(t0)
        if dn <= 0.0:
            out.append(0.0)
        elif dn <= max_gap_s + 1e-9:
            out.append(dn)
        else:
            out.append(min(edt, float(max_gap_s)))
    return out


def _runs_of(mask):
    res = []
    i = 0
    n = len(mask)
    while i < n:
        if mask[i]:
            j = i
            while j + 1 < n and mask[j + 1]:
                j += 1
            res.append((i, j))
            i = j + 1
        else:
            i += 1
    return res


def _mode_label(labels):
    non_empty = [lb for lb in labels if lb and lb != "none"]
    if not non_empty:
        return "none"
    cnt = Counter(non_empty)
    return sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def _slice_and_metrics(ts, fa, raw_s, alm_s, eid_s, fmode_s, ca_m_s, rel_s, rt_s, valid_s, ftype, fstart, edt, attr_s):
    """Independent event slicing + engineering metric computation from spec formulas."""
    n = len(ts)
    w = _step_weights(ts, edt, 1.5 * edt)
    w_st = _state_cover_weights(ts, edt, 1.5 * edt)

    # 1. Event slicing: strictly group maximal runs of equal positive event_id (never split by fault_active)
    events = []
    cur_id = None
    cur_start = 0
    expected_seq_eid = 0
    event_structure_ok = True
    for i in range(n):
        if alm_s[i] == 0:
            if eid_s[i] != 0:
                event_structure_ok = False
            if cur_id is not None:
                events.append((cur_start, i - 1, cur_id))
                cur_id = None
        else:
            if eid_s[i] <= 0:
                event_structure_ok = False
            if cur_id is None or eid_s[i] != cur_id:
                if cur_id is not None:
                    events.append((cur_start, i - 1, cur_id))
                cur_id = eid_s[i]
                cur_start = i
                expected_seq_eid += 1
                if eid_s[i] != expected_seq_eid:
                    event_structure_ok = False
    if cur_id is not None:
        events.append((cur_start, n - 1, cur_id))

    ev_records = []
    for (s, e, eid) in events:
        span_s = round(float(ts[e]) - float(ts[s]), 3)
        dur_s = round(sum(w_st[s : e + 1]), 3)
        fa_seg = fa[s : e + 1]
        if e + 1 < n:
            end_r = rel_s[e + 1] if rel_s[e + 1] else ""
        else:
            end_r = "end_of_record"
        ev_attr = _mode_label([attr_s[k] for k in range(s, e + 1)]) if attr_s is not None else "none"
        ev_records.append({
            "event_id": int(eid),
            "start_index": s,
            "end_index": e,
            "start_t": float(ts[s]),
            "end_t": float(ts[e]),
            "span_s": span_s,
            "duration_s": dur_s,
            "start_fault_active": bool(fa[s]),
            "end_fault_active": bool(fa[e]),
            "crosses_fault_boundary": (len(set(fa_seg)) > 1),
            "onset_class": "fault_alarm" if fa[s] else "false_alarm",
            "end_reason": end_r,
            "retrigger_count": int(sum(rt_s[s : e + 1])),
            "start_channel_mask": int(ca_m_s[s]),
            "fusion_mode_max": int(max(fmode_s[s : e + 1])),
            "overlaps_fault": bool(any(fa_seg)),
            "overlaps_normal": bool(any(not x for x in fa_seg)),
            "attribution_label": ev_attr,
        })

    normal_idx = [i for i in range(n) if not fa[i]]
    fault_idx = [i for i in range(n) if fa[i]]
    normal_dur = round(sum(w[i] for i in normal_idx), 3)
    fault_dur = round(sum(w[i] for i in fault_idx), 3)
    obs_dur = round(sum(w), 3)

    fa_pts = sum(1 for i in normal_idx if alm_s[i])
    far_pct = round((fa_pts / len(normal_idx) * 100.0) if normal_idx else 0.0, 2)
    fa_dur_w = sum(w_st[i] for i in normal_idx if alm_s[i])
    norm_st_total = sum(w_st[i] for i in normal_idx)
    far_tw = round((fa_dur_w / norm_st_total * 100.0) if norm_st_total > 0 else 0.0, 2)
    norm_valid = [i for i in normal_idx if valid_s[i]]
    far_vo = round(sum(1 for i in norm_valid if alm_s[i]) / len(norm_valid) * 100.0, 2) if norm_valid else None

    fa_evs = [e for e in ev_records if not e["start_fault_active"]]
    n_fa = len(fa_evs)
    fa_evh = round(n_fa / (normal_dur / 3600.0), 2) if normal_dur > 0 else 0.0
    fa_ov_norm = sum(1 for e in ev_records if e["overlaps_normal"])
    straddle = sum(1 for e in ev_records if e["crosses_fault_boundary"])

    fa_dur_s = round(fa_dur_w, 3)
    fa_dur_ratio = round(fa_dur_w / norm_st_total * 100.0, 2) if norm_st_total > 0 else 0.0
    fa_tot_span = round(sum(e["span_s"] for e in fa_evs), 3)
    fa_mean_span = round(fa_tot_span / n_fa, 3) if n_fa else None

    a_count = len(ev_records)
    open_end = 1 if (ev_records and ev_records[-1]["end_index"] == n - 1) else 0
    rel_count = a_count - open_end
    rises = sum(1 for i in range(n) if alm_s[i] and (i == 0 or not alm_s[i - 1]))
    alarm_all_evh = round(a_count / (obs_dur / 3600.0), 2) if obs_dur > 0 else 0.0
    zero_span = sum(1 for e in ev_records if e["span_s"] < 1e-9)
    fa_zero_span = sum(1 for e in fa_evs if e["span_s"] < 1e-9)

    f_segs = _runs_of(fa)
    n_segs = _runs_of([not b for b in fa])
    in_seg_ev = [[e for e in ev_records if s0 <= e["start_index"] <= e1] for (s0, e1) in f_segs]
    rec_cnt = sum(len(v) - 1 for v in in_seg_ev if len(v) > 1)
    rec_hr = round(rec_cnt / (fault_dur / 3600.0), 2) if fault_dur > 0 else 0.0
    fa_rec = 0
    for (s0, e1) in n_segs:
        cnt = sum(1 for e in ev_records if s0 <= e["start_index"] <= e1)
        if cnt > 1:
            fa_rec += (cnt - 1)

    det_segs = sum(1 for v in in_seg_ev if len(v) > 0)
    ft_tot = len(f_segs)
    ft_miss = ft_tot - det_segs
    ev_mdr = round(100.0 * ft_miss / ft_tot, 2) if ft_tot else None
    det_flag = (det_segs > 0) if ft_tot > 0 else False

    pre_fault_act = bool(alm_s[fault_idx[0] - 1]) if (fault_idx and fault_idx[0] > 0) else False
    pre_fault_eid = int(eid_s[fault_idx[0] - 1]) if (fault_idx and fault_idx[0] > 0) else 0

    first_ex = None
    any_alm_delay = None
    conf_delay = None
    if fault_idx:
        for i in fault_idx:
            if raw_s[i]:
                first_ex = round(float(ts[i]) - float(fstart if fstart is not None else ts[i]), 3)
                break
        for i in fault_idx:
            if alm_s[i]:
                any_alm_delay = round(float(ts[i]) - float(fstart if fstart is not None else ts[i]), 3)
                break

    missed = []
    pre_mask = False
    first_new_conf = None
    for k, (s0, e0) in enumerate(f_segs):
        b_t = float(fstart) if fstart is not None else float(ts[s0])
        if in_seg_ev[k]:
            d_c = round(float(ts[in_seg_ev[k][0]["start_index"]]) - b_t, 3)
            if first_new_conf is None:
                first_new_conf = d_c
            if conf_delay is None:
                conf_delay = d_c
        else:
            if alm_s[s0]:
                pre_mask = True
            missed.append({
                "start_t": float(ts[s0]),
                "end_t": float(ts[e0]),
                "duration_s": round(sum(w[s0 : e0 + 1]), 3),
            })

    if fault_idx:
        pt_mdr = round(sum(1 for i in fault_idx if not alm_s[i]) / len(fault_idx) * 100.0, 2)
        fault_st_total = sum(w_st[i] for i in fault_idx)
        pt_mdr_tw = round(sum(w_st[i] for i in fault_idx if not alm_s[i]) / fault_st_total * 100.0, 2) if fault_st_total > 0 else 0.0
        fv = [i for i in fault_idx if valid_s[i]]
        pt_mdr_vo = round(sum(1 for i in fv if not alm_s[i]) / len(fv) * 100.0, 2) if fv else None
        miss_inv = sum(1 for i in fault_idx if not valid_s[i])
        miss_hold = sum(1 for i in fault_idx if (not valid_s[i]) and alm_s[i])
    else:
        pt_mdr = pt_mdr_tw = pt_mdr_vo = None
        miss_inv = miss_hold = 0

    norm_miss_hold = sum(1 for i in normal_idx if (not valid_s[i]) and alm_s[i])

    m = {
        "normal_duration_s": normal_dur,
        "fault_duration_s": fault_dur,
        "observed_duration_s": obs_dur,
        "point_far_pct": far_pct,
        "point_far_time_weighted_pct": far_tw,
        "point_far_valid_obs_pct": far_vo,
        "false_alarm_events": n_fa,
        "false_alarm_events_per_hour": fa_evh,
        "false_alarm_events_overlap_normal": fa_ov_norm,
        "boundary_straddling_events": straddle,
        "false_alarm_duration_s": fa_dur_s,
        "false_alarm_duration_ratio_pct": fa_dur_ratio,
        "false_alarm_mean_span_s": fa_mean_span,
        "false_alarm_total_span_s": fa_tot_span,
        "alarm_count": a_count,
        "release_count": rel_count,
        "open_at_end_count": open_end,
        "new_alarm_rising_edges": rises,
        "alarm_events_per_hour_all": alarm_all_evh,
        "zero_span_event_count": zero_span,
        "false_alarm_zero_span_count": fa_zero_span,
        "alarm_recurrence_count": rec_cnt,
        "alarm_recurrence_per_hour": rec_hr,
        "false_alarm_recurrence_count": fa_rec,
        "chatter_retrigger_count": int(sum(rt_s)),
        "pre_fault_alarm_active": pre_fault_act,
        "pre_fault_alarm_event_id": pre_fault_eid,
        "pre_fault_alarm_masking": pre_mask,
        "valid_eval_points": sum(1 for x in valid_s if x),
        "valid_eval_normal_points": len(norm_valid),
        "valid_eval_fault_points": sum(1 for i in fault_idx if valid_s[i]) if fault_idx else 0,
        "normal_missing_held_alarm_points": norm_miss_hold,
        "first_exceed_delay_s": first_ex,
        "any_alarm_first_delay_s": any_alm_delay,
        "confirm_delay_s": conf_delay,
        "alarm_confirmation_delay_s": conf_delay,
        "point_mdr_pct": pt_mdr,
        "point_mdr_time_weighted_pct": pt_mdr_tw,
        "point_mdr_valid_obs_pct": pt_mdr_vo,
        "event_mdr_pct": ev_mdr,
        "detected": det_flag,
        "fault_episodes_total": ft_tot,
        "fault_episodes_detected": det_segs,
        "fault_episodes_missed": ft_miss,
        "missing_invalid_eval_points": miss_inv,
        "missing_held_alarm_points": miss_hold,
        "missed_fault_episodes": missed,
        "fault_overlap_events": sum(1 for e in ev_records if e["overlaps_fault"]),
    }

    if attr_s is not None and fault_idx:
        lbls = [attr_s[i] for i in fault_idx if alm_s[i] and attr_s[i] != "none"]
        top_lb = _mode_label(lbls) if lbls else "none"
        m["attribution_label"] = top_lb
        m["attribution_exact_match"] = (top_lb == ftype)
        m["attribution_uncertain"] = top_lb.endswith("_ambiguous")
        m["uncertain_point_ratio_pct"] = round(sum(1 for lb in lbls if lb.endswith("_ambiguous")) / len(lbls) * 100.0, 2) if lbls else None
        f_evs = [e for e in ev_records if e["overlaps_fault"]]
        m["uncertain_event_ratio_pct"] = (
            round(sum(1 for e in f_evs if str(e["attribution_label"]).endswith("_ambiguous")) / len(f_evs) * 100.0, 2)
            if f_evs else None
        )
        m["fault_event_exact_match_count"] = sum(1 for e in f_evs if e["attribution_label"] == ftype)

    return m, ev_records, event_structure_ok


def _aggregate_independent(per_seed_metrics, fault_type):
    """Independent aggregation of 5-seed method metrics per R11-R1 spec."""
    n_seeds = len(per_seed_metrics)
    ms = per_seed_metrics

    def mean2(vals):
        m, _ = _pop_mean_std(vals)
        return round(m, 2)

    def std2(vals):
        _, s = _pop_mean_std(vals)
        return round(s, 2)

    def worst2(vals):
        return round(max(vals), 2)

    def m_none(vals):
        vv = [v for v in vals if v is not None]
        return round(sum(vv) / len(vv), 2) if vv else None

    far_vals = [x["point_far_pct"] for x in ms]
    evh_vals = [x["false_alarm_events_per_hour"] for x in ms]
    fa_cnt = [x["false_alarm_events"] for x in ms]
    al_cnt = [x["alarm_count"] for x in ms]
    fa_dur = [x["false_alarm_duration_s"] for x in ms]

    out = {
        "n_seeds": n_seeds,
        "point_far_pct_mean": mean2(far_vals),
        "point_far_pct_std": std2(far_vals),
        "point_far_pct_worst": worst2(far_vals),
        "point_far_pct_min": round(min(far_vals), 2),
        "point_far_pct_per_seed": list(far_vals),
        "point_far_time_weighted_pct_mean": m_none([x["point_far_time_weighted_pct"] for x in ms]),
        "point_far_valid_obs_pct_mean": m_none([x["point_far_valid_obs_pct"] for x in ms]),
        "false_alarm_events_mean": mean2(fa_cnt),
        "false_alarm_events_std": std2(fa_cnt),
        "false_alarm_events_worst": max(fa_cnt),
        "false_alarm_events_per_seed": list(fa_cnt),
        "false_alarm_events_per_hour_mean": mean2(evh_vals),
        "false_alarm_events_per_hour_std": std2(evh_vals),
        "false_alarm_events_per_hour_worst": worst2(evh_vals),
        "false_alarm_events_per_hour_min": round(min(evh_vals), 2),
        "false_alarm_events_per_hour_per_seed": list(evh_vals),
        "false_alarm_events_overlap_normal_total": sum(x["false_alarm_events_overlap_normal"] for x in ms),
        "boundary_straddling_events_total": sum(x["boundary_straddling_events"] for x in ms),
        "false_alarm_duration_s_mean": mean2(fa_dur),
        "false_alarm_duration_s_std": std2(fa_dur),
        "false_alarm_duration_s_worst": worst2(fa_dur),
        "false_alarm_duration_s_per_seed": list(fa_dur),
        "false_alarm_duration_ratio_pct_mean": m_none([x["false_alarm_duration_ratio_pct"] for x in ms]),
        "false_alarm_duration_ratio_pct_worst": max(x["false_alarm_duration_ratio_pct"] for x in ms),
        "false_alarm_mean_span_s_mean": m_none([x["false_alarm_mean_span_s"] for x in ms]),
        "alarm_count_mean": mean2(al_cnt),
        "alarm_count_std": std2(al_cnt),
        "alarm_count_worst": max(al_cnt),
        "alarm_count_per_seed": list(al_cnt),
        "alarm_count_total": sum(al_cnt),
        "release_count_total": sum(x["release_count"] for x in ms),
        "open_at_end_count_total": sum(x["open_at_end_count"] for x in ms),
        "alarm_events_per_hour_all_mean": m_none([x["alarm_events_per_hour_all"] for x in ms]),
        "zero_span_event_count_total": sum(x["zero_span_event_count"] for x in ms),
        "false_alarm_zero_span_count_total": sum(x["false_alarm_zero_span_count"] for x in ms),
        "alarm_recurrence_count_total": sum(x["alarm_recurrence_count"] for x in ms),
        "alarm_recurrence_per_hour_mean": m_none([x["alarm_recurrence_per_hour"] for x in ms]),
        "alarm_recurrence_per_hour_worst": max(x["alarm_recurrence_per_hour"] for x in ms),
        "false_alarm_recurrence_count_total": sum(x["false_alarm_recurrence_count"] for x in ms),
        "chatter_retrigger_count_total": sum(x["chatter_retrigger_count"] for x in ms),
        "normal_missing_held_alarm_points_total": sum(x["normal_missing_held_alarm_points"] for x in ms),
        "missing_held_alarm_points_total": sum(x["missing_held_alarm_points"] for x in ms),
        "missing_invalid_eval_points_total": sum(x["missing_invalid_eval_points"] for x in ms),
    }

    if fault_type != "none":
        fd = [x["first_exceed_delay_s"] for x in ms if x["first_exceed_delay_s"] is not None]
        cd = [x["confirm_delay_s"] for x in ms if x["confirm_delay_s"] is not None]
        pm = [x["point_mdr_pct"] for x in ms]
        n_det = sum(1 for x in ms if x["detected"])
        out["detected_events"] = n_det
        out["total_events"] = n_seeds
        out["event_mdr_pct"] = round((n_seeds - n_det) / n_seeds * 100.0, 2)
        out["point_mdr_pct_mean"] = mean2(pm)
        out["point_mdr_pct_std"] = std2(pm)
        out["point_mdr_pct_worst"] = worst2(pm)
        out["point_mdr_pct_per_seed"] = list(pm)
        out["point_mdr_time_weighted_pct_mean"] = m_none([x["point_mdr_time_weighted_pct"] for x in ms])
        out["point_mdr_valid_obs_pct_mean"] = m_none([x["point_mdr_valid_obs_pct"] for x in ms])
        out["conditional_first_exceed_delay_s_mean"] = mean2(fd) if fd else None
        out["conditional_first_exceed_delay_s_std"] = std2(fd) if fd else None
        out["conditional_first_exceed_delay_s_worst"] = worst2(fd) if fd else None
        out["first_exceed_delay_s_per_seed"] = [x["first_exceed_delay_s"] for x in ms]
        out["conditional_confirm_delay_s_mean"] = mean2(cd) if cd else None
        out["conditional_confirm_delay_s_std"] = std2(cd) if cd else None
        out["conditional_confirm_delay_s_worst"] = worst2(cd) if cd else None
        out["confirm_delay_s_per_seed"] = [x["confirm_delay_s"] for x in ms]
        out["alarm_confirmation_delay_s_mean"] = out["conditional_confirm_delay_s_mean"]
        out["pre_fault_alarm_masking_seeds"] = sum(1 for x in ms if x["pre_fault_alarm_masking"])
        out["fault_episodes_total_sum"] = sum(x["fault_episodes_total"] for x in ms)
        out["fault_episodes_detected_sum"] = sum(x["fault_episodes_detected"] for x in ms)
        out["fault_episodes_missed_sum"] = sum(x["fault_episodes_missed"] for x in ms)

    if any("attribution_label" in x for x in ms) and fault_type != "none":
        n_exact = sum(1 for x in ms if x.get("attribution_exact_match"))
        n_unc = sum(1 for x in ms if x.get("attribution_uncertain"))
        labels = [x.get("attribution_label", "none") for x in ms]
        out["attribution_accuracy_pct"] = round(n_exact / n_seeds * 100.0, 2)
        out["uncertain_attribution_rate_pct"] = round(n_unc / n_seeds * 100.0, 2)
        out["attribution_labels"] = labels
        lbl_counts = {}
        for lb in labels:
            lbl_counts[lb] = lbl_counts.get(lb, 0) + 1
        out["attribution_label_counts"] = lbl_counts
        f_ev_tot = sum(x["fault_overlap_events"] for x in ms)
        f_ev_exact = sum(x["fault_event_exact_match_count"] for x in ms)
        out["event_attribution_accuracy_pct"] = round(100.0 * f_ev_exact / f_ev_tot, 2) if f_ev_tot > 0 else None
        out["uncertain_point_ratio_pct_mean"] = m_none([x.get("uncertain_point_ratio_pct") for x in ms])
        out["uncertain_event_ratio_pct_mean"] = m_none([x.get("uncertain_event_ratio_pct") for x in ms])

    return out


def _recompute_scores_and_enables(rows, fs, frozen, margin_meta):
    """Independent EWMA/T2/physics score recomputation directly from CSV raw sensor columns."""
    dt = 1.0 / fs
    max_gap = margin_meta["maxGapFactor"] * dt
    tau = margin_meta["ewmaTauS"]
    decay_tau = margin_meta["decayTauS"]

    m2 = frozen["m2"]
    m3 = frozen["m3"]
    m4 = frozen["m4"]
    cov_inv = m2["cov_inv"]
    means = m2["means"]
    stds = m2["stds"]

    e_t2 = 0.0
    e3_dp = e3_q = e3_tb = 0.0
    e4_r = e4_q = e4_tb = 0.0
    r0_b = rows[0]["bearing_temp"]
    tb_obs = r0_b if r0_b is not None else rows[0]["oil_temp"] + 4.0
    last_tb = tb_obs
    hw_t = None

    scores = {k: [] for k in STATIC_CHANNEL_SPEC}
    enables = {k: [] for k in STATIC_CHANNEL_SPEC}
    valid_data = {k: [] for k in STATIC_CHANNEL_SPEC}

    for r in rows:
        t = r["t"]
        ts_ok = t is not None and math.isfinite(t) and (hw_t is None or t > hw_t)
        dt_step = (t - hw_t) if (ts_ok and hw_t is not None) else dt
        gap_j = ts_ok and hw_t is not None and dt_step > max_gap + 1e-9
        if ts_ok:
            hw_t = t
        do_ew = ts_ok and not gap_j

        tb_raw = r["bearing_temp"]
        tb_v = last_tb if tb_raw is None else tb_raw
        if tb_raw is not None:
            last_tb = tb_raw
        rpm = r["rpm"]
        flow = r["flow"]
        mu = r["mu_est_mpas"]
        running = rpm > 10.0
        en3 = running and flow > 1.0
        en4 = running and flow > 1.0 and mu > 1.0

        if do_ew:
            a = 1.0 - math.exp(-dt_step / tau)
            dec = math.exp(-dt_step / decay_tau)

            if running:
                vec = [rpm, r["torque"], r["oil_temp"], r["p_pump"], r["p_post"], r["delta_p"], flow, tb_v]
                z = [(vec[j] - means[j]) / stds[j] for j in range(8)]
                t2_val = 0.0
                for ii in range(8):
                    rs = 0.0
                    for jj in range(8):
                        rs += cov_inv[ii][jj] * z[jj]
                    t2_val += z[ii] * rs
                e_t2 = (1.0 - a) * e_t2 + a * t2_val
            else:
                e_t2 *= dec

            if en3:
                qp = P_Q_PER_RPM * rpm
                dpp = P_R0_FILTER * mu * qp
                zdp = (r["delta_p"] - dpp) / max(0.18, 0.14 * dpp)
                zq = (flow - qp) / m3["q_std"]
                tbs = r["oil_temp"] + 0.18 * rpm
                ztb = (tb_v - tbs - m3["m3_tb_mean"]) / m3["m3_tb_std"]
                e3_dp = (1.0 - a) * e3_dp + a * zdp
                e3_q = (1.0 - a) * e3_q + a * zq
                e3_tb = (1.0 - a) * e3_tb + a * ztb
            else:
                e3_dp *= dec
                e3_q *= dec
                e3_tb *= dec

            heat = P_K_HEAT_MECH * rpm * (r["torque"] / 55.0) + P_K_HEAT_VISC * mu * (rpm / 80.0) ** 2
            hc = P_H_COOL_BASE + P_H_COOL_FLOW * flow
            tb_obs = tb_obs + dt_step * (heat - hc * (tb_obs - r["oil_temp"]) - P_H_AMB * (tb_obs - P_T_AMB))
            if tb_raw is not None:
                ztbp = (tb_raw - tb_obs - m4["tb_mean"]) / m4["tb_std"]
                e4_tb = (1.0 - a) * e4_tb + a * ztbp

            if en4:
                reff = r["delta_p"] / (mu * flow)
                zr = (reff - m4["r_mean"]) / m4["r_std"]
                zq4 = (flow - P_Q_PER_RPM * rpm - m4["q_mean"]) / m4["q_std"]
                e4_r = (1.0 - a) * e4_r + a * zr
                e4_q = (1.0 - a) * e4_q + a * zq4
            else:
                e4_r *= dec
                e4_q *= dec

        vals = {
            "m1_dp": (r["delta_p"], True, True),
            "m1_tb": (tb_raw if tb_raw is not None else None, True, tb_raw is not None),
            "m1_flow": (flow, running, True),
            "m1_ppost": (r["p_post"], running, True),
            "m2_t2": (e_t2, running, tb_raw is not None),
            "m3_dp": (e3_dp, en3, True),
            "m3_q": (-e3_q, en3, True),
            "m3_tb": (e3_tb, en3, tb_raw is not None),
            "m4_clog": (e4_r, en4, True),
            "m4_flow": (-e4_q, en4, True),
            "m4_tb": (e4_tb, True, tb_raw is not None),
        }
        for k, (sc, en, dv) in vals.items():
            scores[k].append(sc)
            enables[k].append(en)
            valid_data[k].append(dv)

    return scores, enables, valid_data


def _check_config_and_splits(summary: dict, col: _MismatchCollector) -> bool:
    ok_flag = True

    def fail(msg):
        nonlocal ok_flag
        ok_flag = False
        col.add("config_integrity", msg)

    if summary.get("phase") != "Content-R11-R1":
        fail(f"phase mismatch: {summary.get('phase')!r}")
    if summary.get("schemaVersion") != 3:
        fail(f"schemaVersion != 3: {summary.get('schemaVersion')!r}")
    if summary.get("dataNature") != "synthetic_physics_informed_simulation":
        fail("dataNature not marked synthetic_physics_informed_simulation")

    sp = summary.get("splits", {})
    if sp.get("trainSeeds") != EXPECTED_TRAIN_SEEDS:
        fail(f"TRAIN_SEEDS altered: {sp.get('trainSeeds')}")
    if sp.get("calibrationSeeds") != EXPECTED_CALIB_SEEDS:
        fail(f"CALIB_SEEDS altered: {sp.get('calibrationSeeds')}")
    if sp.get("testSeeds") != EXPECTED_TEST_SEEDS:
        fail(f"TEST_SEEDS altered: {sp.get('testSeeds')}")

    smc = summary.get("stateMachineConfig", {})
    if smc.get("persistDurationS") != 3.0:
        fail(f"persistDurationS altered from 3.0: {smc.get('persistDurationS')}")
    if smc.get("calibMarginFactor") != 1.06:
        fail(f"calibMarginFactor altered from 1.06: {smc.get('calibMarginFactor')}")
    if smc.get("maxGapFactor") != 1.5:
        fail(f"maxGapFactor altered from 1.5: {smc.get('maxGapFactor')}")

    pc_expected = {
        "R0_FILTER_NOM": P_R0_FILTER,
        "Q_PER_RPM_NOM": P_Q_PER_RPM,
        "K_HEAT_BEARING_MECH": P_K_HEAT_MECH,
        "K_HEAT_BEARING_VISC": P_K_HEAT_VISC,
        "H_COOL_BASE": P_H_COOL_BASE,
        "H_COOL_FLOW": P_H_COOL_FLOW,
        "H_AMB_NOM": P_H_AMB,
        "T_AMB_NOM": P_T_AMB,
    }
    pc_got = smc.get("physicsConstants", {})
    for k, v in pc_expected.items():
        if k not in pc_got or not _eq(pc_got[k], v):
            fail(f"physics constant {k} altered: got={pc_got.get(k)} expected={v}")

    ft = summary.get("frozenThresholds1Hz", {})
    if ft.get("persist_duration_s") != 3.0 or ft.get("ewma_tau_s") != 4.0:
        fail("frozenThresholds1Hz persistence or EWMA tau altered")
    if ft.get("m1") != EXPECTED_R11R_M1_FIXED:
        fail(f"M1 fixed thresholds altered vs frozen R11-R values: {ft.get('m1')}")

    fmod = summary.get("frozenModelParameters1Hz")
    if not isinstance(fmod, dict):
        fail("Missing frozenModelParameters1Hz required for independent score recomputation")
        return False
    if fmod.get("persist_duration_s") != ft.get("persist_duration_s") or fmod.get("ewma_tau_s") != ft.get("ewma_tau_s"):
        fail("frozenModelParameters1Hz inconsistent with frozenThresholds1Hz")
    if fmod.get("m1") != ft.get("m1"):
        fail("frozenModelParameters1Hz.m1 differs from frozenThresholds1Hz.m1")
    if fmod.get("m2", {}).get("t2_thresh") != ft.get("m2_t2_thresh"):
        fail("frozenModelParameters1Hz.m2.t2_thresh differs from frozenThresholds1Hz.m2_t2_thresh")
    for key_f, short_f, jkeys in (("m3", "m3", ("dp_thresh", "q_thresh", "tb_thresh")), ("m4", "m4", ("r_thresh", "q_thresh", "tb_thresh"))):
        for jk in jkeys:
            if fmod.get(key_f, {}).get(jk) != ft.get(short_f, {}).get(jk):
                fail(f"frozenModelParameters1Hz.{key_f}.{jk} differs from frozenThresholds1Hz.{short_f}.{jk}")

    # Verify channelConfig thresholds match frozenModelParameters1Hz independently
    m1m = fmod["m1"]
    expected_enter = {
        "m1_dp": m1m["dp_max"], "m1_tb": m1m["tb_max"], "m1_flow": m1m["flow_min_running"], "m1_ppost": m1m["ppost_min_running"],
        "m2_t2": fmod["m2"]["t2_thresh"],
        "m3_dp": fmod["m3"]["dp_thresh"], "m3_q": fmod["m3"]["q_thresh"], "m3_tb": fmod["m3"]["tb_thresh"],
        "m4_clog": fmod["m4"]["r_thresh"], "m4_flow": fmod["m4"]["q_thresh"], "m4_tb": fmod["m4"]["tb_thresh"],
    }
    ch_cfg = smc.get("channelConfig", [])
    if len(ch_cfg) != 11:
        fail(f"Expected 11 channels in channelConfig, got {len(ch_cfg)}")
    cfg_by_prefix = {c.get("prefix"): c for c in ch_cfg}
    for pref, (fam, mode, en_rule, needs_tb) in STATIC_CHANNEL_SPEC.items():
        cc = cfg_by_prefix.get(pref)
        if cc is None:
            fail(f"channelConfig missing {pref}")
            continue
        if cc.get("mode") != mode or cc.get("enabledRule") != en_rule or cc.get("needsTb") != needs_tb or cc.get("family") != fam:
            fail(f"channelConfig metadata mismatch for {pref}: {cc}")
        eth = cc.get("enterTh")
        rth = cc.get("releaseTh")
        if not _eq(eth, expected_enter[pref]):
            fail(f"{pref} enterTh {eth} != frozen parameter {expected_enter[pref]}")
        exp_rth = (eth * 1.06) if mode == "lt" else (eth / 1.06)
        if not _eq(rth, exp_rth):
            fail(f"{pref} releaseTh {rth} != spec hysteresis formula {exp_rth}")

    return ok_flag


def audit_pointwise_evidence(case_dir: Path = CASE_DIR) -> dict:
    case_dir = Path(case_dir)
    col = _MismatchCollector()

    try:
        summary = json.loads((case_dir / "results_summary.json").read_text(encoding="utf-8"))
    except Exception as exc:  # pragma: no cover - corruption path
        return {
            "ok": False,
            "independentOfSimulator": True,
            "pointwiseRowsAudited": 0,
            "perSeedMethodChecks": 0,
            "aggregatedMethodChecks": 0,
            "mismatchCount": 1,
            "mismatches": [f"Failed to parse results_summary.json: {exc}"],
            "categoryCounts": {**ALL_CATEGORIES, "config_integrity": 1},
            "categorySamples": {},
            "checksPerformed": {},
        }

    cfg_ok = _check_config_and_splits(summary, col)
    smc = summary.get("stateMachineConfig", {})
    margin_meta = {
        "maxGapFactor": smc.get("maxGapFactor", 1.5),
        "ewmaTauS": smc.get("ewmaTauS", 4.0),
        "decayTauS": smc.get("decayTauS", 10.0),
    }
    margin = smc.get("calibMarginFactor", 1.06)
    persist_s = smc.get("persistDurationS", 3.0)
    frozen = summary.get("frozenModelParameters1Hz", {})

    ch_cfg_list = smc.get("channelConfig", [])
    ch_cfg_map = {c.get("prefix"): c for c in ch_cfg_list}

    # Family -> ordered prefix list from static spec order (m1: 4, m2: 1, m3: 3, m4: 3)
    fam_prefixes = {
        "m1": ["m1_dp", "m1_tb", "m1_flow", "m1_ppost"],
        "m2": ["m2_t2"],
        "m3": ["m3_dp", "m3_q", "m3_tb"],
        "m4": ["m4_clog", "m4_flow", "m4_tb"],
    }

    grouped = defaultdict(list)
    total_rows = 0
    pw_path = case_dir / "pointwise_alarms_1hz.csv.gz"
    if not pw_path.exists():
        col.add("pointwise_structure", f"Missing pointwise evidence file: pointwise_alarms_1hz.csv.gz")
    else:
        try:
            with gzip.open(pw_path, mode="rt", encoding="utf-8", newline="") as f:
                reader = csv.DictReader(f)
                required_cols = set(["seed", "scenario", "t", "fault_active", "fault_type", "fault_start_s", "m4_attr"])
                for k in STATIC_CHANNEL_SPEC:
                    required_cols.update(f"{k}_{suf}" for suf in ("score", "state", "dur", "recov", "hold", "flags"))
                for fam in fam_prefixes:
                    required_cols.update(
                        f"{fam}_{suf}" for suf in (
                            "raw", "alarm", "event_id", "fusion_mode", "enabled_mask", "valid_mask",
                            "exceed_mask", "ch_alarm_mask", "new_confirm_mask", "rel", "valid_eval",
                        )
                    )
                header_set = set(reader.fieldnames or [])
                missing_cols = sorted(required_cols - header_set)
                if missing_cols:
                    col.add("pointwise_structure", f"Missing pointwise CSV columns ({len(missing_cols)}): {missing_cols[:10]}")
                else:
                    for row in reader:
                        total_rows += 1
                        try:
                            grouped[(row["scenario"], _fint(row["seed"]))].append(row)
                        except Exception as exc:
                            col.add("pointwise_structure", f"Bad row key at row {total_rows}: {exc}")
        except Exception as exc:
            col.add("pointwise_structure", f"Failed to read pointwise_alarms_1hz.csv.gz: {exc}")

    expected_runs_list = summary.get("perSeedRuns1Hz", [])
    expected_runs = {(r["scenario"], r["seed"]): r for r in expected_runs_list}
    if len(expected_runs) != len(expected_runs_list):
        col.add("pointwise_structure", "Duplicate (scenario, seed) entries in perSeedRuns1Hz")

    expected_agg_list = summary.get("scenariosAggregated", [])
    expected_agg = {r["scenario"]: r for r in expected_agg_list}

    if len(grouped.keys()) != len(expected_runs.keys()) or set(grouped.keys()) != set(expected_runs.keys()):
        col.add("pointwise_structure", f"Pointwise (scenario, seed) group set mismatch: got {len(grouped)} groups vs expected {len(expected_runs)}")

    checked_per_seed = 0
    checked_agg = 0
    all_run_recs = {}
    audit_event_rows = []

    expected_keys_ordered = []
    for exp0 in expected_runs_list:
        expected_keys_ordered.append((exp0["scenario"], exp0["seed"]))
    for (sc_name, seed) in expected_keys_ordered:
        exp = expected_runs.get((sc_name, seed))
        rows = grouped.get((sc_name, seed))
        if exp is None or not cfg_ok or rows is None:
            continue
        n = len(rows)
        if n != 600:
            col.add("pointwise_structure", f"({sc_name}, seed={seed}) expected 600 rows at nominal 1 Hz, got {n}")
        try:
            ts = [_fnum(r["t"]) for r in rows]
            fa = [_fint(r["fault_active"]) == 1 for r in rows]
            raw_rows = []
            for r in rows:
                raw_rows.append({
                    "t": _fnum(r["t"]),
                    "rpm": _fnum(r["rpm"]),
                    "torque": _fnum(r["torque"]),
                    "oil_temp": _fnum(r["oil_temp"]),
                    "mu_est_mpas": _fnum(r["mu_est_mpas"]),
                    "p_pump": _fnum(r["p_pump"]),
                    "p_post": _fnum(r["p_post"]),
                    "delta_p": _fnum(r["delta_p"]),
                    "flow": _fnum(r["flow"]),
                    "bearing_temp": _fnum(r["bearing_temp"], allow_blank=True),
                })
        except Exception as exc:
            col.add("pointwise_structure", f"Invalid numeric raw data in ({sc_name}, {seed}): {exc}")
            continue

        fs = exp["fs"]
        dt = 1.0 / fs
        fault_start = exp["fault_start_s"]
        fault_type = exp["fault_type"]
        run_ctx = f"({sc_name}, seed={seed})"

        scores, enables, valid_data = _recompute_scores_and_enables(raw_rows, fs, frozen, margin_meta)

        ch_steps_for_fusion = {}
        for pref, (_, mode, en_rule, needs_tb) in STATIC_CHANNEL_SPEC.items():
            eth = ch_cfg_map[pref]["enterTh"]
            sm = _AuditChannelSM(eth, mode, persist_s, dt, margin, smc.get("maxGapFactor", 1.5))
            steps_series = []
            for i in range(n):
                sc = scores[pref][i]
                en = enables[pref][i]
                dv = valid_data[pref][i]
                s_out = sm.update(ts[i], en, dv, sc)
                steps_series.append(s_out)

                r = rows[i]
                csv_sc = r[f"{pref}_score"]
                if sc is None:
                    if csv_sc != "":
                        col.add("channel_score", f"{run_ctx} {pref}[i={i}] score expected blank (missing), CSV={csv_sc!r}")
                else:
                    if csv_sc == "" or not _eq(sc, float(csv_sc), tol=1e-9):
                        col.add("channel_score", f"{run_ctx} {pref}[i={i}] score audit={sc} CSV={csv_sc!r}")
                if _fint(r[f"{pref}_state"]) != s_out["state"]:
                    col.add("channel_state", f"{run_ctx} {pref}[i={i}] state audit={s_out['state']} CSV={r[f'{pref}_state']}")
                for suf, key in (("dur", "dur_s"), ("recov", "recov_s"), ("hold", "hold_s")):
                    if not _eq(_fnum(r[f"{pref}_{suf}"]), s_out[key], tol=1e-6):
                        col.add("channel_duration", f"{run_ctx} {pref}_{suf}[i={i}] audit={s_out[key]} CSV={r[f'{pref}_{suf}']}")
                flg = (
                    (1 if s_out["enabled"] else 0) << 0
                    | (1 if s_out["ch_valid"] else 0) << 1
                    | (s_out["ts_ok"] << 2)
                    | (s_out["exceed"] << 3)
                    | (s_out["below_rel"] << 4)
                    | (s_out["alarm"] << 5)
                    | (s_out["retrigger"] << 6)
                )
                if _fint(r[f"{pref}_flags"]) != flg:
                    col.add("channel_flags", f"{run_ctx} {pref}[i={i}] flags audit={flg} CSV={r[f'{pref}_flags']}")

            ch_steps_for_fusion[pref] = steps_series

        run_rec = {"scenario": sc_name, "seed": seed, "methods": {}}
        for m_name, fam, _nc, do_attr in METHOD_SPECS:
            prefixes = fam_prefixes[fam]
            ch_order = [ch_steps_for_fusion[p] for p in prefixes]
            names = [pref.split("_", 1)[1] for pref in prefixes]
            fus = _fuse_family_stream(names, ch_order, ts, dt, do_attr)

            for i in range(n):
                f_out = fus[i]
                r = rows[i]
                col_map = {
                    "raw": f_out["raw"],
                    "alarm": f_out["alarm"],
                    "event_id": f_out["event_id"],
                    "fusion_mode": f_out["fusion_mode"],
                    "enabled_mask": f_out["enabled_mask"],
                    "valid_mask": f_out["valid_mask"],
                    "exceed_mask": f_out["exceed_mask"],
                    "ch_alarm_mask": f_out["ch_alarm_mask"],
                    "new_confirm_mask": f_out["new_confirm_mask"],
                    "valid_eval": f_out["valid_eval"],
                }
                for suf, val in col_map.items():
                    if _fint(r[f"{fam}_{suf}"]) != val:
                        col.add("fusion_output", f"{run_ctx} {fam}_{suf}[i={i}] audit={val} CSV={r[f'{fam}_{suf}']}")
                if r[f"{fam}_rel"] != f_out["rel"]:
                    col.add("fusion_output", f"{run_ctx} {fam}_rel[i={i}] audit={f_out['rel']!r} CSV={r[f'{fam}_rel']!r}")
                if do_attr and r["m4_attr"] != f_out["attr"]:
                    col.add("attribution", f"{run_ctx} m4_attr[i={i}] audit={f_out['attr']!r} CSV={r['m4_attr']!r}")

            alm_s = [f["alarm"] for f in fus]
            eid_s = [f["event_id"] for f in fus]
            raw_s = [f["raw"] for f in fus]
            m_rec, ev_recs, ev_struct_ok = _slice_and_metrics(
                ts, fa, raw_s, alm_s, eid_s,
                [f["fusion_mode"] for f in fus],
                [f["ch_alarm_mask"] for f in fus],
                [f["rel"] for f in fus],
                [sum(ch_order[c][i]["retrigger"] for c in range(len(ch_order))) for i in range(n)],
                [bool(f["valid_eval"]) for f in fus],
                fault_type, fault_start, dt,
                [f["attr"] for f in fus] if do_attr else None,
            )
            if not ev_struct_ok:
                col.add("event_evidence", f"{run_ctx} {m_name} independent event slicing detected non-monotonic/invalid event_id structure")

            exp_m = exp["methods"].get(m_name, {})
            if set(m_rec.keys()) != set(exp_m.keys()):
                col.add(
                    "point_metrics",
                    f"{run_ctx} {m_name} metric key set mismatch: missing={sorted(set(m_rec)-set(exp_m))[:6]} extra={sorted(set(exp_m)-set(m_rec))[:6]}",
                )
            for k in m_rec:
                if k in exp_m and not _deep_eq(m_rec[k], exp_m[k]):
                    col.add("point_metrics", f"{run_ctx} {m_name}.{k}: audit={m_rec[k]} saved={exp_m[k]}")

            exp_events = exp.get("events", {}).get(m_name, [])
            if not _deep_eq(ev_recs, exp_events):
                if len(ev_recs) != len(exp_events):
                    col.add("event_evidence", f"{run_ctx} {m_name} events count audit={len(ev_recs)} saved={len(exp_events)}")
                else:
                    for e_idx, (er, es) in enumerate(zip(ev_recs, exp_events)):
                        if not _deep_eq(er, es):
                            diff_keys = [k for k in er if not _deep_eq(er[k], es.get(k))]
                            col.add("event_evidence", f"{run_ctx} {m_name} event#{e_idx} fields {diff_keys} differ (audit {[(k, er[k]) for k in diff_keys[:2]]} vs saved {[(k, es.get(k)) for k in diff_keys[:2]]})")
                            break

            for er in ev_recs:
                audit_event_rows.append((seed, sc_name, m_name, er))

            run_rec["methods"][m_name] = m_rec
            checked_per_seed += 1

        all_run_recs[(sc_name, seed)] = run_rec

    # Aggregate checks across 5 independent test seeds (in original summary seed order)
    for exp_sc in expected_agg_list:
        sc_name = exp_sc["scenario"]
        sc_seed_runs = [r for r in expected_runs_list if r["scenario"] == sc_name]
        sc_seed_runs.sort(key=lambda r: r["seed"])
        for m_name, _, _, _ in METHOD_SPECS:
            ms = []
            for r in sc_seed_runs:
                rr = all_run_recs.get((sc_name, r["seed"]))
                if rr is not None:
                    ms.append(rr["methods"][m_name])
            if not ms or sc_name not in [e["scenario"] for e in expected_agg_list]:
                continue
            # Skip only if incomplete audit data (already flagged in pointwise_structure)
            if len(ms) != len(sc_seed_runs):
                continue
            agg_m = _aggregate_independent(ms, exp_sc["fault_type"])
            exp_am = exp_sc["methods"].get(m_name, {})
            if set(agg_m.keys()) != set(exp_am.keys()):
                col.add("aggregate_metrics", f"Agg ({sc_name}, {m_name}) key set mismatch: missing={sorted(set(agg_m)-set(exp_am))[:6]} extra={sorted(set(exp_am)-set(agg_m))[:6]}")
            for k in agg_m:
                if k in exp_am and not _deep_eq(agg_m[k], exp_am[k]):
                    col.add("aggregate_metrics", f"Agg ({sc_name}, {m_name}.{k}): audit={agg_m[k]} saved={exp_am[k]}")
            checked_agg += 1

    # S6/S10 uncertain attribution physical conclusion must hold in independently recomputed metrics
    run_keys_by_sc = {}
    for _r0 in expected_runs_list:
        run_keys_by_sc.setdefault(_r0["scenario"], []).append(_r0["seed"])

    s6_s10_unc_ok = True
    m4_name = "M4_multivariate_physics_ewma_rules"
    for sc_u in ("S6_sensor_drift_missing", "S10_real_bearing_overheat"):
        keys_u = run_keys_by_sc.get(sc_u, [])
        if len(keys_u) != len(EXPECTED_TEST_SEEDS):
            s6_s10_unc_ok = False
            col.add("aggregate_metrics", f"Expected {len(EXPECTED_TEST_SEEDS)} runs for {sc_u} in independent audit, got {len(keys_u)}")
        for tseed, rkey in zip(EXPECTED_TEST_SEEDS, keys_u):
            rr = all_run_recs.get((sc_u, rkey))
            if rr is None:
                s6_s10_unc_ok = False
                col.add("aggregate_metrics", f"Missing independently recomputed run for {sc_u} test_seed={tseed} (run key {rkey})")
                continue
            mu_m = rr["methods"].get(m4_name, {})
            if not (mu_m.get("detected") is True and mu_m.get("attribution_label") == "thermal_residual_ambiguous"
                    and mu_m.get("attribution_uncertain") is True):
                s6_s10_unc_ok = False
                col.add("aggregate_metrics", f"Uncertain attribution conclusion broken in independent audit for {sc_u} test_seed={tseed}: label={mu_m.get('attribution_label')}")

    # Cross-check alarm_events_1hz.csv against independently sliced events
    events_csv_count = 0
    ev_csv_path = case_dir / "alarm_events_1hz.csv"
    if not ev_csv_path.exists():
        col.add("event_evidence", "Missing alarm_events_1hz.csv")
    else:
        try:
            with ev_csv_path.open("r", encoding="utf-8", newline="") as f:
                er = csv.DictReader(f)
                exp_ev_rows = _expected_event_csv_rows(audit_event_rows)
                ev_csv_rows = list(er)
            events_csv_count = len(ev_csv_rows)
            if len(ev_csv_rows) != len(exp_ev_rows):
                col.add("event_evidence", f"alarm_events_1hz.csv row count {len(ev_csv_rows)} != expected {len(exp_ev_rows)}")
            else:
                checked_ev_rows = 0
                for idx, (csv_r, exp_r) in enumerate(zip(ev_csv_rows, exp_ev_rows)):
                    for k, exp_val in exp_r.items():
                        if k not in csv_r:
                            col.add("event_evidence", f"alarm_events_1hz.csv missing column {k}")
                            break
                        raw_s = csv_r[k]
                        if isinstance(exp_val, bool):
                            got = (raw_s == "1")
                            ok_v = (raw_s in ("0", "1")) and (got == exp_val)
                        elif isinstance(exp_val, int):
                            ok_v = _eq(float(raw_s), exp_val)
                        elif isinstance(exp_val, float):
                            ok_v = _eq(float(raw_s), exp_val)
                        else:
                            ok_v = (raw_s == exp_val)
                        if not ok_v:
                            col.add("event_evidence", f"alarm_events_1hz.csv row {idx} field {k}: CSV={raw_s!r} audit={exp_val!r}")
                            break
                    checked_ev_rows += 1
        except Exception as exc:
            col.add("event_evidence", f"Failed to parse alarm_events_1hz.csv: {exc}")

    # Cross-check results_per_seed.csv and results_summary.csv
    _audit_csv_summaries(case_dir, summary, all_run_recs, col)

    m4_name = "M4_multivariate_physics_ewma_rules"
    s9_evh_audit = []
    s9_far_audit = []
    s9_fadur_audit = []
    for tseed, rkey in zip(EXPECTED_TEST_SEEDS, run_keys_by_sc.get("S9_model_mismatch_normal", [])):
        rr = all_run_recs.get(("S9_model_mismatch_normal", rkey))
        if rr is not None:
            mm = rr["methods"][m4_name]
            s9_evh_audit.append(mm["false_alarm_events_per_hour"])
            s9_far_audit.append(mm["point_far_pct"])
            s9_fadur_audit.append(mm["false_alarm_duration_s"])
        else:
            col.add("aggregate_metrics", f"Missing S9 independent run for test_seed={tseed} (run key {rkey})")
    if len(s9_evh_audit) != len(EXPECTED_TEST_SEEDS):
        col.add("aggregate_metrics", f"S9 independent summary incomplete: {len(s9_evh_audit)} runs collected")
    s9_independent = None
    if len(s9_evh_audit) == 5:
        em, es = _pop_mean_std(s9_evh_audit)
        fm, fs_ = _pop_mean_std(s9_far_audit)
        s9_independent = {
            "false_alarm_events_per_hour_mean": round(em, 2),
            "false_alarm_events_per_hour_std": round(es, 2),
            "false_alarm_events_per_hour_worst": round(max(s9_evh_audit), 2),
            "false_alarm_events_per_hour_per_seed": s9_evh_audit,
            "point_far_pct_mean": round(fm, 2),
            "point_far_pct_std": round(fs_, 2),
            "point_far_pct_worst": round(max(s9_far_audit), 2),
            "point_far_pct_per_seed": s9_far_audit,
            "false_alarm_duration_s_per_seed": s9_fadur_audit,
        }

    checks_performed = {
        "configThresholdsAndSeedGuardPassed": bool(cfg_ok),
        "channelScoresRecomputedFromRawSensors": True,
        "channelStateMachinesIndependentlyRecomputed": True,
        "fusionEventIdsAndMasksIndependentlyRecomputed": True,
        "eventSlicingNeverSplitByFaultBoundary": True,
        "s6S10UncertainAttributionIndependentlyVerified": bool(s6_s10_unc_ok),
        "independentS9FiveSeedSummaryComplete": len(s9_evh_audit) == len(EXPECTED_TEST_SEEDS) and s9_independent is not None,
    }
    overall_ok = (col.total == 0) and all(checks_performed.values())

    return {
        "ok": overall_ok,
        "independentOfSimulator": True,
        "phase": summary.get("phase"),
        "pointwiseRowsAudited": total_rows,
        "perSeedMethodChecks": checked_per_seed,
        "aggregatedMethodChecks": checked_agg,
        "eventsCsvRowsAudited": events_csv_count,
        "mismatchCount": col.total,
        "mismatches": col.samples,
        "categoryCounts": col.counts,
        "categorySamples": col.category_samples,
        "checksPerformed": checks_performed,
        "independentS9M4Summary": s9_independent,
    }


def _expected_event_csv_rows(audit_event_rows):
    out = []
    for (seed, sc_name, m_name, ev) in audit_event_rows:
        out.append({
            "seed": seed,
            "scenario": sc_name,
            "method": m_name,
            "event_id": ev["event_id"],
            "start_index": ev["start_index"],
            "end_index": ev["end_index"],
            "start_t": ev["start_t"],
            "end_t": ev["end_t"],
            "span_s": ev["span_s"],
            "duration_s": ev["duration_s"],
            "start_fault_active": 1 if ev["start_fault_active"] else 0,
            "end_fault_active": 1 if ev["end_fault_active"] else 0,
            "crosses_fault_boundary": 1 if ev["crosses_fault_boundary"] else 0,
            "onset_class": ev["onset_class"],
            "end_reason": ev["end_reason"],
            "retrigger_count": ev["retrigger_count"],
            "start_channel_mask": ev["start_channel_mask"],
            "fusion_mode_max": ev["fusion_mode_max"],
            "overlaps_fault": 1 if ev["overlaps_fault"] else 0,
            "overlaps_normal": 1 if ev["overlaps_normal"] else 0,
            "attribution_label": ev["attribution_label"],
        })
    return out


def _audit_csv_summaries(case_dir: Path, summary: dict, all_run_recs: dict, col: _MismatchCollector):
    m4_name = "M4_multivariate_physics_ewma_rules"
    # results_per_seed.csv
    ps_path = case_dir / "results_per_seed.csv"
    if not ps_path.exists():
        col.add("summary_csv", "Missing results_per_seed.csv")
    else:
        try:
            with ps_path.open("r", encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
            expected_count = len(summary["perSeedRuns1Hz"]) * len(METHOD_SPECS)
            if len(rows) != expected_count:
                col.add("summary_csv", f"results_per_seed.csv row count {len(rows)} != expected {expected_count}")
            by_key = {(r["scenario"], _fint(r["seed"]), r["method"]): r for r in rows}
            float_cols = [
                ("point_far_pct", "point_far_pct"),
                ("false_alarm_events", "false_alarm_events"),
                ("false_alarm_events_per_hour", "false_alarm_events_per_hour"),
                ("false_alarm_duration_s", "false_alarm_duration_s"),
                ("alarm_count", "alarm_count"),
                ("release_count", "release_count"),
                ("zero_span_event_count", "zero_span_event_count"),
                ("alarm_recurrence_count", "alarm_recurrence_count"),
                ("first_exceed_delay_s", "first_exceed_delay_s"),
                ("confirm_delay_s", "confirm_delay_s"),
                ("point_mdr_pct", "point_mdr_pct"),
                ("point_mdr_valid_obs_pct", "point_mdr_valid_obs_pct"),
                ("event_mdr_pct", "event_mdr_pct"),
                ("missing_held_alarm_points", "missing_held_alarm_points"),
                ("missing_invalid_eval_points", "missing_invalid_eval_points"),
            ]
            for exp_run in summary["perSeedRuns1Hz"]:
                for m_name, _, _, _ in METHOD_SPECS:
                    key = (exp_run["scenario"], exp_run["seed"], m_name)
                    csv_r = by_key.get(key)
                    if csv_r is None:
                        col.add("summary_csv", f"results_per_seed.csv missing row {key}")
                        continue
                    mm = exp_run["methods"][m_name]
                    for col_name, mkey in float_cols:
                        raw_v = csv_r[col_name]
                        v = mm[mkey]
                        if v is None:
                            if raw_v != "":
                                col.add("summary_csv", f"results_per_seed.csv {key} {col_name} expected blank, got {raw_v!r}")
                        elif not _eq(float(raw_v), v):
                            col.add("summary_csv", f"results_per_seed.csv {key} {col_name}: CSV={raw_v} expected={v}")
                    if _fint(csv_r["detected"]) != (1 if mm["detected"] else 0):
                        col.add("summary_csv", f"results_per_seed.csv {key} detected mismatch")
                    if m_name == m4_name and exp_run["fault_type"] != "none":
                        if csv_r["attribution_label"] != mm["attribution_label"]:
                            col.add("summary_csv", f"results_per_seed.csv {key} attribution_label mismatch")
        except Exception as exc:
            col.add("summary_csv", f"Failed to audit results_per_seed.csv: {exc}")

    # results_summary.csv
    ag_path = case_dir / "results_summary.csv"
    if not ag_path.exists():
        col.add("summary_csv", "Missing results_summary.csv")
    else:
        try:
            with ag_path.open("r", encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
            expected_count = len(summary["scenariosAggregated"]) * len(METHOD_SPECS)
            if len(rows) != expected_count:
                col.add("summary_csv", f"results_summary.csv row count {len(rows)} != expected {expected_count}")
            by_key = {(r["scenario"], r["method"]): r for r in rows}
            col_pairs = [
                ("point_far_pct_mean", "point_far_pct_mean"),
                ("point_far_pct_std", "point_far_pct_std"),
                ("point_far_pct_worst", "point_far_pct_worst"),
                ("fa_events_per_hr_mean", "false_alarm_events_per_hour_mean"),
                ("fa_events_per_hr_std", "false_alarm_events_per_hour_std"),
                ("fa_events_per_hr_worst", "false_alarm_events_per_hour_worst"),
                ("false_alarm_duration_s_mean", "false_alarm_duration_s_mean"),
                ("false_alarm_duration_s_worst", "false_alarm_duration_s_worst"),
                ("alarm_count_mean", "alarm_count_mean"),
                ("alarm_count_worst", "alarm_count_worst"),
                ("zero_span_event_count_total", "zero_span_event_count_total"),
                ("detected_events", "detected_events"),
                ("total_events", "total_events"),
                ("event_mdr_pct", "event_mdr_pct"),
                ("point_mdr_pct_mean", "point_mdr_pct_mean"),
                ("point_mdr_valid_obs_pct_mean", "point_mdr_valid_obs_pct_mean"),
                ("cond_first_exceed_s_mean", "conditional_first_exceed_delay_s_mean"),
                ("cond_confirm_delay_s_mean", "conditional_confirm_delay_s_mean"),
                ("cond_confirm_delay_s_std", "conditional_confirm_delay_s_std"),
                ("cond_confirm_delay_s_worst", "conditional_confirm_delay_s_worst"),
                ("attribution_accuracy_pct", "attribution_accuracy_pct"),
                ("uncertain_attribution_rate_pct", "uncertain_attribution_rate_pct"),
                ("event_attribution_accuracy_pct", "event_attribution_accuracy_pct"),
            ]
            for exp_sc in summary["scenariosAggregated"]:
                for m_name, _, _, _ in METHOD_SPECS:
                    key = (exp_sc["scenario"], m_name)
                    csv_r = by_key.get(key)
                    if csv_r is None:
                        col.add("summary_csv", f"results_summary.csv missing row {key}")
                        continue
                    mm = exp_sc["methods"][m_name]
                    for col_name, mkey in col_pairs:
                        raw_v = csv_r.get(col_name, "")
                        v = mm.get(mkey)
                        if v is None:
                            if raw_v != "":
                                col.add("summary_csv", f"results_summary.csv {key} {col_name} expected blank, got {raw_v!r}")
                        elif raw_v == "" or not _eq(float(raw_v), v):
                            col.add("summary_csv", f"results_summary.csv {key} {col_name}: CSV={raw_v!r} expected={v}")
        except Exception as exc:
            col.add("summary_csv", f"Failed to audit results_summary.csv: {exc}")


def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    case_dir = CASE_DIR
    out_path = DEFAULT_REPORT_PATH
    i = 0
    while i < len(argv):
        if argv[i] == "--case-dir" and i + 1 < len(argv):
            case_dir = Path(argv[i + 1])
            i += 2
        elif argv[i] == "--output" and i + 1 < len(argv):
            out_path = Path(argv[i + 1])
            i += 2
        elif argv[i] == "--no-write":
            out_path = None
            i += 1
        else:
            print(f"Unknown argument: {argv[i]}", file=sys.stderr)
            return 2

    report = audit_pointwise_evidence(case_dir)
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes((json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))

    print(f"INDEPENDENT_METRICS_AUDIT_R11_R1: {'PASS' if report['ok'] else 'FAIL'} "
          f"(rows={report['pointwiseRowsAudited']}, per_seed={report['perSeedMethodChecks']}, "
          f"agg={report['aggregatedMethodChecks']}, events_csv={report.get('eventsCsvRowsAudited')}, "
          f"mismatches={report['mismatchCount']})")
    if report.get("categoryCounts"):
        nonzero = {k: v for k, v in report["categoryCounts"].items() if v}
        print(f"  categoryCounts(nonzero): {nonzero}")
    for m in report["mismatches"][:20]:
        print("  MISMATCH:", m)
    print(f"CASE_R11_R1_AUDIT: {'PASS' if report['ok'] else 'FAIL'}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
