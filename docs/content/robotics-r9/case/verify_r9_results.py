#!/usr/bin/env python3
"""Independent recomputation checks for R9 synthetic scheduling results.

This script intentionally re-derives aggregate metrics from per-seed raw records
without importing r9_scheduling_case.py, so a bug in the case aggregator cannot
hide inside the verifier.
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS = os.path.join(HERE, "r9_scheduling_results.json")
OUT = os.path.join(HERE, "..", "evidence", "independent-recompute.json")


def close(a, b, tol=1e-7):
    return abs(float(a) - float(b)) <= tol


def mean(xs):
    return sum(xs) / len(xs)


def sample_std(xs):
    m = mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def main():
    data = json.load(open(RESULTS, encoding="utf-8"))
    seeds = data["settings"]["seeds"]
    strategies = data["settings"]["strategies"]
    scenarios = data["settings"]["scenarios"]
    n_runs = len(seeds) * len(strategies) * len(scenarios)
    failures = []
    checks = []

    def check(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})
        if not ok:
            failures.append(name)

    check("runCount", data["totalRuns"] == n_runs == 140, data["totalRuns"])

    violations = 0
    for sc in scenarios:
        for st in strategies:
            for run in data["scenarios"][sc]["strategies"][st]["perSeed"]:
                violations += int(run.get("constraintViolations", 0))
                elig = run["eligibleTransportTasks"]
                if run["completedTransportTasks"] + run["unfinishedTransportTasks"] != elig:
                    failures.append("eligible mismatch %s/%s/%s" % (sc, st, run["seed"]))
                den = run.get("denominators", {})
                if den.get("eligibleTransportTasks") != elig:
                    failures.append("denominator eligible mismatch")
                if elig > 0 and not close(run["allTasksWaitTimeMeanSec"], run["allTasksWaitTimeSumSec"] / elig, 1e-6):
                    failures.append("all wait mean mismatch")
                if run["completedTransportTasks"] > 0 and not close(
                    run["completedTasksWaitTimeMeanSec"],
                    run["completedTasksWaitTimeSumSec"] / run["completedTransportTasks"], 1e-6
                ):
                    failures.append("completed wait mean mismatch")
                if st == "D":
                    if run["optimizerFallbackCount"] != run["optimizerTimeouts"] + run["optimizerInfeasible"]:
                        failures.append("fallback != timeout+infeasible")
                    if run["optimizerCalls"] != run["optimizerOptimalCalls"] + run["optimizerFeasibleCalls"] + run["optimizerTimeouts"] + run["optimizerInfeasible"]:
                        failures.append("optimizer status sum mismatch")
    check("constraintViolationsZero", violations == 0, violations)
    check("perRunInvariants", not any("mismatch" in f or "fallback" in f for f in failures), len(failures))

    recomputed = {}
    for sc in scenarios:
        block = data["scenarios"][sc]
        recomputed[sc] = {}
        for st in strategies:
            raw = block["strategies"][st]["perSeed"]
            summ = block["strategies"][st]["perSeedSummary"]
            pooled = block["strategies"][st]["pooled"]
            dur = raw[0]["effectiveWindowSec"]
            r = {
                "completedProduction": sum(x["completedProduction"] for x in raw),
                "throughputPerHour": sum(x["completedProduction"] for x in raw) / (len(raw) * dur / 3600.0),
                "starvationRate": sum(x["starvationDowntimeSec"] for x in raw) / (len(raw) * 4 * dur),
                "transportCompletionRate": sum(x["completedTransportTasks"] for x in raw) / sum(x["eligibleTransportTasks"] for x in raw),
                "emptyTravelRatio": sum(x["emptyTravelTimeSec"] for x in raw) / sum(x["totalVehicleTravelTimeSec"] for x in raw),
                "vehicleUtilization": sum(x["vehicleBusyTimeSec"] for x in raw) / (len(raw) * 2 * dur),
                "stackerUtilization": sum(x["stackerBusyTimeSec"] for x in raw) / (len(raw) * dur),
                "allTasksWaitTimeMeanSec": sum(x["allTasksWaitTimeSumSec"] for x in raw) / sum(x["eligibleTransportTasks"] for x in raw),
                "optimizerFallbackCount": sum(x["optimizerFallbackCount"] for x in raw),
                "optimizerTimeouts": sum(x["optimizerTimeouts"] for x in raw),
                "optimizerInfeasible": sum(x["optimizerInfeasible"] for x in raw),
                "optimizerCalls": sum(x["optimizerCalls"] for x in raw),
            }
            # compare pooled scalar fields
            for k in ("completedProduction", "throughputPerHour", "starvationRate", "transportCompletionRate",
                      "emptyTravelRatio", "vehicleUtilization", "stackerUtilization", "allTasksWaitTimeMeanSec"):
                v = r[k]
                if not close(v, pooled[k], 1e-6 if "Rate" in k or "Ratio" in k or "Util" in k else 1e-5):
                    failures.append("pooled mismatch %s/%s/%s" % (sc, st, k))
            if r["optimizerFallbackCount"] != pooled["optimizerFallbackCount"]:
                failures.append("fallback pooled mismatch")
            # compare per-seed mean/std for production and starvation
            m_prod = mean([x["completedProduction"] for x in raw])
            sd_prod = sample_std([x["completedProduction"] for x in raw])
            if not close(m_prod, summ["completedProduction"]["mean"], 1e-7) or not close(sd_prod, summ["completedProduction"]["std"], 1e-7):
                failures.append("mean/std mismatch %s/%s" % (sc, st))
            r["productionMean"] = m_prod
            r["productionStd"] = sd_prod
            recomputed[sc][st] = r

    # overallByStrategy pooled recomputation across 7 scenarios x 5 seeds
    overall = {}
    for st in strategies:
        raw = [run for sc in scenarios for run in data["scenarios"][sc]["strategies"][st]["perSeed"]]
        dur = raw[0]["effectiveWindowSec"]
        overall[st] = {
            "completedProduction": sum(x["completedProduction"] for x in raw),
            "starvationRate": sum(x["starvationDowntimeSec"] for x in raw) / (len(raw) * 4 * dur),
            "allTasksWaitTimeMeanSec": sum(x["allTasksWaitTimeSumSec"] for x in raw) / sum(x["eligibleTransportTasks"] for x in raw),
            "optimizerFallbackCount": sum(x["optimizerFallbackCount"] for x in raw),
            "optimizerTimeouts": sum(x["optimizerTimeouts"] for x in raw),
            "optimizerInfeasible": sum(x["optimizerInfeasible"] for x in raw),
            "optimizerCalls": sum(x["optimizerCalls"] for x in raw),
        }
        po = data["overallByStrategy"][st]["pooled"]
        for k in ("completedProduction", "starvationRate", "allTasksWaitTimeMeanSec", "optimizerFallbackCount"):
            if not close(overall[st][k], po[k], 1e-6):
                failures.append("overall mismatch %s/%s" % (st, k))

    # S7 adverse deltas
    s7 = data["scenarios"]["S7_tight_resources"]
    a_prod = recomputed["S7_tight_resources"]["A"]["productionMean"]
    d_prod = recomputed["S7_tight_resources"]["D"]["productionMean"]
    rel = (d_prod - a_prod) / a_prod * 100.0
    a_st = recomputed["S7_tight_resources"]["A"]["starvationRate"]
    d_st = recomputed["S7_tight_resources"]["D"]["starvationRate"]
    pp = (d_st - a_st) * 100.0
    if not close(rel, s7["deltasVsA"]["D"]["throughputRelativePct"], 1e-5):
        failures.append("S7 relative pct mismatch")
    if not close(pp, s7["deltasVsA"]["D"]["starvationRateDeltaPP"], 1e-5):
        failures.append("S7 pp mismatch")

    payload = {
        "schemaVersion": 1,
        "generatedBy": "docs/content/robotics-r9/case/verify_r9_results.py",
        "note": "独立复算：不导入 r9_scheduling_case.py，仅从 perSeed 原始记录与分子/分母重算汇总指标。",
        "source": "docs/content/robotics-r9/case/r9_scheduling_results.json",
        "runCount": n_runs,
        "totalConstraintViolations": violations,
        "checks": checks,
        "failures": failures,
        "passed": len(failures) == 0,
        "overallRecomputed": overall,
        "scenarioRecomputed": recomputed,
        "s7DvsA": {
            "productionRelativePct": rel,
            "starvationRateDeltaPP": pp,
            "pairedWinsTiesLosses": s7["deltasVsA"]["D"]["pairedProductionWinsTiesLosses"],
        },
    }
    json.dump(payload, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("independent recompute:", "PASS" if payload["passed"] else "FAIL", "failures=", len(failures))
    if failures:
        for f in failures[:20]:
            print(" -", f)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())