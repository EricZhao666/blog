#!/usr/bin/env node
'use strict';
/**
 * M5C：GitHub Pages 发布边界与公开文件治理正式回归（真实 Chromium + 真实产物服务器）。
 *
 * 覆盖：
 *   P1 白名单构建可复现（Python 双次隔离构建 + Node 独立重算文件数/字节/treeDigest）；
 *   P2 默认拒绝边界（未授权跟踪文件不在产物、被禁止目录/敏感构建清单不公开）；
 *   P3 脱敏审计门禁（0 真实凭据、产物 0 阻断项、历史证据仅保留且不发布）；
 *   P4 受控 artifact server 上全部白名单 URL 200 + 内容哈希一致，排除路径/目录 404；
 *   P5 严格 CSP meta 全页面一致、sitemap/feed/canonical 正确、搜索与图谱数据完整；
 *   P6 真实浏览器：SPA 路由/静态页/404、SW 首次安装与离线、缓存仅包含产物内 scope URL、
 *      CSP 注入真实阻断并记录 violation；
 *   P7 真实 M5A 提交导出 V1 → 当前白名单产物 V2：旧页隔离、首次手动刷新成功、
 *      编辑器正文与草稿恢复、仅一次导航、无 503、无未捕获异常、缓存清理；
 *   P8 M5C-R 最终 Pages tar：按 actions/upload-pages-artifact@v5 官方 tar 语义，
 *      负例默认参数遗漏 .nojekyll，正例 include-hidden-files=true 解包全部白名单文件强一致，
 *      新增未知隐藏文件不得绕过默认拒绝白名单，workflow 部署保护不变。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { createArtifactServer, listen: listenArtifact } = require('./helpers/artifact-server');
const { createSwitchServer, listen: listenSwitch } = require('./helpers/switch-server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const SITE_ROOT = 'https://ericzhao666.github.io/blog/';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const EXECUTABLE = process.env.PW_EXECUTABLE || '';
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const M5A_COMMIT = 'b65c962ff111f59ec42c7ba28b56e776657d773e';
const M5A_VERSION = '2026-12-18-2';
const P1 = 'smart-manufacturing-joint-simulation-case';
const EXPECTED_CSP = "default-src 'self'; script-src 'self' https://giscus.app; style-src 'self' https://giscus.app; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-src https://giscus.app; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'";

const launchOpts = { headless: true };
if (EXECUTABLE) launchOpts.executablePath = EXECUTABLE;
else if (CHANNEL !== 'chromium') launchOpts.channel = CHANNEL;

const checks = [];
function check(name, cond, detail) {
  checks.push({ name, ok: !!cond, detail: detail == null ? '' : String(detail) });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail != null && detail !== '' ? '  (' + String(detail).slice(0, 360) + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

const CSP_COLLECTOR = `(() => {
  window.__m5cCspEvents = window.__m5cCspEvents || [];
  const record = function (e) {
    window.__m5cCspEvents.push({
      violatedDirective: e.violatedDirective || '',
      effectiveDirective: e.effectiveDirective || '',
      blockedURI: e.blockedURI || '',
      disposition: e.disposition || '',
      documentURI: e.documentURI || ''
    });
  };
  document.addEventListener('securitypolicyviolation', record);
  window.__m5cErrors = window.__m5cErrors || [];
  window.addEventListener('error', function (e) { window.__m5cErrors.push(String(e.message || 'error')); });
  window.addEventListener('unhandledrejection', function (e) { window.__m5cErrors.push('unhandledrejection: ' + String(e.reason || '')); });
})();`;

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function readText(file) { return fs.readFileSync(file, 'utf8'); }
function runPython(args) {
  return execFileSync(PYTHON, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 });
}
function httpGet(url, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'GET',
      headers: { 'User-Agent': 'M5C-Publishing-Boundary-Test/1.0', 'Cache-Control': 'no-cache' }
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8'), bytes: body.length, sha256: sha256(body) });
      });
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('http timeout ' + url)));
    req.end();
  });
}
function walkFiles(dir) {
  const out = [];
  (function walk(d, relBase) {
    for (const name of fs.readdirSync(d).sort()) {
      const full = path.join(d, name);
      const rel = relBase ? relBase + '/' + name : name;
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) { out.push({ rel, symlink: true }); continue; }
      if (st.isDirectory()) walk(full, rel);
      else if (st.isFile()) out.push({ rel, size: st.size, full });
    }
  })(dir, '');
  return out.sort((a, b) => a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
}
function mapSiteUrl(raw) {
  const url = String(raw || '').trim();
  if (url === SITE_ROOT || url === SITE_ROOT.replace(/\/$/, '')) return 'index.html';
  if (!url.startsWith(SITE_ROOT)) return null;
  const sub = decodeURIComponent(url.slice(SITE_ROOT.length).split('#')[0].split('?')[0]);
  if (!sub || sub.endsWith('/')) return (sub + 'index.html') || 'index.html';
  return sub;
}
function relUrl(rel) {
  return PREFIX + '/' + rel.split('/').map(encodeURIComponent).join('/');
}
function parseVersion(src, re) { const m = re.exec(src || ''); return m ? m[1] : ''; }

function exportActualM5A(dest, tmpRoot) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = ['index.html', '404.html', 'manifest.json', 'robots.txt', 'feed.xml', 'sw.js',
    'css', 'js', 'vendor', 'icons', 'data', 'notes', 'posts'];
  const tarPath = path.join(tmpRoot, 'm5a-site.tar');
  try {
    execFileSync('git', ['-C', ROOT, 'archive', '--format=tar', '-o', tarPath, M5A_COMMIT, '--'].concat(entries), { stdio: ['ignore', 'ignore', 'pipe'] });
    execFileSync('tar', ['-xf', tarPath, '-C', dest], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    const msg = String(err && (err.stderr || err.message) || err);
    throw new Error('无法从实际 M5A 提交 ' + M5A_COMMIT + ' 导出 V1（CI 需完整 git 历史 fetch-depth: 0）：' + msg.slice(0, 240));
  } finally {
    try { fs.rmSync(tarPath, { force: true }); } catch (e) {}
  }
}

function packExtractForTarVerification(siteDir, tmpDir, includeHidden) {
  const tag = includeHidden ? 'include-hidden-true' : 'include-hidden-false';
  const tarPath = path.join(tmpDir, 'p8-' + tag + '.tar');
  const extractDir = path.join(tmpDir, 'p8-' + tag + '-extracted');
  fs.mkdirSync(extractDir, { recursive: true });
  let tarBin = process.env.TAR_BIN || '';
  if (!tarBin && process.platform === 'win32') {
    try {
      const gitPath = execFileSync('where', ['git'], { encoding: 'utf8' }).split(/\r?\n/).find(Boolean);
      if (gitPath) {
        const cand = path.join(path.dirname(path.dirname(gitPath.trim())), 'usr', 'bin', 'tar.exe');
        if (fs.existsSync(cand)) tarBin = cand;
      }
    } catch (_) {}
  }
  if (!tarBin) tarBin = 'tar';
  const toTarPath = p => {
    if (process.platform === 'win32' && tarBin.includes('Git')) {
      const s = path.resolve(p).replace(/\\/g, '/');
      return /^[A-Za-z]:/.test(s) ? '/' + s[0].toLowerCase() + s.slice(2) : s;
    }
    return p;
  };
  const tarArgs = ['--dereference', '--hard-dereference', '--directory', toTarPath(siteDir), '-cvf', toTarPath(tarPath),
    '--exclude=.git', '--exclude=.github'];
  if (!includeHidden) tarArgs.push('--exclude=.[^/]*');
  tarArgs.push('.');
  execFileSync(tarBin, tarArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
  const listing = execFileSync(tarBin, ['-tf', toTarPath(tarPath)], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .split(/\r?\n/).filter(Boolean);
  const entries = listing.map(x => x.replace(/^\.\//, '').replace(/\/$/, '')).filter(x => x && x !== '.');
  execFileSync(tarBin, ['-xf', toTarPath(tarPath), '-C', toTarPath(extractDir), '--no-same-owner'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const walked = walkFiles(extractDir);
  const symlinks = walked.filter(x => x.symlink).map(x => x.rel);
  const files = walked.filter(x => !x.symlink).map(x => ({
    rel: x.rel, size: x.size, sha256: sha256(fs.readFileSync(x.full))
  }));
  let totalBytes = 0;
  const tree = crypto.createHash('sha256');
  for (const f of files) {
    totalBytes += f.size;
    tree.update(Buffer.from(f.rel, 'utf8'));
    tree.update(Buffer.from([0]));
    tree.update(Buffer.from(f.sha256, 'ascii'));
    tree.update(Buffer.from([10]));
  }
  const njPath = path.join(extractDir, '.nojekyll');
  const njExists = fs.existsSync(njPath) && fs.lstatSync(njPath).isFile();
  const njRaw = njExists ? fs.readFileSync(njPath) : null;
  const excludedProbes = ['.git', '.github', 'tests', 'scripts', 'docs', 'node_modules',
    'README.md', 'package.json', 'package-lock.json', '.gitignore', '.gitattributes',
    'gen_notes_pages.js', 'gen_post_pages.js', 'gen_feed.py', 'scan_codefiles.py',
    'data/static-post-pages.json', 'data/static-posts.json', 'data/posts/manifest.json'];
  const excludedPresent = excludedProbes.filter(rel => fs.existsSync(path.join(extractDir, rel)));
  const forbiddenEntries = entries.filter(e => excludedProbes.some(rel => e === rel || e.startsWith(rel + '/')));
  const hiddenFiles = files.filter(f => f.rel.split('/').some(part => part.startsWith('.'))).map(f => f.rel);
  const hiddenEntries = entries.filter(e => e.split('/').some(part => part.startsWith('.')));
  return {
    tarPath, tarExists: fs.existsSync(tarPath), entries, entriesCount: entries.length,
    files, paths: files.map(f => f.rel), totalBytes, treeDigest: tree.digest('hex'), symlinks,
    nojekyll: {
      present: njExists,
      size: njRaw !== null ? njRaw.length : null,
      sha256: njRaw !== null ? sha256(njRaw) : null,
      text: njRaw !== null ? njRaw.toString('utf8') : null
    },
    excludedPresent, forbiddenEntries, hiddenFiles, hiddenEntries
  };
}

async function poll(fn, predicate, timeout = 12000, interval = 120) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); } catch (e) { last = { error: String(e && e.message || e) }; }
    if (predicate(last)) return { ok: true, value: last };
    await sleep(interval);
  }
  return { ok: false, value: last };
}

async function swInfo(page) {
  return page.evaluate(async () => {
    const queryVersion = w => new Promise(resolve => {
      if (!w) return resolve(null);
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve('timeout'), 800);
      ch.port1.onmessage = e => { clearTimeout(timer); resolve(e.data && e.data.version || null); };
      try { w.postMessage({ type: 'GET_SW_VERSION' }, [ch.port2]); } catch (err) { clearTimeout(timer); resolve(null); }
    });
    let reg = null;
    try { reg = await navigator.serviceWorker.getRegistration(); } catch (err) {}
    const ctrl = navigator.serviceWorker && navigator.serviceWorker.controller;
    const ta = document.getElementById('editorContent');
    const banner = document.getElementById('appUpdateBanner');
    const idMatch = /#\/editor\/([^/?#]+)/.exec(location.hash || '');
    const id = idMatch ? decodeURIComponent(idMatch[1]) : '';
    let draftRaw = '';
    try { draftRaw = id ? (localStorage.getItem('blog_draft_edit::' + id) || '') : ''; } catch (err) {}
    let draftContent = '';
    try { draftContent = draftRaw ? (JSON.parse(draftRaw).content || '') : ''; } catch (err) {}
    return {
      appVersion: window.__APP_VERSION__ || null,
      controller: ctrl ? await queryVersion(ctrl) : null,
      active: reg && reg.active ? await queryVersion(reg.active) : null,
      activeState: reg && reg.active ? reg.active.state : null,
      waiting: reg && reg.waiting ? await queryVersion(reg.waiting) : null,
      installing: !!(reg && reg.installing),
      caches: await caches.keys(),
      hasEditor: !!ta,
      editorValue: ta ? ta.value : '',
      draftRaw,
      draftContent,
      bannerVisible: !!banner && !banner.hidden,
      bannerReason: banner ? (banner.dataset.reason || '') : ''
    };
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm5c-publish-'));
  const siteDir = path.join(tmp, 'site');
  const manifestPath = path.join(tmp, 'artifact-manifest.json');
  const checkPath = path.join(tmp, 'artifact-check.json');
  const auditPath = path.join(tmp, 'publishing-audit.json');
  const auditCsvPath = path.join(tmp, 'tracked-files-classification.csv');
  let browser = null;
  let artifactServer = null;
  let switchServer = null;
  let artifactBase = '';
  const timeline = { scenarios: {}, artifact: {} };

  try {
    console.log('=== P1 白名单构建与可复现性 ===');
    const buildOut = runPython(['scripts/pages_publish_artifact.py', '--root', ROOT, '--out', siteDir, '--manifest-out', manifestPath]);
    const checkOut = runPython(['scripts/pages_publish_artifact.py', '--root', ROOT, '--check', '--json', checkPath]);
    const manifest = readJson(manifestPath);
    const checkRes = readJson(checkPath);
    const swSrc = readText(path.join(siteDir, 'sw.js'));
    const SW_VERSION = parseVersion(swSrc, /const CACHE_VERSION = '([^']+)'/);
    const appSrc = readText(path.join(siteDir, 'js', 'app.js'));
    const APP_VERSION = parseVersion(appSrc, /const APP_VERSION = '([^']+)'/);
    const staticPosts = readJson(path.join(ROOT, 'data', 'static-post-pages.json')).posts || [];
    const staticPostIds = staticPosts.map(p => p.id);

    check('P1.1 白名单构建与双次隔离检查均成功', /PAGES_ARTIFACT_BUILD: PASS/.test(buildOut) && /PAGES_ARTIFACT_CHECK: PASS/.test(checkOut),
      checkOut.trim().slice(0, 200));
    check('P1.2 Python 双次构建可复现（digest/count/bytes/file hash/目录清单全一致）',
      checkRes.ok === true && checkRes.reproducible &&
      checkRes.reproducible.sameDigest && checkRes.reproducible.sameCount && checkRes.reproducible.sameBytes &&
      checkRes.reproducible.sameFileHashes && checkRes.reproducible.sameOutputListing,
      JSON.stringify(checkRes.reproducible));
    check('P1.3 产物 SW/APP 版本一致且为当前正式版本',
      SW_VERSION !== '' && SW_VERSION === APP_VERSION && /^\d{4}-\d{2}-\d{2}-\d+$/.test(SW_VERSION),
      SW_VERSION + ' / ' + APP_VERSION);

    const walked = walkFiles(siteDir);
    const symlinks = walked.filter(x => x.symlink);
    const actualFiles = walked.filter(x => !x.symlink);
    const actualPaths = actualFiles.map(x => x.rel);
    const manifestPaths = manifest.files.map(f => f.path);
    const tree = crypto.createHash('sha256');
    let actualBytes = 0;
    const actualHashes = {};
    for (const item of actualFiles) {
      const raw = fs.readFileSync(item.full);
      const h = sha256(raw);
      actualHashes[item.rel] = { size: raw.length, sha256: h };
      actualBytes += raw.length;
      tree.update(Buffer.from(item.rel, 'utf8')); tree.update(Buffer.from([0]));
      tree.update(Buffer.from(h, 'ascii')); tree.update(Buffer.from([10]));
    }
    const actualDigest = tree.digest('hex');
    const manifestHashes = {};
    for (const f of manifest.files) manifestHashes[f.path] = { size: f.size, sha256: f.sha256 };
    let manifestBytes = 0;
    for (const f of manifest.files) manifestBytes += f.size;
    const catSum = { count: 0, bytes: 0 };
    for (const k of Object.keys(manifest.categories)) {
      catSum.count += manifest.categories[k].count;
      catSum.bytes += manifest.categories[k].bytes;
    }
    check('P1.4 Node 独立重算产物数量/总字节/treeDigest/逐文件哈希与 manifest 完全一致',
      !symlinks.length && walked.length === manifest.summary.fileCount &&
      actualPaths.length === manifestPaths.length &&
      JSON.stringify(actualPaths) === JSON.stringify(manifestPaths.slice().sort()) &&
      actualBytes === manifest.summary.totalBytes && actualDigest === manifest.summary.treeDigest &&
      JSON.stringify(actualHashes) === JSON.stringify(manifestHashes) &&
      catSum.count === manifest.summary.fileCount && catSum.bytes === manifest.summary.totalBytes,
      JSON.stringify({ files: actualPaths.length, bytes: actualBytes, digest: actualDigest, manifestDigest: manifest.summary.treeDigest }));
    check('P1.5 产物运行时闭合无缺失（SW 资产/HTML 引用/manifest 图标/sitemap/feed）',
      manifest.closure && manifest.closure.missingReferences === 0 &&
      manifest.closure.swAssetLists.REQUIRED_ASSETS > 0 && manifest.closure.swAssetLists.OPTIONAL_ASSETS > 0 &&
      manifest.closure.htmlReferences > 1000 && manifest.closure.sitemapUrls > 0 &&
      manifest.closure.manifestIcons === 3 && manifest.closure.feedInternalLinks > 0,
      JSON.stringify(manifest.closure));
    check('P1.6 生成内容规模保持（150 文章静态页/正文，15 笔记页）',
      manifest.generatedContent.posts.count === 150 && manifest.generatedContent.bodies.count === 150 &&
      manifest.generatedContent.notes.count === 15 && staticPosts.length === 150 &&
      actualPaths.filter(p => p.startsWith('posts/') && p.endsWith('.html')).length === 150 &&
      actualPaths.filter(p => p.startsWith('data/posts/') && p.endsWith('.md')).length === 150 &&
      actualPaths.filter(p => p.startsWith('notes/') && p.endsWith('.html')).length === 15,
      JSON.stringify(manifest.generatedContent));

    console.log('\n=== P2 默认拒绝边界与策略闭包 ===');
    const policy = readJson(path.join(ROOT, 'scripts', 'pages_publish_policy.json'));
    const artifactSet = new Set(actualPaths);
    const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0').filter(Boolean);
    const excludedTracked = tracked.filter(p => !artifactSet.has(p));
    const forbiddenPrefixHit = actualPaths.filter(p => policy.denyPrefixes.some(pr => p.startsWith(pr)));
    const forbiddenExactHit = actualPaths.filter(p => policy.denyExact.includes(p));
    const mustNotPublish = [
      'README.md', 'package.json', 'package-lock.json', '.gitignore', '.gitattributes',
      'gen_notes_pages.js', 'gen_post_pages.js', 'gen_feed.py', 'scan_codefiles.py', 'knowledge-import-sample.json',
      'scripts/run_tests.py', 'scripts/release_candidate.py', 'scripts/pages_publish_policy.json',
      'tests/test8.js', 'tests/browser/version-handoff.spec.js', 'tests/browser/publishing-boundary.spec.js',
      'docs/maintenance/M5B_R3_VERSION_HANDOFF_REPORT.md', 'docs/maintenance/M5C_PUBLISHING_BOUNDARY_REPORT.md',
      'data/static-post-pages.json', 'data/static-posts.json', 'data/posts/manifest.json', 'data/course_descriptions.json',
      '.github/workflows/tests.yml', '.github/workflows/content-gate.yml'
    ];
    const leakedMustNot = mustNotPublish.filter(p => artifactSet.has(p) || fs.existsSync(path.join(siteDir, p)));
    check('P2.1 未知/未授权文件默认不进入公开产物（跟踪文件与产物集合无交集泄漏）',
      excludedTracked.length > 900 && leakedMustNot.length === 0 &&
      excludedTracked.every(p => !artifactSet.has(p)),
      JSON.stringify({ tracked: tracked.length, artifact: artifactSet.size, excluded: excludedTracked.length, leaked: leakedMustNot.slice(0, 5) }));
    check('P2.2 产物不含任何 denyPrefixes/denyExact 禁止路径',
      forbiddenPrefixHit.length === 0 && forbiddenExactHit.length === 0 && !artifactSet.has('.github/workflows/tests.yml'),
      JSON.stringify({ prefixHits: forbiddenPrefixHit.slice(0, 3), exactHits: forbiddenExactHit.slice(0, 3) }));
    check('P2.3 公开根文件与 .nojekyll 完整保留',
      ['index.html', '404.html', 'manifest.json', 'robots.txt', 'sitemap.xml', 'feed.xml', 'sw.js', '.nojekyll']
        .every(p => artifactSet.has(p)) && manifest.files.find(f => f.path === '.nojekyll').size === 0,
      JSON.stringify(manifest.rootFiles || ['index.html', '404.html', 'manifest.json', 'robots.txt', 'sitemap.xml', 'feed.xml', 'sw.js', '.nojekyll']));

    console.log('\n=== P3 只读脱敏审计与发布产物扫描 ===');
    const auditOut = runPython(['scripts/audit_publishing_boundary.py', '--root', ROOT, '--ci', '--artifact', siteDir,
      '--json', auditPath, '--csv', auditCsvPath]);
    const audit = readJson(auditPath);
    const auditRows = fs.readFileSync(auditCsvPath, 'utf8').trim().split(/\r?\n/).length - 1;
    check('P3.1 发布边界审计通过：0 真实凭据、0 产物阻断项、无未授权/缺失文件',
      /PUBLISHING_AUDIT: PASS/.test(auditOut) && audit.gate.ok === true &&
      audit.summary.secretRuleOccurrences === 0 && audit.artifactScan.ok === true &&
      audit.artifactScan.blockers.length === 0 && audit.artifactScan.unexpectedFiles.length === 0 &&
      audit.artifactScan.missingFiles.length === 0,
      JSON.stringify(audit.gate));
    check('P3.2 分类统计覆盖五类且当前无确认敏感/待人工敏感项',
      audit.summary.trackedFiles === tracked.length &&
      audit.summary.categoryFiles['1'] === 0 && audit.summary.categoryFiles['2'] === 0 &&
      audit.summary.categoryFiles['3'] > 0 && audit.summary.categoryFiles['4'] > 0 && audit.summary.categoryFiles['5'] > 0 &&
      auditRows === tracked.length,
      JSON.stringify({ tracked: audit.summary.trackedFiles, categories: audit.summary.categoryFiles, rows: auditRows }));
    check('P3.3 产物中无本机绝对路径/凭据；仅正常技术示例网络字段作为 warning',
      audit.artifactScan.blockers.length === 0 && audit.artifactScan.warnings.every(w => w.kind === 'network'),
      JSON.stringify(audit.artifactScan.warnings));
    check('P3.4 审计输出未包含原始敏感值字段（只包含脱敏摘要/计数）',
      !/"(?:token|password|secret|cookie|authorization)"\s*:\s*"[^"]+"/i.test(readText(auditPath)) &&
      Array.isArray(audit.findings) && audit.findings.every(f => Array.isArray(f.redactedDigests)),
      'redaction contract');

    console.log('\n=== P4 受控产物服务器：全部白名单 URL 可访问、排除路径不可访问 ===');
    const artPair = createArtifactServer({ rootDir: siteDir, prefix: PREFIX });
    artifactServer = artPair.server;
    const artPort = await listenArtifact(artifactServer, 0);
    artifactBase = 'http://127.0.0.1:' + artPort;
    const httpFailures = [];
    for (const f of manifest.files) {
      if (f.path === 'index.html') continue;
      const r = await httpGet(artifactBase + relUrl(f.path));
      if (r.status !== 200 || r.bytes !== f.size || r.sha256 !== f.sha256) {
        httpFailures.push({ path: f.path, status: r.status, bytes: r.bytes, sha256: r.sha256 });
      }
    }
    const rootResp = await httpGet(artifactBase + PREFIX + '/');
    const indexEntry = manifest.files.find(f => f.path === 'index.html');
    const notesResp = await httpGet(artifactBase + PREFIX + '/notes/');
    const notesEntry = manifest.files.find(f => f.path === 'notes/index.html');
    check('P4.1 全部 ' + manifest.files.length + ' 个白名单 URL 返回 200 且字节/哈希与 manifest 一致',
      httpFailures.length === 0 && rootResp.status === 200 && rootResp.sha256 === indexEntry.sha256 &&
      notesResp.status === 200 && notesResp.sha256 === notesEntry.sha256,
      JSON.stringify({ files: manifest.files.length, failures: httpFailures.slice(0, 3) }));
    const excludedHttpPaths = [
      'README.md', 'package.json', 'package-lock.json', '.gitignore', '.gitattributes',
      'gen_notes_pages.js', 'gen_post_pages.js', 'gen_feed.py', 'scan_codefiles.py',
      'scripts/run_tests.py', 'scripts/release_candidate.py', 'scripts/pages_publish_policy.json',
      'tests/test8.js', 'tests/browser/version-handoff.spec.js', 'tests/browser/publishing-boundary.spec.js',
      'docs/maintenance/M5B_R3_VERSION_HANDOFF_REPORT.md', 'docs/maintenance/m5b-r3/full-regression-summary.json',
      'data/static-post-pages.json', 'data/static-posts.json', 'data/posts/manifest.json', 'data/course_descriptions.json',
      '.github/workflows/tests.yml', '.github/workflows/content-gate.yml',
      'posts/', 'js/', 'data/', 'docs/', 'tests/', 'scripts/', '.git/HEAD', 'how-to-build'
    ];
    const excludedResults = [];
    for (const p of excludedHttpPaths) {
      const r = await httpGet(artifactBase + PREFIX + '/' + p.split('/').map(encodeURIComponent).join('/'));
      excludedResults.push({ path: p, status: r.status, custom404: r.status === 404 && r.text.indexOf('<h1>404</h1>') !== -1 });
    }
    const not404 = excludedResults.filter(x => x.status !== 404);
    check('P4.2 所有不允许发布的代表路径/目录/未知 SPA 路径通过产物服务器均 404',
      not404.length === 0 &&
      excludedResults.find(x => x.path === 'README.md').custom404 === true &&
      excludedResults.find(x => x.path === 'how-to-build').custom404 === true,
      JSON.stringify({ tested: excludedResults.length, bad: not404.slice(0, 5) }));

    console.log('\n=== P5 CSP / SEO / 搜索与图谱数据完整性（静态产物） ===');
    const htmlFiles = actualPaths.filter(p => p.endsWith('.html'));
    const cspByPath = {};
    const canonicalMismatch = [];
    let canonicalCount = 0;
    for (const rel of htmlFiles) {
      const html = readText(path.join(siteDir, rel));
      const metaTag = /<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(html);
      const metaContent = metaTag ? /\bcontent="([^"]*)"/i.exec(metaTag[0]) : null;
      cspByPath[rel] = metaContent ? metaContent[1] : '';
      const linkTag = /<link[^>]+rel=["']canonical["'][^>]*>/i.exec(html);
      if (linkTag) {
        const href = /href=["']([^"']+)["']/i.exec(linkTag[0]);
        if (href) {
          canonicalCount++;
          if (mapSiteUrl(href[1]) !== rel) canonicalMismatch.push({ rel, href: href[1], mapped: mapSiteUrl(href[1]) });
        }
      }
    }
    const badCspPages = htmlFiles.filter(p => cspByPath[p] !== EXPECTED_CSP);
    const sitemap = readText(path.join(siteDir, 'sitemap.xml'));
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
    const sitemapMissing = locs.filter(l => { const t = mapSiteUrl(l); return !t || !artifactSet.has(t); });
    const feed = readText(path.join(siteDir, 'feed.xml'));
    const feedItems = [...feed.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]);
    const feedLinks = feedItems.map(x => (/<link>([^<]+)<\/link>/.exec(x) || [])[1] || '');
    const feedMissing = feedLinks.filter(l => { const t = mapSiteUrl(l); return !t || !artifactSet.has(t); });
    check('P5.1 全部 167 个公开 HTML 严格 CSP meta 完全一致，无 unsafe-inline/unsafe-eval',
      htmlFiles.length === 167 && badCspPages.length === 0 &&
      !/unsafe-inline|unsafe-eval/i.test(EXPECTED_CSP) &&
      EXPECTED_CSP.indexOf("object-src 'none'") !== -1 && EXPECTED_CSP.indexOf("base-uri 'self'") !== -1,
      JSON.stringify({ pages: htmlFiles.length, bad: badCspPages.slice(0, 4) }));
    check('P5.2 所有静态页 canonical 自洽且数量覆盖文章/笔记/首页',
      canonicalCount >= staticPosts.length + 15 && canonicalMismatch.length === 0,
      JSON.stringify({ canonicalCount, mismatch: canonicalMismatch.slice(0, 3) }));
    check('P5.3 sitemap URL 数量与闭合声明一致且全部指向产物内路径',
      locs.length === manifest.closure.sitemapUrls && locs.length >= 167 && sitemapMissing.length === 0,
      JSON.stringify({ locs: locs.length, missing: sitemapMissing.slice(0, 3) }));
    check('P5.4 RSS 150 个 item 与文章规模一致，内部链接全部有效',
      feedItems.length === staticPosts.length && feedMissing.length === 0,
      JSON.stringify({ items: feedItems.length, missing: feedMissing.slice(0, 3) }));

    const searchIndex = JSON.parse((await httpGet(artifactBase + PREFIX + '/data/search-index.json')).text);
    const contentLinks = JSON.parse((await httpGet(artifactBase + PREFIX + '/data/content-links.json')).text);
    const publicPapers = JSON.parse((await httpGet(artifactBase + PREFIX + '/data/papers/public-papers.json')).text);
    const searchIds = Object.keys(searchIndex);
    const missingSearchIds = staticPostIds.filter(id => searchIds.indexOf(id) === -1);
    check('P5.5 搜索索引/知识图谱/论文公开数据完整且与静态文章规模一致',
      searchIds.length === staticPosts.length && missingSearchIds.length === 0 &&
      contentLinks.postCount === staticPosts.length && Array.isArray(contentLinks.nodes) &&
      contentLinks.nodes.length === 657 && Array.isArray(contentLinks.diagnostics) && contentLinks.diagnostics.length === 0 &&
      Array.isArray(publicPapers) && publicPapers.length === 330 &&
      publicPapers.every(x => x && x.id && x.title),
      JSON.stringify({ search: searchIds.length, nodes: contentLinks.nodes.length, papers: publicPapers.length }));

    console.log('\n=== P6 真实浏览器：CSP 注入阻断 / SPA / SW 首次安装与离线 ===');
    browser = await chromium.launch(launchOpts);

    // ---- CSP 注入（在真实产物页面上注入内联 + 外部恶意脚本，验证被严格 CSP 阻断）
    {
      const ctx = await browser.newContext({ serviceWorkers: 'allow' });
      await ctx.addInitScript(CSP_COLLECTOR);
      const evilHits = { count: 0 };
      await ctx.route('https://evil.example/**', route => {
        evilHits.count++;
        return route.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__m5c_pwned_ext = true;' });
      });
      const page = await ctx.newPage();
      const indexHtml = readText(path.join(siteDir, 'index.html'));
      artPair.state.overrides['/index.html'] = indexHtml.replace('</body>',
        '<script>window.__m5c_pwned_inline = true;</script><script src="https://evil.example/m5c.js"></script></body>');
      const resp = await page.goto(artifactBase + PREFIX + '/', { waitUntil: 'load', timeout: 30000 });
      await sleep(450);
      const state = await page.evaluate(() => ({
        pwnedInline: window.__m5c_pwned_inline === true,
        pwnedExt: window.__m5c_pwned_ext === true,
        events: window.__m5cCspEvents || [],
        meta: (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || ''
      }));
      delete artPair.state.overrides['/index.html'];
      const inlineEv = state.events.some(e => String(e.blockedURI || '').indexOf('inline') !== -1 ||
        String(e.effectiveDirective || e.violatedDirective || '').indexOf('script-src') === 0);
      const extEv = state.events.some(e => String(e.blockedURI || '').indexOf('evil.example') !== -1);
      check('P6.1 产物页面经标准服务器加载，无响应头 CSP，仅靠严格 meta 即可阻断注入脚本',
        resp.status() === 200 && !resp.headers()['content-security-policy'] &&
        state.meta === EXPECTED_CSP && !state.pwnedInline && !state.pwnedExt &&
        evilHits.count === 0 && inlineEv && extEv && state.events.every(e => e.disposition === 'enforce'),
        JSON.stringify({ pwned: [state.pwnedInline, state.pwnedExt], evilHits: evilHits.count, events: state.events.slice(-3) }));
      await ctx.close();
    }

    // ---- 首次安装 + SPA 路由 + 离线
    const ctx = await browser.newContext({ serviceWorkers: 'allow' });
    await ctx.addInitScript(CSP_COLLECTOR);
    const page = await ctx.newPage();
    const errors = [];
    const badResponses = [];
    const failedRequests = [];
    page.on('pageerror', e => errors.push(String(e && e.message || e)));
    page.on('requestfailed', req => {
      if (req.url().indexOf(artifactBase) === 0) failedRequests.push({ url: req.url(), err: req.failure() && req.failure().errorText });
    });
    page.on('response', res => {
      if (res.url().indexOf(artifactBase) === 0 && res.status() >= 400) badResponses.push({ url: res.url(), status: res.status() });
    });
    const homeResp = await page.goto(artifactBase + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__APP_VERSION__ && document.querySelectorAll('#app .article-card').length > 0, null, { timeout: 25000 });
    const home = await page.evaluate(() => ({
      appVersion: window.__APP_VERSION__ || null,
      cards: document.querySelectorAll('#app .article-card').length,
      links: document.querySelectorAll('#app a[href^="#/post/"]').length,
      meta: (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '',
      canonical: (document.querySelector('link[rel="canonical"]') || {}).href || ''
    }));
    check('P6.2 首页首次加载成功、版本正确、严格 CSP 生效、无 4xx/5xx 与请求失败',
      homeResp.status() === 200 && home.appVersion === SW_VERSION && home.cards > 0 && home.links > 0 &&
      home.meta === EXPECTED_CSP && mapSiteUrl(home.canonical) === 'index.html' &&
      badResponses.length === 0 && failedRequests.length === 0,
      JSON.stringify({ ver: home.appVersion, cards: home.cards, bad: badResponses.slice(0, 2), failed: failedRequests.slice(0, 2) }));

    await page.evaluate(() => navigator.serviceWorker.ready);
    const ready = await poll(() => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return {
        ctrl: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
        activeState: reg && reg.active ? reg.active.state : null,
        waiting: !!(reg && reg.waiting), installing: !!(reg && reg.installing)
      };
    }), s => s.ctrl && s.activeState === 'activated' && !s.waiting && !s.installing, 20000, 150);

    // SPA 路由：文章 / 图谱 / 论文 / 知识统计 / 编辑器
    const routeChecks = [];
    await page.evaluate(id => { location.hash = '#/post/' + id; }, P1);
    await page.waitForSelector('.article-detail-body', { timeout: 20000 });
    routeChecks.push({ route: '#/post/' + P1, ok: await page.evaluate(() => document.querySelector('.article-detail-body').innerText.length > 200) });
    await page.evaluate(() => { location.hash = '#/graph'; });
    await page.waitForFunction(() => document.querySelectorAll('.graph-node').length > 0, null, { timeout: 20000 });
    routeChecks.push({ route: '#/graph', ok: await page.evaluate(() => document.querySelectorAll('.graph-node').length > 100) });
    await page.evaluate(() => { location.hash = '#/papers'; });
    await sleep(500);
    routeChecks.push({ route: '#/papers', ok: await page.evaluate(() => location.hash === '#/papers' && document.querySelector('#app').innerText.length > 100) });
    await page.evaluate(() => { location.hash = '#/knowledge?tab=stats'; });
    await page.waitForSelector('#kmList', { timeout: 20000 });
    routeChecks.push({ route: '#/knowledge?tab=stats', ok: await page.evaluate(() => document.querySelector('#kmList').innerText.length > 0) });
    await page.evaluate(id => { location.hash = '#/editor/' + id; }, P1);
    await page.waitForFunction(() => { const t = document.getElementById('editorContent'); return !!t && t.value.length > 50; }, null, { timeout: 20000 });
    routeChecks.push({ route: '#/editor/' + P1, ok: await page.evaluate(() => document.getElementById('editorContent').value.length > 50) });
    check('P6.3 SPA 核心路由（文章/图谱/论文/知识统计/编辑器）在纯产物服务器上均正常渲染',
      routeChecks.every(x => x.ok) && badResponses.length === 0,
      JSON.stringify({ routes: routeChecks, bad: badResponses.slice(0, 3) }));

    // 静态页面与自定义 404
    const postResp = await page.goto(artifactBase + PREFIX + '/posts/' + encodeURIComponent(P1) + '.html', { waitUntil: 'load', timeout: 30000 });
    const postStatic = await page.evaluate(() => ({ title: document.title, h1: (document.querySelector('h1') || {}).textContent || '', len: document.body.innerText.length }));
    const notesRespBrowser = await page.goto(artifactBase + PREFIX + '/notes/index.html', { waitUntil: 'load', timeout: 30000 });
    const notesStatic = await page.evaluate(() => ({ title: document.title, len: document.body.innerText.length }));
    const notFoundResp = await page.goto(artifactBase + PREFIX + '/how-to-build', { waitUntil: 'load', timeout: 30000 });
    const notFoundRaw = await httpGet(artifactBase + PREFIX + '/how-to-build');
    await sleep(250);
    const notFoundRedirected = await page.evaluate(() => ({
      path: location.pathname,
      cards: document.querySelectorAll('#app .article-card').length
    }));
    check('P6.4 静态文章页/笔记页/自定义 404（含 404.js 跳回入口）在产物服务器上均正常',
      postResp.status() === 200 && postStatic.title.length > 0 && postStatic.h1.length > 0 && postStatic.len > 500 &&
      notesRespBrowser.status() === 200 && notesStatic.len > 200 &&
      notFoundResp.status() === 404 && notFoundRaw.status === 404 &&
      /<h1>\s*404\s*<\/h1>/i.test(notFoundRaw.text) && notFoundRaw.text.indexOf('页面不存在') !== -1 &&
      notFoundRedirected.path === PREFIX + '/' && notFoundRedirected.cards > 0,
      JSON.stringify({ post: { status: postResp.status(), title: postStatic.title.slice(0, 40), len: postStatic.len },
        notes: { status: notesRespBrowser.status(), len: notesStatic.len },
        notFound: { status: notFoundResp.status(), rawHas404: /<h1>\s*404\s*<\/h1>/i.test(notFoundRaw.text), redirected: notFoundRedirected } }));

    // SW 缓存 scope 与白名单闭包
    const cacheState = await page.evaluate(async () => {
      const names = await caches.keys();
      const entries = [];
      for (const name of names) {
        const c = await caches.open(name);
        for (const req of await c.keys()) entries.push({ cache: name, url: req.url });
      }
      return { names, entries };
    });
    const cacheViolations = [];
    const swInternalCacheKeys = new Set(['__m5a_legacy_clients__']); // sw.js LEGACY_META_KEY：版本交接元数据，不是公开资源
    for (const e of cacheState.entries) {
      const u = new URL(e.url);
      if (u.origin !== artifactBase) { cacheViolations.push({ url: e.url, reason: 'origin' }); continue; }
      if (u.pathname !== PREFIX && u.pathname.indexOf(PREFIX + '/') !== 0) { cacheViolations.push({ url: e.url, reason: 'scope' }); continue; }
      let rel = decodeURIComponent(u.pathname.slice(PREFIX.length) || '/');
      if (rel === '') rel = '/';
      if (rel.endsWith('/')) rel += 'index.html';
      rel = rel.replace(/^\/+/, '');
      if (swInternalCacheKeys.has(rel)) continue;
      if (!artifactSet.has(rel)) cacheViolations.push({ url: e.url, reason: 'not-in-artifact', rel });
    }
    check('P6.5 SW 首次安装/接管成功，缓存名与当前版本一致且全部缓存 URL 位于 /blog/ scope 并在白名单产物内',
      ready.ok && cacheState.names.length === 2 &&
      cacheState.names.every(n => n.indexOf(SW_VERSION) !== -1) &&
      cacheState.entries.length > 0 && cacheViolations.length === 0,
      JSON.stringify({ ready: ready.value, names: cacheState.names, cached: cacheState.entries.length, violations: cacheViolations.slice(0, 3) }));

    // 离线恢复首页与已缓存 SPA 深链
    await page.evaluate(id => { location.hash = '#/post/' + id; }, P1);
    await page.waitForSelector('.article-detail-body', { timeout: 15000 });
    await ctx.setOffline(true);
    let offlineState = null;
    try {
      await page.goto(artifactBase + PREFIX + '/', { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => window.__APP_VERSION__ && document.querySelectorAll('#app .article-card').length > 0, null, { timeout: 15000 });
      const homeOff = await page.evaluate(() => ({ ver: window.__APP_VERSION__, cards: document.querySelectorAll('#app .article-card').length }));
      await page.evaluate(id => { location.hash = '#/post/' + id; }, P1);
      await page.waitForSelector('.article-detail-body', { timeout: 15000 });
      const deepOff = await page.evaluate(() => ({ hash: location.hash, len: document.querySelector('.article-detail-body').innerText.length }));
      offlineState = { homeOff, deepOff };
    } catch (e) {
      offlineState = { error: String(e && e.message || e) };
    }
    await ctx.setOffline(false);
    check('P6.6 离线状态下首次安装的 SW 可恢复首页与已访问 SPA 深链，无未捕获异常',
      offlineState && offlineState.homeOff && offlineState.homeOff.ver === SW_VERSION &&
      offlineState.homeOff.cards > 0 && offlineState.deepOff && offlineState.deepOff.len > 200 && errors.length === 0,
      JSON.stringify({ offline: offlineState, errors: errors.slice(0, 3) }));

    await ctx.close();

    console.log('\n=== P7 真实 M5A → 白名单产物 V2：旧页隔离 + 首次手动刷新 + 草稿恢复 ===');
    const m5aDir = path.join(tmp, 'm5a');
    exportActualM5A(m5aDir, tmp);
    const m5aSw = readText(path.join(m5aDir, 'sw.js'));
    check('P7.0 V1 来自真实 M5A 提交且版本为 2026-12-18-2',
      parseVersion(m5aSw, /const CACHE_VERSION = '([^']+)'/) === M5A_VERSION && SW_VERSION !== M5A_VERSION,
      'v1=' + parseVersion(m5aSw, /const CACHE_VERSION = '([^']+)'/) + ' v2=' + SW_VERSION);

    const swPair = createSwitchServer({ roots: [m5aDir, siteDir], prefix: PREFIX });
    switchServer = swPair.server;
    const swState = swPair.state;
    const swPort = await listenSwitch(switchServer, 0);
    const swBase = 'http://127.0.0.1:' + swPort;

    const vctx = await browser.newContext({ serviceWorkers: 'allow' });
    const vpage = await vctx.newPage();
    const vErrors = [];
    const vRec = { nav: [], responses: [], timeline: [] };
    vpage.on('pageerror', e => vErrors.push(String(e && e.message || e)));
    vpage.on('request', r => {
      if (r.isNavigationRequest() && r.frame() === vpage.mainFrame()) {
        vRec.nav.push(r.url());
        vRec.timeline.push({ t: Date.now(), ev: 'navigation-request', url: (r.url().split(PREFIX)[1] || '/') });
      }
    });
    vpage.on('response', r => {
      if (r.url().indexOf(swBase) !== 0) return;
      const url = r.url().split(PREFIX)[1] || '/';
      vRec.responses.push({ url, status: r.status(), mismatch: r.headers()['x-app-version-mismatch'] || '' });
      if (r.status() >= 400 || /\.md$|\/js\/app\.js$|\/js\/editor\.js$/.test(url)) {
        vRec.timeline.push({ t: Date.now(), ev: 'resource-response', url, status: r.status(), mismatch: r.headers()['x-app-version-mismatch'] || '' });
      }
    });

    const mark = 'M5C-ARTIFACT-FIRST-REFRESH-DRAFT';
    await vpage.goto(swBase + PREFIX + '/#/editor/' + P1, { waitUntil: 'load', timeout: 60000 });
    await vpage.waitForFunction(() => { const t = document.getElementById('editorContent'); return !!t && t.value.length > 50; }, null, { timeout: 30000 });
    const initialStable = await poll(() => swInfo(vpage), s =>
      s.appVersion === M5A_VERSION && s.controller === M5A_VERSION && s.active === M5A_VERSION &&
      !s.waiting && !s.installing, 25000, 150);
    await vpage.fill('#editorContent', mark);
    await vpage.waitForFunction(args => {
      const raw = localStorage.getItem('blog_draft_edit::' + args.id) || '';
      return raw.indexOf(args.mark) !== -1;
    }, { id: P1, mark }, { timeout: 8000 });
    const before = await swInfo(vpage);
    check('P7.1 V1 编辑器就绪、草稿写入成功、初始 M5A 版本稳定',
      initialStable.ok && before.appVersion === M5A_VERSION && before.controller === M5A_VERSION &&
      before.hasEditor && before.editorValue === mark && before.draftContent === mark && vErrors.length === 0,
      JSON.stringify({ ver: before.appVersion, ctrl: before.controller, editor: before.hasEditor, draft: before.draftContent.slice(0, 32) }));

    // 发布 V2，让旧页面后台检测更新；不自动刷新旧页
    swState.active = 1;
    await vpage.evaluate(() => navigator.serviceWorker.getRegistration()
      .then(r => r && r.update && r.update()).catch(() => null)).catch(() => {});
    const banner = await poll(() => vpage.evaluate(() => {
      const b = document.getElementById('appUpdateBanner');
      return { visible: !!b && !b.hidden, reason: b ? (b.dataset.reason || '') : '', ver: window.__APP_VERSION__ };
    }), x => x.visible, 15000, 150);
    const oldIso = await vpage.evaluate(async () => {
      const r = await fetch('js/tech-navigation.js');
      const body = await r.text();
      return { status: r.status, mismatch: r.headers.get('X-App-Version-Mismatch') || '', mark: window.__LAZY_MARK_TECH__ || null, body: body.slice(0, 80) };
    });
    const oldState = await swInfo(vpage);
    check('P7.2 V2 发布后旧页面不自动刷新，保持 M5A/草稿，显示更新横幅且延迟资源仍被 503 隔离',
      banner.ok && banner.value.ver === M5A_VERSION && oldState.appVersion === M5A_VERSION &&
      oldState.hasEditor && oldState.editorValue === mark && oldState.draftContent === mark &&
      oldState.bannerVisible === true && oldIso.status === 503 && oldIso.mismatch === '1' && oldIso.mark === null,
      JSON.stringify({ banner: banner.value, iso: oldIso, ver: oldState.appVersion }));

    vRec.nav.length = 0; vRec.responses.length = 0;
    vRec.timeline.push({ t: Date.now(), ev: 'click-manual-refresh' });
    const navP = vpage.waitForNavigation({ waitUntil: 'load', timeout: 30000 }).catch(() => null);
    await vpage.click('#appUpdateReload');
    await navP;
    await vpage.waitForFunction(() => !!document.getElementById('editorContent'), null, { timeout: 25000 }).catch(() => {});
    const settled = await poll(() => swInfo(vpage), s =>
      s.appVersion === SW_VERSION && s.controller === SW_VERSION && s.active === SW_VERSION &&
      s.waiting === null && !s.installing && s.hasEditor && s.editorValue === mark &&
      s.draftContent === mark && s.caches.length === 2 && s.caches.every(n => n.indexOf(SW_VERSION) !== -1),
      15000, 150);
    const after = settled.value;
    const bodyResp = vRec.responses.find(r => r.url.indexOf('/data/posts/' + P1 + '.md') === 0);
    const badAfter = vRec.responses.filter(r => r.status >= 400 || r.mismatch);
    const any503 = vRec.responses.filter(r => r.status === 503);
    check('P7.3 首次手动刷新仅发生一次导航，进入 V2 且编辑器正文/未保存草稿完整恢复',
      vRec.nav.length === 1 && settled.ok && after.appVersion === SW_VERSION &&
      after.hasEditor && after.editorValue === mark && after.draftContent === mark && after.draftRaw.indexOf(mark) !== -1,
      JSON.stringify({ nav: vRec.nav.length, ver: after.appVersion, hasEditor: after.hasEditor, val: after.editorValue.slice(0, 32) }));
    check('P7.4 首刷正文请求 200，无 503/版本不匹配/4xx/5xx，无未捕获异常',
      !!bodyResp && bodyResp.status === 200 && bodyResp.mismatch === '' && any503.length === 0 &&
      badAfter.length === 0 && vErrors.length === 0,
      JSON.stringify({ bodyResp, bad: badAfter.slice(0, 3), errors: vErrors.slice(0, 2) }));
    check('P7.5 首刷后 V2 SW 完成接管且新旧缓存清理为仅 V2 两份缓存',
      after.active === SW_VERSION && after.controller === SW_VERSION && after.waiting === null &&
      after.caches.length === 2 && after.caches.every(n => n.indexOf(SW_VERSION) !== -1) &&
      !after.caches.some(n => n.indexOf(M5A_VERSION) !== -1),
      JSON.stringify({ active: after.active, ctrl: after.controller, caches: after.caches }));
    await vctx.close();

    console.log('\n=== P8 最终 Pages tar 打包完整性（actions/upload-pages-artifact@v5 真实 tar 语义） ===');
    const deployWfText = readText(path.join(ROOT, '.github', 'workflows', 'pages-artifact-deploy.yml'));
    const p8PkgIndex = deployWfText.indexOf('\n  package-verify:\n');
    const p8DeployIndex = deployWfText.indexOf('\n  deploy:\n');
    const p8SearchStart = p8PkgIndex >= 0 ? p8PkgIndex : p8DeployIndex;
    const p8UsesIndex = p8SearchStart >= 0 ? deployWfText.indexOf('uses: actions/upload-pages-artifact@v5', p8SearchStart) : -1;
    let p8StepBlock = '';
    if (p8UsesIndex !== -1) {
      const stepStart = deployWfText.lastIndexOf('- name:', p8UsesIndex);
      const afterUsesLine = deployWfText.indexOf('\n', p8UsesIndex);
      const nextStep = deployWfText.indexOf('\n      - ', afterUsesLine);
      p8StepBlock = deployWfText.slice(stepStart, nextStep === -1 ? deployWfText.length : nextStep);
    }
    const p8WorkflowDirectOk = p8DeployIndex !== -1 && p8UsesIndex !== -1 && stepStartSafe(p8StepBlock) &&
      deployWfText.indexOf('workflow_dispatch:') !== -1 &&
      !/^\s*(pull_request|schedule):/m.test(deployWfText) &&
      /default:\s*'false'/.test(deployWfText) &&
      deployWfText.indexOf("inputs.deploy == 'true'") !== -1 &&
      deployWfText.indexOf("github.event_name == 'workflow_dispatch'") !== -1 &&
      /environment:\s*\n\s*name:\s*github-pages/.test(deployWfText) &&
      /^permissions:\s*\{\}\s*$/m.test(deployWfText) &&
      deployWfText.indexOf('pages: write') !== -1 && deployWfText.indexOf('id-token: write') !== -1;
    function stepStartSafe(block) {
      return /^\s+path:\s*_site\s*$/m.test(block) && /^\s+include-hidden-files:\s*true\s*$/m.test(block) &&
        !/^\s+include-hidden-files:\s*false\s*$/m.test(block);
    }
    const p8Neg = packExtractForTarVerification(siteDir, tmp, false);
    const p8Pos = packExtractForTarVerification(siteDir, tmp, true);
    const p8NegMissing = manifestPaths.filter(p => p8Neg.paths.indexOf(p) === -1);
    const p8NegExtra = p8Neg.paths.filter(p => manifestPaths.indexOf(p) === -1);
    const p8PosMap = new Map(p8Pos.files.map(f => [f.rel, f]));
    const p8PosMatchesManifest = p8Pos.files.length === manifestPaths.length &&
      JSON.stringify(p8Pos.paths.slice().sort()) === JSON.stringify(manifestPaths.slice().sort()) &&
      manifest.files.every(f => {
        const t = p8PosMap.get(f.path);
        return !!t && t.size === f.size && t.sha256 === f.sha256;
      });
    const p8TarJsonPath = path.join(tmp, 'pages-tar-verification.json');
    const p8ScriptOut = runPython(['scripts/verify_pages_tar.py', '--root', ROOT, '--json', p8TarJsonPath]);
    const p8Script = readJson(p8TarJsonPath);
    const p8ScriptFiles = (p8Script.positiveCase && Array.isArray(p8Script.positiveCase.files)) ? p8Script.positiveCase.files : [];
    const p8ScriptFilesOk = p8ScriptFiles.length === manifestPaths.length &&
      JSON.stringify(p8ScriptFiles.map(f => f.path)) === JSON.stringify(manifestPaths.slice().sort()) &&
      p8ScriptFiles.every(f => /^[0-9a-f]{64}$/.test(f.sha256) &&
        manifestHashes[f.path] && manifestHashes[f.path].size === f.size && manifestHashes[f.path].sha256 === f.sha256);

    check('P8.0 部署 workflow 在打包链路显式 include-hidden-files: true，受控触发/默认 false/github-pages/全门禁与最小权限保护不变',
      p8WorkflowDirectOk && p8Script.workflow && p8Script.workflow.ok === true &&
      p8Script.workflow.controlledTriggersOk === true && p8Script.workflow.deployDefaultFalse === true &&
      p8Script.workflow.deployRequiresExplicitTrue === true && p8Script.workflow.githubPagesEnvironmentPreserved === true &&
      p8Script.workflow.topLevelPermissionsEmpty === true && p8Script.workflow.buildJobPermissionsUnchanged === true &&
      p8Script.workflow.packageVerifyJobPermissionsOk === true &&
      p8Script.workflow.deployJobPermissionsUnchanged === true &&
      p8Script.workflow.hasDownloadedDirManifestGate === true &&
      p8Script.workflow.hasActualPagesTarGate === true &&
      p8Script.workflow.deployBlockedOnPackageVerify === true &&
      p8Script.workflow.autoGatesOk === true &&
      p8Script.workflow.uploadPagesArtifactStep.found === true &&
      p8Script.workflow.uploadPagesArtifactStep.inPackagingChain === true &&
      p8Script.workflow.uploadPagesArtifactStep.path === '_site' &&
      p8Script.workflow.uploadPagesArtifactStep.includeHiddenFiles === true,
      JSON.stringify({ direct: p8WorkflowDirectOk, step: p8Script.workflow && p8Script.workflow.uploadPagesArtifactStep,
        errors: p8Script.workflow && p8Script.workflow.errors }));
    check('P8.1 默认 include-hidden-files=false 官方 tar 负例复现：仅 .nojekyll 被排除，文件数为白名单-1 且 digest 与白名单不一致',
      !p8Neg.nojekyll.present && p8Neg.files.length === manifestPaths.length - 1 && p8Neg.totalBytes === manifest.summary.totalBytes &&
      p8NegMissing.length === 1 && p8NegMissing[0] === '.nojekyll' && p8NegExtra.length === 0 &&
      p8Neg.hiddenFiles.length === 0 && p8Neg.treeDigest !== manifest.summary.treeDigest,
      JSON.stringify({ files: p8Neg.files.length, missing: p8NegMissing, digest: p8Neg.treeDigest, expected: manifest.summary.treeDigest }));
    check('P8.2 显式 include-hidden-files=true 真实 tar 解包后白名单全部文件 / 实时总字节 / treeDigest 及逐文件 SHA-256 与白名单完全一致',
      p8Pos.files.length === manifestPaths.length && p8Pos.totalBytes === manifest.summary.totalBytes &&
      p8Pos.treeDigest === manifest.summary.treeDigest &&
      p8PosMatchesManifest,
      JSON.stringify({ files: p8Pos.files.length, bytes: p8Pos.totalBytes, digest: p8Pos.treeDigest, manifestMatch: p8PosMatchesManifest }));
    check('P8.3 正例 tar 中 .nojekyll 为根目录空文件（内容为空），唯一隐藏项为 .nojekyll，tests/scripts/docs 等排除路径与符号链接均不存在',
      p8Pos.nojekyll.present && p8Pos.nojekyll.size === 0 &&
      p8Pos.nojekyll.sha256 === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' &&
      p8Pos.nojekyll.text === '' &&
      p8Pos.hiddenFiles.length === 1 && p8Pos.hiddenFiles[0] === '.nojekyll' &&
      p8Pos.hiddenEntries.length === 1 && p8Pos.hiddenEntries[0] === '.nojekyll' &&
      p8Pos.excludedPresent.length === 0 && p8Pos.forbiddenEntries.length === 0 && p8Pos.symlinks.length === 0,
      JSON.stringify({ nojekyll: p8Pos.nojekyll, hiddenFiles: p8Pos.hiddenFiles, hiddenEntries: p8Pos.hiddenEntries,
        excludedPresent: p8Pos.excludedPresent, forbiddenEntries: p8Pos.forbiddenEntries, symlinks: p8Pos.symlinks }));
    check('P8.4 verify_pages_tar.py 受控验证 PASS：负例/正例/解包逐文件哈希/未知隐藏文件均通过且与真实浏览器套件独立结果一致',
      /PAGES_TAR_VERIFICATION: PASS/.test(p8ScriptOut) && p8Script.ok === true && p8Script.errors.length === 0 &&
      p8Script.negativeCase.reproducesHiddenFileOmission === true &&
      p8Script.positiveCase.expectedExactMatch === true && p8Script.positiveCase.matchesManifest === true &&
      p8Script.positiveCase.treeDigest === p8Pos.treeDigest &&
      p8Script.positiveCase.fileCount === p8Pos.files.length &&
      p8Script.positiveCase.totalBytes === p8Pos.totalBytes &&
      p8ScriptFilesOk,
      JSON.stringify({ out: p8ScriptOut.trim().slice(0, 180), errors: p8Script.errors, files: p8ScriptFiles.length }));
    check('P8.5 新增未知隐藏文件 .m5c-unknown-hidden 不绕过默认拒绝白名单；显式 include-hidden-files=true 后 tar 仍为白名单全部文件/固定 digest 且不含未知文件',
      p8Script.unknownHiddenFileCase.builderExcludesUnknownHidden === true &&
      p8Script.unknownHiddenFileCase.tarExcludesUnknownHidden === true &&
      p8Script.unknownHiddenFileCase.builderMatchesExpected === true &&
      p8Script.unknownHiddenFileCase.tarMatchesExpected === true &&
      p8Script.unknownHiddenFileCase.builderFileCount === manifestPaths.length &&
      p8Script.unknownHiddenFileCase.tarFileCount === manifestPaths.length &&
      p8Script.unknownHiddenFileCase.tarTotalBytes === manifest.summary.totalBytes &&
      p8Script.unknownHiddenFileCase.tarTreeDigest === manifest.summary.treeDigest &&
      p8Script.unknownHiddenFileCase.tarNojekyllPresent === true &&
      p8Pos.paths.indexOf('.m5c-unknown-hidden') === -1 &&
      !p8ScriptFiles.some(f => f.path === '.m5c-unknown-hidden'),
      JSON.stringify(p8Script.unknownHiddenFileCase));

    timeline.pagesTar = {
      method: 'official actions/upload-pages-artifact@v5 GNU tar command',
      negativeDefault: { fileCount: p8Neg.files.length, totalBytes: p8Neg.totalBytes, treeDigest: p8Neg.treeDigest, missing: p8NegMissing },
      positiveExplicitTrue: { fileCount: p8Pos.files.length, totalBytes: p8Pos.totalBytes, treeDigest: p8Pos.treeDigest,
        nojekyll: p8Pos.nojekyll, excludedPathsPresent: p8Pos.excludedPresent, hiddenFiles: p8Pos.hiddenFiles },
      unknownHiddenFileCase: p8Script.unknownHiddenFileCase,
      workflow: p8Script.workflow
    };
    timeline.artifact = {
      treeDigest: manifest.summary.treeDigest, fileCount: manifest.summary.fileCount,
      totalBytes: manifest.summary.totalBytes, swVersion: SW_VERSION, appVersion: APP_VERSION,
      categories: manifest.categories, closure: manifest.closure
    };
    timeline.scenarios = {
      cspInjection: 'blocked-inline-and-external-script',
      firstInstallOffline: offlineState,
      m5aToArtifactFirstRefresh: { mark, navRequests: vRec.nav, responses: vRec.responses, timeline: vRec.timeline, after }
    };
  } finally {
    try { if (browser) await browser.close(); } catch (e) {}
    try { if (artifactServer) await new Promise(r => artifactServer.close(r)); } catch (e) {}
    try { if (switchServer) await new Promise(r => switchServer.close(r)); } catch (e) {}
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }

  try {
    const evDir = path.join(ROOT, 'tests', 'browser', 'artifacts');
    fs.mkdirSync(evDir, { recursive: true });
    fs.writeFileSync(path.join(evDir, 'm5c-publishing-boundary-timeline.json'), JSON.stringify({
      generatedAt: new Date().toISOString(), m5aCommit: M5A_COMMIT, checks,
      artifact: timeline.artifact, scenarios: timeline.scenarios
    }, null, 2));
  } catch (e) { /* 证据写入失败不改变断言 */ }

  const failed = checks.filter(c => !c.ok);
  console.log('\n共 ' + checks.length + ' 项，PASS ' + (checks.length - failed.length) + '，FAIL ' + failed.length);
  if (failed.length) {
    console.log('失败项：');
    failed.forEach(f => console.log(' - ' + f.name + (f.detail ? ' :: ' + f.detail : '')));
    process.exit(1);
  }
})().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(1); });