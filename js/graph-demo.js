/**
 * graph-demo.js — Batch 9B-2 知识图谱交互层（原生 SVG，无第三方图可视化框架）。
 *
 * 契约：
 *  - mount(root, index, {Related, isCurrent}) 挂载；unmount() 幂等清理
 *    （rAF / 定时器 / window 级监听器 / 拖动状态 / 失效异步），路由退出时由 router 调用。
 *  - 所有节点标题、关系理由、搜索文本按不可信数据处理：一律 textContent / escapeHtml，
 *    跳转链接仅允许 '#/' 站内路由或 'notes/*.html' 静态笔记页，杜绝 javascript: 等协议。
 *  - 布局确定性（knowledge-graph.js），无连续力导向迭代；rAF 仅用于拖动节流。
 *  - 默认可见边裁剪只作用于推断边，且如实标注裁剪数量；真实引用/系列关系永不隐藏。
 */
(function () {
  'use strict';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let active = null;

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeHref(href) {
    const h = String(href || '');
    if (h.indexOf('#/') === 0) return h;
    if (/^notes\/[a-z0-9-]+\.html$/.test(h)) return h;
    return '';
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function svgEl(tag, attrs) {
    const n = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }

  function unmount() {
    if (active) { const a = active; active = null; a.destroy(); }
  }

  function mount(root, index, opts) {
    unmount();
    const KG = window.KnowledgeGraph;
    const Related = opts && opts.Related;
    const isCurrent = (opts && opts.isCurrent) || function () { return true; };
    const t0 = performance.now();
    const model = KG.buildModel(index, Related, {});
    const t1 = performance.now();
    const lay = KG.layout(model, {});
    const t2 = performance.now();

    const state = {
      filters: { types: [], kinds: [], query: '' },
      selected: '', localMode: false, listMode: false,
      view: { x: -lay.world.width / 2, y: -lay.world.height / 2, w: lay.world.width, h: lay.world.height },
      hover: '', raf: 0, pointers: new Map(), drag: null, pinch: null, destroyed: false,
      lastNodes: [], matchKeys: new Set(), nodeEls: new Map(), labelEls: [],
      subgraphKey: '', subgraph: null, oneHopCache: new Map()
    };
    const typeLabels = (Related && Related.TYPE_LABELS) || {};
    // 孤立口径与构建索引一致：无显式引用且无同系列（推断关联不计入孤立判定）
    const isolatedSet = new Set(model.isolatedKeys || []);

    // ---------- DOM 骨架 ----------
    root.innerHTML = '';
    root.classList.add('graph-mounted');
    const toolbar = el('div', 'graph-toolbar');
    const typeBar = el('div', 'graph-chips');
    typeBar.setAttribute('role', 'group');
    typeBar.setAttribute('aria-label', '按内容类型筛选');
    const kindBar = el('div', 'graph-chips');
    kindBar.setAttribute('role', 'group');
    kindBar.setAttribute('aria-label', '按关系类型筛选');
    const searchWrap = el('div', 'graph-search');
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'graph-search-input';
    search.placeholder = '搜索节点标题 / ID…';
    search.setAttribute('aria-label', '搜索图谱节点');
    searchWrap.appendChild(search);
    const actions = el('div', 'graph-actions');
    const btnLocal = el('button', 'editor-btn', '一跳邻居');
    btnLocal.type = 'button'; btnLocal.disabled = true;
    btnLocal.setAttribute('aria-pressed', 'false');
    const btnReset = el('button', 'editor-btn', '重置视图');
    btnReset.type = 'button';
    const btnList = el('button', 'editor-btn', '列表视图');
    btnList.type = 'button';
    btnList.setAttribute('aria-pressed', 'false');
    actions.appendChild(btnLocal); actions.appendChild(btnReset); actions.appendChild(btnList);
    toolbar.appendChild(typeBar); toolbar.appendChild(kindBar);
    toolbar.appendChild(searchWrap); toolbar.appendChild(actions);

    const notice = el('div', 'graph-notice');
    notice.setAttribute('role', 'status');
    const statsLine = el('div', 'graph-stats');
    const stage = el('div', 'graph-stage');
    const svg = svgEl('svg', { class: 'graph-svg', role: 'img', 'aria-label': '知识图谱画布：节点与关系' });
    svg.style.touchAction = 'none';
    const defs = svgEl('defs', {});
    const marker = svgEl('marker', { id: 'graphArrow', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
    marker.appendChild(svgEl('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'graph-arrow-head' }));
    defs.appendChild(marker);
    svg.appendChild(defs);
    const gEdges = svgEl('g', { class: 'graph-edges' });
    const gNodes = svgEl('g', { class: 'graph-nodes' });
    svg.appendChild(gEdges); svg.appendChild(gNodes);
    stage.appendChild(svg);
    const listBox = el('div', 'graph-list');
    listBox.hidden = true;
    listBox.setAttribute('role', 'list');
    listBox.setAttribute('aria-label', '图谱节点列表（键盘可用）');
    stage.appendChild(listBox);
    const detail = el('aside', 'graph-detail');
    detail.hidden = true;
    detail.setAttribute('aria-label', '选中节点详情');
    stage.appendChild(detail);
    root.appendChild(toolbar); root.appendChild(notice); root.appendChild(statsLine); root.appendChild(stage);

    // ---------- 筛选 chips ----------
    const typeCounts = {};
    model.nodes.forEach(function (n) { typeCounts[n.type] = (typeCounts[n.type] || 0) + 1; });
    KG.TYPE_ORDER.forEach(function (t) {
      if (!typeCounts[t]) return;
      const b = el('button', 'graph-chip graph-chip-' + t, (typeLabels[t] || t) + ' ' + typeCounts[t]);
      b.type = 'button'; b.setAttribute('aria-pressed', 'false'); b.dataset.type = t;
      b.addEventListener('click', function () {
        const i = state.filters.types.indexOf(t);
        if (i === -1) state.filters.types.push(t); else state.filters.types.splice(i, 1);
        b.setAttribute('aria-pressed', i === -1 ? 'true' : 'false');
        b.classList.toggle('on', i === -1);
        render();
      });
      typeBar.appendChild(b);
    });
    const kindMeta = { explicit: '显式引用', series: '同系列', inferred: '推断关联' };
    KG.KIND_ORDER.forEach(function (k) {
      const b = el('button', 'graph-chip graph-chip-kind-' + k, kindMeta[k]);
      b.type = 'button'; b.setAttribute('aria-pressed', 'false'); b.dataset.kind = k;
      b.addEventListener('click', function () {
        const i = state.filters.kinds.indexOf(k);
        if (i === -1) state.filters.kinds.push(k); else state.filters.kinds.splice(i, 1);
        b.setAttribute('aria-pressed', i === -1 ? 'true' : 'false');
        b.classList.toggle('on', i === -1);
        render();
      });
      kindBar.appendChild(b);
    });

    // ---------- 视图 ----------
    function applyView() {
      svg.setAttribute('viewBox', state.view.x + ' ' + state.view.y + ' ' + state.view.w + ' ' + state.view.h);
    }
    function resetView() {
      state.view = { x: -lay.world.width / 2, y: -lay.world.height / 2, w: lay.world.width, h: lay.world.height };
      applyView(); updateLabels();
    }
    function centerOn(key, w) {
      const p = lay.positions[key];
      if (!p) return;
      const width = w || Math.min(state.view.w, 420);
      state.view = { x: p.x - width / 2, y: p.y - width / 2, w: width, h: width };
      applyView(); updateLabels();
    }
    function clientToWorld(cx, cy) {
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) return { x: state.view.x, y: state.view.y };
      return {
        x: state.view.x + (cx - r.left) / r.width * state.view.w,
        y: state.view.y + (cy - r.top) / r.height * state.view.h
      };
    }
    function zoomAt(cx, cy, factor) {
      const before = clientToWorld(cx, cy);
      const w = Math.max(60, Math.min(lay.world.width * 2.5, state.view.w * factor));
      const scale = w / state.view.w;
      state.view = { x: before.x - (before.x - state.view.x) * scale, y: before.y - (before.y - state.view.y) * scale, w: w, h: w };
      applyView(); updateLabels();
    }

    // ---------- 渲染 ----------
    function currentSubgraph() {
      const typesKey = state.filters.types.slice().sort().join(',');
      const kindsKey = state.filters.kinds.slice().sort().join(',');
      const cacheKey = (state.localMode && state.selected ? '1:' + state.selected : '0') + '|' + typesKey + '|' + kindsKey;
      if (state.subgraph && state.subgraphKey === cacheKey) return state.subgraph;
      let base;
      if (state.localMode && state.selected && model.byKey[state.selected]) {
        let hop = state.oneHopCache.get(state.selected);
        if (!hop) {
          hop = KG.oneHop(model, state.selected);
          if (state.oneHopCache.size >= 8) {
            const firstKey = state.oneHopCache.keys().next().value;
            state.oneHopCache.delete(firstKey);
          }
          state.oneHopCache.set(state.selected, hop);
        }
        base = hop;
      } else {
        base = { nodes: model.nodes, edges: model.edges };
      }
      const types = state.filters.types.length ? new Set(state.filters.types) : null;
      const kinds = state.filters.kinds.length ? new Set(state.filters.kinds) : null;
      const nodes = types ? base.nodes.filter(function (n) { return types.has(n.type); }) : base.nodes;
      const vis = new Set(nodes.map(function (n) { return n.key; }));
      const edges = base.edges.filter(function (e) { return (!kinds || kinds.has(e.kind)) && vis.has(e.a) && vis.has(e.b); });
      const sub = { nodes: nodes, edges: edges, byKey: model.byKey, adjacency: model.adjacency };
      const capped = KG.capEdges(sub, KG.DEFAULT_EDGE_CAP);
      const g = { nodes: nodes, edges: capped.edges, trimmed: capped.trimmedInferred, totalInferred: capped.totalInferred };
      state.subgraphKey = cacheKey;
      state.subgraph = g;
      return g;
    }

    function matchKeysFor(nodes) {
      const q = state.filters.query.trim().toLowerCase();
      if (!q) return new Set();
      const out = new Set();
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.title.toLowerCase().indexOf(q) !== -1 || n.refId.toLowerCase().indexOf(q) !== -1) out.add(n.key);
      }
      return out;
    }

    function updateStatsLine() {
      const s = model.stats;
      statsLine.textContent = '节点 ' + s.nodes + ' · 显式引用 ' + s.explicit + ' · 同系列 ' + s.series +
        ' · 推断关联 ' + s.inferred + ' · 孤立节点 ' + s.isolated +
        (s.unresolved ? ' · 未解析引用 ' + s.unresolved : '') +
        (state.localMode && state.selected ? ' · 当前：一跳局部视图' : '');
      btnLocal.disabled = !state.selected;
    }

    function render() {
      if (state.destroyed || !isCurrent()) return;
      const g = currentSubgraph();
      state.lastNodes = g.nodes;
      const matchKeys = matchKeysFor(g.nodes);
      state.matchKeys = matchKeys;

      // 边：一次性拼 SVG 标记（比逐节点 createElementNS/appendChild 快一个量级，DOM 结构保持一致）
      const r = 7;
      const edgeParts = [];
      for (let ei = 0; ei < g.edges.length; ei++) {
        const e = g.edges[ei];
        const pa = lay.positions[e.a], pb = lay.positions[e.b];
        if (!pa || !pb) continue;
        const dx = pb.x - pa.x, dy = pb.y - pa.y;
        const len = Math.sqrt(dx * dx + dy * dy) || 1;
        const ux = dx / len, uy = dy / len;
        const trim = r + (e.kind === 'explicit' ? 4 : 0);
        const title = e.kind === 'explicit' ? '显式引用（' + (e.via === 'wikilink' ? 'WikiLink' : '正文链接') + '）'
          : e.kind === 'series' ? '同系列：' + e.series
          : '推断关联（算法推荐，非正文引用）' + (e.reasons && e.reasons.length ? '：' + e.reasons.join('；') : '');
        edgeParts.push('<line x1="' + (pa.x + ux * r) + '" y1="' + (pa.y + uy * r) +
          '" x2="' + (pb.x - ux * trim) + '" y2="' + (pb.y - uy * trim) +
          '" class="graph-edge graph-edge-' + escapeHtml(e.kind) + '"' +
          (e.kind === 'explicit' ? ' marker-end="url(#graphArrow)"' : '') +
          '><title>' + escapeHtml(title) + '</title></line>');
      }
      gEdges.innerHTML = edgeParts.join('');

      // 节点
      const nodeParts = [];
      const renderedKeys = [];
      for (let ni = 0; ni < g.nodes.length; ni++) {
        const n = g.nodes[ni];
        const p = lay.positions[n.key];
        if (!p) continue;
        renderedKeys.push(n.key);
        let cls = 'graph-node graph-node-' + n.type;
        if (n.key === state.selected) cls += ' selected';
        if (matchKeys.has(n.key)) cls += ' match';
        if (isolatedSet.has(n.key)) cls += ' isolated';
        const title = n.title + '（' + (typeLabels[n.type] || n.type) + (n.example ? ' · 示例' : '') + '）';
        const labelText = n.title.length > 18 ? n.title.slice(0, 17) + '…' : n.title;
        nodeParts.push('<g class="' + escapeHtml(cls) + '" data-key="' + escapeHtml(n.key) + '">' +
          '<title>' + escapeHtml(title) + '</title>' +
          '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (n.type === 'post' ? 7 : 5.5) + '" class="graph-dot"' +
          (n.example ? ' stroke-dasharray="2 2"' : '') + '></circle>' +
          '<text x="' + p.x + '" y="' + (p.y - 10) + '" class="graph-label">' + escapeHtml(labelText) + '</text></g>');
      }
      gNodes.innerHTML = nodeParts.join('');
      const labelNodes = gNodes.querySelectorAll('.graph-label');
      const nodeEls = new Map();
      const labelEls = new Array(renderedKeys.length);
      for (let i = 0; i < renderedKeys.length; i++) {
        const key = renderedKeys[i];
        const grp = labelNodes[i].parentNode;
        nodeEls.set(key, grp);
        labelEls[i] = { key: key, el: labelNodes[i], shown: null };
      }
      state.nodeEls = nodeEls;
      state.labelEls = labelEls;

      // 裁剪与统计提示（如实标注）
      notice.textContent = g.trimmed > 0
        ? '已裁剪 ' + g.trimmed + ' 条低分推断边（推断边共 ' + g.totalInferred + ' 条）；显式引用与同系列关系全部显示。裁剪仅为展示层限制，被裁剪的关系依然存在。'
        : '';
      notice.hidden = !g.trimmed;
      updateStatsLine();
      if (state.listMode) renderList(g.nodes);
      updateLabels();
      applyView();
    }

    // 搜索只改变高亮（match）与标签可见性，不重建节点/边 DOM
    function applyQueryHighlight() {
      const matchKeys = matchKeysFor(state.lastNodes);
      const prev = state.matchKeys;
      state.matchKeys = matchKeys;
      if (prev) {
        prev.forEach(function (key) {
          if (!matchKeys.has(key)) {
            const grp = state.nodeEls.get(key);
            if (grp) grp.classList.remove('match');
          }
        });
      }
      matchKeys.forEach(function (key) {
        if (prev && prev.has(key)) return;
        const grp = state.nodeEls.get(key);
        if (grp) grp.classList.add('match');
      });
      updateLabels();
    }

    function updateLabels() {
      const zoomed = state.view.w < 380;
      const q = state.filters.query;
      const matchKeys = state.matchKeys;
      const labelEls = state.labelEls;
      let shown = 0;
      for (let i = 0; i < labelEls.length; i++) {
        const it = labelEls[i];
        const on = it.key === state.selected || it.key === state.hover ||
          (zoomed && shown < 60) ||
          (q && matchKeys.has(it.key));
        if (it.shown !== on) {
          it.el.style.display = on ? '' : 'none';
          it.shown = on;
        }
        if (on) shown++;
      }
    }

    function renderList(nodes) {
      const q = state.filters.query.trim();
      const visible = q ? nodes.filter(function (n) { return state.matchKeys.has(n.key); }) : nodes;
      state.listBuiltKey = state.filters.query + '|' + state.filters.types.join(',') + '|' + state.filters.kinds.join(',') + '|' + state.localMode + '|' + state.selected;
      if (!visible.length) {
        listBox.innerHTML = '<div class="graph-list-empty">没有匹配的节点</div>';
        return;
      }
      const parts = [];
      for (let i = 0; i < visible.length; i++) {
        const n = visible[i];
        const meta = (typeLabels[n.type] || n.type) +
          (n.example ? ' · 示例' : '') +
          (isolatedSet.has(n.key) ? ' · 孤立节点' : '');
        parts.push('<button type="button" role="listitem" class="graph-list-item' + (n.key === state.selected ? ' selected' : '') +
          '" data-key="' + escapeHtml(n.key) + '"><span class="graph-list-title">' + escapeHtml(n.title) +
          '</span><span class="graph-list-meta">' + escapeHtml(meta) + '</span></button>');
      }
      listBox.innerHTML = parts.join('');
    }

    function updateListSelection(prevKey, nextKey) {
      if (!state.listMode) return;
      if (prevKey) {
        const prevEl = listBox.querySelector('.graph-list-item[data-key="' + cssEscape(prevKey) + '"]');
        if (prevEl) prevEl.classList.remove('selected');
      }
      if (nextKey) {
        const nextEl = listBox.querySelector('.graph-list-item[data-key="' + cssEscape(nextKey) + '"]');
        if (nextEl) nextEl.classList.add('selected');
      }
    }

    function cssEscape(v) {
      return (typeof CSS !== 'undefined' && CSS.escape)
        ? CSS.escape(v)
        : String(v).replace(/["\\]/g, function (c) { return '\\' + c; });
    }

    // ---------- 选中与详情 ----------
    function select(key) {
      const prev = state.selected;
      const wasLocal = state.localMode;
      state.selected = key || '';
      if (!state.selected) {
        state.localMode = false;
        btnLocal.setAttribute('aria-pressed', 'false');
        btnLocal.classList.remove('on');
      }
      renderDetail();
      if (state.localMode || wasLocal) {
        // 一跳局部视图的可见子图随选中节点变化（含关闭局部视图时恢复全图），必须重建
        render();
        return;
      }
      if (prev !== state.selected) {
        const prevEl = prev ? state.nodeEls.get(prev) : null;
        if (prevEl) prevEl.classList.remove('selected');
        const nextEl = state.selected ? state.nodeEls.get(state.selected) : null;
        if (nextEl) nextEl.classList.add('selected');
        updateListSelection(prev, state.selected);
      }
      updateStatsLine();
      updateLabels();
    }
    function renderDetail() {
      detail.textContent = '';
      if (!state.selected || !model.byKey[state.selected]) { detail.hidden = true; return; }
      const n = model.byKey[state.selected];
      detail.hidden = false;
      const head = el('div', 'graph-detail-head');
      head.appendChild(el('h3', 'graph-detail-title', n.title));
      const close = el('button', 'graph-detail-close', '✕');
      close.type = 'button'; close.setAttribute('aria-label', '关闭详情');
      close.addEventListener('click', function () { select(''); });
      head.appendChild(close);
      detail.appendChild(head);
      const meta = el('div', 'graph-detail-meta', (typeLabels[n.type] || n.type) + (n.example ? ' · 示例项目（文案未经独立验证）' : ''));
      detail.appendChild(meta);
      const href = safeHref(n.href);
      if (href) {
        const a = el('a', 'graph-detail-link', '打开内容 →');
        a.href = href;
        detail.appendChild(a);
      } else {
        detail.appendChild(el('div', 'graph-detail-nohref', '该节点暂无有效跳转目标'));
      }
      const rels = KG.nodeRelations(model, state.selected);
      if (!rels.length) {
        detail.appendChild(el('p', 'graph-detail-empty', '该节点暂无任何关联（显式引用 / 同系列 / 推断关联）。'));
      } else {
        const ul = el('ul', 'graph-detail-rels');
        rels.forEach(function (r) {
          const li = el('li', 'graph-detail-rel');
          const btn = el('button', 'graph-rel-btn', r.label + ' ' + (r.other ? r.other.title : r.edge.b));
          btn.type = 'button';
          btn.addEventListener('click', function () { if (r.other) { select(r.other.key); centerOn(r.other.key); } });
          li.appendChild(btn);
          li.appendChild(el('div', 'graph-rel-note', r.note));
          ul.appendChild(li);
        });
        detail.appendChild(ul);
      }
    }

    // ---------- 交互事件 ----------
    function onWheel(ev) {
      ev.preventDefault();
      zoomAt(ev.clientX, ev.clientY, Math.pow(1.15, ev.deltaY > 0 ? 1 : -1));
    }
    function onPointerDown(ev) {
      if (ev.target.closest && ev.target.closest('.graph-node')) return;
      svg.setPointerCapture && svg.setPointerCapture(ev.pointerId);
      state.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (state.pointers.size === 1) {
        state.drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, vx: state.view.x, vy: state.view.y };
      } else if (state.pointers.size === 2) {
        const pts = Array.from(state.pointers.values());
        state.pinch = { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), w: state.view.w };
        state.drag = null;
      }
    }
    function onPointerMove(ev) {
      if (!state.pointers.has(ev.pointerId)) return;
      state.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (state.pinch && state.pointers.size === 2) {
        const pts = Array.from(state.pointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const targetW = Math.max(60, Math.min(lay.world.width * 2.5, state.pinch.w * state.pinch.dist / dist));
        zoomAt(mid.x, mid.y, targetW / state.view.w);
        return;
      }
      if (state.drag && ev.pointerId === state.drag.id) {
        const d = state.drag;
        const rect = svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const dx = (ev.clientX - d.x) / rect.width * state.view.w;
        const dy = (ev.clientY - d.y) / rect.height * state.view.h;
        state.view.x = d.vx - dx;
        state.view.y = d.vy - dy;
        if (!state.raf) {
          state.raf = requestAnimationFrame(function () {
            state.raf = 0;
            if (!state.destroyed) applyView();
          });
        }
      }
    }
    function onPointerUp(ev) {
      state.pointers.delete(ev.pointerId);
      if (state.pointers.size < 2) state.pinch = null;
      if (state.drag && state.drag.id === ev.pointerId) state.drag = null;
    }
    function onSearchInput() {
      state.filters.query = search.value || '';
      if (state.nodeEls && state.nodeEls.size) {
        applyQueryHighlight();
        if (state.listMode) renderList(state.lastNodes);
      } else {
        render();
      }
    }
    function onSearchKey(ev) {
      if (ev.key !== 'Enter') return;
      const q = state.filters.query.trim().toLowerCase();
      if (!q) return;
      const hit = state.lastNodes.find(function (n) {
        return n.title.toLowerCase().indexOf(q) !== -1 || n.refId.toLowerCase().indexOf(q) !== -1;
      });
      if (hit) { select(hit.key); centerOn(hit.key); }
    }
    function onListKey(ev) {
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
      const items = Array.from(listBox.querySelectorAll('.graph-list-item'));
      const i = items.indexOf(document.activeElement);
      if (i === -1) return;
      ev.preventDefault();
      const next = items[Math.max(0, Math.min(items.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)))];
      if (next) next.focus();
    }
    function nodeKeyFromEvent(ev) {
      const t = ev.target;
      const grp = (t && t.closest) ? t.closest('.graph-node') : null;
      return grp ? (grp.getAttribute('data-key') || '') : '';
    }
    function onNodesClick(ev) {
      const k = nodeKeyFromEvent(ev);
      if (!k) return;
      ev.stopPropagation();
      select(k);
    }
    function onNodesOver(ev) {
      const k = nodeKeyFromEvent(ev);
      if (k && state.hover !== k) { state.hover = k; updateLabels(); }
    }
    function onNodesLeave() {
      if (state.hover) { state.hover = ''; updateLabels(); }
    }
    function onListClick(ev) {
      const t = (ev.target && ev.target.closest) ? ev.target.closest('.graph-list-item') : null;
      if (!t) return;
      const k = t.getAttribute('data-key');
      if (k) { select(k); centerOn(k); }
    }
    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('pointerdown', onPointerDown);
    svg.addEventListener('pointermove', onPointerMove);
    gNodes.addEventListener('click', onNodesClick);
    gNodes.addEventListener('pointerover', onNodesOver);
    gNodes.addEventListener('pointerleave', onNodesLeave);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    search.addEventListener('input', onSearchInput);
    search.addEventListener('keydown', onSearchKey);
    listBox.addEventListener('keydown', onListKey);
    listBox.addEventListener('click', onListClick);
    btnReset.addEventListener('click', resetView);
    btnLocal.addEventListener('click', function () {
      if (!state.selected) return;
      state.localMode = !state.localMode;
      btnLocal.setAttribute('aria-pressed', state.localMode ? 'true' : 'false');
      btnLocal.classList.toggle('on', state.localMode);
      render();
      if (state.localMode) centerOn(state.selected, 500);
    });
    btnList.addEventListener('click', function () {
      state.listMode = !state.listMode;
      btnList.setAttribute('aria-pressed', state.listMode ? 'true' : 'false');
      btnList.classList.toggle('on', state.listMode);
      listBox.hidden = !state.listMode;
      svg.style.display = state.listMode ? 'none' : '';
      if (state.listMode) {
        renderList(state.lastNodes);
        const first = listBox.querySelector('.graph-list-item');
        if (first) first.focus();
      }
    });

    function destroy() {
      state.destroyed = true;
      if (state.raf) cancelAnimationFrame(state.raf);
      state.raf = 0;
      state.pointers.clear();
      state.drag = null;
      state.pinch = null;
      state.nodeEls.clear();
      state.labelEls = [];
      state.lastNodes = [];
      state.matchKeys = new Set();
      state.oneHopCache.clear();
      state.subgraph = null;
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      svg.removeEventListener('wheel', onWheel);
      svg.removeEventListener('pointerdown', onPointerDown);
      svg.removeEventListener('pointermove', onPointerMove);
      gNodes.removeEventListener('click', onNodesClick);
      gNodes.removeEventListener('pointerover', onNodesOver);
      gNodes.removeEventListener('pointerleave', onNodesLeave);
      search.removeEventListener('input', onSearchInput);
      search.removeEventListener('keydown', onSearchKey);
      listBox.removeEventListener('keydown', onListKey);
      listBox.removeEventListener('click', onListClick);
      root.innerHTML = '';
      root.classList.remove('graph-mounted');
    }

    resetView();
    render();
    window.__graphPerf = {
      modelMs: Math.round(t1 - t0), layoutMs: Math.round(t2 - t1),
      nodes: model.nodes.length, edges: model.edges.length,
      visibleEdges: currentSubgraph().edges.length
    };
    const instance = { destroy: destroy, state: state, model: model, select: select, centerOn: centerOn, resetView: resetView };
    active = instance;
    return instance;
  }

  window.GraphDemo = { mount: mount, unmount: unmount };
})();