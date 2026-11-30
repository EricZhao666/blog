/* 手眼标定与三维坐标变换 —— 交互 UI（原生 SVG，无三维渲染框架）
 *
 * 设计要点：
 *   1. 标定计算与 UI 完全解耦：点击“重新生成并标定”一次性生成合成数据并求解，
 *      逐位姿浏览 / 播放 / 缩放视角只改变展示状态，绝不修改标定结果与误差指标。
 *   2. 三维视图采用真实的正交投影（yaw/pitch/缩放），不是把二维图形旋转后冒充三维。
 *   3. 参数非法时清除旧结果并禁用相关控件；参数被修改但未重算时明确提示旧结果对应旧参数。
 *   4. 路由离开时 unmount() 幂等清理定时器、全局引用与事件监听。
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
    var d = digits === undefined ? 3 : digits;
    if (v !== 0 && (Math.abs(v) < 1e-6 || Math.abs(v) >= 1e6)) return Number(v).toExponential(2);
    return Number(v).toFixed(d);
  }

  function fmtDeg(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (v !== 0 && Math.abs(v) < 1e-4) return v.toExponential(2) + '°';
    return Number(v).toFixed(4) + '°';
  }

  function modeLabel(mode) {
    return mode === 'eye-to-hand' ? 'Eye-to-Hand（相机固定在基座，求 T_B_C）' : 'Eye-in-Hand（相机装在末端，求 T_G_C）';
  }

  function motionLabel(m) {
    return {
      'multi-axis': '多方向非共轴',
      'single-axis': '单轴旋转（退化）',
      'near-coaxial': '近似共轴（病态）',
      'tiny-rotation': '微小旋转（病态）',
      'pure-translation': '纯平移（不可观测）'
    }[m] || m;
  }

  function renderPage() {
    var HEC = global.HandEyeCalibration;
    var scenes = HEC.scenarioList();
    var sceneOpts = scenes.map(function (s) {
      return '<option value="' + s.id + '">' + esc(s.name) + '</option>';
    }).join('');
    return '<div id="hyeDemoRoot">' +
      '<p class="spc-mode-line"><strong id="hyeModeLabel">手眼标定与三维坐标变换实验室</strong>' +
      '<span class="spc-mode-hint">（合成教学数据：SE(3) 齐次变换、Eye-in-Hand / Eye-to-Hand 的 AX=XB 数值求解、可观测性与独立验证；不是真实机器人标定系统）</span></p>' +
      '<p class="spc-error" id="hyeError" aria-live="polite"></p>' +
      '<p class="spc-hint" id="hyeStaleNotice" aria-live="polite" hidden></p>' +

      '<div class="spc-layout"><div class="spc-main">' +

      // ---- 三维视图
      '<section class="spc-card">' +
      '<h2 class="spc-card-title">三维坐标系与变换链（不参与标定计算）</h2>' +
      '<div class="hye-scene-wrap">' +
      '<svg id="hyeSceneSvg" class="hye-svg" viewBox="0 0 640 380" role="img" tabindex="0" ' +
      'aria-label="基座、夹爪、相机与标定板四个坐标系的三维正交投影视图，可拖动旋转视角"></svg>' +
      '</div>' +
      '<div class="mp-playback-bar">' +
      '<button type="button" class="spc-btn" id="hyePrevPose">上一位姿</button>' +
      '<span class="hye-pose-label" id="hyePoseLabel">位姿 —</span>' +
      '<button type="button" class="spc-btn" id="hyeNextPose">下一位姿</button>' +
      '<button type="button" class="spc-btn spc-btn-primary" id="hyePlay">播放</button>' +
      '<button type="button" class="spc-btn" id="hyeViewReset">重置视角</button>' +
      '<button type="button" class="spc-btn hye-icon-btn" id="hyeZoomIn" aria-label="放大视角">＋</button>' +
      '<button type="button" class="spc-btn hye-icon-btn" id="hyeZoomOut" aria-label="缩小视角">－</button>' +
      '<span class="spc-chart-note" id="hyeViewInfo">拖拽旋转 · 滚轮缩放</span>' +
      '</div>' +
      '<dl class="spc-stats" id="hyePoseStats"></dl>' +
      '</section>' +

      // ---- 变换链
      '<section class="spc-card">' +
      '<h2 class="spc-card-title">变换链与齐次矩阵（列向量、左乘；T_A_B 把 B 系点变换到 A 系）</h2>' +
      '<div class="hye-chain" id="hyeChainBody"></div>' +
      '<div class="hye-matrix-grid">' +
      '<div><h3 class="hye-sub">待求 / 估计变换（求解结果）</h3><div id="hyeMatrixX"></div></div>' +
      '<div><h3 class="hye-sub">合成真值（仅用于评估，求解器不可见）</h3><div id="hyeMatrixXtrue"></div></div>' +
      '<div><h3 class="hye-sub">由训练集估计的固定变换</h3><div id="hyeFixedEst"></div></div>' +
      '</div>' +
      '<h3 class="hye-sub">当前位姿已知矩阵</h3>' +
      '<div class="hye-matrix-grid">' +
      '<div><span class="hye-matrix-cap">机器人位姿 G_i</span><div id="hyeMatrixG"></div></div>' +
      '<div><span class="hye-matrix-cap">相机观测 C_i</span><div id="hyeMatrixC"></div></div>' +
      '</div>' +
      '<h3 class="hye-sub">点坐标正向 / 逆向变换（mm）</h3>' +
      '<div class="hye-point-row">' +
      '<label class="hye-point-field" for="hyePointX">x<input id="hyePointX" class="spc-input" type="number" step="any" value="10"></label>' +
      '<label class="hye-point-field" for="hyePointY">y<input id="hyePointY" class="spc-input" type="number" step="any" value="5"></label>' +
      '<label class="hye-point-field" for="hyePointZ">z<input id="hyePointZ" class="spc-input" type="number" step="any" value="50"></label>' +
      '<button type="button" class="spc-btn" id="hyePointFwd">正向变换</button>' +
      '<button type="button" class="spc-btn" id="hyePointInv">逆向变换</button>' +
      '</div>' +
      '<p class="hye-point-out" id="hyePointFwdOut" aria-live="polite">正向：—</p>' +
      '<p class="hye-point-out" id="hyePointInvOut" aria-live="polite">逆向：—</p>' +
      '</section>' +

      // ---- 标定结果
      '<section class="spc-card">' +
      '<h2 class="spc-card-title">标定结果与可观测性</h2>' +
      '<p class="hye-status" id="hyeStatus" aria-live="polite">尚未执行标定</p>' +
      '<dl class="spc-stats" id="hyeResultBody"></dl>' +
      '<h3 class="hye-sub">可观测性指标</h3>' +
      '<dl class="spc-stats" id="hyeObsBody"></dl>' +
      '<div class="hye-reasons" id="hyeReasons"></div>' +
      '</section>' +

      // ---- 图表
      '<section class="spc-card">' +
      '<h2 class="spc-card-title">样本分布、逐位姿残差与样本数扫描</h2>' +
      '<div class="hye-charts">' +
      '<div><h3 class="hye-sub">位姿分布（工作空间俯视，mm）</h3>' +
      '<div class="spc-chart-wrap"><svg id="hyeChartPoses" class="spc-chart" viewBox="0 0 280 150" role="img" aria-label="标定位姿与验证位姿的工作空间分布"></svg></div></div>' +
      '<div><h3 class="hye-sub">逐位姿旋转残差（deg，实心=训练 / 空心=验证）</h3>' +
      '<div class="spc-chart-wrap"><svg id="hyeChartRotRes" class="spc-chart" viewBox="0 0 280 150" role="img" aria-label="逐位姿旋转残差柱状图"></svg></div></div>' +
      '<div><h3 class="hye-sub">逐位姿平移残差（mm，实心=训练 / 空心=验证）</h3>' +
      '<div class="spc-chart-wrap"><svg id="hyeChartTransRes" class="spc-chart" viewBox="0 0 280 150" role="img" aria-label="逐位姿平移残差柱状图"></svg></div></div>' +
      '<div><h3 class="hye-sub">样本数扫描（固定多种子均值，含离散度）</h3>' +
      '<div class="spc-chart-wrap"><svg id="hyeChartSweep" class="spc-chart" viewBox="0 0 280 150" role="img" aria-label="样本数量与旋转误差的扫描曲线"></svg></div></div>' +
      '</div>' +
      '<p class="spc-chart-note" id="hyeSweepNote">扫描采用固定的多种子重复试验并报告均值，不挑选有利随机种子；样本增加不保证误差单调下降。</p>' +
      '<div class="mp-table-wrap"><table class="spc-table mp-table">' +
      '<caption class="spc-visually-hidden">逐位姿残差与训练/验证标记</caption>' +
      '<thead><tr><th scope="col">位姿</th><th scope="col">类型</th><th scope="col">位姿旋转角 (deg)</th>' +
      '<th scope="col">旋转残差 (deg)</th><th scope="col">平移残差 (mm)</th></tr></thead>' +
      '<tbody id="hyePoseBody"></tbody></table></div>' +
      '</section>' +

      '</div><aside class="spc-side">' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">场景与标定模式</h2>' +
      '<label class="spc-field-label" for="hyeScene">预设场景</label>' +
      '<select id="hyeScene" class="spc-select">' + sceneOpts + '</select>' +
      '<p class="spc-hint" id="hyeSceneNote"></p>' +
      '<label class="spc-field-label" for="hyeMode">手眼配置</label>' +
      '<select id="hyeMode" class="spc-select">' +
      '<option value="eye-in-hand">Eye-in-Hand（求 T_G_C）</option>' +
      '<option value="eye-to-hand">Eye-to-Hand（求 T_B_C）</option>' +
      '</select>' +
      '</section>' +

      '<section class="spc-card">' +
      '<h2 class="spc-card-title">合成数据与噪声参数</h2>' +
      '<label class="spc-field-label" for="hyePoseCount">标定位姿数量 (3–20)</label>' +
      '<input id="hyePoseCount" class="spc-input" type="number" step="1" min="3" max="20" value="10">' +
      '<label class="spc-field-label" for="hyeValCount">独立验证位姿 (0–8)</label>' +
      '<input id="hyeValCount" class="spc-input" type="number" step="1" min="0" max="8" value="4">' +
      '<label class="spc-field-label" for="hyeNoiseRot">旋转观测噪声 σ (deg, 0–5)</label>' +
      '<input id="hyeNoiseRot" class="spc-input" type="number" step="0.1" min="0" max="5" value="0">' +
      '<label class="spc-field-label" for="hyeNoiseTrans">平移观测噪声 σ (mm, 0–5)</label>' +
      '<input id="hyeNoiseTrans" class="spc-input" type="number" step="0.1" min="0" max="5" value="0">' +
      '<label class="spc-field-label" for="hyeRotRange">运动角度上限 (deg, 1–170)</label>' +
      '<input id="hyeRotRange" class="spc-input" type="number" step="1" min="1" max="170" value="60">' +
      '<label class="spc-field-label" for="hyeWorkspace">位姿分布半径 (mm, 20–500)</label>' +
      '<input id="hyeWorkspace" class="spc-input" type="number" step="10" min="20" max="500" value="220">' +
      '<label class="spc-field-label" for="hyeMotion">运动退化模式</label>' +
      '<select id="hyeMotion" class="spc-select">' +
      '<option value="multi-axis">多方向非共轴</option>' +
      '<option value="single-axis">单轴旋转（退化）</option>' +
      '<option value="near-coaxial">近似共轴（病态）</option>' +
      '<option value="tiny-rotation">微小旋转（病态）</option>' +
      '<option value="pure-translation">纯平移（不可观测）</option>' +
      '</select>' +
      '<label class="spc-field-label" for="hyeSeed">随机种子</label>' +
      '<input id="hyeSeed" class="spc-input" type="number" step="1" min="1" value="20261130">' +
      '<div class="spc-btn-row hye-btn-row">' +
      '<button type="button" class="spc-btn spc-btn-primary" id="hyeApply">重新生成并标定</button>' +
      '<button type="button" class="spc-btn" id="hyeRecalibrate">仅重新求解</button>' +
      '<button type="button" class="spc-btn" id="hyeReset">恢复场景</button>' +
      '</div>' +
      '<p class="spc-hint">求解器只能看到机器人位姿 G_i 与相机观测 C_i；真值只用于生成数据与事后评估。' +
      '参数修改后旧结果会被标记失效，非法参数会清除结果并禁用回放。</p>' +
      '</section>' +

      '</aside></div></div>';
  }

  function mount(root) {
    unmount();
    if (!root) return;
    var HEC = global.HandEyeCalibration;
    if (!HEC) return;

    var state = {
      root: root,
      sceneId: 'eih-clean',
      mode: 'eye-in-hand',
      params: null,
      result: null,
      simCount: 0,
      poseIdx: 0,
      playing: false,
      timerId: 0,
      invalid: false,
      dirty: false,
      destroyed: false,
      lastError: '',
      view: { yaw: -0.9, pitch: 0.5, zoom: 1 },
      svgListeners: []
    };

    function $(id) { return root.querySelector('#' + id); }

    function setError(msg) {
      state.lastError = msg || '';
      var el = $('hyeError');
      if (el) el.textContent = state.lastError;
    }

    function setDirty(flag) {
      state.dirty = !!flag;
      var el = $('hyeStaleNotice');
      if (el) {
        el.hidden = !state.dirty || state.invalid;
        el.textContent = state.dirty && !state.invalid
          ? '参数已修改但尚未重新计算，当前显示的是旧参数下的标定结果（点击“重新生成并标定”更新）。'
          : '';
      }
    }

    function setControlsEnabled(enabled) {
      ['hyePlay', 'hyePrevPose', 'hyeNextPose', 'hyePointFwd', 'hyePointInv'].forEach(function (id) {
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
      var btn = $('hyePlay');
      if (btn) btn.textContent = '播放';
    }

    // ------------------------------------------------------------ 场景 / 参数
    function syncInputs(p) {
      $('hyeMode').value = p.mode;
      $('hyePoseCount').value = String(p.poseCount);
      $('hyeValCount').value = String(p.validationCount);
      $('hyeNoiseRot').value = String(p.rotationNoiseDeg);
      $('hyeNoiseTrans').value = String(p.translationNoiseMm);
      $('hyeRotRange').value = String(p.rotationRangeDeg);
      $('hyeWorkspace').value = String(p.workspaceMm);
      $('hyeMotion').value = p.motionMode;
      $('hyeSeed').value = String(p.seed);
    }

    function numberOrNaN(id) {
      var v = $(id).value;
      if (String(v).trim() === '') return NaN;
      return Number(v);
    }

    function readInputs() {
      return {
        mode: $('hyeMode').value,
        poseCount: numberOrNaN('hyePoseCount'),
        validationCount: numberOrNaN('hyeValCount'),
        rotationNoiseDeg: numberOrNaN('hyeNoiseRot'),
        translationNoiseMm: numberOrNaN('hyeNoiseTrans'),
        rotationRangeDeg: numberOrNaN('hyeRotRange'),
        workspaceMm: numberOrNaN('hyeWorkspace'),
        motionMode: $('hyeMotion').value,
        seed: numberOrNaN('hyeSeed')
      };
    }

    // ------------------------------------------------------------ 三维投影
    function project(p, view, cx, cy, scale) {
      var cyw = Math.cos(view.yaw), syw = Math.sin(view.yaw);
      var x1 = p[0] * cyw - p[1] * syw;
      var y1 = p[0] * syw + p[1] * cyw;
      var cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
      var y2 = y1 * cp - p[2] * sp;
      return { x: cx + x1 * scale, y: cy - y2 * scale, depth: y1 * sp + p[2] * cp };
    }

    function frameAxes(T, len) {
      var r = HEC.rigidFromMat4(T);
      var o = r.t;
      return {
        origin: o,
        x: [o[0] + r.R[0][0] * len, o[1] + r.R[1][0] * len, o[2] + r.R[2][0] * len],
        y: [o[0] + r.R[0][1] * len, o[1] + r.R[1][1] * len, o[2] + r.R[2][1] * len],
        z: [o[0] + r.R[0][2] * len, o[1] + r.R[1][2] * len, o[2] + r.R[2][2] * len]
      };
    }

    function sceneFrames() {
      var r = state.result;
      if (!r || !r.dataset) return null;
      var idx = Math.min(state.poseIdx, r.dataset.G.length - 1);
      var G = r.dataset.G[idx];
      var Cobs = r.dataset.C[idx];
      var frames = {
        base: HEC.eye4(),
        gripper: G,
        cameraObs: Cobs,
        estimated: null,
        truth: null,
        target: null,
        mode: r.config ? r.config.mode : state.mode
      };
      if (frames.mode === 'eye-to-hand') {
        // 相机固定在基座：T_B_C 由 X 给出；标定板随末端运动 T_B_T = G·Y
        frames.estimated = r.X || null;
        frames.truth = r.truth ? r.truth.X : null;
        frames.target = HEC.mat4Mul(G, r.truth ? r.truth.fixed : HEC.eye4());
        frames.cameraTruth = r.truth ? r.truth.X : null;
      } else {
        // 相机装在末端：T_B_C = G·X；标定板固定 T_B_T = Z
        frames.estimated = r.X ? HEC.mat4Mul(G, r.X) : null;
        frames.truth = r.truth ? HEC.mat4Mul(G, r.truth.X) : null;
        frames.target = r.truth ? r.truth.fixed : null;
        frames.cameraTruth = frames.truth;
      }
      return frames;
    }

    function renderScene() {
      var svg = $('hyeSceneSvg');
      if (!svg) return;
      var frames = sceneFrames();
      if (!frames) {
        svg.innerHTML = '<text x="320" y="190" text-anchor="middle" class="hye-empty">尚无有效标定结果</text>';
        return;
      }
      var view = state.view;
      // 自适应缩放：按所有坐标系原点与轴长估计世界半径
      var pts = [];
      [frames.base, frames.gripper, frames.target, frames.estimated, frames.truth].forEach(function (T) {
        if (!T) return;
        var r = HEC.rigidFromMat4(T);
        pts.push(r.t);
      });
      var radius = 1;
      pts.forEach(function (p) {
        radius = Math.max(radius, Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]));
      });
      radius += 140;
      var scale = (150 / radius) * view.zoom;
      var cx = 320, cy = 200;

      var out = [];
      // 地面网格（z = 0）
      var grid = '';
      var step = radius / 4;
      for (var gi = -4; gi <= 4; gi++) {
        var a = project([gi * step, -4 * step, 0], view, cx, cy, scale);
        var b = project([gi * step, 4 * step, 0], view, cx, cy, scale);
        var c = project([-4 * step, gi * step, 0], view, cx, cy, scale);
        var d = project([4 * step, gi * step, 0], view, cx, cy, scale);
        grid += '<line x1="' + a.x.toFixed(1) + '" y1="' + a.y.toFixed(1) + '" x2="' + b.x.toFixed(1) + '" y2="' + b.y.toFixed(1) + '" class="hye-grid"/>';
        grid += '<line x1="' + c.x.toFixed(1) + '" y1="' + c.y.toFixed(1) + '" x2="' + d.x.toFixed(1) + '" y2="' + d.y.toFixed(1) + '" class="hye-grid"/>';
      }
      out.push(grid);

      function drawFrame(T, label, cls, len) {
        if (!T) return '';
        var ax = frameAxes(T, len);
        var o = project(ax.origin, view, cx, cy, scale);
        var px = project(ax.x, view, cx, cy, scale);
        var py = project(ax.y, view, cx, cy, scale);
        var pz = project(ax.z, view, cx, cy, scale);
        var s = '<g class="hye-frame ' + cls + '">';
        s += '<line x1="' + o.x.toFixed(1) + '" y1="' + o.y.toFixed(1) + '" x2="' + px.x.toFixed(1) + '" y2="' + px.y.toFixed(1) + '" class="hye-ax-x"/>';
        s += '<line x1="' + o.x.toFixed(1) + '" y1="' + o.y.toFixed(1) + '" x2="' + py.x.toFixed(1) + '" y2="' + py.y.toFixed(1) + '" class="hye-ax-y"/>';
        s += '<line x1="' + o.x.toFixed(1) + '" y1="' + o.y.toFixed(1) + '" x2="' + pz.x.toFixed(1) + '" y2="' + pz.y.toFixed(1) + '" class="hye-ax-z"/>';
        s += '<circle cx="' + o.x.toFixed(1) + '" cy="' + o.y.toFixed(1) + '" r="3" class="hye-origin"/>';
        s += '<text x="' + (o.x + 5).toFixed(1) + '" y="' + (o.y - 6).toFixed(1) + '" class="hye-frame-label">' + esc(label) + '</text>';
        s += '</g>';
        return s;
      }

      function drawLink(A, B, cls) {
        if (!A || !B) return '';
        var ra = HEC.rigidFromMat4(A), rb = HEC.rigidFromMat4(B);
        var p1 = project(ra.t, view, cx, cy, scale);
        var p2 = project(rb.t, view, cx, cy, scale);
        return '<line x1="' + p1.x.toFixed(1) + '" y1="' + p1.y.toFixed(1) + '" x2="' + p2.x.toFixed(1) + '" y2="' + p2.y.toFixed(1) + '" class="' + cls + '"/>';
      }

      out.push(drawLink(frames.cameraObs, frames.target, 'hye-link-obs'));
      out.push(drawFrame(frames.base, 'B 基座', 'hye-f-base', radius * 0.18));
      out.push(drawFrame(frames.gripper, 'G 夹爪', 'hye-f-grip', radius * 0.13));
      out.push(drawFrame(frames.target, 'T 标定板', 'hye-f-target', radius * 0.11));
      out.push(drawFrame(frames.truth, 'C 相机（真值）', 'hye-f-cam', radius * 0.1));
      if (frames.estimated && frames.truth) {
        out.push(drawFrame(frames.estimated, 'C 相机（估计）', 'hye-f-est', radius * 0.1));
      }
      svg.innerHTML = out.join('');
    }

    // ------------------------------------------------------------ 面板渲染
    function renderMatrix(targetId, T) {
      var host = $(targetId);
      if (!host) return;
      if (!T) { host.innerHTML = '<span class="hye-missing">—（无结果）</span>'; return; }
      var rows = T.map(function (row) {
        return '<tr>' + row.map(function (v) { return '<td>' + fmt(v, 3) + '</td>'; }).join('') + '</tr>';
      }).join('');
      host.innerHTML = '<table class="hye-matrix"><tbody>' + rows + '</tbody></table>';
    }

    function renderChain() {
      var r = state.result;
      var chain = $('hyeChainBody');
      if (!chain) return;
      if (!r || !r.config) {
        chain.innerHTML = '<p class="hye-missing">参数非法或尚未标定，变换链不可用。</p>';
        return;
      }
      var eq = r.config.mode === 'eye-to-hand'
        ? 'X · C_i = G_i · Y　（X = T_B_C 待求；Y = T_G_T 由训练集估计）'
        : 'G_i · X · C_i = Z　（X = T_G_C 待求；Z = T_B_T 由训练集估计）';
      chain.innerHTML = '<p class="hye-eq"><code>' + esc(eq) + '</code></p>' +
        '<p class="spc-chart-note">方向约定：T_A_B 把 B 系点变换到 A 系；逆变换为 Rᵀ 与 -Rᵀt。' +
        'Eye-in-Hand 输出 T_G_C，Eye-to-Hand 输出 T_B_C，两者不可互换。</p>';
    }

    function renderResult() {
      var r = state.result;
      var status = $('hyeStatus');
      var body = $('hyeResultBody');
      var obs = $('hyeObsBody');
      var reasons = $('hyeReasons');
      if (!status || !body || !obs || !reasons) return;

      if (!r) {
        status.textContent = state.invalid ? '参数非法，结果已失效' : '尚未执行标定';
        status.className = 'hye-status';
        body.innerHTML = '';
        obs.innerHTML = '';
        reasons.innerHTML = '';
        return;
      }
      if (!r.ok) {
        status.textContent = '标定失败：' + (r.message || '');
        status.className = 'hye-status hye-status-fail';
        body.innerHTML = '<div class="spc-stat"><dt>参与求解样本</dt><dd>' +
          (r.config ? r.config.poseCount : '—') + ' 个位姿</dd></div>';
        obs.innerHTML = renderObsRows(r.observability);
        reasons.innerHTML = (r.reasons || []).map(function (x) {
          return '<p class="hye-reason">· ' + esc(x) + '</p>';
        }).join('');
        return;
      }
      status.textContent = (r.level === 'solved' ? '标定成功（可观测性良好）' : '标定完成但存在病态警告（ill-conditioned）')
        + '：求解输出 ' + (r.config.mode === 'eye-to-hand' ? 'T_B_C' : 'T_G_C');
      status.className = 'hye-status ' + (r.level === 'solved' ? 'hye-status-ok' : 'hye-status-warn');

      var m = r.metrics;
      var rows = [
        ['旋转真值误差 (deg)', fmtDeg(m.truthError.rotationDeg)],
        ['平移真值误差 (mm)', fmt(m.truthError.translationMm, 4)],
        ['方程残差 旋转 均值 / RMS / 最大 (deg)',
          fmt(m.training.rotationResidual.mean, 6) + ' / ' + fmt(m.training.rotationResidual.rms, 6) + ' / ' + fmt(m.training.rotationResidual.max, 6)],
        ['方程残差 平移 均值 / RMS / 最大 (mm)',
          fmt(m.training.translationResidual.mean, 6) + ' / ' + fmt(m.training.translationResidual.rms, 6) + ' / ' + fmt(m.training.translationResidual.max, 6)],
        ['独立验证 旋转 均值 / 最大 (deg)', m.validation
          ? fmt(m.validation.rotation.mean, 6) + ' / ' + fmt(m.validation.rotation.max, 6) : '—（未启用验证位姿）'],
        ['独立验证 平移 均值 / 最大 (mm)', m.validation
          ? fmt(m.validation.translation.mean, 6) + ' / ' + fmt(m.validation.translation.max, 6) : '—（未启用验证位姿）'],
        ['验证闭环 vs 真值 旋转 / 平移', m.validation
          ? fmtDeg(m.validation.rotationVsTruth.mean) + ' / ' + fmt(m.validation.translationVsTruth.mean, 4) + ' mm'
          : '—'],
        ['训练 / 验证样本数', m.training.poseCount + ' / ' + (m.validation ? m.validation.poseCount : 0)],
        ['有效相对运动数（求解方程数）', String(r.observability.pairCount)],
        ['拟合一致性（相对旋转 / 相对平移）', r.quality
          ? (r.quality.relativeRotationFit * 100).toFixed(2) + '% / ' +
            (r.quality.relativeTranslationFit * 100).toFixed(2) + '%（' +
            ({ consistent: '一致', marginal: '偏弱', inconsistent: '不一致' }[r.quality.verdict] || r.quality.verdict) + '）'
          : '—'],
        ['离群相对运动组数 / 180° 符号歧义组数', r.quality
          ? r.quality.outlierPairs + ' / ' + (r.observability.ambiguousPairs || 0)
          : '—']
      ];
      body.innerHTML = rows.map(function (row) {
        return '<div class="spc-stat"><dt>' + esc(row[0]) + '</dt><dd>' + esc(row[1]) + '</dd></div>';
      }).join('');

      obs.innerHTML = renderObsRows(r.observability);
      reasons.innerHTML = (r.reasons || []).length
        ? r.reasons.map(function (x) { return '<p class="hye-reason">· ' + esc(x) + '</p>'; }).join('')
        : '<p class="hye-reason hye-ok">· 未检测到退化或病态。</p>';
    }

    function renderObsRows(o) {
      if (!o) return '<div class="spc-stat"><dt>可观测性</dt><dd>求解未进入可观测性分析</dd></div>';
      var rows = [
        ['旋转方程奇异值 σ1…σ4', (o.sigma || []).map(function (v) { return fmt(v, 4); }).join(', ')],
        ['目标零空间维度 / 数值零空间维度', o.expectedNullDim + ' / ' + (o.numericalNullDim === undefined ? '—' : o.numericalNullDim)],
        ['额外秩亏', o.extraNull ? '存在（旋转不可唯一确定）' : '无'],
        ['旋转信息条件数 σ4/σ2', fmt(o.rotationCondition, 3)],
        ['平移系统秩 / 条件数', (o.translationRank === undefined ? '—' : o.translationRank) + ' / ' + fmt(o.translationCondition, 3)],
        ['最大相对旋转 / 累计旋转 (deg)', fmt(o.maxAngleDeg, 3) + ' / ' + fmt(o.totalAngleDeg, 1)],
        ['轴向平均离散度 / 最大轴偏离 (deg)', fmt(o.axisSpreadDeg, 3) + ' / ' + fmt(o.axisMaxDeviationDeg, 3)],
        ['轴向几何跨度（不受相机噪声影响，deg）', fmt(o.axisCovarianceSpreadDeg, 3)],
        ['180° 符号歧义组数 / 符号重选迭代', (o.ambiguousPairs === undefined ? '—' : o.ambiguousPairs) +
          ' / ' + (o.signIterations === undefined ? '—' : o.signIterations)],
        ['阈值（旋转条件数 / 平移条件数）',
          (o.thresholds ? o.thresholds.rotationConditionLimit + ' / ' + o.thresholds.translationConditionLimit : '—')]
      ];
      return rows.map(function (row) {
        return '<div class="spc-stat"><dt>' + esc(row[0]) + '</dt><dd>' + esc(row[1]) + '</dd></div>';
      }).join('');
    }

    function renderPoseStats() {
      var host = $('hyePoseStats');
      if (!host) return;
      var r = state.result;
      if (!r || !r.dataset) {
        host.innerHTML = '<div class="spc-stat"><dt>位姿</dt><dd>无数据</dd></div>';
        return;
      }
      var idx = Math.min(state.poseIdx, r.dataset.G.length - 1);
      var G = r.dataset.G[idx];
      var gr = HEC.rigidFromMat4(G);
      var aa = HEC.matToAxisAngle(gr.R);
      var cr = HEC.rigidFromMat4(r.dataset.C[idx]);
      host.innerHTML =
        '<div class="spc-stat"><dt>当前位姿</dt><dd>#' + (idx + 1) + ' / ' + r.dataset.G.length + '（训练集）</dd></div>' +
        '<div class="spc-stat"><dt>位姿旋转角 / 轴</dt><dd>' + fmt(aa.angle * HEC.RAD2DEG, 2) + '° / [' +
        aa.axis.map(function (v) { return v.toFixed(2); }).join(', ') + ']</dd></div>' +
        '<div class="spc-stat"><dt>机器人位置 t (mm)</dt><dd>[' + gr.t.map(function (v) { return v.toFixed(1); }).join(', ') + ']</dd></div>' +
        '<div class="spc-stat"><dt>观测平移 t (mm)</dt><dd>[' + cr.t.map(function (v) { return v.toFixed(1); }).join(', ') + ']</dd></div>';
      var label = $('hyePoseLabel');
      if (label) label.textContent = '位姿 #' + (idx + 1) + ' / ' + r.dataset.G.length;
    }

    // ------------------------------------------------------------ 图表
    function chartFrame(id, title) {
      var svg = $(id);
      if (!svg) return null;
      return svg;
    }

    function renderPoseScatter() {
      var svg = chartFrame('hyeChartPoses');
      if (!svg) return;
      var r = state.result;
      if (!r || !r.dataset) { svg.innerHTML = ''; return; }
      var pts = r.dataset.G.map(function (G) { return HEC.rigidFromMat4(G).t; });
      var vpts = (r.dataset.validationG || []).map(function (G) { return HEC.rigidFromMat4(G).t; });
      var all = pts.concat(vpts);
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      all.forEach(function (p) {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      });
      var pad = 24;
      var w = 280 - pad * 2, h = 150 - pad * 2;
      var spanX = Math.max(maxX - minX, 1e-6), spanY = Math.max(maxY - minY, 1e-6);
      var span = Math.max(spanX, spanY);
      function sx(v) { return pad + (v - (minX + maxX) / 2) / span * w + w / 2; }
      function sy(v) { return pad + h / 2 - (v - (minY + maxY) / 2) / span * h; }
      var out = '<rect x="' + pad + '" y="' + pad + '" width="' + w + '" height="' + h + '" class="hye-plot-bg"/>';
      pts.forEach(function (p, i) {
        var cx = sx(p[0]), cy = sy(p[1]);
        out += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (i === state.poseIdx ? 5 : 3) +
          '" class="hye-dot-train' + (i === state.poseIdx ? ' hye-dot-current' : '') + '"/>';
      });
      vpts.forEach(function (p) {
        out += '<circle cx="' + sx(p[0]).toFixed(1) + '" cy="' + sy(p[1]).toFixed(1) + '" r="3" class="hye-dot-val"/>';
      });
      out += '<text x="' + pad + '" y="14" class="hye-chart-t">实心=训练 空心=验证（XY 平面投影）</text>';
      svg.innerHTML = out;
    }

    function renderBarChart(id, getValue, unit, isValidationGetter) {
      var svg = chartFrame(id);
      if (!svg) return;
      var r = state.result;
      if (!r || !r.metrics) { svg.innerHTML = ''; return; }
      var train = (r.metrics.perPose || []).map(getValue);
      var val = (r.metrics.perValidationPose || []).map(isValidationGetter);
      var all = train.concat(val).filter(function (v) { return isFinite(v); });
      var maxV = all.length ? Math.max.apply(null, all) : 0;
      if (!(maxV > 0)) maxV = 1;
      var pad = 22, w = 280 - pad * 2, h = 150 - pad * 2;
      var n = train.length + val.length;
      var bw = n > 0 ? Math.max(2, Math.min(14, w / Math.max(n, 1) - 2)) : 6;
      var out = '<line x1="' + pad + '" y1="' + (pad + h) + '" x2="' + (pad + w) + '" y2="' + (pad + h) + '" class="hye-axis"/>';
      var x = pad + 2;
      train.forEach(function (v) {
        var bh = (v / maxV) * h;
        out += '<rect x="' + x.toFixed(1) + '" y="' + (pad + h - bh).toFixed(1) + '" width="' + bw +
          '" height="' + Math.max(bh, 0.4).toFixed(1) + '" class="hye-bar-train"/>';
        x += bw + 2;
      });
      val.forEach(function (v) {
        var bh = (v / maxV) * h;
        out += '<rect x="' + x.toFixed(1) + '" y="' + (pad + h - bh).toFixed(1) + '" width="' + bw +
          '" height="' + Math.max(bh, 0.4).toFixed(1) + '" class="hye-bar-val"/>';
        x += bw + 2;
      });
      out += '<text x="' + pad + '" y="14" class="hye-chart-t">最大 ' + fmt(maxV, 4) + ' ' + unit + '</text>';
      svg.innerHTML = out;
    }

    function renderSweep() {
      var svg = chartFrame('hyeChartSweep');
      if (!svg) return;
      var r = state.result;
      if (!r || !r.sweep || !r.sweep.rows.length) { svg.innerHTML = ''; return; }
      var rows = r.sweep.rows;
      var pad = 26, w = 280 - pad * 2, h = 150 - pad * 2;
      var maxY = Math.max.apply(null, rows.map(function (x) {
        return x.rotationMeanDeg + x.rotationSdDeg;
      }));
      if (!(maxY > 0)) maxY = 1;
      var minX = 3, maxX = Math.max.apply(null, rows.map(function (x) { return x.value; }));
      function sx(v) { return pad + (v - minX) / Math.max(maxX - minX, 1) * w; }
      function sy(v) { return pad + h - (v / maxY) * h; }
      var out = '<line x1="' + pad + '" y1="' + (pad + h) + '" x2="' + (pad + w) + '" y2="' + (pad + h) + '" class="hye-axis"/>';
      var path = '';
      rows.forEach(function (row, i) {
        var x = sx(row.value), y = sy(row.rotationMeanDeg);
        var y1 = sy(Math.max(0, row.rotationMeanDeg - row.rotationSdDeg));
        var y2 = sy(row.rotationMeanDeg + row.rotationSdDeg);
        out += '<line x1="' + x.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x.toFixed(1) + '" y2="' + y2.toFixed(1) + '" class="hye-sweep-sd"/>';
        out += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3" class="hye-dot-train"/>';
        path += (i ? ' L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      });
      out += '<path d="' + path + '" class="hye-sweep-line"/>';
      out += '<text x="' + pad + '" y="14" class="hye-chart-t">旋转误差均值 ± 标准差（deg）· 固定 3 个种子</text>';
      out += '<text x="' + (pad + w - 40) + '" y="' + (pad + h + 16) + '" class="hye-chart-t">位姿数→</text>';
      svg.innerHTML = out;
    }

    function renderPoseTable() {
      var body = $('hyePoseBody');
      if (!body) return;
      var r = state.result;
      if (!r || !r.metrics || !r.metrics.perPose) {
        body.innerHTML = '<tr><td colspan="5">无有效结果</td></tr>';
        return;
      }
      var rows = r.metrics.perPose.map(function (p) {
        return '<tr><td>#' + (p.index + 1) + '</td><td>训练</td><td>' + fmt(p.poseRotationDeg, 2) +
          '</td><td>' + fmt(p.rotationDeg, 6) + '</td><td>' + fmt(p.translationMm, 6) + '</td></tr>';
      }).concat((r.metrics.perValidationPose || []).map(function (p) {
        return '<tr><td>V' + (p.index + 1) + '</td><td>验证</td><td>' + fmt(p.poseRotationDeg, 2) +
          '</td><td>' + fmt(p.rotationDeg, 6) + '</td><td>' + fmt(p.translationMm, 6) + '</td></tr>';
      }));
      body.innerHTML = rows.join('') || '<tr><td colspan="5">无有效结果</td></tr>';
    }

    function renderAll() {
      renderScene();
      renderChain();
      renderMatrix('hyeMatrixX', state.result && state.result.X);
      renderMatrix('hyeMatrixXtrue', state.result && state.result.truth ? state.result.truth.X : null);
      renderMatrix('hyeFixedEst', state.result && state.result.metrics ? state.result.metrics.fixedEstimate : null);
      var ds = state.result && state.result.dataset;
      if (ds) {
        var idx = Math.min(state.poseIdx, ds.G.length - 1);
        renderMatrix('hyeMatrixG', ds.G[idx]);
        renderMatrix('hyeMatrixC', ds.C[idx]);
      } else {
        renderMatrix('hyeMatrixG', null);
        renderMatrix('hyeMatrixC', null);
      }
      renderPoseStats();
      renderResult();
      renderPoseScatter();
      renderBarChart('hyeChartRotRes', function (p) { return p.rotationDeg; }, 'deg',
        function (p) { return p.rotationDeg; });
      renderBarChart('hyeChartTransRes', function (p) { return p.translationMm; }, 'mm',
        function (p) { return p.translationMm; });
      renderSweep();
      renderPoseTable();
    }

    function clearInvalidVisuals() {
      ['hyeSceneSvg', 'hyeChartPoses', 'hyeChartRotRes', 'hyeChartTransRes', 'hyeChartSweep'].forEach(function (id) {
        var el = $(id);
        if (el) el.innerHTML = '';
      });
      ['hyeMatrixX', 'hyeMatrixXtrue', 'hyeFixedEst', 'hyeMatrixG', 'hyeMatrixC'].forEach(function (id) {
        renderMatrix(id, null);
      });
      var st = $('hyePoseStats');
      if (st) st.innerHTML = '<div class="spc-stat"><dt>状态</dt><dd>参数非法，结果已失效（请修正后重新标定）</dd></div>';
      var pb = $('hyePoseBody');
      if (pb) pb.innerHTML = '<tr><td colspan="5">参数非法，无有效结果</td></tr>';
      var chain = $('hyeChainBody');
      if (chain) chain.innerHTML = '<p class="hye-missing">参数非法，变换链不可用。</p>';
      renderResult();
    }

    // ------------------------------------------------------------ 计算
    function runCalibration(input) {
      stopPlay();
      var r = HEC.calibrate(input);
      if (!r.config) {
        state.result = null;
        state.invalid = true;
        setDirty(false);
        setControlsEnabled(false);
        setError(r.message || '参数非法。');
        clearInvalidVisuals();
        return false;
      }
      setError('');
      state.invalid = false;
      setDirty(false);
      state.params = r.config;
      state.mode = r.config.mode;
      state.simCount++;
      state.poseIdx = 0;
      // 样本数扫描：固定多种子，报告均值与离散度（不参与标定主流程）
      if (r.ok) {
        r.sweep = HEC.sweep('poseCount', [3, 5, 8, 12, 16], {
          mode: r.config.mode,
          validationCount: 0,
          rotationNoiseDeg: r.config.rotationNoiseDeg,
          translationNoiseMm: r.config.translationNoiseMm,
          rotationRangeDeg: r.config.rotationRangeDeg,
          workspaceMm: r.config.workspaceMm,
          motionMode: r.config.motionMode
        }, { seeds: [7, 19, 31] });
      }
      state.result = r;
      renderAll();
      if (!r.ok) {
        setControlsEnabled(false);
        setError('标定失败：' + r.message);
        return false;
      }
      setControlsEnabled(true);
      return true;
    }

    function applyScene(id) {
      var found = HEC.scenarioById(id);
      state.sceneId = found.id;
      var note = $('hyeSceneNote');
      if (note) note.textContent = found.note;
      var p = Object.assign({}, found.params);
      syncInputs(p);
      runCalibration(p);
    }

    // ------------------------------------------------------------ 交互
    function inputIds() {
      return ['hyePoseCount', 'hyeValCount', 'hyeNoiseRot', 'hyeNoiseTrans',
        'hyeRotRange', 'hyeWorkspace', 'hyeSeed', 'hyeMode', 'hyeMotion'];
    }

    inputIds().forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', function () {
        if (state.result && !state.invalid) setDirty(true);
      });
      el.addEventListener('change', function () {
        if (id === 'hyeMode' && state.result && !state.invalid) setDirty(true);
      });
    });

    $('hyeScene').addEventListener('change', function () {
      applyScene($('hyeScene').value);
    });

    $('hyeApply').addEventListener('click', function () {
      runCalibration(readInputs());
    });

    $('hyeRecalibrate').addEventListener('click', function () {
      if (!state.result || !state.result.dataset) {
        setError('当前没有可复用的数据集，请先“重新生成并标定”。');
        return;
      }
      var r = HEC.recalibrate(state.result);
      state.result = r;
      state.simCount++;
      setDirty(false);
      renderAll();
      if (r.ok) { setError(''); setControlsEnabled(true); } else { setError('标定失败：' + r.message); setControlsEnabled(false); }
    });

    $('hyeReset').addEventListener('click', function () {
      applyScene(state.sceneId);
    });

    $('hyePrevPose').addEventListener('click', function () {
      if (!state.result || !state.result.dataset) return;
      stopPlay();
      var n = state.result.dataset.G.length;
      state.poseIdx = (state.poseIdx - 1 + n) % n;
      renderScene();
      renderPoseStats();
      renderMatrix('hyeMatrixG', state.result.dataset.G[state.poseIdx]);
      renderMatrix('hyeMatrixC', state.result.dataset.C[state.poseIdx]);
      renderPoseScatter();
    });

    $('hyeNextPose').addEventListener('click', function () {
      if (!state.result || !state.result.dataset) return;
      stopPlay();
      var n = state.result.dataset.G.length;
      state.poseIdx = (state.poseIdx + 1) % n;
      renderScene();
      renderPoseStats();
      renderMatrix('hyeMatrixG', state.result.dataset.G[state.poseIdx]);
      renderMatrix('hyeMatrixC', state.result.dataset.C[state.poseIdx]);
      renderPoseScatter();
    });

    $('hyePlay').addEventListener('click', function () {
      if (state.playing) { stopPlay(); return; }
      if (!state.result || !state.result.dataset || state.invalid) return;
      state.playing = true;
      $('hyePlay').textContent = '暂停';
      state.timerId = global.setInterval(function () {
        if (state.destroyed || !state.playing) { stopPlay(); return; }
        var ds = state.result && state.result.dataset;
        if (!ds) { stopPlay(); return; }
        state.poseIdx = (state.poseIdx + 1) % ds.G.length;
        renderScene();
        renderPoseStats();
        renderMatrix('hyeMatrixG', ds.G[state.poseIdx]);
        renderMatrix('hyeMatrixC', ds.C[state.poseIdx]);
      }, 900);
    });

    function resetView() {
      state.view.yaw = -0.9;
      state.view.pitch = 0.5;
      state.view.zoom = 1;
      renderScene();
      var el = $('hyeViewInfo');
      if (el) el.textContent = '拖拽旋转 · 滚轮缩放';
    }

    $('hyeViewReset').addEventListener('click', resetView);
    $('hyeZoomIn').addEventListener('click', function () {
      state.view.zoom = Math.min(3, state.view.zoom * 1.2);
      renderScene();
    });
    $('hyeZoomOut').addEventListener('click', function () {
      state.view.zoom = Math.max(0.4, state.view.zoom / 1.2);
      renderScene();
    });

    // 三维视角：指针拖拽 + 滚轮缩放 + 方向键
    (function bindSceneView() {
      var svg = $('hyeSceneSvg');
      if (!svg) return;
      var dragging = false;
      var lastX = 0, lastY = 0;
      function onDown(e) {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        if (svg.setPointerCapture && e.pointerId !== undefined) {
          try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        }
      }
      function onMove(e) {
        if (!dragging) return;
        var dx = e.clientX - lastX;
        var dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        state.view.yaw += dx * 0.01;
        state.view.pitch = Math.max(-1.45, Math.min(1.45, state.view.pitch + dy * 0.008));
        renderScene();
      }
      function onUp() { dragging = false; }
      function onWheel(e) {
        e.preventDefault();
        state.view.zoom = Math.max(0.4, Math.min(3, state.view.zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
        renderScene();
      }
      function onKey(e) {
        var handled = true;
        if (e.key === 'ArrowLeft') state.view.yaw -= 0.08;
        else if (e.key === 'ArrowRight') state.view.yaw += 0.08;
        else if (e.key === 'ArrowUp') state.view.pitch = Math.min(1.45, state.view.pitch + 0.08);
        else if (e.key === 'ArrowDown') state.view.pitch = Math.max(-1.45, state.view.pitch - 0.08);
        else if (e.key === '+' || e.key === '=') state.view.zoom = Math.min(3, state.view.zoom * 1.1);
        else if (e.key === '-') state.view.zoom = Math.max(0.4, state.view.zoom / 1.1);
        else handled = false;
        if (handled) {
          e.preventDefault();
          renderScene();
        }
      }
      svg.addEventListener('pointerdown', onDown);
      svg.addEventListener('pointermove', onMove);
      svg.addEventListener('pointerup', onUp);
      svg.addEventListener('pointercancel', onUp);
      svg.addEventListener('pointerleave', onUp);
      svg.addEventListener('wheel', onWheel, { passive: false });
      svg.addEventListener('keydown', onKey);
      state.svgListeners.push({ el: svg, type: 'pointerdown', fn: onDown });
      state.svgListeners.push({ el: svg, type: 'pointermove', fn: onMove });
      state.svgListeners.push({ el: svg, type: 'pointerup', fn: onUp });
      state.svgListeners.push({ el: svg, type: 'pointercancel', fn: onUp });
      state.svgListeners.push({ el: svg, type: 'pointerleave', fn: onUp });
      state.svgListeners.push({ el: svg, type: 'wheel', fn: onWheel });
      state.svgListeners.push({ el: svg, type: 'keydown', fn: onKey });
    })();

    // 坐标点正/反向变换
    function readPoint() {
      var p = [numberOrNaN('hyePointX'), numberOrNaN('hyePointY'), numberOrNaN('hyePointZ')];
      if (p.some(function (v) { return !isFinite(v); })) return null;
      return p;
    }

    $('hyePointFwd').addEventListener('click', function () {
      var out = $('hyePointFwdOut');
      var p = readPoint();
      if (!p) { out.textContent = '正向：坐标必须是有限数值。'; return; }
      if (!state.result || !state.result.X) { out.textContent = '正向：当前没有有效标定结果。'; return; }
      var q = HEC.transformPoint(state.result.X, p);
      out.textContent = '正向 X·p = [' + q.map(function (v) { return v.toFixed(4); }).join(', ') + '] mm';
    });

    $('hyePointInv').addEventListener('click', function () {
      var out = $('hyePointInvOut');
      var p = readPoint();
      if (!p) { out.textContent = '逆向：坐标必须是有限数值。'; return; }
      if (!state.result || !state.result.X) { out.textContent = '逆向：当前没有有效标定结果。'; return; }
      var q = HEC.transformPointInverse(state.result.X, p);
      out.textContent = '逆向 X⁻¹·p = [' + q.map(function (v) { return v.toFixed(4); }).join(', ') + '] mm';
    });

    // 初始化
    _current = state;
    var scene = HEC.scenarioById(state.sceneId);
    var note = $('hyeSceneNote');
    if (note) note.textContent = scene.note;
    $('hyeScene').value = state.sceneId;
    syncInputs(Object.assign({}, scene.params));
    runCalibration(Object.assign({}, scene.params));
  }

  function unmount() {
    if (!_current) return;
    _current.destroyed = true;
    if (_current.timerId) {
      global.clearInterval(_current.timerId);
      _current.timerId = 0;
    }
    (_current.svgListeners || []).forEach(function (item) {
      try { item.el.removeEventListener(item.type, item.fn); } catch (e) { /* 忽略 */ }
    });
    _current.svgListeners = [];
    _current.playing = false;
    _current = null;
  }

  function getState(root) {
    if (!_current || (root && _current.root !== root)) return null;
    var r = _current.result;
    var m = r && r.ok ? r.metrics : null;
    return {
      sceneId: _current.sceneId,
      mode: _current.mode,
      simCount: _current.simCount,
      poseIdx: _current.poseIdx,
      poseCount: r && r.dataset ? r.dataset.G.length : 0,
      playing: _current.playing,
      invalid: _current.invalid,
      dirty: _current.dirty,
      lastError: _current.lastError,
      ok: r ? !!r.ok : false,
      level: r ? r.level : null,
      solved: r ? r.level === 'solved' : false,
      sampleCount: r && r.config ? r.config.poseCount : 0,
      validationCount: r && r.config ? r.config.validationCount : 0,
      rotationErrorDeg: m && m.truthError ? m.truthError.rotationDeg : null,
      translationErrorMm: m && m.truthError ? m.truthError.translationMm : null,
      validationRotDeg: m && m.validation ? m.validation.rotation.mean : null,
      validationTransMm: m && m.validation ? m.validation.translation.mean : null,
      residualRotDeg: m ? m.training.rotationResidual.max : null,
      residualTransMm: m ? m.training.translationResidual.max : null,
      reasons: r ? (r.reasons || []) : [],
      fitVerdict: r && r.quality ? r.quality.verdict : null,
      fitRotationPct: r && r.quality ? r.quality.relativeRotationFit * 100 : null,
      outlierPairs: r && r.quality ? r.quality.outlierPairs : null,
      observability: r && r.observability ? {
        nullDim: r.observability.nullDim,
        extraNull: r.observability.extraNull,
        rotationCondition: r.observability.rotationCondition,
        translationRank: r.observability.translationRank,
        axisCovarianceSpreadDeg: r.observability.axisCovarianceSpreadDeg,
        ambiguousPairs: r.observability.ambiguousPairs
      } : null
    };
  }

  var api = {
    renderPage: renderPage,
    mount: mount,
    unmount: unmount,
    getState: getState
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.HandEyeCalibrationDemo = api;
})(typeof window !== 'undefined' ? window : globalThis);
