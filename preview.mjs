import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
  ['index.html', 'text/html'],
  ['style.css', 'text/css'],
  ['planner.mjs', 'text/javascript'],
  ['solver.mjs', 'text/javascript'],
  ['search-worker.mjs', 'text/javascript'],
  ['teachers.csv', 'text/csv'],
  ['classes.csv', 'text/csv'],
]);
const port = Number(process.argv[2] ?? 4173);
createServer(async (request, response) => {
  const path = request.url.split('?')[0];
  const name = path === '/' ? 'index.html' : path.slice(1);
  if (!assets.has(name)) {
    response.writeHead(404).end('Not found');
    return;
  }
  try {
    const content = await readFile(new URL(name, import.meta.url));
    response.writeHead(200, { 'Content-Type': `${assets.get(name)}; charset=utf-8` }).end(content);
  } catch {
    response.writeHead(500).end('Unable to read asset');
  }
}).listen(port, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${port}`));
