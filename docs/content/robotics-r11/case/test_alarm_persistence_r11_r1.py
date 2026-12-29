#!/usr/bin/env python3
"""Content-R11-R1 Specialized Alarm Persistence, Boundary, Property & Fault-Injection Tests.

Coverage:
- test_01..test_10: the 10 mandated specification cases (single-channel >3s, 3-missing non-confirm,
  cross-channel alternating exceedance non-accumulation, independent-channel fusion, timestamp
  jump/rollback/duplicate protection, normal fluctuation non-alarm, hysteresis/recovery/retrigger,
  long-missing evidence non-inheritance, uncertain attribution preserving general alarm, and
  cross-sampling-rate physical time consistency).
- test_boundary_*: exact 3.0s persistence, exact max_gap_s boundary, exact max_missing_hold_s
  boundary and exact recovery_s boundary, plus dataset-wide event-start evidence checks.
- test_property_*: deterministic random adversarial trajectories (missing, regime switches,
  duplicates, rollbacks, forward jumps, NaN/inf) verified against an external chain-span tracker,
  fusion event_id invariants, fault-boundary non-splitting and invalid event_id rejection.
- test_fi_01..test_fi_13: fault injection against standalone independent_metrics_audit.py in
  isolated temporary directories (real evidence files are never touched).
- Governance checks: AST independence of independent_metrics_audit.py, 0-byte change of original
  test_case_r11.py & run_tests.py, frozen R11-R evidence byte identity, UTF-8 LF line endings.
"""
import ast
import copy
import csv
import gzip
import io
import json
import math
import random
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
ROOT = CASE_DIR.parents[3]
R11_DIR = CASE_DIR.parent
R11_R1_DIR = R11_DIR / "r11-r1"
sys.path.insert(0, str(CASE_DIR))

import alarm_state_machine as asm  # noqa: E402
import independent_metrics_audit as audit  # noqa: E402
import simulate_lubrication_diagnosis as sim  # noqa: E402
import verify_recompute as recompute  # noqa: E402

M1, M2, M3, M4 = [m[0] for m in sim.METHODS]
M4_CHS = ["clog", "flow", "tb"]


def _legacy_r11r_filled_persistence(ts, scores, persist_s=3.0):
    """R11-R negative baseline reproduced locally ONLY to prove a test discriminates defect A.

    R11-R filled bearing_temp NaN with last_tb and ran a sample-count counter on the resulting
    boolean OR sequence, so 3 missing samples after a single spike confirmed a persistence alarm.
    """
    last = 0.0
    filled = []
    for s in scores:
        if s is not None:
            last = s
        filled.append(last)
    cnt = 0
    out = []
    prev_t = ts[0]
    for t, v in zip(ts, filled):
        dt = t - prev_t if t > prev_t else 0.0
        prev_t = t
        exceed = v > 10.0
        cnt = cnt + dt if exceed else 0.0
        out.append(cnt >= persist_s - 1e-9)
    return out, filled


def _make_step_dicts(ts, scores, enabled=None, data_valid=None, enter=10.0, mode="gt", dt=1.0, persist=3.0):
    if enabled is None:
        enabled = [True] * len(ts)
    if data_valid is None:
        data_valid = [True] * len(ts)
    return asm.run_channel_state_machine(ts, enabled, data_valid, scores, enter, mode, persist, dt)


def _fuse_named(ts, named_scores, modes=None, enters=None, dt=1.0, persist=3.0, attribution=False):
    names = list(named_scores.keys())
    modes = modes or {n: "gt" for n in names}
    enters = enters or {n: 10.0 for n in names}
    ch_lists = []
    for n in names:
        sc = named_scores[n]
        dv = [s is not None for s in sc]
        ch_lists.append(_make_step_dicts(ts, sc, [True] * len(ts), dv, enters[n], modes[n], dt, persist))
    return ch_lists, asm.fuse_channel_results(ts, ch_lists, names, dt, attribution=attribution)


class TestAlarmPersistenceR11R1(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.summary = json.loads((CASE_DIR / "results_summary.json").read_text(encoding="utf-8"))
        cls.agg = {r["scenario"]: r for r in cls.summary["scenariosAggregated"]}
        cls.runs = {(r["scenario"], r["seed"]): r for r in cls.summary["perSeedRuns1Hz"]}

    # ------------------------------------------------------------------
    # 1. Mandated 10 specialized cases
    # ------------------------------------------------------------------
    def test_01_single_channel_continuous_exceedance_over_3s(self):
        ts = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
        out = _make_step_dicts(ts, [20.0] * len(ts))
        self.assertEqual([o["state"] for o in out], [1, 1, 1, 2, 2, 2, 2])
        self.assertEqual([o["alarm"] for o in out], [0, 0, 0, 1, 1, 1, 1])
        self.assertEqual(out[2]["dur_s"], 2.0)
        self.assertEqual(out[3]["dur_s"], 3.0)
        first_conf_t = next(o_t for o_t, o in zip(ts, out) if o["alarm"] == 1)
        self.assertAlmostEqual(first_conf_t - ts[0], 3.0, places=9)

        # Non-grid dt=0.4s case: delay falls in [3.0, 3.0 + dt)
        ts2 = [round(k * 0.4, 6) for k in range(12)]
        out2 = _make_step_dicts(ts2, [20.0] * len(ts2), dt=0.4)
        idx_conf = next(i for i, o in enumerate(out2) if o["alarm"] == 1)
        self.assertTrue(3.0 <= (ts2[idx_conf] - ts2[0]) < 3.0 + 0.4 + 1e-9)

    def test_02_missing_three_samples_after_exceedance_never_false_confirm(self):
        # Defect A minimal reproduction: single spike at t=2s, then t=3,4,5,6 missing
        ts = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
        scores = [1.0, 1.0, 50.0, None, None, None, None]
        dv = [True, True, True, False, False, False, False]
        out = _make_step_dicts(ts, scores, data_valid=dv)

        # Negative baseline (R11-R last_tb fill + count) DOES confirm at t=5.0 (3rd missing sample)
        legacy_conf, filled_scores = _legacy_r11r_filled_persistence(ts, scores, persist_s=3.0)
        self.assertTrue(all(v > 10.0 for v in filled_scores[2:]), "last_tb fill smears single spike")
        self.assertTrue(legacy_conf[5], "R11-R defect A must be reproduced by negative baseline")

        # R11-R1 channel: unconfirmed PENDING never survives missing; never confirms
        self.assertEqual(out[2]["state"], asm.ST_PENDING)
        self.assertEqual(out[2]["alarm"], 0)
        for o in out[3:]:
            self.assertEqual(o["state"], asm.ST_IDLE)
            self.assertEqual(o["alarm"], 0)
            self.assertEqual(o["dur_s"], 0.0)

        # Fused M4 pipeline with thermal spike + normal flow/clog channels: alarm stays 0 everywhere
        _, fus = _fuse_named(ts, {"clog": [0.0] * 7, "flow": [0.0] * 7, "tb": scores}, enters={"clog": 10.0, "flow": 10.0, "tb": 10.0})
        self.assertTrue(all(f["alarm"] == 0 and f["raw"] == 0 for f in fus[3:]))

        # Already-ACTIVE followed by 3 missing samples: hold state never increases dur_s, expires >3s budget
        ts_b = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0]
        sc_b = [20.0, 20.0, 20.0, 20.0, None, None, None, None]
        dv_b = [True] * 4 + [False] * 4
        out_b = _make_step_dicts(ts_b, sc_b, data_valid=dv_b)
        self.assertEqual(out_b[3]["state"], asm.ST_ACTIVE)
        for i, expected_hold in zip((4, 5, 6), (1.0, 2.0, 3.0)):
            self.assertEqual(out_b[i]["state"], asm.ST_HOLD_INVALID)
            self.assertAlmostEqual(out_b[i]["hold_s"], expected_hold, places=6)
            self.assertEqual(out_b[i]["dur_s"], 0.0)
            self.assertEqual(out_b[i]["exceed"], 0)
        self.assertEqual(out_b[7]["state"], asm.ST_IDLE)
        self.assertEqual(out_b[7]["alarm"], 0)
        self.assertEqual(out_b[7]["release_reason"], "evidence_expired")

    def test_03_alternating_channels_never_accumulate_cross_channel_duration(self):
        # Defect B: heat residual and flow alternate with 2.0s max per-channel span; global OR is continuous 0..11s
        ts = [float(i) for i in range(12)]
        heat_sc = [20.0 if (i // 3) % 2 == 0 else 1.0 for i in range(12)]
        flow_sc = [20.0 if (i // 3) % 2 == 1 else 1.0 for i in range(12)]
        global_or = [1 if (h > 10.0 or q > 10.0) else 0 for h, q in zip(heat_sc, flow_sc)]
        self.assertEqual(global_or, [1] * 12, "Cross-channel OR is continuously exceeded for 12s")

        # Negative baseline (OR before persistence) confirms at t=3.0s
        legacy_or, _ = _legacy_r11r_filled_persistence(ts, [30.0 * b for b in global_or], persist_s=3.0)
        self.assertTrue(legacy_or[3], "R11-R defect B (OR before persistence) confirms at t=3.0")

        ch_lists, fus = _fuse_named(ts, {"heat": heat_sc, "flow": flow_sc})
        for c_idx in (0, 1):
            max_dur = max(o["dur_s"] for o in ch_lists[c_idx])
            self.assertLess(max_dur, 3.0)
            self.assertTrue(all(o["state"] not in (asm.ST_ACTIVE,) for o in ch_lists[c_idx]))
            self.assertTrue(all(o["alarm"] == 0 for o in ch_lists[c_idx]))
        self.assertTrue(all(f["alarm"] == 0 and f["event_id"] == 0 for f in fus))
        m, evs = asm.compute_engineering_metrics(
            ts, [True] * len(ts), [f["raw"] for f in fus], [f["alarm"] for f in fus],
            0.0, "filter_clogging", 1.0, event_id_seq=[f["event_id"] for f in fus],
        )
        self.assertEqual(m["alarm_count"], 0)
        self.assertFalse(m["detected"])
        self.assertEqual(evs, [])

        # Dataset-wide verification on all 33,000 pointwise rows: every new event onset has real channel ACTIVE >=3s
        with gzip.open(CASE_DIR / "pointwise_alarms_1hz.csv.gz", "rt", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            prev_key = None
            prev_eid = {}
            new_event_starts_checked = 0
            fam_chs = {
                "m1": ["m1_dp", "m1_tb", "m1_flow", "m1_ppost"],
                "m2": ["m2_t2"],
                "m3": ["m3_dp", "m3_q", "m3_tb"],
                "m4": ["m4_clog", "m4_flow", "m4_tb"],
            }
            for r in reader:
                key = (r["scenario"], int(r["seed"]))
                if key != prev_key:
                    prev_eid = {fam: 0 for fam in fam_chs}
                    prev_key = key
                for fam, prefixes in fam_chs.items():
                    alm = int(r[f"{fam}_alarm"])
                    eid = int(r[f"{fam}_event_id"])
                    self.assertEqual(alm, 1 if eid > 0 else 0)
                    if alm == 1 and prev_eid[fam] == 0:
                        new_event_starts_checked += 1
                        self.assertNotEqual(int(r[f"{fam}_new_confirm_mask"]), 0)
                        active_with_3s = [
                            p for p in prefixes
                            if int(r[f"{p}_state"]) == asm.ST_ACTIVE
                            and float(r[f"{p}_dur"]) >= 3.0 - 1e-9
                            and (int(r[f"{p}_flags"]) & 0b0001111) == 0b0001111  # enabled, valid, ts_ok, exceed
                        ]
                        self.assertTrue(active_with_3s, f"Event start without channel 3s valid evidence: {key} {fam} t={r['t']}")
                    prev_eid[fam] = eid
            self.assertGreater(new_event_starts_checked, 20)

    def test_04_two_independent_channels_fuse_by_rule(self):
        ts = [float(i) for i in range(10)]
        scores = {
            "clog": [20.0] * 10,                       # exceeds from t=0 -> ACTIVE at t=3
            "flow": [0.0, 0.0] + [20.0] * 8,           # exceeds from t=2 -> ACTIVE at t=5
            "tb": [0.0] * 10,                          # never exceeds
        }
        ch_lists, fus = _fuse_named(ts, scores, attribution=True)
        # Individual channel confirmation instants
        self.assertEqual(ch_lists[0][3]["state"], asm.ST_ACTIVE)
        self.assertEqual(ch_lists[1][4]["state"], asm.ST_PENDING)
        self.assertEqual(ch_lists[1][5]["state"], asm.ST_ACTIVE)

        # Single-channel-only period: fusion active with fusion_mode=1
        self.assertEqual(fus[2]["alarm"], 0)
        self.assertEqual(fus[3]["alarm"], 1)
        self.assertEqual(fus[3]["event_id"], 1)
        self.assertEqual(fus[3]["fusion_mode"], 1)
        self.assertEqual(fus[3]["new_confirm_mask"] & 1, 1)
        self.assertEqual(fus[4]["fusion_mode"], 1)

        # Both channels independently ACTIVE: fusion_mode=2 with 2 channel bits, same continuous event_id=1
        self.assertEqual(fus[5]["alarm"], 1)
        self.assertEqual(fus[5]["fusion_mode"], 2)
        self.assertEqual(fus[5]["event_id"], 1)
        self.assertEqual(fus[5]["new_confirm_mask"], 2)  # only flow channel newly confirmed at t=5
        self.assertEqual(fus[6]["fusion_mode"], 2)

        m, evs = asm.compute_engineering_metrics(
            ts, [False] * 3 + [True] * 7, [f["raw"] for f in fus], [f["alarm"] for f in fus],
            3.0, "flow_anomaly", 1.0,
            event_id_seq=[f["event_id"] for f in fus],
            fusion_modes=[f["fusion_mode"] for f in fus],
            ch_alarm_masks=[f["ch_alarm_mask"] for f in fus],
            rel_strs=[f["rel_str"] for f in fus],
            retrigger_seq=[f["retrig"] for f in fus],
            attr_seq=[f["attr"] for f in fus],
        )
        self.assertEqual(m["alarm_count"], 1, "Two channels confirming inside one continuous event must not double-count")
        self.assertTrue(m["detected"])
        self.assertTrue(evs[0]["start_index"] == 3)

    def test_05_timestamp_jump_out_of_order_duplicate_never_accumulate(self):
        # Rollback and duplicates break chain; never advance on duplicate/backtrack
        ts = [0.0, 1.0, 2.0, 2.0, 1.5, 3.0, 4.0, 5.0, 6.0]
        out = _make_step_dicts(ts, [20.0] * len(ts))
        self.assertEqual([o["ts_ok"] for o in out], [1, 1, 1, 0, 0, 1, 1, 1, 1])
        self.assertEqual(out[3]["dur_s"], 0.0)
        self.assertEqual(out[4]["dur_s"], 0.0)
        self.assertEqual(out[4]["exceed"], 0)
        # At t=3 chain restarts at 3 (not 0): t=3,4,5 are dur 0,1,2 -> unconfirmed; t=6 dur 3.0 -> ACTIVE
        self.assertEqual([o["dur_s"] for o in out[5:]], [0.0, 1.0, 2.0, 3.0])
        self.assertEqual([o["alarm"] for o in out], [0, 0, 0, 0, 0, 0, 0, 0, 1])

        # Large forward jump from unlatched PENDING: C5 resets onset at jump target, no direct ACTIVE
        ts_j = [0.0, 1.0, 2.0, 50.0, 51.0, 52.0, 53.0]
        out_j = _make_step_dicts(ts_j, [20.0] * 7)
        self.assertEqual(out_j[3]["state"], asm.ST_PENDING)
        self.assertEqual(out_j[3]["alarm"], 0)
        self.assertEqual(out_j[3]["dur_s"], 0.0)
        self.assertEqual([o["dur_s"] for o in out_j[3:]], [0.0, 1.0, 2.0, 3.0])
        self.assertEqual(out_j[-1]["state"], asm.ST_ACTIVE)

        # Large forward jump from ACTIVE: latch released via time_gap_reset (unobserved void not bridged)
        ts_a = [0.0, 1.0, 2.0, 3.0, 100.0]
        out_a = _make_step_dicts(ts_a, [20.0] * 5)
        self.assertEqual(out_a[3]["state"], asm.ST_ACTIVE)
        self.assertEqual(out_a[4]["state"], asm.ST_PENDING)
        self.assertEqual(out_a[4]["alarm"], 0)
        self.assertEqual(out_a[4]["release_reason"], "time_gap_reset")

        # Step weights: 100s void contributes 0 seconds to normal duration and event duration
        m, evs = asm.compute_engineering_metrics(
            [0.0, 1.0, 2.0, 100.0, 101.0], [False] * 5, [True, True, True, False, False],
            [True, True, True, False, False], None, "none", 1.0,
            event_id_seq=[1, 1, 1, 0, 0],
            rel_strs=["", "", "", "m1_dp:time_gap_reset", ""],
            ch_alarm_masks=[1, 1, 1, 0, 0], fusion_modes=[1, 1, 1, 0, 0],
        )
        self.assertEqual(m["normal_duration_s"], 4.0)
        self.assertEqual(evs[0]["duration_s"], 3.0)
        self.assertEqual(evs[0]["span_s"], 2.0)

    def test_06_normal_fluctuation_no_unnecessary_alarms(self):
        # Sinusoidal normal fluctuation whose above-threshold bursts last < 1s (far below 3s)
        dt = 0.2
        ts = [round(k * dt, 6) for k in range(600)]  # 120s of normal fluctuation
        scores = [5.0 + 4.0 * math.sin(k * 0.17) for k in range(600)]  # peaks above enter=8.0 for ~1.2s max
        enter = 8.0
        out = _make_step_dicts(ts, scores, enter=enter, dt=dt)
        # Verify max contiguous exceedance span < 3.0s and no alarm ever
        max_ex_span = 0.0
        ex_start = None
        for t, sc in zip(ts, scores):
            if sc > enter:
                if ex_start is None:
                    ex_start = t
                max_ex_span = max(max_ex_span, t - ex_start)
            else:
                ex_start = None
        self.assertLess(max_ex_span, 3.0)
        self.assertTrue(all(o["alarm"] == 0 for o in out))
        self.assertTrue(all(o["state"] != asm.ST_ACTIVE for o in out))

        # Real S1-S3 five-seed M4 aggregate: zero point FAR, zero false alarm events/hour, zero FA duration
        for sc_name in ("S1_normal_thermal_ramp", "S2_intermittent_cooling", "S3_rpm_viscosity_shift"):
            m4 = self.agg[sc_name]["methods"][M4]
            self.assertEqual(m4["n_seeds"], 5)
            self.assertEqual(m4["point_far_pct_mean"], 0.0)
            self.assertEqual(m4["point_far_pct_worst"], 0.0)
            self.assertEqual(m4["false_alarm_events_per_hour_mean"], 0.0)
            self.assertEqual(m4["false_alarm_duration_s_mean"], 0.0)
            self.assertEqual(m4["alarm_count_total"], 0)

    def test_07_hysteresis_recovery_and_retrigger_rules(self):
        # enter=10, release=10/1.06=9.43396, recovery_s=expected_dt_s=1.0s
        ts = [0.0, 1.0, 2.0, 3.0, 4.0, 4.5, 5.0, 5.5, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0, 13.0]
        scores = [
            20.0, 20.0, 20.0, 20.0,   # 0..3: confirm ACTIVE at t=3
            9.0,                      # t=4: below release -> RECOVERING (still latched alarm=1)
            20.0,                     # t=4.5: exceed again during recovery -> ACTIVE + retrigger=1, same event
            9.0, 9.0,                 # t=5.0,5.5: below release for 0.5s (<1.0s) -> stays RECOVERING
            9.0,                      # t=6.0: below release reaches 1.0s -> releases to IDLE ('recovered')
            9.0, 9.0, 9.0,            # t=7..9: idle
            20.0, 20.0, 20.0, 20.0,   # t=10..13: new exceed chain -> confirms again at t=13 (new event_id=2)
        ]
        ch_lists, fus = _fuse_named(ts, {"thermal": scores})
        ch = ch_lists[0]
        self.assertEqual(ch[4]["state"], asm.ST_RECOVERING)
        self.assertEqual(ch[4]["alarm"], 1)
        self.assertAlmostEqual(ch[4]["recov_s"], 0.0, places=6)
        self.assertEqual(ch[5]["state"], asm.ST_ACTIVE)
        self.assertEqual(ch[5]["retrigger"], 1)
        self.assertEqual(fus[5]["event_id"], 1, "Retrigger inside hysteresis window must keep same event_id")
        self.assertEqual(fus[6]["alarm"], 1)
        self.assertEqual(fus[7]["alarm"], 1)
        self.assertAlmostEqual(ch[7]["recov_s"], 0.5, places=6)
        self.assertEqual(fus[8]["alarm"], 0)
        self.assertEqual(ch[8]["release_reason"], "recovered")
        self.assertEqual(fus[13]["alarm"], 0)
        self.assertEqual(fus[15]["alarm"], 1)
        self.assertEqual(fus[15]["event_id"], 2, "New alarm after full recovery must get a fresh event_id")

        m, evs = asm.compute_engineering_metrics(
            ts, [False] * len(ts), [f["raw"] for f in fus], [f["alarm"] for f in fus],
            None, "none", 1.0,
            event_id_seq=[f["event_id"] for f in fus],
            fusion_modes=[f["fusion_mode"] for f in fus],
            ch_alarm_masks=[f["ch_alarm_mask"] for f in fus],
            rel_strs=[f["rel_str"] for f in fus],
            retrigger_seq=[f["retrig"] for f in fus],
        )
        self.assertEqual(m["alarm_count"], 2)
        self.assertEqual(m["release_count"], 1)
        self.assertEqual(m["open_at_end_count"], 1)
        self.assertEqual(m["chatter_retrigger_count"], 1)
        self.assertEqual(evs[0]["retrigger_count"], 1)
        self.assertIn("recovered", evs[0]["end_reason"])
        # Hysteresis band behavior (neither ex nor bel): never starts chain from IDLE
        out_band = _make_step_dicts([0.0, 1.0, 2.0, 3.0, 4.0, 5.0], [9.7] * 6)  # between 9.434 and 10.0
        self.assertTrue(all(o["state"] == asm.ST_IDLE and o["alarm"] == 0 for o in out_band))

    def test_08_long_missing_recovery_does_not_inherit_duration(self):
        # Latched ACTIVE -> 5 missing samples (exceeds 3s budget at 4th missing) -> sampling resumes
        ts = [float(i) for i in range(13)]
        sc = [20.0, 20.0, 20.0, 20.0, None, None, None, None, None, 20.0, 20.0, 20.0, 20.0]
        dv = [True] * 4 + [False] * 5 + [True] * 4
        ch_lists, fus = _fuse_named(ts, {"ch": sc})
        ch = ch_lists[0]
        self.assertEqual(fus[3]["alarm"], 1)
        self.assertEqual(fus[3]["event_id"], 1)
        self.assertEqual(ch[6]["state"], asm.ST_HOLD_INVALID)  # missing t=4,5,6 held up to 3.0s
        self.assertEqual(ch[7]["state"], asm.ST_IDLE)          # t=7 (hold=4s) evidence expired
        self.assertEqual(fus[7]["alarm"], 0)
        # Resume at t=9: fresh valid chain onset=9, confirms only at t=12 (dur=3.0s), with fresh event_id=2
        self.assertEqual([ch[i]["dur_s"] for i in range(9, 13)], [0.0, 1.0, 2.0, 3.0])
        self.assertEqual([fus[i]["alarm"] for i in range(9, 13)], [0, 0, 0, 1])
        self.assertEqual(fus[11]["event_id"], 0)
        self.assertEqual(fus[12]["event_id"], 2)

        # Unlatched PENDING (2s exceed) -> long missing never confirms during missing and restarts clean
        sc2 = [20.0, 20.0] + [None] * 7 + [20.0, 20.0, 20.0, 20.0]
        dv2 = [True, True] + [False] * 7 + [True] * 4
        out2 = _make_step_dicts(ts, sc2, data_valid=dv2)
        self.assertTrue(all(o["alarm"] == 0 and o["state"] == asm.ST_IDLE for o in out2[2:9]))
        self.assertEqual([o["dur_s"] for o in out2[9:]], [0.0, 1.0, 2.0, 3.0])
        self.assertEqual([o["alarm"] for o in out2[9:]], [0, 0, 0, 1])

    def test_09_uncertain_attribution_preserves_general_alarm(self):
        # Synthetic: thermal-only channel active while flow/clog inactive -> thermal_residual_ambiguous + alarm=1
        ts = [float(i) for i in range(12)]
        scores = {"clog": [0.0] * 12, "flow": [0.0] * 12, "tb": [20.0] * 12}
        ch, fus = _fuse_named(ts, scores, attribution=True)
        conf_t = [i for i in range(12) if fus[i]["alarm"] == 1]
        self.assertTrue(len(conf_t) >= 8)
        for i in conf_t:
            self.assertEqual(fus[i]["attr"], "thermal_residual_ambiguous")
            self.assertTrue(fus[i]["attr"].endswith("_ambiguous"))

        fa = [False] * 3 + [True] * 9
        m, _ = asm.compute_engineering_metrics(
            ts, fa, [f["raw"] for f in fus], [f["alarm"] for f in fus], 3.0, "sensor_drift", 1.0,
            attr_seq=[f["attr"] for f in fus],
            event_id_seq=[f["event_id"] for f in fus],
            fusion_modes=[f["fusion_mode"] for f in fus],
            ch_alarm_masks=[f["ch_alarm_mask"] for f in fus],
            rel_strs=[f["rel_str"] for f in fus],
            retrigger_seq=[f["retrig"] for f in fus],
        )
        self.assertTrue(m["detected"])
        self.assertEqual(m["event_mdr_pct"], 0.0)
        self.assertIsNotNone(m["confirm_delay_s"])
        self.assertFalse(m["attribution_exact_match"])
        self.assertTrue(m["attribution_uncertain"])
        self.assertEqual(m["uncertain_point_ratio_pct"], 100.0)
        self.assertEqual(m["uncertain_event_ratio_pct"], 100.0)

        # Also verify compound ambiguous (clog+flow both ACTIVE, tb not ACTIVE) still raises general alarm
        scores_c = {"clog": [20.0] * 10, "flow": [20.0] * 10, "tb": [0.0] * 10}
        _, fus_c = _fuse_named([float(i) for i in range(10)], scores_c, attribution=True)
        self.assertEqual(fus_c[4]["attr"], "hydraulic_compound_ambiguous")
        self.assertEqual(fus_c[4]["alarm"], 1)

        # Real experiment S6 and S10: 5/5 runs general alarm confirmed, 100% uncertain thermal_residual_ambiguous
        for sc_name in ("S6_sensor_drift_missing", "S10_real_bearing_overheat"):
            m4 = self.agg[sc_name]["methods"][M4]
            self.assertEqual(m4["detected_events"], 5)
            self.assertEqual(m4["uncertain_attribution_rate_pct"], 100.0)
            self.assertEqual(m4["attribution_accuracy_pct"], 0.0)
            self.assertTrue(all(lb == "thermal_residual_ambiguous" for lb in m4["attribution_labels"]))
            self.assertEqual(m4["n_seeds"], 5)

    def test_10_sampling_rate_physical_time_consistency(self):
        for fs in (0.2, 0.5, 1.0, 2.0, 5.0, 10.0):
            dt = 1.0 / fs
            n = int(10 * fs) + 1
            ts = [round(k * dt, 8) for k in range(n)]
            out = _make_step_dicts(ts, [20.0] * n, dt=dt)
            idx = next(i for i, o in enumerate(out) if o["state"] == asm.ST_ACTIVE)
            elapsed = ts[idx] - ts[0]
            self.assertTrue(3.0 - 1e-9 <= elapsed <= 3.0 + dt + 1e-6, f"fs={fs} confirm elapsed {elapsed} violates 3s physical persistence")
            self.assertTrue(all(o["alarm"] == 0 for o in out[:idx]))

        # Missing-data invalidation governed by physical seconds, not sample count:
        # At 10 Hz (dt=0.1s), after ACTIVE at t=3.0, 29 missing samples (t=3.1..5.9) are still within 3.0s budget;
        # expiry happens only once missing duration exceeds 3.0s.
        ts10 = [round(k * 0.1, 6) for k in range(0, 63)]
        sc10 = [20.0 if i <= 30 else None for i in range(63)]
        dv10 = [i <= 30 for i in range(63)]
        out10 = _make_step_dicts(ts10, sc10, data_valid=dv10, dt=0.1)
        self.assertEqual(out10[59]["state"], asm.ST_HOLD_INVALID)   # t=5.9: hold = 2.9s <= 3.0s (29th missing sample)
        self.assertEqual(out10[60]["state"], asm.ST_HOLD_INVALID)   # t=6.0: hold = 3.0s <= 3.0s (30th missing sample)
        self.assertEqual(out10[61]["state"], asm.ST_IDLE)           # t=6.1: hold = 3.1s > 3.0s -> expired
        self.assertEqual(out10[61]["release_reason"], "evidence_expired")

        # At 0.2 Hz (dt=5s), ONE single missing sample spans 5s (>3s budget) -> expires immediately
        ts02 = [0.0, 5.0, 10.0, 15.0]
        sc02 = [20.0, 20.0, None, 20.0]
        dv02 = [True, True, False, True]
        out02 = _make_step_dicts(ts02, sc02, data_valid=dv02, dt=5.0)
        self.assertEqual(out02[1]["state"], asm.ST_ACTIVE)          # t=5s >= 3s persistence -> ACTIVE
        self.assertEqual(out02[2]["state"], asm.ST_IDLE)            # single 5s missing -> evidence_expired
        self.assertEqual(out02[2]["release_reason"], "evidence_expired")

        # Full simulation sampling sensitivity S4/S5/S7 detected across all three sampling rates (5 seeds each)
        samp_m4 = [
            r for r in self.summary["samplingSensitivity"]
            if r["methods"][M4].get("total_events") == 5
        ]
        self.assertEqual(len(samp_m4), 9)  # 3 sampling rates x 3 fault scenarios (S4, S5, S7)
        for r in samp_m4:
            m4 = r["methods"][M4]
            self.assertEqual(m4["detected_events"], 5)
            self.assertEqual(m4["event_mdr_pct"], 0.0)
            self.assertTrue(5.0 <= m4["conditional_confirm_delay_s_mean"] <= 60.0)

    # ------------------------------------------------------------------
    # Boundary tests
    # ------------------------------------------------------------------
    def test_boundary_exact_persistence_3s_threshold(self):
        # Exactly 2.999s -> not confirmed; exactly 3.000s -> confirmed
        ts = [0.0, 1.0, 2.0, 2.999, 3.0]
        out = _make_step_dicts(ts, [15.0] * 5)
        self.assertEqual(out[3]["state"], asm.ST_PENDING)
        self.assertEqual(out[3]["alarm"], 0)
        self.assertAlmostEqual(out[3]["dur_s"], 2.999, places=6)
        self.assertEqual(out[4]["state"], asm.ST_ACTIVE)
        self.assertEqual(out[4]["alarm"], 1)

    def test_boundary_exact_max_gap_s_threshold(self):
        # max_gap_s = 1.5 * expected_dt_s = 1.5s
        # dt = 1.5s exactly -> NOT a gap jump (chain continuous across samples 1.5s apart)
        ts_ok_edge = [0.0, 1.5, 3.0]
        out_ok = _make_step_dicts(ts_ok_edge, [15.0] * 3)
        self.assertEqual(out_ok[1]["state"], asm.ST_PENDING)
        self.assertAlmostEqual(out_ok[1]["dur_s"], 1.5, places=6)
        self.assertEqual(out_ok[2]["state"], asm.ST_ACTIVE)
        self.assertAlmostEqual(out_ok[2]["dur_s"], 3.0, places=6)

        # dt = 1.5 + 1e-4 (> max_gap_s + 1e-9) -> gap jump, chain resets at jump point, dur_s=0
        ts_gap = [0.0, 1.5 + 1e-4, 3.0, 4.5]
        out_gap = _make_step_dicts(ts_gap, [15.0] * 4)
        self.assertEqual(out_gap[1]["state"], asm.ST_PENDING)
        self.assertEqual(out_gap[1]["dur_s"], 0.0)
        self.assertEqual(out_gap[2]["state"], asm.ST_PENDING)
        self.assertEqual(out_gap[3]["state"], asm.ST_PENDING)
        self.assertEqual(out_gap[3]["alarm"], 0)

    def test_boundary_exact_missing_hold_budget(self):
        # Exact hold_s == 3.0s stays HOLD_INVALID; 3.000001s (> 3.0 + 1e-9) expires
        # ACTIVE at t=2.5 -> last_valid_t = 2.5
        ts_hold = [-0.5, 1.0, 2.5, 5.5, 5.500001]
        sc_hold = [15.0, 15.0, 15.0, None, None]
        dv_hold = [True, True, True, False, False]
        out = _make_step_dicts(ts_hold, sc_hold, data_valid=dv_hold, dt=1.0)
        self.assertEqual(out[2]["state"], asm.ST_ACTIVE)
        # t=5.5: dt_prev = 3.0 > max_gap 1.5 -> C4 gap_jump branch takes time_gap_reset precedence
        # But t=5.5 vs last_valid_t=2.5 also triggers dt_prev check only inside channel SM (gap check uses last_t=2.5 too:
        # dt_prev = 5.5 - 2.5 = 3.0 > max_gap(1.5) -> gap_jump=True -> C4 gap_jump branch takes time_gap_reset!)
        # Verify that branch explicitly, then use a non-gap case for pure hold budget boundary below.
        self.assertEqual(out[3]["release_reason"], "time_gap_reset")

        # Pure hold budget boundary: expected_dt_s=2.0 -> max_gap_s = 3.0s; missing dt=2.0 steps
        # t=0,2,4 valid (ACTIVE at t=2 since dur=2? persist=3 -> ACTIVE at t=4 dur=4.0)
        ts_p = [0.0, 2.0, 4.0, 6.0, 8.0, 10.0]
        sc_p = [15.0, 15.0, 15.0, None, None, None]
        dv_p = [True, True, True, False, False, False]
        outp = _make_step_dicts(ts_p, sc_p, data_valid=dv_p, dt=2.0)
        # At t=6: dt_prev=2.0 <= max_gap(3.0) (not gap), hold = 6-4 = 2.0 <= 3.0 -> HOLD_INVALID
        self.assertEqual(outp[3]["state"], asm.ST_HOLD_INVALID)
        self.assertEqual(outp[3]["hold_s"], 2.0)
        # At t=8: hold = 8-4 = 4.0 > 3.0 -> evidence_expired
        self.assertEqual(outp[4]["state"], asm.ST_IDLE)
        self.assertEqual(outp[4]["release_reason"], "evidence_expired")

        # Exact hold boundary without gap_jump (max_gap_s larger than hold): dt_expected=4.0 -> max_gap=6.0, missing at t+3.0
        # Build custom stepper with expected_dt_s=4.0: t=0..4 dur=4 >=3 -> ACTIVE at t=4, last_valid_t=4
        sm = asm.ChannelStateMachine(enter_th=10.0, mode="gt", persist_s=3.0, expected_dt_s=4.0)
        self.assertEqual(sm.step(0.0, True, True, 15.0)["state"], asm.ST_PENDING)
        self.assertEqual(sm.step(4.0, True, True, 15.0)["state"], asm.ST_ACTIVE)
        r_exact = sm.step(7.0, True, False, None)  # hold = 3.0 exact, dt_prev = 3.0 <= 6.0 (no gap)
        self.assertEqual(r_exact["state"], asm.ST_HOLD_INVALID)
        self.assertEqual(r_exact["hold_s"], 3.0)
        r_over = sm.step(7.0001, True, False, None)  # hold = 3.0001 > 3.0 + 1e-9
        self.assertEqual(r_over["state"], asm.ST_IDLE)
        self.assertEqual(r_over["release_reason"], "evidence_expired")

    def test_boundary_exact_recovery_debounce_threshold(self):
        # recovery_s = expected_dt_s = 1.0: rec_span = 0.999 stays RECOVERING; 1.0 releases
        sm = asm.ChannelStateMachine(enter_th=10.0, mode="gt", persist_s=3.0, expected_dt_s=1.0)
        for t in (0.0, 1.0, 2.0, 3.0):
            sm.step(t, True, True, 20.0)
        r1 = sm.step(4.0, True, True, 9.0)
        self.assertEqual(r1["state"], asm.ST_RECOVERING)
        r2 = sm.step(4.999, True, True, 9.0)
        self.assertEqual(r2["state"], asm.ST_RECOVERING)
        self.assertAlmostEqual(r2["recov_s"], 0.999, places=6)
        r3 = sm.step(5.0, True, True, 9.0)
        self.assertEqual(r3["state"], asm.ST_IDLE)
        self.assertEqual(r3["release_reason"], "recovered")

    def test_apply_timestamp_persistence_gap_and_invalid_safety(self):
        # Explicit expected_dt_s=1.0 -> max_gap_s=1.5
        ts = [0.0, 1.0, 2.0, 100.0, 101.0, 102.0, 103.0]
        flags = [True] * 7
        out = sim.apply_timestamp_persistence(ts, flags, persist_duration_s=3.0, expected_dt_s=1.0)
        self.assertEqual(out, [False, False, False, False, False, False, True])
        # Duplicates and rollbacks cannot manufacture confirmations
        ts2 = [0.0, 0.0, 0.0, -5.0, 1.0, 2.0]
        out2 = sim.apply_timestamp_persistence(ts2, [True] * 6, persist_duration_s=3.0, expected_dt_s=1.0)
        self.assertTrue(all(v is False for v in out2))

    # ------------------------------------------------------------------
    # Property & fault boundary invariance tests
    # ------------------------------------------------------------------
    def test_property_random_adversarial_invariants_and_event_boundary_non_split(self):
        rng = random.Random(20261228)
        trajectories = 80
        n_pts = 220
        for tr in range(trajectories):
            base_t = 10.0
            ts = []
            scores = []
            enabled = []
            data_valid = []
            for i in range(n_pts):
                u = rng.random()
                if u < 0.60:
                    t_emit = base_t + 1.0
                    base_t = t_emit
                elif u < 0.68:
                    t_emit = base_t + 1.0 + rng.uniform(-0.4, 0.4)
                    base_t = t_emit
                elif u < 0.75:
                    t_emit = base_t  # duplicate
                elif u < 0.82:
                    t_emit = base_t - rng.uniform(0.2, 4.0)  # rollback
                elif u < 0.90:
                    t_emit = base_t + rng.uniform(2.0, 40.0)  # forward jump
                    base_t = t_emit
                elif u < 0.95:
                    t_emit = float("nan")  # non-finite (base_t still advances cleanly below)
                    base_t += 1.0
                else:
                    t_emit = float("inf")
                    base_t += 1.0
                ts.append(t_emit)
                r_sc = rng.random()
                if r_sc < 0.20:
                    sc = None
                elif r_sc < 0.215:
                    sc = float("nan")
                elif r_sc < 0.225:
                    sc = float("inf")
                else:
                    sc = rng.uniform(4.0, 16.0)
                scores.append(sc)
                enabled.append(rng.random() >= 0.12)
                data_valid.append(sc is not None and not math.isnan(sc) and rng.random() >= 0.12)

            sm = asm.ChannelStateMachine(enter_th=10.0, mode="gt", persist_s=3.0, expected_dt_s=1.0)
            sm_outs = [sm.step(ts[i], enabled[i], data_valid[i], scores[i]) for i in range(n_pts)]

            # External independent tracker of contiguous valid exceedance chain span & high-water clock
            ext_hw = None
            ext_chain_start = None
            prev_sm_state = 0
            for i, o in enumerate(sm_outs):
                t = ts[i]
                ts_ok = t is not None and math.isfinite(t) and (ext_hw is None or t > ext_hw)
                gap_jump = False
                if ts_ok:
                    if ext_hw is not None and (t - ext_hw) > 1.5 + 1e-9:
                        gap_jump = True
                    ext_hw = t

                self.assertIn(o["state"], (0, 1, 2, 3, 4))
                self.assertEqual(o["alarm"], 1 if o["state"] in (2, 3, 4) else 0)
                self.assertGreaterEqual(o["dur_s"], 0.0)
                self.assertGreaterEqual(o["recov_s"], 0.0)
                self.assertGreaterEqual(o["hold_s"], 0.0)
                self.assertFalse(o["exceed"] and o["below_rel"])

                if not ts_ok:
                    self.assertEqual(o["ts_ok"], 0)
                    self.assertEqual(o["dur_s"], 0.0)
                    self.assertEqual(o["exceed"], 0)
                    self.assertEqual(o["alarm"], 1 if prev_sm_state in (2, 3, 4) else 0)
                    self.assertEqual(o["state"], prev_sm_state)
                if o["enabled"] == 0 and o["ts_ok"] == 1:
                    self.assertEqual(o["state"], 0)
                    self.assertEqual(o["alarm"], 0)
                if o["ts_ok"] == 1 and o["enabled"] == 1 and o["ch_valid"] == 0:
                    self.assertIn(o["state"], (0, 4), "Missing data must never enter PENDING/ACTIVE/RECOVERING")
                    self.assertEqual(o["dur_s"], 0.0)
                    if o["state"] == 4:
                        self.assertIn(prev_sm_state, (2, 3, 4))
                        self.assertLessEqual(o["hold_s"], 3.0 + 1e-6)

                # Update external exceedance chain tracker (independent C1..C7 anchor semantics:
                # C1/invalid or non-ex breaks chain; C5 gap jump anchors new chain at jump target t; else extends chain)
                is_ex_obs = (enabled[i] and data_valid[i] and scores[i] is not None
                             and math.isfinite(scores[i]) and scores[i] > 10.0)
                if not ts_ok or not is_ex_obs:
                    ext_chain_start = None
                elif gap_jump:
                    ext_chain_start = t
                else:
                    ext_chain_start = t if ext_chain_start is None else ext_chain_start

                # Exact duration identity on every single row
                if o["exceed"] == 1 and o["ts_ok"] == 1:
                    self.assertIsNotNone(ext_chain_start)
                    self.assertAlmostEqual(o["dur_s"], round(t - ext_chain_start, 6), places=6)
                else:
                    self.assertEqual(o["dur_s"], 0.0)

                # KEY PROPERTY: transition from non-latched into ACTIVE ONLY possible with >=3.0s continuous valid ex chain
                if o["state"] == asm.ST_ACTIVE and prev_sm_state in (0, 1):
                    self.assertIsNotNone(ext_chain_start)
                    self.assertIsNotNone(t)
                    self.assertGreaterEqual(t - ext_chain_start, 3.0 - 1e-6)
                    self.assertGreaterEqual(o["dur_s"], 3.0 - 1e-6)
                if ext_chain_start is None or not ts_ok:
                    if prev_sm_state not in (2, 3, 4):
                        self.assertNotEqual(o["state"], asm.ST_ACTIVE)
                prev_sm_state = o["state"]

            # Build 3 independent random channels and test fusion + fault-boundary non-splitting
            ts3 = [float(i) for i in range(120)]
            named = {}
            for ch_name in ("c0", "c1", "c2"):
                s_list = []
                for i in range(120):
                    # deterministic structured pulses interspersed with random bursts
                    if (i // 7 + int(ch_name[1])) % 3 == 0 and i % 11 not in (4, 5):
                        s_list.append(18.0)
                    else:
                        s_list.append(rng.uniform(0.0, 5.0))
                named[ch_name] = s_list
            _, fus = _fuse_named(ts3, named)
            alm = [f["alarm"] for f in fus]
            eids = [f["event_id"] for f in fus]
            for i in range(120):
                self.assertEqual(1 if eids[i] > 0 else 0, alm[i])

            fa_a = [False] * 50 + [True] * 70
            fa_b = [False] * 65 + [True] * 55
            w3 = asm.compute_step_weights(ts3, 1.0, 1.5)
            rels = [f["rel_str"] for f in fus]
            cams = [f["ch_alarm_mask"] for f in fus]
            fms = [f["fusion_mode"] for f in fus]
            rts = [f["retrig"] for f in fus]
            ev_a = asm.slice_events(ts3, alm, eids, fms, cams, rels, rts, w3, fa_a)
            ev_b = asm.slice_events(ts3, alm, eids, fms, cams, rels, rts, w3, fa_b)
            seg_a = [(e["event_id"], e["start_index"], e["end_index"], e["start_t"], e["end_t"]) for e in ev_a]
            seg_b = [(e["event_id"], e["start_index"], e["end_index"], e["start_t"], e["end_t"]) for e in ev_b]
            self.assertEqual(seg_a, seg_b, "Event segmentation must NEVER depend on fault_active boundaries")

        # Pre-fault alarm carried into fault period must be classified false_alarm and NOT fake detection
        ts = [float(i) for i in range(10)]
        alm = [False] * 3 + [True] * 7
        eid = [0] * 3 + [1] * 7
        fa = [False] * 4 + [True] * 6  # alarm started at t=3 before fault at t=4
        m, evs = asm.compute_engineering_metrics(
            ts, fa, [True] * 10, alm, 4.0, "filter_clogging", 1.0,
            event_id_seq=eid, rel_strs=[""] * 10, ch_alarm_masks=[1 if a else 0 for a in alm],
        )
        self.assertEqual(len(evs), 1, "Alarm spanning fault boundary must remain a single event")
        self.assertTrue(evs[0]["crosses_fault_boundary"])
        self.assertEqual(evs[0]["onset_class"], "false_alarm")
        self.assertFalse(m["detected"], "Carried-over pre-fault alarm must NOT count as fault detection")
        self.assertTrue(m["pre_fault_alarm_masking"])
        self.assertEqual(m["event_mdr_pct"], 100.0)
        self.assertEqual(m["confirm_delay_s"], None)
        self.assertIsNotNone(m["any_alarm_first_delay_s"])

        # Invalid event_id patterns must raise ValueError
        w = [1.0] * 4
        for bad_eid, bad_alm in ([[0, 2, 2, 0], [0, 1, 1, 0]], [[0, 1, 0, 1], [0, 1, 1, 0]], [[1, 1, 1, 1], [1, 0, 1, 0]]):
            with self.assertRaises(ValueError):
                asm.slice_events([0.0, 1.0, 2.0, 3.0], bad_alm, bad_eid, [1] * 4, [1] * 4, [""] * 4, [0] * 4, w, [True] * 4)

    # ------------------------------------------------------------------
    # Independent audit fault-injection tests (isolated temp dirs)
    # ------------------------------------------------------------------
    def _run_audit_mutation(self, mutate, expected_category):
        with tempfile.TemporaryDirectory(prefix="r11r1_audit_fi_") as tmp:
            tmp_path = Path(tmp)
            for fn in ("results_summary.json", "pointwise_alarms_1hz.csv.gz", "alarm_events_1hz.csv", "results_per_seed.csv", "results_summary.csv"):
                shutil.copy2(CASE_DIR / fn, tmp_path / fn)
            mutate(tmp_path)
            rep = audit.audit_pointwise_evidence(tmp_path)
            self.assertTrue(rep["independentOfSimulator"])
            self.assertFalse(rep["ok"], f"Fault injection was NOT detected by independent audit! Expected category={expected_category}")
            self.assertGreater(rep["mismatchCount"], 0)
            self.assertGreater(
                rep["categoryCounts"].get(expected_category, 0), 0,
                f"Expected category {expected_category} to detect fault, got nonzero={ {k: v for k, v in rep['categoryCounts'].items() if v} }",
            )

    def test_fi_control_unmodified_copy_passes_audit(self):
        with tempfile.TemporaryDirectory(prefix="r11r1_audit_ctrl_") as tmp:
            tmp_path = Path(tmp)
            for fn in ("results_summary.json", "pointwise_alarms_1hz.csv.gz", "alarm_events_1hz.csv", "results_per_seed.csv", "results_summary.csv"):
                shutil.copy2(CASE_DIR / fn, tmp_path / fn)
            rep = audit.audit_pointwise_evidence(tmp_path)
            self.assertTrue(rep["ok"], f"Control unmodified copy failed audit: {rep['mismatches'][:5]}")
            self.assertTrue(all(rep["checksPerformed"].values()), f"checksPerformed contains False: {rep['checksPerformed']}")
            self.assertTrue(rep["checksPerformed"]["s6S10UncertainAttributionIndependentlyVerified"])
            self.assertTrue(rep["checksPerformed"]["independentS9FiveSeedSummaryComplete"])
            self.assertIsNotNone(rep["independentS9M4Summary"])
            self.assertEqual(rep["pointwiseRowsAudited"], 33000)
            self.assertEqual(rep["perSeedMethodChecks"], 220)
            self.assertEqual(rep["aggregatedMethodChecks"], 44)
            self.assertEqual(rep["mismatchCount"], 0)

    @staticmethod
    def _edit_pointwise_csv(tmp_path: Path, row_editor):
        gz_path = tmp_path / "pointwise_alarms_1hz.csv.gz"
        text = gzip.decompress(gz_path.read_bytes()).decode("utf-8")
        rows = list(csv.reader(io.StringIO(text)))
        header = rows[0]
        edited = [header]
        for idx, r in enumerate(rows[1:]):
            row_dict = dict(zip(header, r))
            new_r = row_editor(idx, row_dict, r)
            edited.append(new_r if new_r is not None else r)
        buf = io.StringIO(newline="")
        w = csv.writer(buf, lineterminator="\n")
        w.writerows(edited)
        gz_path.write_bytes(gzip.compress(buf.getvalue().encode("utf-8"), compresslevel=6, mtime=0))

    def test_fi_01_fused_alarm_flip_caught(self):
        def mut(tmp_path):
            with gzip.open(tmp_path / "pointwise_alarms_1hz.csv.gz", "rt", encoding="utf-8", newline="") as f:
                hdr = next(csv.reader(f))
            c_alm = hdr.index("m4_alarm")
            cnt = {"n": 0}
            def edit(idx, rd, r):
                if rd["scenario"] == "S9_model_mismatch_normal" and cnt["n"] < 6:
                    r[c_alm] = "1" if r[c_alm] == "0" else "0"
                    cnt["n"] += 1
                return r
            self._edit_pointwise_csv(tmp_path, edit)
        self._run_audit_mutation(mut, "fusion_output")

    def test_fi_02_event_id_manipulation_caught(self):
        def mut(tmp_path):
            with gzip.open(tmp_path / "pointwise_alarms_1hz.csv.gz", "rt", encoding="utf-8", newline="") as f:
                hdr = next(csv.reader(f))
            c_eid = hdr.index("m4_event_id")
            hit = {"done": False}
            def edit(idx, rd, r):
                if not hit["done"] and rd["scenario"] == "S9_model_mismatch_normal":
                    r[c_eid] = "42"  # forge non-existent / out-of-sequence event id
                    hit["done"] = True
                return r
            self._edit_pointwise_csv(tmp_path, edit)
        self._run_audit_mutation(mut, "fusion_output")

    def test_fi_03_channel_duration_fabrication_caught(self):
        def mut(tmp_path):
            with gzip.open(tmp_path / "pointwise_alarms_1hz.csv.gz", "rt", encoding="utf-8", newline="") as f:
                hdr = next(csv.reader(f))
            c_dur = hdr.index("m4_tb_dur")
            cnt = {"n": 0}
            def edit(idx, rd, r):
                if rd["scenario"] == "S9_model_mismatch_normal" and float(rd["m4_tb_dur"]) == 0.0 and cnt["n"] < 10:
                    r[c_dur] = "99.5"
                    cnt["n"] += 1
                return r
            self._edit_pointwise_csv(tmp_path, edit)
        self._run_audit_mutation(mut, "channel_duration")

    def test_fi_04_channel_state_fabrication_caught(self):
        def mut(tmp_path):
            with gzip.open(tmp_path / "pointwise_alarms_1hz.csv.gz", "rt", encoding="utf-8", newline="") as f:
                hdr = next(csv.reader(f))
            c_st = hdr.index("m4_tb_state")
            cnt = {"n": 0}
            def edit(idx, rd, r):
                if rd["scenario"] == "S9_model_mismatch_normal" and rd["m4_tb_state"] == "0" and cnt["n"] < 5:
                    r[c_st] = "2"  # claim IDLE channel is ACTIVE
                    cnt["n"] += 1
                return r
            self._edit_pointwise_csv(tmp_path, edit)
        self._run_audit_mutation(mut, "channel_state")

    def test_fi_05_raw_sensor_tamper_without_score_update_caught(self):
        def mut(tmp_path):
            with gzip.open(tmp_path / "pointwise_alarms_1hz.csv.gz", "rt", encoding="utf-8", newline="") as f:
                hdr = next(csv.reader(f))
            c_tb = hdr.index("bearing_temp")
            cnt = {"n": 0}
            def edit(idx, rd, r):
                if rd["scenario"] == "S6_sensor_drift_missing" and rd["bearing_temp"] != "" and cnt["n"] < 20:
                    r[c_tb] = repr(float(rd["bearing_temp"]) + 50.0)  # alter raw sensor, keep *_score columns untouched
                    cnt["n"] += 1
                return r
            self._edit_pointwise_csv(tmp_path, edit)
        self._run_audit_mutation(mut, "channel_score")

    def test_fi_06_event_csv_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "alarm_events_1hz.csv"
            with p.open("r", encoding="utf-8", newline="") as f:
                rows = list(csv.reader(f))
            hdr = rows[0]
            c_st = hdr.index("start_t")
            if len(rows) > 2 and rows[1][c_st] != "":
                rows[1][c_st] = str(float(rows[1][c_st]) + 7.0)
            else:
                rows[1][hdr.index("end_reason")] = "forged_release_reason"
            buf = io.StringIO(newline="")
            csv.writer(buf, lineterminator="\n").writerows(rows)
            p.write_bytes(buf.getvalue().encode("utf-8"))
        self._run_audit_mutation(mut, "event_evidence")

    def test_fi_07_json_event_list_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "results_summary.json"
            d = json.loads(p.read_text(encoding="utf-8"))
            for r in d["perSeedRuns1Hz"]:
                evs = r["events"][M4]
                if evs:
                    evs[0]["duration_s"] = round(float(evs[0]["duration_s"]) + 13.0, 3)
                    break
            p.write_bytes((json.dumps(d, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        self._run_audit_mutation(mut, "event_evidence")

    def test_fi_08_aggregate_s9_rate_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "results_summary.json"
            d = json.loads(p.read_text(encoding="utf-8"))
            for sc in d["scenariosAggregated"]:
                if sc["scenario"] == "S9_model_mismatch_normal":
                    sc["methods"][M4]["false_alarm_events_per_hour_mean"] += 1.5
            p.write_bytes((json.dumps(d, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        self._run_audit_mutation(mut, "aggregate_metrics")

    def test_fi_09_point_metric_delay_and_mdr_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "results_summary.json"
            d = json.loads(p.read_text(encoding="utf-8"))
            for r in d["perSeedRuns1Hz"]:
                if r["scenario"] == "S4_filter_clogging":
                    m = r["methods"][M4]
                    m["confirm_delay_s"] = round(m["confirm_delay_s"] - 1.0, 3)
                    m["point_mdr_pct"] = round(m["point_mdr_pct"] + 2.0, 2)
                    break
            p.write_bytes((json.dumps(d, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        self._run_audit_mutation(mut, "point_metrics")

    def test_fi_10_threshold_relaxation_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "results_summary.json"
            d = json.loads(p.read_text(encoding="utf-8"))
            # Simulate forbidden persistence relaxation (3.0s -> 1.0s)
            d["frozenThresholds1Hz"]["persist_duration_s"] = 1.0
            p.write_bytes((json.dumps(d, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        self._run_audit_mutation(mut, "config_integrity")

    def test_fi_11_summary_csv_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "results_summary.csv"
            with p.open("r", encoding="utf-8", newline="") as f:
                rows = list(csv.reader(f))
            hdr = rows[0]
            ci = hdr.index("fa_events_per_hr_mean")
            for r in rows[1:]:
                if r[0] == "S9_model_mismatch_normal" and r[3] == M4:
                    r[ci] = str(float(r[ci]) + 5.0)
            buf = io.StringIO(newline="")
            csv.writer(buf, lineterminator="\n").writerows(rows)
            p.write_bytes(buf.getvalue().encode("utf-8"))
        self._run_audit_mutation(mut, "summary_csv")

    def test_fi_12_uncertain_attribution_summary_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "results_summary.json"
            d = json.loads(p.read_text(encoding="utf-8"))
            for r in d["perSeedRuns1Hz"]:
                if r["scenario"] == "S10_real_bearing_overheat":
                    m = r["methods"][M4]
                    m["attribution_label"] = "thermal_anomaly"
                    m["attribution_exact_match"] = True
                    m["attribution_uncertain"] = False
            p.write_bytes((json.dumps(d, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        self._run_audit_mutation(mut, "point_metrics")

    def test_fi_13_pointwise_attribution_label_tamper_caught(self):
        def mut(tmp_path):
            with gzip.open(tmp_path / "pointwise_alarms_1hz.csv.gz", "rt", encoding="utf-8", newline="") as f:
                hdr = next(csv.reader(f))
            c_at = hdr.index("m4_attr")
            cnt = {"n": 0}
            def edit(idx, rd, r):
                if rd["scenario"] == "S4_filter_clogging" and rd["m4_attr"] == "filter_clogging" and cnt["n"] < 8:
                    r[c_at] = "flow_anomaly"
                    cnt["n"] += 1
                return r
            self._edit_pointwise_csv(tmp_path, edit)
        self._run_audit_mutation(mut, "attribution")

    def test_fi_14_seed_split_tamper_caught(self):
        def mut(tmp_path):
            p = tmp_path / "results_summary.json"
            d = json.loads(p.read_text(encoding="utf-8"))
            d["splits"]["testSeeds"] = [10001, 30002, 30003, 30004, 30005]  # test seed contamination
            p.write_bytes((json.dumps(d, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        self._run_audit_mutation(mut, "config_integrity")

    # ------------------------------------------------------------------
    # Governance, AST independence & frozen history
    # ------------------------------------------------------------------
    def test_ast_independent_audit_no_forbidden_imports(self):
        tree = ast.parse((CASE_DIR / "independent_metrics_audit.py").read_text(encoding="utf-8"))
        imported_modules = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported_modules.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported_modules.append(node.module)
        for mod in imported_modules:
            self.assertNotIn("simulate_lubrication_diagnosis", mod)
            self.assertNotIn("alarm_state_machine", mod)
            self.assertNotIn("test_alarm_persistence_r11_r1", mod)
            self.assertNotIn("state_machine_selfcheck", mod)

    def test_frozen_history_and_original_test_integrity(self):
        res = recompute.check_frozen_history_integrity(ROOT)
        self.assertTrue(res["ok"], f"Frozen history integrity failed: {res['mismatches']}")

        hist_case_recompute = json.loads((R11_DIR / "evidence" / "case-recompute.json").read_text(encoding="utf-8"))
        self.assertEqual(hist_case_recompute.get("phase"), "Content-R11-R")
        self.assertTrue(hist_case_recompute.get("ok"))

        new_case_recompute = json.loads((R11_R1_DIR / "evidence" / "case-recompute.json").read_text(encoding="utf-8"))
        self.assertEqual(new_case_recompute.get("phase"), "Content-R11-R1")
        self.assertTrue(new_case_recompute.get("ok"))

    def test_s9_five_seed_statistics_and_csv_consistency(self):
        ps_path = CASE_DIR / "results_per_seed.csv"
        with ps_path.open("r", encoding="utf-8", newline="") as f:
            rows = [r for r in csv.DictReader(f) if r["scenario"] == "S9_model_mismatch_normal" and r["method"] == M4]
        self.assertEqual(len(rows), 5)
        # Must cover all 5 independent test seeds (mapped via realization seed s*100+8)
        expected_real_ids = sorted(s * 100 + 8 for s in sim.TEST_SEEDS)
        self.assertEqual(sorted(int(r["seed"]) for r in rows), expected_real_ids)

        evh = sorted(float(r["false_alarm_events_per_hour"]) for r in rows)
        far = sorted(float(r["point_far_pct"]) for r in rows)
        agg_m4 = self.agg["S9_model_mismatch_normal"]["methods"][M4]
        self.assertAlmostEqual(agg_m4["false_alarm_events_per_hour_mean"], round(sum(evh) / 5.0, 2), places=9)
        self.assertAlmostEqual(agg_m4["false_alarm_events_per_hour_worst"], round(max(evh), 2), places=9)
        self.assertAlmostEqual(agg_m4["point_far_pct_mean"], round(sum(far) / 5.0, 2), places=9)
        self.assertAlmostEqual(agg_m4["point_far_pct_worst"], round(max(far), 2), places=9)
        self.assertEqual(agg_m4["false_alarm_events_per_hour_std"], agg_m4["false_alarm_events_per_hour_std"])
        # Full disclosure of all required statistics for engineering false alarm event rate & point FAR
        for key in (
            "false_alarm_events_per_hour_mean", "false_alarm_events_per_hour_std", "false_alarm_events_per_hour_worst",
            "point_far_pct_mean", "point_far_pct_std", "point_far_pct_worst",
        ):
            self.assertIn(key, agg_m4)
            self.assertIsInstance(agg_m4[key], float)

        # Independent audit summary JSON must itself be fully consistent (no null S9 summary, all checksPerformed True)
        audit_json = json.loads((R11_R1_DIR / "evidence" / "independent-metrics-audit.json").read_text(encoding="utf-8"))
        self.assertTrue(audit_json["ok"])
        self.assertTrue(all(audit_json["checksPerformed"].values()))
        s9i = audit_json["independentS9M4Summary"]
        self.assertIsNotNone(s9i)
        self.assertAlmostEqual(s9i["false_alarm_events_per_hour_mean"], agg_m4["false_alarm_events_per_hour_mean"], places=9)
        self.assertAlmostEqual(s9i["false_alarm_events_per_hour_std"], agg_m4["false_alarm_events_per_hour_std"], places=9)
        self.assertAlmostEqual(s9i["false_alarm_events_per_hour_worst"], agg_m4["false_alarm_events_per_hour_worst"], places=9)
        self.assertAlmostEqual(s9i["point_far_pct_mean"], agg_m4["point_far_pct_mean"], places=9)
        # Per-seed independent S9 values in TEST_SEEDS order must match pointwise CSV
        per_by_real = {int(r["seed"]): float(r["false_alarm_events_per_hour"]) for r in rows}
        self.assertEqual(
            s9i["false_alarm_events_per_hour_per_seed"],
            [per_by_real[s * 100 + 8] for s in sim.TEST_SEEDS],
        )

    def test_utf8_lf_and_evidence_row_counts(self):
        for fn in ("results_summary.json", "results_summary.csv", "results_per_seed.csv", "alarm_events_1hz.csv", "s7_timeseries_sample.csv",
                   "fig1_lubrication_comparison.svg", "fig2_sampling_tradeoff.svg", "fig3_false_alarm_boundary.svg"):
            b = (CASE_DIR / fn).read_bytes()
            self.assertNotIn(b"\r\n", b, f"{fn} contains CRLF line endings")
        gz_raw = (CASE_DIR / "pointwise_alarms_1hz.csv.gz").read_bytes()
        txt = gzip.decompress(gz_raw)
        self.assertNotIn(b"\r\n", txt)
        self.assertEqual(txt.decode("utf-8").count("\n"), 33001)  # header + 33,000 rows

        # Per-seed structural identities on all 220 method runs
        for r in self.summary["perSeedRuns1Hz"]:
            for m_name, _, _ in sim.METHODS:
                m = r["methods"][m_name]
                self.assertEqual(m["alarm_count"], m["release_count"] + m["open_at_end_count"])
                self.assertEqual(m["detected"], (m["confirm_delay_s"] is not None) if r["fault_type"] != "none" else m["detected"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
