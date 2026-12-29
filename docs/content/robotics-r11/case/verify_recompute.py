#!/usr/bin/env python3
"""Two-stage verification for Content-R11-R1 lubrication diagnosis case study.

Stage A: Deterministic rerun verification (`sim.run_all(write_outputs=False) == saved`) plus
         schema/split/frozen-threshold/S9-stats/S6-S10-uncertainty contract checks.
Stage B: Independent pointwise & state-machine recomputation via standalone
         `independent_metrics_audit.py` (which NEVER imports simulation or state machine code).
Stage H: Frozen R11-R historical evidence, archive hashes, original test_case_r11.py (0-byte
         change) and run_tests.py registry integrity verification.
Stage W: R11-R2 independent watchdog & complete data-outage protection suite (test_r11_r2_watchdog,
         expected 100 tests, zero failures/errors/skips). Stage W result is written separately to
         docs/content/robotics-r11/r11-r2/evidence/verify-recompute-r11r2.json so the legacy
         R11-R1 evidence JSON stays byte-identical.

Output JSON is written to docs/content/robotics-r11/r11-r1/evidence/case-recompute.json (legacy
bytes preserved) and docs/content/robotics-r11/r11-r2/evidence/verify-recompute-r11r2.json.
Historical docs/content/robotics-r11/evidence/case-recompute.json is NEVER overwritten.
"""
import concurrent.futures
import hashlib
import importlib
import io
import json
import os
import re
import subprocess
import sys
import threading
import unittest
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
ROOT = CASE_DIR.parents[3]
R11_DIR = CASE_DIR.parent
R11_R1_DIR = R11_DIR / "r11-r1"
R11_R2_DIR = R11_DIR / "r11-r2"
EV_OUT_PATH = R11_R1_DIR / "evidence" / "case-recompute.json"
R11R2_STAGE_W_OUT_PATH = R11_R2_DIR / "evidence" / "verify-recompute-r11r2.json"
ARCHIVE_DIR = R11_R1_DIR / "history_r11_r"

sys.path.insert(0, str(CASE_DIR))
SCRIPTS_DIR = ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import governance_contracts as gov_contracts  # noqa: E402
import independent_metrics_audit as audit  # noqa: E402
import simulate_lubrication_diagnosis as sim  # noqa: E402

# Historical R11-R1/R11-R2 acceptance SHA-256 records (L3 shared files are enforced via semantic contracts).
RUN_TESTS_PIN_SHA256 = "f9126c14e404b8d2b1b6fc66738afff8cb7b060f6cdd3883689d4f5ffbf2cd42"
TEST68_HISTORICAL_R11_SHA256 = "369c797973ccbae80f9d492b14c9c5abf55202fb52ea1b2a2c764c93f257f458"
SEARCH_EVAL_R11_PIN_SHA256 = "51c69835d60af6fd2cb81246d81ce894becb460c7be6e42a689b2e1937cbfa5b"


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_frozen_history_integrity(root: Path = ROOT) -> dict:
    """Verify byte-identical preservation of R11-R frozen evidence, archives and legacy tests."""
    checks = {}
    mismatches = []

    def record(name, cond, detail=""):
        checks[name] = bool(cond)
        if not cond:
            mismatches.append(f"{name}: {detail}")

    manifest_path = ARCHIVE_DIR / "archive_manifest.json"
    record("archive_manifest_present", manifest_path.exists(), str(manifest_path))
    if not manifest_path.exists():
        return {"ok": False, "checks": checks, "mismatches": mismatches}

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    archived_ok = True
    archived_details = []
    for entry in manifest.get("archivedFiles", []):
        ap = root / entry["archivedPath"]
        ok_one = ap.exists() and _sha256(ap) == entry["sha256"] and ap.stat().st_size == entry["bytes"]
        archived_ok = archived_ok and ok_one
        archived_details.append({"archivedPath": entry["archivedPath"], "sha256Matches": ok_one})
    record("all_16_archived_files_sha256_match_manifest", archived_ok and len(archived_details) == 16)

    frozen_original_prefixes = ("docs/content/robotics-r11/evidence/",)
    frozen_online_ok = True
    frozen_online_names = []
    for entry in manifest.get("archivedFiles", []):
        op = entry["originalPath"]
        is_frozen_online = (
            op.startswith(frozen_original_prefixes)
            or op in (
                "docs/content/robotics-r11/R11_CONTENT_REPORT.md",
                "docs/content/robotics-r11/baseline.json",
            )
        )
        if is_frozen_online:
            fp = root / op
            ok_one = fp.exists() and _sha256(fp) == entry["sha256"]
            frozen_online_ok = frozen_online_ok and ok_one
            frozen_online_names.append(op)
            if not ok_one:
                mismatches.append(f"Online frozen R11-R file changed or missing: {op}")
    record("online_frozen_r11_r_reports_baselines_evidence_unchanged", frozen_online_ok and len(frozen_online_names) == 8)

    se_path = root / "docs/content/robotics-r11/search-eval-r11.json"
    record(
        "search_eval_r11_frozen_json_unchanged",
        se_path.exists() and _sha256(se_path) == SEARCH_EVAL_R11_PIN_SHA256,
    )

    # Verify original 10-case test file is 0 bytes changed via manifest sourceScriptPins
    test_pin = manifest.get("sourceScriptPins", {}).get("docs/content/robotics-r11/case/test_case_r11.py", {})
    tc_path = root / "docs/content/robotics-r11/case/test_case_r11.py"
    record(
        "original_test_case_r11_py_0_byte_change",
        tc_path.exists() and _sha256(tc_path) == test_pin.get("sha256") and tc_path.stat().st_size == test_pin.get("bytes"),
    )

    rt_contract = gov_contracts.verify_run_tests_contract(root)
    record(
        "run_tests_contract_117_legacy_suites_preserved",
        rt_contract["ok"],
        "; ".join(rt_contract.get("errors", [])[:4]),
    )

    return {
        "ok": all(checks.values()),
        "checks": checks,
        "archivedFilesVerified": archived_details,
        "onlineFrozenFilesVerified": frozen_online_names,
        "runTestsContract": {
            "ok": rt_contract["ok"],
            "suiteCount": rt_contract.get("suiteCount"),
            "legacyCount": rt_contract.get("legacyCount"),
            "historicalSha256": RUN_TESTS_PIN_SHA256,
        },
        "mismatches": mismatches,
    }


def run_redteam_round2_stage() -> dict:
    """Stage C (Red-Team Round-2 fix): run 20 round-2 regression tests and pin legacy test hashes."""
    if "test_r11_r1_redteam_round2" in sys.modules:
        mod = importlib.reload(sys.modules["test_r11_r1_redteam_round2"])
    else:
        import test_r11_r1_redteam_round2 as mod
    buf = io.StringIO()
    suite = unittest.TestLoader().loadTestsFromModule(mod)
    res = unittest.TextTestRunner(stream=buf, verbosity=2).run(suite)
    legacy35 = CASE_DIR / "test_alarm_persistence_r11_r1.py"
    t68_contract = gov_contracts.verify_test68_r11_contract(ROOT)
    checks = {
        "round2_suite_exact_20_tests_present_and_passing": (
            res.testsRun == 20 and res.wasSuccessful() and not res.skipped
        ),
        "original_r11_r1_35_test_file_sha_untouched": (
            legacy35.exists()
            and hashlib.sha256(legacy35.read_bytes()).hexdigest()
            == "27e8cb3c6562668cbe05a6f3cc5ad00b9cc23898104a622855f1f2e447d562f5"
        ),
        "test68_governance_r11_contract_valid": bool(t68_contract["ok"]),
    }
    return {
        "ok": all(checks.values()),
        "testsRun": int(res.testsRun),
        "failures": len(res.failures),
        "errors": len(res.errors),
        "skipped": len(res.skipped),
        "checks": checks,
    }


STAGE_W_BATCHES = (
    (
        "batchA_timing_and_deterministic",
        (
            "TestW3RealTimeThreaded",
            "TestW1TickReadOnly",
            "TestW2PreStaleAndRecovery",
            "TestW4ControllableClockScenarios",
            "TestW6FusionSlicingMetrics",
            "TestW9HonestyAndDeliveryGates",
        ),
    ),
    ("batchB_frozen_evidence", ("TestW8FrozenEvidenceZeroDiff",)),
    (
        "batchC_audit_differential",
        ("TestW7IndependentAuditDifferential", "TestW5Concurrency"),
    ),
)


def _run_stagew_batch(batch: tuple) -> dict:
    name, classes = batch
    env = dict(os.environ)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    cmd = [sys.executable, "-B", "-m", "unittest"] + [
        f"test_r11_r2_watchdog.{cls}" for cls in classes
    ]
    proc = subprocess.run(
        cmd,
        cwd=str(CASE_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=180,
        env=env,
    )
    out = proc.stdout or ""
    ran_match = re.search(r"Ran (\d+) tests? in", out)
    ran = int(ran_match.group(1)) if ran_match else 0
    failures = errors = skipped = 0
    fm = re.findall(r"failures=(\d+)", out)
    em = re.findall(r"errors=(\d+)", out)
    sm = re.findall(r"skipped=(\d+)", out)
    if fm:
        failures = int(fm[-1])
    if em:
        errors = int(em[-1])
    if sm:
        skipped = int(sm[-1])
    if proc.returncode != 0 and failures == 0 and errors == 0:
        errors = 1
    return {
        "name": name,
        "testsRun": ran,
        "failures": failures,
        "errors": errors,
        "skipped": skipped,
        "returncode": int(proc.returncode),
    }


def run_watchdog_r11r2_stage() -> dict:
    """Stage W (R11-R2): run all 100 watchdog/data-outage tests across 3 isolated workers."""
    if "test_r11_r2_watchdog" in sys.modules:
        mod = importlib.reload(sys.modules["test_r11_r2_watchdog"])
    else:
        import test_r11_r2_watchdog as mod
    expected = int(getattr(mod, "EXPECTED_R11R2_TESTS", -1))
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(STAGE_W_BATCHES)) as pool:
        batches = list(pool.map(_run_stagew_batch, STAGE_W_BATCHES))
    tests_run = sum(b["testsRun"] for b in batches)
    failures = sum(b["failures"] for b in batches)
    errors = sum(b["errors"] for b in batches)
    skipped = sum(b["skipped"] for b in batches)
    checks = {
        "r11r2_expected_100_tests_present_and_passing": (
            expected == 100
            and tests_run == expected
            and failures == 0
            and errors == 0
            and all(b["returncode"] == 0 for b in batches)
        ),
        "r11r2_zero_skipped": skipped == 0,
        "r11r2_watchdog_engine_module_present": (CASE_DIR / "alarm_watchdog_engine.py").is_file(),
        "r11r2_fault_injection_evidence_present": (
            R11_R2_DIR / "evidence" / "watchdog-fault-injection-r11r2.json"
        ).is_file(),
    }
    return {
        "ok": all(checks.values()),
        "expectedTests": expected,
        "testsRun": int(tests_run),
        "failures": failures,
        "errors": errors,
        "skipped": skipped,
        "batches": batches,
        "checks": checks,
    }


def main() -> int:
    stage_w_box = {}

    def _stage_w_worker():
        try:
            stage_w_box["result"] = run_watchdog_r11r2_stage()
        except Exception as exc:  # pragma: no cover - fail closed on worker crash
            stage_w_box["error"] = f"{type(exc).__name__}: {exc}"

    stage_w_thread = threading.Thread(
        target=_stage_w_worker, name="r11r2-stage-w", daemon=True
    )
    stage_w_thread.start()

    saved_path = CASE_DIR / "results_summary.json"
    saved = json.loads(saved_path.read_text(encoding="utf-8"))
    recomputed = sim.run_all(write_outputs=False)

    exact_match = (saved == recomputed)
    splits = recomputed["splits"]
    train_set = set(splits["trainSeeds"])
    calib_set = set(splits["calibrationSeeds"])
    test_set = set(splits["testSeeds"])
    sc_map = {r["scenario"]: r["methods"] for r in recomputed["scenariosAggregated"]}
    m4_key = "M4_multivariate_physics_ewma_rules"
    s9_m4 = sc_map["S9_model_mismatch_normal"][m4_key]
    s9_runs = [r for r in recomputed["perSeedRuns1Hz"] if r["scenario"] == "S9_model_mismatch_normal"]

    # S9 5-seed statistics internal consistency check (mean/std/worst/per-seed frequency + FAR)
    import math as _m
    evh_list = [r["methods"][m4_key]["false_alarm_events_per_hour"] for r in s9_runs]
    evh_mean = sum(evh_list) / len(evh_list)
    evh_std = max(1e-6, _m.sqrt(sum((x - evh_mean) ** 2 for x in evh_list) / len(evh_list)))
    s9_stats_ok = (
        len(s9_runs) == 5
        and s9_m4.get("n_seeds") == 5
        and len(s9_m4.get("false_alarm_events_per_hour_per_seed", [])) == 5
        and s9_m4["false_alarm_events_per_hour_per_seed"] == evh_list
        and abs(s9_m4["false_alarm_events_per_hour_mean"] - round(evh_mean, 2)) < 1e-9
        and abs(s9_m4["false_alarm_events_per_hour_std"] - round(evh_std, 2)) < 1e-9
        and abs(s9_m4["false_alarm_events_per_hour_worst"] - round(max(evh_list), 2)) < 1e-9
        and len(s9_m4.get("point_far_pct_per_seed", [])) == 5
        and len(s9_m4.get("false_alarm_duration_s_per_seed", [])) == 5
    )

    deterministic_checks = {
        "exact_json_recompute_match": exact_match,
        "schema_v3_r11_r1": recomputed["schemaVersion"] == 3 and recomputed["phase"] == "Content-R11-R1",
        "exact_preserved_train_seeds": splits["trainSeeds"] == [10001, 10002],
        "exact_preserved_calibration_seeds": splits["calibrationSeeds"] == [20001, 20002],
        "exact_preserved_five_test_seeds": splits["testSeeds"] == [30001, 30002, 30003, 30004, 30005],
        "disjoint_train_calib_test_splits": (
            len(test_set) == 5 and train_set.isdisjoint(calib_set)
            and train_set.isdisjoint(test_set) and calib_set.isdisjoint(test_set)
        ),
        "persist_duration_3s_and_margin_1_06_unchanged": (
            recomputed["frozenThresholds1Hz"]["persist_duration_s"] == 3.0
            and recomputed["stateMachineConfig"]["persistDurationS"] == 3.0
            and recomputed["stateMachineConfig"]["calibMarginFactor"] == 1.06
        ),
        "synthetic_label_explicit": recomputed["dataNature"] == "synthetic_physics_informed_simulation",
        "viscosity_kinematic_dynamic_distinguished": (
            recomputed["viscosityModel"]["nu40_mm2s"] == 68.0
            and abs(recomputed["viscosityModel"]["mu40_mpas"] - 59.5) < 1e-3
        ),
        "scenarios_count_11_including_mismatch_and_overheat": len(recomputed["scenariosAggregated"]) == 11,
        "every_scenario_evaluated_on_all_5_test_seeds": (
            all(
                sorted(r["seed"] for r in recomputed["perSeedRuns1Hz"] if r["scenario"] == sc) == [t * 100 + idx for t in [30001, 30002, 30003, 30004, 30005]]
                for idx, sc in enumerate([x["scenario"] for x in recomputed["scenariosAggregated"]])
            )
            and len({r["seed"] for r in recomputed["perSeedRuns1Hz"]}) == 55
        ),
        "sampling_rates_3_from_same_latent": sorted({r["fs"] for r in recomputed["samplingSensitivity"]}) == [0.2, 1.0, 10.0],
        "s1_s2_s3_m4_zero_false_alarm_events": all(
            sc_map[sc][m4_key]["false_alarm_events_per_hour_mean"] == 0.0
            and sc_map[sc][m4_key]["point_far_pct_mean"] == 0.0
            for sc in ("S1_normal_thermal_ramp", "S2_intermittent_cooling", "S3_rpm_viscosity_shift")
        ),
        "s9_5seed_mean_std_worst_and_event_frequency_complete": s9_stats_ok,
        "s6_and_s10_honest_ambiguous_thermal_attribution": (
            sc_map["S6_sensor_drift_missing"][m4_key]["detected_events"] == 5
            and sc_map["S10_real_bearing_overheat"][m4_key]["detected_events"] == 5
            and sc_map["S6_sensor_drift_missing"][m4_key]["uncertain_attribution_rate_pct"] == 100.0
            and sc_map["S10_real_bearing_overheat"][m4_key]["uncertain_attribution_rate_pct"] == 100.0
        ),
        "s8_honest_counterexample_none_delay": (
            sc_map["S8_honest_counterexample_coupled_drift"][m4_key]["detected_events"] == 0
            and sc_map["S8_honest_counterexample_coupled_drift"][m4_key]["conditional_confirm_delay_s_mean"] is None
        ),
        "svg_figures_and_pointwise_gz_present": (
            (CASE_DIR / "fig1_lubrication_comparison.svg").exists()
            and (CASE_DIR / "fig2_sampling_tradeoff.svg").exists()
            and (CASE_DIR / "fig3_false_alarm_boundary.svg").exists()
            and (CASE_DIR / "pointwise_alarms_1hz.csv.gz").exists()
            and (CASE_DIR / "alarm_events_1hz.csv").exists()
            and (CASE_DIR / "results_per_seed.csv").exists()
        ),
        "r11_r_frozen_evidence_path_not_overwritten": (
            (R11_DIR / "evidence" / "case-recompute.json").exists()
            and json.loads((R11_DIR / "evidence" / "case-recompute.json").read_text(encoding="utf-8")).get("phase") == "Content-R11-R"
        ),
    }

    independent_audit = audit.audit_pointwise_evidence(CASE_DIR)
    history_check = check_frozen_history_integrity(ROOT)
    stage_c = run_redteam_round2_stage()
    stage_w_thread.join()
    stage_w = stage_w_box.get("result")
    if stage_w is None:
        stage_w = {
            "ok": False,
            "expectedTests": 100,
            "testsRun": 0,
            "failures": 0,
            "errors": 1,
            "skipped": 0,
            "batches": [],
            "checks": {
                "r11r2_stagew_worker_completed": False,
                "r11r2_stagew_error": stage_w_box.get("error", "unknown"),
            },
        }

    legacy_ok = all(deterministic_checks.values()) and independent_audit["ok"] and history_check["ok"] and stage_c["ok"]
    ok = legacy_ok and stage_w["ok"]
    report = {
        "ok": legacy_ok,
        "phase": "Content-R11-R1",
        "schemaVersion": 3,
        "stageA_deterministicRerun": {
            "ok": all(deterministic_checks.values()),
            "checks": deterministic_checks,
        },
        "stageB_independentPointwiseMetricsAudit": independent_audit,
        "stageH_historicalFrozenEvidenceIntegrity": history_check,
        "stageC_redteamRound2Regression": stage_c,
    }
    write_evidence = "--write-evidence" in sys.argv[1:]
    if write_evidence:
        EV_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        EV_OUT_PATH.write_bytes((json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        R11R2_STAGE_W_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        stage_w_report = {
            "phase": "Content-R11-R2",
            "stageW_watchdogDataOutageSuite": stage_w,
            "legacyR11R1Ok": bool(legacy_ok),
            "allOk": bool(ok),
        }
        R11R2_STAGE_W_OUT_PATH.write_bytes(
            (json.dumps(stage_w_report, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )
    else:
        # Read-only default: never overwrite committed L1 historical evidence JSONs in place.
        l1_ev_ok = EV_OUT_PATH.is_file() and R11R2_STAGE_W_OUT_PATH.is_file()
        ok = ok and l1_ev_ok

    print("=== Stage A: Deterministic Rerun (Content-R11-R1) ===")
    for k, v in deterministic_checks.items():
        print(f"  [{'PASS' if v else 'FAIL'}] {k}")
    print("=== Stage B: Independent Pointwise & State Machine Audit ===")
    print(f"  [{'PASS' if independent_audit['ok'] else 'FAIL'}] rows={independent_audit['pointwiseRowsAudited']} "
          f"per_seed={independent_audit['perSeedMethodChecks']} agg={independent_audit['aggregatedMethodChecks']} "
          f"events_csv={independent_audit.get('eventsCsvRowsAudited')} mismatches={independent_audit['mismatchCount']}")
    print("=== Stage H: Historical Frozen Evidence & Legacy Test Integrity ===")
    for k, v in history_check["checks"].items():
        print(f"  [{'PASS' if v else 'FAIL'}] {k}")
    print("=== Stage C: Red-Team Round-2 Regression Suite ===")
    for k, v in stage_c["checks"].items():
        print(f"  [{'PASS' if v else 'FAIL'}] {k}")
    print(f"  Ran {stage_c['testsRun']} tests, failures={stage_c['failures']}, errors={stage_c['errors']}")
    print("=== Stage W: R11-R2 Independent Watchdog & Data-Outage Suite ===")
    for k, v in stage_w["checks"].items():
        print(f"  [{'PASS' if v else 'FAIL'}] {k}")
    print(
        f"  Ran {stage_w['testsRun']}/{stage_w['expectedTests']} tests, "
        f"failures={stage_w['failures']}, errors={stage_w['errors']}, skipped={stage_w['skipped']}"
    )
    print(f"  [{'PASS' if stage_w['ok'] else 'FAIL'}] CASE_R11_R2_WATCHDOG_VERIFY: {'PASS' if stage_w['ok'] else 'FAIL'}")
    print(f"Output report: docs/content/robotics-r11/r11-r1/evidence/case-recompute.json")
    print(f"R11-R2 Stage W report: docs/content/robotics-r11/r11-r2/evidence/verify-recompute-r11r2.json")
    print(f"CASE_R11_R1_VERIFY: {'PASS' if legacy_ok else 'FAIL'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
