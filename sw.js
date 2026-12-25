// Service Worker for blog offline support
// 策略（Batch 6B 起）：
//   - 首屏（app shell + style.css/app.js/data.js/user-posts.js/projects.js）：
//     网络优先；超过 NAV_TIMEOUT_MS 就整份文档改用「安装期快照」CACHE 里的同一版本。
//     导航时只做一次决策，同一文档的首屏子资源沿用该决策；
//     缓存模式只读 CACHE（整个 SW 版本一次性写入），不读逐个回填的 CACHE_RT，
//     因此不会出现"新 HTML + 旧脚本"的混版。
//     若这次网络请求取回的外壳与快照不同（= 服务器有新发布），
//     本次 SW 生命周期内不再使用缓存模式（宁可慢也不给旧内容）。
//   - 其他页面导航 / 静态笔记页：network-first（保证内容及时更新），失败回退缓存
//   - vendor / 静态资源：stale-while-revalidate（先快后新）
//   - 第三方（giscus 等）：不拦截
//   - M5A 旧客户端隔离：新 SW 激活时优先判定现存页面版本；旧页面/未知页面
//     不允许再静默拉取新版本的 JS/CSS/数据（返回受控 503 + 通知页面刷新），
//     避免 V1 页面 + V2 延迟模块混版。旧缓存随激活清理，不无限保留。
// 每次发布请递增 CACHE_VERSION。
const CACHE_VERSION = '2026-12-25-2';
// CACHE：安装期预缓存的核心资源（只随版本整体替换）
// CACHE_RT：运行期按需缓存（页面/数据/静态笔记页），带条数上限防止无限增长
const CACHE = 'blog-' + CACHE_VERSION;
const CACHE_RT = 'blog-rt-' + CACHE_VERSION;
const RUNTIME_CACHE_CAP = 120;

// 首屏资源必须"网络优先"的超时阈值：低于它在快速网络下仍然拿到最新版本，
// 高于它则先用缓存保证可交互（移动整形链路上，首页外壳约 170 ms、首屏脚本 300~1400 ms）。
const NAV_TIMEOUT_MS = 150;
// 一次导航的决策缓存时间：同一文档的子资源沿用导航时的决策
const NAV_MODE_TTL = 15000;

// ---------------------------------------------------------------- M5A 版本一致性
// 版本兼容判定：正常发布要求完全相等；测试服务器用 -t2 后缀模拟 SW 发布，
// 此时同一份 app.js（APP_VERSION 为基版本）仍视为兼容。生产治理禁止带后缀版本。
function versionCompatible(clientVersion, swVersion) {
  if (!clientVersion || !swVersion) return false;
  if (clientVersion === swVersion) return true;
  return swVersion.indexOf(clientVersion + '-') === 0;
}

const LEGACY_META_KEY = new URL('__m5a_legacy_clients__', self.location.href).href;
const LEGACY_QUERY_TIMEOUT = 400;
const VERSION_PROBE_TTL = 0;
const VERSION_PROBE_TIMEOUT = 3000;
const CLIENT_VERSION_CACHE_CAP = 64;
const _legacyClientIds = new Set();
const _clientVersions = new Map();
// M5B-R3：本 SW 处理过导航、正在载入新版本文档的 resultingClientId。
// 激活分类查询可能在其 app.js 尚未完成握手前超时；这些新文档不能误判为旧客户端。
const _freshClientIds = new Set();
let _legacyLoaded = false;
let _legacyLoadPromise = null;
let _activationGate = null;
let _serverVersionProbe = { at: 0, version: null, promise: null };
let _metaWriteQueue = Promise.resolve();

function keepAlive(e, promise) {
  if (e && typeof e.waitUntil === 'function' && promise) {
    try { e.waitUntil(promise); } catch (err) {}
  }
  return promise;
}

function trimClientVersions() {
  while (_clientVersions.size > CLIENT_VERSION_CACHE_CAP) {
    const oldestKey = _clientVersions.keys().next().value;
    if (oldestKey === undefined) break;
    _clientVersions.delete(oldestKey);
  }
}

function loadLegacyClients() {
  if (_legacyLoaded) return Promise.resolve();
  if (_legacyLoadPromise) return _legacyLoadPromise;
  _legacyLoadPromise = caches.open(CACHE).then(function (cache) {
    return cache.match(LEGACY_META_KEY);
  }).then(function (resp) {
    return resp ? resp.json() : [];
  }).then(function (data) {
    if (Array.isArray(data)) {
      data.forEach(function (id) { if (id) _legacyClientIds.add(String(id)); });
    } else if (data && typeof data === 'object') {
      if (Array.isArray(data.legacy)) {
        data.legacy.forEach(function (id) { if (id) _legacyClientIds.add(String(id)); });
      }
      if (data.versions && typeof data.versions === 'object' && !Array.isArray(data.versions)) {
        Object.keys(data.versions).forEach(function (id) {
          const ver = data.versions[id];
          if (id && typeof ver === 'string' && ver && !_clientVersions.has(id)) {
            _clientVersions.set(id, ver);
          }
        });
        trimClientVersions();
      }
    }
  }).catch(function () {}).then(function () {
    _legacyLoaded = true;
    _legacyLoadPromise = null;
  });
  return _legacyLoadPromise;
}

function saveLegacyClients() {
  const next = _metaWriteQueue.then(function () {
    trimClientVersions();
    const versions = Object.create(null);
    _clientVersions.forEach(function (ver, id) {
      if (id && typeof ver === 'string' && ver) versions[id] = ver;
    });
    const body = JSON.stringify({
      legacy: Array.from(_legacyClientIds),
      versions: versions
    });
    return caches.open(CACHE).then(function (cache) {
      return cache.put(LEGACY_META_KEY, new Response(body, {
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }));
    });
  }).catch(function () {});
  _metaWriteQueue = next;
  return next;
}

function queryClientVersion(client) {
  return new Promise(function (resolve) {
    let settled = false;
    const channel = new MessageChannel();
    const finish = function (version) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(version || null);
    };
    const timer = setTimeout(function () { finish(null); }, LEGACY_QUERY_TIMEOUT);
    channel.port1.onmessage = function (ev) {
      const data = ev.data || {};
      if (data.type === 'APP_VERSION') finish(typeof data.version === 'string' ? data.version : null);
    };
    try {
      client.postMessage({ type: 'GET_APP_VERSION' }, [channel.port2]);
    } catch (err) {
      finish(null);
    }
  });
}

function classifyExistingClients() {
  return self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then(function (list) {
    return Promise.all(list.map(function (client) {
      return queryClientVersion(client).then(function (version) {
        return { client: client, version: version };
      });
    }));
  }).then(function (rows) {
    _legacyClientIds.clear();
    rows.forEach(function (row) {
      const compatible = versionCompatible(row.version, CACHE_VERSION);
      // 正在由本 SW 载入的新文档在脚本握手前可能返回 null；按新版本处理，
      // 避免首次刷新加载早期资源时被误判 legacy 而 503。
      const freshUnknown = !row.version && _freshClientIds.has(row.client.id);
      if (compatible || freshUnknown) {
        if (row.version) _clientVersions.set(row.client.id, row.version);
      } else {
        _legacyClientIds.add(row.client.id);
      }
    });
    _legacyLoaded = true;
    return saveLegacyClients().then(function () { return rows; });
  }).catch(function () { return []; });
}

// 激活/接管窗口：新 SW 在 activate 中完成 classifyExistingClients 之前，
// 版本敏感请求必须等待分类结果，避免旧页面在新 SW 刚接管、尚未记录 legacy 标记的
// 窗口里静默拿到新版本延迟资源。该等待有界（分类查询 400ms 超时），不会无限阻塞。
function waitForActivationClassification() {
  if (!_activationGate) return Promise.resolve();
  return _activationGate.then(function () {}, function () {});
}

function notifyClient(clientId, payload) {
  if (!clientId) return Promise.resolve();
  try {
    return self.clients.get(clientId).then(function (client) {
      if (client) client.postMessage(payload);
    }).catch(function () {});
  } catch (err) {
    return Promise.resolve();
  }
}

function versionMismatchResponse() {
  return new Response(JSON.stringify({
    error: 'client_version_mismatch',
    version: CACHE_VERSION
  }), {
    status: 503,
    statusText: 'Version Mismatch',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-App-Version-Mismatch': '1'
    }
  });
}

function versionUnverifiedResponse() {
  return new Response(JSON.stringify({
    error: 'version_probe_failed',
    version: CACHE_VERSION
  }), {
    status: 503,
    statusText: 'Version Unverified',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-App-Version-Unverified': '1'
    }
  });
}

function isVersionSensitivePath(pathname) {
  let scope = '/';
  try { scope = new URL(self.registration.scope).pathname; } catch (err) {}
  if (pathname.indexOf(scope) !== 0) return false;
  const rel = pathname.slice(scope.length);
  return rel === '' || rel === 'index.html' || rel.indexOf('js/') === 0 ||
    rel.indexOf('css/') === 0 || rel.indexOf('vendor/') === 0 ||
    rel.indexOf('data/') === 0 || rel.indexOf('posts/') === 0 || rel.indexOf('notes/') === 0;
}

function fetchServerVersion() {
  const now = Date.now();
  if (_serverVersionProbe.promise) return _serverVersionProbe.promise;
  if (now - _serverVersionProbe.at < VERSION_PROBE_TTL) {
    return Promise.resolve(_serverVersionProbe.version);
  }
  let controller = null;
  let timer = null;
  let timedOut = false;
  if (typeof AbortController === 'function') {
    try { controller = new AbortController(); } catch (err) { controller = null; }
  }
  const init = controller ? { cache: 'no-store', signal: controller.signal } : { cache: 'no-store' };
  const probe = new Promise(function (resolve) {
    let settled = false;
    const finish = function (version) {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (version === null) {
        _serverVersionProbe = { at: 0, version: null, promise: null };
      } else {
        _serverVersionProbe = { at: Date.now(), version: version, promise: null };
      }
      resolve(version);
    };
    timer = setTimeout(function () {
      timedOut = true;
      if (controller) {
        try { controller.abort(); } catch (err) {}
      }
      finish(null);
    }, VERSION_PROBE_TIMEOUT);
    let fetchPromise;
    try {
      fetchPromise = fetch(new URL('./sw.js', self.registration.scope), init);
    } catch (err) {
      finish(null);
      return;
    }
    Promise.resolve(fetchPromise)
      .then(function (resp) { return resp && resp.ok ? resp.text() : ''; })
      .then(function (text) {
        if (timedOut) return;
        const m = /const\s+CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(text || '');
        finish(m ? m[1] : null);
      }).catch(function () {
        finish(null);
      });
  });
  _serverVersionProbe.promise = probe;
  return probe;
}

// 版本敏感资源保护：
//   1) 新 SW 接管时记录的旧客户端（含没有版本握手的老页面）一律拒绝新资源；
//   2) 旧 SW 仍控制页面但服务器已发布新 sw.js 时，对已知版本的旧页面拒绝拉取新资源；
//   3) 若 /sw.js 版本探测失败或超时（离线或局部网络故障），仅允许返回当前 SW 已验证兼容的
//      本地缓存（cacheFallback），严禁放行未验证版本的网络资源，避免旧页混入新版本延迟模块。
function guardVersionSensitive(e, url, factory, cacheFallback) {
  function resolveByServerVersion(clientId, expectedVersion, serverVersion) {
    if (serverVersion) {
      if (versionCompatible(expectedVersion, serverVersion)) return factory();
      keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: serverVersion, reason: 'server-newer' }));
      return versionMismatchResponse();
    }
    if (typeof cacheFallback === 'function') {
      return Promise.resolve(cacheFallback()).then(function (cached) {
        return cached || versionUnverifiedResponse();
      });
    }
    return factory();
  }
  return loadLegacyClients().then(function () {
    return waitForActivationClassification();
  }).then(function () {
    if (!isVersionSensitivePath(url.pathname)) return factory();
    const clientId = e.clientId;
    const clientVersion = clientId && _clientVersions.get(clientId);
    // 已知兼容版本优先于 legacy 集合：CLIENT_HELLO 可能刚同步更新了 _clientVersions，
    // 而 legacy 删除/持久化仍在异步队列中；不应对新版本窗口返回 503。
    if (clientVersion && versionCompatible(clientVersion, CACHE_VERSION)) {
      // 已是当前版本：解除可能残留的 legacy 标记，但继续做 server-newer 探测，
      // 防止本 SW 尚未升级时旧页面静默拉到服务器刚发布的新版本延迟资源。
      if (_legacyClientIds.delete(clientId)) keepAlive(e, saveLegacyClients());
    } else if (!clientVersion && clientId && _freshClientIds.has(clientId)) {
      // 本 SW 导航产生的新文档，即使分类查询超时也视为新版本窗口。
      return factory();
    } else if (clientId && _legacyClientIds.has(clientId)) {
      // 已知版本不兼容：直接拒绝。
      if (clientVersion) {
        keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: CACHE_VERSION, reason: 'legacy-client' }));
        return versionMismatchResponse();
      }
      // 分类查询超时被标 legacy 的窗口，按需再做一次有界版本握手：
      // 若其已运行当前版本 app.js 则解除误判；老页面/无握手页面仍拒绝。
      return self.clients.get(clientId).then(function (client) {
        if (!client) {
          keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: CACHE_VERSION, reason: 'legacy-client' }));
          return versionMismatchResponse();
        }
        return queryClientVersion(client).then(function (version) {
          if (version && versionCompatible(version, CACHE_VERSION)) {
            _clientVersions.set(clientId, version);
            _legacyClientIds.delete(clientId);
            keepAlive(e, saveLegacyClients());
            return fetchServerVersion().then(function (serverVersion) {
              return resolveByServerVersion(clientId, version, serverVersion);
            });
          }
          if (version) {
            _clientVersions.set(clientId, version);
            keepAlive(e, saveLegacyClients());
          }
          keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: CACHE_VERSION, reason: 'legacy-client' }));
          return versionMismatchResponse();
        });
      }).catch(function () {
        keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: CACHE_VERSION, reason: 'legacy-client' }));
        return versionMismatchResponse();
      });
    } else if (!clientVersion) {
      if (!clientId) return factory();
      return fetchServerVersion().then(function (serverVersion) {
        if (!serverVersion) {
          return resolveByServerVersion(clientId, CACHE_VERSION, null);
        }
        if (versionCompatible(CACHE_VERSION, serverVersion)) return factory();
        return self.clients.get(clientId).then(function (client) {
          if (!client) {
            keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: serverVersion, reason: 'server-newer' }));
            return versionMismatchResponse();
          }
          return queryClientVersion(client).then(function (version) {
            if (version) {
              _clientVersions.set(clientId, version);
              keepAlive(e, saveLegacyClients());
            }
            if (version && versionCompatible(version, serverVersion)) return factory();
            keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: serverVersion, reason: 'server-newer' }));
            return versionMismatchResponse();
          });
        }).catch(function () {
          keepAlive(e, notifyClient(clientId, { type: 'APP_VERSION_MISMATCH', version: serverVersion, reason: 'server-newer' }));
          return versionMismatchResponse();
        });
      });
    }
    return fetchServerVersion().then(function (serverVersion) {
      return resolveByServerVersion(clientId, clientVersion, serverVersion);
    });
  });
}

self.addEventListener('message', function (e) {
  const data = e.data || {};
  if (data.type === 'CLIENT_HELLO') {
    const id = e.source && e.source.id;
    const version = typeof data.version === 'string' ? data.version : '';
    if (!id || !version) return;
    const prevVersion = _clientVersions.get(id);
    _clientVersions.set(id, version);
    const versionChanged = prevVersion !== version;
    const compatible = versionCompatible(version, CACHE_VERSION);
    if (compatible) {
      _freshClientIds.delete(id);
      // 兼容握手立即在内存解除 legacy，避免删除持久化尚未完成时被并发请求误读。
      if (_legacyLoaded) {
        if (_legacyClientIds.delete(id) || versionChanged) keepAlive(e, saveLegacyClients());
      } else {
        keepAlive(e, loadLegacyClients().then(function () {
          if (_legacyClientIds.delete(id) || versionChanged) return saveLegacyClients();
        }).catch(function () {}));
      }
    } else if (_legacyLoaded) {
      const added = !_legacyClientIds.has(id);
      if (added) _legacyClientIds.add(id);
      if (added || versionChanged) keepAlive(e, saveLegacyClients());
    } else {
      keepAlive(e, loadLegacyClients().then(function () {
        const added = !_legacyClientIds.has(id);
        if (added) _legacyClientIds.add(id);
        if (added || versionChanged) return saveLegacyClients();
      }).catch(function () {}));
    }
  } else if (data.type === 'GET_SW_VERSION' && e.ports && e.ports[0]) {
    e.ports[0].postMessage({ type: 'APP_VERSION', version: CACHE_VERSION });
  } else if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// 必需资源：缺任何一个都不能宣称"离线安装成功"。
// 这些文件缺失时页面根本跑不起来，所以安装失败比"装上一个残缺版本"更安全。
const REQUIRED_ASSETS = [
  './index.html',
  './css/style.css',
  './css/offline.css',
  './js/early-loader.js',
  './js/app.js',
  './js/knowledge.js',
  './js/related.js',
  './js/data.js',
  './vendor/marked.min.js',
  './vendor/purify.min.js'
];

// 可选资源：预缓存失败只降级（在线仍可用），不阻断安装
// 注意：不要重复列出 REQUIRED_ASSETS 里的文件 —— 早先 ./vendor/marked.min.js 同时出现在两处，
// 导致每次安装都多下载 39 903 B（实测冷启动服务端命中数多 1）。
const OPTIONAL_CORE = [
  './',
  './vendor/atom-one-light.min.css',
  './manifest.json',
  './icons/icon-192.png',
  './js/user-posts.js',
  './js/projects.js',
  './js/theme-init.js',
  './js/static-page.js',
  // M3B：搜索技术术语别名 + 技术导航入口索引（约 9KB，首屏 <script> 引用）。
  // 放进 install 阶段的可选集：失败不阻断安装，离线首访时搜索仍可退化为纯字面匹配。
  './js/search-discovery.js'
];

// 体积大的按需资源（笔记 101KB / 课程 15KB / 论文 42KB…）：
// 不进 install 阶段，避免 SW 安装被 1MB 下载拖慢；首次访问后由 warmOptionalAssets 补齐离线副本。
// 注意：./js/codefiles.js（380KB，仅 /code 路由使用）不在预取集合里 ——
// 它由 app.js 的路由懒加载在真正访问 /code 时拉取，随后经 network-first 分支进入运行期缓存。
const OPTIONAL_ASSETS = [
  './vendor/highlight.min.js',
  './js/courses.js',
  './js/course-notes.js',
  './js/note-slugs.js',
  // Batch M2-A：静态文章映射（id → posts/<id>.html），首屏 canonical 计算依赖它。
  // 与 note-slugs.js 同为轻量生成物，随 warmOptionalAssets 预热，不进 install 必需清单。
  './js/post-slugs.js',
  // M4C-R：编辑器与草稿历史从 app.js 拆出的按需模块（仅 #/editor 路由加载），随 warmOptionalAssets 预热保证离线可用。
  './js/editor.js',
  './js/papers.js',
  // M3A：技术导航（编排 + 渲染，约 40KB）。随 warmOptionalAssets 预热，
  // 保证首次离线访问 /tech 也能渲染；索引缺失时页面内降级论文入口。
  './js/tech-navigation.js',
  // M3C-3：学习进度纯计算层（不读写数据库），与技术导航一起预热，
  // 保证离线时路线/阶段进度仍可从本地快照只读计算。
  './js/learning-progress.js',
  // Batch 9C-1A：机器人演示的两个小脚本（合计 <30KB）。
  // 不进 install 必需清单；随 warmOptionalAssets 预热，保证首次离线访问 /lab/robot-2r 也可用。
  './js/robot-kinematics.js',
  './js/robot-demo.js',
  // Batch 9C-1B：PID 实验室的两个小脚本（合计 <40KB），同样随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/pid-control 也可用。缓存策略本身不变。
  './js/pid-simulation.js',
  './js/pid-demo.js',
  // Batch 9C-1C：OEE 实验室的两个小脚本（合计 <40KB），同样随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/oee-analysis 也可用。缓存策略本身不变。
  './js/oee-calculation.js',
  './js/oee-demo.js',
  // Batch 9C-2A：SPC 实验室的两个脚本（合计约 103KB），同样随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/spc-analysis 也可用。缓存策略本身不变。
  './js/spc-calculation.js',
  './js/spc-demo.js',
  // Batch 9C-2B：卡尔曼实验室两个脚本（合计约 60KB），同样随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/kalman-filter 也可用。缓存策略本身不变。
  './js/kalman-calculation.js',
  './js/kalman-demo.js',
  // Batch 9C-2C：路径规划实验室两个脚本（合计约 83KB），同样随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/path-planning 也可用。REQUIRED / FIRST_SCREEN 集合不变。
  './js/path-planning.js',
  './js/path-planning-demo.js',
  // Batch 9C-2D：梯形与 S 曲线运动轨迹规划实验室两个脚本，同样随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/motion-profile 也可用。REQUIRED / FIRST_SCREEN 集合不变。
  './js/motion-profile.js',
  './js/motion-profile-demo.js',
  // Batch 9C-2E：AGV/RGV 动态调度实验室两个脚本，随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/agv-scheduling 也可用。REQUIRED / FIRST_SCREEN 集合不变。
  './js/agv-scheduling.js',
  './js/agv-scheduling-demo.js',
  // Batch 9C-2F：手眼标定与三维坐标变换实验室两个脚本，随 warmOptionalAssets 预热，
  // 保证首次离线访问 /lab/hand-eye-calibration 也可用。REQUIRED / FIRST_SCREEN 集合不变。
  './js/hand-eye-calibration.js',
  './js/hand-eye-calibration-demo.js',
  // Batch 9B-2：WikiLink 契约（正文/预览按需）与知识图谱（#/graph 按需）+ 构建期引用索引。
  // 同样随 warmOptionalAssets 预热，保证首次离线访问 #/graph 与含 WikiLink 的正文可用。
  // 缓存策略本身不变；REQUIRED / FIRST_SCREEN 集合不变（图谱不是首屏前置条件）。
  './js/content-links.js',
  './js/knowledge-graph.js',
  './js/graph-demo.js',
  './data/content-links.json'
];

// 首屏资源（相对 scope）：首页渲染直接依赖，必须与外壳保持同一版本
const FIRST_SCREEN_ASSETS = [
  'css/style.css',
  'css/offline.css',
  'js/early-loader.js',
  'js/app.js',
  'js/knowledge.js',
  'js/related.js',
  'js/data.js',
  'js/user-posts.js',
  'js/projects.js'
];

// M4B-1：首次安装不立刻抢占带宽。
// 冷启动首页的 load 事件触发 SW 注册后，用户可能在几百毫秒内就点进文章或开始搜索；
// 这里先让出一小段窗口（不改变安装内容、失败策略与离线契约），再下载约 1MB 的必需/核心资源，
// 避免新访客的首次交互资源排在后台安装下载后面。安装被延迟期间浏览器保持旧 SW 服务。
// 已有 active SW 时属于版本更新/升级，不延迟安装，保证旧 SW 更新机制及时生效。
const INSTALL_DEFER_MS = 800;
self.addEventListener('install', function (e) {
  const isFirstInstall = !(self.registration && self.registration.active);
  const deferMs = isFirstInstall ? INSTALL_DEFER_MS : 0;
  e.waitUntil(
    new Promise(function (resolve) { setTimeout(resolve, deferMs); }).then(function () {
      return caches.open(CACHE).then(function (cache) {
        // 1) 必需资源：任一失败 → 整个 install 失败 → 浏览器保留旧 SW 继续服务
        return Promise.all(REQUIRED_ASSETS.map(function (url) {
          return cache.add(url).catch(function (err) {
            throw new Error('required asset failed: ' + url + ' (' + (err && err.message) + ')');
          });
        })).then(function () {
          // 2) 可选资源：失败只告警，不阻断安装
          return Promise.all(OPTIONAL_CORE.map(function (url) {
            return cache.add(url).catch(function () {
              console.warn('[SW] optional precache skipped:', url);
            });
          }));
        });
      }).catch(function (err) {
        // 半成品缓存直接丢掉，避免下次复用时出现"有缓存但缺关键文件"的假象
        console.error('[SW] install failed, keep previous version:', err && err.message);
        return caches.delete(CACHE).then(function () { throw err; });
      });
    }).then(function () {
      // M5A：安装阶段即预分类现存窗口版本并写入当前版本缓存；
      // 这样新 SW 一接管客户端（哪怕 activate 回调尚未执行/正在等待握手），
      // 版本敏感请求也已能识别旧窗口并阻止混版资源。
      return classifyExistingClients();
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (e) {
  let releaseGate = null;
  _activationGate = new Promise(function (resolve) { releaseGate = resolve; });
  const openGate = function () {
    if (releaseGate) {
      const fn = releaseGate;
      releaseGate = null;
      _activationGate = null;
      fn();
    }
  };
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf('blog-') === 0 && k !== CACHE && k !== CACHE_RT;
      }).map(function (k) {
        return caches.delete(k);
      }));
    }).then(function () {
      // M5A：在 claim 之前判定现存窗口页面版本并记录旧客户端；
      // 这样 V1 页面即使未刷新，也不会拿到 V2 的延迟加载资源。
      return classifyExistingClients();
    }).then(function (rows) {
      return Promise.all((rows || []).map(function (row) {
        try { row.client.postMessage({ type: 'SW_ACTIVATED', version: CACHE_VERSION }); } catch (err) {}
        return null;
      }));
    }).then(function () {
      openGate();
      return self.clients.claim();
    }, function (err) {
      openGate();
      throw err;
    }).then(function () {
      // 首次安装时首屏请求还没被 SW 接管，navigate 分支拿不到，
      // 所以预热必须在 activate 阶段补一次（已有副本会被跳过）。
      return warmOptionalAssets();
    })
  );
});

// 运行期缓存写入：带条数上限，超限删掉最旧的条目。
// 用串行队列写，否则并发 put 会各自看到"未超限"的旧计数，最终超出上限。
let _rtWriteQueue = Promise.resolve();
function putRuntime(req, response) {
  _rtWriteQueue = _rtWriteQueue.then(function () {
    return _putRuntime(req, response);
  }).catch(function () {});
  return _rtWriteQueue;
}

function _putRuntime(req, response) {
  return caches.open(CACHE_RT).then(function (c) {
    return c.put(req, response).then(function () {
      return c.keys();
    }).then(function (keys) {
      if (keys.length <= RUNTIME_CACHE_CAP) return;
      const overflow = keys.length - RUNTIME_CACHE_CAP;
      return Promise.all(keys.slice(0, overflow).map(function (k) {
        return c.delete(k);
      }));
    });
  }).catch(function () {});
}

// M4B-1：可选资源预热改为「单飞 + 有界并发队列 + 优先级 + 已缓存跳过」。
//   - 同一时刻只允许一个预热批次（activate 与导航 fetch 同时触发时共享同一个 Promise）；
//   - 最多 WARM_CONCURRENCY 个并发，避免首访时 30+ 请求同时抢占带宽/连接；
//   - 公共学习数据优先于实验室脚本；页面主动请求同一可选资源时共享同一在途请求；
//   - 单条失败不影响其它条目，批次结束后释放 Promise，下次导航可继续补齐失败项。
const WARM_CONCURRENCY = 3;
const WARM_PRIORITY = [
  './js/courses.js',
  './js/course-notes.js',
  './js/papers.js',
  './js/note-slugs.js',
  './js/post-slugs.js',
  './js/tech-navigation.js',
  './js/learning-progress.js',
  './js/content-links.js',
  './data/content-links.json',
  './vendor/highlight.min.js'
];
const OPTIONAL_ASSET_URLS = new Set(OPTIONAL_ASSETS.map(function (url) {
  return new URL(url, self.location.href).href;
}));
let _warmPromise = null;
const _optionalInflight = Object.create(null);

function cloneResponse(resp) {
  try { return resp.clone(); } catch (e) { return resp; }
}

// 页面与后台预热共享的可选资源请求：同一 URL 只发一次网络请求，结果写入 CACHE_RT。
function fetchOptionalAsset(url) {
  const key = new URL(url, self.location.href).href;
  if (_optionalInflight[key]) {
    return _optionalInflight[key].then(function (resp) { return cloneResponse(resp); });
  }
  const task = fetch(url).then(function (resp) {
    if (!resp || !resp.ok) return resp;
    return caches.open(CACHE_RT).then(function (cache) {
      return cache.put(url, resp.clone());
    }).catch(function () {}).then(function () { return resp; });
  });
  _optionalInflight[key] = task;
  const cleanup = function () {
    if (_optionalInflight[key] === task) delete _optionalInflight[key];
  };
  task.then(cleanup, cleanup);
  return task.then(function (resp) { return cloneResponse(resp); });
}

function optionalWarmOrder() {
  const rank = function (url) {
    const i = WARM_PRIORITY.indexOf(url);
    return i === -1 ? WARM_PRIORITY.length + OPTIONAL_ASSETS.indexOf(url) : i;
  };
  return OPTIONAL_ASSETS.slice().sort(function (a, b) { return rank(a) - rank(b); });
}

function warmOptionalAssets() {
  if (_warmPromise) return _warmPromise;
  const pending = optionalWarmOrder();
  const run = Promise.resolve().then(function () {
    let idx = 0;
    const worker = function () {
      if (idx >= pending.length) return Promise.resolve();
      const url = pending[idx++];
      return matchAny(url).then(function (hit) {
        if (hit) return null;                       // 已缓存（含 install 阶段）不重复下载
        return fetchOptionalAsset(url).then(function (resp) {
          if (!resp || !resp.ok) throw new Error('HTTP ' + (resp && resp.status));
        }).catch(function () { return null; });
      }).catch(function () { return null; }).then(worker);
    };
    const workers = [];
    for (let i = 0; i < Math.min(WARM_CONCURRENCY, pending.length); i++) workers.push(worker());
    return Promise.all(workers);
  });
  _warmPromise = run.then(function () { _warmPromise = null; },
    function () { _warmPromise = null; });
  return _warmPromise;
}

// 统一的缓存查找顺序：运行期缓存（较新）优先，其次安装期缓存，
// 避免同一 URL 在 CORE 里有旧副本时总是命中旧内容。
function matchAny(req) {
  return caches.match(req, { cacheName: CACHE_RT }).then(function (hit) {
    return hit || caches.match(req, { cacheName: CACHE });
  });
}

// 用缓存键（相对 URL 字符串，或静态笔记页的 Request）查缓存
function cacheUrl(key) {
  if (key && typeof key !== 'string' && key.url) return key.url;
  return new URL(key, self.location.href).href;
}

// 离线兜底页：用于"没缓存过的页面"。绝不能拿首页顶替，否则会显示成别的页面。
// M5A：返回首页链接按 SW scope 计算（项目子路径/根目录/自定义 scope 均适用），
// 不能写死相对路径 `./` —— 嵌套路由（posts/、notes/）会解析到错误目录。
function offlineHomeHref() {
  try {
    const url = new URL('./', self.registration.scope);
    return url.pathname.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  } catch (err) {
    return './';
  }
}

function offlineResponse() {
  let cssHref = './css/offline.css';
  try { cssHref = new URL('./css/offline.css', self.registration.scope).href; } catch (err) {}
  const safeCss = cssHref.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return new Response(
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>当前离线</title><link rel="stylesheet" href="' + safeCss + '">' +
    '</head><body data-offline="1"><main><h1>当前离线</h1>' +
    '<p>这个页面还没有离线副本，联网后重试。</p><p><a href="' + offlineHomeHref() + '" data-offline-home="1">返回首页</a></p></main></body></html>',
    { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

function isSameOrigin(url) {
  return new URL(url, self.location.origin).origin === self.location.origin;
}

function isVendor(url) {
  return url.indexOf('/vendor/') !== -1;
}

// 是否为单页应用入口（站点根目录或根 index.html）
function isAppShell(pathname) {
  let scope = '/';
  try { scope = new URL(self.registration.scope).pathname; } catch (e) {}
  return pathname === '/' || pathname === '/index.html' ||
    pathname === scope || pathname === scope + 'index.html';
}

// 按需加载的文章数据（正文 / 搜索语料）：离线与重复打开都靠运行期缓存
function isPostData(pathname) {
  return pathname.indexOf('/data/posts/') !== -1 || /\/data\/search-index\.json$/.test(pathname);
}

// 首屏资源判定：返回用于缓存读写的相对 key，非首屏返回 null
function firstScreenKey(pathname) {
  let scope = '/';
  try { scope = new URL(self.registration.scope).pathname; } catch (e) {}
  if (pathname.indexOf(scope) !== 0) return null;
  const rel = pathname.slice(scope.length);
  return FIRST_SCREEN_ASSETS.indexOf(rel) === -1 ? null : rel;
}

// ---------------------------------------------------------------- 首屏策略
// 导航时只决策一次：网络在 NAV_TIMEOUT_MS 内给了外壳 → 本次文档全部走网络；
// 超时 → 本次文档全部用「安装期快照」CACHE 里的同一版本，从而不会出现混版。
//
// 为什么缓存模式只读 CACHE（安装期快照）而不读 CACHE_RT：
//   CACHE 是整个 SW 版本一次性写入的，五份首屏资源 + 外壳天然同版本；
//   CACHE_RT 是各资源按完成先后逐个写入的，在"发版过程中"会出现
//   「外壳已是新版、data.js 还是旧版」这种半新半旧的组合（实测可复现）。
//
// 过期逃生：缓存模式返回后继续等这次网络请求，如果它和快照里的外壳内容不同，
// 说明服务器已有新发布 → 本次 SW 生命周期内不再使用缓存模式（宁可慢也不给旧内容）。
const _navMode = new Map();
let _snapshotStale = false;

function setNavMode(clientId, mode) {
  if (!clientId) return;
  _navMode.set(clientId, { mode: mode, at: Date.now() });
  if (_navMode.size > 50) {
    const cut = Date.now() - NAV_MODE_TTL;
    _navMode.forEach(function (v, k) { if (v.at < cut) _navMode.delete(k); });
  }
}

// 注意：这里必须用 FetchEvent.clientId，不能用 request.clientId ——
// 实测（Chrome 156）子资源请求的 request.clientId 恒为 undefined，
// 而 event.clientId 正好等于这次导航的 event.resultingClientId。
function getNavMode(clientId, fallbackClientId) {
  const id = clientId || fallbackClientId;
  if (!id) return null;
  const rec = _navMode.get(id);
  if (!rec) return null;
  if (Date.now() - rec.at > NAV_MODE_TTL) { _navMode.delete(id); return null; }
  return rec.mode;
}

// 网络优先（成功即回写缓存）
function networkFirst(req, key) {
  return fetch(req).then(function (resp) {
    if (resp && resp.ok) putRuntime(key, resp.clone());
    return resp;
  });
}

// 只查安装期快照：缓存模式的唯一数据源（原子、同版本）
function matchCore(key) {
  return caches.match(cacheUrl(key), { cacheName: CACHE });
}

// 快照是否完整（外壳 + 五份首屏资源都在 CACHE 里）。
// 只要缺一个就整份文档放弃缓存模式 —— 否则缺失的那份会改走网络，从而混版。
// Batch 8E-4R：只缓存“完整”这一结论；缺失或检查异常时立即释放，下一次导航重新判定，
// 避免一次瞬时故障把否定结论锁死到 SW 生命周期结束。并发调用仍共享同一个进行中的
// Promise；释放时用身份比较，旧 Promise 不会清掉后来创建的新 Promise。
let _readyPromise = null;
function snapshotReady() {
  if (_readyPromise) return _readyPromise;
  const keys = ['index.html'].concat(FIRST_SCREEN_ASSETS);
  const pending = Promise.resolve().then(function () {
    // 包一层 Promise.resolve().then：caches 不可用导致的同步抛错也走 reject 清理分支
    return Promise.all(keys.map(function (k) { return matchCore(k).then(Boolean); }))
      .then(function (flags) {
        return flags.every(Boolean);
      });
  }).then(function (ready) {
    if (!ready && _readyPromise === pending) _readyPromise = null;
    return ready;
  }).catch(function () {
    if (_readyPromise === pending) _readyPromise = null;
    return false;
  });
  _readyPromise = pending;
  return pending;
}

// 网络优先，失败回退到安装期快照；用于"已确定要新内容"的路径
function networkThenCore(req, key) {
  return fetch(req).then(function (resp) {
    if (resp && resp.ok) putRuntime(key, resp.clone());
    return resp;
  }).catch(function () {
    return matchCore(key).then(function (cached) {
      return cached || Response.error();
    });
  });
}

// 应用外壳导航：先做一次版本决策，再决定本次文档的首屏子资源走网络还是快照
//
// 决策规则：这次网络请求**到达时刻**是否 ≤ NAV_TIMEOUT_MS。
// 不能用「定时器先触发 vs 网络先 resolve」来判 —— 实测（移动整形 150ms 链路）
// 定时器在 153ms 触发、缓存读取要到 155~160ms 才返回，而网络首字节在 158ms 到达，
// 两者相差 2~3ms 就会来回翻转，同一个站点会随机落到"快"或"慢"两条路径。
// 因此：快照提前读出来（不占决策时间），网络结果回来后按到达时刻裁决。
function shellNavigate(req, e) {
  return new Promise(function (resolve) {
    const t0 = Date.now();
    let settled = false;
    const finish = function (resp, source) {
      if (settled) return;
      settled = true;
      // 顶层导航自身没有 clientId，e.resultingClientId 才是新文档的 client id，
      // 也就是后续首屏子资源请求里的 e.clientId。
      setNavMode(e.resultingClientId || req.clientId, source);
      resolve(resp);
    };

    const net = fetch(req).then(function (resp) {
      if (resp && resp.ok) putRuntime('./index.html', resp.clone());
      return resp;
    });

    // 已经判定服务器有新发布：不再用快照，直接网络优先（慢但新）
    if (_snapshotStale) {
      net.then(function (resp) { finish(resp, 'network'); })
        .catch(function () {
          matchCore('./index.html').then(function (cached) {
            finish(cached || offlineResponse(), 'cache');
          });
        });
      try { e.waitUntil(net.then(function () { return null; }).catch(function () { return null; })); } catch (err) {}
      return;
    }

    // 快照提前读出（含文本，供"是否已有新发布"比对）。
    // 文本必须在交付前取好：一旦 Response 交给页面，body 就被消费，clone() 会抛错。
    const snapshot = snapshotReady().then(function (ready) {
      if (!ready) return null;
      return matchCore('./index.html').then(function (cached) {
        if (!cached) return null;
        return cached.clone().text().then(function (text) {
          return { resp: cached, text: text };
        });
      });
    }).catch(function () { return null; });

    let delivered = false;
    const deliverSnapshot = function () {
      if (delivered || settled) return;
      delivered = true;
      snapshot.then(function (snap) {
        if (!snap) return;
        finish(snap.resp, 'cache');
      });
    };

    const compareSnapshot = function (resp, snapText) {
      if (!resp || !resp.ok) return;
      let netCopy;
      try { netCopy = resp.clone(); } catch (err) { return; }
      netCopy.text().then(function (text) {
        if (text !== snapText) _snapshotStale = true;   // 外壳变了 = 服务器有新发布
      }).catch(function () {});
    };

    const timer = setTimeout(deliverSnapshot, NAV_TIMEOUT_MS);

    net.then(function (resp) {
      clearTimeout(timer);
      const arrivalMs = Date.now() - t0;
      if (arrivalMs <= NAV_TIMEOUT_MS) {
        finish(resp, 'network');                       // 网络够快：本次文档用新版本
        return;
      }
      // 网络迟到了：按策略本次用快照，同时用这份响应判断快照是否过期
      snapshot.then(function (snap) {
        if (!snap) return finish(resp, 'network');
        delivered = true;
        finish(snap.resp, 'cache');
        compareSnapshot(resp, snap.text);
      });
    }).catch(function () {
      clearTimeout(timer);
      snapshot.then(function (snap) {
        if (snap) return finish(snap.resp, 'cache');
        return matchCore('./index.html').then(function (cached) {
          finish(cached || offlineResponse(), 'cache');
        });
      });
    });

    try { e.waitUntil(net.then(function () { return null; }).catch(function () { return null; })); } catch (err) {}
  });
}

function firstScreenResponse(req, key, e) {
  // 缓存模式：整份文档都用安装期快照，不做后台回填，也就没有"回填到一半"的混版窗口
  if (getNavMode(e.clientId, req.clientId) === 'cache') {
    return matchCore(key).then(function (cached) {
      return cached || networkThenCore(req, key);
    });
  }
  // network 模式，以及没有导航上下文的请求（例如页面自己 fetch 首屏资源）：
  // 一律网络优先，只有网络失败才退回快照
  return networkThenCore(req, key);
}

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (!isSameOrigin(req.url)) return; // 第三方请求（giscus 等）直接走网络

  const url = new URL(req.url);

  // 1) 页面导航
  if (req.mode === 'navigate') {
    // 预取交给 waitUntil 跟踪：SW 被终止前浏览器会等它完成
    try { e.waitUntil(warmOptionalAssets()); } catch (err) { /* 老浏览器忽略 */ }
    // 导航会载入新版本文档：只清理 resultingClientId（新文档身份）可能遗留的旧状态，
    // 不提前解除 e.clientId（旧页面）的 legacy 隔离。旧页面在导航提交前若仍有并发
    // 延迟请求，必须继续被 503 拒绝，直到新文档真正接管。
    const navWork = loadLegacyClients().then(function () {
      let changed = false;
      const incomingId = e.resultingClientId;
      if (incomingId) {
        if (_freshClientIds.size > 200) _freshClientIds.clear();
        _freshClientIds.add(incomingId);
        if (_clientVersions.delete(incomingId)) changed = true;
        if (_legacyClientIds.delete(incomingId)) changed = true;
      }
      return changed ? saveLegacyClients() : null;
    }).then(function () {
      if (isAppShell(url.pathname)) {
        return shellNavigate(req, e);
      }
      // 静态笔记页（notes/*.html）按自身 URL 缓存，否则离线打开首页会变成笔记页
      return fetch(req).then(function (resp) {
        if (resp && resp.ok) {
          // 用 waitUntil 跟踪写缓存：否则 SW 可能在写入完成前被回收
          try { e.waitUntil(putRuntime(req, resp.clone())); } catch (err) {}
        }
        return resp;
      }).catch(function () {
        return matchAny(req).then(function (cached) {
          if (cached) return cached;
          return offlineResponse();
        });
      });
    });
    e.respondWith(navWork);
    return;
  }

  // 2) vendor 静态资源：stale-while-revalidate
  if (isVendor(url.pathname)) {
    e.respondWith(guardVersionSensitive(e, url, function () {
      return matchAny(req).then(function (cached) {
        const network = fetch(req).then(function (resp) {
          if (resp && resp.ok) {
            try { e.waitUntil(putRuntime(req, resp.clone())); } catch (err) {}
          }
          return resp;
        }).catch(function () { return cached; });
        return cached || network;
      });
    }, function () { return matchAny(req); }));
    return;
  }

  // 3) 首屏资源：跟随本次导航的决策（网络优先 / 同版本缓存）
  const key = firstScreenKey(url.pathname);
  if (key) {
    e.respondWith(guardVersionSensitive(e, url, function () {
      return firstScreenResponse(req, key, e);
    }, function () { return matchCore(key); }));
    return;
  }

  // 3.5) 文章正文与搜索语料：先给缓存、后台校验
  //   它们是按需加载的大块数据，重复打开同一篇时没必要每次都等网络；
  //   版本一致性仍由 CACHE_VERSION 换代保证（发版时整个 RT 缓存一起换掉），
  //   后台回填保证第二次打开就是新内容。
  if (isPostData(url.pathname)) {
    e.respondWith(guardVersionSensitive(e, url, function () {
      return matchAny(req).then(function (cached) {
        const network = fetch(req).then(function (resp) {
          if (resp && resp.ok) {
            try { e.waitUntil(putRuntime(req, resp.clone())); } catch (err) {}
          }
          return resp;
        }).catch(function () { return cached; });
        return cached || network;
      });
    }, function () { return matchAny(req); }));
    return;
  }

  // 3.8) 可选预热资源被页面按需请求：与后台预热共享同一在途请求，避免重复下载。
  if (OPTIONAL_ASSET_URLS.has(url.href)) {
    e.respondWith(guardVersionSensitive(e, url, function () {
      return fetchOptionalAsset(req.url).then(function (resp) {
        if (resp && resp.ok) return resp;
        return matchAny(req).then(function (cached) { return cached || resp; });
      }).catch(function () {
        return matchAny(req).then(function (cached) { return cached || Response.error(); });
      });
    }, function () { return matchAny(req); }));
    return;
  }

  // 4) 其他同源资源（HTML/CSS/JS/数据）：network-first，失败回退缓存
  e.respondWith(guardVersionSensitive(e, url, function () {
    return fetch(req).then(function (resp) {
      if (resp && resp.ok) {
        try { e.waitUntil(putRuntime(req, resp.clone())); } catch (err) {}
      }
      return resp;
    }).catch(function () {
      return matchAny(req).then(function (cached) {
        if (cached) return cached;
        return Response.error();
      });
    });
  }, function () { return matchAny(req); }));
});
