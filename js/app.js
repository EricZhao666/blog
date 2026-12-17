/**
 * Blog App - Router & Rendering Logic
 */

// ============================================
// Config
// ============================================
// 代码高亮改为渲染后按需处理（highlight.js 懒加载，见 ensureHighlight / highlightIn）：
// 无代码块的页面（首页/课程列表/论文…）不再下载 55KB 的高亮库，
// 且不再对无语言标记的代码块做 highlightAuto（长代码块下很慢）。
try {
  marked.setOptions({
    breaks: true,
    gfm: true
  });
} catch (e) {
  console.warn('marked init failed:', e);
}

// ============================================
// State
// ============================================
let searchQuery = '';
let activeTag = null;
let activeCategory = null;
let courseSearchQuery = '';
let courseNotesOnly = true;
let paperTab = 'papers';
let paperSearchQuery = '';
let activePaperCategory = null;
let codeLibSearchQuery = '';
const CODE_PROJECT_FILE_CAP = 300;
let currentCodeProjects = [];

// Giscus 评论配置（基于 GitHub Discussions，免费）
// 启用步骤：1) 在 https://giscus.app 用 GitHub 登录并配置本仓库
//          2) 在仓库 Settings 开启 Discussions 功能
//          3) 把下面 repoId / categoryId 填上，enabled 改为 true
const GISCUS_CONFIG = {
  enabled: true,
  repo: 'EricZhao666/blog',
  repoId: 'R_kgDOT07xhQ',          // 从 giscus.app 获取
  category: 'Announcements',
  categoryId: 'DIC_kwDOT07xhc4DDLr3'       // 从 giscus.app 获取
};

function loadGiscus(term) {
  if (!GISCUS_CONFIG.enabled) return;
  const container = document.getElementById('giscus-container');
  if (!container) return;
  container.innerHTML = '';
  const s = document.createElement('script');
  s.src = 'https://giscus.app/client.js';
  s.async = true;
  s.crossOrigin = 'anonymous';
  s.setAttribute('data-repo', GISCUS_CONFIG.repo);
  s.setAttribute('data-repo-id', GISCUS_CONFIG.repoId);
  s.setAttribute('data-category', GISCUS_CONFIG.category);
  s.setAttribute('data-category-id', GISCUS_CONFIG.categoryId);
  s.setAttribute('data-mapping', 'specific');
  s.setAttribute('data-term', term);
  s.setAttribute('data-reactions-enabled', '1');
  s.setAttribute('data-emit-metadata', '0');
  s.setAttribute('data-input-position', 'bottom');
  s.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  s.setAttribute('data-lang', 'zh-CN');
  s.setAttribute('data-loading', 'lazy');
  container.appendChild(s);
}

// 文件以清单形式展示，不暴露、不打开本地路径（已移除 data-fidx 点击打开逻辑与路径弹窗）

// ============================================
// Utilities
// ============================================

// Merge built-in posts with user-published posts
// ============================================
// Markdown → 安全 HTML（唯一渲染入口）
// ============================================
// marked 只负责「Markdown → HTML」，不做信任判断；
// 所有不可信来源（文章正文、课程笔记、代码库导读、编辑器预览）都必须过 DOMPurify。
// 允许规则与静态笔记生成器（gen_notes_pages.js）保持一致。
const SANITIZE_CONFIG = {
  ADD_ATTR: ['target', 'rel', 'data-lang', 'id', 'class'],
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed'],
  FORBID_ATTR: ['style', 'srcset', 'formaction']
};

let _purifyHooksInstalled = false;
function installPurifyHooks() {
  if (_purifyHooksInstalled || typeof DOMPurify === 'undefined') return;
  _purifyHooksInstalled = true;
  DOMPurify.addHook('afterSanitizeAttributes', function (node) {
    if (node.tagName === 'A' && node.getAttribute('href')) {
      var href = node.getAttribute('href');
      // 站外链接：新窗口打开并切断 window.opener
      if (/^https?:/i.test(href) && href.indexOf(location.host) === -1) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
  });
}
if (typeof DOMPurify !== 'undefined') installPurifyHooks();

// Batch 8D-4：renderMarkdown 结果缓存（marked.parse + DOMPurify.sanitize 是路由切换
// 中最贵的同步 CPU 工作；同一正文在返回/刷新/往返路由时内容不变，直接复用净化后的 HTML）。
// 有界 FIFO（40 条）防止编辑器预览等高频调用场景内存无上限。
const _renderMarkdownCache = new Map();
const RENDER_MARKDOWN_CACHE_MAX = 40;
// 解析环境世代：WikiLink 扩展注册、引用索引换代（含旧图谱→新索引）时 +1。
// 缓存键带世代号，避免旧版本解析结果（例如按陈旧图谱判成“不存在”）被复用。
let _renderEpoch = 0;

// Batch M2-A：GFM 表格行的 `|` 会在行内解析之前切断单元格，
// 使 `[[post:id|显示文本]]` 被拆成两半（渲染成字面量）。
// 只对以 `|` 开头的表格行把 WikiLink 的显示分隔符转义为 `\|`；
// 其它行保持原样（普通 WikiLink 不能被转义，否则扩展匹配不到）。
function escapeWikiLinkPipesInTables(src) {
  return String(src == null ? '' : src).split('\n').map(function (line) {
    if (!/^\s*\|/.test(line)) return line;
    return line.replace(/\[\[post:([a-z0-9][a-z0-9-]*)\|/g, '[[post:$1\\|');
  }).join('\n');
}

function renderMarkdown(src) {
  const source = String(src == null ? '' : src);
  const cacheKey = _renderEpoch + '\u0000' + source;
  const cached = _renderMarkdownCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let html;
  if (typeof marked === 'undefined') {
    // M4B-1：marked 改为按需加载；若路由尚未等到脚本就绪，先按转义纯文本降级，绝不抛错
    html = '<pre class="markdown-fallback">' + escapeHtml(source) + '</pre>';
  } else {
    const raw = marked.parse(escapeWikiLinkPipesInTables(source));
    if (typeof DOMPurify === 'undefined') {
      // 净化库没加载时不冒险渲染原始 HTML（宁可显示转义文本）
      console.warn('[security] DOMPurify 未加载，Markdown 输出已降级为纯文本');
      html = '<pre class="markdown-fallback">' + escapeHtml(source) + '</pre>';
    } else {
      html = DOMPurify.sanitize(raw, SANITIZE_CONFIG);
    }
  }

  if (_renderMarkdownCache.size >= RENDER_MARKDOWN_CACHE_MAX) {
    const oldest = _renderMarkdownCache.keys().next().value;
    _renderMarkdownCache.delete(oldest);
  }
  _renderMarkdownCache.set(cacheKey, html);
  return html;
}

let _allPostsCache = { sig: '', list: [], byId: new Map() };
const _userContentSig = new WeakMap();

function _allPostsSignature() {
  const posts = (typeof POSTS !== 'undefined' && Array.isArray(POSTS)) ? POSTS : [];
  const user = (typeof USER_POSTS !== 'undefined' && Array.isArray(USER_POSTS)) ? USER_POSTS : [];
  let h = 2166136261;
  const add = function (s) {
    if (s == null) { h = Math.imul(h, 16777619); return; }
    if (typeof s !== 'string') s = String(s);
    h = Math.imul(h ^ s.length, 16777619);
    if (s.length) {
      h = Math.imul(h ^ s.charCodeAt(0), 16777619);
      h = Math.imul(h ^ s.charCodeAt(s.length >> 1), 16777619);
      h = Math.imul(h ^ s.charCodeAt(s.length - 1), 16777619);
    }
  };
  h = Math.imul(h ^ posts.length, 16777619);
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i] || {};
    add(p.id); add(p.date); add(p.title); add(p.excerpt);
    h = Math.imul(h ^ (Number(p.readingMinutes) || 0), 16777619);
    const tags = p.tags;
    if (Array.isArray(tags)) { h = Math.imul(h ^ tags.length, 16777619); for (let j = 0; j < tags.length; j++) add(tags[j]); }
  }
  h = Math.imul(h ^ user.length, 16777619);
  for (let i = 0; i < user.length; i++) {
    const p = user[i] || {};
    add(p.id); add(p.date); add(p.title); add(p.excerpt);
    h = Math.imul(h ^ (Number(p.readingMinutes) || 0), 16777619);
    const tags = p.tags;
    if (Array.isArray(tags)) { h = Math.imul(h ^ tags.length, 16777619); for (let j = 0; j < tags.length; j++) add(tags[j]); }
    const c = p.content;
    if (c) {
      const s = typeof c === 'string' ? c : String(c);
      let rec = _userContentSig.get(p);
      if (!rec || rec.s !== s) {
        let ch = 2166136261;
        for (let k = 0; k < s.length; k++) ch = Math.imul(ch ^ s.charCodeAt(k), 16777619);
        rec = { s: s, h: ch };
        _userContentSig.set(p, rec);
      }
      h = Math.imul(h ^ rec.h, 16777619);
    }
    add(p.updatedAt);
  }
  return posts.length + ':' + user.length + ':' + (h >>> 0).toString(36);
}

function getAllPosts() {
  const sig = _allPostsSignature();
  if (_allPostsCache.sig !== sig) {
    const base = (typeof POSTS !== 'undefined' && Array.isArray(POSTS)) ? POSTS : [];
    const user = (typeof USER_POSTS !== 'undefined' && Array.isArray(USER_POSTS)) ? USER_POSTS : [];
    const all = user.length ? base.concat(user) : base.slice();
    all.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const byId = new Map();
    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      if (p && p.id && !byId.has(p.id)) byId.set(p.id, p);
    }
    _allPostsCache = { sig: sig, list: all, byId: byId };
  }
  return _allPostsCache.list.slice();
}

function getAllPostById(id) {
  getAllPosts();
  return _allPostsCache.byId.get(id) || null;
}

const MONTH_NAMES = ['一月', '二月', '三月', '四月', '五月', '六月',
  '七月', '八月', '九月', '十月', '十一月', '十二月'];

function formatDate(dateStr) {
  // `YYYY-MM-DD` 表示“日历日期”而非时间点：直接取年月日字段，
  // 避免 new Date('2026-08-09') 按 UTC 解析后再用本地 getDate() 造成跨时区偏移
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) {
    return `${+m[1]}年${MONTH_NAMES[+m[2] - 1]}${+m[3]}日`;
  }
  // 其它（完整时间戳等）保持原有语义：按本地时区换算
  const d = new Date(dateStr);
  return `${d.getFullYear()}年${MONTH_NAMES[d.getMonth()]}${d.getDate()}日`;
}

function readingTime(content) {
  // 中文按字符算，大约 400字/分钟；英文按词算
  const chineseChars = (content.match(/[\u4e00-\u9fa5]/g) || []).length;
  const englishWords = (content.replace(/[\u4e00-\u9fa5]/g, '').match(/\b\w+\b/g) || []).length;
  const minutes = Math.ceil(chineseChars / 400 + englishWords / 200);
  return Math.max(1, minutes);
}

function getExcerpt(post) {
  if (post.excerpt) return post.excerpt;
  // 拆分后正文可能还没加载：此时宁可留空，也不要抛错或显示 undefined
  const content = cachedPostContent(post) || '';
  return content ? content.replace(/[#*`>\-\[\]]/g, '').slice(0, 120) + '...' : '';
}

function getAllTags() {
  const tagMap = {};
  getAllPosts().forEach(post => {
    post.tags.forEach(tag => {
      tagMap[tag] = (tagMap[tag] || 0) + 1;
    });
  });
  // Sort by TAG_ORDER, then by count
  return Object.entries(tagMap)
    .sort((a, b) => {
      const ia = TAG_ORDER.indexOf(a[0]);
      const ib = TAG_ORDER.indexOf(b[0]);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return b[1] - a[1];
    })
    .map(([name, count]) => ({ name, count }));
}

function filterPosts(posts, query, tag) {
  let result = posts;
  if (tag) {
    result = result.filter(p => (p.tags || []).includes(tag));
  }
  if (query) {
    const q = query.toLowerCase();
    result = result.filter(p =>
      (p.title || '').toLowerCase().includes(q) ||
      (p.excerpt || '').toLowerCase().includes(q) ||
      (p.tags || []).some(t => t.toLowerCase().includes(q)) ||
      (p.content || '').toLowerCase().includes(q)
    );
  }
  return result;
}

// 首帧之后再跑非关键增强；路由已切换或节点被替换时直接丢弃，避免污染新页面
function scheduleAfterPaint(fn, token, node) {
  const run = function () {
    if (token != null && token !== _routeToken) return;
    if (node && !node.isConnected) return;
    fn();
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(function () { whenIdle(run); });
  } else {
    setTimeout(run, 0);
  }
}

function perfMark(name) {
  // 只用于性能诊断（Batch 6C-2）：记录文章渲染各阶段，便于把长任务归因到具体步骤
  try { performance.mark(name); } catch (e) { /* 老浏览器忽略 */ }
}

function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Batch 8E-2（B8E1-001/002）：inline 事件单引号字符串拼接专用。
// 仅用于「URI 片段 + inline onclick 单引号字符串」这一场景：encodeURIComponent
// 不会编码单引号，含 ' 的值会把 JS 字符串提前截断（SyntaxError / 错误导航）。
// 这里在 encodeURIComponent 基础上补转义 '，路由侧 decodeURIComponent 可无损还原。
// 注意：这不是通用的 HTML/JS 净化函数，禁止当作 XSS 过滤器或用于非 URI 场景。
function jsInline(value) {
  return encodeURIComponent(String(value == null ? '' : value)).replace(/'/g, '%27');
}

// ---- 标题与描述（浏览器标签、历史记录、分享）----
const SITE_NAME = "Eric's Notebook";
const SITE_DESC = 'Eric 的个人技术随笔 — 智能制造、机器人、具身智能与生活思考';

function setMeta(title, desc) {
  const fullTitle = title ? title + ' · ' + SITE_NAME : SITE_NAME;
  document.title = fullTitle;
  const d = desc || SITE_DESC;
  [['meta[name="description"]', d],
   ['meta[property="og:title"]', fullTitle],
   ['meta[property="og:description"]', d],
   ['meta[name="twitter:title"]', fullTitle],
   ['meta[name="twitter:description"]', d]].forEach(function (pair) {
    const el = document.querySelector(pair[0]);
    if (el) el.setAttribute('content', pair[1]);
  });
}

const STATIC_META = {
  '/tech': ['技术导航', 'R1–R6 六个机器人技术系列与三条系统化学习路线的统一入口'],
  '/courses': ['课程笔记', '香港大学与本科阶段课程的核心笔记，按学科方向整理'],
  '/papers': ['论文与学习资料', '机器人、具身智能、控制与制造方向的论文与课件收藏'],
  '/code': ['代码与文件库', '项目代码、部署脚本与工程文件的整理'],
  '/tags': ['标签', '按主题浏览所有文章'],
  '/archive': ['归档', '按年份浏览全部文章'],
  '/projects': ['项目', '正在进行与已完成的项目'],
  '/about': ['关于', '关于 Eric 与这个博客'],
  '/links': ['友情链接', '志同道合的技术博客与工具'],
  '/editor': ['编辑器', '在线撰写并发布文章'],
  '/lab': ['实验室', '交互实验列表：二连杆机器人运动学、PID 控制、OEE 生产效率分析、SPC 统计过程控制、卡尔曼滤波传感器融合、栅格路径规划、运动轨迹规划、AGV/RGV 动态调度与手眼标定三维坐标变换'],
  '/lab/robot-2r': ['二连杆机器人运动学演示', '平面 2R 机械臂交互演示：正运动学、解析逆运动学、肘上/肘下分支与工作空间边界'],
  '/lab/pid-control': ['PID 控制系统交互实验室', '一阶被控对象离散 PID 阶跃响应：P/PI/PID 对比、控制饱和与积分抗饱和、时域指标'],
  '/lab/oee-analysis': ['OEE 工业生产效率与损失分析实验室', 'OEE = A×P×Q 统一口径：多穴模具、时间损失守恒分解、A/B 改善情景与假设投影'],
  '/lab/spc-analysis': ['SPC 统计过程控制与过程能力实验室', 'I-MR 控制图与 Cp/Cpk/Pp/Ppk：单列测量数据解析、四项异常规则、冻结基线、理论参数与实测数据分离'],
  '/lab/kalman-filter': ['卡尔曼滤波与传感器融合实验室', '标量随机游走与位置—速度二维状态滤波：预测/创新/增益/更新、Joseph 协方差更新、传感器融合与测量缺失'],
  '/lab/path-planning': ['A* 与 Dijkstra 路径规划实验室', '二维栅格地图上的全局静态路径规划：四/八邻域、地形权重与对角穿角规则、Dijkstra 与 A* 的搜索过程回放与指标对比'],
  '/lab/motion-profile': ['梯形与七段 S 曲线运动轨迹规划实验室', '单轴点对点运动轨迹规划：三段梯形与七段加加速度有界 S 曲线对比、全退化工况、分段边界状态与未修正终点残差'],
  '/lab/agv-scheduling': ['AGV/RGV 动态调度实验室', '生产物流离散事件仿真：有限载具池与空料回收闭环、共享仓库站台互斥、三种调度策略公平对照'],
  '/lab/hand-eye-calibration': ['手眼标定与三维坐标变换实验室', 'SE(3) 刚体变换与手眼标定：Eye-in-Hand / Eye-to-Hand 的 AX=XB 数值求解、可观测性与退化检测、独立验证样本误差、三维坐标系与变换链可视化']
};

const SITE_ORIGIN = 'https://ericzhao666.github.io/blog/';

// 更新 canonical / og:url：课程笔记指向可被收录的静态页，其余回到站点根
function setCanonical(path) {
  const href = path ? SITE_ORIGIN + path : SITE_ORIGIN;
  const link = document.querySelector('link[rel="canonical"]');
  if (link) link.setAttribute('href', href);
  const og = document.querySelector('meta[property="og:url"]');
  if (og) og.setAttribute('content', href);
}

function updateMetaForRoute(hash) {
  if (hash.indexOf('/post/') === 0) {
    const id = hash.slice(6);
    const post = getAllPostById(id);
    if (post) {
      setMeta(post.title, getExcerpt(post));
      // Batch M2-A：只有已生成静态页的文章才声明静态 canonical；
      // 未登记的文章继续回到站点根（绝不声明不存在的地址）。
      setCanonical(typeof POST_PAGES !== 'undefined' && POST_PAGES[id] ? POST_PAGES[id] : null);
      return;
    }
  }
  if (hash.indexOf('/project/') === 0 && typeof PROJECTS !== 'undefined') {
    let pid = hash.slice(9);
    try { pid = decodeURIComponent(pid); } catch (e) { pid = ''; }
    const proj = PROJECTS.find(p => p.id === pid);
    if (proj) {
      setMeta(proj.name + (proj.example ? '（示例项目）' : ''), proj.description || '');
      setCanonical(null);
      return;
    }
    setMeta('项目未找到', '没有找到对应的项目');
    setCanonical(null);
    return;
  }
  if (hash.indexOf('/course/') === 0 && dataReady('courses')) {
    const id = decodeURIComponent(hash.slice(8));
    const course = COURSES.find(c => c.id === id);
    if (course) {
      setMeta(course.name + ' 课程笔记', course.description || (course.name + ' 课程资料与核心笔记'));
      setCanonical(typeof NOTE_PAGES !== 'undefined' && NOTE_PAGES[id] ? NOTE_PAGES[id] : null);
      return;
    }
  }
  if (hash === '/knowledge' || hash.indexOf('/knowledge?') === 0) {
    // 统计视图与列表视图共用路由，但标签页标题需要区分
    const statsView = kmTabFromHash(hash) === 'stats';
    setMeta(statsView ? '学习统计' : '知识库',
      statsView ? '本地学习统计：浏览、收藏、分类与技术方向分布' : '收藏、待读、浏览历史与继续阅读');
    setCanonical(null);
    return;
  }
  if (hash.indexOf('/tech') === 0 && _techModel && typeof TechNavigation !== 'undefined') {
    // 技术导航：系列/路线详情使用动态标题；未知子路径仍回落到页面标题，
    // 不声明任何新的静态 canonical（本轮不扩展 SEO 架构）。
    const parsed = TechNavigation.parseHash(hash);
    if (parsed.kind === 'series' && _techModel.bySlug[parsed.slug]) {
      const s = _techModel.bySlug[parsed.slug];
      setMeta(s.code + ' · ' + s.name, s.positioning);
    } else if (parsed.kind === 'route' && _techModel.routeBySlug[parsed.slug]) {
      const r = _techModel.routeBySlug[parsed.slug];
      setMeta(r.title, r.goal);
    } else {
      setMeta('技术导航', 'R1–R6 六个机器人技术系列与三条系统化学习路线的统一入口');
    }
    setCanonical(null);
    return;
  }
  // 带查询串的深链（/papers?kind=..&target=..）按路径本身取元数据，
  // 否则标题/描述会被重置成站点默认值
  const metaKey = hash.indexOf('?') === -1 ? hash : hash.slice(0, hash.indexOf('?'));
  const m = STATIC_META[metaKey];
  if (m) setMeta(m[0], m[1]);
  else setMeta('', '');
  setCanonical(null);
}

// ============================================
// 全站搜索 2.0（Batch 8C-1）：查询归一化 / 小写化缓存 / 安全高亮 / 命中片段
// 所有结果文本统一经 escapeHtml 输出，高亮只作用在已转义的文本上
// ============================================
const SEARCH_QUERY_MAX = 120;       // 超长输入截断，避免构造超长正则拖慢输入
const SEARCH_TOKEN_MAX = 8;
const SEARCH_SNIPPET_MAX = 160;     // 片段硬上限
const SEARCH_HIT_CAP = 3;           // 单字段命中次数封顶：长文重复出现不会无限加分
const SEARCH_RANK_SCALE = 1000;

// 主分等级：标题完整 > 标题前缀 > 标题部分 > 标签/作者/类别 > 摘要/描述 > 正文
const SEARCH_RANK = {
  TITLE_EXACT: 6,
  TITLE_PREFIX: 5,
  TITLE_PARTIAL: 4,
  META: 3,
  DESC: 2,
  BODY: 1
};
// 次级分：同一等级内按字段命中细分，有硬上限且远小于一个等级差
const SEARCH_BONUS = {
  meta: { base: 60, step: 2 },
  desc: { base: 30, step: 1 },
  body: { base: 10, step: 1 },
  token: { base: 5, step: 0 }
};

// M3B-R2：分层评分键。每个等级内部再分 10 个 100 分宽的“来源层”，
// 辅助字段 bonus 封顶 99，永远不能跨过一层；因此排序等价于
// (等级, 匹配来源/覆盖层, 辅助分) 的字典序，而不是靠无限加大固定 bonus。
const SEARCH_SOURCE_BAND = 100;
const SEARCH_AUX_CAP = SEARCH_SOURCE_BAND - 1;
const SEARCH_TITLE_BAND = { literal: 5, alias: 3 };
const SEARCH_BODY_BAND = { coverage: 4, literalToken: 2, aliasToken: 1, related: 0 };

// 小写化缓存：以原始数据对象为键，按字段缓存 {raw, lower}。
// 正文被修改（编辑器更新 / 用户文章合并）时 raw 变化即失效，
// 因此不会在每次输入时重新小写化整篇 Markdown。
const _searchTextCache = new WeakMap();

function searchLowerText(obj, field) {
  if (!obj) return '';
  let value = obj[field];
  if (value == null) value = '';
  if (Array.isArray(value)) value = value.join(' ');
  const raw = String(value);
  let slots = _searchTextCache.get(obj);
  if (!slots) { slots = Object.create(null); _searchTextCache.set(obj, slots); }
  const cached = slots[field];
  if (cached && cached.raw === raw) return cached.lower;
  const lower = raw.toLowerCase();
  slots[field] = { raw: raw, lower: lower };
  return lower;
}

// M3B：受控别名扩展（ROS2 ↔ ROS 2、MPC ↔ 模型预测控制…）。
// 只生成"同一概念的等价整串"，数量有硬上限；模块缺失时自动退化为纯字面匹配。
function searchDiscoveryApi() {
  return (typeof SearchDiscovery !== 'undefined' && SearchDiscovery) ? SearchDiscovery : null;
}

function searchQueryVariants(q) {
  const api = searchDiscoveryApi();
  if (!api || !q || !q.raw) return [];
  try {
    return api.expandQuery(q.raw, q.tokens).slice(0, api.MAX_QUERY_VARIANTS || 6);
  } catch (e) {
    return [];
  }
}

function normalizeSearchQuery(query) {
  // 全角字母/数字在入口处折叠为半角，保证“ＲＯＳ２”和“ROS2”排序完全一致；
  // 全角标点保持原样（标题里的“：”“、”是正文字符，不能改写用户输入）。
  const raw = String(query == null ? '' : query).trim().slice(0, SEARCH_QUERY_MAX)
    .replace(/[\uFF01-\uFF5E]/g, function (ch) {
      const half = String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
      return /[0-9A-Za-z]/.test(half) ? half : ch;
    })
    .toLowerCase().replace(/\s+/g, ' ').trim();
  const tokens = raw.split(/[\s,，、;；/\\|+]+/).filter(Boolean).slice(0, SEARCH_TOKEN_MAX);
  const q = { raw: raw, tokens: tokens, variants: [] };
  q.variants = searchQueryVariants(q);
  return q;
}

function searchQueryOf(query) {
  if (!(query && typeof query === 'object' && Array.isArray(query.tokens))) return normalizeSearchQuery(query);
  if (!Array.isArray(query.variants)) query.variants = searchQueryVariants(query);
  if (!Array.isArray(query.tokenGroups)) query.tokenGroups = searchTokenGroups(query);
  return query;
}

function countSearchHits(haystack, needle) {
  if (!haystack || !needle) return 0;
  let count = 0, from = 0;
  while (count < SEARCH_HIT_CAP) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    count++;
    from = at + needle.length;
  }
  return count;
}

// 每个 token 的等价写法集合：首项是原词，其余来自受控别名表。
// 多词查询的 AND 语义只要求"每个 token 至少有一种写法出现"，不生成笛卡尔积。
function searchTokenGroups(q) {
  const api = searchDiscoveryApi();
  const tokens = (q && q.tokens) || [];
  if (!api) return tokens.map(function (t) { return { token: t, variants: [t] }; });
  return api.tokenGroups(tokens);
}

// 多词 AND 的匹配来源：literal（原样出现）> alias（严格等价写法）> related（相关概念）。
// 返回 {ok, literal, alias, related}：related 只允许补充召回，调用方不得把它当成标题/字面命中。
function searchTokenMatch(text, q) {
  const groups = q.tokenGroups || (q.tokenGroups = searchTokenGroups(q));
  if (!groups.length) return { ok: false, literal: false, alias: false, related: false };
  let literal = true, alias = false, related = false;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const hit = function (v) { return v && text.indexOf(v) !== -1; };
    if (hit(g.token)) continue;
    literal = false;
    const variants = g.variants || [];
    if (variants.some(function (v) { return v !== g.token && hit(v); })) { alias = true; continue; }
    const rel = g.related || [];
    if (rel.some(hit)) { related = true; continue; }
    return { ok: false, literal: false, alias: false, related: false };
  }
  return { ok: true, literal: literal, alias: alias, related: related };
}

function searchTokensPresent(text, q) {
  return searchTokenMatch(text, q).ok;
}

// 跨字段概念证据：逐 token 收集所有可命中的字段（literal + 严格等价别名 + related），
// 再判断是否存在“单个字段就能覆盖全部 token”的情况。字面命中存在时仍要收集等价别名
// 字段，覆盖判断使用两者并集；但来源权重仍按字面优先（kind=literal）。
// 只有每个 token 都由 literal/别名覆盖、且没有任何一个字段能单独覆盖全部 token 时，
// 才算“跨字段完整覆盖”；related 不能顶替概念，避免相关概念合并身份。
// 该判定与字段遍历顺序无关，不会因贪心选择字段而把单字段命中误判成跨字段。
function searchTokenEvidence(texts, q) {
  const groups = q.tokenGroups || (q.tokenGroups = searchTokenGroups(q));
  if (!groups.length) return { ok: false, evidence: [], related: false, allLiteral: false, singleLiteral: false, fields: [], coverage: false };
  const evidence = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const literalFields = [];
    for (let t = 0; t < texts.length; t++) {
      if (texts[t].indexOf(g.token) !== -1) literalFields.push(t);
    }
    // 即使已有字面命中，也要收集严格等价别名，供“单字段是否已覆盖全部概念”判断。
    const aliasFields = [];
    const variants = g.variants || [];
    for (let v = 1; v < variants.length; v++) {
      for (let t = 0; t < texts.length; t++) {
        if (literalFields.indexOf(t) === -1 && texts[t].indexOf(variants[v]) !== -1 && aliasFields.indexOf(t) === -1) {
          aliasFields.push(t);
        }
      }
    }
    const relatedFields = [];
    if (!literalFields.length && !aliasFields.length) {
      const rel = g.related || [];
      for (let r = 0; r < rel.length; r++) {
        for (let t = 0; t < texts.length; t++) {
          if (texts[t].indexOf(rel[r]) !== -1 && relatedFields.indexOf(t) === -1) relatedFields.push(t);
        }
      }
    }
    const fields = literalFields.concat(aliasFields);
    let kind = 'literal';
    if (!literalFields.length) {
      if (aliasFields.length) {
        kind = 'alias';
      } else if (relatedFields.length) {
        kind = 'related';
        fields.length = 0;
        Array.prototype.push.apply(fields, relatedFields);
      } else {
        return { ok: false, evidence: [], related: false, allLiteral: false, singleLiteral: false, fields: [], coverage: false };
      }
    }
    evidence.push({ kind: kind, field: fields[0], fields: fields, literal: literalFields });
  }
  const related = evidence.some(function (e) { return e.kind === 'related'; });
  const allLiteral = evidence.every(function (e) { return e.kind === 'literal'; });
  // 每个 token 的候选字段集合；related 不参与覆盖。
  const eligible = evidence.map(function (e) { return e.kind === 'related' ? [] : e.fields; });
  let coverage = false;
  let singleLiteral = false;
  if (!related && eligible.every(function (s) { return s.length > 0; })) {
    let common = eligible[0].slice();
    for (let i = 1; i < eligible.length && common.length; i++) {
      common = common.filter(function (f) { return eligible[i].indexOf(f) !== -1; });
    }
    if (common.length) {
      // 存在一个字段能单独覆盖全部 token → 单字段命中；再判断该字段是否全字面，
      // 避免“另一个字段有字面命中”把只有别名的单字段覆盖错误抬成字面层。
      let literalCommon = evidence[0].literal.slice();
      for (let i = 1; i < evidence.length && literalCommon.length; i++) {
        literalCommon = literalCommon.filter(function (f) { return evidence[i].literal.indexOf(f) !== -1; });
      }
      singleLiteral = literalCommon.length > 0;
    } else {
      coverage = true;
    }
  }
  const used = [];
  evidence.forEach(function (e) {
    if (e.kind !== 'related' && used.indexOf(e.field) === -1) used.push(e.field);
  });
  return {
    ok: true,
    evidence: evidence,
    related: related,
    allLiteral: allLiteral,
    singleLiteral: singleLiteral,
    fields: used,
    coverage: coverage
  };
}

// 关键词高亮：先把文本转义，再把同样转义过的关键词做成正则，只插入 <mark>。
// 多词（中英文混合）逐词高亮；HTML 特殊字符与正则元字符都进不了 HTML 结构。
function highlightMatch(text, query) {
  const safe = escapeHtml(text == null ? '' : String(text));
  const q = searchQueryOf(query);
  if (!q.raw) return safe;
  const terms = [q.raw];
  q.tokens.forEach(function (t) {
    if (t && t !== q.raw && terms.indexOf(t) === -1) terms.push(t);
  });
  // 别名命中的原文也要高亮：用户搜 ROS2 时，“ROS 2” 才是真正命中的文字
  (q.variants || []).slice(0, 4).forEach(function (v) {
    if (v && terms.indexOf(v) === -1) terms.push(v);
  });
  const patterns = terms.slice(0, SEARCH_TOKEN_MAX + 5).map(function (t) {
    return escapeHtml(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).filter(Boolean).sort(function (a, b) { return b.length - a.length; });
  if (!patterns.length) return safe;
  try {
    return safe.replace(new RegExp('(' + patterns.join('|') + ')', 'gi'),
      '<mark class="search-hit">$1</mark>');
  } catch (e) {
    return safe;
  }
}

// 命中上下文片段：只截取命中附近的小窗口再清洗 Markdown，
// 不在每次输入时解析整篇正文；输出统一走 highlightMatch 转义。
function makeSearchSnippet(text, query, source, maxLen) {
  const q = searchQueryOf(query);
  const raw = String(text == null ? '' : text);
  if (!raw || !q.raw) return null;
  const lower = raw.toLowerCase();
  const candidates = [q.raw].concat(q.tokens).concat((q.variants || []).slice(0, 4));
  let needle = '', idx = -1;
  for (let i = 0; i < candidates.length; i++) {
    if (!candidates[i]) continue;
    const at = lower.indexOf(candidates[i]);
    if (at !== -1 && (idx === -1 || at < idx)) { idx = at; needle = candidates[i]; }
  }
  if (idx === -1) return null;
  const start = Math.max(0, idx - 36);
  const end = Math.min(raw.length, idx + needle.length + 84);
  let piece = raw.slice(start, end)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\|/g, ' ')
    .replace(/[#>*`_~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cap = maxLen || SEARCH_SNIPPET_MAX;
  if (piece.length > cap) piece = piece.slice(0, cap);
  return {
    text: piece,
    source: source || '',
    count: countSearchHits(lower, q.raw) || countSearchHits(lower, needle),
    html: (start > 0 ? '…' : '') + highlightMatch(piece, q) + (end < raw.length ? '…' : '')
  };
}

// 通用实时搜索绑定：
//   1) 防抖，避免每次敲键就重建整页 DOM
//   2) 中文输入法组合期间不重绘（否则候选框会被打断）
//   3) 重绘后自动恢复焦点与光标位置
function bindLiveSearch(inputId, applyValue, delay) {
  const input = document.getElementById(inputId);
  if (!input || input.dataset.liveSearch === '1') return;
  input.dataset.liveSearch = '1';

  let composing = false;
  let timer = null;

  function commit() {
    if (document.getElementById(inputId) !== input) return;
    const val = input.value;
    const selStart = input.selectionStart;
    const selEnd = input.selectionEnd;
    applyValue(val);
    const next = document.getElementById(inputId);
    if (next && next !== input) {
      // 重绘会销毁旧输入框，必须给新输入框重新绑定，否则后续输入不再生效
      bindLiveSearch(inputId, applyValue, delay);
      next.focus();
      try { next.setSelectionRange(selStart, selEnd); } catch (e) {}
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(commit, delay || 180);
  }

  input.addEventListener('compositionstart', function () { composing = true; });
  input.addEventListener('compositionend', function () {
    composing = false;
    schedule();
  });
  input.addEventListener('input', function () {
    if (composing) return;
    schedule();
  });
  input.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') {
      clearTimeout(timer);
      commit();
    }
  });
}

// ============================================
// 按需加载：数据脚本 + 代码高亮
// ============================================
// 数据脚本体积较大（课程 382KB / 代码库 380KB / 笔记 101KB / 论文 41KB），
// 只在访问对应路由时加载；首页只需要 data.js。
const DATA_FILES = {
  courses: ['js/courses.js'],
  // note-slugs.js 由 gen_notes_pages.js 生成，用于跳转预渲染静态页
  notes: ['js/course-notes.js', 'js/note-slugs.js'],
  papers: ['js/papers.js'],
  codefiles: ['js/codefiles.js']
};
const DATA_GLOBALS = {
  courses: 'COURSES',
  notes: 'COURSE_NOTES',
  papers: 'PAPERS',
  codefiles: 'CODE_LIBS'
};
const _dataPromises = {};
const _dataFailures = {};   // key -> 加载失败次数（>0 时重试用带 cache-buster 的 URL）
let _routeToken = 0;
let _techModel = null;      // 技术导航当前模型（只用于只读进度填充与动态标题）
let _techModelSig = '';     // 该模型构建时的文章指纹，缓存复用前必须与当前文章一致

// 顶层 const 不会挂到 window 上，用 eval 检测同名全局绑定是否存在
function dataReady(key) {
  try {
    return eval('typeof ' + DATA_GLOBALS[key]) !== 'undefined';
  } catch (e) {
    return false;
  }
}

function injectScriptTag(src) {
  return new Promise(function (resolve, reject) {
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = function () { resolve(); };
    s.onerror = function () { reject(new Error('加载失败: ' + src)); };
    document.head.appendChild(s);
  });
}

function loadScriptOnce(src) {
  // M4B-1：index.html 的路由感知早期加载可能已经在拉取同一脚本，直接复用其 Promise。
  const earlyMap = typeof window !== 'undefined' ? window.__m4b1EarlyScripts : null;
  const early = earlyMap && earlyMap[src];
  if (early) {
    return early.then(function () {}, function () {
      if (earlyMap[src] === early) delete earlyMap[src];
      return injectScriptTag(src);   // 早期加载失败：按需调用做一次有界重试
    });
  }
  return injectScriptTag(src);
}

// M4B-1：按需资源装载（同一资源并发加载复用同一个 Promise；失败清除 Promise 允许有界重试）
let _markdownLibsPromise = null;
function loadMarkdownLibs() {
  if (typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined') {
    installPurifyHooks();
    return Promise.resolve(true);
  }
  if (_markdownLibsPromise) return _markdownLibsPromise;
  const jobs = [];
  if (typeof marked === 'undefined') {
    jobs.push(loadScriptOnce('vendor/marked.min.js').catch(function (err) {
      console.warn('Markdown 解析库加载失败:', err && err.message);
      return null;
    }));
  }
  if (typeof DOMPurify === 'undefined') {
    jobs.push(loadScriptOnce('vendor/purify.min.js').catch(function (err) {
      console.warn('净化库加载失败:', err && err.message);
      return null;
    }));
  }
  _markdownLibsPromise = Promise.all(jobs).then(function () {
    const ok = typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined';
    if (ok) installPurifyHooks();
    else _markdownLibsPromise = null;
    return ok;
  });
  return _markdownLibsPromise;
}

let _postPagesPromise = null;
function loadPostPages() {
  if (typeof POST_PAGES !== 'undefined') return Promise.resolve(true);
  if (_postPagesPromise) return _postPagesPromise;
  _postPagesPromise = loadScriptOnce('js/post-slugs.js').then(function () {
    const ok = typeof POST_PAGES !== 'undefined';
    if (!ok) _postPagesPromise = null;
    return ok;
  }).catch(function (err) {
    console.warn('静态文章映射加载失败（canonical 回退站点根）:', err && err.message);
    _postPagesPromise = null;
    return false;
  });
  return _postPagesPromise;
}

let _projectsPromise = null;
function loadProjects() {
  if (typeof PROJECTS !== 'undefined') return Promise.resolve(true);
  if (_projectsPromise) return _projectsPromise;
  _projectsPromise = loadScriptOnce('js/projects.js').then(function () {
    const ok = typeof PROJECTS !== 'undefined';
    if (!ok) _projectsPromise = null;
    return ok;
  }).catch(function (err) {
    console.warn('项目数据加载失败:', err && err.message);
    _projectsPromise = null;
    return false;
  });
  return _projectsPromise;
}

let _relatedPromise = null;
function loadRelated() {
  if (typeof Related !== 'undefined') return Promise.resolve(true);
  if (_relatedPromise) return _relatedPromise;
  _relatedPromise = loadScriptOnce('js/related.js').then(function () {
    const ok = typeof Related !== 'undefined';
    if (!ok) _relatedPromise = null;
    return ok;
  }).catch(function (err) {
    console.warn('相关推荐模块加载失败:', err && err.message);
    _relatedPromise = null;
    return false;
  });
  return _relatedPromise;
}

let _searchDiscoveryPromise = null;
let _searchDiscoveryState = 'idle';   // idle | loading | ready | error
let _searchDiscoveryAttempts = 0;
const SEARCH_DISCOVERY_MAX_ATTEMPTS = 2;
function loadSearchDiscovery() {
  if (searchDiscoveryApi()) {
    _searchDiscoveryState = 'ready';
    return Promise.resolve(true);
  }
  if (_searchDiscoveryState === 'loading' && _searchDiscoveryPromise) return _searchDiscoveryPromise;
  if (_searchDiscoveryState === 'error' || _searchDiscoveryAttempts >= SEARCH_DISCOVERY_MAX_ATTEMPTS) {
    return Promise.resolve(false);
  }
  _searchDiscoveryAttempts++;
  _searchDiscoveryState = 'loading';
  _searchDiscoveryPromise = loadScriptOnce('js/search-discovery.js').then(function () {
    const ok = !!searchDiscoveryApi();
    _searchDiscoveryState = ok ? 'ready' : 'error';
    if (!ok) _searchDiscoveryPromise = null;
    return ok;
  }).catch(function (err) {
    console.warn('搜索发现索引脚本加载失败（可重试）:', err && err.message);
    _searchDiscoveryState = _searchDiscoveryAttempts < SEARCH_DISCOVERY_MAX_ATTEMPTS ? 'idle' : 'error';
    _searchDiscoveryPromise = null;
    return false;
  });
  return _searchDiscoveryPromise;
}

// Batch 9C-1A：机器人演示脚本按需加载（数学模块 → UI 模块，顺序注入）。
// 与 learning-stats 相同：缓存加载 Promise；失败清除以便重试，不阻塞首屏。
let _robotLabPromise = null;
function loadRobotLab() {
  if (window.RobotKinematics && window.RobotDemo) return Promise.resolve(true);
  if (_robotLabPromise) return _robotLabPromise;
  _robotLabPromise = loadScriptOnce('js/robot-kinematics.js')
    .then(function () { return loadScriptOnce('js/robot-demo.js'); })
    .then(function () {
      const ok = !!(window.RobotKinematics && window.RobotDemo);
      if (!ok) _robotLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('机器人演示脚本加载失败:', err && err.message);
      _robotLabPromise = null;
      return false;
    });
  return _robotLabPromise;
}

// Batch 9C-1B：PID 实验室脚本按需加载（数学模块 → UI 模块，顺序注入）。
// 与 loadRobotLab 相同契约：缓存 Promise；失败清除以便重试，不阻塞首屏。
let _pidLabPromise = null;
function loadPidLab() {
  if (window.PidSimulation && window.PidDemo) return Promise.resolve(true);
  if (_pidLabPromise) return _pidLabPromise;
  _pidLabPromise = loadScriptOnce('js/pid-simulation.js')
    .then(function () { return loadScriptOnce('js/pid-demo.js'); })
    .then(function () {
      const ok = !!(window.PidSimulation && window.PidDemo);
      if (!ok) _pidLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('PID 演示脚本加载失败:', err && err.message);
      _pidLabPromise = null;
      return false;
    });
  return _pidLabPromise;
}

// M3A：技术导航模块按需加载（只含编排与渲染，不复制文章库）。
// 与实验脚本相同契约：缓存 Promise；失败清除以便重试，不阻塞首屏。
let _techNavPromise = null;
function loadTechNav() {
  if (window.TechNavigation) return Promise.resolve(true);
  if (_techNavPromise) return _techNavPromise;
  _techNavPromise = loadScriptOnce('js/tech-navigation.js')
    .then(function () {
      const ok = !!window.TechNavigation;
      if (!ok) _techNavPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('技术导航脚本加载失败:', err && err.message);
      _techNavPromise = null;
      return false;
    });
  return _techNavPromise;
}

// M3B：搜索侧的技术导航懒加载。失败只降级为"技术入口暂不可用"，不阻塞四类搜索；
// 失败后本会话内不再反复请求，避免每次输入都打一次坏链接。
function loadTechNavForSearch() {
  if (typeof TechNavigation !== 'undefined' && TechNavigation) {
    _techNavState = 'ready';
    return Promise.resolve(true);
  }
  if (_techNavState === 'error') return Promise.resolve(false);
  if (_techNavState === 'ready') return Promise.resolve(true);
  _techNavState = 'loading';
  return loadTechNav().then(function (ok) {
    _techNavState = ok ? 'ready' : 'error';
    return ok;
  }, function () {
    _techNavState = 'error';
    return false;
  });
}

// M3C-3：学习进度纯计算模块按需加载（不读写数据库，不访问 DOM）。
let _learningProgressPromise = null;
function loadLearningProgress() {
  if (typeof window !== 'undefined' && window.LearningProgress) return Promise.resolve(window.LearningProgress);
  if (_learningProgressPromise) return _learningProgressPromise;
  _learningProgressPromise = loadScriptOnce('js/learning-progress.js').then(function () {
    const lp = (typeof window !== 'undefined' && window.LearningProgress) ? window.LearningProgress : null;
    if (!lp) _learningProgressPromise = null;
    return lp;
  }).catch(function (err) {
    console.warn('学习进度脚本加载失败:', err && err.message);
    _learningProgressPromise = null;
    return null;
  });
  return _learningProgressPromise;
}

// Batch 9C-1C：OEE 实验室脚本按需加载（数学模块 → UI 模块，顺序注入）。
// 与 loadRobotLab/loadPidLab 相同契约：缓存 Promise；失败清除以便重试，不阻塞首屏。
let _oeeLabPromise = null;
function loadOeeLab() {
  if (window.OeeCalculation && window.OeeDemo) return Promise.resolve(true);
  if (_oeeLabPromise) return _oeeLabPromise;
  _oeeLabPromise = loadScriptOnce('js/oee-calculation.js')
    .then(function () { return loadScriptOnce('js/oee-demo.js'); })
    .then(function () {
      const ok = !!(window.OeeCalculation && window.OeeDemo);
      if (!ok) _oeeLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('OEE 演示脚本加载失败:', err && err.message);
      _oeeLabPromise = null;
      return false;
    });
  return _oeeLabPromise;
}

// Batch 9C-2A：SPC 实验室脚本按需加载（数学模块 → UI 模块，顺序注入）。
// 与 loadRobotLab/loadPidLab/loadOeeLab 相同契约：缓存 Promise；失败清除以便重试。
let _spcLabPromise = null;
function loadSpcLab() {
  if (window.SpcCalculation && window.SpcDemo) return Promise.resolve(true);
  if (_spcLabPromise) return _spcLabPromise;
  _spcLabPromise = loadScriptOnce('js/spc-calculation.js')
    .then(function () { return loadScriptOnce('js/spc-demo.js'); })
    .then(function () {
      const ok = !!(window.SpcCalculation && window.SpcDemo);
      if (!ok) _spcLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('SPC 演示脚本加载失败:', err && err.message);
      _spcLabPromise = null;
      return false;
    });
  return _spcLabPromise;
}

// Batch 9C-2B：卡尔曼滤波实验室脚本按需加载（数学模块 → UI 模块，顺序注入）。
let _kalmanLabPromise = null;
function loadKalmanLab() {
  if (window.KalmanCalculation && window.KalmanDemo) return Promise.resolve(true);
  if (_kalmanLabPromise) return _kalmanLabPromise;
  _kalmanLabPromise = loadScriptOnce('js/kalman-calculation.js')
    .then(function () { return loadScriptOnce('js/kalman-demo.js'); })
    .then(function () {
      const ok = !!(window.KalmanCalculation && window.KalmanDemo);
      if (!ok) _kalmanLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('卡尔曼演示脚本加载失败:', err && err.message);
      _kalmanLabPromise = null;
      return false;
    });
  return _kalmanLabPromise;
}

// Batch 9C-2C：路径规划实验室脚本按需加载（纯计算模块 → UI 模块，顺序注入）。
// 与既有实验相同的契约：缓存 Promise；失败清除以便重试，不阻塞首屏。
let _pathPlanningLabPromise = null;
function loadPathPlanningLab() {
  if (window.PathPlanning && window.PathPlanningDemo) return Promise.resolve(true);
  if (_pathPlanningLabPromise) return _pathPlanningLabPromise;
  _pathPlanningLabPromise = loadScriptOnce('js/path-planning.js')
    .then(function () { return loadScriptOnce('js/path-planning-demo.js'); })
    .then(function () {
      const ok = !!(window.PathPlanning && window.PathPlanningDemo);
      if (!ok) _pathPlanningLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('路径规划演示脚本加载失败:', err && err.message);
      _pathPlanningLabPromise = null;
      return false;
    });
  return _pathPlanningLabPromise;
}

// Batch 9C-2D：梯形与 S 曲线运动轨迹规划实验室脚本按需加载。
let _motionProfileLabPromise = null;
function loadMotionProfileLab() {
  if (window.MotionProfile && window.MotionProfileDemo) return Promise.resolve(true);
  if (_motionProfileLabPromise) return _motionProfileLabPromise;
  _motionProfileLabPromise = loadScriptOnce('js/motion-profile.js')
    .then(function () { return loadScriptOnce('js/motion-profile-demo.js'); })
    .then(function () {
      const ok = !!(window.MotionProfile && window.MotionProfileDemo);
      if (!ok) _motionProfileLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('运动轨迹规划演示脚本加载失败:', err && err.message);
      _motionProfileLabPromise = null;
      return false;
    });
  return _motionProfileLabPromise;
}

// Batch 9C-2E：AGV/RGV 动态调度实验室脚本按需加载。
let _agvSchedulingLabPromise = null;
function loadAgvSchedulingLab() {
  if (window.AgvScheduling && window.AgvSchedulingDemo) return Promise.resolve(true);
  if (_agvSchedulingLabPromise) return _agvSchedulingLabPromise;
  _agvSchedulingLabPromise = loadScriptOnce('js/agv-scheduling.js')
    .then(function () { return loadScriptOnce('js/agv-scheduling-demo.js'); })
    .then(function () {
      const ok = !!(window.AgvScheduling && window.AgvSchedulingDemo);
      if (!ok) _agvSchedulingLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('AGV/RGV 动态调度演示脚本加载失败:', err && err.message);
      _agvSchedulingLabPromise = null;
      return false;
    });
  return _agvSchedulingLabPromise;
}

// Batch 9C-2F：手眼标定与三维坐标变换实验室脚本按需加载。
let _handEyeLabPromise = null;
function loadHandEyeLab() {
  if (window.HandEyeCalibration && window.HandEyeCalibrationDemo) return Promise.resolve(true);
  if (_handEyeLabPromise) return _handEyeLabPromise;
  _handEyeLabPromise = loadScriptOnce('js/hand-eye-calibration.js')
    .then(function () { return loadScriptOnce('js/hand-eye-calibration-demo.js'); })
    .then(function () {
      const ok = !!(window.HandEyeCalibration && window.HandEyeCalibrationDemo);
      if (!ok) _handEyeLabPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('手眼标定演示脚本加载失败:', err && err.message);
      _handEyeLabPromise = null;
      return false;
    });
  return _handEyeLabPromise;
}

// Batch 9B-2：内容引用契约 / 反向索引 / 知识图谱 —— 全部按需加载，绝不成为首页首屏前置条件。
// 与 loadRobotLab/loadPidLab/loadOeeLab 相同契约：缓存 Promise；失败清除以便重试。
let _contentLinksPromise = null;
let _contentLinksRegistered = false;
let _contentLinksIndex = null;
let _contentLinksIndexPromise = null;
let _contentLinksRefreshAttempted = false;
let _versionProbePromise = null;
let _versionProbeAttempts = 0;
let _versionProbeTimer = null;
let _versionRetryTimer = null;
let _versionReloadScheduled = false;
let _onlineRecheckCount = 0;
const _unresolvedPostIds = Object.create(null);

// 文章集合指纹（FNV-1a 32 位），必须与 scripts/content_links.py 的 fnv1a32 逐位一致。
// 用于检测「旧图谱 + 新 POSTS」「旧 POSTS + 新图谱」这类跨版本混用。
function fingerprintPosts(posts) {
  const text = (posts || []).map(function (p) { return p.id; }).sort().join('\n');
  let h = 0x811C9DC5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8);
}

function computePostFingerprint() {
  return fingerprintPosts((typeof POSTS !== 'undefined') ? POSTS : []);
}

// 索引与当前 POSTS 的关系：
//   same        —— 文章集合一致，可直接使用
//   index-stale —— 索引缺少当前 POSTS 的文章（旧图谱 + 新正文/POSTS）
//   index-ahead —— 索引含当前 POSTS 没有的文章（旧 POSTS + 新正文/新索引）
//   diverged    —— 两边互有对方没有的文章，无法判定新旧
function contentLinksRelation(idx) {
  if (!idx || !Array.isArray(idx.nodes)) return 'missing';
  const posts = (typeof POSTS !== 'undefined') ? POSTS : [];
  const postIds = new Set(posts.map(function (p) { return p.id; }));
  const indexIds = new Set();
  idx.nodes.forEach(function (n) { if (n && n.type === 'post') indexIds.add(n.refId); });
  let postsOnly = 0, indexOnly = 0;
  postIds.forEach(function (id) { if (!indexIds.has(id)) postsOnly++; });
  indexIds.forEach(function (id) { if (!postIds.has(id)) indexOnly++; });
  if (postsOnly && indexOnly) return 'diverged';
  if (postsOnly) return 'index-stale';
  if (indexOnly) return 'index-ahead';
  return 'same';
}

// 索引换代：解析环境变了，渲染缓存必须失效；不无条件清空 SW/浏览器缓存。
function adoptContentLinksIndex(idx) {
  _contentLinksIndex = idx;
  _renderEpoch++;
  _renderMarkdownCache.clear();
}

// 旧 POSTS + 新索引：当前页面的元数据比部署版本旧，单次受控刷新换取一致版本。
// 只在索引重取/部署版本确认之后调用；离线、存储不可用、已尝试过都不刷新。
// 同一文档由 _versionReloadScheduled 保证最多安排一次；跨文档由 sessionStorage 防循环。
function scheduleVersionReload(sig) {
  if (_versionReloadScheduled) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (typeof location === 'undefined' || typeof location.reload !== 'function') return false;
  const key = 'm2c-version-reload';
  const value = String(sig || '?') + ':' + computePostFingerprint();
  try {
    if (sessionStorage.getItem(key) === value) return false;
    sessionStorage.setItem(key, value);
  } catch (e) { return false; }   // 无 sessionStorage：宁可不刷新，也不冒循环风险
  _versionReloadScheduled = true;
  setTimeout(function () { location.reload(); }, 0);
  return true;
}

function normalizeContentLinksIndex(j) {
  if (!j || j.schemaVersion !== 1 || !Array.isArray(j.nodes)) throw new Error('索引格式无效');
  j._byKey = Object.create(null);
  j.nodes.forEach(function (n) { j._byKey[n.key] = n; });
  return j;
}

function parsePostsSource(text) {
  // data.js 是本站同源、受信任的构建产物；这里只取出 POSTS 数组做版本探测。
  const fn = new Function(String(text) + '\nreturn (typeof POSTS !== "undefined") ? POSTS : null;');
  const posts = fn();
  if (!Array.isArray(posts)) throw new Error('POSTS 格式无效');
  return posts;
}

function hasUnresolvedPosts() {
  return Object.keys(_unresolvedPostIds).length > 0;
}

// 正文出现无法解析的 post 引用：登记目标，异步做一次有界版本确认。
// 不在渲染路径里发请求；真实不存在的目标只会得到“无新版本”的结论。
function noteUnresolvedPost(id) {
  _unresolvedPostIds[id] = true;
  if (_versionProbeTimer) return;
  _versionProbeTimer = setTimeout(function () {
    _versionProbeTimer = null;
    probeDeploymentVersion('unresolved');
  }, 0);
  if (!_versionRetryTimer) {
    // 长时间停留的旧页面：部署可能在页面打开后才更新，再给一次有界确认（只一次）。
    _versionRetryTimer = setTimeout(function () {
      _versionRetryTimer = null;
      if (hasUnresolvedPosts()) probeDeploymentVersion('retry');
    }, 15000);
  }
}

// 版本确认：同时看部署端 data.js（文章权威）与 content-links.json（图谱）。
//   - 部署端 POSTS 与当前不同，且确实包含正文里缺失的目标 → 当前元数据过期，受控刷新一次。
//   - 部署端 POSTS 与当前相同且没有目标 → 真实不存在，保留错误提示，不刷新。
//   - 仅索引超前但部署端 POSTS 未变 → 陈旧索引误判，不刷新（交给重取后的关系判定）。
//   - 离线/网络失败 → 只记录待确认，等 online 再重试，绝不刷新。
function probeDeploymentVersion(reason) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(null);
  if (_versionReloadScheduled) return Promise.resolve(null);
  if (_versionProbePromise) return _versionProbePromise;
  if (_versionProbeAttempts >= 3) return Promise.resolve(null);
  if (typeof fetch !== 'function') return Promise.resolve(null);
  _versionProbeAttempts++;
  const stamp = computePostFingerprint();
  const dataUrl = 'js/data.js?m2c=' + stamp + '&probe=' + _versionProbeAttempts;
  const indexUrl = 'data/content-links.json?m2c=' + stamp + '&probe=' + _versionProbeAttempts;
  _versionProbePromise = Promise.all([
    fetch(dataUrl, { cache: 'reload' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(parsePostsSource)
      .catch(function () { return null; }),
    fetch(indexUrl, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(normalizeContentLinksIndex)
      .catch(function () { return null; })
  ]).then(function (res) {
    const remotePosts = res[0];
    const remoteIndex = res[1];
    if (!remotePosts) return null;
    const remoteFp = fingerprintPosts(remotePosts);
    const currentFp = computePostFingerprint();
    const currentIds = new Set(((typeof POSTS !== 'undefined') ? POSTS : []).map(function (p) { return p.id; }));
    const remoteIds = new Set(remotePosts.map(function (p) { return p.id; }));
    // 只有索引与其 POSTS 指纹自洽时才采纳，避免把半套部署当成新版本。
    if (remoteIndex && remoteIndex.postFingerprint === remoteFp &&
        (!_contentLinksIndex || _contentLinksIndex.postFingerprint !== remoteFp)) {
      adoptContentLinksIndex(remoteIndex);
    }
    if (remoteFp === currentFp) return false;
    const unresolvedTargetExists = Object.keys(_unresolvedPostIds).some(function (id) {
      return remoteIds.has(id);
    });
    const deploymentHasNewPosts = remotePosts.some(function (p) { return !currentIds.has(p.id); });
    // 有明确缺失目标时，必须确认部署端真的有它；仅索引超前时，必须确认部署端文章集合确实更新。
    const confirmed = reason === 'index-ahead' ? deploymentHasNewPosts : unresolvedTargetExists;
    if (confirmed) {
      scheduleVersionReload(remoteFp);
      return true;
    }
    return false;
  }).catch(function () {
    return null;
  }).then(function (result) {
    _versionProbePromise = null;
    return result;
  });
  return _versionProbePromise;
}

function confirmIndexAhead(idx) {
  if (contentLinksRelation(idx) !== 'index-ahead') return Promise.resolve(false);
  // 先完成重取；重取后仍超前，才向部署端确认 POSTS 是否真的更新，再决定刷新。
  return probeDeploymentVersion('index-ahead');
}

// 单次带版本参数的索引重取：绕过浏览器 HTTP 缓存与 SW 旧运行期副本。
// 关键顺序：先重取并采纳索引，再判定关系；只有“重取后仍 index-ahead 且部署端
// POSTS 确认更新”才安排刷新。重取后已一致（same）绝不刷新。
function refreshContentLinksIndex(original) {
  if (_contentLinksRefreshAttempted || typeof fetch !== 'function') return Promise.resolve(original);
  _contentLinksRefreshAttempted = true;
  const url = 'data/content-links.json?m2c=' + computePostFingerprint();
  return fetch(url, { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (j) {
      normalizeContentLinksIndex(j);
      adoptContentLinksIndex(j);
      if (contentLinksRelation(j) === 'index-ahead') {
        return confirmIndexAhead(j).then(function () { return j; });
      }
      return j;
    })
    .catch(function () { return original; });
}

// WikiLink 目标解析：文章引用以当前权威 POSTS 中的稳定 ID 为准。
// 旧图谱（索引）不得否定 POSTS 中真实存在的文章；POSTS 中没有的 post 目标
// 一律判定不存在（不拿陈旧图谱“补”出不存在的文章）。论文/lab/课程等非文章
// 引用仍走构建索引，保持既有兼容。
function resolveWikiLinkTarget(key) {
  key = String(key);
  if (key.slice(0, 5) === 'post:') {
    const id = key.slice(5);
    const posts = (typeof POSTS !== 'undefined') ? POSTS : [];
    for (let i = 0; i < posts.length; i++) if (posts[i].id === id) return { title: posts[i].title };
    // 当前 POSTS 中没有：可能是正文/部署已更新而页面元数据仍旧，做一次有界确认。
    noteUnresolvedPost(id);
    return null;
  }
  if (_contentLinksIndex && _contentLinksIndex._byKey) {
    const n = _contentLinksIndex._byKey[key];
    return n ? { title: n.title } : null;
  }
  return null;
}

function ensureContentLinks() {
  if (_contentLinksRegistered) return Promise.resolve(true);
  if (_contentLinksPromise) return _contentLinksPromise;
  // M4B-1：marked/purify 与 content-links 并行拉取，避免慢网络下串行等待多一个 RTT
  const libsJob = loadMarkdownLibs();
  const linksJob = (typeof window.ContentLinks !== 'undefined')
    ? Promise.resolve(true)
    : loadScriptOnce('js/content-links.js').then(function () { return true; }).catch(function (err) {
      console.warn('WikiLink 契约脚本加载失败（正文按原文降级显示）:', err && err.message);
      return false;
    });
  _contentLinksPromise = Promise.all([libsJob, linksJob]).then(function (res) {
    if (!res[0] || !res[1] || !window.ContentLinks || typeof marked === 'undefined') {
      _contentLinksPromise = null;
      return false;
    }
    marked.use(window.ContentLinks.markedExtension(resolveWikiLinkTarget));
    _contentLinksRegistered = true;
    // 注册前渲染的缓存可能把 WikiLink 当普通文本，失效重算（有界 FIFO，代价很小）
    _renderEpoch++;
    _renderMarkdownCache.clear();
    return true;
  }).catch(function (err) {
    console.warn('WikiLink 契约脚本加载失败（正文按原文降级显示）:', err && err.message);
    _contentLinksPromise = null;
    return false;
  });
  return _contentLinksPromise;
}

// 构建期引用索引（data/content-links.json）：反向链接与图谱共用一次 fetch。
// 缺失/损坏 → 返回 null，调用方局部降级，不阻塞正文。
function loadContentLinksIndex() {
  if (_contentLinksIndex) return Promise.resolve(_contentLinksIndex);
  if (_contentLinksIndexPromise) return _contentLinksIndexPromise;
  // 防御：无 fetch 的环境（旧浏览器 / jsdom 测试）按索引缺失降级，不抛错阻塞路由
  if (typeof fetch !== 'function') return Promise.resolve(null);
  _contentLinksIndexPromise = fetch('data/content-links.json')
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (j) {
      normalizeContentLinksIndex(j);
      adoptContentLinksIndex(j);
      const relation = contentLinksRelation(j);
      // 先重取再判定；这里绝不直接刷新。索引陈旧（旧图谱+新 POSTS）只重取，
      // 重取后仍不一致也不会刷新（POSTS 才是文章权威）。
      if (relation === 'index-ahead' || relation === 'index-stale' || relation === 'diverged') {
        return refreshContentLinksIndex(j);
      }
      return j;
    })
    .catch(function (err) {
      console.warn('内容引用索引加载失败:', err && err.message);
      _contentLinksIndexPromise = null;
      return null;
    });
  return _contentLinksIndexPromise;
}

// 离线期间形成的版本矛盾：恢复联网后做一次有界复核（先重取索引，再确认部署 POSTS）。
// 不依赖用户手动刷新页面；已有明确目标时必须在部署端确认存在才允许刷新。
// M2C-R2：复核额度只在“确实存在版本矛盾、真的要复核”时才扣减 —— 先做全部资格检查，
// 再累加 _onlineRecheckCount，避免无异常的断网抖动把两次额度白耗掉，
// 导致真正出现新文章引用时已经没有复核机会。
function recheckVersionAfterOnline() {
  if (_versionReloadScheduled) return;
  if (_onlineRecheckCount >= 2) return;   // 网络反复抖动也只复核两次，避免请求环
  const relation = _contentLinksIndex ? contentLinksRelation(_contentLinksIndex) : 'missing';
  // 没有未解析引用、索引也没有超前：本次重连无版本矛盾，不消耗额度。
  if (!hasUnresolvedPosts() && relation !== 'index-ahead') return;
  if (_versionProbeAttempts >= 3) return;
  _onlineRecheckCount++;                  // 资格检查全部通过、即将真正复核时才计数
  _contentLinksRefreshAttempted = false;
  _versionProbePromise = null;
  const base = _contentLinksIndex;
  const afterRefresh = function () {
    if (hasUnresolvedPosts()) probeDeploymentVersion('online');
  };
  if (base) refreshContentLinksIndex(base).then(afterRefresh, afterRefresh);
  else afterRefresh();
}

if (typeof window !== 'undefined' && !window._m2cVersionRecoveryWired) {
  window._m2cVersionRecoveryWired = true;
  window.addEventListener('online', function () { recheckVersionAfterOnline(); });
  // 长时间停留/切回前台：只做版本确认，不重取整页；次数由 probe 统一限界。
  window.addEventListener('focus', function () {
    if (hasUnresolvedPosts()) probeDeploymentVersion('focus');
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && hasUnresolvedPosts()) {
        probeDeploymentVersion('visible');
      }
    });
  }
}

let _graphPromise = null;
function loadKnowledgeGraph() {
  if (window.KnowledgeGraph && window.GraphDemo) return Promise.resolve(true);
  if (_graphPromise) return _graphPromise;
  _graphPromise = loadScriptOnce('js/knowledge-graph.js')
    .then(function () { return loadScriptOnce('js/graph-demo.js'); })
    .then(function () {
      const ok = !!(window.KnowledgeGraph && window.GraphDemo);
      if (!ok) _graphPromise = null;
      return ok;
    })
    .catch(function (err) {
      console.warn('知识图谱脚本加载失败:', err && err.message);
      _graphPromise = null;
      return false;
    });
  return _graphPromise;
}

// Batch 9B-2：详情页「引用本文的内容」槽位（与 related-reading 完全分离；
// 只展示构建索引里的真实显式引用，绝不掺入算法推荐或个人收藏）。
function backlinksSlotHtml(type, refId) {
  return '<section class="backlinks" data-backlinks="' + escapeHtml(type + ':' + refId) +
    '" aria-label="引用本文的内容" hidden></section>';
}

function backlinksApply() {
  const slots = document.querySelectorAll('[data-backlinks]');
  if (!slots.length) return;
  const token = _routeToken;
  loadContentLinksIndex().then(function (idx) {
    if (token !== _routeToken || !idx) return;   // 路由已切走 / 索引缺失：保持隐藏（局部降级）
    const labels = (window.Related && Related.TYPE_LABELS) || {};
    slots.forEach(function (slot) {
      if (!slot.isConnected) return;
      const key = slot.getAttribute('data-backlinks');
      const sources = (idx.byTarget && idx.byTarget[key]) || [];
      if (!sources.length) return;               // 无反向引用：合理隐藏
      const viaMap = Object.create(null);
      (idx.explicit || []).forEach(function (e) { if (e.target === key) viaMap[e.source] = e.via; });
      const items = sources.map(function (sk) {
        const n = idx._byKey[sk];
        if (!n || !n.href) return '';
        const via = viaMap[sk] === 'wikilink' ? 'WikiLink' : '正文链接';
        return '<li class="backlink-item"><a href="' + escapeHtml(n.href) + '">' + escapeHtml(n.title) + '</a>' +
          '<span class="backlink-meta">' + escapeHtml(labels[n.type] || n.type) + ' · ' + via + '</span></li>';
      }).filter(Boolean).join('');
      if (!items) return;
      slot.innerHTML = '<h3 class="backlinks-title">🔗 引用本文的内容</h3>' +
        '<ul class="backlinks-list">' + items + '</ul>';
      slot.hidden = false;
    });
  });
}

// Batch 9B-2：#/graph 外壳与初始化（脚本与索引都到齐才挂载；任一失败明确降级）
function renderGraphShell() {
  return '<h1 class="page-title">🕸️ 知识图谱</h1>' +
    '<p class="page-desc">全站内容节点与关系：显式引用（有向）· 同系列 · 推断关联（算法推荐，非正文引用）。全部本地计算，无后端。</p>' +
    '<div id="graphRoot" class="graph-root" aria-busy="true"><div class="graph-loading" role="status">正在加载图谱数据…</div></div>';
}

function initGraphPage(token) {
  const loadStart = performance.now();
  Promise.all([loadKnowledgeGraph(), loadContentLinksIndex(), loadRelated()]).then(function (res) {
    if (token !== _routeToken) return;
    const root = document.getElementById('graphRoot');
    if (!root || !root.isConnected) return;
    root.setAttribute('aria-busy', 'false');
    const ok = res[0], idx = res[1], relatedOk = res[2] && typeof Related !== 'undefined';
    if (!ok || !idx || !relatedOk) {
      root.innerHTML = '<div class="graph-degraded" role="alert">' +
        escapeHtml(!ok ? '图谱脚本加载失败。' : (!idx ? '内容引用索引缺失或加载失败。' : '推荐算法模块未就绪。')) +
        ' 图谱暂不可用，站点其他功能不受影响。</div>';
      return;
    }
    window.GraphDemo.mount(root, idx, {
      Related: window.Related,
      isCurrent: function () { return token === _routeToken; }
    });
    if (window.__graphPerf) window.__graphPerf.loadMs = Math.round(performance.now() - loadStart);
  });
}

// M3C-2：九个交互实验室的展示元数据。导航文案保持既有契约；
// concept 只用于学习资源区的"可配合学习"说明，不参与任何数值计算。
const LAB_LEARNING_DEFS = [
  { slug: 'robot-2r', short: '二连杆运动学', title: '二连杆机器人运动学', concept: '平面 2R 正逆运动学、肘上/肘下分支与工作空间边界' },
  { slug: 'pid-control', short: 'PID 控制', title: 'PID 控制系统', concept: 'P/PI/PID 阶跃响应、饱和与积分抗饱和、时域指标' },
  { slug: 'oee-analysis', short: 'OEE 分析', title: 'OEE 生产效率分析', concept: 'A/P/Q 统一口径、时间损失分解与改善情景' },
  { slug: 'spc-analysis', short: 'SPC 分析', title: 'SPC 统计过程控制', concept: 'I-MR 控制图、异常规则与 Cp/Cpk/Pp/Ppk' },
  { slug: 'kalman-filter', short: '卡尔曼滤波', title: '卡尔曼滤波与传感器融合', concept: '预测/更新、增益与协方差、位置与速度融合' },
  { slug: 'path-planning', short: '路径规划', title: 'A* 与 Dijkstra 路径规划', concept: '栅格地图、四/八邻域、搜索过程与算法对比' },
  { slug: 'motion-profile', short: '运动轨迹规划', title: '梯形与 S 曲线运动轨迹规划', concept: '三段梯形、七段 S 曲线、jerk 约束与终点残差' },
  { slug: 'agv-scheduling', short: 'AGV/RGV 调度', title: 'AGV/RGV 动态调度', concept: '有限载具池、站台互斥与调度策略对照' },
  { slug: 'hand-eye-calibration', short: '手眼标定', title: '手眼标定与三维坐标变换', concept: 'Eye-in-Hand / Eye-to-Hand、AX=XB 与可观测性' }
];

function labLearningDef(slug) {
  for (let i = 0; i < LAB_LEARNING_DEFS.length; i++) {
    if (LAB_LEARNING_DEFS[i].slug === slug) return LAB_LEARNING_DEFS[i];
  }
  return null;
}

// Batch 9C-1B：实验页顶部互链（不改动各演示模块本身；深链接保持不变）
function renderLabLinks(active) {
  const items = [['/lab', '实验列表']].concat(LAB_LEARNING_DEFS.map(function (d) {
    return ['/lab/' + d.slug, d.short];
  }));
  return '<nav class="lab-links" aria-label="实验导航">' + items.map(function (it) {
    const cur = it[0] === active ? ' aria-current="page"' : '';
    return '<a href="#' + it[0] + '"' + cur + '>' + it[1] + '</a>';
  }).join('') + '</nav>';
}

// Batch 9C-1B：#/lab 实验列表页（纯静态，无脚本依赖）
function renderLabHub() {
  return renderLabLinks('/lab') +
    '<h1 class="page-title">实验室</h1>' +
    '<p class="page-desc">无需后端的交互演示，全部在浏览器本地计算。</p>' +
    '<div class="lab-hub">' +
    '<a class="lab-hub-card" href="#/lab/robot-2r"><strong>二连杆机器人运动学</strong>' +
    '<span>平面 2R 机械臂：拖动目标求解析逆运动学，肘上/肘下分支与工作空间边界。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/pid-control"><strong>PID 控制系统</strong>' +
    '<span>一阶对象离散 PID 阶跃响应：P/PI/PID 对比、饱和与积分抗饱和、时域指标。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/oee-analysis"><strong>OEE 生产效率分析</strong>' +
    '<span>工业工程教学：A/P/Q 统一口径、多穴模具、时间损失守恒分解、A/B 改善情景。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/spc-analysis"><strong>SPC 统计过程控制</strong>' +
    '<span>质量控制教学：粘贴单列测量值，计算 I-MR 控制图、四项异常规则、Cp/Cpk/Pp/Ppk 与实测超规比例。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/kalman-filter"><strong>卡尔曼滤波与传感器融合</strong>' +
    '<span>状态估计教学：标量随机游走与位置—速度恒速模型，逐帧预测/更新、增益与协方差、位置/速度融合与测量缺失。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/path-planning"><strong>A* 与 Dijkstra 路径规划</strong>' +
    '<span>二维栅格上的全局静态规划：可编辑障碍与高代价地形、四/八邻域与穿角规则、逐步回放搜索过程、同地图算法对比。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/motion-profile"><strong>梯形与 S 曲线运动轨迹规划</strong>' +
    '<span>单轴点对点轨迹规划：三段梯形与七段加加速度有界 S 曲线对比、全退化工况、四联波形与终点残差分析。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/agv-scheduling"><strong>AGV/RGV 动态调度</strong>' +
    '<span>生产物流离散事件仿真：有限载具池与空料回收闭环、共享仓库站台互斥、三种调度策略公平对照。</span></a>' +
    '<a class="lab-hub-card" href="#/lab/hand-eye-calibration"><strong>手眼标定与三维坐标变换</strong>' +
    '<span>SE(3) 齐次变换教学：Eye-in-Hand / Eye-to-Hand 的 AX=XB 数值求解、退化与可观测性检测、独立验证误差与三维坐标系视图。</span></a>' +
    '</div>';
}

// ============================================
// M3C-2：文章 / 论文 / 实验室 / 学习路线双向学习导航
// ============================================
// 数据契约：
//   - 文章 → 论文：content-links bySource 的 paper:*（正文显式引用）
//   - 文章 → 实验室：content-links labs.byPost（正文 #/lab 链接）
//   - 论文 → 文章：content-links byTarget 的 post:*（正文显式引用）
//   - 实验室 → 文章：content-links labs.byLab（同一份正文派生索引）
//   - 系列 / 路线 / 阶段：TechNavigation 运行时模型（文章删除后自动消失）
// 算法推荐（Related）不进入以上任何分组，避免把推断关系冒充直接引用。
const LEARNING_RESOURCE_LIST_LIMIT = 5;

function learningResourcesSlotHtml(type, refId) {
  if (type !== 'post' || !refId) return '';
  return '<section class="learning-resources" data-learning-post="' + escapeHtml(String(refId)) +
    '" aria-label="文章学习资源" hidden></section>';
}

function labLearningSlotHtml(slug) {
  if (!labLearningDef(slug)) return '';
  return '<section class="lab-learning" data-lab-learning="' + escapeHtml(slug) +
    '" aria-label="实验室学习导航" hidden></section>';
}

function renderLabPageHtml(slug, demoHtml) {
  // 学习导航放在演示之后：不改变九个实验室原有的首屏布局与演示坐标，
  // 避免异步插入学习区导致演示区域位移或拖动/触摸坐标漂移。
  return renderLabLinks('/lab/' + slug) + demoHtml + labLearningSlotHtml(slug);
}

function learningResourceListHtml(items, renderItem) {
  const visible = items.slice(0, LEARNING_RESOURCE_LIST_LIMIT);
  const rest = items.slice(LEARNING_RESOURCE_LIST_LIMIT);
  let html = '<ul class="learning-resource-list">' + visible.map(renderItem).join('') + '</ul>';
  if (rest.length) {
    html += '<details class="learning-resource-more"><summary>展开其余 ' + rest.length + ' 项</summary>' +
      '<ul class="learning-resource-list">' + rest.map(renderItem).join('') + '</ul></details>';
  }
  return html;
}

function learningPaperItem(item) {
  return '<li class="learning-resource-item">' +
    '<a href="' + escapeHtml(item.href) + '">' + escapeHtml(item.title) + '</a>' +
    '<span class="learning-resource-meta">正文显式引用</span></li>';
}

function learningLabItem(item) {
  return '<li class="learning-resource-item">' +
    '<a href="' + escapeHtml(item.href) + '">' + escapeHtml(item.title) + '</a>' +
    '<span class="learning-resource-meta">交互实验室 · ' + escapeHtml(item.concept || '') + '</span></li>';
}

function learningRouteItem(item) {
  const stageKey = item.stageIndex == null ? '' : String(item.stageIndex);
  return '<li class="learning-resource-item">' +
    '<a href="' + escapeHtml(item.href) + '">' + escapeHtml(item.label) + '</a>' +
    '<span class="learning-resource-meta">' + escapeHtml(item.stageLabel) + '</span>' +
    '<span class="learning-route-progress" data-learning-route-progress="' +
    escapeHtml(String(item.routeSlug || '') + '|' + stageKey) + '" data-learning-progress-state="loading">正在读取进度…</span></li>';
}

// —— 权威性判定（M3C2-R）——
// 索引节点只说明「构建索引时出现过」，不代表当前页面还能打开该目标：
//   * 文章：以当前 POSTS（+ 个人文章）为唯一权威，链接用当前稳定 ID 生成；
//   * 论文：PAPERS 已加载时才校验（不为此触发整份论文数据加载）；
//   * 正文：当前正文里的显式链接是最新的内容投影，可用来识别过期索引条目。
function learningPostAuthority() {
  const map = Object.create(null);
  const posts = (typeof POSTS !== 'undefined' && Array.isArray(POSTS)) ? POSTS : [];
  posts.forEach(function (p) { if (p && p.id) map[p.id] = p; });
  if (typeof USER_POSTS !== 'undefined' && Array.isArray(USER_POSTS)) {
    USER_POSTS.forEach(function (p) { if (p && p.id && !map[p.id]) map[p.id] = p; });
  }
  return map;
}

function learningPaperAuthority() {
  if (typeof PAPERS === 'undefined' || !Array.isArray(PAPERS) || !PAPERS.length) return null;
  const ids = Object.create(null);
  PAPERS.forEach(function (p) { if (p && p.id) ids[p.id] = true; });
  return ids;
}

// 返回 null 表示「没有正文可比对」；返回对象（可能为空）表示当前正文的真实链接集合。
function learningBodyPaperLinks(bodyEl) {
  if (!bodyEl || typeof bodyEl.querySelectorAll !== 'function') return null;
  const map = Object.create(null);
  bodyEl.querySelectorAll('a[href^="#/papers?kind=paper&target="]').forEach(function (a) {
    const href = a.getAttribute('href') || '';
    const at = href.indexOf('target=');
    if (at === -1) return;
    let id = href.slice(at + 'target='.length).split('&')[0];
    try { id = decodeURIComponent(id); } catch (e) { /* 保留原样 */ }
    if (!id) return;
    if (!map[id]) map[id] = (a.textContent || '').trim();
  });
  return map;
}

function learningBodyLabSlugs(bodyEl) {
  if (!bodyEl || typeof bodyEl.querySelectorAll !== 'function') return null;
  const map = Object.create(null);
  bodyEl.querySelectorAll('a[href^="#/lab/"]').forEach(function (a) {
    const href = a.getAttribute('href') || '';
    const slug = href.slice('#/lab/'.length).split(/[?#]/)[0];
    if (slug) map[slug] = true;
  });
  return map;
}

function learningIndexRelation(idx) {
  if (!idx) return 'missing';
  try { return contentLinksRelation(idx); } catch (e) { return 'missing'; }
}

// —— 会话级正文引用记录（M3C2-R2 D5）——
// 只有当前会话真的渲染过正文的文章才登记；按稳定文章 ID 覆盖式更新，不落盘。
// 论文反向引用用它核对：正文删掉的引用要移除，正文新增的引用要补上。
const _bodyRefRecords = Object.create(null);

function recordBodyReferences(postId, bodyEl) {
  if (!postId || !bodyEl) return null;
  const papers = learningBodyPaperLinks(bodyEl);   // null = 没有可比对的正文
  if (!papers) return null;
  _bodyRefRecords[postId] = {
    papers: papers,
    labs: learningBodyLabSlugs(bodyEl) || Object.create(null),
    at: Date.now()
  };
  return _bodyRefRecords[postId];
}

function learningPostPapers(idx, postId, bodyEl) {
  const out = [];
  const seen = Object.create(null);
  const body = learningBodyPaperLinks(bodyEl);
  const paperIds = learningPaperAuthority();
  const indexed = (idx && idx.bySource && idx.bySource['post:' + postId]) || null;
  const push = function (id, title) {
    if (!id || seen[id]) return;
    if (paperIds && !paperIds[id]) return;      // 论文权威数据已加载：目标必须真实存在
    seen[id] = true;
    out.push({
      key: 'paper:' + id,
      title: title || id,
      href: '#/papers?kind=paper&target=' + encodeURIComponent(id)
    });
  };
  (indexed || []).forEach(function (key) {
    if (key.indexOf('paper:') !== 0) return;
    const id = key.slice('paper:'.length);
    const node = idx._byKey && idx._byKey[key];
    if (!node || !node.href) return;            // 索引记录不完整：不凭 key 猜链接
    // 当前正文可见时，索引里多出来的条目属于过期关联，不能宣称「正文显式引用」。
    if (body && !body[id]) return;
    push(id, node.title);
  });
  if (body) {
    Object.keys(body).forEach(function (id) {
      // 正文里真实存在、索引尚未收录（同 ID 内容已更新但索引仍是旧的）
      push(id, body[id]);
    });
  }
  return out;
}

function learningPostLabs(idx, postId, bodyEl) {
  const out = [];
  const seen = Object.create(null);
  const body = learningBodyLabSlugs(bodyEl);
  const indexed = (idx && idx.labs && idx.labs.byPost && idx.labs.byPost[postId]) || null;
  const push = function (slug) {
    if (seen[slug]) return;
    const def = labLearningDef(slug);
    if (!def) return;                           // 已删除/未知实验室不生成死链
    seen[slug] = true;
    out.push({ slug: slug, title: def.title, concept: def.concept, href: '#/lab/' + slug });
  };
  if (body) {
    // 正文是当前内容：它出现的实验室链接才可确认；索引多出的条目视为过期。
    Object.keys(body).forEach(push);
  } else if (indexed) {
    indexed.forEach(push);
  }
  return out;
}

function learningPostSeries(post) {
  if (!post || !post.series || typeof TechNavigation === 'undefined' || !TechNavigation) return null;
  const groups = (TechNavigation.CORE_SERIES || []).concat(TechNavigation.EXTRA_SERIES || []);
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].name === post.series) {
      return {
        slug: groups[i].slug,
        label: (groups[i].code ? groups[i].code + ' · ' : '') + groups[i].name,
        href: '#/tech/series/' + groups[i].slug
      };
    }
  }
  return null;
}

function learningPostRoutes(model, postId) {
  if (!model || !Array.isArray(model.routes)) return [];
  const out = [];
  const seen = Object.create(null);
  model.routes.forEach(function (route) {
    let stages = route.stages.filter(function (stage) {
      return (stage.articles || []).some(function (a) { return a.id === postId; });
    });
    if (stages.length) {
      stages.forEach(function (stage) {
        const key = route.slug + '|stage:' + stage.index;
        if (seen[key]) return;
        seen[key] = true;
        out.push({
          href: '#/tech/route/' + route.slug,
          label: route.code + ' · ' + route.title,
          stageLabel: '阶段 ' + stage.index + ' · ' + stage.title,
          routeSlug: route.slug,
          stageIndex: stage.index,
          stageTitle: stage.title,
          kind: 'stage'
        });
      });
      return;
    }
    if ((route.intro || []).some(function (a) { return a.id === postId; })) {
      const key = route.slug + '|intro';
      if (!seen[key]) {
        seen[key] = true;
        out.push({
          href: '#/tech/route/' + route.slug,
          label: route.code + ' · ' + route.title,
          stageLabel: '路线导览',
          routeSlug: route.slug,
          stageIndex: null,
          stageTitle: '',
          kind: 'intro'
        });
      }
      return;
    }
    if ((route.cases || []).some(function (a) { return a.id === postId; })) {
      const key = route.slug + '|case';
      if (!seen[key]) {
        seen[key] = true;
        out.push({
          href: '#/tech/route/' + route.slug,
          label: route.code + ' · ' + route.title,
          stageLabel: '路线案例',
          routeSlug: route.slug,
          stageIndex: null,
          stageTitle: '',
          kind: 'case'
        });
      }
    }
  });
  return out;
}

function learningResourcesPostView(idx, navReady, post, bodyEl) {
  const papers = learningPostPapers(idx, post.id, bodyEl);
  const labs = learningPostLabs(idx, post.id, bodyEl);
  const series = learningPostSeries(post);
  let routes = [];
  if (navReady) {
    try {
      const model = TechNavigation.buildModel(getAllPosts(), idx || null);
      routes = learningPostRoutes(model, post.id);
    } catch (e) {
      console.warn('学习路线上下文计算失败:', e && e.message);
    }
  }
  // 「没有关联」与「无法确认有没有关联」必须分开：只有索引有效且与当前文章集
  // 完全一致（relation=same）时，空的论文/实验分组才代表真实零关联。
  const relation = learningIndexRelation(idx);
  const notes = [];
  if (!idx) {
    notes.push('关联索引暂不可用，仅显示正文中可验证的入口。');
  } else if (relation !== 'same') {
    notes.push('关联索引与当前文章版本不一致，部分关联无法确认。');
  } else if (!idx.labs && !labs.length) {
    notes.push('实验室关联索引缺失，无法确认可配合学习的实验。');
  }
  if (!papers.length && !labs.length && !series && !routes.length && !notes.length) return null;

  let html = '<div class="learning-resources-head">' +
    '<h2 class="learning-resources-title">🧭 学习资源</h2>' +
    '<p class="learning-resources-hint">来自正文显式引用与学习路线编排；与算法推荐分开。</p>' +
    '</div>';

  if (papers.length) {
    html += '<div class="learning-resource-group" data-learning-group="papers">' +
      '<h3>📄 本文引用的论文 <span class="learning-resource-count">' + papers.length + ' 篇</span></h3>' +
      learningResourceListHtml(papers, learningPaperItem) + '</div>';
  }
  if (labs.length) {
    html += '<div class="learning-resource-group" data-learning-group="labs">' +
      '<h3>🧪 可配合学习的实验 <span class="learning-resource-count">' + labs.length + ' 个</span></h3>' +
      learningResourceListHtml(labs, learningLabItem) + '</div>';
  }
  if (series) {
    html += '<div class="learning-resource-group" data-learning-group="series">' +
      '<h3>📚 所属技术系列</h3><p class="learning-resource-single">' +
      '<a href="' + escapeHtml(series.href) + '">' + escapeHtml(series.label) + '</a>' +
      '<span class="learning-resource-meta">技术系列导航</span></p></div>';
  }
  if (routes.length) {
    html += '<div class="learning-resource-group" data-learning-group="routes">' +
      '<h3>🧭 学习路线 <span class="learning-resource-count">' + routes.length + ' 个阶段</span></h3>' +
      learningResourceListHtml(routes, learningRouteItem) + '</div>';
  }
  if (series || routes.length) {
    html += '<p class="learning-resources-footer"><a href="#/tech">进入技术导航总览 →</a></p>';
  }
  if (notes.length) {
    html += '<p class="learning-resources-degraded" role="status">' + escapeHtml(notes.join(' ')) + '</p>';
  }
  return { html: html, state: notes.length ? 'degraded' : 'ready' };
}

// 实验室 → 文章：索引里的 post id 必须同时存在于当前权威 POSTS。
// 只有索引真的收录了该实验室（byLab 有这一项）才谈得上「确认无关联」。
function learningLabTheory(idx, slug) {
  if (!idx || !idx.labs || !idx.labs.byLab) return { items: [], confirmed: false, dropped: 0 };
  const list = idx.labs.byLab[slug];
  if (!Array.isArray(list)) return { items: [], confirmed: false, dropped: 0 };
  const auth = learningPostAuthority();
  const seen = Object.create(null);
  const items = [];
  let dropped = 0;
  list.forEach(function (postId) {
    if (!postId || seen[postId]) return;
    seen[postId] = true;
    const post = auth[postId];
    if (!post) { dropped++; return; }           // 当前文章集里没有：不生成死链
    items.push({
      id: postId,
      title: post.title || postId,
      href: '#/post/' + postId,
      series: post.series || ''
    });
  });
  return { items: items, confirmed: true, dropped: dropped };
}

function learningLabRoutes(model, slug) {
  if (!model || !Array.isArray(model.routes)) return [];
  const href = '#/lab/' + slug;
  const out = [];
  model.routes.forEach(function (route) {
    (route.stages || []).forEach(function (stage) {
      if (!(stage.labs || []).some(function (l) { return l.href === href; })) return;
      out.push({
        href: '#/tech/route/' + route.slug,
        label: route.code + ' · ' + route.title,
        stageLabel: '阶段 ' + stage.index + ' · ' + stage.title
      });
    });
  });
  return out;
}

function learningLabView(idx, navReady, slug) {
  const def = labLearningDef(slug);
  if (!def) return null;
  const theory = learningLabTheory(idx, slug);
  let routes = [];
  let navFailed = !navReady;
  if (navReady) {
    try {
      const model = TechNavigation.buildModel(getAllPosts(), idx || null);
      routes = learningLabRoutes(model, slug);
    } catch (e) {
      console.warn('实验室路线上下文计算失败:', e && e.message);
      navFailed = true;
    }
  }
  const notes = [];
  const relation = idx ? learningIndexRelation(idx) : 'missing';
  if (!idx) {
    notes.push('理论学习索引暂不可用，当前只显示可验证的学习路线入口。');
  } else if (!theory.confirmed) {
    notes.push('理论学习索引未收录该实验室，无法确认相关理论文章。');
  } else if (relation !== 'same') {
    // 版本不一致时，即使还有有效条目也不能宣称关联完整
    notes.push(theory.items.length
      ? '关联索引与当前文章版本不一致，部分相关理论文章可能未列出。'
      : '关联索引与当前文章版本不一致，无法确认相关理论文章。');
  }
  if (theory.dropped > 0) {
    // 被过滤的目标说明索引里还有指向不存在文章的关系，同样不属于「完整」
    notes.push('另有 ' + theory.dropped + ' 条理论关联指向当前不存在的文章，已过滤。');
  }
  if (navFailed && !routes.length) {
    notes.push('学习路线导航暂不可用。');
  }
  if (!theory.items.length && !routes.length && !notes.length) return null;

  let html = '<div class="learning-resources-head">' +
    '<h2 class="learning-resources-title">🧭 学习导航</h2>' +
    '<p class="learning-resources-hint">' + escapeHtml(def.concept) + '</p></div>';
  if (theory.items.length) {
    html += '<div class="learning-resource-group" data-learning-group="theory">' +
      '<h3>📚 相关理论 <span class="learning-resource-count">' + theory.items.length + ' 篇</span></h3>' +
      learningResourceListHtml(theory.items, function (p) {
        return '<li class="learning-resource-item"><a href="' + escapeHtml(p.href) + '">' +
          escapeHtml(p.title) + '</a><span class="learning-resource-meta">' +
          escapeHtml(p.series || '文章') + '</span></li>';
      }) + '</div>';
  }
  if (routes.length) {
    html += '<div class="learning-resource-group" data-learning-group="routes">' +
      '<h3>🧭 学习路线 <span class="learning-resource-count">' + routes.length + ' 个阶段</span></h3>' +
      '<ul class="learning-resource-list">' + routes.map(function (r) {
        return '<li class="learning-resource-item"><a href="' + escapeHtml(r.href) + '">' +
          escapeHtml(r.label) + '</a><span class="learning-resource-meta">' +
          escapeHtml(r.stageLabel) + '</span></li>';
      }).join('') + '</ul></div>';
  }
  if (notes.length) {
    html += '<p class="learning-resources-degraded" role="status">' + escapeHtml(notes.join(' ')) + '</p>';
  }
  return { html: html, state: notes.length ? 'degraded' : 'ready' };
}

function learningResourcesPaintPost(slot) {
  if (!slot || !slot.isConnected) return;
  const postId = slot.getAttribute('data-learning-post') || '';
  const post = getAllPostById(postId);
  if (!post) { slot.hidden = true; return; }
  const token = _routeToken;
  const bodyEl = document.querySelector('.article-detail-body');
  // 正文已解析：登记当前会话可核对的真实引用（覆盖旧值），供论文反向区使用
  recordBodyReferences(postId, bodyEl);
  Promise.all([loadContentLinksIndex(), loadTechNav()]).then(function (res) {
    if (token !== _routeToken || !slot.isConnected) return;
    if (slot.getAttribute('data-learning-post') !== postId) return;
    const idx = res[0], navReady = !!res[1];
    const view = learningResourcesPostView(idx, navReady, post, bodyEl);
    if (!view) {
      slot.hidden = true;
      slot.innerHTML = '';
      slot.setAttribute('data-learning-state', 'empty');
      return;
    }
    slot.innerHTML = view.html;
    slot.hidden = false;
    slot.setAttribute('data-learning-state', view.state);
    if (slot.querySelector('[data-learning-route-progress]')) lpRefreshSurfaces();
  }).catch(function (e) {
    console.warn('学习资源加载失败:', e && e.message);
  });
}

function learningResourcesPaintLab(slot) {
  if (!slot || !slot.isConnected) return;
  const slug = slot.getAttribute('data-lab-learning') || '';
  const token = _routeToken;
  Promise.all([loadContentLinksIndex(), loadTechNav()]).then(function (res) {
    if (token !== _routeToken || !slot.isConnected) return;
    if (slot.getAttribute('data-lab-learning') !== slug) return;
    const idx = res[0], navReady = !!res[1];
    const view = learningLabView(idx, navReady, slug);
    if (!view) {
      // 索引与路线都确认不到任何关联，且数据契约有效：真实空态。
      slot.hidden = true;
      slot.innerHTML = '';
      slot.setAttribute('data-learning-state', 'empty');
      return;
    }
    slot.innerHTML = view.html;
    slot.hidden = false;
    slot.setAttribute('data-learning-state', view.state);
  }).catch(function (e) {
    console.warn('实验室学习导航加载失败:', e && e.message);
    if (token !== _routeToken || !slot.isConnected) return;
    slot.innerHTML = '<p class="learning-resources-degraded" role="status">学习导航暂不可用，实验室演示不受影响。</p>';
    slot.hidden = false;
    slot.setAttribute('data-learning-state', 'degraded');
  });
}

function learningResourcesApply() {
  const postSlot = document.querySelector('[data-learning-post]');
  if (postSlot) learningResourcesPaintPost(postSlot);
  const labSlot = document.querySelector('[data-lab-learning]');
  if (labSlot) learningResourcesPaintLab(labSlot);
}


function loadData(key) {
  if (dataReady(key)) return Promise.resolve();
  if (_dataPromises[key]) return _dataPromises[key];
  const files = DATA_FILES[key];
  // 失败后重试要绕开 HTTP 缓存里的坏响应（首次请求仍用规范 URL，保证 SW 快照一致）
  const retry = _dataFailures[key] || 0;
  const chain = (Array.isArray(files) ? files : [files]).reduce(function (p, src) {
    return p.then(function () {
      return loadScriptOnce(retry ? src + (src.indexOf('?') === -1 ? '?' : '&') + 'retry=' + retry : src);
    });
  }, Promise.resolve());
  _dataPromises[key] = chain.catch(function (err) {
    console.warn(err.message);
    _dataFailures[key] = (_dataFailures[key] || 0) + 1;
    delete _dataPromises[key];
  });
  return _dataPromises[key];
}

function renderLoading(label) {
  return '<div class="empty-state"><div class="empty-state-icon">⏳</div><p>正在加载' + label + '…</p></div>';
}

// 按需脚本加载失败时给出可重试的提示，避免继续渲染导致 ReferenceError。
// 带 dataKey 时给一个"原地重试"入口（重新拉取该数据后重跑当前路由），
// 保留"刷新页面"作为兜底；深链场景重试后仍会定位到原目标。
function renderLoadError(label, dataKey) {
  const retry = dataKey
    ? '<p><a href="#" data-retry-data="' + escapeHtml(dataKey) + '">点击重试</a>' +
      ' · <a href="#" onclick="location.reload();return false;">刷新页面</a></p>'
    : '<p><a href="#" onclick="location.reload();return false;">点击重试</a></p>';
  return '<div class="empty-state"><div class="empty-state-icon">⚠️</div>' +
    '<p>' + escapeHtml(label) + '数据加载失败，请检查网络后重试</p>' + retry + '</div>';
}

// ============================================
// 文章正文 / 全文搜索语料：按需加载（Batch 6B-2）
// ============================================
// 首页只需要 js/data.js 里的元数据；正文按 id 单独存放（data/posts/<id>.md），
// 全文搜索语料单独一份（data/search-index.json），都只在真正需要时才请求。
const POST_BODY_DIR = 'data/posts/';
const SEARCH_INDEX_URL = 'data/search-index.json';
const _postBodies = Object.create(null);         // id -> 正文字符串
const _postBodyPromises = Object.create(null);   // id -> 进行中的请求（失败即清除，便于重试）
let _searchDocsPromise = null;
let _searchDocsReady = false;
let _searchDocsError = false;

function postBodyUrl(id) {
  return POST_BODY_DIR + encodeURIComponent(id) + '.md';
}

// 同源文本请求：优先 fetch；jsdom 等没有 fetch 的环境退回 XHR。
// 一律先转成绝对 URL —— 相对地址在 Node 的 fetch 实现里会直接抛 "Failed to parse URL"。
function requestText(url) {
  const href = new URL(url, location.href).href;
  if (typeof fetch === 'function') {
    return fetch(href, { credentials: 'same-origin' }).then(function (resp) {
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return resp.text();
    });
  }
  return new Promise(function (resolve, reject) {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', href, true);
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
      else reject(new Error('HTTP ' + xhr.status));
    };
    xhr.onerror = function () { reject(new Error('network error')); };
    xhr.send();
  });
}

function requestJson(url) {
  return requestText(url).then(function (text) { return JSON.parse(text); });
}

// 内存里已有的正文：用户文章自带 content；其它文章可能来自正文请求或搜索语料
function cachedPostContent(post) {
  if (!post) return null;
  if (typeof post.content === 'string') return post.content;
  return _postBodies[post.id] == null ? null : _postBodies[post.id];
}

function loadPostBody(id) {
  if (_postBodies[id] != null) return Promise.resolve(_postBodies[id]);
  if (_postBodyPromises[id]) return _postBodyPromises[id];
  const task = requestText(postBodyUrl(id))
    .then(function (text) {
      _postBodies[id] = text;
      delete _postBodyPromises[id];
      return text;
    })
    .catch(function (err) {
      delete _postBodyPromises[id];   // 允许再次点击重试
      throw err;
    });
  _postBodyPromises[id] = task;
  return task;
}

// 全文搜索语料：首次搜索才加载（约 107KB），后续搜索复用同一份
function ensureSearchDocs() {
  if (_searchDocsReady) return Promise.resolve();
  if (_searchDocsPromise) return _searchDocsPromise;
  _searchDocsPromise = requestJson(SEARCH_INDEX_URL)
    .then(function (docs) {
      // 把正文挂回内存对象：搜索/渲染逻辑与拆分前保持完全一致
      getAllPosts().forEach(function (post) {
        if (post.content == null && docs && typeof docs[post.id] === 'string') {
          post.content = docs[post.id];
        }
      });
      _searchDocsReady = true;
      _searchDocsError = false;
    })
    .catch(function (err) {
      _searchDocsPromise = null;      // 下次输入会重试
      _searchDocsError = true;
      console.warn('搜索语料加载失败:', err.message);
      throw err;
    });
  return _searchDocsPromise;
}

// ============================================
// 搜索数据源：按需加载 / 逐源状态 / 失败可重试（Batch 8C-1）
// 复用 loadData() 的 Promise 缓存与 ensureSearchDocs() 的语料缓存，
// 每个源的 Promise 都先 settle 成 {key, ok}，因此 Promise.all 不会产生未处理的 rejection。
// ============================================
const SEARCH_SOURCE_KEYS = ['posts', 'courses', 'notes', 'papers', 'docs'];
const SEARCH_SOURCE_LABELS = {
  posts: '文章',
  courses: '课程',
  notes: '课程笔记',
  papers: '论文 / 学习资料',
  docs: '正文检索语料'
};
let _searchLoadPromise = null;

function searchSourceStatus() {
  const status = { posts: 'ready' };   // js/data.js 是首屏必需资源
  ['courses', 'notes', 'papers'].forEach(function (key) {
    if (dataReady(key)) status[key] = 'ready';
    else if (_dataPromises[key]) status[key] = 'loading';
    else if (_dataFailures[key]) status[key] = 'error';
    else status[key] = 'idle';
  });
  status.docs = _searchDocsReady ? 'ready'
    : (_searchDocsError ? 'error' : (_searchDocsPromise ? 'loading' : 'idle'));
  return status;
}

function loadSearchSource(key) {
  let task;
  try {
    task = (key === 'docs') ? ensureSearchDocs() : loadData(key);
  } catch (err) {
    return Promise.resolve({ key: key, ok: false, error: err });
  }
  return Promise.resolve(task).then(
    function () {
      // loadData() 会吞掉错误，这里用真实就绪状态判断，才能如实报告"加载失败"
      return { key: key, ok: (key === 'docs') ? _searchDocsReady : dataReady(key) };
    },
    function (err) { return { key: key, ok: false, error: err }; }
  );
}

function loadSearchSources() {
  if (_searchLoadPromise) return _searchLoadPromise;      // 不重复请求正在加载的资源
  const jobs = ['courses', 'notes', 'papers', 'docs'].map(loadSearchSource);
  // 技术导航索引单独一条任务：不计入 SEARCH_SOURCE_KEYS（状态条仍是 5 类），
  // 失败只影响"技术入口"面板，四类搜索照常出结果。
  jobs.push(loadTechNavForSearch());
  // M4B-1：搜索技术术语别名 + 发现索引改为首次搜索按需加载（与其余搜索源并行）
  jobs.push(loadSearchDiscovery());
  _searchLoadPromise = Promise.all(jobs).then(function (results) {
    _searchLoadPromise = null;
    return results;
  });
  return _searchLoadPromise;
}

function resetSearchSource(key) {
  if (key === 'docs') {
    _searchDocsPromise = null;
    _searchDocsError = false;
  } else if (key === 'courses' || key === 'notes' || key === 'papers') {
    delete _dataPromises[key];
    // _dataFailures 保留：重试 URL 会带 retry 参数，绕开缓存里的坏响应
  } else {
    return false;
  }
  _searchLoadPromise = null;
  return true;
}

// 阅读时长：优先用构建期算好的值（与 readingTime 等价），没有正文时也不会算错
function postMinutes(post) {
  if (post && typeof post.readingMinutes === 'number') return post.readingMinutes;
  return readingTime(cachedPostContent(post) || '');
}

// ---- 代码高亮（懒加载，只在出现代码块时下载 55KB 精简包）----
let _hljsPromise = null;
function ensureHighlight() {
  if (typeof hljs !== 'undefined') return Promise.resolve();
  if (!_hljsPromise) {
    _hljsPromise = loadScriptOnce('vendor/highlight.min.js').catch(function (err) {
      console.warn('高亮库加载失败:', err.message);
    });
  }
  return _hljsPromise;
}

// 高亮必须分帧：一篇文章可能有几十个代码块，一次性 highlightElement 在 4× CPU 下
// 会连续占用主线程近 1 秒；这段时间里连"下一次导航"的 fetch 事件都派发不出去
// （实测：文档级打开文章从 ~800ms 恶化到 ~2100ms）。分批 + 让出主线程即可消除。
const HL_BATCH_SIZE = 4;

function whenIdle(fn) {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(function () { fn(); }, { timeout: 200 });
  } else {
    setTimeout(fn, 16);
  }
}

function highlightIn(root) {
  if (!root) return;
  const blocks = Array.prototype.slice.call(root.querySelectorAll('pre code'));
  if (!blocks.length) return;
  ensureHighlight().then(function () {
    if (typeof hljs === 'undefined') return;
    let i = 0;
    const step = function () {
      const end = Math.min(i + HL_BATCH_SIZE, blocks.length);
      for (; i < end; i++) {
        const el = blocks[i];
        if (!el.isConnected || el.dataset.highlighted === 'yes') continue;
        const m = (el.className || '').match(/language-([\w+#-]+)/);
        if (m && !hljs.getLanguage(m[1])) {
          el.className = el.className.replace(/language-[\w+#-]+/, '').trim();
        }
        try { hljs.highlightElement(el); } catch (e) {}
      }
      if (i < blocks.length) whenIdle(step);
    };
    step();
  });
}

// ============================================
// 阅读工具：目录 TOC + 阅读进度 + 代码块复制
// ============================================
const READING_MIN_HEADINGS = 3;
const READING_SCROLL_GAP = 12;
const READING_MEASURE_DELAY = 80;

let _readingState = null;
let _readingRaf = 0;
let _readingMeasureTimer = 0;
let _readingLastPct = -1;
let _readingLastActive = -2;
let _readingObserver = null;
let _readingListenersBound = false;

function readingHeaderOffset() {
  let raw = '';
  try {
    raw = getComputedStyle(document.documentElement).getPropertyValue('--header-height');
  } catch (e) { /* 环境无 getComputedStyle */ }
  const n = parseFloat(raw);
  return (isFinite(n) && n > 0 ? n : 64) + READING_SCROLL_GAP;
}

function readingReducedMotion() {
  try {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) {
    return false;
  }
}

function removeReadingTools() {
  if (_readingRaf) { cancelAnimationFrame(_readingRaf); _readingRaf = 0; }
  if (_readingMeasureTimer) { clearTimeout(_readingMeasureTimer); _readingMeasureTimer = 0; }
  if (_readingObserver) {
    try { _readingObserver.disconnect(); } catch (e) { /* 忽略 */ }
    _readingObserver = null;
  }
  const toc = document.getElementById('tocPanel');
  if (toc) toc.remove();
  const mobile = document.getElementById('tocMobile');
  if (mobile) mobile.remove();
  const bar = document.getElementById('readingProgress');
  if (bar) bar.remove();
  _readingState = null;
  _readingLastPct = -1;
  _readingLastActive = -2;
}

function findArticleBody() {
  return document.querySelector('.article-detail-body, .course-notes .markdown-body');
}

// 标题 id：优先保留 Markdown 自带 id，冲突时生成唯一后缀，绝不覆盖正文锚点
function ensureHeadingId(h, i) {
  const base = h.getAttribute('id') || ('heading-' + i);
  let candidate = base;
  let n = 1;
  while (document.getElementById(candidate) && document.getElementById(candidate) !== h) {
    candidate = base + '-' + n++;
  }
  if (h.id !== candidate) h.id = candidate;
  return candidate;
}

// 从正文的 h2/h3 生成目录（宽屏侧栏 + 移动端折叠入口），并始终创建阅读进度条
function buildReadingTools() {
  removeReadingTools();
  const body = findArticleBody();
  if (!body) return;

  _readingState = {
    body: body, heads: [], headTops: [], links: [], mobileLinks: [],
    bodyTop: 0, bodyHeight: 0, headerOffset: readingHeaderOffset(),
    progressEl: null, toc: null, mobile: null
  };

  // 进度条与标题数量无关：短文章 / 少量标题也要有阅读进度
  const bar = document.createElement('div');
  bar.className = 'reading-progress';
  bar.id = 'readingProgress';
  bar.setAttribute('aria-hidden', 'true');
  bar.innerHTML = '<i></i>';
  document.body.appendChild(bar);
  _readingState.progressEl = bar.querySelector('i');

  const heads = Array.prototype.slice.call(body.querySelectorAll('h2, h3'));
  _readingState.heads = heads;
  if (heads.length >= READING_MIN_HEADINGS) {
    const items = heads.map(function (h, i) {
      return {
        id: ensureHeadingId(h, i),
        text: (h.textContent || '').trim(),
        level: h.tagName
      };
    });
    buildTocDom(body, items);
  }

  bindReadingObservers();
  measureReadingLayout();
  updateReadingUi(true);
}

function buildTocDom(body, items) {
  let linksHtml = '';
  items.forEach(function (it, i) {
    linksHtml += '<a class="toc-link' + (it.level === 'H3' ? ' toc-h3' : '') +
      '" data-target="' + escapeHtml(it.id) + '" data-toc-index="' + i +
      '" tabindex="0" aria-current="false">' + escapeHtml(it.text) + '</a>';
  });

  // 桌面侧栏：固定右侧，不改变正文布局
  const panel = document.createElement('div');
  panel.className = 'toc-panel';
  panel.id = 'tocPanel';
  panel.setAttribute('aria-label', '文章目录');
  panel.innerHTML = '<div class="toc-title">目录</div><nav class="toc-nav">' + linksHtml + '</nav>';
  document.body.appendChild(panel);

  // 移动端：文档流内原生 details/summary，展开时把正文往下推，不遮挡内容
  const mobile = document.createElement('details');
  mobile.className = 'toc-mobile';
  mobile.id = 'tocMobile';
  mobile.innerHTML = '<summary aria-label="展开或收起文章目录" aria-expanded="false">📑 目录</summary>' +
    '<nav class="toc-nav">' + linksHtml + '</nav>';
  body.parentNode.insertBefore(mobile, body);
  mobile.addEventListener('toggle', function () {
    const summary = mobile.querySelector('summary');
    if (summary) summary.setAttribute('aria-expanded', mobile.open ? 'true' : 'false');
    scheduleReadingMeasure();
  });

  _readingState.toc = panel;
  _readingState.mobile = mobile;
  _readingState.links = Array.prototype.slice.call(panel.querySelectorAll('.toc-link'));
  _readingState.mobileLinks = Array.prototype.slice.call(mobile.querySelectorAll('.toc-link'));
}

function closeMobileToc() {
  const s = _readingState;
  if (!s || !s.mobile) return;
  s.mobile.open = false;
  const summary = s.mobile.querySelector('summary');
  if (summary) {
    summary.setAttribute('aria-expanded', 'false');
    try { summary.focus(); } catch (e) { /* 忽略 */ }
  }
}

function closeMobileTocIfOpen() {
  const s = _readingState;
  if (s && s.mobile && s.mobile.open) closeMobileToc();
}

// 缓存正文与标题的文档坐标：滚动回调里不再读取布局
function measureReadingLayout() {
  const s = _readingState;
  if (!s || !s.body || !s.body.isConnected) { _readingState = null; return; }
  const rect = s.body.getBoundingClientRect();
  s.bodyTop = rect.top + window.scrollY;
  s.bodyHeight = rect.height;
  s.headerOffset = readingHeaderOffset();
  s.headTops = s.heads.map(function (h) {
    return h.getBoundingClientRect().top + window.scrollY;
  });
}

function scheduleReadingMeasure() {
  if (_readingMeasureTimer) return;
  _readingMeasureTimer = setTimeout(function () {
    _readingMeasureTimer = 0;
    if (!_readingState) return;
    measureReadingLayout();
    updateReadingUi(true);
  }, READING_MEASURE_DELAY);
}

// 纯函数：只按正文区间计算，评论区 / 页脚 / 相关推荐不参与
function readingProgressPercent(state, scrollY, viewportH) {
  if (!state || !state.bodyHeight) return 0;
  const start = state.bodyTop;
  const end = Math.max(start, state.bodyTop + state.bodyHeight - viewportH);
  if (end <= start) return 100;          // 正文一屏内可见：视为已读完
  const pct = (scrollY - start) / (end - start) * 100;
  const clamped = Math.min(100, Math.max(0, pct));
  // 亚像素滚动会让"刚好到正文底部"停在 99.x%：吸附到两端，保证阅读完成状态准确
  if (clamped >= 99.5) return 100;
  // 已到页面底部时正文必然已读完：缓存的正文高度有 1~2 行误差也不应停在 99.x%
  try {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - viewportH);
    if (maxScroll > 0 && scrollY >= maxScroll - 1) return 100;
  } catch (e) { /* 忽略 */ }
  if (clamped <= 0.5) return 0;
  return clamped;
}

function updateReadingUi(force) {
  const s = _readingState;
  if (!s || !s.body || !s.body.isConnected) return;

  // 每帧只读一次正文布局：上方标题 / 图片高度变化时用 delta 平移缓存标题坐标，
  // 既避免逐标题读取布局，也不会因为缓存过期让进度停在 99.x%
  const rect = s.body.getBoundingClientRect();
  const liveTop = rect.top + window.scrollY;
  const delta = liveTop - s.bodyTop;
  if (Math.abs(delta) > 0.5) {
    s.headTops = s.headTops.map(function (t) { return t + delta; });
  }
  s.bodyTop = liveTop;
  s.bodyHeight = rect.height;

  const pct = readingProgressPercent(s, window.scrollY, window.innerHeight);
  // Batch 9A-1：阅读进度持久化（节流与去重由 Knowledge 内部处理）
  if (_kmActiveKey && _kmActiveKey.indexOf('post:') === 0 && kmAvailable()) {
    try { Knowledge.scheduleProgress('post', _kmActiveKey.slice('post:'.length), pct / 100); }
    catch (e) { /* 进度写入失败不影响阅读 */ }
  }
  const rounded = Math.round(pct * 10) / 10;
  if (force || rounded !== _readingLastPct) {
    _readingLastPct = rounded;
    if (s.progressEl) s.progressEl.style.width = rounded + '%';
  }

  const links = (s.links || []).concat(s.mobileLinks || []);
  if (!links.length || !s.headTops.length) return;
  const probe = window.scrollY + s.headerOffset;
  let active = 0;
  for (let i = 0; i < s.headTops.length; i++) {
    if (s.headTops[i] <= probe) active = i;
    else break;
  }
  if (!force && active === _readingLastActive) return;
  _readingLastActive = active;
  links.forEach(function (a) {
    const on = Number(a.getAttribute('data-toc-index')) === active;
    a.classList.toggle('active', on);
    a.setAttribute('aria-current', on ? 'true' : 'false');
  });
}

function onReadingScroll() {
  // Batch 8D-4：监听器常驻 window，离开文章页后（如首页/搜索滚动）直接跳过，
  // 不再为无效更新安排 rAF 帧
  if (!_readingState || !_readingState.body || !_readingState.body.isConnected) return;
  if (_readingRaf) return;
  _readingRaf = requestAnimationFrame(function () {
    _readingRaf = 0;
    updateReadingUi(false);
  });
}

function bindReadingObservers() {
  if (!_readingListenersBound) {
    _readingListenersBound = true;
    window.addEventListener('scroll', onReadingScroll, { passive: true });
    window.addEventListener('resize', scheduleReadingMeasure, { passive: true });
  }
  if (_readingObserver) {
    try { _readingObserver.disconnect(); } catch (e) { /* 忽略 */ }
    _readingObserver = null;
  }
  if (typeof ResizeObserver !== 'undefined' && _readingState && _readingState.body) {
    _readingObserver = new ResizeObserver(function () { scheduleReadingMeasure(); });
    try { _readingObserver.observe(_readingState.body); } catch (e) { /* 忽略 */ }
  }
}

function scrollToHeading(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const s = _readingState;
  const offset = (s && s.headerOffset) || readingHeaderOffset();
  const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - offset);
  // 'instant' 才能绕开 html { scroll-behavior: smooth }，满足 prefers-reduced-motion
  const behavior = readingReducedMotion() ? 'instant' : 'smooth';
  if (typeof window.scrollTo === 'function') {
    try { window.scrollTo({ top: top, behavior: behavior }); }
    catch (e) { window.scrollTo(0, top); }
  }
  closeMobileTocIfOpen();
}

// 目录点击/回车滚动到标题（hash 路由下不能用锚点，会触发整页跳转）
document.addEventListener('click', function (e) {
  const t = e.target && e.target.closest ? e.target.closest('[data-target]') : null;
  if (!t) return;
  scrollToHeading(t.getAttribute('data-target'));
});

// 键盘无障碍：Esc 关闭移动端目录；Enter/Space 触发目录与卡片
document.addEventListener('keydown', function (e) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') {
    if (_readingState && _readingState.mobile && _readingState.mobile.open) {
      e.preventDefault();
      closeMobileToc();
    }
    return;
  }
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const t = e.target.closest ? e.target.closest('[data-href],[data-target]') : null;
  if (!t) return;
  const tag = t.tagName;
  // 无 href 的 <a>（目录项）需要由这里接管回车；有 href 的原生跳转即可
  if ((tag === 'A' && t.hasAttribute('href')) || tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') return;
  e.preventDefault();
  if (t.hasAttribute('data-target')) {
    scrollToHeading(t.getAttribute('data-target'));
  } else {
    location.hash = t.getAttribute('data-href');
  }
});

// 复制反馈：成功 / 失败都有明确状态；回退命令失败时绝不假报成功
const COPY_LABELS = { idle: '复制', ok: '已复制 ✓', error: '复制失败' };

function setCopyFeedback(btn, state) {
  if (!btn) return;
  btn.textContent = COPY_LABELS[state] || COPY_LABELS.idle;
  btn.classList.toggle('copy-ok', state === 'ok');
  btn.classList.toggle('copy-error', state === 'error');
  btn.setAttribute('data-copy-state', state);
  if (state !== 'idle') {
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(function () {
      setCopyFeedback(btn, 'idle');
    }, state === 'error' ? 2600 : 1600);
  }
}

function fallbackCopy(text, ok, fail) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  let copied = false;
  try {
    ta.select();
    if (ta.setSelectionRange) ta.setSelectionRange(0, ta.value.length);
    copied = typeof document.execCommand === 'function' && document.execCommand('copy') === true;
  } catch (e) {
    copied = false;
  }
  document.body.removeChild(ta);
  if (copied) ok(); else fail();
}

function copyText(text, btn) {
  const source = String(text == null ? '' : text);
  const ok = function () { setCopyFeedback(btn, 'ok'); };
  const fail = function () { setCopyFeedback(btn, 'error'); };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      navigator.clipboard.writeText(source).then(ok, function () {
        fallbackCopy(source, ok, fail);
      });
      return;
    } catch (e) {
      /* 同步异常：继续走安全回退 */
    }
  }
  fallbackCopy(source, ok, fail);
}

// 给代码块加「语言标签 + 复制按钮」悬浮工具条（无语言标记时只显示复制）
function enhanceCodeBlocks(root) {
  if (!root) return;
  root.querySelectorAll('pre').forEach(function (pre) {
    if (pre.dataset.enhanced === '1' || pre.querySelector('.code-toolbar')) return;
    const code = pre.querySelector('code');
    if (!code) return;
    pre.dataset.enhanced = '1';
    const m = (code.className || '').match(/language-([\w+#-]+)/);
    const bar = document.createElement('div');
    bar.className = 'code-toolbar';
    bar.setAttribute('aria-live', 'polite');
    bar.innerHTML =
      (m ? '<span class="code-lang">' + escapeHtml(m[1]) + '</span>' : '') +
      '<button class="copy-btn" type="button" aria-label="复制代码">复制</button>';
    pre.appendChild(bar);
    bar.querySelector('.copy-btn').addEventListener('click', function () {
      copyText(code.innerText || code.textContent || '', this);
    });
  });
}

// 让宽表格 / 长表格只在自己的容器内横向滚动，不撑破整页
function enhanceTables(root) {
  if (!root) return;
  root.querySelectorAll('table').forEach(function (table) {
    const parent = table.parentNode;
    if (parent && parent.classList && parent.classList.contains('table-scroll')) return;
    const wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    wrap.setAttribute('tabindex', '0');
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', '可横向滚动的表格');
    parent.insertBefore(wrap, table);
    wrap.appendChild(table);
  });
}

// ============================================
// 图片放大查看器（Batch 8D-2A）
// 只处理 Markdown 已渲染且通过 DOMPurify 的正文图片；链接内图片保留原链接行为。
// ============================================
const IMAGE_LIGHTBOX_SCOPE = '.article-detail-body, .course-notes .markdown-body';
let _imageLightbox = null;
let _lightboxOpen = false;
let _lightboxTrigger = null;
let _lightboxScrollY = 0;

function isSafeImageUrl(src) {
  const value = String(src == null ? '' : src).trim();
  if (!value) return false;
  if (/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i.test(value)) return true;
  try {
    const url = new URL(value, location.href);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

function enhanceImages(root) {
  if (!root) return;
  root.querySelectorAll('img').forEach(function (img) {
    if (img.dataset.lightboxReady === '1') return;
    if (!img.closest(IMAGE_LIGHTBOX_SCOPE)) return;   // 不碰图标 / 头像 / 编辑器预览
    if (img.closest('a')) return;                     // 链接内图片保留原链接行为
    if (!isSafeImageUrl(img.getAttribute('src'))) return;
    img.dataset.lightboxReady = '1';
    img.classList.add('zoomable-image');
    img.setAttribute('tabindex', '0');
    img.setAttribute('role', 'button');
    const alt = String(img.getAttribute('alt') || '').trim();
    img.setAttribute('aria-label', alt ? '放大图片：' + alt : '放大图片');
  });
}

function ensureImageLightbox() {
  if (_imageLightbox) return _imageLightbox;
  const dialog = document.createElement('dialog');
  dialog.id = 'imageLightbox';
  dialog.className = 'image-lightbox';
  dialog.setAttribute('aria-label', '图片预览');
  dialog.setAttribute('aria-modal', 'true');

  const inner = document.createElement('div');
  inner.className = 'image-lightbox-inner';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'image-lightbox-close';
  closeBtn.setAttribute('aria-label', '关闭图片预览');
  closeBtn.textContent = '×';

  const media = document.createElement('div');
  media.className = 'image-lightbox-media';

  const img = document.createElement('img');
  img.className = 'image-lightbox-img';
  img.alt = '';
  img.decoding = 'async';

  const error = document.createElement('p');
  error.className = 'image-lightbox-error';
  error.hidden = true;
  error.textContent = '图片加载失败，请稍后重试。';

  const caption = document.createElement('p');
  caption.className = 'image-lightbox-caption';
  caption.hidden = true;

  media.appendChild(img);
  media.appendChild(error);
  inner.appendChild(closeBtn);
  inner.appendChild(media);
  inner.appendChild(caption);
  dialog.appendChild(inner);
  document.body.appendChild(dialog);

  closeBtn.addEventListener('click', function () { closeImageLightbox(false); });
  // 点击半透明背景（dialog 自身）关闭；点击内容不关闭
  dialog.addEventListener('click', function (e) {
    if (e.target === dialog) closeImageLightbox(false);
  });
  img.addEventListener('error', function () {
    img.hidden = true;
    error.hidden = false;
  });
  dialog.addEventListener('cancel', function (e) {
    e.preventDefault();          // 统一走 closeImageLightbox，保证滚动与焦点恢复
    closeImageLightbox(false);
  });
  dialog.addEventListener('close', restoreLightboxUi);
  _imageLightbox = dialog;
  return dialog;
}

function restoreLightboxUi() {
  _lightboxOpen = false;
  document.documentElement.classList.remove('lightbox-open');
  const trigger = _lightboxTrigger;
  _lightboxTrigger = null;
  if (trigger && trigger.isConnected) {
    // 只恢复焦点，不因 focus 触发额外滚动
    try { trigger.focus({ preventScroll: true }); }
    catch (e) { try { trigger.focus(); } catch (e2) { /* 忽略 */ } }
  }
  const target = _lightboxScrollY;
  const restoreScroll = function () {
    if (Math.abs(window.scrollY - target) <= 1) return;
    const root = document.documentElement;
    const prev = root.style.scrollBehavior;
    // 临时关闭全局 smooth，确保关闭查看器后立即回到原位置
    root.style.scrollBehavior = 'auto';
    try { window.scrollTo(0, target); } catch (e) { /* 忽略 */ }
    root.style.scrollBehavior = prev;
  };
  restoreScroll();
  // 原生 dialog 的焦点恢复会在关闭后再次滚动，延迟补两次确保回到原位
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restoreScroll);
  setTimeout(restoreScroll, 80);
}

function openImageLightbox(trigger) {
  if (!trigger || !trigger.isConnected) return;
  const src = trigger.getAttribute('src');
  if (!isSafeImageUrl(src)) return;
  const dialog = ensureImageLightbox();
  const img = dialog.querySelector('.image-lightbox-img');
  const error = dialog.querySelector('.image-lightbox-error');
  const caption = dialog.querySelector('.image-lightbox-caption');
  img.hidden = false;
  error.hidden = true;
  img.setAttribute('src', src);
  img.setAttribute('alt', String(trigger.getAttribute('alt') || ''));
  const alt = String(trigger.getAttribute('alt') || '').trim();
  caption.textContent = alt;       // 只用文本节点，绝不拼接 HTML
  caption.hidden = !alt;
  _lightboxTrigger = trigger;
  _lightboxScrollY = window.scrollY;
  _lightboxOpen = true;
  document.documentElement.classList.add('lightbox-open');
  if (typeof dialog.showModal === 'function') {
    try { dialog.showModal(); } catch (e) { dialog.setAttribute('open', ''); }
  } else {
    dialog.setAttribute('open', '');
  }
  const closeBtn = dialog.querySelector('.image-lightbox-close');
  if (closeBtn) {
    try { closeBtn.focus(); } catch (e) { /* 忽略 */ }
  }
}

function closeImageLightbox(immediate) {
  const dialog = _imageLightbox;
  if (!dialog) return;
  if (immediate) {
    _lightboxTrigger = null;
    _lightboxScrollY = window.scrollY;
  }
  if (dialog.hasAttribute('open')) {
    if (typeof dialog.close === 'function') {
      try { dialog.close(); restoreLightboxUi(); return; } catch (e) { /* 回退 */ }
    }
    dialog.removeAttribute('open');
  }
  restoreLightboxUi();
}

function imageLightboxFromEvent(e) {
  const target = e.target;
  if (!target || target.tagName !== 'IMG') return null;
  if (!target.classList.contains('zoomable-image')) return null;
  if (target.closest('a')) return null;
  if (!isSafeImageUrl(target.getAttribute('src'))) return null;
  return target;
}

document.addEventListener('click', function (e) {
  const img = imageLightboxFromEvent(e);
  if (!img) return;
  e.preventDefault();
  openImageLightbox(img);
});

document.addEventListener('keydown', function (e) {
  if (_lightboxOpen && e.key === 'Escape') {
    e.preventDefault();
    closeImageLightbox(false);
    return;
  }
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const img = imageLightboxFromEvent(e);
  if (!img) return;
  e.preventDefault();
  openImageLightbox(img);
});

// ============================================
// Batch 9F：首页个人知识模块（渐进增强 + 异步加载）
//
// 约束：
//   - renderHome() 保持同步，文章列表与搜索行为完全不变；
//   - 个人模块先给占位，再异步填充；失败只影响该区块；
//   - 不新建数据库、不改知识库 schema，全部复用 Knowledge 只读接口 + 9E 统计口径；
//   - 偏好存 localStorage（独立键），不可用时退回内存/默认值。
// ============================================
const HOME_PREFS_KEY = 'blog.home.prefs.v1';
const HOME_MODULES = [
  { key: 'continue', label: '继续阅读' },
  { key: 'recent', label: '最近浏览' },
  { key: 'favorites', label: '我的收藏' },
  { key: 'directions', label: '最近学习方向' }
];
const HOME_PRESETS = [
  { key: 'default', label: '默认顺序', order: ['continue', 'recent', 'favorites', 'directions'] },
  { key: 'reading', label: '阅读优先', order: ['continue', 'recent', 'directions', 'favorites'] },
  { key: 'collection', label: '收藏优先', order: ['favorites', 'continue', 'recent', 'directions'] }
];
const HOME_CONTINUE_LIMIT = 3;
const HOME_RECENT_LIMIT = 6;
const HOME_FAV_LIMIT = 4;
const HOME_DIRECTION_LIMIT = 4;

let _homePrefsMemory = null;    // localStorage 不可用时的会话内偏好
let _homeGen = 0;               // 请求代次：旧结果不得写入新页面
let _homeWatcher = false;
let _homeMountFrame = 0;

function homeDefaultPrefs() {
  return { v: 1, hidden: [], order: HOME_MODULES.map(function (m) { return m.key; }) };
}

function homeModuleKeys() {
  return HOME_MODULES.map(function (m) { return m.key; });
}

// 偏好归一化：未知键丢弃、缺失键补默认顺序、隐藏列表去重；异常一律回退默认
function homeNormalizePrefs(raw) {
  const def = homeDefaultPrefs();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== 1) return def;
  const keys = homeModuleKeys();
  const hidden = [];
  (Array.isArray(raw.hidden) ? raw.hidden : []).forEach(function (k) {
    if (keys.indexOf(k) !== -1 && hidden.indexOf(k) === -1) hidden.push(k);
  });
  const order = [];
  (Array.isArray(raw.order) ? raw.order : []).forEach(function (k) {
    if (keys.indexOf(k) !== -1 && order.indexOf(k) === -1) order.push(k);
  });
  keys.forEach(function (k) { if (order.indexOf(k) === -1) order.push(k); });
  return { v: 1, hidden: hidden, order: order };
}

function homeReadPrefs() {
  if (_homePrefsMemory) return homeNormalizePrefs(_homePrefsMemory);
  let raw = null;
  try { raw = localStorage.getItem(HOME_PREFS_KEY); } catch (e) { return homeDefaultPrefs(); }
  if (!raw) return homeDefaultPrefs();
  try { return homeNormalizePrefs(JSON.parse(raw)); } catch (e) { return homeDefaultPrefs(); }
}

function homeWritePrefs(prefs) {
  const next = homeNormalizePrefs(prefs);
  _homePrefsMemory = next;                     // 先落在内存：存储失败也不影响本次会话
  try { localStorage.setItem(HOME_PREFS_KEY, JSON.stringify(next)); } catch (e) { /* 隐私模式忽略 */ }
  return next;
}

function homeResetPrefs() {
  _homePrefsMemory = null;
  try { localStorage.removeItem(HOME_PREFS_KEY); } catch (e) { /* 忽略 */ }
  return homeDefaultPrefs();
}

function homeModuleHidden(prefs, key) {
  return prefs.hidden.indexOf(key) !== -1;
}

function homePrefsPanelHtml(prefs) {
  const boxes = HOME_MODULES.map(function (m) {
    const on = !homeModuleHidden(prefs, m.key);
    return '<label class="hp-check"><input type="checkbox" data-home-module="' + m.key + '"' +
      (on ? ' checked' : '') + '> ' + escapeHtml(m.label) + '</label>';
  }).join('');
  const presetKey = HOME_PRESETS.filter(function (p) {
    return p.order.join(',') === prefs.order.join(',');
  })[0];
  const presets = HOME_PRESETS.map(function (p) {
    const on = presetKey && presetKey.key === p.key;
    return '<button type="button" class="hp-preset" data-home-preset="' + p.key + '"' +
      ' aria-pressed="' + (on ? 'true' : 'false') + '">' + escapeHtml(p.label) + '</button>';
  }).join('');
  return '' +
    '<p class="hp-prefs-hint">个人模块只读取本机数据，不会上传；隐藏模块不会删除任何记录。</p>' +
    '<fieldset class="hp-prefs-group"><legend>显示的模块</legend>' + boxes + '</fieldset>' +
    '<fieldset class="hp-prefs-group"><legend>模块顺序</legend><div class="hp-presets">' + presets + '</div></fieldset>' +
    '<div class="hp-prefs-actions">' +
    '  <button type="button" class="hp-btn" data-home-reset="1">恢复默认布局</button>' +
    '  <button type="button" class="hp-btn hp-btn-primary" data-home-close="1">完成</button>' +
    '</div>' +
    '<p class="hp-prefs-status" id="homePrefsStatus" role="status" aria-live="polite"></p>';
}

function homePrefsOpen() {
  const panel = document.getElementById('homePrefsPanel');
  const btn = document.getElementById('homePrefsBtn');
  if (!panel || !btn) return;
  if (panel.hidden) {
    panel.innerHTML = homePrefsPanelHtml(homeReadPrefs());
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
  }
}

function homePrefsClose(restoreFocus) {
  const panel = document.getElementById('homePrefsPanel');
  const btn = document.getElementById('homePrefsBtn');
  if (!panel || !btn) return;
  if (!panel.hidden) {
    panel.hidden = true;
    panel.innerHTML = '';
    btn.setAttribute('aria-expanded', 'false');
  }
  if (restoreFocus) { try { btn.focus(); } catch (e) { /* 忽略 */ } }
}

function homePrefsStatus(text) {
  const el = document.getElementById('homePrefsStatus');
  if (el) el.textContent = text;
}

// 首页模块地址：只指向真实存在的路由；失效内容不生成链接
function homeRowHtml(rec, opts) {
  const o = opts || {};
  const parsed = kmResolve(rec.type, rec.refId);
  const title = rec.title || parsed.title || rec.refId;
  const typeLabel = KM_LABELS[rec.type] || rec.type;
  const metaBits = [typeLabel];
  if (rec.type === 'post' && typeof rec.progress === 'number') {
    metaBits.push('进度 ' + Math.round(rec.progress * 100) + '%');
  }
  if (o.showTime && rec.lastSeenAt) metaBits.push(Knowledge.relativeTime(rec.lastSeenAt));
  const action = o.resume
    ? '<button type="button" class="hp-row-btn" data-km-resume="' + escapeHtml(rec.key) + '">继续阅读</button>'
    : '';
  if (parsed.state === 'missing') {
    return '<li class="hp-row hp-row-broken">' +
      '<span class="hp-row-main"><span class="hp-row-title">' + escapeHtml(title) + '</span>' +
      '<span class="hp-row-meta">' + escapeHtml(metaBits.join(' · ')) + ' · 内容已删除或迁移</span></span>' +
      '</li>';
  }
  return '<li class="hp-row">' +
    '<a class="hp-row-main hp-row-link" href="' + escapeHtml(kmHrefFor(rec.type, rec.refId)) + '">' +
    '<span class="hp-row-title">' + escapeHtml(title) + '</span>' +
    '<span class="hp-row-meta">' + escapeHtml(metaBits.join(' · ')) + '</span></a>' +
    action + '</li>';
}

function homeBlockShell(key, title, hint, extraHead, body) {
  return '<section class="hp-block" data-home-block="' + key + '" aria-labelledby="hpTitle-' + key + '">' +
    '<div class="hp-block-head">' +
    '<h2 class="hp-block-title" id="hpTitle-' + key + '">' + escapeHtml(title) + '</h2>' +
    (extraHead || '') +
    '</div>' +
    (hint ? '<p class="hp-block-hint">' + escapeHtml(hint) + '</p>' : '') +
    body +
    '</section>';
}

function homeEmptyHtml(text) {
  return '<p class="hp-empty">' + escapeHtml(text) + '</p>';
}

// 方向 → 真实存在的标签页（只从已加载文章标签里取，绝不自造方向路由）
function homeDirectionTag(directionKey) {
  const counts = {};
  getAllPosts().forEach(function (p) {
    (p.tags || []).forEach(function (t) {
      if (typeof LearningStats === 'undefined') return;
      if (LearningStats.classify([t]).indexOf(directionKey) === -1) return;
      counts[t] = (counts[t] || 0) + 1;
    });
  });
  const tags = Object.keys(counts);
  if (!tags.length) return '';
  tags.sort(function (a, b) {
    if (counts[b] !== counts[a]) return counts[b] - counts[a];
    return String(a).localeCompare(String(b), 'zh');
  });
  return tags[0];
}

function homeDirectionsHtml(state) {
  if (!state || state.pending) {
    return '<p class="hp-pending" role="status">正在归纳最近的技术方向…</p>';
  }
  if (state.error) {
    return homeEmptyHtml('方向统计暂时不可用（统计模块未加载）。');
  }
  if (!state.items || !state.items.length) {
    return homeEmptyHtml('最近 ' + state.windowDays + ' 天还没有可以归纳的技术方向。');
  }
  const total = state.items.reduce(function (a, it) { return a + it.count; }, 0) || 1;
  const max = state.items.reduce(function (m, it) { return Math.max(m, it.count); }, 0) || 1;
  const rows = state.items.map(function (it) {
    const tag = homeDirectionTag(it.key);
    const inner = '<span class="hp-dir-label">' + escapeHtml(it.label) + '</span>' +
      '<span class="hp-dir-track" aria-hidden="true"><span class="hp-dir-fill" style="width:' +
      Math.max(6, Math.round((it.count / max) * 100)) + '%"></span></span>' +
      '<span class="hp-dir-count">' + it.count + '</span>';
    if (tag) {
      return '<li class="hp-dir"><a class="hp-dir-link" href="#/tags/' + jsInline(tag) + '"' +
        ' aria-label="' + escapeHtml(it.label + '：查看标签 ' + tag) + '">' + inner + '</a></li>';
    }
    return '<li class="hp-dir"><span class="hp-dir-link hp-dir-static">' + inner + '</span></li>';
  }).join('');
  return '<ul class="hp-dirs">' + rows + '</ul>' +
    '<p class="hp-note">一条内容可以属于多个方向，方向计数合计 ' + total +
    ' 可大于唯一内容数；未分类内容不计入。</p>';
}

function homeOverviewHtml(counts) {
  const items = [
    ['#/knowledge?tab=favorites', '收藏', counts.fav],
    ['#/knowledge?tab=readlater', '待读', counts.later],
    ['#/knowledge?tab=continue', '阅读中', counts.reading],
    ['#/knowledge?tab=history&state=done', '已完成', counts.done]
  ];
  if (!items.some(function (x) { return x[2] > 0; })) return '';
  return '<div class="hp-overview" aria-label="个人知识概览">' + items.map(function (x) {
    return '<a class="hp-chip" href="' + x[0] + '">' + x[1] + ' <b>' + (x[2] || 0) + '</b></a>';
  }).join('') + '</div>';
}

function homeRenderBlocks(prefs, data) {
  const host = document.getElementById('homePersonal');
  if (!host) return;
  const hiddenAll = HOME_MODULES.every(function (m) { return homeModuleHidden(prefs, m.key); });
  if (hiddenAll) {
    host.setAttribute('data-home-state', 'hidden');
    host.innerHTML = '<div class="hp-collapsed">个人模块已全部隐藏。' +
      '<button type="button" class="hp-btn" data-home-reset="1">恢复默认布局</button></div>';
    return;
  }
  const blocks = {};
  const order = prefs.order.filter(function (k) { return !homeModuleHidden(prefs, k); });
  const ctx = data || {};

  if (order.indexOf('continue') !== -1 && ctx.continue && ctx.continue.length) {
    blocks.continue = homeBlockShell('continue', '继续阅读', '按现有进度规则（5%–95%）',
      '<a class="hp-more" href="#/knowledge?tab=continue">查看全部</a>',
      '<ul class="hp-rows">' + ctx.continue.map(function (r) {
        return homeRowHtml(r, { resume: true });
      }).join('') + '</ul>');
  }
  if (order.indexOf('recent') !== -1 && ctx.recent && ctx.recent.length) {
    blocks.recent = homeBlockShell('recent', '最近浏览', '按最近浏览时间排序，不重复计入',
      '<a class="hp-more" href="#/knowledge?tab=history">查看全部</a>',
      '<ul class="hp-rows">' + ctx.recent.map(function (r) {
        return homeRowHtml(r, { showTime: true });
      }).join('') + '</ul>');
  }
  if (order.indexOf('favorites') !== -1 && ctx.favorites && ctx.favorites.length) {
    blocks.favorites = homeBlockShell('favorites', '我的收藏',
      '共 ' + (ctx.counts && ctx.counts.fav || ctx.favorites.length) + ' 条收藏',
      '<a class="hp-more" href="#/knowledge?tab=favorites">查看全部收藏</a>',
      '<ul class="hp-rows">' + ctx.favorites.map(function (r) {
        return homeRowHtml(r, {});
      }).join('') + '</ul>');
  }
  if (order.indexOf('directions') !== -1) {
    blocks.directions = homeBlockShell('directions', '最近学习方向',
      '复用知识库统计口径：只按内容自带标签/分类归类',
      '<a class="hp-more" href="#/knowledge?tab=stats">查看统计</a>',
      '<div id="hpDirections">' + homeDirectionsHtml(ctx.directions) + '</div>');
  }

  host.setAttribute('data-home-state', 'ready');
  host.innerHTML = homeOverviewHtml(ctx.counts || {}) +
    order.map(function (k) { return blocks[k] || ''; }).join('');
}

// 首页方向：只在"最近 30 天确实浏览过、且类型元数据需要"时按需补数据
function homeLoadDirections(rows) {
  const types = {};
  const now = Date.now();
  const since = now - 30 * 86400000;
  (rows || []).forEach(function (r) {
    if (r && r.lastSeenAt > 0 && r.lastSeenAt >= since) types[r.type] = true;
  });
  const need = [];
  if (types.course && !dataReady('courses')) need.push('courses');
  if ((types.paper || types.material) && !dataReady('papers')) need.push('papers');
  // 代码库元数据 380KB：首页不加载，相关记录按"元数据缺失"处理，不影响其它模块
  const load = need.length
    ? Promise.all(need.map(function (k) { return loadData(k).catch(function () { return null; }); }))
    : Promise.resolve();
  return load.then(kmLoadStatsModule).then(function (LS) {
    const summary = LS.summarize({
      records: rows,
      categories: [],
      content: kmStatsContent(),
      now: Date.now(),
      recentWindowDays: 30
    });
    const items = summary.recentDirections.directions
      .filter(function (d) { return d.key !== 'unknown' && d.count > 0; })
      .slice(0, HOME_DIRECTION_LIMIT);
    return { items: items, windowDays: summary.recentDirections.windowDays };
  });
}

// 首页填充：先给占位，再按阶段渲染；任何阶段失败都只降级该区块
function homeFillPersonal() {
  const host = document.getElementById('homePersonal');
  if (!host) return;
  const gen = ++_homeGen;
  const prefs = homeReadPrefs();

  if (!kmAvailable()) {
    // 数据层脚本缺失：静默隐藏，首页保持原样
    host.setAttribute('data-home-state', 'unavailable');
    host.innerHTML = '';
    return;
  }

  const live = function () {
    return gen === _homeGen && host.isConnected && isHomeRoute();
  };
  const fail = function (message) {
    if (!live()) return;
    host.setAttribute('data-home-state', 'error');
    host.removeAttribute('aria-busy');
    host.innerHTML = '<div class="hp-error" role="alert">个人模块读取失败，已停止显示（不展示缓存回退结果）。' +
      '<button type="button" class="hp-btn" data-home-retry="1">重试</button>' +
      '<p class="hp-note">' + escapeHtml(message || '读取本地数据库失败') + '</p></div>';
  };

  // 已经渲染过就原地更新，不闪回加载态；首次进入才给占位
  const firstPaint = host.getAttribute('data-home-state') !== 'ready';
  host.setAttribute('aria-busy', 'true');
  if (firstPaint) {
    host.setAttribute('data-home-state', 'loading');
    host.innerHTML = '<div class="hp-loading" role="status">正在加载你的学习概览…</div>';
  }

  Promise.all([
    Knowledge.snapshot(),
    Knowledge.list({ flag: 'continue', limit: HOME_CONTINUE_LIMIT }),
    Knowledge.list({ flag: 'history', sort: 'recent', limit: HOME_RECENT_LIMIT }),
    Knowledge.list({ flag: 'fav', sort: 'fav', limit: HOME_FAV_LIMIT }),
    Knowledge.counts()
  ]).then(function (res) {
    if (!live()) return;
    const snap = res[0] || {};
    if (snap.source === 'cache' && !snap.complete) {
      // 读失败时一律不展示（缓存回退不等于最新）
      throw new Error(snap.warning || '读取本地数据库失败');
    }
    const rows = snap.rows || [];
    if (!rows.length) {
      host.setAttribute('data-home-state', 'empty');
      host.removeAttribute('aria-busy');
      host.innerHTML = '';                       // 无个人数据：首页保持原样
      return;
    }
    const data = {
      continue: res[1] || [],
      recent: res[2] || [],
      favorites: res[3] || [],
      counts: res[4] || {},
      directions: { pending: true }
    };
    host.removeAttribute('aria-busy');
    host.setAttribute('data-home-skeleton', '0');
    homeRenderBlocks(prefs, data);

    // 方向统计较重：空闲时再算，算完只替换方向区块
    const run = function () {
      const slot = document.getElementById('hpDirections');
      if (!slot || !live()) return;
      homeLoadDirections(rows).then(function (state) {
        if (!live()) return;
        const host2 = document.getElementById('hpDirections');
        if (!host2) return;
        host2.innerHTML = homeDirectionsHtml({ items: state.items, windowDays: state.windowDays });
      }).catch(function () {
        if (!live()) return;
        const host2 = document.getElementById('hpDirections');
        if (host2) host2.innerHTML = homeDirectionsHtml({ error: true });
      });
    };
    if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 1200 });
    else setTimeout(run, 30);
  }).catch(function (err) {
    fail(err && err.message);
  });
}

// 首页容器出现/重建后自动挂载（搜索清空、前进后退、路由切换都走同一条路径）
function homeMaybeMount() {
  const host = document.getElementById('homePersonal');
  if (!host) return;
  if (host.getAttribute('data-home-bound') === '1') return;
  host.setAttribute('data-home-bound', '1');
  homeFillPersonal();
}

function homeScheduleMount() {
  if (_homeMountFrame) return;
  const run = function () { _homeMountFrame = 0; homeMaybeMount(); };
  // 部分环境（jsdom / 老浏览器）没有 rAF：退化成 setTimeout，语义一致
  _homeMountFrame = (typeof requestAnimationFrame === 'function')
    ? requestAnimationFrame(run) : setTimeout(run, 16);
}

function homeInstallWatcher() {
  if (_homeWatcher) return;
  const app = document.getElementById('app');
  if (!app || typeof MutationObserver !== 'function') return;
  _homeWatcher = true;
  new MutationObserver(function () { homeScheduleMount(); }).observe(app, { childList: true });
  homeMaybeMount();
}

function homeRefreshPersonal() {
  if (!isHomeRoute()) return;
  const host = document.getElementById('homePersonal');
  if (!host) return;
  homeFillPersonal();
}

function homeBoot() {
  homeInstallWatcher();
  const btn = document.getElementById('homePrefsBtn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', homeBoot);
else setTimeout(homeBoot, 0);

function homeSyncPresetButtons(key) {
  document.querySelectorAll('[data-home-preset]').forEach(function (btn) {
    const on = btn.getAttribute('data-home-preset') === key;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function homeModuleLabel(key) {
  const m = HOME_MODULES.filter(function (x) { return x.key === key; })[0];
  return m ? m.label : key;
}

// 首页设置：面板内的所有交互都只改偏好并局重绘模块，不重建整页（焦点不会丢）
document.addEventListener('click', function (e) {
  const t = e.target;
  if (!t || !t.closest) return;

  if (t.closest('#homePrefsBtn')) {
    e.preventDefault();
    const panel = document.getElementById('homePrefsPanel');
    if (!panel) return;
    if (panel.hidden) homePrefsOpen(); else homePrefsClose(false);
    return;
  }
  if (t.closest('[data-home-close]')) {
    e.preventDefault();
    homePrefsClose(true);
    return;
  }
  const preset = t.closest('[data-home-preset]');
  if (preset) {
    e.preventDefault();
    const key = preset.getAttribute('data-home-preset');
    const p = HOME_PRESETS.filter(function (x) { return x.key === key; })[0];
    if (!p) return;
    const prefs = homeReadPrefs();
    prefs.order = p.order.slice();
    homeWritePrefs(prefs);
    homeSyncPresetButtons(p.key);
    homeRefreshPersonal();
    homePrefsStatus('已切换为「' + p.label + '」');
    return;
  }
  if (t.closest('[data-home-reset]')) {
    e.preventDefault();
    homeResetPrefs();
    const panel = document.getElementById('homePrefsPanel');
    if (panel && !panel.hidden) {
      panel.innerHTML = homePrefsPanelHtml(homeReadPrefs());
      const again = panel.querySelector('[data-home-reset]');
      if (again) { try { again.focus(); } catch (err) { /* 忽略 */ } }
      homePrefsStatus('已恢复默认布局');
    }
    homeRefreshPersonal();
    return;
  }
  if (t.closest('[data-home-retry]')) {
    e.preventDefault();
    homeFillPersonal();
  }
});

document.addEventListener('change', function (e) {
  const box = e.target && e.target.closest ? e.target.closest('[data-home-module]') : null;
  if (!box) return;
  const key = box.getAttribute('data-home-module');
  const prefs = homeReadPrefs();
  const hidden = prefs.hidden.filter(function (k) { return k !== key; });
  if (!box.checked) hidden.push(key);
  prefs.hidden = hidden;
  homeWritePrefs(prefs);
  homeRefreshPersonal();
  homePrefsStatus(box.checked
    ? '已显示「' + homeModuleLabel(key) + '」'
    : '已隐藏「' + homeModuleLabel(key) + '」（记录不会删除）');
  // 面板没有重建，焦点保持在当前复选框上
  try { box.focus(); } catch (err) { /* 忽略 */ }
});

document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  const panel = document.getElementById('homePrefsPanel');
  if (!panel || panel.hidden) return;
  homePrefsClose(true);
});

// ============================================
// Page Renderers
// ============================================

const _homeCardCache = new Map();
const HOME_CARD_CACHE_MAX = 800;

function homeCardHtml(post) {
  const excerpt = getExcerpt(post);
  const tags = post.tags || [];
  const minutes = postMinutes(post);
  const sig = String(post.id || '') + '\u0001' + String(post.title || '') + '\u0001' +
    String(post.date || '') + '\u0001' + minutes + '\u0001' + excerpt + '\u0001' + tags.join(',');
  const cached = _homeCardCache.get(post.id);
  if (cached && cached.sig === sig) return cached.html;
  const html = `
    <article class="article-card" data-href="#/post/${post.id}" tabindex="0" onclick="location.hash = '#/post/${post.id}'">
      <h2 class="article-card-title">
        <a href="#/post/${post.id}">${escapeHtml(post.title)}</a>
      </h2>
      <p class="article-card-excerpt">${escapeHtml(excerpt)}</p>
      <div class="article-card-meta">
        <span class="meta-item">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
          </svg>
          ${formatDate(post.date)}
        </span>
        <span class="meta-item">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
          </svg>
          ${minutes} 分钟阅读
        </span>
        <div class="article-card-tags">
          ${tags.map(t => `<span class="tag" onclick="event.stopPropagation(); location.hash='#/tags/${jsInline(t)}'">${escapeHtml(t)}</span>`).join('')}
        </div>
      </div>
    </article>
  `;
  if (_homeCardCache.size >= HOME_CARD_CACHE_MAX && !_homeCardCache.has(post.id)) {
    const oldest = _homeCardCache.keys().next().value;
    _homeCardCache.delete(oldest);
  }
  _homeCardCache.set(post.id, { sig: sig, html: html });
  return html;
}

function renderHome() {
  if (searchQuery.trim()) {
    return renderGlobalSearch(searchQuery.trim());
  }
  const filtered = filterPosts(getAllPosts(), '', null);

  if (filtered.length === 0) {
    return `
      <div class="empty-state">
        <div class="empty-state-icon">🔍</div>
        <p>没有找到相关文章</p>
      </div>
    `;
  }

  // 首页此前没有页面标题层级，直接从文章卡片开始；这里补上标题、篇数与更新时间
  const latestDate = filtered
    .map(post => String(post.date || ''))
    .filter(Boolean)
    .sort()
    .slice(-1)[0] || '';
  const latestMonth = latestDate ? latestDate.slice(0, 7) : '';
  const homeHead = `
    <header class="home-head">
      <div class="home-head-row">
        <h1 class="page-title">文章</h1>
        <button type="button" class="home-prefs-btn" id="homePrefsBtn" aria-expanded="false"
                aria-controls="homePrefsPanel">⚙ 首页设置</button>
      </div>
      <p class="page-desc">机器人、工业自动化与人工智能的技术笔记</p>
      <p class="home-meta">共 ${filtered.length} 篇${latestMonth ? ` · 更新至 ${escapeHtml(latestMonth)}` : ''}</p>
    </header>
    <div class="home-prefs" id="homePrefsPanel" hidden aria-label="首页个人模块设置"></div>
  `;

  const cards = filtered.map(homeCardHtml).join('');

  // 个人模块容器：同步输出的只是占位，异步填充；任何失败都不影响文章列表。
  // 位置放在文章列表之后：文章内容优先可见，且不改变既有首页选择器契约
  // （#app a[href^="#/post/"] 的前 N 个仍然是文章卡片里的链接）。
  const personal = `
    <div class="home-personal" id="homePersonal" data-home-personal="1" data-home-state="loading" aria-busy="true">
      <div class="hp-loading" role="status">正在加载你的学习概览…</div>
    </div>
  `;

  return `${homeHead}<div class="article-list">${cards}</div>${personal}`;
}

// ============================================
// 统一搜索结果模型（只在内存中整理，不改动任何生成数据格式）
// { type, id, title, description, matchedFields, score, targetUrl, snippet }
// ============================================
const SEARCH_TYPE_ORDER = { post: 0, series: 1, route: 2, lab: 3, course: 4, paper: 5, material: 6 };

// 普通字段：完整串命中 > 受控别名等价串 > 多词 AND（literal / alias）> 相关概念（只补召回）> 无命中
function matchSearchFieldText(lower, q) {
  if (!lower || !q.raw) return { count: 0 };
  const count = countSearchHits(lower, q.raw);
  if (count) return { count: count };
  const variants = q.variants || [];
  for (let i = 0; i < variants.length; i++) {
    const hit = countSearchHits(lower, variants[i]);
    if (hit) return { count: hit, via: variants[i] };
  }
  if (q.tokens.length > 1) {
    const m = searchTokenMatch(lower, q);
    if (m.ok && m.related) return { count: 1, related: true };
    if (m.ok) return m.alias ? { count: 1, via: 'alias' } : { count: 1 };
  }
  return { count: 0 };
}

function matchSearchField(obj, field, q) {
  return matchSearchFieldText(searchLowerText(obj, field), q);
}

// 标题：完整匹配 > 前缀匹配 > 部分匹配
// 别名只参与前缀 / 部分匹配，永远不会产生 TITLE_EXACT，精确标题契约不受影响。
// 相关概念（AGV↔RGV、IQL↔CQL）不参与标题匹配，只能通过字段级 related 命中补充召回。
function matchSearchTitleText(titleLower, q) {
  const title = String(titleLower == null ? '' : titleLower).trim();
  if (!title || !q.raw) return { rank: 0, count: 0 };
  if (title === q.raw) return { rank: SEARCH_RANK.TITLE_EXACT, count: 1 };
  if (title.indexOf(q.raw) === 0) return { rank: SEARCH_RANK.TITLE_PREFIX, count: 1 };
  if (title.indexOf(q.raw) !== -1) return { rank: SEARCH_RANK.TITLE_PARTIAL, count: 1 };
  const variants = q.variants || [];
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i];
    if (!v) continue;
    if (title.indexOf(v) === 0) return { rank: SEARCH_RANK.TITLE_PREFIX, count: 1, via: v };
    if (title.indexOf(v) !== -1) return { rank: SEARCH_RANK.TITLE_PARTIAL, count: 1, via: v };
  }
  if (q.tokens.length > 1) {
    const m = searchTokenMatch(title, q);
    if (m.ok && !m.related) {
      return m.alias
        ? { rank: SEARCH_RANK.TITLE_PARTIAL, count: 1, via: 'alias' }   // 中英混合多词同标题（别名命中，无字面倾斜）
        : { rank: SEARCH_RANK.TITLE_PARTIAL, count: 1 };
    }
  }
  return { rank: 0, count: 0 };
}

function matchSearchTitle(obj, field, q) {
  return matchSearchTitleText(searchLowerText(obj, field), q);
}

// spec.fields: [{obj, field, level: title|meta|desc|body, label}]
function buildSearchResult(type, spec, q) {
  let rank = 0, bonus = 0;
  let titleRank = 0, titleLiteral = false;   // 最高标题等级只与它自己的来源绑定
  let matched = null, aliasFields = null, relatedFields = null, hits = null;
  const multi = q.tokens.length > 1;
  const fieldTexts = multi ? [] : null;
  const fields = spec.fields;
  for (let fi = 0; fi < fields.length; fi++) {
    const f = fields[fi];
    const text = searchLowerText(f.obj, f.field);
    if (multi) fieldTexts.push(text);
    const m = (f.level === 'title')
      ? matchSearchTitleText(text, q)
      : matchSearchFieldText(text, q);
    if (!m || !m.count) continue;
    if (!matched) { matched = []; aliasFields = []; relatedFields = []; hits = Object.create(null); }
    matched.push(f.label);
    hits[f.label] = m.count;
    if (m.related) relatedFields.push(f.label);
    else if (m.via) aliasFields.push(f.label);
    if (f.level === 'title') {
      const literal = !m.via && !m.related;
      // D5：等级与来源来自同一个字段。不能拿字段 A 的别名前缀，
      // 再借字段 B 的字面部分匹配把整条结果标成“字面前缀”。
      if (m.rank > titleRank || (m.rank === titleRank && literal && !titleLiteral)) {
        titleRank = m.rank;
        titleLiteral = literal;
      }
      rank = Math.max(rank, m.rank);
    } else if (m.related) {
      // 相关概念只补召回：无论命中哪个字段都压到 BODY 档，且不加任何字面 bonus
      rank = Math.max(rank, SEARCH_RANK.BODY);
    } else {
      const levelRank = f.level === 'meta' ? SEARCH_RANK.META
        : f.level === 'desc' ? SEARCH_RANK.DESC : SEARCH_RANK.BODY;
      rank = Math.max(rank, levelRank);
      // 别名派生命中只补召回、不加分：同一等级里"真正写出来的词"仍然排在前面，
      // 因此别名不会把只靠等价写法命中的结果顶到字面命中之前。
      if (!m.via) {
        const cfg = SEARCH_BONUS[f.level] || SEARCH_BONUS.body;
        bonus += cfg.base + Math.min(m.count, SEARCH_HIT_CAP) * cfg.step;
      }
    }
  }

  // D6：跨字段概念覆盖独立于单字段命中计算，不会因为已经存在 related 命中而被跳过。
  // 只有每个 token 都由 literal / 严格等价写法覆盖，且来自至少两个字段，才算完整覆盖。
  const evidence = multi ? searchTokenEvidence(fieldTexts, q) : null;
  const coverageCross = !!(evidence && evidence.ok && evidence.coverage);
  if (!matched && evidence && evidence.ok) {
    // 关键词分散在不同字段也算命中（最低优先级）；别名/相关概念命中不加分
    matched = []; aliasFields = []; relatedFields = []; hits = Object.create(null);
    rank = SEARCH_RANK.BODY;
    matched.push(evidence.related ? 'related' : 'tokens');
    if (evidence.related) relatedFields.push('tokens');
    else if (!evidence.allLiteral) aliasFields.push('tokens');
  }
  if (!rank) return null;

  // 分层评分：等级 × 1000 + 来源层 × 100 + 辅助分（≤99）。
  // 同等级内字面标题固定高于别名标题；跨字段完整覆盖固定高于单概念相关召回；
  // 辅助分永远无法跨过一层，最多只能改变同一层内的次序。
  let band = 0;
  if (rank >= SEARCH_RANK.TITLE_PARTIAL && rank < SEARCH_RANK.TITLE_EXACT) {
    band = titleLiteral ? SEARCH_TITLE_BAND.literal : SEARCH_TITLE_BAND.alias;
  } else if (rank === SEARCH_RANK.BODY) {
    if (coverageCross) band = SEARCH_BODY_BAND.coverage;
    else if (evidence && evidence.ok && !evidence.related) {
      band = evidence.singleLiteral ? SEARCH_BODY_BAND.literalToken : SEARCH_BODY_BAND.aliasToken;
    } else {
      band = SEARCH_BODY_BAND.related;
    }
  }
  return {
    type: type,
    id: spec.id,
    title: spec.title || '',
    description: spec.description || '',
    matchedFields: matched,
    aliasFields: aliasFields,
    relatedFields: relatedFields,
    crossFieldCoverage: coverageCross,
    score: rank * SEARCH_RANK_SCALE + band * SEARCH_SOURCE_BAND + Math.min(Math.max(bonus, 0), SEARCH_AUX_CAP),
    targetUrl: spec.targetUrl,
    snippet: (typeof spec.snippet === 'function') ? spec.snippet(q, hits) : null,
    order: spec.order || 0,
    hits: hits
  };
}

// 同分按原始顺序 → 类型 → id，保证结果顺序稳定可复现
function compareSearchResults(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if (a.order !== b.order) return a.order - b.order;
  if (a.type !== b.type) return (SEARCH_TYPE_ORDER[a.type] || 9) - (SEARCH_TYPE_ORDER[b.type] || 9);
  return String(a.id).localeCompare(String(b.id));
}

// ============================================
// M3B：技术导航内容发现（系列 / 路线 / 实验室）
// 只读派生自 TechNavigation 运行时模型与 STATIC_META 的 /lab/* 元数据，
// 不建第二份内容库；模型里不存在的内容不会生成入口，因此不会留死链。
// ============================================
let _searchDiscoveryStore = null;   // {stamp, model, entries, bySeriesName}
let _techNavState = 'idle';         // idle | loading | ready | error

function techNavSearchState() {
  if (typeof TechNavigation !== 'undefined' && TechNavigation) return 'ready';
  return _techNavState;
}

function invalidateSearchDiscovery() { _searchDiscoveryStore = null; }

// 技术入口索引的缓存指纹：覆盖"入口会跟着变"的全部字段（文章集合、系列名、系列内顺序）。
// 只用文章总数会在"同数量替换 / 系列改名"时误判缓存有效，这里用内容哈希，成本远低于重建模型。
function searchDiscoverySignature(posts) {
  const list = Array.isArray(posts) ? posts : [];
  let h = 2166136261;
  const feed = function (s) {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  };
  feed('n' + list.length + ';');
  for (let i = 0; i < list.length; i++) {
    const p = list[i] || {};
    feed(String(p.id || '') + '\u0001' + String(p.series || '') + '\u0001' +
      (p.seriesOrder == null ? '' : String(p.seriesOrder)) + '\u0002');
  }
  return list.length + ':' + (h >>> 0).toString(36);
}

function searchDiscoveryLabs() {
  const labs = [];
  Object.keys(STATIC_META).forEach(function (key) {
    if (key.indexOf('/lab/') !== 0) return;
    const meta = STATIC_META[key] || [];
    labs.push({
      slug: key.slice('/lab/'.length),
      title: meta[0] || '',
      description: meta[1] || '',
      aliases: []
    });
  });
  return labs;
}

function searchDiscoveryStore() {
  if (typeof TechNavigation === 'undefined' || !TechNavigation) return null;
  // 旧版本缓存可能只带 renderPage、没有 buildModel：直接视为"索引不可用"，不抛错
  if (typeof TechNavigation.buildModel !== 'function') return null;
  const posts = getAllPosts();
  const sig = searchDiscoverySignature(posts);
  // 运行时技术导航模型只有在"构建时指纹 === 当前文章指纹"时才允许复用：
  // 否则它可能来自更早的文章数据（同数量替换、系列改名后 length 不变），会覆盖真实数据。
  const reusable = _techModel && _techModelSig && _techModelSig === sig ? _techModel : null;
  if (_searchDiscoveryStore && _searchDiscoveryStore.sig === sig &&
      (!reusable || _searchDiscoveryStore.model === reusable)) {
    return _searchDiscoveryStore;
  }
  let built = reusable;
  if (!built) {
    try { built = TechNavigation.buildModel(posts, null); } catch (e) { built = null; }
  }
  if (!built) return null;
  const api = searchDiscoveryApi();
  if (!api) return null;
  const entries = api.buildEntries({ model: built, labs: searchDiscoveryLabs() });
  const bySeriesName = Object.create(null);
  (built.core || []).concat(built.extras || []).forEach(function (s) {
    if (s && s.name) bySeriesName[String(s.name)] = { slug: s.slug, code: s.code || '' };
  });
  _searchDiscoveryStore = { sig: sig, model: built, entries: entries, bySeriesName: bySeriesName };
  return _searchDiscoveryStore;
}

function collectDiscoveryResults(q, store) {
  const state = techNavSearchState();
  if (!q.raw || !store) return { items: [], state: state === 'error' ? 'error' : (state === 'ready' ? 'unavailable' : state) };
  const items = [];
  store.entries.forEach(function (entry, i) {
    const r = buildSearchResult(entry.type, {
      id: entry.id,
      title: entry.title,
      description: entry.desc,
      targetUrl: entry.targetUrl,
      order: i,
      fields: [
        { obj: entry, field: 'title', level: 'title', label: 'title' },
        { obj: entry, field: 'code', level: 'title', label: 'code' },
        { obj: entry, field: 'terms', level: 'meta', label: 'terms' },
        { obj: entry, field: 'desc', level: 'desc', label: 'summary' }
      ],
      snippet: function (qq, hits) {
        return (hits.summary && entry.desc)
          ? makeSearchSnippet(entry.desc, qq, '简介', SEARCH_SNIPPET_MAX) : null;
      }
    }, q);
    if (!r) return;
    r.kind = entry.type;
    r.kindLabel = entry.kindLabel;
    r.code = entry.code || '';
    r.subtitle = discoverySubtitle(entry);
    items.push(r);
  });
  items.sort(compareSearchResults);
  return { items: items, state: 'ready' };
}

function discoverySubtitle(entry) {
  if (entry.type === 'series') return [entry.code, '技术系列'].filter(Boolean).join(' · ');
  if (entry.type === 'route') return [entry.code, '学习路线'].filter(Boolean).join(' · ');
  return '交互实验室';
}

let _searchSpecsCache = { sig: '', specs: null };
const _searchResultCache = new Map();
const SEARCH_RESULT_CACHE_MAX = 12;
let _searchDataIds = typeof WeakMap === 'function' ? new WeakMap() : null;
let _searchDataIdSeq = 0;

function searchArrayId(arr) {
  if (!arr || !_searchDataIds) return 'x';
  let id = _searchDataIds.get(arr);
  if (!id) { id = ++_searchDataIdSeq; _searchDataIds.set(arr, id); }
  return String(id);
}

function searchDataSignature(posts) {
  const user = (typeof USER_POSTS !== 'undefined' && Array.isArray(USER_POSTS)) ? USER_POSTS : null;
  const courses = (typeof COURSES !== 'undefined' && Array.isArray(COURSES)) ? COURSES : null;
  const notes = (typeof COURSE_NOTES !== 'undefined' && COURSE_NOTES) ? COURSE_NOTES : null;
  const papers = (typeof PAPERS !== 'undefined' && Array.isArray(PAPERS)) ? PAPERS : null;
  const mats = (typeof LEARNING_MATERIALS !== 'undefined' && Array.isArray(LEARNING_MATERIALS)) ? LEARNING_MATERIALS : null;
  let nh = 2166136261;
  if (notes) {
    const keys = Object.keys(notes);
    nh ^= keys.length;
    for (let i = 0; i < keys.length; i++) {
      const n = notes[keys[i]] || {};
      const s = keys[i] + '\u0001' + String(n.summary || '') + '\u0001' + String(n.notes || '');
      for (let j = 0; j < s.length; j++) { nh ^= s.charCodeAt(j); nh = Math.imul(nh, 16777619); }
    }
  }
  let postContentState = '';
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    postContentState += (p.excerpt ? 'e' : String((cachedPostContent(p) || '').length)) + ',';
  }
  return [
    _allPostsSignature(),
    user ? user.length : -1,
    courses ? searchArrayId(courses) + ':' + courses.length : '-',
    notes ? searchArrayId(notes) + ':' + (nh >>> 0).toString(36) : '-',
    papers ? searchArrayId(papers) + ':' + papers.length : '-',
    mats ? searchArrayId(mats) + ':' + mats.length : '-',
    dataReady('courses') ? '1' : '0', dataReady('papers') ? '1' : '0',
    searchDiscoveryApi() ? '1' : '0',
    postContentState
  ].join('|');
}

function buildSearchSpecs(posts) {
  let order = 0;
  const postSpecs = posts.map(function (post) {
    return {
      type: 'post',
      id: post.id,
      title: post.title || '',
      description: post.excerpt || getExcerpt(post),
      targetUrl: '#/post/' + post.id,
      order: order++,
      fields: [
        { obj: post, field: 'title', level: 'title', label: 'title' },
        { obj: post, field: 'tags', level: 'meta', label: 'tags' },
        { obj: post, field: 'excerpt', level: 'desc', label: 'excerpt' },
        { obj: post, field: 'content', level: 'body', label: 'content' }
      ],
      snippet: function (qq, hits) {
        if (hits.content) {
          const body = cachedPostContent(post);
          if (body) return makeSearchSnippet(body, qq, '正文', SEARCH_SNIPPET_MAX);
        }
        if (hits.excerpt && post.excerpt) {
          return makeSearchSnippet(post.excerpt, qq, '摘要', SEARCH_SNIPPET_MAX);
        }
        return null;
      },
      meta: { tags: post.tags || [], date: post.date || '', seriesName: post.series || '' }
    };
  });

  const courseSpecs = [];
  if (dataReady('courses')) {
    COURSES.forEach(function (c) {
      const note = (typeof COURSE_NOTES !== 'undefined' && COURSE_NOTES[c.id]) ? COURSE_NOTES[c.id] : null;
      const fields = [
        { obj: c, field: 'name', level: 'title', label: 'title' },
        { obj: c, field: 'category', level: 'meta', label: 'category' },
        { obj: c, field: 'description', level: 'desc', label: 'description' }
      ];
      if (note) {
        fields.push({ obj: note, field: 'summary', level: 'desc', label: 'summary' });
        fields.push({ obj: note, field: 'notes', level: 'body', label: 'notes' });
      }
      courseSpecs.push({
        type: 'course',
        id: c.id,
        title: c.name || '',
        description: [c.category, c.description].filter(Boolean).join(' · '),
        targetUrl: '#/course/' + encodeURIComponent(c.id),
        order: order++,
        fields: fields,
        snippet: function (qq, hits) {
          if (note && (hits.notes || hits.summary)) {
            return makeSearchSnippet(noteText(note), qq, '课程笔记', SEARCH_SNIPPET_MAX);
          }
          if (hits.description && c.description) {
            return makeSearchSnippet(c.description, qq, '课程简介', SEARCH_SNIPPET_MAX);
          }
          return null;
        },
        meta: { category: c.category || '', hasNotes: !!note }
      });
    });
  }

  const paperSpecs = [];
  const materialSpecs = [];
  if (dataReady('papers')) {
    PAPERS.forEach(function (p) {
      paperSpecs.push({
        type: 'paper',
        id: paperTargetKey(p),
        title: p.title || '',
        description: p.authors || '',
        targetUrl: papersDeepLink('paper', paperTargetKey(p)),
        order: order++,
        fields: [
          { obj: p, field: 'title', level: 'title', label: 'title' },
          { obj: p, field: 'authors', level: 'meta', label: 'authors' },
          { obj: p, field: 'category', level: 'meta', label: 'category' },
          { obj: p, field: 'abstract', level: 'body', label: 'abstract' }
        ],
        snippet: function (qq, hits) {
          return hits.abstract && p.abstract
            ? makeSearchSnippet(p.abstract, qq, '论文摘要', SEARCH_SNIPPET_MAX) : null;
        },
        meta: { authors: p.authors || '' }
      });
    });

    if (typeof LEARNING_MATERIALS !== 'undefined') {
      LEARNING_MATERIALS.forEach(function (m) {
        // 持久 ID（或旧数据的 lgx: 稳定键）原样保留，绝不使用数组下标
        const key = materialTargetKey(m);
        materialSpecs.push({
          type: 'material',
          id: key,
          title: m.name || '',
          description: [m.category, m.subcategory].filter(Boolean).join(' · '),
          targetUrl: papersDeepLink('material', key),
          order: order++,
          fields: [
            { obj: m, field: 'name', level: 'title', label: 'title' },
            { obj: m, field: 'category', level: 'meta', label: 'category' },
            { obj: m, field: 'subcategory', level: 'meta', label: 'subcategory' },
            { obj: m, field: 'type', level: 'meta', label: 'type' }
          ],
          snippet: null,
          meta: { category: m.category || '', subcategory: m.subcategory || '' }
        });
      });
    }
  }
  return { postSpecs: postSpecs, courseSpecs: courseSpecs, paperSpecs: paperSpecs, materialSpecs: materialSpecs };
}

function collectSearchResults(query) {
  const q = searchQueryOf(query);
  const sources = searchSourceStatus();
  const incomplete = SEARCH_SOURCE_KEYS.some(function (k) { return sources[k] !== 'ready'; });
  const hasError = SEARCH_SOURCE_KEYS.some(function (k) { return sources[k] === 'error'; });
  const groups = { post: [], course: [], paper: [], material: [] };
  const store = searchDiscoveryStore();
  const discoveryState = techNavSearchState();
  if (!q.raw) {
    return { groups: groups, total: 0, discovery: [], discoveryState: discoveryState,
      sources: sources, incomplete: incomplete, hasError: hasError, query: q };
  }
  const posts = getAllPosts();
  const dataSig = searchDataSignature(posts);
  const cacheKey = q.raw + '\u0000' + dataSig + '\u0000' + discoveryState + '\u0000' +
    (store ? store.sig : '') + '\u0000' + SEARCH_SOURCE_KEYS.map(function (k) { return sources[k] || ''; }).join(',');
  const cached = _searchResultCache.get(cacheKey);
  if (cached) {
    cached.query = q;
    cached.sources = sources;
    return cached;
  }
  let specs = _searchSpecsCache.specs;
  if (!specs || _searchSpecsCache.sig !== dataSig) {
    specs = buildSearchSpecs(posts);
    _searchSpecsCache = { sig: dataSig, specs: specs };
  }

  for (let i = 0; i < specs.postSpecs.length; i++) {
    const sp = specs.postSpecs[i];
    const r = buildSearchResult('post', sp, q);
    if (r) {
      r.tags = sp.meta.tags;
      r.date = sp.meta.date;
      r.seriesName = sp.meta.seriesName;
      const meta = (store && sp.meta.seriesName) ? store.bySeriesName[sp.meta.seriesName] : null;
      if (meta) { r.seriesSlug = meta.slug; r.seriesCode = meta.code; }
      groups.post.push(r);
    }
  }
  for (let i = 0; i < specs.courseSpecs.length; i++) {
    const sp = specs.courseSpecs[i];
    const r = buildSearchResult('course', sp, q);
    if (r) { r.category = sp.meta.category; r.hasNotes = sp.meta.hasNotes; groups.course.push(r); }
  }
  for (let i = 0; i < specs.paperSpecs.length; i++) {
    const sp = specs.paperSpecs[i];
    const r = buildSearchResult('paper', sp, q);
    if (r) { r.authors = sp.meta.authors; groups.paper.push(r); }
  }
  for (let i = 0; i < specs.materialSpecs.length; i++) {
    const sp = specs.materialSpecs[i];
    const r = buildSearchResult('material', sp, q);
    if (r) { r.category = sp.meta.category; r.subcategory = sp.meta.subcategory; groups.material.push(r); }
  }

  Object.keys(groups).forEach(function (k) { groups[k].sort(compareSearchResults); });
  const total = groups.post.length + groups.course.length + groups.paper.length + groups.material.length;
  const discovery = collectDiscoveryResults(q, store);
  const bundle = {
    groups: groups, total: total,
    discovery: discovery.items, discoveryState: discovery.state,
    sources: sources, incomplete: incomplete, hasError: hasError, query: q
  };
  if (_searchResultCache.size >= SEARCH_RESULT_CACHE_MAX) {
    const oldest = _searchResultCache.keys().next().value;
    _searchResultCache.delete(oldest);
  }
  _searchResultCache.set(cacheKey, bundle);
  return bundle;
}

// 数据源加载状态：明确列出已加载 / 加载中 / 加载失败的类别与重试入口
function renderSearchSourceStatus(sources) {
  let html = '<div class="search-sources-status" id="searchSourcesStatus" role="status" aria-live="polite">';
  const ready = SEARCH_SOURCE_KEYS.filter(function (k) { return sources[k] === 'ready'; });
  html += '<div class="search-sources-summary">已加载 ' + ready.length + '/' + SEARCH_SOURCE_KEYS.length +
    ' 类：' + escapeHtml(ready.map(function (k) { return SEARCH_SOURCE_LABELS[k]; }).join('、')) + '</div>';
  html += '<div class="search-source-badges">';
  SEARCH_SOURCE_KEYS.forEach(function (k) {
    const st = sources[k];
    const tail = st === 'ready' ? ' ✓ 已加载'
      : st === 'loading' ? ' ⏳ 加载中'
        : st === 'error' ? ' ⚠ 加载失败' : ' · 待加载';
    html += '<span class="search-source-badge ' + st + '">' +
      escapeHtml(SEARCH_SOURCE_LABELS[k] + tail) +
      (st === 'error' && k !== 'posts'
        ? ' <a href="#" data-retry-search-source="' + escapeHtml(k) + '">重试</a>' : '') +
      '</span>';
  });
  html += '</div></div>';
  return html;
}

// ============================================
// 搜索交互状态（Batch 8C-2）：分类筛选 / 排序 / 折叠 / 键盘选中 / 本地历史
// 全部是轻量 UI 状态，复用 collectSearchResults() 的结果，不新建第二套搜索数据结构。
// ============================================
const SEARCH_FILTER_TYPES = [
  { key: 'all', label: '全部' },
  { key: 'post', label: '文章' },
  { key: 'course', label: '课程' },
  { key: 'paper', label: '论文' },
  { key: 'material', label: '学习资料' }
];
const SEARCH_SORT_OPTIONS = ['relevance', 'title', 'date'];
const SEARCH_VISIBLE_LIMIT = 6;              // 每组默认渲染上限，只限制渲染不截断计算
const SEARCH_HISTORY_KEY = 'blog.searchHistory.v1';
const SEARCH_HISTORY_MAX = 10;
const SEARCH_DISCOVERY_LIMIT = 4;            // 技术入口面板默认条数：只做导航，不抢结果列表
const SEARCH_GROUP_LABELS = {
  post: '📝 文章', course: '📚 课程', paper: '📄 论文', material: '📎 学习资料'
};

let _searchFilterType = 'all';
let _searchSort = 'relevance';
let _searchExpanded = Object.create(null);
let _searchActiveIndex = -1;
let _lastSearchQuery = '';
let _renderResultIndex = 0;
let _searchHistoryCache = null;
let _searchHistoryStorageOk = true;

function resetSearchExpanded() { _searchExpanded = Object.create(null); }

// ---- 最近搜索历史：只存关键词字符串，仅浏览器本地，不上传、不与草稿 IndexedDB 混用 ----
function decodeSearchHistoryKey(v) {
  try { return decodeURIComponent(String(v == null ? '' : v)); } catch (e) { return ''; }
}

function dedupeSearchHistory(arr) {
  const seen = Object.create(null);
  const out = [];
  for (let i = 0; i < arr.length && out.length < SEARCH_HISTORY_MAX; i++) {
    const term = String(arr[i] == null ? '' : arr[i]).trim().slice(0, SEARCH_QUERY_MAX);
    if (!term || seen[term]) continue;
    seen[term] = 1;
    out.push(term);
  }
  return out;
}

function readSearchHistory() {
  if (_searchHistoryCache) return _searchHistoryCache;
  let arr = [];
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) arr = parsed;
    _searchHistoryStorageOk = true;
  } catch (e) {
    _searchHistoryStorageOk = false;        // 隐私模式 / 禁用存储：内存降级，不影响搜索
  }
  _searchHistoryCache = dedupeSearchHistory(arr);
  return _searchHistoryCache;
}

function saveSearchHistory(arr) {
  _searchHistoryCache = dedupeSearchHistory(arr);
  try {
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(_searchHistoryCache));
  } catch (e) {
    _searchHistoryStorageOk = false;
  }
  return _searchHistoryCache;
}

function recordSearchHistory(q) {
  const term = String(q == null ? '' : q).trim().slice(0, SEARCH_QUERY_MAX);
  if (!term) return;
  const rest = readSearchHistory().filter(function (x) { return x !== term; });
  saveSearchHistory([term].concat(rest));
}

function removeSearchHistory(q) {
  saveSearchHistory(readSearchHistory().filter(function (x) { return x !== q; }));
}

function clearSearchHistory() {
  _searchHistoryCache = [];                // 清空后不自动写回任何旧记录
  try { window.localStorage.removeItem(SEARCH_HISTORY_KEY); }
  catch (e) { _searchHistoryStorageOk = false; }
}

// ---- 排序：相关性完全沿用 collectSearchResults() 已排好的顺序 ----
function compareSearchByTitle(a, b) {
  const cmp = String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN', { sensitivity: 'base' });
  return cmp || compareSearchResults(a, b);
}

function reliableSearchDate(r) {
  // 只有带 YYYY-MM-DD 日期的文章才算「可靠日期」；课程 / 论文 / 资料绝不伪造
  return (r.type === 'post' && /^\d{4}-\d{2}-\d{2}/.test(r.date || '')) ? String(r.date).slice(0, 10) : '';
}

function compareSearchByDate(a, b) {
  const da = reliableSearchDate(a), db = reliableSearchDate(b);
  if (da && db && da !== db) return db.localeCompare(da);      // 新 → 旧
  if (da && !db) return -1;
  if (!da && db) return 1;
  return compareSearchResults(a, b);                           // 无可靠日期：稳定回退
}

function sortSearchGroup(list, type) {
  const copy = list.slice();                // 不改原始结果数组
  if (_searchSort === 'title') return copy.sort(compareSearchByTitle);
  if (_searchSort === 'date' && type === 'post') return copy.sort(compareSearchByDate);
  return copy;                              // relevance：原样复用 Batch 8C-1 的 score 排序
}

// ---- 控件与分组渲染 ----
function renderSearchControls(bundle) {
  const g = bundle.groups;
  const counts = {
    all: bundle.total, post: g.post.length, course: g.course.length,
    paper: g.paper.length, material: g.material.length
  };
  let html = '<div class="search-controls">';
  html += '<div class="search-filter-bar" id="searchFilterBar" role="group" aria-label="搜索结果分类筛选">';
  SEARCH_FILTER_TYPES.forEach(function (t) {
    const on = _searchFilterType === t.key;
    html += '<button type="button" class="search-filter-btn' + (on ? ' active' : '') +
      '" data-search-filter="' + t.key + '" aria-pressed="' + on + '">' +
      escapeHtml(t.label) + ' (' + counts[t.key] + ')</button>';
  });
  html += '</div>';
  html += '<div class="search-sort-wrap"><label for="searchSortSelect">排序</label>' +
    '<select id="searchSortSelect" data-search-sort="1" aria-label="搜索结果排序方式">';
  [['relevance', '相关性'], ['title', '标题 A–Z'], ['date', '最新文章优先（仅文章）']].forEach(function (o) {
    html += '<option value="' + o[0] + '"' + (_searchSort === o[0] ? ' selected' : '') + '>' +
      escapeHtml(o[1]) + '</option>';
  });
  html += '</select></div></div>';
  if (_searchSort === 'date') {
    html += '<div class="search-hint">「最新文章优先」只对有可靠发布日期的文章生效；' +
      '课程 / 论文 / 学习资料没有发布时间，保持相关性排序。</div>';
  }
  return html;
}

function renderSearchHistoryPanel() {
  const list = readSearchHistory();
  if (!list.length) return '';
  let html = '<div class="search-history" id="searchHistoryPanel">' +
    '<div class="search-history-head"><span>最近搜索（仅保存在此浏览器）</span>' +
    '<button type="button" class="search-history-clear" data-search-history-clear="1">清空</button></div>' +
    '<div class="search-history-list">';
  list.forEach(function (term) {
    const safe = escapeHtml(term);                       // 只作为文本节点，经 escapeHtml 输出
    // 属性只放百分号编码后的键：转义文本在 innerHTML 序列化时会回显 <，不能拼进属性
    const key = escapeHtml(encodeURIComponent(term));
    html += '<span class="search-history-chip">' +
      '<button type="button" class="search-history-term" data-search-history="' + key + '">' + safe + '</button>' +
      '<button type="button" class="search-history-remove" data-search-history-remove="' + key +
      '" aria-label="删除该搜索历史">×</button></span>';
  });
  html += '</div>';
  if (!_searchHistoryStorageOk) {
    html += '<div class="search-history-note">当前浏览器无法写入本地存储，历史仅保留到本次页面关闭。</div>';
  }
  html += '</div>';
  return html;
}

function searchResultAttrs(type, id) {
  const idx = _renderResultIndex++;
  return ' id="search-result-' + idx + '" data-search-result="1" data-result-index="' + idx +
    '" data-result-type="' + escapeHtml(type || '') + '" data-result-id="' + escapeHtml(id || '') +
    '" aria-selected="false"';
}

// ---- 键盘选中：只针对当前真正渲染出来的可见结果，避免指向已删除 DOM ----
function searchResultNodes() {
  const root = document.querySelector('[data-search-root]');
  if (!root) return [];
  return Array.prototype.slice.call(root.querySelectorAll('[data-search-result]'));
}

function resetSearchActive() {
  _searchActiveIndex = -1;
  const input = document.getElementById('searchInput');
  if (input) input.removeAttribute('aria-activedescendant');
}

function syncSearchActive() {
  const nodes = searchResultNodes();
  if (_searchActiveIndex >= nodes.length) _searchActiveIndex = -1;
  nodes.forEach(function (n, i) {
    const on = i === _searchActiveIndex;
    n.classList.toggle('search-result-active', on);
    n.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const input = document.getElementById('searchInput');
  if (input) {
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-controls', 'searchResults');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', nodes.length ? 'true' : 'false');
    if (_searchActiveIndex >= 0) input.setAttribute('aria-activedescendant', nodes[_searchActiveIndex].id);
    else input.removeAttribute('aria-activedescendant');
  }
  if (_searchActiveIndex >= 0) {
    try { nodes[_searchActiveIndex].scrollIntoView({ block: 'nearest' }); } catch (e) { /* jsdom 忽略 */ }
  }
}

function renderSearchGroup(type, list, q, excludeKey) {
  const remaining = excludeKey ? list.filter(function (r) {
    return searchResultKey(r) !== excludeKey;
  }) : list;
  if (!remaining.length) return '';
  const sorted = sortSearchGroup(remaining, type);
  const visible = _searchExpanded[type] ? sorted : sorted.slice(0, SEARCH_VISIBLE_LIMIT);
  const renderer = type === 'post' ? renderSearchPostResult
    : type === 'course' ? renderSearchCourseResult
      : type === 'paper' ? renderSearchPaperResult : renderSearchMaterialResult;
  const items = visible.map(function (r) { return renderer(r, q); }).join('');
  let html = '<div class="search-section-title">' + SEARCH_GROUP_LABELS[type] +
    ' (显示 ' + visible.length + ' / 共 ' + remaining.length + ')</div>';
  html += (type === 'post' ? '<div class="article-list">' : '') + items + (type === 'post' ? '</div>' : '');
  if (remaining.length > SEARCH_VISIBLE_LIMIT) {
    const expanded = !!_searchExpanded[type];
    html += '<button type="button" class="search-expand-btn" data-search-expand="' + type +
      '" aria-expanded="' + expanded + '">' +
      (expanded ? '收起' : '展开更多 (' + (remaining.length - visible.length) + ')') + '</button>';
  }
  return html;
}

function searchSnippetHtml(r) {
  if (!r || !r.snippet) return '';
  return '<div class="search-item-snippet"><span class="search-snippet-label">' +
    escapeHtml(r.snippet.source) + '命中</span>' + r.snippet.html + '</div>';
}

// 结果类型标识：让"文章 / 课程 / 论文 / 资料"在同一屏里一眼可分
const SEARCH_TYPE_BADGES = { post: '文章', course: '课程', paper: '论文', material: '资料' };

function searchTypeBadge(type) {
  const label = SEARCH_TYPE_BADGES[type];
  if (!label) return '';
  return '<span class="search-type-badge" data-search-type="' + escapeHtml(type) + '">' +
    escapeHtml(label) + '</span>';
}

// 技术系列归属：只在文章确实属于某个已收录系列时展示，链接直达系列页
function searchSeriesChip(r) {
  if (!r || !r.seriesSlug || !r.seriesName) return '';
  const label = [r.seriesCode, r.seriesName].filter(Boolean).join(' · ');
  return '<a class="search-series-chip" href="#/tech/series/' + escapeHtml(encodeURIComponent(r.seriesSlug)) +
    '" data-search-series="' + escapeHtml(r.seriesSlug) + '">' + escapeHtml(label) + '</a>';
}

// ============================================
// M3C-1：最佳匹配展示层
// 只复用 collectSearchResults() 的候选与 compareSearchResults() 排序，
// 不重新搜索、不建第二套索引、不改任何评分。最佳匹配只是把已存在的
// 全局首位高置信度结果提前展示，并在原分组中按 type + 稳定 ID 去掉。
// ============================================
const SEARCH_BEST_MATCH_LIMIT = 1;
const SEARCH_BEST_MATCH_TYPE_LABELS = {
  post: '文章', course: '课程', paper: '论文', material: '学习资料',
  series: '技术系列', route: '学习路线', lab: '实验室'
};

function searchResultKey(r) {
  return r ? String(r.type || '') + '\u0000' + String(r.id || '') : '';
}

function searchBestMatchTypeLabel(type) {
  return SEARCH_BEST_MATCH_TYPE_LABELS[type] || '内容';
}

// 匹配原因必须绑定最终得分的等级与来源层，不能看“是否存在别名字段”：
// 同一结果可能同时有字面命中的主标题和通过别名命中的次标题字段（如系列 code），
// 但最终等级由最高标题等级及其自身来源决定，较低等级的别名不能改写解释。
function searchBestMatchReason(r) {
  const score = (r && r.score) || 0;
  const rank = Math.floor(score / SEARCH_RANK_SCALE);
  const band = Math.floor((score % SEARCH_RANK_SCALE) / SEARCH_SOURCE_BAND);
  if (rank >= SEARCH_RANK.TITLE_EXACT) return '标题完全匹配';
  if (rank >= SEARCH_RANK.TITLE_PREFIX) {
    return band === SEARCH_TITLE_BAND.alias ? '等价术语命中标题' : '标题前缀匹配';
  }
  if (rank >= SEARCH_RANK.TITLE_PARTIAL) {
    return band === SEARCH_TITLE_BAND.alias ? '等价术语命中标题' : '标题片段匹配';
  }
  return '标题命中';
}

function isHighConfidenceSearchResult(r) {
  if (!r) return false;
  const rank = Math.floor((r.score || 0) / SEARCH_RANK_SCALE);
  if (rank < SEARCH_RANK.TITLE_PARTIAL) return false;
  const fields = r.matchedFields || [];
  const related = r.relatedFields || [];
  // 只靠 related 召回的结果 rank 已被压到 BODY；这里再要求存在一个
  // 非 related 的标题级字段，避免把低置信度相关召回包装成最佳匹配。
  return fields.some(function (f) {
    return (f === 'title' || f === 'code') && related.indexOf(f) === -1;
  });
}

function collectSearchCandidates(bundle) {
  const all = [];
  const seen = Object.create(null);
  const push = function (r) {
    if (!r) return;
    const key = searchResultKey(r);
    if (!key || seen[key]) return;
    seen[key] = 1;
    all.push(r);
  };
  ['post', 'course', 'paper', 'material'].forEach(function (t) {
    ((bundle && bundle.groups && bundle.groups[t]) || []).forEach(push);
  });
  ((bundle && bundle.discovery) || []).forEach(push);
  return all;
}

// 统一展示资格：只在「全部 + 相关性」下考虑；数据源或技术导航未就绪时
// 明确降级，绝不拿局部结果冒充全局最优。
function selectSearchBestMatch(bundle) {
  if (_searchFilterType !== 'all' || _searchSort !== 'relevance') return { state: 'hidden' };
  if (!bundle) return { state: 'empty' };
  if (bundle.incomplete) {
    return { state: 'degraded', message: bundle.hasError
      ? '部分数据源加载失败，最佳匹配暂不展示，避免用局部结果冒充全局最优；可先重试失败的数据源。'
      : '仍有数据源正在加载，最佳匹配暂不展示，避免用局部结果冒充全局最优。' };
  }
  if (bundle.discoveryState !== 'ready') {
    return { state: 'degraded', message: '技术导航索引尚未就绪，最佳匹配暂不展示；文章、课程、论文与学习资料搜索不受影响。' };
  }
  const candidates = collectSearchCandidates(bundle);
  if (!candidates.length) return { state: 'empty' };
  candidates.sort(compareSearchResults);
  const top = candidates.slice(0, SEARCH_BEST_MATCH_LIMIT)[0];
  if (!isHighConfidenceSearchResult(top)) return { state: 'none' };
  return { state: 'ready', result: top, reason: searchBestMatchReason(top) };
}

function renderSearchBestMatchCard(r, query) {
  if (r.type === 'post') return renderSearchPostResult(r, query);
  if (r.type === 'course') return renderSearchCourseResult(r, query);
  if (r.type === 'paper') return renderSearchPaperResult(r, query);
  if (r.type === 'material') return renderSearchMaterialResult(r, query);
  if (r.type === 'series' || r.type === 'route' || r.type === 'lab') {
    const q = searchQueryOf(query);
    const attrs = searchResultAttrs(r.type, r.id);
    return '<a class="search-best-match-entry" ' + attrs +
      ' data-href="' + escapeHtml(r.targetUrl) + '" href="' + escapeHtml(r.targetUrl) + '">' +
      '<span class="search-best-match-entry-badge">' + escapeHtml(searchBestMatchTypeLabel(r.type)) + '</span>' +
      '<span class="search-best-match-entry-main">' +
      '<span class="search-best-match-entry-title">' + highlightMatch(r.title, q) + '</span>' +
      '<span class="search-best-match-entry-sub">' + escapeHtml(r.subtitle || r.description || '') + '</span>' +
      '</span><span class="search-best-match-entry-go">进入 →</span></a>';
  }
  return '';
}

function renderSearchBestMatch(best, query) {
  if (!best || best.state !== 'ready' || !best.result) return '';
  const r = best.result;
  const card = renderSearchBestMatchCard(r, query);
  if (!card) return '';
  return '<section class="search-best-match" data-best-match="1" aria-label="最佳匹配">' +
    '<div class="search-best-match-head">' +
    '<span class="search-best-match-kicker">⭐ 最佳匹配</span>' +
    '<span class="search-best-match-confidence" data-best-match-confidence="high">高置信度</span>' +
    '<span class="search-best-match-type">' + escapeHtml(searchBestMatchTypeLabel(r.type)) + '</span>' +
    '<span class="search-best-match-reason" data-best-match-reason="' + escapeHtml(best.reason) + '">' +
    escapeHtml(best.reason) + '</span></div>' +
    '<div class="search-best-match-body">' + card + '</div></section>';
}

function renderSearchBestMatchDegraded(message) {
  if (!message) return '';
  return '<div class="search-best-match-degraded" data-best-match-degraded="1" role="status">' +
    '最佳匹配已降级：' + escapeHtml(message) + '</div>';
}

// 技术入口面板：系列 / 路线 / 实验室。与四类结果共用 <mark> 高亮与键盘选中契约。
// excludeKey 用于最佳匹配去重：被提升的入口不能再出现在原面板里。
function renderSearchDiscovery(bundle, query, excludeKey) {
  const q = searchQueryOf(query);
  const all = bundle.discovery || [];
  const items = all.filter(function (r) {
    return !excludeKey || searchResultKey(r) !== excludeKey;
  });
  // 被提升为最佳匹配的技术入口在面板顶部保留一个不可聚焦的“已提升”指路条：
  // 面板顺序与访问能力不退化，但不会产生第二个键盘焦点或重复的结果卡片。
  const promoted = excludeKey
    ? all.filter(function (r) { return searchResultKey(r) === excludeKey; })[0]
    : null;
  if (!items.length && !promoted) return '';
  const visible = items.slice(0, SEARCH_DISCOVERY_LIMIT - (promoted ? 1 : 0));
  let html = '<section class="search-discovery" aria-label="技术导航入口">' +
    '<div class="search-discovery-title">🧭 技术入口 <span class="search-discovery-count">' +
    escapeHtml(String(items.length + (promoted ? 1 : 0))) + ' 个匹配的系列 / 路线 / 实验室</span>' +
    '<a class="search-discovery-all" href="#/tech">浏览全部技术导航 →</a></div>' +
    '<div class="search-discovery-list">';
  if (promoted) {
    // 被提升入口只保留可读的指路文本：不带 href / data-href / tabindex，
    // 不进入结果节点与键盘焦点序列。真正的入口链接只在顶部最佳匹配里出现一次。
    html += '<div class="search-discovery-promoted" data-search-promoted="1" role="note"' +
      ' data-search-kind="' + escapeHtml(promoted.kind) +
      '" aria-label="该入口已在页面顶部最佳匹配中展示">' +
      '<span class="search-discovery-badge">' + escapeHtml(promoted.kindLabel || '') + '</span>' +
      '<span class="search-discovery-main">' +
      '<span class="search-discovery-item-title">' + highlightMatch(promoted.title, q) + '</span>' +
      '<span class="search-discovery-item-sub">已在最佳匹配中展示 · 见页面顶部</span>' +
      '</span><span class="search-discovery-go">↑ 置顶</span></div>';
  }
  visible.forEach(function (r) {
    html += '<a class="search-discovery-item search-discovery-' + escapeHtml(r.kind) + '"' +
      searchResultAttrs(r.type, r.id) + ' data-href="' + escapeHtml(r.targetUrl) +
      '" data-search-kind="' + escapeHtml(r.kind) + '" href="' + escapeHtml(r.targetUrl) + '">' +
      '<span class="search-discovery-badge">' + escapeHtml(r.kindLabel || '') + '</span>' +
      '<span class="search-discovery-main">' +
      '<span class="search-discovery-item-title">' + highlightMatch(r.title, q) + '</span>' +
      '<span class="search-discovery-item-sub">' + escapeHtml(r.subtitle || '') + '</span>' +
      '</span><span class="search-discovery-go">进入 →</span></a>';
  });
  html += '</div></section>';
  return html;
}

function renderSearchPostResult(r, query) {
  const q = searchQueryOf(query);
  const attrs = searchResultAttrs(r.type, r.id);
  const excerptHtml = (r.snippet && r.snippet.source === '摘要')
    ? r.snippet.html : highlightMatch(r.description, q);
  const bodySnippet = (r.snippet && r.snippet.source === '正文') ? searchSnippetHtml(r) : '';
  return '<article class="article-card"' + attrs + ' data-href="' + escapeHtml(r.targetUrl) + '" tabindex="0">' +
    '<h2 class="article-card-title"><a href="' + escapeHtml(r.targetUrl) + '">' +
    highlightMatch(r.title, q) + '</a></h2>' +
    '<p class="article-card-excerpt">' + excerptHtml + '</p>' +
    bodySnippet +
    '<div class="article-card-meta">' + searchTypeBadge('post') + searchSeriesChip(r) +
    '<span class="meta-item">' + escapeHtml(formatDate(r.date)) + '</span>' +
    '<div class="article-card-tags">' + (r.tags || []).map(function (t) {
      return '<span class="tag">' + highlightMatch(t, q) + '</span>';
    }).join('') + '</div></div></article>';
}

function renderSearchCourseResult(r, query) {
  const q = searchQueryOf(query);
  const attrs = searchResultAttrs(r.type, r.id);
  const noteHits = (r.hits.notes || 0) + (r.hits.summary || 0);
  return '<div class="search-course-item"' + attrs + ' data-href="' + escapeHtml(r.targetUrl) + '" tabindex="0" role="link">' +
    '<span class="search-item-icon">📚</span>' + searchTypeBadge('course') + '<div class="search-item-main">' +
    '<div class="search-item-title">' + highlightMatch(r.title, q) + '</div>' +
    '<div class="search-item-sub">' + highlightMatch(r.category, q) + ' · ' +
    (r.hasNotes ? '📝 有笔记' : '暂无笔记') +
    (noteHits ? ' · 笔记命中 ' + noteHits + ' 处' : '') + '</div>' +
    searchSnippetHtml(r) +
    '</div><span class="search-item-meta">查看 →</span></div>';
}

function renderSearchPaperResult(r, query) {
  const q = searchQueryOf(query);
  const attrs = searchResultAttrs(r.type, r.id);
  return '<div class="search-paper-item"' + attrs + ' data-href="' + escapeHtml(r.targetUrl) + '" tabindex="0" role="link">' +
    '<span class="search-item-icon">📄</span>' + searchTypeBadge('paper') + '<div class="search-item-main">' +
    '<div class="search-item-title">' + highlightMatch(r.title, q) + '</div>' +
    '<div class="search-item-sub">' + highlightMatch(r.authors, q) + '</div>' +
    searchSnippetHtml(r) +
    '</div><span class="search-item-meta">查看 →</span></div>';
}

function renderSearchMaterialResult(r, query) {
  const q = searchQueryOf(query);
  const attrs = searchResultAttrs(r.type, r.id);
  return '<div class="search-paper-item"' + attrs + ' data-href="' + escapeHtml(r.targetUrl) + '" tabindex="0" role="link">' +
    '<span class="search-item-icon">📎</span>' + searchTypeBadge('material') + '<div class="search-item-main">' +
    '<div class="search-item-title">' + highlightMatch(r.title, q) + '</div>' +
    '<div class="search-item-sub">' + highlightMatch(r.category, q) +
    (r.subcategory ? ' · ' + highlightMatch(r.subcategory, q) : '') + '</div>' +
    '</div><span class="search-item-meta">查看 →</span></div>';
}

// 结果计算与 DOM 渲染分离：本函数只产出 HTML 字符串
function buildGlobalSearchHtml(query) {
  const q = searchQueryOf(query);
  const display = (query && typeof query === 'object') ? q.raw : String(query == null ? '' : query);
  const bundle = collectSearchResults(q);
  const g = bundle.groups;
  _renderResultIndex = 0;
  const discoveryTotal = (bundle.discovery || []).length;
  let html = '<div class="search-results-count">找到 ' + bundle.total + ' 条与 “' +
    escapeHtml(display) + '” 相关的结果' +
    (discoveryTotal ? ' · 技术入口 ' + discoveryTotal + ' 个' : '') + '</div>';
  html += renderSearchSourceStatus(bundle.sources);
  html += renderSearchControls(bundle);
  html += renderSearchHistoryPanel();
  if (bundle.incomplete) {
    html += '<div class="search-hint">' + (bundle.hasError
      ? '部分数据源加载失败，当前结果可能不完整；点击上方「重试」可重新加载。'
      : '正在加载其余搜索数据源，结果会随后补全…') + '</div>';
  }
  if ((bundle.discoveryState === 'unavailable' || bundle.discoveryState === 'error') && !discoveryTotal) {
    html += '<div class="search-hint" data-search-discovery-unavailable="1">' +
      '技术导航索引暂不可用，本次结果未包含技术系列 / 路线 / 实验室入口；文章、课程、论文与学习资料搜索不受影响。</div>';
  }

  // 最佳匹配：仅复用现有候选与排序；高置信度才展示，未就绪时显式降级。
  const best = selectSearchBestMatch(bundle);
  const bestKey = best.state === 'ready' ? searchResultKey(best.result) : '';
  if (best.state === 'ready') html += renderSearchBestMatch(best, q);
  else if (best.state === 'degraded') html += renderSearchBestMatchDegraded(best.message);

  const showDiscovery = _searchFilterType === 'all';
  if (showDiscovery) html += renderSearchDiscovery(bundle, q, bestKey);

  // 分类数量一律取筛选之前的 bundle.groups；筛选只决定渲染哪些分组
  const types = ['post', 'course', 'paper', 'material'].filter(function (t) {
    return _searchFilterType === 'all' || _searchFilterType === t;
  });
  types.forEach(function (t) {
    const hasRemaining = g[t].some(function (r) {
      return !bestKey || searchResultKey(r) !== bestKey;
    });
    if (hasRemaining) html += renderSearchGroup(t, g[t], q, bestKey);
  });

  if (_searchFilterType !== 'all' && !g[_searchFilterType].length) {
    const label = (SEARCH_FILTER_TYPES.filter(function (t) {
      return t.key === _searchFilterType;
    })[0] || {}).label || '';
    html += bundle.incomplete
      ? '<div class="empty-state"><div class="empty-state-icon">⏳</div><p>该分类的数据源尚未加载完成，暂时无法确定是否有结果…</p></div>'
      : '<div class="empty-state"><div class="empty-state-icon">🔍</div><p>当前分类「' +
        escapeHtml(label) + '」没有匹配结果。</p><p><button type="button" class="search-expand-btn" ' +
        'data-search-filter="all">查看全部结果</button></p></div>';
  } else if (bundle.total === 0 && !discoveryTotal) {
    // 数据尚未到齐时的零结果只是临时状态，不能当成最终"无结果"
    html += bundle.incomplete
      ? '<div class="empty-state"><div class="empty-state-icon">⏳</div><p>还有数据源尚未加载完成，暂时无法确定是否有结果…</p></div>'
      : '<div class="empty-state"><div class="empty-state-icon">🔍</div><p>没有找到相关内容，换个关键词试试</p></div>';
  }
  return html;
}

function renderGlobalSearch(query) {
  const display = (query && typeof query === 'object') ? query.raw : String(query == null ? '' : query);
  // 属性值只放百分号编码后的查询键，绝不把原始用户输入（含 HTML 特殊字符）拼进属性
  // Batch 8D-4：搜索结果会整体替换 #app（首页 h1 一并消失），补一个视觉隐藏的 H1
  // 保持文档标题层级完整（WCAG 1.3.1），不改变任何可见布局。
  return '<div class="search-results" id="searchResults" data-search-root="1" data-query="' +
    escapeHtml(encodeURIComponent(display)) + '">' +
    '<h1 class="sr-only">搜索结果</h1>' + buildGlobalSearchHtml(display) + '</div>';
}

function renderPostMissing() {
  return `
      <div class="empty-state">
        <div class="empty-state-icon">📄</div>
        <p>文章不存在</p>
        <p><a href="#/">返回首页</a></p>
      </div>
    `;
}

// 正文还没到：先给出标题与明确的加载态，避免空白页
function renderPostLoading(post) {
  const title = post ? `<h1 class="article-detail-title">${escapeHtml(post.title)}</h1>` : '';
  return `
      <div class="article-loading">
        ${title}
        <div class="empty-state">
          <div class="empty-state-icon">⏳</div>
          <p>正在加载文章正文…</p>
        </div>
      </div>
    `;
}

// 正文加载失败：给出可重试的入口（重试按钮走事件委托）
function renderPostError(id) {
  return `
      <div class="empty-state">
        <div class="empty-state-icon">⚠️</div>
        <p>文章正文加载失败，请检查网络后重试</p>
        <p><button type="button" class="retry-btn" data-retry-post="${escapeHtml(id)}">重新加载</button>
           <a href="#/">返回首页</a></p>
      </div>
    `;
}

// Batch 8D-4：正文 Markdown 以与页面标题相同的 H1 开头时去重。
// 页面已渲染 <h1 class="article-detail-title">，正文再输出一个相同文字的 H1 会让
// 文档出现两个 H1（WCAG 1.3.1 标题层级问题，8D-4 审计在长文页实测命中）。
// 只比较并移除第一个 H1，其余标题结构不动；标题不同则保持原样。
function stripDuplicateLeadingH1(html, title) {
  const m = /^\s*<h1(\s[^>]*)?>([\s\S]*?)<\/h1>/i.exec(html);
  if (!m) return html;
  const norm = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const text = norm(m[2]);
  if (text && text === norm(title)) {
    return html.slice(m[0].length);
  }
  return html;
}

// 有正文之后的文章详情渲染（原 renderPost 的主体）
// Batch M2-B：已静态化的文章提供正式静态 URL（便于分享与被收录）。
// 未静态化的文章不渲染该入口，避免出现 404 链接。
function staticPostPermalink(post) {
  const rel = (typeof POST_PAGES !== 'undefined' && POST_PAGES[post.id]) ? POST_PAGES[post.id] : null;
  if (!rel) return '';
  return `<a class="notes-permalink" href="${rel}" title="可被搜索引擎收录、便于分享的静态版本">🔗 静态页（分享用）</a>`;
}

function renderPostView(post, content) {
  perfMark('art:md-start');
  const html = stripDuplicateLeadingH1(renderMarkdown(content), post.title);
  perfMark('art:md-end');

  return `
    <a href="#/" class="article-back">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="15 18 9 12 15 6"/>
      </svg>
      返回首页
    </a>
    <article class="article-detail fade-in">
      <div class="article-detail-header">
        <h1 class="article-detail-title">${escapeHtml(post.title)}</h1>
        <div class="article-detail-meta">
          <span class="meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
            ${formatDate(post.date)}
          </span>
          <span class="meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
            </svg>
            ${postMinutes(post)} 分钟阅读
          </span>
          <div class="article-card-tags">
            ${post.tags.map(t => `<span class="tag" onclick="location.hash='#/tags/${jsInline(t)}'">${escapeHtml(t)}</span>`).join('')}
          </div>
          ${staticPostPermalink(post)}
        </div>
      </div>
      <div class="article-detail-body markdown-body">
        ${html}
      </div>
    </article>
    ${renderSeriesNav(post)}
    ${learningResourcesSlotHtml('post', post.id)}
    ${relatedSlotHtml('post', post.id)}
    ${backlinksSlotHtml('post', post.id)}
    ${renderPostNav(post)}
    <div class="giscus-wrap">
      <h3 class="giscus-wrap-title">💬 评论与讨论</h3>
      <div id="giscus-container"></div>
      ${GISCUS_CONFIG.enabled ? '' : '<div class="giscus-hint">评论基于 GitHub Discussions（免费）。启用方法：在 <code>js/app.js</code> 顶部的 <code>GISCUS_CONFIG</code> 中填入 <code>repoId</code> 和 <code>categoryId</code>（在 <a href="https://giscus.app" target="_blank" rel="noopener">giscus.app</a> 配置后获取），并把 <code>enabled</code> 改为 <code>true</code>。详见「关于」页说明。</div>'}
    </div>
  `;
}

// 同步版本：正文已在内存里就直接出完整页面，否则给加载态（路由会异步补上）
function renderPost(id) {
  const post = getAllPostById(id);
  if (!post) return renderPostMissing();
  const content = cachedPostContent(post);
  if (content == null) return renderPostLoading(post);
  return renderPostView(post, content);
}

// 上一篇/下一篇（按日期）+ 基于标签重叠的相关推荐
function renderPostNav(post) {
  const posts = getAllPosts().slice().sort((a, b) => b.date.localeCompare(a.date));
  const idx = posts.findIndex(p => p.id === post.id);
  const newer = idx > 0 ? posts[idx - 1] : null;
  const older = idx >= 0 && idx < posts.length - 1 ? posts[idx + 1] : null;

  let html = '';
  if (newer || older) {
    html += '<nav class="post-nav">';
    html += newer
      ? `<a class="post-nav-item" href="#/post/${newer.id}"><span class="post-nav-label">← 上一篇</span><span class="post-nav-title">${escapeHtml(newer.title)}</span></a>`
      : '<span class="post-nav-item post-nav-empty"></span>';
    html += older
      ? `<a class="post-nav-item post-nav-next" href="#/post/${older.id}"><span class="post-nav-label">下一篇 →</span><span class="post-nav-title">${escapeHtml(older.title)}</span></a>`
      : '<span class="post-nav-item post-nav-empty"></span>';
    html += '</nav>';
  }

  // 相关阅读改由 Batch 9B-1 的统一推荐模块渲染（relatedSlotHtml + relatedMount），
  // 这里只保留上一篇/下一篇，避免同一页出现两份"相关"列表。
  return html;
}

function renderSeriesNav(post) {
  if (!post.series) return '';
  const series = getAllPosts().filter(p => p.series === post.series)
    .sort((a, b) => (a.seriesOrder || 0) - (b.seriesOrder || 0));
  if (series.length < 2) return '';
  const idx = series.findIndex(p => p.id === post.id);
  const prev = idx > 0 ? series[idx - 1] : null;
  const next = idx < series.length - 1 ? series[idx + 1] : null;
  const dots = series.map((p, i) => `<div class="series-dot ${i < idx ? 'done' : ''} ${i === idx ? 'current' : ''}"></div>`).join('');
  const list = series.map((p, i) => {
    const cls = `${i < idx ? 'done' : ''} ${i === idx ? 'current' : ''}`.trim();
    const inner = i === idx ? escapeHtml(p.title) : `<a href="#/post/${p.id}">${escapeHtml(p.title)}</a>`;
    return `<li class="${cls}">${inner}</li>`;
  }).join('');
  return `
    <div class="series-nav">
      <span class="series-nav-badge">📚 系列 · ${escapeHtml(post.series)}</span>
      <div class="series-progress">${dots}</div>
      <ol class="series-list">${list}</ol>
      <div class="series-prev-next">
        <span>${prev ? `<a href="#/post/${prev.id}">← ${escapeHtml(prev.title)}</a>` : '<span class="disabled">已是第一篇</span>'}</span>
        <span>${next ? `<a href="#/post/${next.id}">${escapeHtml(next.title)} →</a>` : '<span class="disabled">已是最后一篇</span>'}</span>
      </div>
    </div>`;
}

function renderTags(tag) {
  const allTags = getAllTags();

  let tagCloud = allTags.map(t => `
    <span class="tag-cloud-item ${tag === t.name ? 'active' : ''}"
          data-tag-link="${escapeHtml(t.name)}" role="button" tabindex="0">
      ${escapeHtml(t.name)}
      <span class="tag-count">(${t.count})</span>
    </span>
  `).join('');

  let header = '';
  let body = '';

  if (tag) {
    const filtered = filterPosts(getAllPosts(), null, tag);
    header = `
      <h1 class="page-title">标签: ${escapeHtml(tag)}</h1>
      <p class="page-desc">共 ${filtered.length} 篇文章</p>
    `;

    if (filtered.length === 0) {
      body = `
        <div class="empty-state">
          <div class="empty-state-icon">📭</div>
          <p>该标签下暂无文章</p>
        </div>
      `;
    } else {
      body = `<div class="article-list">${filtered.map(post => `
        <article class="article-card" data-href="#/post/${post.id}" tabindex="0" onclick="location.hash = '#/post/${post.id}'">
          <h2 class="article-card-title">
            <a href="#/post/${post.id}">${escapeHtml(post.title)}</a>
          </h2>
          <p class="article-card-excerpt">${escapeHtml(getExcerpt(post))}</p>
          <div class="article-card-meta">
            <span class="meta-item">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
              </svg>
              ${formatDate(post.date)}
            </span>
            <div class="article-card-tags">
              ${post.tags.map(t => `<span class="tag" onclick="event.stopPropagation(); location.hash='#/tags/${jsInline(t)}'">${escapeHtml(t)}</span>`).join('')}
            </div>
          </div>
        </article>
      `).join('')}</div>`;
    }
  } else {
    header = `
      <h1 class="page-title">所有标签</h1>
      <p class="page-desc">点击标签查看相关文章</p>
    `;
  }

  // 标题在前、标签云在后：标题不再被筛选控件压在下面（原结构是云在前）
  return `${header}<div class="tags-cloud">${tagCloud}</div>${body}`;
}

// ============================================
// Courses Renderers
// ============================================

function getFileTypeClass(type) {
  const map = {
    'PDF文档': 'pdf', 'PPT课件': 'ppt', 'Word文档': 'word',
    'Python代码': 'code', 'Jupyter Notebook': 'code', 'MATLAB代码': 'code',
    'C代码': 'code', 'C++代码': 'code', '头文件': 'code', 'Java代码': 'code',
    'Excel表格': 'excel', '图片': 'image', '视频': 'video',
    '压缩包': 'archive', '字体': 'font', 'HTML文件': 'code',
    'CSS文件': 'code', 'JavaScript文件': 'code', 'URDF模型': 'code',
    'ROS启动文件': 'code', 'YAML配置': 'other', 'Simulink模型': 'code',
  };
  return map[type] || 'other';
}

function getCategoryIcon(cat) {
  const icons = {
    '机器人与自动化': '🤖',
    '人工智能与机器学习': '🧠',
    '信号与控制': '📡',
    '计算机科学': '💻',
    '电子与硬件': '🔌',
    '数理基础': '📐',
    '设计': '🎨',
    '其他课程': '📚',
  };
  return icons[cat] || '📖';
}

// 课程分类的展示顺序（列表与详情页导航共用）
const COURSE_CATEGORY_ORDER = ['机器人与自动化', '人工智能与机器学习', '信号与控制', '计算机科学', '电子与硬件', '数理基础', '设计', '其他课程'];

// 笔记纯文本（摘要 + 正文），用于统计与全文搜索
function noteText(entry) {
  if (!entry) return '';
  return (entry.summary || '') + '\n' + (entry.notes || '');
}

// 笔记规模：字数与预计阅读时长
function noteStats(courseId) {
  if (typeof COURSE_NOTES === 'undefined' || !COURSE_NOTES[courseId]) return null;
  const text = noteText(COURSE_NOTES[courseId]);
  const chars = text.replace(/\s+/g, '').length;
  return {
    chars: chars,
    charsLabel: chars >= 1000 ? (chars / 1000).toFixed(1) + ' 千字' : chars + ' 字',
    minutes: readingTime(text)
  };
}

// 笔记全文命中：返回高亮片段与命中次数；未命中返回 null
// 片段生成与全局搜索共用同一套"截取窗口 → 转义 → 高亮"逻辑
function noteSearchHit(entry, query) {
  const raw = noteText(entry);
  const q = (query || '').toLowerCase();
  if (!raw || !q) return null;
  const lower = raw.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx === -1) return null;
  let count = 0, from = 0;
  while (true) {
    const at = lower.indexOf(q, from);
    if (at === -1) break;
    count++;
    from = at + q.length;
  }
  const snippet = makeSearchSnippet(raw, query, '', SEARCH_SNIPPET_MAX);
  return {
    count: count,
    html: snippet ? snippet.html : escapeHtml(raw.slice(0, SEARCH_SNIPPET_MAX))
  };
}

// 已整理笔记的课程，按 分类顺序 + 课程名 排序
function getNoteCourses() {
  if (typeof COURSES === 'undefined' || typeof COURSE_NOTES === 'undefined') return [];
  return COURSES.filter(c => COURSE_NOTES[c.id]).sort((a, b) => {
    const ia = COURSE_CATEGORY_ORDER.indexOf(a.category);
    const ib = COURSE_CATEGORY_ORDER.indexOf(b.category);
    if (ia !== ib) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
}

function renderCourses() {
  const notesReady = typeof COURSE_NOTES !== 'undefined';
  const noteCount = notesReady ? Object.keys(COURSE_NOTES).length : 0;

  // Stats bar
  let html = `
    <div class="courses-page">
      <h1 class="page-title">📚 课程笔记</h1>
      <p class="page-desc">本科到研究生的课程核心笔记，按学科方向分类整理 · <a href="notes/index.html">静态笔记合集 →</a></p>
      <div class="courses-stats">
        <div class="stat-card">
          <div class="stat-value">${noteCount}</div>
          <div class="stat-label">篇笔记</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${COURSES.length}</div>
          <div class="stat-label">门课程</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${Object.keys(COURSE_CATEGORIES).length}</div>
          <div class="stat-label">个分类</div>
        </div>
      </div>
  `;

  // 视图切换：只看有笔记 / 全部课程
  html += '<div class="category-filter">';
  html += `<span class="category-chip ${courseNotesOnly ? 'active' : ''}" role="button" tabindex="0" aria-pressed="${courseNotesOnly}" onclick="setNotesOnly(true)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();setNotesOnly(true)}">📝 有笔记 <span class="chip-count">${noteCount}</span></span>`;
  html += `<span class="category-chip ${!courseNotesOnly ? 'active' : ''}" role="button" tabindex="0" aria-pressed="${!courseNotesOnly}" onclick="setNotesOnly(false)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();setNotesOnly(false)}">📚 全部课程 <span class="chip-count">${COURSES.length}</span></span>`;
  html += '</div>';

  // 基础集合：默认只保留已整理笔记的课程
  let base = COURSES;
  if (courseNotesOnly && notesReady) {
    base = base.filter(c => COURSE_NOTES[c.id]);
  }

  // Category filter
  const categoryOrder = COURSE_CATEGORY_ORDER;
  html += '<div class="category-filter">';
  html += `<span class="category-chip ${!activeCategory ? 'active' : ''}" data-category="" role="button" tabindex="0" aria-pressed="${!activeCategory}">全部</span>`;
  for (const cat of categoryOrder) {
    const count = base.filter(c => c.category === cat).length;
    if (count > 0) {
      html += `<span class="category-chip ${activeCategory === cat ? 'active' : ''}" data-category="${escapeHtml(cat)}" role="button" tabindex="0" aria-pressed="${activeCategory === cat}">
        ${getCategoryIcon(cat)} ${escapeHtml(cat)}
        <span class="chip-count">${count}</span>
      </span>`;
    }
  }
  html += '</div>';

  // Course search
  html += `
    <div class="search-wrap" style="margin-bottom: 24px;">
      <svg class="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg>
      <input type="text" id="courseSearchInput" placeholder="搜索课程..." aria-label="搜索课程" class="search-input" value="${escapeHtml(courseSearchQuery)}">
    </div>
  `;

  // Filter courses
  let filtered = base;
  if (activeCategory) {
    filtered = filtered.filter(c => c.category === activeCategory);
  }
  if (courseSearchQuery) {
    const q = courseSearchQuery.toLowerCase();
    filtered = filtered.filter(c =>
      (c.name || '').toLowerCase().includes(q) ||
      (c.category || '').toLowerCase().includes(q) ||
      (c.description || '').toLowerCase().includes(q) ||
      (c.year || '').toLowerCase().includes(q) ||
      // 笔记正文同样参与搜索：课程区只展示笔记，正文才是主要内容
      (notesReady && COURSE_NOTES[c.id] && noteText(COURSE_NOTES[c.id]).toLowerCase().includes(q))
    );
  }

  // Group by category
  const grouped = {};
  filtered.forEach(c => {
    if (!grouped[c.category]) grouped[c.category] = [];
    grouped[c.category].push(c);
  });

  if (filtered.length === 0) {
    html += `
      <div class="empty-state">
        <div class="empty-state-icon">🔍</div>
        <p>没有找到匹配的课程</p>
      </div>
    `;
  } else {
    for (const cat of categoryOrder) {
      if (!grouped[cat]) continue;
      const courses = grouped[cat].slice().sort((a, b) => {
        const na = notesReady && COURSE_NOTES[a.id] ? 1 : 0;
        const nb = notesReady && COURSE_NOTES[b.id] ? 1 : 0;
        return nb - na || a.name.localeCompare(b.name, 'zh-Hans-CN');
      });
      html += `
        <div class="course-section">
          <h2 class="course-section-title">
            ${getCategoryIcon(cat)} ${cat}
            <span class="section-count">${courses.length} 门课程</span>
          </h2>
          <div class="course-grid">
      `;
      for (const course of courses) {
        const hasNotes = notesReady && !!COURSE_NOTES[course.id];
        const stats = hasNotes ? noteStats(course.id) : null;
        const hit = (hasNotes && courseSearchQuery.trim()) ? noteSearchHit(COURSE_NOTES[course.id], courseSearchQuery.trim()) : null;
        const yearBadge = course.year ? `<span class="course-card-year">${course.year}</span>` : '';
        const statsBadge = stats ? `<span class="meta-item">📝 ${stats.charsLabel} · 约 ${stats.minutes} 分钟</span>` : '';
        html += `
          <div class="course-card${hasNotes ? '' : ' course-card-muted'}" data-course-id="${escapeHtml(course.id)}" data-href="#/course/${encodeURIComponent(course.id)}" tabindex="0" role="link" onclick="location.hash='#/course/${jsInline(course.id)}'">
            <div class="course-card-header">
              <div class="course-card-title">${escapeHtml(course.name)}</div>
              ${hasNotes ? '<span class="note-badge">📝笔记</span>' : ''}
            </div>
            ${course.description ? `<div class="course-card-desc">${escapeHtml(course.description)}</div>` : ''}
            ${hit ? `<div class="course-card-hit"><div class="course-card-hit-text">${hit.html}</div><span class="hit-count">笔记命中 ${hit.count} 处</span></div>` : ''}
            <div class="course-card-meta">
              ${hasNotes ? statsBadge : '<span class="meta-item">暂无笔记</span>'}
              ${yearBadge}
            </div>
          </div>
        `;
      }
      html += '</div></div>';
    }
  }

  html += '</div>';
  return html;
}

function renderCourseDetail(courseId) {
  const course = COURSES.find(c => c.id === courseId);
  if (!course) {
    return `
      <div class="empty-state">
        <div class="empty-state-icon">📚</div>
        <p>课程不存在</p>
        <p><a href="#/courses">返回课程列表</a></p>
      </div>
    `;
  }

  const notesHtml = renderCourseNotes(course.id);
  const stats = noteStats(course.id);

  return `
    <a href="#/courses" class="article-back">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="15 18 9 12 15 6"/>
      </svg>
      返回课程列表
    </a>
    <div class="course-detail">
      <div class="course-detail-header">
        <h1 class="course-detail-title">${escapeHtml(course.name)}</h1>
        <div class="course-detail-meta">
          <span class="meta-item">📂 ${escapeHtml(course.category)}</span>
          ${course.year ? `<span class="meta-item">📅 ${course.year}</span>` : ''}
          ${stats ? `<span class="meta-item">📝 ${stats.charsLabel} · 约 ${stats.minutes} 分钟</span>` : ''}
        </div>
      </div>
      ${course.description ? `<div class="course-description">${escapeHtml(course.description)}</div>` : ''}
      ${notesHtml || `
        <div class="empty-state">
          <div class="empty-state-icon">📝</div>
          <p>这门课还没有整理笔记</p>
          <p><a href="#/courses">返回课程列表</a></p>
        </div>
      `}
      ${relatedSlotHtml('course', course.id)}
      ${backlinksSlotHtml('course', course.id)}
      ${renderCourseNoteNav(course)}
    </div>
  `;
}

// 笔记页底部：上一篇/下一篇 + 同方向的其他笔记（内链，便于连续阅读）
function renderCourseNoteNav(course) {
  if (typeof COURSE_NOTES === 'undefined' || !COURSE_NOTES[course.id]) return '';
  const list = getNoteCourses();
  const idx = list.findIndex(c => c.id === course.id);
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;

  let html = '';
  if (prev || next) {
    html += '<nav class="post-nav note-nav">';
    html += prev
      ? `<a class="post-nav-item" href="#/course/${encodeURIComponent(prev.id)}"><span class="post-nav-label">← 上一篇笔记</span><span class="post-nav-title">${escapeHtml(prev.name)}</span></a>`
      : '<span class="post-nav-item post-nav-empty"></span>';
    html += next
      ? `<a class="post-nav-item post-nav-next" href="#/course/${encodeURIComponent(next.id)}"><span class="post-nav-label">下一篇笔记 →</span><span class="post-nav-title">${escapeHtml(next.name)}</span></a>`
      : '<span class="post-nav-item post-nav-empty"></span>';
    html += '</nav>';
  }

  // "同方向的其他笔记"已由 Batch 9B-1 的相关阅读区块统一承担
  return html;
}

// Render course notes (Markdown) from course-notes.js, keyed by course id.
// Returns '' when no notes exist for this course, so the page is untouched.
function renderCourseNotes(courseId) {
  if (typeof COURSE_NOTES === 'undefined' || !COURSE_NOTES[courseId]) return '';
  const entry = COURSE_NOTES[courseId];
  const summary = entry.summary ? `<p class="course-notes-summary">${escapeHtml(entry.summary)}</p>` : '';
  const body = entry.notes ? `<div class="markdown-body">${renderMarkdown(entry.notes)}</div>` : '';
  const staticPage = (typeof NOTE_PAGES !== 'undefined' && NOTE_PAGES[courseId]) ? NOTE_PAGES[courseId] : null;
  const permalink = staticPage
    ? `<a class="notes-permalink" href="${staticPage}" title="可被搜索引擎收录、便于分享的静态版本">🔗 静态页</a>`
    : '';
  return `
    <section class="course-notes">
      <div class="course-notes-head">📝 课程笔记 ${permalink}</div>
      ${summary}
      ${body}
    </section>
  `;
}

// ============================================
// Code & File Library Renderers
// ============================================
function renderCode() {
  const totalFiles = CODE_LIBS.reduce((sum, l) => sum + l.fileCount, 0);
  const totalSize = CODE_LIBS.reduce((sum, l) => sum + l.totalSize, 0);

  let html = `
    <div class="courses-page">
      <h1 class="page-title">💻 代码与文件库</h1>
      <p class="page-desc">我历年写过/收集的代码与文件，按来源目录整理（文件保留在原始磁盘，未做任何复制）</p>
      <div class="courses-stats">
        <div class="stat-card"><div class="stat-value">${CODE_LIBS.length}</div><div class="stat-label">个代码库</div></div>
        <div class="stat-card"><div class="stat-value">${totalFiles}</div><div class="stat-label">个文件</div></div>
        <div class="stat-card"><div class="stat-value">${(totalSize / (1024 * 1024 * 1024)).toFixed(1)} GB</div><div class="stat-label">总大小</div></div>
        <div class="stat-card"><div class="stat-value">${Object.keys(CODE_CATEGORIES).length}</div><div class="stat-label">个分类</div></div>
      </div>
  `;

  html += `
    <div class="search-wrap" style="margin-bottom: 24px;">
      <svg class="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg>
      <input type="text" id="codeLibSearchInput" placeholder="搜索代码库或文件名..." class="search-input" value="${escapeHtml(codeLibSearchQuery)}">
    </div>
  `;

  let filtered = CODE_LIBS;
  if (codeLibSearchQuery) {
    const q = codeLibSearchQuery.toLowerCase();
    filtered = filtered.filter(l =>
      (l.name || '').toLowerCase().includes(q) ||
      (l.category || '').toLowerCase().includes(q) ||
      (l.source || '').toLowerCase().includes(q) ||
      l.files.some(f => (f.name || '').toLowerCase().includes(q))
    );
  }

  if (filtered.length === 0) {
    html += `<div class="empty-state"><div class="empty-state-icon">🔍</div><p>没有找到匹配的代码库</p></div>`;
  } else {
    html += '<div class="course-grid">';
    for (const lib of filtered) {
      html += `
        <div class="course-card" data-href="#/codelib/${encodeURIComponent(lib.id)}" tabindex="0" role="link" onclick="location.hash='#/codelib/${jsInline(lib.id)}'">
          <div class="course-card-header">
            <div class="course-card-title">${escapeHtml(lib.name)}</div>
            <span class="course-card-source">${escapeHtml(lib.category)}</span>
          </div>
          <div class="course-card-meta">
            ${lib.source ? `<span class="meta-item">📂 ${escapeHtml(lib.source)}</span>` : ''}
            <span class="meta-item">📁 ${lib.fileCount} 个文件</span>
            <span class="meta-item">💾 ${lib.totalSizeFormatted}</span>
          </div>
          ${lib.description ? `<div class="course-card-desc">${escapeHtml(lib.description)}</div>` : ''}
          ${lib.guide ? `<div class="course-card-badge-row"><span class="course-card-badge">📖 有导读</span></div>` : ''}
        </div>
      `;
    }
    html += '</div>';
  }

  html += '</div>';
  return html;
}

function renderCodeDetail(libId) {
  const lib = CODE_LIBS.find(l => l.id === libId);
  if (!lib) {
    return `<div class="empty-state"><div class="empty-state-icon">💻</div><p>代码库不存在</p><p><a href="#/code">返回代码库列表</a></p></div>`;
  }


  let html = `
    <a href="#/code" class="article-back">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="15 18 9 12 15 6"/>
      </svg>
      返回代码库列表
    </a>
    <div class="course-detail">
      <div class="course-detail-header">
        <h1 class="course-detail-title">${escapeHtml(lib.name)}</h1>
        <div class="course-detail-meta">
          <span class="meta-item">📂 ${escapeHtml(lib.category)}</span>
          ${lib.source ? `<span class="meta-item">📍 ${escapeHtml(lib.source)}</span>` : ''}
          <span class="meta-item">📁 ${lib.fileCount} 个文件</span>
          <span class="meta-item">💾 ${lib.totalSizeFormatted}</span>
        </div>
        ${lib.description ? `<div class="course-description">${escapeHtml(lib.description)}</div>` : ''}
        ${lib.guide ? `<div class="code-lib-guide"><div class="code-lib-guide-title">📖 代码库导读</div>${renderMarkdown(lib.guide)}</div>` : ''}
      </div>
  `;

  // 按项目(第一级目录)分组；默认折叠，点击项目名展开
  const _groups = {};
  const _root = [];
  for (const f of lib.files) {
    if (f.project) {
      (_groups[f.project] = _groups[f.project] || []).push(f);
    } else {
      _root.push(f);
    }
  }
  currentCodeProjects = Object.keys(_groups)
    .sort((a, b) => _groups[b].length - _groups[a].length)
    .map(k => ({ name: k, files: _groups[k] }));
  const _rootHtml = _root.map(f => renderCodeFileItem(f)).join('');

  html += `
      <div class="file-list">
        <div class="file-list-header">按项目分类（${currentCodeProjects.length} 个项目${_root.length ? '，另有 ' + _root.length + ' 个根目录文件' : ''}）— 点击项目名展开</div>
        <div id="code-project-container">
          ${currentCodeProjects.map((proj, pi) => `
            <div class="code-project">
              <div class="code-project-header" id="code-proj-hdr-${pi}" onclick="toggleCodeProject(${pi})">
                <span class="code-project-name">📁 ${escapeHtml(proj.name)}</span>
                <span class="code-project-count">${proj.files.length} 个文件 ▾</span>
              </div>
              <div class="code-project-body" id="code-proj-body-${pi}" style="display:none"></div>
            </div>
          `).join('')}
          ${_rootHtml}
        </div>
      </div>
      <div style="margin-top: 20px; padding: 12px 16px; background: var(--color-bg); border-radius: var(--radius-sm); font-size: 0.82rem; color: var(--color-text-muted);">
        💡 文件保留在原始磁盘，未做任何复制，此处仅展示文件清单。
      </div>
    </div>
  `;

  return html;
}

function renderCodeFileItem(file) {
  const typeClass = getFileTypeClass(file.type);
  return `
      <div class="file-item">
        <span class="file-type-badge ${typeClass}">${escapeHtml(file.type)}</span>
        <span class="file-name">${escapeHtml(file.name)}</span>
        <span class="file-size">${file.sizeFormatted}</span>
      </div>
  `;
}

window.toggleCodeProject = function(pi) {
  const proj = currentCodeProjects[pi];
  if (!proj) return;
  const body = document.getElementById('code-proj-body-' + pi);
  if (!body) return;
  const hidden = body.style.display === 'none' || body.style.display === '';
  if (body.dataset.loaded === '1') {
    body.style.display = hidden ? 'block' : 'none';
    const hdr = document.getElementById('code-proj-hdr-' + pi);
    if (hdr) hdr.querySelector('.code-project-count').textContent = proj.files.length + ' 个文件 ' + (hidden ? '▴' : '▾');
    return;
  }
  let html = '';
  const files = proj.files;
  const limit = Math.min(files.length, CODE_PROJECT_FILE_CAP);
  for (let i = 0; i < limit; i++) html += renderCodeFileItem(files[i]);
  if (files.length > limit) {
    html += `<div class="code-more" onclick="loadMoreProjFiles(${pi}, ${limit})">展开剩余 ${files.length - limit} 个文件</div>`;
  }
  body.innerHTML = html;
  body.dataset.loaded = '1';
  body.style.display = 'block';
  const hdr = document.getElementById('code-proj-hdr-' + pi);
  if (hdr) hdr.querySelector('.code-project-count').textContent = proj.files.length + ' 个文件 ▴';
};

window.loadMoreProjFiles = function(pi, from) {
  const proj = currentCodeProjects[pi];
  if (!proj) return;
  const body = document.getElementById('code-proj-body-' + pi);
  if (!body) return;
  let html = '';
  const files = proj.files;
  const limit = Math.min(files.length, from + CODE_PROJECT_FILE_CAP);
  for (let i = from; i < limit; i++) html += renderCodeFileItem(files[i]);
  const more = body.querySelector('.code-more');
  if (more) more.remove();
  if (files.length > limit) {
    html += `<div class="code-more" onclick="loadMoreProjFiles(${pi}, ${limit})">展开剩余 ${files.length - limit} 个文件</div>`;
  }
  body.insertAdjacentHTML('beforeend', html);
};

// ============================================
// 论文 / 学习资料深链（Batch 7B-2）
// ============================================
// 公开契约：#/papers?kind=paper|material&target=<目标键>
//   - 论文目标键 = PAPERS[i].id（Zotero itemID，与标题/作者/分类无关）
//   - 资料目标键 = LEARNING_MATERIALS[i].id（持久 ID Registry，形如 lm-000123）
//   - 还没有 Registry ID 的旧数据回退到 lgx:<JSON 三元组>，只做精确匹配、绝不猜测
// 旧路由 #/papers（不带参数）保持原样：普通列表页。
const PAPERS_ROUTE = '/papers';
const MATERIAL_LEGACY_PREFIX = 'lgx:';
const TARGET_MAX_LEN = 2048;

function paperTargetKey(paper) {
  return paper && paper.id ? String(paper.id) : '';
}

function materialTargetKey(m) {
  if (!m) return '';
  if (m.id) return String(m.id);
  return MATERIAL_LEGACY_PREFIX + JSON.stringify([m.name || '', m.category || '', m.subcategory || '']);
}

// 生成可复制/可刷新的原生链接（URLSearchParams 负责百分号编码，避免裸 & 截断）
function papersDeepLink(kind, key) {
  const k = kind === 'material' ? 'material' : 'paper';
  const target = String(key == null ? '' : key);
  try {
    if (typeof URLSearchParams === 'function') {
      return '#/papers?' + new URLSearchParams({ kind: k, target: target }).toString();
    }
  } catch (e) { /* 退回手写编码 */ }
  return '#/papers?kind=' + encodeURIComponent(k) + '&target=' + encodeURIComponent(target);
}

// 非法百分号编码不能让脚本崩溃：URLSearchParams 容错解析 + try/catch 兜底
function parsePapersRoute(hash) {
  const q = hash.indexOf('?');
  const pathPart = q === -1 ? hash : hash.slice(0, q);
  if (pathPart !== PAPERS_ROUTE) return null;
  const out = { kind: '', target: '' };
  if (q === -1) return out;
  try {
    const params = new URLSearchParams(hash.slice(q + 1));
    const kind = params.get('kind') || '';
    out.kind = (kind === 'paper' || kind === 'material') ? kind : '';
    out.target = params.get('target') || '';
  } catch (e) {
    out.kind = '';
    out.target = '';
  }
  if (out.target.length > TARGET_MAX_LEN) out.target = '';
  return out;
}

function findPaperByTarget(target) {
  if (!target || typeof PAPERS === 'undefined') return null;
  for (let i = 0; i < PAPERS.length; i++) {
    if (paperTargetKey(PAPERS[i]) === target) return PAPERS[i];
  }
  return null;
}

function findMaterialByTarget(target) {
  if (!target || typeof LEARNING_MATERIALS === 'undefined') return null;
  for (let i = 0; i < LEARNING_MATERIALS.length; i++) {
    const m = LEARNING_MATERIALS[i];
    if (m.id && String(m.id) === target) return m;
  }
  if (target.indexOf(MATERIAL_LEGACY_PREFIX) !== 0) return null;
  let parts;
  try {
    parts = JSON.parse(target.slice(MATERIAL_LEGACY_PREFIX.length));
  } catch (e) {
    return null;
  }
  if (!Array.isArray(parts) || parts.length !== 3) return null;
  for (let i = 0; i < LEARNING_MATERIALS.length; i++) {
    const m = LEARNING_MATERIALS[i];
    if ((m.name || '') === parts[0] && (m.category || '') === parts[1] &&
        (m.subcategory || '') === parts[2]) return m;
  }
  return null;
}

// 只给了 target 时：先按论文 ID 匹配，再按资料 ID 匹配（两个 ID 空间互不重叠）
function resolvePapersTarget(deep) {
  const target = deep ? deep.target : '';
  if (!target) return null;
  if (deep.kind === 'material') {
    const m = findMaterialByTarget(target);
    return m ? { kind: 'material', item: m } : null;
  }
  if (deep.kind === 'paper') {
    const p = findPaperByTarget(target);
    return p ? { kind: 'paper', item: p } : null;
  }
  const p = findPaperByTarget(target);
  if (p) return { kind: 'paper', item: p };
  const m = findMaterialByTarget(target);
  return m ? { kind: 'material', item: m } : null;
}

function deeplinkMissingHtml(kind) {
  const what = kind === 'material' ? '学习资料' : '论文';
  return '<div class="deeplink-notice" role="status">' +
    '🔗 找不到这条' + what + '：链接可能来自已删除或已重命名的条目。下面为你显示完整列表。' +
    '</div>';
}

// 高亮 + 滚动进视口 + 键盘焦点；返回是否真的定位到节点
function locatePapersTarget(app, kind, item, token) {
  if (!app || !app.isConnected || token !== _routeToken) return false;
  const isMaterial = kind === 'material';
  const attr = isMaterial ? 'data-material-key' : 'data-paper-key';
  const key = isMaterial ? materialTargetKey(item) : paperTargetKey(item);
  if (!key) return false;
  const nodes = app.querySelectorAll(isMaterial ? '.file-item' : '.paper-card');
  let node = null;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].getAttribute(attr) === key) { node = nodes[i]; break; }
  }
  if (!node) return false;
  node.classList.add('deeplink-target');
  node.setAttribute('aria-current', 'true');
  node.setAttribute('tabindex', '-1');
  if (!isMaterial) node.classList.add('expanded');   // 论文自动展开摘要
  if (!isMaterial) {
    node.setAttribute('aria-expanded', 'true');
    paperLearningLoad(node);
  }
  if (typeof node.scrollIntoView === 'function') {
    // 深链要"落点即到位"：优先 instant，避免 CSS scroll-behavior:smooth 的动画
    // 让目标和视口最多差几百毫秒（截图/可访问性检查都会看到"没进视口"）。
    try {
      node.scrollIntoView({ block: 'center', behavior: 'instant' });
    } catch (e) {
      node.scrollIntoView({ block: 'center' });
    }
  }
  try {
    node.focus({ preventScroll: true });
  } catch (e) {
    try { node.focus(); } catch (e2) { /* 极老浏览器忽略 */ }
  }
  return true;
}

// ============================================
// Papers & Learning Materials Renderers
// ============================================
function getPaperCategoryIcon(cat) {
  const icons = {
    '具身智能': '🧠',
    '双足机器人': '🦿',
    '轮足机器人': '🦼',
    '软体机器人': '🪱',
    '港大教授论文': '🎓',
    '课程论文': '📖',
    '已读论文': '✅',
    '其他机器人': '🤖',
    '未分类': '📄',
  };
  return icons[cat] || '📄';
}

// 论文类型展示文案：数据里的 type 是 Zotero 英文枚举，直接渲染会把
// "conferencePaper" 之类的内部值暴露给读者；这里只做展示层映射，数据不动。
const PAPER_TYPE_LABELS = {
  journalArticle: '期刊论文',
  conferencePaper: '会议论文',
  preprint: '预印本',
  bookSection: '书章',
  thesis: '学位论文',
  report: '报告',
  other: '其他',
};

function paperTypeLabel(type) {
  return PAPER_TYPE_LABELS[type] || '其他';
}

// 论文卡片展开/收起：点击与键盘（Enter/Space）共用，并同步 aria-expanded
function togglePaperCard(el) {
  if (!el) return;
  const expanded = el.classList.toggle('expanded');
  el.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  if (expanded) paperLearningLoad(el);
  else paperLearningHide(el);
}

// M3C-2：论文反向学习入口按需渲染。区域是卡片的兄弟节点，而不是 role=button
// 卡片内部：这样文章链接既不会触发父卡片收起，也不会在键盘语义上形成嵌套交互。
function paperLearningRegion(card) {
  const next = card && card.nextElementSibling;
  return next && next.classList && next.classList.contains('paper-learning-links') ? next : null;
}

function paperLearningHide(card) {
  const region = paperLearningRegion(card);
  if (region) {
    region.hidden = true;
    region.removeAttribute('data-learning-loading');
  }
}

// 论文反向引用：post 目标必须在当前权威 POSTS 中存在，并按稳定 ID 去重。
// 「确认零引用」需要四个条件同时成立：byTarget 结构有效、索引收录了该论文、
// 索引与当前文章集一致、没有任何目标被过滤。
// D5：当前会话已核对过正文的文章以正文为准 —— 正文删掉的引用移除、正文新增的引用补上；
// 尚未核对正文的条目只能标为「索引记录」，不能宣称是当前正文已验证的显式引用。
function paperCitationView(idx, paperKey) {
  const pid = paperKey.indexOf('paper:') === 0 ? paperKey.slice('paper:'.length) : paperKey;
  const targetKey = 'paper:' + pid;
  const auth = learningPostAuthority();
  const byTarget = (idx && idx.byTarget && typeof idx.byTarget === 'object' &&
    !Array.isArray(idx.byTarget)) ? idx.byTarget : null;
  const hasKey = !!(byTarget && Object.prototype.hasOwnProperty.call(byTarget, targetKey));
  const rawList = hasKey && Array.isArray(byTarget[targetKey]) ? byTarget[targetKey] : null;
  // 缺省键代表真实零引用；键存在却不是数组说明结构已损坏，不能当作 0
  const structureOk = !!byTarget && (!hasKey || Array.isArray(byTarget[targetKey]));
  const seen = Object.create(null);
  const items = [];
  let dropped = 0, removedByBody = 0, addedByBody = 0;
  (rawList || []).forEach(function (key) {
    if (typeof key !== 'string' || key.indexOf('post:') !== 0 || seen[key]) return;
    seen[key] = true;
    const id = key.slice('post:'.length);
    const post = auth[id];
    if (!post) { dropped++; return; }            // 目标已删除/当前版本不存在：不生成死链
    const rec = _bodyRefRecords[id];
    if (rec && !rec.papers[pid]) { removedByBody++; return; }   // 正文已确认删除该引用
    items.push({
      key: key, id: id, title: post.title || id, href: '#/post/' + id,
      source: (rec && rec.papers[pid]) ? 'body' : 'index'
    });
  });
  // 正文新增：本会话已核对正文的文章引用了该论文，但索引尚未收录
  Object.keys(_bodyRefRecords).forEach(function (id) {
    if (!_bodyRefRecords[id].papers[pid] || seen['post:' + id]) return;
    const post = auth[id];
    if (!post) return;
    seen['post:' + id] = true;
    addedByBody++;
    items.push({ key: 'post:' + id, id: id, title: post.title || id, href: '#/post/' + id, source: 'body' });
  });
  const known = !!(idx && idx._byKey && idx._byKey[targetKey]);
  const relation = learningIndexRelation(idx);
  const confirmed = structureOk && known && relation === 'same';
  let status;
  if (!confirmed) status = items.length ? 'partial' : 'unconfirmed';
  else if (!items.length) status = (removedByBody || dropped) ? 'partial' : 'zero';
  else if (dropped || removedByBody || addedByBody) status = 'partial';
  else status = 'ready';
  return { status: status, items: items, dropped: dropped, removedByBody: removedByBody, addedByBody: addedByBody };
}

function paperCitationNote(view) {
  const notes = [];
  if (view.removedByBody > 0) {
    notes.push('有 ' + view.removedByBody + ' 条索引引用与当前正文不一致，已按正文移除。');
  }
  if (view.addedByBody > 0) {
    notes.push('已按当前正文补充 ' + view.addedByBody + ' 条引用。');
  }
  if (view.dropped > 0) {
    notes.push('另有 ' + view.dropped + ' 条引用指向当前不存在的文章，已过滤。');
  }
  if (!notes.length) notes.push('索引与当前文章版本不一致，部分引用可能未列出。');
  return notes.join(' ');
}

function paperLearningHtml(idx, paperKey, view) {
  const v = view || paperCitationView(idx, paperKey);
  if (v.status === 'unconfirmed') {
    return '<div class="paper-learning-inner"><h3 class="paper-learning-title">🔗 站内学习入口</h3>' +
      '<p class="paper-learning-degraded" role="status">站内引用索引尚未覆盖该论文，无法确认是否存在站内引用；论文信息不受影响。</p></div>';
  }
  if (!v.items.length) {
    if (v.status === 'partial') {
      // 索引里的引用已被正文核对推翻：不展示死链，也不谎称「0 篇」
      return '<div class="paper-learning-inner"><h3 class="paper-learning-title">🔗 站内学习入口</h3>' +
        '<p class="paper-learning-degraded" role="status">' + escapeHtml(paperCitationNote(v)) +
        ' 暂无法确认当前站内引用数量。</p></div>';
    }
    // 索引记录为空：只说「索引记录 0 篇」，不承诺当前正文也没有引用
    return '<div class="paper-learning-inner"><h3 class="paper-learning-title">🔗 站内学习入口</h3>' +
      '<p class="paper-learning-empty">索引记录 0 篇 · 当前索引中没有站内文章引用该论文。</p></div>';
  }
  const note = v.status === 'partial'
    ? '<p class="paper-learning-degraded" role="status">' + escapeHtml(paperCitationNote(v)) + '</p>'
    : '';
  const hasIndexOnly = v.items.some(function (i) { return i.source !== 'body'; });
  const legend = hasIndexOnly
    ? '<p class="paper-learning-note">「索引记录」表示该关联来自构建索引，本次会话尚未核对正文。</p>'
    : '';
  return '<div class="paper-learning-inner"><h3 class="paper-learning-title">' +
    '🔗 引用该论文的站内文章 <span class="paper-learning-count">' + v.items.length + ' 篇</span></h3>' +
    '<ul class="paper-learning-list">' + v.items.map(function (item) {
      const meta = item.source === 'body' ? '正文显式引用' : '索引记录';
      return '<li><a href="' + escapeHtml(item.href) + '">' + escapeHtml(item.title) + '</a>' +
        '<span class="paper-learning-meta">' + meta + '</span></li>';
    }).join('') + '</ul>' + note + legend + '</div>';
}

function paperLearningLoad(card) {
  if (!card || !card.classList.contains('expanded')) return;
  const key = card.getAttribute('data-paper-key') || '';
  if (!key) return;
  let region = paperLearningRegion(card);
  if (!region) {
    region = document.createElement('section');
    region.className = 'paper-learning-links';
    region.setAttribute('data-paper-learning', key);
    region.setAttribute('aria-label', '引用该论文的站内文章');
    region.hidden = true;
    card.insertAdjacentElement('afterend', region);
  }
  region.hidden = false;
  if (region.getAttribute('data-learning-filled') === '1') return;
  if (region.getAttribute('data-learning-loading') === '1') return;
  region.setAttribute('data-learning-loading', '1');
  region.innerHTML = '<p class="paper-learning-loading" role="status">正在加载站内引用…</p>';
  const token = _routeToken;
  loadContentLinksIndex().then(function (idx) {
    if (token !== _routeToken || !card.isConnected || !region.isConnected) return;
    if (!card.classList.contains('expanded')) return;
    if (region.getAttribute('data-paper-learning') !== key) return;
    if (!idx) {
      region.innerHTML = '<p class="paper-learning-degraded" role="status">' +
        '站内引用索引暂不可用，无法确认引用文章；论文信息不受影响。</p>';
      region.setAttribute('data-learning-state', 'degraded');
      region.removeAttribute('data-learning-loading');
      return;
    }
    const view = paperCitationView(idx, key);
    region.innerHTML = paperLearningHtml(idx, key, view);
    region.setAttribute('data-learning-filled', '1');
    region.setAttribute('data-learning-state',
      (view.status === 'unconfirmed' || view.status === 'partial') ? 'degraded' : 'ready');
    region.removeAttribute('data-learning-loading');
  }).catch(function (e) {
    console.warn('论文反向学习入口加载失败:', e && e.message);
    if (token !== _routeToken || !region.isConnected) return;
    region.innerHTML = '<p class="paper-learning-degraded" role="status">' +
      '站内引用索引暂不可用，无法确认引用文章；论文信息不受影响。</p>';
    region.setAttribute('data-learning-state', 'degraded');
    region.removeAttribute('data-learning-loading');
  });
}

function renderPapers() {
  let html = `
    <div class="papers-page">
      <h1 class="page-title">📄 论文与学习资料</h1>
      <p class="page-desc">Zotero 论文库 + 个人学习资料整理</p>
      <div class="paper-tabs">
        <button class="paper-tab ${paperTab === 'papers' ? 'active' : ''}" onclick="setPaperTab('papers')">
          📄 论文 (${PAPERS.length})
        </button>
        <button class="paper-tab ${paperTab === 'materials' ? 'active' : ''}" onclick="setPaperTab('materials')">
          📚 学习资料 (${LEARNING_MATERIALS.length})
        </button>
      </div>
  `;

  if (paperTab === 'papers') {
    html += renderPapersTab();
  } else {
    html += renderMaterialsTab();
  }

  html += '</div>';
  return html;
}

function renderPapersTab() {
  const preferredCategories = ['具身智能', '双足机器人', '轮足机器人', '软体机器人', '港大教授论文', '课程论文', '已读论文', '其他机器人', '未分类'];
  const extraCategories = Object.keys(PAPER_CATEGORIES).filter(cat => !preferredCategories.includes(cat));
  const categoryOrder = preferredCategories.concat(extraCategories.sort());

  let html = `
    <div class="search-wrap" style="margin-bottom: 20px;">
      <svg class="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg>
      <input type="text" id="paperSearchInput" placeholder="搜索论文标题/作者/摘要..." aria-label="搜索论文（标题/作者/摘要）" class="search-input" value="${escapeHtml(paperSearchQuery)}">
    </div>
    <div class="category-filter">
      <span class="category-chip ${!activePaperCategory ? 'active' : ''}" data-paper-category="" role="button" tabindex="0" aria-pressed="${!activePaperCategory}">全部</span>
  `;

  for (const cat of categoryOrder) {
    if (PAPER_CATEGORIES[cat]) {
      html += `<span class="category-chip ${activePaperCategory === cat ? 'active' : ''}" data-paper-category="${escapeHtml(cat)}" role="button" tabindex="0" aria-pressed="${activePaperCategory === cat}">
        ${getPaperCategoryIcon(cat)} ${escapeHtml(cat)}
        <span class="chip-count">${PAPER_CATEGORIES[cat].count}</span>
      </span>`;
    }
  }
  html += '</div>';

  let filtered = PAPERS;
  if (activePaperCategory) {
    filtered = filtered.filter(p => p.category === activePaperCategory);
  }
  if (paperSearchQuery) {
    const q = paperSearchQuery.toLowerCase();
    filtered = filtered.filter(p =>
      (p.title || '').toLowerCase().includes(q) ||
      (p.authors || '').toLowerCase().includes(q) ||
      (p.abstract || '').toLowerCase().includes(q) ||
      (p.venue || '').toLowerCase().includes(q)
    );
  }

  if (filtered.length === 0) {
    html += `<div class="empty-state"><div class="empty-state-icon">🔍</div><p>没有找到匹配的论文</p></div>`;
  } else {
    const grouped = {};
    filtered.forEach(p => {
      if (!grouped[p.category]) grouped[p.category] = [];
      grouped[p.category].push(p);
    });

    for (const cat of categoryOrder) {
      if (!grouped[cat]) continue;
      html += `
        <div class="course-section">
          <h2 class="course-section-title">
            ${getPaperCategoryIcon(cat)} ${escapeHtml(cat)}
            <span class="section-count">${grouped[cat].length} 篇</span>
          </h2>
      `;
      for (const paper of grouped[cat]) {
        const typeClass = paper.type || 'other';
        let pdfLink = '';
        if (paper.url) {
          pdfLink = `<a class="paper-pdf-link" href="${escapeHtml(paper.url)}" target="_blank" rel="noopener">🔗 PDF</a>`;
        }
        const venue = paper.venue ? `<span class="meta-item">📰 ${escapeHtml(paper.venue)}</span>` : '';
        const date = paper.date ? `<span class="meta-item">📅 ${escapeHtml(paper.date)}</span>` : '';

        html += `
          <div class="paper-card" data-paper-key="${escapeHtml(paperTargetKey(paper))}" tabindex="0" role="button" aria-expanded="false" onclick="togglePaperCard(this)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();togglePaperCard(this)}">
            <div class="paper-card-title">${escapeHtml(paper.title)}</div>
            <div class="paper-card-authors">${escapeHtml(paper.authors)}</div>
            <div class="paper-card-meta">
              <span class="paper-type-badge ${typeClass}">${escapeHtml(paperTypeLabel(paper.type))}</span>
              ${venue}
              ${date}
              ${pdfLink}
            </div>
            ${paper.abstract ? `<div class="paper-abstract">${escapeHtml(paper.abstract)}</div>` : ''}
          </div>
        `;
      }
      html += '</div>';
    }
  }

  return html;
}

function renderMaterialsTab() {
  let html = `
    <div class="search-wrap" style="margin-bottom: 20px;">
      <svg class="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg>
      <input type="text" id="paperSearchInput" placeholder="搜索学习资料..." aria-label="搜索学习资料" class="search-input" value="${escapeHtml(paperSearchQuery)}">
    </div>
  `;

  let filtered = LEARNING_MATERIALS;
  if (paperSearchQuery) {
    const q = paperSearchQuery.toLowerCase();
    filtered = filtered.filter(m =>
      m.name.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q) ||
      (m.subcategory || '').toLowerCase().includes(q)
    );
  }

  if (filtered.length === 0) {
    html += `<div class="empty-state"><div class="empty-state-icon">🔍</div><p>没有找到匹配的资料</p></div>`;
  } else {
    const grouped = {};
    filtered.forEach(m => {
      if (!grouped[m.category]) grouped[m.category] = [];
      grouped[m.category].push(m);
    });

    const catIcons = { 'ANSYS仿真': '🔧', '机械臂CAD模型': '🦾', 'CAD建模': '📐' };

    for (const [cat, materials] of Object.entries(grouped)) {
      html += `
        <div class="course-section">
          <h2 class="course-section-title">
            ${catIcons[cat] || '📁'} ${cat}
            <span class="section-count">${materials.length} 个文件</span>
          </h2>
          <div class="file-list">
            <div class="file-list-header">文件列表 (${materials.length})</div>
      `;
      for (const m of materials) {
        const typeClass = getFileTypeClass(m.type);
        html += `
          <div class="file-item" data-material-key="${escapeHtml(materialTargetKey(m))}">
            <span class="file-type-badge ${typeClass}">${escapeHtml(m.type)}</span>
            <span class="file-name">${escapeHtml(m.name)}</span>
            ${m.subcategory ? `<span class="file-path">${escapeHtml(m.subcategory)}</span>` : ''}
            <span class="file-size">${m.sizeFormatted}</span>
          </div>
        `;
      }
      html += '</div></div>';
    }
  }

  return html;
}

function renderAbout() {
  return `
    <div class="about-page fade-in">
      <div class="about-header">
        <div class="about-avatar">🦐</div>
        <h1 class="about-name">Eric</h1>
        <p class="about-bio">产线智能化工程师 / 机器人爱好者 / 周末城市探索者</p>
      </div>

      <div class="markdown-body">
        <p>你好，我是 Eric，在深圳工作生活。白天搞产线智能化和机器人，晚上偶尔写写技术笔记。</p>
        <p>这个博客记录我在以下领域的探索和思考：</p>
        <ul>
          <li><strong>智能制造</strong>：产线数字化、智能检测、工艺优化</li>
          <li><strong>机器人</strong>：机械臂控制、轨迹规划、具身智能</li>
          <li><strong>VLA模型</strong>：Vision-Language-Action 架构的实践与思考</li>
          <li><strong>生活随笔</strong>：深圳周边探索、读书笔记</li>
        </ul>
      </div>

      <div class="about-section">
        <h3>📍 坐标</h3>
        <p>深圳 / 香港（工作日在香港，周末回深圳）</p>
      </div>

      <div class="about-section">
        <h3>🔧 技术栈</h3>
        <p>Python / C++ / ROS2 / PyTorch / PLC / OPC UA</p>
      </div>

      <div class="about-section">
        <h3>📚 关注方向</h3>
        <p>具身智能 · VLA模型 · 机械臂控制 · 产线智能化 · 柔性制造</p>
      </div>

      <div class="about-section">
        <h3>🌐 联系我</h3>
        <div class="about-links">
          <a href="#/" class="about-link">📝 博客首页</a>
          <a href="#/courses" class="about-link">📚 课程资料库</a>
          <a href="#/papers" class="about-link">📄 论文与资料</a>
          <a href="#/tags" class="about-link">🏷️ 按标签浏览</a>
          <a href="#/projects" class="about-link">🛠️ 项目作品</a>
          <a href="#/archive" class="about-link">🗓️ 文章归档</a>
          <a href="#/links" class="about-link">🔗 友情链接</a>
        </div>
      </div>

      <div class="about-section">
        <h3>💡 关于这个博客</h3>
        <p>纯前端实现，零后端依赖，Markdown 渲染。</p>
        <p>博客文章存储在 data.js，课程资料索引存储在 courses.js，部署简单到只需一个静态服务器。</p>
        <p>📚 <a href="#/courses">课程笔记</a> 整理了本科到研究生阶段的课程笔记${typeof COURSES !== 'undefined' ? `，覆盖 ${COURSES.length} 门课程中的 ${typeof COURSE_NOTES !== 'undefined' ? Object.keys(COURSE_NOTES).length : 0} 门` : ''}，按 8 个学科方向分类归档。</p>
      </div>
    </div>
  `;
}

// ============================================
// Batch 9D：项目作品集（详情页 + 知识/推荐接入）
// ============================================
// 稳定 ID 不进 URL 编码之外的处理；路由为 #/project/<id>。
function projectHref(id) {
  return '#/project/' + encodeURIComponent(id);
}

function projectById(id) {
  const list = (typeof PROJECTS !== 'undefined' ? PROJECTS : []);
  return list.find(p => p.id === id) || null;
}

// 示例身份标记：列表、详情、推荐卡片都要能一眼看出"这不是真实成果"
function projectDemoBadge(p, extraClass) {
  if (!p || !p.example) return '';
  return '<span class="project-demo-badge' + (extraClass ? ' ' + extraClass : '') +
    '" title="示例数据：占位文案，未经独立验证">示例</span>';
}

function projectStatusClass(status) {
  return status === '已完成' ? 'done' : (status === '进行中' ? 'doing' : 'other');
}

// 只认 http(s)：项目数据属于不可信文本，禁止 javascript:/data: 等协议
function safeExternalUrl(url) {
  if (typeof url !== 'string') return '';
  const u = url.trim();
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(u)) return '';
  return u;
}

function renderProjects() {
  const anyExample = PROJECTS.some(p => p.example);
  const grid = PROJECTS.map(p => `
    <article class="project-card" data-href="${projectHref(p.id)}" tabindex="0" role="link"
      aria-label="${escapeHtml(p.name + '（查看详情）')}">
      <div class="project-card-head">
        <span class="project-card-icon">${escapeHtml(p.icon || '📦')}</span>
        <span class="project-card-name">${escapeHtml(p.name)}</span>
        ${projectDemoBadge(p)}
        <span class="project-card-status ${projectStatusClass(p.status)}">${escapeHtml(p.status || '')}</span>
      </div>
      <p class="project-card-desc">${escapeHtml(p.description)}</p>
      ${p.highlights && p.highlights.length ? `
        <ul class="project-card-highlights">
          ${p.highlights.map(h => `<li>${escapeHtml(h)}</li>`).join('')}
        </ul>` : ''}
      <div class="project-card-tech">
        ${(p.tech || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('')}
      </div>
      <div class="project-card-foot">
        <span class="project-card-year">${escapeHtml(p.year || '')} · ${(p.tags || []).map(t => escapeHtml(t)).join(' / ')}</span>
        <a class="project-card-link" href="${projectHref(p.id)}">查看详情 →</a>
      </div>
    </article>
  `).join('');

  return `
    <div class="fade-in">
      <h1 class="page-title">项目作品集</h1>
      <p class="page-intro">这里记录我做过的工程实践与项目。部分项目因保密要求未公开细节，仅作能力展示。</p>
      ${anyExample ? `<p class="project-demo-notice" role="note">⚠️ ${escapeHtml(PROJECTS_EXAMPLE_NOTICE)}</p>` : ''}
      <div class="projects-grid">${grid}</div>
    </div>
  `;
}

// 可选字段统一按"没有就不渲染"处理，不生成占位文案
function projectSectionHtml(title, inner, cls) {
  if (!inner) return '';
  return `<section class="project-section ${cls || ''}">
      <h2 class="project-section-title">${escapeHtml(title)}</h2>
      ${inner}
    </section>`;
}

function projectListHtml(items) {
  const list = (items || []).filter(x => typeof x === 'string' && x.trim());
  if (!list.length) return '';
  return '<ul class="project-bullets">' + list.map(x => `<li>${escapeHtml(x)}</li>`).join('') + '</ul>';
}

function renderProjectDetail(id) {
  const p = projectById(id);
  if (!p) return renderProjectMissing(id);

  const repo = (p.visibility === 'private') ? '' : safeExternalUrl(p.repository);
  const link = (p.visibility === 'private') ? '' : safeExternalUrl(p.link);

  const techHtml = (p.tech && p.tech.length)
    ? `<div class="project-tags">${p.tech.map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div>`
    : '';
  const tagHtml = (p.tags && p.tags.length)
    ? `<div class="project-tags project-tags-note">${p.tags.map(t => `<a class="tag tag-link" href="#/tags/${encodeURIComponent(t)}">${escapeHtml(t)}</a>`).join('')}</div>`
    : '';

  const sections = [
    projectSectionHtml('项目背景', p.background ? `<p>${escapeHtml(p.background)}</p>` : ''),
    projectSectionHtml('目标', projectListHtml(p.objectives)),
    projectSectionHtml('技术方案', p.architecture ? `<p>${escapeHtml(p.architecture)}</p>` : ''),
    projectSectionHtml('关键做法', projectListHtml(p.approach)),
    projectSectionHtml('时间线', (p.timeline && p.timeline.length)
      ? '<ol class="project-timeline">' + p.timeline.map(function (t) {
        return '<li><span class="project-timeline-time">' + escapeHtml((t && t.time) || '') +
          '</span><span class="project-timeline-text">' + escapeHtml((t && t.text) || '') + '</span></li>';
      }).join('') + '</ol>'
      : ''),
    projectSectionHtml('结果与指标', projectListHtml(p.results), 'project-section-results'),
    projectSectionHtml('已知限制', projectListHtml(p.limitations)),
    projectSectionHtml('参考', (p.references && p.references.length)
      ? '<ul class="project-bullets">' + p.references.map(function (r) {
        const url = safeExternalUrl(r && r.url);
        const label = escapeHtml((r && r.label) || url);
        return '<li>' + (url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label) + '</li>';
      }).join('') + '</ul>'
      : '')
  ].join('');

  const actions = [];
  if (link) actions.push('<a class="project-ext-link" href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">项目链接 ↗</a>');
  if (repo) actions.push('<a class="project-ext-link" href="' + escapeHtml(repo) + '" target="_blank" rel="noopener noreferrer">公开仓库 ↗</a>');

  const highlights = projectListHtml(p.highlights);

  return `
    <div class="article-detail fade-in project-detail" data-project-id="${escapeHtml(p.id)}">
      <div class="article-detail-header">
        <div class="project-detail-badges">
          <span class="project-card-status ${projectStatusClass(p.status)}">${escapeHtml(p.status || '')}</span>
          ${p.year ? `<span class="project-detail-year">${escapeHtml(p.year)}</span>` : ''}
          ${projectDemoBadge(p, 'project-demo-badge-lg')}
        </div>
        <h1 class="article-detail-title">${escapeHtml(p.icon || '📦')} ${escapeHtml(p.name)}</h1>
        <p class="article-detail-meta">${escapeHtml(p.year || '')}${p.status ? ' · ' + escapeHtml(p.status) : ''}</p>
      </div>
      <div class="article-detail-body project-detail-body">
        ${p.example ? `<div class="project-demo-banner" role="note">
          <strong>示例项目</strong>
          <span>${escapeHtml(PROJECTS_EXAMPLE_NOTICE)}</span>
        </div>` : ''}
        <p class="project-lede">${escapeHtml(p.description)}</p>
        ${techHtml ? projectSectionHtml('技术栈', techHtml) : ''}
        ${highlights ? projectSectionHtml(p.example ? '功能亮点（示例文案，未经独立验证）' : '功能亮点', highlights) : ''}
        ${sections}
        ${tagHtml ? projectSectionHtml('技术方向', tagHtml) : ''}
        ${actions.length ? `<p class="project-actions">${actions.join('')}</p>` : ''}
        ${relatedSlotHtml('project', p.id)}
        ${backlinksSlotHtml('project', p.id)}
        <p class="project-back"><a href="#/projects">← 返回项目作品集</a></p>
      </div>
    </div>
  `;
}

function renderProjectMissing(id) {
  return `
    <div class="article-detail fade-in">
      <div class="empty-state">
        <div class="empty-state-icon">🧭</div>
        <p>没有找到这个项目${id ? '：<code>' + escapeHtml(id) + '</code>' : ''}</p>
        <p>项目可能已改名或尚未公开。<a href="#/projects">查看全部项目</a></p>
      </div>
    </div>
  `;
}

function renderArchive() {
  const posts = getAllPosts().slice().sort((a, b) => b.date.localeCompare(a.date));
  const byYear = {};
  posts.forEach(p => {
    const y = p.date.slice(0, 4);
    if (!byYear[y]) byYear[y] = [];
    byYear[y].push(p);
  });
  const years = Object.keys(byYear).sort((a, b) => b - a);
  let html = `<h1 class="page-title">文章归档</h1><p class="page-desc">共 ${posts.length} 篇文章</p>`;
  years.forEach(y => {
    html += `<div class="archive-year">${y} 年 (${byYear[y].length})</div>`;
    byYear[y].forEach(p => {
      const mm = p.date.slice(5, 7);
      const dd = p.date.slice(8, 10);
      html += `
        <div class="archive-item">
          <span class="archive-date">${mm}-${dd}</span>
          <a href="#/post/${p.id}" class="archive-title">${escapeHtml(p.title)}</a>
        </div>`;
    });
  });
  return html;
}

function renderLinks() {
  const links = [
    { name: 'WorkBuddy', desc: '我使用的 AI 工作助手', url: 'https://workbuddy.cn', icon: '🤖' },
    { name: 'GitHub', desc: '我的代码与博客源码', url: 'https://github.com/EricZhao666', icon: '🐙' },
    { name: '交换友链', desc: '想要互换链接？在「关于」页联系我', url: '#/about', icon: '🔗' }
  ];
  const cards = links.map(l => `
    <a class="link-card" href="${l.url}" ${l.url.startsWith('http') ? 'target="_blank" rel="noopener"' : ''}>
      <span class="link-card-avatar">${l.icon}</span>
      <span>
        <div class="link-card-name">${escapeHtml(l.name)}</div>
        <div class="link-card-desc">${escapeHtml(l.desc)}</div>
      </span>
    </a>`).join('');
  return `
    <div class="fade-in">
      <h1 class="page-title">友情链接</h1>
      <p class="page-intro">志同道合的技术博客与工具。欢迎交换友链。</p>
      <div class="links-grid">${cards}</div>
    </div>
  `;
}

// ============================================
// Editor
// Batch 8A   ：编辑器只导出本地 JSON（不联网、不写仓库、不需要 Token）
// Batch 8B-1 ：新增「编辑已有文章」模式（id 固定、链接不变、导出更新稿）
// ============================================

var EDIT_DRAFT_PREFIX = 'blog_draft_edit::';
var _editorMode = 'new';      // 'new' | 'edit'
var _editCtx = null;          // 编辑模式的原文快照 { id, title, date, tags, excerpt, content }

function isEditorRoute(hash) {
  return hash === '/editor' || String(hash || '').indexOf('/editor/') === 0;
}

// 兼容期文章（js/user-posts.js）正文内联在 JSON 数组里，导入器不会写这个文件，
// 因此它们在编辑器里是**只读**的：绝不假装能改，也绝不覆盖。
function isLegacyPost(post) {
  if (!post || typeof USER_POSTS === 'undefined') return false;
  return USER_POSTS.some(function (u) { return u.id === post.id; });
}

function editorPostOptions(selectedId) {
  return getAllPosts().map(function (p) {
    var legacy = isLegacyPost(p);
    var label = p.title + '（' + p.date + '）' + (legacy ? ' · 只读' : '');
    return '<option value="' + escapeHtml(p.id) + '"' +
      (p.id === selectedId ? ' selected' : '') +
      (legacy ? ' data-legacy="1"' : '') + '>' + escapeHtml(label) + '</option>';
  }).join('');
}

// ============================================
// Markdown 编辑内核（Batch 8B-2）
// 设计原则：
//   1. 纯函数：输入 (text, start, end, …) → 输出 {start, end, replacement, selStart, selEnd}，
//      不碰 DOM，便于单元测试；按钮与快捷键共用同一套实现；
//   2. 应用层只做一件事：把结果交回 textarea（优先 document.execCommand('insertText')，
//      走浏览器原生编辑管线 → 原生 Undo/Redo 与 input 事件都不会被破坏）；
//   3. 所有插入都经过 escapeHtml 之外的 **Markdown 文本** 处理，不拼 HTML。
// ============================================

var MD_INDENT = '  ';                       // Tab 缩进 = 2 空格（GitHub 习惯）
var MD_IMAGE_DIR = 'images';                // 站内图片目录（仓库根，与 icons/ 同级）
var MD_IMAGE_MAX_BYTES = 2 * 1024 * 1024;   // 单张图片上限 2 MiB（本地校验，不上传）
var MD_PLACEHOLDER = {
  bold: '加粗文字',
  italic: '斜体文字',
  code: '代码',
  codeBody: '在这里写代码',
  linkText: '链接文字',
  imageAlt: '图片描述',
  tableCell: '列 1'
};

var MDEditor = (function () {
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function lineStartOf(text, i) {
    if (i <= 0) return 0;                       // 注意：不能从 i-1 之外的位置搜，否则开头就是 \n 时会偏一行
    var idx = text.lastIndexOf('\n', i - 1);
    return idx === -1 ? 0 : idx + 1;
  }

  function lineEndOf(text, i) {                       // 该行结尾（不含 \n）
    var idx = text.indexOf('\n', i);
    return idx === -1 ? text.length : idx;
  }

  // 选区覆盖的整块行范围。选区末尾正好落在行首时，不多算下一行。
  function blockRange(text, start, end) {
    var last = (end > start) ? end - 1 : start;
    return { start: lineStartOf(text, start), end: lineEndOf(text, last) };
  }

  function edit(start, end, replacement, selStart, selEnd) {
    var ss = (selStart == null) ? start : selStart;
    var se = (selEnd == null) ? ss : selEnd;
    return { start: start, end: end, replacement: replacement, selStart: ss, selEnd: se };
  }

  // ---- 行级编辑 ----
  function applyLines(text, start, end, transform) {
    var r = blockRange(text, start, end);
    var lines = text.slice(r.start, r.end).split('\n');
    var out = transform(lines, r);
    var block = out.join('\n');
    return edit(r.start, r.end, block, r.start, r.start + block.length);
  }

  function toggleLinePrefix(text, start, end, prefix, re) {
    return applyLines(text, start, end, function (lines) {
      var filled = lines.filter(function (l) { return l !== ''; });
      var all = filled.length > 0 && filled.every(function (l) { return re.test(l); });
      return lines.map(function (l) {
        if (all) return l.replace(re, '');
        var bare = l.replace(re, '');
        return prefix + bare;
      });
    });
  }

  function setHeading(text, start, end, level) {
    var want = new Array(level + 1).join('#') + ' ';
    var sameRe = new RegExp('^#{' + level + '} ');
    var anyRe = /^#{1,6} /;
    return applyLines(text, start, end, function (lines) {
      var filled = lines.filter(function (l) { return l !== ''; });
      var same = filled.length > 0 && filled.every(function (l) { return sameRe.test(l); });
      return lines.map(function (l) {
        if (same) return l.replace(sameRe, '');
        return want + l.replace(anyRe, '');
      });
    });
  }

  function toggleQuote(text, start, end) {
    return toggleLinePrefix(text, start, end, '> ', /^> ?/);
  }

  function toggleUnorderedList(text, start, end) {
    return toggleLinePrefix(text, start, end, '- ', /^(?:[-*+] )/);
  }

  function toggleOrderedList(text, start, end) {
    return applyLines(text, start, end, function (lines) {
      var filled = lines.filter(function (l) { return l !== ''; });
      var all = filled.length > 0 && filled.every(function (l) { return /^\d+\. /.test(l); });
      var n = 0;
      return lines.map(function (l) {
        var bare = l.replace(/^\d+\. /, '');
        if (all) return bare;
        n += 1;
        return n + '. ' + bare;
      });
    });
  }

  function indent(text, start, end, outdent) {
    var r = blockRange(text, start, end);
    var multiline = start !== end && text.slice(start, end).indexOf('\n') !== -1;
    if (!multiline && !outdent) {
      // 单点 Tab：插入一级缩进（2 空格）。不做"到下一个制表位"的对齐，
      // 因为 Markdown 里按 Tab 的预期就是"缩进一格"，对齐会让结果随列号跳变。
      return edit(start, end, MD_INDENT, start + MD_INDENT.length, start + MD_INDENT.length);
    }
    return applyLines(text, start, end, function (lines) {
      if (!outdent) return lines.map(function (l) { return l === '' ? l : MD_INDENT + l; });
      return lines.map(function (l) {
        if (l.slice(0, MD_INDENT.length) === MD_INDENT) return l.slice(MD_INDENT.length);
        return l.replace(/^ {1,2}/, '');
      });
    });
  }

  // ---- 行内包裹 ----
  function toggleInline(text, start, end, marker, placeholder) {
    var len = marker.length;
    if (start !== end) {
      var sel = text.slice(start, end);
      // 选区两侧已经有 marker → 取消格式
      if (text.slice(start - len, start) === marker && text.slice(end, end + len) === marker) {
        return edit(start - len, end + len, sel, start - len, end - len);
      }
      // 选区自身带着 marker（用户选中了 **粗体**）→ 取消格式
      if (sel.length >= 2 * len && sel.slice(0, len) === marker && sel.slice(-len) === marker &&
          sel.slice(len, -len).length) {
        var inner = sel.slice(len, sel.length - len);
        return edit(start, end, inner, start, start + inner.length);
      }
      return edit(start, end, marker + sel + marker, start + len, end + len);
    }
    var body = placeholder || '';
    return edit(start, end, marker + body + marker,
                start + len, start + len + body.length);
  }

  function bold(text, s, e) { return toggleInline(text, s, e, '**', MD_PLACEHOLDER.bold); }
  function italic(text, s, e) { return toggleInline(text, s, e, '*', MD_PLACEHOLDER.italic); }
  function inlineCode(text, s, e) { return toggleInline(text, s, e, '`', MD_PLACEHOLDER.code); }

  // ---- 代码块：正确处理换行与语言标记 ----
  function codeBlock(text, start, end, lang) {
    var r = blockRange(text, start, end);
    var blockText = text.slice(r.start, r.end);
    var m = /^```[^\n]*\n([\s\S]*?)\n```$/.exec(blockText);
    if (m) {                                       // 选区本身就是围栏块 → 取消
      var inner0 = m[1];
      return edit(r.start, r.end, inner0, r.start, r.start + inner0.length);
    }
    // 选区在围栏**内部**（上一次插入后选中的正是代码内容）→ 把上下两行围栏一起去掉
    if (r.start > 0) {
      var prevStart = lineStartOf(text, r.start - 1);
      var prevLine = text.slice(prevStart, r.start - 1);
      var afterStart = r.end + 1;
      if (/^```/.test(prevLine) && afterStart <= text.length) {
        var afterLine = text.slice(afterStart, lineEndOf(text, afterStart));
        if (/^```\s*$/.test(afterLine)) {
          return edit(prevStart, afterStart + afterLine.length, blockText,
                      prevStart, prevStart + blockText.length);
        }
      }
    }
    var inner = blockText;
    if (start === end && !inner) inner = MD_PLACEHOLDER.codeBody;
    var fence = '```' + (lang || '');
    var out = fence + '\n' + inner + '\n```';
    var innerStart = r.start + fence.length + 1;
    return edit(r.start, r.end, out, innerStart, innerStart + inner.length);
  }

  // ---- 链接 / 图片 ----
  function link(text, start, end, url) {
    var sel = text.slice(start, end);
    var isUrl = /^https?:\/\/\S+$/i.test(sel.trim());
    var fromSelection = !!sel && !isUrl;
    var label = fromSelection ? sel : MD_PLACEHOLDER.linkText;
    var target = isUrl ? sel.trim() : (url || 'https://');
    var snippet = '[' + label + '](' + mdUrl(target) + ')';
    // 选区已是文字 → 选中 URL 段（下一步就是粘贴地址）；否则选中占位文字
    var open = snippet.lastIndexOf('(') + 1;
    var close = snippet.length - 1;
    if (fromSelection) return edit(start, end, snippet, start + open, start + close);
    return edit(start, end, snippet, start + 1, start + 1 + label.length);
  }

  function image(alt, url) {
    var snippet = '![' + sanitizeAlt(alt) + '](' + mdUrl(url) + ')';
    return { snippet: snippet };
  }

  function table(text, start, end) {
    var head = '| 列 1 | 列 2 | 列 3 |';
    var sep = '| --- | --- | --- |';
    var row = '|  |  |  |';
    var block = head + '\n' + sep + '\n' + row;
    // 不在行首 → 先换行，保证表格独立成块
    var pre = (start !== 0 && text.charAt(start - 1) !== '\n') ? '\n' : '';
    var snippet = pre + block;
    var cellStart = start + pre.length + 2;          // '| ' 之后
    return edit(start, end, snippet, cellStart, cellStart + MD_PLACEHOLDER.tableCell.length);
  }

  function hr(text, start, end) {
    var pre = (start !== 0 && text[start - 1] !== '\n') ? '\n' : '';
    var snippet = pre + '---\n';
    return edit(start, end, snippet, start + snippet.length, start + snippet.length);
  }

  // ---- 文本安全 ----
  function sanitizeAlt(alt) {
    return String(alt == null ? '' : alt)
      .replace(/[\r\n]+/g, ' ')
      .replace(/[[\]]/g, '')
      .trim()
      .slice(0, 120) || MD_PLACEHOLDER.imageAlt;
  }

  // Markdown 链接目标：含括号/尖括号时用 <…> 包起来，避免提前闭合
  function mdUrl(url) {
    var u = String(url == null ? '' : url).trim();
    if (/[()<>\s]/.test(u)) return '<' + u.replace(/[<>]/g, '') + '>';
    return u;
  }

  // 图片地址白名单：https 绝对地址，或站内相对路径（拒绝 javascript:/data:/http: 等）
  function validateImageUrl(raw) {
    var url = String(raw == null ? '' : raw).trim();
    if (!url) return { ok: false, error: '请输入图片地址' };
    if (/[\u0000-\u001f\u007f]/.test(url)) return { ok: false, error: '地址里包含控制字符' };
    if (/\s/.test(url)) return { ok: false, error: '地址里不能有空格（请用 %20 或改用无空格路径）' };
    if (/[<>"`\\]/.test(url)) return { ok: false, error: '地址里不能出现 < > " ` \\ 这些字符' };

    var scheme = /^([A-Za-z][A-Za-z0-9+.\-]*):/.exec(url);
    if (scheme) {
      var s = scheme[1].toLowerCase();
      if (s === 'https') return { ok: true, url: url, kind: 'remote' };
      if (s === 'http') {
        return { ok: false, error: '只支持 https:// 或站内相对路径（http 会被浏览器按混合内容拦截）' };
      }
      return { ok: false, error: '不支持的协议 ' + s + ':（只允许 https://）' };
    }
    if (url.indexOf('//') === 0) {
      return { ok: false, error: '协议相对地址（//…）不安全，请写完整的 https://' };
    }
    if (url.charAt(0) === '#') return { ok: false, error: '这不是图片地址' };
    if (url.split('/').indexOf('..') !== -1) {
      return { ok: false, error: '站内路径不能包含 ..（会跳出站点根目录）' };
    }
    return { ok: true, url: url, kind: 'relative' };
  }

  var MIME_EXT = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif'
  };
  var EXT_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
                   '.webp': 'image/webp', '.gif': 'image/gif' };

  function checkImageFile(file) {
    if (!file) return { ok: false, error: '请选择一张本地图片' };
    var name = String(file.name || '');
    var ext = (/\.[^.]+$/.exec(name) || [''])[0].toLowerCase();
    var type = String(file.type || '').toLowerCase();
    if (!MIME_EXT[type] && !EXT_MIME[ext]) {
      return { ok: false, error: '只支持 PNG / JPEG / WebP / GIF' };
    }
    var size = Number(file.size || 0);
    if (size <= 0) return { ok: false, error: '这个文件是空的' };
    if (size > MD_IMAGE_MAX_BYTES) {
      return { ok: false, error: '图片过大（' + (size / 1024 / 1024).toFixed(1) + ' MB > 2 MB 上限）' };
    }
    return { ok: true, ext: MIME_EXT[type] || ext.replace('.jpeg', '.jpg'), mime: type || EXT_MIME[ext] };
  }

  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return h >>> 0;
  }

  // 安全文件名：ASCII slug + 基于 (文件名, 大小, 修改时间) 的短哈希 → 同名不同图不会互相覆盖
  function suggestImagePath(file) {
    var check = checkImageFile(file);
    if (!check.ok) return check;
    var name = String(file.name || 'image');
    var base = name.replace(/\.[^.]+$/, '');
    var slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';
    var hash = fnv1a(base + '|' + (file.size || 0) + '|' + (file.lastModified || 0)).toString(36).slice(0, 6);
    return { ok: true, path: MD_IMAGE_DIR + '/' + slug + '-' + hash + check.ext };
  }

  function stats(text) {
    var t = String(text == null ? '' : text);
    var chars = t.replace(/\s/g, '').length;
    var cjk = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    var words = (t.replace(/[\u4e00-\u9fa5]/g, '').match(/\b\w+\b/g) || []).length;
    return { chars: chars, cjk: cjk, words: words, minutes: readingTime(t) };
  }

  return {
    bold: bold, italic: italic, inlineCode: inlineCode,
    setHeading: setHeading, codeBlock: codeBlock,
    toggleQuote: toggleQuote, toggleUnorderedList: toggleUnorderedList,
    toggleOrderedList: toggleOrderedList,
    link: link, image: image, table: table, hr: hr, indent: indent,
    toggleInline: toggleInline, toggleLinePrefix: toggleLinePrefix,
    sanitizeAlt: sanitizeAlt, mdUrl: mdUrl, validateImageUrl: validateImageUrl,
    checkImageFile: checkImageFile, suggestImagePath: suggestImagePath,
    stats: stats, linesOf: blockRange, clamp: clamp
  };
})();
window.MDEditor = MDEditor;

// 把一次编辑写回 textarea。
// 优先 execCommand('insertText')：它走浏览器原生编辑管线，**原生 Undo/Redo 与 input 事件都保留**；
// 只有环境不支持时才退化为 setRangeText + 手动派发 input（jsdom 等）。
function applyMarkdownEdit(textarea, ed) {
  if (!textarea || !ed) return false;
  textarea.focus();
  textarea.setSelectionRange(ed.start, ed.end);

  var done = false;
  if (typeof document.execCommand === 'function') {
    try { done = document.execCommand('insertText', false, ed.replacement); } catch (e) { done = false; }
  }
  if (!done) {
    if (typeof textarea.setRangeText === 'function') {
      textarea.setRangeText(ed.replacement, ed.start, ed.end, 'end');
    } else {
      textarea.value = textarea.value.slice(0, ed.start) + ed.replacement + textarea.value.slice(ed.end);
    }
    // execCommand 路径会自动触发 input；退化路径需要手动补，保证草稿与预览都更新
    var ev;
    try {
      ev = new Event('input', { bubbles: true });
    } catch (e) {
      ev = document.createEvent('Event');
      ev.initEvent('input', true, false);
    }
    textarea.dispatchEvent(ev);
  }

  var value = textarea.value;
  var s = MDEditor.clamp(ed.selStart, 0, value.length);
  var e2 = MDEditor.clamp(ed.selEnd, s, value.length);
  textarea.setSelectionRange(s, e2);
  textarea.focus();
  return true;
}

// 工具栏动作表：id → 纯函数（按钮与快捷键共用）
function runMarkdownAction(action, textarea) {
  if (!textarea) return false;
  var text = textarea.value;
  var s = textarea.selectionStart;
  var e = textarea.selectionEnd;
  var langEl = document.getElementById('editorCodeLang');
  var ed = null;

  switch (action) {
    case 'h1': ed = MDEditor.setHeading(text, s, e, 1); break;
    case 'h2': ed = MDEditor.setHeading(text, s, e, 2); break;
    case 'h3': ed = MDEditor.setHeading(text, s, e, 3); break;
    case 'bold': ed = MDEditor.bold(text, s, e); break;
    case 'italic': ed = MDEditor.italic(text, s, e); break;
    case 'code': ed = MDEditor.inlineCode(text, s, e); break;
    case 'codeblock': ed = MDEditor.codeBlock(text, s, e, langEl ? langEl.value : ''); break;
    case 'ul': ed = MDEditor.toggleUnorderedList(text, s, e); break;
    case 'ol': ed = MDEditor.toggleOrderedList(text, s, e); break;
    case 'quote': ed = MDEditor.toggleQuote(text, s, e); break;
    case 'link': ed = MDEditor.link(text, s, e); break;
    case 'table': ed = MDEditor.table(text, s, e); break;
    case 'hr': ed = MDEditor.hr(text, s, e); break;
    case 'indent': ed = MDEditor.indent(text, s, e, false); break;
    case 'outdent': ed = MDEditor.indent(text, s, e, true); break;
    default: return false;
  }
  return ed ? applyMarkdownEdit(textarea, ed) : false;
}
window.runMarkdownAction = runMarkdownAction;

// ============================================
// DraftHistory（Batch 8B-3）：草稿历史快照
//
// 设计约束（对应 BATCH8B3_REPORT.md「历史版本存储结构」）：
//   1. 现有 localStorage 草稿（blog_draft / blog_draft_edit::<id>）**保持不动**，
//      历史快照另存 IndexedDB；IndexedDB 不可用时退化为进程内内存（只有当前标签页可见）。
//   2. 隔离：scopeKey = 'new' 或 'edit:<文章 id>'，两者、以及不同 id 之间永不互相覆盖。
//   3. 去重：内容指纹（标题/日期/标签/摘要/正文 的 FNV-1a）相同则不重复写入。
//   4. 配额：每个 scopeKey 最多 10 条；先淘汰最旧的 auto，再淘汰最旧的"受保护"记录。
//   5. 只保存 6 个白名单字段，绝不写入 Token/密码等无关数据，也不发起任何网络请求。
//   6. 所有方法都返回 Promise<结果对象>，**从不 reject**：历史模块故障不能影响草稿与导出。
// ============================================
var DraftHistory = (function () {
  var DB_NAME = 'blog-draft-history';
  var DB_VERSION = 1;
  var STORE = 'snapshots';
  var MAX_PER_SCOPE = 10;
  var AUTO_INTERVAL_MS = 5 * 60 * 1000;      // 自动快照最小间隔（约 5 分钟）
  var PREVIEW_CHARS = 80;

  var KIND_MANUAL = 'manual';
  var KIND_AUTO = 'auto';
  var KIND_BACKUP = 'restore-backup';

  var cfg = { scope: 'new', postId: '', now: null };
  var backend = null;            // { name, listAll, put, remove, clear }
  var degradeReason = '';
  var cache = [];                // 当前 scope 的记录（内存镜像，按 savedAt 倒序）
  var lastAutoAt = 0;
  var scopeLoaded = false;       // 是否已经把该 scope 的历史读进内存（防重入）
  var readyPromise = null;
  var tabId = Math.random().toString(36).slice(2, 8);

  function nowMs(at) {
    if (typeof at === 'number' && isFinite(at)) return at;
    if (cfg.now) return cfg.now();
    return Date.now();
  }

  function scopeKey() {
    return cfg.scope === 'edit' ? 'edit:' + (cfg.postId || '') : 'new';
  }

  function hash(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return h.toString(36);
  }

  // 只取白名单字段：历史里绝不允许出现 token / password / 其它状态
  function pickState(state) {
    var s = state || {};
    var tags = s.tags;
    if (typeof tags === 'string') {
      tags = tags.split(/[,，]/).map(function (t) { return t.trim(); })
        .filter(function (t) { return t; });
    }
    if (!Array.isArray(tags)) tags = [];
    return {
      title: String(s.title == null ? '' : s.title),
      date: String(s.date == null ? '' : s.date).slice(0, 10),
      tags: tags.slice(0, 30).map(function (t) { return String(t).slice(0, 40); }),
      excerpt: String(s.excerpt == null ? '' : s.excerpt).slice(0, 2000),
      content: String(s.content == null ? '' : s.content)
    };
  }

  function fingerprint(snap) {
    return hash([snap.title, snap.date, snap.tags.join('\u0001'), snap.excerpt, snap.content].join('\u0000'));
  }

  function sortDesc(list) {
    return list.slice().sort(function (a, b) {
      if (b.savedAt !== a.savedAt) return b.savedAt - a.savedAt;
      return String(b.id) < String(a.id) ? -1 : 1;
    });
  }

  // ---------------------------------------------------------------- 后端
  function openDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        reject(new Error('IndexedDB 不可用'));
        return;
      }
      var req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          var os = db.createObjectStore(STORE, { keyPath: 'id' });
          os.createIndex('byScope', 'scopeKey', { unique: false });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('打开 IndexedDB 失败')); };
      req.onblocked = function () { reject(new Error('IndexedDB 被其它标签页阻塞')); };
    });
  }

  function makeIdbBackend(db) {
    function txDone(tx, resolve, reject) {
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB 事务失败')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB 事务中止')); };
    }
    return {
      name: 'idb',
      listAll: function () {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readonly');
          var req = tx.objectStore(STORE).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { reject(req.error || new Error('读取历史失败')); };
        });
      },
      put: function (rec) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(rec);
          txDone(tx, resolve, reject);
        });
      },
      remove: function (id) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).delete(id);
          txDone(tx, resolve, reject);
        });
      },
      clear: function () {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).clear();
          txDone(tx, resolve, reject);
        });
      }
    };
  }

  function makeMemoryBackend(reason) {
    var mem = [];
    return {
      name: 'memory',
      listAll: function () { return Promise.resolve(mem.slice()); },
      put: function (rec) {
        var i = mem.findIndex(function (r) { return r.id === rec.id; });
        if (i >= 0) mem[i] = rec; else mem.push(rec);
        return Promise.resolve(true);
      },
      remove: function (id) {
        var i = mem.findIndex(function (r) { return r.id === id; });
        if (i >= 0) mem.splice(i, 1);
        return Promise.resolve(true);
      },
      clear: function () {
        mem = mem.filter(function (r) { return r.scopeKey !== scopeKey(); });
        return Promise.resolve(true);
      },
      reason: reason || ''
    };
  }

  function ensureBackend() {
    if (backend) return Promise.resolve(backend);
    return openDb().then(function (db) {
      backend = makeIdbBackend(db);
      return backend;
    }).catch(function (err) {
      degradeReason = (err && err.message) || String(err);
      backend = makeMemoryBackend(degradeReason);
      return backend;
    });
  }

  // ---------------------------------------------------------------- 查询
  function loadScope() {
    return ensureBackend().then(function (be) { return be.listAll(); }).then(function (all) {
      var key = scopeKey();
      // 损坏记录（缺字段/类型不对）单独丢弃，不能连累同 scope 的其它正常版本
      var mine = sortDesc((all || []).filter(function (r) {
        return r && r.scopeKey === key && typeof r.id === 'string' &&
          typeof r.savedAt === 'number' && isFinite(r.savedAt) &&
          typeof r.content === 'string' && typeof r.title === 'string';
      }));
      cache = mine;
      lastAutoAt = 0;
      mine.forEach(function (r) {
        if (r.kind === KIND_AUTO && r.savedAt > lastAutoAt) lastAutoAt = r.savedAt;
      });
      scopeLoaded = true;
      return mine;
    }).catch(function (err) {
      degradeReason = degradeReason || ((err && err.message) || String(err));
      cache = cache || [];
      scopeLoaded = true;
      return cache;
    });
  }

  // ---------------------------------------------------------------- 写入
  function buildRecord(kind, snap, at) {
    var fp = fingerprint(snap);
    return {
      id: scopeKey() + '|' + at + '|' + Math.random().toString(36).slice(2, 7),
      scopeKey: scopeKey(),
      scope: cfg.scope,
      postId: cfg.postId || '',
      kind: kind,
      savedAt: at,
      savedAtISO: new Date(at).toISOString(),
      title: snap.title,
      date: snap.date,
      tags: snap.tags.slice(),
      excerpt: snap.excerpt,
      content: snap.content,
      chars: snap.content.replace(/\s/g, '').length,
      hash: fp,
      tabId: tabId
    };
  }

  // 配额：先删最旧的 auto，再删最旧的受保护记录；手动版本优先保留
  function prune(list, be) {
    if (list.length <= MAX_PER_SCOPE) return Promise.resolve({ trimmed: 0, list: list });
    var keep = list.slice();
    var removed = 0;
    var over = keep.length - MAX_PER_SCOPE;
    // 1) 从最旧的 auto 开始
    for (var i = keep.length - 1; i >= 0 && removed < over; i--) {
      if (keep[i].kind === KIND_AUTO) { keep.splice(i, 1); removed++; }
    }
    // 2) 仍超限：动最旧的受保护记录（restore-backup 先于 manual）
    for (var j = keep.length - 1; j >= 0 && removed < over; j--) {
      if (keep[j].kind !== KIND_MANUAL) { keep.splice(j, 1); removed++; }
    }
    for (var k = keep.length - 1; k >= 0 && removed < over; k--) {
      keep.splice(k, 1); removed++;
    }
    var drop = list.filter(function (r) { return keep.indexOf(r) === -1; });
    return Promise.all(drop.map(function (r) {
      return be.remove(r.id).catch(function () { return false; });
    })).then(function () {
      cache = sortDesc(keep);
      return { trimmed: removed, list: cache };
    });
  }

  function snapshot(kind, state, atMs) {
    var at = nowMs(atMs);
    var snap = pickState(state);
    try {
      if (!snap.content.trim() && !snap.title.trim()) {
        return Promise.resolve({ ok: false, saved: false, error: '空白内容不保存为历史版本' });
      }
      return ensureBackend().then(function (be) {
        return be.listAll().then(function (all) {
          var mine = sortDesc((all || []).filter(function (r) {
            return r && r.scopeKey === scopeKey();
          }));
          var fp = fingerprint(snap);
          var dup = mine.some(function (r) { return r.hash === fp; });   // 同内容不重复
          if (dup) {
            cache = mine;
            return { ok: true, saved: false, skipped: 'duplicate', count: mine.length };
          }
          var rec = buildRecord(kind || KIND_MANUAL, snap, at);
          return be.put(rec).then(function () {
            var next = sortDesc([rec].concat(mine));
            if (kind === KIND_AUTO) lastAutoAt = Math.max(lastAutoAt, at);
            return prune(next, be).then(function (p) {
              return { ok: true, saved: true, record: rec, count: p.list.length,
                       trimmed: p.trimmed, backend: be.name };
            });
          });
        });
      }).catch(function (err) {
        var msg = (err && err.message) || String(err);
        var name = (err && err.name) || '';
        if (/quota/i.test(name) || /QuotaExceeded|quota/i.test(msg)) {
          return { ok: false, saved: false, error: '浏览器存储空间不足，无法保存历史版本' };
        }
        return { ok: false, saved: false, error: '历史版本写入失败：' + msg };
      });
    } catch (e) {
      return Promise.resolve({ ok: false, saved: false, error: '历史版本模块异常：' + ((e && e.message) || e) });
    }
  }

  function maybeAuto(state, atMs) {
    var at = nowMs(atMs);
    if (!scopeLoaded) {
      // 第一次进来先读一遍该 scope 的历史（只重入一次；用 scopeLoaded 而不是 lastAutoAt 判断，
      // 否则"还没有任何自动版本"时会无限递归）
      return loadScope().then(function () {
        if (lastAutoAt && at - lastAutoAt < AUTO_INTERVAL_MS) {
          return { ok: true, saved: false, skipped: 'throttled' };
        }
        return snapshot(KIND_AUTO, state, at);
      });
    }
    if (lastAutoAt && at - lastAutoAt < AUTO_INTERVAL_MS) {
      return Promise.resolve({ ok: true, saved: false, skipped: 'throttled' });
    }
    return snapshot(KIND_AUTO, state, at);
  }

  // ---------------------------------------------------------------- 差异
  function diff(oldRec, state) {
    var cur = pickState(state);
    var oldText = String((oldRec && oldRec.content) || '');
    var newText = cur.content;
    function lines(t) {
      return String(t || '').split('\n').filter(function (l) { return l.trim() !== ''; });
    }
    var a = lines(oldText), b = lines(newText);
    var counts = Object.create(null);
    a.forEach(function (l) { counts[l] = (counts[l] || 0) + 1; });
    var matched = 0;
    b.forEach(function (l) {
      if (counts[l] > 0) { counts[l]--; matched++; }
    });
    var charsOld = oldText.replace(/\s/g, '').length;
    var charsNew = newText.replace(/\s/g, '').length;
    var added = b.length - matched;
    var removed = a.length - matched;
    var bits = ['字数 ' + charsOld + ' → ' + charsNew + '（' + (charsNew - charsOld >= 0 ? '+' : '') + (charsNew - charsOld) + '）'];
    if (added || removed) bits.push('行 ' + (added ? '+' + added : '±0') + ' / ' + (removed ? '−' + removed : '−0'));
    if ((oldRec && oldRec.title) !== cur.title) bits.push('标题已改');
    if (JSON.stringify((oldRec && oldRec.tags) || []) !== JSON.stringify(cur.tags)) bits.push('标签已改');
    if ((oldRec && oldRec.excerpt) !== cur.excerpt) bits.push('摘要已改');
    return { charsOld: charsOld, charsNew: charsNew, addedLines: added, removedLines: removed,
             summary: bits.join('；') };
  }

  // ---------------------------------------------------------------- 公开 API
  return {
    KINDS: { MANUAL: KIND_MANUAL, AUTO: KIND_AUTO, BACKUP: KIND_BACKUP },
    MAX_PER_SCOPE: MAX_PER_SCOPE,
    AUTO_INTERVAL_MS: AUTO_INTERVAL_MS,
    PREVIEW_CHARS: PREVIEW_CHARS,

    configure: function (opts) {
      var o = opts || {};
      var nextScope = o.scope === 'edit' ? 'edit' : 'new';
      var nextId = nextScope === 'edit' ? String(o.postId || '') : '';
      if (nextScope !== cfg.scope || nextId !== cfg.postId) {
        cfg.scope = nextScope;
        cfg.postId = nextId;
        cache = [];
        lastAutoAt = 0;
        scopeLoaded = false;
        readyPromise = null;
      }
      if (typeof o.now === 'function') cfg.now = o.now;
      return scopeKey();
    },
    scopeKey: scopeKey,
    init: function () {
      if (!readyPromise) {
        readyPromise = ensureBackend().then(function (be) {
          return loadScope().then(function (list) {
            return { ok: true, backend: be.name, count: list.length,
                     degraded: be.name !== 'idb', reason: degradeReason || '' };
          });
        }).catch(function (err) {
          return { ok: false, backend: 'none', count: 0, degraded: true,
                   reason: (err && err.message) || String(err) };
        });
      }
      return readyPromise;
    },
    list: function () {
      return loadScope().catch(function () { return cache.slice(); });
    },
    snapshot: snapshot,
    maybeAuto: maybeAuto,
    remove: function (id) {
      if (!id) return Promise.resolve({ ok: false, error: '缺少记录 id' });
      return ensureBackend().then(function (be) {
        return be.remove(id).then(function () {
          cache = cache.filter(function (r) { return r.id !== id; });
          return { ok: true, count: cache.length };
        });
      }).catch(function (err) {
        return { ok: false, error: '删除失败：' + ((err && err.message) || err) };
      });
    },
    clear: function () {
      return ensureBackend().then(function (be) {
        return be.listAll().then(function (all) {
          var mine = (all || []).filter(function (r) { return r && r.scopeKey === scopeKey(); });
          return Promise.all(mine.map(function (r) {
            return be.remove(r.id).catch(function () { return false; });
          })).then(function () {
            cache = [];
            lastAutoAt = 0;
            return { ok: true, count: 0 };
          });
        });
      }).catch(function (err) {
        return { ok: false, error: '清理失败：' + ((err && err.message) || err) };
      });
    },
    stats: function () {
      return { scopeKey: scopeKey(), count: cache.length, lastAutoAt: lastAutoAt,
               backend: backend ? backend.name : 'none', tabId: tabId };
    },
    pickState: pickState,
    fingerprint: function (state) { return fingerprint(pickState(state)); },
    diff: diff,
    // 测试专用：重置后端与缓存（不影响 localStorage 草稿）
    _resetForTests: function (overrideBackend, opts) {
      backend = overrideBackend || null;
      cache = [];
      lastAutoAt = 0;
      scopeLoaded = false;
      readyPromise = null;
      degradeReason = (opts && opts.reason) || '';
      cfg = { scope: 'new', postId: '', now: null };
      tabId = 'testtab';
    },
    _injectBackend: function (be) {
      backend = be;
      readyPromise = null;
      cache = [];
      lastAutoAt = 0;
      scopeLoaded = false;
    }
  };
})();
if (typeof window !== 'undefined') window.DraftHistory = DraftHistory;

function editorToolbarHtml() {
  function btn(action, label, title) {
    return '<button type="button" class="editor-tool-btn" data-md="' + action +
      '" title="' + title + '" aria-label="' + title + '">' + label + '</button>';
  }
  var langs = ['', 'python', 'javascript', 'bash', 'json', 'html', 'css', 'sql', 'yaml', 'text'];
  var langSelect = '<select id="editorCodeLang" class="editor-lang" title="代码块语言" ' +
    'aria-label="代码块语言">' + langs.map(function (l) {
      return '<option value="' + l + '">' + (l || '无语言') + '</option>';
    }).join('') + '</select>';

  return '<div class="editor-toolbar" id="editorToolbar" role="toolbar" aria-label="Markdown 工具栏">' +
    btn('h1', 'H1', '一级标题') + btn('h2', 'H2', '二级标题') + btn('h3', 'H3', '三级标题') +
    '<span class="editor-tool-sep" aria-hidden="true"></span>' +
    btn('bold', '<b>B</b>', '加粗 (Ctrl+B)') +
    btn('italic', '<i>I</i>', '斜体 (Ctrl+I)') +
    btn('code', '&lt;/&gt;', '行内代码') +
    btn('codeblock', '```', '多行代码块') + langSelect +
    '<span class="editor-tool-sep" aria-hidden="true"></span>' +
    btn('ul', '• 列表', '无序列表') +
    btn('ol', '1. 列表', '有序列表') +
    btn('quote', '❝ 引用', '引用') +
    '<span class="editor-tool-sep" aria-hidden="true"></span>' +
    btn('link', '🔗 链接', '插入链接 (Ctrl+K)') +
    btn('image', '🖼 图片', '插入图片') +
    btn('table', '▦ 表格', '插入表格') +
    btn('hr', '—', '分割线') +
    '</div>';
}

function editorImagePanelHtml() {
  return '' +
    '<div class="editor-image-panel" id="editorImagePanel" hidden>' +
    '  <div class="editor-image-head">' +
    '    <strong>插入图片</strong>' +
    '    <button type="button" class="editor-tool-btn" data-img="close" title="关闭" aria-label="关闭">\u2716</button>' +
    '  </div>' +
    '  <div class="editor-image-tabs" role="tablist">' +
    '    <button type="button" class="editor-tab active" data-img-tab="url" role="tab" aria-selected="true">图片链接</button>' +
    '    <button type="button" class="editor-tab" data-img-tab="file" role="tab" aria-selected="false">本地图片</button>' +
    '  </div>' +
    '  <div class="editor-image-alt">' +
    '    <label class="editor-image-label" for="editorImageAlt">图片描述（alt，可选）</label>' +
    '    <input type="text" id="editorImageAlt" class="editor-input" placeholder="图片描述">' +
    '  </div>' +
    '  <div class="editor-image-pane" data-img-pane="url">' +
    '    <label class="editor-image-label" for="editorImageUrl">图片地址</label>' +
    '    <input type="text" id="editorImageUrl" class="editor-input" placeholder="https://… 或 images/example.png">' +
    '    <p class="editor-image-hint">只接受 <code>https://</code> 绝对地址或站内相对路径（如 <code>images/x.png</code>）。' +
    '      预览统一经过 DOMPurify，<code>javascript:</code> 之类的协议会被拒绝。</p>' +
    '    <button type="button" class="editor-btn editor-btn-primary" data-img="insert-url">插入链接图片</button>' +
    '  </div>' +
    '  <div class="editor-image-pane" data-img-pane="file" hidden>' +
    '    <label class="editor-image-label" for="editorImageFile">选择本地图片（PNG / JPEG / WebP / GIF，\u2264 2 MB）</label>' +
    '    <input type="file" id="editorImageFile" class="editor-input editor-file" ' +
    'accept="image/png,image/jpeg,image/webp,image/gif">' +
    '    <div class="editor-image-preview"><img id="editorImagePreview" alt="本地预览" hidden></div>' +
    '    <p class="editor-image-path" id="editorImagePath" hidden></p>' +
    '    <p class="editor-image-warn" id="editorImageWarn" hidden>\u26A0\uFE0F <b>仅本地预览</b>：' +
    '      这张图还没放进仓库，文章里的引用在提交前会显示为坏图。' +
    '      请把原图按上面的路径放进仓库，并与文章一起提交 PR。</p>' +
    '    <button type="button" class="editor-btn editor-btn-primary" data-img="insert-file" disabled>插入图片引用</button>' +
    '  </div>' +
    '  <div class="editor-image-error" id="editorImageError" role="alert"></div>' +
    '</div>';
}

function editorStatsHtml() {
  var isEdit = _editorMode === 'edit' && !!_editCtx;
  return '<div class="editor-stats" id="editorStats" data-stat-mode="' + (isEdit ? 'edit' : 'new') + '">' +
    '<span data-stat="chars">0 字</span>' +
    '<span data-stat="words">0 个英文词</span>' +
    '<span data-stat="minutes">\u2248 1 分钟</span>' +
    '<span data-stat="mode">' + (isEdit ? '\u7F16\u8F91\u6A21\u5F0F' : '\u65B0\u589E\u6A21\u5F0F') + '</span>' +
    '<span data-stat="id"' + (isEdit ? '' : ' hidden') + '>id: ' +
    escapeHtml(isEdit ? _editCtx.id : '') + '</span>' +
    '<span data-stat="draft" data-state="empty">\u672C\u5730\u8349\u7A3F\uFF1A\u672A\u4FDD\u5B58</span>' +
    '</div>';
}

function renderEditor(editId) {
  var isEdit = !!editId;
  _editorMode = isEdit ? 'edit' : 'new';
  if (!isEdit) _editCtx = null;

  // 两种模式各有独立草稿（新增 = blog_draft；编辑 = blog_draft_edit::<id>），互不覆盖
  var state = isEdit ? loadEditDraftState(editId) : loadNewDraftState();
  var dateValue = isEdit ? (state.date || '') : '';

  return '' +
    '<div class="editor-page">' +
    (isEdit
      ? '  <h1 class="page-title">\u{1F4DD} \u7F16\u8F91\u6587\u7AE0</h1>' +
        '  <p class="page-desc">\u6B63\u5728\u7F16\u8F91\u5DF2\u53D1\u5E03\u7684\u6587\u7AE0\uFF08id \u56FA\u5B9A\uFF0C\u94FE\u63A5\u4E0D\u53D8\uFF09\u3002\u6539\u5B8C\u5BFC\u51FA<b>\u66F4\u65B0\u7A3F JSON</b>\uFF0C\u518D\u7528 <code>scripts/import_post.py --mode update</code> \u66F4\u65B0\u672C\u5730\u4ED3\u5E93\uFF1B\u7F16\u8F91\u5668\u4E0D\u4F1A\u76F4\u63A5\u6539\u7AD9\u70B9\u3002</p>'
      : '  <h1 class="page-title">\u270F\uFE0F \u65B0\u5EFA\u6587\u7AE0</h1>' +
        '  <p class="page-desc">\u5728\u6D4F\u89C8\u5668\u91CC\u5199 Markdown \u5E76\u5B9E\u65F6\u9884\u89C8\uFF0C\u7136\u540E<b>\u5BFC\u51FA\u6587\u7AE0 JSON</b>\uFF1B\u53D1\u5E03\u8D70\u672C\u5730\u5BFC\u5165\u811A\u672C + \u624B\u52A8 PR\uFF0C\u7F16\u8F91\u5668\u4E0D\u518D\u76F4\u63A5\u5199\u5165\u4ED3\u5E93\u3002</p>') +
    '  <div class="editor-form">' +
    '    <div class="editor-mode-bar">' +
    '      <label class="editor-mode-label" for="editorPostPicker">\u6253\u5F00\u5DF2\u6709\u6587\u7AE0</label>' +
    '      <select id="editorPostPicker" class="editor-input editor-post-select" onchange="openEditorPost(this.value)">' +
    '        <option value="">\u2014 \u9009\u62E9\u4E00\u7BC7\u5DF2\u53D1\u5E03\u6587\u7AE0 \u2014</option>' +
    editorPostOptions(isEdit ? editId : '') +
    '      </select>' +
    (isEdit
      ? '<span class="editor-badge editor-badge-edit">\u7F16\u8F91\u6A21\u5F0F \u00B7 id: <code>' + escapeHtml(editId) + '</code>\uFF08\u56FA\u5B9A\uFF09</span>' +
        '<button class="editor-btn editor-btn-ghost" onclick="exitEditorEdit()">\u2716 \u9000\u51FA\u7F16\u8F91</button>'
      : '<span class="editor-badge">\u65B0\u589E\u6A21\u5F0F</span>') +
    '    </div>' +
    '    <input type="text" id="editorTitle" class="editor-input editor-input-title" placeholder="\u6587\u7AE0\u6807\u9898" aria-label="\u6587\u7AE0\u6807\u9898" value="' + escapeHtml(state.title || '') + '">' +
    '    <input type="text" id="editorTags" class="editor-input editor-input-tags" placeholder="\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09\uFF0C\u5982\uFF1A\u673A\u68B0\u81C2, VLA, \u6280\u672F\u7B14\u8BB0" aria-label="\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09" value="' + escapeHtml(state.tags || '') + '">' +
    '    <textarea id="editorExcerpt" class="editor-input editor-textarea-excerpt" placeholder="\u6458\u8981\uFF08\u53EF\u9009\uFF0C\u7559\u7A7A\u81EA\u52A8\u751F\u6210\uFF09" aria-label="\u6458\u8981\uFF08\u53EF\u9009\uFF0C\u7559\u7A7A\u81EA\u52A8\u751F\u6210\uFF09" rows="2">' + escapeHtml(state.excerpt || '') + '</textarea>' +
    (isEdit
      ? '    <div class="editor-date-row">' +
        '      <span>\u53D1\u5E03\u65E5\u671F</span>' +
        '      <input type="text" id="editorDate" class="editor-input editor-input-date" value="' + escapeHtml(dateValue) + '" placeholder="YYYY-MM-DD">' +
        '      <span class="editor-date-hint">\u9ED8\u8BA4\u4FDD\u7559\u539F\u6587\u7AE0\u65E5\u671F\uFF0C\u4E0D\u6539\u5C31\u4E0D\u4F1A\u53D8</span>' +
        '    </div>'
      : '') +
    editorToolbarHtml() +
    '    <div class="editor-view-toggle" id="editorViewToggle" role="tablist" aria-label="编辑 / 预览切换">' +
    '      <button type="button" class="editor-view-btn active" data-view="edit" role="tab" aria-selected="true">\u270F\uFE0F \u7F16\u8F91</button>' +
    '      <button type="button" class="editor-view-btn" data-view="preview" role="tab" aria-selected="false">\u{1F441} \u9884\u89C8</button>' +
    '    </div>' +
    '    <div class="editor-split" id="editorSplit" data-view="edit">' +
    '      <div class="editor-pane editor-pane-edit">' +
    '        <div class="editor-pane-label">Markdown \u7F16\u8F91</div>' +
    '        <textarea id="editorContent" class="editor-textarea-content" placeholder="\u5728\u8FD9\u91CC\u8F93\u5165 Markdown \u5185\u5BB9...\n\n# \u6807\u9898\n\n\u6B63\u6587...\n\n```python\nprint(\"hello\")\n```" aria-label="Markdown \u6B63\u6587\u5185\u5BB9">' + escapeHtml(state.content || '') + '</textarea>' +
    '      </div>' +
    '      <div class="editor-pane editor-pane-preview">' +
    '        <div class="editor-pane-label">\u5B9E\u65F6\u9884\u89C8</div>' +
    '        <div id="editorPreview" class="editor-preview markdown-body"></div>' +
    '      </div>' +
    '    </div>' +
    editorImagePanelHtml() +
    editorStatsHtml() +
    '    <div class="editor-actions">' +
    '      <button class="editor-btn editor-btn-secondary" onclick="saveDraft()">\u{1F4BE} \u4FDD\u5B58\u8349\u7A3F</button>' +
    '      <button class="editor-btn editor-btn-secondary" onclick="saveHistoryVersion()">\u{1F5C2}\uFE0F \u4FDD\u5B58\u5386\u53F2\u7248\u672C</button>' +
    '      <button class="editor-btn editor-btn-ghost" onclick="toggleHistoryPanel()">\u{1F558} \u5386\u53F2\u7248\u672C ' +
    '<span id="editorHistoryCount" class="editor-history-count">0</span></button>' +
    '      <button class="editor-btn editor-btn-primary" onclick="exportPost()">' +
    (isEdit ? '\u{1F4E4} \u5BFC\u51FA\u66F4\u65B0\u7A3F' : '\u{1F4E4} \u5BFC\u51FA\u6587\u7AE0') + '</button>' +
    '      <button class="editor-btn editor-btn-ghost" onclick="toggleEditorSettings()">\u2699\uFE0F \u8BBE\u7F6E</button>' +
    '    </div>' +
    '    <div id="editorStatus" class="editor-status"></div>' +
    '    <div class="editor-history-panel" id="editorHistoryPanel" hidden>' +
    '      <div class="editor-history-head">' +
    '        <strong>\u{1F558} \u5386\u53F2\u7248\u672C</strong>' +
    '        <button type="button" class="editor-tool-btn" data-hist="close" title="\u5173\u95ED" aria-label="\u5173\u95ED">\u2716</button>' +
    '      </div>' +
    '      <div class="editor-history-actions">' +
    '        <button type="button" class="editor-btn editor-btn-secondary" data-hist="snapshot">\u{1F5C2}\uFE0F \u4FDD\u5B58\u5F53\u524D\u4E3A\u5386\u53F2\u7248\u672C</button>' +
    '        <button type="button" class="editor-btn editor-btn-ghost" data-hist="refresh">\u21BB \u5237\u65B0</button>' +
    '        <button type="button" class="editor-btn editor-btn-ghost" data-hist="clear">\u{1F9F9} \u6E05\u7406\u8BE5\u6587\u7AE0\u5386\u53F2</button>' +
    '      </div>' +
    '      <p class="editor-history-note">\u5386\u53F2\u53EA\u4FDD\u5B58\u5728\u672C\u673A\u6D4F\u89C8\u5668' +
    '\uFF08IndexedDB\uFF09\uFF0C<b>\u4E0D\u662F\u4E91\u7AEF\u5907\u4EFD</b>\uFF1A\u6E05\u9664\u7AD9\u70B9\u6570\u636E\u4F1A\u4E00\u5E76\u4E22\u5931\u3002' +
    '\u6062\u590D\u5386\u53F2\u7248\u672C\u4E0D\u7B49\u4E8E\u53D1\u5E03\uFF0C\u4E5F\u4E0D\u4F1A\u4FEE\u6539\u4ED3\u5E93\u3002</p>' +
    '      <p class="editor-history-notice" id="editorHistoryNotice" hidden></p>' +
    '      <ul class="editor-history-list" id="editorHistoryList"></ul>' +
    '      <div class="editor-history-preview" id="editorHistoryPreview" hidden>' +
    '        <div class="editor-history-preview-head">' +
    '          <span class="editor-history-preview-title" id="editorHistoryPreviewTitle"></span>' +
    '          <button type="button" class="editor-tool-btn" data-hist="close-preview" title="\u5173\u95ED\u9884\u89C8" aria-label="\u5173\u95ED\u9884\u89C8">\u2716</button>' +
    '        </div>' +
    '        <div class="editor-history-diff" id="editorHistoryDiff"></div>' +
    '        <div class="editor-history-body markdown-body" id="editorHistoryBody"></div>' +
    '        <button type="button" class="editor-btn editor-btn-primary" data-hist="restore">\u267B\uFE0F \u6062\u590D\u8BE5\u7248\u672C</button>' +
    '        <div class="editor-history-confirm" id="editorHistoryConfirm" hidden>' +
    '          <p>\u786E\u8BA4\u7528\u8BE5\u7248\u672C\u8986\u76D6\u5F53\u524D\u7F16\u8F91\u5185\u5BB9\uFF1F' +
    '\u6062\u590D\u524D\u4F1A\u5148\u7ED9\u5F53\u524D\u5185\u5BB9\u5B58\u4E00\u4EFD\u5B89\u5168\u5FEB\u7167\uFF1B\u5FEB\u7167\u5931\u8D25\u5219\u4E0D\u4F1A\u6062\u590D\u3002</p>' +
    '          <button type="button" class="editor-btn editor-btn-primary" data-hist="confirm-restore">\u786E\u8BA4\u6062\u590D</button>' +
    '          <button type="button" class="editor-btn editor-btn-ghost" data-hist="cancel-restore">\u53D6\u6D88</button>' +
    '        </div>' +
    '      </div>' +
    '    </div>' +
    '    <div id="editorSettings" class="editor-settings" style="display:none;">' +
    '      <h3>\u65E7\u7248\u53D1\u5E03\u8BBE\u7F6E\uFF08\u5DF2\u505C\u7528\uFF09</h3>' +
    '      <div class="editor-settings-hint">' +
    '        <p>\u7F16\u8F91\u5668\u73B0\u5728\u53EA\u8D1F\u8D23\u300C\u5BFC\u51FA\u300D\uFF1A\u4E0D\u518D\u5411 GitHub \u63D0\u4EA4\uFF0C\u4E5F\u4E0D\u518D\u9700\u8981 GitHub Token\u3002</p>' +
    '        <p>\u65B0\u589E\uFF1A\u5BFC\u51FA JSON \u2192 <code>python scripts/import_post.py --file &lt;id&gt;.json --dry-run</code> \u2192 <code>--apply</code>\u3002</p>' +
    '        <p>\u66F4\u65B0\uFF1A\u5BFC\u51FA\u66F4\u65B0\u7A3F \u2192 <code>python scripts/import_post.py --file &lt;id&gt;.update.json --mode update --dry-run</code> \u2192 <code>--apply</code>\u3002</p>' +
    '        <p>\u82E5\u4F60\u4EE5\u524D\u5728\u672C\u673A\u4FDD\u5B58\u8FC7 GitHub Token\uFF0C\u53EF\u4EE5\u5728\u8FD9\u91CC\u4E00\u6B21\u6027\u6E05\u9664\uFF08\u4E0D\u4F1A\u518D\u88AB\u4EFB\u4F55\u4EE3\u7801\u4F7F\u7528\uFF09\u3002</p>' +
    '        <p id="legacyPublishState">' + legacyPublishStateText() + '</p>' +
    '      </div>' +
    '      <button class="editor-btn editor-btn-ghost" onclick="clearLegacyPublishData()">\u{1F9F9} \u6E05\u9664\u65E7\u7248 GitHub Token</button>' +
    '    </div>' +
    '  </div>' +
    '</div>';
}

// 加载/只读/不存在的兜底页：只提示，不碰任何草稿
function renderEditorBlocked(editId, prepared) {
  _editorMode = 'blocked';     // 没有可用表单：draftStorageKey() 返回 null，任何情况下都不写草稿
  _editCtx = null;
  var title, detail;
  if (prepared.kind === 'missing') {
    title = '\u6587\u7AE0\u4E0D\u5B58\u5728';
    detail = '\u4ED3\u5E93\u91CC\u6CA1\u6709 id \u4E3A <code>' + escapeHtml(editId) +
      '</code> \u7684\u6587\u7AE0\uFF08\u53EF\u80FD\u5DF2\u88AB\u91CD\u547D\u540D\u6216\u5220\u9664\uFF09\u3002';
  } else if (prepared.kind === 'legacy') {
    title = '\u8BE5\u6587\u7AE0\u4E3A\u53EA\u8BFB\u6765\u6E90';
    detail = '\u8FD9\u7BC7\u6587\u7AE0\u6765\u81EA\u517C\u5BB9\u671F\u7684 <code>js/user-posts.js</code>' +
      '\uFF08\u6B63\u6587\u5185\u8054\u5728 JSON \u6570\u7EC4\u91CC\uFF09\u3002\u5BFC\u5165\u5668\u4E0D\u4F1A\u5199\u8FD9\u4E2A\u6587\u4EF6\uFF0C' +
      '\u56E0\u6B64\u7F16\u8F91\u5668\u4E0D\u63D0\u4F9B\u5728\u7EBF\u7F16\u8F91\uFF0C\u4E5F\u4E0D\u4F1A\u8986\u76D6\u5B83\u3002' +
      '\u5982\u9700\u4FEE\u6539\uFF0C\u8BF7\u5148\u628A\u5B83\u8FC1\u79FB\u5230 <code>data/posts/' + escapeHtml(editId) + '.md</code>' +
      '\uFF08\u53C2\u89C1 BATCH8B1_REPORT.md\u300C\u5DF2\u77E5\u9650\u5236\u300D\uFF09\u3002';
  } else {
    title = '\u6B63\u6587\u52A0\u8F7D\u5931\u8D25';
    detail = '\u65E0\u6CD5\u8BFB\u53D6 <code>data/posts/' + escapeHtml(editId) + '.md</code>\uFF1A' +
      escapeHtml(prepared.message || '\u672A\u77E5\u9519\u8BEF') +
      '\u3002\u5F53\u524D\u8349\u7A3F\u88AB\u4FDD\u7559\uFF0C\u672A\u88AB\u6E05\u9664\u3002';
  }
  return '' +
    '<div class="editor-page">' +
    '  <h1 class="page-title">\u26A0\uFE0F ' + title + '</h1>' +
    '  <p class="page-desc">' + detail + '</p>' +
    '  <p>' +
    '    <a class="editor-btn editor-btn-ghost" href="#/editor">\u2190 \u56DE\u5230\u7F16\u8F91\u5668</a>' +
    (prepared.kind === 'missing' ? '' : ' <a class="editor-btn editor-btn-ghost" href="#/post/' + escapeHtml(editId) + '">\u67E5\u770B\u6587\u7AE0</a>') +
    '  </p>' +
    '</div>';
}

// 进入编辑模式前的准备：定位文章 + 取回正文，失败时**不动**任何草稿
async function prepareEditorEdit(id) {
  var post = getAllPostById(id);
  if (!post) return { ok: false, kind: 'missing' };
  if (isLegacyPost(post)) return { ok: false, kind: 'legacy' };
  if (_editCtx && _editCtx.id === id) return { ok: true, cached: true };

  var body;
  try {
    body = await loadPostBody(id);
  } catch (err) {
    return { ok: false, kind: 'load-failed', message: (err && err.message) || String(err) };
  }
  if (typeof body !== 'string') return { ok: false, kind: 'load-failed', message: 'body is not text' };

  _editCtx = {
    id: id,
    title: post.title || '',
    date: post.date || '',
    tags: (post.tags || []).slice(),
    excerpt: post.excerpt || '',
    content: body                       // 原文快照：导出更新稿时原样带上，供导入器做版本校验
  };
  return { ok: true };
}

window.openEditorPost = function (id) {
  if (!id) return;
  flushDraft(true);                       // 先把当前模式的草稿落盘，再切换（两个草稿互不覆盖）
  location.hash = '#/editor/' + encodeURIComponent(id);
};

window.exitEditorEdit = function () {
  flushDraft(true);
  location.hash = '#/editor';
};

// 供测试与调试使用：当前是哪个模式、编辑的是哪一篇
window.editorContext = function () {
  return { mode: _editorMode, id: _editCtx ? _editCtx.id : null };
};

// 供测试与调试使用：历史版本面板的当前状态（只读快照）
window.editorHistory = function () {
  return {
    scope: historyScope(),
    records: _historyUi.records.slice(),
    selected: _historyUi.selectedId,
    backend: DraftHistory.stats().backend
  };
};

// --- 文章 id 生成 ---
// 只用 ASCII 字符，保证与 scripts/split_posts.py 的 SAFE_ID（^[a-z0-9][a-z0-9-]*$）一致。
// 刻意做成**确定性**的（标题 → id，冲突时加 -2/-3）：
//   * 同一篇文章改完正文再导出，文件名与 id 不变，不会在 data/posts 里留下两份；
//   * 中文标题无法生成 slug 时退化成 post / post-2 / post-3…（导入器会原样当作文件名）。
function generatePostId(title) {
  var slug = String(title || '').toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 40);
  var base = slug.length > 3 ? slug : 'post';
  var taken = {};
  getAllPosts().forEach(function (p) { taken[p.id] = true; });
  var id = base;
  var n = 1;
  while (taken[id]) {
    n += 1;
    id = base + '-' + n;
  }
  return id;
}

// --- Draft management ---
// 编辑器随时可能被路由重绘销毁，所以草稿维护两份状态：
//   _draftState：最新内容的内存快照（DOM 已卸载时仍可落盘）
//   localStorage：真正持久化的草稿
var _draftTimer = null;
var _draftState = null;
var _currentRoute = null;

function readEditorForm() {
  var t = document.getElementById('editorTitle');
  var g = document.getElementById('editorTags');
  var e = document.getElementById('editorExcerpt');
  var c = document.getElementById('editorContent');
  var d = document.getElementById('editorDate');     // 只有编辑模式才有日期输入
  if (!t || !g || !e || !c) return null;   // 编辑器已卸载，不能再读 DOM
  return { title: t.value, tags: g.value, excerpt: e.value, content: c.value,
           date: d ? d.value : '' };
}

function hasDraftContent(state) {
  if (!state) return false;
  return !!(state.title || state.tags || state.excerpt || state.content);
}

function readDraftJson(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}

// 新增模式草稿：沿用 8A 的 blog_draft（老草稿没有 mode 字段，视为新增模式）
function loadNewDraftState() {
  var d = readDraftJson('blog_draft');
  var usable = d && (!d.mode || d.mode === 'new') &&
    (d.title || d.tags || d.excerpt || d.content);
  _draftState = usable
    ? { title: d.title || '', tags: d.tags || '', excerpt: d.excerpt || '',
        content: d.content || '', date: '' }
    : null;
  return _draftState || { title: '', tags: '', excerpt: '', content: '', date: '' };
}

// 编辑模式草稿：每篇文章一个键，和新增模式完全分开（互不覆盖）
function loadEditDraftState(id) {
  var base = {
    title: (_editCtx && _editCtx.title) || '',
    date: (_editCtx && _editCtx.date) || '',
    tags: ((_editCtx && _editCtx.tags) || []).join(', '),
    excerpt: (_editCtx && _editCtx.excerpt) || '',
    content: (_editCtx && _editCtx.content) || ''
  };
  var d = readDraftJson(EDIT_DRAFT_PREFIX + id);
  var usable = d && d.id === id && d.mode === 'edit' &&
    (d.title || d.tags || d.excerpt || d.content || d.date);
  _draftState = usable
    ? {
        title: d.title == null ? base.title : d.title,
        date: d.date || base.date,
        tags: d.tags == null ? base.tags : d.tags,
        excerpt: d.excerpt == null ? base.excerpt : d.excerpt,
        content: d.content == null ? base.content : d.content
      }
    : base;
  return _draftState;
}

function draftStorageKey() {
  if (_editorMode === 'edit' && _editCtx) return EDIT_DRAFT_PREFIX + _editCtx.id;
  if (_editorMode === 'new') return 'blog_draft';
  return null;              // blocked：没有表单，不写任何草稿键
}

function writeDraft(state, silent) {
  if (!hasDraftContent(state) && _editorMode !== 'edit') return false;
  if (!state) return false;
  var key = draftStorageKey();
  if (!key) return false;
  var payload = {
    mode: _editorMode,
    id: (_editorMode === 'edit' && _editCtx) ? _editCtx.id : '',
    title: state.title || '',
    date: state.date || '',
    tags: state.tags || '',
    excerpt: state.excerpt || '',
    content: state.content || '',
    savedAt: new Date().toISOString()
  };
  try {
    localStorage.setItem(key, JSON.stringify(payload));
  } catch (err) {
    return false;
  }
  _draftState = payload;
  setDraftStat('saved');          // 状态栏只承诺"本地草稿已保存"，不代表已导出/已发布
  if (!silent) showEditorStatus('\u{1F4BE} \u8349\u7A3F\u5DF2\u4FDD\u5B58', 'success');

  // 历史快照：复用同一个保存触发点，内部做「内容去重 + 5 分钟节流」；
  // 任何失败都只影响历史，绝不影响刚写好的草稿（Promise 全部 resolve）。
  try {
    DraftHistory.maybeAuto(payload).then(function (r) {
      if (r && r.saved) updateHistoryBadge(r.count);
    });
  } catch (e) { /* 历史模块异常必须静默吞掉 */ }
  return true;
}

// 立即落盘：DOM 在就抓 DOM，已卸载则回退到内存快照
function flushDraft(silent) {
  if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = null; }
  var state = readEditorForm() || _draftState;
  if (!state) return false;
  return writeDraft(state, silent);
}

// 输入时调用：先更新内存快照，再重置防抖定时器
function scheduleDraftSave() {
  var state = readEditorForm();
  if (state) _draftState = state;
  if (_draftTimer) clearTimeout(_draftTimer);
  _draftTimer = setTimeout(function() {
    _draftTimer = null;
    // 定时器触发时编辑器可能已被销毁：优先内存快照，绝不读已卸载的 DOM
    var snap = readEditorForm() || _draftState;
    if (snap) writeDraft(snap, true);
  }, 2000);
}

window.saveDraft = function() {
  if (!flushDraft(false)) showEditorStatus('\u26A0\uFE0F \u6CA1\u6709\u53EF\u4FDD\u5B58\u7684\u5185\u5BB9', 'error');
};

function showEditorStatus(msg, type) {
  var el = document.getElementById('editorStatus');
  if (el) {
    el.className = 'editor-status editor-status-' + type;
    el.innerHTML = msg;
  }
}

window.toggleEditorSettings = function() {
  var el = document.getElementById('editorSettings');
  if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none';
};

// --- 旧版 GitHub 发布数据清理（Batch 8A 迁移能力）---
// 8A 之前编辑器会把 GitHub PAT 写进 sessionStorage/localStorage，并记住 owner/repo。
// 现在整条链路已下线：代码不再读取这些键（只允许清除），旧用户仍可一键删干净。
var LEGACY_PUBLISH_KEYS = ['gh_token', 'gh_owner', 'gh_repo'];

function readStorage(store, key) {
  try { return store.getItem(key); } catch (e) { return null; }
}

function hasLegacyPublishData() {
  return LEGACY_PUBLISH_KEYS.some(function (key) {
    return readStorage(sessionStorage, key) !== null || readStorage(localStorage, key) !== null;
  });
}

function legacyPublishStateText() {
  if (!hasLegacyPublishData()) return '本机没有发现旧版发布数据。';
  var hasToken = readStorage(sessionStorage, 'gh_token') !== null ||
    readStorage(localStorage, 'gh_token') !== null;
  return hasToken
    ? '本机仍残留旧版 GitHub Token（本次不会被读取），建议立即清除。'
    : '本机仍残留旧版仓库设置（owner/repo），可以清除。';
}

function updateLegacyPublishState() {
  var el = document.getElementById('legacyPublishState');
  if (el) el.textContent = legacyPublishStateText();
}

// 只删键、不回显：任何情况下都不把 Token 写进 DOM
window.clearLegacyPublishData = function() {
  LEGACY_PUBLISH_KEYS.forEach(function (key) {
    try { sessionStorage.removeItem(key); } catch (e) {}
    try { localStorage.removeItem(key); } catch (e) {}
  });
  updateLegacyPublishState();
  showEditorStatus('🔒 已清除本机保存的旧版 GitHub 发布数据（含 Token）', 'success');
};

// 兼容旧页面/旧测试里的入口名，行为完全一致（仅清理，不再保存）
window.clearEditorToken = window.clearLegacyPublishData;

function updateEditorPreview() {
  var content = document.getElementById('editorContent');
  var preview = document.getElementById('editorPreview');
  if (!content || !preview) return;
  var text = content.value || '';
  if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') {
    loadMarkdownLibs().then(function (ok) {
      if (ok && preview.isConnected) updateEditorPreview();
    });
  }
  // Batch 9B-2：预览与正式文章共用同一 marked WikiLink 扩展（同一语法契约）。
  // 契约脚本未就绪时先按原文渲染，就绪后补一次重绘；预览绝不写入正式索引。
  if (!_contentLinksRegistered && !_clPreviewPending) {
    _clPreviewPending = true;
    ensureContentLinks().then(function (ok) {
      _clPreviewPending = false;
      if (ok && preview.isConnected) updateEditorPreview();
    });
  }
  try {
    preview.innerHTML = renderMarkdown(text);
    enhanceCodeBlocks(preview);
    enhanceTables(preview);
    highlightIn(preview);
  } catch (e) {
    preview.innerHTML = '<p style="color:#e53e3e">\u9884\u89C8\u9519\u8BEF</p>';
  }
}
let _clPreviewPending = false;

// --- 状态栏（Batch 8B-2）---
// 统计随输入同步更新：这里只做一次字符串扫描，比同一事件里已有的 marked 渲染便宜得多，
// 因此**不新增定时器**（现有草稿防抖定时器是唯一的计时器，测试也依赖这个契约）。
function updateEditorStats() {
  var box = document.getElementById('editorStats');
  var ta = document.getElementById('editorContent');
  if (!box || !ta) return;
  var s = MDEditor.stats(ta.value);
  var get = function (key) { return box.querySelector('[data-stat="' + key + '"]'); };
  if (get('chars')) get('chars').textContent = s.chars + ' \u5B57';
  if (get('words')) get('words').textContent = s.words + ' \u4E2A\u82F1\u6587\u8BCD';
  if (get('minutes')) get('minutes').textContent = '\u2248 ' + s.minutes + ' \u5206\u949F';
  if (get('mode')) get('mode').textContent = (_editorMode === 'edit') ? '\u7F16\u8F91\u6A21\u5F0F' : '\u65B0\u589E\u6A21\u5F0F';
  var idEl = get('id');
  if (idEl) {
    if (_editorMode === 'edit' && _editCtx) {
      idEl.textContent = 'id: ' + _editCtx.id;
      idEl.removeAttribute('hidden');
    } else {
      idEl.textContent = '';
      idEl.setAttribute('hidden', '');
    }
  }
  box.setAttribute('data-stat-mode', _editorMode === 'edit' ? 'edit' : 'new');
}

// 草稿状态：只反映**本地草稿**（沿用 8A/8B1 的同一套保存流程，不引入第二套状态机）
function setDraftStat(state) {
  var el = document.querySelector('#editorStats [data-stat="draft"]');
  if (!el) return;
  el.setAttribute('data-state', state);
  if (state === 'dirty') {
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u5F85\u4FDD\u5B58\u2026';
  } else if (state === 'saved') {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u5DF2\u4FDD\u5B58 ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '\uFF08\u4EC5\u672C\u5730\uFF09';
  } else if (state === 'restored') {
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u5DF2\u6062\u590D\uFF08\u5C1A\u672A\u5BFC\u51FA\uFF09';
  } else {
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u672A\u4FDD\u5B58';
  }
}

// --- 工具栏 ---
function setupEditorToolbar() {
  var bar = document.getElementById('editorToolbar');
  var ta = document.getElementById('editorContent');
  if (!bar || !ta || bar.dataset.bound === '1') return;
  bar.dataset.bound = '1';

  // 按下就阻止默认行为：按钮不抢焦点，textarea 的选区与光标保持不变
  bar.addEventListener('mousedown', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-md]') : null;
    if (btn) e.preventDefault();
  });
  bar.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-md]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-md');
    if (action === 'image') { toggleEditorImagePanel(true); return; }
    runMarkdownAction(action, ta);
  });
}

// --- 快捷键 ---
// 只绑在正文 textarea 上：标题/标签/摘要等其它输入框完全不受影响。
function handleEditorKeydown(e) {
  // 中文输入法组合期间一律不处理（否则会打断候选词上屏）
  if (e.isComposing || e.keyCode === 229) return;

  var ta = e.currentTarget || document.getElementById('editorContent');
  var mod = e.ctrlKey || e.metaKey;

  if (mod && !e.altKey) {
    var k = String(e.key || '').toLowerCase();
    if (k === 'b') { e.preventDefault(); runMarkdownAction('bold', ta); return; }
    if (k === 'i') { e.preventDefault(); runMarkdownAction('italic', ta); return; }
    if (k === 'k') { e.preventDefault(); runMarkdownAction('link', ta); return; }
    // Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z、Ctrl+Y：明确放行，交给浏览器原生 Undo/Redo。
    // 自研历史栈会和输入法、拖拽、拼写检查抢状态，这里坚持不接管。
    if (k === 'z' || k === 'y') return;
  }

  if (e.key === 'Tab' && !mod && !e.altKey) {
    e.preventDefault();
    runMarkdownAction(e.shiftKey ? 'outdent' : 'indent', ta);
  }
}

function setupEditorShortcuts() {
  var ta = document.getElementById('editorContent');
  if (!ta || ta.dataset.keysBound === '1') return;
  ta.dataset.keysBound = '1';
  ta.addEventListener('keydown', handleEditorKeydown);
}

// --- 编辑 / 预览视图切换（仅移动端可见）---
// 只切 data-view 属性，DOM 完全不动 → 切换后内容与选区都还在
function setupEditorViewToggle() {
  var box = document.getElementById('editorViewToggle');
  var split = document.getElementById('editorSplit');
  if (!box || !split || box.dataset.bound === '1') return;
  box.dataset.bound = '1';
  box.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-view]') : null;
    if (!btn) return;
    var view = btn.getAttribute('data-view');
    split.setAttribute('data-view', view);
    Array.prototype.forEach.call(box.querySelectorAll('[data-view]'), function (b) {
      var on = (b === btn);
      if (on) b.classList.add('active'); else b.classList.remove('active');
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (view === 'preview') updateEditorPreview();
  });
}

// --- 图片面板 ---
var _imagePanel = { objectUrl: null, path: null };

function showImageError(msg) {
  var el = document.getElementById('editorImageError');
  if (!el) return;
  el.textContent = msg || '';
  if (msg) el.setAttribute('data-error', '1'); else el.removeAttribute('data-error');
}

function switchImageTab(name) {
  var panel = document.getElementById('editorImagePanel');
  if (!panel) return;
  Array.prototype.forEach.call(panel.querySelectorAll('[data-img-tab]'), function (b) {
    var on = (b.getAttribute('data-img-tab') === name);
    if (on) b.classList.add('active'); else b.classList.remove('active');
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  Array.prototype.forEach.call(panel.querySelectorAll('[data-img-pane]'), function (p) {
    if (p.getAttribute('data-img-pane') === name) p.removeAttribute('hidden');
    else p.setAttribute('hidden', '');
  });
}

function resetEditorImagePanel() {
  if (_imagePanel.objectUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    try { URL.revokeObjectURL(_imagePanel.objectUrl); } catch (e) {}
  }
  _imagePanel.objectUrl = null;
  _imagePanel.path = null;
  var urlEl = document.getElementById('editorImageUrl');
  if (urlEl) urlEl.value = '';
  var img = document.getElementById('editorImagePreview');
  if (img) { img.removeAttribute('src'); img.setAttribute('hidden', ''); }
  var pathEl = document.getElementById('editorImagePath');
  if (pathEl) { pathEl.textContent = ''; pathEl.setAttribute('hidden', ''); }
  var warnEl = document.getElementById('editorImageWarn');
  if (warnEl) warnEl.setAttribute('hidden', '');
  var btn = document.querySelector('[data-img="insert-file"]');
  if (btn) btn.disabled = true;
  showImageError('');
}

function toggleEditorImagePanel(show) {
  var panel = document.getElementById('editorImagePanel');
  if (!panel) return;
  var next = (show == null) ? panel.hasAttribute('hidden') : !!show;
  if (next) {
    panel.removeAttribute('hidden');
    switchImageTab('url');
    var urlEl = document.getElementById('editorImageUrl');
    if (urlEl) urlEl.focus();
  } else {
    panel.setAttribute('hidden', '');
    resetEditorImagePanel();
    var ta = document.getElementById('editorContent');
    if (ta) ta.focus();
  }
}
window.toggleEditorImagePanel = toggleEditorImagePanel;

// 插入图片引用：只写 Markdown 文本，绝不写 base64、绝不发请求
function insertImageReference(url, alt) {
  var ta = document.getElementById('editorContent');
  if (!ta) return false;
  var snippet = MDEditor.image(alt, url).snippet;
  var at = ta.selectionStart;
  applyMarkdownEdit(ta, {
    start: at, end: ta.selectionEnd, replacement: snippet,
    selStart: at + snippet.length, selEnd: at + snippet.length
  });
  return true;
}

function insertImageFromUrl() {
  var urlEl = document.getElementById('editorImageUrl');
  var altEl = document.getElementById('editorImageAlt');
  var check = MDEditor.validateImageUrl(urlEl ? urlEl.value : '');
  if (!check.ok) { showImageError(check.error); return false; }
  showImageError('');
  insertImageReference(check.url, altEl ? altEl.value : '');
  showEditorStatus('\u{1F5BC} \u5DF2\u63D2\u5165\u56FE\u7247\u5F15\u7528\uFF08' +
    (check.kind === 'remote' ? '\u5916\u90E8\u94FE\u63A5' : '\u7AD9\u5185\u76F8\u5BF9\u8DEF\u5F84') + '\uFF09', 'success');
  toggleEditorImagePanel(false);
  return true;
}

function insertImageFromFile() {
  var path = _imagePanel.path;
  if (!path) { showImageError('\u8BF7\u5148\u9009\u62E9\u4E00\u5F20\u672C\u5730\u56FE\u7247'); return false; }
  var altEl = document.getElementById('editorImageAlt');
  insertImageReference(path, altEl ? altEl.value : '');
  // 如实告知：这张图还没进仓库
  showEditorStatus('\u{1F5BC} \u5DF2\u63D2\u5165 <code>' + escapeHtml(path) + '</code>' +
    '\uFF08<b>\u4EC5\u672C\u5730\u9884\u89C8\uFF0C\u56FE\u7247\u5C1A\u672A\u52A0\u5165\u4ED3\u5E93</b>\uFF09' +
    '\u3002\u8BF7\u628A\u539F\u56FE\u653E\u5230 <code>' + escapeHtml(path) +
    '</code> \u5E76\u4E0E\u6587\u7AE0\u4E00\u8D77\u63D0\u4EA4\u3002', 'loading');
  toggleEditorImagePanel(false);
  return true;
}

function onImageFileChosen(e) {
  var file = e.target.files && e.target.files[0];
  var img = document.getElementById('editorImagePreview');
  var pathEl = document.getElementById('editorImagePath');
  var warnEl = document.getElementById('editorImageWarn');
  var btn = document.querySelector('[data-img="insert-file"]');

  if (_imagePanel.objectUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    try { URL.revokeObjectURL(_imagePanel.objectUrl); } catch (err) {}
  }
  _imagePanel.objectUrl = null;
  _imagePanel.path = null;
  if (img) { img.removeAttribute('src'); img.setAttribute('hidden', ''); }
  if (pathEl) { pathEl.textContent = ''; pathEl.setAttribute('hidden', ''); }
  if (warnEl) warnEl.setAttribute('hidden', '');
  if (btn) btn.disabled = true;

  if (!file) return;
  var check = MDEditor.checkImageFile(file);
  if (!check.ok) { showImageError(check.error); return; }
  var sug = MDEditor.suggestImagePath(file);
  if (!sug.ok) { showImageError(sug.error); return; }

  showImageError('');
  _imagePanel.path = sug.path;
  if (img && typeof URL !== 'undefined' && URL.createObjectURL) {
    try {
      _imagePanel.objectUrl = URL.createObjectURL(file);
      img.src = _imagePanel.objectUrl;
      img.removeAttribute('hidden');
    } catch (err) { /* 预览失败不影响插入引用 */ }
  }
  if (pathEl) {
    pathEl.textContent = '\u5EFA\u8BAE\u8DEF\u5F84\uFF1A' + sug.path +
      '\uFF08\u4ED3\u5E93\u6839\u76EE\u5F55\uFF1B\u4E0D\u5B58\u5728\u65F6\u9700\u8981\u65B0\u5EFA images/ \u76EE\u5F55\uFF09';
    pathEl.removeAttribute('hidden');
  }
  if (warnEl) warnEl.removeAttribute('hidden');
  if (btn) btn.disabled = false;
}

function setupEditorImagePanel() {
  var panel = document.getElementById('editorImagePanel');
  if (!panel || panel.dataset.bound === '1') return;
  panel.dataset.bound = '1';
  panel.addEventListener('click', function (e) {
    var tab = e.target && e.target.closest ? e.target.closest('[data-img-tab]') : null;
    if (tab) { switchImageTab(tab.getAttribute('data-img-tab')); return; }
    var act = e.target && e.target.closest ? e.target.closest('[data-img]') : null;
    if (!act) return;
    var a = act.getAttribute('data-img');
    if (a === 'close') toggleEditorImagePanel(false);
    else if (a === 'insert-url') insertImageFromUrl();
    else if (a === 'insert-file') insertImageFromFile();
  });
  var fileEl = document.getElementById('editorImageFile');
  if (fileEl) fileEl.addEventListener('change', onImageFileChosen);
}

// --- 历史版本面板（Batch 8B-3）---
// 只是草稿的本地快照：恢复 ≠ 发布，也不会碰仓库里的任何文件。
var _historyUi = { records: [], selectedId: '', pendingRestore: null, loaded: false };

function historyScope() {
  return {
    scope: _editorMode === 'edit' ? 'edit' : 'new',
    postId: (_editorMode === 'edit' && _editCtx) ? _editCtx.id : ''
  };
}

function historyKindLabel(kind) {
  if (kind === DraftHistory.KINDS.MANUAL) return '手动';
  if (kind === DraftHistory.KINDS.AUTO) return '自动';
  if (kind === DraftHistory.KINDS.BACKUP) return '恢复前备份';
  return '历史';
}

function formatHistoryTime(ms) {
  var d = new Date(ms);
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function updateHistoryBadge(n) {
  var el = document.getElementById('editorHistoryCount');
  if (el) el.textContent = String(n == null ? 0 : n);
}

function setHistoryNotice(msg) {
  var el = document.getElementById('editorHistoryNotice');
  if (!el) return;
  if (msg) { el.textContent = msg; el.removeAttribute('hidden'); }
  else { el.textContent = ''; el.setAttribute('hidden', ''); }
}

function historyPreviewText(rec) {
  var t = String(rec.content || '').replace(/[#*`>\-\[\]()!]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > DraftHistory.PREVIEW_CHARS) t = t.slice(0, DraftHistory.PREVIEW_CHARS) + '…';
  return t || '（正文为空）';
}

// 历史模块初始化：失败只提示，不影响草稿
function setupDraftHistory() {
  var sc = historyScope();
  DraftHistory.configure(sc);
  DraftHistory.init().then(function (info) {
    _historyUi.loaded = true;
    updateHistoryBadge(info.count || 0);
    if (info.degraded) {
      setHistoryNotice('\u26A0\uFE0F 历史版本已降级：' + (info.reason || 'IndexedDB 不可用') +
        '\u3002草稿仍会正常保存，但历史只存在于当前标签页。');
    }
  });
}

function renderHistoryList() {
  var listEl = document.getElementById('editorHistoryList');
  if (!listEl) return;
  var rows = _historyUi.records;
  updateHistoryBadge(rows.length);
  if (!rows.length) {
    listEl.innerHTML = '<li class="editor-history-empty">\u8FD8\u6CA1\u6709\u5386\u53F2\u7248\u672C\u3002' +
      '\u70B9\u300C\u4FDD\u5B58\u5386\u53F2\u7248\u672C\u300D\u624B\u52A8\u5B58\u4E00\u4EFD\uFF0C' +
      '\u7F16\u8F91\u65F6\u4E5F\u4F1A\u6BCF 5 \u5206\u949F\u81EA\u52A8\u4FDD\u5B58\u4E00\u4EFD\u3002</li>';
    return;
  }
  listEl.innerHTML = rows.map(function (r) {
    return '<li class="editor-history-item' + (r.id === _historyUi.selectedId ? ' active' : '') +
      '" data-hist-id="' + escapeHtml(r.id) + '">' +
      '<div class="editor-history-row">' +
      '  <span class="editor-history-time">' + escapeHtml(formatHistoryTime(r.savedAt)) + '</span>' +
      '  <span class="editor-history-kind kind-' + escapeHtml(r.kind) + '">' + historyKindLabel(r.kind) + '</span>' +
      '  <span class="editor-history-chars">' + (r.chars || 0) + ' \u5B57</span>' +
      '</div>' +
      '<div class="editor-history-title">' + escapeHtml(r.title || '\uFF08\u65E0\u6807\u9898\uFF09') + '</div>' +
      '<div class="editor-history-snippet">' + escapeHtml(historyPreviewText(r)) + '</div>' +
      '<div class="editor-history-btns">' +
      '  <button type="button" class="editor-btn editor-btn-ghost" data-hist="preview" data-id="' + escapeHtml(r.id) + '">\u9884\u89C8</button>' +
      '  <button type="button" class="editor-btn editor-btn-ghost" data-hist="delete" data-id="' + escapeHtml(r.id) + '">\u5220\u9664</button>' +
      '</div>' +
      '</li>';
  }).join('');
}

function refreshHistoryList(selectId) {
  return DraftHistory.list().then(function (rows) {
    _historyUi.records = rows || [];
    if (selectId) _historyUi.selectedId = selectId;
    renderHistoryList();
    return _historyUi.records;
  });
}

window.toggleHistoryPanel = function (show) {
  var panel = document.getElementById('editorHistoryPanel');
  if (!panel) return;
  var next = (show == null) ? panel.hasAttribute('hidden') : !!show;
  if (!next) {
    panel.setAttribute('hidden', '');
    closeHistoryPreview();
    return;
  }
  panel.removeAttribute('hidden');
  refreshHistoryList();
};

function closeHistoryPreview() {
  var box = document.getElementById('editorHistoryPreview');
  if (box) box.setAttribute('hidden', '');
  _historyUi.pendingRestore = null;
  var confirmBox = document.getElementById('editorHistoryConfirm');
  if (confirmBox) confirmBox.setAttribute('hidden', '');
}

window.saveHistoryVersion = function () {
  var state = readEditorForm() || _draftState;
  if (!state) {
    showEditorStatus('\u26A0\uFE0F 没有可保存的内容', 'error');
    return false;
  }
  DraftHistory.snapshot(DraftHistory.KINDS.MANUAL, state).then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u26A0\uFE0F 历史版本保存失败：' + escapeHtml(r.error || '未知错误') +
        '\uFF08\u5F53\u524D\u8349\u7A3F\u672A\u53D7\u5F71\u54CD\uFF09', 'error');
      return;
    }
    if (r.saved) {
      showEditorStatus('\u{1F5C2}\uFE0F 已保存历史版本（' + historyKindLabel(DraftHistory.KINDS.MANUAL) +
        '\uFF0C\u5171 ' + r.count + ' \u4E2A\uFF09', 'success');
    } else {
      showEditorStatus('\u2139\uFE0F 内容与已有历史版本相同，未重复保存', 'loading');
    }
    refreshHistoryList();
  });
  return true;
};

function previewHistoryRecord(rec) {
  if (!rec) return;
  _historyUi.selectedId = rec.id;
  _historyUi.pendingRestore = rec;
  renderHistoryList();

  var box = document.getElementById('editorHistoryPreview');
  var titleEl = document.getElementById('editorHistoryPreviewTitle');
  var bodyEl = document.getElementById('editorHistoryBody');
  var diffEl = document.getElementById('editorHistoryDiff');
  if (!box || !bodyEl) return;

  var cur = readEditorForm() || _draftState || {};
  var d = DraftHistory.diff(rec, cur);

  if (titleEl) {
    titleEl.textContent = formatHistoryTime(rec.savedAt) + ' · ' + historyKindLabel(rec.kind) +
      (rec.title ? ' · ' + rec.title : '');
  }
  if (diffEl) diffEl.textContent = (typeof d.summary === 'string') ? d.summary : '';
  // 历史正文同样走 marked → DOMPurify，绝不相信存档里的任何 HTML
  bodyEl.innerHTML = renderMarkdown(rec.content || '');
  box.removeAttribute('hidden');

  var confirmBox = document.getElementById('editorHistoryConfirm');
  if (confirmBox) confirmBox.setAttribute('hidden', '');
}

function requestRestoreHistory() {
  if (!_historyUi.pendingRestore) return;
  var confirmBox = document.getElementById('editorHistoryConfirm');
  if (confirmBox) confirmBox.removeAttribute('hidden');
}

function applyHistoryRecord(rec) {
  var set = function (id, val) {
    var el = document.getElementById(id);
    if (el) el.value = val == null ? '' : val;
  };
  set('editorTitle', rec.title);
  set('editorTags', (rec.tags || []).join(', '));
  set('editorExcerpt', rec.excerpt);
  set('editorContent', rec.content);
  set('editorDate', rec.date);        // 新增模式没有日期输入框 → set 是空操作

  // 编辑模式下 _editCtx（原文章快照）保持不变：导出的更新稿仍基于仓库里的原版本
  updateEditorPreview();
  updateEditorStats();
  var saved = flushDraft(true);
  setDraftStat('saved');
  showEditorStatus('\u267B\uFE0F 已恢复历史版本（' + escapeHtml(formatHistoryTime(rec.savedAt)) +
    '\uFF09\u3002\u8FD9\u53EA\u662F\u7F16\u8F91\u5668\u5185\u5BB9\uFF0C' +
    (saved ? '\u5DF2\u5199\u5165\u672C\u5730\u8349\u7A3F\uFF1B' : '\u8349\u7A3F\u5199\u5165\u5931\u8D25\uFF1B') +
    '\u5C1A\u672A\u5BFC\u51FA\u3001\u5C1A\u672A\u53D1\u5E03\u3002', saved ? 'success' : 'error');
  return saved;
}

function confirmRestoreHistory() {
  var rec = _historyUi.pendingRestore;
  if (!rec) return Promise.resolve(false);
  var current = readEditorForm() || _draftState || {};

  // 关键：先给"当前内容"存一份安全快照；存不下来就绝不覆盖
  return DraftHistory.snapshot(DraftHistory.KINDS.BACKUP, current).then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u274C \u65E0\u6CD5\u4E3A\u5F53\u524D\u5185\u5BB9\u4FDD\u5B58\u5B89\u5168\u5FEB\u7167\uFF08' +
        escapeHtml(r.error || '\u672A\u77E5\u539F\u56E0') + '\uFF09\uFF0C\u5DF2\u53D6\u6D88\u6062\u590D\u3002' +
        '\u5F53\u524D\u8349\u7A3F\u672A\u88AB\u6539\u52A8\u3002', 'error');
      return false;
    }
    var ok = applyHistoryRecord(rec);
    closeHistoryPreview();
    refreshHistoryList();
    return ok;
  });
}

function deleteHistoryRecord(id) {
  return DraftHistory.remove(id).then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u26A0\uFE0F ' + escapeHtml(r.error || '删除失败'), 'error');
      return false;
    }
    if (_historyUi.selectedId === id) closeHistoryPreview();
    return refreshHistoryList().then(function () { return true; });
  });
}

function clearHistoryRecords() {
  return DraftHistory.clear().then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u26A0\uFE0F ' + escapeHtml(r.error || '清理失败'), 'error');
      return false;
    }
    closeHistoryPreview();
    return refreshHistoryList().then(function () {
      showEditorStatus('\u{1F9F9} 已清理该文章的历史版本', 'success');
      return true;
    });
  });
}

function setupHistoryPanelHandlers() {
  var panel = document.getElementById('editorHistoryPanel');
  if (!panel || panel.dataset.bound === '1') return;
  panel.dataset.bound = '1';
  panel.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-hist]') : null;
    if (!el) return;
    var action = el.getAttribute('data-hist');
    var id = el.getAttribute('data-id');
    if (action === 'close') { toggleHistoryPanel(false); return; }
    if (action === 'close-preview') { closeHistoryPreview(); return; }
    if (action === 'snapshot') { window.saveHistoryVersion(); return; }
    if (action === 'clear') { clearHistoryRecords(); return; }
    if (action === 'refresh') { refreshHistoryList(); return; }
    if (action === 'preview' && id) {
      var rec = _historyUi.records.filter(function (r) { return r.id === id; })[0];
      if (rec) previewHistoryRecord(rec);
      return;
    }
    if (action === 'delete' && id) { deleteHistoryRecord(id); return; }
    if (action === 'restore') { requestRestoreHistory(); return; }
    if (action === 'confirm-restore') { confirmRestoreHistory(); return; }
    if (action === 'cancel-restore') {
      var box = document.getElementById('editorHistoryConfirm');
      if (box) box.setAttribute('hidden', '');
    }
  });
}

// 多标签页：别的标签页写了同一份草稿时只做提示，绝不自动覆盖当前编辑
function setupCrossTabDraftWatch() {
  if (window.__draftCrossTabBound) return;
  window.__draftCrossTabBound = true;
  window.addEventListener('storage', function (e) {
    if (!e || !e.key) return;
    if (e.key !== 'blog_draft' && e.key.indexOf(EDIT_DRAFT_PREFIX) !== 0) return;
    var cur = draftStorageKey();
    if (cur && e.key !== cur) return;
    if (!e.newValue || e.newValue === e.oldValue) return;
    setHistoryNotice('\u26A0\uFE0F 另一个标签页刚保存了同一份草稿；本页内容没有被自动覆盖。' +
      '\u5982\u9700\u540C\u6B65\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5F53\u524D\u5185\u5BB9\u3002');
  });
}

// --- Auto-save draft on input ---
// 标题/标签/摘要/正文共用同一套防抖保存策略，避免只改标题时草稿不更新
function setupEditorListeners() {
  ['editorTitle', 'editorTags', 'editorExcerpt', 'editorContent'].forEach(function(id) {
    var el = document.getElementById(id);
    if (!el || el.dataset.draftBound === '1') return;
    el.dataset.draftBound = '1';
    el.addEventListener('input', function() {
      if (id === 'editorContent') {
        updateEditorPreview();
        updateEditorStats();
      }
      setDraftStat('dirty');
      scheduleDraftSave();
    });
  });

  setupEditorToolbar();
  setupEditorShortcuts();
  setupEditorViewToggle();
  setupEditorImagePanel();
  setupHistoryPanelHandlers();     // Batch 8B-3：历史版本面板（恢复/删除/清理）
  setupDraftHistory();             // 初始化 IndexedDB（失败只降级，不影响草稿）
  setupCrossTabDraftWatch();

  // Initial preview + stats（草稿状态按磁盘上的实际情况显示，不新增状态）
  updateEditorPreview();
  updateEditorStats();
  var hasDraft = false;
  try { hasDraft = !!localStorage.getItem(draftStorageKey()); } catch (e) {}
  setDraftStat(hasDraft ? 'restored' : 'empty');
}

// --- 导出文章（Batch 8A）---
// 编辑器是**纯本地**的：不读 Token、不调用 GitHub API、不写任何分支。
// 导出物是一份 UTF-8 JSON，交给 scripts/import_post.py 在本地校验并落盘，
// 之后由人手动提交、手动开 PR（见 BATCH8A_REPORT.md「手动 PR 操作说明」）。
// 目的：彻底消灭“网页一键直写仓库”这条会把历史文章一起覆盖的高风险路径。
function todayLocalISO() {
  var d = new Date();
  var mm = d.getMonth() + 1;
  var dd = d.getDate();
  return d.getFullYear() + '-' + (mm < 10 ? '0' + mm : mm) + '-' + (dd < 10 ? '0' + dd : dd);
}

function collectEditorInput() {
  var title = document.getElementById('editorTitle').value.trim();
  var tagsStr = document.getElementById('editorTags').value.trim();
  var excerpt = document.getElementById('editorExcerpt').value.trim();
  var content = document.getElementById('editorContent').value.trim();
  var tags = tagsStr.split(/[,，]/).map(function(t) { return t.trim(); }).filter(function(t) { return t; });
  var id = generatePostId(title);
  return {
    id: id,
    title: title,
    // 用本机时区的日期：toISOString() 是 UTC，东八区早上 8 点前会写成"昨天"
    date: todayLocalISO(),
    tags: tags.length ? tags : ['未分类'],
    excerpt: excerpt || content.replace(/[#*`>\-\[\]]/g, '').slice(0, 120) + '...',
    content: content
  };
}

// 导出前的本地校验：明显的数据错误不产出文件（真正的强校验在导入器里，不可绕过）
function validateNewPost(post) {
  if (!post.title) return '标题不能为空';
  if (!post.content) return '正文不能为空';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(post.id || '')) return '生成的 id 非法（只允许小写字母/数字/连字符）';
  if (post.id.length > 64) return '生成的 id 过长（最多 64 字符）';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(post.date || '')) return '日期格式非法';
  if (!Array.isArray(post.tags) || !post.tags.length) return '至少需要一个标签';
  var exists = getAllPosts().some(function(p) { return p.id === post.id; });
  if (exists) return 'id 冲突：已存在同 id 的文章（' + post.id + '），请换一个标题';
  return '';
}

// 导出物：纯数据，不联网、不执行任何远端脚本
// 字段顺序固定为 id/title/date/tags/excerpt/content，与导入器的逐字段校验一一对应
function buildExportPayload() {
  var post = collectEditorInput();
  var problem = validateNewPost(post);
  if (problem) return { ok: false, error: problem };

  var payload = {
    id: post.id,
    title: post.title,
    date: post.date,
    tags: post.tags,
    excerpt: post.excerpt,
    content: post.content
  };
  return {
    ok: true,
    post: payload,
    filename: post.id + '.json',
    // 不写 BOM：BOM 会让部分工具（含 Python json）直接解析失败；UTF-8 本身就够表达中文
    text: JSON.stringify(payload, null, 2) + '\n'
  };
}
window.buildExportPayload = buildExportPayload;

// --- 编辑模式：更新稿（Batch 8B-1）---
// 更新稿 = 修改后的完整文章 + 原文快照（original）。快照用于让导入器确认
// "这份更新稿基于仓库里的哪一版"：Python 侧把快照与磁盘上的当前文章逐字段比对，
// 不一致就拒绝（不会把旧版本覆盖到别人的新修改上）。
// 规范化规则与 scripts/import_post.py 保持一致：只统一换行为 LF，**不**裁剪空白。
function normalizeBodyText(text) {
  return String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function readEditForm() {
  var title = document.getElementById('editorTitle').value.trim();
  var tagsStr = document.getElementById('editorTags').value.trim();
  var excerpt = document.getElementById('editorExcerpt').value.trim();
  var content = document.getElementById('editorContent').value.trim();
  var dateEl = document.getElementById('editorDate');
  var date = (dateEl && dateEl.value ? dateEl.value : '').trim();
  var tags = tagsStr.split(/[,，]/).map(function (t) { return t.trim(); })
    .filter(function (t) { return t; });
  return {
    id: (_editCtx && _editCtx.id) || '',
    title: title,
    date: date,
    tags: tags,
    excerpt: excerpt,
    content: content
  };
}

function isRealDate(str) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
  if (!m) return false;
  var d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}

function validateUpdatePost(cur) {
  if (_editorMode !== 'edit' || !_editCtx) return '当前不是编辑模式';
  if (!cur.title) return '标题不能为空';
  if (!cur.content) return '正文不能为空';
  if (!isRealDate(cur.date)) return '日期必须是合法的 YYYY-MM-DD';
  if (!cur.tags.length) return '至少需要一个标签';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(cur.id)) return 'id 非法（只允许小写字母/数字/连字符）';
  var exists = getAllPosts().some(function (p) { return p.id === cur.id; });
  if (!exists) return '找不到 id 为 ' + cur.id + ' 的文章（更新稿不允许当作新增）';
  return '';
}

function editHasChanges(cur) {
  if (!_editCtx) return false;
  var o = _editCtx;
  if (cur.title !== String(o.title || '').trim()) return true;
  if (cur.date !== String(o.date || '').trim()) return true;
  if (cur.excerpt !== String(o.excerpt || '').trim()) return true;
  if (cur.content !== normalizeBodyText(o.content).trim()) return true;
  return cur.tags.join('\u0000') !== (o.tags || []).join('\u0000');
}

// 字段顺序固定 → 同样的修改重复导出，得到的字节完全一致（可 diff、可复现）
function buildUpdatePayload() {
  if (_editorMode !== 'edit' || !_editCtx) return { ok: false, error: '当前不是编辑模式' };

  var cur = readEditForm();
  var problem = validateUpdatePost(cur);
  if (problem) return { ok: false, error: problem };
  if (!editHasChanges(cur)) {
    return { ok: false, unchanged: true, error: '内容没有变化（与线上版本一致），无需导出更新稿' };
  }

  var payload = {
    op: 'update',
    id: _editCtx.id,
    original: {
      title: _editCtx.title,
      date: _editCtx.date,
      tags: (_editCtx.tags || []).slice(),
      excerpt: _editCtx.excerpt || '',
      content: _editCtx.content
    },
    post: {
      id: _editCtx.id,
      title: cur.title,
      date: cur.date,
      tags: cur.tags,
      excerpt: cur.excerpt,
      content: cur.content
    }
  };
  return {
    ok: true,
    post: payload.post,
    payload: payload,
    filename: _editCtx.id + '.update.json',
    text: JSON.stringify(payload, null, 2) + '\n'
  };
}
window.buildUpdatePayload = buildUpdatePayload;

// 真正触发下载。测试通过替换 window.__downloadText 拿到内容，避免依赖真实浏览器下载行为。
function downloadText(text, filename) {
  var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  var url = (typeof URL !== 'undefined' && URL.createObjectURL)
    ? URL.createObjectURL(blob)
    : 'data:application/json;charset=utf-8,' + encodeURIComponent(text);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // 立即 revoke 会让部分浏览器的下载中断，推迟到下一个事件循环
  if (url.indexOf('blob:') === 0 && typeof URL.revokeObjectURL === 'function') {
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 0);
  }
}
window.__downloadText = downloadText;

window.exportPost = function() {
  var mode = _editorMode;
  var payload = (mode === 'edit') ? buildUpdatePayload() : buildExportPayload();

  if (!payload.ok) {
    // 校验不通过：不产出文件，但草稿必须留下
    if (payload.unchanged) {
      showEditorStatus('\u26A0\uFE0F ' + escapeHtml(payload.error) + '\uFF08\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF09', 'loading');
    } else {
      showEditorStatus('\u274C \u65E0\u6CD5\u5BFC\u51FA\uFF1A' + escapeHtml(payload.error) + '\uFF08\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF09', 'error');
    }
    flushDraft(true);
    return false;
  }

  try {
    window.__downloadText(payload.text, payload.filename);
  } catch (err) {
    var failMsg = (err && err.message) || String(err);
    showEditorStatus('\u274C \u5BFC\u51FA\u5931\u8D25: ' + escapeHtml(failMsg)
      + '\uFF08\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF0C\u53EF\u91CD\u8BD5\uFF09', 'error');
    flushDraft(true);
    return false;
  }

  // 导出成功 ≠ 文章已上线：草稿继续保留，方便接着改、再导出
  flushDraft(true);
  if (mode === 'edit') {
    showEditorStatus('\u2705 \u5DF2\u5BFC\u51FA\u66F4\u65B0\u7A3F <b>' + escapeHtml(payload.filename)
      + '</b>\uFF08\u672C\u5730\u6587\u4EF6\uFF0C<b>\u7AD9\u70B9\u5C1A\u672A\u66F4\u65B0</b>\uFF09\u3002\u4E0B\u4E00\u6B65\uFF1A'
      + '<code>python scripts/import_post.py --file ' + escapeHtml(payload.filename) + ' --mode update --dry-run</code>'
      + '\u68C0\u67E5\uFF0C\u518D <code>--apply</code>\uFF0C\u6700\u540E\u624B\u52A8\u63D0\u4EA4 PR\u3002', 'success');
  } else {
    showEditorStatus('\u2705 \u5DF2\u5BFC\u51FA <b>' + escapeHtml(payload.filename)
      + '</b>\uFF08\u672C\u5730\u6587\u4EF6\uFF0C<b>\u5C1A\u672A\u4E0A\u7EBF</b>\uFF09\u3002\u4E0B\u4E00\u6B65\uFF1A\u5728\u4ED3\u5E93\u6839\u76EE\u5F55\u8FD0\u884C '
      + '<code>python scripts/import_post.py --file ' + escapeHtml(payload.filename) + ' --dry-run</code>'
      + '\u68C0\u67E5\uFF0C\u518D <code>--apply</code>\uFF0C\u6700\u540E\u624B\u52A8\u63D0\u4EA4 PR\u3002', 'success');
  }
  return true;
};

// ============================================
// Batch 9A-1：个人知识库（收藏 / 待读 / 历史 / 继续阅读）
// ============================================
const KM_LABELS = {
  post: '文章', course: '课程', paper: '论文', material: '资料',
  lib: '代码库', project: '项目', note: '笔记'
};
const KM_TABS = [
  { key: 'continue', label: '继续阅读' },
  { key: 'favorites', label: '收藏' },
  { key: 'readlater', label: '待读' },
  { key: 'history', label: '浏览历史' }
];
let _kmActiveKey = null;
let _kmMigrationWarned = false;   // 迁移告警只提示一次
let _kmEnhanceRaf = 0;

function kmAvailable() { return typeof window !== 'undefined' && !!window.Knowledge; }

function kmState(type, refId) {
  try { return kmAvailable() ? Knowledge.state(type, refId) : null; } catch (e) { return null; }
}

// M3C3-R：续读进度只取当前仍然有效的 reading 记录。
// 记录不存在、状态不可用、非 reading 或进度越界时一律不可恢复，旧 DOM 属性 / sessionStorage 都不能覆盖。
function kmResumeProgress(type, refId) {
  if (type !== 'post' || !kmAvailable()) return null;
  const rec = kmState(type, refId);
  if (!rec || rec.readState !== 'reading') return null;
  const p = Number(rec.progress);
  if (!Number.isFinite(p) || p < 0.05 || p >= 0.95) return null;
  return p;
}

function kmPostIdFromHash() {
  const hash = location.hash.slice(1) || '/';
  if (hash.indexOf('/post/') !== 0) return '';
  let id = hash.slice('/post/'.length);
  try { id = decodeURIComponent(id); } catch (e) { /* 保持原值 */ }
  return id;
}

function kmHrefFor(type, refId) {
  if (type === 'post') return '#/post/' + encodeURIComponent(refId);
  if (type === 'course') return '#/course/' + encodeURIComponent(refId);
  if (type === 'lib') return '#/codelib/' + encodeURIComponent(refId);
  if (type === 'paper') return '#/papers?kind=paper&target=' + encodeURIComponent(refId);
  if (type === 'material') return '#/papers?kind=material&target=' + encodeURIComponent(refId);
  if (type === 'project') return '#/project/' + encodeURIComponent(refId);
  return '#/';
}

function kmButtonHtml(kind, type, refId, title) {
  const st = kmState(type, refId) || {};
  const on = kind === 'fav' ? !!st.fav : !!st.later;
  const label = kind === 'fav'
    ? (on ? '已收藏' : '收藏')
    : (on ? '已加入待读' : '待读');
  const icon = kind === 'fav' ? (on ? '★' : '☆') : '⏱';
  return '<button type="button" class="km-btn' + (on ? ' is-on' : '') + '"' +
    ' data-km-toggle="' + kind + '" data-km-type="' + escapeHtml(type) + '"' +
    ' data-km-id="' + escapeHtml(String(refId)) + '" data-km-title="' + escapeHtml(title || '') + '"' +
    ' aria-pressed="' + (on ? 'true' : 'false') + '"' +
    ' aria-label="' + escapeHtml(label + '：' + (title || '')) + '">' +
    '<span class="km-btn-icon" aria-hidden="true">' + icon + '</span>' +
    '<span class="km-btn-text">' + escapeHtml(label) + '</span></button>';
}

function kmActionBarHtml(type, refId, title) {
  return '<div class="km-actions" data-km-bar="' + escapeHtml(type + ':' + refId) + '">' +
    kmButtonHtml('fav', type, refId, title) +
    kmButtonHtml('later', type, refId, title) +
    '</div>';
}

// 卡片/搜索结果上的浮动操作；点击在捕获阶段被拦截，不会触发外层卡片导航
function kmCardActionsHtml(type, refId, title) {
  return '<span class="km-card-actions">' +
    kmButtonHtml('fav', type, refId, title).replace('class="km-btn', 'class="km-btn km-btn-sm') +
    kmButtonHtml('later', type, refId, title).replace('class="km-btn', 'class="km-btn km-btn-sm') +
    '</span>';
}

function kmParseHref(href) {
  if (!href) return null;
  let m = /^#\/post\/(.+)$/.exec(href);
  if (m) return { type: 'post', id: decodeURIComponent(m[1]) };
  m = /^#\/course\/(.+)$/.exec(href);
  if (m) return { type: 'course', id: decodeURIComponent(m[1]) };
  m = /^#\/codelib\/(.+)$/.exec(href);
  if (m) return { type: 'lib', id: decodeURIComponent(m[1]) };
  m = /^#\/project\/(.+)$/.exec(href);
  if (m) return { type: 'project', id: decodeURIComponent(m[1]) };
  m = /^#\/papers\?([^#]*)$/.exec(href);
  if (m) {
    const q = m[1];
    const kind = (/kind=([^&]+)/.exec(q) || [])[1];
    const target = (/target=([^&]+)/.exec(q) || [])[1];
    if (kind && target) {
      return { type: kind === 'material' ? 'material' : 'paper', id: decodeURIComponent(target) };
    }
  }
  return null;
}

function kmTitleOf(type, refId) {
  try {
    if (type === 'post') {
      const p = getAllPostById(refId);
      return p ? p.title : '';
    }
    if (type === 'course') {
      const c = (typeof COURSES !== 'undefined' ? COURSES : []).find(x => x.id === refId);
      return c ? c.name : '';
    }
    if (type === 'paper' || type === 'material') {
      const list = (typeof PAPERS !== 'undefined' ? PAPERS : []);
      const p = list.find(x => x.id === refId);
      return p ? (p.title || '') : '';
    }
    if (type === 'lib') {
      const list = (typeof CODE_LIBS !== 'undefined' ? CODE_LIBS : []);
      const l = list.find(x => x.id === refId);
      return l ? (l.name || '') : '';
    }
    if (type === 'project') {
      const p = (typeof PROJECTS !== 'undefined' ? PROJECTS : []).find(x => x.id === refId);
      return p ? (p.name || '') : '';
    }
  } catch (e) { /* 数据未就绪 */ }
  return '';
}

// 写入被数据层闸门拦下（迁移失败/未来版本）时，把真实原因带给用户
function kmWriteFailText(fallback) {
  try {
    if (typeof Knowledge !== 'undefined' && Knowledge.writeBlockedReason) {
      const why = Knowledge.writeBlockedReason();
      if (why) return why;
    }
  } catch (e) { /* 忽略 */ }
  return fallback;
}

function kmRefreshAll() {
  document.querySelectorAll('[data-km-toggle]').forEach(function (btn) {
    kmRefreshButtons(btn.getAttribute('data-km-type'), btn.getAttribute('data-km-id'));
  });
}

function kmRerenderIfKnowledge() {
  const hash = location.hash.slice(1) || '/';
  if (!isKnowledgeRoute(hash)) return;
  kmSyncBanner();
  const tab = kmTabFromHash(hash);
  if (tab === 'stats') fillKnowledgeStats();
  else fillKnowledgeTab(tab);
}

// 数据变化统一走一次去抖刷新：按钮状态 + 知识页列表（避免重复渲染与焦点抖动）
let _kmDataTimer = 0;
function kmScheduleDataRefresh() {
  if (_kmDataTimer) return;
  _kmDataTimer = setTimeout(function () {
    _kmDataTimer = 0;
    kmScheduleEnhance();
    kmRefreshAll();
    // M3C-3：阅读状态/删除/导入/跨标签页变更后，同一份快照同步刷新路线与阶段进度
    lpRefreshSurfaces();
    kmRerenderIfKnowledge();
    // Batch 9F：首页个人模块跟随同一份数据变更（含其他标签页通知）
    if (typeof homeRefreshPersonal === 'function') homeRefreshPersonal();
  }, 80);
}

function kmSyncBanner() {
  if (!kmAvailable()) return;
  if (!isKnowledgeRoute(location.hash.slice(1) || '/')) return;
  const host = document.getElementById('kmList');
  if (!host) return;
  const existing = document.querySelector('.km-banner');
  if (Knowledge.status().degraded) {
    if (existing) existing.outerHTML = kmBannerHtml();
    else host.insertAdjacentHTML('beforebegin', kmBannerHtml());
  } else if (existing) {
    existing.remove();
  }
}

function kmRefreshButtons(type, refId) {
  const st = kmState(type, refId) || {};
  document.querySelectorAll('[data-km-toggle][data-km-type="' + type + '"]').forEach(function (btn) {
    if (btn.getAttribute('data-km-id') !== String(refId)) return;
    const kind = btn.getAttribute('data-km-toggle');
    const on = kind === 'fav' ? !!st.fav : !!st.later;
    const label = kind === 'fav'
      ? (on ? '已收藏' : '收藏')
      : (on ? '已加入待读' : '待读');
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', label + '：' + (btn.getAttribute('data-km-title') || ''));
    const icon = btn.querySelector('.km-btn-icon');
    const text = btn.querySelector('.km-btn-text');
    if (icon) icon.textContent = kind === 'fav' ? (on ? '★' : '☆') : '⏱';
    if (text) text.textContent = label;
  });
}

// 给现有卡片 / 搜索结果挂上个人操作（不修改原模板，避免影响既有渲染契约）
function kmEnhance() {
  _kmEnhanceRaf = 0;
  if (!kmAvailable()) return;
  if (!document.getElementById('app')) return;
  const els = document.querySelectorAll('#app [data-href]:not([data-km-ready])');
  if (!els.length) return;
  getAllPosts();
  els.forEach(function (el) {
    const parsed = kmParseHref(el.getAttribute('data-href'));
    if (!parsed) return;
    if (el.closest('#kmList')) return;
    el.setAttribute('data-km-ready', '1');
    el.classList.add('km-has-actions');
    const hit = parsed.type === 'post' ? _allPostsCache.byId.get(parsed.id) : null;
    const title = (hit ? hit.title : kmTitleOf(parsed.type, parsed.id)) || (el.textContent || '').trim().slice(0, 80);
    el.insertAdjacentHTML('beforeend', kmCardActionsHtml(parsed.type, parsed.id, title));
  });
}

function kmScheduleEnhance() {
  if (_kmEnhanceRaf) return;
  _kmEnhanceRaf = requestAnimationFrame(function () { kmEnhance(); });
}

function kmInjectBar(type, refId, title) {
  const header = document.querySelector('.article-detail-header, .course-detail-header');
  if (!header) return;
  const old = header.querySelector('.km-actions');
  if (old) old.remove();
  const meta = header.querySelector('.article-detail-meta, .course-detail-meta');
  const html = kmActionBarHtml(type, refId, title);
  if (meta) meta.insertAdjacentHTML('beforebegin', html);
  else header.insertAdjacentHTML('beforeend', html);
}

function isKnowledgeRoute(hash) {
  return hash === '/knowledge' || hash.indexOf('/knowledge?') === 0;
}

// M3A：技术导航的阅读状态只读填充。
// 数据只通过 Knowledge.list({type:'post'}) 读取；绝不调用 recordView / setReadState /
// flushProgress 等写入接口，也不触碰数据库结构或清理记录。
function techProgressRecords() {
  if (typeof Knowledge === 'undefined' || !Knowledge || typeof Knowledge.list !== 'function') {
    return Promise.resolve(null);
  }
  try {
    return Promise.resolve(Knowledge.list({ type: 'post' })).then(function (rows) {
      return Array.isArray(rows) ? rows : null;
    }).catch(function () { return null; });
  } catch (e) {
    return Promise.resolve(null);
  }
}

function tnStatusText(rec) {
  if (!rec) return '未读';
  if (rec.readState === 'done') return '已读';
  if (rec.readState === 'reading') {
    const pct = Math.max(0, Math.min(100, Math.round((Number(rec.progress) || 0) * 100)));
    return pct > 0 ? '在读 ' + pct + '%' : '在读';
  }
  return '未读';
}

// ============================================
// M3C-3：个人学习进度与继续学习闭环
// ============================================
// 边界：
//   - 只读 Knowledge.snapshot()，不调用 recordView / setReadState / flushProgress；
//   - 同一轮刷新只读一份快照，统一更新技术导航 / 知识中心 / 文章路线上下文；
//   - 请求代次 + 路由 token + 元素连接状态三重校验，旧结果不得覆盖新状态。
let _lpRefreshGen = 0;

function lpNormalizeSnapshot(snapshot, LP) {
  if (LP && typeof LP.normalizeSnapshot === 'function') return LP.normalizeSnapshot(snapshot);
  if (snapshot && typeof snapshot === 'object' && Array.isArray(snapshot.rows)) {
    if (snapshot.complete === true) return { status: 'ready', rows: snapshot.rows, complete: true, warning: '' };
    return { status: 'incomplete', rows: snapshot.rows, complete: false, warning: String(snapshot.warning || '本地阅读进度数据不完整') };
  }
  return { status: 'unavailable', rows: [], complete: false, warning: '本地阅读进度暂不可用' };
}

function lpSnapshotRead() {
  if (typeof Knowledge === 'undefined' || !Knowledge) return Promise.resolve(null);
  try {
    if (typeof Knowledge.snapshot === 'function') {
      return Promise.resolve(Knowledge.snapshot()).catch(function () { return null; });
    }
    return Promise.resolve({ rows: [], complete: false, source: 'unknown', warning: '本地知识库暂不支持完整性快照' });
  } catch (e) {
    return Promise.resolve(null);
  }
}

function lpBuildModel() {
  if (typeof TechNavigation === 'undefined' || !TechNavigation) return null;
  try {
    return TechNavigation.buildModel(getAllPosts(), null);
  } catch (e) {
    console.warn('学习路线进度模型计算失败:', e && e.message);
    return null;
  }
}

function lpSeriesEvaluation(series, norm, LP) {
  const ids = [];
  const seen = Object.create(null);
  ((series && series.articles) || []).forEach(function (a) {
    if (!a || !a.id) return;
    const id = String(a.id);
    if (seen[id]) return;
    seen[id] = true;
    ids.push(id);
  });
  const total = ids.length;
  if (norm.status !== 'ready' || !LP) {
    return { status: norm.status, total: total, done: 0, reading: 0, readingProgress: 0, percent: 0, state: norm.status === 'incomplete' ? 'incomplete' : 'unavailable', stateLabel: norm.status === 'incomplete' ? '数据不完整' : '暂不可用' };
  }
  const map = new Map();
  norm.rows.forEach(function (r) {
    if (r && r.type === 'post' && r.refId) map.set(String(r.refId), r);
  });
  let done = 0, reading = 0, rp = 0;
  ids.forEach(function (id) {
    const cls = LP.classifyRecord(map.get(id));
    if (cls.state === 'done') done++;
    else if (cls.state === 'reading') { reading++; rp += cls.progress; }
  });
  let state = 'not_started', stateLabel = '未开始';
  if (!total) { state = 'unavailable'; stateLabel = '暂不可用'; }
  else if (done >= total) { state = 'completed'; stateLabel = '已完成'; }
  else if (done > 0 || reading > 0) { state = 'learning'; stateLabel = '学习中'; }
  return {
    status: 'ready', total: total, done: done, reading: reading,
    readingProgress: reading ? Math.round((rp / reading) * 100) : 0,
    percent: total ? Math.round((done / total) * 100) : 0,
    state: state, stateLabel: stateLabel
  };
}

function lpRouteProgressText(ev) {
  if (!ev) return '本地阅读进度暂不可用';
  if (ev.status === 'incomplete') return '本地阅读进度数据不完整，暂无法确认完成情况';
  if (ev.status === 'unavailable') return '本地阅读进度暂不可用';
  if (!ev.total) return '暂不可用';
  let text = '已读 ' + ev.done + ' / ' + ev.total;
  if (ev.reading) {
    text += ' · 在读 ' + ev.reading;
    if (ev.readingProgress) text += '（' + ev.readingProgress + '%）';
  }
  return text + ' · ' + ev.stateLabel;
}

function lpStageProgressText(stage, snapshotStatus) {
  if (snapshotStatus === 'incomplete') return '阶段进度：数据不完整，暂无法确认';
  if (snapshotStatus === 'unavailable') return '阶段进度：暂不可用';
  if (!stage || !stage.available) return '阶段进度：暂不可用';
  let text = '阶段进度：已读 ' + stage.done + ' / ' + stage.total;
  if (stage.reading) {
    text += ' · 在读 ' + stage.reading;
    if (stage.readingProgress) text += '（' + stage.readingProgress + '%）';
  }
  text += ' · ' + stage.stateLabel;
  if (stage.current) text += ' · 当前阶段';
  return text;
}

function lpNextTargetHint(target) {
  if (!target) return '';
  let hint = '下一学习目标：';
  if (target.kind === 'intro') hint += '路线导览';
  else if (target.kind === 'case') hint += '路线终点案例';
  else hint += '阶段 ' + target.stageIndex + (target.stageTitle ? ' · ' + target.stageTitle : '');
  if (target.reading && target.progress > 0) hint += ' · 阅读中 ' + Math.round(target.progress * 100) + '%';
  if (target.resumable) hint += ' · 可恢复上次阅读位置';
  return hint;
}

function lpContinueView(ev, slug) {
  if (!ev) {
    return { state: 'unavailable', html: '<p class="tn-continue-degraded" role="status">学习进度暂不可用，仍可浏览路线与打开文章。</p>' };
  }
  if (ev.status === 'incomplete') {
    return { state: 'incomplete', html: '<p class="tn-continue-degraded" role="status">本地阅读进度数据不完整，暂无法确认下一步（缓存回退数据不可靠）。</p>' };
  }
  if (ev.status === 'unavailable') {
    return { state: 'unavailable', html: '<p class="tn-continue-degraded" role="status">本地阅读进度暂不可用，仍可浏览路线与打开文章。</p>' };
  }
  if (!ev.total) {
    return { state: 'unavailable', html: '<p class="tn-continue-degraded" role="status">路线核心文章暂不可用。</p>' };
  }
  if (ev.complete || !ev.next) {
    return {
      state: 'complete',
      html: '<div class="tn-continue-done">' +
        '<p class="tn-continue-done-title"><strong>路线核心阅读已完成</strong>（已读 ' + ev.done + ' / ' + ev.total + '）</p>' +
        '<p class="tn-continue-note">完成核心文章阅读不代表已掌握技术、完成实验或具备实际工程能力。</p>' +
        '<p class="tn-continue-actions"><a href="#/tech/route/' + encodeURIComponent(slug) + '">回顾路线</a></p>' +
        '</div>'
    };
  }
  const started = ev.done > 0 || ev.reading > 0 || ev.state === 'learning';
  const label = started ? '继续学习' : '开始学习';
  const t = ev.next;
  const resume = t.resumable
    ? ' data-km-resume="' + escapeHtml('post:' + t.id) + '" data-km-progress="' + escapeHtml(String(t.progress)) + '"'
    : '';
  const html = '<a class="tn-continue-link" href="#/post/' + encodeURIComponent(t.id) + '"' +
    ' data-tn-continue="' + escapeHtml(slug) + '"' + resume + '>' +
    escapeHtml(label + '：' + t.title) + '</a>' +
    '<span class="tn-continue-hint">' + escapeHtml(lpNextTargetHint(t)) + '</span>';
  return { state: 'ready', action: started ? 'continue' : 'start', html: html };
}

function lpSetProgressBlock(el, ev) {
  if (!el) return;
  const txt = el.querySelector('.tn-progress-text');
  const track = el.querySelector('.tn-progress-track');
  const bar = el.querySelector('.tn-progress-bar');
  const attrTotal = Number(el.getAttribute('data-tn-route-total') || el.getAttribute('data-tn-series-total') || 0);
  let text, state, done = 0, pct = 0;
  if (!ev || ev.status === 'unavailable') {
    text = '本地阅读进度暂不可用';
    state = 'unavailable';
  } else if (ev.status === 'incomplete') {
    text = '本地阅读进度数据不完整，暂无法确认完成情况';
    state = 'incomplete';
  } else if (!ev.total) {
    text = '暂不可用';
    state = 'unavailable';
  } else {
    text = lpRouteProgressText(ev);
    state = 'ready';
    done = ev.done;
    pct = ev.percent;
    el.setAttribute('data-tn-progress-state-detail', ev.state);
  }
  if (state !== 'ready') el.removeAttribute('data-tn-progress-state-detail');
  if (txt) txt.textContent = text;
  if (track) {
    track.setAttribute('aria-valuenow', String(done));
    if (ev && ev.total) track.setAttribute('aria-valuemax', String(ev.total));
    else if (attrTotal) track.setAttribute('aria-valuemax', String(attrTotal));
    track.setAttribute('aria-valuetext', text);
  }
  if (bar) bar.style.width = pct + '%';
  el.setAttribute('data-tn-progress-state', state);
}

function lpApplyTechProgress(ctx) {
  const page = document.querySelector('.tn-page');
  if (!page || !page.isConnected) return;
  const LP = ctx.LP;
  const model = ctx.LP ? ctx.model : null;
  let norm = lpNormalizeSnapshot(ctx.snapshot, LP);
  if (!LP) norm = { status: 'unavailable', rows: [], complete: false, warning: '学习进度模块暂不可用' };
  const evals = (LP && model) ? LP.evaluateRoutes(model, ctx.snapshot) : [];
  const evalBySlug = Object.create(null);
  evals.forEach(function (ev) { evalBySlug[ev.slug] = ev; });

  page.setAttribute('data-tn-progress-snapshot', norm.status);

  page.querySelectorAll('[data-tn-series-progress]').forEach(function (el) {
    const slug = el.getAttribute('data-tn-series-progress');
    const s = model && model.bySlug ? model.bySlug[slug] : null;
    if (!s) {
      lpSetProgressBlock(el, { status: norm.status === 'ready' ? 'unavailable' : norm.status, total: 0, done: 0, reading: 0 });
      return;
    }
    lpSetProgressBlock(el, lpSeriesEvaluation(s, norm, LP));
  });

  page.querySelectorAll('[data-tn-route-progress]').forEach(function (el) {
    const slug = el.getAttribute('data-tn-route-progress');
    let ev = evalBySlug[slug];
    if (!ev) {
      ev = { status: norm.status, total: 0, done: 0, reading: 0 };
    }
    lpSetProgressBlock(el, ev);
  });

  page.querySelectorAll('[data-tn-route-continue]').forEach(function (el) {
    const slug = el.getAttribute('data-tn-route-continue');
    const ev = LP ? evalBySlug[slug] : null;
    const view = LP ? lpContinueView(ev, slug) : { state: 'unavailable', html: '<p class="tn-continue-degraded" role="status">学习进度模块暂不可用，仍可浏览路线与打开文章。</p>' };
    el.innerHTML = view.html;
    el.setAttribute('data-tn-continue-state', view.state);
    if (view.action) el.setAttribute('data-tn-continue-action', view.action);
    else el.removeAttribute('data-tn-continue-action');
    if (ev && ev.next && !ev.complete) el.setAttribute('data-tn-continue-target', ev.next.id);
    else el.removeAttribute('data-tn-continue-target');
  });

  page.querySelectorAll('[data-tn-stage-progress]').forEach(function (el) {
    const key = el.getAttribute('data-tn-stage-progress') || '';
    const sep = key.lastIndexOf(':');
    const slug = sep >= 0 ? key.slice(0, sep) : key;
    const num = sep >= 0 ? Number(key.slice(sep + 1)) : NaN;
    const ev = evalBySlug[slug];
    let text, state;
    if (!LP || !ev || ev.status === 'unavailable') {
      text = '阶段进度：暂不可用';
      state = 'unavailable';
    } else if (ev.status === 'incomplete') {
      text = '阶段进度：数据不完整，暂无法确认';
      state = 'incomplete';
    } else {
      const stage = (ev.stages || []).filter(function (s) { return s.index === num; })[0] || null;
      text = lpStageProgressText(stage, 'ready');
      state = (stage && stage.available) ? 'ready' : 'unavailable';
    }
    el.textContent = text;
    el.setAttribute('data-tn-stage-state', state);
    const stageEl = el.closest ? el.closest('.tn-stage') : null;
    if (stageEl) {
      const stage = ev && ev.status === 'ready' ? (ev.stages || []).filter(function (s) { return s.index === num; })[0] : null;
      if (stage && stage.current) stageEl.setAttribute('data-tn-stage-current', '1');
      else stageEl.removeAttribute('data-tn-stage-current');
    }
  });

  const postMap = new Map();
  if (norm.status === 'ready') {
    norm.rows.forEach(function (r) {
      if (r && r.type === 'post' && r.refId) postMap.set(String(r.refId), r);
    });
  }
  page.querySelectorAll('[data-tn-post]').forEach(function (el) {
    const id = el.getAttribute('data-tn-post');
    const st = el.querySelector('[data-tn-status]');
    if (!st) return;
    if (norm.status !== 'ready' || !LP) {
      st.textContent = '—';
      st.className = 'tn-status tn-status-unavailable';
      const msg = norm.status === 'incomplete' ? '本地阅读进度数据不完整，暂无法确认阅读状态' : '本地阅读进度暂不可用';
      st.title = msg;
      st.setAttribute('aria-label', '阅读状态：' + (norm.status === 'incomplete' ? '数据不完整' : '暂不可用'));
      return;
    }
    const rec = postMap.get(String(id));
    const label = tnStatusText(rec);
    st.textContent = label;
    st.className = 'tn-status ' + (rec && rec.readState === 'done' ? 'tn-status-done' : rec && rec.readState === 'reading' ? 'tn-status-reading' : 'tn-status-none');
    st.setAttribute('aria-label', '阅读状态：' + label);
    st.removeAttribute('title');
  });
}

function lpKmContinueAction(ev, started) {
  if (!ev || ev.status !== 'ready' || !ev.total) return '';
  if (ev.complete || !ev.next) {
    return '<p class="km-lp-done"><strong>路线核心阅读已完成</strong><span>阅读完成不等于掌握技术或完成实验</span>' +
      '<a href="#/tech/route/' + encodeURIComponent(ev.slug) + '">回顾路线</a></p>';
  }
  const label = started ? '继续学习' : '开始学习';
  const t = ev.next;
  const resume = t.resumable
    ? ' data-km-resume="' + escapeHtml('post:' + t.id) + '" data-km-progress="' + escapeHtml(String(t.progress)) + '"'
    : '';
  return '<a class="km-lp-continue" href="#/post/' + encodeURIComponent(t.id) + '"' +
    ' data-km-continue="' + escapeHtml(ev.slug) + '"' + resume + '>' +
    escapeHtml(label + '：' + t.title) + '</a>' +
    '<span class="km-lp-next-hint">' + escapeHtml(lpNextTargetHint(t)) + '</span>';
}

function lpKmRouteRowHtml(ev) {
  if (!ev) return '';
  const started = ev.done > 0 || ev.reading > 0 || ev.state === 'learning' || ev.state === 'completed';
  let stateLabel, detail;
  if (ev.status === 'ready') {
    stateLabel = ev.stateLabel;
    detail = lpRouteProgressText(ev);
  } else if (ev.status === 'incomplete') {
    stateLabel = '数据不完整';
    detail = '完成情况暂无法确认（本地阅读进度不完整）';
  } else {
    stateLabel = '暂不可用';
    detail = '本地阅读进度暂不可用';
  }
  const track = ev.status === 'ready' && ev.total
    ? '<div class="km-lp-track" role="progressbar" aria-label="' + escapeHtml((ev.code || '') + ' 核心文章阅读进度') +
      '" aria-valuemin="0" aria-valuemax="' + ev.total + '" aria-valuenow="' + ev.done + '">' +
      '<span class="km-lp-bar" style="width:' + ev.percent + '%"></span></div>'
    : '';
  const action = lpKmContinueAction(ev, started);
  return '<li class="km-lp-item" data-km-route="' + escapeHtml(ev.slug) + '" data-km-route-state="' +
    escapeHtml(ev.status === 'ready' ? ev.state : ev.status) + '">' +
    '<div class="km-lp-top"><a class="km-lp-title" href="#/tech/route/' + encodeURIComponent(ev.slug) + '">' +
    escapeHtml((ev.code ? ev.code + ' · ' : '') + ev.title) + '</a>' +
    '<span class="km-lp-state">' + escapeHtml(stateLabel) + '</span></div>' +
    '<p class="km-lp-progress" data-km-route-progress-text="' + escapeHtml(ev.slug) + '">' + escapeHtml(detail) + '</p>' +
    track +
    (action ? '<div class="km-lp-actions">' + action + '</div>' : '') +
    '</li>';
}

function lpApplyKmRouteProgress(ctx) {
  const host = document.getElementById('kmRouteProgressList');
  const section = document.getElementById('kmRouteProgress');
  if (!host || !host.isConnected) return;
  const LP = ctx.LP;
  const model = ctx.LP ? ctx.model : null;
  if (!LP || !ctx.navReady || !model) {
    host.innerHTML = '<p class="km-lp-degraded" role="status">学习路线进度暂不可用，仍可前往 ' +
      '<a href="#/tech?tab=routes">技术导航</a> 浏览路线。</p>';
    host.setAttribute('data-km-route-progress-state', 'unavailable');
    if (section) section.setAttribute('data-km-route-progress-state', 'unavailable');
    return;
  }
  const evals = LP.evaluateRoutes(model, ctx.snapshot);
  const norm = LP.normalizeSnapshot(ctx.snapshot);
  host.setAttribute('data-km-route-progress-state', norm.status);
  if (section) section.setAttribute('data-km-route-progress-state', norm.status);

  if (norm.status !== 'ready') {
    const note = norm.status === 'incomplete'
      ? '本地阅读进度数据不完整（缓存回退），以下路线暂无法确认完成情况；缺少的记录不会被当作未读。'
      : '本地阅读进度暂不可用，暂无法显示路线完成情况；路线浏览与文章链接不受影响。';
    host.innerHTML = '<p class="km-lp-degraded" role="status">' + escapeHtml(note) +
      (norm.warning ? ' ' + escapeHtml(norm.warning) : '') + '</p>' +
      '<ul class="km-lp-list">' + evals.map(lpKmRouteRowHtml).join('') + '</ul>';
    return;
  }

  // 优先展示已经开始（有完成或阅读中记录）的路线；其余保持既有路线顺序。
  const ordered = evals.map(function (ev, i) { return { ev: ev, i: i }; })
    .sort(function (a, b) {
      const sa = (a.ev.done > 0 || a.ev.reading > 0 || a.ev.state === 'learning' || a.ev.state === 'completed') ? 0 : 1;
      const sb = (b.ev.done > 0 || b.ev.reading > 0 || b.ev.state === 'learning' || b.ev.state === 'completed') ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return a.i - b.i;
    }).map(function (x) { return x.ev; });
  const anyStarted = ordered.some(function (ev) { return ev.done > 0 || ev.reading > 0; });
  let html = '<p class="km-lp-note">只读统计三条学习路线的核心文章阅读情况（仅 readState=done 计为已读，不含浏览、收藏与待读）。</p>' +
    '<ul class="km-lp-list" data-km-route-order="' + escapeHtml(ordered.map(function (ev) { return ev.slug; }).join(',')) + '">' +
    ordered.map(lpKmRouteRowHtml).join('') + '</ul>';
  if (!anyStarted) {
    html += '<p class="km-lp-all-idle" data-km-route-all-idle="1"><a class="km-lp-nav-link" href="#/tech?tab=routes">进入技术导航选择学习路线 →</a></p>';
  }
  host.innerHTML = html;
}

function lpApplyArticleRouteProgress(ctx) {
  const slot = document.querySelector('[data-learning-post]');
  if (!slot || !slot.isConnected) return;
  const spans = slot.querySelectorAll('[data-learning-route-progress]');
  if (!spans.length) return;
  const LP = ctx.LP;
  const model = ctx.LP ? ctx.model : null;
  const evals = (LP && model) ? LP.evaluateRoutes(model, ctx.snapshot) : [];
  const bySlug = Object.create(null);
  evals.forEach(function (ev) { bySlug[ev.slug] = ev; });
  spans.forEach(function (span) {
    const key = span.getAttribute('data-learning-route-progress') || '';
    const sep = key.indexOf('|');
    const slug = sep >= 0 ? key.slice(0, sep) : key;
    const stageKey = sep >= 0 ? key.slice(sep + 1) : '';
    const ev = LP ? bySlug[slug] : null;
    let text, state;
    if (!LP || !ev || ev.status === 'unavailable') {
      text = '本地阅读进度暂不可用';
      state = 'unavailable';
    } else if (ev.status === 'incomplete') {
      text = '进度数据不完整，暂无法确认';
      state = 'incomplete';
    } else if (stageKey !== '') {
      const stage = (ev.stages || []).filter(function (s) { return String(s.index) === stageKey; })[0] || null;
      text = lpStageProgressText(stage, 'ready');
      state = (stage && stage.available) ? 'ready' : 'unavailable';
      if (stage) span.setAttribute('data-learning-stage-state', stage.state);
    } else {
      text = '路线进度：' + lpRouteProgressText(ev);
      state = ev.total ? 'ready' : 'unavailable';
      span.setAttribute('data-learning-route-state', ev.state);
    }
    span.textContent = text;
    span.setAttribute('data-learning-progress-state', state);
  });
}

function lpRefreshSurfaces() {
  const token = _routeToken;
  const hasTech = !!document.querySelector('.tn-page');
  const hasKm = !!document.getElementById('kmRouteProgressList');
  const hasArticle = !!document.querySelector('[data-learning-route-progress]');
  if (!hasTech && !hasKm && !hasArticle) return;
  const gen = ++_lpRefreshGen;
  Promise.all([loadTechNav(), loadLearningProgress(), lpSnapshotRead()]).then(function (res) {
    if (gen !== _lpRefreshGen) return;
    if (token !== _routeToken) return;
    const ctx = { navReady: !!res[0], LP: res[1] || null, snapshot: res[2], token: token, model: res[0] ? lpBuildModel() : null };
    if (hasTech) lpApplyTechProgress(ctx);
    if (hasKm) lpApplyKmRouteProgress(ctx);
    if (hasArticle) lpApplyArticleRouteProgress(ctx);
  }).catch(function (e) {
    console.warn('学习进度刷新失败:', e && e.message);
    if (gen !== _lpRefreshGen || token !== _routeToken) return;
    const ctx = { navReady: false, LP: null, snapshot: null, token: token, model: null };
    if (hasTech) lpApplyTechProgress(ctx);
    if (hasKm) lpApplyKmRouteProgress(ctx);
    if (hasArticle) lpApplyArticleRouteProgress(ctx);
  });
}

// M3A 既有入口保留：只读进度填充统一走 M3C-3 的一份快照刷新。
function fillTechProgress() {
  lpRefreshSurfaces();
}

function kmTabFromHash(hash) {
  const m = /[?&]tab=([a-z]+)/.exec(hash || '');
  const key = m ? m[1] : 'continue';
  // Batch 9E：统计视图不是"列表 tab"，但仍然由同一个路由承载
  if (key === 'stats') return 'stats';
  return KM_TABS.some(t => t.key === key) ? key : 'continue';
}

// 只有浏览历史 tab 支持"只看已完成"筛选（统计页的已完成指标跳转目标）
function kmStateFromHash(hash) {
  const m = /[?&]state=([a-z]+)/.exec(hash || '');
  return m && m[1] === 'done' ? 'done' : '';
}

function kmBannerHtml() {
  if (!kmAvailable()) return '';
  const st = Knowledge.status();
  if (!st.degraded) return '';
  return '<div class="km-banner" role="status">本地存储不可用，本次会话的收藏与进度不会永久保存（' +
    escapeHtml(st.reason || 'unknown') + '）。建议尽快导出数据。</div>';
}

function renderKnowledgeShell(tab) {
  const statsView = tab === 'stats';
  const tabs = KM_TABS.map(function (t) {
    const on = t.key === tab;
    return '<a class="km-tab' + (on ? ' active' : '') + '" role="tab" aria-selected="' + (on ? 'true' : 'false') + '"' +
      ' href="#/knowledge?tab=' + t.key + '" data-km-tab="' + t.key + '">' + escapeHtml(t.label) + '</a>';
  }).join('');
  // 统计是可选的只读视图，用独立 class 表示（列表 tab 的既有契约与断言保持不变）
  const statsTab = '<a class="km-tab-ext' + (statsView ? ' active' : '') + '" role="tab"' +
    ' aria-selected="' + (statsView ? 'true' : 'false') + '" href="#/knowledge?tab=stats"' +
    ' data-km-tab="stats">📊 学习统计</a>';
  return '' +
    '<div class="km-page" data-km-view="' + (statsView ? 'stats' : 'list') + '">' +
    '  <div class="km-head">' +
    '    <h1 class="page-title">📚 知识库</h1>' +
    '    <div class="km-head-actions">' +
    '      <a class="editor-btn km-graph-link" href="#/graph">🕸️ 知识图谱</a>' +
    '      <button type="button" class="editor-btn" id="kmExport">导出 JSON</button>' +
    '      <button type="button" class="editor-btn" id="kmImportOpen">导入 JSON</button>' +
    (statsView ? '' : '      <button type="button" class="editor-btn" id="kmBulkToggle" aria-pressed="false">批量管理</button>') +
    '    </div>' +
    '  </div>' +
    '  <div class="km-stats" id="kmStats" aria-live="polite">' +
    (statsView ? '正在计算本地统计…' : '正在读取本地数据…') + '</div>' +
    kmBannerHtml() +
    '  <section class="km-route-progress" id="kmRouteProgress" data-km-route-progress-state="loading" aria-labelledby="kmRouteProgressTitle">' +
    '    <div class="km-lp-head">' +
    '      <h2 class="km-lp-heading" id="kmRouteProgressTitle">🧭 学习路线进度</h2>' +
    '      <p class="km-lp-sub">三条现有学习路线的核心文章阅读情况；只读自本地知识库，不重复堆叠继续阅读、收藏或待读列表。</p>' +
    '    </div>' +
    '    <div id="kmRouteProgressList" class="km-lp-list-wrap" role="status" aria-live="polite">正在读取学习路线进度…</div>' +
    '  </section>' +
    '  <div class="km-tabs" role="tablist" aria-label="知识库视图">' + tabs + statsTab + '</div>' +
    (statsView ? '' : '  <div class="km-catbar" id="kmCatBar" aria-label="收藏分类"></div>') +
    (statsView ? '' : '  <div class="km-bulkbar" id="kmBulkBar" hidden></div>') +
    '  <div class="km-list" id="kmList">' +
    (statsView
      ? '<div class="km-loading" role="status">正在计算学习统计…</div>'
      : '<div class="km-loading">加载中…</div>') +
    '</div>' +
    '</div>';
}

// 判断记录指向的内容是否仍然存在：区分"元数据尚未加载"（unknown）与"确实不存在"（missing）
function kmResolve(type, refId) {
  let found = null;
  if (type === 'post') {
    const p = getAllPostById(refId);
    return p ? { state: 'exists', title: p.title } : { state: 'missing', title: '' };
  }
  if (type === 'course') {
    if (typeof COURSES === 'undefined') return { state: 'unknown', title: '' };
    found = COURSES.find(x => x.id === refId);
    return found ? { state: 'exists', title: found.name } : { state: 'missing', title: '' };
  }
  if (type === 'paper' || type === 'material') {
    if (typeof PAPERS === 'undefined') return { state: 'unknown', title: '' };
    found = PAPERS.find(x => x.id === refId);
    return found ? { state: 'exists', title: found.title } : { state: 'missing', title: '' };
  }
  if (type === 'lib') {
    if (typeof CODE_LIBS === 'undefined') return { state: 'unknown', title: '' };
    found = CODE_LIBS.find(x => x.id === refId);
    return found ? { state: 'exists', title: found.name } : { state: 'missing', title: '' };
  }
  if (type === 'project') {
    if (typeof PROJECTS === 'undefined') return { state: 'unknown', title: '' };
    found = PROJECTS.find(x => x.id === refId);
    return found ? { state: 'exists', title: found.name } : { state: 'missing', title: '' };
  }
  return { state: 'unknown', title: '' };
}

// ---- Batch 9A-2：知识页交互状态（分类筛选 / 批量选择）----
let _kmCat = 'all';                 // 收藏分类筛选：'all' 或分类 ID
let _kmBulk = false;                // 批量管理模式
let _kmSel = new Set();             // 选中项（只保存当前可见列表里的 key）
let _kmCats = [];                   // 分类定义缓存

function kmVisibleRows(rows) {
  return rows;
}

function kmCheckboxHtml(key) {
  return '<label class="km-check"><input type="checkbox" data-km-select="' + escapeHtml(key) + '"' +
    (_kmSel.has(key) ? ' checked' : '') + ' aria-label="选择这条记录"></label>';
}

function kmCatSelectHtml(rec) {
  const cur = rec.favCat || 'default';
  const opts = _kmCats.map(function (c) {
    return '<option value="' + escapeHtml(c.id) + '"' + (c.id === cur ? ' selected' : '') + '>' +
      escapeHtml(c.name) + '</option>';
  }).join('');
  return '<label class="km-cat-select"><span class="km-sr">移动到分类</span>' +
    '<select data-km-cat="' + escapeHtml(rec.key) + '" aria-label="移动到分类">' + opts + '</select></label>';
}

function kmItemHtml(rec, tab) {
  const href = kmHrefFor(rec.type, rec.refId);
  const resolved = kmResolve(rec.type, rec.refId);
  const title = rec.title || resolved.title || rec.refId;
  const typeLabel = KM_LABELS[rec.type] || rec.type;
  if (resolved.state === 'missing') {
    return '<article class="km-item km-item-missing" data-km-row="' + escapeHtml(rec.key) + '">' +
      (_kmBulk ? kmCheckboxHtml(rec.key) : '') +
      '<span class="km-item-main">' +
      '  <span class="km-item-type">' + escapeHtml(typeLabel) + '</span>' +
      '  <span class="km-item-title">' + escapeHtml(title) + '</span>' +
      '  <span class="km-item-meta">内容已删除或迁移，无法打开</span>' +
      '</span>' +
      '<span class="km-item-actions"><button type="button" class="km-row-btn" data-km-remove="record" data-km-key="' +
      escapeHtml(rec.key) + '" aria-label="移除这条失效记录">移除</button></span>' +
      '</article>';
  }
  let meta = typeLabel;
  if (rec.type === 'post') {
    meta += ' · 进度 ' + Math.round((rec.progress || 0) * 100) + '%';
    if (rec.lastSeenAt) meta += ' · ' + Knowledge.relativeTime(rec.lastSeenAt);
  } else if (rec.lastSeenAt) {
    meta += ' · ' + Knowledge.relativeTime(rec.lastSeenAt);
  }
  if (tab === 'favorites' && _kmCat !== 'all') {
    const c = _kmCats.filter(x => x.id === (rec.favCat || 'default'))[0];
    if (c) meta += ' · ' + c.name;
  }
  let actions = '';
  if (tab === 'favorites') {
    actions += '<button type="button" class="km-row-btn" data-km-remove="fav" data-km-key="' + escapeHtml(rec.key) + '"' +
      ' aria-label="取消收藏">取消收藏</button>';
    if (!_kmBulk) actions += kmCatSelectHtml(rec);
  } else if (tab === 'readlater') {
    actions += '<button type="button" class="km-row-btn" data-km-remove="later" data-km-key="' + escapeHtml(rec.key) + '"' +
      ' aria-label="移出待读">移出待读</button>';
  } else if (tab === 'history') {
    actions += '<button type="button" class="km-row-btn" data-km-remove="history" data-km-key="' + escapeHtml(rec.key) + '"' +
      ' aria-label="删除这条历史">删除历史</button>';
  } else if (tab === 'continue') {
    actions += '<button type="button" class="km-row-btn km-row-primary" data-km-resume="' + escapeHtml(rec.key) + '"' +
      ' aria-label="继续阅读">继续阅读</button>';
  }
  return '<article class="km-item' + (_kmSel.has(rec.key) ? ' km-item-selected' : '') + '" data-km-row="' + escapeHtml(rec.key) + '">' +
    (_kmBulk ? kmCheckboxHtml(rec.key) : '') +
    '<a class="km-item-main" href="' + escapeHtml(href) + '">' +
    '  <span class="km-item-type">' + escapeHtml(typeLabel) + '</span>' +
    '  <span class="km-item-title">' + escapeHtml(title) + '</span>' +
    '  <span class="km-item-meta">' + escapeHtml(meta) + '</span>' +
    '</a>' +
    '<span class="km-item-actions">' + actions + '</span>' +
    '</article>';
}

function kmGroupHtml(rows, tab) {
  const order = ['post', 'course', 'paper', 'material', 'lib', 'project', 'note'];
  const groups = {};
  rows.forEach(function (r) { (groups[r.type] = groups[r.type] || []).push(r); });
  return order.filter(t => groups[t]).map(function (t) {
    return '<section class="km-group"><h2 class="km-group-title">' + escapeHtml(KM_LABELS[t] || t) +
      ' <span class="km-group-count">' + groups[t].length + '</span></h2>' +
      groups[t].map(r => kmItemHtml(r, tab)).join('') + '</section>';
  }).join('');
}

// 分类筛选条：只在收藏 tab 显示；数量直接来自当前收藏集合
function kmRenderCatBar(tab, favRows) {
  const bar = document.getElementById('kmCatBar');
  if (!bar) return;
  if (tab !== 'favorites') { bar.innerHTML = ''; bar.hidden = true; return; }
  bar.hidden = false;
  const countOf = function (id) {
    return favRows.filter(function (r) { return (r.favCat || 'default') === id; }).length;
  };
  let html = '';
  html += '<button type="button" class="km-chip' + (_kmCat === 'all' ? ' active' : '') +
    '" data-km-cat-filter="all" aria-pressed="' + (_kmCat === 'all') + '">全部 ' + favRows.length + '</button>';
  _kmCats.forEach(function (c) {
    html += '<button type="button" class="km-chip' + (_kmCat === c.id ? ' active' : '') +
      '" data-km-cat-filter="' + escapeHtml(c.id) + '" aria-pressed="' + (_kmCat === c.id) + '">' +
      escapeHtml(c.name) + ' ' + countOf(c.id) + '</button>';
  });
  html += '<button type="button" class="km-chip km-chip-manage" id="kmCatManage">管理分类</button>';
  bar.innerHTML = html;
}

// 批量操作条：只对"当前可见且被选中"的 key 生效
function kmRenderBulkBar(tab, rows) {
  const bar = document.getElementById('kmBulkBar');
  const toggle = document.getElementById('kmBulkToggle');
  if (toggle) {
    toggle.setAttribute('aria-pressed', _kmBulk ? 'true' : 'false');
    toggle.textContent = _kmBulk ? '退出批量' : '批量管理';
  }
  if (!bar) return;
  if (!_kmBulk) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  const visible = rows.map(function (r) { return r.key; });
  const sel = visible.filter(function (k) { return _kmSel.has(k); });
  const scope = tab === 'favorites' && _kmCat !== 'all'
    ? ('当前分类（' + (_kmCats.filter(c => c.id === _kmCat)[0] || {}).name + '）')
    : ('当前列表（' + (tab === 'favorites' ? '收藏' : tab === 'readlater' ? '待读' : tab === 'history' ? '浏览历史' : '继续阅读') + '）');
  const catOpts = _kmCats.map(function (c) {
    return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.name) + '</option>';
  }).join('');
  bar.innerHTML =
    '<div class="km-bulk-info" aria-live="polite">已选 <strong>' + sel.length + '</strong> / ' + visible.length +
    ' 项 · 范围：' + escapeHtml(scope) + '</div>' +
    '<div class="km-bulk-actions">' +
    '  <button type="button" class="km-row-btn" data-km-bulk="select-all">全选当前列表</button>' +
    '  <button type="button" class="km-row-btn" data-km-bulk="clear">清除选择</button>' +
    (tab === 'favorites'
      ? '<span class="km-bulk-group"><select id="kmBulkCat" aria-label="批量移动到分类">' + catOpts + '</select>' +
      '<button type="button" class="km-row-btn" data-km-bulk="cat">批量移动</button></span>' +
      '<button type="button" class="km-row-btn" data-km-bulk="fav-off">批量取消收藏</button>'
      : '') +
    (tab === 'readlater'
      ? '<button type="button" class="km-row-btn" data-km-bulk="later-off">批量移出待读</button>'
      : '') +
    (tab !== 'favorites' && tab !== 'history'
      ? '<button type="button" class="km-row-btn" data-km-bulk="later-on">加入待读</button>'
      : '') +
    '  <button type="button" class="km-row-btn" data-km-bulk="read-done">标记已读</button>' +
    '  <button type="button" class="km-row-btn" data-km-bulk="read-none">标记未读</button>' +
    (tab === 'history'
      ? '<button type="button" class="km-row-btn km-row-danger" data-km-bulk="history-clear">清理所选历史</button>'
      : '') +
    '</div>';
}

function fillKnowledgeTab(tab) {
  if (tab === 'stats') return;                       // 统计视图由 fillKnowledgeStats 负责
  const host = document.getElementById('kmList');
  const stats = document.getElementById('kmStats');
  if (!host || !kmAvailable()) return;
  const doneOnly = tab === 'history' ? kmStateFromHash(location.hash) : '';
  const query = tab === 'continue' ? Knowledge.list({ flag: 'continue', limit: 6 })
    : tab === 'favorites' ? Knowledge.list({ flag: 'fav', sort: 'fav' })
      : tab === 'readlater' ? Knowledge.list({ flag: 'later', sort: 'later' })
        // 只看已完成：不要求存在浏览历史，手动标记已读也应该出现在这里
        : doneOnly ? Knowledge.list({ readState: 'done', sort: 'recent' })
          : Knowledge.list({ flag: 'history', sort: 'recent', limit: 100 });
  Promise.all([query, Knowledge.counts(), Knowledge.categories()]).then(function (res) {
    const allRows = res[0] || [];
    const c = res[1] || {};
    _kmCats = res[2] || [];
    if (stats) {
      stats.textContent = '收藏 ' + (c.fav || 0) + ' · 待读 ' + (c.later || 0) +
        ' · 阅读中 ' + (c.reading || 0) + ' · 已完成 ' + (c.done || 0) +
        (doneOnly ? ' · 只看已完成' : '');
    }
    const rows = (tab === 'favorites' && _kmCat !== 'all')
      ? allRows.filter(function (r) { return (r.favCat || 'default') === _kmCat; })
      : allRows;
    // 选择集只保留当前可见的 key：切换 tab / 分类后不会把隐藏项一起误删
    const visible = {};
    rows.forEach(function (r) { visible[r.key] = true; });
    Array.from(_kmSel).forEach(function (k) { if (!visible[k]) _kmSel.delete(k); });

    kmRenderCatBar(tab, allRows);
    kmRenderBulkBar(tab, rows);

    if (!rows.length) {
      const emptyText = tab === 'favorites'
        ? (_kmCat !== 'all' ? '这个分类还没有收藏。' : '还没有收藏。把值得回看的内容加进来吧。')
        : tab === 'readlater' ? '待读清单是空的。'
          : tab === 'history' ? (doneOnly ? '还没有标记为已完成的条目。' : '还没有浏览记录。')
            : '暂时没有未读完的内容。';
      host.innerHTML = '<div class="km-empty"><div class="km-empty-icon">🗂️</div><p>' +
        escapeHtml(emptyText) + '</p><p><a href="#/">去首页看看</a></p></div>';
      return;
    }
    host.innerHTML = kmGroupHtml(rows, tab);
  }).catch(function () {
    host.innerHTML = '<div class="km-empty"><p>读取本地数据失败。</p></div>';
  });
}

// ============================================
// Batch 9E：学习统计（只读聚合）
// ============================================
let _kmStatsGen = 0;          // 请求代次：旧结果不得覆盖新数据
let _kmStatsLib = null;       // js/learning-stats.js 的加载 Promise（按需注入）

function kmStatsRouteActive() {
  const hash = location.hash.slice(1) || '/';
  return isKnowledgeRoute(hash) && kmTabFromHash(hash) === 'stats';
}

// 统计模块按需加载：不进首屏，离线时若从未加载过会明确提示而不是静默显示 0
function kmLoadStatsModule() {
  if (typeof LearningStats !== 'undefined') return Promise.resolve(LearningStats);
  if (_kmStatsLib) return _kmStatsLib;
  _kmStatsLib = loadScriptOnce('js/learning-stats.js').then(function () {
    if (typeof LearningStats === 'undefined') throw new Error('统计模块未注册');
    return LearningStats;
  }).catch(function (err) {
    _kmStatsLib = null;                       // 允许离线恢复后重试
    throw new Error('统计模块加载失败：' + (err && err.message ? err.message : '网络不可用'));
  });
  return _kmStatsLib;
}

// 内容元数据快照：只放已经加载到内存的类型；没加载的类型由模块标为"元数据未知"
function kmStatsContent() {
  const content = {};
  content.post = {};
  getAllPosts().forEach(function (p) { content.post[p.id] = { title: p.title, tags: p.tags }; });
  if (typeof PROJECTS !== 'undefined') {
    content.project = {};
    PROJECTS.forEach(function (p) { content.project[p.id] = { title: p.name, tags: p.tags, tech: p.tech }; });
  }
  if (dataReady('courses')) {
    content.course = {};
    COURSES.forEach(function (c) { content.course[c.id] = { title: c.name, category: c.category }; });
  }
  if (dataReady('papers')) {
    const papers = {};
    PAPERS.forEach(function (p) {
      papers[p.id] = { title: p.title, category: p.category, collections: p.collections };
    });
    content.paper = papers;
    content.material = papers;
  }
  if (dataReady('codefiles')) {
    content.lib = {};
    CODE_LIBS.forEach(function (l) { content.lib[l.id] = { title: l.name, category: l.category }; });
  }
  return content;
}

// 只为"确实有记录"的内容类型补元数据，避免打开统计页就下载全部数据脚本
function kmStatsPrepare(records) {
  const types = {};
  (records || []).forEach(function (r) { if (r && r.type) types[r.type] = true; });
  const need = [];
  if (types.course && !dataReady('courses')) need.push('courses');
  if ((types.paper || types.material) && !dataReady('papers')) need.push('papers');
  if (types.lib && !dataReady('codefiles')) need.push('codefiles');
  if (!need.length) return Promise.resolve();
  return Promise.all(need.map(function (k) {
    return loadData(k).catch(function () { return null; });
  }));
}

/**
 * 9F 可复用的只读聚合接口。
 * 返回 { ok, summary, continueItems, status, complete }；失败时 reject（不返回上一次结果）。
 */
function kmLearningAnalytics() {
  if (!kmAvailable()) return Promise.reject(new Error('本地知识库不可用'));
  // snapshot() 会把"本次读取是否完整"跟随结果返回，避免读失败时把缓存当成最新统计
  const read = (typeof Knowledge.snapshot === 'function')
    ? Knowledge.snapshot()
    : Knowledge.list({}).then(function (rows) {
      return { rows: rows, complete: true, source: 'database', warning: '' };
    });
  return Promise.all([read, Knowledge.categories(), Knowledge.list({ flag: 'continue', limit: 6 })])
    .then(function (res) {
      const snap = res[0] || {};
      const records = snap.rows || [];
      const categories = res[1] || [];
      const cont = res[2] || [];
      if (snap.source === 'cache' && !snap.complete) {
        throw new Error(snap.warning || '读取本地数据库失败');
      }
      return kmStatsPrepare(records).then(kmLoadStatsModule).then(function (LS) {
        const summary = LS.summarize({
          records: records,
          categories: categories,
          content: kmStatsContent(),
          now: Date.now()
        });
        return {
          ok: true,
          summary: summary,
          continueItems: cont,
          status: Knowledge.status(),
          complete: snap.complete !== false,
          warning: snap.warning || ''
        };
      });
    });
}

function kmBarHtml(items, total, emptyText) {
  const rows = (items || []).filter(function (it) { return it && it.count > 0; });
  if (!rows.length) return '<div class="km-an-empty">' + escapeHtml(emptyText) + '</div>';
  const max = rows.reduce(function (m, it) { return Math.max(m, it.count); }, 0) || 1;
  return '<ul class="km-bars">' + rows.map(function (it) {
    const label = it.label || it.name || KM_LABELS[it.type] || it.type || it.key || '';
    const pct = total ? Math.round((it.count / total) * 1000) / 10 : 0;
    const width = Math.max(3, Math.round((it.count / max) * 100));
    return '<li class="km-bar-row">' +
      '<span class="km-bar-label">' + escapeHtml(label) + '</span>' +
      '<span class="km-bar-track" aria-hidden="true"><span class="km-bar-fill" style="width:' + width + '%"></span></span>' +
      '<span class="km-bar-value">' + it.count + (total ? ' · ' + pct + '%' : '') + '</span>' +
      '</li>';
  }).join('') + '</ul>';
}

function kmStatsRecentHtml(recent) {
  if (!recent || !recent.length) return '<div class="km-an-empty">还没有浏览记录。</div>';
  return '<ul class="km-an-rows">' + recent.map(function (r) {
    const typeLabel = KM_LABELS[r.type] || r.type;
    const meta = [typeLabel];
    if (r.type === 'post') meta.push('进度 ' + Math.round((r.progress || 0) * 100) + '%');
    if (r.readState === 'done') meta.push('已完成');
    else if (r.readState === 'reading') meta.push('阅读中');
    if (r.lastSeenAt) meta.push(Knowledge.relativeTime(r.lastSeenAt));
    const title = r.title || r.refId;
    if (r.metaState === 'missing') {
      return '<li class="km-an-row km-an-row-broken">' +
        '<span class="km-an-row-title">' + escapeHtml(title) + '</span>' +
        '<span class="km-an-row-meta">' + escapeHtml(meta.join(' · ')) + ' · 内容已删除</span></li>';
    }
    return '<li class="km-an-row"><a class="km-an-row-link" href="' +
      escapeHtml(kmHrefFor(r.type, r.refId)) + '">' +
      '<span class="km-an-row-title">' + escapeHtml(title) + '</span>' +
      '<span class="km-an-row-meta">' + escapeHtml(meta.join(' · ')) + '</span></a></li>';
  }).join('') + '</ul>';
}

function kmStatsContinueHtml(items) {
  if (!items || !items.length) {
    return '<div class="km-an-empty">没有读了一半的文章。<a href="#/knowledge?tab=continue">打开继续阅读</a></div>';
  }
  return '<ul class="km-an-rows">' + items.map(function (rec) {
    return '<li class="km-an-row">' +
      '<span class="km-an-row-link">' +
      '<span class="km-an-row-title">' + escapeHtml(rec.title || rec.refId) + '</span>' +
      '<span class="km-an-row-meta">进度 ' + Math.round((rec.progress || 0) * 100) + '%' +
      (rec.lastSeenAt ? ' · ' + escapeHtml(Knowledge.relativeTime(rec.lastSeenAt)) : '') + '</span></span>' +
      '<button type="button" class="km-row-btn km-row-primary" data-km-resume="' +
      escapeHtml(rec.key) + '">继续阅读</button></li>';
  }).join('') + '</ul>';
}

function kmStatsScopeHtml(r) {
  const s = r.summary;
  const st = r.status || {};
  const rows = [];
  const degraded = !!st.degraded;
  const mig = st.migration || {};
  // 不能写死版本号：未来版本库要如实说明"检测到更高版本"
  const dbVersionText = mig.future
    ? '检测到版本 ' + (mig.from || '?') + '，高于当前支持的 ' + Knowledge.SCHEMA_VERSION
    : '数据版本 ' + (mig.to || Knowledge.SCHEMA_VERSION);
  rows.push(['数据来源', degraded
    ? '内存降级（本地数据库不可用，统计只反映本次会话）'
    : '本机 IndexedDB（blog-knowledge，' + dbVersionText + '）']);
  rows.push(['记录范围', s.totals.records + ' 条去重记录（读取 ' + s.totals.rawRecords + ' 条，合并重复 ' +
    s.totals.duplicates + ' 条）']);
  rows.push(['已浏览口径', 'lastSeenAt > 0，按 type:refId 去重；清理过历史的条目不在此列']);
  rows.push(['已完成口径', 'readState = done（人工 ' + s.completion.doneManual + ' 条 / 自动阈值 ' +
    s.completion.doneAuto + ' 条）；进度 100% 不单独算作已完成']);
  rows.push(['完成率分母', '已浏览文章 ' + s.completion.viewed + ' 篇（课程、项目等没有可靠阅读进度，不计入）']);
  rows.push(['收藏 / 待读', '两个数字可以重叠：' + s.totals.favLater + ' 条同时属于两者，不能相加当作唯一内容数']);
  rows.push(['技术方向', '只按内容自带标签/分类/技术栈归类，不看标题；一条内容可属于多个方向，' +
    '方向计数合计 ' + s.directionTotals.assignments + ' 可大于唯一内容 ' + s.directionTotals.uniqueContent]);
  if (s.quality.missing) rows.push(['失效内容', s.quality.missing + ' 条记录指向的内容已删除或改名，已按"内容已删除"标注']);
  if (s.quality.unknownMeta) rows.push(['元数据缺失', s.quality.unknownMeta + ' 条记录的类型元数据未加载，方向计入"未分类"']);
  if (s.quality.unknownFavCategory) rows.push(['未知分类', s.quality.unknownFavCategory + ' 条收藏指向已删除的分类，已归入"未知分类"']);
  if (mig && !mig.ok) {
    rows.push(['只读限制', (mig.future ? '本地数据来自更新版本' : '本地数据迁移未完成') +
      '（' + (mig.reason || '未知原因') + '）：统计仍可只读，收藏、待读与阅读进度的写入已停用']);
  }
  const list = rows.map(function (pair) {
    return '<dt>' + escapeHtml(pair[0]) + '</dt><dd>' + escapeHtml(pair[1]) + '</dd>';
  }).join('');
  const unsupported = (s.unsupported || []).map(function (u) {
    return '<li><b>' + escapeHtml(u.label) + '</b>：' + escapeHtml(u.reason) + '</li>';
  }).join('');
  return '<dl class="km-an-scope">' + list + '</dl>' +
    '<h3 class="km-an-subtitle">本站不提供的统计</h3>' +
    '<ul class="km-an-unsupported">' + unsupported + '</ul>';
}

function kmStatsHtml(r) {
  const s = r.summary;
  const t = s.totals;
  const ratePct = Math.round((s.completion.rate || 0) * 100);
  const empty = t.records === 0;
  const lead = empty
    ? '本地还没有任何知识记录。浏览文章、收藏或加入待读后，这里会自动出现统计。'
    : '统计基于本机 ' + t.records + ' 条记录，只读计算，不会写库或上传。';
  const card = function (href, value, label, hint) {
    return '<a class="km-metric" href="' + escapeHtml(href) + '">' +
      '<span class="km-metric-value">' + escapeHtml(String(value)) + '</span>' +
      '<span class="km-metric-label">' + escapeHtml(label) + '</span>' +
      '<span class="km-metric-hint">' + escapeHtml(hint) + '</span></a>';
  };
  return '<div class="km-an" data-km-an="1">' +
    '<p class="km-an-lead" role="note">' + escapeHtml(lead) + '</p>' +

    '<section class="km-an-block" aria-labelledby="kmAnOverview">' +
    '  <h2 class="km-an-title" id="kmAnOverview">总览</h2>' +
    '  <div class="km-metric-grid">' +
    card('#/knowledge?tab=history', t.viewed, '已浏览内容', '去重后的不同内容') +
    card('#/knowledge?tab=favorites', t.fav, '收藏', '点开查看收藏列表') +
    card('#/knowledge?tab=readlater', t.later, '待读', '点开查看待读清单') +
    card('#/knowledge?tab=continue', t.reading, '阅读中', '未读完的文章') +
    card('#/knowledge?tab=history&state=done', t.done, '已完成', '按已读状态统计') +
    '<div class="km-metric km-metric-static"><span class="km-metric-value">' + ratePct + '%</span>' +
    '<span class="km-metric-label">文章完成率</span>' +
    '<span class="km-metric-hint">' + s.completion.done + ' / ' + s.completion.viewed + ' 篇已浏览文章</span></div>' +
    '  </div>' +
    '  <p class="km-an-note">收藏与待读可以重叠：' + t.favLater + ' 条同时属于两者，两个数字不能相加当作唯一内容数。' +
    (t.silent ? ' 另有 ' + t.silent + ' 条只有个人状态、没有浏览记录（例如在列表里直接收藏）。' : '') +
    '</p>' +
    '</section>' +

    '<section class="km-an-block" aria-labelledby="kmAnTypes">' +
    '  <h2 class="km-an-title" id="kmAnTypes">内容类型分布</h2>' +
    '  <p class="km-an-hint">全部本地记录按内容类型统计。</p>' +
    kmBarHtml(s.types, t.records, empty ? '还没有内容记录。' : '暂无可统计的类型。') +
    '</section>' +

    '<section class="km-an-block" aria-labelledby="kmAnDirections">' +
    '  <h2 class="km-an-title" id="kmAnDirections">技术方向分布</h2>' +
    '  <p class="km-an-hint">按内容自带的标签、分类与技术栈归类；一条内容可属于多个方向。</p>' +
    kmBarHtml(s.directions, s.directionTotals.assignments,
      '暂时没有可归类的技术方向（元数据缺失或内容未分类）。') +
    '</section>' +

    '<section class="km-an-block" aria-labelledby="kmAnRecentDirs">' +
    '  <h2 class="km-an-title" id="kmAnRecentDirs">最近接触的技术方向</h2>' +
    '  <p class="km-an-hint">最近 ' + s.recentDirections.windowDays + ' 天浏览过的内容（' +
    s.recentDirections.uniqueContent + ' 条）按方向统计。</p>' +
    kmBarHtml(s.recentDirections.directions, s.recentDirections.assignments,
      '最近 ' + s.recentDirections.windowDays + ' 天没有浏览记录。') +
    '</section>' +

    '<section class="km-an-block" aria-labelledby="kmAnCategories">' +
    '  <h2 class="km-an-title" id="kmAnCategories">收藏分类</h2>' +
    '  <p class="km-an-hint">当前收藏归属（合计 ' + s.favTotal + ' 条）。</p>' +
    kmBarHtml(s.favCategories, s.favTotal, '还没有收藏。') +
    '</section>' +

    '<section class="km-an-block" aria-labelledby="kmAnRecent">' +
    '  <h2 class="km-an-title" id="kmAnRecent">最近浏览</h2>' +
    '  <p class="km-an-hint">按最近浏览时间排序，最多显示 ' + s.recent.length + ' / ' + s.recentTotal + ' 条。</p>' +
    kmStatsRecentHtml(s.recent) +
    '</section>' +

    '<section class="km-an-block" aria-labelledby="kmAnContinue">' +
    '  <h2 class="km-an-title" id="kmAnContinue">继续阅读</h2>' +
    '  <p class="km-an-hint">沿用知识库现有的进度恢复规则（文章进度 5%–95%）。</p>' +
    kmStatsContinueHtml(r.continueItems) +
    '</section>' +

    '<section class="km-an-block" aria-labelledby="kmAnScope">' +
    '  <h2 class="km-an-title" id="kmAnScope">数据范围与统计说明</h2>' +
    kmStatsScopeHtml(r) +
    '</section>' +
    '</div>';
}

function fillKnowledgeStats() {
  const host = document.getElementById('kmList');
  const statsLine = document.getElementById('kmStats');
  if (!host) return;
  const gen = ++_kmStatsGen;
  const rendered = host.getAttribute('data-km-an') === '1';
  host.setAttribute('aria-busy', 'true');
  // 首次进入给加载态；后续数据变化只原地替换，避免闪烁
  if (!rendered) {
    host.innerHTML = '<div class="km-loading" role="status">正在计算学习统计…</div>';
    if (statsLine) statsLine.textContent = '正在计算本地统计…';
  }
  kmLearningAnalytics().then(function (r) {
    // 旧请求或已离开路由：一律丢弃，不覆盖新数据
    if (gen !== _kmStatsGen || !kmStatsRouteActive()) return;
    host.removeAttribute('aria-busy');
    host.setAttribute('data-km-an', '1');
    host.innerHTML = kmStatsHtml(r);
    if (statsLine) {
      statsLine.textContent = '统计基于本机 ' + r.summary.totals.records + ' 条记录（只读）' +
        (r.status && r.status.degraded ? ' · 本地存储不可用，仅本次会话' : '');
    }
  }).catch(function (err) {
    if (gen !== _kmStatsGen || !kmStatsRouteActive()) return;
    host.removeAttribute('aria-busy');
    host.removeAttribute('data-km-an');            // 失败后不留旧结果，也不假装是最新
    host.innerHTML = '<div class="km-an-error" role="alert">' +
      '<p>统计读取失败，已停止显示上一次的结果。</p>' +
      '<p class="km-an-note">原因：' + escapeHtml(err && err.message ? err.message : '未知错误') + '</p>' +
      '<button type="button" class="km-row-btn" id="kmAnRetry">重试</button></div>';
    if (statsLine) statsLine.textContent = '统计读取失败';
  });
}

// 当前可见 + 已选中的 key（任何批量操作都只认这个集合）
function kmSelectedKeys() {
  const out = [];
  document.querySelectorAll('#kmList [data-km-select]').forEach(function (input) {
    const key = input.getAttribute('data-km-select');
    if (_kmSel.has(key)) out.push(key);
  });
  return out;
}

function kmRunBulk(action) {
  const keys = kmSelectedKeys();
  if (!keys.length) { Knowledge.toast('先选择要操作的条目', 'error'); return; }
  if (action === 'history-clear') {
    const ok = window.confirm('将清理所选 ' + keys.length + ' 条浏览历史。\n' +
      '收藏、待读与阅读状态会保留；仅剩历史记录且没有其他个人状态的项目会被删除。是否继续？');
    if (!ok) return;
  }
  const opts = {};
  if (action === 'cat') {
    const sel = document.getElementById('kmBulkCat');
    opts.catId = sel ? sel.value : 'default';
  }
  Knowledge.bulk(keys, action, opts).then(function (r) {
    if (!r || r.ok === false) {
      Knowledge.toast((r && r.reason) || '批量操作失败', 'error');
      return;
    }
    Knowledge.toast('已处理 ' + (r.changed || 0) + ' 项' + (r.deleted ? '（删除 ' + r.deleted + ' 条空记录）' : ''),
      'success');
    _kmSel.clear();
    fillKnowledgeTab(kmTabFromHash(location.hash));
  });
}

function kmHandleRowAction(btn) {
  const key = btn.getAttribute('data-km-key') || btn.getAttribute('data-km-resume');
  const parsed = Knowledge.splitKey(key);
  if (!parsed) return;
  const remove = btn.getAttribute('data-km-remove');
  if (remove === 'fav' || remove === 'later') {
    Knowledge.setFlag(parsed.type, parsed.refId, remove, false).then(function (rec) {
      if (!rec) return Knowledge.toast(kmWriteFailText('保存失败，请稍后重试'), 'error');
      fillKnowledgeTab(kmTabFromHash(location.hash));
    });
    return;
  }
  if (remove === 'history') {
    Knowledge.clearHistory(key).then(function (rec) {
      if (!rec && Knowledge.writeBlockedReason && Knowledge.writeBlockedReason()) {
        return Knowledge.toast(kmWriteFailText('清理失败'), 'error');
      }
      fillKnowledgeTab('history');
    });
    return;
  }
  if (remove === 'record') {
    Knowledge.remove(key).then(function (r) {
      if (r && r.ok === false) return Knowledge.toast(kmWriteFailText('删除失败'), 'error');
      fillKnowledgeTab(kmTabFromHash(location.hash));
    });
    return;
  }
  if (btn.hasAttribute('data-km-resume')) {
    // M3C3-R：不使用旧 DOM 上的 data-km-progress 兜底；只按当前有效 reading 记录写入续读位置，
    // 当前状态无效时清理过期续读意图并正常进入文章。
    const progress = kmResumeProgress(parsed.type, parsed.refId);
    try {
      if (progress == null) sessionStorage.removeItem('blog.km.resume');
      else sessionStorage.setItem('blog.km.resume', JSON.stringify({ key: key, progress: progress }));
    } catch (e) { /* 隐私模式忽略 */ }
    location.hash = kmHrefFor(parsed.type, parsed.refId);
  }
}

function kmMaybeResume(type, refId) {
  if (type !== 'post') return;
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem('blog.km.resume') || 'null'); } catch (e) { pending = null; }
  if (!pending || pending.key !== 'post:' + refId) return;
  try { sessionStorage.removeItem('blog.km.resume'); } catch (e) { /* 忽略 */ }
  // M3C3-R：续读必须以当前有效阅读记录为依据；记录不存在/状态不可用/非 reading/进度越界时取消。
  if (kmResumeProgress('post', refId) == null) return;
  // 绑定本次路由生命周期与目标文章：路由切走 / 换成另一篇时立即放弃，
  // 用"内容挂载完成"的状态条件轮询代替固定 sleep。
  const token = _routeToken;
  const target = 'post:' + refId;
  let tries = 0;
  (function attempt() {
    if (tries++ > 24) return;
    if (_routeToken !== token || _kmActiveKey !== target || kmPostIdFromHash() !== refId) return;
    // 等待期间记录可能被删除、标记未读/已完成或更新进度：每次轮询都按当前记录重新确认。
    // 取消续读时不滚动，也不出现成功提示。
    const progress = kmResumeProgress('post', refId);
    if (progress == null) return;
    const s = _readingState;
    if (!s || !s.body || !s.body.isConnected || s.body !== document.querySelector('.article-detail-body') || !s.bodyHeight) {
      setTimeout(attempt, 50);
      return;
    }
    // 正文挂载完成、真正滚动之前再次校验 route token / 文章 ID / 阅读状态与最新有效进度。
    if (_routeToken !== token || _kmActiveKey !== target || kmPostIdFromHash() !== refId) return;
    const latest = kmResumeProgress('post', refId);
    if (latest == null) return;
    const span = Math.max(0, s.bodyHeight - window.innerHeight);
    window.scrollTo(0, Math.max(0, s.bodyTop + span * latest));
    Knowledge.toast('已恢复到上次阅读位置', 'info');
  })();
}

function kmMount(hash) {
  _kmActiveKey = null;
  if (!kmAvailable()) return;
  const mPost = /^\/post\/(.+)$/.exec(hash);
  const mCourse = /^\/course\/(.+)$/.exec(hash);
  if (mPost && document.querySelector('.article-detail-body')) {
    let id = mPost[1];
    try { id = decodeURIComponent(id); } catch (e) { /* 保持原值 */ }
    const post = getAllPostById(id);
    if (!post) return;
    _kmActiveKey = 'post:' + id;
    Knowledge.recordView('post', id, { title: post.title });
    kmInjectBar('post', id, post.title);
    kmMaybeResume('post', id);
    return;
  }
  if (mCourse && document.querySelector('.course-detail')) {
    let cid = mCourse[1];
    try { cid = decodeURIComponent(cid); } catch (e) { /* 保持原值 */ }
    const course = (typeof COURSES !== 'undefined' ? COURSES : []).find(c => c.id === cid);
    if (!course) return;
    _kmActiveKey = 'course:' + cid;
    Knowledge.recordView('course', cid, { title: course.name });
    kmInjectBar('course', cid, course.name);
    return;
  }
  // Batch 9D：项目详情也有收藏/待读与历史，但不伪造阅读进度（项目不是长文阅读场景）
  const mProject = /^\/project\/(.+)$/.exec(hash);
  if (mProject && document.querySelector('.project-detail')) {
    let pid = mProject[1];
    try { pid = decodeURIComponent(pid); } catch (e) { /* 保持原值 */ }
    const proj = (typeof PROJECTS !== 'undefined' ? PROJECTS : []).find(p => p.id === pid);
    if (!proj) return;
    _kmActiveKey = 'project:' + pid;
    Knowledge.recordView('project', pid, { title: proj.name });
    kmInjectBar('project', pid, proj.name);
  }
}

// ============================================
// Batch 9B-1：相关阅读（可解释推荐）
// ============================================
// 算法本身在 js/related.js（纯函数，可在 node 里单测）；这里只负责
// "收集当前已加载的元数据 → 调算法 → 转义渲染"。
// 计算时机只有两处：路由挂载、元数据补齐后各一次，不监听滚动/DOM 变动。
const RELATED_LIMIT = 5;

function relatedSlotHtml(type, refId) {
  return '<section class="related-reading" data-related="' + escapeHtml(type + ':' + refId) +
    '" aria-label="相关阅读" hidden></section>';
}

// 推荐输入：只用已经加载的元数据。没加载的类型不参与，也不为此额外阻塞正文。
function relatedItems() {
  const items = [];
  try {
    getAllPosts().forEach(function (p) {
      items.push({
        type: 'post', refId: p.id, title: p.title, tags: p.tags || [],
        series: p.series || '', text: p.excerpt || ''
      });
    });
  } catch (e) { /* 文章元数据必到，异常时退化为空 */ }
  if (typeof COURSES !== 'undefined') {
    COURSES.forEach(function (c) {
      items.push({
        type: 'course', refId: c.id, title: c.name,
        category: c.category || '', text: c.description || ''
      });
    });
  }
  if (typeof PAPERS !== 'undefined') {
    PAPERS.forEach(function (p) {
      items.push({
        type: 'paper', refId: p.id, title: p.title, tags: p.collections || [],
        category: p.category || '', text: p.abstract || ''
      });
    });
  }
  if (typeof LEARNING_MATERIALS !== 'undefined') {
    LEARNING_MATERIALS.forEach(function (m) {
      items.push({
        type: 'material', refId: m.id, title: m.name,
        category: m.category || '', text: m.subcategory || ''
      });
    });
  }
  if (typeof CODE_LIBS !== 'undefined') {
    CODE_LIBS.forEach(function (l) {
      items.push({
        type: 'lib', refId: l.id, title: l.name,
        category: l.category || '', text: l.description || ''
      });
    });
  }
  // Batch 9D：项目作为候选（technologies 当技术栈，tags 当标签；示例身份随结果透出）
  if (typeof PROJECTS !== 'undefined') {
    PROJECTS.forEach(function (p) {
      items.push({
        type: 'project', refId: p.id, title: p.name,
        tags: p.tags || [], tech: p.tech || [],
        text: [p.description, (p.highlights || []).join(' ')].filter(Boolean).join(' '),
        example: !!p.example
      });
    });
  }
  return items;
}

// 显式关联只在"正文已经在内存里"时才抽取：文章正文 / 课程笔记，都是当前页已加载的内容
function relatedSourceText(type, refId) {
  try {
    if (type === 'post') {
      const post = getAllPostById(refId);
      return cachedPostContent(post) || '';
    }
    if (type === 'course') {
      const entry = (typeof COURSE_NOTES !== 'undefined') ? COURSE_NOTES[refId] : null;
      return entry && entry.notes ? entry.notes : '';
    }
    if (type === 'project') {
      const p = (typeof PROJECTS !== 'undefined' ? PROJECTS : []).find(function (x) { return x.id === refId; });
      if (!p) return '';
      // 项目文本都是纯文本字段，拼接后仅用于抽取其中的站内链接
      return [p.description, (p.highlights || []).join(' '), p.background, p.architecture]
        .filter(Boolean).join('\n');
    }
  } catch (e) { /* 忽略：没有正文就没有显式关联 */ }
  return '';
}

// 显式关联 = 数据里声明的 relatedKeys ∪ 文本中真实存在的站内链接
function relatedExplicitKeys(type, refId) {
  const keys = [];
  if (type === 'project') {
    const p = (typeof PROJECTS !== 'undefined' ? PROJECTS : []).find(function (x) { return x.id === refId; });
    if (p && Array.isArray(p.relatedKeys)) {
      p.relatedKeys.forEach(function (k) {
        if (typeof k === 'string' && k.indexOf(':') > 0) keys.push(k);
      });
    }
  }
  Related.extractLinks(relatedSourceText(type, refId)).forEach(function (x) { keys.push(x.key); });
  return keys;
}

function relatedCardHtml(item) {
  const reason = Related.formatReasons(item.reasons, 2);
  return '<li class="related-reading-item">' +
    '<article class="related-card" data-href="' + escapeHtml(item.href) + '">' +
    '<a class="related-card-title" href="' + escapeHtml(item.href) + '">' +
    escapeHtml(item.title) + '</a>' +
    '<span class="related-card-meta">' +
    '<span class="related-type">' + escapeHtml(Related.typeLabel(item.type)) + '</span>' +
    (item.example ? '<span class="project-demo-badge">示例</span>' : '') +
    (reason ? '<span class="related-reason">' + escapeHtml(reason) + '</span>' : '') +
    '</span>' +
    '</article></li>';
}

function relatedSectionHtml(list) {
  return '<h2 class="related-reading-title">🔗 相关阅读</h2>' +
    '<p class="related-reading-hint">依据标签、系列、分类与正文内链计算，理由见每项标题下方</p>' +
    '<ul class="related-reading-list">' + list.map(relatedCardHtml).join('') + '</ul>';
}

let _relatedIndexCache = { sig: '', index: null };

function relatedItemsSignature(items) {
  let h = 2166136261;
  const feed = function (s) {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    feed(String(it.type || '') + '\u0001' + String(it.refId || '') + '\u0001' +
      String(it.title || '') + '\u0001' + (Array.isArray(it.tags) ? it.tags.join(',') : '') + '\u0001' +
      String(it.category || '') + '\u0001' + String(it.series || '') + '\u0001' +
      (Array.isArray(it.tech) ? it.tech.join(',') : '') + '\u0001' + String(it.text || '') + '\u0001' +
      (it.example ? '1' : '0') + '\u0002');
  }
  return items.length + ':' + (h >>> 0).toString(36);
}

function relatedIndexFor(items) {
  const sig = relatedItemsSignature(items);
  if (_relatedIndexCache.sig === sig && _relatedIndexCache.index) return _relatedIndexCache.index;
  const index = Related.buildIndex(items);
  _relatedIndexCache = { sig: sig, index: index };
  return index;
}

function relatedPaint(slot, key, token, explicit) {
  if (!slot || !slot.isConnected) return;
  if (token !== _routeToken) return;                       // 路由已切走：不覆盖新页面
  if (slot.getAttribute('data-related') !== key) return;   // 已不是同一个源内容
  let list = [];
  try {
    const index = relatedIndexFor(relatedItems());
    list = Related.recommend(index, key, { explicit: explicit, limit: RELATED_LIMIT });
  } catch (e) {
    console.warn('相关阅读计算失败:', e && e.message);
    list = [];
  }
  if (!list.length) {                 // 无有效关联：整块隐藏，不占位也不留空框
    slot.hidden = true;
    slot.innerHTML = '';
    slot.removeAttribute('data-related-filled');
    return;
  }
  slot.innerHTML = relatedSectionHtml(list);
  slot.hidden = false;
  slot.setAttribute('data-related-filled', '1');
}

function relatedApply(hash) {
  const slot = document.querySelector('[data-related]');
  if (!slot) return;                                        // 首页等无挂载点：不触发按需模块
  // 模块已就绪时保持原来的同步填充；首次访问按需加载 related/projects，失败不影响阅读
  if (typeof Related !== 'undefined' && typeof PROJECTS !== 'undefined') {
    relatedApplyReady(hash);
    return;
  }
  const token = _routeToken;
  Promise.all([loadRelated(), loadProjects()]).then(function (res) {
    if (token !== _routeToken) return;
    if (!res[0] || typeof Related === 'undefined') return;
    relatedApplyReady(hash, token);
  });
}

function relatedApplyReady(hash, expectedToken) {
  if (typeof Related === 'undefined') return;              // 模块缺失：不影响阅读
  const slot = document.querySelector('[data-related]');
  if (!slot) return;
  if (expectedToken != null && expectedToken !== _routeToken) return;
  const key = slot.getAttribute('data-related');
  const parsed = Related.splitId(key);
  if (!parsed) { slot.remove(); return; }
  const token = _routeToken;
  const explicit = relatedExplicitKeys(parsed.type, parsed.refId);

  relatedPaint(slot, key, token, explicit);

  // 文章页首次访问时课程元数据还没加载：空闲补齐后再算一次（不阻塞正文）。
  // 代码库元数据只在正文确实链接了代码库时才补（380KB，按需）。
  const needCourses = !dataReady('courses');
  const needLibs = explicit.some(function (k) { return k.indexOf('lib:') === 0; }) &&
    !dataReady('codefiles');
  if (!needCourses && !needLibs) return;
  const redo = function () {
    if (token !== _routeToken) return;
    relatedPaint(slot, key, token, explicit);
  };
  if (needCourses) loadData('courses').then(redo);
  if (needLibs) loadData('codefiles').then(redo);
}

// 个人操作：捕获阶段拦截，避免触发卡片本身的导航
document.addEventListener('click', function (e) {
  const rowBtn = e.target && e.target.closest ? e.target.closest('[data-km-remove], [data-km-resume]') : null;
  if (rowBtn) {
    e.preventDefault();
    e.stopPropagation();
    kmHandleRowAction(rowBtn);
    return;
  }
  const toggle = e.target && e.target.closest ? e.target.closest('[data-km-toggle]') : null;
  if (!toggle || !kmAvailable()) return;
  e.preventDefault();
  e.stopPropagation();
  const type = toggle.getAttribute('data-km-type');
  const id = toggle.getAttribute('data-km-id');
  const flag = toggle.getAttribute('data-km-toggle');
  const title = toggle.getAttribute('data-km-title') || kmTitleOf(type, id);
  Knowledge.toggleFlag(type, id, flag, { title: title }).then(function (rec) {
    if (!rec) {
      // 写入被闸门拦下时给出真实原因（迁移失败/未来版本），而不是笼统的"保存失败"
      Knowledge.toast(kmWriteFailText('保存失败，请稍后重试'), 'error');
      return;
    }
    kmRefreshButtons(type, id);
    if (Knowledge.status().degraded) {
      Knowledge.toast('本地存储不可用：本次更改仅本会话生效，未永久保存', 'error');
    }
  });
}, true);

document.addEventListener('click', function (e) {
  const btn = e.target && e.target.closest ? e.target.closest('#kmExport') : null;
  if (!btn) return;
  e.preventDefault();
  if (!kmAvailable()) return;
  Knowledge.exportData().then(function (data) {
    const text = JSON.stringify(data, null, 2) + '\n';
    const d = new Date();
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    const name = 'knowledge-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.json';
    if (typeof window.__downloadText === 'function') window.__downloadText(text, name);
    else downloadText(text, name);
    if (data.complete === false) {
      Knowledge.toast('已导出 ' + data.records.length + ' 条，但内容不完整：' +
        (data.warning || '仅包含当前可用数据'), 'error');
    } else {
      Knowledge.toast('已导出 ' + data.records.length + ' 条记录', 'success');
    }
  }).catch(function () { Knowledge.toast('导出失败', 'error'); });
}, true);

// ============================================
// Batch 9A-2：知识页交互（分类 / 批量 / 导入）
// ============================================
function kmModalHost() {
  let host = document.getElementById('kmModalHost');
  if (!host) {
    host = document.createElement('div');
    host.id = 'kmModalHost';
    host.className = 'km-modal-host';
    document.body.appendChild(host);
  }
  return host;
}

let _kmModalReturn = null;

function kmCloseModal() {
  const host = document.getElementById('kmModalHost');
  if (host) { host.innerHTML = ''; host.hidden = true; }
  if (_kmModalReturn && _kmModalReturn.focus) { try { _kmModalReturn.focus(); } catch (e) { } }
  _kmModalReturn = null;
}

function kmOpenModal(title, bodyHtml, width) {
  _kmModalReturn = document.activeElement;
  const host = kmModalHost();
  host.hidden = false;
  host.innerHTML = '<div class="km-modal-backdrop" data-km-modal-close="1"></div>' +
    '<div class="km-modal' + (width ? ' ' + width : '') + '" role="dialog" aria-modal="true" aria-label="' +
    escapeHtml(title) + '">' +
    '<div class="km-modal-head"><h2 class="km-modal-title">' + escapeHtml(title) + '</h2>' +
    '<button type="button" class="km-modal-x" data-km-modal-close="1" aria-label="关闭">×</button></div>' +
    '<div class="km-modal-body">' + bodyHtml + '</div></div>';
  const first = host.querySelector('input, button, select, textarea');
  if (first) { try { first.focus(); } catch (e) { } }
}

function kmCatManagerHtml() {
  const rows = _kmCats.map(function (c) {
    return '<li class="km-cat-row" data-km-cat-row="' + escapeHtml(c.id) + '">' +
      '<input type="text" class="km-cat-input" value="' + escapeHtml(c.name) + '" maxlength="' +
      Knowledge.CAT_NAME_MAX + '" aria-label="分类名称">' +
      '<span class="km-cat-count">' + (c.system ? '不可删除' : '') + '</span>' +
      '<button type="button" class="km-row-btn" data-km-cat-save="' + escapeHtml(c.id) + '">重命名</button>' +
      '<button type="button" class="km-row-btn km-row-danger" data-km-cat-del="' + escapeHtml(c.id) + '"' +
      (c.system ? ' disabled' : '') + '>删除</button>' +
      '</li>';
  }).join('');
  return '<p class="km-modal-hint">删除分类时，该分类下的收藏会自动迁回「默认分类」，不会删除任何收藏。</p>' +
    '<ul class="km-cat-list">' + rows + '</ul>' +
    '<div class="km-cat-add">' +
    '<input type="text" id="kmCatNew" class="km-cat-input" placeholder="新分类名称" maxlength="' +
    Knowledge.CAT_NAME_MAX + '" aria-label="新分类名称">' +
    '<button type="button" class="km-row-btn km-row-primary" id="kmCatAdd">新建分类</button>' +
    '</div>' +
    '<p class="km-modal-msg" id="kmCatMsg" role="status" aria-live="polite"></p>';
}

function kmOpenCatManager() {
  kmOpenModal('管理收藏分类', kmCatManagerHtml());
  // 每次重新渲染后节点会被替换，所以这里按 id 现查，不缓存引用
  const say = function (text, bad) {
    const msg = document.getElementById('kmCatMsg');
    if (!msg) return;
    msg.textContent = text;
    msg.setAttribute('data-kind', bad ? 'error' : 'ok');
  };
  const host = document.getElementById('kmModalHost');
  const box = host.querySelector('.km-modal');
  if (box) box.addEventListener('click', function (e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const add = t.closest('#kmCatAdd');
    if (add) {
      const input = document.getElementById('kmCatNew');
      Knowledge.addCategory(input ? input.value : '').then(function (r) {
        if (!r.ok) return say(r.reason, true);
        return Knowledge.categories().then(function (list) {
          _kmCats = list;
          kmOpenCatManager();
          fillKnowledgeTab(kmTabFromHash(location.hash));
        });
      });
      return;
    }
    const save = t.closest('[data-km-cat-save]');
    if (save) {
      const id = save.getAttribute('data-km-cat-save');
      const row = host.querySelector('[data-km-cat-row="' + id.replace(/"/g, '\\"') + '"]');
      const input = row ? row.querySelector('input') : null;
      Knowledge.renameCategory(id, input ? input.value : '').then(function (r) {
        if (!r.ok) return say(r.reason, true);
        return Knowledge.categories().then(function (list) {
          _kmCats = list;
          kmOpenCatManager();
          fillKnowledgeTab(kmTabFromHash(location.hash));
        });
      });
      return;
    }
    const del = t.closest('[data-km-cat-del]');
    if (del) {
      const id = del.getAttribute('data-km-cat-del');
      const cat = _kmCats.filter(function (c) { return c.id === id; })[0];
      const ok = window.confirm('删除分类「' + (cat ? cat.name : id) + '」？\n该分类下的收藏会迁回默认分类，收藏本身不会删除。');
      if (!ok) return;
      Knowledge.removeCategory(id).then(function (r) {
        if (!r.ok) return say(r.reason, true);
        return Knowledge.categories().then(function (list) {
          _kmCats = list;
          if (_kmCat === id) _kmCat = 'all';
          kmOpenCatManager();
          fillKnowledgeTab(kmTabFromHash(location.hash));
        });
      });
    }
  });
}

// ---- 导入 ----
let _kmImportPayload = null;
let _kmImportPreview = null;

function kmImportHtml() {
  return '<p class="km-modal-hint">只接受本站导出的知识库 JSON（kind=knowledge）。导入前会完整校验，' +
    '校验失败不会写入任何数据。</p>' +
    '<div class="km-import-row"><input type="file" id="kmImportFile" accept="application/json,.json" ' +
    'aria-label="选择知识库 JSON 文件"></div>' +
    '<div id="kmImportReport" class="km-import-report" role="status" aria-live="polite"></div>';
}

function kmOpenImport() {
  _kmImportPayload = null;
  _kmImportPreview = null;
  kmOpenModal('导入知识库 JSON', kmImportHtml(), 'km-modal-wide');
  const host = document.getElementById('kmModalHost');
  const report = document.getElementById('kmImportReport');
  const file = document.getElementById('kmImportFile');
  const show = function (html) { if (report) report.innerHTML = html; };

  file.addEventListener('change', function () {
    const f = file.files && file.files[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { show('<p class="km-msg-bad">文件超过 2MB，已拒绝。</p>'); return; }
    const reader = new FileReader();
    reader.onerror = function () { show('<p class="km-msg-bad">读取文件失败。</p>'); };
    reader.onload = function () {
      let data;
      try { data = JSON.parse(String(reader.result)); }
      catch (e) { show('<p class="km-msg-bad">JSON 语法错误：' + escapeHtml(e.message) + '</p>'); return; }
      const v = Knowledge.validateImport(data, { bytes: f.size });
      if (!v.ok) {
        show('<p class="km-msg-bad">校验失败，未写入任何数据：</p><ul class="km-msg-list">' +
          v.errors.slice(0, 12).map(function (x) { return '<li>' + escapeHtml(x) + '</li>'; }).join('') + '</ul>');
        return;
      }
      _kmImportPayload = v.payload;
      Knowledge.previewImport(v.payload, {
        resolve: function (type, refId) { return kmResolve(type, refId).state !== 'missing'; }
      }).then(function (p) {
        _kmImportPreview = p;
        const rows = [
          ['文件记录数', p.total],
          ['可新增', p.incoming],
          ['已存在冲突（保留本地）', p.conflicts],
          ['失效内容（跳过）', p.stale],
          ['新增分类', p.newCategories],
          ['分类冲突（保留本地名称）', p.categoryConflicts]
        ];
        show('<table class="km-import-table"><tbody>' +
          rows.map(function (r) {
            return '<tr><th>' + escapeHtml(r[0]) + '</th><td>' + Number(r[1]) + '</td></tr>';
          }).join('') +
          '<tr><th>数据来源</th><td>' + escapeHtml(p.source || '未知') + ' / ' + escapeHtml(p.persistence || '未知') +
          (p.complete ? '（完整备份）' : '（不完整）') + '</td></tr>' +
          '</tbody></table>' +
          (p.canReplace
            ? '<label class="km-import-replace"><input type="checkbox" id="kmImportBackup"> 我已导出当前数据备份' +
            '<input type="checkbox" id="kmImportReplace"> 使用替换模式（先清空现有 ' +
            (await0(p)) + ' 条记录再写入，不可撤销）</label>'
            : '<p class="km-modal-hint">该文件不是完整备份，只能使用合并导入。</p>') +
          '<div class="km-import-actions">' +
          '<button type="button" class="km-row-btn" data-km-modal-close="1">取消</button>' +
          '<button type="button" class="km-row-btn km-row-primary" id="kmImportApply">确认导入（合并）</button>' +
          '</div>');
      }).catch(function (e) {
        show('<p class="km-msg-bad">预览失败：' + escapeHtml(e && e.message || e) + '</p>');
      });
    };
    reader.readAsText(f);
  });

  function await0(p) { return Number(p.conflicts) + Number(p.incoming); }

  const box = host.querySelector('.km-modal');
  if (box) box.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('#kmImportApply') : null;
    if (!btn || !_kmImportPayload) return;
    const replaceBox = document.getElementById('kmImportReplace');
    const backupBox = document.getElementById('kmImportBackup');
    const useReplace = !!(replaceBox && replaceBox.checked);
    if (useReplace && !(backupBox && backupBox.checked)) {
      show('<p class="km-msg-bad">替换前必须先勾选"我已导出当前数据备份"。</p>');
      return;
    }
    const opts = {
      mode: useReplace ? 'replace' : 'merge',
      confirm: useReplace ? true : undefined,
      expectToken: _kmImportPreview && _kmImportPreview.token,
      resolve: function (type, refId) { return kmResolve(type, refId).state !== 'missing'; }
    };
    Knowledge.applyImport(_kmImportPayload, opts).then(function (r) {
      if (!r.ok) {
        show('<p class="km-msg-bad">导入失败：' + escapeHtml(r.reason || '未知原因') + '</p>');
        return;
      }
      show('<p class="km-msg-ok">已' + (r.replaced ? '替换' : '合并') + '导入 ' + r.imported + ' 条记录' +
        (r.categories ? '，新增 ' + r.categories + ' 个分类' : '') + '。</p>');
      Knowledge.toast('导入完成：' + r.imported + ' 条', 'success');
      fillKnowledgeTab(kmTabFromHash(location.hash));
    }).catch(function (e) {
      show('<p class="km-msg-bad">导入异常：' + escapeHtml(e && e.message || e) + '</p>');
    });
  });
}

// 知识页交互统一委托（页面会整块重绘，所以不绑定在具体按钮上）
document.addEventListener('click', function (e) {
  const t = e.target;
  if (!t || !t.closest) return;
  if (t.closest('[data-km-modal-close]')) { e.preventDefault(); kmCloseModal(); return; }
  if (t.closest('#kmAnRetry')) { e.preventDefault(); fillKnowledgeStats(); return; }
  const toggle = t.closest('#kmBulkToggle');
  if (toggle) {
    e.preventDefault();
    _kmBulk = !_kmBulk;
    if (!_kmBulk) _kmSel.clear();
    fillKnowledgeTab(kmTabFromHash(location.hash));
    return;
  }
  const catFilter = t.closest('[data-km-cat-filter]');
  if (catFilter) {
    e.preventDefault();
    _kmCat = catFilter.getAttribute('data-km-cat-filter') || 'all';
    _kmSel.clear();                                  // 换分类时清空选择，避免跨分类误操作
    fillKnowledgeTab('favorites');
    return;
  }
  if (t.closest('#kmCatManage')) { e.preventDefault(); kmOpenCatManager(); return; }
  if (t.closest('#kmImportOpen')) { e.preventDefault(); kmOpenImport(); return; }
  const bulkBtn = t.closest('[data-km-bulk]');
  if (bulkBtn) {
    e.preventDefault();
    const action = bulkBtn.getAttribute('data-km-bulk');
    if (action === 'select-all') {
      document.querySelectorAll('#kmList [data-km-select]').forEach(function (input) {
        _kmSel.add(input.getAttribute('data-km-select'));
      });
      fillKnowledgeTab(kmTabFromHash(location.hash));
      return;
    }
    if (action === 'clear') {
      _kmSel.clear();
      fillKnowledgeTab(kmTabFromHash(location.hash));
      return;
    }
    kmRunBulk(action);
  }
});

document.addEventListener('change', function (e) {
  const t = e.target;
  if (!t || !t.closest) return;
  const box = t.closest('[data-km-select]');
  if (box) {
    const key = box.getAttribute('data-km-select');
    if (box.checked) _kmSel.add(key); else _kmSel.delete(key);
    const row = box.closest('.km-item');
    if (row) row.classList.toggle('km-item-selected', box.checked);
    kmRenderBulkBar(kmTabFromHash(location.hash), Array.from(document.querySelectorAll('#kmList [data-km-row]')).map(function (el) {
      return { key: el.getAttribute('data-km-row') };
    }));
    return;
  }
  const catSel = t.closest('[data-km-cat]');
  if (catSel) {
    const key = catSel.getAttribute('data-km-cat');
    Knowledge.assignCategory(key, catSel.value).then(function (r) {
      if (!r.ok) Knowledge.toast(r.reason || '移动失败', 'error');
      else Knowledge.toast('已移动分类', 'success');
      fillKnowledgeTab('favorites');
    });
  }
});

document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  const host = document.getElementById('kmModalHost');
  if (host && !host.hidden) { kmCloseModal(); }
});

// 初始化：空闲时装载数据层，避免阻塞首屏
function kmBoot() {
  if (!kmAvailable()) return;
  try {
    const app = document.getElementById('app');
    if (app && typeof MutationObserver === 'function') {
      const mo = new MutationObserver(function () { kmScheduleEnhance(); });
      mo.observe(app, { childList: true, subtree: true });
    }
    // 本地写入与远端通知都走 Knowledge.subscribe（emit 同时触发订阅与 DOM 事件，
    // 此处只订阅一次，避免同一变更触发两轮列表渲染）
    Knowledge.subscribe(function () { kmScheduleDataRefresh(); });
    document.addEventListener('knowledge:status', function () {
      kmSyncBanner();
      const st = Knowledge.status();
      if (st && st.degraded) Knowledge.toast('本地存储不可用：本次更改仅本会话生效', 'error');
      // Batch 9A-2 修订：迁移失败/未来版本必须让用户看见，不能静默当作成功
      if (st && st.migration && !st.migration.ok && !_kmMigrationWarned) {
        _kmMigrationWarned = true;
        Knowledge.toast(st.migration.reason || '本地数据迁移未完成', 'error');
      }
    });
    window.addEventListener('pagehide', function () {
      try { Knowledge.flushProgress(); } catch (e) { /* 忽略 */ }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        try { Knowledge.flushProgress(); } catch (e) { /* 忽略 */ }
      }
    });
    const start = function () {
      Knowledge.init().then(function () {
        kmScheduleEnhance();
        kmRefreshAll();
        kmRerenderIfKnowledge();
        const st = Knowledge.status();
        if (st && st.migration && !st.migration.ok && !_kmMigrationWarned) {
          _kmMigrationWarned = true;
          Knowledge.toast(st.migration.reason || '本地数据迁移未完成', 'error');
        }
      });
    };
    if (window.requestIdleCallback) requestIdleCallback(start, { timeout: 1500 });
    else setTimeout(start, 0);
  } catch (e) { /* 知识库初始化失败不影响站点 */ }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', kmBoot);
else setTimeout(kmBoot, 0);

// ============================================
// Router
// ============================================
async function router() {
  closeImageLightbox(true);      // 路由切换：立即关闭并清理查看器，不恢复旧页面焦点
  const token = ++_routeToken;
  // Batch 9B-2：离开图谱页立即清理 rAF / 定时器 / 监听器 / 拖动状态（幂等）
  if (window.GraphDemo && typeof window.GraphDemo.unmount === 'function') window.GraphDemo.unmount();
  // Batch 9C-2C：离开路径规划页同样清理回放定时器、事件监听与拖动状态（幂等）
  if (window.PathPlanningDemo && typeof window.PathPlanningDemo.unmount === 'function') window.PathPlanningDemo.unmount();
  // Batch 9C-2D：离开运动轨迹规划页清理回放动画帧（幂等）
  if (window.MotionProfileDemo && typeof window.MotionProfileDemo.unmount === 'function') window.MotionProfileDemo.unmount();
  // Batch 9C-2E：离开 AGV/RGV 调度页清理回放定时器（幂等）
  if (window.AgvSchedulingDemo && typeof window.AgvSchedulingDemo.unmount === 'function') window.AgvSchedulingDemo.unmount();
  // Batch 9C-2F：离开手眼标定页清理定时器与三维视图的指针/滚轮/键盘监听（幂等）
  if (window.HandEyeCalibrationDemo && typeof window.HandEyeCalibrationDemo.unmount === 'function') window.HandEyeCalibrationDemo.unmount();
  const hash = location.hash.slice(1) || '/';
  const app = document.getElementById('app');
  const searchBar = document.getElementById('searchBar');
  // 深链命中时要"落点即到位"，绝不能再用 scrollTo(0,0)：
  // CSS 的 scroll-behavior:smooth 会让回顶动画在随后的 scrollIntoView 之后
  // 继续跑到 0，把目标又甩出视口（B7B2 已复现）。
  let hasDeepLinkTarget = false;

  // 离开编辑器：把待保存内容立即落盘（只 clearTimeout 会丢内容）
  // Batch 8B-1：编辑模式与新增模式各有草稿键，切换文章 / 退出编辑同样要先落盘
  if (isEditorRoute(_currentRoute) && _currentRoute !== hash) {
    flushDraft(true);
  }
  _currentRoute = hash;

  // 离开当前内容前落盘阅读进度（异步事务不保证一定完成，但会尽力提交）
  if (kmAvailable()) { try { Knowledge.flushProgress(); } catch (e) { /* 忽略 */ } }

  // 搜索状态契约（Batch 7B-2，见 BATCH7B2_REPORT.md）：
  //   1) 浏览器前进/后退 → 该历史条目记过关键词就恢复（后退能拿回原搜索上下文）；
  //   2) 主动导航（点首页/导航、改地址栏）→ 新条目没有记录，关键词清空，避免旧结果残留；
  //   3) 冻结 S01 的"回首页必须清空查询/结果"由第 2 条满足（它是一次新的导航）。
  const savedSearch = readEntrySearch(hash);
  if (savedSearch != null) searchQuery = savedSearch;
  else if (hash === '/') searchQuery = '';

  // 上一个页面遗留的目录/进度条
  removeReadingTools();

  // Close mobile menu（路由切换必定收起，aria 状态同步复位）
  setMobileMenu(false);

  // Show/hide search bar (only on home)
  if (hash === '/') {
    searchBar.classList.remove('hidden');
  } else {
    searchBar.classList.add('hidden');
  }

  // 输入框与状态保持同步：从文章返回首页时回填上次的关键词
  const globalSearch = document.getElementById('searchInput');
  if (globalSearch) {
    const want = hash === '/' ? searchQuery : '';
    if (globalSearch.value !== want) globalSearch.value = want;
  }

  // Update active nav link
  document.querySelectorAll('.nav-link').forEach(link => {
    const route = link.getAttribute('data-route');
    link.classList.remove('active');
    link.removeAttribute('aria-current');
    if (hash === route || (route === '/' && hash.startsWith('/post'))) {
      link.classList.add('active');
    }
    if (route === '/tags' && hash.startsWith('/tags')) {
      link.classList.add('active');
    }
    if (route === '/tech' && hash.startsWith('/tech')) {
      link.classList.add('active');
    }
    if (route === '/courses' && (hash.startsWith('/courses') || hash.startsWith('/course'))) {
      link.classList.add('active');
    }
    if (route === '/papers' && hash.startsWith('/papers')) {
      link.classList.add('active');
    }
    if (route === '/editor' && hash.startsWith('/editor')) {
      link.classList.add('active');
    }
    if (route === '/projects' && (hash.startsWith('/projects') || hash.startsWith('/project/'))) {
      link.classList.add('active');
    }
    if (route === '/code' && (hash.startsWith('/code') || hash.startsWith('/codelib'))) {
      link.classList.add('active');
    }
    if (route === '/archive' && hash.startsWith('/archive')) {
      link.classList.add('active');
    }
    if (route === '/knowledge' && hash.startsWith('/knowledge')) {
      link.classList.add('active');
    }
    if (route === '/lab' && hash.startsWith('/lab')) {
      link.classList.add('active');
    }
    if (link.classList.contains('active')) link.setAttribute('aria-current', 'page');
  });

  // Parse route
  try {
    if (hash === '/' || hash === '') {
      app.innerHTML = renderHome();
      // 后退恢复的搜索结果可能还缺跨区数据（课程/论文/正文语料）：补齐后再重绘一次
      if (searchQuery.trim()) applyGlobalSearch(searchQuery);
    } else if (hash.startsWith('/post/')) {
      const id = hash.slice('/post/'.length);
      const post = getAllPostById(id);
      // Batch 9B-2：WikiLink 契约脚本与正文并行按需加载（失败降级为原文，不阻塞正文）
      const clReady = ensureContentLinks();
      const postPagesReady = loadPostPages();
      if (!post || cachedPostContent(post) != null) {
        await Promise.all([clReady, postPagesReady]);
        if (token !== _routeToken) return;
        app.innerHTML = renderPost(id);
      } else {
        // 正文按需加载：先给加载态，到齐后再渲染；期间路由若已切走则丢弃结果
        app.innerHTML = renderPostLoading(post);
        let bodyFailed = false;
        try {
          await Promise.all([loadPostBody(id), clReady, postPagesReady]);
        } catch (err) {
          bodyFailed = true;
          console.warn('文章正文加载失败:', err && err.message);
        }
        if (token !== _routeToken) return;    // 快速切换路由：不要显示上一篇文章
        app.innerHTML = bodyFailed ? renderPostError(id) : renderPost(id);
      }
      loadGiscus(id);
    } else if (hash === '/graph') {
      // Batch 9B-2：全站知识图谱（脚本/索引按需加载，退出路由时由 router 统一清理）
      app.innerHTML = renderGraphShell();
      initGraphPage(token);
    } else if (hash === '/tech' || hash.indexOf('/tech?') === 0 || hash.indexOf('/tech/') === 0) {
      // M3A：技术导航。脚本与引用索引按需加载；索引缺失时仍渲染系列与路线，
      // 只把论文入口降级为说明，不阻塞阅读。
      app.innerHTML = renderLoading('技术导航');
      // M4B-1：导航脚本与引用索引并行拉取，避免慢网络下串行多等一个完整 RTT
      const navJob = loadTechNav();
      const clJob = loadContentLinksIndex();
      const navReady = await navJob;
      if (token !== _routeToken) return;
      if (!navReady) {
        app.innerHTML = renderLoadError('技术导航');
        return;
      }
      const parsed = TechNavigation.parseHash(hash);
      const clIndex = await clJob;
      if (token !== _routeToken) return;
      _techModel = TechNavigation.buildModel(getAllPosts(), clIndex);
      _techModelSig = searchDiscoverySignature(getAllPosts());
      invalidateSearchDiscovery();   // 搜索侧的技术入口索引跟随运行时模型重建
      const page = TechNavigation.renderPage(parsed, _techModel);
      app.innerHTML = page.html;
      fillTechProgress();
      if (parsed.focus === 'papers') {
        const target = app.querySelector('.tn-papers-section');
        if (target) requestAnimationFrame(function () { target.scrollIntoView({ block: 'start' }); });
      }
    } else if (isKnowledgeRoute(hash)) {
      const tab = kmTabFromHash(hash);
      if (typeof PROJECTS === 'undefined') {
        await loadProjects();
        if (token !== _routeToken) return;
      }
      app.innerHTML = renderKnowledgeShell(tab);
      if (tab === 'stats') fillKnowledgeStats();
      else fillKnowledgeTab(tab);
      // M3C-3：学习路线进度与当前页共用路由 token；只读快照，不阻塞列表。
      fillTechProgress();
      // 进入知识页前先把节流中的阅读进度落盘，避免"刚读完却不在继续阅读里"
      if (kmAvailable()) {
        try {
          Knowledge.flushProgress().then(function () { kmRerenderIfKnowledge(); });
        } catch (e) { /* 忽略 */ }
      }
    } else if (hash.startsWith('/tags')) {
      const parts = hash.split('/');
      const tag = parts.length > 2 ? decodeURIComponent(parts[2]) : null;
      app.innerHTML = renderTags(tag);
    } else if (hash === '/courses') {
      // 默认只展示已整理笔记的课程，因此笔记数据也需就绪
      if (!dataReady('courses') || !dataReady('notes')) {
        app.innerHTML = renderLoading('课程笔记');
        await Promise.all([loadData('courses'), loadData('notes')]);
        if (token !== _routeToken) return;
        if (!dataReady('courses') || !dataReady('notes')) {
          app.innerHTML = renderLoadError('课程笔记', 'courses');
          return;
        }
      }
      app.innerHTML = renderCourses();
      bindLiveSearch('courseSearchInput', (val) => {
        courseSearchQuery = val;
        app.innerHTML = renderCourses();
      });
    } else if (hash.startsWith('/course/')) {
      const id = decodeURIComponent(hash.slice('/course/'.length));
      if (!dataReady('courses')) {
        app.innerHTML = renderLoading('课程资料');
        await loadData('courses');
        if (token !== _routeToken) return;
        if (!dataReady('courses')) {
          app.innerHTML = renderLoadError('课程资料', 'courses');
          return;
        }
      }
      const notesReady = dataReady('notes');
      await ensureContentLinks();
      if (token !== _routeToken) return;
      app.innerHTML = renderCourseDetail(id);
      if (!notesReady) {
        loadData('notes').then(async function () {
          await ensureContentLinks();
          if (token !== _routeToken) return;                 // 路由已切换：不覆盖新页面
          if ((location.hash.slice(1) || '/') !== hash) return;
          app.innerHTML = renderCourseDetail(id);
          enhanceCodeBlocks(app);
          enhanceTables(app);
          enhanceImages(app);
          highlightIn(app);
          buildReadingTools();
          // 整页重绘后相关阅读的挂载点被替换，需要重新填充（路由 token 已在上面校验）
          relatedApply(hash);
          backlinksApply();
          // 笔记映射（NOTE_PAGES）此时才到位：canonical / og:url 必须跟着重算，
          // 否则首访课程页整次会话都指向站点根（见 Batch 7A-02）。
          updateMetaForRoute(hash);
        });
      }
    } else if (hash === PAPERS_ROUTE || hash.indexOf(PAPERS_ROUTE + '?') === 0) {
      // /papers 与深链共用同一条渲染路径：深链只是多了"定位目标"这一步
      const deep = parsePapersRoute(hash);
      const wantTarget = deep && deep.target ? deep.target : '';
      let resolved = null;
      if (!dataReady('papers')) {
        app.innerHTML = renderLoading('论文与学习资料');
        await loadData('papers');
        if (token !== _routeToken) return;
        if (!dataReady('papers')) {
          app.innerHTML = renderLoadError('论文与学习资料', 'papers');
          return;
        }
      }
      if (wantTarget) {
        resolved = resolvePapersTarget(deep);
        // 深链进入时清掉页内筛选，否则目标可能被过滤器藏起来（P02 场景）
        paperTab = (resolved ? resolved.kind : (deep.kind || 'paper')) === 'material' ? 'materials' : 'papers';
        paperSearchQuery = '';
        activePaperCategory = null;
      }
      app.innerHTML = renderPapers();
      if (wantTarget && !resolved) {
        app.insertAdjacentHTML('afterbegin', deeplinkMissingHtml(deep.kind));
      }
      if (resolved) {
        hasDeepLinkTarget = true;
        // 先同步落位（首帧就在目标处），首帧之后再校正一次：
        // 字体/图片在首帧后才撑开布局，晚一步的校正能避免目标被挤出去。
        locatePapersTarget(app, resolved.kind, resolved.item, token);
        scheduleAfterPaint(function () {
          locatePapersTarget(app, resolved.kind, resolved.item, token);
        }, token, app);
      }
      bindLiveSearch('paperSearchInput', (val) => {
        paperSearchQuery = val;
        app.innerHTML = renderPapers();
      });
    } else if (hash === '/about') {
      app.innerHTML = renderAbout();
    } else if (hash === '/projects') {
      app.innerHTML = renderLoading('项目作品集');
      const projectsReady = await loadProjects();
      if (token !== _routeToken) return;
      if (!projectsReady) {
        app.innerHTML = renderLoadError('项目作品集');
        return;
      }
      app.innerHTML = renderProjects();
    } else if (hash.startsWith('/project/')) {
      // 项目详情：无效 ID 有独立友好页，非法编码退化为"未找到"而不是抛错
      let pid = hash.slice('/project/'.length);
      try { pid = decodeURIComponent(pid); } catch (e) { pid = ''; }
      app.innerHTML = renderLoading('项目详情');
      const projectReady = await loadProjects();
      if (token !== _routeToken) return;
      if (!projectReady) {
        app.innerHTML = renderLoadError('项目详情');
        return;
      }
      app.innerHTML = renderProjectDetail(pid);
    } else if (hash === '/archive') {
      app.innerHTML = renderArchive();
    } else if (hash === '/code') {
      if (!dataReady('codefiles')) {
        app.innerHTML = renderLoading('代码与文件库');
        await loadData('codefiles');
        if (token !== _routeToken) return;
        if (!dataReady('codefiles')) {
          app.innerHTML = renderLoadError('代码与文件库', 'codefiles');
          return;
        }
      }
      app.innerHTML = renderCode();
      bindLiveSearch('codeLibSearchInput', (val) => {
        codeLibSearchQuery = val;
        app.innerHTML = renderCode();
      });
    } else if (hash.startsWith('/codelib/')) {
      const id = decodeURIComponent(hash.slice('/codelib/'.length));
      if (!dataReady('codefiles')) {
        app.innerHTML = renderLoading('代码与文件库');
        await loadData('codefiles');
        if (token !== _routeToken) return;
        if (!dataReady('codefiles')) {
          app.innerHTML = renderLoadError('代码与文件库', 'codefiles');
          return;
        }
      }
      await loadMarkdownLibs();
      if (token !== _routeToken) return;
      app.innerHTML = renderCodeDetail(id);
    } else if (hash === '/links') {
      app.innerHTML = renderLinks();
    } else if (hash === '/lab') {
      // Batch 9C-1B：实验列表（两个演示的清晰入口；纯静态渲染）
      app.innerHTML = renderLabHub();
    } else if (hash === '/lab/robot-2r') {
      // Batch 9C-1A：二连杆运动学演示。脚本按需注入，路由 token 防止快速切换串页。
      app.innerHTML = renderLoading('机器人运动学演示');
      const robotReady = await loadRobotLab();
      if (token !== _routeToken) return;
      if (!robotReady) {
        app.innerHTML = renderLoadError('机器人运动学演示');
        return;
      }
      app.innerHTML = renderLabPageHtml('robot-2r', window.RobotDemo.renderPage());
      window.RobotDemo.mount(document.getElementById('robotDemoRoot'));
    } else if (hash === '/lab/pid-control') {
      // Batch 9C-1B：PID 控制实验室。与机器人演示相同的按需加载与降级契约。
      app.innerHTML = renderLoading('PID 控制实验室');
      const pidReady = await loadPidLab();
      if (token !== _routeToken) return;
      if (!pidReady) {
        app.innerHTML = renderLoadError('PID 控制实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('pid-control', window.PidDemo.renderPage());
      window.PidDemo.mount(document.getElementById('pidDemoRoot'));
    } else if (hash === '/lab/oee-analysis') {
      // Batch 9C-1C：OEE 生产效率分析实验室。与既有实验相同的按需加载与降级契约。
      app.innerHTML = renderLoading('OEE 生产效率分析实验室');
      const oeeReady = await loadOeeLab();
      if (token !== _routeToken) return;
      if (!oeeReady) {
        app.innerHTML = renderLoadError('OEE 生产效率分析实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('oee-analysis', window.OeeDemo.renderPage());
      window.OeeDemo.mount(document.getElementById('oeeDemoRoot'));
    } else if (hash === '/lab/spc-analysis') {
      // Batch 9C-2A：SPC 实验室。与既有实验相同的按需加载、降级与 token 防串页契约。
      app.innerHTML = renderLoading('SPC 统计过程控制实验室');
      const spcReady = await loadSpcLab();
      if (token !== _routeToken) return;
      if (!spcReady) {
        app.innerHTML = renderLoadError('SPC 统计过程控制实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('spc-analysis', window.SpcDemo.renderPage());
      window.SpcDemo.mount(document.getElementById('spcDemoRoot'));
    } else if (hash === '/lab/kalman-filter') {
      // Batch 9C-2B：卡尔曼滤波实验室。按需加载 + 降级 + token 防串页。
      app.innerHTML = renderLoading('卡尔曼滤波与传感器融合实验室');
      const kfReady = await loadKalmanLab();
      if (token !== _routeToken) return;
      if (!kfReady) {
        app.innerHTML = renderLoadError('卡尔曼滤波与传感器融合实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('kalman-filter', window.KalmanDemo.renderPage());
      window.KalmanDemo.mount(document.getElementById('kfDemoRoot'));
    } else if (hash === '/lab/path-planning') {
      // Batch 9C-2C：路径规划实验室。按需加载 + 降级 + token 防串页，与既有实验同一契约。
      app.innerHTML = renderLoading('A* 与 Dijkstra 路径规划实验室');
      const ppReady = await loadPathPlanningLab();
      if (token !== _routeToken) return;
      if (!ppReady) {
        app.innerHTML = renderLoadError('A* 与 Dijkstra 路径规划实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('path-planning', window.PathPlanningDemo.renderPage());
      window.PathPlanningDemo.mount(document.getElementById('ppDemoRoot'));
    } else if (hash === '/lab/motion-profile') {
      // Batch 9C-2D：梯形与 S 曲线运动轨迹规划实验室。按需加载 + 降级 + token 防串页。
      app.innerHTML = renderLoading('梯形与七段 S 曲线运动轨迹规划实验室');
      const mpReady = await loadMotionProfileLab();
      if (token !== _routeToken) return;
      if (!mpReady) {
        app.innerHTML = renderLoadError('梯形与七段 S 曲线运动轨迹规划实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('motion-profile', window.MotionProfileDemo.renderPage());
      window.MotionProfileDemo.mount(document.getElementById('mpDemoRoot'));
    } else if (hash === '/lab/agv-scheduling') {
      // Batch 9C-2E：AGV/RGV 动态调度实验室。按需加载 + 降级 + token 防串页。
      app.innerHTML = renderLoading('AGV/RGV 动态调度实验室');
      const agvReady = await loadAgvSchedulingLab();
      if (token !== _routeToken) return;
      if (!agvReady) {
        app.innerHTML = renderLoadError('AGV/RGV 动态调度实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('agv-scheduling', window.AgvSchedulingDemo.renderPage());
      window.AgvSchedulingDemo.mount(document.getElementById('agvDemoRoot'));
    } else if (hash === '/lab/hand-eye-calibration') {
      // Batch 9C-2F：手眼标定实验室。按需加载 + 降级 + token 防串页。
      app.innerHTML = renderLoading('手眼标定与三维坐标变换实验室');
      const hyeReady = await loadHandEyeLab();
      if (token !== _routeToken) return;
      if (!hyeReady) {
        app.innerHTML = renderLoadError('手眼标定与三维坐标变换实验室');
        return;
      }
      app.innerHTML = renderLabPageHtml('hand-eye-calibration', window.HandEyeCalibrationDemo.renderPage());
      window.HandEyeCalibrationDemo.mount(document.getElementById('hyeDemoRoot'));
    } else if (hash === '/editor') {
      await loadMarkdownLibs();
      if (token !== _routeToken) return;
      app.innerHTML = renderEditor(null);
      setupEditorListeners();
    } else if (hash.indexOf('/editor/') === 0) {
      // 编辑已有文章：#/editor/<id>（可深链、可用浏览器前进后退）
      const editId = decodeURIComponent(hash.slice('/editor/'.length));
      const prepared = await prepareEditorEdit(editId);
      if (token !== _routeToken) return;        // 快速切换路由：丢弃过期结果
      await loadMarkdownLibs();
      if (token !== _routeToken) return;
      if (!prepared.ok) {
        app.innerHTML = renderEditorBlocked(editId, prepared);
      } else {
        app.innerHTML = renderEditor(editId);
        setupEditorListeners();
      }
    } else {
      app.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🤔</div>
          <p>页面不存在</p>
          <p><a href="#/">返回首页</a></p>
        </div>
      `;
    }
  } catch (err) {
    console.error('Router error:', err);
    app.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">⚠️</div>
        <p>页面渲染出错: ${escapeHtml(err.message)}</p>
        <p><a href="#/">返回首页</a></p>
      </div>
    `;
  }

  // 标题/描述同步更新（便宜）；代码工具条/目录/高亮都属于"非首屏必需"，
  // 延后到首帧之后执行：先让第一段文字画出来，再做这些同步 DOM 重建。
  updateMetaForRoute(hash);
  // 内容渲染成功后挂载个人知识入口（失败/加载态不会进入这里）
  kmMount(hash);
  // 相关阅读：只挂一次，计算在 related.js 里完成
  relatedApply(hash);
  // Batch 9B-2：反向链接（真实显式引用）与相关阅读分离，索引缺失时局部降级
  backlinksApply();
  // M3C-2：文章学习资源 / 实验室双向学习导航（索引缺失或脚本失败都不阻塞正文）
  learningResourcesApply();
  // 记录本条历史条目对应的关键词：后退回来时据此恢复搜索上下文
  rememberEntryState(hash);
  perfMark('art:html-end');
  scheduleAfterPaint(function () {
    perfMark('art:post-start');
    enhanceCodeBlocks(app);
    enhanceTables(app);
    enhanceImages(app);
    buildReadingTools();
    highlightIn(app);
    perfMark('art:post-end');
  }, token, app);

  // 普通导航回顶；深链命中时滚动位置由 locatePapersTarget 决定，不能再回顶
  if (!hasDeepLinkTarget) window.scrollTo(0, 0);
}

// ============================================
// Event Listeners
// ============================================

// Category filter for courses
window.setCategory = function(cat) {
  activeCategory = cat;
  const app = document.getElementById('app');
  app.innerHTML = renderCourses();
  bindLiveSearch('courseSearchInput', (val) => {
    courseSearchQuery = val;
    app.innerHTML = renderCourses();
  });
};

// 课程视图切换：只看有笔记 / 全部课程
window.setNotesOnly = function(only) {
  courseNotesOnly = !!only;
  activeCategory = null;
  const app = document.getElementById('app');
  app.innerHTML = renderCourses();
  bindLiveSearch('courseSearchInput', (val) => {
    courseSearchQuery = val;
    app.innerHTML = renderCourses();
  });
};

window.setPaperTab = function(tab) {
  paperTab = tab;
  paperSearchQuery = '';
  activePaperCategory = null;
  const app = document.getElementById('app');
  app.innerHTML = renderPapers();
  bindLiveSearch('paperSearchInput', (val) => {
    paperSearchQuery = val;
    app.innerHTML = renderPapers();
  });
};

window.setPaperCategory = function(cat) {
  activePaperCategory = cat;
  const app = document.getElementById('app');
  app.innerHTML = renderPapers();
  bindLiveSearch('paperSearchInput', (val) => {
    paperSearchQuery = val;
    app.innerHTML = renderPapers();
  });
};

// Search
// 全局搜索会跨文章/课程/论文，后两者数据按需加载：
// 首次输入关键词时并行拉取，到齐后补一次结果重绘。
// 搜索框只属于首页：离开首页后，防抖/异步回调不得再重绘 app
function isHomeRoute() {
  const h = location.hash;
  return h === '' || h === '#' || h === '#/';
}

// 当前 hash 去掉 '#' 后的路径（和 router 里的 hash 完全同构）
function routeHash() {
  return location.hash.slice(1) || '/';
}

// 读取本条历史条目记录的关键词；没有记录返回 null（= 新导航，不是后退）
// 用 history.state 而不是 popstate 事件：不依赖 popstate/hashchange 的触发顺序，
// jsdom 等环境也不会因为 replaceState 抛错而中断路由。
function readEntrySearch(hash) {
  try {
    const st = history.state;
    if (st && typeof st === 'object' && st.blogHash === hash && typeof st.search === 'string') {
      return st.search;
    }
  } catch (e) { /* 隐私模式 / 老浏览器：当作新导航 */ }
  return null;
}

function rememberEntryState(hash) {
  try {
    // 显式传当前 URL：部分实现（含 jsdom）在省略 url 时会清掉 hash
    history.replaceState({ blogHash: hash, search: searchQuery }, '', location.href);
  } catch (e) { /* 仅影响后退恢复体验，不影响当前页面 */ }
}

// 搜索渲染状态（Batch 8C-1）：查询序列号 / IME 组合标记 / 局部重绘
let _searchSeq = 0;
let _searchComposing = false;
let _searchRepaintPending = false;

// 计算与渲染分离：结果 HTML 由 buildGlobalSearchHtml 生成，这里只负责落到 DOM。
// 已有结果容器时只更新容器内部，不重建整页、更不会重建 #searchBar 里的输入框。
function paintSearchResults(query) {
  const box = document.getElementById('app');
  if (!box || !box.isConnected) return;
  const root = box.querySelector('[data-search-root]');
  if (root && root.getAttribute('data-query') === encodeURIComponent(query)) {
    root.innerHTML = buildGlobalSearchHtml(query);
  } else {
    box.innerHTML = renderGlobalSearch(query);
  }
  // 重绘后丢弃旧 DOM 的选中引用，再基于新节点同步 aria 状态
  resetSearchActive();
  syncSearchActive();
}

// 统一发起 / 等待四个搜索数据源：每个源都先 settle 成 {key, ok}，
// 单个源失败不阻断其他来源，也不会产生未处理的 Promise rejection。
function searchResultsReady() {
  const seq = ++_searchSeq;
  const token = _routeToken;
  const target = searchQuery.trim();
  const job = loadSearchSources();                 // 复用 Promise 缓存，不重复请求
  job.then(function () {
    if (seq !== _searchSeq) return;                 // 快速连续输入：只显示最新查询
    if (token !== _routeToken) return;              // 路由已切换：旧请求不重绘新页面
    if (!isHomeRoute()) return;
    if (searchQuery.trim() !== target) return;
    if (_searchComposing) { _searchRepaintPending = true; return; }  // IME 组合期间不打断
    if (target) paintSearchResults(target);
  });
  return job;
}

function applyGlobalSearch(val) {
  searchQuery = val;
  if (!isHomeRoute()) return;
  const target = val.trim();
  // 关键词变化（或清空）时重置展开与键盘选中，避免旧查询的状态污染新结果
  if (target !== _lastSearchQuery || !target) {
    resetSearchExpanded();
    resetSearchActive();
    _lastSearchQuery = target;
  }
  rememberEntryState(routeHash());
  if (!target) {
    document.getElementById('app').innerHTML = renderHome();
    return;
  }

  // 只补齐尚未就绪（且未失败）的源；失败源由状态条里的「重试」显式恢复，
  // 已失败的源不会在每次敲键时被反复请求。
  const status = searchSourceStatus();
  const missing = ['courses', 'notes', 'papers', 'docs'].filter(function (k) {
    return status[k] !== 'ready' && status[k] !== 'error';
  });
  const discoveryPending = (_techNavState === 'idle' || _techNavState === 'loading') ||
    (!searchDiscoveryApi() && (_searchDiscoveryState === 'idle' || _searchDiscoveryState === 'loading'));
  if (!missing.length && !discoveryPending) { paintSearchResults(target); return; }
  // 先发起加载（状态转为 loading）再渲染，状态条如实反映进度
  searchResultsReady();
  paintSearchResults(target);
}

bindLiveSearch('searchInput', applyGlobalSearch);

// ============================================
// 搜索结果交互（Batch 8C-2）：筛选 / 排序 / 展开 / 历史 / 键盘导航
// 统一事件委托，不引入键盘框架；切换控件只重算 + 局部重绘，不发起新的数据请求
// ============================================
function repaintSearchInteraction() {
  resetSearchActive();
  if (isHomeRoute() && searchQuery.trim()) paintSearchResults(searchQuery.trim());
}

document.addEventListener('click', function (e) {
  const t = e.target;
  if (!t || !t.closest) return;

  const filterBtn = t.closest('[data-search-filter]');
  if (filterBtn) {
    e.preventDefault();
    const key = filterBtn.getAttribute('data-search-filter');
    if (SEARCH_FILTER_TYPES.some(function (x) { return x.key === key; })) {
      _searchFilterType = key;
      resetSearchExpanded();
      repaintSearchInteraction();
    }
    return;
  }

  const expandBtn = t.closest('[data-search-expand]');
  if (expandBtn) {
    e.preventDefault();
    const type = expandBtn.getAttribute('data-search-expand');
    if (SEARCH_GROUP_LABELS[type]) {
      _searchExpanded[type] = !_searchExpanded[type];
      repaintSearchInteraction();
    }
    return;
  }

  const histTerm = t.closest('[data-search-history]');
  if (histTerm) {
    e.preventDefault();
    const term = decodeSearchHistoryKey(histTerm.getAttribute('data-search-history'));
    if (term) {
      recordSearchHistory(term);
      const input = document.getElementById('searchInput');
      if (input) input.value = term;
      applyGlobalSearch(term);
      if (input) input.focus();
    }
    return;
  }

  const removeBtn = t.closest('[data-search-history-remove]');
  if (removeBtn) {
    e.preventDefault();
    removeSearchHistory(decodeSearchHistoryKey(removeBtn.getAttribute('data-search-history-remove')));
    repaintSearchInteraction();
    return;
  }

  const clearBtn = t.closest('[data-search-history-clear]');
  if (clearBtn) {
    e.preventDefault();
    clearSearchHistory();
    repaintSearchInteraction();
    return;
  }

  // 点击结果 = 用户确认搜索；鼠标点击与键盘选择共用同一 data-href
  if (t.closest('[data-search-result]') && isHomeRoute() && searchQuery.trim()) {
    recordSearchHistory(searchQuery);
  }
});

document.addEventListener('change', function (e) {
  const el = e.target;
  if (!el || el.id !== 'searchSortSelect') return;
  const v = String(el.value || '');
  if (SEARCH_SORT_OPTIONS.indexOf(v) === -1) return;
  _searchSort = v;
  repaintSearchInteraction();
});

// 捕获阶段：Enter 时先取到当前选中结果，再让 bindLiveSearch 的提交逻辑执行
document.addEventListener('keydown', function (e) {
  const el = e.target;
  if (!el || el.id !== 'searchInput') return;
  if (e.isComposing || e.keyCode === 229 || _searchComposing) return;   // 中文输入法组合期
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;        // 系统快捷键一律放行
  const key = e.key;

  if (key === 'Escape') {
    // 有选中项：只退出选择，不清空搜索；没有则交给原有 Esc 清空逻辑
    if (_searchActiveIndex >= 0 && isHomeRoute()) {
      e.preventDefault();
      e.stopPropagation();
      resetSearchActive();
      syncSearchActive();
    }
    return;
  }
  if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Enter') return;

  const nodes = searchResultNodes();
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    if (!nodes.length) return;
    e.preventDefault();
    if (_searchActiveIndex < 0) {
      _searchActiveIndex = key === 'ArrowDown' ? 0 : nodes.length - 1;
    } else {
      _searchActiveIndex = Math.max(0, Math.min(nodes.length - 1,
        _searchActiveIndex + (key === 'ArrowDown' ? 1 : -1)));
    }
    syncSearchActive();
    return;
  }

  // Enter：只有用户确认搜索才写历史；查询已提交且有选中项时打开同一目标链接
  const term = String(el.value || '').trim();
  if (term) recordSearchHistory(term);
  const submitted = term === searchQuery.trim();
  if (submitted && _searchActiveIndex >= 0 && nodes[_searchActiveIndex]) {
    const href = nodes[_searchActiveIndex].getAttribute('data-href');
    if (href) {
      e.preventDefault();
      if (location.hash !== href) location.hash = href;
    }
  }
}, true);

// 中文输入法组合期间不重建（也不重新聚焦）输入框；组合结束后补一次重绘
document.addEventListener('compositionstart', function (e) {
  if (e.target && e.target.id === 'searchInput') _searchComposing = true;
}, true);
document.addEventListener('compositionend', function (e) {
  if (!e.target || e.target.id !== 'searchInput') return;
  _searchComposing = false;
  if (_searchRepaintPending) {
    _searchRepaintPending = false;
    if (isHomeRoute() && searchQuery.trim()) paintSearchResults(searchQuery.trim());
  }
}, true);

// 失败数据源的「原地重试」：清掉失败缓存后重新发起，完成后只刷新结果区
document.addEventListener('click', function (e) {
  const btn = e.target && e.target.closest ? e.target.closest('[data-retry-search-source]') : null;
  if (!btn) return;
  e.preventDefault();
  const key = btn.getAttribute('data-retry-search-source');
  if (!key || !resetSearchSource(key) || !isHomeRoute()) return;
  const target = searchQuery.trim();
  searchResultsReady();                      // 立刻把状态切回"加载中"
  if (target) paintSearchResults(target);
});

// 用户一旦聚焦搜索框（点/按 /），就把搜索需要的数据全部预热：
// 首个搜索的耗时几乎全在"课程/论文/笔记 157KB + 正文语料 107KB"上，
// 而"点开搜索框"到"真正敲字"通常有几百毫秒，用来并行拉取正好。
// 内部所有 Promise 都已 settle，失败不阻断、下次输入或点击重试仍可恢复。
document.addEventListener('focusin', function (e) {
  if (!e.target || e.target.id !== 'searchInput') return;
  loadSearchSources();
});

// 正文加载失败后的"重新加载"：事件委托，避免把 id 拼进内联事件
document.addEventListener('click', function (e) {
  const btn = e.target && e.target.closest ? e.target.closest('[data-retry-post]') : null;
  if (!btn) return;
  e.preventDefault();
  const id = btn.getAttribute('data-retry-post');
  delete _postBodyPromises[id];
  router();
});

// 按需数据加载失败后的"原地重试"：清掉失败缓存后重跑当前路由，
// 深链会因此重新走到"加载 → 定位"的完整流程（不必整页刷新）。
document.addEventListener('click', function (e) {
  const btn = e.target && e.target.closest ? e.target.closest('[data-retry-data]') : null;
  if (!btn) return;
  e.preventDefault();
  const key = btn.getAttribute('data-retry-data');
  if (key) delete _dataPromises[key];
  router();
});

// 卡片 / 搜索结果的原生跳转统一走 data-href 事件委托：
// 不把 URL 拼进内联 onclick，目标键里的引号、&、中文都不会变成代码。
document.addEventListener('click', function (e) {
  const el = e.target && e.target.closest ? e.target.closest('[data-href]') : null;
  if (!el) return;
  const tag = el.tagName;
  // 带 href 的 <a> 用浏览器原生跳转（可复制、可新窗口打开）
  if ((tag === 'A' && el.hasAttribute('href')) || tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') return;
  const href = el.getAttribute('data-href');
  if (!href) return;
  e.preventDefault();
  if (location.hash === href) return;
  location.hash = href;
});

// Mobile menu toggle
// 与静态笔记页共用同一套约定：.nav.open + .menu-toggle.active + aria-expanded
function setMobileMenu(open, focusBtn) {
  const nav = document.querySelector('.nav');
  const btn = document.getElementById('menuToggle');
  if (!nav || !btn) return;
  nav.classList.toggle('open', open);
  btn.classList.toggle('active', open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open && focusBtn) btn.focus();
}

document.getElementById('menuToggle').addEventListener('click', function () {
  const nav = document.querySelector('.nav');
  setMobileMenu(!(nav && nav.classList.contains('open')));
});

// Esc 关闭菜单（只在菜单展开时生效，不影响搜索框已有的 Esc 行为）
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape' && e.key !== 'Esc') return;
  const nav = document.querySelector('.nav');
  if (nav && nav.classList.contains('open')) setMobileMenu(false, true);
});

// 跨断点复位：≥769px 导航本就内联常显，残留的 .open 会让回到窄屏时"自动展开"、
// aria-expanded 与可见性不一致（静态笔记页用同一套处理，两端行为保持一致）
const mobileNavQuery = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
function resetMenuOnDesktop() {
  if (mobileNavQuery && mobileNavQuery.matches) return;
  const nav = document.querySelector('.nav');
  if (nav && nav.classList.contains('open')) setMobileMenu(false);
}
if (mobileNavQuery) {
  if (mobileNavQuery.addEventListener) mobileNavQuery.addEventListener('change', resetMenuOnDesktop);
  else if (mobileNavQuery.addListener) mobileNavQuery.addListener(resetMenuOnDesktop);
}
window.addEventListener('resize', resetMenuOnDesktop);

// Back to top
// Batch 8D-4：scroll 是最高频事件之一——原实现在每个 scroll 事件里同步读写 classList。
// 改为 rAF 合帧 + 仅在阈值跨越时写 DOM，并显式 passive（滚动主线程不再被阻塞）。
const backToTopBtn = document.getElementById('backToTop');
let _backTopRaf = 0;
function updateBackToTop() {
  _backTopRaf = 0;
  const shouldShow = window.scrollY > 300;
  if (backToTopBtn.classList.contains('visible') !== shouldShow) {
    backToTopBtn.classList.toggle('visible', shouldShow);
  }
}
window.addEventListener('scroll', () => {
  if (_backTopRaf) return;
  _backTopRaf = requestAnimationFrame(updateBackToTop);
}, { passive: true });
backToTopBtn.addEventListener('click', () => {
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// Hash change
window.addEventListener('hashchange', router);

// 关闭/刷新页面前把编辑器内容落盘
window.addEventListener('beforeunload', function () {
  if (isEditorRoute(_currentRoute)) flushDraft(true);
});

// ============================================
// Theme (dark mode)
// ============================================
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  // 同步浏览器地址栏/系统主题色，避免深色模式下仍显示亮蓝
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f172a' : '#2563eb');
  const btn = document.getElementById('themeToggle');
  if (btn) {
    btn.textContent = theme === 'dark' ? '☀️' : '🌙';
    btn.setAttribute('aria-label', theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
    btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  // localStorage 不可用（隐私模式）时主题仍在当前页面生效，只是不持久化
  try { localStorage.setItem('theme', cur); } catch (e) { /* 忽略存储失败 */ }
  applyTheme(cur);
  if (GISCUS_CONFIG.enabled && location.hash.indexOf('/post/') === 0) {
    loadGiscus(location.hash.slice('/post/'.length));
  }
}
window.toggleTheme = toggleTheme;

// 未手动切换过主题时，跟随系统深浅色变化
(function initTheme() {
  let theme = null;
  try { theme = localStorage.getItem('theme'); } catch (e) { theme = null; }
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  if (!theme && mq) theme = mq.matches ? 'dark' : 'light';
  applyTheme(theme || 'light');
  if (mq && mq.addEventListener) {
    mq.addEventListener('change', function (e) {
      let stored = null;
      try { stored = localStorage.getItem('theme'); } catch (err) { /* 忽略存储失败 */ }
      if (!stored) applyTheme(e.matches ? 'dark' : 'light');
    });
  }
  const btn = document.getElementById('themeToggle');
  if (btn) btn.addEventListener('click', toggleTheme);
})();

// ============================================
// 键盘快捷键：/ 或 Ctrl(⌘)+K 聚焦搜索，Esc 清空，t 切换主题
// ============================================
(function initShortcuts() {
  function focusSearch() {
    if (location.hash && location.hash !== '#/' && location.hash !== '#') {
      location.hash = '#/';
      setTimeout(focusSearch, 150);
      return;
    }
    const input = document.getElementById('searchInput');
    if (input) {
      input.focus();
      try { input.select(); } catch (e) {}
    }
  }

  document.addEventListener('keydown', function (e) {
    const el = e.target || {};
    const tag = (el.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;

    if (typing) {
      if (e.key === 'Escape' && el.id === 'searchInput') {
        el.value = '';
        searchQuery = '';
        document.getElementById('app').innerHTML = renderHome();
        el.blur();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      focusSearch();
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      focusSearch();
      return;
    }
    if (e.key === 'Escape' && searchQuery) {
      searchQuery = '';
      const input = document.getElementById('searchInput');
      if (input) input.value = '';
      if (location.hash === '#/' || !location.hash) document.getElementById('app').innerHTML = renderHome();
      return;
    }
    if ((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      toggleTheme();
    }
    // Batch 9A-1：详情页快捷收藏 / 待读
    if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey &&
      _kmActiveKey && kmAvailable()) {
      const parsed = Knowledge.splitKey(_kmActiveKey);
      if (parsed) {
        Knowledge.toggleFlag(parsed.type, parsed.refId, 'fav', { title: kmTitleOf(parsed.type, parsed.refId) })
          .then(function (rec) { if (rec) kmRefreshButtons(parsed.type, parsed.refId); });
      }
      return;
    }
    if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey &&
      _kmActiveKey && kmAvailable()) {
      const parsed = Knowledge.splitKey(_kmActiveKey);
      if (parsed) {
        Knowledge.toggleFlag(parsed.type, parsed.refId, 'later', { title: kmTitleOf(parsed.type, parsed.refId) })
          .then(function (rec) { if (rec) kmRefreshButtons(parsed.type, parsed.refId); });
      }
    }
  });
})();

// ============================================
// PWA: register service worker for offline
// ============================================
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function (err) {
      console.warn('SW register failed:', err);
    });
  });
}

// Skip link：跳到主内容（不能用 #app 锚点，会被 hash 路由当成页面路由）
// ============================================
// 分类 / 标签点击：事件委托，不再把数据拼进内联 onclick
// ============================================
(function initDelegatedNav() {
  function pick(target) {
    if (!target || !target.closest) return null;
    return target.closest('[data-category],[data-paper-category],[data-tag-link]');
  }
  document.addEventListener('click', function (e) {
    const el = pick(e.target);
    if (!el) return;
    if (el.hasAttribute('data-category')) {
      if (typeof setCategory === 'function') setCategory(el.getAttribute('data-category') || null);
    } else if (el.hasAttribute('data-paper-category')) {
      if (typeof setPaperCategory === 'function') setPaperCategory(el.getAttribute('data-paper-category') || null);
    } else {
      location.hash = '#/tags/' + encodeURIComponent(el.getAttribute('data-tag-link') || '');
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = pick(e.target);
    if (!el) return;
    e.preventDefault();
    el.click();
  });
})();

(function initSkipLink() {
  const skip = document.getElementById('skipLink');
  if (!skip) return;
  skip.addEventListener('click', function (e) {
    e.preventDefault();
    const app = document.getElementById('app');
    if (!app) return;
    app.setAttribute('tabindex', '-1');
    try { app.focus({ preventScroll: true }); } catch (err) { app.focus(); }
    if (typeof app.scrollIntoView === 'function') {
      app.scrollIntoView();
    }
  });
})();

// Initial render
router();
