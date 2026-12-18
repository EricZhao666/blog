"""Boundary tests for the synthetic R8 PHM case label and metric definitions.

Run directly:  python docs/content/robotics-r8/case/test_r8_phm_boundaries.py
Registered in tests/test68_maintenance_governance.py (H13) so formal CI runs it.
All tests exercise the real calculation functions in r8_phm_case.py; no test
only inspects report text.
"""

import importlib.util
import os
import random
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
CASE_PATH = os.path.join(HERE, "r8_phm_case.py")
SPEC = importlib.util.spec_from_file_location("r8_phm_case", CASE_PATH)
case = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(case)


def make_device(labels, deg=None, anom=None, bias=None, missing=None):
    n = len(labels)
    return {
        "fault_label": list(labels),
        "detectable_degradation": list(deg) if deg is not None else list(labels),
        "sudden_anomaly": list(anom) if anom is not None else [False] * n,
        "sensor_bias_label": list(bias) if bias is not None else [False] * n,
        "missing_all_label": list(missing) if missing is not None else [False] * n,
    }


class R8PhmBoundaryTests(unittest.TestCase):
    def test_01_degradation_onset_below_fault_threshold_not_fault(self):
        lab = case.classify_cycle(0.249999, True, False)
        self.assertTrue(lab["degradation_onset"])
        self.assertFalse(lab["detectable_degradation"])
        self.assertFalse(lab["fault_label"])
        # Verify the actual generator never labels d<0.25 as detectable.
        dev = case.generate_device(random.Random(50000 + 11 * 100 + 1), mode="monitor", faulty=True)
        self.assertIsNotNone(dev["t0"])
        for t, d in enumerate(dev["true_d"]):
            active = t >= dev["t0"] and (dev["repair_at"] is None or t < dev["repair_at"])
            self.assertEqual(
                dev["detectable_degradation"][t],
                bool(active and d >= case.FAULT_LABEL_D),
            )
            if active and d < case.FAULT_LABEL_D:
                self.assertFalse(dev["detectable_degradation"][t])

    def test_02_exactly_fault_threshold_is_detectable_fault(self):
        self.assertEqual(case.FAULT_LABEL_D, 0.25)
        lab = case.classify_cycle(case.FAULT_LABEL_D, True, False)
        self.assertTrue(lab["detectable_degradation"])
        self.assertTrue(lab["fault_label"])
        self.assertFalse(lab["sudden_anomaly"])

    def test_03_repair_reset_clears_degradation_labels(self):
        lab = case.classify_cycle(0.02, False, False)
        self.assertFalse(lab["degradation_onset"])
        self.assertFalse(lab["detectable_degradation"])
        self.assertFalse(lab["fault_label"])
        dev = None
        for i in range(16):
            cand = case.generate_device(random.Random(50000 + 11 * 100 + i), mode="monitor", faulty=True)
            if cand["repair_at"] is not None:
                dev = cand
                break
        self.assertIsNotNone(dev, "expected at least one monitored device with a repair reset")
        ra = dev["repair_at"]
        self.assertTrue(any(dev["detectable_degradation"][:ra]))
        for t in range(ra, len(dev["fault_label"])):
            self.assertFalse(dev["degradation_onset"][t])
            self.assertFalse(dev["detectable_degradation"][t])
            self.assertEqual(dev["fault_label"][t], dev["sudden_anomaly"][t])

    def test_04_sudden_anomaly_label_matches_exact_five_cycle_injection(self):
        self.assertEqual(case.SUDDEN_ANOMALY_LEN, 5)
        dev = None
        for i in range(16):
            cand = case.generate_device(random.Random(50000 + 11 * 100 + i), mode="monitor", faulty=True)
            if cand["anomaly_start"] is not None:
                dev = cand
                break
        self.assertIsNotNone(dev, "expected at least one device with an injected sudden anomaly")
        start = dev["anomaly_start"]
        idx = [t for t, v in enumerate(dev["sudden_anomaly"]) if v]
        self.assertEqual(idx, list(range(start, start + 5)))
        self.assertEqual(len(idx), 5)
        self.assertEqual(dev["anomaly_len"], 5)

    def test_05_alarm_during_event_computes_delay(self):
        device = make_device([False] * 10 + [True] * 6 + [False] * 6)
        events = case.segment_fault_events(device)
        self.assertEqual(len(events), 1)
        alarms = [False] * len(device["fault_label"])
        for t in (12, 13):
            alarms[t] = True
        matched, summary = case.match_events_to_alarms(events, alarms)
        self.assertTrue(matched[0]["detected"])
        self.assertEqual(matched[0]["first_detection_time"], 12)
        self.assertEqual(matched[0]["detection_delay"], 2)
        self.assertEqual(summary["alarmEpisodes"], 1)
        self.assertEqual(summary["unmatchedAlarmEpisodes"], 0)

    def test_06_alarm_after_event_end_never_detects_event(self):
        device = make_device([False] * 10 + [True] * 5 + [False] * 6)
        events = case.segment_fault_events(device)
        alarms = [False] * len(device["fault_label"])
        alarms[15] = True
        alarms[16] = True
        matched, summary = case.match_events_to_alarms(events, alarms)
        self.assertFalse(matched[0]["detected"])
        self.assertIsNone(matched[0]["first_detection_time"])
        self.assertIsNone(matched[0]["detection_delay"])
        self.assertEqual(summary["unmatchedAlarmEpisodes"], 1)

    def test_07_no_alarm_records_missed_event_not_dropped(self):
        device = make_device([False] * 5 + [True] * 4 + [False] * 5)
        events = case.segment_fault_events(device)
        alarms = [False] * len(device["fault_label"])
        matched, _ = case.match_events_to_alarms(events, alarms)
        self.assertFalse(matched[0]["detected"])
        self.assertIsNone(matched[0]["detection_delay"])
        summary = case.summarize_event_results(matched)
        self.assertEqual(summary["eventTotal"], 1)
        self.assertEqual(summary["eventDetected"], 0)
        self.assertEqual(summary["eventMissed"], 1)
        self.assertEqual(summary["episodeDetectionRate"], 0.0)
        self.assertIsNone(summary["conditionalDetectionDelayMean"])

    def test_08_unrelated_earlier_false_alarm_not_mixed(self):
        device = make_device([False] * 10 + [True] * 5 + [False] * 5)
        events = case.segment_fault_events(device)
        alarms = [False] * len(device["fault_label"])
        alarms[2] = True
        alarms[3] = True
        matched, summary = case.match_events_to_alarms(events, alarms)
        self.assertFalse(matched[0]["detected"])
        self.assertIsNone(matched[0]["detection_delay"])
        self.assertEqual(summary["unmatchedAlarmEpisodes"], 1)
        cm = case.point_confusion(device, alarms)
        self.assertEqual(cm["fp"], 2)
        self.assertEqual(cm["tp"], 0)
        self.assertEqual(cm["fn"], 5)

    def test_09_two_independent_events_evaluated_separately(self):
        labels = [False] * 5 + [True] * 2 + [False] * 8 + [True] * 2 + [False] * 5
        device = make_device(labels)
        events = case.segment_fault_events(device)
        self.assertEqual([(e["start"], e["end"]) for e in events], [(5, 6), (15, 16)])
        alarms = [False] * len(labels)
        alarms[6] = True
        alarms[15] = True
        matched, _ = case.match_events_to_alarms(events, alarms)
        self.assertEqual([e["detected"] for e in matched], [True, True])
        self.assertEqual([e["detection_delay"] for e in matched], [1, 0])
        alarms_only_first = [False] * len(labels)
        alarms_only_first[6] = True
        matched2, _ = case.match_events_to_alarms(events, alarms_only_first)
        self.assertEqual([e["detected"] for e in matched2], [True, False])
        summary = case.summarize_event_results(matched2)
        self.assertEqual(summary["eventTotal"], 2)
        self.assertEqual(summary["eventDetected"], 1)
        self.assertEqual(summary["eventMissed"], 1)
        self.assertEqual(summary["episodeDetectionRate"], 0.5)
        self.assertEqual(summary["conditionalDetectionDelayMean"], 1.0)

    def test_10_overlap_of_sudden_anomaly_and_degradation_has_explicit_attribution(self):
        n = 35
        deg = [10 <= t <= 25 for t in range(n)]
        anom = [18 <= t <= 22 for t in range(n)]
        labels = [d or a for d, a in zip(deg, anom)]
        device = make_device(labels, deg=deg, anom=anom)
        events = case.segment_fault_events(device)
        self.assertEqual(len(events), 1)
        ev = events[0]
        self.assertEqual(ev["event_type"], "degradation_with_anomaly")
        self.assertEqual((ev["start"], ev["end"], ev["duration"]), (10, 25, 16))
        self.assertEqual(ev["degradation_cycles"], 16)
        self.assertEqual(ev["sudden_anomaly_cycles"], 5)
        # A separate later anomaly is its own episode.
        anom2 = [a or (30 <= t <= 31) for t, a in enumerate(anom)]
        device2 = make_device([d or a for d, a in zip(deg, anom2)], deg=deg, anom=anom2)
        events2 = case.segment_fault_events(device2)
        self.assertEqual([e["event_type"] for e in events2],
                         ["degradation_with_anomaly", "sudden_anomaly"])

    def test_11_bias_overlap_with_fault_not_counted_as_bias_false_alarm(self):
        n = 25
        bias = [5 <= t <= 14 for t in range(n)]
        fault = [10 <= t <= 16 for t in range(n)]
        alarms = [6 <= t <= 13 for t in range(n)]
        device = make_device(fault, deg=fault, bias=bias)
        bm = case.bias_alarm_metrics(device, alarms)
        self.assertEqual(bm["sensorBiasWindowCycles"], 10)
        self.assertEqual(bm["sensorBiasValidNoFaultCycles"], 5)  # cycles 5..9
        self.assertEqual(bm["sensorBiasFalseCycles"], 4)  # 6..9 only
        self.assertEqual(bm["sensorBiasFaultOverlapCycles"], 5)  # 10..14
        self.assertEqual(bm["sensorBiasFaultOverlapAlarmCycles"], 4)  # 10..13
        cm = case.point_confusion(device, alarms)
        # Point-level FP is driven by fault_label, independent of bias labels.
        self.assertEqual(cm["fp"], 4)
        self.assertEqual(cm["tp"], 4)
        self.assertEqual(cm["fn"], 3)

    def test_12_hi_evaluation_threshold_independent_of_fault_label_threshold(self):
        self.assertEqual(case.HI_EVAL_MIN_D, 0.10)
        self.assertEqual(case.FAULT_LABEL_D, 0.25)
        self.assertNotEqual(case.HI_EVAL_MIN_D, case.FAULT_LABEL_D)
        lab_hi_only = case.classify_cycle(0.12, True, False)
        self.assertTrue(lab_hi_only["hi_eval_eligible"])
        self.assertFalse(lab_hi_only["detectable_degradation"])
        self.assertFalse(lab_hi_only["fault_label"])
        lab_fault = case.classify_cycle(0.25, True, False)
        self.assertTrue(lab_fault["hi_eval_eligible"])
        self.assertTrue(lab_fault["detectable_degradation"])
        self.assertTrue(lab_fault["fault_label"])
        lab_below_hi = case.classify_cycle(0.09, True, False)
        self.assertFalse(lab_below_hi["hi_eval_eligible"])
        self.assertFalse(lab_below_hi["fault_label"])


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(R8PhmBoundaryTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)