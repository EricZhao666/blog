'use strict';

// M2C：WikiLink 解析优先级与版本缓存一致性（真实 Chromium）。
// 覆盖：历史图谱 + 新 POSTS、旧 POSTS + 新正文、索引加载失败/恢复、
// 已缓存用户、离线与恢复联网、90 篇全站实际渲染审计、静态页链接、动态规模。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const root = path.resolve(__dirname, '..', '..');
const fixtures = path.join(__dirname, 'fixtures');
const channel = process.env.PW_CHANNEL || 'chromium';
const caseId = 'smart-manufacturing-joint-simulation-case';
const motionId = 'robot-motion-planning-control-panorama';
const softwareId = 'robot-software-engineering-panorama';
const legacyPostId = 'camera-model-calibration-geometry';
const legacyMissingId = 'industrial-machine-vision-calibration-inspection';
let passed = 0;

function read(relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

function pass(label) {
  passed++;
  console.log('PASS ' + label);
}

function postIds() {
  return new Function(read('js/data.js') + '\nreturn POSTS;')().map(p => p.id);
}

function postMeta() {
  return new Function(read('js/data.js') + '\nreturn POSTS;')();
}

function fnvFingerprint(ids) {
  const text = ids.slice().sort().join('\n');
  let h = 0x811C9DC5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8);
}

function graphWithExtra(extraIds) {
  const graph = JSON.parse(read('data/content-links.json'));
  extraIds.forEach(id => {
    graph.nodes.push({
      key: 'post:' + id,
      type: 'post',
      refId: id,
      title: 'Ahead ' + id,
      href: '#/post/' + id
    });
  });
  graph.postCount = (graph.postCount || 0) + extraIds.length;
  graph.postFingerprint = fnvFingerprint(graph.nodes.filter(n => n.type === 'post').map(n => n.refId));
  return graph;
}

function jsonRoute(route, body) {
  return route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    headers: { 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  });
}

async function openServer(overrides, faults) {
  const { server, state } = createServer(root, '/blog');
  Object.assign(state.overrides, overrides || {});
  Object.assign(state.faults, faults || {});
  const port = await listen(server, 0);
  return { server, state, origin: `http://127.0.0.1:${port}/blog/` };
}

async function waitApp(page) {
  await page.waitForFunction(() => typeof POSTS !== 'undefined' && typeof renderMarkdown === 'function');
}

async function openPost(page, id) {
  const title = postMeta().find(p => p.id === id).title;
  await page.evaluate(pid => { location.hash = '#/post/' + pid; }, id);
  await page.waitForFunction(t => {
    const h = document.querySelector('article.article-detail .article-detail-title');
    return !!h && h.textContent.trim() === t;
  }, title, { timeout: 15000 });
  await page.waitForTimeout(80);
  return title;
}

async function articleStats(page) {
  return page.evaluate(() => {
    const article = document.querySelector('article.article-detail');
    return {
      unresolved: article ? article.querySelectorAll('.wikilink-unresolved').length : -1,
      links: article ? [...article.querySelectorAll('a.wikilink')].map(a => a.getAttribute('data-wikilink')) : []
    };
  });
}

// 等待“确认新版本 → 自动刷新 → 新文档已渲染”完成。
// 必须同时校验 POSTS 数量：仅看到 sessionStorage 守卫或 article 暂时为空会把
// “刷新已安排但尚未执行”误当成完成（CI 较快时曾触发）。
async function waitForReloadedPost(page, expectedCount, timeout = 22000) {
  await page.waitForFunction(expected => {
    const article = document.querySelector('article.article-detail');
    const posts = (typeof POSTS !== 'undefined') ? POSTS : [];
    return !!sessionStorage.getItem('m2c-version-reload') &&
      !!article &&
      article.querySelectorAll('.wikilink-unresolved').length === 0 &&
      posts.length === expected;
  }, expectedCount, { timeout });
}

// location.reload() 的 load 事件在 CI 上可能晚于 DOM 就绪；用每个文档都会执行的
// init script 在 sessionStorage 里计数，直接统计“本标签页实际加载了几个文档”。
async function installLoadCounter(context) {
  await context.addInitScript(() => {
    try {
      const n = Number(sessionStorage.getItem('m2c-page-loads') || '0') + 1;
      sessionStorage.setItem('m2c-page-loads', String(n));
    } catch (e) { /* about:blank 等无 storage 的文档忽略 */ }
  });
}

async function pageLoads(page) {
  return page.evaluate(() => Number(sessionStorage.getItem('m2c-page-loads') || '0'));
}

async function main() {
  const browser = await chromium.launch({ channel });
  const ids = postIds();
  try {
    // 1) 历史图谱（PR #58 合并前，405 节点）+ 当前 POSTS：已有文章引用不得被判不存在
    {
      const legacy = read('tests/browser/fixtures/content-links-legacy.json');
      const { server, origin } = await openServer({ '/data/content-links.json': legacy });
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      const indexRequests = [];
      page.on('request', req => { if (req.url().includes('data/content-links.json')) indexRequests.push(req.url()); });
      try {
        await page.goto(origin + '#/graph', { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForFunction(() => {
          const root = document.getElementById('graphRoot');
          return root && (root.getAttribute('aria-busy') === 'false' || root.querySelector('.graph-degraded'));
        }, null, { timeout: 20000 });
        await openPost(page, caseId);
        const stats = await articleStats(page);
        assert.equal(stats.unresolved, 0, '旧图谱不得把当前 POSTS 中存在的文章判成不存在');
        assert.ok(stats.links.includes('post:production-scheduling-resource-allocation'), '案例应解析出 R6 调度文章链接');
        assert.ok(indexRequests.some(u => u.includes('m2c=')), '陈旧索引应触发一次带版本参数的重新获取');
        // 点击其中一个曾误判的链接，确认路由可达
        await page.locator('a.wikilink[data-wikilink="post:production-scheduling-resource-allocation"]').first().click();
        await page.waitForFunction(() => document.querySelector('.article-detail-title')?.textContent.includes('生产调度'), null, { timeout: 15000 });
        pass('历史图谱 + 新 POSTS：0 个误判，链接可点击');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 2) 真实不存在的目标仍必须提示；论文/lab/课程解析 API 保持兼容
    {
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      try {
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await openPost(page, caseId);       // 触发索引加载（反向链接）
        await page.waitForFunction(() => resolveWikiLinkTarget('paper:pub-roth-patchcore-2022') !== null, null, { timeout: 10000 });
        const graph = JSON.parse(read('data/content-links.json'));
        const sampleKeys = ['paper', 'course', 'lib', 'project', 'material', 'note']
          .map(t => (graph.nodes.find(n => n.type === t) || {}).key).filter(Boolean);
        const result = await page.evaluate((keys) => {
          const ok = renderMarkdown('[[post:smart-manufacturing-joint-simulation-case|案例]]');
          const missing = renderMarkdown('[[post:definitely-not-a-real-post]]');
          const paper = resolveWikiLinkTarget('paper:pub-roth-patchcore-2022');
          const bogusPaper = resolveWikiLinkTarget('paper:pub-not-exists-m2c');
          const others = keys.map(k => ({ key: k, title: (resolveWikiLinkTarget(k) || {}).title }));
          return {
            okIsLink: ok.includes('class="wikilink"'),
            missingIsUnresolved: missing.includes('wikilink-unresolved') && missing.includes('引用目标不存在'),
            paperTitle: paper && paper.title,
            bogusPaper,
            others
          };
        }, sampleKeys);
        assert.equal(result.okIsLink, true, '存在的文章必须渲染为链接');
        assert.equal(result.missingIsUnresolved, true, '真实不存在的目标必须提示');
        assert.ok(typeof result.paperTitle === 'string' && result.paperTitle.length > 0, '论文引用需可解析');
        assert.equal(result.bogusPaper, null, '不存在的论文目标不得误解析');
        for (const item of result.others) {
          assert.ok(typeof item.title === 'string' && item.title.length > 0, '非文章引用需保持兼容：' + item.key);
        }
        pass('存在/不存在目标判定与论文、课程、lab 等引用兼容');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 3) 图谱索引加载失败：正文仍按 POSTS 解析；图谱页明确降级；恢复后可用
    {
      const { server, state, origin } = await openServer({}, { '/data/content-links.json': 500 });
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      try {
        await page.goto(origin + '#/post/' + caseId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(300);
        let stats = await articleStats(page);
        assert.equal(stats.unresolved, 0, '索引失败不得影响文章引用解析');
        await page.evaluate(() => { location.hash = '#/graph'; });
        await page.waitForFunction(() => {
          const root = document.getElementById('graphRoot');
          return root && (root.querySelector('.graph-degraded') || root.getAttribute('aria-busy') === 'false');
        }, null, { timeout: 15000 });
        const degraded = await page.evaluate(() => !!document.querySelector('.graph-degraded'));
        assert.equal(degraded, true, '索引失败时图谱页应明确降级而不是空白/崩溃');
        // 恢复：移除故障并刷新，图谱应正常挂载
        delete state.faults['/data/content-links.json'];
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForFunction(() => {
          const root = document.getElementById('graphRoot');
          return root && root.getAttribute('aria-busy') === 'false' && !root.querySelector('.graph-degraded');
        }, null, { timeout: 20000 });
        pass('图谱失败降级与恢复联网');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 4) 旧 POSTS + 新正文：先重取索引，确认部署端 POSTS 已更新后单次受控刷新，不循环
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const currentData = read('js/data.js');
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      let dataCalls = 0;
      let serveCurrent = false;
      // 首次 data.js 用历史 78 篇；部署更新后（serveCurrent=true）探测才拿到新版本。
      await page.route(/\/js\/data\.js(?:\?.*)?$/, route => {
        dataCalls++;
        route.fulfill({
          status: 200,
          contentType: 'text/javascript; charset=utf-8',
          headers: { 'Cache-Control': 'no-store' },
          body: serveCurrent ? currentData : legacyData
        });
      });
      try {
        await page.goto(origin + '#/post/' + legacyPostId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.evaluate(() => localStorage.setItem('m2c-user-data', 'keep-me'));
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(1200);
        const legacyIds = new Function(legacyData + '\nreturn POSTS;')().map(p => p.id);
        const body = read('data/posts/' + legacyPostId + '.md');
        const expectedMissing = [...body.matchAll(/\[\[post:([a-z0-9-]+)/g)]
          .filter(m => !legacyIds.includes(m[1])).length;
        assert.ok(expectedMissing >= 1, '反例正文必须包含旧 POSTS 中没有的目标');
        const before = await articleStats(page);
        assert.equal(before.unresolved, expectedMissing, '旧 POSTS 下无法解析的新目标应明确标记，不得静默');
        assert.equal(await pageLoads(page), 1, '部署未更新前不得刷新');
        assert.equal(await page.evaluate(() => sessionStorage.getItem('m2c-version-reload')), null);
        // 部署端 POSTS 更新后，下一次有界确认触发单次刷新
        serveCurrent = true;
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitForReloadedPost(page, ids.length);
        assert.equal(await pageLoads(page), 2, '旧 POSTS 与新正文应只刷新一次');
        assert.ok(dataCalls >= 3, '刷新前必须先向部署端确认 POSTS');
        assert.equal(await pageLoads(page), 2, '旧 POSTS 与新正文应只刷新一次');
        assert.equal(await page.evaluate(() => localStorage.getItem('m2c-user-data')), 'keep-me', '版本刷新不得删除用户个人数据');
        const stats = await articleStats(page);
        assert.equal(stats.unresolved, 0, 'POSTS 更新后应恢复为 0 个未解析');
        pass('旧 POSTS + 新正文：重取确认后单次刷新与恢复自愈');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 5) 已缓存用户：同一上下文重复进入/刷新，不残留旧判定
    {
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      try {
        await page.goto(origin + '#/post/' + caseId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(300);
        const first = await articleStats(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(300);
        const second = await articleStats(page);
        assert.equal(first.unresolved, 0);
        assert.equal(second.unresolved, 0);
        assert.deepEqual(second.links.sort(), first.links.sort(), '重复打开同一篇的引用集合应稳定');
        pass('已缓存用户重复打开无旧判定残留');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 6) 新访客 + 离线 + 恢复联网
    {
      const { server, origin } = await openServer();
      const context = await browser.newContext();   // 需要真实 SW：离线读取
      const page = await context.newPage();
      try {
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForFunction(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          return !!(reg && reg.active);
        }, null, { timeout: 20000 });
        await page.reload({ waitUntil: 'domcontentloaded' });
        for (let i = 0; i < 3; i++) {
          const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
          if (controlled) break;
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(500);
        }
        await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20000 });
        await waitApp(page);
        await openPost(page, caseId);
        const onlineStats = await articleStats(page);
        assert.equal(onlineStats.unresolved, 0);
        context.setOffline(true);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('article.article-detail', { timeout: 15000 }).catch(() => {});
        const offlineStats = await articleStats(page);
        assert.ok(offlineStats.unresolved >= 0, '离线打开文章不应崩溃');
        assert.equal(offlineStats.unresolved, 0, '离线读取已缓存文章不得出现误判');
        context.setOffline(false);
        await page.evaluate(() => { location.hash = '#/graph'; });
        await page.waitForFunction(() => {
          const root = document.getElementById('graphRoot');
          return root && (root.getAttribute('aria-busy') === 'false' || root.querySelector('.graph-degraded'));
        }, null, { timeout: 20000 });
        pass('新访客离线读取与恢复联网');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 7) 全站 90 篇实际渲染审计 + 指定三页定位 + 静态页链接
    {
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      try {
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        const allIds = postIds();
        const bad = [];
        let totalLinks = 0;
        for (const id of allIds) {
          await openPost(page, id);
          const s = await articleStats(page);
          totalLinks += s.links.length;
          if (s.unresolved !== 0) bad.push({ id, unresolved: s.unresolved });
          for (const key of s.links) {
            if (!key.startsWith('post:') || !allIds.includes(key.slice(5))) bad.push({ id, key });
          }
        }
        assert.deepEqual(bad, [], '全站实际渲染不得有未解析或越界 WikiLink');
        assert.ok(totalLinks > 0, '全站应至少渲染出 WikiLink');
        assert.ok(allIds.includes(caseId) && allIds.includes(motionId) && allIds.includes(softwareId), '指定三页必须存在');
        for (const id of [motionId, softwareId, caseId]) {
          await openPost(page, id);
          const s = await articleStats(page);
          assert.equal(s.unresolved, 0, id + ' 页面引用必须全部可定位');
        }
        // 静态页：无未解析，目标均在 POSTS；每篇都有静态页
        const htmlFiles = fs.readdirSync(path.join(root, 'posts')).filter(f => f.endsWith('.html'));
        assert.equal(htmlFiles.length, allIds.length, '静态页数量必须与 POSTS 数量一致（动态规模）');
        for (const f of htmlFiles) {
          const s = read('posts/' + f);
          assert.ok(!s.includes('wikilink-unresolved'), f + ' 不得出现未解析引用');
          for (const m of s.matchAll(/data-wikilink="post:([a-z0-9-]+)"/g)) {
            assert.ok(allIds.includes(m[1]), f + ' 引用了不存在的文章 ' + m[1]);
          }
          for (const m of s.matchAll(/href="\.\.\/posts\/([a-z0-9-]+)\.html"/g)) {
            assert.ok(fs.existsSync(path.join(root, 'posts', m[1] + '.html')), f + ' 静态链接目标缺失 ' + m[1]);
          }
        }
        const sitemap = read('sitemap.xml');
        for (const id of allIds) assert.ok(sitemap.includes('/posts/' + id + '.html'), 'sitemap 缺少静态页 ' + id);
        pass('全站 ' + allIds.length + ' 篇渲染审计、三页定位与静态页链接');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 8) 动态规模契约：不写死 90
    {
      const manifest = JSON.parse(read('data/posts/manifest.json'));
      const graph = JSON.parse(read('data/content-links.json'));
      const dataIds = postIds();
      const manifestIds = (manifest.posts || manifest.entries || []).map(p => p.id);
      assert.equal(manifestIds.length, dataIds.length, 'manifest 与 POSTS 数量必须一致');
      assert.equal(graph.postCount, dataIds.length, '图谱 postCount 必须与 POSTS 一致');
      const graphPostIds = graph.nodes.filter(n => n.type === 'post').map(n => n.refId).sort();
      assert.deepEqual(graphPostIds, dataIds.slice().sort(), '图谱 post 节点必须与 POSTS 集合一致');
      assert.equal(graph.postFingerprint, fnvFingerprint(dataIds), '索引指纹必须与当前 POSTS 一致');
      assert.ok(dataIds.length > 0 && fs.readdirSync(path.join(root, 'posts')).filter(f => f.endsWith('.html')).length === dataIds.length);
      pass('动态规模契约（文章数 ' + dataIds.length + '，不写死）');
    }
    // 9) 旧 POSTS + 旧图谱 + 新正文（D1）：集合比较看似 same，正文缺失目标触发有界确认
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const legacyIndex = read('tests/browser/fixtures/content-links-legacy.json');
      const { server, state, origin } = await openServer({
        '/js/data.js': legacyData,
        '/data/content-links.json': legacyIndex
      });
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      try {
        await page.goto(origin + '#/post/' + legacyPostId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(1200);
        const before = await articleStats(page);
        assert.equal(await pageLoads(page), 1, '部署未更新时不得因正文缺失目标就刷新');
        assert.ok(before.unresolved >= 1, '旧 POSTS + 旧图谱 + 新正文必须暴露未解析目标');
        assert.equal(await page.evaluate(() => sessionStorage.getItem('m2c-version-reload')), null, '未确认新版本前不得写刷新守卫');
        // 部署更新：POSTS 与图谱都换成当前版本；模拟用户切回该标签页
        delete state.overrides['/js/data.js'];
        delete state.overrides['/data/content-links.json'];
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitForReloadedPost(page, ids.length, 20000);
        assert.equal(await pageLoads(page), 2, '确认部署端存在目标后应只刷新一次');
        assert.equal((await articleStats(page)).unresolved, 0, '刷新后旧 POSTS + 旧图谱 + 新正文应全部解析');
        pass('D1 旧 POSTS + 旧图谱 + 新正文：确认部署版本后单次恢复');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 10) 长时间打开旧页面期间更新部署资产：不依赖用户操作，15s 有界重试确认
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const legacyIndex = read('tests/browser/fixtures/content-links-legacy.json');
      const { server, state, origin } = await openServer({
        '/js/data.js': legacyData,
        '/data/content-links.json': legacyIndex
      });
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      try {
        await page.goto(origin + '#/post/' + legacyPostId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(1000);
        assert.equal(await pageLoads(page), 1);
        assert.ok((await articleStats(page)).unresolved >= 1);
        // 页面保持打开，部署资产整体更新
        delete state.overrides['/js/data.js'];
        delete state.overrides['/data/content-links.json'];
        await waitForReloadedPost(page, ids.length);
        assert.equal(await pageLoads(page), 2, '部署更新应被一次有界重试发现并只刷新一次');
        pass('长时间打开旧页面期间更新部署：有界重试后单次恢复');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 11) 混版状态下离线转在线（D2）：真实 online 事件恢复，不调用 page.reload 掩盖
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const legacyIndex = read('tests/browser/fixtures/content-links-legacy.json');
      const { server, state, origin } = await openServer({
        '/js/data.js': legacyData,
        '/data/content-links.json': legacyIndex
      });
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      try {
        await page.goto(origin + '#/post/' + legacyPostId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(1200);
        assert.ok((await articleStats(page)).unresolved >= 1);
        // 形成“混版 + 离线”状态；部署在离线期间更新
        context.setOffline(true);
        delete state.overrides['/js/data.js'];
        delete state.overrides['/data/content-links.json'];
        context.setOffline(false);        // 真实 online 事件；测试不主动 reload
        await waitForReloadedPost(page, ids.length);
        assert.equal(await pageLoads(page), 2, '离线转在线后应只恢复刷新一次');
        pass('D2 离线转在线：online 事件有界复核并恢复，无手动 reload');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 12) 首次索引超前、重取后版本一致（D3）：零次自动刷新
    {
      const currentIndex = JSON.parse(read('data/content-links.json'));
      const ahead = graphWithExtra(['m2c-ahead-zero-refresh']);
      let indexCalls = 0;
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      await page.route(/\/data\/content-links\.json(?:\?.*)?$/, route => {
        indexCalls++;
        return jsonRoute(route, indexCalls === 1 ? ahead : currentIndex);
      });
      try {
        await page.goto(origin + '#/post/' + caseId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(2200);
        assert.ok(indexCalls >= 2, '首次超前必须触发一次重取');
        assert.equal(await pageLoads(page), 1, '重取后版本已一致时不得刷新');
        assert.equal(await page.evaluate(() => sessionStorage.getItem('m2c-version-reload')), null, '零刷新不得写守卫');
        assert.equal((await articleStats(page)).unresolved, 0);
        pass('D3 首次索引超前、重取后一致：零次自动刷新');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 13) 两次返回不同超前版本（D3）：确认部署端更新后最多一次自动刷新
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const currentData = read('js/data.js');
      const currentIndex = JSON.parse(read('data/content-links.json'));
      const aheadA = graphWithExtra(['m2c-ahead-a']);
      const aheadB = graphWithExtra(['m2c-ahead-b']);
      let dataCalls = 0, indexCalls = 0;
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      await page.route(/\/js\/data\.js(?:\?.*)?$/, route => {
        dataCalls++;
        route.fulfill({
          status: 200,
          contentType: 'text/javascript; charset=utf-8',
          headers: { 'Cache-Control': 'no-store' },
          body: dataCalls === 1 ? legacyData : currentData
        });
      });
      await page.route(/\/data\/content-links\.json(?:\?.*)?$/, route => {
        indexCalls++;
        const body = indexCalls === 1 ? aheadA : indexCalls <= 3 ? aheadB : currentIndex;
        return jsonRoute(route, body);
      });
      try {
        await page.goto(origin + '#/post/' + legacyPostId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await waitForReloadedPost(page, ids.length);
        assert.equal(await pageLoads(page), 2, '两次不同超前版本应只刷新一次');
        assert.ok(dataCalls >= 2 && indexCalls >= 3, '刷新前必须重取索引并向部署端确认 POSTS');
        await page.waitForTimeout(1500);
        assert.equal(await pageLoads(page), 2, '刷新后不得再次安排刷新');
        pass('D3 两次超前版本：确认部署后最多一次自动刷新');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 14) 真正不存在的引用：保留错误提示，不产生刷新环
    {
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      let probeRequests = 0;
      page.on('request', req => {
        if (req.url().includes('/js/data.js?m2c=')) probeRequests++;
      });
      try {
        await page.goto(origin + '#/post/' + caseId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.evaluate(() => {
          const article = document.querySelector('article.article-detail');
          article.insertAdjacentHTML('beforeend', renderMarkdown('[[post:m2c-definitely-not-a-real-post]]'));
        });
        await page.waitForTimeout(16000);   // 覆盖 15s 有界重试
        assert.equal(await pageLoads(page), 1, '真实不存在的目标不得触发刷新');
        assert.equal(await page.evaluate(() => sessionStorage.getItem('m2c-version-reload')), null);
        assert.ok(probeRequests >= 1 && probeRequests <= 3, '版本确认必须有限，实际 ' + probeRequests);
        assert.equal((await articleStats(page)).unresolved, 1, '真实不存在必须保留错误提示');
        pass('真实不存在引用：错误提示保留且无刷新环');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 15) 真实 Service Worker 历史版本升级：旧缓存/旧资产 + 新发布，刷新后引用恢复
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const legacyIndex = read('tests/browser/fixtures/content-links-legacy.json');
      const { server, state, origin } = await openServer({
        '/js/data.js': legacyData,
        '/data/content-links.json': legacyIndex
      });
      const context = await browser.newContext();   // 真实 SW
      await installLoadCounter(context);
      const page = await context.newPage();
      try {
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForFunction(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          return !!(reg && reg.active);
        }, null, { timeout: 20000 });
        // SW 激活与接管存在一个事件循环窗口；最多重试两次，直到 controller 就绪。
        for (let i = 0; i < 3; i++) {
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(600);
          if (await page.evaluate(() => !!navigator.serviceWorker.controller)) break;
        }
        await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20000 });
        await waitApp(page);
        await openPost(page, legacyPostId);
        await page.waitForTimeout(1200);
        assert.ok((await articleStats(page)).unresolved >= 1, '旧 SW 缓存 + 新正文应先暴露混版');
        // 发布新 SW + 新资产；真实升级流程（非测试伪造 reload 掩盖）
        delete state.overrides['/js/data.js'];
        delete state.overrides['/data/content-links.json'];
        state.swBump = true;
        state.version = 2;
        await page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          await reg.update();
        });
        await page.waitForFunction(async () => (await caches.keys()).some(k => k.includes('-t2')), null, { timeout: 20000 });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await openPost(page, legacyPostId);
        await page.waitForTimeout(500);
        assert.equal((await articleStats(page)).unresolved, 0, 'SW 版本升级后新正文引用必须恢复');
        const swLoads = await pageLoads(page);
        assert.ok(swLoads >= 2 && swLoads <= 5, 'SW 升级场景不得出现刷新环，实际 ' + swLoads);
        assert.equal(await page.evaluate(() => sessionStorage.getItem('m2c-version-reload')), null, 'SW 升级不应触发应用自动刷新环');
        pass('真实 Service Worker 历史版本升级：混版恢复且无刷新环');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 16) 用户个人数据完整保留（localStorage + IndexedDB）
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const { server, state, origin } = await openServer({ '/js/data.js': legacyData });
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      try {
        await page.goto(origin + '#/post/' + legacyPostId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(1200);
        assert.ok((await articleStats(page)).unresolved >= 1);
        await page.evaluate(() => localStorage.setItem('m2c-user-data', 'keep-me'));
        await page.evaluate(() => new Promise((resolve, reject) => {
          const req = indexedDB.open('m2c-user-db', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('kv');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put({ keep: true }, 'profile');
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
          };
        }));
        // 部署端 POSTS 更新后，下一次有界确认触发刷新
        delete state.overrides['/js/data.js'];
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitForReloadedPost(page, ids.length);
        assert.equal(await pageLoads(page), 2);
        assert.equal(await page.evaluate(() => localStorage.getItem('m2c-user-data')), 'keep-me', 'localStorage 必须保留');
        const idbValue = await page.evaluate(() => new Promise((resolve, reject) => {
          const req = indexedDB.open('m2c-user-db', 1);
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const get = db.transaction('kv', 'readonly').objectStore('kv').get('profile');
            get.onsuccess = () => { db.close(); resolve(get.result); };
            get.onerror = () => reject(get.error);
          };
        }));
        assert.deepEqual(idbValue, { keep: true }, 'IndexedDB 用户数据必须保留');
        pass('版本刷新后用户个人数据完整保留（localStorage + IndexedDB）');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }

    // 17) M2C-R2 复核额度后置：无异常的断网重连不得白耗额度；
    // 真正出现新文章引用、且部署端已包含该文章时，仍能确认后单次自动刷新。
    {
      const currentData = read('js/data.js');
      const newPostId = 'm2c-r2-new-post';
      const grownData = currentData + '\nPOSTS.push(' + JSON.stringify({
        id: newPostId,
        title: 'M2C-R2 合成新文章',
        date: '2026-12-10',
        category: '机器人软件工程',
        tags: ['测试'],
        excerpt: 'synthetic post for online recheck quota',
        readingMinutes: 2,
        series: '',
        seriesOrder: 0
      }) + ');\n';
      const { server, origin } = await openServer();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await installLoadCounter(context);
      const page = await context.newPage();
      let serveGrown = false;
      await page.route(/\/js\/data\.js(?:\?.*)?$/, route => {
        route.fulfill({
          status: 200,
          contentType: 'text/javascript; charset=utf-8',
          headers: { 'Cache-Control': 'no-store' },
          body: serveGrown ? grownData : currentData
        });
      });
      try {
        await page.goto(origin + '#/post/' + caseId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.evaluate(() => localStorage.setItem('m2c-r2-user', 'keep-me'));
        await page.waitForTimeout(600);
        assert.equal(await page.evaluate(() => _onlineRecheckCount), 0, '初始状态不得消耗复核额度');

        // 两次“无异常”断网重连：没有未解析引用，索引也未超前
        for (let i = 0; i < 2; i++) {
          context.setOffline(true);
          await page.waitForTimeout(120);
          context.setOffline(false);
          await page.waitForTimeout(280);
        }
        assert.equal(await page.evaluate(() => _onlineRecheckCount), 0, '无异常断网重连不得消耗复核额度');
        assert.equal(await pageLoads(page), 1, '无异常重连不得触发刷新');
        assert.equal(await page.evaluate(() => sessionStorage.getItem('m2c-version-reload')), null);

        // 随后正文出现新文章引用（离线期间），部署端同时已包含该文章
        context.setOffline(true);
        await page.evaluate(id => {
          const article = document.querySelector('article.article-detail');
          article.insertAdjacentHTML('beforeend', renderMarkdown('[[post:' + id + '|新文章]]'));
        }, newPostId);
        await page.waitForTimeout(250);
        assert.equal(await pageLoads(page), 1, '离线期间不得刷新');
        assert.equal((await articleStats(page)).unresolved, 1, '新引用在旧 POSTS 下应明确标记');

        serveGrown = true;
        context.setOffline(false);        // 真实 online 事件；测试不主动 reload
        await waitForReloadedPost(page, ids.length + 1);
        assert.equal(await pageLoads(page), 2, '确认部署端目标存在后应只自动刷新一次');
        assert.equal((await articleStats(page)).unresolved, 0, '刷新后新引用必须可解析');
        assert.equal(await page.evaluate(() => localStorage.getItem('m2c-r2-user')), 'keep-me', '刷新不得删除用户个人数据');
        await page.waitForTimeout(2500);
        assert.equal(await pageLoads(page), 2, '刷新后不得再次安排刷新');
        pass('M2C-R2：无异常重连不耗额度，新引用确认后单次自动刷新');
      } finally { await context.close(); await new Promise(r => server.close(r)); }
    }
  } finally {
    await browser.close();
  }
}

main().then(() => {
  if (!process.exitCode) console.log('共 ' + passed + ' 项，PASS ' + passed + '，FAIL 0');
}).catch(error => {
  console.error(error);
  console.log('共 ' + (passed + 1) + ' 项，PASS ' + passed + '，FAIL 1');
  process.exitCode = 1;
});
