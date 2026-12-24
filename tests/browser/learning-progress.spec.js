#!/usr/bin/env node
'use strict';
/**
 * M3C-3：个人学习进度与继续学习闭环验收
 *
 * 分层：
 *   A. 纯函数：进度计算、去重、空记录/部分/全部、人工状态、快照完整性
 *   B. 真实 Chromium：开始/继续学习、有效续读、无效/过期/完成续读、完成态、快速切换
 *   C. 真实 Chromium：只读快照、跨路线同步、人工/删除/导入/跨标签页/重进、乱序、降级
 *   D. 真实 Chromium：语义/键盘/移动端/深色/知识中心联动/按需加载/无重复节点
 *
 * 用法：node tests/browser/learning-progress.spec.js
 * 退出码：0 通过；1 失败；2 环境不可用。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');
const LP = require('../../js/learning-progress.js');
const TN = require('../../js/tech-navigation.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chromium';
const sleep = ms => new Promise(r => setTimeout(r, ms));

let passed = 0;
let failed = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) passed++; else { failed++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}

function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), 'utf8');
}
function loadFixtures() {
  const posts = new Function(read('js/data.js') + '\nreturn POSTS;')();
  return { posts };
}

// ---------------------------------------------------------------- A：纯函数测试
function assertPure() {
  const p = (id, title) => ({ id: id, title: title || id });
  const routeDup = {
    slug: 'dup', code: '路线 D', title: '去重测试路线',
    intro: [p('p1', '第一篇')],
    stages: [
      { index: 1, title: '阶段一', articles: [p('p1', '第一篇'), p('p2', '第二篇'), p('p2', '第二篇')] },
      { index: 2, title: '阶段二', articles: [p('p3', '第三篇')] },
      { index: 3, title: '空阶段', articles: [] }
    ],
    cases: [p('p4', '第四篇'), p('p2', '第二篇')],
    uniqueIds: ['p1', 'p2', 'p3', 'p4', 'p2', 'ghost-id']
  };
  const snap = (rows, extra) => Object.assign({ rows: rows || [], complete: true, source: 'database', warning: '' }, extra || {});
  const rec = (id, state, progress, extra) => Object.assign({ key: 'post:' + id, type: 'post', refId: id, readState: state, progress: progress == null ? 0 : progress }, extra || {});

  // A：进度计算与去重
  const seq = LP.routeSequence(routeDup);
  check('A1.1 学习序列按导览→阶段→案例去重且顺序稳定',
    seq.map(x => x.id).join(',') === 'p1,p2,p3,p4' && seq[0].kind === 'intro' && seq[1].kind === 'stage' && seq[3].kind === 'case',
    seq.map(x => x.id + ':' + x.kind).join(','));

  const empty = LP.evaluateRoute(routeDup, snap([]));
  check('A1.2 空记录：路线唯一 ID 分母为 4，状态未开始',
    empty.status === 'ready' && empty.confirmed === true && empty.total === 4 && empty.done === 0 &&
    empty.reading === 0 && empty.state === 'not_started' && empty.stateLabel === '未开始', JSON.stringify({ total: empty.total, state: empty.state }));
  check('A1.3 空记录：下一篇选择最早核心内容（路线导览）且不伪造续读',
    empty.next && empty.next.id === 'p1' && empty.next.kind === 'intro' && empty.next.resumable === false);
  check('A1.4 阶段分母只取该阶段 articles 唯一有效 ID，空阶段暂不可用而非已完成',
    empty.stages[0].total === 2 && empty.stages[0].done === 0 && empty.stages[0].state === 'not_started' &&
    empty.stages[2].total === 0 && empty.stages[2].available === false &&
    empty.stages[2].state === 'unavailable' && empty.stages[2].stateLabel === '暂不可用',
    JSON.stringify(empty.stages.map(s => ({ i: s.index, t: s.total, s: s.state }))));

  const partial = LP.evaluateRoute(routeDup, snap([
    rec('p1', 'done', 1),
    rec('p2', 'reading', 0.4),
    rec('p3', 'none', 0.9, { fav: 1, later: 1, lastSeenAt: 999 })
  ]));
  check('A2.1 部分阅读：done/reading 计数与阅读进度正确，readState=none 的收藏/访问不算已读',
    partial.done === 1 && partial.reading === 1 && partial.notStarted === 2 &&
    partial.state === 'learning' && partial.readingProgress === 40 && partial.percent === 25,
    JSON.stringify({ done: partial.done, reading: partial.reading, state: partial.state }));
  check('A2.2 跳过已完成：最早未完成核心内容为阅读中的 p2，并标记可恢复',
    partial.next && partial.next.id === 'p2' && partial.next.stageIndex === 1 &&
    partial.next.resumable === true && partial.next.progress === 0.4);
  check('A2.3 阶段进度：阅读中计入阶段但不把收藏/浏览当完成',
    partial.stages[0].done === 1 && partial.stages[0].reading === 1 && partial.stages[0].state === 'learning' &&
    partial.stages[1].done === 0 && partial.stages[1].reading === 0 && partial.stages[1].state === 'not_started');

  const favOnly = LP.evaluateRoute(routeDup, snap([
    rec('p1', 'none', 0.8, { fav: 1, later: 1, lastSeenAt: 123456 })
  ]));
  check('A2.4 收藏/待读/访问记录不能冒充已读或阅读中',
    favOnly.done === 0 && favOnly.reading === 0 && favOnly.state === 'not_started' &&
    favOnly.next && favOnly.next.id === 'p1' && favOnly.next.resumable === false);

  const allDone = LP.evaluateRoute(routeDup, snap([
    rec('p1', 'done', 1), rec('p2', 'done', 1), rec('p3', 'done', 1), rec('p4', 'done', 1),
    rec('p9', 'done', 1)
  ]));
  check('A3.1 全部已读：完成态、无虚假下一篇、空阶段仍为暂不可用',
    allDone.done === 4 && allDone.total === 4 && allDone.complete === true &&
    allDone.coreReadComplete === true && allDone.state === 'completed' &&
    allDone.next === null && allDone.currentStageIndex === null &&
    allDone.stages[0].state === 'completed' && allDone.stages[1].state === 'completed' &&
    allDone.stages[2].state === 'unavailable',
    JSON.stringify({ state: allDone.state, next: allDone.next, s3: allDone.stages[2].state }));

  const sharedRoute = {
    slug: 'shared', code: '路线 S', title: '共享路线',
    intro: [], stages: [{ index: 1, title: '共享阶段', articles: [p('p2'), p('p2'), p('p3')] }],
    cases: [], uniqueIds: ['p2', 'p2', 'p3']
  };
  const sharedEvals = LP.evaluateRoutes({ routes: [routeDup, sharedRoute] }, snap([rec('p2', 'done', 1)]));
  check('A4.1 同一文章跨路线复用同一阅读状态，阶段内重复文章不重复计数',
    sharedEvals[0].done === 1 && sharedEvals[1].done === 1 &&
    sharedEvals[1].total === 2 && sharedEvals[1].stages[0].total === 2 &&
    sharedEvals[1].stages[0].done === 1 && sharedEvals[1].state === 'learning' &&
    sharedEvals[1].next && sharedEvals[1].next.id === 'p3',
    JSON.stringify(sharedEvals.map(e => ({ s: e.slug, d: e.done, n: e.next && e.next.id }))));

  const invalidRoute = {
    slug: 'invalid', code: '路线 X', title: '无效目标',
    intro: [null, p(''), p('valid', '有效')],
    stages: [{ index: 1, title: '淘汰目标', articles: [null, p(''), { id: '' }] }],
    cases: [undefined],
    uniqueIds: ['', 'ghost', 'valid', 'valid']
  };
  const invalidEv = LP.evaluateRoute(invalidRoute, snap([]));
  check('A4.2 不存在的目标不进入分母/序列，空路线暂不可用且不自动完成',
    invalidEv.total === 1 && invalidEv.sequence.length === 1 &&
    invalidEv.stages[0].total === 0 && invalidEv.stages[0].state === 'unavailable' &&
    invalidEv.next && invalidEv.next.id === 'valid');

  const emptyRoute = { slug: 'empty', code: '路线 E', title: '空路线', intro: [], stages: [{ index: 1, title: '空', articles: [] }], cases: [], uniqueIds: [] };
  const emptyEv = LP.evaluateRoute(emptyRoute, snap([]));
  check('A4.3 空路线没有核心文章时显示暂不可用，不标记已完成、不生成下一篇',
    emptyEv.total === 0 && emptyEv.state === 'unavailable' && emptyEv.complete === false &&
    emptyEv.next === null && emptyEv.stateLabel === '暂不可用');

  const manual = LP.evaluateRoute(routeDup, snap([
    rec('p1', 'done', 1, { stateSource: 'manual', manualStateAt: 123 }),
    rec('p2', 'none', 0.99, { stateSource: 'manual', manualStateAt: 456, doneAt: 999 })
  ]));
  check('A5.1 人工已读/未读状态优先：manual done 计完成，manual none 不计阅读中',
    manual.done === 1 && manual.reading === 0 && manual.state === 'learning' &&
    manual.next && manual.next.id === 'p2' && manual.next.resumable === false);

  check('A5.2 续读边界：5% 可恢复、95% 与 2% 不可恢复',
    LP.isResumable(rec('x', 'reading', 0.05)) === true &&
    LP.isResumable(rec('x', 'reading', 0.94)) === true &&
    LP.isResumable(rec('x', 'reading', 0.95)) === false &&
    LP.isResumable(rec('x', 'reading', 0.02)) === false &&
    LP.isResumable(rec('x', 'none', 0.5)) === false &&
    LP.isResumable(rec('x', 'done', 0.5)) === false);

  const incomplete = LP.evaluateRoute(routeDup, snap([rec('p1', 'done', 1)], { complete: false, source: 'cache', warning: '读取失败缓存回退' }));
  check('A6.1 complete=false：明确不完整语义，不确认统计/不生成下一步/不把缺记录当未读',
    incomplete.status === 'incomplete' && incomplete.confirmed === false &&
    incomplete.state === 'incomplete' && incomplete.stateLabel === '数据不完整' &&
    incomplete.next === null && incomplete.warning.includes('缓存') &&
    incomplete.stages.filter(s => s.available).every(s => s.state === 'incomplete') &&
    !incomplete.stages.some(s => s.state === 'not_started'),
    JSON.stringify(incomplete.stages.map(s => s.state)));
  const missingComplete = LP.evaluateRoute(routeDup, { rows: [rec('p1', 'done', 1)] });
  check('A6.2 缺少 complete=true 的快照不得被视为确认数据',
    missingComplete.status === 'incomplete' && missingComplete.confirmed === false && missingComplete.next === null);
  const unavailable = LP.evaluateRoute(routeDup, null);
  check('A6.3 Knowledge 不可用：返回暂不可用且无下一篇',
    unavailable.status === 'unavailable' && unavailable.confirmed === false &&
    unavailable.state === 'unavailable' && unavailable.next === null);

  const caseOverlap = {
    slug: 'case', code: '路线 C2', title: '案例重叠',
    intro: [], stages: [{ index: 1, title: '阶段', articles: [p('a'), p('a')] }],
    cases: [p('a'), p('b')], uniqueIds: ['a', 'b']
  };
  const co = LP.evaluateRoute(caseOverlap, snap([rec('a', 'done', 1)]));
  check('A7.1 导览/阶段/案例重叠及全读完后不生成虚假下一篇',
    co.total === 2 && co.stages[0].total === 1 && co.next && co.next.id === 'b' && co.next.kind === 'case' &&
    LP.evaluateRoute(caseOverlap, snap([rec('a', 'done', 1), rec('b', 'done', 1)])).next === null);
  const det1 = JSON.stringify(LP.evaluateRoute(routeDup, snap([rec('p1', 'done', 1), rec('p2', 'reading', 0.4)])));
  const det2 = JSON.stringify(LP.evaluateRoute(routeDup, snap([rec('p1', 'done', 1), rec('p2', 'reading', 0.4)])));
  check('A7.2 计算确定性：同一输入重复计算结果一致', det1 === det2);
}

// ---------------------------------------------------------------- 浏览器工具
async function newSession(browser, base, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: o.viewport || { width: 1280, height: 900 },
    serviceWorkers: o.sw ? 'allow' : 'block',
    colorScheme: o.colorScheme || 'light'
  });
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  if (o.theme) await ctx.addInitScript(theme => { try { localStorage.setItem('theme', theme); } catch (e) { /* ignore */ } }, o.theme);
  if (o.initScript) await ctx.addInitScript(o.initScript);
  if (o.block) for (const pattern of o.block) await ctx.route(pattern, route => route.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });
  if (!o.noKnowledge) {
    await page.waitForFunction(() => typeof Knowledge !== 'undefined' && Knowledge.status().ready, null, { timeout: 15000 }).catch(() => {});
  }
  return { ctx, page, errors };
}

async function seedProgress(page, id, state, progress, flags) {
  await page.evaluate(async ({ id, state, progress, flags }) => {
    await Knowledge.init();
    await Knowledge.recordView('post', id, { title: id });
    await Knowledge.setReadState('post', id, state, progress);
    if (flags && flags.fav) await Knowledge.setFlag('post', id, 'fav', true, { title: id });
    if (flags && flags.later) await Knowledge.setFlag('post', id, 'later', true, { title: id });
  }, { id, state, progress: progress == null ? 0 : progress, flags: flags || {} });
}

async function openTechHub(page, hash) {
  await page.evaluate(h => { location.hash = h; }, hash || '#/tech?tab=routes');
  await page.waitForSelector('.tn-page[data-tn-view="hub"]', { timeout: 20000 });
  await page.waitForFunction(() => {
    const slots = Array.from(document.querySelectorAll('[data-tn-route-continue]'));
    return slots.length > 0 && slots.every(s => s.getAttribute('data-tn-continue-state') && s.getAttribute('data-tn-continue-state') !== 'loading');
  }, null, { timeout: 15000 });
  await sleep(120);
}

async function openTechRoute(page, slug) {
  await page.evaluate(s => { location.hash = '#/tech/route/' + s; }, slug);
  await page.waitForSelector('[data-tn-route-detail="' + slug + '"]', { timeout: 20000 });
  await page.waitForFunction(s => {
    const root = document.querySelector('[data-tn-route-detail="' + s + '"]');
    if (!root) return false;
    const slot = root.querySelector('[data-tn-route-continue]');
    const prog = root.querySelector('[data-tn-route-progress]');
    return slot && slot.getAttribute('data-tn-continue-state') && slot.getAttribute('data-tn-continue-state') !== 'loading' &&
      prog && prog.getAttribute('data-tn-progress-state') && prog.getAttribute('data-tn-progress-state') !== 'loading';
  }, slug, { timeout: 15000 });
  await sleep(120);
}

async function openKnowledge(page, tab) {
  await page.evaluate(t => { location.hash = '#/knowledge?tab=' + t; }, tab);
  await page.waitForSelector('#kmRouteProgressList', { timeout: 20000 });
  await page.waitForFunction(() => {
    const h = document.getElementById('kmRouteProgressList');
    return h && h.hasAttribute('data-km-route-progress-state') && h.getAttribute('data-km-route-progress-state') !== 'loading';
  }, null, { timeout: 15000 });
  await sleep(200);
}

async function openPost(page, id) {
  await page.evaluate(x => { location.hash = '#/post/' + encodeURIComponent(x); }, id);
  await page.waitForSelector('.article-detail-body', { timeout: 20000 });
  await page.waitForFunction(() => {
    const s = document.querySelector('[data-learning-post]');
    return s && s.getAttribute('data-learning-state');
  }, null, { timeout: 20000 });
  await page.waitForFunction(() => {
    const spans = Array.from(document.querySelectorAll('[data-learning-route-progress]'));
    return spans.length === 0 || spans.every(s => s.getAttribute('data-learning-progress-state') && s.getAttribute('data-learning-progress-state') !== 'loading');
  }, null, { timeout: 15000 }).catch(() => {});
  await sleep(200);
}

async function waitProgressText(page, slug, needle) {
  await page.waitForFunction(({ slug, needle }) => {
    const el = document.querySelector('.tn-page [data-tn-route-progress="' + slug + '"] .tn-progress-text');
    return el && el.textContent.indexOf(needle) !== -1;
  }, { slug, needle }, { timeout: 10000 }).then(() => true).catch(() => false);
  return page.evaluate(slug => {
    const el = document.querySelector('.tn-page [data-tn-route-progress="' + slug + '"] .tn-progress-text');
    return el ? el.textContent : '';
  }, slug);
}

async function readRouteCards(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('[data-tn-route]')).map(card => {
    const slot = card.querySelector('[data-tn-route-continue]');
    const prog = card.querySelector('[data-tn-route-progress]');
    const link = slot ? slot.querySelector('a.tn-continue-link') : null;
    return {
      slug: card.getAttribute('data-tn-route'),
      progress: prog && prog.querySelector('.tn-progress-text') ? prog.querySelector('.tn-progress-text').textContent : '',
      progressState: prog ? prog.getAttribute('data-tn-progress-state') : null,
      slotState: slot ? slot.getAttribute('data-tn-continue-state') : null,
      slotText: slot ? slot.innerText.trim() : '',
      link: link ? {
        href: link.getAttribute('href'),
        text: link.textContent.trim(),
        resume: link.getAttribute('data-km-resume'),
        continueAttr: link.getAttribute('data-tn-continue')
      } : null,
      resumeCount: slot ? slot.querySelectorAll('[data-km-resume]').length : 0
    };
  }));
}

async function readRouteDetail(page, slug) {
  return page.evaluate(slug => {
    const root = document.querySelector('[data-tn-route-detail="' + slug + '"]');
    if (!root) return null;
    const slot = root.querySelector('[data-tn-route-continue]');
    const prog = root.querySelector('[data-tn-route-progress]');
    const link = slot ? slot.querySelector('a.tn-continue-link') : null;
    return {
      progress: prog && prog.querySelector('.tn-progress-text') ? prog.querySelector('.tn-progress-text').textContent : '',
      progressState: prog ? prog.getAttribute('data-tn-progress-state') : null,
      slotState: slot ? slot.getAttribute('data-tn-continue-state') : null,
      slotText: slot ? slot.innerText.trim() : '',
      link: link ? {
        href: link.getAttribute('href'),
        text: link.textContent.trim(),
        resume: link.getAttribute('data-km-resume'),
        progress: link.getAttribute('data-km-progress')
      } : null,
      slotLinks: slot ? Array.from(slot.querySelectorAll('a')).map(a => ({ href: a.getAttribute('href'), text: a.textContent.trim() })) : [],
      stageEls: root.querySelectorAll('.tn-stage').length,
      stages: Array.from(root.querySelectorAll('[data-tn-stage-progress]')).map(el => {
        const stage = el.closest('.tn-stage');
        return {
          key: el.getAttribute('data-tn-stage-progress'),
          text: el.textContent.trim(),
          state: el.getAttribute('data-tn-stage-state'),
          current: !!(stage && stage.getAttribute('data-tn-stage-current') === '1')
        };
      }),
      currentStages: Array.from(root.querySelectorAll('.tn-stage[data-tn-stage-current="1"]')).map(el => el.getAttribute('data-tn-stage'))
    };
  }, slug);
}

async function readKmRoutes(page) {
  return page.evaluate(() => {
    const host = document.getElementById('kmRouteProgressList');
    return {
      exists: !!document.getElementById('kmRouteProgress'),
      state: host ? host.getAttribute('data-km-route-progress-state') : null,
      text: host ? host.innerText.trim() : '',
      order: host && host.querySelector('.km-lp-list') ? host.querySelector('.km-lp-list').getAttribute('data-km-route-order') : null,
      allIdle: !!host && !!host.querySelector('[data-km-route-all-idle]'),
      items: host ? Array.from(host.querySelectorAll('[data-km-route]')).map(item => {
        const link = item.querySelector('a.km-lp-continue');
        const routeLink = item.querySelector('a.km-lp-title');
        const review = item.querySelector('a[href^="#/tech/route/"]');
        return {
          slug: item.getAttribute('data-km-route'),
          state: item.getAttribute('data-km-route-state'),
          text: item.innerText.trim(),
          progressText: item.querySelector('[data-km-route-progress-text]') ? item.querySelector('[data-km-route-progress-text]').textContent : '',
          link: link ? {
            href: link.getAttribute('href'),
            text: link.textContent.trim(),
            resume: link.getAttribute('data-km-resume')
          } : null,
          routeHref: routeLink ? routeLink.getAttribute('href') : (review ? review.getAttribute('href') : null)
        };
      }) : []
    };
  });
}

async function readArticleRouteGroup(page) {
  return page.evaluate(() => {
    const slot = document.querySelector('[data-learning-post]');
    const group = slot ? slot.querySelector('[data-learning-group="routes"]') : null;
    if (!group) return { exists: false };
    return {
      exists: true,
      state: slot.getAttribute('data-learning-state'),
      links: Array.from(group.querySelectorAll('a')).map(a => ({ href: a.getAttribute('href'), text: a.textContent.trim() })),
      spans: Array.from(group.querySelectorAll('[data-learning-route-progress]')).map(s => ({
        key: s.getAttribute('data-learning-route-progress'),
        text: s.textContent.trim(),
        state: s.getAttribute('data-learning-progress-state')
      }))
    };
  });
}

async function seedReadingProgress(page, id, progress) {
  await page.evaluate(async ({ id, progress }) => {
    await Knowledge.init();
    await Knowledge.recordView('post', id, { title: id });
    await Knowledge.setReadState('post', id, 'reading', progress);
  }, { id, progress });
}

async function setResumePending(page, id, progress) {
  await page.evaluate(({ id, progress }) => {
    try {
      sessionStorage.setItem('blog.km.resume', JSON.stringify({ key: 'post:' + id, progress: progress }));
    } catch (e) { /* ignore */ }
  }, { id, progress });
}

async function holdBodyMount(page) {
  await page.evaluate(() => {
    window.__lpRafQueue = [];
    window.__lpOrigRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = function (cb) {
      window.__lpRafQueue.push(cb);
      return window.__lpRafQueue.length;
    };
  });
}

async function releaseBodyMount(page) {
  await page.evaluate(() => {
    const q = (window.__lpRafQueue || []).splice(0);
    q.forEach(cb => { try { cb(performance.now()); } catch (e) { /* ignore */ } });
  });
}

async function installResumeObservers(page) {
  await page.evaluate(() => {
    window.__lpScrollCalls = [];
    window.__lpResumeWrites = [];
    const origScroll = window.scrollTo.bind(window);
    window.scrollTo = function () {
      const rec = { args: Array.prototype.slice.call(arguments) };
      try {
        if (typeof _readingState !== 'undefined' && _readingState) {
          rec.top = _readingState.bodyTop;
          rec.height = _readingState.bodyHeight;
          rec.innerHeight = window.innerHeight;
        }
      } catch (e) { /* ignore */ }
      window.__lpScrollCalls.push(rec);
      return origScroll.apply(window, arguments);
    };
    const origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'blog.km.resume') window.__lpResumeWrites.push(String(v));
      return origSet.apply(this, arguments);
    };
  });
}

async function navigateHeldPost(page, id) {
  await page.evaluate(x => { location.hash = '#/post/' + encodeURIComponent(x); }, id);
  await page.waitForSelector('.article-detail-body', { timeout: 20000 });
  await page.waitForFunction(() => (window.__lpRafQueue || []).length > 0, null, { timeout: 5000 });
}

async function readResumeResult(page) {
  return page.evaluate(() => {
    const state = Knowledge.state('post', decodeURIComponent(location.hash.replace('#/post/', '')));
    const pending = sessionStorage.getItem('blog.km.resume');
    const calls = (window.__lpScrollCalls || []).filter(c => Number(c.args[1]) > 0);
    const call = calls.length ? calls[calls.length - 1] : null;
    return {
      hash: location.hash,
      scrollY: window.scrollY,
      toast: document.getElementById('kmToast') ? document.getElementById('kmToast').textContent : '',
      pending: pending,
      record: state ? { readState: state.readState, progress: state.progress, lastSeenAt: state.lastSeenAt || 0 } : null,
      resumeCalls: calls.length,
      resumeArg: call ? Number(call.args[1]) : null,
      callTop: call && typeof call.top === 'number' ? call.top : null,
      callHeight: call && typeof call.height === 'number' ? call.height : null,
      callInnerHeight: call && typeof call.innerHeight === 'number' ? call.innerHeight : null,
      resumeWrites: (window.__lpResumeWrites || []).slice()
    };
  });
}

function resumeTargetMatches(res, progress) {
  if (!res || res.resumeArg == null || res.callTop == null || res.callHeight == null || res.callInnerHeight == null) return false;
  const expected = Math.max(0, res.callTop + Math.max(0, res.callHeight - res.callInnerHeight) * progress);
  return Math.abs(res.resumeArg - expected) <= 2;
}

// ---------------------------------------------------------------- 主流程
(async () => {
  assertPure();
  const { posts } = loadFixtures();
  const model = TN.buildModel(posts, null);
  const postIds = new Set(posts.map(p => p.id));
  const routeBySlug = model.routeBySlug;
  const ROUTE_A = routeBySlug.fundamentals;
  const ROUTE_B = routeBySlug['embodied-learning'];
  const ROUTE_C = routeBySlug.industrial;

  const { server, state } = createServer(ROOT, PREFIX);
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port;
  let browser;
  try {
    browser = await chromium.launch(CHANNEL === 'chromium' ? { headless: true } : { headless: true, channel: CHANNEL });
  } catch (e) {
    console.error('无法启动浏览器（' + CHANNEL + '）：' + String(e.message).split('\n')[0]);
    server.close();
    process.exit(2);
  }
  console.log('浏览器: ' + CHANNEL + ' ' + browser.version());

  try {
    // ===== B1：路线卡片 / 详情开始学习 =====
    const s1 = await newSession(browser, base);
    await openTechHub(s1.page, '#/tech?tab=routes');
    const cards0 = await readRouteCards(s1.page);
    check('B1.1 三条路线卡片均显示开始学习入口与只读进度',
      cards0.length === 3 && cards0.every(c => c.slotState === 'ready' && c.link && c.link.text.indexOf('开始学习：') === 0 && c.progressState === 'ready'),
      JSON.stringify(cards0.map(c => ({ s: c.slug, st: c.slotState, t: c.link && c.link.text }))));
    check('B1.2 未开始路线文本语义为未开始且分母等于 uniqueIds',
      cards0.every(c => c.progress.indexOf('已读 0 / ' + routeBySlug[c.slug].uniqueIds.length) !== -1 && c.progress.indexOf('未开始') !== -1),
      cards0.map(c => c.progress).join(' | '));
    check('B1.3 开始学习目标按既有编排顺序指向路线导览',
      cards0.find(c => c.slug === 'fundamentals').link.href === '#/post/' + ROUTE_A.intro[0].id &&
      cards0.find(c => c.slug === 'embodied-learning').link.href === '#/post/' + ROUTE_B.intro[0].id &&
      cards0.find(c => c.slug === 'industrial').link.href === '#/post/' + ROUTE_C.intro[0].id);
    check('B1.4 未开始且无续读位置时不带 data-km-resume',
      cards0.every(c => !c.link.resume && c.resumeCount === 0));
    check('B1.5 路线卡片所有入口均为有效文章目标',
      cards0.every(c => postIds.has(decodeURIComponent(c.link.href.replace('#/post/', '')))));

    await s1.page.locator('[data-tn-route="fundamentals"] [data-tn-continue]').click();
    await s1.page.waitForSelector('.article-detail-body', { timeout: 20000 });
    await s1.page.waitForFunction(() => location.hash.indexOf('#/post/robot-motion-planning-control-panorama') === 0, null, { timeout: 10000 });
    await sleep(300);
    const b1AfterClick = await s1.page.evaluate(async () => {
      const h = location.hash;
      const id = decodeURIComponent(h.replace('#/post/', ''));
      const rec = Knowledge.state('post', id);
      let pending = null;
      try { pending = sessionStorage.getItem('blog.km.resume'); } catch (e) { /* ignore */ }
      return { hash: h, state: rec ? rec.readState : null, progress: rec ? rec.progress : null, pending };
    });
    check('B1.6 点击开始学习正常进入文章且不伪造阅读进度/续读位置',
      b1AfterClick.state === 'none' && b1AfterClick.progress === 0 && b1AfterClick.pending === null,
      JSON.stringify(b1AfterClick));

    await openTechRoute(s1.page, 'fundamentals');
    const d1 = await readRouteDetail(s1.page, 'fundamentals');
    check('B1.7 路线详情提供学习入口与每阶段紧凑进度',
      d1.slotState === 'ready' && d1.link && d1.stageEls === ROUTE_A.stages.length &&
      d1.stages.length === ROUTE_A.stages.length &&
      d1.stages.every((st, i) => st.state === 'ready' && st.text.indexOf('已读 0 / ' + ROUTE_A.stages[i].articles.length) !== -1),
      JSON.stringify(d1.stages.map(s => s.text)));
    check('B1.8 未开始路线给出下一学习目标提示（导览不属于阶段时不伪造当前阶段）',
      d1.currentStages.length === 0 &&
      d1.slotText.indexOf('下一学习目标：路线导览') !== -1,
      JSON.stringify({ cur: d1.currentStages, slot: d1.slotText }));

    // 键盘可达
    await s1.page.locator('[data-tn-route-detail="fundamentals"] [data-tn-continue]').focus();
    const focused = await s1.page.evaluate(() => {
      const a = document.activeElement;
      return !!(a && a.getAttribute('data-tn-continue') === 'fundamentals');
    });
    await s1.page.keyboard.press('Enter');
    await s1.page.waitForFunction(() => location.hash.indexOf('#/post/') === 0, null, { timeout: 10000 }).catch(() => {});
    const kbHash = await s1.page.evaluate(() => location.hash);
    check('B1.9 学习入口键盘可聚焦并用 Enter 进入目标文章', focused && kbHash.indexOf('#/post/') === 0, String(kbHash));
    check('B1.10 路线浏览无运行时异常', s1.errors.length === 0, s1.errors.join(';'));
    await s1.ctx.close();

    // ===== B2：跳过已完成 + 继续学习 + 恢复阅读位置 =====
    const s2 = await newSession(browser, base);
    await seedProgress(s2.page, 'robot-motion-planning-control-panorama', 'done', 1);
    await seedProgress(s2.page, 'robot-lie-groups-se3-kinematics', 'reading', 0.4);
    await openTechRoute(s2.page, 'fundamentals');
    const d2 = await readRouteDetail(s2.page, 'fundamentals');
    check('B2.1 跳过已完成并选择最早未完成核心文章',
      d2.link && d2.link.href === '#/post/robot-lie-groups-se3-kinematics' &&
      d2.link.text.indexOf('继续学习：') === 0, JSON.stringify(d2.link));
    check('B2.2 路线进度显示已读/在读/已有进度/学习中语义',
      d2.progress === '已读 1 / 24 · 在读 1（40%） · 学习中' && d2.progressState === 'ready', d2.progress);
    check('B2.3 阶段进度显示已读/在读/总数/状态与当前阶段',
      d2.stages[0].text.indexOf('已读 0 / 2') !== -1 && d2.stages[0].text.indexOf('在读 1（40%）') !== -1 &&
      d2.stages[0].text.indexOf('学习中') !== -1 && d2.stages[0].text.indexOf('当前阶段') !== -1 &&
      d2.currentStages.length === 1 && d2.currentStages[0] === 'fundamentals:1',
      d2.stages[0].text);
    check('B2.4 存在有效续读位置时复用 data-km-resume',
      d2.link.resume === 'post:robot-lie-groups-se3-kinematics' &&
      d2.link.progress === '0.4' && d2.slotText.indexOf('可恢复上次阅读位置') !== -1,
      JSON.stringify({ resume: d2.link.resume, progress: d2.link.progress }));

    await s2.page.locator('[data-tn-route-detail="fundamentals"] [data-tn-continue]').click();
    await s2.page.waitForSelector('.article-detail-body', { timeout: 20000 });
    let restored = false;
    try {
      await s2.page.waitForFunction(() => window.scrollY > 100, null, { timeout: 8000 });
      restored = true;
    } catch (e) { restored = false; }
    const b2res = await s2.page.evaluate(() => ({
      hash: location.hash,
      scrollY: window.scrollY,
      toast: document.getElementById('kmToast') ? document.getElementById('kmToast').textContent : ''
    }));
    check('B2.5 继续学习恢复有效阅读位置并提示',
      restored && b2res.hash.includes('robot-lie-groups-se3-kinematics') && b2res.scrollY > 100 && /已恢复到上次阅读位置/.test(b2res.toast),
      JSON.stringify(b2res));
    check('B2.6 续读后不产生重复节点/异常', s2.errors.length === 0, s2.errors.join(';'));
    await s2.ctx.close();

    // ===== B3：无效/过期/已完成续读与路线完成态 =====
    const s3 = await newSession(browser, base);
    await seedProgress(s3.page, 'robot-motion-planning-control-panorama', 'done', 1);
    await seedProgress(s3.page, 'robot-lie-groups-se3-kinematics', 'reading', 0.02);
    await openTechRoute(s3.page, 'fundamentals');
    let d3 = await readRouteDetail(s3.page, 'fundamentals');
    check('B3.1 阅读进度过低（2%）不伪造可恢复入口',
      d3.link && d3.link.href === '#/post/robot-lie-groups-se3-kinematics' &&
      !d3.link.resume && d3.slotText.indexOf('可恢复') === -1 && d3.progress.indexOf('在读 1（2%）') !== -1,
      JSON.stringify({ link: d3.link, progress: d3.progress }));

    await s3.page.evaluate(async () => {
      await Knowledge.setReadState('post', 'robot-lie-groups-se3-kinematics', 'done', 0.5);
    });
    const t3b = await waitProgressText(s3.page, 'fundamentals', '已读 2 / 24');
    d3 = await readRouteDetail(s3.page, 'fundamentals');
    check('B3.2 已完成（即使保留旧 progress=0.5）会跳过，不生成续读入口',
      t3b.indexOf('已读 2 / 24') !== -1 &&
      d3.link && d3.link.href === '#/post/robot-inverse-kinematics-jacobian-singularity' &&
      !d3.link.resume && d3.stages[0].text.indexOf('已读 1 / 2') !== -1 &&
      d3.stages[0].text.indexOf('学习中') !== -1,
      JSON.stringify({ prog: t3b, link: d3.link, stage: d3.stages[0].text }));

    await s3.page.evaluate(async () => {
      await Knowledge.recordView('post', 'robot-inverse-kinematics-jacobian-singularity', { title: 'x' });
      await Knowledge.setReadState('post', 'robot-inverse-kinematics-jacobian-singularity', 'reading', 0.96);
    });
    const t3c = await waitProgressText(s3.page, 'fundamentals', '在读 1（96%）');
    d3 = await readRouteDetail(s3.page, 'fundamentals');
    check('B3.3 阅读进度过高（96%）不标记为可恢复续读',
      t3c.indexOf('在读 1（96%）') !== -1 && d3.link && d3.link.href === '#/post/robot-inverse-kinematics-jacobian-singularity' &&
      !d3.link.resume && d3.slotText.indexOf('可恢复') === -1,
      JSON.stringify({ prog: t3c, link: d3.link }));

    // 到达记录已完成但 sessionStorage 残留续读位置：不恢复滚动
    await s3.page.evaluate(() => {
      try {
        sessionStorage.setItem('blog.km.resume', JSON.stringify({
          key: 'post:robot-lie-groups-se3-kinematics', progress: 0.4
        }));
      } catch (e) { /* ignore */ }
    });
    await openPost(s3.page, 'robot-lie-groups-se3-kinematics');
    await sleep(500);
    const staleDone = await s3.page.evaluate(() => ({
      scrollY: window.scrollY,
      toast: document.getElementById('kmToast') ? document.getElementById('kmToast').textContent : '',
      pending: sessionStorage.getItem('blog.km.resume')
    }));
    check('B3.4 已完成文章的过期续读状态不恢复位置',
      staleDone.scrollY < 100 && !/已恢复到上次阅读位置/.test(staleDone.toast) && staleDone.pending === null,
      JSON.stringify(staleDone));

    // 不同文章的续读键：不误恢复到当前文章
    await s3.page.evaluate(() => {
      try {
        sessionStorage.setItem('blog.km.resume', JSON.stringify({
          key: 'post:robot-inverse-kinematics-jacobian-singularity', progress: 0.4
        }));
      } catch (e) { /* ignore */ }
    });
    await openPost(s3.page, 'robot-lie-groups-se3-kinematics');
    await sleep(500);
    const wrongKey = await s3.page.evaluate(() => ({ scrollY: window.scrollY, hash: location.hash }));
    check('B3.5 其他文章的续读键不会错误恢复到当前文章',
      wrongKey.scrollY < 100 && wrongKey.hash.includes('robot-lie-groups-se3-kinematics'), JSON.stringify(wrongKey));
    await s3.ctx.close();

    // 快速路由切换：续读不写入已经离开的页面
    const s4 = await newSession(browser, base);
    await seedProgress(s4.page, 'robot-lie-groups-se3-kinematics', 'reading', 0.4);
    await openTechRoute(s4.page, 'fundamentals');
    await s4.page.locator('[data-tn-route-detail="fundamentals"] [data-tn-continue]').click();
    await s4.page.evaluate(() => { location.hash = '#/tech?tab=routes'; });
    await s4.page.waitForSelector('.tn-page[data-tn-view="hub"]', { timeout: 15000 });
    await sleep(700);
    const fastSwitch = await s4.page.evaluate(() => ({
      hash: location.hash,
      scrollY: window.scrollY,
      hasArticle: !!document.querySelector('.article-detail-body'),
      toast: document.getElementById('kmToast') ? document.getElementById('kmToast').textContent : ''
    }));
    check('B3.6 续读后立即切换路由不会错误恢复或写入已离开页面',
      fastSwitch.hash.indexOf('#/tech') === 0 && fastSwitch.scrollY < 100 &&
      !fastSwitch.hasArticle && !/已恢复到上次阅读位置/.test(fastSwitch.toast),
      JSON.stringify(fastSwitch));

    // 全部已读：路线完成态
    const completeIds = ROUTE_A.uniqueIds.slice();
    await s4.page.evaluate(async ids => {
      for (const id of ids) {
        await Knowledge.recordView('post', id, { title: id });
        await Knowledge.setReadState('post', id, 'done', 1);
      }
    }, completeIds);
    await openTechHub(s4.page, '#/tech?tab=routes');
    const cardsDone = await readRouteCards(s4.page);
    const cA = cardsDone.find(c => c.slug === 'fundamentals');
    check('B3.7 全部核心文章已读后路线卡片显示已完成且无虚假下一篇',
      cA.slotState === 'complete' && cA.link === null && cA.resumeCount === 0 &&
      /路线核心阅读已完成/.test(cA.slotText) && /已读 24 \/ 24/.test(cA.progress) &&
      cA.slotText.indexOf('/#/post/') === -1 &&
      cardsDone.filter(c => c.slug !== 'fundamentals').every(c => c.link && c.link.href.indexOf('#/post/') === 0),
      JSON.stringify({ slot: cA.slotText, progress: cA.progress }));
    await openTechRoute(s4.page, 'fundamentals');
    const dDone = await readRouteDetail(s4.page, 'fundamentals');
    check('B3.8 完成态保留回顾路线与延伸入口，且不宣称掌握技术/完成实验',
      dDone.slotState === 'complete' && dDone.link === null &&
      dDone.slotText.indexOf('路线核心阅读已完成') !== -1 &&
      dDone.slotText.indexOf('不代表已掌握技术') !== -1 &&
      dDone.slotLinks.some(a => a.href === '#/tech/route/fundamentals') &&
      dDone.slotText.indexOf('#/post/') === -1,
      JSON.stringify({ slot: dDone.slotText, links: dDone.slotLinks }));
    check('B3.9 完成态全流程无异常', s4.errors.length === 0, s4.errors.join(';'));
    await s4.ctx.close();

    // ===== C1：只读一致性 =====
    const s5 = await newSession(browser, base);
    await seedProgress(s5.page, 'robot-motion-planning-control-panorama', 'done', 1);
    await seedProgress(s5.page, 'robot-lie-groups-se3-kinematics', 'reading', 0.4);
    await seedProgress(s5.page, 'robotics-embodied-ai-panorama', 'none', 0, { fav: 1, later: 1 });
    const beforeSnap = await s5.page.evaluate(async () => {
      const s = await Knowledge.snapshot();
      return { token: Knowledge._snapshotToken(s), rows: JSON.stringify(s.rows), complete: s.complete };
    });
    await openTechHub(s5.page, '#/tech?tab=routes');
    const c1Cards = await readRouteCards(s5.page);
    check('C1.3 收藏/待读/访问记录不参与路线完成率推断',
      c1Cards.find(c => c.slug === 'embodied-learning').progress.indexOf('已读 0 / 21') !== -1 &&
      c1Cards.find(c => c.slug === 'embodied-learning').progress.indexOf('未开始') !== -1,
      c1Cards.find(c => c.slug === 'embodied-learning').progress);
    await openTechRoute(s5.page, 'fundamentals');
    await openKnowledge(s5.page, 'continue');
    await sleep(250);
    await openKnowledge(s5.page, 'stats');
    await sleep(300);
    const afterSnap = await s5.page.evaluate(async () => {
      const s = await Knowledge.snapshot();
      return { token: Knowledge._snapshotToken(s), rows: JSON.stringify(s.rows), complete: s.complete };
    });
    check('C1.1 查看路线/阶段/知识中心/学习统计前后个人记录快照完全一致',
      beforeSnap.complete === true && afterSnap.complete === true &&
      beforeSnap.token === afterSnap.token && beforeSnap.rows === afterSnap.rows,
      JSON.stringify({ b: beforeSnap.token, a: afterSnap.token }));
    check('C1.2 只读浏览不新增本地个人记录键',
      await s5.page.evaluate(() => Object.keys(localStorage).filter(k => k.indexOf('m3c3') === 0 || k.indexOf('learning-progress') === 0).length === 0));
    await s5.ctx.close();

    // ===== C2：同一文章状态跨路线/跨归属同步 =====
    const s6 = await newSession(browser, base);
    await seedProgress(s6.page, 'robot-lie-groups-se3-kinematics', 'reading', 0.4);
    await s6.page.evaluate(async () => {
      await loadTechNav();
      TechNavigation.ROUTES.push({
        slug: 'synthetic-progress', code: '路线 T', title: '学习进度共享验证路线', short: '', goal: '',
        audience: '', prereq: [], outcomes: [],
        introIds: ['robot-lie-groups-se3-kinematics'],
        stages: [{
          title: '共享阶段', goal: '', prereq: '', note: '',
          articleIds: ['robot-lie-groups-se3-kinematics', 'robot-inverse-kinematics-jacobian-singularity'],
          labs: []
        }],
        caseIds: [], extensions: []
      });
    });
    await openPost(s6.page, 'robot-lie-groups-se3-kinematics');
    let art = await readArticleRouteGroup(s6.page);
    check('C2.1 同一文章属于多条路线时分别展示真实归属，不擅自选择唯一路线',
      art.exists && art.links.length === 2 &&
      art.links.some(l => l.href === '#/tech/route/fundamentals') &&
      art.links.some(l => l.href === '#/tech/route/synthetic-progress') &&
      art.spans.length === 2,
      JSON.stringify(art.links));
    check('C2.2 文章页路线上下文展示对应阶段进度并保留返回路线入口',
      art.spans.every(s => s.state === 'ready' && /阶段进度：已读 0 \/ 2/.test(s.text) && s.text.indexOf('在读 1（40%）') !== -1 && s.text.indexOf('学习中') !== -1),
      JSON.stringify(art.spans));
    await s6.page.evaluate(async () => {
      await Knowledge.setReadState('post', 'robot-lie-groups-se3-kinematics', 'done', 1);
    });
    let bothUpdated = false;
    try {
      await s6.page.waitForFunction(() => {
        const spans = Array.from(document.querySelectorAll('[data-learning-route-progress]'));
        return spans.length === 2 && spans.every(s => s.textContent.indexOf('已读 1 / 2') !== -1);
      }, null, { timeout: 8000 });
      bothUpdated = true;
    } catch (e) { bothUpdated = false; }
    art = await readArticleRouteGroup(s6.page);
    check('C2.3 同一文章状态跨路线同步更新',
      bothUpdated && art.spans.every(s => s.text.indexOf('已读 1 / 2') !== -1 && s.text.indexOf('学习中') !== -1),
      JSON.stringify(art.spans));
    check('C2.4 多条路线展示无运行时异常', s6.errors.length === 0, s6.errors.join(';'));
    await s6.ctx.close();

    // ===== C3：人工状态/删除/导入同步 =====
    const s7 = await newSession(browser, base);
    await openTechRoute(s7.page, 'fundamentals');
    const introId = 'robot-motion-planning-control-panorama';
    await s7.page.evaluate(async id => {
      await Knowledge.recordView('post', id, { title: id });
      await Knowledge.setReadState('post', id, 'done', 1);
    }, introId);
    let t7 = await waitProgressText(s7.page, 'fundamentals', '已读 1 / 24');
    let d7 = await readRouteDetail(s7.page, 'fundamentals');
    check('C3.1 人工标记已读后技术导航进度实时同步',
      t7.indexOf('已读 1 / 24') !== -1 && t7.indexOf('学习中') !== -1 &&
      d7.link && d7.link.href === '#/post/robot-lie-groups-se3-kinematics' &&
      d7.link.text.indexOf('继续学习：') === 0 && !d7.link.resume,
      JSON.stringify({ t7, link: d7.link }));

    await s7.page.evaluate(async id => { await Knowledge.setReadState('post', id, 'none', 0); }, introId);
    t7 = await waitProgressText(s7.page, 'fundamentals', '已读 0 / 24');
    d7 = await readRouteDetail(s7.page, 'fundamentals');
    check('C3.2 人工标记未读后进度回退为未开始且下一篇回到最早核心内容',
      t7.indexOf('已读 0 / 24') !== -1 && t7.indexOf('未开始') !== -1 &&
      d7.link && d7.link.href === '#/post/robot-motion-planning-control-panorama' &&
      d7.link.text.indexOf('开始学习：') === 0, JSON.stringify({ t7, link: d7.link }));

    await s7.page.evaluate(async ({ introId, secondId }) => {
      await Knowledge.recordView('post', secondId, { title: secondId });
      await Knowledge.setReadState('post', introId, 'done', 1);
      await Knowledge.setReadState('post', secondId, 'done', 1);
    }, { introId, secondId: 'robot-lie-groups-se3-kinematics' });
    await waitProgressText(s7.page, 'fundamentals', '已读 2 / 24');
    await s7.page.evaluate(id => Knowledge.remove('post:' + id), introId);
    t7 = await waitProgressText(s7.page, 'fundamentals', '已读 1 / 24');
    check('C3.3 删除个人记录后进度同步更新',
      t7.indexOf('已读 1 / 24') !== -1 && t7.indexOf('学习中') !== -1, t7);

    const imp = await s7.page.evaluate(async () => {
      const id = 'robot-inverse-kinematics-jacobian-singularity';
      const now = Date.now();
      const raw = {
        app: 'ericzhao-blog', kind: 'knowledge', schemaVersion: 2,
        exportedAt: new Date(now).toISOString(), complete: true, persistence: 'indexeddb', source: 'database',
        categories: [],
        records: [{
          key: 'post:' + id, type: 'post', refId: id, title: '导入记录',
          fav: 0, later: 0, readState: 'done', progress: 1,
          updatedAt: now, doneAt: now, stateSource: 'manual', manualStateAt: now
        }]
      };
      const v = Knowledge.validateImport(raw);
      if (!v.ok) return { validate: v };
      const r = await Knowledge.applyImport(v.payload, { mode: 'merge', resolve: () => true });
      return { validate: v.ok, apply: r };
    });
    t7 = await waitProgressText(s7.page, 'fundamentals', '已读 2 / 24');
    check('C3.4 导入个人记录后进度实时同步',
      imp.validate === true && imp.apply && imp.apply.ok === true && imp.apply.imported === 1 &&
      t7.indexOf('已读 2 / 24') !== -1,
      JSON.stringify({ imp, t7 }));
    await s7.ctx.close();

    // 跨标签页同步 + 离开后重新进入
    const s8 = await newSession(browser, base);
    await openTechRoute(s8.page, 'fundamentals');
    const tabB = await s8.ctx.newPage();
    await tabB.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
    await tabB.waitForSelector('#searchInput', { state: 'visible', timeout: 20000 });
    await tabB.waitForFunction(() => typeof Knowledge !== 'undefined' && Knowledge.status().ready, null, { timeout: 15000 }).catch(() => {});
    await tabB.evaluate(async id => {
      await Knowledge.recordView('post', id, { title: id });
      await Knowledge.setReadState('post', id, 'done', 1);
    }, introId);
    let crossSynced = false;
    try {
      await s8.page.waitForFunction(() => {
        const el = document.querySelector('[data-tn-route-progress="fundamentals"] .tn-progress-text');
        return el && el.textContent.indexOf('已读 1 / 24') !== -1;
      }, null, { timeout: 6000 });
      crossSynced = true;
    } catch (e) { crossSynced = false; }
    check('C3.5 其他标签页更新阅读状态后技术导航进度同步', crossSynced);

    await s8.page.evaluate(() => { location.hash = '#/'; });
    await s8.page.waitForSelector('.article-card', { timeout: 15000 });
    await tabB.evaluate(async id => {
      await Knowledge.recordView('post', id, { title: id });
      await Knowledge.setReadState('post', id, 'done', 1);
    }, 'robot-lie-groups-se3-kinematics');
    await openTechRoute(s8.page, 'fundamentals');
    const t8 = await s8.page.evaluate(() => document.querySelector('[data-tn-route-progress="fundamentals"] .tn-progress-text').textContent);
    check('C3.6 离开页面后重新进入路线读取最新个人状态',
      t8.indexOf('已读 2 / 24') !== -1 && t8.indexOf('学习中') !== -1, t8);
    await tabB.close();
    await s8.ctx.close();

    // ===== C4：异步乱序与快速路由切换 =====
    const s9 = await newSession(browser, base);
    await openTechRoute(s9.page, 'fundamentals');
    const race1 = await s9.page.evaluate(async () => {
      const rowsStale = [{ key: 'post:robot-motion-planning-control-panorama', type: 'post', refId: 'robot-motion-planning-control-panorama', readState: 'done', progress: 1 }];
      const rowsFresh = rowsStale.concat([{ key: 'post:robot-lie-groups-se3-kinematics', type: 'post', refId: 'robot-lie-groups-se3-kinematics', readState: 'done', progress: 1 }]);
      const orig = Knowledge.snapshot;
      let n = 0;
      Knowledge.snapshot = () => new Promise(resolve => {
        n++;
        const snap = n === 1
          ? { rows: rowsStale, complete: true, source: 'database', warning: '' }
          : { rows: rowsFresh, complete: true, source: 'database', warning: '' };
        setTimeout(() => resolve(snap), n === 1 ? 380 : 25);
      });
      lpRefreshSurfaces();
      lpRefreshSurfaces();
      await new Promise(r => setTimeout(r, 550));
      const text = document.querySelector('[data-tn-route-progress="fundamentals"] .tn-progress-text').textContent;
      Knowledge.snapshot = orig;
      return { n, text };
    });
    check('C4.1 异步结果乱序时旧快照结果不覆盖新状态',
      race1.n >= 2 && race1.text.indexOf('已读 2 / 24') !== -1, JSON.stringify(race1));

    const race2 = await s9.page.evaluate(async () => {
      const orig = Knowledge.snapshot;
      let delayedOnce = false;
      Knowledge.snapshot = function () {
        if (!delayedOnce) {
          delayedOnce = true;
          return new Promise(resolve => setTimeout(() => resolve({
            rows: [], complete: false, source: 'cache', warning: 'STALE-OLD-SNAPSHOT'
          }), 420));
        }
        return orig.apply(Knowledge, arguments);
      };
      lpRefreshSurfaces();
      location.hash = '#/knowledge?tab=continue';
      await new Promise(r => setTimeout(r, 800));
      Knowledge.snapshot = orig;
      const host = document.getElementById('kmRouteProgressList');
      return {
        hash: location.hash,
        state: host ? host.getAttribute('data-km-route-progress-state') : null,
        text: host ? host.innerText : ''
      };
    });
    check('C4.2 快速切换路由后旧请求不写入已经离开的页面',
      race2.hash.indexOf('#/knowledge') === 0 && race2.state === 'ready' &&
      race2.text.indexOf('STALE-OLD-SNAPSHOT') === -1 &&
      race2.text.indexOf('数据不完整') === -1,
      JSON.stringify({ hash: race2.hash, state: race2.state, text: race2.text.slice(0, 120) }));
    await s9.ctx.close();

    // ===== C5：降级语义 =====
    const s10 = await newSession(browser, base);
    await openTechRoute(s10.page, 'fundamentals');
    const incTech = await s10.page.evaluate(async () => {
      const orig = Knowledge.snapshot;
      Knowledge.snapshot = () => Promise.resolve({
        rows: [], complete: false, source: 'cache',
        warning: '读取本地数据库失败，以下内容来自缓存回退，可能不完整'
      });
      lpRefreshSurfaces();
      await new Promise(r => setTimeout(r, 250));
      const root = document.querySelector('[data-tn-route-detail="fundamentals"]');
      const prog = root.querySelector('[data-tn-route-progress]');
      const slot = root.querySelector('[data-tn-route-continue]');
      const stage = root.querySelector('[data-tn-stage-progress]');
      const res = {
        progressText: prog.querySelector('.tn-progress-text').textContent,
        progressState: prog.getAttribute('data-tn-progress-state'),
        slotState: slot.getAttribute('data-tn-continue-state'),
        slotText: slot.innerText,
        slotLinks: slot.querySelectorAll('a').length,
        stageState: stage.getAttribute('data-tn-stage-state'),
        stageText: stage.textContent,
        postStatus: (root.querySelector('[data-tn-status]') || {}).textContent
      };
      Knowledge.snapshot = orig;
      return res;
    });
    check('C5.1 complete=false 时路线/阶段明确提示不完整，不把缺记录当未读',
      incTech.progressState === 'incomplete' && incTech.progressText.indexOf('不完整') !== -1 &&
      incTech.progressText.indexOf('未开始') === -1 &&
      incTech.slotState === 'incomplete' && incTech.slotText.indexOf('不完整') !== -1 && incTech.slotLinks === 0 &&
      incTech.stageState === 'incomplete' && incTech.stageText.indexOf('不完整') !== -1 &&
      incTech.postStatus === '—',
      JSON.stringify(incTech));

    await openKnowledge(s10.page, 'continue');
    const incKm = await s10.page.evaluate(async () => {
      const orig = Knowledge.snapshot;
      Knowledge.snapshot = () => Promise.resolve({
        rows: [], complete: false, source: 'cache', warning: '读取失败缓存回退'
      });
      lpRefreshSurfaces();
      await new Promise(r => setTimeout(r, 250));
      const host = document.getElementById('kmRouteProgressList');
      const res = {
        state: host.getAttribute('data-km-route-progress-state'),
        text: host.innerText,
        rows: Array.from(host.querySelectorAll('[data-km-route]')).map(x => x.getAttribute('data-km-route-state')),
        continueLinks: host.querySelectorAll('[data-km-resume]').length
      };
      Knowledge.snapshot = orig;
      return res;
    });
    check('C5.2 知识中心在快照不完整时显示明确提示且不确认未开始路线',
      incKm.state === 'incomplete' && incKm.text.indexOf('不完整') !== -1 &&
      incKm.text.indexOf('未开始') === -1 &&
      incKm.rows.length === 3 && incKm.rows.every(s => s === 'incomplete') && incKm.continueLinks === 0,
      JSON.stringify(incKm));

    // 数据库读取失败（snapshot reject）：保留记录，不自动清除
    await openTechRoute(s10.page, 'fundamentals');
    await seedProgress(s10.page, introId, 'done', 1);
    await waitProgressText(s10.page, 'fundamentals', '已读 1 / 24');
    const failRes = await s10.page.evaluate(async () => {
      const orig = Knowledge.snapshot;
      Knowledge.snapshot = () => Promise.reject(new Error('injected db failure'));
      lpRefreshSurfaces();
      await new Promise(r => setTimeout(r, 250));
      const root = document.querySelector('[data-tn-route-detail="fundamentals"]');
      const prog = root.querySelector('[data-tn-route-progress]');
      const slot = root.querySelector('[data-tn-route-continue]');
      const res = {
        text: prog.querySelector('.tn-progress-text').textContent,
        state: prog.getAttribute('data-tn-progress-state'),
        slotState: slot.getAttribute('data-tn-continue-state'),
        slotLinks: slot.querySelectorAll('a').length
      };
      Knowledge.snapshot = orig;
      lpRefreshSurfaces();
      await new Promise(r => setTimeout(r, 250));
      const snap = await Knowledge.snapshot();
      res.rowsAfter = snap.rows;
      res.tokenAfter = Knowledge._snapshotToken(snap);
      res.textAfter = prog.querySelector('.tn-progress-text').textContent;
      return res;
    });
    check('C5.3 数据库读取失败时显示暂不可用、无无效入口且不清除已有记录',
      failRes.state === 'unavailable' && failRes.text.indexOf('暂不可用') !== -1 &&
      failRes.slotState === 'unavailable' && failRes.slotLinks === 0 &&
      failRes.rowsAfter.some(r => r.refId === introId && r.readState === 'done') &&
      failRes.textAfter.indexOf('已读 1 / 24') !== -1,
      JSON.stringify({ s: failRes.state, t: failRes.text, after: failRes.textAfter }));
    await s10.ctx.close();

    // 真实存储降级（indexedDB 不可用）：不完全统计提示，路线入口仍可用
    const s11 = await newSession(browser, base, {
      initScript: () => {
        try { Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => undefined }); } catch (e) { /* ignore */ }
      }
    });
    await openTechRoute(s11.page, 'fundamentals');
    const degraded = await s11.page.evaluate(() => {
      const root = document.querySelector('[data-tn-route-detail="fundamentals"]');
      return {
        degraded: Knowledge.status().degraded,
        progress: root.querySelector('[data-tn-route-progress] .tn-progress-text').textContent,
        progressState: root.querySelector('[data-tn-route-progress]').getAttribute('data-tn-progress-state'),
        slotState: root.querySelector('[data-tn-route-continue]').getAttribute('data-tn-continue-state'),
        slotLinks: root.querySelectorAll('[data-tn-route-continue] a').length,
        postLinks: root.querySelectorAll('[data-tn-post] .tn-article-title').length
      };
    });
    check('C5.4 本地存储降级时提示不完整且不出现无效学习入口',
      degraded.degraded === true && degraded.progressState === 'incomplete' &&
      degraded.progress.indexOf('不完整') !== -1 && degraded.progress.indexOf('未开始') === -1 &&
      degraded.slotState === 'incomplete' && degraded.slotLinks === 0 && degraded.postLinks > 0,
      JSON.stringify(degraded));
    await s11.ctx.close();

    // Knowledge 脚本不可用：路线浏览与文章链接仍正常
    const s12 = await newSession(browser, base, { block: ['**/js/knowledge.js'], noKnowledge: true });
    await s12.page.evaluate(() => { location.hash = '#/tech/route/fundamentals'; });
    await s12.page.waitForSelector('[data-tn-route-detail="fundamentals"]', { timeout: 20000 });
    await s12.page.waitForFunction(() => {
      const slot = document.querySelector('[data-tn-route-continue]');
      return slot && slot.getAttribute('data-tn-continue-state') && slot.getAttribute('data-tn-continue-state') !== 'loading';
    }, null, { timeout: 15000 });
    const noKm = await s12.page.evaluate(() => {
      const root = document.querySelector('[data-tn-route-detail="fundamentals"]');
      return {
        hasKnowledge: typeof Knowledge !== 'undefined',
        progressState: root.querySelector('[data-tn-route-progress]').getAttribute('data-tn-progress-state'),
        progress: root.querySelector('[data-tn-route-progress] .tn-progress-text').textContent,
        slotState: root.querySelector('[data-tn-route-continue]').getAttribute('data-tn-continue-state'),
        slotLinks: root.querySelectorAll('[data-tn-route-continue] a').length,
        postLinks: root.querySelectorAll('[data-tn-post] .tn-article-title').length
      };
    });
    check('C5.5 Knowledge 不可用时路线进度明确暂不可用且仍可浏览文章',
      noKm.hasKnowledge === false && noKm.progressState === 'unavailable' &&
      noKm.progress.indexOf('暂不可用') !== -1 && noKm.slotState === 'unavailable' &&
      noKm.slotLinks === 0 && noKm.postLinks > 0,
      JSON.stringify(noKm));
    await s12.page.locator('[data-tn-post="robot-lie-groups-se3-kinematics"] .tn-article-title').click();
    await s12.page.waitForSelector('.article-detail-body', { timeout: 20000 });
    check('C5.6 Knowledge 不可用时文章链接正常打开',
      (await s12.page.evaluate(() => location.hash)).includes('robot-lie-groups-se3-kinematics'));
    check('C5.7 所有降级路径无未捕获异常',
      s10.errors.length === 0 && s11.errors.length === 0 && s12.errors.length === 0,
      [s10.errors, s11.errors, s12.errors].flat().join(';'));
    await s12.ctx.close();

    // ===== D：UI、知识中心联动、按需加载、无重复节点 =====
    const s13 = await newSession(browser, base);
    await openTechHub(s13.page, '#/tech?tab=routes');
    const semantic = await s13.page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('[data-tn-route]'));
      const hrefs = Array.from(document.querySelectorAll('.tn-page a[href^="#/"]')).map(a => a.getAttribute('href'));
      return {
        texts: cards.map(c => c.innerText),
        hrefs,
        continueHrefs: Array.from(document.querySelectorAll('[data-tn-route-continue] a[href]')).map(a => a.getAttribute('href'))
      };
    });
    check('D1.1 进度信息具有明确文本语义而非只依赖颜色',
      semantic.texts.some(t => t.indexOf('未开始') !== -1) &&
      semantic.texts.every(t => /已读 \d+ \/ \d+/.test(t)));
    const validContinueHrefs = semantic.continueHrefs.every(h => {
      if (h.indexOf('#/post/') === 0) return postIds.has(decodeURIComponent(h.slice('#/post/'.length)));
      if (h.indexOf('#/tech/route/') === 0) return !!routeBySlug[h.slice('#/tech/route/'.length)];
      return false;
    });
    check('D1.2 路线卡片续学入口目标均有效，无新增无效资源链接', validContinueHrefs && semantic.continueHrefs.length === 3);
    await s13.ctx.close();

    // 移动端 + 深色
    const s14 = await newSession(browser, base, { viewport: { width: 390, height: 844 }, colorScheme: 'dark', theme: 'dark' });
    await seedProgress(s14.page, 'robot-motion-planning-control-panorama', 'done', 1);
    await seedProgress(s14.page, 'robot-lie-groups-se3-kinematics', 'reading', 0.4);
    await openTechHub(s14.page, '#/tech?tab=routes');
    const mobileKeep = await s14.page.evaluate(() => {
      const slot = document.querySelector('[data-tn-route="fundamentals"] [data-tn-route-continue]');
      const stage = document.querySelector('[data-tn-stage-progress]');
      return {
        overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        theme: document.documentElement.getAttribute('data-theme'),
        bg: slot ? getComputedStyle(slot).backgroundColor : '',
        continueVisible: !!slot && slot.getBoundingClientRect().height > 0
      };
    });
    check('D2.1 移动端深色主题路线卡片无溢出且续学入口可读',
      mobileKeep.overflow && mobileKeep.theme === 'dark' && mobileKeep.continueVisible &&
      mobileKeep.bg !== 'rgb(255, 255, 255)', JSON.stringify(mobileKeep));
    await openTechRoute(s14.page, 'fundamentals');
    const mobileDetail = await s14.page.evaluate(() => {
      const stage = document.querySelector('[data-tn-stage-progress]');
      return {
        overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        stageVisible: !!stage && stage.getBoundingClientRect().height > 0,
        stageBg: stage ? getComputedStyle(stage).backgroundColor : ''
      };
    });
    check('D2.2 移动端路线详情阶段进度可见且无横向溢出',
      mobileDetail.overflow && mobileDetail.stageVisible && mobileDetail.stageBg !== 'rgb(255, 255, 255)',
      JSON.stringify(mobileDetail));
    await openKnowledge(s14.page, 'continue');
    const mobileKm = await s14.page.evaluate(() => {
      const sec = document.getElementById('kmRouteProgress');
      const item = document.querySelector('.km-lp-item');
      return {
        overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        visible: !!sec && sec.getBoundingClientRect().height > 0,
        items: document.querySelectorAll('.km-lp-item').length,
        itemBg: item ? getComputedStyle(item).backgroundColor : ''
      };
    });
    check('D2.3 移动端深色知识中心路线进度可用且无溢出',
      mobileKm.overflow && mobileKm.visible && mobileKm.items === 3 && mobileKm.itemBg !== 'rgb(255, 255, 255)',
      JSON.stringify(mobileKm));
    await openPost(s14.page, 'robot-inverse-kinematics-jacobian-singularity');
    const mobileArticle = await s14.page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('[data-learning-route-progress]'));
      return {
        overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        spans: spans.length,
        states: spans.map(s => s.getAttribute('data-learning-progress-state'))
      };
    });
    check('D2.4 移动端文章路线上下文进度无溢出',
      mobileArticle.overflow && mobileArticle.spans >= 1 && mobileArticle.states.every(s => s === 'ready'),
      JSON.stringify(mobileArticle));
    check('D2.5 移动端深色无运行时异常', s14.errors.length === 0, s14.errors.join(';'));
    await s14.ctx.close();

    // 知识中心：全部未开始 → 技术导航入口
    const s15 = await newSession(browser, base);
    await openKnowledge(s15.page, 'continue');
    const kmIdle = await readKmRoutes(s15.page);
    check('D3.1 知识中心学习路线进度展示三条路线，全部未开始提供技术导航入口',
      kmIdle.exists && kmIdle.state === 'ready' && kmIdle.items.length === 3 &&
      kmIdle.items.every(i => i.state === 'not_started' && i.link && i.link.text.indexOf('开始学习：') === 0) &&
      kmIdle.allIdle,
      JSON.stringify({ state: kmIdle.state, items: kmIdle.items.length, allIdle: kmIdle.allIdle }));
    await s15.page.locator('[data-km-route-all-idle] a').click();
    await s15.page.waitForSelector('.tn-page[data-tn-view="hub"][data-tn-tab="routes"]', { timeout: 15000 });
    check('D3.2 全部未开始入口一键进入技术导航学习路线',
      (await s15.page.evaluate(() => location.hash)) === '#/tech?tab=routes');
    await s15.ctx.close();

    // 知识中心：已开始/已完成优先展示 + 继续下一篇 + 已完成回顾
    const s16 = await newSession(browser, base);
    await seedProgress(s16.page, 'robot-motion-planning-control-panorama', 'done', 1);
    await s16.page.evaluate(async ids => {
      for (const id of ids) {
        await Knowledge.recordView('post', id, { title: id });
        await Knowledge.setReadState('post', id, 'done', 1);
      }
    }, ROUTE_C.uniqueIds);
    await openKnowledge(s16.page, 'continue');
    const kmStarted = await readKmRoutes(s16.page);
    const routeArow = kmStarted.items.find(i => i.slug === 'fundamentals');
    const routeBrow = kmStarted.items.find(i => i.slug === 'embodied-learning');
    const routeCrow = kmStarted.items.find(i => i.slug === 'industrial');
    check('D3.3 知识中心优先展示已经开始的路线且保持路线顺序',
      kmStarted.order === 'fundamentals,industrial,embodied-learning' &&
      routeArow && routeArow.state === 'learning' &&
      routeCrow && routeCrow.state === 'completed' &&
      routeBrow && routeBrow.state === 'not_started',
      JSON.stringify(kmStarted.items.map(i => i.slug + ':' + i.state)));
    check('D3.4 已开始路线提供继续下一篇，已完成路线显示核心阅读完成与回顾入口',
      routeArow.link && routeArow.link.href === '#/post/robot-lie-groups-se3-kinematics' &&
      routeArow.link.text.indexOf('继续学习：') === 0 &&
      routeBrow.link && routeBrow.link.text.indexOf('开始学习：') === 0 &&
      /路线核心阅读已完成/.test(routeCrow.text) && routeCrow.link === null &&
      routeCrow.routeHref === '#/tech/route/industrial' &&
      !kmStarted.allIdle && /阅读完成不等于掌握技术/.test(kmStarted.text),
      JSON.stringify({ a: routeArow.link, b: routeBrow.link, c: routeCrow.text }));
    await s16.page.locator('[data-km-route="fundamentals"] a.km-lp-continue').click();
    await s16.page.waitForSelector('.article-detail-body', { timeout: 20000 });
    check('D3.5 知识中心一键继续下一篇进入正确文章',
      (await s16.page.evaluate(() => location.hash)).includes('robot-lie-groups-se3-kinematics'));
    await s16.ctx.close();

    // 按需加载：不预加载论文、文章正文、实验室脚本；无重复节点/无限刷新
    const hitsBefore = JSON.parse(JSON.stringify(state.hits));
    const s17 = await newSession(browser, base);
    await openTechRoute(s17.page, 'fundamentals');
    await openKnowledge(s17.page, 'continue');
    await sleep(300);
    const unwantedPrefixes = [
      '/js/papers.js', '/data/posts/', '/js/robot-kinematics.js', '/js/robot-demo.js',
      '/js/pid-simulation.js', '/js/pid-demo.js', '/js/oee-calculation.js', '/js/oee-demo.js',
      '/js/spc-calculation.js', '/js/spc-demo.js', '/js/kalman-calculation.js', '/js/kalman-demo.js',
      '/js/path-planning.js', '/js/path-planning-demo.js', '/js/motion-profile.js', '/js/motion-profile-demo.js',
      '/js/agv-scheduling.js', '/js/agv-scheduling-demo.js', '/js/hand-eye-calibration.js', '/js/hand-eye-calibration-demo.js'
    ];
    const newHits = Object.keys(state.hits).filter(k => (hitsBefore[k] || 0) !== state.hits[k]);
    const unwanted = newHits.filter(k => unwantedPrefixes.some(prefix => k === prefix || k.indexOf(prefix) === 0));
    check('D4.1 展示路线进度不加载论文、正文或实验室脚本',
      unwanted.length === 0, unwanted.join(',') || newHits.filter(k => k.indexOf('/js/') === 0).join(','));

    await openTechRoute(s17.page, 'fundamentals');
    const stable = await s17.page.evaluate(async () => {
      const counts = () => ({
        slots: document.querySelectorAll('[data-tn-route-continue]').length,
        stages: document.querySelectorAll('[data-tn-stage-progress]').length,
        stageLi: document.querySelectorAll('.tn-stage').length
      });
      const before = counts();
      const orig = Knowledge.snapshot;
      let calls = 0;
      Knowledge.snapshot = function () { calls++; return orig.apply(Knowledge, arguments); };
      await new Promise(r => setTimeout(r, 650));
      const idleCalls = calls;
      lpRefreshSurfaces();
      lpRefreshSurfaces();
      lpRefreshSurfaces();
      await new Promise(r => setTimeout(r, 250));
      const after = counts();
      const burstCalls = calls - idleCalls;
      Knowledge.snapshot = orig;
      return { before, after, idleCalls, burstCalls };
    });
    check('D4.2 进度刷新不重复插节点、空闲不轮询、单轮刷新只读一份快照',
      JSON.stringify(stable.before) === JSON.stringify(stable.after) &&
      stable.before.slots === 1 && stable.before.stages === ROUTE_A.stages.length &&
      stable.before.stageLi === ROUTE_A.stages.length &&
      stable.idleCalls === 0 && stable.burstCalls === 3,
      JSON.stringify(stable));

    const swText = read('sw.js');
    check('D4.3 SW 版本递增并预热学习进度模块',
      /const CACHE_VERSION = '2026-12-24-1'/.test(swText) && swText.indexOf("'./js/learning-progress.js'") !== -1);
    check('D4.4 按需加载与客户端交互全程无未捕获异常',
      s17.errors.length === 0, s17.errors.join(';'));
    await s17.ctx.close();

    // 离线：预热后路线进度仍从本地快照只读恢复
    const sOff = await newSession(browser, base, { sw: true });
    try {
      await sOff.page.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
      await sOff.page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 25000 });
      const warmed = await sOff.page.waitForFunction(async () => {
        const names = await caches.keys();
        let hasLp = false, hasCl = false;
        for (const n of names) {
          const c = await caches.open(n);
          const keys = await c.keys();
          for (const r of keys) {
            if (r.url.indexOf('/js/learning-progress.js') !== -1) hasLp = true;
            if (r.url.indexOf('/data/content-links.json') !== -1) hasCl = true;
          }
        }
        return hasLp && hasCl;
      }, null, { timeout: 25000 }).then(() => true).catch(() => false);
      await seedProgress(sOff.page, 'robot-motion-planning-control-panorama', 'done', 1);
      await openTechRoute(sOff.page, 'fundamentals');
      await sOff.ctx.setOffline(true);
      let offlineOk = false;
      try {
        await sOff.page.goto(base + PREFIX + '/index.html#/tech/route/fundamentals', { waitUntil: 'load', timeout: 30000 });
        await sOff.page.waitForSelector('[data-tn-route-detail="fundamentals"]', { timeout: 20000 });
        await sOff.page.waitForFunction(() => {
          const slot = document.querySelector('[data-tn-route-continue]');
          const prog = document.querySelector('[data-tn-route-progress] .tn-progress-text');
          return slot && slot.getAttribute('data-tn-continue-state') === 'ready' &&
            prog && prog.textContent.indexOf('已读 1 / 24') !== -1;
        }, null, { timeout: 15000 });
        offlineOk = true;
      } catch (e) { offlineOk = false; }
      const offState = await sOff.page.evaluate(() => ({
        state: document.querySelector('[data-tn-route-progress]')
          ? document.querySelector('[data-tn-route-progress]').getAttribute('data-tn-progress-state') : null,
        text: document.querySelector('[data-tn-route-progress] .tn-progress-text')
          ? document.querySelector('[data-tn-route-progress] .tn-progress-text').textContent : ''
      }));
      await sOff.ctx.setOffline(false);
      check('D5.1 离线重载后路线进度仍从本地快照只读显示',
        warmed && offlineOk && offState.state === 'ready' && offState.text.indexOf('已读 1 / 24') !== -1,
        JSON.stringify({ warmed, offlineOk, offState }));
      check('D5.2 离线路线页无运行时异常', sOff.errors.length === 0, sOff.errors.join(';'));
    } finally {
      try { await sOff.ctx.setOffline(false); } catch (e) { /* ignore */ }
      await sOff.ctx.close();
    }

    // ===== E：M3C3-R 续读状态有效性与异步生命周期（可控挂载时序） =====
    const RESUME_ID = 'robot-lie-groups-se3-kinematics';
    async function beginWaitingResume() {
      const s = await newSession(browser, base);
      await seedReadingProgress(s.page, RESUME_ID, 0.4);
      await setResumePending(s.page, RESUME_ID, 0.4);
      await installResumeObservers(s.page);
      await holdBodyMount(s.page);
      await navigateHeldPost(s.page, RESUME_ID);
      return s;
    }

    // E1：有效阅读状态正常恢复，位置取当前记录而非过期 sessionStorage 进度
    const sE1 = await newSession(browser, base);
    await seedReadingProgress(sE1.page, RESUME_ID, 0.45);
    await setResumePending(sE1.page, RESUME_ID, 0.2);
    await installResumeObservers(sE1.page);
    await holdBodyMount(sE1.page);
    await navigateHeldPost(sE1.page, RESUME_ID);
    await releaseBodyMount(sE1.page);
    await sE1.page.waitForSelector('#readingProgress', { timeout: 10000 });
    await sE1.page.waitForFunction(() => (window.__lpScrollCalls || []).some(c => Number(c.args[1]) > 0), null, { timeout: 3000 }).catch(() => {});
    await sE1.page.waitForFunction(() => window.scrollY > 100, null, { timeout: 5000 }).catch(() => {});
    await sleep(80);
    const e1 = await readResumeResult(sE1.page);
    check('E1.1 有效阅读状态正常恢复并提示',
      e1.hash.indexOf('#/post/' + RESUME_ID) === 0 && e1.scrollY > 100 && e1.resumeCalls === 1 &&
      /已恢复到上次阅读位置/.test(e1.toast) && e1.pending === null,
      JSON.stringify(e1));
    check('E1.2 恢复位置取当前有效记录进度而非过期 sessionStorage 进度',
      resumeTargetMatches(e1, 0.45) && !resumeTargetMatches(e1, 0.2),
      JSON.stringify({ arg: e1.resumeArg, top: e1.callTop, height: e1.callHeight, inner: e1.callInnerHeight }));
    await sE1.ctx.close();

    // E2：当前阅读记录不存在时，过期 sessionStorage 不得触发恢复
    const sE2 = await newSession(browser, base);
    await setResumePending(sE2.page, RESUME_ID, 0.4);
    await installResumeObservers(sE2.page);
    await holdBodyMount(sE2.page);
    await navigateHeldPost(sE2.page, RESUME_ID);
    await releaseBodyMount(sE2.page);
    await sE2.page.waitForSelector('#readingProgress', { timeout: 10000 });
    await sE2.page.waitForFunction(id => {
      const r = Knowledge.state('post', id);
      return !!(r && r.lastSeenAt > 0);
    }, RESUME_ID, { timeout: 5000 }).catch(() => {});
    await sleep(220);
    const e2 = await readResumeResult(sE2.page);
    check('E2.1 当前阅读记录不存在时不按过期 sessionStorage 恢复位置且不提示',
      e2.hash.indexOf('#/post/' + RESUME_ID) === 0 && e2.scrollY < 100 && e2.resumeCalls === 0 &&
      !/已恢复到上次阅读位置/.test(e2.toast) && e2.pending === null,
      JSON.stringify(e2));
    check('E2.2 取消续读后仍正常进入文章并保留浏览历史记录',
      e2.record && e2.record.readState === 'none' && e2.record.progress === 0 &&
      e2.record.lastSeenAt > 0 && sE2.errors.length === 0,
      JSON.stringify({ record: e2.record, errors: sE2.errors }));
    await sE2.ctx.close();

    // E3.1：等待正文挂载期间删除记录
    const sE3a = await beginWaitingResume();
    await sE3a.page.evaluate(id => Knowledge.remove('post:' + id), RESUME_ID);
    await releaseBodyMount(sE3a.page);
    await sE3a.page.waitForSelector('#readingProgress', { timeout: 10000 });
    await sleep(220);
    const e3a = await readResumeResult(sE3a.page);
    check('E3.1 等待正文挂载期间删除记录：不恢复位置且不提示',
      e3a.scrollY < 100 && e3a.resumeCalls === 0 &&
      !/已恢复到上次阅读位置/.test(e3a.toast) && e3a.record === null && sE3a.errors.length === 0,
      JSON.stringify(e3a));
    await sE3a.ctx.close();

    // E3.2：等待正文挂载期间标记未读
    const sE3b = await beginWaitingResume();
    await sE3b.page.evaluate(id => Knowledge.setReadState('post', id, 'none'), RESUME_ID);
    await releaseBodyMount(sE3b.page);
    await sE3b.page.waitForSelector('#readingProgress', { timeout: 10000 });
    await sleep(220);
    const e3b = await readResumeResult(sE3b.page);
    check('E3.2 等待正文挂载期间标记未读：不恢复位置且不提示',
      e3b.scrollY < 100 && e3b.resumeCalls === 0 &&
      !/已恢复到上次阅读位置/.test(e3b.toast) &&
      e3b.record && e3b.record.readState === 'none' && sE3b.errors.length === 0,
      JSON.stringify(e3b));
    await sE3b.ctx.close();

    // E3.3：等待正文挂载期间标记已完成
    const sE3c = await beginWaitingResume();
    await sE3c.page.evaluate(id => Knowledge.setReadState('post', id, 'done', 0.5), RESUME_ID);
    await releaseBodyMount(sE3c.page);
    await sE3c.page.waitForSelector('#readingProgress', { timeout: 10000 });
    await sleep(220);
    const e3c = await readResumeResult(sE3c.page);
    check('E3.3 等待正文挂载期间标记已完成：不恢复位置且不提示',
      e3c.scrollY < 100 && e3c.resumeCalls === 0 &&
      !/已恢复到上次阅读位置/.test(e3c.toast) &&
      e3c.record && e3c.record.readState === 'done' && e3c.record.progress === 0.5 &&
      sE3c.errors.length === 0,
      JSON.stringify(e3c));
    await sE3c.ctx.close();

    // E3.4 / E3.5：等待正文挂载期间进度有效更新，滚动前使用最新有效进度
    const sE3d = await beginWaitingResume();
    const e3dUpdate = await sE3d.page.evaluate(id => Knowledge.saveProgress('post', id, 0.8), RESUME_ID);
    await releaseBodyMount(sE3d.page);
    await sE3d.page.waitForSelector('#readingProgress', { timeout: 10000 });
    await sE3d.page.waitForFunction(() => (window.__lpScrollCalls || []).some(c => Number(c.args[1]) > 0), null, { timeout: 3000 }).catch(() => {});
    await sE3d.page.waitForFunction(() => window.scrollY > 100, null, { timeout: 5000 }).catch(() => {});
    await sleep(80);
    const e3d = await readResumeResult(sE3d.page);
    check('E3.4 等待正文挂载期间进度有效更新：恢复到最新有效位置',
      e3dUpdate && e3dUpdate.progress === 0.8 && e3d.resumeCalls === 1 &&
      resumeTargetMatches(e3d, 0.8) && !resumeTargetMatches(e3d, 0.4) &&
      e3d.record && e3d.record.readState === 'reading' && e3d.record.progress === 0.8,
      JSON.stringify({ arg: e3d.resumeArg, top: e3d.callTop, height: e3d.callHeight, inner: e3d.callInnerHeight, record: e3d.record }));
    check('E3.5 进度更新后恢复成功正常提示且无运行时异常',
      /已恢复到上次阅读位置/.test(e3d.toast) && sE3d.errors.length === 0,
      JSON.stringify({ toast: e3d.toast, errors: sE3d.errors }));
    await sE3d.ctx.close();

    // E3.6：等待正文挂载期间快速切换路由
    const sE3e = await beginWaitingResume();
    await sE3e.page.evaluate(() => { location.hash = '#/tech?tab=routes'; });
    await sE3e.page.waitForSelector('.tn-page[data-tn-view="hub"]', { timeout: 15000 });
    await releaseBodyMount(sE3e.page);
    await sleep(220);
    const e3e = await readResumeResult(sE3e.page);
    const e3eDom = await sE3e.page.evaluate(() => ({
      hasArticle: !!document.querySelector('.article-detail-body')
    }));
    check('E3.6 等待正文挂载期间快速切换路由：不错误滚动且无成功提示',
      e3e.hash.indexOf('#/tech') === 0 && e3e.scrollY < 100 && e3e.resumeCalls === 0 &&
      !/已恢复到上次阅读位置/.test(e3e.toast) && !e3eDom.hasArticle && sE3e.errors.length === 0,
      JSON.stringify({ hash: e3e.hash, scrollY: e3e.scrollY, resumeCalls: e3e.resumeCalls, toast: e3e.toast, dom: e3eDom, errors: sE3e.errors }));
    await sE3e.ctx.close();

    // E4：旧 DOM 属性（data-km-progress）与过期进度不得覆盖已删除记录状态
    const sE4 = await newSession(browser, base);
    await seedReadingProgress(sE4.page, RESUME_ID, 0.4);
    await installResumeObservers(sE4.page);
    await sE4.page.evaluate(async id => {
      const btn = document.createElement('button');
      btn.id = 'lpStaleResumeBtn';
      btn.setAttribute('data-km-resume', 'post:' + id);
      btn.setAttribute('data-km-progress', '0.4');
      btn.textContent = '继续阅读';
      btn.style.cssText = 'position:fixed;top:8px;left:8px;z-index:100000;';
      document.body.appendChild(btn);
      await Knowledge.remove('post:' + id);
    }, RESUME_ID);
    await holdBodyMount(sE4.page);
    await sE4.page.locator('#lpStaleResumeBtn').click();
    await sE4.page.waitForSelector('.article-detail-body', { timeout: 20000 });
    await sE4.page.waitForFunction(() => (window.__lpRafQueue || []).length > 0, null, { timeout: 5000 });
    await releaseBodyMount(sE4.page);
    await sE4.page.waitForSelector('#readingProgress', { timeout: 10000 });
    await sE4.page.waitForFunction(id => {
      const r = Knowledge.state('post', id);
      return !!(r && r.lastSeenAt > 0);
    }, RESUME_ID, { timeout: 5000 }).catch(() => {});
    await sleep(220);
    const e4 = await readResumeResult(sE4.page);
    check('E4.1 旧 DOM 属性与过期进度不覆盖当前已删除记录状态',
      e4.resumeWrites.length === 0 && e4.resumeCalls === 0 && e4.scrollY < 100 &&
      !/已恢复到上次阅读位置/.test(e4.toast),
      JSON.stringify({ writes: e4.resumeWrites, calls: e4.resumeCalls, scrollY: e4.scrollY, toast: e4.toast }));
    check('E4.2 旧入口取消续读后正常进入文章并保留历史记录且无异常',
      e4.hash.indexOf('#/post/' + RESUME_ID) === 0 && e4.record &&
      e4.record.readState === 'none' && e4.record.progress === 0 &&
      e4.record.lastSeenAt > 0 && sE4.errors.length === 0,
      JSON.stringify({ hash: e4.hash, record: e4.record, errors: sE4.errors }));
    await sE4.ctx.close();
  } catch (err) {
    console.error('SPEC ERROR:', err && err.stack || err);
    failed++;
    failures.push('执行异常: ' + String(err && err.message || err));
  } finally {
    try { if (browser) await browser.close(); } finally {
      await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    }
  }

  console.log('\n共 ' + (passed + failed) + ' 项，PASS ' + passed + '，FAIL ' + failed);
  if (failures.length) console.log('失败项：\n- ' + failures.join('\n- '));
  process.exit(failed ? 1 : 0);
})();
