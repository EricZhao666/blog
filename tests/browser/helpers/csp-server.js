// M5B：可控 CSP 响应头的本地测试服务器。
// 既用于 CSP Report-Only 真实浏览器基线采集，也用于正式 CSP 安全专项测试。
// 支持：按页面响应头下发策略、report-uri 收集、HTML meta CSP 剥离、内存覆盖与故障注入。
const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function createCspServer(opts) {
  opts = opts || {};
  const prefix = opts.prefix || '/blog';
  const reportPath = opts.reportPath || (prefix + '/csp-report');
  const policy = opts.policy || "default-src 'self'";
  const reportOnly = opts.reportOnly !== false;
  const stripMetaCsp = !!opts.stripMetaCsp;
  const roots = opts.roots || [opts.root || path.resolve(__dirname, '..', '..', '..')];
  const state = {
    hits: {},
    reports: [],
    policy: policy,
    reportOnly: reportOnly,
    overrides: {},
    files: {},
    faults: {},
    delays: {}
  };

  function readFileFor(rel) {
    for (const root of roots) {
      const file = path.join(root, rel.replace(/^\//, ''));
      if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
    }
    return null;
  }

  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (req.method === 'POST' && urlPath === reportPath) {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          // Report-Only / 现代浏览器既可能是单个 report 也可能是数组
          if (Array.isArray(parsed)) state.reports.push(...parsed);
          else state.reports.push(parsed);
        } catch (e) {
          state.reports.push({ parseError: String(e && e.message), raw: body.slice(0, 500) });
        }
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
      });
      return;
    }
    if (!urlPath.startsWith(prefix)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('outside scope');
      return;
    }
    let rel = urlPath.slice(prefix.length) || '/';
    if (rel.endsWith('/')) rel += 'index.html';
    state.hits[rel] = (state.hits[rel] || 0) + 1;

    const fault = state.faults[rel];
    if (fault === 'abort') { req.destroy(); return; }
    if (typeof fault === 'number') {
      res.writeHead(fault, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('injected ' + fault);
      return;
    }

    let body;
    let ext;
    if (Object.prototype.hasOwnProperty.call(state.overrides, rel)) {
      body = Buffer.from(String(state.overrides[rel]), 'utf8');
      ext = path.extname(rel);
    } else if (Object.prototype.hasOwnProperty.call(state.files, rel)) {
      body = Buffer.from(String(state.files[rel]), 'utf8');
      ext = path.extname(rel);
    } else {
      const file = readFileFor(rel);
      if (!file) {
        res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
        res.end('not found');
        return;
      }
      body = fs.readFileSync(file);
      ext = path.extname(file);
    }

    const isHtml = ext === '.html';
    if (isHtml && stripMetaCsp) {
      body = Buffer.from(body.toString('utf8').replace(
        /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>\s*/gi, ''), 'utf8');
    }

    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Content-Length': body.length
    };
    if (isHtml) {
      const headerName = reportOnly ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
      headers[headerName] = policy.replace(/;\s*$/, '') + '; report-uri ' + reportPath;
    }
    const send = () => { res.writeHead(200, headers); res.end(body); };
    const delay = state.delays[rel] || 0;
    if (delay) setTimeout(send, delay); else send();
  });

  return { server, state };
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port || 0, '127.0.0.1', () => resolve(server.address().port));
  });
}

module.exports = { createCspServer, listen };
