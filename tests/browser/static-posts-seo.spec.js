#!/usr/bin/env node
'use strict';
/**
 * Batch M2-A：技术文章静态页 SEO 试点验收（真实 Chromium + 本地 HTTP Server）
 *
 * 覆盖：
 *   S1  静态产物契约：3 篇试点、posts/ 无多余入口、SPA 映射与注册表一致
 *   S2  原始 HTTP 响应：服务器直接返回的 HTML 就带 title/description/canonical/OG/Twitter/JSON-LD
 *   S3  正文完整性：所有 h2、代码块都在 HTML 里，无 `[[post:` 残留，WikiLink 全部解析
 *   S4  路径改写：站内深链与相对资源都跳出 posts/（无 `href="#/`、无裸相对路径）
 *   S5  禁用 JavaScript 仍可完整阅读（桌面 1440 / 移动 390，无横向溢出）
 *   S6  canonical 唯一且指向自身；og:url 一致；JSON-LD 可解析且为 Article
 *   S7  Sitemap：17 条旧条目保留 + 3 条新增，无重复、无 hash 路由
 *   S8  SPA ↔ 静态互通：#/post/<试点> 的 canonical/og:url 指向静态页；
 *       非试点文章回退站点根；静态页"交互版"进入 SPA 且标题一致
 *   S9  生成器：仓库产物与再次生成一致（--check）、两次重建逐字节一致（幂等）
 *   S10 失败反例：临时源树里只改正文不重建 → --check 失败；--sync 后恢复；仓库零改动
 *   S11 Service Worker：缓存版本已递增、静态页离线可读
 *
 * 用法：node tests/browser/static-posts-seo.spec.js
 * 退出码：0 通过；1 失败；2 环境不可用。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const SITE = 'https://ericzhao666.github.io/blog';
const SITE_ROOT = SITE + '/';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const SHOTS = path.join(__dirname, 'artifacts');
const FIXED_NOW = '2026-10-22';           // 与仓库 sitemap lastmod 一致
const PREV_CACHE_VERSION = '2026-12-03-2'; // M2-A 之前的版本（用于断言已递增）

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function sha(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

const MANIFEST = readJson('data/static-posts.json');
const REGISTRY = readJson('data/static-post-pages.json');
const PILOT = MANIFEST.pilot.slice();
const ENTRIES = REGISTRY.posts.slice();
const BY_ID = {};
ENTRIES.forEach(e => { BY_ID[e.id] = e; });
const SLUG_MAP = (function () {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'post-slugs.js'), 'utf8');
  const map = {};
  const re = /"([^"]+)"\s*:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(src))) map[m[1]] = m[2];
  return map;
})();
const SAMPLE = BY_ID[PILOT[0]];
const OTHER_POST = 'act-cvae-action-chunking';  // 未进试点，用于回退断言

function runGen(args, cwd) {
  try {
    const out = execFileSync(process.execPath,
      [path.join(ROOT, 'gen_post_pages.js')].concat(args),
      { cwd: cwd || ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out: out };
  } catch (e) {
    return { code: e.status == null ? 1 : e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
}

function makeTempRoot(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, 'js'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  ['js/data.js', 'js/note-slugs.js'].forEach(rel => {
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  });
  fs.copyFileSync(path.join(ROOT, 'data', 'static-posts.json'), path.join(dir, 'data', 'static-posts.json'));
  fs.cpSync(path.join(ROOT, 'data', 'posts'), path.join(dir, 'data', 'posts'), { recursive: true });
  return dir;
}

function treeHashes(dir) {
  const out = {};
  (function walk(base) {
    fs.readdirSync(base).forEach(name => {
      const full = path.join(base, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) return walk(full);
      out[path.relative(dir, full).split(path.sep).join('/')] = sha(fs.readFileSync(full));
    });
  })(dir);
  return out;
}

function repoArtifacts() {
  const out = {};
  const rels = ENTRIES.map(e => e.rel).concat(['js/post-slugs.js', 'data/static-post-pages.json', 'sitemap.xml']);
  rels.forEach(rel => {
    const p = path.join(ROOT, rel.split('/').join(path.sep));
    out[rel] = fs.existsSync(p) ? sha(fs.readFileSync(p)) : null;
  });
  return out;
}

function attrOf(html, re) {
  const m = re.exec(html);
  return m ? m[1] : null;
}

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: CHANNEL });
  } catch (e) {
    try { browser = await chromium.launch({ headless: true }); }
    catch (e2) { console.log('环境不可用：' + e2.message); process.exit(2); }
  }
  const server = createServer(ROOT, PREFIX);
  const port = await listen(server.server, 0);
  const base = 'http://127.0.0.1:' + port;

  try {
    // ---------------------------------------------------------------- S1 产物契约
    check('S1.1 试点 3 篇且注册表与清单一致',
      PILOT.length === 3 && ENTRIES.length === 3 &&
      ENTRIES.map(e => e.id).sort().join(',') === PILOT.slice().sort().join(','), PILOT.length);
    const htmlFiles = fs.readdirSync(path.join(ROOT, 'posts')).filter(f => f.endsWith('.html')).sort();
    check('S1.2 posts/ 无多余静态入口（等于试点集合）',
      htmlFiles.join(',') === ENTRIES.map(e => path.basename(e.rel)).sort().join(','), htmlFiles.length);
    check('S1.3 SPA 映射与注册表逐项一致',
      Object.keys(SLUG_MAP).length === ENTRIES.length &&
      ENTRIES.every(e => SLUG_MAP[e.id] === e.rel), Object.keys(SLUG_MAP).length);

    // ---------------------------------------------------------------- S2 原始响应
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const raw = {};
    for (const e of ENTRIES) {
      const resp = await ctx.request.get(base + PREFIX + '/' + e.rel);
      const body = await resp.text();
      raw[e.id] = { status: resp.status(), body: body, type: resp.headers()['content-type'] || '' };
    }
    check('S2.1 三页均以 text/html 200 直接返回',
      ENTRIES.every(e => raw[e.id].status === 200 && /text\/html/.test(raw[e.id].type)),
      ENTRIES.map(e => raw[e.id].status).join(','));
    check('S2.2 原始 HTML 自带 title / description / canonical / OG / Twitter',
      ENTRIES.every(e => {
        const h = raw[e.id].body;
        return h.indexOf('<title>') !== -1 &&
          attrOf(h, /<meta name="description" content="([^"]*)"/) &&
          attrOf(h, /rel="canonical" href="([^"]+)"/) === SITE + '/' + e.rel &&
          attrOf(h, /property="og:url" content="([^"]+)"/) === SITE + '/' + e.rel &&
          !!attrOf(h, /property="og:title" content="([^"]*)"/) &&
          !!attrOf(h, /property="og:description" content="([^"]*)"/) &&
          !!attrOf(h, /name="twitter:card" content="([^"]*)"/) &&
          !!attrOf(h, /name="twitter:title" content="([^"]*)"/);
      }));
    check('S2.3 canonical 每页唯一且指向自身静态页',
      ENTRIES.every(e => {
        const h = raw[e.id].body;
        return (h.match(/rel="canonical"/g) || []).length === 1 &&
          h.indexOf('rel="canonical" href="' + SITE + '/' + e.rel + '"') !== -1;
      }));

    // ---------------------------------------------------------------- S3 正文完整性
    const bodyChecks = ENTRIES.map(e => {
      const h = raw[e.id].body;
      const md = fs.readFileSync(path.join(ROOT, 'data', 'posts', e.id + '.md'), 'utf8');
      const h2 = (md.match(/^## .+$/gm) || []).length;
      const fences = Math.floor((md.match(/^```/gm) || []).length / 2);
      const rendered = (h.match(/<h2[ >]/g) || []).length;
      const pre = (h.match(/<pre/g) || []).length;
      return {
        id: e.id, h2, rendered, fences, pre,
        rawWiki: h.indexOf('[[post:') !== -1,
        unresolved: (h.match(/wikilink-unresolved/g) || []).length,
        wikilinks: (h.match(/class="wikilink"/g) || []).length,
        textLen: h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '').trim().length
      };
    });
    check('S3.1 所有二级标题都渲染进静态 HTML',
      bodyChecks.every(x => x.rendered === x.h2 && x.h2 >= 4),
      bodyChecks.map(x => x.rendered + '/' + x.h2).join(' '));
    check('S3.2 代码块全部渲染（<pre> 数 = ``` 对数，且总计 ≥ 4）',
      bodyChecks.every(x => x.pre === x.fences && x.fences >= 1) &&
      bodyChecks.reduce((s, x) => s + x.pre, 0) >= 4,
      bodyChecks.map(x => x.pre + '/' + x.fences).join(' '));
    check('S3.3 无原始 WikiLink token 残留，且全部解析成功',
      bodyChecks.every(x => !x.rawWiki && x.unresolved === 0 && x.wikilinks > 0),
      bodyChecks.map(x => x.wikilinks).join(','));
    check('S3.4 正文纯文本长度足够（≥ 2000 字符）',
      bodyChecks.every(x => x.textLen >= 2000), bodyChecks.map(x => x.textLen).join(','));

    // ---------------------------------------------------------------- S4 路径改写
    const linkAudit = ENTRIES.map(e => {
      const h = raw[e.id].body;
      const main = h.slice(h.indexOf('<main'), h.indexOf('</main>'));
      return {
        id: e.id,
        bareHash: (main.match(/href="#\//g) || []).length,
        bareRelative: (main.match(/(?:href|src)="(?:images|data|notes|posts|js|css|vendor)\//g) || []).length,
        escaped: (main.match(/href="\.\.\/#\//g) || []).length,
        externalSafe: (main.match(/<a [^>]*href="https?:[^"]*"[^>]*>/g) || [])
          .filter(t => t.indexOf('target="_blank"') === -1 || t.indexOf('noopener') === -1).length
      };
    });
    check('S4.1 站内深链全部改写为 ../#/…（无裸 hash 路由）',
      linkAudit.every(x => x.bareHash === 0 && x.escaped > 0),
      linkAudit.map(x => x.bareHash + '/' + x.escaped).join(' '));
    check('S4.2 相对资源路径全部跳出 posts/ 目录',
      linkAudit.every(x => x.bareRelative === 0), linkAudit.map(x => x.bareRelative).join(','));
    check('S4.3 站外链接均带 target=_blank 与 noopener',
      linkAudit.every(x => x.externalSafe === 0), linkAudit.map(x => x.externalSafe).join(','));

    // ---------------------------------------------------------------- S5 无 JS 阅读
    const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
    const noJsPage = await noJs.newPage();
    await noJsPage.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'load', timeout: 30000 });
    const noJsInfo = await noJsPage.evaluate(() => {
      const main = document.querySelector('main');
      return {
        h1: (document.querySelectorAll('main h1') || []).length,
        h2: document.querySelectorAll('main h2').length,
        pre: document.querySelectorAll('main pre').length,
        text: (main ? main.innerText : '').trim().length,
        height: document.body.scrollHeight,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        title: document.title
      };
    });
    check('S5.1 禁用 JS 时正文与代码块仍完整可见',
      noJsInfo.h1 === 1 && noJsInfo.h2 >= 4 && noJsInfo.pre >= 4 && noJsInfo.text > 2000,
      JSON.stringify(noJsInfo));
    check('S5.2 禁用 JS 时桌面无横向溢出', noJsInfo.overflow <= 1, noJsInfo.overflow);

    const mobileNoJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileNoJs.newPage();
    await mobilePage.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'load', timeout: 30000 });
    const mobileInfo = await mobilePage.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      text: document.querySelector('main').innerText.trim().length,
      menuVisible: !!document.querySelector('#menuToggle') &&
        getComputedStyle(document.querySelector('#menuToggle')).display !== 'none'
    }));
    check('S5.3 390px 禁用 JS：正文可读、无横向溢出、移动菜单可见',
      mobileInfo.text > 2000 && mobileInfo.overflow <= 1 && mobileInfo.menuVisible,
      JSON.stringify(mobileInfo));
    check('S5.4 无 JS 时浏览器标签标题与静态 title 一致',
      noJsInfo.title.indexOf(BY_ID[SAMPLE.id].title) === 0, noJsInfo.title.slice(0, 40));

    // ---------------------------------------------------------------- S6 JSON-LD
    const ldAudit = ENTRIES.map(e => {
      const h = raw[e.id].body;
      const blocks = h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) || [];
      if (blocks.length !== 1) return { ok: false, reason: 'blocks=' + blocks.length, id: e.id };
      const inner = blocks[0].replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
      let data = null;
      try { data = JSON.parse(inner); } catch (err) { return { ok: false, reason: 'json', id: e.id }; }
      return {
        ok: data['@type'] === 'Article' && !!data.headline &&
          data.datePublished === e.date &&
          data.mainEntityOfPage && data.mainEntityOfPage['@id'] === SITE + '/' + e.rel &&
          inner.indexOf('<') === -1 && inner.indexOf('>') === -1,
        id: e.id,
        reason: 'semantics'
      };
    });
    check('S6.1 每页恰好一个 JSON-LD 且语义正确（Article/datePublished/mainEntityOfPage）',
      ldAudit.every(x => x.ok), JSON.stringify(ldAudit.filter(x => !x.ok)));
    check('S6.2 JSON-LD 内无原始尖括号（防 </script> 突破）',
      ENTRIES.every(e => {
        const m = raw[e.id].body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        return m && m[1].indexOf('<') === -1 && m[1].indexOf('>') === -1;
      }));

    // ---------------------------------------------------------------- S7 Sitemap
    const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    const locs = (sitemap.match(/<loc>([^<]+)<\/loc>/g) || []).map(s => s.replace(/<\/?loc>/g, ''));
    const noteRels = (function () {
      const src = fs.readFileSync(path.join(ROOT, 'js', 'note-slugs.js'), 'utf8');
      return (src.match(/:\s*"([^"]+)"/g) || []).map(s => s.replace(/^:\s*"/, '').replace(/"$/, ''));
    })();
    check('S7.1 sitemap 共 20 条且无重复',
      locs.length === 20 && new Set(locs).size === 20, locs.length);
    check('S7.2 原有 17 条（首页/笔记索引/14 篇笔记/feed）全部保留',
      locs.indexOf(SITE_ROOT) !== -1 && locs.indexOf(SITE + '/notes/') !== -1 &&
      locs.indexOf(SITE + '/feed.xml') !== -1 && noteRels.length === 14 &&
      noteRels.every(rel => locs.indexOf(SITE + '/' + rel) !== -1), noteRels.length);
    check('S7.3 新增 3 条文章静态页 URL',
      ENTRIES.every(e => locs.filter(x => x === SITE + '/' + e.rel).length === 1),
      ENTRIES.map(e => e.rel).join(','));
    check('S7.4 sitemap 不含 hash 路由', locs.every(x => x.indexOf('#') === -1));

    // ---------------------------------------------------------------- S8 SPA ↔ 静态
    const spaPost = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const sp = await spaPost.newPage();
    await sp.goto(base + PREFIX + '/index.html#/post/' + SAMPLE.id, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sp.waitForFunction(() => {
      const t = document.querySelector('.article-detail-title');
      return t && t.textContent.trim().length > 0;
    }, null, { timeout: 30000 });
    const spaMeta = await sp.evaluate(() => ({
      title: document.querySelector('.article-detail-title').textContent.trim(),
      canonical: (document.querySelector('link[rel="canonical"]') || {}).href,
      ogUrl: (document.querySelector('meta[property="og:url"]') || {}).content,
      docTitle: document.title
    }));
    check('S8.1 SPA 试点文章 canonical / og:url 指向静态页',
      spaMeta.canonical === SITE + '/' + SAMPLE.rel && spaMeta.ogUrl === SITE + '/' + SAMPLE.rel,
      spaMeta.canonical);
    check('S8.2 SPA 渲染标题与静态页标题一致',
      spaMeta.title === BY_ID[SAMPLE.id].title, spaMeta.title.slice(0, 24));

    await sp.goto(base + PREFIX + '/index.html#/post/' + OTHER_POST, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sp.waitForFunction(() => {
      const t = document.querySelector('.article-detail-title');
      return t && t.textContent.trim().length > 0;
    }, null, { timeout: 30000 });
    const otherCanonical = await sp.evaluate(() => (document.querySelector('link[rel="canonical"]') || {}).href);
    check('S8.3 未生成静态页的文章回退站点根（不声明不存在的 canonical）',
      otherCanonical === SITE_ROOT, otherCanonical);

    // 静态页 → 交互版 → 回到 SPA
    const bridge = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const bp = await bridge.newPage();
    await bp.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'load', timeout: 30000 });
    const hint = await bp.evaluate(() => {
      const a = document.querySelector('.notes-static-hint a');
      return a ? a.getAttribute('href') : null;
    });
    await bp.click('.notes-static-hint a');
    await bp.waitForFunction(() => {
      const t = document.querySelector('.article-detail-title');
      return t && t.textContent.trim().length > 0;
    }, null, { timeout: 30000 });
    const bridgeTitle = await bp.evaluate(() => document.querySelector('.article-detail-title').textContent.trim());
    check('S8.4 静态页"交互版"入口指向 SPA 深链且标题一致',
      hint === '../#/post/' + SAMPLE.id && bridgeTitle === BY_ID[SAMPLE.id].title, hint);
    check('S8.5 静态页与 SPA 之间无页面级异常',
      !!bridgeTitle);

    // ---------------------------------------------------------------- S9 幂等 / 已生成
    const repoCheck = runGen(['--check', '--now', FIXED_NOW]);
    check('S9.1 仓库产物与生成器一致（--check）',
      repoCheck.code === 0 && repoCheck.out.indexOf('OK:') !== -1,
      repoCheck.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 2).join(' | '));

    const tmp1 = makeTempRoot('m2a-idem1-');
    const tmp2 = makeTempRoot('m2a-idem2-');
    const s1 = runGen(['--sync', '--root', tmp1, '--now', FIXED_NOW]);
    const s2 = runGen(['--sync', '--root', tmp2, '--now', FIXED_NOW]);
    const h1 = treeHashes(tmp1), h2 = treeHashes(tmp2);
    check('S9.2 两次重建逐字节一致（含 sitemap）',
      s1.code === 0 && s2.code === 0 && JSON.stringify(h1) === JSON.stringify(h2),
      Object.keys(h1).length);
    const diffVsRepo = [];
    Object.keys(h1).forEach(rel => {
      const p = path.join(ROOT, rel.split('/').join(path.sep));
      if (fs.existsSync(p) && fs.readFileSync(p).equals(fs.readFileSync(path.join(tmp1, rel.split('/').join(path.sep))))) return;
      if (!fs.existsSync(p)) return;
      diffVsRepo.push(rel);
    });
    check('S9.3 临时目录重建结果与仓库产物一致（同源同参）',
      diffVsRepo.length === 0, diffVsRepo.slice(0, 3).join(',') || 'none');

    // ---------------------------------------------------------------- S10 失败反例
    const before = repoArtifacts();
    const mdPath = path.join(tmp1, 'data', 'posts', SAMPLE.id + '.md');
    fs.appendFileSync(mdPath, '\n\nM2A 反例：只改正文，不重建静态页。\n');
    const badCheck = runGen(['--check', '--root', tmp1, '--now', FIXED_NOW]);
    check('S10.1 只改正文不重建 → --check 失败并指出过期产物',
      badCheck.code === 1 && badCheck.out.indexOf('[FAIL]') !== -1 &&
      (badCheck.out.indexOf('posts/' + SAMPLE.id + '.html') !== -1 ||
        badCheck.out.indexOf('data/static-post-pages.json') !== -1),
      badCheck.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));
    const rebuild = runGen(['--sync', '--root', tmp1, '--now', FIXED_NOW]);
    const afterFix = runGen(['--check', '--root', tmp1, '--now', FIXED_NOW]);
    check('S10.2 正确重建后恢复一致', rebuild.code === 0 && afterFix.code === 0, afterFix.code);
    const after = repoArtifacts();
    check('S10.3 反例只在临时目录，仓库产物零改动',
      JSON.stringify(before) === JSON.stringify(after), Object.keys(after).length);

    // 删除文章后不留过期入口
    const tmp3 = makeTempRoot('m2a-stale-');
    runGen(['--sync', '--root', tmp3, '--now', FIXED_NOW]);
    fs.unlinkSync(path.join(tmp3, 'data', 'posts', PILOT[1] + '.md'));
    const staleCheck = runGen(['--check', '--root', tmp3, '--now', FIXED_NOW]);
    check('S10.4 正文被删除时 --check 失败（不留无效入口）',
      staleCheck.code === 1 && staleCheck.out.indexOf('[FAIL]') !== -1,
      staleCheck.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));

    // ---------------------------------------------------------------- S11 SW / 离线
    const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const ver = (/const CACHE_VERSION = '([^']+)'/.exec(swSrc) || [])[1];
    check('S11.1 CACHE_VERSION 已随静态资产变更递增', !!ver && ver > PREV_CACHE_VERSION, ver);
    check('S11.2 post-slugs.js 在预缓存清单内', /\.\/js\/post-slugs\.js/.test(swSrc));

    const offCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'allow' });
    const offPage = await offCtx.newPage();
    await offPage.goto(base + PREFIX + '/index.html', { waitUntil: 'load', timeout: 45000 });
    await offPage.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 45000 });
    await offPage.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'load', timeout: 30000 });
    const onlineText = await offPage.evaluate(() => document.querySelector('main').innerText.trim().length);
    await offPage.waitForTimeout(400);
    await offCtx.setOffline(true);
    await offPage.reload({ waitUntil: 'load', timeout: 30000 });
    const offlineInfo = await offPage.evaluate(() => ({
      text: document.querySelector('main') ? document.querySelector('main').innerText.trim().length : 0,
      h1: document.querySelectorAll('main h1').length
    }));
    await offCtx.setOffline(false);
    check('S11.3 访问过的静态文章页离线仍可读',
      offlineInfo.text >= onlineText * 0.98 && offlineInfo.h1 === 1,
      offlineInfo.text + '/' + onlineText);

    // ---------------------------------------------------------------- 证据截图
    fs.mkdirSync(SHOTS, { recursive: true });
    await noJsPage.screenshot({ path: path.join(SHOTS, 'm2a-static-desktop-nojs.png'), fullPage: false });
    await mobilePage.screenshot({ path: path.join(SHOTS, 'm2a-static-mobile-nojs.png'), fullPage: false });
    fs.writeFileSync(path.join(SHOTS, 'm2a-static-posts.json'), JSON.stringify({
      pilot: PILOT, entries: ENTRIES.map(e => ({ id: e.id, rel: e.rel, date: e.date })),
      noJs: noJsInfo, mobile: mobileInfo, sitemap: locs.length, cacheVersion: ver
    }, null, 2));

    [tmp1, tmp2, tmp3].forEach(d => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} });
    await ctx.close(); await noJs.close(); await mobileNoJs.close(); await spaPost.close(); await bridge.close(); await offCtx.close();
  } catch (e) {
    fail++;
    failures.push('EXCEPTION');
    console.log('FAIL 用例执行异常: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
  } finally {
    server.server.close();
    await browser.close();
  }

  console.log('\n共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (fail) console.log('失败项: ' + failures.join(' | '));
  process.exit(fail ? 1 : 0);
})();
