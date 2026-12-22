#!/usr/bin/env node
'use strict';
/**
 * M4B-1：首屏资源依赖、按需加载、SW 预热与兼容性专项。
 *
 * 结构性与行为性门禁（不使用受 CI 负载影响的单次绝对毫秒阈值）：
 *   - 首屏资源集合/请求数/JS 体积预算：非必要首屏脚本不进入首屏；
 *   - 路由按需加载：文章深链/项目/搜索/技术导航/图谱/实验室；
 *   - 动态加载契约：并发同 URL 复用同一 Promise、失败有界重试可恢复、快速路由切换不串页；
 *   - SW 预热：并发上限、重复请求合并、已缓存跳过、失败后后续补齐、旧缓存换代；
 *   - 离线/兼容/SEO/移动端/个人学习记录不退化。
 *
 * 用法：node tests/browser/initial-load-performance.spec.js
 */
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');
const { createProbe, listen: listenProbe } = require('../perf/http-probe');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const LAZY_SCRIPTS = [
  'vendor/marked.min.js', 'vendor/purify.min.js', 'js/projects.js',
  'js/related.js', 'js/post-slugs.js', 'js/search-discovery.js'
];
const EAGER_SCRIPTS = ['js/early-loader.js', 'js/data.js', 'js/user-posts.js', 'js/knowledge.js', 'js/app.js'];

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + String(extra).slice(0, 160) + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function readIndexScripts() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const out = [];
  const re = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}

function parseSw() {
  const src = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const list = name => {
    const m = new RegExp('const ' + name + '\\s*=\\s*\\[([\\s\\S]*?)\\];').exec(src);
    if (!m) return [];
    const out = [];
    const re = /'\.\/([^']*)'/g;
    let x;
    while ((x = re.exec(m[1]))) out.push('./' + x[1]);
    return out;
  };
  const ver = /const CACHE_VERSION = '([^']+)'/.exec(src);
  const conc = /const WARM_CONCURRENCY = (\d+)/.exec(src);
  return {
    src,
    cacheVersion: ver ? ver[1] : null,
    warmConcurrency: conc ? Number(conc[1]) : null,
    required: list('REQUIRED_ASSETS'),
    core: list('OPTIONAL_CORE'),
    optional: list('OPTIONAL_ASSETS'),
    firstScreen: list('FIRST_SCREEN_ASSETS')
  };
}

function normPath(p) {
  p = String(p || '').split('?')[0];
  return p.indexOf(PREFIX + '/') === 0 ? p.slice(PREFIX.length) : p;
}

function loadMeta() {
  const dataSrc = fs.readFileSync(path.join(ROOT, 'js', 'data.js'), 'utf8');
  const ctx = vm.createContext({ console });
  vm.runInContext(dataSrc, ctx);
  vm.runInContext('var __POSTS = POSTS.slice();', ctx);
  const posts = vm.runInContext('__POSTS', ctx);
  posts.forEach(p => {
    if (typeof p.content === 'string') return;
    const f = path.join(ROOT, 'data', 'posts', p.id + '.md');
    if (fs.existsSync(f)) p.content = fs.readFileSync(f, 'utf8');
  });
  const sorted = posts.slice().sort((a, b) => (b.content || '').length - (a.content || '').length);
  return { posts, longest: sorted[0], second: sorted[1], shortPost: sorted[sorted.length - 1] };
}

async function newSession(browser, base, opts) {
  const o = opts || {};
  const context = await browser.newContext(Object.assign({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: o.serviceWorkers || 'allow'
  }, o.contextOptions || {}));
  if (o.blockThirdParty !== false) {
    await context.route(/giscus\.app/i, r => r.abort()).catch(() => {});
  }
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e && e.message ? e.message : e).slice(0, 200)));
  return { context, page, pageErrors, base };
}

async function gotoHome(s, wait) {
  await s.page.goto(s.base, { waitUntil: wait || 'load', timeout: 45000 });
}

async function waitWarmComplete(page, optionalPaths, timeoutMs) {
  const t0 = Date.now();
  const deadline = t0 + (timeoutMs || 8000);
  for (;;) {
    const info = await page.evaluate(async (opts) => {
      try {
        const names = await caches.keys();
        const rt = names.find(n => n.indexOf('blog-rt-') === 0);
        if (!rt) return { present: 0, total: opts.length, keys: [] };
        const keys = (await (await caches.open(rt)).keys()).map(r => '/' + new URL(r.url).pathname.replace(/^\/blog\//, ''));
        return { rt, present: opts.filter(u => keys.indexOf(u) !== -1).length, total: opts.length, keys };
      } catch (e) { return { error: e.message }; }
    }, optionalPaths);
    if (info && info.total && info.present >= info.total) return info;
    if (Date.now() > deadline) return info || { present: 0, total: optionalPaths.length };
    await sleep(80);
  }
}

async function waitRoute(page, fn, arg, timeout) {
  await page.waitForFunction(fn, arg, { timeout: timeout || 20000 });
}

function probePeak(recs, pathSet) {
  const events = [];
  recs.forEach(r => {
    const p = normPath(r.path);
    if (pathSet && !pathSet.has(p)) return;
    if (r.end == null) return;
    events.push({ t: r.start, d: 1 });
    events.push({ t: r.end, d: -1 });
  });
  events.sort((a, b) => a.t - b.t || a.d - b.d);
  let cur = 0, peak = 0;
  events.forEach(e => { cur += e.d; if (cur > peak) peak = cur; });
  return peak;
}

async function main() {
  const indexScripts = readIndexScripts();
  const sw = parseSw();
  const meta = loadMeta();
  const optionalPaths = sw.optional.map(u => '/' + u.replace(/^\.\//, ''));
  const optionalSet = new Set(optionalPaths);

  // ============ A. 静态依赖契约 ============
  check('A1 index.html 首屏脚本收敛为 early-loader + data/user-posts/knowledge/app 五项（M5B CSP 外置）',
    indexScripts.length === EAGER_SCRIPTS.length && EAGER_SCRIPTS.every(s => indexScripts.indexOf(s) !== -1),
    indexScripts.join(','));
  check('A2 非必要脚本（marked/purify/projects/related/post-slugs/search-discovery）已移出首屏',
    LAZY_SCRIPTS.every(s => indexScripts.indexOf(s) === -1), indexScripts.join(','));
  check('A3 sw.js CACHE_VERSION 已按契约递增（> 2026-12-16-1）',
    !!sw.cacheVersion && sw.cacheVersion > '2026-12-16-1', sw.cacheVersion);
  check('A4 sw.js 保留 REQUIRED/OPTIONAL_CORE/OPTIONAL 离线预缓存契约（未删减可选资源）',
    sw.required.length >= 8 && sw.core.indexOf('./js/projects.js') !== -1 &&
    sw.core.indexOf('./js/search-discovery.js') !== -1 &&
    sw.optional.indexOf('./js/related.js') === -1 && sw.optional.indexOf('./js/post-slugs.js') !== -1 &&
    sw.optional.indexOf('./js/courses.js') !== -1 && sw.optional.length >= 25,
    'required=' + sw.required.length + ' core=' + sw.core.length + ' optional=' + sw.optional.length);
  check('A5 sw.js 启用有界并发预热队列（2–4）与单飞/优先级/跳过已缓存',
    sw.warmConcurrency >= 2 && sw.warmConcurrency <= 4 &&
    /let _warmPromise = null/.test(sw.src) && /function fetchOptionalAsset/.test(sw.src) &&
    /matchAny\(url\)/.test(sw.src) && /WARM_PRIORITY/.test(sw.src), sw.warmConcurrency);
  const removedBytes = LAZY_SCRIPTS.reduce((s, f) => s + fs.statSync(path.join(ROOT, f)).size, 0);
  check('A6 移出首屏的非必要 JS 原始体积达到 20%–30% 目标量级（≥100KB）', removedBytes >= 100000, removedBytes);

  const { server, state } = createServer(ROOT, PREFIX);
  const staticPort = await listen(server, 0);
  const probe = createProbe({ targetPort: staticPort });
  const probePort = await listenProbe(probe.server, 0);
  const base = 'http://127.0.0.1:' + probePort + PREFIX + '/';
  const launchOpts = { headless: true };
  if (CHANNEL && CHANNEL !== 'chromium') launchOpts.channel = CHANNEL;
  let browser;
  try {
    browser = await chromium.launch(launchOpts);
  } catch (e) {
    console.error('无法启动 Chromium: ' + String(e.message).split('\n')[0]);
    server.close(); probe.server.close();
    process.exit(2);
  }

  // ============ B. 冷启动首屏资源集合与体积 ============
  let cold;
  try {
    cold = await newSession(browser, base);
    const mark = probe.mark();
    await gotoHome(cold);
    await waitRoute(cold.page, () => {
      const c = document.querySelectorAll('#app .article-card');
      return c.length >= 5 && document.querySelector('#app .article-card a, #app .article-card[data-href]');
    });
    const homeInfo = await cold.page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#app .article-card'));
      const links = document.querySelectorAll('#app .article-card a, #app .article-card[data-href]').length;
      const first = cards[0];
      const r = first ? first.getBoundingClientRect() : null;
      const res = performance.getEntriesByType('resource').map(e => ({
        url: e.name.indexOf(location.origin) === 0 ? e.name.slice(location.origin.length) : e.name,
        encoded: e.encodedBodySize || 0
      }));
      const js = res.filter(x => /\.js(\?|$)/.test(x.url.split('?')[0]));
      return {
        cards: cards.length, links,
        firstText: first ? first.textContent.trim().slice(0, 80) : '',
        firstVisible: !!r && r.width > 10 && r.height > 10,
        resources: res.map(x => normRes(x.url)),
        jsResources: js.map(x => normRes(x.url)),
        jsBytes: js.reduce((s, x) => s + x.encoded, 0),
        knowledgeAvailable: typeof Knowledge !== 'undefined',
        snapshotOk: typeof Knowledge !== 'undefined' && typeof Knowledge.snapshot === 'function'
      };
      function normRes(u) { return u.split('?')[0].replace(/^\/blog\//, '/'); }
    });
    check('B1 冷启动首页直接渲染正式文章卡片且可点击（未等待 SW）',
      homeInfo.cards >= 5 && homeInfo.links >= 5 && homeInfo.firstVisible && homeInfo.firstText.length > 4,
      homeInfo.cards + ' cards / ' + homeInfo.firstText);
    check('B2 冷启动首页未在页面侧请求任何非必要脚本（6 项均未出现）',
      LAZY_SCRIPTS.every(f => homeInfo.resources.indexOf('/' + f) === -1),
      homeInfo.resources.filter(x => /\.js$/.test(x)).join(','));
    check('B3 冷启动首页首屏 JS 请求为 early-loader + data/user-posts/knowledge/app 五项集合',
      ['/js/early-loader.js', '/js/data.js', '/js/user-posts.js', '/js/knowledge.js', '/js/app.js'].every(f => homeInfo.jsResources.indexOf(f) !== -1) &&
      homeInfo.jsResources.length === 5, homeInfo.jsResources.join(','));
    check('B4 冷启动首页首屏 JS 解码前体积 ≤ 640KB 预算',
      homeInfo.jsBytes > 0 && homeInfo.jsBytes <= 640000, homeInfo.jsBytes);
    check('B5 首页个人学习概览（Knowledge）仍首屏可用，未因按需化丢失',
      homeInfo.knowledgeAvailable && homeInfo.snapshotOk);
    check('B6 冷启动首页无未捕获脚本错误', cold.pageErrors.length === 0, cold.pageErrors.join(' | '));
  } catch (e) {
    check('B0 冷启动首页用例执行完成', false, e.message);
  } finally {
    if (cold) await cold.context.close();
  }

  // ============ C. 文章深链按需加载与 canonical ============
  let deep;
  try {
    deep = await newSession(browser, base);
    const mark = probe.mark();
    await deep.page.goto(base + '#/post/' + meta.longest.id, { waitUntil: 'load', timeout: 45000 });
    await waitRoute(deep.page, () => {
      const b = document.querySelector('#app .article-detail-body');
      return b && b.textContent.trim().length > 200;
    });
    await sleep(300);
    const info = await deep.page.evaluate(() => {
      const body = document.querySelector('#app .article-detail-body');
      const a = body ? body.querySelector('a') : null;
      const res = performance.getEntriesByType('resource').map(e => {
        let u = e.name.indexOf(location.origin) === 0 ? e.name.slice(location.origin.length) : e.name;
        return u.split('?')[0].replace(/^\/blog\//, '/');
      });
      const canonical = document.querySelector('link[rel="canonical"]');
      const slot = document.querySelector('[data-related]');
      return {
        chars: body ? body.textContent.length : 0,
        linkClickable: !!a && a.getBoundingClientRect().width > 8,
        resources: res,
        canonical: canonical ? canonical.getAttribute('href') : null,
        relatedLinks: slot ? slot.querySelectorAll('a').length : -1,
        relatedTextLen: slot ? slot.textContent.trim().length : -1
      };
    });
    const need = ['/vendor/marked.min.js', '/vendor/purify.min.js', '/js/post-slugs.js', '/js/content-links.js', '/js/related.js'];
    check('C1 首次直接打开文章深链正文完整渲染且链接可点击',
      info.chars > 200 && info.linkClickable, info.chars + ' chars');
    check('C2 文章深链按需加载 marked/purify/content-links/post-slugs/related',
      need.every(f => info.resources.indexOf(f) !== -1),
      info.resources.filter(x => /\.js$/.test(x)).join(','));
    check('C3 文章 canonical 在 post-slugs 按需加载后仍指向静态文章页',
      !!info.canonical && info.canonical.indexOf('/posts/') !== -1 && /\.html$/.test(info.canonical),
      info.canonical);
    check('C4 文章相关推荐模块异步就绪（related+projects 按需加载后填充且无脚本错误）',
      info.relatedLinks > 0 && deep.pageErrors.length === 0,
      'links=' + info.relatedLinks + ' text=' + info.relatedTextLen + ' err=' + deep.pageErrors.join('|'));
  } catch (e) {
    check('C0 文章深链用例执行完成', false, e.message);
  } finally {
    if (deep) await deep.context.close();
  }

  // ============ D. 项目/技术导航/图谱/实验室按需路由 ============
  let routes;
  try {
    routes = await newSession(browser, base);
    const p = routes.page;
    await gotoHome(routes);
    const homeRes = await p.evaluate(() => performance.getEntriesByType('resource').map(e => e.name.split('?')[0].replace(/^\/blog\//, '/')));
    check('D1 首页未提前加载技术导航/图谱/实验室/项目脚本',
      ['/js/tech-navigation.js', '/js/knowledge-graph.js', '/js/projects.js', '/js/robot-kinematics.js'].every(f => homeRes.indexOf('/blog' + f) === -1 && homeRes.indexOf(f) === -1),
      homeRes.filter(x => /tech|graph|project|robot|lab/i.test(x)).join(','));

    await p.evaluate(() => { location.hash = '#/projects'; });
    await waitRoute(p, () => document.querySelectorAll('#app .project-card').length >= 1);
    const projInfo = await p.evaluate(() => ({
      tags: Array.from(document.scripts).filter(s => /js\/projects\.js$/.test(s.src)).length,
      cards: document.querySelectorAll('#app .project-card').length
    }));
    check('D2 首次进入项目路由按需加载 projects.js 并渲染项目卡片',
      projInfo.tags === 1 && projInfo.cards >= 1 && p.url().indexOf('#/projects') !== -1,
      JSON.stringify(projInfo));

    // 脚本标签去重：再次进入项目路由不重复注入 script
    await p.evaluate(() => { location.hash = '#/'; });
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    await p.evaluate(() => { location.hash = '#/projects'; });
    await waitRoute(p, () => document.querySelectorAll('#app .project-card').length >= 1);
    const projTags = await p.evaluate(() => Array.from(document.scripts).filter(s => /js\/projects\.js$/.test(s.src)).length);
    check('D3 路由重复进入时复用已加载模块（projects.js script 标签仅 1 个、请求不重复注入）',
      projTags === 1, projTags);

    await p.evaluate(() => { location.hash = '#/tech'; });
    await waitRoute(p, () => {
      const el = document.querySelector('#app .tn-root, #app .tech-nav, #app [data-tn-series]');
      return el && el.textContent.trim().length > 50;
    });
    const techTags = await p.evaluate(() => Array.from(document.scripts).filter(s => /js\/tech-navigation\.js$/.test(s.src)).length);
    check('D4 首次进入技术导航按需加载 tech-navigation.js 并渲染', techTags === 1, 'tags=' + techTags);

    await p.evaluate(() => { location.hash = '#/graph'; });
    await waitRoute(p, () => document.querySelectorAll('#graphRoot .graph-node').length > 0);
    const graphInfo = await p.evaluate(() => ({
      nodes: document.querySelectorAll('#graphRoot .graph-node').length,
      tags: Array.from(document.scripts).filter(s => /js\/related\.js$/.test(s.src)).length
    }));
    check('D5 首次进入知识图谱按需加载 related 并渲染节点',
      graphInfo.nodes > 0 && graphInfo.tags === 1, JSON.stringify(graphInfo));

    await p.evaluate(() => { location.hash = '#/lab/robot-2r'; });
    await waitRoute(p, () => {
      const st = document.querySelector('#robotStage');
      return st && st.getBoundingClientRect().width > 50;
    });
    check('D6 首次进入实验室按需加载并渲染实验舞台', routes.pageErrors.length === 0, routes.pageErrors.join('|'));
  } catch (e) {
    check('D0 路由按需用例执行完成', false, e.message);
  } finally {
    if (routes) await routes.context.close();
  }

  // ============ E. 首次搜索按需加载、重复输入与历史 ============
  let search;
  try {
    search = await newSession(browser, base);
    const p = search.page;
    await gotoHome(search);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    const before = await p.evaluate(() => performance.getEntriesByType('resource').map(e => e.name.split('?')[0].replace(/^\/blog\//, '/')));
    check('E1 首页未预加载 search-discovery.js 搜索发现脚本',
      before.indexOf('/js/search-discovery.js') === -1);
    await p.evaluate(async () => {
      const input = document.getElementById('searchInput');
      input.focus();
      input.value = 'SLAM';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await waitRoute(p, () => {
      const c = document.querySelector('.search-results-count');
      return c && /找到\s*\d+\s*条/.test(c.textContent) && document.querySelectorAll('[data-search-result]').length > 0;
    });
    const s1 = await p.evaluate(() => ({
      countText: (document.querySelector('.search-results-count') || {}).textContent || '',
      results: document.querySelectorAll('[data-search-result]').length,
      discTags: Array.from(document.scripts).filter(s => /js\/search-discovery\.js$/.test(s.src)).length,
      res: performance.getEntriesByType('resource').some(e => /js\/search-discovery\.js/.test(e.name))
    }));
    check('E2 首次搜索按需加载 search-discovery 并返回结果（别名召回不丢）',
      s1.discTags === 1 && s1.res && s1.results > 0 && /找到\s*\d+\s*条/.test(s1.countText),
      s1.countText + ' results=' + s1.results);
    await p.evaluate(() => {
      const input = document.getElementById('searchInput');
      input.value = 'ROS2';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await waitRoute(p, () => {
      const c = document.querySelector('.search-results-count');
      return c && /找到\s*\d+\s*条/.test(c.textContent);
    });
    const s2 = await p.evaluate(() => ({
      countText: (document.querySelector('.search-results-count') || {}).textContent || '',
      discTags: Array.from(document.scripts).filter(s => /js\/search-discovery\.js$/.test(s.src)).length
    }));
    check('E3 连续搜索复用同一发现索引（script 标签不重复、结果继续可用）',
      s2.discTags === 1 && /找到\s*\d+\s*条/.test(s2.countText), s2.countText);
    const hist = await p.evaluate(() => {
      try {
        const keys = Object.keys(localStorage);
        return keys.length;
      } catch (e) { return -1; }
    });
    check('E4 首次搜索未破坏 localStorage 读写能力（无异常）', hist >= 0);
  } catch (e) {
    check('E0 首次搜索用例执行完成', false, e.message);
  } finally {
    if (search) await search.context.close();
  }

  // ============ F. 并发同 URL 复用 Promise / 失败有界重试 ============
  let conc;
  try {
    conc = await newSession(browser, base);
    const p = conc.page;
    await gotoHome(conc);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    const res = await p.evaluate(async () => {
      const results = await Promise.all([
        loadRelated(), loadRelated(), loadProjects(), loadProjects(),
        loadMarkdownLibs(), loadMarkdownLibs(), loadPostPages(), loadPostPages()
      ]);
      const srcs = Array.from(document.scripts).map(s => s.getAttribute('src') || s.src);
      const count = suffix => srcs.filter(u => u.indexOf(suffix) !== -1).length;
      return {
        results,
        related: count('js/related.js'), projects: count('js/projects.js'),
        marked: count('vendor/marked.min.js'), purify: count('vendor/purify.min.js'),
        postPages: count('js/post-slugs.js'),
        globals: [typeof Related !== 'undefined', typeof PROJECTS !== 'undefined',
          typeof marked !== 'undefined', typeof DOMPurify !== 'undefined', typeof POST_PAGES !== 'undefined']
      };
    });
    check('F1 并发调用同一资源加载器复用同一 Promise（每个脚本仅注入 1 次）',
      res.results.every(Boolean) && res.related === 1 && res.projects === 1 && res.marked === 1 &&
      res.purify === 1 && res.postPages === 1, JSON.stringify(res));
    check('F2 按需模块全局对象全部就绪', res.globals.every(Boolean), res.globals.join(','));
  } catch (e) {
    check('F0 并发加载用例执行完成', false, e.message);
  } finally {
    if (conc) await conc.context.close();
  }

  let failCtx;
  try {
    failCtx = await newSession(browser, base, { serviceWorkers: 'block' });
    const p = failCtx.page;
    state.faults['/js/projects.js'] = 500;
    await gotoHome(failCtx);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    const first = await p.evaluate(async () => {
      const ok = await loadProjects();
      return { ok, hasGlobal: typeof PROJECTS !== 'undefined', tags: Array.from(document.scripts).filter(s => /js\/projects\.js$/.test(s.src)).length };
    });
    delete state.faults['/js/projects.js'];
    const second = await p.evaluate(async () => {
      const ok = await loadProjects();
      return { ok, hasGlobal: typeof PROJECTS !== 'undefined', tags: Array.from(document.scripts).filter(s => /js\/projects\.js$/.test(s.src)).length };
    });
    check('F3 动态脚本加载失败时安全降级（不抛未捕获错误、Promise 已清理可重试）',
      first.ok === false && first.hasGlobal === false,
      JSON.stringify(first));
    check('F4 同一资源下一次调用实现有界重试并恢复成功（不重复成功加载）',
      second.ok === true && second.hasGlobal === true && second.tags === 2 && failCtx.pageErrors.length === 0,
      JSON.stringify(second) + ' err=' + failCtx.pageErrors.join('|'));
  } catch (e) {
    check('F5 失败重试用例执行完成', false, e.message);
    delete state.faults['/js/projects.js'];
  } finally {
    delete state.faults['/js/projects.js'];
    if (failCtx) await failCtx.context.close();
  }

  // ============ G. 快速路由切换与前进后退 ============
  let nav;
  try {
    nav = await newSession(browser, base);
    const p = nav.page;
    await gotoHome(nav);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    await p.evaluate((id) => { location.hash = '#/post/' + encodeURIComponent(id); }, meta.longest.id);
    await sleep(1);
    await p.evaluate(() => { location.hash = '#/projects'; });
    await waitRoute(p, () => document.querySelectorAll('#app .project-card').length >= 1);
    await sleep(250);
    const finalState = await p.evaluate(() => ({
      hash: location.hash,
      projects: document.querySelectorAll('#app .project-card').length,
      articleBody: !!document.querySelector('#app .article-detail-body')
    }));
    check('G1 快速切换路由时旧异步文章结果不覆盖新项目页面',
      finalState.hash === '#/projects' && finalState.projects >= 1 && finalState.articleBody === false,
      JSON.stringify(finalState));

    // 进入文章 B 后点击/脚本切换，再前进后退
    await p.evaluate((id) => { location.hash = '#/post/' + encodeURIComponent(id); }, meta.second.id);
    await waitRoute(p, () => {
      const b = document.querySelector('#app .article-detail-body');
      return b && b.textContent.trim().length > 200;
    });
    const bodyB = await p.evaluate(() => document.querySelector('#app .article-detail-body').textContent.slice(0, 80));
    await p.goBack({ waitUntil: 'load' }).catch(() => {});
    await sleep(200);
    const backOk = await p.evaluate(() => location.hash);
    await p.goForward({ waitUntil: 'load' }).catch(() => {});
    await waitRoute(p, () => {
      const b = document.querySelector('#app .article-detail-body');
      return b && b.textContent.trim().length > 200;
    });
    const bodyFwd = await p.evaluate(() => document.querySelector('#app .article-detail-body').textContent.slice(0, 80));
    check('G2 浏览器前进后退保持文章路由与正文稳定（不串页、不空白）',
      backOk === '#/projects' && bodyFwd === bodyB, 'back=' + backOk + ' same=' + (bodyFwd === bodyB));
    check('G3 路由切换期间无未捕获脚本错误', nav.pageErrors.length === 0, nav.pageErrors.join('|'));
  } catch (e) {
    check('G0 路由切换用例执行完成', false, e.message);
  } finally {
    if (nav) await nav.context.close();
  }

  // ============ H. SW 预热：并发上限、重复合并、失败补齐、离线与换代 ============
  let swSess;
  try {
    swSess = await newSession(browser, base);
    const p = swSess.page;
    const mark = probe.mark();
    await gotoHome(swSess);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    // 触发导航预热并等待全部可选资源落盘（同时验证 navigate 与 activate 合并为一次预热）
    await p.evaluate(() => { location.hash = '#/'; });
    const warm = await waitWarmComplete(p, optionalPaths, 12000);
    await sleep(250);
    const recs = probe.since(mark);
    const optRecs = recs.filter(r => optionalSet.has(normPath(r.path)));
    const peak = probePeak(recs, optionalSet);
    const counts = {};
    optRecs.forEach(r => { const k = normPath(r.path); counts[k] = (counts[k] || 0) + 1; });
    const dup = Object.keys(counts).filter(k => counts[k] > 1);
    check('H1 冷启动 SW 完成可选资源预热（30 项全部进入 CACHE_RT）',
      warm && warm.present >= warm.total && warm.total >= 25,
      (warm && warm.present) + '/' + (warm && warm.total));
    check('H2 后台预热并发峰值受有界队列限制（≤ WARM_CONCURRENCY）',
      peak >= 1 && peak <= sw.warmConcurrency, 'peak=' + peak + ' limit=' + sw.warmConcurrency);
    check('H3 预热请求无重复下载（每个可选资源仅 1 次真实 HTTP 请求）',
      dup.length === 0, dup.slice(0, 8).join(','));
    check('H4 预热期首页无脚本错误且前台已可用', swSess.pageErrors.length === 0,
      swSess.pageErrors.join('|'));

    // H4b：页面主动请求与后台预热同一可选资源时共享同一在途请求（真实 HTTP 仅 1 次）
    try {
      const sharedAsset = '/js/courses.js';
      const hitsBefore = state.hits[sharedAsset] || 0;
      await p.evaluate(async (u) => {
        const names = await caches.keys();
        const rt = names.find(n => n.indexOf('blog-rt-') === 0);
        if (rt) await (await caches.open(rt)).delete('/blog' + u);
      }, sharedAsset);
      state.delays[sharedAsset] = 600;
      await p.reload({ waitUntil: 'load', timeout: 30000 });
      await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
      const pageReq = p.evaluate(u => fetch('/blog' + u, { cache: 'no-store' }).then(r => r.status), sharedAsset);
      await waitWarmComplete(p, [sharedAsset], 6000);
      const st = await pageReq;
      await sleep(200);
      delete state.delays[sharedAsset];
      const hitsAfter = state.hits[sharedAsset] || 0;
      check('H4b 页面按需请求与后台预热同一可选资源共享在途请求（仅 1 次 HTTP）',
        st === 200 && hitsAfter - hitsBefore === 1,
        'status=' + st + ' hits=' + hitsBefore + '->' + hitsAfter);
    } catch (e) {
      delete state.delays['/js/courses.js'];
      check('H4b 页面与预热去重用例执行完成', false, e.message);
    }

    // 离线首页与已缓存可选数据（课程列表）
    await swSess.context.setOffline(true);
    await p.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1, null, 15000);
    const offlineCards = await p.evaluate(() => document.querySelectorAll('#app .article-card').length);
    await p.evaluate(() => { location.hash = '#/courses'; });
    await waitRoute(p, () => {
      const txt = (document.getElementById('app') || {}).textContent || '';
      return document.querySelector('#app .course-card, #app [data-course-id], #app .course-item') || txt.length > 100;
    }, null, 15000);
    const offlineRouteOk = await p.evaluate(() => {
      const app = document.getElementById('app');
      return !!app && app.textContent.trim().length > 50 && !/加载失败/.test(app.textContent.slice(0, 120));
    });
    check('H5 离线重载首页仍可渲染文章卡片（SW 离线壳与缓存保持）', offlineCards >= 1, offlineCards);
    check('H6 离线访问已预热课程数据可正常渲染', offlineRouteOk, p.url());
    await swSess.context.setOffline(false);
  } catch (e) {
    check('H0 SW 预热用例执行完成', false, e.message);
  } finally {
    if (swSess) await swSess.context.close();
  }

  // H7：某个可选资源首次预热失败后，下一次导航继续补齐（有界重试能力）
  let warmFail;
  try {
    const victim = optionalPaths[optionalPaths.length - 1] || Object.values(optionalPaths)[optionalPaths.length - 1];
    const victimRel = victim; // 例如 /js/xxx.js
    state.faults[victimRel] = 500;
    warmFail = await newSession(browser, base);
    const p = warmFail.page;
    await gotoHome(warmFail);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    // 等待预热批次完成（除失败项外的其余可选资源均已缓存）
    const deadline = Date.now() + 12000;
    let partial = null;
    for (;;) {
      partial = await waitWarmComplete(p, optionalPaths.filter(x => x !== victimRel), 500);
      if (partial && partial.present >= partial.total) break;
      if (Date.now() > deadline) break;
      await sleep(100);
    }
    const failedBefore = await p.evaluate(async (v) => {
      const rt = (await caches.keys()).find(n => n.indexOf('blog-rt-') === 0);
      if (!rt) return true;
      const c = await caches.open(rt);
      return !(await c.match(v));
    }, victimRel);
    const hitsBefore = state.hits[victimRel] || 0;
    delete state.faults[victimRel];
    // 下一次导航触发新一批预热（单飞 Promise 已释放），失败项被补齐
    await p.reload({ waitUntil: 'load', timeout: 30000 });
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    const all = await waitWarmComplete(p, optionalPaths, 12000);
    await sleep(200);
    const hitsAfter = state.hits[victimRel] || 0;
    check('H7 预热失败项不会缓存残缺响应且不影响其它资源预热',
      failedBefore === true && partial && partial.present >= partial.total,
      'before=' + failedBefore + ' present=' + (partial && partial.present) + '/' + (partial && partial.total));
    check('H8 预热失败后在下一次导航有界补齐（失败项重试并最终进入缓存）',
      all && all.present >= all.total && hitsAfter > hitsBefore,
      'present=' + (all && all.present) + '/' + (all && all.total) + ' hits=' + hitsBefore + '->' + hitsAfter);
    check('H9 预热失败与补齐过程无未捕获脚本错误', warmFail.pageErrors.length === 0, warmFail.pageErrors.join('|'));
  } catch (e) {
    check('H10 预热失败补齐用例执行完成', false, e.message);
  } finally {
    Object.keys(state.faults).forEach(k => delete state.faults[k]);
    if (warmFail) await warmFail.context.close();
  }

  // ============ I. 学习记录不丢失、SEO/内容规模、移动端 ============
  let mobile;
  try {
    mobile = await newSession(browser, base, { contextOptions: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } });
    const p = mobile.page;
    await gotoHome(mobile);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    const homeOverflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const marker = 'm4b1-keep-' + Date.now();
    await p.evaluate(async (id) => {
      localStorage.setItem('m4b1_marker', 'keep');
      try { await Knowledge.recordView('post', id, { title: id }); } catch (e) {}
      try { await Knowledge.saveProgress('post', id, 0.42); } catch (e) {}
      try { await Knowledge.setFlag('post', id, 'fav', true, { title: id }); } catch (e) {}
      try { await Knowledge.setFlag('post', id, 'later', true, { title: id }); } catch (e) {}
    }, meta.longest.id);
    await p.evaluate((id) => { location.hash = '#/post/' + encodeURIComponent(id); }, meta.longest.id);
    await waitRoute(p, () => {
      const b = document.querySelector('#app .article-detail-body');
      return b && b.textContent.trim().length > 200;
    });
    const persist = await p.evaluate(async (id) => {
      let snap = null;
      try { snap = await Knowledge.snapshot(); } catch (e) {}
      const entries = snap && snap.posts ? snap.posts : null;
      return {
        marker: localStorage.getItem('m4b1_marker'),
        hasSnapshot: !!snap,
        favOrLater: entries ? (!!(entries[id] && (entries[id].flags && (entries[id].flags.fav || entries[id].flags.later))) ||
          JSON.stringify(snap).indexOf(id) !== -1) : JSON.stringify(snap || '').indexOf(id) !== -1,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    }, meta.longest.id);
    check('I1 按需加载文章后收藏/待读/阅读进度/继续学习记录仍保留',
      persist.marker === 'keep' && persist.hasSnapshot && persist.favOrLater,
      JSON.stringify(persist));
    check('I2 390px 移动端首页无横向溢出、文章深链正文可见且无脚本错误',
      homeOverflow <= 1 && persist.marker === 'keep' && mobile.pageErrors.length === 0,
      'homeOverflow=' + homeOverflow + ' err=' + mobile.pageErrors.join('|'));
  } catch (e) {
    check('I0 移动端与学习记录用例执行完成', false, e.message);
  } finally {
    if (mobile) await mobile.context.close();
  }

  // I3. 首次安装与历史版本缓存换代（旧缓存不残留、新版本缓存落地）
  let upg;
  try {
    upg = await newSession(browser, base);
    const p = upg.page;
    await gotoHome(upg);
    await waitRoute(p, () => document.querySelectorAll('#app .article-card').length >= 1);
    await waitWarmComplete(p, optionalPaths, 12000);
    const installInfo = await p.evaluate(async (ver) => {
      const keys = await caches.keys();
      return { keys, hasCore: keys.indexOf('blog-' + ver) !== -1, hasRt: keys.indexOf('blog-rt-' + ver) !== -1 };
    }, sw.cacheVersion);
    check('I3 首次安装生成当前版本 core/rt 缓存', installInfo.hasCore && installInfo.hasRt, installInfo.keys.join(','));
    await p.evaluate(async () => {
      const old = await caches.open('blog-core-2026-12-15-3');
      await old.put('/blog/stale-m4b1.txt', new Response('stale'));
    });
    state.swBump = true;
    await p.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    });
    let upgraded = null;
    const deadline = Date.now() + 6000;
    for (;;) {
      upgraded = await p.evaluate(async (ver) => {
        const keys = await caches.keys();
        return { keys, oldGone: keys.indexOf('blog-core-2026-12-15-3') === -1, newT2: keys.some(k => k.indexOf(ver + '-t2') !== -1) };
      }, sw.cacheVersion);
      if (upgraded.oldGone && upgraded.newT2) break;
      if (Date.now() > deadline) break;
      await sleep(120);
    }
    state.swBump = false;
    check('I4 历史版本 SW 升级后旧缓存被清理且新版本缓存已建立',
      upgraded.oldGone && upgraded.newT2, upgraded.keys.join(','));
  } catch (e) {
    state.swBump = false;
    check('I5 SW 升级用例执行完成', false, e.message);
  } finally {
    state.swBump = false;
    if (upg) await upg.context.close();
  }

  // J. 内容规模与静态 SEO 不退化
  try {
    const postIds = meta.posts.map(x => x.id);
    const htmlPosts = fs.readdirSync(path.join(ROOT, 'posts')).filter(f => f.endsWith('.html'));
    const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    const sitemapLocs = (sitemap.match(/<loc>/g) || []).length;
    const feed = fs.readFileSync(path.join(ROOT, 'feed.xml'), 'utf8');
    const sampleHtml = fs.readFileSync(path.join(ROOT, 'posts', htmlPosts[0]), 'utf8');
    check('J1 内容规模保持（文章/静态页/sitemap 基数不减少）',
      htmlPosts.length >= 90 && sitemapLocs >= 107 && postIds.length >= 90,
      'html=' + htmlPosts.length + ' sitemap=' + sitemapLocs + ' posts=' + postIds.length);
    check('J2 静态文章页 canonical、description、RSS 不退化',
      /<link[^>]+rel=["']canonical["']/i.test(sampleHtml) &&
      /<meta[^>]+name=["']description["']/i.test(sampleHtml) && /<item>/.test(feed));
  } catch (e) {
    check('J0 静态 SEO 用例执行完成', false, e.message);
  }

  await browser.close();
  server.close(); probe.server.close();
  console.log('共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (fail) { console.log('失败项: ' + failures.join(' | ')); process.exit(1); }
}

main().catch(err => {
  console.error(err && err.stack || err);
  process.exit(2);
});
