/**
 * M3C-3：个人学习进度与继续学习（纯计算层）
 *
 * 职责：
 *   - 把 TechNavigation.buildModel() 的路线模型 + Knowledge.snapshot() 的只读快照
 *     计算成路线/阶段进度与确定性的「下一篇」目标；
 *   - 不读写 IndexedDB、不访问 DOM、不维护第二套学习数据库。
 *
 * 口径（与报告保持一致）：
 *   - 路线分母 = route.uniqueIds 中当前有效核心文章稳定 ID 去重集合；
 *   - 阶段分母 = stage.articles 中当前有效核心文章稳定 ID 去重集合；
 *   - 只有 readState === 'done' 计为已读完成，readState === 'reading' 计为阅读中；
 *     浏览历史 / 收藏 / 待读不参与推断；
 *   - 学习序列按路线导览 → 阶段核心文章 → 路线终点案例的既有编排顺序去重；
 *   - 只有在 snapshot.complete === true 时才给出确认过的统计与下一步；
 *     不完整或不可用时绝不把缺记录当成确认未读。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LearningProgress = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MIN_RESUME = 0.05;
  const MAX_RESUME = 0.95;

  function toStr(v) {
    return v == null ? '' : String(v);
  }

  function clampProgress(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1, n));
  }

  function dedupeIds(list) {
    const out = [];
    const seen = Object.create(null);
    (Array.isArray(list) ? list : []).forEach(function (raw) {
      const id = toStr(raw);
      if (!id || seen[id]) return;
      seen[id] = true;
      out.push(id);
    });
    return out;
  }

  function classifyRecord(rec) {
    if (!rec) return { state: 'none', progress: 0 };
    if (rec.readState === 'done') return { state: 'done', progress: 1 };
    if (rec.readState === 'reading') {
      return { state: 'reading', progress: clampProgress(rec.progress) };
    }
    // readState=none / 缺省：浏览次数、收藏、待读都不能冒充阅读进度
    return { state: 'none', progress: 0 };
  }

  function isResumable(rec) {
    const cls = classifyRecord(rec);
    return cls.state === 'reading' && cls.progress >= MIN_RESUME && cls.progress < MAX_RESUME;
  }

  function validTs(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function recordMap(rows) {
    const map = new Map();
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (!r || typeof r !== 'object' || r.type !== 'post') return;
      const id = toStr(r.refId).trim();
      if (!id) return;
      const prev = map.get(id);
      if (!prev || validTs(r.updatedAt) > validTs(prev.updatedAt)) {
        map.set(id, r);
      }
    });
    return map;
  }

  function normalizeSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
      return {
        status: 'unavailable',
        rows: [],
        complete: false,
        warning: '本地阅读进度暂不可用'
      };
    }
    const rows = Array.isArray(snapshot.rows) ? snapshot.rows : [];
    if (snapshot.complete !== true) {
      return {
        status: 'incomplete',
        rows: rows,
        complete: false,
        warning: toStr(snapshot.warning) || '本地阅读进度数据不完整'
      };
    }
    return {
      status: 'ready',
      rows: rows,
      complete: true,
      warning: ''
    };
  }

  // 路线核心文章：沿用 route.uniqueIds 口径；只保留当前模型里真实可解析的条目。
  function routeCoreIds(route, sequence) {
    const seqIds = Object.create(null);
    sequence.forEach(function (item) { seqIds[item.id] = true; });
    let raw;
    if (route && Array.isArray(route.uniqueIds)) {
      raw = route.uniqueIds;
    } else {
      raw = sequence.map(function (item) { return item.id; });
    }
    return dedupeIds(raw).filter(function (id) { return !!seqIds[id]; });
  }

  function routeSequence(route) {
    const seq = [];
    const seen = Object.create(null);
    function add(list, kind, stage) {
      (Array.isArray(list) ? list : []).forEach(function (article) {
        if (!article) return;
        const id = toStr(article.id);
        if (!id || seen[id]) return;
        seen[id] = true;
        seq.push({
          id: id,
          title: toStr(article.title || id),
          kind: kind,
          stageIndex: stage ? Number(stage.index) : null,
          stageTitle: stage ? toStr(stage.title) : ''
        });
      });
    }
    add(route && route.intro, 'intro', null);
    const stages = Array.isArray(route && route.stages) ? route.stages : [];
    stages.forEach(function (stage) { add(stage && stage.articles, 'stage', stage); });
    add(route && route.cases, 'case', null);
    return seq;
  }

  function stageCoreIds(stage) {
    const raw = (stage && Array.isArray(stage.articles) ? stage.articles : [])
      .map(function (a) { return a && a.id; });
    return dedupeIds(raw);
  }

  function countState(ids, byId) {
    let done = 0;
    let reading = 0;
    let readingProgress = 0;
    ids.forEach(function (id) {
      const cls = classifyRecord(byId.get(id));
      if (cls.state === 'done') done++;
      else if (cls.state === 'reading') {
        reading++;
        readingProgress += cls.progress;
      }
    });
    return {
      total: ids.length,
      done: done,
      reading: reading,
      notStarted: Math.max(0, ids.length - done - reading),
      readingProgress: reading ? Math.round((readingProgress / reading) * 100) : 0,
      percent: ids.length ? Math.round((done / ids.length) * 100) : 0
    };
  }

  function progressState(total, done, reading) {
    if (!total) return { state: 'unavailable', stateLabel: '暂不可用' };
    if (done >= total) return { state: 'completed', stateLabel: '已完成' };
    if (done > 0 || reading > 0) return { state: 'learning', stateLabel: '学习中' };
    return { state: 'not_started', stateLabel: '未开始' };
  }

  function snapshotState(status) {
    if (status === 'incomplete') return { state: 'incomplete', stateLabel: '数据不完整' };
    return { state: 'unavailable', stateLabel: '暂不可用' };
  }

  function evaluateRoute(route, snapshot) {
    const r = route || {};
    const snap = normalizeSnapshot(snapshot);
    const sequence = routeSequence(r);
    const coreIds = routeCoreIds(r, sequence);
    const coreSet = Object.create(null);
    coreIds.forEach(function (id) { coreSet[id] = true; });
    const stagesDef = Array.isArray(r.stages) ? r.stages : [];
    const stageIdsList = stagesDef.map(stageCoreIds);

    // 快照完整：按真实记录计算并给出下一步；不完整/不可用：不确认统计、不生成下一步。
    if (snap.status !== 'ready') {
      const degraded = snapshotState(snap.status);
      const stages = stagesDef.map(function (stage, i) {
        const ids = stageIdsList[i];
        return {
          index: Number(stage && stage.index) || i + 1,
          title: toStr(stage && stage.title),
          ids: ids,
          total: ids.length,
          done: 0,
          reading: 0,
          notStarted: ids.length,
          readingProgress: 0,
          percent: 0,
          available: ids.length > 0,
          state: ids.length ? degraded.state : 'unavailable',
          stateLabel: ids.length ? degraded.stateLabel : '暂不可用',
          current: false
        };
      });
      return {
        slug: toStr(r.slug),
        code: toStr(r.code),
        title: toStr(r.title),
        status: snap.status,
        confirmed: false,
        warning: snap.warning || (snap.status === 'incomplete' ? '本地阅读进度数据不完整' : '本地阅读进度暂不可用'),
        state: degraded.state,
        stateLabel: degraded.stateLabel,
        total: coreIds.length,
        done: 0,
        reading: 0,
        notStarted: coreIds.length,
        readingProgress: 0,
        percent: 0,
        complete: false,
        coreReadComplete: false,
        stages: stages,
        next: null,
        currentStageIndex: null,
        sequence: sequence
      };
    }

    const byId = recordMap(snap.rows);
    const core = countState(coreIds, byId);
    const pr = progressState(core.total, core.done, core.reading);

    let next = null;
    if (core.total > 0) {
      for (let i = 0; i < sequence.length; i++) {
        const item = sequence[i];
        if (!coreSet[item.id]) continue;
        const cls = classifyRecord(byId.get(item.id));
        if (cls.state === 'done') continue;
        next = {
          id: item.id,
          title: item.title,
          kind: item.kind,
          stageIndex: item.stageIndex,
          stageTitle: item.stageTitle,
          reading: cls.state === 'reading',
          progress: cls.state === 'reading' ? cls.progress : 0,
          resumable: cls.state === 'reading' && cls.progress >= MIN_RESUME && cls.progress < MAX_RESUME
        };
        break;
      }
    }
    let currentStageIndex = null;
    if (next) {
      for (let i = 0; i < stagesDef.length; i++) {
        if (stageIdsList[i].indexOf(next.id) !== -1) {
          currentStageIndex = Number(stagesDef[i].index) || i + 1;
          break;
        }
      }
    }

    const stages = stagesDef.map(function (stage, i) {
      const ids = stageIdsList[i];
      const c = countState(ids, byId);
      const s = progressState(c.total, c.done, c.reading);
      const idx = Number(stage && stage.index) || i + 1;
      return {
        index: idx,
        title: toStr(stage && stage.title),
        ids: ids,
        total: c.total,
        done: c.done,
        reading: c.reading,
        notStarted: c.notStarted,
        readingProgress: c.readingProgress,
        percent: c.percent,
        available: c.total > 0,
        state: s.state,
        stateLabel: s.stateLabel,
        current: currentStageIndex === idx
      };
    });

    return {
      slug: toStr(r.slug),
      code: toStr(r.code),
      title: toStr(r.title),
      status: 'ready',
      confirmed: true,
      warning: '',
      state: pr.state,
      stateLabel: pr.stateLabel,
      total: core.total,
      done: core.done,
      reading: core.reading,
      notStarted: core.notStarted,
      readingProgress: core.readingProgress,
      percent: core.percent,
      complete: pr.state === 'completed',
      coreReadComplete: pr.state === 'completed',
      stages: stages,
      next: next,
      currentStageIndex: currentStageIndex,
      sequence: sequence
    };
  }

  function evaluateRoutes(model, snapshot) {
    const routes = model && Array.isArray(model.routes) ? model.routes : [];
    return routes.map(function (route) { return evaluateRoute(route, snapshot); });
  }

  return {
    MIN_RESUME: MIN_RESUME,
    MAX_RESUME: MAX_RESUME,
    classifyRecord: classifyRecord,
    isResumable: isResumable,
    recordMap: recordMap,
    routeSequence: routeSequence,
    evaluateRoute: evaluateRoute,
    evaluateRoutes: evaluateRoutes,
    normalizeSnapshot: normalizeSnapshot
  };
});
