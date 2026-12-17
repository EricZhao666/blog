#!/usr/bin/env node
'use strict';
/**
 * M3B-R：跨类型搜索评测跑分器（可对任意工作树运行，用于整改前后对照）
 *
 * 读取冻结评测集 docs/maintenance/m3b-search-discovery/search-eval-set.json，
 * 在真实 Chromium 中逐条调用 window.collectSearchResults()，用**完整结果集**
 * 计算目标排名，输出三套口径：
 *
 *   1. internal：内部综合排名（discovery + 四类结果按 score 统一排序）
 *   2. ui：实际 UI 分组展示顺序（技术入口面板最多 4 条 → 文章 → 课程 → 论文 → 学习资料，组内按相关性）
 *   3. legacy：M3B 首版口径（只看综合排序前 8 项，8 名之外一律记 0），仅用于历史对照
 *
 * 主指标按 internal/ui 分别统计 Top-1 / Top-3 / Top-5，并单列：
 *   - 未召回（unrecalled）：完整结果里根本没有目标
 *   - 排名靠后（ranked-low）：召回了但排名在 Top-5 之外
 *   - 无结果查询（no-result）：期望为空，单独判定，不计入 Top-K 分母
 *
 * 数据源未就绪（<5/5）视为评测失败（退出码 3），绝不静默继续。
 *
 * 用法：
 *   node tests/browser/search-eval.js --root <仓库根> [--out <json>] [--label before] [--eval-set <评测集>]
 * 退出码：0 正常产出；2 环境不可用；3 数据未就绪 / 评测无法进行。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const EVAL_FILE = path.resolve(__dirname, '..', '..',
  'docs/maintenance/m3b-search-discovery/search-eval-set.json');
const TYPE_ORDER = { post: 0, series: 1, route: 2, lab: 3, course: 4, paper: 5, material: 6 };
const CONTRACT = 'M3BR-EVAL-1';
const LEGACY_WINDOW = 8;
const DISCOVERY_LIMIT = 4;

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function fail(code, message) {
  console.error('评测失败：' + message);
  process.exit(code);
}

async function main() {
  const root = path.resolve(arg('root', DEFAULT_ROOT));
  const out = arg('out', '');
  const label = arg('label', 'run');
  const evalFile = path.resolve(root, arg('eval-set',
    'docs/maintenance/m3b-search-discovery/search-eval-set.json'));
  const evalSet = JSON.parse(fs.readFileSync(evalFile, 'utf8'));
  const available = fs.existsSync(path.join(root, 'index.html'));
  if (!available) fail(2, '根目录不是可服务的站点：' + root);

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

  // 触发一次真实搜索并等待全部数据源就绪；超时即失败，不静默继续
  await page.fill('#searchInput', '机器人');
  try {
    await page.waitForFunction(() => {
      const el = document.querySelector('.search-sources-summary');
      return el && /5\/5/.test(el.textContent || '');
    }, null, { timeout: 30000 });
  } catch (e) {
    await cleanup();
    fail(3, '5 个数据源未在 30s 内全部就绪（页面未显示 5/5）');
  }
  await sleep(800);

  const ready = await page.evaluate(() => {
    if (typeof window.collectSearchResults !== 'function') return { ok: false, reason: 'collectSearchResults 不存在' };
    const el = document.querySelector('.search-sources-summary');
    if (!el || !/5\/5/.test(el.textContent || '')) return { ok: false, reason: '数据源未就绪' };
    return { ok: true };
  });
  if (!ready.ok) {
    await cleanup();
    fail(3, ready.reason);
  }

  const techReady = await page.evaluate(() => !!window.TechNavigation);
  const hasDiscovery = await page.evaluate(() => {
    try {
      const b = window.collectSearchResults('机器人');
      return Array.isArray(b.discovery);
    } catch (e) { return false; }
  });

  const rows = [];
  for (const item of evalSet.queries) {
    const res = await page.evaluate(({ q, order, legacyWindow, discoveryLimit }) => {
      const bundle = window.collectSearchResults(q);
      const all = [];
      const groups = bundle.groups || {};
      ['post', 'course', 'paper', 'material'].forEach(k => {
        (groups[k] || []).forEach(r => all.push(r));
      });
      (bundle.discovery || []).forEach(r => all.push(r));
      const cmp = (a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const ta = order[a.type], tb = order[b.type];
        if (ta !== tb) return (ta === undefined ? 9 : ta) - (tb === undefined ? 9 : tb);
        if ((a.order || 0) !== (b.order || 0)) return (a.order || 0) - (b.order || 0);
        return String(a.id).localeCompare(String(b.id));
      };
      all.sort(cmp);
      const ids = all.map(r => r.type + ':' + r.id);

      // UI 实际顺序：面板（最多 4 条）→ 文章 → 课程 → 论文 → 学习资料；组内沿用相关性排序
      const ui = [];
      (bundle.discovery || []).slice(0, discoveryLimit).forEach(r => ui.push(r));
      ['post', 'course', 'paper', 'material'].forEach(k => {
        (groups[k] || []).forEach(r => ui.push(r));
      });
      const uiIds = ui.map(r => r.type + ':' + r.id);

      return {
        total: all.length,
        ids: ids,
        uiIds: uiIds,
        legacyIds: ids.slice(0, legacyWindow),
        totalCore: bundle.total || 0,
        discoveryCount: (bundle.discovery || []).length,
        incomplete: !!bundle.incomplete,
        sources: bundle.sources || null,
        scores: all.slice(0, 5).map(r => ({ id: r.type + ':' + r.id, score: r.score, fields: r.matchedFields }))
      };
    }, { q: item.query, order: TYPE_ORDER, legacyWindow: LEGACY_WINDOW, discoveryLimit: DISCOVERY_LIMIT });

    if (res.incomplete) {
      await cleanup();
      fail(3, '查询 ' + item.id + ' 在数据未就绪时返回（incomplete=true）');
    }

    const expect = item.expect || [];
    const rankOf = list => {
      if (!expect.length) return list.length === 0 ? 1 : 0;
      for (let i = 0; i < list.length; i++) {
        if (expect.indexOf(list[i]) !== -1) return i + 1;
      }
      return 0;   // 0 = 完整结果里没有目标（未召回）
    };

    const internalRank = rankOf(res.ids);
    const uiRank = rankOf(res.uiIds);
    const legacyRank = rankOf(res.legacyIds);   // 旧口径：只看前 8 项，8 名之外为 0
    const isNoResult = expect.length === 0;

    let status;
    if (isNoResult) status = internalRank === 1 ? 'empty-ok' : 'empty-fail';
    else if (internalRank === 0) status = 'unrecalled';
    else if (internalRank === 1) status = 'top1';
    else if (internalRank <= 3) status = 'top3';
    else if (internalRank <= 5) status = 'top5';
    else status = 'ranked-low';

    rows.push({
      id: item.id,
      category: item.category,
      query: item.query,
      expect,
      status,
      internalRank,
      internalPresent: expect.length ? internalRank > 0 : res.total === 0,
      uiRank,
      uiPresent: expect.length ? uiRank > 0 : res.total === 0,
      legacyRank,
      hit1: internalRank === 1,
      hit3: internalRank >= 1 && internalRank <= 3,
      hit5: internalRank >= 1 && internalRank <= 5,
      uiHit1: uiRank === 1,
      uiHit3: uiRank >= 1 && uiRank <= 3,
      uiHit5: uiRank >= 1 && uiRank <= 5,
      legacyHit1: legacyRank === 1,
      legacyHit3: legacyRank >= 1 && legacyRank <= 3,
      legacyHit5: legacyRank >= 1 && legacyRank <= 5,
      total: res.total,
      discoveryCount: res.discoveryCount,
      top: res.ids.slice(0, 5),
      uiTop: res.uiIds.slice(0, 5),
      scores: res.scores
    });
  }

  const summarize = (list, prefix) => {
    const n = list.length || 1;
    const key = k => prefix === 'ui' ? 'uiHit' + k : prefix === 'legacy' ? 'legacyHit' + k : 'hit' + k;
    const at = k => list.filter(r => r[key(k)]).length;
    return {
      count: list.length,
      top1: +(at(1) / n).toFixed(4),
      top3: +(at(3) / n).toFixed(4),
      top5: +(at(5) / n).toFixed(4)
    };
  };

  const targeted = rows.filter(r => r.expect.length);
  const noResultRows = rows.filter(r => !r.expect.length);
  const categories = {};
  Array.from(new Set(rows.map(r => r.category))).forEach(c => {
    const list = targeted.filter(r => r.category === c);
    categories[c] = {
      count: list.length,
      internal: summarize(list, ''),
      ui: summarize(list, 'ui'),
      legacy: summarize(list, 'legacy')
    };
  });

  const noResult = {
    count: noResultRows.length,
    passed: noResultRows.filter(r => r.status === 'empty-ok').length,
    rows: noResultRows.map(r => ({ id: r.id, query: r.query, status: r.status, total: r.total }))
  };
  const recall = {
    recalled: targeted.filter(r => r.internalRank > 0).length,
    unrecalled: targeted.filter(r => r.internalRank === 0).length,
    rankedLow: targeted.filter(r => r.internalRank > 5).length
  };

  const overall = {
    internal: summarize(targeted, ''),
    ui: summarize(targeted, 'ui'),
    legacy: summarize(rows, 'legacy')   // 旧口径包含无结果查询（旧工具把空结果记为第 1）
  };

  const failures = targeted.filter(r => !r.hit5).map(r => ({
    id: r.id,
    category: r.category,
    query: r.query,
    expect: r.expect,
    status: r.status,
    reason: r.status === 'unrecalled' ? '未召回（完整结果中没有目标）' : '排名靠后（第 ' + r.internalRank + ' 名）',
    internalRank: r.internalRank,
    uiRank: r.uiRank,
    top: r.top
  }));

  const report = {
    label,
    root,
    generatedAt: new Date().toISOString(),
    evalVersion: evalSet.version,
    contract: CONTRACT,
    dataReady: true,
    techNavigationLoaded: techReady,
    discoverySupported: hasDiscovery,
    overall,
    byCategory: categories,
    recall,
    noResult,
    failures,
    rows
  };

  console.log('== M3B-R 搜索评测 [' + label + '] ==');
  console.log('站点根: ' + root);
  console.log('评测集: ' + evalSet.version + '（' + rows.length + ' 条，契约 ' + CONTRACT + '）');
  console.log('数据源: 5/5 已就绪 / discovery 支持: ' + hasDiscovery + ' / 技术导航已加载: ' + techReady);
  const fmt = s => 'n=' + s.count + '  Top1=' + (s.top1 * 100).toFixed(1) +
    '%  Top3=' + (s.top3 * 100).toFixed(1) + '%  Top5=' + (s.top5 * 100).toFixed(1) + '%';
  console.log('总体 internal  ' + fmt(overall.internal));
  console.log('总体 ui        ' + fmt(overall.ui));
  console.log('总体 legacy    ' + fmt(overall.legacy) + '（旧口径，含无结果查询）');
  Object.keys(categories).forEach(c => {
    const e = categories[c];
    if (!e.count) return;
    console.log('  ' + c + '  internal ' + fmt(e.internal) + ' | ui ' + fmt(e.ui));
  });
  console.log('召回: ' + recall.recalled + '/' + targeted.length +
    '（未召回 ' + recall.unrecalled + '，排名靠后 ' + recall.rankedLow + '）');
  console.log('无结果查询: ' + noResult.passed + '/' + noResult.count + ' 通过');
  if (failures.length) {
    console.log('-- 未进入 Top-5 的查询 --');
    failures.forEach(f => console.log('  ' + f.id + ' [' + f.category + '] ' + f.query +
      ' → ' + f.status + ' internal=' + f.internalRank + ' ui=' + f.uiRank + ' top=' + f.top.join(' , ')));
  }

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
