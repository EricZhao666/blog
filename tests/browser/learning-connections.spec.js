#!/usr/bin/env node
'use strict';
/**
 * M3C-2：文章 / 论文 / 实验室 / 学习路线双向学习导航验收
 *
 * 覆盖：文章学习资源区（论文/实验/系列/路线）、论文展开后的反向引用、
 * 实验室相关理论与路线、默认隐藏与按需渲染、去重与数量守恒、旧深链自动展开、
 * 键盘焦点、搜索/分类切换、快速路由、移动端/深色/XSS、索引故障与离线降级。
 *
 * 用法：node tests/browser/learning-connections.spec.js
 * 退出码：0 通过；1 失败；2 环境不可用。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');
const { requestedPort } = require('../helpers/port');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function newSession(browser, base, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: o.viewport || { width: 1280, height: 900 },
    serviceWorkers: o.sw ? 'allow' : 'block',
    colorScheme: o.colorScheme || 'light'
  });
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  if (o.theme) {
    await ctx.addInitScript(theme => {
      try { localStorage.setItem('theme', theme); } catch (e) { /* 忽略 */ }
    }, o.theme);
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });
  return { ctx, page, errors };
}

async function openPost(page, id) {
  await page.evaluate(x => { location.hash = '#/post/' + x; }, id);
  await page.waitForSelector('.article-detail-body', { timeout: 20000 });
  await page.waitForFunction(() => {
    const s = document.querySelector('[data-learning-post]');
    return s && s.getAttribute('data-learning-state');
  }, null, { timeout: 20000 });
  await sleep(200);
}

async function openLab(page, slug) {
  await page.evaluate(x => { location.hash = '#/lab/' + x; }, slug);
  await page.waitForSelector('.lab-links', { timeout: 20000 });
  await page.waitForFunction(() => {
    const s = document.querySelector('[data-lab-learning]');
    return s && s.getAttribute('data-learning-state');
  }, null, { timeout: 20000 });
  await sleep(150);
}

async function openPaperTarget(page, target) {
  await page.evaluate(t => {
    location.hash = '#/papers?kind=paper&target=' + encodeURIComponent(t);
  }, target);
  await page.waitForSelector('.paper-card.expanded', { timeout: 20000 });
  await page.waitForFunction(() => {
    const r = document.querySelector('.paper-learning-links');
    return r && r.getAttribute('data-learning-state');
  }, null, { timeout: 20000 });
  await sleep(150);
}

async function readArticleLearning(page) {
  return page.evaluate(() => {
    const s = document.querySelector('[data-learning-post]');
    if (!s) return { exists: false };
    const groups = Array.from(s.querySelectorAll('[data-learning-group]')).map(g => ({
      type: g.getAttribute('data-learning-group'),
      title: g.querySelector('h3') ? g.querySelector('h3').textContent.trim() : '',
      hrefs: Array.from(g.querySelectorAll('a')).map(a => a.getAttribute('href')),
      titles: Array.from(g.querySelectorAll('a')).map(a => a.textContent.trim()),
      text: g.innerText,
      details: g.querySelectorAll('details').length
    }));
    return {
      exists: true,
      hidden: s.hidden,
      state: s.getAttribute('data-learning-state'),
      groups,
      allHrefs: Array.from(s.querySelectorAll('a')).map(a => a.getAttribute('href')),
      title: s.querySelector('.learning-resources-title') ? s.querySelector('.learning-resources-title').textContent : ''
    };
  });
}

async function readPaperLearning(page) {
  return page.evaluate(() => {
    const card = document.querySelector('.paper-card.expanded');
    const r = document.querySelector('.paper-learning-links');
    return {
      cardExpanded: card ? card.getAttribute('aria-expanded') : null,
      regionExists: !!r,
      regionHidden: r ? r.hidden : null,
      state: r ? r.getAttribute('data-learning-state') : null,
      text: r ? r.innerText : '',
      hrefs: r ? Array.from(r.querySelectorAll('a')).map(a => a.getAttribute('href')) : [],
      insideCard: !!(r && card && card.contains(r)),
      anchorInsideCard: !!(r && r.querySelector('a') && r.querySelector('a').closest('.paper-card')),
      pdf: document.querySelector('.paper-card.expanded .paper-pdf-link')
        ? { href: document.querySelector('.paper-card.expanded .paper-pdf-link').getAttribute('href'),
            target: document.querySelector('.paper-card.expanded .paper-pdf-link').getAttribute('target'),
            rel: document.querySelector('.paper-card.expanded .paper-pdf-link').getAttribute('rel') }
        : null
    };
  });
}

async function assertNoBlankGroups(page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll('[data-learning-group]')).every(g => g.querySelector('a'));
  });
}

(async () => {
  const { server, state } = createServer(ROOT, PREFIX);
  const port = await listen(server, requestedPort());
  const base = 'http://127.0.0.1:' + port;
  const browser = await chromium.launch({ channel: CHANNEL, headless: true });
  const s1 = await newSession(browser, base, {});

  try {
    // A1：文章学习资源区分组与语义
    await openPost(s1.page, 'robot-inverse-kinematics-jacobian-singularity');
    const a1 = await readArticleLearning(s1.page);
    check('A1.1 文章学习资源区已渲染且非隐藏', a1.exists && !a1.hidden && a1.state === 'ready', JSON.stringify(a1));
    check('A1.2 四个语义分组齐备（论文/实验/系列/路线）',
      a1.groups.map(g => g.type).join(',') === 'papers,labs,series,routes', a1.groups.map(g => g.type).join(','));
    const papers = a1.groups.find(g => g.type === 'papers');
    check('A1.3 本文引用论文为两条且使用稳定论文深链',
      papers && papers.hrefs.length === 2 &&
      papers.hrefs.every(h => h.indexOf('#/papers?kind=paper&target=') === 0), papers && papers.hrefs.join(','));
    const labs = a1.groups.find(g => g.type === 'labs');
    check('A1.4 实验室使用正文真实链接与稳定深链',
      labs && labs.hrefs.length === 1 && labs.hrefs[0] === '#/lab/robot-2r', labs && labs.hrefs.join(','));
    check('A1.5 系列入口使用技术导航稳定路由',
      a1.groups.find(g => g.type === 'series').hrefs[0] === '#/tech/series/motion');
    const routes = a1.groups.find(g => g.type === 'routes');
    check('A1.6 路线上下文包含实际阶段而非泛化归属',
      routes && routes.hrefs[0] === '#/tech/route/fundamentals' &&
      /阶段 1/.test(routes.text), routes && routes.text);
    check('A1.7 每个分组都有内容，没有空白栏目', await assertNoBlankGroups(s1.page));
    check('A1.8 区域内无重复链接', a1.groups.every(g => new Set(g.hrefs).size === g.hrefs.length));
    check('A1.9 学习资源链接均可解析为真实站内目标', await s1.page.evaluate(async () => {
      await loadData('papers');
      const postIds = new Set(POSTS.map(p => p.id));
      const paperIds = new Set((typeof PAPERS !== 'undefined' ? PAPERS : []).map(p => p.id));
      const labIds = new Set(LAB_LEARNING_DEFS.map(d => d.slug));
      return Array.from(document.querySelectorAll('[data-learning-post] a')).every(a => {
        const h = a.getAttribute('href') || '';
        if (h.indexOf('#/post/') === 0) return postIds.has(h.slice('#/post/'.length));
        if (h.indexOf('#/papers?kind=paper&target=') === 0) return paperIds.has(decodeURIComponent(h.split('target=')[1]));
        if (h.indexOf('#/lab/') === 0) return labIds.has(h.slice('#/lab/'.length));
        if (h.indexOf('#/tech') === 0) return true;
        return false;
      });
    }));
    check('A1.10 页面无运行时异常', s1.errors.length === 0, s1.errors.join(';'));

    // A2：多关联文章的折叠与总数守恒
    await openPost(s1.page, 'robotics-embodied-ai-panorama');
    const a2 = await readArticleLearning(s1.page);
    const a2labs = a2.groups.find(g => g.type === 'labs');
    check('A2.1 多实验室文章保留总数并默认只展示前五项',
      a2labs && a2labs.hrefs.length >= 6 && a2labs.details === 1,
      a2labs && (a2labs.hrefs.length + '/' + a2labs.details));
    check('A2.2 折叠区展开后剩余数量文案正确', await s1.page.evaluate(() => {
      const d = document.querySelector('[data-learning-group="labs"] details');
      return d && /展开其余 \d+ 项/.test(d.querySelector('summary').textContent);
    }));
    check('A2.3 路线阶段上下文唯一（导览不重复占一条）',
      a2.groups.find(g => g.type === 'routes').hrefs.length === 1 &&
      a2.groups.find(g => g.type === 'routes').hrefs[0] === '#/tech/route/embodied-learning',
      JSON.stringify(a2.groups.find(g => g.type === 'routes')));

    // A3：无关联文章不生成空白区域
    await openPost(s1.page, 'arm-trajectory-planning');
    const a3 = await readArticleLearning(s1.page);
    check('A3.1 无显式关联文章隐藏学习资源区', a3.hidden === true && a3.state === 'empty', JSON.stringify(a3));
    check('A3.2 无关联时正文与相关阅读仍存在', await s1.page.evaluate(() =>
      !!document.querySelector('.article-detail-body') && !!document.querySelector('[data-related]')));

    // B1：论文反向引用（多引用）
    await openPaperTarget(s1.page, 'paper-74');
    const b1 = await readPaperLearning(s1.page);
    check('B1.1 旧深链自动展开并同步 aria-expanded', b1.cardExpanded === 'true');
    check('B1.2 展开后按需渲染反向引用区', b1.regionExists && !b1.regionHidden && b1.state === 'ready', JSON.stringify(b1));
    check('B1.3 引用数量与 5 篇文章一致', /引用该论文的站内文章\s*5 篇/.test(b1.text), b1.text.slice(0, 80));
    check('B1.4 关联文章链接均为稳定文章深链', b1.hrefs.length === 5 &&
      b1.hrefs.every(h => h.indexOf('#/post/') === 0), b1.hrefs.join(','));
    check('B1.5 反向区不是卡片内部交互元素（不产生嵌套按钮）',
      b1.insideCard === false && b1.anchorInsideCard === false);
    check('B1.6 外部 PDF 链接保持原有 target/rel', b1.pdf && b1.pdf.target === '_blank' &&
      b1.pdf.rel === 'noopener' && /^https?:/.test(b1.pdf.href), JSON.stringify(b1.pdf));

    // B2：点击关联文章不误触父卡片收起（阻止导航后观察）
    const b2 = await s1.page.evaluate(() => {
      const card = document.querySelector('.paper-card.expanded');
      const a = document.querySelector('.paper-learning-links a');
      const before = card.getAttribute('aria-expanded');
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
      a.addEventListener('click', e => e.preventDefault(), { once: true });
      a.dispatchEvent(ev);
      return { before, after: card.getAttribute('aria-expanded'), cls: card.classList.contains('expanded') };
    });
    check('B2.1 点击关联文章不会折叠父卡片', b2.before === 'true' && b2.after === 'true' && b2.cls);

    // B3：键盘焦点从卡片进入反向区
    await s1.page.evaluate(() => {
      const card = document.querySelector('.paper-card.expanded');
      card.focus();
    });
    let tabReachedRegion = false;
    for (let i = 0; i < 4 && !tabReachedRegion; i++) {
      await s1.page.keyboard.press('Tab');
      tabReachedRegion = await s1.page.evaluate(() => {
        const a = document.activeElement;
        return !!(a && a.closest && a.closest('.paper-learning-links'));
      });
    }
    check('B3.1 Tab 可从卡片到达反向区文章链接', tabReachedRegion);

    // B4：展开 / 收起恢复且数据不丢失
    await s1.page.evaluate(() => {
      const card = document.querySelector('.paper-card[data-paper-key="paper-74"]');
      card.click();
    });
    check('B4.1 收起后反向区隐藏且 aria-expanded=false', await s1.page.evaluate(() => {
      const card = document.querySelector('.paper-card[data-paper-key="paper-74"]');
      const r = document.querySelector('.paper-learning-links');
      return card.getAttribute('aria-expanded') === 'false' && (!r || r.hidden === true);
    }));
    await s1.page.evaluate(() => { document.querySelector('.paper-card[data-paper-key="paper-74"]').click(); });
    await s1.page.waitForFunction(() => {
      const r = document.querySelector('.paper-learning-links');
      return r && r.hidden === false && r.getAttribute('data-learning-state') === 'ready';
    }, null, { timeout: 10000 });
    check('B4.2 重新展开后反向区恢复且无重复', await s1.page.evaluate(() =>
      document.querySelectorAll('.paper-learning-links').length === 1 &&
      document.querySelectorAll('.paper-learning-links a').length === 5));

    // B5：零引用论文
    await openPaperTarget(s1.page, 'paper-13');
    const b5 = await readPaperLearning(s1.page);
    check('B5.1 零引用论文显示索引记录 0 篇而非虚构关联', b5.state === 'ready' && /索引记录 0 篇/.test(b5.text) && b5.hrefs.length === 0, b5.text.slice(0, 80));

    // B6：搜索与分类切换后按需重建
    await s1.page.evaluate(() => { location.hash = '#/papers'; });
    await s1.page.waitForSelector('#paperSearchInput', { timeout: 20000 });
    await s1.page.fill('#paperSearchInput', 'OpenVLA');
    await s1.page.waitForTimeout(300);
    const b6cards = await s1.page.locator('.paper-card').count();
    if (b6cards) {
      await s1.page.locator('.paper-card').first().click();
      await s1.page.waitForFunction(() => {
        const r = document.querySelector('.paper-learning-links');
        return r && r.getAttribute('data-learning-state');
      }, null, { timeout: 10000 });
    }
    check('B6.1 搜索结果展开后反向区可用', b6cards > 0 && await s1.page.evaluate(() =>
      !!document.querySelector('.paper-learning-links') && !document.querySelector('.paper-learning-links').hidden));
    await s1.page.fill('#paperSearchInput', 'zz-no-such-paper');
    await s1.page.waitForTimeout(300);
    check('B6.2 搜索无结果时反向区随旧卡片一起移除', await s1.page.evaluate(() =>
      document.querySelectorAll('.paper-card').length === 0 && document.querySelectorAll('.paper-learning-links').length === 0));

    // B7：分类切换后展开论文仍按需渲染反向区
    await s1.page.evaluate(() => { location.hash = '#/papers'; });
    await s1.page.waitForSelector('#paperSearchInput', { timeout: 20000 });
    await s1.page.fill('#paperSearchInput', '');
    await s1.page.waitForTimeout(300);
    const catChips = s1.page.locator('[data-paper-category]');
    if (await catChips.count() > 1) await catChips.nth(1).click();
    await s1.page.waitForTimeout(300);
    const b7cards = await s1.page.locator('.paper-card').count();
    if (b7cards) {
      await s1.page.locator('.paper-card').first().click();
      await s1.page.waitForFunction(() => {
        const r = document.querySelector('.paper-learning-links');
        return r && r.getAttribute('data-learning-state');
      }, null, { timeout: 10000 });
    }
    check('B7.1 分类切换后展开论文反向区仍可用', b7cards > 0 && await s1.page.evaluate(() =>
      !!document.querySelector('.paper-learning-links') && !document.querySelector('.paper-learning-links').hidden));

    // C1：实验室相关理论与路线（双向）
    await openLab(s1.page, 'robot-2r');
    const c1 = await s1.page.evaluate(() => {
      const s = document.querySelector('[data-lab-learning]');
      return {
        state: s.getAttribute('data-learning-state'),
        groups: Array.from(s.querySelectorAll('[data-learning-group]')).map(g => ({
          type: g.getAttribute('data-learning-group'),
          hrefs: Array.from(g.querySelectorAll('a')).map(a => a.getAttribute('href'))
        })),
        theory: Array.from(s.querySelectorAll('[data-learning-group="theory"] a')).map(a => a.getAttribute('href'))
      };
    });
    check('C1.1 实验室页渲染相关理论与学习路线', c1.state === 'ready' &&
      c1.groups.some(g => g.type === 'theory') && c1.groups.some(g => g.type === 'routes'), JSON.stringify(c1));
    check('C1.2 文章 → 实验室 → 文章双向闭环',
      c1.theory.indexOf('#/post/robot-inverse-kinematics-jacobian-singularity') !== -1);
    const c1routes = c1.groups.find(g => g.type === 'routes');
    check('C1.3 同一实验室可属于多条真实路线',
      c1routes && c1routes.hrefs.indexOf('#/tech/route/fundamentals') !== -1 &&
      c1routes.hrefs.indexOf('#/tech/route/industrial') !== -1, c1routes && c1routes.hrefs.join(','));
    check('C1.4 实验室学习区无重复目标', c1.groups.every(g => new Set(g.hrefs).size === g.hrefs.length));

    // C2：不在路线中的实验室不硬造路线
    await openLab(s1.page, 'hand-eye-calibration');
    const c2 = await s1.page.evaluate(() => {
      const s = document.querySelector('[data-lab-learning]');
      return {
        state: s.getAttribute('data-learning-state'),
        groups: Array.from(s.querySelectorAll('[data-learning-group]')).map(g => g.getAttribute('data-learning-group')),
        theory: Array.from(s.querySelectorAll('[data-learning-group="theory"] a')).map(a => a.getAttribute('href'))
      };
    });
    check('C2.1 手眼标定实验室显示真实理论文章', c2.state === 'ready' &&
      c2.theory.indexOf('#/post/camera-model-calibration-geometry') !== -1);
    check('C2.2 无真实路线归属时不生成路线分组', c2.groups.indexOf('routes') === -1, c2.groups.join(','));

    // C3：九个实验室全部有可访问理论学习入口
    const labSlugs = ['robot-2r', 'pid-control', 'oee-analysis', 'spc-analysis', 'kalman-filter',
      'path-planning', 'motion-profile', 'agv-scheduling', 'hand-eye-calibration'];
    let allLabOk = true;
    const labReports = [];
    for (const slug of labSlugs) {
      await openLab(s1.page, slug);
      const r = await s1.page.evaluate(() => {
        const s = document.querySelector('[data-lab-learning]');
        return { state: s.getAttribute('data-learning-state'),
          theory: Array.from(s.querySelectorAll('[data-learning-group="theory"] a')).map(a => a.getAttribute('href')) };
      });
      labReports.push(slug + ':' + r.theory.length);
      if (r.state !== 'ready' || r.theory.length === 0) allLabOk = false;
    }
    check('C3.1 九个实验室均能从正文找到相关理论', allLabOk, labReports.join(' '));

    // D1：动态删除文章后路线上下文不再指向失效目标
    await openPost(s1.page, 'robot-inverse-kinematics-jacobian-singularity');
    const d1 = await s1.page.evaluate(() => {
      const posts = POSTS.filter(p => p.id !== 'robot-inverse-kinematics-jacobian-singularity');
      const model = TechNavigation.buildModel(posts, null);
      return learningPostRoutes(model, 'robot-inverse-kinematics-jacobian-singularity');
    });
    check('D1.1 文章被删除后不再生成过期路线入口', d1.length === 0, JSON.stringify(d1));

    // D2：快速路由切换不把旧文章学习区写入实验室页
    await s1.page.evaluate(() => { location.hash = '#/post/robot-inverse-kinematics-jacobian-singularity'; });
    await s1.page.waitForSelector('[data-learning-post]', { timeout: 10000 });
    await s1.page.evaluate(() => { location.hash = '#/lab/pid-control'; });
    await s1.page.waitForSelector('[data-lab-learning]', { timeout: 10000 });
    await sleep(200);
    check('D2.1 快速切换后旧文章学习区不残留在实验室页', await s1.page.evaluate(() =>
      !document.querySelector('[data-learning-post]') && !!document.querySelector('[data-lab-learning]')));

    // D3：XSS 转义（直接调用展示函数，注入恶意标题）
    // M3C2-R：反向目标必须存在于当前权威 POSTS，因此先登记一条带 XSS 标题的文章；
    // 断言强度不变（仍要求转义后不可执行），并追加同键去重。
    const d3 = await s1.page.evaluate(() => {
      POSTS.push({ id: '__xss_probe__', title: '<img src=x onerror="window.__xss=1">', date: '2020-01-01' });
      const node = { key: 'post:__xss_probe__', type: 'post', refId: '__xss_probe__', href: '#/post/__xss_probe__' };
      const pnode = { key: 'paper:__xss_paper__', type: 'paper', refId: '__xss_paper__', href: '#/papers?kind=paper&target=__xss_paper__' };
      const idx = {
        schemaVersion: 1,
        nodes: [node, pnode],
        byTarget: { 'paper:__xss_paper__': ['post:__xss_probe__', 'post:__xss_probe__'] },
        _byKey: { 'post:__xss_probe__': node, 'paper:__xss_paper__': pnode }
      };
      const html = paperLearningHtml(idx, '__xss_paper__');
      const items = (html.match(/<li>/g) || []).length;
      POSTS.pop();   // 还原全局文章集，避免影响后续版本关系判定
      return { html, items };
    });
    check('D3.1 反向论文标题经过 HTML 转义', d3.html.indexOf('<img') === -1 && d3.html.indexOf('&lt;img') !== -1, d3.html.slice(0, 120));
    check('D3.3 同一 post 目标重复出现时只生成一条链接', d3.items === 1, String(d3.items));
    check('D3.2 XSS 未执行', await s1.page.evaluate(() => !window.__xss));

    // D4：loadContentLinksIndex 失败时正文/论文卡片不被阻塞（全新会话，避免已缓存索引）
    state.faults['/data/content-links.json'] = 500;
    const s4 = await newSession(browser, base, {});
    await openPost(s4.page, 'robot-inverse-kinematics-jacobian-singularity');
    const d4 = await s4.page.evaluate(() => {
      const s = document.querySelector('[data-learning-post]');
      return { body: !!document.querySelector('.article-detail-body'),
        state: s ? s.getAttribute('data-learning-state') : null,
        groups: s ? Array.from(s.querySelectorAll('[data-learning-group]')).map(g => g.getAttribute('data-learning-group')) : [],
        note: s ? (s.querySelector('.learning-resources-degraded') || {}).textContent || '' : '' };
    });
    check('D4.1 索引 500 时正文正常、正文可验证入口仍在且明确标注降级', d4.body && d4.state === 'degraded' &&
      d4.groups.indexOf('papers') !== -1 && /暂不可用/.test(d4.note), JSON.stringify(d4));
    await openPaperTarget(s4.page, 'paper-74');
    const d4p = await readPaperLearning(s4.page);
    check('D4.2 索引 500 时论文卡片仍展开并显示明确降级', d4p.cardExpanded === 'true' && d4p.state === 'degraded' && /暂不可用/.test(d4p.text));
    await s4.ctx.close();
    delete state.faults['/data/content-links.json'];

    // D5：旧索引（无 labs 字段）时文章回退正文链接，实验室不伪造理论
    const realBytes = fs.readFileSync(path.join(ROOT, 'data', 'content-links.json'), 'utf8');
    const oldIdx = JSON.parse(realBytes);
    delete oldIdx.labs;
    state.overrides['/data/content-links.json'] = JSON.stringify(oldIdx);
    const s5 = await newSession(browser, base, {});
    await openPost(s5.page, 'robot-inverse-kinematics-jacobian-singularity');
    const d5 = await readArticleLearning(s5.page);
    check('D5.1 旧索引无 labs 时文章仍从正文恢复实验室入口',
      d5.groups.some(g => g.type === 'labs') &&
      d5.groups.find(g => g.type === 'labs').hrefs[0] === '#/lab/robot-2r', JSON.stringify(d5.groups));
    await openLab(s5.page, 'hand-eye-calibration');
    const d5lab = await s5.page.evaluate(() => {
      const s = document.querySelector('[data-lab-learning]');
      return { state: s.getAttribute('data-learning-state'),
        hidden: s.hidden,
        text: s.innerText,
        theory: Array.from(s.querySelectorAll('[data-learning-group="theory"] a')).length,
        routes: Array.from(s.querySelectorAll('[data-learning-group="routes"] a')).length };
    });
    // M3C2-R 修正：索引存在但缺少 labs 字段时无法确认「没有相关理论」，
    // 必须显式降级，不能把不可用数据当成已确认的空态。
    check('D5.2 旧索引无 labs 时实验室显式降级而非确认空关联',
      d5lab.theory === 0 && d5lab.routes === 0 && d5lab.state === 'degraded' && d5lab.hidden === false &&
      /无法确认相关理论文章/.test(d5lab.text), JSON.stringify(d5lab));
    await s5.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // D6：实验室索引失败时明确降级，不遮挡演示
    state.faults['/data/content-links.json'] = 500;
    const s6 = await newSession(browser, base, {});
    await openLab(s6.page, 'robot-2r');
    check('D6.1 实验室页索引失败时展示降级提示且演示仍在', await s6.page.evaluate(() => {
      const s = document.querySelector('[data-lab-learning]');
      return s.getAttribute('data-learning-state') === 'degraded' &&
        !!document.querySelector('#robotDemoRoot');
    }));
    check('D6.2 降级文案明确说明缺失范围', await s6.page.evaluate(() => {
      const s = document.querySelector('[data-lab-learning]');
      return /理论学习索引暂不可用|实验室演示不受影响/.test(s.innerText);
    }));
    await s6.ctx.close();
    delete state.faults['/data/content-links.json'];

    // D7：CACHE_VERSION 按契约递增且仍预缓存索引
    const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    check('D7.1 CACHE_VERSION 递增到本轮版本', /const CACHE_VERSION = '2026-12-18-2'/.test(swText));
    check('D7.2 SW 仍预缓存 content-links.json', swText.indexOf("'./data/content-links.json'") !== -1);

    // ===== F：M3C2-R 目标权威性与降级语义反例 =====
    const fixture = name => path.join(ROOT, 'docs', 'maintenance', 'm3c2r-learning-connections', 'fixtures', name);
    const r5PostsSrc = 'const POSTS = ' +
      fs.readFileSync(fixture('posts-r5-225611b.json'), 'utf8') + ';\nconst TAG_ORDER = [];\n';
    const r5IndexSrc = fs.readFileSync(fixture('content-links-r5-225611b.json'), 'utf8');
    // F3 需要“与当前 POSTS 同版本、但缺 labs 字段”的索引；Content-R7 后文章集已从 90 增至 102，
    // 历史 90 篇 fixture 与当前版本不再同源（relation=index-stale），因此从当前权威索引移除 labs 构造同版本反例。
    const cc62IndexSrc = JSON.stringify((() => {
      const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content-links.json'), 'utf8'));
      delete idx.labs;
      return idx;
    })());

    // F1：真实 R5 历史 POSTS（78 篇）+ 当前索引 —— AGV 实验室不得输出失效文章链接
    state.overrides['/js/data.js'] = r5PostsSrc;
    const hitsBefore = state.hits['/data/content-links.json'] || 0;
    const s7 = await newSession(browser, base, {});
    await openLab(s7.page, 'agv-scheduling');
    const f1 = await s7.page.evaluate(() => {
      const sec = document.querySelector('[data-lab-learning]');
      const hrefs = Array.from(sec.querySelectorAll('[data-learning-group="theory"] a')).map(a => a.getAttribute('href'));
      const ids = new Set(POSTS.map(p => p.id));
      return {
        state: sec.getAttribute('data-learning-state'),
        posts: POSTS.length,
        hrefs,
        dangling: hrefs.filter(h => !ids.has(h.slice('#/post/'.length)))
      };
    });
    check('F1.1 旧 POSTS + 新索引：AGV 实验室不再输出两条失效文章链接',
      f1.posts === 78 && f1.hrefs.length === 1 &&
      f1.hrefs[0] === '#/post/robotics-embodied-ai-panorama' && f1.dangling.length === 0, JSON.stringify(f1));

    let f1Dangling = [];
    const f1States = [];
    for (const slug of labSlugs) {
      await openLab(s7.page, slug);
      const r = await s7.page.evaluate(() => {
        const sec = document.querySelector('[data-lab-learning]');
        const hrefs = Array.from(sec.querySelectorAll('[data-learning-group="theory"] a')).map(a => a.getAttribute('href'));
        const ids = new Set(POSTS.map(p => p.id));
        return {
          state: sec.getAttribute('data-learning-state'),
          dangling: hrefs.filter(h => !ids.has(h.slice('#/post/'.length)))
        };
      });
      f1States.push(slug + ':' + r.state);
      f1Dangling = f1Dangling.concat(r.dangling);
    }
    check('F1.2 九个实验室在旧 POSTS 下都没有死链', f1Dangling.length === 0, f1Dangling.join(','));
    check('F1.3 索引收录但当前文章集没有目标时不冒充真实空态',
      f1States.every(s => s.indexOf(':empty') === -1), f1States.join(' '));

    // F1.4/F1.5：混版只允许一次受控重取，不产生刷新循环
    const hitsAfter = state.hits['/data/content-links.json'] || 0;
    const f1reload = await s7.page.evaluate(() => {
      let v = null;
      try { v = sessionStorage.getItem('m2c-version-reload'); } catch (e) { /* 忽略 */ }
      return v;
    });
    check('F1.4 旧 POSTS + 新索引不会安排刷新', f1reload === null, String(f1reload));
    check('F1.5 索引请求有界（含一次受控重取与版本探测）', hitsAfter - hitsBefore <= 4, (hitsAfter - hitsBefore) + ' 次');
    await s7.ctx.close();
    delete state.overrides['/js/data.js'];

    // F2：新论文 + R5 历史索引 —— 不得显示「已确认 0 篇」
    state.overrides['/data/content-links.json'] = r5IndexSrc;
    const s8 = await newSession(browser, base, {});
    await openPaperTarget(s8.page, 'pub-astrom-pid-autotuning-1984');
    const f2 = await readPaperLearning(s8.page);
    check('F2.1 旧索引未收录新论文时显示无法确认而不是虚假零引用',
      f2.state === 'degraded' && /无法确认/.test(f2.text) && !/0 篇/.test(f2.text), f2.text.slice(0, 120));
    check('F2.2 降级不影响论文卡片与 PDF 外链',
      f2.cardExpanded === 'true' && f2.pdf && f2.pdf.target === '_blank' && f2.pdf.rel === 'noopener',
      JSON.stringify(f2.pdf));
    // 同一份旧索引与当前文章集不一致：真实零引用也不得升格为「已确认」
    await openPaperTarget(s8.page, 'paper-13');
    const f2b = await readPaperLearning(s8.page);
    check('F2.3 索引与当前文章集不一致时零引用标为无法确认',
      f2b.state === 'degraded' && !/0 篇/.test(f2b.text), f2b.text.slice(0, 120));
    await s8.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // F2.4：同一论文在有效索引下仍是确认的真实零引用（与 F2.3 对照）
    await openPaperTarget(s1.page, 'paper-13');
    const f2c = await readPaperLearning(s1.page);
    check('F2.4 有效索引下零引用仍为确认的真实零关联',
      f2c.state === 'ready' && /索引记录 0 篇/.test(f2c.text), f2c.text.slice(0, 80));

    // F3：PR #62 合并提交真实索引（无 labs）
    state.overrides['/data/content-links.json'] = cc62IndexSrc;
    const s9 = await newSession(browser, base, {});
    await openLab(s9.page, 'hand-eye-calibration');
    const f3 = await s9.page.evaluate(() => {
      const sec = document.querySelector('[data-lab-learning]');
      return {
        state: sec.getAttribute('data-learning-state'),
        hidden: sec.hidden,
        text: sec.innerText.replace(/\s+/g, ' ').trim(),
        theory: Array.from(sec.querySelectorAll('[data-learning-group="theory"] a')).length,
        demo: !!document.querySelector('#hyeDemoRoot')
      };
    });
    check('F3.1 同版本索引缺 labs 时实验室降级且演示不受影响',
      f3.state === 'degraded' && f3.hidden === false && f3.theory === 0 && f3.demo &&
      /未收录该实验室/.test(f3.text), JSON.stringify(f3));
    await openPost(s9.page, 'robot-inverse-kinematics-jacobian-singularity');
    const f3a = await readArticleLearning(s9.page);
    check('F3.2 同版本缺 labs 时文章仍从正文恢复实验室入口',
      f3a.state === 'ready' && f3a.groups.some(g => g.type === 'labs') &&
      f3a.groups.find(g => g.type === 'labs').hrefs[0] === '#/lab/robot-2r', JSON.stringify(f3a.groups));
    await s9.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // F4：同 ID 正文关联已变化、旧索引仍被缓存
    const staleIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content-links.json'), 'utf8'));
    staleIdx.bySource['post:robot-inverse-kinematics-jacobian-singularity'] =
      ['paper:paper-13', 'paper:paper-4'].concat(staleIdx.bySource['post:robot-inverse-kinematics-jacobian-singularity'] || []);
    state.overrides['/data/content-links.json'] = JSON.stringify(staleIdx);
    const s10 = await newSession(browser, base, {});
    await openPost(s10.page, 'robot-inverse-kinematics-jacobian-singularity');
    const f4 = await s10.page.evaluate(() => {
      const sec = document.querySelector('[data-learning-post]');
      const group = sec.querySelector('[data-learning-group="papers"]');
      return {
        state: sec.getAttribute('data-learning-state'),
        hrefs: group ? Array.from(group.querySelectorAll('a')).map(a => a.getAttribute('href')) : [],
        metas: group ? Array.from(group.querySelectorAll('.learning-resource-meta')).map(x => x.textContent.trim()) : [],
        body: Array.from(document.querySelectorAll('.article-detail-body a[href^="#/papers?kind=paper&target="]'))
          .map(a => a.getAttribute('href'))
      };
    });
    check('F4.1 旧索引多出的论文条目不被标注为正文显式引用',
      f4.hrefs.length === f4.body.length && f4.hrefs.every(h => f4.body.indexOf(h) !== -1), JSON.stringify(f4));
    check('F4.2 正文真实链接与索引一致时全部保留',
      f4.hrefs.length === 2 && f4.metas.every(m => m === '正文显式引用'), JSON.stringify(f4.hrefs));
    await s10.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // F5：索引重取失败（网络中断）时明确降级且不遮挡实验室
    state.faults['/data/content-links.json'] = 'abort';
    const s11 = await newSession(browser, base, {});
    await openLab(s11.page, 'robot-2r');
    check('F5.1 索引重取失败时实验室显式降级且演示仍在', await s11.page.evaluate(() => {
      const sec = document.querySelector('[data-lab-learning]');
      return sec.getAttribute('data-learning-state') === 'degraded' && !!document.querySelector('#robotDemoRoot') &&
        /暂不可用/.test(sec.innerText);
    }));
    check('F5.2 重取失败不产生未捕获异常', s11.errors.length === 0, s11.errors.join(';'));
    await s11.ctx.close();
    delete state.faults['/data/content-links.json'];

    // F6：离线但索引已缓存 —— 不因离线伪造空态
    const s12 = await newSession(browser, base, {});
    await openLab(s12.page, 'robot-2r');
    await s12.ctx.setOffline(true);
    await s12.page.evaluate(() => { location.hash = '#/lab'; });
    await s12.page.waitForTimeout(150);
    await s12.page.evaluate(() => { location.hash = '#/lab/robot-2r'; });
    await s12.page.waitForSelector('[data-lab-learning]', { timeout: 20000 });
    const f6 = await s12.page.evaluate(() => {
      const sec = document.querySelector('[data-lab-learning]');
      return { state: sec.getAttribute('data-learning-state'),
        theory: Array.from(sec.querySelectorAll('[data-learning-group="theory"] a')).length };
    });
    check('F6.1 离线且索引已缓存时学习导航保持可用', f6.state === 'ready' && f6.theory > 0, JSON.stringify(f6));
    await s12.ctx.setOffline(false);
    await s12.ctx.close();

    // F7：目标从当前文章集删除后，过滤层立即不再输出该目标
    const f7 = await s1.page.evaluate(async () => {
      const idx = await loadContentLinksIndex();
      const before = learningLabTheory(idx, 'agv-scheduling').items.map(x => x.id);
      const victim = before[0];
      const at = POSTS.findIndex(p => p.id === victim);
      const removed = POSTS.splice(at, 1)[0];
      const after = learningLabTheory(idx, 'agv-scheduling').items.map(x => x.id);
      POSTS.splice(at, 0, removed);
      return { before, after, victim };
    });
    check('F7.1 删除当前文章后实验室理论入口同步消失且无残留死链',
      f7.before.indexOf(f7.victim) !== -1 && f7.after.indexOf(f7.victim) === -1, JSON.stringify(f7));

    // ===== G：M3C2-R2 部分关联降级（D3）与反向索引结构检查（D4） =====
    // G1：真实 R5 POSTS + 当前索引 —— 仍有 1 条有效文章，但必须降级说明关联不完整
    state.overrides['/js/data.js'] = r5PostsSrc;
    const s13 = await newSession(browser, base, {});
    await openLab(s13.page, 'agv-scheduling');
    const g1 = await s13.page.evaluate(() => {
      const sec = document.querySelector('[data-lab-learning]');
      return {
        state: sec.getAttribute('data-learning-state'),
        hidden: sec.hidden,
        hrefs: Array.from(sec.querySelectorAll('[data-learning-group="theory"] a')).map(a => a.getAttribute('href')),
        text: sec.innerText.replace(/\s+/g, ' ').trim()
      };
    });
    check('G1.1 部分关联：AGV 保留 1 条有效链接且不隐藏',
      g1.state === 'degraded' && g1.hidden === false && g1.hrefs.length === 1 &&
      g1.hrefs[0] === '#/post/robotics-embodied-ai-panorama', JSON.stringify(g1.hrefs));
    check('G1.2 部分关联：明确说明被过滤的 2 条失效关联',
      /2 条理论关联/.test(g1.text) && /已过滤/.test(g1.text), g1.text.slice(0, 160));
    await s13.ctx.close();
    delete state.overrides['/js/data.js'];

    // G2：版本一致的索引里仍有指向不存在文章的关系 —— 被过滤目标同样触发降级
    const dropIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content-links.json'), 'utf8'));
    dropIdx.labs.byLab['agv-scheduling'] = ['post:zzz-removed-article']
      .concat(dropIdx.labs.byLab['agv-scheduling'] || []);
    state.overrides['/data/content-links.json'] = JSON.stringify(dropIdx);
    const s14 = await newSession(browser, base, {});
    await openLab(s14.page, 'agv-scheduling');
    const g2 = await s14.page.evaluate(() => {
      const sec = document.querySelector('[data-lab-learning]');
      const hrefs = Array.from(sec.querySelectorAll('[data-learning-group="theory"] a')).map(a => a.getAttribute('href'));
      const ids = new Set(POSTS.map(p => p.id));
      return {
        state: sec.getAttribute('data-learning-state'),
        hrefs,
        dangling: hrefs.filter(h => !ids.has(h.slice('#/post/'.length))),
        text: sec.innerText.replace(/\s+/g, ' ').trim()
      };
    });
    check('G2.1 版本一致但存在被过滤目标时同样降级，有效链接全部保留',
      g2.state === 'degraded' && g2.hrefs.length === 3 && g2.dangling.length === 0 &&
      /1 条理论关联/.test(g2.text), JSON.stringify(g2.hrefs));
    await s14.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // G3：byTarget 整体缺失 —— 有引用的论文也不得降格成「0 篇」
    const noTargetIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content-links.json'), 'utf8'));
    delete noTargetIdx.byTarget;
    state.overrides['/data/content-links.json'] = JSON.stringify(noTargetIdx);
    const s15 = await newSession(browser, base, {});
    await openPaperTarget(s15.page, 'paper-74');
    const g3 = await readPaperLearning(s15.page);
    check('G3.1 byTarget 缺失时返回无法确认而不是零引用',
      g3.state === 'degraded' && /无法确认/.test(g3.text) && !/0 篇/.test(g3.text), g3.text.slice(0, 120));
    await s15.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // G4：byTarget 键存在但不是数组 —— 结构损坏同样不得当作 0
    const badTargetIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content-links.json'), 'utf8'));
    badTargetIdx.byTarget['paper:paper-74'] = 'oops';
    state.overrides['/data/content-links.json'] = JSON.stringify(badTargetIdx);
    const s16 = await newSession(browser, base, {});
    await openPaperTarget(s16.page, 'paper-74');
    const g4 = await readPaperLearning(s16.page);
    check('G4.1 byTarget 结构损坏时返回无法确认而不是零引用',
      g4.state === 'degraded' && /无法确认/.test(g4.text) && !/0 篇/.test(g4.text), g4.text.slice(0, 120));
    await s16.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // G5：部分引用失效 —— 保留有效链接并降级说明
    const partialIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content-links.json'), 'utf8'));
    partialIdx.byTarget['paper:paper-74'] = ['post:zzz-removed-article']
      .concat(partialIdx.byTarget['paper:paper-74']);
    state.overrides['/data/content-links.json'] = JSON.stringify(partialIdx);
    const s17 = await newSession(browser, base, {});
    await openPaperTarget(s17.page, 'paper-74');
    const g5 = await readPaperLearning(s17.page);
    check('G5.1 部分引用失效时保留 5 条有效链接并标记降级',
      g5.state === 'degraded' && g5.hrefs.length === 5 &&
      /1 条引用/.test(g5.text) && /已过滤/.test(g5.text), g5.text.slice(0, 140));
    await s17.ctx.close();
    delete state.overrides['/data/content-links.json'];

    // G6：结构有效、版本一致时的正向对照 —— 关联完整就是 ready
    const s18 = await newSession(browser, base, {});
    await openPaperTarget(s18.page, 'paper-74');
    const g6 = await readPaperLearning(s18.page);
    check('G6.1 有效索引下引用完整时保持 ready 且无降级文案',
      g6.state === 'ready' && g6.hrefs.length === 5 && !/已过滤/.test(g6.text), g6.text.slice(0, 120));
    await s18.ctx.close();

    // ===== H：M3C2-R2 D5 论文反向引用与当前正文一致 =====
    const MUTATE_POST = 'robot-inverse-kinematics-jacobian-singularity';
    const mutateBody = (page, mode) => page.evaluate(({ id, mode }) => {
      const body = document.querySelector('.article-detail-body');
      const sel = 'a[href^="#/papers?kind=paper&target="]';
      if (mode === 'drop-gosselin') {
        body.querySelectorAll(sel).forEach(a => {
          if (a.getAttribute('href').indexOf('pub-gosselin-angeles-singularity-1990') !== -1) a.remove();
        });
      } else if (mode === 'add-13') {
        const p = document.createElement('p');
        const a = document.createElement('a');
        a.setAttribute('href', '#/papers?kind=paper&target=paper-13');
        a.textContent = '新增引用 paper-13';
        p.appendChild(a);
        body.appendChild(p);
      }
      const rec = recordBodyReferences(id, body);
      return { papers: Object.keys(rec.papers) };
    }, { id: MUTATE_POST, mode });

    const s19 = await newSession(browser, base, {});
    await openPost(s19.page, MUTATE_POST);
    // H0：正文已核对 —— 索引里唯一的引用文章被标为正文显式引用
    await openPaperTarget(s19.page, 'pub-gosselin-angeles-singularity-1990');
    const h0 = await readPaperLearning(s19.page);
    check('H0.1 正文已核对的引用标记为正文显式引用',
      h0.state === 'ready' && h0.hrefs.length === 1 &&
      h0.hrefs[0] === '#/post/' + MUTATE_POST && /正文显式引用/.test(h0.text), h0.text.slice(0, 120));

    // H1：同 ID 正文删除引用 —— 论文反向区同步移除旧索引关系
    await openPost(s19.page, MUTATE_POST);
    const h1rec = await mutateBody(s19.page, 'drop-gosselin');
    await openPaperTarget(s19.page, 'pub-gosselin-angeles-singularity-1990');
    const h1 = await readPaperLearning(s19.page);
    check('H1.1 正文删除引用后论文反向区不再输出该文章',
      h1rec.papers.indexOf('pub-gosselin-angeles-singularity-1990') === -1 &&
      h1.hrefs.length === 0 && h1.state === 'degraded', JSON.stringify(h1rec));
    check('H1.2 删除后明确说明按正文移除且不谎称 0 篇',
      /已按正文移除/.test(h1.text) && !/索引记录 0 篇/.test(h1.text), h1.text.slice(0, 120));

    // H2：同 ID 正文新增引用 —— 论文页可以找到该文章
    await openPost(s19.page, MUTATE_POST);
    const h2rec = await mutateBody(s19.page, 'add-13');
    await openPaperTarget(s19.page, 'paper-13');
    const h2 = await readPaperLearning(s19.page);
    check('H2.1 正文新增引用后论文页能找到该文章',
      h2rec.papers.indexOf('paper-13') !== -1 && h2.hrefs.length === 1 &&
      h2.hrefs[0] === '#/post/' + MUTATE_POST, JSON.stringify(h2.hrefs));
    check('H2.2 新增引用标记正文显式引用并说明已按正文补充',
      /正文显式引用/.test(h2.text) && /补充 1 条引用/.test(h2.text), h2.text.slice(0, 140));

    // H4：同一文章重新加载后记录覆盖旧值（新增引用随原正文恢复而消失）
    await openPost(s19.page, MUTATE_POST);
    const h4rec = await s19.page.evaluate(id => ({
      papers: Object.keys(_bodyRefRecords[id].papers || {})
    }), MUTATE_POST);
    await openPaperTarget(s19.page, 'paper-13');
    const h4 = await readPaperLearning(s19.page);
    check('H4.1 重新核对正文后旧新增引用被覆盖移除',
      h4rec.papers.indexOf('paper-13') === -1 && h4rec.papers.length === 2 &&
      h4.hrefs.length === 0 && /索引记录 0 篇/.test(h4.text), JSON.stringify(h4rec.papers));
    await s19.ctx.close();

    // H3：未核对正文的关联只能标为索引记录
    const s20 = await newSession(browser, base, {});
    await openPaperTarget(s20.page, 'paper-74');
    const h3 = await readPaperLearning(s20.page);
    const h3metas = await s20.page.evaluate(() =>
      Array.from(document.querySelectorAll('.paper-learning-links .paper-learning-meta')).map(x => x.textContent.trim()));
    check('H3.1 未核对正文的引用标注为索引记录',
      h3metas.length === 5 && h3metas.every(m => m === '索引记录') &&
      /尚未核对正文/.test(h3.text) && h3.state === 'ready', h3metas.join(','));
    await s20.ctx.close();

    // H5：索引不可用时与真实零记录可明确区分
    state.faults['/data/content-links.json'] = 'abort';
    const s21 = await newSession(browser, base, {});
    await openPaperTarget(s21.page, 'paper-13');
    const h5 = await readPaperLearning(s21.page);
    check('H5.1 索引不可用时表述为无法确认，不冒充索引记录 0 篇',
      h5.state === 'degraded' && /无法确认/.test(h5.text) && !/索引记录 0 篇/.test(h5.text), h5.text.slice(0, 120));
    await s21.ctx.close();
    delete state.faults['/data/content-links.json'];

    // E1：移动端 390px 无横向溢出
    const s2 = await newSession(browser, base, { viewport: { width: 390, height: 844 } });
    await openPost(s2.page, 'robot-inverse-kinematics-jacobian-singularity');
    check('E1.1 390px 文章学习区无横向溢出', await s2.page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    await openLab(s2.page, 'hand-eye-calibration');
    check('E1.2 390px 实验室学习区无横向溢出', await s2.page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    check('E1.3 移动端无运行时异常', s2.errors.length === 0, s2.errors.join(';'));

    // E2：深色主题可读
    const s3 = await newSession(browser, base, { theme: 'dark' });
    await openPost(s3.page, 'robot-inverse-kinematics-jacobian-singularity');
    const dark = await s3.page.evaluate(() => {
      const s = document.querySelector('[data-learning-post]');
      const item = s.querySelector('.learning-resource-item');
      return {
        theme: document.documentElement.getAttribute('data-theme'),
        itemBg: item ? getComputedStyle(item).backgroundColor : '',
        itemBorder: item ? getComputedStyle(item).borderTopColor : '',
        visible: s && !s.hidden
      };
    });
    check('E2.1 深色主题学习资源可见且使用主题表面色',
      dark.theme === 'dark' && dark.visible && dark.itemBg !== 'rgb(255, 255, 255)', JSON.stringify(dark));
    check('E2.2 深色主题无运行时异常', s3.errors.length === 0, s3.errors.join(';'));
    await s2.ctx.close();
    await s3.ctx.close();

    // E3：不修改个人知识记录（学习关联只读）
    const e3 = await s1.page.evaluate(() => {
      const keys = Object.keys(localStorage).filter(k => k.indexOf('m3c2') === 0 || k.indexOf('learning-connection') === 0);
      return { keys: keys.length, km: Object.keys(localStorage).filter(k => k.indexOf('km:') === 0).length };
    });
    check('E3.1 学习关联不写入新的个人记录键', e3.keys === 0, JSON.stringify(e3));

    check('E4.1 全程无未捕获页面异常', s1.errors.length === 0, s1.errors.join(';'));
  } finally {
    await s1.ctx.close();
    await browser.close();
    server.close();
  }

  console.log('\n' + (fail ? 'FAIL' : 'PASS') + ' learning-connections: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) console.log('失败项：\n- ' + failures.join('\n- '));
  process.exit(fail ? 1 : 0);
})().catch(err => {
  console.error('environment error:', err && err.stack || err);
  process.exit(2);
});
