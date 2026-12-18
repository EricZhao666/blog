"""Independent boundary tests for the synthetic R9 scheduling simulation & metrics.

Run directly:  python docs/content/robotics-r9/case/test_r9_scheduling_boundaries.py
Registered in tests/test68_maintenance_governance.py so formal CI executes it.
All tests call the real simulator, invariant checker, optimizer, and metric
functions in r9_scheduling_case.py (no test inspects report text).
"""

import importlib.util
import math
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
CASE_PATH = os.path.join(HERE, "r9_scheduling_case.py")
SPEC = importlib.util.spec_from_file_location("r9_scheduling_case", CASE_PATH)
case = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = case
SPEC.loader.exec_module(case)


def empty_trace(scenario="TEST", seed=1, end_sec=300.0, travel_mult=1.0):
    n_buckets = int(math.ceil(end_sec / 300.0)) + 2
    return case.ExogenousTrace(
        scenario=scenario,
        seed=seed,
        job_proc_times=[[26.0] * 50 for _ in range(case.NUM_MACHINES)],
        order_arrivals=[[] for _ in range(case.NUM_MACHINES)],
        machine_breakdowns=[[] for _ in range(case.NUM_MACHINES)],
        vehicle_outages=[[] for _ in range(case.NUM_VEHICLES)],
        travel_bucket_mults=[travel_mult] * n_buckets,
    )


class R9SchedulingBoundaryTests(unittest.TestCase):
    def test_01_single_task_single_machine_hand_verified(self):
        cfg = case.ScenarioConfig(
            name="T01",
            num_carriers=2,
            buffer_cap=2,
            stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0,
            warmup_sec=0.0,
            end_sec=100.0,
        )
        tr = empty_trace(end_sec=100.0)
        sim = case.SchedulingSimulator(
            cfg,
            tr,
            strategy="A",
            init_full_per_machine=0,
            init_wh_empty=0,
            init_demand_backlog=0,
            dispatch_interval_sec=0.0,
            allow_auto_requests=False,
        )
        # Only M0 demands 1 job; 1 full-carrier request at t=0.
        # Hand calculation:
        #   V0 starts at WH (t=0), stacker retrieves full carrier in 16s -> service_start_at=16s.
        #   Loaded trip WH->M0: LOAD_UNLOAD(6s) + dist(16s) = 22s -> arrives at M0 at t=38s.
        #   M0 starves for [0, 38s] -> starvationDowntimeSec == 38.0s.
        #   At t=38s M0 starts 1 job (proc=26s) -> completes at t=64s.
        #   Remaining 3 units sit unused (demand=0), so 0 empty carrier tasks created.
        sim.machines[0].demand_backlog = 1
        tk = sim.create_task("FULL_TO_MACHINE", 0)
        ok, _ = sim.assign_vehicle_task(0, tk.tid)
        self.assertTrue(ok)
        res = sim.run()

        self.assertEqual(res["constraintViolations"], 0)
        self.assertEqual(res["completedProduction"], 1)
        self.assertAlmostEqual(res["throughputPerHour"], 36.0, places=6)
        self.assertAlmostEqual(res["starvationDowntimeSec"], 38.0, places=6)
        self.assertEqual(res["completedTransportTasks"], 1)
        self.assertEqual(res["unfinishedTransportTasks"], 0)
        self.assertAlmostEqual(res["allTasksWaitTimeMeanSec"], 16.0, places=6)
        self.assertAlmostEqual(res["stackerUtilization"], 16.0 / 100.0, places=6)
        self.assertAlmostEqual(res["vehicleUtilization"], 38.0 / 200.0, places=6)

    def test_02_two_tasks_contend_shared_stacker(self):
        cfg = case.ScenarioConfig(
            name="T02",
            num_carriers=4,
            buffer_cap=2,
            stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0,
            warmup_sec=0.0,
            end_sec=120.0,
        )
        tr = empty_trace(end_sec=120.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=0, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        tk1 = sim.create_task("FULL_TO_MACHINE", 0)
        tk2 = sim.create_task("FULL_TO_MACHINE", 1)
        self.assertTrue(sim.assign_vehicle_task(0, tk1.tid)[0])
        self.assertTrue(sim.assign_vehicle_task(1, tk2.tid)[0])
        res = sim.run()

        # Stacker is strictly mutually exclusive: tk1 finishes retrieve at 16s, tk2 at 32s!
        self.assertEqual(res["constraintViolations"], 0)
        self.assertAlmostEqual(tk1.service_start_at, 16.0, places=6)
        self.assertAlmostEqual(tk2.service_start_at, 32.0, places=6)
        self.assertAlmostEqual(res["stackerBusyTimeSec"], 32.0, places=6)

    def test_03_buffer_full_blocks_inbound_delivery(self):
        cfg = case.ScenarioConfig(
            name="T03", num_carriers=6, buffer_cap=2, warmup_sec=0.0, end_sec=100.0
        )
        tr = empty_trace(end_sec=100.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=1, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        # M0 already has 1 carrier; buffer_cap=2 allows 1 more, then blocks the 2nd!
        tk1 = sim.create_task("FULL_TO_MACHINE", 0)
        tk2 = sim.create_task("FULL_TO_MACHINE", 0)
        ok1, _ = sim.assign_vehicle_task(0, tk1.tid)
        ok2, reason2 = sim.assign_vehicle_task(1, tk2.tid)
        self.assertTrue(ok1)
        self.assertFalse(ok2)
        self.assertEqual(reason2, "buffer_full")
        sim.check_invariants()
        self.assertEqual(len(sim.violations), 0)

    def test_04_zero_inventory_forbids_phantom_production(self):
        cfg = case.ScenarioConfig(
            name="T04", num_carriers=2, buffer_cap=2, machine_breakdown_rate=0.0,
            warmup_sec=0.0, end_sec=200.0
        )
        tr = empty_trace(end_sec=200.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=0, init_wh_empty=2, init_demand_backlog=5,
            dispatch_interval_sec=10.0, allow_auto_requests=False,
        )
        res = sim.run()
        self.assertEqual(res["completedProduction"], 0)
        self.assertEqual(res["unfinishedProductionJobs"], 20)  # 4 machines * 5 backlog
        self.assertEqual(res["constraintViolations"], 0)

    def test_05_zero_wh_carriers_forbids_unlimited_supply(self):
        cfg = case.ScenarioConfig(
            name="T05", num_carriers=4, buffer_cap=2, warmup_sec=0.0, end_sec=100.0
        )
        tr = empty_trace(end_sec=100.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=1, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        # All 4 carriers are at machines; warehouse has 0 full carriers.
        self.assertEqual(len(sim.wh_full_ids), 0)
        tk = sim.create_task("FULL_TO_MACHINE", 0)
        ok, reason = sim.assign_vehicle_task(0, tk.tid)
        self.assertFalse(ok)
        self.assertEqual(reason, "no_wh_full_carrier")

    def test_06_empty_carrier_return_restores_supply(self):
        cfg = case.ScenarioConfig(
            name="T06", num_carriers=4, buffer_cap=2, stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0, warmup_sec=0.0, end_sec=300.0
        )
        tr = empty_trace(end_sec=300.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=1, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=10.0, allow_auto_requests=True,
        )
        # Exhaust M0's 1 carrier (4 jobs) while warehouse starts with 0 full carriers!
        sim.machines[0].demand_backlog = 6
        res = sim.run()
        # First 4 jobs consume M0's initial carrier -> empty carrier returns to WH -> refilled -> delivered to M0!
        self.assertEqual(res["constraintViolations"], 0)
        self.assertGreaterEqual(res["completedEmptyTasks"], 1)
        self.assertEqual(res["completedProduction"], 6)

    def test_07_vehicle_payload_limit_rejects_oversize_task(self):
        cfg = case.ScenarioConfig(
            name="T07", num_carriers=4, vehicle_payload=1, warmup_sec=0.0, end_sec=100.0
        )
        tr = empty_trace(end_sec=100.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=0, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        tk_heavy = sim.create_task("FULL_TO_MACHINE", 0, payload=2)
        ok, reason = sim.assign_vehicle_task(0, tk_heavy.tid)
        self.assertFalse(ok)
        self.assertEqual(reason, "payload_exceeded")

    def test_08_breakdown_downtime_distinct_from_starvation(self):
        cfg = case.ScenarioConfig(
            name="T08", num_carriers=2, buffer_cap=2, machine_breakdown_rate=0.0,
            warmup_sec=0.0, end_sec=100.0
        )
        tr = empty_trace(end_sec=100.0)
        # M0 is down during [20, 70); all machines have 0 material and 1 demand.
        tr.machine_breakdowns[0] = [(20.0, 70.0)]
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=0, init_wh_empty=2, init_demand_backlog=1,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        res = sim.run()
        # Breakdown is 50s on M0; remaining 50s on M0 + 3*100s on M1..M3 = 350s starvation.
        self.assertAlmostEqual(res["breakdownDowntimeSec"], 50.0, places=6)
        self.assertAlmostEqual(res["starvationDowntimeSec"], 350.0, places=6)

    def test_09_same_timestamp_event_ordering(self):
        # At t=38.0: JOB_COMPLETE (prio 3) and V_ARRIVE_M_UNLOAD (prio 5) happen at exact same t.
        # Verify M0 completes job #1 and immediately starts job #2 using newly arrived carrier at t=38.0 (0s starvation gap).
        cfg = case.ScenarioConfig(
            name="T09", num_carriers=2, buffer_cap=2, stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0, warmup_sec=0.0, end_sec=80.0
        )
        tr = empty_trace(end_sec=80.0)
        tr.job_proc_times[0] = [38.0, 20.0] + [20.0] * 10
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=0, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        # Give M0 exactly 1 unit so job #1 runs [0, 38.0] while V0 delivers next carrier at t=38.0!
        c_init = sim.carriers[sim.wh_full_ids.pop(0)]
        c_init.state = "AT_MACHINE_FULL"
        c_init.units = 1
        c_init.location = 1
        sim.machines[0].carrier_ids.append(c_init.cid)
        sim.machines[0].demand_backlog = 2
        tk = sim.create_task("FULL_TO_MACHINE", 0)
        self.assertTrue(sim.assign_vehicle_task(0, tk.tid)[0])
        res = sim.run()

        self.assertEqual(res["constraintViolations"], 0)
        self.assertEqual(res["completedProduction"], 2)  # job #1 at 38s, job #2 at 38+20=58s
        self.assertAlmostEqual(res["starvationDowntimeSec"], 0.0, places=6)

    def test_10_job_completion_settled_at_most_once(self):
        cfg = case.ScenarioConfig(
            name="T10", num_carriers=4, buffer_cap=2, machine_breakdown_rate=0.0,
            warmup_sec=0.0, end_sec=100.0
        )
        tr = empty_trace(end_sec=100.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=1, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        sim.machines[0].demand_backlog = 1
        # Start the job first, then inject a second completion event for the same job/token.
        self.assertTrue(sim._try_start_machine_job(0))
        jid = sim.machines[0].active_job_id
        tok = sim.machines[0].active_job_token
        sim.push_event(26.0, case.PRIO_JOB_COMPLETE, "JOB_COMPLETE", {"mid": 0, "job_id": jid, "token": tok})
        res = sim.run()
        # The real completion settles the job once; the injected duplicate is rejected and flagged.
        self.assertEqual(len(sim.settled_job_ids), res["completedProduction"])
        self.assertEqual(res["completedProduction"], 1)
        self.assertGreaterEqual(res["constraintViolations"], 1)
        self.assertTrue(any("duplicate_job_settlement" in v for v in res["violationsDetail"]))

    def test_11_unfinished_jobs_and_tasks_excluded_from_completed(self):
        cfg = case.ScenarioConfig(
            name="T11", num_carriers=4, buffer_cap=2, stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0, warmup_sec=0.0, end_sec=30.0
        )
        tr = empty_trace(end_sec=30.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=1, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        sim.machines[0].demand_backlog = 2  # job1 finishes at 26s, job2 finishes at 52s > 30s
        tk = sim.create_task("FULL_TO_MACHINE", 0)  # arrives at 38s > 30s
        sim.assign_vehicle_task(0, tk.tid)
        res = sim.run()

        self.assertEqual(res["completedProduction"], 1)
        self.assertEqual(res["unfinishedProductionJobs"], 1)
        self.assertEqual(res["completedTransportTasks"], 0)
        self.assertEqual(res["unfinishedTransportTasks"], 1)
        self.assertAlmostEqual(res["transportCompletionRate"], 0.0, places=6)

    def test_12_no_tasks_and_zero_denominator_handling(self):
        cfg = case.ScenarioConfig(
            name="T12", num_carriers=4, buffer_cap=2, machine_breakdown_rate=0.0,
            warmup_sec=0.0, end_sec=100.0
        )
        tr = empty_trace(end_sec=100.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=1, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        res = sim.run()
        self.assertEqual(res["eligibleTransportTasks"], 0)
        self.assertIsNone(res["transportCompletionRate"])
        self.assertIsNone(res["emptyTravelRatio"])
        self.assertIsNone(res["allTasksWaitTimeMeanSec"])
        self.assertIsNone(res["completedTasksWaitTimeMeanSec"])
        self.assertIsNone(res["optimizerTimeoutRate"])
        # Zero-length effective window
        cfg_zero = case.ScenarioConfig(name="T12z", warmup_sec=100.0, end_sec=100.0)
        sim_z = case.SchedulingSimulator(cfg_zero, tr, strategy="A", allow_auto_requests=False)
        res_z = sim_z.run()
        self.assertIsNone(res_z["throughputPerHour"])
        self.assertIsNone(res_z["starvationRate"])

    def test_13_optimizer_timeout_triggers_safe_fallback(self):
        cfg = case.ScenarioConfig(
            name="T13", num_carriers=8, buffer_cap=3, stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0, warmup_sec=0.0, end_sec=300.0,
            solver_time_limit_ms=-1.0,  # Force immediate timeout -> safe fallback to Strategy C
        )
        tr = empty_trace(end_sec=300.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="D",
            init_full_per_machine=1, init_wh_empty=0, init_demand_backlog=1,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        pending_task = sim.create_task("FULL_TO_MACHINE", 0)
        idle_vs = [v for v in sim.vehicles if v.state == "IDLE" and not v.down]
        actions = sim._rolling_horizon_opt(idle_vs, [pending_task])
        self.assertEqual(sim.optimizer_calls, 1)
        self.assertEqual(sim.optimizer_timeouts, 1)
        self.assertEqual(sim.optimizer_fallbacks, 1)
        self.assertGreaterEqual(len(actions), 1)
        for vid, tid in actions:
            self.assertTrue(sim.is_task_feasible_for_vehicle(sim.vehicles[vid], sim.tasks[tid])[0])
        sim.check_invariants()
        self.assertEqual(len(sim.violations), 0)

        # Full run under a negative budget: every call must fall back safely, never violating physics.
        sim2 = case.SchedulingSimulator(
            cfg, tr, strategy="D",
            init_full_per_machine=0, init_wh_empty=0, init_demand_backlog=3,
            dispatch_interval_sec=10.0, allow_auto_requests=True,
        )
        res = sim2.run()
        self.assertEqual(res["constraintViolations"], 0)
        self.assertGreater(res["optimizerCalls"], 0)
        self.assertGreater(res["optimizerTimeouts"], 0)
        self.assertEqual(
            res["optimizerFallbackCount"],
            res["optimizerTimeouts"] + res["optimizerInfeasible"],
        )
        self.assertGreater(res["completedProduction"], 0)

    def test_14_rescheduling_never_cancels_started_tasks(self):
        cfg = case.ScenarioConfig(
            name="T14", num_carriers=8, buffer_cap=3, stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0, warmup_sec=0.0, end_sec=120.0,
        )
        tr = empty_trace(end_sec=120.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="D",
            init_full_per_machine=0, init_wh_empty=0, init_demand_backlog=2,
            dispatch_interval_sec=5.0, allow_auto_requests=False,
        )
        # Start low-urgency task tk1 on V0 at t=0
        tk1 = sim.create_task("FULL_TO_MACHINE", 3)
        self.assertTrue(sim.assign_vehicle_task(0, tk1.tid)[0])
        self.assertTrue(tk1.frozen)
        # Create urgent task tk2 at t=0; run dispatch (V1 picks tk2, tk1 remains frozen on V0!)
        tk2 = sim.create_task("FULL_TO_MACHINE", 0)
        sim.run_dispatch()
        self.assertEqual(tk1.status, "IN_PROGRESS")
        self.assertEqual(tk1.assigned_vehicle, 0)
        res = sim.run()
        self.assertEqual(tk1.status, "COMPLETED")
        self.assertEqual(tk2.status, "COMPLETED")
        self.assertEqual(res["constraintViolations"], 0)

    def test_15_same_exogenous_trace_reproducibility(self):
        cfg = case.build_scenario_config("S3_travel_volatility")
        tr1 = case.generate_exogenous_trace(cfg, 101)
        tr2 = case.generate_exogenous_trace(cfg, 101)
        r1 = case.SchedulingSimulator(cfg, tr1, "C").run()
        r2 = case.SchedulingSimulator(cfg, tr2, "C").run()
        # Exclude wall-clock compute timing jitter, verify exact deterministic operational equality
        for k in (
            "completedProduction", "starvationDowntimeSec", "breakdownDowntimeSec",
            "completedTransportTasks", "unfinishedTransportTasks", "unfinishedProductionJobs",
            "emptyTravelTimeSec", "vehicleBusyTimeSec", "stackerBusyTimeSec",
            "allTasksWaitTimeSumSec", "constraintViolations",
        ):
            self.assertEqual(r1[k], r2[k])

    def test_16_seed_mean_and_pooled_recomputation(self):
        cfg = case.build_scenario_config("S1_normal")
        runs = []
        for s in (101, 202, 303):
            tr = case.generate_exogenous_trace(cfg, s)
            runs.append(case.SchedulingSimulator(cfg, tr, "B").run())
        agg = case.aggregate_runs(runs)

        # Independent recomputation of per-seed mean & pooled ratio
        manual_mean_prod = sum(r["completedProduction"] for r in runs) / 3.0
        self.assertAlmostEqual(agg["perSeedSummary"]["completedProduction"]["mean"], manual_mean_prod, places=9)

        tot_comp = sum(r["completedTransportTasks"] for r in runs)
        tot_elig = sum(r["eligibleTransportTasks"] for r in runs)
        self.assertAlmostEqual(agg["pooled"]["transportCompletionRate"], tot_comp / tot_elig, places=9)

        tot_wait = sum(r["numerators"]["allTasksWaitTimeSumSec"] for r in runs)
        self.assertAlmostEqual(agg["pooled"]["allTasksWaitTimeMeanSec"], tot_wait / tot_elig, places=9)

    def test_17_all_tasks_wait_includes_unfinished_tasks(self):
        cfg = case.ScenarioConfig(
            name="T17", num_carriers=4, buffer_cap=1, stacker_cycle_sec=16.0,
            machine_breakdown_rate=0.0, warmup_sec=0.0, end_sec=50.0,
        )
        tr = empty_trace(end_sec=50.0)
        sim = case.SchedulingSimulator(
            cfg, tr, strategy="A",
            init_full_per_machine=0, init_wh_empty=0, init_demand_backlog=0,
            dispatch_interval_sec=0.0, allow_auto_requests=False,
        )
        # Fill M1's single buffer slot so a second FULL_TO_MACHINE task stays unassigned until T_END.
        blocked_cid = sim.wh_full_ids.pop(0)
        blocked_carrier = sim.carriers[blocked_cid]
        blocked_carrier.state = "AT_MACHINE_FULL"
        blocked_carrier.location = 2
        sim.machines[1].carrier_ids.append(blocked_cid)

        tk1 = sim.create_task("FULL_TO_MACHINE", 0)
        tk2 = sim.create_task("FULL_TO_MACHINE", 1)  # buffer full -> stays PENDING to T_END -> wait=50s
        sim.assign_vehicle_task(0, tk1.tid)  # service_start_at=16s, completes at 38s
        res = sim.run()
        self.assertEqual(res["completedTransportTasks"], 1)
        self.assertEqual(res["unfinishedTransportTasks"], 1)
        self.assertAlmostEqual(res["completedTasksWaitTimeMeanSec"], 16.0, places=6)
        self.assertAlmostEqual(res["allTasksWaitTimeMeanSec"], (16.0 + 50.0) / 2.0, places=6)
        self.assertEqual(res["constraintViolations"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
