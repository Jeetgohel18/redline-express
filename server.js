// Serves the game and relays online play. Holds no game logic and stores nothing.
import http from 'node:http'; import { readFile } from 'node:fs/promises'; import { extname, join, normalize } from 'node:path'; import { fileURLToPath } from 'node:url'; import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';

const root = fileURLToPath(new URL('.', import.meta.url)), PORT = process.env.PORT || 3000, MAX_CLIENTS = +process.env.MAX_CLIENTS || 500, ROOM_SIZE = 8, LIMIT = 4096;
const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain' };
const server = http.createServer(async (q, s) => {
  let p; try { p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)); } catch { s.writeHead(400).end(); return; } if (p === '/') p = '/index.html';
  if (!/^\/(index\.html|style\.css|(js|vendor)\/[\w./-]+)$/.test(p) || p.includes('..')) { s.writeHead(404).end('Not found'); return; } // only the game's own files
  try { const b = await readFile(join(root, p)); s.writeHead(200, { 'content-type': type[extname(p)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }).end(b); } catch { s.writeHead(404).end('Not found'); }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: LIMIT }), rooms = new Map(); // room -> Map(socket -> presence)
const send = (w, m) => { if (w.readyState === 1 && w.bufferedAmount < 262144) w.send(m); };
const cast = (r, m, not) => { const t = JSON.stringify(m); for (const w of rooms.get(r)?.keys() || []) if (w !== not) send(w, t); };
const leave = (w, r) => { const m = rooms.get(r); if (!m?.delete(w)) return; w.rooms.delete(r); if (m.size) cast(r, { t: 'left', r, id: w.id }); else rooms.delete(r); };
wss.on('connection', (w) => {
  if (wss.clients.size > MAX_CLIENTS) { w.close(1013); return; } w.id = randomBytes(8).toString('hex'); w.rooms = new Set(); w.alive = true; w.budget = 90; send(w, JSON.stringify({ t: 'hi', id: w.id }));
  w.on('pong', () => { w.alive = true; }); w.on('error', () => {}); w.on('close', () => [...w.rooms].forEach((r) => leave(w, r)));
  w.on('message', (raw) => {
    if (--w.budget < 0) return; let m; try { m = JSON.parse(raw); } catch { return; } if (!m || typeof m.r !== 'string' || !/^(race-[a-z0-9]{4})?$/.test(m.r)) return; const r = m.r;
    if (m.t === 'join' && !w.rooms.has(r) && w.rooms.size < 3) { const M = rooms.get(r) || new Map(); if (r && M.size >= ROOM_SIZE + 4) return; rooms.set(r, M); M.set(w, {}); w.rooms.add(r); send(w, JSON.stringify({ t: 'peers', r, l: [...M].map(([k, v]) => [k.id, v]) })); cast(r, { t: 'p', r, id: w.id, d: {} }, w); }
    else if (m.t === 'leave') leave(w, r);
    else if (m.t === 'p' && w.rooms.has(r) && m.d && typeof m.d === 'object' && !Array.isArray(m.d)) { const o = { ...rooms.get(r).get(w) }; for (const k of Object.keys(m.d)) { if (!/^[a-z]{1,4}$/.test(k)) return; if (m.d[k] === null) delete o[k]; else o[k] = m.d[k]; } if (JSON.stringify(o).length > LIMIT) return; rooms.get(r).set(w, o); cast(r, { t: 'p', r, id: w.id, d: m.d }, w); }
  });
});
setInterval(() => { for (const w of wss.clients) w.budget = 90; }, 1000); setInterval(() => { for (const w of wss.clients) { if (!w.alive) { w.terminate(); continue; } w.alive = false; w.ping(); } }, 15000);
server.listen(PORT, () => console.log(`Redline Express on http://localhost:${PORT}`));
