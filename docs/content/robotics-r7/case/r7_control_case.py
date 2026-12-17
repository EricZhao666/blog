"""Synthetic supervisor/recovery case for Content-R7 (not plant data).

Run from repository root:
    python docs/content/robotics-r7/case/r7_control_case.py
"""
import json
import math
from pathlib import Path

DT = 0.5
T = 80.0
K = 1.2
TAU = 8.0
THETA = 1.0
A = math.exp(-DT / TAU)
B = K * (1.0 - A)
DELAY_STEPS = 2
SP = 1.0
UMIN, UMAX = 0.0, 1.5
RATE = 0.2
KC, TI, TT = 1.0, 8.0, 4.0
FAULT = (40.0, 48.0)
BIAS = 0.6


def run(supervisor=False):
    """Simulate a FOPDT loop with a temporary +0.6 sensor bias."""
    x = 0.0          # true process state
    xm = 0.0         # nominal model state
    ubuf = [0.0] * DELAY_STEPS
    u = 0.0
    prev_u = 0.0
    integ = 0.0
    mode = "AUTO"
    suspect = 0
    good = 0
    held_u = 0.0
    ramp_ticks = 0
    rows = []
    events = []

    for k in range(int(T / DT)):
        t = k * DT
        fault_active = FAULT[0] <= t < FAULT[1]
        y_meas = x + (BIAS if fault_active else 0.0) + 0.01 * math.sin(0.7 * k)

        if supervisor and mode == "AUTO":
            if abs(y_meas - xm) > 0.25:
                suspect += 1
                if suspect >= 3:
                    mode = "HOLD"
                    held_u = u
                    events.append({"t": round(t, 1), "mode": "HOLD", "reason": "sensor_model_residual"})
                    suspect = 0
            else:
                suspect = 0
        elif supervisor and mode == "HOLD":
            if abs(y_meas - xm) < 0.12:
                good += 1
                if good >= 3:
                    mode = "RAMP"
                    good = 0
                    ramp_ticks = 0
                    events.append({"t": round(t, 1), "mode": "RAMP", "reason": "measurement_recovered"})
            else:
                good = 0

        if mode == "AUTO":
            e = SP - y_meas
            u_unsat = KC * (e + integ)
            u_cmd = max(UMIN, min(UMAX, u_unsat))
            u_cmd = max(prev_u - RATE, min(prev_u + RATE, u_cmd))
            # Back-calculation anti-windup with tracking time constant TT.
            integ += DT * (e / TI + (u_cmd - u_unsat) / (KC * TT))
            u = u_cmd
        elif mode == "HOLD":
            u = held_u
        else:  # RAMP
            e = SP - y_meas
            integ += DT * e / TI
            u_unsat = KC * (e + integ)
            u_cmd = max(UMIN, min(UMAX, u_unsat))
            u_cmd = max(prev_u - RATE, min(prev_u + RATE, u_cmd))
            u = max(prev_u - 0.05, min(prev_u + 0.05, u_cmd))
            ramp_ticks += 1
            if ramp_ticks >= 8:
                mode = "AUTO"
                events.append({"t": round(t, 1), "mode": "AUTO", "reason": "ramp_complete"})

        u_d = ubuf[0]
        ubuf = ubuf[1:] + [u]
        x = A * x + B * u_d
        xm = A * xm + B * u_d
        rows.append({"t": t, "y_meas": y_meas, "y_true": x, "u": u, "mode": mode})
        prev_u = u

    return rows, events


def metrics(rows):
    win = [r for r in rows if 40.0 <= r["t"] <= 70.0]
    iae = sum(abs(SP - r["y_true"]) for r in win) * DT
    max_rate = max(abs(rows[i]["u"] - rows[i - 1]["u"]) for i in range(1, len(rows)))
    violations = 0
    for i, r in enumerate(rows):
        if r["u"] < UMIN - 1e-9 or r["u"] > UMAX + 1e-9:
            violations += 1
        if i and abs(r["u"] - rows[i - 1]["u"]) > RATE + 1e-6:
            violations += 1
    return {
        "iae_40_70s": round(iae, 3),
        "min_true_output_40_70s": round(min(r["y_true"] for r in win), 3),
        "max_true_output_40_70s": round(max(r["y_true"] for r in win), 3),
        "max_abs_u_rate": round(max_rate, 3),
        "constraint_violations": violations,
    }


def main():
    naive_rows, naive_events = run(False)
    sup_rows, sup_events = run(True)
    result = {
        "case": "synthetic-sensor-bias-supervisor",
        "disclaimer": "合成仿真示例，不代表任何真实装置或工厂实测数据",
        "plant": {"type": "FOPDT", "K": K, "tau_s": TAU, "theta_s": THETA, "Ts_s": DT},
        "fault": {"window_s": list(FAULT), "sensor_bias": BIAS, "threshold": 0.25, "hysteresis": 0.12},
        "naive": {"metrics": metrics(naive_rows), "events": naive_events},
        "supervisor": {"metrics": metrics(sup_rows), "events": sup_events},
    }
    out = Path(__file__).with_name("r7_case_results.json")
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()