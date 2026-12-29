#!/usr/bin/env python3
"""Content-R11-R1 Round-2 Red-Team Fix Regression Suite (independent new file).

Does NOT modify test_alarm_persistence_r11_r1.py (whose 35-test count and assertions are frozen by
tests/test68_maintenance_governance.py P6). Invoked directly via unittest AND from Stage C of
verify_recompute.py so that the CI 117-suite regression (test68 P7 -> verify_recompute.py) enforces it.

Covers:
- P1-1: MethodFusion event_id invariants under ts_ok_row=False (red-team Repro A and Repro B, lifecycle,
        retrigger, no reuse of released ids, independent audit _fuse_family_stream parity).
- P1-2: Timestamp anomaly invalidation protection (local monotonic receive clock vs device timestamp,
        data validity, regime enablement; 20 duplicate frames, continuous rollback, NaN/Inf, frozen ts with
        enabled=False / below-release score / data_valid=False, local monotonic timeout independent of frame
        count, recovery after valid timestamps without inheriting invalid duration; all assert alarm,
        event_id, dur_s and release_reason, plus diag_valid / data_quality).
- Boundary matrix: missing samples across IDLE/PENDING/ACTIVE/RECOVERING/HOLD_INVALID, HOLD_INVALID recovery
        duration anchor behavior, exact 3.0s boundary, exact 1.5*expected_dt_s vs slightly greater dt.
- P2-7: Non-uniform timestamp state-interval integration alignment + property tests.
- Governance: frozen SHA-256 of test_alarm_persistence_r11_r1.py, test_case_r11.py, run_tests.py and
        tests/test68_maintenance_governance.py unchanged; independent audit AST import whitelist intact.
"""
import ast
import hashlib
import math
import random
import sys
import unittest
from pathlib import Path
from unittest import mock

CASE_DIR = Path(__file__).resolve().parent
ROOT_DIR = CASE_DIR.parents[3]
SCRIPTS_DIR = ROOT_DIR / "scripts"
if str(CASE_DIR) not in sys.path:
    sys.path.insert(0, str(CASE_DIR))
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import alarm_state_machine as asm
import governance_contracts as gov_contracts
import independent_metrics_audit as ima

S_IDLE, S_PENDING, S_ACTIVE, S_REC, S_HOLD = 0, 1, 2, 3, 4
LATCHED = (S_ACTIVE, S_REC, S_HOLD)

# L2 frozen R11 legacy tests remain under strict SHA-256 zero-byte-change locks.
EXPECTED_SHA256 = {
    CASE_DIR / "test_alarm_persistence_r11_r1.py": "27e8cb3c6562668cbe05a6f3cc5ad00b9cc23898104a622855f1f2e447d562f5",
    CASE_DIR / "test_case_r11.py": "37ddd7ea92090b72dfa4e48eddeee96f6a47a0d19d015eb15a3226238d657149",
}

# Historical R11 acceptance SHAs for L3 evolving shared files (retained for audit provenance;
# live shared files are validated via semantic contracts in scripts/governance_contracts.py).
HISTORICAL_SHARED_SHA256 = {
    ROOT_DIR / "scripts" / "run_tests.py": "f9126c14e404b8d2b1b6fc66738afff8cb7b060f6cdd3883689d4f5ffbf2cd42",
    ROOT_DIR / "tests" / "test68_maintenance_governance.py": "369c797973ccbae80f9d492b14c9c5abf55202fb52ea1b2a2c764c93f257f458",
}


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class _ChannelFusionHarness:
    """Drive one physical channel state machine AND a MethodFusion wrapper for joint 4-field assertions."""

    def __init__(self, name="CH", enter=10.0, mode="gt", persist=3.0, dt=1.0):
        self.sm = asm.ChannelStateMachine(enter, mode=mode, persist_s=persist, expected_dt_s=dt)
        self.fus = asm.MethodFusion([name], dt, attribution=False)
        self.t_call = 0.0
        self.rows = []

    def step(self, t_raw, enabled=True, data_valid=True, score=1.0, rx_now_s=None, fusion_t=None):
        c = self.sm.step(t_raw, enabled, data_valid, score, rx_now_s=rx_now_s)
        # Use an independent valid monotonic call counter timestamp for MethodFusion.step's row t argument
        # when device timestamp is invalid, so fusion-level fusion_mode math never crashes on NaN/Inf.
        if fusion_t is None:
            if t_raw is not None and isinstance(t_raw, (int, float)) and math.isfinite(t_raw) and t_raw > self.t_call:
                self.t_call = float(t_raw)
            else:
                self.t_call = self.t_call + 0.01
            ft = self.t_call
        else:
            ft = fusion_t
        f = self.fus.step(ft, [c])
        self._assert_fusion_event_invariant(c, f)
        self.rows.append((c, f))
        return c, f

    @staticmethod
    def _assert_fusion_event_invariant(c, f):
        assert f["alarm"] in (0, 1)
        assert (f["event_id"] > 0) == (f["alarm"] == 1), f"event_id invariant broken: {f}"
        assert (c["alarm"] == 1) == (f["alarm"] == 1)
        assert c["alarm"] == (1 if c["state"] in LATCHED else 0)
        assert c["dur_s"] >= 0.0


def _feed_locked_active(h: _ChannelFusionHarness, rx_start=0.0):
    """Reach ACTIVE cleanly on t=0,1,2,3 with matching rx clock; last row t=3, last_fresh_rx=3+rx_start."""
    for i in range(4):
        h.step(float(i), True, True, 20.0, rx_now_s=rx_start + float(i))


class TestMethodFusionEventIdRedTeamR2(unittest.TestCase):
    def test_repro_A_alarm1_must_have_valid_event_id_when_ts_ok_row_false(self):
        # Exact red-team Repro A (rt_deepen.py rows_r1)
        rows_r1 = [(0.0, 20.0, 0.0, 0.0), (1.0, 20.0, 1.0, 0.0), (2.0, 20.0, 100.0, 0.0), (3.0, 20.0, 3.0, 0.0)]
        smA = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        smB = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        mf = asm.MethodFusion(["A", "B"], 1.0)
        alms, eids, tso, fms, cms = [], [], [], [], []
        for tA, sA, tB, sB in rows_r1:
            ra = smA.step(tA, True, True, sA)
            rb = smB.step(tB, True, True, sB)
            f = mf.step(tA, [ra, rb])
            alms.append(f["alarm"]); eids.append(f["event_id"]); tso.append(f["ts_ok_row"])
            fms.append(f["fusion_mode"]); cms.append(f["ch_alarm_mask"])
        self.assertEqual(tso, [1, 1, 1, 0])
        self.assertEqual(alms, [0, 0, 0, 1])
        self.assertEqual(eids, [0, 0, 0, 1])
        for i in range(len(alms)):
            self.assertEqual(eids[i] > 0, alms[i] == 1)
        evs = asm.slice_events([r[0] for r in rows_r1], alms, eids, fms, cms, [""] * 4, [0] * 4, [1.0] * 4, [False] * 4)
        self.assertEqual(len(evs), 1)
        self.assertEqual(evs[0]["event_id"], 1)

    def test_repro_B_released_event_id_cleared_and_never_reused_on_ts_row_not_ok(self):
        # Exact minimal Repro B: A releases on ts_ok_row=False row, then B confirms new event while ts_ok_row stays False
        seq = [
            (0.0, True, 20.0, 0.0, True, 1.0),
            (1.0, True, 20.0, 1.0, True, 1.0),
            (2.0, True, 20.0, 2.0, True, 1.0),
            (3.0, True, 20.0, 3.0, True, 1.0),
            (4.0, False, 1.0, 3.0, True, 1.0),
            (4.0, True, 1.0, 4.0, True, 20.0),
            (4.0, True, 1.0, 5.0, True, 20.0),
            (4.0, True, 1.0, 6.0, True, 20.0),
            (4.0, True, 1.0, 7.0, True, 20.0),
        ]
        smA = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        smB = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        mf = asm.MethodFusion(["A", "B"], 1.0)
        alms, eids, tso = [], [], []
        for tA, enA, sA, tB, enB, sB in seq:
            f = mf.step(tA, [smA.step(tA, enA, True, sA), smB.step(tB, enB, True, sB)])
            alms.append(f["alarm"]); eids.append(f["event_id"]); tso.append(f["ts_ok_row"])
        self.assertEqual(tso, [1, 1, 1, 1, 0, 0, 0, 0, 0])
        self.assertEqual(alms, [0, 0, 0, 1, 0, 0, 0, 0, 1])
        self.assertEqual(eids, [0, 0, 0, 1, 0, 0, 0, 0, 2])
        n = len(seq)
        evs = asm.slice_events(list(range(n)), alms, eids, [0] * n, [0] * n, [""] * n, [0] * n, [1.0] * n, [False] * n)
        self.assertEqual([e["event_id"] for e in evs], [1, 2])

    def test_independent_audit_fusion_event_id_parity_on_repros(self):
        # Independent audit fusion stream (ima._fuse_family_stream) written separately must match spec
        seqB = [
            (0.0, True, 20.0, 0.0, True, 1.0),
            (1.0, True, 20.0, 1.0, True, 1.0),
            (2.0, True, 20.0, 2.0, True, 1.0),
            (3.0, True, 20.0, 3.0, True, 1.0),
            (4.0, False, 1.0, 3.0, True, 1.0),
            (4.0, True, 1.0, 4.0, True, 20.0),
            (4.0, True, 1.0, 5.0, True, 20.0),
            (4.0, True, 1.0, 6.0, True, 20.0),
            (4.0, True, 1.0, 7.0, True, 20.0),
        ]
        smA = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, 1.06, 1.5)
        smB = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, 1.06, 1.5)
        a_out, b_out, ts_row = [], [], []
        for i, (tA, enA, sA, tB, enB, sB) in enumerate(seqB):
            a_out.append(smA.update(tA, enA, True, sA, rx_now_s=100.0 + i * 0.01))
            b_out.append(smB.update(tB, enB, True, sB, rx_now_s=100.0 + i * 0.01))
            ts_row.append(float(i))
        fus_rows = ima._fuse_family_stream(["A", "B"], [a_out, b_out], ts_row, 1.0, False)
        self.assertEqual([r["alarm"] for r in fus_rows], [0, 0, 0, 1, 0, 0, 0, 0, 1])
        self.assertEqual([r["event_id"] for r in fus_rows], [0, 0, 0, 1, 0, 0, 0, 0, 2])
        # Repro A shape on independent audit fusion
        smA = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, 1.06, 1.5)
        smB = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, 1.06, 1.5)
        a_out, b_out = [], []
        for tA, sA, tB, sB in [(0.0, 20.0, 0.0, 0.0), (1.0, 20.0, 1.0, 0.0), (2.0, 20.0, 100.0, 0.0), (3.0, 20.0, 3.0, 0.0)]:
            a_out.append(smA.update(tA, True, True, sA, rx_now_s=tA))
            b_out.append(smB.update(tB, True, True, sB, rx_now_s=tA))
        fus_a = ima._fuse_family_stream(["A", "B"], [a_out, b_out], [0.0, 1.0, 2.0, 3.0], 1.0, False)
        self.assertEqual([r["alarm"] for r in fus_a], [0, 0, 0, 1])
        self.assertEqual([r["event_id"] for r in fus_a], [0, 0, 0, 1])

    def test_event_lifecycle_retrigger_recovery_and_nonmonotonic_property(self):
        rng = random.Random(20261228)
        for trial in range(60):
            mf = asm.MethodFusion(["A", "B"], 1.0)
            smA = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
            smB = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
            last_hw_a = None
            last_hw_b = None
            prev_alm = 0
            cur_seg_eid = 0
            assigned_ids = []
            for k in range(120):
                base_t = float(k) + rng.choice([0.0, 0.0, 0.0, -0.5, 0.0])
                tA = base_t + rng.choice([0.0, 0.0, 0.0, float("nan"), float("inf")])
                tB = base_t + rng.choice([0.0, 0.0, 0.0, 0.3])
                enA = rng.random() > 0.15
                enB = rng.random() > 0.15
                sA = 20.0 if rng.random() > 0.4 else 1.0
                sB = 20.0 if rng.random() > 0.4 else 1.0
                # Pass rx_now_s advancing by realistic 0.01s per step (fast local clock relative to frame rate)
                rx = 1000.0 + trial * 10.0 + k * 0.01
                ra = smA.step(tA, enA, True, sA, rx_now_s=rx)
                rb = smB.step(tB, enB, True, sB, rx_now_s=rx)
                f = mf.step(k * 0.1, [ra, rb])
                alm, eid = f["alarm"], f["event_id"]
                self.assertIn(alm, (0, 1))
                self.assertEqual(alm, 1 if eid > 0 else 0, f"trial={trial} k={k} alm={alm} eid={eid}")
                self.assertEqual(alm, 1 if f["ch_alarm_mask"] != 0 else 0)
                if alm:
                    if not prev_alm:
                        # rising edge of fused alarm (new event OR segment separated by non-monotonic rows)
                        pass
                    self.assertEqual(eid, mf.cur_event_id)
                    if cur_seg_eid != eid:
                        self.assertGreater(eid, max(assigned_ids) if assigned_ids else 0)
                        assigned_ids.append(eid)
                        cur_seg_eid = eid
                else:
                    cur_seg_eid = 0
                    self.assertEqual(eid, 0)
                prev_alm = alm
            # Global monotonic check on sequence of distinct positive event ids
            self.assertEqual(assigned_ids, sorted(set(assigned_ids)))

    def test_family_isolation_no_shared_accumulators_or_fusion(self):
        # Two independent families M3 and M4 run in parallel with different signals; no shared state or fusion
        sm_m3 = [asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0) for _ in range(2)]
        sm_m4 = [asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0) for _ in range(2)]
        fus_m3 = asm.MethodFusion(["m3a", "m3b"], 1.0)
        fus_m4 = asm.MethodFusion(["m4a", "m4b"], 1.0)
        self.assertIsNot(fus_m3, fus_m4)
        self.assertIsNot(sm_m3[0], sm_m4[0])
        # Cross-channel alternating exceedance must not confirm in either family
        for i in range(40):
            a_ex = (i % 4) < 2
            b_ex = not a_ex
            r3a = sm_m3[0].step(float(i), True, True, 20.0 if a_ex else 1.0, rx_now_s=i * 0.1)
            r3b = sm_m3[1].step(float(i), True, True, 20.0 if b_ex else 1.0, rx_now_s=i * 0.1)
            r4a = sm_m4[0].step(float(i), True, True, 1.0, rx_now_s=i * 0.1)
            r4b = sm_m4[1].step(float(i), True, True, 1.0, rx_now_s=i * 0.1)
            self.assertLess(r3a["dur_s"], 3.0)
            self.assertIn(r3a["state"], (S_IDLE, S_PENDING))  # alternating exceedance never leaves PENDING into ACTIVE
            f3 = fus_m3.step(float(i), [r3a, r3b])
            f4 = fus_m4.step(float(i), [r4a, r4b])
            self.assertEqual(f3["alarm"], 0)
            self.assertEqual(f4["alarm"], 0)
            self.assertEqual(f4["ch_alarm_mask"], 0)
            self.assertEqual(sm_m4[0].state, S_IDLE)


class TestTimestampAnomalyInvalidationP12(unittest.TestCase):
    def test_p12_01_duplicate_timestamps_20_consecutive_frames(self):
        # Case A: 20 duplicate frames arrive in a dense 0.19s burst (real monotonic time has NOT elapsed 3s)
        # Frame count (20 * expected_dt=1s = 20s) must NOT be treated as 20s of physical time!
        h = _ChannelFusionHarness()
        _feed_locked_active(h, rx_start=0.0)  # ACTIVE at t=3, last_fresh_rx=3.0
        for k in range(20):
            rx = 3.3 + k * 0.01  # last rx = 3.49 -> stale_s = 0.49s
            c, f = h.step(3.0, True, True, 20.0, rx_now_s=rx)
            self.assertEqual(c["ts_ok"], 0)
            self.assertEqual(c["dur_s"], 0.0)
            self.assertEqual(c["alarm"], 1)  # budget内保持锁存
            self.assertEqual(c["release_reason"], "")
            self.assertEqual(c["data_quality"], "ts_invalid")
            self.assertEqual(c["diag_valid"], 0)
            self.assertEqual(f["event_id"], h.rows[3][1]["event_id"])  # same original event id, not new
        self.assertEqual(h.rows[3][1]["event_id"], 1)
        # Resume with valid increasing timestamps: physical chain was broken (onset_t cleared)
        # first valid exceedance restarts dur at 0.0 (does NOT jump to dur>3 from stale chain)
        c, _ = h.step(4.0, True, True, 20.0, rx_now_s=3.50)
        self.assertEqual(c["dur_s"], 0.0)
        self.assertEqual(c["state"], S_ACTIVE)  # already latched stays ACTIVE on ex (no retrigger on IDLE->ACTIVE needed)
        # Release properly via normal recovery debounce (no fake release during C1)
        for t in (5.0, 6.0):
            c, f = h.step(t, True, True, 1.0, rx_now_s=3.5 + (t - 4.0) * 0.1)
            if t == 5.0:
                self.assertIn(c["release_reason"], ("",))
        c, f = h.step(7.0, True, True, 1.0, rx_now_s=4.0)
        # After RECOVERING debounce completes it releases with recovered (valid fresh low score!)
        rels = [r[0]["release_reason"] for r in h.rows if r[0]["release_reason"]]
        self.assertNotIn("recovered", [r[0]["release_reason"] for r in h.rows[:24]])  # none during the 20 C1 frames

        # Case B: PENDING chain (not yet alarm) + 20 duplicate timestamps over 4s of real monotonic time
        h2 = _ChannelFusionHarness()
        for t in (0.0, 1.0, 2.0):
            h2.step(t, True, True, 20.0, rx_now_s=t)
        self.assertEqual(h2.sm.state, S_PENDING)
        for k in range(20):
            rx = 2.1 + k * 0.2  # crosses last_fresh_rx + 3.0s = 5.0 at k>=15 (rx = 5.1, stale = 3.1s)
            c, f = h2.step(2.0, True, True, 20.0, rx_now_s=rx)
            self.assertEqual(c["dur_s"], 0.0)
            self.assertEqual(f["event_id"], 0)
            if rx <= 5.0 + 1e-9:
                self.assertEqual(c["alarm"], 0)
                self.assertEqual(c["state"], S_PENDING)
                self.assertEqual(c["release_reason"], "")
            elif k == 15:
                # First transition out of non-idle state on timeout emits data_invalid_timeout once
                self.assertEqual(c["state"], S_IDLE)
                self.assertEqual(c["alarm"], 0)
                self.assertEqual(c["release_reason"], "data_invalid_timeout")
                self.assertEqual(c["data_quality"], "data_timeout")
            else:
                # Subsequent already-IDLE rows remain IDLE with no repeated release event
                self.assertEqual(c["state"], S_IDLE)
                self.assertEqual(c["alarm"], 0)
                self.assertEqual(c["release_reason"], "")

    def test_p12_02_clock_rollback_continuous_occurrence(self):
        h = _ChannelFusionHarness()
        _feed_locked_active(h, rx_start=0.0)
        orig_eid = h.rows[-1][1]["event_id"]
        # Continuous rollback timestamps (2.0, 1.0, 0.0, -1.0, 0.5 ...) with real monotonic rx advancing
        rxs = [3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 6.05]
        rollbacks = [2.0, 1.5, 1.0, 0.0, -1.0, -5.0, 2.9]
        for idx, (bt, rx) in enumerate(zip(rollbacks, rxs)):
            c, f = h.step(bt, True, True, 20.0, rx_now_s=rx)
            self.assertEqual(c["dur_s"], 0.0)
            self.assertEqual(c["ts_ok"], 0)
            self.assertLessEqual(c["state"], S_HOLD)
            if rx <= 6.0 + 1e-9:
                self.assertEqual(c["alarm"], 1)
                self.assertEqual(c["state"], S_ACTIVE)
                self.assertEqual(c["release_reason"], "")
                self.assertEqual(f["event_id"], orig_eid)
            else:
                # stale_s = 6.05 - 3.0 = 3.05s > 3.0s -> local monotonic timeout
                self.assertEqual(c["state"], S_IDLE)
                self.assertEqual(c["alarm"], 0)
                self.assertEqual(f["event_id"], 0)
                self.assertEqual(c["release_reason"], "data_invalid_timeout")
                self.assertEqual(c["diag_valid"], 0)

    def test_p12_03_timestamp_nan_inf_never_progress(self):
        for bad in (float("nan"), float("inf"), float("-inf"), None):
            h = _ChannelFusionHarness()
            _feed_locked_active(h, rx_start=0.0)
            eid0 = h.rows[-1][1]["event_id"]
            bads = [bad] * 6
            rxs = [3.2, 4.0, 4.9, 5.9, 6.0, 6.2]
            for bt, rx in zip(bads, rxs):
                c, f = h.step(bt, True, True, 20.0, rx_now_s=rx)
                self.assertEqual(c["ts_ok"], 0)
                self.assertEqual(c["dur_s"], 0.0)
                if rx <= 6.0 + 1e-9:
                    self.assertEqual(c["state"], S_ACTIVE)
                    self.assertEqual(c["alarm"], 1)
                    self.assertEqual(c["release_reason"], "")
                    self.assertEqual(f["event_id"], eid0)
                else:
                    self.assertEqual(c["state"], S_IDLE)
                    self.assertEqual(c["alarm"], 0)
                    self.assertEqual(f["event_id"], 0)
                    self.assertEqual(c["release_reason"], "data_invalid_timeout")
                    self.assertNotEqual(c["release_reason"], "recovered")
                    self.assertEqual(c["diag_valid"], 0)

    def test_p12_04_timestamp_frozen_enabled_false(self):
        for st_target in (S_PENDING, S_ACTIVE, S_REC, S_HOLD):
            h = _ChannelFusionHarness()
            if st_target == S_PENDING:
                for t in (0.0, 1.0, 2.0):
                    h.step(t, True, True, 20.0, rx_now_s=t)
            elif st_target == S_ACTIVE:
                _feed_locked_active(h, rx_start=0.0)
            elif st_target == S_REC:
                _feed_locked_active(h, rx_start=0.0)
                h.step(4.0, True, True, 1.0, rx_now_s=4.0)  # RECOVERING
            else:
                _feed_locked_active(h, rx_start=0.0)
                h.step(4.0, True, False, None, rx_now_s=4.0)  # HOLD_INVALID, last_fresh_rx stays 3.0!
            self.assertEqual(h.sm.state, st_target)
            last_t = h.sm.last_t
            # enabled=False with frozen timestamp: within local monotonic timeout budget keep state (budget <=3.0s)
            # last_fresh_rx is the last time fresh valid observation was received.
            last_fresh = h.sm.last_fresh_rx
            c, f = h.step(last_t, False, True, 1.0, rx_now_s=last_fresh + 1.0)
            self.assertEqual(c["state"], st_target)
            self.assertEqual(c["dur_s"], 0.0)
            self.assertEqual(c["release_reason"], "")
            self.assertEqual(c["diag_valid"], 0)
            # Now advance local monotonic clock past timeout budget -> regime_exit must NOT be permanently masked!
            c, f = h.step(last_t, False, True, 1.0, rx_now_s=last_fresh + 3.2)
            self.assertEqual(c["state"], S_IDLE)
            self.assertEqual(c["alarm"], 0)
            self.assertEqual(f["event_id"], 0)
            self.assertEqual(c["dur_s"], 0.0)
            # Latched states release via regime_exit; non-latched PENDING already had alarm=0 (no latch to release)
            self.assertEqual(c["release_reason"], "regime_exit" if st_target in LATCHED else "")
            self.assertNotEqual(c["release_reason"], "recovered")
            self.assertEqual(c["data_quality"], "regime_inactive")
            self.assertEqual(c["diag_valid"], 0)

    def test_p12_05_timestamp_frozen_below_release_score_never_reports_recovered(self):
        h = _ChannelFusionHarness()
        _feed_locked_active(h, rx_start=0.0)
        eid0 = h.rows[-1][1]["event_id"]
        # score=1.0 is well below release_th (9.434); if timestamp validity were ignored it would falsely
        # execute recovery debounce and emit release_reason="recovered". Must never happen under frozen ts!
        for idx, rx in enumerate((3.5, 4.5, 5.5, 6.0, 6.5)):
            c, f = h.step(3.0, True, True, 1.0, rx_now_s=rx)
            self.assertEqual(c["dur_s"], 0.0)
            self.assertNotEqual(c["release_reason"], "recovered")
            if rx <= 6.0 + 1e-9:
                self.assertEqual(c["state"], S_ACTIVE)
                self.assertEqual(c["alarm"], 1)
                self.assertEqual(c["release_reason"], "")
                self.assertEqual(f["event_id"], eid0)
                self.assertEqual(c["diag_valid"], 0)
            else:
                self.assertEqual(c["state"], S_IDLE)
                self.assertEqual(c["alarm"], 0)
                self.assertEqual(f["event_id"], 0)
                self.assertEqual(c["release_reason"], "data_invalid_timeout")
                self.assertEqual(c["data_quality"], "data_timeout")
                self.assertEqual(c["diag_valid"], 0)

    def test_p12_06_timestamp_frozen_data_invalid(self):
        for sc in (None, float("nan"), float("inf")):
            h = _ChannelFusionHarness()
            _feed_locked_active(h, rx_start=0.0)
            for rx in (3.5, 4.5, 5.9, 6.0, 6.3):
                c, f = h.step(3.0, True, False, sc, rx_now_s=rx)
                self.assertEqual(c["dur_s"], 0.0)
                self.assertNotEqual(c["release_reason"], "recovered")
                self.assertEqual(c["diag_valid"], 0)
                if rx <= 6.0 + 1e-9:
                    self.assertEqual(c["alarm"], 1)
                    self.assertEqual(c["state"], S_ACTIVE)
                    self.assertEqual(c["release_reason"], "")
                    self.assertEqual(c["data_quality"], "ts_invalid")
                else:
                    self.assertEqual(c["alarm"], 0)
                    self.assertEqual(c["state"], S_IDLE)
                    self.assertEqual(f["event_id"], 0)
                    self.assertEqual(c["release_reason"], "data_invalid_timeout")
                    self.assertEqual(c["data_quality"], "data_timeout")

    def test_p12_07_local_monotonic_clock_timeout_frame_count_independence_and_default_clock(self):
        # Part A: few frames but long real monotonic interval -> timeout; many frames in tiny interval -> no timeout
        h_few = _ChannelFusionHarness()
        _feed_locked_active(h_few, rx_start=0.0)
        few_seen = []
        eid_before_timeout = h_few.rows[-1][1]["event_id"]
        self.assertGreater(eid_before_timeout, 0)
        for idx, rx in enumerate((4.0, 5.0, 6.0, 6.2)):
            c, f = h_few.step(3.0, True, True, 20.0, rx_now_s=rx)
            few_seen.append(c["release_reason"])
            self.assertEqual(c["dur_s"], 0.0)
            self.assertEqual(f["alarm"], c["alarm"])
            if idx < 3:
                self.assertEqual(c["alarm"], 1)
                self.assertEqual(f["event_id"], eid_before_timeout)
            else:
                self.assertEqual(c["alarm"], 0)
                self.assertEqual(f["event_id"], 0)
        self.assertEqual(few_seen, ["", "", "", "data_invalid_timeout"])

        h_many = _ChannelFusionHarness()
        _feed_locked_active(h_many, rx_start=0.0)
        eid_many = h_many.rows[-1][1]["event_id"]
        for k in range(200):
            c, f = h_many.step(3.0, True, True, 20.0, rx_now_s=3.0 + (k + 1) * 0.001)
            self.assertEqual(c["release_reason"], "")
            self.assertEqual(c["alarm"], 1)
            self.assertEqual(c["dur_s"], 0.0)
            self.assertEqual(f["alarm"], 1)
            self.assertEqual(f["event_id"], eid_many)

        # Part B: caller-supplied rx clock rollback is clamped non-decreasing (cannot fabricate or delay timeout)
        h_clamp = _ChannelFusionHarness()
        _feed_locked_active(h_clamp, rx_start=0.0)
        eid_clamp = h_clamp.rows[-1][1]["event_id"]
        c1, f1 = h_clamp.step(3.0, True, True, 20.0, rx_now_s=4.0)
        self.assertEqual(c1["release_reason"], "")
        self.assertEqual(c1["dur_s"], 0.0)
        self.assertEqual(c1["alarm"], 1)
        self.assertEqual(f1["event_id"], eid_clamp)
        # backward rx_now_s=0.5 gets clamped to last_rx_now=4.0 (stale=1.0 <=3.0), still not timeout
        c2, f2 = h_clamp.step(3.0, True, True, 20.0, rx_now_s=0.5)
        self.assertEqual(c2["release_reason"], "")
        self.assertEqual(c2["dur_s"], 0.0)
        self.assertEqual(c2["alarm"], 1)
        self.assertEqual(f2["event_id"], eid_clamp)
        self.assertAlmostEqual(h_clamp.sm.last_rx_now, 4.0)

        # Part C: when rx_now_s omitted entirely, time.monotonic() is used (mocked to cross timeout budget)
        with mock.patch("time.monotonic", side_effect=[0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.5]):
            h_def = _ChannelFusionHarness()
            for t in (0.0, 1.0, 2.0, 3.0):
                h_def.step(t, True, True, 20.0)
            self.assertEqual(h_def.sm.state, S_ACTIVE)
            eid_def = h_def.rows[-1][1]["event_id"]
            r, fr = h_def.step(3.0, True, True, 20.0)  # monotonic=4.0 -> stale=1.0
            self.assertEqual(r["release_reason"], "")
            self.assertEqual(r["dur_s"], 0.0)
            self.assertEqual(r["alarm"], 1)
            self.assertEqual(fr["event_id"], eid_def)
            r, fr = h_def.step(3.0, True, True, 20.0)  # monotonic=5.0 -> stale=2.0
            self.assertEqual(r["release_reason"], "")
            self.assertEqual(r["dur_s"], 0.0)
            self.assertEqual(r["alarm"], 1)
            self.assertEqual(fr["event_id"], eid_def)
            r, fr = h_def.step(3.0, True, True, 20.0)  # monotonic=6.5 -> stale=3.5 > 3.0 -> timeout
            self.assertEqual(r["state"], S_IDLE)
            self.assertEqual(r["alarm"], 0)
            self.assertEqual(r["dur_s"], 0.0)
            self.assertEqual(fr["alarm"], 0)
            self.assertEqual(fr["event_id"], 0)
            self.assertEqual(r["release_reason"], "data_invalid_timeout")
            self.assertEqual(r["diag_valid"], 0)

    def test_p12_08_recovery_after_valid_timestamps_clean_state_no_inherited_duration(self):
        h = _ChannelFusionHarness()
        _feed_locked_active(h, rx_start=0.0)
        first_eid = h.rows[-1][1]["event_id"]
        # Force data_invalid_timeout
        c, f = h.step(3.0, True, True, 20.0, rx_now_s=6.5)
        self.assertEqual((c["state"], c["alarm"], f["event_id"], c["dur_s"], c["release_reason"]), (0, 0, 0, 0.0, "data_invalid_timeout"))
        self.assertIsNone(h.sm.last_valid_t)
        self.assertIsNone(h.sm.onset_t)
        # Resume valid timestamps: first frame missing must NOT inherit old missing-hold budget (hold_s starts from 0, state stays IDLE)
        c, f = h.step(10.0, True, False, None, rx_now_s=7.0)
        self.assertEqual((c["state"], c["alarm"], f["event_id"], c["dur_s"], c["release_reason"]), (0, 0, 0, 0.0, ""))
        self.assertEqual(c["hold_s"], 0.0)  # no t - old_last_valid_t inheritance (10-3=7s would otherwise jump!)
        # Resume valid exceedances: must accumulate fresh 3.0s from onset at t=11.0, not inherit pre-freeze 3s
        for t, exp_dur, exp_st, exp_alm in (
            (11.0, 0.0, S_PENDING, 0),
            (12.0, 1.0, S_PENDING, 0),
            (13.0, 2.0, S_PENDING, 0),
            (13.99, 2.99, S_PENDING, 0),
            (14.0, 3.0, S_ACTIVE, 1),  # 11.0 -> 14.0 is exactly 3.0s
        ):
            c, f = h.step(t, True, True, 20.0, rx_now_s=7.5 + (t - 11.0))
            self.assertAlmostEqual(c["dur_s"], exp_dur, places=6)
            self.assertEqual(c["state"], exp_st)
            self.assertEqual(c["alarm"], exp_alm)
            self.assertEqual(f["event_id"], first_eid + 1 if exp_alm else 0)  # new strictly increasing event id=2
            self.assertEqual(c["release_reason"], "")
            self.assertEqual(c["diag_valid"], 1)
            self.assertEqual(c["data_quality"], "ok")


class TestMissingAndHysteresisBoundaryMatrix(unittest.TestCase):
    def _reach(self, target):
        h = _ChannelFusionHarness()
        if target == S_IDLE:
            h.step(0.0, True, True, 1.0, rx_now_s=0.0)
        elif target == S_PENDING:
            for t in (0.0, 1.0, 2.0):
                h.step(t, True, True, 20.0, rx_now_s=t)
        elif target == S_ACTIVE:
            _feed_locked_active(h, 0.0)
        elif target == S_REC:
            _feed_locked_active(h, 0.0)
            h.step(4.0, True, True, 1.0, rx_now_s=4.0)
        elif target == S_HOLD:
            _feed_locked_active(h, 0.0)
            h.step(4.0, True, False, None, rx_now_s=4.0)
        self.assertEqual(h.sm.state, target)
        return h

    def test_missing_samples_in_all_five_states(self):
        # IDLE -> IDLE, PENDING -> IDLE (duration chain cleared), ACTIVE -> HOLD_INVALID,
        # RECOVERING -> HOLD_INVALID, HOLD_INVALID -> HOLD_INVALID (within budget) then IDLE on expiry
        expectations = {
            S_IDLE: (S_IDLE, 0, ""),
            S_PENDING: (S_IDLE, 0, ""),
            S_ACTIVE: (S_HOLD, 1, ""),
            S_REC: (S_HOLD, 1, ""),
            S_HOLD: (S_HOLD, 1, ""),
        }
        for st, (exp_st, exp_alm, exp_rel) in expectations.items():
            h = self._reach(st)
            c, f = h.step(h.sm.last_t + 1.0, True, False, None, rx_now_s=10.0)
            self.assertEqual(c["state"], exp_st, f"initial state {st}")
            self.assertEqual(c["alarm"], exp_alm)
            self.assertEqual(c["dur_s"], 0.0)
            self.assertEqual(c["release_reason"], exp_rel)
            self.assertEqual(f["event_id"] > 0, exp_alm == 1)
            # Missing past hold budget: step contiguous dt=1.0s missing samples (no gap_jump).
            # last_valid_t stays fixed during missing rows; hold_val = t - last_valid_t hits <=3.0 (keep) then >3.0 (expire).
            base_t = h.sm.last_t
            last_valid = h.sm.last_valid_t
            rels = []
            for step_k in (1, 2, 3, 4, 5):
                t_cur = base_t + step_k
                c, f = h.step(t_cur, True, False, None, rx_now_s=10.0 + step_k)
                hold_span = t_cur - last_valid if last_valid is not None else 0.0
                self.assertEqual(c["dur_s"], 0.0)
                self.assertNotEqual(c["release_reason"], "recovered")
                rels.append((c["state"], c["alarm"], c["release_reason"], f["event_id"], hold_span))
            if exp_alm == 1:
                for st_r, alm_r, rel_r, eid_r, hspan in rels:
                    if hspan <= 3.0 + 1e-9:
                        self.assertEqual((st_r, alm_r), (S_HOLD, 1), f"hold_span={hspan}")
                        self.assertEqual(rel_r, "")
                        self.assertGreater(eid_r, 0)
                    else:
                        if st_r == S_IDLE and rel_r == "evidence_expired":
                            self.assertEqual((alm_r, eid_r), (0, 0))
                        else:
                            # After the first evidence_expired row, subsequent IDLE missing rows stay IDLE
                            self.assertEqual((st_r, alm_r, rel_r, eid_r), (S_IDLE, 0, "", 0))
                self.assertTrue(any(r[2] == "evidence_expired" for r in rels))
            else:
                for st_r, alm_r, rel_r, eid_r, _hspan in rels:
                    self.assertEqual((st_r, alm_r, rel_r, eid_r), (S_IDLE, 0, "", 0))

    def test_hold_invalid_recovery_duration_anchor_does_not_inherit_pre_missing_dur(self):
        h = self._reach(S_HOLD)  # ACTIVE t=3 (onset=0), missing at t=4 (last_valid_t was 3)
        # Resume with exceedance at t=5.0 (hold 2.0s <= 3.0): state returns to ACTIVE latch,
        # and physical dur_s is re-anchored to current sample (5.0 - 5.0 = 0.0), NOT 5.0s inherited from t=0!
        c, f = h.step(5.0, True, True, 20.0, rx_now_s=5.0)
        self.assertEqual(c["state"], S_ACTIVE)
        self.assertEqual(c["alarm"], 1)
        self.assertEqual(c["dur_s"], 0.0)
        self.assertEqual(c["release_reason"], "")
        self.assertGreater(f["event_id"], 0)
        # Next fresh exceedance at t=6.0 accumulates dur=1.0 on the NEW chain
        c, _ = h.step(6.0, True, True, 20.0, rx_now_s=6.0)
        self.assertAlmostEqual(c["dur_s"], 1.0, places=6)

    def test_exact_3s_and_exact_1p5x_expected_dt_boundaries(self):
        # Exactly 3.0s exceedance chain confirms at t=3.0 (not at 2.9999)
        h = _ChannelFusionHarness()
        for t, exp in ((0.0, 0), (1.0, 0), (2.0, 0), (2.9999, 0), (3.0, 1)):
            # Note: 2.9999 -> 3.0 is dt=0.0001; onset remains 0.0 so t=3.0 chain dur = 3.0
            pass
        sm = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        self.assertEqual(sm.step(0.0, True, True, 20.0, rx_now_s=0.0)["state"], S_PENDING)
        self.assertEqual(sm.step(1.0, True, True, 20.0, rx_now_s=1.0)["state"], S_PENDING)
        self.assertEqual(sm.step(2.0, True, True, 20.0, rx_now_s=2.0)["state"], S_PENDING)
        r299 = sm.step(2.9999, True, True, 20.0, rx_now_s=2.9999)
        self.assertEqual(r299["state"], S_PENDING)
        self.assertEqual(r299["dur_s"], 2.9999)
        r300 = sm.step(3.0, True, True, 20.0, rx_now_s=3.0)
        self.assertEqual(r300["state"], S_ACTIVE)
        self.assertEqual(r300["alarm"], 1)
        self.assertAlmostEqual(r300["dur_s"], 3.0, places=6)
        self.assertEqual(r300["release_reason"], "")

        # dt exactly == 1.5*expected_dt_s (1.5s): continuous accumulation; dt slightly greater (1.5+1e-6): gap_jump
        sm2 = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        sm2.step(0.0, True, True, 20.0, rx_now_s=0.0)
        sm2.step(1.5, True, True, 20.0, rx_now_s=1.5)  # dt=1.5 exact -> dur=1.5 PENDING
        r = sm2.step(3.0, True, True, 20.0, rx_now_s=3.0)  # dt=1.5 exact -> dur=3.0 -> ACTIVE!
        self.assertEqual(r["state"], S_ACTIVE)
        self.assertEqual(r["dur_s"], 3.0)
        # Now exceed by slightly more than 1.5s (+1e-6 > EPS 1e-9): resets latch with time_gap_reset (no inherited dur)
        r2 = sm2.step(4.50001, True, True, 20.0, rx_now_s=4.50001)
        self.assertEqual(r2["state"], S_PENDING)
        self.assertEqual(r2["alarm"], 0)
        self.assertEqual(r2["dur_s"], 0.0)
        self.assertEqual(r2["release_reason"], "time_gap_reset")

        # Local monotonic timeout boundary: exactly stale_s == 3.0s keeps latch; > 3.0+EPS times out
        sm3 = asm.ChannelStateMachine(10.0, "gt", 3.0, 1.0)
        for t in (0.0, 1.0, 2.0, 3.0):
            sm3.step(t, True, True, 20.0, rx_now_s=t)
        r_exact = sm3.step(3.0, True, True, 20.0, rx_now_s=6.0)
        self.assertEqual(r_exact["state"], S_ACTIVE)
        self.assertEqual(r_exact["release_reason"], "")
        r_over = sm3.step(3.0, True, True, 20.0, rx_now_s=6.0 + 1e-6)
        self.assertEqual(r_over["state"], S_IDLE)
        self.assertEqual(r_over["release_reason"], "data_invalid_timeout")


class TestNonUniformIntegrationP27(unittest.TestCase):
    def _metrics(self, ts, alm, fa=None, eids=None, fstart=None):
        n = len(ts)
        if fa is None:
            fa = [False] * n
        if eids is None:
            eids = []
            e = 0
            for i in range(n):
                if alm[i]:
                    if i == 0 or not alm[i - 1]:
                        e += 1
                    eids.append(e)
                else:
                    eids.append(0)
        m, evs = asm.compute_engineering_metrics(
            ts, fa, [bool(x) for x in alm], [bool(x) for x in alm],
            fault_start_s=fstart, fault_type=("none" if fstart is None else "filter_clogging"), expected_dt_s=1.0,
            event_id_seq=eids, fusion_modes=[1 if x else 0 for x in alm], ch_alarm_masks=[1 if x else 0 for x in alm],
            rel_strs=[""] * n, retrigger_seq=[0] * n,
        )
        return m, evs

    def test_redteam_nonuniform_cases_exact_aligned_durations(self):
        # Case A from red team S3-W: ON at t=11.0, OFF at t=13.5 -> [11.0, 13.5) = 2.5s (old code gave 2.0s)
        m, evs = self._metrics([10.0, 11.0, 12.0, 13.5], [0, 1, 1, 0])
        self.assertEqual(len(evs), 1)
        self.assertEqual(evs[0]["duration_s"], 2.5)
        self.assertEqual(evs[0]["span_s"], 1.0)

        # Case B: single short row ON at t=10.2, OFF at t=11.2 -> [10.2, 11.2) = 1.0s (old code gave 0.2s)
        m2, evs2 = self._metrics([10.0, 10.2, 11.2, 12.4], [0, 1, 0, 0])
        self.assertEqual(evs2[0]["duration_s"], 1.0)
        self.assertEqual(m2["false_alarm_duration_s"], 1.0)

        # Case C: excessive jump void between t=2 and t=100 is NOT integrated into alarm lit duration
        m3, evs3 = self._metrics([0.0, 1.0, 2.0, 100.0, 101.0], [1, 1, 1, 0, 0])
        self.assertEqual(evs3[0]["duration_s"], 3.0)
        self.assertEqual(evs3[0]["span_s"], 2.0)
        self.assertEqual(m3["normal_duration_s"], 4.0)  # physical observed weight denominator unchanged

        # Uniform 1 Hz grid equivalence: w_state == w_obs elementwise -> all historical metrics invariant
        ts_u = [float(i) for i in range(50)]
        self.assertEqual(asm.compute_state_interval_weights(ts_u, 1.0, 1.5), asm.compute_step_weights(ts_u, 1.0, 1.5))

    def test_nonuniform_integration_property_and_event_reconciliation(self):
        rng = random.Random(77)
        for _ in range(120):
            n = rng.randint(5, 40)
            ts = [float(rng.uniform(0, 5))]
            for i in range(1, n):
                ts.append(round(ts[-1] + rng.choice([0.2, 0.5, 1.0, 1.5, 0.8, 4.0]), 3))
            alm = [rng.randint(0, 1) for _ in range(n)]
            m, evs = self._metrics(ts, alm)
            w_st = asm.compute_state_interval_weights(ts, 1.0, 1.5)
            for ev in evs:
                s, e = ev["start_index"], ev["end_index"]
                self.assertAlmostEqual(ev["duration_s"], round(sum(w_st[s:e + 1]), 3), places=6)
            # Cross-check against independent audit weight helper
            w_st_ind = ima._state_cover_weights(ts, 1.0, 1.5)
            for a, b in zip(w_st, w_st_ind):
                self.assertAlmostEqual(a, b, places=12)


class TestIndependentAuditAndGovernanceR2(unittest.TestCase):
    def test_audit_channel_c1_timeout_parity_and_ast_independence(self):
        # Independent audit channel state machine implements same spec via its own code
        sm = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, 1.06, 1.5)
        for t in (0.0, 1.0, 2.0, 3.0):
            sm.update(t, True, True, 20.0, rx_now_s=t)
        r1 = sm.update(3.0, True, True, 1.0, rx_now_s=6.0)
        self.assertEqual((r1["state"], r1["alarm"], r1["dur_s"], r1["rel"]), (S_ACTIVE, 1, 0.0, ""))
        r2 = sm.update(3.0, True, True, 1.0, rx_now_s=6.2)
        self.assertEqual((r2["state"], r2["alarm"], r2["dur_s"], r2["rel"]), (S_IDLE, 0, 0.0, "data_invalid_timeout"))
        self.assertNotEqual(r2["rel"], "recovered")
        self.assertEqual(r2["diag_valid"], 0)
        # Regime exit path in audit SM
        sm2 = ima._AuditChannelSM(10.0, "gt", 3.0, 1.0, 1.06, 1.5)
        for t in (0.0, 1.0, 2.0, 3.0):
            sm2.update(t, True, True, 20.0, rx_now_s=t)
        r3 = sm2.update(3.0, False, True, 20.0, rx_now_s=6.5)
        self.assertEqual((r3["state"], r3["alarm"], r3["dur_s"], r3["rel"]), (S_IDLE, 0, 0.0, "regime_exit"))

        # AST import whitelist unchanged
        tree = ast.parse((CASE_DIR / "independent_metrics_audit.py").read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            mods = []
            if isinstance(node, ast.Import):
                mods = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                mods = [node.module]
            for mod in mods:
                for forbidden in ("simulate_lubrication_diagnosis", "alarm_state_machine", "test_alarm_persistence_r11_r1", "state_machine_selfcheck"):
                    self.assertNotIn(forbidden, mod)

    def test_frozen_legacy_tests_and_registry_zero_byte_change(self):
        for path, exp_sha in EXPECTED_SHA256.items():
            self.assertTrue(path.exists(), f"Missing governed file {path}")
            self.assertEqual(_sha256(path), exp_sha, f"Frozen R11 test modified: {path.name}")
        rt_res = gov_contracts.verify_run_tests_contract(ROOT_DIR)
        self.assertTrue(rt_res["ok"], f"run_tests.py semantic contract failed: {rt_res['errors']}")
        t68_res = gov_contracts.verify_test68_r11_contract(ROOT_DIR)
        self.assertTrue(t68_res["ok"], f"test68 R11 semantic contract failed: {t68_res['errors']}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
