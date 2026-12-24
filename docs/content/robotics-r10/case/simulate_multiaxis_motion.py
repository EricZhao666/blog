"""
Content-R10 Reproducible Engineering Case Study
Two-Axis Flexible Servo Motion Control: Trajectory Planning, Input Shaping & Cross-Coupled Control

Synthetic simulation model (NOT real industrial field measurements).
Strictly separates:
  1. Command smoothness & kinematic constraints (pos, vel, acc, jerk)
  2. Servo tracking & multi-axis contour synchronization error
  3. Flexible-load residual mechanical vibration & settling time
"""
import csv
import json
import math
import os
from dataclasses import dataclass, asdict
from typing import Dict, List, Tuple

import numpy as np

DT = 0.001  # 1 kHz servo sampling period (s)
SUBSTEPS = 4  # RK4 substeps per 1 ms sample


@dataclass
class AxisParams:
    m_motor: float      # equivalent motor mass (kg)
    m_load: float       # equivalent load mass (kg)
    f_n: float          # load natural frequency (Hz)
    zeta: float         # structural damping ratio
    b_motor: float      # motor viscous friction (N*s/m)
    b_load: float       # load viscous friction (N*s/m)
    kp: float           # position loop proportional gain
    kd: float           # velocity loop proportional gain
    ki: float           # integral gain
    u_max: float        # actuator force saturation (N)

    @property
    def k_s(self) -> float:
        wn = 2.0 * math.pi * self.f_n
        return self.m_load * (wn ** 2)

    @property
    def c_s(self) -> float:
        wn = 2.0 * math.pi * self.f_n
        return 2.0 * self.zeta * self.m_load * wn


@dataclass
class ScenarioConfig:
    id: str
    label: str
    dx: float
    dy: float
    v_max: float
    a_max: float
    j_max: float
    fn_x: float
    fn_y: float
    zeta_x: float
    zeta_y: float
    m_load_x: float
    m_load_y: float
    u_max: float
    fn_design_x: float = 8.5
    fn_design_y: float = 10.2
    zeta_design: float = 0.03


def make_scenarios() -> List[ScenarioConfig]:
    return [
        ScenarioConfig(
            id="S1_nominal",
            label="标称工况（长行程双轴异构柔性谐振）",
            dx=0.60, dy=0.45, v_max=0.80, a_max=3.20, j_max=45.0,
            fn_x=8.5, fn_y=10.2, zeta_x=0.03, zeta_y=0.03,
            m_load_x=1.80, m_load_y=1.20, u_max=22.0,
        ),
        ScenarioConfig(
            id="S2_freq_minus15",
            label="谐振频率负漂移 -15%（结构刚度退化/失配）",
            dx=0.60, dy=0.45, v_max=0.80, a_max=3.20, j_max=45.0,
            fn_x=8.5 * 0.85, fn_y=10.2 * 0.85, zeta_x=0.03, zeta_y=0.03,
            m_load_x=1.80, m_load_y=1.20, u_max=22.0,
        ),
        ScenarioConfig(
            id="S3_freq_plus15",
            label="谐振频率正漂移 +15%（轻载/刚度偏高失配）",
            dx=0.60, dy=0.45, v_max=0.80, a_max=3.20, j_max=45.0,
            fn_x=8.5 * 1.15, fn_y=10.2 * 1.15, zeta_x=0.03, zeta_y=0.03,
            m_load_x=1.80, m_load_y=1.20, u_max=22.0,
        ),
        ScenarioConfig(
            id="S4_load_mass_plus35",
            label="X 轴负载增大 +35%（强惯量不对称与频率偏移）",
            dx=0.60, dy=0.45, v_max=0.80, a_max=3.20, j_max=45.0,
            fn_x=8.5 / math.sqrt(1.35), fn_y=10.2, zeta_x=0.03, zeta_y=0.03,
            m_load_x=1.80 * 1.35, m_load_y=1.20, u_max=22.0,
        ),
        ScenarioConfig(
            id="S5_tight_saturation",
            label="执行器饱和受限（u_max = 7.2 N）",
            dx=0.60, dy=0.45, v_max=0.80, a_max=3.20, j_max=45.0,
            fn_x=8.5, fn_y=10.2, zeta_x=0.03, zeta_y=0.03,
            m_load_x=1.80, m_load_y=1.20, u_max=7.2,
        ),
        ScenarioConfig(
            id="S6_short_stroke",
            label="短行程高频点位（L = 0.12 m，节拍敏感工况）",
            dx=0.096, dy=0.072, v_max=0.80, a_max=3.20, j_max=45.0,
            fn_x=8.5, fn_y=10.2, zeta_x=0.03, zeta_y=0.03,
            m_load_x=1.80, m_load_y=1.20, u_max=22.0,
        ),
    ]


# ---------------- 1D Path Parameterization s(t) in [0, L] ----------------

def gen_trapezoidal(L: float, v_max: float, a_max: float, dt: float = DT) -> Tuple[np.ndarray, float]:
    t_acc = v_max / a_max
    d_acc = 0.5 * a_max * t_acc * t_acc
    if 2.0 * d_acc >= L:
        t_acc = math.sqrt(L / a_max)
        t_cruise = 0.0
        v_peak = a_max * t_acc
    else:
        t_cruise = (L - 2.0 * d_acc) / v_max
        v_peak = v_max
    T = 2.0 * t_acc + t_cruise
    n = int(math.ceil(T / dt)) + 1
    t = np.arange(n) * dt
    s = np.zeros(n)
    for i, ti in enumerate(t):
        if ti <= t_acc:
            s[i] = 0.5 * a_max * ti * ti
        elif ti <= t_acc + t_cruise:
            s[i] = 0.5 * a_max * t_acc * t_acc + v_peak * (ti - t_acc)
        elif ti < T:
            tr = T - ti
            s[i] = L - 0.5 * a_max * tr * tr
        else:
            s[i] = L
    return s, T


def gen_quintic(L: float, v_max: float, a_max: float, j_max: float, dt: float = DT) -> Tuple[np.ndarray, float]:
    T_v = (15.0 * L) / (8.0 * v_max)
    T_a = math.sqrt((10.0 * L) / (math.sqrt(3.0) * a_max))
    T_j = ((60.0 * L) / j_max) ** (1.0 / 3.0)
    T = max(T_v, T_a, T_j)
    n = int(math.ceil(T / dt)) + 1
    t = np.arange(n) * dt
    tau = np.clip(t / T, 0.0, 1.0)
    s = L * (10.0 * tau**3 - 15.0 * tau**4 + 6.0 * tau**5)
    return s, T


def _scurve_params(L: float, v_lim: float, a_lim: float, j_lim: float) -> Tuple[float, float, float, float]:
    """Compute exact (Tj, Ta, Tv, T) for symmetric rest-to-rest 7-segment S-curve."""
    if v_lim * j_lim < a_lim * a_lim:
        Tj = math.sqrt(v_lim / j_lim)
        Ta = 2.0 * Tj
    else:
        Tj = a_lim / j_lim
        Ta = Tj + v_lim / a_lim
    if v_lim * Ta <= L:
        Tv = (L - v_lim * Ta) / v_lim
        return Tj, Ta, Tv, 2.0 * Ta + Tv

    lo, hi = 1e-9, v_lim
    for _ in range(100):
        mid = 0.5 * (lo + hi)
        if mid * j_lim < a_lim * a_lim:
            tj_m = math.sqrt(mid / j_lim)
            ta_m = 2.0 * tj_m
        else:
            tj_m = a_lim / j_lim
            ta_m = tj_m + mid / a_lim
        if mid * ta_m < L:
            lo = mid
        else:
            hi = mid
    v_eff = 0.5 * (lo + hi)
    if v_eff * j_lim < a_lim * a_lim:
        Tj = math.sqrt(v_eff / j_lim)
        Ta = 2.0 * Tj
    else:
        Tj = a_lim / j_lim
        Ta = Tj + v_eff / a_lim
    return Tj, Ta, 0.0, 2.0 * Ta


def gen_scurve(L: float, v_max: float, a_max: float, j_max: float, dt: float = DT) -> Tuple[np.ndarray, float]:
    """Exact analytical piecewise-cubic evaluation of 7-segment symmetric S-curve."""
    Tj, Ta, Tv, T = _scurve_params(L, v_max, a_max, j_max)
    # Build 7 segment durations and constant jerks
    durs = [Tj, max(0.0, Ta - 2.0 * Tj), Tj, Tv, Tj, max(0.0, Ta - 2.0 * Tj), Tj]
    jerks = [j_max, 0.0, -j_max, 0.0, -j_max, 0.0, j_max]

    # Precompute exact boundary states (t0, p0, v0, a0, jk, dur)
    segs = []
    t0 = p0 = v0 = a0 = 0.0
    for dur, jk in zip(durs, jerks):
        segs.append((t0, p0, v0, a0, jk, dur))
        p0 = p0 + v0 * dur + 0.5 * a0 * dur * dur + (1.0 / 6.0) * jk * (dur ** 3)
        v0 = v0 + a0 * dur + 0.5 * jk * (dur ** 2)
        a0 = a0 + jk * dur
        t0 = t0 + dur

    n = int(math.ceil(T / dt)) + 1
    t_arr = np.arange(n) * dt
    s_out = np.zeros(n)
    for i, ti in enumerate(t_arr):
        if ti >= T:
            s_out[i] = L
            continue
        for st_t0, st_p0, st_v0, st_a0, st_jk, st_dur in segs:
            if ti <= st_t0 + st_dur + 1e-12:
                tau = max(0.0, ti - st_t0)
                s_out[i] = st_p0 + st_v0 * tau + 0.5 * st_a0 * tau * tau + (1.0 / 6.0) * st_jk * (tau ** 3)
                break
    return s_out, T


def design_zvd_shaper(f_n: float, zeta: float) -> Tuple[List[float], List[float]]:
    """Zero Vibration Derivative (ZVD) 3-impulse input shaper."""
    K = math.exp(-zeta * math.pi / math.sqrt(1.0 - zeta * zeta))
    denom = 1.0 + 2.0 * K + K * K
    amps = [1.0 / denom, (2.0 * K) / denom, (K * K) / denom]
    td = 1.0 / (f_n * math.sqrt(1.0 - zeta * zeta))
    times = [0.0, 0.5 * td, td]
    return amps, times


def apply_input_shaper(ref: np.ndarray, amps: List[float], times: List[float], dt: float = DT) -> Tuple[np.ndarray, float]:
    t_delay = times[-1]
    extra = int(math.ceil(t_delay / dt)) + 1
    n_in = len(ref)
    n_out = n_in + extra
    shaped = np.zeros(n_out)
    for A, tk in zip(amps, times):
        shift = tk / dt
        k0 = int(math.floor(shift))
        frac = shift - k0
        for i in range(n_out):
            idx = i - k0
            if idx <= 0:
                val = ref[0]
            elif idx >= n_in:
                val = ref[-1]
            else:
                v0 = ref[idx - 1]
                v1 = ref[idx]
                val = (1.0 - frac) * v1 + frac * v0
            shaped[i] += A * val
    return shaped, t_delay


# ---------------- Two-Mass Flexible Servo Plant Simulation ----------------

def simulate_two_axis(
    cfg: ScenarioConfig,
    strategy: str,
    return_series: bool = False,
) -> Dict:
    L = math.hypot(cfg.dx, cfg.dy)
    cos_t = cfg.dx / L
    sin_t = cfg.dy / L

    ax_x = AxisParams(
        m_motor=1.10, m_load=cfg.m_load_x, f_n=cfg.fn_x, zeta=cfg.zeta_x,
        b_motor=2.8, b_load=0.35, kp=1500.0, kd=92.0, ki=380.0, u_max=cfg.u_max,
    )
    ax_y = AxisParams(
        m_motor=0.95, m_load=cfg.m_load_y, f_n=cfg.fn_y, zeta=cfg.zeta_y,
        b_motor=2.4, b_load=0.28, kp=1750.0, kd=98.0, ki=440.0, u_max=cfg.u_max,
    )

    if strategy == "A_trapezoidal":
        s_cmd, T_cmd = gen_trapezoidal(L, cfg.v_max, cfg.a_max, DT)
        use_ccc = False
    elif strategy == "B_quintic":
        s_cmd, T_cmd = gen_quintic(L, cfg.v_max, cfg.a_max, cfg.j_max, DT)
        use_ccc = False
    elif strategy == "C_scurve":
        s_cmd, T_cmd = gen_scurve(L, cfg.v_max, cfg.a_max, cfg.j_max, DT)
        use_ccc = False
    elif strategy == "D_scurve_zvd_ccc":
        s_base, T_base = gen_scurve(L, cfg.v_max, cfg.a_max, cfg.j_max, DT)
        amps, times = design_zvd_shaper(cfg.fn_design_x, cfg.zeta_design)
        s_cmd, t_delay = apply_input_shaper(s_base, amps, times, DT)
        T_cmd = T_base + t_delay
        use_ccc = True
    else:
        raise ValueError(f"Unknown strategy: {strategy}")

    x_ref = s_cmd * cos_t
    y_ref = s_cmd * sin_t

    # Command derivatives on s_cmd
    v_cmd = np.gradient(s_cmd, DT)
    a_cmd = np.gradient(v_cmd, DT)
    j_cmd = np.gradient(a_cmd, DT)

    v_peak = float(np.max(np.abs(v_cmd)))
    a_peak = float(np.max(np.abs(a_cmd)))
    j_peak = float(np.max(np.abs(j_cmd)))
    viol_v = v_peak > cfg.v_max * 1.02
    viol_a = a_peak > cfg.a_max * 1.02
    viol_j = j_peak > cfg.j_max * 1.02
    cmd_violations = int(viol_v) + int(viol_a) + int(viol_j)

    post_steps = int(0.80 / DT)
    n_cmd = len(x_ref)
    n_tot = n_cmd + post_steps
    x_ref_full = np.concatenate([x_ref, np.full(post_steps, cfg.dx)])
    y_ref_full = np.concatenate([y_ref, np.full(post_steps, cfg.dy)])
    vx_ref = np.gradient(x_ref_full, DT)
    vy_ref = np.gradient(y_ref_full, DT)
    ax_ref = np.gradient(vx_ref, DT)
    ay_ref = np.gradient(vy_ref, DT)

    st_x = np.zeros(4)
    st_y = np.zeros(4)
    int_ex = int_ey = int_ec = 0.0
    prev_ec = 0.0

    k_ccc_p, k_ccc_d, k_ccc_i = 1500.0, 48.0, 620.0
    m_ff_x = ax_x.m_motor + 1.80
    m_ff_y = ax_y.m_motor + 1.20

    xl_hist = np.zeros(n_tot)
    yl_hist = np.zeros(n_tot)
    ec_hist = np.zeros(n_tot)
    ux_hist = np.zeros(n_tot)
    uy_hist = np.zeros(n_tot)
    sat_steps = 0

    def deriv(st: np.ndarray, u: float, p: AxisParams) -> np.ndarray:
        xm, vm, xl, vl = st
        f_spring = p.k_s * (xm - xl) + p.c_s * (vm - vl)
        am = (u - p.b_motor * vm - f_spring) / p.m_motor
        al = (f_spring - p.b_load * vl) / p.m_load
        return np.array([vm, am, vl, al])

    h = DT / SUBSTEPS
    for k in range(n_tot):
        xl_hist[k] = st_x[2]
        yl_hist[k] = st_y[2]

        ex_m = x_ref_full[k] - st_x[0]
        ey_m = y_ref_full[k] - st_y[0]
        evx_m = vx_ref[k] - st_x[1]
        evy_m = vy_ref[k] - st_y[1]

        ec_load = -st_x[2] * sin_t + st_y[2] * cos_t
        ec_hist[k] = ec_load

        ec_m = -st_x[0] * sin_t + st_y[0] * cos_t
        dec_m = (ec_m - prev_ec) / DT if k > 0 else 0.0
        prev_ec = ec_m

        int_ex = float(np.clip(int_ex + ex_m * DT, -0.05, 0.05))
        int_ey = float(np.clip(int_ey + ey_m * DT, -0.05, 0.05))

        ux = (m_ff_x * ax_ref[k] + (ax_x.b_motor + ax_x.b_load) * vx_ref[k]
              + ax_x.kp * ex_m + ax_x.kd * evx_m + ax_x.ki * int_ex)
        uy = (m_ff_y * ay_ref[k] + (ax_y.b_motor + ax_y.b_load) * vy_ref[k]
              + ax_y.kp * ey_m + ax_y.kd * evy_m + ax_y.ki * int_ey)

        if use_ccc:
            int_ec = float(np.clip(int_ec + ec_m * DT, -0.02, 0.02))
            u_ccc = k_ccc_p * ec_m + k_ccc_d * dec_m + k_ccc_i * int_ec
            ux += u_ccc * sin_t
            uy -= u_ccc * cos_t

        ux_sat = float(np.clip(ux, -ax_x.u_max, ax_x.u_max))
        uy_sat = float(np.clip(uy, -ax_y.u_max, ax_y.u_max))
        if abs(ux) > ax_x.u_max or abs(uy) > ax_y.u_max:
            sat_steps += 1
        ux_hist[k] = ux_sat
        uy_hist[k] = uy_sat

        for _ in range(SUBSTEPS):
            k1 = deriv(st_x, ux_sat, ax_x)
            k2 = deriv(st_x + 0.5 * h * k1, ux_sat, ax_x)
            k3 = deriv(st_x + 0.5 * h * k2, ux_sat, ax_x)
            k4 = deriv(st_x + h * k3, ux_sat, ax_x)
            st_x = st_x + (h / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4)

            k1 = deriv(st_y, uy_sat, ax_y)
            k2 = deriv(st_y + 0.5 * h * k1, uy_sat, ax_y)
            k3 = deriv(st_y + 0.5 * h * k2, uy_sat, ax_y)
            k4 = deriv(st_y + h * k3, uy_sat, ax_y)
            st_y = st_y + (h / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4)

    ex_load = x_ref_full - xl_hist
    ey_load = y_ref_full - yl_hist
    e_track_2d = np.hypot(ex_load, ey_load)

    rms_track_mm = float(np.sqrt(np.mean(e_track_2d[:n_cmd] ** 2)) * 1000.0)
    max_contour_mm = float(np.max(np.abs(ec_hist)) * 1000.0)
    rms_contour_mm = float(np.sqrt(np.mean(ec_hist[:n_cmd] ** 2)) * 1000.0)

    post_err = np.hypot(xl_hist[n_cmd:] - cfg.dx, yl_hist[n_cmd:] - cfg.dy)
    res_vib_amp_mm = float(np.max(post_err) * 1000.0)

    tol = 0.00020  # 0.20 mm settling band
    err_to_goal = np.hypot(xl_hist - cfg.dx, yl_hist - cfg.dy)
    outside = np.where(err_to_goal > tol)[0]
    if len(outside) == 0:
        t_settle = 0.0
    elif outside[-1] == n_tot - 1:
        t_settle = n_tot * DT
    else:
        t_settle = float((outside[-1] + 1) * DT)

    metrics = {
        "scenario": cfg.id,
        "strategy": strategy,
        "T_cmd_s": round(T_cmd, 4),
        "v_peak_mps": round(v_peak, 4),
        "a_peak_mps2": round(a_peak, 4),
        "j_peak_mps3": round(j_peak, 2),
        "cmd_constraint_violations": cmd_violations,
        "rms_track_err_mm": round(rms_track_mm, 3),
        "max_contour_err_mm": round(max_contour_mm, 3),
        "rms_contour_err_mm": round(rms_contour_mm, 3),
        "saturation_ratio_pct": round(100.0 * sat_steps / n_tot, 2),
        "residual_vib_amp_mm": round(res_vib_amp_mm, 3),
        "settling_time_s": round(t_settle, 4),
        "extra_settle_after_cmd_s": round(max(0.0, t_settle - T_cmd), 4),
    }

    if return_series:
        t_arr = np.arange(n_tot) * DT
        metrics["series"] = {
            "t": t_arr,
            "s_cmd": np.concatenate([s_cmd, np.full(post_steps, L)]),
            "ec_mm": ec_hist * 1000.0,
            "err_goal_mm": err_to_goal * 1000.0,
            "ux": ux_hist,
            "uy": uy_hist,
            "n_cmd": n_cmd,
        }
    return metrics


def write_svg_nominal(series_map: Dict[str, Dict], out_path: str) -> None:
    W, H = 920, 420
    colors = {
        "A_trapezoidal": "#dc2626",
        "B_quintic": "#d97706",
        "C_scurve": "#2563eb",
        "D_scurve_zvd_ccc": "#059669",
    }
    labels = {
        "A_trapezoidal": "A: Trapezoidal",
        "B_quintic": "B: Quintic",
        "C_scurve": "C: Jerk-Limited S-Curve",
        "D_scurve_zvd_ccc": "D: S-Curve + ZVD + CCC",
    }

    def polyline(t, y, x0, y0, pw, ph, tmax, ymin, ymax):
        pts = []
        step = max(1, len(t) // 450)
        for i in range(0, len(t), step):
            px = x0 + (t[i] / tmax) * pw
            vy = max(ymin, min(ymax, y[i]))
            py = y0 + ph - ((vy - ymin) / (ymax - ymin)) * ph
            pts.append(f"{px:.1f},{py:.1f}")
        return " ".join(pts)

    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<text x="24" y="28" font-family="sans-serif" font-size="15" font-weight="700" fill="#0f172a">S1 标称工况：双轴轮廓误差（左）与末端残余振动收敛曲线（右）</text>',
    ]
    lx = 24
    for key in ["A_trapezoidal", "B_quintic", "C_scurve", "D_scurve_zvd_ccc"]:
        lines.append(f'<line x1="{lx}" y1="48" x2="{lx+20}" y2="48" stroke="{colors[key]}" stroke-width="2.5"/>')
        lines.append(f'<text x="{lx+26}" y="52" font-family="sans-serif" font-size="12" fill="#334155">{labels[key]}</text>')
        lx += 215

    x0, y0, pw, ph = 58, 76, 380, 290
    tmax = 2.0
    ymin, ymax = -1.2, 1.2
    lines.append(f'<rect x="{x0}" y="{y0}" width="{pw}" height="{ph}" fill="#f8fafc" stroke="#cbd5e1"/>')
    for yv in [-1.0, -0.5, 0.0, 0.5, 1.0]:
        py = y0 + ph - ((yv - ymin) / (ymax - ymin)) * ph
        lines.append(f'<line x1="{x0}" y1="{py:.1f}" x2="{x0+pw}" y2="{py:.1f}" stroke="#e2e8f0" stroke-dasharray="3,3"/>')
        lines.append(f'<text x="{x0-8}" y="{py+4:.1f}" text-anchor="end" font-family="sans-serif" font-size="11" fill="#64748b">{yv:.1f}</text>')
    for tv in [0.0, 0.5, 1.0, 1.5, 2.0]:
        px = x0 + (tv / tmax) * pw
        lines.append(f'<text x="{px:.1f}" y="{y0+ph+18}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#64748b">{tv:.1f}s</text>')
    lines.append(f'<text x="{x0+pw/2:.1f}" y="{y0+ph+36}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#334155">时间 t (s) — 轮廓误差 e_c (mm)</text>')
    for key, s in series_map.items():
        mask = s["t"] <= tmax
        pts = polyline(s["t"][mask], s["ec_mm"][mask], x0, y0, pw, ph, tmax, ymin, ymax)
        lines.append(f'<polyline fill="none" stroke="{colors[key]}" stroke-width="2" points="{pts}"/>')

    x1, y1 = 505, 76
    t_lo, t_hi = 1.1, 2.1
    ymin2, ymax2 = 0.0, 3.0
    lines.append(f'<rect x="{x1}" y="{y1}" width="{pw}" height="{ph}" fill="#f8fafc" stroke="#cbd5e1"/>')
    for yv in [0.0, 0.2, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0]:
        py = y1 + ph - ((yv - ymin2) / (ymax2 - ymin2)) * ph
        dash = 'stroke="#ef4444" stroke-dasharray="4,2"' if abs(yv - 0.2) < 1e-6 else 'stroke="#e2e8f0" stroke-dasharray="3,3"'
        lines.append(f'<line x1="{x1}" y1="{py:.1f}" x2="{x1+pw}" y2="{py:.1f}" {dash}/>')
        if yv in (0.0, 1.0, 2.0, 3.0):
            lines.append(f'<text x="{x1-8}" y="{py+4:.1f}" text-anchor="end" font-family="sans-serif" font-size="11" fill="#64748b">{yv:.1f}</text>')
    for tv in [1.1, 1.35, 1.6, 1.85, 2.1]:
        px = x1 + ((tv - t_lo) / (t_hi - t_lo)) * pw
        lines.append(f'<text x="{px:.1f}" y="{y1+ph+18}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#64748b">{tv:.2f}s</text>')
    lines.append(f'<text x="{x1+pw/2:.1f}" y="{y1+ph+36}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#334155">时间 t (s) — 目标点收敛误差 (mm，红虚线=0.20mm整定带)</text>')
    for key, s in series_map.items():
        mask = (s["t"] >= t_lo) & (s["t"] <= t_hi)
        ts = s["t"][mask] - t_lo
        ys = s["err_goal_mm"][mask]
        pts = polyline(ts, ys, x1, y1, pw, ph, t_hi - t_lo, ymin2, ymax2)
        lines.append(f'<polyline fill="none" stroke="{colors[key]}" stroke-width="2" points="{pts}"/>')

    lines.append('</svg>')
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")


def write_svg_sensitivity(rows: List[Dict], out_path: str) -> None:
    W, H = 920, 380
    scenarios = ["S1_nominal", "S2_freq_minus15", "S3_freq_plus15", "S4_load_mass_plus35", "S5_tight_saturation", "S6_short_stroke"]
    short_names = ["S1 标称", "S2 频率-15%", "S3 频率+15%", "S4 负载+35%", "S5 饱和受限", "S6 短行程"]
    strats = ["A_trapezoidal", "B_quintic", "C_scurve", "D_scurve_zvd_ccc"]
    colors = {"A_trapezoidal": "#dc2626", "B_quintic": "#d97706", "C_scurve": "#2563eb", "D_scurve_zvd_ccc": "#059669"}
    by_key = {(r["scenario"], r["strategy"]): r for r in rows}

    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<text x="24" y="28" font-family="sans-serif" font-size="15" font-weight="700" fill="#0f172a">多工况敏感性对比：残余振动幅值（左，mm）与 0.20mm 整定时间（右，s）</text>',
    ]
    for panel_idx, (metric, title, ymax) in enumerate([
        ("residual_vib_amp_mm", "残余振动幅值 (mm)", 5.0),
        ("settling_time_s", "0.20mm 整定时间 (s)", 2.2),
    ]):
        x0 = 56 + panel_idx * 450
        y0, pw, ph = 64, 390, 260
        lines.append(f'<rect x="{x0}" y="{y0}" width="{pw}" height="{ph}" fill="#f8fafc" stroke="#cbd5e1"/>')
        lines.append(f'<text x="{x0+pw/2:.1f}" y="{y0-10}" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="#334155">{title}</text>')
        grp_w = pw / len(scenarios)
        bw = grp_w * 0.18
        for gi, (sc, sn) in enumerate(zip(scenarios, short_names)):
            gx = x0 + gi * grp_w + grp_w * 0.14
            for si, st in enumerate(strats):
                val = min(ymax, by_key[(sc, st)][metric])
                bh = (val / ymax) * ph
                bx = gx + si * (bw + 2)
                by = y0 + ph - bh
                lines.append(f'<rect x="{bx:.1f}" y="{by:.1f}" width="{bw:.1f}" height="{bh:.1f}" fill="{colors[st]}"/>')
            lines.append(f'<text x="{x0 + (gi+0.5)*grp_w:.1f}" y="{y0+ph+18}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#475569">{sn}</text>')
        for frac in [0.0, 0.25, 0.5, 0.75, 1.0]:
            yv = ymax * frac
            py = y0 + ph - frac * ph
            lines.append(f'<text x="{x0-6}" y="{py+4:.1f}" text-anchor="end" font-family="sans-serif" font-size="10" fill="#64748b">{yv:.1f}</text>')
    lines.append('</svg>')
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")


def run_all(out_dir: str) -> List[Dict]:
    os.makedirs(out_dir, exist_ok=True)
    scenarios = make_scenarios()
    strategies = ["A_trapezoidal", "B_quintic", "C_scurve", "D_scurve_zvd_ccc"]
    rows: List[Dict] = []
    nominal_series = {}

    for cfg in scenarios:
        for st in strategies:
            need_s = (cfg.id == "S1_nominal")
            res = simulate_two_axis(cfg, st, return_series=need_s)
            if need_s:
                nominal_series[st] = res.pop("series")
            rows.append(res)

    with open(os.path.join(out_dir, "results_summary.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({
            "case": "Content-R10 Two-Axis Flexible Servo Motion Control",
            "dataType": "synthetic-simulation",
            "dt_s": DT,
            "substeps": SUBSTEPS,
            "scenarios": [asdict(s) for s in scenarios],
            "results": rows,
        }, f, ensure_ascii=False, indent=2)
        f.write("\n")

    fieldnames = list(rows[0].keys())
    with open(os.path.join(out_dir, "results_summary.csv"), "w", encoding="utf-8", newline="\n") as f:
        w = csv.DictWriter(f, fieldnames=fieldnames)
        w.writeheader()
        w.writerows(rows)

    with open(os.path.join(out_dir, "nominal_timeseries.csv"), "w", encoding="utf-8", newline="\n") as f:
        w = csv.writer(f)
        w.writerow(["t_s", "A_ec_mm", "B_ec_mm", "C_ec_mm", "D_ec_mm", "A_err_mm", "B_err_mm", "C_err_mm", "D_err_mm"])
        max_len = min(len(nominal_series[k]["t"]) for k in strategies)
        for i in range(0, max_len, 5):
            w.writerow([
                f"{nominal_series['A_trapezoidal']['t'][i]:.3f}",
                f"{nominal_series['A_trapezoidal']['ec_mm'][i]:.4f}",
                f"{nominal_series['B_quintic']['ec_mm'][i]:.4f}",
                f"{nominal_series['C_scurve']['ec_mm'][i]:.4f}",
                f"{nominal_series['D_scurve_zvd_ccc']['ec_mm'][i]:.4f}",
                f"{nominal_series['A_trapezoidal']['err_goal_mm'][i]:.4f}",
                f"{nominal_series['B_quintic']['err_goal_mm'][i]:.4f}",
                f"{nominal_series['C_scurve']['err_goal_mm'][i]:.4f}",
                f"{nominal_series['D_scurve_zvd_ccc']['err_goal_mm'][i]:.4f}",
            ])

    write_svg_nominal(nominal_series, os.path.join(out_dir, "fig1_nominal_comparison.svg"))
    write_svg_sensitivity(rows, os.path.join(out_dir, "fig2_sensitivity_tradeoff.svg"))
    return rows


if __name__ == "__main__":
    out = os.path.dirname(os.path.abspath(__file__))
    rows = run_all(out)
    for r in rows:
        print(
            f"{r['scenario']:20s} | {r['strategy']:17s} | Tcmd={r['T_cmd_s']:.3f}s | "
            f"j={r['j_peak_mps3']:6.1f} | viol={r['cmd_constraint_violations']} | "
            f"sat={r['saturation_ratio_pct']:5.1f}% | e_rms={r['rms_track_err_mm']:5.2f}mm | "
            f"ec_max={r['max_contour_err_mm']:5.3f}mm | vib={r['residual_vib_amp_mm']:5.3f}mm | Tset={r['settling_time_s']:.3f}s"
        )
