#!/usr/bin/env node
'use strict';
// M5B-R3 版本交接回归（真实 Chromium）：
// V1 直接由实际 M5A 提交（git archive，不修改版本字符串模拟）导出，V2 使用当前 PR 工作树。
// 覆盖 M5A → M5B 首次手动刷新、草稿恢复、旧页隔离、多标签页、弱网延迟并发、
// 离线/安装失败回退、缓存清理、无多余刷新与事件时序记录。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSwitchServer, listen } = require('./helpers/switch-server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const M5A_COMMIT = 'b65c962ff111f59ec42c7ba28b56e776657d773e';
const M5A_VERSION = '2026-12-18-2';
const SW_VERSION = (/const CACHE_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8')) || [])[1] || '';
const APP_VERSION = (/const APP_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8')) || [])[1] || '';
const P1 = 'smart-manufacturing-joint-simulation-case';
const P2 = 'industrial-production-scheduling-system-architecture';

const checks = [];
function check(name, cond, detail) {
  checks.push({ name, ok: !!cond, detail: detail == null ? '' : String(detail) });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail != null && detail !== '' ? '  (' + String(detail).slice(0, 320) + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const launchOpts = { headless: true };
if (CHANNEL !== 'chromium') launchOpts.channel = CHANNEL;

function copySite(dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const f of ['index.html', '404.html', 'manifest.json', 'robots.txt', 'feed.xml', 'sw.js']) {
    const src = path.join(ROOT, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dest, f));
  }
  for (const d of ['css', 'js', 'vendor', 'icons', 'data', 'notes']) {
    const src = path.join(ROOT, d);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(dest, d), { recursive: true });
  }
}

function exportActualM5A(dest, tmpRoot) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = ['index.html', '404.html', 'manifest.json', 'robots.txt', 'feed.xml', 'sw.js',
    'css', 'js', 'vendor', 'icons', 'data', 'notes', 'posts'];
  const tarPath = path.join(tmpRoot, 'm5a-site.tar');
  try {
    execFileSync('git', ['-C', ROOT, 'archive', '--format=tar', '-o', tarPath, M5A_COMMIT, '--'].concat(entries), { stdio: ['ignore', 'ignore', 'pipe'] });
    execFileSync('tar', ['-xf', tarPath, '-C', dest], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    const msg = String(err && (err.stderr || err.message) || err);
    throw new Error('无法从实际 M5A 提交 ' + M5A_COMMIT + ' 导出 V1（CI 需完整 git 历史 fetch-depth: 0）：' + msg.slice(0, 240));
  } finally {
    try { fs.rmSync(tarPath, { force: true }); } catch (e) {}
  }
}

function parseVersion(src, re) {
  const m = re.exec(src || '');
  return m ? m[1] : '';
}

async function poll(fn, predicate, timeout = 10000, interval = 100) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); } catch (e) { last = { error: String(e && e.message || e) }; }
    if (predicate(last)) return { ok: true, value: last };
    await sleep(interval);
  }
  return { ok: false, value: last };
}

const CONC_PER_REQUEST_TIMEOUT_MS = 10000;
const CONC_GROUP_TIMEOUT_MS = 15000;
const CONC_DIAG_TIMEOUT_MS = 3000;
const CONC_CLEANUP_TIMEOUT_MS = 5000;

// 终态稳态判定（适用于 A / B2 / C2 / D2 / E2 / F3）：与最终断言严格对齐，
// 等待 V2 SW 完成激活（activeState=activated）、版本一致、草稿完整恢复且精确双缓存
// （blog-<ver> 与 blog-rt-<ver>，无旧版本或其他不允许缓存）。
// 仅作用于明确要求双缓存终态的测试检查点，不改变生产 SW 按需创建运行期缓存的契约。
function isFinalHandoffSettled(s, expectedVersion, expectedDraft) {
  if (!s || s.error || !Array.isArray(s.caches)) return false;
  const coreCache = 'blog-' + expectedVersion;
  const runtimeCache = 'blog-rt-' + expectedVersion;
  const expectedCaches = [coreCache, runtimeCache];
  const cachesExact = s.caches.length === expectedCaches.length &&
    expectedCaches.every(name => s.caches.indexOf(name) !== -1) &&
    s.caches.every(name => expectedCaches.indexOf(name) !== -1);
  return s.appVersion === expectedVersion &&
    s.controller === expectedVersion &&
    s.active === expectedVersion &&
    s.activeState === 'activated' &&
    s.waiting === null &&
    !s.installing &&
    s.hasEditor === true &&
    s.editorValue === expectedDraft &&
    s.draftContent === expectedDraft &&
    cachesExact;
}

// 兼容导出别名：保留 F3 已验收函数名
function isF3Settled(s, expectedVersion, expectedDraft) {
  return isFinalHandoffSettled(s, expectedVersion, expectedDraft);
}

// 过渡期同步信号（适用于 C1 与 D 阶段一）：确认页面已进入目标版本、草稿已恢复、
// 新 SW 已接管控制权且旧版本缓存已清理，但刻意不等待 activeState=activated 或完整预热双缓存，
// 以保留首次刷新后 activating / warmOptionalAssets 期间的真实并发测试窗口。
function isTransitionHandoffReady(s, expectedVersion, expectedDraft, oldVersion = M5A_VERSION) {
  if (!s || s.error || !Array.isArray(s.caches)) return false;
  const coreCache = 'blog-' + expectedVersion;
  const activeOk = s.activeState === 'activating' || s.activeState === 'activated';
  const hasCore = s.caches.indexOf(coreCache) !== -1;
  const hasOld = !!(oldVersion && s.caches.some(name => name.indexOf(oldVersion) !== -1));
  return s.appVersion === expectedVersion &&
    s.controller === expectedVersion &&
    s.active === expectedVersion &&
    activeOk &&
    s.waiting === null &&
    !s.installing &&
    s.hasEditor === true &&
    s.editorValue === expectedDraft &&
    s.draftContent === expectedDraft &&
    hasCore &&
    !hasOld;
}

// 页面内有界并发请求执行器（可被 page.evaluate 序列化执行，也可在无浏览器单测中通过 _fetchImpl 直接调用）：
// 第一层保护：每个请求独立 AbortController + 独立超时，完整消费响应体，记录阶段与耗时并清理定时器/流资源。
async function inPageConcurrentFetch(cfg) {
  const urls = Array.isArray(cfg && cfg.urls) ? cfg.urls : [];
  const timeoutMs = Math.max(1, Number(cfg && cfg.perRequestTimeoutMs) || 10000);
  const fetchFn = (cfg && typeof cfg._fetchImpl === 'function') ? cfg._fetchImpl : fetch;
  const globalObj = (typeof window !== 'undefined' && window) ? window : null;
  const tracker = urls.map(u => ({
    url: u,
    stage: 'init',
    elapsedMs: 0,
    headersAtMs: null,
    bodyDoneAtMs: null,
    status: null,
    mismatch: '',
    bodyBytes: 0,
    timedOut: false,
    errorType: null,
    error: null
  }));
  if (globalObj) {
    globalObj.__VH_CONC_PROGRESS__ = {
      scenario: (cfg && cfg.scenario) || 'D-slow-network',
      startedAt: Date.now(),
      requests: tracker
    };
  }
  const runOne = async (u, idx) => {
    const rec = tracker[idx];
    const t0 = Date.now();
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    let abortReject = null;
    let aborted = false;
    const abortPromise = new Promise((_, reject) => { abortReject = reject; });
    abortPromise.catch(() => {});
    const triggerTimeout = () => {
      if (aborted) return;
      aborted = true;
      rec.timedOut = true;
      const prevStage = rec.stage;
      rec.stage = 'timeout-at-' + prevStage;
      rec.errorType = 'TimeoutAbortError';
      rec.error = 'request timeout after ' + timeoutMs + 'ms at ' + prevStage;
      if (ac) { try { ac.abort(); } catch (e) {} }
      const err = new Error(rec.error);
      err.name = 'TimeoutAbortError';
      if (abortReject) abortReject(err);
    };
    timer = setTimeout(triggerTimeout, timeoutMs);
    let resp = null;
    try {
      rec.stage = 'fetching';
      resp = await Promise.race([
        fetchFn(u, ac ? { signal: ac.signal } : undefined),
        abortPromise
      ]);
      rec.headersAtMs = Date.now() - t0;
      rec.status = resp && typeof resp.status === 'number' ? resp.status : null;
      rec.mismatch = (resp && resp.headers && typeof resp.headers.get === 'function')
        ? (resp.headers.get('X-App-Version-Mismatch') || '') : '';
      rec.stage = 'headers-received';
      if (aborted) {
        const err = new Error(rec.error || 'aborted');
        err.name = 'TimeoutAbortError';
        throw err;
      }
      rec.stage = 'reading-body';
      const text = await Promise.race([
        resp && typeof resp.text === 'function' ? resp.text() : Promise.resolve(''),
        abortPromise
      ]);
      rec.bodyBytes = typeof text === 'string' ? text.length : 0;
      rec.bodyDoneAtMs = Date.now() - t0;
      rec.stage = 'done';
    } catch (e) {
      if (resp && resp.body && typeof resp.body.cancel === 'function') {
        try { resp.body.cancel().catch(() => {}); } catch (ce) {}
      }
      if (!rec.timedOut) {
        const prevStage = rec.stage;
        rec.stage = 'error-at-' + prevStage;
        rec.errorType = (e && e.name) ? String(e.name) : 'Error';
        rec.error = String((e && e.message) || e);
      }
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      rec.elapsedMs = Date.now() - t0;
    }
    return rec;
  };
  const results = await Promise.all(urls.map((u, idx) => runOne(u, idx)));
  return { results };
}

// 第二层保护：Node 侧并发组总超时 + 有界诊断采集 + 有界上下文清理，永不吞错或无限等待。
async function runBoundedConcurrentFetch(page, urls, opts) {
  const options = opts || {};
  const perRequestTimeoutMs = Math.max(1, Number(options.perRequestTimeoutMs) || CONC_PER_REQUEST_TIMEOUT_MS);
  const groupTimeoutMs = Math.max(1, Number(options.groupTimeoutMs) || CONC_GROUP_TIMEOUT_MS);
  const diagTimeoutMs = Math.max(1, Number(options.diagTimeoutMs) || CONC_DIAG_TIMEOUT_MS);
  const cleanupTimeoutMs = Math.max(1, Number(options.cleanupTimeoutMs) || CONC_CLEANUP_TIMEOUT_MS);
  const scenario = options.scenario || 'D-slow-network';
  const browserName = options.browserName || CHANNEL;
  const evaluateFn = options.evaluateFn || (cfg => page.evaluate(inPageConcurrentFetch, cfg));
  const diagFn = options.diagFn || (async () => {
    const info = await swInfo(page);
    let progress = null;
    try {
      progress = await page.evaluate(() => window.__VH_CONC_PROGRESS__ || null);
    } catch (e) {}
    return { info, progress };
  });
  const cleanupFn = typeof options.cleanupFn === 'function' ? options.cleanupFn : null;

  const t0 = Date.now();
  let groupTimer = null;
  let outerTimedOut = false;
  let evaluateError = null;
  let payload = null;

  const groupTimeoutPromise = new Promise(resolve => {
    groupTimer = setTimeout(() => {
      outerTimedOut = true;
      resolve({ __outerTimeout: true });
    }, groupTimeoutMs);
  });

  const evalPromise = Promise.resolve()
    .then(() => evaluateFn({ urls, perRequestTimeoutMs, scenario, browser: browserName }))
    .catch(err => ({ __evalError: err }));

  const raceResult = await Promise.race([evalPromise, groupTimeoutPromise]);
  if (groupTimer !== null) {
    clearTimeout(groupTimer);
    groupTimer = null;
  }

  if (raceResult && raceResult.__outerTimeout) {
    outerTimedOut = true;
  } else if (raceResult && raceResult.__evalError) {
    evaluateError = raceResult.__evalError;
  } else {
    payload = raceResult;
  }

  const elapsedMs = Date.now() - t0;
  const results = (payload && Array.isArray(payload.results)) ? payload.results : [];
  const allRequestsOk = !outerTimedOut && !evaluateError &&
    results.length === urls.length &&
    results.every(r => r && r.status === 200 && !r.mismatch && !r.timedOut && !r.error && r.stage === 'done');

  let errorType = null;
  let errorMsg = null;
  if (outerTimedOut) {
    errorType = 'OuterGroupTimeout';
    errorMsg = 'concurrent fetch group timed out after ' + groupTimeoutMs + 'ms (in-page evaluate did not return)';
  } else if (evaluateError) {
    errorType = (evaluateError && evaluateError.name) || 'EvaluateError';
    errorMsg = String((evaluateError && evaluateError.message) || evaluateError);
  } else if (!allRequestsOk) {
    const timedOutReq = results.find(r => r && r.timedOut);
    const errReq = results.find(r => r && r.error);
    const mismatchReq = results.find(r => r && r.mismatch);
    const bad = timedOutReq || errReq || mismatchReq ||
      results.find(r => !r || r.status !== 200 || r.stage !== 'done');
    if (bad && bad.timedOut) {
      errorType = 'RequestTimeout';
      errorMsg = bad.url + ': ' + (bad.error || 'timeout');
    } else if (bad && bad.error) {
      errorType = bad.errorType || 'RequestError';
      errorMsg = bad.url + ': ' + bad.error;
    } else if (bad && bad.mismatch) {
      errorType = 'VersionMismatch';
      errorMsg = bad.url + ': mismatch=' + bad.mismatch + ' status=' + bad.status;
    } else if (bad) {
      errorType = 'UnexpectedStatus';
      errorMsg = bad.url + ': status=' + bad.status + ' stage=' + bad.stage;
    } else {
      errorType = 'IncompleteResults';
      errorMsg = 'expected ' + urls.length + ' results, got ' + results.length;
    }
  }

  let diagnostics = null;
  if (!allRequestsOk) {
    let diagTimer = null;
    let diagTimedOut = false;
    let diagError = null;
    let diagData = null;
    const diagTimeoutPromise = new Promise(resolve => {
      diagTimer = setTimeout(() => { diagTimedOut = true; resolve({ __diagTimeout: true }); }, diagTimeoutMs);
    });
    const diagAttempt = Promise.resolve().then(() => diagFn()).catch(err => ({ __diagError: err }));
    const diagRes = await Promise.race([diagAttempt, diagTimeoutPromise]);
    if (diagTimer !== null) { clearTimeout(diagTimer); diagTimer = null; }
    if (diagRes && diagRes.__diagTimeout) {
      diagTimedOut = true;
    } else if (diagRes && diagRes.__diagError) {
      diagError = String((diagRes.__diagError && diagRes.__diagError.message) || diagRes.__diagError);
    } else {
      diagData = diagRes;
    }

    const info = (diagData && diagData.info) || (diagData && diagData.appVersion !== undefined ? diagData : {}) || {};
    const liveProgress = diagData && diagData.progress && Array.isArray(diagData.progress.requests)
      ? diagData.progress.requests : null;
    const reqSnapshots = results.length > 0
      ? results
      : (liveProgress || urls.map(u => ({
          url: u,
          stage: outerTimedOut ? 'outer-timeout-unknown' : 'unknown',
          elapsedMs,
          headersAtMs: null,
          bodyDoneAtMs: null,
          status: null,
          mismatch: '',
          bodyBytes: 0,
          timedOut: outerTimedOut,
          errorType,
          error: errorMsg
        })));

    const completedUrls = reqSnapshots
      .filter(r => r && r.stage === 'done' && r.status === 200 && !r.mismatch && !r.error && !r.timedOut)
      .map(r => r.url);
    const pendingUrls = reqSnapshots
      .filter(r => !(r && r.stage === 'done' && r.status === 200 && !r.mismatch && !r.error && !r.timedOut))
      .map(r => r.url);

    let cleanupResult = null;
    if (cleanupFn && (outerTimedOut || options.cleanupOnAnyError)) {
      let cTimer = null;
      let cTimedOut = false;
      let cError = null;
      const cTimeout = new Promise(resolve => {
        cTimer = setTimeout(() => { cTimedOut = true; resolve({ __cTimeout: true }); }, cleanupTimeoutMs);
      });
      const cAttempt = Promise.resolve().then(() => cleanupFn()).catch(err => ({ __cError: err }));
      const cRes = await Promise.race([cAttempt, cTimeout]);
      if (cTimer !== null) { clearTimeout(cTimer); cTimer = null; }
      if (cRes && cRes.__cTimeout) cTimedOut = true;
      else if (cRes && cRes.__cError) cError = String((cRes.__cError && cRes.__cError.message) || cRes.__cError);
      cleanupResult = { attempted: true, ok: !cTimedOut && !cError, timedOut: cTimedOut, error: cError };
    }

    diagnostics = {
      scenario,
      browser: browserName,
      elapsedMs,
      errorType,
      error: errorMsg,
      outerTimedOut,
      appVersion: info.appVersion != null ? info.appVersion : null,
      controller: info.controller != null ? info.controller : null,
      active: info.active != null ? info.active : null,
      waiting: info.waiting != null ? info.waiting : null,
      installing: typeof info.installing === 'boolean' ? info.installing : null,
      activeState: info.activeState != null ? info.activeState : null,
      caches: Array.isArray(info.caches) ? info.caches : null,
      completedUrls,
      pendingUrls,
      requests: reqSnapshots.map(r => ({
        url: r.url,
        stage: r.stage,
        elapsedMs: r.elapsedMs,
        headersAtMs: r.headersAtMs != null ? r.headersAtMs : null,
        bodyDoneAtMs: r.bodyDoneAtMs != null ? r.bodyDoneAtMs : null,
        status: r.status != null ? r.status : null,
        mismatch: r.mismatch || '',
        bodyBytes: r.bodyBytes != null ? r.bodyBytes : 0,
        timedOut: !!r.timedOut,
        errorType: r.errorType || null,
        error: r.error || null
      })),
      diagTimedOut,
      diagError,
      cleanupResult
    };
  }

  const completedUrls = results
    .filter(r => r && r.stage === 'done' && r.status === 200 && !r.mismatch && !r.error && !r.timedOut)
    .map(r => r.url);
  const pendingUrls = urls.filter(u => completedUrls.indexOf(u) === -1);

  return {
    ok: allRequestsOk,
    outerTimedOut,
    elapsedMs,
    scenario,
    browser: browserName,
    results,
    completedUrls,
    pendingUrls,
    errorType,
    error: errorMsg,
    diagnostics
  };
}

// 前置确定性专项门禁：在启动真实浏览器前执行 V1–V13 状态机与有界并发单测，
// 任何失败直接以非零退出码阻断 version-handoff 正式套件（保持 120 套注册表与 41 项浏览器断言身份不变）。
function runDeterministicPreflight(unitSpecPath) {
  const target = unitSpecPath || path.join(__dirname, 'version-handoff-settled-unit.spec.js');
  try {
    const out = execFileSync(process.execPath, [target, '--preflight'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30000
    });
    const line = (out || '').trim().split(/\r?\n/).filter(Boolean).pop() || 'PREFLIGHT_UNIT PASS';
    console.log('[PREFLIGHT] ' + line);
    return { ok: true, output: out };
  } catch (err) {
    const stdout = (err && err.stdout) ? String(err.stdout) : '';
    const stderr = (err && err.stderr) ? String(err.stderr) : '';
    const detail = (stdout + '\n' + stderr).trim();
    console.error('FAIL [PREFLIGHT] version-handoff-settled-unit 确定性专项失败 (exit=' + (err && err.status != null ? err.status : 1) + ')');
    if (detail) console.error(detail);
    return { ok: false, status: (err && err.status) || 1, output: detail };
  }
}

async function swInfo(page) {
  return page.evaluate(async () => {
    const queryVersion = w => new Promise(resolve => {
      if (!w) return resolve(null);
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve('timeout'), 800);
      ch.port1.onmessage = e => { clearTimeout(timer); resolve(e.data && e.data.version || null); };
      try { w.postMessage({ type: 'GET_SW_VERSION' }, [ch.port2]); } catch (err) { clearTimeout(timer); resolve(null); }
    });
    let reg = null;
    try { reg = await navigator.serviceWorker.getRegistration(); } catch (err) {}
    const ctrl = navigator.serviceWorker && navigator.serviceWorker.controller;
    const ta = document.getElementById('editorContent');
    const banner = document.getElementById('appUpdateBanner');
    const idMatch = /#\/editor\/([^/?#]+)/.exec(location.hash || '');
    const id = idMatch ? decodeURIComponent(idMatch[1]) : '';
    let draftRaw = '';
    try { draftRaw = id ? (localStorage.getItem('blog_draft_edit::' + id) || '') : ''; } catch (err) {}
    let draftContent = '';
    try { draftContent = draftRaw ? (JSON.parse(draftRaw).content || '') : ''; } catch (err) {}
    return {
      appVersion: window.__APP_VERSION__ || null,
      controller: ctrl ? await queryVersion(ctrl) : null,
      active: reg && reg.active ? await queryVersion(reg.active) : null,
      activeState: reg && reg.active ? reg.active.state : null,
      waiting: reg && reg.waiting ? await queryVersion(reg.waiting) : null,
      installing: !!(reg && reg.installing),
      caches: await caches.keys(),
      hasEditor: !!ta,
      editorValue: ta ? ta.value : '',
      draftRaw,
      draftContent,
      bannerVisible: !!banner && !banner.hidden,
      bannerReason: banner ? (banner.dataset.reason || '') : '',
      sessionStamp: window.__R3_SESSION__ || null
    };
  });
}

async function waitSwStable(page, state, timeout = 25000) {
  const r = await poll(async () => {
    const st = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return {
        ctrl: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
        activeState: reg && reg.active ? reg.active.state : null,
        waiting: !!(reg && reg.waiting),
        installing: !!(reg && reg.installing)
      };
    });
    return st;
  }, st => st.ctrl && st.activeState === 'activated' && !st.waiting && !st.installing, timeout, 120);
  // 再等网络预热安静（旧 SW 的 warmOptionalAssets 可能仍在后台进行）
  let lastHits = -1; let stableTicks = 0;
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const sum = Object.keys(state.hits || {}).reduce((n, k) => n + (state.hits[k] || 0), 0);
    if (sum === lastHits) stableTicks++; else { stableTicks = 0; lastHits = sum; }
    if (stableTicks >= 3) break;
    await sleep(120);
  }
  return r;
}

async function openV1Editor(page, base, id, mark, state, errors) {
  page.on('pageerror', e => errors.push(String(e.message || e)));
  await page.goto(base + PREFIX + '/#/editor/' + id, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => {
    const ta = document.getElementById('editorContent');
    return !!ta && ta.value.length > 50;
  }, null, { timeout: 30000 });
  await waitSwStable(page, state);
  await page.evaluate(() => { window.__R3_SESSION__ = 'm5a-session-' + Math.random().toString(36).slice(2); });
  await page.fill('#editorContent', mark);
  await page.waitForFunction(args => {
    const raw = localStorage.getItem('blog_draft_edit::' + args.id) || '';
    return raw.indexOf(args.mark) !== -1;
  }, { id, mark }, { timeout: 8000 });
  return swInfo(page);
}

async function armInstalledReload(page) {
  await page.evaluate(() => {
    return navigator.serviceWorker.getRegistration().then(reg => {
      if (!reg) return;
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed') {
            console.log('R3_EVENT:installed-click');
            const btn = document.getElementById('appUpdateReload');
            if (btn) btn.click(); else location.reload();
          }
        });
      });
    });
  });
}

async function triggerUpdate(page) {
  await page.evaluate(() => navigator.serviceWorker.getRegistration()
    .then(r => r && r.update && r.update()).catch(() => null)).catch(() => {});
}

async function clickReloadAndWait(page, timeout = 30000) {
  const nav = page.waitForNavigation({ waitUntil: 'load', timeout }).catch(() => null);
  await page.click('#appUpdateReload');
  await nav;
}

function attachRecorder(page, base) {
  const rec = {
    navRequests: [], responses: [], errors: [], installedClick: false,
    reqStarts: new Map(), reqEnds: new Map(), timeline: []
  };
  const now = () => Date.now();
  page.on('request', r => {
    const u = r.url();
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) {
      rec.navRequests.push({ t: now(), url: u });
      rec.timeline.push({ t: now(), ev: 'navigation-request', url: u.split(PREFIX)[1] || '/' });
    }
    if (u.indexOf(base + PREFIX) === 0) rec.reqStarts.set(r, now());
  });
  page.on('requestfinished', r => {
    const u = r.url();
    if (u.indexOf(base + PREFIX) === 0) rec.reqEnds.set(r, now());
  });
  page.on('response', r => {
    const u = r.url();
    if (u.indexOf(base + PREFIX) !== 0) return;
    const item = { t: now(), url: u.split(PREFIX)[1] || '/', status: r.status(), mismatch: r.headers()['x-app-version-mismatch'] || '' };
    rec.responses.push(item);
    if (item.status >= 400 || /\.md$|\/js\/app\.js$|\/js\/editor\.js$/.test(item.url)) {
      rec.timeline.push({ t: item.t, ev: 'resource-response', url: item.url, status: item.status, mismatch: item.mismatch });
    }
  });
  page.on('pageerror', e => {
    rec.errors.push(String(e.message || e));
    rec.timeline.push({ t: now(), ev: 'pageerror', message: String(e.message || e) });
  });
  page.on('console', msg => {
    const text = (msg && msg.text && msg.text()) || '';
    if (text.indexOf('R3_EVENT:') === 0) {
      if (text === 'R3_EVENT:installed-click') rec.installedClick = true;
      rec.timeline.push({ t: now(), ev: text.slice('R3_EVENT:'.length) });
    }
  });
  return rec;
}

if (require.main === module) {
(async () => {
  const preflight = runDeterministicPreflight();
  if (!preflight.ok) {
    process.exit(preflight.status || 1);
  }
  const { chromium } = require('playwright');
  // 静态预检：V1 必须是真实 M5A 提交，V2 必须是当前工作树。
  const gitSw = execFileSync('git', ['-C', ROOT, 'show', M5A_COMMIT + ':sw.js'], { encoding: 'utf8' });
  const gitApp = execFileSync('git', ['-C', ROOT, 'show', M5A_COMMIT + ':js/app.js'], { encoding: 'utf8' });
  const gitSwVersion = parseVersion(gitSw, /const CACHE_VERSION = '([^']+)'/);
  const gitAppVersion = parseVersion(gitApp, /const APP_VERSION = '([^']+)'/);
  check('R0 实际 M5A 提交版本基线为 2026-12-18-2',
    gitSwVersion === M5A_VERSION && gitAppVersion === M5A_VERSION, gitSwVersion + '/' + gitAppVersion);
  check('R0 当前 V2 SW 与 APP 版本一致且不同于 M5A',
    SW_VERSION === APP_VERSION && SW_VERSION !== M5A_VERSION && /^\d{4}-\d{2}-\d{2}-\d+$/.test(SW_VERSION),
    APP_VERSION + ' / ' + SW_VERSION);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm5b-r3-handoff-'));
  const v1 = path.join(tmp, 'v1');
  const v2 = path.join(tmp, 'v2');
  exportActualM5A(v1, tmp);
  copySite(v2);
  check('R0 V1 站点 sw.js/app.js 与实际 M5A 提交字节一致（非改版本号模拟）',
    fs.readFileSync(path.join(v1, 'sw.js'), 'utf8') === gitSw &&
    fs.readFileSync(path.join(v1, 'js', 'app.js'), 'utf8') === gitApp,
    'commit=' + M5A_COMMIT.slice(0, 7));
  check('R0 V2 站点 sw.js/app.js 与当前 PR 工作树一致',
    fs.readFileSync(path.join(v2, 'sw.js'), 'utf8') === fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8') &&
    fs.readFileSync(path.join(v2, 'js', 'app.js'), 'utf8') === fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8'));

  const pair = createSwitchServer({ roots: [v1, v2], prefix: PREFIX });
  const state = pair.state;
  state.active = 0; state.faults = {}; state.override = {}; state.delay = {};
  const port = await listen(pair.server, 0);
  const base = 'http://127.0.0.1:' + port;
  let browser = null;
  const allTimelines = [];

  try {
    browser = await chromium.launch(launchOpts);

    // ============================================================ A：原始首刷 503 回归（installed 即点）
    {
      console.log('\n=== A M5A -> M5B 首次手动刷新（installed 竞态） ===');
      state.active = 0; state.faults = {}; state.override = {}; state.delay = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const rec = attachRecorder(page, base);
      const mark = 'M5B-R3-FIRST-REFRESH-DRAFT';
      await openV1Editor(page, base, P1, mark, state, rec.errors);
      const before = await swInfo(page);
      check('A1 首刷前页面运行实际 M5A 版本且编辑器/草稿就绪',
        before.appVersion === M5A_VERSION && before.controller === M5A_VERSION &&
        before.hasEditor && before.editorValue === mark && before.draftContent === mark,
        JSON.stringify({ ver: before.appVersion, ctrl: before.controller, hasEditor: before.hasEditor }));
      check('A1 首刷前只有 M5A 版本缓存',
        before.caches.some(n => n.indexOf(M5A_VERSION) !== -1) && !before.caches.some(n => n.indexOf(SW_VERSION) !== -1),
        before.caches.join(','));

      rec.navRequests.length = 0; rec.responses.length = 0; rec.timeline.length = 0;
      await armInstalledReload(page);
      state.active = 1;
      const navP = page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
      await triggerUpdate(page);
      await navP;
      await page.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 20000 }).catch(() => {});
      const settled = await poll(() => swInfo(page), s => isFinalHandoffSettled(s, SW_VERSION, mark), 12000, 150);
      const after = settled.value || {};
      const afterCaches = Array.isArray(after.caches) ? after.caches : [];
      await sleep(700);
      const afterStable = await swInfo(page);
      const statuses = rec.responses;
      const bodyResp = statuses.find(r => r.url.indexOf('/data/posts/' + P1 + '.md') === 0);
      const bodyBad = statuses.filter(r => r.url.indexOf('/data/posts/' + P1 + '.md') === 0 && r.status >= 400);
      const any503 = statuses.filter(r => r.status === 503);
      const navCount = rec.navRequests.length;

      check('A2 首次刷新来自 installed 状态点击且只发生一次手动导航（无重复刷新）',
        rec.installedClick && navCount === 1 &&
        rec.navRequests.length === 1 && afterStable.appVersion === SW_VERSION,
        JSON.stringify({ installedClick: rec.installedClick, navCount, navUrls: rec.navRequests.map(r => r.url) }));
      check('A3 首次刷新后进入 V2 且编辑器正文加载成功',
        after.appVersion === SW_VERSION && after.hasEditor && after.editorValue === mark,
        JSON.stringify({ settledOk: settled.ok, ver: after.appVersion, hasEditor: after.hasEditor, val: String(after.editorValue || '').slice(0, 30) }));
      check('A4 首次刷新正文请求 200 且未出现 503 版本不匹配',
        !!bodyResp && bodyResp.status === 200 && bodyBad.length === 0 && any503.length === 0,
        JSON.stringify({ bodyResp, any503: any503.slice(0, 3) }));
      check('A5 未保存草稿准确恢复（编辑器正文与 localStorage 一致）',
        after.draftContent === mark && after.editorValue === mark && String(after.draftRaw || '').indexOf(mark) !== -1,
        JSON.stringify({ draft: String(after.draftContent || '').slice(0, 30), val: String(after.editorValue || '').slice(0, 30) }));
      check('A6 首刷后 V2 SW 完成接管（active/controller 均为 V2，无 waiting）',
        after.active === SW_VERSION && after.controller === SW_VERSION && after.activeState === 'activated' &&
        after.waiting === null && !after.installing,
        JSON.stringify({ active: after.active, activeState: after.activeState, ctrl: after.controller, waiting: after.waiting }));
      check('A7 新旧缓存清理：仅保留 V2 的 CACHE 与 CACHE_RT',
        afterCaches.length === 2 && afterCaches.every(n => n.indexOf(SW_VERSION) !== -1) &&
        !afterCaches.some(n => n.indexOf(M5A_VERSION) !== -1),
        afterCaches.join(','));
      check('A8 横幅在兼容版本接管后不残留，页面持续稳定无额外导航',
        afterStable.bannerVisible === false && rec.navRequests.length === 1,
        JSON.stringify({ banner: afterStable.bannerVisible, nav: rec.navRequests.length }));
      check('A9 首刷过程无未捕获异常', rec.errors.length === 0, rec.errors.slice(0, 3).join(' | '));

      const tl = { scenario: 'A-installed-first-refresh', installedClick: rec.installedClick, navRequests: rec.navRequests, responses: statuses, timeline: rec.timeline };
      allTimelines.push(tl);
      const navIndex = rec.timeline.findIndex(x => x.ev === 'navigation-request');
      const clickIndex = rec.timeline.findIndex(x => x.ev === 'installed-click');
      const bodyIndex = rec.timeline.findIndex(x => x.ev === 'resource-response' && x.url.indexOf('/data/posts/' + P1 + '.md') === 0);
      check('A10 事件时序包含 installed 点击→导航→正文资源记录且顺序有效',
        clickIndex >= 0 && navIndex > clickIndex && bodyIndex > navIndex &&
        rec.timeline[bodyIndex].status === 200 && rec.timeline[bodyIndex].mismatch === '',
        JSON.stringify(rec.timeline.map(x => x.ev + ':' + (x.url || '') + (x.status ? '@' + x.status : ''))).slice(0, 300));
      await ctx.close();
    }

    // ============================================================ B：旧页面刷新前隔离 + 延迟资源 503
    {
      console.log('\n=== B 旧页面刷新前版本隔离 ===');
      state.active = 0; state.faults = {}; state.override = {}; state.delay = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const rec = attachRecorder(page, base);
      const mark = 'M5B-R3-OLD-PAGE-ISOLATE-DRAFT';
      await openV1Editor(page, base, P1, mark, state, rec.errors);
      const stampBefore = await page.evaluate(() => window.__R3_SESSION__);
      state.active = 1;
      await triggerUpdate(page);
      const upgraded = await poll(() => swInfo(page), s =>
        s.active === SW_VERSION && s.controller === SW_VERSION && s.waiting === null, 12000, 120);
      const oldInfo = upgraded.value;
      const iso = await page.evaluate(async () => {
        const r = await fetch('js/tech-navigation.js');
        const text = await r.text();
        return { status: r.status, mismatch: r.headers.get('X-App-Version-Mismatch') || '', body: text.slice(0, 80),
          mark: window.__LAZY_MARK_TECH__ || null, tech: typeof window.TechNavigation };
      });
      const oldStable = await swInfo(page);
      check('B1 新版本接管后旧页面不自动刷新，保持 M5A 版本与会话',
        oldStable.appVersion === M5A_VERSION && oldStable.sessionStamp === stampBefore &&
        oldStable.hasEditor && oldStable.editorValue === mark,
        JSON.stringify({ ver: oldStable.appVersion, stamp: oldStable.sessionStamp }));
      check('B2 旧页面显示受控刷新提示且草稿保持',
        oldStable.bannerVisible === true && oldStable.draftContent === mark,
        JSON.stringify({ banner: oldStable.bannerVisible, reason: oldStable.bannerReason }));
      check('B3 旧页面刷新前延迟资源被受控 503 拒绝且不加载 V2 模块',
        iso.status === 503 && iso.mismatch === '1' && iso.mark === null && iso.tech === 'undefined' &&
        iso.body.indexOf('client_version_mismatch') !== -1,
        JSON.stringify(iso));
      rec.navRequests.length = 0; rec.responses.length = 0; rec.errors.length = 0;
      const navP = page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
      await page.click('#appUpdateReload');
      await navP;
      await page.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 20000 }).catch(() => {});
      const settled = await poll(() => swInfo(page), s => isFinalHandoffSettled(s, SW_VERSION, mark), 12000, 150);
      const after = settled.value || {};
      const afterCaches = Array.isArray(after.caches) ? after.caches : [];
      check('B4 旧页面手动点击刷新后首次进入 V2 并恢复草稿',
        after.appVersion === SW_VERSION && after.hasEditor && after.editorValue === mark && after.draftContent === mark,
        JSON.stringify({ settledOk: settled.ok, ver: after.appVersion, activeState: after.activeState, hasEditor: after.hasEditor, val: String(after.editorValue || '').slice(0, 30) }));
      check('B5 刷新仅一次导航、无 503、无未捕获异常',
        rec.navRequests.length === 1 && !rec.responses.some(r => r.status >= 400) && rec.errors.length === 0,
        JSON.stringify({ nav: rec.navRequests.length, bad: rec.responses.filter(r => r.status >= 400).slice(0, 3), errs: rec.errors.slice(0, 2) }));
      check('B6 刷新后仅保留 V2 缓存',
        after.activeState === 'activated' && afterCaches.length === 2 && afterCaches.every(n => n.indexOf(SW_VERSION) !== -1),
        afterCaches.join(','));
      allTimelines.push({ scenario: 'B-old-page-isolation', isolatedFetch: iso, navRequests: rec.navRequests, responses: rec.responses });
      await ctx.close();
    }

    // ============================================================ C：多标签页各自升级
    {
      console.log('\n=== C 多标签页各自正确升级 ===');
      state.active = 0; state.faults = {}; state.override = {}; state.delay = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const p1 = await ctx.newPage();
      const errs1 = []; const rec1 = attachRecorder(p1, base);
      const mark1 = 'M5B-R3-MULTITAB-P1-DRAFT';
      await openV1Editor(p1, base, P1, mark1, state, errs1);
      const p2 = await ctx.newPage();
      const errs2 = []; const rec2 = attachRecorder(p2, base);
      const mark2 = 'M5B-R3-MULTITAB-P2-DRAFT';
      await openV1Editor(p2, base, P2, mark2, state, errs2);
      const stamp2 = await p2.evaluate(() => window.__R3_SESSION__);
      check('C1 两个标签页初始均为 M5A 且草稿分别写入',
        errs1.length === 0 && errs2.length === 0 &&
        (await swInfo(p1)).appVersion === M5A_VERSION && (await swInfo(p2)).appVersion === M5A_VERSION,
        JSON.stringify({ p1: (await swInfo(p1)).editorValue.slice(0, 20), p2: (await swInfo(p2)).editorValue.slice(0, 20) }));

      rec1.navRequests.length = 0; rec2.navRequests.length = 0;
      await armInstalledReload(p1);
      state.active = 1;
      const navP = p1.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
      await triggerUpdate(p1);
      await navP;
      await p1.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 20000 }).catch(() => {});
      const p1Settled = await poll(() => swInfo(p1), s => isTransitionHandoffReady(s, SW_VERSION, mark1), 12000, 150);
      const p1After = p1Settled.value || {};
      const p2Old = await swInfo(p2);
      {
        const p2Iso = await p2.evaluate(async () => {
          const r = await fetch('js/tech-navigation.js');
          return { status: r.status, mismatch: r.headers.get('X-App-Version-Mismatch') || '', mark: window.__LAZY_MARK_TECH__ || null };
        });
        check('C2 第一个标签页首刷进入 V2 并恢复草稿',
          p1After.appVersion === SW_VERSION && p1After.editorValue === mark1 && p1After.draftContent === mark1,
          JSON.stringify({ ver: p1After.appVersion, val: p1After.editorValue.slice(0, 25) }));
        check('C3 第二个旧标签页未自动刷新、保持 M5A 会话并受隔离保护',
          p2Old.appVersion === M5A_VERSION && p2Old.sessionStamp === stamp2 && p2Old.hasEditor &&
          p2Old.editorValue === mark2 && p2Old.bannerVisible && p2Iso.status === 503 && p2Iso.mismatch === '1' && p2Iso.mark === null,
          JSON.stringify({ ver: p2Old.appVersion, banner: p2Old.bannerVisible, iso: p2Iso }));
        rec2.navRequests.length = 0;
        const nav2 = p2.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
        await p2.click('#appUpdateReload');
        await nav2;
        await p2.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 20000 }).catch(() => {});
        const p2Settled = await poll(() => swInfo(p2), s => isFinalHandoffSettled(s, SW_VERSION, mark2), 12000, 150);
        const p2After = p2Settled.value || {};
        const p2Caches = Array.isArray(p2After.caches) ? p2After.caches : [];
        const p1Again = await swInfo(p1);
        check('C4 第二个标签页刷新后也进入 V2 并恢复各自草稿',
          p2After.appVersion === SW_VERSION && p2After.editorValue === mark2 && p2After.draftContent === mark2,
          JSON.stringify({ settledOk: p2Settled.ok, ver: p2After.appVersion, activeState: p2After.activeState, val: String(p2After.editorValue || '').slice(0, 25) }));
        check('C5 两标签页各自仅一次导航且缓存清理为 V2',
          rec1.navRequests.length === 1 && rec2.navRequests.length === 1 &&
          p2After.activeState === 'activated' && p2Caches.length === 2 && p2Caches.every(n => n.indexOf(SW_VERSION) !== -1) &&
          p1Again.appVersion === SW_VERSION,
          JSON.stringify({ nav1: rec1.navRequests.length, nav2: rec2.navRequests.length, activeState: p2After.activeState, caches: p2After.caches }));
        check('C6 多标签页流程无未捕获异常', errs1.length === 0 && errs2.length === 0 && rec1.errors.length === 0 && rec2.errors.length === 0,
          errs1.concat(errs2, rec1.errors, rec2.errors).slice(0, 3).join(' | '));
        allTimelines.push({ scenario: 'C-multitab', p1Nav: rec1.navRequests, p2Nav: rec2.navRequests });
      }
      await ctx.close();
    }

    // ============================================================ D：弱网延迟与并发请求
    {
      console.log('\n=== D 首次刷新期间请求并发与网络延迟（弱网） ===');
      state.active = 0; state.faults = {}; state.override = {}; state.delay = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const rec = attachRecorder(page, base);
      const mark = 'M5B-R3-SLOW-NETWORK-DRAFT';
      await openV1Editor(page, base, P1, mark, state, rec.errors);
      // 初始页面已稳定后才施加应用资源延迟（模拟发布时弱网；index 70ms 仍低于 M5A 150ms 快照阈值）
      state.delay = {
        '/index.html': 70,
        '/js/app.js': 220,
        '/js/editor.js': 350,
        ['/data/posts/' + P1 + '.md']: 450,
        '/js/knowledge.js': 200
      };
      rec.navRequests.length = 0; rec.responses.length = 0; rec.timeline.length = 0;
      rec.reqStarts.clear(); rec.reqEnds.clear();
      const t0 = Date.now();
      await armInstalledReload(page);
      state.active = 1;
      const navP = page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
      await triggerUpdate(page);
      await navP;
      await page.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 20000 }).catch(() => {});
      // 阶段一（过渡期同步）：确认 V2 页面与草稿已就绪、V2 SW 已接管且正文已返回，
      // 刻意不等待 activeState=activated 或完整预热双缓存，保留首次刷新后过渡期并发请求窗口。
      const transition = await poll(() => swInfo(page), s =>
        isTransitionHandoffReady(s, SW_VERSION, mark) &&
        rec.responses.some(r => r.url.indexOf('/data/posts/' + P1 + '.md') === 0),
        15000, 150);
      const transitionInfo = transition.value || {};
      const transitionMs = Date.now() - t0;

      const reqs = [];
      for (const [req, start] of rec.reqStarts.entries()) {
        const end = rec.reqEnds.get(req);
        if (!end) continue;
        const u = req.url();
        if (u.indexOf(base + PREFIX) !== 0) continue;
        reqs.push({ url: u.split(PREFIX)[1] || '/', start, end });
      }
      const firstScreen = reqs.filter(r => r.url === '/js/app.js' || r.url === '/js/knowledge.js' || r.url === '/js/editor.js' || r.url === '/');
      let overlapped = false;
      for (let i = 0; i < firstScreen.length; i++) {
        for (let j = i + 1; j < firstScreen.length; j++) {
          if (firstScreen[i].start < firstScreen[j].end && firstScreen[j].start < firstScreen[i].end) overlapped = true;
        }
      }
      const bodyResp = rec.responses.find(r => r.url.indexOf('/data/posts/' + P1 + '.md') === 0);

      // 过渡期有界并发请求（单请求 10s AbortController + Node 外层 15s 总超时 + 完整消费响应体）
      let ctxClosed = false;
      const closeCtxBounded = async () => {
        if (ctxClosed) return;
        ctxClosed = true;
        let t = null;
        try {
          await Promise.race([
            ctx.close().catch(() => {}),
            new Promise(resolve => { t = setTimeout(resolve, CONC_CLEANUP_TIMEOUT_MS); })
          ]);
        } finally {
          if (t !== null) clearTimeout(t);
        }
      };
      const concUrls = ['js/tech-navigation.js', 'js/courses.js', 'data/posts/' + P2 + '.md'];
      const conc = await runBoundedConcurrentFetch(page, concUrls, {
        perRequestTimeoutMs: CONC_PER_REQUEST_TIMEOUT_MS,
        groupTimeoutMs: CONC_GROUP_TIMEOUT_MS,
        diagTimeoutMs: CONC_DIAG_TIMEOUT_MS,
        cleanupTimeoutMs: CONC_CLEANUP_TIMEOUT_MS,
        scenario: 'D-slow-network',
        browserName: CHANNEL,
        cleanupFn: closeCtxBounded
      });
      if (!conc.ok && conc.diagnostics) {
        console.error('SCENARIO_D_CONC_DIAG ' + JSON.stringify(conc.diagnostics));
      }

      // 阶段二（稳定终态同步）：在过渡期并发完成后等待 V2 SW 完成激活与精确双缓存终态
      let settled = { ok: false, value: transitionInfo };
      if (!conc.outerTimedOut && !ctxClosed) {
        settled = await poll(() => swInfo(page), s => isFinalHandoffSettled(s, SW_VERSION, mark), 15000, 150);
      } else if (conc.diagnostics) {
        settled = { ok: false, value: conc.diagnostics };
      }
      const after = settled.value || {};
      const afterCaches = Array.isArray(after.caches) ? after.caches : [];
      const slowMs = Date.now() - t0;
      const badResponses = rec.responses.filter(r => r.status >= 400);

      check('D1 弱网首次刷新后进入 V2 且正文/草稿恢复成功（无 503）',
        after.appVersion === SW_VERSION && after.hasEditor && after.editorValue === mark &&
        after.draftContent === mark && !!bodyResp && bodyResp.status === 200 && badResponses.length === 0,
        JSON.stringify({ ver: after.appVersion, transitionMs, ms: slowMs, transitionState: transitionInfo.activeState, body: bodyResp, bad: badResponses.slice(0, 3) }));
      check('D2 首次刷新期间并发首屏请求重叠发生（延迟注入生效）',
        overlapped && firstScreen.length >= 3,
        JSON.stringify(firstScreen.map(r => [r.url, r.end - r.start])));
      check('D3 刷新后 V2 接管且仅保留 V2 缓存、仅一次导航',
        after.active === SW_VERSION && after.controller === SW_VERSION && after.activeState === 'activated' &&
        after.waiting === null && !after.installing &&
        afterCaches.length === 2 && afterCaches.every(n => n.indexOf(SW_VERSION) !== -1) && rec.navRequests.length === 1,
        JSON.stringify({ settledOk: settled.ok, active: after.active, activeState: after.activeState, ctrl: after.controller, waiting: after.waiting, caches: after.caches, nav: rec.navRequests.length }));
      check('D4 刷新后并发获取延迟资源/正文均正常返回 200 无版本不匹配',
        conc.ok && conc.results.length === concUrls.length &&
        conc.results.every(x => x.status === 200 && !x.mismatch && !x.timedOut && !x.error && x.stage === 'done'),
        JSON.stringify(conc.ok
          ? conc.results.map(x => ({ u: x.url, status: x.status, stage: x.stage, bytes: x.bodyBytes, ms: x.elapsedMs }))
          : conc.diagnostics));
      check('D5 弱网首刷无未捕获异常且无横幅残留',
        rec.errors.length === 0 && after.bannerVisible === false,
        JSON.stringify({ errs: rec.errors.slice(0, 2), banner: after.bannerVisible }));
      allTimelines.push({
        scenario: 'D-slow-network',
        transitionMs,
        transitionState: transitionInfo.activeState || null,
        transitionCaches: transitionInfo.caches || [],
        slowMs,
        finalState: after.activeState || null,
        concOk: conc.ok,
        concElapsedMs: conc.elapsedMs,
        concDiagnostics: conc.diagnostics,
        navRequests: rec.navRequests,
        slowResponses: rec.responses.filter(r => /\.md$|app\.js|editor\.js|knowledge\.js/.test(r.url))
      });
      await closeCtxBounded();
      state.delay = {};
    }

    // ============================================================ E：离线回退与恢复
    {
      console.log('\n=== E 离线回退 ===');
      state.active = 0; state.faults = {}; state.override = {}; state.delay = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const rec = attachRecorder(page, base);
      const mark = 'M5B-R3-OFFLINE-DRAFT';
      await openV1Editor(page, base, P1, mark, state, rec.errors);
      state.active = 1;
      state.faults['/sw.js'] = 503; // 离线/网络不可用：阻止 SW 更新检查拿到新脚本
      await ctx.setOffline(true);
      await triggerUpdate(page);
      await sleep(900);
      const off = await swInfo(page);
      check('E1 离线更新尝试不破坏旧页面：保持 M5A、编辑器与草稿仍在',
        off.appVersion === M5A_VERSION && off.controller === M5A_VERSION && off.hasEditor &&
        off.editorValue === mark && off.draftContent === mark,
        JSON.stringify({ ver: off.appVersion, ctrl: off.controller, hasEditor: off.hasEditor }));
      check('E2 离线更新失败不遗留 V2 半成品缓存且无未捕获异常',
        !off.installing && !off.waiting && off.caches.some(n => n.indexOf(M5A_VERSION) !== -1) &&
        !off.caches.some(n => n.indexOf(SW_VERSION) !== -1) && rec.errors.length === 0,
        JSON.stringify({ caches: off.caches, installing: off.installing, waiting: off.waiting, errs: rec.errors.slice(0, 2) }));
      // 离线期间旧版本离线缓存仍可渲染首页，草稿保留
      await page.evaluate(id => { location.hash = '#/'; }, P1);
      await sleep(450);
      const offHome = await page.evaluate(() => ({ cards: document.querySelectorAll('#app .article-card').length, ver: window.__APP_VERSION__ }));
      await page.evaluate(id => { location.hash = '#/editor/' + id; }, P1);
      await sleep(800);
      const offBack = await swInfo(page);
      check('E3 离线期间旧版缓存可继续渲染首页并返回编辑器，草稿不丢',
        offHome.cards > 0 && offHome.ver === M5A_VERSION &&
        offBack.hasEditor && offBack.editorValue === mark && offBack.draftContent === mark,
        JSON.stringify({ cards: offHome.cards, hasEditor: offBack.hasEditor, val: offBack.editorValue.slice(0, 20) }));

      delete state.faults['/sw.js'];
      await ctx.setOffline(false);
      rec.navRequests.length = 0; rec.responses.length = 0;
      await triggerUpdate(page);
      const banner = await poll(() => page.evaluate(() => {
        const b = document.getElementById('appUpdateBanner');
        return { visible: !!b && !b.hidden, reason: b ? (b.dataset.reason || '') : '' };
      }), b => b.visible, 12000, 120);
      if (banner.ok) {
        const navP = page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
        await page.click('#appUpdateReload');
        await navP;
      } else {
        await page.reload({ waitUntil: 'load', timeout: 30000 });
      }
      await page.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 20000 }).catch(() => {});
      const settled = await poll(() => swInfo(page), s => isFinalHandoffSettled(s, SW_VERSION, mark), 12000, 150);
      const after = settled.value || {};
      const afterCaches = Array.isArray(after.caches) ? after.caches : [];
      check('E4 恢复联网后首次刷新进入 V2 并恢复草稿，仅保留 V2 缓存',
        banner.ok && after.appVersion === SW_VERSION && after.activeState === 'activated' &&
        after.editorValue === mark && after.draftContent === mark &&
        afterCaches.length === 2 && afterCaches.every(n => n.indexOf(SW_VERSION) !== -1),
        JSON.stringify({ settledOk: settled.ok, banner: banner.value, ver: after.appVersion, activeState: after.activeState, caches: after.caches }));
      check('E5 离线恢复流程无未捕获异常且首次刷新无 503',
        rec.errors.length === 0 && !rec.responses.some(r => r.status === 503),
        JSON.stringify({ errs: rec.errors.slice(0, 2), bad: rec.responses.filter(r => r.status >= 400).slice(0, 3) }));
      allTimelines.push({ scenario: 'E-offline-fallback', offline: off, recovered: after });
      await ctx.close();
    }

    // ============================================================ F：安装失败回退与重试
    {
      console.log('\n=== F 安装失败回退 ===');
      state.active = 0; state.faults = {}; state.override = {}; state.delay = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const rec = attachRecorder(page, base);
      const mark = 'M5B-R3-INSTALL-FAIL-DRAFT';
      await openV1Editor(page, base, P1, mark, state, rec.errors);
      state.active = 1;
      state.faults['/vendor/purify.min.js'] = 500;
      const swHitsBefore = state.hits['/sw.js'] || 0;
      await triggerUpdate(page);
      const failed = await poll(async () => {
        const info = await swInfo(page);
        return { info, swHits: state.hits['/sw.js'] || 0 };
      }, x => x.swHits > swHitsBefore && !x.info.installing && !x.info.waiting &&
        x.info.caches.some(n => n.indexOf(M5A_VERSION) !== -1) &&
        !x.info.caches.some(n => n.indexOf(SW_VERSION) !== -1), 12000, 150);
      const failInfo = failed.value && failed.value.info || {};
      check('F1 新版安装失败（必需资源 500）时清理半成品缓存并保留旧版本',
        failed.ok && failInfo.appVersion === M5A_VERSION && failInfo.hasEditor &&
        failInfo.editorValue === mark && failInfo.controller === M5A_VERSION &&
        !failInfo.installing && !failInfo.waiting && failInfo.activeState === 'activated',
        JSON.stringify({ ok: failed.ok, ver: failInfo.appVersion, caches: failInfo.caches, waiting: failInfo.waiting }));
      const iso = await page.evaluate(async () => {
        const r = await fetch('js/editor.js');
        return { status: r.status, mismatch: r.headers.get('X-App-Version-Mismatch') || '' };
      });
      check('F2 安装失败窗口期旧页面延迟资源仍被版本隔离（503 + 版本头）',
        iso.status === 503 && iso.mismatch === '1', JSON.stringify(iso));

      delete state.faults['/vendor/purify.min.js'];
      rec.navRequests.length = 0; rec.responses.length = 0;
      await triggerUpdate(page);
      const retryBanner = await poll(() => page.evaluate(() => {
        const b = document.getElementById('appUpdateBanner');
        return { visible: !!b && !b.hidden, reason: b ? (b.dataset.reason || '') : '' };
      }), b => b.visible, 12000, 120);
      if (retryBanner.ok) {
        const navP = page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
        await page.click('#appUpdateReload');
        await navP;
      } else {
        await page.reload({ waitUntil: 'load', timeout: 30000 });
      }
      await page.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 20000 }).catch(() => {});
      const settled = await poll(() => swInfo(page), s => isF3Settled(s, SW_VERSION, mark), 12000, 150);
      const after = settled.value || {};
      const afterCaches = Array.isArray(after.caches) ? after.caches : [];
      check('F3 故障恢复后重试首次刷新成功进入 V2 并恢复草稿',
        after.appVersion === SW_VERSION && after.hasEditor && after.editorValue === mark &&
        after.draftContent === mark && afterCaches.length === 2 &&
        afterCaches.every(n => n.indexOf(SW_VERSION) !== -1),
        JSON.stringify({
          settledOk: settled.ok,
          ver: after.appVersion,
          val: String(after.editorValue || '').slice(0, 25),
          activeState: after.activeState,
          controller: after.controller,
          active: after.active,
          caches: after.caches,
          error: after.error || null
        }));
      check('F4 重试首刷仅一次导航、无 503、无未捕获异常',
        rec.navRequests.length === 1 && !rec.responses.some(r => r.status >= 400) && rec.errors.length === 0,
        JSON.stringify({ nav: rec.navRequests.length, bad: rec.responses.filter(r => r.status >= 400).slice(0, 3), errs: rec.errors.slice(0, 2) }));
      allTimelines.push({ scenario: 'F-install-failure', failed: failInfo, recovered: after });
      await ctx.close();
    }

    // ============================================================ 事件时序汇总（记录证据）
    try {
      const evDir = path.join(ROOT, 'tests', 'browser', 'artifacts');
      fs.mkdirSync(evDir, { recursive: true });
      fs.writeFileSync(path.join(evDir, 'm5b-r3-event-timeline.json'), JSON.stringify({
        generatedAt: new Date().toISOString(),
        m5aCommit: M5A_COMMIT,
        v1Version: M5A_VERSION,
        v2Version: SW_VERSION,
        scenarios: allTimelines
      }, null, 2));
    } catch (e) { /* 证据写入失败不改变断言 */ }
    console.log('R3_TIMELINE_SCENARIOS=' + allTimelines.length + ' scenarios=' + allTimelines.map(x => x.scenario).join(','));
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { pair.server.close(); } catch (e) {}
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }

  const failedChecks = checks.filter(c => !c.ok);
  console.log('\n共 ' + checks.length + ' 项，PASS ' + (checks.length - failedChecks.length) + '，FAIL ' + failedChecks.length);
  if (failedChecks.length) {
    console.log('失败项：');
    failedChecks.forEach(f => console.log(' - ' + f.name + (f.detail ? ' :: ' + f.detail : '')));
    process.exit(1);
  }
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(1); });
} else {
  module.exports = {
    isFinalHandoffSettled,
    isF3Settled,
    isTransitionHandoffReady,
    inPageConcurrentFetch,
    runBoundedConcurrentFetch,
    runDeterministicPreflight,
    poll,
    SW_VERSION,
    M5A_VERSION,
    CONC_PER_REQUEST_TIMEOUT_MS,
    CONC_GROUP_TIMEOUT_MS,
    CONC_DIAG_TIMEOUT_MS,
    CONC_CLEANUP_TIMEOUT_MS
  };
}
