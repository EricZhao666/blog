#!/usr/bin/env python3
"""Content-R8 reproducible synthetic equipment-health case.

Pure standard-library Python. All data are SYNTHETIC simulations generated
from fixed seeds; nothing here is a real factory or public-dataset experiment.

The script compares four pipelines on a multi-condition simulated machine:
  A. fixed raw-vibration threshold (keeps the simplest baseline);
  B. health index without operating-condition compensation;
  C. health index with condition compensation;
  D. condition compensation + data-quality/sensor-bias rejection +
     transient-anomaly handling + state-space degradation/RUL prediction.

Authoritative outputs:
  docs/content/robotics-r8/case/r8_phm_results.json
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import statistics

FEATURES = ("rms", "env", "kurt", "order", "temp")
WEIGHTS = (0.25, 0.25, 0.15, 0.20, 0.15)
SEEDS = (11, 22, 33, 44, 55)
T_MONITOR = 200
T_FAILURE = 230
ALPHA_SLOW = 0.25
FAULT_LABEL_D = 0.25
HI_EVAL_MIN_D = 0.10
SUDDEN_ANOMALY_LEN = 5
EVENT_TYPES = ("degradation", "sudden_anomaly", "degradation_with_anomaly")


def mean(values):
    return sum(values) / len(values) if values else 0.0


def std(values):
    if len(values) < 2:
        return 0.0
    m = mean(values)
    return math.sqrt(sum((v - m) ** 2 for v in values) / (len(values) - 1))


def percentile(values, p):
    if not values:
        return 0.0
    data = sorted(values)
    k = (len(data) - 1) * p / 100.0
    lo = int(math.floor(k))
    hi = int(math.ceil(k))
    if lo == hi:
        return data[lo]
    return data[lo] + (data[hi] - data[lo]) * (k - lo)


def clip(value, lo, hi):
    return lo if value < lo else hi if value > hi else value


def solve_linear(a, b):
    n = len(b)
    m = [list(a[i]) + [b[i]] for i in range(n)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(m[r][col]))
        m[col], m[pivot] = m[pivot], m[col]
        if abs(m[col][col]) < 1e-12:
            raise ValueError("singular matrix")
        for r in range(col + 1, n):
            factor = m[r][col] / m[col][col]
            for c in range(col, n + 1):
                m[r][c] -= factor * m[col][c]
    x = [0.0] * n
    for r in range(n - 1, -1, -1):
        acc = m[r][n] - sum(m[r][c] * x[c] for c in range(r + 1, n))
        x[r] = acc / m[r][r]
    return x


def fit_ols(x_rows, y):
    p = len(x_rows[0])
    xtx = [[0.0] * p for _ in range(p)]
    xty = [0.0] * p
    for row, target in zip(x_rows, y):
        for i in range(p):
            xty[i] += row[i] * target
            for j in range(p):
                xtx[i][j] += row[i] * row[j]
    return solve_linear(xtx, xty)


def sigmoid_spike(t, start, duration):
    return 1.0 if start <= t < start + duration else 0.0


def classify_cycle(d_value, degradation_active, sudden_anomaly_active,
                   fault_threshold=FAULT_LABEL_D, hi_eval_threshold=HI_EVAL_MIN_D):
    """Classify one synthetic cycle into mutually documented label concepts.

    degradation_onset is active while the degradation process is in effect
    (t >= t0 and before any confirmed repair reset).  detectable_degradation
    requires the synthetic degradation state to reach FAULT_LABEL_D.  The HI
    evaluation mask uses the independent HI_EVAL_MIN_D threshold and is never
    mixed with the fault-label threshold.
    """
    onset = bool(degradation_active)
    detectable = bool(degradation_active and d_value >= fault_threshold)
    anomaly = bool(sudden_anomaly_active)
    return {
        "degradation_onset": onset,
        "detectable_degradation": detectable,
        "sudden_anomaly": anomaly,
        "fault_label": detectable or anomaly,
        "hi_eval_eligible": bool(degradation_active and d_value >= hi_eval_threshold),
    }


def generate_device(rng, mode="monitor", faulty=True):
    """Generate one synthetic machine trajectory.

    mode='monitor': includes repair resets for part of the fleet (T=200).
    mode='failure': run-to-failure trajectory, no planned repair (T=230).
    """
    t_len = T_FAILURE if mode == "failure" else T_MONITOR
    p1, p2, p3, p4, p5 = [rng.uniform(0, 2 * math.pi) for _ in range(5)]
    t0 = rng.uniform(35, 90) if faulty else 10 ** 9
    life = rng.uniform(85, 115)
    repair_at = None
    if mode == "monitor" and faulty and rng.random() < 0.55:
        repair_at = int(min(t_len - 20, math.ceil(t0 + life * (0.72 ** (1 / 1.55))) + rng.randint(0, 4)))

    anomaly_start = None
    anomaly_len = 0
    if faulty and rng.random() < 0.35:
        anomaly_start = rng.randint(25, t_len - 18)
        anomaly_len = SUDDEN_ANOMALY_LEN

    rms_bias_start = None
    temp_bias_start = None
    if faulty:
        if rng.random() < 0.32:
            rms_bias_start = rng.randint(15, t_len - 16)
        if rng.random() < 0.32:
            temp_bias_start = rng.randint(15, t_len - 16)
    dropout_start = None
    if faulty and rng.random() < 0.25:
        dropout_start = rng.randint(15, t_len - 10)

    rows = []
    true_d = []
    repair_flags = []
    degradation_onset_label = []
    detectable_label = []
    sudden_label = []
    hi_eval_label = []
    fault_label = []
    rms_bias_label = []
    temp_bias_label = []
    sensor_bias_label = []
    missing_all_label = []
    dval = 0.0
    for t in range(t_len):
        speed = 1000.0 + 300.0 * math.sin(2 * math.pi * t / 50.0 + p1) + 150.0 * math.sin(2 * math.pi * t / 17.0 + p2)
        speed = clip(speed, 800.0, 1800.0)
        load = 50.0 + 18.0 * math.sin(2 * math.pi * t / 37.0 + p3) + 7.0 * math.sin(2 * math.pi * t / 11.0 + p4)
        load = clip(load, 20.0, 85.0)
        ambient = 22.0 + 6.0 * math.sin(2 * math.pi * t / 90.0 + p5)

        if faulty:
            if repair_at is not None and t >= repair_at:
                dval = 0.02 + min(0.02, 0.0002 * (t - repair_at))
            elif t >= t0:
                dval = min(1.15, ((t - t0) / life) ** 1.55)
            else:
                dval = 0.0
        else:
            dval = 0.0

        anomaly_active = bool(
            anomaly_start is not None and anomaly_start <= t < anomaly_start + anomaly_len
        )
        an_spike = sigmoid_spike(t, anomaly_start, anomaly_len) if anomaly_start is not None else 0.0
        rms = 0.9 + 0.0008 * speed + 0.006 * load + 0.8 * (dval ** 1.3) + rng.gauss(0, 0.12)
        env = 0.25 + 0.00025 * speed + 0.003 * load + 0.9 * (dval ** 1.1) + rng.gauss(0, 0.10)
        kurt = 3.0 + 0.2 * math.sin(speed / 700.0) + 2.8 * (dval ** 1.5) + rng.gauss(0, 0.25)
        order = 0.2 + 0.00035 * speed + 0.002 * load + 0.65 * (dval ** 1.2) + rng.gauss(0, 0.08)
        temp = ambient + 0.16 * load + 5.0 * dval + rng.gauss(0, 0.6)

        if an_spike:
            kurt += 3.6
            env += 1.25
            order += 0.85
        rms_bias_active = bool(rms_bias_start is not None and rms_bias_start <= t < rms_bias_start + 10)
        temp_bias_active = bool(temp_bias_start is not None and temp_bias_start <= t < temp_bias_start + 10)
        if rms_bias_active:
            rms += 0.62
        if temp_bias_active:
            temp += 6.5
        row = {
            "speed": speed,
            "load": load,
            "ambient": ambient,
            "rms": max(0.0, rms),
            "env": max(0.0, env),
            "kurt": kurt,
            "order": max(0.0, order),
            "temp": temp,
        }
        # Missing values: a short contiguous dropout plus isolated gaps.
        mask_all = dropout_start is not None and dropout_start <= t < dropout_start + 6
        for name in FEATURES:
            if mask_all or rng.random() < 0.015:
                row[name] = None

        is_repair = repair_at is not None and t == repair_at
        # Repair reset clears the old degradation process: onset and
        # detectable-degradation labels are false at and after repair_at.
        degradation_active = bool(
            faulty and t >= t0 and (repair_at is None or t < repair_at)
        )
        labels_t = classify_cycle(
            dval if degradation_active else 0.0,
            degradation_active,
            anomaly_active,
        )
        rows.append(row)
        true_d.append(min(1.0, dval))
        repair_flags.append(is_repair)
        degradation_onset_label.append(labels_t["degradation_onset"])
        detectable_label.append(labels_t["detectable_degradation"])
        sudden_label.append(labels_t["sudden_anomaly"])
        hi_eval_label.append(labels_t["hi_eval_eligible"])
        fault_label.append(labels_t["fault_label"])
        rms_bias_label.append(rms_bias_active)
        temp_bias_label.append(temp_bias_active)
        sensor_bias_label.append(rms_bias_active or temp_bias_active)
        missing_all_label.append(all(row[name] is None for name in FEATURES))

    t_fail = None
    if faulty and mode == "failure":
        for t, dv in enumerate(true_d):
            if dv >= 1.0:
                t_fail = t
                break
        if t_fail is None:
            t_fail = t_len - 1
    fault_start = None
    for t, f in enumerate(fault_label):
        if f:
            fault_start = t
            break
    return {
        "rows": rows,
        "true_d": true_d,
        "repair_flags": repair_flags,
        "degradation_onset": degradation_onset_label,
        "detectable_degradation": detectable_label,
        "sudden_anomaly": sudden_label,
        "hi_eval_eligible": hi_eval_label,
        "fault_label": fault_label,
        "rms_bias_label": rms_bias_label,
        "temp_bias_label": temp_bias_label,
        "sensor_bias_label": sensor_bias_label,
        "missing_all_label": missing_all_label,
        "t_fail": t_fail,
        "fault_start": fault_start,
        "t0": t0 if faulty and t0 < t_len else None,
        "repair_at": repair_at,
        "rms_bias_start": rms_bias_start,
        "temp_bias_start": temp_bias_start,
        "anomaly_start": anomaly_start,
        "anomaly_len": anomaly_len,
        "dropout_start": dropout_start,
    }


class BaselineModel:
    def __init__(self):
        self.raw_mean = {}
        self.raw_std = {}
        self.ols = {}
        self.res_std = {}

    def fit(self, devices):
        values = {name: [] for name in FEATURES}
        x_rows = []
        ys = {name: [] for name in FEATURES}
        for dev in devices:
            for row in dev["rows"]:
                if any(row[name] is None for name in FEATURES):
                    continue
                x = [1.0, row["speed"], row["load"], row["ambient"]]
                x_rows.append(x)
                for name in FEATURES:
                    values[name].append(row[name])
                    ys[name].append(row[name])
        for name in FEATURES:
            self.raw_mean[name] = mean(values[name])
            self.raw_std[name] = std(values[name]) or 1.0
            beta = fit_ols(x_rows, ys[name])
            self.ols[name] = beta
            residuals = []
            for row, y in zip([r for d in devices for r in d["rows"]
                               if all(r[n] is not None for n in FEATURES)], ys[name]):
                x = [1.0, row["speed"], row["load"], row["ambient"]]
                pred = sum(b * v for b, v in zip(beta, x))
                residuals.append(y - pred)
            self.res_std[name] = std(residuals) or 1.0

    def row_z(self, row, name):
        beta = self.ols[name]
        pred = beta[0] + beta[1] * row["speed"] + beta[2] * row["load"] + beta[3] * row["ambient"]
        return (row[name] - pred) / self.res_std[name]

    def raw_z(self, row, name):
        return (row[name] - self.raw_mean[name]) / self.raw_std[name]


def score_series(device, model):
    """Compute scores for B, C and D pipelines on one trajectory."""
    rows = device["rows"]
    out = {k: [] for k in ("a_rms", "b_score", "c_score", "d_score", "d_slow", "d_jump", "d_invalid", "d_missing")}
    last_raw = {name: None for name in FEATURES}
    last_z = {name: 0.0 for name in FEATURES}
    bias_hold = {name: 0 for name in FEATURES}
    slow = 0.0
    for idx, row in enumerate(rows):
        if device["repair_flags"][idx]:
            slow = 0.0
            last_z = {name: 0.0 for name in FEATURES}
            last_raw = {name: None for name in FEATURES}
        # A: raw rms (carry last observation when missing)
        if row["rms"] is not None:
            last_raw["rms"] = row["rms"]
        out["a_rms"].append(last_raw["rms"] if last_raw["rms"] is not None else 0.0)

        # B: condition-uncompensated standardized raw features
        b_terms = []
        for name, w in zip(FEATURES, WEIGHTS):
            if row[name] is not None:
                last_raw[name] = row[name]
            if last_raw[name] is None:
                b_terms.append(0.0)
            else:
                z = (last_raw[name] - model.raw_mean[name]) / model.raw_std[name]
                b_terms.append(w * clip(z, -6.0, 6.0))
        out["b_score"].append(sum(b_terms))

        # Residual z per feature with carry-forward for missing values.
        z_now = {}
        known = {}
        for name in FEATURES:
            if row[name] is not None:
                z = model.row_z(row, name)
                z_now[name] = z
                known[name] = True
            else:
                z_now[name] = last_z[name]
                known[name] = False

        # C: condition-compensated score (still sensitive to sensor bias).
        c_score = sum(w * clip(z_now[n], -6.0, 6.0) for n, w in zip(FEATURES, WEIGHTS))
        out["c_score"].append(c_score)

        # Sudden multi-feature jump detector (relative to previous cycle).
        raw_deltas = {n: z_now[n] - last_z[n] for n in ("env", "kurt", "order")}
        jump_count = sum(1 for v in raw_deltas.values() if v > 3.0)
        jump = bool(jump_count >= 2 and (raw_deltas["kurt"] + raw_deltas["env"] + raw_deltas["order"]) > 10.0)

        # D: data-quality / single-channel bias rejection before fusion.
        invalid = False
        for ch in ("rms", "temp"):
            if bias_hold[ch] > 0:
                bias_hold[ch] -= 1
        if not jump:
            for ch in ("rms", "temp"):
                if known.get(ch) and (z_now[ch] > 4.0 or z_now[ch] - last_z[ch] > 3.2):
                    # Single-channel step or level shift with no multi-feature jump.
                    bias_hold[ch] = 10
        for ch in ("rms", "temp"):
            if bias_hold[ch] > 0:
                z_now[ch] = last_z[ch]
                invalid = True
        all_missing = all(not known[n] for n in FEATURES)

        # D: smoothed degradation score; anomaly cycles are held out of the
        # slow degradation state, while bias-invalid channels use last valid z.
        if all_missing:
            raw_d = slow
        else:
            raw_d = sum(w * clip(z_now[n], -2.0, 8.0) for n, w in zip(FEATURES, WEIGHTS))
        if jump:
            slow = slow  # hold slow state; transient anomaly reported separately
        else:
            slow = (1 - ALPHA_SLOW) * slow + ALPHA_SLOW * raw_d
        out["d_score"].append(raw_d)
        out["d_slow"].append(slow)
        out["d_jump"].append(1.0 if jump else 0.0)
        out["d_invalid"].append(1.0 if invalid else 0.0)
        out["d_missing"].append(1.0 if all_missing else 0.0)

        for name in FEATURES:
            if known[name]:
                last_z[name] = z_now[name]
    return out


def calibrate(seed):
    rng = random.Random(10000 + seed)
    healthy = [generate_device(random.Random(20000 + seed * 100 + i), mode="monitor", faulty=False)
               for i in range(16)]
    model = BaselineModel()
    model.fit(healthy)
    scores = [score_series(dev, model) for dev in healthy]
    def two_step_threshold(streams, pct):
        vals = []
        for seq in streams:
            for i in range(1, len(seq)):
                vals.append(min(seq[i - 1], seq[i]))
        return percentile(vals, pct)

    a_thr = two_step_threshold([s["a_rms"] for s in scores], 98.5)
    b_thr = two_step_threshold([s["b_score"] for s in scores], 98.5)
    c_thr = two_step_threshold([s["c_score"] for s in scores], 98.5)
    d_thr = two_step_threshold([s["d_slow"] for s in scores], 98.5)

    # Failure calibration devices define the scale reference S_ref (score at failure).
    fail_cal = [generate_device(random.Random(30000 + seed * 100 + i), mode="failure", faulty=True)
                for i in range(6)]
    fscores = [score_series(dev, model) for dev in fail_cal]
    refs = {}
    for key in ("b_score", "c_score", "d_slow"):
        vals = []
        for dev, s in zip(fail_cal, fscores):
            tf = dev["t_fail"] or len(s[key])
            vals.extend(s[key][max(0, tf - 3):tf])
        refs[key] = percentile(vals, 50) if vals else 1.0
    # Population slope prior for the state-space RUL model (synthetic units/cycle).
    slopes = []
    for dev, s in zip(fail_cal, fscores):
        t_fail = dev["t_fail"]
        onset = dev["t0"] or 0.0
        life = max(20.0, t_fail - onset)
        slopes.append(1.0 / life)
    slope_mean = mean(slopes)
    slope_var = max(2e-5, (std(slopes) or 0.002) ** 2 * 4.0)
    return {
        "model": model,
        "a_thr": a_thr,
        "b_thr": b_thr,
        "c_thr": c_thr,
        "d_thr": d_thr,
        "refs": refs,
        "slope_mean": slope_mean,
        "slope_var": slope_var,
    }


def alarms_for_scores(scores, cal):
    """Return boolean alarm streams for A, B, C and D."""
    n = len(scores["a_rms"])
    out = {k: [False] * n for k in ("A", "B", "C", "D")}
    for method, key, thr in (
            ("A", "a_rms", cal["a_thr"]),
            ("B", "b_score", cal["b_thr"]),
            ("C", "c_score", cal["c_thr"])):
        run = 0
        for i, v in enumerate(scores[key]):
            run = run + 1 if v > thr else 0
            out[method][i] = run >= 2
    run = 0
    for i in range(n):
        slow = scores["d_slow"][i] > cal["d_thr"]
        run = run + 1 if slow else 0
        jump = scores["d_jump"][i] > 0.5
        out["D"][i] = bool(run >= 2 or jump)
    return out


def point_confusion(device, alarms):
    """Cycle-level confusion matrix against the union fault_label."""
    labels = device["fault_label"]
    tp = fp = tn = fn = 0
    for a, y in zip(alarms, labels):
        if y and a:
            tp += 1
        elif y and not a:
            fn += 1
        elif (not y) and a:
            fp += 1
        else:
            tn += 1
    return {"tp": tp, "fp": fp, "tn": tn, "fn": fn}


def alarm_episode_ranges(alarms):
    """Maximal contiguous alarm=True runs as half-open-free [start, end] ranges."""
    ranges = []
    active = False
    start = None
    for i, a in enumerate(alarms):
        if a and not active:
            start = i
            active = True
        elif not a and active:
            ranges.append({"start": start, "end": i - 1})
            active = False
    if active:
        ranges.append({"start": start, "end": len(alarms) - 1})
    return ranges


def alarm_episodes(alarms):
    return [ep["start"] for ep in alarm_episode_ranges(alarms)]


def segment_fault_events(device):
    """Segment contiguous union fault_label cycles into disjoint events.

    Attribution policy for overlapping mechanisms: any contiguous fault_label
    segment containing both detectable_degradation and sudden_anomaly cycles is
    a single event with event_type='degradation_with_anomaly'.  It is counted
    once, not as two separate events.  Segments containing only one mechanism
    are typed 'degradation' or 'sudden_anomaly'.
    """
    labels = device["fault_label"]
    n = len(labels)
    events = []
    t = 0
    while t < n:
        if not labels[t]:
            t += 1
            continue
        start = t
        while t + 1 < n and labels[t + 1]:
            t += 1
        end = t
        deg_cycles = sum(1 for i in range(start, end + 1) if device["detectable_degradation"][i])
        anom_cycles = sum(1 for i in range(start, end + 1) if device["sudden_anomaly"][i])
        if deg_cycles and anom_cycles:
            event_type = "degradation_with_anomaly"
        elif deg_cycles:
            event_type = "degradation"
        else:
            event_type = "sudden_anomaly"
        events.append({
            "event_type": event_type,
            "start": start,
            "end": end,
            "duration": end - start + 1,
            "degradation_cycles": deg_cycles,
            "sudden_anomaly_cycles": anom_cycles,
        })
        t += 1
    return events


def match_events_to_alarms(events, alarms):
    """Match alarm cycles to disjoint fault events inside [start, end].

    Only cycles inside an event's own valid window [start, end] can match that
    event.  The first alarm=True cycle in the window is the detection time and
    detection_delay = first_detection_time - start (always >= 0).  Alarms that
    occur after an event ends never count for that event.  An alarm run that
    already started before the event and remains active inside the window is
    matched at the first cycle of the window (delay 0); its pre-event cycles
    remain point-level false positives and the run is not counted as a new
    unmatched episode.  A run entirely outside every event is an unmatched
    alarm episode.  Undetected events keep detected=False,
    first_detection_time=None and detection_delay=None (never silently dropped).
    """
    episodes = alarm_episode_ranges(alarms)
    matched = []
    for ev in events:
        first = None
        for t in range(ev["start"], ev["end"] + 1):
            if alarms[t]:
                first = t
                break
        rec = dict(ev)
        if first is not None:
            rec.update({
                "detected": True,
                "first_detection_time": first,
                "detection_delay": first - ev["start"],
            })
        else:
            rec.update({
                "detected": False,
                "first_detection_time": None,
                "detection_delay": None,
            })
        matched.append(rec)
    matched_episodes = 0
    for ep in episodes:
        if any(not (ep["end"] < ev["start"] or ep["start"] > ev["end"]) for ev in events):
            matched_episodes += 1
    summary = {
        "alarmEpisodes": len(episodes),
        "matchedAlarmEpisodes": matched_episodes,
        "unmatchedAlarmEpisodes": len(episodes) - matched_episodes,
    }
    return matched, summary


def summarize_event_results(events):
    """Aggregate event-level metrics from per-event detection records."""
    def block(rows):
        total = len(rows)
        detected_rows = [e for e in rows if e["detected"]]
        missed_rows = [e for e in rows if not e["detected"]]
        det = len(detected_rows)
        delays = [e["detection_delay"] for e in detected_rows]
        return {
            "total": total,
            "detected": det,
            "missed": total - det,
            "episodeDetectionRate": (det / total) if total else None,
            "conditionalDetectionDelayMean": mean(delays) if delays else None,
            "conditionalDetectionDelayMedian": statistics.median(delays) if delays else None,
            "conditionalDetectionDelayMin": min(delays) if delays else None,
            "conditionalDetectionDelayMax": max(delays) if delays else None,
            "conditionalDetectionDelaySum": sum(delays),
            "detectedEventDurationMean": (
                mean([e["duration"] for e in detected_rows]) if detected_rows else None
            ),
            "missedEventDurationMean": (
                mean([e["duration"] for e in missed_rows]) if missed_rows else None
            ),
        }
    overall = block(events)
    by_type = {}
    for etype in EVENT_TYPES:
        subset = [e for e in events if e["event_type"] == etype]
        by_type[etype] = block(subset)
    return {
        "eventTotal": overall["total"],
        "eventDetected": overall["detected"],
        "eventMissed": overall["missed"],
        "episodeDetectionRate": overall["episodeDetectionRate"],
        "conditionalDetectionDelayMean": overall["conditionalDetectionDelayMean"],
        "conditionalDetectionDelayMedian": overall["conditionalDetectionDelayMedian"],
        "conditionalDetectionDelayMin": overall["conditionalDetectionDelayMin"],
        "conditionalDetectionDelayMax": overall["conditionalDetectionDelayMax"],
        "conditionalDetectionDelaySum": overall["conditionalDetectionDelaySum"],
        "detectedEventDurationMean": overall["detectedEventDurationMean"],
        "missedEventDurationMean": overall["missedEventDurationMean"],
        "eventByType": by_type,
    }


def bias_alarm_metrics(device, alarms):
    """Alarm counts inside sensor-bias windows, separated from fault overlap.

    Only valid no-fault cycles (inside a bias window, fault_label=False and
    not an all-channel missing cycle) are eligible to be called bias-window
    false alarms.  Bias cycles overlapping a labelled fault are reported in
    separate overlap counters and never double-counted as false positives.
    """
    bias = device.get("sensor_bias_label") or [False] * len(alarms)
    missing = device.get("missing_all_label") or [False] * len(alarms)
    window_cycles = 0
    valid_no_fault = 0
    false_cycles = 0
    overlap_cycles = 0
    overlap_alarm_cycles = 0
    missing_excluded = 0
    for t, in_bias in enumerate(bias):
        if not in_bias:
            continue
        window_cycles += 1
        if device["fault_label"][t]:
            overlap_cycles += 1
            if alarms[t]:
                overlap_alarm_cycles += 1
        elif missing[t]:
            missing_excluded += 1
        else:
            valid_no_fault += 1
            if alarms[t]:
                false_cycles += 1
    return {
        "sensorBiasWindowCycles": window_cycles,
        "sensorBiasFaultOverlapCycles": overlap_cycles,
        "sensorBiasFaultOverlapAlarmCycles": overlap_alarm_cycles,
        "sensorBiasMissingExcludedCycles": missing_excluded,
        "sensorBiasValidNoFaultCycles": valid_no_fault,
        "sensorBiasFalseCycles": false_cycles,
    }


def hi_from_score(score, ref):
    return clip(100.0 * (1.0 - score / (ref or 1.0)), 0.0, 100.0)


def rankdata(values):
    order = sorted(range(len(values)), key=lambda i: values[i])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg = (i + j) / 2.0 + 1.0
        for k in range(i, j + 1):
            ranks[order[k]] = avg
        i = j + 1
    return ranks


def spearman(x, y):
    rx, ry = rankdata(x), rankdata(y)
    mx, my = mean(rx), mean(ry)
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    den = math.sqrt(sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry))
    return abs(num / den) if den > 1e-12 else 0.0


def hi_metrics(device, scores, cal):
    t_fail = device["t_fail"]
    true_d = device["true_d"][:t_fail]
    res = {}
    for method, key in (("B", "b_score"), ("C", "c_score"), ("D", "d_slow")):
        hi = [hi_from_score(v, cal["refs"][key]) for v in scores[key][:t_fail]]
        ds = [clip(100.0 * (1.0 - v / (cal["refs"][key] or 1.0)), 0.0, 100.0) for v in scores[key][:t_fail]]
        # Monotonicity is evaluated on the significant-degradation segment,
        # using the dedicated HI evaluation threshold (not the fault-label D).
        idxs = [i for i, d in enumerate(true_d) if d >= HI_EVAL_MIN_D and i < len(hi)]
        mono = 0.0
        if len(idxs) >= 3:
            diffs = [hi[i + 1] - hi[i] for i in range(idxs[0], idxs[-1])]
            nz = [d for d in diffs if abs(d) > 1e-9]
            mono = (sum(1 for d in nz if d <= 0) / len(nz)) if nz else 0.0
        trend = spearman(list(range(len(hi))), hi)
        pred_d = [clip(1.0 - h / 100.0, 0.0, 1.0) for h in hi]
        track_err = math.sqrt(mean([(pd - td) ** 2 for pd, td in zip(pred_d, true_d)]))
        res[method] = {"monotonicity": mono, "trendability": trend, "trackingRmse": track_err}
    return res


def kalman_rul_trace(device, scores, cal, obs_limit=None):
    """2-state Kalman filter on degradation proxy z = slow_score / S_ref.

    State: x_t = x_{t-1} + b_{t-1} + w, b_t = b_{t-1} + v.
    Observation: y_t = x_t + e. Missing or transient-jump cycles skip update.
    """
    n = len(device["rows"]) if obs_limit is None else obs_limit
    ref = cal["refs"]["d_slow"] or 1.0
    b0 = cal["slope_mean"]
    # State [x, b], covariance P; small diffusion keeps long-horizon uncertainty.
    x = 0.0
    b = b0
    pxx, pxb, pbb = 0.05, 0.0, cal["slope_var"]
    q_x = 3.0e-5
    q_b = 4.0e-7
    r_obs = 8.0e-4
    trace = []
    for t in range(n):
        if device["repair_flags"][t]:
            x, b = 0.0, b0
            pxx, pxb, pbb = 0.05, 0.0, cal["slope_var"]
        # Predict
        x = x + b
        pxb = pxb + pbb
        pxx = pxx + 2.0 * (pxb - pbb) + pbb + q_x
        pbb = pbb + q_b
        y = clip(scores["d_slow"][t] / ref, 0.0, 1.4)
        skip = scores["d_jump"][t] > 0.5 or scores["d_missing"][t] > 0.5
        if not skip:
            s = pxx + r_obs
            kx = pxx / s
            kb = pxb / s
            err = y - x
            x += kx * err
            b += kb * err
            npxx = (1.0 - kx) * pxx
            npxb = (1.0 - kx) * pxb
            npbb = pbb - kb * pxb
            pxx, pxb, pbb = npxx, npxb, npbb
        trace.append((x, b, pxx, pxb, pbb))
    return trace


def inverse_gaussian_sample(mu, lam, rng):
    if mu <= 0 or lam <= 0:
        return mu
    v = rng.gauss(0.0, 1.0)
    y = v * v
    x = mu + (mu * mu * y) / (2.0 * lam) - (mu / (2.0 * lam)) * math.sqrt(
        4.0 * mu * lam * y + mu * mu * y * y)
    u = rng.random()
    return x if u <= mu / (mu + x) else (mu * mu) / x


def rul_samples_from_state(state, b0, rng, n_samples=80, cap=120.0, q=2.5e-3):
    x, b, pxx, pxb, pbb = state
    # Cholesky of 2x2 covariance.
    l11 = math.sqrt(max(pxx, 1e-12))
    l21 = pxb / l11
    l22 = math.sqrt(max(pbb - l21 * l21, 1e-12))
    vals = []
    for _ in range(n_samples):
        z1, z2 = rng.gauss(0, 1), rng.gauss(0, 1)
        xd = x + l11 * z1
        bd = b + l21 * z1 + l22 * z2
        gap = 1.0 - xd
        if gap <= 0:
            vals.append(0.0)
        elif bd <= 1e-5:
            vals.append(cap)
        else:
            mu = gap / bd
            # Diffusion contribution: IG shape = gap^2 / q.
            sample = inverse_gaussian_sample(mu, max(1e-6, gap * gap / q), rng)
            vals.append(clip(sample, 0.0, cap))
    vals.sort()
    return vals


def rul_metrics_for_rul(devices, cal, seed):
    rng = random.Random(90000 + seed)
    lin_errors, lin_cover, ss_errors, ss_cover, ss_width = [], [], [], [], []
    per_device = []
    for dev_idx, dev in enumerate(devices):
        scores = score_series(dev, cal["model"])
        t_fail = dev["t_fail"]
        trace = kalman_rul_trace(dev, scores, cal, obs_limit=t_fail)
        ref = cal["refs"]["d_slow"] or 1.0
        zvals = [clip(scores["d_slow"][t] / ref, 0.0, 1.4) for t in range(t_fail)]
        # Checkpoints where true RUL in [8, 80], spaced 5 cycles.
        checkpoints = [t for t in range(0, t_fail) if 10 <= (t_fail - t) <= 60 and (t % 5 == 0)]
        for t in checkpoints:
            true_rul = t_fail - t
            # Simple linear extrapolation baseline on last 20 observations.
            win = zvals[max(0, t - 19):t + 1]
            xs = list(range(len(win)))
            mx, my = mean(xs), mean(win)
            den = sum((x - mx) ** 2 for x in xs) or 1.0
            slope = sum((x - mx) * (y - my) for x, y in zip(xs, win)) / den
            intercept = my - slope * mx
            pred_now = intercept + slope * (len(win) - 1)
            if slope > 1e-5:
                rul_lin = clip((1.0 - pred_now) / slope, 0.0, 120.0)
            else:
                rul_lin = 120.0
            lin_errors.append(rul_lin - true_rul)
            # State-space + first-passage interval.
            samples = rul_samples_from_state(trace[t], cal["slope_mean"], rng, n_samples=80)
            pred_rul = statistics.median(samples)
            lo, hi = percentile(samples, 5), percentile(samples, 95)
            ss_errors.append(pred_rul - true_rul)
            ss_cover.append(1.0 if lo <= true_rul <= hi else 0.0)
            ss_width.append(hi - lo)
        per_device.append({"device": dev_idx, "checkpoints": len(checkpoints)})
    def rmse(errs):
        return math.sqrt(mean([e * e for e in errs])) if errs else 0.0
    return {
        "linear": {"mae": mean([abs(e) for e in lin_errors]), "rmse": rmse(lin_errors), "n": len(lin_errors)},
        "stateSpace": {"mae": mean([abs(e) for e in ss_errors]), "rmse": rmse(ss_errors),
                       "intervalCoverage90": mean(ss_cover), "intervalWidthMean": mean(ss_width),
                       "n": len(ss_errors)},
        "_perDevice": per_device,
    }


def maintenance_cost(devices, cal, seed):
    """Synthetic decision cost over run-to-failure devices (one decision path each).

    Costs (synthetic cost units): inspection 40, planned PM 100, early/too-early
    replacement 150, emergency PM 220, unplanned failure 1200.
    A/B/C replace at first threshold alarm. D inspects isolated transient jumps,
    ignores single-channel sensor bias, and uses the predicted RUL to time PM.
    """
    results = {}
    for method in ("A", "B", "C", "D"):
        total = 0.0
        outcomes = {"inspection": 0, "planned": 0, "early": 0, "emergency": 0, "failure": 0}
        for dev in devices:
            scores = score_series(dev, cal["model"])
            alarms = alarms_for_scores(scores, cal)[method]
            t_fail = dev["t_fail"]
            if method != "D":
                trigger = None
                for t in range(t_fail):
                    if alarms[t]:
                        trigger = t
                        break
                if trigger is None:
                    total += 1200.0
                    outcomes["failure"] += 1
                else:
                    rul = t_fail - trigger
                    if rul >= 70:
                        total += 150.0
                        outcomes["early"] += 1
                    elif rul >= 8:
                        total += 100.0
                        outcomes["planned"] += 1
                    else:
                        total += 220.0
                        outcomes["emergency"] += 1
            else:
                trace = kalman_rul_trace(dev, scores, cal, obs_limit=t_fail)
                decided = False
                inspected = set()
                episodes = alarm_episodes(alarms)
                for t in range(t_fail):
                    if not alarms[t]:
                        continue
                    slow_alarm = scores["d_slow"][t] > cal["d_thr"]
                    jump_only = scores["d_jump"][t] > 0.5 and not slow_alarm
                    if jump_only:
                        ep = max([e for e in episodes if e <= t], default=None)
                        if ep is not None and ep not in inspected:
                            inspected.add(ep)
                            total += 40.0
                            outcomes["inspection"] += 1
                        continue
                    if slow_alarm:
                        x, b, _, _, _ = trace[t]
                        est_rul = (1.0 - x) / b if b > 1e-5 else 120.0
                        if est_rul <= 40.0:
                            rul = t_fail - t
                            if rul >= 70:
                                total += 150.0
                                outcomes["early"] += 1
                            elif rul >= 8:
                                total += 100.0
                                outcomes["planned"] += 1
                            else:
                                total += 220.0
                                outcomes["emergency"] += 1
                            decided = True
                            break
                if not decided:
                    total += 1200.0
                    outcomes["failure"] += 1
        results[method] = {"totalCost": total, "avgCostPerDevice": total / len(devices), "outcomes": outcomes}
    return results


def run_seed(seed):
    cal = calibrate(seed)
    rng = random.Random(40000 + seed)
    test_devices = [generate_device(random.Random(50000 + seed * 100 + i), mode="monitor", faulty=True)
                    for i in range(16)]
    fail_devices = [generate_device(random.Random(60000 + seed * 100 + i), mode="failure", faulty=True)
                    for i in range(12)]

    # Detection metrics on monitor trajectories: point-level confusion and
    # event-level detection are kept separate.
    agg = {
        m: {
            "tp": 0, "fp": 0, "tn": 0, "fn": 0,
            "event_results": [],
            "alarmEpisodes": 0, "matchedAlarmEpisodes": 0, "unmatchedAlarmEpisodes": 0,
            "sensorBiasWindowCycles": 0, "sensorBiasFaultOverlapCycles": 0,
            "sensorBiasFaultOverlapAlarmCycles": 0, "sensorBiasMissingExcludedCycles": 0,
            "sensorBiasValidNoFaultCycles": 0, "bias_false": 0,
        } for m in "ABCD"
    }
    post_repair_clear = {m: [] for m in "ABCD"}
    event_catalogue = []
    for dev_idx, dev in enumerate(test_devices):
        scores = score_series(dev, cal["model"])
        alarms = alarms_for_scores(scores, cal)
        base_events = segment_fault_events(dev)
        method_events = {}
        for method in "ABCD":
            matched_events, alarm_summary = match_events_to_alarms(base_events, alarms[method])
            method_events[method] = matched_events
            cm = point_confusion(dev, alarms[method])
            for k in ("tp", "fp", "tn", "fn"):
                agg[method][k] += cm[k]
            agg[method]["event_results"].extend(matched_events)
            agg[method]["alarmEpisodes"] += alarm_summary["alarmEpisodes"]
            agg[method]["matchedAlarmEpisodes"] += alarm_summary["matchedAlarmEpisodes"]
            agg[method]["unmatchedAlarmEpisodes"] += alarm_summary["unmatchedAlarmEpisodes"]
            bm = bias_alarm_metrics(dev, alarms[method])
            for k in ("sensorBiasWindowCycles", "sensorBiasFaultOverlapCycles",
                      "sensorBiasFaultOverlapAlarmCycles", "sensorBiasMissingExcludedCycles",
                      "sensorBiasValidNoFaultCycles", "sensorBiasFalseCycles"):
                if k == "sensorBiasFalseCycles":
                    agg[method]["bias_false"] += bm[k]
                else:
                    agg[method][k] += bm[k]
            # Recovery: cycles from repair until alarm clears if active at repair.
            ra = dev["repair_at"]
            if ra is not None and alarms[method][ra]:
                clear = len(alarms[method]) - ra
                for t in range(ra, len(alarms[method])):
                    if not alarms[method][t]:
                        clear = t - ra
                        break
                post_repair_clear[method].append(clear)
        for idx, ev in enumerate(base_events):
            rec = {"device": dev_idx}
            rec.update(ev)
            rec["detection_by_method"] = {}
            for method in "ABCD":
                ev_m = method_events[method][idx]
                rec["detection_by_method"][method] = {
                    "detected": ev_m["detected"],
                    "first_detection_time": ev_m["first_detection_time"],
                    "detection_delay": ev_m["detection_delay"],
                }
            event_catalogue.append(rec)

    detection = {}
    for method in "ABCD":
        d = agg[method]
        prec = d["tp"] / (d["tp"] + d["fp"]) if (d["tp"] + d["fp"]) else 0.0
        rec = d["tp"] / (d["tp"] + d["fn"]) if (d["tp"] + d["fn"]) else 0.0
        f1 = 2 * prec * rec / (prec + rec) if (prec + rec) else 0.0
        ev = summarize_event_results(d["event_results"])
        detection[method] = {
            "tp": d["tp"],
            "fp": d["fp"],
            "tn": d["tn"],
            "fn": d["fn"],
            "fpr": d["fp"] / (d["fp"] + d["tn"]) if (d["fp"] + d["tn"]) else 0.0,
            "fnr": d["fn"] / (d["fn"] + d["tp"]) if (d["fn"] + d["tp"]) else 0.0,
            "precision": prec,
            "recall": rec,
            "f1": f1,
            "alarmEpisodes": d["alarmEpisodes"],
            "matchedAlarmEpisodes": d["matchedAlarmEpisodes"],
            "unmatchedAlarmEpisodes": d["unmatchedAlarmEpisodes"],
            "sensorBiasWindowCycles": d["sensorBiasWindowCycles"],
            "sensorBiasFaultOverlapCycles": d["sensorBiasFaultOverlapCycles"],
            "sensorBiasFaultOverlapAlarmCycles": d["sensorBiasFaultOverlapAlarmCycles"],
            "sensorBiasMissingExcludedCycles": d["sensorBiasMissingExcludedCycles"],
            "sensorBiasValidNoFaultCycles": d["sensorBiasValidNoFaultCycles"],
            "sensorBiasFalseCycles": d["bias_false"],
            "sensorBiasNoFaultAlarmCycles": d["bias_false"],
            "postRepairClearMean": mean(post_repair_clear[method]),
            "postRepairEvents": len(post_repair_clear[method]),
        }
        detection[method].update(ev)

    # HI quality on run-to-failure test devices.
    hi_collect = {m: {"monotonicity": [], "trendability": [], "trackingRmse": []} for m in "BCD"}
    for dev in fail_devices:
        scores = score_series(dev, cal["model"])
        hm = hi_metrics(dev, scores, cal)
        for m in "BCD":
            for k in hm[m]:
                hi_collect[m][k].append(hm[m][k])
    hi_quality = {m: {k: mean(v) for k, v in hi_collect[m].items()} for m in "BCD"}

    rul = rul_metrics_for_rul(fail_devices, cal, seed)
    maintenance = maintenance_cost(fail_devices, cal, seed)
    return {
        "seed": seed,
        "calibration": {
            "aThr": cal["a_thr"], "bThr": cal["b_thr"], "cThr": cal["c_thr"], "dThr": cal["d_thr"],
            "refs": cal["refs"], "slopeMean": cal["slope_mean"], "slopeVar": cal["slope_var"],
        },
        "detection": detection,
        "faultEvents": event_catalogue,
        "hi": hi_quality,
        "rul": {"linear": rul["linear"], "stateSpace": rul["stateSpace"]},
        "maintenance": maintenance,
    }


def _mean_std(values):
    nums = [v for v in values if isinstance(v, (int, float))]
    return {
        "mean": mean(nums) if nums else None,
        "std": std(nums) if len(nums) > 1 else 0.0,
    }


def summarize(rows):
    detection_keys = [
        "tp", "fp", "tn", "fn", "fpr", "fnr", "precision", "recall", "f1",
        "eventTotal", "eventDetected", "eventMissed", "episodeDetectionRate",
        "conditionalDetectionDelayMean", "conditionalDetectionDelayMedian",
        "conditionalDetectionDelayMin", "conditionalDetectionDelayMax",
        "detectedEventDurationMean", "missedEventDurationMean",
        "alarmEpisodes", "matchedAlarmEpisodes", "unmatchedAlarmEpisodes",
        "sensorBiasWindowCycles", "sensorBiasFaultOverlapCycles",
        "sensorBiasFaultOverlapAlarmCycles", "sensorBiasMissingExcludedCycles",
        "sensorBiasValidNoFaultCycles", "sensorBiasFalseCycles",
        "postRepairClearMean", "postRepairEvents",
    ]
    event_type_keys = [
        "total", "detected", "missed", "episodeDetectionRate",
        "conditionalDetectionDelayMean", "conditionalDetectionDelayMedian",
        "detectedEventDurationMean", "missedEventDurationMean",
    ]
    out = {
        "detection": {}, "pooledDetection": {}, "hi": {}, "rul": {}, "maintenance": {},
    }
    for m in "ABCD":
        out["detection"][m] = {}
        for k in detection_keys:
            vals = [r["detection"][m].get(k) for r in rows]
            out["detection"][m][k] = _mean_std(vals)
        out["detection"][m]["eventByType"] = {}
        for etype in EVENT_TYPES:
            out["detection"][m]["eventByType"][etype] = {}
            for k in event_type_keys:
                vals = [r["detection"][m]["eventByType"][etype].get(k) for r in rows]
                out["detection"][m]["eventByType"][etype][k] = _mean_std(vals)

        # Pooled counts over all fixed seeds (sum of counts, ratios from sums).
        rs = [r["detection"][m] for r in rows]
        tp = sum(r["tp"] for r in rs)
        fp = sum(r["fp"] for r in rs)
        tn = sum(r["tn"] for r in rs)
        fn = sum(r["fn"] for r in rs)
        prec = tp / (tp + fp) if (tp + fp) else None
        rec = tp / (tp + fn) if (tp + fn) else None
        f1 = (2 * prec * rec / (prec + rec)) if (prec and rec) else None
        ev_total = sum(r["eventTotal"] for r in rs)
        ev_det = sum(r["eventDetected"] for r in rs)
        ev_miss = sum(r["eventMissed"] for r in rs)
        delay_sum = sum(r["conditionalDetectionDelaySum"] for r in rs)
        by_type = {}
        for etype in EVENT_TYPES:
            t_rows = [r["eventByType"][etype] for r in rs]
            t_total = sum(x["total"] for x in t_rows)
            t_det = sum(x["detected"] for x in t_rows)
            t_miss = sum(x["missed"] for x in t_rows)
            t_dsum = sum(x["conditionalDetectionDelaySum"] for x in t_rows)
            by_type[etype] = {
                "total": t_total,
                "detected": t_det,
                "missed": t_miss,
                "episodeDetectionRate": (t_det / t_total) if t_total else None,
                "conditionalDetectionDelayMean": (t_dsum / t_det) if t_det else None,
            }
        out["pooledDetection"][m] = {
            "tp": tp, "fp": fp, "tn": tn, "fn": fn,
            "fpr": (fp / (fp + tn)) if (fp + tn) else None,
            "fnr": (fn / (fn + tp)) if (fn + tp) else None,
            "precision": prec,
            "recall": rec,
            "f1": f1,
            "eventTotal": ev_total,
            "eventDetected": ev_det,
            "eventMissed": ev_miss,
            "episodeDetectionRate": (ev_det / ev_total) if ev_total else None,
            "conditionalDetectionDelayMean": (delay_sum / ev_det) if ev_det else None,
            "unmatchedAlarmEpisodes": sum(r["unmatchedAlarmEpisodes"] for r in rs),
            "matchedAlarmEpisodes": sum(r["matchedAlarmEpisodes"] for r in rs),
            "alarmEpisodes": sum(r["alarmEpisodes"] for r in rs),
            "sensorBiasValidNoFaultCycles": sum(r["sensorBiasValidNoFaultCycles"] for r in rs),
            "sensorBiasFalseCycles": sum(r["sensorBiasFalseCycles"] for r in rs),
            "sensorBiasFaultOverlapCycles": sum(r["sensorBiasFaultOverlapCycles"] for r in rs),
            "sensorBiasFaultOverlapAlarmCycles": sum(r["sensorBiasFaultOverlapAlarmCycles"] for r in rs),
            "eventByType": by_type,
        }
    for m in "BCD":
        out["hi"][m] = {}
        for k in ("monotonicity", "trendability", "trackingRmse"):
            vals = [r["hi"][m][k] for r in rows]
            out["hi"][m][k] = {"mean": mean(vals), "std": std(vals)}
    for method in ("linear", "stateSpace"):
        out["rul"][method] = {}
        for k in ("mae", "rmse", "intervalCoverage90", "intervalWidthMean"):
            if k in rows[0]["rul"][method]:
                vals = [r["rul"][method][k] for r in rows]
                out["rul"][method][k] = {"mean": mean(vals), "std": std(vals)}
    for m in "ABCD":
        vals = [r["maintenance"][m]["avgCostPerDevice"] for r in rows]
        out["maintenance"][m] = {"avgCostPerDevice": {"mean": mean(vals), "std": std(vals)}}
        for oc in ("inspection", "planned", "early", "emergency", "failure"):
            out["maintenance"][m][oc] = {"mean": mean([r["maintenance"][m]["outcomes"][oc] for r in rows])}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "r8_phm_results.json"))
    args = ap.parse_args()
    per_seed = [run_seed(seed) for seed in SEEDS]
    payload = {
        "schemaVersion": 2,
        "title": "Content-R8 synthetic equipment-health case (R8-PHM-CASE-2)",
        "repairRevision": "Content-R8-R: unified fault labels, exact 5-cycle anomaly window, event-level detection matching and bias/fault overlap separation.",
        "dataNote": "All trajectories are synthetic simulations from fixed seeds. Not real factory or public-dataset measurements.",
        "settings": {
            "seeds": list(SEEDS),
            "monitorTestDevicesPerSeed": 16,
            "failureTestDevicesPerSeed": 12,
            "healthyBaselineDevicesPerSeed": 16,
            "failureCalibrationDevicesPerSeed": 6,
            "TMonitor": T_MONITOR,
            "TFailure": T_FAILURE,
            "featureWeights": dict(zip(FEATURES, WEIGHTS)),
            "slowScoreAlpha": ALPHA_SLOW,
            "faultLabelD": FAULT_LABEL_D,
            "hiEvalMinD": HI_EVAL_MIN_D,
            "suddenAnomalyInjectionCycles": SUDDEN_ANOMALY_LEN,
            "costs": {"inspection": 40, "plannedPM": 100, "earlyReplacement": 150,
                      "emergencyPM": 220, "failure": 1200},
            "dataSplits": "Healthy baseline, failure calibration and held-out test devices use disjoint RNG streams; seeds are evaluated separately.",
        },
        "definitions": {
            "labelConstants": "FAULT_LABEL_D=0.25 is the synthetic detectable-degradation fault-label threshold; HI_EVAL_MIN_D=0.10 is a separate HI evaluation-only threshold; SUDDEN_ANOMALY_LEN=5 cycles is the exact synthetic anomaly injection duration.",
            "degradation_onset": "Degradation process active: t>=t0 and before any repair reset; cleared at repair_at (not itself a fault label).",
            "detectable_degradation": "Synthetic degradation state reaches d>=FAULT_LABEL_D=0.25 while the degradation process is active and before repair; false at and after repair_at.",
            "sudden_anomaly": "Sudden mechanical anomaly label is true only for the exact injected window [anomaly_start, anomaly_start+5) matching the injected signal.",
            "sensor_bias": "Single-channel rms/temp step disturbance for 10 cycles: data-quality nuisance, never a mechanical fault label; counted separately and excluded from fault overlap attribution.",
            "missing_data": "Missing values (random gaps and 6-cycle contiguous dropout): data-quality nuisance, never a mechanical fault label.",
            "failure": "Run-to-failure terminal condition d>=1.0 on failure trajectories; used only as the RUL endpoint, distinct from degradation onset, the 0.25 fault label, and sudden anomaly.",
            "faultLabel": "fault_label = detectable_degradation OR sudden_anomaly; repair reset clears degradation labels; sensor bias and missing data are not faults.",
            "faultEvents": "Contiguous fault_label cycles are segmented into disjoint events with event_type, start, end, duration, detected, first_detection_time, detection_delay. Overlapping/contiguous degradation and sudden-anomaly labels form one event type 'degradation_with_anomaly' (counted once, no double counting).",
            "alarmEpisodeMatching": "Alarm episode = maximal contiguous alarm=True run. An event [start,end] is detected iff at least one alarm=True cycle lies inside its own valid window [start,end]; first_detection_time is the first such cycle and delay = first_detection_time - start (>=0). Alarms starting after event end never count for that event. An alarm episode overlapping any event window is matched (including a run that started before start and is active inside: it matches at start with delay 0, pre-start cycles stay point-level FP); an episode not overlapping any event is an Unmatched Alarm Episode. Undetected events keep detected=False, first_detection_time=null, detection_delay=null.",
            "pointMetrics": "Cycle-level TP/FP/TN/FN/P/R/F1/FPR/FNR against the union fault_label. Alarm cycles on unlabeled cycles are point-level FP, including trailing cycles of an alarm run crossing an event boundary; a cross-boundary continuous run is one matched alarm episode, not a new unmatched episode.",
            "eventMetrics": "Episode Detection Rate = detected events / total events; Missed Episodes = undetected events; Conditional Detection Delay = mean delay over detected events only (undetected events are reported, never silently dropped or assigned a hidden penalty); Unmatched Alarm Episodes = alarm episodes whose onset lies outside every event window.",
            "conditionalDetectionDelay": "Reported only conditional on detection, together with total/detected/missed event counts and by-type breakdown; no timeout-censored or penalized delay is mixed into this mean.",
            "sensorBiasFalseAlarmRule": "Bias-window false alarms are counted only on valid no-fault cycles (inside union of rms/temp bias windows, fault_label=False, not all-channel missing). Bias cycles overlapping fault are reported separately as overlap counters and never counted as bias false positives.",
            "hiMonotonicity": "Fraction of non-zero cycle-to-cycle differences <=0 on the significant-degradation segment d>=HI_EVAL_MIN_D=0.10 of held-out run-to-failure devices (HI evaluation threshold is independent of the 0.25 fault-label threshold).",
            "hiTrendability": "Mean absolute Spearman correlation between cycle index and HI over each held-out run-to-failure trajectory.",
            "hiTrackingRmse": "RMSE between normalized HI-derived degradation proxy (1-HI/100) and hidden synthetic d.",
            "rul": "Evaluated at held-out run-to-failure checkpoints with true RUL in [10,60] cycles every 5 cycles; linear extrapolation baseline vs Kalman linear-trend state-space + inverse-Gaussian first-passage predictive median and 5-95% interval (nominal 90% coverage; empirical coverage and interval mean width are reported, including under-coverage from linear-trend misspecification).",
        },
        "aggregate": summarize(per_seed),
        "perSeed": per_seed,
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print(json.dumps(payload["aggregate"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()