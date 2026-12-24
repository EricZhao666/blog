#!/usr/bin/env node
'use strict';
/**
 * Batch 9E：学习统计口径专项（无浏览器）
 *
 * 直接 require 真实 js/learning-stats.js，覆盖：
 *   空记录 / 去重 / 已浏览判定 / 收藏与待读重叠 / 人工已读与未读 /
 *   进度与完成率边界 / 项目无进度 / 已删除内容 / 未知元数据 / 多方向 /
 *   分类新建删除重命名 / 500 与 2000 记录规模 / 输入不可变 / 不支持项清单。
 *
 * 用法：node tests/test54_learning_stats.js
 */
const path = require('path');
const LS = require(path.resolve(__dirname, '..', 'js', 'learning-stats.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  const ok = !!cond;
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  (' + extra + ')' : ''));
}

const NOW = 1764000000000;   // 固定时间，避免用例依赖真实时钟
const DAY = 86400000;

function rec(type, refId, over) {
  return Object.assign({
    key: type + ':' + refId, type: type, refId: refId, title: '',
    fav: 0, favAt: 0, favCat: 'default', later: 0, laterAt: 0,
    readState: 'none', progress: 0,
    firstSeenAt: 0, lastSeenAt: 0, doneAt: 0, updatedAt: 0
  }, over || {});
}

function post(id, over) { return rec('post', id, over); }
function project(id, over) { return rec('project', id, over); }

const CATS = [
  { id: 'default', name: '默认分类', system: true },
  { id: 'cat-a', name: '论文', system: false }
];

// 内容元数据：content[type][refId]
function content(extra) {
  const base = {
    post: {
      p1: { title: '文章一', tags: ['机器人', '技术笔记'] },
      p2: { title: '文章二', tags: ['深度学习'] },
      p3: { title: '文章三', tags: ['随笔', '生活'] },
      p4: { title: '文章四', tags: ['AI', 'Python'] }
    },
    project: {
      pr1: { title: '抓取项目', tags: ['机械臂'], tech: ['ROS2', 'PyTorch'] }
    },
    course: {
      c1: { title: '机器人与自动化', category: '机器人与自动化' }
    },
    paper: {
      pp1: { title: '双足论文', category: '双足机器人', collections: ['已读'] }
    },
    lib: {
      l1: { title: 'MATLAB 备份', category: 'MATLAB 备份' }
    }
  };
  if (!extra) return base;
  Object.keys(extra).forEach(function (k) {
    if (extra[k] === null) delete base[k];
    else base[k] = extra[k];
  });
  return base;
}

function run(records, opts) {
  return LS.summarize(Object.assign({
    records: records, categories: CATS, content: content(), now: NOW
  }, opts || {}));
}

// ---------------------------------------------------------------- K1 空记录
(function () {
  const s = run([]);
  check('K1.1 空记录：全部计数为 0',
    s.totals.records === 0 && s.totals.viewed === 0 && s.totals.fav === 0 &&
    s.totals.later === 0 && s.totals.reading === 0 && s.totals.done === 0,
    JSON.stringify(s.totals));
  check('K1.2 空记录：类型与最近浏览为空数组',
    Array.isArray(s.types) && s.types.length === 0 && s.recent.length === 0 && s.recentTotal === 0);
  check('K1.3 空记录：完成率为 0 而不是 NaN',
    s.completion.rate === 0 && s.completion.viewed === 0 && s.completion.remaining === 0,
    String(s.completion.rate));
  check('K1.4 空记录：分类仍然列出但计数为 0',
    s.favCategories.length === 2 && s.favCategories.every(function (c) { return c.count === 0; }));
  check('K1.5 空记录：方向计数全 0 且合计 0',
    s.directions.length === 5 && s.directionTotals.assignments === 0 && s.directionTotals.uniqueContent === 0);
  check('K1.6 输出带稳定版本号与生成时间',
    s.version === 1 && s.generatedAt === NOW, s.version + '/' + s.generatedAt);
})();

// ---------------------------------------------------------------- K2 去重
(function () {
  const s = run([
    post('p1', { lastSeenAt: NOW - 1000, updatedAt: 10, title: '旧标题' }),
    post('p1', { lastSeenAt: NOW - 1000, updatedAt: 20, title: '新标题' }),
    rec('project', 'p1', { lastSeenAt: NOW - 500 })
  ]);
  check('K2.1 同一 type:refId 只算一条，重复被记录',
    s.totals.records === 2 && s.totals.rawRecords === 3 && s.totals.duplicates === 1,
    JSON.stringify(s.totals));
  check('K2.2 重复键保留 updatedAt 较新的记录', s.recent[1].title === '新标题' || s.recent[0].title === '新标题',
    s.recent.map(function (r) { return r.title; }).join(','));
  check('K2.3 不同 type 的相同 refId 不去重',
    s.types.length === 2 && s.totals.viewed === 2);
})();

// ---------------------------------------------------------------- K3 已浏览判定
(function () {
  const s = run([
    post('p1', { lastSeenAt: NOW - 1000 }),
    post('p2', { lastSeenAt: 0, fav: 1, favAt: NOW - 2000 }),
    post('p3', { lastSeenAt: 0 })
  ]);
  check('K3.1 已浏览按 lastSeenAt > 0 判断', s.totals.viewed === 1, s.totals.viewed);
  check('K3.2 只有收藏没有浏览 → 计入 silent 而不是已浏览',
    s.totals.silent === 1 && s.types.find(function (t) { return t.type === 'post'; }).viewed === 1,
    JSON.stringify(s.totals));
  check('K3.3 清理过历史的记录不进入最近浏览', s.recent.length === 1 && s.recent[0].refId === 'p1');
})();

// ---------------------------------------------------------------- K4 收藏与待读重叠
(function () {
  const s = run([
    post('p1', { fav: 1, later: 1 }),
    post('p2', { fav: 1 })
  ]);
  check('K4.1 收藏与待读分别计数', s.totals.fav === 2 && s.totals.later === 1);
  check('K4.2 重叠数量单独给出（不能相加当唯一内容数）', s.totals.favLater === 1 && s.totals.records === 2,
    s.totals.fav + '+' + s.totals.later + ' overlap=' + s.totals.favLater);
  check('K4.3 收藏合计与收藏分类合计一致', s.favTotal === s.totals.fav);
})();

// ---------------------------------------------------------------- K5 人工已读 / 未读
(function () {
  const s = run([
    post('p1', { readState: 'done', stateSource: 'manual', doneAt: NOW - 100, lastSeenAt: NOW - 100, progress: 0 }),
    post('p2', { readState: 'none', stateSource: 'manual', progress: 0, lastSeenAt: NOW - 200 }),
    post('p3', { readState: 'done', lastSeenAt: NOW - 300, progress: 0.98 })
  ]);
  check('K5.1 readState=done 计为已完成（人工标记不伪造 progress）',
    s.totals.done === 2 && s.completion.doneManual === 1 && s.completion.doneAuto === 1,
    JSON.stringify(s.completion));
  check('K5.2 标记未读不计为完成也不计为阅读中',
    s.totals.reading === 0 && s.completion.done === 2);
  check('K5.3 完成率 = 已完成文章 / 已浏览文章',
    s.completion.viewed === 3 && s.completion.done === 2 && s.completion.rate === 0.667,
    s.completion.done + '/' + s.completion.viewed + '=' + s.completion.rate);
})();

// ---------------------------------------------------------------- K6 进度与完成率边界
(function () {
  const s = run([
    post('p1', { readState: 'reading', progress: 0.99, lastSeenAt: NOW - 100 }),
    post('p2', { readState: 'done', progress: 1, lastSeenAt: NOW - 200 }),
    post('p3', { readState: 'none', progress: 0, lastSeenAt: NOW - 300 }),
    post('p4', { readState: 'reading', progress: 0.5, lastSeenAt: 0 })
  ]);
  check('K6.1 progress=0.99 但状态是阅读中 → 不算完成',
    s.completion.done === 1, String(s.completion.done));
  check('K6.2 未浏览但有进度的文章不进分母，只做口径提示',
    s.completion.viewed === 3 && s.completion.progressOnly === 1, JSON.stringify(s.completion));
  check('K6.3 完成率保留三位小数', s.completion.rate === 0.333, String(s.completion.rate));
  check('K6.4 进度被限制在 0–1 之间', s.recent.every(function (r) { return r.progress >= 0 && r.progress <= 1; }));
})();

// ---------------------------------------------------------------- K7 项目无可靠进度
(function () {
  const s = run([
    project('pr1', { readState: 'done', lastSeenAt: NOW - 100 }),
    post('p1', { lastSeenAt: NOW - 200 })
  ]);
  check('K7.1 项目已完成不进入文章完成率', s.completion.done === 0 && s.completion.rate === 0,
    JSON.stringify(s.completion));
  check('K7.2 无进度类型被显式列为排除项',
    s.completion.excludedTypes.length === 1 && s.completion.excludedTypes[0].type === 'project',
    JSON.stringify(s.completion.excludedTypes));
  check('K7.3 非文章内容的已读数单独给出', s.completion.markedDoneOther === 1);
})();

// ---------------------------------------------------------------- K8 已删除内容
(function () {
  const s = run([post('gone', { lastSeenAt: NOW - 100, fav: 1, title: '已删除的合成文章' })]);
  check('K8.1 元数据已加载但找不到 → 记为失效内容', s.quality.missing === 1 && s.quality.unknownMeta === 0,
    JSON.stringify(s.quality));
  check('K8.2 失效记录仍可用记录内标题展示', s.recent[0].title === '已删除的合成文章' && s.recent[0].metaState === 'missing');
  check('K8.3 失效内容不会被强行归入某个方向', s.directionTotals.unattributed === 1);
})();

// ---------------------------------------------------------------- K9 未知元数据
(function () {
  const s = run([rec('note', 'n1', { lastSeenAt: NOW - 100, title: '一条笔记' })]);
  check('K9.1 元数据未加载 → 记 unknown 而不是 missing',
    s.quality.unknownMeta === 1 && s.quality.missing === 0, JSON.stringify(s.quality));
  check('K9.2 元数据未知时归入未分类', s.directionTotals.unattributed === 1);
  check('K9.3 类型分布仍然可用', s.types.length === 1 && s.types[0].type === 'note' && s.types[0].count === 1);
})();

// ---------------------------------------------------------------- K10 多方向
(function () {
  const s = run([post('p4', { lastSeenAt: NOW - 100 })]);
  check('K10.1 一条内容可以命中多个方向',
    s.directionTotals.assignments === 2 && s.directionTotals.uniqueContent === 1,
    JSON.stringify(s.directionTotals));
  check('K10.2 多方向计数被单独统计', s.directionTotals.multiDirection === 1);
  check('K10.3 方向计数之和允许大于唯一内容数',
    s.directions.reduce(function (a, d) { return a + d.count; }, 0) === 2);
})();

// ---------------------------------------------------------------- K11 分类新建 / 删除 / 重命名
(function () {
  const before = run([post('p1', { fav: 1, favCat: 'cat-a' })]);
  check('K11.1 收藏分类按 id 归集',
    before.favCategories.find(function (c) { return c.id === 'cat-a'; }).count === 1);

  const renamed = run([post('p1', { fav: 1, favCat: 'cat-a' })], {
    categories: [{ id: 'default', name: '默认分类', system: true }, { id: 'cat-a', name: '改名后的分类', system: false }]
  });
  check('K11.2 分类重命名后同一收藏跟随新名称',
    renamed.favCategories.find(function (c) { return c.id === 'cat-a'; }).name === '改名后的分类' &&
    renamed.favCategories.find(function (c) { return c.id === 'cat-a'; }).count === 1);

  const removed = run([post('p1', { fav: 1, favCat: 'cat-gone' })]);
  check('K11.3 分类被删除后归入未知分类',
    removed.unknownFavCategory === 1 &&
    removed.favCategories.some(function (c) { return c.unknown && c.count === 1; }),
    JSON.stringify(removed.favCategories));

  const added = run([post('p1', { fav: 1 }), post('p2', { fav: 1, favCat: 'cat-new' })], {
    categories: CATS.concat([{ id: 'cat-new', name: '新建分类', system: false }])
  });
  check('K11.4 新建分类立即出现在分布里（含 0 的也列出）',
    added.favCategories.length === 3 &&
    added.favCategories.find(function (c) { return c.id === 'cat-new'; }).count === 1);
  check('K11.5 分类按计数降序、同分保持定义顺序',
    added.favCategories[0].count >= added.favCategories[1].count);
})();

// ---------------------------------------------------------------- K12 最近浏览与窗口
(function () {
  const records = [
    post('p1', { lastSeenAt: NOW - 10 * DAY }),
    post('p2', { lastSeenAt: NOW - 2 * DAY }),
    post('p3', { lastSeenAt: NOW - 40 * DAY }),
    post('p4', { lastSeenAt: NOW - 1 * DAY })
  ];
  const s = run(records, { recentLimit: 2 });
  check('K12.1 最近浏览按时间倒序并遵守上限',
    s.recent.length === 2 && s.recent[0].refId === 'p4' && s.recent[1].refId === 'p2' && s.recentTotal === 4,
    s.recent.map(function (r) { return r.refId; }).join(','));
  check('K12.2 最近方向只统计窗口内的浏览',
    s.recentDirections.windowDays === 30 && s.recentDirections.uniqueContent === 3,
    JSON.stringify({ unique: s.recentDirections.uniqueContent, days: s.recentDirections.windowDays }));
  check('K12.3 窗口起点随 now 计算', s.recentDirections.since === NOW - 30 * DAY);
  const s2 = run(records, { recentWindowDays: 60 });
  check('K12.4 窗口可配置', s2.recentDirections.uniqueContent === 4 && s2.recentDirections.windowDays === 60);
  const s3 = run([post('p3', { lastSeenAt: NOW - 40 * DAY })]);
  check('K12.5 窗口外内容不产生最近方向',
    s3.recentDirections.uniqueContent === 0 && s3.recentDirections.assignments === 0);
})();

// ---------------------------------------------------------------- K13 规模化
(function () {
  const records = [];
  for (let i = 0; i < 2000; i++) {
    records.push(post('bulk-' + i, {
      lastSeenAt: NOW - i * 1000,
      fav: i % 3 === 0 ? 1 : 0,
      later: i % 5 === 0 ? 1 : 0,
      readState: i % 7 === 0 ? 'done' : (i % 11 === 0 ? 'reading' : 'none'),
      progress: i % 7 === 0 ? 0.5 : 0
    }));
  }
  const t0 = Date.now();
  const s = run(records);
  const ms = Date.now() - t0;
  check('K13.1 2000 条记录全部计入', s.totals.records === 2000, String(s.totals.records));
  check('K13.2 2000 条记录聚合计时 < 500ms', ms < 500, ms + 'ms');
  check('K13.3 2000 条记录的类型分布与收藏合计自洽',
    s.types[0].count === 2000 && s.favTotal === s.totals.fav, s.types[0].count + '/' + s.favTotal);

  const small = records.slice(0, 500);
  const s500 = run(small);
  check('K13.4 500 条记录结果自洽',
    s500.totals.records === 500 && s500.completion.viewed === 500);
})();

// ---------------------------------------------------------------- K14 输入不可变
(function () {
  const records = [
    post('p1', { lastSeenAt: NOW - 100, fav: 1, favCat: 'cat-a', progress: 0.4, readState: 'reading' }),
    rec('note', 'n1', { lastSeenAt: NOW - 200 })
  ];
  const categories = [{ id: 'default', name: '默认分类', system: true }];
  const contentMap = content();
  const snap = JSON.stringify({ records: records, categories: categories, content: contentMap });
  LS.summarize({ records: records, categories: categories, content: contentMap, now: NOW });
  check('K14.1 聚合过程不修改输入数据', JSON.stringify({ records: records, categories: categories, content: contentMap }) === snap);
  check('K14.2 返回的是新对象（不与输入共享引用）',
    (function () {
      const s = LS.summarize({ records: records, categories: categories, content: contentMap, now: NOW });
      return s.recent !== records && s.types !== records;
    })());
})();

// ---------------------------------------------------------------- K15 方向规则
(function () {
  check('K15.1 AI 不会命中 Training（ASCII 词边界）',
    LS.hasKeyword('Training pipeline', 'AI') === false && LS.hasKeyword('AI', 'AI') === true);
  check('K15.2 分类名里的 Python 命中 software',
    LS.classify(['Python 代码']).indexOf('software') !== -1);
  check('K15.3 C++ 命中 software', LS.classify(['C++']).indexOf('software') !== -1);
  check('K15.4 学习资料不会被当成机器学习', LS.classify(['学习资料']).indexOf('ai') === -1);
  check('K15.5 机器人与自动化命中 robotics', LS.classify(['机器人与自动化']).indexOf('robotics') !== -1);
  check('K15.6 通用标签不强行归类', LS.classify(['技术笔记', '随笔', '生活']).length === 0);
  check('K15.7 规则只看元数据，不接受标题字段', LS.classify([]).length === 0);
  check('K15.8 空值与非法值安全', LS.classify(null).length === 0 && LS.hasKeyword(null, 'AI') === false);
})();

// ---------------------------------------------------------------- K16 不支持的统计项
(function () {
  const s = run([]);
  const keys = s.unsupported.map(function (u) { return u.key; });
  check('K16.1 明确声明不提供访问次数/时长/连续天数',
    keys.indexOf('visits') !== -1 && keys.indexOf('timeSpent') !== -1 &&
    keys.indexOf('streak') !== -1 && keys.indexOf('dailyMinutes') !== -1,
    keys.join(','));
  check('K16.2 每项都带原因', s.unsupported.every(function (u) { return !!u.reason; }));
  check('K16.3 输出里没有任何"次数/时长"类字段',
    !('visits' in s.totals) && !('timeSpent' in s.totals) && !('streak' in s.totals));
})();

// ---------------------------------------------------------------- K17 健壮性
(function () {
  check('K17.1 无参数调用不抛错', (function () {
    try { const s = LS.summarize(); return s.totals.records === 0; } catch (e) { return false; }
  })());
  check('K17.2 非法记录（缺 type/refId）被忽略', (function () {
    const s = LS.summarize({ records: [{ type: 'post' }, null, 3, { refId: 'x' }], categories: [], content: null, now: NOW });
    return s.totals.records === 0;
  })());
  check('K17.3 build 与 summarize 等价', LS.build === LS.summarize);
  check('K17.4 暴露的方向定义与规则可读',
    LS.DIRECTIONS.length === 5 && LS.DIRECTIONS[4].key === 'unknown' && !!LS.RULES.robotics && !!LS.SERIES_RULES.industrial);
})();

// ---------------------------------------------------------------- K18 工业方向回归与正反例（R6 / R8 / R9 & 全量文章）
(function () {
  const fs = require('fs');
  const vm = require('vm');

  function dirsOf(meta) {
    const s = LS.summarize({
      records: [post('t1', { lastSeenAt: NOW - 1000 })],
      categories: CATS,
      content: { post: { t1: meta } },
      now: NOW
    });
    return s.directions.filter(function (d) { return d.count > 0; }).map(function (d) { return d.key; });
  }

  // 正例：R6 / R8 / R9 典型工业标签命中 industrial
  check('K18.1 工业标签（PHM/预测性维护/生产调度/SPC/机器视觉/过程优化/生产物流）命中 industrial',
    LS.classify(['预测性维护', '故障诊断']).indexOf('industrial') !== -1 &&
    LS.classify(['设备健康评估']).indexOf('industrial') !== -1 &&
    LS.classify(['生产调度', '作业车间']).indexOf('industrial') !== -1 &&
    LS.classify(['缺陷检测', 'SPC']).indexOf('industrial') !== -1 &&
    LS.classify(['机器视觉', '相机标定']).indexOf('industrial') !== -1 &&
    LS.classify(['过程优化']).indexOf('industrial') !== -1 &&
    LS.classify(['生产物流']).indexOf('industrial') !== -1);

  // 正例：series 结构化字段兜底（R9 仅含通用算法标签的文章）
  const r9SeriesOnly = dirsOf({
    title: '滚动时域优化与动态重调度',
    tags: ['动态调度', '滚动时域', '重调度', '计划稳定性', '约束优化'],
    series: '工业智能调度与生产系统优化系列'
  });
  check('K18.2 工业系列元数据可将通用算法标签文章归入 industrial',
    r9SeriesOnly.length === 1 && r9SeriesOnly[0] === 'industrial',
    JSON.stringify(r9SeriesOnly));

  // 反例：R6 系列名含“工业机器人”，但非机器人文章不得误归入 robotics
  const r6NonRobot = dirsOf({
    title: '生产调度、资源分配与组合优化',
    tags: ['生产调度', '组合优化', '派工规则', '作业车间'],
    series: '工业机器人与智能制造系列'
  });
  check('K18.3 R6 非机器人文章不因系列名含“机器人”而误归入 robotics',
    r6NonRobot.indexOf('industrial') !== -1 && r6NonRobot.indexOf('robotics') === -1,
    JSON.stringify(r6NonRobot));

  // 多方向正例：跨方向文章同时保留原方向与 industrial
  const agvLogistics = dirsOf({
    title: 'AGV/RGV 多车协同调度',
    tags: ['AGV', 'RGV', '多车协同', '生产物流', '调度'],
    series: '工业智能调度与生产系统优化系列'
  });
  const rlScheduling = dirsOf({
    title: '强化学习与混合智能调度',
    tags: ['强化学习', '智能调度', '图神经网络', 'DRL'],
    series: '工业智能调度与生产系统优化系列'
  });
  check('K18.4 多方向工业文章同时保留 robotics/ai 与 industrial',
    agvLogistics.indexOf('robotics') !== -1 && agvLogistics.indexOf('industrial') !== -1 &&
    rlScheduling.indexOf('ai') !== -1 && rlScheduling.indexOf('industrial') !== -1,
    JSON.stringify({ agvLogistics: agvLogistics, rlScheduling: rlScheduling }));

  // 反例：非工业文章（机器人/软件实时调度/三维视觉/故障恢复/纯优化）不误归入 industrial
  const robotSoftware = dirsOf({
    title: '机器人实时软件部署',
    tags: ['机器人', '实时系统', '调度', '部署', '故障恢复'],
    series: '机器人软件工程与仿真系列'
  });
  const robotVision = dirsOf({
    title: '六自由度物体位姿估计',
    tags: ['机器人', '三维视觉', '深度学习', '技术笔记'],
    series: '机器人视觉与操作系列'
  });
  const robotControl = dirsOf({
    title: 'LQR、iLQR、DDP 与模型预测控制',
    tags: ['机器人', '运动控制', '优化', '数学', 'MPC', '模型预测控制'],
    series: '机器人运动规划与控制系列'
  });
  check('K18.5 非工业机器人/视觉/控制/调度文章不误归入 industrial',
    robotSoftware.indexOf('industrial') === -1 &&
    robotVision.indexOf('industrial') === -1 &&
    robotControl.indexOf('industrial') === -1,
    JSON.stringify({ robotSoftware: robotSoftware, robotVision: robotVision, robotControl: robotControl }));

  // 反例：生活随笔与通用标签保留为 unknown，不强行归类
  const lifePost = dirsOf({
    title: '深圳周末好去处',
    tags: ['生活', '深圳', '随笔'],
    series: ''
  });
  check('K18.6 非技术随笔文章仍保留为 unknown',
    lifePost.length === 1 && lifePost[0] === 'unknown',
    JSON.stringify(lifePost));

  // 全量真实 js/data.js 动态校验
  const dataPath = path.resolve(__dirname, '..', 'js', 'data.js');
  const dataSrc = fs.readFileSync(dataPath, 'utf8');
  const sandbox = {};
  vm.runInNewContext(dataSrc + '\nthis.__POSTS = POSTS;', sandbox);
  const allPosts = sandbox.__POSTS || [];
  const industrialSeries = [
    '工业机器人与智能制造系列',
    '工业闭环控制与过程优化系列',
    '设备健康评估与预测性维护系列',
    '工业智能调度与生产系统优化系列'
  ];
  const missedIndustrial = [];
  const unexpectedUnknown = [];
  const nonIndustrialLeak = [];
  allPosts.forEach(function (p) {
    const dirs = dirsOf({ title: p.title, tags: p.tags, series: p.series || '' });
    if (industrialSeries.indexOf(p.series) !== -1 && dirs.indexOf('industrial') === -1) {
      missedIndustrial.push(p.id);
    }
    if (dirs.length === 1 && dirs[0] === 'unknown' && p.id !== 'shenzhen-weekend') {
      unexpectedUnknown.push(p.id);
    }
    if (p.series && (p.series.indexOf('机器人软件') !== -1 || p.series.indexOf('机器人运动规划') !== -1 ||
      p.series.indexOf('SLAM') !== -1 || p.series.indexOf('强化学习') !== -1) &&
      dirs.indexOf('industrial') !== -1) {
      nonIndustrialLeak.push(p.id);
    }
  });
  check('K18.7 真实 js/data.js 全量动态回归：工业四系列零漏分类、无非工业误判、仅随笔为 unknown',
    allPosts.length > 0 && missedIndustrial.length === 0 &&
    unexpectedUnknown.length === 0 && nonIndustrialLeak.length === 0,
    'total=' + allPosts.length + ' missed=' + missedIndustrial.length +
    ' unknown=' + unexpectedUnknown.length + ' leak=' + nonIndustrialLeak.length);
})();

// ---------------------------------------------------------------- K19 统一分类接口与多方向/缺失字段边界（G2）
(function () {
  function sortKeys(arr) { return arr.slice().sort().join(','); }

  // 独立预期：机器人+工业自动化、AI+工业应用
  const robotInd = LS.classifyItem({ tags: ['机械臂', 'PLC'], series: '' });
  const aiInd = LS.classifyItem({ tags: ['深度学习', '预测性维护'], series: '' });
  check('K19.1 多方向文章独立预期：机器人+工业、AI+工业同时命中对应方向',
    sortKeys(robotInd) === 'industrial,robotics' && sortKeys(aiInd) === 'ai,industrial',
    JSON.stringify({ robotInd: robotInd, aiInd: aiInd }));

  // 新增文章自动分类：MoveIt 2 / Isaac Sim / 运动规划 / Nav2（不含“机器人”标签）
  const newMoveit = LS.classifyItem({ tags: ['MoveIt 2', '运动规划'] });
  const newIsaac = LS.classifyItem({ tags: ['Isaac Sim', 'Nav2'] });
  check('K19.2 新增机器人文章（MoveIt 2/Isaac Sim/运动规划/Nav2）无“机器人”标签也可自动归入 robotics',
    sortKeys(newMoveit) === 'robotics' && sortKeys(newIsaac) === 'robotics',
    JSON.stringify({ newMoveit: newMoveit, newIsaac: newIsaac }));

  // 缺少 tags 或 series 的文章
  const noTagsWithSeries = LS.classifyItem({ title: '工业排程', series: '工业智能调度与生产系统优化系列' });
  const noTagsNoSeries = LS.classifyItem({ title: '机器人导论', tags: null, series: undefined });
  const blankTags = LS.classifyItem({ tags: ['  ', '', null, 123], series: '   ' });
  check('K19.3 缺失 tags/series 或非法值安全：有工业系列仍归 industrial，其余归空（unknown）',
    sortKeys(noTagsWithSeries) === 'industrial' &&
    noTagsNoSeries.length === 0 && blankTags.length === 0,
    JSON.stringify({ noTagsWithSeries: noTagsWithSeries, noTagsNoSeries: noTagsNoSeries, blankTags: blankTags }));

  // 非技术类文章
  const nonTech = LS.classifyItem({ title: '周末徒步与读书随笔', tags: ['旅行', '读书', '随笔'], series: '' });
  check('K19.4 非技术类文章不误归入任何技术方向', nonTech.length === 0, JSON.stringify(nonTech));

  // 学习资料（material）与 summarize 一致性
  const matMeta = { title: 'UR5 CAD 模型', category: '机械臂CAD模型', kind: 'STEP' };
  const matDirs = LS.classifyItem(matMeta);
  const sMat = LS.summarize({
    records: [rec('material', 'lm-000001', { lastSeenAt: NOW - 1000 })],
    categories: CATS,
    content: { material: { 'lm-000001': matMeta } },
    now: NOW
  });
  const sumMatDirs = sMat.directions.filter(function (d) { return d.count > 0; }).map(function (d) { return d.key; });
  check('K19.5 classifyItem 与 summarize 对 material 归类一致且不标 missing',
    sortKeys(matDirs) === 'robotics' && sortKeys(sumMatDirs) === 'robotics' && sMat.quality.missing === 0,
    JSON.stringify({ matDirs: matDirs, sumMatDirs: sumMatDirs, missing: sMat.quality.missing }));
})();

// ---------------------------------------------------------------- K20 数据边界与异常本地存储防御（G2）
(function () {
  // 重复记录乱序 + 空白键 + 非法 updatedAt
  const sDup = run([
    post('p1', { lastSeenAt: NOW - 500, updatedAt: 200, readState: 'done', title: '较新记录' }),
    post('p1', { lastSeenAt: NOW - 500, updatedAt: 100, readState: 'reading', title: '较旧记录' }),
    post('p1', { lastSeenAt: NOW - 500, updatedAt: 'invalid', readState: 'none', title: '损坏时间' }),
    rec('   ', 'p2', { lastSeenAt: NOW - 500 }),
    rec('post', '   ', { lastSeenAt: NOW - 500 })
  ]);
  check('K20.1 乱序重复记录保留 updatedAt 较新者，空白 type/refId 被忽略',
    sDup.totals.records === 1 && sDup.totals.duplicates === 2 &&
    sDup.totals.done === 1 && sDup.recent[0].title === '较新记录',
    JSON.stringify({ totals: sDup.totals, title: sDup.recent[0] && sDup.recent[0].title }));

  // 空白/非字符串 favCat 回退 default
  const sCat = run([
    post('p1', { fav: 1, favCat: '   ' }),
    post('p2', { fav: 1, favCat: 42 })
  ]);
  const defCat = sCat.favCategories.find(function (c) { return c.id === 'default'; });
  check('K20.2 空白或非字符串 favCat 回退默认分类，不计入 unknownFavCategory',
    sCat.unknownFavCategory === 0 && defCat && defCat.count === 2,
    JSON.stringify({ unknown: sCat.unknownFavCategory, defCount: defCat && defCat.count }));

  // 损坏 readState / 越界 progress / 负时间戳 / 过期窗口
  const sDirty = run([
    post('p1', { readState: 'corrupted', progress: 99, lastSeenAt: NOW - 1000 }),
    post('p2', { readState: 'reading', progress: -0.4, lastSeenAt: -500 }),
    post('p3', { readState: 'done', progress: Number.NaN, lastSeenAt: NOW - 45 * DAY })
  ]);
  check('K20.3 异常 readState/progress/时间戳安全归一化，过期记录不进 30 天窗口',
    sDirty.totals.records === 3 && sDirty.totals.viewed === 2 &&
    sDirty.totals.reading === 1 && sDirty.totals.done === 1 &&
    sDirty.recentDirections.uniqueContent === 1 &&
    sDirty.recent.every(function (r) { return r.progress >= 0 && r.progress <= 1; }),
    JSON.stringify({ totals: sDirty.totals, recentUnique: sDirty.recentDirections.uniqueContent }));
})();

// ---------------------------------------------------------------- K21 跨模块一致性：LearningStats 与 LearningProgress（G2）
(function () {
  const LP = require(path.resolve(__dirname, '..', 'js', 'learning-progress.js'));

  const dupRows = [
    post('a1', { readState: 'done', progress: 1, updatedAt: 500, lastSeenAt: NOW - 1000 }),
    post('a1', { readState: 'reading', progress: 0.2, updatedAt: 100, lastSeenAt: NOW - 2000 }),
    post('a2', { readState: 'reading', progress: 0.45, updatedAt: 300, lastSeenAt: NOW - 1500 }),
    post('a3', { readState: 'none', progress: 0, updatedAt: 200, lastSeenAt: 0 })
  ];
  const route = {
    slug: 'test-route', code: 'L1', title: '测试路线',
    uniqueIds: ['a1', 'a2', 'a3'],
    intro: [],
    stages: [{
      index: 1, title: '阶段一',
      articles: [
        { id: 'a1', title: '文章1' },
        { id: 'a2', title: '文章2' },
        { id: 'a3', title: '文章3' }
      ]
    }],
    cases: []
  };

  const stat = LS.summarize({ records: dupRows, categories: CATS, content: null, now: NOW });
  const prog = LP.evaluateRoute(route, { rows: dupRows, complete: true, source: 'database', warning: '' });
  check('K21.1 重复记录去重口径一致：LearningStats 与 LearningProgress 均按 updatedAt 保留 done',
    stat.totals.done === 1 && stat.totals.reading === 1 &&
    prog.done === 1 && prog.reading === 1 && prog.next && prog.next.id === 'a2' && prog.next.resumable === true,
    JSON.stringify({ statDone: stat.totals.done, progDone: prog.done, next: prog.next && prog.next.id }));

  const emptyProg = LP.evaluateRoute(route, { rows: [], complete: true, source: 'database', warning: '' });
  const incompleteProg = LP.evaluateRoute(route, { rows: dupRows, complete: false, source: 'cache', warning: '缓存回退' });
  check('K21.2 空记录与不完整快照边界：空记录为 not_started，不完整快照不确认进度',
    emptyProg.state === 'not_started' && emptyProg.done === 0 && emptyProg.next && emptyProg.next.id === 'a1' &&
    incompleteProg.confirmed === false && incompleteProg.state === 'incomplete' && incompleteProg.next === null,
    JSON.stringify({ emptyState: emptyProg.state, incompleteState: incompleteProg.state }));

  check('K21.3 续读区间 [0.05, 0.95) 边界严格一致',
    LP.isResumable({ readState: 'reading', progress: 0.04 }) === false &&
    LP.isResumable({ readState: 'reading', progress: 0.05 }) === true &&
    LP.isResumable({ readState: 'reading', progress: 0.94 }) === true &&
    LP.isResumable({ readState: 'reading', progress: 0.95 }) === false &&
    LP.isResumable({ readState: 'done', progress: 0.5 }) === false);
})();

console.log('\n合计 ' + (pass + fail) + ' 项，PASS ' + pass + '，FAIL ' + fail);
if (failures.length) console.log('失败项：' + failures.join(' / '));
process.exit(fail ? 1 : 0);
