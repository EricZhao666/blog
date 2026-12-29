#!/usr/bin/env node
'use strict';
/**
 * Math-Q1：数学公式 Markdown 分词、安全净化、构建期 MathML 与全站 850 条公式完整性回归（纯 Node + jsdom）。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const createDOMPurify = require('dompurify');
const katex = require('katex');

const ROOT = path.resolve(__dirname, '..');
const markedMod = require(path.join(ROOT, 'vendor', 'marked.min.js'));
const ContentLinks = require(path.join(ROOT, 'js', 'content-links.js'));
const MathMarkdown = require(path.join(ROOT, 'js', 'math-markdown.js'));

const SANITIZE_CONFIG = {
  ADD_ATTR: ['target', 'rel', 'data-lang', 'id', 'class'],
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed'],
  FORBID_ATTR: ['style', 'srcset', 'formaction']
};

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('PASS ' + name);
  } else {
    fail++;
    console.log('FAIL ' + name + (detail ? ' :: ' + detail : ''));
  }
}

function loadJsGlobal(relPath, varName) {
  const ctx = vm.createContext({ console });
  vm.runInContext(fs.readFileSync(path.join(ROOT, relPath), 'utf8'), ctx, { filename: relPath });
  return vm.runInContext(varName, ctx);
}

function escapeWikiLinkPipesInTables(src) {
  return String(src == null ? '' : src).split('\n').map(line => {
    if (!/^\s*\|/.test(line)) return line;
    return line.replace(/\[\[post:([a-z0-9][a-z0-9-]*)\|/g, '[[post:$1\\|');
  }).join('\n');
}

const POSTS = loadJsGlobal('js/data.js', 'POSTS');
const COURSE_NOTES = loadJsGlobal('js/course-notes.js', 'COURSE_NOTES');
const NOTE_PAGES = loadJsGlobal('js/note-slugs.js', 'NOTE_PAGES');
const byId = Object.create(null);
POSTS.forEach(p => { byId[p.id] = p; });

const { Marked } = markedMod;
const markedInst = new Marked({ gfm: true, breaks: false });
markedInst.use(ContentLinks.markedExtension(key => {
  if (String(key).slice(0, 5) !== 'post:') return null;
  const p = byId[String(key).slice(5)];
  return p ? { title: p.title } : null;
}));

const purify = createDOMPurify(new JSDOM('').window);

function renderPipeline(md, prerenderMathML) {
  const pre = MathMarkdown.protectMath(escapeWikiLinkPipesInTables(md));
  const raw = MathMarkdown.restoreMath(markedInst.parse(pre.text), pre.tokens, {
    prerenderMathML: !!prerenderMathML,
    katex: prerenderMathML ? katex : null
  });
  return {
    tokens: pre.tokens,
    html: purify.sanitize(raw, SANITIZE_CONFIG)
  };
}

// 1. 四种分隔符覆盖：$...$、$$...$$、\(...\)、\[...\]
{
  const md = [
    '行内 $x_1 + x_2$ 与括号 \\(\\theta_k = 2\\pi k / N\\)。',
    '',
    '$$\\frac{a_1}{b_2}$$',
    '',
    '\\[\\sum_{i=1}^{n} x_i^2\\]'
  ].join('\n');
  const s = renderPipeline(md, true);
  const a = renderPipeline(md, false);
  const sDom = new JSDOM('<body>' + s.html + '</body>').window.document;
  const aDom = new JSDOM('<body>' + a.html + '</body>').window.document;
  const sNodes = Array.from(sDom.querySelectorAll('[data-math-tex]'));
  const aNodes = Array.from(aDom.querySelectorAll('[data-math-tex]'));
  check('M1 四种分隔符全部识别且 SPA/静态页节点数与原文完全一致',
    sNodes.length === 4 && aNodes.length === 4 &&
    sNodes.map(n => n.getAttribute('data-math-delim')).join(',') === '$,\\(,$$,\\[' &&
    sNodes.every((n, i) => n.getAttribute('data-math-tex') === aNodes[i].getAttribute('data-math-tex')) &&
    sNodes.every(n => !!n.querySelector('math')));
}

// 2. CommonMark 破坏免疫：多下划线、反斜杠转义、矩阵/分段换行、**粗体** 紧邻上标 *、表格 |
{
  const md = [
    '执行 **单步 SQP（一个 QP 求解）** 并立即输出 $\\mathbf{u}_0^*$，且 $\\Delta \\mathbf{p}_k = \\mathbf{p}_k^{\\text{meas}} - \\mathbf{p}(\\mathbf{q}_k, \\boldsymbol{\\xi}_0) \\approx \\mathbf{J}_{\\xi}(\\mathbf{q}_k, \\boldsymbol{\\xi}_0)\\,\\Delta\\boldsymbol{\\xi}$。',
    '',
    '$$\\mathbf{x}_{k+1} = \\begin{bmatrix} 1 & \\Delta t \\\\ 0 & 1 \\end{bmatrix}\\mathbf{x}_k, \\qquad \\lambda = \\begin{cases} 0, & a \\ge b \\\\ 1, & a < b \\end{cases}$$',
    '',
    '$$\\begin{aligned} a &= b + c \\\\ d &= e + f \\end{aligned}$$',
    '',
    '| 指标 | 公式 | 说明 |',
    '| --- | --- | --- |',
    '| 范数 | $\\|\\mathbf{u}\\|_2^2$ | 集合 $\\{\\mathbf{x} \\in \\mathbb{R}^n : h(\\mathbf{x}) \\ge 0\\}$ |',
    '| 条件 | $p(A | B) > 0.5$ | 表格含单管道符不切列 |'
  ].join('\n');
  const s = renderPipeline(md, true);
  const doc = new JSDOM('<body>' + s.html + '</body>').window.document;
  const nodes = Array.from(doc.querySelectorAll('[data-math-tex]'));
  const hasDoubleBackslash = nodes.some(n => (n.getAttribute('data-math-tex') || '').includes('\\\\'));
  const tableRows = doc.querySelectorAll('tbody tr');
  const tableCellsOk = tableRows.length === 2 &&
    tableRows[0].querySelectorAll('td').length === 3 &&
    tableRows[1].querySelectorAll('td').length === 3;
  check('M2 CommonMark 下划线/星号/双反斜杠/表格管道符保护与粗体共存',
    nodes.length === 7 &&
    doc.querySelectorAll('[data-math-tex] em').length === 0 &&
    doc.querySelectorAll('strong').length === 1 &&
    hasDoubleBackslash &&
    tableCellsOk &&
    nodes.every(n => n.getAttribute('data-math-error') !== '1' && !!n.querySelector('math')));
}

// 3. 必选数学命令全覆盖：boldsymbol / mathbf / mathbb / mathrm / text / left-right / frac / sqrt / int / sum / dddot / 中英文混排
{
  const md = '中文前缀 $\\boldsymbol{\\xi}_0 + \\mathbf{q} + \\mathrm{d}t + \\text{RMS} \\in \\mathbb{R}^n$ 与 $$\\dddot{\\mathbf{q}} = \\left(\\sqrt{\\frac{1}{N}\\sum_{i=1}^N x_i^2} + \\int_0^T \\tau\\,dt\\right)$$ 中文后缀。';
  const s = renderPipeline(md, true);
  const doc = new JSDOM('<body>' + s.html + '</body>').window.document;
  const nodes = Array.from(doc.querySelectorAll('[data-math-tex]'));
  check('M3 全部核心 LaTeX 命令与中英文混排静态 MathML 零报错且零内联 style',
    nodes.length === 2 &&
    nodes.every(n => n.getAttribute('data-math-error') !== '1' && !!n.querySelector('math')) &&
    !/\sstyle\s*=/i.test(s.html));
}

// 4. 普通货币符号与代码块/行内代码防误渲染
{
  const md = [
    '价格约 \\$100，批量区间 $100 到 $200，单行单个 $ 符号，空格 $ 50 $。',
    '行内代码 `$\\frac{1}{2} + \\boldsymbol{\\xi}$` 与 `\\(\\theta(t)\\)`。',
    '',
    '```xml',
    '<link name="${name}"><cylinder length="${length}"/></link>',
    '```',
    '',
    '```latex',
    '$$\\frac{\\partial \\mathbf{p}}{\\partial \\boldsymbol{\\xi}} = \\mathbf{J}_{\\xi}$$',
    '```'
  ].join('\n');
  const s = renderPipeline(md, true);
  const doc = new JSDOM('<body>' + s.html + '</body>').window.document;
  check('M4 货币符号、代码块与行内代码 0 误渲染',
    doc.querySelectorAll('[data-math-tex], math').length === 0 &&
    doc.body.textContent.includes('$100') &&
    doc.body.textContent.includes('$200') &&
    doc.querySelectorAll('pre code').length === 2);
}

// 5. 非法 LaTeX 降级 + XSS / 危险宏命令防护
{
  const md = [
    '合法 $x^2$，非法 $\\frac{1$，危险 $\\href{javascript:alert(1)}{x}$、$\\htmlStyle{color:red}{y}$、$<img src=x onerror=alert(1)> + a$、$\\def\\a{\\a\\a}\\a$，尾部正文保留。'
  ].join('\n');
  const s = renderPipeline(md, true);
  const doc = new JSDOM('<body>' + s.html + '</body>').window.document;
  const errNodes = doc.querySelectorAll('[data-math-error="1"]');
  const okNodes = doc.querySelectorAll('[data-math-tex]:not([data-math-error="1"])');
  const dangerous = doc.querySelectorAll('script, img[onerror], a[href^="javascript:"], [style]');
  check('M5 非法公式与宏炸弹可控降级、XSS 零执行、零 style 属性、其余正文不丢失',
    errNodes.length >= 2 &&
    okNodes.length >= 1 &&
    dangerous.length === 0 &&
    doc.body.textContent.includes('尾部正文保留'));
}

// 6. 全站 150 篇文章 + 14 篇课程笔记机器级完整性回归（850 条公式）
{
  let totalFormulas = 0;
  let affectedPosts = 0;
  let staticErrors = 0;
  let staticEmInMath = 0;
  let staticStyleInMath = 0;
  let nonMathMisrender = 0;
  let notesMisrender = 0;
  let urdfMisrender = 0;

  for (const post of POSTS) {
    const md = fs.readFileSync(path.join(ROOT, 'data/posts', post.id + '.md'), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const pre = MathMarkdown.protectMath(escapeWikiLinkPipesInTables(md));
    const staticHtml = fs.readFileSync(path.join(ROOT, 'posts', post.id + '.html'), 'utf8');
    const sDoc = new JSDOM(staticHtml).window.document;
    const sBody = sDoc.querySelector('.article-detail-body');
    const sNodes = Array.from(sBody.querySelectorAll('[data-math-tex]'));

    if (post.id === 'urdf-xacro-srdf-tf2-model') urdfMisrender = sNodes.length;

    if (pre.tokens.length === 0) {
      if (sNodes.length > 0) nonMathMisrender++;
      continue;
    }

    affectedPosts++;
    totalFormulas += pre.tokens.length;
    if (sNodes.length !== pre.tokens.length) staticErrors += Math.abs(sNodes.length - pre.tokens.length);

    sNodes.forEach((el, i) => {
      const tok = pre.tokens[i];
      if (!tok || el.getAttribute('data-math-tex') !== tok.tex || el.getAttribute('data-math-error') === '1' || !el.querySelector('math')) {
        staticErrors++;
      }
      if (el.querySelector('em')) staticEmInMath++;
      if (el.hasAttribute('style') || el.querySelector('[style]')) staticStyleInMath++;
    });
  }

  for (const noteId of Object.keys(COURSE_NOTES)) {
    const rel = NOTE_PAGES[noteId];
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const doc = new JSDOM(html).window.document;
    if (doc.querySelectorAll('[data-math-tex]').length > 0) notesMisrender++;
  }

  check('M6 全站 150 篇文章 32 篇受影响 / 850 条公式静态 MathML 100% 完整且零 em/style/错误，118 篇无公式文章与 14 篇课程笔记 0 误渲染',
    POSTS.length === 150 &&
    affectedPosts === 32 &&
    totalFormulas === 850 &&
    staticErrors === 0 &&
    staticEmInMath === 0 &&
    staticStyleInMath === 0 &&
    nonMathMisrender === 0 &&
    notesMisrender === 0 &&
    urdfMisrender === 0,
    JSON.stringify({ affectedPosts, totalFormulas, staticErrors, staticEmInMath, staticStyleInMath, nonMathMisrender, notesMisrender, urdfMisrender }));
}

console.log('\n共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
