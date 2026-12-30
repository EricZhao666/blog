/**
 * Blog Editor Module（按需加载，仅 #/editor 路由使用）
 *
 * M4C-R：从 js/app.js 拆出编辑器与草稿历史（约 98KB），避免路由专属代码占用首屏 JS 预算。
 * 依赖 app.js 暴露的全局函数（escapeHtml / renderMarkdown / getAllPosts 等）；
 * 由 app.js 的 loadEditorModule() 通过既有 loadScriptOnce 机制加载。
 */

// ============================================
// Editor
// Batch 8A   ：编辑器只导出本地 JSON（不联网、不写仓库、不需要 Token）
// Batch 8B-1 ：新增「编辑已有文章」模式（id 固定、链接不变、导出更新稿）
// ============================================

var EDIT_DRAFT_PREFIX = 'blog_draft_edit::';
var _editorMode = 'new';      // 'new' | 'edit'
var _editCtx = null;          // 编辑模式的原文快照 { id, title, date, tags, excerpt, content }

// 兼容期文章（js/user-posts.js）正文内联在 JSON 数组里，导入器不会写这个文件，
// 因此它们在编辑器里是**只读**的：绝不假装能改，也绝不覆盖。
function isLegacyPost(post) {
  if (!post || typeof USER_POSTS === 'undefined') return false;
  return USER_POSTS.some(function (u) { return u.id === post.id; });
}

function editorPostOptions(selectedId) {
  return getAllPosts().map(function (p) {
    var legacy = isLegacyPost(p);
    var label = p.title + '（' + p.date + '）' + (legacy ? ' · 只读' : '');
    return '<option value="' + escapeHtml(p.id) + '"' +
      (p.id === selectedId ? ' selected' : '') +
      (legacy ? ' data-legacy="1"' : '') + '>' + escapeHtml(label) + '</option>';
  }).join('');
}

// ============================================
// Markdown 编辑内核（Batch 8B-2）
// 设计原则：
//   1. 纯函数：输入 (text, start, end, …) → 输出 {start, end, replacement, selStart, selEnd}，
//      不碰 DOM，便于单元测试；按钮与快捷键共用同一套实现；
//   2. 应用层只做一件事：把结果交回 textarea（优先 document.execCommand('insertText')，
//      走浏览器原生编辑管线 → 原生 Undo/Redo 与 input 事件都不会被破坏）；
//   3. 所有插入都经过 escapeHtml 之外的 **Markdown 文本** 处理，不拼 HTML。
// ============================================

var MD_INDENT = '  ';                       // Tab 缩进 = 2 空格（GitHub 习惯）
var MD_IMAGE_DIR = 'images';                // 站内图片目录（仓库根，与 icons/ 同级）
var MD_IMAGE_MAX_BYTES = 2 * 1024 * 1024;   // 单张图片上限 2 MiB（本地校验，不上传）
var MD_PLACEHOLDER = {
  bold: '加粗文字',
  italic: '斜体文字',
  code: '代码',
  codeBody: '在这里写代码',
  linkText: '链接文字',
  imageAlt: '图片描述',
  tableCell: '列 1'
};

var MDEditor = (function () {
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function lineStartOf(text, i) {
    if (i <= 0) return 0;                       // 注意：不能从 i-1 之外的位置搜，否则开头就是 \n 时会偏一行
    var idx = text.lastIndexOf('\n', i - 1);
    return idx === -1 ? 0 : idx + 1;
  }

  function lineEndOf(text, i) {                       // 该行结尾（不含 \n）
    var idx = text.indexOf('\n', i);
    return idx === -1 ? text.length : idx;
  }

  // 选区覆盖的整块行范围。选区末尾正好落在行首时，不多算下一行。
  function blockRange(text, start, end) {
    var last = (end > start) ? end - 1 : start;
    return { start: lineStartOf(text, start), end: lineEndOf(text, last) };
  }

  function edit(start, end, replacement, selStart, selEnd) {
    var ss = (selStart == null) ? start : selStart;
    var se = (selEnd == null) ? ss : selEnd;
    return { start: start, end: end, replacement: replacement, selStart: ss, selEnd: se };
  }

  // ---- 行级编辑 ----
  function applyLines(text, start, end, transform) {
    var r = blockRange(text, start, end);
    var lines = text.slice(r.start, r.end).split('\n');
    var out = transform(lines, r);
    var block = out.join('\n');
    return edit(r.start, r.end, block, r.start, r.start + block.length);
  }

  function toggleLinePrefix(text, start, end, prefix, re) {
    return applyLines(text, start, end, function (lines) {
      var filled = lines.filter(function (l) { return l !== ''; });
      var all = filled.length > 0 && filled.every(function (l) { return re.test(l); });
      return lines.map(function (l) {
        if (all) return l.replace(re, '');
        var bare = l.replace(re, '');
        return prefix + bare;
      });
    });
  }

  function setHeading(text, start, end, level) {
    var want = new Array(level + 1).join('#') + ' ';
    var sameRe = new RegExp('^#{' + level + '} ');
    var anyRe = /^#{1,6} /;
    return applyLines(text, start, end, function (lines) {
      var filled = lines.filter(function (l) { return l !== ''; });
      var same = filled.length > 0 && filled.every(function (l) { return sameRe.test(l); });
      return lines.map(function (l) {
        if (same) return l.replace(sameRe, '');
        return want + l.replace(anyRe, '');
      });
    });
  }

  function toggleQuote(text, start, end) {
    return toggleLinePrefix(text, start, end, '> ', /^> ?/);
  }

  function toggleUnorderedList(text, start, end) {
    return toggleLinePrefix(text, start, end, '- ', /^(?:[-*+] )/);
  }

  function toggleOrderedList(text, start, end) {
    return applyLines(text, start, end, function (lines) {
      var filled = lines.filter(function (l) { return l !== ''; });
      var all = filled.length > 0 && filled.every(function (l) { return /^\d+\. /.test(l); });
      var n = 0;
      return lines.map(function (l) {
        var bare = l.replace(/^\d+\. /, '');
        if (all) return bare;
        n += 1;
        return n + '. ' + bare;
      });
    });
  }

  function indent(text, start, end, outdent) {
    var r = blockRange(text, start, end);
    var multiline = start !== end && text.slice(start, end).indexOf('\n') !== -1;
    if (!multiline && !outdent) {
      // 单点 Tab：插入一级缩进（2 空格）。不做"到下一个制表位"的对齐，
      // 因为 Markdown 里按 Tab 的预期就是"缩进一格"，对齐会让结果随列号跳变。
      return edit(start, end, MD_INDENT, start + MD_INDENT.length, start + MD_INDENT.length);
    }
    return applyLines(text, start, end, function (lines) {
      if (!outdent) return lines.map(function (l) { return l === '' ? l : MD_INDENT + l; });
      return lines.map(function (l) {
        if (l.slice(0, MD_INDENT.length) === MD_INDENT) return l.slice(MD_INDENT.length);
        return l.replace(/^ {1,2}/, '');
      });
    });
  }

  // ---- 行内包裹 ----
  function toggleInline(text, start, end, marker, placeholder) {
    var len = marker.length;
    if (start !== end) {
      var sel = text.slice(start, end);
      // 选区两侧已经有 marker → 取消格式
      if (text.slice(start - len, start) === marker && text.slice(end, end + len) === marker) {
        return edit(start - len, end + len, sel, start - len, end - len);
      }
      // 选区自身带着 marker（用户选中了 **粗体**）→ 取消格式
      if (sel.length >= 2 * len && sel.slice(0, len) === marker && sel.slice(-len) === marker &&
          sel.slice(len, -len).length) {
        var inner = sel.slice(len, sel.length - len);
        return edit(start, end, inner, start, start + inner.length);
      }
      return edit(start, end, marker + sel + marker, start + len, end + len);
    }
    var body = placeholder || '';
    return edit(start, end, marker + body + marker,
                start + len, start + len + body.length);
  }

  function bold(text, s, e) { return toggleInline(text, s, e, '**', MD_PLACEHOLDER.bold); }
  function italic(text, s, e) { return toggleInline(text, s, e, '*', MD_PLACEHOLDER.italic); }
  function inlineCode(text, s, e) { return toggleInline(text, s, e, '`', MD_PLACEHOLDER.code); }

  // ---- 代码块：正确处理换行与语言标记 ----
  function codeBlock(text, start, end, lang) {
    var r = blockRange(text, start, end);
    var blockText = text.slice(r.start, r.end);
    var m = /^```[^\n]*\n([\s\S]*?)\n```$/.exec(blockText);
    if (m) {                                       // 选区本身就是围栏块 → 取消
      var inner0 = m[1];
      return edit(r.start, r.end, inner0, r.start, r.start + inner0.length);
    }
    // 选区在围栏**内部**（上一次插入后选中的正是代码内容）→ 把上下两行围栏一起去掉
    if (r.start > 0) {
      var prevStart = lineStartOf(text, r.start - 1);
      var prevLine = text.slice(prevStart, r.start - 1);
      var afterStart = r.end + 1;
      if (/^```/.test(prevLine) && afterStart <= text.length) {
        var afterLine = text.slice(afterStart, lineEndOf(text, afterStart));
        if (/^```\s*$/.test(afterLine)) {
          return edit(prevStart, afterStart + afterLine.length, blockText,
                      prevStart, prevStart + blockText.length);
        }
      }
    }
    var inner = blockText;
    if (start === end && !inner) inner = MD_PLACEHOLDER.codeBody;
    var fence = '```' + (lang || '');
    var out = fence + '\n' + inner + '\n```';
    var innerStart = r.start + fence.length + 1;
    return edit(r.start, r.end, out, innerStart, innerStart + inner.length);
  }

  // ---- 链接 / 图片 ----
  function link(text, start, end, url) {
    var sel = text.slice(start, end);
    var isUrl = /^https?:\/\/\S+$/i.test(sel.trim());
    var fromSelection = !!sel && !isUrl;
    var label = fromSelection ? sel : MD_PLACEHOLDER.linkText;
    var target = isUrl ? sel.trim() : (url || 'https://');
    var snippet = '[' + label + '](' + mdUrl(target) + ')';
    // 选区已是文字 → 选中 URL 段（下一步就是粘贴地址）；否则选中占位文字
    var open = snippet.lastIndexOf('(') + 1;
    var close = snippet.length - 1;
    if (fromSelection) return edit(start, end, snippet, start + open, start + close);
    return edit(start, end, snippet, start + 1, start + 1 + label.length);
  }

  function image(alt, url) {
    var snippet = '![' + sanitizeAlt(alt) + '](' + mdUrl(url) + ')';
    return { snippet: snippet };
  }

  function table(text, start, end) {
    var head = '| 列 1 | 列 2 | 列 3 |';
    var sep = '| --- | --- | --- |';
    var row = '|  |  |  |';
    var block = head + '\n' + sep + '\n' + row;
    // 不在行首 → 先换行，保证表格独立成块
    var pre = (start !== 0 && text.charAt(start - 1) !== '\n') ? '\n' : '';
    var snippet = pre + block;
    var cellStart = start + pre.length + 2;          // '| ' 之后
    return edit(start, end, snippet, cellStart, cellStart + MD_PLACEHOLDER.tableCell.length);
  }

  function hr(text, start, end) {
    var pre = (start !== 0 && text[start - 1] !== '\n') ? '\n' : '';
    var snippet = pre + '---\n';
    return edit(start, end, snippet, start + snippet.length, start + snippet.length);
  }

  // ---- 文本安全 ----
  function sanitizeAlt(alt) {
    return String(alt == null ? '' : alt)
      .replace(/[\r\n]+/g, ' ')
      .replace(/[[\]]/g, '')
      .trim()
      .slice(0, 120) || MD_PLACEHOLDER.imageAlt;
  }

  // Markdown 链接目标：含括号/尖括号时用 <…> 包起来，避免提前闭合
  function mdUrl(url) {
    var u = String(url == null ? '' : url).trim();
    if (/[()<>\s]/.test(u)) return '<' + u.replace(/[<>]/g, '') + '>';
    return u;
  }

  // 图片地址白名单：https 绝对地址，或站内相对路径（拒绝 javascript:/data:/http: 等）
  function validateImageUrl(raw) {
    var url = String(raw == null ? '' : raw).trim();
    if (!url) return { ok: false, error: '请输入图片地址' };
    if (/[\u0000-\u001f\u007f]/.test(url)) return { ok: false, error: '地址里包含控制字符' };
    if (/\s/.test(url)) return { ok: false, error: '地址里不能有空格（请用 %20 或改用无空格路径）' };
    if (/[<>"`\\]/.test(url)) return { ok: false, error: '地址里不能出现 < > " ` \\ 这些字符' };

    var scheme = /^([A-Za-z][A-Za-z0-9+.\-]*):/.exec(url);
    if (scheme) {
      var s = scheme[1].toLowerCase();
      if (s === 'https') return { ok: true, url: url, kind: 'remote' };
      if (s === 'http') {
        return { ok: false, error: '只支持 https:// 或站内相对路径（http 会被浏览器按混合内容拦截）' };
      }
      return { ok: false, error: '不支持的协议 ' + s + ':（只允许 https://）' };
    }
    if (url.indexOf('//') === 0) {
      return { ok: false, error: '协议相对地址（//…）不安全，请写完整的 https://' };
    }
    if (url.charAt(0) === '#') return { ok: false, error: '这不是图片地址' };
    if (url.split('/').indexOf('..') !== -1) {
      return { ok: false, error: '站内路径不能包含 ..（会跳出站点根目录）' };
    }
    return { ok: true, url: url, kind: 'relative' };
  }

  var MIME_EXT = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif'
  };
  var EXT_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
                   '.webp': 'image/webp', '.gif': 'image/gif' };

  function checkImageFile(file) {
    if (!file) return { ok: false, error: '请选择一张本地图片' };
    var name = String(file.name || '');
    var ext = (/\.[^.]+$/.exec(name) || [''])[0].toLowerCase();
    var type = String(file.type || '').toLowerCase();
    if (!MIME_EXT[type] && !EXT_MIME[ext]) {
      return { ok: false, error: '只支持 PNG / JPEG / WebP / GIF' };
    }
    var size = Number(file.size || 0);
    if (size <= 0) return { ok: false, error: '这个文件是空的' };
    if (size > MD_IMAGE_MAX_BYTES) {
      return { ok: false, error: '图片过大（' + (size / 1024 / 1024).toFixed(1) + ' MB > 2 MB 上限）' };
    }
    return { ok: true, ext: MIME_EXT[type] || ext.replace('.jpeg', '.jpg'), mime: type || EXT_MIME[ext] };
  }

  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return h >>> 0;
  }

  // 安全文件名：ASCII slug + 基于 (文件名, 大小, 修改时间) 的短哈希 → 同名不同图不会互相覆盖
  function suggestImagePath(file) {
    var check = checkImageFile(file);
    if (!check.ok) return check;
    var name = String(file.name || 'image');
    var base = name.replace(/\.[^.]+$/, '');
    var slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';
    var hash = fnv1a(base + '|' + (file.size || 0) + '|' + (file.lastModified || 0)).toString(36).slice(0, 6);
    return { ok: true, path: MD_IMAGE_DIR + '/' + slug + '-' + hash + check.ext };
  }

  function stats(text) {
    var t = String(text == null ? '' : text);
    var chars = t.replace(/\s/g, '').length;
    var cjk = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    var words = (t.replace(/[\u4e00-\u9fa5]/g, '').match(/\b\w+\b/g) || []).length;
    return { chars: chars, cjk: cjk, words: words, minutes: readingTime(t) };
  }

  return {
    bold: bold, italic: italic, inlineCode: inlineCode,
    setHeading: setHeading, codeBlock: codeBlock,
    toggleQuote: toggleQuote, toggleUnorderedList: toggleUnorderedList,
    toggleOrderedList: toggleOrderedList,
    link: link, image: image, table: table, hr: hr, indent: indent,
    toggleInline: toggleInline, toggleLinePrefix: toggleLinePrefix,
    sanitizeAlt: sanitizeAlt, mdUrl: mdUrl, validateImageUrl: validateImageUrl,
    checkImageFile: checkImageFile, suggestImagePath: suggestImagePath,
    stats: stats, linesOf: blockRange, clamp: clamp
  };
})();
window.MDEditor = MDEditor;

// 把一次编辑写回 textarea。
// 优先 execCommand('insertText')：它走浏览器原生编辑管线，**原生 Undo/Redo 与 input 事件都保留**；
// 只有环境不支持时才退化为 setRangeText + 手动派发 input（jsdom 等）。
function applyMarkdownEdit(textarea, ed) {
  if (!textarea || !ed) return false;
  textarea.focus();
  textarea.setSelectionRange(ed.start, ed.end);

  var done = false;
  if (typeof document.execCommand === 'function') {
    try { done = document.execCommand('insertText', false, ed.replacement); } catch (e) { done = false; }
  }
  if (!done) {
    if (typeof textarea.setRangeText === 'function') {
      textarea.setRangeText(ed.replacement, ed.start, ed.end, 'end');
    } else {
      textarea.value = textarea.value.slice(0, ed.start) + ed.replacement + textarea.value.slice(ed.end);
    }
    // execCommand 路径会自动触发 input；退化路径需要手动补，保证草稿与预览都更新
    var ev;
    try {
      ev = new Event('input', { bubbles: true });
    } catch (e) {
      ev = document.createEvent('Event');
      ev.initEvent('input', true, false);
    }
    textarea.dispatchEvent(ev);
  }

  var value = textarea.value;
  var s = MDEditor.clamp(ed.selStart, 0, value.length);
  var e2 = MDEditor.clamp(ed.selEnd, s, value.length);
  textarea.setSelectionRange(s, e2);
  textarea.focus();
  return true;
}

// 工具栏动作表：id → 纯函数（按钮与快捷键共用）
function runMarkdownAction(action, textarea) {
  if (!textarea) return false;
  var text = textarea.value;
  var s = textarea.selectionStart;
  var e = textarea.selectionEnd;
  var langEl = document.getElementById('editorCodeLang');
  var ed = null;

  switch (action) {
    case 'h1': ed = MDEditor.setHeading(text, s, e, 1); break;
    case 'h2': ed = MDEditor.setHeading(text, s, e, 2); break;
    case 'h3': ed = MDEditor.setHeading(text, s, e, 3); break;
    case 'bold': ed = MDEditor.bold(text, s, e); break;
    case 'italic': ed = MDEditor.italic(text, s, e); break;
    case 'code': ed = MDEditor.inlineCode(text, s, e); break;
    case 'codeblock': ed = MDEditor.codeBlock(text, s, e, langEl ? langEl.value : ''); break;
    case 'ul': ed = MDEditor.toggleUnorderedList(text, s, e); break;
    case 'ol': ed = MDEditor.toggleOrderedList(text, s, e); break;
    case 'quote': ed = MDEditor.toggleQuote(text, s, e); break;
    case 'link': ed = MDEditor.link(text, s, e); break;
    case 'table': ed = MDEditor.table(text, s, e); break;
    case 'hr': ed = MDEditor.hr(text, s, e); break;
    case 'indent': ed = MDEditor.indent(text, s, e, false); break;
    case 'outdent': ed = MDEditor.indent(text, s, e, true); break;
    default: return false;
  }
  return ed ? applyMarkdownEdit(textarea, ed) : false;
}
window.runMarkdownAction = runMarkdownAction;

// ============================================
// DraftHistory（Batch 8B-3）：草稿历史快照
//
// 设计约束（对应 BATCH8B3_REPORT.md「历史版本存储结构」）：
//   1. 现有 localStorage 草稿（blog_draft / blog_draft_edit::<id>）**保持不动**，
//      历史快照另存 IndexedDB；IndexedDB 不可用时退化为进程内内存（只有当前标签页可见）。
//   2. 隔离：scopeKey = 'new' 或 'edit:<文章 id>'，两者、以及不同 id 之间永不互相覆盖。
//   3. 去重：内容指纹（标题/日期/标签/摘要/正文 的 FNV-1a）相同则不重复写入。
//   4. 配额：每个 scopeKey 最多 10 条；先淘汰最旧的 auto，再淘汰最旧的"受保护"记录。
//   5. 只保存 6 个白名单字段，绝不写入 Token/密码等无关数据，也不发起任何网络请求。
//   6. 所有方法都返回 Promise<结果对象>，**从不 reject**：历史模块故障不能影响草稿与导出。
// ============================================
var DraftHistory = (function () {
  var DB_NAME = 'blog-draft-history';
  var DB_VERSION = 1;
  var STORE = 'snapshots';
  var MAX_PER_SCOPE = 10;
  var AUTO_INTERVAL_MS = 5 * 60 * 1000;      // 自动快照最小间隔（约 5 分钟）
  var PREVIEW_CHARS = 80;

  var KIND_MANUAL = 'manual';
  var KIND_AUTO = 'auto';
  var KIND_BACKUP = 'restore-backup';

  var cfg = { scope: 'new', postId: '', now: null };
  var backend = null;            // { name, listAll, put, remove, clear }
  var degradeReason = '';
  var cache = [];                // 当前 scope 的记录（内存镜像，按 savedAt 倒序）
  var lastAutoAt = 0;
  var scopeLoaded = false;       // 是否已经把该 scope 的历史读进内存（防重入）
  var readyPromise = null;
  var tabId = Math.random().toString(36).slice(2, 8);

  function nowMs(at) {
    if (typeof at === 'number' && isFinite(at)) return at;
    if (cfg.now) return cfg.now();
    return Date.now();
  }

  function scopeKey() {
    return cfg.scope === 'edit' ? 'edit:' + (cfg.postId || '') : 'new';
  }

  function hash(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return h.toString(36);
  }

  // 只取白名单字段：历史里绝不允许出现 token / password / 其它状态
  function pickState(state) {
    var s = state || {};
    var tags = s.tags;
    if (typeof tags === 'string') {
      tags = tags.split(/[,，]/).map(function (t) { return t.trim(); })
        .filter(function (t) { return t; });
    }
    if (!Array.isArray(tags)) tags = [];
    return {
      title: String(s.title == null ? '' : s.title),
      date: String(s.date == null ? '' : s.date).slice(0, 10),
      tags: tags.slice(0, 30).map(function (t) { return String(t).slice(0, 40); }),
      excerpt: String(s.excerpt == null ? '' : s.excerpt).slice(0, 2000),
      content: String(s.content == null ? '' : s.content)
    };
  }

  function fingerprint(snap) {
    return hash([snap.title, snap.date, snap.tags.join('\u0001'), snap.excerpt, snap.content].join('\u0000'));
  }

  function sortDesc(list) {
    return list.slice().sort(function (a, b) {
      if (b.savedAt !== a.savedAt) return b.savedAt - a.savedAt;
      return String(b.id) < String(a.id) ? -1 : 1;
    });
  }

  // ---------------------------------------------------------------- 后端
  function openDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined' || !indexedDB) {
        reject(new Error('IndexedDB 不可用'));
        return;
      }
      var req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          var os = db.createObjectStore(STORE, { keyPath: 'id' });
          os.createIndex('byScope', 'scopeKey', { unique: false });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('打开 IndexedDB 失败')); };
      req.onblocked = function () { reject(new Error('IndexedDB 被其它标签页阻塞')); };
    });
  }

  function makeIdbBackend(db) {
    function txDone(tx, resolve, reject) {
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB 事务失败')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB 事务中止')); };
    }
    return {
      name: 'idb',
      listAll: function () {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readonly');
          var req = tx.objectStore(STORE).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { reject(req.error || new Error('读取历史失败')); };
        });
      },
      put: function (rec) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(rec);
          txDone(tx, resolve, reject);
        });
      },
      remove: function (id) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).delete(id);
          txDone(tx, resolve, reject);
        });
      },
      clear: function () {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).clear();
          txDone(tx, resolve, reject);
        });
      }
    };
  }

  function makeMemoryBackend(reason) {
    var mem = [];
    return {
      name: 'memory',
      listAll: function () { return Promise.resolve(mem.slice()); },
      put: function (rec) {
        var i = mem.findIndex(function (r) { return r.id === rec.id; });
        if (i >= 0) mem[i] = rec; else mem.push(rec);
        return Promise.resolve(true);
      },
      remove: function (id) {
        var i = mem.findIndex(function (r) { return r.id === id; });
        if (i >= 0) mem.splice(i, 1);
        return Promise.resolve(true);
      },
      clear: function () {
        mem = mem.filter(function (r) { return r.scopeKey !== scopeKey(); });
        return Promise.resolve(true);
      },
      reason: reason || ''
    };
  }

  function ensureBackend() {
    if (backend) return Promise.resolve(backend);
    return openDb().then(function (db) {
      backend = makeIdbBackend(db);
      return backend;
    }).catch(function (err) {
      degradeReason = (err && err.message) || String(err);
      backend = makeMemoryBackend(degradeReason);
      return backend;
    });
  }

  // ---------------------------------------------------------------- 查询
  function loadScope() {
    return ensureBackend().then(function (be) { return be.listAll(); }).then(function (all) {
      var key = scopeKey();
      // 损坏记录（缺字段/类型不对）单独丢弃，不能连累同 scope 的其它正常版本
      var mine = sortDesc((all || []).filter(function (r) {
        return r && r.scopeKey === key && typeof r.id === 'string' &&
          typeof r.savedAt === 'number' && isFinite(r.savedAt) &&
          typeof r.content === 'string' && typeof r.title === 'string';
      }));
      cache = mine;
      lastAutoAt = 0;
      mine.forEach(function (r) {
        if (r.kind === KIND_AUTO && r.savedAt > lastAutoAt) lastAutoAt = r.savedAt;
      });
      scopeLoaded = true;
      return mine;
    }).catch(function (err) {
      degradeReason = degradeReason || ((err && err.message) || String(err));
      cache = cache || [];
      scopeLoaded = true;
      return cache;
    });
  }

  // ---------------------------------------------------------------- 写入
  function buildRecord(kind, snap, at) {
    var fp = fingerprint(snap);
    return {
      id: scopeKey() + '|' + at + '|' + Math.random().toString(36).slice(2, 7),
      scopeKey: scopeKey(),
      scope: cfg.scope,
      postId: cfg.postId || '',
      kind: kind,
      savedAt: at,
      savedAtISO: new Date(at).toISOString(),
      title: snap.title,
      date: snap.date,
      tags: snap.tags.slice(),
      excerpt: snap.excerpt,
      content: snap.content,
      chars: snap.content.replace(/\s/g, '').length,
      hash: fp,
      tabId: tabId
    };
  }

  // 配额：先删最旧的 auto，再删最旧的受保护记录；手动版本优先保留
  function prune(list, be) {
    if (list.length <= MAX_PER_SCOPE) return Promise.resolve({ trimmed: 0, list: list });
    var keep = list.slice();
    var removed = 0;
    var over = keep.length - MAX_PER_SCOPE;
    // 1) 从最旧的 auto 开始
    for (var i = keep.length - 1; i >= 0 && removed < over; i--) {
      if (keep[i].kind === KIND_AUTO) { keep.splice(i, 1); removed++; }
    }
    // 2) 仍超限：动最旧的受保护记录（restore-backup 先于 manual）
    for (var j = keep.length - 1; j >= 0 && removed < over; j--) {
      if (keep[j].kind !== KIND_MANUAL) { keep.splice(j, 1); removed++; }
    }
    for (var k = keep.length - 1; k >= 0 && removed < over; k--) {
      keep.splice(k, 1); removed++;
    }
    var drop = list.filter(function (r) { return keep.indexOf(r) === -1; });
    return Promise.all(drop.map(function (r) {
      return be.remove(r.id).catch(function () { return false; });
    })).then(function () {
      cache = sortDesc(keep);
      return { trimmed: removed, list: cache };
    });
  }

  function snapshot(kind, state, atMs) {
    var at = nowMs(atMs);
    var snap = pickState(state);
    try {
      if (!snap.content.trim() && !snap.title.trim()) {
        return Promise.resolve({ ok: false, saved: false, error: '空白内容不保存为历史版本' });
      }
      return ensureBackend().then(function (be) {
        return be.listAll().then(function (all) {
          var mine = sortDesc((all || []).filter(function (r) {
            return r && r.scopeKey === scopeKey();
          }));
          var fp = fingerprint(snap);
          var dup = mine.some(function (r) { return r.hash === fp; });   // 同内容不重复
          if (dup) {
            cache = mine;
            return { ok: true, saved: false, skipped: 'duplicate', count: mine.length };
          }
          var rec = buildRecord(kind || KIND_MANUAL, snap, at);
          return be.put(rec).then(function () {
            var next = sortDesc([rec].concat(mine));
            if (kind === KIND_AUTO) lastAutoAt = Math.max(lastAutoAt, at);
            return prune(next, be).then(function (p) {
              return { ok: true, saved: true, record: rec, count: p.list.length,
                       trimmed: p.trimmed, backend: be.name };
            });
          });
        });
      }).catch(function (err) {
        var msg = (err && err.message) || String(err);
        var name = (err && err.name) || '';
        if (/quota/i.test(name) || /QuotaExceeded|quota/i.test(msg)) {
          return { ok: false, saved: false, error: '浏览器存储空间不足，无法保存历史版本' };
        }
        return { ok: false, saved: false, error: '历史版本写入失败：' + msg };
      });
    } catch (e) {
      return Promise.resolve({ ok: false, saved: false, error: '历史版本模块异常：' + ((e && e.message) || e) });
    }
  }

  function maybeAuto(state, atMs) {
    var at = nowMs(atMs);
    if (!scopeLoaded) {
      // 第一次进来先读一遍该 scope 的历史（只重入一次；用 scopeLoaded 而不是 lastAutoAt 判断，
      // 否则"还没有任何自动版本"时会无限递归）
      return loadScope().then(function () {
        if (lastAutoAt && at - lastAutoAt < AUTO_INTERVAL_MS) {
          return { ok: true, saved: false, skipped: 'throttled' };
        }
        return snapshot(KIND_AUTO, state, at);
      });
    }
    if (lastAutoAt && at - lastAutoAt < AUTO_INTERVAL_MS) {
      return Promise.resolve({ ok: true, saved: false, skipped: 'throttled' });
    }
    return snapshot(KIND_AUTO, state, at);
  }

  // ---------------------------------------------------------------- 差异
  function diff(oldRec, state) {
    var cur = pickState(state);
    var oldText = String((oldRec && oldRec.content) || '');
    var newText = cur.content;
    function lines(t) {
      return String(t || '').split('\n').filter(function (l) { return l.trim() !== ''; });
    }
    var a = lines(oldText), b = lines(newText);
    var counts = Object.create(null);
    a.forEach(function (l) { counts[l] = (counts[l] || 0) + 1; });
    var matched = 0;
    b.forEach(function (l) {
      if (counts[l] > 0) { counts[l]--; matched++; }
    });
    var charsOld = oldText.replace(/\s/g, '').length;
    var charsNew = newText.replace(/\s/g, '').length;
    var added = b.length - matched;
    var removed = a.length - matched;
    var bits = ['字数 ' + charsOld + ' → ' + charsNew + '（' + (charsNew - charsOld >= 0 ? '+' : '') + (charsNew - charsOld) + '）'];
    if (added || removed) bits.push('行 ' + (added ? '+' + added : '±0') + ' / ' + (removed ? '−' + removed : '−0'));
    if ((oldRec && oldRec.title) !== cur.title) bits.push('标题已改');
    if (JSON.stringify((oldRec && oldRec.tags) || []) !== JSON.stringify(cur.tags)) bits.push('标签已改');
    if ((oldRec && oldRec.excerpt) !== cur.excerpt) bits.push('摘要已改');
    return { charsOld: charsOld, charsNew: charsNew, addedLines: added, removedLines: removed,
             summary: bits.join('；') };
  }

  // ---------------------------------------------------------------- 公开 API
  return {
    KINDS: { MANUAL: KIND_MANUAL, AUTO: KIND_AUTO, BACKUP: KIND_BACKUP },
    MAX_PER_SCOPE: MAX_PER_SCOPE,
    AUTO_INTERVAL_MS: AUTO_INTERVAL_MS,
    PREVIEW_CHARS: PREVIEW_CHARS,

    configure: function (opts) {
      var o = opts || {};
      var nextScope = o.scope === 'edit' ? 'edit' : 'new';
      var nextId = nextScope === 'edit' ? String(o.postId || '') : '';
      if (nextScope !== cfg.scope || nextId !== cfg.postId) {
        cfg.scope = nextScope;
        cfg.postId = nextId;
        cache = [];
        lastAutoAt = 0;
        scopeLoaded = false;
        readyPromise = null;
      }
      if (typeof o.now === 'function') cfg.now = o.now;
      return scopeKey();
    },
    scopeKey: scopeKey,
    init: function () {
      if (!readyPromise) {
        readyPromise = ensureBackend().then(function (be) {
          return loadScope().then(function (list) {
            return { ok: true, backend: be.name, count: list.length,
                     degraded: be.name !== 'idb', reason: degradeReason || '' };
          });
        }).catch(function (err) {
          return { ok: false, backend: 'none', count: 0, degraded: true,
                   reason: (err && err.message) || String(err) };
        });
      }
      return readyPromise;
    },
    list: function () {
      return loadScope().catch(function () { return cache.slice(); });
    },
    snapshot: snapshot,
    maybeAuto: maybeAuto,
    remove: function (id) {
      if (!id) return Promise.resolve({ ok: false, error: '缺少记录 id' });
      return ensureBackend().then(function (be) {
        return be.remove(id).then(function () {
          cache = cache.filter(function (r) { return r.id !== id; });
          return { ok: true, count: cache.length };
        });
      }).catch(function (err) {
        return { ok: false, error: '删除失败：' + ((err && err.message) || err) };
      });
    },
    clear: function () {
      return ensureBackend().then(function (be) {
        return be.listAll().then(function (all) {
          var mine = (all || []).filter(function (r) { return r && r.scopeKey === scopeKey(); });
          return Promise.all(mine.map(function (r) {
            return be.remove(r.id).catch(function () { return false; });
          })).then(function () {
            cache = [];
            lastAutoAt = 0;
            return { ok: true, count: 0 };
          });
        });
      }).catch(function (err) {
        return { ok: false, error: '清理失败：' + ((err && err.message) || err) };
      });
    },
    stats: function () {
      return { scopeKey: scopeKey(), count: cache.length, lastAutoAt: lastAutoAt,
               backend: backend ? backend.name : 'none', tabId: tabId };
    },
    pickState: pickState,
    fingerprint: function (state) { return fingerprint(pickState(state)); },
    diff: diff,
    // 测试专用：重置后端与缓存（不影响 localStorage 草稿）
    _resetForTests: function (overrideBackend, opts) {
      backend = overrideBackend || null;
      cache = [];
      lastAutoAt = 0;
      scopeLoaded = false;
      readyPromise = null;
      degradeReason = (opts && opts.reason) || '';
      cfg = { scope: 'new', postId: '', now: null };
      tabId = 'testtab';
    },
    _injectBackend: function (be) {
      backend = be;
      readyPromise = null;
      cache = [];
      lastAutoAt = 0;
      scopeLoaded = false;
    }
  };
})();
if (typeof window !== 'undefined') window.DraftHistory = DraftHistory;

function editorToolbarHtml() {
  function btn(action, label, title) {
    return '<button type="button" class="editor-tool-btn" data-md="' + action +
      '" title="' + title + '" aria-label="' + title + '">' + label + '</button>';
  }
  var langs = ['', 'python', 'javascript', 'bash', 'json', 'html', 'css', 'sql', 'yaml', 'text'];
  var langSelect = '<select id="editorCodeLang" class="editor-lang" title="代码块语言" ' +
    'aria-label="代码块语言">' + langs.map(function (l) {
      return '<option value="' + l + '">' + (l || '无语言') + '</option>';
    }).join('') + '</select>';

  return '<div class="editor-toolbar" id="editorToolbar" role="toolbar" aria-label="Markdown 工具栏">' +
    btn('h1', 'H1', '一级标题') + btn('h2', 'H2', '二级标题') + btn('h3', 'H3', '三级标题') +
    '<span class="editor-tool-sep" aria-hidden="true"></span>' +
    btn('bold', '<b>B</b>', '加粗 (Ctrl+B)') +
    btn('italic', '<i>I</i>', '斜体 (Ctrl+I)') +
    btn('code', '&lt;/&gt;', '行内代码') +
    btn('codeblock', '```', '多行代码块') + langSelect +
    '<span class="editor-tool-sep" aria-hidden="true"></span>' +
    btn('ul', '• 列表', '无序列表') +
    btn('ol', '1. 列表', '有序列表') +
    btn('quote', '❝ 引用', '引用') +
    '<span class="editor-tool-sep" aria-hidden="true"></span>' +
    btn('link', '🔗 链接', '插入链接 (Ctrl+K)') +
    btn('image', '🖼 图片', '插入图片') +
    btn('table', '▦ 表格', '插入表格') +
    btn('hr', '—', '分割线') +
    '</div>';
}

function editorImagePanelHtml() {
  return '' +
    '<div class="editor-image-panel" id="editorImagePanel" hidden>' +
    '  <div class="editor-image-head">' +
    '    <strong>插入图片</strong>' +
    '    <button type="button" class="editor-tool-btn" data-img="close" title="关闭" aria-label="关闭">\u2716</button>' +
    '  </div>' +
    '  <div class="editor-image-tabs" role="tablist">' +
    '    <button type="button" class="editor-tab active" data-img-tab="url" role="tab" aria-selected="true">图片链接</button>' +
    '    <button type="button" class="editor-tab" data-img-tab="file" role="tab" aria-selected="false">本地图片</button>' +
    '  </div>' +
    '  <div class="editor-image-alt">' +
    '    <label class="editor-image-label" for="editorImageAlt">图片描述（alt，可选）</label>' +
    '    <input type="text" id="editorImageAlt" class="editor-input" placeholder="图片描述">' +
    '  </div>' +
    '  <div class="editor-image-pane" data-img-pane="url">' +
    '    <label class="editor-image-label" for="editorImageUrl">图片地址</label>' +
    '    <input type="text" id="editorImageUrl" class="editor-input" placeholder="https://… 或 images/example.png">' +
    '    <p class="editor-image-hint">只接受 <code>https://</code> 绝对地址或站内相对路径（如 <code>images/x.png</code>）。' +
    '      预览统一经过 DOMPurify，<code>javascript:</code> 之类的协议会被拒绝。</p>' +
    '    <button type="button" class="editor-btn editor-btn-primary" data-img="insert-url">插入链接图片</button>' +
    '  </div>' +
    '  <div class="editor-image-pane" data-img-pane="file" hidden>' +
    '    <label class="editor-image-label" for="editorImageFile">选择本地图片（PNG / JPEG / WebP / GIF，\u2264 2 MB）</label>' +
    '    <input type="file" id="editorImageFile" class="editor-input editor-file" ' +
    'accept="image/png,image/jpeg,image/webp,image/gif">' +
    '    <div class="editor-image-preview"><img id="editorImagePreview" alt="本地预览" hidden></div>' +
    '    <p class="editor-image-path" id="editorImagePath" hidden></p>' +
    '    <p class="editor-image-warn" id="editorImageWarn" hidden>\u26A0\uFE0F <b>仅本地预览</b>：' +
    '      这张图还没放进仓库，文章里的引用在提交前会显示为坏图。' +
    '      请把原图按上面的路径放进仓库，并与文章一起提交 PR。</p>' +
    '    <button type="button" class="editor-btn editor-btn-primary" data-img="insert-file" disabled>插入图片引用</button>' +
    '  </div>' +
    '  <div class="editor-image-error" id="editorImageError" role="alert"></div>' +
    '</div>';
}

function editorStatsHtml() {
  var isEdit = _editorMode === 'edit' && !!_editCtx;
  return '<div class="editor-stats" id="editorStats" data-stat-mode="' + (isEdit ? 'edit' : 'new') + '">' +
    '<span data-stat="chars">0 字</span>' +
    '<span data-stat="words">0 个英文词</span>' +
    '<span data-stat="minutes">\u2248 1 分钟</span>' +
    '<span data-stat="mode">' + (isEdit ? '\u7F16\u8F91\u6A21\u5F0F' : '\u65B0\u589E\u6A21\u5F0F') + '</span>' +
    '<span data-stat="id"' + (isEdit ? '' : ' hidden') + '>id: ' +
    escapeHtml(isEdit ? _editCtx.id : '') + '</span>' +
    '<span data-stat="draft" data-state="empty">\u672C\u5730\u8349\u7A3F\uFF1A\u672A\u4FDD\u5B58</span>' +
    '</div>';
}

function renderEditor(editId) {
  var isEdit = !!editId;
  _editorMode = isEdit ? 'edit' : 'new';
  if (!isEdit) _editCtx = null;

  // 两种模式各有独立草稿（新增 = blog_draft；编辑 = blog_draft_edit::<id>），互不覆盖
  var state = isEdit ? loadEditDraftState(editId) : loadNewDraftState();
  var dateValue = isEdit ? (state.date || '') : '';

  return '' +
    '<div class="editor-page">' +
    (isEdit
      ? '  <h1 class="page-title">\u{1F4DD} \u7F16\u8F91\u6587\u7AE0</h1>' +
        '  <p class="page-desc">\u6B63\u5728\u7F16\u8F91\u5DF2\u53D1\u5E03\u7684\u6587\u7AE0\uFF08id \u56FA\u5B9A\uFF0C\u94FE\u63A5\u4E0D\u53D8\uFF09\u3002\u6539\u5B8C\u5BFC\u51FA<b>\u66F4\u65B0\u7A3F JSON</b>\uFF0C\u518D\u7528 <code>scripts/import_post.py --mode update</code> \u66F4\u65B0\u672C\u5730\u4ED3\u5E93\uFF1B\u7F16\u8F91\u5668\u4E0D\u4F1A\u76F4\u63A5\u6539\u7AD9\u70B9\u3002</p>'
      : '  <h1 class="page-title">\u270F\uFE0F \u65B0\u5EFA\u6587\u7AE0</h1>' +
        '  <p class="page-desc">\u5728\u6D4F\u89C8\u5668\u91CC\u5199 Markdown \u5E76\u5B9E\u65F6\u9884\u89C8\uFF0C\u7136\u540E<b>\u5BFC\u51FA\u6587\u7AE0 JSON</b>\uFF1B\u53D1\u5E03\u8D70\u672C\u5730\u5BFC\u5165\u811A\u672C + \u624B\u52A8 PR\uFF0C\u7F16\u8F91\u5668\u4E0D\u518D\u76F4\u63A5\u5199\u5165\u4ED3\u5E93\u3002</p>') +
    '  <div class="editor-form">' +
    '    <div class="editor-mode-bar">' +
    '      <label class="editor-mode-label" for="editorPostPicker">\u6253\u5F00\u5DF2\u6709\u6587\u7AE0</label>' +
    '      <select id="editorPostPicker" class="editor-input editor-post-select" data-editor-post-picker="1">' +
    '        <option value="">\u2014 \u9009\u62E9\u4E00\u7BC7\u5DF2\u53D1\u5E03\u6587\u7AE0 \u2014</option>' +
    editorPostOptions(isEdit ? editId : '') +
    '      </select>' +
    (isEdit
      ? '<span class="editor-badge editor-badge-edit">\u7F16\u8F91\u6A21\u5F0F \u00B7 id: <code>' + escapeHtml(editId) + '</code>\uFF08\u56FA\u5B9A\uFF09</span>' +
        '<button class="editor-btn editor-btn-ghost" data-editor-action="exit-edit">\u2716 \u9000\u51FA\u7F16\u8F91</button>'
      : '<span class="editor-badge">\u65B0\u589E\u6A21\u5F0F</span>') +
    '    </div>' +
    '    <input type="text" id="editorTitle" class="editor-input editor-input-title" placeholder="\u6587\u7AE0\u6807\u9898" aria-label="\u6587\u7AE0\u6807\u9898" value="' + escapeHtml(state.title || '') + '">' +
    '    <input type="text" id="editorTags" class="editor-input editor-input-tags" placeholder="\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09\uFF0C\u5982\uFF1A\u673A\u68B0\u81C2, VLA, \u6280\u672F\u7B14\u8BB0" aria-label="\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09" value="' + escapeHtml(state.tags || '') + '">' +
    '    <textarea id="editorExcerpt" class="editor-input editor-textarea-excerpt" placeholder="\u6458\u8981\uFF08\u53EF\u9009\uFF0C\u7559\u7A7A\u81EA\u52A8\u751F\u6210\uFF09" aria-label="\u6458\u8981\uFF08\u53EF\u9009\uFF0C\u7559\u7A7A\u81EA\u52A8\u751F\u6210\uFF09" rows="2">' + escapeHtml(state.excerpt || '') + '</textarea>' +
    (isEdit
      ? '    <div class="editor-date-row">' +
        '      <span>\u53D1\u5E03\u65E5\u671F</span>' +
        '      <input type="text" id="editorDate" class="editor-input editor-input-date" value="' + escapeHtml(dateValue) + '" placeholder="YYYY-MM-DD">' +
        '      <span class="editor-date-hint">\u9ED8\u8BA4\u4FDD\u7559\u539F\u6587\u7AE0\u65E5\u671F\uFF0C\u4E0D\u6539\u5C31\u4E0D\u4F1A\u53D8</span>' +
        '    </div>'
      : '') +
    editorToolbarHtml() +
    '    <div class="editor-view-toggle" id="editorViewToggle" role="tablist" aria-label="编辑 / 预览切换">' +
    '      <button type="button" class="editor-view-btn active" data-view="edit" role="tab" aria-selected="true">\u270F\uFE0F \u7F16\u8F91</button>' +
    '      <button type="button" class="editor-view-btn" data-view="preview" role="tab" aria-selected="false">\u{1F441} \u9884\u89C8</button>' +
    '    </div>' +
    '    <div class="editor-split" id="editorSplit" data-view="edit">' +
    '      <div class="editor-pane editor-pane-edit">' +
    '        <div class="editor-pane-label">Markdown \u7F16\u8F91</div>' +
    '        <textarea id="editorContent" class="editor-textarea-content" placeholder="\u5728\u8FD9\u91CC\u8F93\u5165 Markdown \u5185\u5BB9...\n\n# \u6807\u9898\n\n\u6B63\u6587...\n\n```python\nprint(\"hello\")\n```" aria-label="Markdown \u6B63\u6587\u5185\u5BB9">' + escapeHtml(state.content || '') + '</textarea>' +
    '      </div>' +
    '      <div class="editor-pane editor-pane-preview">' +
    '        <div class="editor-pane-label">\u5B9E\u65F6\u9884\u89C8</div>' +
    '        <div id="editorPreview" class="editor-preview markdown-body"></div>' +
    '      </div>' +
    '    </div>' +
    editorImagePanelHtml() +
    editorStatsHtml() +
    '    <div class="editor-actions">' +
    '      <button class="editor-btn editor-btn-secondary" data-editor-action="save-draft">\u{1F4BE} \u4FDD\u5B58\u8349\u7A3F</button>' +
    '      <button class="editor-btn editor-btn-secondary" data-editor-action="save-history">\u{1F5C2}\uFE0F \u4FDD\u5B58\u5386\u53F2\u7248\u672C</button>' +
    '      <button class="editor-btn editor-btn-ghost" data-editor-action="toggle-history">\u{1F558} \u5386\u53F2\u7248\u672C ' +
    '<span id="editorHistoryCount" class="editor-history-count">0</span></button>' +
    '      <button class="editor-btn editor-btn-primary" data-editor-action="export">' +
    (isEdit ? '\u{1F4E4} \u5BFC\u51FA\u66F4\u65B0\u7A3F' : '\u{1F4E4} \u5BFC\u51FA\u6587\u7AE0') + '</button>' +
    '      <button class="editor-btn editor-btn-ghost" data-editor-action="toggle-settings">\u2699\uFE0F \u8BBE\u7F6E</button>' +
    '    </div>' +
    '    <div id="editorStatus" class="editor-status"></div>' +
    '    <div class="editor-history-panel" id="editorHistoryPanel" hidden>' +
    '      <div class="editor-history-head">' +
    '        <strong>\u{1F558} \u5386\u53F2\u7248\u672C</strong>' +
    '        <button type="button" class="editor-tool-btn" data-hist="close" title="\u5173\u95ED" aria-label="\u5173\u95ED">\u2716</button>' +
    '      </div>' +
    '      <div class="editor-history-actions">' +
    '        <button type="button" class="editor-btn editor-btn-secondary" data-hist="snapshot">\u{1F5C2}\uFE0F \u4FDD\u5B58\u5F53\u524D\u4E3A\u5386\u53F2\u7248\u672C</button>' +
    '        <button type="button" class="editor-btn editor-btn-ghost" data-hist="refresh">\u21BB \u5237\u65B0</button>' +
    '        <button type="button" class="editor-btn editor-btn-ghost" data-hist="clear">\u{1F9F9} \u6E05\u7406\u8BE5\u6587\u7AE0\u5386\u53F2</button>' +
    '      </div>' +
    '      <p class="editor-history-note">\u5386\u53F2\u53EA\u4FDD\u5B58\u5728\u672C\u673A\u6D4F\u89C8\u5668' +
    '\uFF08IndexedDB\uFF09\uFF0C<b>\u4E0D\u662F\u4E91\u7AEF\u5907\u4EFD</b>\uFF1A\u6E05\u9664\u7AD9\u70B9\u6570\u636E\u4F1A\u4E00\u5E76\u4E22\u5931\u3002' +
    '\u6062\u590D\u5386\u53F2\u7248\u672C\u4E0D\u7B49\u4E8E\u53D1\u5E03\uFF0C\u4E5F\u4E0D\u4F1A\u4FEE\u6539\u4ED3\u5E93\u3002</p>' +
    '      <p class="editor-history-notice" id="editorHistoryNotice" hidden></p>' +
    '      <ul class="editor-history-list" id="editorHistoryList"></ul>' +
    '      <div class="editor-history-preview" id="editorHistoryPreview" hidden>' +
    '        <div class="editor-history-preview-head">' +
    '          <span class="editor-history-preview-title" id="editorHistoryPreviewTitle"></span>' +
    '          <button type="button" class="editor-tool-btn" data-hist="close-preview" title="\u5173\u95ED\u9884\u89C8" aria-label="\u5173\u95ED\u9884\u89C8">\u2716</button>' +
    '        </div>' +
    '        <div class="editor-history-diff" id="editorHistoryDiff"></div>' +
    '        <div class="editor-history-body markdown-body" id="editorHistoryBody"></div>' +
    '        <button type="button" class="editor-btn editor-btn-primary" data-hist="restore">\u267B\uFE0F \u6062\u590D\u8BE5\u7248\u672C</button>' +
    '        <div class="editor-history-confirm" id="editorHistoryConfirm" hidden>' +
    '          <p>\u786E\u8BA4\u7528\u8BE5\u7248\u672C\u8986\u76D6\u5F53\u524D\u7F16\u8F91\u5185\u5BB9\uFF1F' +
    '\u6062\u590D\u524D\u4F1A\u5148\u7ED9\u5F53\u524D\u5185\u5BB9\u5B58\u4E00\u4EFD\u5B89\u5168\u5FEB\u7167\uFF1B\u5FEB\u7167\u5931\u8D25\u5219\u4E0D\u4F1A\u6062\u590D\u3002</p>' +
    '          <button type="button" class="editor-btn editor-btn-primary" data-hist="confirm-restore">\u786E\u8BA4\u6062\u590D</button>' +
    '          <button type="button" class="editor-btn editor-btn-ghost" data-hist="cancel-restore">\u53D6\u6D88</button>' +
    '        </div>' +
    '      </div>' +
    '    </div>' +
    '    <div id="editorSettings" class="editor-settings" hidden>' +
    '      <h3>\u65E7\u7248\u53D1\u5E03\u8BBE\u7F6E\uFF08\u5DF2\u505C\u7528\uFF09</h3>' +
    '      <div class="editor-settings-hint">' +
    '        <p>\u7F16\u8F91\u5668\u73B0\u5728\u53EA\u8D1F\u8D23\u300C\u5BFC\u51FA\u300D\uFF1A\u4E0D\u518D\u5411 GitHub \u63D0\u4EA4\uFF0C\u4E5F\u4E0D\u518D\u9700\u8981 GitHub Token\u3002</p>' +
    '        <p>\u65B0\u589E\uFF1A\u5BFC\u51FA JSON \u2192 <code>python scripts/import_post.py --file &lt;id&gt;.json --dry-run</code> \u2192 <code>--apply</code>\u3002</p>' +
    '        <p>\u66F4\u65B0\uFF1A\u5BFC\u51FA\u66F4\u65B0\u7A3F \u2192 <code>python scripts/import_post.py --file &lt;id&gt;.update.json --mode update --dry-run</code> \u2192 <code>--apply</code>\u3002</p>' +
    '        <p>\u82E5\u4F60\u4EE5\u524D\u5728\u672C\u673A\u4FDD\u5B58\u8FC7 GitHub Token\uFF0C\u53EF\u4EE5\u5728\u8FD9\u91CC\u4E00\u6B21\u6027\u6E05\u9664\uFF08\u4E0D\u4F1A\u518D\u88AB\u4EFB\u4F55\u4EE3\u7801\u4F7F\u7528\uFF09\u3002</p>' +
    '        <p id="legacyPublishState">' + legacyPublishStateText() + '</p>' +
    '      </div>' +
    '      <button class="editor-btn editor-btn-ghost" data-editor-action="clear-legacy">\u{1F9F9} \u6E05\u9664\u65E7\u7248 GitHub Token</button>' +
    '    </div>' +
    '  </div>' +
    '</div>';
}

// 加载/只读/不存在的兜底页：只提示，不碰任何草稿
function renderEditorBlocked(editId, prepared) {
  _editorMode = 'blocked';     // 没有可用表单：draftStorageKey() 返回 null，任何情况下都不写草稿
  _editCtx = null;
  var title, detail;
  if (prepared.kind === 'missing') {
    title = '\u6587\u7AE0\u4E0D\u5B58\u5728';
    detail = '\u4ED3\u5E93\u91CC\u6CA1\u6709 id \u4E3A <code>' + escapeHtml(editId) +
      '</code> \u7684\u6587\u7AE0\uFF08\u53EF\u80FD\u5DF2\u88AB\u91CD\u547D\u540D\u6216\u5220\u9664\uFF09\u3002';
  } else if (prepared.kind === 'legacy') {
    title = '\u8BE5\u6587\u7AE0\u4E3A\u53EA\u8BFB\u6765\u6E90';
    detail = '\u8FD9\u7BC7\u6587\u7AE0\u6765\u81EA\u517C\u5BB9\u671F\u7684 <code>js/user-posts.js</code>' +
      '\uFF08\u6B63\u6587\u5185\u8054\u5728 JSON \u6570\u7EC4\u91CC\uFF09\u3002\u5BFC\u5165\u5668\u4E0D\u4F1A\u5199\u8FD9\u4E2A\u6587\u4EF6\uFF0C' +
      '\u56E0\u6B64\u7F16\u8F91\u5668\u4E0D\u63D0\u4F9B\u5728\u7EBF\u7F16\u8F91\uFF0C\u4E5F\u4E0D\u4F1A\u8986\u76D6\u5B83\u3002' +
      '\u5982\u9700\u4FEE\u6539\uFF0C\u8BF7\u5148\u628A\u5B83\u8FC1\u79FB\u5230 <code>data/posts/' + escapeHtml(editId) + '.md</code>' +
      '\uFF08\u53C2\u89C1 BATCH8B1_REPORT.md\u300C\u5DF2\u77E5\u9650\u5236\u300D\uFF09\u3002';
  } else {
    title = '\u6B63\u6587\u52A0\u8F7D\u5931\u8D25';
    detail = '\u65E0\u6CD5\u8BFB\u53D6 <code>data/posts/' + escapeHtml(editId) + '.md</code>\uFF1A' +
      escapeHtml(prepared.message || '\u672A\u77E5\u9519\u8BEF') +
      '\u3002\u5F53\u524D\u8349\u7A3F\u88AB\u4FDD\u7559\uFF0C\u672A\u88AB\u6E05\u9664\u3002';
  }
  return '' +
    '<div class="editor-page">' +
    '  <h1 class="page-title">\u26A0\uFE0F ' + title + '</h1>' +
    '  <p class="page-desc">' + detail + '</p>' +
    '  <p>' +
    '    <a class="editor-btn editor-btn-ghost" href="#/editor">\u2190 \u56DE\u5230\u7F16\u8F91\u5668</a>' +
    (prepared.kind === 'missing' ? '' : ' <a class="editor-btn editor-btn-ghost" href="#/post/' + escapeHtml(editId) + '">\u67E5\u770B\u6587\u7AE0</a>') +
    '  </p>' +
    '</div>';
}

// 进入编辑模式前的准备：定位文章 + 取回正文，失败时**不动**任何草稿
async function prepareEditorEdit(id) {
  var post = getAllPostById(id);
  if (!post) return { ok: false, kind: 'missing' };
  if (isLegacyPost(post)) return { ok: false, kind: 'legacy' };
  if (_editCtx && _editCtx.id === id) return { ok: true, cached: true };

  var body;
  try {
    body = await loadPostBody(id);
  } catch (err) {
    return { ok: false, kind: 'load-failed', message: (err && err.message) || String(err) };
  }
  if (typeof body !== 'string') return { ok: false, kind: 'load-failed', message: 'body is not text' };

  _editCtx = {
    id: id,
    title: post.title || '',
    date: post.date || '',
    tags: (post.tags || []).slice(),
    excerpt: post.excerpt || '',
    content: body                       // 原文快照：导出更新稿时原样带上，供导入器做版本校验
  };
  return { ok: true };
}

window.openEditorPost = function (id) {
  if (!id) return;
  flushDraft(true);                       // 先把当前模式的草稿落盘，再切换（两个草稿互不覆盖）
  location.hash = '#/editor/' + encodeURIComponent(id);
};

window.exitEditorEdit = function () {
  flushDraft(true);
  location.hash = '#/editor';
};

// 供测试与调试使用：当前是哪个模式、编辑的是哪一篇
window.editorContext = function () {
  return { mode: _editorMode, id: _editCtx ? _editCtx.id : null };
};

// 供测试与调试使用：历史版本面板的当前状态（只读快照）
window.editorHistory = function () {
  return {
    scope: historyScope(),
    records: _historyUi.records.slice(),
    selected: _historyUi.selectedId,
    backend: DraftHistory.stats().backend
  };
};

// --- 文章 id 生成 ---
// 只用 ASCII 字符，保证与 scripts/split_posts.py 的 SAFE_ID（^[a-z0-9][a-z0-9-]*$）一致。
// 刻意做成**确定性**的（标题 → id，冲突时加 -2/-3）：
//   * 同一篇文章改完正文再导出，文件名与 id 不变，不会在 data/posts 里留下两份；
//   * 中文标题无法生成 slug 时退化成 post / post-2 / post-3…（导入器会原样当作文件名）。
function generatePostId(title) {
  var slug = String(title || '').toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 40);
  var base = slug.length > 3 ? slug : 'post';
  var taken = {};
  getAllPosts().forEach(function (p) { taken[p.id] = true; });
  var id = base;
  var n = 1;
  while (taken[id]) {
    n += 1;
    id = base + '-' + n;
  }
  return id;
}

// --- Draft management ---
// 编辑器随时可能被路由重绘销毁，所以草稿维护两份状态：
//   _draftState：最新内容的内存快照（DOM 已卸载时仍可落盘）
//   localStorage：真正持久化的草稿
var _draftTimer = null;
var _draftState = null;

function readEditorForm() {
  var t = document.getElementById('editorTitle');
  var g = document.getElementById('editorTags');
  var e = document.getElementById('editorExcerpt');
  var c = document.getElementById('editorContent');
  var d = document.getElementById('editorDate');     // 只有编辑模式才有日期输入
  if (!t || !g || !e || !c) return null;   // 编辑器已卸载，不能再读 DOM
  return { title: t.value, tags: g.value, excerpt: e.value, content: c.value,
           date: d ? d.value : '' };
}

function hasDraftContent(state) {
  if (!state) return false;
  return !!(state.title || state.tags || state.excerpt || state.content);
}

function readDraftJson(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}

// 新增模式草稿：沿用 8A 的 blog_draft（老草稿没有 mode 字段，视为新增模式）
function loadNewDraftState() {
  var d = readDraftJson('blog_draft');
  var usable = d && (!d.mode || d.mode === 'new') &&
    (d.title || d.tags || d.excerpt || d.content);
  _draftState = usable
    ? { title: d.title || '', tags: d.tags || '', excerpt: d.excerpt || '',
        content: d.content || '', date: '' }
    : null;
  return _draftState || { title: '', tags: '', excerpt: '', content: '', date: '' };
}

// 编辑模式草稿：每篇文章一个键，和新增模式完全分开（互不覆盖）
function loadEditDraftState(id) {
  var base = {
    title: (_editCtx && _editCtx.title) || '',
    date: (_editCtx && _editCtx.date) || '',
    tags: ((_editCtx && _editCtx.tags) || []).join(', '),
    excerpt: (_editCtx && _editCtx.excerpt) || '',
    content: (_editCtx && _editCtx.content) || ''
  };
  var d = readDraftJson(EDIT_DRAFT_PREFIX + id);
  var usable = d && d.id === id && d.mode === 'edit' &&
    (d.title || d.tags || d.excerpt || d.content || d.date);
  _draftState = usable
    ? {
        title: d.title == null ? base.title : d.title,
        date: d.date || base.date,
        tags: d.tags == null ? base.tags : d.tags,
        excerpt: d.excerpt == null ? base.excerpt : d.excerpt,
        content: d.content == null ? base.content : d.content
      }
    : base;
  return _draftState;
}

function draftStorageKey() {
  if (_editorMode === 'edit' && _editCtx) return EDIT_DRAFT_PREFIX + _editCtx.id;
  if (_editorMode === 'new') return 'blog_draft';
  return null;              // blocked：没有表单，不写任何草稿键
}

function writeDraft(state, silent) {
  if (!hasDraftContent(state) && _editorMode !== 'edit') return false;
  if (!state) return false;
  var key = draftStorageKey();
  if (!key) return false;
  var payload = {
    mode: _editorMode,
    id: (_editorMode === 'edit' && _editCtx) ? _editCtx.id : '',
    title: state.title || '',
    date: state.date || '',
    tags: state.tags || '',
    excerpt: state.excerpt || '',
    content: state.content || '',
    savedAt: new Date().toISOString()
  };
  try {
    localStorage.setItem(key, JSON.stringify(payload));
  } catch (err) {
    return false;
  }
  _draftState = payload;
  setDraftStat('saved');          // 状态栏只承诺"本地草稿已保存"，不代表已导出/已发布
  if (!silent) showEditorStatus('\u{1F4BE} \u8349\u7A3F\u5DF2\u4FDD\u5B58', 'success');

  // 历史快照：复用同一个保存触发点，内部做「内容去重 + 5 分钟节流」；
  // 任何失败都只影响历史，绝不影响刚写好的草稿（Promise 全部 resolve）。
  try {
    DraftHistory.maybeAuto(payload).then(function (r) {
      if (r && r.saved) updateHistoryBadge(r.count);
    });
  } catch (e) { /* 历史模块异常必须静默吞掉 */ }
  return true;
}

// 立即落盘：DOM 在就抓 DOM，已卸载则回退到内存快照
function flushDraft(silent) {
  if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = null; }
  var state = readEditorForm() || _draftState;
  if (!state) return false;
  return writeDraft(state, silent);
}

// 输入时调用：先更新内存快照，再重置防抖定时器
function scheduleDraftSave() {
  var state = readEditorForm();
  if (state) _draftState = state;
  if (_draftTimer) clearTimeout(_draftTimer);
  _draftTimer = setTimeout(function() {
    _draftTimer = null;
    // 定时器触发时编辑器可能已被销毁：优先内存快照，绝不读已卸载的 DOM
    var snap = readEditorForm() || _draftState;
    if (snap) writeDraft(snap, true);
  }, 2000);
}

window.saveDraft = function() {
  if (!flushDraft(false)) showEditorStatus('\u26A0\uFE0F \u6CA1\u6709\u53EF\u4FDD\u5B58\u7684\u5185\u5BB9', 'error');
};

function showEditorStatus(msg, type) {
  var el = document.getElementById('editorStatus');
  if (el) {
    el.className = 'editor-status editor-status-' + type;
    el.innerHTML = msg;
  }
}

window.toggleEditorSettings = function() {
  var el = document.getElementById('editorSettings');
  if (el) el.hidden = !el.hidden;
};

// --- 旧版 GitHub 发布数据清理（Batch 8A 迁移能力）---
// 8A 之前编辑器会把 GitHub PAT 写进 sessionStorage/localStorage，并记住 owner/repo。
// 现在整条链路已下线：代码不再读取这些键（只允许清除），旧用户仍可一键删干净。
var LEGACY_PUBLISH_KEYS = ['gh_token', 'gh_owner', 'gh_repo'];

function readStorage(store, key) {
  try { return store.getItem(key); } catch (e) { return null; }
}

function hasLegacyPublishData() {
  return LEGACY_PUBLISH_KEYS.some(function (key) {
    return readStorage(sessionStorage, key) !== null || readStorage(localStorage, key) !== null;
  });
}

function legacyPublishStateText() {
  if (!hasLegacyPublishData()) return '本机没有发现旧版发布数据。';
  var hasToken = readStorage(sessionStorage, 'gh_token') !== null ||
    readStorage(localStorage, 'gh_token') !== null;
  return hasToken
    ? '本机仍残留旧版 GitHub Token（本次不会被读取），建议立即清除。'
    : '本机仍残留旧版仓库设置（owner/repo），可以清除。';
}

function updateLegacyPublishState() {
  var el = document.getElementById('legacyPublishState');
  if (el) el.textContent = legacyPublishStateText();
}

// 只删键、不回显：任何情况下都不把 Token 写进 DOM
window.clearLegacyPublishData = function() {
  LEGACY_PUBLISH_KEYS.forEach(function (key) {
    try { sessionStorage.removeItem(key); } catch (e) {}
    try { localStorage.removeItem(key); } catch (e) {}
  });
  updateLegacyPublishState();
  showEditorStatus('🔒 已清除本机保存的旧版 GitHub 发布数据（含 Token）', 'success');
};

// 兼容旧页面/旧测试里的入口名，行为完全一致（仅清理，不再保存）
window.clearEditorToken = window.clearLegacyPublishData;

function updateEditorPreview() {
  var content = document.getElementById('editorContent');
  var preview = document.getElementById('editorPreview');
  if (!content || !preview) return;
  var text = content.value || '';
  if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined' || typeof MathMarkdown === 'undefined') {
    loadMarkdownLibs().then(function (ok) {
      if (ok && preview.isConnected) updateEditorPreview();
    });
  }
  // Batch 9B-2：预览与正式文章共用同一 marked WikiLink 扩展（同一语法契约）。
  // 契约脚本未就绪时先按原文渲染，就绪后补一次重绘；预览绝不写入正式索引。
  if (!_contentLinksRegistered && !_clPreviewPending) {
    _clPreviewPending = true;
    ensureContentLinks().then(function (ok) {
      _clPreviewPending = false;
      if (ok && preview.isConnected) updateEditorPreview();
    });
  }
  try {
    preview.innerHTML = renderMarkdown(text);
    enhanceCodeBlocks(preview);
    enhanceTables(preview);
    highlightIn(preview);
    if (typeof renderMathIn === 'function') renderMathIn(preview);
  } catch (e) {
    preview.innerHTML = '<p class="editor-preview-error">\u9884\u89C8\u9519\u8BEF</p>';
  }
}
let _clPreviewPending = false;

// --- 状态栏（Batch 8B-2）---
// 统计随输入同步更新：这里只做一次字符串扫描，比同一事件里已有的 marked 渲染便宜得多，
// 因此**不新增定时器**（现有草稿防抖定时器是唯一的计时器，测试也依赖这个契约）。
function updateEditorStats() {
  var box = document.getElementById('editorStats');
  var ta = document.getElementById('editorContent');
  if (!box || !ta) return;
  var s = MDEditor.stats(ta.value);
  var get = function (key) { return box.querySelector('[data-stat="' + key + '"]'); };
  if (get('chars')) get('chars').textContent = s.chars + ' \u5B57';
  if (get('words')) get('words').textContent = s.words + ' \u4E2A\u82F1\u6587\u8BCD';
  if (get('minutes')) get('minutes').textContent = '\u2248 ' + s.minutes + ' \u5206\u949F';
  if (get('mode')) get('mode').textContent = (_editorMode === 'edit') ? '\u7F16\u8F91\u6A21\u5F0F' : '\u65B0\u589E\u6A21\u5F0F';
  var idEl = get('id');
  if (idEl) {
    if (_editorMode === 'edit' && _editCtx) {
      idEl.textContent = 'id: ' + _editCtx.id;
      idEl.removeAttribute('hidden');
    } else {
      idEl.textContent = '';
      idEl.setAttribute('hidden', '');
    }
  }
  box.setAttribute('data-stat-mode', _editorMode === 'edit' ? 'edit' : 'new');
}

// 草稿状态：只反映**本地草稿**（沿用 8A/8B1 的同一套保存流程，不引入第二套状态机）
function setDraftStat(state) {
  var el = document.querySelector('#editorStats [data-stat="draft"]');
  if (!el) return;
  el.setAttribute('data-state', state);
  if (state === 'dirty') {
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u5F85\u4FDD\u5B58\u2026';
  } else if (state === 'saved') {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u5DF2\u4FDD\u5B58 ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '\uFF08\u4EC5\u672C\u5730\uFF09';
  } else if (state === 'restored') {
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u5DF2\u6062\u590D\uFF08\u5C1A\u672A\u5BFC\u51FA\uFF09';
  } else {
    el.textContent = '\u672C\u5730\u8349\u7A3F\uFF1A\u672A\u4FDD\u5B58';
  }
}

// --- 工具栏 ---
function setupEditorToolbar() {
  var bar = document.getElementById('editorToolbar');
  var ta = document.getElementById('editorContent');
  if (!bar || !ta || bar.dataset.bound === '1') return;
  bar.dataset.bound = '1';

  // 按下就阻止默认行为：按钮不抢焦点，textarea 的选区与光标保持不变
  bar.addEventListener('mousedown', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-md]') : null;
    if (btn) e.preventDefault();
  });
  bar.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-md]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-md');
    if (action === 'image') { toggleEditorImagePanel(true); return; }
    runMarkdownAction(action, ta);
  });
}

// --- 快捷键 ---
// 只绑在正文 textarea 上：标题/标签/摘要等其它输入框完全不受影响。
function handleEditorKeydown(e) {
  // 中文输入法组合期间一律不处理（否则会打断候选词上屏）
  if (e.isComposing || e.keyCode === 229) return;

  var ta = e.currentTarget || document.getElementById('editorContent');
  var mod = e.ctrlKey || e.metaKey;

  if (mod && !e.altKey) {
    var k = String(e.key || '').toLowerCase();
    if (k === 'b') { e.preventDefault(); runMarkdownAction('bold', ta); return; }
    if (k === 'i') { e.preventDefault(); runMarkdownAction('italic', ta); return; }
    if (k === 'k') { e.preventDefault(); runMarkdownAction('link', ta); return; }
    // Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z、Ctrl+Y：明确放行，交给浏览器原生 Undo/Redo。
    // 自研历史栈会和输入法、拖拽、拼写检查抢状态，这里坚持不接管。
    if (k === 'z' || k === 'y') return;
  }

  if (e.key === 'Tab' && !mod && !e.altKey) {
    e.preventDefault();
    runMarkdownAction(e.shiftKey ? 'outdent' : 'indent', ta);
  }
}

function setupEditorShortcuts() {
  var ta = document.getElementById('editorContent');
  if (!ta || ta.dataset.keysBound === '1') return;
  ta.dataset.keysBound = '1';
  ta.addEventListener('keydown', handleEditorKeydown);
}

// --- 编辑 / 预览视图切换（仅移动端可见）---
// 只切 data-view 属性，DOM 完全不动 → 切换后内容与选区都还在
function setupEditorViewToggle() {
  var box = document.getElementById('editorViewToggle');
  var split = document.getElementById('editorSplit');
  if (!box || !split || box.dataset.bound === '1') return;
  box.dataset.bound = '1';
  box.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-view]') : null;
    if (!btn) return;
    var view = btn.getAttribute('data-view');
    split.setAttribute('data-view', view);
    Array.prototype.forEach.call(box.querySelectorAll('[data-view]'), function (b) {
      var on = (b === btn);
      if (on) b.classList.add('active'); else b.classList.remove('active');
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (view === 'preview') updateEditorPreview();
  });
}

// --- 图片面板 ---
var _imagePanel = { objectUrl: null, path: null };

function showImageError(msg) {
  var el = document.getElementById('editorImageError');
  if (!el) return;
  el.textContent = msg || '';
  if (msg) el.setAttribute('data-error', '1'); else el.removeAttribute('data-error');
}

function switchImageTab(name) {
  var panel = document.getElementById('editorImagePanel');
  if (!panel) return;
  Array.prototype.forEach.call(panel.querySelectorAll('[data-img-tab]'), function (b) {
    var on = (b.getAttribute('data-img-tab') === name);
    if (on) b.classList.add('active'); else b.classList.remove('active');
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  Array.prototype.forEach.call(panel.querySelectorAll('[data-img-pane]'), function (p) {
    if (p.getAttribute('data-img-pane') === name) p.removeAttribute('hidden');
    else p.setAttribute('hidden', '');
  });
}

function resetEditorImagePanel() {
  if (_imagePanel.objectUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    try { URL.revokeObjectURL(_imagePanel.objectUrl); } catch (e) {}
  }
  _imagePanel.objectUrl = null;
  _imagePanel.path = null;
  var urlEl = document.getElementById('editorImageUrl');
  if (urlEl) urlEl.value = '';
  var img = document.getElementById('editorImagePreview');
  if (img) { img.removeAttribute('src'); img.setAttribute('hidden', ''); }
  var pathEl = document.getElementById('editorImagePath');
  if (pathEl) { pathEl.textContent = ''; pathEl.setAttribute('hidden', ''); }
  var warnEl = document.getElementById('editorImageWarn');
  if (warnEl) warnEl.setAttribute('hidden', '');
  var btn = document.querySelector('[data-img="insert-file"]');
  if (btn) btn.disabled = true;
  showImageError('');
}

function toggleEditorImagePanel(show) {
  var panel = document.getElementById('editorImagePanel');
  if (!panel) return;
  var next = (show == null) ? panel.hasAttribute('hidden') : !!show;
  if (next) {
    panel.removeAttribute('hidden');
    switchImageTab('url');
    var urlEl = document.getElementById('editorImageUrl');
    if (urlEl) urlEl.focus();
  } else {
    panel.setAttribute('hidden', '');
    resetEditorImagePanel();
    var ta = document.getElementById('editorContent');
    if (ta) ta.focus();
  }
}
window.toggleEditorImagePanel = toggleEditorImagePanel;

// 插入图片引用：只写 Markdown 文本，绝不写 base64、绝不发请求
function insertImageReference(url, alt) {
  var ta = document.getElementById('editorContent');
  if (!ta) return false;
  var snippet = MDEditor.image(alt, url).snippet;
  var at = ta.selectionStart;
  applyMarkdownEdit(ta, {
    start: at, end: ta.selectionEnd, replacement: snippet,
    selStart: at + snippet.length, selEnd: at + snippet.length
  });
  return true;
}

function insertImageFromUrl() {
  var urlEl = document.getElementById('editorImageUrl');
  var altEl = document.getElementById('editorImageAlt');
  var check = MDEditor.validateImageUrl(urlEl ? urlEl.value : '');
  if (!check.ok) { showImageError(check.error); return false; }
  showImageError('');
  insertImageReference(check.url, altEl ? altEl.value : '');
  showEditorStatus('\u{1F5BC} \u5DF2\u63D2\u5165\u56FE\u7247\u5F15\u7528\uFF08' +
    (check.kind === 'remote' ? '\u5916\u90E8\u94FE\u63A5' : '\u7AD9\u5185\u76F8\u5BF9\u8DEF\u5F84') + '\uFF09', 'success');
  toggleEditorImagePanel(false);
  return true;
}

function insertImageFromFile() {
  var path = _imagePanel.path;
  if (!path) { showImageError('\u8BF7\u5148\u9009\u62E9\u4E00\u5F20\u672C\u5730\u56FE\u7247'); return false; }
  var altEl = document.getElementById('editorImageAlt');
  insertImageReference(path, altEl ? altEl.value : '');
  // 如实告知：这张图还没进仓库
  showEditorStatus('\u{1F5BC} \u5DF2\u63D2\u5165 <code>' + escapeHtml(path) + '</code>' +
    '\uFF08<b>\u4EC5\u672C\u5730\u9884\u89C8\uFF0C\u56FE\u7247\u5C1A\u672A\u52A0\u5165\u4ED3\u5E93</b>\uFF09' +
    '\u3002\u8BF7\u628A\u539F\u56FE\u653E\u5230 <code>' + escapeHtml(path) +
    '</code> \u5E76\u4E0E\u6587\u7AE0\u4E00\u8D77\u63D0\u4EA4\u3002', 'loading');
  toggleEditorImagePanel(false);
  return true;
}

function onImageFileChosen(e) {
  var file = e.target.files && e.target.files[0];
  var img = document.getElementById('editorImagePreview');
  var pathEl = document.getElementById('editorImagePath');
  var warnEl = document.getElementById('editorImageWarn');
  var btn = document.querySelector('[data-img="insert-file"]');

  if (_imagePanel.objectUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    try { URL.revokeObjectURL(_imagePanel.objectUrl); } catch (err) {}
  }
  _imagePanel.objectUrl = null;
  _imagePanel.path = null;
  if (img) { img.removeAttribute('src'); img.setAttribute('hidden', ''); }
  if (pathEl) { pathEl.textContent = ''; pathEl.setAttribute('hidden', ''); }
  if (warnEl) warnEl.setAttribute('hidden', '');
  if (btn) btn.disabled = true;

  if (!file) return;
  var check = MDEditor.checkImageFile(file);
  if (!check.ok) { showImageError(check.error); return; }
  var sug = MDEditor.suggestImagePath(file);
  if (!sug.ok) { showImageError(sug.error); return; }

  showImageError('');
  _imagePanel.path = sug.path;
  if (img && typeof URL !== 'undefined' && URL.createObjectURL) {
    try {
      _imagePanel.objectUrl = URL.createObjectURL(file);
      img.src = _imagePanel.objectUrl;
      img.removeAttribute('hidden');
    } catch (err) { /* 预览失败不影响插入引用 */ }
  }
  if (pathEl) {
    pathEl.textContent = '\u5EFA\u8BAE\u8DEF\u5F84\uFF1A' + sug.path +
      '\uFF08\u4ED3\u5E93\u6839\u76EE\u5F55\uFF1B\u4E0D\u5B58\u5728\u65F6\u9700\u8981\u65B0\u5EFA images/ \u76EE\u5F55\uFF09';
    pathEl.removeAttribute('hidden');
  }
  if (warnEl) warnEl.removeAttribute('hidden');
  if (btn) btn.disabled = false;
}

function setupEditorImagePanel() {
  var panel = document.getElementById('editorImagePanel');
  if (!panel || panel.dataset.bound === '1') return;
  panel.dataset.bound = '1';
  panel.addEventListener('click', function (e) {
    var tab = e.target && e.target.closest ? e.target.closest('[data-img-tab]') : null;
    if (tab) { switchImageTab(tab.getAttribute('data-img-tab')); return; }
    var act = e.target && e.target.closest ? e.target.closest('[data-img]') : null;
    if (!act) return;
    var a = act.getAttribute('data-img');
    if (a === 'close') toggleEditorImagePanel(false);
    else if (a === 'insert-url') insertImageFromUrl();
    else if (a === 'insert-file') insertImageFromFile();
  });
  var fileEl = document.getElementById('editorImageFile');
  if (fileEl) fileEl.addEventListener('change', onImageFileChosen);
}

// --- 历史版本面板（Batch 8B-3）---
// 只是草稿的本地快照：恢复 ≠ 发布，也不会碰仓库里的任何文件。
var _historyUi = { records: [], selectedId: '', pendingRestore: null, loaded: false };

function historyScope() {
  return {
    scope: _editorMode === 'edit' ? 'edit' : 'new',
    postId: (_editorMode === 'edit' && _editCtx) ? _editCtx.id : ''
  };
}

function historyKindLabel(kind) {
  if (kind === DraftHistory.KINDS.MANUAL) return '手动';
  if (kind === DraftHistory.KINDS.AUTO) return '自动';
  if (kind === DraftHistory.KINDS.BACKUP) return '恢复前备份';
  return '历史';
}

function formatHistoryTime(ms) {
  var d = new Date(ms);
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function updateHistoryBadge(n) {
  var el = document.getElementById('editorHistoryCount');
  if (el) el.textContent = String(n == null ? 0 : n);
}

function setHistoryNotice(msg) {
  var el = document.getElementById('editorHistoryNotice');
  if (!el) return;
  if (msg) { el.textContent = msg; el.removeAttribute('hidden'); }
  else { el.textContent = ''; el.setAttribute('hidden', ''); }
}

function historyPreviewText(rec) {
  var t = String(rec.content || '').replace(/[#*`>\-\[\]()!]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > DraftHistory.PREVIEW_CHARS) t = t.slice(0, DraftHistory.PREVIEW_CHARS) + '…';
  return t || '（正文为空）';
}

// 历史模块初始化：失败只提示，不影响草稿
function setupDraftHistory() {
  var sc = historyScope();
  DraftHistory.configure(sc);
  DraftHistory.init().then(function (info) {
    _historyUi.loaded = true;
    updateHistoryBadge(info.count || 0);
    if (info.degraded) {
      setHistoryNotice('\u26A0\uFE0F 历史版本已降级：' + (info.reason || 'IndexedDB 不可用') +
        '\u3002草稿仍会正常保存，但历史只存在于当前标签页。');
    }
  });
}

function renderHistoryList() {
  var listEl = document.getElementById('editorHistoryList');
  if (!listEl) return;
  var rows = _historyUi.records;
  updateHistoryBadge(rows.length);
  if (!rows.length) {
    listEl.innerHTML = '<li class="editor-history-empty">\u8FD8\u6CA1\u6709\u5386\u53F2\u7248\u672C\u3002' +
      '\u70B9\u300C\u4FDD\u5B58\u5386\u53F2\u7248\u672C\u300D\u624B\u52A8\u5B58\u4E00\u4EFD\uFF0C' +
      '\u7F16\u8F91\u65F6\u4E5F\u4F1A\u6BCF 5 \u5206\u949F\u81EA\u52A8\u4FDD\u5B58\u4E00\u4EFD\u3002</li>';
    return;
  }
  listEl.innerHTML = rows.map(function (r) {
    return '<li class="editor-history-item' + (r.id === _historyUi.selectedId ? ' active' : '') +
      '" data-hist-id="' + escapeHtml(r.id) + '">' +
      '<div class="editor-history-row">' +
      '  <span class="editor-history-time">' + escapeHtml(formatHistoryTime(r.savedAt)) + '</span>' +
      '  <span class="editor-history-kind kind-' + escapeHtml(r.kind) + '">' + historyKindLabel(r.kind) + '</span>' +
      '  <span class="editor-history-chars">' + (r.chars || 0) + ' \u5B57</span>' +
      '</div>' +
      '<div class="editor-history-title">' + escapeHtml(r.title || '\uFF08\u65E0\u6807\u9898\uFF09') + '</div>' +
      '<div class="editor-history-snippet">' + escapeHtml(historyPreviewText(r)) + '</div>' +
      '<div class="editor-history-btns">' +
      '  <button type="button" class="editor-btn editor-btn-ghost" data-hist="preview" data-id="' + escapeHtml(r.id) + '">\u9884\u89C8</button>' +
      '  <button type="button" class="editor-btn editor-btn-ghost" data-hist="delete" data-id="' + escapeHtml(r.id) + '">\u5220\u9664</button>' +
      '</div>' +
      '</li>';
  }).join('');
}

function refreshHistoryList(selectId) {
  return DraftHistory.list().then(function (rows) {
    _historyUi.records = rows || [];
    if (selectId) _historyUi.selectedId = selectId;
    renderHistoryList();
    return _historyUi.records;
  });
}

window.toggleHistoryPanel = function (show) {
  var panel = document.getElementById('editorHistoryPanel');
  if (!panel) return;
  var next = (show == null) ? panel.hasAttribute('hidden') : !!show;
  if (!next) {
    panel.setAttribute('hidden', '');
    closeHistoryPreview();
    return;
  }
  panel.removeAttribute('hidden');
  refreshHistoryList();
};

function closeHistoryPreview() {
  var box = document.getElementById('editorHistoryPreview');
  if (box) box.setAttribute('hidden', '');
  _historyUi.pendingRestore = null;
  var confirmBox = document.getElementById('editorHistoryConfirm');
  if (confirmBox) confirmBox.setAttribute('hidden', '');
}

window.saveHistoryVersion = function () {
  var state = readEditorForm() || _draftState;
  if (!state) {
    showEditorStatus('\u26A0\uFE0F 没有可保存的内容', 'error');
    return false;
  }
  DraftHistory.snapshot(DraftHistory.KINDS.MANUAL, state).then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u26A0\uFE0F 历史版本保存失败：' + escapeHtml(r.error || '未知错误') +
        '\uFF08\u5F53\u524D\u8349\u7A3F\u672A\u53D7\u5F71\u54CD\uFF09', 'error');
      return;
    }
    if (r.saved) {
      showEditorStatus('\u{1F5C2}\uFE0F 已保存历史版本（' + historyKindLabel(DraftHistory.KINDS.MANUAL) +
        '\uFF0C\u5171 ' + r.count + ' \u4E2A\uFF09', 'success');
    } else {
      showEditorStatus('\u2139\uFE0F 内容与已有历史版本相同，未重复保存', 'loading');
    }
    refreshHistoryList();
  });
  return true;
};

function previewHistoryRecord(rec) {
  if (!rec) return;
  _historyUi.selectedId = rec.id;
  _historyUi.pendingRestore = rec;
  renderHistoryList();

  var box = document.getElementById('editorHistoryPreview');
  var titleEl = document.getElementById('editorHistoryPreviewTitle');
  var bodyEl = document.getElementById('editorHistoryBody');
  var diffEl = document.getElementById('editorHistoryDiff');
  if (!box || !bodyEl) return;

  var cur = readEditorForm() || _draftState || {};
  var d = DraftHistory.diff(rec, cur);

  if (titleEl) {
    titleEl.textContent = formatHistoryTime(rec.savedAt) + ' · ' + historyKindLabel(rec.kind) +
      (rec.title ? ' · ' + rec.title : '');
  }
  if (diffEl) diffEl.textContent = (typeof d.summary === 'string') ? d.summary : '';
  // 历史正文同样走 marked → DOMPurify，绝不相信存档里的任何 HTML
  bodyEl.innerHTML = renderMarkdown(rec.content || '');
  box.removeAttribute('hidden');

  var confirmBox = document.getElementById('editorHistoryConfirm');
  if (confirmBox) confirmBox.setAttribute('hidden', '');
}

function requestRestoreHistory() {
  if (!_historyUi.pendingRestore) return;
  var confirmBox = document.getElementById('editorHistoryConfirm');
  if (confirmBox) confirmBox.removeAttribute('hidden');
}

function applyHistoryRecord(rec) {
  var set = function (id, val) {
    var el = document.getElementById(id);
    if (el) el.value = val == null ? '' : val;
  };
  set('editorTitle', rec.title);
  set('editorTags', (rec.tags || []).join(', '));
  set('editorExcerpt', rec.excerpt);
  set('editorContent', rec.content);
  set('editorDate', rec.date);        // 新增模式没有日期输入框 → set 是空操作

  // 编辑模式下 _editCtx（原文章快照）保持不变：导出的更新稿仍基于仓库里的原版本
  updateEditorPreview();
  updateEditorStats();
  var saved = flushDraft(true);
  setDraftStat('saved');
  showEditorStatus('\u267B\uFE0F 已恢复历史版本（' + escapeHtml(formatHistoryTime(rec.savedAt)) +
    '\uFF09\u3002\u8FD9\u53EA\u662F\u7F16\u8F91\u5668\u5185\u5BB9\uFF0C' +
    (saved ? '\u5DF2\u5199\u5165\u672C\u5730\u8349\u7A3F\uFF1B' : '\u8349\u7A3F\u5199\u5165\u5931\u8D25\uFF1B') +
    '\u5C1A\u672A\u5BFC\u51FA\u3001\u5C1A\u672A\u53D1\u5E03\u3002', saved ? 'success' : 'error');
  return saved;
}

function confirmRestoreHistory() {
  var rec = _historyUi.pendingRestore;
  if (!rec) return Promise.resolve(false);
  var current = readEditorForm() || _draftState || {};

  // 关键：先给"当前内容"存一份安全快照；存不下来就绝不覆盖
  return DraftHistory.snapshot(DraftHistory.KINDS.BACKUP, current).then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u274C \u65E0\u6CD5\u4E3A\u5F53\u524D\u5185\u5BB9\u4FDD\u5B58\u5B89\u5168\u5FEB\u7167\uFF08' +
        escapeHtml(r.error || '\u672A\u77E5\u539F\u56E0') + '\uFF09\uFF0C\u5DF2\u53D6\u6D88\u6062\u590D\u3002' +
        '\u5F53\u524D\u8349\u7A3F\u672A\u88AB\u6539\u52A8\u3002', 'error');
      return false;
    }
    var ok = applyHistoryRecord(rec);
    closeHistoryPreview();
    refreshHistoryList();
    return ok;
  });
}

function deleteHistoryRecord(id) {
  return DraftHistory.remove(id).then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u26A0\uFE0F ' + escapeHtml(r.error || '删除失败'), 'error');
      return false;
    }
    if (_historyUi.selectedId === id) closeHistoryPreview();
    return refreshHistoryList().then(function () { return true; });
  });
}

function clearHistoryRecords() {
  return DraftHistory.clear().then(function (r) {
    if (!r.ok) {
      showEditorStatus('\u26A0\uFE0F ' + escapeHtml(r.error || '清理失败'), 'error');
      return false;
    }
    closeHistoryPreview();
    return refreshHistoryList().then(function () {
      showEditorStatus('\u{1F9F9} 已清理该文章的历史版本', 'success');
      return true;
    });
  });
}

function setupHistoryPanelHandlers() {
  var panel = document.getElementById('editorHistoryPanel');
  if (!panel || panel.dataset.bound === '1') return;
  panel.dataset.bound = '1';
  panel.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-hist]') : null;
    if (!el) return;
    var action = el.getAttribute('data-hist');
    var id = el.getAttribute('data-id');
    if (action === 'close') { toggleHistoryPanel(false); return; }
    if (action === 'close-preview') { closeHistoryPreview(); return; }
    if (action === 'snapshot') { window.saveHistoryVersion(); return; }
    if (action === 'clear') { clearHistoryRecords(); return; }
    if (action === 'refresh') { refreshHistoryList(); return; }
    if (action === 'preview' && id) {
      var rec = _historyUi.records.filter(function (r) { return r.id === id; })[0];
      if (rec) previewHistoryRecord(rec);
      return;
    }
    if (action === 'delete' && id) { deleteHistoryRecord(id); return; }
    if (action === 'restore') { requestRestoreHistory(); return; }
    if (action === 'confirm-restore') { confirmRestoreHistory(); return; }
    if (action === 'cancel-restore') {
      var box = document.getElementById('editorHistoryConfirm');
      if (box) box.setAttribute('hidden', '');
    }
  });
}

// 多标签页：别的标签页写了同一份草稿时只做提示，绝不自动覆盖当前编辑
function setupCrossTabDraftWatch() {
  if (window.__draftCrossTabBound) return;
  window.__draftCrossTabBound = true;
  window.addEventListener('storage', function (e) {
    if (!e || !e.key) return;
    if (e.key !== 'blog_draft' && e.key.indexOf(EDIT_DRAFT_PREFIX) !== 0) return;
    var cur = draftStorageKey();
    if (cur && e.key !== cur) return;
    if (!e.newValue || e.newValue === e.oldValue) return;
    setHistoryNotice('\u26A0\uFE0F 另一个标签页刚保存了同一份草稿；本页内容没有被自动覆盖。' +
      '\u5982\u9700\u540C\u6B65\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5F53\u524D\u5185\u5BB9\u3002');
  });
}

function setupEditorActions() {
  if (window.__editorActionsBound) return;
  window.__editorActionsBound = true;
  document.addEventListener('change', function(e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-editor-post-picker') === '1') {
      if (typeof openEditorPost === 'function') openEditorPost(t.value);
    }
  });
  document.addEventListener('click', function(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-editor-action]') : null;
    if (!t) return;
    var action = t.getAttribute('data-editor-action');
    if (action === 'exit-edit' && typeof exitEditorEdit === 'function') exitEditorEdit();
    else if (action === 'save-draft' && typeof saveDraft === 'function') saveDraft();
    else if (action === 'save-history' && typeof saveHistoryVersion === 'function') saveHistoryVersion();
    else if (action === 'toggle-history' && typeof toggleHistoryPanel === 'function') toggleHistoryPanel();
    else if (action === 'export' && typeof exportPost === 'function') exportPost();
    else if (action === 'toggle-settings' && typeof toggleEditorSettings === 'function') toggleEditorSettings();
    else if (action === 'clear-legacy' && typeof clearLegacyPublishData === 'function') clearLegacyPublishData();
  });
}

// --- Auto-save draft on input ---
// 标题/标签/摘要/正文共用同一套防抖保存策略，避免只改标题时草稿不更新
function setupEditorListeners() {
  setupEditorActions();
  ['editorTitle', 'editorTags', 'editorExcerpt', 'editorContent'].forEach(function(id) {
    var el = document.getElementById(id);
    if (!el || el.dataset.draftBound === '1') return;
    el.dataset.draftBound = '1';
    el.addEventListener('input', function() {
      if (id === 'editorContent') {
        updateEditorPreview();
        updateEditorStats();
      }
      setDraftStat('dirty');
      scheduleDraftSave();
    });
  });

  setupEditorToolbar();
  setupEditorShortcuts();
  setupEditorViewToggle();
  setupEditorImagePanel();
  setupHistoryPanelHandlers();     // Batch 8B-3：历史版本面板（恢复/删除/清理）
  setupDraftHistory();             // 初始化 IndexedDB（失败只降级，不影响草稿）
  setupCrossTabDraftWatch();

  // Initial preview + stats（草稿状态按磁盘上的实际情况显示，不新增状态）
  updateEditorPreview();
  updateEditorStats();
  var hasDraft = false;
  try { hasDraft = !!localStorage.getItem(draftStorageKey()); } catch (e) {}
  setDraftStat(hasDraft ? 'restored' : 'empty');
}

// --- 导出文章（Batch 8A）---
// 编辑器是**纯本地**的：不读 Token、不调用 GitHub API、不写任何分支。
// 导出物是一份 UTF-8 JSON，交给 scripts/import_post.py 在本地校验并落盘，
// 之后由人手动提交、手动开 PR（见 BATCH8A_REPORT.md「手动 PR 操作说明」）。
// 目的：彻底消灭“网页一键直写仓库”这条会把历史文章一起覆盖的高风险路径。
function todayLocalISO() {
  var d = new Date();
  var mm = d.getMonth() + 1;
  var dd = d.getDate();
  return d.getFullYear() + '-' + (mm < 10 ? '0' + mm : mm) + '-' + (dd < 10 ? '0' + dd : dd);
}

function collectEditorInput() {
  var title = document.getElementById('editorTitle').value.trim();
  var tagsStr = document.getElementById('editorTags').value.trim();
  var excerpt = document.getElementById('editorExcerpt').value.trim();
  var content = document.getElementById('editorContent').value.trim();
  var tags = tagsStr.split(/[,，]/).map(function(t) { return t.trim(); }).filter(function(t) { return t; });
  var id = generatePostId(title);
  return {
    id: id,
    title: title,
    // 用本机时区的日期：toISOString() 是 UTC，东八区早上 8 点前会写成"昨天"
    date: todayLocalISO(),
    tags: tags.length ? tags : ['未分类'],
    excerpt: excerpt || content.replace(/[#*`>\-\[\]]/g, '').slice(0, 120) + '...',
    content: content
  };
}

// 导出前的本地校验：明显的数据错误不产出文件（真正的强校验在导入器里，不可绕过）
function validateNewPost(post) {
  if (!post.title) return '标题不能为空';
  if (!post.content) return '正文不能为空';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(post.id || '')) return '生成的 id 非法（只允许小写字母/数字/连字符）';
  if (post.id.length > 64) return '生成的 id 过长（最多 64 字符）';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(post.date || '')) return '日期格式非法';
  if (!Array.isArray(post.tags) || !post.tags.length) return '至少需要一个标签';
  var exists = getAllPosts().some(function(p) { return p.id === post.id; });
  if (exists) return 'id 冲突：已存在同 id 的文章（' + post.id + '），请换一个标题';
  return '';
}

// 导出物：纯数据，不联网、不执行任何远端脚本
// 字段顺序固定为 id/title/date/tags/excerpt/content，与导入器的逐字段校验一一对应
function buildExportPayload() {
  var post = collectEditorInput();
  var problem = validateNewPost(post);
  if (problem) return { ok: false, error: problem };

  var payload = {
    id: post.id,
    title: post.title,
    date: post.date,
    tags: post.tags,
    excerpt: post.excerpt,
    content: post.content
  };
  return {
    ok: true,
    post: payload,
    filename: post.id + '.json',
    // 不写 BOM：BOM 会让部分工具（含 Python json）直接解析失败；UTF-8 本身就够表达中文
    text: JSON.stringify(payload, null, 2) + '\n'
  };
}
window.buildExportPayload = buildExportPayload;

// --- 编辑模式：更新稿（Batch 8B-1）---
// 更新稿 = 修改后的完整文章 + 原文快照（original）。快照用于让导入器确认
// "这份更新稿基于仓库里的哪一版"：Python 侧把快照与磁盘上的当前文章逐字段比对，
// 不一致就拒绝（不会把旧版本覆盖到别人的新修改上）。
// 规范化规则与 scripts/import_post.py 保持一致：只统一换行为 LF，**不**裁剪空白。
function normalizeBodyText(text) {
  return String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function readEditForm() {
  var title = document.getElementById('editorTitle').value.trim();
  var tagsStr = document.getElementById('editorTags').value.trim();
  var excerpt = document.getElementById('editorExcerpt').value.trim();
  var content = document.getElementById('editorContent').value.trim();
  var dateEl = document.getElementById('editorDate');
  var date = (dateEl && dateEl.value ? dateEl.value : '').trim();
  var tags = tagsStr.split(/[,，]/).map(function (t) { return t.trim(); })
    .filter(function (t) { return t; });
  return {
    id: (_editCtx && _editCtx.id) || '',
    title: title,
    date: date,
    tags: tags,
    excerpt: excerpt,
    content: content
  };
}

function isRealDate(str) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
  if (!m) return false;
  var d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}

function validateUpdatePost(cur) {
  if (_editorMode !== 'edit' || !_editCtx) return '当前不是编辑模式';
  if (!cur.title) return '标题不能为空';
  if (!cur.content) return '正文不能为空';
  if (!isRealDate(cur.date)) return '日期必须是合法的 YYYY-MM-DD';
  if (!cur.tags.length) return '至少需要一个标签';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(cur.id)) return 'id 非法（只允许小写字母/数字/连字符）';
  var exists = getAllPosts().some(function (p) { return p.id === cur.id; });
  if (!exists) return '找不到 id 为 ' + cur.id + ' 的文章（更新稿不允许当作新增）';
  return '';
}

function editHasChanges(cur) {
  if (!_editCtx) return false;
  var o = _editCtx;
  if (cur.title !== String(o.title || '').trim()) return true;
  if (cur.date !== String(o.date || '').trim()) return true;
  if (cur.excerpt !== String(o.excerpt || '').trim()) return true;
  if (cur.content !== normalizeBodyText(o.content).trim()) return true;
  return cur.tags.join('\u0000') !== (o.tags || []).join('\u0000');
}

// 字段顺序固定 → 同样的修改重复导出，得到的字节完全一致（可 diff、可复现）
function buildUpdatePayload() {
  if (_editorMode !== 'edit' || !_editCtx) return { ok: false, error: '当前不是编辑模式' };

  var cur = readEditForm();
  var problem = validateUpdatePost(cur);
  if (problem) return { ok: false, error: problem };
  if (!editHasChanges(cur)) {
    return { ok: false, unchanged: true, error: '内容没有变化（与线上版本一致），无需导出更新稿' };
  }

  var payload = {
    op: 'update',
    id: _editCtx.id,
    original: {
      title: _editCtx.title,
      date: _editCtx.date,
      tags: (_editCtx.tags || []).slice(),
      excerpt: _editCtx.excerpt || '',
      content: _editCtx.content
    },
    post: {
      id: _editCtx.id,
      title: cur.title,
      date: cur.date,
      tags: cur.tags,
      excerpt: cur.excerpt,
      content: cur.content
    }
  };
  return {
    ok: true,
    post: payload.post,
    payload: payload,
    filename: _editCtx.id + '.update.json',
    text: JSON.stringify(payload, null, 2) + '\n'
  };
}
window.buildUpdatePayload = buildUpdatePayload;

window.exportPost = function() {
  var mode = _editorMode;
  var payload = (mode === 'edit') ? buildUpdatePayload() : buildExportPayload();

  if (!payload.ok) {
    // 校验不通过：不产出文件，但草稿必须留下
    if (payload.unchanged) {
      showEditorStatus('\u26A0\uFE0F ' + escapeHtml(payload.error) + '\uFF08\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF09', 'loading');
    } else {
      showEditorStatus('\u274C \u65E0\u6CD5\u5BFC\u51FA\uFF1A' + escapeHtml(payload.error) + '\uFF08\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF09', 'error');
    }
    flushDraft(true);
    return false;
  }

  try {
    window.__downloadText(payload.text, payload.filename);
  } catch (err) {
    var failMsg = (err && err.message) || String(err);
    showEditorStatus('\u274C \u5BFC\u51FA\u5931\u8D25: ' + escapeHtml(failMsg)
      + '\uFF08\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF0C\u53EF\u91CD\u8BD5\uFF09', 'error');
    flushDraft(true);
    return false;
  }

  // 导出成功 ≠ 文章已上线：草稿继续保留，方便接着改、再导出
  flushDraft(true);
  if (mode === 'edit') {
    showEditorStatus('\u2705 \u5DF2\u5BFC\u51FA\u66F4\u65B0\u7A3F <b>' + escapeHtml(payload.filename)
      + '</b>\uFF08\u672C\u5730\u6587\u4EF6\uFF0C<b>\u7AD9\u70B9\u5C1A\u672A\u66F4\u65B0</b>\uFF09\u3002\u4E0B\u4E00\u6B65\uFF1A'
      + '<code>python scripts/import_post.py --file ' + escapeHtml(payload.filename) + ' --mode update --dry-run</code>'
      + '\u68C0\u67E5\uFF0C\u518D <code>--apply</code>\uFF0C\u6700\u540E\u624B\u52A8\u63D0\u4EA4 PR\u3002', 'success');
  } else {
    showEditorStatus('\u2705 \u5DF2\u5BFC\u51FA <b>' + escapeHtml(payload.filename)
      + '</b>\uFF08\u672C\u5730\u6587\u4EF6\uFF0C<b>\u5C1A\u672A\u4E0A\u7EBF</b>\uFF09\u3002\u4E0B\u4E00\u6B65\uFF1A\u5728\u4ED3\u5E93\u6839\u76EE\u5F55\u8FD0\u884C '
      + '<code>python scripts/import_post.py --file ' + escapeHtml(payload.filename) + ' --dry-run</code>'
      + '\u68C0\u67E5\uFF0C\u518D <code>--apply</code>\uFF0C\u6700\u540E\u624B\u52A8\u63D0\u4EA4 PR\u3002', 'success');
  }
  return true;
};

