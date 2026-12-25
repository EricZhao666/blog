'use strict';

// M3A 技术导航专项验收。
// 分层：
//   A. 纯模型：系列/排序/论文/案例/路线目标/新增文章/移除文章（无浏览器）
//   B. 真实 Chromium：八系列与三路线可访问、导航入口、进度只读、键盘、主题、多视口无溢出
//   C. 既有契约轻量冒烟：WikiLink、静态页、搜索、推荐、SW 资源清单
//   D. 降级：技术导航脚本 / 引用索引加载失败时页面仍可用
//
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { createServer } = require('./helpers/server');
const { listen, requestedPort } = require('../helpers/port');
const TN = require('../../js/tech-navigation.js');

const root = path.resolve(__dirname, '../..');
const channel = process.env.PW_CHANNEL || 'chromium';
let passed = 0;

function read(relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

function pass(label) {
  passed++;
  console.log('PASS ' + label);
}

function loadFixtures() {
  const posts = new Function(read('js/data.js') + '\nreturn POSTS;')();
  const graph = JSON.parse(read('data/content-links.json'));
  return { posts, graph };
}

function nodeMap(graph) {
  const map = new Map();
  graph.nodes.forEach(node => { if (node && node.key) map.set(node.key, node); });
  return map;
}

function expectedSeriesPaperKeys(posts, graph, name) {
  const byKey = nodeMap(graph);
  const keys = new Set();
  posts.filter(post => post.series === name).forEach(post => {
    (graph.bySource['post:' + post.id] || []).forEach(key => {
      if (String(key).startsWith('paper:') && byKey.has(key) && byKey.get(key).href) keys.add(key);
    });
  });
  return keys;
}

function hrefPostIds(html) {
  return [...html.matchAll(/#\/post\/([^"?#]+)/g)].map(match => decodeURIComponent(match[1]));
}

function collectInternalHrefs(html) {
  return [...html.matchAll(/href="(#[^"]*)"/g)].map(match => match[1]);
}

// M3A-R：技术导航生成的每一条站内链接都必须指向当前模型里真实存在的目标。
// 文章 → POSTS；系列 → model.bySlug；路线 → model.routeBySlug；其余只允许既有站内路由。
function assertInternalLinks(html, model, knownIds, label) {
  const hrefs = collectInternalHrefs(html);
  assert.ok(hrefs.length > 0, label + ' 至少应渲染出一条内部链接');
  for (const href of hrefs) {
    let match;
    if ((match = /^#\/post\/([^"?#]+)/.exec(href))) {
      const id = decodeURIComponent(match[1]);
      assert.ok(knownIds.has(id), label + ' 出现失效文章入口：' + id);
      continue;
    }
    if ((match = /^#\/tech\/series\/([^/?#]+)/.exec(href))) {
      const slug = decodeURIComponent(match[1]);
      assert.ok(model.bySlug[slug], label + ' 出现失效系列入口：' + slug);
      continue;
    }
    if ((match = /^#\/tech\/route\/([^/?#]+)/.exec(href))) {
      const slug = decodeURIComponent(match[1]);
      assert.ok(model.routeBySlug[slug], label + ' 出现失效路线入口：' + slug);
      continue;
    }
    assert.match(href, /^#\/(tech|papers|lab\/|courses|$)/, label + ' 出现未登记的站内链接：' + href);
  }
  return hrefs.length;
}

function pageList(model) {
  return [
    { kind: 'hub', tab: 'series', label: '技术导航首页' },
    { kind: 'hub', tab: 'routes', label: '学习路线列表' },
    ...model.core.map(series => ({ kind: 'series', slug: series.slug, focus: '', label: series.code + ' 系列页' })),
    ...model.extras.map(series => ({ kind: 'series', slug: series.slug, focus: '', label: series.name })),
    ...model.routes.map(route => ({ kind: 'route', slug: route.slug, label: route.code + ' 路线页' }))
  ];
}

function assertModel() {
  const { posts, graph } = loadFixtures();
  const model = TN.buildModel(posts, graph);

  assert.equal(model.core.length, 11, '必须正好组织 R1–R11 十一个核心技术系列');
  assert.deepEqual(model.core.map(series => series.code), ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11']);
  assert.equal(model.stats.posts, posts.length, '模型文章总数必须等于权威 POSTS');
  assert.equal(model.routes.length, 3, '必须正好三条学习路线');
  pass('十一个核心系列与三条路线，文章总数动态等于 POSTS(' + posts.length + ')');

  const knownIds = new Set(posts.map(post => post.id));
  for (const series of model.core) {
    const authority = posts.filter(post => post.series === series.name)
      .sort((a, b) => Number(a.seriesOrder) - Number(b.seriesOrder));
    assert.equal(series.count, authority.length, series.name + ' 文章数量必须动态计算');
    assert.deepEqual(series.articles.map(article => article.id), authority.map(post => post.id),
      series.name + ' 必须严格按 seriesOrder 排序');
    assert.equal(series.panorama.id, authority[0].id, series.name + ' 技术全景必须是系列第 1 篇');
    assert.ok(series.cases.length >= 1, series.name + ' 必须给出综合案例入口');
    series.cases.forEach(item => assert.ok(knownIds.has(item.id), series.name + ' 案例目标必须存在'));
    assert.equal(series.paperCount, expectedSeriesPaperKeys(posts, graph, series.name).size,
      series.name + ' 对应论文数量必须来自正文显式引用');
    series.papers.forEach(paper => assert.ok(paper.href.startsWith('#/papers?'), series.name + ' 论文入口必须可点击'));
    series.articles.forEach(article => assert.ok(knownIds.has(article.id), series.name + ' 文章目标必须存在'));
  }
  pass('八系列数量/顺序/全景/案例/论文全部由权威数据推导');

  for (const route of model.routes) {
    assert.ok(route.stages.length >= 3, route.title + ' 至少三个阶段');
    assert.equal(route.missingIds.length, 0, route.title + ' 不得引用不存在的文章');
    assert.equal(route.articleCount, route.uniqueIds.length, route.title + ' 文章计数必须与唯一目标一致');
    assert.ok(route.cases.length >= 1, route.title + ' 必须给出案例');
    const seen = new Set();
    route.stages.forEach(stage => {
      assert.ok(stage.goal && stage.prereq, route.title + ' 每个阶段必须有目标与先修');
      stage.articles.forEach(article => {
        assert.ok(knownIds.has(article.id), route.title + ' 阶段文章必须存在');
        assert.ok(!seen.has(article.id), route.title + ' 同一路线不得重复罗列文章：' + article.id);
        seen.add(article.id);
      });
    });
    assert.ok(route.prereq.length >= 2 && route.outcomes.length >= 2, route.title + ' 路线信息完整');
  }
  pass('三条路线阶段目标/先修/唯一文章/案例均完整且无失效目标');

  for (const parsed of pageList(model)) {
    const page = TN.renderPage(parsed, model);
    assert.ok(page.html.length > 500, JSON.stringify(parsed) + ' 渲染结果不能为空');
    assert.ok(!/undefined/.test(page.html), JSON.stringify(parsed) + ' 渲染不能出现 undefined');
    hrefPostIds(page.html).forEach(id => assert.ok(knownIds.has(id), JSON.stringify(parsed) + ' 出现失效文章入口：' + id));
    assertInternalLinks(page.html, model, knownIds, parsed.label || JSON.stringify(parsed));
  }
  pass('全部页面渲染无空结果、无 undefined、内部链接逐条有目标');

  // 新增文章：同一系列自动纳入并按 seriesOrder 排序；未知系列自动进入扩展区。
  const newPost = {
    id: 'm3a-synthetic-new-post', title: 'M3A 合成新增文章', date: '2026-12-10',
    tags: ['测试'], excerpt: 'synthetic', readingMinutes: 4,
    series: '机器人运动规划与控制系列', seriesOrder: 99
  };
  const grown = TN.buildModel(posts.concat([newPost]), graph);
  const motion = grown.bySlug.motion;
  assert.equal(motion.count, posts.filter(post => post.series === '机器人运动规划与控制系列').length + 1,
    '新增文章后系列数量必须 +1');
  assert.equal(motion.articles[motion.articles.length - 1].id, newPost.id, '新增文章必须按 seriesOrder 排到末尾');
  assert.ok(TN.renderPage({ kind: 'series', slug: 'motion' }, grown).html.includes('#/post/' + newPost.id),
    '新增文章必须自动出现在系列页');
  const unknownPost = {
    id: 'm3a-synthetic-new-series', title: '未来系列文章', date: '2026-12-10',
    tags: [], excerpt: '', readingMinutes: 2, series: 'M3A 未来机器人系列', seriesOrder: 1
  };
  const grownSeries = TN.buildModel(posts.concat([unknownPost]), graph);
  assert.ok(grownSeries.extras.some(series => series.name === 'M3A 未来机器人系列' && series.count === 1),
    '未知系列必须自动进入扩展系列，而不是被静默丢弃');
  pass('新增文章自动纳入对应系列；未知系列自动进入扩展区');

  // 移除文章：系列/案例/路线所有入口必须随数据消失，不能留下失效链接。
  const removedCase = 'robot-motion-planning-control-case';
  const removedArticle = 'robot-lie-groups-se3-kinematics';
  const shrunk = TN.buildModel(posts.filter(post => post.id !== removedCase && post.id !== removedArticle), graph);
  assert.equal(shrunk.bySlug.motion.count, 10, '移除两篇后系列数量必须自动减为 10');
  const seriesHtml = TN.renderPage({ kind: 'series', slug: 'motion' }, shrunk).html;
  assert.ok(!seriesHtml.includes('#/post/' + removedCase), '移除案例后不得残留案例入口');
  assert.ok(!seriesHtml.includes('#/post/' + removedArticle), '移除文章后不得残留文章入口');
  assert.ok(shrunk.bySlug.motion.cases.length >= 1, '移除显式案例后应回退到现存收官文章');
  const route = shrunk.routeBySlug.fundamentals;
  assert.ok(route.missingIds.includes(removedArticle), '路线必须记录缺失策展目标供诊断');
  const routeHtml = TN.renderPage({ kind: 'route', slug: 'fundamentals' }, shrunk).html;
  assert.ok(!routeHtml.includes('#/post/' + removedArticle), '路线不得渲染已移除文章');
  assert.ok(routeHtml.includes('robot-rigid-body-dynamics-algorithms'), '路线其余文章必须保留');
  pass('移除文章/案例后系列与路线均不产生失效入口，并回退到现存案例');

  // 旧 hash 路由解析：新路由可识别，未知子路径必须回落而不是抛出。
  assert.deepEqual(TN.parseHash('/tech'), { kind: 'hub', tab: 'series', focus: '' });
  assert.equal(TN.parseHash('/tech?tab=routes').tab, 'routes');
  assert.equal(TN.parseHash('/tech/series/motion?focus=papers').focus, 'papers');
  assert.equal(TN.parseHash('/tech/route/fundamentals').kind, 'route');
  assert.equal(TN.parseHash('/tech/unknown').kind, 'unknown');
  pass('技术导航 hash 解析（含 tab/focus/未知路径）');
}

// M3A-R B：路线 B 的强化学习阶段必须按 MDP → PPO/SAC → 离线 RL → 机器人控制推进，
// 且阶段说明与实际 articleIds 顺序一致。
function assertRouteCuration() {
  const { posts, graph } = loadFixtures();
  const model = TN.buildModel(posts, graph);
  const routeB = model.routeBySlug['embodied-learning'];
  assert.ok(routeB, '路线 B 必须存在');
  const rlStage = routeB.stages.find(stage => stage.title === '强化学习与离线 RL');
  assert.ok(rlStage, '路线 B 必须保留「强化学习与离线 RL」阶段');
  assert.deepEqual(
    rlStage.articles.map(article => article.id),
    ['rl-from-mdp-to-ppo', 'ppo-sac-robot-reinforcement-learning', 'iql-cql-offline-robot-rl', 'rl-robot-control'],
    '路线 B 的 RL 阶段必须按 MDP → PPO/SAC → IQL/CQL → 机器人控制排序'
  );
  assert.match(rlStage.note, /MDP → PPO/, '阶段说明必须与新的阅读顺序一致');
  assert.ok(!/再看 SAC 与 IQL\/CQL，最后回到/.test(rlStage.note), '不得保留与顺序矛盾的旧说明');
  pass('路线 B 强化学习阶段：MDP → PPO/SAC → IQL/CQL → 机器人控制，说明与顺序一致');
}

// M3A-R C：显式综合案例 / 显式工程实践 / 标题推断 / 推荐收官阅读四档必须分别标注，
// 回退为系列末篇时不得宣称是可复现的综合工程案例。
function assertCaseSemantics() {
  const { posts, graph } = loadFixtures();
  const model = TN.buildModel(posts, graph);

  assert.equal(model.bySlug.industrial.caseKind, 'case', 'R6 带「综合案例」标签，必须识别为显式案例');
  assert.equal(model.bySlug.industrial.caseLabel, '综合案例');
  assert.equal(model.bySlug.embodied.caseKind, 'recommended', 'R1 无显式案例，只能标注为推荐收官阅读');
  assert.equal(model.bySlug.embodied.caseFallback, true);
  assert.equal(model.bySlug.vision.caseKind, 'inferred', '仅标题命中的只能算推断');

  const embodied = TN.renderPage({ kind: 'series', slug: 'embodied' }, model).html;
  assert.ok(embodied.includes('data-tn-case-kind="recommended"'), '回退档必须在 DOM 上标注 recommended');
  assert.ok(embodied.includes('不是可复现的综合工程案例'), '回退为末篇时不得宣称是可复现案例');
  assert.ok(embodied.includes('推荐收官阅读'), '回退档标题必须是推荐收官阅读');
  assert.ok(embodied.includes('#/post/visual-grasping-graspnet-anygrasp-hand-eye'), '回退入口必须保持可点击');

  const industrial = TN.renderPage({ kind: 'series', slug: 'industrial' }, model).html;
  assert.ok(industrial.includes('显式综合案例'), '显式案例必须明确写“显式”');

  const vision = TN.renderPage({ kind: 'series', slug: 'vision' }, model).html;
  assert.ok(vision.includes('正文未标注「综合案例 / 工程实践」'), '标题推断不得冒充显式案例');
  assert.ok(vision.includes('#/post/robot-visual-grasping-ur5-system-design'), '推断档入口同样保持可点击');
  pass('案例语义分档：显式案例 / 工程实践 / 标题推断 / 推荐收官阅读分别标注');
}

// M3A-R A：删目标与删整系列的隔离反例。移除后不得生成失效链接，
// 前后系列描述必须指向实际存在的系列，而不是过滤后数组下标对应的策展文案。
function assertLinkResilience() {
  const { posts, graph } = loadFixtures();

  // 反例 1：移除路线 B 延伸里的文章
  const withoutVla = posts.filter(post => post.id !== 'vla-industrial-challenges');
  const noVla = TN.buildModel(withoutVla, graph);
  const idsNoVla = new Set(withoutVla.map(post => post.id));
  const routeB = noVla.routeBySlug['embodied-learning'];
  assert.ok(
    !routeB.extensions.some(ext => String(ext.href).includes('vla-industrial-challenges')),
    '移除目标后不得继续渲染延伸入口'
  );
  assert.ok(
    routeB.missingExtensions.includes('#/post/vla-industrial-challenges'),
    '必须记录被丢弃的延伸目标供诊断'
  );
  const routeBHtml = TN.renderPage({ kind: 'route', slug: 'embodied-learning' }, noVla).html;
  assert.ok(!routeBHtml.includes('vla-industrial-challenges'), '路线 B 页面不得残留已移除文章链接');
  assertInternalLinks(routeBHtml, noVla, idsNoVla, '移除 vla-industrial-challenges 后的路线 B');
  pass('移除路线延伸目标后不生成失效链接，并记录 missingExtensions');

  // 反例 2：移除整个 R2 系列
  const withoutR2 = posts.filter(post => post.series !== '机器人视觉与操作系列');
  const noR2 = TN.buildModel(withoutR2, graph);
  const idsNoR2 = new Set(withoutR2.map(post => post.id));
  assert.equal(noR2.core.length, 10, '移除 R2 后核心系列应为 10 个');
  assert.equal(noR2.bySlug.vision, undefined, '已移除的系列不得仍可路由');

  const r1 = noR2.bySlug.embodied;
  assert.equal(r1.next.slug, 'learning', 'R1 的后续系列必须指向仍然存在的 R3');
  assert.equal(r1.next.code, 'R3');
  assert.equal(r1.next.canonical, false, '跳过了 R2，必须标记为非体系相邻');
  assert.deepEqual(r1.next.skipped, ['R2'], '必须如实记录被跳过的系列');
  assert.ok(!r1.next.reason.includes('R2 把全景'), '不得复用被移除系列的策展文案');
  assert.match(r1.next.reason, /R3/, '描述必须指向实际下一站 R3');

  const r3 = noR2.bySlug.learning;
  assert.equal(r3.prev.slug, 'embodied', 'R3 的前置系列必须指向仍然存在的 R1');
  assert.equal(r3.prev.code, 'R1');
  assert.ok(!r3.prev.reason.includes('R3 消费视觉'), '前置描述不得引用被移除的 R2 文案');
  assert.match(r3.prev.reason, /R3/, '前置描述必须落在当前系列 R3 上');

  for (const route of noR2.routes) {
    assert.ok(
      !route.extensions.some(ext => ext.target === 'vision'),
      route.code + ' 不得保留已移除系列的延伸入口'
    );
  }

  for (const page of pageList(noR2)) {
    assertInternalLinks(TN.renderPage(page, noR2).html, noR2, idsNoR2, '移除 R2 后的' + page.label);
  }
  pass('移除整个 R2 后前后系列描述与实际指向一致，全部内部链接无失效目标');
}

async function assertNoOverflow(page, label) {
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth
  }));
  assert.ok(layout.scrollWidth <= layout.clientWidth + 1, label + ' 不得横向溢出：' + JSON.stringify(layout));
}

async function gotoRoute(page, base, hash, selector) {
  await page.goto(base + hash, { waitUntil: 'domcontentloaded' });
  await page.locator(selector).first().waitFor({ state: 'visible' });
}

async function inspectSeries(page, base, series, viewport) {
  await gotoRoute(page, base, '#/tech/series/' + series.slug, '[data-tn-series-detail="' + series.slug + '"]');
  const detail = page.locator('[data-tn-series-detail="' + series.slug + '"]');
  assert.equal(await detail.locator('[data-tn-post]').count(), series.count, series.name + ' 文章行数量');
  const orders = await detail.locator('[data-tn-post] .tn-order').allTextContents();
  assert.deepEqual(orders.map(text => Number(text)), series.articles.map(article => Number(article.seriesOrder)),
    series.name + ' 页面序号必须与 seriesOrder 一致');
  const progressTotal = await detail.locator('[data-tn-series-progress]').getAttribute('data-tn-series-total');
  assert.equal(Number(progressTotal), series.count, series.name + ' 进度分母必须动态等于文章数');
  assert.ok(await detail.locator('.tn-progress-text').innerText() !== '', series.name + ' 进度必须可读');
  assert.equal(await detail.locator('.tn-case-card a').count(), series.cases.length, series.name + ' 案例入口数量');
  assert.equal(await detail.locator('.tn-cases').getAttribute('data-tn-case-kind'), series.caseKind,
    series.name + ' 案例语义档位必须与模型一致');
  if (series.caseKind === 'recommended') {
    const caseText = await detail.locator('.tn-cases').innerText();
    assert.ok(caseText.includes('不是可复现的综合工程案例'), series.name + ' 回退档不得宣称是可复现案例');
    assert.ok(caseText.includes('推荐收官阅读'), series.name + ' 回退档必须标注为推荐收官阅读');
  }
  assert.equal(await detail.locator('.tn-panorama-link').getAttribute('href'), '#/post/' + series.panorama.id,
    series.name + ' 技术全景入口');
  assert.equal(Number(await detail.locator('.tn-papers-section').getAttribute('data-tn-papers')), series.paperCount,
    series.name + ' 论文入口数量');
  if (series.core) {
    assert.equal(await detail.locator('.tn-rel-card').count(), 2, series.name + ' 必须展示前后系列关联');
    const relLinks = await detail.locator('.tn-rel-card h3 a').evaluateAll(links => links.map(link => link.getAttribute('href')));
    assert.ok(relLinks.length >= 1, series.name + ' 前后关联必须可点击');
  }
  await assertNoOverflow(page, series.name + ' ' + viewport.width + 'px');
  if (viewport.width === 1280) {
    const article = series.articles[0];
    await detail.locator('[data-tn-post="' + article.id + '"] .tn-article-title').click();
    await page.getByRole('heading', { name: article.title, level: 1, exact: true }).waitFor();
    pass('系列 ' + series.code + ' 全景文章实际打开：' + article.id);
  }
  pass('系列 ' + series.code + ' 可访问且排序/案例/论文/关联完整（' + viewport.width + 'px）');
}

async function inspectRoute(page, base, route, viewport) {
  await gotoRoute(page, base, '#/tech/route/' + route.slug, '[data-tn-route-detail="' + route.slug + '"]');
  const detail = page.locator('[data-tn-route-detail="' + route.slug + '"]');
  assert.equal(await detail.locator('.tn-stage').count(), route.stages.length, route.title + ' 阶段数量');
  const expectedRows = route.stages.reduce((sum, stage) => sum + stage.articles.length, 0);
  assert.equal(await detail.locator('[data-tn-post]').count(), expectedRows, route.title + ' 阶段文章行数量');
  const progressTotal = await detail.locator('[data-tn-route-progress]').getAttribute('data-tn-route-total');
  assert.equal(Number(progressTotal), route.articleCount, route.title + ' 进度分母必须等于唯一文章数');
  assert.equal(await detail.locator('.tn-case-card a').count(), route.cases.length, route.title + ' 案例入口数量');
  const hrefs = await detail.locator('[data-tn-post] .tn-article-title').evaluateAll(links => links.map(link => link.getAttribute('href')));
  const ids = hrefs.map(href => decodeURIComponent(href.slice('#/post/'.length)));
  ids.forEach(id => assert.ok(route.uniqueIds.includes(id), route.title + ' 出现不属于路线的文章入口：' + id));
  await assertNoOverflow(page, route.title + ' ' + viewport.width + 'px');
  if (viewport.width === 1280) {
    const lastStage = route.stages[route.stages.length - 1];
    const article = lastStage.articles[lastStage.articles.length - 1];
    await detail.locator('[data-tn-post="' + article.id + '"] .tn-article-title').click();
    await page.getByRole('heading', { name: article.title, level: 1, exact: true }).waitFor();
    pass('路线 ' + route.code + ' 终点文章实际打开：' + article.id);
  }
  pass('路线 ' + route.code + ' 可访问，阶段/目标/案例/进度完整（' + viewport.width + 'px）');
}

async function inspectProgressReadOnly(browser, base, fundamentalsTotal) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const articleId = 'robot-lie-groups-se3-kinematics';
  await gotoRoute(page, base, '#/post/' + articleId, '.article-detail-body');
  // 就绪条件：等文章页阅读进度测量真正完成（会 scheduleProgress），
  // 再由测试显式 flushProgress 把文章页自身的异步进度写入落盘并等待完成，
  // 之后才建立“进入技术导航前”的基线。否则文章页 5s 进度定时器 / 路由切换
  // 触发的 flushProgress 可能在基线快照之后提交，形成偶发的只读快照竞态。
  await page.waitForSelector('#readingProgress', { timeout: 10000 });
  await page.evaluate(() => new Promise(resolve => {
    const original = Knowledge.scheduleProgress;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (Knowledge.scheduleProgress === wrapped) Knowledge.scheduleProgress = original;
      resolve();
    };
    function wrapped() {
      let result;
      try { result = original.apply(this, arguments); } finally { finish(); }
      return result;
    }
    Knowledge.scheduleProgress = wrapped;
    window.dispatchEvent(new Event('resize'));
  }));
  const setup = await page.evaluate(async id => {
    const rec = await Knowledge.recordView('post', id, { title: '李群与 SE(3)' });
    await Knowledge.setReadState('post', id, 'done', 1);
    await Knowledge.setFlag('post', id, 'fav', true, { title: '李群与 SE(3)' });
    await Knowledge.flushProgress();
    const snap = await Knowledge.snapshot();
    return { rows: JSON.stringify(snap.rows), complete: snap.complete, rec: rec && rec.refId };
  }, articleId);
  assert.ok(setup.rows.length > 0, '进度测试前置记录必须写入');
  await gotoRoute(page, base, '#/tech/series/motion', '[data-tn-series-detail="motion"]');
  await page.waitForFunction(() => {
    const text = document.querySelector('[data-tn-series-progress="motion"] .tn-progress-text');
    return text && text.textContent.includes('已读');
  });
  const doneText = await page.locator('[data-tn-series-progress="motion"] .tn-progress-text').innerText();
  assert.ok(/已读 1 \/ 12/.test(doneText), '系列进度应显示已读 1 / 12，实际：' + doneText);
  assert.ok(await page.locator('[data-tn-post="' + articleId + '"] .tn-status-done').count() >= 1, '已读文章状态必须标注');
  await gotoRoute(page, base, '#/tech/route/fundamentals', '[data-tn-route-detail="fundamentals"]');
  await page.waitForFunction(() => {
    const text = document.querySelector('[data-tn-route-progress="fundamentals"] .tn-progress-text');
    return text && text.textContent.includes('已读');
  });
  assert.ok(new RegExp('已读 1 / ' + fundamentalsTotal).test(await page.locator('[data-tn-route-progress="fundamentals"] .tn-progress-text').innerText()),
    '路线进度应复用同一条已读记录');
  const after = await page.evaluate(async () => {
    await Knowledge.flushProgress();
    const snap = await Knowledge.snapshot();
    const fav = (await Knowledge.list({ type: 'post' })).find(row => row.refId === 'robot-lie-groups-se3-kinematics');
    return { rows: JSON.stringify(snap.rows), fav: !!(fav && fav.fav), state: fav && fav.readState };
  });
  assert.equal(after.rows, setup.rows, '进入技术导航不得写入或改写任何阅读记录');
  assert.ok(after.fav && after.state === 'done', '收藏与已读状态必须保持');
  pass('阅读进度只读展示（已读 1/12）且个人记录逐字节不变');
  await context.close();
}

async function main() {
  assertModel();
  assertRouteCuration();
  assertCaseSemantics();
  assertLinkResilience();

  const { posts, graph } = loadFixtures();
  const model = TN.buildModel(posts, graph);
  const known = new Set(posts.map(post => post.id));
  const { server } = createServer(root, '/blog');
  const port = await listen(server, requestedPort());
  const origin = 'http://127.0.0.1:' + port;
  const base = origin + '/blog/';
  let browser;
  try {
    const launch = channel === 'chromium' ? { headless: true } : { headless: true, channel };
    browser = await chromium.launch(launch);
    for (const viewport of [{ width: 1280, height: 900 }, { width: 1024, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));

      await gotoRoute(page, base, '#/', '.article-card');
      if (viewport.width < 769) {
        await page.locator('.menu-toggle').click();
        await page.locator('#siteNav a[href="#/tech"]').click();
      } else {
        await page.locator('.nav-link[data-route="/tech"]').click();
      }
      await page.locator('.tn-page[data-tn-view="hub"]').waitFor();
      assert.equal(await page.evaluate(() => location.hash), '#/tech', '从首页一键进入技术导航');
      assert.equal(await page.locator('[data-tn-series]').count(), 11, '技术导航必须展示十一个核心系列');
      assert.equal(await page.locator('.nav-link[data-route="/tech"].active').count(), 1, '技术导航导航项必须高亮');
      assert.ok((await page.locator('.tn-summary').innerText()).includes('11 个核心技术系列'), '概览必须动态显示系列数');
      await assertNoOverflow(page, '技术导航首页 ' + viewport.width + 'px');
      pass('首页一键进入技术导航，十一系列齐全（' + viewport.width + 'px）');

      for (const series of model.core) await inspectSeries(page, base, series, viewport);

      await gotoRoute(page, base, '#/tech?tab=routes', '.tn-page[data-tn-view="hub"]');
      assert.equal(await page.locator('[data-tn-route]').count(), 3, '学习路线标签必须展示三条路线');
      for (const route of model.routes) await inspectRoute(page, base, route, viewport);

      // 键盘：Tab 到“学习路线”标签并按 Enter
      await gotoRoute(page, base, '#/tech', '.tn-tabs');
      await page.locator('.tn-tab[href="#/tech?tab=routes"]').focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('.tn-tab[aria-selected="true"]')?.textContent === '学习路线');
      pass('键盘可切换学习路线标签（' + viewport.width + 'px）');

      // 主题：深色下页面可读、无溢出
      await page.locator('#themeToggle').click();
      await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark');
      await gotoRoute(page, base, '#/tech/series/industrial', '[data-tn-series-detail="industrial"]');
      await assertNoOverflow(page, '深色技术导航 ' + viewport.width + 'px');
      pass('深色主题下技术导航可用（' + viewport.width + 'px）');

      assert.deepEqual(errors, [], '技术导航不得出现未捕获异常');
      await context.close();
    }

    await inspectProgressReadOnly(browser, base, model.routeBySlug.fundamentals.articleCount);

    // 既有契约轻量冒烟（完整矩阵由对应专项套件覆盖）
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    await gotoRoute(page, base, '#/post/robot-motion-planning-control-panorama', '.article-detail-body');
    assert.ok(await page.locator('.article-detail-body .wikilink').count() > 0, 'WikiLink 必须仍渲染');
    assert.equal(await page.locator('.article-detail-body .wikilink-unresolved').count(), 0, 'WikiLink 不得未解析');
    await page.locator('[data-related-filled="1"]').waitFor({ timeout: 10000 });
    pass('既有契约：WikiLink 与相关阅读仍工作');

    await gotoRoute(page, base, '#/', '.article-card');
    await page.locator('#searchInput').fill('机器人运动规划与控制技术全景');
    await page.locator('#app a[href="#/post/robot-motion-planning-control-panorama"]').first().waitFor();
    pass('既有契约：站内搜索仍可定位系列全景文章');

    const staticRes = await page.request.get(base + 'posts/robot-motion-planning-control-panorama.html');
    assert.equal(staticRes.status(), 200, '静态文章页必须保持可访问');
    const staticHtml = await staticRes.text();
    assert.ok(staticHtml.includes('posts/robot-motion-planning-control-panorama.html'), '静态页 canonical 契约保持');
    pass('既有契约：静态文章页 200 且 canonical 不变');

    const sw = read('sw.js');
    assert.ok(sw.includes('./js/tech-navigation.js'), 'SW 可选资源必须包含技术导航模块');
    assert.ok(/const CACHE_VERSION = '2026-/.test(sw), 'SW 版本必须按发布递增');
    pass('既有契约：SW 资源清单与版本已更新');
    await context.close();

    // 降级：模块加载失败 → 明确兜底；索引失败 → 系列仍可读
    const degrade = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    await degrade.route('**/js/tech-navigation.js', route => route.abort());
    const p1 = await degrade.newPage();
    await p1.goto(base + '#/tech', { waitUntil: 'domcontentloaded' });
    await p1.locator('.empty-state').waitFor({ timeout: 10000 });
    assert.ok((await p1.locator('.empty-state').innerText()).includes('技术导航'), '脚本失败必须显示明确兜底');
    pass('降级：技术导航脚本加载失败显示兜底而非白屏');

    await degrade.unroute('**/js/tech-navigation.js');
    await degrade.route('**/data/content-links.json', route => route.abort());
    const p2 = await degrade.newPage();
    await p2.goto(base + '#/tech/series/motion', { waitUntil: 'domcontentloaded' });
    await p2.locator('[data-tn-series-detail="motion"]').waitFor({ timeout: 10000 });
    assert.equal(await p2.locator('[data-tn-post]').count(), 12, '索引失败不得影响系列文章');
    assert.equal(await p2.locator('.tn-papers-section').getAttribute('data-tn-papers'), '0');
    assert.ok((await p2.locator('.tn-papers-section').innerText()).includes('论文索引尚未加载'), '索引失败必须显式降级论文入口');
    pass('降级：引用索引失败时系列仍可读，论文入口明确说明');
    await degrade.close();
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
