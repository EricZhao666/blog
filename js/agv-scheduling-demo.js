/* AGV/RGV 动态调度与生产物流仿真 —— 交互 UI（纯 SVG，无第三方图形库）
 *
 * 设计要点：
 *   1. 仿真计算与 UI 回放完全解耦：点击"重新仿真"或切换场景时一次性算完三策略对照结果与回放帧；
 *      播放/单步/时间游标/倍速仅遍历已生成的回放帧，绝不修改仿真指标。
 *   2. 参数非法时清除当前结果并禁用回放控件；参数编辑未应用时明确提示旧结果对应旧参数。
 *   3. 明确区分"任务级资源互斥预留"与"物理车辆防碰撞/交叉口控制"（本实验室仅实现前者）。
 *   4. 路由离开时调用 unmount() 幂等清理定时器和全局引用。
 */
(function (global) {
  'use strict';

  var _current = null;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmt(v, digits) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    var d = digits === undefined ? 2 : digits;
    return Number(v).toFixed(d);
  }

  function fmtPct(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (Number(v) * 100).toFixed(1) + '%';
  }

  function stateLabel(st) {
    if (st === 'PRODUCING') return '正常生产';
    if (st === 'STARVED') return '缺料停机';
    if (st === 'FAILED') return '故障停机';
    if (st === 'RECOVERING') return '恢复生产';
    return st;
  }

  function vehicleStateLabel(st) {
    if (st === 'IDLE') return '空闲';
    if (st === 'MOVING') return '行驶中';
    if (st === 'WAITING_RESOURCE') return '等待站台';
    if (st === 'LOADING') return '装载中';
    if (st === 'UNLOADING') return '卸载中';
    if (st === 'RETURNING') return '空料回收';
    return st;
  }

  function renderPage() {
    var AGV = global.AgvScheduling;
    var scenes = AGV.scenarioList();
    return '<div id="agvDemoRoot">' +
      '<p class="spc-mode-line"><strong id="agvModeLabel">AGV/RGV 动态调度与生产物流仿真实验室</strong>' +
      '<span class="spc-mode-hint">（合成教学仿真：对比固定循环、缺料优先与综合动态优先级；仅做任务级资源互斥，不含物理道路防碰撞与真实工厂数据）</span></p>' +
      '<p class="spc-error" id="agvError" aria-live="polite"></p>' +
      '<p class="spc-hint" id="agvStaleNotice" aria-live="polite" hidden></p>' +
      '<div class="spc-layout">' +
      '<div class="spc-main">' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">车间物流示意与实时回放（不参与仿真计算）</h2>' +
      '<div class="agv-layout-wrap"><svg id="agvLayoutSvg" class="agv-svg" viewBox="0 0 680 230" role="img" aria-label="仓库、运输车与机台物流状态示意图"></svg></div>' +
      '<div class="mp-playback-bar">' +
      '<button type="button" class="spc-btn spc-btn-primary" id="agvPlay">播放</button>' +
      '<button type="button" class="spc-btn" id="agvStep">单步事件</button>' +
      '<button type="button" class="spc-btn" id="agvResetPlay">重置回放</button>' +
      '<label class="agv-speed-wrap" for="agvSpeed"><span>速度</span>' +
      '<select id="agvSpeed" class="spc-select agv-speed-select" aria-label="播放速度">' +
      '<option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option>' +
      '</select></label>' +
      '<label class="mp-slider-wrap" for="agvTimeSlider"><span>时刻 t</span>' +
      '<input type="range" id="agvTimeSlider" min="0" max="100" value="0" aria-label="仿真回放时间游标"></label>' +
      '<span class="mp-time-readout" id="agvTimeReadout">t = 0.0 s</span>' +
      '</div>' +
      '<dl class="spc-stats" id="agvFrameStats"></dl>' +
      '<div class="agv-decision-box" id="agvDecisionBox"></div>' +
      '</section>' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">三策略公平对照结果（同外生故障流、同初始库存、同随机种子）</h2>' +
      '<div class="mp-table-wrap"><table class="spc-table mp-table">' +
      '<caption class="spc-visually-hidden">固定循环、缺料优先与动态优先级指标对比</caption>' +
      '<thead><tr><th scope="col">指标（单位）</th><th scope="col">固定循环</th><th scope="col">最紧急缺料</th><th scope="col">综合动态优先级</th></tr></thead>' +
      '<tbody id="agvCompareBody"></tbody>' +
      '</table></div>' +
      '<p class="spc-chart-note" id="agvCompareNote"></p>' +
      '</section>' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">累计曲线与各机台状态时间线</h2>' +
      '<div class="agv-charts-grid">' +
      '<div class="mp-chart-box"><div class="mp-chart-label">累计产量（件）</div><svg id="agvChartProd" class="mp-svg" viewBox="0 0 360 130" role="img" aria-label="累计产量曲线"></svg></div>' +
      '<div class="mp-chart-box"><div class="mp-chart-label">累计缺料停机（s）</div><svg id="agvChartStarved" class="mp-svg" viewBox="0 0 360 130" role="img" aria-label="累计缺料停机曲线"></svg></div>' +
      '<div class="mp-chart-box"><div class="mp-chart-label">机台空料积压（个）</div><svg id="agvChartEmpty" class="mp-svg" viewBox="0 0 360 130" role="img" aria-label="机台空料积压曲线"></svg></div>' +
      '</div>' +
      '<div class="agv-timeline-wrap"><svg id="agvTimelineSvg" class="agv-svg" viewBox="0 0 680 180" role="img" aria-label="各机台生产、缺料与故障状态时间线"></svg></div>' +
      '</section>' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">最近事件日志（当前策略）</h2>' +
      '<ul class="agv-log-list" id="agvEventLog"></ul>' +
      '</section>' +

      '</div>' +
      '<aside class="spc-side">' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">教学场景与策略</h2>' +
      '<label class="spc-field-label" for="agvScene">预设场景</label>' +
      '<select id="agvScene" class="spc-select">' +
      scenes.map(function (sc) {
        return '<option value="' + esc(sc.id) + '">' + esc(sc.name) + '</option>';
      }).join('') +
      '</select>' +
      '<p class="spc-hint" id="agvSceneNote"></p>' +
      '<label class="spc-field-label" for="agvPolicy">当前查看策略</label>' +
      '<select id="agvPolicy" class="spc-select">' +
      '<option value="fixed-cycle">策略 A：固定循环调度</option>' +
      '<option value="urgent-starvation">策略 B：最紧急缺料优先</option>' +
      '<option value="dynamic-priority" selected>策略 C：综合动态优先级</option>' +
      '</select>' +
      '</section>' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">物流系统参数</h2>' +
      '<div class="mp-form-grid">' +
      '<label class="spc-field-label" for="agvMachines">机台数量 (1–8)</label>' +
      '<input id="agvMachines" class="spc-input" type="number" step="1" value="4">' +
      '<label class="spc-field-label" for="agvVehicles">车辆数量 (1–2)</label>' +
      '<input id="agvVehicles" class="spc-input" type="number" step="1" value="2">' +
      '<label class="spc-field-label" for="agvTravel">基础运输时间 (s)</label>' +
      '<input id="agvTravel" class="spc-input" type="number" step="any" value="1.5">' +
      '<label class="spc-field-label" for="agvLoad">装卸服务时间 (s)</label>' +
      '<input id="agvLoad" class="spc-input" type="number" step="any" value="0.8">' +
      '<label class="spc-field-label" for="agvCycle">基准加工周期 (s)</label>' +
      '<input id="agvCycle" class="spc-input" type="number" step="any" value="8">' +
      '<label class="spc-field-label" for="agvPool">载具池总数 (1–40)</label>' +
      '<input id="agvPool" class="spc-input" type="number" step="1" value="14">' +
      '<label class="spc-field-label" for="agvBuffer">机台缓存容量 (1–6)</label>' +
      '<input id="agvBuffer" class="spc-input" type="number" step="1" value="2">' +
      '<label class="spc-field-label" for="agvDuration">仿真时长 (s)</label>' +
      '<input id="agvDuration" class="spc-input" type="number" step="any" value="120">' +
      '<label class="spc-field-label" for="agvSeed">随机种子</label>' +
      '<input id="agvSeed" class="spc-input" type="number" step="1" value="101">' +
      '</div>' +
      '<div class="mp-btn-row">' +
      '<button type="button" class="spc-btn spc-btn-primary" id="agvApply">重新仿真</button>' +
      '<button type="button" class="spc-btn" id="agvReset">恢复场景</button>' +
      '</div>' +
      '</section>' +

      '</aside>' +
      '</div>' +
      '</div>';
  }

  function mount(root) {
    unmount();
    if (!root) return;
    var AGV = global.AgvScheduling;
    if (!AGV) return;

    var state = {
      root: root,
      sceneId: 'balanced',
      policy: 'dynamic-priority',
      params: null,
      comparison: null,
      simCount: 0,
      frameIdx: 0,
      playing: false,
      speed: 1,
      timerId: 0,
      invalid: false,
      dirty: false,
      destroyed: false,
      lastError: ''
    };

    function $(id) { return root.querySelector('#' + id); }

    function setError(msg) {
      state.lastError = msg || '';
      var el = $('agvError');
      if (el) el.textContent = state.lastError;
    }

    function setDirty(flag) {
      state.dirty = !!flag;
      var el = $('agvStaleNotice');
      if (el) {
        el.hidden = !state.dirty || state.invalid;
        el.textContent = state.dirty && !state.invalid
          ? '参数已修改但尚未重新仿真，当前显示结果对应旧参数（点击“重新仿真”更新）。'
          : '';
      }
    }

    function setControlsEnabled(enabled) {
      ['agvPlay', 'agvStep', 'agvResetPlay', 'agvTimeSlider', 'agvSpeed'].forEach(function (id) {
        var el = $(id);
        if (el) el.disabled = !enabled;
      });
    }

    function stopPlay() {
      state.playing = false;
      if (state.timerId) {
        global.clearInterval(state.timerId);
        state.timerId = 0;
      }
      var btn = $('agvPlay');
      if (btn) btn.textContent = '播放';
    }

    function syncInputs(p) {
      $('agvMachines').value = String(p.machineCount);
      $('agvVehicles').value = String(p.vehicleCount);
      $('agvTravel').value = String(p.travelTime);
      $('agvLoad').value = String(p.loadUnloadTime);
      $('agvCycle').value = String(p.cycleTime);
      $('agvPool').value = String(p.carrierPoolSize);
      $('agvBuffer').value = String(p.machineBufferCap);
      $('agvDuration').value = String(p.simDuration);
      $('agvSeed').value = String(p.seed);
    }

    function readInputs() {
      var ids = ['agvMachines', 'agvVehicles', 'agvTravel', 'agvLoad', 'agvCycle', 'agvPool', 'agvBuffer', 'agvDuration', 'agvSeed'];
      for (var i = 0; i < ids.length; i++) {
        if ($(ids[i]).value.trim() === '') return { ok: false, message: '请填写完整的数值参数，不能为空。' };
      }
      var base = state.params ? Object.assign({}, state.params) : {};
      delete base.cycleTimes;
      delete base.travelTimes;
      base.machineCount = Number($('agvMachines').value);
      base.vehicleCount = Number($('agvVehicles').value);
      base.travelTime = Number($('agvTravel').value);
      base.loadUnloadTime = Number($('agvLoad').value);
      base.cycleTime = Number($('agvCycle').value);
      base.carrierPoolSize = Number($('agvPool').value);
      base.machineBufferCap = Number($('agvBuffer').value);
      base.simDuration = Number($('agvDuration').value);
      base.seed = Number($('agvSeed').value);
      if (base.initialMachineFull > base.machineBufferCap) {
        base.initialMachineFull = base.machineBufferCap;
      }
      return { ok: true, params: base };
    }

    function activeRun() {
      if (!state.comparison || !state.comparison.ok) return null;
      return state.comparison.results[state.policy] || null;
    }

    function renderFrame() {
      var run = activeRun();
      if (!run || state.invalid) return;
      var frames = run.frames || [];
      if (!frames.length) return;
      var idx = Math.max(0, Math.min(frames.length - 1, state.frameIdx));
      state.frameIdx = idx;
      var fr = frames[idx];

      var slider = $('agvTimeSlider');
      if (slider) {
        slider.max = String(Math.max(0, frames.length - 1));
        slider.value = String(idx);
      }
      var readout = $('agvTimeReadout');
      if (readout) {
        readout.textContent = 't = ' + fmt(fr.time, 1) + ' s / ' + fmt(run.config.simDuration, 1) + ' s（帧 ' + (idx + 1) + '/' + frames.length + '）';
      }

      // 绘制车间布局 SVG
      var svg = $('agvLayoutSvg');
      if (svg) {
        var W = 680, H = 230;
        var html = '';
        // 仓库区
        var whFull = fr.carrierCounts.WAREHOUSE_FULL || 0;
        var whEmpty = fr.carrierCounts.WAREHOUSE_EMPTY || 0;
        html += '<rect x="16" y="24" width="128" height="178" rx="8" class="agv-wh-box"/>';
        html += '<text x="80" y="48" class="agv-node-title">物料仓库</text>';
        html += '<text x="80" y="72" class="agv-node-sub">站台占用: ' + fr.dockInUse + '/' + run.config.warehouseDockCap + '</text>';
        html += '<text x="80" y="96" class="agv-node-sub">满料载具: ' + whFull + '</text>';
        html += '<text x="80" y="116" class="agv-node-sub">空料待补: ' + whEmpty + '</text>';
        html += '<text x="80" y="142" class="agv-node-sub">在途载具: ' + (fr.carrierCounts.VEHICLE_TRANSIT || 0) + '</text>';

        // 导轨线
        html += '<line x1="144" y1="114" x2="660" y2="114" class="agv-track"/>';

        // 机台区
        var mList = fr.machines || [];
        var mCount = mList.length;
        var areaW = 500;
        var slotW = areaW / Math.max(1, mCount);
        var boxW = Math.min(82, slotW - 10);
        for (var i = 0; i < mCount; i++) {
          var m = mList[i];
          var cx = 165 + i * slotW + slotW / 2;
          var x0 = cx - boxW / 2;
          var stClass = m.state === 'PRODUCING' ? 'agv-m-prod'
            : (m.state === 'FAILED' ? 'agv-m-fail' : 'agv-m-starve');
          html += '<rect x="' + x0.toFixed(1) + '" y="22" width="' + boxW.toFixed(1) + '" height="74" rx="6" class="agv-m-box ' + stClass + '"/>';
          html += '<text x="' + cx.toFixed(1) + '" y="40" class="agv-node-title">' + esc(m.name) + '</text>';
          html += '<text x="' + cx.toFixed(1) + '" y="56" class="agv-node-sub">' + esc(stateLabel(m.state)) + '</text>';
          html += '<text x="' + cx.toFixed(1) + '" y="72" class="agv-node-sub">产:' + m.produced + ' 满:' + m.fullCount + '</text>';
          html += '<text x="' + cx.toFixed(1) + '" y="86" class="agv-node-sub">空待收:' + m.emptyCount + '</text>';
        }

        // 车辆绘制
        var vList = fr.vehicles || [];
        for (var v = 0; v < vList.length; v++) {
          var veh = vList[v];
          var vx = veh.location === 'warehouse' ? 110 : (165 + veh.location * slotW + slotW / 2);
          var vy = 136 + v * 36;
          html += '<rect x="' + (vx - 46).toFixed(1) + '" y="' + vy + '" width="92" height="28" rx="5" class="agv-veh-box"/>';
          html += '<text x="' + vx.toFixed(1) + '" y="' + (vy + 18) + '" class="agv-veh-text">' +
            esc(veh.name) + ' · ' + esc(vehicleStateLabel(veh.state)) + '</text>';
        }
        svg.innerHTML = html;
      }

      // 当前帧统计与载具守恒
      var cc = fr.carrierCounts;
      var totalC = 0;
      Object.keys(cc).forEach(function (k) { totalC += cc[k]; });
      var stats = $('agvFrameStats');
      if (stats) {
        stats.innerHTML =
          '<div class="spc-stat"><dt>当前事件</dt><dd>' + esc(fr.eventType) + '</dd></div>' +
          '<div class="spc-stat"><dt>载具守恒</dt><dd>' + totalC + ' / ' + run.config.carrierPoolSize + (totalC === run.config.carrierPoolSize ? '（守恒）' : '（异常）') + '</dd></div>' +
          '<div class="spc-stat"><dt>仓库满 / 空</dt><dd>' + cc.WAREHOUSE_FULL + ' / ' + cc.WAREHOUSE_EMPTY + '</dd></div>' +
          '<div class="spc-stat"><dt>在途 / 机台满 / 空</dt><dd>' + cc.VEHICLE_TRANSIT + ' / ' + (cc.MACHINE_FULL_BUFFER + cc.MACHINE_CONSUMING) + ' / ' + cc.MACHINE_EMPTY_WAIT + '</dd></div>';
      }

      var dec = $('agvDecisionBox');
      if (dec) {
        var dn = fr.lastDecisionNote;
        if (!dn) {
          dec.textContent = '当前时刻尚无已派发调度任务。';
        } else if (dn.breakdown) {
          dec.innerHTML = '<strong>最近调度（t=' + fmt(dn.time, 2) + 's）：</strong>' + esc(dn.note) +
            '<br><span class="spc-hint">评分构成：缺料紧迫 ' + dn.breakdown.urgency +
            ' · 行程 ' + dn.breakdown.travel +
            ' · 缓存余量 ' + dn.breakdown.buffer +
            ' · 等待 ' + dn.breakdown.wait +
            ' · 站台 ' + dn.breakdown.dock +
            ' · 空料积压 ' + dn.breakdown.backlog +
            '（总分 ' + dn.breakdown.total + '）</span>';
        } else {
          dec.innerHTML = '<strong>最近调度（t=' + fmt(dn.time, 2) + 's）：</strong>' + esc(dn.note);
        }
      }
    }

    function drawSeriesChart(svgId, key, colorMap) {
      var svg = $(svgId);
      if (!svg || !state.comparison) return;
      var W = 360, H = 130, padL = 36, padR = 10, padT = 10, padB = 20;
      var plotW = W - padL - padR, plotH = H - padT - padB;
      var policies = ['fixed-cycle', 'urgent-starvation', 'dynamic-priority'];
      var tMax = state.comparison.config.simDuration;
      var yMax = 1;
      policies.forEach(function (p) {
        var arr = state.comparison.results[p].series[key];
        for (var i = 0; i < arr.length; i++) if (arr[i] > yMax) yMax = arr[i];
      });
      var tx = function (t) { return padL + (t / Math.max(1, tMax)) * plotW; };
      var ty = function (y) { return padT + ((yMax - y) / Math.max(1e-9, yMax)) * plotH; };
      var html = '<line x1="' + padL + '" y1="' + padT + '" x2="' + padL + '" y2="' + (H - padB) + '" class="mp-axis"/>' +
        '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" class="mp-axis"/>';
      policies.forEach(function (p) {
        var s = state.comparison.results[p].series;
        var d = s.times.map(function (t, i) {
          return (i === 0 ? 'M' : 'L') + tx(t).toFixed(1) + ',' + ty(s[key][i]).toFixed(1);
        }).join(' ');
        html += '<path d="' + d + '" fill="none" stroke="' + colorMap[p] + '" stroke-width="' + (p === state.policy ? '2.4' : '1.4') + '" opacity="' + (p === state.policy ? '1' : '0.65') + '"/>';
      });
      html += '<text x="' + (padL - 4) + '" y="' + (padT + 8) + '" class="mp-tick-y">' + fmt(yMax, 0) + '</text>';
      html += '<text x="' + padL + '" y="' + (H - 5) + '" class="mp-tick-x">0</text>';
      html += '<text x="' + (W - padR) + '" y="' + (H - 5) + '" class="mp-tick-x-end">' + fmt(tMax, 0) + 's</text>';
      svg.innerHTML = html;
    }

    function renderComparisonAndTimeline() {
      var cmp = state.comparison;
      var run = activeRun();
      if (!cmp || !run || state.invalid) return;

      var rF = cmp.results['fixed-cycle'];
      var rU = cmp.results['urgent-starvation'];
      var rD = cmp.results['dynamic-priority'];
      var mF = rF.metrics, mU = rU.metrics, mD = rD.metrics;

      var rows = [
        ['完成状态 / 实际时长 (s)',
          (rF.completed ? '已完成' : '提前终止(' + rF.terminationReason + ')') + ' / ' + fmt(rF.actualEndTime, 1),
          (rU.completed ? '已完成' : '提前终止(' + rU.terminationReason + ')') + ' / ' + fmt(rU.actualEndTime, 1),
          (rD.completed ? '已完成' : '提前终止(' + rD.terminationReason + ')') + ' / ' + fmt(rD.actualEndTime, 1)],
        ['实际完成产量（件）', mF.totalProduced, mU.totalProduced, mD.totalProduced],
        ['缺料停机总时间（s）', fmt(mF.starvedTime, 1), fmt(mU.starvedTime, 1), fmt(mD.starvedTime, 1)],
        ['故障停机 / 恢复时间（s）', fmt(mF.failedTime, 1) + ' / ' + fmt(mF.recoveringTime, 1),
          fmt(mU.failedTime, 1) + ' / ' + fmt(mU.recoveringTime, 1),
          fmt(mD.failedTime, 1) + ' / ' + fmt(mD.recoveringTime, 1)],
        ['正常生产时间（s）', fmt(mF.producingTime, 1), fmt(mU.producingTime, 1), fmt(mD.producingTime, 1)],
        ['车辆忙碌率（含等站台）', fmtPct(mF.vehicleBusyRate), fmtPct(mU.vehicleBusyRate), fmtPct(mD.vehicleBusyRate)],
        ['有效服务利用率（不含等待）', fmtPct(mF.vehicleEffectiveRate), fmtPct(mU.vehicleEffectiveRate), fmtPct(mD.vehicleEffectiveRate)],
        ['共享资源等待时间（s）', fmt(mF.vehicleWaitResourceTime, 1), fmt(mU.vehicleWaitResourceTime, 1), fmt(mD.vehicleWaitResourceTime, 1)],
        ['已完成任务 / 空料回收数', mF.completedTasks + ' / ' + mF.emptyReturnedCount, mU.completedTasks + ' / ' + mU.emptyReturnedCount, mD.completedTasks + ' / ' + mD.emptyReturnedCount],
        ['期末空料积压 / 未完成任务', mF.endEmptyBacklog + ' / ' + mF.pendingTasks, mU.endEmptyBacklog + ' / ' + mU.pendingTasks, mD.endEmptyBacklog + ' / ' + mD.pendingTasks],
        ['期末等待债务（s）', fmt(mF.pendingWaitDebt, 1), fmt(mU.pendingWaitDebt, 1), fmt(mD.pendingWaitDebt, 1)],
        ['硬约束违规 / 载具守恒', mF.hardConstraintViolations + ' / ' + (mF.carrierConservationOk ? 'OK' : 'ERR'),
          mU.hardConstraintViolations + ' / ' + (mU.carrierConservationOk ? 'OK' : 'ERR'),
          mD.hardConstraintViolations + ' / ' + (mD.carrierConservationOk ? 'OK' : 'ERR')]
      ];
      var tbody = $('agvCompareBody');
      if (tbody) {
        tbody.innerHTML = rows.map(function (r) {
          return '<tr><th scope="row">' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td><td>' + esc(r[3]) + '</td></tr>';
        }).join('');
      }

      var note = $('agvCompareNote');
      if (note) {
        var prefix = cmp.comparable
          ? '三策略均正常完成至计划截止时间，可直接对比。'
          : '警告：部分策略提前终止（' + cmp.incompletePolicies.join(', ') + '），统计仅截断至实际执行时间，不可直接对比！';
        note.textContent = prefix + ' 外生故障数：' + cmp.exogenousFaults.length +
          '；当前查看策略事件总数：' + run.eventCount + '（终止状态：' + run.terminationReason + '）。';
      }

      var colorMap = {
        'fixed-cycle': '#64748b',
        'urgent-starvation': '#d97706',
        'dynamic-priority': '#2563eb'
      };
      drawSeriesChart('agvChartProd', 'produced', colorMap);
      drawSeriesChart('agvChartStarved', 'starvedTime', colorMap);
      drawSeriesChart('agvChartEmpty', 'emptyBacklog', colorMap);

      // 机台状态时间线 SVG
      var tlSvg = $('agvTimelineSvg');
      if (tlSvg) {
        var tl = run.machineTimeline;
        var T = run.config.simDuration;
        var mCount = tl.length;
        var rowH = 22;
        var topPad = 14;
        var totalH = Math.max(80, topPad + mCount * rowH + 22);
        tlSvg.setAttribute('viewBox', '0 0 680 ' + totalH);
        var xL = 42, xR = 666, wSpan = xR - xL;
        var tHtml = '';
        for (var m = 0; m < mCount; m++) {
          var y = topPad + m * rowH;
          tHtml += '<text x="36" y="' + (y + 13) + '" class="mp-tick-y">M' + (m + 1) + '</text>';
          var segs = tl[m];
          for (var s = 0; s < segs.length; s++) {
            var sg = segs[s];
            var x0 = xL + (sg.t0 / T) * wSpan;
            var w = Math.max(0.5, ((sg.t1 - sg.t0) / T) * wSpan);
            var cls = sg.state === 'PRODUCING' ? 'agv-tl-prod' : (sg.state === 'FAILED' ? 'agv-tl-fail' : 'agv-tl-starve');
            tHtml += '<rect x="' + x0.toFixed(1) + '" y="' + y + '" width="' + w.toFixed(1) + '" height="16" class="' + cls + '"/>';
          }
        }
        tHtml += '<text x="' + xL + '" y="' + (totalH - 6) + '" class="mp-tick-x">0s</text>';
        tHtml += '<text x="' + xR + '" y="' + (totalH - 6) + '" class="mp-tick-x-end">' + fmt(T, 0) + 's</text>';
        tlSvg.innerHTML = tHtml;
      }

      var logEl = $('agvEventLog');
      if (logEl) {
        var logs = run.logs.slice(-24).reverse();
        logEl.innerHTML = logs.map(function (lg) {
          return '<li><span class="agv-log-t">[' + fmt(lg.time, 2) + 's]</span> <strong>' + esc(lg.type) + '</strong> ' + esc(lg.message) + '</li>';
        }).join('');
      }
    }

    function clearInvalidVisuals() {
      ['agvLayoutSvg', 'agvChartProd', 'agvChartStarved', 'agvChartEmpty', 'agvTimelineSvg'].forEach(function (id) {
        var el = $(id);
        if (el) el.innerHTML = '';
      });
      var st = $('agvFrameStats');
      if (st) st.innerHTML = '<div class="spc-stat"><dt>状态</dt><dd>参数非法，已失效（请修正后重新仿真）</dd></div>';
      var dec = $('agvDecisionBox');
      if (dec) dec.textContent = '';
      var tb = $('agvCompareBody');
      if (tb) tb.innerHTML = '<tr><td colspan="4">当前参数非法，无有效仿真结果。</td></tr>';
      var lg = $('agvEventLog');
      if (lg) lg.innerHTML = '';
    }

    function runAndRender(params) {
      stopPlay();
      var cmp = AGV.comparePolicies(params);
      if (!cmp.ok) {
        state.comparison = null;
        state.invalid = true;
        setDirty(false);
        setControlsEnabled(false);
        setError(cmp.message);
        clearInvalidVisuals();
        return false;
      }
      setError('');
      state.invalid = false;
      setDirty(false);
      setControlsEnabled(true);
      state.params = Object.assign({}, params);
      state.comparison = cmp;
      state.simCount++;
      var run = activeRun();
      state.frameIdx = run && run.frames.length ? run.frames.length - 1 : 0;
      renderComparisonAndTimeline();
      renderFrame();
      return true;
    }

    function applyScene(id) {
      var list = AGV.scenarioList();
      var found = list.find(function (s) { return s.id === id; }) || list[0];
      state.sceneId = found.id;
      var note = $('agvSceneNote');
      if (note) note.textContent = found.note;
      var p = Object.assign({}, found.params);
      syncInputs(p);
      runAndRender(p);
    }

    function startPlay() {
      var run = activeRun();
      if (!run || state.invalid || !run.frames.length) return;
      if (state.frameIdx >= run.frames.length - 1) state.frameIdx = 0;
      state.playing = true;
      $('agvPlay').textContent = '暂停';
      var intervalMs = Math.max(40, Math.round(180 / state.speed));
      state.timerId = global.setInterval(function () {
        if (state.destroyed || !state.playing) { stopPlay(); return; }
        var r = activeRun();
        if (!r || state.frameIdx >= r.frames.length - 1) {
          stopPlay();
          return;
        }
        state.frameIdx++;
        renderFrame();
      }, intervalMs);
    }

    $('agvScene').addEventListener('change', function () {
      applyScene($('agvScene').value);
    });

    $('agvPolicy').addEventListener('change', function () {
      state.policy = $('agvPolicy').value;
      if (state.comparison && !state.invalid) {
        stopPlay();
        var run = activeRun();
        state.frameIdx = run && run.frames.length ? run.frames.length - 1 : 0;
        renderComparisonAndTimeline();
        renderFrame();
      }
    });

    ['agvMachines', 'agvVehicles', 'agvTravel', 'agvLoad', 'agvCycle', 'agvPool', 'agvBuffer', 'agvDuration', 'agvSeed'].forEach(function (id) {
      var el = $(id);
      if (el) {
        el.addEventListener('input', function () {
          if (state.comparison && !state.invalid) setDirty(true);
        });
      }
    });

    $('agvApply').addEventListener('click', function () {
      var parsed = readInputs();
      if (!parsed.ok) {
        stopPlay();
        state.comparison = null;
        state.invalid = true;
        setDirty(false);
        setControlsEnabled(false);
        setError(parsed.message);
        clearInvalidVisuals();
        return;
      }
      runAndRender(parsed.params);
    });

    $('agvReset').addEventListener('click', function () {
      applyScene(state.sceneId);
    });

    $('agvPlay').addEventListener('click', function () {
      if (state.playing) stopPlay();
      else startPlay();
    });

    $('agvStep').addEventListener('click', function () {
      var run = activeRun();
      if (!run || state.invalid || !run.frames.length) return;
      stopPlay();
      if (state.frameIdx >= run.frames.length - 1) state.frameIdx = 0;
      else state.frameIdx++;
      renderFrame();
    });

    $('agvResetPlay').addEventListener('click', function () {
      if (state.invalid) return;
      stopPlay();
      state.frameIdx = 0;
      renderFrame();
    });

    $('agvSpeed').addEventListener('change', function () {
      state.speed = Number($('agvSpeed').value) || 1;
      if (state.playing) {
        stopPlay();
        startPlay();
      }
    });

    $('agvTimeSlider').addEventListener('input', function () {
      if (state.invalid) return;
      stopPlay();
      state.frameIdx = Number($('agvTimeSlider').value) || 0;
      renderFrame();
    });

    _current = state;
    applyScene('balanced');
  }

  function unmount() {
    if (!_current) return;
    _current.destroyed = true;
    if (_current.timerId) {
      global.clearInterval(_current.timerId);
      _current.timerId = 0;
    }
    _current.playing = false;
    _current = null;
  }

  function getState(root) {
    if (!_current || (root && _current.root !== root)) return null;
    var r = _current.comparison && _current.comparison.results ? _current.comparison.results[_current.policy] : null;
    return {
      sceneId: _current.sceneId,
      policy: _current.policy,
      simCount: _current.simCount,
      frameIdx: _current.frameIdx,
      frameCount: r && r.frames ? r.frames.length : 0,
      playing: _current.playing,
      speed: _current.speed,
      invalid: _current.invalid,
      dirty: _current.dirty,
      lastError: _current.lastError,
      comparable: _current.comparison ? _current.comparison.comparable : null,
      completed: r ? r.completed : null,
      actualEndTime: r ? r.actualEndTime : null,
      totalProduced: r ? r.metrics.totalProduced : null,
      hardConstraintViolations: r ? r.metrics.hardConstraintViolations : null,
      carrierConservationOk: r ? r.metrics.carrierConservationOk : null,
      starvedTime: r ? r.metrics.starvedTime : null,
      failedTime: r ? r.metrics.failedTime : null,
      vehicleWaitResourceTime: r ? r.metrics.vehicleWaitResourceTime : null
    };
  }

  var api = {
    renderPage: renderPage,
    mount: mount,
    unmount: unmount,
    getState: getState
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.AgvSchedulingDemo = api;
})(typeof window !== 'undefined' ? window : globalThis);
