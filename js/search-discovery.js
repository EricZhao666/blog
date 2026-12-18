/**
 * M3B：跨类型搜索的技术术语归一化 + 技术导航内容发现索引
 *
 * 职责边界（不新建第二份内容数据库）：
 *   1. 受控别名表：只收录机器人 / 具身智能 / 工业自动化场景里"同一概念的不同写法"，
 *      用于补召回（ROS2 ↔ ROS 2、MPC ↔ 模型预测控制、离线强化学习 ↔ IQL/CQL …）。
 *   2. 技术入口索引：从 TechNavigation 运行时模型（R1–R9 核心系列 + 扩展系列 + 三条路线）
 *      与各路由元数据（/lab/* 标题与描述）派生只读条目，条目链接即页面真实路由。
 *      内容增删后模型随之变化，因此不会留下失效入口。
 *
 * 别名只影响"是否命中"，不影响排序等级：精确标题匹配仍然由 app.js 的
 * SEARCH_RANK.TITLE_EXACT 保证，别名扩展最多只能产生前缀 / 部分匹配。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SearchDiscovery = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // 受控别名表：每组是同一概念的等价写法，第一项为规范形式。
  // 只做"整词/整串等价"，不做通配或编辑距离模糊匹配，避免无界召回。
  // 严格等价组：组内写法指向同一个技术概念，可互换召回，可参与标题匹配（但仍不算字面命中）。
  // 不同技术方案（AGV / RGV、IQL / CQL、模仿学习 / 行为克隆）不放在同一组，见 RELATED_PAIRS。
  const ALIAS_GROUPS = [
    { id: 'ros2', terms: ['ros2', 'ros 2', 'ros-2', 'ros2.0', 'ros 二'] },
    { id: 'vla', terms: ['vla', 'vision-language-action', 'vision language action', '视觉语言动作', '视觉-语言-动作'] },
    { id: 'mpc', terms: ['mpc', 'model predictive control', '模型预测控制'] },
    { id: 'slam', terms: ['slam', 'simultaneous localization and mapping', '同步定位与建图'] },
    { id: 'agv', terms: ['agv', 'automated guided vehicle', '自动导引车', '自动导引运输车'] },
    { id: 'rgv', terms: ['rgv', 'rail guided vehicle', '有轨制导车辆', '有轨穿梭车'] },
    { id: 'oee', terms: ['oee', 'overall equipment effectiveness', '设备综合效率', '全局设备效率'] },
    { id: 'plc', terms: ['plc', 'programmable logic controller', '可编程逻辑控制器'] },
    { id: 'hand-eye', terms: ['手眼标定', 'hand-eye calibration', 'hand eye calibration'] },
    { id: 'offline-rl', terms: ['离线强化学习', '离线 rl', 'offline rl', 'offline reinforcement learning', '离线机器人强化学习'] },
    { id: 'iql', terms: ['iql', 'implicit q-learning'] },
    { id: 'cql', terms: ['cql', 'conservative q-learning'] },
    { id: 'reinforcement-learning', terms: ['强化学习', 'reinforcement learning'] },
    { id: 'imitation-learning', terms: ['模仿学习', 'imitation learning'] },
    { id: 'sim2real', terms: ['sim-to-real', 'sim2real', 'sim to real', '仿真到现实', '仿真迁移'] },
    { id: 'dds', terms: ['dds', 'data distribution service', '数据分发服务'] },
    { id: 'qos', terms: ['qos', 'quality of service', '服务质量'] },
    { id: 'embodied', terms: ['具身智能', 'embodied ai', 'embodied intelligence', 'embodied artificial intelligence'] },
    { id: 'inverse-kinematics', terms: ['逆运动学', 'inverse kinematics'] },
    { id: 'forward-kinematics', terms: ['正运动学', 'forward kinematics'] },
    { id: 'motion-planning', terms: ['运动规划', 'motion planning'] },
    { id: 'grasp', terms: ['抓取', 'grasping'] },
    { id: 'anti-windup', terms: ['anti-windup', 'anti windup', 'antiwindup', '抗积分饱和'] },
    { id: 'adaptive-control', terms: ['adaptive control', '自适应控制'] },
    { id: 'system-identification', terms: ['system identification', '系统辨识', 'sysid'] },
    { id: 'run-to-run', terms: ['run-to-run control', 'run-to-run', 'run to run', 'r2r', '逐批控制', '逐件控制'] },
    { id: 'soft-sensor', terms: ['soft sensor', 'soft sensors', '软测量'] },
    { id: 'process-drift', terms: ['process drift', '过程漂移'] },
    { id: 'decoupling-control', terms: ['decoupling control', '解耦控制'] },
    { id: 'iterative-learning', terms: ['iterative learning control', '迭代学习控制', 'ilc'] },
    { id: 'equipment-health', terms: ['设备健康管理', 'equipment health management', 'ehm'] },
    { id: 'health-index', terms: ['健康指数', 'health index', 'health indicator'] },
    { id: 'phm', terms: ['phm', 'prognostics and health management', '故障预测与健康管理', '预测与健康管理'] },
    { id: 'predictive-maintenance', terms: ['predictive maintenance', '预测性维护'] },
    { id: 'condition-monitoring', terms: ['condition monitoring', '状态监测'] },
    { id: 'vibration-envelope', terms: ['vibration analysis', '振动分析', 'envelope analysis', 'envelope spectrum', '包络谱', '包络解调'] },
    { id: 'order-analysis', terms: ['order analysis', 'order tracking', '阶次分析', '阶次跟踪'] },
    { id: 'multi-condition', terms: ['多工况', 'multi-condition', 'multi condition', '条件基线', '工况补偿'] },
    { id: 'fault-diagnosis', terms: ['fault diagnosis', '故障诊断'] },
    { id: 'anomaly-detection', terms: ['anomaly detection', '异常检测'] },
    { id: 'degradation-model', terms: ['退化建模', '退化模型', 'degradation model', 'degradation modeling'] },
    { id: 'rul', terms: ['rul', 'remaining useful life', '剩余使用寿命', '剩余寿命'] },
    { id: 'maintenance-decision', terms: ['维护决策', '维护优化', 'maintenance decision', 'maintenance optimization'] },
    { id: 'production-scheduling', terms: ['生产调度', 'production scheduling', 'manufacturing scheduling'] },
    { id: 'jssp', terms: ['jssp', 'job shop scheduling problem', 'job-shop scheduling problem', '作业车间调度'] },
    { id: 'fjsp', terms: ['fjsp', 'flexible job shop scheduling problem', 'flexible job-shop scheduling problem', '柔性作业车间调度'] },
    { id: 'milp', terms: ['milp', 'mixed integer linear programming', 'mixed-integer linear programming', '混合整数线性规划', '混合整数规划'] },
    { id: 'cp-sat', terms: ['cp-sat', 'cpsat', 'constraint programming', '约束规划', '约束规划求解'] },
    { id: 'rolling-horizon', terms: ['滚动时域', '滚动时域优化', 'rolling horizon', 'rolling-horizon'] },
    { id: 'rescheduling', terms: ['动态重调度', '重调度', 'dynamic rescheduling', 'rescheduling'] },
    { id: 'discrete-event-simulation', terms: ['离散事件仿真', 'discrete event simulation', 'discrete-event simulation'] },
    { id: 'digital-twin', terms: ['数字孪生', 'digital twin', 'digital-twin'] },
    { id: 'finite-buffer', terms: ['有限缓冲区', '有限缓冲', 'finite buffer', 'finite-buffer', 'limited buffer'] },
    { id: 'bottleneck', terms: ['生产瓶颈', '瓶颈识别', 'bottleneck', 'bottleneck detection'] },
    { id: 'multi-vehicle', terms: ['多车协同', 'multi-vehicle', 'multi vehicle', 'multi-vehicle coordination'] },
    { id: 'dispatching-rule', terms: ['派工规则', '启发式调度', 'dispatching rule', 'dispatch rule', 'heuristic scheduling'] }
  ];

  // 相关概念：只用于“补充召回”（低权重、不得冒充标题命中），不参与整串等价扩展。
  // 典型：AGV↔RGV 是两种不同的物流装备；IQL↔CQL 是两种不同的离线 RL 算法。
  const RELATED_PAIRS = [
    ['agv', 'rgv'],
    ['rolling-horizon', 'rescheduling'],
    ['jssp', 'fjsp'],
    ['offline-rl', 'iql'],
    ['offline-rl', 'cql'],
    ['iql', 'cql'],
    ['imitation-learning', '行为克隆'],
    ['imitation-learning', 'behavior cloning'],
    ['hand-eye', 'eye-in-hand'],
    ['hand-eye', 'eye-to-hand'],
    ['grasp', '抓取检测'],
    ['grasp', 'grasp detection']
  ];

  const MAX_QUERY_VARIANTS = 6;     // 单次查询最多生成的等价整串候选
  const LATIN_MIN_LENGTH = 3;       // 拉丁字母别名至少 3 字符，避免 2 字符词在长文里误命中

  function normalizeTerm(value) {
    let s = String(value == null ? '' : value);
    // 全角 ASCII → 半角，中文用户从输入法直接输入的“ＲＯＳ２”也能归一
    s = s.replace(/[\uFF01-\uFF5E]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
    });
    return s.toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function aliasEligible(term) {
    if (!term) return false;
    const cjk = /[\u4e00-\u9fff]/.test(term);
    return cjk ? term.length >= 2 : term.length >= LATIN_MIN_LENGTH;
  }

  // 规范化 → 等价写法（含自身），只保留有资格参与扩展的写法
  const TERM_INDEX = (function () {
    const map = Object.create(null);
    ALIAS_GROUPS.forEach(function (group) {
      const forms = group.terms.map(normalizeTerm).filter(aliasEligible);
      forms.forEach(function (form) {
        if (!map[form]) map[form] = [];
        forms.forEach(function (other) { if (other !== form && map[form].indexOf(other) === -1) map[form].push(other); });
      });
    });
    return map;
  })();

  function variantsOf(term) {
    const key = normalizeTerm(term);
    return TERM_INDEX[key] ? TERM_INDEX[key].slice() : [];
  }

  // 相关概念索引：规范化写法 → 相关写法（对称，单跳）。
  const GROUP_BY_ID = (function () {
    const map = Object.create(null);
    ALIAS_GROUPS.forEach(function (group) { map[group.id] = group.terms.map(normalizeTerm).filter(aliasEligible); });
    return map;
  })();

  const RELATED_INDEX = (function () {
    const map = Object.create(null);
    const link = function (a, b) {
      if (!a || !b || a === b) return;
      if (!map[a]) map[a] = [];
      if (map[a].indexOf(b) === -1) map[a].push(b);
    };
    RELATED_PAIRS.forEach(function (pair) {
      const left = GROUP_BY_ID[pair[0]] || [normalizeTerm(pair[0])];
      const right = GROUP_BY_ID[pair[1]] || [normalizeTerm(pair[1])];
      left.filter(aliasEligible).forEach(function (l) {
        right.filter(aliasEligible).forEach(function (r) { link(l, r); link(r, l); });
      });
    });
    return map;
  })();

  function relatedOf(term) {
    const key = normalizeTerm(term);
    return RELATED_INDEX[key] ? RELATED_INDEX[key].slice() : [];
  }

  function tokenGroups(tokens) {
    return (tokens || []).map(function (t) {
      return { token: t, variants: [t].concat(variantsOf(t)), related: relatedOf(t) };
    });
  }

  // 整串等价候选：把查询里出现的某个别名换成同组其它写法。
  // 这是唯一会生成新查询文本的入口，数量有硬上限。
  function expandQuery(raw, tokens) {
    const text = normalizeTerm(raw);
    if (!text) return [];
    const out = [];
    const push = function (v) {
      const s = normalizeTerm(v);
      if (!s || s === text || out.indexOf(s) !== -1) return;
      if (out.length < MAX_QUERY_VARIANTS) out.push(s);
    };
    const list = [text].concat((tokens || []).map(normalizeTerm));
    list.forEach(function (term) {
      const alts = variantsOf(term);
      if (!alts.length) return;
      alts.forEach(function (alt) {
        if (term === text) { push(alt); return; }
        if (text.indexOf(term) === -1) return;
        push(text.split(term).join(alt));
      });
    });
    return out;
  }

  function sanitizeSlug(value) {
    return String(value == null ? '' : value).trim();
  }

  // 技术入口索引：只从运行时模型派生，模型里没有的目标不会生成入口。
  function buildEntries(input) {
    const data = input || {};
    const model = data.model;
    const out = [];
    if (!model) return out;

    const series = (Array.isArray(model.core) ? model.core : [])
      .concat(Array.isArray(model.extras) ? model.extras : []);
    series.forEach(function (s) {
      const slug = sanitizeSlug(s && s.slug);
      const name = sanitizeSlug(s && s.name);
      if (!slug || !name) return;
      out.push({
        type: 'series',
        id: slug,
        title: name,
        code: sanitizeSlug(s.code),
        desc: String((s && s.positioning) || ''),
        terms: [sanitizeSlug(s.code), '技术系列', '系列'],
        targetUrl: '#/tech/series/' + encodeURIComponent(slug),
        kindLabel: '系列'
      });
    });

    (Array.isArray(model.routes) ? model.routes : []).forEach(function (r) {
      const slug = sanitizeSlug(r && r.slug);
      const title = sanitizeSlug(r && r.title);
      if (!slug || !title) return;
      const labs = [];
      (r.stages || []).forEach(function (stage) {
        (stage && stage.labs || []).forEach(function (lab) { if (lab && lab.label) labs.push(String(lab.label)); });
      });
      out.push({
        type: 'route',
        id: slug,
        title: title,
        code: sanitizeSlug(r.code),
        desc: [String(r.goal || ''), String(r.short || '')].filter(Boolean).join(' '),
        terms: [sanitizeSlug(r.code), String(r.short || ''), '学习路线', '路线'].concat(labs),
        targetUrl: '#/tech/route/' + encodeURIComponent(slug),
        kindLabel: '路线'
      });
    });

    (Array.isArray(data.labs) ? data.labs : []).forEach(function (lab) {
      const slug = sanitizeSlug(lab && lab.slug);
      const title = sanitizeSlug(lab && lab.title);
      if (!slug || !title) return;
      out.push({
        type: 'lab',
        id: slug,
        title: title,
        code: '',
        desc: String(lab.description || ''),
        terms: (lab.aliases || []).map(String).concat(['交互实验室', '实验室']),
        targetUrl: '#/lab/' + encodeURIComponent(slug),
        kindLabel: '实验室'
      });
    });

    return out;
  }

  return {
    ALIAS_GROUPS: ALIAS_GROUPS,
    RELATED_PAIRS: RELATED_PAIRS,
    MAX_QUERY_VARIANTS: MAX_QUERY_VARIANTS,
    normalizeTerm: normalizeTerm,
    variantsOf: variantsOf,
    relatedOf: relatedOf,
    tokenGroups: tokenGroups,
    expandQuery: expandQuery,
    buildEntries: buildEntries
  };
});
