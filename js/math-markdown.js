// Math-Q1：共享 Markdown 数学公式前置分词与还原模块（UMD，同时用于 SPA 与静态页构建）。
// 职责：
//   1. 在 marked.parse() 之前识别并保护 $...$、$$...$$、\(...\)、\[...\]，
//      跳过围栏代码块（``` / ~~~）、缩进代码块与行内代码（`...`），
//      避免 CommonMark 下划线斜体（<em>）、反斜杠转义（\\ / \, / \| / \{ / \}）、
//      GFM 表格分列（|）及 HTML 标签误解析破坏 LaTeX 源码。
//   2. 严格区分普通美元货币符号与数学公式（Pandoc / GitHub 边界契约）。
//   3. 还原阶段输出零内联 style 属性的语义容器（静态页构建期可同步嵌入安全 MathML，
//      SPA 输出可追溯源码占位），最终统一经过 DOMPurify 净化，不放宽 CSP 或信任边界。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MathMarkdown = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var KATEX_SAFE_OPTIONS = {
    throwOnError: false,
    strict: 'ignore',
    trust: false,
    maxSize: 500,
    maxExpand: 1000,
    macros: {}
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function findClosingDollar(str, start, isDouble, allowMultiline) {
    var i = start;
    while (i < str.length) {
      if (str[i] === '\\') {
        i += 2;
        continue;
      }
      if (str[i] === '\n') {
        if (!allowMultiline) return -1;
        // 块级公式绝不跨越空行（段落边界），避免未闭合 $$ 吞噬后文
        if (str[i + 1] === '\n') return -1;
      }
      if (str[i] === '$') {
        if (isDouble) {
          if (str[i + 1] === '$') return i;
        } else {
          if (str[i + 1] !== '$') return i;
          i += 2;
          continue;
        }
      }
      i++;
    }
    return -1;
  }

  function findClosingBackslashDelim(str, start, closeChar, allowMultiline) {
    var i = start;
    while (i < str.length - 1) {
      if (str[i] === '\\') {
        if (str[i + 1] === closeChar) return i;
        i += 2;
        continue;
      }
      if (str[i] === '\n') {
        if (!allowMultiline) return -1;
        if (str[i + 1] === '\n') return -1;
      }
      i++;
    }
    return -1;
  }

  // 行内 $...$ 边界契约：
  //   - 非空、单行；开 $ 后不紧跟空白，闭 $ 前不紧跟空白；
  //   - 不得跨越已掩码的代码片段占位符；
  //   - 闭 $ 后不紧跟数字（阻断 "$100 到 $200" 等货币对误匹配），同时兼容 "$1.10\,\text{kg}$" 等科学量；
  //   - 拒绝以数字+空白/标点+纯自然语言开头且无数学算符/命令的货币短语。
  function isValidInlineDollarInner(inner, charAfterClose) {
    if (!inner || !inner.length) return false;
    if (inner.indexOf('\uE002CODE') !== -1) return false;
    if (/^\s/.test(inner) || /\s$/.test(inner)) return false;
    if (/\n/.test(inner)) return false;
    if (charAfterClose && /[0-9]/.test(charAfterClose)) return false;
    if (/^\d[\d,.]*(?:[kKmMbB%万亿元美金]+)?[\s，,。；;：:]+[\u4e00-\u9fa5a-zA-Z]/.test(inner) &&
        !/[\\^_{}=<>±×÷∑∫+\-*/]/.test(inner)) {
      return false;
    }
    return true;
  }

  function makeTokenMarker(kind, idx) {
    // 使用私有区哨兵 + 纯字母数字载荷：不含任何 Markdown 特殊字符
    return '\uE000MATHQ1' + kind + idx + 'END\uE001';
  }

  // Math-Q1-R1：优先使用 Markdown 解析器（marked）的块级/行内 Token 语义定位真实代码区域。
  // 这样缩进代码块、围栏代码块、行内代码以及列表/引用块内嵌套代码块均遵循 CommonMark 规则，
  // 同时不会误伤列表/引用块内部合法的缩进公式（如列表项续行中的 $$...$$）。
  function resolveMarkedLexer(opts) {
    if (opts) {
      if (typeof opts.lexer === 'function') {
        return function (src) { return opts.lexer(src); };
      }
      if (opts.marked && typeof opts.marked.lexer === 'function') {
        return function (src) { return opts.marked.lexer(src); };
      }
    }
    if (typeof globalThis !== 'undefined' && globalThis.marked && typeof globalThis.marked.lexer === 'function') {
      return function (src) { return globalThis.marked.lexer(src); };
    }
    if (typeof require === 'function') {
      try {
        var markedMod = require('../vendor/marked.min.js');
        if (markedMod && typeof markedMod.lexer === 'function') {
          return function (src) { return markedMod.lexer(src); };
        }
        if (markedMod && markedMod.marked && typeof markedMod.marked.lexer === 'function') {
          return function (src) { return markedMod.marked.lexer(src); };
        }
      } catch (err) { /* 非 Node 环境或 marked 不可用时回退到本地扫描器 */ }
    }
    return null;
  }

  function sliceMarkedView(view, start, end) {
    return { text: view.text.slice(start, end), map: view.map.slice(start, end + 1) };
  }

  function stripBlockquoteMarkers(view) {
    var s = view.text;
    var map = view.map;
    var out = '';
    var outMap = [];
    var i = 0;
    while (i < s.length) {
      var lineEnd = s.indexOf('\n', i);
      if (lineEnd === -1) lineEnd = s.length;
      var line = s.slice(i, lineEnd);
      var m = /^ {0,3}> ?/.exec(line);
      var prefix = m ? m[0].length : 0;
      for (var k = prefix; k < line.length; k++) {
        out += s[i + k];
        outMap.push(map[i + k]);
      }
      if (lineEnd < s.length) {
        out += '\n';
        outMap.push(map[lineEnd]);
      }
      i = lineEnd + (lineEnd < s.length ? 1 : 0);
    }
    outMap.push(map[s.length]);
    return { text: out, map: outMap };
  }

  function stripListItemMarkers(view) {
    var s = view.text;
    var map = view.map;
    var out = '';
    var outMap = [];
    var i = 0;
    var first = true;
    var contentIndent = 0;
    while (i < s.length) {
      var lineEnd = s.indexOf('\n', i);
      if (lineEnd === -1) lineEnd = s.length;
      var line = s.slice(i, lineEnd);
      var prefixLen = 0;
      if (first) {
        first = false;
        var m = /^([ ]{0,3})([-+*]|\d{1,9}[.)])([ \t]*)/.exec(line);
        if (m) {
          var spaces = m[3].length;
          var after = spaces >= 1 && spaces <= 4 ? spaces : 1;
          prefixLen = m[1].length + m[2].length + after;
          contentIndent = prefixLen;
        }
      } else {
        var strip = 0;
        while (strip < contentIndent && strip < line.length && line.charAt(strip) === ' ') strip++;
        prefixLen = strip;
      }
      for (var k = prefixLen; k < line.length; k++) {
        out += s[i + k];
        outMap.push(map[i + k]);
      }
      if (lineEnd < s.length) {
        out += '\n';
        outMap.push(map[lineEnd]);
      }
      i = lineEnd + (lineEnd < s.length ? 1 : 0);
    }
    outMap.push(map[s.length]);
    return { text: out, map: outMap };
  }

  function recordMappedRange(view, start, len, ranges) {
    if (len <= 0) return;
    var absStart = view.map[start];
    var absLast = view.map[start + len - 1];
    if (typeof absStart === 'number' && typeof absLast === 'number') {
      ranges.push([absStart, absLast + 1]);
    }
  }

  function scanInlineCodeTokens(text, map, tokens, ranges, state) {
    var view = { text: text, map: map };
    var cursor = state.cursor || 0;
    for (var ti = 0; ti < (tokens || []).length; ti++) {
      var tok = tokens[ti];
      if (!tok || typeof tok !== 'object') continue;
      if (tok.type === 'codespan' && typeof tok.raw === 'string' && tok.raw) {
        var p = text.indexOf(tok.raw, cursor);
        if (p !== -1) {
          recordMappedRange(view, p, tok.raw.length, ranges);
          cursor = p + tok.raw.length;
        }
        continue;
      }
      if (Array.isArray(tok.tokens)) {
        var tokRaw = typeof tok.raw === 'string' ? tok.raw : '';
        var pStart = tokRaw ? text.indexOf(tokRaw, cursor) : -1;
        var childState = { cursor: pStart !== -1 ? pStart : cursor };
        scanInlineCodeTokens(text, map, tok.tokens, ranges, childState);
        cursor = pStart !== -1 ? Math.max(childState.cursor, pStart + tokRaw.length) : Math.max(cursor, childState.cursor);
        continue;
      }
      if (typeof tok.raw === 'string' && tok.raw) {
        var idx = text.indexOf(tok.raw, cursor);
        if (idx !== -1) cursor = idx + tok.raw.length;
      }
    }
    state.cursor = cursor;
  }

  function scanBlockCodeTokens(view, tokens, ranges) {
    var text = view.text;
    var cursor = 0;
    var ti, tok, raw, p, slice, contentView;
    for (ti = 0; ti < (tokens || []).length; ti++) {
      tok = tokens[ti];
      if (!tok || typeof tok !== 'object') continue;
      raw = typeof tok.raw === 'string' ? tok.raw : '';
      if (tok.type === 'code' || tok.type === 'codespan') {
        if (!raw) continue;
        p = text.indexOf(raw, cursor);
        if (p === -1) continue;
        recordMappedRange(view, p, raw.length, ranges);
        cursor = p + raw.length;
        continue;
      }
      if (tok.type === 'blockquote') {
        if (!raw) continue;
        p = text.indexOf(raw, cursor);
        if (p === -1) continue;
        slice = sliceMarkedView(view, p, p + raw.length);
        contentView = stripBlockquoteMarkers(slice);
        scanBlockCodeTokens(contentView, tok.tokens || [], ranges);
        cursor = p + raw.length;
        continue;
      }
      if (tok.type === 'list') {
        if (!raw) continue;
        p = text.indexOf(raw, cursor);
        if (p === -1) continue;
        slice = sliceMarkedView(view, p, p + raw.length);
        var items = tok.items || [];
        var itemCursor = 0;
        for (var ii = 0; ii < items.length; ii++) {
          var item = items[ii];
          var itemRaw = item && typeof item.raw === 'string' ? item.raw : '';
          if (!itemRaw) continue;
          var ip = slice.text.indexOf(itemRaw, itemCursor);
          if (ip === -1) continue;
          var itemView = sliceMarkedView(slice, ip, ip + itemRaw.length);
          var itemContent = stripListItemMarkers(itemView);
          scanBlockCodeTokens(itemContent, item.tokens || [], ranges);
          itemCursor = ip + itemRaw.length;
        }
        cursor = p + raw.length;
        continue;
      }
      if (tok.type === 'list_item') {
        if (!raw) continue;
        p = text.indexOf(raw, cursor);
        if (p === -1) continue;
        slice = sliceMarkedView(view, p, p + raw.length);
        contentView = stripListItemMarkers(slice);
        scanBlockCodeTokens(contentView, tok.tokens || [], ranges);
        cursor = p + raw.length;
        continue;
      }
      if (tok.type === 'table') {
        if (!raw) continue;
        p = text.indexOf(raw, cursor);
        if (p === -1) continue;
        slice = sliceMarkedView(view, p, p + raw.length);
        var inlineTokens = [];
        (tok.header || []).forEach(function (cell) {
          if (cell && Array.isArray(cell.tokens)) inlineTokens = inlineTokens.concat(cell.tokens);
        });
        (tok.rows || []).forEach(function (row) {
          if (Array.isArray(row)) row.forEach(function (cell) {
            if (cell && Array.isArray(cell.tokens)) inlineTokens = inlineTokens.concat(cell.tokens);
          });
        });
        scanInlineCodeTokens(slice.text, slice.map, inlineTokens, ranges, { cursor: 0 });
        cursor = p + raw.length;
        continue;
      }
      if (Array.isArray(tok.tokens)) {
        p = raw ? text.indexOf(raw, cursor) : -1;
        slice = p !== -1 ? sliceMarkedView(view, p, p + raw.length) : sliceMarkedView(view, cursor, text.length);
        if (p !== -1) cursor = p + raw.length;
        scanInlineCodeTokens(slice.text, slice.map, tok.tokens, ranges, { cursor: 0 });
        continue;
      }
      if (raw) {
        p = text.indexOf(raw, cursor);
        if (p !== -1) cursor = p + raw.length;
      }
    }
  }

  function maskCodeRegionsByTokens(input, tokens) {
    var ranges = [];
    var map = [];
    for (var mi = 0; mi <= input.length; mi++) map.push(mi);
    scanBlockCodeTokens({ text: input, map: map }, tokens, ranges);
    ranges.sort(function (a, b) { return a[0] - b[0]; });
    var codeSlots = [];
    var out = '';
    var pos = 0;
    for (var ri = 0; ri < ranges.length; ri++) {
      var start = ranges[ri][0];
      var end = ranges[ri][1];
      if (end <= pos) continue;
      if (start < pos) start = pos;
      if (start >= input.length || end <= start) continue;
      var raw = input.slice(start, end);
      var trailingMatch = /\n*$/.exec(raw);
      var trailing = trailingMatch ? trailingMatch[0] : '';
      var core = raw.slice(0, raw.length - trailing.length);
      if (!core) continue;
      out += input.slice(pos, start);
      var idx = codeSlots.length;
      codeSlots.push(core);
      out += '\uE002CODE' + idx + 'END\uE003' + trailing;
      pos = end;
    }
    out += input.slice(pos);
    return { masked: out, codeSlots: codeSlots };
  }

  function maskCodeRegions(input, opts) {
    var lexer = resolveMarkedLexer(opts);
    if (lexer) {
      try {
        var tokens = lexer(input);
        if (Array.isArray(tokens)) {
          return maskCodeRegionsByTokens(input, tokens);
        }
      } catch (err) { /* 回退到本地扫描器 */ }
    }
    return maskCodeRegionsLegacy(input);
  }

  // 回退扫描器：仅在无法取得 Markdown 解析器 Token 时使用
  function maskCodeRegionsLegacy(input) {
    var codeSlots = [];
    var out = '';
    var i = 0;
    var len = input.length;
    var atLineStart = true;
    var inFence = false;
    var fenceChar = '';
    var fenceLen = 0;
    var fenceBuf = '';
    var prevLineBlank = true;
    var inIndentedCode = false;

    function pushCode(raw) {
      var idx = codeSlots.length;
      codeSlots.push(raw);
      return '\uE002CODE' + idx + 'END\uE003';
    }

    while (i < len) {
      if (atLineStart) {
        var lineEnd = input.indexOf('\n', i);
        if (lineEnd === -1) lineEnd = len;
        var line = input.slice(i, lineEnd);
        var lineWithNl = line + (lineEnd < len ? '\n' : '');

        if (inFence) {
          fenceBuf += lineWithNl;
          var closeFenceRe = new RegExp('^[ ]{0,3}' + fenceChar + '{' + fenceLen + ',}[ \\t]*$');
          if (closeFenceRe.test(line)) {
            inFence = false;
            out += pushCode(fenceBuf);
            fenceBuf = '';
          }
          i = lineEnd + (lineEnd < len ? 1 : 0);
          prevLineBlank = false;
          continue;
        }

        var openFence = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
        if (openFence) {
          var fChar = openFence[1][0];
          if (fChar !== '`' || line.slice(openFence[0].length).indexOf('`') === -1) {
            inFence = true;
            fenceChar = fChar;
            fenceLen = openFence[1].length;
            fenceBuf = lineWithNl;
            inIndentedCode = false;
            i = lineEnd + (lineEnd < len ? 1 : 0);
            prevLineBlank = false;
            continue;
          }
        }

        if ((prevLineBlank || inIndentedCode) && /^(?: {4}|\t)/.test(line)) {
          inIndentedCode = true;
          out += pushCode(line) + (lineEnd < len ? '\n' : '');
          i = lineEnd + (lineEnd < len ? 1 : 0);
          prevLineBlank = /^[ \t]*$/.test(line);
          continue;
        }

        inIndentedCode = false;
        if (/^[ \t]*$/.test(line)) {
          out += lineWithNl;
          i = lineEnd + (lineEnd < len ? 1 : 0);
          prevLineBlank = true;
          continue;
        }
        prevLineBlank = false;
        atLineStart = false;
      }

      var ch = input[i];
      if (ch === '\n') {
        out += '\n';
        i++;
        atLineStart = true;
        continue;
      }

      if (ch === '`') {
        var ticks = 0;
        while (i + ticks < len && input[i + ticks] === '`') ticks++;
        var codeDelim = input.slice(i, i + ticks);
        var searchIdx = i + ticks;
        var closeCode = -1;
        while (searchIdx < len) {
          var found = input.indexOf(codeDelim, searchIdx);
          if (found === -1) break;
          if ((found === 0 || input[found - 1] !== '`') &&
              (found + ticks >= len || input[found + ticks] !== '`')) {
            if (input.slice(i + ticks, found).indexOf('\n\n') === -1) {
              closeCode = found;
            }
            break;
          }
          searchIdx = found + 1;
        }
        if (closeCode !== -1) {
          out += pushCode(input.slice(i, closeCode + ticks));
          i = closeCode + ticks;
          continue;
        }
        out += codeDelim;
        i += ticks;
        continue;
      }

      out += ch;
      i++;
    }

    if (inFence && fenceBuf) {
      out += pushCode(fenceBuf);
    }

    return { masked: out, codeSlots: codeSlots };
  }

  function unmaskCodeRegions(text, codeSlots) {
    if (!codeSlots || !codeSlots.length) return text;
    return text.replace(/\uE002CODE(\d+)END\uE003/g, function (_, num) {
      return codeSlots[Number(num)];
    });
  }

  function protectMath(src, opts) {
    var rawInput = String(src == null ? '' : src).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (rawInput.indexOf('$') === -1 && rawInput.indexOf('\\(') === -1 && rawInput.indexOf('\\[') === -1) {
      return { text: rawInput, tokens: [] };
    }

    var maskedPack = maskCodeRegions(rawInput, opts || {});
    var input = maskedPack.masked;
    var tokens = [];
    var out = '';
    var i = 0;
    var len = input.length;
    var atLineStart = true;

    while (i < len) {
      if (atLineStart) {
        var lineEnd = input.indexOf('\n', i);
        if (lineEnd === -1) lineEnd = len;
        var line = input.slice(i, lineEnd);

        if (/^[ \t]*$/.test(line)) {
          out += line;
          if (lineEnd < len) out += '\n';
          i = lineEnd + (lineEnd < len ? 1 : 0);
          continue;
        }

        // 独立块级公式（$$...$$ 或 \[...\]，支持列表项缩进及多行）
        var mBlock = /^([ \t]*)(\$\$|\\\[)/.exec(line);
        if (mBlock) {
          var bDelim = mBlock[2];
          var openStart = i + mBlock[1].length;
          var closePos = bDelim === '$$'
            ? findClosingDollar(input, openStart + 2, true, true)
            : findClosingBackslashDelim(input, openStart + 2, ']', true);
          if (closePos !== -1) {
            var afterCloseIdx = closePos + 2;
            var nextNl = input.indexOf('\n', afterCloseIdx);
            var trailing = nextNl === -1 ? input.slice(afterCloseIdx) : input.slice(afterCloseIdx, nextNl);
            if (/^[ \t]*$/.test(trailing)) {
              var texBlock = input.slice(openStart + 2, closePos);
              if (texBlock.trim() && texBlock.indexOf('\uE002CODE') === -1) {
                var idxB = tokens.length;
                tokens.push({
                  tex: texBlock.trim(),
                  displayMode: true,
                  delim: bDelim,
                  standalone: true
                });
                out += mBlock[1] + makeTokenMarker('B', idxB);
                if (nextNl !== -1) {
                  out += '\n';
                  i = nextNl + 1;
                } else {
                  i = len;
                }
                atLineStart = true;
                continue;
              }
            }
          }
        }

        atLineStart = false;
      }

      var ch = input[i];

      if (ch === '\n') {
        out += '\n';
        i++;
        atLineStart = true;
        continue;
      }

      // 反斜杠定界符 \(...\) / \[...\] 或普通转义（含 \$）
      if (ch === '\\' && i + 1 < len) {
        var next = input[i + 1];
        if (next === '(') {
          var closeP = findClosingBackslashDelim(input, i + 2, ')', false);
          if (closeP !== -1) {
            var texP = input.slice(i + 2, closeP);
            if (texP.trim() && texP.indexOf('\uE002CODE') === -1) {
              var idxP = tokens.length;
              tokens.push({ tex: texP.trim(), displayMode: false, delim: '\\(', standalone: false });
              out += makeTokenMarker('I', idxP);
              i = closeP + 2;
              continue;
            }
          }
        } else if (next === '[') {
          var closeBr = findClosingBackslashDelim(input, i + 2, ']', false);
          if (closeBr !== -1) {
            var texBr = input.slice(i + 2, closeBr);
            if (texBr.trim() && texBr.indexOf('\uE002CODE') === -1) {
              var idxBr = tokens.length;
              tokens.push({ tex: texBr.trim(), displayMode: true, delim: '\\[', standalone: false });
              out += makeTokenMarker('B', idxBr);
              i = closeBr + 2;
              continue;
            }
          }
        }
        out += input.slice(i, i + 2);
        i += 2;
        continue;
      }

      // 行内 $$...$$ 或 $...$
      if (ch === '$') {
        if (input[i + 1] === '$') {
          var closeDD = findClosingDollar(input, i + 2, true, false);
          if (closeDD !== -1) {
            var texDD = input.slice(i + 2, closeDD);
            if (texDD.trim() && texDD.indexOf('\uE002CODE') === -1) {
              var idxDD = tokens.length;
              tokens.push({ tex: texDD.trim(), displayMode: true, delim: '$$', standalone: false });
              out += makeTokenMarker('B', idxDD);
              i = closeDD + 2;
              continue;
            }
          }
          out += '$$';
          i += 2;
          continue;
        }
        var closeS = findClosingDollar(input, i + 1, false, false);
        if (closeS !== -1) {
          var innerS = input.slice(i + 1, closeS);
          var charAfterS = input[closeS + 1] || '';
          if (isValidInlineDollarInner(innerS, charAfterS)) {
            var idxS = tokens.length;
            tokens.push({ tex: innerS.trim(), displayMode: false, delim: '$', standalone: false });
            out += makeTokenMarker('I', idxS);
            i = closeS + 1;
            continue;
          }
        }
        out += '$';
        i++;
        continue;
      }

      out += ch;
      i++;
    }

    return { text: unmaskCodeRegions(out, maskedPack.codeSlots), tokens: tokens };
  }

  function renderMathNode(tok, opts) {
    opts = opts || {};
    var cleanTex = tok.tex;
    var displayMode = !!tok.displayMode;
    var tag = displayMode ? 'div' : 'span';
    var cls = displayMode ? 'math-block' : 'math-inline';
    var katexEngine = opts.katex || null;
    var prerenderMathML = !!(opts.prerenderMathML && katexEngine);

    var innerHtml = '';
    var errorAttr = '';
    if (prerenderMathML) {
      try {
        var katexOpts = Object.assign({}, KATEX_SAFE_OPTIONS, {
          displayMode: displayMode,
          output: 'mathml',
          throwOnError: true
        });
        innerHtml = katexEngine.renderToString(cleanTex, katexOpts);
        // 防御性清理任何内联 style 属性，确保静态 HTML 零 CSP style-src-attr 风险
        innerHtml = innerHtml.replace(/\sstyle="[^"]*"/gi, '');
      } catch (err) {
        errorAttr = ' data-math-error="1"';
        innerHtml = '<code class="math-source math-error" role="alert">' + escapeHtml(cleanTex) + '</code>';
      }
    } else {
      innerHtml = '<code class="math-source">' + escapeHtml(cleanTex) + '</code>';
    }

    return '<' + tag +
      ' class="' + cls + '"' +
      ' data-math-display="' + (displayMode ? 'true' : 'false') + '"' +
      ' data-math-delim="' + escapeHtml(tok.delim) + '"' +
      ' data-math-tex="' + escapeHtml(cleanTex) + '"' +
      errorAttr + '>' +
      innerHtml +
      '</' + tag + '>';
  }

  function restoreMath(html, tokens, opts) {
    if (!tokens || !tokens.length) return html;
    var out = String(html == null ? '' : html);
    out = out.replace(/<p>\s*\uE000MATHQ1B(\d+)END\uE001\s*<\/p>/g, function (_, num) {
      var tok = tokens[Number(num)];
      return tok ? renderMathNode(tok, opts) : _;
    });
    out = out.replace(/\uE000MATHQ1([BI])(\d+)END\uE001/g, function (_, kind, num) {
      var tok = tokens[Number(num)];
      return tok ? renderMathNode(tok, opts) : _;
    });
    return out;
  }

  return {
    KATEX_SAFE_OPTIONS: KATEX_SAFE_OPTIONS,
    protectMath: protectMath,
    restoreMath: restoreMath,
    renderMathNode: renderMathNode
  };
});
