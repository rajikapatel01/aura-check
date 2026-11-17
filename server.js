// Local preview only. The live site is static files on Vercel and the data is in
// Supabase (see supabase/migrations). Run: node server.js  →  http://localhost:3000
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  // Same routing as vercel.json: /g/CODE → the app, /admin → the admin page.
  const file = pathname === '/' || /^\/g\/[A-Za-z0-9]{1,12}\/?$/.test(pathname) ? 'index.html'
    : pathname === '/admin' ? 'admin.html' : path.basename(pathname);
  const full = path.join(PUBLIC_DIR, file);
  if (!TYPES[path.extname(file)] || !fs.existsSync(full)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(full));
}).listen(PORT, () => console.log(`Aura Check preview at http://localhost:${PORT}`));
