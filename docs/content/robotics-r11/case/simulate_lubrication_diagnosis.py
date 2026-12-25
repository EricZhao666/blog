#!/usr/bin/env python3
"""Content-R11-R Reproducible Engineering Case Study:
Stamping Press Lubrication System Multivariate Time-Series Diagnosis (Synthetic Simulation).

Strictly synthetic physics-informed simulation. No real factory or enterprise data is used.

Key engineering properties (remediated in Content-R11-R):
1. Physical viscosity units: distinguishes ISO VG 68 nominal kinematic viscosity
   nu_40 = 68.0 mm^2/s at 40 C, synthetic oil density rho(T) in g/cm^3, and dynamic
   viscosity mu(T) = rho(T) * nu(T) in mPa*s (synthetic exponential approximation, NOT
   a calibrated commercial ISO VG 68 ASTM D341 curve).
2. Honest method naming matching actual implementations:
   - M1_fixed_threshold: Fixed threshold
   - M2_reg_mahalanobis_ewma: Regularized Mahalanobis distance + EWMA
   - M3_regime_residual_ewma: Regime-normalized residual + EWMA
   - M4_multivariate_physics_ewma_rules: Multivariate physics residual + EWMA + rule attribution
3. Strict disjoint split:
   - TRAIN_SEEDS = [10001, 10002] (normal S1-S3) -> parameter fitting
   - CALIB_SEEDS = [20001, 20002] (normal S1-S3) -> threshold calibration & freeze
   - TEST_SEEDS  = [30001, 30002, 30003, 30004, 30005] -> independent multi-seed evaluation
4. Ideal model-matched baseline + physical parameter mismatch (S9, S11) + genuine bearing
   overheating (S10) + honest coupled counterexample (S8). Single bearing thermocouple cannot
   distinguish sensor drift from real bearing overheating -> M4 outputs
   'thermal_residual_ambiguous' rather than forcing 'sensor_drift'.
5. Fair sampling-rate comparison (10 Hz, 1 Hz, 0.2 Hz): derived from the SAME 10 Hz latent
   physical trajectory with causal anti-aliasing boxcar decimation, unified physical EWMA time
   constant alpha = 1 - exp(-dt / tau), and timestamp-based sustained alarm persistence.
6. Exports deterministic gzipped pointwise alarm & attribution evidence for independent audit.
"""
import csv
import gzip
import io
import json
import math
import random
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent

TRAIN_SEEDS = [10001, 10002]
CALIB_SEEDS = [20001, 20002]
TEST_SEEDS = [30001, 30002, 30003, 30004, 30005]
BASE_FS_HZ = 10.0
NOMINAL_FS_HZ = 1.0
DURATION_S = 600.0
EWMA_TAU_S = 4.0
DECAY_TAU_S = 10.0
PERSIST_DURATION_S = 3.0

# Synthetic physical model constants (nominal observer values)
ISO_VG68_NU40_MM2S = 68.0      # Nominal kinematic viscosity at 40 C (mm^2/s, cSt)
RHO40_G_CM3 = 0.875            # Synthetic oil density at 40 C (g/cm^3 = 875 kg/m^3)
RHO_THERMAL_COEFF = 0.00065    # Synthetic density thermal slope (g/(cm^3 * C))
VISC_EXP_BETA = 0.036          # Synthetic exponential viscosity-temp slope (1/C), NOT commercial ASTM D341
R0_FILTER_NOM = 0.00166        # Adjusted for mu(40 C) = 59.50 mPa*s (0.00166 * 59.50 = 0.09877)
K_POST_VISC_NOM = 0.00320      # Downstream viscous restriction coeff (bar / (mPa*s * L/min))
K_POST_INERT_NOM = 0.0120
K_HEAT_BEARING_MECH = 0.00290
K_HEAT_BEARING_VISC = 0.00017  # Adjusted for dynamic viscosity mu in mPa*s
H_COOL_BASE = 0.0120
H_COOL_FLOW = 0.0022
H_AMB_NOM = 0.0030
T_AMB_NOM = 24.0
Q_PER_RPM_NOM = 0.18

METHODS = [
    ("M1_fixed_threshold", "M1 固定阈值", "#ef4444"),
    ("M2_reg_mahalanobis_ewma", "M2 正则化Mahalanobis+EWMA", "#f59e0b"),
    ("M3_regime_residual_ewma", "M3 工况归一化残差+EWMA", "#3b82f6"),
    ("M4_multivariate_physics_ewma_rules", "M4 多变量物理残差+EWMA+规则归因", "#10b981"),
]

NORMAL_SCENARIOS = [
    "S1_normal_thermal_ramp",
    "S2_intermittent_cooling",
    "S3_rpm_viscosity_shift",
]

ALL_SCENARIOS = [
    "S1_normal_thermal_ramp",
    "S2_intermittent_cooling",
    "S3_rpm_viscosity_shift",
    "S4_filter_clogging",
    "S5_flow_anomaly",
    "S6_sensor_drift_missing",
    "S7_regime_switch_with_clogging",
    "S8_honest_counterexample_coupled_drift",
    "S9_model_mismatch_normal",
    "S10_real_bearing_overheat",
    "S11_mismatched_filter_clogging",
]


def oil_density_g_cm3(oil_temp_c: float) -> float:
    """Synthetic linear oil density approximation in g/cm^3 around 40 C."""
    rho = RHO40_G_CM3 - RHO_THERMAL_COEFF * (oil_temp_c - 40.0)
    return min(0.95, max(0.80, rho))


def oil_kinematic_viscosity_mm2s(oil_temp_c: float, grade_factor: float = 1.0, beta: float = VISC_EXP_BETA) -> float:
    """Synthetic exponential kinematic viscosity nu(T) in mm^2/s (cSt).
    ISO VG 68 has nominal kinematic viscosity nu_40 = 68.0 mm^2/s at 40 C.
    NOTE: This exponential formula is a synthetic approximation, not a commercial ISO VG 68 calibration curve.
    """
    return grade_factor * ISO_VG68_NU40_MM2S * math.exp(-beta * (oil_temp_c - 40.0))


def oil_dynamic_viscosity_mpas(oil_temp_c: float, grade_factor: float = 1.0, beta: float = VISC_EXP_BETA) -> float:
    """Dynamic viscosity mu(T) = rho(T) * nu(T) in mPa*s (cP).
    Dimensional check: (g/cm^3) * (mm^2/s) = (10^3 kg/m^3) * (10^-6 m^2/s) = 10^-3 Pa*s = 1 mPa*s.
    At 40 C (grade_factor=1.0): nu=68.0 mm^2/s, rho=0.875 g/cm^3 -> mu=59.50 mPa*s.
    """
    return oil_density_g_cm3(oil_temp_c) * oil_kinematic_viscosity_mm2s(oil_temp_c, grade_factor=grade_factor, beta=beta)


def ewma_alpha(dt: float, tau: float = EWMA_TAU_S) -> float:
    """Physical time-constant EWMA smoothing factor: alpha = 1 - exp(-dt / tau)."""
    if dt <= 0.0:
        return 0.0
    if tau <= 0.0:
        return 1.0
    return 1.0 - math.exp(-dt / tau)


def simulate_latent_10hz(name: str, seed: int) -> dict:
    """Generate the underlying 10 Hz continuous-like latent physical trajectory for a scenario."""
    rng = random.Random(seed)
    dt = 1.0 / BASE_FS_HZ
    n = int(round(DURATION_S * BASE_FS_HZ))

    # Plant parameters (nominal unless scenario introduces physical parameter mismatch)
    heat_mult = 1.0
    cool_mult = 1.0
    t_amb = T_AMB_NOM
    visc_beta = VISC_EXP_BETA
    r0_filter = R0_FILTER_NOM
    if name == "S9_model_mismatch_normal":
        # Normal operation with realistic observer-vs-plant parameter mismatch
        heat_mult = 1.10
        cool_mult = 0.92
        t_amb = T_AMB_NOM + 4.0
        visc_beta = VISC_EXP_BETA * 0.92
    elif name == "S11_mismatched_filter_clogging":
        # Filter clogging under moderate physical parameter mismatch
        heat_mult = 1.08
        cool_mult = 0.94
        t_amb = T_AMB_NOM + 3.0
        visc_beta = VISC_EXP_BETA * 0.94

    # Small seed-dependent initial condition variation for realistic independence
    oil_temp = (26.0 if name in ("S1_normal_thermal_ramp", "S2_intermittent_cooling") else 42.0) + rng.gauss(0.0, 0.4)
    bearing_temp = oil_temp + 4.0 + rng.gauss(0.0, 0.25)

    fault_start_s = None
    fault_type = "none"
    missing_prob = 0.0
    if name == "S4_filter_clogging":
        fault_start_s = 220.0
        fault_type = "filter_clogging"
    elif name == "S5_flow_anomaly":
        fault_start_s = 240.0
        fault_type = "flow_anomaly"
    elif name == "S6_sensor_drift_missing":
        fault_start_s = 220.0
        fault_type = "sensor_drift"
        missing_prob = 0.08
    elif name == "S7_regime_switch_with_clogging":
        fault_start_s = 260.0
        fault_type = "filter_clogging"
    elif name == "S8_honest_counterexample_coupled_drift":
        fault_start_s = 240.0
        fault_type = "coupled_mild_clogging_viscosity"
    elif name == "S10_real_bearing_overheat":
        fault_start_s = 230.0
        fault_type = "thermal_anomaly"
    elif name == "S11_mismatched_filter_clogging":
        fault_start_s = 240.0
        fault_type = "filter_clogging"

    latent = []
    # Small process disturbance AR(1) for realistic plant variability across seeds
    rpm_dist = 0.0
    for k in range(n):
        t = k * dt
        rpm_dist = 0.95 * rpm_dist + rng.gauss(0.0, 0.06)

        rpm = 80.0
        grade_factor = 1.0
        r_filter_mult = 1.0
        flow_leak_frac = 0.0
        sensor_drift_tb = 0.0
        extra_bearing_heat = 0.0

        if name == "S1_normal_thermal_ramp":
            rpm = 85.0
        elif name == "S2_intermittent_cooling":
            if (120.0 <= t < 200.0) or (340.0 <= t < 420.0):
                rpm = 0.0
            else:
                rpm = 90.0
        elif name == "S3_rpm_viscosity_shift":
            if t < 150.0:
                rpm = 50.0
            elif t < 300.0:
                rpm = 105.0
            elif t < 450.0:
                rpm = 115.0
                grade_factor = 1.18
            else:
                rpm = 65.0
                grade_factor = 0.86
        elif name == "S4_filter_clogging":
            rpm = 80.0 + 18.0 * math.sin(2.0 * math.pi * t / 180.0)
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 140.0)
                r_filter_mult = 1.0 + 1.55 * progress
        elif name == "S5_flow_anomaly":
            rpm = 85.0 + 10.0 * math.cos(2.0 * math.pi * t / 200.0)
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 45.0)
                flow_leak_frac = 0.34 * progress
        elif name == "S6_sensor_drift_missing":
            rpm = 80.0
            if t >= fault_start_s:
                sensor_drift_tb = 0.032 * (t - fault_start_s)
        elif name == "S7_regime_switch_with_clogging":
            if t < 120.0:
                rpm = 50.0
            elif t < 240.0:
                rpm = 100.0
            elif t < 380.0:
                rpm = 60.0
            elif t < 500.0:
                rpm = 110.0
            else:
                rpm = 70.0
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 120.0)
                r_filter_mult = 1.0 + 1.45 * progress
        elif name == "S8_honest_counterexample_coupled_drift":
            rpm = 85.0
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 160.0)
                grade_factor = 1.0 - 0.18 * progress
                r_filter_mult = 1.0 + 0.22 * progress
                extra_bearing_heat = 0.035 * progress
        elif name == "S9_model_mismatch_normal":
            rpm = 78.0 + 15.0 * math.sin(2.0 * math.pi * t / 240.0)
        elif name == "S10_real_bearing_overheat":
            rpm = 82.0 + 8.0 * math.sin(2.0 * math.pi * t / 200.0)
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 100.0)
                extra_bearing_heat = 0.38 * progress  # real bearing friction overheating
        elif name == "S11_mismatched_filter_clogging":
            rpm = 80.0 + 16.0 * math.sin(2.0 * math.pi * t / 180.0)
            if t >= fault_start_s:
                progress = min(1.0, (t - fault_start_s) / 130.0)
                r_filter_mult = 1.0 + 1.50 * progress

        if rpm > 1.0:
            rpm = max(5.0, rpm + rpm_dist)

        stroke_load = (1.0 + 0.14 * math.sin(2.0 * math.pi * (rpm / 60.0) * t)) if rpm > 1.0 else 0.0
        torque = (0.45 * rpm + 18.0) * stroke_load if rpm > 1.0 else 0.0

        nu = oil_kinematic_viscosity_mm2s(oil_temp, grade_factor=grade_factor, beta=visc_beta)
        rho = oil_density_g_cm3(oil_temp)
        mu = rho * nu

        heat_oil = 0.0018 * rpm * (torque / 60.0) + 0.000205 * mu * (rpm / 80.0) ** 2
        cool_oil = 0.0065 * (oil_temp - t_amb)
        oil_temp = oil_temp + dt * (heat_oil - cool_oil)

        nu = oil_kinematic_viscosity_mm2s(oil_temp, grade_factor=grade_factor, beta=visc_beta)
        rho = oil_density_g_cm3(oil_temp)
        mu = rho * nu

        q_nom = Q_PER_RPM_NOM * rpm if rpm > 1.0 else 0.0
        flow = max(0.0, q_nom * (1.0 - flow_leak_frac))
        delta_p = r0_filter * r_filter_mult * mu * flow
        p_post = (K_POST_VISC_NOM * mu * flow + K_POST_INERT_NOM * flow) if flow > 0.05 else 0.0
        p_pump = min(8.5, p_post + delta_p)
        if p_pump >= 8.5 and (p_post + delta_p) > 8.5:
            scale = 8.5 / (p_post + delta_p)
            delta_p *= scale
            p_post *= scale

        heat_bearing = heat_mult * (
            K_HEAT_BEARING_MECH * rpm * (torque / 55.0) + K_HEAT_BEARING_VISC * mu * (rpm / 80.0) ** 2
        ) + extra_bearing_heat
        h_cool = cool_mult * (H_COOL_BASE + H_COOL_FLOW * flow)
        d_tb = heat_bearing - h_cool * (bearing_temp - oil_temp) - H_AMB_NOM * (bearing_temp - t_amb)
        bearing_temp = bearing_temp + dt * d_tb

        latent.append({
            "t": round(t, 3),
            "rpm": rpm,
            "torque": torque,
            "oil_temp": oil_temp,
            "true_nu_mm2s": nu,
            "true_rho_g_cm3": rho,
            "true_mu_mpas": mu,
            "p_pump": p_pump,
            "p_post": p_post,
            "delta_p": delta_p,
            "flow": flow,
            "true_bearing_temp": bearing_temp,
            "sensor_drift_tb": sensor_drift_tb,
            "fault_active": bool(fault_start_s is not None and t >= fault_start_s),
        })

    return {
        "name": name,
        "seed": seed,
        "base_fs": BASE_FS_HZ,
        "fault_start_s": fault_start_s,
        "fault_type": fault_type,
        "missing_prob": missing_prob,
        "latent": latent,
    }


def sample_from_latent(
    latent_pkg: dict,
    fs: float,
    noise_seed: int,
    anti_aliasing: bool = True,
    noise_scale: float = 1.0,
) -> dict:
    """Derive a sampled measurement stream at fs (10, 1, or 0.2 Hz) from the 10 Hz latent process.
    Applies causal boxcar anti-aliasing over the decimation window when anti_aliasing=True, then adds
    independent sensor measurement noise at the target sampling rate.
    """
    decim = int(round(latent_pkg["base_fs"] / fs))
    assert abs(latent_pkg["base_fs"] / decim - fs) < 1e-9, f"Unsupported fs={fs}"
    latent = latent_pkg["latent"]
    rng = random.Random(noise_seed)
    missing_prob = latent_pkg["missing_prob"]

    keys = ("rpm", "torque", "oil_temp", "p_pump", "p_post", "delta_p", "flow", "true_bearing_temp", "sensor_drift_tb")
    rows = []
    for idx in range(0, len(latent), decim):
        if anti_aliasing and decim > 1:
            start = max(0, idx - decim + 1)
            win = latent[start : idx + 1]
            agg = {k: sum(x[k] for x in win) / len(win) for k in keys}
        else:
            agg = {k: latent[idx][k] for k in keys}

        pt = latent[idx]
        rpm = agg["rpm"]
        flow = agg["flow"]

        m_rpm = max(0.0, rpm + rng.gauss(0.0, noise_scale * (0.35 if rpm > 0.5 else 0.02)))
        m_torque = max(0.0, agg["torque"] + rng.gauss(0.0, noise_scale * (0.60 if rpm > 0.5 else 0.05)))
        m_oil_temp = agg["oil_temp"] + rng.gauss(0.0, noise_scale * 0.12)
        m_nu_est = oil_kinematic_viscosity_mm2s(m_oil_temp, grade_factor=1.0, beta=VISC_EXP_BETA)
        m_rho_est = oil_density_g_cm3(m_oil_temp)
        m_mu_est = m_rho_est * m_nu_est
        m_flow = max(0.0, flow + rng.gauss(0.0, noise_scale * (0.14 if flow > 0.05 else 0.01)))
        m_dp = max(0.0, agg["delta_p"] + rng.gauss(0.0, noise_scale * 0.025))
        m_ppost = max(0.0, agg["p_post"] + rng.gauss(0.0, noise_scale * 0.04))
        m_ppump = max(0.0, agg["p_pump"] + rng.gauss(0.0, noise_scale * 0.045))
        m_tb = agg["true_bearing_temp"] + agg["sensor_drift_tb"] + rng.gauss(0.0, noise_scale * 0.15)

        is_missing = False
        if missing_prob > 0.0 and rng.random() < missing_prob:
            is_missing = True
            m_tb = None

        rows.append({
            "t": pt["t"],
            "rpm": round(m_rpm, 4),
            "torque": round(m_torque, 4),
            "oil_temp": round(m_oil_temp, 4),
            "nu_est_mm2s": round(m_nu_est, 4),
            "rho_est_g_cm3": round(m_rho_est, 5),
            "mu_est_mpas": round(m_mu_est, 4),
            "p_pump": round(m_ppump, 4),
            "p_post": round(m_ppost, 4),
            "delta_p": round(m_dp, 4),
            "flow": round(m_flow, 4),
            "bearing_temp": None if m_tb is None else round(m_tb, 4),
            "true_bearing_temp": round(pt["true_bearing_temp"], 4),
            "true_nu_mm2s": round(pt["true_nu_mm2s"], 4),
            "true_mu_mpas": round(pt["true_mu_mpas"], 4),
            "missing": is_missing,
            "fault_active": pt["fault_active"],
        })

    return {
        "name": latent_pkg["name"],
        "seed": latent_pkg["seed"],
        "fs": fs,
        "anti_aliasing": anti_aliasing,
        "noise_scale": noise_scale,
        "fault_start_s": latent_pkg["fault_start_s"],
        "fault_type": latent_pkg["fault_type"],
        "rows": rows,
    }


def _mean_std(vals: list) -> tuple:
    m = sum(vals) / max(1, len(vals))
    v = sum((x - m) ** 2 for x in vals) / max(1, len(vals))
    return m, max(1e-6, math.sqrt(v))


def _quantile(vals: list, q: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, int(math.floor(q * (len(s) - 1)))))
    return s[idx]


def _compute_m2_t2(r: dict, tb_val: float, m2: dict) -> float:
    vec = [r["rpm"], r["torque"], r["oil_temp"], r["p_pump"], r["p_post"], r["delta_p"], r["flow"], tb_val]
    z = [(vec[j] - m2["means"][j]) / m2["stds"][j] for j in range(8)]
    t2 = 0.0
    for i in range(8):
        rs = 0.0
        for j in range(8):
            rs += m2["cov_inv"][i][j] * z[j]
        t2 += z[i] * rs
    return t2


def fit_and_calibrate_models(
    train_scenarios: list,
    calib_scenarios: list,
    ewma_tau_s: float = EWMA_TAU_S,
) -> dict:
    """Step 1: Fit parameters strictly on TRAIN_SEEDS normal data.
    Step 2: Freeze thresholds strictly on independent CALIB_SEEDS normal data.
    Test data is never seen during fitting or threshold calibration.
    """
    feats = []
    dp_ratios = []
    flow_res = []
    tb_res = []
    m3_dp_res = []
    m3_tb_res = []

    for sc in train_scenarios:
        dt = 1.0 / sc["fs"]
        tb_est = None
        for r in sc["rows"]:
            if r["bearing_temp"] is None:
                continue
            if r["rpm"] > 10.0:
                feats.append([
                    r["rpm"], r["torque"], r["oil_temp"],
                    r["p_pump"], r["p_post"], r["delta_p"], r["flow"], r["bearing_temp"],
                ])
                q_pred = Q_PER_RPM_NOM * r["rpm"]
                flow_res.append(r["flow"] - q_pred)
                dp_pred = R0_FILTER_NOM * r["mu_est_mpas"] * q_pred
                m3_dp_res.append((r["delta_p"] - dp_pred) / max(0.18, 0.14 * dp_pred))
                tb_static = r["oil_temp"] + 0.18 * r["rpm"]
                m3_tb_res.append(r["bearing_temp"] - tb_static)
                if r["flow"] > 1.0 and r["mu_est_mpas"] > 1.0:
                    dp_ratios.append(r["delta_p"] / (r["mu_est_mpas"] * r["flow"]))
            if tb_est is None:
                tb_est = r["bearing_temp"]
            else:
                mu = r["mu_est_mpas"]
                heat = K_HEAT_BEARING_MECH * r["rpm"] * (r["torque"] / 55.0) + K_HEAT_BEARING_VISC * mu * (r["rpm"] / 80.0) ** 2
                h_cool = H_COOL_BASE + H_COOL_FLOW * r["flow"]
                tb_est = tb_est + dt * (heat - h_cool * (tb_est - r["oil_temp"]) - H_AMB_NOM * (tb_est - T_AMB_NOM))
            tb_res.append(r["bearing_temp"] - tb_est)

    dim = 8
    means = [0.0] * dim
    stds = [1.0] * dim
    for j in range(dim):
        means[j], stds[j] = _mean_std([x[j] for x in feats])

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
        cov[i][i] += 0.08  # Ridge regularization

    # Gauss-Jordan inverse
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

    r_mean, r_std = _mean_std(dp_ratios)
    q_mean, q_std = _mean_std(flow_res)
    tb_mean, tb_std = _mean_std(tb_res)
    m3_tb_mean, m3_tb_std = _mean_std(m3_tb_res)

    base_m2 = {"means": means, "stds": stds, "cov_inv": cov_inv}
    base_res = {
        "r_mean": r_mean,
        "r_std": max(r_std, 0.00018),
        "q_mean": q_mean,
        "q_std": max(q_std, 0.22),
        "tb_mean": tb_mean,
        "tb_std": max(tb_std, 0.40),
        "m3_tb_mean": m3_tb_mean,
        "m3_tb_std": max(m3_tb_std, 2.5),
    }

    # Step 2: Calibrate EWMA thresholds strictly on independent calibration set (CALIB_SEEDS)
    cal_t2 = []
    cal_m3_dp = []
    cal_m3_q = []
    cal_m3_tb = []
    cal_m4_r = []
    cal_m4_q = []
    cal_m4_tb = []

    for sc in calib_scenarios:
        dt = 1.0 / sc["fs"]
        alpha = ewma_alpha(dt, ewma_tau_s)
        decay = math.exp(-dt / DECAY_TAU_S)
        ewma_t2 = 0.0
        ewma_m3_dp = 0.0
        ewma_m3_q = 0.0
        ewma_m3_tb = 0.0
        ewma_m4_r = 0.0
        ewma_m4_q = 0.0
        ewma_m4_tb = 0.0
        tb_obs = sc["rows"][0]["bearing_temp"] if sc["rows"][0]["bearing_temp"] is not None else sc["rows"][0]["oil_temp"] + 4.0
        last_tb = tb_obs

        for r in sc["rows"]:
            tb_raw = r["bearing_temp"]
            tb_val = last_tb if tb_raw is None else tb_raw
            if tb_raw is not None:
                last_tb = tb_raw
            running = r["rpm"] > 10.0

            if running:
                t2 = _compute_m2_t2(r, tb_val, base_m2)
                ewma_t2 = (1.0 - alpha) * ewma_t2 + alpha * t2
                cal_t2.append(ewma_t2)
            else:
                ewma_t2 *= decay

            if running and r["flow"] > 1.0:
                q_pred = Q_PER_RPM_NOM * r["rpm"]
                dp_pred = R0_FILTER_NOM * r["mu_est_mpas"] * q_pred
                z_dp = (r["delta_p"] - dp_pred) / max(0.18, 0.14 * dp_pred)
                z_q = (r["flow"] - q_pred) / base_res["q_std"]
                tb_static = r["oil_temp"] + 0.18 * r["rpm"]
                z_tb = (tb_val - tb_static - base_res["m3_tb_mean"]) / base_res["m3_tb_std"]
                ewma_m3_dp = (1.0 - alpha) * ewma_m3_dp + alpha * z_dp
                ewma_m3_q = (1.0 - alpha) * ewma_m3_q + alpha * z_q
                ewma_m3_tb = (1.0 - alpha) * ewma_m3_tb + alpha * z_tb
                cal_m3_dp.append(abs(ewma_m3_dp))
                cal_m3_q.append(-ewma_m3_q)
                cal_m3_tb.append(abs(ewma_m3_tb))
            else:
                ewma_m3_dp *= decay
                ewma_m3_q *= decay
                ewma_m3_tb *= decay

            mu = r["mu_est_mpas"]
            heat = K_HEAT_BEARING_MECH * r["rpm"] * (r["torque"] / 55.0) + K_HEAT_BEARING_VISC * mu * (r["rpm"] / 80.0) ** 2
            h_cool = H_COOL_BASE + H_COOL_FLOW * r["flow"]
            tb_obs = tb_obs + dt * (heat - h_cool * (tb_obs - r["oil_temp"]) - H_AMB_NOM * (tb_obs - T_AMB_NOM))
            if tb_raw is not None:
                z_tb_phys = (tb_raw - tb_obs - base_res["tb_mean"]) / base_res["tb_std"]
                ewma_m4_tb = (1.0 - alpha) * ewma_m4_tb + alpha * z_tb_phys
                cal_m4_tb.append(abs(ewma_m4_tb))

            if running and r["flow"] > 1.0 and mu > 1.0:
                r_eff = r["delta_p"] / (mu * r["flow"])
                z_r = (r_eff - base_res["r_mean"]) / base_res["r_std"]
                z_q4 = (r["flow"] - Q_PER_RPM_NOM * r["rpm"] - base_res["q_mean"]) / base_res["q_std"]
                ewma_m4_r = (1.0 - alpha) * ewma_m4_r + alpha * z_r
                ewma_m4_q = (1.0 - alpha) * ewma_m4_q + alpha * z_q4
                cal_m4_r.append(ewma_m4_r)
                cal_m4_q.append(-ewma_m4_q)
            else:
                ewma_m4_r *= decay
                ewma_m4_q *= decay

    # Freeze thresholds strictly from calibration set (99.5% quantile * 1.06 margin)
    m2_thresh = round(max(12.0, _quantile(cal_t2, 0.995) * 1.06), 4)
    m3_dp_thresh = round(max(2.6, _quantile(cal_m3_dp, 0.995) * 1.06), 4)
    m3_q_thresh = round(max(2.8, _quantile(cal_m3_q, 0.995) * 1.06), 4)
    m3_tb_thresh = round(max(2.6, _quantile(cal_m3_tb, 0.995) * 1.06), 4)
    m4_r_thresh = round(max(2.8, _quantile(cal_m4_r, 0.995) * 1.06), 4)
    m4_q_thresh = round(max(3.0, _quantile(cal_m4_q, 0.995) * 1.06), 4)
    m4_tb_thresh = round(max(3.0, _quantile(cal_m4_tb, 0.995) * 1.06), 4)

    return {
        "ewma_tau_s": ewma_tau_s,
        "persist_duration_s": PERSIST_DURATION_S,
        "m1": {
            "dp_max": 2.15,
            "tb_max": 68.0,
            "flow_min_running": 9.5,
            "ppost_min_running": 1.2,
        },
        "m2": {
            **base_m2,
            "t2_thresh": m2_thresh,
        },
        "m3": {
            **base_res,
            "dp_thresh": m3_dp_thresh,
            "q_thresh": m3_q_thresh,
            "tb_thresh": m3_tb_thresh,
        },
        "m4": {
            **base_res,
            "r_thresh": m4_r_thresh,
            "q_thresh": m4_q_thresh,
            "tb_thresh": m4_tb_thresh,
        },
    }


def apply_timestamp_persistence(timestamps: list, raw_seq: list, persist_duration_s: float = PERSIST_DURATION_S) -> list:
    """Confirm alarm when raw_seq remains True continuously for >= persist_duration_s seconds.
    Uses actual timestamps (t - onset_t >= persist_duration_s) so physical duration is
    consistent across sampling rates (10 Hz, 1 Hz, 0.2 Hz).
    """
    confirmed = []
    onset_t = None
    for t, flag in zip(timestamps, raw_seq):
        if flag:
            if onset_t is None:
                onset_t = t
            confirmed.append((t - onset_t) >= (persist_duration_s - 1e-9))
        else:
            onset_t = None
            confirmed.append(False)
    return confirmed


def compute_run_metrics(
    timestamps: list,
    fault_active: list,
    raw_seq: list,
    confirmed_seq: list,
    fault_start_s,
    fault_type: str,
    dt: float,
    attr_seq: list = None,
) -> dict:
    """Compute operational detection, false alarm, missed detection, and attribution metrics."""
    n = len(timestamps)
    normal_idx = [i for i in range(n) if not fault_active[i]]
    fault_idx = [i for i in range(n) if fault_active[i]]

    # Point-level FAR on confirmed alarms during normal operation
    fa_points = sum(1 for i in normal_idx if confirmed_seq[i])
    point_far_pct = (fa_points / len(normal_idx) * 100.0) if normal_idx else 0.0

    # False alarm episodes (rising edges of confirmed alarm within normal operation)
    fa_events = 0
    in_ep = False
    for i in range(n):
        if not fault_active[i]:
            if confirmed_seq[i] and not in_ep:
                fa_events += 1
                in_ep = True
            elif not confirmed_seq[i]:
                in_ep = False
        else:
            in_ep = False
    normal_duration_s = len(normal_idx) * dt
    fa_events_per_hour = (fa_events / (normal_duration_s / 3600.0)) if normal_duration_s > 0 else 0.0

    first_exceed_delay_s = None
    confirm_delay_s = None
    point_mdr_pct = None
    event_mdr_pct = None
    pre_fault_alarm_active = False
    detected = False

    if fault_idx:
        first_fault_i = fault_idx[0]
        if first_fault_i > 0 and confirmed_seq[first_fault_i - 1]:
            pre_fault_alarm_active = True
        for i in fault_idx:
            if raw_seq[i]:
                first_exceed_delay_s = round(timestamps[i] - fault_start_s, 3)
                break
        for i in fault_idx:
            if confirmed_seq[i]:
                confirm_delay_s = round(timestamps[i] - fault_start_s, 3)
                break
        detected = confirm_delay_s is not None
        missed_pts = sum(1 for i in fault_idx if not confirmed_seq[i])
        point_mdr_pct = round(missed_pts / len(fault_idx) * 100.0, 2)
        event_mdr_pct = 0.0 if detected else 100.0

    out = {
        "point_far_pct": round(point_far_pct, 2),
        "false_alarm_events": fa_events,
        "false_alarm_events_per_hour": round(fa_events_per_hour, 2),
        "first_exceed_delay_s": first_exceed_delay_s,
        "confirm_delay_s": confirm_delay_s,
        "point_mdr_pct": point_mdr_pct,
        "event_mdr_pct": event_mdr_pct,
        "detected": detected,
        "pre_fault_alarm_active": pre_fault_alarm_active,
    }

    if attr_seq is not None and fault_idx:
        confirmed_labels = [attr_seq[i] for i in fault_idx if confirmed_seq[i] and attr_seq[i] != "none"]
        if confirmed_labels:
            # Deterministic tie-break by sorted label name
            counts = {}
            for lbl in confirmed_labels:
                counts[lbl] = counts.get(lbl, 0) + 1
            top_label = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        else:
            top_label = "none"
        out["attribution_label"] = top_label
        out["attribution_exact_match"] = (top_label == fault_type)
        out["attribution_uncertain"] = top_label.endswith("_ambiguous")

    return out


def evaluate_methods(scenario: dict, models: dict) -> tuple:
    """Run M1-M4 on a single scenario using frozen models. Returns (metrics_dict, pointwise_rows)."""
    rows = scenario["rows"]
    fs = scenario["fs"]
    dt = 1.0 / fs
    fault_start = scenario["fault_start_s"]
    fault_type = scenario["fault_type"]

    m1 = models["m1"]
    m2 = models["m2"]
    m3 = models["m3"]
    m4 = models["m4"]

    alpha = ewma_alpha(dt, models["ewma_tau_s"])
    decay = math.exp(-dt / DECAY_TAU_S)
    persist_s = models["persist_duration_s"]

    ewma_t2 = 0.0
    ewma_m3_dp = 0.0
    ewma_m3_q = 0.0
    ewma_m3_tb = 0.0
    ewma_m4_r = 0.0
    ewma_m4_q = 0.0
    ewma_m4_tb = 0.0
    tb_obs = rows[0]["bearing_temp"] if rows[0]["bearing_temp"] is not None else rows[0]["oil_temp"] + 4.0
    last_tb = tb_obs

    timestamps = [r["t"] for r in rows]
    fault_active = [r["fault_active"] for r in rows]
    raw_alarms = {k: [] for k, _, _ in METHODS}
    m4_attr_raw = []

    for r in rows:
        tb_raw = r["bearing_temp"]
        tb_val = last_tb if tb_raw is None else tb_raw
        if tb_raw is not None:
            last_tb = tb_raw
        running = r["rpm"] > 10.0

        # M1: Fixed threshold
        a1 = (
            r["delta_p"] > m1["dp_max"]
            or tb_val > m1["tb_max"]
            or (running and r["flow"] < m1["flow_min_running"])
            or (running and r["p_post"] < m1["ppost_min_running"])
        )
        raw_alarms["M1_fixed_threshold"].append(bool(a1))

        # M2: Regularized Mahalanobis distance + EWMA
        if running:
            t2 = _compute_m2_t2(r, tb_val, m2)
            ewma_t2 = (1.0 - alpha) * ewma_t2 + alpha * t2
            a2 = ewma_t2 > m2["t2_thresh"]
        else:
            ewma_t2 *= decay
            a2 = False
        raw_alarms["M2_reg_mahalanobis_ewma"].append(bool(a2))

        # M3: Regime-normalized residual + EWMA
        if running and r["flow"] > 1.0:
            q_pred = Q_PER_RPM_NOM * r["rpm"]
            dp_pred = R0_FILTER_NOM * r["mu_est_mpas"] * q_pred
            z_dp = (r["delta_p"] - dp_pred) / max(0.18, 0.14 * dp_pred)
            z_q = (r["flow"] - q_pred) / m3["q_std"]
            tb_static = r["oil_temp"] + 0.18 * r["rpm"]
            z_tb = (tb_val - tb_static - m3["m3_tb_mean"]) / m3["m3_tb_std"]
            ewma_m3_dp = (1.0 - alpha) * ewma_m3_dp + alpha * z_dp
            ewma_m3_q = (1.0 - alpha) * ewma_m3_q + alpha * z_q
            ewma_m3_tb = (1.0 - alpha) * ewma_m3_tb + alpha * z_tb
            a3 = (
                abs(ewma_m3_dp) > m3["dp_thresh"]
                or (-ewma_m3_q) > m3["q_thresh"]
                or abs(ewma_m3_tb) > m3["tb_thresh"]
            )
        else:
            ewma_m3_dp *= decay
            ewma_m3_q *= decay
            ewma_m3_tb *= decay
            a3 = False
        raw_alarms["M3_regime_residual_ewma"].append(bool(a3))

        # M4: Multivariate physics residual + EWMA + rule attribution
        mu = r["mu_est_mpas"]
        heat = K_HEAT_BEARING_MECH * r["rpm"] * (r["torque"] / 55.0) + K_HEAT_BEARING_VISC * mu * (r["rpm"] / 80.0) ** 2
        h_cool = H_COOL_BASE + H_COOL_FLOW * r["flow"]
        tb_obs = tb_obs + dt * (heat - h_cool * (tb_obs - r["oil_temp"]) - H_AMB_NOM * (tb_obs - T_AMB_NOM))

        if tb_raw is not None:
            z_tb_phys = (tb_raw - tb_obs - m4["tb_mean"]) / m4["tb_std"]
            ewma_m4_tb = (1.0 - alpha) * ewma_m4_tb + alpha * z_tb_phys

        if running and r["flow"] > 1.0 and mu > 1.0:
            r_eff = r["delta_p"] / (mu * r["flow"])
            z_r = (r_eff - m4["r_mean"]) / m4["r_std"]
            z_q4 = (r["flow"] - Q_PER_RPM_NOM * r["rpm"] - m4["q_mean"]) / m4["q_std"]
            ewma_m4_r = (1.0 - alpha) * ewma_m4_r + alpha * z_r
            ewma_m4_q = (1.0 - alpha) * ewma_m4_q + alpha * z_q4
        else:
            ewma_m4_r *= decay
            ewma_m4_q *= decay

        clog_alarm = ewma_m4_r > m4["r_thresh"]
        flow_alarm = (-ewma_m4_q) > m4["q_thresh"]
        tb_alarm = abs(ewma_m4_tb) > m4["tb_thresh"]
        a4 = clog_alarm or flow_alarm or tb_alarm
        raw_alarms["M4_multivariate_physics_ewma_rules"].append(bool(a4))

        # Honest rule-based attribution: single bearing thermocouple CANNOT distinguish
        # thermocouple drift from genuine bearing overheating -> thermal_residual_ambiguous
        if a4:
            if clog_alarm and flow_alarm:
                m4_attr_raw.append("hydraulic_compound_ambiguous")
            elif clog_alarm:
                m4_attr_raw.append("filter_clogging")
            elif flow_alarm:
                m4_attr_raw.append("flow_anomaly")
            elif tb_alarm:
                m4_attr_raw.append("thermal_residual_ambiguous")
            else:
                m4_attr_raw.append("unknown_ambiguous")
        else:
            m4_attr_raw.append("none")

    confirmed_alarms = {
        m_name: apply_timestamp_persistence(timestamps, raw_alarms[m_name], persist_duration_s=persist_s)
        for m_name, _, _ in METHODS
    }

    metrics = {}
    for m_name, _, _ in METHODS:
        metrics[m_name] = compute_run_metrics(
            timestamps=timestamps,
            fault_active=fault_active,
            raw_seq=raw_alarms[m_name],
            confirmed_seq=confirmed_alarms[m_name],
            fault_start_s=fault_start,
            fault_type=fault_type,
            dt=dt,
            attr_seq=m4_attr_raw if m_name == "M4_multivariate_physics_ewma_rules" else None,
        )

    pointwise = []
    for i in range(len(rows)):
        pointwise.append([
            scenario["seed"],
            scenario["name"],
            timestamps[i],
            1 if fault_active[i] else 0,
            1 if raw_alarms["M1_fixed_threshold"][i] else 0,
            1 if confirmed_alarms["M1_fixed_threshold"][i] else 0,
            1 if raw_alarms["M2_reg_mahalanobis_ewma"][i] else 0,
            1 if confirmed_alarms["M2_reg_mahalanobis_ewma"][i] else 0,
            1 if raw_alarms["M3_regime_residual_ewma"][i] else 0,
            1 if confirmed_alarms["M3_regime_residual_ewma"][i] else 0,
            1 if raw_alarms["M4_multivariate_physics_ewma_rules"][i] else 0,
            1 if confirmed_alarms["M4_multivariate_physics_ewma_rules"][i] else 0,
            m4_attr_raw[i] if confirmed_alarms["M4_multivariate_physics_ewma_rules"][i] else "none",
        ])

    return {
        "scenario": scenario["name"],
        "seed": scenario["seed"],
        "fs": fs,
        "anti_aliasing": scenario["anti_aliasing"],
        "noise_scale": scenario["noise_scale"],
        "fault_type": fault_type,
        "fault_start_s": fault_start,
        "methods": metrics,
    }, pointwise


def aggregate_seed_runs(runs: list) -> dict:
    """Aggregate metrics across independent test seeds: mean, std, min, max (worst-case)."""
    assert runs, "runs must be non-empty"
    ref = runs[0]
    n_seeds = len(runs)
    agg_methods = {}

    for m_name, _, _ in METHODS:
        ms = [r["methods"][m_name] for r in runs]
        far_vals = [x["point_far_pct"] for x in ms]
        fa_ev_hr = [x["false_alarm_events_per_hour"] for x in ms]
        far_mean, far_std = _mean_std(far_vals)
        ev_mean, ev_std = _mean_std(fa_ev_hr)

        entry = {
            "n_seeds": n_seeds,
            "point_far_pct_mean": round(far_mean, 2),
            "point_far_pct_std": round(far_std, 2),
            "point_far_pct_worst": round(max(far_vals), 2),
            "false_alarm_events_per_hour_mean": round(ev_mean, 2),
            "false_alarm_events_per_hour_std": round(ev_std, 2),
            "false_alarm_events_per_hour_worst": round(max(fa_ev_hr), 2),
        }

        if ref["fault_type"] != "none":
            first_delays = [x["first_exceed_delay_s"] for x in ms if x["first_exceed_delay_s"] is not None]
            conf_delays = [x["confirm_delay_s"] for x in ms if x["confirm_delay_s"] is not None]
            pt_mdrs = [x["point_mdr_pct"] for x in ms]
            n_det = len(conf_delays)
            pt_mdr_mean, pt_mdr_std = _mean_std(pt_mdrs)

            entry["detected_events"] = n_det
            entry["total_events"] = n_seeds
            entry["event_mdr_pct"] = round((n_seeds - n_det) / n_seeds * 100.0, 2)
            entry["point_mdr_pct_mean"] = round(pt_mdr_mean, 2)
            entry["point_mdr_pct_std"] = round(pt_mdr_std, 2)
            entry["point_mdr_pct_worst"] = round(max(pt_mdrs), 2)

            if first_delays:
                fd_m, fd_s = _mean_std(first_delays)
                entry["conditional_first_exceed_delay_s_mean"] = round(fd_m, 2)
                entry["conditional_first_exceed_delay_s_std"] = round(fd_s, 2)
                entry["conditional_first_exceed_delay_s_worst"] = round(max(first_delays), 2)
            else:
                entry["conditional_first_exceed_delay_s_mean"] = None
                entry["conditional_first_exceed_delay_s_std"] = None
                entry["conditional_first_exceed_delay_s_worst"] = None

            if conf_delays:
                cd_m, cd_s = _mean_std(conf_delays)
                entry["conditional_confirm_delay_s_mean"] = round(cd_m, 2)
                entry["conditional_confirm_delay_s_std"] = round(cd_s, 2)
                entry["conditional_confirm_delay_s_worst"] = round(max(conf_delays), 2)
            else:
                entry["conditional_confirm_delay_s_mean"] = None
                entry["conditional_confirm_delay_s_std"] = None
                entry["conditional_confirm_delay_s_worst"] = None

            if m_name == "M4_multivariate_physics_ewma_rules":
                exact_n = sum(1 for x in ms if x.get("attribution_exact_match"))
                uncert_n = sum(1 for x in ms if x.get("attribution_uncertain"))
                labels = [x.get("attribution_label", "none") for x in ms]
                entry["attribution_accuracy_pct"] = round(exact_n / n_seeds * 100.0, 2)
                entry["uncertain_attribution_rate_pct"] = round(uncert_n / n_seeds * 100.0, 2)
                entry["attribution_labels"] = labels

        agg_methods[m_name] = entry

    return {
        "scenario": ref["scenario"],
        "fs": ref["fs"],
        "anti_aliasing": ref["anti_aliasing"],
        "noise_scale": ref["noise_scale"],
        "fault_type": ref["fault_type"],
        "fault_start_s": ref["fault_start_s"],
        "methods": agg_methods,
    }


def write_svg_comparison(agg_scenarios: list, out_path: Path):
    """Generate SVG chart comparing 5-seed mean Normal FAR (S1-S3) and conditional confirm delay (S4-S7)
    with explicit detected/total counts and honest undetected labeling (never coercing None via 'or').
    """
    normal_sc = [r for r in agg_scenarios if r["scenario"] in NORMAL_SCENARIOS]
    typical_fault_sc = [
        r for r in agg_scenarios
        if r["scenario"] in ("S4_filter_clogging", "S5_flow_anomaly", "S6_sensor_drift_missing", "S7_regime_switch_with_clogging")
    ]

    avg_far = {}
    cond_delay = {}
    det_ratio = {}
    for key, _, _ in METHODS:
        avg_far[key] = sum(r["methods"][key]["point_far_pct_mean"] for r in normal_sc) / len(normal_sc)
        total_ev = sum(r["methods"][key]["total_events"] for r in typical_fault_sc)
        det_ev = sum(r["methods"][key]["detected_events"] for r in typical_fault_sc)
        det_ratio[key] = (det_ev, total_ev)
        # Weighted conditional mean across detected events only
        weighted_sum = 0.0
        for r in typical_fault_sc:
            d_mean = r["methods"][key]["conditional_confirm_delay_s_mean"]
            d_cnt = r["methods"][key]["detected_events"]
            if d_mean is not None and d_cnt > 0:
                weighted_sum += d_mean * d_cnt
        cond_delay[key] = (weighted_sum / det_ev) if det_ev > 0 else None

    w, h = 840, 340
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="冲压机润滑诊断四类方法5种子独立测试对比">',
        '<rect width="100%" height="100%" fill="#0f172a" rx="10"/>',
        '<text x="24" y="30" fill="#f8fafc" font-size="15" font-weight="700" font-family="system-ui,sans-serif">冲压机润滑系统多变量时序诊断（1 Hz · 5 独立测试种子均值对照）</text>',
        '<text x="24" y="52" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">左：正常工况点级误报率均值 (S1–S3) ｜ 右：典型故障条件确认延迟均值 (S4–S7，仅统计已检出事件，附 检出/总事件数)</text>',
    ]
    max_far = max(25.0, max(avg_far.values()) * 1.15)
    for idx, (key, label, color) in enumerate(METHODS):
        y = 86 + idx * 54
        val = avg_far[key]
        bw = max(3.0, (val / max_far) * 165.0)
        lines.append(f'<text x="24" y="{y + 15}" fill="#e2e8f0" font-size="11" font-family="system-ui,sans-serif">{label}</text>')
        lines.append(f'<rect x="218" y="{y}" width="{bw:.1f}" height="20" fill="{color}" rx="4"/>')
        lines.append(f'<text x="{224 + bw:.1f}" y="{y + 14}" fill="#cbd5e1" font-size="11" font-family="monospace">{val:.2f}%</text>')

    valid_delays = [v for v in cond_delay.values() if v is not None]
    max_del = max(120.0, (max(valid_delays) * 1.15) if valid_delays else 120.0)
    for idx, (key, label, color) in enumerate(METHODS):
        y = 86 + idx * 54
        val = cond_delay[key]
        det_ev, total_ev = det_ratio[key]
        lines.append(f'<text x="455" y="{y + 15}" fill="#e2e8f0" font-size="11" font-family="system-ui,sans-serif">{label.split(" ")[0]}</text>')
        if val is None:
            lines.append(f'<rect x="495" y="{y}" width="6" height="20" fill="#475569" rx="2"/>')
            lines.append(f'<text x="508" y="{y + 14}" fill="#fca5a5" font-size="11" font-family="monospace">未检出 ({det_ev}/{total_ev})</text>')
        else:
            bw = max(4.0, (val / max_del) * 200.0)
            lines.append(f'<rect x="495" y="{y}" width="{bw:.1f}" height="20" fill="{color}" rx="4"/>')
            lines.append(f'<text x="{502 + bw:.1f}" y="{y + 14}" fill="#cbd5e1" font-size="11" font-family="monospace">{val:.1f}s ({det_ev}/{total_ev})</text>')

    lines.append('<text x="24" y="312" fill="#94a3b8" font-size="10" font-family="system-ui,sans-serif">注：训练集(10001–10002)、校准集(20001–20002)与测试集(30001–30005)严格分离；未检出事件不赋伪延迟，零延迟(0.0s)与未检出明确区分。</text>')
    lines.append('<text x="24" y="328" fill="#64748b" font-size="10" font-family="system-ui,sans-serif">来源：docs/content/robotics-r11/case/simulate_lubrication_diagnosis.py（纯合成物理近似仿真，非真实产线实测）</text>')
    lines.append('</svg>')
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_svg_sampling(sampling_agg: list, out_path: Path):
    """Generate SVG chart comparing 10 Hz / 1 Hz / 0.2 Hz derived from the same 10 Hz latent process
    with unified EWMA tau=4.0s and timestamp persistence=3.0s. Explicitly handles None vs 0.0s.
    """
    w, h = 820, 315
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="同潜过程不同采样率对M4确认延迟的影响">',
        '<rect width="100%" height="100%" fill="#0f172a" rx="10"/>',
        '<text x="24" y="30" fill="#f8fafc" font-size="15" font-weight="700" font-family="system-ui,sans-serif">采样率公平对比（同 10 Hz 潜过程抽取 · 统一 EWMA τ=4.0s · 时间戳持续 3.0s）</text>',
        '<text x="24" y="52" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">M4 多变量物理残差在 5 独立测试种子下的条件报警确认延迟均值（秒，附 检出/总事件数）</text>',
    ]
    colors = {10.0: "#38bdf8", 1.0: "#10b981", 0.2: "#f59e0b"}
    scenarios = ["S4_filter_clogging", "S5_flow_anomaly", "S7_regime_switch_with_clogging"]
    labels = {
        "S4_filter_clogging": "S4 过滤器阻塞",
        "S5_flow_anomaly": "S5 流量异常",
        "S7_regime_switch_with_clogging": "S7 变工况阻塞",
    }
    max_d = 90.0
    for s_idx, sc_name in enumerate(scenarios):
        base_y = 82 + s_idx * 68
        lines.append(f'<text x="24" y="{base_y + 26}" fill="#e2e8f0" font-size="12" font-family="system-ui,sans-serif">{labels[sc_name]}</text>')
        for f_idx, fs in enumerate([10.0, 1.0, 0.2]):
            match = next(r for r in sampling_agg if r["scenario"] == sc_name and r["fs"] == fs and r["anti_aliasing"] is True and r["noise_scale"] == 1.0)
            m4 = match["methods"]["M4_multivariate_physics_ewma_rules"]
            d = m4["conditional_confirm_delay_s_mean"]
            det_ev = m4["detected_events"]
            tot_ev = m4["total_events"]
            y = base_y + f_idx * 18
            if d is None:
                lines.append(f'<rect x="165" y="{y}" width="6" height="13" fill="#475569" rx="2"/>')
                lines.append(f'<text x="176" y="{y + 11}" fill="#fca5a5" font-size="10.5" font-family="monospace">{fs:g} Hz: 未检出 ({det_ev}/{tot_ev})</text>')
            else:
                bw = max(4.0, min(420.0, (d / max_d) * 420.0))
                lines.append(f'<rect x="165" y="{y}" width="{bw:.1f}" height="13" fill="{colors[fs]}" rx="3"/>')
                lines.append(f'<text x="{172 + bw:.1f}" y="{y + 11}" fill="#cbd5e1" font-size="10.5" font-family="monospace">{fs:g} Hz: {d:.1f}s ({det_ev}/{tot_ev})</text>')
    lines.append('<text x="24" y="295" fill="#64748b" font-size="10" font-family="system-ui,sans-serif">注：1 Hz 与 0.2 Hz 均由同一 10 Hz 潜过程经因果盒式抗混叠滤波后抽取，α=1-exp(-dt/τ) 保持物理时间常数一致。</text>')
    lines.append('</svg>')
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def run_all(write_outputs: bool = True) -> dict:
    # 1. Build strictly disjoint TRAIN and CALIB normal sets at nominal 1 Hz (derived from 10 Hz latent)
    train_1hz = [
        sample_from_latent(simulate_latent_10hz(n, seed=s * 100 + i), fs=NOMINAL_FS_HZ, noise_seed=s * 1000 + i * 17)
        for s in TRAIN_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)
    ]
    calib_1hz = [
        sample_from_latent(simulate_latent_10hz(n, seed=s * 100 + i), fs=NOMINAL_FS_HZ, noise_seed=s * 1000 + i * 17)
        for s in CALIB_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)
    ]
    frozen_models_1hz = fit_and_calibrate_models(train_1hz, calib_1hz, ewma_tau_s=EWMA_TAU_S)

    # 2. Evaluate all 11 scenarios across 5 independent TEST_SEEDS at nominal 1 Hz
    per_seed_runs_1hz = []
    agg_scenarios_1hz = []
    all_pointwise_1hz = []
    s7_sample_rows = None

    for sc_idx, sc_name in enumerate(ALL_SCENARIOS):
        sc_runs = []
        for s in TEST_SEEDS:
            lat = simulate_latent_10hz(sc_name, seed=s * 100 + sc_idx)
            sampled = sample_from_latent(lat, fs=NOMINAL_FS_HZ, noise_seed=s * 1000 + sc_idx * 19)
            if sc_name == "S7_regime_switch_with_clogging" and s == TEST_SEEDS[0]:
                s7_sample_rows = sampled["rows"]
            res_run, pw = evaluate_methods(sampled, frozen_models_1hz)
            sc_runs.append(res_run)
            per_seed_runs_1hz.append(res_run)
            all_pointwise_1hz.extend(pw)
        agg_scenarios_1hz.append(aggregate_seed_runs(sc_runs))

    # 3. Fair sampling-rate sensitivity from the SAME 10 Hz latent processes across 5 independent TEST_SEEDS
    # Also includes a controlled factor ablation at 1 Hz (no-noise vs nominal noise, tau=4s vs tau=8s)
    # and 0.2 Hz anti-aliasing vs naive decimation.
    samp_scenarios = ["S1_normal_thermal_ramp", "S4_filter_clogging", "S5_flow_anomaly", "S7_regime_switch_with_clogging"]
    # Pre-generate shared 10 Hz latent trajectories for train/calib/test
    train_latents = {(s, n): simulate_latent_10hz(n, seed=s * 100 + i) for s in TRAIN_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)}
    calib_latents = {(s, n): simulate_latent_10hz(n, seed=s * 100 + i) for s in CALIB_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)}
    test_latents = {(s, n): simulate_latent_10hz(n, seed=s * 100 + 50 + i) for s in TEST_SEEDS for i, n in enumerate(samp_scenarios)}

    sampling_agg = []
    for fs in (10.0, 1.0, 0.2):
        tr_fs = [sample_from_latent(train_latents[(s, n)], fs=fs, noise_seed=s * 1000 + i * 17 + int(fs * 10)) for s in TRAIN_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
        ca_fs = [sample_from_latent(calib_latents[(s, n)], fs=fs, noise_seed=s * 1000 + i * 17 + int(fs * 10)) for s in CALIB_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
        mod_fs = fit_and_calibrate_models(tr_fs, ca_fs, ewma_tau_s=EWMA_TAU_S)
        for i, sc_name in enumerate(samp_scenarios):
            runs_fs = []
            for s in TEST_SEEDS:
                smp = sample_from_latent(test_latents[(s, sc_name)], fs=fs, noise_seed=s * 1000 + 500 + i * 19 + int(fs * 10), anti_aliasing=True, noise_scale=1.0)
                r_fs, _ = evaluate_methods(smp, mod_fs)
                runs_fs.append(r_fs)
            sampling_agg.append(aggregate_seed_runs(runs_fs))

    # Factor separation ablation on S4_filter_clogging (5 test seeds):
    # (a) 1 Hz, tau=4.0s, noise=1.0 (baseline)
    # (b) 1 Hz, tau=4.0s, noise=0.0 (isolates measurement noise effect)
    # (c) 1 Hz, tau=8.0s, noise=1.0 (isolates EWMA filter time-constant effect)
    # (d) 0.2 Hz, tau=4.0s, anti_aliasing=False, noise=1.0 (isolates anti-aliasing effect)
    factor_ablation = []
    # Reuse 1 Hz models for (b) and fit tau=8.0s model for (c)
    tr_tau8 = [sample_from_latent(train_latents[(s, n)], fs=1.0, noise_seed=s * 1000 + i * 17 + 10) for s in TRAIN_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
    ca_tau8 = [sample_from_latent(calib_latents[(s, n)], fs=1.0, noise_seed=s * 1000 + i * 17 + 10) for s in CALIB_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
    mod_tau8 = fit_and_calibrate_models(tr_tau8, ca_tau8, ewma_tau_s=8.0)

    tr_1hz_s = [sample_from_latent(train_latents[(s, n)], fs=1.0, noise_seed=s * 1000 + i * 17 + 10) for s in TRAIN_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
    ca_1hz_s = [sample_from_latent(calib_latents[(s, n)], fs=1.0, noise_seed=s * 1000 + i * 17 + 10) for s in CALIB_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
    mod_1hz_s = fit_and_calibrate_models(tr_1hz_s, ca_1hz_s, ewma_tau_s=EWMA_TAU_S)

    tr_02_aa = [sample_from_latent(train_latents[(s, n)], fs=0.2, noise_seed=s * 1000 + i * 17 + 2, anti_aliasing=False) for s in TRAIN_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
    ca_02_aa = [sample_from_latent(calib_latents[(s, n)], fs=0.2, noise_seed=s * 1000 + i * 17 + 2, anti_aliasing=False) for s in CALIB_SEEDS for i, n in enumerate(NORMAL_SCENARIOS)]
    mod_02_noaa = fit_and_calibrate_models(tr_02_aa, ca_02_aa, ewma_tau_s=EWMA_TAU_S)

    for label, fs, tau_s, aa, n_scale, mod in (
        ("baseline_1hz_tau4_noise1", 1.0, 4.0, True, 1.0, mod_1hz_s),
        ("noiseless_1hz_tau4_noise0", 1.0, 4.0, True, 0.0, mod_1hz_s),
        ("heavier_filter_1hz_tau8_noise1", 1.0, 8.0, True, 1.0, mod_tau8),
        ("naive_decim_0.2hz_tau4_noaa", 0.2, 4.0, False, 1.0, mod_02_noaa),
    ):
        runs_ab = []
        for s in TEST_SEEDS:
            smp = sample_from_latent(test_latents[(s, "S4_filter_clogging")], fs=fs, noise_seed=s * 1000 + 500 + 19 + int(fs * 10), anti_aliasing=aa, noise_scale=n_scale)
            r_ab, _ = evaluate_methods(smp, mod)
            runs_ab.append(r_ab)
        agg_ab = aggregate_seed_runs(runs_ab)
        agg_ab["ablation_label"] = label
        agg_ab["ewma_tau_s"] = tau_s
        factor_ablation.append(agg_ab)

    payload = {
        "schemaVersion": 2,
        "phase": "Content-R11-R",
        "dataNature": "synthetic_physics_informed_simulation",
        "viscosityModel": {
            "gradeNominal": "ISO VG 68 (nominal kinematic viscosity nu_40 = 68.0 mm^2/s at 40 C)",
            "nu40_mm2s": ISO_VG68_NU40_MM2S,
            "rho40_g_cm3": RHO40_G_CM3,
            "mu40_mpas": round(oil_dynamic_viscosity_mpas(40.0), 4),
            "rhoThermalCoeff_g_cm3_per_C": RHO_THERMAL_COEFF,
            "syntheticExpBeta_per_C": VISC_EXP_BETA,
            "disclaimer": "Synthetic exponential viscosity-temperature approximation converted via synthetic density rho(T); NOT a commercial ISO VG 68 ASTM D341 calibration curve.",
        },
        "splits": {
            "trainSeeds": TRAIN_SEEDS,
            "calibrationSeeds": CALIB_SEEDS,
            "testSeeds": TEST_SEEDS,
            "trainScenarios": NORMAL_SCENARIOS,
            "calibrationScenarios": NORMAL_SCENARIOS,
        },
        "frozenThresholds1Hz": {
            "ewma_tau_s": EWMA_TAU_S,
            "persist_duration_s": PERSIST_DURATION_S,
            "m1": frozen_models_1hz["m1"],
            "m2_t2_thresh": frozen_models_1hz["m2"]["t2_thresh"],
            "m3": {k: frozen_models_1hz["m3"][k] for k in ("dp_thresh", "q_thresh", "tb_thresh")},
            "m4": {k: frozen_models_1hz["m4"][k] for k in ("r_thresh", "q_thresh", "tb_thresh")},
        },
        "nominalFsHz": NOMINAL_FS_HZ,
        "baseLatentFsHz": BASE_FS_HZ,
        "scenariosAggregated": agg_scenarios_1hz,
        "perSeedRuns1Hz": per_seed_runs_1hz,
        "samplingSensitivity": sampling_agg,
        "factorAblationS4": factor_ablation,
    }

    if write_outputs:
        CASE_DIR.mkdir(parents=True, exist_ok=True)
        (CASE_DIR / "results_summary.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        with (CASE_DIR / "results_summary.csv").open("w", encoding="utf-8", newline="\n") as f:
            w = csv.writer(f)
            w.writerow([
                "scenario", "fs", "fault_type", "method",
                "point_far_pct_mean", "point_far_pct_std", "point_far_pct_worst",
                "fa_events_per_hr_mean", "fa_events_per_hr_worst",
                "detected_events", "total_events", "event_mdr_pct",
                "point_mdr_pct_mean", "cond_first_exceed_s_mean",
                "cond_confirm_delay_s_mean", "cond_confirm_delay_s_std", "cond_confirm_delay_s_worst",
                "attribution_accuracy_pct", "uncertain_attribution_rate_pct",
            ])
            for r in agg_scenarios_1hz:
                for m_name, _, _ in METHODS:
                    m = r["methods"][m_name]
                    w.writerow([
                        r["scenario"], r["fs"], r["fault_type"], m_name,
                        m["point_far_pct_mean"], m["point_far_pct_std"], m["point_far_pct_worst"],
                        m["false_alarm_events_per_hour_mean"], m["false_alarm_events_per_hour_worst"],
                        m.get("detected_events", ""), m.get("total_events", ""), m.get("event_mdr_pct", ""),
                        m.get("point_mdr_pct_mean", ""), m.get("conditional_first_exceed_delay_s_mean", ""),
                        m.get("conditional_confirm_delay_s_mean", ""), m.get("conditional_confirm_delay_s_std", ""), m.get("conditional_confirm_delay_s_worst", ""),
                        m.get("attribution_accuracy_pct", ""), m.get("uncertain_attribution_rate_pct", ""),
                    ])

        # Export deterministic gzipped pointwise alarms & attributions for independent audit
        buf = io.StringIO()
        pw_writer = csv.writer(buf, lineterminator="\n")
        pw_writer.writerow([
            "seed", "scenario", "t", "fault_active",
            "m1_raw", "m1_alarm", "m2_raw", "m2_alarm",
            "m3_raw", "m3_alarm", "m4_raw", "m4_alarm", "m4_attr",
        ])
        pw_writer.writerows(all_pointwise_1hz)
        gz_bytes = gzip.compress(buf.getvalue().encode("utf-8"), compresslevel=9, mtime=0)
        (CASE_DIR / "pointwise_alarms_1hz.csv.gz").write_bytes(gz_bytes)

        # Sample nominal time-series (S7 first test seed, every 2s -> 300 rows)
        with (CASE_DIR / "s7_timeseries_sample.csv").open("w", encoding="utf-8", newline="\n") as f:
            cols = ["t", "rpm", "torque", "oil_temp", "nu_est_mm2s", "rho_est_g_cm3", "mu_est_mpas", "p_pump", "p_post", "delta_p", "flow", "bearing_temp", "fault_active"]
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            for r in s7_sample_rows[::2]:
                w.writerow({c: r[c] for c in cols})

        write_svg_comparison(agg_scenarios_1hz, CASE_DIR / "fig1_lubrication_comparison.svg")
        write_svg_sampling(sampling_agg, CASE_DIR / "fig2_sampling_tradeoff.svg")

    return payload


if __name__ == "__main__":
    res = run_all(write_outputs=True)
    print(f"Viscosity at 40 C: nu={res['viscosityModel']['nu40_mm2s']} mm^2/s, rho={res['viscosityModel']['rho40_g_cm3']} g/cm^3, mu={res['viscosityModel']['mu40_mpas']} mPa*s")
    print(f"Frozen 1 Hz thresholds: {res['frozenThresholds1Hz']}")
    print("-" * 118)
    for r in res["scenariosAggregated"]:
        sc = r["scenario"]
        parts = []
        for m_key, short in (("M1_fixed_threshold", "M1"), ("M2_reg_mahalanobis_ewma", "M2"), ("M3_regime_residual_ewma", "M3"), ("M4_multivariate_physics_ewma_rules", "M4")):
            m = r["methods"][m_key]
            if r["fault_type"] == "none":
                parts.append(f"{short}:FAR={m['point_far_pct_mean']:5.2f}%(w={m['point_far_pct_worst']:4.1f}%,ev/h={m['false_alarm_events_per_hour_mean']:4.1f})")
            else:
                d = "MISS" if m["conditional_confirm_delay_s_mean"] is None else f"{m['conditional_confirm_delay_s_mean']:5.1f}s"
                extra = f" acc={m['attribution_accuracy_pct']:.0f}%/unc={m['uncertain_attribution_rate_pct']:.0f}%" if short == "M4" else ""
                parts.append(f"{short}:FAR={m['point_far_pct_mean']:4.1f}% del={d}({m['detected_events']}/{m['total_events']}){extra}")
        print(f"{sc:38s} | " + " | ".join(parts))
