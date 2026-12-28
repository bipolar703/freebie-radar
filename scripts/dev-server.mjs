#!/usr/bin/env node
/**
 * Zero-dependency static server for local development and browser testing.
 * Usage: node scripts/dev-server.mjs [--port 4173] [--root public] [--host 127.0.0.1]
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: process.env.PORT || '4173' },
    host: { type: 'string', default: process.env.HOST || '127.0.0.1' },
    root: { type: 'string', default: 'public' },
  },
});

const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`[dev] invalid port: ${values.port}`);
  process.exit(1);
}
const PUBLIC_DIR = path.resolve(PROJECT_ROOT, values.root);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/atom+xml; charset=utf-8',
  '.ics': 'text/calendar; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'cache-control': 'no-cache, no-store, must-revalidate',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

async function resolveFile(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const relative = decoded.replace(/^\/+/, '');
  let target = path.resolve(PUBLIC_DIR, relative);
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + path.sep)) return null;

  let info;
  try {
    info = await stat(target);
  } catch {
    return null;
  }
  if (info.isDirectory()) {
    target = path.join(target, 'index.html');
    try {
      info = await stat(target);
    } catch {
      return null;
    }
  }
  if (!info.isFile()) return null;
  return target;
}

const server = createServer(async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) {
    send(res, 405, 'Method Not Allowed', { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
    return;
  }
  try {
    const file = await resolveFile(req.url || '/');
    if (!file) {
      send(res, 404, 'Not found\n', { 'content-type': 'text/plain; charset=utf-8' });
      return;
    }
    const body = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    send(res, 200, req.method === 'HEAD' ? undefined : body, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': body.length,
    });
  } catch (error) {
    send(res, 500, `Server error: ${error.message}\n`, { 'content-type': 'text/plain; charset=utf-8' });
  }
});

server.listen(port, values.host, () => {
  console.log(`[dev] Freebie Radar at http://${values.host}:${port}/ (serving ${PUBLIC_DIR})`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
