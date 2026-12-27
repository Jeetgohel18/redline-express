// Race simulation: bus handling, rivals, traffic, contact, laps and positions.
// It never touches the DOM, so it can be stepped headless for testing.
import * as THREE from 'three';
import { clamp, lerp, rng } from './textures.js';
import { buildBus, buildCar } from './bus.js';

const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const G = 9.8;

export class Bus {
  constructor(spec, color, opts) {
    Object.assign(this, { spec, name: opts.name, player: !!opts.player, model: buildBus(spec, color, opts), ups: opts.ups || {}, skill: opts.skill || 1, base: opts.skill || 1, color });
    const u = this.ups; this.top = spec.top * (1 + .025 * (u.engine || 0)); this.accel = spec.accel * (1 + .07 * (u.engine || 0)); this.grip = spec.grip * (1 + .05 * (u.tyres || 0)); this.tank = 1 + .22 * (u.nitro || 0);
    this.t = {}; this.in = { steer: 0, gas: 0, brake: 0, hand: false, nitro: false };
  }
  place(track, s, lat) {
    const p = track.at(s, lat); Object.assign(this, { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(p.tx, p.tz), vx: 0, vz: 0, vy: 0, yawV: 0, steer: 0, vf: 0, vl: 0, prog: s, nitro: .5 * this.tank, drift: false, driftT: 0, slip: 0, air: false, roll: 0, rollV: 0, pitch: 0, pitchV: 0, spin: 0, finished: 0, out: false, lap: 1, lapStart: 0, laps: [], stuck: 0, boosting: false, draft: 0, hit: 0, wrong: 0, off: false });
    track.project(this.x, this.z, null, this.t); this.lastS = this.t.s;
  }
  step(dt, track, ev) {
    const i = this.in, t = this.t, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let vf = this.vx * fx + this.vz * fz, vl = this.vx * -fz + this.vz * fx; const v = Math.abs(vf);
    this.steer = damp(this.steer, i.steer, Math.abs(i.steer) > Math.abs(this.steer) ? 7 : 11, dt);
    // engine, brakes, nitro
    this.boosting = i.nitro && this.nitro > 0 && vf > 6 && !this.air; if (this.boosting) { this.nitro = Math.max(0, this.nitro - dt * .27); } else this.nitro = Math.min(this.tank, this.nitro + dt * .012);
    let top = this.top * this.skill * (1 + this.draft * .06), acc = this.accel * Math.min(1, this.skill) * (1 + this.draft * .25); if (this.boosting) { top *= 1.24 * (.97 + .03 * this.spec.boost); acc += 11 * this.spec.boost; }
    let a = 0; if (!this.air) {
      if (i.gas) a += vf < top ? acc * i.gas * (1 - Math.max(0, vf / top) ** 2.2) + (vf < 12 ? 2.5 : 0) : -(vf - top) * .9; else a -= Math.sign(vf) * Math.min(v / dt, 1.6 + v * .035);
      if (i.brake) a -= vf > .5 ? 21 * i.brake : vf > -9 ? 7 * i.brake : 0;
      if (i.hand) a -= Math.sign(vf) * Math.min(v / dt, 4.5);
      this.off = Math.abs(t.lat) > track.hw + .3; if (this.off && v > 20) a -= (v - 20) * .55 * Math.sign(vf);
      a -= G * .45 * t.slope * Math.cos(wrap(this.yaw - Math.atan2(t.tx, t.tz)));
    }
    vf += a * dt;
    // steering: tight at low speed, limited by tyre grip at high speed; handbrake or brake+steer breaks the rear loose
    const wantDrift = (i.hand || (i.brake > .5 && i.gas > .2)) && Math.abs(i.steer) > .25 && v > 17; if (wantDrift && !this.drift) { this.drift = true; }
    const slip = Math.atan2(vl, Math.max(4, Math.abs(vf))); if (this.drift && ((!i.hand && Math.abs(slip) < .07 && this.driftT > .35) || v < 12 || this.air)) { this.drift = false; }
    const limit = Math.min(v / 10.5, (this.grip * (this.drift ? 1.45 : 1)) / Math.max(v, 6)); let yr = -this.steer * limit * Math.sign(vf || 1);
    if (this.drift) yr *= clamp(1.15 - Math.max(0, Math.abs(slip) - .42) * 3 * (Math.sign(slip) === -Math.sign(this.steer) ? 1 : 0), .15, 1.15);
    if (!this.air) this.yawV = damp(this.yawV, yr, this.drift ? 5 : 8, dt); this.yaw = wrap(this.yaw + this.yawV * dt);
    const k = this.air ? 0 : this.drift ? 1.9 : 6.8, vl2 = vl * Math.exp(-k * dt); if (!this.air) vf += Math.sign(vf) * Math.abs(vl - vl2) * (this.drift ? .36 : .2); vl = vl2;
    this.vx = fx * vf - fz * vl; this.vz = fz * vf + fx * vl; this.vf = vf; this.vl = vl; this.slip = slip;
    if (this.drift) { this.driftT += dt; this.nitro = Math.min(this.tank, this.nitro + dt * Math.min(.3, Math.abs(slip) * .75)); } else { if (this.driftT > .8) ev?.('drift', this, this.driftT); this.driftT = 0; }
    this.x += this.vx * dt; this.z += this.vz * dt;
    // where are we on the route
    track.project(this.x, this.z, t.i, t); let ds = t.s - this.lastS; if (ds > track.length / 2) ds -= track.length; if (ds < -track.length / 2) ds += track.length; this.prog += ds; this.lastS = t.s;
    const rel = wrap(this.yaw - Math.atan2(t.tx, t.tz)), half = Math.abs(Math.sin(rel)) * this.spec.L * .42, lim = track.wall - this.spec.W / 2 - half - .3;
    if (Math.abs(t.lat) > lim) {
      const s = Math.sign(t.lat), nx = -t.tz * s, nz = t.tx * s, vn = this.vx * nx + this.vz * nz, over = Math.abs(t.lat) - lim; this.x -= nx * over; this.z -= nz * over; t.lat = s * lim;
      if (vn > 0) { this.vx -= nx * vn * 1.25; this.vz -= nz * vn * 1.25; const f = 1 - clamp(vn * .012, .002, .3); this.vx *= f; this.vz *= f; const ahead = Math.cos(rel) >= 0 ? 0 : Math.PI, fix = wrap(rel - ahead); this.yaw -= fix * Math.min(1, dt * 5); if (vn > 1.2) { this.hit = Math.min(1, vn / 16); if (vn > 4) { this.drift = false; this.rollV += s * -vn * .02; } ev?.('wall', this, vn, s); } }
    }
    // ride height, crests and landings
    const gy = t.y; if (this.air) { this.vy -= G * 1.7 * dt; this.y += this.vy * dt; if (this.y <= gy) { ev?.('land', this, -this.vy); this.pitchV += this.vy * .02; this.y = gy; this.air = false; this.vy = 0; } }
    else { const rate = (gy - this.y) / dt, sl = v * t.slope * Math.cos(rel); if (this.vy - G * 1.7 * dt > sl + 2.2 && v > 30) { this.air = true; this.y += this.vy * dt; } else { this.y = gy; this.vy = damp(this.vy, clamp(rate, -20, 20), 12, dt); } }
    // body lean: a tall bus on soft springs
    const tall = this.spec.H / 3.1, latA = this.yawV * vf + (this.drift ? vl * 1.2 : 0); this.rollV += ((clamp(latA * .0052 * tall, -.17, .17) - this.roll) * 46 - this.rollV * 7) * dt; this.roll += this.rollV * dt;
    this.pitchV += ((clamp(-a * .0032, -.05, .06) - this.pitch) * 60 - this.pitchV * 8) * dt; this.pitch += this.pitchV * dt;
    this.spin += vf * dt / .5; this.hit = Math.max(0, this.hit - dt * 2.5);
    this.wrong = Math.cos(rel) < -.2 && vf > 3 ? this.wrong + dt : 0;
  }
  // someone else's bus: predict from its last known state and ease out the error
  mirror(dt, track) {
    const n = this.net; if (!n) return; const age = (performance.now() - n.at) / 1000 + .05, e = Math.min(age, .4), live = age < 1, px = n.x + n.vx * e, pz = n.z + n.vz * e, far = Math.hypot(px - this.x, pz - this.z) > 22, k = far ? 1 : 1 - Math.exp(-10 * dt);
    this.vx = live ? n.vx : 0; this.vz = live ? n.vz : 0; if (!far && live) { this.x += this.vx * dt; this.z += this.vz * dt; } this.x += (px - this.x) * k; this.z += (pz - this.z) * k; this.yawV = live ? n.yawV : 0; this.yaw = wrap(this.yaw + wrap(n.yaw + n.yawV * e - this.yaw) * k);
    track.project(this.x, this.z, far ? null : this.t.i, this.t); this.lastS = this.t.s; this.y = this.t.y; this.prog = n.prog + Math.hypot(n.vx, n.vz) * (live ? e : 0); const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw); this.vf = this.vx * fx + this.vz * fz; this.vl = this.vx * -fz + this.vz * fx; this.slip = Math.atan2(this.vl, Math.max(4, Math.abs(this.vf)));
    this.steer = damp(this.steer, n.steer, 10, dt); const f = live ? n.f : 0; this.in.gas = f & 1; this.in.brake = f & 2 ? 1 : 0; this.in.hand = !!(f & 4); this.drift = !!(f & 8); this.boosting = !!(f & 16); this.roll = damp(this.roll, clamp(this.yawV * this.vf * .0052, -.17, .17), 6, dt); this.spin += this.vf * dt / .5; this.hit = Math.max(0, this.hit - dt * 2.5);
  }
  sync(track) {
    const m = this.model, g = m.group, t = this.t, rel = this.yaw - Math.atan2(t.tx, t.tz), c = Math.cos(rel), s = Math.sin(rel), sl = this.air ? 0 : t.slope, bk = t.bank;
    // yaw>0 turns left; road falls to the right by `bank`
    const pitch = -Math.atan(sl * c + bk * s), roll = Math.atan(bk * c - sl * s); g.position.set(this.x, this.y + .02, this.z); g.rotation.set(pitch, this.yaw, roll, 'YXZ');
    m.body.rotation.set(this.pitch, 0, this.roll); for (const w of m.wheels) { w.w.rotation.x = this.spin; if (w.front) w.st.rotation.y = -this.steer * .42; }
    const br = this.in.brake > .1 || this.in.hand; m.tails.material.emissiveIntensity = br ? 4 : .8; for (const f of m.flames) { f.visible = this.boosting; if (f.visible) f.scale.set(1, 1, .7 + Math.random() * .6); }
  }
}

export class Race {
  constructor({ scene, track, world, player, rivals, mode, laps, traffic, night, seed = 1, on, order, online = false }) {
    Object.assign(this, { scene, track, world, mode, laps, on: on || (() => {}) }); this.rand = rng(seed); this.time = 0; this.state = 'grid'; this.count = 3.6; this.buses = order || [...rivals, player]; this.online = online; this.clock = 0; this.held = online; this.player = player; this.cars = []; this.knock = 45; this.gasAt = null; this.traffic = traffic;
    this.buses.forEach((b, i) => { b.place(track, -14 - i * 7.8, (i % 2 ? 1 : -1) * 4.4); b.line = (this.rand() - .5) * 5; b.mood = this.rand() * 9; b.react = this.rand() * .35; b.nitroAt = 6 + this.rand() * 14; b.sync(track); scene.add(b.model.group); });
    if (traffic) { const cols = [0xe8e8e4, 0x9aa1a8, 0x23262b, 0xa8261f, 0x27518c, 0x3f6d55, 0xd8b54a]; for (let i = 0; i < 12; i++) { const c = buildCar(i, cols[i % 7]); c.dir = i % 3 === 0 ? -1 : 1; c.s = track.length * (i + 1.2) / 13.5; c.lane = c.dir > 0 ? (i % 2 ? 8 : 3) : -8; c.v = c.dir > 0 ? 17 + this.rand() * 6 : 15; c.seen = 0; this.cars.push(c); scene.add(c.group); } }
    this.order();
  }
  order() { this.rank = [...this.buses].sort((a, b) => (a.out - b.out) || ((a.finished || 1e9) - (b.finished || 1e9)) || (b.prog - a.prog)); this.rank.forEach((b, i) => { b.pos = i + 1; }); }
  drive(b, dt, auto) { // computer driver: aim at a point ahead, brake for the tightest bend in reach
    const tr = this.track, t = b.t, v = Math.max(5, b.vf), look = 11 + v * .42, p = tr.at(t.s + look, 0), i = b.in; let far = 0; for (let d = 1; d < 5; d++) far += tr.at(t.s + look + d * 12, 0, {}).k;
    let lat = clamp(b.line + far / 4 * 380, -tr.hw + 4, tr.hw - 4);
    let slow = 1e9; for (const o of this.buses) if (o !== b && !o.out) { const gap = o.prog - b.prog; if (gap > 0 && gap < 12 + v * .5 && Math.abs(o.t.lat - t.lat) < 3.4 && b.vf > o.vf - 1.5) { lat = o.t.lat + (o.t.lat > 0 ? -1 : 1) * 5; if (gap < 13) slow = Math.max(8, o.vf - 1); } }
    for (const c of this.cars) if (!c.fly) { let gap = c.s - t.s; if (gap < -tr.length / 2) gap += tr.length; if (gap > 0 && gap < 22 + v * 1.1 && Math.abs(c.lane - lat) < 3.6) lat = c.lane + (c.lane > 0 ? -1 : 1) * 4.8; }
    lat = clamp(lat, -tr.hw + 2, tr.hw - 2); b.aim = damp(b.aim ?? t.lat, lat, 2.4, dt); tr.at(t.s + look, b.aim, p); const err = wrap(Math.atan2(p.x - b.x, p.z - b.z) - b.yaw);
    i.steer = clamp(-err * 3.4, -1, 1); let want = 1e9; const g = b.grip * .8 * (auto ? .9 : Math.min(1.05, b.skill * b.skill)); for (let d = 0; d < 110; d += 8) { const k = Math.abs(tr.at(t.s + d, 0, p).k); if (k > .002) want = Math.min(want, Math.sqrt(g / k + 2 * 13 * Math.max(0, d - 6))); }
    want = Math.min(want, slow, auto ? 34 : 1e9); i.gas = b.vf < want ? 1 : 0; i.brake = b.vf > want + 2.5 ? clamp((b.vf - want) / 8) : 0; i.hand = false;
    b.nitroAt -= dt; i.nitro = !auto && b.nitro > .12 && b.nitroAt < 0 && Math.abs(far) < .012 && want > 200; if (b.nitroAt < -2) b.nitroAt = 7 + this.rand() * 9;
    if (Math.abs(b.vf) < 2 && i.gas) b.stuck += dt; else b.stuck = 0; if (b.stuck > 2.5) { const s = t.s; tr.at(s, 0, p); b.x = p.x; b.z = p.z; b.yaw = Math.atan2(p.tx, p.tz); b.vx = b.vz = 0; b.stuck = 0; }
  }
  reset(b) { const p = this.track.at(b.t.s, clamp(b.t.lat, -6, 6)); b.x = p.x; b.z = p.z; b.y = p.y; b.yaw = Math.atan2(p.tx, p.tz); b.vx = b.vz = b.yawV = 0; b.air = b.drift = false; }
  step(dt) {
    const tr = this.track, P = this.player;
    if (this.online) { for (const b of this.buses) if (b.remote && !b.out) b.mirror(dt, tr); if (this.held) return; this.clock += dt; }
    if (this.state === 'grid') { const c0 = Math.ceil(this.count - .6); this.count = this.online ? 3.6 - this.clock : this.count - dt; const c1 = Math.ceil(this.count - .6); if (P.in.gas && this.gasAt == null) this.gasAt = this.count; if (!P.in.gas) this.gasAt = null; if (c1 !== c0 && c1 >= 0 && c1 <= 3) this.on('count', null, c1);
      if (this.count <= .0) { this.state = 'race'; this.on('go'); if (this.gasAt != null && this.gasAt < .55) { P.vx = Math.sin(P.yaw) * 15; P.vz = Math.cos(P.yaw) * 15; P.nitro = Math.min(P.tank, P.nitro + .25); this.on('start', P); } } this.cars.forEach((c) => this.stepCar(c, 0)); return; }
    this.time = this.online ? this.clock - 3.6 : this.time + dt;
    for (const b of this.buses) {
      if (b.out) { b.vx *= 1 - dt; b.vz *= 1 - dt; continue; }
      if (b.remote) { b.lap = clamp(Math.floor(b.prog / tr.length) + 1, 1, this.laps); continue; }
      if (!b.player || b.finished || b.autopilot) this.drive(b, dt, !!b.finished);
      if (!b.player && !b.finished) { const gap = b.prog - P.prog; b.skill = b.base * clamp(1 - gap / (gap > 0 ? 1100 : 3200), .84, 1.05) * (1 + .035 * Math.sin(this.time * .13 + b.mood) + .02 * Math.sin(this.time * .31 + b.mood * 2)); }
      b.draft = 0; if (b.vf > 30) for (const o of this.buses) if (o !== b && !o.out) { const gap = o.prog - b.prog; if (gap > 8 && gap < 34 && Math.abs(o.t.lat - b.t.lat) < 2) b.draft = 1 - (gap - 8) / 30; }
      b.step(dt, tr, this.on);
      const lap = Math.floor(b.prog / tr.length) + 1; if (lap > b.lap && !b.finished) { const lt = this.time - b.lapStart; b.laps.push(lt); b.lapStart = this.time; b.lap = lap; if (this.mode !== 'knockout' && lap > this.laps) { b.finished = this.time; b.lap = this.laps; } this.on(b.finished ? 'finish' : 'lap', b, lt); }
    }
    this.contacts(dt); this.cars.forEach((c) => this.stepCar(c, dt)); this.order();
    if (this.mode === 'knockout' && this.state === 'race') { this.knock -= dt; if (this.knock <= 0) { const alive = this.rank.filter((b) => !b.out), l = alive.at(-1); this.knock = 25; l.out = true; l.outAt = this.time; l.place$ = alive.length; this.order(); this.on('out', l, alive.length); if (l !== P) { this.scene.remove(l.model.group); } if (alive.length === 2 || l === P) { const w = alive[0]; if (l !== P) w.finished = this.time; this.state = 'done'; this.on('finish', P); } } }
    if (P.finished) this.state = 'done';
  }
  contacts() {
    const B = this.buses, R = 1.38;
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) { const a = B[i], b = B[j]; if (a.out || b.out || a.gone || b.gone || (a.remote && b.remote)) continue; const dx = b.x - a.x, dz = b.z - a.z; if (dx * dx + dz * dz > 200 || Math.abs(a.y - b.y) > 4) continue; let best = 0, bn; 
      for (const p of [-1, -.33, .33, 1]) for (const q of [-1, -.33, .33, 1]) { const la = a.spec.L / 2 - R, lb = b.spec.L / 2 - R, x = dx + Math.sin(b.yaw) * lb * q - Math.sin(a.yaw) * la * p, z = dz + Math.cos(b.yaw) * lb * q - Math.cos(a.yaw) * la * p, d = Math.hypot(x, z) || .01, o = 2 * R - d; if (o > best) { best = o; bn = [x / d, z / d, p]; } }
      if (!best) continue; const [nx, nz, p] = bn, ma = a.spec.mass, mb = b.spec.mass, wa = mb / (ma + mb), wb = 1 - wa; if (!a.remote) { a.x -= nx * best * wa; a.z -= nz * best * wa; } if (!b.remote) { b.x += nx * best * wb; b.z += nz * best * wb; } // each player's own machine moves their own bus
      const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz; if (rv < 0) { const J = -rv * 1.3; if (!a.remote) { a.vx -= nx * J * wa; a.vz -= nz * J * wa; } if (!b.remote) { b.vx += nx * J * wb; b.vz += nz * J * wb; } const side = nx * -Math.cos(a.yaw) + nz * Math.sin(a.yaw); a.yawV += side * p * clamp(J * .015, 0, .12); b.rollV += clamp(J * .03, 0, .4) * Math.sign(side); a.rollV -= clamp(J * .03, 0, .4) * Math.sign(side); if (-rv > 1.5) this.on('bump', a.player ? a : b, -rv, a.player || b.player, (a.x + b.x) / 2, (a.z + b.z) / 2); } }
  }
  stepCar(c, dt) {
    const tr = this.track, g = c.group;
    if (c.fly) { c.fly += dt; c.vy -= 18 * dt; g.position.x += c.vx * dt; g.position.z += c.vz * dt; g.position.y += c.vy * dt; tr.project(g.position.x, g.position.z, null, c.p); if (g.position.y < c.p.y && Math.abs(c.p.lat) < tr.wall + 4) { g.position.y = c.p.y; c.vy = Math.abs(c.vy) * .35; c.vx *= .7; c.vz *= .7; c.w *= .6; } g.rotation.x += c.w * dt; g.rotation.z += c.w * .7 * dt; if (c.fly > 4) { c.fly = 0; c.s = this.player.t.s + 380 + this.rand() * 500; c.seen = 0; g.rotation.set(0, 0, 0); } return; }
    let ahead = false; for (const o of this.cars) if (o !== c && !o.fly && o.lane === c.lane) { let d = (o.s - c.s) * c.dir; if (d < -tr.length / 2) d += tr.length; if (d > 0 && d < 16) ahead = true; }
    c.s = (c.s + c.dir * c.v * (ahead ? .7 : 1) * dt + tr.length) % tr.length; const p = tr.at(c.s, c.lane, c.p ||= {}); g.position.set(p.x, p.y + .02, p.z); g.rotation.set(-Math.atan(p.slope) * c.dir, Math.atan2(p.tx, p.tz) + (c.dir < 0 ? Math.PI : 0), Math.atan(p.bank) * c.dir, 'YXZ'); c.seen = Math.max(0, c.seen - dt);
    for (const b of this.buses) { if (b.out) continue; const dx = p.x - b.x, dz = p.z - b.z; if (dx * dx + dz * dz > 170) continue; const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), f = dx * fx + dz * fz, l = dx * -fz + dz * fx, ox = (c.L + b.spec.L) / 2 - Math.abs(f), oz = (c.W + b.spec.W) / 2 - Math.abs(l);
      if (ox > 0 && oz > 0) { const cv = c.dir * c.v, rx = b.vx - p.tx * cv, rz = b.vz - p.tz * cv, rel = Math.hypot(rx, rz); c.fly = .001; const s = Math.sign(l) || 1; c.vx = b.vx * .95 + -fz * s * rel * .28; c.vz = b.vz * .95 + fx * s * rel * .28; c.vy = 3 + rel * .16; c.w = (this.rand() < .5 ? -1 : 1) * (2 + rel * .12); const k = 1 - clamp(rel * .0042, .02, .2); b.vx *= k; b.vz *= k; b.hit = clamp(rel / 45); this.on('smash', b, rel, p.x, p.y, p.z); break; }
      else if (b.player && c.seen <= 0 && ox > 0 && oz > -1.5 && b.vf > 32) { c.seen = 3; b.nitro = Math.min(b.tank, b.nitro + .12); this.on('near', b); } }
  }
  dispose() { for (const b of this.buses) { this.scene.remove(b.model.group); b.model.dispose(); } for (const c of this.cars) this.scene.remove(c.group); }
}
