#!/usr/bin/env node
'use strict';
/**
 * M3C-1：真实 Chromium DOM 搜索评测
 *
 * 对冻结的 58 条查询逐条输入，等待 5/5 数据源就绪，读取三种真实 DOM 口径：
 *   1) 默认状态“已渲染顺序”（含折叠、不含未渲染项，不代表视口首屏）；
 *   2) 默认状态“视口首屏可见顺序”（1280×900、滚动到顶部，仅统计与视口相交的结果）；
 *   3) 全部分组展开后的“已渲染顺序”。
 * 目标用 type + 稳定 id 识别（无 data 属性时回退到统一 targetUrl），
 * 最佳匹配区与原分组重复出现的结果只计一次。三种口径分开统计，不混用。
 *
 * 用法：
 *   node tests/browser/search-dom-eval.js --root <仓库根> [--out <json>] [--label before]
 * 退出码：0 正常；2 环境不可用；3 数据未就绪 / 评测无法进行。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const CONTRACT = 'M3C1-DOM-2';
const EVAL_FILE = path.resolve(__dirname, '..', '..',
  'docs/maintenance/m3b-search-discovery/search-eval-set.json');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function fail(code, message) {
  console.error('DOM 评测失败：' + message);
  process.exit(code);
}

async function main() {
  const root = path.resolve(arg('root', DEFAULT_ROOT));
  const out = arg('out', '');
  const label = arg('label', 'run');
  const evalFile = path.resolve(root, arg('eval-set',
    'docs/maintenance/m3b-search-discovery/search-eval-set.json'));
  const evalSet = JSON.parse(fs.readFileSync(evalFile, 'utf8'));
  if (!fs.existsSync(path.join(root, 'index.html'))) fail(2, '根目录不是可服务的站点：' + root);

  const { server } = createServer(root, PREFIX);
  await listen(server, 0);
  const base = 'http://127.0.0.1:' + server.address().port;
  const launchOpts = { headless: true, args: ['--no-sandbox'] };
  if (CHANNEL !== 'chromium') launchOpts.channel = CHANNEL;
  let browser;
  try {
    browser = await chromium.launch(launchOpts);
  } catch (e) {
    server.close();
    fail(2, '无法启动浏览器（' + CHANNEL + '）：' + String(e.message).split('\n')[0]);
  }

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1') || url.startsWith('data:')) return route.continue();
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  const page = await ctx.newPage();
  const cleanup = async () => {
    try { await ctx.close(); } catch (e) { /* ignore */ }
    try { await browser.close(); } catch (e) { /* ignore */ }
    server.close();
  };

  await page.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#searchInput', { state: 'visible', timeout: 30000 });
  await page.fill('#searchInput', '机器人');
  try {
    await page.waitForFunction(() => {
      const el = document.querySelector('.search-sources-summary');
      return el && /5\/5/.test(el.textContent || '');
    }, null, { timeout: 30000 });
  } catch (e) {
    await cleanup();
    fail(3, '5 个数据源未在 30s 内全部就绪');
  }
  await sleep(800);

  const ready = await page.evaluate(() => {
    const el = document.querySelector('.search-sources-summary');
    return typeof window.collectSearchResults === 'function' && !!el && /5\/5/.test(el.textContent || '');
  });
  if (!ready) {
    await cleanup();
    fail(3, 'collectSearchResults 不存在或数据源未就绪');
  }

  const rows = [];
  for (const item of evalSet.queries) {
    const q = item.query;
    await page.fill('#searchInput', '');
    await page.fill('#searchInput', q);
    try {
      await page.waitForFunction(query => {
        const rootEl = document.querySelector('[data-search-root]');
        return rootEl && rootEl.getAttribute('data-query') === encodeURIComponent(query);
      }, q, { timeout: 15000 });
      await page.waitForFunction(() => {
        const el = document.querySelector('.search-sources-summary');
        return el && /5\/5/.test(el.textContent || '');
      }, null, { timeout: 30000 });
    } catch (e) {
      await cleanup();
      fail(3, '查询 ' + item.id + ' 未能完成 DOM 渲染或数据源未就绪');
    }
    await sleep(450);

    const readState = () => page.evaluate(() => {
      const input = document.getElementById('searchInput');
      const q = input ? input.value : '';
      const bundle = window.collectSearchResults(q);
      const all = [];
      ['post', 'course', 'paper', 'material'].forEach(k => {
        ((bundle.groups || {})[k] || []).forEach(r => all.push(r));
      });
      (bundle.discovery || []).forEach(r => all.push(r));
      const byHref = Object.create(null);
      all.forEach(r => { if (r.targetUrl) byHref[r.targetUrl] = r.type + ':' + r.id; });
      const rootEl = document.querySelector('[data-search-root]');
      if (!rootEl) return {
        renderedKeys: [], viewportKeys: [], duplicates: 0, duplicatesViewport: 0,
        total: 0, discoveryCount: 0
      };
      const collect = filterFn => {
        const raw = [];
        Array.prototype.forEach.call(rootEl.querySelectorAll('[data-search-result]'), n => {
          if (!filterFn(n)) return;
          const type = n.getAttribute('data-result-type') || '';
          const id = n.getAttribute('data-result-id') || '';
          let key = (type && id) ? type + ':' + id : '';
          if (!key) {
            const href = n.getAttribute('data-href') ||
              (n.querySelector('a[href]') ? n.querySelector('a[href]').getAttribute('href') : '');
            if (href) {
              const pathOnly = href.startsWith('http')
                ? new URL(href).pathname + new URL(href).hash : href;
              key = byHref[href] || byHref[pathOnly] || '';
            }
          }
          if (key) raw.push(key);
        });
        const keys = [];
        raw.forEach(k => { if (keys.indexOf(k) === -1) keys.push(k); });
        return { keys: keys, duplicates: raw.length - keys.length };
      };
      const rendered = collect(n => n.getClientRects().length > 0);
      const viewport = collect(n => {
        const r = n.getBoundingClientRect();
        return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
      });
      return {
        renderedKeys: rendered.keys,
        viewportKeys: viewport.keys,
        duplicates: rendered.duplicates,
        duplicatesViewport: viewport.duplicates,
        total: all.length,
        discoveryCount: (bundle.discovery || []).length,
        viewportHeight: window.innerHeight,
        scrollY: window.scrollY
      };
    });

    // 视口口径必须固定在页面顶部测量，避免上一条查询的滚动位置影响“首屏”判断。
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(80);
    const def = await readState();
    await page.evaluate(() => {
      let guard = 0;
      while (guard++ < 20) {
        const btn = document.querySelector('[data-search-expand][aria-expanded="false"]');
        if (!btn) break;
        btn.click();
      }
    });
    await sleep(250);
    const expanded = await readState();

    const expect = item.expect || [];
    const rankIn = list => {
      if (!expect.length) return list.length === 0 ? 1 : 0;
      for (let i = 0; i < list.length; i++) if (expect.indexOf(list[i]) !== -1) return i + 1;
      return 0;
    };
    const defaultRank = rankIn(def.renderedKeys);
    const viewportRank = rankIn(def.viewportKeys);
    const expandedRank = rankIn(expanded.renderedKeys);
    const noResult = expect.length === 0;

    rows.push({
      id: item.id,
      category: item.category,
      query: q,
      expect,
      defaultRank,
      viewportRank,
      expandedRank,
      defaultPresent: expect.length ? defaultRank > 0 : def.renderedKeys.length === 0,
      viewportPresent: expect.length ? viewportRank > 0 : def.viewportKeys.length === 0,
      expandedPresent: expect.length ? expandedRank > 0 : expanded.renderedKeys.length === 0,
      defaultTop1: defaultRank === 1,
      defaultTop3: defaultRank >= 1 && defaultRank <= 3,
      defaultTop5: defaultRank >= 1 && defaultRank <= 5,
      viewportTop1: viewportRank === 1,
      viewportTop3: viewportRank >= 1 && viewportRank <= 3,
      viewportTop5: viewportRank >= 1 && viewportRank <= 5,
      expandedTop1: expandedRank === 1,
      expandedTop3: expandedRank >= 1 && expandedRank <= 3,
      expandedTop5: expandedRank >= 1 && expandedRank <= 5,
      defaultKeys: def.renderedKeys,
      viewportKeys: def.viewportKeys,
      expandedKeys: expanded.renderedKeys,
      duplicatesDefault: def.duplicates,
      duplicatesViewport: def.duplicatesViewport,
      duplicatesExpanded: expanded.duplicates,
      totalCandidates: def.total,
      discoveryCount: def.discoveryCount,
      viewportHeight: def.viewportHeight,
      emptyOk: noResult ? def.renderedKeys.length === 0 : null
    });
  }

  const summarize = (list, prefix) => {
    const n = list.length || 1;
    const at = k => list.filter(r => r[prefix + 'Top' + k]).length;
    return {
      count: list.length,
      top1: +(at(1) / n).toFixed(4),
      top3: +(at(3) / n).toFixed(4),
      top5: +(at(5) / n).toFixed(4)
    };
  };
  const targeted = rows.filter(r => r.expect.length);
  const noRows = rows.filter(r => !r.expect.length);
  const categories = {};
  Array.from(new Set(rows.map(r => r.category))).forEach(c => {
    const list = targeted.filter(r => r.category === c);
    categories[c] = {
      count: list.length,
      default: summarize(list, 'default'),
      viewport: summarize(list, 'viewport'),
      expanded: summarize(list, 'expanded'),
      viewportNotVisible: list.filter(r => r.viewportPresent === false).map(r => r.id)
    };
  });

  const report = {
    label,
    root,
    generatedAt: new Date().toISOString(),
    contract: CONTRACT,
    evalVersion: evalSet.version,
    viewport: '1280x900',
    metricDefinitions: {
      default: '默认状态已渲染 DOM 顺序（折叠组只渲染首段，不等于视口首屏）',
      viewport: '默认状态滚动到顶部后与 1280x900 视口相交的可见 DOM 顺序',
      expanded: '全部分组展开后的已渲染 DOM 顺序'
    },
    overall: {
      default: summarize(targeted, 'default'),
      viewport: summarize(targeted, 'viewport'),
      expanded: summarize(targeted, 'expanded'),
      viewportNotVisible: targeted.filter(r => r.viewportPresent === false).map(r => r.id)
    },
    byCategory: categories,
    noResult: {
      count: noRows.length,
      passed: noRows.filter(r => r.emptyOk).length,
      rows: noRows.map(r => ({
        id: r.id, query: r.query, emptyOk: r.emptyOk,
        defaultKeys: r.defaultKeys, viewportKeys: r.viewportKeys
      }))
    },
    duplicates: {
      default: rows.reduce((n, r) => n + r.duplicatesDefault, 0),
      viewport: rows.reduce((n, r) => n + r.duplicatesViewport, 0),
      expanded: rows.reduce((n, r) => n + r.duplicatesExpanded, 0)
    },
    rows
  };

  console.log('== M3C-1 真实 DOM 评测 [' + label + '] ==');
  console.log('站点根: ' + root);
  console.log('契约: ' + CONTRACT + '；视口 1280x900；查询 ' + rows.length + ' 条');
  const fmt = s => 'n=' + s.count + '  Top1=' + (s.top1 * 100).toFixed(1) +
    '%  Top3=' + (s.top3 * 100).toFixed(1) + '%  Top5=' + (s.top5 * 100).toFixed(1) + '%';
  console.log('默认已渲染（非视口）' + fmt(report.overall.default));
  console.log('默认视口首屏可见   ' + fmt(report.overall.viewport) +
    '  首屏未出现 ' + report.overall.viewportNotVisible.length + ' 条');
  console.log('全部展开（已渲染） ' + fmt(report.overall.expanded));
  console.log('无结果查询: ' + report.noResult.passed + '/' + report.noResult.count + ' 通过');
  console.log('重复计数: 默认已渲染 ' + report.duplicates.default +
    ' / 视口 ' + report.duplicates.viewport + ' / 展开 ' + report.duplicates.expanded);
  Object.keys(categories).forEach(c => {
    const e = categories[c];
    if (!e.count) return;
    console.log('  ' + c + '  默认 ' + fmt(e.default) + ' | 视口 ' + fmt(e.viewport) +
      ' | 展开 ' + fmt(e.expanded));
  });

  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(path.resolve(out), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log('已写入 ' + path.resolve(out));
  }
  await cleanup();
}

main().catch(err => {
  console.error(err && err.stack || err);
  process.exit(2);
});
