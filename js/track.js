// The route itself: a smoothed closed spline sampled every ~4 m, with helpers that
// turn a world position into "how far round, how far off centre".
import * as THREE from 'three';
import { clamp, smooth } from './textures.js';

export class Track {
  constructor(map) {
    this.map = map; this.hw = map.halfWidth; this.wall = this.hw + 2.4;
    const cp = map.points, curve = new THREE.CatmullRomCurve3(cp.map(([x, z, y]) => new THREE.Vector3(x, y, z)), true, 'centripetal');
    const rough = curve.getLength(), n = this.n = Math.round(rough / 4);
    curve.arcLengthDivisions = n * 4; curve.updateArcLengths();
    let P = []; for (let i = 0; i < n; i++) P.push(curve.getPointAt(i / n));
    for (let k = 0; k < 26; k++) P = P.map((p, i) => { const a = P[(i + n - 1) % n], b = P[(i + 1) % n]; return new THREE.Vector3((a.x + b.x + 2 * p.x) / 4, (a.y + b.y + 2 * p.y) / 4, (a.z + b.z + 2 * p.z) / 4); });
    const F = () => new Float32Array(n);
    Object.assign(this, { x: F(), y: F(), z: F(), tx: F(), tz: F(), k: F(), bank: F(), bridge: F(), tunnel: F(), s: new Float32Array(n + 1), slope: F() });
    P.forEach((p, i) => { this.x[i] = p.x; this.y[i] = p.y; this.z[i] = p.z; });
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n, dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], l = Math.hypot(dx, dz);
      this.tx[i] = dx / l; this.tz[i] = dz / l; this.slope[i] = (this.y[b] - this.y[a]) / l;
      this.s[i + 1] = this.s[i] + Math.hypot(this.x[b] - this.x[i], this.z[b] - this.z[i]);
    }
    this.length = this.s[n]; this.ds = this.length / n;
    const raw = F();
    for (let i = 0; i < n; i++) { const b = (i + 1) % n, cr = this.tx[i] * this.tz[b] - this.tz[i] * this.tx[b]; raw[i] = Math.asin(clamp(cr, -1, 1)) / this.ds; } // + = right-hand bend
    for (let i = 0; i < n; i++) { let v = 0; for (let j = -3; j <= 3; j++) v += raw[(i + j + n) % n]; this.k[i] = v / 7; }
    for (let i = 0; i < n; i++) { let v = 0; for (let j = -8; j <= 8; j++) v += this.k[(i + j + n) % n]; this.bank[i] = clamp(v / 17 * 6.5, -.1, .1); }
    // control-point ranges -> sample flags
    const cpAt = cp.map(([x, z]) => { let m = 1e9, r = 0; for (let i = 0; i < n; i++) { const d = (x - this.x[i]) ** 2 + (z - this.z[i]) ** 2; if (d < m) { m = d; r = i; } } return r; }); cpAt[0] = 0; cpAt.push(n);
    const at = (t) => { const i = Math.floor(t); return cpAt[i] + (cpAt[i + 1] - cpAt[i]) * (t - i); };
    this.ranges = { bridge: [], tunnel: [] };
    for (const [key, list] of [['bridge', map.bridges], ['tunnel', map.tunnels]]) for (const [a, b] of list) {
      const i0 = Math.round(at(a)), i1 = Math.round(at(b)); this.ranges[key].push([i0, i1]);
      for (let i = i0; i <= i1; i++) this[key][i % n] = key === 'bridge' ? Math.min(smooth(i0, i0 + 5, i), smooth(i1, i1 - 5, i)) : 1;
    }
  }
  // right-hand unit vector at sample i is (-tz, tx)
  point(i, lat, out = {}) { i = ((i % this.n) + this.n) % this.n; out.x = this.x[i] - this.tz[i] * lat; out.z = this.z[i] + this.tx[i] * lat; out.y = this.y[i] - lat * this.bank[i]; return out; }
  at(s, lat, out = {}) {
    s = ((s % this.length) + this.length) % this.length; const f = s / this.ds, i = Math.floor(f) % this.n, j = (i + 1) % this.n, t = f - Math.floor(f);
    const m = (a) => a[i] + (a[j] - a[i]) * t, tx = m(this.tx), tz = m(this.tz), l = Math.hypot(tx, tz);
    out.tx = tx / l; out.tz = tz / l; out.x = m(this.x) - out.tz * lat; out.z = m(this.z) + out.tx * lat; out.bank = m(this.bank); out.y = m(this.y) - lat * out.bank; out.slope = m(this.slope); out.k = m(this.k); out.i = i; return out;
  }
  project(x, z, hint, out = {}) {
    const n = this.n; let best = 1e12, bi = 0;
    const scan = (i) => { const d = (x - this.x[i]) ** 2 + (z - this.z[i]) ** 2; if (d < best) { best = d; bi = i; } };
    if (hint == null) for (let i = 0; i < n; i++) scan(i); else for (let j = -8; j <= 8; j++) scan((hint + j + n) % n);
    const dx = x - this.x[bi], dz = z - this.z[bi], along = dx * this.tx[bi] + dz * this.tz[bi];
    out.i = bi; out.s = bi * this.ds + along; this.at(out.s, 0, out); out.lat = -(x - out.x) * out.tz + (z - out.z) * out.tx; out.y -= out.lat * out.bank; out.i = bi; return out;
  }
}
