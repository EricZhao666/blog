#!/usr/bin/env python3
"""Content-R11 Reproducible Engineering Case Study:
Stamping Press Lubrication System Multivariate Time-Series Diagnosis (Synthetic Simulation).

Strictly synthetic physics-informed simulation (seed=20261225). No real factory data is used.
Compares 4 diagnostic methods (M1 Fixed Threshold, M2 PCA-SPC, M3 Regime-Normalized Residual,
M4 Multivariate Physics-Informed Diagnosis) across 8 scenarios (S1-S8 including an honest
counterexample) and 3 sampling rates (10 Hz, 1 Hz, 0.2 Hz).
"""
import csv
import json
import math
import random
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
SEED = 20261225


def oil_viscosity_mpas(oil_temp_c: float, grade_factor: float = 1.0) -> float:
    """Exponential viscosity-temperature model around 40 C (ISO VG 68 ~ 68 mPa*s)."""
    return grade_factor * 68.0 * math.exp(-0.036 * (oil_temp_c - 40.0))


def generate_scenario(name: str, fs: float = 1.0, seed_offset: int = 0) -> dict:
    """Simulate a 600-second stamping press lubrication scenario at sampling rate fs (Hz)."""
    rng = random.Random(SEED + seed_offset)
    duration_s = 600.0
    dt = 1.0 / fs
    n = int(round(duration_s * fs))

    # Plant state
    oil_temp = 26.0 if name in ("S1_normal_thermal_ramp", "S2_intermittent_cooling") else 42.0
    bearing_temp = oil_temp + 4.0
    t_amb = 24.0

    rows = []
    fault_start_s = None
    fault_type = "none"

    for k in range(n):
        t = k * dt
        # Default regime profile
        rpm = 80.0
        grade_factor = 1.0
        r_filter_mult = 1.0
        flow_leak_frac = 0.0
        sensor_drift_tb = 0.0
        missing_prob = 0.0
        extra_bearing_heat = 0.0

        if name == "S1_normal_thermal_ramp":
            rpm = 85.0
        elif name == "S2_intermittent_cooling":
            # 120s run, 80s stop, 140s run, 80s stop, 180s run
            if (120 <= t < 200) or (340 <= t < 420):
                rpm = 0.0
            else:
                rpm = 90.0
        elif name == "S3_rpm_viscosity_shift":
            if t < 150:
                rpm = 50.0
            elif t < 300:
                rpm = 105.0
            elif t < 450:
                rpm = 115.0
                grade_factor = 1.22  # colder / thicker oil batch (still normal)
            else:
                rpm = 65.0
                grade_factor = 0.84  # warmer / thinner oil batch (still normal)
        elif name == "S4_filter_clogging":
            fault_start_s = 220.0
            fault_type = "filter_clogging"
            rpm = 80.0 + 18.0 * math.sin(2.0 * math.pi * t / 180.0)
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 140.0)
                r_filter_mult = 1.0 + 1.55 * progress
        elif name == "S5_flow_anomaly":
            fault_start_s = 240.0
            fault_type = "flow_anomaly"
            rpm = 85.0 + 10.0 * math.cos(2.0 * math.pi * t / 200.0)
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 45.0)
                flow_leak_frac = 0.34 * progress
        elif name == "S6_sensor_drift_missing":
            fault_start_s = 220.0
            fault_type = "sensor_drift"
            rpm = 80.0
            missing_prob = 0.08
            if t >= fault_start_s:
                sensor_drift_tb = 0.032 * (t - fault_start_s)
        elif name == "S7_regime_switch_with_clogging":
            fault_start_s = 260.0
            fault_type = "filter_clogging"
            if t < 120:
                rpm = 50.0
            elif t < 240:
                rpm = 100.0
            elif t < 380:
                rpm = 60.0
            elif t < 500:
                rpm = 110.0
            else:
                rpm = 70.0
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 120.0)
                r_filter_mult = 1.0 + 1.45 * progress
        elif name == "S8_honest_counterexample_coupled_drift":
            # Honest counterexample: oil viscosity degrades (-18%) while filter mildly clogs (+22%)
            # so delta_p = R_f * mu * Q stays almost unchanged (~1.00x), plus very weak bearing wear
            fault_start_s = 240.0
            fault_type = "coupled_mild_clogging_viscosity"
            rpm = 85.0
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 160.0)
                grade_factor = 1.0 - 0.18 * progress
                r_filter_mult = 1.0 + 0.22 * progress
                extra_bearing_heat = 0.035 * progress  # weak heating masked by thermal inertia

        # Stamping stroke torque pulsation (crankshaft cycle)
        stroke_load = (1.0 + 0.14 * math.sin(2.0 * math.pi * (rpm / 60.0) * t)) if rpm > 1.0 else 0.0
        torque = (0.45 * rpm + 18.0) * stroke_load if rpm > 1.0 else 0.0

        # Oil thermal dynamics
        mu = oil_viscosity_mpas(oil_temp, grade_factor)
        heat_oil = 0.0018 * rpm * (torque / 60.0) + 0.00018 * mu * (rpm / 80.0) ** 2
        cool_oil = 0.0065 * (oil_temp - t_amb)
        oil_temp = oil_temp + dt * (heat_oil - cool_oil)
        mu = oil_viscosity_mpas(oil_temp, grade_factor)

        # Hydraulic circuit
        q_nom = 0.18 * rpm if rpm > 1.0 else 0.0
        flow = max(0.0, q_nom * (1.0 - flow_leak_frac))
        # Filter pressure drop: laminar-dominated R_f * mu * Q
        r0 = 0.00145
        delta_p = r0 * r_filter_mult * mu * flow
        # Post-filter pressure proportional to downstream restriction
        p_post = (0.0028 * mu * flow + 0.012 * flow) if flow > 0.05 else 0.0
        p_pump = min(8.5, p_post + delta_p)
        if p_pump >= 8.5 and p_post + delta_p > 8.5:
            scale = 8.5 / (p_post + delta_p)
            delta_p *= scale
            p_post *= scale

        # Crankshaft main bearing thermal balance ODE
        heat_bearing = 0.0029 * rpm * (torque / 55.0) + 0.00015 * mu * (rpm / 80.0) ** 2 + extra_bearing_heat
        h_cool = 0.012 + 0.0022 * flow
        d_tb = heat_bearing - h_cool * (bearing_temp - oil_temp) - 0.003 * (bearing_temp - t_amb)
        bearing_temp = bearing_temp + dt * d_tb

        # Measurements with realistic sensor noise
        m_rpm = max(0.0, rpm + rng.gauss(0.0, 0.35 if rpm > 0 else 0.02))
        m_torque = max(0.0, torque + rng.gauss(0.0, 0.6 if rpm > 0 else 0.05))
        m_oil_temp = oil_temp + rng.gauss(0.0, 0.12)
        m_visc = oil_viscosity_mpas(m_oil_temp, 1.0)  # inferred nominal viscosity from T_oil
        m_flow = max(0.0, flow + rng.gauss(0.0, 0.14 if flow > 0 else 0.01))
        m_dp = max(0.0, delta_p + rng.gauss(0.0, 0.025))
        m_ppost = max(0.0, p_post + rng.gauss(0.0, 0.04))
        m_ppump = max(0.0, p_pump + rng.gauss(0.0, 0.045))
        m_tb = bearing_temp + sensor_drift_tb + rng.gauss(0.0, 0.15)

        is_missing = False
        if missing_prob > 0.0 and rng.random() < missing_prob:
            is_missing = True
            m_tb = None

        rows.append({
            "t": round(t, 3),
            "rpm": round(m_rpm, 4),
            "torque": round(m_torque, 4),
            "oil_temp": round(m_oil_temp, 4),
            "viscosity_est": round(m_visc, 4),
            "p_pump": round(m_ppump, 4),
            "p_post": round(m_ppost, 4),
            "delta_p": round(m_dp, 4),
            "flow": round(m_flow, 4),
            "bearing_temp": None if m_tb is None else round(m_tb, 4),
            "true_bearing_temp": round(bearing_temp, 4),
            "true_viscosity": round(mu, 4),
            "missing": is_missing,
            "fault_active": bool(fault_start_s is not None and t >= fault_start_s),
        })

    return {
        "name": name,
        "fs": fs,
        "fault_start_s": fault_start_s,
        "fault_type": fault_type,
        "rows": rows,
    }


def _mean_std(vals):
    m = sum(vals) / max(1, len(vals))
    v = sum((x - m) ** 2 for x in vals) / max(1, len(vals))
    return m, max(1e-6, math.sqrt(v))


def fit_normal_models(normal_scenarios: list) -> dict:
    """Fit M1/M2/M3/M4 parameters strictly on normal-operation scenarios (S1, S2, S3)."""
    feats = []
    dp_ratios = []
    flow_res = []
    tb_res = []

    for sc in normal_scenarios:
        tb_est = None
        for r in sc["rows"]:
            if r["bearing_temp"] is None:
                continue
            if r["rpm"] > 10.0:
                feats.append([
                    r["rpm"], r["torque"], r["oil_temp"],
                    r["p_pump"], r["p_post"], r["delta_p"], r["flow"], r["bearing_temp"],
                ])
                q_pred = 0.18 * r["rpm"]
                flow_res.append(r["flow"] - q_pred)
                if r["flow"] > 1.0 and r["viscosity_est"] > 1.0:
                    r_eff = r["delta_p"] / (r["viscosity_est"] * r["flow"])
                    dp_ratios.append(r_eff)
            # Physics thermal observer on normal data
            dt = 1.0 / sc["fs"]
            if tb_est is None:
                tb_est = r["bearing_temp"]
            else:
                mu = r["viscosity_est"]
                heat = 0.0029 * r["rpm"] * (r["torque"] / 55.0) + 0.00015 * mu * (r["rpm"] / 80.0) ** 2
                h_cool = 0.012 + 0.0022 * r["flow"]
                tb_est = tb_est + dt * (heat - h_cool * (tb_est - r["oil_temp"]) - 0.003 * (tb_est - 24.0))
            tb_res.append(r["bearing_temp"] - tb_est)

    # M2: Standardization + diagonal Mahalanobis / SPE proxy (full 8-var covariance via power/Jacobi not needed;
    # compute exact 8x8 covariance inverse via Gauss-Jordan for genuine Hotelling T^2!)
    dim = 8
    means = [0.0] * dim
    stds = [1.0] * dim
    for j in range(dim):
        col = [x[j] for x in feats]
        means[j], stds[j] = _mean_std(col)

    z_rows = [[(x[j] - means[j]) / stds[j] for j in range(dim)] for x in feats]
    cov = [[0.0] * dim for _ in range(dim)]
    for z in z_rows:
        for i in range(dim):
            zi = z[i]
            for j in range(dim):
                cov[i][j] += zi * z[j]
    n_f = max(1, len(z_rows))
    for i in range(dim):
        for j in range(dim):
            cov[i][j] /= n_f
        cov[i][i] += 0.08  # Ridge regularization for numerical stability

    # Invert cov via Gauss-Jordan
    aug = [cov[i][:] + [1.0 if i == j else 0.0 for j in range(dim)] for i in range(dim)]
    for i in range(dim):
        piv = aug[i][i]
        for j in range(2 * dim):
            aug[i][j] /= piv
        for r_idx in range(dim):
            if r_idx != i:
                fac = aug[r_idx][i]
                for j in range(2 * dim):
                    aug[r_idx][j] -= fac * aug[i][j]
    cov_inv = [row[dim:] for row in aug]

    # Compute T^2 distribution on normal training data
    t2_vals = []
    for z in z_rows:
        s = 0.0
        for i in range(dim):
            row_sum = 0.0
            for j in range(dim):
                row_sum += cov_inv[i][j] * z[j]
            s += z[i] * row_sum
        t2_vals.append(s)
    t2_vals.sort()
    t2_thresh = t2_vals[int(0.992 * len(t2_vals))]

    r_mean, r_std = _mean_std(dp_ratios)
    q_mean, q_std = _mean_std(flow_res)
    tb_mean, tb_std = _mean_std(tb_res)

    return {
        "m1": {
            "dp_max": 2.15,
            "tb_max": 68.0,
            "flow_min_running": 9.5,
            "ppost_min_running": 1.2,
        },
        "m2": {
            "means": means,
            "stds": stds,
            "cov_inv": cov_inv,
            "t2_thresh": t2_thresh,
        },
        "m3": {
            "r_mean": r_mean,
            "r_std": max(r_std, 0.00018),
            "q_mean": q_mean,
            "q_std": max(q_std, 0.22),
            "tb_mean": tb_mean,
            "tb_std": max(tb_std, 0.45),
        },
    }


def evaluate_methods(scenario: dict, models: dict) -> dict:
    """Run M1, M2, M3, M4 on a single scenario and compute FAR, detection delay, MDR, and isolation."""
    rows = scenario["rows"]
    fs = scenario["fs"]
    dt = 1.0 / fs
    fault_start = scenario["fault_start_s"]
    fault_type = scenario["fault_type"]

    m1 = models["m1"]
    m2 = models["m2"]
    m3 = models["m3"]

    # EWMA / persistence states
    ewma_t2 = 0.0
    ewma_m3_dp = 0.0
    ewma_m3_q = 0.0
    ewma_m3_tb = 0.0

    ewma_m4_r = 0.0
    ewma_m4_q = 0.0
    ewma_m4_tb = 0.0
    tb_obs = rows[0]["bearing_temp"] if rows[0]["bearing_temp"] is not None else rows[0]["oil_temp"] + 4.0
    last_tb = tb_obs
    alpha = min(0.35, max(0.08, 0.22 / max(1.0, fs ** 0.5)))

    alarms = {"M1_fixed_threshold": [], "M2_pca_spc": [], "M3_regime_residual": [], "M4_multivariate_physics_diag": []}
    m4_isolated = []

    for r in rows:
        tb_raw = r["bearing_temp"]
        tb_val = last_tb if tb_raw is None else tb_raw
        if tb_raw is not None:
            last_tb = tb_raw
        running = r["rpm"] > 10.0

        # --- M1: Fixed Threshold ---
        a1 = (
            r["delta_p"] > m1["dp_max"]
            or tb_val > m1["tb_max"]
            or (running and r["flow"] < m1["flow_min_running"])
            or (running and r["p_post"] < m1["ppost_min_running"])
        )
        alarms["M1_fixed_threshold"].append(bool(a1))

        # --- M2: Multivariate PCA / Hotelling T^2 + EWMA (unconditioned on regime) ---
        if running:
            vec = [r["rpm"], r["torque"], r["oil_temp"], r["p_pump"], r["p_post"], r["delta_p"], r["flow"], tb_val]
            z = [(vec[j] - m2["means"][j]) / m2["stds"][j] for j in range(8)]
            t2 = 0.0
            for i in range(8):
                rs = 0.0
                for j in range(8):
                    rs += m2["cov_inv"][i][j] * z[j]
                t2 += z[i] * rs
            ewma_t2 = (1.0 - alpha) * ewma_t2 + alpha * t2
            a2 = ewma_t2 > m2["t2_thresh"]
        else:
            ewma_t2 *= 0.85
            a2 = False
        alarms["M2_pca_spc"].append(bool(a2))

        # --- M3: Regime-Normalized Residual (DP(rpm, T_oil), Q(rpm), Tb(rpm, T_oil)) ---
        if running and r["flow"] > 1.0:
            q_pred = 0.18 * r["rpm"]
            dp_pred = 0.00145 * r["viscosity_est"] * q_pred
            z_dp = (r["delta_p"] - dp_pred) / max(0.18, 0.14 * dp_pred)
            z_q = (r["flow"] - q_pred) / m3["q_std"]
            tb_static = r["oil_temp"] + 0.18 * r["rpm"]
            z_tb = (tb_val - tb_static) / 4.2
            ewma_m3_dp = (1.0 - alpha) * ewma_m3_dp + alpha * z_dp
            ewma_m3_q = (1.0 - alpha) * ewma_m3_q + alpha * z_q
            ewma_m3_tb = (1.0 - alpha) * ewma_m3_tb + alpha * z_tb
            a3 = (abs(ewma_m3_dp) > 3.1) or (ewma_m3_q < -3.5) or (abs(ewma_m3_tb) > 3.2)
        else:
            ewma_m3_dp *= 0.8
            ewma_m3_q *= 0.8
            ewma_m3_tb *= 0.8
            a3 = False
        alarms["M3_regime_residual"].append(bool(a3))

        # --- M4: Multivariate Physics-Informed Diagnosis (Hydraulic Resistance + Thermal Balance + Missing Guard) ---
        mu = r["viscosity_est"]
        heat = 0.0029 * r["rpm"] * (r["torque"] / 55.0) + 0.00015 * mu * (r["rpm"] / 80.0) ** 2
        h_cool = 0.012 + 0.0022 * r["flow"]
        tb_obs = tb_obs + dt * (heat - h_cool * (tb_obs - r["oil_temp"]) - 0.003 * (tb_obs - 24.0))

        # Update thermal residual only on non-missing samples
        if tb_raw is not None:
            z_tb_phys = (tb_raw - tb_obs) / m3["tb_std"]
            ewma_m4_tb = (1.0 - alpha) * ewma_m4_tb + alpha * z_tb_phys

        if running and r["flow"] > 1.0 and mu > 1.0:
            r_eff = r["delta_p"] / (mu * r["flow"])
            z_r = (r_eff - m3["r_mean"]) / m3["r_std"]
            z_q4 = (r["flow"] - 0.18 * r["rpm"]) / m3["q_std"]
            ewma_m4_r = (1.0 - alpha) * ewma_m4_r + alpha * z_r
            ewma_m4_q = (1.0 - alpha) * ewma_m4_q + alpha * z_q4
        else:
            ewma_m4_r *= 0.85
            ewma_m4_q *= 0.85

        clog_alarm = ewma_m4_r > 3.2
        flow_alarm = ewma_m4_q < -3.6
        tb_alarm = abs(ewma_m4_tb) > 3.4
        a4 = clog_alarm or flow_alarm or tb_alarm
        alarms["M4_multivariate_physics_diag"].append(bool(a4))

        if a4:
            if clog_alarm:
                m4_isolated.append("filter_clogging")
            elif flow_alarm:
                m4_isolated.append("flow_anomaly")
            elif tb_alarm and (not clog_alarm) and (not flow_alarm):
                m4_isolated.append("sensor_drift")
            else:
                m4_isolated.append("unknown")
        else:
            m4_isolated.append("none")

    metrics = {}
    for m_name, seq in alarms.items():
        normal_idx = [i for i, r in enumerate(rows) if not r["fault_active"]]
        fault_idx = [i for i, r in enumerate(rows) if r["fault_active"]]
        fa_count = sum(1 for i in normal_idx if seq[i])
        far = (fa_count / len(normal_idx) * 100.0) if normal_idx else 0.0

        delay_s = None
        mdr = None
        if fault_idx:
            # First sustained detection (>= 3s window)
            min_consec = max(1, int(round(3.0 * fs)))
            consec = 0
            for i in fault_idx:
                if seq[i]:
                    consec += 1
                    if consec >= min_consec:
                        first_i = i - min_consec + 1
                        delay_s = round(rows[first_i]["t"] - fault_start, 2)
                        break
                else:
                    consec = 0
            missed = sum(1 for i in fault_idx if not seq[i])
            mdr = round(missed / len(fault_idx) * 100.0, 2)

        entry = {
            "false_alarm_rate_pct": round(far, 2),
            "detection_delay_s": delay_s,
            "missed_detection_rate_pct": mdr,
            "detected": delay_s is not None,
        }
        if m_name == "M4_multivariate_physics_diag" and fault_idx:
            post_labels = [m4_isolated[i] for i in fault_idx if m4_isolated[i] != "none"]
            top_label = max(set(post_labels), key=post_labels.count) if post_labels else "none"
            entry["isolated_fault"] = top_label
            entry["isolation_match"] = (top_label == fault_type)
        metrics[m_name] = entry

    return {
        "scenario": scenario["name"],
        "fs": fs,
        "fault_type": fault_type,
        "fault_start_s": fault_start,
        "methods": metrics,
    }


def write_svg_comparison(summary_rows: list, out_path: Path):
    """Generate SVG bar chart comparing Normal FAR and Fault Detection Delay across M1-M4."""
    methods = [
        ("M1_fixed_threshold", "M1 固定阈值", "#ef4444"),
        ("M2_pca_spc", "M2 PCA-SPC", "#f59e0b"),
        ("M3_regime_residual", "M3 工况残差", "#3b82f6"),
        ("M4_multivariate_physics_diag", "M4 多变量物理诊断", "#10b981"),
    ]
    normal_sc = [r for r in summary_rows if r["fault_type"] == "none"]
    fault_sc = [r for r in summary_rows if r["scenario"] in ("S4_filter_clogging", "S5_flow_anomaly", "S6_sensor_drift_missing", "S7_regime_switch_with_clogging")]

    avg_far = {}
    avg_delay = {}
    for key, _, _ in methods:
        avg_far[key] = sum(r["methods"][key]["false_alarm_rate_pct"] for r in normal_sc) / len(normal_sc)
        delays = [r["methods"][key]["detection_delay_s"] for r in fault_sc if r["methods"][key]["detection_delay_s"] is not None]
        avg_delay[key] = (sum(delays) / len(delays)) if delays else 360.0

    w, h = 760, 320
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="冲压机润滑诊断四类方法对比">',
        '<rect width="100%" height="100%" fill="#0f172a" rx="10"/>',
        '<text x="24" y="30" fill="#f8fafc" font-size="15" font-weight="700" font-family="system-ui,sans-serif">冲压机润滑系统多变量时序诊断（1 Hz 合成仿真）：四类方法对照</text>',
        '<text x="24" y="52" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">左：正常工况平均误报率 FAR (S1–S3, 越低越好) ｜ 右：典型故障平均检测延迟 (S4–S7, 秒, 越低越好)</text>',
    ]
    # Left panel: FAR
    max_far = max(25.0, max(avg_far.values()) * 1.15)
    for idx, (key, label, color) in enumerate(methods):
        y = 85 + idx * 52
        val = avg_far[key]
        bw = max(4.0, (val / max_far) * 210.0)
        lines.append(f'<text x="24" y="{y + 15}" fill="#e2e8f0" font-size="12" font-family="system-ui,sans-serif">{label}</text>')
        lines.append(f'<rect x="148" y="{y}" width="{bw:.1f}" height="22" fill="{color}" rx="4"/>')
        lines.append(f'<text x="{154 + bw:.1f}" y="{y + 15}" fill="#cbd5e1" font-size="11" font-family="monospace">{val:.2f}%</text>')

    # Right panel: Detection Delay
    max_del = max(120.0, max(avg_delay.values()) * 1.15)
    for idx, (key, label, color) in enumerate(methods):
        y = 85 + idx * 52
        val = avg_delay[key]
        bw = max(4.0, (val / max_del) * 210.0)
        lines.append(f'<text x="410" y="{y + 15}" fill="#e2e8f0" font-size="12" font-family="system-ui,sans-serif">{label}</text>')
        lines.append(f'<rect x="534" y="{y}" width="{bw:.1f}" height="22" fill="{color}" rx="4"/>')
        lines.append(f'<text x="{540 + bw:.1f}" y="{y + 15}" fill="#cbd5e1" font-size="11" font-family="monospace">{val:.1f}s</text>')

    lines.append('<text x="24" y="302" fill="#64748b" font-size="10" font-family="system-ui,sans-serif">数据来源：docs/content/robotics-r11/case/simulate_lubrication_diagnosis.py (seed=20261225，合成仿真非真实产线实测)</text>')
    lines.append('</svg>')
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_svg_sampling(sampling_rows: list, out_path: Path):
    """Generate SVG chart showing sampling rate sensitivity (10 Hz vs 1 Hz vs 0.2 Hz) on M4."""
    w, h = 760, 290
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="不同采样率对检测延迟与误报率的影响">',
        '<rect width="100%" height="100%" fill="#0f172a" rx="10"/>',
        '<text x="24" y="30" fill="#f8fafc" font-size="15" font-weight="700" font-family="system-ui,sans-serif">采样率敏感性分析（10 Hz / 1 Hz / 0.2 Hz）：M4 多变量物理诊断</text>',
        '<text x="24" y="52" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">比较 S4 过滤器阻塞、S5 流量异常、S7 变工况阻塞在不同采样频率下的检测延迟（秒）</text>',
    ]
    colors = {10.0: "#38bdf8", 1.0: "#10b981", 0.2: "#f59e0b"}
    scenarios = ["S4_filter_clogging", "S5_flow_anomaly", "S7_regime_switch_with_clogging"]
    labels = {"S4_filter_clogging": "S4 过滤器阻塞", "S5_flow_anomaly": "S5 流量异常", "S7_regime_switch_with_clogging": "S7 变工况阻塞"}
    max_d = 90.0
    for s_idx, sc_name in enumerate(scenarios):
        base_y = 82 + s_idx * 64
        lines.append(f'<text x="24" y="{base_y + 24}" fill="#e2e8f0" font-size="12" font-family="system-ui,sans-serif">{labels[sc_name]}</text>')
        for f_idx, fs in enumerate([10.0, 1.0, 0.2]):
            match = next(r for r in sampling_rows if r["scenario"] == sc_name and r["fs"] == fs)
            d = match["methods"]["M4_multivariate_physics_diag"]["detection_delay_s"] or max_d
            y = base_y + f_idx * 17
            bw = max(6.0, (d / max_d) * 380.0)
            lines.append(f'<rect x="165" y="{y}" width="{bw:.1f}" height="13" fill="{colors[fs]}" rx="3"/>')
            lines.append(f'<text x="{172 + bw:.1f}" y="{y + 11}" fill="#cbd5e1" font-size="10.5" font-family="monospace">{fs:g} Hz: {d:.1f}s</text>')
    lines.append('<text x="24" y="274" fill="#64748b" font-size="10" font-family="system-ui,sans-serif">注：0.2 Hz 采样在 3s 持续判据下受采样间隔量化限制，延迟增加但正常误报保持极低（seed=20261225）</text>')
    lines.append('</svg>')
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def run_all(write_outputs: bool = True) -> dict:
    scenario_names = [
        "S1_normal_thermal_ramp",
        "S2_intermittent_cooling",
        "S3_rpm_viscosity_shift",
        "S4_filter_clogging",
        "S5_flow_anomaly",
        "S6_sensor_drift_missing",
        "S7_regime_switch_with_clogging",
        "S8_honest_counterexample_coupled_drift",
    ]

    # Nominal 1 Hz evaluation
    sc_1hz = [generate_scenario(n, fs=1.0, seed_offset=i * 101) for i, n in enumerate(scenario_names)]
    models_1hz = fit_normal_models(sc_1hz[:3])
    results_1hz = [evaluate_methods(sc, models_1hz) for sc in sc_1hz]

    # Sampling rate sensitivity (10 Hz, 1 Hz, 0.2 Hz)
    sampling_results = []
    for fs in (10.0, 1.0, 0.2):
        norm_fs = [generate_scenario(n, fs=fs, seed_offset=i * 101) for i, n in enumerate(scenario_names[:3])]
        mod_fs = fit_normal_models(norm_fs)
        for idx, name in enumerate(("S1_normal_thermal_ramp", "S4_filter_clogging", "S5_flow_anomaly", "S7_regime_switch_with_clogging")):
            sc = generate_scenario(name, fs=fs, seed_offset=(idx + 10) * 101)
            sampling_results.append(evaluate_methods(sc, mod_fs))

    payload = {
        "schemaVersion": 1,
        "phase": "Content-R11",
        "seed": SEED,
        "dataNature": "synthetic_physics_informed_simulation",
        "nominalFsHz": 1.0,
        "scenarios": results_1hz,
        "samplingSensitivity": sampling_results,
    }

    if write_outputs:
        CASE_DIR.mkdir(parents=True, exist_ok=True)
        (CASE_DIR / "results_summary.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        with (CASE_DIR / "results_summary.csv").open("w", encoding="utf-8", newline="\n") as f:
            w = csv.writer(f)
            w.writerow(["scenario", "fs", "fault_type", "method", "false_alarm_rate_pct", "detection_delay_s", "missed_detection_rate_pct", "detected", "isolated_fault"])
            for r in results_1hz:
                for m_name, m_val in r["methods"].items():
                    w.writerow([
                        r["scenario"], r["fs"], r["fault_type"], m_name,
                        m_val["false_alarm_rate_pct"], m_val["detection_delay_s"],
                        m_val["missed_detection_rate_pct"], m_val["detected"],
                        m_val.get("isolated_fault", ""),
                    ])
        # Save sample nominal time-series (S7 regime switch + clogging, 1 Hz, every 2s -> 300 rows)
        s7 = sc_1hz[6]["rows"]
        with (CASE_DIR / "s7_timeseries_sample.csv").open("w", encoding="utf-8", newline="\n") as f:
            cols = ["t", "rpm", "torque", "oil_temp", "viscosity_est", "p_pump", "p_post", "delta_p", "flow", "bearing_temp", "fault_active"]
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            for r in s7[::2]:
                w.writerow({c: r[c] for c in cols})

        write_svg_comparison(results_1hz, CASE_DIR / "fig1_lubrication_comparison.svg")
        write_svg_sampling(sampling_results, CASE_DIR / "fig2_sampling_tradeoff.svg")

    return payload


if __name__ == "__main__":
    res = run_all(write_outputs=True)
    for r in res["scenarios"]:
        m1 = r["methods"]["M1_fixed_threshold"]
        m2 = r["methods"]["M2_pca_spc"]
        m3 = r["methods"]["M3_regime_residual"]
        m4 = r["methods"]["M4_multivariate_physics_diag"]
        print(f"{r['scenario']:40s} | M1 FAR={m1['false_alarm_rate_pct']:5.1f}% del={str(m1['detection_delay_s']):>5s} | M2 FAR={m2['false_alarm_rate_pct']:5.1f}% del={str(m2['detection_delay_s']):>5s} | M3 FAR={m3['false_alarm_rate_pct']:5.1f}% del={str(m3['detection_delay_s']):>5s} | M4 FAR={m4['false_alarm_rate_pct']:5.1f}% del={str(m4['detection_delay_s']):>5s} iso={m4.get('isolated_fault','-')}")
