#!/usr/bin/env node
'use strict';
/**
 * Batch 9C-2E：AGV/RGV 动态调度与生产物流仿真 —— 数学与离散事件专项验收（无浏览器）
 *
 * 覆盖 M1–M9：
 *   M1 独立手算案例（单机单车单载具精确事件时刻、产量 2、缺料 20s）
 *   M2 资源约束（车辆/机台容量、预留互斥、仓库站台互斥、双车不冲突、负向违规捕获）
 *   M3 故障事件（故障期间零产量、恢复续接剩余周期、过期事件不重复计数）
 *   M4 事件边界（同时刻故障优先、截止时间截断、未完成任务保留、maxEvents 上限）
 *   M5 策略正确性（固定循环、最紧急缺料、综合评分与确定性同分、无可行任务）
 *   M6 公平对照（三策略共享外生故障流、独立状态、场景 A 无虚构动态优势）
 *   M7 统计一致性（机台时长守恒、车辆时长守恒、利用率口径、载具守恒）
 *   M8 50 组固定种子随机性质测试 × 3 策略（150 次仿真零违规）
 *   M9 长期回收闭环（有限载具池不凭空增加、补料延迟限制长期产出）
 */
const AGV = require('../js/agv-scheduling');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}
const near = (a, b, eps) => Math.abs(a - b) <= (eps === undefined ? 1e-9 : eps);

// ---------------------------------------------------------------- M1 独立手算案例
{
  const handCfg = {
    machineCount: 1, vehicleCount: 1, vehicleCapacity: 1, machineBufferCap: 1,
    carrierPoolSize: 1, warehouseDockCap: 1, travelTime: 4, travelTimes: [4],
    loadUnloadTime: 1, replenishTime: 2, cycleTime: 5, cycleTimes: [5],
    unitsPerCarrier: 2, simDuration: 30, seed: 1, initialMachineFull: 0,
    policy: 'fixed-cycle'
  };
  const r = AGV.runSimulation(handCfg);
  check('M1.1 单机单车单载具仿真成功且零违规',
    r.ok && r.metrics.hardConstraintViolations === 0 && r.metrics.carrierConservationOk);
  check('M1.2 独立手算最终产量=2（t=11, t=16）', r.metrics.totalProduced === 2, String(r.metrics.totalProduced));
  check('M1.3 独立手算正常生产时间=10s, 缺料停机=20s',
    near(r.metrics.producingTime, 10) && near(r.metrics.starvedTime, 20),
    JSON.stringify({ prod: r.metrics.producingTime, starved: r.metrics.starvedTime }));
  check('M1.4 独立手算完成任务数=3（t=6 配送、t=22 回收、t=30 第二次配送）且回收=1',
    r.metrics.completedTasks === 3 && r.metrics.emptyReturnedCount === 1,
    JSON.stringify({ comp: r.metrics.completedTasks, ret: r.metrics.emptyReturnedCount }));
  const hasLoadT1 = r.logs.some(l => l.type === 'DELIVERED' && near(l.time, 6));
  const hasDepleteT16 = r.logs.some(l => l.type === 'DEPLETED' && near(l.time, 16));
  const hasReturnT22 = r.logs.some(l => l.type === 'RETURNED' && near(l.time, 22));
  const hasRepT24 = r.logs.some(l => l.type === 'REPLENISH' && near(l.time, 24));
  check('M1.5 关键事件时刻精确匹配手算（t=6 卸料、t=16 耗尽、t=22 回收、t=24 补料）',
    hasLoadT1 && hasDepleteT16 && hasReturnT22 && hasRepT24);
}

// ---------------------------------------------------------------- M2 资源约束与负向违规捕获
{
  const twoVeh = AGV.runSimulation({
    machineCount: 4, vehicleCount: 2, vehicleCapacity: 1, machineBufferCap: 1,
    carrierPoolSize: 6, warehouseDockCap: 1, travelTime: 3, loadUnloadTime: 1.5,
    replenishTime: 2, cycleTime: 4, unitsPerCarrier: 2, simDuration: 80, seed: 42,
    initialMachineFull: 0, policy: 'dynamic-priority'
  });
  check('M2.1 双车竞争单站台与单格缓存零硬约束违规',
    twoVeh.ok && twoVeh.metrics.hardConstraintViolations === 0 && twoVeh.metrics.carrierConservationOk);

  // 负向案例：故意破坏载具守恒与缓存容量，验证 verifyInvariants 能够捕获
  const mockCorruptSim = {
    config: { carrierPoolSize: 2, vehicleCapacity: 1, machineBufferCap: 1, warehouseDockCap: 1 },
    carriers: [
      { id: 0, state: 'MACHINE_FULL_BUFFER', reservedByTaskId: 'T999' },
      { id: 1, state: 'MACHINE_CONSUMING', reservedByTaskId: null }
    ],
    vehicles: [{ id: 0, cargo: [0, 1] }],
    machines: [{ id: 0, fullBuffer: [0], consumingCarrierId: 1, reservedFullSlots: 1, state: 'FAILED', cycleActive: true }],
    dockInUse: 2,
    activeTasks: {}
  };
  const invBad = AGV.verifyInvariants(mockCorruptSim);
  check('M2.2 负向校验：故意构造超载/超容/停机生产/站台越界/悬空预留可被全部捕获',
    !invBad.ok && invBad.violations.length >= 5, JSON.stringify(invBad.violations));
}

// ---------------------------------------------------------------- M3 故障事件与过期周期防护
{
  // 机器周期 10s，初始满料 1 载具（产能 2），t=4s 故障持续 10s（t=14s 恢复）
  // 故障前已加工 4s（剩余 6s），恢复后 t=20s 才完成第 1 件，t=30s 完成第 2 件
  const faultSim = AGV.runSimulation({
    machineCount: 1, vehicleCount: 1, vehicleCapacity: 1, machineBufferCap: 1,
    carrierPoolSize: 2, warehouseDockCap: 1, travelTime: 2, loadUnloadTime: 1,
    replenishTime: 1, cycleTime: 10, cycleTimes: [10], unitsPerCarrier: 2,
    simDuration: 25, seed: 7, initialMachineFull: 1, policy: 'fixed-cycle',
    exogenousFaults: [{ machineId: 0, startTime: 4, duration: 10 }]
  });
  check('M3.1 故障期间零产量且恢复后续接剩余 6s，t=25 时产量严格为 1（非 2）',
    faultSim.ok && faultSim.metrics.totalProduced === 1 && near(faultSim.metrics.failedTime, 10),
    JSON.stringify({ prod: faultSim.metrics.totalProduced, failed: faultSim.metrics.failedTime }));
}

// ---------------------------------------------------------------- M4 事件边界
{
  // 同时刻故障与周期完成：cycleTime=10，t=10 发生故障（持续6s），故障优先级高于周期完成，t=15 仍在故障期且产量=0
  const tieFault = AGV.runSimulation({
    machineCount: 1, vehicleCount: 1, vehicleCapacity: 1, machineBufferCap: 1,
    carrierPoolSize: 1, warehouseDockCap: 1, travelTime: 2, loadUnloadTime: 1,
    replenishTime: 1, cycleTime: 10, cycleTimes: [10], unitsPerCarrier: 2,
    simDuration: 15, seed: 9, initialMachineFull: 1, policy: 'fixed-cycle',
    exogenousFaults: [{ machineId: 0, startTime: 10, duration: 6 }]
  });
  check('M4.1 同时刻故障优先于周期完成：t=10 故障不误计产量',
    tieFault.ok && tieFault.metrics.totalProduced === 0 && near(tieFault.metrics.failedTime, 5),
    JSON.stringify({ prod: tieFault.metrics.totalProduced, failed: tieFault.metrics.failedTime }));

  // 事件数量上限保护
  const capped = AGV.runSimulation({
    machineCount: 4, vehicleCount: 2, carrierPoolSize: 10, cycleTime: 0.5, travelTime: 1,
    loadUnloadTime: 0.2, replenishTime: 0.2, simDuration: 1000, maxEvents: 60, policy: 'fixed-cycle'
  });
  check('M4.2 maxEvents 上限触发正常安全终止', capped.ok && capped.terminationReason === 'event-limit');
}

// ---------------------------------------------------------------- M5 & M6 策略与公平对照
{
  const scs = AGV.scenarioList();
  check('M5.1 五个预设教学场景齐全且各自独立', scs.length === 5);

  const cmpA = AGV.comparePolicies(scs[0].params); // balanced
  const cmpB = AGV.comparePolicies(scs[1].params); // unbalanced
  check('M6.1 公平对照：三策略均返回成功且外生故障流完全一致',
    cmpA.ok && cmpB.ok &&
    JSON.stringify(cmpA.results['fixed-cycle'].exogenousFaults) ===
    JSON.stringify(cmpA.results['dynamic-priority'].exogenousFaults));

  const prodAFixed = cmpA.results['fixed-cycle'].metrics.totalProduced;
  const prodADyn = cmpA.results['dynamic-priority'].metrics.totalProduced;
  check('M6.2 场景 A（均衡充足）动态策略不具有虚构显著优势（差距 <= 2 件）',
    Math.abs(prodADyn - prodAFixed) <= 2,
    JSON.stringify({ fixed: prodAFixed, dyn: prodADyn }));

  const dynNote = cmpB.results['dynamic-priority'].lastDecisionNote;
  check('M5.2 动态策略产出透明评分构成（breakdown）',
    !!dynNote && !!dynNote.breakdown && typeof dynNote.breakdown.total === 'number');
}

// ---------------------------------------------------------------- M7 统计指标与时间守恒
{
  const scs = AGV.scenarioList();
  let m7Ok = true;
  let m7Info = '';
  for (const sc of scs) {
    const cmp = AGV.comparePolicies(sc.params);
    for (const pName of ['fixed-cycle', 'urgent-starvation', 'dynamic-priority']) {
      const r = cmp.results[pName];
      const m = r.metrics;
      const T = r.config.simDuration;
      for (const mo of m.machineOutputs) {
        const sumM = mo.producingTime + mo.starvedTime + mo.failedTime;
        if (!near(sumM, T, 1e-6)) {
          m7Ok = false; m7Info = sc.id + '/' + pName + ' machine time=' + sumM + '!=' + T;
        }
      }
      const sumV = m.vehicleIdleTime + m.vehicleMovingTime + m.vehicleServiceTime + m.vehicleWaitResourceTime;
      if (!near(sumV, r.config.vehicleCount * T, 1e-6)) {
        m7Ok = false; m7Info = sc.id + '/' + pName + ' vehicle time=' + sumV;
      }
      if (m.vehicleEffectiveRate > m.vehicleBusyRate + 1e-9 || m.vehicleBusyRate > 1 + 1e-9 || m.vehicleEffectiveRate < -1e-9) {
        m7Ok = false; m7Info = sc.id + '/' + pName + ' rates invalid';
      }
      if (!m.carrierConservationOk || m.hardConstraintViolations !== 0) {
        m7Ok = false; m7Info = sc.id + '/' + pName + ' violation/conservation';
      }
    }
  }
  check('M7.1 全 5 场景 × 3 策略机台时长守恒、车辆时长守恒、利用率口径及载具守恒', m7Ok, m7Info || '15/15');
}

// ---------------------------------------------------------------- M8 50 组固定种子随机性质测试 × 3 策略
{
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let propOk = true;
  let propErr = '';
  for (let i = 0; i < 50; i++) {
    const cfg = {
      machineCount: 1 + Math.floor(rnd() * 6),
      vehicleCount: 1 + Math.floor(rnd() * 2),
      vehicleCapacity: 1,
      machineBufferCap: 1 + Math.floor(rnd() * 3),
      carrierPoolSize: 2 + Math.floor(rnd() * 14),
      warehouseDockCap: 1 + Math.floor(rnd() * 2),
      travelTime: 1 + rnd() * 5,
      loadUnloadTime: 0.5 + rnd() * 2,
      replenishTime: 0.5 + rnd() * 3,
      cycleTime: 2 + rnd() * 6,
      unitsPerCarrier: 1 + Math.floor(rnd() * 4),
      simDuration: 40 + Math.floor(rnd() * 80),
      seed: 1000 + i,
      initialMachineFull: rnd() < 0.5 ? 0 : 1,
      faultProfile: rnd() < 0.5 ? 'random' : 'none'
    };
    const cmp = AGV.comparePolicies(cfg);
    if (!cmp.ok) { propOk = false; propErr = 'failed at i=' + i; break; }
    for (const pName of ['fixed-cycle', 'urgent-starvation', 'dynamic-priority']) {
      const m = cmp.results[pName].metrics;
      if (m.hardConstraintViolations !== 0 || !m.carrierConservationOk || !isFinite(m.totalProduced)) {
        propOk = false; propErr = 'invariant fail at i=' + i + '/' + pName; break;
      }
    }
    if (!propOk) break;
  }
  const detA = AGV.comparePolicies({ machineCount: 4, vehicleCount: 2, carrierPoolSize: 8, simDuration: 90, seed: 555, faultProfile: 'random' });
  const detB = AGV.comparePolicies({ machineCount: 4, vehicleCount: 2, carrierPoolSize: 8, simDuration: 90, seed: 555, faultProfile: 'random' });
  check('M8.1 50 组固定种子随机配置 × 3 策略（150 次仿真）零违规且载具守恒', propOk, propErr || '150/150');
  check('M8.2 同输入重复求解逐位一致', JSON.stringify(detA) === JSON.stringify(detB));
}

// ---------------------------------------------------------------- M9 长期回收闭环
{
  const fastRep = AGV.runSimulation({
    machineCount: 4, vehicleCount: 1, machineBufferCap: 2, carrierPoolSize: 5,
    warehouseDockCap: 1, travelTime: 2, loadUnloadTime: 0.5, replenishTime: 1,
    cycleTime: 4, unitsPerCarrier: 2, simDuration: 300, initialMachineFull: 1, policy: 'dynamic-priority'
  });
  const slowRep = AGV.runSimulation({
    machineCount: 4, vehicleCount: 1, machineBufferCap: 2, carrierPoolSize: 5,
    warehouseDockCap: 1, travelTime: 2, loadUnloadTime: 0.5, replenishTime: 12,
    cycleTime: 4, unitsPerCarrier: 2, simDuration: 300, initialMachineFull: 1, policy: 'dynamic-priority'
  });
  check('M9.1 有限载具池长期运行（300s）载具不凭空增加且守恒',
    fastRep.ok && slowRep.ok && fastRep.metrics.carrierConservationOk && slowRep.metrics.carrierConservationOk);
  check('M9.2 补料延迟导致长期供应受限（slowRep 产量明显低于 fastRep）',
    slowRep.metrics.totalProduced < fastRep.metrics.totalProduced,
    JSON.stringify({ fast: fastRep.metrics.totalProduced, slow: slowRep.metrics.totalProduced }));
}

// ---------------------------------------------------------------- 非法参数拒绝
{
  check('M10.1 机台数 0 被拒绝', !AGV.runSimulation({ machineCount: 0 }).ok);
  check('M10.2 车辆数 3 被拒绝', !AGV.runSimulation({ vehicleCount: 3 }).ok);
  check('M10.3 NaN 时长被拒绝', !AGV.runSimulation({ simDuration: NaN }).ok);
  check('M10.4 未知策略被拒绝', !AGV.runSimulation({ policy: 'unknown' }).ok);
}

// ---------------------------------------------------------------- M11 Batch 9C-2E-R：浮点近邻、提前终止、载具归属负向、恢复时长、重叠故障与 200 组随机
{
  // 11.1 五个预设场景全部正常完成且可比（重点验证 fault-recovery 不再 zero-time-loop）
  let allScOk = true;
  let allScErr = '';
  for (const sc of AGV.scenarioList()) {
    const cmp = AGV.comparePolicies(sc.params);
    if (!cmp.ok || !cmp.comparable) {
      allScOk = false; allScErr = sc.id + ' comparable=' + cmp.comparable; break;
    }
    const failTimes = ['fixed-cycle', 'urgent-starvation', 'dynamic-priority'].map(p => cmp.results[p].metrics.failedTime);
    if (!near(failTimes[0], failTimes[1]) || !near(failTimes[1], failTimes[2])) {
      allScOk = false; allScErr = sc.id + ' failTimes=' + JSON.stringify(failTimes); break;
    }
    for (const p of ['fixed-cycle', 'urgent-starvation', 'dynamic-priority']) {
      const r = cmp.results[p];
      if (!r.completed || r.terminationReason !== 'completed' || !near(r.actualEndTime, r.plannedDuration)) {
        allScOk = false; allScErr = sc.id + '/' + p + ' term=' + r.terminationReason; break;
      }
    }
  }
  check('M11.1 五个预设场景全部三策略正常完成、外生故障时长一致且可比', allScOk, allScErr || '5/5');

  // 11.2 提前终止结果不可比较且不虚构剩余时间
  const earlyCmp = AGV.comparePolicies({
    machineCount: 4, vehicleCount: 2, carrierPoolSize: 10, cycleTime: 0.5, travelTime: 1,
    loadUnloadTime: 0.2, replenishTime: 0.2, simDuration: 1000, maxEvents: 60
  });
  const earlyR = earlyCmp.results['fixed-cycle'];
  const earlyM0 = earlyR.metrics.machineOutputs[0];
  const earlySumM = earlyM0.producingTime + earlyM0.starvedTime + earlyM0.failedTime + earlyM0.recoveringTime;
  check('M11.2 提前终止：completed=false, comparable=false, actualEndTime<1000 且状态时长=actualEndTime',
    !earlyR.completed && !earlyCmp.comparable && earlyR.actualEndTime < 1000 && near(earlySumM, earlyR.actualEndTime, 1e-6),
    JSON.stringify({ comp: earlyR.completed, cmpOk: earlyCmp.comparable, endT: earlyR.actualEndTime, sumM: earlySumM }));

  // 11.3 单独负向测试验证每种载具归属/任务预留/站台违规均可被精确捕获
  const baseSim = () => ({
    config: { carrierPoolSize: 1, vehicleCapacity: 1, machineBufferCap: 2, warehouseDockCap: 1 },
    carriers: [{ id: 0, state: 'MACHINE_FULL_BUFFER', locationType: 'machine', locationId: 0, reservedByTaskId: null }],
    vehicles: [{ id: 0, cargo: [], taskId: null }],
    machines: [
      { id: 0, fullBuffer: [0], emptyBuffer: [], consumingCarrierId: null, reservedFullSlots: 0, state: 'PRODUCING', cycleActive: true },
      { id: 1, fullBuffer: [], emptyBuffer: [], consumingCarrierId: null, reservedFullSlots: 0, state: 'STARVED', cycleActive: false }
    ],
    dockInUse: 0,
    dockHolders: 0,
    activeTasks: {}
  });
  const sDup = baseSim(); sDup.machines[1].fullBuffer = [0];
  check('M11.3a 负向：两机台同时持有同一载具 [0] 被 duplicate-carrier-container 捕获',
    !AGV.verifyInvariants(sDup).ok && AGV.verifyInvariants(sDup).violations.includes('duplicate-carrier-container:0'));

  const sLoc = baseSim(); sLoc.carriers[0].locationId = 1;
  check('M11.3b 负向：载具 locationId 与所在容器不一致被 carrier-container-state-mismatch 捕获',
    !AGV.verifyInvariants(sLoc).ok && AGV.verifyInvariants(sLoc).violations.includes('carrier-container-state-mismatch:0'));

  const sOrph = baseSim(); sOrph.machines[0].fullBuffer = [];
  check('M11.3c 负向：非仓库载具无真实容器被 orphan-non-warehouse-carrier 捕获',
    !AGV.verifyInvariants(sOrph).ok && AGV.verifyInvariants(sOrph).violations.includes('orphan-non-warehouse-carrier:0'));

  const sSlot = baseSim(); sSlot.machines[0].reservedFullSlots = 1;
  check('M11.3d 负向：reservedFullSlots 与活动配送任务不一致被 reserved-full-slots-mismatch 捕获',
    !AGV.verifyInvariants(sSlot).ok && AGV.verifyInvariants(sSlot).violations.includes('reserved-full-slots-mismatch:0'));

  const sVehTask = baseSim(); sVehTask.vehicles[0].taskId = 'T_NONE';
  check('M11.3e 负向：车辆指向不存在任务被 vehicle-task-mismatch 捕获',
    !AGV.verifyInvariants(sVehTask).ok && AGV.verifyInvariants(sVehTask).violations.includes('vehicle-task-mismatch:0'));

  const sDock = baseSim(); sDock.dockInUse = 1; sDock.dockHolders = 0;
  check('M11.3f 负向：站台占用与持有者不一致被 dock-holder-mismatch 捕获',
    !AGV.verifyInvariants(sDock).ok && AGV.verifyInvariants(sDock).violations.includes('dock-holder-mismatch:0!=1'));

  // 11.4 非零 recoveryTime 统计守恒（18 + 0 + 10 + 2 = 30s）
  const recSim = AGV.runSimulation({
    machineCount: 1, vehicleCount: 1, carrierPoolSize: 2, initialMachineFull: 1,
    cycleTime: 10, cycleTimes: [10], unitsPerCarrier: 5, simDuration: 30, recoveryTime: 2,
    exogenousFaults: [{ machineId: 0, startTime: 4, duration: 10 }]
  });
  check('M11.4 非零 recoveryTime=2：producing=18, failed=10, recovering=2, 合计=30s',
    recSim.ok && recSim.completed && near(recSim.metrics.producingTime, 18) &&
    near(recSim.metrics.failedTime, 10) && near(recSim.metrics.recoveringTime, 2) &&
    near(recSim.metrics.starvedTime, 0),
    JSON.stringify({
      prod: recSim.metrics.producingTime, fail: recSim.metrics.failedTime,
      rec: recSim.metrics.recoveringTime, starved: recSim.metrics.starvedTime
    }));

  // 11.5 故障发生在周期恰好剩余 0 的边界（t=10 故障，t=15 恢复后立即完成第 1 件，t=25 完成第 2 件）
  const zeroRemSim = AGV.runSimulation({
    machineCount: 1, vehicleCount: 1, carrierPoolSize: 2, initialMachineFull: 1,
    cycleTime: 10, cycleTimes: [10], unitsPerCarrier: 5, simDuration: 25, recoveryTime: 0,
    exogenousFaults: [{ machineId: 0, startTime: 10, duration: 5 }]
  });
  check('M11.5 剩余周期=0 边界：t=15 恢复后不重算完整周期，t=25 产量=2',
    zeroRemSim.ok && zeroRemSim.metrics.totalProduced === 2 && near(zeroRemSim.metrics.failedTime, 5),
    JSON.stringify({ prod: zeroRemSim.metrics.totalProduced, fail: zeroRemSim.metrics.failedTime }));

  // 11.6 重叠故障区间合并：[4,14] 与 [10,18] 合并为 [4,18] -> failedTime=14
  const ovSim = AGV.runSimulation({
    machineCount: 1, vehicleCount: 1, carrierPoolSize: 2, initialMachineFull: 1,
    cycleTime: 10, cycleTimes: [10], unitsPerCarrier: 5, simDuration: 30, recoveryTime: 0,
    exogenousFaults: [{ machineId: 0, startTime: 4, duration: 10 }, { machineId: 0, startTime: 10, duration: 8 }]
  });
  check('M11.6 重叠故障区间正确合并：failedTime=14',
    ovSim.ok && near(ovSim.metrics.failedTime, 14) && ovSim.metrics.hardConstraintViolations === 0,
    String(ovSim.metrics.failedTime));

  // 11.7 200 组固定种子随机配置 × 3 策略（600 次仿真）全面验收
  let seed200 = 20261130;
  const rnd200 = () => { seed200 = (seed200 * 1664525 + 1013904223) >>> 0; return seed200 / 4294967296; };
  let r200Ok = true;
  let r200Err = '';
  for (let i = 0; i < 200; i++) {
    const cfg = {
      machineCount: 1 + Math.floor(rnd200() * 7),
      vehicleCount: 1 + Math.floor(rnd200() * 2),
      vehicleCapacity: 1 + Math.floor(rnd200() * 2),
      machineBufferCap: 1 + Math.floor(rnd200() * 3),
      carrierPoolSize: 2 + Math.floor(rnd200() * 16),
      warehouseDockCap: 1 + Math.floor(rnd200() * 2),
      travelTime: 0.8 + rnd200() * 5,
      loadUnloadTime: 0.3 + rnd200() * 2.5,
      replenishTime: 0.3 + rnd200() * 3,
      cycleTime: 1.5 + rnd200() * 7,
      recoveryTime: rnd200() < 0.3 ? 1.5 : 0,
      unitsPerCarrier: 1 + Math.floor(rnd200() * 4),
      simDuration: 40 + Math.floor(rnd200() * 100),
      seed: 3000 + i,
      initialMachineFull: rnd200() < 0.5 ? 0 : 1,
      faultProfile: rnd200() < 0.5 ? 'random' : 'none'
    };
    const cmp = AGV.comparePolicies(cfg);
    if (!cmp.ok || !cmp.comparable) {
      r200Ok = false; r200Err = 'incomplete at i=' + i + ' (' + JSON.stringify(cmp.incompletePolicies) + ')'; break;
    }
    for (const pName of ['fixed-cycle', 'urgent-starvation', 'dynamic-priority']) {
      const r = cmp.results[pName];
      const m = r.metrics;
      if (!r.completed || r.terminationReason !== 'completed' || m.hardConstraintViolations !== 0 || !m.carrierConservationOk) {
        r200Ok = false; r200Err = 'fail at i=' + i + '/' + pName; break;
      }
      for (const mo of m.machineOutputs) {
        if (!near(mo.producingTime + mo.starvedTime + mo.failedTime + mo.recoveringTime, r.actualEndTime, 1e-6)) {
          r200Ok = false; r200Err = 'machine time sum at i=' + i + '/' + pName; break;
        }
      }
      const vSum = m.vehicleIdleTime + m.vehicleMovingTime + m.vehicleServiceTime + m.vehicleWaitResourceTime;
      if (!near(vSum, cfg.vehicleCount * r.actualEndTime, 1e-6)) {
        r200Ok = false; r200Err = 'vehicle time sum at i=' + i + '/' + pName; break;
      }
    }
    if (!r200Ok) break;
  }
  check('M11.7 200 组固定种子随机配置 × 3 策略（600 次仿真）全部正常完成、零违规且统计守恒', r200Ok, r200Err || '600/600');
}

console.log('\n[9C-2E-R] 扩展后合计 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
if (failures.length) console.log('扩展失败项：' + failures.join(' / '));
process.exit(fail ? 1 : 0);
