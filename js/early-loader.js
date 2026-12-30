// M5B：从 index.html 外置的 M4B-1 路由感知早期按需加载脚本（保持原有行为，兼容严格 CSP）。
(function () {
  try {
    var raw = location.hash.slice(1) || '/';
    var lists = [
      ['/post/', ['vendor/marked.min.js', 'vendor/purify.min.js', 'js/math-markdown.js', 'js/content-links.js', 'js/post-slugs.js']],
      ['/course/', ['vendor/marked.min.js', 'vendor/purify.min.js', 'js/math-markdown.js', 'js/content-links.js', 'js/courses.js']],
      ['/courses', ['js/courses.js', 'js/course-notes.js', 'js/note-slugs.js']],
      ['/project/', ['js/projects.js']],
      ['/projects', ['js/projects.js']],
      ['/tech', ['js/tech-navigation.js']],
      ['/graph', ['js/knowledge-graph.js', 'js/graph-demo.js', 'js/related.js']],
      ['/papers', ['js/papers.js']],
      ['/codelib/', ['js/codefiles.js', 'vendor/marked.min.js', 'vendor/purify.min.js', 'js/math-markdown.js']],
      ['/code', ['js/codefiles.js']],
      ['/editor', ['js/editor.js', 'vendor/marked.min.js', 'vendor/purify.min.js', 'js/math-markdown.js']],
      ['/lab/robot-2r', ['js/robot-kinematics.js', 'js/robot-demo.js']],
      ['/lab/pid-control', ['js/pid-simulation.js', 'js/pid-demo.js']],
      ['/lab/oee-analysis', ['js/oee-calculation.js', 'js/oee-demo.js']],
      ['/lab/spc-analysis', ['js/spc-calculation.js', 'js/spc-demo.js']],
      ['/lab/kalman-filter', ['js/kalman-calculation.js', 'js/kalman-demo.js']],
      ['/lab/path-planning', ['js/path-planning.js', 'js/path-planning-demo.js']],
      ['/lab/motion-profile', ['js/motion-profile.js', 'js/motion-profile-demo.js']],
      ['/lab/agv-scheduling', ['js/agv-scheduling.js', 'js/agv-scheduling-demo.js']],
      ['/lab/hand-eye-calibration', ['js/hand-eye-calibration.js', 'js/hand-eye-calibration-demo.js']]
    ];
    var hit = null;
    for (var i = 0; i < lists.length; i++) {
      if (raw === lists[i][0] || raw.indexOf(lists[i][0]) === 0) { hit = lists[i]; break; }
    }
    if (!hit) return;
    var map = window.__m4b1EarlyScripts = window.__m4b1EarlyScripts || {};
    hit[1].forEach(function (src) {
      if (map[src]) return;
      var p = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = src;
        s.async = false;
        s.onload = function () { resolve(); };
        s.onerror = function () {
          if (map[src] === p) delete map[src];
          reject(new Error('early script failed: ' + src));
        };
        document.head.appendChild(s);
      });
      p.catch(function () {});
      map[src] = p;
    });
  } catch (e) { /* 预加载失败不影响正常路由按需加载 */ }
})();
