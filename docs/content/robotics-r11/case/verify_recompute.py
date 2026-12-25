#!/usr/bin/env python3
"""Independent recompute & integrity verifier for Content-R11 lubrication case study."""
import json
import sys
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
ROOT = CASE_DIR.parents[3]
sys.path.insert(0, str(CASE_DIR))

import simulate_lubrication_diagnosis as sim  # noqa: E402


def main():
    saved_path = CASE_DIR / "results_summary.json"
    saved = json.loads(saved_path.read_text(encoding="utf-8"))
    recomputed = sim.run_all(write_outputs=False)

    exact_match = (saved == recomputed)
    sc_map = {r["scenario"]: r["methods"] for r in recomputed["scenarios"]}

    checks = {
        "exact_json_recompute_match": exact_match,
        "seed_fixed_20261225": recomputed["seed"] == 20261225,
        "synthetic_label_explicit": recomputed["dataNature"] == "synthetic_physics_informed_simulation",
        "scenarios_count_8": len(recomputed["scenarios"]) == 8,
        "sampling_rates_3": sorted({r["fs"] for r in recomputed["samplingSensitivity"]}) == [0.2, 1.0, 10.0],
        "m4_zero_far_normal_s1_s3": all(sc_map[s]["M4_multivariate_physics_diag"]["false_alarm_rate_pct"] == 0.0 for s in ("S1_normal_thermal_ramp", "S2_intermittent_cooling", "S3_rpm_viscosity_shift")),
        "m4_detects_and_isolates_s4_s7": all(
            sc_map[s]["M4_multivariate_physics_diag"]["detected"] and sc_map[s]["M4_multivariate_physics_diag"].get("isolation_match")
            for s in ("S4_filter_clogging", "S5_flow_anomaly", "S6_sensor_drift_missing", "S7_regime_switch_with_clogging")
        ),
        "m4_beats_m1_on_s4_s7_delay": all(
            (sc_map[s]["M4_multivariate_physics_diag"]["detection_delay_s"] or 999)
            < (sc_map[s]["M1_fixed_threshold"]["detection_delay_s"] or 999)
            for s in ("S4_filter_clogging", "S5_flow_anomaly", "S6_sensor_drift_missing", "S7_regime_switch_with_clogging")
        ),
        "s8_honest_counterexample_documented": sc_map["S8_honest_counterexample_coupled_drift"]["M4_multivariate_physics_diag"]["detected"] is False,
        "svg_figures_present": (CASE_DIR / "fig1_lubrication_comparison.svg").exists() and (CASE_DIR / "fig2_sampling_tradeoff.svg").exists(),
    }

    ok = all(checks.values())
    ev_dir = ROOT / "docs/content/robotics-r11/evidence"
    ev_dir.mkdir(parents=True, exist_ok=True)
    report = {"ok": ok, "seed": recomputed["seed"], "checks": checks}
    (ev_dir / "case-recompute.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for k, v in checks.items():
        print(f"[{'PASS' if v else 'FAIL'}] {k}")
    print(f"CASE_R11_RECOMPUTE: {'PASS' if ok else 'FAIL'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
