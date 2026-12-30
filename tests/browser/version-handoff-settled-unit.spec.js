#!/usr/bin/env node
'use strict';
/**
 * Version-Handoff-Q1：F3 settled 状态机确定性验证（V1–V7，无浏览器）
 *
 * 直接导入 tests/browser/version-handoff.spec.js 导出的 isF3Settled 与 poll，
 * 使用受控状态序列验证修复前早退缺陷与修复后完整稳态契约。
 *
 * 注意：本文件不注册进 scripts/run_tests.py（保持 120 套正式测试注册表与历史套件身份不变）。
 *
 * 用法：node tests/browser/version-handoff-settled-unit.spec.js
 * 退出码：0 全部通过；1 有失败。
 */
const { isF3Settled, poll, SW_VERSION, M5A_VERSION } = require('./version-handoff.spec.js');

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

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, detail) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  (' + detail + ')' : ''));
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
    const sV4 = makeState({ caches: [RT, CORE] }); // 与缓存返回顺序无关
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

  console.log('\n共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (fail > 0) {
    console.log('失败项：' + failures.join(', '));
    process.exit(1);
  }
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(1); });
