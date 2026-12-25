#!/usr/bin/env python3
"""Unit tests for Content-R11-R stamping press lubrication diagnosis case study."""
import sys
import unittest
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CASE_DIR))

import independent_metrics_audit as audit  # noqa: E402
import simulate_lubrication_diagnosis as sim  # noqa: E402


class TestLubricationDiagnosisCaseR11R(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.res = sim.run_all(write_outputs=False)
        cls.by_name = {r["scenario"]: r["methods"] for r in cls.res["scenariosAggregated"]}

    def test_determinism_fixed_splits(self):
        again = sim.run_all(write_outputs=False)
        self.assertEqual(self.res, again)

    def test_kinematic_and_dynamic_viscosity_physics(self):
        nu40 = sim.oil_kinematic_viscosity_mm2s(40.0)
        rho40 = sim.oil_density_g_cm3(40.0)
        mu40 = sim.oil_dynamic_viscosity_mpas(40.0)
        self.assertAlmostEqual(nu40, 68.0, places=4)
        self.assertAlmostEqual(rho40, 0.875, places=4)
        self.assertAlmostEqual(mu40, rho40 * nu40, places=4)
        self.assertNotAlmostEqual(mu40, 68.0, places=1)
        self.assertGreater(sim.oil_dynamic_viscosity_mpas(25.0), sim.oil_dynamic_viscosity_mpas(45.0))
        self.assertGreater(sim.oil_dynamic_viscosity_mpas(45.0), sim.oil_dynamic_viscosity_mpas(65.0))

    def test_disjoint_train_calibration_test_seeds(self):
        sp = self.res["splits"]
        tr, ca, te = set(sp["trainSeeds"]), set(sp["calibrationSeeds"]), set(sp["testSeeds"])
        self.assertGreaterEqual(len(te), 5)
        self.assertTrue(tr.isdisjoint(ca))
        self.assertTrue(tr.isdisjoint(te))
        self.assertTrue(ca.isdisjoint(te))

    def test_zero_delay_distinct_from_undetected(self):
        ts = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0]
        fa = [False, False, True, True, True, True]
        # Alarm already confirmed at fault start (t=2.0) -> 0.0s delay, NOT None
        raw = [True, True, True, True, True, True]
        conf = [True, True, True, True, True, True]
        m_zero = sim.compute_run_metrics(ts, fa, raw, conf, fault_start_s=2.0, fault_type="filter_clogging", dt=1.0)
        self.assertTrue(m_zero["detected"])
        self.assertEqual(m_zero["confirm_delay_s"], 0.0)
        self.assertEqual(m_zero["first_exceed_delay_s"], 0.0)
        self.assertEqual(m_zero["event_mdr_pct"], 0.0)

        # Never confirmed -> None, NEVER coerced to 90s or 360s
        conf_none = [False] * 6
        m_miss = sim.compute_run_metrics(ts, fa, [False] * 6, conf_none, fault_start_s=2.0, fault_type="filter_clogging", dt=1.0)
        self.assertFalse(m_miss["detected"])
        self.assertIsNone(m_miss["confirm_delay_s"])
        self.assertIsNone(m_miss["first_exceed_delay_s"])
        self.assertEqual(m_miss["event_mdr_pct"], 100.0)
        self.assertEqual(m_miss["point_mdr_pct"], 100.0)

    def test_continuous_and_multiple_alarm_episodes(self):
        ts = [float(i) for i in range(10)]
        fa = [False] * 10
        # Two distinct false alarm episodes during normal operation
        conf = [False, True, True, False, False, True, True, True, False, False]
        m = sim.compute_run_metrics(ts, fa, conf, conf, fault_start_s=None, fault_type="none", dt=1.0)
        self.assertEqual(m["false_alarm_events"], 2)
        self.assertEqual(m["point_far_pct"], 50.0)
        self.assertAlmostEqual(m["false_alarm_events_per_hour"], 2.0 / (10.0 / 3600.0), places=2)

    def test_low_sampling_rate_persistence_and_ewma_alpha(self):
        # Unified physical time constant alpha = 1 - exp(-dt / tau)
        a10 = sim.ewma_alpha(0.1, tau=4.0)
        a1 = sim.ewma_alpha(1.0, tau=4.0)
        a02 = sim.ewma_alpha(5.0, tau=4.0)
        self.assertLess(a10, a1)
        self.assertLess(a1, a02)
        self.assertAlmostEqual((1.0 - a10) ** 10, 1.0 - a1, places=9)
        self.assertAlmostEqual((1.0 - a1) ** 5, 1.0 - a02, places=9)

        # At 0.2 Hz (dt=5s), persist_duration_s=3.0 requires 2 consecutive samples (span=5s >= 3s)
        ts = [0.0, 5.0, 10.0, 15.0, 20.0]
        raw = [False, True, True, False, True]
        conf = sim.apply_timestamp_persistence(ts, raw, persist_duration_s=3.0)
        self.assertEqual(conf, [False, False, True, False, False])

    def test_missing_samples_handling_in_s6(self):
        lat = sim.simulate_latent_10hz("S6_sensor_drift_missing", seed=3000105)
        smp = sim.sample_from_latent(lat, fs=1.0, noise_seed=30001095)
        missing_count = sum(1 for r in smp["rows"] if r["bearing_temp"] is None)
        self.assertGreater(missing_count, 10)
        m4_s6 = self.by_name["S6_sensor_drift_missing"]["M4_multivariate_physics_ewma_rules"]
        self.assertEqual(m4_s6["detected_events"], 5)

    def test_honest_ambiguous_thermal_attribution_s6_and_s10(self):
        # Single bearing thermocouple cannot distinguish drift (S6) from real bearing overheating (S10)
        for sc in ("S6_sensor_drift_missing", "S10_real_bearing_overheat"):
            m4 = self.by_name[sc]["M4_multivariate_physics_ewma_rules"]
            self.assertEqual(m4["detected_events"], 5, sc)
            self.assertEqual(m4["uncertain_attribution_rate_pct"], 100.0, sc)
            self.assertTrue(all(lb == "thermal_residual_ambiguous" for lb in m4["attribution_labels"]), sc)

    def test_hydraulic_faults_and_s8_counterexample(self):
        for sc, exp_lbl in (
            ("S4_filter_clogging", "filter_clogging"),
            ("S5_flow_anomaly", "flow_anomaly"),
            ("S7_regime_switch_with_clogging", "filter_clogging"),
            ("S11_mismatched_filter_clogging", "filter_clogging"),
        ):
            m4 = self.by_name[sc]["M4_multivariate_physics_ewma_rules"]
            self.assertEqual(m4["detected_events"], 5, sc)
            self.assertEqual(m4["attribution_accuracy_pct"], 100.0, sc)
            self.assertTrue(all(lb == exp_lbl for lb in m4["attribution_labels"]), sc)

        s8 = self.by_name["S8_honest_counterexample_coupled_drift"]["M4_multivariate_physics_ewma_rules"]
        self.assertEqual(s8["detected_events"], 0)
        self.assertIsNone(s8["conditional_confirm_delay_s_mean"])
        self.assertEqual(s8["event_mdr_pct"], 100.0)

    def test_independent_pointwise_metrics_audit(self):
        rep = audit.audit_pointwise_evidence(CASE_DIR)
        self.assertTrue(rep["ok"], rep.get("mismatches"))
        self.assertEqual(rep["pointwiseRowsAudited"], 11 * 5 * 600)


if __name__ == "__main__":
    unittest.main(verbosity=2)
