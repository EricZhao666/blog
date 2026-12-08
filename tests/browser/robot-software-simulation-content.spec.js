'use strict';

// Content-R5 实际站点验收。以图谱的真实系列、论文与案例结果为样本，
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
const series = '机器人软件工程与仿真系列';
const channel = process.env.PW_CHANNEL || 'chromium';
const caseId = 'robot-software-engineering-case';
const searchPostId = 'nav2-behavior-tree-navigation';
const searchPaperId = 'pub-colledanchise-bt-2017';
const caseScript = 'docs/content/robotics-r5/case/r5_robot_software_case.py';
const caseJson = 'docs/content/robotics-r5/case/r5_case_results.json';
const caseCsv = 'docs/content/robotics-r5/case/r5_case_results.csv';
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
  const matrix = read('docs/content/robotics-r5/CONTENT_R5_COVERAGE_MATRIX.md');
  const listed = [...matrix.matchAll(/\(\.\.\/\.\.\/\.\.\/data\/posts\/([a-z0-9-]+)\.md\)/g)]
    .map(match => match[1]).sort();
  const inSeries = postMetadata.filter(post => post.series === series).map(post => post.id).sort();
  const graphPosts = graph.nodes.filter(node => node.type === 'post' && node.series === series);
  assert.equal(listed.length, 12, '覆盖矩阵必须列出 12 篇 R5 文章');
  assert.ok(listed.includes(caseId), '覆盖矩阵缺少工程案例');
  assert.deepEqual(inSeries, listed, '覆盖矩阵与文章系列元数据不一致');
  assert.deepEqual(graphPosts.map(node => node.refId).sort(), listed, '图谱缺少 R5 系列文章');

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

  const bib = read('docs/content/robotics-r5/robotics_r5_papers.bib');
  const batchIds = [...bib.matchAll(/^\s*note = \{ID: (pub-[a-z0-9-]+);/gm)].map(match => match[1]);
  const entries = [...bib.matchAll(/^@\w+\{/gm)].length;
  const publicIds = new Set(JSON.parse(read('data/papers/public-papers.json')).map(paper => paper.id));
  assert.equal(entries, 30, 'R5 BibTeX 必须是 30 条');
  assert.equal(batchIds.length, entries, 'R5 BibTeX 条目缺少稳定 ID');
  assert.equal(new Set(batchIds).size, entries, 'R5 BibTeX 稳定 ID 重复');
  for (const id of batchIds) {
    assert.ok(publicIds.has(id), id + ' 缺少公开论文源');
    assert.ok(citedIds.has(id), id + ' 未被 R5 正文引用');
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
  // 隔离临时目录运行，避免覆盖仓库产物；再与已提交产物字节级比较，
  // 使「已提交产物过期」必然导致测试失败（而非被运行结果掩盖）。
  const committedJson = fs.readFileSync(path.join(root, caseJson));
  const committedCsv = fs.readFileSync(path.join(root, caseCsv));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r5r-case-'));
  let out, freshJson, freshCsv;
  try {
    out = execFileSync('python', [path.join(root, caseScript), '--outdir', tmp],
      { cwd: root, encoding: 'utf8' });
    freshJson = fs.readFileSync(path.join(tmp, 'r5_case_results.json'));
    freshCsv = fs.readFileSync(path.join(tmp, 'r5_case_results.csv'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // 零污染：运行后仓库产物字节不变
  assert.ok(fs.readFileSync(path.join(root, caseJson)).equals(committedJson), '案例运行污染了仓库 JSON');
  assert.ok(fs.readFileSync(path.join(root, caseCsv)).equals(committedCsv), '案例运行污染了仓库 CSV');
  // 字节级一致：已提交产物必须与隔离重跑完全相同
  assert.ok(freshJson.equals(committedJson), '已提交案例 JSON 过期（与隔离重跑字节不一致）');
  assert.ok(freshCsv.equals(committedCsv), '已提交案例 CSV 过期（与隔离重跑字节不一致）');
  pass('案例产物字节级一致且仓库零污染');
  // 反例自检：篡改一个字节必须被比较器判为不一致（证明旧产物会失败）
  const tampered = Buffer.from(freshJson);
  tampered[Math.floor(tampered.length / 2)] ^= 0x01;
  assert.ok(!tampered.equals(committedJson), '字节比较器未能识别过期/篡改产物');
  pass('过期产物反例：篡改字节被比较器拒绝');

  const result = JSON.parse(freshJson.toString('utf8'));
  assert.ok(result.rows.length > 0, '案例结果为空');
  const rows = result.rows;
  const scen = result.scenarios;
  const byName = Object.fromEntries(scen.map(s => [s.name, s]));
  const rejections = scen.flatMap(s => s.rejections || []).map(r => r.reason);
  assert.ok(rows.some(r => r.status === 'DONE'), '案例必须包含正常完成');
  assert.ok(rows.some(r => r.status === 'PLAN_FAILED' && r.reason === 'unreachable-target'), '缺少不可达拒绝');
  assert.ok(rows.some(r => r.status === 'CANCELLED' && r.reason === 'FEEDBACK_TIMEOUT'), '缺少通信超时');
  assert.ok(rows.some(r => r.status === 'CANCELLED' && r.reason === 'ERROR_LIMIT'), '缺少误差超限');
  assert.ok(rejections.includes('expired-command'), '缺少过期指令拒绝');
  assert.ok(rejections.includes('stale-command'), '缺少乱序指令拒绝');
  for (const name of ['S3-feedback-timeout', 'S5-error-limit', 'S6-node-crash']) {
    const srows = byName[name].rows;
    assert.equal(srows[srows.length - 1].status, 'DONE', name + ' 恢复后未完成');
  }
  assert.ok(rows.filter(r => r.status === 'DONE').every(r => Number.isFinite(r.ee_pos_err_m)), '末端误差必须有限');
  assert.ok(result.checks.ik_roundtrip.max_pos_err_m < 1e-9, '正逆运动学互验误差过大');
  assert.equal(result.checks.determinism_rerun_identical, true, '确定性重跑不一致');
  assert.equal(result.checks.replay_all_ok, true, '日志回放不一致');
  assert.ok(scen.every(s => s.replay_ok), '存在回放不一致场景');
  assert.ok(out.includes('正逆运动学互验'), '案例输出缺少运动学互验');
  assert.ok(out.includes('十一类整改反例断言全部通过'), '案例整改反例断言未通过');

  // ---- R5-R 整改反例（浏览器侧独立复核） ----
  const s7 = byName['S7-duplicate-command'];
  assert.equal(s7.traj_starts['1'], 1, '重复指令不得重启轨迹');
  assert.ok(s7.dup_acks >= 1, '重复指令应幂等应答');
  const s8 = byName['S8-closed-attempt'];
  assert.ok(s8.rejections.some(r => r.reason === 'attempt-closed'), '已结束 attempt 应拒绝');
  assert.equal(s8.rows.length, 1, '已结束 attempt 不得重执行');
  const s9 = byName['S9-accept-timeout'];
  assert.ok(s9.rows.some(r => r.reason === 'CMD_ACCEPT_TIMEOUT' && r.stop_confirmed === false),
    '接受超时应判故障且停止未确认');
  assert.equal(s9.rows[s9.rows.length - 1].status, 'DONE', '接受超时恢复后应完成');
  const s10 = byName['S10-late-old-attempt'];
  assert.equal(s10.rows[s10.rows.length - 1].status, 'DONE', '旧 attempt 消息不得取消当前任务');
  assert.equal(s10.rows[s10.rows.length - 1].attempt, 2);
  const s11 = byName['S11-final-error-tolerance'];
  assert.equal(s11.rows[0].status, 'FAILED', '末端超容差不得 DONE');
  assert.equal(s11.rows[0].reason, 'final-error-out-of-tolerance');
  assert.ok(s11.rows[0].ee_pos_err_m > result.checks.ee_tol_m, 'FAILED 应记录超容差误差');
  const s12 = byName['S12-safe-stop-latch'];
  assert.ok(s12.rejections.some(r => r.reason === 'safety-latched'), '锁存期间应拒绝新轨迹');
  const s13 = byName['S13-old-stamp-watchdog'];
  assert.ok(s13.rows.some(r => r.reason === 'FEEDBACK_TIMEOUT'), '旧 stamp 不得抑制看门狗');

  // ---- R5-R2 补修反例（浏览器侧独立复核） ----
  const s14 = byName['S14-sequential-targets'];
  assert.equal(s14.rows.length, 2, '连续目标应各执行一次');
  assert.deepEqual(s14.rows.map(r => [r.attempt, r.target_id, r.status]),
    [[1, 0, 'DONE'], [2, 1, 'DONE']], '两个连续正常目标必须全部 DONE');
  assert.equal(s14.final_state, 'IDLE', '连续目标应自然回到 IDLE');
  assert.ok(s14.sim_duration_s < 39, '连续目标不得依赖 T_MAX 清理');
  const s15 = byName['S15-failed-then-next'];
  assert.equal(s15.rows[0].status, 'FAILED', '首个目标应明确失败');
  assert.equal(s15.rows[s15.rows.length - 1].status, 'DONE', '失败后必须继续下一目标');
  assert.equal(s15.rows[s15.rows.length - 1].target_id, 1);
  const s16 = byName['S16-old-monitor-replay'];
  assert.ok(!s16.rows.some(r => r.attempt >= 2 && r.status === 'CANCELLED' && r.reason === 'ERROR_LIMIT'),
    '旧 monitor/event 重放不得停止当前 attempt');
  assert.equal(s16.targets_done, 2, '旧事件重放后两个目标都应完成');
  const s16hit = (s16.replays || []).find(d => d.topic === '/monitor/event' && d.attempt === 1);
  assert.ok(s16hit, '反例必须真实投递旧 monitor/event');
  assert.ok(s16.executing_intervals.slice(1).some(iv => s16hit.t >= iv[0] && s16hit.t <= iv[1]),
    '旧事件必须落在后续 attempt 执行期内');
  const s17 = byName['S17-input-not-delivered'];
  assert.equal(s17.all_targets_terminal, false, '未送达输入目标不得虚报全部终态');
  assert.deepEqual(s17.pending_inputs, [2], '待处理输入身份必须可核对');
  assert.ok(s17.rows.some(r => r.status === 'NOT_STARTED' && r.reason === 'input-not-delivered'
    && r.target_id === 2), '未送达目标必须有显式记录');
  // 除专门的未送达反例外，所有场景都必须真正全部终态
  assert.ok(scen.filter(s => s.name !== 'S17-input-not-delivered')
    .every(s => s.all_targets_terminal), '存在未终态化任务');
  pass('R5-R2 终态与故障围栏反例浏览器侧复核通过');

  pass('综合案例实际运行：完成 ' + rows.filter(r => r.status === 'DONE').length +
    ' 项、拒绝 ' + rejections.length + ' 项、规划失败 ' +
    rows.filter(r => r.status === 'PLAN_FAILED').length + ' 项、安全停止 ' +
    rows.filter(r => r.status === 'CANCELLED').length + ' 项、失败终态 ' +
    rows.filter(r => r.status === 'FAILED').length + ' 项');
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
  // 宽表格由 enhanceTables 在首帧后包进 .table-scroll；等待包裹完成再测最终布局。
  await page.waitForFunction(() => {
    const tables = document.querySelectorAll('.article-detail-body table');
    return [...tables].every(t => t.parentNode && t.parentNode.classList.contains('table-scroll'));
  });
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
        await page.locator('#searchInput').fill('行为树导航');
        await page.locator('#app a[href="#/post/' + searchPostId + '"]').first().waitFor();
        await page.locator('#searchInput').fill('How Behavior Trees Modularize Hybrid Control Systems');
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