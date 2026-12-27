// All surfaces are painted in code at load time, so the game ships no image files.
import * as THREE from 'three';

export const rng = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const hash = (x, y, s) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
export function noise(x, y, s = 0, per = 0) {
  let xi = Math.floor(x), yi = Math.floor(y); const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = per ? (n) => ((n % per) + per) % per : (n) => n;
  const a = hash(w(xi), w(yi), s), b = hash(w(xi + 1), w(yi), s), c = hash(w(xi), w(yi + 1), s), d = hash(w(xi + 1), w(yi + 1), s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, s = 0, oct = 4, per = 0) {
  let v = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { v += a * noise(x, y, s + i * 17, per); n += a; a *= 0.5; x *= 2; y *= 2; per *= 2; }
  return v / n;
}

const S = 512, fields = {};
function field(freq, seed, oct = 5) { // tileable noise, cached
  const k = freq + '_' + seed + '_' + oct; if (fields[k]) return fields[k];
  const f = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) f[y * S + x] = fbm(x / S * freq, y / S * freq, seed, oct, freq);
  return fields[k] = f;
}
export function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: false })]; }
export function tex(c, { srgb = true, repeat = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t;
}
export function normalFrom(h, w, strength, H = w) {
  const [c, g] = canvas(w, H), im = g.createImageData(w, H), d = im.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
    const l = h[y * w + (x + w - 1) % w], r = h[y * w + (x + 1) % w], u = h[((y + H - 1) % H) * w + x], b = h[((y + 1) % H) * w + x];
    let nx = (l - r) * strength, ny = (b - u) * strength; const n = 1 / Math.hypot(nx, ny, 1), i = (y * w + x) * 4;
    d[i] = (nx * n * .5 + .5) * 255; d[i + 1] = (ny * n * .5 + .5) * 255; d[i + 2] = (n * .5 + .5) * 255; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0); return tex(c, { srgb: false });
}
// packed surface map: red = ambient occlusion (from how sunken a texel is), green = roughness
function surface(h, w, rough, depth) {
  const [c, g] = canvas(w), im = g.createImageData(w, w), d = im.data;
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { let m = 0; for (const [a, b] of [[5, 0], [-5, 0], [0, 5], [0, -5], [3, 3], [-3, 3], [3, -3], [-3, -3]]) m += h[((y + b + w) % w) * w + (x + a + w) % w]; const i = y * w + x, q = i * 4; d[q] = clamp(1 - Math.max(0, m / 8 - h[i]) * depth, .25) * 255; d[q + 1] = clamp(rough(i), .04) * 255; d[q + 3] = 255; }
  g.putImageData(im, 0, 0); return tex(c, { srgb: false });
}
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const GROUND = {
  grass: { a: [58, 78, 30], b: [122, 132, 58], c: [140, 122, 78], fine: .5, str: 5 },
  sand: { a: [176, 116, 70], b: [222, 170, 112], c: [150, 92, 56], fine: .22, str: 3.5 },
  snow: { a: [206, 220, 236], b: [250, 252, 255], c: [186, 204, 226], fine: .08, str: 3 },
  rock: { a: [74, 72, 70], b: [146, 140, 132], c: [104, 96, 84], fine: .2, str: 12, strata: .35 },
  redrock: { a: [126, 52, 28], b: [212, 118, 68], c: [168, 78, 42], fine: .16, str: 11, strata: 1 },
  gravel: { a: [92, 86, 78], b: [166, 158, 144], c: [120, 110, 96], fine: .55, str: 9 },
};
const cache = {};
export function ground(kind) {
  if (cache[kind]) return cache[kind];
  const [c, g] = canvas(S), im = g.createImageData(S, S), d = im.data, h = new Float32Array(S * S);
  if (kind === 'pavement') {
    const n = field(8, 3), r = rng(5);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x, gx = x % 128, gy = y % 128, joint = gx < 3 || gy < 3, slab = hash(x >> 7, y >> 7, 4);
      const v = (joint ? 34 : 66 + slab * 16) + (n[i] - .5) * 46 + r() * 9; h[i] = (joint ? 0 : .5) + n[i] * .15;
      d[i * 4] = v; d[i * 4 + 1] = v * 1.0; d[i * 4 + 2] = v * 1.06; d[i * 4 + 3] = 255;
    }
    g.putImageData(im, 0, 0); return cache[kind] = { map: tex(c), normal: normalFrom(h, S, 3), orm: surface(h, S, (i) => .34 + n[i] * .5, 3) };
  }
  const p = GROUND[kind], n1 = field(4, 1), n2 = field(16, 2), n3 = field(64, 3, 3), r = rng(9);
  for (let i = 0; i < S * S; i++) {
    const y = i / S | 0; let t = n1[i] * .35 + n2[i] * .65;
    if (p.strata) { const st = Math.sin((y / S * 6 + n1[i] * 1.3 + n2[i] * .25) * 6.2832) * .5 + .5; t = lerp(t, st, p.strata * .3); }
    t = clamp((t - .28) * 2.2);
    let col = mix3(p.a, p.b, t); col = mix3(col, p.c, smooth(.55, .75, n1[i]) * .7);
    const f = 1 + (n3[i] - .5) * p.fine * 2 + (r() - .5) * p.fine * .5;
    h[i] = t * .5 + n3[i] * .4;
    d[i * 4] = col[0] * f; d[i * 4 + 1] = col[1] * f; d[i * 4 + 2] = col[2] * f; d[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  if (kind === 'grass') { // blades
    for (let i = 0; i < 9000; i++) { const x = r() * S, y = r() * S, l = 4 + r() * 8; g.strokeStyle = `hsla(${64 + r() * 34},${34 + r() * 24}%,${20 + r() * 28}%,.55)`; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - .5) * 5, y - l); g.stroke(); }
  }
  const rb = { snow: .5, rock: .72, redrock: .82, sand: .86, grass: .8, gravel: .78 }[kind]; return cache[kind] = { map: tex(c), normal: normalFrom(h, S, p.str), orm: surface(h, S, (i) => rb + (n2[i] - .5) * .35 + (n3[i] - .5) * .25, 3.2) };
}

// Asphalt for one 24 m stretch: aggregate, tar seams, cracks, tyre-polished lanes, worn paint.
export function road(style) {
  const W = 1024, r = rng(77), [c, g] = canvas(W), im = g.createImageData(W, W), d = im.data;
  const [rc, rg] = canvas(W), rim = rg.createImageData(W, W), rd = rim.data;
  const a = field(6, 11), b = field(32, 12), base = { coast: 74, city: 40, alpine: 86, canyon: 98 }[style], wet = style === 'city';
  const tint = { coast: [1, .98, .96], city: [.96, .97, 1.08], alpine: [.98, 1, 1.04], canyon: [1.06, .98, .9] }[style];
  const h = new Float32Array(W * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, j = (y >> 1) * S + (x >> 1), u = x / W, grain = r();
    let polish = 0; for (const l of [.125, .375, .625, .875]) polish += Math.exp(-(((Math.abs(u - l) - .04) / .02) ** 2));
    let v = base + (a[j] - .5) * 34 + (b[j] - .5) * 26 + (grain - .5) * 34 - polish * 9;
    if (grain > .985) v += 38;
    let edge = Math.min(u, 1 - u), dust = smooth(.05, 0, edge + (b[j] - .5) * .05);
    const dc = style === 'alpine' ? [214, 224, 236] : style === 'canyon' ? [196, 142, 92] : style === 'coast' ? [150, 132, 100] : [48, 48, 54];
    let col = [v * tint[0], v * tint[1], v * tint[2]]; col = mix3(col, dc, dust * .75);
    h[i] = grain * .55 + b[j] * .5 - polish * .1;
    d[i * 4] = col[0]; d[i * 4 + 1] = col[1]; d[i * 4 + 2] = col[2]; d[i * 4 + 3] = 255;
    const puddle = wet ? smooth(.5, .62, a[j] + polish * .05) : 0;
    const ro = wet ? lerp(.46, .06, puddle) : clamp(.92 - polish * .13 + (b[j] - .5) * .2);
    if (puddle) h[i] *= 1 - puddle;
    rd[i * 4] = (.72 + .28 * smooth(.25, .6, h[i])) * 255; rd[i * 4 + 1] = ro * 255; rd[i * 4 + 2] = 0; rd[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0); rg.putImageData(rim, 0, 0);
  // repairs and cracks
  for (let i = 0; i < 5; i++) { g.fillStyle = `rgba(18,18,20,${.12 + r() * .16})`; g.fillRect(80 + r() * 800, 60 + r() * 700, 60 + r() * 130, 60 + r() * 200); }
  g.lineCap = 'round';
  for (let k = 0; k < 16; k++) { let x = 60 + r() * 900, y = 100 + r() * 800, an = r() * 6.28; g.strokeStyle = `rgba(12,12,14,${.3 + r() * .35})`; g.lineWidth = 1 + r() * 2.4; g.beginPath(); g.moveTo(x, y); for (let s = 0; s < 18; s++) { an += (r() - .5) * 1.1; x += Math.cos(an) * 9; y = clamp(y + Math.sin(an) * 9, 4, W - 4); g.lineTo(x, y); } g.stroke(); }
  g.fillStyle = 'rgba(16,16,18,.5)'; for (const x of [256, 768]) g.fillRect(x + 12, 0, 3, W);
  // paint
  const paint = (x, w, y0, y1, col) => { g.fillStyle = col; g.fillRect(x - w / 2, y0, w, y1 - y0); for (let i = 0; i < (y1 - y0) * w / 60; i++) { g.fillStyle = `rgba(50,50,52,${r() * .5})`; g.fillRect(x - w / 2 + r() * w, y0 + r() * (y1 - y0), 1 + r() * 3, 1 + r() * 5); } };
  const white = 'rgba(236,236,230,.9)', yellow = 'rgba(244,178,30,.92)';
  paint(44, 9, 0, W, white); paint(W - 44, 9, 0, W, white);
  const mid = style === 'coast' ? white : yellow; paint(506, 6, 0, W, mid); paint(518, 6, 0, W, mid);
  for (const x of [278, 746]) for (const y of [90, 602]) paint(x, 8, y, y + 250, white);
  return { map: tex(c, { aniso: 16 }), rough: tex(rc, { srgb: false, aniso: 16 }), normal: normalFrom(h, W, wet ? 1.0 : 1.7) };
}

export function concrete() {
  if (cache.concrete) return cache.concrete;
  const [c, g] = canvas(256), im = g.createImageData(256, 256), n = field(8, 21), r = rng(3);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const v = 150 + (n[y * 2 * S + x * 2] - .5) * 90 + r() * 14 - (x < 3 ? 60 : 0) - smooth(190, 256, y) * 30, i = (y * 256 + x) * 4; im.data[i] = v; im.data[i + 1] = v * .985; im.data[i + 2] = v * .95; im.data[i + 3] = 255; }
  const h = new Float32Array(65536); for (let i = 0; i < 65536; i++) h[i] = im.data[i * 4] / 255 - (r() > .994 ? .35 : 0); g.putImageData(im, 0, 0); const t = tex(c); t.normal = normalFrom(h, 256, 2.2); t.orm = surface(h, 256, (i) => .95 - h[i] * .35, 2); return cache.concrete = t;
}

export function waterNormal() {
  const f = field(8, 31), g2 = field(32, 32), h = new Float32Array(S * S); for (let i = 0; i < h.length; i++) h[i] = f[i] + g2[i] * .35;
  return normalFrom(h, S, 9);
}

// Building fronts: returns colour + glow maps, 8 windows wide by 16 floors.
export function facade(kind, seed) {
  const W = 512, H = 1024, r = rng(seed), [c, g] = canvas(W, H), [e, eg] = canvas(W, H);
  eg.fillStyle = '#000'; eg.fillRect(0, 0, W, H);
  const looks = { glass: ['#141b28', '#1d2a3e'], office: ['#3a3634', '#12161e'], brick: ['#4d2c25', '#141519'], pastel: ['#ead9bf', '#3f5563'], pink: ['#e2b3a0', '#3b4c5a'], white: ['#f1ece2', '#4a6272'] };
  const [wall, pane] = looks[kind], town = ['pastel', 'pink', 'white'].includes(kind), cols = 8, rows = 16, cw = W / cols, rh = H / rows;
  g.fillStyle = wall; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < .5 ? '0,0,0' : '255,255,255'},${r() * .05})`; g.fillRect(r() * W, r() * H, 2 + r() * 40, 1 + r() * 5); }
  if (kind === 'brick') { g.strokeStyle = 'rgba(0,0,0,.25)'; for (let y = 0; y < H; y += 8) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } }
  for (let y = 0; y < rows; y++) { const floorLit = r() < .25; for (let x = 0; x < cols; x++) {
    const px = kind === 'glass' ? 3 : town ? 17 : 12, py = kind === 'glass' ? 4 : 13, x0 = x * cw + px, y0 = y * rh + py, w = cw - 2 * px, h = rh - 2 * py;
    const gr = g.createLinearGradient(0, y0, 0, y0 + h); gr.addColorStop(0, pane); gr.addColorStop(1, '#2c3c50'); g.fillStyle = gr; g.fillRect(x0, y0, w, h);
    if (town) { g.fillStyle = 'rgba(60,40,30,.35)'; g.fillRect(x0 - 3, y0 + h, w + 6, 4); g.fillStyle = ['#5f7f78', '#8a5a44', '#6d7f96'][seed % 3]; g.fillRect(x0 - 11, y0, 9, h); g.fillRect(x0 + w + 2, y0, 9, h); }
    else { g.strokeStyle = 'rgba(180,200,230,.12)'; g.strokeRect(x0 + .5, y0 + .5, w, h); }
    if (r() < (floorLit ? .8 : .28)) { const q = r(); const hs = q < .72 ? `${32 + r() * 14},70%` : q < .96 ? `${205 + r() * 14},38%` : `${r() * 360},65%`, l = 38 + r() * 26, wg = eg.createLinearGradient(0, y0, 0, y0 + h); wg.addColorStop(0, `hsl(${hs},${l}%)`); wg.addColorStop(1, `hsl(${hs},${l * .42}%)`); eg.fillStyle = wg; eg.globalAlpha = .3 + r() * .65; eg.fillRect(x0, y0, w, h); eg.globalAlpha = 1; eg.fillStyle = 'rgba(0,0,0,.6)'; if (r() < .45) eg.fillRect(x0, y0, w, h * r() * .6); if (r() < .5) { const fx = x0 + w * r() * .7; eg.fillRect(fx, y0 + h * .5, w * .25, h * .5); } eg.fillRect(x0 + w / 2 - 1.5, y0, 3, h); }
  } }
  // relief and shine: recessed glossy panes in a rougher wall
  const w2 = 256, h2 = 512, hgt = new Float32Array(w2 * h2), [o, og] = canvas(w2, h2), fr = rng(seed + 1); og.fillStyle = `rgb(255,${kind === 'glass' ? 90 : 215},0)`; og.fillRect(0, 0, w2, h2); for (let i = 0; i < hgt.length; i++) hgt[i] = 1 + (fr() - .5) * (kind === 'glass' ? .02 : .1);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const px = (kind === 'glass' ? 3 : town ? 17 : 12) / 2, py = (kind === 'glass' ? 4 : 13) / 2, x0 = x * 32 + px, y0 = y * 32 + py, w = 32 - 2 * px, h = 32 - 2 * py; og.fillStyle = 'rgb(120,220,0)'; og.fillRect(x0 - 1, y0 - 1, w + 2, h + 2); og.fillStyle = 'rgb(225,18,150)'; og.fillRect(x0, y0 + 1, w, h - 1); const tilt = (fr() - .5) * .012; for (let j = Math.ceil(y0); j < y0 + h; j++) for (let i = Math.ceil(x0); i < x0 + w; i++) hgt[j * w2 + i] = .2 + (i - x0) * tilt; }
  return { map: tex(c), glow: tex(e), normal: normalFrom(hgt, w2, 1.6, h2), orm: tex(o, { srgb: false }) };
}

export function shopfront() {
  const [c, g] = canvas(1024, 160), r = rng(41); g.fillStyle = '#17141c'; g.fillRect(0, 0, 1024, 160);
  for (let i = 0; i < 6; i++) { const x = i * 171 + 5, h = [350, 38, 195, 48, 280, 12][i], w = 160, q = g.createLinearGradient(0, 48, 0, 152); q.addColorStop(0, `hsl(${h},55%,66%)`); q.addColorStop(1, `hsl(${h},45%,26%)`); g.fillStyle = `hsl(${h},75%,42%)`; g.fillRect(x, 10, w, 30); g.fillStyle = '#fff'; g.font = '700 24px "Barlow Condensed","Arial Narrow",sans-serif'; g.textAlign = 'center'; g.fillText(['Noodle bar', 'Late bakery', 'Record shop', 'Tool hire', 'Night market', 'Barber'][i], x + 80, 34); g.fillStyle = q; g.fillRect(x, 48, w, 100); g.fillStyle = 'rgba(12,8,16,.75)'; for (let k = 0; k < 7; k++) { const b = 10 + r() * 22, t = 18 + r() * 48; g.fillRect(x + 6 + r() * 126, 148 - t, b, t); } for (const k of [0, 52, 106, 157]) g.fillRect(x + k, 48, 4, 100); }
  return tex(c);
}
const ADS = [['Kettle Tyres', 'Grip that sticks', '#e3211c', '#fff'], ['Night Owl Coffee', 'Open past the last stop', '#0d6b5c', '#ffe9b8'], ['Mind the Gap', 'Overtake responsibly', '#f6ae14', '#16181c'], ['Pinewood Diesel', 'Go further, louder', '#1550a8', '#fff'], ['Top Deck Radio', '88.8 all night', '#7a2f9a', '#fff'], ['Exact Change', 'Bank of small coins', '#f2f2ee', '#d7201c']];
export function adTexture(i) {
  const [a, b, bg, ink] = ADS[i % ADS.length], [c, g] = canvas(512, 256); g.fillStyle = bg; g.fillRect(0, 0, 512, 256);
  g.fillStyle = ink; g.globalAlpha = .12; g.beginPath(); g.moveTo(300, 0); g.lineTo(512, 0); g.lineTo(512, 256); g.lineTo(200, 256); g.fill(); g.globalAlpha = 1;
  g.textAlign = 'center'; let s = 78; do { g.font = `italic 800 ${s}px "Barlow Condensed","Arial Narrow",sans-serif`; s -= 4; } while (g.measureText(a).width > 460); g.fillText(a, 256, 132); g.font = '600 36px "Barlow Condensed","Arial Narrow",sans-serif'; g.fillText(b, 256, 190);
  return tex(c, { repeat: false });
}
export function neonTexture(i) {
  const w = ['HOTEL', 'RAMEN', 'ARCADE', 'BAR 24', 'KARAOKE', 'CINEMA', 'TAXI', 'DINER'][i % 8], hue = [340, 190, 285, 20, 320, 48, 165, 210][i % 8], [c, g] = canvas(128, 512);
  g.fillStyle = '#08060c'; g.fillRect(0, 0, 128, 512); g.strokeStyle = `hsl(${hue},100%,62%)`; g.lineWidth = 7; g.strokeRect(9, 9, 110, 494); g.fillStyle = `hsl(${hue},100%,74%)`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const st = 470 / w.length; g.font = `800 ${Math.min(92, st * .95)}px "Barlow Condensed","Arial Narrow",sans-serif`; [...w].forEach((ch, k) => g.fillText(ch, 64, 24 + st * (k + .5))); return tex(c, { repeat: false });
}
export function crowdTexture() {
  const [c, g] = canvas(512, 128), r = rng(8); g.fillStyle = '#23262c'; g.fillRect(0, 0, 512, 128);
  for (let row = 0; row < 4; row++) for (let i = 0; i < 34; i++) { const x = i * 15 + r() * 6, y = row * 32 + 6 + r() * 5; g.fillStyle = `hsl(${r() * 360},${40 + r() * 45}%,${35 + r() * 35}%)`; g.fillRect(x, y + 9, 11, 18); g.fillStyle = ['#e8bd98', '#8d5a3a', '#c98f65', '#5a3826'][r() * 4 | 0]; g.beginPath(); g.arc(x + 5.5, y + 5, 4.6, 0, 7); g.fill(); }
  return tex(c);
}
export function checker(nx, ny) { const [c, g] = canvas(nx * 16, ny * 16); for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { g.fillStyle = (x + y) % 2 ? '#f4f4f0' : '#141416'; g.fillRect(x * 16, y * 16, 16, 16); } return tex(c); }
export function chevron() { const [c, g] = canvas(256, 128); g.fillStyle = '#d7201c'; g.fillRect(0, 0, 256, 128); g.fillStyle = '#fff'; for (const x of [22, 100, 178]) { g.beginPath(); g.moveTo(x, 12); g.lineTo(x + 28, 12); g.lineTo(x + 60, 64); g.lineTo(x + 28, 116); g.lineTo(x, 116); g.lineTo(x + 32, 64); g.fill(); } return tex(c, { repeat: false }); }
export function softDot() { const [c, g] = canvas(64), q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(.4, 'rgba(255,255,255,.45)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); return tex(c, { repeat: false }); }
export function puff() { // ragged smoke sprite with its own shading in rgb
  const [c, g] = canvas(128), im = g.createImageData(128, 128); for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) { const dx = (x - 64) / 64, dy = (y - 64) / 64, r = Math.hypot(dx, dy), n = fbm(x / 22 + fbm(x / 30, y / 30, 5, 3) * 2, y / 22, 9, 5), i = (y * 128 + x) * 4, s = 200 + (n - .5) * 170 - dy * 45; im.data[i] = im.data[i + 1] = im.data[i + 2] = clamp(s, 0, 255); im.data[i + 3] = clamp(smooth(1, .15, r + (n - .5) * 1.1) * (.45 + n * .7)) * 255 * smooth(1, .8, r); } g.putImageData(im, 0, 0); return tex(c, { repeat: false }); }
export function leafCard(kind) {
  const [c, g] = canvas(256), r = rng(kind.length * 7);
  if (kind === 'palm') { g.strokeStyle = '#6d7a34'; g.lineWidth = 5; g.beginPath(); g.moveTo(0, 128); g.lineTo(256, 128); g.stroke(); for (let x = 6; x < 252; x += 5) { const l = 112 * Math.sin(Math.min(1, x / 60) * 1.57) * (1 - (x / 262) ** 4); for (const s of [-1, 1]) { g.strokeStyle = `hsl(${78 + r() * 22},${38 + r() * 18}%,${22 + r() * 16}%)`; g.lineWidth = 4.5; g.beginPath(); g.moveTo(x, 128); g.quadraticCurveTo(x + 16, 128 + s * l * .5, x + 26 + r() * 8, 128 + s * l); g.stroke(); } } }
  else if (kind.startsWith('pine')) { // one spruce bough: trunk end on the left, needles hanging, snow lying along the top
    const snow = kind === 'pineSnow' ? 1 : .35; const bough = (x0, y0, len, an, w) => { g.strokeStyle = '#3a2a1e'; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + Math.cos(an) * len, y0 + Math.sin(an) * len); g.stroke();
      for (let t = 0; t < len; t += 1.5) { const x = x0 + Math.cos(an) * t, y = y0 + Math.sin(an) * t, l = 13 * (1 - (t / len) ** 3 * .5); for (const s of [-1, 1]) { const a = an + s * (.75 + r() * .5); g.strokeStyle = `hsl(${128 + r() * 34},${26 + r() * 20}%,${11 + r() * 15}%)`; g.lineWidth = 1.7; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l + 2); g.stroke(); } }
      for (let t = len * .1; t < len; t += 2.2) if (fbm(t / 20 + x0, y0 / 9, 3, 3) < .36 + snow * .3) { g.fillStyle = `rgba(${228 + r() * 20},${236 + r() * 14},250,${.55 + r() * .4})`; g.beginPath(); g.ellipse(x0 + Math.cos(an) * t, y0 + Math.sin(an) * t - 1, 2 + r() * 4.5, 1.4 + r() * 2.6, an, 0, 7); g.fill(); } };
    for (let i = 13; i >= 0; i--) for (const s of [-1, 1]) { const x = 14 + i * 16, l = 100 * (1 - (i / 15) ** 1.4) + 14; bough(x, 128, l, s * (.62 + r() * .22), 2); } bough(0, 128, 242, 0, 4); }
  else { for (let i = 0; i < 110; i++) { const x = 128 + (r() - .5) * 200, h = 90 + r() * 150; g.strokeStyle = kind === 'dry' ? `hsl(${34 + r() * 14},${40 + r() * 15}%,${34 + r() * 24}%)` : `hsl(${66 + r() * 30},${34 + r() * 20}%,${22 + r() * 20}%)`; g.lineWidth = 3; g.beginPath(); g.moveTo(x, 256); g.quadraticCurveTo(x, 256 - h * .6, x + (r() - .5) * 90, 256 - h); g.stroke(); } }
  return tex(c, { repeat: false });
}
