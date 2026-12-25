#!/usr/bin/env node
'use strict';
// M5A 运行可靠性正式套件：SW 双版本/多标签页/延迟加载隔离、离线兜底、
// 安全路由解码、外部链接协议白名单与正常回归。全部通过真实 Chromium 执行。
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');
const { createSwitchServer, listen: listenSwitch } = require('./helpers/switch-server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const SW_VERSION = (/const CACHE_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8')) || [])[1] || '';
const APP_VERSION = (/const APP_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8')) || [])[1] || '';
const EXPECTED_POSTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'static-post-pages.json'), 'utf8')).posts.length;
const V1_VERSION = '2026-12-17-9';
const POST_ID = 'smart-manufacturing-joint-simulation-case';
const DRAFT_NEW_MARK = '未保存草稿内容 M5A-DRAFT-MARK';
const DRAFT_EDIT_MARK = '未保存草稿内容 M5A-EDIT-MARK';

const checks = [];
function check(name, cond, detail) {
  checks.push({ name, ok: !!cond, detail: detail == null ? '' : String(detail) });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail != null && detail !== '' ? '  (' + String(detail).slice(0, 260) + ')' : ''));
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

function buildVersionedSite(dir, version, mark) {
  copySite(dir);
  const swPath = path.join(dir, 'sw.js');
  fs.writeFileSync(swPath, fs.readFileSync(swPath, 'utf8').replace(/const CACHE_VERSION = '[^']+';/, "const CACHE_VERSION = '" + version + "';"));
  const appPath = path.join(dir, 'js', 'app.js');
  fs.writeFileSync(appPath, fs.readFileSync(appPath, 'utf8').replace(/const APP_VERSION = '[^']+';/, "const APP_VERSION = '" + version + "';"));
  // M5B：页面已启用严格 CSP，版本标记写入同源外置脚本（与 index.html 的 early-loader 引用一致），
  // 不再向文档注入内联 <script>。
  const earlyPath = path.join(dir, 'js', 'early-loader.js');
  fs.appendFileSync(earlyPath, "\nwindow.__PAGE_BUILD__='" + mark + "';\n");
  const markers = {
    'tech-navigation.js': '__LAZY_MARK_TECH__',
    'editor.js': '__LAZY_MARK_EDIT__',
    'courses.js': '__LAZY_MARK_COURSES__',
    'robot-kinematics.js': '__LAZY_MARK_LAB__',
    'codefiles.js': '__LAZY_MARK_CODE__'
  };
  for (const [file, varName] of Object.entries(markers)) {
    const p = path.join(dir, 'js', file);
    if (fs.existsSync(p)) fs.appendFileSync(p, "\nwindow." + varName + "='" + mark + "';\n");
  }
  // 模拟 M5A 之前已打开、不做版本握手的旧页面
  fs.writeFileSync(path.join(dir, 'legacy-v1.html'),
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>legacy v1</title></head>' +
    '<body><div id="legacy">legacy page without version handshake</div>' +
    '<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");</script></body></html>');
}

async function waitControlled(page, timeout = 20000) {
  return page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout })
    .then(() => true).catch(() => false);
}

async function waitCacheState(page, predicate, timeout = 15000) {
  const end = Date.now() + timeout;
  let last = [];
  while (Date.now() < end) {
    last = await page.evaluate(() => caches.keys()).catch(() => []);
    if (predicate(last)) return { ok: true, names: last };
    await sleep(120);
  }
  return { ok: false, names: last };
}

async function waitHomeReady(page, timeout = 20000) {
  await page.waitForFunction(() => document.querySelectorAll('#app .article-card').length > 0, null, { timeout }).catch(() => {});
  return page.evaluate(() => document.querySelectorAll('#app .article-card').length);
}

async function triggerUpdate(page) {
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r && r.update && r.update()).catch(() => null)).catch(() => {});
}

async function setHash(page, hash, wait = 420) {
  await page.evaluate(h => { location.hash = h; }, hash);
  await sleep(wait);
}

(async () => {
  // 静态治理契约：版本号一致且仍使用统一安全入口
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
  check('R0 SW CACHE_VERSION 为规范版本号', /^\d{4}-\d{2}-\d{2}-\d+$/.test(SW_VERSION), SW_VERSION);
  check('R0 app.js APP_VERSION 与 SW CACHE_VERSION 一致', APP_VERSION === SW_VERSION, APP_VERSION + ' / ' + SW_VERSION);
  check('R0 离线兜底首页地址按 scope 计算且不再写死 ./', /function offlineHomeHref\(\)/.test(swSrc) && !/href="\.\/"/.test(swSrc));
  check('R0 app.js 所有路由解码集中经 safeDecodeURIComponent 包装',
    (appSrc.match(/decodeURIComponent\(/g) || []).length <= 2 && /function safeDecodeURIComponent/.test(appSrc),
    (appSrc.match(/decodeURIComponent\(/g) || []).length);

  // ============================================================ R1 SW 持久化元数据与兜底单测（真实 sw.js + Node vm）
  {
    function makeSwHarness(opts) {
      opts = opts || {};
      const store = new Map();
      const listeners = {};
      const posted = [];
      const clientsMap = new Map();
      const waitUntilPromises = [];
      let putDelayHook = opts.putDelayHook || null;
      let fetchImpl = opts.fetchImpl || (async () => ({ ok: true, text: async () => "const CACHE_VERSION = '" + SW_VERSION + "';" }));
      const putLog = [];
      const rawCache = {
        match: async (k) => {
          const key = typeof k === 'string' ? k : (k && k.url);
          if (!store.has(key)) return undefined;
          const val = store.get(key);
          return {
            ok: true,
            status: 200,
            text: async () => val,
            json: async () => JSON.parse(val),
            clone: function () { return this; }
          };
        },
        put: async (k, resp) => {
          const key = typeof k === 'string' ? k : (k && k.url);
          const body = await resp.text();
          if (putDelayHook) await putDelayHook(key, body, putLog.length);
          putLog.push({ key, body });
          store.set(key, body);
        },
        delete: async (k) => store.delete(typeof k === 'string' ? k : (k && k.url)),
        keys: async () => Array.from(store.keys()).map(u => ({ url: u }))
      };
      class FakeResponse {
        constructor(body, init) {
          this._body = body == null ? '' : String(body);
          this.status = (init && init.status) || 200;
          this.headers = (init && init.headers) || {};
          this.ok = this.status >= 200 && this.status < 300;
        }
        async text() { return this._body; }
        async json() { return JSON.parse(this._body); }
        clone() { return new FakeResponse(this._body, { status: this.status, headers: this.headers }); }
      }
      class FakeMessageChannel {
        constructor() {
          this.port1 = { onmessage: null };
          const selfCh = this;
          this.port2 = {
            postMessage: (data) => {
              if (typeof selfCh.port1.onmessage === 'function') {
                setTimeout(() => selfCh.port1.onmessage({ data }), 0);
              }
            }
          };
        }
      }
      const sandbox = {
        self: {
          location: { href: 'https://example.test/blog/sw.js' },
          registration: { scope: 'https://example.test/blog/' },
          addEventListener: (t, fn) => { listeners[t] = fn; },
          skipWaiting: async () => {},
          clients: {
            get: async (id) => clientsMap.get(id) || null,
            matchAll: async () => Array.from(clientsMap.values()),
            claim: async () => {}
          }
        },
        caches: {
          open: async () => rawCache,
          match: (k) => rawCache.match(k),
          keys: async () => ['blog-' + SW_VERSION],
          delete: async () => true
        },
        Response: FakeResponse,
        Request: function (u) { this.url = String(u); },
        MessageChannel: FakeMessageChannel,
        AbortController: typeof AbortController === 'function' ? AbortController : undefined,
        URL, Promise, Map, Set, Date, Object, Array, JSON, Math, String, Number, Error, RegExp,
        setTimeout, clearTimeout,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        fetch: (...args) => fetchImpl(...args)
      };
      if (opts.seedRaw !== undefined) {
        const metaKey = new URL('__m5a_legacy_clients__', 'https://example.test/blog/sw.js').href;
        store.set(metaKey, opts.seedRaw);
      }
      const ctx = vm.createContext(sandbox);
      vm.runInContext(
        swSrc +
        '\n;globalThis.__sw = { LEGACY_META_KEY, CLIENT_VERSION_CACHE_CAP, VERSION_PROBE_TIMEOUT,' +
        ' loadLegacyClients, saveLegacyClients, guardVersionSensitive, fetchServerVersion,' +
        ' _legacyClientIds, _clientVersions, getMetaQueue: () => _metaWriteQueue };',
        ctx,
        { filename: 'sw.js' }
      );
      const api = ctx.__sw;
      return {
        api, store, listeners, posted, clientsMap, waitUntilPromises, putLog,
        setFetch: (fn) => { fetchImpl = fn; },
        addClient: (id, replyVersion) => {
          clientsMap.set(id, {
            id,
            postMessage: (msg, ports) => {
              if (msg && msg.type === 'GET_APP_VERSION' && ports && ports[0]) {
                if (replyVersion !== undefined) ports[0].postMessage({ type: 'APP_VERSION', version: replyVersion });
              } else {
                posted.push({ id, msg });
              }
            }
          });
        },
        hello: (id, version) => {
          const waited = [];
          listeners.message({
            data: { type: 'CLIENT_HELLO', version },
            source: { id },
            waitUntil: (p) => { waited.push(p); waitUntilPromises.push(p); }
          });
          return waited;
        },
        guard: (clientId, relPath, factory, cacheFallback) => {
          const waited = [];
          const p = api.guardVersionSensitive(
            { clientId, waitUntil: (wp) => { waited.push(wp); waitUntilPromises.push(wp); } },
            new URL('https://example.test/blog/' + relPath),
            factory,
            cacheFallback
          );
          return p.then(res => ({ res, waited }));
        },
        readMeta: () => {
          const raw = store.get(api.LEGACY_META_KEY);
          return raw == null ? null : JSON.parse(raw);
        }
      };
    }

    // R1.1 旧数组格式迁移为对象格式 { legacy, versions }
    {
      const h = makeSwHarness({ seedRaw: JSON.stringify(['old-1', 'old-2']) });
      await h.api.loadLegacyClients();
      h.hello('cur-1', SW_VERSION);
      await h.api.getMetaQueue();
      const meta = h.readMeta();
      check('R1.1 旧数组格式迁移为对象格式且保留历史 legacy ID',
        h.api._legacyClientIds.has('old-1') && h.api._legacyClientIds.has('old-2') &&
        meta && Array.isArray(meta.legacy) && meta.legacy.indexOf('old-1') !== -1 &&
        meta.legacy.indexOf('old-2') !== -1 && meta.versions && meta.versions['cur-1'] === SW_VERSION,
        JSON.stringify(meta));
    }

    // R1.2 新对象格式读取
    {
      const seed = JSON.stringify({ legacy: ['leg-a'], versions: { 'win-b': SW_VERSION, 'leg-a': '2026-12-18-2' } });
      const h = makeSwHarness({ seedRaw: seed });
      await h.api.loadLegacyClients();
      check('R1.2 新对象格式正确恢复 legacy 与 versions',
        h.api._legacyClientIds.has('leg-a') &&
        h.api._clientVersions.get('win-b') === SW_VERSION &&
        h.api._clientVersions.get('leg-a') === '2026-12-18-2');
    }

    // R1.3 损坏 JSON / 非法 versions 类型 / 缺失元数据容错
    {
      const hBad = makeSwHarness({ seedRaw: '{bad-json' });
      await hBad.api.loadLegacyClients();
      const hArr = makeSwHarness({ seedRaw: JSON.stringify({ legacy: 'nope', versions: ['bad'] }) });
      await hArr.api.loadLegacyClients();
      const hMiss = makeSwHarness({});
      await hMiss.api.loadLegacyClients();
      check('R1.3 损坏/非法/缺失元数据均优雅降级且不污染状态',
        hBad.api._legacyClientIds.size === 0 && hBad.api._clientVersions.size === 0 &&
        hArr.api._legacyClientIds.size === 0 && hArr.api._clientVersions.size === 0 &&
        hMiss.api._legacyClientIds.size === 0 && hMiss.api._clientVersions.size === 0);
    }

    // R1.4 多客户端并发 CLIENT_HELLO + 乱序写入延迟 + e.waitUntil 生命周期保护
    {
      const h = makeSwHarness({
        putDelayHook: async (_k, _b, idx) => {
          if (idx === 0) await sleep(60);
          else await sleep(5);
        }
      });
      const w1 = h.hello('c-1', SW_VERSION);
      const w2 = h.hello('c-2', SW_VERSION);
      const w3 = h.hello('c-3', '2026-12-18-2');
      await Promise.all(h.waitUntilPromises);
      await h.api.getMetaQueue();
      const meta = h.readMeta();
      check('R1.4 并发 CLIENT_HELLO 经串行队列不丢记录且触发 waitUntil',
        w1.length > 0 && w2.length > 0 && w3.length > 0 &&
        meta && meta.versions &&
        meta.versions['c-1'] === SW_VERSION &&
        meta.versions['c-2'] === SW_VERSION &&
        meta.versions['c-3'] === '2026-12-18-2' &&
        meta.legacy.indexOf('c-3') !== -1,
        JSON.stringify({ w: [w1.length, w2.length, w3.length], meta }));
    }

    // R1.5 64 条记录上限与 FIFO 淘汰
    {
      const h = makeSwHarness({});
      await h.api.loadLegacyClients();
      for (let i = 0; i < 70; i++) {
        h.hello('cap-' + i, SW_VERSION);
      }
      await Promise.all(h.waitUntilPromises);
      await h.api.getMetaQueue();
      const meta = h.readMeta();
      const keys = Object.keys((meta && meta.versions) || {});
      check('R1.5 版本缓存上限 64 条且按 FIFO 淘汰最早 6 条',
        h.api.CLIENT_VERSION_CACHE_CAP === 64 && keys.length === 64 &&
        !meta.versions['cap-0'] && !meta.versions['cap-5'] &&
        meta.versions['cap-6'] === SW_VERSION && meta.versions['cap-69'] === SW_VERSION,
        'keys=' + keys.length + ' first=' + keys[0] + ' last=' + keys[keys.length - 1]);
    }

    // R1.6 被淘汰客户端在服务端出现新版本时通过按需探测阻断 503
    {
      const h = makeSwHarness({
        fetchImpl: async () => ({ ok: true, text: async () => "const CACHE_VERSION = '2099-01-01-1';" })
      });
      h.addClient('cap-0', '2026-12-18-2');
      let factoryCalled = false;
      const out = await h.guard('cap-0', 'js/tech-navigation.js', async () => { factoryCalled = true; return { status: 200 }; });
      await Promise.all(h.waitUntilPromises);
      const postedMismatch = h.posted.some(p => p.id === 'cap-0' && p.msg && p.msg.type === 'APP_VERSION_MISMATCH');
      check('R1.6 被淘汰/未知客户端遇服务端新版本按需探测返回 503 并通知刷新',
        !factoryCalled && out.res && out.res.status === 503 && postedMismatch,
        JSON.stringify({ status: out.res && out.res.status, postedMismatch, factoryCalled }));
    }

    // R1.7 fetchServerVersion 超时有界且不永久 503
    {
      const h = makeSwHarness({
        fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
          if (init && init.signal) {
            init.signal.addEventListener('abort', () => reject(new Error('aborted')));
          }
        })
      });
      h.addClient('timeout-win', SW_VERSION);
      h.hello('timeout-win', SW_VERSION);
      const t0 = Date.now();
      let factoryCalled = false;
      const out = await h.guard('timeout-win', 'js/tech-navigation.js', async () => { factoryCalled = true; return { status: 200 }; });
      const elapsed = Date.now() - t0;
      check('R1.7 服务端版本探测超时有界并降级放行（无挂起/无永久 503）',
        factoryCalled && out.res && out.res.status === 200 && elapsed >= h.api.VERSION_PROBE_TIMEOUT - 150 && elapsed < h.api.VERSION_PROBE_TIMEOUT + 1500,
        JSON.stringify({ status: out.res && out.res.status, elapsed, timeout: h.api.VERSION_PROBE_TIMEOUT }));
    }

    // R1.8 离线 fetch 拒绝时放行缓存响应且不产生 503
    {
      const h = makeSwHarness({
        fetchImpl: async () => { throw new Error('offline'); }
      });
      h.hello('offline-win', SW_VERSION);
      let factoryCalled = false;
      const out = await h.guard('offline-win', 'js/data.js', async () => { factoryCalled = true; return { status: 200 }; });
      check('R1.8 离线探测失败时正常放行本地缓存（无 503）',
        factoryCalled && out.res && out.res.status === 200);
    }

    // R1.9 新旧页面并存隔离：V1 被 503 拒绝，当前版本 V2 放行
    {
      const h = makeSwHarness({
        fetchImpl: async () => ({ ok: true, text: async () => "const CACHE_VERSION = '" + SW_VERSION + "';" })
      });
      h.addClient('old-tab', '2026-12-18-2');
      h.addClient('new-tab', SW_VERSION);
      h.hello('old-tab', '2026-12-18-2');
      h.hello('new-tab', SW_VERSION);
      await h.api.getMetaQueue();
      let oldCalled = false; let newCalled = false;
      const rOld = await h.guard('old-tab', 'js/editor.js', async () => { oldCalled = true; return { status: 200 }; });
      const rNew = await h.guard('new-tab', 'js/editor.js', async () => { newCalled = true; return { status: 200 }; });
      check('R1.9 新旧客户端并存时旧页面 503 隔离、新页面正常放行',
        !oldCalled && rOld.res.status === 503 && newCalled && rNew.res.status === 200);
    }

    // R1.10 M5C-P-A：/sw.js 探测失败/超时时，已缓存资源仅返回已验证同版本本地缓存，不触达网络 factory
    {
      const h = makeSwHarness({
        fetchImpl: async () => ({ ok: false, status: 500, text: async () => 'probe failed' })
      });
      h.hello('probe-fail-cached', SW_VERSION);
      let networkFactoryCalled = false;
      const out = await h.guard(
        'probe-fail-cached',
        'js/tech-navigation.js',
        async () => { networkFactoryCalled = true; return { status: 200, source: 'unverified-network-v2' }; },
        async () => ({ status: 200, source: 'verified-local-cache-v1' })
      );
      check('R1.10 /sw.js 探测失败时仅返回已验证本地缓存，不放行未验证网络请求',
        !networkFactoryCalled && out.res && out.res.status === 200 && out.res.source === 'verified-local-cache-v1',
        JSON.stringify({ networkFactoryCalled, res: out.res }));
    }

    // R1.11 M5C-P-A：/sw.js 探测失败/超时且本地缓存未命中时，返回 503（X-App-Version-Unverified: 1）阻止混版
    {
      const h = makeSwHarness({
        fetchImpl: async () => { throw new Error('probe-timeout-or-network-error'); }
      });
      h.hello('probe-fail-miss', SW_VERSION);
      let networkFactoryCalled = false;
      const out = await h.guard(
        'probe-fail-miss',
        'js/codefiles.js',
        async () => { networkFactoryCalled = true; return { status: 200, source: 'unverified-network-v2' }; },
        async () => null
      );
      const unverifiedHdr = out.res && out.res.headers
        ? (typeof out.res.headers.get === 'function'
          ? out.res.headers.get('X-App-Version-Unverified')
          : out.res.headers['X-App-Version-Unverified']) || ''
        : '';
      check('R1.11 /sw.js 探测失败且缓存未命中时返回 503 阻止未验证网络资源',
        !networkFactoryCalled && out.res && out.res.status === 503 && unverifiedHdr === '1',
        JSON.stringify({ networkFactoryCalled, status: out.res && out.res.status, unverifiedHdr }));
    }
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm5a-runtime-'));
  const v1 = path.join(tmp, 'v1');
  const v2 = path.join(tmp, 'v2');
  buildVersionedSite(v1, V1_VERSION, 'v1');
  buildVersionedSite(v2, SW_VERSION, 'v2');

  const switchPair = createSwitchServer({ roots: [v1, v2], prefix: PREFIX });
  const switchServer = switchPair.server;
  const swState = switchPair.state;
  swState.active = 0; swState.faults = {}; swState.override = {};
  const swPort = await listenSwitch(switchServer, 0);
  const swBase = 'http://127.0.0.1:' + swPort;

  const appPair = createServer(ROOT, PREFIX);
  const appServer = appPair.server;
  const appState = appPair.state;
  const appPort = await listen(appServer, 0);
  const appBase = 'http://127.0.0.1:' + appPort;

  let rootServer = null;
  let rootPort = 0;
  let browser = null;
  try {
    browser = await chromium.launch(launchOpts);
    console.log('浏览器: ' + CHANNEL + ' ' + browser.version());
    console.log('SW 版本: ' + SW_VERSION + ' / V1 fixture: ' + V1_VERSION);

    // ============================================================ A1 双版本 + 多标签页 + 草稿/进度
    {
      swState.active = 0; swState.faults = {}; swState.override = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const errors1 = [], errors2 = [], errors3 = [], errorsLegacy = [];
      const p1 = await ctx.newPage();
      p1.on('pageerror', e => errors1.push(String(e.message || e)));
      await p1.goto(swBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const c1 = await waitControlled(p1);
      const home1 = await waitHomeReady(p1);
      let cachesV1 = await waitCacheState(p1, ns => ns.some(n => n.indexOf(V1_VERSION) !== -1), 15000);
      check('A1 V1 页面被 V1 SW 接管并完成渲染', c1 && home1 > 0, 'controlled=' + c1 + ' cards=' + home1);
      check('A1 V1 缓存名包含 V1 版本', cachesV1.ok, cachesV1.names.join(','));

      const seed = await p1.evaluate(async args => {
        await Knowledge.init();
        await Knowledge.recordView('post', args.id, { title: 'M5A seed' });
        await Knowledge.setReadState('post', args.id, 'reading', 0.42);
        await Knowledge.setFlag('post', args.id, 'fav', true, { title: 'M5A seed' });
        await Knowledge.setFlag('post', args.id, 'later', true, { title: 'M5A seed' });
        localStorage.setItem('blog_draft', JSON.stringify(args.newRaw));
        localStorage.setItem('blog_draft_edit::' + args.id, JSON.stringify(args.editRaw));
        window.__SESSION_STAMP__ = 'v1-session-stay';
        return {
          knowledge: JSON.stringify(Knowledge.state('post', args.id)),
          draftNew: localStorage.getItem('blog_draft'),
          draftEdit: localStorage.getItem('blog_draft_edit::' + args.id)
        };
      }, {
        id: POST_ID,
        newRaw: { mode: 'new', id: '', title: '新增草稿标题 M5A', date: '', tags: '测试, 草稿', excerpt: '草稿摘要', content: DRAFT_NEW_MARK, savedAt: '2026-12-18T00:00:00.000Z' },
        editRaw: { mode: 'edit', id: POST_ID, title: '编辑草稿标题 M5A', date: '2026-08-01', tags: '机器人, 草稿', excerpt: '编辑摘要', content: DRAFT_EDIT_MARK, savedAt: '2026-12-18T00:00:00.000Z' }
      });
      check('A1 V1 页面草稿与学习进度已写入本地',
        seed.knowledge.length > 10 && seed.knowledge.indexOf('0.42') !== -1 &&
        seed.draftNew.indexOf('M5A-DRAFT-MARK') !== -1 && seed.draftEdit.indexOf('M5A-EDIT-MARK') !== -1,
        seed.knowledge.slice(0, 160));

      // 第二个 V1 标签页
      const p2 = await ctx.newPage();
      p2.on('pageerror', e => errors2.push(String(e.message || e)));
      await p2.goto(swBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const c2 = await waitControlled(p2);
      await waitHomeReady(p2);
      await p2.evaluate(() => { window.__SESSION_STAMP__ = 'v1-session-p2'; });
      check('A1 第二个 V1 标签页同样被旧 SW 接管', c2);

      // 不做版本握手的旧页面（模拟 M5A 之前页面）
      const legacyPage = await ctx.newPage();
      legacyPage.on('pageerror', e => errorsLegacy.push(String(e.message || e)));
      await legacyPage.goto(swBase + PREFIX + '/legacy-v1.html', { waitUntil: 'load', timeout: 60000 });
      const cLegacy = await waitControlled(legacyPage);
      check('A1 无握手旧页面被 V1 SW 接管', cLegacy);

      // 部署 V2：旧缓存关闭并由新 SW 接管
      swState.active = 1;
      const controllerChanged = p1.evaluate(() => new Promise(resolve => {
        if (!navigator.serviceWorker) return resolve(false);
        let done = false;
        const finish = v => { if (done) return; done = true; navigator.serviceWorker.removeEventListener('controllerchange', onChange); resolve(v); };
        const onChange = () => finish(true);
        navigator.serviceWorker.addEventListener('controllerchange', onChange);
        setTimeout(() => finish(false), 15000);
      }));
      await triggerUpdate(p1);
      const changed = await controllerChanged;
      const v2Caches = await waitCacheState(p1, ns => ns.some(n => n.indexOf(SW_VERSION) !== -1) && !ns.some(n => n.indexOf(V1_VERSION) !== -1), 15000);
      check('A1 部署 V2 后新 SW 完成安装并接管页面', changed, String(changed));
      check('A1 激活后只保留 V2 版本缓存，V1 缓存已清理', v2Caches.ok, v2Caches.names.join(','));
      const afterUpgrade = await p1.evaluate(() => ({
        build: window.__PAGE_BUILD__,
        stamp: window.__SESSION_STAMP__,
        bannerVisible: !!document.querySelector('#appUpdateBanner') && !document.querySelector('#appUpdateBanner').hidden,
        bannerReason: (document.querySelector('#appUpdateBanner') || {}).dataset ? document.querySelector('#appUpdateBanner').dataset.reason : ''
      }));
      await p1.waitForFunction(() => {
        const b = document.querySelector('#appUpdateBanner');
        return !!b && !b.hidden && b.dataset.reason === 'update-ready';
      }, null, { timeout: 8000 }).catch(() => {});
      const bannerAfterWait = await p1.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return b ? { visible: !b.hidden, reason: b.dataset.reason, text: b.textContent } : null;
      });
      check('A1 V1 页面未被自动刷新（受控刷新而非强制刷新）',
        afterUpgrade.build === 'v1' && afterUpgrade.stamp === 'v1-session-stay', JSON.stringify(afterUpgrade));
      check('A1 更新通知不自动丢草稿/进度：横幅出现且提示保留本地数据',
        !!bannerAfterWait && bannerAfterWait.visible && bannerAfterWait.reason === 'update-ready' &&
        /不会自动刷新/.test(bannerAfterWait.text || ''), JSON.stringify(bannerAfterWait).slice(0, 200));

      const preserved = await p1.evaluate(async args => {
        await Knowledge.init();
        return {
          knowledge: JSON.stringify(Knowledge.state('post', args.id)),
          draftNew: localStorage.getItem('blog_draft'),
          draftEdit: localStorage.getItem('blog_draft_edit::' + args.id),
          stamp: window.__SESSION_STAMP__
        };
      }, { id: POST_ID });
      check('A1 更新通知阶段草稿与学习进度/收藏保持原样',
        preserved.knowledge === seed.knowledge && preserved.draftNew === seed.draftNew && preserved.draftEdit === seed.draftEdit &&
        preserved.stamp === 'v1-session-stay', preserved.knowledge.slice(0, 120));

      // 拒绝/延迟刷新：点击"稍后"
      await p1.click('#appUpdateLater');
      await sleep(250);
      const afterLater = await p1.evaluate(() => ({
        hidden: document.querySelector('#appUpdateBanner').hidden,
        stamp: window.__SESSION_STAMP__,
        draft: localStorage.getItem('blog_draft')
      }));
      check('A1 用户拒绝刷新：点击稍后不重载页面且本地数据保留',
        afterLater.hidden && afterLater.stamp === 'v1-session-stay' && afterLater.draft === seed.draftNew,
        JSON.stringify(afterLater).slice(0, 120));

      // 无握手旧页面：先等待新 SW 已接管该窗口，再验证延迟资源返回受控 503，不混版
      await legacyPage.waitForFunction(expectedVersion => new Promise(resolve => {
        const ctrl = navigator.serviceWorker && navigator.serviceWorker.controller;
        if (!ctrl) return resolve(false);
        const ch = new MessageChannel();
        const timer = setTimeout(() => resolve(false), 300);
        ch.port1.onmessage = ev => {
          clearTimeout(timer);
          resolve(!!ev.data && ev.data.type === 'APP_VERSION' && ev.data.version === expectedVersion);
        };
        try { ctrl.postMessage({ type: 'GET_SW_VERSION' }, [ch.port2]); } catch (err) { clearTimeout(timer); resolve(false); }
      }), SW_VERSION, { timeout: 15000, polling: 100 }).catch(() => {});
      const legacyFetch = await legacyPage.evaluate(async () => {
        const r = await fetch('js/tech-navigation.js');
        const text = await r.text();
        return { status: r.status, mismatch: r.headers.get('X-App-Version-Mismatch'), body: text.slice(0, 120), mark: window.__LAZY_MARK_TECH__ || null };
      }).catch(e => ({ error: String(e && e.message || e) }));
      check('A1 无握手旧页面延迟资源被新 SW 受控拒绝（503 + 版本头）',
        legacyFetch.status === 503 && legacyFetch.mismatch === '1' && !legacyFetch.mark,
        JSON.stringify(legacyFetch).slice(0, 180));

      // V1 页面首次打开编辑器（V1 页面此前未加载 editor.js）
      await setHash(p1, '#/editor/' + POST_ID, 650);
      const editorBlocked = await p1.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          build: window.__PAGE_BUILD__,
          lazy: window.__LAZY_MARK_EDIT__ || null,
          editorLoaded: typeof window.renderEditor === 'function',
          bannerVisible: !!b && !b.hidden,
          bannerReason: b ? b.dataset.reason : '',
          text: (document.getElementById('app').innerText || '').slice(0, 160)
        };
      });
      check('A1 V1 页面首次打开编辑器被阻止混版并提示可恢复刷新',
        editorBlocked.build === 'v1' && editorBlocked.lazy !== 'v2' && !editorBlocked.editorLoaded &&
        editorBlocked.bannerVisible && editorBlocked.bannerReason === 'version-mismatch' && /失败|加载/.test(editorBlocked.text || ''),
        JSON.stringify(editorBlocked).slice(0, 220));

      // V1 页面首次打开知识中心：知识中心仍能挂载，但延迟 projects 不混用
      await setHash(p1, '#/knowledge', 900);
      const kmOld = await p1.evaluate(() => ({
        build: window.__PAGE_BUILD__,
        mounted: !!document.querySelector('.km-page'),
        bannerVisible: (() => { const b = document.querySelector('#appUpdateBanner'); return !!b && !b.hidden; })()
      }));
      check('A1 V1 页面进入知识中心仍能挂载（不因版本保护假死）', kmOld.build === 'v1' && kmOld.mounted && kmOld.bannerVisible, JSON.stringify(kmOld));

      // V1 页面首次打开技术导航
      await setHash(p1, '#/tech', 650);
      const techBlocked = await p1.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          build: window.__PAGE_BUILD__,
          lazy: window.__LAZY_MARK_TECH__ || null,
          loaded: typeof window.TechNavigation !== 'undefined',
          bannerVisible: !!b && !b.hidden,
          reason: b ? b.dataset.reason : '',
          text: (document.getElementById('app').innerText || '').slice(0, 140)
        };
      });
      check('A1 V1 页面首次打开技术导航（延迟加载）被隔离并提示刷新',
        techBlocked.build === 'v1' && techBlocked.lazy !== 'v2' && !techBlocked.loaded &&
        techBlocked.bannerVisible && techBlocked.reason === 'version-mismatch' && /失败|加载/.test(techBlocked.text || ''),
        JSON.stringify(techBlocked).slice(0, 200));

      // V1 页面首次打开实验室
      await setHash(p1, '#/lab/robot-2r', 700);
      const labBlocked = await p1.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          build: window.__PAGE_BUILD__,
          lazy: window.__LAZY_MARK_LAB__ || null,
          demoLoaded: typeof window.RobotDemo !== 'undefined',
          bannerVisible: !!b && !b.hidden,
          reason: b ? b.dataset.reason : ''
        };
      });
      check('A1 V1 页面首次打开实验室被隔离（未执行 V2 脚本）',
        labBlocked.build === 'v1' && labBlocked.lazy !== 'v2' && !labBlocked.demoLoaded && labBlocked.bannerVisible && labBlocked.reason === 'version-mismatch',
        JSON.stringify(labBlocked));

      // 第二个旧标签页也处于旧生命周期，打开课程延迟模块被拒
      const p2Banner = await p2.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return { stamp: window.__SESSION_STAMP__, visible: !!b && !b.hidden };
      });
      await setHash(p2, '#/courses', 700);
      const p2Blocked = await p2.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          stamp: window.__SESSION_STAMP__,
          build: window.__PAGE_BUILD__,
          mark: window.__LAZY_MARK_COURSES__ || null,
          loaded: typeof window.COURSES !== 'undefined',
          visible: !!b && !b.hidden,
          reason: b ? b.dataset.reason : ''
        };
      });
      check('A1 多标签页分别处于不同生命周期：旧标签页同样被隔离',
        p2Banner.visible && p2Blocked.stamp === 'v1-session-p2' && p2Blocked.build === 'v1' &&
        p2Blocked.mark !== 'v2' && !p2Blocked.loaded && p2Blocked.visible && p2Blocked.reason === 'version-mismatch',
        JSON.stringify({ p2Banner, p2Blocked }).slice(0, 220));

      // 新标签页 V2 正常加载延迟模块；旧标签页仍被隔离
      const p3 = await ctx.newPage();
      p3.on('pageerror', e => errors3.push(String(e.message || e)));
      await p3.goto(swBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const c3 = await waitControlled(p3);
      await waitHomeReady(p3);
      await setHash(p3, '#/tech', 1100);
      const p3Tech = await p3.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          controlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
          build: window.__PAGE_BUILD__,
          appVersion: window.__APP_VERSION__,
          mark: window.__LAZY_MARK_TECH__ || null,
          loaded: typeof window.TechNavigation !== 'undefined',
          bannerVisible: !!b && !b.hidden
        };
      });
      check('A1 新标签页 V2 布局延迟模块正常加载且不显示版本错误',
        c3 && p3Tech.build === 'v2' && p3Tech.appVersion === SW_VERSION && p3Tech.mark === 'v2' && p3Tech.loaded && !p3Tech.bannerVisible,
        JSON.stringify(p3Tech));

      const p1StillOld = await p1.evaluate(() => ({ stamp: window.__SESSION_STAMP__, build: window.__PAGE_BUILD__, mark: window.__LAZY_MARK_TECH__ || null }));
      check('A1 新标签页升级后旧标签页仍保持隔离状态',
        p1StillOld.stamp === 'v1-session-stay' && p1StillOld.build === 'v1' && p1StillOld.mark !== 'v2',
        JSON.stringify(p1StillOld));

      // 旧标签页刷新后进入新版本，草稿/进度保留
      await p2.reload({ waitUntil: 'load', timeout: 30000 });
      await waitControlled(p2);
      await waitHomeReady(p2);
      const p2Reloaded = await p2.evaluate(async args => {
        await Knowledge.init();
        return {
          build: window.__PAGE_BUILD__,
          appVersion: window.__APP_VERSION__,
          knowledge: JSON.stringify(Knowledge.state('post', args.id)),
          draftEdit: localStorage.getItem('blog_draft_edit::' + args.id),
          draftNew: localStorage.getItem('blog_draft')
        };
      }, { id: POST_ID });
      check('A1 旧标签页刷新后进入 V2 且学习进度/收藏/草稿保留',
        p2Reloaded.build === 'v2' && p2Reloaded.appVersion === SW_VERSION &&
        p2Reloaded.knowledge === seed.knowledge && p2Reloaded.draftEdit === seed.draftEdit && p2Reloaded.draftNew === seed.draftNew,
        JSON.stringify({ build: p2Reloaded.build, knowledge: p2Reloaded.knowledge.slice(0, 100) }));

      // p1 受控刷新：在编辑器路由点横幅"立即刷新"，再检查编辑器实际恢复草稿
      await setHash(p1, '#/editor/' + POST_ID, 400);
      await p1.waitForFunction(() => {
        const b = document.querySelector('#appUpdateBanner');
        return !!b && !b.hidden;
      }, null, { timeout: 6000 }).catch(() => {});
      await Promise.all([
        p1.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => {}),
        p1.click('#appUpdateReload').catch(() => {})
      ]);
      await waitControlled(p1);
      await sleep(800);
      const p1Reloaded = await p1.evaluate(() => ({ build: window.__PAGE_BUILD__, appVersion: window.__APP_VERSION__ }));
      check('A1 点击立即刷新后旧页面进入 V2', p1Reloaded.build === 'v2' && p1Reloaded.appVersion === SW_VERSION, JSON.stringify(p1Reloaded));
      await p1.waitForFunction(() => !!document.querySelector('#editorContent'), null, { timeout: 15000 }).catch(() => {});
      const editorRestored = await p1.evaluate(id => ({
        content: (document.querySelector('#editorContent') || {}).value || '',
        draft: localStorage.getItem('blog_draft_edit::' + id) || '',
        mark: window.__LAZY_MARK_EDIT__ || null
      }), POST_ID);
      check('A1 刷新后编辑器真实恢复未保存草稿（草稿不丢）',
        editorRestored.content.indexOf('M5A-EDIT-MARK') !== -1 && editorRestored.draft === seed.draftEdit && editorRestored.mark === 'v2',
        editorRestored.content.slice(-80));
      const finalCaches = await waitCacheState(p1, ns => ns.filter(n => n.indexOf('blog-') === 0).length === 2 &&
        ns.every(n => n.indexOf(SW_VERSION) !== -1), 8000);
      const rtKeys = await p1.evaluate(async () => {
        const names = await caches.keys();
        const rt = names.find(n => n.indexOf('blog-rt-') === 0);
        return rt ? (await (await caches.open(rt)).keys()).length : -1;
      }).catch(() => -1);
      check('A1 新旧缓存不长期共存：仅当前版本 CACHE/CACHE_RT 且运行期缓存有上限',
        finalCaches.ok && rtKeys > 0 && rtKeys <= 120, 'caches=' + finalCaches.names.join(',') + ' rt=' + rtKeys);
      check('A1 双版本/多标签页阶段无未捕获页面错误',
        errors1.length === 0 && errors2.length === 0 && errors3.length === 0 && errorsLegacy.length === 0,
        errors1.concat(errors2, errors3, errorsLegacy).slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ============================================================ A2 更新失败 / 离线 / 恢复
    {
      swState.active = 0; swState.faults = {}; swState.override = {};
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e.message || e)));
      await page.goto(swBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const controlled = await waitControlled(page);
      await waitHomeReady(page);
      let v1c = await waitCacheState(page, ns => ns.some(n => n.indexOf(V1_VERSION) !== -1) && !ns.some(n => n.indexOf(SW_VERSION) !== -1), 15000);
      check('A2 新版本安装前 V1 正常工作且只有 V1 缓存', controlled && v1c.ok, v1c.names.join(','));

      // 断网离线访问：旧 SW 和旧缓存仍可完整提供首页
      await ctx.setOffline(true);
      let offlineHomeOk = false;
      try {
        await page.reload({ waitUntil: 'load', timeout: 20000 });
        await waitControlled(page, 8000);
        offlineHomeOk = await waitHomeReady(page, 10000) > 0 && (await page.evaluate(() => window.__PAGE_BUILD__)) === 'v1';
      } catch (e) { offlineHomeOk = false; }
      check('A2 断网状态下旧版离线首页仍可刷新使用', offlineHomeOk);
      await ctx.setOffline(false);
      await sleep(250);

      // 发布 V2，但新版本安装期间必需资源下载 500：原子安装失败，旧版本继续服务
      swState.active = 1;
      swState.faults['/vendor/purify.min.js'] = 500;
      const swHitsBefore = swState.hits['/sw.js'] || 0;
      await triggerUpdate(page);
      let failedInstall = null;
      for (let i = 0; i < 40; i++) {
        await sleep(150);
        failedInstall = await page.evaluate(async () => {
          const r = await navigator.serviceWorker.getRegistration();
          return {
            caches: await caches.keys(),
            installing: !!r.installing,
            waiting: !!r.waiting,
            active: !!r.active,
            build: window.__PAGE_BUILD__,
            banner: (() => { const b = document.querySelector('#appUpdateBanner'); return !!b && !b.hidden; })()
          };
        });
        const probed = (swState.hits['/sw.js'] || 0) > swHitsBefore;
        const oldOnly = failedInstall.caches.some(n => n.indexOf(V1_VERSION) !== -1) &&
          !failedInstall.caches.some(n => n.indexOf(SW_VERSION) !== -1);
        if (probed && !failedInstall.installing && !failedInstall.waiting && oldOnly) break;
      }
      check('A2 新版安装失败：失败版本缓存清理、旧版本缓存与页面保留',
        failedInstall && failedInstall.caches.some(n => n.indexOf(V1_VERSION) !== -1) &&
        !failedInstall.caches.some(n => n.indexOf(SW_VERSION) !== -1) &&
        !failedInstall.installing && !failedInstall.waiting && failedInstall.active && failedInstall.build === 'v1',
        JSON.stringify(failedInstall).slice(0, 260));

      // 安装失败但服务器已是新版：旧页面请求延迟模块也必须拒绝混版
      await sleep(300);
      await setHash(page, '#/tech', 700);
      const failedWindowTech = await page.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          build: window.__PAGE_BUILD__,
          mark: window.__LAZY_MARK_TECH__ || null,
          loaded: typeof window.TechNavigation !== 'undefined',
          bannerVisible: !!b && !b.hidden,
          reason: b ? b.dataset.reason : ''
        };
      });
      check('A2 新版本安装失败窗口期旧页面延迟模块被版本隔离（不静默取新资源）',
        failedWindowTech.build === 'v1' && failedWindowTech.mark !== 'v2' && !failedWindowTech.loaded &&
        failedWindowTech.bannerVisible && failedWindowTech.reason === 'version-mismatch',
        JSON.stringify(failedWindowTech));
      await setHash(page, '#/', 500);
      check('A2 失败窗口期后旧页面仍能恢复首页导航', await waitHomeReady(page, 8000) > 0);

      // 故障恢复后重新升级成功
      delete swState.faults['/vendor/purify.min.js'];
      const changedP = page.evaluate(() => new Promise(resolve => {
        if (!navigator.serviceWorker) return resolve(false);
        let done = false;
        const finish = v => { if (done) return; done = true; navigator.serviceWorker.removeEventListener('controllerchange', onC); resolve(v); };
        const onC = () => finish(true);
        navigator.serviceWorker.addEventListener('controllerchange', onC);
        setTimeout(() => finish(false), 15000);
      }));
      await triggerUpdate(page);
      const changed = await changedP;
      const recoveredCaches = await waitCacheState(page, ns => ns.some(n => n.indexOf(SW_VERSION) !== -1) && !ns.some(n => n.indexOf(V1_VERSION) !== -1), 15000);
      check('A2 故障恢复后重试升级成功并清理旧缓存',
        changed && recoveredCaches.ok, recoveredCaches.names.join(','));
      await page.reload({ waitUntil: 'load', timeout: 30000 });
      await waitControlled(page);
      await waitHomeReady(page);
      await setHash(page, '#/tech', 1100);
      const recoveredTech = await page.evaluate(() => ({
        build: window.__PAGE_BUILD__,
        mark: window.__LAZY_MARK_TECH__ || null,
        loaded: typeof window.TechNavigation !== 'undefined',
        bannerVisible: (() => { const b = document.querySelector('#appUpdateBanner'); return !!b && !b.hidden; })()
      }));
      check('A2 恢复后刷新进入 V2，延迟模块与离线恢复路径正常',
        recoveredTech.build === 'v2' && recoveredTech.mark === 'v2' && recoveredTech.loaded && !recoveredTech.bannerVisible,
        JSON.stringify(recoveredTech));
      check('A2 失败/离线/恢复阶段无未捕获页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ============================================================ A2b SW 回收重启后的版本一致性
    {
      swState.active = 0; swState.faults = {}; swState.override = {}; delete swState.delay['/sw.js'];
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e.message || e)));
      await page.goto(swBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const controlled = await waitControlled(page);
      await waitHomeReady(page);
      await sleep(600);
      await page.evaluate(() => { window.__R10R1_STAMP__ = 'v1-no-reload'; });
      const persistedBefore = await page.evaluate(async (ver) => {
        const cache = await caches.open('blog-' + ver);
        const keys = await cache.keys();
        const metaReq = keys.find(r => r.url.indexOf('__m5a_legacy_clients__') !== -1);
        if (!metaReq) return null;
        const resp = await cache.match(metaReq);
        return resp ? await resp.json() : null;
      }, V1_VERSION);
      const persistedVerCount = persistedBefore && persistedBefore.versions && typeof persistedBefore.versions === 'object'
        ? Object.keys(persistedBefore.versions).length : 0;
      check('A2b V1 页面被接管并写入新对象格式版本元数据',
        controlled && persistedBefore && !Array.isArray(persistedBefore) &&
        Array.isArray(persistedBefore.legacy) && persistedVerCount >= 1,
        JSON.stringify(persistedBefore));

      // 监听 CDP 确认 Worker 真实进入 stopped 状态（证明是真实终止与重启而非仅刷新）
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('ServiceWorker.enable');
      const stopEvents = [];
      cdp.on('ServiceWorker.workerVersionUpdated', (ev) => {
        (ev.versions || []).forEach(v => {
          if (v.runningStatus === 'stopped') stopEvents.push(v.versionId);
        });
      });
      const waitStopped = async (prevCount, timeoutMs = 6000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (stopEvents.length > prevCount) return true;
          await sleep(80);
        }
        return false;
      };

      const stopMark1 = stopEvents.length;
      await cdp.send('ServiceWorker.stopAllWorkers');
      const stopped1 = await waitStopped(stopMark1);
      await sleep(250);
      check('A2b 第一次 CDP stopAllWorkers 确实终止 Worker', stopped1, 'stopEvents=' + stopEvents.length);

      // 路径 1：持久化恢复 — 服务器切到 V2 但注入必需资源 500（新 SW 无法安装，仍由旧 SW 重启后服务）
      swState.active = 1;
      swState.faults['/vendor/purify.min.js'] = 500;
      await setHash(page, '#/tech', 900);
      const afterRestartTech = await page.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          build: window.__PAGE_BUILD__,
          stamp: window.__R10R1_STAMP__ || null,
          mark: window.__LAZY_MARK_TECH__ || null,
          loaded: typeof window.TechNavigation !== 'undefined',
          bannerVisible: !!b && !b.hidden,
          reason: b ? b.dataset.reason : ''
        };
      });
      check('A2b 路径1：SW 重启后持久化记录阻断旧页面 #/tech 混入 V2（未重载）',
        afterRestartTech.build === 'v1' && afterRestartTech.stamp === 'v1-no-reload' &&
        afterRestartTech.mark !== 'v2' && !afterRestartTech.loaded &&
        afterRestartTech.bannerVisible && afterRestartTech.reason === 'version-mismatch',
        JSON.stringify(afterRestartTech));

      // 路径 2：按需探测兜底 — 清除 __m5a_legacy_clients__ 并再次终止 Worker
      await setHash(page, '#/', 400);
      await page.evaluate(async (ver) => {
        const cache = await caches.open('blog-' + ver);
        const keys = await cache.keys();
        for (const req of keys) {
          if (req.url.indexOf('__m5a_legacy_clients__') !== -1) {
            await cache.delete(req);
          }
        }
      }, V1_VERSION);
      const stopMark2 = stopEvents.length;
      await cdp.send('ServiceWorker.stopAllWorkers');
      const stopped2 = await waitStopped(stopMark2);
      await sleep(250);
      check('A2b 第二次 CDP stopAllWorkers 确实终止 Worker', stopped2, 'stopEvents=' + stopEvents.length);

      await setHash(page, '#/lab/robot-2r', 900);
      const afterMetaClearLab = await page.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          build: window.__PAGE_BUILD__,
          stamp: window.__R10R1_STAMP__ || null,
          mark: window.__LAZY_MARK_LAB__ || null,
          loaded: typeof window.RobotKinematics !== 'undefined',
          bannerVisible: !!b && !b.hidden,
          reason: b ? b.dataset.reason : ''
        };
      });
      check('A2b 路径2：清除持久化元数据并重启 SW 后按需探测仍阻断 V2 混版（未重载）',
        afterMetaClearLab.build === 'v1' && afterMetaClearLab.stamp === 'v1-no-reload' &&
        afterMetaClearLab.mark !== 'v2' && !afterMetaClearLab.loaded &&
        afterMetaClearLab.bannerVisible && afterMetaClearLab.reason === 'version-mismatch',
        JSON.stringify(afterMetaClearLab));

      // 路径 3：恢复 V1 + SW 重启 + 离线状态 -> 已缓存首页仍正常打开且无 503
      delete swState.faults['/vendor/purify.min.js'];
      swState.active = 0;
      const offline503 = [];
      const onResp = (r) => { if (r.status() === 503) offline503.push(r.url()); };
      page.on('response', onResp);
      await setHash(page, '#/', 200);
      await ctx.setOffline(true);
      const stopMark3 = stopEvents.length;
      await cdp.send('ServiceWorker.stopAllWorkers');
      const stopped3 = await waitStopped(stopMark3);
      await sleep(250);
      let offlineOk = false;
      let offlineCards = 0;
      let offlineErr = '';
      try {
        await page.goto(swBase + PREFIX + '/', { waitUntil: 'load', timeout: 20000 });
        offlineCards = await waitHomeReady(page, 10000);
        offlineOk = stopped3 && offlineCards > 0 && offline503.length === 0;
      } catch (e) { offlineErr = String(e && e.message || e); offlineOk = false; }
      check('A2b 路径3：SW 重启后离线访问已缓存首页成功且无 503', offlineOk,
        JSON.stringify({ stopped3, offlineCards, errors503: offline503.length, err: offlineErr }));
      await ctx.setOffline(false);

      // 路径 4：在线 V1 + /sw.js 探测延迟 4500ms（> 3000ms 超时）-> 懒加载仍可在有界时间内完成且无永久 503
      offline503.length = 0;
      swState.delay['/sw.js'] = 4500;
      const t0Probe = Date.now();
      await setHash(page, '#/courses', 1200);
      await page.waitForFunction(() => typeof window.__LAZY_MARK_COURSES__ === 'string', null, { timeout: 6000 }).catch(() => {});
      const probeElapsed = Date.now() - t0Probe;
      const coursesState = await page.evaluate(() => {
        const b = document.querySelector('#appUpdateBanner');
        return {
          mark: window.__LAZY_MARK_COURSES__ || null,
          bannerVisible: !!b && !b.hidden,
          reason: b ? b.dataset.reason : ''
        };
      });
      check('A2b 路径4：/sw.js 探测超时（4500ms）后懒加载正常完成且无 503',
        coursesState.mark === 'v1' && offline503.length === 0 && probeElapsed < 5800 &&
        !(coursesState.bannerVisible && coursesState.reason === 'version-mismatch'),
        JSON.stringify({ ...coursesState, probeElapsed, errors503: offline503.length }));

      page.off('response', onResp);
      delete swState.delay['/sw.js'];
      swState.active = 0;
      check('A2b SW 重启回归阶段无未捕获页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ============================================================ B 路由安全解码
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e.message || e)));
      await page.goto(appBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      await waitHomeReady(page);
      const decodeProbe = await page.evaluate(() => {
        const f = window.safeDecodeURIComponent;
        if (typeof f !== 'function') return { has: false };
        return {
          has: true,
          cn: f('%E4%B8%AD%E6%96%87', 'FAIL'),
          ascii: f('abc-123', 'FAIL'),
          emoji: f('%F0%9F%9A%80', 'FAIL'),
          lonePercent: f('%', 'FAIL'),
          badUtf8: f('%E0%A4%A', 'FAIL'),
          badHex: f('%ZZ', 'FAIL'),
          doubleEncodedOnce: f('%252F', 'FAIL'),
          slash: f('%2F', 'FAIL'),
          empty: f(null, 'FAIL')
        };
      });
      check('B1 统一安全解码入口存在并覆盖英文/中文/Unicode/单独 %/不完整/非法 UTF-8/双重编码',
        decodeProbe.has && decodeProbe.cn === '中文' && decodeProbe.ascii === 'abc-123' && decodeProbe.emoji === '🚀' &&
        decodeProbe.lonePercent === 'FAIL' && decodeProbe.badUtf8 === 'FAIL' && decodeProbe.badHex === 'FAIL' &&
        decodeProbe.doubleEncodedOnce === '%2F' && decodeProbe.slash === '/' && decodeProbe.empty === 'FAIL',
        JSON.stringify(decodeProbe));

      // 先进入课程列表，让课程数据就绪（复现审查发现的 updateMeta 未捕获路径）
      await setHash(page, '#/courses', 1100);
      await page.waitForFunction(() => typeof COURSES !== 'undefined', null, { timeout: 15000 }).catch(() => {});
      const samples = await page.evaluate(() => {
        const posts = typeof getAllPosts === 'function' ? getAllPosts() : [];
        const tags = [];
        posts.forEach(p => (p.tags || []).forEach(t => { if (tags.indexOf(t) === -1) tags.push(t); }));
        const cnTag = tags.find(t => /[\u4e00-\u9fff]/.test(t)) || tags[0] || '中文';
        const course = (typeof COURSES !== 'undefined' && COURSES[0]) || null;
        return {
          tag: cnTag,
          courseId: course ? course.id : '',
          courseTitle: course ? course.title : '',
          postId: posts.length ? posts[0].id : ''
        };
      });
      check('B1 路由测试样本准备成功', !!samples.tag && !!samples.courseId && !!samples.postId, JSON.stringify(samples).slice(0, 160));

      // 正常英文 / 中文 / Unicode 路由
      await setHash(page, '#/course/' + encodeURIComponent(samples.courseId), 900);
      const validCourse = await page.evaluate(() => ({
        detail: !!document.querySelector('.course-detail'),
        text: (document.getElementById('app').innerText || '').slice(0, 120)
      }));
      check('B2 正常课程路由（含编码 ID）可渲染', validCourse.detail && !/页面渲染出错/.test(validCourse.text), JSON.stringify(validCourse).slice(0, 140));

      await setHash(page, '#/tags/' + encodeURIComponent(samples.tag), 800);
      const validTag = await page.evaluate(tag => ({
        text: (document.getElementById('app').innerText || ''),
        bad: /页面渲染出错|URI malformed/.test(document.getElementById('app').innerText || '')
      }), samples.tag);
      check('B2 正常中文/Unicode 标签路由可渲染', validTag.text.indexOf(samples.tag) !== -1 && !validTag.bad, samples.tag);

      await setHash(page, '#/post/' + encodeURIComponent(samples.postId), 1000);
      await page.waitForFunction(() => {
        const b = document.querySelector('#app .article-detail-body');
        return !!b && b.textContent.trim().length > 100;
      }, null, { timeout: 15000 }).catch(() => {});
      const validPost = await page.evaluate(() => ({
        body: (document.querySelector('#app .article-detail-body') || {}).textContent || '',
        bad: /页面渲染出错|URI malformed/.test(document.getElementById('app').innerText || '')
      }));
      check('B2 正常文章深链渲染且不报错', validPost.body.trim().length > 100 && !validPost.bad, validPost.body.length);

      // 非法编码与不存在 ID：逐一验证受控状态与零未捕获异常
      const badRoutes = [
        ['课程-单独%', '#/course/%'],
        ['课程-非法UTF8', '#/course/%E0%A4%A'],
        ['课程-非法hex', '#/course/%ZZ'],
        ['课程-双重编码不存在', '#/course/%252F'],
        ['课程-不存在ID', '#/course/m5a-course-does-not-exist'],
        ['标签-非法编码', '#/tags/%E0%A4%A'],
        ['标签-单独%', '#/tags/%'],
        ['代码库-非法编码', '#/codelib/%E0%A4%A'],
        ['项目-非法编码', '#/project/%E0%A4%A'],
        ['编辑器-非法编码', '#/editor/%E0%A4%A'],
        ['文章-非法编码', '#/post/%E0%A4%A'],
        ['文章-不存在ID', '#/post/m5a-post-does-not-exist'],
        ['论文-不存在ID', '#/papers?kind=paper&target=m5a-paper-does-not-exist']
      ];
      let badFailures = [];
      for (const [name, route] of badRoutes) {
        const before = errors.length;
        await setHash(page, route, 520);
        const st = await page.evaluate(() => {
          const appEl = document.getElementById('app');
          return { text: (appEl ? appEl.innerText : '').slice(0, 260), htmlLen: appEl ? appEl.innerHTML.length : 0 };
        });
        const newErrors = errors.slice(before);
        const controlled = st.htmlLen > 0 && ![ /页面渲染出错/, /URI malformed/ ].some(re => re.test(st.text));
        const stateLike = /不存在|未找到|没有找到|找不到|链接无效|加载失败/.test(st.text) || route.indexOf('/papers?') !== -1;
        if (newErrors.length || !controlled || !stateLike) {
          badFailures.push({ name, route, newErrors, text: st.text.slice(0, 120) });
        }
      }
      check('B3 非法编码/不存在 ID 全部进入受控状态且无未捕获异常', badFailures.length === 0, JSON.stringify(badFailures).slice(0, 260));

      // 非法路由后知识中心可挂载，后续导航可恢复
      await setHash(page, '#/course/%E0%A4%A', 500);
      await setHash(page, '#/knowledge', 900);
      const kmMount = await page.evaluate(() => ({
        km: !!document.querySelector('.km-page'),
        text: (document.getElementById('app').innerText || '').slice(0, 80)
      }));
      check('B4 非法课程编码后知识中心正常挂载', kmMount.km, JSON.stringify(kmMount).slice(0, 120));

      // 浏览器前进/后退与直接深链接
      await page.goto(appBase + PREFIX + '/#/course/%E0%A4%A', { waitUntil: 'load', timeout: 30000 });
      await sleep(600);
      const deep = await page.evaluate(() => ({
        text: (document.getElementById('app').innerText || '').slice(0, 160),
        bad: /页面渲染出错|URI malformed/.test(document.getElementById('app').innerText || '')
      }));
      check('B5 非法路由直接深链接为受控错误页', deep.text.length > 0 && !deep.bad, deep.text.slice(0, 80));
      await setHash(page, '#/tags/' + encodeURIComponent(samples.tag), 800);
      const afterInvalidTag = await page.evaluate(tag => (document.getElementById('app').innerText || '').indexOf(tag) !== -1, samples.tag);
      check('B5 非法路由后可恢复正常导航', afterInvalidTag);
      await page.goBack();
      await sleep(600);
      const backState = await page.evaluate(() => ({
        hash: location.hash,
        text: (document.getElementById('app').innerText || '').slice(0, 140),
        bad: /页面渲染出错|URI malformed/.test(document.getElementById('app').innerText || '')
      }));
      check('B5 浏览器后退回非法路由仍受控不崩', backState.hash === '#/course/%E0%A4%A' && !backState.bad && backState.text.length > 0, backState.hash);
      await page.goForward();
      await sleep(700);
      const forwardOk = await page.evaluate(tag => (document.getElementById('app').innerText || '').indexOf(tag) !== -1, samples.tag);
      check('B5 浏览器前进恢复正常路由', forwardOk);

      // 不通过全局吞异常掩盖真实程序错误
      const beforeProbe = errors.length;
      await page.evaluate(() => { setTimeout(() => { throw new Error('m5a-uncaught-probe'); }, 0); });
      await sleep(250);
      check('B6 不存在全局吞错：真实未捕获异常仍暴露给页面错误通道',
        errors.slice(beforeProbe).some(e => e.indexOf('m5a-uncaught-probe') !== -1), errors.slice(-2).join(' | '));
      // 恢复导航并做正常功能回归
      await setHash(page, '#/', 700);
      const homeCards = await waitHomeReady(page, 10000);
      check('B7 正常功能回归：首页渲染文章卡片', EXPECTED_POSTS > 0 && homeCards === EXPECTED_POSTS, homeCards + ' / ' + EXPECTED_POSTS);
      await setHash(page, '#/post/' + encodeURIComponent(samples.postId), 1200);
      await page.waitForFunction(() => {
        const b = document.querySelector('#app .article-detail-body');
        return !!b && b.textContent.trim().length > 200;
      }, null, { timeout: 15000 }).catch(() => {});
      const bodyLen = await page.evaluate(() => ((document.querySelector('#app .article-detail-body') || {}).textContent || '').trim().length);
      check('B7 正常功能回归：文章正文可读', bodyLen > 200, bodyLen);
      await setHash(page, '#/papers', 1200);
      await page.waitForFunction(() => document.querySelectorAll('.paper-card').length > 0, null, { timeout: 15000 }).catch(() => {});
      const paperCount = await page.evaluate(() => document.querySelectorAll('.paper-card').length);
      check('B7 正常功能回归：论文页可渲染', paperCount > 0, paperCount);
      check('B7 路由阶段除故意探针外无其他未捕获错误',
        errors.filter(e => e.indexOf('m5a-uncaught-probe') === -1).length === 0,
        errors.filter(e => e.indexOf('m5a-uncaught-probe') === -1).slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ============================================================ C 外部链接协议安全
    {
      const items = [
        { id: 'p-https', title: 'M5A HTTPS Safe', authors: 'A', type: 'journalArticle', date: '2026-01-01', venue: 'Venue', abstract: 'safe', url: 'https://example.com/paper-safe', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-doi', title: 'M5A DOI Link', authors: 'A', type: 'journalArticle', date: '2026-01-02', venue: 'Venue', abstract: 'doi', url: 'https://doi.org/10.1000/m5a.test', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-http', title: 'M5A HTTP Safe', authors: 'A', type: 'journalArticle', date: '2026-01-03', venue: 'Venue', abstract: 'http', url: 'http://example.org/paper-http', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-upper', title: 'M5A Upper HTTPS', authors: 'A', type: 'journalArticle', date: '2026-01-04', venue: 'Venue', abstract: 'upper', url: 'HTTPS://example.org/paper-upper', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-trim', title: 'M5A Trim Safe', authors: 'A', type: 'journalArticle', date: '2026-01-05', venue: 'Venue', abstract: 'trim', url: '  https://example.com/trim  ', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-js', title: 'M5A Evil JavaScript', authors: 'A', type: 'journalArticle', date: '2026-01-06', venue: 'Venue', abstract: 'x', url: 'javascript:window.__pwned=1', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-js-mixed', title: 'M5A Evil Mixed Case', authors: 'A', type: 'journalArticle', date: '2026-01-07', venue: 'Venue', abstract: 'x', url: '  JaVaScRiPt:window.__pwned=2', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-data', title: 'M5A Evil Data', authors: 'A', type: 'journalArticle', date: '2026-01-08', venue: 'Venue', abstract: 'x', url: 'data:text/html,<script>window.__pwned=3</script>', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-vb', title: 'M5A Evil VBScript', authors: 'A', type: 'journalArticle', date: '2026-01-09', venue: 'Venue', abstract: 'x', url: 'vbscript:msgbox(1)', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-tab', title: 'M5A Evil Tab', authors: 'A', type: 'journalArticle', date: '2026-01-10', venue: 'Venue', abstract: 'x', url: 'java\tscript:alert(1)', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-ctrl', title: 'M5A Evil Control', authors: 'A', type: 'journalArticle', date: '2026-01-11', venue: 'Venue', abstract: 'x', url: '\u0001https://example.com/ctrl', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-nul', title: 'M5A Evil NUL', authors: 'A', type: 'journalArticle', date: '2026-01-12', venue: 'Venue', abstract: 'x', url: 'https://example.com/\u0000bad', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-slash', title: 'M5A Evil Backslash', authors: 'A', type: 'journalArticle', date: '2026-01-13', venue: 'Venue', abstract: 'x', url: 'https://example.com\\@evil.test', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-enc', title: 'M5A Evil Encoded', authors: 'A', type: 'journalArticle', date: '2026-01-14', venue: 'Venue', abstract: 'x', url: '%6aavascript:alert(1)', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-ftp', title: 'M5A Evil FTP', authors: 'A', type: 'journalArticle', date: '2026-01-15', venue: 'Venue', abstract: 'x', url: 'ftp://example.com/file', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-rel', title: 'M5A Evil Protocol Relative', authors: 'A', type: 'journalArticle', date: '2026-01-16', venue: 'Venue', abstract: 'x', url: '//example.com/file', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-empty', title: 'M5A Empty URL', authors: 'A', type: 'journalArticle', date: '2026-01-17', venue: 'Venue', abstract: 'x', url: '', category: 'M5A Test', collections: ['M5A Test'] },
        { id: 'p-bad', title: 'M5A Invalid URL', authors: 'A', type: 'journalArticle', date: '2026-01-18', venue: 'Venue', abstract: 'x', url: 'not a url', category: 'M5A Test', collections: ['M5A Test'] }
      ];
      const counts = {};
      for (const p of items) {
        if (!counts[p.category]) counts[p.category] = { count: 0, types: ['preprint'] };
        counts[p.category].count++;
      }
      appState.overrides['/js/papers.js'] = 'const PAPERS=' + JSON.stringify(items) + ';\n' +
        'const PAPER_CATEGORIES=' + JSON.stringify(counts) + ';\n' +
        'const LEARNING_MATERIALS=[];\nconst LEARN_CATEGORIES={};\n';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e.message || e)));
      await page.goto(appBase + PREFIX + '/#/papers', { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => document.querySelectorAll('.paper-card').length >= 18, null, { timeout: 15000 }).catch(() => {});
      const cards = await page.evaluate(() => Array.from(document.querySelectorAll('.paper-card')).map(card => {
        const link = card.querySelector('.paper-pdf-link');
        return {
          title: (card.querySelector('.paper-card-title') || {}).textContent || '',
          tag: link ? link.tagName : '',
          href: link && link.tagName === 'A' ? link.getAttribute('href') : null,
          target: link && link.tagName === 'A' ? link.getAttribute('target') : null,
          rel: link && link.tagName === 'A' ? link.getAttribute('rel') : null,
          cls: link ? link.className : ''
        };
      }));
      const byTitle = {};
      cards.forEach(c => { byTitle[c.title] = c; });
      const safeCases = [
        ['M5A HTTPS Safe', 'https://example.com/paper-safe'],
        ['M5A DOI Link', 'https://doi.org/10.1000/m5a.test'],
        ['M5A HTTP Safe', 'http://example.org/paper-http'],
        ['M5A Upper HTTPS', 'HTTPS://example.org/paper-upper'],
        ['M5A Trim Safe', 'https://example.com/trim']
      ];
      const safeFailures = safeCases.filter(([title, href]) => {
        const c = byTitle[title] || {};
        return c.tag !== 'A' || c.href !== href || c.target !== '_blank' || c.rel !== 'noopener';
      });
      check('C1 合法 HTTPS/HTTP/DOI/混合大小写/前导空白链接保留为安全外链（target=_blank + noopener）',
        safeFailures.length === 0, JSON.stringify(safeFailures));
      const unsafeTitles = items.filter(p => !/^(https?:\/\/|  https:\/\/|HTTPS:\/\/)/i.test(p.url) ||
        /[\u0000-\u001F\\]/.test(p.url) || /^\s/.test(p.url) || /%6[aA]/.test(p.url) ||
        (p.url.indexOf('https://') === 0 && p.url.indexOf('\u0000') !== -1));
      const unsafeCheck = cards.filter(c => !safeCases.some(s => s[0] === c.title)).map(c => ({ title: c.title, tag: c.tag, href: c.href, cls: c.cls }));
      const unsafeAnchorLeaks = unsafeCheck.filter(c => c.tag === 'A' || c.href);
      check('C2 javascript:/data:/vbscript:/控制字符/编码变体等不安全论文链接降级为不可点击文本',
        unsafeCheck.length >= 10 && unsafeAnchorLeaks.length === 0,
        JSON.stringify(unsafeAnchorLeaks).slice(0, 220));
      const domUnsafe = await page.evaluate(() => Array.from(document.querySelectorAll('.paper-pdf-link')).filter(el => {
        if (el.tagName !== 'A') return false;
        const href = el.getAttribute('href') || '';
        return /^(javascript|data|vbscript):/i.test(href.replace(/[\u0000-\u0020]/g, ''));
      }).length);
      check('C2 论文页 DOM 中不存在可执行的不安全协议锚点', domUnsafe === 0, domUnsafe);

      // safeExternalUrl 直接单元矩阵（同一规则的浏览器内验证）
      const urlCases = [
        ['https://example.com/a', true], ['http://example.com/a', true], ['HTTPS://EXAMPLE.COM/x', true],
        ['https://doi.org/10.1000/abc', true], ['  https://example.com/trim  ', true],
        ['javascript:alert(1)', false], ['JaVaScRiPt:alert(1)', false], ['data:text/html,x', false],
        ['vbscript:msgbox(1)', false], ['\u0000javascript:alert(1)', false], ['\u0001https://example.com', false],
        ['java\tscript:alert(1)', false], ['%6aavascript:alert(1)', false], ['https%3A%2F%2Fexample.com', false],
        ['https://example.com/\u0001', false], ['https://example.com\\@evil.test', false], ['ftp://example.com', false],
        ['//example.com', false], ['', false], ['not a url', false]
      ];
      const urlProbe = await page.evaluate(cases => cases.map(([u]) => {
        const out = typeof window.safeExternalUrl === 'function' ? window.safeExternalUrl(u) : 'MISSING';
        return { input: JSON.stringify(u), out: out };
      }), urlCases);
      const urlFailures = urlCases.filter(([u, ok], i) => {
        const out = urlProbe[i].out;
        return ok ? out !== '' : out !== '';
      });
      const urlOk = urlCases.every(([u, expect], i) => {
        const out = urlProbe[i].out;
        if (expect) return out === u.trim();
        return out === '';
      });
      check('C3 safeExternalUrl 白名单规则覆盖协议大小写/前导空白/控制字符/编码变体/空值/非法 URL',
        urlOk, JSON.stringify(urlProbe.filter((r, i) => urlCases[i][1] !== (r.out === urlCases[i][0].trim()))).slice(0, 220));

      // 站内相对链接与目标属性：link-card 与项目链接区分内外链
      await setHash(page, '#/links', 700);
      const linkCards = await page.evaluate(() => Array.from(document.querySelectorAll('.link-card')).map(a => ({
        tag: a.tagName, href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel')
      })));
      const internal = linkCards.filter(c => (c.href || '').indexOf('#/') === 0);
      const external = linkCards.filter(c => /^https?:\/\//i.test(c.href || ''));
      check('C4 站内相对链接不加 target，外部链接 target=_blank 且 rel=noopener',
        internal.length > 0 && internal.every(c => c.tag === 'A' && c.target === null) &&
        external.length > 0 && external.every(c => c.tag === 'A' && c.target === '_blank' && c.rel === 'noopener'),
        JSON.stringify(linkCards).slice(0, 220));
      check('C5 外部链接阶段无页面异常且未执行不安全脚本',
        errors.length === 0 && await page.evaluate(() => typeof window.__pwned === 'undefined'),
        errors.slice(0, 2).join(' | '));
      await ctx.close();
      delete appState.overrides['/js/papers.js'];
    }

    // ============================================================ D 离线兜底首页路径
    {
      // D1 项目子路径 /blog 部署
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      await page.goto(appBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
      const controlled = await waitControlled(page);
      await waitHomeReady(page);
      await waitCacheState(page, ns => ns.some(n => n.indexOf(SW_VERSION) !== -1), 15000);
      await sleep(900);
      await ctx.setOffline(true);
      let nestedOk = true;
      try { await page.goto(appBase + PREFIX + '/posts/m5a-offline-unknown.html', { waitUntil: 'load', timeout: 15000 }); }
      catch (e) { nestedOk = false; try { /* 某些浏览器离线导航仍渲染 SW 503 响应 */ } catch (x) {} }
      await sleep(350);
      const nested = await page.evaluate(() => {
        const a = document.querySelector('a[data-offline-home]') || document.querySelector('a');
        return {
          offline: document.body ? document.body.dataset.offline : null,
          href: a ? a.getAttribute('href') : null,
          resolved: a ? a.href : null,
          text: document.body ? (document.body.innerText || '').slice(0, 100) : ''
        };
      }).catch(e => ({ error: String(e && e.message || e) }));
      const nestedPath = nested.resolved ? new URL(nested.resolved).pathname : '';
      check('D1 /blog 项目子路径离线嵌套路由兜底页返回 scope 根 /blog/（非 posts/）',
        nestedOk && nested.offline === '1' && nested.href === '/blog/' && nestedPath === '/blog/',
        JSON.stringify(nested).slice(0, 180));
      let clickHomeOk = false;
      try {
        await Promise.all([
          page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => {}),
          page.click('a[data-offline-home]')
        ]);
        await waitHomeReady(page, 12000);
        clickHomeOk = (await page.evaluate(() => document.querySelectorAll('#app .article-card').length)) > 0 &&
          (await page.evaluate(() => !document.body.dataset.offline));
      } catch (e) { clickHomeOk = false; }
      check('D1 离线兜底页点击返回首页可打开缓存首页', clickHomeOk);

      // Chromium/Playwright 在导航到 SW 503 兜底文档后可能不再对下一次文档导航应用 offline emulation；
      // 重新设置 offline=true 以保持后续断言确实处于离线状态（不改变断言语义）。
      await ctx.setOffline(false);
      await ctx.setOffline(true);
      await page.goto(appBase + PREFIX + '/notes/m5a-offline-note.html', { waitUntil: 'load', timeout: 15000 }).catch(() => {});
      const noteOff = await page.evaluate(() => {
        const a = document.querySelector('a[data-offline-home]') || document.querySelector('a');
        return { offline: document.body ? document.body.dataset.offline : null, href: a ? a.getAttribute('href') : null, resolved: a ? a.href : null };
      }).catch(e => ({ error: String(e && e.message || e) }));
      check('D1 notes/ 静态页面离线兜底同样返回 scope 根',
        noteOff.offline === '1' && noteOff.href === '/blog/' && new URL(noteOff.resolved).pathname === '/blog/',
        JSON.stringify(noteOff));

      // SPA hash 深链接离线：/blog/ 缓存外壳可直接打开 hash 路由
      await ctx.setOffline(false);
      await ctx.setOffline(true);
      const spa = await ctx.newPage();
      let spaOk = false;
      try {
        await spa.goto(appBase + PREFIX + '/#/courses', { waitUntil: 'load', timeout: 15000 });
        await spa.waitForFunction(() => !!window.__APP_VERSION__ && !!document.getElementById('app') && document.getElementById('app').innerHTML.length > 20, null, { timeout: 10000 }).catch(() => {});
        spaOk = await spa.evaluate(() => !document.body.dataset.offline && !!window.__APP_VERSION__ && (document.getElementById('app').innerText || '').length > 10);
      } catch (e) { spaOk = false; }
      check('D1 SPA hash 深链接在离线状态下可加载缓存外壳', spaOk);
      await spa.close();
      await ctx.setOffline(false);
      await ctx.close();

      // D2 根目录部署（scope=/）
      const rootPair = createServer(ROOT, '/');
      rootServer = rootPair.server;
      rootPort = await listen(rootServer, 0);
      const rootBase = 'http://127.0.0.1:' + rootPort;
      const rctx = await browser.newContext({ serviceWorkers: 'allow' });
      const rpage = await rctx.newPage();
      await rpage.goto(rootBase + '/', { waitUntil: 'load', timeout: 60000 });
      const rc = await waitControlled(rpage);
      await waitHomeReady(rpage);
      await waitCacheState(rpage, ns => ns.some(n => n.indexOf(SW_VERSION) !== -1), 15000);
      await sleep(800);
      await rctx.setOffline(true);
      let rootNavOk = true;
      try { await rpage.goto(rootBase + '/posts/m5a-offline-root.html', { waitUntil: 'load', timeout: 15000 }); }
      catch (e) { rootNavOk = false; }
      await sleep(350);
      const rootOff = await rpage.evaluate(() => {
        const a = document.querySelector('a[data-offline-home]') || document.querySelector('a');
        return {
          offline: document.body ? document.body.dataset.offline : null,
          href: a ? a.getAttribute('href') : null,
          resolved: a ? a.href : null,
          hardcoded: /github\.io|eric[zZ]hao/i.test((a ? a.href : '') + '')
        };
      }).catch(e => ({ error: String(e && e.message || e) }));
      check('D2 根目录部署离线嵌套路由兜底页返回 /，不硬编码个人 Pages 域名',
        rc && rootNavOk && rootOff.offline === '1' && rootOff.href === '/' &&
        new URL(rootOff.resolved).pathname === '/' && !rootOff.hardcoded,
        JSON.stringify(rootOff));
      let rootHomeOk = false;
      try {
        await Promise.all([
          rpage.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => {}),
          rpage.click('a[data-offline-home]')
        ]);
        await waitHomeReady(rpage, 10000);
        rootHomeOk = (await rpage.evaluate(() => document.querySelectorAll('#app .article-card').length)) > 0;
      } catch (e) { rootHomeOk = false; }
      check('D2 根目录部署离线点击返回首页可打开缓存首页', rootHomeOk);
      await rctx.setOffline(false);
      await rctx.close();
    }
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (rootServer) rootServer.close(); } catch (e) {}
    try { appServer.close(); } catch (e) {}
    try { switchServer.close(); } catch (e) {}
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }

  const failed = checks.filter(c => !c.ok);
  console.log('\n共 ' + checks.length + ' 项，PASS ' + (checks.length - failed.length) + '，FAIL ' + failed.length);
  if (failed.length) {
    console.log('失败项：');
    failed.forEach(f => console.log(' - ' + f.name + (f.detail ? ' :: ' + f.detail : '')));
    process.exit(1);
  }
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(1); });