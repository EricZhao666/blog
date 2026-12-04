#!/usr/bin/env node
'use strict';
/**
 * 技术文章静态页生成器（Batch M2-A）。
 *
 * 目的：hash 路由的 SPA 无法被搜索引擎单独收录。这里把**权威源**
 * （js/data.js 元数据 + data/posts/<id>.md 正文）预渲染成 posts/<id>.html，
 * 让文章可索引、可分享，同时保留 SPA 作为交互入口。
 *
 * 权威源（只读）：
 *   js/data.js                文章元数据（id/title/date/tags/excerpt/series/readingMinutes）
 *   data/posts/<id>.md        Markdown 正文
 *   data/static-posts.json    试点清单（本批次只生成清单内的文章）
 *
 * 产物（全部由本脚本生成，请勿手改）：
 *   posts/<id>.html           静态文章页（含 title/description/canonical/OG/Twitter/Article JSON-LD）
 *   js/post-slugs.js          SPA 用映射 id → posts/<id>.html（canonical / og:url 依赖它）
 *   data/static-post-pages.json  注册表（含正文与产物的 sha256，供无 node 的门禁校验）
 *   sitemap.xml               统一 sitemap（与课程静态页共用 scripts/sitemap.js）
 *
 * 安全：markdown 用 vendor/marked.min.js 解析，再用 DOMPurify 净化（与 js/app.js、
 * gen_notes_pages.js 同一套 SANITIZE_CONFIG）；JSON-LD 注入前转义 < > &。
 *
 * 用法：
 *   node gen_post_pages.js --check                    # 只校验（默认），不写文件
 *   node gen_post_pages.js --dry-run                  # 只报告将变更哪些产物
 *   node gen_post_pages.js --sync --now 2026-10-22    # 重建（固定 sitemap 日期）
 *   node gen_post_pages.js --sync --out-dir DIR       # 在临时目录生成（测试用）
 *
 * 退出码：0 一致/成功；1 不一致或输入非法；2 环境不可用（缺 node 依赖）。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = __dirname;           // 工具自身（vendor/node_modules 都相对它解析）
const SITE = 'https://ericzhao666.github.io/blog';
// --root：权威源所在树（默认仓库根）。测试会把它指向临时副本，
// 在不改生产文章的前提下复现"只改正文不重建"的失败。
const SRC_ROOT = path.resolve(argValue('--root', ROOT));
const MANIFEST = path.join(SRC_ROOT, 'data', 'static-posts.json');
const POSTS_DIR = path.join(SRC_ROOT, 'data', 'posts');
const POST_PAGES_JS = path.join('js', 'post-slugs.js');
const REGISTRY_JSON = path.join('data', 'static-post-pages.json');
const SITE_NAME = "Eric's Notebook";
const SITE_DESC = 'Eric 的个人技术随笔 — 智能制造、机器人、具身智能与生活思考';

// 与 js/app.js 完全一致的净化配置（信任边界必须同源，否则静态页会比 SPA 宽松）
const SANITIZE_CONFIG = {
  ADD_ATTR: ['target', 'rel', 'data-lang', 'id', 'class'],
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed'],
  FORBID_ATTR: ['style', 'srcset', 'formaction']
};

function argValue(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const TODAY = argValue('--now', new Date().toISOString().slice(0, 10));
const OUT_ROOT = path.resolve(argValue('--out-dir', SRC_ROOT));
const MODE = process.argv.includes('--sync') ? 'sync'
  : process.argv.includes('--dry-run') ? 'dry-run' : 'check';

function fail(msg) {
  console.error('[FAIL] ' + msg);
  process.exit(1);
}

function assertDate(value) {
  const d = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(d.getTime()) ||
      d.toISOString().slice(0, 10) !== value) {
    console.error('[ABORT] --now 需要合法的 YYYY-MM-DD 日期，收到: ' + value);
    process.exit(1);
  }
}
assertDate(TODAY);

function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeJsonLd(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function loadPosts() {
  const ctx = vm.createContext({ console });
  const file = path.join(SRC_ROOT, 'js', 'data.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: 'js/data.js' });
  const posts = vm.runInContext('POSTS', ctx);
  if (!Array.isArray(posts)) throw new Error('js/data.js 的 POSTS 不是数组');
  return posts;
}

function readManifest() {
  const data = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const ids = (data.pilot || []).map(String);
  if (!ids.length) fail('data/static-posts.json 的 pilot 为空：不生成任何静态页');
  ids.forEach(id => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) fail('非法的文章 id：' + id);
  });
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) fail('试点清单重复：' + dup.join(', '));
  return ids;
}

// GFM 表格行的 `|` 会先于行内解析切断单元格，使 [[post:id|显示文本]] 被拆开。
// 只转义以 `|` 开头的表格行；与 js/app.js 的 escapeWikiLinkPipesInTables 同一规则。
function escapeWikiLinkPipesInTables(src) {
  return String(src == null ? '' : src).split('\n').map(function (line) {
    if (!/^\s*\|/.test(line)) return line;
    return line.replace(/\[\[post:([a-z0-9][a-z0-9-]*)\|/g, '[[post:$1\\|');
  }).join('\n');
}

// ---- Markdown：与 SPA / 课程静态页同一条流水线（marked → DOMPurify → 链接重写） ----
function createRenderer() {
  const markedMod = require('./vendor/marked.min.js');
  const parseRaw = typeof markedMod === 'function' ? markedMod
    : (markedMod.parse || (markedMod.marked && markedMod.marked.parse));
  if (typeof parseRaw !== 'function') throw new Error('vendor/marked.min.js 不可用');

  const ContentLinks = require('./js/content-links.js');
  const { JSDOM } = require('jsdom');
  const createDOMPurify = require('dompurify');
  const purify = createDOMPurify(new JSDOM('').window);

  // 扩展只注册一次：反复 marked.use 会叠加同一条规则，虽不影响结果但没必要
  let resolver = null;
  markedMod.use(ContentLinks.markedExtension(function (key) {
    return resolver ? resolver(key) : null;
  }));

  return function render(md, resolveFn) {
    resolver = resolveFn || null;
    const raw = parseRaw(escapeWikiLinkPipesInTables(md));
    return purify.sanitize(raw, SANITIZE_CONFIG);
  };
}

// 静态页在 posts/ 下一层：站内 hash 深链与相对资源都要加 ../；
// 站外链接与 SPA 一样新窗口打开并切断 window.opener。
function isExternal(href) {
  return /^https?:/i.test(href) && href.indexOf('https://ericzhao666.github.io') !== 0;
}

function rewriteUrl(value) {
  const u = String(value || '');
  if (!u) return u;
  if (/^(https?:|mailto:|tel:|data:)/i.test(u) || u.slice(0, 2) === '//') return u;
  if (u.charAt(0) === '#') {
    // "#/post/..." 是 SPA 深链，需要跳出 posts/ 目录；"#section" 是页内锚点，保持不动
    return u.charAt(1) === '/' ? '../' + u : u;
  }
  if (u.charAt(0) === '/') return '..' + u;           // 根绝对路径
  return '../' + u.replace(/^\.\//, '');              // 相对资源（images/、notes/…）
}

function postProcessHtml(html, title, JSDOMCtor) {
  const dom = new JSDOMCtor('<div id="m2a-root">' + html + '</div>');
  const doc = dom.window.document;
  const root = doc.getElementById('m2a-root');

  // 正文若以与标题相同的 H1 开头，去掉重复标题（与 SPA stripDuplicateLeadingH1 同语义）
  const first = root.firstElementChild;
  if (first && first.tagName === 'H1' && first.textContent.trim() === String(title).trim()) {
    root.removeChild(first);
  }

  Array.prototype.forEach.call(root.querySelectorAll('a[href]'), function (a) {
    const href = a.getAttribute('href');
    if (isExternal(href)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
    a.setAttribute('href', rewriteUrl(href));
  });
  Array.prototype.forEach.call(root.querySelectorAll('img[src]'), function (img) {
    img.setAttribute('src', rewriteUrl(img.getAttribute('src')));
    if (!img.getAttribute('alt')) img.setAttribute('alt', '');
  });

  // 宽表在移动端会撑破正文：与 SPA 的 enhanceTables 一致，包一层可横向滚动的容器。
  // 样式选择器是 .markdown-body .table-scroll，因此包装必须发生在正文容器内部。
  Array.prototype.forEach.call(root.querySelectorAll('table'), function (table) {
    const parent = table.parentNode;
    if (parent && parent.classList && parent.classList.contains('table-scroll')) return;
    const wrap = doc.createElement('div');
    wrap.className = 'table-scroll';
    wrap.setAttribute('tabindex', '0');
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', '可横向滚动的表格');
    parent.insertBefore(wrap, table);
    wrap.appendChild(table);
  });

  return root.innerHTML;
}

// 与 js/app.js 的 readingTime 等价（中文 400 字/分、英文 200 词/分）
function readingTime(content) {
  const chineseChars = (content.match(/[\u4e00-\u9fa5]/g) || []).length;
  const englishWords = (content.replace(/[\u4e00-\u9fa5]/g, '').match(/\b\w+\b/g) || []).length;
  return Math.max(1, Math.ceil(chineseChars / 400 + englishWords / 200));
}

const MONTH_NAMES = ['一月', '二月', '三月', '四月', '五月', '六月',
  '七月', '八月', '九月', '十月', '十一月', '十二月'];

function formatDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) {
    return m[1] + '年' + MONTH_NAMES[+m[2] - 1] + (+m[3]) + '日';
  }
  return String(dateStr || '');
}

// ---- 页面骨架：复用课程静态页（notes/*.html）的类名、主题脚本与移动端菜单 ----
function pageShell(opts) {
  const { title, description, canonical, body, extraHead } = opts;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="${esc(description)}">
  <title>${esc(title)}</title>
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🦐</text></svg>">
  <link rel="apple-touch-icon" href="../icons/apple-touch-icon.png">
  <link rel="canonical" href="${canonical}">
  <link rel="alternate" type="application/rss+xml" title="Eric's Notebook RSS" href="../feed.xml">
  <script>
    // 尽早套用主题，避免深色模式下白屏闪烁（与主站一致）
    (function () {
      try {
        var t = localStorage.getItem('theme');
        if (!t && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) t = 'dark';
        if (t) document.documentElement.setAttribute('data-theme', t);
      } catch (e) {}
    })();
  </script>
  <link rel="stylesheet" href="../css/style.css">
  <link rel="stylesheet" href="../vendor/atom-one-light.min.css">
  <meta name="theme-color" content="#2563eb">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${SITE}/icons/icon-512.png">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${SITE}/icons/icon-512.png">
${extraHead || ''}
</head>
<body>
  <a class="skip-link" href="#app">跳到主要内容</a>
  <header class="site-header">
    <div class="container header-inner">
      <a href="../#/" class="logo"><span class="logo-icon">🦐</span><span class="logo-text">${SITE_NAME}</span></a>
      <nav class="nav" id="siteNav">
        <a class="nav-link" href="../#/">首页</a>
        <a class="nav-link" href="../#/archive">文章</a>
        <a class="nav-link" href="../#/courses">课程</a>
        <a class="nav-link" href="../#/papers">论文</a>
      </nav>
      <button class="theme-toggle" id="themeToggle" type="button" aria-label="切换深色模式">🌙</button>
      <button class="menu-toggle" id="menuToggle" type="button" aria-label="菜单"
              aria-expanded="false" aria-controls="siteNav">
        <span></span><span></span><span></span>
      </button>
    </div>
  </header>
  <main class="container" id="app">
${body}
  </main>
  <footer class="site-footer">
    <div class="container">
      <p>&copy; 2024-2026 ${SITE_NAME} · 用文字记录思考</p>
      <p class="footer-sub">Powered by vanilla JS &amp; Markdown</p>
    </div>
  </footer>
  <script>
    (function () {
      var btn = document.getElementById('themeToggle');
      function sync() {
        var dark = document.documentElement.getAttribute('data-theme') === 'dark';
        if (btn) {
          btn.textContent = dark ? '☀️' : '🌙';
          btn.setAttribute('aria-label', dark ? '切换到浅色模式' : '切换到深色模式');
          btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
        }
      }
      sync();
      if (btn) btn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem('theme', next); } catch (e) {}
        sync();
      });
    })();
  </script>
  <script>
    (function () {
      var btn = document.getElementById('menuToggle');
      var nav = document.getElementById('siteNav');
      if (!btn || !nav) return;
      var mq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
      function isOpen() { return nav.classList.contains('open'); }
      function setOpen(open, focusBtn) {
        nav.classList.toggle('open', open);
        btn.classList.toggle('active', open);
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (!open && focusBtn) btn.focus();
      }
      btn.addEventListener('click', function () { setOpen(!isOpen()); });
      document.addEventListener('keydown', function (e) {
        if ((e.key === 'Escape' || e.key === 'Esc') && isOpen()) setOpen(false, true);
      });
      document.addEventListener('click', function (e) {
        if (!isOpen()) return;
        if (nav.contains(e.target) || btn.contains(e.target)) return;
        setOpen(false);
      });
      function onBreakpoint() { if (!mq || !mq.matches) setOpen(false); }
      if (mq) {
        if (mq.addEventListener) mq.addEventListener('change', onBreakpoint);
        else if (mq.addListener) mq.addListener(onBreakpoint);
      }
      window.addEventListener('resize', onBreakpoint);
    })();
  </script>
  <script src="../vendor/highlight.min.js"></script>
  <script>
    (function () {
      if (!window.hljs) return;
      var blocks = document.querySelectorAll('pre code');
      for (var i = 0; i < blocks.length; i++) {
        var el = blocks[i];
        var cls = el.className || '';
        var pos = cls.indexOf('language-');
        if (pos !== -1) {
          var lang = cls.slice(pos + 9).split(' ')[0];
          if (!hljs.getLanguage(lang)) el.className = cls.replace('language-' + lang, '').trim();
        }
        try { hljs.highlightElement(el); } catch (e) {}
      }
    })();
  </script>
</body>
</html>
`;
}

function buildPages() {
  const ids = readManifest();
  const posts = loadPosts();
  const byId = Object.create(null);
  posts.forEach(p => { byId[p.id] = p; });

  const { JSDOM } = require('jsdom');
  const render = createRenderer();
  const resolver = function (key) {
    if (String(key).slice(0, 5) !== 'post:') return null;
    const p = byId[String(key).slice(5)];
    return p ? { title: p.title } : null;
  };

  const pages = ids.map(function (id) {
    const meta = byId[id];
    if (!meta) fail('试点清单中的文章不存在于 js/data.js：' + id);
    const bodyPath = path.join(POSTS_DIR, id + '.md');
    if (!fs.existsSync(bodyPath)) fail('缺少正文：data/posts/' + id + '.md');
    const md = fs.readFileSync(bodyPath, 'utf8').replace(/^\uFEFF/, '');
    const description = String(meta.excerpt || '').trim() ||
      md.replace(/[#*`>\-\[\]()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    return {
      id: id,
      rel: 'posts/' + id + '.html',
      title: meta.title,
      date: meta.date,
      tags: meta.tags || [],
      series: meta.series || '',
      seriesOrder: meta.seriesOrder || 0,
      minutes: meta.readingMinutes || readingTime(md),
      description: description,
      md: md,
      mdSha: sha256(Buffer.from(md, 'utf8'))
    };
  });

  // 导航顺序与站点一致：日期倒序（同日保持清单顺序）
  pages.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  pages.forEach(function (p, i) {
    const html = postProcessHtml(render(p.md, resolver), p.title, JSDOM);
    const prev = i > 0 ? pages[i - 1] : null;
    const next = i < pages.length - 1 ? pages[i + 1] : null;
    const canonical = SITE + '/' + p.rel;
    const fullTitle = p.title + ' · ' + SITE_NAME;

    const ld = '<script type="application/ld+json">' + safeJsonLd({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: p.title,
      description: p.description,
      datePublished: p.date,
      dateModified: p.date,
      inLanguage: 'zh-CN',
      keywords: p.tags.join(', '),
      articleSection: p.series || undefined,
      author: { '@type': 'Person', name: 'Eric Zhao' },
      publisher: { '@type': 'Organization', name: SITE_NAME },
      image: SITE + '/icons/icon-512.png',
      mainEntityOfPage: { '@type': 'WebPage', '@id': canonical }
    }) + '</script>';

    const nav = (prev || next) ? `
    <nav class="post-nav" aria-label="文章导航">
      ${prev ? '<a class="post-nav-item" href="' + prev.id + '.html"><span class="post-nav-label">← 上一篇</span><span class="post-nav-title">' + esc(prev.title) + '</span></a>' : '<span class="post-nav-item post-nav-empty"></span>'}
      ${next ? '<a class="post-nav-item post-nav-next" href="' + next.id + '.html"><span class="post-nav-label">下一篇 →</span><span class="post-nav-title">' + esc(next.title) + '</span></a>' : '<span class="post-nav-item post-nav-empty"></span>'}
    </nav>` : '';

    const tags = p.tags.length
      ? '<div class="article-card-tags">' + p.tags.map(t =>
        '<a class="tag" href="../#/tags/' + encodeURIComponent(t) + '">' + esc(t) + '</a>').join('') + '</div>'
      : '';

    const body = `    <a class="article-back" href="../#/archive">← 全部文章</a>
    <article class="article-detail">
      <div class="article-detail-header">
        <h1 class="article-detail-title">${esc(p.title)}</h1>
        <div class="article-detail-meta">
          <span class="meta-item">📅 ${esc(formatDate(p.date))}</span>
          <span class="meta-item">⏱ ${p.minutes} 分钟阅读</span>
          ${p.series ? '<span class="meta-item">📚 ' + esc(p.series) + '</span>' : ''}
          ${tags}
        </div>
        ${p.description ? '<p class="course-notes-summary">' + esc(p.description) + '</p>' : ''}
      </div>
      <div class="article-detail-body markdown-body">
${html}
      </div>
    </article>
${nav}
    <p class="notes-static-hint">本页为静态版本，便于搜索引擎收录与分享；
      <a href="../#/post/${encodeURIComponent(p.id)}">交互版（评论、收藏、知识库与相关推荐）→</a> ·
      <a href="../#/archive">全部文章</a>
    </p>`;

    p.html = pageShell({
      title: fullTitle,
      description: p.description,
      canonical: canonical,
      body: body,
      extraHead: ld
    });
    p.htmlSha = sha256(Buffer.from(p.html, 'utf8'));
  });

  return pages;
}

function expectedArtifacts(pages) {
  const sitemapMod = require('./scripts/sitemap.js');
  const mapLines = pages.slice().sort((a, b) => a.id.localeCompare(b.id))
    .map(p => '  ' + JSON.stringify(p.id) + ': ' + JSON.stringify(p.rel)).join(',\n');
  const postSlugs = '// 自动生成：node gen_post_pages.js（请勿手改）\n' +
    '// 供 SPA 设置 canonical / og:url；未登记的文章仍走站点根回退。\n' +
    'const POST_PAGES = {\n' + mapLines + '\n};\n';

  const registry = JSON.stringify({
    schemaVersion: 1,
    generator: 'gen_post_pages.js',
    total: pages.length,
    posts: pages.slice().sort((a, b) => a.id.localeCompare(b.id)).map(p => ({
      id: p.id,
      rel: p.rel,
      title: p.title,
      date: p.date,
      source: 'data/posts/' + p.id + '.md',
      sourceSha256: p.mdSha,
      htmlSha256: p.htmlSha
    }))
  }, null, 2) + '\n';

  // postRels 必须用本次计算结果，而不是磁盘上的旧注册表（否则新增试点要多跑一次才进 sitemap）
  const sitemapXml = sitemapMod.compose(SRC_ROOT, {
    postRels: pages.map(p => p.rel),
    now: TODAY
  });

  const out = {};
  pages.forEach(p => { out[p.rel] = p.html; });
  out[POST_PAGES_JS.split(path.sep).join('/')] = postSlugs;
  out[REGISTRY_JSON.split(path.sep).join('/')] = registry;
  out['sitemap.xml'] = sitemapXml;
  return out;
}

function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    return null;
  }
}

function compare(expected) {
  const changes = [];
  Object.keys(expected).sort().forEach(rel => {
    const actual = readOrNull(path.join(OUT_ROOT, rel.split('/').join(path.sep)));
    if (actual === null) {
      changes.push({ rel: rel, kind: 'missing' });
    } else if (rel === 'sitemap.xml') {
      const norm = require('./scripts/sitemap.js').normalizeLastMod;
      if (norm(actual) !== norm(expected[rel])) changes.push({ rel: rel, kind: 'differ' });
    } else if (actual !== expected[rel]) {
      changes.push({ rel: rel, kind: 'differ' });
    }
  });

  // 过期入口：posts/ 下不在本次期望集合里的 HTML（文章被删除/移出试点）
  const dir = path.join(OUT_ROOT, 'posts');
  if (fs.existsSync(dir)) {
    fs.readdirSync(dir).filter(f => f.endsWith('.html')).forEach(f => {
      const rel = 'posts/' + f;
      if (!Object.prototype.hasOwnProperty.call(expected, rel)) {
        changes.push({ rel: rel, kind: 'stale' });
      }
    });
  }
  return changes;
}

function main() {
  let pages;
  try {
    pages = buildPages();
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND') {
      console.error('[BLOCKED] 缺少 node 依赖（dompurify/jsdom）：请先 npm ci');
      process.exit(2);
    }
    fail(e && e.message ? e.message : String(e));
    return;
  }

  const expected = expectedArtifacts(pages);
  const changes = compare(expected);
  const summary = '文章 ' + pages.length + ' 篇（试点）：' + pages.map(p => p.id).join(', ');

  if (MODE === 'check') {
    if (changes.length) {
      console.log('校验对象: ' + summary);
      changes.forEach(c => console.log('  [FAIL] ' +
        (c.kind === 'missing' ? '缺少产物（请跑 --sync）：' :
          c.kind === 'stale' ? '过期静态入口（文章已不在试点清单，请跑 --sync 清理）：' :
            '产物与当前正文不一致（请跑 --sync）：') + c.rel));
      return 1;
    }
    console.log('校验对象: ' + summary);
    console.log('OK: 静态文章页 / SPA 映射 / 注册表 / sitemap 与权威源一致');
    return 0;
  }

  if (MODE === 'dry-run') {
    console.log('预演：' + summary);
    console.log('  待更新 ' + changes.length + ' 个文件');
    changes.forEach(c => console.log('    ' + c.kind + '  ' + c.rel));
    console.log('（--dry-run，未写入）');
    return 0;
  }

  Object.keys(expected).sort().forEach(rel => {
    writeFileAtomic(path.join(OUT_ROOT, rel.split('/').join(path.sep)), expected[rel]);
  });
  changes.filter(c => c.kind === 'stale').forEach(c => {
    try { fs.unlinkSync(path.join(OUT_ROOT, c.rel.split('/').join(path.sep))); }
    catch (e) { /* 幂等：文件已不存在 */ }
  });

  const urls = (expected['sitemap.xml'].match(/<loc>/g) || []).length;
  console.log('重建：' + summary);
  console.log('  sitemap: ' + urls + ' 条');
  console.log('OK: 已写入 ' + Object.keys(expected).length + ' 个文件（清理过期入口 ' +
    changes.filter(c => c.kind === 'stale').length + ' 个）');
  return 0;
}

process.exit(main());
