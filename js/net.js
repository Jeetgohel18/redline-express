// Online play. Every player simulates only their own bus and shares its state; everyone else's
// bus is predicted between updates. Works over two transports with the same small interface:
// the claude.ai room when the game is hosted there, or server.js (WebSocket) anywhere else.
import { SERVER, MAPS, BUSES } from './data.js';

const num = (v, lo, hi, d = 0) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
export const cleanName = (s) => String(s ?? '').replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 16) || 'Driver';

function socketRooms() {
  return new Promise((ok, fail) => {
    const url = SERVER || (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; let ws, id, open = false; const rooms = new Map();
    try { ws = new WebSocket(url); } catch (e) { fail(e); return; }
    const timer = setTimeout(() => { fail(new Error('no answer')); ws.close(); }, 8000), send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
    const mk = (name) => {
      const P = new Map(), subs = new Set(); let patch = null, joined; const snap = () => [...P].map(([peer, presence]) => ({ peer, presence, sameTab: peer === id })), tell = () => subs.forEach((f) => f({ peers: snap() }));
      const r = { name, ready: new Promise((y) => (joined = y)), P, tell, joined, peers: snap, connected: () => open,
        onPeers(f) { subs.add(f); queueMicrotask(tell); return () => subs.delete(f); },
        async presence(d) { const me = { ...P.get(id) }; for (const k in d) if (d[k] === null) delete me[k]; else me[k] = d[k]; P.set(id, me); if (!patch) { patch = {}; setTimeout(() => { send({ t: 'p', r: name, d: patch }); patch = null; }, 30); } Object.assign(patch, d); },
        async leave() { send({ t: 'leave', r: name }); rooms.delete(name); subs.clear(); } };
      rooms.set(name, r); send({ t: 'join', r: name }); return r;
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data); if (m.t === 'hi') { id = m.id; open = true; clearTimeout(timer); const lobby = mk(''); lobby.join = async (n) => { const r = rooms.get(n) || mk(n); await r.ready; return r; }; lobby.ready.then(() => ok(lobby)); return; }
      const r = rooms.get(m.r); if (!r) return; if (m.t === 'peers') { r.P.clear(); for (const [k, v] of m.l) r.P.set(k, v); r.joined(); } else if (m.t === 'p') { const o = { ...r.P.get(m.id) }; for (const k in m.d) if (m.d[k] === null) delete o[k]; else o[k] = m.d[k]; r.P.set(m.id, o); } else if (m.t === 'left') r.P.delete(m.id); r.tell();
    };
    ws.onclose = () => { clearTimeout(timer); open = false; fail(new Error('closed')); for (const r of rooms.values()) { for (const k of r.P.keys()) if (k !== id) r.P.delete(k); r.tell(); } };
  });
}
let conn; // one connection per page, retried if it failed or dropped
export async function connect() {
  if (conn) { const c = await conn.catch(() => null); if (c && (c.hosted || c.connected())) return c; }
  conn = (async () => { if (window.claude?.use) { const r = await window.claude.use('room'); if (!r) throw new Error('hosted'); return { hosted: true, peers: () => r.peers(), onPeers: (f, e) => r.onPeers(f, e), presence: (d) => r.presence(d), join: (n) => r.join(n), connected: () => r.connected() }; } return socketRooms(); })();
  return conn;
}

export class Session {
  constructor(room, code) { this.room = room; this.code = code; this.seq = 0; this.h = {}; this.recv = new Map(); this.t = 0; }
  static async open(lobby, code) {
    const s = new Session(await lobby.join('race-' + code), code); await new Promise((r) => setTimeout(r, 900)); // let the others answer first
    s.t = Math.max(Date.now(), ...s.people().map((p) => p.t + 1)); return s;
  }
  send(d) { return this.room.presence(d).catch(() => {}); }
  get me() { return this.room.peers().find((p) => p.sameTab)?.peer; }
  people() { // everything here came from another browser: check it all before use
    return this.room.peers().filter((p) => Number.isFinite(p.presence?.t)).map((p) => { const d = p.presence, h = d.h || {}, g = h.go; return {
      id: p.peer, me: p.sameTab, t: d.t, name: cleanName(d.n), bus: BUSES.some((b) => b.id === d.b) ? d.b : 'city', color: num(d.c, 0, 0xffffff) | 0, ups: { engine: num(d.u?.[0], 0, 3) | 0, tyres: num(d.u?.[1], 0, 3) | 0, nitro: num(d.u?.[2], 0, 3) | 0 }, state: ['lobby', 'race', 'done'].includes(d.st) ? d.st : 'lobby', loaded: d.l, s: d.s, a: d.a,
      cfg: { map: MAPS.some((m) => m.id === h.m) ? h.m : 'coast', laps: num(h.l, 1, 5, 3) | 0, bots: h.b !== false }, green: h.at,
      go: g && typeof g.i === 'string' && Array.isArray(g.g) && MAPS.some((m) => m.id === g.m) ? { id: g.i, map: g.m, laps: num(g.l, 1, 5, 3) | 0, bots: num(g.b, 0, 5) | 0, grid: g.g.slice(0, 8).map(String), seed: num(g.s, 0, 1e6) | 0 } : null }; }).sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  }
  setHost(d) { Object.assign(this.h, d); this.send({ h: { ...this.h } }); }
  // ---- bus state on the wire
  pack(b) { const r = (v) => Math.round(v * 100) / 100; return [r(b.x), r(b.y), r(b.z), Math.round(b.yaw * 1e3) / 1e3, r(b.vx), r(b.vz), Math.round(b.yawV * 1e3) / 1e3, r(b.steer), r(b.prog), (b.in.gas ? 1 : 0) | (b.in.brake > .1 ? 2 : 0) | (b.in.hand ? 4 : 0) | (b.drift ? 8 : 0) | (b.boosting ? 16 : 0), r(b.finished || 0)]; }
  publish(raceId, bus, bots, clock) { this.seq++; this.send({ s: [raceId, this.seq, this.pack(bus), Math.round(clock * 100) / 100], a: bots ? [raceId, this.seq, bots.map((b) => this.pack(b))] : null }); }
  take(b, key, seq, v) {
    if (this.recv.get(key) === seq || !Array.isArray(v) || v.length !== 11 || !v.every((n) => Number.isFinite(n) && Math.abs(n) < 1e5)) return; this.recv.set(key, seq);
    b.net = { at: performance.now(), x: v[0], y: v[1], z: v[2], yaw: v[3], vx: num(v[4], -130, 130), vz: num(v[5], -130, 130), yawV: num(v[6], -4, 4), steer: num(v[7], -1, 1), prog: v[8], f: v[9] | 0 }; if (v[10] > 0 && !b.finished) b.finished = v[10];
  }
  receive(raceId, race, people, hostId) {
    for (const p of people) { if (p.me) continue; const b = race.byPeer.get(p.id); if (b && Array.isArray(p.s) && p.s[0] === raceId) this.take(b, p.id, p.s[1], p.s[2]); if (p.id === hostId && Array.isArray(p.a) && p.a[0] === raceId && Array.isArray(p.a[2])) race.bots.forEach((q, i) => q.remote && this.take(q, 'bot' + i, p.id + p.a[1], p.a[2][i])); }
  }
}
