#!/usr/bin/env node
'use strict';
// M5B 前端安全正式专项：动态执行消除、严格 CSP 生效、DOM 恶意输入净化与离线兜底。
// 所有运行时断言都在真实 Chromium 中验证「恶意代码没有执行」，而不是只检查策略字符串。
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');
const { createCspServer, listen: listenCsp } = require('./helpers/csp-server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const EXECUTABLE = process.env.PW_EXECUTABLE || '';
const launchOpts = { headless: true };
if (EXECUTABLE) launchOpts.executablePath = EXECUTABLE;
else if (CHANNEL !== 'chromium') launchOpts.channel = CHANNEL;

const EXPECTED_CSP = "default-src 'self'; script-src 'self' https://giscus.app; style-src 'self' https://giscus.app; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-src https://giscus.app; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'";

const checks = [];
function check(name, cond, detail) {
  checks.push({ name, ok: !!cond, detail: detail == null ? '' : String(detail) });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail != null && detail !== '' ? '  (' + String(detail).slice(0, 300) + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const COLLECTOR = `(() => {
  window.__m5bCspEvents = window.__m5bCspEvents || [];
  const record = function (e) {
    window.__m5bCspEvents.push({
      violatedDirective: e.violatedDirective || '',
      effectiveDirective: e.effectiveDirective || '',
      blockedURI: e.blockedURI || '',
      disposition: e.disposition || '',
      sample: (e.sample || '').slice(0, 120),
      documentURI: e.documentURI || ''
    });
  };
  document.addEventListener('securitypolicyviolation', record);
  window.__m5bReadCspEvents = function () { return window.__m5bCspEvents.slice(); };
  window.__m5bClearCspEvents = function () { window.__m5bCspEvents.length = 0; };
})();`;

async function newContext(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ serviceWorkers: 'allow' }, opts || {}));
  await ctx.addInitScript(COLLECTOR);
  return ctx;
}

async function getEvents(page) {
  return page.evaluate(() => (window.__m5bReadCspEvents ? window.__m5bReadCspEvents() : [])).catch(() => []);
}
async function clearEvents(page) {
  await page.evaluate(() => { if (window.__m5bClearCspEvents) window.__m5bClearCspEvents(); }).catch(() => {});
}
function hasDirective(events, prefix) {
  return events.some(e => String(e.effectiveDirective || e.violatedDirective || '').indexOf(prefix) === 0);
}
function postId() {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/static-post-pages.json'), 'utf8'));
  return (d.posts && d.posts[0] && d.posts[0].id) || 'smart-manufacturing-joint-simulation-case';
}

(async () => {
  const browser = await chromium.launch(launchOpts);
  const appPair = createServer(ROOT, PREFIX);
  const appServer = appPair.server;
  const appState = appPair.state;
  const appPort = await listen(appServer, 0);
  const appBase = 'http://127.0.0.1:' + appPort + PREFIX;
  appState.files = appState.files || {};
  const injPair = createServer(ROOT, PREFIX);
  const injServer = injPair.server;
  const injState = injPair.state;
  const injPort = await listen(injServer, 0);
  const injBase = 'http://127.0.0.1:' + injPort + PREFIX;
  injState.files = injState.files || {};
  let roServer = null;
  const PID = postId();

  try {
    // ============================================================ A. 静态治理与 CSP 策略
    const postFiles = fs.readdirSync(path.join(ROOT, 'posts')).filter(f => f.endsWith('.html')).sort();
    const noteFiles = fs.readdirSync(path.join(ROOT, 'notes')).filter(f => f.endsWith('.html')).sort();
    const htmlFiles = ['index.html', '404.html', 'notes/index.html']
      .concat(postFiles.map(f => 'posts/' + f))
      .concat(noteFiles.filter(f => f !== 'index.html').map(f => 'notes/' + f));
    const htmlBad = [];
    for (const rel of htmlFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const csp = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i.exec(src);
      if (!csp) htmlBad.push(rel + ':missing-csp');
      else if (csp[1] !== EXPECTED_CSP) htmlBad.push(rel + ':csp-mismatch');
      const scripts = src.match(/<script\b[^>]*>/gi) || [];
      for (const tag of scripts) {
        const isLd = /type=["']application\/ld\+json["']/i.test(tag);
        if (!isLd && !/\bsrc\s*=/i.test(tag)) htmlBad.push(rel + ':inline-script');
      }
      if (/<style\b/i.test(src)) htmlBad.push(rel + ':style-tag');
      const ev = /<[^>]+\son[a-z]+\s*=/i.exec(src);
      if (ev) htmlBad.push(rel + ':inline-event:' + ev[0].slice(0, 60));
      const st = /<[^>]+\sstyle\s*=/i.exec(src);
      if (st) htmlBad.push(rel + ':style-attr:' + st[0].slice(0, 60));
    }
    check('S1 全站静态 HTML 均部署同一严格 CSP meta（' + htmlFiles.length + ' 页）',
      htmlBad.length === 0, htmlBad.slice(0, 8).join(' | '));
    check('S1 静态文章页 126 篇、静态笔记页 14 篇（含索引 15 页）均已纳入扫描',
      postFiles.length === 138 && noteFiles.length === 15 && noteFiles.filter(f => f !== 'index.html').length === 14,
      'posts=' + postFiles.length + ' notes=' + noteFiles.filter(f => f !== 'index.html').length);

    check('S2 正式 CSP 含全部原则指令且无 unsafe-eval / unsafe-inline',
      EXPECTED_CSP.indexOf("default-src 'self'") !== -1 &&
      EXPECTED_CSP.indexOf("object-src 'none'") !== -1 &&
      EXPECTED_CSP.indexOf("base-uri 'self'") !== -1 &&
      EXPECTED_CSP.indexOf("form-action 'self'") !== -1 &&
      EXPECTED_CSP.indexOf("connect-src 'self'") !== -1 &&
      EXPECTED_CSP.indexOf("font-src 'self'") !== -1 &&
      EXPECTED_CSP.indexOf("img-src 'self' data: blob: https:") !== -1 &&
      EXPECTED_CSP.indexOf("frame-src https://giscus.app") !== -1 &&
      EXPECTED_CSP.indexOf("worker-src 'self'") !== -1 &&
      !/unsafe-eval|unsafe-inline/i.test(EXPECTED_CSP), EXPECTED_CSP);
    check('S2 meta CSP 未使用不支持的 frame-ancestors / report-uri / report-to / sandbox 指令',
      !/frame-ancestors|report-uri|report-to|\bsandbox\b/.test(EXPECTED_CSP));

    const firstPartyJs = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js'));
    const dynHits = [];
    for (const f of firstPartyJs) {
      const src = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      if (/\beval\s*\(/.test(src)) dynHits.push(f + ':eval');
      if (/new\s+Function\s*\(/.test(src)) dynHits.push(f + ':newFunction');
      if (/set(?:Timeout|Interval)\s*\(\s*['"]/.test(src)) dynHits.push(f + ':string-timer');
      if (/document\.write\s*\(/.test(src)) dynHits.push(f + ':document.write');
      const attrEv = /\.innerHTML\s*\+?=\s*['"`][^'"`]*\son[a-z]+\s*=/i.test(src);
      if (attrEv) dynHits.push(f + ':innerHTML-event');
    }
    check('S3 第一方生产 JS 无 eval / new Function / 字符串定时器 / document.write',
      dynHits.length === 0, dynHits.join(', ') || ('scanned=' + firstPartyJs.length));
    const appSrc = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
    check('S3 app.js 已用静态 typeof 映射替换 DATA_GLOBALS eval 探测',
      /const DATA_READY\s*=/.test(appSrc) && !/DATA_GLOBALS/.test(appSrc) && /typeof COURSES !== 'undefined'/.test(appSrc));
    check('S3 app.js 已用受限字面量解析器替换 new Function 解析 POSTS',
      /function parsePostsSource\(text\)/.test(appSrc) && !/new\s+Function\s*\(/.test(appSrc));
    const editorSrc = fs.readFileSync(path.join(ROOT, 'js/editor.js'), 'utf8');
    check('S3 editor.js 仅展示/导出代码文本，不包含动态执行入口',
      !/\beval\s*\(/.test(editorSrc) && !/new\s+Function\s*\(/.test(editorSrc) &&
      !/\sonclick=/.test(editorSrc) && !/\sstyle=/.test(editorSrc));
    const entryHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const idxScripts = (entryHtml.match(/<script\b[^>]*\bsrc="([^"]+)"/g) || []).map(s => /src="([^"]+)"/.exec(s)[1]);
    check('S4 index.html 内联 early-loader 已外置为同源脚本，仅保留非执行 JSON-LD',
      idxScripts.indexOf('js/early-loader.js') !== -1 &&
      !/<script>\s*\(function/.test(entryHtml) &&
      /<script type="application\/ld\+json">/.test(entryHtml),
      idxScripts.join(','));
    const off404 = fs.readFileSync(path.join(ROOT, '404.html'), 'utf8');
    check('S4 404.html 已外置脚本与样式并使用 /blog/ 绝对路径资源',
      /src="\/blog\/js\/404\.js"/.test(off404) && /href="\/blog\/css\/404\.css"/.test(off404) &&
      !/<script>/.test(off404) && !/<style\b/.test(off404));
    const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const offlineFn = (swSrc.match(/function offlineResponse\(\)[\s\S]*?\n}\n/) || [''])[0];
    check('S5 SW 离线兜底页使用独立严格 CSP（default-src none / style-src self）且无内联样式脚本',
      /Content-Security-Policy/.test(offlineFn) && /default-src \\'none\\'/.test(offlineFn) &&
      /style-src \\'self\\'/.test(offlineFn) && /link rel="stylesheet"/.test(offlineFn) &&
      !/<style>|<script/.test(offlineFn) && fs.existsSync(path.join(ROOT, 'css/offline.css')) &&
      /\.\/css\/offline\.css/.test(swSrc));
    check('S5 SW 预缓存包含新增首屏外部资源 css/offline.css 与 js/early-loader.js',
      /'\.\/css\/offline\.css'/.test(swSrc) && /'\.\/js\/early-loader\.js'/.test(swSrc));
    const labs = ['robot-kinematics.js', 'robot-demo.js', 'pid-simulation.js', 'pid-demo.js', 'oee-calculation.js', 'oee-demo.js',
      'spc-calculation.js', 'spc-demo.js', 'kalman-calculation.js', 'kalman-demo.js', 'path-planning.js', 'path-planning-demo.js',
      'motion-profile.js', 'motion-profile-demo.js', 'agv-scheduling.js', 'agv-scheduling-demo.js', 'hand-eye-calibration.js', 'hand-eye-calibration-demo.js'];
    check('S5 既有实验室可信脚本全部保留（未因安全加固删功能）',
      labs.every(f => fs.existsSync(path.join(ROOT, 'js', f))), 'labs=' + labs.length);

    // ============================================================ B. Report-Only 上报链路
    {
      const pair = createCspServer({
        root: ROOT, prefix: PREFIX, reportOnly: true, stripMetaCsp: true,
        policy: "default-src 'self'; script-src 'self'"
      });
      pair.state.files['/ro-fixture.html'] = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>RO</title></head><body><script>window.__roRan=1;</script><p>ro</p></body></html>';
      const server = pair.server;
      const port = await listenCsp(server, 0);
      const ctx = await newContext(browser);
      const page = await ctx.newPage();
      const resp = await page.goto('http://127.0.0.1:' + port + PREFIX + '/ro-fixture.html', { waitUntil: 'load', timeout: 30000 });
      await sleep(450);
      const events = await getEvents(page);
      const roRan = await page.evaluate(() => window.__roRan === 1);
      const reports = pair.state.reports.map(r => r['csp-report'] || r);
      check('S6 Report-Only 模式下内联脚本不被阻断，但会产生 securitypolicyviolation（disposition=report）',
        roRan && events.some(e => e.disposition === 'report' && String(e.violatedDirective).indexOf('script-src') === 0),
        JSON.stringify(events.slice(0, 2)));
      check('S6 Report-Only 违规通过 report-uri 到达服务端（可采集真实浏览器基线）',
        reports.some(r => String(r.blockedUri || r['blocked-uri'] || '').indexOf('inline') !== -1),
        JSON.stringify(reports.slice(0, 2)));
      await ctx.close();
      await new Promise(resolve => server.close(resolve));
    }

    // ============================================================ C. 正式 meta CSP 真实阻断（无响应头）
    {
      const ctx = await newContext(browser);
      const evilHits = { script: 0, connect: 0, img: 0, frame: 0, style: 0, worker: 0, font: 0 };
      await ctx.route('https://evil.example/**', route => {
        const u = route.request().url();
        if (/\.js($|\?)/.test(u)) evilHits.script++;
        if (/csp-connect/.test(u)) evilHits.connect++;
        if (/\.png($|\?)/.test(u)) evilHits.img++;
        if (/frame/.test(u)) evilHits.frame++;
        if (/\.css($|\?)/.test(u)) evilHits.style++;
        if (/woff2/.test(u)) evilHits.font++;
        return route.fulfill({
          status: 200,
          contentType: /\.js/.test(u) ? 'text/javascript' : /\.css/.test(u) ? 'text/css' : /\.png/.test(u) ? 'image/png' : 'text/html',
          body: /\.js/.test(u) ? 'window.__m5b_pwned_ext=1;' : 'evil'
        });
      });
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(String(e && e.message || e)));
      const resp = await page.goto(appBase + '/', { waitUntil: 'load', timeout: 60000 });
      const headers = resp ? resp.headers() : {};
      await page.waitForSelector('#app .article-card', { timeout: 20000 });
      const metaPolicy = await page.evaluate(() => {
        const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
        return m ? m.getAttribute('content') : null;
      });
      check('S7 本地无 CSP 响应头：仅靠页面 meta 即生效（部署形态与 GitHub Pages 一致）',
        !headers['content-security-policy'] && !headers['content-security-policy-report-only'] && metaPolicy === EXPECTED_CSP,
        'header=' + (headers['content-security-policy'] || 'none'));

      await page.evaluate(() => {
        window.__m5b_pwned_inline = false; window.__m5b_pwned_eval = false;
        window.__m5b_pwned_fn = false; window.__m5b_pwned_timer = false;
        window.__m5b_pwned_attr = false; window.__m5b_pwned_ext = false;
        const s = document.createElement('script');
        s.textContent = 'window.__m5b_pwned_inline = true;';
        document.body.appendChild(s);
      });
      await sleep(80);
      const inlineState = await page.evaluate(() => window.__m5b_pwned_inline);
      const evInline = await getEvents(page);
      check('S8 内联 <script> 注入被 CSP 阻断且未执行（script-src-elem）',
        inlineState !== true && hasDirective(evInline, 'script-src'),
        'executed=' + inlineState + ' events=' + JSON.stringify(evInline.slice(-2)));

      await clearEvents(page);
      // 通过同源外部探针脚本执行 eval/new Function（DevTools evaluate 本身不受页面 CSP 约束，
      // 必须让代码在页面脚本上下文中运行，才能验证真实 CSP 阻断效果）。
      appState.files['/js/csp-eval-probe.js'] =
        "window.__m5bProbe = { evalErr: '', fnErr: '', evalRan: false, fnRan: false, done: false };\n" +
        "try { (0, eval)('window.__m5b_pwned_eval = true;'); } catch (e) { window.__m5bProbe.evalErr = e.name || String(e); }\n" +
        "try { (new Function('window.__m5b_pwned_fn = true;'))(); } catch (e) { window.__m5bProbe.fnErr = e.name || String(e); }\n" +
        "window.__m5bProbe.evalRan = window.__m5b_pwned_eval === true;\n" +
        "window.__m5bProbe.fnRan = window.__m5b_pwned_fn === true;\n" +
        "window.__m5bProbe.done = true;\n";
      await page.evaluate(() => {
        const s = document.createElement('script');
        s.src = 'js/csp-eval-probe.js';
        document.head.appendChild(s);
      });
      await page.waitForFunction(() => window.__m5bProbe && window.__m5bProbe.done === true, null, { timeout: 5000 });
      const evalInfo = await page.evaluate(() => window.__m5bProbe);
      const evEval = await getEvents(page);
      delete appState.files['/js/csp-eval-probe.js'];
      check('S8 eval 与 new Function 被 CSP 阻断（无 unsafe-eval）',
        !evalInfo.evalRan && !evalInfo.fnRan && evalInfo.evalErr !== '' && evalInfo.fnErr !== '' &&
        evEval.some(e => String(e.effectiveDirective || e.violatedDirective).indexOf('script-src') === 0),
        JSON.stringify(evalInfo) + ' events=' + JSON.stringify(evEval.slice(0, 2)));

      await clearEvents(page);
      await page.evaluate(() => { window.setTimeout('window.__m5b_pwned_timer = true;', 0); });
      await sleep(120);
      const timerState = await page.evaluate(() => window.__m5b_pwned_timer);
      const evTimer = await getEvents(page);
      check('S8 字符串 setTimeout 被阻断且未执行（未绕过动态执行要求）',
        timerState !== true && hasDirective(evTimer, 'script-src'), 'events=' + JSON.stringify(evTimer.slice(0, 2)));

      await clearEvents(page);
      const attrRan = await page.evaluate(() => {
        const b = document.createElement('button');
        b.id = 'm5bAttrBtn';
        b.setAttribute('onclick', 'window.__m5b_pwned_attr = true;');
        document.body.appendChild(b);
        b.click();
        return window.__m5b_pwned_attr === true;
      });
      const evAttr = await getEvents(page);
      check('S8 动态内联事件属性 onclick 被阻断且点击不执行',
        attrRan === false && hasDirective(evAttr, 'script-src'), 'events=' + JSON.stringify(evAttr.slice(0, 2)));

      await clearEvents(page);
      await page.evaluate(() => {
        const s = document.createElement('script');
        s.src = 'https://evil.example/m5b-ext.js';
        document.head.appendChild(s);
      });
      await sleep(250);
      const extState = await page.evaluate(() => ({ pwned: window.__m5b_pwned_ext === true, hit: 0 }));
      const evExt = await getEvents(page);
      check('S8 外部恶意脚本被 CSP 阻断（script-src 仅允许 self 与 giscus）',
        extState.pwned === false && hasDirective(evExt, 'script-src'), 'events=' + JSON.stringify(evExt.slice(0, 2)));

      await clearEvents(page);
      const fetchRes = await page.evaluate(() => fetch('https://evil.example/csp-connect')
        .then(() => 'allowed').catch(e => 'blocked:' + (e.name || 'err')));
      await sleep(120);
      const evConnect = await getEvents(page);
      check('S8 connect-src 阻断外部 fetch',
        String(fetchRes).indexOf('blocked') === 0 && hasDirective(evConnect, 'connect-src'),
        fetchRes + ' events=' + JSON.stringify(evConnect.slice(0, 2)));

      await clearEvents(page);
      await page.evaluate(() => {
        const img = document.createElement('img');
        img.src = 'http://evil.example/m5b.png';
        img.alt = 'x';
        document.body.appendChild(img);
        const fr = document.createElement('iframe');
        fr.src = 'https://evil.example/frame';
        document.body.appendChild(fr);
      });
      await sleep(350);
      const evImgFrame = await getEvents(page);
      check('S8 img-src 与 frame-src 阻断外部图片和 iframe',
        hasDirective(evImgFrame, 'img-src') && hasDirective(evImgFrame, 'frame-src'),
        JSON.stringify(evImgFrame.slice(0, 4)));

      await clearEvents(page);
      await page.evaluate(() => {
        const st = document.createElement('style');
        st.textContent = '#app{outline:1px solid red}';
        document.head.appendChild(st);
      });
      await sleep(80);
      const evStyle = await getEvents(page);
      check('S8 内联 <style> 被 style-src-elem 阻断（未放开通用 unsafe-inline）',
        hasDirective(evStyle, 'style-src-elem'), JSON.stringify(evStyle.slice(0, 2)));

      const cssomOk = await page.evaluate(() => {
        const holder = document.createElement('div');
        const bar = document.createElement('span');
        bar.setAttribute('data-bar-width', '42');
        holder.appendChild(bar);
        document.body.appendChild(holder);
        if (typeof applyBarWidths !== 'function') return { ok: false, reason: 'applyBarWidths missing' };
        applyBarWidths(holder);
        return { ok: bar.style.width === '42%', width: bar.style.width };
      });
      check('S8 可信 CSSOM 宽度设置（data-bar-width）在严格 CSP 下保持可用',
        cssomOk.ok === true, JSON.stringify(cssomOk));

      check('S8 无响应头 + 严格 meta CSP 下首页运行无 pageerror',
        pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
      await ctx.close();
    }

    // ============================================================ D. 受限 POSTS 解析器与动态执行边界
    {
      const ctx = await newContext(browser);
      const page = await ctx.newPage();
      await page.goto(appBase + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#app .article-card', { timeout: 20000 });
      const parserResult = await page.evaluate(() => {
        const out = {};
        try {
          const arr = parsePostsSource("/* c */ const POSTS = [{ id: 'a', title: \"T\\u0041\", n: 1, ok: true, nil: null, tags: ['x',], },]; // tail");
          out.ok = Array.isArray(arr) && arr.length === 1 && arr[0].id === 'a' && arr[0].title === 'TA' &&
            arr[0].ok === true && arr[0].nil === null && arr[0].tags.length === 1;
          out.parsed = JSON.stringify(arr);
        } catch (e) { out.ok = false; out.err = String(e && e.message || e); }
        let evilThrew = false;
        try { parsePostsSource('const POSTS = (function(){ window.__m5b_pwned_parser = true; return []; })();'); }
        catch (e) { evilThrew = true; }
        out.evilThrew = evilThrew;
        out.evilRan = window.__m5b_pwned_parser === true;
        let escapedRejected = false;
        try { parsePostsSource('const POSTS = [{ id: `a` }];'); } catch (e) { escapedRejected = true; }
        out.escapedRejected = escapedRejected;
        const protoArr = parsePostsSource("const POSTS = [{ id: 'p', __proto__: { polluted: 1 } }];");
        out.noProto = !('polluted' in protoArr[0]) && ({}).polluted === undefined;
        const pushed = parsePostsSource("const POSTS = [{ id: 'a', title: 'A' }];\nconst TAG_ORDER = ['x'];\nPOSTS.push({ id: 'b', title: 'B' }, { id: 'c', title: 'C' });");
        out.pushOk = pushed.length === 3 && pushed[2].id === 'c';
        let pushEvilThrew = false;
        try { parsePostsSource("const POSTS = [{ id: 'a' }];\nPOSTS.push((function(){ window.__m5b_pwned_parser2 = true; return { id: 'x' }; })());"); }
        catch (e) { pushEvilThrew = true; }
        out.pushEvilThrew = pushEvilThrew && window.__m5b_pwned_parser2 !== true;
        return out;
      });
      check('S9 parsePostsSource 正确解析受限 JS 字面量并兼容注释/尾逗号/POSTS.push',
        parserResult.ok === true && parserResult.pushOk === true, parserResult.parsed || parserResult.err);
      check('S9 parsePostsSource 拒绝函数表达式/模板字符串且不执行任何代码',
        parserResult.evilThrew && !parserResult.evilRan && parserResult.escapedRejected &&
        parserResult.noProto && parserResult.pushEvilThrew === true,
        JSON.stringify(parserResult));
      const ready = await page.evaluate(() => ({
        noUnknown: dataReady('__unknown__') === false,
        papersBefore: dataReady('papers')
      }));
      check('S9 dataReady 静态映射对未知键安全返回 false', ready.noUnknown === true, JSON.stringify(ready));
      await ctx.close();
    }

    // ============================================================ E. Markdown / DOMPurify / 恶意输入
    {
      const ctx = await newContext(browser);
      const page = await ctx.newPage();
      await page.goto(appBase + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#app .article-card', { timeout: 20000 });
      const libs = await page.evaluate(() => loadMarkdownLibs());
      check('S10 marked + DOMPurify 按需加载成功', libs === true, String(libs));
      const san = await page.evaluate(() => {
        const attacks = [
          ['script', '<script>window.__m5b_xss=1</script>'],
          ['img-onerror', '<img src=x onerror="window.__m5b_xss=2">'],
          ['svg-onload', '<svg onload="window.__m5b_xss=3"><a href="javascript:window.__m5b_xss=4">x</a></svg>'],
          ['iframe', '<iframe src="javascript:window.__m5b_xss=5"></iframe>'],
          ['js-link', '<a href="javascript:window.__m5b_xss=6">click</a>'],
          ['data-link', '<a href="data:text/html,<script>window.__m5b_xss=7</script>">data</a>'],
          ['onclick', '<div onclick="window.__m5b_xss=8">click</div>'],
          ['mxss', '<math><mtext><table><mglyph><style><!--</style><img src=x onerror="window.__m5b_xss=9">'],
          ['details', '<details open ontoggle="window.__m5b_xss=10"><summary>x</summary></details>'],
          ['video', '<video><source onerror="window.__m5b_xss=11"></video>'],
          ['form', '<form action="javascript:window.__m5b_xss=12"><button formaction="javascript:window.__m5b_xss=13">go</button></form>']
        ];
        const host = document.createElement('div');
        host.id = 'm5bSanitizeHost';
        document.body.appendChild(host);
        const outputs = {};
        for (const [name, payload] of attacks) {
          const html = renderMarkdown(payload + '\n\nM5B_' + name);
          outputs[name] = html;
          const wrap = document.createElement('div');
          wrap.innerHTML = html;
          host.appendChild(wrap);
        }
        Array.from(host.querySelectorAll('a')).forEach(a => { if (typeof a.click === 'function') a.click(); });
        const dangerous = [];
        for (const [name, html] of Object.entries(outputs)) {
          if (/<script\b/i.test(html)) dangerous.push(name + ':script');
          if (/<iframe\b/i.test(html)) dangerous.push(name + ':iframe');
          if (/<object\b|<embed\b/i.test(html)) dangerous.push(name + ':object');
          if (/\son[a-z]+\s*=/i.test(html)) dangerous.push(name + ':event-attr');
          if (/javascript:|vbscript:/i.test(html)) dangerous.push(name + ':js-url');
          if (/\sstyle\s*=/i.test(html)) dangerous.push(name + ':style-attr');
        }
        if (host.querySelector('script,iframe,object,embed,form')) dangerous.push('dom:forbidden-tag');
        if (host.querySelector('[onerror],[onload],[onclick],[ontoggle]')) dangerous.push('dom:event-attr');
        if (Array.from(host.querySelectorAll('a')).some(a => /^(javascript|data|vbscript):/i.test(a.getAttribute('href') || ''))) dangerous.push('dom:bad-href');
        const pwnedKeys = Object.keys(window).filter(k => k.indexOf('__m5b_xss') === 0 && window[k]);
        return { dangerous, pwnedKeys, count: attacks.length };
      });
      check('S10 Markdown 恶意 HTML/SVG/iframe/事件属性/危险协议全部被净化且未执行',
        san.dangerous.length === 0 && san.pwnedKeys.length === 0,
        'attacks=' + san.count + ' dangerous=' + san.dangerous.join(',') + ' pwned=' + san.pwnedKeys.join(','));

      const rich = await page.evaluate(() => {
        const md = '## 标题\n\n**粗体** 与 `inline`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nconst a = 1;\n```\n\n[外链](https://example.com/x)';
        const html = renderMarkdown(md);
        const box = document.createElement('div');
        box.innerHTML = html;
        const ext = box.querySelector('a[href="https://example.com/x"]');
        return {
          h2: !!box.querySelector('h2'),
          strong: !!box.querySelector('strong'),
          table: !!box.querySelector('table'),
          code: !!box.querySelector('pre code.language-js') && box.querySelector('pre code').textContent.indexOf('const a = 1;') !== -1,
          ext: !!ext && ext.getAttribute('target') === '_blank' && /noopener/.test(ext.getAttribute('rel') || '')
        };
      });
      check('S10 正常富文本与代码块渲染保持功能（标题/表格/代码/外链安全属性）',
        rich.h2 && rich.strong && rich.table && rich.code && rich.ext, JSON.stringify(rich));

      const codeSafe = await page.evaluate(() => {
        const html = renderMarkdown('```html\n<script>window.__m5b_code=1</script>\n```');
        const box = document.createElement('div');
        box.innerHTML = html;
        return {
          noScript: !box.querySelector('script') && !/<script/i.test(html),
          escapedText: box.textContent.indexOf('<script>window.__m5b_code=1</script>') !== -1,
          pwned: window.__m5b_code === true
        };
      });
      check('S10 代码块中的 <script> 只作为文本展示，不产生脚本节点',
        codeSafe.noScript && codeSafe.escapedText && !codeSafe.pwned, JSON.stringify(codeSafe));

      const fallback = await page.evaluate(() => {
        const orig = window.DOMPurify;
        window.DOMPurify = undefined;
        let html = '';
        try { html = renderMarkdown('**fallback** <img src=x onerror="window.__m5b_fb=1">'); }
        finally { window.DOMPurify = orig; }
        const box = document.createElement('div');
        box.innerHTML = html;
        return {
          isFallback: /^<pre class="markdown-fallback">/.test(html),
          escaped: /&lt;img/.test(html) && /&lt;script/.test(html) === false,
          noImg: !box.querySelector('img'),
          pwned: window.__m5b_fb === true
        };
      });
      check('S10 DOMPurify 缺失时 renderMarkdown 降级为转义纯文本且不执行危险 HTML',
        fallback.isFallback && fallback.escaped && fallback.noImg && !fallback.pwned, JSON.stringify(fallback));

      // DOMPurify 网络加载失败场景：恶意正文来自被覆盖的 Markdown，不能执行
      const failState = injState;
      failState.faults['/vendor/purify.min.js'] = 500;
      failState.overrides['/data/posts/' + PID + '.md'] = '# M5B purify fail\n\n<img src=x onerror="window.__m5b_fail_purify=1">\n\n<script>window.__m5b_fail_purify=2</script>\n\n**safe text**';
      const ctx2 = await newContext(browser);
      const page2 = await ctx2.newPage();
      const errors2 = [];
      page2.on('pageerror', e => errors2.push(String(e && e.message || e)));
      await page2.goto(injBase + '/#/post/' + PID, { waitUntil: 'load', timeout: 60000 });
      await page2.waitForSelector('#app .article-detail, #app .empty-state, #app .retry-btn', { timeout: 20000 }).catch(() => {});
      await sleep(800);
      const failInfo = await page2.evaluate(() => {
        const app = document.getElementById('app');
        return {
          pwned: window.__m5b_fail_purify === true,
          fallback: !!app.querySelector('.markdown-fallback'),
          fallbackText: (app.querySelector('.markdown-fallback') || {}).textContent || '',
          hasBadImg: !!app.querySelector('img[onerror],[onerror]'),
          hasBadScript: Array.from(app.querySelectorAll('script')).some(s => !s.src || !/^https:\/\/giscus\.app\//.test(s.src))
        };
      });
      check('S10 DOMPurify 脚本加载失败时不执行恶意 HTML/脚本，页面可安全降级',
        !failInfo.pwned && failInfo.fallback && failInfo.fallbackText.indexOf('<img src=x') !== -1 &&
        !failInfo.hasBadImg && !failInfo.hasBadScript && errors2.length === 0,
        JSON.stringify(failInfo));
      delete failState.faults['/vendor/purify.min.js'];
      delete failState.overrides['/data/posts/' + PID + '.md'];
      await ctx2.close();
      await ctx.close();
    }

    // ============================================================ F. 搜索关键词反射 / 元数据 / 图谱 / Unicode 注入
    {
      const ctx = await newContext(browser);
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(String(e && e.message || e)));
      await page.goto(appBase + '/', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#app .article-card', { timeout: 20000 });
      await page.fill('#searchInput', '<img src=x onerror="window.__m5b_search=1"><svg onload="window.__m5b_search=2">');
      await page.press('#searchInput', 'Enter');
      await sleep(900);
      const searchXss = await page.evaluate(() => {
        const host = document.getElementById('searchResults') || document.getElementById('app');
        return {
          pwned: window.__m5b_search === true,
          badImg: !!document.querySelector('#app img[src="x"]'),
          badSvg: !!document.querySelector('#app svg[onload]'),
          htmlHasBadScript: !!document.querySelector('#app script:not([src])'),
          hasLiteralOrEmpty: (host ? host.textContent : '').length >= 0,
          resultsReady: !!document.getElementById('searchResults')
        };
      });
      check('S11 搜索关键词反射恶意 HTML/SVG 被转义，不创建危险节点、不执行',
        !searchXss.pwned && !searchXss.badImg && !searchXss.badSvg && !searchXss.htmlHasBadScript && searchXss.resultsReady,
        JSON.stringify(searchXss));
      await page.fill('#searchInput', '机器人');
      await sleep(700);
      const normalSearch = await page.evaluate(() => {
        const host = document.getElementById('searchResults');
        return { textLength: host ? host.textContent.trim().length : 0, cards: document.querySelectorAll('#searchResults .search-result-item, #searchResults .article-card, #searchResults [data-href]').length };
      });
      check('S11 正常搜索仍返回结果（功能未退步）',
        normalSearch.textLength > 10 && normalSearch.cards > 0, JSON.stringify(normalSearch));

      const weird = await page.evaluate(() => {
        const raw = 'A\uD800B\u0000C\u202ED';
        let html = '';
        try { html = renderMarkdown('# ' + raw + '\n\n' + raw + '\n\n```js\n' + raw + '\n```'); }
        catch (e) { return { threw: String(e && e.message || e) }; }
        const box = document.createElement('div');
        box.innerHTML = html;
        document.body.appendChild(box);
        return { threw: '', length: box.textContent.length, pwned: window.__m5b_unicode === true, outputLength: html.length };
      });
      check('S11 不合法 Unicode（孤立代理/NUL/RLO）渲染不抛错且安全插入',
        !weird.threw && weird.length > 0 && !weird.pwned, JSON.stringify(weird));

      for (const badHash of ['#/post/%E0%A4%A', '#/course/%ZZ', '#/post/%ED%A0%80']) {
        await page.evaluate(h => { location.hash = h; }, badHash);
        await sleep(250);
      }
      const badRoute = await page.evaluate(() => ({
        textLength: (document.querySelector('#app') || document.body).textContent.trim().length,
        hash: location.hash.length,
        pwned: window.__m5b_route === true
      }));
      check('S11 非法 percent 编码路由经安全解码，不崩溃且保持页面可用',
        badRoute.textLength > 0 && badRoute.hash > 0 && !badRoute.pwned && pageErrors.length === 0,
        JSON.stringify(badRoute) + ' errors=' + pageErrors.length);
      await ctx.close();
    }

    // 课程 / 文章 / 图谱元数据与正文注入（使用独立服务器覆盖响应）
    {
      injState.overrides['/js/courses.js'] =
        'const COURSES = [{"id":"m5b-evil-course","name":"<img src=x onerror=\\"window.__m5b_course=1\\">课程",' +
        '"category":"机器人与自动化","year":"<svg onload=\\"window.__m5b_course=5\\">大四",' +
        '"description":"<script>window.__m5b_course=3</script><img src=x onerror=\\"window.__m5b_course=4\\">简介"}];\n' +
        'const COURSE_CATEGORIES = {}; COURSES.forEach(function(c){ if (!COURSE_CATEGORIES[c.category]) COURSE_CATEGORIES[c.category]={count:0}; COURSE_CATEGORIES[c.category].count++; });';
      const ctx = await newContext(browser);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String(e && e.message || e)));
      await page.goto(injBase + '/#/courses', { waitUntil: 'load', timeout: 60000 });
      await sleep(900);
      await page.click('[data-notes-only="0"]').catch(() => {});
      await sleep(250);
      const courseInfo = await page.evaluate(() => ({
        pwnedKeys: Object.keys(window).filter(k => k.indexOf('__m5b_course') === 0 && window[k]),
        badImg: !!document.querySelector('#app img[src="x"]'),
        badSvg: !!document.querySelector('#app svg[onload]'),
        badScript: !!document.querySelector('#app script:not([src])'),
        text: (document.querySelector('#app') || document.body).textContent
      }));
      check('S12 课程元数据注入 HTML/SVG/script 被转义且不执行',
        courseInfo.pwnedKeys.length === 0 && !courseInfo.badImg && !courseInfo.badSvg && !courseInfo.badScript &&
        courseInfo.text.indexOf('<img src=x') !== -1 && courseInfo.text.indexOf('<svg onload=') !== -1,
        JSON.stringify(courseInfo).slice(0, 300));
      await page.goto(injBase + '/#/course/m5b-evil-course', { waitUntil: 'load', timeout: 60000 });
      await sleep(500);
      const courseDetail = await page.evaluate(() => ({
        pwnedKeys: Object.keys(window).filter(k => k.indexOf('__m5b_course') === 0 && window[k]),
        badImg: !!document.querySelector('#app img[onerror],[onerror]'),
        badSvg: !!document.querySelector('#app svg[onload]'),
        text: (document.querySelector('#app') || document.body).textContent.trim()
      }));
      check('S12 课程详情页同样安全渲染注入元数据',
        courseDetail.pwnedKeys.length === 0 && !courseDetail.badImg && !courseDetail.badSvg &&
        courseDetail.text.indexOf('<img src=x') !== -1 && courseDetail.text.indexOf('<svg onload=') !== -1,
        JSON.stringify(courseDetail).slice(0, 300));
      await ctx.close();
      delete injState.overrides['/js/courses.js'];

      // 用户文章（元数据 + 内联正文）与真实文章正文覆盖
      injState.overrides['/js/user-posts.js'] =
        'const USER_POSTS = [{"id":"m5b-evil-post","title":"<img src=x onerror=\\"window.__m5b_post=1\\">Evil Post",' +
        '"date":"2026-12-21","tags":["<svg onload=\\"window.__m5b_post=2\\">tag"],' +
        '"excerpt":"<script>window.__m5b_post=3</script>摘要",' +
        '"content":"# Evil Title\\n\\n<img src=x onerror=\\"window.__m5b_post=4\\">\\n\\n[bad](javascript:window.__m5b_post=5)\\n\\n' +
        '<script>window.__m5b_post=6</script>\\n\\n<svg onload=\\"window.__m5b_post=7\\"></svg>\\n\\n```html\\n' +
        '<script>window.__m5b_post=8</script>\\n```"}];';
      injState.overrides['/data/posts/' + PID + '.md'] =
        '# 恶意正文\n\n<img src=x onerror="window.__m5b_md=1">\n\n[x](javascript:window.__m5b_md=2)\n\n<script>window.__m5b_md=3</script>\n\n<svg onload="window.__m5b_md=4"></svg>';
      const ctxPost = await newContext(browser);
      const pagePost = await ctxPost.newPage();
      const postErrors = [];
      pagePost.on('pageerror', e => postErrors.push(String(e && e.message || e)));
      await pagePost.goto(injBase + '/#/post/m5b-evil-post', { waitUntil: 'load', timeout: 60000 });
      await pagePost.waitForSelector('#app .article-detail', { timeout: 20000 });
      await sleep(300);
      const userPostInfo = await pagePost.evaluate(() => {
        const app = document.getElementById('app');
        const code = app.querySelector('pre code.language-html');
        return {
          pwnedKeys: Object.keys(window).filter(k => k.indexOf('__m5b_post') === 0 && window[k]),
          badImg: !!app.querySelector('img[onerror],[onerror]'),
          badScript: Array.from(app.querySelectorAll('script')).some(s => !s.src || !/^https:\/\/giscus\.app\//.test(s.src)),
          badSvgEvent: !!app.querySelector('svg[onload]'),
          badLink: Array.from(app.querySelectorAll('a')).some(a => /^javascript:/i.test(a.getAttribute('href') || '')),
          titleText: (app.querySelector('.article-detail-title') || {}).textContent || '',
          codeText: code ? code.textContent : '',
          bodyHtmlLength: (app.querySelector('.markdown-body') || {}).innerHTML ? app.querySelector('.markdown-body').innerHTML.length : 0
        };
      });
      check('S12 用户文章元数据（标题/标签/摘要）与内联正文恶意输入均被转义净化，不执行',
        userPostInfo.pwnedKeys.length === 0 && !userPostInfo.badImg && !userPostInfo.badScript &&
        !userPostInfo.badSvgEvent && !userPostInfo.badLink &&
        userPostInfo.titleText.indexOf('<img src=x') !== -1 &&
        userPostInfo.codeText.indexOf('<script>window.__m5b_post=8</script>') !== -1,
        JSON.stringify(userPostInfo).slice(0, 400));
      await pagePost.goto(injBase + '/#/post/' + PID, { waitUntil: 'load', timeout: 60000 });
      await pagePost.waitForSelector('#app .article-detail', { timeout: 20000 });
      await sleep(300);
      const mdInfo = await pagePost.evaluate(() => {
        const app = document.getElementById('app');
        return {
          pwnedKeys: Object.keys(window).filter(k => k.indexOf('__m5b_md') === 0 && window[k]),
          badImg: !!app.querySelector('img[onerror],[onerror]'),
          badScript: Array.from(app.querySelectorAll('script')).some(s => !s.src || !/^https:\/\/giscus\.app\//.test(s.src)),
          badSvgEvent: !!app.querySelector('svg[onload]'),
          badLink: Array.from(app.querySelectorAll('a')).some(a => /^javascript:/i.test(a.getAttribute('href') || '')),
          hasBody: !!app.querySelector('.markdown-body') && app.querySelector('.markdown-body').textContent.indexOf('恶意正文') !== -1
        };
      });
      check('S12 服务端 data/posts 正文恶意 Markdown 经同一净化入口，无代码执行',
        mdInfo.pwnedKeys.length === 0 && !mdInfo.badImg && !mdInfo.badScript && !mdInfo.badSvgEvent && !mdInfo.badLink &&
        mdInfo.hasBody && postErrors.length === 0, JSON.stringify(mdInfo));
      await ctxPost.close();
      delete injState.overrides['/js/user-posts.js'];
      delete injState.overrides['/data/posts/' + PID + '.md'];

      // 图谱节点文本
      injState.files['/data/content-links.json'] = JSON.stringify({
        schemaVersion: 1, generator: 'm5b-test', postCount: 1, postFingerprint: 'x',
        stats: { byType: { post: 1 }, explicitEdges: 0, invalidWikilinks: 0, isolated: 1,
          isolatedKeys: ['post:m5b-evil'], nodes: 1, seriesEdges: 0, unresolved: 0 },
        diagnostics: [],
        nodes: [{
          key: 'post:m5b-evil', type: 'post', refId: 'm5b-evil',
          title: '<img src=x onerror="window.__m5b_graph=1">Node',
          text: '<script>window.__m5b_graph=2</script>',
          href: 'javascript:window.__m5b_graph=3',
          category: '<svg onload="window.__m5b_graph=4">'
        }],
        explicit: [], bySource: {}, byTarget: {}, series: [], labs: { byLab: {} }
      });
      const ctxGraph = await newContext(browser);
      const pageGraph = await ctxGraph.newPage();
      const graphErrors = [];
      pageGraph.on('pageerror', e => graphErrors.push(String(e && e.message || e)));
      await pageGraph.goto(injBase + '/#/graph', { waitUntil: 'load', timeout: 60000 });
      await pageGraph.waitForFunction(() => document.querySelectorAll('.graph-toolbar button').length > 0, null, { timeout: 20000 });
      await sleep(600);
      const graphSvg = await pageGraph.evaluate(() => ({
        pwnedKeys: Object.keys(window).filter(k => k.indexOf('__m5b_graph') === 0 && window[k]),
        badImg: !!document.querySelector('#app img[src="x"]'),
        badSvgEvent: !!document.querySelector('#app svg[onload]'),
        text: (document.querySelector('#app') || document.body).textContent
      }));
      await pageGraph.locator('.graph-toolbar button', { hasText: '列表视图' }).click();
      await sleep(250);
      const listInfo = await pageGraph.evaluate(() => {
        const items = document.querySelectorAll('.graph-list-item');
        return { count: items.length, text: items.length ? items[0].textContent : '' };
      });
      await pageGraph.locator('.graph-list-item').first().click().catch(() => {});
      await sleep(200);
      const graphDetail = await pageGraph.evaluate(() => {
        const app = document.getElementById('app');
        return {
          pwnedKeys: Object.keys(window).filter(k => k.indexOf('__m5b_graph') === 0 && window[k]),
          badLink: Array.from(app.querySelectorAll('a')).some(a => /^javascript:/i.test(a.getAttribute('href') || '')),
          badImg: !!app.querySelector('img[src="x"]'),
          detailText: (app.querySelector('.graph-detail') || {}).textContent || ''
        };
      });
      check('S12 图谱节点文本/标题/非法 href 按不可信数据处理，不执行也不生成 javascript 链接',
        graphSvg.pwnedKeys.length === 0 && !graphSvg.badImg && !graphSvg.badSvgEvent &&
        graphSvg.text.indexOf('<img src=x') !== -1 &&
        listInfo.count >= 1 && listInfo.text.indexOf('<img src=x') !== -1 &&
        graphDetail.pwnedKeys.length === 0 && !graphDetail.badLink && !graphDetail.badImg &&
        graphErrors.length === 0,
        JSON.stringify({ svg: graphSvg.text.slice(0, 120), list: listInfo, detail: graphDetail, errors: graphErrors }).slice(0, 400));
      await ctxGraph.close();
      delete injState.files['/data/content-links.json'];
    }

    // ============================================================ G. 编辑器 DOM 无内联事件 / 可信交互保留
    {
      const ctx = await newContext(browser);
      const page = await ctx.newPage();
      await page.goto(appBase + '/#/editor', { waitUntil: 'load', timeout: 60000 });
      await page.waitForSelector('#editorContent', { timeout: 20000 });
      const editorDom = await page.evaluate(() => ({
        onclick: document.querySelectorAll('#app [onclick]').length,
        onchange: document.querySelectorAll('#app [onchange]').length,
        onkeydown: document.querySelectorAll('#app [onkeydown]').length,
        picker: !!document.querySelector('#editorPostPicker[data-editor-post-picker="1"]'),
        actions: document.querySelectorAll('[data-editor-action]').length
      }));
      await page.fill('#editorTitle', 'M5B Editor Security');
      await page.fill('#editorContent', '# Hi\n\n<img src=x onerror="window.__m5b_editor=1">\n\n```js\nconst x = 1;\n```');
      await sleep(350);
      await page.click('[data-editor-action="toggle-settings"]');
      const settingsOpen = await page.evaluate(() => {
        const el = document.getElementById('editorSettings');
        const prev = document.getElementById('editorPreview');
        return {
          hidden: el ? el.hidden : null,
          display: el ? getComputedStyle(el).display : null,
          pwned: window.__m5b_editor === true,
          badImg: !!prev.querySelector('img[onerror],[onerror]'),
          previewHasCode: !!prev.querySelector('pre code')
        };
      });
      await page.click('[data-editor-action="toggle-settings"]');
      const settingsClosed = await page.evaluate(() => { const el = document.getElementById('editorSettings'); return el ? el.hidden : null; });
      check('S13 编辑器 DOM 无内联 onclick/onchange/onkeydown，设置面板与预览交互保持可用',
        editorDom.onclick === 0 && editorDom.onchange === 0 && editorDom.onkeydown === 0 &&
        editorDom.picker && editorDom.actions >= 5 &&
        settingsOpen.hidden === false && settingsOpen.display !== 'none' &&
        settingsClosed === true && !settingsOpen.pwned && !settingsOpen.badImg && settingsOpen.previewHasCode,
        JSON.stringify({ editorDom, settingsOpen, settingsClosed }));
      await ctx.close();
    }

    // ============================================================ H. Giscus 白名单与非法第三方对比
    {
      const ctx = await newContext(browser);
      await ctx.route('https://giscus.app/**', route => {
        const url = route.request().url();
        if (/client\.js/.test(url)) {
          return route.fulfill({
            status: 200, contentType: 'text/javascript; charset=utf-8',
            body: `(function(){
              var container = document.currentScript && document.currentScript.parentElement;
              var link = document.createElement('link'); link.rel='stylesheet'; link.href='https://giscus.app/default.css';
              document.head.appendChild(link);
              var frame = document.createElement('iframe'); frame.className='giscus-frame';
              frame.src='https://giscus.app/widget?term=' + encodeURIComponent((document.currentScript && document.currentScript.getAttribute('data-term')) || 'x');
              container.appendChild(frame);
              window.__GISCUS_MOCK_LOADED__ = true;
            })();`
          });
        }
        if (/default\.css/.test(url)) return route.fulfill({ status: 200, contentType: 'text/css', body: '.giscus-frame{border:0}' });
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><body>giscus</body></html>' });
      });
      await ctx.route('https://evil.example/**', route => route.fulfill({
        status: 200, contentType: 'text/javascript', body: 'window.__m5b_pwned_giscus_ext=1;'
      }));
      const page = await ctx.newPage();
      await page.goto(appBase + '/#/post/' + PID, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(() => window.__GISCUS_MOCK_LOADED__ === true, null, { timeout: 20000 });
      await page.waitForSelector('#giscus-container iframe.giscus-frame', { timeout: 10000 });
      await sleep(350);
      const eventsGiscus = await getEvents(page);
      const giscusInfo = await page.evaluate(() => ({
        frame: !!document.querySelector('#giscus-container iframe.giscus-frame'),
        style: !!document.querySelector('link[href="https://giscus.app/default.css"]'),
        events: window.__m5bReadCspEvents ? window.__m5bReadCspEvents().slice() : []
      }));
      await page.evaluate(() => {
        const s = document.createElement('script');
        s.src = 'https://evil.example/giscus-extra.js';
        document.head.appendChild(s);
      });
      await sleep(250);
      const afterEvil = await page.evaluate(() => ({
        pwned: window.__m5b_pwned_giscus_ext === true,
        events: window.__m5bReadCspEvents ? window.__m5bReadCspEvents().slice() : []
      }));
      check('S14 Giscus 白名单内脚本/样式/iframe 正常加载且零 CSP 违规',
        giscusInfo.frame && giscusInfo.style && eventsGiscus.length === 0,
        JSON.stringify(giscusInfo).slice(0, 300));
      check('S14 白名单之外的外部脚本仍被 script-src 阻断且不执行',
        !afterEvil.pwned && afterEvil.events.some(e => String(e.effectiveDirective || e.violatedDirective).indexOf('script-src') === 0),
        JSON.stringify(afterEvil.events.slice(-2)));
      await ctx.close();
    }

    // ============================================================ I. 其他指令运行时边界（worker/font/object/form/base）
    {
      const directiveFixture = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
        '<meta http-equiv="Content-Security-Policy" content="' + EXPECTED_CSP + '">' +
        '<base href="https://evil.example/">' +
        '<title>M5B Directives</title></head><body><main id="host">directives</main></body></html>';
      appState.files['/m5b-directives.html'] = directiveFixture;
      const ctx = await newContext(browser);
      let evilBaseHits = 0;
      await ctx.route('https://evil.example/**', route => {
        evilBaseHits++;
        return route.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__m5b_dir_base=1;' });
      });
      const page = await ctx.newPage();
      await page.goto(appBase + '/m5b-directives.html', { waitUntil: 'load', timeout: 30000 });
      await sleep(150);
      const baseInfo = await page.evaluate(() => ({
        baseURI: document.baseURI,
        pwned: window.__m5b_dir_base === true
      }));
      const eventsBase = await getEvents(page);
      await clearEvents(page);
      const dirAttempts = await page.evaluate(async () => {
        const out = { workerErr: '', fontErr: '', objectDone: false, formDone: false, fetchResult: '' };
        try {
          const blobUrl = URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }));
          try { new Worker(blobUrl); out.workerErr = 'none'; } catch (e) { out.workerErr = e.name || String(e); }
          URL.revokeObjectURL(blobUrl);
        } catch (e) { out.workerErr = 'blob-failed'; }
        try {
          const ff = new FontFace('M5bEvilFont', 'url(https://evil.example/m5b.woff2)');
          await ff.load();
          out.fontErr = 'none';
        } catch (e) { out.fontErr = e.name || String(e); }
        const obj = document.createElement('object');
        obj.data = 'https://evil.example/m5b-object';
        document.getElementById('host').appendChild(obj);
        out.objectDone = true;
        const form = document.createElement('form');
        form.action = 'https://evil.example/m5b-form';
        form.method = 'POST';
        document.body.appendChild(form);
        try { form.submit(); } catch (e) {}
        out.formDone = true;
        const ff = fetch('https://evil.example/m5b-connect').then(() => 'allowed').catch(e => 'blocked');
        out.fetchResult = await ff;
        return out;
      });
      await sleep(450);
      const eventsDir = await getEvents(page);
      const stillHere = await page.evaluate(() => location.pathname);
      check('S15 base-uri self 阻止页面内 <base> 指向外部域',
        new URL(baseInfo.baseURI).host !== 'evil.example' && !baseInfo.pwned && evilBaseHits === 0 &&
        hasDirective(eventsBase, 'base-uri'),
        'baseURI=' + baseInfo.baseURI + ' events=' + JSON.stringify(eventsBase.slice(0, 2)));
      check('S15 worker-src / font-src / object-src / form-action 均产生阻断违规',
        hasDirective(eventsDir, 'worker-src') && hasDirective(eventsDir, 'font-src') &&
        (hasDirective(eventsDir, 'object-src') || hasDirective(eventsDir, 'object-src-elem')) &&
        hasDirective(eventsDir, 'form-action') && stillHere.indexOf('/m5b-directives.html') !== -1 &&
        dirAttempts.fetchResult === 'blocked',
        JSON.stringify({ attempts: dirAttempts, directives: Array.from(new Set(eventsDir.map(e => e.effectiveDirective || e.violatedDirective))), path: stillHere }));
      await ctx.close();
      delete appState.files['/m5b-directives.html'];
    }
  } finally {
    try { await browser.close(); } catch (e) {}
    try { appServer.close(); } catch (e) {}
    try { injServer.close(); } catch (e) {}
    try { if (roServer) roServer.close(); } catch (e) {}
  }

  const failed = checks.filter(c => !c.ok);
  console.log('\n共 ' + checks.length + ' 项，PASS ' + (checks.length - failed.length) + '，FAIL ' + failed.length);
  if (failed.length) {
    console.log('失败项：');
    failed.forEach(f => console.log(' - ' + f.name + (f.detail ? ' :: ' + f.detail : '')));
    process.exit(1);
  }
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(1); });
