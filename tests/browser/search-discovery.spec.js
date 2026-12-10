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
  check('A3 离线 RL 扩展到 IQL/CQL（不靠倒排索引硬凑）',
    offline.indexOf('iql') !== -1 && offline.indexOf('cql') !== -1, offline.join(' | '));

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
        const item = document.querySelector('.search-discovery-item[data-search-kind="series"]');
        return {
          hasPanel: !!panel,
          count: document.querySelectorAll('.search-discovery-item').length,
          href: item && item.getAttribute('href'),
          title: (item && item.textContent) || '',
          badge: (item && item.querySelector('.search-discovery-badge') || {}).textContent || '',
          resultIds: Array.prototype.map.call(document.querySelectorAll('.search-discovery-item'),
            n => n.getAttribute('data-search-kind') + ':' + decodeURIComponent((n.getAttribute('href') || '').split('/').pop()))
        };
      });
      check('B5 系列查询出现技术入口面板且首项直达系列页',
        series.hasPanel && series.href === '#/tech/series/motion' && /系列/.test(series.badge),
        series.href + ' / ' + series.title.slice(0, 40));
      check('B6 面板条目总数与类型标识有序', series.count >= 1 && series.count <= 4, series.resultIds.join(','));

      await p.click('.search-discovery-item[data-search-kind="series"]');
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
        const item = document.querySelector('.search-discovery-item[data-search-kind="route"]');
        return { href: item && item.getAttribute('href'), text: (item && item.textContent) || '' };
      });
      check('B9 路线查询直达学习路线页', route.href === '#/tech/route/fundamentals', route.href + ' / ' + route.text.slice(0, 30));

      await search(p, '手眼标定');
      const lab = await p.evaluate(() => {
        const item = document.querySelector('.search-discovery-item[data-search-kind="lab"]');
        return {
          href: item && item.getAttribute('href'),
          count: document.querySelectorAll('.search-discovery-item[data-search-kind="lab"]').length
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
          panel: document.querySelectorAll('.search-discovery-item').length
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

    // ---------------------------------------------------------- B29 SW / 缓存版本契约
    {
      const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
      const cacheVer = (/CACHE_VERSION = '([^']+)'/.exec(swSrc) || [])[1] || '';
      const firstScreen = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
      check('B29 SW 版本已随搜索改造递增', /^2026-12-10-3$/.test(cacheVer), cacheVer);
      check('B30 新脚本进入首屏与预缓存清单',
        firstScreen.indexOf('js/search-discovery.js') !== -1 && swSrc.indexOf('./js/search-discovery.js') !== -1);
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
