'use strict';
/**
 * M4B-2：确定性合成内容 fixture（固定种子、A/B/C 三规模、内存隔离）。
 *
 * 设计约束：
 *   - 仅用于运行时压力测试与 runtime-scalability 专项；生成结果只通过测试服务器的
 *     内存文件表（state.files）提供，绝不写入正式 data/、js/、posts/、notes/、sitemap、RSS 等产物。
 *   - 固定种子 PRNG（mulberry32），相同 scale 每次生成逐字节一致。
 *   - 内容覆盖：中英文混合标题与术语、多分类/多标签/多系列、相似标题与重复关键词、
 *     显式引用/反向链接/标签关联、孤立节点与高连接度节点、不同长度正文、
 *     多阶段学习路线（复用正式系列名）、用户收藏/阅读历史/学习进度种子。
 *
 * 用法：
 *   const { generate, SCALES, SEED } = require('../fixtures/synthetic-content');
 *   const fx = generate('B');  // { files: { '/js/data.js': '...', ... }, ids, seedKnowledge, stats }
 *   state.files = fx.files;    // 传给 tests/browser/helpers/server.js 的 state
 */
const SEED = 0x4d344232; // "M4B2"

const SCALES = {
  A: { key: 'A', posts: 90, papers: 212, materials: 74, courses: 45, notes: 14, libs: 6, projects: 6, nodes: 447 },
  B: { key: 'B', posts: 300, papers: 1000, materials: 129, courses: 45, notes: 14, libs: 6, projects: 6, nodes: 1500 },
  C: { key: 'C', posts: 500, papers: 2000, materials: 429, courses: 45, notes: 14, libs: 6, projects: 6, nodes: 3000 }
};

const SERIES = [
  '机器人与具身智能系列',
  '机器人视觉与操作系列',
  '机器人学习与策略训练系列',
  '机器人运动规划与控制系列',
  '机器人软件工程与仿真系列',
  '工业机器人与智能制造系列',
  'SLAM 技术系列',
  '强化学习系列'
];

const TAG_POOL = [
  'SLAM', 'VLA', '机械臂', '智能制造', '机器人', '深度学习', '机器学习', '强化学习',
  '运动控制', '技术笔记', 'ROS 2', 'MPC', '卡尔曼滤波', '路径规划', '手眼标定', 'PID',
  'OEE', 'SPC', 'AGV', '调度', '仿真', '视觉', '抓取', '标定', '控制', '优化',
  'Synth-Alpha', 'Synth-Beta', '合成标签-甲', '合成标签-乙', '重复关键词'
];

const TOPIC_POOL = [
  '视觉 SLAM', 'VLA 策略', '机械臂抓取', '工业视觉检测', 'MPC 轨迹跟踪', '卡尔曼融合',
  'AGV 调度', 'OEE 优化', 'SPC 控制图', '手眼标定', '运动规划', 'ROS 2 部署',
  '强化学习训练', '具身智能', '数字孪生', '预测性维护', 'PID 整定', '点云配准'
];

const EN_POOL = ['SLAM', 'VLA', 'MPC', 'ROS 2', 'AGV', 'OEE', 'SPC', 'PID', 'Kalman', 'GraspNet', 'Diffusion Policy', 'MoveIt 2'];

const COURSE_CATEGORIES = ['机器人与自动化', '人工智能', '控制工程', '工业工程', '计算机科学', '数学基础'];
const PAPER_CATEGORIES = ['具身智能', '机器人学习', '控制与优化', '工业制造', '视觉感知', '运动规划'];
const MATERIAL_CATEGORIES = ['ANSYS仿真', 'CAD模型', '课件资料', '实验数据', '代码示例'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed) {
  const rnd = mulberry32(seed);
  return {
    next: rnd,
    int: (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1)),
    pick: arr => arr[Math.floor(rnd() * arr.length)],
    chance: p => rnd() < p,
    sample: (arr, n) => {
      const copy = arr.slice();
      const out = [];
      const k = Math.min(n, copy.length);
      for (let i = 0; i < k; i++) {
        const idx = Math.floor(rnd() * copy.length);
        out.push(copy.splice(idx, 1)[0]);
      }
      return out;
    }
  };
}

function pad(n, w) { return String(n).padStart(w, '0'); }

function dateOf(i) {
  // 2020-01-01 起，每篇错开 3 天，保证稳定日期顺序
  const base = Date.UTC(2020, 0, 1) + i * 3 * 86400000;
  const d = new Date(base);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1, 2) + '-' + pad(d.getUTCDate(), 2);
}

function fnv1a32(text) {
  let h = 0x811C9DC5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8);
}

function jsString(v) { return JSON.stringify(v); }

function makePosts(scale, rng) {
  const posts = [];
  const bodies = {};
  for (let i = 0; i < scale.posts; i++) {
    const id = 'syn-post-' + pad(i, 4);
    const topic = TOPIC_POOL[(i + rng.int(0, TOPIC_POOL.length - 1)) % TOPIC_POOL.length];
    const en = EN_POOL[(i * 3 + rng.int(0, EN_POOL.length - 1)) % EN_POOL.length];
    // 相似标题 + 重复关键词：同一前缀循环出现，只改后缀序号
    const variant = i % 5;
    const titlePrefix = '合成压力测试：' + topic + ' 与 ' + en;
    const title = variant === 0 ? titlePrefix + ' 全景解析'
      : variant === 1 ? titlePrefix + ' 实战笔记（上）'
      : variant === 2 ? titlePrefix + ' 实战笔记（下）'
      : variant === 3 ? titlePrefix + ' 案例复盘'
      : titlePrefix + ' 进阶指南';
    const tags = rng.sample(TAG_POOL, rng.int(3, 6));
    if (tags.indexOf('重复关键词') === -1 && i % 3 === 0) tags.push('重复关键词');
    const series = SERIES[i % SERIES.length];
    const seriesOrder = Math.floor(i / SERIES.length) + 1;
    const date = dateOf(scale.posts - i);
    let len;
    if (i === 0) len = 60000;                 // 超长文章（长文渲染/目录/阅读进度）
    else if (i % 11 === 0) len = 14000;       // 长文
    else if (i % 7 === 0) len = 350;          // 短文
    else len = 1400 + (i % 9) * 320;          // 中等长度
    const excerpt = '合成摘要 #' + i + '：围绕 ' + topic + '（' + en + '）的工程实践与可复现实验，包含重复关键词与跨类型引用。';
    posts.push({
      id, title, date, tags, excerpt, series, seriesOrder,
      readingMinutes: Math.max(1, Math.round(len / 450))
    });
    bodies[id] = makeBody(id, i, len, topic, en, tags, series, scale, rng);
  }
  return { posts, bodies };
}

function makeBody(id, index, len, topic, en, tags, series, scale, rng) {
  const parts = [];
  parts.push('# ' + topic + ' 与 ' + en + '：合成长文 #' + index);
  parts.push('');
  parts.push('> 固定种子合成内容，仅用于 M4B-2 运行时压力测试，不进入正式产物。关键词：' + tags.join('、') + '；系列：' + series + '。');
  parts.push('');
  let section = 0;
  const nextPost = 'syn-post-' + pad((index + 1) % scale.posts, 4);
  const nextPost2 = 'syn-post-' + pad((index + 7) % scale.posts, 4);
  while (parts.join('\n').length < len) {
    section++;
    const t = TOPIC_POOL[(index + section) % TOPIC_POOL.length];
    const e = EN_POOL[(index + section * 2) % EN_POOL.length];
    parts.push('## ' + section + '. ' + t + ' 的 ' + e + ' 分析');
    parts.push('');
    parts.push('本节讨论 **' + t + '** 与 `' + e + '` 在工业现场与机器人系统中的表现，' +
      '包含重复关键词：' + tags.slice(0, 3).join('、') + '。' + '合成正文用于验证搜索归一化、候选生成与长文渲染性能。'.repeat(2 + (section % 3)));
    if (section % 4 === 1) {
      parts.push('');
      parts.push('- 关键指标：响应时间、成功率与稳定性');
      parts.push('- 对照实验：基线与优化方案（重复关键词 ' + en + '）');
      parts.push('- 工程取舍：复杂度、可维护性与离线可用性');
    }
    if (section % 5 === 2) {
      parts.push('');
      parts.push('```js');
      parts.push('function synth' + section + '(x) {');
      parts.push('  return x * ' + (section + 2) + ' + ' + (index % 97) + ';');
      parts.push('}');
      parts.push('```');
    }
    if (section % 6 === 3) {
      parts.push('');
      parts.push('### ' + section + '.1 子小节：' + t);
      parts.push('');
      parts.push('参考延伸阅读：[下一篇](#/post/' + nextPost + ') 与 [专题](#/post/' + nextPost2 + ')。');
    }
    if (section % 9 === 4) {
      parts.push('');
      parts.push('| 指标 | 基线 | 优化后 |');
      parts.push('| --- | --- | --- |');
      parts.push('| ' + e + ' 耗时 | ' + (100 + section) + 'ms | ' + (60 + section) + 'ms |');
    }
    parts.push('');
  }
  return parts.join('\n');
}

function makePapers(scale, rng) {
  const papers = [];
  for (let i = 0; i < scale.papers; i++) {
    const id = 'syn-paper-' + pad(i, 4);
    const topic = TOPIC_POOL[(i * 5 + 1) % TOPIC_POOL.length];
    const en = EN_POOL[(i * 2 + 1) % EN_POOL.length];
    const category = PAPER_CATEGORIES[i % PAPER_CATEGORIES.length];
    const title = (i % 4 === 0 ? 'Towards ' : i % 4 === 1 ? 'Benchmarking ' : i % 4 === 2 ? 'A Survey of ' : 'Real-Time ')
      + en + ' for ' + topic + ' #' + i;
    papers.push({
      id,
      title,
      authors: 'Synth Author ' + (i % 37) + ', ' + (i % 11 === 0 ? 'Zhang Wei, ' : '') + 'et al.',
      type: i % 3 === 0 ? 'conferencePaper' : 'journalArticle',
      date: dateOf(i % 400),
      venue: i % 2 ? 'Synthetic Robotics Conf.' : '',
      abstract: 'Synthetic abstract for ' + topic + ' (' + en + '). 关键词：' + TAG_POOL[(i * 3) % TAG_POOL.length] +
        '、' + TAG_POOL[(i * 5 + 2) % TAG_POOL.length] + '。We study ' + en + ' with ' + topic + ' under deterministic synthetic load.',
      url: '',
      category,
      collections: [category]
    });
  }
  const materials = [];
  for (let i = 0; i < scale.materials; i++) {
    materials.push({
      id: 'syn-lm-' + pad(i, 4),
      name: '合成资料-' + pad(i, 4) + '.stp',
      type: i % 2 ? 'CAD模型' : '仿真文件',
      size: 1024 * (i + 1),
      sizeFormatted: ((i + 1) * 0.1).toFixed(1) + ' KB',
      category: MATERIAL_CATEGORIES[i % MATERIAL_CATEGORIES.length],
      subcategory: '第' + (1 + (i % 8)) + '课'
    });
  }
  return { papers, materials };
}

function makeCourses(scale, rng) {
  const courses = [];
  const notes = {};
  for (let i = 0; i < scale.courses; i++) {
    const id = '合成课程|' + 'SynthCourse-' + pad(i, 3) + '-(S' + pad(i, 3) + ')';
    const name = '合成课程 ' + pad(i, 3) + '：' + TOPIC_POOL[i % TOPIC_POOL.length] + ' (' + EN_POOL[i % EN_POOL.length] + ')';
    const category = COURSE_CATEGORIES[i % COURSE_CATEGORIES.length];
    courses.push({
      id, name, category,
      year: i % 2 ? '大三' : '研一',
      description: '合成课程简介：覆盖 ' + TOPIC_POOL[i % TOPIC_POOL.length] + ' 与 ' + EN_POOL[i % EN_POOL.length] + ' 的核心方法。'
    });
    if (i < scale.notes) {
      notes[id] = {
        summary: '合成课程笔记摘要 ' + i + '：' + TOPIC_POOL[i % TOPIC_POOL.length],
        notes: '# ' + name + ' 笔记\n\n## 重点\n\n- ' + TAG_POOL[i % TAG_POOL.length] + ' 与 ' + EN_POOL[i % EN_POOL.length] +
          '\n- 重复关键词与公式推导\n\n## 练习\n\n合成练习内容用于搜索与课程页压力测试。'
      };
    }
  }
  return { courses, notes };
}

function makeGraph(scale, posts, papers, materials, courses, rng) {
  const nodes = [];
  const nodeKeys = [];
  function addNode(n) {
    nodes.push(n);
    nodeKeys.push(n.key);
  }
  posts.forEach((p, i) => addNode({
    key: 'post:' + p.id, type: 'post', refId: p.id, title: p.title,
    href: '#/post/' + p.id, tags: p.tags.slice(), category: '', series: p.series || '',
    text: p.excerpt || '', example: false
  }));
  papers.forEach((p, i) => addNode({
    key: 'paper:' + p.id, type: 'paper', refId: p.id, title: p.title,
    href: '#/papers?kind=paper&target=' + p.id, tags: (p.collections || []).slice(),
    category: p.category || '', series: '', text: p.abstract || '', example: false
  }));
  courses.forEach((c, i) => addNode({
    key: 'course:' + c.id, type: 'course', refId: c.id, title: c.name,
    href: '#/course/' + encodeURIComponent(c.id), tags: [], category: c.category || '',
    series: '', text: c.description || '', example: false
  }));
  materials.forEach((m, i) => addNode({
    key: 'material:' + m.id, type: 'material', refId: m.id, title: m.name,
    href: '#/papers?kind=material&target=' + m.id, tags: [], category: m.category || '',
    series: '', text: m.subcategory || '', example: false
  }));
  for (let i = 0; i < scale.notes; i++) {
    const id = 'syn-note-' + pad(i, 3);
    addNode({
      key: 'note:' + id, type: 'note', refId: id, title: '合成笔记 ' + pad(i, 3) + '：' + TOPIC_POOL[i % TOPIC_POOL.length],
      href: 'notes/' + id + '.html', tags: [TAG_POOL[i % TAG_POOL.length]], category: '', series: '',
      text: '合成课程笔记，用于图谱孤立/关联节点压力测试。', example: false
    });
  }
  for (let i = 0; i < scale.libs; i++) {
    const id = 'syn-lib-' + pad(i, 2);
    addNode({
      key: 'lib:' + id, type: 'lib', refId: id, title: '合成代码库 ' + pad(i, 2),
      href: '#/codelib/' + id, tags: [TAG_POOL[(i * 2) % TAG_POOL.length]], category: '代码库', series: '',
      text: '合成代码库说明', example: false
    });
  }
  for (let i = 0; i < scale.projects; i++) {
    const id = 'syn-project-' + pad(i, 2);
    addNode({
      key: 'project:' + id, type: 'project', refId: id, title: '合成项目 ' + pad(i, 2),
      href: '#/project/' + id, tags: [TAG_POOL[(i * 3) % TAG_POOL.length]], category: '项目', series: '',
      text: '合成项目说明', example: i === 0
    });
  }
  if (nodes.length !== scale.nodes) {
    throw new Error('合成图谱节点数不符: ' + nodes.length + ' != ' + scale.nodes);
  }

  const byKey = Object.create(null);
  nodes.forEach(n => { byKey[n.key] = n; });
  const explicit = [];
  const explicitSeen = new Set();
  function addExplicit(source, target, via) {
    if (!byKey[source] || !byKey[target] || source === target) return;
    const sig = source + '|' + target + '|' + via;
    if (explicitSeen.has(sig)) return;
    explicitSeen.add(sig);
    explicit.push({ source, target, via });
  }

  const postKeys = posts.map(p => 'post:' + p.id);
  const paperKeys = papers.map(p => 'paper:' + p.id);
  const courseKeys = courses.map(c => 'course:' + c.id);
  // 高连接度节点：hubPost 被大量引用且自身引用很多；hubPaper 被多篇引用
  const hubPost = postKeys[0];
  const hubPaper = paperKeys[0];
  for (let i = 0; i < posts.length; i++) {
    const src = postKeys[i];
    const outN = i === 0 ? Math.min(24, paperKeys.length) : rng.int(2, 5);
    const targets = [];
    // 显式引用：论文、文章、课程混合；每 4 篇引用 hubPost 形成高入度节点
    for (let j = 0; j < outN; j++) {
      const kind = rng.int(0, 9);
      if (kind <= 4) targets.push(paperKeys[(i * 7 + j * 13 + 1) % paperKeys.length]);
      else if (kind <= 7) targets.push(postKeys[(i + j * 11 + 3) % postKeys.length]);
      else targets.push(courseKeys[(i + j) % courseKeys.length]);
    }
    if (i % 4 === 0 && i !== 0) targets.push(hubPost);
    if (i % 6 === 0) targets.push(hubPaper);
    targets.forEach((t, j) => addExplicit(src, t, j % 3 === 0 ? 'wikilink' : 'markdown'));
  }
  // 部分论文/课程也引用文章，形成反向链接来源
  for (let i = 0; i < Math.min(60, paperKeys.length); i += 2) {
    addExplicit(paperKeys[i], postKeys[(i * 5 + 1) % postKeys.length], 'markdown');
  }
  for (let i = 0; i < Math.min(20, courseKeys.length); i += 3) {
    addExplicit(courseKeys[i], postKeys[(i * 3 + 2) % postKeys.length], 'markdown');
  }

  // 同系列边（无向，链式 + 首尾环避免单点）：按 series 分组后相邻连接
  const bySeries = Object.create(null);
  posts.forEach((p, i) => {
    (bySeries[p.series] || (bySeries[p.series] = [])).push(postKeys[i]);
  });
  const series = [];
  Object.keys(bySeries).sort().forEach(name => {
    const list = bySeries[name];
    for (let i = 1; i < list.length; i++) {
      series.push({ a: list[i - 1], b: list[i], series: name });
    }
    if (list.length >= 3) series.push({ a: list[0], b: list[list.length - 1], series: name });
  });

  // 反向索引 byTarget / bySource
  const byTarget = Object.create(null);
  const bySource = Object.create(null);
  explicit.forEach(e => {
    (byTarget[e.target] || (byTarget[e.target] = [])).push(e.source);
    (bySource[e.source] || (bySource[e.source] = [])).push(e.target);
  });

  // 孤立节点：仅按显式引用 + 同系列判断（与构建期口径一致：推断关联不计入孤立判定）
  const linked = new Set();
  explicit.forEach(e => { linked.add(e.source); linked.add(e.target); });
  series.forEach(e => { linked.add(e.a); linked.add(e.b); });
  const isolatedKeys = nodeKeys.filter(k => !linked.has(k)).sort();

  const byType = {};
  nodes.forEach(n => { byType[n.type] = (byType[n.type] || 0) + 1; });
  const fingerprint = fnv1a32(posts.map(p => p.id).sort().join('\n'));
  const index = {
    schemaVersion: 1,
    generator: 'synthetic-m4b2',
    postCount: posts.length,
    postFingerprint: fingerprint,
    nodes,
    explicit,
    series,
    bySource,
    byTarget,
    labs: [],
    diagnostics: [],
    stats: {
      byType,
      explicitEdges: explicit.length,
      invalidWikilinks: 0,
      isolated: isolatedKeys.length,
      isolatedKeys
    }
  };
  return { index, hubPost, hubPaper, isolatedKeys, explicitCount: explicit.length, seriesCount: series.length };
}

function buildDataJs(posts) {
  const lines = [];
  lines.push('/**');
  lines.push(' * M4B-2 合成文章元数据（固定种子；仅测试服务器内存提供，不进入正式产物）');
  lines.push(' */');
  lines.push('const POSTS = ' + JSON.stringify(posts, null, 2) + ';');
  lines.push('');
  lines.push('// 标签排序（与正式 data.js 保持同样的全局常量契约）');
  lines.push('const TAG_ORDER = ' + JSON.stringify(TAG_POOL.concat(TAGS_EXTRA)) + ';');
  lines.push('');
  return lines.join('\n');
}

// 与正式数据一致的常用标签顺序补充（保证 getAllTags 排序分支可覆盖）
const TAGS_EXTRA = ['具身智能', '随笔', '生活', '技术笔记', '机器人'];

function buildPapersJs(papers, materials) {
  return '/** M4B-2 合成论文与学习资料（仅测试内存提供） */\n' +
    'const PAPERS = ' + JSON.stringify(papers, null, 2) + ';\n' +
    'const LEARNING_MATERIALS = ' + JSON.stringify(materials, null, 2) + ';\n';
}

function buildCoursesJs(courses) {
  return '/** M4B-2 合成课程（仅测试内存提供） */\n' +
    'const COURSES = ' + JSON.stringify(courses, null, 2) + ';\n' +
    'const COURSE_CATEGORIES = {};\n' +
    'COURSES.forEach(function (c) { COURSE_CATEGORIES[c.category] = COURSE_CATEGORIES[c.category] || { count: 0 }; COURSE_CATEGORIES[c.category].count++; });\n';
}

function buildNotesJs(notes) {
  return '/** M4B-2 合成课程笔记（仅测试内存提供） */\n' +
    'const COURSE_NOTES = ' + JSON.stringify(notes, null, 2) + ';\n';
}

/**
 * 生成指定规模的合成内容文件表与元数据。
 * @param {'A'|'B'|'C'} scaleKey
 * @returns {{scale:object, seed:number, files:Object<string,string>, ids:object, seedKnowledge:object, stats:object}}
 */
function generate(scaleKey) {
  const scale = SCALES[String(scaleKey || 'A').toUpperCase()];
  if (!scale) throw new Error('未知合成规模: ' + scaleKey);
  const rng = makeRng(SEED);
  const { posts, bodies } = makePosts(scale, rng);
  const { papers, materials } = makePapers(scale, rng);
  const { courses, notes } = makeCourses(scale, rng);
  const graph = makeGraph(scale, posts, papers, materials, courses, rng);

  const files = Object.create(null);
  files['/js/data.js'] = buildDataJs(posts);
  files['/js/user-posts.js'] = 'const USER_POSTS = [];\n';
  files['/js/papers.js'] = buildPapersJs(papers, materials);
  files['/js/courses.js'] = buildCoursesJs(courses);
  files['/js/course-notes.js'] = buildNotesJs(notes);
  files['/js/note-slugs.js'] = 'const NOTE_PAGES = {};\n';
  files['/js/post-slugs.js'] = 'const POST_PAGES = {};\n';
  files['/data/search-index.json'] = JSON.stringify(bodies);
  files['/data/content-links.json'] = JSON.stringify(graph.index);
  Object.keys(bodies).forEach(id => {
    files['/data/posts/' + id + '.md'] = bodies[id];
  });

  // 用户个人状态种子（收藏 / 历史 / 进度）：由测试通过 Knowledge API 写入 IndexedDB
  const fav = posts.slice(1, 13).map(p => ({ type: 'post', refId: p.id, title: p.title }));
  const history = posts.slice(13, 43).map(p => ({ type: 'post', refId: p.id, title: p.title }));
  const progress = posts.slice(43, 53).map((p, i) => ({ type: 'post', refId: p.id, title: p.title, progress: 0.15 + (i % 6) * 0.12 }));
  const seedKnowledge = { favorites: fav, history, progress };

  const ids = {
    posts: posts.map(p => p.id),
    papers: papers.map(p => p.id),
    materials: materials.map(m => m.id),
    courses: courses.map(c => c.id),
    hubPost: graph.hubPost,
    hubPaper: graph.hubPaper,
    longPost: posts[0].id,
    shortPost: posts[posts.length - 1].id,
    sampleQueryTerms: ['SLAM', 'VLA', '机器人 控制', '合成压力测试', 'Kalman', '重复关键词']
  };

  const stats = {
    posts: posts.length,
    papers: papers.length,
    materials: materials.length,
    courses: courses.length,
    notes: Object.keys(notes).length,
    graphNodes: graph.index.nodes.length,
    explicitEdges: graph.explicitCount,
    seriesEdges: graph.seriesCount,
    isolated: graph.isolatedKeys.length,
    longPostChars: bodies[posts[0].id].length,
    totalBodyChars: Object.keys(bodies).reduce((n, k) => n + bodies[k].length, 0)
  };

  return { scale, seed: SEED, files, ids, seedKnowledge, stats };
}

module.exports = { generate, SCALES, SEED, SERIES, TAG_POOL, fnv1a32 };
