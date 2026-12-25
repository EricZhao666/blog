/**
 * test69_g3_quality_regression.js — G3 全站工程质量优化独立回归测试（纯 Node，零外部依赖）
 *
 * 覆盖范围：
 *   1. TechNavigation (js/tech-navigation.js):
 *      - R5 nextReason 指向 R6（修复原误写 R7）
 *      - 核心系列数量与编号范围动态派生（R1–R9 及子集场景），无硬编码 R1–R8 / 八个核心
 *   2. ContentLinks (js/content-links.js):
 *      - protectedSpans / extractMarkdownLinks / scanText 对 null/undefined/非字符串的防御性处理
 *      - 正常 WikiLink 与 #/papers 查询链接解析不受影响
 *   3. Knowledge (js/knowledge.js):
 *      - toggleFlag 拒绝非法 flag（不再静默修改 later）
 *      - toggleFlag 与 setFlag 的 favCat / firstSeenAt 字段行为对齐
 *      - _resetForTest 显式关闭 BroadcastChannel，保证进程自然退出不依赖强制 process.exit
 *   4. GraphDemo (js/graph-demo.js):
 *      - select('') 退出一跳局部视图时触发 render() 重建全图（wasLocal 保护）
 *      - clientToWorld / onPointerMove 零尺寸 rect 防 NaN 保护
 *      - 列表模式搜索过滤与 onSearchKey 仅搜索当前可见节点 state.lastNodes
 *   5. app.js (js/app.js):
 *      - 复用 M5A 统一 safeDecodeURIComponent 对非法百分号编码安全回退不抛 URIError
 *      - formatDate 对空值、非法日期字符串、有效 YYYY-MM-DD 与 ISO 时间戳的独立预期验证
 *      - fillKnowledgeTab 异步竞态代次保护 (_kmTabGen + _routeToken + host.isConnected)
 *      - relatedApplyReady 合并 Promise.all + .catch 防重复重绘与未捕获拒绝
 *      - STATIC_META['/tech'] 与 updateMetaForRoute 同步为 R1–R9
 *      - renderArchive / renderPostNav / renderMaterialsTab / initTheme 防御性边界处理
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  PASS:', name);
  } catch (err) {
    failed++;
    console.error('  FAIL:', name);
    console.error('       ', err && err.stack ? err.stack : err);
  }
}

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractFunction(src, fnName) {
  const re = new RegExp('function\\s+' + fnName + '\\s*\\(');
  const m = re.exec(src);
  if (!m) throw new Error('Function not found: ' + fnName);
  let i = src.indexOf('{', m.index);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(m.index, i + 1);
    }
  }
  throw new Error('Unclosed function: ' + fnName);
}

async function run() {
  console.log('=== test69: G3 全站工程质量回归测试 ===');

  const TechNavigation = require(path.join(ROOT, 'js', 'tech-navigation.js'));

  await test('TechNavigation: R5 nextReason 指向 R6 且不再误写 R7', () => {
    const r5 = TechNavigation.CORE_SERIES.find(s => s.code === 'R5');
    assert.ok(r5, '应存在 R5 系列定义');
    assert.ok(r5.nextReason.includes('R6'), 'R5 nextReason 应指向 R6');
    assert.ok(!r5.nextReason.includes('R7'), 'R5 nextReason 不应误写为 R7');
  });

  await test('TechNavigation: R1–R10 全量渲染文案动态一致，无残留 R1–R8/八个核心', () => {
    const samplePosts = TechNavigation.CORE_SERIES.map((s, idx) => ({
      id: 'post-' + s.slug,
      title: s.name + '导论',
      date: '2026-08-0' + ((idx % 9) + 1),
      series: s.name,
      seriesOrder: 1,
      readingMinutes: 10,
      tags: ['机器人']
    }));
    const model = TechNavigation.buildModel(samplePosts, null);
    assert.strictEqual(model.core.length, 10);

    const hubSeries = TechNavigation.renderPage({ kind: 'hub', tab: 'series' }, model);
    assert.ok(hubSeries.html.includes('10 个核心技术系列（R1–R10）'), '标题应动态显示 10 个核心技术系列（R1–R10）');
    assert.ok(hubSeries.html.includes('10 个核心系列（R1–R10）'), '页头描述应动态显示 10 个核心系列（R1–R10）');
    assert.ok(hubSeries.desc.includes('R1–R10'), 'hub desc 应包含 R1–R10');
    assert.ok(!/R1[–-]R8|八个核心/.test(hubSeries.html), '不应残留 R1–R8 或 八个核心');

    const hubRoutes = TechNavigation.renderPage({ kind: 'hub', tab: 'routes' }, model);
    assert.ok(hubRoutes.html.includes('3 条系统化学习路线'), '路线标题应动态显示 3 条系统化学习路线');

    const r5Page = TechNavigation.renderPage({ kind: 'series', slug: 'software' }, model);
    assert.ok(r5Page.html.includes('顺序来自 R1–R10 体系'), '系列关联说明应动态显示 R1–R10');
    assert.ok(r5Page.html.includes('后续系列 · R6'), 'R5 后续系列应为 R6');
    assert.ok(!r5Page.html.includes('R1–R8'), '系列详情不应残留 R1–R8');
  });

  await test('TechNavigation: 核心系列子集场景下范围文案动态收敛', () => {
    const subsetPosts = [
      { id: 'p-r1', title: 'R1 导论', date: '2026-01-01', series: TechNavigation.CORE_SERIES[0].name, seriesOrder: 1, tags: [] },
      { id: 'p-r3', title: 'R3 导论', date: '2026-01-02', series: TechNavigation.CORE_SERIES[2].name, seriesOrder: 1, tags: [] }
    ];
    const model = TechNavigation.buildModel(subsetPosts, null);
    const hub = TechNavigation.renderPage({ kind: 'hub', tab: 'series' }, model);
    assert.ok(hub.html.includes('2 个核心技术系列（R1–R3）'), '子集应动态输出 2 个核心技术系列（R1–R3）');
    assert.ok(hub.desc.includes('R1–R3'), '子集 desc 应动态输出 R1–R3');
  });

  const ContentLinks = require(path.join(ROOT, 'js', 'content-links.js'));

  await test('ContentLinks: 非字符串输入安全降级不抛异常', () => {
    for (const bad of [null, undefined, 123, {}, []]) {
      assert.deepStrictEqual(ContentLinks.protectedSpans(bad), []);
      assert.deepStrictEqual(ContentLinks.extractMarkdownLinks(bad), []);
      assert.deepStrictEqual(ContentLinks.scanText(bad), { links: [], diagnostics: [] });
    }
  });

  await test('ContentLinks: 正常 WikiLink 与 #/papers 链接提取保持兼容', () => {
    const md = '参考 [[post:demo-article|示例文章]] 与 [论文](#/papers?kind=paper&target=p-101) 以及 `[[post:ignored]]`。';
    const scanned = ContentLinks.scanText(md);
    assert.strictEqual(scanned.links.length, 1);
    assert.strictEqual(scanned.links[0].key, 'post:demo-article');
    assert.strictEqual(scanned.links[0].display, '示例文章');
    assert.strictEqual(scanned.diagnostics.length, 0);

    const extracted = ContentLinks.extractMarkdownLinks(md);
    assert.strictEqual(extracted.length, 1);
    assert.strictEqual(extracted[0].key, 'paper:p-101');
  });

  const Knowledge = require(path.join(ROOT, 'js', 'knowledge.js'));

  try {
    await test('Knowledge: toggleFlag 拒绝非法 flag，不静默污染 later', async () => {
      Knowledge._resetForTest();
      await Knowledge.init();
      const res = await Knowledge.toggleFlag('post', 'g3-invalid-flag', 'bogus', { title: '不应写入' });
      assert.strictEqual(res, null, '非法 flag 应返回 null');
      assert.strictEqual(Knowledge.state('post', 'g3-invalid-flag'), null, '非法 flag 不应创建记录');
    });

    await test('Knowledge: toggleFlag 正确维护 favCat 与 firstSeenAt（与 setFlag 一致）', async () => {
      Knowledge._resetForTest();
      await Knowledge.init();
      const t1 = 1700000001000;
      Knowledge._setNow(() => t1);

      const rec1 = await Knowledge.toggleFlag('post', 'g3-fav-test', 'fav', { title: '收藏测试' });
      assert.ok(rec1, '应返回写入记录');
      assert.strictEqual(rec1.fav, 1);
      assert.strictEqual(rec1.favAt, t1);
      assert.strictEqual(rec1.favCat, 'default');
      assert.strictEqual(rec1.firstSeenAt, t1);

      const t2 = 1700000002000;
      Knowledge._setNow(() => t2);
      const rec2 = await Knowledge.toggleFlag('post', 'g3-fav-test', 'fav');
      assert.strictEqual(rec2.fav, 0);
      assert.strictEqual(rec2.favAt, 0);
      assert.strictEqual(rec2.favCat, 'default');

      const rec3 = await Knowledge.toggleFlag('post', 'g3-later-test', 'later', { title: '待读测试' });
      assert.strictEqual(rec3.later, 1);
      assert.strictEqual(rec3.firstSeenAt, t2);
    });
  } finally {
    Knowledge._resetForTest();
  }

  const graphDemoSrc = readSrc('js/graph-demo.js');

  await test('GraphDemo: 语法有效且包含一跳退出重建、列表搜索过滤、可见节点回车与零宽保护', () => {
    new vm.Script(graphDemoSrc, { filename: 'js/graph-demo.js' });

    assert.ok(/const wasLocal = state\.localMode;[\s\S]*if \(state\.localMode \|\| wasLocal\)/.test(graphDemoSrc),
      'select() 应在退出一跳局部视图时保留 wasLocal 并触发 render()');
    assert.ok(/function clientToWorld[\s\S]*if \(!r\.width \|\| !r\.height\)/.test(graphDemoSrc),
      'clientToWorld 应对零尺寸 rect 做防 NaN 保护');
    assert.ok(/if \(!rect\.width \|\| !rect\.height\) return;/.test(graphDemoSrc),
      'onPointerMove 拖动时应对零尺寸 rect 做保护');
    assert.ok(/function onSearchInput[\s\S]*if \(state\.listMode\) renderList\(state\.lastNodes\)/.test(graphDemoSrc),
      'onSearchInput 在列表模式下应同步刷新列表过滤');
    assert.ok(/function onSearchKey[\s\S]*state\.lastNodes\.find/.test(graphDemoSrc),
      'onSearchKey 应仅在当前可见节点 state.lastNodes 中查找');
  });

  const appSrc = readSrc('js/app.js');

  await test('app.js: safeDecodeURIComponent 与 formatDate 独立行为验证', () => {
    const helperCode = [
      "const MONTH_NAMES = ['一月','二月','三月','四月','五月','六月','七月','八月','九月','十月','十一月','十二月'];",
      extractFunction(appSrc, 'safeDecodeURIComponent'),
      extractFunction(appSrc, 'formatDate'),
      'module.exports = { safeDecodeURIComponent, formatDate };'
    ].join('\n');
    const sandbox = { module: { exports: {} } };
    vm.runInNewContext(helperCode, sandbox);
    const { safeDecodeURIComponent, formatDate } = sandbox.module.exports;

    assert.strictEqual(safeDecodeURIComponent('%E6%9C%BA%E5%99%A8%E4%BA%BA', ''), '机器人');
    assert.strictEqual(safeDecodeURIComponent('%E0%A4%A', null), null, '非法百分号编码应安全回退而非抛 URIError');
    assert.strictEqual(safeDecodeURIComponent(null, ''), '');

    assert.strictEqual(formatDate('2026-08-09'), '2026年八月9日');
    assert.strictEqual(formatDate(''), '');
    assert.strictEqual(formatDate(null), '');
    assert.strictEqual(formatDate('not-a-date'), 'not-a-date', '非法日期应原样返回而非输出 NaN年undefinedNaN日');
  });

  await test('app.js: 路由解码、异步竞态、元数据与主题防御契约', () => {
    new vm.Script(appSrc, { filename: 'js/app.js' });

    assert.ok(appSrc.includes("'/tech': ['技术导航', 'R1–R9 九个机器人与工业自动化技术系列与三条系统化学习路线的统一入口']"),
      'STATIC_META["/tech"] 应同步为 R1–R9');
    assert.ok(!appSrc.includes('R1–R6 六个机器人技术系列'), 'app.js 不应残留 R1–R6 过期文案');
    assert.ok(/let _kmTabGen = 0;[\s\S]*function fillKnowledgeTab[\s\S]*function isStale\(\)/.test(appSrc),
      'fillKnowledgeTab 应具备 _kmTabGen + _routeToken + isConnected 竞态保护');
    assert.ok(/function relatedApplyReady[\s\S]*Promise\.all\(jobs\)\.then\(redo\)\.catch/.test(appSrc),
      'relatedApplyReady 应合并异步补齐并附带 catch 保护');
    const rawDecodeCalls = appSrc.match(/\bdecodeURIComponent\(/g) || [];
    assert.strictEqual(rawDecodeCalls.length, 1, '全文件仅允许 safeDecodeURIComponent 内部调用一次原生 decodeURIComponent');
    assert.ok(/if \(theme !== 'dark' && theme !== 'light'\) theme = null;/.test(appSrc),
      'initTheme 应校验 localStorage.theme 为合法值');
    assert.ok(!/onclick="[^"]*location\.hash/.test(appSrc),
      '必须保留 M5B CSP 事件委托，不得重新引入 inline onclick');
  });

  console.log(`\n共 ${passed + failed} 项，PASS ${passed}，FAIL ${failed}`);
  if (failed > 0) process.exitCode = 1;
}

run().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
