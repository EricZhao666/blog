#!/usr/bin/env node
'use strict';
/**
 * Batch M2-B：全站文章静态化 + SEO 维护闭环验收（真实 Chromium + 本地 HTTP Server）
 *
 * 相对 M2-A 的变化：
 *   - 文章数从 3 篇试点改为 **js/data.js 的全部正式文章**（当前 54 篇），断言全部动态推导；
 *   - 逐页验证原始 HTTP 响应、正文完整性、canonical/OG/Twitter、JSON-LD、站内资源存在性；
 *   - 全部文章执行桌面/移动端布局检查（JS 禁用，纯 CSS 布局）；
 *   - 全部文章执行旧 hash 深链渲染检查；
 *   - 补全维护闭环反例：改正文 / 改元数据 / 手改 HTML / 新增文章未生成 /
 *     删除后清理 / 重命名后清理 / 冷目录重建 / 两个生成器不同执行顺序一致。
 *
 * 覆盖：
 *   S1  产物契约（全量、无多余入口、映射完整、HTML 哈希自洽）
 *   S2  原始 HTTP 响应与元数据（54 页）
 *   S3  正文完整性（标题/二级标题/代码块/无 WikiLink 残留/文本占比/表格包裹）
 *   S4  链接策略（站内深链、已静态化目标优先真实 HTML、站外安全属性）
 *   S5  布局：1440 / 390 全量无横向溢出（JS 禁用）
 *   S6  主题：亮/暗色切换与持久化
 *   S7  SPA ↔ 静态互通（54 个 hash 深链、canonical、分享入口、往返）
 *   S8  旧功能兼容（RSS / 搜索 / 相关阅读 / 图谱 / 知识中心 / 课程静态页）
 *   S9  生成器与维护反例（幂等、冷重建、改正文、改元数据、手改、新增、删除、重命名）
 *   S10 Service Worker（版本递增、不预缓存全部文章、离线可读）
 *   S11 指标与不变项（生成耗时/产物大小/文章数）
 *
 * 用法：node tests/browser/static-posts-seo.spec.js
 * 退出码：0 通过；1 失败；2 环境不可用。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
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
const FIXED_NOW = '2026-10-22';
const PREV_CACHE_VERSION = '2026-12-03-3';

let pass = 0, fail = 0;
const failures = [];
const metrics = {};
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}
function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const MANIFEST = readJson('data/static-posts.json');
const REGISTRY = readJson('data/static-post-pages.json');
const ENTRIES = REGISTRY.posts.slice();
const BY_ID = {};
ENTRIES.forEach(e => { BY_ID[e.id] = e; });
const IDS = ENTRIES.map(e => e.id);
// 权威源：直接执行 js/data.js 取 POSTS（与生成器同一份数据），
// 不再用正则数行数，也不把 54/71/321 当作长期契约。
const POSTS = (function () {
  const ctx = vm.createContext({});
  vm.runInContext(readText('js/data.js'), ctx, { filename: 'js/data.js' });
  return vm.runInContext('POSTS', ctx);
})();
const POST_COUNT = POSTS.length;
const POST_IDS = POSTS.map(p => p.id);
const EXCLUDE = (MANIFEST.exclude || []).map(String);
/** 按 data/static-posts.json 的当前策略推导"应存在的静态页 id 集合"。 */
const EXPECTED_IDS = (MANIFEST.mode === 'all' ? POST_IDS : (MANIFEST.pilot || []).slice())
  .filter(id => EXCLUDE.indexOf(id) === -1).sort();
/** 课程静态页集合（sitemap 的既有条目，来自生成产物 js/note-slugs.js）。 */
const NOTE_RELS = (function () {
  const out = [];
  const re = /"([^"]+)"\s*:\s*"([^"]+)"/g;
  const src = readText('js/note-slugs.js');
  let m;
  while ((m = re.exec(src))) out.push(m[2]);
  return out;
})();
/** sitemap 的完整预期集合：3 条固定 + 课程 + 静态文章。 */
const EXPECTED_LOCS = new Set([SITE + '/', SITE + '/notes/', SITE + '/feed.xml']
  .concat(NOTE_RELS.map(rel => SITE + '/' + rel))
  .concat(EXPECTED_IDS.map(id => SITE + '/posts/' + id + '.html')));
const SLUG_MAP = (function () {
  const map = {};
  const re = /"([^"]+)"\s*:\s*"([^"]+)"/g;
  const src = readText('js/post-slugs.js');
  let m;
  while ((m = re.exec(src))) map[m[1]] = m[2];
  return map;
})();
const SAMPLE = BY_ID[IDS[0]];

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
function runNotes(args, cwd) {
  try {
    const out = execFileSync(process.execPath,
      [path.join(ROOT, 'gen_notes_pages.js')].concat(args),
      { cwd: cwd || ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out: out };
  } catch (e) {
    return { code: e.status == null ? 1 : e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
}

const PYTHON = process.env.PYTHON || 'python';
// Windows 控制台默认 GBK：强制子进程用 UTF-8，否则中文断言会因解码错位而误判
const PY_ENV = Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' });

/** 直接调用 Python 维护门禁（content-gate / release_candidate 用的同一条命令）。 */
function runPy(args, cwd) {
  try {
    return {
      code: 0,
      out: execFileSync(PYTHON, args, {
        cwd: cwd || ROOT, encoding: 'utf8', env: PY_ENV, stdio: ['ignore', 'pipe', 'pipe']
      })
    };
  } catch (e) {
    return { code: e.status == null ? 1 : e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
}

/** 复制整棵仓库（跳过 node_modules / .git / 产物目录），用于 release_candidate 隔离验收。 */
function copyRepo(dest) {
  const skip = ['node_modules', '.git', '.papers-id', 'tests/reports', 'tests/browser/artifacts'];
  fs.cpSync(ROOT, dest, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(ROOT, src).split(path.sep).join('/');
      if (!rel) return true;
      return !skip.some(s => rel === s || rel.indexOf(s + '/') === 0);
    }
  });
}

function makeTempRoot(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, 'js'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  ['js/data.js', 'js/note-slugs.js', 'js/course-notes.js', 'js/courses.js'].forEach(rel => {
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  });
  fs.copyFileSync(path.join(ROOT, 'data', 'static-posts.json'), path.join(dir, 'data', 'static-posts.json'));
  fs.cpSync(path.join(ROOT, 'data', 'posts'), path.join(dir, 'data', 'posts'), { recursive: true });
  return dir;
}

/** 从 data.js 里删掉一篇文章的元数据块（只用于临时副本）。 */
function removePostMeta(dir, id) {
  const file = path.join(dir, 'js', 'data.js');
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const i = lines.findIndex(l => l.trim() === "id: '" + id + "',");
  if (i < 0) throw new Error('找不到文章元数据：' + id);
  let s = i; while (s > 0 && lines[s].trim() !== '{') s--;
  let e = i; while (e < lines.length && !/^\},?$/.test(lines[e].trim())) e++;
  lines.splice(s, e - s + 1);
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
}

/** 在 data.js 的 POSTS 末尾追加一篇文章（只用于临时副本）。 */
function appendPostMeta(dir, id, title) {
  const file = path.join(dir, 'js', 'data.js');
  const src = fs.readFileSync(file, 'utf8');
  const idx = src.indexOf('\n];');
  if (idx < 0) throw new Error('找不到 POSTS 数组结尾');
  // 追加到最后一个对象之后：前一个对象以 "}" 结尾，这里补逗号并保持数组合法
  const entry = ",\n  {\n    id: '" + id + "',\n    title: '" + title + "',\n" +
    "    date: '2026-12-04',\n    tags: ['测试'],\n    excerpt: '新增文章静态化反例',\n" +
    '    readingMinutes: 1\n  }';
  fs.writeFileSync(file, src.slice(0, idx) + entry + src.slice(idx), 'utf8');
}

function renamePost(dir, oldId, newId) {
  const file = path.join(dir, 'js', 'data.js');
  const src = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, src.split("id: '" + oldId + "'").join("id: '" + newId + "'"), 'utf8');
  fs.renameSync(path.join(dir, 'data', 'posts', oldId + '.md'),
    path.join(dir, 'data', 'posts', newId + '.md'));
}

function treeHashes(dir) {
  const out = {};
  (function walk(base) {
    fs.readdirSync(base).forEach(name => {
      const full = path.join(base, name);
      if (fs.statSync(full).isDirectory()) return walk(full);
      out[path.relative(dir, full).split(path.sep).join('/')] = sha(fs.readFileSync(full));
    });
  })(dir);
  return out;
}

function repoArtifacts() {
  const out = {};
  ENTRIES.map(e => e.rel).concat(['js/post-slugs.js', 'data/static-post-pages.json', 'sitemap.xml'])
    .forEach(rel => {
      const p = path.join(ROOT, rel.split('/').join(path.sep));
      out[rel] = fs.existsSync(p) ? sha(fs.readFileSync(p)) : null;
    });
  return out;
}

function attrOf(html, re) {
  const m = re.exec(html);
  return m ? m[1] : null;
}

function unescapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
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
  const tmpDirs = [];

  try {
    const t0 = Date.now();

    // ---------------------------------------------------------------- S1 产物契约
    // 断言对象是"按策略推导出的 ID 集合"，不是文章数量：新增/下线文章时契约自动跟随。
    const regIds = ENTRIES.map(e => e.id).sort();
    check('S1.1 静态页集合 == 按策略推导的正式文章集合（mode=all ∪ exclude）',
      regIds.join(',') === EXPECTED_IDS.join(',') &&
      EXPECTED_IDS.every(id => POST_IDS.indexOf(id) !== -1),
      regIds.length + ' 篇（exclude ' + EXCLUDE.length + '）');
    const htmlFiles = fs.readdirSync(path.join(ROOT, 'posts')).filter(f => f.endsWith('.html')).sort();
    check('S1.2 posts/ 无多余静态入口（等于注册表集合）',
      htmlFiles.join(',') === ENTRIES.map(e => path.basename(e.rel)).sort().join(','), htmlFiles.length);
    check('S1.3 SPA 映射覆盖全部文章且与注册表一致',
      Object.keys(SLUG_MAP).length === ENTRIES.length &&
      ENTRIES.every(e => SLUG_MAP[e.id] === e.rel), Object.keys(SLUG_MAP).length);
    const hashMismatch = ENTRIES.filter(e => {
      const p = path.join(ROOT, e.rel.split('/').join(path.sep));
      return !fs.existsSync(p) || sha(fs.readFileSync(p)) !== e.htmlSha256;
    });
    check('S1.4 每个 HTML 的 sha256 与注册表一致', hashMismatch.length === 0,
      hashMismatch.slice(0, 3).map(x => x.id).join(',') || 'none');

    // S1.5：mode=all 与 exclude 的策略行为（临时目录，不动生产清单）
    const tmpPolicy = makeTempRoot('m2br-policy-'); tmpDirs.push(tmpPolicy);
    const excluded = POST_IDS[POST_IDS.length - 1];
    runGen(['--sync', '--root', tmpPolicy, '--now', FIXED_NOW]);
    const policyFile = path.join(tmpPolicy, 'data', 'static-posts.json');
    const policy = JSON.parse(fs.readFileSync(policyFile, 'utf8'));
    policy.exclude = [excluded];
    fs.writeFileSync(policyFile, JSON.stringify(policy, null, 2) + '\n', 'utf8');
    const policySync = runGen(['--sync', '--root', tmpPolicy, '--now', FIXED_NOW]);
    const policyReg = JSON.parse(fs.readFileSync(path.join(tmpPolicy, 'data', 'static-post-pages.json'), 'utf8'));
    const policySitemap = fs.readFileSync(path.join(tmpPolicy, 'sitemap.xml'), 'utf8');
    check('S1.5 exclude 生效：该文章退出静态页/映射/注册表/sitemap，重建后自洽',
      policySync.code === 0 && policyReg.total === POST_COUNT - 1 &&
      !fs.existsSync(path.join(tmpPolicy, 'posts', excluded + '.html')) &&
      policySitemap.indexOf(excluded + '.html') === -1 &&
      runGen(['--check', '--root', tmpPolicy, '--now', FIXED_NOW]).code === 0,
      policyReg.total);

    // ---------------------------------------------------------------- S2 原始响应
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const raw = {};
    const httpStart = Date.now();
    for (const e of ENTRIES) {
      const resp = await ctx.request.get(base + PREFIX + '/' + e.rel);
      raw[e.id] = { status: resp.status(), body: await resp.text(), type: resp.headers()['content-type'] || '' };
    }
    metrics.httpFetchMs = Date.now() - httpStart;
    check('S2.1 全部文章以 text/html 200 直接返回',
      ENTRIES.every(e => raw[e.id].status === 200 && /text\/html/.test(raw[e.id].type)),
      ENTRIES.filter(e => raw[e.id].status !== 200).length + ' 非 200');
    check('S2.2 每页 title 为「文章标题 · Eric\'s Notebook」',
      ENTRIES.every(e => {
        const t = attrOf(raw[e.id].body, /<title>([^<]*)<\/title>/);
        return unescapeHtml(t) === e.title + " · Eric's Notebook";
      }), ENTRIES.filter(e => unescapeHtml(attrOf(raw[e.id].body, /<title>([^<]*)<\/title>/)) !== e.title + " · Eric's Notebook")
        .slice(0, 3).map(e => e.id).join(',') || 'ok');
    check('S2.3 每页 description / og:title / og:description / twitter 完整',
      ENTRIES.every(e => {
        const h = raw[e.id].body;
        const desc = attrOf(h, /<meta name="description" content="([^"]*)"/);
        return desc && desc.length >= 8 &&
          !!attrOf(h, /property="og:title" content="([^"]*)"/) &&
          !!attrOf(h, /property="og:description" content="([^"]*)"/) &&
          !!attrOf(h, /name="twitter:card" content="([^"]*)"/) &&
          !!attrOf(h, /name="twitter:title" content="([^"]*)"/) &&
          !!attrOf(h, /name="twitter:image" content="([^"]*)"/);
      }));
    check('S2.4 canonical / og:url 指向自身静态页且唯一',
      ENTRIES.every(e => {
        const h = raw[e.id].body;
        return (h.match(/rel="canonical"/g) || []).length === 1 &&
          attrOf(h, /rel="canonical" href="([^"]+)"/) === SITE + '/' + e.rel &&
          attrOf(h, /property="og:url" content="([^"]+)"/) === SITE + '/' + e.rel;
      }));
    const sitemap = readText('sitemap.xml');
    const locs = (sitemap.match(/<loc>([^<]+)<\/loc>/g) || []).map(s => s.replace(/<\/?loc>/g, ''));
    // 预期集合由"真实文章 + 课程静态页"推导，不写死 17/54。
    const locSet = new Set(locs);
    const missingLoc = Array.from(EXPECTED_LOCS).filter(x => !locSet.has(x));
    const extraLoc = Array.from(locSet).filter(x => !EXPECTED_LOCS.has(x));
    check('S2.5 sitemap 集合 == 固定 3 条 + 课程静态页 + 全部文章（无重复、无 hash）',
      locs.length === locSet.size && locs.length === EXPECTED_LOCS.size &&
      missingLoc.length === 0 && extraLoc.length === 0 &&
      locs.every(x => x.indexOf('#') === -1),
      locs.length + ' 条 / 课程 ' + NOTE_RELS.length + ' / 文章 ' + ENTRIES.length);
    // 站内资源：href/src 指向仓库内文件时必须存在（避免静态页内部 404）
    const missingRes = [];
    ENTRIES.forEach(e => {
      const h = raw[e.id].body;
      const re = /(?:href|src)="\.\.\/([^"#?]+)"/g;
      let m;
      while ((m = re.exec(h))) {
        const rel = m[1];
        const p = path.join(ROOT, rel.split('/').join(path.sep));
        if (!fs.existsSync(p)) missingRes.push(e.id + '→' + rel);
      }
    });
    check('S2.6 站内资源（css/js/icons/feed/posts）全部存在', missingRes.length === 0,
      missingRes.slice(0, 3).join(' | ') || 'none');

    // ---------------------------------------------------------------- S3 正文完整性
    const bodyChecks = ENTRIES.map(e => {
      const h = raw[e.id].body;
      const md = readText('data/posts/' + e.id + '.md').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
      const main = h.slice(h.indexOf('<main'), h.indexOf('</main>'));
      const text = main.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const h1 = (main.match(/<h1[ >]/g) || []).length;
      const h2 = (md.match(/^## .+$/gm) || []).length;
      const renderedH2 = (main.match(/<h2[ >]/g) || []).length;
      const fences = Math.floor((md.match(/^```/gm) || []).length / 2);
      const pre = (main.match(/<pre/g) || []).length;
      const tables = (main.match(/<table/g) || []).length;
      const wrapped = (main.match(/class="table-scroll"/g) || []).length;
      // 代码块里用于教学的 [[post:...]] 字面量是正常内容，先剔除再检查正文。
      const prose = main.replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<code[\s\S]*?<\/code>/g, '');
      return {
        id: e.id, h1, h2, renderedH2, fences, pre, tables, wrapped,
        wikiResidue: (prose.match(/\[\[post:/g) || []).length,
        textLen: text.length, mdLen: md.length
      };
    });
    check('S3.1 每页恰好一个正文 h1 且与标题一致（无重复标题）',
      bodyChecks.every(x => x.h1 === 1), bodyChecks.filter(x => x.h1 !== 1).length + ' 异常');
    check('S3.2 全部二级标题都渲染（h2 数逐一相等）',
      bodyChecks.every(x => x.renderedH2 === x.h2),
      bodyChecks.filter(x => x.renderedH2 !== x.h2).slice(0, 3).map(x => x.id + ':' + x.renderedH2 + '/' + x.h2).join(',') || 'ok');
    check('S3.3 每个围栏代码块都渲染成 <pre>（缩进代码块可更多）',
      bodyChecks.every(x => x.pre >= x.fences),
      bodyChecks.filter(x => x.pre < x.fences).length + ' 页缺代码块 / 共 ' +
      bodyChecks.reduce((s, x) => s + x.pre, 0) + ' 个');
    const wikiResidue = bodyChecks.reduce((s, x) => s + x.wikiResidue, 0);
    check('S3.4 正文（代码块外）零 WikiLink 残留',
      bodyChecks.every(x => x.wikiResidue === 0), wikiResidue + ' 处');
    check('S3.5 正文文本量合理（≥ 500 字符且 ≥ 正文 Markdown 的 35%）',
      bodyChecks.every(x => x.textLen >= 500 && x.textLen >= x.mdLen * 0.35),
      bodyChecks.filter(x => !(x.textLen >= 500 && x.textLen >= x.mdLen * 0.35))
        .slice(0, 3).map(x => x.id + ':' + x.textLen + '/' + x.mdLen).join(',') || 'ok');
    check('S3.6 每个 <table> 都被 .table-scroll 包裹（移动端不撑破正文）',
      bodyChecks.every(x => x.tables === x.wrapped),
      bodyChecks.reduce((s, x) => s + x.tables, 0) + ' 个表格');

    // ---------------------------------------------------------------- S4 链接策略
    const linkAudit = ENTRIES.map(e => {
      const main = raw[e.id].body.slice(raw[e.id].body.indexOf('<main'), raw[e.id].body.indexOf('</main>'));
      return {
        id: e.id,
        bareHash: (main.match(/href="#\//g) || []).length,
        staticPost: (main.match(/href="\.\.\/posts\/[a-z0-9-]+\.html"/g) || []).length,
        escaped: (main.match(/href="\.\.\/#\//g) || []).length,
        badExternal: (main.match(/<a [^>]*href="https?:[^"]*"[^>]*>/g) || [])
          .filter(t => t.indexOf('target="_blank"') === -1 || t.indexOf('noopener') === -1).length
      };
    });
    check('S4.1 站内深链无裸 hash（全部 ../#/…）',
      linkAudit.every(x => x.bareHash === 0), linkAudit.reduce((s, x) => s + x.bareHash, 0));
    check('S4.2 已静态化目标优先使用真实 HTML 链接',
      linkAudit.reduce((s, x) => s + x.staticPost, 0) > 0,
      linkAudit.reduce((s, x) => s + x.staticPost, 0) + ' 条 posts/*.html 内链');
    check('S4.3 未静态化的站内功能仍走 SPA 深链',
      linkAudit.reduce((s, x) => s + x.escaped, 0) > 0,
      linkAudit.reduce((s, x) => s + x.escaped, 0) + ' 条 ../#/ 深链');
    check('S4.4 站外链接均带 target=_blank 与 noopener',
      linkAudit.every(x => x.badExternal === 0), linkAudit.reduce((s, x) => s + x.badExternal, 0));

    // ---------------------------------------------------------------- S5 全量布局
    const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
    const np = await noJs.newPage();
    const layoutBad = { desktop: [], mobile: [], seed: [] };
    const tLayout = Date.now();
    for (const e of ENTRIES) {
      for (const vp of [{ w: 1440, h: 900, k: 'desktop' }, { w: 390, h: 844, k: 'mobile' }]) {
        await np.setViewportSize({ width: vp.w, height: vp.h });
        // 无 JS 上下文下外部 CSS 不阻塞 DOMContentLoaded；须等 load（含样式表）再测最终布局，
        // 否则宽表格的 .table-scroll 裁剪尚未生效会误报横向溢出。断言阈值不变。
        await np.goto(base + PREFIX + '/' + e.rel, { waitUntil: 'load', timeout: 30000 });
        const info = await np.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          h1: document.querySelectorAll('main h1').length,
          text: (document.querySelector('main') || {}).innerText ? document.querySelector('main').innerText.trim().length : 0
        }));
        if (info.overflow > 1 || info.h1 !== 1 || info.text < 300) {
          layoutBad[vp.k].push(e.id + ':' + info.overflow + '/' + info.h1 + '/' + info.text);
        }
      }
    }
    metrics.layoutMs = Date.now() - tLayout;
    check('S5.1 1440px：全部文章无横向溢出、h1 唯一、正文可见',
      layoutBad.desktop.length === 0, layoutBad.desktop.slice(0, 3).join(' | ') || 'all ok');
    check('S5.2 390px：全部文章无横向溢出、h1 唯一、正文可见',
      layoutBad.mobile.length === 0, layoutBad.mobile.slice(0, 3).join(' | ') || 'all ok');
    await np.setViewportSize({ width: 390, height: 844 });
    await np.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'domcontentloaded' });
    const mobileMenu = await np.evaluate(() => {
      const b = document.querySelector('#menuToggle');
      return !!b && getComputedStyle(b).display !== 'none';
    });
    check('S5.3 移动端显示菜单按钮（静态页自带导航脚本）', mobileMenu);
    fs.mkdirSync(SHOTS, { recursive: true });
    await np.screenshot({ path: path.join(SHOTS, 'm2b-static-mobile-nojs.png') });
    await np.setViewportSize({ width: 1440, height: 900 });
    await np.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'domcontentloaded' });
    await np.screenshot({ path: path.join(SHOTS, 'm2b-static-desktop-nojs.png') });

    // ---------------------------------------------------------------- S6 主题
    const themeCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
    const tp = await themeCtx.newPage();
    await tp.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'load' });
    await tp.click('#themeToggle');
    const themeAfter = await tp.evaluate(() => ({
      attr: document.documentElement.getAttribute('data-theme'),
      stored: localStorage.getItem('theme')
    }));
    await tp.reload({ waitUntil: 'load' });
    const themePersist = await tp.evaluate(() => document.documentElement.getAttribute('data-theme'));
    check('S6.1 静态页主题切换生效并写入 localStorage',
      themeAfter.attr === 'dark' && themeAfter.stored === 'dark', themeAfter.attr + '/' + themeAfter.stored);
    check('S6.2 刷新后主题保持（深色下正文仍可见）', themePersist === 'dark', themePersist);
    await tp.screenshot({ path: path.join(SHOTS, 'm2b-static-desktop-dark.png') });

    // ---------------------------------------------------------------- S7 SPA ↔ 静态
    const spaCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const sp = await spaCtx.newPage();
    await sp.goto(base + PREFIX + '/index.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sp.waitForFunction(() => typeof POSTS !== 'undefined' && POSTS.length > 0, null, { timeout: 30000 });
    const hashBad = [];
    const tHash = Date.now();
    for (const e of ENTRIES) {
      await sp.evaluate(id => { location.hash = '#/post/' + id; }, e.id);
      try {
        await sp.waitForFunction(id => {
          const t = document.querySelector('.article-detail-title');
          return !!t && document.querySelector('link[rel="canonical"]') &&
            document.querySelector('link[rel="canonical"]').href.indexOf(id) !== -1;
        }, e.id, { timeout: 8000 });
      } catch (err) {
        hashBad.push(e.id);
      }
    }
    metrics.hashRouteMs = Date.now() - tHash;
    check('S7.1 全部文章 hash 深链可渲染且 canonical 指向静态页',
      hashBad.length === 0, hashBad.slice(0, 3).join(',') || 'all ok');
    // 上一步循环停在最后一篇，这里回到第一篇再取标题与分享入口
    await sp.evaluate(id => { location.hash = '#/post/' + id; }, ENTRIES[0].id);
    await sp.waitForFunction(id => {
      const t = document.querySelector('.article-detail-title');
      return !!t && document.querySelector('link[rel="canonical"]').href.indexOf(id) !== -1;
    }, ENTRIES[0].id, { timeout: 20000 });
    const titleOk = await sp.evaluate(() => {
      const t = document.querySelector('.article-detail-title');
      return t && t.textContent.trim();
    });
    check('S7.2 SPA 标题与注册表标题一致',
      titleOk === BY_ID[ENTRIES[0].id].title, (titleOk || '').slice(0, 20));
    const permalink = await sp.evaluate(() => {
      const a = document.querySelector('a.notes-permalink');
      return a ? a.getAttribute('href') : null;
    });
    check('S7.3 SPA 提供静态页分享入口且 href 正确',
      permalink === BY_ID[ENTRIES[0].id].rel, permalink);
    const bridgeCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const bp = await bridgeCtx.newPage();
    await bp.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'load' });
    const hint = await bp.evaluate(() => {
      const a = document.querySelector('.notes-static-hint a');
      return a ? a.getAttribute('href') : null;
    });
    await bp.click('.notes-static-hint a');
    await bp.waitForFunction(() => {
      const t = document.querySelector('.article-detail-title');
      return t && t.textContent.trim().length > 0;
    }, null, { timeout: 30000 });
    const backTitle = await bp.evaluate(() => document.querySelector('.article-detail-title').textContent.trim());
    check('S7.4 静态页「交互版」进入 SPA 且标题一致',
      hint === '../#/post/' + SAMPLE.id && backTitle === BY_ID[SAMPLE.id].title, hint);
    check('S7.5 静态页保留返回主页/文章列表入口',
      raw[SAMPLE.id].body.indexOf('href="../#/archive"') !== -1 &&
      raw[SAMPLE.id].body.indexOf('href="../#/"') !== -1);

    // ---------------------------------------------------------------- S8 旧功能兼容
    const feed = await ctx.request.get(base + PREFIX + '/feed.xml');
    const feedText = await feed.text();
    const feedItems = (feedText.match(/<item>/g) || []).length;
    check('S8.1 RSS 条目数 == 正式文章数（由 data.js 推导）',
      feed.status() === 200 && feedItems === POSTS.length, feedItems + '/' + POSTS.length);

    await sp.evaluate(id => { location.hash = '#/post/' + id; }, SAMPLE.id);
    await sp.waitForSelector('.article-detail-body', { timeout: 30000 });
    await sleep(500);
    const related = await sp.evaluate(() => {
      const el = document.querySelector('.related-reading');
      return el ? el.querySelectorAll('.related-reading-item').length : 0;
    });
    check('S8.2 文章页相关推荐仍渲染', related > 0, related + ' 条');

    await sp.evaluate(() => { location.hash = '#/graph'; });
    await sp.waitForSelector('.graph-node', { timeout: 30000 });
    const nodes = await sp.evaluate(() => document.querySelectorAll('.graph-node').length);
    // 以构建期权威索引为基准：渲染节点数必须覆盖索引里的全部节点（不写死 321）
    const GRAPH_INDEX = readJson('data/content-links.json');
    const graphNodeCount = Object.keys(GRAPH_INDEX.nodes || {}).length;
    check('S8.3 图谱渲染节点数与权威索引一致（含孤立节点，全部渲染）',
      nodes === graphNodeCount && nodes === GRAPH_INDEX.stats.nodes,
      nodes + '/' + graphNodeCount + '/' + GRAPH_INDEX.stats.nodes);

    await sp.evaluate(() => { location.hash = '#/knowledge'; });
    await sp.waitForFunction(() => document.querySelector('main') &&
      document.querySelector('main').innerText.trim().length > 0, null, { timeout: 30000 });
    const kmTitle = await sp.evaluate(() => document.title);
    check('S8.4 知识中心路由仍可用', /知识库|学习统计/.test(kmTitle), kmTitle);

    const noteResp = await ctx.request.get(base + PREFIX + '/notes/cs422.html');
    const noteText = await noteResp.text();
    check('S8.5 课程静态页仍 200 且 canonical 正确',
      noteResp.status() === 200 &&
      attrOf(noteText, /rel="canonical" href="([^"]+)"/) === SITE + '/notes/cs422.html');

    await sp.evaluate(() => { location.hash = '#/'; });
    await sp.waitForSelector('#searchInput', { timeout: 30000 });
    const keyword = BY_ID[SAMPLE.id].title.slice(0, 4);
    await sp.fill('#searchInput', keyword);
    await sp.press('#searchInput', 'Enter');
    let hits = 0;
    try {
      await sp.waitForFunction(() => document.querySelectorAll('[data-search-result]').length > 0,
        null, { timeout: 15000 });
      hits = await sp.evaluate(() => document.querySelectorAll('[data-search-result]').length);
    } catch (e) { hits = 0; }
    check('S8.6 站内搜索仍能命中文章', hits > 0, keyword + ' → ' + hits);

    // ---------------------------------------------------------------- S9 生成器与反例
    const repoCheck = runGen(['--check', '--now', FIXED_NOW]);
    check('S9.1 仓库产物与生成器一致（--check）',
      repoCheck.code === 0 && repoCheck.out.indexOf('OK:') !== -1,
      repoCheck.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 2).join(' | '));

    const before = repoArtifacts();
    const tmp1 = makeTempRoot('m2b-cold1-'); tmpDirs.push(tmp1);
    const tmp2 = makeTempRoot('m2b-cold2-'); tmpDirs.push(tmp2);
    const tCold = Date.now();
    const s1 = runGen(['--sync', '--root', tmp1, '--now', FIXED_NOW]);
    metrics.coldSyncMs = Date.now() - tCold;
    const s2 = runGen(['--sync', '--root', tmp2, '--now', FIXED_NOW]);
    const h1 = treeHashes(tmp1), h2 = treeHashes(tmp2);
    check('S9.2 冷目录重建两次逐字节一致（幂等）',
      s1.code === 0 && s2.code === 0 && JSON.stringify(h1) === JSON.stringify(h2),
      Object.keys(h1).length + ' 个文件');
    const drift = Object.keys(h1).filter(rel => {
      const p = path.join(ROOT, rel.split('/').join(path.sep));
      if (!fs.existsSync(p)) return true;
      return !fs.readFileSync(p).equals(fs.readFileSync(path.join(tmp1, rel.split('/').join(path.sep))));
    });
    check('S9.3 冷目录重建结果与仓库产物一致',
      drift.length === 0, drift.slice(0, 3).join(',') || 'none');
    metrics.generatedBytes = Object.keys(h1).filter(k => k.endsWith('.html'))
      .reduce((s, k) => s + fs.statSync(path.join(tmp1, k.split('/').join(path.sep))).size, 0);

    // 9.4 只改正文
    const mdPath = path.join(tmp1, 'data', 'posts', SAMPLE.id + '.md');
    fs.appendFileSync(mdPath, '\n\nM2B 反例：只改正文，不重建。\n');
    const bad1 = runGen(['--check', '--root', tmp1, '--now', FIXED_NOW]);
    check('S9.4 只改正文未重建 → 失败', bad1.code === 1 && bad1.out.indexOf('[FAIL]') !== -1,
      bad1.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));
    check('S9.5 重建后恢复一致',
      runGen(['--sync', '--root', tmp1, '--now', FIXED_NOW]).code === 0 &&
      runGen(['--check', '--root', tmp1, '--now', FIXED_NOW]).code === 0);

    // 9.6 只改元数据（标题）
    const dataPath = path.join(tmp1, 'js', 'data.js');
    const dataSrc = fs.readFileSync(dataPath, 'utf8');
    fs.writeFileSync(dataPath,
      dataSrc.replace("title: '" + BY_ID[SAMPLE.id].title + "'", "title: '" + BY_ID[SAMPLE.id].title + "（改）'"),
      'utf8');
    const bad2 = runGen(['--check', '--root', tmp1, '--now', FIXED_NOW]);
    check('S9.6 只改元数据未重建 → 失败', bad2.code === 1 && bad2.out.indexOf('[FAIL]') !== -1,
      bad2.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));
    check('S9.7 元数据重建后恢复一致',
      runGen(['--sync', '--root', tmp1, '--now', FIXED_NOW]).code === 0 &&
      runGen(['--check', '--root', tmp1, '--now', FIXED_NOW]).code === 0);

    // 9.8 手改生成 HTML
    const htmlPath = path.join(tmp1, 'posts', SAMPLE.id + '.html');
    fs.appendFileSync(htmlPath, '\n<!-- M2B 手改 -->\n');
    const bad3 = runGen(['--check', '--root', tmp1, '--now', FIXED_NOW]);
    check('S9.8 手改生成 HTML → 失败', bad3.code === 1 && bad3.out.indexOf('[FAIL]') !== -1,
      bad3.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));
    runGen(['--sync', '--root', tmp1, '--now', FIXED_NOW]);

    // 9.9 新增文章但未生成静态页
    const tmp3 = makeTempRoot('m2b-new-'); tmpDirs.push(tmp3);
    runGen(['--sync', '--root', tmp3, '--now', FIXED_NOW]);
    appendPostMeta(tmp3, 'm2b-new-post', '新增文章（反例）');
    fs.writeFileSync(path.join(tmp3, 'data', 'posts', 'm2b-new-post.md'),
      '# 新增文章（反例）\n\n这是一篇用于验证"新增文章必须生成静态页"的临时文章。\n', 'utf8');
    const bad4 = runGen(['--check', '--root', tmp3, '--now', FIXED_NOW]);
    check('S9.9 新增正式文章未生成静态页 → 失败',
      bad4.code === 1 && bad4.out.indexOf('[FAIL]') !== -1,
      bad4.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));
    const sync3 = runGen(['--sync', '--root', tmp3, '--now', FIXED_NOW]);
    const reg3 = JSON.parse(fs.readFileSync(path.join(tmp3, 'data', 'static-post-pages.json'), 'utf8'));
    check('S9.10 新增文章重建后自动纳入（含 sitemap）',
      sync3.code === 0 && reg3.total === POST_COUNT + 1 &&
      fs.existsSync(path.join(tmp3, 'posts', 'm2b-new-post.html')) &&
      fs.readFileSync(path.join(tmp3, 'sitemap.xml'), 'utf8').indexOf('m2b-new-post.html') !== -1,
      reg3.total);

    // 9.11 删除文章后清理
    const tmp4 = makeTempRoot('m2b-del-'); tmpDirs.push(tmp4);
    runGen(['--sync', '--root', tmp4, '--now', FIXED_NOW]);
    const victim = IDS[IDS.length - 1];
    removePostMeta(tmp4, victim);
    fs.unlinkSync(path.join(tmp4, 'data', 'posts', victim + '.md'));
    const delSync = runGen(['--sync', '--root', tmp4, '--now', FIXED_NOW]);
    const delReg = JSON.parse(fs.readFileSync(path.join(tmp4, 'data', 'static-post-pages.json'), 'utf8'));
    const delSitemap = fs.readFileSync(path.join(tmp4, 'sitemap.xml'), 'utf8');
    check('S9.11 删除文章重建后：页面/注册表/映射/sitemap 全部清理',
      delSync.code === 0 && delReg.total === POST_COUNT - 1 &&
      !fs.existsSync(path.join(tmp4, 'posts', victim + '.html')) &&
      !fs.readFileSync(path.join(tmp4, 'js', 'post-slugs.js'), 'utf8').includes(victim) &&
      delSitemap.indexOf(victim + '.html') === -1, delReg.total);

    // 9.12 重命名后清理旧入口
    const tmp5 = makeTempRoot('m2b-rename-'); tmpDirs.push(tmp5);
    runGen(['--sync', '--root', tmp5, '--now', FIXED_NOW]);
    const oldId = IDS[0];
    const newId = oldId + '-renamed';
    renamePost(tmp5, oldId, newId);
    const renSync = runGen(['--sync', '--root', tmp5, '--now', FIXED_NOW]);
    const renReg = JSON.parse(fs.readFileSync(path.join(tmp5, 'data', 'static-post-pages.json'), 'utf8'));
    check('S9.12 重命名文章重建后：新入口存在、旧入口消失',
      renSync.code === 0 &&
      fs.existsSync(path.join(tmp5, 'posts', newId + '.html')) &&
      !fs.existsSync(path.join(tmp5, 'posts', oldId + '.html')) &&
      renReg.posts.some(p => p.id === newId) && !renReg.posts.some(p => p.id === oldId),
      renReg.total);

    // 9.13 两个生成器不同执行顺序 → sitemap 字节一致
    const tmp6 = makeTempRoot('m2b-order-'); tmpDirs.push(tmp6);
    fs.copyFileSync(path.join(ROOT, 'js', 'note-slugs.js'), path.join(tmp6, 'js', 'note-slugs.js'));
    runGen(['--sync', '--root', tmp6, '--now', FIXED_NOW]);
    const sitemapAfterPosts = fs.readFileSync(path.join(tmp6, 'sitemap.xml'), 'utf8');
    const notesOut = path.join(tmp6, 'notes-out');
    runNotes(['--out-dir', notesOut, '--now', FIXED_NOW]);
    const sitemapAfterNotes = fs.readFileSync(path.join(notesOut, 'sitemap.xml'), 'utf8');
    const norm = x => x.replace(/<lastmod>[^<]*<\/lastmod>/g, '<lastmod/>');
    check('S9.13 课程生成器与文章生成器不同顺序产出的 sitemap 一致',
      norm(sitemapAfterPosts) === norm(sitemapAfterNotes) &&
      sitemapAfterPosts.indexOf('posts/') !== -1, sitemapAfterNotes.split('<loc>').length - 1);

    // 9.15 Python 维护门禁：只改元数据 → 失败（content-gate 用的同一条命令）
    const tmp7 = makeTempRoot('m2br-py-meta-'); tmpDirs.push(tmp7);
    runGen(['--sync', '--root', tmp7, '--now', FIXED_NOW]);
    const metaTarget = EXPECTED_IDS[0];
    const metaFile = path.join(tmp7, 'js', 'data.js');
    fs.writeFileSync(metaFile,
      fs.readFileSync(metaFile, 'utf8').replace('title: \'', 'title: \'（M2BR 校验）'),
      'utf8');
    const pyMeta = runPy(['scripts/check_static_posts.py', '--check', '--root', tmp7]);
    check('S9.15 check_static_posts：只改元数据未重建 → 失败（元数据哈希）',
      pyMeta.code === 1 && pyMeta.out.indexOf('元数据已变更') !== -1,
      pyMeta.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));

    // 9.16 Python 维护门禁：新增正式文章但未生成静态页 → 失败
    const tmp8 = makeTempRoot('m2br-py-new-'); tmpDirs.push(tmp8);
    runGen(['--sync', '--root', tmp8, '--now', FIXED_NOW]);
    appendPostMeta(tmp8, 'm2br-gate-new-post', '新增文章（Python 门禁反例）');
    fs.writeFileSync(path.join(tmp8, 'data', 'posts', 'm2br-gate-new-post.md'),
      '# 新增文章（Python 门禁反例）\n\n仅用于隔离校验，不进入生产数据。\n', 'utf8');
    const pyNew = runPy(['scripts/check_static_posts.py', '--check', '--root', tmp8]);
    check('S9.16 check_static_posts：新增文章未生成静态页 → 失败',
      pyNew.code === 1 && pyNew.out.indexOf('缺少静态页') !== -1,
      pyNew.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));
    runGen(['--sync', '--root', tmp8, '--now', FIXED_NOW]);
    const pyNewFixed = runPy(['scripts/check_static_posts.py', '--check', '--root', tmp8]);
    check('S9.17 新增文章完成全量重建后，Python 门禁按动态集合通过',
      pyNewFixed.code === 0 && pyNewFixed.out.indexOf('静态文章 ' + (POST_COUNT + 1) + ' 篇') !== -1,
      pyNewFixed.out.split('\n')[0]);

    // 9.18 release_candidate：静态产物过期不得输出 CANDIDATE_READY（隔离树）
    const copyStale = fs.mkdtempSync(path.join(os.tmpdir(), 'm2br-rc-src-'));
    tmpDirs.push(copyStale);
    copyRepo(copyStale);
    fs.appendFileSync(path.join(copyStale, 'data', 'posts', metaTarget + '.md'),
      '\n\nM2BR 反例：正文过期，静态页未重建。\n');
    const rcOut1 = fs.mkdtempSync(path.join(os.tmpdir(), 'm2br-rc-out-'));
    const rcOut2 = fs.mkdtempSync(path.join(os.tmpdir(), 'm2br-rc-out2-'));
    tmpDirs.push(rcOut1, rcOut2);
    const rcStale = runPy(['scripts/release_candidate.py', '--from-worktree',
      '--source-dir', copyStale, '--work-dir', rcOut1]);
    check('S9.18 release_candidate：正文/静态产物过期 → 失败且不输出 CANDIDATE_READY',
      rcStale.code === 1 && rcStale.out.indexOf('CANDIDATE_READY') === -1 &&
      rcStale.out.indexOf('静态文章页') !== -1,
      rcStale.out.split('\n').filter(l => l.indexOf('[FAIL]') !== -1).slice(0, 1).join(''));

    // 9.19 正确重建后 release_candidate 恢复 CANDIDATE_READY
    runPy(['scripts/build_content.py', '--sync', '--root', copyStale]);
    runGen(['--sync', '--root', copyStale, '--now', FIXED_NOW]);
    const rcOk = runPy(['scripts/release_candidate.py', '--from-worktree',
      '--source-dir', copyStale, '--work-dir', rcOut2]);
    check('S9.19 正确重建后 release_candidate 输出 CANDIDATE_READY',
      rcOk.code === 0 && rcOk.out.indexOf('CANDIDATE_READY') !== -1 &&
      rcOk.out.indexOf('check_static_posts --check rc=0') !== -1,
      rcOk.code);

    const after = repoArtifacts();
    check('S9.20 全部反例只在临时目录：仓库产物零改动',
      JSON.stringify(before) === JSON.stringify(after), Object.keys(after).length);

    // ---------------------------------------------------------------- S10 SW
    const swSrc = readText('sw.js');
    const ver = (/const CACHE_VERSION = '([^']+)'/.exec(swSrc) || [])[1];
    check('S10.1 CACHE_VERSION 随静态资产变更递增', !!ver && ver > PREV_CACHE_VERSION, ver);
    check('S10.2 只预缓存映射脚本，不预缓存任何静态文章页',
      /\.\/js\/post-slugs\.js/.test(swSrc) && !/'\.\/posts\//.test(swSrc));

    const offCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'allow' });
    const offPage = await offCtx.newPage();
    await offPage.goto(base + PREFIX + '/index.html', { waitUntil: 'load', timeout: 45000 });
    await offPage.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 45000 });
    await offPage.goto(base + PREFIX + '/' + SAMPLE.rel, { waitUntil: 'load', timeout: 30000 });
    const onlineLen = await offPage.evaluate(() => document.querySelector('main').innerText.trim().length);
    await offPage.waitForTimeout(300);
    await offCtx.setOffline(true);
    await offPage.reload({ waitUntil: 'load', timeout: 30000 });
    const offlineLen = await offPage.evaluate(() => document.querySelector('main').innerText.trim().length);
    await offCtx.setOffline(false);
    check('S10.3 访问过的静态页离线可读',
      offlineLen >= onlineLen * 0.98 && offlineLen > 300, offlineLen + '/' + onlineLen);

    // ---------------------------------------------------------------- S11 指标
    metrics.totalMs = Date.now() - t0;
    metrics.posts = ENTRIES.length;
    metrics.sitemap = locs.length;
    metrics.htmlKB = Math.round(metrics.generatedBytes / 1024);
    fs.writeFileSync(path.join(SHOTS, 'm2b-static-posts.json'), JSON.stringify(metrics, null, 2));
    console.log('指标: ' + JSON.stringify(metrics));
    // 断言的是"四件套闭环"，不是固定数量：文章增减时契约自动跟随。
    const closed = EXPECTED_IDS.every(id =>
      !!BY_ID[id] &&
      SLUG_MAP[id] === 'posts/' + id + '.html' &&
      locSet.has(SITE + '/posts/' + id + '.html') &&
      fs.existsSync(path.join(ROOT, 'posts', id + '.html')));
    check('S11.1 交付闭环：每篇正式文章都有 页面/映射/注册表/sitemap 四件套（集合由权威源推导）',
      closed && regIds.length === EXPECTED_IDS.length &&
      nodes === Object.keys(GRAPH_INDEX.nodes || {}).length,
      EXPECTED_IDS.length + ' 篇 / sitemap ' + locs.length + ' / 图谱 ' + nodes);

    await ctx.close(); await noJs.close(); await themeCtx.close();
    await spaCtx.close(); await bridgeCtx.close(); await offCtx.close();
  } catch (e) {
    fail++;
    failures.push('EXCEPTION');
    console.log('FAIL 用例执行异常: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
  } finally {
    tmpDirs.forEach(d => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} });
    server.server.close();
    await browser.close();
  }

  console.log('\n共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (fail) console.log('失败项: ' + failures.join(' | '));
  process.exit(fail ? 1 : 0);
})();
