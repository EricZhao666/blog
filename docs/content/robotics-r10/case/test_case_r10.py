"""Unit and boundary tests for Content-R10 multi-axis flexible servo case study."""
import math
import os
import sys
import unittest

import numpy as np

CASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, CASE_DIR)
import simulate_multiaxis_motion as sim


class TestCaseR10(unittest.TestCase):
    def test_zvd_shaper_unity_gain_and_symmetry(self):
        amps, times = sim.design_zvd_shaper(8.5, 0.03)
        self.assertEqual(len(amps), 3)
        self.assertAlmostEqual(sum(amps), 1.0, places=12)
        self.assertTrue(all(a > 0 for a in amps))
        self.assertAlmostEqual(times[0], 0.0, places=12)
        self.assertAlmostEqual(times[2], 2.0 * times[1], places=12)

    def test_scurve_endpoint_and_constraints_all_scenarios(self):
        for cfg in sim.make_scenarios():
            L = math.hypot(cfg.dx, cfg.dy)
            s, T = sim.gen_scurve(L, cfg.v_max, cfg.a_max, cfg.j_max, sim.DT)
            self.assertAlmostEqual(s[0], 0.0, places=9)
            self.assertAlmostEqual(s[-1], L, places=6)
            v = np.gradient(s, sim.DT)
            a = np.gradient(v, sim.DT)
            j = np.gradient(a, sim.DT)
            self.assertLessEqual(float(np.max(np.abs(v))), cfg.v_max * 1.01)
            self.assertLessEqual(float(np.max(np.abs(a))), cfg.a_max * 1.01)
            self.assertLessEqual(float(np.max(np.abs(j))), cfg.j_max * 1.02)

    def test_nominal_vibration_and_contour_reduction(self):
        cfg = sim.make_scenarios()[0]
        r_a = sim.simulate_two_axis(cfg, "A_trapezoidal")
        r_c = sim.simulate_two_axis(cfg, "C_scurve")
        r_d = sim.simulate_two_axis(cfg, "D_scurve_zvd_ccc")
        self.assertGreater(r_a["cmd_constraint_violations"], 0)
        self.assertEqual(r_c["cmd_constraint_violations"], 0)
        self.assertEqual(r_d["cmd_constraint_violations"], 0)
        self.assertLess(r_d["residual_vib_amp_mm"], r_c["residual_vib_amp_mm"])
        self.assertLess(r_c["residual_vib_amp_mm"], r_a["residual_vib_amp_mm"])
        self.assertLess(r_d["max_contour_err_mm"], r_c["max_contour_err_mm"])

    def test_tradeoff_no_universal_winner(self):
        scens = {c.id: c for c in sim.make_scenarios()}
        # In S3 (+15% stiffer), C settles faster than D
        c3 = sim.simulate_two_axis(scens["S3_freq_plus15"], "C_scurve")
        d3 = sim.simulate_two_axis(scens["S3_freq_plus15"], "D_scurve_zvd_ccc")
        self.assertLess(c3["settling_time_s"], d3["settling_time_s"])
        # In S5 (tight saturation), B avoids saturation and settles fastest
        b5 = sim.simulate_two_axis(scens["S5_tight_saturation"], "B_quintic")
        d5 = sim.simulate_two_axis(scens["S5_tight_saturation"], "D_scurve_zvd_ccc")
        self.assertEqual(b5["saturation_ratio_pct"], 0.0)
        self.assertLess(b5["settling_time_s"], d5["settling_time_s"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
