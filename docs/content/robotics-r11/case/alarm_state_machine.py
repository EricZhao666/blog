#!/usr/bin/env python3
"""Content-R11-R1 Three-Layer Alarm Persistence, Fusion, Attribution & Engineering Metrics.

Pure algorithmic layer (stdlib only; never imports the simulator). Implements the frozen
specification in docs/content/robotics-r11/r11-r1/ALARM_STATE_MACHINE_DESIGN.md.

Layer 1: ChannelStateMachine — independent per-channel 5-state persistence machine.
Layer 2: MethodFusion — OR fusion of confirmed channel latch states only (no timers here).
Layer 3: m4_attribution_step — deterministic rule attribution with explicit uncertainty.
Metrics: slice_events + compute_engineering_metrics (event-based, real timestamp durations).
"""
import math
import time

ST_IDLE = 0
ST_PENDING = 1
ST_ACTIVE = 2
ST_RECOVERING = 3
ST_HOLD_INVALID = 4

STATE_NAMES = {
    ST_IDLE: "IDLE",
    ST_PENDING: "PENDING",
    ST_ACTIVE: "ACTIVE",
    ST_RECOVERING: "RECOVERING",
    ST_HOLD_INVALID: "HOLD_INVALID",
}
LATCHED_STATES = frozenset((ST_ACTIVE, ST_RECOVERING, ST_HOLD_INVALID))

CALIB_MARGIN_FACTOR = 1.06
MAX_GAP_FACTOR = 1.5
EPS = 1e-9

MODES = ("gt", "lt", "abs_gt")


def release_threshold_for(enter_th: float, mode: str, margin_factor: float = CALIB_MARGIN_FACTOR) -> float:
    if mode in ("gt", "abs_gt"):
        return enter_th / margin_factor
    if mode == "lt":
        return enter_th * margin_factor
    raise ValueError(f"Unsupported mode: {mode}")


def exceed_flag(score, enter_th: float, mode: str) -> bool:
    if score is None or not math.isfinite(score):
        return False
    if mode == "gt":
        return score > enter_th
    if mode == "abs_gt":
        return abs(score) > enter_th
    if mode == "lt":
        return score < enter_th
    raise ValueError(f"Unsupported mode: {mode}")


def below_release_flag(score, release_th: float, mode: str) -> bool:
    if score is None or not math.isfinite(score):
        return False
    if mode == "gt":
        return score <= release_th
    if mode == "abs_gt":
        return abs(score) <= release_th
    if mode == "lt":
        return score >= release_th
    raise ValueError(f"Unsupported mode: {mode}")


def compute_step_weights(timestamps: list, expected_dt_s: float, max_gap_s: float) -> list:
    """Physical time weights per row (left-interval convention): duplicate or excessive gaps -> 0."""
    n = len(timestamps)
    w = [0.0] * n
    for i in range(n):
        ti = timestamps[i]
        if ti is None or not isinstance(ti, (int, float)) or not math.isfinite(ti):
            continue
        if i == 0:
            w[i] = float(expected_dt_s)
        else:
            tp = timestamps[i - 1]
            if tp is None or not isinstance(tp, (int, float)) or not math.isfinite(tp):
                continue
            d = float(ti) - float(tp)
            if d > 0.0 and d <= max_gap_s + EPS:
                w[i] = d
    return w


def compute_state_interval_weights(timestamps: list, expected_dt_s: float, max_gap_s: float) -> list:
    """State-coverage interval weights aligned with state AFTER step at t[i]: interval [t[i], t[i+1]).

    - next delta d_next = t[i+1] - t[i] in (0, max_gap_s] -> w = d_next;
    - excessive next gap (> max_gap_s) -> w = min(expected_dt_s, max_gap_s) (do not integrate unknown gap void);
    - non-increasing next timestamp or non-finite timestamp -> w = 0.0; last row -> expected_dt_s.
    On a uniform grid with 0 < expected_dt_s <= max_gap_s this equals compute_step_weights elementwise.
    """
    n = len(timestamps)
    w = [0.0] * n
    edt = float(expected_dt_s)
    mg = float(max_gap_s)
    for i in range(n):
        ti = timestamps[i]
        if ti is None or not isinstance(ti, (int, float)) or not math.isfinite(ti):
            continue
        if i == n - 1:
            w[i] = edt
            continue
        tn = timestamps[i + 1]
        if tn is None or not isinstance(tn, (int, float)) or not math.isfinite(tn):
            continue
        dn = float(tn) - float(ti)
        if dn <= 0.0:
            w[i] = 0.0
        elif dn <= mg + EPS:
            w[i] = dn
        else:
            w[i] = min(edt, mg)
    return w


class ChannelStateMachine:
    """Independent single-channel 5-state persistence machine (zero shared accumulators)."""

    def __init__(
        self,
        enter_th: float,
        mode: str = "gt",
        persist_s: float = 3.0,
        expected_dt_s: float = 1.0,
        calib_margin_factor: float = CALIB_MARGIN_FACTOR,
        max_gap_factor: float = MAX_GAP_FACTOR,
        data_timeout_s: float = None,
    ):
        if mode not in MODES:
            raise ValueError(f"Unsupported mode: {mode}")
        if expected_dt_s <= 0:
            raise ValueError("expected_dt_s must be positive")
        self.enter_th = float(enter_th)
        self.release_th = release_threshold_for(self.enter_th, mode, calib_margin_factor)
        self.mode = mode
        self.persist_s = float(persist_s)
        self.expected_dt_s = float(expected_dt_s)
        self.recovery_s = float(expected_dt_s)
        self.max_hold_s = float(persist_s)
        self.max_gap_s = float(max_gap_factor * expected_dt_s)
        self.data_timeout_s = float(persist_s) if data_timeout_s is None else float(data_timeout_s)

        # Per-channel internal state variables (never shared with any other channel)
        self.state = ST_IDLE
        self.onset_t = None
        self.recov_start_t = None
        self.last_t = None          # high-water accepted timestamp (device sampling clock)
        self.last_valid_t = None    # last valid data observation timestamp
        self.last_rx_now = None     # local monotonic receive clock high-water (seconds)
        self.last_fresh_rx = None   # local monotonic receive time of last fresh valid data

        # Content-R11-R2 pure-additive internal anchors (single-writer owned; no new external semantics)
        self._last_enabled = True
        self._last_obs_dq = "missing_data"
        self._event_latch_rx = None

    def _resolve_rx_now(self, rx_now_s) -> float:
        """Resolve local monotonic receive clock: finite explicit injection preferred, else time.monotonic().

        Clamped to be non-decreasing across calls so a backward caller-supplied rx clock never fabricates timeouts.
        """
        rx_f = None
        if rx_now_s is not None and not isinstance(rx_now_s, bool):
            try:
                cand = float(rx_now_s)
                if math.isfinite(cand):
                    rx_f = cand
            except (TypeError, ValueError):
                rx_f = None
        if rx_f is None:
            rx_f = time.monotonic()
        if self.last_rx_now is not None and rx_f < self.last_rx_now:
            rx_f = self.last_rx_now
        self.last_rx_now = rx_f
        if self.last_fresh_rx is None:
            self.last_fresh_rx = rx_f
        return rx_f

    def _finalize_out(self, out: dict, rx_now: float, stale_s: float, prev_alarm: int) -> dict:
        """Attach R11-R2 pure-additive observation keys and maintain latch/dq anchors."""
        alarm_now = int(out["alarm"])
        if alarm_now == 0:
            self._event_latch_rx = None
        elif prev_alarm == 0:
            self._event_latch_rx = rx_now
        self._last_obs_dq = out["data_quality"]
        out["stale_s"] = round(max(0.0, stale_s), 6) + 0.0
        out["event_elapsed_rx_s"] = (
            round(rx_now - self._event_latch_rx, 6) + 0.0
            if self._event_latch_rx is not None else 0.0
        )
        out["is_data_invalidation_release"] = (
            1 if out["release_reason"] in ("data_invalid_timeout", "evidence_expired", "time_gap_reset") else 0
        )
        return out

    def step(self, t_raw, enabled: bool, data_valid: bool, score, rx_now_s=None) -> dict:
        data_ok = False
        if data_valid and score is not None:
            try:
                s_val = float(score)
                data_ok = math.isfinite(s_val)
            except (TypeError, ValueError):
                s_val = None
                data_ok = False
        else:
            s_val = None
        enabled_b = bool(enabled)
        v = bool(enabled_b and data_ok)
        self._last_enabled = enabled_b

        # Local monotonic receive clock advances on every call regardless of device timestamp validity
        rx_now = self._resolve_rx_now(rx_now_s)

        ts_ok = False
        if t_raw is not None and isinstance(t_raw, (int, float)) and math.isfinite(t_raw):
            t_f = float(t_raw)
            ts_ok = (self.last_t is None or t_f > self.last_t)

        # R11-R2 S3: staleness bookkeeping is computed BEFORE any ts_ok branch dispatch.
        stale_s = max(0.0, rx_now - (self.last_fresh_rx if self.last_fresh_rx is not None else rx_now))
        timed_out = stale_s > self.data_timeout_s + EPS
        prev_alarm = int(self.state in LATCHED_STATES)

        # S4a: invalid timestamp after local receive-clock timeout -> clear untrusted latch (identical to R11-R1 C1 timeout)
        if timed_out and not ts_ok:
            prev_state = self.state
            self.state = ST_IDLE
            self.onset_t = None
            self.recov_start_t = None
            self.last_valid_t = None
            if not enabled_b:
                dq = "regime_inactive"
                R = "regime_exit" if prev_state in LATCHED_STATES else ""
            else:
                dq = "data_timeout"
                R = "data_invalid_timeout" if prev_state != ST_IDLE else ""
            out = {
                "state": self.state,
                "alarm": 0,
                "enabled": int(enabled_b),
                "ch_valid": int(data_ok),
                "ts_ok": 0,
                "exceed": 0,
                "below_rel": 0,
                "dur_s": 0.0,
                "recov_s": 0.0,
                "hold_s": 0.0,
                "retrigger": 0,
                "release_reason": R,
                "data_quality": dq,
                "diag_valid": int(dq == "ok"),
            }
            return self._finalize_out(out, rx_now, stale_s, prev_alarm)

        # S4b: fresh valid frame arriving after a receive-clock stale timeout (RT-WD-P1-2):
        # terminate the old event atomically and treat this frame as second 0 of a clean new chain.
        if timed_out and ts_ok and v:
            prev_state = self.state
            timeout_R = "data_invalid_timeout" if prev_state != ST_IDLE else ""
            self.state = ST_IDLE
            self.onset_t = None
            self.recov_start_t = None
            self.last_valid_t = None
            t = float(t_raw)
            last_prev = self.last_t
            dt_prev = (t - last_prev) if last_prev is not None else self.expected_dt_s
            gap_jump = bool(last_prev is not None and dt_prev > self.max_gap_s + EPS)
            self.last_t = t
            self.last_fresh_rx = rx_now
            self.last_valid_t = t
            ex = exceed_flag(s_val, self.enter_th, self.mode)
            bel = below_release_flag(s_val, self.release_th, self.mode)
            self.recov_start_t = t if (bel and not ex) else None
            if ex:
                self.onset_t = t
                self.state = ST_PENDING
            else:
                self.onset_t = None
                self.state = ST_IDLE
            dq = "time_gap_jump" if gap_jump else "ok"
            out = {
                "state": self.state,
                "alarm": 0,
                "enabled": 1,
                "ch_valid": int(data_ok),
                "ts_ok": 1,
                "exceed": int(ex),
                "below_rel": int(bel and not ex),
                "dur_s": 0.0,
                "recov_s": 0.0,
                "hold_s": 0.0,
                "retrigger": 0,
                "release_reason": timeout_R,
                "data_quality": dq,
                "diag_valid": int(dq == "ok"),
            }
            return self._finalize_out(out, rx_now, stale_s, prev_alarm)

        # S5: non-timeout C1 invalid timestamp -> chain clear only, state latch preserved
        if not ts_ok:
            self.onset_t = None
            self.recov_start_t = None
            out = {
                "state": self.state,
                "alarm": int(self.state in LATCHED_STATES),
                "enabled": int(enabled_b),
                "ch_valid": int(data_ok),
                "ts_ok": 0,
                "exceed": 0,
                "below_rel": 0,
                "dur_s": 0.0,
                "recov_s": 0.0,
                "hold_s": 0.0,
                "retrigger": 0,
                "release_reason": "",
                "data_quality": "ts_invalid",
                "diag_valid": 0,
            }
            return self._finalize_out(out, rx_now, stale_s, prev_alarm)

        # S6: ts_ok=True C2-C9 unchanged from R11-R1
        if v:
            self.last_fresh_rx = rx_now

        t = float(t_raw)
        last_prev = self.last_t
        dt_prev = (t - last_prev) if last_prev is not None else self.expected_dt_s
        gap_jump = bool(last_prev is not None and dt_prev > self.max_gap_s + EPS)
        self.last_t = t

        ex = bool(v and exceed_flag(s_val, self.enter_th, self.mode))
        bel = bool(v and below_release_flag(s_val, self.release_th, self.mode))

        R = ""
        rt = 0
        hold_out = 0.0

        # C2: regime guard inactive -> clean idle reset (not missing-data hold)
        if not enabled_b:
            if self.state in LATCHED_STATES:
                R = "regime_exit"
            self.state = ST_IDLE
            self.onset_t = None
            self.recov_start_t = None
            ex = False
            bel = False
        # C3/C4: enabled channel with missing/invalid observation
        elif not v:
            hold_val = max(0.0, t - self.last_valid_t) if self.last_valid_t is not None else 0.0
            hold_out = round(hold_val, 6) + 0.0
            self.onset_t = None
            self.recov_start_t = None
            ex = False
            bel = False
            if self.state in (ST_IDLE, ST_PENDING):
                self.state = ST_IDLE
            else:
                if gap_jump or hold_val > self.max_hold_s + EPS:
                    self.state = ST_IDLE
                    R = "time_gap_reset" if gap_jump else "evidence_expired"
                else:
                    self.state = ST_HOLD_INVALID
        # C5/C6: valid sample after excessive timestamp gap
        elif gap_jump:
            if self.state in LATCHED_STATES:
                R = "time_gap_reset"
            self.onset_t = t if ex else None
            self.recov_start_t = None
            self.state = ST_PENDING if ex else ST_IDLE
            self.last_valid_t = t
        # C7/C8/C9: normal valid sample
        else:
            self.last_valid_t = t
            self.onset_t = (self.onset_t if self.onset_t is not None else t) if ex else None
            self.recov_start_t = (self.recov_start_t if self.recov_start_t is not None else t) if bel else None
            dur_chain = (t - self.onset_t) if self.onset_t is not None else 0.0
            rec_span = (t - self.recov_start_t) if self.recov_start_t is not None else 0.0

            if ex:
                if self.state in (ST_IDLE, ST_PENDING):
                    self.state = ST_ACTIVE if dur_chain + EPS >= self.persist_s else ST_PENDING
                else:
                    if self.state == ST_RECOVERING:
                        rt = 1
                    self.state = ST_ACTIVE
            elif bel:
                if self.state in (ST_IDLE, ST_PENDING):
                    self.state = ST_IDLE
                else:
                    if rec_span + EPS >= self.recovery_s:
                        self.state = ST_IDLE
                        R = "recovered"
                        self.recov_start_t = None
                    else:
                        self.state = ST_RECOVERING
            else:
                # Hysteresis band: neither exceed nor below-release evidence
                if self.state in (ST_IDLE, ST_PENDING):
                    self.state = ST_IDLE
                elif self.state == ST_HOLD_INVALID:
                    self.state = ST_ACTIVE
                # ACTIVE stays ACTIVE, RECOVERING stays RECOVERING

        alarm = int(self.state in LATCHED_STATES)
        dur_s = (round(t - self.onset_t, 6) + 0.0) if (ex and self.onset_t is not None) else 0.0
        recov_s = (round(t - self.recov_start_t, 6) + 0.0) if (self.state == ST_RECOVERING and bel and self.recov_start_t is not None) else 0.0
        if not enabled_b:
            dq = "regime_inactive"
        elif gap_jump:
            dq = "time_gap_jump"
        elif not v:
            dq = "missing_data"
        else:
            dq = "ok"
        out = {
            "state": self.state,
            "alarm": alarm,
            "enabled": int(enabled_b),
            "ch_valid": int(data_ok),
            "ts_ok": 1,
            "exceed": int(ex and enabled_b and v),
            "below_rel": int(bel and enabled_b and v),
            "dur_s": dur_s,
            "recov_s": recov_s,
            "hold_s": hold_out,
            "retrigger": rt,
            "release_reason": R,
            "data_quality": dq,
            "diag_valid": int(dq == "ok"),
        }
        return self._finalize_out(out, rx_now, stale_s, prev_alarm)

    def tick(self, rx_now_s=None) -> dict:
        """Independent watchdog tick (R11-R2): pure time observation, never fabricates a data frame.

        Non-timeout tick is strictly non-destructive (state/onset_t/recov_start_t/last_t/last_valid_t/
        last_fresh_rx/_last_enabled unchanged). Timeout tick releases stale latches once via local monotonic
        clock and never reports 'recovered'.
        """
        fresh_was_none = self.last_fresh_rx is None
        rx_now = self._resolve_rx_now(rx_now_s)
        if fresh_was_none:
            # A watchdog tick is not a fresh data observation and must not seed last_fresh_rx.
            self.last_fresh_rx = None
            stale_s = 0.0
        else:
            stale_s = max(0.0, rx_now - self.last_fresh_rx)
        timed_out = stale_s > self.data_timeout_s + EPS
        enabled_b = bool(self._last_enabled)
        prev_state = self.state
        prev_alarm = int(prev_state in LATCHED_STATES)
        R = ""
        if timed_out:
            self.state = ST_IDLE
            self.onset_t = None
            self.recov_start_t = None
            self.last_valid_t = None
            self._event_latch_rx = None
            if not enabled_b:
                dq = "regime_inactive"
                R = "regime_exit" if prev_state in LATCHED_STATES else ""
            else:
                dq = "data_timeout"
                R = "data_invalid_timeout" if prev_state != ST_IDLE else ""
        else:
            dq = "regime_inactive" if not enabled_b else self._last_obs_dq
        out = {
            "state": self.state,
            "alarm": int(self.state in LATCHED_STATES),
            "enabled": int(enabled_b),
            "ch_valid": 0,
            "ts_ok": 0,
            "exceed": 0,
            "below_rel": 0,
            "dur_s": 0.0,
            "recov_s": 0.0,
            "hold_s": 0.0,
            "retrigger": 0,
            "release_reason": R,
            "data_quality": dq,
            "diag_valid": int(dq == "ok"),
        }
        return self._finalize_out(out, rx_now, stale_s, prev_alarm)

    def set_enabled(self, enabled, rx_now_s=None) -> dict:
        """Regime event interface (R11-R2): decoupled from data arrival; disable exits immediately."""
        enabled_b = bool(enabled)
        was_enabled = bool(self._last_enabled)
        self._last_enabled = enabled_b
        fresh_was_none = self.last_fresh_rx is None
        rx_now = self._resolve_rx_now(rx_now_s)
        if fresh_was_none:
            # Regime events are not data observations and never seed last_fresh_rx.
            self.last_fresh_rx = None
            stale_s = 0.0
        else:
            stale_s = max(0.0, rx_now - self.last_fresh_rx)
        prev_state = self.state
        prev_alarm = int(prev_state in LATCHED_STATES)
        R = ""
        if not enabled_b:
            self.state = ST_IDLE
            self.onset_t = None
            self.recov_start_t = None
            self.last_valid_t = None
            self._event_latch_rx = None
            dq = "regime_inactive"
            R = "regime_exit" if prev_state in LATCHED_STATES else ""
        elif not was_enabled:
            # Real False -> True enabling edge: never inherit old state/chain/event duration.
            self.state = ST_IDLE
            self.onset_t = None
            self.recov_start_t = None
            self.last_valid_t = None
            self._event_latch_rx = None
            dq = "regime_inactive"
        else:
            # Idempotent enabled=True heartbeat: preserve state/anchors/_last_obs_dq.
            dq = "regime_inactive" if not enabled_b else self._last_obs_dq
        out = {
            "state": self.state,
            "alarm": int(self.state in LATCHED_STATES),
            "enabled": int(enabled_b),
            "ch_valid": 0,
            "ts_ok": 0,
            "exceed": 0,
            "below_rel": 0,
            "dur_s": 0.0,
            "recov_s": 0.0,
            "hold_s": 0.0,
            "retrigger": 0,
            "release_reason": R,
            "data_quality": dq,
            "diag_valid": int(dq == "ok"),
        }
        return self._finalize_out(out, rx_now, stale_s, prev_alarm)


def run_channel_state_machine(
    timestamps: list,
    enabled_seq: list,
    data_valid_seq: list,
    scores: list,
    enter_th: float,
    mode: str = "gt",
    persist_s: float = 3.0,
    expected_dt_s: float = 1.0,
    rx_now_seq: list = None,
) -> list:
    sm = ChannelStateMachine(enter_th, mode=mode, persist_s=persist_s, expected_dt_s=expected_dt_s)
    use_rx = rx_now_seq is not None and len(rx_now_seq) == len(timestamps)
    return [
        sm.step(timestamps[i], enabled_seq[i], data_valid_seq[i], scores[i], rx_now_seq[i] if use_rx else None)
        for i in range(len(timestamps))
    ]


def m4_attribution_step(alarm: int, ch_states: list, last_ev_attr: str) -> tuple:
    """M4 rule attribution. ch_states order: [clog, flow, tb]. Returns (label, next_last_ev_attr)."""
    if not alarm:
        return "none", "unknown_ambiguous"
    c_act = ch_states[0] == ST_ACTIVE
    f_act = ch_states[1] == ST_ACTIVE
    t_act = ch_states[2] == ST_ACTIVE
    any_active = c_act or f_act or t_act
    if not any_active:
        # Recovery tail or missing-hold tail: inherit last active-evidence attribution of this event
        return last_ev_attr, last_ev_attr
    if t_act and not c_act and not f_act:
        lbl = "thermal_residual_ambiguous"
    elif c_act and not f_act and not t_act:
        lbl = "filter_clogging"
    elif f_act and not c_act and not t_act:
        lbl = "flow_anomaly"
    elif c_act and f_act and not t_act:
        lbl = "hydraulic_compound_ambiguous"
    elif t_act and (c_act or f_act):
        lbl = "thermal_residual_ambiguous"
    else:
        lbl = "unknown_ambiguous"
    return lbl, lbl


class MethodFusion:
    """Layer 2 fusion: OR of confirmed channel latches; zero duration accumulators."""

    def __init__(self, channel_names: list, expected_dt_s: float, attribution: bool = False):
        self.channel_names = list(channel_names)
        self.nc = len(self.channel_names)
        self.expected_dt_s = float(expected_dt_s)
        self.fusion_window_s = float(expected_dt_s)
        self.attribution = bool(attribution)
        self.prev_states = [ST_IDLE] * self.nc
        self.last_active_valid_t = [None] * self.nc
        self.cur_event_id = 0
        self.next_event_id = 0
        self.last_ev_attr = "unknown_ambiguous"

    def step(self, t, ch_steps: list) -> dict:
        return self._fuse_rows(ch_steps, t)

    def tick(self, ch_steps: list) -> dict:
        """Non-data row fusion (watchdog tick / regime event): no device timestamp, ts_ok_row=0."""
        return self._fuse_rows(ch_steps, None)

    def _fuse_rows(self, ch_steps: list, t) -> dict:
        ts_ok_row = all(s["ts_ok"] == 1 for s in ch_steps)
        enabled_mask = 0
        valid_mask = 0
        exceed_mask = 0
        ch_alarm_mask = 0
        active_state_mask = 0
        new_confirm_mask = 0
        rel_parts = []
        retrig_total = 0

        for c, (name, s) in enumerate(zip(self.channel_names, ch_steps)):
            bit = 1 << c
            if s["enabled"]:
                enabled_mask |= bit
            if s["enabled"] and s["ch_valid"]:
                valid_mask |= bit
            if s["exceed"]:
                exceed_mask |= bit
            if s["alarm"]:
                ch_alarm_mask |= bit
            if s["state"] == ST_ACTIVE:
                active_state_mask |= bit
                if s["ts_ok"] and s["enabled"] and s["ch_valid"]:
                    self.last_active_valid_t[c] = float(t)
            if s["state"] == ST_ACTIVE and self.prev_states[c] in (ST_IDLE, ST_PENDING):
                new_confirm_mask |= bit
            if s["release_reason"]:
                rel_parts.append(f"{name}:{s['release_reason']}")
            retrig_total += s["retrigger"]
            self.prev_states[c] = s["state"]

        # Event ID invariants are decoupled from ts_ok_row:
        # alarm=1 always carries a positive event_id; every new event gets a strictly increasing, never-reused id;
        # released events clear cur_event_id immediately even on non-monotonic timestamp rows.
        alarm = int(ch_alarm_mask != 0)
        if not alarm:
            self.cur_event_id = 0
        elif self.cur_event_id == 0:
            self.next_event_id += 1
            self.cur_event_id = self.next_event_id
        event_id = self.cur_event_id if alarm else 0

        if not alarm:
            fusion_mode = 0
        else:
            recent_active_mask = 0
            t_f = float(t) if (t is not None and isinstance(t, (int, float)) and math.isfinite(t)) else None
            if ts_ok_row and t_f is not None:
                for c in range(self.nc):
                    la = self.last_active_valid_t[c]
                    if la is not None and (t_f - la) <= self.fusion_window_s + EPS:
                        recent_active_mask |= (1 << c)
            fusion_mode = 2 if bin(recent_active_mask).count("1") >= 2 else 1

        if self.attribution:
            attr, self.last_ev_attr = m4_attribution_step(alarm, [s["state"] for s in ch_steps], self.last_ev_attr)
        else:
            attr = "none"

        return {
            "raw": int(exceed_mask != 0),
            "alarm": alarm,
            "event_id": event_id,
            "fusion_mode": fusion_mode,
            "enabled_mask": enabled_mask,
            "valid_mask": valid_mask,
            "exceed_mask": exceed_mask,
            "ch_alarm_mask": ch_alarm_mask,
            "active_state_mask": active_state_mask,
            "new_confirm_mask": new_confirm_mask,
            "rel_str": "|".join(rel_parts),
            "retrig": retrig_total,
            "attr": attr,
            "ts_ok_row": int(ts_ok_row),
        }


def fuse_channel_results(ts: list, channel_results: list, channel_names: list, expected_dt_s: float, attribution: bool = False) -> list:
    eng = MethodFusion(channel_names, expected_dt_s, attribution=attribution)
    out = []
    n = len(ts)
    for i in range(n):
        out.append(eng.step(ts[i], [channel_results[c][i] for c in range(len(channel_results))]))
    return out


def _dominant_label(labels: list) -> str:
    non_none = [lb for lb in labels if lb and lb != "none"]
    if not non_none:
        return "none"
    counts = {}
    for lb in non_none:
        counts[lb] = counts.get(lb, 0) + 1
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def _contiguous_segments(mask: list) -> list:
    segs = []
    n = len(mask)
    i = 0
    while i < n:
        if mask[i]:
            j = i
            while j + 1 < n and mask[j + 1]:
                j += 1
            segs.append((i, j))
            i = j + 1
        else:
            i += 1
    return segs


def slice_events(
    timestamps: list,
    alarm_seq: list,
    event_id_seq: list,
    fusion_modes: list,
    ch_alarm_masks: list,
    rel_strs: list,
    retrigger_seq: list,
    step_weights: list,
    fault_active: list,
    attr_seq: list = None,
) -> list:
    """Slice alarm episodes strictly from fusion latch states & event_id (never split by fault_active)."""
    n = len(timestamps)
    events = []
    i = 0
    expected_eid = 1
    seen_eids = set()
    while i < n:
        if not alarm_seq[i]:
            if event_id_seq[i] != 0:
                raise ValueError(f"alarm=0 with non-zero event_id at index {i}")
            i += 1
            continue
        eid = int(event_id_seq[i])
        if eid != expected_eid or eid in seen_eids:
            raise ValueError(f"Non-contiguous or non-monotonic event_id {eid} at index {i} (expected {expected_eid})")
        seen_eids.add(eid)
        j = i
        while j + 1 < n and int(event_id_seq[j + 1]) == eid:
            if not alarm_seq[j + 1]:
                raise ValueError(f"alarm=0 inside event_id {eid} span")
            j += 1
        expected_eid += 1
        span_s = round(float(timestamps[j]) - float(timestamps[i]), 3) + 0.0
        dur_s = round(sum(step_weights[i : j + 1]), 3) + 0.0
        fa_slice = [bool(x) for x in fault_active[i : j + 1]]
        end_reason = rel_strs[j + 1] if (j + 1 < n and rel_strs[j + 1]) else ("end_of_record" if j + 1 >= n else "")
        ev = {
            "event_id": eid,
            "start_index": i,
            "end_index": j,
            "start_t": float(timestamps[i]),
            "end_t": float(timestamps[j]),
            "span_s": span_s,
            "duration_s": dur_s,
            "start_fault_active": bool(fault_active[i]),
            "end_fault_active": bool(fault_active[j]),
            "crosses_fault_boundary": (len(set(fa_slice)) > 1),
            "onset_class": "fault_alarm" if fault_active[i] else "false_alarm",
            "end_reason": end_reason,
            "retrigger_count": int(sum(retrigger_seq[i : j + 1])),
            "start_channel_mask": int(ch_alarm_masks[i]),
            "fusion_mode_max": int(max(fusion_modes[i : j + 1])) if j >= i else 0,
            "overlaps_fault": any(fa_slice),
            "overlaps_normal": any(not x for x in fa_slice),
            "attribution_label": _dominant_label([attr_seq[k] for k in range(i, j + 1)]) if attr_seq is not None else "none",
        }
        events.append(ev)
        i = j + 1
    return events


def compute_engineering_metrics(
    timestamps: list,
    fault_active: list,
    raw_seq: list,
    confirmed_seq: list,
    fault_start_s,
    fault_type: str,
    expected_dt_s: float,
    attr_seq: list = None,
    event_id_seq: list = None,
    valid_eval_seq: list = None,
    fusion_modes: list = None,
    ch_alarm_masks: list = None,
    rel_strs: list = None,
    retrigger_seq: list = None,
) -> tuple:
    """R11-R1 engineering metric suite from per-point state and event ids.

    Returns (metrics_dict, event_records_list).
    """
    n = len(timestamps)
    seqs = (fault_active, raw_seq, confirmed_seq, event_id_seq or confirmed_seq,
            valid_eval_seq or confirmed_seq, fusion_modes or confirmed_seq)
    if not all(len(s) == n for s in seqs):
        raise ValueError("All input sequences must share the same length as timestamps")
    max_gap_s = MAX_GAP_FACTOR * expected_dt_s
    w = compute_step_weights(timestamps, expected_dt_s, max_gap_s)
    # State-coverage weights align with the state updated at t[i] (interval [t[i], t[i+1]));
    # w (observed-interval weights) remains the physical observation duration denominator.
    w_st = compute_state_interval_weights(timestamps, expected_dt_s, max_gap_s)

    if event_id_seq is None:
        event_id_seq = [0] * n
        # Legacy-style contiguous segmentation fallback (never used by production run_all)
        eid = 0
        for i in range(n):
            if confirmed_seq[i]:
                if i == 0 or not confirmed_seq[i - 1]:
                    eid += 1
                event_id_seq[i] = eid
    if valid_eval_seq is None:
        valid_eval_seq = [True] * n
    if fusion_modes is None:
        fusion_modes = [1 if confirmed_seq[i] else 0 for i in range(n)]
    if ch_alarm_masks is None:
        ch_alarm_masks = [1 if confirmed_seq[i] else 0 for i in range(n)]
    if rel_strs is None:
        rel_strs = [""] * n
        for i in range(n):
            if i > 0 and confirmed_seq[i - 1] and not confirmed_seq[i]:
                rel_strs[i] = "legacy:recovered"
    if retrigger_seq is None:
        retrigger_seq = [0] * n

    events = slice_events(
        timestamps, confirmed_seq, event_id_seq, fusion_modes, ch_alarm_masks,
        rel_strs, retrigger_seq, w_st, fault_active, attr_seq=attr_seq,
    )

    normal_idx = [i for i in range(n) if not fault_active[i]]
    fault_idx = [i for i in range(n) if fault_active[i]]
    normal_dur = round(sum(w[i] for i in normal_idx), 3) + 0.0
    fault_dur = round(sum(w[i] for i in fault_idx), 3) + 0.0
    obs_dur = round(sum(w), 3) + 0.0
    normal_st_dur = sum(w_st[i] for i in normal_idx)
    fault_st_dur = sum(w_st[i] for i in fault_idx)

    # Point-wise FAR (sample ratio, auxiliary) + time-weighted FAR + valid-observation FAR
    fa_pts = sum(1 for i in normal_idx if confirmed_seq[i])
    point_far_pct = round((fa_pts / len(normal_idx) * 100.0) if normal_idx else 0.0, 2)
    fa_dur_w = sum(w_st[i] for i in normal_idx if confirmed_seq[i])
    point_far_tw_pct = round((fa_dur_w / normal_st_dur * 100.0) if normal_st_dur > 0 else 0.0, 2)
    normal_valid_idx = [i for i in normal_idx if valid_eval_seq[i]]
    point_far_valid_pct = (
        round(sum(1 for i in normal_valid_idx if confirmed_seq[i]) / len(normal_valid_idx) * 100.0, 2)
        if normal_valid_idx else None
    )

    # Events classification by onset condition (no fault_active boundary splitting)
    fa_events = [ev for ev in events if not ev["start_fault_active"]]
    n_fa = len(fa_events)
    fa_evh = round((n_fa / (normal_dur / 3600.0)) if normal_dur > 0 else 0.0, 2)
    fa_overlap_normal = sum(1 for ev in events if ev["overlaps_normal"])
    straddle_events = sum(1 for ev in events if ev["crosses_fault_boundary"])

    fa_dur_s = round(fa_dur_w, 3) + 0.0
    fa_dur_ratio_pct = round((fa_dur_w / normal_st_dur * 100.0) if normal_st_dur > 0 else 0.0, 2)
    fa_total_span = round(sum(ev["span_s"] for ev in fa_events), 3) + 0.0
    fa_mean_span = round(fa_total_span / n_fa, 3) + 0.0 if n_fa > 0 else None

    alarm_count = len(events)
    open_at_end = 1 if (events and events[-1]["end_index"] == n - 1) else 0
    release_count = alarm_count - open_at_end
    rising_edges = sum(1 for i in range(n) if confirmed_seq[i] and (i == 0 or not confirmed_seq[i - 1]))
    alarm_all_evh = round((alarm_count / (obs_dur / 3600.0)) if obs_dur > 0 else 0.0, 2)
    zero_span_total = sum(1 for ev in events if ev["span_s"] < 1e-9)
    fa_zero_span = sum(1 for ev in fa_events if ev["span_s"] < 1e-9)

    # Contiguous fault & normal segments
    fault_segs = _contiguous_segments([bool(x) for x in fault_active])
    normal_segs = _contiguous_segments([not bool(x) for x in fault_active])

    # Same-fault repeated alarm events (onset inside same fault segment after a prior alarm onset)
    recurrence_count = 0
    fault_seg_events = []
    for (s0, e0) in fault_segs:
        in_ev = [ev for ev in events if s0 <= ev["start_index"] <= e0]
        fault_seg_events.append(in_ev)
        if len(in_ev) > 1:
            recurrence_count += (len(in_ev) - 1)
    recurrence_per_hour = round((recurrence_count / (fault_dur / 3600.0)) if fault_dur > 0 else 0.0, 2)

    fa_recurrence_count = 0
    for (s0, e0) in normal_segs:
        in_ev = [ev for ev in events if s0 <= ev["start_index"] <= e0]
        if len(in_ev) > 1:
            fa_recurrence_count += (len(in_ev) - 1)
    chatter_retriggers = int(sum(retrigger_seq))

    # Detection & delays per fault episode (new alarm event onset inside fault episode)
    missed_list = []
    detected_segs = 0
    pre_fault_active = bool(confirmed_seq[fault_idx[0] - 1]) if (fault_idx and fault_idx[0] > 0) else False
    pre_fault_eid = int(event_id_seq[fault_idx[0] - 1]) if (fault_idx and fault_idx[0] > 0) else 0
    pre_fault_masking = False

    first_confirm_delay = None
    first_exceed_delay = None
    any_alarm_first_delay = None

    if fault_idx:
        for i in fault_idx:
            if raw_seq[i]:
                base_t = fault_start_s if fault_start_s is not None else float(timestamps[i])
                first_exceed_delay = round(float(timestamps[i]) - float(base_t), 3)
                break
        for i in fault_idx:
            if confirmed_seq[i]:
                base_t = fault_start_s if fault_start_s is not None else float(timestamps[i])
                any_alarm_first_delay = round(float(timestamps[i]) - float(base_t), 3)
                break

    for k, (s0, e0) in enumerate(fault_segs):
        base_t = float(fault_start_s) if fault_start_s is not None else float(timestamps[s0])
        in_ev = fault_seg_events[k]
        seg_dur = round(sum(w[s0 : e0 + 1]), 3) + 0.0
        seg_start_t = float(timestamps[s0])
        seg_end_t = float(timestamps[e0])
        if in_ev:
            detected_segs += 1
            conf_d = round(float(timestamps[in_ev[0]["start_index"]]) - base_t, 3)
            if first_confirm_delay is None:
                first_confirm_delay = conf_d
        else:
            # Check if an alarm was merely carried over from before fault onset
            carried = bool(confirmed_seq[s0])
            if carried:
                pre_fault_masking = True
            missed_list.append({"start_t": seg_start_t, "end_t": seg_end_t, "duration_s": seg_dur})

    ft_total = len(fault_segs)
    ft_det = detected_segs
    ft_miss = ft_total - ft_det
    event_mdr_pct = round(100.0 * ft_miss / ft_total, 2) if ft_total > 0 else None
    detected = (ft_det > 0) if ft_total > 0 else False

    if fault_idx:
        missed_pts = sum(1 for i in fault_idx if not confirmed_seq[i])
        point_mdr_pct = round(missed_pts / len(fault_idx) * 100.0, 2)
        point_mdr_tw_pct = round((sum(w_st[i] for i in fault_idx if not confirmed_seq[i]) / fault_st_dur * 100.0) if fault_st_dur > 0 else 0.0, 2)
        fault_valid_idx = [i for i in fault_idx if valid_eval_seq[i]]
        point_mdr_valid_pct = (
            round(sum(1 for i in fault_valid_idx if not confirmed_seq[i]) / len(fault_valid_idx) * 100.0, 2)
            if fault_valid_idx else None
        )
        missing_invalid = sum(1 for i in fault_idx if not valid_eval_seq[i])
        missing_held = sum(1 for i in fault_idx if (not valid_eval_seq[i]) and confirmed_seq[i])
    else:
        point_mdr_pct = None
        point_mdr_tw_pct = None
        point_mdr_valid_pct = None
        missing_invalid = 0
        missing_held = 0

    normal_missing_held = sum(1 for i in normal_idx if (not valid_eval_seq[i]) and confirmed_seq[i])

    out = {
        "normal_duration_s": normal_dur,
        "fault_duration_s": fault_dur,
        "observed_duration_s": obs_dur,
        "point_far_pct": point_far_pct,
        "point_far_time_weighted_pct": point_far_tw_pct,
        "point_far_valid_obs_pct": point_far_valid_pct,
        "false_alarm_events": n_fa,
        "false_alarm_events_per_hour": fa_evh,
        "false_alarm_events_overlap_normal": fa_overlap_normal,
        "boundary_straddling_events": straddle_events,
        "false_alarm_duration_s": fa_dur_s,
        "false_alarm_duration_ratio_pct": fa_dur_ratio_pct,
        "false_alarm_mean_span_s": fa_mean_span,
        "false_alarm_total_span_s": fa_total_span,
        "alarm_count": alarm_count,
        "release_count": release_count,
        "open_at_end_count": open_at_end,
        "new_alarm_rising_edges": rising_edges,
        "alarm_events_per_hour_all": alarm_all_evh,
        "zero_span_event_count": zero_span_total,
        "false_alarm_zero_span_count": fa_zero_span,
        "alarm_recurrence_count": recurrence_count,
        "alarm_recurrence_per_hour": recurrence_per_hour,
        "false_alarm_recurrence_count": fa_recurrence_count,
        "chatter_retrigger_count": chatter_retriggers,
        "pre_fault_alarm_active": pre_fault_active,
        "pre_fault_alarm_event_id": pre_fault_eid,
        "pre_fault_alarm_masking": pre_fault_masking,
        "valid_eval_points": sum(1 for x in valid_eval_seq if x),
        "valid_eval_normal_points": len(normal_valid_idx),
        "valid_eval_fault_points": sum(1 for i in fault_idx if valid_eval_seq[i]) if fault_idx else 0,
        "normal_missing_held_alarm_points": normal_missing_held,
        "first_exceed_delay_s": first_exceed_delay,
        "any_alarm_first_delay_s": any_alarm_first_delay,
        "confirm_delay_s": first_confirm_delay,
        "alarm_confirmation_delay_s": first_confirm_delay,
        "point_mdr_pct": point_mdr_pct,
        "point_mdr_time_weighted_pct": point_mdr_tw_pct,
        "point_mdr_valid_obs_pct": point_mdr_valid_pct,
        "event_mdr_pct": event_mdr_pct,
        "detected": detected,
        "fault_episodes_total": ft_total,
        "fault_episodes_detected": ft_det,
        "fault_episodes_missed": ft_miss,
        "missing_invalid_eval_points": missing_invalid,
        "missing_held_alarm_points": missing_held,
        "missed_fault_episodes": missed_list,
        "fault_overlap_events": sum(1 for ev in events if ev["overlaps_fault"]),
    }

    if attr_seq is not None and fault_idx:
        labels = [attr_seq[i] for i in fault_idx if confirmed_seq[i] and attr_seq[i] != "none"]
        top_label = _dominant_label(labels) if labels else "none"
        out["attribution_label"] = top_label
        out["attribution_exact_match"] = (top_label == fault_type)
        out["attribution_uncertain"] = top_label.endswith("_ambiguous")
        if labels:
            out["uncertain_point_ratio_pct"] = round(
                sum(1 for lb in labels if lb.endswith("_ambiguous")) / len(labels) * 100.0, 2
            )
        else:
            out["uncertain_point_ratio_pct"] = None
        f_evs = [ev for ev in events if ev["overlaps_fault"]]
        if f_evs:
            out["uncertain_event_ratio_pct"] = round(
                sum(1 for ev in f_evs if str(ev["attribution_label"]).endswith("_ambiguous")) / len(f_evs) * 100.0, 2
            )
        else:
            out["uncertain_event_ratio_pct"] = None
        out["fault_event_exact_match_count"] = sum(1 for ev in f_evs if ev["attribution_label"] == fault_type)

    return out, events

