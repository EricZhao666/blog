'use strict';

// Content-R4 实际站点验收。以图谱的真实系列、论文与案例结果为样本，
// 断言全部由权威数据推导，不冻结全站数量。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { createServer } = require('./helpers/server');
const { listen, requestedPort } = require('../helpers/port');
const { extractMarkdownLinks } = require('../../js/content-links.js');

const root = path.resolve(__dirname, '../..');
const series = '机器人运动规划与控制系列';
const channel = process.env.PW_CHANNEL || 'chromium';
const caseId = 'robot-motion-planning-control-case';
const searchPostId = 'robot-sampling-based-motion-planning';
const searchPaperId = 'pub-karaman-frazzoli-rrt-star-2011';
const caseScript = 'docs/content/robotics-r4/case/r4_planar_arm_case.py';
const caseJson = 'docs/content/robotics-r4/case/r4_case_results.json';
const caseCsv = 'docs/content/robotics-r4/case/r4_case_results.csv';
let passed = 0;

function read(relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

function pass(label) {
  passed++;
  console.log('PASS ' + label);
}

function loadCoverage() {
  const graph = JSON.parse(read('data/content-links.json'));
  const postMetadata = new Function(read('js/data.js') + '\nreturn POSTS;')();
  const matrix = read('docs/content/robotics-r4/CONTENT_R4_COVERAGE_MATRIX.md');
  const listed = [...matrix.matchAll(/\(\.\.\/\.\.\/\.\.\/data\/posts\/([a-z0-9-]+)\.md\)/g)]
    .map(match => match[1]).sort();
  const inSeries = postMetadata.filter(post => post.series === series).map(post => post.id).sort();
  const graphPosts = graph.nodes.filter(node => node.type === 'post' && node.series === series);
  assert.equal(listed.length, 12, '覆盖矩阵必须列出 12 篇 R4 文章');
  assert.ok(listed.includes(caseId), '覆盖矩阵缺少工程案例');
  assert.deepEqual(inSeries, listed, '覆盖矩阵与文章系列元数据不一致');
  assert.deepEqual(graphPosts.map(node => node.refId).sort(), listed, '图谱缺少 R4 系列文章');

  const citedIds = new Set();
  const posts = graphPosts.map(node => {
    const markdown = read('data/posts/' + node.refId + '.md');
    const paperIds = extractMarkdownLinks(markdown).filter(link => link.type === 'paper')
      .map(link => link.refId).sort();
    const indexed = (graph.bySource[node.key] || []).filter(key => key.startsWith('paper:'))
      .map(key => key.slice('paper:'.length)).sort();
    assert.deepEqual(indexed, paperIds, node.refId + ' 的正文与图谱论文引用不一致');
    paperIds.forEach(id => citedIds.add(id));
    return { ...node, markdown, paperIds };
  });
  pass('系列正文覆盖 ' + posts.length + ' 篇，论文引用与图谱一致');

  const bib = read('docs/content/robotics-r4/robotics_r4_papers.bib');
  const batchIds = [...bib.matchAll(/^\s*note = \{ID: (pub-[a-z0-9-]+);/gm)].map(match => match[1]);
  const entries = [...bib.matchAll(/^@\w+\{/gm)].length;
  const publicIds = new Set(JSON.parse(read('data/papers/public-papers.json')).map(paper => paper.id));
  assert.equal(entries, 30, 'R4 BibTeX 必须是 30 条');
  assert.equal(batchIds.length, entries, 'R4 BibTeX 条目缺少稳定 ID');
  assert.equal(new Set(batchIds).size, entries, 'R4 BibTeX 稳定 ID 重复');
  for (const id of batchIds) {
    assert.ok(publicIds.has(id), id + ' 缺少公开论文源');
    assert.ok(citedIds.has(id), id + ' 未被 R4 正文引用');
  }

  const graphPapers = graph.nodes.filter(node => node.type === 'paper');
  const papers = graphPapers.filter(node => citedIds.has(node.refId));
  assert.deepEqual(papers.map(node => node.refId).sort(), [...citedIds].sort(), '引用论文缺少图谱节点');
  assert.ok(papers.some(node => node.refId === searchPaperId));
  const library = new Function(read('js/papers.js') + '\nreturn PAPERS;')().map(paper => paper.id).sort();
  assert.deepEqual(graphPapers.map(node => node.refId).sort(), library, '论文权威数据与图谱节点不一致');
  pass('新增论文覆盖 ' + batchIds.length + ' 篇，深链目标 ' + papers.length + ' 个');

  assert.equal(graph.stats.unresolved, 0, '未解析引用必须为 0');
  assert.equal(graph.stats.invalidWikilinks, 0, '无效 WikiLink 必须为 0');
  pass('图谱未解析引用与无效 WikiLink 均为 0');
  return { graph, posts, papers, library };
}

function runCase() {
  // 在独立临时目录执行案例（--out-dir），避免覆盖仓库中的 R4 结果产物；
  // 同时断言运行前后仓库 JSON/CSV 字节不变（零污染）。
  const committedJson = fs.readFileSync(path.join(root, caseJson));
  const committedCsv = fs.readFileSync(path.join(root, caseCsv));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4r-case-'));
  let out, result;
  try {
    out = execFileSync('python', [path.join(root, caseScript), '--out-dir', tmp],
      { cwd: root, encoding: 'utf8' });
    result = JSON.parse(fs.readFileSync(path.join(tmp, 'r4_case_results.json'), 'utf8'));
    assert.ok(fs.existsSync(path.join(tmp, 'r4_case_results.csv')), '隔离案例必须生成 CSV');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  assert.ok(fs.readFileSync(path.join(root, caseJson)).equals(committedJson), '案例运行污染了仓库 JSON');
  assert.ok(fs.readFileSync(path.join(root, caseCsv)).equals(committedCsv), '案例运行污染了仓库 CSV');
  assert.ok(result.rows.length > 0, '案例结果为空');
  const rejected = result.rows.filter(row => row.status === 'REJECTED');
  const planFailed = result.rows.filter(row => row.status === 'PLAN_FAILED');
  const runs = result.rows.filter(row => row.status === 'RUN');
  assert.ok(rejected.length >= 3, '案例必须包含不可达、碰撞与限位三类拒绝情形');
  assert.ok(planFailed.length >= 2, '案例必须包含直连路径失败的规划情形');
  assert.ok(runs.length >= 4, '案例必须包含实际闭环运行结果');
  assert.ok(rejected.some(row => row.reason === 'unreachable-target'), '缺少不可达检测');
  assert.ok(runs.every(row => Number.isFinite(row.ee_pos_err_m)), '末端误差必须是有限值');
  assert.ok(runs.some(row => row.viol_total > 0), '案例必须如实记录约束违反');
  assert.ok(result.kinematics_check.max_pos_err_m < 1e-9, '正逆运动学互验误差过大');
  assert.ok(out.includes('正逆运动学互验'), '案例输出缺少运动学互验');
  pass('综合案例实际运行：拒绝 ' + rejected.length + ' 项、规划失败 ' +
    planFailed.length + ' 项、闭环运行 ' + runs.length + ' 项');
  return result;
}

async function inspectArticle(page, base, post, viewport) {
  await page.goto(base + post.href, { waitUntil: 'domcontentloaded' });
  const heading = page.getByRole('heading', { name: post.title, level: 1, exact: true });
  await heading.waitFor({ state: 'visible' });
  const body = page.locator('.article-detail-body');
  await body.locator('pre code').first().waitFor({ state: 'attached' });

  const normalize = text => text.replace(/\r\n/g, '\n').trimEnd();
  const expectedCode = [...post.markdown.matchAll(/^\x60{3}[^\r\n]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm)]
    .map(match => normalize(match[1]));
  assert.ok(expectedCode.length > 0, post.refId + ' 缺少公式或代码段');
  assert.deepEqual((await body.locator('pre code').allTextContents()).map(normalize), expectedCode, post.refId);
  assert.equal(await body.locator('.wikilink-unresolved').count(), 0, post.refId);
  const renderedIds = await body.locator('a[href^="#/papers?"]').evaluateAll(links => {
    const queries = links.map(link => new URLSearchParams(link.getAttribute('href').split('?')[1]));
    return [...new Set(queries.filter(query => query.get('kind') === 'paper')
      .map(query => query.get('target')))].sort();
  });
  assert.deepEqual(renderedIds, post.paperIds, post.refId + ' 的论文引用未完整渲染');
  const layout = await body.evaluate(el => ({
    width: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    rawMath: el.textContent.includes('$$'),
    headingCount: el.querySelectorAll('h2').length,
    tableCount: el.querySelectorAll('table').length
  }));
  assert.ok(layout.headingCount > 1 && !layout.rawMath, post.refId);
  assert.ok(layout.scrollWidth <= layout.width + 1, post.refId + ' ' + JSON.stringify(layout));
  await page.locator('.series-nav').filter({ hasText: series }).waitFor();
  pass('渲染 ' + viewport.width + 'px ' + post.refId);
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
  const { graph, posts, papers, library } = loadCoverage();
  runCase();
  const cited = new Set(posts.flatMap(post => graph.bySource[post.key] || []));
  const { server } = createServer(root, '/blog');
  const port = await listen(server, requestedPort());
  const origin = 'http://127.0.0.1:' + port;
  const base = origin + '/blog/';
  let browser;
  try {
    try {
      const launchOptions = channel === 'chromium' ? { headless: true } : { headless: true, channel };
      browser = await chromium.launch(launchOptions);
    } catch (error) {
      console.error('无法启动浏览器（' + channel + '）：' + error.message);
      process.exitCode = 2;
      return;
    }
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
        pass('实际内容推荐');

        await page.goto(base + '#/papers');
        const cards = page.locator('.paper-card[data-paper-key]');
        await cards.first().waitFor();
        const rendered = await cards.evaluateAll(items => items.map(item => item.dataset.paperKey).sort());
        assert.deepEqual(rendered, library);
        pass('论文列表完整覆盖公开站点条目');

        for (const paper of papers) {
          await page.goto(base + paper.href, { waitUntil: 'domcontentloaded' });
          await expectPaper(page, paper);
          pass('论文深链 ' + paper.refId);
        }

        await page.goto(base + '#/');
        await page.locator('#searchInput').fill('采样式运动规划算法');
        await page.locator('#app a[href="#/post/' + searchPostId + '"]').first().waitFor();
        await page.locator('#searchInput').fill('Sampling-based Algorithms for Optimal Motion Planning');
        const paper = papers.find(n => n.refId === searchPaperId);
        await page.locator('.search-paper-item[data-href="' + paper.href + '"]').click();
        await expectPaper(page, paper);
        pass('搜索文章与论文及点击深链');
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  }
}

main().then(() => {
  if (!process.exitCode) console.log('共 ' + passed + ' 项，PASS ' + passed + '，FAIL 0');
}).catch(error => {
  console.error(error);
  console.log('共 ' + (passed + 1) + ' 项，PASS ' + passed + '，FAIL 1');
  process.exitCode = 1;
});
