// Local preview only. The live site is static files on Vercel and the data is in
// Supabase (see supabase/migrations). Run: npm start  →  http://localhost:3000
//
// Locally this server stands in for Supabase: it answers the same
// /rest/v1/rpc/aura_* calls by running the functions in a local Postgres
// (started by scripts/local-db.sh, data kept in data/pg).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const PORT = Number(process.env.PORT) || 3000;
const PG_PORT = process.env.AURA_PG_PORT || '54999';
const PSQL = process.env.AURA_PSQL || '/opt/homebrew/opt/postgresql@17/bin/psql';
const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.png': 'image/png' };

// Function name → its arguments and their SQL types. Anything else is refused.
const RPC = {
  aura_group: { p_code: 'text', p_token: 'text' },
  aura_create_group: { p_group_name: 'text', p_name: 'text' },
  aura_join: { p_code: 'text', p_name: 'text' },
  aura_rate: { p_code: 'text', p_token: 'text', p_target: 'bigint', p_scores: 'jsonb' },
  aura_track: { p_visitor: 'text', p_event: 'text', p_kind: 'text', p_code: 'text', p_token: 'text' },
  aura_link: { p_person: 'text', p_tokens: 'text[]' },
  aura_admin: { p_key: 'text' },
};

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function callRpc(fn, body, res) {
  const args = RPC[fn];
  let parsed;
  try { parsed = JSON.parse(body || '{}'); } catch { return send(res, 400, { message: 'Bad JSON' }); }
  // The request body goes in as one quoted psql variable; each argument is read out of it by name.
  const list = Object.entries(args)
    .filter(([name]) => parsed[name] !== undefined)
    .map(([name, type]) => (type === 'text[]'
      ? `${name} => array(select jsonb_array_elements_text(:'body'::jsonb -> '${name}'))`
      : `${name} => (:'body'::jsonb ${type === 'jsonb' ? '->' : '->>'} '${name}')::${type}`))
    .join(', ');
  const sql = `\\set VERBOSITY verbose\nselect public.${fn}(${list});\n`;
  const child = execFile(PSQL, ['-h', '127.0.0.1', '-p', PG_PORT, '-d', 'aura', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-v', `body=${JSON.stringify(parsed)}`],
    { timeout: 10000 }, (err, stdout, stderr) => {
      if (err) {
        const m = /ERROR:\s+(\w{5}):\s+(.*)/.exec(stderr || '');
        if (m) return send(res, 400, { code: m[1], message: m[2] });
        console.error(stderr || err.message);
        return send(res, 500, { message: 'Local database is not running. Start it with: npm run db' });
      }
      const out = stdout.trim();
      send(res, 200, out ? JSON.parse(out) : null);
    });
  child.stdin.end(sql);
}

http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');

  const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(pathname);
  if (rpc) {
    if (req.method !== 'POST' || !RPC[rpc[1]]) return send(res, 404, { message: 'Not found' });
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 20000) req.destroy(); });
    req.on('end', () => callRpc(rpc[1], body, res));
    return;
  }

  // Locally the site talks to this server instead of Supabase.
  if (pathname === '/config.js') {
    return send(res, 200, `window.AURA_CONFIG = { url: location.origin, key: 'local' };\n`, TYPES['.js']);
  }

  // Same routing as vercel.json: /g/CODE → the app, /admin → the admin page.
  const file = pathname === '/' || /^\/g\/[A-Za-z0-9]{1,12}\/?$/.test(pathname) ? 'index.html'
    : pathname === '/admin' ? 'admin.html' : path.basename(pathname);
  const full = path.join(PUBLIC_DIR, file);
  if (!TYPES[path.extname(file)] || !fs.existsSync(full)) return send(res, 404, 'Not found', 'text/plain');
  send(res, 200, fs.readFileSync(full), TYPES[path.extname(file)]);
}).listen(PORT, '127.0.0.1', () => console.log(`Aura Check running at http://localhost:${PORT}`));
