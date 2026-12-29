// Math-Q1：浏览器按需 KaTeX CSSOM 渐进增强模块（SPA、编辑器与静态页共用）。
// 约束：
//   1. 无公式页面绝不注入 KaTeX CSS/JS，也不请求任何 WOFF2 字体。
//   2. 使用 katex.render() CSSOM DOM API，不向 HTML 写入内联 style 属性，满足严格 CSP。
//   3. trust=false、maxSize=500、maxExpand=1000；非法公式与资源失败均可控降级，绝不隐藏正文。
//   4. 升级时替换占位容器内部节点，保证每条公式仅保留 1 份 MathML 无障碍语义（.katex-html 含 aria-hidden="true"）。
(function (root) {
  'use strict';

  var _katexLoaders = Object.create(null);

  function normalizeBase(basePath) {
    var b = String(basePath || '');
    if (b && b.charAt(b.length - 1) !== '/') b += '/';
    return b;
  }

  function ensureKatexCss(basePath) {
    if (typeof document === 'undefined') return;
    if (document.querySelector('link[data-math-katex-css="1"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = normalizeBase(basePath) + 'vendor/katex.min.css';
    link.setAttribute('data-math-katex-css', '1');
    document.head.appendChild(link);
  }

  function ensureKatexJs(basePath) {
    if (typeof window !== 'undefined' && window.katex && typeof window.katex.render === 'function') {
      return Promise.resolve(window.katex);
    }
    var src = normalizeBase(basePath) + 'vendor/katex.min.js';
    if (_katexLoaders[src]) return _katexLoaders[src];

    var p = new Promise(function (resolve, reject) {
      if (typeof document === 'undefined') {
        reject(new Error('no document'));
        return;
      }
      var existing = document.querySelector('script[data-math-katex-js="1"]');
      if (existing) {
        if (window.katex && typeof window.katex.render === 'function') {
          resolve(window.katex);
          return;
        }
        existing.addEventListener('load', function () {
          if (window.katex && typeof window.katex.render === 'function') resolve(window.katex);
          else reject(new Error('katex global missing'));
        }, { once: true });
        existing.addEventListener('error', function () {
          reject(new Error('katex load failed'));
        }, { once: true });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.setAttribute('data-math-katex-js', '1');
      s.onload = function () {
        if (window.katex && typeof window.katex.render === 'function') resolve(window.katex);
        else reject(new Error('katex global missing'));
      };
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('katex script failed: ' + src));
      };
      document.head.appendChild(s);
    }).catch(function (err) {
      if (_katexLoaders[src] === p) delete _katexLoaders[src];
      throw err;
    });

    _katexLoaders[src] = p;
    return p;
  }

  function renderErrorFallback(el, tex) {
    el.setAttribute('data-math-error', '1');
    el.setAttribute('data-math-rendered', 'error');
    el.textContent = '';
    var code = document.createElement('code');
    code.className = 'math-source math-error';
    code.setAttribute('role', 'alert');
    code.textContent = tex;
    el.appendChild(code);
  }

  function renderSingleNode(el, katexLib) {
    if (!el || !el.isConnected) return 'skipped';
    if (el.getAttribute('data-math-rendered') === '1') return 'skipped';
    var tex = el.getAttribute('data-math-tex');
    if (tex == null) return 'skipped';
    var displayMode = el.getAttribute('data-math-display') === 'true';
    try {
      katexLib.render(tex, el, {
        displayMode: displayMode,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
        maxSize: 500,
        maxExpand: 1000
      });
      el.removeAttribute('data-math-error');
      el.removeAttribute('data-math-fallback');
      el.setAttribute('data-math-rendered', '1');
      if (displayMode) {
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'region');
        el.setAttribute('aria-label', '数学公式');
      }
      return 'ok';
    } catch (err) {
      renderErrorFallback(el, tex);
      return 'error';
    }
  }

  function scheduleFrame(fn) {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(fn);
    } else {
      setTimeout(fn, 0);
    }
  }

  function renderIn(container, opts) {
    opts = opts || {};
    var scope = container || (typeof document !== 'undefined' ? document.body : null);
    if (!scope || typeof scope.querySelectorAll !== 'function') {
      return Promise.resolve({ count: 0, upgraded: 0, errors: 0 });
    }
    var pending = Array.prototype.slice.call(
      scope.querySelectorAll('[data-math-tex]:not([data-math-rendered="1"])')
    );
    if (!pending.length) {
      return Promise.resolve({ count: 0, upgraded: 0, errors: 0 });
    }

    var basePath = opts.basePath || '';
    var isCurrent = typeof opts.isCurrent === 'function' ? opts.isCurrent : function () { return true; };
    var chunkSize = Math.max(1, Number(opts.chunkSize) || 20);

    ensureKatexCss(basePath);

    return ensureKatexJs(basePath).then(function (katexLib) {
      if (!isCurrent()) {
        return { count: pending.length, upgraded: 0, errors: 0, cancelled: true };
      }
      return new Promise(function (resolve) {
        var idx = 0;
        var upgraded = 0;
        var errors = 0;

        function step() {
          if (!isCurrent()) {
            resolve({ count: pending.length, upgraded: upgraded, errors: errors, cancelled: true });
            return;
          }
          var end = Math.min(idx + chunkSize, pending.length);
          for (; idx < end; idx++) {
            var res = renderSingleNode(pending[idx], katexLib);
            if (res === 'ok') upgraded++;
            else if (res === 'error') errors++;
          }
          if (idx < pending.length) {
            scheduleFrame(step);
          } else {
            resolve({ count: pending.length, upgraded: upgraded, errors: errors });
          }
        }

        step();
      });
    }).catch(function () {
      // 离线未缓存 KaTeX 或网络异常时：保留构建期 MathML 或源码占位，绝不破坏正文
      for (var i = 0; i < pending.length; i++) {
        if (pending[i] && pending[i].isConnected) {
          pending[i].setAttribute('data-math-fallback', '1');
        }
      }
      return { count: pending.length, upgraded: 0, errors: 0, fallback: true };
    });
  }

  root.MathRender = {
    renderIn: renderIn,
    ensureKatexCss: ensureKatexCss,
    ensureKatexJs: ensureKatexJs
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
