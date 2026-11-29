import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const allowed = new Map([
  ['/', 'demo/index.html'], ['/demo/', 'demo/index.html'],
  ['/demo/app.js', 'demo/app.js'], ['/demo/style.css', 'demo/style.css'],
  ['/src/index.js', 'src/index.js'], ['/src/receipt.js', 'src/receipt.js'],
]);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

export const server = createServer(async (req, res) => {
  const headers = {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'serial=(self)',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
  const host = req.headers.host?.split(':')[0];
  if (!['localhost', '127.0.0.1'].includes(host)) { res.writeHead(403, headers).end('Host no permitido'); return; }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end(); return; }
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const relative = allowed.get(pathname);
  if (!relative) { res.writeHead(404, headers).end('No encontrado'); return; }
  try {
    const data = await readFile(path.join(root, relative));
    res.writeHead(200, { ...headers, 'Content-Type': mime[path.extname(relative)] });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(500, headers).end('No se pudo cargar el archivo');
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Prueba M58 LL: http://localhost:${port}`));
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
