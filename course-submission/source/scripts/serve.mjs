import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const ports = { 'water-sort': 8101, 'gem-match': 8102, '2048': 8103, sokoban: 8104 };
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.xsb': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject'
};
const [game = 'all', version = 'original'] = process.argv.slice(2);
if (!(game === 'all' || Object.hasOwn(ports, game)) || !['original', 'modified'].includes(version)) {
  console.error('Usage: node scripts/serve.mjs <water-sort|gem-match|2048|sokoban|all> [original|modified]');
  process.exit(1);
}
const servers = [];
for (const name of game === 'all' ? Object.keys(ports) : [game]) {
  const root = await realpath(path.join(project, 'games', name, version));
  const port = ports[name] + (version === 'modified' ? 100 : 0);
  const server = http.createServer(async (req, res) => {
    try {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return;
      }
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      let file = path.resolve(root, '.' + pathname);
      if (file !== root && !file.startsWith(root + path.sep)) {
        res.writeHead(403).end('Forbidden'); return;
      }
      let info = await stat(file);
      if (info.isDirectory()) {
        if (!pathname.endsWith('/')) {
          res.writeHead(301, { Location: pathname + '/' }).end(); return;
        }
        file = path.join(file, 'index.html'); info = await stat(file);
      }
      const resolved = await realpath(file);
      if (!resolved.startsWith(root + path.sep) || !info.isFile()) {
        res.writeHead(403).end('Forbidden'); return;
      }
      res.writeHead(200, {
        'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
        'Content-Length': info.size, 'Cache-Control': 'no-store'
      });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (error) {
      res.writeHead(error instanceof URIError ? 400 : 404).end('Not found');
    }
  });
  server.on('error', error => {
    console.error(`${name}: ${error.code === 'EADDRINUSE' ? `Port ${port} is already in use; stop the existing server first.` : error.message}`);
    for (const active of servers) active.close();
    process.exitCode = 1;
  });
  servers.push(server);
  server.listen(port, '127.0.0.1', () => {
    console.log(`${name} (${version}): http://localhost:${port}/${name === 'water-sort' ? 'water-sort/' : ''}`);
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { for (const server of servers) server.close(); });
}
