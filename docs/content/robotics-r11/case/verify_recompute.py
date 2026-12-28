#!/usr/bin/env python3
"""Two-stage verification for Content-R11-R lubrication diagnosis case study:
Stage A: Deterministic rerun verification (`sim.run_all(write_outputs=False) == saved`).
Stage B: Independent pointwise metrics recomputation via standalone `independent_metrics_audit.py`
         (which does NOT import `simulate_lubrication_diagnosis.py`).
"""
import json
import sys
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
ROOT = CASE_DIR.parents[3]
sys.path.insert(0, str(CASE_DIR))

import independent_metrics_audit as audit  # noqa: E402
import simulate_lubrication_diagnosis as sim  # noqa: E402


def main() -> int:
    saved_path = CASE_DIR / "results_summary.json"
    saved = json.loads(saved_path.read_text(encoding="utf-8"))

    # Stage A: Deterministic rerun verification
    recomputed = sim.run_all(write_outputs=False)
    exact_match = (saved == recomputed)

    splits = recomputed["splits"]
    train_set = set(splits["trainSeeds"])
    calib_set = set(splits["calibrationSeeds"])
    test_set = set(splits["testSeeds"])
    sc_map = {r["scenario"]: r["methods"] for r in recomputed["scenariosAggregated"]}

    deterministic_checks = {
        "exact_json_recompute_match": exact_match,
        "schema_v2_r11_r": recomputed["schemaVersion"] == 2 and recomputed["phase"] == "Content-R11-R",
        "synthetic_label_explicit": recomputed["dataNature"] == "synthetic_physics_informed_simulation",
        "viscosity_kinematic_dynamic_distinguished": (
            recomputed["viscosityModel"]["nu40_mm2s"] == 68.0
            and abs(recomputed["viscosityModel"]["mu40_mpas"] - 59.5) < 1e-3
        ),
        "disjoint_train_calib_test_splits": (
            len(test_set) >= 5
            and train_set.isdisjoint(calib_set)
            and train_set.isdisjoint(test_set)
            and calib_set.isdisjoint(test_set)
        ),
        "scenarios_count_11_including_mismatch_and_overheat": len(recomputed["scenariosAggregated"]) == 11,
        "sampling_rates_3_from_same_latent": sorted({r["fs"] for r in recomputed["samplingSensitivity"]}) == [0.2, 1.0, 10.0],
        "s6_and_s10_honest_ambiguous_thermal_attribution": (
            sc_map["S6_sensor_drift_missing"]["M4_multivariate_physics_ewma_rules"]["uncertain_attribution_rate_pct"] == 100.0
            and sc_map["S10_real_bearing_overheat"]["M4_multivariate_physics_ewma_rules"]["uncertain_attribution_rate_pct"] == 100.0
        ),
        "s8_honest_counterexample_none_delay": (
            sc_map["S8_honest_counterexample_coupled_drift"]["M4_multivariate_physics_ewma_rules"]["detected_events"] == 0
            and sc_map["S8_honest_counterexample_coupled_drift"]["M4_multivariate_physics_ewma_rules"]["conditional_confirm_delay_s_mean"] is None
        ),
        "svg_figures_and_pointwise_gz_present": (
            (CASE_DIR / "fig1_lubrication_comparison.svg").exists()
            and (CASE_DIR / "fig2_sampling_tradeoff.svg").exists()
            and (CASE_DIR / "pointwise_alarms_1hz.csv.gz").exists()
        ),
    }

    # Stage B: Standalone independent metrics audit from pointwise_alarms_1hz.csv.gz
    independent_audit = audit.audit_pointwise_evidence(CASE_DIR)

    ok = all(deterministic_checks.values()) and independent_audit["ok"]
    ev_dir = ROOT / "docs/content/robotics-r11/evidence"
    ev_dir.mkdir(parents=True, exist_ok=True)
    report = {
        "ok": ok,
        "phase": "Content-R11-R",
        "stageA_deterministicRerun": {
            "ok": all(deterministic_checks.values()),
            "checks": deterministic_checks,
        },
        "stageB_independentPointwiseMetricsAudit": independent_audit,
    }
    (ev_dir / "case-recompute.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("=== Stage A: Deterministic Rerun ===")
    for k, v in deterministic_checks.items():
        print(f"  [{'PASS' if v else 'FAIL'}] {k}")
    print("=== Stage B: Independent Pointwise Metrics Audit ===")
    print(f"  [{'PASS' if independent_audit['ok'] else 'FAIL'}] rows={independent_audit['pointwiseRowsAudited']} "
          f"per_seed={independent_audit['perSeedMethodChecks']} agg={independent_audit['aggregatedMethodChecks']} "
          f"mismatches={independent_audit['mismatchCount']}")
    print(f"CASE_R11_R_VERIFY: {'PASS' if ok else 'FAIL'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
