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

    // 4) 旧 POSTS + 新正文：单次受控刷新，不循环；元数据更新后自愈
    {
      const legacyData = read('tests/browser/fixtures/data-legacy.js');
      const { server, state, origin } = await openServer({ '/js/data.js': legacyData });
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      let loads = 0;
      page.on('load', () => { loads++; });
      try {
        await page.goto(origin + '#/post/' + legacyPostId, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await page.evaluate(() => localStorage.setItem('m2c-user-data', 'keep-me'));
        await page.waitForSelector('article.article-detail', { timeout: 15000 });
        await page.waitForTimeout(2500);
        assert.ok(loads >= 1 && loads <= 2, '旧 POSTS 与新正文应至多刷新一次，实际 ' + loads);
        assert.ok(await page.evaluate(() => !!sessionStorage.getItem('m2c-version-reload')), '刷新必须带一次性守卫');
        assert.equal(await page.evaluate(() => localStorage.getItem('m2c-user-data')), 'keep-me', '版本刷新不得删除用户个人数据');
        const stats = await articleStats(page);
        const legacyIds = new Function(read('tests/browser/fixtures/data-legacy.js') + '\nreturn POSTS;')().map(p => p.id);
        const body = read('data/posts/' + legacyPostId + '.md');
        const expectedMissing = [...body.matchAll(/\[\[post:([a-z0-9-]+)/g)]
          .filter(m => !legacyIds.includes(m[1])).length;
        assert.ok(expectedMissing >= 1, '反例正文必须包含旧 POSTS 中没有的目标');
        assert.equal(stats.unresolved, expectedMissing, '旧 POSTS 下无法解析的新目标应明确标记，不得静默');
        // 元数据恢复（模拟发布完成后）：整页重新加载，全部引用恢复
        delete state.overrides['/js/data.js'];
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await waitApp(page);
        await openPost(page, legacyPostId);
        await page.waitForTimeout(400);
        const fixed = await articleStats(page);
        assert.equal(fixed.unresolved, 0, 'POSTS 更新后应恢复为 0 个未解析');
        pass('旧 POSTS + 新正文：单次刷新与恢复自愈');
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
