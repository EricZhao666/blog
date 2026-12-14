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
  const port = await listen(server);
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
    check('B5.1 零引用论文显示 0 篇而非虚构关联', b5.state === 'ready' && /站内引用 0 篇/.test(b5.text) && b5.hrefs.length === 0, b5.text.slice(0, 80));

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
    const d3 = await s1.page.evaluate(() => {
      const idx = {
        byTarget: { 'paper:x': ['post:x'] },
        _byKey: { 'post:x': { title: '<img src=x onerror="window.__xss=1">', href: '#/post/x' } }
      };
      return paperLearningHtml(idx, 'x');
    });
    check('D3.1 反向论文标题经过 HTML 转义', d3.indexOf('<img') === -1 && d3.indexOf('&lt;img') !== -1, d3.slice(0, 120));
    check('D3.2 XSS 未执行', await s1.page.evaluate(() => !window.__xss));

    // D4：loadContentLinksIndex 失败时正文/论文卡片不被阻塞（全新会话，避免已缓存索引）
    state.faults['/data/content-links.json'] = 500;
    const s4 = await newSession(browser, base, {});
    await openPost(s4.page, 'robot-inverse-kinematics-jacobian-singularity');
    const d4 = await s4.page.evaluate(() => {
      const s = document.querySelector('[data-learning-post]');
      return { body: !!document.querySelector('.article-detail-body'),
        state: s ? s.getAttribute('data-learning-state') : null,
        groups: s ? Array.from(s.querySelectorAll('[data-learning-group]')).map(g => g.getAttribute('data-learning-group')) : [] };
    });
    check('D4.1 索引 500 时正文正常且学习区局部降级不报错', d4.body && d4.state === 'ready' &&
      d4.groups.indexOf('papers') !== -1, JSON.stringify(d4));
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
        theory: Array.from(s.querySelectorAll('[data-learning-group="theory"] a')).length,
        routes: Array.from(s.querySelectorAll('[data-learning-group="routes"] a')).length };
    });
    check('D5.2 旧索引无 labs 时实验室不伪造文章关联', d5lab.theory === 0 && d5lab.routes === 0 && d5lab.state === 'empty', JSON.stringify(d5lab));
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
    check('D7.1 CACHE_VERSION 递增到本轮版本', /const CACHE_VERSION = '2026-12-14-2'/.test(swText));
    check('D7.2 SW 仍预缓存 content-links.json', swText.indexOf("'./data/content-links.json'") !== -1);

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
