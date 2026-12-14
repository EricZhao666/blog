#!/usr/bin/env node
'use strict';
/**
 * M3C-1：最佳匹配与跨类型内容发现专项
 *
 * 覆盖：
 *   M 模型层——七类候选、置信度边界、未就绪降级
 *   D DOM 层——最佳匹配提升、原分组去重/数量守恒、单组唯一、展开折叠、筛选/排序恢复
 *   I 交互层——键盘焦点顺序、稳定深链接、返回恢复、快速查询竞态
 *   V 视觉/兼容——移动端、深色主题、XSS
 *   S 数据层——异步加载、数据源失败降级、真实 SW 缓存版本与离线搜索
 *
 * 用法：node tests/browser/search-best-match.spec.js
 * 退出码：0 全部通过；1 有失败；2 环境不可用。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const CACHE_VERSION = (/CACHE_VERSION = '([^']+)'/.exec(
  fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8')) || [])[1] || '';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function session(browser, base, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: o.viewport || { width: 1280, height: 900 },
    serviceWorkers: o.sw ? 'allow' : 'block',
    colorScheme: o.colorScheme || 'light'
  });
  await ctx.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1') || url.startsWith('data:') || url.startsWith('blob:')) {
      return route.continue();
    }
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });
  return { ctx, page, errors };
}

async function waitSources(page, timeout) {
  await page.waitForFunction(() => {
    const el = document.querySelector('.search-sources-summary');
    return el && /5\/5/.test(el.textContent || '') &&
      typeof window.collectSearchResults === 'function';
  }, null, { timeout: timeout || 30000 });
  await sleep(300);
}

async function search(page, text, waitMs) {
  await page.fill('#searchInput', text);
  await sleep(waitMs == null ? 900 : waitMs);
}

async function warm(page) {
  await search(page, '机器人', 900);
  await waitSources(page);
}

function bestInfo(page, query) {
  return page.evaluate(q => {
    const section = document.querySelector('[data-best-match="1"]');
    const result = section && section.querySelector('[data-result-type]');
    const bundle = window.collectSearchResults(q);
    const all = [];
    Object.keys(bundle.groups).forEach(t => bundle.groups[t].forEach(r => all.push(r)));
    (bundle.discovery || []).forEach(r => all.push(r));
    const keyOf = r => r.type + ':' + r.id;
    const allKeys = all.map(keyOf);
    const domKeys = Array.prototype.map.call(
      document.querySelectorAll('[data-result-type]'),
      n => n.getAttribute('data-result-type') + ':' + n.getAttribute('data-result-id')
    );
    return {
      count: document.querySelectorAll('[data-best-match="1"]').length,
      key: result ? result.getAttribute('data-result-type') + ':' + result.getAttribute('data-result-id') : '',
      type: result ? result.getAttribute('data-result-type') : '',
      title: result ? (result.querySelector('.article-card-title, .search-item-title, .search-best-match-entry-title') || {}).textContent || '' : '',
      href: result ? (result.getAttribute('data-href') || result.getAttribute('href') || '') : '',
      reason: (document.querySelector('[data-best-match-reason]') || {}).getAttribute
        ? (document.querySelector('[data-best-match-reason]') || {}).getAttribute('data-best-match-reason') : '',
      total: bundle.total,
      allKeys,
      domKeys,
      groupKeys: allKeys.filter(k => k !== (result ? result.getAttribute('data-result-type') + ':' + result.getAttribute('data-result-id') : '')),
      bestInGroups: !!(result && Array.prototype.some.call(
        document.querySelectorAll('[data-result-type]'),
        n => n !== result && n.getAttribute('data-result-type') + ':' + n.getAttribute('data-result-id') ===
          result.getAttribute('data-result-type') + ':' + result.getAttribute('data-result-id')
      )),
      sectionTitles: Array.prototype.map.call(document.querySelectorAll('.search-section-title'), n => n.textContent),
      countText: (document.querySelector('.search-results-count') || {}).textContent || ''
    };
  }, query);
}

async function main() {
  const { server, state } = createServer(ROOT, PREFIX);
  await listen(server, 0);
  const base = 'http://127.0.0.1:' + server.address().port;

  const launchOpts = { headless: true, args: ['--no-sandbox'] };
  if (CHANNEL !== 'chromium') launchOpts.channel = CHANNEL;
  let browser;
  try {
    browser = await chromium.launch(launchOpts);
  } catch (e) {
    console.error('无法启动浏览器（' + CHANNEL + '）：' + String(e.message).split('\n')[0]);
    server.close();
    process.exit(2);
  }
  console.log('浏览器: ' + CHANNEL + ' ' + browser.version());

  try {
    // ---------------------------------------------------------- M1–M4 模型层
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      const logic = await p.evaluate(() => {
        const mk = (type, id, score, fields, extra) => Object.assign({
          type: type,
          id: id,
          title: type + ':' + id,
          score: score,
          matchedFields: fields || ['title'],
          relatedFields: [],
          aliasFields: [],
          targetUrl: '#/check/' + type + '/' + id
        }, extra || {});
        const bundle = r => ({
          groups: {
            post: r.type === 'post' ? [r] : [],
            course: r.type === 'course' ? [r] : [],
            paper: r.type === 'paper' ? [r] : [],
            material: r.type === 'material' ? [r] : []
          },
          discovery: ['series', 'route', 'lab'].indexOf(r.type) !== -1 ? [r] : [],
          total: ['series', 'route', 'lab'].indexOf(r.type) === -1 ? 1 : 0,
          incomplete: false,
          discoveryState: 'ready'
        });
        const types = ['post', 'course', 'paper', 'material', 'series', 'route', 'lab'];
        const kinds = {};
        types.forEach(t => {
          const st = window.selectSearchBestMatch(bundle(mk(t, 'only-' + t, 6000)));
          kinds[t] = st.state === 'ready' ? st.result.type : st.state;
        });

        const low = window.selectSearchBestMatch(bundle(mk('post', 'low', 1400, ['tags'])));
        const relatedOnly = window.selectSearchBestMatch(bundle(mk('post', 'related', 1300, ['title'], {
          relatedFields: ['title']
        })));
        const high = window.selectSearchBestMatch(bundle(mk('post', 'high', 4000, ['title'])));
        const incomplete = window.selectSearchBestMatch(Object.assign(bundle(mk('post', 'high', 6000)), {
          incomplete: true, hasError: true
        }));
        const loading = window.selectSearchBestMatch(Object.assign(bundle(mk('post', 'high', 6000)), {
          discoveryState: 'loading'
        }));
        return { kinds, low: low.state, relatedOnly: relatedOnly.state, high: high.state,
          incomplete: incomplete.state, incompleteMsg: incomplete.message || '',
          loading: loading.state, loadingMsg: loading.message || '' };
      });
      check('M1 七类候选都能成为最佳匹配', Object.keys(logic.kinds).every(t => logic.kinds[t] === t),
        JSON.stringify(logic.kinds));
      check('M2 低置信度相关召回不包装成最佳匹配',
        logic.low === 'none' && logic.relatedOnly === 'none' && logic.high === 'ready',
        'low=' + logic.low + ' related=' + logic.relatedOnly + ' high=' + logic.high);
      check('M3 数据源未就绪时明确降级，不拿局部最优冒充全局最优',
        logic.incomplete === 'degraded' && /加载失败/.test(logic.incompleteMsg) &&
        logic.loading === 'degraded' && /尚未就绪/.test(logic.loadingMsg),
        logic.incomplete + ' / ' + logic.loading);
      check('M4 模型层无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- D1–D5 精确标题与去重
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      const q = '机器人运动规划与控制技术全景';
      await search(p, q, 1000);
      const b = await bestInfo(p, q);
      check('D1 精确标题查询出现唯一最佳匹配', b.count === 1 && b.key === 'post:robot-motion-planning-control-panorama',
        'count=' + b.count + ' key=' + b.key);
      check('D2 最佳匹配使用原有稳定 ID 与深链接',
        b.href === '#/post/robot-motion-planning-control-panorama' && b.type === 'post', b.href);
      check('D3 高置信度匹配展示可解释原因', b.reason === '标题完全匹配', b.reason);
      check('D4 被提升结果不在原分组重复展示，DOM 无重复 type+id',
        !b.bestInGroups && new Set(b.domKeys).size === b.domKeys.length,
        'dup=' + (b.domKeys.length - new Set(b.domKeys).size) + ' inGroups=' + b.bestInGroups);
      check('D5 总数统计不变，原分组数量按剩余结果计算',
        new RegExp('找到 ' + b.total + ' 条').test(b.countText) &&
        /文章 \(显示 6 \/ 共 13\)/.test(b.sectionTitles.join(' ')),
        b.countText + ' | ' + b.sectionTitles.join(' '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- D6–D8 展开与折叠
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      await search(p, '机器人运动规划与控制技术全景', 1000);
      const collapsed = await p.evaluate(() => ({
        cards: document.querySelectorAll('.article-list .article-card').length,
        button: (document.querySelector('[data-search-expand="post"]') || {}).textContent || '',
        expanded: (document.querySelector('[data-search-expand="post"]') || {}).getAttribute
          ? document.querySelector('[data-search-expand="post"]').getAttribute('aria-expanded') : ''
      }));
      check('D6 默认分组保留 6 条上限，展开数量按剩余 13 条计算',
        collapsed.cards === 6 && /展开更多 \(7\)/.test(collapsed.button) && collapsed.expanded === 'false',
        JSON.stringify(collapsed));
      await p.click('[data-search-expand="post"]');
      await sleep(250);
      const expanded = await p.evaluate(() => ({
        cards: document.querySelectorAll('.article-list .article-card').length,
        button: (document.querySelector('[data-search-expand="post"]') || {}).textContent || '',
        expanded: (document.querySelector('[data-search-expand="post"]') || {}).getAttribute
          ? document.querySelector('[data-search-expand="post"]').getAttribute('aria-expanded') : ''
      }));
      check('D7 展开后展示全部剩余结果且按钮语义同步',
        expanded.cards === 13 && /收起/.test(expanded.button) && expanded.expanded === 'true',
        JSON.stringify(expanded));
      await p.click('[data-search-expand="post"]');
      await sleep(250);
      check('D8 再次收起恢复 6 条且不改变最佳匹配',
        (await p.locator('.article-list .article-card').count()) === 6 &&
        (await p.locator('[data-best-match="1"]').count()) === 1);
      await s.ctx.close();
    }

    // ---------------------------------------------------------- D9–D12 分类 / 排序恢复
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      const q = '机器人运动规划与控制技术全景';
      await search(p, q, 1000);
      const bestKey = 'post:robot-motion-planning-control-panorama';
      await p.click('[data-search-filter="post"]');
      await sleep(300);
      const filtered = await p.evaluate(k => ({
        best: document.querySelectorAll('[data-best-match="1"]').length,
        hasKey: Array.prototype.some.call(document.querySelectorAll('[data-result-type]'),
          n => n.getAttribute('data-result-type') + ':' + n.getAttribute('data-result-id') === k),
        sections: document.querySelectorAll('.search-section-title').length
      }), bestKey);
      check('D9 切到文章分类隐藏最佳匹配，原结果回到文章分组',
        filtered.best === 0 && filtered.hasKey && filtered.sections === 1, JSON.stringify(filtered));
      await p.click('[data-search-filter="all"]');
      await sleep(300);
      check('D10 切回全部恢复最佳匹配且不丢结果', (await p.locator('[data-best-match="1"]').count()) === 1 &&
        (await p.locator('[data-result-type="post"][data-result-id="robot-motion-planning-control-panorama"]').count()) === 1);
      await p.selectOption('[data-search-sort="1"]', 'title');
      await sleep(300);
      const sorted = await p.evaluate(k => ({
        best: document.querySelectorAll('[data-best-match="1"]').length,
        section: (document.querySelector('.search-section-title') || {}).textContent || ''
      }), bestKey);
      if (await p.locator('[data-search-expand="post"]').count()) {
        await p.click('[data-search-expand="post"]');
        await sleep(250);
      }
      const sortedExpanded = await p.evaluate(k => ({
        hasKey: Array.prototype.some.call(document.querySelectorAll('[data-result-type]'),
          n => n.getAttribute('data-result-type') + ':' + n.getAttribute('data-result-id') === k)
      }), bestKey);
      check('D11 标题排序隐藏最佳匹配，原结果仍保留在完整分组中',
        sorted.best === 0 && /共 14/.test(sorted.section) && sortedExpanded.hasKey,
        JSON.stringify({ sorted, sortedExpanded }));
      if (await p.locator('[data-search-expand="post"]').count()) {
        await p.click('[data-search-expand="post"]');
        await sleep(150);
      }
      await p.selectOption('[data-search-sort="1"]', 'date');
      await sleep(300);
      const dateSort = await p.evaluate(() => ({
        best: document.querySelectorAll('[data-best-match="1"]').length,
        hint: (document.querySelector('#app') || {}).textContent || ''
      }));
      await p.selectOption('[data-search-sort="1"]', 'relevance');
      await sleep(300);
      check('D12 日期排序隐藏最佳匹配，回到相关性排序后重新出现',
        dateSort.best === 0 && /只对有可靠发布日期的文章生效/.test(dateSort.hint) &&
        (await p.locator('[data-best-match="1"]').count()) === 1,
        'dateBest=' + dateSort.best);
      await s.ctx.close();
    }

    // ---------------------------------------------------------- D13–D14 单组唯一与空分组
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      const q = '从感知输入到规划、执行和监控的机器人软件综合工程案例';
      await search(p, q, 1000);
      const b = await bestInfo(p, q);
      check('D13 单组唯一结果也能被提升，且不留下空白分组',
        b.count === 1 && b.key === 'post:robot-software-engineering-case' &&
        b.sectionTitles.length === 0 && /找到 1 条/.test(b.countText),
        'count=' + b.count + ' sections=' + JSON.stringify(b.sectionTitles) + ' text=' + b.countText);
      check('D14 单组唯一提升后原分组不重复显示同一结果',
        !b.bestInGroups && new Set(b.domKeys).size === b.domKeys.length && b.domKeys.length === 1,
        JSON.stringify(b.domKeys));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- D15–D18 类型与原因
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      await search(p, 'MPC', 1000);
      const paper = await bestInfo(p, 'MPC');
      check('D15 论文可通过等价术语标题成为最佳匹配',
        paper.count === 1 && paper.type === 'paper' && /等价术语/.test(paper.reason),
        paper.type + ' / ' + paper.reason);
      check('D16 论文最佳匹配不在论文分组重复出现', !paper.bestInGroups, 'inGroups=' + paper.bestInGroups);

      await search(p, '机器人运动规划与控制系列', 1000);
      const series = await p.evaluate(() => {
        const best = document.querySelector('[data-best-match="1"] [data-result-type]');
        const note = document.querySelector('.search-discovery-promoted[data-search-promoted="1"]');
        const key = best ? best.getAttribute('data-result-type') + ':' + best.getAttribute('data-result-id') : '';
        const root = document.querySelector('[data-search-root]');
        const sameResult = Array.prototype.filter.call(root.querySelectorAll('[data-result-type], [data-search-promoted="1"]'),
          n => (n.getAttribute('data-result-type') &&
            n.getAttribute('data-result-type') + ':' + n.getAttribute('data-result-id') === key) ||
            (n.getAttribute('data-search-promoted') === '1' && n.getAttribute('data-search-kind') === 'series'));
        const clickable = sameResult.filter(n =>
          (n.tagName === 'A' && n.hasAttribute('href')) || n.hasAttribute('data-href'));
        return {
          best: document.querySelectorAll('[data-best-match="1"]').length,
          type: best ? best.getAttribute('data-result-type') : '',
          panel: document.querySelectorAll('.search-discovery').length,
          promoted: document.querySelectorAll('[data-search-promoted="1"]').length,
          clickable: clickable.length,
          noteTag: note ? note.tagName : '',
          noteHref: note ? note.getAttribute('href') : null,
          noteDataHref: note ? note.getAttribute('data-href') : null,
          noteTabindex: note ? note.getAttribute('tabindex') : null,
          noteAriaHidden: note ? note.getAttribute('aria-hidden') : null,
          noteResults: note ? note.hasAttribute('data-search-result') : true,
          noteInteractive: note ? note.querySelectorAll('a[href],[data-href],button,[tabindex]').length : -1,
          panelEntries: document.querySelectorAll('.search-discovery-item[href]').length
        };
      });
      check('D17 技术系列可成为最佳匹配，入口面板保留指路文本但不产生第二个可点击入口',
        series.best === 1 && series.type === 'series' && series.panel === 1 &&
        series.promoted === 1 && series.clickable === 1 &&
        series.noteTag === 'DIV' && series.noteHref === null && series.noteDataHref === null &&
        series.noteTabindex === null && series.noteAriaHidden === null &&
        series.noteResults === false && series.noteInteractive === 0, JSON.stringify(series));

      await search(p, '路线 A', 1000);
      const route = await p.evaluate(() => {
        const first = document.querySelector('.search-discovery-list > *');
        const best = document.querySelector('[data-best-match="1"] [data-result-type]');
        return {
          bestType: best && best.getAttribute('data-result-type'),
          bestHref: best && best.getAttribute('data-href'),
          firstClass: first && first.className,
          firstKind: first && first.getAttribute('data-search-kind'),
          firstHref: first && first.getAttribute('href'),
          firstText: first ? first.textContent : ''
        };
      });
      check('D18 学习路线最佳匹配不改变原技术入口首项方向，首项为不可点击指路文本',
        route.bestType === 'route' && route.bestHref === '#/tech/route/fundamentals' &&
        /search-discovery-promoted/.test(route.firstClass) && route.firstKind === 'route' &&
        route.firstHref === null && /机器人基础与运动控制路线/.test(route.firstText), JSON.stringify(route));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- D19–D22 匹配原因绑定最终等级与来源
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      const reasons = await p.evaluate(() => {
        const q = window.searchQueryOf('MPC');
        const mk = (title, code) => {
          const obj = { title: title, code: code };
          return window.buildSearchResult('series', {
            id: 'synthetic-reason', title: title, targetUrl: '#/tech/series/motion', order: 0,
            fields: [
              { obj: obj, field: 'title', level: 'title', label: 'title' },
              { obj: obj, field: 'code', level: 'title', label: 'code' }
            ],
            snippet: null
          }, q);
        };
        const cases = {
          exact: mk('MPC', '模型预测控制'),
          prefix: mk('MPC 控制入门', '模型预测控制'),
          alias: mk('模型预测控制入门', 'robot-series')
        };
        const out = {};
        Object.keys(cases).forEach(k => {
          const r = cases[k];
          out[k] = r ? {
            score: r.score,
            rank: Math.floor(r.score / 1000),
            band: Math.floor((r.score % 1000) / 100),
            reason: window.searchBestMatchReason(r),
            alias: r.aliasFields.slice(),
            fields: r.matchedFields.slice()
          } : null;
        });
        return out;
      });
      check('D19 字面完全匹配不被其他标题字段的别名改写',
        reasons.exact && reasons.exact.rank === 6 && reasons.exact.reason === '标题完全匹配' &&
        reasons.exact.alias.indexOf('code') !== -1, JSON.stringify(reasons.exact));
      check('D20 字面前缀匹配不被其他标题字段的别名改写',
        reasons.prefix && reasons.prefix.rank === 5 && reasons.prefix.band === 5 &&
        reasons.prefix.reason === '标题前缀匹配' && reasons.prefix.alias.indexOf('code') !== -1,
        JSON.stringify(reasons.prefix));
      check('D21 真正别名前缀仍解释为等价术语命中',
        reasons.alias && reasons.alias.rank === 5 && reasons.alias.band === 3 &&
        reasons.alias.reason === '等价术语命中标题', JSON.stringify(reasons.alias));

      await search(p, 'MPC', 1000);
      const real = await p.evaluate(() => {
        const section = document.querySelector('[data-best-match="1"]');
        const result = section && section.querySelector('[data-result-type]');
        const reasonEl = document.querySelector('[data-best-match-reason]');
        return {
          key: result ? result.getAttribute('data-result-type') + ':' + result.getAttribute('data-result-id') : '',
          reason: reasonEl ? reasonEl.getAttribute('data-best-match-reason') : ''
        };
      });
      check('D22 真实论文最佳匹配仍按最终等级解释为等价术语',
        /^paper:/.test(real.key) && /等价术语/.test(real.reason), JSON.stringify(real));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- D23–D27 技术入口真实去重（DOM + 键盘）
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      const q = '路线';
      await search(p, q, 1000);
      const dedupe = await p.evaluate(query => {
        const root = document.querySelector('[data-search-root]');
        const bundle = window.collectSearchResults(query);
        const totalDiscovery = (bundle.discovery || []).length;
        const best = root.querySelector('[data-best-match="1"] [data-result-type]');
        const bestKey = best ? best.getAttribute('data-result-type') + ':' + best.getAttribute('data-result-id') : '';
        const note = root.querySelector('.search-discovery-promoted[data-search-promoted="1"]');
        const panelEntries = root.querySelectorAll('.search-discovery-item[href]').length;
        const countText = (root.querySelector('.search-discovery-count') || {}).textContent || '';
        const noteKind = note ? note.getAttribute('data-search-kind') : '';
        const sameClickable = Array.prototype.filter.call(
          root.querySelectorAll('[data-result-type], [data-search-promoted="1"]'),
          n => ((n.getAttribute('data-result-type') &&
            n.getAttribute('data-result-type') + ':' + n.getAttribute('data-result-id') === bestKey) ||
            (n.getAttribute('data-search-promoted') === '1' && noteKind &&
              n.getAttribute('data-search-kind') === noteKind)) &&
            ((n.tagName === 'A' && n.hasAttribute('href')) || n.hasAttribute('data-href'))
        );
        return {
          totalDiscovery,
          bestKey,
          bestHref: best && best.getAttribute('data-href'),
          sameClickable: sameClickable.length,
          panelEntries,
          countText,
          note: note ? {
            tag: note.tagName,
            href: note.getAttribute('href'),
            dataHref: note.getAttribute('data-href'),
            tabindex: note.getAttribute('tabindex'),
            ariaHidden: note.getAttribute('aria-hidden'),
            results: note.hasAttribute('data-search-result'),
            interactive: note.querySelectorAll('a[href],[data-href],button,[tabindex]').length
          } : null
        };
      }, q);
      check('D23 被提升技术入口在搜索区内只有一个可点击入口',
        dedupe.sameClickable === 1 && /^route:/.test(dedupe.bestKey),
        JSON.stringify({ key: dedupe.bestKey, clickable: dedupe.sameClickable, href: dedupe.bestHref }));
      check('D24 指路文本不是链接、不可聚焦，也不靠 aria-hidden/tabindex 掩盖交互',
        dedupe.note && dedupe.note.tag === 'DIV' && dedupe.note.href === null &&
        dedupe.note.dataHref === null && dedupe.note.tabindex === null &&
        dedupe.note.ariaHidden === null && dedupe.note.results === false &&
        dedupe.note.interactive === 0, JSON.stringify(dedupe.note));
      check('D25 技术入口数量守恒且面板仍保留上限',
        dedupe.panelEntries + (dedupe.note ? 1 : 0) === dedupe.totalDiscovery &&
        dedupe.panelEntries + (dedupe.note ? 1 : 0) <= 4 &&
        new RegExp(dedupe.totalDiscovery + ' 个匹配').test(dedupe.countText),
        JSON.stringify({ panel: dedupe.panelEntries, total: dedupe.totalDiscovery, text: dedupe.countText }));

      await p.focus('#searchInput');
      await p.keyboard.press('ArrowDown');
      const k1 = await p.evaluate(() => {
        const a = document.querySelector('.search-result-active');
        const note = document.querySelector('.search-discovery-promoted');
        return {
          key: a ? a.getAttribute('data-result-type') + ':' + a.getAttribute('data-result-id') : '',
          href: a ? a.getAttribute('data-href') : '',
          n: document.querySelectorAll('.search-result-active').length,
          noteActive: note ? note.classList.contains('search-result-active') : false,
          noteResults: note ? note.hasAttribute('data-search-result') : true
        };
      });
      check('D26 ↓ 从输入框首先选中被提升入口本身，指路文本不参与键盘序列',
        k1.key === dedupe.bestKey && k1.n === 1 && k1.href === dedupe.bestHref &&
        k1.noteActive === false && k1.noteResults === false, JSON.stringify(k1));
      await p.keyboard.press('ArrowDown');
      const k2 = await p.evaluate(first => {
        const a = document.querySelector('.search-result-active');
        return {
          key: a ? a.getAttribute('data-result-type') + ':' + a.getAttribute('data-result-id') : '',
          href: a ? a.getAttribute('data-href') : '',
          n: document.querySelectorAll('.search-result-active').length,
          sameAsFirst: a ? a.getAttribute('data-result-type') + ':' + a.getAttribute('data-result-id') === first : true
        };
      }, dedupe.bestKey);
      check('D27 第二次 ↓ 跳过指路文本，进入下一个真实结果',
        k2.key && k2.key !== dedupe.bestKey && k2.href && k2.n === 1 && k2.sameAsFirst === false,
        JSON.stringify(k2));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- I1–I4 键盘 / 点击 / 返回
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      const q = '机器人运动规划与控制技术全景';
      await search(p, q, 1000);
      await p.focus('#searchInput');
      await p.keyboard.press('ArrowDown');
      const first = await p.evaluate(() => {
        const a = document.querySelector('.search-result-active');
        const input = document.getElementById('searchInput');
        return {
          key: a && a.getAttribute('data-result-type') + ':' + a.getAttribute('data-result-id'),
          href: a && a.getAttribute('data-href'),
          aria: input.getAttribute('aria-activedescendant'),
          id: a && a.id,
          n: document.querySelectorAll('.search-result-active').length
        };
      });
      check('I1 ↓ 首先选中最佳匹配，焦点顺序唯一且同步 aria',
        first.key === 'post:robot-motion-planning-control-panorama' && first.n === 1 &&
        first.aria === first.id, JSON.stringify(first));
      await p.keyboard.press('ArrowDown');
      const second = await p.evaluate(() => {
        const a = document.querySelector('.search-result-active');
        return {
          key: a && a.getAttribute('data-result-type') + ':' + a.getAttribute('data-result-id'),
          href: a && a.getAttribute('data-href')
        };
      });
      check('I2 第二次 ↓ 移到下一个结果，不与最佳匹配重复',
        second.key && second.key !== first.key && second.href, JSON.stringify(second));
      await p.keyboard.press('Enter');
      await sleep(700);
      check('I3 Enter 打开当前选中结果的真实深链接',
        (await p.evaluate(() => location.hash)) === second.href, second.href);
      await p.goBack();
      await sleep(800);
      const restored = await p.evaluate(qq => ({
        value: (document.getElementById('searchInput') || {}).value || '',
        best: document.querySelectorAll('[data-best-match="1"]').length,
        hash: location.hash
      }), q);
      check('I4 返回搜索结果后查询与最佳匹配状态恢复',
        restored.value === q && restored.best === 1, JSON.stringify(restored));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- I5–I7 快速查询与异步竞态
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      await p.fill('#searchInput', '机器人运动规划与控制技术全景');
      await p.fill('#searchInput', '从感知输入到规划、执行和监控的机器人软件综合工程案例');
      await sleep(1400);
      const race = await bestInfo(p, '从感知输入到规划、执行和监控的机器人软件综合工程案例');
      check('I5 快速连续输入后最佳匹配只对应最终查询',
        race.count === 1 && race.key === 'post:robot-software-engineering-case' &&
        race.title.indexOf('从感知输入') !== -1,
        'key=' + race.key + ' title=' + race.title.slice(0, 30));
      check('I6 快速切换后无重复结果或残留最佳匹配',
        new Set(race.domKeys).size === race.domKeys.length && race.count === 1,
        'n=' + race.domKeys.length + ' unique=' + new Set(race.domKeys).size);
      await s.ctx.close();
    }

    // ---------------------------------------------------------- S1–S3 异步加载 / 数据源失败
    {
      state.delays['/js/papers.js'] = 1200;
      const s = await session(browser, base);
      const p = s.page;
      await p.fill('#searchInput', 'MPC');
      await sleep(250);
      const loading = await p.evaluate(() => ({
        degraded: (document.querySelector('[data-best-match-degraded="1"]') || {}).textContent || '',
        best: document.querySelectorAll('[data-best-match="1"]').length
      }));
      check('S1 数据源加载中不展示局部最优，并给出明确降级提示',
        loading.best === 0 && /正在加载|尚未就绪/.test(loading.degraded), loading.degraded.slice(0, 50));
      await waitSources(p, 30000);
      await sleep(600);
      check('S2 数据源就绪后最佳匹配补全', (await p.locator('[data-best-match="1"]').count()) === 1);
      delete state.delays['/js/papers.js'];
      await s.ctx.close();
    }

    {
      state.faults['/js/papers.js'] = 500;
      const s = await session(browser, base);
      const p = s.page;
      await search(p, 'MPC', 1200);
      const failed = await p.evaluate(() => ({
        best: document.querySelectorAll('[data-best-match="1"]').length,
        degraded: (document.querySelector('[data-best-match-degraded="1"]') || {}).textContent || '',
        posts: document.querySelectorAll('.article-card[data-search-result]').length,
        sources: (document.querySelector('.search-sources-summary') || {}).textContent || ''
      }));
      check('S3 数据源失败时明确降级，不阻塞其余结果',
        failed.best === 0 && /加载失败/.test(failed.degraded) && failed.posts > 0,
        'posts=' + failed.posts + ' msg=' + failed.degraded.slice(0, 50));
      delete state.faults['/js/papers.js'];
      await s.ctx.close();
    }

    // ---------------------------------------------------------- V1–V3 移动 / 深色 / XSS
    {
      const s = await session(browser, base, { viewport: { width: 390, height: 844 } });
      const p = s.page;
      await warm(p);
      await search(p, 'MPC', 1000);
      const mobile = await p.evaluate(() => {
        const el = document.querySelector('[data-best-match="1"]');
        const r = el && el.getBoundingClientRect();
        return {
          best: !!el,
          width: r && r.width,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          headWrap: getComputedStyle(document.querySelector('.search-best-match-head')).flexWrap
        };
      });
      check('V1 390px 移动端最佳匹配可见且不横向溢出',
        mobile.best && mobile.width <= 390 && mobile.overflow <= 1 && mobile.headWrap === 'wrap',
        JSON.stringify(mobile));
      await s.ctx.close();
    }

    {
      const light = await session(browser, base);
      await warm(light.page);
      await search(light.page, 'MPC', 1000);
      const lightBg = await light.page.evaluate(() => getComputedStyle(document.querySelector('[data-best-match="1"]')).backgroundColor);
      await light.ctx.close();

      const dark = await session(browser, base, { colorScheme: 'dark' });
      await warm(dark.page);
      await search(dark.page, 'MPC', 1000);
      const darkInfo = await dark.page.evaluate(() => {
        const el = document.querySelector('[data-best-match="1"]');
        return el ? { bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color } : null;
      });
      check('V2 深色主题沿用现有变量且最佳匹配可见',
        !!darkInfo && darkInfo.bg !== lightBg && darkInfo.bg !== 'rgb(255, 255, 255)',
        'light=' + lightBg + ' dark=' + JSON.stringify(darkInfo));
      await dark.ctx.close();
    }

    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      await search(p, '<img src=x onerror=window.__xss=1>', 900);
      const evil = await p.evaluate(() => ({
        nodes: document.querySelectorAll('#app img, #app script, #app [onerror]').length,
        xss: !!window.__xss,
        html: document.getElementById('app').innerHTML
      }));
      check('V3 最佳匹配路径不执行恶意查询，文本保持转义',
        evil.nodes === 0 && evil.xss === false && evil.html.indexOf('&lt;img') !== -1,
        'nodes=' + evil.nodes + ' xss=' + evil.xss);
      check('V4 XSS 路径无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- W1–W3 技术入口上限 / SW / 离线
    {
      const s = await session(browser, base);
      const p = s.page;
      await warm(p);
      await search(p, '机器人', 1000);
      const panel = await p.evaluate(() => ({
        items: document.querySelectorAll('.search-discovery-item').length,
        promoted: document.querySelectorAll('.search-discovery-promoted[data-search-promoted="1"]').length,
        all: document.querySelectorAll('.search-discovery-all').length
      }));
      check('W1 技术入口面板仍保持 4 条上限（含被提升指路文本）与浏览全部入口',
        panel.items >= 1 && panel.items <= 4 && panel.items + panel.promoted <= 4 && panel.all === 1,
        JSON.stringify(panel));
      await s.ctx.close();
    }

    {
      const s = await session(browser, base, { sw: true });
      const p = s.page;
      await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
      await warm(p);
      const cache = await p.evaluate(async version => {
        const names = await caches.keys();
        return {
          names,
          versionHit: names.some(n => n.indexOf(version) !== -1),
          app: !!(await caches.match('/blog/js/app.js')),
          css: !!(await caches.match('/blog/css/style.css'))
        };
      }, CACHE_VERSION);
      check('W2 SW 缓存版本已随 M3C-1 更新并预缓存首屏脚本/样式',
        cache.versionHit && cache.app && cache.css, JSON.stringify(cache));

      await search(p, 'MPC', 1000);
      const onlineBest = (await p.locator('[data-best-match="1"]').count()) === 1;
      await s.ctx.setOffline(true);
      await search(p, '机器人运动规划与控制技术全景', 1000);
      const offline = await p.evaluate(() => ({
        best: document.querySelectorAll('[data-best-match="1"]').length,
        title: (document.querySelector('[data-best-match="1"] .article-card-title') || {}).textContent || ''
      }));
      await s.ctx.setOffline(false);
      check('W3 真实离线状态下已加载搜索数据仍可展示最佳匹配',
        onlineBest && offline.best === 1 && offline.title.indexOf('机器人运动规划与控制技术全景') !== -1,
        JSON.stringify(offline));
      await s.ctx.close();
    }
  } catch (err) {
    console.error('测试执行异常：' + (err && err.stack || err));
    fail++;
    failures.push('测试执行异常');
  }

  await browser.close();
  server.close();

  console.log('\n共 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail +
    (fail ? '（' + failures.join('; ') + '）' : ''));
  process.exit(fail ? 1 : 0);
}

main();
