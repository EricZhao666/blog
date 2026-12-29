// M5B：静态文章页 / 笔记页外置脚本（原内联脚本外置以兼容严格 CSP）。
// 顺序：主题切换 → 移动端菜单 → 代码高亮。
(function () {
  // 静态页主题切换（与主站共用 localStorage 的 theme 键）
  var btn = document.getElementById('themeToggle');
  function sync() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (btn) {
      btn.textContent = dark ? '☀️' : '🌙';
      btn.setAttribute('aria-label', dark ? '切换到浅色模式' : '切换到深色模式');
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
  }
  sync();
  if (btn) btn.addEventListener('click', function () {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) {}
    sync();
  });
})();
(function () {
  // 移动端菜单：静态页不加载 js/app.js，这里复用主站同一套
  // .nav / .nav.open / .menu-toggle 样式与类名，保证视觉与行为一致
  var btn = document.getElementById('menuToggle');
  var nav = document.getElementById('siteNav');
  if (!btn || !nav) return;
  var mq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;

  function isOpen() { return nav.classList.contains('open'); }

  // 类名、按钮动画、aria-expanded 必须同步更新
  function setOpen(open, focusBtn) {
    nav.classList.toggle('open', open);
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && focusBtn) btn.focus();
  }

  // button 原生支持 Enter / Space 触发 click，不需要再绑定 keydown
  btn.addEventListener('click', function () { setOpen(!isOpen()); });

  // Esc 关闭并把焦点还给按钮，键盘用户不会丢焦点
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Escape' || e.key === 'Esc') && isOpen()) setOpen(false, true);
  });

  // 面板是 fixed 覆盖层：点到正文就收起，避免长期遮挡内容
  document.addEventListener('click', function (e) {
    if (!isOpen()) return;
    if (nav.contains(e.target) || btn.contains(e.target)) return;
    setOpen(false);
  });

  // 回到桌面宽度时导航本就常显，必须清掉移动端状态，
  // 否则 aria-expanded 与实际可见性不一致
  function onBreakpoint() {
    if (!mq || !mq.matches) setOpen(false);
  }
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', onBreakpoint);
    else if (mq.addListener) mq.addListener(onBreakpoint);
  }
  window.addEventListener('resize', onBreakpoint);
})();
(function () {
  if (!window.hljs) return;
  var blocks = document.querySelectorAll('pre code');
  for (var i = 0; i < blocks.length; i++) {
    var el = blocks[i];
    var cls = el.className || '';
    var pos = cls.indexOf('language-');
    // 未知语言（如 language-text）先去掉 class，否则 highlightElement 会抛错
    if (pos !== -1) {
      var lang = cls.slice(pos + 9).split(' ')[0];
      if (!hljs.getLanguage(lang)) {
        el.className = cls.replace('language-' + lang, '').trim();
      }
    }
    try { hljs.highlightElement(el); } catch (e) {}
  }
})();
(function () {
  // Math-Q1：静态页按需渐进增强（仅含公式页面触发，无公式页面 0 额外请求）。
  var root = document.getElementById('app') || document.body;
  if (!root || !root.querySelector('[data-math-tex]')) return;
  function run() {
    if (window.MathRender && typeof window.MathRender.renderIn === 'function') {
      window.MathRender.renderIn(root, { basePath: '../' });
    }
  }
  if (window.MathRender) { run(); return; }
  var s = document.createElement('script');
  s.src = '../js/math-render.js';
  s.async = true;
  s.onload = run;
  document.head.appendChild(s);
})();
