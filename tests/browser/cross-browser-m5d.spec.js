#!/usr/bin/env node
'use strict';
/**
 * M5D：跨浏览器核心兼容性专项（Chromium / Firefox / WebKit）
 *
 * 基于 M5C 白名单构建产物（scripts/pages_publish_artifact.py）启动真实本地服务器，
 * 覆盖核心页面与导航、搜索/知识图谱/学习进度/跨标签页同步、编辑器懒加载与 XSS/外链安全、
 * 严格 CSP 执行、SW 离线与双版本交接无强刷/草稿保护、发布产物边界与 Giscus 降级、
 * 以及桌面/移动响应式布局。
 *
 * 说明：Playwright WebKit 仅代表 WebKit 引擎兼容性验证，不等同于真实 iPhone Safari 或 macOS Safari 完整实机验收。
 *
 * 用法：
 *   node tests/browser/cross-browser-m5d.spec.js
 *   node tests/browser/cross-browser-m5d.spec.js --engines=firefox
 *   node tests/browser/cross-browser-m5d.spec.js --engines=webkit --json=out.json
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const {
  ROOT, PREFIX, ENGINE_NAMES, parseArgs, runEngines, sleep
} = require('./helpers/cross-browser');

const SPEC = 'cross-browser-m5d';
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function parseExtraArgs(argv) {
  let jsonOut = null;
  for (const a of argv) {
    if (a.indexOf('--json=') === 0) jsonOut = a.slice('--json='.length).trim();
  }
  return { jsonOut };
}

function buildWhitelistSite() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5d-pages-site-'));
  const siteDir = path.join(tmpDir, 'site');
  const manifestPath = path.join(tmpDir, 'artifact-manifest.json');
  execFileSync(PYTHON, [
    path.join(ROOT, 'scripts', 'pages_publish_artifact.py'),
    '--root', ROOT,
    '--out', siteDir,
    '--manifest-out', manifestPath
  ], { cwd: ROOT, stdio: 'pipe' });
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return { tmpDir, siteDir, manifest };
}

function startArtifactServer(siteDir) {
  let swVersionOverride = null;
  let networkDown = false;
  const server = http.createServer((req, res) => {
    if (networkDown) {
      try { req.socket.destroy(); } catch (e) {}
      return;
    }
    const rawUrl = (req.url || '/').split('?')[0];
    let rel = rawUrl;
    if (rel === PREFIX || rel === PREFIX + '/') {
      rel = '/index.html';
    } else if (rel.indexOf(PREFIX + '/') === 0) {
      rel = rel.slice(PREFIX.length);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Outside /blog prefix');
      return;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(rel);
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad URI');
      return;
    }

    if (decoded.endsWith('/')) decoded += 'index.html';
    const full = path.resolve(siteDir, '.' + decoded);
    if (!full.startsWith(path.resolve(siteDir))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden path');
      return;
    }

    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      const notFoundPage = path.join(siteDir, '404.html');
      if (fs.existsSync(notFoundPage)) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(fs.readFileSync(notFoundPage));
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      }
      return;
    }

    const ext = path.extname(full).toLowerCase();
    const ct = MIME[ext] || 'application/octet-stream';
    let body = fs.readFileSync(full);
    if (decoded === '/sw.js' && swVersionOverride) {
      const txt = body.toString('utf8').replace(
        /const CACHE_VERSION = '([^']+)';/,
        "const CACHE_VERSION = '" + swVersionOverride + "';"
      );
      body = Buffer.from(txt, 'utf8');
    } else if (decoded === '/js/app.js' && swVersionOverride) {
      const txt = body.toString('utf8').replace(
        /const APP_VERSION = '([^']+)';/,
        "const APP_VERSION = '" + swVersionOverride + "';"
      );
      body = Buffer.from(txt, 'utf8');
    }
    res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-cache' });
    res.end(body);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        server,
        siteDir,
        base: 'http://127.0.0.1:' + port + PREFIX,
        setSwVersionOverride(v) { swVersionOverride = v; },
        setNetworkDown(v) { networkDown = !!v; }
      });
    });
  });
}

async function blockExternalRequests(context) {
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1') || url.startsWith('data:') ||
        url.startsWith('blob:') || url.startsWith('about:')) {
      return route.continue();
    }
    return route.abort('failed');
  });
}

async function fetchStatus(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    }).on('error', reject);
  });
}

const capabilitySnapshots = {};

async function runSuiteForEngine(env, serverCtrl, manifest) {
  const r = env.reporter;
  const BASE = serverCtrl.base;
  const expectedPosts = Number(manifest && manifest.generatedContent && manifest.generatedContent.posts && manifest.generatedContent.posts.count) || 0;
  const expectedSitemapUrls = Number(manifest && manifest.closure && manifest.closure.sitemapUrls) || 0;
  const swSrcPath = path.join(serverCtrl.siteDir || ROOT, 'sw.js');
  const baseSwVersion = (/const CACHE_VERSION = '([^']+)';/.exec(fs.readFileSync(swSrcPath, 'utf8')) || [])[1] || '';
  const nextSwVersion = /^(\d{4}-\d{2}-\d{2}-)(\d+)$/.test(baseSwVersion)
    ? baseSwVersion.replace(/^(\d{4}-\d{2}-\d{2}-)(\d+)$/, (_, p, n) => p + (Number(n) + 1))
    : '2099-01-01-1';

  // ---------------- M0: 浏览器能力探测 ----------------
  {
    const ctx = await env.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' });
    await blockExternalRequests(ctx);
    const page = await ctx.newPage();
    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });
    const caps = await page.evaluate(() => ({
      userAgent: navigator.userAgent,
      serviceWorker: 'serviceWorker' in navigator,
      caches: typeof caches !== 'undefined',
      indexedDB: typeof indexedDB !== 'undefined',
      localStorage: (() => { try { localStorage.setItem('__m5d_t', '1'); localStorage.removeItem('__m5d_t'); return true; } catch (e) { return false; } })(),
      broadcastChannel: typeof BroadcastChannel !== 'undefined',
      webCryptoRandom: !!(window.crypto && typeof window.crypto.getRandomValues === 'function'),
      webCryptoSubtle: !!(window.crypto && window.crypto.subtle),
      dialogElement: typeof HTMLDialogElement !== 'undefined',
      resizeObserver: typeof ResizeObserver !== 'undefined',
      intersectionObserver: typeof IntersectionObserver !== 'undefined',
      backdropFilter: !!(window.CSS && CSS.supports && (CSS.supports('backdrop-filter', 'blur(4px)') || CSS.supports('-webkit-backdrop-filter', 'blur(4px)')))
    }));
    capabilitySnapshots[env.engine] = { version: env.browser.version(), ...caps };
    r.check('M0', '核心 Web 能力探测（SW/Cache/IDB/LS/BroadcastChannel/Crypto）',
      caps.serviceWorker && caps.caches && caps.indexedDB && caps.localStorage && caps.broadcastChannel && caps.webCryptoRandom,
      JSON.stringify({ sw: caps.serviceWorker, idb: caps.indexedDB, bc: caps.broadcastChannel, subtle: caps.webCryptoSubtle }));
    await ctx.close();
  }

  // ---------------- M1: 核心页面、静态文章页、SPA 与非法 URL 容错 ----------------
  {
    const ctx = await env.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await blockExternalRequests(ctx);
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForSelector('#app a[href^="#/post/"]', { timeout: 30000 });
    const homePosts = await page.locator('#app a[href^="#/post/"]').count();
    r.check('M1', '白名单产物首页加载全部正式文章（' + expectedPosts + ' 篇）', expectedPosts > 0 && homePosts === expectedPosts, 'posts=' + homePosts + ' expected=' + expectedPosts);

    // 非法 SPA 路由与不存在文章 ID 容错
    await page.evaluate(() => { location.hash = '#/does-not-exist-route-m5d'; });
    await sleep(500);
    const badRouteLen = await page.evaluate(() => (document.querySelector('#app') || {}).innerText.trim().length);
    r.check('M1', '非法 SPA 路由优雅降级不白屏', badRouteLen > 10, 'chars=' + badRouteLen);

    await page.evaluate(() => { location.hash = '#/post/non-existent-post-id-m5d'; });
    await sleep(500);
    const badPostLen = await page.evaluate(() => (document.querySelector('#app') || {}).innerText.trim().length);
    r.check('M1', '不存在文章 ID 优雅降级不崩溃', badPostLen > 10, 'chars=' + badPostLen);

    // 真实静态文章页 + canonical + 返回首页
    const spResp = await page.goto(BASE + '/posts/vla-model-intro.html', { waitUntil: 'load', timeout: 60000 });
    const spInfo = await page.evaluate(() => ({
      h1: (document.querySelector('h1') || {}).textContent || '',
      bodyLen: (document.body.innerText || '').trim().length,
      canonical: (document.querySelector('link[rel="canonical"]') || {}).getAttribute ? document.querySelector('link[rel="canonical"]').getAttribute('href') : ''
    }));
    r.check('M1', '静态文章页正常渲染且含 canonical',
      spResp.status() === 200 && spInfo.bodyLen > 400 && spInfo.canonical.includes('vla-model-intro.html'),
      'status=' + spResp.status() + ' chars=' + spInfo.bodyLen);

    // 静态笔记页
    const npResp = await page.goto(BASE + '/notes/index.html', { waitUntil: 'load', timeout: 60000 });
    const npLen = await page.evaluate(() => (document.body.innerText || '').trim().length);
    r.check('M1', '静态笔记索引页正常渲染', npResp.status() === 200 && npLen > 100, 'status=' + npResp.status() + ' chars=' + npLen);

    r.check('M1', '核心页面与非法 URL 容错无未处理异常', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await ctx.close();
  }

  // ---------------- M2: 搜索、知识图谱、学习进度与跨标签页同步 ----------------
  {
    const ctx = await env.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await blockExternalRequests(ctx);
    const page1 = await ctx.newPage();
    const pageErrors = [];
    page1.on('pageerror', (e) => pageErrors.push(e.message));

    await page1.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
    await page1.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });

    // 搜索
    await page1.fill('#searchInput', 'VLA');
    await sleep(500);
    const searchHits = await page1.locator('[data-search-result]').count();
    r.check('M2', '搜索 VLA 返回排序结果', searchHits > 0, 'hits=' + searchHits);
    await page1.fill('#searchInput', '');

    // 知识图谱渲染与缩放/视图交互
    await page1.evaluate(() => { location.hash = '#/graph'; });
    await page1.waitForSelector('.graph-svg', { state: 'visible', timeout: 25000 });
    await page1.waitForFunction(() => document.querySelectorAll('.graph-node').length > 0, null, { timeout: 25000 });
    const graphInfo = await page1.evaluate(() => {
      const svg = document.querySelector('.graph-svg');
      return {
        nodes: document.querySelectorAll('.graph-node').length,
        viewBox: svg ? svg.getAttribute('viewBox') : '',
        bodyLen: (document.querySelector('#app') || {}).innerText.trim().length
      };
    });
    r.check('M2', '知识图谱正常渲染', graphInfo.nodes > 0 && !!graphInfo.viewBox,
      JSON.stringify(graphInfo));

    // 学习进度 / 收藏持久化 + 跨标签页同步
    const page2 = await ctx.newPage();
    page2.on('pageerror', (e) => pageErrors.push('tab2:' + e.message));
    await page2.goto(BASE + '/#/knowledge', { waitUntil: 'load', timeout: 60000 });
    await page2.waitForSelector('#app', { timeout: 20000 });
    await sleep(800);

    // 验证 BroadcastChannel 与 localStorage 跨标签页同步
    await page2.evaluate(() => {
      window.__M5D_BC_MSG__ = null;
      window.__M5D_STORAGE_EVENT__ = null;
      const ch = new BroadcastChannel('m5d-sync-probe');
      ch.onmessage = (e) => { window.__M5D_BC_MSG__ = e.data; };
      window.addEventListener('storage', (e) => {
        if (e.key === '__m5d_cross_tab_key') window.__M5D_STORAGE_EVENT__ = e.newValue;
      });
    });
    await page1.evaluate(() => {
      const ch = new BroadcastChannel('m5d-sync-probe');
      ch.postMessage('sync-ok');
      ch.close();
      localStorage.setItem('__m5d_cross_tab_key', 'v1-' + Date.now());
    });
    await sleep(400);
    const syncState = await page2.evaluate(() => ({
      bc: window.__M5D_BC_MSG__,
      storage: !!window.__M5D_STORAGE_EVENT__
    }));
    r.check('M2', '跨标签页 BroadcastChannel 与 storage 同步生效',
      syncState.bc === 'sync-ok' && syncState.storage === true, JSON.stringify(syncState));

    // 清理测试 key
    await page1.evaluate(() => { localStorage.removeItem('__m5d_cross_tab_key'); });

    r.check('M2', '搜索/图谱/跨标签页流程无未处理异常', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await ctx.close();
  }

  // ---------------- M3: 编辑器懒加载、XSS 与外链安全、多标签页草稿 ----------------
  {
    const ctx = await env.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await blockExternalRequests(ctx);
    const page = await ctx.newPage();
    const pageErrors = [];
    const loadedScripts = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('request', (req) => {
      if (req.url().includes('editor.js')) loadedScripts.push(req.url());
    });

    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });
    await sleep(500);
    const editorLoadedOnHome = loadedScripts.length > 0;
    r.check('M3', '首页不预加载 editor.js（延迟加载生效）', !editorLoadedOnHome, 'homeEditorReqs=' + loadedScripts.length);

    await page.evaluate(() => { location.hash = '#/editor'; });
    await page.waitForSelector('#editorContent', { state: 'visible', timeout: 25000 });
    r.check('M3', '进入 #/editor 后按需加载 editor.js', loadedScripts.length >= 1, 'editorReqs=' + loadedScripts.length);

    // XSS & 外链安全
    const xssMd = '# 安全测试\n\n<img src=x onerror="window.__m5d_xss=1">\n\n[危险链接](javascript:alert(1))\n\n[安全外链](https://example.com)\n';
    await page.fill('#editorTitle', 'M5D 安全草稿');
    await page.fill('#editorContent', xssMd);
    await page.evaluate(() => {
      const btn = document.querySelector('[data-view="preview"]');
      if (btn) btn.click();
    });
    await page.waitForSelector('#editorPreview h1', { timeout: 15000 });
    const xssCheck = await page.evaluate(() => {
      const prev = document.getElementById('editorPreview');
      const links = Array.from(prev ? prev.querySelectorAll('a') : []);
      const hasJsHref = links.some((a) => /^\s*javascript:/i.test(a.getAttribute('href') || ''));
      const extLink = links.find((a) => (a.getAttribute('href') || '').startsWith('https://example.com'));
      return {
        pwned: !!window.__m5d_xss,
        hasJsHref,
        extTarget: extLink ? extLink.getAttribute('target') : null,
        extRel: extLink ? (extLink.getAttribute('rel') || '') : ''
      };
    });
    r.check('M3', '编辑器 DOMPurify 阻断 XSS 与 javascript: 协议且外链安全',
      !xssCheck.pwned && !xssCheck.hasJsHref && xssCheck.extRel.includes('noopener'),
      JSON.stringify(xssCheck));

    // 多标签页草稿持久化（等待防抖写入完成）
    await page.waitForFunction(() => (localStorage.getItem('blog_draft') || '').includes('安全测试'), null, { timeout: 10000 });
    const tab2 = await ctx.newPage();
    await tab2.goto(BASE + '/#/editor', { waitUntil: 'load', timeout: 60000 });
    await tab2.waitForSelector('#editorContent', { state: 'visible', timeout: 25000 });
    const tab2Val = await tab2.inputValue('#editorContent');
    r.check('M3', '新标签页可恢复已保存本地草稿', tab2Val.includes('安全测试'), 'chars=' + tab2Val.length);

    r.check('M3', '编辑器安全与多标签页无未处理异常', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await ctx.close();
  }

  // ---------------- M4: 严格 CSP、SW 离线与双版本交接无强刷/草稿保护 ----------------
  {
    serverCtrl.setSwVersionOverride(null);
    const ctx = await env.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' });
    await blockExternalRequests(ctx);
    const page = await ctx.newPage();
    const cspViolations = [];
    const errors503 = [];
    const pageErrors = [];

    await page.addInitScript(() => {
      window.__M5D_CSP_VIOLATIONS__ = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__M5D_CSP_VIOLATIONS__.push({
          directive: e.violatedDirective,
          blockedURI: e.blockedURI
        });
      });
    });
    page.on('response', (resp) => {
      if (resp.status() === 503) errors503.push(resp.url());
    });
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.ready, null, { timeout: 30000 });
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await page.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });

    const cspState = await page.evaluate(() => {
      const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
      // 在页面内实际触发一次违规 eval 探针（通过 inline script 标签注入），验证严格 CSP 真实生效
      const s = document.createElement('script');
      s.textContent = 'window.__M5D_INLINE_SCRIPT_RAN__ = true;';
      document.head.appendChild(s);
      return {
        metaPresent: !!meta,
        inlineBlocked: !window.__M5D_INLINE_SCRIPT_RAN__,
        controlled: !!navigator.serviceWorker.controller
      };
    });
    r.check('M4', '严格 CSP 存在且真实阻断内联脚本执行',
      cspState.metaPresent && cspState.inlineBlocked, JSON.stringify(cspState));
    r.check('M4', 'Service Worker 注册激活并接管页面', cspState.controlled);

    // 离线访问首页（通过服务端断网模拟，避免 Firefox context.setOffline 绕过 SW 拦截）
    serverCtrl.setNetworkDown(true);
    let offlineLinks = 0;
    try {
      await page.reload({ waitUntil: 'load', timeout: 30000 });
      offlineLinks = await page.locator('#app a[href^="#/post/"]').count();
    } finally {
      serverCtrl.setNetworkDown(false);
    }
    r.check('M4', '离线模式可正常加载已缓存首页', expectedPosts > 0 && offlineLinks === expectedPosts, 'offline_links=' + offlineLinks + ' expected=' + expectedPosts);

    // 双版本交接：打开编辑器写未保存草稿 + 标记令牌 -> 服务端切换新 SW 版本 -> 触发 update -> 验证无强制刷新、草稿不丢、手动刷新后正常
    const editorTab = await ctx.newPage();
    editorTab.on('response', (resp) => { if (resp.status() === 503) errors503.push('ed:' + resp.url()); });
    await editorTab.goto(BASE + '/#/editor', { waitUntil: 'load', timeout: 60000 });
    await editorTab.waitForSelector('#editorContent', { state: 'visible', timeout: 25000 });
    const draftMarker = 'M5D_HANDOFF_DRAFT_' + Date.now();
    await editorTab.fill('#editorTitle', '交接草稿');
    await editorTab.fill('#editorContent', '# 交接测试\n\n' + draftMarker + '\n');
    await editorTab.waitForFunction((m) => (localStorage.getItem('blog_draft') || '').includes(m), draftMarker, { timeout: 10000 });

    await page.evaluate(() => { window.__M5D_NO_FORCED_RELOAD__ = 'ALIVE'; });
    await editorTab.evaluate(() => { window.__M5D_NO_FORCED_RELOAD__ = 'ALIVE'; });

    let forcedNavs = 0;
    const onNav = (frame) => { if (frame === page.mainFrame() || frame === editorTab.mainFrame()) forcedNavs++; };
    page.on('framenavigated', onNav);
    editorTab.on('framenavigated', onNav);

    serverCtrl.setSwVersionOverride(nextSwVersion);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    });

    const queryControllerState = (p) => p.evaluate(async (args) => {
      const ctrl = navigator.serviceWorker && navigator.serviceWorker.controller;
      const version = ctrl ? await new Promise((resolve) => {
        const ch = new MessageChannel();
        const timer = setTimeout(() => resolve(null), 1000);
        ch.port1.onmessage = (ev) => {
          clearTimeout(timer);
          resolve((ev.data && ev.data.version) || null);
        };
        try { ctrl.postMessage({ type: 'GET_SW_VERSION' }, [ch.port2]); }
        catch (err) { clearTimeout(timer); resolve(null); }
      }) : null;
      const names = await caches.keys();
      const banner = document.getElementById('appUpdateBanner');
      return {
        controller: version,
        hasNewCache: names.some((n) => n.indexOf(args.next) !== -1),
        hasOldCache: names.some((n) => n.indexOf(args.base) !== -1),
        caches: names,
        appVersion: window.__APP_VERSION__ || null,
        bannerVisible: !!banner && !banner.hidden,
        bannerReason: banner ? (banner.dataset.reason || '') : ''
      };
    }, { next: nextSwVersion, base: baseSwVersion });

    let handoffSw = null;
    const handoffDeadline = Date.now() + 15000;
    while (Date.now() < handoffDeadline) {
      handoffSw = await queryControllerState(page);
      if (handoffSw.controller === nextSwVersion && handoffSw.hasNewCache && !handoffSw.hasOldCache) break;
      await sleep(200);
    }
    await sleep(300);
    handoffSw = await queryControllerState(page);

    const preReload = await Promise.all([
      page.evaluate(() => window.__M5D_NO_FORCED_RELOAD__ === 'ALIVE'),
      editorTab.evaluate((m) => ({
        alive: window.__M5D_NO_FORCED_RELOAD__ === 'ALIVE',
        hasMarker: (document.getElementById('editorContent').value || '').includes(m)
      }), draftMarker)
    ]);
    r.check('M4', 'SW 新版本真正接管且旧页面不强制刷新、草稿保留并提示更新',
      handoffSw && handoffSw.controller === nextSwVersion &&
      handoffSw.hasNewCache && !handoffSw.hasOldCache &&
      handoffSw.bannerVisible && handoffSw.bannerReason === 'update-ready' &&
      forcedNavs === 0 && preReload[0] && preReload[1].alive && preReload[1].hasMarker,
      JSON.stringify({ handoffSw, forcedNavs, homeAlive: preReload[0], editor: preReload[1] }));

    page.off('framenavigated', onNav);
    editorTab.off('framenavigated', onNav);

    // 首次手动刷新后草稿与正文正常恢复且进入新版本无 503
    errors503.length = 0;
    await editorTab.reload({ waitUntil: 'load', timeout: 60000 });
    await editorTab.waitForSelector('#editorContent', { state: 'visible', timeout: 25000 });
    const restoredAfterHandoff = await editorTab.inputValue('#editorContent');
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await page.waitForSelector('#app a[href^="#/post/"]', { timeout: 25000 });
    const homeAfterHandoff = await page.locator('#app a[href^="#/post/"]').count();
    const postReloadSw = await queryControllerState(page);
    r.check('M4', '首次手动刷新后进入新版本、正文与草稿正常恢复且无 503',
      postReloadSw.appVersion === nextSwVersion &&
      postReloadSw.controller === nextSwVersion &&
      restoredAfterHandoff.includes(draftMarker) &&
      expectedPosts > 0 && homeAfterHandoff === expectedPosts &&
      errors503.length === 0,
      JSON.stringify({ app: postReloadSw.appVersion, ctrl: postReloadSw.controller, home: homeAfterHandoff, expected: expectedPosts, errors503: errors503.length }));

    serverCtrl.setSwVersionOverride(null);
    r.check('M4', 'CSP/SW/交接流程无未处理异常', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    await ctx.close();
  }

  // ---------------- M5: M5C 发布产物边界、/blog/ 子路径、RSS/Sitemap/404 与 Giscus 降级 ----------------
  {
    const rss = await fetchStatus(BASE + '/feed.xml');
    const sm = await fetchStatus(BASE + '/sitemap.xml');
    const smUrls = (sm.body.match(/<url>/g) || []).length;
    const missing = await fetchStatus(BASE + '/does-not-exist-m5d.html');
    const readme = await fetchStatus(BASE + '/README.md');
    const pkg = await fetchStatus(BASE + '/package.json');
    const testJs = await fetchStatus(BASE + '/tests/test8.js');

    r.check('M5', '白名单产物 /blog/feed.xml 与 /blog/sitemap.xml 有效',
      rss.status === 200 && rss.body.includes('<rss') && sm.status === 200 && expectedSitemapUrls > 0 && smUrls === expectedSitemapUrls,
      'rss=' + rss.status + ' sitemapUrls=' + smUrls + ' expected=' + expectedSitemapUrls);
    r.check('M5', '白名单产物自定义 404 与非运行时路径阻断',
      missing.status === 404 && readme.status === 404 && pkg.status === 404 && testJs.status === 404,
      JSON.stringify({ missing: missing.status, readme: readme.status, pkg: pkg.status, testJs: testJs.status }));

    // Giscus 在外部服务被阻断时优雅降级（真实 SPA 文章页注入 client.js 并验证请求被阻断）
    const ctx = await env.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const giscusBlockedUrls = [];
    await ctx.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('http://127.0.0.1') || url.startsWith('data:') ||
          url.startsWith('blob:') || url.startsWith('about:')) {
        return route.continue();
      }
      if (url.includes('giscus.app')) giscusBlockedUrls.push(url);
      return route.abort('failed');
    });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '/#/post/vla-model-intro', { waitUntil: 'load', timeout: 60000 });
    await page.waitForSelector('.article-detail-body', { timeout: 30000 });
    await page.waitForSelector('#giscus-container script[src*="giscus.app/client.js"]', { state: 'attached', timeout: 15000 });
    await sleep(800);
    const giscusCheck = await page.evaluate(() => {
      const container = document.getElementById('giscus-container');
      const script = container ? container.querySelector('script[src="https://giscus.app/client.js"]') : null;
      const body = document.querySelector('.article-detail-body');
      return {
        hasContainer: !!container,
        hasClientScript: !!script,
        bodyLen: body ? (body.innerText || '').trim().length : 0
      };
    });
    r.check('M5', 'Giscus 外部服务不可达时 SPA 文章页优雅降级无报错',
      giscusCheck.hasContainer && giscusCheck.hasClientScript &&
      giscusBlockedUrls.some((u) => u.includes('giscus.app/client.js')) &&
      giscusCheck.bodyLen > 400 && errs.length === 0,
      JSON.stringify({ ...giscusCheck, giscusBlockedCount: giscusBlockedUrls.length, giscusBlockedUrls, errs: errs.length }));
    await ctx.close();
  }

  // ---------------- M6: 响应式布局（桌面 1440 & 移动 390） ----------------
  {
    const viewports = [
      { label: 'desktop', width: 1440, height: 900 },
      { label: 'mobile', width: 390, height: 844 }
    ];
    for (const vp of viewports) {
      const ctx = await env.browser.newContext({ viewport: { width: vp.width, height: vp.height }, serviceWorkers: 'block' });
      await blockExternalRequests(ctx);
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push(e.message));

      // 首页
      await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#app a[href^="#/post/"]', { timeout: 25000 });
      const homeOv = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
      r.check('M6', '首页无横向溢出 @' + vp.label, homeOv.doc <= homeOv.win + 2, 'doc=' + homeOv.doc + ' win=' + homeOv.win);

      // 图谱
      await page.evaluate(() => { location.hash = '#/graph'; });
      await page.waitForSelector('.graph-svg', { state: 'visible', timeout: 25000 });
      await sleep(600);
      const graphOv = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
      r.check('M6', '图谱页无横向溢出 @' + vp.label, graphOv.doc <= graphOv.win + 2, 'doc=' + graphOv.doc + ' win=' + graphOv.win);

      // 编辑器
      await page.evaluate(() => { location.hash = '#/editor'; });
      await page.waitForSelector('#editorContent', { state: 'visible', timeout: 25000 });
      const edOv = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth }));
      r.check('M6', '编辑器页无横向溢出 @' + vp.label, edOv.doc <= edOv.win + 2, 'doc=' + edOv.doc + ' win=' + edOv.win);

      r.check('M6', '响应式巡检无未处理异常 @' + vp.label, errs.length === 0, errs.join(' | ') || 'none');
      await ctx.close();
    }
  }
}

(async function main() {
  const args = parseArgs(process.argv.slice(2));
  const extra = parseExtraArgs(process.argv.slice(2));
  const built = buildWhitelistSite();
  const serverCtrl = await startArtifactServer(built.siteDir);
  console.log('M5D_ARTIFACT_SERVER ' + serverCtrl.base + ' files=' + built.manifest.summary.fileCount + ' bytes=' + built.manifest.summary.totalBytes);

  let exitCode = 0;
  try {
    exitCode = await runEngines({
      specName: SPEC,
      args,
      run: async (env) => {
        await runSuiteForEngine(env, serverCtrl, built.manifest);
      }
    });
    if (extra.jsonOut) {
      fs.mkdirSync(path.dirname(path.resolve(extra.jsonOut)), { recursive: true });
      fs.writeFileSync(extra.jsonOut, JSON.stringify({
        generatedAt: new Date().toISOString(),
        spec: SPEC,
        artifactSummary: built.manifest.summary,
        capabilities: capabilitySnapshots
      }, null, 2), 'utf8');
    }
  } finally {
    try { serverCtrl.server.close(); } catch (e) {}
    try { fs.rmSync(built.tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
  process.exit(exitCode);
})().catch((err) => {
  console.error('FATAL', err && err.stack ? err.stack : err);
  process.exit(2);
});
