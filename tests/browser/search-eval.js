#!/usr/bin/env node
'use strict';
/**
 * M3B：跨类型搜索评测跑分器（可对任意工作树运行，用于整改前后对照）
 *
 * 读取冻结评测集 docs/maintenance/m3b-search-discovery/search-eval-set.json，
 * 在真实 Chromium 中逐条调用 window.collectSearchResults()，把
 * discovery（技术系列 / 路线 / 实验室）+ 四类结果合并成统一排序后计算
 * Top-1 / Top-3 / Top-5 命中率，并输出逐条排名与失败案例。
 *
 * 合并排序口径（前后对照固定不变）：
 *   score 降序 → 类型序 post/series/route/lab/course/paper/material → order → id
 * 评测集期望值全部人工策展，跑分器只负责测量，不参与定义正确答案。
 *
 * 用法：
 *   node tests/browser/search-eval.js --root <仓库根> [--out <json>] [--label before]
 * 退出码：0 正常产出；2 环境不可用。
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

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const root = path.resolve(arg('root', DEFAULT_ROOT));
  const out = arg('out', '');
  const label = arg('label', 'run');
  const evalSet = JSON.parse(fs.readFileSync(EVAL_FILE, 'utf8'));
  const available = fs.existsSync(path.join(root, 'index.html'));
  if (!available) {
    console.error('根目录不是可服务的站点：' + root);
    process.exit(2);
  }

  const { server } = createServer(root, PREFIX);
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

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1') || url.startsWith('data:')) return route.continue();
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  const page = await ctx.newPage();
  await page.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#searchInput', { state: 'visible' });

  // 触发一次真实搜索，等所有数据源（含正文语料）就绪，避免“还没加载完”污染跑分
  await page.fill('#searchInput', '机器人');
  await page.waitForFunction(() => {
    const el = document.querySelector('.search-sources-summary');
    return el && /5\/5/.test(el.textContent || '');
  }, null, { timeout: 30000 }).catch(() => {});
  await sleep(1200);
  const techReady = await page.evaluate(() => !!window.TechNavigation);
  const hasDiscovery = await page.evaluate(() => {
    try {
      const b = window.collectSearchResults('机器人');
      return Array.isArray(b.discovery);
    } catch (e) { return false; }
  });

  const rows = [];
  for (const item of evalSet.queries) {
    const res = await page.evaluate(({ q, order }) => {
      const bundle = window.collectSearchResults(q);
      const all = [];
      const groups = bundle.groups || {};
      Object.keys(groups).forEach(k => { (groups[k] || []).forEach(r => all.push(r)); });
      (bundle.discovery || []).forEach(r => all.push(r));
      all.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const ta = order[a.type], tb = order[b.type];
        if (ta !== tb) return (ta === undefined ? 9 : ta) - (tb === undefined ? 9 : tb);
        if ((a.order || 0) !== (b.order || 0)) return (a.order || 0) - (b.order || 0);
        return String(a.id).localeCompare(String(b.id));
      });
      return {
        total: all.length,
        top: all.slice(0, 8).map(r => r.type + ':' + r.id),
        totalCore: bundle.total,
        discoveryCount: (bundle.discovery || []).length
      };
    }, { q: item.query, order: TYPE_ORDER });

    const expect = item.expect || [];
    let rank = 0;
    if (expect.length) {
      for (let i = 0; i < res.total; i++) {
        if (expect.indexOf(res.top[i]) !== -1) { rank = i + 1; break; }
      }
    } else {
      rank = res.total === 0 ? 1 : 0;
    }
    rows.push({
      id: item.id,
      category: item.category,
      query: item.query,
      expect,
      rank,
      hit1: rank === 1,
      hit3: rank >= 1 && rank <= 3,
      hit5: rank >= 1 && rank <= 5,
      total: res.total,
      top: res.top.slice(0, 5)
    });
  }

  const summarize = list => {
    const n = list.length || 1;
    const at = k => list.filter(r => r[k]).length;
    return {
      count: list.length,
      top1: +(at('hit1') / n).toFixed(4),
      top3: +(at('hit3') / n).toFixed(4),
      top5: +(at('hit5') / n).toFixed(4)
    };
  };

  const byCategory = {};
  evalSet.queries.forEach(q => { byCategory[q.category] = true; });
  const categories = {};
  Object.keys(byCategory).forEach(c => {
    categories[c] = summarize(rows.filter(r => r.category === c));
  });

  const report = {
    label,
    root,
    generatedAt: new Date().toISOString(),
    evalVersion: evalSet.version,
    techNavigationLoaded: techReady,
    discoverySupported: hasDiscovery,
    overall: summarize(rows),
    byCategory,
    failures: rows.filter(r => !r.hit3).map(r => ({
      id: r.id, category: r.category, query: r.query, expect: r.expect, rank: r.rank, top: r.top
    })),
    rows
  };

  console.log('== M3B 搜索评测 [' + label + '] ==');
  console.log('站点根: ' + root);
  console.log('评测集: ' + evalSet.version + '（' + rows.length + ' 条）');
  console.log('discovery 支持: ' + hasDiscovery + ' / 技术导航已加载: ' + techReady);
  const fmt = s => '  n=' + s.count + '  Top1=' + (s.top1 * 100).toFixed(1) +
    '%  Top3=' + (s.top3 * 100).toFixed(1) + '%  Top5=' + (s.top5 * 100).toFixed(1) + '%';
  console.log('总体' + fmt(report.overall));
  Object.keys(categories).forEach(c => console.log('  ' + c + fmt(categories[c])));
  if (report.failures.length) {
    console.log('-- 未进入 Top-3 的查询 --');
    report.failures.forEach(f => console.log('  ' + f.id + ' [' + f.category + '] ' + f.query +
      ' → rank=' + f.rank + ' top=' + f.top.join(' , ')));
  }

  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(path.resolve(out), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log('已写入 ' + path.resolve(out));
  }

  await ctx.close();
  await browser.close();
  server.close();
}

main().catch(err => {
  console.error(err && err.stack || err);
  process.exit(2);
});
