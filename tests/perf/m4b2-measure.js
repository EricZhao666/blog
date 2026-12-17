#!/usr/bin/env node
'use strict';
/**
 * M4B-2：运行时性能基线 + 大规模合成内容压力测量（真实 Chromium）。
 *
 * 仅测量、不修改业务代码。复用 tests/browser/helpers/server.js、http-probe、net-throttle
 * 与 M4B-1 的测量思路，补充：
 *   - Chromium CDP Performance 指标（ScriptDuration / LayoutDuration / RecalcStyleDuration /
 *     TaskDuration / Nodes / JSEventListeners / JSHeapUsedSize）；
 *   - Chromium Trace（主线程事件分类：脚本解析编译、JS 执行、Style Recalc、Layout、Paint、
 *     ParseHTML、GC）与 CPU Profile（按 URL / 函数自耗时）；
 *   - Coverage（Profiler precise coverage + CSS rule usage，仅作证据，不直接据此删代码）；
 *   - PerformanceObserver（longtask / LCP / CLS / FCP）与内存采样；
 *   - 合成内容 A/B/C 三规模压力测试（首页、搜索、技术导航、图谱、知识中心、文章切换）。
 *
 * 用法：
 *   node tests/perf/m4b2-measure.js --suite runtime --phase baseline --repeat 5
 *   node tests/perf/m4b2-measure.js --suite scalability --phase baseline --scales A,B,C
 *   node tests/perf/m4b2-measure.js --suite all --phase baseline
 */
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { chromium } = require('playwright');
const { createServer, listen } = require('../browser/helpers/server');
const { generate } = require('../fixtures/synthetic-content');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const HOME = PREFIX + '/';
const OUT_ROOT = path.join(ROOT, 'docs', 'maintenance', 'm4b2-runtime');
const CHANNEL = process.env.PW_CHANNEL || 'chrome';

function parseArgs(argv) {
  const a = {
    suite: 'all',
    phase: 'baseline',
    repeat: 5,
    scales: ['A', 'B', 'C'],
    outDir: OUT_ROOT,
    channel: CHANNEL,
    port: 8247,
    root: null,
    scenarios: ['home', 'search', 'post-switch', 'tech-nav', 'graph', 'knowledge', 'lab'],
    traceScenarios: ['home', 'search', 'graph'],
    quiet: false
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error('缺少参数值: ' + k);
      return v;
    };
    if (k === '--suite') a.suite = next();
    else if (k === '--phase') a.phase = next();
    else if (k === '--repeat') a.repeat = Math.max(1, Number(next()));
    else if (k === '--scales') a.scales = next().split(',').map(s => s.trim().toUpperCase());
    else if (k === '--out-dir') a.outDir = path.resolve(ROOT, next());
    else if (k === '--channel') a.channel = next();
    else if (k === '--port') a.port = Number(next());
    else if (k === '--root') a.root = next();
    else if (k === '--scenarios') a.scenarios = next().split(',').map(s => s.trim());
    else if (k === '--trace-scenarios') a.traceScenarios = next().split(',').map(s => s.trim());
    else if (k === '--quiet') a.quiet = true;
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error('未知参数: ' + k);
  }
  return a;
}

const r2 = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
function median(values) {
  const v = values.filter(x => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const n = v.length;
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
}
function statsOf(values) {
  const v = values.filter(x => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { n: 0, median: null, min: null, max: null, spread: null, spreadPct: null };
  const n = v.length;
  const med = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  return {
    n,
    median: r2(med),
    min: r2(v[0]),
    max: r2(v[n - 1]),
    spread: r2(v[n - 1] - v[0]),
    spreadPct: med ? r2(((v[n - 1] - v[0]) / med) * 100) : null
  };
}

const INIT_OBSERVER = `(() => {
  if (window.__m4b2) return;
  const round = v => Math.round(v * 100) / 100;
  const st = window.__m4b2 = {
    lcp: null, shifts: [], longTasks: [], errors: [],
    firstCardAt: null, firstArticleAt: null,
    marks: {}
  };
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) st.lcp = round(e.startTime);
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch (e) {}
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) st.shifts.push({ t: round(e.startTime), v: e.value });
    }).observe({ type: 'layout-shift', buffered: true });
  } catch (e) {}
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) st.longTasks.push({ start: round(e.startTime), dur: round(e.duration) });
    }).observe({ type: 'longtask', buffered: true });
  } catch (e) {}
  try {
    const mo = new MutationObserver(() => {
      if (st.firstCardAt == null) {
        if (document.querySelector('#app .article-card')) st.firstCardAt = round(performance.now());
      }
      if (st.firstArticleAt == null) {
        if (document.querySelector('#app .article-detail-body')) st.firstArticleAt = round(performance.now());
      }
    });
    mo.observe(document, { childList: true, subtree: true });
  } catch (e) {}
})();`;

async function newPage(browser, opts) {
  const o = opts || {};
  const context = await browser.newContext({
    viewport: o.viewport || { width: 1440, height: 900 },
    serviceWorkers: 'block',
    colorScheme: o.colorScheme || 'light'
  });
  await context.route(/giscus\.app/i, r => r.abort()).catch(() => {});
  await context.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message ? e.message : e).slice(0, 300)));
  await page.addInitScript(INIT_OBSERVER);
  return { context, page, errors };
}

async function cdpMetrics(client) {
  try {
    const res = await client.send('Performance.getMetrics');
    const out = {};
    (res.metrics || []).forEach(m => { out[m.name] = m.value; });
    return out;
  } catch (e) { return {}; }
}
function metricDelta(before, after) {
  const keys = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration',
    'LayoutCount', 'RecalcStyleCount', 'JSHeapUsedSize', 'JSHeapTotalSize', 'Nodes', 'JSEventListeners', 'Documents'];
  const out = {};
  keys.forEach(k => {
    if (typeof after[k] !== 'number') return;
    if (k === 'JSHeapUsedSize' || k === 'JSHeapTotalSize' || k === 'Nodes' || k === 'JSEventListeners' || k === 'Documents') {
      out[k] = r2(after[k]);
      if (typeof before[k] === 'number') out[k + 'Delta'] = r2(after[k] - before[k]);
    } else {
      const d = typeof before[k] === 'number' ? after[k] - before[k] : after[k];
      out[k] = r2(d);
      if (k.endsWith('Duration')) out[k + 'Ms'] = r2(d * 1000);
    }
  });
  return out;
}

function mergeIntervals(intervals) {
  if (!intervals.length) return 0;
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0, curS = intervals[0][0], curE = intervals[0][1];
  for (let i = 1; i < intervals.length; i++) {
    const [s, e] = intervals[i];
    if (s <= curE) { if (e > curE) curE = e; }
    else { total += curE - curS; curS = s; curE = e; }
  }
  total += curE - curS;
  return total;
}

function analyzeTrace(events, wallMs) {
  // 找到渲染主线程（CrRendererMain）
  let pid = null, tid = null;
  for (const e of events) {
    if (e.ph === 'M' && e.name === 'thread_name' && e.args && e.args.name === 'CrRendererMain') {
      pid = e.pid; tid = e.tid; break;
    }
  }
  const cats = {
    jsParseCompile: /^v8\.compile|^v8\.compileModule|^V8\.Parse|ParseProgram|CompileScript|^v8\.parse/,
    jsEvaluate: /^(EvaluateScript|RunMicrotasks|v8\.run)$/,
    styleRecalc: /^(UpdateLayoutTree|RecalculateStyles)$/,
    layout: /^Layout$/,
    paint: /^(Paint|PrePaint|Layerize|CompositeLayers|PaintImage|DecodeImage|UpdateLayerTree)$/,
    parseHtml: /^ParseHTML$/,
    gc: /^(MajorGC|MinorGC|V8\.GC|BlinkGC|CppGC)/,
    timerTask: /^(TimerFire|FireAnimationFrame|FireIdleCallback)$/
  };
  const buckets = {};
  Object.keys(cats).forEach(k => { buckets[k] = []; });
  const byName = {};
  let mainEvents = 0;
  const allIntervals = [];
  for (const e of events) {
    if (e.pid !== pid || e.tid !== tid) continue;
    if (e.ph !== 'X' || typeof e.dur !== 'number') continue;
    mainEvents++;
    const interval = [e.ts, e.ts + e.dur];
    allIntervals.push(interval);
    for (const k of Object.keys(cats)) {
      if (cats[k].test(e.name)) { buckets[k].push(interval); break; }
    }
    byName[e.name] = (byName[e.name] || 0) + e.dur;
  }
  const out = { mainThread: { pid, tid, events: mainEvents, busyMs: r2(mergeIntervals(allIntervals) / 1000), wallMs: r2(wallMs), networkWaitMs: r2(Math.max(0, wallMs - mergeIntervals(allIntervals) / 1000)) } };
  Object.keys(buckets).forEach(k => { out[k] = r2(mergeIntervals(buckets[k]) / 1000); });
  out.topEvents = Object.keys(byName).map(name => ({ name, ms: r2(byName[name] / 1000) }))
    .sort((a, b) => b.ms - a.ms).slice(0, 15);
  return out;
}

function analyzeCpuProfile(profile) {
  if (!profile || !profile.nodes) return null;
  const nodes = new Map();
  profile.nodes.forEach(n => nodes.set(n.id, n));
  const selfUs = new Map();
  const deltas = profile.timeDeltas || [];
  (profile.samples || []).forEach((id, i) => {
    const dt = deltas[i] || 0;
    selfUs.set(id, (selfUs.get(id) || 0) + dt);
  });
  const byUrl = {};
  const byFn = [];
  let total = 0;
  selfUs.forEach((us, id) => {
    const n = nodes.get(id);
    if (!n || !n.callFrame) return;
    const url = n.callFrame.url || '(anonymous)';
    const key = url.indexOf('http://127.0.0.1') === 0 ? url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '') : url;
    const ms = us / 1000;
    total += ms;
    const short = key.replace(/^\/blog\//, '');
    byUrl[short] = (byUrl[short] || 0) + ms;
    byFn.push({ fn: n.callFrame.functionName || '(anonymous)', url: short, line: n.callFrame.lineNumber, ms: r2(ms) });
  });
  byFn.sort((a, b) => b.ms - a.ms);
  const urlOut = {};
  Object.keys(byUrl).forEach(k => { urlOut[k] = r2(byUrl[k]); });
  return { totalMs: r2(total), byUrl: urlOut, topFunctions: byFn.slice(0, 25) };
}

function analyzeCoverage(cov) {
  if (!cov || !cov.result) return null;
  const out = { scripts: {}, totalBytes: 0, usedBytes: 0 };
  cov.result.forEach(sc => {
    const url = sc.url || '';
    const ranges = [];
    let maxEnd = 0;
    (sc.functions || []).forEach(fn => {
      (fn.ranges || []).forEach(r => {
        if (r.endOffset > maxEnd) maxEnd = r.endOffset;
        ranges.push({ s: r.startOffset, e: r.endOffset, c: r.count });
      });
    });
    if (!maxEnd) return;
    // V8 precise coverage 的外层函数 range count>0 会覆盖整个函数体，
    // 必须按最内层（嵌套）range 的 count 判定每个区间是否真正执行，否则整文件都会显示 100%。
    ranges.sort((a, b) => a.s - b.s || b.e - a.e);
    const ptsSet = new Set([0, maxEnd]);
    ranges.forEach(r => { ptsSet.add(r.s); ptsSet.add(r.e); });
    const pts = Array.from(ptsSet).sort((a, b) => a - b);
    const stack = [];
    let ri = 0, used = 0;
    for (let pi = 0; pi < pts.length - 1; pi++) {
      const pos = pts[pi], next = pts[pi + 1];
      if (next <= pos) continue;
      while (ri < ranges.length && ranges[ri].s <= pos) {
        while (stack.length && stack[stack.length - 1].e <= ranges[ri].s) stack.pop();
        stack.push(ranges[ri]);
        ri++;
      }
      while (stack.length && stack[stack.length - 1].e <= pos) stack.pop();
      let cnt = 0;
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].s <= pos && stack[k].e >= next) { cnt = stack[k].c; break; }
      }
      if (cnt > 0) used += next - pos;
    }
    out.totalBytes += maxEnd;
    out.usedBytes += used;
    const short = url.indexOf('http://127.0.0.1') === 0 ? url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '').replace(/^\/blog\//, '') : url;
    if (/\.js(\?|$)/.test(short)) {
      out.scripts[short] = { totalBytes: maxEnd, usedBytes: used, usedPct: r2(used / maxEnd * 100) };
    }
  });
  out.usedPct = out.totalBytes ? r2(out.usedBytes / out.totalBytes * 100) : null;
  return out;
}

function analyzeCssCoverage(ruleUsage) {
  if (!Array.isArray(ruleUsage)) return null;
  let total = 0, used = 0, rules = 0, usedRules = 0;
  ruleUsage.forEach(r => {
    const len = Math.max(0, (r.endOffset || 0) - (r.startOffset || 0));
    total += len; rules++;
    if (r.used) { used += len; usedRules++; }
  });
  return { rules, usedRules, usedPct: rules ? r2(usedRules / rules * 100) : null, bytes: total, usedBytes: used, byteUsedPct: total ? r2(used / total * 100) : null, note: 'CDP CSS ruleUsage 仅列出被匹配/使用的规则（本机 Chromium），用于确认实际使用面，不能直接据此计算未使用字节' };
}

async function startTrace(client) {
  const events = [];
  client.on('Tracing.dataCollected', ev => {
    if (ev && Array.isArray(ev.value)) events.push.apply(events, ev.value);
  });
  const done = new Promise(resolve => {
    client.once('Tracing.tracingComplete', resolve);
  });
  await client.send('Tracing.start', {
    categories: 'devtools.timeline,v8.execute,disabled-by-default-v8.gc,blink.user_timing,loading,disabled-by-default-devtools.timeline',
    options: 'sampling-frequency=10000',
    transferMode: 'ReportEvents'
  });
  return { events, done };
}

async function stopTrace(t, wallMs) {
  const donePromise = t.done;
  await t.clientSendDone;
  return t;
}

async function snapshotPage(page) {
  return page.evaluate(() => {
    const st = window.__m4b2 || {};
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const paints = {};
    performance.getEntriesByType('paint').forEach(e => { paints[e.name] = Math.round(e.startTime * 100) / 100; });
    const lt = st.longTasks || [];
    const clsWindows = [];
    let win = null;
    (st.shifts || []).slice().sort((a, b) => a.t - b.t).forEach(s => {
      if (!win || s.t - win.last > 1000 || s.t - win.start > 5000) { win = { start: s.t, last: s.t, value: s.v }; clsWindows.push(win); }
      else { win.last = s.t; win.value += s.v; }
    });
    const cls = clsWindows.reduce((m, w) => Math.max(m, w.value), 0);
    let tbt = 0, ltMax = 0;
    lt.forEach(t => { tbt += Math.max(0, t.dur - 50); ltMax = Math.max(ltMax, t.dur); });
    return {
      lcp: st.lcp, fcp: paints['first-contentful-paint'] || null,
      firstCardAt: st.firstCardAt, firstArticleAt: st.firstArticleAt,
      longTasks: lt.length, longTaskMax: Math.round(ltMax * 100) / 100, tbt: Math.round(tbt * 100) / 100,
      cls: Math.round(cls * 10000) / 10000,
      nav: { dcl: nav.domContentLoadedEventEnd || null, load: nav.loadEventEnd || null, responseEnd: nav.responseEnd || null },
      domNodes: document.querySelectorAll('*').length,
      appNodes: document.getElementById('app') ? document.getElementById('app').querySelectorAll('*').length : 0,
      cards: document.querySelectorAll('#app .article-card').length,
      cssSheets: Array.from(document.styleSheets).map(s => {
        let rules = -1;
        try { rules = s.cssRules.length; } catch (e) {}
        return { href: s.href ? s.href.replace(/^http:\/\/127\.0\.0\.1:\d+\/blog\//, '') : null, rules };
      }),
      heap: performance.memory ? { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : null
    };
  });
}

async function collectTraceRun(browser, base, scenario, outDir, traceDir) {
  const s = await newPage(browser);
  const { context, page, errors } = s;
  const client = await context.newCDPSession(page);
  await client.send('Performance.enable');
  await client.send('DOM.enable');
  await client.send('CSS.enable');
  await client.send('Profiler.enable');
  const traceEvents = [];
  client.on('Tracing.dataCollected', ev => { if (ev && Array.isArray(ev.value)) traceEvents.push.apply(traceEvents, ev.value); });
  let traceDoneResolve = null;
  const traceDone = new Promise(r => { traceDoneResolve = r; });
  client.on('Tracing.tracingComplete', () => traceDoneResolve());
  await client.send('Tracing.start', {
    categories: 'devtools.timeline,v8.execute,disabled-by-default-v8.gc,blink.user_timing,loading,disabled-by-default-devtools.timeline',
    options: 'sampling-frequency=10000',
    transferMode: 'ReportEvents'
  });
  await client.send('Profiler.setSamplingInterval', { interval: 200 });
  await client.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  await client.send('CSS.startRuleUsageTracking');
  await client.send('Profiler.start');
  const before = await cdpMetrics(client);
  const t0 = Date.now();
  await page.goto(base + HOME, { waitUntil: 'load', timeout: 60000 });
  await sleep(400);
  if (scenario === 'search') {
    await page.fill('#searchInput', 'SLAM');
    await page.waitForFunction(() => {
      try {
        const s = searchSourceStatus();
        return ['posts', 'courses', 'notes', 'papers', 'docs'].every(k => s[k] === 'ready') &&
          !!document.querySelector('[data-search-root]');
      } catch (e) { return false; }
    }, null, { timeout: 45000 });
    await sleep(300);
  } else if (scenario === 'graph') {
    await page.evaluate(() => { location.hash = '#/graph'; });
    await page.waitForFunction(() => !!document.querySelector('#graphRoot.graph-mounted .graph-node'), null, { timeout: 45000 });
    await sleep(300);
  }
  const wallMs = Date.now() - t0;
  const after = await cdpMetrics(client);
  const prof = await client.send('Profiler.stop');
  const cov = await client.send('Profiler.takePreciseCoverage');
  await client.send('Profiler.stopPreciseCoverage');
  let cssCov = null;
  try { cssCov = await client.send('CSS.stopRuleUsageTracking'); } catch (e) {}
  await client.send('Tracing.end');
  await traceDone;
  await sleep(100);
  const snapshot = await snapshotPage(page);
  await context.close();

  const analysis = analyzeTrace(traceEvents, wallMs);
  const cpu = analyzeCpuProfile(prof.profile);
  const coverage = analyzeCoverage(cov);
  const css = analyzeCssCoverage(cssCov && cssCov.ruleUsage);
  const result = {
    scenario, wallMs,
    trace: analysis,
    cpu,
    coverage,
    cssCoverage: css,
    metrics: metricDelta(before, after),
    snapshot,
    errors
  };
  if (traceDir) {
    fs.mkdirSync(traceDir, { recursive: true });
    const tf = path.join(traceDir, scenario + '.trace.json.gz');
    fs.writeFileSync(tf, zlib.gzipSync(Buffer.from(JSON.stringify(traceEvents))));
    if (prof.profile) {
      fs.writeFileSync(path.join(traceDir, scenario + '.cpuprofile.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify(prof.profile))));
    }
    result.traceFile = path.relative(ROOT, tf).replace(/\\/g, '/');
    result.traceEventCount = traceEvents.length;
  }
  return result;
}

async function runRuntimeScenario(browser, base, scenario, meta) {
  const s = await newPage(browser);
  const { context, page, errors } = s;
  const client = await context.newCDPSession(page);
  await client.send('Performance.enable');
  const before = await cdpMetrics(client);
  const extra = {};
  const t0 = Date.now();
  await page.goto(base + HOME, { waitUntil: 'load', timeout: 60000 });
  await sleep(400);
  if (scenario === 'home') {
    extra.renderHome = await page.evaluate(() => {
      const times = [];
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        const html = renderHome();
        times.push(performance.now() - t);
      }
      return times;
    });
  } else if (scenario === 'search') {
    const tStart = Date.now();
    await page.fill('#searchInput', 'SLAM');
    await page.waitForFunction(() => {
      try {
        const s = searchSourceStatus();
        return ['posts', 'courses', 'notes', 'papers', 'docs'].every(k => s[k] === 'ready') &&
          !!document.querySelector('[data-search-root]') &&
          document.querySelectorAll('[data-search-result]').length > 0;
      } catch (e) { return false; }
    }, null, { timeout: 45000 });
    extra.inputToResultsMs = Date.now() - tStart;
    await sleep(200);
    extra.search = await page.evaluate(() => {
      const out = {};
      const queries = ['SLAM', '机器人 控制', 'VLA'];
      const clearCache = () => { try { if (typeof _searchResultCache !== 'undefined') _searchResultCache.clear(); } catch (e) {} };
      queries.forEach(q => {
        const coldTimes = [], warmTimes = [];
        let bundle = null;
        // cold：每次清空结果缓存（等价于优化前无缓存的纯计算口径，含首次规格/索引构建）
        for (let i = 0; i < 5; i++) {
          clearCache();
          const t = performance.now();
          bundle = collectSearchResults(q);
          coldTimes.push(performance.now() - t);
        }
        // warm：结果缓存命中（重复输入/重渲染复用）
        for (let i = 0; i < 5; i++) {
          const t = performance.now();
          bundle = collectSearchResults(q);
          warmTimes.push(performance.now() - t);
        }
        const htmlCold = [], htmlWarm = [];
        for (let i = 0; i < 3; i++) {
          clearCache();
          const t = performance.now();
          buildGlobalSearchHtml(q);
          htmlCold.push(performance.now() - t);
        }
        for (let i = 0; i < 3; i++) {
          const t = performance.now();
          buildGlobalSearchHtml(q);
          htmlWarm.push(performance.now() - t);
        }
        out[q] = {
          computeMs: coldTimes,
          computeColdMs: coldTimes,
          computeWarmMs: warmTimes,
          htmlMs: htmlCold,
          htmlColdMs: htmlCold,
          htmlWarmMs: htmlWarm,
          counts: {
            total: bundle.total,
            post: bundle.groups.post.length,
            course: bundle.groups.course.length,
            paper: bundle.groups.paper.length,
            material: bundle.groups.material.length,
            discovery: (bundle.discovery || []).length
          },
          topIds: bundle.groups.post.slice(0, 5).map(r => r.id)
        };
      });
      return out;
    });
  } else if (scenario === 'post-switch') {
    const longId = meta.longest.id;
    const secondId = meta.second.id;
    async function nav(id, expectSel) {
      const t = Date.now();
      await page.evaluate(x => { window.__m4b2Nav = performance.now(); location.hash = '#/post/' + x; }, id);
      await page.waitForFunction(sel => {
        const body = document.querySelector(sel);
        return !!body && body.textContent.length > 50;
      }, expectSel, { timeout: 30000 });
      const dur = await page.evaluate(() => performance.now() - window.__m4b2Nav);
      await sleep(120);
      return { routeMs: r2(dur), wallMs: Date.now() - t };
    }
    extra.longPost = await nav(longId, '.article-detail-body');
    extra.secondPost = await nav(secondId, '.article-detail-body');
    extra.backLong = await nav(longId, '.article-detail-body');
    extra.postDom = await page.evaluate(() => ({
      nodes: document.querySelectorAll('*').length,
      tocLinks: document.querySelectorAll('#tocPanel .toc-link').length,
      bodyChars: (document.querySelector('.article-detail-body') || { textContent: '' }).textContent.length,
      relatedFilled: !!document.querySelector('[data-related][data-related-filled="1"]')
    }));
  } else if (scenario === 'tech-nav') {
    const t = Date.now();
    await page.evaluate(() => { window.__m4b2Nav = performance.now(); location.hash = '#/tech'; });
    await page.waitForFunction(() => {
      const app = document.getElementById('app');
      return location.hash.indexOf('#/tech') === 0 && app && app.textContent.length > 200 && !/正在加载/.test(app.textContent);
    }, null, { timeout: 30000 });
    extra.routeMs = r2(await page.evaluate(() => performance.now() - window.__m4b2Nav));
    extra.wallMs = Date.now() - t;
    await sleep(150);
    extra.tech = await page.evaluate(() => {
      const idx = typeof _contentLinksIndex !== 'undefined' ? _contentLinksIndex : null;
      const times = [];
      let model = null;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        model = TechNavigation.buildModel(getAllPosts(), idx);
        times.push(performance.now() - t0);
      }
      return { buildMs: times, modelSig: searchDiscoverySignature(getAllPosts()), hasModel: !!model };
    });
  } else if (scenario === 'graph') {
    const t = Date.now();
    await page.evaluate(() => { window.__m4b2Nav = performance.now(); location.hash = '#/graph'; });
    await page.waitForFunction(() => !!document.querySelector('#graphRoot.graph-mounted .graph-node'), null, { timeout: 45000 });
    extra.routeMs = r2(await page.evaluate(() => performance.now() - window.__m4b2Nav));
    extra.wallMs = Date.now() - t;
    await sleep(200);
    extra.graph = await page.evaluate(() => {
      const perf = window.__graphPerf ? Object.assign({}, window.__graphPerf) : null;
      const nodes = document.querySelectorAll('#graphRoot *').length;
      function timed(fn) { const t = performance.now(); fn(); return Math.round((performance.now() - t) * 100) / 100; }
      const firstNode = document.querySelector('.graph-node');
      const selectMs = timed(() => { if (firstNode) firstNode.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      const oneHopBtn = Array.from(document.querySelectorAll('.graph-actions .editor-btn')).find(b => /一跳/.test(b.textContent));
      const oneHopMs = timed(() => { if (oneHopBtn) oneHopBtn.click(); });
      const chip = document.querySelector('.graph-chip[data-type]');
      const filterMs = timed(() => { if (chip) chip.click(); });
      if (chip) chip.click();
      const input = document.querySelector('.graph-search-input');
      const searchMs = timed(() => {
        if (!input) return;
        input.value = '合成';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      if (input) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); }
      const svg = document.querySelector('.graph-svg');
      const zoomMs = timed(() => {
        if (svg) svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, clientX: 300, clientY: 200 }));
      });
      const listBtn = Array.from(document.querySelectorAll('.graph-actions .editor-btn')).find(b => /列表/.test(b.textContent));
      const listMs = timed(() => { if (listBtn) listBtn.click(); });
      const listCount = document.querySelectorAll('.graph-list-item').length;
      if (listBtn) listBtn.click();
      return { perf, domNodes: nodes, selectMs, oneHopMs, filterMs, searchMs, zoomMs, listMs, listCount };
    });
    const tExit = Date.now();
    await page.evaluate(() => { location.hash = '#/'; });
    await sleep(250);
    extra.exitMs = Date.now() - tExit;
    extra.exitCleanup = await page.evaluate(() => ({
      graphRootGone: !document.getElementById('graphRoot'),
      homeCards: document.querySelectorAll('#app .article-card').length
    }));
  } else if (scenario === 'knowledge') {
    extra.seed = await page.evaluate(async () => {
      try {
        await Knowledge.init();
        const posts = getAllPosts();
        for (let i = 0; i < 12; i++) {
          const p = posts[i];
          await Knowledge.recordView('post', p.id, { title: p.title });
          if (i < 6) await Knowledge.setFlag('post', p.id, 'fav', true, { title: p.title });
          if (i < 4) await Knowledge.saveProgress('post', p.id, 0.4);
        }
        return { ok: true, counts: await Knowledge.counts() };
      } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    });
    await sleep(150);
    const t = Date.now();
    await page.evaluate(() => { window.__m4b2Nav = performance.now(); location.hash = '#/knowledge?tab=history'; });
    await page.waitForFunction(() => {
      const app = document.getElementById('app');
      return location.hash.indexOf('#/knowledge') === 0 && app && app.textContent.length > 150 && !/正在加载/.test(app.textContent);
    }, null, { timeout: 30000 });
    extra.routeMs = r2(await page.evaluate(() => performance.now() - window.__m4b2Nav));
    extra.wallMs = Date.now() - t;
    await sleep(200);
    extra.knowledge = await page.evaluate(() => ({
      domNodes: document.querySelectorAll('#app *').length,
      textLen: (document.getElementById('app').textContent || '').length
    }));
  } else if (scenario === 'lab') {
    const t = Date.now();
    await page.evaluate(() => { window.__m4b2Nav = performance.now(); location.hash = '#/lab/robot-2r'; });
    await page.waitForFunction(() => {
      const app = document.getElementById('app');
      return location.hash.indexOf('#/lab/robot-2r') === 0 && app && app.querySelector('svg') && !/正在加载/.test(app.textContent);
    }, null, { timeout: 30000 });
    extra.routeMs = r2(await page.evaluate(() => performance.now() - window.__m4b2Nav));
    extra.wallMs = Date.now() - t;
    await sleep(200);
  }
  const wallMs = Date.now() - t0;
  const after = await cdpMetrics(client);
  const snapshot = await snapshotPage(page);
  await context.close();
  return { scenario, wallMs, metrics: metricDelta(before, after), snapshot, extra, errors };
}

function loadMeta() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'data.js'), 'utf8');
  const fn = new Function(src + '\nreturn { POSTS: POSTS };');
  const { POSTS } = fn();
  const posts = POSTS.slice();
  posts.forEach(p => {
    if (typeof p.content === 'string') return;
    const f = path.join(ROOT, 'data', 'posts', p.id + '.md');
    if (fs.existsSync(f)) p.content = fs.readFileSync(f, 'utf8');
  });
  const sorted = posts.slice().sort((a, b) => (b.content || '').length - (a.content || '').length);
  return { longest: sorted[0], second: sorted[1] };
}

async function runRuntimeSuite(browser, args, base) {
  const meta = loadMeta();
  const traceDir = path.join(args.outDir, 'traces', args.phase === 'baseline' ? '' : args.phase);
  const results = { phase: args.phase, repeat: args.repeat, scenarios: {}, traceRuns: {} };
  for (const sc of args.scenarios) {
    const samples = [];
    for (let i = 0; i < args.repeat; i++) {
      const s = await runRuntimeScenario(browser, base, sc, meta);
      samples.push(s);
      if (!args.quiet) console.log('[runtime] ' + args.phase + ' ' + sc + ' #' + (i + 1) + ' wall=' + s.wallMs + 'ms');
    }
    const summary = {
      n: samples.length,
      wallMs: statsOf(samples.map(x => x.wallMs)),
      scriptMs: statsOf(samples.map(x => x.metrics.ScriptDurationMs)),
      layoutMs: statsOf(samples.map(x => x.metrics.LayoutDurationMs)),
      recalcMs: statsOf(samples.map(x => x.metrics.RecalcStyleDurationMs)),
      taskMs: statsOf(samples.map(x => x.metrics.TaskDurationMs)),
      tbt: statsOf(samples.map(x => x.snapshot.tbt)),
      longTaskMax: statsOf(samples.map(x => x.snapshot.longTaskMax)),
      lcp: statsOf(samples.map(x => x.snapshot.lcp)),
      domNodes: statsOf(samples.map(x => x.snapshot.domNodes)),
      extra: {}
    };
    if (sc === 'home') {
      summary.extra.renderHomeMs = statsOf(samples.flatMap(x => (x.extra.renderHome || [])));
    }
    if (sc === 'search') {
      summary.extra.inputToResultsMs = statsOf(samples.map(x => x.extra.inputToResultsMs));
      const qs = Object.keys(samples[0].extra.search || {});
      summary.extra.queries = {};
      qs.forEach(q => {
        summary.extra.queries[q] = {
          computeMs: statsOf(samples.flatMap(x => x.extra.search[q].computeMs)),
          computeColdMs: statsOf(samples.flatMap(x => x.extra.search[q].computeColdMs)),
          computeWarmMs: statsOf(samples.flatMap(x => x.extra.search[q].computeWarmMs)),
          htmlMs: statsOf(samples.flatMap(x => x.extra.search[q].htmlMs)),
          htmlColdMs: statsOf(samples.flatMap(x => x.extra.search[q].htmlColdMs)),
          htmlWarmMs: statsOf(samples.flatMap(x => x.extra.search[q].htmlWarmMs)),
          counts: samples[0].extra.search[q].counts,
          topIds: samples[0].extra.search[q].topIds
        };
      });
    }
    if (sc === 'post-switch') {
      summary.extra.longPostMs = statsOf(samples.map(x => x.extra.longPost.routeMs));
      summary.extra.secondPostMs = statsOf(samples.map(x => x.extra.secondPost.routeMs));
      summary.extra.backLongMs = statsOf(samples.map(x => x.extra.backLong.routeMs));
      summary.extra.postDom = samples[0].extra.postDom;
    }
    if (sc === 'tech-nav') {
      summary.extra.routeMs = statsOf(samples.map(x => x.extra.routeMs));
      summary.extra.buildMs = statsOf(samples.flatMap(x => x.extra.tech.buildMs));
    }
    if (sc === 'graph') {
      summary.extra.routeMs = statsOf(samples.map(x => x.extra.routeMs));
      summary.extra.selectMs = statsOf(samples.map(x => x.extra.graph.selectMs));
      summary.extra.oneHopMs = statsOf(samples.map(x => x.extra.graph.oneHopMs));
      summary.extra.filterMs = statsOf(samples.map(x => x.extra.graph.filterMs));
      summary.extra.searchMs = statsOf(samples.map(x => x.extra.graph.searchMs));
      summary.extra.zoomMs = statsOf(samples.map(x => x.extra.graph.zoomMs));
      summary.extra.listMs = statsOf(samples.map(x => x.extra.graph.listMs));
      summary.extra.perf = samples[0].extra.graph.perf;
      summary.extra.domNodes = samples[0].extra.graph.domNodes;
      summary.extra.exitCleanup = samples[0].extra.exitCleanup;
    }
    if (sc === 'knowledge') {
      summary.extra.routeMs = statsOf(samples.map(x => x.extra.routeMs));
      summary.extra.seed = samples[0].extra.seed;
    }
    if (sc === 'lab') summary.extra.routeMs = statsOf(samples.map(x => x.extra.routeMs));
    results.scenarios[sc] = { summary, samples };
    if (!args.quiet) console.log('[runtime] ' + args.phase + ' ' + sc + ' SUMMARY ' + JSON.stringify(summary));
  }
  for (const sc of args.traceScenarios) {
    const r = await collectTraceRun(browser, base, sc, args.outDir, traceDir);
    results.traceRuns[sc] = r;
    if (!args.quiet) {
      console.log('[trace] ' + args.phase + ' ' + sc + ' wall=' + r.wallMs +
        ' scriptMs=' + (r.metrics.ScriptDurationMs) + ' recalcMs=' + (r.metrics.RecalcStyleDurationMs) +
        ' layoutMs=' + (r.metrics.LayoutDurationMs) + ' busyMs=' + r.trace.mainThread.busyMs);
    }
  }
  return results;
}

async function runScalability(browser, args) {
  const results = { phase: args.phase, scales: {} };
  for (const scaleKey of args.scales) {
    const fx = generate(scaleKey);
    const { server, state } = createServer(ROOT, PREFIX);
    state.files = fx.files;
    const port = args.port + 1 + ['A', 'B', 'C'].indexOf(scaleKey);
    await listen(server, port);
    const base = 'http://127.0.0.1:' + port;
    const s = await newPage(browser);
    const { context, page, errors } = s;
    const client = await context.newCDPSession(page);
    await client.send('Performance.enable');
    const out = { scale: scaleKey, stats: fx.stats, errors };
    try {
      const before = await cdpMetrics(client);
      const t0 = Date.now();
      await page.goto(base + HOME, { waitUntil: 'load', timeout: 120000 });
      await sleep(400);
      out.loadMs = Date.now() - t0;
      out.loadSnapshot = await snapshotPage(page);
      out.metricsLoad = metricDelta(before, await cdpMetrics(client));

      // ---- 首页渲染（纯 HTML 生成 / DOM 更新 / 布局） ----
      out.home = await page.evaluate(() => {
        const app = document.getElementById('app');
        const render = [], dom = [], layout = [];
        let html = '';
        for (let i = 0; i < 5; i++) {
          const t = performance.now();
          html = renderHome();
          render.push(performance.now() - t);
          const t2 = performance.now();
          app.innerHTML = html;
          dom.push(performance.now() - t2);
          const t3 = performance.now();
          app.getBoundingClientRect();
          void document.body.offsetHeight;
          layout.push(performance.now() - t3);
        }
        return {
          renderMs: render, domMs: dom, layoutMs: layout,
          cards: document.querySelectorAll('#app .article-card').length,
          domNodes: document.querySelectorAll('*').length,
          appNodes: app.querySelectorAll('*').length,
          htmlChars: html.length,
          scrollHeight: document.documentElement.scrollHeight
        };
      });
      if (!args.quiet) console.log('[scale ' + scaleKey + '] home render med=' + r2(median(out.home.renderMs)) + ' dom=' + r2(median(out.home.domMs)) + ' cards=' + out.home.cards);

      // ---- 搜索纯计算 / 结果 HTML / 结果 DOM ----
      out.search = await page.evaluate(async () => {
        try { await loadSearchSources(); } catch (e) {}
        const queries = ['SLAM', '机器人 控制', '合成压力测试', 'Kalman', '重复关键词'];
        const res = {};
        const clearCache = () => { try { if (typeof _searchResultCache !== 'undefined') _searchResultCache.clear(); } catch (e) {} };
        for (const q of queries) {
          const cold = [], warm = [], htmlCold = [], htmlWarm = [];
          let bundle = null, html = '';
          for (let i = 0; i < 5; i++) {
            clearCache();
            const t = performance.now();
            bundle = collectSearchResults(q);
            cold.push(performance.now() - t);
          }
          for (let i = 0; i < 5; i++) {
            const t = performance.now();
            bundle = collectSearchResults(q);
            warm.push(performance.now() - t);
          }
          for (let i = 0; i < 3; i++) {
            clearCache();
            const t = performance.now();
            html = buildGlobalSearchHtml(q);
            htmlCold.push(performance.now() - t);
          }
          for (let i = 0; i < 3; i++) {
            const t = performance.now();
            html = buildGlobalSearchHtml(q);
            htmlWarm.push(performance.now() - t);
          }
          const app = document.getElementById('app');
          const tDom = performance.now();
          app.innerHTML = renderGlobalSearch(q);
          const domMs = performance.now() - tDom;
          const domNodes = app.querySelectorAll('*').length;
          res[q] = {
            computeMs: cold, computeColdMs: cold, computeWarmMs: warm,
            htmlMs: htmlCold, htmlColdMs: htmlCold, htmlWarmMs: htmlWarm, domMs,
            counts: {
              total: bundle.total,
              post: bundle.groups.post.length,
              course: bundle.groups.course.length,
              paper: bundle.groups.paper.length,
              material: bundle.groups.material.length,
              discovery: (bundle.discovery || []).length
            },
            topIds: bundle.groups.post.slice(0, 5).map(r => r.id),
            domNodes, htmlChars: html.length
          };
        }
        return res;
      });
      // 恢复首页
      await page.evaluate(() => { searchQuery = ''; const i = document.getElementById('searchInput'); if (i) i.value = ''; const app = document.getElementById('app'); if (app) app.innerHTML = renderHome(); });
      if (!args.quiet) console.log('[scale ' + scaleKey + '] search SLAM compute med=' + r2(median(out.search['SLAM'].computeMs)) + ' total=' + out.search['SLAM'].counts.total);

      // ---- 技术导航模型构建 ----
      out.techNav = await page.evaluate(async () => {
        try { await Promise.all([loadTechNav(), loadContentLinksIndex()]); } catch (e) {}
        const idx = typeof _contentLinksIndex !== 'undefined' ? _contentLinksIndex : null;
        const times = [];
        let model = null;
        for (let i = 0; i < 5; i++) {
          const t = performance.now();
          model = TechNavigation.buildModel(getAllPosts(), idx);
          times.push(performance.now() - t);
        }
        let renderMs = null, htmlChars = 0;
        try {
          const parsed = TechNavigation.parseHash('#/tech');
          const t = performance.now();
          const page = TechNavigation.renderPage(parsed, model);
          renderMs = performance.now() - t;
          htmlChars = page.html.length;
        } catch (e) {}
        return {
          buildMs: times, renderMs, htmlChars,
          series: model ? ((model.core || []).length + (model.extras || []).length) : 0,
          routes: model && model.routes ? model.routes.length : 0
        };
      });
      if (!args.quiet) console.log('[scale ' + scaleKey + '] techNav build med=' + r2(median(out.techNav.buildMs)) + ' series=' + out.techNav.series);

      // ---- 图谱构建 / 布局 / 渲染 / 交互 ----
      await page.evaluate(() => { window.__m4b2GraphNav = performance.now(); location.hash = '#/graph'; });
      await page.waitForFunction(() => !!document.querySelector('#graphRoot.graph-mounted .graph-node'), null, { timeout: 180000 });
      out.graphRouteMs = r2(await page.evaluate(() => performance.now() - window.__m4b2GraphNav));
      await sleep(200);
      out.graph = await page.evaluate(() => {
        const perf = window.__graphPerf ? Object.assign({}, window.__graphPerf) : null;
        const domNodes = document.querySelectorAll('#graphRoot *').length;
        function timed(fn) { const t = performance.now(); fn(); return Math.round((performance.now() - t) * 100) / 100; }
        const firstNode = document.querySelector('.graph-node');
        const selectMs = timed(() => { if (firstNode) firstNode.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const oneHopBtn = Array.from(document.querySelectorAll('.graph-actions .editor-btn')).find(b => /一跳/.test(b.textContent));
        const oneHopMs = timed(() => { if (oneHopBtn) oneHopBtn.click(); });
        if (oneHopBtn) oneHopBtn.click();
        const chip = document.querySelector('.graph-chip[data-type]');
        const filterMs = timed(() => { if (chip) chip.click(); });
        if (chip) chip.click();
        const input = document.querySelector('.graph-search-input');
        const searchMs = timed(() => {
          if (!input) return;
          input.value = '合成';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        if (input) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); }
        const svg = document.querySelector('.graph-svg');
        const zoomMs = timed(() => {
          if (svg) svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, clientX: 300, clientY: 200 }));
        });
        const listBtn = Array.from(document.querySelectorAll('.graph-actions .editor-btn')).find(b => /列表/.test(b.textContent));
        const listMs = timed(() => { if (listBtn) listBtn.click(); });
        const listCount = document.querySelectorAll('.graph-list-item').length;
        if (listBtn) listBtn.click();
        return { perf, domNodes, selectMs, oneHopMs, filterMs, searchMs, zoomMs, listMs, listCount };
      });
      if (!args.quiet) console.log('[scale ' + scaleKey + '] graph perf=' + JSON.stringify(out.graph.perf) + ' select=' + out.graph.selectMs + ' filter=' + out.graph.filterMs + ' search=' + out.graph.searchMs);
      await page.evaluate(() => { location.hash = '#/'; });
      await sleep(250);

      // ---- 知识中心（种子收藏/历史/进度） ----
      out.knowledgeSeed = await page.evaluate(async (seed) => {
        try {
          await Knowledge.init();
          for (const p of seed.favorites) await Knowledge.setFlag('post', p.refId, 'fav', true, { title: p.title });
          for (const p of seed.history) await Knowledge.recordView('post', p.refId, { title: p.title });
          for (const p of seed.progress) await Knowledge.saveProgress('post', p.refId, p.progress);
          return { ok: true, counts: await Knowledge.counts() };
        } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
      }, fx.seedKnowledge);
      await page.evaluate(() => { window.__m4b2KNav = performance.now(); location.hash = '#/knowledge?tab=history'; });
      await page.waitForFunction(() => {
        const app = document.getElementById('app');
        return location.hash.indexOf('#/knowledge') === 0 && app && app.textContent.length > 150 && !/正在加载/.test(app.textContent);
      }, null, { timeout: 60000 });
      out.knowledgeRouteMs = r2(await page.evaluate(() => performance.now() - window.__m4b2KNav));
      await sleep(200);
      out.knowledge = await page.evaluate(() => ({
        appNodes: document.querySelectorAll('#app *').length,
        textLen: (document.getElementById('app').textContent || '').length
      }));

      // ---- 文章切换：长文首次 / 第二篇 / 返回长文（缓存） ----
      async function navPost(id) {
        await page.evaluate(x => { window.__m4b2PostNav = performance.now(); location.hash = '#/post/' + x; }, id);
        await page.waitForFunction(() => {
          const b = document.querySelector('.article-detail-body');
          return !!b && b.textContent.length > 50;
        }, null, { timeout: 120000 });
        const ms = await page.evaluate(() => performance.now() - window.__m4b2PostNav);
        await sleep(150);
        return r2(ms);
      }
      out.postSwitch = {
        longPostMs: await navPost(fx.ids.longPost),
        secondPostMs: await navPost(fx.ids.posts[1]),
        backLongMs: await navPost(fx.ids.longPost)
      };
      out.postDom = await page.evaluate(() => ({
        domNodes: document.querySelectorAll('*').length,
        tocLinks: document.querySelectorAll('#tocPanel .toc-link').length,
        bodyChars: (document.querySelector('.article-detail-body') || { textContent: '' }).textContent.length
      }));
      out.metricsEnd = metricDelta(before, await cdpMetrics(client));
      out.longTasks = await page.evaluate(() => (window.__m4b2.longTasks || []).length);
      if (!args.quiet) console.log('[scale ' + scaleKey + '] knowledge route=' + out.knowledgeRouteMs + ' postSwitch=' + JSON.stringify(out.postSwitch));
    } catch (e) {
      out.error = String(e && e.stack || e);
      console.error('[scale ' + scaleKey + '] ERROR', out.error);
    }
    await context.close();
    await new Promise(r => server.close(r));
    results.scales[scaleKey] = out;
  }
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法: node tests/perf/m4b2-measure.js [--suite runtime|scalability|all] [--phase baseline|optimized] [--repeat 5] [--scales A,B,C]');
    return;
  }
  fs.mkdirSync(args.outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: args.channel });
  const meta = {
    phase: args.phase,
    startedAt: new Date().toISOString(),
    browser: browser.version(),
    channel: args.channel,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    root: args.root || ROOT,
    serviceWorkers: 'blocked',
    viewport: '1440x900'
  };
  console.log('[m4b2] phase=' + args.phase + ' browser=' + meta.browser + ' suite=' + args.suite);
  try {
    if (args.suite === 'runtime' || args.suite === 'all') {
      const { server, state } = createServer(ROOT, PREFIX);
      const port = args.port;
      await listen(server, port);
      const base = 'http://127.0.0.1:' + port;
      const rt = await runRuntimeSuite(browser, args, base);
      rt.meta = meta;
      rt.finishedAt = new Date().toISOString();
      fs.writeFileSync(path.join(args.outDir, 'runtime-' + args.phase + '.json'), JSON.stringify(rt, null, 2));
      await new Promise(r => server.close(r));
    }
    if (args.suite === 'scalability' || args.suite === 'all') {
      const sc = await runScalability(browser, args);
      sc.meta = meta;
      sc.finishedAt = new Date().toISOString();
      fs.writeFileSync(path.join(args.outDir, 'scalability-' + args.phase + '.json'), JSON.stringify(sc, null, 2));
    }
  } finally {
    await browser.close();
  }
  console.log('[m4b2] done phase=' + args.phase);
}

main().catch(err => {
  console.error('[m4b2] fatal:', err && err.stack || err);
  process.exit(1);
});
