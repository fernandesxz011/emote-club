import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('./dist/', import.meta.url));
await readFile(path.join(root, 'index.html')).catch(() => {throw new Error('Execute npm run build antes de abrir a prévia.');});
const mime = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png'};
const server = createServer(async (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {response.writeHead(405, {Allow: 'GET, HEAD'}).end(); return;}
  let pathname;
  try {pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);} catch {response.writeHead(400).end(); return;}
  const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!filename.startsWith(root) || !mime[path.extname(filename)]) {response.writeHead(404).end(); return;}
  try {
    const body = await readFile(filename);
    response.writeHead(200, {'Content-Type': mime[path.extname(filename)], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'});
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {response.writeHead(404).end();}
});
server.listen(4173, '127.0.0.1', () => console.log('Prévia local: http://127.0.0.1:4173/'));
server.on('error', error => {console.error(error.message); process.exitCode = 1;});
