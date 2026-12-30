#!/usr/bin/env node
'use strict';
/**
 * Math-Q1：真实浏览器数学公式渲染专项验收（支持 Chromium / Firefox / WebKit）。
 *
 * 用法：
 *   node tests/browser/math-rendering.spec.js                     # 默认 Chromium
 *   node tests/browser/math-rendering.spec.js --engines=firefox   # 单引擎（M5D cross-browser.yml）
 *   node tests/browser/math-rendering.spec.js --engines=chromium,firefox,webkit
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const pw = require('playwright');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

function parseEngines() {
  const arg = process.argv.find(a => a.startsWith('--engines='));
  if (arg) {
    return arg.slice('--engines='.length).split(',').map(s => s.trim()).filter(Boolean);
  }
  if (process.env.PW_BROWSER && ['chromium', 'firefox', 'webkit'].includes(process.env.PW_BROWSER)) {
    return [process.env.PW_BROWSER];
  }
  return ['chromium'];
}

function createServer(root, overrides) {
  return http.createServer((req, res) => {
    let urlPath = (req.url || '/').split('?')[0];
    if (urlPath === PREFIX) {
      res.writeHead(302, { Location: PREFIX + '/' });
      return res.end();
    }
    if (!urlPath.startsWith(PREFIX + '/')) {
      res.writeHead(404);
      return res.end('Not found');
    }
    let rel = decodeURIComponent(urlPath.slice(PREFIX.length + 1));
    if (!rel || rel.endsWith('/')) rel += 'index.html';

    if (overrides && Object.prototype.hasOwnProperty.call(overrides, rel)) {
      const ov = overrides[rel];
      res.writeHead(ov.status || 200, Object.assign({ 'Cache-Control': 'no-store' }, ov.headers || {}));
      return res.end(ov.body || '');
    }

    const full = path.resolve(root, rel);
    if (!full.startsWith(path.resolve(root)) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    fs.createReadStream(full).pipe(res);
  });
}

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('PASS ' + name);
  } else {
    fail++;
    failures.push(name);
    console.log('FAIL ' + name + (detail ? ' :: ' + detail : ''));
  }
}

async function launchBrowser(engineName) {
  const opts = { headless: true };
  if (engineName === 'chromium' && process.env.PW_EXECUTABLE) {
    opts.executablePath = process.env.PW_EXECUTABLE;
  } else if (engineName === 'chromium' && process.env.PW_CHANNEL && process.env.PW_CHANNEL !== 'chromium') {
    opts.channel = process.env.PW_CHANNEL;
  }
  try {
    return await pw[engineName].launch(opts);
  } catch (e) {
    return await pw[engineName].launch({ headless: true });
  }
}

async function runForEngine(engineName, base, port, overrides) {
  const browser = await launchBrowser(engineName);
  const tag = '[' + engineName + '] ';
  try {
    // 1) 无公式页面资源零额外加载 + SPA/静态页直达 + 严格 CSP 零违规 + 无障碍语义
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
      await ctx.route('**/*', route => {
        const u = route.request().url();
        if (u.startsWith('http://127.0.0.1:' + port + '/')) return route.continue();
        return route.abort('blockedbyclient');
      });
      await ctx.addInitScript(() => {
        window.__csp = [];
        document.addEventListener('securitypolicyviolation', e => {
          window.__csp.push({
            dir: e.violatedDirective,
            eff: e.effectiveDirective,
            uri: e.blockedURI,
            src: e.sourceFile || '',
            line: e.lineNumber || 0,
            sample: e.sample || ''
          });
        });
      });

      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(String(e)));
      const requested = [];
      page.on('request', req => {
        const u = req.url();
        if (u.startsWith('http://127.0.0.1:' + port + '/')) requested.push(u);
      });

      // A. 首页 & 无公式静态页 & 无公式 SPA 页：0 KaTeX 请求
      await page.goto(base + '/', { waitUntil: 'networkidle' });
      await page.waitForSelector('#app .article-card');
      const homeKatex = requested.filter(u => /katex|math-render/i.test(u));
      check(tag + 'B1 首页冷启动 0 KaTeX JS/CSS/字体请求', homeKatex.length === 0, homeKatex.join(','));

      requested.length = 0;
      await page.goto(base + '/posts/shenzhen-weekend.html', { waitUntil: 'networkidle' });
      const nonMathStaticKatex = requested.filter(u => /katex|math-render/i.test(u));
      check(tag + 'B2 无公式静态页 0 KaTeX JS/CSS/字体请求', nonMathStaticKatex.length === 0, nonMathStaticKatex.join(','));

      requested.length = 0;
      await page.goto(base + '/#/post/shenzhen-weekend', { waitUntil: 'networkidle' });
      await page.waitForSelector('.article-detail-body p');
      const nonMathSpaKatex = requested.filter(u => /katex|math-render/i.test(u));
      check(tag + 'B3 无公式 SPA 页 0 KaTeX JS/CSS/字体请求', nonMathSpaKatex.length === 0, nonMathSpaKatex.join(','));

      // B. SPA 无公式文章 -> 含公式文章路由切换 + 前进后退 + 刷新 + 快速切换竞态
      await page.evaluate(() => { location.hash = '#/post/robot-kinematic-calibration-qp-ik'; });
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 43, null, { timeout: 20000 });
      const spaR10 = await page.evaluate(() => {
        const body = document.querySelector('.article-detail-body');
        const katexEls = Array.from(body.querySelectorAll('.katex'));
        const clone = body.cloneNode(true);
        clone.querySelectorAll('pre, code, math, annotation').forEach(e => e.remove());
        const visibleText = clone.textContent || '';
        return {
          rendered: body.querySelectorAll('[data-math-rendered="1"]').length,
          katexCount: katexEls.length,
          mathmlCount: body.querySelectorAll('math').length,
          ariaHiddenCount: body.querySelectorAll('.katex-html[aria-hidden="true"]').length,
          errors: body.querySelectorAll('.math-error, .katex-error').length,
          zeroHeight: katexEls.filter(e => e.getBoundingClientRect().height <= 0).length,
          emInMath: body.querySelectorAll('[data-math-tex] em').length,
          leakedLatex: /\\(?:boldsymbol|mathbf|mathbb|frac)\b/.test(visibleText),
          cspCount: (window.__csp || []).length
        };
      });
      check(tag + 'B4 SPA 路由切换至 R10 43 条公式全渲染、无障碍语义 1:1、0 泄漏、0 CSP 违规',
        spaR10.rendered === 43 && spaR10.katexCount === 43 && spaR10.mathmlCount === 43 &&
        spaR10.ariaHiddenCount === 43 && spaR10.errors === 0 && spaR10.zeroHeight === 0 &&
        spaR10.emInMath === 0 && !spaR10.leakedLatex && spaR10.cspCount === 0,
        JSON.stringify(spaR10));

      // 快速连续切换 R11 -> R8 (\( ... \)) -> 验证防竞态且无串页
      await page.evaluate(() => {
        location.hash = '#/post/multivariate-timeseries-correlation-lag-analysis';
        setTimeout(() => { location.hash = '#/post/rotating-machinery-vibration-envelope-order-analysis'; }, 30);
      });
      await page.waitForFunction(() => {
        const h1 = document.querySelector('h1.article-detail-title');
        return h1 && h1.textContent.includes('旋转机械') &&
          document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 4;
      }, null, { timeout: 20000 });
      check(tag + 'B5 快速路由切换至 R8 (\\(...\\)) 防竞态且 4/4 渲染', true);

      // 后退 -> 前进 -> 刷新
      await page.goBack();
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 37, null, { timeout: 20000 });
      await page.goForward();
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 4, null, { timeout: 20000 });
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 4, null, { timeout: 20000 });
      check(tag + 'B6 浏览器后退/前进/刷新后数学公式均正常初始化', true);

      // C. 深浅主题切换对比
      await page.goto(base + '/#/post/motion-trajectory-differentiation-vibration-features', { waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 35, null, { timeout: 20000 });
      const lightColor = await page.evaluate(() => getComputedStyle(document.querySelector('.article-detail-body .katex')).color);
      await page.click('#themeToggle');
      await page.waitForTimeout(100);
      const darkColor = await page.evaluate(() => getComputedStyle(document.querySelector('.article-detail-body .katex')).color);
      check(tag + 'B7 深浅主题切换后公式文字色跟随主题变化', lightColor !== darkColor, lightColor + ' vs ' + darkColor);

      // D. 静态页直达 + 移动端 390px 长公式横向滚动不撑破页面
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(base + '/posts/dynamic-motion-planning-cbf-collision-avoidance.html', { waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 28, null, { timeout: 20000 });
      const mobEval = await page.evaluate(() => {
        const blocks = Array.from(document.querySelectorAll('.article-detail-body .math-block'));
        const scrollable = blocks.filter(b => b.scrollWidth > b.clientWidth && getComputedStyle(b).overflowX === 'auto').length;
        return {
          docOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          docScrollWidth: document.documentElement.scrollWidth,
          docClientWidth: document.documentElement.clientWidth,
          scrollable,
          cspCount: (window.__csp || []).length
        };
      });
      check(tag + 'B8 移动端 390px 静态页长公式容器横向滚动且整页零横向溢出、0 CSP 违规',
        !mobEval.docOverflowX && mobEval.scrollable >= 1 && mobEval.cspCount === 0,
        JSON.stringify(mobEval));

      // E. 编辑器实时预览：合法公式 + 非法公式降级 + 货币/代码防误渲染
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(base + '/#/editor', { waitUntil: 'networkidle' });
      await page.waitForSelector('#editorContent');
      const cspBeforeEditorMath = await page.evaluate(() => (window.__csp || []).length);
      await page.fill('#editorContent', '合法 $\\boldsymbol{\\xi}_0 \\in \\mathbb{R}^m$，非法 $\\frac{1$，货币 $100 到 $200，代码 `$\\mathbf{x}$`。');
      await page.waitForFunction(() => {
        const p = document.getElementById('editorPreview');
        return p && p.querySelectorAll('.katex').length === 1 && p.querySelectorAll('.math-error').length === 1;
      }, null, { timeout: 15000 });
      const edEval = await page.evaluate(before => {
        const p = document.getElementById('editorPreview');
        return {
          katex: p.querySelectorAll('.katex').length,
          err: p.querySelectorAll('.math-error').length,
          codeKatex: p.querySelectorAll('code .katex').length,
          text: p.textContent || '',
          mathCspDelta: (window.__csp || []).length - before
        };
      }, cspBeforeEditorMath);
      check(tag + 'B9 编辑器实时预览支持合法公式、非法降级、货币/代码防误渲染且 0 CSP 违规',
        edEval.katex === 1 && edEval.err === 1 && edEval.codeKatex === 0 &&
        edEval.text.includes('$100') && edEval.text.includes('$200') && edEval.mathCspDelta === 0,
        JSON.stringify(edEval));

      // Math-Q1-R1：缩进/围栏代码块、列表/引用块、编辑器预览与静态/SPA 解析一致性
      const r1Fixture = [
        'Example:',
        '',
        '    $$E=mc^2$$',
        '',
        'Actual $y=2$.',
        '',
        '- 列表公式 $a=1$',
        '',
        '  $$b=2$$',
        '',
        '> 引用公式 $c=3$',
        '>',
        '>     \\[notmath\\]'
      ].join('\n');
      await page.fill('#editorContent', r1Fixture);
      await page.waitForFunction(() => {
        const p = document.getElementById('editorPreview');
        return p && p.querySelectorAll('.katex').length === 4;
      }, null, { timeout: 15000 });
      const r1Ed = await page.evaluate(({ fixture, before }) => {
        const p = document.getElementById('editorPreview');
        const preCodes = Array.from(p.querySelectorAll('pre code')).map(el => el.textContent);
        const pre = MathMarkdown.protectMath(fixture);
        const html = DOMPurify.sanitize(MathMarkdown.restoreMath(marked.parse(pre.text), pre.tokens, { prerenderMathML: false }));
        const div = document.createElement('div');
        div.innerHTML = html;
        return {
          katex: p.querySelectorAll('.katex').length,
          mathInCode: p.querySelectorAll('pre [data-math-tex], pre math, pre .katex, code [data-math-tex], code math, code .katex').length,
          preCodes,
          hasRawDisplay: preCodes.some(t => t.includes('$$E=mc^2$$')),
          hasRawBracket: preCodes.some(t => t.includes('\\[notmath\\]')),
          tokens: pre.tokens.map(t => t.tex),
          pipelinePreCodes: Array.from(div.querySelectorAll('pre code')).map(el => el.textContent),
          pipelineMathInCode: div.querySelectorAll('pre [data-math-tex], pre math, pre .katex, code [data-math-tex], code math, code .katex').length,
          cspDelta: (window.__csp || []).length - before
        };
      }, { fixture: r1Fixture, before: cspBeforeEditorMath });
      check(tag + 'B16 Math-Q1-R1 编辑器预览缩进/引用代码块保留原文、合法公式渲染且与 SPA 分词一致',
        r1Ed.katex === 4 && r1Ed.mathInCode === 0 &&
        r1Ed.hasRawDisplay && r1Ed.hasRawBracket &&
        JSON.stringify(r1Ed.preCodes) === JSON.stringify(r1Ed.pipelinePreCodes) &&
        r1Ed.pipelineMathInCode === 0 &&
        JSON.stringify(r1Ed.tokens) === JSON.stringify(['y=2', 'a=1', 'b=2', 'c=3']) &&
        r1Ed.cspDelta === 0,
        JSON.stringify(r1Ed));

      const r1PostId = 'stamping-press-lubrication-multivariate-diagnosis-case';
      const markedRef = require(path.join(ROOT, 'vendor', 'marked.min.js'));
      const r1Md = fs.readFileSync(path.join(ROOT, 'data/posts', r1PostId + '.md'), 'utf8').replace(/\r\n/g, '\n');
      const r1RefDoc = new JSDOM('<body>' + markedRef.parse(r1Md) + '</body>').window.document;
      const r1RefPreCodes = Array.from(r1RefDoc.querySelectorAll('pre code')).map(el => el.textContent);
      await page.goto(base + '/posts/' + r1PostId + '.html', { waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 55, null, { timeout: 20000 });
      const r1Static = await page.evaluate(() => {
        const body = document.querySelector('.article-detail-body');
        return {
          preCodes: Array.from(body.querySelectorAll('pre code')).map(el => el.textContent),
          math: body.querySelectorAll('[data-math-tex]').length,
          mathInCode: body.querySelectorAll('pre [data-math-tex], pre math, pre .katex, code [data-math-tex], code math, code .katex').length,
          csp: (window.__csp || []).length
        };
      });
      await page.goto(base + '/#/post/' + r1PostId, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 55, null, { timeout: 20000 });
      const r1Spa = await page.evaluate(() => {
        const body = document.querySelector('.article-detail-body');
        return {
          preCodes: Array.from(body.querySelectorAll('pre code')).map(el => el.textContent),
          math: body.querySelectorAll('[data-math-tex]').length,
          mathInCode: body.querySelectorAll('pre [data-math-tex], pre math, pre .katex, code [data-math-tex], code math, code .katex').length,
          csp: (window.__csp || []).length
        };
      });
      check(tag + 'B17 Math-Q1-R1 静态页与 SPA 代码块与 CommonMark 一致、代码内零数学节点且 55 条公式完整',
        r1Static.math === 55 && r1Spa.math === 55 &&
        r1Static.preCodes.length === 3 &&
        JSON.stringify(r1Static.preCodes) === JSON.stringify(r1RefPreCodes) &&
        JSON.stringify(r1Static.preCodes) === JSON.stringify(r1Spa.preCodes) &&
        r1Static.mathInCode === 0 && r1Spa.mathInCode === 0 &&
        r1Static.csp === 0 && r1Spa.csp === 0,
        JSON.stringify({ staticMath: r1Static.math, spaMath: r1Spa.math, staticInCode: r1Static.mathInCode, spaInCode: r1Spa.mathInCode, preCount: r1Static.preCodes.length, refPreCount: r1RefPreCodes.length, csp: [r1Static.csp, r1Spa.csp] }));

      check(tag + 'B10 全流程零未捕获 pageerror', pageErrors.length === 0, pageErrors.join('; '));
      await ctx.close();
    }

    // 2) 禁用 JavaScript 后的静态 MathML 可读性
    {
      const noJsCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
      const p = await noJsCtx.newPage();
      await p.goto(base + '/posts/robot-kinematic-calibration-qp-ik.html', { waitUntil: 'load' });
      const mathCount = await p.locator('.article-detail-body math').count();
      const rawDollar = await p.locator('.article-detail-body').evaluate(el => {
        const c = el.cloneNode(true);
        c.querySelectorAll('math, annotation, pre, code').forEach(n => n.remove());
        return /\$\$|\\boldsymbol|\\frac/.test(c.textContent || '');
      });
      check(tag + 'B11 禁用 JavaScript 时静态页保留 43 条原生 MathML 且零源码泄漏',
        mathCount === 43 && !rawDollar, 'mathCount=' + mathCount + ' rawDollar=' + rawDollar);
      await noJsCtx.close();
    }

    // 3) Service Worker（Chromium 下验证：安装 0 KaTeX 预下载、已访问数学页离线可用、未缓存 KaTeX 静态 MathML 可读、SW 版本更新）
    if (engineName === 'chromium') {
      const swCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'allow' });
      await swCtx.route('**/*', route => {
        const u = route.request().url();
        if (u.startsWith('http://127.0.0.1:' + port + '/')) return route.continue();
        return route.abort('blockedbyclient');
      });
      const p = await swCtx.newPage();
      await p.goto(base + '/', { waitUntil: 'networkidle' });
      await p.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 25000 });
      await p.waitForTimeout(1200);

      // 验证 SW 安装/首页访问后未无条件预下载 KaTeX 资源
      const preCachedKatex = await p.evaluate(async () => {
        const keys = await caches.keys();
        const hit = [];
        for (const k of keys) {
          const c = await caches.open(k);
          const reqs = await c.keys();
          for (const r of reqs) {
            if (/katex|math-render/i.test(r.url)) hit.push(r.url);
          }
        }
        return hit;
      });
      check(tag + 'B12 SW 安装与首页访问不无条件预下载 KaTeX 资源', preCachedKatex.length === 0, preCachedKatex.join(','));

      // 未缓存 KaTeX 时模拟 katex.min.js 不可达，静态页仍可保留 MathML 阅读
      overrides['vendor/katex.min.js'] = { status: 503, body: '' };
      await p.goto(base + '/posts/robot-kinematic-calibration-qp-ik.html', { waitUntil: 'networkidle' });
      await p.waitForTimeout(350);
      const fallbackEval = await p.evaluate(() => ({
        mathml: document.querySelectorAll('.article-detail-body math').length,
        fallbackFlag: document.querySelectorAll('.article-detail-body [data-math-fallback="1"]').length,
        bodyLen: (document.querySelector('.article-detail-body') || {}).textContent.trim().length
      }));
      delete overrides['vendor/katex.min.js'];
      check(tag + 'B13 KaTeX 不可达时静态页保留 43 条 MathML 且正文完整可读',
        fallbackEval.mathml === 43 && fallbackEval.fallbackFlag === 43 && fallbackEval.bodyLen > 1000,
        JSON.stringify(fallbackEval));

      // 在线访问含公式 SPA 文章后切离线，验证已访问数学页离线 KaTeX 完整渲染
      await p.goto(base + '/#/post/robot-kinematic-calibration-qp-ik', { waitUntil: 'networkidle' });
      await p.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 43, null, { timeout: 20000 });
      await p.waitForTimeout(300);
      await swCtx.setOffline(true);
      await p.reload({ waitUntil: 'load' });
      await p.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 43, null, { timeout: 20000 });
      const offlineCount = await p.locator('.article-detail-body .katex').count();
      await swCtx.setOffline(false);
      check(tag + 'B14 已访问数学页面离线刷新后 43/43 KaTeX 正常渲染', offlineCount === 43, 'offlineCount=' + offlineCount);

      // SW 版本更新验证（新 CACHE_VERSION 激活并清理旧缓存后数学页仍正常）
      const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
      const curVer = (/const CACHE_VERSION = '([^']+)';/.exec(swSrc) || [])[1];
      const nextVer = curVer + '-t2';
      overrides['sw.js'] = {
        status: 200,
        headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
        body: swSrc.replace("const CACHE_VERSION = '" + curVer + "';", "const CACHE_VERSION = '" + nextVer + "';")
      };
      await p.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r && r.update()));
      await p.waitForFunction(v => caches.keys().then(ks => ks.some(k => k.indexOf(v) !== -1)), nextVer, { timeout: 25000 });
      const p2 = await swCtx.newPage();
      await p2.goto(base + '/#/post/multivariate-timeseries-correlation-lag-analysis', { waitUntil: 'networkidle' });
      await p2.waitForFunction(() => document.querySelectorAll('.article-detail-body [data-math-rendered="1"]').length === 37, null, { timeout: 20000 });
      const postUpCount = await p2.locator('.article-detail-body .katex').count();
      delete overrides['sw.js'];
      check(tag + 'B15 SW 版本升级激活后新页面数学公式 37/37 正常渲染', postUpCount === 37, 'postUpCount=' + postUpCount);

      await swCtx.close();
    }
  } finally {
    await browser.close();
  }
}

(async () => {
  const engines = parseEngines();
  const overrides = Object.create(null);
  const server = createServer(ROOT, overrides);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port + PREFIX;
  try {
    for (const eng of engines) {
      await runForEngine(eng, base, port, overrides);
    }
  } finally {
    server.close();
  }
  console.log('\n共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (failures.length) console.log('失败项: ' + failures.join(', '));
  process.exit(fail === 0 ? 0 : 1);
})();
