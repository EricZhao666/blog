#!/usr/bin/env node
'use strict';
// M5B：CSP Report-Only 真实浏览器基线采集。
// 用可控响应头服务器下发与正式 meta CSP 相同的策略（Report-Only），遍历 13 个生产场景，
// 同时收集页面 securitypolicyviolation 事件与服务器 report-uri 上报。
// 用法：node scripts/csp_report_only_audit.js --out docs/maintenance/m5b-security/csp-report-only-baseline.json
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createCspServer, listen } = require('../tests/browser/helpers/csp-server');

const ROOT = path.resolve(__dirname, '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const EXECUTABLE = process.env.PW_EXECUTABLE || '';
const launchOpts = { headless: true };
if (EXECUTABLE) launchOpts.executablePath = EXECUTABLE;
else if (CHANNEL !== 'chromium') launchOpts.channel = CHANNEL;

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const OUT = path.resolve(arg('--out', path.join(ROOT, 'docs/maintenance/m5b-security/csp-report-only-baseline.json')));
const LOG = OUT.replace(/\.json$/, '.log');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function productionPolicy() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const m = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i.exec(html);
  if (!m) throw new Error('index.html 中未找到正式 CSP meta');
  return m[1];
}

function firstPostSlug() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/static-post-pages.json'), 'utf8'));
  const pages = manifest.posts || manifest.pages || manifest.entries || manifest.items || [];
  if (!pages.length) throw new Error('static-post-pages.json 为空');
  const first = pages[0];
  return first.slug || first.id || String(first.path || '').replace(/^posts\//, '').replace(/\.html$/, '');
}
function firstNoteSlug() {
  const files = fs.readdirSync(path.join(ROOT, 'notes')).filter(f => f.endsWith('.html') && f !== 'index.html').sort();
  if (!files.length) throw new Error('notes 目录为空');
  return files[0].replace(/\.html$/, '');
}

const INIT_SCRIPT = `(() => {
  try {
    const key = '__m5b_csp_violations__';
    document.addEventListener('securitypolicyviolation', function (e) {
      let arr = [];
      try { arr = JSON.parse(sessionStorage.getItem(key) || '[]'); } catch (err) {}
      arr.push({
        violatedDirective: e.violatedDirective,
        effectiveDirective: e.effectiveDirective,
        blockedURI: e.blockedURI,
        documentURI: e.documentURI,
        sourceFile: e.sourceFile || '',
        lineNumber: e.lineNumber || 0,
        columnNumber: e.columnNumber || 0,
        sample: e.sample || '',
        disposition: e.disposition || ''
      });
      try { sessionStorage.setItem(key, JSON.stringify(arr)); } catch (err) {}
    });
  } catch (err) {}
})();`;

async function readViolations(page) {
  try {
    return await page.evaluate(() => {
      try { return JSON.parse(sessionStorage.getItem('__m5b_csp_violations__') || '[]'); }
      catch (e) { return []; }
    });
  } catch (e) { return []; }
}

function makeGiscusRoute(port) {
  return async route => {
    const url = route.request().url();
    const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
    if (/\/client\.js(\?|$)/.test(url)) {
      return route.fulfill({
        status: 200,
        headers: Object.assign({ 'Content-Type': 'text/javascript; charset=utf-8' }, headers),
        body: `(function(){
          var container = document.currentScript && document.currentScript.parentElement;
          if (!container) return;
          var link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = 'https://giscus.app/default.css';
          document.head.appendChild(link);
          var frame = document.createElement('iframe');
          frame.className = 'giscus-frame';
          frame.src = 'https://giscus.app/widget?term=' + encodeURIComponent((document.currentScript && document.currentScript.getAttribute('data-term')) || 'x');
          frame.title = 'Giscus Mock Comments';
          frame.width = '100%';
          frame.height = '160';
          container.appendChild(frame);
          window.__GISCUS_MOCK_LOADED__ = true;
        })();`
      });
    }
    if (/\/default\.css(\?|$)/.test(url)) {
      return route.fulfill({ status: 200, headers: Object.assign({ 'Content-Type': 'text/css; charset=utf-8' }, headers), body: '.giscus-frame{border:0}' });
    }
    return route.fulfill({ status: 200, headers: Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, headers), body: '<!DOCTYPE html><html><body>Giscus Mock Widget</body></html>' });
  };
}

(async () => {
  const policy = productionPolicy();
  const postSlug = firstPostSlug();
  const noteSlug = firstNoteSlug();
  const pair = createCspServer({ root: ROOT, prefix: PREFIX, policy, reportOnly: true, stripMetaCsp: true });
  const server = pair.server;
  const state = pair.state;
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port + PREFIX;
  const originsSeen = new Set();

  const browser = await chromium.launch(launchOpts);
  const browserVersion = browser.version();
  const scenarios = [];

  async function newContext(opts) {
    const ctx = await browser.newContext(Object.assign({ serviceWorkers: 'allow' }, opts || {}));
    await ctx.addInitScript(INIT_SCRIPT);
    await ctx.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith('http://127.0.0.1:' + port + '/')) return route.continue();
      if (/^https?:\/\//.test(url)) {
        const host = new URL(url).host;
        originsSeen.add(host);
        if (host === 'giscus.app') return makeGiscusRoute(port)(route);
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    return ctx;
  }

  async function runScenario(name, fn) {
    const reportStart = state.reports.length;
    const scenario = { name, pageViolations: [], serverReports: [], errors: [], notes: {} };
    const ctx = await newContext();
    const pages = [];
    const newPage = async () => {
      const page = await ctx.newPage();
      page.on('pageerror', e => scenario.errors.push('pageerror: ' + String(e && e.message || e)));
      pages.push(page);
      return page;
    };
    try {
      await fn({ ctx, newPage, scenario });
      await sleep(450);
      for (const page of pages) {
        const vs = await readViolations(page);
        scenario.pageViolations.push(...vs);
      }
    } catch (e) {
      scenario.errors.push('scenario: ' + String(e && e.stack || e));
    }
    scenario.serverReports = state.reports.slice(reportStart).map(r => {
      const body = r['csp-report'] || r;
      return {
        documentURI: body['document-uri'] || '',
        violatedDirective: body['violated-directive'] || '',
        effectiveDirective: body['effective-directive'] || '',
        blockedURI: body['blocked-uri'] || '',
        sourceFile: body['source-file'] || '',
        lineNumber: body['line-number'] || 0
      };
    });
    await ctx.close().catch(() => {});
    scenarios.push(scenario);
    console.log((scenario.pageViolations.length || scenario.serverReports.length || scenario.errors.length ? 'WARN ' : 'PASS ') + name +
      ' pageViolations=' + scenario.pageViolations.length + ' serverReports=' + scenario.serverReports.length +
      ' errors=' + scenario.errors.length);
  }

  try {
    await runScenario('home-search-deeplink', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#app .article-card', { timeout: 20000 });
      await page.fill('#searchInput', '机器人');
      await page.press('#searchInput', 'Enter');
      await sleep(700);
      scenario.notes.searchValue = await page.inputValue('#searchInput');
      scenario.notes.resultCount = await page.locator('#searchDropdown [data-href], #searchDropdown .search-result-item, #searchDropdown li').count().catch(() => 0);
      await page.evaluate(id => { location.hash = '#/post/' + id; }, postSlug);
      await sleep(900);
      scenario.notes.postTitle = (await page.locator('#app h1').first().textContent().catch(() => '')) || '';
    });

    await runScenario('spa-routes', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#app .article-card', { timeout: 20000 });
      const routes = ['/archive', '/tags', '/courses', '/papers', '/code', '/projects', '/tech', '/about'];
      scenario.notes.routes = [];
      for (const r of routes) {
        await page.evaluate(h => { location.hash = '#' + h; }, r);
        await sleep(650);
        const info = await page.evaluate(() => ({
          hash: location.hash,
          text: (document.querySelector('#app') && document.querySelector('#app').textContent || '').trim().length,
          html: (document.querySelector('#app') && document.querySelector('#app').innerHTML || '').length,
          cards: document.querySelectorAll('#app .article-card,#app .course-card,#app .paper-card,#app .project-card').length
        }));
        scenario.notes.routes.push({ route: r, text: info.text, html: info.html, cards: info.cards });
        if (info.html < 50) throw new Error('路由渲染为空: ' + r);
      }
    });

    await runScenario('static-article', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/posts/' + postSlug + '.html', { waitUntil: 'load', timeout: 60000 });
      scenario.notes.title = await page.title();
      scenario.notes.bodyLength = await page.evaluate(() => (document.querySelector('#app') || document.body).textContent.trim().length);
      await page.click('#themeToggle').catch(() => {});
      await page.setViewportSize({ width: 390, height: 800 });
      await page.click('#menuToggle').catch(() => {});
      await sleep(250);
      scenario.notes.theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme') || '');
    });

    await runScenario('static-notes', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/notes/index.html', { waitUntil: 'load', timeout: 60000 });
      scenario.notes.indexTitle = await page.title();
      await page.goto(base + '/notes/' + noteSlug + '.html', { waitUntil: 'load', timeout: 60000 });
      scenario.notes.noteTitle = await page.title();
      scenario.notes.bodyLength = await page.evaluate(() => (document.querySelector('#app') || document.body).textContent.trim().length);
      await page.click('#themeToggle').catch(() => {});
      await page.setViewportSize({ width: 390, height: 800 });
      await page.click('#menuToggle').catch(() => {});
      await sleep(250);
    });

    await runScenario('knowledge-center', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/#/knowledge', { waitUntil: 'load', timeout: 60000 });
      await sleep(900);
      for (const tab of ['favorites', 'readlater', 'history', 'continue', 'stats']) {
        await page.evaluate(t => { location.hash = '#/knowledge?tab=' + t; }, tab);
        await sleep(550);
      }
      scenario.notes.hash = await page.evaluate(() => location.hash);
      scenario.notes.textLength = await page.evaluate(() => (document.querySelector('#app') || document.body).textContent.trim().length);
    });

    await runScenario('knowledge-graph', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/#/graph', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#app svg, #app .graph-node, #graphList', { timeout: 20000 }).catch(() => {});
      await sleep(1100);
      scenario.notes.nodes = await page.locator('.graph-node').count().catch(() => 0);
      scenario.notes.textLength = await page.evaluate(() => (document.querySelector('#app') || document.body).textContent.trim().length);
    });

    await runScenario('editor', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/#/editor', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#editorContent', { timeout: 20000 });
      await page.fill('#editorTitle', 'M5B CSP Audit');
      await page.fill('#editorContent', '# Audit\n\n- item\n\n```js\nconst x = 1;\n```\n\n<b>raw</b>');
      await sleep(350);
      await page.click('[data-editor-action="toggle-settings"]').catch(() => {});
      await sleep(200);
      scenario.notes.previewLength = await page.evaluate(() => (document.getElementById('editorPreview') || {}).innerHTML ? document.getElementById('editorPreview').innerHTML.length : 0);
      scenario.notes.settingsHidden = await page.evaluate(() => { var el = document.getElementById('editorSettings'); return el ? el.hidden : null; });
    });

    await runScenario('labs', async ({ newPage, scenario }) => {
      const page = await newPage();
      const labs = ['robot-2r', 'pid-control', 'oee-analysis', 'spc-analysis', 'kalman-filter', 'path-planning', 'motion-profile', 'agv-scheduling', 'hand-eye-calibration'];
      scenario.notes.labs = [];
      await page.goto(base + '/#/lab/' + labs[0], { waitUntil: 'load', timeout: 60000 });
      await sleep(700);
      for (const slug of labs) {
        await page.evaluate(s => { location.hash = '#/lab/' + s; }, slug);
        await sleep(650);
        const info = await page.evaluate(() => ({
          text: (document.querySelector('#app') || document.body).textContent.trim().length,
          controls: document.querySelectorAll('#app input, #app button, #app canvas').length
        }));
        scenario.notes.labs.push({ slug, text: info.text, controls: info.controls });
        if (info.text < 30) throw new Error('实验室渲染为空: ' + slug);
      }
    });

    await runScenario('external-paper-links', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/#/papers', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('.paper-card, .paper-item, #app .paper-card', { timeout: 20000 }).catch(() => {});
      await sleep(700);
      const links = await page.evaluate(() => Array.from(document.querySelectorAll('#app a[href]')).map(a => ({
        href: a.getAttribute('href') || '', target: a.getAttribute('target') || '', rel: a.getAttribute('rel') || ''
      })).filter(x => /^https?:/i.test(x.href)));
      scenario.notes.externalLinkCount = links.length;
      scenario.notes.badProtocol = links.filter(x => /^(javascript|data|vbscript):/i.test(x.href)).length;
      scenario.notes.sample = links.slice(0, 5);
      if (links.length === 0) throw new Error('论文页未找到外部链接');
      if (scenario.notes.badProtocol) throw new Error('存在危险协议外链');
    });

    await runScenario('giscus-mock', async ({ newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/#/post/' + postSlug, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => window.__GISCUS_MOCK_LOADED__ === true, null, { timeout: 20000 });
      await page.waitForSelector('#giscus-container iframe.giscus-frame', { timeout: 10000 });
      scenario.notes.iframeSrc = await page.getAttribute('#giscus-container iframe.giscus-frame', 'src');
      scenario.notes.styleLink = await page.locator('link[href="https://giscus.app/default.css"]').count();
    });

    const SW_VERSION = (/const CACHE_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8')) || [])[1];

    await runScenario('sw-initial-install', async ({ ctx, newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 25000 });
      await page.waitForFunction(v => caches.keys().then(ks => ks.some(k => k.indexOf(v) !== -1)), SW_VERSION, { timeout: 20000 });
      await sleep(1200);
      scenario.notes.caches = await page.evaluate(() => caches.keys());
      scenario.notes.swVersion = SW_VERSION;
      scenario.notes.controlled = await page.evaluate(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller));
    });

    await runScenario('sw-upgrade', async ({ newPage, scenario }) => {
      const oldVersion = '2026-12-20-9';
      const oldSw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').replace(/const CACHE_VERSION = '[^']+';/, "const CACHE_VERSION = '" + oldVersion + "';");
      const oldApp = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8').replace(/const APP_VERSION = '[^']+';/, "const APP_VERSION = '" + oldVersion + "';");
      state.files['/sw.js'] = oldSw;
      state.files['/js/app.js'] = oldApp;
      const page = await newPage();
      try {
        await page.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 25000 });
        await page.waitForFunction(v => caches.keys().then(ks => ks.some(k => k.indexOf(v) !== -1)), oldVersion, { timeout: 20000 });
        scenario.notes.oldInstalled = await page.evaluate(() => caches.keys());
        delete state.files['/sw.js'];
        delete state.files['/js/app.js'];
        await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => null));
        await page.waitForFunction(v => caches.keys().then(ks => ks.some(k => k.indexOf(v) !== -1)), SW_VERSION, { timeout: 30000 });
        await sleep(800);
        const page2 = await newPage();
        await page2.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
        await page2.waitForFunction(() => document.querySelectorAll('#app .article-card').length > 0, null, { timeout: 20000 });
        scenario.notes.newCaches = await page2.evaluate(() => caches.keys());
        scenario.notes.swVersion = SW_VERSION;
        scenario.notes.newPageCards = await page2.locator('#app .article-card').count();
      } finally {
        delete state.files['/sw.js'];
        delete state.files['/js/app.js'];
      }
    });

    await runScenario('sw-offline', async ({ ctx, newPage, scenario }) => {
      const page = await newPage();
      await page.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 25000 });
      await page.waitForFunction(v => caches.keys().then(ks => ks.some(k => k.indexOf(v) !== -1)), SW_VERSION, { timeout: 20000 });
      await page.waitForSelector('#app .article-card', { timeout: 20000 });
      await sleep(800);
      await ctx.setOffline(true);
      await page.reload({ waitUntil: 'load', timeout: 60000 }).catch(() => {});
      await page.waitForSelector('#app .article-card', { timeout: 15000 }).catch(() => {});
      scenario.notes.offlineHomeCards = await page.locator('#app .article-card').count().catch(() => 0);
      try {
        await page.goto(base + '/offline-uncached-' + Date.now(), { waitUntil: 'load', timeout: 15000 });
      } catch (e) { scenario.notes.fallbackGotoError = String(e.message || e).slice(0, 200); }
      await sleep(300);
      scenario.notes.offlineFallback = await page.evaluate(() => ({
        offline: document.body && document.body.getAttribute('data-offline') || null,
        text: document.body ? document.body.textContent.trim() : '',
        csp: (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || null,
        cssLoaded: Array.from(document.styleSheets || []).some(s => String(s.href || '').indexOf('/css/offline.css') !== -1)
      }));
      await ctx.setOffline(false);
    });
  } finally {
    await browser.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
  }

  const totalPage = scenarios.reduce((n, s) => n + s.pageViolations.length, 0);
  const totalServer = scenarios.reduce((n, s) => n + s.serverReports.length, 0);
  const totalErrors = scenarios.reduce((n, s) => n + s.errors.length, 0);
  const result = {
    schemaVersion: 1,
    task: 'M5B CSP Report-Only baseline',
    generatedAt: new Date().toISOString(),
    browser: browserVersion,
    policy,
    reportOnly: true,
    stripMetaCsp: true,
    scenarioCount: scenarios.length,
    totals: { pageViolations: totalPage, serverReports: totalServer, errors: totalErrors },
    externalHostsIntercepted: Array.from(originsSeen).sort(),
    scenarios
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n', 'utf8');
  const lines = [
    'M5B CSP Report-Only audit',
    'generatedAt: ' + result.generatedAt,
    'browser: ' + result.browser,
    'policy: ' + policy,
    'scenarioCount: ' + result.scenarioCount,
    'totals: pageViolations=' + totalPage + ' serverReports=' + totalServer + ' errors=' + totalErrors,
    'externalHostsIntercepted: ' + result.externalHostsIntercepted.join(', '),
    ''
  ];
  for (const s of scenarios) {
    lines.push('[' + s.name + '] pageViolations=' + s.pageViolations.length + ' serverReports=' + s.serverReports.length + ' errors=' + s.errors.length);
    for (const v of s.pageViolations) lines.push('  PAGE ' + JSON.stringify(v));
    for (const r of s.serverReports) lines.push('  REPORT ' + JSON.stringify(r));
    for (const e of s.errors) lines.push('  ERROR ' + e);
  }
  fs.writeFileSync(LOG, lines.join('\n') + '\n', 'utf8');
  console.log('TOTAL pageViolations=' + totalPage + ' serverReports=' + totalServer + ' errors=' + totalErrors);
  console.log('WROTE ' + path.relative(ROOT, OUT));
  if (totalPage || totalServer || totalErrors) process.exitCode = 1;
})().catch(async e => {
  console.error('AUDIT FAILED:', e && e.stack || e);
  process.exit(1);
});
