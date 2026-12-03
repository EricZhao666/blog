#!/usr/bin/env node
'use strict';
/**
 * Sitemap 统一生成契约（Batch M2-A）。
 *
 * 背景：
 *   课程静态页生成器（gen_notes_pages.js）原先自己拼 sitemap，文章静态页生成器
 *   如果也写一次，两个生成器的执行顺序会决定最终内容（后跑的覆盖先跑的）。
 *
 * 契约（唯一实现，两个入口，按顺序无关）：
 *   1. 条目集合只由两份**已生成并入库**的注册表推导：
 *        - 课程：js/note-slugs.js（id → notes/<slug>.html）
 *        - 文章：data/static-post-pages.json（posts/<id>.html）
 *      加上固定的首页 / 笔记索引 / feed 三条。
 *   2. 渲染逻辑只有这一个模块：谁调用都得到**逐字节相同**的结果，
 *      因此"谁最后跑"不再影响内容。
 *   3. 重复 URL 直接抛错（不静默去重），缺失注册表按"该家族暂无静态页"处理，
 *      保持向后兼容（M2-A 之前只有课程）。
 *
 * 日期：
 *   lastmod 由调用方的 --now 决定（与 gen_notes_pages.js 一致，仓库固定 2026-10-22），
 *   因此同一 now + 同一注册表 → 相同字节；比较时可按 lastmod 归一化。
 */
const fs = require('fs');
const path = require('path');

const SITE = 'https://ericzhao666.github.io/blog';
const NOTE_SLUGS_JS = 'js/note-slugs.js';
const POST_PAGES_JSON = 'data/static-post-pages.json';
const LAST_MOD_RE = /<lastmod>[^<]*<\/lastmod>/g;

/** 课程静态页映射：只读生成产物，不重新推导 slug（避免与课程侧规则漂移）。 */
function readNotePages(root) {
  const p = path.join(root, NOTE_SLUGS_JS);
  if (!fs.existsSync(p)) return [];
  const src = fs.readFileSync(p, 'utf8');
  const out = [];
  const re = /"([^"]+)"\s*:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(src))) out.push(m[2]);
  return out;
}

/** 文章静态页注册表：M2-A 试点只登记三篇，未写入时按空数组处理。 */
function readPostPages(root) {
  const p = path.join(root, POST_PAGES_JSON);
  if (!fs.existsSync(p)) return [];
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  return (data.posts || []).map(x => String(x.rel));
}

function entries(opts) {
  // 课程条目沿用调用方给定顺序（与课程列表一致）；文章条目统一按路径排序，
  // 这样"按日期排序的生成器"与"读注册表的生成器"也得到同一份字节。
  const noteRels = opts.noteRels || [];
  const postRels = (opts.postRels || []).slice().sort();
  const list = [
    { loc: SITE + '/', changefreq: 'weekly', priority: '1.0' },
    { loc: SITE + '/notes/', changefreq: 'monthly', priority: '0.9' }
  ];
  noteRels.forEach(rel => list.push({ loc: SITE + '/' + rel, changefreq: 'monthly', priority: '0.8' }));
  postRels.forEach(rel => list.push({ loc: SITE + '/' + rel, changefreq: 'monthly', priority: '0.8' }));
  list.push({ loc: SITE + '/feed.xml', changefreq: 'weekly', priority: '0.5' });

  const seen = Object.create(null);
  list.forEach(e => {
    if (seen[e.loc]) throw new Error('[ABORT] sitemap 出现重复 URL：' + e.loc);
    seen[e.loc] = true;
  });
  return list;
}

function render(list, now) {
  const head = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  const body = list.map(u => '  <url>\n' +
    '    <loc>' + u.loc + '</loc>\n' +
    '    <lastmod>' + now + '</lastmod>\n' +
    '    <changefreq>' + u.changefreq + '</changefreq>\n' +
    '    <priority>' + u.priority + '</priority>\n' +
    '  </url>').join('\n');
  return head + body + '\n</urlset>\n';
}

/** 从仓库注册表推导完整 sitemap；noteRels 可由调用方显式传入（课程侧刚算出的结果）。 */
function compose(root, opts) {
  const o = opts || {};
  const noteRels = o.noteRels || readNotePages(root);
  const postRels = o.postRels || readPostPages(root);
  return render(entries({ noteRels, postRels }), o.now);
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

/** lastmod 不是内容（受 --now 影响），比较前归一化。 */
function normalizeLastMod(xml) {
  return String(xml).replace(LAST_MOD_RE, '<lastmod/>');
}

module.exports = {
  SITE,
  NOTE_SLUGS_JS,
  POST_PAGES_JSON,
  entries,
  render,
  compose,
  write,
  readNotePages,
  readPostPages,
  normalizeLastMod
};
