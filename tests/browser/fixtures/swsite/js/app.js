// 汇总当前文档实际用到的各个资源版本，用于判断是否发生了"混版"
(function () {
  var el = document.getElementById('app');
  var css = '';
  try {
    css = getComputedStyle(el).getPropertyValue('--ver').trim();
  } catch (e) { /* ignore */ }
  window.__versions = {
    html: document.documentElement.getAttribute('data-ver'),
    css: css,
    js: '{{ver}}',
    data: window.DATA_VER || null,
    user: window.USER_POSTS_VER || null,
    projects: window.PROJECTS_VER || null
  };
  window.__rendered = true;
  el.textContent = 'rendered v' + window.__versions.html;

  // M5A：响应 SW 版本握手（合成站点在加载时注入当前 SW 版本，模拟同版本页面）
  if ('serviceWorker' in navigator && navigator.serviceWorker.addEventListener) {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      var data = ev.data || {};
      if (data.type === 'GET_APP_VERSION') {
        var port = ev.ports && ev.ports[0];
        if (port) port.postMessage({ type: 'APP_VERSION', version: window.__APP_VERSION__ || '' });
      }
      if (data.type === 'GET_SW_VERSION' && ev.ports && ev.ports[0]) {
        ev.ports[0].postMessage({ type: 'APP_VERSION', version: window.__APP_VERSION__ || '' });
      }
    });
  }
})();
