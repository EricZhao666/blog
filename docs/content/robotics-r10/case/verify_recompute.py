"""
Independent Recomputation Verification for Content-R10 Multi-Axis Servo Case Study.
Re-implements the plant ODE using a different numerical integrator (8-substep Heun/RK2)
and independently recomputes all metrics from scratch, verifying agreement with results_summary.json.
"""
import json
import math
import os
import sys

import numpy as np

CASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, CASE_DIR)
import simulate_multiaxis_motion as sim


def independent_sim(cfg: sim.ScenarioConfig, strategy: str) -> dict:
    """Independent 8-substep Heun (RK2) solver verifying primary RK4 simulation."""
    L = math.hypot(cfg.dx, cfg.dy)
    cos_t, sin_t = cfg.dx / L, cfg.dy / L
    dt = sim.DT

    if strategy == "A_trapezoidal":
        s_cmd, T_cmd = sim.gen_trapezoidal(L, cfg.v_max, cfg.a_max, dt)
        use_ccc = False
    elif strategy == "B_quintic":
        s_cmd, T_cmd = sim.gen_quintic(L, cfg.v_max, cfg.a_max, cfg.j_max, dt)
        use_ccc = False
    elif strategy == "C_scurve":
        s_cmd, T_cmd = sim.gen_scurve(L, cfg.v_max, cfg.a_max, cfg.j_max, dt)
        use_ccc = False
    else:
        s_base, T_base = sim.gen_scurve(L, cfg.v_max, cfg.a_max, cfg.j_max, dt)
        amps, times = sim.design_zvd_shaper(cfg.fn_design_x, cfg.zeta_design)
        s_cmd, t_delay = sim.apply_input_shaper(s_base, amps, times, dt)
        T_cmd = T_base + t_delay
        use_ccc = True

    post_steps = int(0.80 / dt)
    n_cmd = len(s_cmd)
    n_tot = n_cmd + post_steps
    x_ref = np.concatenate([s_cmd * cos_t, np.full(post_steps, cfg.dx)])
    y_ref = np.concatenate([s_cmd * sin_t, np.full(post_steps, cfg.dy)])
    vx_ref = np.gradient(x_ref, dt)
    vy_ref = np.gradient(y_ref, dt)
    ax_ref = np.gradient(vx_ref, dt)
    ay_ref = np.gradient(vy_ref, dt)

    # Plant parameters
    def plant_deriv(st, u, mm, ml, fn, zeta, bm, bl):
        wn = 2.0 * math.pi * fn
        ks = ml * wn * wn
        cs = 2.0 * zeta * ml * wn
        fs = ks * (st[0] - st[2]) + cs * (st[1] - st[3])
        return np.array([st[1], (u - bm * st[1] - fs) / mm, st[3], (fs - bl * st[3]) / ml])

    st_x = np.zeros(4)
    st_y = np.zeros(4)
    ix = iy = ic = prev_ec = 0.0
    sub = 8
    h = dt / sub
    xl = np.zeros(n_tot)
    yl = np.zeros(n_tot)
    ec = np.zeros(n_tot)

    for k in range(n_tot):
        xl[k], yl[k] = st_x[2], st_y[2]
        ec[k] = -st_x[2] * sin_t + st_y[2] * cos_t
        ex_m, ey_m = x_ref[k] - st_x[0], y_ref[k] - st_y[0]
        evx_m, evy_m = vx_ref[k] - st_x[1], vy_ref[k] - st_y[1]
        ec_m = -st_x[0] * sin_t + st_y[0] * cos_t
        dec_m = (ec_m - prev_ec) / dt if k > 0 else 0.0
        prev_ec = ec_m

        ix = max(-0.05, min(0.05, ix + ex_m * dt))
        iy = max(-0.05, min(0.05, iy + ey_m * dt))
        ux = 2.90 * ax_ref[k] + 3.15 * vx_ref[k] + 1500.0 * ex_m + 92.0 * evx_m + 380.0 * ix
        uy = 2.15 * ay_ref[k] + 2.68 * vy_ref[k] + 1750.0 * ey_m + 98.0 * evy_m + 440.0 * iy
        if use_ccc:
            ic = max(-0.02, min(0.02, ic + ec_m * dt))
            uc = 1500.0 * ec_m + 48.0 * dec_m + 620.0 * ic
            ux += uc * sin_t
            uy -= uc * cos_t
        ux = max(-cfg.u_max, min(cfg.u_max, ux))
        uy = max(-cfg.u_max, min(cfg.u_max, uy))

        for _ in range(sub):
            d1x = plant_deriv(st_x, ux, 1.10, cfg.m_load_x, cfg.fn_x, cfg.zeta_x, 2.8, 0.35)
            d2x = plant_deriv(st_x + h * d1x, ux, 1.10, cfg.m_load_x, cfg.fn_x, cfg.zeta_x, 2.8, 0.35)
            st_x = st_x + 0.5 * h * (d1x + d2x)

            d1y = plant_deriv(st_y, uy, 0.95, cfg.m_load_y, cfg.fn_y, cfg.zeta_y, 2.4, 0.28)
            d2y = plant_deriv(st_y + h * d1y, uy, 0.95, cfg.m_load_y, cfg.fn_y, cfg.zeta_y, 2.4, 0.28)
            st_y = st_y + 0.5 * h * (d1y + d2y)

    e2d = np.hypot(x_ref - xl, y_ref - yl)
    rms_track_mm = float(np.sqrt(np.mean(e2d[:n_cmd] ** 2)) * 1000.0)
    max_contour_mm = float(np.max(np.abs(ec)) * 1000.0)
    res_vib_mm = float(np.max(np.hypot(xl[n_cmd:] - cfg.dx, yl[n_cmd:] - cfg.dy)) * 1000.0)
    outside = np.where(np.hypot(xl - cfg.dx, yl - cfg.dy) > 0.00020)[0]
    t_settle = 0.0 if len(outside) == 0 else (n_tot * dt if outside[-1] == n_tot - 1 else float((outside[-1] + 1) * dt))
    return {
        "T_cmd_s": round(T_cmd, 4),
        "rms_track_err_mm": round(rms_track_mm, 3),
        "max_contour_err_mm": round(max_contour_mm, 3),
        "residual_vib_amp_mm": round(res_vib_mm, 3),
        "settling_time_s": round(t_settle, 4),
    }


def main():
    summary_path = os.path.join(CASE_DIR, "results_summary.json")
    data = json.load(open(summary_path, encoding="utf-8"))
    ref_map = {(r["scenario"], r["strategy"]): r for r in data["results"]}

    checks = []
    max_diffs = {"T_cmd_s": 0.0, "rms_track_err_mm": 0.0, "max_contour_err_mm": 0.0, "residual_vib_amp_mm": 0.0, "settling_time_s": 0.0}
    tols = {"T_cmd_s": 1e-4, "rms_track_err_mm": 0.005, "max_contour_err_mm": 0.005, "residual_vib_amp_mm": 0.005, "settling_time_s": 0.002}

    for cfg in sim.make_scenarios():
        for st in ["A_trapezoidal", "B_quintic", "C_scurve", "D_scurve_zvd_ccc"]:
            ind = independent_sim(cfg, st)
            ref = ref_map[(cfg.id, st)]
            ok = True
            diffs = {}
            for k, tol in tols.items():
                d = abs(ind[k] - ref[k])
                diffs[k] = round(d, 6)
                if d > max_diffs[k]:
                    max_diffs[k] = round(d, 6)
                if d > tol:
                    ok = False
            checks.append({"scenario": cfg.id, "strategy": st, "ok": ok, "diffs": diffs})
            assert ok, f"Mismatch on {cfg.id}/{st}: ref={ref}, ind={ind}, diffs={diffs}"

    ev_path = os.path.join(CASE_DIR, "..", "evidence", "case-recompute.json")
    os.makedirs(os.path.dirname(ev_path), exist_ok=True)
    report = {
        "phase": "Content-R10",
        "method": "Independent 8-substep Heun (RK2) vs Primary 4-substep RK4",
        "totalRunsVerified": len(checks),
        "allPassed": all(c["ok"] for c in checks),
        "maxAbsDiffs": max_diffs,
        "tolerances": tols,
    }
    with open(ev_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"RECOMPUTE PASS: {len(checks)}/{len(checks)} runs matched within tolerances. maxAbsDiffs={max_diffs}")


if __name__ == "__main__":
    main()
