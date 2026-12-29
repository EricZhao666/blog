#!/usr/bin/env python3
"""Content-R11-R2 independent watchdog & complete data-outage protection tests (W1-W9).

Scope:
- W1  Layer-1 `ChannelStateMachine.tick()` read-only / non-destructive contract.
- W2  Pre-ts_ok stale check, fresh recovery frame, timestamp anomaly & regime exit boundaries.
- W3  Real-time threaded worker tests (true monotonic clock, real sleeps, start/stop/restart).
- W4  Controllable virtual clock scenario matrix A-F plus method-family isolation, tracker and
      non-uniform integration alignment.
- W5  Concurrency / single-writer / listener fault / flood starvation tests.
- W6  Fusion, event slicing and engineering metric parity contracts.
- W7  Independent audit AST independence + randomized differential against production L1/fusion.
- W8  Frozen evidence zero-diff (33,000 rows / 152 events / 44 aggregates / pinned SHA files).
- W9  Honesty & delivery gates (reports, fault-injection evidence, test count, diff whitelist).

Honesty boundary: these tests validate an in-process software watchdog in the Python simulation.
They do NOT claim that a real PLC communication stack has deployed a watchdog.
"""

from __future__ import annotations

import ast
import csv
import gzip
import hashlib
import importlib
import inspect
import json
import math
import random
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

CASE_DIR = Path(__file__).resolve().parent
R11_DIR = CASE_DIR.parent
ROOT = CASE_DIR.parents[3]
R11_R2_DIR = R11_DIR / "r11-r2"
if str(CASE_DIR) not in sys.path:
    sys.path.insert(0, str(CASE_DIR))

import alarm_state_machine as asm
import alarm_watchdog_engine as wde
import independent_metrics_audit as ima
import simulate_lubrication_diagnosis as sim

EXPECTED_R11R2_TESTS = 100
BASE_COMMIT = "09591a81775c334b16708f58bb0fa46f53056902"

SHA_RUN_TESTS = "f9126c14e404b8d2b1b6fc66738afff8cb7b060f6cdd3883689d4f5ffbf2cd42"
SHA_TEST68 = "369c797973ccbae80f9d492b14c9c5abf55202fb52ea1b2a2c764c93f257f458"
SHA_R11_R1_35 = "27e8cb3c6562668cbe05a6f3cc5ad00b9cc23898104a622855f1f2e447d562f5"
SHA_TEST_CASE_R11 = "37ddd7ea92090b72dfa4e48eddeee96f6a47a0d19d015eb15a3226238d657149"
SHA_CASE_RECOMPUTE = "a8d6ebe35fa2be60285fe5d9de74543625f65f36170ce19bb7f92b1b6a580e2e"
SHA_INDEPENDENT_AUDIT = "ded2d41756bc142d6b995f9a62a16eb64664ffccbc479df287a3b80b30c2c1e7"
SHA_SEARCH_EVAL_R11 = "51c69835d60af6fd2cb81246d81ce894becb460c7be6e42a689b2e1937cbfa5b"
SHA_POINTWISE_GZ = "c562d0594de3700f9d137ae2a3cc6ae256ad95106a2cbaabd7872a9847a7e2ea"
SHA_ALARM_EVENTS = "7d03b3bfeabe0cb6c3ff35f62df2287022fb5a5c76f4142c17abd490532a0063"
SHA_RESULTS_SUMMARY_JSON = "1ebb4b62485e7629f685185e88590c59a3147e4846093f263519791f7ecc4530"
SHA_RESULTS_SUMMARY_CSV = "76ea131ffa16bff95034b0f3909ce35cd0a91c63cdaecca2ab6829f45e9c3f7c"

FROZEN_R11_R1_REPORT_SHA = {
    "ALARM_STATE_MACHINE_DESIGN.md": "cef60bbc8204f1e29c49473e43659852ca584ed031b846490449877b90bca1e1",
    "BEFORE_AFTER_DIFF_REPORT.md": "1f2d125ac01e6a46c15a3095d734a72849ec3868da0b624c0414533bc07b572d",
    "FIVE_SEED_EXPERIMENT_REPORT.md": "e3eede5b8edc45987c826cff8a5381230e6d97b5c715a26b1f4301f0dabcb16c",
    "INDEPENDENT_RECOMPUTE_REPORT.md": "531b0e3c046d5f4859a71c60b06279adbb248a5eefc060d7ce83a7e66bd6ec12",
    "R11_R1_SUMMARY.md": "5ec0f9b621c854e00b5079af67207b70d4a1b3d7e9fa98123c8ae5e5b8d40175",
    "SPECIALIZED_TEST_REPORT.md": "fe8d4ea502ed6ae304e900d5246580f9c324e05a8f8fc379296b7c8ea9fa675f",
    "STAGE_A_AUDIT_REPORT.md": "0bec1cd564ae8fa539c16610e97412da21d9ab8c026e141b9e6e20bc7df0d599",
}
FROZEN_R11_R1_EXTRA_SHA = {
    "REDTEAM_ROUND2_DESIGN_REVIEW.md": "bbddde199db0283011372f33d22025461f47d85558e8650b8b687d2b48ee0212",
    "REDTEAM_ROUND2_FIX_REPORT.md": "e3501328bab10eb68c84d8ea5f128683dfc9b4896e28b1da722dee7dd98bd3bf",
}

ALLOWED_DQ = {
    "ok",
    "missing_data",
    "ts_invalid",
    "time_gap_jump",
    "regime_inactive",
    "data_timeout",
}
ALLOWED_REL = {
    "",
    "recovered",
    "regime_exit",
    "evidence_expired",
    "time_gap_reset",
    "data_invalid_timeout",
}
DATA_INVALIDATION_REL = {
    "data_invalid_timeout",
    "evidence_expired",
    "time_gap_reset",
}

_AUDIT_CACHE = {}


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _spec(name="dp", enter=10.0, mode="gt", persist=3.0, dt=1.0):
    return {
        "id": name,
        "enter_th": enter,
        "mode": mode,
        "persist_s": persist,
        "expected_dt_s": dt,
    }


def _manual(specs=None, data_timeout=3.0, tick_period=0.25, listener=None, attribution=False):
    return wde.SingleWriterWatchdogEngine(
        specs if specs is not None else [_spec()],
        threaded=False,
        data_timeout_s=data_timeout,
        tick_period_s=tick_period,
        listener=listener,
        attribution=attribution,
    )


def _ch(snap, idx=0):
    return snap["channels"][idx]


def _five(snap):
    return {
        "alarm": snap["alarm"],
        "event_id": snap["event_id"],
        "dur_s": snap["dur_s"],
        "data_quality": snap["data_quality"],
        "release_reason": snap["release_reason"],
    }


def _assert_snapshot_invariants(tc, snap, nc=1):
    tc.assertIn(snap["alarm"], (0, 1))
    eid = snap["event_id"]
    tc.assertIsInstance(eid, int)
    if snap["alarm"] == 1:
        tc.assertGreater(eid, 0)
    else:
        tc.assertEqual(eid, 0)
    tc.assertGreaterEqual(snap["dur_s"], 0.0)
    tc.assertTrue(math.isfinite(snap["dur_s"]))
    tc.assertIn(snap["fusion_mode"], (0, 1, 2))
    tc.assertIn(snap["ts_ok_row"], (0, 1))
    tc.assertEqual(snap["is_data_row"], 1 if snap["event_kind"] == "data" else 0)
    max_mask = (1 << nc) - 1
    for key in (
        "enabled_mask",
        "valid_mask",
        "exceed_mask",
        "ch_alarm_mask",
        "active_state_mask",
        "new_confirm_mask",
    ):
        tc.assertGreaterEqual(snap[key], 0)
        tc.assertLessEqual(snap[key], max_mask)
    tc.assertIn(snap["diag_valid"], (0, 1))
    tc.assertEqual(len(snap["channels"]), nc)
    for ch in snap["channels"]:
        tc.assertIn(ch["state"], (0, 1, 2, 3, 4))
        tc.assertIn(ch["alarm"], (0, 1))
        tc.assertEqual(ch["alarm"], 1 if ch["state"] in (2, 3, 4) else 0)
        tc.assertIn(ch["data_quality"], ALLOWED_DQ)
        tc.assertIn(ch["release_reason"], ALLOWED_REL)
        tc.assertEqual(ch["diag_valid"], 1 if ch["data_quality"] == "ok" else 0)
        tc.assertIn(ch["is_data_invalidation_release"], (0, 1))
        tc.assertEqual(
            ch["is_data_invalidation_release"],
            1 if ch["release_reason"] in DATA_INVALIDATION_REL else 0,
        )
        tc.assertGreaterEqual(ch["stale_s"], 0.0)
        tc.assertGreaterEqual(ch["event_elapsed_rx_s"], 0.0)
        for flag in ("enabled", "ch_valid", "ts_ok", "exceed", "below_rel", "retrigger"):
            tc.assertIn(ch[flag], (0, 1))
        tc.assertGreaterEqual(ch["dur_s"], 0.0)


class _Capture:
    def __init__(self):
        self.cv = threading.Condition()
        self.snaps = []

    def __call__(self, snap):
        with self.cv:
            self.snaps.append(snap)
            self.cv.notify_all()

    def wait_for(self, pred, timeout=5.0):
        deadline = time.monotonic() + timeout
        with self.cv:
            while True:
                for s in self.snaps:
                    if pred(s):
                        return s
                remain = deadline - time.monotonic()
                if remain <= 0:
                    raise AssertionError(
                        f"wait_for timeout after {timeout}s; last={self.snaps[-1] if self.snaps else None}"
                    )
                self.cv.wait(timeout=min(remain, 0.1))

    def copy_snaps(self):
        with self.cv:
            return list(self.snaps)


def _submit_drive(eng, t_raw, samples, rx, snaps=None):
    eng.submit_data(t_raw, samples, rx_now_s=rx)
    out = eng.advance_to(rx)
    if snaps is not None:
        snaps.extend(out)
    return out


def _activate_engine(eng, score=20.0, n_frames=4, rx0=0.0, t0=0.0, snaps=None, nc=1):
    last = []
    for i in range(n_frames):
        rx = rx0 + i
        t = t0 + i
        samples = [(True, True, score)] * nc
        last = _submit_drive(eng, float(t), samples, rx, snaps)
    return last


def _find_rel(snaps, needle):
    for s in snaps:
        if needle in s["release_reason"]:
            return s
    raise AssertionError(f"no snapshot with release_reason containing {needle!r}")


def _audit_live_report():
    if "report" not in _AUDIT_CACHE:
        _AUDIT_CACHE["report"] = ima.audit_pointwise_evidence(CASE_DIR)
    return _AUDIT_CACHE["report"]


# ====================================================================== W1
class TestW1TickReadOnly(unittest.TestCase):
    def test_w1_01_tick_signature_only_rx_now_s(self):
        sig = inspect.signature(asm.ChannelStateMachine.tick)
        self.assertEqual(list(sig.parameters), ["self", "rx_now_s"])
        for banned in ("t_raw", "t", "score", "data_valid", "enabled"):
            self.assertNotIn(banned, sig.parameters)

    def test_w1_02_tick_ast_no_step_or_predicate_calls(self):
        tree = ast.parse((CASE_DIR / "alarm_state_machine.py").read_text(encoding="utf-8"))
        cls = [n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "ChannelStateMachine"][0]
        fn = [n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == "tick"][0]
        banned = {"step", "exceed_flag", "below_release_flag"}
        for node in ast.walk(fn):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                self.assertNotIn(node.func.id, banned)
        self.assertIsNotNone(fn)

    def test_w1_03_tick_idle_non_destructive(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        r0 = sm.step(0.0, True, True, 0.0, rx_now_s=0.0)
        self.assertEqual(r0["state"], 0)
        r = sm.tick(1.0)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["dur_s"], 0.0)
        self.assertEqual(r["release_reason"], "")
        self.assertIsNone(sm.onset_t)
        self.assertEqual(sm.last_t, 0.0)

    def test_w1_04_tick_pending_preserves_onset(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm.step(0.0, True, True, 20.0, rx_now_s=0.0)
        self.assertEqual(sm.state, asm.ST_PENDING)
        r = sm.tick(1.5)
        self.assertEqual(r["state"], asm.ST_PENDING)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["dur_s"], 0.0)
        self.assertEqual(r["release_reason"], "")
        self.assertEqual(sm.onset_t, 0.0)
        self.assertEqual(sm.last_t, 0.0)

    def test_w1_05_tick_active_preserves_state_and_event_elapsed(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in range(4):
            sm.step(float(t), True, True, 20.0, rx_now_s=float(t))
        self.assertEqual(sm.state, asm.ST_ACTIVE)
        r = sm.tick(5.0)
        self.assertEqual(r["state"], asm.ST_ACTIVE)
        self.assertEqual(r["alarm"], 1)
        self.assertEqual(r["dur_s"], 0.0)
        self.assertEqual(r["release_reason"], "")
        self.assertEqual(r["event_elapsed_rx_s"], 2.0)
        self.assertEqual(sm.onset_t, 0.0)
        self.assertEqual(sm.last_t, 3.0)
        self.assertEqual(sm.last_fresh_rx, 3.0)

    def test_w1_06_tick_recovering_preserves_recovery_anchor(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in range(4):
            sm.step(float(t), True, True, 20.0, rx_now_s=float(t))
        sm.step(4.0, True, True, 0.0, rx_now_s=4.0)
        self.assertEqual(sm.state, asm.ST_RECOVERING)
        rec0 = sm.recov_start_t
        r = sm.tick(5.0)
        self.assertEqual(r["state"], asm.ST_RECOVERING)
        self.assertEqual(r["alarm"], 1)
        self.assertEqual(r["release_reason"], "")
        self.assertEqual(sm.recov_start_t, rec0)
        self.assertEqual(sm.recov_start_t, 4.0)

    def test_w1_07_tick_hold_invalid_preserves_state(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in range(4):
            sm.step(float(t), True, True, 20.0, rx_now_s=float(t))
        sm.step(4.0, True, False, None, rx_now_s=4.0)
        self.assertEqual(sm.state, asm.ST_HOLD_INVALID)
        r = sm.tick(5.0)
        self.assertEqual(r["state"], asm.ST_HOLD_INVALID)
        self.assertEqual(r["alarm"], 1)
        self.assertEqual(r["data_quality"], "missing_data")
        self.assertEqual(r["release_reason"], "")
        self.assertEqual(sm.onset_t, None)

    def test_w1_08_tick_runtime_never_invokes_step(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        with mock.patch.object(sm, "step", side_effect=AssertionError("step must not be called by tick")):
            r = sm.tick(1.0)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["data_quality"], "missing_data")

    def test_w1_09_tick_keeps_last_dq_and_diag_valid(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm.step(0.0, True, True, 20.0, rx_now_s=0.0)
        r = sm.tick(1.0)
        self.assertEqual(r["data_quality"], "ok")
        self.assertEqual(r["diag_valid"], 1)
        self.assertEqual(r["ch_valid"], 0)
        self.assertEqual(r["ts_ok"], 0)
        self.assertEqual(sm._last_obs_dq, "ok")

    def test_w1_10_tick_before_any_data_honest_missing_data(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        r1 = sm.tick(10.0)
        r2 = sm.tick(100.0)
        for r in (r1, r2):
            self.assertEqual(r["state"], 0)
            self.assertEqual(r["alarm"], 0)
            self.assertEqual(r["dur_s"], 0.0)
            self.assertEqual(r["release_reason"], "")
            self.assertEqual(r["data_quality"], "missing_data")
            self.assertEqual(r["diag_valid"], 0)
            self.assertEqual(r["stale_s"], 0.0)
        self.assertIsNone(sm.last_fresh_rx)

    def test_w1_11_tick_timeout_enabled_releases_data_invalid_timeout(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in range(4):
            sm.step(float(t), True, True, 20.0, rx_now_s=float(t))
        r = sm.tick(6.5)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["dur_s"], 0.0)
        self.assertEqual(r["release_reason"], "data_invalid_timeout")
        self.assertEqual(r["data_quality"], "data_timeout")
        self.assertEqual(r["diag_valid"], 0)
        self.assertEqual(r["is_data_invalidation_release"], 1)
        self.assertEqual(r["event_elapsed_rx_s"], 0.0)
        self.assertIsNone(sm.onset_t)
        self.assertIsNone(sm.recov_start_t)
        self.assertIsNone(sm.last_valid_t)
        self.assertEqual(sm.last_fresh_rx, 3.0)

    def test_w1_12_tick_timeout_disabled_releases_regime_exit(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in range(4):
            sm.step(float(t), True, True, 20.0, rx_now_s=float(t))
        # non-timeout invalid timestamp with enabled=False preserves latch but records disabled regime
        r0 = sm.step(3.0, False, False, None, rx_now_s=3.5)
        self.assertEqual(r0["state"], asm.ST_ACTIVE)
        self.assertEqual(r0["alarm"], 1)
        self.assertFalse(sm._last_enabled)
        r = sm.tick(6.5)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["release_reason"], "regime_exit")
        self.assertEqual(r["data_quality"], "regime_inactive")
        self.assertEqual(r["is_data_invalidation_release"], 0)
        self.assertEqual(r["diag_valid"], 0)

    def test_w1_13_tick_timeout_from_idle_or_pending_no_fake_release(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm.step(0.0, True, True, 0.0, rx_now_s=0.0)
        r_idle = sm.tick(4.01)
        self.assertEqual(r_idle["state"], 0)
        self.assertEqual(r_idle["release_reason"], "")
        self.assertEqual(r_idle["data_quality"], "data_timeout")
        self.assertEqual(r_idle["is_data_invalidation_release"], 0)
        sm2 = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm2.step(0.0, True, True, 20.0, rx_now_s=0.0)
        self.assertEqual(sm2.state, asm.ST_PENDING)
        r2 = sm2.tick(4.01)
        self.assertEqual(r2["state"], 0)
        self.assertEqual(r2["alarm"], 0)
        self.assertEqual(r2["dur_s"], 0.0)
        self.assertEqual(r2["release_reason"], "data_invalid_timeout")
        self.assertEqual(r2["is_data_invalidation_release"], 1)
        self.assertIsNone(sm2.onset_t)

    def test_w1_14_clock_source_exactly_once_per_call(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        with mock.patch.object(asm.time, "monotonic", return_value=5.0) as m:
            sm.tick()
            self.assertEqual(m.call_count, 1)
        with mock.patch.object(asm.time, "monotonic", return_value=6.0) as m2:
            sm.step(0.0, True, True, 20.0)
            self.assertEqual(m2.call_count, 1)

    def test_w1_15_default_tick_period_contract_matches_approved_defaults(self):
        engine = wde.SingleWriterWatchdogEngine([_spec()], threaded=False)
        self.assertEqual(engine.data_timeout_s, 3.0)
        self.assertEqual(engine.tick_period_s, 0.25)
        self.assertEqual(wde.DEFAULT_TICK_PERIOD_DIVISOR, 12.0)
        self.assertAlmostEqual(
            engine.tick_period_s, engine.data_timeout_s / 12.0, places=12
        )
        explicit = wde.SingleWriterWatchdogEngine(
            [_spec()], threaded=False, tick_period_s=0.4
        )
        self.assertEqual(explicit.tick_period_s, 0.4)
        self.assertEqual(explicit.data_timeout_s, 3.0)
        self.assertIn("data_timeout_s / 12", wde.__doc__ or "")
        self.assertNotIn("data_timeout_s / 4", wde.__doc__ or "")
        for name in (
            "R11_R2_WATCHDOG_DESIGN.md",
            "R11_R2_IMPLEMENTATION_REPORT.md",
        ):
            text = (R11_R2_DIR / name).read_text(encoding="utf-8")
            self.assertIn("tick_period_s = data_timeout_s / 12", text, msg=name)
            self.assertIn("0.25", text, msg=name)
            self.assertNotIn("data_timeout_s / 4", text, msg=name)
            self.assertIn("get_health_status", text, msg=name)
            self.assertIn("不得被解释为当前实时诊断状态", text, msg=name)
        self.assertTrue(
            (
                R11_R2_DIR
                / "evidence"
                / "watchdog-default-tick-realtime-r11r2.json"
            ).is_file()
        )


# ====================================================================== W2
class TestW2PreStaleAndRecovery(unittest.TestCase):
    def test_w2_01_stale_timeout_assigned_before_ts_ok_branch(self):
        tree = ast.parse((CASE_DIR / "alarm_state_machine.py").read_text(encoding="utf-8"))
        cls = [n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "ChannelStateMachine"][0]
        fn = [n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == "step"][0]
        stale_line = min(
            n.lineno for n in ast.walk(fn)
            if isinstance(n, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == "stale_s" for t in n.targets)
        )
        timed_out_line = min(
            n.lineno for n in ast.walk(fn)
            if isinstance(n, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == "timed_out" for t in n.targets)
        )
        not_ts_ok_lines = [
            n.lineno for n in ast.walk(fn)
            if isinstance(n, ast.If)
            and isinstance(n.test, ast.UnaryOp)
            and isinstance(n.test.op, ast.Not)
            and isinstance(n.test.operand, ast.Name)
            and n.test.operand.id == "ts_ok"
        ]
        self.assertTrue(not_ts_ok_lines)
        self.assertLess(stale_line, timed_out_line)
        self.assertLess(timed_out_line, min(not_ts_ok_lines))

    def _active(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in range(4):
            sm.step(float(t), True, True, 20.0, rx_now_s=float(t))
        self.assertEqual(sm.state, asm.ST_ACTIVE)
        return sm

    def test_w2_02_exact_stale_3s_duplicate_ts_not_timeout(self):
        sm = self._active()
        r = sm.step(3.0, True, True, 20.0, rx_now_s=6.0)
        self.assertEqual(r["state"], asm.ST_ACTIVE)
        self.assertEqual(r["alarm"], 1)
        self.assertEqual(r["stale_s"], 3.0)
        self.assertEqual(r["data_quality"], "ts_invalid")
        self.assertEqual(r["release_reason"], "")
        self.assertEqual(r["dur_s"], 0.0)

    def test_w2_03_stale_just_over_3s_duplicate_ts_timeout(self):
        sm = self._active()
        r = sm.step(3.0, True, True, 20.0, rx_now_s=6.000001)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["release_reason"], "data_invalid_timeout")
        self.assertEqual(r["data_quality"], "data_timeout")
        self.assertEqual(r["is_data_invalidation_release"], 1)

    def test_w2_04_fresh_ts_after_stale_timeout_terminates_old_chain(self):
        sm = self._active()
        r = sm.step(4.0, True, True, 20.0, rx_now_s=6.01)
        self.assertEqual(r["state"], asm.ST_PENDING)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["dur_s"], 0.0)
        self.assertEqual(r["release_reason"], "data_invalid_timeout")
        self.assertEqual(r["data_quality"], "ok")
        self.assertEqual(r["diag_valid"], 1)
        self.assertEqual(r["is_data_invalidation_release"], 1)
        self.assertEqual(sm.onset_t, 4.0)
        self.assertEqual(sm.last_fresh_rx, 6.01)
        self.assertEqual(sm.last_valid_t, 4.0)

    def test_w2_05_recovery_frame_no_exceed_below_release_sets_recov_start(self):
        sm = self._active()
        r = sm.step(4.0, True, True, 0.0, rx_now_s=6.01)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["release_reason"], "data_invalid_timeout")
        self.assertEqual(r["data_quality"], "ok")
        self.assertEqual(r["below_rel"], 1)
        self.assertEqual(sm.recov_start_t, 4.0)
        self.assertIsNone(sm.onset_t)

    def test_w2_06_recovery_frame_gap_jump_dq_time_gap_jump(self):
        sm = self._active()
        r = sm.step(10.0, True, True, 20.0, rx_now_s=6.01)
        self.assertEqual(r["state"], asm.ST_PENDING)
        self.assertEqual(r["release_reason"], "data_invalid_timeout")
        self.assertEqual(r["data_quality"], "time_gap_jump")
        self.assertEqual(r["diag_valid"], 0)
        self.assertEqual(sm.onset_t, 10.0)

    def test_w2_07_recovery_frame_from_idle_or_pending_release_reason_empty(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm.step(0.0, True, True, 0.0, rx_now_s=0.0)
        r = sm.step(1.0, True, True, 20.0, rx_now_s=4.01)
        self.assertEqual(r["release_reason"], "")
        self.assertEqual(r["state"], asm.ST_PENDING)
        self.assertEqual(r["data_quality"], "ok")
        sm2 = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm2.step(0.0, True, True, 20.0, rx_now_s=0.0)
        r2 = sm2.step(1.0, True, True, 20.0, rx_now_s=4.01)
        self.assertEqual(r2["release_reason"], "data_invalid_timeout")
        self.assertEqual(r2["state"], asm.ST_PENDING)
        self.assertEqual(r2["dur_s"], 0.0)
        self.assertEqual(sm2.onset_t, 1.0)

    def test_w2_08_new_chain_duration_does_not_inherit_old(self):
        sm = self._active()
        sm.step(4.0, True, True, 20.0, rx_now_s=6.01)
        r5 = sm.step(5.0, True, True, 20.0, rx_now_s=6.02)
        self.assertEqual(r5["dur_s"], 1.0)
        r6 = sm.step(6.0, True, True, 20.0, rx_now_s=6.03)
        self.assertEqual(r6["dur_s"], 2.0)
        r7 = sm.step(7.0, True, True, 20.0, rx_now_s=6.04)
        self.assertEqual(r7["state"], asm.ST_ACTIVE)
        self.assertEqual(r7["dur_s"], 3.0)
        self.assertEqual(sm.onset_t, 4.0)

    def test_w2_09_missing_valid_false_uses_device_hold_not_local_stale(self):
        sm = self._active()
        r = sm.step(4.0, True, False, None, rx_now_s=10.0)
        self.assertEqual(r["state"], asm.ST_HOLD_INVALID)
        self.assertEqual(r["alarm"], 1)
        self.assertEqual(r["data_quality"], "missing_data")
        self.assertEqual(r["release_reason"], "")
        self.assertEqual(r["hold_s"], 1.0)
        self.assertEqual(r["stale_s"], 7.0)

    def test_w2_10_missing_hold_exceeds_device_budget_evidence_expired(self):
        sm = self._active()
        for t in (4.0, 5.0, 6.0):
            r = sm.step(t, True, False, None, rx_now_s=t)
            self.assertEqual(r["state"], asm.ST_HOLD_INVALID)
        r4 = sm.step(7.0, True, False, None, rx_now_s=7.0)
        self.assertEqual(r4["state"], 0)
        self.assertEqual(r4["alarm"], 0)
        self.assertEqual(r4["release_reason"], "evidence_expired")
        self.assertEqual(r4["data_quality"], "missing_data")
        self.assertEqual(r4["is_data_invalidation_release"], 1)

    def test_w2_11_nonfinite_and_regressive_timestamps_zero_duration(self):
        sm = self._active()
        for bad in (3.0, 2.5, float("nan"), float("inf"), float("-inf"), None, "bad"):
            r = sm.step(bad, True, True, 20.0, rx_now_s=4.0)
            self.assertEqual(r["dur_s"], 0.0)
            self.assertEqual(r["recov_s"], 0.0)
            self.assertEqual(r["data_quality"], "ts_invalid")
            self.assertEqual(r["release_reason"], "")
            self.assertEqual(r["state"], asm.ST_ACTIVE)
            self.assertIsNone(sm.onset_t)

    def test_w2_12_20_duplicate_timestamp_frames_preserve_state_zero_dur(self):
        sm = self._active()
        for i in range(20):
            r = sm.step(3.0, True, True, 20.0, rx_now_s=3.01 + i * 0.1)
            self.assertEqual(r["state"], asm.ST_ACTIVE)
            self.assertEqual(r["alarm"], 1)
            self.assertEqual(r["dur_s"], 0.0)
            self.assertEqual(r["data_quality"], "ts_invalid")
            self.assertEqual(r["release_reason"], "")
        self.assertEqual(sm.last_fresh_rx, 3.0)
        self.assertEqual(sm.state, asm.ST_ACTIVE)

    def test_w2_13_receive_clock_rollback_clamped_non_decreasing(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm.step(0.0, True, True, 20.0, rx_now_s=5.0)
        r = sm.step(1.0, True, True, 20.0, rx_now_s=4.0)
        self.assertEqual(sm.last_rx_now, 5.0)
        self.assertEqual(r["stale_s"], 0.0)
        self.assertEqual(r["state"], asm.ST_PENDING)
        rt = sm.tick(3.0)
        self.assertEqual(sm.last_rx_now, 5.0)
        self.assertEqual(rt["stale_s"], 0.0)

    def test_w2_14_nonfinite_rx_falls_back_monotonic_once(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        with mock.patch.object(asm.time, "monotonic", return_value=10.0) as m:
            r = sm.step(0.0, True, True, 20.0, rx_now_s=float("nan"))
            self.assertEqual(m.call_count, 1)
        self.assertEqual(sm.last_rx_now, 10.0)
        self.assertEqual(r["stale_s"], 0.0)
        sm2 = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        with mock.patch.object(asm.time, "monotonic", return_value=12.0) as m2:
            r2 = sm2.step(0.0, True, True, 20.0, rx_now_s=float("inf"))
            self.assertEqual(m2.call_count, 1)
        self.assertEqual(sm2.last_rx_now, 12.0)
        self.assertEqual(r2["stale_s"], 0.0)

    def test_w2_15_frozen_tests_sha_and_expected_counts(self):
        self.assertEqual(_sha256(CASE_DIR / "test_alarm_persistence_r11_r1.py"), SHA_R11_R1_35)
        self.assertEqual(_sha256(CASE_DIR / "test_case_r11.py"), SHA_TEST_CASE_R11)
        self.assertEqual(_sha256(ROOT / "scripts" / "run_tests.py"), SHA_RUN_TESTS)
        self.assertEqual(_sha256(ROOT / "tests" / "test68_maintenance_governance.py"), SHA_TEST68)
        t35 = importlib.import_module("test_alarm_persistence_r11_r1")
        t20 = importlib.import_module("test_r11_r1_redteam_round2")
        self.assertEqual(unittest.TestLoader().loadTestsFromModule(t35).countTestCases(), 35)
        self.assertEqual(unittest.TestLoader().loadTestsFromModule(t20).countTestCases(), 20)

    def test_w2_16_set_enabled_false_exits_active_as_regime_exit(self):
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in range(4):
            sm.step(float(t), True, True, 20.0, rx_now_s=float(t))
        r = sm.set_enabled(False, rx_now_s=4.0)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["alarm"], 0)
        self.assertEqual(r["dur_s"], 0.0)
        self.assertEqual(r["release_reason"], "regime_exit")
        self.assertEqual(r["data_quality"], "regime_inactive")
        self.assertEqual(r["diag_valid"], 0)
        self.assertEqual(r["is_data_invalidation_release"], 0)
        self.assertIsNone(sm.last_valid_t)
        r_dup = sm.set_enabled(False, rx_now_s=4.5)
        self.assertEqual(r_dup["release_reason"], "")
        r2 = sm.step(4.0, True, True, 20.0, rx_now_s=5.0)
        self.assertEqual(r2["state"], asm.ST_PENDING)
        self.assertEqual(r2["dur_s"], 0.0)
        self.assertEqual(r2["release_reason"], "")
        self.assertEqual(r2["data_quality"], "ok")


# ====================================================================== W3
class TestW3RealTimeThreaded(unittest.TestCase):
    def test_w3_01_zero_new_frames_releases_after_real_timeout(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec()],
            threaded=True,
            data_timeout_s=3.0,
            listener=cap,
        ).start()
        try:
            self.assertEqual(eng.tick_period_s, 0.25)
            for i in range(4):
                eng.submit_data(float(i), [(True, True, 20.0)])
            active = cap.wait_for(
                lambda s: s["alarm"] == 1 and s["event_id"] == 1 and _ch(s)["state"] == 2,
                timeout=2.0,
            )
            self.assertEqual(active["event_id"], 1)
            t_anchor = time.monotonic()
            rel = cap.wait_for(
                lambda s: s["alarm"] == 0 and "data_invalid_timeout" in s["release_reason"],
                timeout=5.0,
            )
            elapsed = time.monotonic() - t_anchor
            self.assertGreaterEqual(elapsed, 2.7)
            self.assertLessEqual(elapsed, 5.0)
            self.assertEqual(rel["event_id"], 0)
            self.assertEqual(rel["dur_s"], 0.0)
            self.assertEqual(_ch(rel)["data_quality"], "data_timeout")
            self.assertEqual(rel["event_kind"], "tick")
            self.assertEqual(rel["is_data_invalidation_release"], 1)
            ev = eng.get_events()
            self.assertEqual(ev["started"], 1)
            self.assertEqual(ev["closed"], 1)
            self.assertIn("data_invalid_timeout", ev["events"][0]["end_reason"])
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=2.0))

    def test_w3_02_four_second_continuous_stream_no_false_timeout(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.3, dt=0.2)],
            threaded=True,
            data_timeout_s=1.0,
            tick_period_s=0.25,
            listener=cap,
        ).start()
        try:
            t0 = time.monotonic()
            for i in range(20):
                eng.submit_data(round(i * 0.2, 3), [(True, True, 20.0)])
                time.sleep(0.2)
            elapsed = time.monotonic() - t0
            self.assertGreaterEqual(elapsed, 3.8)
            time.sleep(0.25)
            snaps = cap.copy_snaps()
            self.assertFalse(
                any("data_invalid_timeout" in s["release_reason"] for s in snaps)
            )
            self.assertFalse(any(s["data_quality"] == "data_timeout" for s in snaps))
            final = eng.get_snapshot()
            self.assertEqual(final["alarm"], 1)
            self.assertEqual(final["event_id"], 1)
            self.assertEqual(final["data_quality"], "ok")
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=2.0))

    def test_w3_03_missing_thread_deterministic_manual_mode(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        with self.assertRaises(RuntimeError):
            eng.start()
        hist1 = []
        for i in range(30):
            rx = i * 0.5
            samples = [(True, True, 20.0 if (i % 5) < 3 else 0.0)]
            eng.submit_data(float(i), samples, rx_now_s=rx)
            hist1.extend(eng.advance_to(rx))
        json1 = json.dumps(hist1, sort_keys=True)
        eng2 = _manual(data_timeout=3.0, tick_period=0.25)
        hist2 = []
        for i in range(30):
            rx = i * 0.5
            samples = [(True, True, 20.0 if (i % 5) < 3 else 0.0)]
            eng2.submit_data(float(i), samples, rx_now_s=rx)
            hist2.extend(eng2.advance_to(rx))
        self.assertEqual(json1, json.dumps(hist2, sort_keys=True))
        self.assertEqual(eng.get_events(), eng2.get_events())

    def test_w3_04_stop_drain_false_does_not_release_active_afterward(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.3, dt=0.1)],
            threaded=True,
            data_timeout_s=0.4,
            tick_period_s=0.1,
            listener=cap,
        ).start()
        try:
            for i in range(4):
                eng.submit_data(round(i * 0.1, 3), [(True, True, 20.0)])
            active = cap.wait_for(lambda s: s["alarm"] == 1 and s["event_id"] == 1, timeout=2.0)
            self.assertTrue(eng.stop(drain=False, timeout=2.0))
            time.sleep(0.7)
            snap = eng.get_snapshot()
            self.assertEqual(snap["alarm"], 1)
            self.assertEqual(snap["event_id"], active["event_id"])
            self.assertEqual(_ch(snap)["state"], 2)
            self.assertEqual(snap["snap_seq"], active["snap_seq"])
        finally:
            eng.stop()

    def test_w3_05_single_regime_exit_and_no_second_release(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.2, dt=0.1)],
            threaded=True,
            data_timeout_s=0.5,
            tick_period_s=0.125,
            listener=cap,
        ).start()
        try:
            for i in range(3):
                eng.submit_data(round(i * 0.1, 3), [(True, True, 20.0)])
            cap.wait_for(lambda s: s["alarm"] == 1 and s["event_id"] == 1, timeout=2.0)
            eng.submit_regime({0: False})
            exit_snap = cap.wait_for(
                lambda s: s["alarm"] == 0 and "regime_exit" in s["release_reason"],
                timeout=2.0,
            )
            self.assertEqual(exit_snap["event_id"], 0)
            self.assertEqual(_ch(exit_snap)["data_quality"], "regime_inactive")
            self.assertEqual(exit_snap["is_data_invalidation_release"], 0)
            time.sleep(0.8)
            snaps = cap.copy_snaps()
            exits = [s for s in snaps if "regime_exit" in s["release_reason"]]
            timeouts = [s for s in snaps if "data_invalid_timeout" in s["release_reason"]]
            self.assertEqual(len(exits), 1)
            self.assertEqual(len(timeouts), 0)
            self.assertTrue(all(s["alarm"] == 0 for s in snaps if s["snap_seq"] >= exit_snap["snap_seq"]))
            self.assertTrue(all(s["release_reason"] == "" for s in snaps if s["snap_seq"] > exit_snap["snap_seq"]))
            ev = eng.get_events()
            self.assertEqual(ev["started"], 1)
            self.assertEqual(ev["closed"], 1)
            self.assertIn("regime_exit", ev["events"][0]["end_reason"])
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=2.0))

    def test_w3_06_recovery_after_real_timeout_with_small_persist(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.6, dt=0.6)],
            threaded=True,
            data_timeout_s=0.6,
            tick_period_s=0.15,
            listener=cap,
        ).start()
        try:
            eng.submit_data(0.0, [(True, True, 20.0)])
            eng.submit_data(0.6, [(True, True, 20.0)])
            cap.wait_for(lambda s: s["alarm"] == 1 and s["event_id"] == 1, timeout=2.0)
            rel = cap.wait_for(
                lambda s: s["alarm"] == 0 and "data_invalid_timeout" in s["release_reason"],
                timeout=2.5,
            )
            self.assertEqual(rel["event_id"], 0)
            eng.submit_data(1.2, [(True, True, 20.0)])
            eng.submit_data(1.8, [(True, True, 20.0)])
            eng.submit_data(2.4, [(True, True, 20.0)])
            rec = cap.wait_for(
                lambda s: s["alarm"] == 1
                and s["event_id"] == 2
                and abs(s["dur_s"] - 1.2) < 1e-6,
                timeout=2.0,
            )
            self.assertEqual(rec["event_id"], 2)
            self.assertEqual(_ch(rec)["state"], 2)
            ev = eng.get_events()
            self.assertEqual(ev["started"], 2)
            self.assertEqual(ev["closed"], 1)
            self.assertEqual(ev["open_at_end"], 1)
            self.assertEqual(ev["violations"], [])
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=2.0))

    def test_w3_07_start_stop_idempotent_and_restart_rejected(self):
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.2, dt=0.1)],
            threaded=True,
            data_timeout_s=0.3,
            tick_period_s=0.075,
        )
        self.assertIs(eng.start(), eng)
        th1 = eng._thread
        self.assertIs(eng.start(), eng)
        self.assertIs(eng._thread, th1)
        self.assertTrue(eng.stop(drain=True, timeout=2.0))
        self.assertTrue(eng.stop(drain=True, timeout=2.0))
        with self.assertRaises(RuntimeError):
            eng.start()
        with self.assertRaises(RuntimeError):
            eng.submit_data(0.0, [(True, True, 20.0)])
        with self.assertRaises(RuntimeError):
            eng.submit_watchdog_tick(rx_now_s=5.0)

    def test_w3_08_listener_seq_strictly_sequential(self):
        seqs = []
        eng = wde.SingleWriterWatchdogEngine(
            [_spec()],
            threaded=False,
            data_timeout_s=3.0,
            tick_period_s=1.0,
            listener=lambda s: seqs.append(s["snap_seq"]),
        )
        for i in range(40):
            eng.submit_data(float(i), [(True, True, 20.0)], rx_now_s=float(i))
        hist = eng.drain()
        self.assertEqual(len(hist), 40)
        self.assertEqual(seqs, list(range(1, 41)))
        self.assertEqual([s["snap_seq"] for s in hist], list(range(1, 41)))

    def test_w3_09_periodic_tick_cadence_bound(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.4, dt=0.1)],
            threaded=True,
            data_timeout_s=0.4,
            tick_period_s=0.1,
            listener=cap,
        ).start()
        try:
            time.sleep(0.62)
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=2.0))
        ticks = [s for s in cap.copy_snaps() if s["event_kind"] == "tick"]
        self.assertGreaterEqual(len(ticks), 3)
        rxs = [s["rx_now_s"] for s in ticks]
        diffs = [b - a for a, b in zip(rxs, rxs[1:])]
        self.assertTrue(diffs)
        mean_dt = sum(diffs) / len(diffs)
        self.assertGreaterEqual(mean_dt, 0.05)
        self.assertLessEqual(mean_dt, 0.22)

    def test_w3_10_external_tick_releases_early_without_waiting_3s(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=3.0, dt=1.0)],
            threaded=True,
            data_timeout_s=3.0,
            tick_period_s=3.0,
            listener=cap,
        ).start()
        try:
            for i in range(4):
                eng.submit_data(float(i), [(True, True, 20.0)])
            cap.wait_for(lambda s: s["alarm"] == 1 and s["event_id"] == 1, timeout=2.0)
            t0 = time.monotonic()
            eng.submit_watchdog_tick(
                rx_now_s=time.monotonic() + 100.0, source="external"
            )
            rel = cap.wait_for(
                lambda s: s["alarm"] == 0 and "data_invalid_timeout" in s["release_reason"],
                timeout=1.5,
            )
            self.assertLess(time.monotonic() - t0, 1.5)
            self.assertEqual(rel["event_id"], 0)
            self.assertEqual(_ch(rel)["data_quality"], "data_timeout")
            self.assertEqual(rel["event_kind"], "tick")
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=2.0))

    def test_w3_11_default_tick_period_realtime_latency_and_jitter(self):
        trials = []
        for trial in range(3):
            cap = _Capture()
            eng = wde.SingleWriterWatchdogEngine(
                [_spec(persist=3.0, dt=1.0)],
                threaded=True,
                data_timeout_s=3.0,
                listener=cap,
            ).start()
            try:
                self.assertEqual(eng.tick_period_s, 0.25)
                health = eng.get_health_status()
                self.assertEqual(health["worker_state"], "running")
                self.assertTrue(health["snapshot_is_live_diagnostic"])
                for i in range(4):
                    eng.submit_data(float(i), [(True, True, 20.0)])
                cap.wait_for(
                    lambda s: s["alarm"] == 1
                    and s["event_id"] == 1
                    and _ch(s)["state"] == 2,
                    timeout=2.0,
                )
                data_snaps = [
                    s for s in cap.copy_snaps() if s["event_kind"] == "data"
                ]
                self.assertTrue(data_snaps)
                last_data_rx = float(data_snaps[-1]["rx_now_s"])
                rel = cap.wait_for(
                    lambda s: s["alarm"] == 0
                    and "data_invalid_timeout" in s["release_reason"],
                    timeout=8.0,
                )
                snaps = cap.copy_snaps()
                ticks = [
                    s
                    for s in snaps
                    if s["event_kind"] == "tick"
                    and s.get("tick_source") == "periodic"
                ]
                self.assertGreaterEqual(len(ticks), 3)
                tick_rx = [float(s["rx_now_s"]) for s in ticks]
                lateness = [
                    max(0.0, float(s["rx_now_s"]) - float(s["scheduled_rx_s"]))
                    for s in ticks
                ]
                intervals = [
                    b - a for a, b in zip(tick_rx, tick_rx[1:])
                ]
                period_devs = [
                    abs(dt - eng.tick_period_s) for dt in intervals
                ]
                release_delay = float(rel["rx_now_s"]) - last_data_rx
                release_overrun = release_delay - eng.data_timeout_s
                self.assertGreaterEqual(
                    release_delay, eng.data_timeout_s - 1e-6
                )
                self.assertLessEqual(release_delay, 8.0)
                self.assertGreaterEqual(release_overrun, -1e-6)
                self.assertLessEqual(release_overrun, 5.0)
                self.assertLessEqual(max(lateness), 5.0)
                self.assertEqual(rel["event_id"], 0)
                self.assertEqual(rel["dur_s"], 0.0)
                self.assertEqual(_ch(rel)["data_quality"], "data_timeout")
                self.assertEqual(rel["event_kind"], "tick")
                self.assertEqual(rel["is_data_invalidation_release"], 1)
                trials.append(
                    {
                        "trial": trial + 1,
                        "release_delay_s": round(release_delay, 6),
                        "release_overrun_s": round(release_overrun, 6),
                        "tick_schedule_lateness_mean_s": round(
                            sum(lateness) / len(lateness), 6
                        ),
                        "tick_schedule_lateness_max_s": round(
                            max(lateness), 6
                        ),
                        "tick_period_max_abs_deviation_s": round(
                            max(period_devs) if period_devs else 0.0, 6
                        ),
                        "periodic_ticks_observed": len(ticks),
                    }
                )
            finally:
                self.assertTrue(eng.stop(drain=True, timeout=2.0))
                health = eng.get_health_status()
                self.assertEqual(health["worker_state"], "stopped")
                self.assertFalse(health["snapshot_is_live_diagnostic"])
        summary = {
            "trials": len(trials),
            "release_delay_s_min": min(x["release_delay_s"] for x in trials),
            "release_delay_s_mean": round(
                sum(x["release_delay_s"] for x in trials) / len(trials), 6
            ),
            "release_delay_s_max": max(x["release_delay_s"] for x in trials),
            "release_overrun_s_max": max(
                x["release_overrun_s"] for x in trials
            ),
            "tick_schedule_lateness_max_s": max(
                x["tick_schedule_lateness_max_s"] for x in trials
            ),
        }
        print(
            "R11R2_REALTIME_METRICS="
            + json.dumps(
                {"trials": trials, "summary": summary}, sort_keys=True
            )
        )


# ====================================================================== W4
class TestW4ControllableClockScenarios(unittest.TestCase):
    def test_w4_01_scenario_a_normal_continuous_frames(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        snaps = []
        for i in range(6):
            rx = float(i)
            out = _submit_drive(eng, float(i), [(True, True, 20.0)], rx, snaps)
            for s in out:
                _assert_snapshot_invariants(self, s, 1)
        s = eng.get_snapshot()
        self.assertEqual(s["alarm"], 1)
        self.assertEqual(s["event_id"], 1)
        self.assertEqual(s["dur_s"], 5.0)
        self.assertEqual(_ch(s)["state"], 2)
        self.assertEqual(_ch(s)["data_quality"], "ok")
        self.assertEqual(s["release_reason"], "")
        self.assertFalse(any("data_invalid_timeout" in x["release_reason"] for x in snaps))

    def test_w4_02_scenario_b_data_stops_over_3s(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        snaps = []
        _activate_engine(eng, snaps=snaps)
        snaps.extend(eng.advance_to(6.5))
        timeout_snap = _find_rel(snaps, "data_invalid_timeout")
        self.assertEqual(timeout_snap["alarm"], 0)
        self.assertEqual(timeout_snap["event_id"], 0)
        self.assertEqual(timeout_snap["dur_s"], 0.0)
        self.assertEqual(_ch(timeout_snap)["data_quality"], "data_timeout")
        self.assertEqual(timeout_snap["event_kind"], "tick")
        self.assertEqual(timeout_snap["is_data_invalidation_release"], 1)
        ev = eng.get_events()
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (1, 1, 0))
        self.assertEqual(ev["violations"], [])

    def test_w4_03_scenario_c_data_stops_over_30s(self):
        eng = _manual(data_timeout=3.0, tick_period=0.5)
        snaps = []
        _activate_engine(eng, snaps=snaps)
        snaps.extend(eng.advance_to(40.0))
        rels = [s for s in snaps if s["release_reason"]]
        self.assertEqual(len(rels), 1)
        self.assertIn("data_invalid_timeout", rels[0]["release_reason"])
        self.assertFalse(any("recovered" in s["release_reason"] for s in snaps))
        self.assertTrue(all(s["alarm"] == 0 for s in snaps if s["snap_seq"] > rels[0]["snap_seq"]))
        final = eng.get_snapshot()
        self.assertEqual(final["alarm"], 0)
        self.assertEqual(final["event_id"], 0)
        self.assertEqual(final["dur_s"], 0.0)
        self.assertEqual(final["data_quality"], "data_timeout")
        ev = eng.get_events()
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (1, 1, 0))

    def test_w4_04_scenario_d_device_timestamp_frozen_frames_keep_arriving(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        snaps = []
        _activate_engine(eng, snaps=snaps)
        for i in range(1, 11):
            rx = 3.0 + i * 0.5
            snaps.extend(
                _submit_drive(eng, 3.0, [(True, True, 20.0)], rx, None)
            )
        rels = [s for s in snaps if s["release_reason"]]
        self.assertEqual(len(rels), 1)
        self.assertIn("data_invalid_timeout", rels[0]["release_reason"])
        self.assertFalse(any("recovered" in s["release_reason"] for s in snaps))
        final = eng.get_snapshot()
        self.assertEqual(final["alarm"], 0)
        self.assertEqual(final["event_id"], 0)
        self.assertEqual(final["dur_s"], 0.0)
        self.assertEqual(final["data_quality"], "data_timeout")
        self.assertEqual(final["event_kind"], "data")
        ev = eng.get_events()
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (1, 1, 0))
        self.assertIn("data_invalid_timeout", ev["events"][0]["end_reason"])

    def test_w4_05_scenario_e_exact_boundary_simultaneous_tick_and_data(self):
        eng = _manual(data_timeout=3.0, tick_period=10.0)
        _activate_engine(eng)
        eng.submit_watchdog_tick(rx_now_s=6.0, source="external")
        eng.submit_data(4.0, [(True, True, 20.0)], rx_now_s=6.0)
        snaps = eng.advance_to(6.0)
        self.assertFalse(any(s["release_reason"] for s in snaps))
        final = eng.get_snapshot()
        self.assertEqual(final["alarm"], 1)
        self.assertEqual(final["event_id"], 1)
        self.assertEqual(final["dur_s"], 4.0)
        self.assertEqual(_ch(final)["state"], 2)
        ev = eng.get_events()
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (1, 0, 1))

    def test_w4_06_scenario_e_over_boundary_release_then_clean_new_event(self):
        eng = _manual(data_timeout=3.0, tick_period=10.0)
        _activate_engine(eng)
        eng.submit_watchdog_tick(rx_now_s=6.01, source="external")
        eng.submit_data(4.0, [(True, True, 20.0)], rx_now_s=6.01)
        snaps = eng.advance_to(6.01)
        self.assertGreaterEqual(len(snaps), 2)
        rel = [s for s in snaps if "data_invalid_timeout" in s["release_reason"]]
        self.assertEqual(len(rel), 1)
        self.assertEqual(rel[0]["alarm"], 0)
        self.assertEqual(rel[0]["event_id"], 0)
        rec = snaps[-1]
        self.assertEqual(_ch(rec)["state"], asm.ST_PENDING)
        self.assertEqual(rec["alarm"], 0)
        self.assertEqual(rec["event_id"], 0)
        self.assertEqual(rec["dur_s"], 0.0)
        self.assertEqual(rec["release_reason"], "")
        self.assertEqual(rec["data_quality"], "ok")
        for t_new, rx in ((5.0, 6.02), (6.0, 6.03), (7.0, 6.04)):
            _submit_drive(eng, t_new, [(True, True, 20.0)], rx, snaps)
        final = eng.get_snapshot()
        self.assertEqual(final["alarm"], 1)
        self.assertEqual(final["event_id"], 2)
        self.assertEqual(final["dur_s"], 3.0)
        ev = eng.get_events()
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (2, 1, 1))
        self.assertIn("data_invalid_timeout", ev["events"][0]["end_reason"])
        self.assertEqual(ev["violations"], [])

    def test_w4_07_scenario_f_watchdog_tick_during_regime_exit_same_clock(self):
        for order in ("regime_first", "tick_first"):
            eng = _manual(data_timeout=3.0, tick_period=10.0)
            _activate_engine(eng)
            if order == "regime_first":
                eng.submit_regime({0: False}, rx_now_s=6.5)
                eng.submit_watchdog_tick(rx_now_s=6.5, source="external")
            else:
                eng.submit_watchdog_tick(rx_now_s=6.5, source="external")
                eng.submit_regime({0: False}, rx_now_s=6.5)
            snaps = eng.advance_to(6.5)
            rels = [s for s in snaps if s["release_reason"]]
            self.assertEqual(len(rels), 1)
            self.assertIn("regime_exit", rels[0]["release_reason"])
            self.assertFalse(any("data_invalid_timeout" in s["release_reason"] for s in snaps))
            self.assertEqual(rels[0]["event_id"], 0)
            self.assertEqual(rels[0]["dur_s"], 0.0)
            self.assertEqual(_ch(rels[0])["data_quality"], "regime_inactive")
            self.assertEqual(rels[0]["is_data_invalidation_release"], 0)
            ev = eng.get_events()
            self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (1, 1, 0))
            self.assertIn("regime_exit", ev["events"][0]["end_reason"])

    def test_w4_08_regime_disable_then_enable_no_stale_duration_inherited(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        snaps = []
        _activate_engine(eng, snaps=snaps)
        snaps.extend(eng.advance_to(4.0))
        eng.submit_regime({0: False}, rx_now_s=4.0)
        snaps.extend(eng.advance_to(4.0))
        exit_s = _find_rel(snaps, "regime_exit")
        self.assertEqual(exit_s["alarm"], 0)
        self.assertEqual(exit_s["event_id"], 0)
        self.assertEqual(exit_s["dur_s"], 0.0)
        self.assertEqual(_ch(exit_s)["data_quality"], "regime_inactive")
        snaps.extend(eng.advance_to(10.0))
        self.assertEqual(eng.get_snapshot()["alarm"], 0)
        eng.submit_regime({0: True}, rx_now_s=11.0)
        snaps.extend(eng.advance_to(11.0))
        regime_enable_snaps = [
            s for s in snaps
            if s["event_kind"] == "regime" and s["rx_now_s"] == 11.0
        ]
        self.assertTrue(regime_enable_snaps)
        self.assertEqual(_ch(regime_enable_snaps[0])["data_quality"], "regime_inactive")
        for t_new, rx in ((5.0, 11.1), (6.0, 11.2), (7.0, 11.3), (8.0, 11.4)):
            _submit_drive(eng, t_new, [(True, True, 20.0)], rx, snaps)
        final = eng.get_snapshot()
        self.assertEqual(final["alarm"], 1)
        self.assertEqual(final["event_id"], 2)
        self.assertEqual(final["dur_s"], 3.0)
        ev = eng.get_events()
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (2, 1, 1))
        self.assertIn("regime_exit", ev["events"][0]["end_reason"])

    def test_w4_09_partial_channel_outage_and_listener_fault(self):
        specs = [_spec("a", persist=3.0, dt=1.0), _spec("b", persist=3.0, dt=1.0)]
        eng = _manual(specs=specs, data_timeout=3.0, tick_period=0.25)
        snaps = []
        for i in range(4):
            _submit_drive(
                eng, float(i), [(True, True, 20.0), (True, True, 20.0)], float(i), snaps
            )
        self.assertEqual(eng.get_snapshot()["alarm"], 1)
        self.assertEqual(eng.get_snapshot()["event_id"], 1)
        for i in (4, 5, 6):
            _submit_drive(
                eng,
                float(i),
                [(True, True, 20.0), (True, False, None)],
                float(i),
                snaps,
            )
        snaps.extend(eng.advance_to(6.25))
        final = eng.get_snapshot()
        self.assertEqual(final["alarm"], 1)
        self.assertEqual(final["event_id"], 1)
        self.assertEqual(_ch(final, 0)["state"], 2)
        self.assertEqual(_ch(final, 0)["release_reason"], "")
        self.assertEqual(_ch(final, 1)["state"], 0)
        self.assertIn("data_invalid_timeout", _ch(final, 1)["release_reason"])
        self.assertEqual(_ch(final, 1)["data_quality"], "data_timeout")
        self.assertFalse(any("recovered" in s["release_reason"] for s in snaps))
        ev = eng.get_events()
        self.assertEqual(ev["violations"], [])
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (1, 0, 1))

        def bad_listener(_snap):
            raise RuntimeError("listener boom")

        eng2 = _manual(listener=bad_listener, data_timeout=1.0, tick_period=0.25)
        eng2.submit_data(0.0, [(True, True, 20.0)], rx_now_s=0.0)
        eng2.advance_to(0.0)
        eng2.advance_to(1.5)
        self.assertTrue(eng2.get_listener_errors())
        self.assertEqual(eng2.get_snapshot()["alarm"], 0)
        self.assertEqual(_ch(eng2.get_snapshot())["data_quality"], "data_timeout")

    def test_w4_10_method_families_isolated_no_shared_event_or_duration(self):
        families = {}
        for ch_name, (fam, mode, _rule, _needs_tb) in ima.STATIC_CHANNEL_SPEC.items():
            families.setdefault(fam, []).append(
                _spec(ch_name, enter=10.0, mode=mode, persist=1.0, dt=1.0)
            )
        self.assertEqual(len(families["m1"]), 4)
        self.assertEqual(len(families["m2"]), 1)
        self.assertEqual(len(families["m3"]), 3)
        self.assertEqual(len(families["m4"]), 3)
        engines = {}
        for fam, specs in families.items():
            engines[fam] = _manual(
                specs=specs,
                data_timeout=3.0,
                tick_period=0.25,
                attribution=(fam == "m4"),
            )
        for fam, eng in engines.items():
            nc = len(families[fam])
            for i in range(2):
                _submit_drive(
                    eng,
                    float(i),
                    [(True, True, 20.0)] * nc,
                    float(i),
                )
                _assert_snapshot_invariants(self, eng.get_snapshot(), nc)
            s = eng.get_snapshot()
            self.assertEqual(s["alarm"], 1, fam)
            self.assertEqual(s["event_id"], 1, fam)
        # Advance only m2 past timeout; other families must remain untouched ACTIVE.
        m2 = engines["m2"]
        m2_snaps = m2.advance_to(5.0)
        m2_rel = [s for s in m2_snaps if "data_invalid_timeout" in s["release_reason"]]
        self.assertEqual(len(m2_rel), 1)
        self.assertEqual(m2.get_snapshot()["alarm"], 0)
        self.assertEqual(m2.get_snapshot()["event_id"], 0)
        self.assertEqual(_ch(m2_rel[0])["data_quality"], "data_timeout")
        for fam in ("m1", "m3", "m4"):
            s = engines[fam].get_snapshot()
            self.assertEqual(s["alarm"], 1, fam)
            self.assertEqual(s["event_id"], 1, fam)
            self.assertEqual(s["dur_s"], 1.0, fam)
        m4 = engines["m4"].get_snapshot()
        self.assertIn(m4["attr"], ("filter_clogging", "flow_anomaly", "thermal_residual_ambiguous"))

    def test_w4_11_recovery_new_event_id_and_fresh_duration(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        snaps = []
        _activate_engine(eng, snaps=snaps)
        snaps.extend(eng.advance_to(7.0))
        old_events = eng.get_events()
        self.assertEqual((old_events["started"], old_events["closed"], old_events["open_at_end"]), (1, 1, 0))
        for i, rx in enumerate((10.0, 11.0, 12.0, 13.0)):
            _submit_drive(eng, float(10 + i), [(True, True, 20.0)], rx, snaps)
        final = eng.get_snapshot()
        self.assertEqual(final["alarm"], 1)
        self.assertEqual(final["event_id"], 2)
        self.assertEqual(final["dur_s"], 3.0)
        ev = eng.get_events()
        self.assertEqual((ev["started"], ev["closed"], ev["open_at_end"]), (2, 1, 1))
        self.assertEqual(ev["events"][0]["event_id"], 1)
        self.assertEqual(ev["events"][1]["event_id"], 2)
        self.assertIn("data_invalid_timeout", ev["events"][0]["end_reason"])
        self.assertEqual(ev["violations"], [])

    def test_w4_12_open_event_at_end_tracker_shape(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        _activate_engine(eng)
        ev = eng.get_events()
        self.assertEqual(ev["started"], 1)
        self.assertEqual(ev["closed"], 0)
        self.assertEqual(ev["open_at_end"], 1)
        self.assertEqual(ev["started"], ev["closed"] + ev["open_at_end"])
        self.assertEqual(ev["events"][0]["event_id"], 1)
        self.assertEqual(ev["events"][0]["start_is_data_row"], 1)
        self.assertEqual(ev["events"][0]["start_t"], 3.0)
        self.assertEqual(ev["violations"], [])

    def _random_script(self, seed=20261228, n=1000):
        rng = random.Random(seed)
        script = []
        rx = 0.0
        t_last = 0.0
        for _ in range(n):
            rx = round(rx + rng.choice([0.0, 0.05, 0.1, 0.2, 0.5]), 4)
            kind = rng.choices(
                ["data", "tick", "regime", "idle"], weights=[60, 20, 10, 10]
            )[0]
            if kind == "data":
                t_choice = rng.random()
                if t_choice < 0.65:
                    t_last = round(t_last + rng.choice([0.0, 0.1, 0.5, 1.0, 1.6]), 4)
                    t_raw = t_last
                elif t_choice < 0.75:
                    t_raw = t_last
                elif t_choice < 0.83:
                    t_raw = round(t_last - 0.5, 4)
                elif t_choice < 0.89:
                    t_raw = float("nan")
                elif t_choice < 0.94:
                    t_raw = float("inf")
                else:
                    t_raw = None
                samples = []
                for _c in range(2):
                    en = rng.random() < 0.88
                    dv = rng.random() < 0.82
                    sc_choice = rng.choice([20.0, 0.0, 5.0, 11.0, 9.0, float("nan")])
                    samples.append((en, dv, sc_choice))
                script.append(("data", rx, (t_raw, samples)))
            elif kind == "tick":
                script.append(("tick", rx, {}))
            elif kind == "regime":
                script.append(("regime", rx, {rng.randrange(2): rng.random() < 0.5}))
            else:
                script.append(("idle", rx, {}))
        return script

    def _replay_script(self, script):
        specs = [
            _spec("c0", enter=10.0, mode="gt", persist=1.0, dt=1.0),
            _spec("c1", enter=10.0, mode="abs_gt", persist=1.0, dt=1.0),
        ]
        listener_snaps = []
        eng = _manual(
            specs=specs,
            data_timeout=2.0,
            tick_period=0.25,
            listener=lambda s: listener_snaps.append(s),
        )
        for kind, rx, payload in script:
            eng.advance_to(rx)
            if kind == "data":
                eng.submit_data(payload[0], payload[1], rx_now_s=rx)
            elif kind == "tick":
                eng.submit_watchdog_tick(rx_now_s=rx, source="external")
            elif kind == "regime":
                eng.submit_regime(payload, rx_now_s=rx)
            eng.advance_to(rx)
        last_rx = script[-1][1] if script else 0.0
        eng.advance_to(last_rx + 2.5)
        return eng, listener_snaps

    def test_w4_13_1000_random_interleaved_deterministic(self):
        script = self._random_script()
        eng1, snaps1 = self._replay_script(script)
        eng2, snaps2 = self._replay_script(script)
        self.assertEqual(len(snaps1), len(snaps2))
        self.assertEqual(
            json.dumps(snaps1, sort_keys=True),
            json.dumps(snaps2, sort_keys=True),
        )
        self.assertEqual(eng1.get_events(), eng2.get_events())
        self.assertEqual(eng1.get_enqueue_log(), eng2.get_enqueue_log())
        for s in snaps1:
            _assert_snapshot_invariants(self, s, 2)
        ev = eng1.get_events()
        self.assertEqual(ev["started"], ev["closed"] + ev["open_at_end"])
        self.assertEqual(ev["violations"], [])

    def test_w4_14_twenty_event_lifecycles_tracker_invariants(self):
        eng = _manual(data_timeout=2.0, tick_period=0.25)
        snaps = []
        for cycle in range(20):
            base_t = cycle * 10.0
            base_rx = cycle * 10.0
            for k in range(4):
                snaps.extend(
                    _submit_drive(
                        eng,
                        base_t + k,
                        [(True, True, 20.0)],
                        base_rx + k,
                        None,
                    )
                )
            snaps.extend(eng.advance_to(base_rx + 7.5))
        ev = eng.get_events()
        self.assertEqual(ev["started"], 20)
        self.assertEqual(ev["closed"], 20)
        self.assertEqual(ev["open_at_end"], 0)
        self.assertEqual(ev["started"], ev["closed"] + ev["open_at_end"])
        self.assertEqual([e["event_id"] for e in ev["events"]], list(range(1, 21)))
        self.assertTrue(all(e.get("end_reason") for e in ev["events"]))
        self.assertTrue(
            all("data_invalid_timeout" in e["end_reason"] for e in ev["events"])
        )
        self.assertEqual(ev["violations"], [])

    def test_w4_15_nonuniform_integration_weights_align_state_intervals(self):
        ts = [0.0, 0.1, 0.4, 2.0, 2.5, 2.5, 4.0]
        edt = 1.0
        max_gap = 1.5
        w_step = asm.compute_step_weights(ts, edt, max_gap)
        w_state = asm.compute_state_interval_weights(ts, edt, max_gap)
        self.assertEqual([round(x, 6) for x in w_step], [1.0, 0.1, 0.3, 0.0, 0.5, 0.0, 1.5])
        self.assertEqual([round(x, 6) for x in w_state], [0.1, 0.3, 1.0, 0.5, 0.0, 1.5, 1.0])
        confirmed = [0, 0, 1, 1, 0, 0, 1]
        event_ids = [0, 0, 1, 1, 0, 0, 2]
        metrics, events = asm.compute_engineering_metrics(
            ts,
            [False] * 7,
            confirmed,
            confirmed,
            None,
            "none",
            edt,
            event_id_seq=event_ids,
        )
        self.assertEqual(len(events), 2)
        self.assertAlmostEqual(events[0]["duration_s"], 1.5, places=6)
        self.assertAlmostEqual(events[0]["span_s"], 1.6, places=6)
        self.assertAlmostEqual(events[1]["duration_s"], 1.0, places=6)
        self.assertEqual(events[1]["span_s"], 0.0)
        self.assertAlmostEqual(metrics["false_alarm_duration_s"], 2.5, places=6)

    def test_w4_16_no_false_recovered_and_dq_enum_never_drift(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        snaps = []
        _activate_engine(eng, snaps=snaps)
        snaps.extend(eng.advance_to(7.0))
        _submit_drive(eng, 4.0, [(True, True, 0.0)], 8.0, snaps)
        snaps.extend(eng.advance_to(10.0))
        for s in snaps:
            for ch in s["channels"]:
                self.assertIn(ch["data_quality"], ALLOWED_DQ)
                self.assertIn(ch["release_reason"], ALLOWED_REL)
                if ch["release_reason"] == "recovered":
                    self.assertEqual(ch["state"], 0)
                    self.assertEqual(ch["data_quality"], "ok")
            self.assertNotIn("recovered", s["release_reason"])
        self.assertEqual(eng.get_snapshot()["data_quality"], "ok")
        self.assertEqual(eng.get_snapshot()["release_reason"], "")
        self.assertEqual(eng.get_snapshot()["alarm"], 0)


# ====================================================================== W5
class TestW5Concurrency(unittest.TestCase):
    def test_w5_01_eight_submitter_threads_all_ack_contiguous(self):
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.5, dt=0.2)],
            threaded=True,
            data_timeout_s=2.0,
            tick_period_s=100.0,
        ).start()
        results = []
        errors = []

        def worker(tid):
            try:
                seqs = []
                for i in range(500):
                    seqs.append(
                        eng.submit_data(
                            float(tid * 1000 + i),
                            [(True, True, 20.0 if (i % 3 == 0) else 0.0)],
                        )
                    )
                results.append(seqs)
            except Exception as exc:
                errors.append(repr(exc))

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
        try:
            for th in threads:
                th.start()
            for th in threads:
                th.join(timeout=20.0)
                self.assertFalse(th.is_alive())
        finally:
            alive = eng.stop(drain=True, timeout=10.0)
        self.assertEqual(errors, [])
        self.assertTrue(alive)
        all_seqs = sorted(s for sub in results for s in sub)
        self.assertEqual(len(all_seqs), 4000)
        self.assertEqual(all_seqs, list(range(1, 4001)))
        self.assertEqual(eng.get_snapshot()["snap_seq"], 4000)

    def test_w5_02_ten_thousand_snapshot_reads_during_writes(self):
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.5, dt=0.2)],
            threaded=True,
            data_timeout_s=2.0,
            tick_period_s=0.5,
        ).start()
        done = threading.Event()

        def writer():
            for i in range(1500):
                eng.submit_data(float(i) * 0.2, [(True, True, 20.0 if i % 4 == 0 else 0.0)])
            done.set()

        th = threading.Thread(target=writer)
        th.start()
        try:
            bad = []
            for i in range(10000):
                try:
                    s = eng.get_snapshot()
                    if s["alarm"] not in (0, 1):
                        bad.append(i)
                except Exception as exc:
                    bad.append(repr(exc))
                if i % 500 == 0 and done.is_set() and i > 1000:
                    pass
            th.join(timeout=10.0)
            self.assertFalse(th.is_alive())
            self.assertEqual(bad, [])
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=5.0))

    def test_w5_03_snapshot_invariants_and_tracker_under_concurrency(self):
        snaps = []
        lock = threading.Lock()

        def listener(s):
            with lock:
                snaps.append(s)

        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.5, dt=0.25)],
            threaded=True,
            data_timeout_s=1.0,
            tick_period_s=0.25,
            listener=listener,
        ).start()

        def submitter(tid):
            for i in range(400):
                eng.submit_data(
                    float(i) * 0.25,
                    [(True, True, 20.0 if i % 5 == 0 else 0.0)],
                )

        try:
            ts = [threading.Thread(target=submitter, args=(i,)) for i in range(4)]
            for t in ts:
                t.start()
            for t in ts:
                t.join(timeout=10.0)
                self.assertFalse(t.is_alive())
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=5.0))
        self.assertGreater(len(snaps), 100)
        for s in snaps:
            self.assertEqual((s["event_id"] > 0), (s["alarm"] == 1))
            self.assertGreaterEqual(s["dur_s"], 0.0)
        ev = eng.get_events()
        self.assertEqual(ev["started"], ev["closed"] + ev["open_at_end"])
        self.assertEqual(ev["violations"], [])
        ids = [e["event_id"] for e in ev["events"]]
        self.assertEqual(ids, sorted(set(ids)))

    def test_w5_04_interleaved_concurrent_writes_converge_valid(self):
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.3, dt=0.1)],
            threaded=True,
            data_timeout_s=0.5,
            tick_period_s=0.1,
        ).start()
        errors = []

        def data_writer():
            try:
                for i in range(300):
                    eng.submit_data(float(i) * 0.1, [(True, True, 20.0 if i % 3 == 0 else 0.0)])
            except Exception as exc:
                errors.append(repr(exc))

        def tick_writer():
            try:
                for i in range(300):
                    eng.submit_watchdog_tick(rx_now_s=None, source="external")
            except Exception as exc:
                errors.append(repr(exc))

        def regime_writer():
            try:
                for i in range(100):
                    eng.submit_regime({0: bool(i % 2)})
            except Exception as exc:
                errors.append(repr(exc))

        threads = [
            threading.Thread(target=data_writer),
            threading.Thread(target=tick_writer),
            threading.Thread(target=regime_writer),
        ]
        try:
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=10.0)
                self.assertFalse(t.is_alive())
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=5.0))
        self.assertEqual(errors, [])
        snap = eng.get_snapshot()
        _assert_snapshot_invariants(self, snap, 1)
        ev = eng.get_events()
        self.assertEqual(ev["started"], ev["closed"] + ev["open_at_end"])
        self.assertEqual(ev["violations"], [])

    def test_w5_05_cross_thread_manual_driver_rejected(self):
        eng = _manual(data_timeout=2.0, tick_period=0.5)
        eng.submit_data(0.0, [(True, True, 20.0)], rx_now_s=0.0)
        self.assertTrue(eng.pump_once())
        eng.submit_data(1.0, [(True, True, 20.0)], rx_now_s=1.0)
        caught = []

        def other_thread():
            try:
                eng.pump_once()
            except Exception as exc:
                caught.append(type(exc).__name__ + ":" + str(exc))

        th = threading.Thread(target=other_thread)
        th.start()
        th.join(timeout=2.0)
        self.assertFalse(th.is_alive())
        self.assertEqual(len(caught), 1)
        self.assertIn("RuntimeError", caught[0])
        self.assertIn("single-writer", caught[0])
        self.assertEqual(eng.get_snapshot()["snap_seq"], 1)

    def test_w5_06_stop_drain_processes_accepted_events_and_rejects_new(self):
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.5, dt=0.2)],
            threaded=True,
            data_timeout_s=1.5,
            tick_period_s=100.0,
        ).start()
        accepted = []
        for i in range(100):
            accepted.append(eng.submit_data(float(i) * 0.2, [(True, True, 20.0)]))
        self.assertTrue(eng.stop(drain=True, timeout=5.0))
        self.assertEqual(eng.get_snapshot()["snap_seq"], 100)
        with self.assertRaises(RuntimeError):
            eng.submit_data(99.0, [(True, True, 20.0)])
        with self.assertRaises(RuntimeError):
            eng.submit_regime({0: False})
        self.assertEqual(len(accepted), 100)

    def test_w5_07_same_key_priority_regime_tick_data(self):
        eng = _manual(data_timeout=3.0, tick_period=10.0)
        order = []
        eng._listener = lambda s: order.append((s["event_seq"], s["event_kind"]))
        events = []
        for i in range(100):
            events.append(("regime", {0: True}))
            events.append(("tick", None))
            events.append(("data", (float(i), [(True, True, 20.0)])))
            events.append(("tick", None))
        rng = random.Random(7)
        rng.shuffle(events)
        for kind, payload in events:
            if kind == "regime":
                eng.submit_regime(payload, rx_now_s=5.0)
            elif kind == "tick":
                eng.submit_watchdog_tick(rx_now_s=5.0, source="external")
            else:
                eng.submit_data(payload[0], payload[1], rx_now_s=5.0)
        snaps = eng.drain()
        ranks = {"regime": 0, "tick": 1, "data": 2}
        kind_sequence = [s["event_kind"] for s in snaps]
        self.assertEqual(len(kind_sequence), 400)
        # regroup by equal rank order: compute rank sequence and assert non-decreasing within same key
        rank_seq = [ranks[k] for k in kind_sequence]
        self.assertEqual(rank_seq, sorted(rank_seq))
        log = eng.get_enqueue_log()
        keys = sorted({row[0] for row in log})
        self.assertEqual(keys, [5.0])
        sorted_log = sorted(log, key=lambda row: (row[0], row[1], row[2]))
        self.assertEqual([row[3] for row in sorted_log], kind_sequence)

    def test_w5_08_watchdog_releases_stuck_alarm_under_frozen_timestamp_flood(self):
        cap = _Capture()
        eng = wde.SingleWriterWatchdogEngine(
            [_spec(persist=0.3, dt=0.5)],
            threaded=True,
            data_timeout_s=0.5,
            tick_period_s=0.125,
            listener=cap,
        ).start()
        try:
            eng.submit_data(0.0, [(True, True, 20.0)])
            eng.submit_data(0.5, [(True, True, 20.0)])
            cap.wait_for(lambda s: s["alarm"] == 1 and s["event_id"] == 1, timeout=2.0)
            deadline = time.monotonic() + 1.1
            while time.monotonic() < deadline:
                eng.submit_data(0.5, [(True, True, 20.0)])
                time.sleep(0.005)
            rel = cap.wait_for(
                lambda s: s["alarm"] == 0 and "data_invalid_timeout" in s["release_reason"],
                timeout=2.0,
            )
            self.assertEqual(rel["event_id"], 0)
            self.assertEqual(rel["dur_s"], 0.0)
            self.assertEqual(_ch(rel)["data_quality"], "data_timeout")
            # Frozen-timestamp flood: release may come from a watchdog tick or from the
            # next data row's S4a local-clock timeout check; never from recovered.
            self.assertIn(rel["event_kind"], ("tick", "data"))
            self.assertNotIn("recovered", rel["release_reason"])
            time.sleep(0.15)
            self.assertEqual(eng.get_snapshot()["alarm"], 0)
            self.assertEqual(eng.get_snapshot()["event_id"], 0)
        finally:
            self.assertTrue(eng.stop(drain=True, timeout=2.0))

    def test_w5_09_repeated_start_stop_and_rejections(self):
        for _ in range(3):
            eng = wde.SingleWriterWatchdogEngine(
                [_spec(persist=0.2, dt=0.1)],
                threaded=True,
                data_timeout_s=0.3,
                tick_period_s=0.075,
            )
            eng.start()
            eng.start()
            self.assertTrue(eng.stop(drain=True, timeout=2.0))
            self.assertTrue(eng.stop(drain=False, timeout=1.0))
            with self.assertRaises(RuntimeError):
                eng.start()
            with self.assertRaises(RuntimeError):
                eng.submit_regime({0: False})

    def test_w5_10_fifty_lifecycles_no_thread_leak(self):
        prefix = "r11r2-watchdog-"
        baseline = [
            t.name for t in threading.enumerate() if t.name.startswith(prefix)
        ]
        for _ in range(50):
            eng = wde.SingleWriterWatchdogEngine(
                [_spec(persist=0.05, dt=0.05)],
                threaded=True,
                data_timeout_s=0.1,
                tick_period_s=0.025,
            )
            eng.start()
            eng.submit_data(0.0, [(True, True, 20.0)])
            self.assertTrue(eng.stop(drain=True, timeout=2.0))
        time.sleep(0.05)
        after = [t.name for t in threading.enumerate() if t.name.startswith(prefix)]
        self.assertEqual(after, baseline)


# ====================================================================== W6
class TestW6FusionSlicingMetrics(unittest.TestCase):
    def test_w6_01_method_fusion_signatures_unchanged(self):
        sig_step = inspect.signature(asm.MethodFusion.step)
        sig_tick = inspect.signature(asm.MethodFusion.tick)
        self.assertEqual(list(sig_step.parameters), ["self", "t", "ch_steps"])
        self.assertEqual(list(sig_tick.parameters), ["self", "ch_steps"])
        self.assertEqual(list(inspect.signature(asm.MethodFusion.__init__).parameters),
                         ["self", "channel_names", "expected_dt_s", "attribution"])

    def test_w6_02_channel_sm_signatures(self):
        init_p = list(inspect.signature(asm.ChannelStateMachine.__init__).parameters)
        self.assertEqual(
            init_p,
            [
                "self",
                "enter_th",
                "mode",
                "persist_s",
                "expected_dt_s",
                "calib_margin_factor",
                "max_gap_factor",
                "data_timeout_s",
            ],
        )
        step_p = list(inspect.signature(asm.ChannelStateMachine.step).parameters)
        self.assertEqual(step_p, ["self", "t_raw", "enabled", "data_valid", "score", "rx_now_s"])
        self.assertEqual(
            list(inspect.signature(asm.ChannelStateMachine.tick).parameters), ["self", "rx_now_s"]
        )
        self.assertEqual(
            list(inspect.signature(asm.ChannelStateMachine.set_enabled).parameters),
            ["self", "enabled", "rx_now_s"],
        )

    def test_w6_03_fusion_or_masks_and_zero_duration_fields(self):
        fus = asm.MethodFusion(["a", "b"], 1.0)
        f = fus.step(
            0.0,
            [
                {"ts_ok": 1, "enabled": 1, "ch_valid": 1, "exceed": 1, "alarm": 0,
                 "state": 1, "release_reason": "", "retrigger": 0},
                {"ts_ok": 1, "enabled": 1, "ch_valid": 1, "exceed": 0, "alarm": 0,
                 "state": 0, "release_reason": "", "retrigger": 0},
            ],
        )
        self.assertEqual(f["raw"], 1)
        self.assertEqual(f["alarm"], 0)
        self.assertEqual(f["event_id"], 0)
        for k in f:
            self.assertNotIn("dur", k)
        self.assertEqual(set(f.keys()), {
            "raw", "alarm", "event_id", "fusion_mode", "enabled_mask", "valid_mask",
            "exceed_mask", "ch_alarm_mask", "active_state_mask", "new_confirm_mask",
            "rel_str", "retrig", "attr", "ts_ok_row",
        })

    def test_w6_04_four_method_families_independent_event_streams(self):
        names_by_fam = {}
        for name, (fam, _mode, _rule, _tb) in ima.STATIC_CHANNEL_SPEC.items():
            names_by_fam.setdefault(fam, []).append(name)
        fus = {fam: asm.MethodFusion(names, 1.0, attribution=(fam == "m4"))
               for fam, names in names_by_fam.items()}
        out = {}
        for fam, names in names_by_fam.items():
            rows = []
            for t in range(4):
                ch_steps = []
                for idx, _n in enumerate(names):
                    state = 2 if (fam == "m1" or idx == 0) else 0
                    ch_steps.append({
                        "ts_ok": 1, "enabled": 1, "ch_valid": 1, "exceed": 1 if state == 2 else 0,
                        "alarm": 1 if state == 2 else 0, "state": state,
                        "release_reason": "", "retrigger": 0,
                    })
                rows.append(fus[fam].step(float(t), ch_steps))
            out[fam] = rows
        for fam, rows in out.items():
            self.assertEqual(rows[-1]["alarm"], 1)
            self.assertEqual(rows[-1]["event_id"], 1)
            self.assertEqual(rows[0]["alarm"], 1)
            self.assertEqual(rows[0]["event_id"], 1)
        self.assertEqual(out["m2"][-1]["ch_alarm_mask"], 1)
        self.assertEqual(out["m4"][-1]["attr"], "filter_clogging")
        self.assertEqual(out["m1"][-1]["event_id"], 1)

    def test_w6_05_nondata_tick_fusion_mode_and_last_active_not_refreshed(self):
        names = ["c", "f", "t"]
        fus = asm.MethodFusion(names, 1.0, attribution=True)
        active = [
            {"ts_ok": 1, "enabled": 1, "ch_valid": 1, "exceed": 1, "alarm": 1,
             "state": 2, "release_reason": "", "retrigger": 0}
        ] * 3
        f0 = fus.step(10.0, active)
        self.assertEqual(f0["fusion_mode"], 2)
        saved_lav = list(fus.last_active_valid_t)
        ticks = [
            {"ts_ok": 0, "enabled": 1, "ch_valid": 0, "exceed": 0, "alarm": 1,
             "state": 2, "release_reason": "", "retrigger": 0}
        ] * 3
        ft = fus.tick(ticks)
        self.assertEqual(ft["ts_ok_row"], 0)
        self.assertEqual(ft["alarm"], 1)
        self.assertEqual(ft["fusion_mode"], 1)
        self.assertEqual(fus.last_active_valid_t, saved_lav)
        f1 = fus.step(11.0, active)
        self.assertEqual(f1["fusion_mode"], 2)

    def test_w6_06_nondata_tick_event_id_lifecycle(self):
        fus = asm.MethodFusion(["c"], 1.0)
        base = {"ts_ok": 0, "enabled": 1, "ch_valid": 0, "exceed": 0, "alarm": 0,
                "state": 0, "release_reason": "", "retrigger": 0}
        act = dict(base, alarm=1, state=2)
        ft1 = fus.tick([act])
        self.assertEqual(ft1["event_id"], 1)
        ft2 = fus.tick([act])
        self.assertEqual(ft2["event_id"], 1)
        rel = dict(base, state=0, release_reason="data_invalid_timeout")
        ft3 = fus.tick([rel])
        self.assertEqual(ft3["alarm"], 0)
        self.assertEqual(ft3["event_id"], 0)
        self.assertEqual(ft3["rel_str"], "c:data_invalid_timeout")
        ft4 = fus.tick([act])
        self.assertEqual(ft4["event_id"], 2)
        self.assertEqual(ft4["ts_ok_row"], 0)

    def test_w6_07_release_reason_enum_closed_under_random_script(self):
        w4 = TestW4ControllableClockScenarios("test_w4_13_1000_random_interleaved_deterministic")
        script = w4._random_script(seed=99, n=600)
        eng, snaps = w4._replay_script(script)
        seen = set()
        for s in snaps:
            for ch in s["channels"]:
                seen.add(ch["release_reason"])
        self.assertTrue(seen.issubset(ALLOWED_REL))
        self.assertTrue(any(r in DATA_INVALIDATION_REL for r in seen))
        self.assertEqual(eng.get_events()["violations"], [])

    def test_w6_08_slice_events_on_engine_data_row_history(self):
        eng = _manual(data_timeout=3.0, tick_period=1.0)
        hist = []
        for i in range(4):
            hist.extend(_submit_drive(eng, float(i), [(True, True, 20.0)], float(i)))
        for i, t in enumerate((4.0, 5.0)):
            hist.extend(_submit_drive(eng, t, [(True, True, 0.0)], float(t)))
        data_rows = [s for s in hist if s["is_data_row"] == 1]
        self.assertEqual(len(data_rows), 6)
        ts = [s["t_raw"] for s in data_rows]
        alarm = [s["alarm"] for s in data_rows]
        eids = [s["event_id"] for s in data_rows]
        modes = [s["fusion_mode"] for s in data_rows]
        masks = [s["ch_alarm_mask"] for s in data_rows]
        rels = [s["release_reason"] for s in data_rows]
        retr = [s["retrig"] for s in data_rows]
        w_st = asm.compute_state_interval_weights(ts, 1.0, 1.5)
        events = asm.slice_events(
            ts, alarm, eids, modes, masks, rels, retr, w_st, [False] * len(ts)
        )
        self.assertEqual(len(events), 1)
        ev = events[0]
        self.assertEqual(ev["event_id"], 1)
        self.assertEqual(ev["start_t"], 3.0)
        self.assertEqual(ev["end_t"], 4.0)
        self.assertIn("recovered", ev["end_reason"])
        tracker = eng.get_events()
        self.assertEqual(tracker["started"], 1)
        self.assertEqual(tracker["closed"], 1)
        self.assertIn("recovered", tracker["events"][0]["end_reason"])

    def test_w6_09_engineering_metrics_nonuniform_far_and_durations(self):
        ts = [0.0, 0.25, 0.75, 1.0, 1.0, 2.5, 4.1]
        fault = [False, False, False, False, False, False, False]
        raw = [0, 0, 1, 1, 0, 0, 1]
        confirmed = [0, 0, 1, 1, 0, 0, 1]
        eids = [0, 0, 1, 1, 0, 0, 2]
        valid = [1, 1, 1, 1, 1, 0, 1]
        metrics, events = asm.compute_engineering_metrics(
            ts, fault, raw, confirmed, 0.0, "none", 1.0,
            event_id_seq=eids, valid_eval_seq=valid,
        )
        self.assertEqual(len(events), 2)
        w_st = asm.compute_state_interval_weights(ts, 1.0, 1.5)
        exp0 = round(sum(w_st[2:4]), 3)
        self.assertAlmostEqual(events[0]["duration_s"], exp0, places=6)
        self.assertAlmostEqual(events[1]["duration_s"], 1.0, places=6)
        self.assertAlmostEqual(metrics["point_far_pct"], round(3 / 7 * 100.0, 2), places=2)
        self.assertAlmostEqual(metrics["false_alarm_duration_s"], 1.25, places=6)
        self.assertEqual(metrics["alarm_count"], 2)
        self.assertEqual(metrics["open_at_end_count"], 1)

    def test_w6_10_snapshot_json_serializable_and_enums(self):
        eng = _manual(data_timeout=3.0, tick_period=0.25)
        snaps = []
        _activate_engine(eng, snaps=snaps)
        snaps.extend(eng.advance_to(7.0))
        eng.submit_data(float("nan"), [(True, True, float("nan"))], rx_now_s=7.1)
        snaps.extend(eng.advance_to(7.2))
        for s in snaps:
            _assert_snapshot_invariants(self, s, 1)
            text = json.dumps(s, sort_keys=True, allow_nan=False)
            self.assertIsInstance(text, str)
            self.assertIsNone(s["t_raw"]) if s["event_kind"] != "data" or s["t_raw"] is None else None
        final_snap = json.loads(json.dumps(eng.get_snapshot(), allow_nan=False))
        self.assertIn(final_snap["data_quality"], ALLOWED_DQ)
        self.assertIn(final_snap["event_kind"], ("initial", "data", "tick", "regime"))


# ====================================================================== W7
class TestW7IndependentAuditDifferential(unittest.TestCase):
    def test_w7_01_audit_module_ast_stdlib_only_and_forbidden_absent(self):
        src = (CASE_DIR / "independent_metrics_audit.py").read_text(encoding="utf-8")
        tree = ast.parse(src)
        forbidden = {
            "simulate_lubrication_diagnosis",
            "alarm_state_machine",
            "alarm_watchdog_engine",
            "test_alarm_persistence_r11_r1",
            "state_machine_selfcheck",
            "test_r11_r2_watchdog",
        }
        stdlib = {
            "csv", "gzip", "json", "math", "sys", "time", "collections", "pathlib",
        }
        imported = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    imported.add(node.module.split(".")[0])
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                self.assertNotIn(node.func.id, {"__import__", "eval", "exec", "compile"})
        self.assertTrue(imported.issubset(stdlib))
        self.assertTrue(imported.isdisjoint(forbidden))
        self.assertNotIn("importlib", imported)

    def test_w7_02_audit_channel_has_independent_tick_set_enabled(self):
        self.assertTrue(callable(getattr(ima._AuditChannelSM, "tick", None)))
        self.assertTrue(callable(getattr(ima._AuditChannelSM, "set_enabled", None)))
        self.assertEqual(
            list(inspect.signature(ima._AuditChannelSM.tick).parameters), ["self", "rx_now_s"]
        )
        self.assertEqual(
            list(inspect.signature(ima._AuditChannelSM.set_enabled).parameters),
            ["self", "enabled", "rx_now_s"],
        )
        self.assertTrue(callable(getattr(ima, "_fuse_nondata_tick", None)))
        self.assertTrue(callable(getattr(ima, "_fuse_data_row", None)))
        self.assertNotIn("ChannelStateMachine", ima.__dict__)
        self.assertNotIn("MethodFusion", ima.__dict__)

    @staticmethod
    def _assert_sm_parity(tc, p, a):
        mapping = {
            "state": "state",
            "alarm": "alarm",
            "enabled": "enabled",
            "ch_valid": "ch_valid",
            "ts_ok": "ts_ok",
            "exceed": "exceed",
            "below_rel": "below_rel",
            "dur_s": "dur_s",
            "recov_s": "recov_s",
            "hold_s": "hold_s",
            "retrigger": "retrigger",
            "data_quality": "data_quality",
            "diag_valid": "diag_valid",
            "stale_s": "stale_s",
            "event_elapsed_rx_s": "event_elapsed_rx_s",
            "is_data_invalidation_release": "is_data_invalidation_release",
        }
        for pk, ak in mapping.items():
            pv, av = p[pk], a[ak]
            if isinstance(pv, float) or isinstance(av, float):
                tc.assertTrue(math.isclose(float(pv), float(av), rel_tol=0.0, abs_tol=1e-9),
                              msg=f"{pk}: prod={pv} audit={av}")
            else:
                tc.assertEqual(pv, av, msg=f"{pk}: prod={pv} audit={av}")
        tc.assertEqual(p["release_reason"], a["rel"])

    def test_w7_03_direct_l1_random_5000_data_rows_differential(self):
        rng = random.Random(314159)
        p_sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0, data_timeout_s=3.0)
        a_sm = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, asm.CALIB_MARGIN_FACTOR, asm.MAX_GAP_FACTOR)
        t_val = 0.0
        for i in range(5000):
            rx = 0.0 + i * 0.01 + rng.choice([0.0, 0.001, 0.4, 0.0])
            rx = round(rx, 6)
            ch = rng.random()
            if ch < 0.08:
                t_raw = t_val
            elif ch < 0.13:
                t_raw = t_val - 0.5
            elif ch < 0.17:
                t_raw = float("nan")
            elif ch < 0.20:
                t_raw = float("inf")
            elif ch < 0.23:
                t_raw = None
            else:
                t_val = round(t_val + rng.choice([0.0, 0.1, 0.5, 1.0, 1.4, 1.6]), 4)
                t_raw = t_val
            en = rng.random() < 0.85
            dv = rng.random() < 0.80
            score = rng.choice([20.0, 0.0, 5.0, 11.0, 9.0, float("nan"), None])
            p = p_sm.step(t_raw, en, dv, score, rx_now_s=rx)
            a = a_sm.update(t_raw, en, dv, score, rx_now_s=rx)
            self._assert_sm_parity(self, p, a)

    def test_w7_04_mixed_rows_tick_regime_data_differential(self):
        rng = random.Random(271828)
        p_sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0, data_timeout_s=3.0)
        a_sm = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, asm.CALIB_MARGIN_FACTOR, asm.MAX_GAP_FACTOR)
        t_val = 0.0
        rx = 0.0
        for i in range(5000):
            rx = round(rx + rng.choice([0.0, 0.1, 0.5, 0.9, 1.0]), 4)
            action = rng.choices(["data", "tick", "regime"], weights=[65, 20, 15])[0]
            if action == "tick":
                p = p_sm.tick(rx_now_s=rx)
                a = a_sm.tick(rx_now_s=rx)
            elif action == "regime":
                en_reg = rng.random() < 0.55
                p = p_sm.set_enabled(en_reg, rx_now_s=rx)
                a = a_sm.set_enabled(en_reg, rx_now_s=rx)
            else:
                ch = rng.random()
                if ch < 0.08:
                    t_raw = t_val
                elif ch < 0.12:
                    t_raw = t_val - 0.5
                elif ch < 0.15:
                    t_raw = float("nan")
                elif ch < 0.18:
                    t_raw = None
                else:
                    t_val = round(t_val + rng.choice([0.0, 0.2, 0.5, 1.0, 1.4, 1.6]), 4)
                    t_raw = t_val
                en = rng.random() < 0.85
                dv = rng.random() < 0.80
                score = rng.choice([20.0, 0.0, 5.0, 11.0, 9.0, float("nan"), None])
                p = p_sm.step(t_raw, en, dv, score, rx_now_s=rx)
                a = a_sm.update(t_raw, en, dv, score, rx_now_s=rx)
            self._assert_sm_parity(self, p, a)

    def test_w7_05_random_10000_mixed_rows_fusion_differential(self):
        rng = random.Random(123456)
        names = ["m4_clog", "m4_flow", "m4_tb"]
        prod_sms = [
            asm.ChannelStateMachine(10.0, "gt" if c == 0 else ("gt" if c == 1 else "abs_gt"), 1.0, 1.0, data_timeout_s=2.0)
            for c in range(3)
        ]
        aud_sms = [
            ima._AuditChannelSM(10.0, "gt" if c == 0 else ("gt" if c == 1 else "abs_gt"), 1.0, 1.0,
                                asm.CALIB_MARGIN_FACTOR, asm.MAX_GAP_FACTOR, data_timeout_s=2.0)
            for c in range(3)
        ]
        p_fus = asm.MethodFusion(names, 1.0, attribution=True)
        a_prev_states = [0, 0, 0]
        a_lav = [None, None, None]
        a_last_attr = "unknown_ambiguous"
        a_cur_eid = 0
        a_next_eid = 0
        t_val = 0.0
        rx = 0.0
        for i in range(10000):
            rx = round(rx + rng.choice([0.0, 0.1, 0.25, 0.5, 0.8]), 4)
            action = rng.choices(["data", "tick", "regime"], weights=[65, 20, 15])[0]
            if action == "tick":
                p_rows = []
                a_rows = []
                for c in range(3):
                    p_rows.append(prod_sms[c].tick(rx_now_s=rx))
                    a_rows.append(aud_sms[c].tick(rx_now_s=rx))
                pf = p_fus.tick(p_rows)
                af = ima._fuse_nondata_tick(
                    a_prev_states, a_last_attr, a_rows, names, attribution=True,
                    cur_event_id=a_cur_eid, next_event_id=a_next_eid,
                )
                a_prev_states = af["prev_states"]
                a_last_attr = af["last_ev_attr"]
                a_cur_eid = af["cur_event_id"]
                a_next_eid = af["next_event_id"]
            elif action == "regime":
                en_reg = rng.random() < 0.55
                p_rows = []
                a_rows = []
                for c in range(3):
                    p_rows.append(prod_sms[c].set_enabled(en_reg, rx_now_s=rx))
                    a_rows.append(aud_sms[c].set_enabled(en_reg, rx_now_s=rx))
                pf = p_fus.tick(p_rows)
                af = ima._fuse_nondata_tick(
                    a_prev_states, a_last_attr, a_rows, names, attribution=True,
                    cur_event_id=a_cur_eid, next_event_id=a_next_eid,
                )
                a_prev_states = af["prev_states"]
                a_last_attr = af["last_ev_attr"]
                a_cur_eid = af["cur_event_id"]
                a_next_eid = af["next_event_id"]
            else:
                ch = rng.random()
                if ch < 0.07:
                    t_raw = t_val
                elif ch < 0.11:
                    t_raw = t_val - 0.5
                elif ch < 0.14:
                    t_raw = float("nan")
                elif ch < 0.17:
                    t_raw = None
                else:
                    t_val = round(t_val + rng.choice([0.0, 0.2, 0.5, 1.0, 1.4, 1.6]), 4)
                    t_raw = t_val
                p_rows = []
                a_rows = []
                for c in range(3):
                    en = rng.random() < 0.85
                    dv = rng.random() < 0.80
                    score = rng.choice([20.0, 0.0, 5.0, 11.0, 9.0, float("nan"), None])
                    p_rows.append(prod_sms[c].step(t_raw, en, dv, score, rx_now_s=rx))
                    a_rows.append(aud_sms[c].update(t_raw, en, dv, score, rx_now_s=rx))
                pf = p_fus.step(t_raw, p_rows)
                af = ima._fuse_data_row(
                    a_prev_states, a_lav, a_last_attr, a_cur_eid, a_next_eid,
                    t_raw, a_rows, do_attr=True, expected_dt_s=1.0, names=names,
                )
                a_prev_states = af["prev_states"]
                a_lav = af["last_active_valid"]
                a_last_attr = af["last_ev_attr"]
                a_cur_eid = af["cur_event_id"]
                a_next_eid = af["next_event_id"]
            for pk, ak in (
                ("raw", "raw"),
                ("alarm", "alarm"),
                ("event_id", "event_id"),
                ("fusion_mode", "fusion_mode"),
                ("enabled_mask", "enabled_mask"),
                ("valid_mask", "valid_mask"),
                ("exceed_mask", "exceed_mask"),
                ("ch_alarm_mask", "ch_alarm_mask"),
                ("active_state_mask", "active_state_mask"),
                ("new_confirm_mask", "new_confirm_mask"),
                ("retrig", "retrig"),
                ("attr", "attr"),
                ("ts_ok_row", "ts_ok_row"),
            ):
                self.assertEqual(pf[pk], af[ak], msg=f"row={i} key={pk}")
            self.assertEqual(pf["rel_str"], af["rel"], msg=f"row={i} rel")
            if pf["alarm"] == 1:
                self.assertGreater(pf["event_id"], 0)
            else:
                self.assertEqual(pf["event_id"], 0)

    def test_w7_06_audit_functions_pure_independent_behavior(self):
        src = (CASE_DIR / "independent_metrics_audit.py").read_text(encoding="utf-8")
        tree = ast.parse(src)
        bad_attrs = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and node.attr in (
                "ChannelStateMachine", "MethodFusion", "SingleWriterWatchdogEngine"
            ):
                bad_attrs.append(node.attr)
        self.assertEqual(bad_attrs, [])
        self.assertNotIn("alarm_watchdog_engine", src)
        self.assertNotIn("test_r11_r2_watchdog", src)
        sm = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, 1.06, 1.5)
        r = sm.tick(10.0)
        self.assertEqual(r["state"], 0)
        self.assertEqual(r["data_quality"], "missing_data")
        self.assertEqual(r["rel"], "")
        out = ima._fuse_nondata_tick(
            [0, 0, 0], "unknown_ambiguous",
            [
                {"state": 0, "alarm": 0, "enabled": 1, "ch_valid": 0, "ts_ok": 0,
                 "exceed": 0, "below_rel": 0, "rel": "", "retrigger": 0},
            ] * 3,
            ["c", "f", "t"], attribution=True,
        )
        self.assertEqual(out["ts_ok_row"], 0)
        self.assertEqual(out["alarm"], 0)

    def test_w7_07_live_audit_report_matches_committed_schema_values(self):
        rep = _audit_live_report()
        committed = json.loads(
            (R11_DIR / "r11-r1" / "evidence" / "independent-metrics-audit.json").read_text(encoding="utf-8")
        )
        self.assertEqual(set(rep.keys()), set(committed.keys()))
        self.assertEqual(rep["ok"], True)
        self.assertEqual(rep["mismatchCount"], 0)
        self.assertEqual(rep["pointwiseRowsAudited"], 33000)
        self.assertEqual(rep["eventsCsvRowsAudited"], 152)
        self.assertEqual(rep, committed)

    def test_w7_08_audit_checks_performed_all_true_and_aggregates(self):
        rep = _audit_live_report()
        self.assertTrue(rep["checksPerformed"])
        self.assertTrue(all(v is True for v in rep["checksPerformed"].values()))
        self.assertEqual(rep.get("perSeedMethodChecks"), 220)
        self.assertEqual(rep.get("aggregatedMethodChecks"), 44)
        self.assertEqual(rep.get("pointwiseRowsAudited"), 33000)
        self.assertEqual(rep.get("eventsCsvRowsAudited"), 152)


# ====================================================================== W8
class TestW8FrozenEvidenceZeroDiff(unittest.TestCase):
    def test_w8_01_live_audit_counts_33000_152_220_44(self):
        rep = _audit_live_report()
        self.assertEqual(rep["pointwiseRowsAudited"], 33000)
        self.assertEqual(rep["eventsCsvRowsAudited"], 152)
        self.assertEqual(rep["perSeedMethodChecks"], 220)
        self.assertEqual(rep["aggregatedMethodChecks"], 44)
        self.assertEqual(rep["mismatchCount"], 0)

    def test_w8_02_sim_run_all_equals_results_summary_json(self):
        saved = json.loads((CASE_DIR / "results_summary.json").read_text(encoding="utf-8"))
        rec = sim.run_all(write_outputs=False)
        self.assertEqual(rec, saved)

    def test_w8_03_pointwise_and_summary_sha_unchanged(self):
        self.assertEqual(_sha256(CASE_DIR / "pointwise_alarms_1hz.csv.gz"), SHA_POINTWISE_GZ)
        self.assertEqual(_sha256(CASE_DIR / "alarm_events_1hz.csv"), SHA_ALARM_EVENTS)
        self.assertEqual(_sha256(CASE_DIR / "results_summary.json"), SHA_RESULTS_SUMMARY_JSON)
        self.assertEqual(_sha256(CASE_DIR / "results_summary.csv"), SHA_RESULTS_SUMMARY_CSV)

    def test_w8_04_engine_data_rows_match_direct_l1_sequence(self):
        specs = [_spec("dp", persist=1.0, dt=1.0)]
        eng = _manual(specs=specs, data_timeout=3.0, tick_period=1000.0)
        sm = asm.ChannelStateMachine(10.0, "gt", 1.0, 1.0, data_timeout_s=3.0)
        hist = []
        for i in range(120):
            rx = i * 0.25
            t_raw = float(i) if i % 17 else float(max(0, i - 1))
            en = i % 29 != 0
            dv = i % 23 != 0
            score = 20.0 if i % 5 < 2 else (0.0 if i % 5 == 2 else 5.0)
            p = sm.step(t_raw, en, dv, score, rx_now_s=rx)
            eng.submit_data(t_raw, [(en, dv, score)], rx_now_s=rx)
            out = eng.advance_to(rx + 0.01)
            self.assertEqual(len(out), 1)
            ch = _ch(out[0])
            for k in (
                "state", "alarm", "enabled", "ch_valid", "ts_ok", "exceed", "below_rel",
                "dur_s", "recov_s", "hold_s", "retrigger", "release_reason", "data_quality",
                "diag_valid", "stale_s", "event_elapsed_rx_s", "is_data_invalidation_release",
            ):
                self.assertEqual(ch[k], p[k], msg=f"i={i} key={k}")
            hist.append(out[0])
        self.assertEqual(len(hist), 120)

    def test_w8_05_live_audit_matches_committed_and_zero_mismatch(self):
        rep = _audit_live_report()
        committed_path = R11_DIR / "r11-r1" / "evidence" / "independent-metrics-audit.json"
        self.assertEqual(_sha256(committed_path), SHA_INDEPENDENT_AUDIT)
        committed = json.loads(committed_path.read_text(encoding="utf-8"))
        self.assertEqual(rep, committed)
        self.assertEqual(rep["mismatchCount"], 0)
        self.assertEqual(rep["ok"], True)

    def test_w8_06_frozen_history_integrity_check_passes(self):
        import verify_recompute as vr
        res = vr.check_frozen_history_integrity(ROOT)
        self.assertTrue(res["ok"])
        self.assertIn("checks", res)
        self.assertTrue(all(res["checks"].values()))

    def test_w8_07_pinned_sha_files_and_frozen_test_counts(self):
        self.assertEqual(_sha256(ROOT / "scripts" / "run_tests.py"), SHA_RUN_TESTS)
        self.assertEqual(_sha256(ROOT / "tests" / "test68_maintenance_governance.py"), SHA_TEST68)
        self.assertEqual(_sha256(CASE_DIR / "test_alarm_persistence_r11_r1.py"), SHA_R11_R1_35)
        self.assertEqual(_sha256(CASE_DIR / "test_case_r11.py"), SHA_TEST_CASE_R11)
        t20 = importlib.import_module("test_r11_r1_redteam_round2")
        self.assertEqual(unittest.TestLoader().loadTestsFromModule(t20).countTestCases(), 20)
        t35 = importlib.import_module("test_alarm_persistence_r11_r1")
        self.assertEqual(unittest.TestLoader().loadTestsFromModule(t35).countTestCases(), 35)
        t10 = importlib.import_module("test_case_r11")
        self.assertEqual(unittest.TestLoader().loadTestsFromModule(t10).countTestCases(), 10)
        import verify_recompute as vr
        self.assertTrue(vr.check_frozen_history_integrity(ROOT)["ok"])

    def test_w8_08_r11_r1_evidence_sha_unchanged(self):
        self.assertEqual(
            _sha256(R11_DIR / "r11-r1" / "evidence" / "case-recompute.json"),
            SHA_CASE_RECOMPUTE,
        )
        self.assertEqual(
            _sha256(R11_DIR / "r11-r1" / "evidence" / "independent-metrics-audit.json"),
            SHA_INDEPENDENT_AUDIT,
        )
        self.assertEqual(
            _sha256(R11_DIR / "search-eval-r11.json"), SHA_SEARCH_EVAL_R11
        )

    def test_w8_09_seven_frozen_r11_r1_reports_unchanged(self):
        for name, expected in FROZEN_R11_R1_REPORT_SHA.items():
            self.assertEqual(_sha256(R11_DIR / "r11-r1" / name), expected, msg=name)
        for name, expected in FROZEN_R11_R1_EXTRA_SHA.items():
            self.assertEqual(_sha256(R11_DIR / "r11-r1" / name), expected, msg=name)

    def test_w8_10_new_and_modified_files_path_clean(self):
        files = [
            CASE_DIR / "alarm_state_machine.py",
            CASE_DIR / "alarm_watchdog_engine.py",
            CASE_DIR / "independent_metrics_audit.py",
            CASE_DIR / "verify_recompute.py",
            CASE_DIR / "test_r11_r2_watchdog.py",
        ]
        r2 = R11_R2_DIR
        if r2.is_dir():
            for p in sorted(r2.rglob("*")):
                if p.is_file():
                    files.append(p)
        bad_tokens = [
            chr(68) + ":" + chr(92),
            chr(68) + ":" + chr(47),
            chr(67) + ":" + chr(92) + "Users",
            chr(67) + ":" + chr(47) + "Users",
            chr(47) + "home" + chr(47),
            chr(47) + "tmp" + chr(47),
        ]
        for p in files:
            try:
                txt = p.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            for tok in bad_tokens:
                self.assertNotIn(tok, txt, msg=f"{p.name} contains forbidden path token")
        self.assertTrue((CASE_DIR / "alarm_watchdog_engine.py").is_file())


# ====================================================================== W9
class TestW9HonestyAndDeliveryGates(unittest.TestCase):
    def test_w9_01_reports_exist_and_state_non_deployment_honesty(self):
        r2 = R11_R2_DIR
        self.assertTrue(r2.is_dir())
        md_files = sorted(r2.glob("*.md"))
        self.assertGreaterEqual(len(md_files), 2)
        required = {p.name for p in md_files}
        self.assertIn("R11_R2_IMPLEMENTATION_REPORT.md", required)
        self.assertIn("FAULT_INJECTION_REPORT.md", required)
        for p in md_files:
            txt = p.read_text(encoding="utf-8")
            self.assertGreater(len(txt), 500, msg=p.name)
            has_honesty = (
                "不等同于真实 PLC" in txt
                or "不宣称真实 PLC" in txt
                or "does NOT mean a real PLC" in txt
                or "does not mean a real PLC" in txt
            )
            self.assertTrue(has_honesty, msg=f"{p.name} lacks honesty disclosure")
            for bad in (chr(68) + ":" + chr(92), chr(67) + ":" + chr(92) + "Users"):
                self.assertNotIn(bad, txt, msg=p.name)

    def test_w9_02_fault_injection_evidence_has_scenarios_abcf(self):
        path = R11_R2_DIR / "evidence" / "watchdog-fault-injection-r11r2.json"
        self.assertTrue(path.is_file())
        data = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(data.get("phase"), "Content-R11-R2")
        self.assertTrue(data.get("allScenariosPassed"))
        self.assertIn("honesty", data)
        self.assertIn("PLC", json.dumps(data["honesty"], ensure_ascii=False))
        scen = data.get("scenarios", {})
        for key in ("A", "B", "C", "D", "E", "F"):
            self.assertIn(key, scen, msg=f"missing scenario {key}")
            self.assertTrue(scen[key].get("pass"), msg=key)
            self.assertIn("trajectory", scen[key])
            self.assertTrue(scen[key]["trajectory"])
            for point in scen[key]["trajectory"]:
                for field in ("alarm", "event_id", "dur_s", "data_quality", "release_reason"):
                    self.assertIn(field, point, msg=f"{key}:{field}")

    def test_w9_03_r11r2_test_count_constant_matches_loader(self):
        self.assertEqual(EXPECTED_R11R2_TESTS, 100)
        mod = sys.modules[__name__]
        count = unittest.TestLoader().loadTestsFromModule(mod).countTestCases()
        self.assertEqual(count, EXPECTED_R11R2_TESTS)

    def test_w9_04_diff_scope_whitelist_gate(self):
        allowed_exact = {
            "docs/content/robotics-r11/case/alarm_state_machine.py",
            "docs/content/robotics-r11/case/independent_metrics_audit.py",
            "docs/content/robotics-r11/case/verify_recompute.py",
            "docs/content/robotics-r11/case/alarm_watchdog_engine.py",
            "docs/content/robotics-r11/case/test_r11_r2_watchdog.py",
        }
        allowed_prefix = "docs/content/robotics-r11/r11-r2/"

        def run(args):
            return subprocess.run(
                args, cwd=str(ROOT), capture_output=True, text=True, timeout=30
            )

        changed = set()
        parents_proc = run(["git", "rev-list", "--parents", "-n", "1", "HEAD"])
        parent_tokens = parents_proc.stdout.split() if parents_proc.returncode == 0 else []
        # GitHub pull_request checkouts use a synthetic merge commit whose second parent
        # is the PR branch tip. Compare committed scope against that tip so main-side
        # files carried by the merge commit are not falsely attributed to this PR.
        committed_ref = parent_tokens[2] if len(parent_tokens) == 3 else "HEAD"
        for diff_args in (
            ["git", "diff", "--name-only", BASE_COMMIT, committed_ref],
            ["git", "diff", "--name-only", "HEAD"],
        ):
            diff_proc = run(diff_args)
            if diff_proc.returncode == 0:
                for line in diff_proc.stdout.splitlines():
                    line = line.strip()
                    if line:
                        changed.add(line)
        status_proc = run(["git", "status", "--porcelain", "--untracked-files=all"])
        self.assertEqual(status_proc.returncode, 0, msg=status_proc.stderr)
        # CI harness files are created after checkout by the workflow itself
        # (downloaded shard plan and sealed shard reports); they are not PR edits.
        harness_prefixes = ("ci-artifacts/",)
        for line in status_proc.stdout.splitlines():
            if not line.strip():
                continue
            # Tracked content changes are already covered by `git diff BASE_COMMIT`.
            # Only untracked files need to be merged here; this avoids false positives
            # from CRLF-only stat noise written by pre-existing Windows test helpers.
            if not line.startswith("?? "):
                continue
            path = line[3:].strip()
            if " -> " in path:
                path = path.split(" -> ", 1)[1].strip()
            if path == "ci-artifacts" or path.startswith(harness_prefixes):
                continue
            changed.add(path)
        self.assertTrue(changed, msg="diff gate must observe R11-R2 changes")
        violations = [
            p for p in sorted(changed)
            if p not in allowed_exact and not p.startswith(allowed_prefix)
        ]
        self.assertEqual(violations, [], msg=f"out-of-scope changes: {violations}")


if __name__ == "__main__":
    unittest.main(verbosity=2)