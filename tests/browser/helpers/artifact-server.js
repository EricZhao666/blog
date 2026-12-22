// M5C：仅服务白名单 Pages 产物目录的受控静态服务器。
//
// 与 helpers/server.js（直接以仓库根为静态目录）不同，这里的 rootDir 必须是
// pages_publish_artifact.py 构建出的产物；产物里不存在的文件（tests/scripts/docs/
// README.md/package.json 等）一律 404，用来验证发布边界和部署产物闭包。
const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function createArtifactServer(opts) {
  const rootDir = path.resolve(opts.rootDir);
  const prefix = opts.prefix || '/blog';
  const state = {
    hits: {},
    requests: [],
    overrides: {} // rel（以 / 开头） -> { body, status?, contentType? }
  };

  function send(res, status, headers, body) {
    res.writeHead(status, headers);
    res.end(body);
  }

  const server = http.createServer((req, res) => {
    const method = req.method || 'GET';
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch (e) {
      return send(res, 400, { 'Content-Type': 'text/plain' }, 'bad request');
    }
    if (urlPath !== prefix && urlPath.indexOf(prefix + '/') !== 0) {
      return send(res, 404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, 'outside scope');
    }
    let rel = urlPath.slice(prefix.length) || '/';
    if (rel === '') rel = '/';
    if (rel.endsWith('/')) rel += 'index.html';
    state.hits[rel] = (state.hits[rel] || 0) + 1;

    const record = { method, path: urlPath, rel, status: 0, bytes: 0 };
    state.requests.push(record);

    if (Object.prototype.hasOwnProperty.call(state.overrides, rel)) {
      const ov = state.overrides[rel];
      const spec = (ov && typeof ov === 'object' && !Buffer.isBuffer(ov)) ? ov : { body: ov };
      const body = Buffer.isBuffer(spec.body) ? spec.body : Buffer.from(String(spec.body), 'utf8');
      record.status = spec.status || 200;
      record.bytes = body.length;
      return send(res, record.status, {
        'Content-Type': spec.contentType || MIME[path.extname(rel)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Length': body.length
      }, method === 'HEAD' ? undefined : body);
    }

    // 严格路径约束：rel 必须以 / 开头，不含 NUL 或 .. 段，映射后仍位于 rootDir 内。
    if (rel.charAt(0) !== '/' || rel.indexOf('\0') !== -1) {
      record.status = 400;
      return send(res, 400, { 'Content-Type': 'text/plain' }, 'bad path');
    }
    const target = path.resolve(rootDir, '.' + rel);
    if (target !== rootDir && target.indexOf(rootDir + path.sep) !== 0) {
      record.status = 403;
      return send(res, 403, { 'Content-Type': 'text/plain' }, 'forbidden');
    }
    let stat = null;
    try { stat = fs.statSync(target); } catch (e) {}
    if (!stat || !stat.isFile() || fs.lstatSync(target).isSymbolicLink()) {
      record.status = 404;
      // 模拟 GitHub Pages 的 custom_404：只允许读取产物内 404.html，绝不回退到仓库文件。
      const custom404 = path.join(rootDir, '404.html');
      if (method !== 'HEAD' && fs.existsSync(custom404)) {
        const notFoundBody = fs.readFileSync(custom404);
        record.bytes = notFoundBody.length;
        return send(res, 404, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Length': notFoundBody.length
        }, notFoundBody);
      }
      return send(res, 404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }, 'not found');
    }
    const body = fs.readFileSync(target);
    record.status = 200;
    record.bytes = body.length;
    return send(res, 200, {
      'Content-Type': MIME[path.extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Content-Length': body.length
    }, method === 'HEAD' ? undefined : body);
  });
  return { server, state };
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port || 0, '127.0.0.1', () => resolve(server.address().port));
  });
}

module.exports = { createArtifactServer, listen };