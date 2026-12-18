#!/usr/bin/env node
'use strict';
// M5A-1/M5A-2/M5A-3/M5A-4 修复前真实浏览器复现（基线 bf132ba）
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { createSwitchServer, listen } = require('../../../tests/browser/helpers/switch-server');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const PREFIX = '/blog';
const OUT = path.resolve(__dirname, 'before-fix-repro.json');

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
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitController(page, timeout = 20000) {
  return page.evaluate(async (ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (navigator.serviceWorker.controller) return true;
      await new Promise(r => setTimeout(r, 50));
    }
    return false;
  }, timeout);
}
async function cacheNames(page) {
  return page.evaluate(() => caches.keys());
}
async function waitCacheGone(page, needle, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const names = await cacheNames(page);
    if (!names.some(n => n.indexOf(needle) !== -1)) return { ok: true, names };
    await sleep(100);
  }
  return { ok: false, names: await cacheNames(page) };
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm5a-repro-'));
  const v1 = path.join(tmp, 'v1'), v2 = path.join(tmp, 'v2');
  copySite(v1); copySite(v2);
  const V1_VER = '2026-12-17-9-repro', V2_VER = '2026-12-18-2-repro';
  const replaceSw = (dir, ver) => {
    const p = path.join(dir, 'sw.js');
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/const CACHE_VERSION = '[^']+';/, "const CACHE_VERSION = '" + ver + "';"));
  };
  replaceSw(v1, V1_VER); replaceSw(v2, V2_VER);
  for (const [dir, mark] of [[v1, 'v1-repro'], [v2, 'v2-repro']]) {
    const ip = path.join(dir, 'index.html');
    let html = fs.readFileSync(ip, 'utf8');
    html = html.replace('<script defer src="js/data.js"></script>', "<script>window.__PAGE_BUILD__='" + mark + "';</script>\n  <script defer src=\"js/data.js\"></script>");
    fs.writeFileSync(ip, html);
  }
  fs.appendFileSync(path.join(v2, 'js', 'tech-navigation.js'), "\nwindow.__LAZY_BUILD__='v2-repro';\n");
  fs.appendFileSync(path.join(v2, 'js', 'courses.js'), "\nwindow.__LAZY_BUILD__='v2-repro';\n");

  const { server, state } = createSwitchServer({ roots: [v1, v2], prefix: PREFIX });
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port;
  const channel = process.env.PW_CHANNEL || 'chrome';
  const browser = await chromium.launch({ headless: true, channel: channel === 'chromium' ? undefined : channel });
  const result = { capturedAt: new Date().toISOString(), baselineSha: 'bf132bad4b900863a89d6a75788e8f5fa8d61dd8', swDualVersion: {}, routeDecode: {}, externalLink: {}, offlineHome: {} };
  try {
    // -------- SW 双版本 + 延迟模块
    {
      state.active = 0; state.faults = {}; state.override = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e.message || e)));
      await page.goto(base + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const controlled = await waitController(page);
      await sleep(1200);
      const cachesBefore = await cacheNames(page);
      const pageBuildBefore = await page.evaluate(() => window.__PAGE_BUILD__ || null);
      state.active = 1;
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r && r.update && r.update()));
      await waitCacheGone(page, V1_VER, 8000);
      const cachesAfter = await cacheNames(page);
      const reg = await page.evaluate(async () => {
        const r = await navigator.serviceWorker.getRegistration();
        return r ? { active: !!r.active, waiting: !!r.waiting, installing: !!r.installing, controller: !!navigator.serviceWorker.controller } : null;
      });
      // V1 页面保持不刷新，首次打开延迟加载的 /tech 与 /courses
      await page.evaluate(() => { location.hash = '#/tech'; });
      await page.waitForFunction(() => typeof TechNavigation !== 'undefined', null, { timeout: 15000 }).catch(() => {});
      const techState = await page.evaluate(() => ({
        page: window.__PAGE_BUILD__ || null,
        lazy: window.__LAZY_BUILD__ || null,
        techLoaded: typeof TechNavigation !== 'undefined',
        hasBanner: !!document.getElementById('appUpdateBanner')
      }));
      await page.evaluate(() => { location.hash = '#/courses'; });
      await page.waitForFunction(() => document.querySelector('#app .page-title') || document.querySelector('#app .empty-state'), null, { timeout: 15000 }).catch(() => {});
      const coursesState = await page.evaluate(() => ({
        page: window.__PAGE_BUILD__ || null,
        lazy: window.__LAZY_BUILD__ || null,
        coursesLoaded: typeof COURSES !== 'undefined',
        hasBanner: !!document.getElementById('appUpdateBanner')
      }));
      result.swDualVersion = {
        controlled, pageBuildBefore, cachesBefore, cachesAfter,
        v1CacheCleaned: !cachesAfter.some(n => n.indexOf(V1_VER) !== -1),
        v2CachePresent: cachesAfter.some(n => n.indexOf(V2_VER) !== -1),
        registrationAfterUpdate: reg, techState, coursesState,
        mixedVersionObserved: techState.page === 'v1-repro' && techState.lazy === 'v2-repro',
        errors
      };
      await page.screenshot({ path: path.join(__dirname, 'before-fix-sw-mixed.png'), fullPage: false }).catch(() => {});
      await ctx.close();
    }

    // -------- 非法课程路由编码
    {
      state.active = 1; state.faults = {}; state.override = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(String(e.message || e)));
      await page.goto(base + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      await sleep(700);
      await page.evaluate(() => { location.hash = '#/courses'; });
      await page.waitForFunction(() => typeof COURSES !== 'undefined', null, { timeout: 15000 }).catch(() => {});
      await sleep(300);
      await page.evaluate(() => { location.hash = '#/course/%E0%A4%A'; });
      await sleep(700);
      const state2 = await page.evaluate(() => ({
        hash: location.hash,
        appText: (document.getElementById('app').innerText || '').slice(0, 200),
        errorPage: /页面渲染出错|页面不存在|课程不存在|未找到/.test(document.getElementById('app').innerText || '')
      }));
      result.routeDecode = { pageErrors, state: state2 };
      await ctx.close();
    }

    // -------- 论文外链协议
    {
      state.active = 1; state.faults = {};
      const papersPath = path.join(v2, 'js', 'papers.js');
      const papersSrc = fs.readFileSync(papersPath, 'utf8');
      fs.writeFileSync(papersPath, papersSrc.replace(/"url": "[^"]*"/g, '"url": "javascript:window.__pwned=1"'), 'utf8');
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      await page.goto(base + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      await page.evaluate(() => { location.hash = '#/papers'; });
      await page.waitForFunction(() => document.querySelector('.paper-card'), null, { timeout: 15000 }).catch(() => {});
      const link = await page.evaluate(() => {
        const card = document.querySelector('.paper-card');
        if (card && card.getAttribute && card.getAttribute('aria-expanded') !== 'true') {
          if (typeof togglePaperCard === 'function') togglePaperCard(card);
        }
        const a = document.querySelector('.paper-pdf-link');
        return a ? { tag: a.tagName, href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') } : null;
      });
      result.externalLink = { link, unsafeAnchorRendered: !!link && /^javascript:/i.test(link.href || '') };
      await ctx.close();
      state.override = {};
    }

    // -------- 离线嵌套路径返回首页链接
    {
      state.active = 1; state.faults = {}; state.override = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      await page.goto(base + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const controlled = await waitController(page);
      await sleep(800);
      await ctx.setOffline(true);
      let navOk = true;
      try {
        await page.goto(base + PREFIX + '/posts/offline-deep-link.html', { waitUntil: 'load', timeout: 15000 });
      } catch (e) { navOk = false; }
      const off = await page.evaluate(() => {
        const a = document.querySelector('a');
        return {
          bodyOffline: document.body ? document.body.getAttribute('data-offline') : null,
          text: document.body ? (document.body.innerText || '').slice(0, 160) : '',
          anchorHref: a ? a.getAttribute('href') : null,
          resolvedHref: a ? a.href : null
        };
      });
      result.offlineHome = { controlled, navOk, ...off, wrongDirectory: /\/posts\/?$/.test(new URL(off.resolvedHref || 'about:blank', base).pathname) };
      await ctx.setOffline(false);
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(result, null, 2));
})().catch(e => { console.error('REPRO ERROR:', e); process.exit(1); });


