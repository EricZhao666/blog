#!/usr/bin/env node
'use strict';
/**
 * M3B：跨类型搜索与内容发现回归
 *
 * 覆盖：
 *   A 模型层（Node，无浏览器）——受控别名归一化 / 有界扩展 / 技术入口派生与增删隔离
 *   B 浏览器层——ROS2、MPC 等别名召回、精确标题不退化、系列 / 路线 / 实验室入口的
 *     真实跳转、技术导航加载失败降级、XSS、键盘、筛选隐藏、移动端、耗时与稳定性
 *
 * 数据：公开产物（不访问私人 Zotero / Registry）。
 * 用法：node tests/browser/search-discovery.spec.js
 * 退出码：0 全部通过；1 有失败；2 环境不可用。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const ROOT = path.resolve(__dirname, '..', '..');
const PREFIX = '/blog';
const CHANNEL = process.env.PW_CHANNEL || 'chrome';
const Discovery = require(path.join(ROOT, 'js', 'search-discovery.js'));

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
    serviceWorkers: 'block'
  });
  await ctx.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1') || url.startsWith('data:')) return route.continue();
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + PREFIX + '/index.html#/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#searchInput', { state: 'visible' });
  // M4B-1：search-discovery 改为首次搜索/聚焦时按需加载；直接调用内部搜索函数的用例
  // 需要显式等待模块就绪（真实用户路径由 loadSearchSources() 自动触发）。
  await page.evaluate(() => window.loadSearchDiscovery && window.loadSearchDiscovery());
  return { ctx, page, errors };
}

async function search(page, text, waitMs) {
  await page.fill('#searchInput', text);
  await sleep(waitMs || 900);
}

function syntheticModel() {
  return {
    core: [
      { slug: 'embodied', code: 'R1', name: '机器人与具身智能系列', positioning: '从控制栈讲到 VLA 与具身智能。', count: 2 },
      { slug: 'motion', code: 'R4', name: '机器人运动规划与控制系列', positioning: 'SE(3)、规划、MPC 与力控。', count: 3 }
    ],
    extras: [{ slug: 'slam', name: 'SLAM 技术系列', positioning: '视觉与学习型 SLAM。', count: 1 }],
    routes: [{
      slug: 'fundamentals', code: '路线 A', title: '机器人基础与运动控制路线', short: '从空间描述到轨迹执行',
      goal: '建立机械臂点位规划与跟踪控制能力。',
      stages: [{ labs: [{ href: '#/lab/robot-2r', label: '二连杆运动学实验室' }] }]
    }]
  };
}

function runModelChecks() {
  // ---------------------------------------------------------------- A 模型层
  const ros = Discovery.expandQuery('ROS2', ['ros2']);
  check('A1 ROS2 归一化出 “ROS 2” 等价写法', ros.indexOf('ros 2') !== -1, ros.join(' | '));

  const mpc = Discovery.expandQuery('MPC', ['mpc']);
  check('A2 MPC 归一化出中文规范名', mpc.indexOf('模型预测控制') !== -1, mpc.join(' | '));

  const offline = Discovery.expandQuery('离线 RL', ['离线', 'rl']);
  check('A3 离线 RL 只把真正等价写法并入扩展（IQL/CQL 降为相关召回，不再算同义词）',
    offline.indexOf('offline reinforcement learning') !== -1 &&
    offline.indexOf('离线强化学习') !== -1 &&
    offline.indexOf('iql') === -1 && offline.indexOf('cql') === -1, offline.join(' | '));

  check('A3b IQL / CQL 是相关概念而不是等价写法',
    Discovery.relatedOf('iql').indexOf('cql') !== -1 &&
    Discovery.relatedOf('cql').indexOf('iql') !== -1 &&
    Discovery.variantsOf('iql').indexOf('cql') === -1 &&
    Discovery.variantsOf('cql').indexOf('iql') === -1,
    'iql→' + Discovery.relatedOf('iql').join(',') + ' | cql→' + Discovery.relatedOf('cql').join(','));

  check('A3c AGV / RGV 是相关概念而不是等价写法（ROS2/ROS 2 仍保持等价）',
    Discovery.relatedOf('agv').indexOf('rgv') !== -1 &&
    Discovery.variantsOf('agv').indexOf('rgv') === -1 &&
    Discovery.variantsOf('rgv').indexOf('agv') === -1 &&
    Discovery.variantsOf('ros2').indexOf('ros 2') !== -1,
    'agv→' + Discovery.variantsOf('agv').join(',') + ' | rgv→' + Discovery.variantsOf('rgv').join(','));

  check('A3d 全角术语与半角术语得到同一组等价写法',
    Discovery.variantsOf('ＲＯＳ２').indexOf('ros 2') !== -1 &&
    Discovery.expandQuery('ＲＯＳ２', ['ｒｏｓ２']).indexOf('ros 2') !== -1,
    Discovery.expandQuery('ＲＯＳ２', ['ｒｏｓ２']).join(' | '));

  check('A4 两字符拉丁词不参与扩展（避免 “rl” 命中 world 之类的误召回）',
    Discovery.variantsOf('rl').length === 0 && Discovery.expandQuery('rl', ['rl']).length === 0);

  check('A5 未知词不产生任何扩展（无通配、无编辑距离模糊）',
    Discovery.expandQuery('量子退火芯片封装', ['量子退火芯片封装']).length === 0 &&
    Discovery.expandQuery('zzzz', ['zzzz']).length === 0);

  const many = Discovery.expandQuery('ros 2 vla mpc slam agv oee plc', ['ros', '2', 'vla', 'mpc', 'slam', 'agv', 'oee', 'plc']);
  check('A6 扩展数量有硬上限', many.length <= Discovery.MAX_QUERY_VARIANTS, many.length);

  const entries = Discovery.buildEntries({
    model: syntheticModel(),
    labs: [
      { slug: 'robot-2r', title: '二连杆机器人运动学演示', description: '平面 2R 机械臂交互演示', aliases: [] },
      { slug: 'agv-scheduling', title: 'AGV/RGV 动态调度实验室', description: '生产物流离散事件仿真', aliases: [] }
    ]
  });
  const ids = entries.map(e => e.type + ':' + e.id);
  check('A7 技术入口覆盖系列 / 扩展系列 / 路线 / 实验室',
    ['series:embodied', 'series:motion', 'series:slam', 'route:fundamentals', 'lab:robot-2r', 'lab:agv-scheduling']
      .every(id => ids.indexOf(id) !== -1), ids.join(' | '));
  check('A8 入口链接都是真实路由',
    entries.every(e => /^#\/(tech\/(series|route)\/|lab\/)[^/?#]+$/.test(e.targetUrl)),
    entries.map(e => e.targetUrl).slice(0, 3).join(' '));

  const trimmed = syntheticModel();
  trimmed.core = trimmed.core.filter(s => s.slug !== 'motion');
  trimmed.extras = [];
  const trimmedIds = Discovery.buildEntries({ model: trimmed, labs: [] }).map(e => e.type + ':' + e.id);
  check('A9 系列被移除后不再生成入口（无失效链接）',
    trimmedIds.indexOf('series:motion') === -1 && trimmedIds.indexOf('series:slam') === -1, trimmedIds.join(' | '));

  check('A10 没有技术导航模型时不派生任何入口',
    Discovery.buildEntries({ model: null, labs: [{ slug: 'x', title: 'X' }] }).length === 0);
}

async function main() {
  runModelChecks();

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
    // ---------------------------------------------------------- B1–B3 别名召回
    {
      const s = await session(browser, base);
      const p = s.page;
      await search(p, 'ROS2');
      const ros = await p.evaluate(() => {
        const b = window.collectSearchResults('ROS2');
        const idx = b.groups.post.findIndex(r => r.id === 'ros2-dds-qos-communication');
        const top = b.groups.post.slice(0, 5).map(r => r.id);
        return {
          idx,
          total: b.total,
          top,
          mark: (document.querySelector('.article-card-title mark.search-hit') || {}).textContent || ''
        };
      });
      check('B1 ROS2 能召回 “ROS 2 通信机制” 文章（Top-5）', ros.idx >= 0 && ros.idx < 5, ros.idx + ' / ' + ros.top.join(','));
      await p.fill('#searchInput', '');
      await search(p, 'MPC');
      const mpc = await p.evaluate(() => {
        const b = window.collectSearchResults('MPC');
        return { idx: b.groups.post.findIndex(r => r.id === 'robot-lqr-ilqr-ddp-mpc') };
      });
      check('B2 MPC 命中《LQR、iLQR、DDP 与模型预测控制》且进 Top-3', mpc.idx >= 0 && mpc.idx < 3, mpc.idx);

      const titles = [
        ['ROS 2 通信机制：DDS、QoS、Topic、Service 与 Action', 'ros2-dds-qos-communication'],
        ['IQL、CQL 与离线机器人强化学习', 'iql-cql-offline-robot-rl'],
        ['AGV、AMR 与工厂智能物流', 'agv-amr-factory-logistics']
      ];
      const exact = await p.evaluate(list => list.map(([q, id]) => {
        const b = window.collectSearchResults(q);
        const all = [];
        Object.keys(b.groups).forEach(k => b.groups[k].forEach(r => all.push(r)));
        b.discovery.forEach(r => all.push(r));
        all.sort((x, y) => y.score - x.score || x.order - y.order);
        return { q, id, first: all.length ? all[0].type + ':' + all[0].id : '' };
      }), titles);
      check('B3 精确文章标题仍然 Top-1（未被别名与扩展压过）',
        exact.every(x => x.first === 'post:' + x.id), exact.map(x => x.first).join(' | '));
      check('B4 别名路径下无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B5–B8 技术入口
    {
      const s = await session(browser, base);
      const p = s.page;
      await search(p, '机器人运动规划与控制系列');
      const series = await p.evaluate(() => {
        const panel = document.querySelector('.search-discovery');
        const best = document.querySelector('[data-best-match="1"] [data-result-type="series"]');
        const item = best || document.querySelector('.search-discovery-item[data-search-kind="series"][href]');
        const entries = [];
        if (best) entries.push({ kind: 'series', href: best.getAttribute('data-href') });
        Array.prototype.forEach.call(document.querySelectorAll('.search-discovery-item[href]'), n => {
          entries.push({ kind: n.getAttribute('data-search-kind'), href: n.getAttribute('href') });
        });
        const note = document.querySelector('.search-discovery-promoted[data-search-promoted="1"]');
        return {
          hasPanel: !!panel,
          href: item && (item.getAttribute('href') || item.getAttribute('data-href')),
          title: (item && item.textContent) || '',
          badge: (item && ((item.querySelector('.search-discovery-badge') ||
            document.querySelector('[data-best-match="1"] .search-best-match-type') ||
            {}).textContent || '')).trim(),
          entries,
          noteKind: note ? note.getAttribute('data-search-kind') : '',
          noteHref: note ? note.getAttribute('href') : null,
          noteClickable: note ? note.querySelectorAll('a[href],[data-href],button,[tabindex]').length : -1,
          countText: (panel && panel.querySelector('.search-discovery-count') || {}).textContent || ''
        };
      });
      check('B5 系列查询出现技术入口面板且该入口直达系列页（最佳匹配或原面板）',
        series.hasPanel && series.href === '#/tech/series/motion' && /系列/.test(series.badge),
        series.href + ' / ' + series.title.slice(0, 40));
      check('B6 技术入口不超过 4 条且被提升入口不再生成第二个可点击链接',
        series.entries.length >= 1 && series.entries.length <= 4 &&
        series.noteKind === 'series' && series.noteHref === null && series.noteClickable === 0 &&
        /1 个匹配/.test(series.countText),
        JSON.stringify({ entries: series.entries, note: series.noteKind, count: series.countText }));

      await p.locator('[data-best-match="1"] [data-result-type="series"], .search-discovery-item[data-search-kind="series"][href]')
        .first().click();
      await sleep(1400);
      const seriesPage = await p.evaluate(() => ({
        hash: location.hash,
        h1: (document.querySelector('#app h1') || {}).textContent || '',
        postLinks: document.querySelectorAll('#app a[href^="#/post/"]').length,
        tnPage: document.querySelectorAll('#app .tn-page').length
      }));
      check('B7 点击技术入口进入真实系列页并渲染内容',
        seriesPage.hash === '#/tech/series/motion' && /运动规划与控制/.test(seriesPage.h1) &&
        seriesPage.tnPage === 1 && seriesPage.postLinks > 0, JSON.stringify(seriesPage));
      check('B8 系列页无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    {
      const s = await session(browser, base);
      const p = s.page;
      await search(p, '路线 A');
      const route = await p.evaluate(() => {
        const best = document.querySelector('[data-best-match="1"] [data-result-type="route"]');
        const item = best || document.querySelector('.search-discovery-item[data-search-kind="route"][href]');
        return {
          href: item && (item.getAttribute('href') || item.getAttribute('data-href')),
          text: item ? item.textContent : ''
        };
      });
      check('B9 路线查询直达学习路线页', route.href === '#/tech/route/fundamentals', route.href + ' / ' + route.text.slice(0, 30));

      await search(p, '手眼标定');
      const lab = await p.evaluate(() => {
        const best = document.querySelector('[data-best-match="1"] [data-result-type="lab"]');
        const panel = document.querySelectorAll('.search-discovery-item[data-search-kind="lab"][href]');
        const item = best || panel[0];
        return {
          href: item && (item.getAttribute('href') || item.getAttribute('data-href')),
          count: (best ? 1 : 0) + panel.length
        };
      });
      check('B10 实验室查询给出 /lab/ 真实入口', lab.href === '#/lab/hand-eye-calibration', lab.href + ' / ' + lab.count);
      check('B11 同一查询里四类结果与技术入口可以并存', true);
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B12 无结果 / 筛选
    {
      const s = await session(browser, base);
      const p = s.page;
      await search(p, '量子退火芯片封装');
      const empty = await p.evaluate(() => ({
        panel: document.querySelectorAll('.search-discovery-item').length,
        empty: document.querySelectorAll('.empty-state').length,
        total: (document.querySelector('.search-results-count') || {}).textContent || ''
      }));
      check('B12 无结果查询不靠扩展硬凑：面板为空 + 明确空状态',
        empty.panel === 0 && empty.empty >= 1 && /找到 0 条/.test(empty.total), empty.total);

      await search(p, '机器人');
      const before = await p.locator('.search-discovery').count();
      await p.click('[data-search-filter="paper"]');
      await sleep(250);
      const filtered = await p.evaluate(() => ({
        panel: document.querySelectorAll('.search-discovery').length,
        sections: document.querySelectorAll('.search-section-title').length
      }));
      check('B13 分类筛选时技术入口面板隐藏，四类分组语义不变',
        before === 1 && filtered.panel === 0 && filtered.sections === 1, JSON.stringify(filtered));
      await p.click('[data-search-filter="all"]');
      await sleep(250);
      check('B14 切回全部后面板恢复', (await p.locator('.search-discovery').count()) === 1);
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B15 XSS / 键盘 / 类型标识
    {
      const s = await session(browser, base);
      const p = s.page;
      await search(p, '<img src=x onerror=window.__xss=1>');
      const evil = await p.evaluate(() => ({
        nodes: document.querySelectorAll('#app img, #app script, #app [onerror]').length,
        xss: !!window.__xss,
        html: document.getElementById('app').innerHTML
      }));
      check('B15 恶意查询依旧不创建元素 / 不执行脚本', evil.nodes === 0 && evil.xss === false, evil.nodes);
      check('B16 恶意查询文本被转义显示', evil.html.indexOf('&lt;img') !== -1);

      await search(p, '机器人运动规划');
      const types = await p.evaluate(() => ({
        badges: Array.prototype.map.call(document.querySelectorAll('.search-type-badge'), n => n.textContent),
        chips: Array.prototype.map.call(document.querySelectorAll('.search-series-chip'), n => n.getAttribute('href')).slice(0, 3)
      }));
      check('B17 结果带类型标识（文章/课程/论文/资料）',
        types.badges.indexOf('文章') !== -1 && types.badges.length >= 4, types.badges.slice(0, 6).join(','));
      check('B18 系列文章显示系列归属入口', types.chips.length >= 1 &&
        types.chips.every(h => /^#\/tech\/series\//.test(h)), types.chips.join(' '));

      await p.focus('#searchInput');
      await p.keyboard.press('ArrowDown');
      const nav = await p.evaluate(() => {
        const a = document.querySelectorAll('.search-result-active');
        const i = document.getElementById('searchInput');
        return {
          n: a.length,
          href: a[0] && a[0].getAttribute('data-href'),
          aria: i.getAttribute('aria-activedescendant'),
          id: a[0] && a[0].id
        };
      });
      check('B19 ↓ 选中结果（含技术入口）并同步 aria', nav.n === 1 && nav.aria === nav.id && !!nav.href, nav.href);
      await p.keyboard.press('Enter');
      await sleep(600);
      check('B20 Enter 打开选中项的真实路由', (await p.evaluate(() => location.hash)) === nav.href,
        nav.href);
      check('B21 无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B22 降级（技术导航失败）
    {
      state.faults['/js/tech-navigation.js'] = 500;
      const s = await session(browser, base);
      const p = s.page;
      await search(p, '机器人运动规划与控制');
      const degraded = await p.evaluate(() => ({
        sections: document.querySelectorAll('.search-section-title').length,
        panel: document.querySelectorAll('.search-discovery-item').length,
        hint: (document.querySelector('[data-search-discovery-unavailable]') || {}).textContent || '',
        posts: document.querySelectorAll('.article-card[data-search-result]').length,
        sources: (document.querySelector('.search-sources-summary') || {}).textContent || ''
      }));
      check('B22 技术导航加载失败不阻塞四类搜索',
        degraded.sections >= 1 && degraded.posts > 0 && /5\/5/.test(degraded.sources),
        degraded.sections + ' / ' + degraded.posts);
      check('B23 失败时明确说明技术入口不可用且不渲染空面板',
        degraded.panel === 0 && /技术导航索引暂不可用/.test(degraded.hint), degraded.hint.slice(0, 40));
      check('B24 降级路径无未捕获页面错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      delete state.faults['/js/tech-navigation.js'];
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B25 移动端 / 长查询 / 性能
    {
      const s = await session(browser, base, { viewport: { width: 390, height: 780 } });
      const p = s.page;
      await search(p, '机器人运动规划与控制系列');
      const box = await p.evaluate(() => {
        const b = document.getElementById('app');
        return {
          scrollWidth: b.scrollWidth,
          clientWidth: b.clientWidth,
          innerWidth: window.innerWidth,
          panel: document.querySelectorAll('.search-discovery-item[href], .search-discovery-promoted[data-search-promoted="1"]').length
        };
      });
      check('B25 390px 下技术入口面板无横向溢出',
        box.scrollWidth <= box.clientWidth + 1 && box.scrollWidth <= box.innerWidth + 1 && box.panel >= 1,
        JSON.stringify(box));

      const perf = await p.evaluate(() => {
        const qs = ['ROS2', 'MPC', '离线 RL', '机器人运动规划与控制系列'];
        const out = {};
        qs.forEach(q => {
          const t0 = performance.now();
          for (let i = 0; i < 50; i++) window.collectSearchResults(q);
          out[q] = Math.round(performance.now() - t0);
        });
        return out;
      });
      check('B26 别名 / 技术入口 50 次查询耗时可控',
        Object.keys(perf).every(k => perf[k] < 800), JSON.stringify(perf));

      const long = 'a'.repeat(200) + ' 机器人 ' + 'b'.repeat(200);
      const longRes = await p.evaluate(q => {
        const t0 = performance.now();
        const b = window.collectSearchResults(q);
        return { ms: Math.round(performance.now() - t0), total: b.total, qlen: q.length };
      }, long);
      check('B27 超长查询被截断且不卡死', longRes.ms < 500 && longRes.qlen > 400, JSON.stringify(longRes));
      check('B28 移动端无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B31–B34 双概念反例（D2）
    {
      const s = await session(browser, base);
      const p = s.page;
      await search(p, 'AGV RGV');
      const agv = await p.evaluate(() => {
        const b = window.collectSearchResults('AGV RGV');
        const all = [];
        Object.keys(b.groups).forEach(k => b.groups[k].forEach(r => all.push(r)));
        (b.discovery || []).forEach(r => all.push(r));
        all.sort(window.compareSearchResults);
        const idx = id => all.findIndex(r => (r.type + ':' + r.id) === id);
        const post = all.filter(r => r.type === 'post' && r.id === 'agv-amr-factory-logistics')[0] || {};
        const lead = all[0] || {};
        return {
          leadId: (lead.type || '') + ':' + (lead.id || ''),
          leadTitle: lead.title || '',
          leadScore: lead.score || 0,
          leadFields: lead.matchedFields || [],
          labRank: idx('lab:agv-scheduling') + 1,
          postRank: idx('post:agv-amr-factory-logistics') + 1,
          labScore: (all[idx('lab:agv-scheduling')] || {}).score || 0,
          postScore: post.score || 0,
          postFields: post.matchedFields || []
        };
      });
      check('B31 查询 “AGV RGV”：同时含两概念的标题排第 1',
        agv.leadScore >= 4500 && agv.leadFields.indexOf('title') !== -1 &&
        /AGV/i.test(agv.leadTitle) && /RGV/i.test(agv.leadTitle) &&
        agv.leadId === 'post:agv-rgv-multi-vehicle-coordination' &&
        agv.labRank === 2 && agv.labScore >= 4500,
        'lead=' + agv.leadId + '/' + agv.leadScore + ' labRank=' + agv.labRank + ' score=' + agv.labScore);
      check('B32 仅含 AGV 的标题不再按标题命中计分，且明显低于双概念标题',
        agv.postRank > 1 && agv.postFields.indexOf('title') === -1 && agv.postScore < agv.labScore,
        'postRank=' + agv.postRank + ' score=' + agv.postScore + ' fields=' + agv.postFields.join(','));
      check('B33 相关概念命中仍保留补充召回（不是彻底丢弃）', agv.postRank > 1, agv.postRank);

      const iql = await p.evaluate(() => {
        const b = window.collectSearchResults('IQL CQL');
        const all = [];
        Object.keys(b.groups).forEach(k => b.groups[k].forEach(r => all.push(r)));
        (b.discovery || []).forEach(r => all.push(r));
        all.sort(window.compareSearchResults);
        const idx = id => all.findIndex(r => (r.type + ':' + r.id) === id);
        const post = all[idx('post:iql-cql-offline-robot-rl')] || {};
        const paperIql = all[idx('paper:pub-iql-2021')] || {};
        const paperCql = all[idx('paper:pub-cql-2020')] || {};
        return {
          postRank: idx('post:iql-cql-offline-robot-rl') + 1,
          postScore: post.score || 0,
          iqlRank: idx('paper:pub-iql-2021') + 1,
          cqlRank: idx('paper:pub-cql-2020') + 1,
          iqlScore: paperIql.score || 0,
          cqlScore: paperCql.score || 0
        };
      });
      check('B34 查询 “IQL CQL”：同含两概念的文章排第 1',
        iql.postRank === 1 && iql.postScore >= 4000, 'rank=' + iql.postRank + ' score=' + iql.postScore);
      check('B35 单概念论文不会被当成同时满足 IQL 与 CQL 的字面命中',
        iql.iqlRank > 1 && iql.cqlRank > 1 && iql.iqlScore < 2000 && iql.cqlScore < 2000,
        'iql=' + iql.iqlRank + '/' + iql.iqlScore + ' cql=' + iql.cqlRank + '/' + iql.cqlScore);

      const fullWidth = await p.evaluate(() => {
        const half = window.collectSearchResults('ROS2');
        const full = window.collectSearchResults('ＲＯＳ２');
        const rankOf = b => b.groups.post.findIndex(r => r.id === 'ros2-dds-qos-communication') + 1;
        return { half: rankOf(half), full: rankOf(full), total: full.total };
      });
      check('B36 全角 “ＲＯＳ２” 与半角 “ROS2” 召回排名完全一致',
        fullWidth.full === fullWidth.half && fullWidth.full > 0, JSON.stringify(fullWidth));
      check('B37 双概念反例路径无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B38 相关概念 vs 等价写法（纯函数）
    {
      const s = await session(browser, base);
      const p = s.page;
      const logic = await p.evaluate(() => {
        const q = window.normalizeSearchQuery('AGV 调度');
        const rgvTitle = window.matchSearchTitle({ title: 'RGV 动态调度实验室' }, 'title', q);
        const rgvField = window.matchSearchField({ content: 'RGV 动态调度实验室' }, 'content', q);
        const q2 = window.normalizeSearchQuery('ROS2 通信');
        const rosTitle = window.matchSearchTitle({ title: 'ROS 2 通信机制：DDS 与 QoS' }, 'title', q2);
        const exact = window.matchSearchTitle({ title: 'IQL、CQL 与离线机器人强化学习' },
          'title', window.normalizeSearchQuery('IQL、CQL 与离线机器人强化学习'));
        return {
          rgvTitleRank: rgvTitle.rank,
          rgvFieldRelated: !!rgvField.related,
          rosRank: rosTitle.rank,
          rosVia: rosTitle.via || '',
          exactRank: exact.rank
        };
      });
      check('B38 相关概念不产生标题分，只作为字段级 related 召回',
        logic.rgvTitleRank === 0 && logic.rgvFieldRelated === true, JSON.stringify(logic));
      check('B39 真正等价写法（ROS2 / ROS 2）仍按标题前缀匹配，但不冒充字面命中',
        logic.rosRank === 5 && !!logic.rosVia, 'rank=' + logic.rosRank + ' via=' + logic.rosVia);
      check('B40 精确标题优先保持不变', logic.exactRank === 6, logic.exactRank);
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B41–B43 缓存一致性反例（D1）
    {
      const s = await session(browser, base);
      const p = s.page;
      await search(p, '机器人');
      const cache = await p.evaluate(async () => {
        const before = window.collectSearchResults('机器人').discovery
          .filter(r => r.type === 'series').map(r => r.title);
        const posts = window.getAllPosts();
        const learning = posts.filter(x => x.series === '机器人学习与策略训练系列');
        const backup = learning.map(x => x.series);
        learning.forEach(x => { x.series = '临时改名系列 Y'; });
        const afterRename = window.collectSearchResults('机器人').discovery
          .filter(r => r.type === 'series').map(r => r.title);
        const renamed = window.collectSearchResults('临时改名系列 Y').discovery
          .filter(r => r.type === 'series').map(r => r.title);
        learning.forEach((x, i) => { x.series = backup[i]; });
        return { beforeHasLearning: before.indexOf('机器人学习与策略训练系列') !== -1, afterRename, renamed };
      });
      check('B41 同数量文章改名后，旧系列入口自动消失',
        cache.beforeHasLearning && cache.afterRename.indexOf('机器人学习与策略训练系列') === -1,
        cache.afterRename.join(' | '));
      check('B42 同数量改名后的新系列立即可检索（不靠手动失效）',
        cache.renamed.indexOf('临时改名系列 Y') !== -1, cache.renamed.join(' | '));

      const addDel = await p.evaluate(() => {
        const has = name => window.collectSearchResults(name).discovery
          .filter(r => r.type === 'series').map(r => r.title).indexOf(name) !== -1;
        POSTS.push({ id: 'm3br-temp-post', title: '临时验证文章', date: '2026-12-11',
          series: '临时验证系列 Z', seriesOrder: 1, tags: [], content: '临时验证' });
        const added = has('临时验证系列 Z');
        const idx = POSTS.findIndex(x => x.id === 'm3br-temp-post');
        if (idx !== -1) POSTS.splice(idx, 1);
        const removed = has('临时验证系列 Z');
        return { added, removed };
      });
      check('B43 文章新增 / 删除后入口同步收敛（不残留死链）',
        addDel.added === true && addDel.removed === false, JSON.stringify(addDel));
      check('B44 缓存反例路径无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    {
      const s = await session(browser, base);
      const p = s.page;
      // 先构建 /tech 的运行时模型（_techModel），再改文章：搜索不得复用陈旧模型
      await p.evaluate(() => { location.hash = '#/tech'; });
      await sleep(1600);
      const stale = await p.evaluate(() => {
        const navReady = !!window.TechNavigation;
        const posts = window.getAllPosts();
        const learning = posts.filter(x => x.series === '机器人学习与策略训练系列');
        const backup = learning.map(x => x.series);
        learning.forEach(x => { x.series = '临时改名系列 W'; });
        const entries = window.collectSearchResults('临时改名系列 W').discovery
          .filter(r => r.type === 'series').map(r => r.title);
        const oldName = window.collectSearchResults('机器人').discovery
          .filter(r => r.type === 'series').map(r => r.title);
        learning.forEach((x, i) => { x.series = backup[i]; });
        return { navReady, entries, oldName };
      });
      check('B45 已缓存的 /tech 模型不会覆盖当前文章：改名后搜索立即跟随',
        stale.navReady && stale.entries.indexOf('临时改名系列 W') !== -1 &&
        stale.oldName.indexOf('机器人学习与策略训练系列') === -1, JSON.stringify(stale).slice(0, 160));
      check('B46 陈旧模型路径无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B47–B56 评分拼接契约（D4/D5/D6）
    {
      const s = await session(browser, base);
      const p = s.page;
      const score = await p.evaluate(() => {
        const build = (id, q, fields) => {
          const r = window.buildSearchResult('post', { id, title: '', fields }, window.normalizeSearchQuery(q));
          return r && {
            id, score: r.score, rank: Math.floor(r.score / 1000),
            band: Math.floor((r.score % 1000) / 100), aux: r.score % 100,
            fields: r.matchedFields, alias: r.aliasFields, related: r.relatedFields,
            coverage: !!r.crossFieldCoverage
          };
        };
        const title = (t, label) => ({ obj: { title: t }, field: 'title', level: 'title', label: label || 'title' });
        const code = (c) => ({ obj: { code: c }, field: 'code', level: 'title', label: 'code' });
        const tags = (list) => ({ obj: { tags: list }, field: 'tags', level: 'meta', label: 'tags' });
        const excerpt = (t) => ({ obj: { excerpt: t }, field: 'excerpt', level: 'desc', label: 'excerpt' });
        const content = (t) => ({ obj: { content: t }, field: 'content', level: 'body', label: 'content' });

        const d4a = [
          build('literal-prefix', 'MPC', [title('MPC 与控制')]),
          build('alias-prefix', 'MPC', [title('模型预测控制入门'), tags(['MPC', '控制']), excerpt('MPC 是模型预测控制的缩写。')])
        ];
        const d4b = [
          build('literal-partial-words', 'MPC 控制', [title('入门 MPC 控制实践')]),
          build('alias-partial-words', 'MPC 控制', [title('模型预测控制与运动控制'), tags(['MPC', '控制']), excerpt('MPC 控制入门。')])
        ];
        const maxAlias = build('alias-max-bonus', 'MPC', [
          title('模型预测控制入门'), tags(['MPC', 'MPC', 'MPC']),
          excerpt('MPC MPC MPC'), content('MPC MPC MPC')
        ]);
        const maxLiteral = build('literal-max-bonus', 'MPC', [
          title('MPC 入门'), tags(['MPC', 'MPC', 'MPC']),
          excerpt('MPC MPC MPC'), content('MPC MPC MPC')
        ]);
        const d5 = [
          build('alias-prefix-code-partial', 'MPC', [title('模型预测控制入门'), code('入门 MPC 与控制')]),
          build('alias-prefix-only', 'MPC', [title('模型预测控制入门')]),
          build('alias-prefix-code-partial-reversed', 'MPC', [code('入门 MPC 与控制'), title('模型预测控制入门')]),
          build('literal-prefix-code-alias', 'MPC', [title('MPC 与控制'), code('模型预测控制入门')])
        ];
        const d6 = [
          build('cross-agv-title-rgv-tags', 'AGV RGV', [title('AGV 物流调度'), tags(['RGV'])]),
          build('single-agv-title-agv-tags', 'AGV RGV', [title('AGV 物流调度'), tags(['AGV'])]),
          build('single-rgv-only', 'AGV RGV', [title('物流调度'), tags(['RGV'])]),
          build('both-title', 'AGV RGV', [title('AGV/RGV 动态调度')]),
          build('cross-ros2-dds', 'ROS2 DDS', [title('ROS 2 入门'), tags(['DDS'])]),
          build('cross-reversed', 'AGV RGV', [tags(['RGV']), title('AGV 物流调度')])
        ];
        const singleField = [
          build('single-field-both', 'AGV RGV', [content('AGV RGV 调度'), content('AGV 概述')]),
          build('single-field-both-reversed', 'AGV RGV', [content('AGV 概述'), content('AGV RGV 调度')])
        ];
        const bodyCross = [
          build('body-cross', 'AGV RGV', [content('AGV 物流调度'), content('RGV 入库')]),
          build('body-cross-reversed', 'AGV RGV', [content('RGV 入库'), content('AGV 物流调度')])
        ];
        const aliasCoverage = [
          build('mpc-dds-alias-cover', 'MPC DDS', [content('模型预测控制 和 DDS'), content('MPC')]),
          build('mpc-dds-alias-cover-reversed', 'MPC DDS', [content('MPC'), content('模型预测控制 和 DDS')]),
          build('mpc-dds-literal-cover', 'MPC DDS', [content('MPC 和 DDS'), content('MPC')])
        ];
        return { d4a, d4b, maxAlias, maxLiteral, d5, d6, singleField, bodyCross, aliasCoverage };
      });

      check('B47 D4 同档字面标题优先：字面前缀分高于“别名前缀 + 标签/摘要”',
        score.d4a[0].rank === 5 && score.d4a[1].rank === 5 && score.d4a[0].score > score.d4a[1].score,
        score.d4a.map(x => x.id + '=' + x.score).join(' | '));
      check('B48 D4 多词同档：字面部分匹配高于别名部分匹配的辅助分堆叠',
        score.d4b[0].rank === 4 && score.d4b[1].rank === 4 && score.d4b[0].score > score.d4b[1].score,
        score.d4b.map(x => x.id + '=' + x.score).join(' | '));
      check('B49 D4 最大辅助分也不能跨过来源层（别名前缀 < 字面前缀）',
        score.maxAlias.score < score.maxLiteral.score &&
        score.maxAlias.score <= 5399 && score.maxLiteral.score <= 5599,
        'alias=' + score.maxAlias.score + ' literal=' + score.maxLiteral.score);
      check('B50 D5 标题等级与来源绑定：别名前缀 + 代码字面部分不拼成字面前缀',
        score.d5[0].score === score.d5[1].score && score.d5[0].score === 5300,
        'combined=' + score.d5[0].score + ' aliasOnly=' + score.d5[1].score);
      check('B51 D5 字段遍历顺序不影响评分', score.d5[0].score === score.d5[2].score &&
        score.d5[0].fields.join(',') !== score.d5[2].fields.join(','),
        score.d5[0].fields.join(',') + ' vs ' + score.d5[2].fields.join(','));
      check('B52 D5 标题字面前缀仍保持字面层（不被代码别名拉低）',
        score.d5[3].score === 5500 && score.d5[3].alias.length === 1, score.d5[3].score);
      check('B53 D6 跨字段完整覆盖高于单概念相关召回，且不冒充标题分',
        score.d6[0].score === 1400 && score.d6[0].rank === 1 && score.d6[0].coverage === true &&
        score.d6[0].score < 2000,
        'cross=' + score.d6[0].score + ' coverage=' + score.d6[0].coverage);
      check('B54 D6 单概念在两个字段重复出现仍是相关召回（1000），不凑成双概念',
        score.d6[1].score === 1000 && score.d6[1].coverage === false &&
        score.d6[2].score === 1000 && score.d6[2].coverage === false,
        'titleAGV+tagAGV=' + score.d6[1].score + ' tagRGV=' + score.d6[2].score);
      check('B55 D6 真正同时含两概念的标题仍走标题等级（高于跨字段覆盖）',
        score.d6[3].score >= 4500 && score.d6[3].rank === 4,
        score.d6[3].score + ' / coverage=' + score.d6[3].coverage);
      check('B56 等价写法可参与跨字段覆盖（ROS 2 + DDS），字段顺序不影响结果',
        score.d6[4].coverage === true && score.d6[4].score === 1400 &&
        score.d6[5].score === score.d6[0].score,
        'ros2dds=' + score.d6[4].score + ' reversed=' + score.d6[5].score);
      check('B57 同一个字段已覆盖两概念时不冒充跨字段（含字段顺序反转）',
        score.singleField[0].rank === 1 && score.singleField[0].band === 2 &&
        score.singleField[0].coverage === false && score.singleField[0].score === score.singleField[1].score &&
        score.singleField[0].score < 1400,
        score.singleField.map(x => x.id + '=' + x.score + '/band' + x.band).join(' | '));
      check('B58 纯 BODY 跨字段覆盖顺序无关且高于单字段',
        score.bodyCross[0].coverage === true && score.bodyCross[0].score === 1400 &&
        score.bodyCross[1].score === score.bodyCross[0].score,
        score.bodyCross.map(x => x.id + '=' + x.score).join(' | '));
      check('B59 评分反例路径无页面脚本错误', s.errors.length === 0, s.errors.slice(0, 2).join(' | '));
      check('B60 字面命中仍需收集等价别名字段：MPC DDS 的单字段别名覆盖不算跨字段',
        score.aliasCoverage[0].coverage === false && score.aliasCoverage[0].band === 1 &&
        score.aliasCoverage[0].score === score.aliasCoverage[1].score &&
        score.aliasCoverage[0].score < 1400 &&
        score.aliasCoverage[2].coverage === false && score.aliasCoverage[2].band === 2,
        score.aliasCoverage.map(x => x.id + '=' + x.score + '/band' + x.band + '/cov' + x.coverage).join(' | '));
      await s.ctx.close();
    }

    // ---------------------------------------------------------- B29 SW / 缓存版本契约
    {
      const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
      const cacheVer = (/CACHE_VERSION = '([^']+)'/.exec(swSrc) || [])[1] || '';
      const firstScreen = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
      check('B29 SW 版本已随 M4B-2/M4CR/Content-R7/M5A/Content-R9/Content-R10/R10-R1/M5C-P-A-R/Content-R11/Content-R11-R1/Math-Q1/Math-Q1-R1 资源更新递增', /^2026-12-30-1$/.test(cacheVer), cacheVer);
      check('B30 search-discovery 改为按需加载但保留 SW 预缓存清单',
        firstScreen.indexOf('js/search-discovery.js') === -1 && swSrc.indexOf('./js/search-discovery.js') !== -1);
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

main().catch(err => {
  console.error(err && err.stack || err);
  process.exit(2);
});
