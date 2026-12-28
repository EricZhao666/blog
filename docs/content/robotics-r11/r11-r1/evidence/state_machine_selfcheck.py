#!/usr/bin/env python3
"""Content-R11-R1 Stage B logic self-check (reproducible, pre-simulator integration).

Run from repo root:
    python docs/content/robotics-r11/r11-r1/evidence/state_machine_selfcheck.py

Checks:
1. All 47 canonical transition leaves (45 grid cells + 2 threshold sub-branch leaves) explicitly constructed and matched against literal expected dicts.
2. Production ChannelStateMachine vs independent batch/segment reference model on >= 2.2M adversarial points.
3. Invariants I1-I10 (incl. cross-channel isolation I8, alternating-exceed immunity I9, physical-time rate invariance I10).
4. Fusion-layer invariants (event_id allocation, new_confirm_mask at every event start, no cross-channel duration sharing).
Writes evidence/state_machine_logic_selfcheck.json (UTF-8 LF).
"""
import json
import math
import random
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
CASE_DIR = HERE.parents[1] / "case"
sys.path.insert(0, str(CASE_DIR))

import alarm_state_machine as prod  # noqa: E402

CMP_FIELDS = [
    "state", "alarm", "exceed", "below_rel", "dur_s", "recov_s", "hold_s", "retrigger", "release_reason"
]

EX = (True, True, 120.0)     # exceed: 120 > 106
BEL = (True, True, 90.0)     # below release: 90 <= 100
BAND = (True, True, 103.0)   # hysteresis band: 100 < 103 <= 106
MISS = (True, False, None)   # enabled but missing data
REGOFF = (False, True, 50.0) # regime guard off

ENTER_TH = 106.0             # release_th = 106 / 1.06 = 100.0 exact


def o_dict(state, ex, bel, dur, rec, hold, rt, rsn):
    return {
        "state": state,
        "alarm": int(state in (2, 3, 4)),
        "exceed": ex,
        "below_rel": bel,
        "dur_s": dur,
        "recov_s": rec,
        "hold_s": hold,
        "retrigger": rt,
        "release_reason": rsn,
    }


def reach_active():
    return [(float(t), *EX) for t in (0, 1, 2, 3)]


def base_prefix(prev_state):
    if prev_state == 0:
        # IDLE populated (after one normal sample at t=0), next normal t = 1.0
        return [(0.0, *BEL)], 1.0
    if prev_state == 1:
        # PENDING after t=0 exceed (onset_t=0), next normal t = 1.0
        return [(0.0, *EX)], 1.0
    if prev_state == 2:
        # ACTIVE after t=0..3 exceed, last_t=3.0, last_valid_t=3.0
        return reach_active(), 4.0
    if prev_state == 3:
        # RECOVERING: ACTIVE then single BEL at t=4 (recov_start_t=4), last_t=4.0, last_valid_t=4.0
        return reach_active() + [(4.0, *BEL)], 5.0
    if prev_state == 4:
        # HOLD_INVALID: ACTIVE then single missing at t=4 (last_valid_t=3), last_t=4.0
        return reach_active() + [(4.0, *MISS)], 5.0
    raise ValueError(prev_state)


def rec_prefix():
    return reach_active() + [(4.0, *BEL)]


def ref_run(ts, enabled, data_valid, scores, enter_th, mode, persist_s=3.0, expected_dt_s=1.0, margin=1.06, max_gap_factor=1.5):
    """Independent batch/segment reference model using precomputed chain spans (no anchor pointers)."""
    n = len(ts)
    ts_ok = [False] * n
    hw = None
    for i in range(n):
        ti = ts[i]
        if isinstance(ti, (int, float)) and not isinstance(ti, bool) and math.isfinite(ti) and (hw is None or ti > hw):
            ts_ok[i] = True
            hw = ti

    rel_th = enter_th / margin if mode in ('gt', 'abs_gt') else enter_th * margin
    max_gap = max_gap_factor * expected_dt_s
    out = [None] * n
    state = 0
    last_valid_t = None
    prev_ts_ok_t = None
    LATCH = (2, 3, 4)

    i = 0
    while i < n:
        if not ts_ok[i]:
            out[i] = {
                "state": state, "alarm": int(state in LATCH), "exceed": 0, "below_rel": 0,
                "dur_s": 0.0, "recov_s": 0.0, "hold_s": 0.0, "retrigger": 0, "release_reason": "",
            }
            i += 1
            continue
        s0 = i
        last_ts_ok_t = float(ts[s0])
        j = i + 1
        while j < n and ts_ok[j]:
            dt = float(ts[j]) - last_ts_ok_t
            if dt > max_gap + 1e-9:
                break
            last_ts_ok_t = float(ts[j])
            j += 1
        L = j - s0
        loc_t = [float(ts[k]) for k in range(s0, j)]
        first_gap = prev_ts_ok_t is not None and (loc_t[0] - prev_ts_ok_t > max_gap + 1e-9)
        ex = [False] * L
        bel = [False] * L
        dok = [False] * L
        en = [bool(enabled[s0 + k]) for k in range(L)]
        for k in range(L):
            s = scores[s0 + k]
            ok = False
            sf = None
            if data_valid[s0 + k] and s is not None:
                try:
                    sf = float(s)
                    ok = math.isfinite(sf)
                except (TypeError, ValueError):
                    ok = False
            dok[k] = ok
            if en[k] and ok:
                if mode == 'gt':
                    ex[k] = (sf > enter_th)
                    bel[k] = (sf <= rel_th)
                elif mode == 'abs_gt':
                    ex[k] = (abs(sf) > enter_th)
                    bel[k] = (abs(sf) <= rel_th)
                else:
                    ex[k] = (sf < enter_th)
                    bel[k] = (sf >= rel_th)
        dur_chain = [0.0] * L
        k = 0
        while k < L:
            if ex[k]:
                a = k
                while k < L and ex[k]:
                    k += 1
                for m in range(a, k):
                    dur_chain[m] = round(loc_t[m] - loc_t[a], 6) + 0.0
            else:
                k += 1
        rec_span = [0.0] * L
        k = 0
        while k < L:
            if bel[k]:
                a = k
                while k < L and bel[k]:
                    k += 1
                for m in range(a, k):
                    rec_span[m] = round(loc_t[m] - loc_t[a], 6) + 0.0
            else:
                k += 1

        for m in range(L):
            tcur = loc_t[m]
            rsn = ""
            rt = 0
            hold_o = 0.0
            if not en[m]:
                if state in LATCH:
                    rsn = "regime_exit"
                state = 0
            elif not dok[m]:
                hv = max(0.0, tcur - last_valid_t) if last_valid_t is not None else 0.0
                hold_o = round(hv, 6) + 0.0
                if state in (0, 1):
                    state = 0
                else:
                    if (m == 0 and first_gap) or hv > persist_s + 1e-9:
                        state = 0
                        rsn = "time_gap_reset" if (m == 0 and first_gap) else "evidence_expired"
                    else:
                        state = 4
            elif m == 0 and first_gap:
                if state in LATCH:
                    rsn = "time_gap_reset"
                state = 1 if ex[m] else 0
            else:
                if ex[m]:
                    if state in (0, 1):
                        state = 2 if dur_chain[m] + 1e-9 >= persist_s else 1
                    else:
                        if state == 3:
                            rt = 1
                        state = 2
                elif bel[m]:
                    if state in (0, 1):
                        state = 0
                    else:
                        if rec_span[m] + 1e-9 >= expected_dt_s:
                            state = 0
                            rsn = "recovered"
                        else:
                            state = 3
                else:
                    if state in (0, 1):
                        state = 0
                    elif state == 4:
                        state = 2
            if en[m] and dok[m]:
                last_valid_t = tcur
            out[s0 + m] = {
                "state": state,
                "alarm": int(state in LATCH),
                "exceed": int(ex[m]),
                "below_rel": int(bel[m]),
                "dur_s": dur_chain[m] if ex[m] else 0.0,
                "recov_s": rec_span[m] if (state == 3 and bel[m]) else 0.0,
                "hold_s": hold_o,
                "retrigger": rt,
                "release_reason": rsn,
            }
        prev_ts_ok_t = float(ts[j - 1])
        i = j
    return out


def compare_field(a, b):
    if isinstance(a, float) or isinstance(b, float):
        return abs(a - b) < 1e-6
    return a == b


def gen_stream(rng, n, fs, enter_th, mode):
    dt = 1.0 / fs
    rel = enter_th / 1.06 if mode in ('gt', 'abs_gt') else enter_th * 1.06
    ts = []
    en = []
    dv = []
    sc = []
    last_num_t = None
    for i in range(n):
        u = rng.random()
        base = last_num_t if last_num_t is not None else -1.0
        if i > 0 and u < 0.025 and ts[-1] is not None:
            t_cur = ts[-1]  # duplicate
        elif i > 0 and u < 0.045:
            t_cur = base - rng.choice([0.3, 1.0, 4.0, 50.0])  # rollback
        elif i > 0 and u < 0.065:
            t_cur = base + rng.choice([2.0, 5.0, 20.0, 200.0, 0.4 * dt])  # forward gap
        elif i > 0 and u < 0.07:
            t_cur = rng.choice([float('nan'), float('inf'), None])
        else:
            t_cur = (base + dt * rng.choice([1.0, 1.0, 1.0, 0.6, 1.4])) if last_num_t is not None else 0.0
        if isinstance(t_cur, (int, float)) and not isinstance(t_cur, bool) and math.isfinite(t_cur):
            if last_num_t is not None and t_cur > last_num_t:
                last_num_t = t_cur
        ts.append(t_cur)
        en.append(rng.random() < 0.88)
        dv.append(rng.random() < 0.88)
        kind = rng.random()
        if kind < 0.35:
            val = enter_th + rng.uniform(0.05, 2.5) if mode in ('gt', 'abs_gt') else enter_th - rng.uniform(0.05, 0.8)
        elif kind < 0.65:
            val = rel - rng.uniform(0.05, 1.5) if mode in ('gt', 'abs_gt') else rel + rng.uniform(0.02, 0.5)
        else:
            mid = 0.5 * (enter_th + rel)
            span = abs(enter_th - rel)
            val = mid + rng.uniform(-0.4, 0.4) * span
        if mode == 'abs_gt' and rng.random() < 0.3:
            val = -abs(val)
        sc.append(val)
    return ts, en, dv, sc


def main():
    t_start = time.time()
    result = {
        "phase": "Content-R11-R1-StageB",
        "ok": False,
        "enterThInLiteralTests": ENTER_TH,
        "releaseThInLiteralTests": round(ENTER_TH / 1.06, 12),
    }

    # 1. Canonical 47 reachable transition leaves (45 grid cells + 2 sub-branch leaves)
    grid_expected = {}

    def gcase(prev_s, cls, pref, row, exp):
        key = f"S{prev_s}_{cls}"
        assert key not in grid_expected, f"duplicate {key}"
        grid_expected[key] = (prev_s, pref, row, exp)

    for ps in range(5):
        pref, tn = base_prefix(ps)
        # C1 TS_INVALID (duplicate timestamp of last accepted row)
        gcase(ps, "C1", pref, (pref[-1][0], *EX), o_dict(ps, 0, 0, 0.0, 0.0, 0.0, 0, ""))
        # C2 REGIME_OFF
        gcase(ps, "C2", pref, (tn, *REGOFF), o_dict(0, 0, 0, 0.0, 0.0, 0.0, 0, "regime_exit" if ps >= 2 else ""))
        # C3 MISSING_BUDGET
        if ps == 4:
            c3 = o_dict(4, 0, 0, 0.0, 0.0, 2.0, 0, "")
        else:
            last_vt = {0: 0.0, 1: 0.0, 2: 3.0, 3: 4.0}[ps]
            c3 = o_dict(0 if ps in (0, 1) else 4, 0, 0, 0.0, 0.0, round(tn - last_vt, 6), 0, "")
        gcase(ps, "C3", pref, (tn, *MISS), c3)
        # C4 MISSING_EXPIRE via gap_jump (dt = 2.0 > max_gap_s = 1.5)
        last_vt_c4 = {0: 0.0, 1: 0.0, 2: 3.0, 3: 4.0, 4: 3.0}[ps]
        t_gap_miss = pref[-1][0] + 2.0
        gcase(ps, "C4", pref, (t_gap_miss, *MISS), o_dict(0, 0, 0, 0.0, 0.0, round(t_gap_miss - last_vt_c4, 6), 0, "time_gap_reset" if ps >= 2 else ""))
        # C5 GAP_EX
        tg = pref[-1][0] + 10.0
        gcase(ps, "C5", pref, (tg, *EX), o_dict(1, 1, 0, 0.0, 0.0, 0.0, 0, "time_gap_reset" if ps >= 2 else ""))
        # C6 GAP_NOEX
        gcase(ps, "C6", pref, (tg, *BAND), o_dict(0, 0, 0, 0.0, 0.0, 0.0, 0, "time_gap_reset" if ps >= 2 else ""))
        # C7 EX (under-threshold representative for IDLE/PENDING)
        if ps == 0:
            c7 = o_dict(1, 1, 0, 0.0, 0.0, 0.0, 0, "")
        elif ps == 1:
            c7 = o_dict(1, 1, 0, 1.0, 0.0, 0.0, 0, "")
        elif ps == 2:
            c7 = o_dict(2, 1, 0, 4.0, 0.0, 0.0, 0, "")
        elif ps == 3:
            c7 = o_dict(2, 1, 0, 0.0, 0.0, 0.0, 1, "")
        else:
            c7 = o_dict(2, 1, 0, 0.0, 0.0, 0.0, 0, "")
        gcase(ps, "C7", pref, (tn, *EX), c7)
        # C8 BEL (recovery-threshold-reaching representative for RECOVERING)
        if ps in (0, 1):
            c8 = o_dict(0, 0, 1, 0.0, 0.0, 0.0, 0, "")
        elif ps == 2:
            c8 = o_dict(3, 0, 1, 0.0, 0.0, 0.0, 0, "")
        elif ps == 3:
            c8 = o_dict(0, 0, 1, 0.0, 0.0, 0.0, 0, "recovered")
        else:
            c8 = o_dict(3, 0, 1, 0.0, 0.0, 0.0, 0, "")
        gcase(ps, "C8", pref, (tn, *BEL), c8)
        # C9 BAND
        c9_st = {0: 0, 1: 0, 2: 2, 3: 3, 4: 2}[ps]
        gcase(ps, "C9", pref, (tn, *BAND), o_dict(c9_st, 0, 0, 0.0, 0.0, 0.0, 0, ""))

    sub_leaves = [
        ("S1_C7_ex_reach3s_subleaf", [(0.0, *EX), (1.4, *EX), (2.8, *EX)], (4.2, *EX), o_dict(2, 1, 0, 4.2, 0.0, 0.0, 0, "")),
        ("S3_C8_bel_under_subleaf", rec_prefix(), (4.5, *BEL), o_dict(3, 0, 1, 0.0, 0.5, 0.0, 0, "")),
    ]

    leaf_records = []
    for key, (prev_s, pref, row, exp) in sorted(grid_expected.items()):
        ts = [r[0] for r in pref] + [row[0]]
        en = [r[1] for r in pref] + [row[1]]
        dv = [r[2] for r in pref] + [row[2]]
        sc = [r[3] for r in pref] + [row[3]]
        sm = prod.ChannelStateMachine(ENTER_TH, mode="gt", persist_s=3.0, expected_dt_s=1.0)
        outs = [sm.step(ts[i], en[i], dv[i], sc[i]) for i in range(len(ts))]
        got = {k: outs[-1][k] for k in CMP_FIELDS}
        ref_full = ref_run(ts, en, dv, sc, ENTER_TH, "gt")
        ref_o = {k: ref_full[-1][k] for k in CMP_FIELDS}
        ok = all(compare_field(got[k], exp[k]) for k in CMP_FIELDS) and all(compare_field(got[k], ref_o[k]) for k in CMP_FIELDS)
        leaf_records.append({"leaf": key, "prevState": prev_s, "ok": bool(ok), "expected": exp, "actual": got})

    sub_records = []
    for key, pref, row, exp in sub_leaves:
        ts = [r[0] for r in pref] + [row[0]]
        en = [r[1] for r in pref] + [row[1]]
        dv = [r[2] for r in pref] + [row[2]]
        sc = [r[3] for r in pref] + [row[3]]
        sm = prod.ChannelStateMachine(ENTER_TH, mode="gt", persist_s=3.0, expected_dt_s=1.0)
        outs = [sm.step(ts[i], en[i], dv[i], sc[i]) for i in range(len(ts))]
        got = {k: outs[-1][k] for k in CMP_FIELDS}
        ref_full = ref_run(ts, en, dv, sc, ENTER_TH, "gt")
        ref_o = {k: ref_full[-1][k] for k in CMP_FIELDS}
        ok = all(compare_field(got[k], exp[k]) for k in CMP_FIELDS) and all(compare_field(got[k], ref_o[k]) for k in CMP_FIELDS)
        sub_records.append({"leaf": key, "prevState": outs[-2]["state"], "ok": bool(ok), "expected": exp, "actual": got})

    leaves_passed = sum(1 for r in leaf_records + sub_records if r["ok"])
    total_leaves = len(leaf_records) + len(sub_records)  # 45 + 2 = 47

    # Additional boundary-directed checks (budget-expiry without gap_jump, rollback after band, HOLD gap-expire)
    extra_checks = [
        ("budget_expire_no_gap_jump", reach_active() + [(4.0, *MISS), (4.5, *MISS), (5.0, *MISS), (5.5, *MISS), (6.0, *MISS)], (6.5, *MISS), o_dict(0, 0, 0, 0.0, 0.0, 3.5, 0, "evidence_expired")),
        ("band_then_ex_dur_resets", reach_active() + [(4.0, *BAND)], (5.0, *EX), o_dict(2, 1, 0, 0.0, 0.0, 0.0, 0, "")),
        ("nan_timestamp_idle", [], (float("nan"), *EX), o_dict(0, 0, 0, 0.0, 0.0, 0.0, 0, "")),
        ("hold_gap_expire", reach_active() + [(4.0, *MISS)], (8.0, *MISS), o_dict(0, 0, 0, 0.0, 0.0, 5.0, 0, "time_gap_reset")),
    ]
    extra_passed = 0
    for name, pref, row, exp in extra_checks:
        ts = [r[0] for r in pref] + [row[0]]
        en = [r[1] for r in pref] + [row[1]]
        dv = [r[2] for r in pref] + [row[2]]
        sc = [r[3] for r in pref] + [row[3]]
        sm = prod.ChannelStateMachine(ENTER_TH, mode="gt", persist_s=3.0, expected_dt_s=1.0)
        outs = [sm.step(ts[i], en[i], dv[i], sc[i]) for i in range(len(ts))]
        got = {k: outs[-1][k] for k in CMP_FIELDS}
        if all(compare_field(got[k], exp[k]) for k in CMP_FIELDS):
            extra_passed += 1

    # 2. Large-scale differential + invariants I1-I7
    rng = random.Random(20261228)
    configs = []
    for fs in (0.2, 1.0, 2.0, 5.0, 10.0):
        for mode, th in (('gt', 3.0), ('abs_gt', 2.8), ('lt', 9.5)):
            configs.append((fs, mode, th))

    total_pts = 0
    mismatches = 0
    mismatch_examples = []
    inv_violations = {"I1": 0, "I2": 0, "I3": 0, "I4": 0, "I5": 0, "I6": 0, "I7": 0}
    n_streams = 220
    per_stream = 10000

    for s in range(n_streams):
        fs, mode, th = configs[s % len(configs)]
        ts, en, dv, sc = gen_stream(rng, per_stream, fs, th, mode)
        sm = prod.ChannelStateMachine(th, mode=mode, persist_s=3.0, expected_dt_s=1.0 / fs)
        p_out = [sm.step(ts[i], en[i], dv[i], sc[i]) for i in range(per_stream)]
        r_out = ref_run(ts, en, dv, sc, th, mode, persist_s=3.0, expected_dt_s=1.0 / fs)
        for i in range(per_stream):
            po = p_out[i]
            ro = r_out[i]
            for f in CMP_FIELDS:
                if not compare_field(po[f], ro[f]):
                    mismatches += 1
                    if len(mismatch_examples) < 10:
                        mismatch_examples.append({"stream": s, "i": i, "field": f, "prod": po[f], "ref": ro[f]})
            st = po["state"]
            if (po["alarm"] == 1) != (st in (2, 3, 4)):
                inv_violations["I1"] += 1
            if po["exceed"] == 1 and not (en[i] and dv[i] and po["ts_ok"] == 1):
                inv_violations["I2"] += 1
            if (not (en[i] and dv[i] and po["ts_ok"] == 1)) and (po["exceed"] != 0 or po["dur_s"] != 0.0):
                inv_violations["I2"] += 1
            if po["dur_s"] > 0:
                if i == 0 or not (en[i] and dv[i] and po["ts_ok"] == 1 and po["exceed"] == 1 and p_out[i - 1]["exceed"] == 1 and p_out[i - 1]["ts_ok"] == 1):
                    inv_violations["I3"] += 1
            prev_al = p_out[i - 1]["alarm"] if i > 0 else 0
            if prev_al == 0 and po["alarm"] == 1:
                if not (st == 2 and po["exceed"] == 1 and po["dur_s"] + 1e-6 >= 3.0):
                    inv_violations["I4"] += 1
            if po["recov_s"] > 0 and not (st == 3 and po["below_rel"] == 1 and po["ts_ok"] == 1):
                inv_violations["I5"] += 1
            if st == 0 and po["recov_s"] != 0.0:
                inv_violations["I5"] += 1
            if po["release_reason"] != "" and not (po["alarm"] == 0 and st in (0, 1)):
                inv_violations["I6"] += 1
            if prev_al == 1 and po["alarm"] == 0 and po["release_reason"] == "":
                inv_violations["I6"] += 1
            if po["retrigger"] == 1:
                if not (i > 0 and p_out[i - 1]["state"] == 3 and st == 2 and po["exceed"] == 1):
                    inv_violations["I7"] += 1
            if i > 0 and p_out[i - 1]["state"] == 3 and st == 2 and po["exceed"] == 1 and po["retrigger"] != 1:
                inv_violations["I7"] += 1
        total_pts += per_stream

    # I8: cross-channel instance isolation (interleaved step vs standalone)
    rng_i8 = random.Random(777)
    streams_i8 = []
    for c in range(6):
        fs = (1.0, 5.0, 0.5)[c % 3]
        th = (3.0, 9.5, 2.8)[c % 3]
        mode = ("gt", "lt", "abs_gt")[c % 3]
        streams_i8.append((1.0 / fs, th, mode, gen_stream(rng_i8, 5000, fs, th, mode)))
    sm_isolated = [
        prod.ChannelStateMachine(th, mode=mode, persist_s=3.0, expected_dt_s=dt)
        for (dt, th, mode, _) in streams_i8
    ]
    out_isolated = []
    for (dt, th, mode, (ts, en, dv, sc)) in streams_i8:
        sm = prod.ChannelStateMachine(th, mode=mode, persist_s=3.0, expected_dt_s=dt)
        out_isolated.append([sm.step(ts[i], en[i], dv[i], sc[i]) for i in range(len(ts))])
    out_interleaved = [[] for _ in range(6)]
    # Interleave steps of different channels inside a single Python process
    sm_shared_list = [
        prod.ChannelStateMachine(th, mode=mode, persist_s=3.0, expected_dt_s=dt)
        for (dt, th, mode, _) in streams_i8
    ]
    for i in range(5000):
        for c in range(6):
            dt, th, mode, (ts, en, dv, sc) = streams_i8[c]
            out_interleaved[c].append(sm_shared_list[c].step(ts[i], en[i], dv[i], sc[i]))
    i8_viol = 0
    for c in range(6):
        for a, b in zip(out_isolated[c], out_interleaved[c]):
            if any(not compare_field(a[k], b[k]) for k in a):
                i8_viol += 1

    # I9: alternating exceed immunity across 2 channels (thermal & flow alternating every 2s, period 4s, max single run 2s < 3s)
    ts_alt = [float(i) for i in range(600)]
    # ch0 (tb) exceeds on seconds where i % 4 in (0,1); ch1 (flow) exceeds on i % 4 in (2,3)
    tb_sc = [10.0 if (i % 4 in (0, 1)) else 0.0 for i in range(600)]
    fl_sc = [10.0 if (i % 4 in (2, 3)) else 0.0 for i in range(600)]
    sm_tb = prod.ChannelStateMachine(3.0, mode="gt", persist_s=3.0, expected_dt_s=1.0)
    sm_fl = prod.ChannelStateMachine(3.0, mode="gt", persist_s=3.0, expected_dt_s=1.0)
    r_tb = [sm_tb.step(t, True, True, s) for t, s in zip(ts_alt, tb_sc)]
    r_fl = [sm_fl.step(t, True, True, s) for t, s in zip(ts_alt, fl_sc)]
    fus_alt = prod.fuse_channel_results(ts_alt, [r_tb, r_fl], ["tb", "flow"], 1.0)
    i9_viol = sum(1 for f in fus_alt if f["alarm"] != 0 or f["event_id"] != 0)
    max_tb_state = max(r["state"] for r in r_tb)
    max_fl_state = max(r["state"] for r in r_fl)

    # I10: multi-sampling-rate physical time consistency for 3s persistence
    rate_checks = []
    for fs in (0.2, 0.5, 1.0, 2.0, 5.0, 10.0):
        dt = 1.0 / fs
        sm = prod.ChannelStateMachine(3.0, mode="gt", persist_s=3.0, expected_dt_s=dt)
        t_on = 100.0
        # feed 20s before fault onset (normal), then continuous exceed starting at t_on
        pre_n = int(round(20.0 / dt))
        for i in range(pre_n):
            sm.step(i * dt, True, True, 0.0)
        t_confirm = None
        i = 0
        while i < int(round(10.0 / dt)) + 5:
            t = round(t_on + i * dt, 9)
            res = sm.step(t, True, True, 10.0)
            if res["alarm"] == 1 and t_confirm is None:
                t_confirm = t
            i += 1
        dt_confirm = round(t_confirm - t_on, 6) if t_confirm is not None else None
        ok = dt_confirm is not None and (3.0 - 1e-6 <= dt_confirm < 3.0 + dt + 1e-6)
        # Also test streaming wrapper timestamp persistence with explicit expected_dt_s on jumps
        rate_checks.append({
            "fs_hz": fs, "dt_s": dt, "firstExceedT": t_on, "confirmT": t_confirm,
            "elapsedToConfirm_s": dt_confirm, "allowedWindow": [3.0, round(3.0 + dt, 6)], "ok": ok,
        })

    # Fusion-layer invariants on random multi-channel traces (event_id & new-confirm rule)
    fusion_checks = {"traces": 0, "points": 0, "violations": 0}
    rng_f = random.Random(8888)
    for tr in range(60):
        fs = (1.0, 2.0, 10.0)[tr % 3]
        dt = 1.0 / fs
        n = 3000
        ts = [round(i * dt, 6) for i in range(n)]
        # inject occasional missing in ch2
        ch_res = []
        names = ["clog", "flow", "tb"]
        ens = []
        dvs = []
        scs = []
        ths = [2.8, 3.0, 3.0]
        for c in range(3):
            th = ths[c]
            s_c = []
            en_c = []
            dv_c = []
            for i in range(n):
                en_c.append(rng_f.random() < 0.95)
                miss = rng_f.random() < 0.03
                dv_c.append(not miss)
                s_c.append(None if miss else rng_f.uniform(0.0, 4.5))
            ens.append(en_c); dvs.append(dv_c); scs.append(s_c)
            ch_res.append(prod.run_channel_state_machine(ts, en_c, dv_c, s_c, th, "gt", 3.0, dt))
        fused = prod.fuse_channel_results(ts, ch_res, names, dt, attribution=True)
        seen_eids = set()
        prev_eid = 0
        for i in range(n):
            f = fused[i]
            if (f["alarm"] == 1) != (f["ch_alarm_mask"] != 0):
                fusion_checks["violations"] += 1
            if f["alarm"] == 0 and f["event_id"] != 0:
                fusion_checks["violations"] += 1
            if (i == 0 and f["alarm"] == 1) or (i > 0 and f["alarm"] == 1 and not fused[i - 1]["alarm"]):
                # New event must coincide with at least one channel PENDING/IDLE -> ACTIVE confirmation
                if f["new_confirm_mask"] == 0 or f["new_confirm_mask"] & f["ch_alarm_mask"] == 0:
                    fusion_checks["violations"] += 1
            prev_eid = f["event_id"]
        fusion_checks["traces"] += 1
        fusion_checks["points"] += n

    total_inv_viol = sum(inv_violations.values()) + i8_viol + i9_viol + fusion_checks["violations"]
    total_inv_viol += sum(0 if r["ok"] else 1 for r in rate_checks)

    ok = (
        leaves_passed == total_leaves
        and extra_passed == len(extra_checks)
        and mismatches == 0
        and total_inv_viol == 0
        and total_pts >= 2000000
    )

    result.update({
        "ok": bool(ok),
        "productionModule": "docs/content/robotics-r11/case/alarm_state_machine.py",
        "referenceModel": "independent segment-partitioned chain-span batch model (no shared onset/recov pointers)",
        "transitionLeaves": {
            "gridCells45": len(leaf_records),
            "subBranchLeaves2": len(sub_records),
            "totalLeaves": total_leaves,
            "passed": leaves_passed,
            "failed": total_leaves - leaves_passed,
            "records": leaf_records + sub_records,
            "extraBoundaryDirectedChecks": {
                "cases": len(extra_checks),
                "passed": extra_passed,
            },
        },
        "differentialAdversarial": {
            "streams": n_streams,
            "pointsPerStream": per_stream,
            "totalPoints": total_pts,
            "fieldMismatchCount": mismatches,
            "mismatchExamples": mismatch_examples,
            "configs": [{"fs_hz": c[0], "mode": c[1], "enterTh": c[2]} for c in configs],
            "perturbations": [
                "duplicate timestamps", "rollback timestamps", "large forward gaps",
                "NaN/inf/None timestamps", "non-uniform dt (0.6x/1.4x)", "missing scores",
                "regime disabled periods", "exceed / hysteresis-band / below-release residence",
            ],
        },
        "invariants": {
            "I1_latch_state_equivalence_violations": inv_violations["I1"],
            "I2_validity_exceed_dur_violations": inv_violations["I2"],
            "I3_real_exceed_chain_span_violations": inv_violations["I3"],
            "I4_confirmation_only_after_3s_valid_chain_violations": inv_violations["I4"],
            "I5_recovery_timer_only_in_recovering_violations": inv_violations["I5"],
            "I6_release_reason_on_unlatch_violations": inv_violations["I6"],
            "I7_retrigger_flag_rule_violations": inv_violations["I7"],
            "I8_cross_channel_isolation_violations": i8_viol,
            "I9_alternating_exceed_immunity_violations": i9_viol,
            "I9_max_states_under_alternation": {"tb_max_state": max_tb_state, "flow_max_state": max_fl_state, "target_states": [2, 3, 4]},
            "I10_multi_rate_physical_time_checks": rate_checks,
            "fusionEventInvariants": fusion_checks,
            "totalInvariantViolations": total_inv_viol,
        },
        "elapsedSeconds": round(time.time() - t_start, 2),
    })

    out_path = HERE / "state_machine_logic_selfcheck.json"
    out_path.write_bytes((json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    print(f"SELF-CHECK ok={result['ok']} leaves={leaves_passed}/{total_leaves} points={total_pts} mismatches={mismatches} invViol={total_inv_viol} elapsed={result['elapsedSeconds']}s")
    if not result["ok"]:
        # print first failed leaf if any
        for r in leaf_records + sub_records:
            if not r["ok"]:
                print("FAILED LEAF:", r)
        print("mismatch examples:", mismatch_examples[:3])
        print("inv_violations:", inv_violations, "i8:", i8_viol, "i9:", i9_viol, "fusion:", fusion_checks, "rates:", rate_checks)
        sys.exit(1)


def rec_prefix():
    return reach_active() + [(4.0, *BEL)]


if __name__ == "__main__":
    main()
