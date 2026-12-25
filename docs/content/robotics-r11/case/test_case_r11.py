#!/usr/bin/env python3
"""Unit tests for Content-R11 stamping press lubrication diagnosis case study."""
import sys
import unittest
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CASE_DIR))

import simulate_lubrication_diagnosis as sim  # noqa: E402


class TestLubricationDiagnosisCaseR11(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.res = sim.run_all(write_outputs=False)
        cls.by_name = {r["scenario"]: r["methods"] for r in cls.res["scenarios"]}

    def test_determinism_fixed_seed(self):
        again = sim.run_all(write_outputs=False)
        self.assertEqual(self.res, again)

    def test_viscosity_monotonic_with_temperature(self):
        self.assertGreater(sim.oil_viscosity_mpas(25.0), sim.oil_viscosity_mpas(45.0))
        self.assertGreater(sim.oil_viscosity_mpas(45.0), sim.oil_viscosity_mpas(65.0))

    def test_normal_false_alarms_reduced_by_m4(self):
        for s in ("S1_normal_thermal_ramp", "S2_intermittent_cooling", "S3_rpm_viscosity_shift"):
            self.assertEqual(self.by_name[s]["M4_multivariate_physics_diag"]["false_alarm_rate_pct"], 0.0)
            self.assertGreater(self.by_name[s]["M1_fixed_threshold"]["false_alarm_rate_pct"], 0.0)

    def test_fault_detection_and_isolation(self):
        for s, expected in (
            ("S4_filter_clogging", "filter_clogging"),
            ("S5_flow_anomaly", "flow_anomaly"),
            ("S6_sensor_drift_missing", "sensor_drift"),
            ("S7_regime_switch_with_clogging", "filter_clogging"),
        ):
            m4 = self.by_name[s]["M4_multivariate_physics_diag"]
            self.assertTrue(m4["detected"], s)
            self.assertEqual(m4.get("isolated_fault"), expected, s)

    def test_honest_counterexample_misses_coupled_cancellation(self):
        s8 = self.by_name["S8_honest_counterexample_coupled_drift"]
        self.assertFalse(s8["M4_multivariate_physics_diag"]["detected"])
        self.assertEqual(s8["M4_multivariate_physics_diag"]["missed_detection_rate_pct"], 100.0)

    def test_sampling_rate_sensitivity_present(self):
        fs_set = {r["fs"] for r in self.res["samplingSensitivity"]}
        self.assertEqual(fs_set, {0.2, 1.0, 10.0})


if __name__ == "__main__":
    unittest.main(verbosity=2)
