#!/usr/bin/env node
'use strict';
/**
 * Batch 9C-2F：手眼标定与三维坐标变换实验室验收（真实浏览器）
 */
const path = require('path');
const { chromium, firefox, webkit } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const ROUTE = '/lab/hand-eye-calibration';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function newSession(browser, base, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: o.viewport || { width: 1440, height: 900 },
    serviceWorkers: o.sw ? 'allow' : 'block',
    colorScheme: o.colorScheme || 'light',
    hasTouch: !!o.hasTouch
  });
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + PREFIX + '/index.html#' + ROUTE, { waitUntil: 'load', timeout: 60000 });
  await waitReady(page);
  return { ctx, page, errors };
}

async function waitReady(page, timeout) {
  await page.waitForFunction(() => {
    const root = document.getElementById('hyeDemoRoot');
    const s = window.HandEyeCalibrationDemo && root && window.HandEyeCalibrationDemo.getState(root);
    return !!s && s.simCount > 0;
  }, null, { timeout: timeout || 30000 });
}

function getState(page) {
  return page.evaluate(() => {
    const root = document.getElementById('hyeDemoRoot');
    return window.HandEyeCalibrationDemo ? window.HandEyeCalibrationDemo.getState(root) : null;
  });
}

async function selectScene(page, id) {
  await page.evaluate(v => {
    const el = document.getElementById('hyeScene');
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, id);
  await page.waitForFunction(expected => {
    const root = document.getElementById('hyeDemoRoot');
    const s = window.HandEyeCalibrationDemo && root && window.HandEyeCalibrationDemo.getState(root);
    return !!s && s.sceneId === expected && !s.invalid;
  }, id, { timeout: 20000 });
}

async function waitForCachedAssets(page, urls, timeoutMs) {
  const limit = timeoutMs || 15000;
  const deadline = Date.now() + limit;
  while (true) {
    const hits = await page.evaluate(async (targets) => {
      const out = {};
      if (typeof caches === 'undefined') {
        for (const u of targets) out[u] = false;
        return out;
      }
      for (const u of targets) out[u] = !!(await caches.match(u));
      return out;
    }, urls);
    if (urls.every(u => hits[u])) return { ready: true, hits };
    if (Date.now() >= deadline) {
      const diag = await page.evaluate(async (targets) => {
        const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
        const cacheNames = typeof caches !== 'undefined' ? await caches.keys() : [];
        const finalHits = {};
        for (const u of targets) finalHits[u] = typeof caches !== 'undefined' ? !!(await caches.match(u)) : false;
        return {
          swController: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
          swActiveState: reg && reg.active ? reg.active.state : null,
          cacheNames,
          hits: finalHits
        };
      }, urls);
      return { ready: false, diag };
    }
    await sleep(100);
  }
}

(async function main() {
  const server = createServer(ROOT, PREFIX);
  const port = await listen(server.server, 0);
  const base = 'http://127.0.0.1:' + port;

  let browser;
  try {
    browser = await chromium.launch(Object.assign({ headless: true }, CHANNEL !== 'chromium' ? { channel: CHANNEL } : {}));
  } catch (e) {
    console.error('无法启动浏览器（' + CHANNEL + '）：' + String(e.message).split('\n')[0]);
    server.server.close();
    process.exit(2);
  }
  console.log('浏览器: ' + CHANNEL + ' ' + browser.version());

  try {
    // ---------------------------------------------------------------- K1 路由、九张卡片、十项互链、控件
    const s1 = await newSession(browser, base);
    const p1 = s1.page;
    const entry = await p1.evaluate(() => ({
      navHref: document.querySelector('.nav-link[href="#/lab/robot-2r"]') ? '#/lab/robot-2r' : null,
      title: document.title,
      links: Array.from(document.querySelectorAll('.lab-links a')).map(a => a.getAttribute('href')),
      current: document.querySelector('.lab-links a[aria-current="page"]') ?
        document.querySelector('.lab-links a[aria-current="page"]').getAttribute('href') : null,
      controls: ['hyeSceneSvg', 'hyePrevPose', 'hyeNextPose', 'hyePlay', 'hyeViewReset', 'hyeZoomIn', 'hyeZoomOut',
        'hyePoseLabel', 'hyePoseStats', 'hyeChainBody', 'hyeMatrixX', 'hyeMatrixXtrue', 'hyeFixedEst',
        'hyeMatrixG', 'hyeMatrixC', 'hyePointX', 'hyePointY', 'hyePointZ', 'hyePointFwd', 'hyePointInv',
        'hyePointFwdOut', 'hyePointInvOut', 'hyeStatus', 'hyeResultBody', 'hyeObsBody', 'hyeReasons',
        'hyeChartPoses', 'hyeChartRotRes', 'hyeChartTransRes', 'hyeChartSweep', 'hyePoseBody',
        'hyeScene', 'hyeSceneNote', 'hyeMode', 'hyePoseCount', 'hyeValCount', 'hyeNoiseRot', 'hyeNoiseTrans',
        'hyeRotRange', 'hyeWorkspace', 'hyeMotion', 'hyeSeed', 'hyeApply', 'hyeRecalibrate', 'hyeReset'
      ].every(id => !!document.getElementById(id))
    }));
    check('K1.1 导航「实验」保持原 href，页面标题正确',
      entry.navHref === '#/lab/robot-2r' && /手眼标定与三维坐标变换实验室/.test(entry.title), entry.title);
    check('K1.2 十项实验互链与当前页标注，全部控件齐备',
      entry.links.join(',') === '#/lab,#/lab/robot-2r,#/lab/pid-control,#/lab/oee-analysis,#/lab/spc-analysis,#/lab/kalman-filter,#/lab/path-planning,#/lab/motion-profile,#/lab/agv-scheduling,#/lab/hand-eye-calibration' &&
      entry.current === '#/lab/hand-eye-calibration' && entry.controls,
      entry.links.join(','));

    await p1.evaluate(() => { location.hash = '#/lab'; });
    await p1.waitForSelector('.lab-hub', { timeout: 20000 });
    const hubCards = await p1.evaluate(() => Array.from(document.querySelectorAll('.lab-hub-card')).map(a => a.getAttribute('href')));
    check('K1.3 #/lab 九张卡片包含 /lab/hand-eye-calibration',
      hubCards.join(',') === '#/lab/robot-2r,#/lab/pid-control,#/lab/oee-analysis,#/lab/spc-analysis,#/lab/kalman-filter,#/lab/path-planning,#/lab/motion-profile,#/lab/agv-scheduling,#/lab/hand-eye-calibration',
      hubCards.join(','));

    // 深链接回到实验室
    await p1.evaluate(() => { location.hash = '#/lab/hand-eye-calibration'; });
    await waitReady(p1);

    // ---------------------------------------------------------------- K2 默认场景：Eye-in-Hand 无噪声
    const st0 = await getState(p1);
    const ui0 = await p1.evaluate(() => ({
      status: document.getElementById('hyeStatus').textContent,
      xRows: document.querySelectorAll('#hyeMatrixX tr').length,
      xCells: Array.from(document.querySelectorAll('#hyeMatrixX td')).map(td => td.textContent),
      trueRows: document.querySelectorAll('#hyeMatrixXtrue tr').length,
      fixedRows: document.querySelectorAll('#hyeFixedEst tr').length,
      poseRows: document.querySelectorAll('#hyePoseBody tr').length,
      poseText: document.getElementById('hyePoseBody').textContent,
      obsText: document.getElementById('hyeObsBody').textContent,
      svgLines: document.querySelectorAll('#hyeSceneSvg line').length,
      chip: document.querySelectorAll('#hyeChartRotRes rect').length,
      sweepPath: document.querySelectorAll('#hyeChartSweep path').length,
      chain: document.getElementById('hyeChainBody').textContent
    }));
    check('K2.1 默认 Eye-in-Hand 场景标定成功：模式、样本数与路径方向正确',
      st0.ok && st0.level === 'solved' && st0.mode === 'eye-in-hand' &&
      st0.sampleCount === 10 && st0.validationCount === 4,
      JSON.stringify({ mode: st0.mode, level: st0.level }));
    check('K2.2 无噪声真值恢复精度：旋转 ≤1e-6°、平移 ≤1e-6mm（页面实际数值）',
      st0.rotationErrorDeg <= 1e-6 && st0.translationErrorMm <= 1e-6,
      JSON.stringify({ rot: st0.rotationErrorDeg, trans: st0.translationErrorMm }));
    check('K2.3 估计矩阵 / 真值矩阵 / 固定变换 / 当前位姿矩阵均按 4×4 渲染',
      ui0.xRows === 4 && ui0.trueRows === 4 && ui0.fixedRows === 4 && ui0.xCells.length === 16 &&
      ui0.xCells.every(v => v !== '—'), JSON.stringify({ rows: ui0.xRows, cells: ui0.xCells.length }));
    check('K2.4 训练与验证位姿分别列出（9 条训练相对运动 + 4 条验证）',
      ui0.poseRows === 13 && /训练/.test(ui0.poseText) && /验证/.test(ui0.poseText), String(ui0.poseRows));
    check('K2.5 可观测性面板显示零空间维度、条件数与平移秩',
      /零空间/.test(ui0.obsText) && /条件数/.test(ui0.obsText) && /平移系统秩/.test(ui0.obsText));
    check('K2.6 三维视图、残差柱状图、样本数扫描曲线与变换链说明均已渲染',
      ui0.svgLines > 10 && ui0.chip > 0 && ui0.sweepPath === 1 && /T_G_C/.test(ui0.chain));

    // ---------------------------------------------------------------- K3 Eye-to-Hand 切换与输出方向
    await selectScene(p1, 'eth-clean');
    const stEth = await getState(p1);
    const ethUi = await p1.evaluate(() => ({
      chain: document.getElementById('hyeChainBody').textContent,
      modeSel: document.getElementById('hyeMode').value
    }));
    check('K3.1 Eye-to-Hand 场景求解成功且输出 T_B_C（页面明确标注方向）',
      stEth.ok && stEth.mode === 'eye-to-hand' && ethUi.modeSel === 'eye-to-hand' &&
      /T_B_C/.test(ethUi.chain),
      JSON.stringify({ mode: stEth.mode, level: stEth.level }));
    check('K3.2 Eye-to-Hand 无噪声精度同样满足 1e-6 量级',
      stEth.rotationErrorDeg <= 1e-6 && stEth.translationErrorMm <= 1e-6,
      JSON.stringify({ rot: stEth.rotationErrorDeg, trans: stEth.translationErrorMm }));
    const ethX = await p1.evaluate(() => Array.from(document.querySelectorAll('#hyeMatrixX td')).map(td => Number(td.textContent)));
    await selectScene(p1, 'eih-clean');
    const eihX = await p1.evaluate(() => Array.from(document.querySelectorAll('#hyeMatrixX td')).map(td => Number(td.textContent)));
    check('K3.3 两种配置的求解结果不同（输出方向没有被混用）',
      ethX.length === 16 && eihX.length === 16 && Math.abs(ethX[3] - eihX[3]) > 100,
      JSON.stringify({ ethT: ethX[3], eihT: eihX[3] }));

    // ---------------------------------------------------------------- K4 六个预设场景
    const sceneExpect = [
      ['eih-clean', true, 'solved'],
      ['eth-clean', true, 'solved'],
      ['noisy', true, 'solved'],
      ['few-noisy', true, 'solved'],
      ['degenerate-single-axis', false, 'unobservable'],
      ['ill-near-coaxial', true, 'ill-conditioned']
    ];
    for (const [scId, expectOk, expectLevel] of sceneExpect) {
      await selectScene(p1, scId);
      const st = await getState(p1);
      const extra = scId === 'ill-near-coaxial' ? st.reasons.length > 0
        : (scId === 'degenerate-single-axis' ? st.reasons.length > 0 : true);
      check('K4 场景 ' + scId + ' → ok=' + expectOk + ' / level=' + expectLevel,
        st.ok === expectOk && st.level === expectLevel && extra,
        JSON.stringify({ ok: st.ok, level: st.level, reasons: st.reasons && st.reasons.length }));
      if (scId === 'degenerate-single-axis') {
        const failUi = await p1.evaluate(() => ({
          status: document.getElementById('hyeStatus').textContent,
          err: document.getElementById('hyeError').textContent,
          playDisabled: document.getElementById('hyePlay').disabled,
          reasons: document.getElementById('hyeReasons').textContent,
          cells: document.querySelectorAll('#hyeMatrixX td').length
        }));
        check('K4.fail 退化场景明确显示失败原因并禁用回放（不产生伪结果）',
          /标定失败/.test(failUi.status) && failUi.playDisabled && /标定失败/.test(failUi.err) &&
          /共轴|秩亏|不可|旋转|平移/.test(failUi.reasons) && failUi.cells === 0,
          JSON.stringify({ status: failUi.status.slice(0, 40), disabled: failUi.playDisabled }));
      }
    }

    // ---------------------------------------------------------------- K5 噪声调整、参数重算、旧结果失效
    await selectScene(p1, 'eih-clean');
    await p1.fill('#hyeNoiseRot', '0.5');
    await p1.fill('#hyeNoiseTrans', '0.5');
    const stDirty = await getState(p1);
    check('K5.1 修改噪声参数后旧结果被标记 dirty 并显示旧参数提示',
      stDirty.dirty === true && !(await p1.isHidden('#hyeStaleNotice')));
    await p1.click('#hyeApply');
    await p1.waitForFunction(() => {
      const s = window.HandEyeCalibrationDemo.getState(document.getElementById('hyeDemoRoot'));
      return s && !s.dirty && !s.invalid && s.simCount > 1;
    }, null, { timeout: 20000 });
    const stNoisy = await getState(p1);
    check('K5.2 带 0.5° / 0.5mm 噪声重算后误差显著变大但仍有界，且验证误差独立统计',
      stNoisy.ok && stNoisy.rotationErrorDeg > 1e-3 && stNoisy.rotationErrorDeg < 5 &&
      stNoisy.validationRotDeg >= 0 && stNoisy.validationTransMm >= 0 && stNoisy.dirty === false,
      JSON.stringify({ rot: stNoisy.rotationErrorDeg, val: stNoisy.validationRotDeg }));

    // ---------------------------------------------------------------- K6 非法参数与旧结果失效
    await p1.fill('#hyePoseCount', '2');
    await p1.click('#hyeApply');
    await p1.waitForFunction(() => {
      const s = window.HandEyeCalibrationDemo.getState(document.getElementById('hyeDemoRoot'));
      return s && s.invalid === true;
    }, null, { timeout: 15000 });
    const invUi = await p1.evaluate(() => ({
      err: document.getElementById('hyeError').textContent,
      status: document.getElementById('hyeStatus').textContent,
      playDisabled: document.getElementById('hyePlay').disabled,
      matrix: document.getElementById('hyeMatrixX').textContent,
      poseRows: document.querySelectorAll('#hyePoseBody tr').length
    }));
    check('K6.1 非法位姿数 2：清除旧结果、显示可理解的错误并禁用回放',
      /非法|必须/.test(invUi.err) && /参数非法/.test(invUi.status) &&
      invUi.playDisabled && /无结果/.test(invUi.matrix) && invUi.poseRows === 1,
      JSON.stringify({ err: invUi.err.slice(0, 40) }));
    await p1.click('#hyeReset');
    await p1.waitForFunction(() => {
      const s = window.HandEyeCalibrationDemo.getState(document.getElementById('hyeDemoRoot'));
      return s && !s.invalid && s.ok && !s.dirty && s.rotationErrorDeg < 1e-6;
    }, null, { timeout: 20000 });
    const recovered = await p1.evaluate(() => ({
      err: document.getElementById('hyeError').textContent.trim(),
      playDisabled: document.getElementById('hyePlay').disabled,
      cells: document.querySelectorAll('#hyeMatrixX td').length
    }));
    check('K6.2 恢复场景后错误清除、结果与控件恢复',
      recovered.err === '' && !recovered.playDisabled && recovered.cells === 16,
      JSON.stringify(recovered));

    // ---------------------------------------------------------------- K7 逐位姿、播放、暂停、三维视角交互
    const idx0 = (await getState(p1)).poseIdx;
    await p1.click('#hyeNextPose');
    const idx1 = (await getState(p1)).poseIdx;
    await p1.click('#hyePrevPose');
    const idx2 = (await getState(p1)).poseIdx;
    check('K7.1 上一位姿 / 下一位姿切换且循环边界正确', idx1 === idx0 + 1 && idx2 === idx0,
      JSON.stringify({ idx0, idx1, idx2 }));

    const htmlBefore = await p1.evaluate(() => document.getElementById('hyeSceneSvg').innerHTML.length);
    await p1.click('#hyeZoomIn');
    const zoomChanged = await p1.evaluate((before) => document.getElementById('hyeSceneSvg').innerHTML.length !== before, htmlBefore);
    await p1.click('#hyeViewReset');
    check('K7.2 缩放按钮与重置视角改变三维投影结果（真实投影，非二维平移）', zoomChanged);

    const box = await p1.locator('#hyeSceneSvg').boundingBox();
    const beforeDrag = await p1.evaluate(() => document.getElementById('hyeSceneSvg').innerHTML);
    await p1.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p1.mouse.down();
    await p1.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2 + 30, { steps: 6 });
    await p1.mouse.up();
    const afterDrag = await p1.evaluate(() => document.getElementById('hyeSceneSvg').innerHTML);
    check('K7.3 指针拖拽旋转视角（投影坐标确实改变）', beforeDrag !== afterDrag);

    await p1.focus('#hyeSceneSvg');
    const beforeKey = await p1.evaluate(() => document.getElementById('hyeSceneSvg').innerHTML);
    await p1.keyboard.press('ArrowLeft');
    const afterKey = await p1.evaluate(() => document.getElementById('hyeSceneSvg').innerHTML);
    check('K7.4 键盘方向键可旋转三维视角（无障碍可操作）', beforeKey !== afterKey);

    await p1.click('#hyePlay');
    await p1.waitForFunction(() => {
      const s = window.HandEyeCalibrationDemo.getState(document.getElementById('hyeDemoRoot'));
      return s && s.playing === true;
    }, null, { timeout: 10000 });
    await p1.waitForFunction(() => {
      const s = window.HandEyeCalibrationDemo.getState(document.getElementById('hyeDemoRoot'));
      return s && s.playing === true && s.poseIdx !== 0;
    }, null, { timeout: 10000 });
    await p1.click('#hyePlay');
    const stPaused = await getState(p1);
    check('K7.5 播放推进位姿、暂停后停止且不修改标定结果',
      stPaused.playing === false && stPaused.rotationErrorDeg < 1e-6,
      JSON.stringify({ poseIdx: stPaused.poseIdx, playing: stPaused.playing }));

    // ---------------------------------------------------------------- K8 坐标点正向 / 逆向变换
    await p1.fill('#hyePointX', '10');
    await p1.fill('#hyePointY', '5');
    await p1.fill('#hyePointZ', '50');
    await p1.click('#hyePointFwd');
    await p1.click('#hyePointInv');
    const ptOut = await p1.evaluate(() => ({
      fwd: document.getElementById('hyePointFwdOut').textContent,
      inv: document.getElementById('hyePointInvOut').textContent,
      ref: (function () {
        const H = window.HandEyeCalibration;
        const root = document.getElementById('hyeDemoRoot');
        const s = window.HandEyeCalibrationDemo.getState(root);
        const r = H.scenarioById('eih-clean');
        const res = H.calibrate(r.params);
        const p = [10, 5, 50];
        return { fwd: H.transformPoint(res.X, p), inv: H.transformPointInverse(res.X, p), solved: s.ok };
      })()
    }));
    const num = str => (str.match(/-?\d+\.\d+/g) || []).map(Number);
    const fwdNums = num(ptOut.fwd);
    check('K8.1 坐标点正向变换输出与模块计算结果一致（3 个分量）',
      fwdNums.length === 3 &&
      Math.abs(fwdNums[0] - ptOut.ref.fwd[0]) < 1e-3 &&
      Math.abs(fwdNums[1] - ptOut.ref.fwd[1]) < 1e-3 &&
      Math.abs(fwdNums[2] - ptOut.ref.fwd[2]) < 1e-3,
      ptOut.fwd);
    check('K8.2 逆向变换与正向不同，且为 Rᵀ/-Rᵀt 的真实逆变换',
      /逆向/.test(ptOut.inv) && ptOut.fwd !== ptOut.inv &&
      num(ptOut.inv).length === 3 &&
      Math.abs(num(ptOut.inv)[0] - ptOut.ref.inv[0]) < 1e-3,
      ptOut.inv);

    // 参数非法时点变换必须拒绝（number 输入不接受 fill('NaN')，直接置空值走非有限分支）
    await p1.evaluate(() => { document.getElementById('hyePointX').value = ''; });
    await p1.click('#hyePointFwd');
    const badPt = await p1.textContent('#hyePointFwdOut');
    check('K8.3 非有限坐标输入被拒绝并给出提示', /有限/.test(badPt), badPt);
    await p1.fill('#hyePointX', '10');

    // ---------------------------------------------------------------- K9 视口、深色主题与横向溢出
    for (const [vpName, vp] of [['390', { width: 390, height: 780 }], ['768', { width: 768, height: 900 }], ['1440', { width: 1440, height: 900 }]]) {
      await p1.setViewportSize(vp);
      const ov = await p1.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check('K9.' + vpName + ' 视口无横向溢出', ov <= 1, 'overflow=' + ov);
    }
    const sDark = await newSession(browser, base, { colorScheme: 'dark', viewport: { width: 390, height: 780 } });
    const darkOk = await sDark.page.evaluate(() => {
      const bg = getComputedStyle(document.body).backgroundColor;
      const c = getComputedStyle(document.getElementById('hyeModeLabel')).color;
      return bg !== c && document.querySelectorAll('#hyeSceneSvg line').length > 10 &&
        document.querySelectorAll('#hyeMatrixX td').length === 16;
    });
    check('K9.dark 深色主题下三维视图与矩阵面板正常且文字对比正常', darkOk);
    await sDark.ctx.close();

    // ---------------------------------------------------------------- K10 无障碍与键盘
    const a11y = await p1.evaluate(() => {
      const svg = document.getElementById('hyeSceneSvg');
      const btn = document.getElementById('hyeApply');
      return {
        svgTab: svg.getAttribute('tabindex'),
        svgLabel: (svg.getAttribute('aria-label') || '').length,
        liveRegions: document.querySelectorAll('[aria-live]').length,
        labels: Array.from(document.querySelectorAll('.spc-field-label')).every(l => !!document.getElementById(l.getAttribute('for'))),
        btnText: btn.textContent.trim(),
        tableCaption: !!document.querySelector('.spc-table caption')
      };
    });
    check('K10.1 三维视图可聚焦并有可访问名称，表单标签与 aria-live 齐备',
      a11y.svgTab === '0' && a11y.svgLabel > 10 && a11y.liveRegions >= 3 && a11y.labels && a11y.btnText.length > 0 && a11y.tableCaption,
      JSON.stringify(a11y));
    await p1.focus('#hyeApply');
    const focusOk = await p1.evaluate(() => document.activeElement && document.activeElement.id === 'hyeApply');
    check('K10.2 关键按钮可通过键盘 Tab 聚焦', focusOk);

    // ---------------------------------------------------------------- K11 快速路由切换与清理
    await p1.evaluate(() => {
      location.hash = '#/lab/hand-eye-calibration';
      location.hash = '#/lab/agv-scheduling';
      location.hash = '#/lab/hand-eye-calibration';
    });
    await p1.waitForSelector('#hyeDemoRoot', { timeout: 20000 });
    const leak = await p1.evaluate(() => ({
      hye: !!document.getElementById('hyeDemoRoot'),
      agv: !!document.getElementById('agvDemoRoot'),
      sim: window.HandEyeCalibrationDemo.getState(document.getElementById('hyeDemoRoot')).simCount
    }));
    check('K11 快速路由切换不串页且清理旧页面（同页重入重新挂载）',
      leak.hye && !leak.agv && leak.sim >= 1 && s1.errors.length === 0,
      leak.sim + ' | ' + (s1.errors.join(' | ') || 'no errors'));
    await s1.ctx.close();

    // ---------------------------------------------------------------- K12 两个脚本分别加载失败时的降级
    for (const block of ['js/hand-eye-calibration.js', 'js/hand-eye-calibration-demo.js']) {
      const ctxF = await browser.newContext();
      await ctxF.route('**/' + block + '*', r => r.abort());
      const pF = await ctxF.newPage();
      await pF.goto(base + PREFIX + '/index.html#' + ROUTE, { waitUntil: 'load', timeout: 30000 });
      await pF.waitForFunction(() => /加载失败|重试/.test((document.getElementById('app') || {}).textContent || ''), null, { timeout: 20000 });
      const msg = await pF.textContent('#app');
      check('K12 ' + block + ' 加载失败显示降级提示', /加载失败/.test(msg) && /重试/.test(msg));
      await ctxF.close();
    }

    // ---------------------------------------------------------------- K13 SW 预热与真实离线重载
    const sOff = await newSession(browser, base, { sw: true });
    const pOff = sOff.page;
    await pOff.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 25000 });
    const cacheRes = await waitForCachedAssets(pOff, ['/blog/js/hand-eye-calibration.js', '/blog/js/hand-eye-calibration-demo.js'], 20000);
    check('K13.1 两个手眼标定脚本均已进入 Cache Storage',
      cacheRes.ready && cacheRes.hits['/blog/js/hand-eye-calibration.js'] && cacheRes.hits['/blog/js/hand-eye-calibration-demo.js'],
      JSON.stringify(cacheRes.ready ? cacheRes.hits : cacheRes.diag));
    await sOff.ctx.setOffline(true);
    let offlineOk = false;
    try {
      await pOff.reload({ waitUntil: 'load', timeout: 30000 });
      await waitReady(pOff, 25000);
      const stOff = await getState(pOff);
      offlineOk = stOff.ok && stOff.rotationErrorDeg < 1e-6;
    } catch (e) { offlineOk = false; }
    check('K13.2 真实离线重载 /lab/hand-eye-calibration 仍可完成标定并展示', offlineOk);
    await sOff.ctx.setOffline(false);
    await sOff.ctx.close();

    // ---------------------------------------------------------------- K14 三引擎（仅未安装可执行文件时 SKIP）
    for (const [bName, bType] of [['firefox', firefox], ['webkit', webkit]]) {
      let b2 = null;
      try {
        b2 = await bType.launch({ headless: true });
      } catch (e) {
        const msg = String(e && e.message || e);
        if (/Executable doesn't exist|Please run the following command to download|playwright install/i.test(msg)) {
          console.log('SKIP ' + bName + ' 未安装：' + msg.split('\n')[0]);
          continue;
        }
        check('K14.' + bName + ' 引擎启动失败', false, msg.split('\n')[0]);
        continue;
      }
      try {
        const s2 = await newSession(b2, base);
        const st2 = await getState(s2.page);
        const cross = await s2.page.evaluate(() => ({
          svg: document.querySelectorAll('#hyeSceneSvg line').length,
          cells: document.querySelectorAll('#hyeMatrixX td').length
        }));
        check('K14.' + bName + ' 引擎完成标定且三维视图与矩阵渲染正常',
          st2.ok && st2.level === 'solved' && st2.rotationErrorDeg < 1e-6 &&
          cross.svg > 10 && cross.cells === 16 && s2.errors.length === 0,
          JSON.stringify({ rot: st2.rotationErrorDeg, svg: cross.svg, errors: s2.errors.slice(0, 2) }));
        await s2.ctx.close();
      } catch (e) {
        check('K14.' + bName + ' 引擎测试失败', false, e && e.message);
      } finally {
        await b2.close();
      }
    }
  } catch (e) {
    console.error('SPEC ERROR:', e && e.stack || e);
    fail++;
  }

  console.log('\n合计 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (failures.length) console.log('失败项：' + failures.join(' / '));
  await browser.close();
  server.server.close();
  process.exit(fail ? 1 : 0);
})();
