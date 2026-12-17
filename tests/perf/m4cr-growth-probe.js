#!/usr/bin/env node
'use strict';
/**
 * M4C-R：单规模（隔离根或正式根）首屏资源/搜索/静态直达/SW 离线运行时探针。
 *
 * 只读访问 --root 指向的站点根，不修改任何业务或内容文件；输出一份机器可读 JSON。
 * 用于 scripts/content_growth_drill.py 对 A/B/C/D/E 五种内容规模复用同一口径测量。
 *
 * 用法：node tests/perf/m4cr-growth-probe.js --root <repo-or-isolated> --out <json> [--scenario A]
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createServer, listen } = require('../browser/helpers/server');

const PREFIX = '/blog';

function parseArgs(argv) {
  const a = { root: path.resolve(__dirname, '..', '..'), out: null, scenario: '', channel: process.env.PW_CHANNEL || 'chrome' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--root') a.root = path.resolve(argv[++i]);
    else if (k === '--out') a.out = path.resolve(argv[++i]);
    else if (k === '--scenario') a.scenario = argv[++i];
    else if (k === '--channel') a.channel = argv[++i];
    else throw new Error('未知参数: ' + k);
  }
  return a;
}

function readPosts(root) {
  const src = fs.readFileSync(path.join(root, 'js', 'data.js'), 'utf8');
  return new Function(src + '\nreturn POSTS;')();
}

function parseSw(root) {
  const src = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const read = name => {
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
    required: read('REQUIRED_ASSETS'),
    optionalCore: read('OPTIONAL_CORE'),
    optional: read('OPTIONAL_ASSETS')
  };
}

function sumEntries(entries) {
  const byteOf = e => e.encodedBodySize || e.decodedBodySize || e.transferSize || 0;
  const local = entries.filter(e => e.name.startsWith(PREFIX + '/'));
  const js = local.filter(e => /\.js(\?|$)/.test(e.name.split('?')[0]));
  const css = local.filter(e => /\.css(\?|$)/.test(e.name.split('?')[0]));
  const data = local.filter(e => /\.(json|md)(\?|$)/.test(e.name.split('?')[0]));
  const other = local.filter(e => !js.includes(e) && !css.includes(e) && !data.includes(e));
  const sum = arr => arr.reduce((n, e) => n + byteOf(e), 0);
  return {
    resourceRequestCount: local.length,
    totalRequestCount: local.length + 1,
    jsRequestCount: js.length,
    jsBytes: sum(js),
    cssRequestCount: css.length,
    cssBytes: sum(css),
    dataRequestCount: data.length,
    dataBytes: sum(data),
    otherRequestCount: other.length,
    otherBytes: sum(other),
    totalResourceBytes: sum(local),
    jsPaths: js.map(e => e.name),
    entries: local
  };
}

async function snapshotResources(page) {
  const data = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const entries = performance.getEntriesByType('resource').map(e => ({
      name: e.name.indexOf(location.origin) === 0 ? e.name.slice(location.origin.length) : e.name,
      initiatorType: e.initiatorType,
      encodedBodySize: e.encodedBodySize || 0,
      decodedBodySize: e.decodedBodySize || 0,
      transferSize: e.transferSize || 0
    }));
    return {
      nav: { encodedBodySize: nav.encodedBodySize || 0, decodedBodySize: nav.decodedBodySize || 0 },
      entries
    };
  });
  const s = sumEntries(data.entries);
  return {
    htmlBytes: data.nav.decodedBodySize || data.nav.encodedBodySize || 0,
    ...s
  };
}

async function blockExternal(context) {
  await context.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1') || u.startsWith('http://localhost') || u.startsWith('data:') || u.startsWith('blob:')) {
      return route.continue();
    }
    return route.abort();
  });
}

async function waitCards(page, n, timeout) {
  await page.waitForFunction((min) => document.querySelectorAll('#app .article-card').length >= min, n || 5, { timeout: timeout || 30000 });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const posts = readPosts(args.root);
  const sw = parseSw(args.root);
  const firstPost = posts[0];
  const { server, state } = createServer(args.root, PREFIX);
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port + PREFIX + '/';
  const browser = await chromium.launch({ headless: true, channel: args.channel });
  const pageErrors = [];
  const result = {
    scenario: args.scenario || '',
    root: args.root,
    generatedAt: new Date().toISOString(),
    sw: { cacheVersion: sw.cacheVersion, listCounts: { required: sw.required.length, optionalCore: sw.optionalCore.length, optional: sw.optional.length } },
    runtime: {}
  };

  try {
    // ---------------- 无 SW 干扰：冷/热首页、搜索冷热、静态直达、编辑器按需 ----------------
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
    await blockExternal(ctx);
    const page = await ctx.newPage();
    page.on('pageerror', e => pageErrors.push('cold: ' + (e && e.message || String(e))));

    let t0 = Date.now();
    await page.goto(base, { waitUntil: 'load', timeout: 60000 });
    await waitCards(page, 5, 30000);
    const coldHomeMs = Date.now() - t0;
    const homeRes = await snapshotResources(page);
    const homeCards = await page.evaluate(() => document.querySelectorAll('#app .article-card').length);
    // 首页不得请求编辑器按需模块
    const homeEditorRequested = homeRes.jsPaths.some(p => /\/js\/editor\.js(\?|$)/.test(p)) || !!state.hits['/js/editor.js'];

    t0 = Date.now();
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await waitCards(page, 5, 30000);
    const warmHomeMs = Date.now() - t0;

    // 搜索首次（冷）与重复查询（热缓存）
    const beforeSearch = await snapshotResources(page);
    t0 = Date.now();
    await page.fill('#searchInput', 'SLAM');
    await page.waitForFunction(() => {
      const r = document.querySelector('[data-search-root]');
      if (!r || r.getAttribute('data-query') !== encodeURIComponent('SLAM')) return false;
      const txt = r.textContent || '';
      if (/正在加载其余搜索数据源/.test(txt)) return false;
      return r.querySelectorAll('[data-search-result]').length > 0;
    }, null, { timeout: 30000 });
    const searchColdMs = Date.now() - t0;
    const afterColdSearch = await snapshotResources(page);
    const coldSearchDelta = afterColdSearch.totalResourceBytes - beforeSearch.totalResourceBytes;
    const coldSearchReqDelta = afterColdSearch.resourceRequestCount - beforeSearch.resourceRequestCount;

    t0 = Date.now();
    await page.fill('#searchInput', 'PID');
    await page.waitForFunction(() => {
      const r = document.querySelector('[data-search-root]');
      if (!r || r.getAttribute('data-query') !== encodeURIComponent('PID')) return false;
      const txt = r.textContent || '';
      return !/正在加载其余搜索数据源/.test(txt);
    }, null, { timeout: 15000 });
    const searchWarmMs = Date.now() - t0;
    const afterWarmSearch = await snapshotResources(page);
    const warmSearchDelta = afterWarmSearch.totalResourceBytes - afterColdSearch.totalResourceBytes;
    const warmSearchReqDelta = afterWarmSearch.resourceRequestCount - afterColdSearch.resourceRequestCount;
    const searchColdResults = await page.evaluate(() => document.querySelectorAll('[data-search-result]').length);

    // 静态文章直达（独立页面，冷启动）
    const postPage = await ctx.newPage();
    postPage.on('pageerror', e => pageErrors.push('post: ' + (e && e.message || String(e))));
    t0 = Date.now();
    await postPage.goto(base + '#/post/' + encodeURIComponent(firstPost.id), { waitUntil: 'load', timeout: 60000 });
    await postPage.waitForSelector('#app .article-detail-body', { timeout: 30000 });
    const postDirectMs = Date.now() - t0;
    const postRes = await snapshotResources(postPage);
    const postDirectChars = await postPage.evaluate(() => {
      const b = document.querySelector('#app .article-detail-body');
      return b ? (b.textContent || '').trim().length : 0;
    });
    await postPage.close();

    // 编辑器路由按需加载（离开首页后首次进入）
    const editorPage = await ctx.newPage();
    editorPage.on('pageerror', e => pageErrors.push('editor: ' + (e && e.message || String(e))));
    t0 = Date.now();
    await editorPage.goto(base + '#/editor', { waitUntil: 'load', timeout: 60000 });
    await editorPage.waitForSelector('#editorContent', { timeout: 30000 });
    const editorRouteMs = Date.now() - t0;
    const editorRes = await snapshotResources(editorPage);
    const editorLazyRequested = editorRes.jsPaths.some(p => /\/js\/editor\.js(\?|$)/.test(p));
    const editorReady = await editorPage.evaluate(() => typeof renderEditor === 'function' && typeof DraftHistory !== 'undefined');
    await editorPage.close();

    // 前进/后退（首页 -> 文章 -> 后退 -> 前进）
    await page.goto(base, { waitUntil: 'load', timeout: 60000 });
    await waitCards(page, 5, 30000);
    await page.evaluate((id) => { location.hash = '#/post/' + encodeURIComponent(id); }, firstPost.id);
    await page.waitForSelector('#app .article-detail-body', { timeout: 30000 });
    await page.goBack();
    await waitCards(page, 5, 30000);
    await page.goForward();
    await page.waitForSelector('#app .article-detail-body', { timeout: 30000 });
    const backForwardOk = true;

    result.runtime = {
      coldHomeMs,
      warmHomeMs,
      homeCards,
      firstScreen: homeRes,
      homeEditorRequested,
      search: {
        coldMs: searchColdMs,
        warmMs: searchWarmMs,
        coldBytes: coldSearchDelta,
        coldRequests: coldSearchReqDelta,
        warmBytes: warmSearchDelta,
        warmRequests: warmSearchReqDelta,
        coldDomResults: searchColdResults
      },
      postDirect: {
        ok: postDirectChars > 0,
        ms: postDirectMs,
        chars: postDirectChars,
        firstScreenJsBytes: postRes.jsBytes,
        firstScreenTotalResourceBytes: postRes.totalResourceBytes,
        dataBytes: postRes.dataBytes,
        dataRequests: postRes.dataRequestCount
      },
      editorRoute: { ok: editorReady, ms: editorRouteMs, lazyRequested: editorLazyRequested },
      backForwardOk
    };
    await ctx.close();

    // ---------------- 允许 SW：缓存体量 + 离线首页 ----------------
    const swCtx = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 1280, height: 900 } });
    await blockExternal(swCtx);
    const sp = await swCtx.newPage();
    sp.on('pageerror', e => pageErrors.push('sw: ' + (e && e.message || String(e))));
    await sp.goto(base, { waitUntil: 'load', timeout: 60000 });
    await waitCards(sp, 5, 30000);
    await sp.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    // 与 M4B-1 一致：触发一次同路由导航以启动可选资源预热
    await sp.evaluate(() => { location.hash = '#/'; });
    const expectedCacheEntries = sw.required.length + sw.optionalCore.length + sw.optional.length;
    let cacheReady = false;
    try {
      const deadline = Date.now() + 25000;
      while (Date.now() < deadline) {
        const n = await sp.evaluate(async () => {
          const names = await caches.keys();
          let count = 0;
          for (const name of names) {
            const c = await caches.open(name);
            count += (await c.keys()).length;
          }
          return count;
        });
        if (n >= expectedCacheEntries - 1) { cacheReady = true; break; }
        await sp.waitForTimeout(200);
      }
    } catch (e) {
      cacheReady = false;
    }
    const cacheInfo = await sp.evaluate(async () => {
      const names = await caches.keys();
      let entries = 0;
      let bytes = 0;
      const list = [];
      for (const name of names) {
        const c = await caches.open(name);
        const keys = await c.keys();
        let cb = 0;
        for (const req of keys) {
          const res = await c.match(req);
          if (res) {
            try {
              const buf = await res.clone().arrayBuffer();
              cb += buf.byteLength;
            } catch (e) { /* ignore */ }
          }
        }
        entries += keys.length;
        bytes += cb;
        list.push({ name, entries: keys.length, bytes: cb });
      }
      return { names, entries, bytes, list };
    });
    let offlineHomeOk = false;
    let offlineCards = 0;
    try {
      await swCtx.setOffline(true);
      await sp.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
      await waitCards(sp, 5, 15000);
      offlineCards = await sp.evaluate(() => document.querySelectorAll('#app .article-card').length);
      offlineHomeOk = offlineCards >= 5;
    } catch (e) {
      offlineHomeOk = false;
    } finally {
      await swCtx.setOffline(false);
    }
    result.runtime.swCache = {
      cacheReady,
      expectedEntries: expectedCacheEntries,
      ...cacheInfo,
      offlineHomeOk,
      offlineCards
    };
    await swCtx.close();

    result.runtime.pageErrors = pageErrors;
    result.ok = pageErrors.length === 0 && result.runtime.postDirect.ok && offlineHomeOk &&
      result.runtime.editorRoute.ok && result.runtime.editorRoute.lazyRequested && !homeEditorRequested;
  } finally {
    await browser.close();
    server.close();
  }

  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(result, null, 2) + '\n');
  }
  console.log(JSON.stringify({
    scenario: result.scenario,
    ok: result.ok,
    firstScreenJsBytes: result.runtime.firstScreen && result.runtime.firstScreen.jsBytes,
    firstScreenTotalResourceBytes: result.runtime.firstScreen && result.runtime.firstScreen.totalResourceBytes,
    coldHomeMs: result.runtime.coldHomeMs,
    searchColdMs: result.runtime.search && result.runtime.search.coldMs,
    swEntries: result.runtime.swCache && result.runtime.swCache.entries,
    offlineHomeOk: result.runtime.swCache && result.runtime.swCache.offlineHomeOk
  }));
  return result.ok ? 0 : 1;
}

main().then(code => process.exit(code)).catch(err => {
  console.error(err && err.stack || err);
  process.exit(2);
});