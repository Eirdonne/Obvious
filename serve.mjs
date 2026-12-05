#!/usr/bin/env node
/**
 * Dev server for Lectura: serves the static site and injects Supabase
 * config from the environment into index.html at serve time
 * (window.__LECTURA_CONFIG__). Keys are never written to any file.
 *
 *   SUPABASE_URL=... SUPABASE_ANON_KEY=... node serve.mjs [port]
 *
 * Without the env vars the config stays null and sync is disabled —
 * the app remains fully functional (local-only).
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const ROOT = new URL('.', import.meta.url).pathname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const url = process.env.SUPABASE_URL || process.env.SECRET_SUPABASE_URL || '';
const key = process.env.SUPABASE_ANON_KEY || process.env.SECRET_SUPABASE_ANON_KEY || '';
const configJs = url && key
  ? `window.__LECTURA_CONFIG__ = { SUPABASE_URL: ${JSON.stringify(url)}, SUPABASE_ANON_KEY: ${JSON.stringify(key)} };`
  : 'window.__LECTURA_CONFIG__ = null;';

createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const safe = path === '/' ? '/index.html' : path;
    const file = join(ROOT, safe);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    let body = await readFile(file);
    if (safe === '/index.html') {
      // Inject the runtime config right after the existing placeholder script.
      let html = body.toString('utf8');
      html = html.replace('<script>', `<script>${configJs}</script>\n  <script>`);
      body = Buffer.from(html, 'utf8');
    }
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (err) {
    res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'content-type': 'text/plain' });
    res.end(err.code === 'ENOENT' ? 'not found' : 'server error');
  }
}).listen(PORT, () => {
  console.log(`lectura serving on http://localhost:${PORT} (sync ${url ? 'configured' : 'disabled'})`);
});
