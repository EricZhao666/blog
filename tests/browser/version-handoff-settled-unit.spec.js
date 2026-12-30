#!/usr/bin/env node
'use strict';
/**
 * Version-Handoff-Q1 / Q1-R1：同步契约与有界并发请求确定性专项验证（V1–V13，无浏览器）
 *
 * 直接导入 tests/browser/version-handoff.spec.js 导出的纯状态机判定与两层有界并发执行器：
 * - V1–V7：保留既有 F3 / 终态 settled 状态机确定性验证（不重复重写）；
 * - V8：终态判定（isFinalHandoffSettled）与过渡期同步信号（isTransitionHandoffReady）边界分离；
 * - V9：单请求挂起（AbortController 独立超时、URL/阶段/耗时与完整诊断字段）；
 * - V10：并发组部分请求挂起（覆盖响应头阶段挂起与响应体读取阶段挂起，不吞错）；
 * - V11：页面内部超时无法返回时，Node 外层并发组超时失败关闭；
 * - V12：诊断采集与上下文清理自身挂起时仍保持有界返回；
 * - V13：正常并发请求完整消费响应体通过，且 503/版本不匹配/网络异常均严格失败关闭。
 *
 * 正式 CI 接入方式：由 tests/browser/version-handoff.spec.js 在启动浏览器前以 `--preflight`
 * 强制前置执行；任何一项失败即返回非零退出码阻断 version-handoff 正式套件，保持 120 套正式
 * 测试注册表与历史 41 项浏览器断言身份不变。
 *
 * 用法：
 *   node tests/browser/version-handoff-settled-unit.spec.js
 *   node tests/browser/version-handoff-settled-unit.spec.js --preflight
 */
const {
  isFinalHandoffSettled,
  isF3Settled,
  isTransitionHandoffReady,
  inPageConcurrentFetch,
  runBoundedConcurrentFetch,
  poll,
  SW_VERSION,
  M5A_VERSION
} = require('./version-handoff.spec.js');

const PREFLIGHT = process.argv.includes('--preflight');

const DRAFT = 'M5B-R3-INSTALL-FAIL-DRAFT';
const CORE = 'blog-' + SW_VERSION;
const RT = 'blog-rt-' + SW_VERSION;
const OLD_CORE = 'blog-' + M5A_VERSION;
const OLD_RT = 'blog-rt-' + M5A_VERSION;

// 修复前的旧 F3 settled 条件（用于对照 V1 提前放行缺陷）
function oldF3Settled(s, expectedVersion, expectedDraft) {
  return !!(s && !s.error && Array.isArray(s.caches) &&
    s.appVersion === expectedVersion && s.controller === expectedVersion && s.active === expectedVersion &&
    s.hasEditor && s.editorValue === expectedDraft &&
    s.caches.every(n => n.indexOf(expectedVersion) !== -1));
}

function makeState(overrides) {
  return Object.assign({
    appVersion: SW_VERSION,
    controller: SW_VERSION,
    active: SW_VERSION,
    activeState: 'activated',
    waiting: null,
    installing: false,
    caches: [CORE, RT],
    hasEditor: true,
    editorValue: DRAFT,
    draftContent: DRAFT
  }, overrides || {});
}

function makeMockResponse(bodyText, status = 200, mismatch = '') {
  let cancelled = false;
  return {
    status,
    headers: { get: k => (String(k).toLowerCase() === 'x-app-version-mismatch' ? mismatch : null) },
    body: { cancel: async () => { cancelled = true; } },
    _wasCancelled: () => cancelled,
    text: async () => bodyText
  };
}

function hasRequiredDiagnosticFields(diag) {
  if (!diag || typeof diag !== 'object') return false;
  const hasCoreFields =
    typeof diag.scenario === 'string' && diag.scenario.length > 0 &&
    typeof diag.browser === 'string' && diag.browser.length > 0 &&
    typeof diag.elapsedMs === 'number' &&
    typeof diag.errorType === 'string' && diag.errorType.length > 0 &&
    'appVersion' in diag &&
    'controller' in diag &&
    'active' in diag &&
    'waiting' in diag &&
    'installing' in diag &&
    'activeState' in diag &&
    'caches' in diag &&
    Array.isArray(diag.completedUrls) &&
    Array.isArray(diag.pendingUrls) &&
    Array.isArray(diag.requests) && diag.requests.length > 0 &&
    diag.requests.every(r => typeof r.url === 'string' && typeof r.stage === 'string' && typeof r.elapsedMs === 'number');
  return hasCoreFields;
}

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, detail) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  if (!PREFLIGHT || !ok) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  (' + detail + ')' : ''));
  }
}

async function runSequence(states, pred, timeout = 500, interval = 15) {
  let idx = 0;
  return poll(async () => {
    const cur = states[Math.min(idx, states.length - 1)];
    idx++;
    return cur;
  }, pred, timeout, interval);
}

(async function main() {
  // ============================================================ V1–V7：既有终态状态机验证
  // V1：版本及草稿已恢复，但 activeState=activating，只有核心缓存
  {
    const sV1 = makeState({ activeState: 'activating', caches: [CORE] });
    const sFinal = makeState();
    const oldEarly = oldF3Settled(sV1, SW_VERSION, DRAFT);
    const newRejects = !isF3Settled(sV1, SW_VERSION, DRAFT);
    let reads = 0;
    const seq = await poll(async () => {
      reads++;
      return reads < 3 ? sV1 : sFinal;
    }, s => isF3Settled(s, SW_VERSION, DRAFT), 600, 15);
    check('V1 版本草稿恢复但 activating + 仅核心缓存：旧 settled 提前通过，新 settled 继续等待至终态',
      oldEarly === true && newRejects === true && seq.ok === true && reads === 3 &&
      seq.value.activeState === 'activated' && seq.value.caches.length === 2,
      JSON.stringify({ oldEarly, newRejects, reads, finalState: seq.value.activeState, caches: seq.value.caches }));
  }

  // V2：activeState=activating，两个缓存均已存在
  {
    const sV2 = makeState({ activeState: 'activating', caches: [CORE, RT] });
    const sFinal = makeState();
    let reads = 0;
    const seq = await poll(async () => {
      reads++;
      return reads < 3 ? sV2 : sFinal;
    }, s => isF3Settled(s, SW_VERSION, DRAFT), 600, 15);
    check('V2 activating 且双缓存已存在：继续等待激活完成',
      !isF3Settled(sV2, SW_VERSION, DRAFT) && seq.ok === true && reads === 3 && seq.value.activeState === 'activated',
      JSON.stringify({ reads, activeState: seq.value.activeState }));
  }

  // V3：activeState=activated，运行期缓存尚未创建
  {
    const sV3 = makeState({ activeState: 'activated', caches: [CORE] });
    const sFinal = makeState();
    let reads = 0;
    const seq = await poll(async () => {
      reads++;
      return reads < 3 ? sV3 : sFinal;
    }, s => isF3Settled(s, SW_VERSION, DRAFT), 600, 15);
    check('V3 activated 但运行期缓存未创建：在 F3 双缓存契约下继续等待',
      !isF3Settled(sV3, SW_VERSION, DRAFT) && seq.ok === true && reads === 3 && seq.value.caches.includes(RT),
      JSON.stringify({ reads, caches: seq.value.caches }));
  }

  // V4：activated、版本正确、草稿正确、两个预期缓存齐全
  {
    const sV4 = makeState({ caches: [RT, CORE] });
    const seq = await runSequence([sV4], s => isF3Settled(s, SW_VERSION, DRAFT), 300, 15);
    check('V4 activated + 版本/草稿正确 + 双缓存齐全：正常通过',
      isF3Settled(sV4, SW_VERSION, DRAFT) === true && seq.ok === true,
      JSON.stringify({ ok: seq.ok, caches: seq.value.caches }));
  }

  // V5：存在旧版本缓存或其他不允许缓存
  {
    const withOldCore = makeState({ caches: [OLD_CORE, CORE, RT] });
    const withOldRt = makeState({ caches: [OLD_RT, CORE, RT] });
    const withOldInsteadOfRt = makeState({ caches: [CORE, OLD_RT] });
    const withExtra = makeState({ caches: [CORE, RT, 'blog-unexpected'] });
    const withEmpty = makeState({ caches: [] });
    const allRejected = [withOldCore, withOldRt, withOldInsteadOfRt, withExtra, withEmpty]
      .every(s => isF3Settled(s, SW_VERSION, DRAFT) === false);
    const seq = await runSequence([withOldCore, withOldCore, makeState()], s => isF3Settled(s, SW_VERSION, DRAFT), 500, 15);
    check('V5 存在旧版本或不允许缓存：不得提前通过，待清理后通过',
      allRejected && seq.ok === true && seq.value.caches.length === 2,
      JSON.stringify({ allRejected, finalCaches: seq.value.caches }));
  }

  // V6：草稿错误、编辑器缺失或版本错误（APP / controller / active / waiting / installing）
  {
    const badCases = {
      wrongEditorValue: makeState({ editorValue: 'WRONG-DRAFT' }),
      wrongDraftContent: makeState({ draftContent: 'WRONG-STORAGE-DRAFT' }),
      noEditor: makeState({ hasEditor: false }),
      wrongAppVersion: makeState({ appVersion: M5A_VERSION }),
      wrongController: makeState({ controller: M5A_VERSION }),
      wrongActive: makeState({ active: M5A_VERSION }),
      hasWaiting: makeState({ waiting: SW_VERSION }),
      isInstalling: makeState({ installing: true }),
      pollError: { error: 'Execution context was destroyed' }
    };
    const results = {};
    for (const [k, st] of Object.entries(badCases)) results[k] = isF3Settled(st, SW_VERSION, DRAFT);
    const allRejected = Object.values(results).every(v => v === false);
    check('V6 草稿错误或版本/状态错误：全部拒绝',
      allRejected, JSON.stringify(results));
  }

  // V7：长期无法达到最终状态 -> 有界超时并输出最后状态，不得无限等待或伪造成功
  {
    const stuck = makeState({ activeState: 'activating', caches: [CORE] });
    const t0 = Date.now();
    const res = await poll(async () => stuck, s => isF3Settled(s, SW_VERSION, DRAFT), 220, 20);
    const elapsed = Date.now() - t0;
    check('V7 长期未达终态：有界超时（ok=false）并保留最后状态',
      res.ok === false && elapsed >= 180 && elapsed < 1500 &&
      res.value && res.value.activeState === 'activating' &&
      Array.isArray(res.value.caches) && res.value.caches.length === 1 && res.value.caches[0] === CORE,
      JSON.stringify({ ok: res.ok, elapsed, last: { activeState: res.value && res.value.activeState, caches: res.value && res.value.caches } }));
  }

  // ============================================================ V8–V13：Q1-R1 过渡期同步与有界并发专项
  // V8：过渡期并发信号不误等 activated/双缓存，同时拒绝旧缓存、缺核心缓存、错版本/草稿与非激活态
  {
    const activatingCoreOnly = makeState({ activeState: 'activating', caches: [CORE] });
    const activatedCoreOnly = makeState({ activeState: 'activated', caches: [CORE] });
    const transitionRejects = {
      oldCachePresent: isTransitionHandoffReady(makeState({ activeState: 'activating', caches: [OLD_CORE, CORE] }), SW_VERSION, DRAFT),
      noCoreCache: isTransitionHandoffReady(makeState({ activeState: 'activating', caches: [] }), SW_VERSION, DRAFT),
      wrongDraft: isTransitionHandoffReady(makeState({ activeState: 'activating', caches: [CORE], draftContent: 'OTHER' }), SW_VERSION, DRAFT),
      wrongEditor: isTransitionHandoffReady(makeState({ activeState: 'activating', caches: [CORE], editorValue: 'OTHER' }), SW_VERSION, DRAFT),
      wrongVersion: isTransitionHandoffReady(makeState({ activeState: 'activating', caches: [CORE], appVersion: M5A_VERSION }), SW_VERSION, DRAFT),
      hasWaiting: isTransitionHandoffReady(makeState({ activeState: 'activating', caches: [CORE], waiting: SW_VERSION }), SW_VERSION, DRAFT),
      isInstalling: isTransitionHandoffReady(makeState({ activeState: 'activating', caches: [CORE], installing: true }), SW_VERSION, DRAFT),
      redundantState: isTransitionHandoffReady(makeState({ activeState: 'redundant', caches: [CORE] }), SW_VERSION, DRAFT)
    };
    const finalBlocksActivating = !isFinalHandoffSettled(activatingCoreOnly, SW_VERSION, DRAFT);
    const transitionAllowsActivating = isTransitionHandoffReady(activatingCoreOnly, SW_VERSION, DRAFT) === true;
    const transitionAllowsActivated = isTransitionHandoffReady(activatedCoreOnly, SW_VERSION, DRAFT) === true;
    const allBadRejected = Object.values(transitionRejects).every(v => v === false);
    check('V8 过渡期并发窗口不误等 activated/双缓存，且终态门禁继续拦截 activating 与非法过渡态',
      finalBlocksActivating && transitionAllowsActivating && transitionAllowsActivated && allBadRejected,
      JSON.stringify({ finalBlocksActivating, transitionAllowsActivating, transitionAllowsActivated, transitionRejects }));
  }

  // V9：单个请求挂起 -> 页面内部 AbortController 有界中止、保留 URL/阶段/完整诊断、绝不吞错
  {
    let abortSignalFired = false;
    const mockFetch = (url, init) => new Promise((_, reject) => {
      if (init && init.signal) {
        init.signal.addEventListener('abort', () => {
          abortSignalFired = true;
          const e = new Error('aborted by signal');
          e.name = 'AbortError';
          reject(e);
        }, { once: true });
      }
    });
    const res = await runBoundedConcurrentFetch(null, ['js/tech-navigation.js'], {
      perRequestTimeoutMs: 120,
      groupTimeoutMs: 1200,
      diagTimeoutMs: 500,
      scenario: 'D-slow-network',
      browserName: 'unit-chromium',
      evaluateFn: cfg => inPageConcurrentFetch(Object.assign({}, cfg, { _fetchImpl: mockFetch })),
      diagFn: async () => ({ info: makeState({ activeState: 'activating', caches: [CORE] }) })
    });
    const r0 = res.results[0] || {};
    check('V9 单请求挂起触发 AbortController 有界失败并输出完整诊断证据',
      res.ok === false && res.outerTimedOut === false && abortSignalFired === true &&
      res.errorType === 'RequestTimeout' && r0.url === 'js/tech-navigation.js' &&
      r0.timedOut === true && r0.stage === 'timeout-at-fetching' &&
      res.pendingUrls.includes('js/tech-navigation.js') && res.completedUrls.length === 0 &&
      hasRequiredDiagnosticFields(res.diagnostics) &&
      res.diagnostics.activeState === 'activating' && res.diagnostics.appVersion === SW_VERSION,
      JSON.stringify({ ok: res.ok, errorType: res.errorType, abortSignalFired, r0, diagState: res.diagnostics && res.diagnostics.activeState }));
  }

  // V10：并发组部分请求挂起（覆盖响应头挂起与响应体读取挂起）-> 已完成与未完成分别精确记账，绝不误判 PASS
  {
    let bodyCancelCalled = false;
    const urls = ['js/courses.js', 'js/tech-navigation.js', 'data/posts/p2.md'];
    const mockFetch = (url, init) => {
      if (url === 'js/courses.js') {
        return Promise.resolve(makeMockResponse('/* courses ok */', 200));
      }
      if (url === 'js/tech-navigation.js') {
        // 响应头已返回，但在读取响应体阶段挂起
        return Promise.resolve({
          status: 200,
          headers: { get: () => '' },
          body: { cancel: async () => { bodyCancelCalled = true; } },
          text: () => new Promise(() => {})
        });
      }
      // 请求发出后响应头挂起
      return new Promise((_, reject) => {
        if (init && init.signal) {
          init.signal.addEventListener('abort', () => {
            const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
          }, { once: true });
        }
      });
    };
    const res = await runBoundedConcurrentFetch(null, urls, {
      perRequestTimeoutMs: 130,
      groupTimeoutMs: 1500,
      diagTimeoutMs: 500,
      scenario: 'D-slow-network',
      browserName: 'unit-chromium',
      evaluateFn: cfg => inPageConcurrentFetch(Object.assign({}, cfg, { _fetchImpl: mockFetch })),
      diagFn: async () => ({ info: makeState({ activeState: 'activating', caches: [CORE, RT] }) })
    });
    const byUrl = Object.fromEntries(res.results.map(r => [r.url, r]));
    check('V10 并发组部分挂起（响应头与响应体阶段）：精确区分已完成/未完成并取消响应体流',
      res.ok === false && res.outerTimedOut === false &&
      res.completedUrls.length === 1 && res.completedUrls[0] === 'js/courses.js' &&
      res.pendingUrls.length === 2 &&
      byUrl['js/courses.js'].stage === 'done' && byUrl['js/courses.js'].bodyBytes === 16 &&
      byUrl['js/tech-navigation.js'].stage === 'timeout-at-reading-body' && byUrl['js/tech-navigation.js'].status === 200 &&
      bodyCancelCalled === true &&
      byUrl['data/posts/p2.md'].stage === 'timeout-at-fetching' &&
      hasRequiredDiagnosticFields(res.diagnostics),
      JSON.stringify({ completed: res.completedUrls, pending: res.pendingUrls, bodyCancelCalled, stages: res.results.map(r => [r.url, r.stage]) }));
  }

  // V11：页面内部超时未能返回 -> Node 外层总超时强制失败关闭、采集诊断并执行清理
  {
    let cleaned = false;
    const urls = ['js/tech-navigation.js', 'js/courses.js', 'data/posts/p2.md'];
    const t0 = Date.now();
    const res = await runBoundedConcurrentFetch(null, urls, {
      perRequestTimeoutMs: 5000,
      groupTimeoutMs: 140,
      diagTimeoutMs: 400,
      cleanupTimeoutMs: 400,
      scenario: 'D-slow-network',
      browserName: 'unit-chromium',
      evaluateFn: () => new Promise(() => {}), // 模拟页面/CDP 彻底卡死不返回
      diagFn: async () => ({
        info: makeState({ activeState: 'activating', caches: [CORE] }),
        progress: {
          requests: [
            { url: 'js/tech-navigation.js', stage: 'fetching', elapsedMs: 140, status: null, timedOut: false, errorType: null, error: null },
            { url: 'js/courses.js', stage: 'done', elapsedMs: 12, status: 200, mismatch: '', bodyBytes: 120, timedOut: false, errorType: null, error: null },
            { url: 'data/posts/p2.md', stage: 'headers-received', elapsedMs: 138, status: 200, mismatch: '', bodyBytes: 0, timedOut: false, errorType: null, error: null }
          ]
        }
      }),
      cleanupFn: async () => { cleaned = true; }
    });
    const elapsed = Date.now() - t0;
    check('V11 页面内部 evaluate 挂死：Node 外层超时失败关闭、采集实时进度并执行上下文清理',
      res.ok === false && res.outerTimedOut === true && res.errorType === 'OuterGroupTimeout' &&
      elapsed >= 110 && elapsed < 1200 && cleaned === true &&
      hasRequiredDiagnosticFields(res.diagnostics) &&
      res.diagnostics.completedUrls.includes('js/courses.js') &&
      res.diagnostics.pendingUrls.includes('js/tech-navigation.js') &&
      res.diagnostics.cleanupResult && res.diagnostics.cleanupResult.ok === true,
      JSON.stringify({ elapsed, outerTimedOut: res.outerTimedOut, cleaned, completed: res.diagnostics && res.diagnostics.completedUrls, pending: res.diagnostics && res.diagnostics.pendingUrls }));
  }

  // V12：外层超时后诊断采集与上下文清理自身均挂死 -> 仍严格有界返回，永不无限阻塞
  {
    const t0 = Date.now();
    const res = await runBoundedConcurrentFetch(null, ['js/tech-navigation.js'], {
      perRequestTimeoutMs: 5000,
      groupTimeoutMs: 100,
      diagTimeoutMs: 100,
      cleanupTimeoutMs: 100,
      scenario: 'D-slow-network',
      browserName: 'unit-chromium',
      evaluateFn: () => new Promise(() => {}),
      diagFn: () => new Promise(() => {}),
      cleanupFn: () => new Promise(() => {})
    });
    const elapsed = Date.now() - t0;
    check('V12 诊断与清理同时挂死：仍严格在有界预算内返回并记录 diagTimedOut / cleanupResult.timedOut',
      res.ok === false && res.outerTimedOut === true &&
      elapsed >= 250 && elapsed < 1500 &&
      hasRequiredDiagnosticFields(res.diagnostics) &&
      res.diagnostics.diagTimedOut === true &&
      res.diagnostics.cleanupResult && res.diagnostics.cleanupResult.timedOut === true,
      JSON.stringify({ elapsed, diagTimedOut: res.diagnostics && res.diagnostics.diagTimedOut, cleanup: res.diagnostics && res.diagnostics.cleanupResult }));
  }

  // V13：正常并发请求完整消费响应体通过；503/版本不匹配/网络异常/evaluate 异常绝不误放行
  {
    const urls = ['js/tech-navigation.js', 'js/courses.js', 'data/posts/p2.md'];
    const okFetch = async url => makeMockResponse('payload:' + url, 200, '');
    const okRes = await runBoundedConcurrentFetch(null, urls, {
      perRequestTimeoutMs: 500,
      groupTimeoutMs: 1000,
      scenario: 'D-slow-network',
      browserName: 'unit-chromium',
      evaluateFn: cfg => inPageConcurrentFetch(Object.assign({}, cfg, { _fetchImpl: okFetch }))
    });
    const mismatchFetch = async url => (url === 'js/courses.js'
      ? makeMockResponse('mismatch', 503, '1')
      : makeMockResponse('ok', 200, ''));
    const mismatchRes = await runBoundedConcurrentFetch(null, urls, {
      perRequestTimeoutMs: 500,
      groupTimeoutMs: 1000,
      evaluateFn: cfg => inPageConcurrentFetch(Object.assign({}, cfg, { _fetchImpl: mismatchFetch })),
      diagFn: async () => ({ info: makeState() })
    });
    const netErrFetch = async url => {
      if (url === 'js/courses.js') throw new TypeError('Failed to fetch');
      return makeMockResponse('ok', 200, '');
    };
    const netErrRes = await runBoundedConcurrentFetch(null, urls, {
      perRequestTimeoutMs: 500,
      groupTimeoutMs: 1000,
      evaluateFn: cfg => inPageConcurrentFetch(Object.assign({}, cfg, { _fetchImpl: netErrFetch })),
      diagFn: async () => ({ info: makeState() })
    });
    const evalErrRes = await runBoundedConcurrentFetch(null, urls, {
      perRequestTimeoutMs: 500,
      groupTimeoutMs: 1000,
      evaluateFn: async () => { throw new Error('Target page closed'); },
      diagFn: async () => ({ info: makeState() })
    });
    check('V13 正常并发请求完整消费响应体通过，且版本不匹配/网络异常/evaluate 异常均严格失败关闭',
      okRes.ok === true && okRes.completedUrls.length === 3 && okRes.pendingUrls.length === 0 &&
      okRes.results.every(r => r.stage === 'done' && r.status === 200 && r.bodyBytes > 0) &&
      mismatchRes.ok === false && mismatchRes.errorType === 'VersionMismatch' &&
      netErrRes.ok === false && netErrRes.errorType === 'TypeError' &&
      evalErrRes.ok === false && evalErrRes.errorType === 'Error',
      JSON.stringify({
        ok: okRes.ok,
        bytes: okRes.results.map(r => r.bodyBytes),
        mismatch: mismatchRes.errorType,
        netErr: netErrRes.errorType,
        evalErr: evalErrRes.errorType
      }));
  }

  const total = pass + fail;
  if (PREFLIGHT) {
    if (fail > 0) {
      console.log('FAIL PREFLIGHT_UNIT PASS ' + pass + '/' + total + ' FAIL ' + fail + ' (' + failures.join(', ') + ')');
      process.exit(1);
    }
    console.log('PREFLIGHT_UNIT PASS ' + pass + '/' + total + ' FAIL 0 (V1-V13)');
    return;
  }

  console.log('\n共 ' + total + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (fail > 0) {
    console.log('失败项：' + failures.join(', '));
    process.exit(1);
  }
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(1); });
