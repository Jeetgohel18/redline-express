// Buses and traffic, modelled in code. A side profile is extruded for the body, then
// painted panels (windows, doors, livery, route board) are laid over each face.
import * as THREE from 'three';
import * as T from './textures.js';
import { part, box, merge } from './world.js';

const FONT = '"Barlow Condensed","Arial Narrow",sans-serif', hex = (c) => '#' + new THREE.Color(c).getHexString();
const shade = (c, k) => { const o = new THREE.Color(c); k < 0 ? o.multiplyScalar(1 + k) : o.lerp(new THREE.Color(1, 1, 1), k); return '#' + o.getHexString(); };
const lum = (c) => { const o = new THREE.Color(c); return o.r * .3 + o.g * .59 + o.b * .11; };

// nose and tail as [distance back from the end, height]
const FRONT = {
  city: (H) => [[.04, .34], [-.04, .7], [-.05, 1.1], [.04, 1.7], [.17, H - .42], [.27, H - .16], [.44, H - .04], [.75, H]],
  school: (H) => [[0, .4], [0, 1.45], [.18, 1.62], [1.55, 1.82], [1.62, 1.9], [1.95, H - .3], [2.25, H]],
  double: (H) => [[.04, .34], [-.05, 1.0], [.0, 1.8], [.08, 2.7], [.18, 3.5], [.32, H - .28], [.5, H - .08], [.85, H]],
  coach: (H) => [[.12, .32], [-.04, .7], [-.02, 1.1], [.16, 1.6], [.46, 2.25], [.78, H - .6], [1.08, H - .24], [1.5, H - .06], [2.1, H]],
  racer: (H) => [[.06, .22], [-.06, .55], [.02, .9], [.3, 1.2], [.75, 1.75], [1.15, H - .5], [1.55, H - .18], [2.05, H - .03], [2.7, H]],
};
const REAR = { racer: (H) => [[1.0, H], [.35, H - .3], [0, 1.3], [.15, .5], [.5, .32]] };
const rearOf = (id, H) => (REAR[id] || (() => [[.5, H], [.2, H - .06], [.05, H - .22], [0, H - .5], [0, .7], [.12, .42]]))(H);

const matCache = {};
const M = (k, f) => matCache[k] ||= f();
export const tail = new THREE.MeshStandardMaterial({ color: 0x7a0806, emissive: 0xff1408, emissiveIntensity: .9, roughness: .3 });

function panel(w, h, px, draw, rough = .28, relief) {
  const W = Math.round(w * px), H = Math.round(h * px), mk = (layer, bg) => { const [c, g] = T.canvas(W, H); g.fillStyle = bg; g.fillRect(0, 0, W, H); g.scale(px, px); draw(g, layer, w, h); return c; };
  const orm = T.tex(mk('rough', `rgb(0,${rough * 255 | 0},40)`), { repeat: false, srgb: false });
  let normal = null; if (relief && px > 80) { const k = px / 2, a = Math.round(w * k), b = Math.round(h * k), [c, g] = T.canvas(a, b); g.fillStyle = '#c0c0c0'; g.fillRect(0, 0, a, b); g.scale(k, k); relief(g, w, h); const d = g.getImageData(0, 0, a, b).data, f = new Float32Array(a * b); for (let i = 0; i < f.length; i++) f[i] = d[i * 4] / 255; normal = T.normalFrom(f, a, 1.5, b); normal.wrapS = normal.wrapT = THREE.ClampToEdgeWrapping; }
  return new THREE.MeshPhysicalMaterial({ normalMap: normal, clearcoat: .85, clearcoatRoughness: .1, map: T.tex(mk('color', '#000'), { repeat: false }), roughnessMap: orm, metalnessMap: orm, emissiveMap: T.tex(mk('glow', '#000'), { repeat: false }), emissive: 0xffffff, emissiveIntensity: 1, metalness: 1, roughness: 1 });
}
const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };

export function buildBus(spec, color, { night = false } = {}) {
  const { id, L, W, H, axles, number } = spec, g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const hl = L / 2, b = .17, R = .52, paint = hex(color), dark = lum(color) < .4, ink = dark ? '#ffffff' : '#16181c', light = dark ? shade(color, .82) : '#ffffff';
  const F = FRONT[id](H), B = rearOf(id, H), low = id === 'racer' ? .24 : .34;
  // profile in (z, y)
  const s = new THREE.Shape(); s.moveTo(-hl + B.at(-1)[0] + b, B.at(-1)[1] + b);
  for (const a of axles) { s.lineTo(a - R - .16, low + b); s.absarc(a, .5, R + .16, Math.PI, 0, true); s.lineTo(a + R + .16, low + b); }
  // pull each point in along its own normal, so the bevel grows back to the true outline
  const pull = (P, sg) => P.forEach(([d, y], i) => { const [d0, y0] = P[Math.max(0, i - 1)], [d1, y1] = P[Math.min(P.length - 1, i + 1)], l = Math.hypot(d1 - d0, y1 - y0) || 1, end = y > H - .02; s.lineTo(sg * (hl - d - b * (end ? .2 : Math.abs(y1 - y0) / l)), Math.max(low + b, y - b * (end ? 1 : (d1 - d0) / l * Math.sign(y1 - y0)))); }); pull(F, 1); pull(B, -1);
  const ex = new THREE.ExtrudeGeometry(s, { depth: W - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 5, curveSegments: 10 }); ex.rotateY(-Math.PI / 2).translate(W / 2 - b, 0, 0); // shape x -> +z, depth -> -x
  const paintMat = new THREE.MeshPhysicalMaterial({ color, roughness: .34, metalness: .15, clearcoat: 1, clearcoatRoughness: .12 }); const shell = new THREE.Mesh(ex, paintMat); shell.castShadow = shell.receiveShadow = true; body.add(shell);

  // window bands: [y0, y1]
  const decks = id === 'double' ? [[1.28, 2.18], [2.95, 3.82]] : id === 'coach' ? [[1.62, H - .42]] : id === 'racer' ? [[1.35, H - .4]] : [[1.38, H - .52]];
  const cabin = id === 'school' ? hl - 2.35 : id === 'racer' ? hl - 1.5 : hl - .7, r = T.rng(number.charCodeAt(0) * 31 + L * 10);
  const people = Array.from({ length: 60 }, () => [r(), r(), r()]);
  const side = (doors) => (c, layer, w, h) => {
    // c uses metres; X(z) flips so writing reads properly from both sides
    const X = (z) => (doors ? hl - z : z + hl), Y = (y) => h - y, seg = (z0, z1, y0, y1, rad = 0) => { const a = Math.min(X(z0), X(z1)); rad ? rr(c, a, Y(y1), Math.abs(z1 - z0), y1 - y0, rad) : c.fillRect(a, Y(y1), Math.abs(z1 - z0), y1 - y0); };
    if (layer === 'color') {
      c.fillStyle = paint; c.fillRect(0, 0, w, h);
      if (id === 'city') { c.fillStyle = light; seg(-hl, hl, 1.05, 1.14); c.fillStyle = shade(color, -.45); seg(-hl, hl, 0, .62); }
      if (id === 'school') { c.fillStyle = '#16181c'; for (const y of [.62, 1.0, 1.26]) seg(-hl, hl, y, y + .07); }
      if (id === 'double') { c.fillStyle = light; seg(-hl, hl, 2.4, 2.62); c.fillStyle = shade(color, -.5); seg(-hl, hl, 0, .55); }
      if (id === 'coach') { for (const [o, a] of [[0, light], [.9, shade(color, .45)], [1.6, shade(color, -.35)]]) { c.fillStyle = a; c.beginPath(); c.moveTo(X(-hl), Y(.2)); c.lineTo(X(-hl + 1.2), Y(.2)); c.bezierCurveTo(X(-1 + o), Y(.3), X(o), Y(1.3), X(hl), Y(1.42)); c.lineTo(X(hl), Y(1.3)); c.bezierCurveTo(X(.8 + o), Y(1.1), X(0 + o), Y(.1), X(-hl), Y(-.6)); c.fill(); } }
      if (id === 'racer') { c.fillStyle = '#e3211c'; for (const o of [0, .9, 1.45]) { c.beginPath(); const k = o ? .22 : .6; c.moveTo(X(-1.2 - o), Y(0)); c.lineTo(X(-1.2 - o - k), Y(0)); c.lineTo(X(.6 - o - k), Y(h)); c.lineTo(X(.6 - o), Y(h)); c.fill(); } c.fillStyle = '#e3211c'; seg(-hl, hl, .36, .46); }
      c.strokeStyle = 'rgba(0,0,0,.28)'; c.lineWidth = .014; for (let z = -hl + 1.4; z < hl - 1; z += 1.45) { c.beginPath(); c.moveTo(X(z), Y(.35)); c.lineTo(X(z), Y(decks[0][0] - .05)); c.stroke(); } for (let z = -hl + .6; z < -hl + 2; z += .13) { c.beginPath(); c.moveTo(X(z), Y(.72)); c.lineTo(X(z), Y(.98)); c.stroke(); }
      const gr = c.createLinearGradient(0, Y(.95), 0, Y(.3)); gr.addColorStop(0, 'rgba(70,56,40,0)'); gr.addColorStop(1, 'rgba(70,56,40,.42)'); c.fillStyle = gr; c.fillRect(0, Y(.95), w, .95);
    }
    decks.forEach(([y0, y1], di) => {
      const z1 = id === 'double' && di ? hl - .42 : cabin; c.fillStyle = layer === 'color' ? '#0b0e13' : layer === 'rough' ? 'rgb(0,14,190)' : '#000'; seg(-hl + .55, z1, y0, y1, .12);
      const cnt = Math.round((z1 + hl - .55) / 1.45), st = (z1 + hl - .55) / cnt;
      for (let i = 0; i < cnt; i++) { const a = -hl + .55 + i * st + .05, e = a + st - .1;
        if (layer === 'color') { const q = c.createLinearGradient(0, Y(y1), 0, Y(y0)); q.addColorStop(0, '#33424f'); q.addColorStop(.5, '#18212b'); q.addColorStop(1, '#0d1218'); c.fillStyle = q; seg(a, e, y0 + .05, y1 - .05, .07); }
        if (layer === 'glow') { c.fillStyle = night ? 'rgba(255,214,150,.6)' : 'rgba(255,220,170,.06)'; seg(a, e, y0 + .05, y1 - .05, .07); }
        const p = people[i + di * 12]; if (p[0] < .72 && layer !== 'rough') { const cx = X(a + st * (.3 + p[1] * .35)), top = y0 + .52; c.fillStyle = layer === 'glow' ? (night ? '#20140c' : '#000') : ['#6d4a38', '#a87b5c', '#41302a', '#c79a78'][p[2] * 4 | 0]; c.beginPath(); c.arc(cx, Y(top), .125, 0, 7); c.fill(); c.fillStyle = layer === 'glow' ? (night ? '#1a0f10' : '#000') : ['#5b2f33', '#2f4960', '#4c5a34', '#6a5628'][p[1] * 4 | 0]; rr(c, cx - .22, Y(top - .13), .44, top - .18 - y0, .1); }
        if (layer === 'color') { c.fillStyle = 'rgba(255,255,255,.07)'; c.beginPath(); c.moveTo(X(a + .1), Y(y1 - .05)); c.lineTo(X(a + .5), Y(y1 - .05)); c.lineTo(X(a + .25), Y(y0 + .05)); c.lineTo(X(a), Y(y0 + .05)); c.fill(); } }
    });
    if (doors && id !== 'racer') { const dz = id === 'school' ? cabin - 1.05 : hl - 1.75, top = decks[0][1]; for (const z of id === 'city' || id === 'double' ? [dz, -.4] : [dz]) { c.fillStyle = layer === 'color' ? '#15181c' : layer === 'rough' ? 'rgb(0,60,0)' : '#000'; seg(z - .02, z + 1.17, .4, top, .06); for (const o of [.05, .62]) { c.fillStyle = layer === 'color' ? '#263442' : layer === 'rough' ? 'rgb(0,14,190)' : night ? 'rgba(255,214,150,.45)' : '#000'; seg(z + o, z + o + .48, .52, top - .08, .05); } } }
    if (layer === 'color') {
      c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle';
      const word = { city: 'Metro line', school: 'School bus', double: 'Top deck tours', coach: 'Grand Tourer', racer: 'Redline GT' }[id], y = { city: .84, school: 1.13, double: 2.51, coach: 1.0, racer: .9 }[id], fs = { city: .27, school: .2, double: .21, coach: .5, racer: .52 }[id];
      if (id === 'double') c.fillStyle = dark ? paint : '#16181c'; c.font = `italic 700 ${fs}px ${FONT}`; c.fillText(word, X({ city: 1.55, coach: .9, racer: 1.0 }[id] ?? -.2), Y(y));
      const nz = axles[0] + (axles.length > 2 ? 2.6 : 1.55); c.fillStyle = '#fff'; c.beginPath(); c.arc(X(nz), Y(.86), .36, 0, 7); if (id !== 'school') { c.fill(); c.fillStyle = '#16181c'; c.font = `800 ${number.length > 2 ? .36 : .5}px ${FONT}`; c.fillText(number, X(nz), Y(.84)); }
    }
  };
  // pressed panels, sunk windows, seams and rivets
  const relief = (flip) => (c, w, h) => { const X = (z) => (flip ? hl - z : z + hl), Y = (y) => h - y; for (const [y0, y1] of decks) { const a = Math.min(X(-hl + .55), X(cabin)); c.fillStyle = '#e8e8e8'; rr(c, a - .05, Y(y1) - .05, cabin + hl - .45, y1 - y0 + .1, .14); c.fillStyle = '#707070'; rr(c, a, Y(y1), cabin + hl - .55, y1 - y0, .12); } c.fillStyle = '#505050'; for (let z = -hl + 1.4; z < hl - 1; z += 1.45) c.fillRect(X(z) - .012, Y(decks[0][0] - .05), .024, decks[0][0] - .4); c.fillRect(0, Y(.98), w, .02); c.fillStyle = '#ffffff'; for (let x = .2; x < w; x += .16) { c.fillRect(x, Y(1.0) - .035, .022, .022); c.fillRect(x, Y(H - .3), .022, .022); } };
  const sg = new THREE.ShapeGeometry(insetShape(F, B, axles, hl, low, H, R), 10);
  for (const [sx, doors] of [[1, false], [-1, true]]) { // vehicle faces +z, so its right-hand side is -x
    const ge = sg.clone(), p = ge.attributes.position, u = ge.attributes.uv; for (let i = 0; i < p.count; i++) { const z = p.getX(i), y = p.getY(i); u.setXY(i, sx > 0 ? (hl - z) / L : (z + hl) / L, y / H); p.setXYZ(i, sx * (W / 2 + .006), y, z); }
    if (sx > 0) { const ix = ge.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = t; } } ge.computeVertexNormals();
    const flipSide = (c, l, w, h) => side(sx > 0)(c, l, w, h); const m = panel(L, H, quality.px, flipSide, .28, relief(sx > 0)); void doors; const me = new THREE.Mesh(ge, m); m.side = THREE.DoubleSide; me.receiveShadow = true; body.add(me);
  }
  // nose and tail panels follow the profile
  const strip = (pts, sign) => { const pos = [], uv = [], idx = [], x = W / 2 - b * .75; pts.forEach(([d, y], i) => { const [d0, y0] = pts[Math.max(0, i - 1)], [d1, y1] = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(d1 - d0, y1 - y0) || 1, nz = Math.abs(y1 - y0) / l, ny = (d1 - d0) / l * (y1 > y0 ? 1 : -1); for (const k of [-1, 1]) { pos.push(k * sign * x, y + ny * .012, sign * (hl - d + nz * .012)); uv.push((k + 1) / 2, y / H); } if (i) { const a = i * 2 - 2; sign > 0 ? idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) : idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }); const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); ge.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); ge.setIndex(idx); ge.computeVertexNormals(); return ge; };
  const wy = { city: [1.25, H - .68], school: [1.95, H - .38], double: [1.2, 2.3], coach: [1.3, H - .5], racer: [1.12, H - .32] }[id];
  const front = (c, layer, w, h) => { const Y = (y) => h - y, bx = (x, y0, wd, y1, rad = .06) => rr(c, w / 2 + x - wd / 2, Y(y1), wd, y1 - y0, rad), glass = (y0, y1, wd = w - .1) => { c.fillStyle = layer === 'color' ? '#0c1117' : layer === 'rough' ? 'rgb(0,12,200)' : '#000'; bx(0, y0, wd, y1, .14); if (layer === 'color') { const q = c.createLinearGradient(0, Y(y1), 0, Y(y0)); q.addColorStop(0, '#41525f'); q.addColorStop(.6, '#161e26'); c.fillStyle = q; bx(0, y0 + .06, wd - .12, y1 - .06, .1); c.fillStyle = 'rgba(255,255,255,.08)'; c.beginPath(); c.moveTo(.5, Y(y1 - .06)); c.lineTo(1, Y(y1 - .06)); c.lineTo(.7, Y(y0 + .06)); c.lineTo(.2, Y(y0 + .06)); c.fill(); } };
    if (layer === 'color') { c.fillStyle = paint; c.fillRect(0, 0, w, h); if (id === 'city') { c.fillStyle = light; c.fillRect(0, Y(1.14), w, .09); } if (id === 'double') { c.fillStyle = light; c.fillRect(0, Y(2.62), w, .24); } if (id === 'racer') { c.fillStyle = '#e3211c'; c.fillRect(w / 2 - .5, 0, .3, h); c.fillRect(w / 2 + .2, 0, .3, h); } }
    glass(...wy); if (id === 'double') glass(2.85, 3.86);
    const by = { city: [H - .62, H - .28], school: [H - .34, H - .06], double: [2.36, 2.76], coach: [wy[1] - .42, wy[1] - .1], racer: [wy[1] - .34, wy[1] - .06] }[id], label = `${number} ${{ city: 'Finish line', school: 'Express', double: 'Podium', coach: 'Flat out', racer: 'Redline' }[id]}`;
    if (layer !== 'rough') { c.fillStyle = layer === 'color' ? '#0a0a0b' : '#000'; bx(0, by[0], w * .74, by[1], .04); c.fillStyle = layer === 'color' ? '#ffb21e' : night ? '#ffae20' : '#c07a10'; c.font = `700 ${(by[1] - by[0]) * .86}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, w / 2, Y((by[0] + by[1]) / 2 - .015), w * .7); }
    if (layer === 'color') { c.fillStyle = '#121417'; bx(0, id === 'school' ? .75 : .5, w * (id === 'school' ? .55 : .42), id === 'school' ? 1.4 : .78); c.strokeStyle = '#5c6168'; c.lineWidth = .018; for (let y = .56; y < (id === 'school' ? 1.4 : .76); y += .075) { if (id === 'school' && y < .78) continue; c.beginPath(); c.moveTo(w / 2 - w * .2, Y(y)); c.lineTo(w / 2 + w * .2, Y(y)); c.stroke(); } c.fillStyle = '#f2f2ee'; bx(0, .36, .56, .48, .02); c.fillStyle = '#16181c'; c.font = `700 .11px ${FONT}`; c.fillText('RDL ' + number, w / 2, Y(.415)); }
    for (const x of [-1, 1]) { const hx = x * (w / 2 - .36), hy = id === 'school' ? .98 : id === 'racer' ? .74 : .84; c.fillStyle = layer === 'color' ? '#1b1f24' : layer === 'rough' ? 'rgb(0,20,60)' : '#000'; bx(hx, hy - .16, .52, hy + .16, .1); if (layer !== 'rough') { c.fillStyle = layer === 'color' ? '#f4f6f8' : night ? '#fff4dc' : '#d8d2c4'; for (const o of [-.12, .13]) { c.beginPath(); c.arc(w / 2 + hx + o, Y(hy), .1, 0, 7); c.fill(); } c.fillStyle = '#ff9a1e'; bx(hx, hy - .27, .4, hy - .2, .02); } }
  };
  body.add(shadowed(new THREE.Mesh(strip(F, 1), panel(W, H, quality.px, front))));
  const back = (c, layer, w, h) => { const Y = (y) => h - y; if (layer === 'color') { c.fillStyle = paint; c.fillRect(0, 0, w, h); c.fillStyle = '#121417'; rr(c, w / 2 - .7, Y(1.2), 1.4, .6, .05); c.strokeStyle = '#3d434a'; c.lineWidth = .025; for (let y = .66; y < 1.18; y += .09) { c.beginPath(); c.moveTo(w / 2 - .66, Y(y)); c.lineTo(w / 2 + .66, Y(y)); c.stroke(); } }
    c.fillStyle = layer === 'color' ? '#121a22' : layer === 'rough' ? 'rgb(0,14,190)' : night ? 'rgba(255,214,150,.4)' : '#000'; rr(c, .3, Y(H - .5), w - .6, H - .5 - (H > 4 ? 3 : 1.75), .12); if (layer !== 'rough') { c.fillStyle = layer === 'color' ? '#0a0a0b' : '#000'; rr(c, w / 2 - .5, Y(1.62), 1, .34, .04); c.fillStyle = '#ffb21e'; c.font = `800 .34px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(number, w / 2, Y(1.435)); } };
  body.add(shadowed(new THREE.Mesh(strip(B, -1), panel(W, H, quality.px, back)))); 

  // solid trim
  const k = [], blk = 0x17191d, z0 = -hl, wx = W / 2;
  for (const x of [-1, 1]) { const my = id === 'double' ? 2.2 : id === 'school' ? 2.2 : H - .55, mz = id === 'school' ? hl - 1.5 : hl - .05; k.push(part(box(.34, .07, .07), blk, x * (wx + .12), my, mz), part(box(.09, .5, .26), blk, x * (wx + .33), my - .26, mz + .02)); if (id === 'school') k.push(part(box(.5, .05, .05), blk, x * (wx - .1), 1.95, hl - .35)); }
  k.push(part(box(W * .96, .24, .2), id === 'racer' ? 0xe3211c : blk, 0, low + .16, hl + .03), part(box(W * .96, .26, .2), blk, 0, .46, z0 - .03), part(box(W - .3, .3, L - 2.6), 0x0c0d0f, 0, .52, 0));
  if (id === 'city' || id === 'coach') k.push(part(box(1.7, .28, 2.4), 0xd9dbd8, 0, H + .12, -1.6), part(box(1.5, .22, 1.7), 0xc8cbc9, 0, H + .1, 2));
  if (id === 'school') for (const x of [-.95, .95]) k.push(part(box(.2, .14, .14), 0xd7201c, x, H + .02, hl - 2.3), part(box(.2, .14, .14), 0xffa21e, x * .7, H + .02, hl - 2.3));
  if (id === 'racer') { for (const x of [-1, 1]) k.push(part(box(.07, .8, .5), blk, x * .8, H + .3, z0 + .9, -.25), part(box(.06, .5, 1.0), 0xe3211c, x * 1.38, H + .68, z0 + .7)); k.push(part(box(2.8, .07, .85), blk, 0, H + .72, z0 + .7, -.16), part(box(W + .16, .06, .6), blk, 0, .2, hl - .05), part(box(.8, .2, 1.3), blk, 0, H + .08, 1.4)); for (const x of [-1, 1]) k.push(part(box(.1, .22, L * .42), blk, x * (wx + .04), .3, 0)); }
  const ez = z0 - .12, ey = id === 'racer' ? .55 : .42; const ex2 = [-.55, .55]; for (const x of ex2) k.push(part(new THREE.CylinderGeometry(.11, .11, .4, 12).rotateX(Math.PI / 2), 0x9a9fa6, x, ey, ez));
  const trim = new THREE.Mesh(merge(k), M('trim', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .45, metalness: .3 }))); trim.castShadow = true; body.add(trim);
  const tl = []; for (const x of [-1, 1]) tl.push(box(.22, .62, .06).translate(x * (wx - .22), 1.05, z0 + (id === 'racer' ? .06 : .0)), box(.3, .1, .06).translate(x * (wx - .3), H - .3, z0 + (id === 'racer' ? .4 : .02))); const tails = new THREE.Mesh(merge(tl), tail.clone()); body.add(tails);

  // nitro flames, hidden until used
  const flames = ex2.map((x) => { const f = new THREE.Mesh(M('flameG', () => new THREE.ConeGeometry(.2, 2.6, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -1.3)), M('flame', () => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexShader: 'varying float v;void main(){v=-position.z/2.6;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float v;void main(){vec3 c=mix(vec3(1.6,2.2,4.),vec3(.25,.6,3.),v);gl_FragColor=vec4(c,(1.-v)*(1.-v));}' }))); f.position.set(x, ey, ez - .15); f.visible = false; body.add(f); return f; });
  if (night) { const beam = new THREE.Mesh(M('beamG', () => new THREE.CylinderGeometry(.18, 2.6, 15, 18, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 7.5)), M('beam', () => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: 'varying vec3 n,v;varying float h;void main(){h=position.z/15.;vec4 p=modelViewMatrix*vec4(position,1.);v=-p.xyz;n=normalMatrix*normal;gl_Position=projectionMatrix*p;}', fragmentShader: 'varying vec3 n,v;varying float h;void main(){float f=pow(abs(dot(normalize(n),normalize(v))),2.);gl_FragColor=vec4(vec3(1.,.93,.78)*f*(1.-h)*(1.-h)*.16*smoothstep(1.,8.,length(v)),1.);}' }))); for (const x of [-1, 1]) { const q = beam.clone(); q.position.set(x * (wx - .36), id === 'school' ? .98 : .8, hl); q.rotation.x = .045; q.layers.set(1); body.add(q); } }
  if (night) for (const x of [-1, 1]) { const f = new THREE.Sprite(M('flare', () => new THREE.SpriteMaterial({ map: T.softDot(), color: 0xfff0d0, blending: THREE.AdditiveBlending, transparent: true, opacity: .55, depthWrite: false }))); f.scale.setScalar(1.5); f.position.set(x * (wx - .36), id === 'school' ? .98 : .84, hl + .2); body.add(f); }

  // wheels
  const wheels = [], wg = M('wheel', wheelGeo), wm = M('wheelM', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .25 }));
  axles.forEach((z, i) => { for (const x of [-1, 1]) { const st = new THREE.Group(), w = new THREE.Mesh(wg, wm); w.scale.set(x, 1, 1); w.castShadow = true; st.position.set(x * (W / 2 - .2), .5, z); st.add(w); g.add(st); wheels.push({ st, w, front: i === axles.length - 1 }); } });
  // cheap contact shadow
  const cs = new THREE.Mesh(M('csG', () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), M('cs', () => { const [c, x] = T.canvas(64, 128); x.filter = 'blur(7px)'; x.fillStyle = '#000'; x.fillRect(12, 12, 40, 104); return new THREE.MeshBasicMaterial({ map: T.tex(c, { repeat: false }), transparent: true, opacity: .62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }); })); cs.scale.set(W * 1.55, 1, L * 1.16); cs.position.y = .05; g.add(cs);
  return { group: g, body, wheels, flames, tails, spec, setColor() {}, dispose() { g.traverse((o) => { if (o.material?.map && o.material.roughnessMap) { o.material.map.dispose(); o.material.roughnessMap.dispose(); o.material.emissiveMap.dispose(); o.material.normalMap?.dispose(); o.material.dispose(); o.geometry.dispose(); } }); ex.dispose(); paintMat.dispose(); } };
}
export const quality = { px: 128 };
const shadowed = (m) => { m.receiveShadow = true; return m; };
function insetShape(F, B, axles, hl, low, H, R) { const i = .1, s = new THREE.Shape(); s.moveTo(-hl + B.at(-1)[0] + i, low + i); for (const a of axles) { s.lineTo(a - R - .16, low + i); s.absarc(a, .5, R + .16, Math.PI, 0, true); s.lineTo(a + R + .16, low + i); } F.forEach(([d, y], k) => s.lineTo(hl - d - i, k === F.length - 1 ? y - i : Math.max(y, low + i))); B.forEach(([d, y], k) => s.lineTo(-hl + d + i, k ? y : y - i)); return s; }
function wheelGeo() {
  const cy = (r1, r2, h, c, x, n = 26) => part(new THREE.CylinderGeometry(r1, r2, h, n).rotateZ(-Math.PI / 2), c, x), p = [cy(.5, .5, .3, 0x121314, 0), cy(.46, .5, .04, 0x1b1c1e, .17), cy(.31, .31, .03, 0xb9bec4, .185), cy(.25, .3, .05, 0x5d636b, .19), cy(.11, .13, .1, 0xc9ced4, .23, 12)];
  for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283; p.push(part(new THREE.CylinderGeometry(.022, .022, .05, 6).rotateZ(Math.PI / 2), 0xe2e5e8, .225, Math.sin(a) * .18, Math.cos(a) * .18)); } for (let i = 0; i < 22; i++) { const a = i / 22 * 6.283; p.push(part(box(.3, .02, .05), 0x202224, 0, Math.sin(a) * .5, Math.cos(a) * .5, -a)); }
  return merge(p);
}

const CARS = [ // side profiles [z, y] and glass outlines
  { L: 4.5, W: 1.85, p: [[-2.2, .35], [2.2, .35], [2.25, .8], [1.1, 1.0], [.3, 1.48], [-1.1, 1.5], [-1.9, 1.05], [-2.25, .98]], g: [[1.0, 1.02], [.28, 1.42], [-1.05, 1.44], [-1.75, 1.04]] },
  { L: 5.4, W: 2.0, p: [[-2.7, .4], [2.7, .4], [2.7, 1.05], [1.9, 1.25], [1.2, 2.2], [.9, 2.35], [-2.65, 2.35]], g: [[1.85, 1.3], [1.15, 2.15], [.2, 2.15], [.2, 1.3]] },
  { L: 4.6, W: 1.95, p: [[-2.25, .42], [2.25, .42], [2.28, 1.0], [1.15, 1.18], [.45, 1.75], [-1.8, 1.78], [-2.25, 1.1]], g: [[1.05, 1.2], [.42, 1.68], [-1.7, 1.7], [-2.0, 1.2]] },
];
export function buildCar(i, color) {
  const c = CARS[i % CARS.length], g = new THREE.Group(), sh = (pts) => { const s = new THREE.Shape(); pts.forEach(([x, y], k) => (k ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath(); return s; }, ext = (pts, w, b) => new THREE.ExtrudeGeometry(sh(pts), { depth: w - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 2 }).rotateY(-Math.PI / 2).translate(w / 2 - b, 0, 0);
  const body = new THREE.Mesh(ext(c.p, c.W, .08), M('car' + color, () => new THREE.MeshPhysicalMaterial({ color, roughness: .35, metalness: .3, clearcoat: 1, clearcoatRoughness: .1 }))), glass = new THREE.Mesh(ext(c.g, c.W + .03, .03), M('cglass', () => new THREE.MeshStandardMaterial({ color: 0x10161d, roughness: .08, metalness: .7 })));
  const w = []; for (const z of [-c.L * .31, c.L * .31]) for (const x of [-1, 1]) w.push(part(new THREE.CylinderGeometry(.34, .34, .24, 16).rotateZ(Math.PI / 2), 0x131416, x * (c.W / 2 - .06), .34, z), part(new THREE.CylinderGeometry(.2, .2, .26, 10).rotateZ(Math.PI / 2), 0xa9afb6, x * (c.W / 2 - .06), .34, z));
  const wh = new THREE.Mesh(merge(w), M('trim2', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5 }))), y = c.p[2][1] - .12, li = (z, col, m) => new THREE.Mesh(merge([-1, 1].map((x) => box(.42, .16, .06).translate(x * (c.W / 2 - .34), y, z))), M(col, m));
  g.add(body, glass, wh, li(c.L / 2 + .07, 'hl', () => new THREE.MeshBasicMaterial({ color: new THREE.Color(2, 1.9, 1.6) })), li(-c.L / 2 - .07, 'tl', () => new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, .06, .04) }))); g.traverse((o) => { o.castShadow = true; }); return { group: g, L: c.L, W: c.W };
}
