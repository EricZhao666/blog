#!/usr/bin/env node
'use strict';
/**
 * Batch 9C-2E：AGV/RGV 动态调度与生产物流仿真实验室验收（真实浏览器）
 */
const path = require('path');
const { chromium, firefox, webkit } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const ROUTE = '/lab/agv-scheduling';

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
    const root = document.getElementById('agvDemoRoot');
    const s = window.AgvSchedulingDemo && root && window.AgvSchedulingDemo.getState(root);
    return !!s && s.simCount > 0;
  }, null, { timeout: timeout || 30000 });
}

function getState(page) {
  return page.evaluate(() => {
    const root = document.getElementById('agvDemoRoot');
    return window.AgvSchedulingDemo ? window.AgvSchedulingDemo.getState(root) : null;
  });
}

async function selectScene(page, id) {
  await page.evaluate(v => {
    const el = document.getElementById('agvScene');
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, id);
  await page.waitForFunction(expected => {
    const root = document.getElementById('agvDemoRoot');
    const s = window.AgvSchedulingDemo && root && window.AgvSchedulingDemo.getState(root);
    return !!s && s.sceneId === expected && !s.invalid;
  }, id, { timeout: 15000 });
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
    // ---------------------------------------------------------------- A1 路由、8 张卡片、9 项互链、控件齐全
    const s1 = await newSession(browser, base);
    const p1 = s1.page;
    const entry = await p1.evaluate(() => ({
      navHref: document.querySelector('.nav-link[href="#/lab/robot-2r"]') ? '#/lab/robot-2r' : null,
      title: document.title,
      links: Array.from(document.querySelectorAll('.lab-links a')).map(a => a.getAttribute('href')),
      current: document.querySelector('.lab-links a[aria-current="page"]') ?
        document.querySelector('.lab-links a[aria-current="page"]').getAttribute('href') : null,
      controls: ['agvLayoutSvg', 'agvPlay', 'agvStep', 'agvResetPlay', 'agvSpeed', 'agvTimeSlider',
        'agvFrameStats', 'agvDecisionBox', 'agvCompareBody', 'agvChartProd', 'agvChartStarved',
        'agvChartEmpty', 'agvTimelineSvg', 'agvEventLog', 'agvScene', 'agvPolicy',
        'agvMachines', 'agvVehicles', 'agvTravel', 'agvLoad', 'agvCycle', 'agvPool',
        'agvBuffer', 'agvDuration', 'agvSeed', 'agvApply', 'agvReset'].every(id => !!document.getElementById(id))
    }));
    check('A1.1 导航「实验」保持原 href，页面标题正确',
      entry.navHref === '#/lab/robot-2r' && /AGV\/RGV 动态调度实验室/.test(entry.title), entry.title);
    check('A1.2 十项实验互链与当前页标注，全部控件齐备',
      entry.links.join(',') === '#/lab,#/lab/robot-2r,#/lab/pid-control,#/lab/oee-analysis,#/lab/spc-analysis,#/lab/kalman-filter,#/lab/path-planning,#/lab/motion-profile,#/lab/agv-scheduling,#/lab/hand-eye-calibration' &&
      entry.current === '#/lab/agv-scheduling' && entry.controls,
      entry.links.join(','));

    await p1.evaluate(() => { location.hash = '#/lab'; });
    await p1.waitForSelector('.lab-hub', { timeout: 20000 });
    const hubCards = await p1.evaluate(() => Array.from(document.querySelectorAll('.lab-hub-card')).map(a => a.getAttribute('href')));
    check('A1.3 #/lab 九张卡片包含 /lab/agv-scheduling 与 /lab/hand-eye-calibration',
      hubCards.join(',') === '#/lab/robot-2r,#/lab/pid-control,#/lab/oee-analysis,#/lab/spc-analysis,#/lab/kalman-filter,#/lab/path-planning,#/lab/motion-profile,#/lab/agv-scheduling,#/lab/hand-eye-calibration',
      hubCards.join(','));

    await p1.evaluate(() => { location.hash = '#/lab/agv-scheduling'; });
    await waitReady(p1);

    // ---------------------------------------------------------------- A2 五个场景与故障/拥堵/守恒
    for (const scId of ['balanced', 'unbalanced', 'fault-recovery', 'dock-congestion', 'limited-pool']) {
      await selectScene(p1, scId);
      const st = await getState(p1);
      const extraOk = (scId === 'fault-recovery' ? st.failedTime > 0 : true) &&
        (scId === 'dock-congestion' ? st.vehicleWaitResourceTime > 0 : true);
      check('A2 场景 ' + scId + ' 仿真完成、可比较、零违规、载具守恒',
        st.completed === true && st.comparable === true &&
        st.hardConstraintViolations === 0 && st.carrierConservationOk && st.totalProduced > 0 && extraOk,
        JSON.stringify({ comp: st.completed, cmp: st.comparable, prod: st.totalProduced, failT: st.failedTime, waitT: st.vehicleWaitResourceTime }));
    }

    // ---------------------------------------------------------------- A2.B 提前终止不可比较状态验证
    const earlyCheck = await p1.evaluate(() => {
      const cmp = window.AgvScheduling.comparePolicies({
        machineCount: 4, vehicleCount: 2, carrierPoolSize: 10, cycleTime: 0.5, travelTime: 1,
        loadUnloadTime: 0.2, replenishTime: 0.2, simDuration: 1000, maxEvents: 60
      });
      return {
        comparable: cmp.comparable,
        incompleteCount: cmp.incompletePolicies.length,
        endT: cmp.results['fixed-cycle'].actualEndTime
      };
    });
    check('A2.B 提前终止策略返回 comparable=false 且截断 actualEndTime',
      earlyCheck.comparable === false && earlyCheck.incompleteCount > 0 && earlyCheck.endT < 1000,
      JSON.stringify(earlyCheck));

    // ---------------------------------------------------------------- A3 三策略切换、评分解释、图表与日志
    await selectScene(p1, 'unbalanced');
    for (const pName of ['fixed-cycle', 'urgent-starvation', 'dynamic-priority']) {
      await p1.selectOption('#agvPolicy', pName);
      await p1.waitForFunction(exp => {
        const s = window.AgvSchedulingDemo.getState(document.getElementById('agvDemoRoot'));
        return s && s.policy === exp;
      }, pName, { timeout: 10000 });
    }
    const uiCheck = await p1.evaluate(() => ({
      dec: document.getElementById('agvDecisionBox').textContent,
      logs: document.querySelectorAll('#agvEventLog li').length,
      tlRects: document.querySelectorAll('#agvTimelineSvg rect').length,
      prodPaths: document.querySelectorAll('#agvChartProd path').length
    }));
    check('A3 三策略切换与评分构成、事件日志、时间线、三曲线渲染正常',
      /评分构成/.test(uiCheck.dec) && uiCheck.logs > 0 && uiCheck.tlRects > 0 && uiCheck.prodPaths === 3,
      JSON.stringify(uiCheck));

    // ---------------------------------------------------------------- A4 参数修改、脏提示、非法失效、恢复
    await p1.fill('#agvPool', '16');
    const stDirty = await getState(p1);
    check('A4.1 修改参数未点重新仿真时标记 dirty 并显示旧参数提示',
      stDirty.dirty === true && !(await p1.isHidden('#agvStaleNotice')));
    await p1.click('#agvApply');
    await p1.waitForFunction(() => {
      const s = window.AgvSchedulingDemo.getState(document.getElementById('agvDemoRoot'));
      return s && !s.dirty && !s.invalid;
    }, null, { timeout: 10000 });

    await p1.fill('#agvMachines', '0');
    await p1.click('#agvApply');
    await p1.waitForFunction(() => {
      const s = window.AgvSchedulingDemo.getState(document.getElementById('agvDemoRoot'));
      return s && s.invalid === true;
    }, null, { timeout: 10000 });
    const stInv = await getState(p1);
    check('A4.2 非法机台数 0 清除结果、显示错误并禁用回放',
      stInv.invalid && /非法/.test(await p1.textContent('#agvError')) && await p1.isDisabled('#agvPlay'));

    await p1.click('#agvReset');
    await p1.waitForFunction(() => {
      const s = window.AgvSchedulingDemo.getState(document.getElementById('agvDemoRoot'));
      return s && !s.invalid && s.totalProduced > 0;
    }, null, { timeout: 10000 });
    check('A4.3 恢复场景后错误清除并恢复有效仿真', !(await p1.isDisabled('#agvPlay')));

    // ---------------------------------------------------------------- A5 回放控制（不修改仿真结果）
    const beforePlay = await getState(p1);
    await p1.click('#agvResetPlay');
    await p1.waitForFunction(() => window.AgvSchedulingDemo.getState(document.getElementById('agvDemoRoot')).frameIdx === 0);
    await p1.click('#agvStep');
    await p1.waitForFunction(() => window.AgvSchedulingDemo.getState(document.getElementById('agvDemoRoot')).frameIdx === 1);
    await p1.selectOption('#agvSpeed', '4');
    await p1.click('#agvPlay');
    await p1.waitForFunction(() => window.AgvSchedulingDemo.getState(document.getElementById('agvDemoRoot')).frameIdx > 1, null, { timeout: 10000 });
    await p1.click('#agvPlay'); // 暂停
    const afterPlay = await getState(p1);
    check('A5 重置/单步/倍速/播放/暂停可用且不修改仿真产量',
      !afterPlay.playing && afterPlay.speed === 4 && afterPlay.totalProduced === beforePlay.totalProduced,
      JSON.stringify({ idx: afterPlay.frameIdx, prod: afterPlay.totalProduced }));

    // ---------------------------------------------------------------- A6 视口、深色主题、键盘无障碍
    for (const [vpName, vp] of [['390', { width: 390, height: 780 }], ['768', { width: 768, height: 900 }], ['1440', { width: 1440, height: 900 }]]) {
      await p1.setViewportSize(vp);
      const ov = await p1.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check('A6.' + vpName + ' 视口无横向溢出', ov <= 1, 'overflow=' + ov);
    }

    const sDark = await newSession(browser, base, { colorScheme: 'dark', viewport: { width: 390, height: 780 } });
    const darkOk = await sDark.page.evaluate(() => {
      const bg = getComputedStyle(document.body).backgroundColor;
      const c = getComputedStyle(document.getElementById('agvModeLabel')).color;
      return bg !== c && document.querySelectorAll('#agvLayoutSvg rect').length > 0;
    });
    check('A6.dark 深色主题下布局与文字对比正常', darkOk);
    await sDark.ctx.close();

    // 快速路由切换不串页
    await p1.evaluate(() => {
      location.hash = '#/lab/agv-scheduling';
      location.hash = '#/lab/motion-profile';
    });
    await p1.waitForSelector('#mpDemoRoot', { timeout: 20000 });
    const noLeak = await p1.evaluate(() => !document.getElementById('agvDemoRoot') && !!document.getElementById('mpDemoRoot'));
    check('A6.rapid 快速路由切换清理旧页面且无未捕获异常', noLeak && s1.errors.length === 0, s1.errors.join(' | ') || 'none');
    await s1.ctx.close();

    // ---------------------------------------------------------------- A7 两个脚本分别加载失败时的降级
    for (const block of ['js/agv-scheduling.js', 'js/agv-scheduling-demo.js']) {
      const ctxF = await browser.newContext();
      await ctxF.route('**/' + block + '*', r => r.abort());
      const pF = await ctxF.newPage();
      await pF.goto(base + PREFIX + '/index.html#' + ROUTE, { waitUntil: 'load', timeout: 30000 });
      await pF.waitForFunction(() => /加载失败|重试/.test((document.getElementById('app') || {}).textContent || ''), null, { timeout: 15000 });
      const msg = await pF.textContent('#app');
      check('A7 ' + block + ' 加载失败显示降级提示', /加载失败/.test(msg) && /重试/.test(msg));
      await ctxF.close();
    }

    // ---------------------------------------------------------------- A8 SW 预热与真实离线重载（必须等待双脚本进入 Cache Storage）
    const sOff = await newSession(browser, base, { sw: true });
    const pOff = sOff.page;
    await pOff.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 25000 });
    const cacheRes = await waitForCachedAssets(pOff, ['/blog/js/agv-scheduling.js', '/blog/js/agv-scheduling-demo.js'], 15000);
    check('A8.1 两个 AGV 调度脚本均已进入 Cache Storage',
      cacheRes.ready && cacheRes.hits['/blog/js/agv-scheduling.js'] && cacheRes.hits['/blog/js/agv-scheduling-demo.js'],
      JSON.stringify(cacheRes.ready ? cacheRes.hits : cacheRes.diag));
    await sOff.ctx.setOffline(true);
    let offlineOk = false;
    try {
      await pOff.reload({ waitUntil: 'load', timeout: 30000 });
      await waitReady(pOff, 20000);
      offlineOk = (await getState(pOff)).totalProduced > 0;
    } catch (e) { offlineOk = false; }
    check('A8.2 真实离线重载 /lab/agv-scheduling 仍可正常计算与展示', offlineOk);
    await sOff.ctx.setOffline(false);
    await sOff.ctx.close();

    // ---------------------------------------------------------------- A9 三引擎（Firefox / WebKit；仅未安装可执行文件时 SKIP）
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
        check('A9.' + bName + ' 引擎启动失败', false, msg.split('\n')[0]);
        continue;
      }
      try {
        const s2 = await newSession(b2, base);
        const st2 = await getState(s2.page);
        check('A9.' + bName + ' 引擎加载并完成公平对照与守恒校验',
          st2.totalProduced > 0 && st2.hardConstraintViolations === 0 && st2.carrierConservationOk && s2.errors.length === 0,
          JSON.stringify({ prod: st2.totalProduced, v: st2.hardConstraintViolations }));
        await s2.ctx.close();
      } catch (e) {
        check('A9.' + bName + ' 引擎测试失败', false, e && e.message);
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
