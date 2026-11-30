/* AGV/RGV 动态调度与生产物流离散事件仿真 —— 纯计算模块（无 DOM、无 IO、确定性、可 Node require）
 *
 * 教学范围声明：
 *   本模块为简化生产物流离散事件仿真教学模型，全部使用合成参数与合成外生故障序列，
 *   不实现真实 PLC/车辆控制、不连接企业数据库、不实现物理道路防碰撞/交叉口控制，
 *   亦不代表真实生产系统的验证结果。
 *
 * 状态模型：
 *   - 载具（Carrier）互斥物理状态（任意时刻总和 === carrierPoolSize）：
 *     WAREHOUSE_FULL | WAREHOUSE_EMPTY | VEHICLE_TRANSIT |
 *     MACHINE_FULL_BUFFER | MACHINE_CONSUMING | MACHINE_EMPTY_WAIT
 *   - 机台（Machine）互斥状态（任意时刻各状态时长之和 === simDuration）：
 *     PRODUCING | STARVED | FAILED | RECOVERING
 *   - 车辆（Vehicle）互斥状态（任意时刻各车辆状态时长之和 === vehicleCount * simDuration）：
 *     IDLE | MOVING | WAITING_RESOURCE | LOADING | UNLOADING | RETURNING
 *
 * 停机进度契约：
 *   故障停机时暂停当前加工周期并记录剩余加工时间（remainingCycleTime），
 *   通过递增 cycleToken 使已入队的旧 PROD_CYCLE_COMPLETE 事件自动失效；
 *   恢复后若有可用物料则继续完成剩余加工时间，否则进入 STARVED。
 */
(function (global) {
  'use strict';

  var VERSION = 1;
  var EPS = 1e-9;

  var CARRIER_STATES = [
    'WAREHOUSE_FULL',
    'WAREHOUSE_EMPTY',
    'VEHICLE_TRANSIT',
    'MACHINE_FULL_BUFFER',
    'MACHINE_CONSUMING',
    'MACHINE_EMPTY_WAIT'
  ];

  var MACHINE_STATES = ['PRODUCING', 'STARVED', 'FAILED', 'RECOVERING'];
  var VEHICLE_STATES = ['IDLE', 'MOVING', 'WAITING_RESOURCE', 'LOADING', 'UNLOADING', 'RETURNING'];

  var EVENT_PRIORITY = {
    CARRIER_REPLENISH_DONE: 10,
    RESOURCE_RELEASE: 15,
    MACHINE_FAULT: 20,
    MACHINE_RECOVER: 30,
    MACHINE_RECOVER_DONE: 32,
    PROD_CYCLE_COMPLETE: 40,
    MATERIAL_DEPLETED: 45,
    VEHICLE_ARRIVE: 50,
    LOAD_COMPLETE: 60,
    UNLOAD_COMPLETE: 70,
    EMPTY_RETURN_COMPLETE: 75,
    VEHICLE_DEPART: 80,
    DISPATCH_TRIGGER: 90
  };

  var ERROR_TEXT = {
    'invalid-machines': '机台数量非法：必须是 1–8 的整数。',
    'invalid-vehicles': '车辆数量非法：必须是 1–2 的整数。',
    'invalid-vehicle-cap': '车辆装载容量非法：必须是 1–4 的整数。',
    'invalid-buffer-cap': '机台缓存容量非法：必须是 1–6 的整数。',
    'invalid-pool': '载具池总数非法：必须是 1–40 的整数。',
    'invalid-dock': '共享仓库站台数非法：必须是 1–2 的整数。',
    'invalid-time': '时间/速度参数非法：运输、装卸、补料、加工周期及仿真时长必须是有限正数。',
    'invalid-units': '单载具产能非法：必须是 1–20 的整数。',
    'invalid-seed': '随机种子非法：必须是有限整数。',
    'invalid-policy': '未知调度策略：仅支持 fixed-cycle、urgent-starvation、dynamic-priority。',
    'invalid-faults': '外生故障序列非法：时间与持续时长必须是有限正数。'
  };

  function err(code, detail) {
    return { ok: false, error: code, message: ERROR_TEXT[code] || code, detail: detail || null };
  }

  function isFinitePos(x) {
    return typeof x === 'number' && isFinite(x) && x > 0;
  }

  function isIntInRange(x, lo, hi) {
    return typeof x === 'number' && isFinite(x) && Math.floor(x) === x && x >= lo && x <= hi;
  }

  // 确定性 Mulberry32 PRNG
  function createRng(seed) {
    var s = (seed | 0) >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 不可变优先队列（二叉最小堆）
  function MinHeap(less) {
    this._a = [];
    this._less = less;
  }
  MinHeap.prototype.size = function () { return this._a.length; };
  MinHeap.prototype.push = function (item) {
    var a = this._a;
    a.push(item);
    var i = a.length - 1;
    while (i > 0) {
      var p = (i - 1) >> 1;
      if (!this._less(a[i], a[p])) break;
      var tmp = a[i]; a[i] = a[p]; a[p] = tmp;
      i = p;
    }
  };
  MinHeap.prototype.pop = function () {
    var a = this._a;
    if (!a.length) return null;
    var top = a[0];
    var last = a.pop();
    if (a.length) {
      a[0] = last;
      var i = 0;
      var n = a.length;
      while (true) {
        var l = 2 * i + 1;
        var r = l + 1;
        var best = i;
        if (l < n && this._less(a[l], a[best])) best = l;
        if (r < n && this._less(a[r], a[best])) best = r;
        if (best === i) break;
        var tmp = a[i]; a[i] = a[best]; a[best] = tmp;
        i = best;
      }
    }
    return top;
  };

  function validateConfig(opts) {
    var o = opts || {};
    var machineCount = o.machineCount !== undefined ? Number(o.machineCount) : 4;
    var vehicleCount = o.vehicleCount !== undefined ? Number(o.vehicleCount) : 1;
    var vehicleCapacity = o.vehicleCapacity !== undefined ? Number(o.vehicleCapacity) : 1;
    var machineBufferCap = o.machineBufferCap !== undefined ? Number(o.machineBufferCap) : 2;
    var carrierPoolSize = o.carrierPoolSize !== undefined ? Number(o.carrierPoolSize) : 10;
    var warehouseDockCap = o.warehouseDockCap !== undefined ? Number(o.warehouseDockCap) : 1;
    var travelTime = o.travelTime !== undefined ? Number(o.travelTime) : 4;
    var loadUnloadTime = o.loadUnloadTime !== undefined ? Number(o.loadUnloadTime) : 1.5;
    var replenishTime = o.replenishTime !== undefined ? Number(o.replenishTime) : 2.5;
    var cycleTime = o.cycleTime !== undefined ? Number(o.cycleTime) : 5;
    var unitsPerCarrier = o.unitsPerCarrier !== undefined ? Number(o.unitsPerCarrier) : 3;
    var simDuration = o.simDuration !== undefined ? Number(o.simDuration) : 120;
    var seed = o.seed !== undefined ? Number(o.seed) : 20261130;
    var maxEvents = o.maxEvents !== undefined ? Number(o.maxEvents) : 50000;
    var initialMachineFull = o.initialMachineFull !== undefined ? Number(o.initialMachineFull) : 1;
    var recoveryTime = o.recoveryTime !== undefined ? Number(o.recoveryTime) : 0;

    if (!isIntInRange(machineCount, 1, 8)) return err('invalid-machines');
    if (!isIntInRange(vehicleCount, 1, 2)) return err('invalid-vehicles');
    if (!isIntInRange(vehicleCapacity, 1, 4)) return err('invalid-vehicle-cap');
    if (!isIntInRange(machineBufferCap, 1, 6)) return err('invalid-buffer-cap');
    if (!isIntInRange(carrierPoolSize, 1, 40)) return err('invalid-pool');
    if (!isIntInRange(warehouseDockCap, 1, 2)) return err('invalid-dock');
    if (!isFinitePos(travelTime) || travelTime > 1000) return err('invalid-time');
    if (!isFinitePos(loadUnloadTime) || loadUnloadTime > 500) return err('invalid-time');
    if (!isFinitePos(replenishTime) || replenishTime > 500) return err('invalid-time');
    if (!isFinitePos(cycleTime) || cycleTime > 500) return err('invalid-time');
    if (!isFinitePos(simDuration) || simDuration > 100000) return err('invalid-time');
    if (typeof recoveryTime !== 'number' || !isFinite(recoveryTime) || recoveryTime < 0 || recoveryTime > 500) return err('invalid-time');
    if (!isIntInRange(unitsPerCarrier, 1, 20)) return err('invalid-units');
    if (typeof seed !== 'number' || !isFinite(seed) || Math.floor(seed) !== seed) return err('invalid-seed');
    if (!isIntInRange(maxEvents, 50, 200000)) return err('invalid-time');
    if (!isIntInRange(initialMachineFull, 0, machineBufferCap)) return err('invalid-buffer-cap');

    var cycleTimes = [];
    for (var i = 0; i < machineCount; i++) {
      var ct = (Array.isArray(o.cycleTimes) && o.cycleTimes[i] !== undefined)
        ? Number(o.cycleTimes[i])
        : cycleTime;
      if (!isFinitePos(ct) || ct > 500) return err('invalid-time');
      cycleTimes.push(ct);
    }

    var travelTimes = [];
    for (var j = 0; j < machineCount; j++) {
      var tt = (Array.isArray(o.travelTimes) && o.travelTimes[j] !== undefined)
        ? Number(o.travelTimes[j])
        : travelTime * (1 + 0.15 * j);
      if (!isFinitePos(tt) || tt > 1000) return err('invalid-time');
      travelTimes.push(tt);
    }

    var policy = o.policy || 'dynamic-priority';
    if (policy !== 'fixed-cycle' && policy !== 'urgent-starvation' && policy !== 'dynamic-priority') {
      return err('invalid-policy');
    }

    var validatedFaults = null;
    if (o.exogenousFaults !== undefined && o.exogenousFaults !== null) {
      if (!Array.isArray(o.exogenousFaults)) return err('invalid-faults');
      validatedFaults = [];
      for (var fi = 0; fi < o.exogenousFaults.length; fi++) {
        var f = o.exogenousFaults[fi];
        if (!f || !isIntInRange(Number(f.machineId), 0, machineCount - 1) ||
            typeof Number(f.startTime) !== 'number' || !isFinite(Number(f.startTime)) || Number(f.startTime) < 0 ||
            !isFinitePos(Number(f.duration))) {
          return err('invalid-faults');
        }
        validatedFaults.push({
          machineId: Number(f.machineId),
          startTime: Number(f.startTime),
          duration: Number(f.duration)
        });
      }
    }

    return {
      ok: true,
      config: {
        scenarioId: o.scenarioId || 'custom',
        policy: policy,
        machineCount: machineCount,
        vehicleCount: vehicleCount,
        vehicleCapacity: vehicleCapacity,
        machineBufferCap: machineBufferCap,
        carrierPoolSize: carrierPoolSize,
        warehouseDockCap: warehouseDockCap,
        travelTime: travelTime,
        travelTimes: travelTimes,
        loadUnloadTime: loadUnloadTime,
        replenishTime: replenishTime,
        cycleTime: cycleTime,
        cycleTimes: cycleTimes,
        recoveryTime: recoveryTime,
        unitsPerCarrier: unitsPerCarrier,
        simDuration: simDuration,
        seed: seed,
        maxEvents: maxEvents,
        initialMachineFull: initialMachineFull,
        faultProfile: o.faultProfile || 'none',
        exogenousFaults: validatedFaults
      }
    };
  }

  // 合并同一机台的重叠故障区间，确保故障时长为并集且不提前误恢复
  function mergeFaultIntervals(rawList, machineCount) {
    var byM = [];
    for (var m = 0; m < machineCount; m++) byM.push([]);
    for (var i = 0; i < rawList.length; i++) {
      var f = rawList[i];
      if (f.machineId >= 0 && f.machineId < machineCount) {
        byM[f.machineId].push({ start: f.startTime, end: f.startTime + f.duration });
      }
    }
    var merged = [];
    for (var mid = 0; mid < machineCount; mid++) {
      var arr = byM[mid];
      if (!arr.length) continue;
      arr.sort(function (a, b) { return a.start - b.start; });
      var cur = { machineId: mid, startTime: arr[0].start, endTime: arr[0].end };
      for (var j = 1; j < arr.length; j++) {
        if (arr[j].start <= cur.endTime) {
          if (arr[j].end > cur.endTime) cur.endTime = arr[j].end;
        } else {
          merged.push({ machineId: mid, startTime: cur.startTime, duration: cur.endTime - cur.startTime });
          cur = { machineId: mid, startTime: arr[j].start, endTime: arr[j].end };
        }
      }
      merged.push({ machineId: mid, startTime: cur.startTime, duration: cur.endTime - cur.startTime });
    }
    merged.sort(function (a, b) { return a.startTime - b.startTime || a.machineId - b.machineId; });
    return merged;
  }

  // 外生故障序列生成（独立于策略，确保公平对照）
  function generateExogenousFaults(cfg) {
    if (cfg.exogenousFaults) {
      return mergeFaultIntervals(cfg.exogenousFaults, cfg.machineCount);
    }
    if (cfg.faultProfile === 'none') return [];
    var rng = createRng(cfg.seed + 7919);
    var list = [];
    if (cfg.faultProfile === 'deterministic-faults') {
      // 确定性注入 2 轮代表性故障，保证教学场景明显可观测
      var m0 = 0;
      var m1 = cfg.machineCount > 2 ? 2 : cfg.machineCount - 1;
      var t0 = Math.min(cfg.simDuration * 0.22, 26);
      var d0 = Math.min(cfg.simDuration * 0.14, 16);
      list.push({ machineId: m0, startTime: t0, duration: d0 });
      if (m1 !== m0 && cfg.simDuration > 40) {
        var t1 = Math.min(cfg.simDuration * 0.55, 65);
        var d1 = Math.min(cfg.simDuration * 0.12, 14);
        list.push({ machineId: m1, startTime: t1, duration: d1 });
      }
      return list;
    }
    // 随机故障流（用于随机性质测试）
    if (cfg.faultProfile === 'random') {
      for (var m = 0; m < cfg.machineCount; m++) {
        if (rng() < 0.45) {
          var st = 5 + rng() * Math.max(5, cfg.simDuration * 0.65);
          var dur = 3 + rng() * Math.min(15, cfg.simDuration * 0.2);
          if (st < cfg.simDuration - 1) {
            list.push({ machineId: m, startTime: st, duration: dur });
          }
        }
      }
    }
    return list;
  }

  // 校验所有硬约束与载具守恒（在每次事件处理后调用）
  function verifyInvariants(sim) {
    var cfg = sim.config;
    var counts = {
      WAREHOUSE_FULL: 0,
      WAREHOUSE_EMPTY: 0,
      VEHICLE_TRANSIT: 0,
      MACHINE_FULL_BUFFER: 0,
      MACHINE_CONSUMING: 0,
      MACHINE_EMPTY_WAIT: 0
    };
    var violations = [];
    var carrierMap = {};

    for (var i = 0; i < sim.carriers.length; i++) {
      var c = sim.carriers[i];
      if (carrierMap[c.id] !== undefined) {
        violations.push('duplicate-carrier-id:' + c.id);
      } else {
        carrierMap[c.id] = c;
      }
      if (!counts.hasOwnProperty(c.state)) {
        violations.push('unknown-carrier-state:' + c.id);
      } else {
        counts[c.state]++;
      }
    }

    var totalCarriers = 0;
    for (var k = 0; k < CARRIER_STATES.length; k++) {
      if (counts[CARRIER_STATES[k]] < 0) violations.push('negative-carrier-count');
      totalCarriers += counts[CARRIER_STATES[k]];
    }
    if (totalCarriers !== cfg.carrierPoolSize) {
      violations.push('carrier-conservation:' + totalCarriers + '!=' + cfg.carrierPoolSize);
    }

    // 物理容器归属核对：每个非仓库载具必须有唯一对应的真实容器，且 state/locationType/locationId 一致
    var ownerOf = {}; // cid -> { type, id, expectedState }
    function claimContainer(cid, cType, cId, expectedState) {
      if (!carrierMap[cid]) {
        violations.push('unknown-carrier-in-container:' + cid);
        return;
      }
      if (ownerOf[cid]) {
        violations.push('duplicate-carrier-container:' + cid);
        return;
      }
      ownerOf[cid] = { type: cType, id: cId, expectedState: expectedState };
      var car = carrierMap[cid];
      if (car.state !== expectedState || car.locationType !== cType || car.locationId !== cId) {
        violations.push('carrier-container-state-mismatch:' + cid);
      }
    }

    for (var vIdx = 0; vIdx < sim.vehicles.length; vIdx++) {
      var veh = sim.vehicles[vIdx];
      if (veh.cargo.length > cfg.vehicleCapacity) {
        violations.push('vehicle-over-capacity:' + veh.id);
      }
      for (var q = 0; q < veh.cargo.length; q++) {
        claimContainer(veh.cargo[q], 'vehicle', veh.id, 'VEHICLE_TRANSIT');
      }
      // 车辆与活动任务一一对应
      if (veh.taskId !== null) {
        var vt = sim.activeTasks[veh.taskId];
        if (!vt || vt.vehicleId !== veh.id) {
          violations.push('vehicle-task-mismatch:' + veh.id);
        }
      }
    }

    var actualReservedFullSlots = [];
    for (var mIdx = 0; mIdx < sim.machines.length; mIdx++) {
      actualReservedFullSlots.push(0);
      var m = sim.machines[mIdx];
      var fullCount = m.fullBuffer.length + (m.consumingCarrierId !== null ? 1 : 0);
      if (fullCount > cfg.machineBufferCap) {
        violations.push('machine-buffer-overflow:' + m.id);
      }
      if (fullCount + m.reservedFullSlots > cfg.machineBufferCap) {
        violations.push('machine-reserved-overflow:' + m.id);
      }
      if ((m.state === 'FAILED' || m.state === 'STARVED' || m.state === 'RECOVERING') && m.cycleActive) {
        violations.push('production-during-downtime:' + m.id);
      }
      for (var fb = 0; fb < m.fullBuffer.length; fb++) {
        claimContainer(m.fullBuffer[fb], 'machine', m.id, 'MACHINE_FULL_BUFFER');
      }
      if (m.consumingCarrierId !== null) {
        claimContainer(m.consumingCarrierId, 'machine', m.id, 'MACHINE_CONSUMING');
      }
      var eBuf = m.emptyBuffer || [];
      for (var eb = 0; eb < eBuf.length; eb++) {
        claimContainer(eBuf[eb], 'machine', m.id, 'MACHINE_EMPTY_WAIT');
      }
    }

    // 所有非仓库载具必须有真实容器，仓库载具不得有非仓库归属
    for (var cIdx = 0; cIdx < sim.carriers.length; cIdx++) {
      var cc = sim.carriers[cIdx];
      var isWh = cc.state === 'WAREHOUSE_FULL' || cc.state === 'WAREHOUSE_EMPTY';
      if (isWh) {
        if (cc.locationType !== 'warehouse' || ownerOf[cc.id]) {
          violations.push('warehouse-carrier-mismatch:' + cc.id);
        }
      } else if (!ownerOf[cc.id]) {
        violations.push('orphan-non-warehouse-carrier:' + cc.id);
      }
    }

    // 任务预留与活动任务一一对应 + reservedFullSlots 一致性
    var taskIds = Object.keys(sim.activeTasks);
    for (var tIdx = 0; tIdx < taskIds.length; tIdx++) {
      var task = sim.activeTasks[taskIds[tIdx]];
      var tVeh = sim.vehicles[task.vehicleId];
      var tCar = carrierMap[task.carrierId];
      if (!tVeh || tVeh.taskId !== task.id) {
        violations.push('task-vehicle-mismatch:' + task.id);
      }
      if (!tCar || tCar.reservedByTaskId !== task.id) {
        violations.push('task-carrier-reservation-mismatch:' + task.id);
      }
      if (task.type === 'DELIVER_FULL' && task.machineId >= 0 && task.machineId < actualReservedFullSlots.length) {
        actualReservedFullSlots[task.machineId]++;
      }
    }
    for (var mr = 0; mr < sim.machines.length; mr++) {
      if (sim.machines[mr].reservedFullSlots !== actualReservedFullSlots[mr]) {
        violations.push('reserved-full-slots-mismatch:' + mr);
      }
    }
    for (var rIdx = 0; rIdx < sim.carriers.length; rIdx++) {
      var car = sim.carriers[rIdx];
      if (car.reservedByTaskId !== null) {
        var rTask = sim.activeTasks[car.reservedByTaskId];
        if (!rTask || rTask.carrierId !== car.id) {
          violations.push('dangling-carrier-reservation:' + car.id);
        }
      }
    }

    // 共享仓库站台资源持有者一致性校验
    if (sim.dockInUse < 0 || sim.dockInUse > cfg.warehouseDockCap) {
      violations.push('dock-capacity-violation:' + sim.dockInUse);
    }
    if (sim.dockHolders !== undefined && sim.dockHolders !== sim.dockInUse) {
      violations.push('dock-holder-mismatch:' + sim.dockHolders + '!=' + sim.dockInUse);
    }

    return {
      ok: violations.length === 0,
      violations: violations,
      carrierCounts: counts
    };
  }

  function runSimulation(opts) {
    var val = validateConfig(opts);
    if (!val.ok) return val;
    var cfg = val.config;

    var faults = generateExogenousFaults(cfg);
    var sim = {
      config: cfg,
      now: 0,
      nextSeq: 1,
      nextTaskId: 1,
      policy: cfg.policy,
      rrCursor: 0,
      dockInUse: 0,
      dockHolders: 0,
      dockWaitQueue: [], // { kind: 'VEHICLE_LOAD'|'VEHICLE_RETURN'|'REPLENISH', vehicleId?, carrierId, enqueuedAt }
      replenishingIds: {},
      activeTasks: {},
      completedTasks: [],
      carriers: [],
      machines: [],
      vehicles: [],
      hardConstraintViolations: 0,
      violationDetails: [],
      eventCount: 0,
      terminationReason: 'completed',
      lastDecisionNote: null,
      logs: [],
      frames: [],
      series: {
        times: [0],
        produced: [0],
        starvedTime: [0],
        emptyBacklog: [0]
      },
      machineTimeline: []
    };

    // 初始化机台
    for (var m = 0; m < cfg.machineCount; m++) {
      sim.machines.push({
        id: m,
        name: 'M' + (m + 1),
        cycleTime: cfg.cycleTimes[m],
        travelTime: cfg.travelTimes[m],
        state: 'STARVED',
        lastStateChange: 0,
        stateDurations: { PRODUCING: 0, STARVED: 0, FAILED: 0, RECOVERING: 0 },
        fullBuffer: [],
        emptyBuffer: [],
        consumingCarrierId: null,
        reservedFullSlots: 0,
        produced: 0,
        cycleActive: false,
        hasPausedCycle: false,
        cycleToken: 0,
        cycleStartTime: 0,
        remainingCycleTime: cfg.cycleTimes[m],
        starvedSince: 0,
        lastDecisionTime: 0
      });
      sim.machineTimeline.push([]);
    }

    // 初始化车辆
    for (var v = 0; v < cfg.vehicleCount; v++) {
      sim.vehicles.push({
        id: v,
        name: (cfg.vehicleCount === 1 ? 'RGV-1' : 'AGV-' + (v + 1)),
        location: 'warehouse', // 'warehouse' | machineId
        state: 'IDLE',
        lastStateChange: 0,
        stateDurations: { IDLE: 0, MOVING: 0, WAITING_RESOURCE: 0, LOADING: 0, UNLOADING: 0, RETURNING: 0 },
        cargo: [],
        taskId: null
      });
    }

    // 初始化载具池：优先分配 initialMachineFull 给各机台，其余放仓库满料
    var cidCounter = 0;
    for (var mi = 0; mi < cfg.machineCount; mi++) {
      for (var slot = 0; slot < cfg.initialMachineFull; slot++) {
        if (cidCounter >= cfg.carrierPoolSize) break;
        var cid = cidCounter++;
        sim.carriers.push({
          id: cid,
          state: 'MACHINE_FULL_BUFFER',
          locationType: 'machine',
          locationId: mi,
          loadedKind: 'full',
          remainingUnits: cfg.unitsPerCarrier,
          reservedByTaskId: null
        });
        sim.machines[mi].fullBuffer.push(cid);
      }
    }
    while (cidCounter < cfg.carrierPoolSize) {
      var wcid = cidCounter++;
      sim.carriers.push({
        id: wcid,
        state: 'WAREHOUSE_FULL',
        locationType: 'warehouse',
        locationId: 0,
        loadedKind: 'full',
        remainingUnits: cfg.unitsPerCarrier,
        reservedByTaskId: null
      });
    }

    var queue = new MinHeap(function (a, b) {
      if (a.time !== b.time) return a.time < b.time;
      if (a.priority !== b.priority) return a.priority < b.priority;
      return a.seq < b.seq;
    });

    function scheduleEvent(time, type, payload) {
      var prio = EVENT_PRIORITY[type] || 99;
      var entry = Object.freeze({
        time: time,
        priority: prio,
        seq: sim.nextSeq++,
        type: type,
        payload: payload || {}
      });
      queue.push(entry);
      return entry;
    }

    function setMachineState(machine, newState, t) {
      if (machine.state !== newState) {
        machine.stateDurations[machine.state] += (t - machine.lastStateChange);
        sim.machineTimeline[machine.id].push({
          t0: machine.lastStateChange,
          t1: t,
          state: machine.state
        });
        machine.state = newState;
        machine.lastStateChange = t;
      }
    }

    function setVehicleState(veh, newState, t) {
      if (veh.state !== newState) {
        veh.stateDurations[veh.state] += (t - veh.lastStateChange);
        veh.state = newState;
        veh.lastStateChange = t;
      }
    }

    function addLog(t, type, msg) {
      if (sim.logs.length < 400) {
        sim.logs.push({ time: Number(t.toFixed(4)), type: type, message: msg });
      }
    }

    function startMachineConsumption(machine, t) {
      if (machine.state === 'FAILED' || machine.state === 'RECOVERING') return;
      if (machine.consumingCarrierId === null && machine.fullBuffer.length > 0) {
        var nextCid = machine.fullBuffer.shift();
        var car = sim.carriers[nextCid];
        car.state = 'MACHINE_CONSUMING';
        machine.consumingCarrierId = nextCid;
        machine.remainingCycleTime = machine.cycleTime;
      }
      if (machine.consumingCarrierId !== null) {
        setMachineState(machine, 'PRODUCING', t);
        machine.cycleActive = true;
        machine.cycleToken++;
        machine.cycleStartTime = t;
        var dur;
        if (machine.hasPausedCycle) {
          dur = Math.max(0, machine.remainingCycleTime);
          machine.hasPausedCycle = false;
        } else {
          dur = machine.cycleTime;
          machine.remainingCycleTime = machine.cycleTime;
        }
        scheduleEvent(t + dur, 'PROD_CYCLE_COMPLETE', {
          machineId: machine.id,
          token: machine.cycleToken
        });
      } else {
        machine.cycleActive = false;
        setMachineState(machine, 'STARVED', t);
      }
    }

    // 启动初始机台消费
    for (var initM = 0; initM < cfg.machineCount; initM++) {
      startMachineConsumption(sim.machines[initM], 0);
    }

    // 预调度全部外生故障事件
    for (var fi = 0; fi < faults.length; fi++) {
      var f = faults[fi];
      if (f.machineId >= 0 && f.machineId < cfg.machineCount && f.startTime < cfg.simDuration) {
        scheduleEvent(f.startTime, 'MACHINE_FAULT', {
          machineId: f.machineId,
          duration: f.duration
        });
      }
    }

    // 共享仓库站台调度
    function tryAcquireDockOrQueue(req) {
      if (sim.dockInUse < cfg.warehouseDockCap) {
        sim.dockInUse++;
        sim.dockHolders++;
        return true;
      }
      sim.dockWaitQueue.push(req);
      return false;
    }

    function releaseDockAndServeNext(t) {
      if (sim.dockInUse > 0) sim.dockInUse--;
      if (sim.dockHolders > 0) sim.dockHolders--;
      while (sim.dockWaitQueue.length > 0 && sim.dockInUse < cfg.warehouseDockCap) {
        var nextReq = sim.dockWaitQueue.shift();
        if (nextReq.kind === 'VEHICLE_LOAD') {
          var vLoad = sim.vehicles[nextReq.vehicleId];
          var taskL = sim.activeTasks[vLoad.taskId];
          if (!taskL) continue;
          sim.dockInUse++;
          sim.dockHolders++;
          setVehicleState(vLoad, 'LOADING', t);
          scheduleEvent(t + cfg.loadUnloadTime, 'LOAD_COMPLETE', {
            vehicleId: vLoad.id,
            taskId: taskL.id
          });
        } else if (nextReq.kind === 'VEHICLE_RETURN') {
          var vRet = sim.vehicles[nextReq.vehicleId];
          var taskR = sim.activeTasks[vRet.taskId];
          if (!taskR) continue;
          sim.dockInUse++;
          sim.dockHolders++;
          setVehicleState(vRet, 'RETURNING', t);
          scheduleEvent(t + cfg.loadUnloadTime, 'EMPTY_RETURN_COMPLETE', {
            vehicleId: vRet.id,
            taskId: taskR.id
          });
        } else if (nextReq.kind === 'REPLENISH') {
          var car = sim.carriers[nextReq.carrierId];
          if (!car || car.state !== 'WAREHOUSE_EMPTY') continue;
          sim.dockInUse++;
          sim.dockHolders++;
          scheduleEvent(t + cfg.replenishTime, 'CARRIER_REPLENISH_DONE', {
            carrierId: car.id
          });
        }
      }
    }

    function enqueueWarehouseReplenish(carrierId, t) {
      if (sim.replenishingIds[carrierId]) return;
      sim.replenishingIds[carrierId] = true;
      if (tryAcquireDockOrQueue({ kind: 'REPLENISH', carrierId: carrierId, enqueuedAt: t })) {
        scheduleEvent(t + cfg.replenishTime, 'CARRIER_REPLENISH_DONE', { carrierId: carrierId });
      }
    }

    // 估算机台预计缺料时间 TTS
    function estimateTimeToStarvation(machine, t) {
      if (machine.state === 'STARVED') return 0;
      var remInConsuming = 0;
      if (machine.consumingCarrierId !== null) {
        var cCar = sim.carriers[machine.consumingCarrierId];
        remInConsuming = cCar ? cCar.remainingUnits : 0;
      }
      var bufUnits = machine.fullBuffer.length * cfg.unitsPerCarrier;
      var incomingUnits = machine.reservedFullSlots * cfg.unitsPerCarrier;
      var totalUnits = remInConsuming + bufUnits + incomingUnits;
      if (totalUnits <= 0) return 0;
      var curRem = machine.cycleActive
        ? Math.max(0, machine.remainingCycleTime - (t - machine.cycleStartTime))
        : (machine.state === 'FAILED' ? machine.remainingCycleTime : machine.cycleTime);
      return curRem + Math.max(0, totalUnits - 1) * machine.cycleTime;
    }

    function fullAtMachine(m) {
      return m.fullBuffer.length + (m.consumingCarrierId !== null ? 1 : 0);
    }

    function getUnreservedWarehouseFullCarrier() {
      for (var i = 0; i < sim.carriers.length; i++) {
        var c = sim.carriers[i];
        if (c.state === 'WAREHOUSE_FULL' && c.reservedByTaskId === null) return c;
      }
      return null;
    }

    function getUnreservedEmptyCarrierAtMachine(m) {
      for (var i = 0; i < m.emptyBuffer.length; i++) {
        var cid = m.emptyBuffer[i];
        var c = sim.carriers[cid];
        if (c && c.state === 'MACHINE_EMPTY_WAIT' && c.reservedByTaskId === null) return c;
      }
      return null;
    }

    function travelDist(loc, targetLoc) {
      if (loc === targetLoc) return 0;
      if (loc === 'warehouse') return cfg.travelTimes[targetLoc];
      if (targetLoc === 'warehouse') return cfg.travelTimes[loc];
      return cfg.travelTimes[loc] + cfg.travelTimes[targetLoc];
    }

    function runDispatcher(t) {
      // 逐辆空闲车辆寻找最优/下一可行任务
      for (var vIdx = 0; vIdx < sim.vehicles.length; vIdx++) {
        var veh = sim.vehicles[vIdx];
        if (veh.state !== 'IDLE' || veh.taskId !== null) continue;

        var chosen = null;

        if (sim.policy === 'fixed-cycle') {
          // 策略 A：固定循环调度（按 rrCursor 顺序找可行 DELIVER_FULL，无则找可行 RETURN_EMPTY）
          var whFull = getUnreservedWarehouseFullCarrier();
          if (whFull) {
            for (var step = 0; step < cfg.machineCount; step++) {
              var mId = (sim.rrCursor + step) % cfg.machineCount;
              var mach = sim.machines[mId];
              if (fullAtMachine(mach) + mach.reservedFullSlots < cfg.machineBufferCap) {
                chosen = {
                  type: 'DELIVER_FULL',
                  machineId: mId,
                  carrierId: whFull.id,
                  note: '固定循环顺位选中 M' + (mId + 1) + ' 补料'
                };
                sim.rrCursor = (mId + 1) % cfg.machineCount;
                break;
              }
            }
          }
          if (!chosen) {
            for (var stepR = 0; stepR < cfg.machineCount; stepR++) {
              var mIdR = (sim.rrCursor + stepR) % cfg.machineCount;
              var machR = sim.machines[mIdR];
              var empC = getUnreservedEmptyCarrierAtMachine(machR);
              if (empC) {
                chosen = {
                  type: 'RETURN_EMPTY',
                  machineId: mIdR,
                  carrierId: empC.id,
                  note: '固定循环选中 M' + (mIdR + 1) + ' 空料回收'
                };
                sim.rrCursor = (mIdR + 1) % cfg.machineCount;
                break;
              }
            }
          }
        } else if (sim.policy === 'urgent-starvation') {
          // 策略 B：最紧急缺料优先（保留空料回收作为兜底）
          var whFullB = getUnreservedWarehouseFullCarrier();
          var bestM = -1;
          var bestTTS = Infinity;
          if (whFullB) {
            for (var mb = 0; mb < cfg.machineCount; mb++) {
              var machB = sim.machines[mb];
              if (fullAtMachine(machB) + machB.reservedFullSlots >= cfg.machineBufferCap) continue;
              var tts = estimateTimeToStarvation(machB, t);
              if (tts < bestTTS - EPS || (Math.abs(tts - bestTTS) <= EPS && mb < bestM)) {
                bestTTS = tts;
                bestM = mb;
              }
            }
          }
          if (bestM !== -1) {
            chosen = {
              type: 'DELIVER_FULL',
              machineId: bestM,
              carrierId: whFullB.id,
              note: '缺料优先选中 M' + (bestM + 1) + '（预计缺料 ' + bestTTS.toFixed(2) + 's）'
            };
          } else {
            // 保留基础空料回收
            var bestEmptyM = -1;
            var bestEmptyCnt = 0;
            var bestEmptyCar = null;
            for (var me = 0; me < cfg.machineCount; me++) {
              var machE = sim.machines[me];
              var ec = getUnreservedEmptyCarrierAtMachine(machE);
              if (ec && (machE.emptyBuffer.length > bestEmptyCnt || bestEmptyM === -1)) {
                bestEmptyM = me;
                bestEmptyCnt = machE.emptyBuffer.length;
                bestEmptyCar = ec;
              }
            }
            if (bestEmptyCar) {
              chosen = {
                type: 'RETURN_EMPTY',
                machineId: bestEmptyM,
                carrierId: bestEmptyCar.id,
                note: '无可行补料，执行 M' + (bestEmptyM + 1) + ' 空料回收'
              };
            }
          }
        } else {
          // 策略 C：综合动态优先级（归一化加权评分）
          var candidates = [];
          var maxRoundTrip = 2 * Math.max.apply(null, cfg.travelTimes);
          var whFullC = getUnreservedWarehouseFullCarrier();
          var totalEmptyAtMachines = 0;
          var whFullCount = 0;
          for (var ci = 0; ci < sim.carriers.length; ci++) {
            if (sim.carriers[ci].state === 'MACHINE_EMPTY_WAIT' && sim.carriers[ci].reservedByTaskId === null) {
              totalEmptyAtMachines++;
            } else if (sim.carriers[ci].state === 'WAREHOUSE_FULL' && sim.carriers[ci].reservedByTaskId === null) {
              whFullCount++;
            }
          }
          var dockAvail = sim.dockInUse < cfg.warehouseDockCap ? 1 : 0.2;

          if (whFullC) {
            for (var mc = 0; mc < cfg.machineCount; mc++) {
              var machC = sim.machines[mc];
              if (fullAtMachine(machC) + machC.reservedFullSlots >= cfg.machineBufferCap) continue;
              var ttsC = estimateTimeToStarvation(machC, t);
              var urgency = 1 / (1 + ttsC / Math.max(0.5, machC.cycleTime));
              var trip = travelDist(veh.location, 'warehouse') + cfg.travelTimes[mc];
              var travelScore = 1 - Math.min(1, trip / Math.max(1, maxRoundTrip));
              var bufScore = 1 - (fullAtMachine(machC) / cfg.machineBufferCap);
              var waitScore = machC.state === 'STARVED'
                ? Math.min(1, (t - machC.lastStateChange) / Math.max(1, cfg.cycleTime * 2))
                : 0;
              var totalScore = 0.45 * urgency + 0.20 * travelScore + 0.15 * bufScore + 0.10 * waitScore + 0.10 * dockAvail;
              candidates.push({
                type: 'DELIVER_FULL',
                machineId: mc,
                carrierId: whFullC.id,
                total: totalScore,
                breakdown: {
                  urgency: Number(urgency.toFixed(3)),
                  travel: Number(travelScore.toFixed(3)),
                  buffer: Number(bufScore.toFixed(3)),
                  wait: Number(waitScore.toFixed(3)),
                  dock: Number(dockAvail.toFixed(3)),
                  backlog: 0,
                  total: Number(totalScore.toFixed(4))
                }
              });
            }
          }

          for (var mr = 0; mr < cfg.machineCount; mr++) {
            var machRC = sim.machines[mr];
            var empCC = getUnreservedEmptyCarrierAtMachine(machRC);
            if (!empCC) continue;
            var backlogNorm = Math.min(1, totalEmptyAtMachines / Math.max(1, cfg.carrierPoolSize));
            var starvationBonus = whFullCount === 0 ? 0.55 : 0.05;
            var tripR = travelDist(veh.location, mr) + cfg.travelTimes[mr];
            var travelScoreR = 1 - Math.min(1, tripR / Math.max(1, maxRoundTrip));
            var totalScoreR = 0.55 * Math.min(1, backlogNorm + starvationBonus) + 0.30 * travelScoreR + 0.15 * dockAvail;
            candidates.push({
              type: 'RETURN_EMPTY',
              machineId: mr,
              carrierId: empCC.id,
              total: totalScoreR,
              breakdown: {
                urgency: 0,
                travel: Number(travelScoreR.toFixed(3)),
                buffer: 0,
                wait: 0,
                dock: Number(dockAvail.toFixed(3)),
                backlog: Number(backlogNorm.toFixed(3)),
                total: Number(totalScoreR.toFixed(4))
              }
            });
          }

          candidates.sort(function (a, b) {
            if (Math.abs(b.total - a.total) > 1e-12) return b.total - a.total;
            if (a.type !== b.type) return a.type === 'DELIVER_FULL' ? -1 : 1;
            return a.machineId - b.machineId;
          });
          if (candidates.length > 0) {
            var top = candidates[0];
            chosen = {
              type: top.type,
              machineId: top.machineId,
              carrierId: top.carrierId,
              breakdown: top.breakdown,
              note: '综合评分最高 ' + top.breakdown.total + ' (' + top.type + ' M' + (top.machineId + 1) + ')'
            };
          }
        }

        if (!chosen) continue;

        // 创建任务并原子性预留资源
        var taskId = 'T' + (sim.nextTaskId++);
        var car = sim.carriers[chosen.carrierId];
        car.reservedByTaskId = taskId;
        if (chosen.type === 'DELIVER_FULL') {
          sim.machines[chosen.machineId].reservedFullSlots++;
        }
        var task = {
          id: taskId,
          type: chosen.type,
          vehicleId: veh.id,
          machineId: chosen.machineId,
          carrierId: chosen.carrierId,
          createdAt: t,
          startedAt: t,
          completedAt: null,
          phase: 'TO_PICKUP',
          breakdown: chosen.breakdown || null
        };
        sim.activeTasks[taskId] = task;
        veh.taskId = taskId;
        sim.lastDecisionNote = {
          time: Number(t.toFixed(4)),
          policy: sim.policy,
          taskId: taskId,
          type: chosen.type,
          machineId: chosen.machineId,
          vehicleId: veh.id,
          note: chosen.note,
          breakdown: chosen.breakdown || null
        };
        addLog(t, 'DISPATCH', veh.name + ' 接单 ' + chosen.type + ' -> M' + (chosen.machineId + 1) + ' (' + chosen.note + ')');

        var pickupLoc = chosen.type === 'DELIVER_FULL' ? 'warehouse' : chosen.machineId;
        scheduleEvent(t, 'VEHICLE_DEPART', {
          vehicleId: veh.id,
          taskId: taskId,
          targetLoc: pickupLoc
        });
      }
    }

    function captureFrame(t, evType, msg, counts) {
      if (sim.frames.length >= 300) return;
      sim.frames.push({
        time: Number(t.toFixed(4)),
        eventType: evType,
        message: msg || '',
        dockInUse: sim.dockInUse,
        lastDecisionNote: sim.lastDecisionNote,
        carrierCounts: Object.assign({}, counts),
        machines: sim.machines.map(function (m) {
          return {
            id: m.id, name: m.name, state: m.state, produced: m.produced,
            fullCount: m.fullBuffer.length + (m.consumingCarrierId !== null ? 1 : 0),
            emptyCount: m.emptyBuffer.length
          };
        }),
        vehicles: sim.vehicles.map(function (v) {
          return {
            id: v.id, name: v.name, state: v.state, location: v.location,
            cargoCount: v.cargo.length, taskId: v.taskId
          };
        })
      });
    }

    // 初始调度触发
    captureFrame(0, 'INIT', '仿真初始化', verifyInvariants(sim).carrierCounts);
    scheduleEvent(0, 'DISPATCH_TRIGGER', {});

    var sameTimeCount = 0;
    var lastEventTime = -1;

    while (queue.size() > 0) {
      var peek = queue._a[0];
      if (peek.time > cfg.simDuration) break;

      var ev = queue.pop();
      if (ev.time < sim.now) {
        sim.terminationReason = 'non-monotonic-time';
        break;
      }
      if (ev.time === lastEventTime) {
        sameTimeCount++;
        if (sameTimeCount > 1000) {
          sim.terminationReason = 'zero-time-loop';
          break;
        }
      } else {
        sameTimeCount = 0;
        lastEventTime = ev.time;
      }

      sim.eventCount++;
      if (sim.eventCount > cfg.maxEvents) {
        sim.terminationReason = 'event-limit';
        break;
      }

      sim.now = ev.time;
      var pl = ev.payload;

      if (ev.type === 'MACHINE_FAULT') {
        var fm = sim.machines[pl.machineId];
        if (fm.state === 'PRODUCING' && fm.cycleActive) {
          fm.remainingCycleTime = Math.max(0, fm.remainingCycleTime - (sim.now - fm.cycleStartTime));
          fm.hasPausedCycle = true;
          fm.cycleActive = false;
          fm.cycleToken++; // 使已入队的旧 PROD_CYCLE_COMPLETE 失效
        }
        setMachineState(fm, 'FAILED', sim.now);
        addLog(sim.now, 'FAULT', fm.name + ' 发生故障停机（持续 ' + pl.duration.toFixed(1) + 's）');
        if (sim.now + pl.duration <= cfg.simDuration) {
          scheduleEvent(sim.now + pl.duration, 'MACHINE_RECOVER', { machineId: fm.id });
        }
      } else if (ev.type === 'MACHINE_RECOVER') {
        var rm = sim.machines[pl.machineId];
        if (rm.state === 'FAILED') {
          addLog(sim.now, 'RECOVER', rm.name + ' 恢复生产');
          if (cfg.recoveryTime > 0) {
            setMachineState(rm, 'RECOVERING', sim.now);
            scheduleEvent(sim.now + cfg.recoveryTime, 'MACHINE_RECOVER_DONE', { machineId: rm.id });
          } else {
            setMachineState(rm, 'STARVED', sim.now);
            startMachineConsumption(rm, sim.now);
            scheduleEvent(sim.now, 'DISPATCH_TRIGGER', {});
          }
        }
      } else if (ev.type === 'MACHINE_RECOVER_DONE') {
        var rdm = sim.machines[pl.machineId];
        if (rdm.state === 'RECOVERING') {
          setMachineState(rdm, 'STARVED', sim.now);
          startMachineConsumption(rdm, sim.now);
          scheduleEvent(sim.now, 'DISPATCH_TRIGGER', {});
        }
      } else if (ev.type === 'PROD_CYCLE_COMPLETE') {
        var pm = sim.machines[pl.machineId];
        // 过期/无效 token 或停机状态下绝不计入产量
        if (pm.cycleActive && pm.cycleToken === pl.token && pm.state === 'PRODUCING') {
          pm.produced++;
          pm.remainingCycleTime = pm.cycleTime;
          var pCar = sim.carriers[pm.consumingCarrierId];
          pCar.remainingUnits--;
          if (pCar.remainingUnits <= 0) {
            pm.cycleActive = false;
            scheduleEvent(sim.now, 'MATERIAL_DEPLETED', {
              machineId: pm.id,
              carrierId: pCar.id
            });
          } else {
            pm.cycleStartTime = sim.now;
            pm.cycleToken++;
            scheduleEvent(sim.now + pm.cycleTime, 'PROD_CYCLE_COMPLETE', {
              machineId: pm.id,
              token: pm.cycleToken
            });
          }
        }
      } else if (ev.type === 'MATERIAL_DEPLETED') {
        var dm = sim.machines[pl.machineId];
        var dCar = sim.carriers[pl.carrierId];
        if (dm.consumingCarrierId === dCar.id) {
          dm.consumingCarrierId = null;
          dCar.state = 'MACHINE_EMPTY_WAIT';
          dCar.loadedKind = 'empty';
          dCar.remainingUnits = 0;
          dm.emptyBuffer.push(dCar.id);
          addLog(sim.now, 'DEPLETED', dm.name + ' 载具 #' + dCar.id + ' 耗尽等待回收');
          startMachineConsumption(dm, sim.now);
          scheduleEvent(sim.now, 'DISPATCH_TRIGGER', {});
        }
      } else if (ev.type === 'VEHICLE_DEPART') {
        var dv = sim.vehicles[pl.vehicleId];
        var dist = travelDist(dv.location, pl.targetLoc);
        setVehicleState(dv, 'MOVING', sim.now);
        scheduleEvent(sim.now + dist, 'VEHICLE_ARRIVE', {
          vehicleId: dv.id,
          taskId: pl.taskId,
          targetLoc: pl.targetLoc
        });
      } else if (ev.type === 'VEHICLE_ARRIVE') {
        var av = sim.vehicles[pl.vehicleId];
        var at = sim.activeTasks[pl.taskId];
        av.location = pl.targetLoc;
        if (at) {
          if (at.type === 'DELIVER_FULL') {
            if (at.phase === 'TO_PICKUP') {
              // 抵达仓库准备装载满料（需竞争共享仓库站台）
              if (tryAcquireDockOrQueue({ kind: 'VEHICLE_LOAD', vehicleId: av.id, enqueuedAt: sim.now })) {
                setVehicleState(av, 'LOADING', sim.now);
                scheduleEvent(sim.now + cfg.loadUnloadTime, 'LOAD_COMPLETE', {
                  vehicleId: av.id,
                  taskId: at.id
                });
              } else {
                setVehicleState(av, 'WAITING_RESOURCE', sim.now);
              }
            } else {
              // 抵达机台准备卸载满料
              setVehicleState(av, 'UNLOADING', sim.now);
              scheduleEvent(sim.now + cfg.loadUnloadTime, 'UNLOAD_COMPLETE', {
                vehicleId: av.id,
                taskId: at.id
              });
            }
          } else {
            // RETURN_EMPTY
            if (at.phase === 'TO_PICKUP') {
              // 抵达机台装载空料
              setVehicleState(av, 'LOADING', sim.now);
              scheduleEvent(sim.now + cfg.loadUnloadTime, 'LOAD_COMPLETE', {
                vehicleId: av.id,
                taskId: at.id
              });
            } else {
              // 抵达仓库卸载空料（需竞争共享仓库站台）
              if (tryAcquireDockOrQueue({ kind: 'VEHICLE_RETURN', vehicleId: av.id, enqueuedAt: sim.now })) {
                setVehicleState(av, 'RETURNING', sim.now);
                scheduleEvent(sim.now + cfg.loadUnloadTime, 'EMPTY_RETURN_COMPLETE', {
                  vehicleId: av.id,
                  taskId: at.id
                });
              } else {
                setVehicleState(av, 'WAITING_RESOURCE', sim.now);
              }
            }
          }
        }
      } else if (ev.type === 'LOAD_COMPLETE') {
        var lv = sim.vehicles[pl.vehicleId];
        var lt = sim.activeTasks[pl.taskId];
        var lCar = sim.carriers[lt.carrierId];
        if (lt.type === 'DELIVER_FULL') {
          lCar.state = 'VEHICLE_TRANSIT';
          lCar.locationType = 'vehicle';
          lCar.locationId = lv.id;
          lv.cargo.push(lCar.id);
          lt.phase = 'TO_DELIVER';
          scheduleEvent(sim.now, 'RESOURCE_RELEASE', {});
          scheduleEvent(sim.now, 'VEHICLE_DEPART', {
            vehicleId: lv.id,
            taskId: lt.id,
            targetLoc: lt.machineId
          });
        } else {
          var lMach = sim.machines[lt.machineId];
          var eIdx = lMach.emptyBuffer.indexOf(lCar.id);
          if (eIdx !== -1) lMach.emptyBuffer.splice(eIdx, 1);
          lCar.state = 'VEHICLE_TRANSIT';
          lCar.locationType = 'vehicle';
          lCar.locationId = lv.id;
          lv.cargo.push(lCar.id);
          lt.phase = 'TO_DELIVER';
          scheduleEvent(sim.now, 'VEHICLE_DEPART', {
            vehicleId: lv.id,
            taskId: lt.id,
            targetLoc: 'warehouse'
          });
        }
      } else if (ev.type === 'UNLOAD_COMPLETE') {
        var uv = sim.vehicles[pl.vehicleId];
        var ut = sim.activeTasks[pl.taskId];
        var uCar = sim.carriers[ut.carrierId];
        var uMach = sim.machines[ut.machineId];
        var cIdx = uv.cargo.indexOf(uCar.id);
        if (cIdx !== -1) uv.cargo.splice(cIdx, 1);
        uMach.reservedFullSlots = Math.max(0, uMach.reservedFullSlots - 1);
        uCar.reservedByTaskId = null;
        uCar.state = 'MACHINE_FULL_BUFFER';
        uCar.locationType = 'machine';
        uCar.locationId = uMach.id;
        uMach.fullBuffer.push(uCar.id);

        ut.completedAt = sim.now;
        sim.completedTasks.push(ut);
        delete sim.activeTasks[ut.id];
        uv.taskId = null;
        setVehicleState(uv, 'IDLE', sim.now);
        addLog(sim.now, 'DELIVERED', uv.name + ' 完成向 ' + uMach.name + ' 配送载具 #' + uCar.id);

        if (uMach.state === 'STARVED') {
          startMachineConsumption(uMach, sim.now);
        }
        scheduleEvent(sim.now, 'DISPATCH_TRIGGER', {});
      } else if (ev.type === 'EMPTY_RETURN_COMPLETE') {
        var rv = sim.vehicles[pl.vehicleId];
        var rt = sim.activeTasks[pl.taskId];
        var rCar = sim.carriers[rt.carrierId];
        var rcIdx = rv.cargo.indexOf(rCar.id);
        if (rcIdx !== -1) rv.cargo.splice(rcIdx, 1);
        rCar.reservedByTaskId = null;
        rCar.state = 'WAREHOUSE_EMPTY';
        rCar.locationType = 'warehouse';
        rCar.locationId = 0;

        rt.completedAt = sim.now;
        sim.completedTasks.push(rt);
        delete sim.activeTasks[rt.id];
        rv.taskId = null;
        setVehicleState(rv, 'IDLE', sim.now);
        addLog(sim.now, 'RETURNED', rv.name + ' 完成空载具 #' + rCar.id + ' 回收至仓库');

        scheduleEvent(sim.now, 'RESOURCE_RELEASE', {});
        enqueueWarehouseReplenish(rCar.id, sim.now);
        scheduleEvent(sim.now, 'DISPATCH_TRIGGER', {});
      } else if (ev.type === 'CARRIER_REPLENISH_DONE') {
        var repCar = sim.carriers[pl.carrierId];
        delete sim.replenishingIds[repCar.id];
        if (repCar.state === 'WAREHOUSE_EMPTY') {
          repCar.state = 'WAREHOUSE_FULL';
          repCar.loadedKind = 'full';
          repCar.remainingUnits = cfg.unitsPerCarrier;
          addLog(sim.now, 'REPLENISH', '仓库完成载具 #' + repCar.id + ' 补料');
        }
        scheduleEvent(sim.now, 'RESOURCE_RELEASE', {});
        scheduleEvent(sim.now, 'DISPATCH_TRIGGER', {});
      } else if (ev.type === 'RESOURCE_RELEASE') {
        releaseDockAndServeNext(sim.now);
      } else if (ev.type === 'DISPATCH_TRIGGER') {
        // 精确同刻判断：若队列同一精确时刻仍有更多状态变更事件等待处理，先让出，等状态变更完再调度
        var nextEv = queue.size() > 0 ? queue._a[0] : null;
        if (nextEv && nextEv.time === sim.now && nextEv.type !== 'DISPATCH_TRIGGER') {
          scheduleEvent(sim.now, 'DISPATCH_TRIGGER', {});
        } else {
          // 跳过同刻冗余连续 DISPATCH_TRIGGER
          while (queue.size() > 0 && queue._a[0].time === sim.now && queue._a[0].type === 'DISPATCH_TRIGGER') {
            queue.pop();
          }
          runDispatcher(sim.now);
        }
      }

      // 每次事件后校验全部硬约束与载具守恒
      var inv = verifyInvariants(sim);
      if (!inv.ok) {
        sim.hardConstraintViolations += inv.violations.length;
        for (var vi = 0; vi < inv.violations.length; vi++) {
          if (sim.violationDetails.length < 20) sim.violationDetails.push(inv.violations[vi]);
        }
      }

      // 采样时间序列（上限 400 点）与回放帧（上限 300 帧）
      if (ev.type === 'DISPATCH_TRIGGER' || ev.type === 'MACHINE_FAULT' || ev.type === 'MACHINE_RECOVER' ||
          ev.type === 'UNLOAD_COMPLETE' || ev.type === 'EMPTY_RETURN_COMPLETE' || ev.type === 'CARRIER_REPLENISH_DONE' ||
          ev.type === 'MATERIAL_DEPLETED') {
        captureFrame(sim.now, ev.type, sim.logs.length ? sim.logs[sim.logs.length - 1].message : ev.type, inv.carrierCounts);
      }
      if (sim.series.times.length < 400 &&
          (sim.now - sim.series.times[sim.series.times.length - 1] >= cfg.simDuration / 150 ||
           ev.type === 'PROD_CYCLE_COMPLETE' || ev.type === 'MATERIAL_DEPLETED')) {
        var totP = 0, totS = 0, totE = 0;
        for (var sm = 0; sm < sim.machines.length; sm++) {
          var mm = sim.machines[sm];
          totP += mm.produced;
          totS += mm.stateDurations.STARVED + (mm.state === 'STARVED' ? (sim.now - mm.lastStateChange) : 0);
          totE += mm.emptyBuffer.length;
        }
        sim.series.times.push(sim.now);
        sim.series.produced.push(totP);
        sim.series.starvedTime.push(totS);
        sim.series.emptyBacklog.push(totE);
      }
    }

    // 截断至实际仿真截止时间（若提前终止，仅计算实际已执行时间 sim.now，不虚构剩余时间）
    var isCompleted = sim.terminationReason === 'completed';
    var T = isCompleted ? cfg.simDuration : sim.now;
    var totalProduced = 0;
    var totalStarvedTime = 0;
    var totalFailedTime = 0;
    var totalRecoveringTime = 0;
    var totalProducingTime = 0;
    var machineOutputs = [];
    var endEmptyBacklog = 0;

    for (var fmIdx = 0; fmIdx < sim.machines.length; fmIdx++) {
      var mEnd = sim.machines[fmIdx];
      mEnd.stateDurations[mEnd.state] += Math.max(0, T - mEnd.lastStateChange);
      sim.machineTimeline[fmIdx].push({
        t0: mEnd.lastStateChange,
        t1: T,
        state: mEnd.state
      });
      totalProduced += mEnd.produced;
      totalProducingTime += mEnd.stateDurations.PRODUCING;
      totalStarvedTime += mEnd.stateDurations.STARVED;
      totalFailedTime += mEnd.stateDurations.FAILED;
      totalRecoveringTime += mEnd.stateDurations.RECOVERING;
      endEmptyBacklog += mEnd.emptyBuffer.length;
      machineOutputs.push({
        id: mEnd.id,
        name: mEnd.name,
        produced: mEnd.produced,
        producingTime: mEnd.stateDurations.PRODUCING,
        starvedTime: mEnd.stateDurations.STARVED,
        failedTime: mEnd.stateDurations.FAILED,
        recoveringTime: mEnd.stateDurations.RECOVERING,
        fullBufferCount: mEnd.fullBuffer.length,
        emptyBufferCount: mEnd.emptyBuffer.length,
        stateAtEnd: mEnd.state
      });
    }

    var totalMovingTime = 0;
    var totalServiceTime = 0;
    var totalWaitResTime = 0;
    var totalIdleTime = 0;
    for (var fvIdx = 0; fvIdx < sim.vehicles.length; fvIdx++) {
      var vEnd = sim.vehicles[fvIdx];
      vEnd.stateDurations[vEnd.state] += Math.max(0, T - vEnd.lastStateChange);
      totalIdleTime += vEnd.stateDurations.IDLE;
      totalMovingTime += vEnd.stateDurations.MOVING;
      totalServiceTime += vEnd.stateDurations.LOADING + vEnd.stateDurations.UNLOADING + vEnd.stateDurations.RETURNING;
      totalWaitResTime += vEnd.stateDurations.WAITING_RESOURCE;
    }

    var vehicleDenom = cfg.vehicleCount * T;
    var busyTime = vehicleDenom - totalIdleTime;
    var effectiveServiceTime = totalMovingTime + totalServiceTime;
    var vehicleBusyRate = vehicleDenom > 0 ? busyTime / vehicleDenom : 0;
    var vehicleEffectiveRate = vehicleDenom > 0 ? effectiveServiceTime / vehicleDenom : 0;

    var completedTaskCount = sim.completedTasks.length;
    var emptyReturnCount = 0;
    var completedTaskDurationSum = 0;
    for (var ctIdx = 0; ctIdx < completedTaskCount; ctIdx++) {
      var tsk = sim.completedTasks[ctIdx];
      if (tsk.type === 'RETURN_EMPTY') emptyReturnCount++;
      completedTaskDurationSum += (tsk.completedAt - tsk.createdAt);
    }

    var pendingTaskIds = Object.keys(sim.activeTasks);
    var pendingWaitDebt = 0;
    for (var ptIdx = 0; ptIdx < pendingTaskIds.length; ptIdx++) {
      var pt = sim.activeTasks[pendingTaskIds[ptIdx]];
      pendingWaitDebt += Math.max(0, T - pt.createdAt);
    }

    var finalInv = verifyInvariants(sim);
    if (!finalInv.ok) {
      sim.hardConstraintViolations += finalInv.violations.length;
    }

    // 补充截止点样本
    if (sim.series.times[sim.series.times.length - 1] < T) {
      sim.series.times.push(T);
      sim.series.produced.push(totalProduced);
      sim.series.starvedTime.push(totalStarvedTime);
      sim.series.emptyBacklog.push(endEmptyBacklog);
    }

    return {
      ok: true,
      completed: isCompleted,
      actualEndTime: T,
      plannedDuration: cfg.simDuration,
      config: cfg,
      policy: cfg.policy,
      terminationReason: sim.terminationReason,
      eventCount: sim.eventCount,
      metrics: {
        totalProduced: totalProduced,
        producingTime: totalProducingTime,
        starvedTime: totalStarvedTime,
        failedTime: totalFailedTime,
        recoveringTime: totalRecoveringTime,
        machineOutputs: machineOutputs,
        vehicleMovingTime: totalMovingTime,
        vehicleServiceTime: totalServiceTime,
        vehicleWaitResourceTime: totalWaitResTime,
        vehicleIdleTime: totalIdleTime,
        vehicleBusyRate: vehicleBusyRate,
        vehicleEffectiveRate: vehicleEffectiveRate,
        completedTasks: completedTaskCount,
        completedTaskAvgTime: completedTaskCount > 0 ? completedTaskDurationSum / completedTaskCount : 0,
        pendingTasks: pendingTaskIds.length,
        pendingWaitDebt: pendingWaitDebt,
        emptyReturnedCount: emptyReturnCount,
        endEmptyBacklog: endEmptyBacklog,
        hardConstraintViolations: sim.hardConstraintViolations,
        carrierConservationOk: finalInv.ok && Object.keys(finalInv.carrierCounts).reduce(function (s, k) {
          return s + finalInv.carrierCounts[k];
        }, 0) === cfg.carrierPoolSize,
        carrierCounts: finalInv.carrierCounts
      },
      snapshot: {
        machines: sim.machines.map(function (m) {
          return {
            id: m.id, name: m.name, state: m.state, produced: m.produced,
            fullCount: m.fullBuffer.length + (m.consumingCarrierId !== null ? 1 : 0),
            emptyCount: m.emptyBuffer.length,
            reservedFullSlots: m.reservedFullSlots
          };
        }),
        vehicles: sim.vehicles.map(function (v) {
          return {
            id: v.id, name: v.name, state: v.state, location: v.location,
            cargoCount: v.cargo.length, taskId: v.taskId
          };
        }),
        carrierCounts: finalInv.carrierCounts,
        dockInUse: sim.dockInUse
      },
      lastDecisionNote: sim.lastDecisionNote,
      frames: sim.frames,
      series: sim.series,
      machineTimeline: sim.machineTimeline,
      logs: sim.logs,
      exogenousFaults: faults
    };
  }

  function comparePolicies(opts) {
    var baseVal = validateConfig(opts);
    if (!baseVal.ok) return baseVal;
    var cfg = baseVal.config;
    // 提前生成同一外生故障流，确保三种策略绝对公平对照
    var sharedFaults = generateExogenousFaults(cfg);
    var policies = ['fixed-cycle', 'urgent-starvation', 'dynamic-priority'];
    var results = {};
    var allCompleted = true;
    var incompletePolicies = [];
    for (var i = 0; i < policies.length; i++) {
      var pOpts = Object.assign({}, opts || {}, {
        policy: policies[i],
        exogenousFaults: sharedFaults
      });
      var r = runSimulation(pOpts);
      if (!r.ok) return r;
      if (!r.completed) {
        allCompleted = false;
        incompletePolicies.push(policies[i]);
      }
      results[policies[i]] = r;
    }
    return {
      ok: true,
      comparable: allCompleted,
      incompletePolicies: incompletePolicies,
      scenarioId: cfg.scenarioId,
      config: cfg,
      exogenousFaults: sharedFaults,
      results: results
    };
  }

  function scenarioList() {
    return [
      {
        id: 'balanced',
        name: '场景 A：正常均衡生产',
        note: '4 台机台节拍接近、2 台 AGV 与 14 个载具充足；用于验证动态策略在资源充裕时无虚构优势。',
        params: {
          scenarioId: 'balanced',
          machineCount: 4, vehicleCount: 2, vehicleCapacity: 1, machineBufferCap: 2,
          carrierPoolSize: 14, warehouseDockCap: 2, travelTime: 1.5, loadUnloadTime: 0.8,
          replenishTime: 1.5, cycleTime: 8, cycleTimes: [8, 8, 8, 8],
          unitsPerCarrier: 3, simDuration: 120, seed: 101, initialMachineFull: 2, faultProfile: 'none'
        }
      },
      {
        id: 'unbalanced',
        name: '场景 B：非均衡生产（缺料紧迫度差异）',
        note: '5 台机台消耗速度差异显著（cycleTime 3~14s），1 台 RGV 服务；观察缺料优先与动态策略优势。',
        params: {
          scenarioId: 'unbalanced',
          machineCount: 5, vehicleCount: 1, vehicleCapacity: 1, machineBufferCap: 2,
          carrierPoolSize: 14, warehouseDockCap: 1, travelTime: 3.5, loadUnloadTime: 1.2,
          replenishTime: 2, cycleTime: 6, cycleTimes: [3, 4, 6, 10, 14],
          unitsPerCarrier: 3, simDuration: 150, seed: 202, initialMachineFull: 1, faultProfile: 'none'
        }
      },
      {
        id: 'fault-recovery',
        name: '场景 C：确定性故障与恢复',
        note: 'M1 与 M3 发生确定性故障停机与恢复，停机期间不产且不浪费剩余周期，任务向正常机台倾斜。',
        params: {
          scenarioId: 'fault-recovery',
          machineCount: 5, vehicleCount: 2, vehicleCapacity: 1, machineBufferCap: 2,
          carrierPoolSize: 14, warehouseDockCap: 2, travelTime: 3.5, loadUnloadTime: 1.2,
          replenishTime: 2, cycleTime: 5, cycleTimes: [4, 5, 5, 6, 7],
          unitsPerCarrier: 3, simDuration: 140, seed: 303, initialMachineFull: 1, faultProfile: 'deterministic-faults'
        }
      },
      {
        id: 'dock-congestion',
        name: '场景 D：共享仓库资源拥堵',
        note: '6 台机台与 2 台 AGV 竞争单仓库站台（warehouseDockCap=1），高装卸与补料耗时引发资源等待。',
        params: {
          scenarioId: 'dock-congestion',
          machineCount: 6, vehicleCount: 2, vehicleCapacity: 1, machineBufferCap: 2,
          carrierPoolSize: 14, warehouseDockCap: 1, travelTime: 3, loadUnloadTime: 3.5,
          replenishTime: 4, cycleTime: 5, cycleTimes: [4, 5, 5, 6, 6, 7],
          unitsPerCarrier: 2, simDuration: 140, seed: 404, initialMachineFull: 1, faultProfile: 'none'
        }
      },
      {
        id: 'limited-pool',
        name: '场景 E：有限载具池与长期回收闭环',
        note: '总载具仅 6 个服务 4 台机台，观察空料回收闭环与长期供应受限下的积压表现。',
        params: {
          scenarioId: 'limited-pool',
          machineCount: 4, vehicleCount: 1, vehicleCapacity: 1, machineBufferCap: 2,
          carrierPoolSize: 6, warehouseDockCap: 1, travelTime: 4, loadUnloadTime: 1.5,
          replenishTime: 3, cycleTime: 4, cycleTimes: [4, 4.5, 5, 6],
          unitsPerCarrier: 2, simDuration: 200, seed: 505, initialMachineFull: 1, faultProfile: 'none'
        }
      }
    ];
  }

  var api = {
    VERSION: VERSION,
    CARRIER_STATES: CARRIER_STATES,
    MACHINE_STATES: MACHINE_STATES,
    VEHICLE_STATES: VEHICLE_STATES,
    EVENT_PRIORITY: EVENT_PRIORITY,
    ERROR_TEXT: ERROR_TEXT,
    validateConfig: validateConfig,
    generateExogenousFaults: generateExogenousFaults,
    verifyInvariants: verifyInvariants,
    runSimulation: runSimulation,
    comparePolicies: comparePolicies,
    scenarioList: scenarioList
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.AgvScheduling = api;
})(typeof window !== 'undefined' ? window : globalThis);
