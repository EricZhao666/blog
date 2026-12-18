#!/usr/bin/env node
'use strict';
/**
 * M4B-2：运行时性能、渲染效率与大规模内容扩展专项（runtime-scalability）
 *
 * 覆盖：
 *   RS1 合成内容 fixture 确定性、A/B/C 三规模与正式内容产物隔离；
 *   RS2 首页（90/300/500 篇）渲染一致性、DOM 规模与卡片缓存；
 *   RS3 搜索排名与数量守恒、缓存命中/失效一致性、大结果 DOM 渲染；
 *   RS4 技术导航多阶段学习路线模型与渲染；
 *   RS5 大规模图谱构建/布局/渲染/交互（选中/搜索高亮不重建 DOM、筛选、一跳、缩放、列表、退出释放）；
 *   RS6 知识中心（收藏/历史/进度种子）与长文章渲染/目录/正文缓存版本与容量上限；
 *   RS7 缓存失效与内容更新（用户文章新增/修改/删除、Markdown 缓存世代与容量）；
 *   RS8 快速路由竞态、移动端与深色模式、键盘焦点与无障碍；
 *   RS9 长期路由循环（≥50 轮）稳定性（监听器/Observer/定时器/动画帧/DOM/未决请求/缓存容量/内存采样）；
 *   RS10 SW 更新、离线兼容、在线打开实验室后立即断网的行为与恢复。
 *
 * 断言以确定性结构性指标与行为契约为门禁，毫秒数据仅作为 PERF 证据输出，不作为单次绝对阈值。
 * 用法：node tests/browser/runtime-scalability.spec.js
 * 退出码：0 通过；1 失败；2 环境不可用。
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');
const { generate, SCALES, SEED } = require('../fixtures/synthetic-content');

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
function med(arr) {
  const v = arr.filter(x => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const n = v.length;
  return Math.round((n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2) * 100) / 100;
}

const INIT_INSTRUMENT = `(() => {
  if (window.__m4b2Inst) return;
  const st = window.__m4b2Inst = { intervals: new Set(), rafs: new Set() };
  const _si = window.setInterval, _ci = window.clearInterval;
  window.setInterval = function (fn, ms) {
    const id = _si.apply(this, arguments);
    st.intervals.add(id);
    return id;
  };
  window.clearInterval = function (id) {
    st.intervals.delete(id);
    return _ci.apply(this, arguments);
  };
  const _raf = window.requestAnimationFrame, _caf = window.cancelAnimationFrame;
  window.requestAnimationFrame = function (cb) {
    let id;
    const wrapped = function (ts) { st.rafs.delete(id); return cb(ts); };
    id = _raf.call(window, wrapped);
    st.rafs.add(id);
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    st.rafs.delete(id);
    return _caf.call(window, id);
  };
})();`;

async function newSession(browser, base, opts) {
  const o = opts || {};
  const ctx = await browser.newContext({
    viewport: o.viewport || { width: 1440, height: 900 },
    serviceWorkers: o.sw ? 'allow' : 'block',
    colorScheme: o.colorScheme || 'light'
  });
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    return route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e).slice(0, 300)));
  await page.addInitScript(INIT_INSTRUMENT);
  return { ctx, page, errors };
}

async function openHome(page, base) {
  await page.goto(base + PREFIX + '/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForSelector('#app .article-card', { timeout: 30000 });
  await sleep(250);
}

async function snapshotRuntime(page) {
  return page.evaluate(() => {
    const inst = window.__m4b2Inst || { intervals: new Set(), rafs: new Set() };
    const app = document.getElementById('app');
    return {
      intervals: inst.intervals.size,
      rafs: inst.rafs.size,
      domNodes: document.querySelectorAll('*').length,
      appNodes: app ? app.querySelectorAll('*').length : 0,
      cards: document.querySelectorAll('#app .article-card').length,
      renderCache: (typeof _renderMarkdownCache !== 'undefined') ? _renderMarkdownCache.size : -1,
      searchCache: (typeof _searchResultCache !== 'undefined') ? _searchResultCache.size : -1,
      homeCache: (typeof _homeCardCache !== 'undefined') ? _homeCardCache.size : -1,
      allPosts: (typeof _allPostsCache !== 'undefined') ? _allPostsCache.list.length : -1
    };
  });
}

async function cdpMetrics(client) {
  const res = await client.send('Performance.getMetrics');
  const out = {};
  (res.metrics || []).forEach(m => { out[m.name] = m.value; });
  return out;
}
async function gcAndMetrics(client) {
  try { await client.send('HeapProfiler.collectGarbage'); } catch (e) {}
  await sleep(120);
  try { await client.send('HeapProfiler.collectGarbage'); } catch (e) {}
  await sleep(80);
  return cdpMetrics(client);
}

// 正式产物规模/隔离检查（不依赖浏览器）
function checkProductionIsolation() {
  const dataSrc = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');
  const papersSrc = fs.readFileSync(path.join(ROOT, 'js/papers.js'), 'utf8');
  const posts = new Function(dataSrc + '\nreturn POSTS;')();
  const papersPack = new Function(papersSrc + '\nreturn { PAPERS: PAPERS, MATERIALS: LEARNING_MATERIALS };')();
  const cl = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/content-links.json'), 'utf8'));
  const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  const feed = fs.readFileSync(path.join(ROOT, 'feed.xml'), 'utf8');
  const postPages = fs.readdirSync(path.join(ROOT, 'posts')).filter(f => f.endsWith('.html'));
  const locs = (sitemap.match(/<loc>/g) || []).length;
  check('RS1.1 正式内容规模基线不变（114 文章 / 272 论文 / 531 节点 / 114 静态页 / 131 sitemap）',
    posts.length === 114 && papersPack.PAPERS.length === 272 && cl.nodes.length === 531 &&
    postPages.length === 114 && locs === 131,
    JSON.stringify({ posts: posts.length, papers: papersPack.PAPERS.length, nodes: cl.nodes.length, pages: postPages.length, locs }));

  const prodBlobs = [dataSrc, papersSrc, fs.readFileSync(path.join(ROOT, 'data/content-links.json'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'data/search-index.json'), 'utf8'), sitemap, feed];
  const leaked = prodBlobs.some(b => b.indexOf('syn-post-') !== -1 || b.indexOf('syn-paper-') !== -1);
  const diskSyn = fs.existsSync(path.join(ROOT, 'data/posts/syn-post-0000.md')) ||
    fs.existsSync(path.join(ROOT, 'posts/syn-post-0000.html'));
  check('RS1.2 合成数据不进入正式文章/论文/RSS/sitemap/静态页/搜索索引/磁盘产物',
    !leaked && !diskSyn, JSON.stringify({ leaked, diskSyn }));

  // fixture 确定性 + 三规模统计
  const a1 = generate('A'), a2 = generate('A');
  const same = JSON.stringify(a1.files) === JSON.stringify(a2.files);
  const b = generate('B'), c = generate('C');
  const okStats = a1.stats.posts === 90 && a1.stats.papers === 212 && a1.stats.graphNodes === 447 &&
    b.stats.posts === 300 && b.stats.papers === 1000 && b.stats.graphNodes === 1500 &&
    c.stats.posts === 500 && c.stats.papers === 2000 && c.stats.graphNodes === 3000;
  const hasFeatures = a1.stats.explicitEdges > 50 && a1.stats.seriesEdges > 20 && a1.stats.isolated > 10 &&
    a1.stats.longPostChars >= 50000 &&
    /[\u4e00-\u9fa5]/.test(a1.files['/js/data.js']) && /[A-Za-z]/.test(a1.files['/js/data.js']) &&
    a1.ids.sampleQueryTerms.length >= 4;
  check('RS1.3 固定种子合成 fixture 可复现且含中英文/多分类标签系列/引用/孤立与高连接节点/长文',
    same && okStats && hasFeatures,
    JSON.stringify({ seed: SEED, same, stats: a1.stats }));
  return { a1, b, c };
}

async function runScaleSuite(browser, scaleKey, fx, isFull) {
  const { server, state } = createServer(ROOT, PREFIX);
  state.files = fx.files;
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port;
  const s = await newSession(browser, base);
  const { ctx, page, errors } = s;
  const perf = { scale: scaleKey };
  try {
    await openHome(page, base);
    // ---------------- 首页 ----------------
    const home = await page.evaluate(() => {
      const app = document.getElementById('app');
      const times = [];
      let html = '';
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        html = renderHome();
        times.push(performance.now() - t);
      }
      app.innerHTML = html;
      const tDom = performance.now();
      app.innerHTML = html;
      app.getBoundingClientRect();
      const domMs = performance.now() - tDom;
      return {
        renderMs: times, domMs,
        cards: document.querySelectorAll('#app .article-card').length,
        domNodes: document.querySelectorAll('*').length,
        htmlChars: html.length,
        cv: getComputedStyle(document.querySelector('#app .article-card')).contentVisibility,
        firstText: (document.querySelector('#app .article-card') || {}).textContent || ''
      };
    });
    perf.home = { renderMs: med(home.renderMs), domMs: Math.round(home.domMs * 100) / 100, cards: home.cards, domNodes: home.domNodes, htmlChars: home.htmlChars };
    check('RS2.' + scaleKey + ' 首页卡片数与文章规模一致且 DOM 内容完整',
      home.cards === fx.stats.posts && home.firstText.length > 20 &&
      home.domNodes > fx.stats.posts * 4 && home.htmlChars > fx.stats.posts * 100,
      JSON.stringify(perf.home));
    check('RS2.' + scaleKey + '.cv 文章卡片启用原生 content-visibility 且文本仍可访问',
      home.cv === 'auto' && home.firstText.length > 20, home.cv);

    // ---------------- 搜索 ----------------
    const search = await page.evaluate(async (queries) => {
      try { await loadSearchSources(); } catch (e) {}
      const out = {};
      for (const q of queries) {
        // 冷计算（清空有界结果缓存）
        const cold = [];
        let first = null;
        for (let i = 0; i < 3; i++) {
          _searchResultCache.clear();
          const t = performance.now();
          const b = collectSearchResults(q);
          cold.push(performance.now() - t);
          if (!first) first = JSON.parse(JSON.stringify({
            total: b.total,
            counts: { post: b.groups.post.length, course: b.groups.course.length, paper: b.groups.paper.length, material: b.groups.material.length },
            topPost: b.groups.post.slice(0, 8).map(r => r.id),
            topPaper: b.groups.paper.slice(0, 5).map(r => r.id),
            discovery: (b.discovery || []).length
          }));
        }
        // 缓存命中一致性
        _searchResultCache.clear();
        const b1 = collectSearchResults(q);
        const b2 = collectSearchResults(q);
        const json1 = JSON.stringify({ groups: b1.groups, total: b1.total, discovery: b1.discovery });
        const json2 = JSON.stringify({ groups: b2.groups, total: b2.total, discovery: b2.discovery });
        // 排序守恒校验：每组按 compareSearchResults 单调
        let sortedOk = true;
        for (const k of Object.keys(b1.groups)) {
          const arr = b1.groups[k];
          for (let i = 1; i < arr.length; i++) if (compareSearchResults(arr[i - 1], arr[i]) > 0) { sortedOk = false; break; }
        }
        // DOM 渲染（默认全部分类、未展开；按实际 bundle 计算精确期望条数：最佳匹配 + 技术入口 + 每类前 6）
        resetSearchExpanded();
        _searchFilterType = 'all';
        const bundleDom = collectSearchResults(q);
        const bestInfo = selectSearchBestMatch(bundleDom);
        const bestReady = (bestInfo && bestInfo.state === 'ready' && bestInfo.result) ? 1 : 0;
        const bestKeyDom = bestReady ? searchResultKey(bestInfo.result) : '';
        let groupDom = 0;
        for (const t of ['post', 'course', 'paper', 'material']) {
          const rem = bestKeyDom ? bundleDom.groups[t].filter(r => searchResultKey(r) !== bestKeyDom).length : bundleDom.groups[t].length;
          if (rem > 0) groupDom += Math.min(6, rem);
        }
        const discAll = bundleDom.discovery || [];
        const discItems = bestKeyDom ? discAll.filter(r => searchResultKey(r) !== bestKeyDom) : discAll;
        const promoted = bestKeyDom ? discAll.some(r => searchResultKey(r) === bestKeyDom) : false;
        const discDom = Math.min(4 - (promoted ? 1 : 0), discItems.length);
        const expectedDom = bestReady + groupDom + discDom;
        const app = document.getElementById('app');
        const tDom = performance.now();
        app.innerHTML = renderGlobalSearch(q);
        const domMs = performance.now() - tDom;
        const domResults = app.querySelectorAll('[data-search-result]').length;
        out[q] = {
          coldMs: cold,
          sameCached: json1 === json2,
          sortedOk,
          total: b1.total,
          sumGroups: b1.groups.post.length + b1.groups.course.length + b1.groups.paper.length + b1.groups.material.length,
          uniqueIds: (() => {
            const seen = new Set();
            let dup = 0;
            for (const k of Object.keys(b1.groups)) for (const r of b1.groups[k]) {
              const key = k + ':' + r.id;
              if (seen.has(key)) dup++; else seen.add(key);
            }
            return dup === 0;
          })(),
          counts: first.counts,
          topPost: first.topPost,
          topPaper: first.topPaper,
          domResults, expectedDom, domMs, domNodes: app.querySelectorAll('*').length
        };
      }
      // 缓存容量有界：20 个不同查询后 ≤ 12
      _searchResultCache.clear();
      for (let i = 0; i < 20; i++) collectSearchResults('合成容量测试词' + i);
      out.cacheSizeAfter20 = _searchResultCache.size;
      searchQuery = '';
      const app = document.getElementById('app');
      app.innerHTML = renderHome();
      return out;
    }, ['SLAM', '合成压力测试', '重复关键词']);
    const qs = ['SLAM', '合成压力测试', '重复关键词'];
    perf.search = {};
    for (const q of qs) {
      const r = search[q];
      perf.search[q] = { coldMs: med(r.coldMs), total: r.total, counts: r.counts, domMs: Math.round(r.domMs * 100) / 100 };
      check('RS3.' + scaleKey + '.' + qs.indexOf(q) + ' 搜索数量守恒/去重/排序/缓存一致性/DOM 数量',
        r.sameCached && r.sortedOk && r.total === r.sumGroups && r.uniqueIds &&
        r.total > 0 && r.domResults === r.expectedDom && r.domNodes > 0,
        JSON.stringify({ total: r.total, sum: r.sumGroups, dom: r.domResults, exp: r.expectedDom, cold: perf.search[q].coldMs }));
    }
    check('RS3.' + scaleKey + '.cap 搜索缓存有界（≤12）', search.cacheSizeAfter20 <= 12, search.cacheSizeAfter20);
    check('RS3.' + scaleKey + '.dom 大结果集默认分批渲染（每类最多 6 条，不渲染全量）',
      search['SLAM'].domResults <= 24 && search['SLAM'].domResults < search['SLAM'].total,
      JSON.stringify({ dom: search['SLAM'].domResults, total: search['SLAM'].total }));

    // ---------------- 技术导航 ----------------
    const tech = await page.evaluate(async () => {
      try { await Promise.all([loadTechNav(), loadContentLinksIndex()]); } catch (e) {}
      const idx = typeof _contentLinksIndex !== 'undefined' ? _contentLinksIndex : null;
      const times = [];
      let m1 = null, m2 = null;
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        const m = TechNavigation.buildModel(getAllPosts(), idx);
        times.push(performance.now() - t);
        if (i === 0) m1 = m; else m2 = m;
      }
      let html = '', renderMs = 0;
      try {
        const parsed = TechNavigation.parseHash('#/tech');
        const t = performance.now();
        const page = TechNavigation.renderPage(parsed, m1);
        renderMs = performance.now() - t;
        html = page.html || '';
      } catch (e) {}
      return {
        buildMs: times, renderMs,
        series: ((m1 && m1.core) || []).length + ((m1 && m1.extras) || []).length,
        routes: m1 && m1.routes ? m1.routes.length : 0,
        deterministic: JSON.stringify(m1) === JSON.stringify(m2),
        htmlChars: html.length
      };
    });
    perf.techNav = { buildMs: med(tech.buildMs), renderMs: Math.round(tech.renderMs * 100) / 100, series: tech.series, routes: tech.routes };
    check('RS4.' + scaleKey + ' 技术导航多系列/多阶段学习路线模型与渲染一致',
      tech.series >= 8 && tech.routes >= 3 && tech.deterministic && tech.htmlChars > 500,
      JSON.stringify(perf.techNav));

    // ---------------- 图谱 ----------------
    await page.evaluate(() => { location.hash = '#/graph'; });
    await page.waitForSelector('#graphRoot.graph-mounted .graph-node', { timeout: 180000 });
    await sleep(150);
    const graph = await page.evaluate(() => {
      const perfData = Object.assign({}, window.__graphPerf || {});
      const nodesTotal = document.querySelectorAll('#graphRoot .graph-node').length;
      const edgesTotal = document.querySelectorAll('#graphRoot .graph-edge').length;
      const n0 = document.querySelector('#graphRoot .graph-node');
      const tSel = performance.now();
      n0.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const selectMs = performance.now() - tSel;
      const afterSelect = {
        sameRef: document.querySelector('#graphRoot .graph-node') === n0,
        selected: n0.classList.contains('selected'),
        detailLen: (document.querySelector('#graphRoot .graph-detail') || { textContent: '' }).textContent.length
      };
      // 搜索高亮：不重建节点 DOM
      const input = document.querySelector('.graph-search-input');
      const q = '合成';
      const tQ = performance.now();
      input.value = q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const searchMs = performance.now() - tQ;
      const afterSearch = {
        sameRef: document.querySelector('#graphRoot .graph-node') === n0,
        matches: document.querySelectorAll('#graphRoot .graph-node.match').length
      };
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      // 一跳邻居
      const oneHopBtn = Array.from(document.querySelectorAll('.graph-actions button')).find(b => b.textContent === '一跳邻居');
      const tH = performance.now();
      oneHopBtn.click();
      const oneHopMs = performance.now() - tH;
      const afterOneHop = {
        nodes: document.querySelectorAll('#graphRoot .graph-node').length,
        pressed: oneHopBtn.getAttribute('aria-pressed'),
        stats: (document.querySelector('#graphRoot .graph-stats') || { textContent: '' }).textContent
      };
      oneHopBtn.click();
      const restoredNodes = document.querySelectorAll('#graphRoot .graph-node').length;
      // 类型筛选
      const chip = document.querySelector('.graph-chip[data-type="post"]');
      const tF = performance.now();
      chip.click();
      const filterMs = performance.now() - tF;
      const afterFilter = {
        nodes: document.querySelectorAll('#graphRoot .graph-node').length,
        allPost: Array.from(document.querySelectorAll('#graphRoot .graph-node')).every(n => n.classList.contains('graph-node-post'))
      };
      chip.click();
      // 缩放
      const svg = document.querySelector('.graph-svg');
      const vbBefore = svg.getAttribute('viewBox');
      const tZ = performance.now();
      svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, clientX: 300, clientY: 200 }));
      const zoomMs = performance.now() - tZ;
      const vbAfter = svg.getAttribute('viewBox');
      // 列表视图（按需构建全量条目）
      const listBtn = Array.from(document.querySelectorAll('.graph-actions button')).find(b => b.textContent === '列表视图');
      const tL = performance.now();
      listBtn.click();
      const listMs = performance.now() - tL;
      const listItems = document.querySelectorAll('.graph-list-item').length;
      const focusedFirst = document.activeElement && document.activeElement.classList.contains('graph-list-item');
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const focusedSecond = document.activeElement === document.querySelectorAll('.graph-list-item')[1];
      listBtn.click();
      return {
        perfData, nodesTotal, edgesTotal, selectMs, afterSelect, searchMs, afterSearch,
        oneHopMs, afterOneHop, restoredNodes, filterMs, afterFilter,
        zoomMs, vbChanged: vbBefore !== vbAfter, listMs, listItems, focusedFirst, focusedSecond,
        finalNodes: document.querySelectorAll('#graphRoot .graph-node').length
      };
    });
    perf.graph = {
      modelMs: graph.perfData.modelMs, layoutMs: graph.perfData.layoutMs,
      nodes: graph.perfData.nodes, edges: graph.perfData.edges, visibleEdges: graph.perfData.visibleEdges,
      domNodes: graph.nodesTotal, selectMs: Math.round(graph.selectMs * 100) / 100,
      searchMs: Math.round(graph.searchMs * 100) / 100, filterMs: Math.round(graph.filterMs * 100) / 100,
      oneHopMs: Math.round(graph.oneHopMs * 100) / 100, listMs: Math.round(graph.listMs * 100) / 100
    };
    check('RS5.' + scaleKey + '.1 图谱模型节点/可见边与渲染 DOM 一致（推断边受 300 上限约束，真实边不裁剪）',
      graph.perfData.nodes === fx.stats.graphNodes && graph.nodesTotal === graph.perfData.nodes &&
      graph.edgesTotal === graph.perfData.visibleEdges &&
      graph.edgesTotal <= Math.max(300, graph.perfData.edges) &&
      graph.edgesTotal >= Math.min(300, graph.perfData.edges),
      JSON.stringify(perf.graph));
    check('RS5.' + scaleKey + '.2 选中与搜索高亮不重建节点 DOM（局部更新）',
      graph.afterSelect.sameRef && graph.afterSelect.selected && graph.afterSelect.detailLen > 0 &&
      graph.afterSearch.sameRef && graph.afterSearch.matches > 0,
      JSON.stringify({ sel: graph.afterSelect, search: graph.afterSearch }));
    check('RS5.' + scaleKey + '.3 一跳邻居局部展示并保留全图恢复能力',
      graph.afterOneHop.nodes < graph.nodesTotal && graph.afterOneHop.nodes >= 2 &&
      graph.afterOneHop.pressed === 'true' && /一跳局部视图/.test(graph.afterOneHop.stats) &&
      graph.restoredNodes === graph.nodesTotal,
      JSON.stringify({ oneHop: graph.afterOneHop.nodes, total: graph.nodesTotal, restored: graph.restoredNodes }));
    check('RS5.' + scaleKey + '.4 类型筛选/缩放/列表视图（全量节点+键盘）行为一致',
      graph.afterFilter.nodes > 0 && graph.afterFilter.nodes < graph.nodesTotal && graph.afterFilter.allPost &&
      graph.vbChanged && graph.listItems === graph.nodesTotal && graph.focusedFirst && graph.focusedSecond &&
      graph.finalNodes === graph.nodesTotal,
      JSON.stringify({ filter: graph.afterFilter, vb: graph.vbChanged, list: graph.listItems, total: graph.nodesTotal }));

    // 退出路由资源释放
    await page.evaluate(() => { location.hash = '#/'; });
    await page.waitForFunction(() => !!document.querySelector('#app .article-card') && !document.getElementById('graphRoot'), null, { timeout: 30000 });
    const graphGone = await page.evaluate(() => !document.getElementById('graphRoot') && document.querySelectorAll('.graph-node').length === 0);
    check('RS5.' + scaleKey + '.5 退出图谱路由后释放 DOM 与挂载点', graphGone, graphGone);

    if (isFull) {
      // ---------------- 知识中心 ----------------
      const seedRes = await page.evaluate(async (seed) => {
        try {
          await Knowledge.init();
          for (const p of seed.favorites) await Knowledge.setFlag('post', p.refId, 'fav', true, { title: p.title });
          for (const p of seed.history) await Knowledge.recordView('post', p.refId, { title: p.title });
          for (const p of seed.progress) await Knowledge.saveProgress('post', p.refId, p.progress);
          return { ok: true, counts: await Knowledge.counts() };
        } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
      }, fx.seedKnowledge);
      await page.evaluate(() => { location.hash = '#/knowledge?tab=history'; });
      await page.waitForFunction(() => {
        const app = document.getElementById('app');
        return location.hash.indexOf('#/knowledge') === 0 && app && app.textContent.length > 150 && !/正在加载/.test(app.textContent);
      }, null, { timeout: 60000 });
      await sleep(250);
      const km = await page.evaluate((titleSample) => {
        const app = document.getElementById('app');
        return {
          textLen: (app.textContent || '').length,
          hasTitle: (app.textContent || '').indexOf(titleSample) !== -1,
          nodes: app.querySelectorAll('*').length
        };
      }, fx.seedKnowledge.history[0].title);
      check('RS6.A 知识中心读取用户收藏/历史/进度种子并渲染历史列表',
        seedRes.ok && seedRes.counts && km.textLen > 200 && km.hasTitle,
        JSON.stringify({ seed: seedRes.ok, counts: seedRes.counts, hasTitle: km.hasTitle }));

      // ---------------- 长文章 / 文章切换 ----------------
      async function navPost(id) {
        const t = Date.now();
        await page.evaluate(x => { window.__m4b2PostStart = performance.now(); location.hash = '#/post/' + x; }, id);
        await page.waitForFunction(() => {
          const b = document.querySelector('.article-detail-body');
          return !!b && b.textContent.length > 50;
        }, null, { timeout: 120000 });
        const ms = await page.evaluate(() => performance.now() - window.__m4b2PostStart);
        await sleep(120);
        return Math.round(ms * 100) / 100;
      }
      const longMs = await navPost(fx.ids.longPost);
      const longInfo = await page.evaluate(() => ({
        bodyLen: (document.querySelector('.article-detail-body') || { textContent: '' }).textContent.length,
        tocLinks: document.querySelectorAll('#tocPanel .toc-link').length,
        domNodes: document.querySelectorAll('*').length,
        bodyHead: (document.querySelector('.article-detail-body') || { textContent: '' }).textContent.slice(0, 120)
      }));
      const secondMs = await navPost(fx.ids.posts[1]);
      const backMs = await navPost(fx.ids.longPost);
      const backInfo = await page.evaluate(() => ({
        bodyLen: (document.querySelector('.article-detail-body') || { textContent: '' }).textContent.length,
        bodyHead: (document.querySelector('.article-detail-body') || { textContent: '' }).textContent.slice(0, 120),
        cacheSize: _renderMarkdownCache.size
      }));
      perf.post = { longMs, secondMs, backMs, bodyLen: longInfo.bodyLen, tocLinks: longInfo.tocLinks, domNodes: longInfo.domNodes };
      check('RS6.B 长文章渲染/目录生成且返回时复用缓存结果一致',
        longInfo.bodyLen > 50000 && longInfo.tocLinks >= 10 && longInfo.domNodes > 100 &&
        backInfo.bodyLen === longInfo.bodyLen && backInfo.bodyHead === longInfo.bodyHead &&
        backInfo.cacheSize <= 40,
        JSON.stringify(perf.post));

      // ---------------- 缓存失效与内容更新 ----------------
      const cacheTest = await page.evaluate(async () => {
        // Markdown 缓存世代与容量上限
        const before = _renderMarkdownCache.size;
        renderMarkdown('## 合成缓存测试 A');
        const a1 = renderMarkdown('## 合成缓存测试 A');
        _renderEpoch++;
        renderMarkdown('## 合成缓存测试 A');
        const afterEpoch = _renderMarkdownCache.size;
        for (let i = 0; i < 60; i++) renderMarkdown('## 合成容量测试 ' + i);
        const capSize = _renderMarkdownCache.size;
        // 用户文章新增 → 首页/搜索/文章映射全部生效
        const baseCount = getAllPosts().length;
        const userPost = {
          id: 'syn-user-1', title: '合成用户更新测试', date: '2030-01-01',
          tags: ['Synth-Alpha'], excerpt: '用户更新摘要', content: '# 用户更新正文\n\n用户更新关键词内容'
        };
        USER_POSTS.push(userPost);
        const afterAddCount = getAllPosts().length;
        const firstPost = getAllPosts()[0];
        const homeAdd = renderHome();
        const searchAdd = collectSearchResults('用户更新关键词');
        const searchHitAdd = searchAdd.groups.post.some(r => r.id === 'syn-user-1');
        // 修改标题/摘要 → 缓存失效
        USER_POSTS[0].title = '合成用户更新测试-改';
        USER_POSTS[0].excerpt = '用户更新摘要-改';
        const firstPost2 = getAllPosts()[0];
        const homeMod = renderHome();
        const searchMod = collectSearchResults('用户更新测试-改');
        const searchHitMod = searchMod.groups.post.some(r => r.id === 'syn-user-1');
        const oldHitGone = !searchMod.groups.post.some(r => r.title === '合成用户更新测试' && r.id === 'syn-user-1');
        // 删除恢复
        USER_POSTS.pop();
        const restoredCount = getAllPosts().length;
        const homeRestored = renderHome();
        searchQuery = '';
        document.getElementById('app').innerHTML = homeRestored;
        return {
          before, a1Len: a1.length, afterEpoch, capSize, baseCount, afterAddCount, restoredCount,
          firstId: firstPost.id, firstTitle: firstPost.title,
          homeAddHas: homeAdd.indexOf('syn-user-1') !== -1,
          searchHitAdd, firstTitle2: firstPost2.title,
          homeModHas: homeMod.indexOf('合成用户更新测试-改') !== -1,
          searchHitMod, oldHitGone,
          restoredCards: document.querySelectorAll('#app .article-card').length,
          searchCacheSize: _searchResultCache.size,
          homeCacheSize: _homeCardCache.size
        };
      });
      check('RS7.1 Markdown 缓存带世代身份且容量有界（≤40）',
        cacheTest.afterEpoch > cacheTest.before && cacheTest.capSize <= 40 && cacheTest.capSize >= 30,
        JSON.stringify({ before: cacheTest.before, afterEpoch: cacheTest.afterEpoch, cap: cacheTest.capSize }));
      check('RS7.2 用户文章新增/修改/删除后首页与搜索缓存正确失效',
        cacheTest.afterAddCount === cacheTest.baseCount + 1 && cacheTest.restoredCount === cacheTest.baseCount &&
        cacheTest.firstId === 'syn-user-1' && cacheTest.homeAddHas && cacheTest.searchHitAdd &&
        cacheTest.firstTitle2 === '合成用户更新测试-改' && cacheTest.homeModHas && cacheTest.searchHitMod && cacheTest.oldHitGone &&
        cacheTest.restoredCards === cacheTest.baseCount && cacheTest.homeCacheSize <= 800 && cacheTest.searchCacheSize <= 12,
        JSON.stringify({ add: cacheTest.afterAddCount, restored: cacheTest.restoredCount, hitAdd: cacheTest.searchHitAdd, hitMod: cacheTest.searchHitMod, oldGone: cacheTest.oldHitGone }));

      // ---------------- 快速路由竞态 ----------------
      await page.evaluate(() => {
        location.hash = '#/post/' + window.__m4b2LongId;
      }).catch(() => {});
      // 用真实 id 连发切换
      await page.evaluate((ids) => {
        location.hash = '#/post/' + ids.long;
        location.hash = '#/post/' + ids.second;
        location.hash = '#/graph';
        location.hash = '#/post/' + ids.long;
        location.hash = '#/';
      }, { long: fx.ids.longPost, second: fx.ids.posts[1] });
      await page.waitForFunction(() => location.hash === '#/' && document.querySelectorAll('#app .article-card').length > 0, null, { timeout: 30000 });
      await sleep(400);
      const race = await page.evaluate(() => ({
        hash: location.hash,
        cards: document.querySelectorAll('#app .article-card').length,
        graphRoot: !!document.getElementById('graphRoot'),
        title: document.title
      }));
      check('RS8.1 快速连续路由切换后页面只呈现最终路由且无旧异步结果覆盖',
        race.hash === '#/' && race.cards === fx.stats.posts && !race.graphRoot && errors.length === 0,
        JSON.stringify({ race, errors: errors.slice(0, 2) }));
    }
  } catch (e) {
    check('RS0.' + scaleKey + ' 规模用例执行完成', false, String(e && e.message || e).slice(0, 200));
  } finally {
    await ctx.close().catch(() => {});
    await new Promise(r => server.close(r));
  }
  return perf;
}

async function runMobileDark(browser, fx) {
  const { server, state } = createServer(ROOT, PREFIX);
  state.files = fx.files;
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port;
  const s = await newSession(browser, base, { viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  const { ctx, page, errors } = s;
  try {
    await openHome(page, base);
    const home = await page.evaluate(() => {
      const card = document.querySelector('#app .article-card');
      const link = card ? card.querySelector('a') : null;
      if (link) link.focus();
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        cards: document.querySelectorAll('#app .article-card').length,
        bg: getComputedStyle(document.body).backgroundColor,
        color: link ? getComputedStyle(link).color : '',
        focused: document.activeElement === link,
        cv: card ? getComputedStyle(card).contentVisibility : '',
        searchAria: document.getElementById('searchInput') ? document.getElementById('searchInput').getAttribute('aria-label') || document.getElementById('searchInput').getAttribute('placeholder') || '' : ''
      };
    });
    check('RS8.2 移动端深色首页无横向溢出、卡片可见可聚焦且保留无障碍属性',
      home.overflow <= 1 && home.cards === fx.stats.posts && home.color && home.color !== home.bg &&
      home.focused && home.cv === 'auto' && home.searchAria.length > 0,
      JSON.stringify({ overflow: home.overflow, cards: home.cards, focused: home.focused, cv: home.cv }));
    await page.evaluate(() => { location.hash = '#/graph'; });
    await page.waitForSelector('#graphRoot.graph-mounted .graph-node', { timeout: 120000 });
    await sleep(150);
    const graph = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      nodes: document.querySelectorAll('#graphRoot .graph-node').length,
      rootW: document.getElementById('graphRoot').getBoundingClientRect().width
    }));
    check('RS8.3 移动端深色图谱渲染完整且无横向溢出',
      graph.nodes === fx.stats.graphNodes && graph.overflow <= 1 && graph.rootW > 100,
      JSON.stringify(graph));
    await page.evaluate(x => { location.hash = '#/post/' + x; }, fx.ids.longPost);
    await page.waitForSelector('.article-detail-body', { timeout: 120000 });
    await sleep(200);
    const post = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      len: (document.querySelector('.article-detail-body') || { textContent: '' }).textContent.length
    }));
    check('RS8.4 移动端深色长文章可读且无横向溢出',
      post.len > 50000 && post.overflow <= 1 && errors.length === 0,
      JSON.stringify({ len: post.len, overflow: post.overflow, errors: errors.slice(0, 2) }));
  } catch (e) {
    check('RS8.0 移动端与深色用例执行完成', false, String(e && e.message || e).slice(0, 200));
  } finally {
    await ctx.close().catch(() => {});
    await new Promise(r => server.close(r));
  }
}

async function runStability(browser) {
  const { server, state } = createServer(ROOT, PREFIX);
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port;
  const s = await newSession(browser, base);
  const { ctx, page, errors } = s;
  const client = await ctx.newCDPSession(page);
  await client.send('Performance.enable');
  await client.send('HeapProfiler.enable');
  let inflight = 0, maxInflight = 0, reqFailed = 0;
  page.on('request', () => { inflight++; if (inflight > maxInflight) maxInflight = inflight; });
  page.on('requestfinished', () => { inflight = Math.max(0, inflight - 1); });
  page.on('requestfailed', () => { inflight = Math.max(0, inflight - 1); reqFailed++; });
  const checkpoints = [];
  let loopsDone = 0;
  try {
    await openHome(page, base);
    // 生产文章 id（用于循环切换/故障恢复）
    const postIds = await page.evaluate(() => getAllPosts().slice(0, 70).map(p => p.id));
    const faultIds = postIds.slice(55, 60);
    async function checkpoint(label) {
      // 回到首页并等待稳定
      await page.evaluate(() => { location.hash = '#/'; });
      await page.waitForFunction(() => location.hash === '#/' && document.querySelectorAll('#app .article-card').length > 5, null, { timeout: 20000 });
      await sleep(250);
      const rt = await snapshotRuntime(page);
      const m = await gcAndMetrics(client);
      checkpoints.push({
        label, loops: loopsDone, inflight, reqFailed,
        listeners: m.JSEventListeners, nodes: m.Nodes, documents: m.Documents,
        heapUsed: Math.round(m.JSHeapUsedSize / 1024), heapTotal: Math.round(m.JSHeapTotalSize / 1024),
        runtime: rt
      });
    }
    await checkpoint('baseline');

    async function waitHome() {
      await page.evaluate(() => { location.hash = '#/'; });
      await page.waitForFunction(() => location.hash === '#/' && document.querySelectorAll('#app .article-card').length > 5, null, { timeout: 20000 });
    }
    // 注意：不使用 page.waitForSelector / page.$（其 ElementHandle 会保留匹配到的 DOM 子树，
    // 造成「资源泄漏」的测量假象）；统一用 waitForFunction + 页内点击，不持有 DOM 句柄。
    const waitPostBody = () => page.waitForFunction(() => !!document.querySelector('.article-detail-body'), null, { timeout: 20000 });
    const waitGraph = () => page.waitForFunction(() => !!document.querySelector('#graphRoot.graph-mounted .graph-node'), null, { timeout: 20000 });
    async function loopOnce(kind, idx) {
      if (kind === 'home-post') {
        const id = postIds[(idx * 2) % 10];
        await page.evaluate(x => { location.hash = '#/post/' + x; }, id);
        await waitPostBody();
        await sleep(40);
        await waitHome();
      } else if (kind === 'search') {
        await page.fill('#searchInput', idx % 2 ? 'SLAM' : '机器人 控制');
        await sleep(240);
        await page.fill('#searchInput', '');
        await sleep(120);
        await waitHome();
      } else if (kind === 'graph') {
        await page.evaluate(() => { location.hash = '#/graph'; });
        await waitGraph();
        await page.evaluate(() => { const c = document.querySelector('.graph-chip[data-type="post"]'); if (c) c.click(); });
        await sleep(60);
        await waitHome();
      } else if (kind === 'lab') {
        await page.evaluate(() => { location.hash = '#/lab/robot-2r'; });
        await page.waitForFunction(() => !!document.querySelector('#robotStage'), null, { timeout: 20000 });
        await page.evaluate(() => { const b = document.querySelector('#robotBranchDown'); if (b) b.click(); });
        await sleep(60);
        await waitHome();
      } else if (kind === 'knowledge-tech') {
        await page.evaluate(() => { location.hash = '#/knowledge?tab=history'; });
        await page.waitForFunction(() => {
          const app = document.getElementById('app');
          return location.hash.indexOf('#/knowledge') === 0 && app && app.textContent.length > 150 && !/正在加载/.test(app.textContent);
        }, null, { timeout: 20000 });
        await page.evaluate(() => { location.hash = '#/tech'; });
        await page.waitForFunction(() => {
          const app = document.getElementById('app');
          return location.hash.indexOf('#/tech') === 0 && app && app.textContent.length > 200 && !/正在加载/.test(app.textContent);
        }, null, { timeout: 20000 });
        await sleep(40);
        await waitHome();
      } else if (kind === 'history') {
        const id = postIds[1];
        await page.evaluate(x => { location.hash = '#/post/' + x; }, id);
        await waitPostBody();
        await page.evaluate(() => { location.hash = '#/graph'; });
        await waitGraph();
        await page.goBack();
        await waitPostBody();
        await page.goForward();
        await waitGraph();
        await waitHome();
      } else if (kind === 'fault-recover') {
        const id = faultIds[idx % faultIds.length];
        state.faults['/data/posts/' + id + '.md'] = 500;
        await page.evaluate(x => { location.hash = '#/post/' + x; }, id);
        await sleep(350);
        const failedShown = await page.evaluate(() => {
          const app = document.getElementById('app');
          return !!app && app.textContent.length > 10;
        });
        delete state.faults['/data/posts/' + id + '.md'];
        await waitHome();
        await page.evaluate(x => { location.hash = '#/post/' + x; }, id);
        await waitPostBody();
        await sleep(40);
        await waitHome();
        return failedShown;
      }
      return true;
    }
    const plan = [];
    for (let i = 0; i < 10; i++) plan.push('home-post');
    for (let i = 0; i < 8; i++) plan.push('search');
    for (let i = 0; i < 8; i++) plan.push('graph');
    for (let i = 0; i < 8; i++) plan.push('lab');
    for (let i = 0; i < 8; i++) plan.push('knowledge-tech');
    for (let i = 0; i < 4; i++) plan.push('history');
    for (let i = 0; i < 4; i++) plan.push('fault-recover');
    // 预热：每种路由各走 1 轮，装载按需脚本/搜索语料/知识库与个人模块，再建立 warmup 基线，
    // 这样 50 轮测量只反映持续运行中的增长（区分一次性模块加载与真实泄漏）。
    const kinds = ['home-post', 'search', 'graph', 'lab', 'knowledge-tech', 'history', 'fault-recover'];
    for (let i = 0; i < kinds.length; i++) await loopOnce(kinds[i], i);
    await sleep(400);
    await checkpoint('warmup');
    // 正式测量：共 50 轮代表性路由循环
    let faultOk = true;
    for (let i = 0; i < plan.length; i++) {
      const r = await loopOnce(plan[i], i);
      if (plan[i] === 'fault-recover' && !r) faultOk = false;
      loopsDone = i + 1;
      if (loopsDone === 25) await checkpoint('mid25');
    }
    await sleep(500);
    await checkpoint('final50');
    const warm = checkpoints.filter(c => c.label === 'warmup').pop();
    const mid = checkpoints.find(c => c.label === 'mid25');
    const fin = checkpoints[checkpoints.length - 1];
    check('RS9.1 完成 50 轮代表性路由循环且无未捕获异常',
      loopsDone === 50 && errors.length === 0 && faultOk,
      JSON.stringify({ loops: loopsDone, warmupLoops: kinds.length, errors: errors.slice(0, 2), faultOk }));
    check('RS9.2 事件监听器/定时器/动画帧无持续增长',
      fin.listeners - mid.listeners <= 20 && fin.listeners - warm.listeners <= 40 &&
      fin.runtime.intervals <= warm.runtime.intervals + 1 && fin.runtime.rafs <= 1,
      JSON.stringify({ listeners: [warm.listeners, mid.listeners, fin.listeners], intervals: fin.runtime.intervals, rafs: fin.runtime.rafs }));
    check('RS9.3 DOM 节点与未决请求回到稳定基线',
      Math.abs(fin.nodes - mid.nodes) <= 60 && Math.abs(fin.nodes - warm.nodes) <= 120 &&
      Math.abs(fin.runtime.domNodes - warm.runtime.domNodes) <= 20 &&
      fin.runtime.cards === warm.runtime.cards && fin.inflight <= 1 && fin.runtime.allPosts === warm.runtime.allPosts,
      JSON.stringify({ nodes: [warm.nodes, mid.nodes, fin.nodes], domNodes: [warm.runtime.domNodes, fin.runtime.domNodes], cards: fin.runtime.cards, inflight: fin.inflight, maxInflight }));
    check('RS9.4 各类缓存容量有界（Markdown≤40 / 搜索≤12 / 卡片≤800）',
      fin.runtime.renderCache >= 0 && fin.runtime.renderCache <= 40 &&
      fin.runtime.searchCache >= 0 && fin.runtime.searchCache <= 12 &&
      fin.runtime.homeCache >= 0 && fin.runtime.homeCache <= 800,
      JSON.stringify({ render: fin.runtime.renderCache, search: fin.runtime.searchCache, home: fin.runtime.homeCache }));
    check('RS9.5 强制 GC 后堆内存无持续泄漏（25→50 轮稳态增量与总增量均在合理缓存/GC 波动范围内）',
      fin.heapUsed - mid.heapUsed <= 3072 && fin.heapUsed - warm.heapUsed <= 6144,
      JSON.stringify({ heapKB: [warm.heapUsed, mid.heapUsed, fin.heapUsed], deltaMidKB: fin.heapUsed - mid.heapUsed, deltaWarmKB: fin.heapUsed - warm.heapUsed, reqFailed }));
    console.log('PERF stability ' + JSON.stringify(checkpoints));
  } catch (e) {
    check('RS9.0 长期路由循环用例执行完成', false, String(e && e.message || e).slice(0, 240));
  } finally {
    await ctx.close().catch(() => {});
    await new Promise(r => server.close(r));
  }
}

async function runSwOffline(browser) {
  const { server, state } = createServer(ROOT, PREFIX);
  const port = await listen(server, 0);
  const base = 'http://127.0.0.1:' + port;
  // ---- 离线 + 更新 ----
  const s = await newSession(browser, base, { sw: true });
  try {
    const p = s.page;
    await p.goto(base + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
    await p.waitForFunction(() => !!navigator.serviceWorker && !!navigator.serviceWorker.controller, null, { timeout: 45000 });
    await p.waitForSelector('#app .article-card', { timeout: 20000 });
    check('RS10.1 SW 激活并控制页面（保留安装/激活契约）', true, 'controlled');
    // 离线首页
    await s.ctx.setOffline(true);
    await p.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
    let offCards = 0;
    try {
      await p.waitForFunction(() => document.querySelectorAll('#app .article-card').length >= 5, null, { timeout: 20000 });
      offCards = await p.evaluate(() => document.querySelectorAll('#app .article-card').length);
    } catch (e) { offCards = 0; }
    check('RS10.2 离线重载首页仍渲染正式文章列表', offCards === 114, offCards);
    await s.ctx.setOffline(false);
    // 离线访问已缓存文章
    await p.evaluate(() => { location.hash = '#/post/robot-grasping-survey'; });
    await p.waitForSelector('.article-detail-body', { timeout: 30000 });
    await sleep(400);
    await s.ctx.setOffline(true);
    await p.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
    let offPostLen = 0;
    try {
      await p.waitForFunction(() => {
        const b = document.querySelector('.article-detail-body');
        return !!b && b.textContent.length > 200;
      }, null, { timeout: 20000 });
      offPostLen = await p.evaluate(() => document.querySelector('.article-detail-body').textContent.length);
    } catch (e) { offPostLen = 0; }
    check('RS10.3 离线重载已缓存文章仍可阅读', offPostLen > 200, offPostLen);
    await s.ctx.setOffline(false);
    // SW 更新换代（CACHE_VERSION 递增后缓存名换代且页面正常）
    await p.evaluate(() => { location.hash = '#/'; });
    await p.waitForFunction(() => document.querySelectorAll('#app .article-card').length >= 5, null, { timeout: 20000 }).catch(() => {});
    state.swBump = true;
    await p.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
    let newCache = false, cacheKeys = [];
    try {
      // 在 Node 侧轮询：等待新版本 SW 完成安装/激活并生成 -t2 缓存（不依赖 async 谓词语义）
      for (let i = 0; i < 60; i++) {
        try { cacheKeys = await p.evaluate(async () => (await caches.keys()).sort()); } catch (e) { cacheKeys = []; }
        if (cacheKeys.some(k => /-t2$/.test(k))) { newCache = true; break; }
        await sleep(500);
      }
    } catch (e) { newCache = false; }
    let afterUpdateCards = 0;
    try {
      await p.waitForFunction(() => document.querySelectorAll('#app .article-card').length >= 5, null, { timeout: 20000 });
      afterUpdateCards = await p.evaluate(() => document.querySelectorAll('#app .article-card').length);
    } catch (e) { afterUpdateCards = 0; }
    check('RS10.4 SW 版本更新生成新缓存版本且页面仍可正常渲染',
      newCache && afterUpdateCards >= 5 && cacheKeys.some(k => /-t2$/.test(k)),
      JSON.stringify({ newCache, cacheKeys: cacheKeys.slice(-3), cards: afterUpdateCards }));
    state.swBump = false;
  } catch (e) {
    check('RS10.0 SW 离线/更新用例执行完成', false, String(e && e.message || e).slice(0, 200));
  } finally {
    await s.ctx.close().catch(() => {});
  }

  // ---- 在线打开实验室后立即断网 ----
  const s2 = await newSession(browser, base, { sw: true });
  try {
    const p = s2.page;
    await p.goto(base + PREFIX + '/', { waitUntil: 'load', timeout: 60000 });
    await p.waitForFunction(() => !!navigator.serviceWorker && !!navigator.serviceWorker.controller, null, { timeout: 45000 });
    await p.waitForSelector('#app .article-card', { timeout: 20000 });
    await p.evaluate(() => { location.hash = '#/lab/robot-2r'; });
    await s2.ctx.setOffline(true);
    await sleep(2500);
    const stateOff = await p.evaluate(() => {
      const app = document.getElementById('app');
      const txt = app ? app.textContent : '';
      return {
        textLen: txt.length,
        hasStage: !!document.querySelector('#robotStage'),
        hasFallback: /失败|不可用|无法|离线|加载|错误/.test(txt),
        empty: txt.trim().length === 0
      };
    });
    check('RS10.5 在线打开实验室后立即断网：不出现未捕获异常且给出可用内容或明确降级提示',
      s2.errors.length === 0 && !stateOff.empty && (stateOff.hasStage || stateOff.hasFallback),
      JSON.stringify({ state: stateOff, errors: s2.errors.slice(0, 2) }));
    await s2.ctx.setOffline(false);
    await p.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
    let recovered = false;
    try {
      await p.waitForFunction(() => !!document.querySelector('#robotStage') && document.querySelector('#robotStage').getBoundingClientRect().width > 50, null, { timeout: 30000 });
      recovered = true;
    } catch (e) { recovered = false; }
    check('RS10.6 恢复联网后实验室重新加载并渲染实验舞台', recovered && s2.errors.length === 0,
      JSON.stringify({ recovered, errors: s2.errors.slice(0, 2) }));
  } catch (e) {
    check('RS10.5 在线打开实验室后立即断网用例执行完成', false, String(e && e.message || e).slice(0, 200));
  } finally {
    await s2.ctx.close().catch(() => {});
    await new Promise(r => server.close(r));
  }
}

(async function main() {
  let browser;
  try {
    browser = await chromium.launch(Object.assign({ headless: true }, CHANNEL !== 'chromium' ? { channel: CHANNEL } : {}));
  } catch (e) {
    console.error('无法启动浏览器（' + CHANNEL + '）：' + String(e.message).split('\n')[0]);
    process.exit(2);
  }
  console.log('浏览器: ' + CHANNEL + ' ' + browser.version());
  try {
    const fx = checkProductionIsolation();
    const perfAll = {};
    for (const key of ['A', 'B', 'C']) {
      const fixture = key === 'A' ? fx.a1 : (key === 'B' ? fx.b : fx.c);
      perfAll[key] = await runScaleSuite(browser, key, fixture, key === 'A');
    }
    console.log('PERF scales ' + JSON.stringify(perfAll));
    await runMobileDark(browser, fx.a1);
    await runStability(browser);
    await runSwOffline(browser);
  } catch (e) {
    console.error('SPEC ERROR:', e && e.stack || e);
    fail++;
  }
  console.log('\n合计 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
  if (failures.length) console.log('失败项：' + failures.join(' / '));
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
