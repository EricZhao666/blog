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

// Math-Q1-R1：缩进代码块/围栏/行内代码/列表/引用块与相邻正文专项（M01-M12）
{
  function domFromHtml(html) {
    return new JSDOM('<body>' + html + '</body>').window.document;
  }
  function preCodeTexts(doc) {
    return Array.from(doc.querySelectorAll('pre code')).map(el => el.textContent);
  }
  function mathInCodeCount(doc) {
    return doc.querySelectorAll(
      'pre [data-math-tex], pre math, pre .katex, code [data-math-tex], code math, code .katex'
    ).length;
  }
  function referencePreCodeTexts(md) {
    const raw = markedInst.parse(escapeWikiLinkPipesInTables(md));
    const clean = purify.sanitize(raw, SANITIZE_CONFIG);
    return preCodeTexts(domFromHtml(clean));
  }
  function tokensEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  function renderPair(md) {
    const s = renderPipeline(md, true);
    const a = renderPipeline(md, false);
    const sDoc = domFromHtml(s.html);
    const aDoc = domFromHtml(a.html);
    return {
      s, a, sDoc, aDoc,
      sPre: preCodeTexts(sDoc),
      aPre: preCodeTexts(aDoc),
      refPre: referencePreCodeTexts(md),
      sInCode: mathInCodeCount(sDoc),
      aInCode: mathInCodeCount(aDoc),
      sMath: sDoc.querySelectorAll('[data-math-tex]').length,
      aMath: aDoc.querySelectorAll('[data-math-tex]').length,
      sMathml: Array.from(sDoc.querySelectorAll('[data-math-tex]')).filter(el => !!el.querySelector('math')).length,
      allMathRendered: Array.from(sDoc.querySelectorAll('[data-math-tex]')).every(el =>
        el.getAttribute('data-math-error') !== '1' && !!el.querySelector('math') && !el.querySelector('em') && !el.hasAttribute('style'))
    };
  }
  function samePre(x, y) {
    return JSON.stringify(x) === JSON.stringify(y);
  }

  // M01: 四空格缩进 $$...$$
  {
    const md = 'Example:\n\n    $$E=mc^2$$\n\nActual $y=2$.\n';
    const r = renderPair(md);
    check('M01 四空格缩进 $$...$$ 完整保留在 pre/code 且仅正文 $y=2$ 渲染',
      r.s.tokens.length === 1 && r.s.tokens[0].tex === 'y=2' &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 1 && samePre(r.sPre, r.refPre) &&
      r.sPre[0] === '$$E=mc^2$$\n' && samePre(r.aPre, r.refPre) &&
      r.sInCode === 0 && r.aInCode === 0 &&
      r.sMath === 1 && r.aMath === 1 && r.sMathml === 1 && r.allMathRendered,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre, sInCode: r.sInCode, aInCode: r.aInCode }));
  }

  // M02: 四空格缩进 \[...\]
  {
    const md = 'Example:\n\n    \\[E=mc^2\\]\n\nActual $y=2$.\n';
    const r = renderPair(md);
    check('M02 四空格缩进 \\[...\\] 完整保留在 pre/code 且正文公式正常渲染',
      r.s.tokens.length === 1 && r.s.tokens[0].tex === 'y=2' &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 1 && samePre(r.sPre, r.refPre) &&
      r.sPre[0] === '\\[E=mc^2\\]\n' && samePre(r.aPre, r.refPre) &&
      r.sInCode === 0 && r.aInCode === 0 &&
      r.sMath === 1 && r.aMath === 1 && r.sMathml === 1 && r.allMathRendered,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre, sInCode: r.sInCode }));
  }

  // M03: Tab 缩进代码块
  {
    const md = 'Example:\n\n\t$$E=mc^2$$\n\nActual $t=1$.\n';
    const r = renderPair(md);
    check('M03 Tab 缩进代码块中的 $$...$$ 保留 TeX 原文且无数学节点',
      r.s.tokens.length === 1 && r.s.tokens[0].tex === 't=1' &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 1 && samePre(r.sPre, r.refPre) &&
      r.sPre[0].includes('$$E=mc^2$$') &&
      r.sInCode === 0 && r.aInCode === 0 && r.sMath === 1 && r.aMath === 1,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre }));
  }

  // M04: 缩进代码块中的 $...$ 与 \(...\)
  {
    const md = 'Code:\n\n    inline $a+b$ and \\(c=d\\)\n\nNext $x$.\n';
    const r = renderPair(md);
    check('M04 缩进代码块中的 $...$ 与 \\(...\\) 不被识别且正文公式保留',
      r.s.tokens.length === 1 && r.s.tokens[0].tex === 'x' &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 1 && samePre(r.sPre, r.refPre) &&
      r.sPre[0].includes('$a+b$') && r.sPre[0].includes('\\(c=d\\)') &&
      r.sInCode === 0 && r.aInCode === 0 && r.sMath === 1 && r.aMath === 1,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre }));
  }

  // M05: 多行缩进代码块、空行与连续代码行
  {
    const md = [
      'Intro:',
      '',
      '    $$a=1$$',
      '    $b=2$',
      '',
      '    \\[c=3\\]',
      '    \\(d=4\\)',
      '',
      'After $z=5$.'
    ].join('\n');
    const r = renderPair(md);
    check('M05 多行缩进代码块（空行/连续代码行）完整保留且仅正文 $z=5$ 渲染',
      r.s.tokens.length === 1 && r.s.tokens[0].tex === 'z=5' &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === r.refPre.length && r.sPre.length >= 1 &&
      samePre(r.sPre, r.refPre) && samePre(r.aPre, r.refPre) &&
      r.sInCode === 0 && r.aInCode === 0 && r.sMath === 1 && r.aMath === 1,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre }));
  }

  // M06: 反引号及波浪号围栏代码块
  {
    const md = [
      '```latex',
      '$$backtick$$',
      '\\[backtick2\\]',
      '```',
      '',
      '~~~',
      '$tilde$',
      '\\(tilde2\\)',
      '~~~',
      '',
      'Legal $ok=1$.'
    ].join('\n');
    const r = renderPair(md);
    check('M06 反引号与波浪号围栏代码块完整保留且正文公式保留',
      r.s.tokens.length === 1 && r.s.tokens[0].tex === 'ok=1' &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 2 && samePre(r.sPre, r.refPre) && samePre(r.aPre, r.refPre) &&
      r.sPre[0].includes('$$backtick$$') && r.sPre[1].includes('$tilde$') &&
      r.sInCode === 0 && r.aInCode === 0 && r.sMath === 1 && r.aMath === 1,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre }));
  }

  // M07: 行内代码及不同长度反引号
  {
    const md = '单 `$a$` 与 ``$$b$$`` 与 ```\\(c\\)``` 以及 ````\\[d\\]````，正文 $y=2$。';
    const r = renderPair(md);
    const codes = Array.from(r.sDoc.querySelectorAll('code')).map(el => el.textContent);
    check('M07 行内代码及不同长度反引号中的四种定界符均不渲染且正文公式保留',
      r.s.tokens.length === 1 && r.s.tokens[0].tex === 'y=2' &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      codes.includes('$a$') && codes.includes('$$b$$') &&
      codes.includes('\\(c\\)') && codes.includes('\\[d\\]') &&
      r.sInCode === 0 && r.aInCode === 0 && r.sMath === 1 && r.aMath === 1,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), codes, sInCode: r.sInCode }));
  }

  // M08: 有序/无序列表中的合法数学公式（含列表续行缩进公式）
  {
    const md = [
      '- 无序行内 $a_1 + b_2$ 与行间公式：',
      '',
      '  $$c_1 = d_2$$',
      '',
      '  续行公式 $e_3$。',
      '',
      '1. 有序行内 $p_1$ 与行间公式：',
      '',
      '   $$q_1 = r_2$$',
      '',
      '   - 嵌套列表公式 $s_1$。',
      '',
      '- **四空格续行列表项**：',
      '    $$u_1 = v_2$$',
      '    相邻正文 $w_1 = 1$。'
    ].join('\n');
    const r = renderPair(md);
    const expected = ['a_1 + b_2', 'c_1 = d_2', 'e_3', 'p_1', 'q_1 = r_2', 's_1', 'u_1 = v_2', 'w_1 = 1'];
    check('M08 有序/无序/嵌套列表合法公式全部识别且零 pre/code 误判',
      tokensEqual(r.s.tokens.map(t => t.tex), expected) &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 0 && r.aPre.length === 0 &&
      r.sMath === expected.length && r.aMath === expected.length && r.sMathml === expected.length &&
      r.allMathRendered && r.sInCode === 0 && r.aInCode === 0,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, sMath: r.sMath }));
  }

  // M09: 列表内部嵌套缩进代码块
  {
    const md = [
      '- 列表项',
      '',
      '      $$notmath$$',
      '',
      '  合法行内 $keep$。',
      '',
      '1. 有序列表项',
      '',
      '       \\[notmath2\\]',
      '',
      '   合法行内 \\(keep2\\)。'
    ].join('\n');
    const r = renderPair(md);
    check('M09 列表/有序列表内部嵌套缩进代码块不误渲染，列表合法公式保留',
      tokensEqual(r.s.tokens.map(t => t.tex), ['keep', 'keep2']) &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 2 && samePre(r.sPre, r.refPre) && samePre(r.aPre, r.refPre) &&
      r.sPre.some(t => t.includes('$$notmath$$')) &&
      r.sPre.some(t => t.includes('\\[notmath2\\]')) &&
      r.sInCode === 0 && r.aInCode === 0 &&
      r.sMath === 2 && r.aMath === 2 && r.sMathml === 2 && r.allMathRendered,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre }));
  }

  // M10: 引用块内合法公式及引用块内代码块
  {
    const md = [
      '> 引用行内 $q_1$ 与行间：',
      '>',
      '> $$b_1 = c_1$$',
      '>',
      '> ```',
      '> $$notmath_fence$$',
      '> ```',
      '>',
      '> 引用缩进代码：',
      '>',
      '>     \\[notmath_indent\\]',
      '>',
      '> 之后 $r_1=1$。'
    ].join('\n');
    const r = renderPair(md);
    check('M10 引用块内合法公式保留、引用块内围栏与缩进代码块不误渲染',
      tokensEqual(r.s.tokens.map(t => t.tex), ['q_1', 'b_1 = c_1', 'r_1=1']) &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 2 && samePre(r.sPre, r.refPre) && samePre(r.aPre, r.refPre) &&
      r.sPre.some(t => t.includes('$$notmath_fence$$')) &&
      r.sPre.some(t => t.includes('\\[notmath_indent\\]')) &&
      r.sInCode === 0 && r.aInCode === 0 &&
      r.sMath === 3 && r.aMath === 3 && r.sMathml === 3 && r.allMathRendered,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre }));
  }

  // M11: 代码块前后相邻的正文公式
  {
    const md = [
      '前文 $a=1$。',
      '',
      '    $$code1$$',
      '',
      '中段 \\(b=2\\)。',
      '',
      '~~~',
      '\\[code2\\]',
      '~~~',
      '',
      '后文 $c=3$。'
    ].join('\n');
    const r = renderPair(md);
    check('M11 代码块前后相邻正文公式不丢失，代码块 TeX 原文保留',
      tokensEqual(r.s.tokens.map(t => t.tex), ['a=1', 'b=2', 'c=3']) &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 2 && samePre(r.sPre, r.refPre) && samePre(r.aPre, r.refPre) &&
      r.sInCode === 0 && r.aInCode === 0 &&
      r.sMath === 3 && r.aMath === 3 && r.sMathml === 3 && r.allMathRendered,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre }));
  }

  // M12: SPA、静态页面、编辑器预览共享分词与解析一致性
  {
    const md = [
      'Example:',
      '',
      '    $$E=mc^2$$',
      '',
      'Actual $y=2$.',
      '',
      '- 列表公式 $l=1$',
      '    $$m=2$$',
      '',
      '> 引用公式 $q=3$',
      '>',
      '>     \\[notmath\\]'
    ].join('\n');
    const r = renderPair(md);
    const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
    const editorSrc = fs.readFileSync(path.join(ROOT, 'js', 'editor.js'), 'utf8');
    const sharedEditorPipeline = appSrc.includes('MathMarkdown.protectMath') &&
      appSrc.includes('function renderMarkdown') && editorSrc.includes('renderMarkdown(text)');
    check('M12 SPA/静态页面/编辑器预览共享一致分词规则，代码块与合法公式完全一致',
      tokensEqual(r.s.tokens.map(t => t.tex), ['y=2', 'l=1', 'm=2', 'q=3']) &&
      tokensEqual(r.s.tokens, r.a.tokens) &&
      r.sPre.length === 2 && samePre(r.sPre, r.refPre) && samePre(r.aPre, r.refPre) &&
      r.sInCode === 0 && r.aInCode === 0 &&
      r.sMath === 4 && r.aMath === 4 && r.sMathml === 4 && r.allMathRendered &&
      sharedEditorPipeline,
      JSON.stringify({ tokens: r.s.tokens.map(t => t.tex), sPre: r.sPre, refPre: r.refPre, sharedEditorPipeline }));
  }
}

console.log('\n共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
