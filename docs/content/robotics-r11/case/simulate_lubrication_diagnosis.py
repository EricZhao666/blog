#!/usr/bin/env python3
"""Content-R11-R1 Reproducible Engineering Case Study (Alarm Persistence & False Alarm Boundary Fix):
Stamping Press Lubrication System Multivariate Time-Series Diagnosis (Synthetic Simulation).

Strictly synthetic physics-informed simulation. No real factory or enterprise data is used.
Historical lineage: extends merged Content-R11-R (PR #84, merge commit 86b1984fc8876682794f7adc3aae9a389ee6f9b6);
R11-R original frozen reports/baselines/evidence are preserved unchanged and archived byte-for-byte under
docs/content/robotics-r11/r11-r1/history_r11_r/.

Key engineering properties:
1. Physical viscosity units: distinguishes ISO VG 68 nominal kinematic viscosity nu_40 = 68.0 mm^2/s,
   synthetic density rho(T), and dynamic viscosity mu(T) = rho(T) * nu(T) in mPa*s (synthetic exponential approximation).
2. Honest method naming matching actual signal-processing models (frozen keys for schema continuity):
   - M1_fixed_threshold: Fixed threshold (4 independent channels: dp, bearing_temp raw w/o fill, flow, p_post)
   - M2_reg_mahalanobis_ewma: Regularized Mahalanobis distance + EWMA (1 T2 EWMA channel)
   - M3_regime_residual_ewma: Regime-normalized residual + EWMA (3 independent channels: dp, -q, tb)
   - M4_multivariate_physics_ewma_rules: Multivariate physics residual + EWMA + state-machine rule attribution
     (3 independent channels: clog/ewma_r, flow/-ewma_q, tb/ewma_tb)
3. Three-layer alarm pipeline (Content-R11-R1, see r11-r1/ALARM_STATE_MACHINE_DESIGN.md):
   - Layer 1: independent 5-state persistence machine per channel (IDLE/PENDING/ACTIVE/RECOVERING/HOLD_INVALID),
     real timestamp durations, hysteresis release thresholds (1/1.06 or 1.06 margin), graded missing-data expiry,
     high-water timestamp gate and max sampling gap (1.5 * expected_dt_s).
   - Layer 2: method-family-local OR fusion of already-confirmed channel latch states only (zero cross-channel
     duration accumulators); event_id allocated on real 0->1 fusion latch rising edges with channel confirmation;
     never split by fault_active boundaries.
   - Layer 3: fault attribution decoupled from alarm confirmation; S6 sensor drift and S10 real bearing overheating
     remain 'thermal_residual_ambiguous' (single thermocouple physical identifiability boundary preserved).
4. Strict disjoint split (unchanged):
   - TRAIN_SEEDS = [10001, 10002] (normal S1-S3) -> parameter fitting
   - CALIB_SEEDS = [20001, 20002] (normal S1-S3) -> threshold calibration & freeze (margin factor 1.06 unchanged)
   - TEST_SEEDS  = [30001, 30002, 30003, 30004, 30005] -> independent multi-seed evaluation (never used to tune thresholds)
5. Fair sampling-rate comparison (10 Hz, 1 Hz, 0.2 Hz) and factor ablation; deterministic gzipped rich pointwise
   evidence including raw sensor values, per-channel states/durations/flags and fused alarm/event ids for standalone audit.
"""
import csv
import gzip
import io
import json
import math
import random
import sys
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
if str(CASE_DIR) not in sys.path:
    sys.path.insert(0, str(CASE_DIR))

import alarm_state_machine as asm  # noqa: E402

TRAIN_SEEDS = [10001, 10002]
CALIB_SEEDS = [20001, 20002]
TEST_SEEDS = [30001, 30002, 30003, 30004, 30005]
BASE_FS_HZ = 10.0
NOMINAL_FS_HZ = 1.0
DURATION_S = 600.0
EWMA_TAU_S = 4.0
DECAY_TAU_S = 10.0
PERSIST_DURATION_S = 3.0
CALIB_MARGIN_FACTOR = 1.06
MAX_GAP_FACTOR = 1.5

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
    m2_thresh = round(max(12.0, _quantile(cal_t2, 0.995) * CALIB_MARGIN_FACTOR), 4)
    m3_dp_thresh = round(max(2.6, _quantile(cal_m3_dp, 0.995) * CALIB_MARGIN_FACTOR), 4)
    m3_q_thresh = round(max(2.8, _quantile(cal_m3_q, 0.995) * CALIB_MARGIN_FACTOR), 4)
    m3_tb_thresh = round(max(2.6, _quantile(cal_m3_tb, 0.995) * CALIB_MARGIN_FACTOR), 4)
    m4_r_thresh = round(max(2.8, _quantile(cal_m4_r, 0.995) * CALIB_MARGIN_FACTOR), 4)
    m4_q_thresh = round(max(3.0, _quantile(cal_m4_q, 0.995) * CALIB_MARGIN_FACTOR), 4)
    m4_tb_thresh = round(max(3.0, _quantile(cal_m4_tb, 0.995) * CALIB_MARGIN_FACTOR), 4)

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


def apply_timestamp_persistence(
    timestamps: list,
    raw_seq: list,
    persist_duration_s: float = PERSIST_DURATION_S,
    expected_dt_s: float = None,
) -> list:
    """Compatibility persistence wrapper based on real timestamps and strict monotonicity.

    - Missing/False samples break the exceedance chain immediately (never extend duration).
    - Duplicate, rollback, or non-finite timestamps never advance time (chain reset).
    - Forward gaps larger than max_gap_s reset the chain at the jump point (no direct confirm).
    When expected_dt_s is omitted, max_gap_s = min(1.5 * median_positive_dt, 2.0 * persist_duration_s)
    to preserve legacy callers' sparse timestamp behavior. Production experiments use the
    per-channel ChannelStateMachine instead of this stateless OR filter.
    """
    diffs = []
    for a, b in zip(timestamps, timestamps[1:]):
        if isinstance(a, (int, float)) and isinstance(b, (int, float)) and math.isfinite(a) and math.isfinite(b):
            if b > a:
                diffs.append(float(b - a))
    if expected_dt_s is None:
        diffs_s = sorted(diffs)
        med_dt = diffs_s[len(diffs_s) // 2] if diffs_s else float(persist_duration_s)
        max_gap_s = min(1.5 * med_dt, 2.0 * persist_duration_s)
    else:
        max_gap_s = MAX_GAP_FACTOR * float(expected_dt_s)

    confirmed = []
    onset_t = None
    last_t = None
    for t, flag in zip(timestamps, raw_seq):
        ts_ok = isinstance(t, (int, float)) and not isinstance(t, bool) and math.isfinite(t) and (last_t is None or t > last_t)
        if not ts_ok:
            onset_t = None
            confirmed.append(False)
            continue
        gap_jump = last_t is not None and (t - last_t) > max_gap_s + 1e-9
        last_t = t
        if flag and not gap_jump:
            onset_t = t if onset_t is None else onset_t
            confirmed.append((t - onset_t) >= (persist_duration_s - 1e-9))
        else:
            onset_t = t if (flag and gap_jump) else None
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
    event_id_seq: list = None,
    valid_eval_seq: list = None,
    fusion_modes: list = None,
    ch_alarm_masks: list = None,
    rel_strs: list = None,
    retrigger_seq: list = None,
    expected_dt_s: float = None,
    return_events: bool = False,
):
    """Compute detection, false alarm, missed detection, delay, and attribution metrics.

    Contract:
    - When event_id_seq is None (legacy direct callers): run the original R11-R metric formula
      unchanged so external contracts (0.0s vs None distinction, fixed-grid length normal duration,
      fault-boundary rising-edge episodes) remain exact.
    - Production R11-R1 experiments ALWAYS pass event_id_seq and use the event-level, real-timestamp
      step-weighted engineering metric suite from alarm_state_machine.compute_engineering_metrics.
    """
    if event_id_seq is not None:
        m_dict, ev_list = asm.compute_engineering_metrics(
            timestamps=timestamps,
            fault_active=fault_active,
            raw_seq=raw_seq,
            confirmed_seq=confirmed_seq,
            fault_start_s=fault_start_s,
            fault_type=fault_type,
            expected_dt_s=expected_dt_s if expected_dt_s is not None else dt,
            attr_seq=attr_seq,
            event_id_seq=event_id_seq,
            valid_eval_seq=valid_eval_seq,
            fusion_modes=fusion_modes,
            ch_alarm_masks=ch_alarm_masks,
            rel_strs=rel_strs,
            retrigger_seq=retrigger_seq,
        )
        return (m_dict, ev_list) if return_events else m_dict

    # Legacy formula branch (kept verbatim for R11-R direct function contracts)
    n = len(timestamps)
    normal_idx = [i for i in range(n) if not fault_active[i]]
    fault_idx = [i for i in range(n) if fault_active[i]]

    fa_points = sum(1 for i in normal_idx if confirmed_seq[i])
    point_far_pct = (fa_points / len(normal_idx) * 100.0) if normal_idx else 0.0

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
            counts = {}
            for lbl in confirmed_labels:
                counts[lbl] = counts.get(lbl, 0) + 1
            top_label = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        else:
            top_label = "none"
        out["attribution_label"] = top_label
        out["attribution_exact_match"] = (top_label == fault_type)
        out["attribution_uncertain"] = top_label.endswith("_ambiguous")

    return (out, []) if return_events else out


# Family keys and bit-ordered channel specifications (design document section 2.2)
FAMILY_METHOD_KEY = {
    "m1": "M1_fixed_threshold",
    "m2": "M2_reg_mahalanobis_ewma",
    "m3": "M3_regime_residual_ewma",
    "m4": "M4_multivariate_physics_ewma_rules",
}
FAMILY_ORDER = ["m1", "m2", "m3", "m4"]
METHOD_SHORT_KEY = {
    "M1_fixed_threshold": "m1",
    "M2_reg_mahalanobis_ewma": "m2",
    "M3_regime_residual_ewma": "m3",
    "M4_multivariate_physics_ewma_rules": "m4",
}

# Method-level CSV column suffixes (prefix is m1/m2/m3/m4)
METHOD_CSV_FIELDS = [
    "raw", "alarm", "event_id", "fusion_mode",
    "enabled_mask", "valid_mask", "exceed_mask", "ch_alarm_mask", "new_confirm_mask",
    "rel", "valid_eval",
]
CHANNEL_CSV_SUFFIXES = ["score", "state", "dur", "recov", "hold", "flags"]
SENSOR_CSV_COLUMNS = [
    "rpm", "torque", "oil_temp", "mu_est_mpas", "p_pump", "p_post", "delta_p", "flow", "bearing_temp",
]


def build_pointwise_fieldnames() -> list:
    cols = ["seed", "scenario", "t", "fault_active", "fault_type", "fault_start_s"] + list(SENSOR_CSV_COLUMNS)
    for fam, chans in build_channel_specs_by_models_keys():
        for ch in chans:
            for suf in CHANNEL_CSV_SUFFIXES:
                cols.append(f"{ch['prefix']}_{suf}")
    for fam in FAMILY_ORDER:
        for suf in METHOD_CSV_FIELDS:
            cols.append(f"{fam}_{suf}")
    cols.append("m4_attr")
    return cols


def build_channel_specs(models: dict) -> dict:
    """Ordered channel definitions for M1..M4 from frozen model parameters."""
    m1, m2, m3, m4 = models["m1"], models["m2"], models["m3"], models["m4"]
    return {
        "m1": [
            {"bit": 0, "id": "dp", "prefix": "m1_dp", "mode": "gt", "enter_th": m1["dp_max"], "enabled_rule": "always", "needs_tb": False},
            {"bit": 1, "id": "tb", "prefix": "m1_tb", "mode": "gt", "enter_th": m1["tb_max"], "enabled_rule": "always", "needs_tb": True},
            {"bit": 2, "id": "flow", "prefix": "m1_flow", "mode": "lt", "enter_th": m1["flow_min_running"], "enabled_rule": "running", "needs_tb": False},
            {"bit": 3, "id": "ppost", "prefix": "m1_ppost", "mode": "lt", "enter_th": m1["ppost_min_running"], "enabled_rule": "running", "needs_tb": False},
        ],
        "m2": [
            {"bit": 0, "id": "t2", "prefix": "m2_t2", "mode": "gt", "enter_th": m2["t2_thresh"], "enabled_rule": "running", "needs_tb": True},
        ],
        "m3": [
            {"bit": 0, "id": "dp", "prefix": "m3_dp", "mode": "abs_gt", "enter_th": m3["dp_thresh"], "enabled_rule": "regime_guard", "needs_tb": False},
            {"bit": 1, "id": "q", "prefix": "m3_q", "mode": "gt", "enter_th": m3["q_thresh"], "enabled_rule": "regime_guard", "needs_tb": False},
            {"bit": 2, "id": "tb", "prefix": "m3_tb", "mode": "abs_gt", "enter_th": m3["tb_thresh"], "enabled_rule": "regime_guard", "needs_tb": True},
        ],
        "m4": [
            {"bit": 0, "id": "clog", "prefix": "m4_clog", "mode": "gt", "enter_th": m4["r_thresh"], "enabled_rule": "m4_guard", "needs_tb": False},
            {"bit": 1, "id": "flow", "prefix": "m4_flow", "mode": "gt", "enter_th": m4["q_thresh"], "enabled_rule": "m4_guard", "needs_tb": False},
            {"bit": 2, "id": "tb", "prefix": "m4_tb", "mode": "abs_gt", "enter_th": m4["tb_thresh"], "enabled_rule": "always", "needs_tb": True},
        ],
    }


def build_channel_specs_by_models_keys() -> list:
    # Ordered names only (no model values needed for static field list)
    return [
        ("m1", [{"prefix": "m1_dp"}, {"prefix": "m1_tb"}, {"prefix": "m1_flow"}, {"prefix": "m1_ppost"}]),
        ("m2", [{"prefix": "m2_t2"}]),
        ("m3", [{"prefix": "m3_dp"}, {"prefix": "m3_q"}, {"prefix": "m3_tb"}]),
        ("m4", [{"prefix": "m4_clog"}, {"prefix": "m4_flow"}, {"prefix": "m4_tb"}]),
    ]


POINTWISE_FIELDNAMES = build_pointwise_fieldnames()

EVENT_CSV_FIELDNAMES = [
    "seed", "scenario", "method", "event_id", "start_index", "end_index", "start_t", "end_t",
    "span_s", "duration_s", "start_fault_active", "end_fault_active", "crosses_fault_boundary",
    "onset_class", "end_reason", "retrigger_count", "start_channel_mask", "fusion_mode_max",
    "overlaps_fault", "overlaps_normal", "attribution_label",
]

# Bit positions for packed per-channel flags integer in pointwise CSV
FLAG_ENABLED_BIT = 1 << 0
FLAG_CH_VALID_BIT = 1 << 1
FLAG_TS_OK_BIT = 1 << 2
FLAG_EXCEED_BIT = 1 << 3
FLAG_BELOW_REL_BIT = 1 << 4
FLAG_ALARM_BIT = 1 << 5
FLAG_RETRIGGER_BIT = 1 << 6


def compute_signal_scores(rows: list, fs: float, models: dict) -> dict:
    """Compute per-channel scores and data_valid/enabled sequences with frozen R11-R filter equations.

    On uniform regular timestamps (ts_ok and not gap_jump) dt_step == 1/fs, so filter scores are
    bit-identical to R11-R. Invalid/duplicate/rollback timestamps and excessive time gaps freeze
    filter integration (never inject dynamics from unobserved intervals).
    """
    dt = 1.0 / fs
    max_gap_s = MAX_GAP_FACTOR * dt
    tau = models["ewma_tau_s"]
    m2, m3, m4 = models["m2"], models["m3"], models["m4"]

    ewma_t2 = 0.0
    ewma_m3_dp = 0.0
    ewma_m3_q = 0.0
    ewma_m3_tb = 0.0
    ewma_m4_r = 0.0
    ewma_m4_q = 0.0
    ewma_m4_tb = 0.0
    tb_obs = rows[0]["bearing_temp"] if rows[0]["bearing_temp"] is not None else rows[0]["oil_temp"] + 4.0
    last_tb = tb_obs
    hw_t = None

    data = {}
    for fam, chans in build_channel_specs(models).items():
        data[fam] = {ch["id"]: {"score": [], "enabled": [], "data_valid": []} for ch in chans}

    for r in rows:
        t = r["t"]
        ts_ok = isinstance(t, (int, float)) and math.isfinite(t) and (hw_t is None or t > hw_t)
        dt_step = (t - hw_t) if (ts_ok and hw_t is not None) else dt
        gap_jump = bool(ts_ok and hw_t is not None and dt_step > max_gap_s + 1e-9)
        if ts_ok:
            hw_t = t
        do_ew = ts_ok and not gap_jump

        tb_raw = r["bearing_temp"]
        # Internal filter value for M2/M3 continuity retains baseline last_tb fill, while
        # data_valid=False on missing temperature prevents any exceedance evidence at that point.
        tb_val = last_tb if tb_raw is None else tb_raw
        if tb_raw is not None:
            last_tb = tb_raw
        running = r["rpm"] > 10.0
        flow_gt1 = r["flow"] > 1.0
        en3 = running and flow_gt1
        en4 = running and flow_gt1 and r["mu_est_mpas"] > 1.0

        if do_ew:
            alpha_s = ewma_alpha(dt_step, tau)
            decay_s = math.exp(-dt_step / DECAY_TAU_S)

            if running:
                t2 = _compute_m2_t2(r, tb_val, m2)
                ewma_t2 = (1.0 - alpha_s) * ewma_t2 + alpha_s * t2
            else:
                ewma_t2 *= decay_s

            if en3:
                q_pred = Q_PER_RPM_NOM * r["rpm"]
                dp_pred = R0_FILTER_NOM * r["mu_est_mpas"] * q_pred
                z_dp = (r["delta_p"] - dp_pred) / max(0.18, 0.14 * dp_pred)
                z_q = (r["flow"] - q_pred) / m3["q_std"]
                tb_static = r["oil_temp"] + 0.18 * r["rpm"]
                z_tb = (tb_val - tb_static - m3["m3_tb_mean"]) / m3["m3_tb_std"]
                ewma_m3_dp = (1.0 - alpha_s) * ewma_m3_dp + alpha_s * z_dp
                ewma_m3_q = (1.0 - alpha_s) * ewma_m3_q + alpha_s * z_q
                ewma_m3_tb = (1.0 - alpha_s) * ewma_m3_tb + alpha_s * z_tb
            else:
                ewma_m3_dp *= decay_s
                ewma_m3_q *= decay_s
                ewma_m3_tb *= decay_s

            mu = r["mu_est_mpas"]
            heat = K_HEAT_BEARING_MECH * r["rpm"] * (r["torque"] / 55.0) + K_HEAT_BEARING_VISC * mu * (r["rpm"] / 80.0) ** 2
            h_cool = H_COOL_BASE + H_COOL_FLOW * r["flow"]
            tb_obs = tb_obs + dt_step * (heat - h_cool * (tb_obs - r["oil_temp"]) - H_AMB_NOM * (tb_obs - T_AMB_NOM))
            if tb_raw is not None:
                z_tb_phys = (tb_raw - tb_obs - m4["tb_mean"]) / m4["tb_std"]
                ewma_m4_tb = (1.0 - alpha_s) * ewma_m4_tb + alpha_s * z_tb_phys

            if en4:
                r_eff = r["delta_p"] / (mu * r["flow"])
                z_r = (r_eff - m4["r_mean"]) / m4["r_std"]
                z_q4 = (r["flow"] - Q_PER_RPM_NOM * r["rpm"] - m4["q_mean"]) / m4["q_std"]
                ewma_m4_r = (1.0 - alpha_s) * ewma_m4_r + alpha_s * z_r
                ewma_m4_q = (1.0 - alpha_s) * ewma_m4_q + alpha_s * z_q4
            else:
                ewma_m4_r *= decay_s
                ewma_m4_q *= decay_s

        # Record M1 scores (raw physical quantities; tb uses measured bearing_temp ONLY, never last_tb)
        data["m1"]["dp"]["score"].append(r["delta_p"])
        data["m1"]["dp"]["enabled"].append(True)
        data["m1"]["dp"]["data_valid"].append(r["delta_p"] is not None and math.isfinite(r["delta_p"]))

        data["m1"]["tb"]["score"].append(tb_raw if tb_raw is not None else None)
        data["m1"]["tb"]["enabled"].append(True)
        data["m1"]["tb"]["data_valid"].append(tb_raw is not None and math.isfinite(tb_raw))

        data["m1"]["flow"]["score"].append(r["flow"])
        data["m1"]["flow"]["enabled"].append(running)
        data["m1"]["flow"]["data_valid"].append(r["flow"] is not None and math.isfinite(r["flow"]))

        data["m1"]["ppost"]["score"].append(r["p_post"])
        data["m1"]["ppost"]["enabled"].append(running)
        data["m1"]["ppost"]["data_valid"].append(r["p_post"] is not None and math.isfinite(r["p_post"]))

        # Record M2 scores
        data["m2"]["t2"]["score"].append(ewma_t2)
        data["m2"]["t2"]["enabled"].append(running)
        data["m2"]["t2"]["data_valid"].append(tb_raw is not None)

        # Record M3 scores
        data["m3"]["dp"]["score"].append(ewma_m3_dp)
        data["m3"]["dp"]["enabled"].append(en3)
        data["m3"]["dp"]["data_valid"].append(True)
        data["m3"]["q"]["score"].append(-ewma_m3_q)
        data["m3"]["q"]["enabled"].append(en3)
        data["m3"]["q"]["data_valid"].append(True)
        data["m3"]["tb"]["score"].append(ewma_m3_tb)
        data["m3"]["tb"]["enabled"].append(en3)
        data["m3"]["tb"]["data_valid"].append(tb_raw is not None)

        # Record M4 scores
        data["m4"]["clog"]["score"].append(ewma_m4_r)
        data["m4"]["clog"]["enabled"].append(en4)
        data["m4"]["clog"]["data_valid"].append(True)
        data["m4"]["flow"]["score"].append(-ewma_m4_q)
        data["m4"]["flow"]["enabled"].append(en4)
        data["m4"]["flow"]["data_valid"].append(True)
        data["m4"]["tb"]["score"].append(ewma_m4_tb)
        data["m4"]["tb"]["enabled"].append(True)
        data["m4"]["tb"]["data_valid"].append(tb_raw is not None)

    return data


def evaluate_methods(scenario: dict, models: dict) -> tuple:
    """Run M1-M4 through the R11-R1 three-layer pipeline. Returns (run_dict, pointwise_dict_rows)."""
    rows = scenario["rows"]
    fs = scenario["fs"]
    dt = 1.0 / fs
    fault_start = scenario["fault_start_s"]
    fault_type = scenario["fault_type"]
    persist_s = models["persist_duration_s"]

    timestamps = [r["t"] for r in rows]
    fault_active = [bool(r["fault_active"]) for r in rows]
    scores_in = compute_signal_scores(rows, fs, models)
    ch_specs = build_channel_specs(models)

    metrics = {}
    events = {}
    fam_fused = {}
    fam_ch_steps = {}

    for fam in FAMILY_ORDER:
        specs = ch_specs[fam]
        names = [ch["id"] for ch in specs]
        ch_steps_list = []
        for ch in specs:
            d = scores_in[fam][ch["id"]]
            steps = asm.run_channel_state_machine(
                timestamps, d["enabled"], d["data_valid"], d["score"],
                enter_th=ch["enter_th"], mode=ch["mode"], persist_s=persist_s, expected_dt_s=dt,
            )
            ch_steps_list.append(steps)
        fused = asm.fuse_channel_results(timestamps, ch_steps_list, names, dt, attribution=(fam == "m4"))
        fam_ch_steps[fam] = ch_steps_list
        fam_fused[fam] = fused

        m_name = FAMILY_METHOD_KEY[fam]
        m_dict, ev_list = compute_run_metrics(
            timestamps=timestamps,
            fault_active=fault_active,
            raw_seq=[f["raw"] for f in fused],
            confirmed_seq=[f["alarm"] for f in fused],
            fault_start_s=fault_start,
            fault_type=fault_type,
            dt=dt,
            attr_seq=[f["attr"] for f in fused] if fam == "m4" else None,
            event_id_seq=[f["event_id"] for f in fused],
            valid_eval_seq=[
                bool(f["enabled_mask"] == f["valid_mask"] and f["ts_ok_row"] == 1)
                for f in fused
            ],
            fusion_modes=[f["fusion_mode"] for f in fused],
            ch_alarm_masks=[f["ch_alarm_mask"] for f in fused],
            rel_strs=[f["rel_str"] for f in fused],
            retrigger_seq=[f["retrig"] for f in fused],
            expected_dt_s=dt,
            return_events=True,
        )
        metrics[m_name] = m_dict
        events[m_name] = ev_list

    pointwise = []
    for i in range(len(rows)):
        r = rows[i]
        pw = {
            "seed": scenario["seed"],
            "scenario": scenario["name"],
            "t": r["t"],
            "fault_active": 1 if fault_active[i] else 0,
            "fault_type": fault_type,
            "fault_start_s": "" if fault_start is None else fault_start,
        }
        for col in SENSOR_CSV_COLUMNS:
            val = r[col]
            pw[col] = "" if val is None else val

        for fam in FAMILY_ORDER:
            specs = ch_specs[fam]
            for c_idx, ch in enumerate(specs):
                st_o = fam_ch_steps[fam][c_idx][i]
                sc_val = scores_in[fam][ch["id"]]["score"][i]
                pw[f"{ch['prefix']}_score"] = "" if sc_val is None else sc_val
                pw[f"{ch['prefix']}_state"] = st_o["state"]
                pw[f"{ch['prefix']}_dur"] = st_o["dur_s"]
                pw[f"{ch['prefix']}_recov"] = st_o["recov_s"]
                pw[f"{ch['prefix']}_hold"] = st_o["hold_s"]
                flags = 0
                flags |= FLAG_ENABLED_BIT if st_o["enabled"] else 0
                flags |= FLAG_CH_VALID_BIT if st_o["ch_valid"] else 0
                flags |= FLAG_TS_OK_BIT if st_o["ts_ok"] else 0
                flags |= FLAG_EXCEED_BIT if st_o["exceed"] else 0
                flags |= FLAG_BELOW_REL_BIT if st_o["below_rel"] else 0
                flags |= FLAG_ALARM_BIT if st_o["alarm"] else 0
                flags |= FLAG_RETRIGGER_BIT if st_o["retrigger"] else 0
                pw[f"{ch['prefix']}_flags"] = flags

            fus = fam_fused[fam][i]
            pw[f"{fam}_raw"] = fus["raw"]
            pw[f"{fam}_alarm"] = fus["alarm"]
            pw[f"{fam}_event_id"] = fus["event_id"]
            pw[f"{fam}_fusion_mode"] = fus["fusion_mode"]
            pw[f"{fam}_enabled_mask"] = fus["enabled_mask"]
            pw[f"{fam}_valid_mask"] = fus["valid_mask"]
            pw[f"{fam}_exceed_mask"] = fus["exceed_mask"]
            pw[f"{fam}_ch_alarm_mask"] = fus["ch_alarm_mask"]
            pw[f"{fam}_new_confirm_mask"] = fus["new_confirm_mask"]
            pw[f"{fam}_rel"] = fus["rel_str"]
            valid_eval = bool(fus["enabled_mask"] == fus["valid_mask"] and fus["ts_ok_row"] == 1)
            pw[f"{fam}_valid_eval"] = 1 if valid_eval else 0
            if fam == "m4":
                pw["m4_attr"] = fus["attr"]

        pointwise.append(pw)

    return {
        "scenario": scenario["name"],
        "seed": scenario["seed"],
        "fs": fs,
        "anti_aliasing": scenario["anti_aliasing"],
        "noise_scale": scenario["noise_scale"],
        "fault_type": fault_type,
        "fault_start_s": fault_start,
        "methods": metrics,
        "events": events,
    }, pointwise


def aggregate_seed_runs(runs: list) -> dict:
    """Aggregate R11-R1 engineering metrics across independent test seeds.

    Preserves all legacy aggregate keys used by callers/reports and adds per-seed arrays,
    standard deviations, worst-case values, event-duration & recurrence statistics, and
    multi-denominator uncertain-attribution ratios.
    """
    assert runs, "runs must be non-empty"
    ref = runs[0]
    n_seeds = len(runs)
    agg_methods = {}

    def _stats(vals):
        m, s = _mean_std(vals)
        return round(m, 2), round(s, 2), round(max(vals), 2)

    def _mean_or_none(vals):
        vv = [v for v in vals if v is not None]
        return round(sum(vv) / len(vv), 2) if vv else None

    for m_name, _, _ in METHODS:
        ms = [r["methods"][m_name] for r in runs]
        far_vals = [x["point_far_pct"] for x in ms]
        fa_ev_hr = [x["false_alarm_events_per_hour"] for x in ms]
        far_mean, far_std = _mean_std(far_vals)
        ev_mean, ev_std = _mean_std(fa_ev_hr)
        fa_cnts = [x["false_alarm_events"] for x in ms]
        al_cnts = [x["alarm_count"] for x in ms]
        fa_durs = [x["false_alarm_duration_s"] for x in ms]

        entry = {
            "n_seeds": n_seeds,
            "point_far_pct_mean": round(far_mean, 2),
            "point_far_pct_std": round(far_std, 2),
            "point_far_pct_worst": round(max(far_vals), 2),
            "point_far_pct_min": round(min(far_vals), 2),
            "point_far_pct_per_seed": list(far_vals),
            "point_far_time_weighted_pct_mean": _mean_or_none([x["point_far_time_weighted_pct"] for x in ms]),
            "point_far_valid_obs_pct_mean": _mean_or_none([x["point_far_valid_obs_pct"] for x in ms]),
            "false_alarm_events_mean": round(_mean_std(fa_cnts)[0], 2),
            "false_alarm_events_std": round(_mean_std(fa_cnts)[1], 2),
            "false_alarm_events_worst": max(fa_cnts),
            "false_alarm_events_per_seed": list(fa_cnts),
            "false_alarm_events_per_hour_mean": round(ev_mean, 2),
            "false_alarm_events_per_hour_std": round(ev_std, 2),
            "false_alarm_events_per_hour_worst": round(max(fa_ev_hr), 2),
            "false_alarm_events_per_hour_min": round(min(fa_ev_hr), 2),
            "false_alarm_events_per_hour_per_seed": list(fa_ev_hr),
            "false_alarm_events_overlap_normal_total": sum(x["false_alarm_events_overlap_normal"] for x in ms),
            "boundary_straddling_events_total": sum(x["boundary_straddling_events"] for x in ms),
            "false_alarm_duration_s_mean": _stats(fa_durs)[0],
            "false_alarm_duration_s_std": _stats(fa_durs)[1],
            "false_alarm_duration_s_worst": _stats(fa_durs)[2],
            "false_alarm_duration_s_per_seed": list(fa_durs),
            "false_alarm_duration_ratio_pct_mean": _mean_or_none([x["false_alarm_duration_ratio_pct"] for x in ms]),
            "false_alarm_duration_ratio_pct_worst": max(x["false_alarm_duration_ratio_pct"] for x in ms),
            "false_alarm_mean_span_s_mean": _mean_or_none([x["false_alarm_mean_span_s"] for x in ms]),
            "alarm_count_mean": _stats(al_cnts)[0],
            "alarm_count_std": _stats(al_cnts)[1],
            "alarm_count_worst": max(al_cnts),
            "alarm_count_per_seed": list(al_cnts),
            "alarm_count_total": sum(al_cnts),
            "release_count_total": sum(x["release_count"] for x in ms),
            "open_at_end_count_total": sum(x["open_at_end_count"] for x in ms),
            "alarm_events_per_hour_all_mean": _mean_or_none([x["alarm_events_per_hour_all"] for x in ms]),
            "zero_span_event_count_total": sum(x["zero_span_event_count"] for x in ms),
            "false_alarm_zero_span_count_total": sum(x["false_alarm_zero_span_count"] for x in ms),
            "alarm_recurrence_count_total": sum(x["alarm_recurrence_count"] for x in ms),
            "alarm_recurrence_per_hour_mean": _mean_or_none([x["alarm_recurrence_per_hour"] for x in ms]),
            "alarm_recurrence_per_hour_worst": max(x["alarm_recurrence_per_hour"] for x in ms),
            "false_alarm_recurrence_count_total": sum(x["false_alarm_recurrence_count"] for x in ms),
            "chatter_retrigger_count_total": sum(x["chatter_retrigger_count"] for x in ms),
            "normal_missing_held_alarm_points_total": sum(x["normal_missing_held_alarm_points"] for x in ms),
            "missing_held_alarm_points_total": sum(x["missing_held_alarm_points"] for x in ms),
            "missing_invalid_eval_points_total": sum(x["missing_invalid_eval_points"] for x in ms),
        }

        if ref["fault_type"] != "none":
            first_delays = [x["first_exceed_delay_s"] for x in ms if x["first_exceed_delay_s"] is not None]
            conf_delays = [x["confirm_delay_s"] for x in ms if x["confirm_delay_s"] is not None]
            pt_mdrs = [x["point_mdr_pct"] for x in ms]
            n_det = sum(1 for x in ms if x["detected"])
            pt_mdr_mean, pt_mdr_std = _mean_std(pt_mdrs)

            entry["detected_events"] = n_det
            entry["total_events"] = n_seeds
            entry["event_mdr_pct"] = round((n_seeds - n_det) / n_seeds * 100.0, 2)
            entry["point_mdr_pct_mean"] = round(pt_mdr_mean, 2)
            entry["point_mdr_pct_std"] = round(pt_mdr_std, 2)
            entry["point_mdr_pct_worst"] = round(max(pt_mdrs), 2)
            entry["point_mdr_pct_per_seed"] = list(pt_mdrs)
            entry["point_mdr_time_weighted_pct_mean"] = _mean_or_none([x["point_mdr_time_weighted_pct"] for x in ms])
            entry["point_mdr_valid_obs_pct_mean"] = _mean_or_none([x["point_mdr_valid_obs_pct"] for x in ms])

            if first_delays:
                fd_m, fd_s = _mean_std(first_delays)
                entry["conditional_first_exceed_delay_s_mean"] = round(fd_m, 2)
                entry["conditional_first_exceed_delay_s_std"] = round(fd_s, 2)
                entry["conditional_first_exceed_delay_s_worst"] = round(max(first_delays), 2)
            else:
                entry["conditional_first_exceed_delay_s_mean"] = None
                entry["conditional_first_exceed_delay_s_std"] = None
                entry["conditional_first_exceed_delay_s_worst"] = None
            entry["first_exceed_delay_s_per_seed"] = [x["first_exceed_delay_s"] for x in ms]

            if conf_delays:
                cd_m, cd_s = _mean_std(conf_delays)
                entry["conditional_confirm_delay_s_mean"] = round(cd_m, 2)
                entry["conditional_confirm_delay_s_std"] = round(cd_s, 2)
                entry["conditional_confirm_delay_s_worst"] = round(max(conf_delays), 2)
            else:
                entry["conditional_confirm_delay_s_mean"] = None
                entry["conditional_confirm_delay_s_std"] = None
                entry["conditional_confirm_delay_s_worst"] = None
            entry["confirm_delay_s_per_seed"] = [x["confirm_delay_s"] for x in ms]
            entry["alarm_confirmation_delay_s_mean"] = entry["conditional_confirm_delay_s_mean"]
            entry["pre_fault_alarm_masking_seeds"] = sum(1 for x in ms if x["pre_fault_alarm_masking"])
            entry["fault_episodes_total_sum"] = sum(x["fault_episodes_total"] for x in ms)
            entry["fault_episodes_detected_sum"] = sum(x["fault_episodes_detected"] for x in ms)
            entry["fault_episodes_missed_sum"] = sum(x["fault_episodes_missed"] for x in ms)

            if m_name == "M4_multivariate_physics_ewma_rules":
                exact_n = sum(1 for x in ms if x.get("attribution_exact_match"))
                uncert_n = sum(1 for x in ms if x.get("attribution_uncertain"))
                labels = [x.get("attribution_label", "none") for x in ms]
                entry["attribution_accuracy_pct"] = round(exact_n / n_seeds * 100.0, 2)
                entry["uncertain_attribution_rate_pct"] = round(uncert_n / n_seeds * 100.0, 2)
                entry["attribution_labels"] = labels
                lbl_counts = {}
                for lb in labels:
                    lbl_counts[lb] = lbl_counts.get(lb, 0) + 1
                entry["attribution_label_counts"] = lbl_counts
                f_ev_tot = sum(x["fault_overlap_events"] for x in ms)
                f_ev_exact = sum(x["fault_event_exact_match_count"] for x in ms)
                entry["event_attribution_accuracy_pct"] = round(100.0 * f_ev_exact / f_ev_tot, 2) if f_ev_tot > 0 else None
                entry["uncertain_point_ratio_pct_mean"] = _mean_or_none([x.get("uncertain_point_ratio_pct") for x in ms])
                entry["uncertain_event_ratio_pct_mean"] = _mean_or_none([x.get("uncertain_event_ratio_pct") for x in ms])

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
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="R11-R1 冲压机润滑诊断四类方法5种子独立测试对比">',
        '<rect width="100%" height="100%" fill="#0f172a" rx="10"/>',
        '<text x="24" y="30" fill="#f8fafc" font-size="15" font-weight="700" font-family="system-ui,sans-serif">Content-R11-R1 冲压机润滑系统诊断（1 Hz · 5 独立测试种子 · 三层状态机口径）</text>',
        '<text x="24" y="52" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">左：正常工况点级 FAR 均值 (S1–S3，辅助指标) ｜ 右：典型故障新事件确认延迟均值 (S4–S7，附 检出/总试验数)</text>',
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
    out_path.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))


def write_svg_sampling(sampling_agg: list, out_path: Path):
    """Generate SVG chart comparing 10 Hz / 1 Hz / 0.2 Hz derived from the same 10 Hz latent process
    with unified EWMA tau=4.0s and timestamp persistence=3.0s. Explicitly handles None vs 0.0s.
    """
    w, h = 820, 315
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="同潜过程不同采样率对M4确认延迟的影响">',
        '<rect width="100%" height="100%" fill="#0f172a" rx="10"/>',
        '<text x="24" y="30" fill="#f8fafc" font-size="15" font-weight="700" font-family="system-ui,sans-serif">Content-R11-R1 采样率公平对比（同 10 Hz 潜过程抽取 · τ=4.0s · 通道独立真实时间 3.0s 持续）</text>',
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
    out_path.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))


def write_svg_false_alarm_boundary(agg_scenarios: list, out_path: Path):
    """R11-R1 engineering false-alarm boundary chart: S9 per-seed event frequency & M4 fault detection."""
    w, h = 880, 360
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="Content-R11-R1 S9误报警事件频率与M4检出延迟证据">',
        '<rect width="100%" height="100%" fill="#0f172a" rx="10"/>',
        '<text x="24" y="30" fill="#f8fafc" font-size="15" font-weight="700" font-family="system-ui,sans-serif">Content-R11-R1 工程误报边界（S9 逐种子误报警事件频率与确认延迟/漏检对照）</text>',
        '<text x="24" y="52" fill="#94a3b8" font-size="11" font-family="system-ui,sans-serif">左：S9 参数失配正常工况 M4 每小时误报警事件数（5 独立种子，附点级 FAR% 与误报秒数） ｜ 右：M4 各故障场景条件确认延迟</text>',
    ]
    s9 = next(r for r in agg_scenarios if r["scenario"] == "S9_model_mismatch_normal")
    m4 = s9["methods"]["M4_multivariate_physics_ewma_rules"]
    evh_list = m4["false_alarm_events_per_hour_per_seed"]
    far_list = m4["point_far_pct_per_seed"]
    fdur_list = m4["false_alarm_duration_s_per_seed"]
    max_evh = max(30.0, max(evh_list) * 1.25)
    for idx in range(len(evh_list)):
        y = 92 + idx * 38
        v = evh_list[idx]
        bw = max(2.0, (v / max_evh) * 190.0)
        lines.append(f'<text x="24" y="{y + 14}" fill="#e2e8f0" font-size="11" font-family="system-ui,sans-serif">种子 {TEST_SEEDS[idx]}</text>')
        lines.append(f'<rect x="98" y="{y}" width="{bw:.1f}" height="20" fill="#38bdf8" rx="4"/>')
        lines.append(f'<text x="{106 + bw:.1f}" y="{y + 14}" fill="#cbd5e1" font-size="10.5" font-family="monospace">{v:.1f}/h | FAR {far_list[idx]:.2f}% | {fdur_list[idx]:.0f}s</text>')
    mean_evh = m4["false_alarm_events_per_hour_mean"]
    mx = 98 + (mean_evh / max_evh) * 190.0
    lines.append(f'<line x1="{mx:.1f}" y1="82" x2="{mx:.1f}" y2="272" stroke="#f59e0b" stroke-width="2" stroke-dasharray="4,3"/>')
    lines.append(f'<text x="{mx + 4:.1f}" y="82" fill="#f59e0b" font-size="10" font-family="monospace">mean {mean_evh:.1f}/h</text>')

    fault_scs = [r for r in agg_scenarios if r["scenario"] in (
        "S4_filter_clogging", "S5_flow_anomaly", "S6_sensor_drift_missing",
        "S7_regime_switch_with_clogging", "S8_honest_counterexample_coupled_drift",
        "S10_real_bearing_overheat", "S11_mismatched_filter_clogging",
    )]
    short_labels = ["S4", "S5", "S6", "S7", "S8", "S10", "S11"]
    max_cd = max(60.0, max((r["methods"]["M4_multivariate_physics_ewma_rules"]["conditional_confirm_delay_s_mean"] or 0.0) for r in fault_scs) * 1.2)
    for idx, r in enumerate(fault_scs):
        y = 88 + idx * 28
        m = r["methods"]["M4_multivariate_physics_ewma_rules"]
        cd = m["conditional_confirm_delay_s_mean"]
        det, tot = m["detected_events"], m["total_events"]
        lines.append(f'<text x="500" y="{y + 13}" fill="#e2e8f0" font-size="11" font-family="system-ui,sans-serif">{short_labels[idx]}</text>')
        if cd is None:
            lines.append(f'<rect x="534" y="{y}" width="5" height="16" fill="#475569" rx="2"/>')
            lines.append(f'<text x="545" y="{y + 12}" fill="#fca5a5" font-size="10.5" font-family="monospace">未检出 ({det}/{tot}) MDR=100%</text>')
        else:
            bw = max(4.0, (cd / max_cd) * 190.0)
            lbl = m.get("attribution_labels", ["none"])[0]
            tag = "unc" if str(lbl).endswith("_ambiguous") else "exact"
            lines.append(f'<rect x="534" y="{y}" width="{bw:.1f}" height="16" fill="#10b981" rx="3"/>')
            lines.append(f'<text x="{540 + bw:.1f}" y="{y + 12}" fill="#cbd5e1" font-size="10.5" font-family="monospace">{cd:.1f}s ({det}/{tot}) {tag}</text>')
    lines.append('<text x="24" y="326" fill="#94a3b8" font-size="10" font-family="system-ui,sans-serif">口径说明：每小时误报警事件数为主指标之一；点级 FAR 与误报持续秒数为并列约束披露，不以事后合并事件压低头数。</text>')
    lines.append('<text x="24" y="343" fill="#64748b" font-size="10" font-family="system-ui,sans-serif">unc = thermal_residual_ambiguous（S6/S10 不确定归因保留）；来源：R11-R1 simulate_lubrication_diagnosis.py（纯合成仿真）</text>')
    lines.append('</svg>')
    out_path.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))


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
    samp_scenarios = ["S1_normal_thermal_ramp", "S4_filter_clogging", "S5_flow_anomaly", "S7_regime_switch_with_clogging"]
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

    # 4. Factor separation ablation on S4_filter_clogging (5 test seeds, fixed frozen training/calibration policy)
    factor_ablation = []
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

    ch_specs_1hz = build_channel_specs(frozen_models_1hz)
    channel_config_meta = [
        {
            "family": fam,
            "method": FAMILY_METHOD_KEY[fam],
            "bit": ch["bit"],
            "id": ch["id"],
            "prefix": ch["prefix"],
            "mode": ch["mode"],
            "enterTh": ch["enter_th"],
            "releaseTh": asm.release_threshold_for(ch["enter_th"], ch["mode"], CALIB_MARGIN_FACTOR),
            "enabledRule": ch["enabled_rule"],
            "needsTb": ch["needs_tb"],
        }
        for fam in FAMILY_ORDER for ch in ch_specs_1hz[fam]
    ]

    payload = {
        "schemaVersion": 3,
        "phase": "Content-R11-R1",
        "historyReference": {
            "previousPhase": "Content-R11-R",
            "previousPr": 84,
            "previousMergeCommit": "86b1984fc8876682794f7adc3aae9a389ee6f9b6",
            "archiveDir": "docs/content/robotics-r11/r11-r1/history_r11_r",
            "frozenOriginalPathsUnchanged": [
                "docs/content/robotics-r11/R11_CONTENT_REPORT.md",
                "docs/content/robotics-r11/baseline.json",
                "docs/content/robotics-r11/evidence/",
                "docs/content/robotics-r11/search-eval-r11.json",
            ],
            "note": "This summary reports Content-R11-R1 results only. R11-R original results remain in history_r11_r/ and frozen paths.",
        },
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
        "frozenModelParameters1Hz": frozen_models_1hz,
        "stateMachineConfig": {
            "designDoc": "docs/content/robotics-r11/r11-r1/ALARM_STATE_MACHINE_DESIGN.md",
            "states": {"IDLE": 0, "PENDING": 1, "ACTIVE": 2, "RECOVERING": 3, "HOLD_INVALID": 4},
            "latchedStates": [2, 3, 4],
            "persistDurationS": PERSIST_DURATION_S,
            "calibMarginFactor": CALIB_MARGIN_FACTOR,
            "maxGapFactor": MAX_GAP_FACTOR,
            "maxMissingHoldS": PERSIST_DURATION_S,
            "expectedDtSFormula": "1/fs",
            "recoverySFormula": "expected_dt_s",
            "fusionWindowSFormula": "expected_dt_s",
            "ewmaTauS": EWMA_TAU_S,
            "decayTauS": DECAY_TAU_S,
            "physicsConstants": {
                "R0_FILTER_NOM": R0_FILTER_NOM,
                "Q_PER_RPM_NOM": Q_PER_RPM_NOM,
                "K_HEAT_BEARING_MECH": K_HEAT_BEARING_MECH,
                "K_HEAT_BEARING_VISC": K_HEAT_BEARING_VISC,
                "H_COOL_BASE": H_COOL_BASE,
                "H_COOL_FLOW": H_COOL_FLOW,
                "H_AMB_NOM": H_AMB_NOM,
                "T_AMB_NOM": T_AMB_NOM,
            },
            "channelConfig": channel_config_meta,
            "metricProtocol": "R11-R1 event-level onset classification (never split by fault_active), real-timestamp step weights, pre-fault new-event confirmation rule",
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
        (CASE_DIR / "results_summary.json").write_bytes(
            (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )

        # Aggregated CSV (44 scenario x method rows)
        with (CASE_DIR / "results_summary.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow([
                "scenario", "fs", "fault_type", "method",
                "point_far_pct_mean", "point_far_pct_std", "point_far_pct_worst",
                "fa_events_per_hr_mean", "fa_events_per_hr_std", "fa_events_per_hr_worst",
                "false_alarm_duration_s_mean", "false_alarm_duration_s_worst",
                "alarm_count_mean", "alarm_count_worst", "zero_span_event_count_total",
                "detected_events", "total_events", "event_mdr_pct",
                "point_mdr_pct_mean", "point_mdr_valid_obs_pct_mean",
                "cond_first_exceed_s_mean", "cond_confirm_delay_s_mean", "cond_confirm_delay_s_std", "cond_confirm_delay_s_worst",
                "attribution_accuracy_pct", "uncertain_attribution_rate_pct", "event_attribution_accuracy_pct",
            ])
            for r in agg_scenarios_1hz:
                for m_name, _, _ in METHODS:
                    m = r["methods"][m_name]
                    w.writerow([
                        r["scenario"], r["fs"], r["fault_type"], m_name,
                        m["point_far_pct_mean"], m["point_far_pct_std"], m["point_far_pct_worst"],
                        m["false_alarm_events_per_hour_mean"], m["false_alarm_events_per_hour_std"], m["false_alarm_events_per_hour_worst"],
                        m["false_alarm_duration_s_mean"], m["false_alarm_duration_s_worst"],
                        m["alarm_count_mean"], m["alarm_count_worst"], m["zero_span_event_count_total"],
                        m.get("detected_events", ""), m.get("total_events", ""), m.get("event_mdr_pct", ""),
                        m.get("point_mdr_pct_mean", ""), m.get("point_mdr_valid_obs_pct_mean", ""),
                        m.get("conditional_first_exceed_delay_s_mean", ""), m.get("conditional_confirm_delay_s_mean", ""),
                        m.get("conditional_confirm_delay_s_std", ""), m.get("conditional_confirm_delay_s_worst", ""),
                        m.get("attribution_accuracy_pct", ""), m.get("uncertain_attribution_rate_pct", ""),
                        m.get("event_attribution_accuracy_pct", ""),
                    ])

        # Per-seed CSV (11 scenarios x 5 seeds x 4 methods = 220 rows) for direct audit of 5-seed statistics
        with (CASE_DIR / "results_per_seed.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow([
                "scenario", "seed", "fs", "fault_type", "method",
                "point_far_pct", "false_alarm_events", "false_alarm_events_per_hour",
                "false_alarm_duration_s", "alarm_count", "release_count", "zero_span_event_count",
                "alarm_recurrence_count", "first_exceed_delay_s", "confirm_delay_s",
                "point_mdr_pct", "point_mdr_valid_obs_pct", "event_mdr_pct", "detected",
                "missing_held_alarm_points", "missing_invalid_eval_points",
                "attribution_label", "attribution_exact_match", "attribution_uncertain",
            ])
            for r in per_seed_runs_1hz:
                for m_name, _, _ in METHODS:
                    m = r["methods"][m_name]
                    w.writerow([
                        r["scenario"], r["seed"], r["fs"], r["fault_type"], m_name,
                        m["point_far_pct"], m["false_alarm_events"], m["false_alarm_events_per_hour"],
                        m["false_alarm_duration_s"], m["alarm_count"], m["release_count"], m["zero_span_event_count"],
                        m["alarm_recurrence_count"], "" if m["first_exceed_delay_s"] is None else m["first_exceed_delay_s"],
                        "" if m["confirm_delay_s"] is None else m["confirm_delay_s"],
                        "" if m["point_mdr_pct"] is None else m["point_mdr_pct"],
                        "" if m["point_mdr_valid_obs_pct"] is None else m["point_mdr_valid_obs_pct"],
                        "" if m["event_mdr_pct"] is None else m["event_mdr_pct"],
                        1 if m["detected"] else 0, m["missing_held_alarm_points"], m["missing_invalid_eval_points"],
                        m.get("attribution_label", ""), "" if "attribution_exact_match" not in m else (1 if m["attribution_exact_match"] else 0),
                        "" if "attribution_uncertain" not in m else (1 if m["attribution_uncertain"] else 0),
                    ])

        # Event-level evidence CSV (every alarm event of all 55 runs x 4 methods)
        with (CASE_DIR / "alarm_events_1hz.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(EVENT_CSV_FIELDNAMES)
            for r in per_seed_runs_1hz:
                for m_name, _, _ in METHODS:
                    for ev in r["events"][m_name]:
                        w.writerow([
                            r["seed"], r["scenario"], m_name,
                            ev["event_id"], ev["start_index"], ev["end_index"], ev["start_t"], ev["end_t"],
                            ev["span_s"], ev["duration_s"],
                            1 if ev["start_fault_active"] else 0, 1 if ev["end_fault_active"] else 0,
                            1 if ev["crosses_fault_boundary"] else 0,
                            ev["onset_class"], ev["end_reason"], ev["retrigger_count"],
                            ev["start_channel_mask"], ev["fusion_mode_max"],
                            1 if ev["overlaps_fault"] else 0, 1 if ev["overlaps_normal"] else 0,
                            ev["attribution_label"],
                        ])

        # Deterministic gzipped rich pointwise evidence (33,000 rows at 1 Hz)
        buf = io.StringIO(newline="")
        pw_writer = csv.DictWriter(buf, fieldnames=POINTWISE_FIELDNAMES, lineterminator="\n", extrasaction="raise")
        pw_writer.writeheader()
        pw_writer.writerows(all_pointwise_1hz)
        gz_bytes = gzip.compress(buf.getvalue().encode("utf-8"), compresslevel=9, mtime=0)
        (CASE_DIR / "pointwise_alarms_1hz.csv.gz").write_bytes(gz_bytes)

        # Sample nominal time-series (S7 first test seed, every 2s -> 300 rows, LF)
        with (CASE_DIR / "s7_timeseries_sample.csv").open("w", encoding="utf-8", newline="") as f:
            cols = ["t", "rpm", "torque", "oil_temp", "nu_est_mm2s", "rho_est_g_cm3", "mu_est_mpas", "p_pump", "p_post", "delta_p", "flow", "bearing_temp", "fault_active"]
            w = csv.DictWriter(f, fieldnames=cols, lineterminator="\n")
            w.writeheader()
            for r in s7_sample_rows[::2]:
                w.writerow({c: ("" if r[c] is None else r[c]) for c in cols})

        write_svg_comparison(agg_scenarios_1hz, CASE_DIR / "fig1_lubrication_comparison.svg")
        write_svg_sampling(sampling_agg, CASE_DIR / "fig2_sampling_tradeoff.svg")
        write_svg_false_alarm_boundary(agg_scenarios_1hz, CASE_DIR / "fig3_false_alarm_boundary.svg")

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
