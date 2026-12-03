'use strict';

// R3 实际站点验收。以图谱的真实系列和引用为样本，避免冻结全站数量。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { createServer, listen } = require('./helpers/server');

const root = path.resolve(__dirname, '../..');
const graph = JSON.parse(fs.readFileSync(path.join(root, 'data/content-links.json'), 'utf8'));
const posts = graph.nodes.filter(n => n.type === 'post' && n.series === '机器人学习与策略训练系列');
const cited = new Set(posts.flatMap(n => graph.bySource[n.key] || []));
const papers = graph.nodes.filter(n => n.type === 'paper' && cited.has(n.key));
const caseId = 'robot-learning-end-to-end-case';
const searchPostId = 'flow-matching-robot-actions';
const searchPaperId = 'pub-iql-2021';

async function inspectArticle(page, base, post, viewport) {
  await page.goto(base + post.href, { waitUntil: 'domcontentloaded' });
  const heading = page.getByRole('heading', { name: post.title, level: 1, exact: true });
  await heading.waitFor({ state: 'visible' });
  const body = page.locator('.article-detail-body');
  await body.locator('pre code').first().waitFor({ state: 'attached' });

  // 比较原始围栏内容与 DOM 文本，核对公式符号、下标与关系运算符。
  const md = fs.readFileSync(path.join(root, 'data/posts', post.refId + '.md'), 'utf8');
  const normalize = text => text.replace(/\r\n/g, '\n').trimEnd();
  const expectedCode = [...md.matchAll(/^\x60{3}[^\r\n]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm)]
    .map(match => normalize(match[1]));
  assert.ok(expectedCode.length > 0, post.refId + ' 缺少公式或代码段');
  assert.deepEqual((await body.locator('pre code').allTextContents()).map(normalize), expectedCode, post.refId);
  assert.equal(await body.locator('.wikilink-unresolved').count(), 0, post.refId);
  const layout = await body.evaluate(el => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    rawMath: el.textContent.includes('$$'),
    headingCount: el.querySelectorAll('h2').length
  }));
  assert.ok(layout.headingCount > 1 && !layout.rawMath, post.refId);
  assert.ok(layout.scrollWidth <= layout.width + 1, post.refId + ' ' + JSON.stringify(layout));
  await page.locator('.series-nav').filter({ hasText: '机器人学习与策略训练系列' }).waitFor();

  if (post.refId === caseId && process.env.R3_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.R3_SCREENSHOT_DIR, 'case-' + viewport.width + '.png') });
  }
  console.log('PASS 渲染 ' + viewport.width + 'px ' + post.refId);
}

async function expectPaper(page, paper) {
  const card = page.locator('.paper-card[data-paper-key="' + paper.refId + '"]');
  await card.waitFor({ state: 'visible' });
  await page.waitForFunction(id => {
    const target = document.querySelector('.paper-card[data-paper-key="' + id + '"]');
    return target?.classList.contains('expanded') &&
      (document.activeElement === target || target.contains(document.activeElement));
  }, paper.refId);
  assert.equal(await card.count(), 1, paper.refId);
  assert.ok((await card.innerText()).includes(paper.title), paper.refId);
}

async function main() {
  assert.ok(posts.some(n => n.refId === caseId));
  assert.ok(papers.some(n => n.refId === searchPaperId));
  const { server } = createServer(root, '/blog');
  const port = await listen(server, 0);
  const origin = 'http://127.0.0.1:' + port;
  const base = origin + '/blog/';
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      await context.route('**/*', route => route.request().url().startsWith(origin + '/')
        ? route.continue() : route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      for (const post of posts) await inspectArticle(page, base, post, viewport);

      if (viewport.width === 1280) {
        const source = posts.find(n => n.refId === caseId);
        const related = page.locator('[data-related="' + source.key + '"][data-related-filled="1"]');
        await page.goto(base + source.href);
        await related.locator('.related-reading-item .related-card-title').first().waitFor();
        const destinations = await related.locator('.related-card-title').evaluateAll(links =>
          links.map(a => a.getAttribute('href')));
        assert.ok(destinations.some(href => graph.nodes.some(n => n.href === href && cited.has(n.key))));
        console.log('PASS 实际内容推荐');

        await page.goto(base + '#/papers');
        const cards = page.locator('.paper-card[data-paper-key]');
        await cards.first().waitFor();
        const library = graph.nodes.filter(n => n.type === 'paper').map(n => n.refId).sort();
        const rendered = await cards.evaluateAll(items => items.map(item => item.dataset.paperKey).sort());
        assert.deepEqual(rendered, library);
        console.log('PASS 论文列表完整覆盖公开站点条目');

        for (const paper of papers) {
          await page.goto(base + paper.href, { waitUntil: 'domcontentloaded' });
          await expectPaper(page, paper);
          console.log('PASS 论文深链 ' + paper.refId);
        }

        await page.goto(base + '#/');
        await page.locator('#searchInput').fill('连续向量场与机器人动作生成');
        await page.locator('#app a[href="#/post/' + searchPostId + '"]').first().waitFor();
        await page.locator('#searchInput').fill('Offline Reinforcement Learning with Implicit Q-Learning');
        const paper = papers.find(n => n.refId === searchPaperId);
        await page.locator('.search-paper-item[data-href="' + paper.href + '"]').click();
        await expectPaper(page, paper);
        console.log('PASS 搜索文章与论文及点击深链');
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
