'use strict';

// Content-R6 实际站点验收。以图谱的真实系列、论文与案例结果为样本，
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
const series = '工业机器人与智能制造系列';
const channel = process.env.PW_CHANNEL || 'chromium';
const caseId = 'smart-manufacturing-joint-simulation-case';
const searchPostId = 'plc-state-machine-industrial-control';
const searchPaperId = 'pub-roth-patchcore-2022';
const caseScript = 'docs/content/robotics-r6/case/r6_manufacturing_case.py';
const caseJson = 'docs/content/robotics-r6/case/r6_case_results.json';
const caseCsv = 'docs/content/robotics-r6/case/r6_case_results.csv';
const caseSummary = 'docs/content/robotics-r6/case/r6_case_summary.csv';
const caseSvg = 'docs/content/robotics-r6/case/r6_case_chart.svg';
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
  const matrix = read('docs/content/robotics-r6/CONTENT_R6_COVERAGE_MATRIX.md');
  const listed = [...matrix.matchAll(/\(\.\.\/\.\.\/\.\.\/data\/posts\/([a-z0-9-]+)\.md\)/g)]
    .map(match => match[1]).sort();
  const inSeries = postMetadata.filter(post => post.series === series).map(post => post.id).sort();
  const graphPosts = graph.nodes.filter(node => node.type === 'post' && node.series === series);
  assert.equal(listed.length, 12, '覆盖矩阵必须列出 12 篇 R6 文章');
  assert.ok(listed.includes(caseId), '覆盖矩阵缺少工程案例');
  assert.deepEqual(inSeries, listed, '覆盖矩阵与文章系列元数据不一致');
  assert.deepEqual(graphPosts.map(node => node.refId).sort(), listed, '图谱缺少 R6 系列文章');
  // 系列顺序 1..12 且唯一
  const orders = postMetadata.filter(post => post.series === series).map(post => post.seriesOrder).sort((a, b) => a - b);
  assert.deepEqual(orders, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'R6 系列顺序必须为 1..12');
  pass('系列顺序 1..12 与覆盖矩阵一致');

  const citedIds = new Set();
  const posts = graphPosts.map(node => {
    const markdown = read('data/posts/' + node.refId + '.md');
    const paperIds = extractMarkdownLinks(markdown).filter(link => link.type === 'paper')
      .map(link => link.refId).sort();
    const indexed = (graph.bySource[node.key] || []).filter(key => key.startsWith('paper:'))
      .map(key => key.slice('paper:'.length)).sort();
    assert.deepEqual(indexed, paperIds, node.refId + ' 的正文与图谱论文引用不一致');
    paperIds.forEach(id => citedIds.add(id));
    // 每篇正文必须包含：公式/代码段、表格、与 R1–R5 的 WikiLink
    assert.ok(/^\x60{3}[^\n]*\n[\s\S]*?\n\x60{3}/m.test(markdown), node.refId + ' 缺少代码或公式块');
    assert.ok(markdown.includes('| --- |'), node.refId + ' 缺少对比表格');
    const postLinks = [...markdown.matchAll(/\[\[post:([a-z0-9-]+)(?:\|[^\]]*)?\]\]/g)].map(match => match[1]);
    assert.ok(postLinks.some(id => !listed.includes(id)), node.refId + ' 缺少与 R1–R5 的关联');
    return { ...node, markdown, paperIds };
  });
  pass('系列正文覆盖 ' + posts.length + ' 篇，论文引用与图谱一致');

  const bib = read('docs/content/robotics-r6/robotics_r6_papers.bib');
  const batchIds = [...bib.matchAll(/^\s*note = \{ID: (pub-[a-z0-9-]+);/gm)].map(match => match[1]);
  const entries = [...bib.matchAll(/^@\w+\{/gm)].length;
  const publicIds = new Set(JSON.parse(read('data/papers/public-papers.json')).map(paper => paper.id));
  assert.equal(entries, 30, 'R6 BibTeX 必须是 30 条');
  assert.equal(batchIds.length, entries, 'R6 BibTeX 条目缺少稳定 ID');
  assert.equal(new Set(batchIds).size, entries, 'R6 BibTeX 稳定 ID重复');
  for (const id of batchIds) {
    assert.ok(publicIds.has(id), id + ' 缺少公开论文源');
    assert.ok(citedIds.has(id), id + ' 未被 R6 正文引用');
  }
  assert.equal(new Set(posts.flatMap(post => post.paperIds)).size, 30, 'R6 正文应恰好引用 30 篇新增论文');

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

// 恢复时不执行过期任务：构造"取货途中目的地工位故障"的恢复路径，
// 断言任务被取消而不是被执行（浏览器侧独立调用的 Python 反例）。
const STALE_CANCEL_SNIPPET = `
import importlib.util, sys
spec = importlib.util.spec_from_file_location('r6', sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
exo = m.generate_exogenous('normal', m.SEEDS[0], m.scenario_params('normal'))
sim = m.Sim('normal', m.SEEDS[0], 'fifo', exo)
p = sim.parts[0]
st = sim.stations['WS1']
p['state'] = 'in_process'
p['loc'] = 'WS1'
st['done_part'] = p
r = sim.new_request(kind='part', part_id=p['id'], src='WS1', dst='B2')
tp = sim.transporters[0]
sim.assign(tp, r)
assert tp['task'] is not None and not tp['task']['loaded']
assert sim.buffers['B2']['reserved'] == 1
sim.stations['WS2']['failed'] = True
sim.on_tp_fault_end(0)
assert tp['task'] is None, '过期任务必须被取消'
assert sim.cancelled_tasks[-1]['reason'] == 'stale-after-recovery'
assert r['state'] == 'pending' and sim.buffers['B2']['reserved'] == 0
assert len(sim.executed_task_ids) == 0, '被取消任务不得被执行'
sim.stations['WS2']['failed'] = False
sim.dispatch()
assert tp['task'] is not None and tp['task']['req_id'] == r['id'], '修复后应重新派发同一请求'
print('STALE_CANCEL_OK')
`;

// WIP 最小反例：一单在仿真结束前 10 s 到达且物料始终未就绪，另一单在结束之后才到达。
// 断言 28800 s 上的时间平均值只算「已到达」的 10 s，未到达订单不计入积压或在制品。
const WIP_MIN_SNIPPET = `
import importlib.util, sys
spec = importlib.util.spec_from_file_location('r6', sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
T = m.T_END
proc = {ws: 1.0 for ws in m.STATIONS}
exo = {
    'orders': [
        {'id': 0, 'arrival': T - 10.0, 'ready': T + 500.0, 'proc': dict(proc), 'u_q1': 0.9, 'u_q2': 0.9},
        {'id': 1, 'arrival': T + 50.0, 'ready': T + 500.0, 'proc': dict(proc), 'u_q1': 0.9, 'u_q2': 0.9},
    ],
    'station_faults': {ws: [] for ws in m.STATIONS},
    'tp_faults': {0: [], 1: []},
}
sim = m.Sim('normal', 777, 'fifo', exo)
r = sim.run()
assert r['hard_violations'] == 0, sim.violations
assert r['orders'] == 2 and r['orders_arrived'] == 1 and r['orders_not_arrived'] == 1, r
assert r['unfinished'] == 2 and r['good_output'] == 0
assert r['avg_wip'] == 0.0, r['avg_wip']
assert r['avg_backlog'] == round(10.0 / T, 4), r['avg_backlog']
assert r['avg_open_orders'] == round(10.0 / T, 4), r['avg_open_orders']
assert r['wip_time_integral_s'] == 0.0
assert abs(r['backlog_time_integral_s'] - 10.0) < 1e-9
assert abs(r['open_orders_time_integral_s'] - 10.0) < 1e-9
assert abs(r['mean_wait_s'] - 10.0) < 1e-9, r['mean_wait_s']
assert abs(r['p95_wait_s'] - 10.0) < 1e-9
naive = float(sum(1 for p in sim.parts.values() if p['terminal'] is None))
assert naive == 2.0 and naive > 1000.0 * r['avg_open_orders'], '旧口径应显著高估'
print('WIP_MIN_OK')
`;

// 出料口等待反例：单件在 WS1 加工 28000 s，此后无可用搬运设备，零件停在工位出料口直到 T_END。
// 断言结束结算把这段等待补齐，且加工与运输时间没有被计入等待。
const WAIT_SETTLE_SNIPPET = `
import importlib.util, sys
spec = importlib.util.spec_from_file_location('r6', sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
T = m.T_END
proc = {'WS1': 28000.0, 'WS2': 10.0, 'WS3': 10.0, 'WS4': 10.0}
exo = {
    'orders': [{'id': 0, 'arrival': 0.0, 'ready': 0.0, 'proc': proc, 'u_q1': 0.2, 'u_q2': 0.2}],
    'station_faults': {ws: [] for ws in m.STATIONS},
    'tp_faults': {0: [(100.0, T)], 1: [(100.0, T)]},
}
sim = m.Sim('normal', 4242, 'fifo', exo)
r = sim.run()
assert r['hard_violations'] == 0, sim.violations
p = sim.parts[0]
assert p['state'] == 'in_process' and sim.stations['WS1']['done_part'] is p, p['state']
out_wait = T - p['proc_end']
assert abs(p['proc_total'] - 28000.0) < 1e-9, p['proc_total']
assert abs(p['wait_total'] - (m.LOAD_UNLOAD_S + out_wait)) < 1e-9, (p['wait_total'], out_wait)
assert abs(r['mean_wait_s'] - round(p['wait_total'], 3)) < 1e-9
assert abs(r['p95_wait_s'] - round(p['wait_total'], 3)) < 1e-9
assert p['wait_total'] + p['proc_total'] + p['transport_total'] <= T + 1e-6
assert p['wait_total'] < T - p['proc_total']
assert r['avg_wip'] > 0.0
print('WAIT_SETTLE_OK')
`;

function runCase() {
  // 隔离临时目录运行，避免覆盖仓库产物；再与已提交产物字节级比较，
  // 使「已提交产物过期」必然导致测试失败（而非被运行结果掩盖）。
  const committed = {
    json: fs.readFileSync(path.join(root, caseJson)),
    csv: fs.readFileSync(path.join(root, caseCsv)),
    summary: fs.readFileSync(path.join(root, caseSummary)),
    svg: fs.readFileSync(path.join(root, caseSvg))
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r6r-case-'));
  let out, freshJson, freshCsv, freshSummary, freshSvg;
  try {
    out = execFileSync('python', [path.join(root, caseScript), '--outdir', tmp],
      { cwd: root, encoding: 'utf8' });
    freshJson = fs.readFileSync(path.join(tmp, 'r6_case_results.json'));
    freshCsv = fs.readFileSync(path.join(tmp, 'r6_case_results.csv'));
    freshSummary = fs.readFileSync(path.join(tmp, 'r6_case_summary.csv'));
    freshSvg = fs.readFileSync(path.join(tmp, 'r6_case_chart.svg'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // 零污染：运行后仓库四份产物字节不变
  assert.ok(fs.readFileSync(path.join(root, caseJson)).equals(committed.json), '案例运行污染了仓库 JSON');
  assert.ok(fs.readFileSync(path.join(root, caseCsv)).equals(committed.csv), '案例运行污染了仓库 CSV');
  assert.ok(fs.readFileSync(path.join(root, caseSummary)).equals(committed.summary), '案例运行污染了仓库汇总 CSV');
  assert.ok(fs.readFileSync(path.join(root, caseSvg)).equals(committed.svg), '案例运行污染了仓库 SVG');
  // 字节级一致：已提交产物必须与隔离重跑完全相同
  assert.ok(freshJson.equals(committed.json), '已提交案例 JSON 过期（与隔离重跑字节不一致）');
  assert.ok(freshCsv.equals(committed.csv), '已提交案例 CSV 过期（与隔离重跑字节不一致）');
  assert.ok(freshSummary.equals(committed.summary), '已提交案例汇总 CSV 过期（与隔离重跑字节不一致）');
  assert.ok(freshSvg.equals(committed.svg), '已提交案例 SVG 过期（与隔离重跑字节不一致）');
  pass('JSON / CSV / 汇总 CSV / SVG 四产物字节级一致且仓库零污染');
  // 反例自检：篡改一个字节必须被比较器判为不一致（证明旧产物会失败）
  const tampered = Buffer.from(freshJson);
  tampered[Math.floor(tampered.length / 2)] ^= 0x01;
  assert.ok(!tampered.equals(committed.json), '字节比较器未能识别过期/篡改产物');
  pass('过期产物反例：篡改字节被比较器拒绝');

  const text = freshJson.toString('utf8');
  assert.ok(!/wall|elapsed|duration_ms|generated_at|timestamp/i.test(text), '确定性结果不得包含墙钟字段');
  const result = JSON.parse(text);
  const runs = result.runs;
  assert.equal(runs.length, result.seeds.length * result.scenarios.length * result.policies.length,
    '运行次数必须等于 种子 × 工况 × 策略');
  assert.ok(result.seeds.length >= 10, '至少 10 个固定种子');
  assert.deepEqual(result.scenarios,
    ['normal', 'load-fluctuation', 'material-delay', 'equipment-fault', 'quality-abnormal', 'resource-tight']);
  assert.deepEqual(result.policies, ['fifo', 'dynamic']);
  assert.ok(out.includes('R6_CASE_OK'), '案例自检未通过');

  // 公平性：同一 (工况, 种子) 下两种策略订单数相同（共享外生输入）
  for (const scenario of result.scenarios) {
    for (const seed of result.seeds) {
      const pair = runs.filter(r => r.scenario === scenario && r.seed === seed);
      assert.equal(pair.length, 2, scenario + '/' + seed + ' 缺少策略运行');
      assert.equal(pair[0].orders, pair[1].orders, scenario + '/' + seed + ' 两策略输入不一致');
    }
  }
  pass('两策略使用相同外生输入（' + runs.length + ' 次运行）');

  // 可靠性断言：每次运行硬约束为 0，守恒成立，状态可追踪
  for (const r of runs) {
    assert.equal(r.hard_violations, 0, r.scenario + '/' + r.policy + ' 硬约束违规');
    assert.equal(r.orders, r.good_output + r.scrap + r.unfinished, '零件不守恒');
    assert.equal(Object.values(r.final_status).reduce((a, b) => a + b, 0), r.orders, '最终状态计数之和不等于订单数');
    assert.ok(r.good_output + r.scrap + r.unfinished > 0);
    assert.ok(r.tp_util_mean >= 0 && r.tp_util_mean <= 1, '搬运利用率越界');
    for (const [buf, max] of Object.entries(r.buffer_max)) {
      assert.ok(max <= result.params[r.scenario].buffer_caps[buf], buf + ' 缓存超容量');
    }
    assert.ok(r.stale_events_ignored >= 0);
    // 统计口径：全部订单在时域内到达；物理 WIP 不超过订单数；未完成订单 ≥ 物理 WIP
    assert.equal(r.orders_arrived, r.orders, '全部订单应在仿真时域内到达');
    assert.equal(r.orders_not_arrived, 0);
    assert.ok(r.avg_wip > 0 && r.avg_wip <= r.orders, r.scenario + '/' + r.policy + ' 物理在制品均值越界');
    assert.ok(r.avg_backlog >= 0 && r.avg_open_orders >= r.avg_wip - 1e-9,
      '未完成订单均值应不少于物理在制品均值');
    // 时间积分与均值自洽（avg_wip 保留 4 位，允许 2 s 舍入误差）
    assert.ok(Math.abs(r.wip_time_integral_s - r.avg_wip * result.sim_clock_end_s) <= 2.0,
      'WIP 时间积分与均值不自洽');
    assert.ok(Math.abs(r.open_orders_time_integral_s - r.avg_open_orders * result.sim_clock_end_s) <= 2.0,
      '未完成订单时间积分与均值不自洽');
  }
  for (const k of Object.keys(result.checks)) assert.equal(result.checks[k], true, '自检失败: ' + k);
  // 未完成任务必须如实统计：至少在某些运行中存在未完成件
  assert.ok(runs.some(r => r.unfinished > 0), '所有运行都 100% 完成，无法证明未完成被如实统计');
  assert.ok(runs.some(r => r.unfinished === 0) || runs.every(r => r.completion_rate < 1),
    '完成率统计自相矛盾');
  // 故障工况必须触发取消路径，且故障工位不得开工
  const faultRuns = runs.filter(r => r.scenario === 'equipment-fault');
  assert.ok(faultRuns.some(r => r.tasks_cancelled > 0), '设备故障工况未触发任务取消');
  pass('可靠性断言：硬约束违规 0、守恒、未完成如实统计、故障取消路径已触发');

  // 反例：不预设动态策略处处占优——至少一个工况的缺料停机时间在动态策略下更差或持平
  const summary = result.summary;
  assert.equal(summary.length, result.scenarios.length * result.policies.length);
  const worse = result.scenarios.filter(scenario => {
    const f = summary.find(s => s.scenario === scenario && s.policy === 'fifo');
    const d = summary.find(s => s.scenario === scenario && s.policy === 'dynamic');
    return d.starve_total_s.mean >= f.starve_total_s.mean;
  });
  assert.ok(worse.length >= 1, '动态策略在所有工况的所有指标上都占优，结果可疑');
  const tight = summary.find(s => s.scenario === 'resource-tight' && s.policy === 'dynamic');
  const tightF = summary.find(s => s.scenario === 'resource-tight' && s.policy === 'fifo');
  assert.ok(tight.starve_total_s.mean > tightF.starve_total_s.mean, '资源紧张工况应出现缺料退步反例');
  pass('反例覆盖：动态策略在 ' + worse.join(', ') + ' 工况下缺料停机未改善');

  // 60 组配对实验：增产 / 持平 / 减产的实际计数，不预设动态策略占优
  const paired = result.paired_good_output;
  assert.equal(paired.pairs, 60, '配对实验应为 60 组');
  assert.equal(paired.runs.length, 60);
  assert.equal(paired.increase + paired.equal + paired.decrease, 60, '配对计数之和不为 60');
  assert.equal(paired.increase, paired.runs.filter(x => x.delta > 0).length);
  assert.equal(paired.decrease, paired.runs.filter(x => x.delta < 0).length);
  assert.ok(paired.decrease >= 1, '应有至少一组减产，否则配对统计可疑');
  pass('60 组配对：增产 ' + paired.increase + ' / 持平 ' + paired.equal + ' / 减产 ' + paired.decrease);

  // 恢复不执行过期任务：独立 Python 反例
  const staleOut = execFileSync('python', ['-c', STALE_CANCEL_SNIPPET, path.join(root, caseScript)],
    { cwd: root, encoding: 'utf8' });
  assert.ok(staleOut.includes('STALE_CANCEL_OK'), '恢复时过期任务取消反例失败');
  pass('恢复反例：目的地故障时过期任务被取消而不执行');

  // WIP 最小反例与出料口等待结算反例
  const wipOut = execFileSync('python', ['-c', WIP_MIN_SNIPPET, path.join(root, caseScript)],
    { cwd: root, encoding: 'utf8' });
  assert.ok(wipOut.includes('WIP_MIN_OK'), 'WIP 最小反例失败');
  pass('WIP 反例：结束前 10 s 到达计入积压而非在制，28800 s 均值 = 10/28800');
  const waitOut = execFileSync('python', ['-c', WAIT_SETTLE_SNIPPET, path.join(root, caseScript)],
    { cwd: root, encoding: 'utf8' });
  assert.ok(waitOut.includes('WAIT_SETTLE_OK'), '出料口等待结算反例失败');
  pass('等待反例：出料口等待结算至 T_END，加工与运输时间未计入等待');

  pass('综合案例实际运行：合格品合计 ' + runs.reduce((a, r) => a + r.good_output, 0) +
    ' 件、取消任务 ' + runs.reduce((a, r) => a + r.tasks_cancelled, 0) + ' 项、未完成 ' +
    runs.reduce((a, r) => a + r.unfinished, 0) + ' 件');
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
        await page.locator('#searchInput').fill('状态机');
        await page.locator('#app a[href="#/post/' + searchPostId + '"]').first().waitFor();
        await page.locator('#searchInput').fill('Towards Total Recall in Industrial Anomaly Detection');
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
