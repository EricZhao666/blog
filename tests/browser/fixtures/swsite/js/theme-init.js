// 尽早套用主题，避免深色模式下白屏闪烁（与主站一致；M5B 从静态页内联脚本外置）。
(function () {
  try {
    var t = localStorage.getItem('theme');
    if (!t && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) t = 'dark';
    if (t) document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
})();
