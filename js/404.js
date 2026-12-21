// GitHub Pages 托管在子路径 /blog/ 下，hash 路由的地址形如 /blog/#/course/xxx。
// 若用户直接输入旧链接或不存在的路径，跳回应用入口（保留 hash 便于恢复深链）。
(function () {
  try {
    var seg = location.pathname.split('/').filter(Boolean);
    // 取部署子路径：/blog/... -> /blog/
    var base = seg.length > 1 ? '/' + seg[0] + '/' : '/';
    var hash = location.hash || '';
    location.replace(base + hash);
  } catch (e) {
    location.replace('./');
  }
})();
