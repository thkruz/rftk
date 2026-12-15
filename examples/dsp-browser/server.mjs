// Static server for dist/. `isolated: true` sends COOP same-origin + COEP require-corp (crossOriginIsolated, SharedArrayBuffer on);
// `false` sends neither, so the page is not isolated and SharedArrayBuffer is unavailable.

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };

export function serve(isolated) {
  const srv = createServer(async (req, res) => {
    const p = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^([\\/])+/, '') || 'index.html';
    if (p.includes('..')) {
      res.writeHead(400).end();
      return;
    }
    try {
      const body = await readFile(dist + p);
      const h = { 'content-type': types[extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-store' };
      if (isolated) {
        h['cross-origin-opener-policy'] = 'same-origin';
        h['cross-origin-embedder-policy'] = 'require-corp';
        h['cross-origin-resource-policy'] = 'same-origin';
      }
      res.writeHead(200, h).end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` })));
}
