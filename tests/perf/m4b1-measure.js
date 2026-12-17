#!/usr/bin/env node
'use strict';
/**
 * M4B-1：首屏性能、按需加载与 SW 预热对照测量。
 *
 * 仅测量、不修改业务代码。使用真实 Chromium，通过 HTTP 观测探针记录
 * 页面资源与 Service Worker 内部请求（含后台预热），同时采集 Resource Timing、
 * FCP/LCP/CLS/长任务、文章可见/可点击、首次搜索、SW 注册/安装/激活/预热完成时间。
 *
 * 用法：
 *   node tests/perf/m4b1-measure.js --phase baseline --repeat 5
 *   node tests/perf/m4b1-measure.js --phase optimized --repeat 5
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium, devices } = require('playwright');
const { createServer, listen } = require('../browser/helpers/server');
const { createShapingProxy, listen: listenProxy } = require('./net-throttle');
const { createProbe, listen: listenProbe } = require('./http-probe');

let ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const HOME = PREFIX + '/';
const THIRD_PARTY_BLOCK = ['*giscus.app*'];
const OUT_ROOT = path.join(ROOT, 'docs', 'maintenance', 'm4b1-initial-load');
const SETTLE_AFTER_LOAD_MS = 600;
const WARM_MAX_WAIT_MS = 25000;

function parseArgs(argv) {
  const a = {
    phase: 'baseline',
    repeat: 5,
    routeRepeat: null,
    configs: ['desktop', 'mobile-slow'],
    scenarios: ['cold-home', 'warm-home', 'cold-post-deeplink', 'home-to-post',
      'first-search', 'first-tech-nav', 'first-graph', 'first-lab'],
    outDir: OUT_ROOT,
    channel: process.env.PW_CHANNEL || 'chrome',
    port: 8237,
    proxyPort: 8238,
    probePort: 8239,
    root: null,
    quiet: false
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error('缺少参数值: ' + k);
      return v;
    };
    if (k === '--phase') a.phase = next();
    else if (k === '--repeat') a.repeat = Math.max(1, Number(next()));
    else if (k === '--route-repeat') a.routeRepeat = Math.max(1, Number(next()));
    else if (k === '--configs') a.configs = next().split(',').map(s => s.trim());
    else if (k === '--scenarios') a.scenarios = next().split(',').map(s => s.trim());
    else if (k === '--out-dir') a.outDir = path.resolve(ROOT, next());
    else if (k === '--channel') a.channel = next();
    else if (k === '--port') a.port = Number(next());
    else if (k === '--proxy-port') a.proxyPort = Number(next());
    else if (k === '--probe-port') a.probePort = Number(next());
    else if (k === '--root') a.root = next();
    else if (k === '--quiet') a.quiet = true;
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error('未知参数: ' + k);
  }
  return a;
}

const r2 = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : null);

function statsOf(values) {
  const v = values.filter(x => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { n: 0, median: null, min: null, max: null, spread: null, spreadPct: null };
  const n = v.length;
  const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  return {
    n,
    median: r2(median),
    min: r2(v[0]),
    max: r2(v[n - 1]),
    spread: r2(v[n - 1] - v[0]),
    spreadPct: median ? r2(((v[n - 1] - v[0]) / median) * 100) : null
  };
}

function parseSwAssets() {
  const src = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const readList = name => {
    const m = new RegExp('const ' + name + '\\s*=\\s*\\[([\\s\\S]*?)\\];').exec(src);
    if (!m) return [];
    const out = [];
    const re = /'\.\/([^']*)'/g;
    let x;
    while ((x = re.exec(m[1]))) out.push('/' + x[1]);
    return out;
  };
  const ver = /CACHE_VERSION\s*=\s*'([^']+)'/.exec(src);
  return {
    cacheVersion: ver ? ver[1] : null,
    required: readList('REQUIRED_ASSETS'),
    optionalCore: readList('OPTIONAL_CORE'),
    optional: readList('OPTIONAL_ASSETS'),
    firstScreen: readList('FIRST_SCREEN_ASSETS').map(x => x.indexOf('/') === 0 ? x : '/' + x)
  };
}

function longestPost() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'data.js'), 'utf8');
  const fn = new Function(src + '\nreturn { POSTS: POSTS, USER_POSTS: typeof USER_POSTS === "undefined" ? [] : USER_POSTS };');
  const { POSTS, USER_POSTS } = fn();
  const all = POSTS.concat(USER_POSTS || []);
  all.forEach(p => {
    if (typeof p.content === 'string') return;
    const f = path.join(ROOT, 'data', 'posts', p.id + '.md');
    if (fs.existsSync(f)) p.content = fs.readFileSync(f, 'utf8');
  });
  const sorted = all.slice().sort((a, b) => (b.content || '').length - (a.content || '').length);
  return { id: sorted[0].id, title: sorted[0].title, chars: (sorted[0].content || '').length };
}

const INIT_SCRIPT = `(() => {
  if (window.__m4b1) return;
  const round = v => Math.round(v * 100) / 100;
  const st = window.__m4b1 = {
    lcp: null, lcpTag: null, lcpText: null, lcpSize: null,
    shifts: [], longTasks: [], errors: [],
    firstCardAt: null,
    sw: { registerCalled: null, regResolved: null, installed: null, activating: null, activated: null, controllerAt: null }
  };
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        st.lcp = round(e.startTime);
        if (e.element) {
          st.lcpTag = e.element.tagName + (e.element.className ? '.' + String(e.element.className).split(' ')[0] : '');
          st.lcpText = (e.element.textContent || '').trim().slice(0, 50);
        }
        st.lcpSize = e.size;
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch (e) { st.errors.push('lcp: ' + e.message); }
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) st.shifts.push({ t: round(e.startTime), v: e.value });
    }).observe({ type: 'layout-shift', buffered: true });
  } catch (e) { st.errors.push('cls: ' + e.message); }
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) st.longTasks.push({ start: round(e.startTime), dur: round(e.duration) });
    }).observe({ type: 'longtask', buffered: true });
  } catch (e) { st.errors.push('longtask: ' + e.message); }
  try {
    const mo = new MutationObserver(() => {
      if (st.firstCardAt != null) return;
      const card = document.querySelector('#app .article-card');
      if (card) { st.firstCardAt = round(performance.now()); mo.disconnect(); }
    });
    mo.observe(document, { childList: true, subtree: true });
  } catch (e) { st.errors.push('firstCard: ' + e.message); }
  if (navigator.serviceWorker && navigator.serviceWorker.register) {
    const orig = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = function () {
      st.sw.registerCalled = round(performance.now());
      const p = orig.apply(null, arguments);
      p.then(reg => {
        st.sw.regResolved = round(performance.now());
        const watch = w => {
          if (!w) return;
          const rec = () => {
            const t = round(performance.now());
            if (w.state === 'installed') st.sw.installed = st.sw.installed == null ? t : Math.min(st.sw.installed, t);
            if (w.state === 'activating') st.sw.activating = st.sw.activating == null ? t : Math.min(st.sw.activating, t);
            if (w.state === 'activated') st.sw.activated = st.sw.activated == null ? t : Math.min(st.sw.activated, t);
          };
          rec();
          w.addEventListener('statechange', rec);
        };
        watch(reg.installing);
        watch(reg.waiting);
        watch(reg.active);
      }).catch(() => {});
      return p;
    };
  }
})();`;

function snapshotFn() {
  const st = window.__m4b1 || {};
  const navE = performance.getEntriesByType('navigation')[0] || null;
  const paints = {};
  performance.getEntriesByType('paint').forEach(e => { paints[e.name] = Math.round(e.startTime * 100) / 100; });
  const res = performance.getEntriesByType('resource').map(e => ({
    url: e.name.indexOf(location.origin) === 0 ? e.name.slice(location.origin.length) : e.name,
    type: e.initiatorType || '',
    start: Math.round(e.startTime * 100) / 100,
    dur: Math.round(e.duration * 100) / 100,
    transfer: e.transferSize || 0,
    encoded: e.encodedBodySize || 0
  }));
  const shifts = (st.shifts || []).slice().sort((a, b) => a.t - b.t);
  const windows = [];
  let win = null;
  for (const s of shifts) {
    if (!win || s.t - win.last > 1000 || s.t - win.start > 5000) {
      win = { start: s.t, last: s.t, value: s.v };
      windows.push(win);
    } else { win.last = s.t; win.value += s.v; }
  }
  const cls = windows.reduce((m, w) => Math.max(m, w.value), 0);
  const loadEnd = navE ? navE.loadEventEnd : 0;
  const lt = (st.longTasks || []);
  let tbt = 0, ltMax = 0;
  lt.forEach(t => {
    if (t.start + t.dur > loadEnd + 2000) return;
    tbt += Math.max(0, t.dur - 50);
    ltMax = Math.max(ltMax, t.dur);
  });
  const app = document.getElementById('app');
  const card = document.querySelector('#app .article-card');
  const cardLink = document.querySelector('#app .article-card a, #app .article-card[data-href]');
  const body = document.querySelector('#app .article-detail-body');
  let cardClickable = false;
  if (cardLink) {
    const r = cardLink.getBoundingClientRect();
    cardClickable = r.width > 10 && r.height > 10;
  }
  return {
    nav: navE ? {
      ttfb: Math.round((navE.responseStart - navE.startTime) * 100) / 100,
      dcl: Math.round((navE.domContentLoadedEventEnd - navE.startTime) * 100) / 100,
      load: Math.round((navE.loadEventEnd - navE.startTime) * 100) / 100,
      duration: Math.round(navE.duration * 100) / 100
    } : null,
    paints,
    lcp: st.lcp == null ? null : st.lcp,
    lcpTag: st.lcpTag || null,
    lcpText: st.lcpText || null,
    cls: Math.round(cls * 10000) / 10000,
    longTasks: { count: lt.length, maxMs: r2js(ltMax), tbtMs: r2js(tbt) },
    firstCardAt: st.firstCardAt == null ? null : st.firstCardAt,
    firstCardClickable: cardClickable,
    hasArticleBody: !!body,
    articleChars: body ? body.textContent.length : 0,
    appTextLen: app ? app.textContent.length : 0,
    sw: st.sw || {},
    controller: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
    resources: res,
    title: document.title
  };
  function r2js(v) { return Math.round(v * 100) / 100; }
}

async function waitWarmSettle(page, probe, optionalSet, markBefore, maxMs) {
  const t0 = Date.now();
  let lastCount = -1;
  let lastChange = Date.now();
  for (;;) {
    if (Date.now() - t0 > maxMs) return { completed: false, waitedMs: Date.now() - t0 };
    await page.waitForTimeout(150);
    const recs = probe.since(markBefore);
    const optPaths = new Set(recs.filter(r => optionalSet.has(normPath(r.path))).map(r => normPath(r.path)));
    const inFlight = recs.filter(r => r.end == null).length;
    const cnt = recs.length + ':' + optPaths.size;
    if (cnt !== lastCount) { lastCount = cnt; lastChange = Date.now(); }
    else if (inFlight === 0 && Date.now() - lastChange > 500) {
      // 再确认 CACHE_RT 中已落盘的可选集数量
      const cached = await page.evaluate(async (opts) => {
        try {
          const names = await caches.keys();
          const rt = names.find(n => n.indexOf('blog-rt-') === 0);
          if (!rt) return { rt: null, present: 0, total: opts.length };
          const c = await caches.open(rt);
          const keys = (await c.keys()).map(r => '/' + new URL(r.url).pathname.replace(/^\/blog\//, ''));
          let present = 0;
          opts.forEach(u => { if (keys.indexOf(u) !== -1) present++; });
          return { rt, present, total: opts.length };
        } catch (e) { return { error: e.message }; }
      }, Array.from(optionalSet));
      if (cached && cached.total && cached.present >= cached.total) {
        return { completed: true, waitedMs: Date.now() - t0, cached };
      }
      // M4B-1：SW install/activate 阶段在整形链路上可能连续数秒没有新的探测记录，
      // 过短的静默判定会把仍在安装中的预热误判为 stalled；放宽到 12s。
      if (Date.now() - lastChange > 12000) {
        return { completed: false, waitedMs: Date.now() - t0, cached, stalled: true };
      }
    }
  }
}

function normPath(p) {
  p = String(p || '').split('?')[0];
  return p.indexOf(PREFIX + '/') === 0 ? p.slice(PREFIX.length) : p;
}

function classifyRecords(recs, markBefore, pagePaths, optionalSet, loadEndMs) {
  const list = recs.map(r => {
    const p = normPath(r.path);
    const startMs = r.end == null ? null : Math.round((r.start - markBefore) * 10) / 10;
    const endMs = r.end == null ? null : Math.round((r.end - markBefore) * 10) / 10;
    const isOptional = optionalSet.has(p);
    const phase = (endMs != null && loadEndMs != null && startMs != null && startMs <= loadEndMs + 60) ? 'during-load' : (isOptional ? 'sw-background' : 'after-load');
    return { path: p, status: r.status, bytes: r.bytes, startMs, endMs, optional: isOptional, pageResource: pagePaths.has(p), phase };
  });
  // 并发峰值
  let peak = 0;
  const events = [];
  list.forEach(r => {
    if (r.startMs == null || r.endMs == null) return;
    events.push({ t: r.startMs, d: 1 });
    events.push({ t: r.endMs, d: -1 });
  });
  events.sort((a, b) => a.t - b.t || a.d - b.d);
  let cur = 0;
  events.forEach(e => { cur += e.d; if (cur > peak) peak = cur; });
  // 重复下载（同一路径出现多次）
  const byPath = {};
  list.forEach(r => { (byPath[r.path] = byPath[r.path] || []).push(r); });
  const duplicates = Object.keys(byPath).filter(p => byPath[p].length > 1).map(p => ({
    path: p, count: byPath[p].length, bytes: byPath[p].reduce((s, x) => s + x.bytes, 0)
  })).sort((a, b) => b.bytes - a.bytes);
  const sum = (arr, f) => Math.round(arr.reduce((s, x) => s + (f ? f(x) : 0), 0));
  const optionalRecs = list.filter(r => r.optional);
  return {
    requests: list.length,
    bytes: sum(list, x => x.bytes),
    optionalRequests: optionalRecs.length,
    optionalBytes: sum(optionalRecs, x => x.bytes),
    beforeLoadRequests: list.filter(r => r.phase === 'during-load' || (r.startMs != null && r.startMs <= loadEndMs + 60)).length,
    afterLoadRequests: list.filter(r => r.startMs != null && r.startMs > loadEndMs + 60).length,
    concurrencyPeak: peak,
    duplicates,
    list
  };
}

async function runScenario(scenario, config, ctxDeps, rep) {
  const { browser, baseUrl, probe, state, swAssets, post, keyword, shotsDir, phase } = ctxDeps;
  const bag = { errors: [] };
  const context = await browser.newContext(config.contextOptions);
  await context.addInitScript({ content: INIT_SCRIPT });
  let sample = { scenario, config: config.id, rep, ok: false, error: null, metrics: {}, errors: [] };
  let page;
  try {
    page = await context.newPage();
    page.on('pageerror', e => bag.errors.push('pageerror: ' + String(e.message || e).slice(0, 200)));
    page.on('console', m => { if (m.type() === 'error') bag.errors.push('console: ' + m.text().slice(0, 200)); });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    if (config.cpuThrottle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: config.cpuThrottle });
    try {
      await cdp.send('Network.enable');
      await cdp.send('Network.setBlockedURLs', { urls: THIRD_PARTY_BLOCK });
    } catch (e) { /* ignore */ }

    const navStartWall = Date.now();
    const markBefore = probe.mark();
    let routeInfo = null;

    if (scenario === 'cold-home') {
      await page.goto(baseUrl + HOME, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
      const warm = await waitWarmSettle(page, probe, new Set(swAssets.optional), markBefore, WARM_MAX_WAIT_MS);
      routeInfo = { kind: 'cold-home', warm };
    } else if (scenario === 'warm-home') {
      // 先在同一上下文完成一次安装+预热，再整页重载测量热启动
      const warmMark = probe.mark();
      await page.goto(baseUrl + HOME, { waitUntil: 'load', timeout: 60000 });
      await waitWarmSettle(page, probe, new Set(swAssets.optional), warmMark, WARM_MAX_WAIT_MS);
      await page.waitForTimeout(300);
      const mark2 = probe.mark();
      const nav2Wall = Date.now();
      await page.reload({ waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
      // 用 reload 的 mark 重新计算网络（覆盖外层 markBefore 变量）
      sample._markBefore = mark2;
      sample._navWall = nav2Wall;
      routeInfo = { kind: 'warm-home' };
    } else if (scenario === 'cold-post-deeplink') {
      await page.goto(baseUrl + HOME + '#/post/' + post.id, { waitUntil: 'load', timeout: 60000 });
      // 正文可见 + 可点击
      await page.waitForFunction(() => {
        const b = document.querySelector('#app .article-detail-body');
        return b && b.textContent.trim().length > 200;
      }, null, { timeout: 45000 });
      routeInfo = await page.evaluate(() => {
        const b = document.querySelector('#app .article-detail-body');
        const link = document.querySelector('#app .article-detail-body a');
        const clickable = !!link && link.getBoundingClientRect().width > 8;
        return { readyAt: Math.round(performance.now() * 100) / 100, chars: b ? b.textContent.length : 0, linkClickable: clickable };
      });
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
      routeInfo.warm = await waitWarmSettle(page, probe, new Set(swAssets.optional), markBefore, WARM_MAX_WAIT_MS);
    } else if (scenario === 'home-to-post') {
      await page.goto(baseUrl + HOME, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(300);
      routeInfo = await page.evaluate(async (id) => {
        const t0 = performance.now();
        location.hash = '#/post/' + encodeURIComponent(id);
        const deadline = t0 + 30000;
        while (performance.now() < deadline) {
          const b = document.querySelector('#app .article-detail-body');
          if (b && b.textContent.trim().length > 200) {
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const link = b.querySelector('a');
            return {
              readyMs: Math.round((performance.now() - t0) * 100) / 100,
              renderMs: Math.round((performance.now() - t0) * 100) / 100,
              chars: b.textContent.length,
              linkClickable: !!link && link.getBoundingClientRect().width > 8
            };
          }
          await new Promise(r => setTimeout(r, 20));
        }
        return { error: 'timeout' };
      }, post.id);
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
    } else if (scenario === 'first-search') {
      await page.goto(baseUrl + HOME, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(300);
      routeInfo = await page.evaluate(async (kw) => {
        const input = document.getElementById('searchInput');
        if (!input) return { error: 'no #searchInput' };
        const t0 = performance.now();
        input.focus();
        input.value = kw;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const deadline = t0 + 30000;
        let firstTextAt = null;
        let finalAt = null;
        while (performance.now() < deadline) {
          const root = document.querySelector('[data-search-root]');
          const txt = root ? root.textContent : '';
          const countEl = document.querySelector('.search-results-count');
          const countText = countEl ? countEl.textContent : '';
          if (firstTextAt == null && txt.length > 50 && /\d/.test(countText)) firstTextAt = performance.now();
          if (firstTextAt != null && txt.length > 200 && !/正在加载/.test(txt)) {
            const statusEls = document.querySelectorAll('.search-source-status-item');
            if (!statusEls.length || !document.querySelector('.search-source-loading')) {
              finalAt = performance.now();
              break;
            }
          }
          await new Promise(r => setTimeout(r, 30));
        }
        return {
          firstResultMs: firstTextAt == null ? null : Math.round((firstTextAt - t0) * 100) / 100,
          finalResultMs: finalAt == null ? null : Math.round((finalAt - t0) * 100) / 100,
          resultCountText: (document.querySelector('.search-results-count') || {}).textContent || null,
          hasResults: document.querySelectorAll('[data-search-result]').length
        };
      }, keyword);
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
    } else if (scenario === 'first-tech-nav') {
      await page.goto(baseUrl + HOME, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(300);
      routeInfo = await page.evaluate(async () => {
        const t0 = performance.now();
        location.hash = '#/tech';
        const deadline = t0 + 30000;
        while (performance.now() < deadline) {
          const el = document.querySelector('#app .tn-root, #app .tech-nav, #app [data-tn-series]');
          if (el && el.textContent.trim().length > 50) {
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            return { readyMs: Math.round((performance.now() - t0) * 100) / 100, textLen: el.textContent.length };
          }
          await new Promise(r => setTimeout(r, 20));
        }
        return { error: 'timeout', textLen: (document.getElementById('app') || {}).textContent.length };
      });
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
    } else if (scenario === 'first-graph') {
      await page.goto(baseUrl + HOME, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(300);
      routeInfo = await page.evaluate(async () => {
        const t0 = performance.now();
        location.hash = '#/graph';
        const deadline = t0 + 30000;
        while (performance.now() < deadline) {
          const svg = document.querySelector('#graphRoot .graph-svg, #graphRoot .graph-node');
          if (svg) {
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            return { readyMs: Math.round((performance.now() - t0) * 100) / 100, nodes: document.querySelectorAll('#graphRoot .graph-node').length };
          }
          await new Promise(r => setTimeout(r, 20));
        }
        return { error: 'timeout', html: (document.getElementById('graphRoot') || {}).innerText || '' };
      });
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
    } else if (scenario === 'first-lab') {
      await page.goto(baseUrl + HOME, { waitUntil: 'load', timeout: 60000 });
      await page.waitForTimeout(300);
      routeInfo = await page.evaluate(async () => {
        const t0 = performance.now();
        location.hash = '#/lab/robot-2r';
        const deadline = t0 + 30000;
        while (performance.now() < deadline) {
          const stage = document.querySelector('#robotStage');
          if (stage && stage.getBoundingClientRect().width > 50) {
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            return { readyMs: Math.round((performance.now() - t0) * 100) / 100, stage: true };
          }
          await new Promise(r => setTimeout(r, 20));
        }
        return { error: 'timeout', text: (document.getElementById('app') || {}).innerText.slice(0, 100) };
      });
      await page.waitForTimeout(SETTLE_AFTER_LOAD_MS);
    }

    const snap = await page.evaluate(snapshotFn);
    const markUsed = sample._markBefore != null ? sample._markBefore : markBefore;
    const pagePaths = new Set(snap.resources.map(r => normPath(r.url)));
    const recs = probe.since(markUsed);
    const network = classifyRecords(recs, markUsed, pagePaths, new Set(swAssets.optional), snap.nav ? snap.nav.load : null);
    const optEnds = recs.filter(r => new Set(swAssets.optional).has(normPath(r.path)))
      .map(r => r.end).filter(v => typeof v === 'number');
    const warmLastEndMs = optEnds.length ? Math.round((Math.max.apply(null, optEnds) - markUsed) * 10) / 10 : null;
    // 截图证据（每个场景/配置/阶段保留首轮）
    let screenshot = null;
    if (rep === 1 && shotsDir) {
      fs.mkdirSync(shotsDir, { recursive: true });
      screenshot = path.join(shotsDir, `${phase}-${scenario}-${config.id}.png`);
      await page.screenshot({ path: screenshot });
      screenshot = path.relative(process.cwd(), screenshot).replace(/\\/g, '/');
    }
    const totalEncoded = snap.resources.reduce((s, r) => s + (r.encoded || 0), 0);
    const jsResources = snap.resources.filter(r => /\.js(\?|$)/.test(r.url.split('?')[0]));
    const jsonResources = snap.resources.filter(r => /\.(json|md)(\?|$)/.test(r.url.split('?')[0]));
    const cssResources = snap.resources.filter(r => /\.css(\?|$)/.test(r.url.split('?')[0]));
    const imgResources = snap.resources.filter(r => /\.(png|jpg|jpeg|svg|webp|ico)(\?|$)/.test(r.url.split('?')[0]));
    const foregroundRes = snap.resources.filter(r => {
      const p = normPath(r.url);
      return !new Set(swAssets.optional).has(p);
    });
    sample.metrics = {
      ttfbMs: snap.nav ? snap.nav.ttfb : null,
      dclMs: snap.nav ? snap.nav.dcl : null,
      loadMs: snap.nav ? snap.nav.load : null,
      fcpMs: snap.paints['first-contentful-paint'] == null ? null : snap.paints['first-contentful-paint'],
      lcpMs: snap.lcp,
      cls: snap.cls,
      longTaskCount: snap.longTasks.count,
      longTaskMaxMs: snap.longTasks.maxMs,
      tbtMs: snap.longTasks.tbtMs,
      firstCardMs: snap.firstCardAt,
      firstCardClickable: snap.firstCardClickable,
      hasArticleBody: snap.hasArticleBody,
      articleChars: snap.articleChars,
      routeReadyMs: routeInfo && routeInfo.readyMs != null ? routeInfo.readyMs : null,
      articleVisibleMs: routeInfo && (routeInfo.readyAt != null ? routeInfo.readyAt : (routeInfo.readyMs != null ? routeInfo.readyMs : null)),
      articleClickable: routeInfo && routeInfo.linkClickable != null ? routeInfo.linkClickable : null,
      firstSearchResultMs: routeInfo && routeInfo.firstResultMs != null ? routeInfo.firstResultMs : null,
      firstSearchFinalMs: routeInfo && routeInfo.finalResultMs != null ? routeInfo.finalResultMs : null,
      pageRequestCount: snap.resources.length + (snap.nav ? 1 : 0),
      pageEncodedBytes: totalEncoded + (snap.nav ? 0 : 0),
      pageJsRequests: jsResources.length,
      pageJsBytes: jsResources.reduce((s, r) => s + (r.encoded || 0), 0),
      pageCssBytes: cssResources.reduce((s, r) => s + (r.encoded || 0), 0),
      pageJsonBytes: jsonResources.reduce((s, r) => s + (r.encoded || 0), 0),
      pageImageBytes: imgResources.reduce((s, r) => s + (r.encoded || 0), 0),
      foregroundResourceCount: foregroundRes.length,
      foregroundEncodedBytes: foregroundRes.reduce((s, r) => s + (r.encoded || 0), 0),
      networkRequests: network.requests,
      networkBytes: network.bytes,
      optionalNetworkRequests: network.optionalRequests,
      optionalNetworkBytes: network.optionalBytes,
      concurrencyPeak: network.concurrencyPeak,
      duplicateCount: network.duplicates.length,
      duplicateBytes: network.duplicates.reduce((s, d) => s + d.bytes, 0),
      swRegisterCalledMs: snap.sw.registerCalled == null ? null : snap.sw.registerCalled,
      swRegResolvedMs: snap.sw.regResolved == null ? null : snap.sw.regResolved,
      swInstalledMs: snap.sw.installed == null ? null : snap.sw.installed,
      swActivatedMs: snap.sw.activated == null ? null : snap.sw.activated,
      swWarmCompleteMs: warmLastEndMs,
      swWarmLastOptionalEndMs: warmLastEndMs,
      swWarmWaitedMs: routeInfo && routeInfo.warm ? routeInfo.warm.waitedMs : null,
      swWarmCompleted: routeInfo && routeInfo.warm ? !!routeInfo.warm.completed : null,
      swController: snap.controller,
      controllerAtLoad: snap.controller
    };
    sample.ok = !(routeInfo && routeInfo.error);
    sample.error = routeInfo && routeInfo.error ? routeInfo.error : null;
    sample.route = routeInfo;
    sample.screenshots = screenshot;
    sample.resources = snap.resources;
    if (rep === 1) sample.network = network;
    else sample.network = { requests: network.requests, bytes: network.bytes, optionalRequests: network.optionalRequests, optionalBytes: network.optionalBytes, concurrencyPeak: network.concurrencyPeak, duplicates: network.duplicates };
    sample.swAssets = swAssets;
    sample.errors = bag.errors;
    sample.tags = { cacheVersion: swAssets.cacheVersion };
  } catch (e) {
    sample.ok = false;
    sample.error = String(e && e.message ? e.message : e).split('\n')[0].slice(0, 300);
    sample.errors = bag.errors;
  } finally {
    await context.close().catch(() => {});
  }
  return sample;
}

function buildConfigs() {
  const pixel = devices['Pixel 7'];
  return {
    'desktop': {
      id: 'desktop',
      contextOptions: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'allow' },
      cpuThrottle: 1,
      network: null,
      useProxy: false
    },
    'mobile-slow': {
      id: 'mobile-slow',
      contextOptions: Object.assign({}, pixel, { serviceWorkers: 'allow' }),
      cpuThrottle: 4,
      network: { latencyMs: 150, downloadKbps: 1638.4 },
      useProxy: true
    }
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('node tests/perf/m4b1-measure.js --phase baseline|optimized [--repeat 5] [--configs desktop,mobile-slow] [--scenarios ...] [--root <repo>]');
    return 0;
  }
  if (args.root) ROOT = path.resolve(args.root);
  const configs = buildConfigs();
  const selected = args.configs.map(c => {
    if (!configs[c]) throw new Error('未知 config: ' + c);
    return configs[c];
  });
  const swAssets = parseSwAssets();
  const optionalSet = new Set(swAssets.optional);
  const post = longestPost();
  const keyword = 'SLAM';
  const outDir = args.outDir;
  const shotsDir = path.join(outDir, 'screenshots');
  fs.mkdirSync(outDir, { recursive: true });

  const { server, state } = createServer(ROOT, PREFIX);
  const staticPort = await listen(server, args.port);
  const probe = createProbe({ targetPort: staticPort });
  const probePort = await listenProbe(probe.server, args.probePort);
  const shaping = createShapingProxy({ targetPort: probePort, latencyMs: 150, downloadKbps: 1638.4 });
  const proxyPort = await listenProxy(shaping.server, args.proxyPort);
  for (const c of selected) {
    c.baseUrl = 'http://127.0.0.1:' + (c.useProxy ? proxyPort : probePort);
  }
  const launchOpts = { headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] };
  if (args.channel && args.channel !== 'chromium') launchOpts.channel = args.channel;
  let browser;
  try {
    browser = await chromium.launch(launchOpts);
  } catch (e) {
    console.error('无法启动浏览器: ' + String(e.message).split('\n')[0]);
    server.close(); probe.server.close(); shaping.server.close();
    return 2;
  }

  const result = {
    meta: {
      phase: args.phase,
      generatedAt: new Date().toISOString(),
      browser: { channel: args.channel, version: browser.version(), headless: true },
      host: {
        platform: process.platform, release: os.release(), arch: process.arch,
        cpuModel: (os.cpus()[0] || {}).model || null, cpuCores: os.cpus().length,
        totalMemGB: r2(os.totalmem() / 1073741824), nodeVersion: process.version
      },
      repeat: args.repeat,
      post,
      keyword,
      swAssets,
      configs: Object.fromEntries(selected.map(c => [c.id, {
        viewport: c.contextOptions.viewport,
        deviceScaleFactor: c.contextOptions.deviceScaleFactor,
        cpuThrottle: c.cpuThrottle,
        network: c.network,
        useProxy: c.useProxy
      }])),
      measurement: {
        server: 'tests/browser/helpers/server.js (/blog, Cache-Control: no-store)',
        probe: 'tests/perf/http-probe.js HTTP 层逐请求记录（含 SW 后台请求）',
        shaping: 'tests/perf/net-throttle.js 下行 1638.4kbps + 150ms 首字节延迟',
        thirdPartyBlocked: THIRD_PARTY_BLOCK,
        note: 'transferSize=0 仅表示命中 SW/缓存，不作为体积下降依据；体积对比使用编码前资源字节 + HTTP 探针实际传输字节'
      }
    },
    scenarios: {}
  };
  const deps = { browser, probe, state, swAssets, post, keyword, shotsDir, phase: args.phase };
  const ROUTE_SCENARIOS = ['first-tech-nav', 'first-graph', 'first-lab'];
  const outPath = path.join(outDir, args.phase + '.json');
  const flush = () => fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  // M4B-1：整形代理是全局单下行队列；上一轮上下文关闭时可能仍有已排队的响应在释放。
  // 每个样本开始前等队列排空，避免把上一场景的后台流量算进下一场景的首屏时间。
  const drainShaping = async () => {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      if (shaping.queuedMs() <= 0) break;
      await new Promise(r => setTimeout(r, 50));
    }
    await new Promise(r => setTimeout(r, 150));
  };
  for (const sc of args.scenarios) {
    result.scenarios[sc] = {};
    const reps = (ROUTE_SCENARIOS.indexOf(sc) !== -1 && args.routeRepeat) ? args.routeRepeat : args.repeat;
    for (const cfg of selected) {
      deps.baseUrl = cfg.baseUrl;
      const samples = [];
      for (let rep = 1; rep <= reps; rep++) {
        if (cfg.useProxy) await drainShaping();
        const s = await runScenario(sc, cfg, deps, rep);
        samples.push(s);
        if (!args.quiet) {
          console.log(`[${args.phase}] ${sc}/${cfg.id} rep ${rep}/${reps} ${s.ok ? 'ok' : 'FAIL ' + s.error}` +
            ` load=${s.metrics && s.metrics.loadMs} fcp=${s.metrics && s.metrics.fcpMs} lcp=${s.metrics && s.metrics.lcpMs}` +
            ` route=${s.metrics && s.metrics.routeReadyMs}` +
            ` net=${s.metrics && s.metrics.networkBytes}B opt=${s.metrics && s.metrics.optionalNetworkBytes}B` +
            ` peak=${s.metrics && s.metrics.concurrencyPeak}`);
        }
      }
      const ok = samples.filter(s => s.ok);
      const metricKeys = new Set();
      ok.forEach(s => Object.keys(s.metrics || {}).forEach(k => metricKeys.add(k)));
      const summary = {};
      for (const k of Array.from(metricKeys).sort()) {
        const vals = ok.map(s => s.metrics[k]);
        const numeric = vals.filter(v => typeof v === 'number' && isFinite(v));
        summary[k] = numeric.length ? statsOf(numeric) : { n: 0, median: null, min: null, max: null, spread: null, spreadPct: null };
      }
      result.scenarios[sc][cfg.id] = { summary, samples, reps };
      flush();
    }
  }
  await browser.close();
  server.close(); probe.server.close(); shaping.server.close();
  flush();
  console.log('WROTE ' + outPath);
  return 0;
}

main().then(code => process.exit(code)).catch(err => {
  console.error(err && err.stack || err);
  process.exit(2);
});
