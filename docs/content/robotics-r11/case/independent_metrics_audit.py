#!/usr/bin/env python3
"""Standalone Independent Metrics Audit for Content-R11-R.

CRITICAL DESIGN RULE:
This script NEVER imports `simulate_lubrication_diagnosis.py` or any of its metric functions.
It reads ONLY the exported pointwise evidence (`pointwise_alarms_1hz.csv.gz`) and compares
independently recomputed per-seed and aggregated operational metrics against `results_summary.json`.
"""
import csv
import gzip
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent

METHOD_COLS = [
    ("M1_fixed_threshold", "m1_raw", "m1_alarm", None),
    ("M2_reg_mahalanobis_ewma", "m2_raw", "m2_alarm", None),
    ("M3_regime_residual_ewma", "m3_raw", "m3_alarm", None),
    ("M4_multivariate_physics_ewma_rules", "m4_raw", "m4_alarm", "m4_attr"),
]


def _mean_std_pop(vals: list) -> tuple:
    n = len(vals)
    m = sum(vals) / n
    v = sum((x - m) ** 2 for x in vals) / n
    return m, max(1e-6, math.sqrt(v))


def audit_pointwise_evidence(case_dir: Path = CASE_DIR) -> dict:
    summary = json.loads((case_dir / "results_summary.json").read_text(encoding="utf-8"))
    pw_path = case_dir / "pointwise_alarms_1hz.csv.gz"
    if not pw_path.exists():
        raise FileNotFoundError(f"Missing pointwise evidence: {pw_path}")

    # Load all pointwise rows grouped by (scenario, seed)
    grouped = defaultdict(list)
    total_rows = 0
    with gzip.open(pw_path, mode="rt", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            total_rows += 1
            grouped[(row["scenario"], int(row["seed"]))].append(row)

    # Index expected per-seed runs from results_summary.json
    expected_runs = {(r["scenario"], r["seed"]): r for r in summary["perSeedRuns1Hz"]}
    expected_agg = {r["scenario"]: r for r in summary["scenariosAggregated"]}

    mismatches = []
    checked_per_seed = 0
    checked_agg = 0

    if set(grouped.keys()) != set(expected_runs.keys()):
        mismatches.append(f"Run key mismatch: pointwise={len(grouped)} vs summary={len(expected_runs)}")

    recomputed_by_scenario = defaultdict(list)

    for (sc_name, seed), rows in sorted(grouped.items()):
        exp = expected_runs[(sc_name, seed)]
        dt = 1.0 / exp["fs"]
        fault_start = exp["fault_start_s"]
        fault_type = exp["fault_type"]
        ts = [float(r["t"]) for r in rows]
        fa = [int(r["fault_active"]) == 1 for r in rows]
        normal_idx = [i for i, flag in enumerate(fa) if not flag]
        fault_idx = [i for i, flag in enumerate(fa) if flag]

        run_rec = {"scenario": sc_name, "seed": seed, "fault_type": fault_type, "methods": {}}

        for m_name, raw_col, alm_col, attr_col in METHOD_COLS:
            raw_seq = [int(r[raw_col]) == 1 for r in rows]
            alm_seq = [int(r[alm_col]) == 1 for r in rows]

            # 1. Point-level FAR on normal period
            fa_pts = sum(1 for i in normal_idx if alm_seq[i])
            pt_far = round((fa_pts / len(normal_idx) * 100.0) if normal_idx else 0.0, 2)

            # 2. False alarm episodes & events per hour on normal period
            ep_cnt = 0
            active_ep = False
            for i in range(len(rows)):
                if not fa[i]:
                    if alm_seq[i] and not active_ep:
                        ep_cnt += 1
                        active_ep = True
                    elif not alm_seq[i]:
                        active_ep = False
                else:
                    active_ep = False
            norm_hrs = (len(normal_idx) * dt) / 3600.0
            ev_per_hr = round((ep_cnt / norm_hrs) if norm_hrs > 0 else 0.0, 2)

            # 3. Delays & MDR on fault period
            first_del = None
            conf_del = None
            pt_mdr = None
            ev_mdr = None
            detected = False
            if fault_idx:
                for i in fault_idx:
                    if raw_seq[i]:
                        first_del = round(ts[i] - fault_start, 3)
                        break
                for i in fault_idx:
                    if alm_seq[i]:
                        conf_del = round(ts[i] - fault_start, 3)
                        break
                detected = conf_del is not None
                pt_mdr = round(sum(1 for i in fault_idx if not alm_seq[i]) / len(fault_idx) * 100.0, 2)
                ev_mdr = 0.0 if detected else 100.0

            rec_m = {
                "point_far_pct": pt_far,
                "false_alarm_events": ep_cnt,
                "false_alarm_events_per_hour": ev_per_hr,
                "first_exceed_delay_s": first_del,
                "confirm_delay_s": conf_del,
                "point_mdr_pct": pt_mdr,
                "event_mdr_pct": ev_mdr,
                "detected": detected,
            }

            if attr_col is not None and fault_idx:
                labels = [rows[i][attr_col] for i in fault_idx if alm_seq[i] and rows[i][attr_col] != "none"]
                if labels:
                    counts = defaultdict(int)
                    for lb in labels:
                        counts[lb] += 1
                    top_lb = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
                else:
                    top_lb = "none"
                rec_m["attribution_label"] = top_lb
                rec_m["attribution_exact_match"] = (top_lb == fault_type)
                rec_m["attribution_uncertain"] = top_lb.endswith("_ambiguous")

            exp_m = exp["methods"][m_name]
            for k, v in rec_m.items():
                if exp_m.get(k) != v:
                    mismatches.append(f"Per-seed mismatch ({sc_name}, seed={seed}, {m_name}, {k}): audit={v} vs saved={exp_m.get(k)}")
            checked_per_seed += 1
            run_rec["methods"][m_name] = rec_m

        recomputed_by_scenario[sc_name].append(run_rec)

    # Independently re-aggregate across test seeds and verify against scenariosAggregated
    for sc_name, runs in sorted(recomputed_by_scenario.items()):
        exp_sc = expected_agg[sc_name]
        n_seeds = len(runs)
        for m_name, _, _, attr_col in METHOD_COLS:
            ms = [r["methods"][m_name] for r in runs]
            exp_m = exp_sc["methods"][m_name]

            far_m, far_s = _mean_std_pop([x["point_far_pct"] for x in ms])
            ev_m, ev_s = _mean_std_pop([x["false_alarm_events_per_hour"] for x in ms])
            checks_agg = {
                "point_far_pct_mean": round(far_m, 2),
                "point_far_pct_std": round(far_s, 2),
                "point_far_pct_worst": round(max(x["point_far_pct"] for x in ms), 2),
                "false_alarm_events_per_hour_mean": round(ev_m, 2),
                "false_alarm_events_per_hour_std": round(ev_s, 2),
                "false_alarm_events_per_hour_worst": round(max(x["false_alarm_events_per_hour"] for x in ms), 2),
            }
            if exp_sc["fault_type"] != "none":
                cd = [x["confirm_delay_s"] for x in ms if x["confirm_delay_s"] is not None]
                fd = [x["first_exceed_delay_s"] for x in ms if x["first_exceed_delay_s"] is not None]
                pm_m, pm_s = _mean_std_pop([x["point_mdr_pct"] for x in ms])
                checks_agg["detected_events"] = len(cd)
                checks_agg["total_events"] = n_seeds
                checks_agg["event_mdr_pct"] = round((n_seeds - len(cd)) / n_seeds * 100.0, 2)
                checks_agg["point_mdr_pct_mean"] = round(pm_m, 2)
                checks_agg["point_mdr_pct_std"] = round(pm_s, 2)
                checks_agg["point_mdr_pct_worst"] = round(max(x["point_mdr_pct"] for x in ms), 2)
                checks_agg["conditional_confirm_delay_s_mean"] = round(_mean_std_pop(cd)[0], 2) if cd else None
                checks_agg["conditional_first_exceed_delay_s_mean"] = round(_mean_std_pop(fd)[0], 2) if fd else None
                if attr_col is not None:
                    checks_agg["attribution_accuracy_pct"] = round(sum(1 for x in ms if x["attribution_exact_match"]) / n_seeds * 100.0, 2)
                    checks_agg["uncertain_attribution_rate_pct"] = round(sum(1 for x in ms if x["attribution_uncertain"]) / n_seeds * 100.0, 2)

            for k, v in checks_agg.items():
                if exp_m.get(k) != v:
                    mismatches.append(f"Agg mismatch ({sc_name}, {m_name}, {k}): audit={v} vs saved={exp_m.get(k)}")
            checked_agg += 1

    return {
        "ok": len(mismatches) == 0,
        "independentOfSimulator": True,
        "pointwiseRowsAudited": total_rows,
        "perSeedMethodChecks": checked_per_seed,
        "aggregatedMethodChecks": checked_agg,
        "mismatchCount": len(mismatches),
        "mismatches": mismatches[:20],
    }


def main() -> int:
    report = audit_pointwise_evidence(CASE_DIR)
    print(f"INDEPENDENT_METRICS_AUDIT: {'PASS' if report['ok'] else 'FAIL'} "
          f"(rows={report['pointwiseRowsAudited']}, per_seed={report['perSeedMethodChecks']}, "
          f"agg={report['aggregatedMethodChecks']}, mismatches={report['mismatchCount']})")
    if report["mismatches"]:
        for m in report["mismatches"]:
            print("  MISMATCH:", m)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
