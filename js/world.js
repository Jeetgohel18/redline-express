// Builds one complete map around a Track: terrain, road, barriers, bridges, tunnels, scenery, sky, weather.
import * as THREE from 'three';
import { mergeGeometries } from './../vendor/jsm/utils/BufferGeometryUtils.js';
import * as T from './textures.js';
import { translucent, skyDome, MIRROR_PARS, SUN } from './gfx.js';
import { rng, fbm, noise, clamp, lerp, smooth } from './textures.js';

const M4 = THREE.Matrix4, V3 = THREE.Vector3, UP = new V3(0, 1, 0);
let LOW = false; // the Low setting keeps plain colour maps only
const std = (o) => { o = { roughness: .85, ...o }; if (LOW) for (const k of ['normalMap', 'normalScale', 'roughnessMap', 'metalnessMap', 'aoMap']) delete o[k]; return new THREE.MeshStandardMaterial(o); };
const sss = (m, o) => (LOW ? m : translucent(m, o));

// paint a geometry one colour and move it, ready for merging
export function part(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  geo = geo.index ? geo.toNonIndexed() : geo; const c = new THREE.Color(color), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  geo.applyMatrix4(new M4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)); return geo;
}
export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export const merge = (parts) => mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false);

export function buildWorld(map, track, quality, skyTex, mirror) {
  LOW = !quality;
  const group = new THREE.Group(), rand = rng(map.id.length * 991 + map.points.length), upd = [], n = track.n, hw = track.hw, night = map.night, id = map.id;
  const density = [.4, .75, 1, 1.25][quality], hush = (m) => { m.layers.set(1); return m; }; // layer 1 is left out of mirrors
  const add = (m, cast = false, recv = true) => { m.castShadow = cast; m.receiveShadow = recv; group.add(m); return m; };

  // ---- terrain ------------------------------------------------------------------------------
  const SIZE = 2200, SEG = 240, cell = SIZE / SEG, G = SEG + 1, H = new Float32Array(G * G), D = new Float32Array(G * G);
  const shore = (z) => 262 + 34 * Math.sin(z / 110) + 18 * Math.sin(z / 47 + 1);
  const relief = (x, z, d, avg) => {
    if (id === 'coast') { const t = shore(z) - x; if (t < 0) { const isle = smooth(.62, .8, fbm(x / 210 + 9, z / 210, 5, 3)); return -14 * smooth(0, 60, -t) + isle * 60 * smooth(90, 220, d); } return 1 + Math.min(t * .07, 9) + avg * .5 * smooth(40, 200, t) + (fbm(x / 230, z / 230, 3, 5) - .3) * 150 * smooth(120, 620, t) * smooth(20, 160, d); }
    if (id === 'city') return .35;
    if (id === 'alpine') { const r = 1 - Math.abs(fbm(x / 330, z / 330, 6, 5) * 2 - 1), rr = Math.hypot(x, z); return avg - 6 + (r * r * 210 - 60) * smooth(24, 230, d) + fbm(x / 60, z / 60, 2, 3) * 16 * smooth(20, 70, d) + smooth(520, 1000, rr) * 190 * (.4 + r); }
    const m = fbm(x / 250 + 4, z / 250, 8, 4), e = smooth(26, 62, d), gorge = (1 - smooth(20, 50, Math.abs(x - 200 + 22 * Math.sin(z / 55)))) * smooth(170, 270, z);
    return avg - 3 + (smooth(.5, .535, m) * 42 + smooth(.58, .61, m) * 38 + smooth(.67, .69, m) * 36) * e + (fbm(x / 40, z / 40, 1, 3) - .5) * 9 * e - gorge * 52;
  };
  for (let gz = 0; gz < G; gz++) for (let gx = 0; gx < G; gx++) {
    const x = gx * cell - SIZE / 2, z = gz * cell - SIZE / 2; let wS = 0, hS = 0, bS = 0, m = 1e12;
    for (let i = 0; i < n; i += 2) { const d2 = (x - track.x[i]) ** 2 + (z - track.z[i]) ** 2; if (d2 < m) m = d2; const w = 1 / (d2 * d2 + 40); wS += w; hS += w * track.y[i]; bS += w * track.bridge[i]; }
    const d = Math.sqrt(m), avg = hS / wS, br = bS / wS, nat = relief(x, z, d, avg), b = 1 - smooth(hw + 10, hw + (id === 'city' ? 20 : 62), d);
    let y = lerp(nat, lerp(avg - 2.1, Math.min(nat, avg - 6), smooth(.25, .75, br)), b); if (d < hw + 14) y = Math.min(y, avg - 2);
    H[gz * G + gx] = y; D[gz * G + gx] = d;
  }
  const bil = (A, x, z) => { const fx = clamp((x + SIZE / 2) / cell, 0, SEG - .001), fz = clamp((z + SIZE / 2) / cell, 0, SEG - .001), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * G + i; return (A[k] * (1 - u) + A[k + 1] * u) * (1 - v) + (A[k + G] * (1 - u) + A[k + G + 1] * u) * v; };
  const heightAt = (x, z) => bil(H, x, z), distAt = (x, z) => bil(D, x, z);
  {
    const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG).rotateX(-Math.PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, H[i]); g.computeVertexNormals();
    const col = new Float32Array(p.count * 3), mx = new Float32Array(p.count), nn = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), sl = 1 - nn.getY(i), v = .78 + fbm(x / 90, z / 90, 4, 3) * .44; let c = [v, v, v], m = smooth(.1, .26, sl + (noise(x / 14, z / 14, 2) - .5) * .1);
      if (id === 'coast') { const beach = 1 - smooth(1.5, 5, H[i]); if (H[i] < 0) c = [.75, .72, .6]; else if (beach > 0) c = [lerp(v, 2.5, beach), lerp(v, 1.85, beach), lerp(v, 2.7, beach)]; }
      if (id === 'canyon') m = smooth(.05, .16, sl);
      col.set(c, i * 3); mx[i] = m;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aMix', new THREE.BufferAttribute(mx, 1));
    const a = T.ground(map.ground), b = T.ground(map.rock), mat = std({ map: a.map, normalMap: a.normal, vertexColors: true, roughness: 1 }), snow = map.ground === 'snow';
    mat.onBeforeCompile = LOW ? (s) => {
      s.uniforms.map2 = { value: b.map }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aMix;varying float vMix;varying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMix=aMix;vW=position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D map2;varying float vMix;varying vec3 vW;').replace('#include <map_fragment>', 'vec3 wn=normalize(cross(dFdx(vW),dFdy(vW)));vec2 q=abs(wn.x)>abs(wn.z)?vW.zy:vW.xy;diffuseColor*=mix(texture2D(map,vW.xz/7.),texture2D(map2,q/16.),vMix);');
    } : (s) => {
      Object.assign(s.uniforms, { map2: { value: b.map }, nrm2: { value: b.normal }, orm1: { value: a.orm }, orm2: { value: b.orm } });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aMix;varying float vMix;varying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMix=aMix;vW=position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D map2,nrm2,orm1,orm2;varying float vMix;varying vec3 vW;vec2 gB;float gM;float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y);}')
        .replace('#include <map_fragment>', `vec4 ta=mix(texture2D(map,vW.xz/7.),texture2D(map,vW.zx/31.),.45);
          vec3 wn=normalize(cross(dFdx(vW),dFdy(vW)));vec2 q=abs(wn.x)>abs(wn.z)?vW.zy:vW.xy;vec4 tb=mix(texture2D(map2,q/15.),texture2D(map2,vW.xz/22.),smoothstep(.6,.9,abs(wn.y)));tb=mix(tb,texture2D(map2,q.yx/67.+.3),.5);float bed=vn(vec2(vW.y*.42+vn(vW.xz*.02)*4.,3.))*.6+vn(vec2(vW.y*1.7+vn(vW.xz*.05)*2.,9.))*.4;tb.rgb*=${id === 'canyon' ? '.62+bed*.78' : '.8+bed*.4'};
          gB=q/16.;gM=smoothstep(.22,.78,vMix+(dot(ta.rgb-tb.rgb,vec3(.33)))*.5+(vn(vW.xz*.9)-.5)*.3);float mac=vn(vW.xz*.013)*.5+vn(vW.xz*.061+7.)*.3+vn(vW.xz*.31)*.2;diffuseColor*=mix(ta,tb,gM);diffuseColor.rgb*=.8+mac*.42;`)
        .replace('#include <roughnessmap_fragment>', 'vec4 sf=mix(mix(texture2D(orm1,vW.xz/7.),texture2D(orm1,vW.zx/31.),.45),texture2D(orm2,gB),gM);float roughnessFactor=sf.g;')
        .replace('#include <normal_fragment_maps>', 'vec3 nA=(texture2D(normalMap,vW.xz/7.).xyz*2.-1.)+(texture2D(normalMap,vW.xz/1.9).xyz*2.-1.)*.35;nA.xy*=normalScale;vec3 nB=(texture2D(nrm2,gB).xyz*2.-1.)*.6+(texture2D(nrm2,gB.yx*.24+.3).xyz*2.-1.);nB.xy*=.8;mat3 tb2=getTangentFrame(-vViewPosition,normal,gB);normal=normalize(mix(tbn*normalize(nA),tb2*normalize(nB),gM));')
        .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse*=sf.r;reflectedLight.indirectSpecular*=sf.r;${snow ? 'float spk=step(.9965,hs(floor(vW.xz*42.)+floor(normalize(cameraPosition-vW).xz*9.)));reflectedLight.directSpecular+=spk*(1.-gM)*reflectedLight.directDiffuse*7.*smoothstep(45.,4.,length(vViewPosition));' : ''}`)
        .replace('#include <color_fragment>', 'diffuseColor.rgb*=mix(vColor.rgb,vec3(dot(vColor.rgb,vec3(.333))),gM);');
    };
    if (snow) sss(mat, { color: 0x9fc8ff, through: .12, wrap: .55 }); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 7, p.getZ(i) / 7);
    add(new THREE.Mesh(g, mat));
  }
  // distant ridge line so the world never ends at an edge
  if (id !== 'city') {
    const seg = 420, rows = 9, pos = [], col = [], idx = [], c0 = new THREE.Color(map.fog[0]), c1 = new THREE.Color({ coast: 0x5f6388, alpine: 0x6f86a6, canyon: 0xa05c3a }[id]), hi = new THREE.Color({ coast: 0xc99a7c, alpine: 0xf4f8ff, canyon: 0xe0a070 }[id]), sd = Math.atan2(map.sky.sunDir[2], map.sky.sunDir[0]);
    const peak = (i) => { const a = i / seg * Math.PI * 2, u = ((i % seg) + seg) % seg / seg * 24; return (id === 'coast' && Math.cos(a) > -.1 ? .12 : 1) * (id === 'alpine' ? 190 + 460 * (1 - Math.abs(fbm(u, 3, 5, 5, 24) * 2 - 1)) ** 1.6 : id === 'canyon' ? 90 + 150 * smooth(.45, .55, fbm(u, 1, 5, 4, 24)) : 90 + 260 * fbm(u, 2, 5, 5, 24)); };
    for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, h = peak(i); for (let k = 0; k < rows; k++) { const t = k / (rows - 1), rib = fbm((i % seg) / seg * 72, t * 3, 8, 4, 72), R = 1980 - 330 * (1 - t) + (rib - .5) * 190, y = -80 + (h + 80) * t; pos.push(Math.cos(a) * R, y, Math.sin(a) * R); const slope = fbm(((i + 2) % seg) / seg * 72, t * 3, 8, 4, 72) - rib, lit = clamp(.45 + slope * 3.2 * Math.sin(a - sd) + (rib - .5) * .7), c = c1.clone().lerp(hi, lit * (id === 'alpine' ? smooth(60, 260, y + rib * 160) : .6)); c.lerp(c0, .5 - t * .22); col.push(c.r, c.g, c.b); if (i < seg && k < rows - 1) { const q0 = i * rows + k; idx.push(q0, q0 + 1, q0 + rows, q0 + 1, q0 + rows + 1, q0 + rows); } } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false })), false, false);
  }
  if (map.water) {
    const nm = T.waterNormal(), hd = new Uint16Array(G * G); for (let i = 0; i < hd.length; i++) hd[i] = THREE.DataUtils.toHalfFloat(H[i]); const hT = new THREE.DataTexture(hd, G, G, THREE.RedFormat, THREE.HalfFloatType); hT.minFilter = hT.magFilter = THREE.LinearFilter; hT.needsUpdate = true;
    const wm = std({ color: map.water, roughness: .2, metalness: 0, normalMap: nm, envMapIntensity: mirror ? .5 : 1.4 }), time = { value: 0 };
    if (LOW) wm.roughness = .25; else wm.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { hT: { value: hT }, wt: time }, mirror?.uniforms); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=vec3(position.x,-.6,position.z);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform sampler2D hT;uniform float wt;varying vec3 vW;float gF;${mirror ? MIRROR_PARS : ''}`)
        .replace('#include <map_fragment>', `vec2 hu=vW.xz/${SIZE}.+.5;float dep=-.6-texture2D(hT,hu).r;if(abs(hu.x-.5)>.499||abs(hu.y-.5)>.499)dep=14.;dep=max(dep,0.);
          diffuseColor.rgb=mix(vec3(.10,.38,.36),diffuseColor.rgb,1.-exp(-dep*.42));float fn=texture2D(normalMap,vW.xz/9.+wt*.02).r*.6+texture2D(normalMap,vW.zx/3.7-wt*.03).g*.4;float sw=sin(dep*2.6-wt*1.3+fn*5.)*.5+.5;gF=smoothstep(1.5,.1,dep)*smoothstep(.42,.62,fn+sw*.22+smoothstep(.5,0.,dep)*.35);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.92),gF);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.9,gF);')
        .replace('#include <normal_fragment_maps>', 'vec2 w1=vW.xz;float fd=smoothstep(900.,60.,length(vViewPosition));vec3 a1=texture2D(normalMap,w1/23.+wt*vec2(.012,.017)).xyz+texture2D(normalMap,w1.yx/61.-wt*vec2(.006,.004)).xyz+texture2D(normalMap,w1/7.3+wt*vec2(-.03,.024)).xyz*.6-1.3;a1+=(texture2D(normalMap,w1/173.).xyz-.5)*.5;vec3 wn=normalize(vec3(a1.x*.34*fd,1.,a1.y*.34*fd));normal=normalize((viewMatrix*vec4(wn,0.)).xyz);')
        .replace('#include <opaque_fragment>', `outgoingLight=outgoingLight/(1.+max(dot(outgoingLight,vec3(.33))-1.5,0.)*.35);${mirror ? 'float F=.02+.98*pow(1.-saturate(dot(normal,normalize(vViewPosition))),5.);outgoingLight=mix(outgoingLight,min(mirrorAt(vW,wn,.12,.09),vec3(4.)),mirrorOn*F*(1.-gF)*.85);' : ''}\n#include <opaque_fragment>`);
    };
    const w = hush(add(new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), wm))); w.position.y = -.6; upd.push((dt, cam, t) => { time.value = t; });
  }

  // ---- ribbons that follow the route -----------------------------------------------------------
  const reps = Math.round(track.length / 24), q = {};
  function ribbon(prof, i0 = 0, i1 = n, { vLen = 24, uFull = true, flip = false, shade = null } = {}) {
    const pos = [], uv = [], col = [], idx = [], P = prof.length; let tot = 0; const u = [0]; for (let j = 1; j < P; j++) u.push(tot += Math.hypot(prof[j][0] - prof[j - 1][0], prof[j][1] - prof[j - 1][1]));
    for (let i = i0; i <= i1; i++) { const s = (i === n ? track.length : track.s[i % n] + (i > n ? track.length : 0)), v = vLen === 24 ? s / track.length * reps : s / vLen, c = shade ? shade(i % n) : 1;
      for (let j = 0; j < P; j++) { track.point(i, prof[j][0], q); pos.push(q.x, q.y + prof[j][1], q.z); uv.push(uFull ? u[j] / tot : u[j] / vLen, v); col.push(c, c, c); }
      if (i < i1) for (let j = 0; j < P - 1; j++) { const a = (i - i0) * P + j, b = a + 1, c2 = a + P, d = c2 + 1; flip ? idx.push(a, c2, b, b, c2, d) : idx.push(a, b, c2, b, d, c2); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }
  const rt = T.road(id), roadMat = std({ map: rt.map, normalMap: rt.normal, roughnessMap: rt.rough, aoMap: rt.rough, roughness: 1, vertexColors: true, normalScale: new THREE.Vector2(.9, .9), envMapIntensity: night ? (mirror ? .8 : 1.7) : 1 }), wet = night && mirror;
  if (LOW) roadMat.roughness = night ? .3 : .9; else roadMat.onBeforeCompile = (s) => {
    if (wet) Object.assign(s.uniforms, mirror.uniforms); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;float gW;float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y);}${wet ? MIRROR_PARS : ''}`)
      // broad stains, sun-bleaching and oil so the 24 m tile never reads as a repeat
      .replace('#include <map_fragment>', '#include <map_fragment>\ngW=vn(vW.xz*.035)*.5+vn(vW.xz*.13+3.)*.3+vn(vW.xz*.7)*.2;float oil=smoothstep(.72,.86,vn(vW.xz*.21+40.)+vn(vW.xz*1.7)*.12);diffuseColor.rgb*=(.74+gW*.52)*(1.-oil*.3);')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor*(1.12-gW*.24)-oil*.22,.04,1.);${night ? 'roughnessFactor=mix(roughnessFactor,.05,smoothstep(.56,.68,gW));' : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${night ? 'normal=normalize(mix(normal,nonPerturbedNormal,smoothstep(.3,.08,roughnessFactor)*.92));' : ''}`)
      .replace('#include <opaque_fragment>', `${wet ? 'vec3 wn=(vec4(normal,0.)*viewMatrix).xyz;float F=.03+.97*pow(1.-saturate(dot(normal,normalize(vViewPosition))),4.);float gl=1.-smoothstep(.04,.62,roughnessFactor);vec3 wn0=(vec4(nonPerturbedNormal,0.)*viewMatrix).xyz;outgoingLight+=min(mirrorAt(vW,wn-wn0,roughnessFactor,.07),vec3(5.))*F*(gl*.95+.08)*mirrorOn;' : ''}\n#include <opaque_fragment>`);
  };
  const across = []; for (let j = 0; j <= 8; j++) across.push([-hw + 2 * hw * j / 8, 0]);
  add(new THREE.Mesh(ribbon(across, 0, n, { shade: (i) => .86 + noise(i / 9, 0, 3) * .28 }), roadMat)).layers.set(night ? 1 : 0);
  const verge = T.ground(id === 'city' ? 'pavement' : id === 'canyon' ? 'sand' : id === 'alpine' ? 'snow' : 'gravel'), vergeMat = std({ map: verge.map, normalMap: verge.normal, roughnessMap: verge.orm, aoMap: verge.orm, roughness: 1 });
  for (const side of [-1, 1]) {
    const pr = [[hw - .05, -.03], [hw + 3, -.06], [hw + 13, -4.2]].map(([l, y]) => [l * side, y]); add(new THREE.Mesh(ribbon(side < 0 ? pr.reverse() : pr, 0, n, { vLen: 7, uFull: false }), vergeMat));
  }
  // kerbs on the inside and outside of real corners
  {
    const [kc, kg] = T.canvas(64, 128); kg.fillStyle = '#ecece6'; kg.fillRect(0, 0, 64, 128); kg.fillStyle = id === 'city' ? '#f6ae14' : '#cf1f1b'; kg.fillRect(0, 0, 64, 64); for (let i = 0; i < 500; i++) { kg.fillStyle = `rgba(30,30,30,${rand() * .25})`; kg.fillRect(rand() * 64, rand() * 128, 6, 2); }
    const mat = std({ map: T.tex(kc), roughness: .7 }); let st = -1;
    for (let i = 0; i <= n; i++) { const on = i < n && Math.abs(track.k[i]) > .0062; if (on && st < 0) st = i; if (!on && st >= 0) { const a = Math.max(0, st - 3), b = Math.min(n, i + 3); st = -1; for (const s of [-1, 1]) { const pr = [[hw - .75, .015], [hw - .1, .1], [hw + .55, .015]].map(([l, y]) => [l * s, y]); add(new THREE.Mesh(ribbon(s < 0 ? pr.reverse() : pr, a, b, { vLen: 3.4 }), mat)); } } }
  }

  // ---- instancing -------------------------------------------------------------------------------
  const mat4 = (x, y, z, ry = 0, s = 1, sy = s, rx = 0) => new M4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')), new V3(s, sy, s));
  function inst(geo, mat, list, { cast = true, recv = true, grid = 4, colors = null, quiet = false } = {}) {
    const ch = {}; list.forEach((m, i) => { const k = Math.floor((m.elements[12] + 1100) / 2200 * grid) + '_' + Math.floor((m.elements[14] + 1100) / 2200 * grid); (ch[k] ||= []).push(i); });
    for (const ids of Object.values(ch)) { const im = new THREE.InstancedMesh(geo, mat, ids.length); ids.forEach((id, j) => { im.setMatrixAt(j, list[id]); if (colors) im.setColorAt(j, colors[id]); }); im.computeBoundingSphere(); add(im, cast, recv); if (quiet) hush(im); }
  }
  const yawAt = (i) => Math.atan2(track.tx[i], track.tz[i]), vc = std({ vertexColors: true });
  const inRange = (key, i, pad = 0) => track.ranges[key].some(([a, b]) => i >= a - pad && i <= b + pad);

  // ---- barriers ---------------------------------------------------------------------------------
  if (map.barrier === 'rail') {
    const mat = std({ color: 0xc3c9ce, metalness: .85, roughness: .62, roughnessMap: T.ground('gravel').orm, side: THREE.DoubleSide }), w = track.wall, posts = [];
    for (const s of [-1, 1]) add(new THREE.Mesh(ribbon([[w, .42], [w - .1, .5], [w - .1, .58], [w, .66], [w - .1, .74], [w - .1, .84], [w, .92]].map(([l, y]) => [l * s, y]), 0, n, { vLen: 4 }), mat), true);
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) { track.point(i, s * (w + .12), q); posts.push(mat4(q.x, q.y + .35, q.z, yawAt(i))); }
    inst(box(.14, 1.1, .16), std({ color: 0x7c8388, metalness: .5, roughness: .6 }), posts, { cast: false });
  } else {
    const w = track.wall, mat = std({ map: T.concrete(), normalMap: T.concrete().normal, roughnessMap: T.concrete().orm, aoMap: T.concrete().orm, roughness: night ? .7 : 1, color: 0x8d8f98 });
    for (const s of [-1, 1]) { const pr = [[w - .22, 0], [w - .16, .28], [w, .42], [w + .06, .98], [w + .3, .98], [w + .5, 0]].map(([l, y]) => [l * s, y]); add(new THREE.Mesh(ribbon(s < 0 ? pr.reverse() : pr, 0, n, { vLen: 4, flip: true }), Object.assign(mat, { side: THREE.DoubleSide })), true);
      add(new THREE.Mesh(ribbon([[(w + .03) * s, .86], [(w + .03) * s, .93]], 0, n), new THREE.MeshBasicMaterial({ color: new THREE.Color(s < 0 ? 0xff2d5e : 0x26c6ff).multiplyScalar(1.7), side: THREE.DoubleSide })), false, false); }
  }

  // ---- bridges ----------------------------------------------------------------------------------
  const conc = std({ map: T.concrete(), normalMap: T.concrete().normal, roughnessMap: T.concrete().orm, aoMap: T.concrete().orm, roughness: 1, side: THREE.DoubleSide });
  for (const [a, b] of track.ranges.bridge) {
    const w = hw + 3.1; add(new THREE.Mesh(ribbon([[-w, .02], [-w, -1.5], [-w + 3, -2.6], [w - 3, -2.6], [w, -1.5], [w, .02]], a, b, { vLen: 8, uFull: false }), conc), true);
    const piers = []; for (let i = a + 5; i < b - 3; i += 11) { track.point(i, 0, q); const y0 = Math.min(heightAt(q.x, q.z), q.y - 4) - 3, h = q.y - 2.4 - y0; for (const s of [-6, 6]) { track.point(i, s, q); piers.push(mat4(q.x, y0 + h / 2, q.z, yawAt(i), 1, h)); } }
    inst(new THREE.CylinderGeometry(1.1, 1.3, 1, 12), conc, piers);
    if (id === 'coast') { // cable-stayed towers
      const red = std({ color: 0xc23b22, roughness: .5, metalness: .2 }), cab = []; for (const f of [.27, .73]) {
        const i = Math.round(a + (b - a) * f), yaw = yawAt(i), g = new THREE.Group(); track.point(i, 0, q); g.position.set(q.x, q.y, q.z); g.rotation.y = yaw;
        const H2 = 52, t = add(new THREE.Mesh(merge([part(box(2, H2 + 20, 3), 0xffffff, -16.5, H2 / 2 - 10, 0, 0, 0, -.05), part(box(2, H2 + 20, 3), 0xffffff, 16.5, H2 / 2 - 10, 0, 0, 0, .05), part(box(31, 2, 2.4), 0xffffff, 0, H2 * .55, 0), part(box(30, 2.4, 2.6), 0xffffff, 0, H2 - 3, 0), part(box(35, 2.4, 3), 0xffffff, 0, -3.2, 0)]), red), true); group.remove(t); g.add(t); group.add(g);
        for (const s of [-1, 1]) for (let k = 3; k <= 21; k += 3) for (const dir of [-1, 1]) { const o = track.point(i + dir * k, s * (hw + 3), {}), p1 = new V3(o.x, o.y, o.z), p0 = new V3(s * -14.4, H2 - 2 - k * .5, 0).applyAxisAngle(UP, yaw).add(g.position), m = p0.clone().add(p1).multiplyScalar(.5), dV = p1.clone().sub(p0); cab.push(new M4().compose(m, new THREE.Quaternion().setFromUnitVectors(UP, dV.clone().normalize()), new V3(1, dV.length(), 1))); }
      }
      inst(new THREE.CylinderGeometry(.09, .09, 1, 5, 1, true), std({ color: 0xe8e4da, roughness: .5 }), cab, { grid: 1 });
    }
  }

  // ---- tunnels ----------------------------------------------------------------------------------
  for (const [a, b] of track.ranges.tunnel) {
    const w = hw + 3.4, inner = [], outer = []; for (let j = 0; j <= 14; j++) { const t = j / 14 * Math.PI, c = Math.cos(t), s = Math.sin(t), f = (v) => Math.sign(v) * Math.abs(v) ** .62; inner.push([-w * f(c), 9.4 * f(s) - .4]); outer.push([-(w + 1.4) * f(c), 11 * f(s) - 2.4 * (s < .05)]); }
    const mi = std({ map: T.concrete(), normalMap: T.concrete().normal, roughnessMap: T.concrete().orm, color: night ? 0x565c70 : 0xb8b2a6, roughness: 1, envMapIntensity: .3, side: THREE.BackSide }); mi.side = THREE.DoubleSide;
    const mk = (pr, m) => add(new THREE.Mesh(ribbon(pr, a, b, { vLen: 9, uFull: false }), m), true);
    mk(inner, mi); const rockT = T.ground(id === 'city' ? 'pavement' : map.rock); mk(outer, std({ map: rockT.map, normalMap: rockT.normal, side: THREE.DoubleSide, roughness: 1 }));
    for (const e of [a, b]) { const p = [], ix = []; for (let j = 0; j <= 14; j++) for (const pr of [inner, outer]) { track.point(e, pr[j][0], q); p.push(q.x, q.y + pr[j][1], q.z); } for (let j = 0; j < 14; j++) ix.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); add(new THREE.Mesh(g, std({ color: night ? 0x3a4056 : 0xa8a094, side: THREE.DoubleSide }))); }
    const L = [[-6, 8.55], [6, 8.55]]; for (const [l, y] of L) add(new THREE.Mesh(ribbon([[l - .35, y - .3], [l + .35, y - .3]], a, b), new THREE.MeshBasicMaterial({ color: new THREE.Color(night ? 0x7fe0ff : 0xffd9a0).multiplyScalar(2.2), side: THREE.DoubleSide })), false, false);
  }

  // ---- start area -------------------------------------------------------------------------------
  {
    const g = new THREE.Group(); track.point(0, 0, q); g.position.set(q.x, q.y, q.z); g.rotation.y = yawAt(0);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2 - 1, 3).rotateX(-Math.PI / 2), std({ map: T.checker(22, 3), polygonOffset: true, polygonOffsetFactor: -4, roughness: .7 })); line.position.y = .03; line.receiveShadow = true; g.add(line);
    const [bc, bg] = T.canvas(2048, 256); bg.fillStyle = '#d7201c'; bg.fillRect(0, 0, 2048, 256); for (const x0 of [0, 1792]) for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { bg.fillStyle = (x + y) % 2 ? '#fff' : '#141416'; bg.fillRect(x0 + x * 64, y * 64, 64, 64); }
    bg.fillStyle = '#fff'; bg.textAlign = 'center'; bg.font = 'italic 800 190px "Barlow Condensed","Arial Narrow",sans-serif'; bg.fillText('Redline Express', 1024, 192);
    const sign = new THREE.Mesh(box(hw * 2 + 6, 3.4, .5), [0, 0, 0, 0, 1, 1].map((k) => (k ? std({ map: T.tex(bc, { repeat: false }), roughness: .6, emissiveMap: T.tex(bc, { repeat: false }), emissive: 0xffffff, emissiveIntensity: night ? .6 : 0 }) : std({ color: 0x9c1512 })))); sign.position.y = 9.2; sign.castShadow = true; g.add(sign);
    const st = []; for (const s of [-1, 1]) for (const [ox, oz] of [[0, -.7], [0, .7], [1.4, -.7], [1.4, .7]]) st.push(part(new THREE.CylinderGeometry(.13, .13, 14, 8), 0xd8dade, s * (hw + 3.2 + ox), 4, oz)); for (const s of [-1, 1]) for (let y = 0; y < 9; y++) st.push(part(new THREE.CylinderGeometry(.06, .06, 2, 5), 0xb8bcc2, s * (hw + 3.9), y * 1.25, .7, 0, 0, y % 2 ? .8 : -.8));
    const truss = new THREE.Mesh(merge(st), std({ vertexColors: true, metalness: .7, roughness: .4 })); truss.castShadow = true; g.add(truss); group.add(g);
    const crowd = T.crowdTexture(), stands = [], fronts = [], roofs = [];
    for (const s of [-1, 1]) for (const i of [-26, -14, 8, 20]) { track.point(i, s * (hw + 11.5), q); const o = mat4(q.x, q.y - .4, q.z, yawAt((i + n) % n) + (s > 0 ? Math.PI / 2 : -Math.PI / 2)); (stands.push(o)); }
    for (let k = 0; k < 6; k++) { stands.length && fronts.push(part(box(40, 1, 1.3), 0x9aa0a8, 0, .5 + k * .95, -k * 1.3)); }
    fronts.push(part(box(40, 10, .4), 0xd7201c, 0, 3.6, -8.2), part(box(41, .35, 9.5), 0xf2f2ee, 0, 10.2, -4.6, .08)); for (const x of [-19, 0, 19]) fronts.push(part(new THREE.CylinderGeometry(.16, .16, 11, 6), 0xd8dade, x, 5, -7.6));
    inst(merge(fronts), vc, stands, { grid: 1 });
    for (let k = 0; k < 6; k++) { const p = new THREE.PlaneGeometry(39, 1.25); const u = p.attributes.uv; for (let i = 0; i < 4; i++) u.setXY(i, u.getX(i) * 2.2 + k * .37, u.getY(i) * .25 + (k % 4) * .25); p.translate(0, 1.55 + k * .95, -k * 1.3 - .1); roofs.push(p); }
    const cm = std({ map: crowd, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: crowd, emissiveIntensity: night ? .25 : 0 }); inst(merge(roofs), cm, stands, { grid: 1, cast: false });
  }

  // ---- roadside furniture -----------------------------------------------------------------------
  {
    const list = []; for (let i = 0; i < n; i += 5) if (Math.abs(track.k[i]) > .0085 && !inRange('tunnel', i, 2)) { const s = track.k[i] > 0 ? -1 : 1; track.point(i, s * (hw + 3.6), q); list.push({ i, s, m: mat4(q.x, q.y + 1.7, q.z, yawAt(i) + Math.PI + s * .35) }); }
    const ct = T.chevron(), mk = (flip) => { const p = new THREE.PlaneGeometry(3.4, 1.7); if (flip) { const u = p.attributes.uv; for (let i = 0; i < 4; i++) u.setX(i, 1 - u.getX(i)); } return p; };
    const m = std({ map: ct, side: THREE.DoubleSide, roughness: .5, emissive: 0xffffff, emissiveMap: ct, emissiveIntensity: night ? .5 : .08 });
    for (const s of [-1, 1]) { const l = list.filter((o) => o.s === s).map((o) => o.m); if (l.length) inst(mk(s > 0), m, l, { grid: 2 }); }
    if (list.length) inst(merge([part(box(.12, 2.4, .1), 0x777c82, -1.1, -1.2, -.08), part(box(.12, 2.4, .1), 0x777c82, 1.1, -1.2, -.08)]), vc, list.map((o) => o.m), { grid: 2 });
  }
  const lampsAt = []; { const step = map.lamps ? Math.round(map.lamps / track.ds) : 0; if (step) for (let i = 4, s = 1; i < n; i += step, s = -s) if (!inRange('tunnel', i, 1)) lampsAt.push([i, s]); }
  if (lampsAt.length) {
    const pole = merge([part(new THREE.CylinderGeometry(.09, .16, 10, 8), 0x3a3f46, 0, 5, 0), part(box(3.6, .12, .14), 0x3a3f46, -1.7, 9.95, 0), part(box(1.3, .16, .42), 0x2c3036, -3.4, 9.9, 0)]), P = [], pools = [];
    for (const [i, s] of lampsAt) { track.point(i, s * (hw + 3.7), q); P.push(mat4(q.x, q.y - .3, q.z, yawAt(i) + (s > 0 ? Math.PI : 0))); track.point(i, s * (hw - .5), q); pools.push(new M4().compose(new V3(q.x, q.y + .06, q.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.atan(track.slope[i]), yawAt(i), Math.atan(track.bank[i]), 'YXZ')), new V3(1, 1, 1))); }
    inst(pole, vc, P); inst(part(box(1.1, .07, .34), 0xffffff, -3.4, 9.78, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc37a).multiplyScalar(night ? 3.2 : 1.6) }), P, { cast: false });
    if (night && quality) { // light hanging in the wet air under each lamp
      const cone = new THREE.CylinderGeometry(.35, 6.2, 9.8, 20, 1, true).translate(-3.4, 4.9, 0), cm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: 'varying vec3 n,v;varying float h;void main(){h=position.y/9.8;vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.);v=-p.xyz;n=mat3(modelViewMatrix)*mat3(instanceMatrix)*normal;gl_Position=projectionMatrix*p;}', fragmentShader: 'varying vec3 n,v;varying float h;void main(){float f=pow(abs(dot(normalize(n),normalize(v))),2.6);gl_FragColor=vec4(vec3(1.,.62,.3)*f*h*h*.17*smoothstep(2.,14.,length(v))*smoothstep(260.,60.,length(v)),1.);}' }); inst(cone, cm, P, { cast: false, recv: false, quiet: true });
    }
    if (night) inst(new THREE.PlaneGeometry(22, 26).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: T.softDot(), color: 0xff9a48, transparent: true, opacity: .3, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), pools, { cast: false, recv: false });
  }
  for (let k = 0, i = 34; i < n - 20; i += 62 + (rand() * 26 | 0), k++) if (!inRange('tunnel', i, 6) && !inRange('bridge', i, 3)) { // billboards
    const s = k % 2 ? 1 : -1, g = new THREE.Group(); track.point(i, s * (hw + 9), q); g.position.set(q.x, q.y - 1.5, q.z); g.rotation.y = yawAt(i) + Math.PI + s * .5;
    const t = T.adTexture(k), b = new THREE.Mesh(box(11, 5.5, .3), std({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: night ? .7 : .06, roughness: .6 })); b.position.y = 7.5; b.castShadow = true; const l = new THREE.Mesh(merge([part(box(.35, 6, .35), 0x4a4f56, -3.6, 2.4, 0), part(box(.35, 6, .35), 0x4a4f56, 3.6, 2.4, 0), part(box(11.4, 5.9, .2), 0x2b2e33, 0, 7.5, -.12)]), vc); l.castShadow = true; g.add(b, l); group.add(g);
  }
  { // bus stops, naturally
    const A = [], shel = merge([part(box(6, .16, 2.2), 0xd7201c, 0, 2.7, 0), part(box(.12, 2.7, .12), 0x8a9098, -2.8, 1.35, .9), part(box(.12, 2.7, .12), 0x8a9098, 2.8, 1.35, .9), part(box(.12, 2.7, .12), 0x8a9098, -2.8, 1.35, -.9), part(box(.12, 2.7, .12), 0x8a9098, 2.8, 1.35, -.9), part(box(4.4, .12, .6), 0x8a5a34, 0, .6, -.6), part(box(5.6, 1.6, .05), 0x9fc3d4, 0, 1.5, -.95), part(box(.1, 3.4, .1), 0x4a4f56, 3.8, 1.7, .8), part(box(.9, .9, .08), 0xf6ae14, 3.8, 3.2, .8), ...[[-1.4, 0x2d6fb5], [-.4, 0xc9443a], [1.1, 0x3b8f5a]].flatMap(([x, c]) => [part(new THREE.CapsuleGeometry(.24, .8, 3, 7), c, x, .95, .2), part(new THREE.SphereGeometry(.17, 8, 6), 0xc98f65, x, 1.78, .2)])]);
    for (let i = 50; i < n - 25; i += 84) if (!inRange('tunnel', i, 5) && !inRange('bridge', i, 5)) { const s = (i / 84 | 0) % 2 ? 1 : -1; track.point(i, s * (hw + 5), q); A.push(mat4(q.x, q.y - .55, q.z, yawAt(i) + (s > 0 ? Math.PI / 2 : -Math.PI / 2))); }
    if (A.length) inst(shel, vc, A);
  }

  // ---- scenery ----------------------------------------------------------------------------------
  function scatter(count, d0, d1, ok) { const out = []; for (let tries = 0; out.length < count && tries < count * 12; tries++) { const i = rand() * n | 0, s = rand() < .5 ? -1 : 1, lat = s * (d0 + (d1 - d0) * rand() ** 1.7); track.point(i, lat, q); const x = q.x + rand() * 4, z = q.z + rand() * 4, d = distAt(x, z); if (d < d0 - 1) continue; const y = heightAt(x, z); if (ok && !ok(x, y, z, d)) continue; out.push([x, y, z]); } return out; }
  const slopeAt = (x, z) => Math.max(Math.abs(heightAt(x + 4, z) - heightAt(x - 4, z)), Math.abs(heightAt(x, z + 4) - heightAt(x, z - 4))) / 8;
  const bump = (g, a, f, seed = 1) => { const p = g.attributes.position, v = new V3(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 1 + (noise(v.x * f + 50 + v.z * 1.7, v.y * f + 50, seed) - .5) * a; p.setXYZ(i, v.x * k, v.y * k, v.z * k); } g.computeVertexNormals(); return g; };
  const grass = (kind, count, col = 0xffffff) => { const cards = merge([new THREE.PlaneGeometry(2.6, 1.3).translate(0, .6, 0), new THREE.PlaneGeometry(2.6, 1.3).translate(0, .6, 0).rotateY(1.57)]), nm = cards.attributes.normal; for (let i = 0; i < nm.count; i++) nm.setXYZ(i, 0, 1, 0); inst(cards, sss(std({ map: T.leafCard(kind), alphaTest: .4, alphaToCoverage: quality > 0, side: THREE.DoubleSide, color: col }), { color: kind === 'dry' ? 0xffd890 : 0xe4ff8a, through: 1.5, wrap: .6 }), scatter(count * density | 0, hw + 7, 60, (x, y, z) => y > 2.2 && slopeAt(x, z) < .6).map(([x, y, z]) => mat4(x, y - .1, z, rand() * 6, .45 + rand() * .6)), { cast: false, grid: 6, quiet: true }); };
  const rocks = (kind, count, big, tone = 1.7) => { const col = new THREE.Color(tone, tone, tone); const g = bump(new THREE.IcosahedronGeometry(1, 2), .9, 1.6), t = T.ground(kind); inst(g, std({ map: t.map, normalMap: t.normal, roughnessMap: t.orm, aoMap: t.orm, roughness: 1, color: col }), scatter(count * density | 0, hw + 10, 170).map(([x, y, z]) => { const s = .7 + rand() ** 3 * big; return mat4(x, y, z, rand() * 6, s, s * (.6 + rand() * .5)); })); };

  if (id === 'coast') {
    const trunk = new THREE.CylinderGeometry(.16, .3, 9, 7, 6).translate(0, 4.5, 0), p = trunk.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + (p.getY(i) / 9) ** 2 * 1.5);
    const fr = []; for (let k = 0; k < 13; k++) { const f = new THREE.PlaneGeometry(4.6, 1.9, 5, 2), fp = f.attributes.position; f.translate(2.3, 0, 0); for (let i = 0; i < fp.count; i++) { const t = fp.getX(i) / 4.6; fp.setZ(i, Math.sin(t * 2.4) * (k % 2 ? 1.1 : .3) - t * t * (k % 2 ? 1.2 : 2.7) - Math.abs(fp.getY(i)) * .45); } f.rotateX(-Math.PI / 2).rotateY(k * 2.4).translate(1.5, 9, 0); f.computeVertexNormals(); fr.push(f); }
    const at = scatter(420 * density | 0, hw + 7, 85, (x, y, z) => y > 1.4 && slopeAt(x, z) < .5).map(([x, y, z]) => mat4(x, y - .2, z, rand() * 6, .75 + rand() * .6));
    inst(trunk, std({ color: 0xb09070, map: T.ground('rock').map, normalMap: T.ground('rock').normal }), at); inst(merge(fr), sss(std({ map: T.leafCard('palm'), alphaTest: .35, alphaToCoverage: quality > 0, side: THREE.DoubleSide, roughness: .55 }), { color: 0xd8ff70, through: 2.2, wrap: .5 }), at);
    const bush = merge([0, 1, 2].map((k) => part(bump(new THREE.IcosahedronGeometry(1.1 - k * .15, 1), .8, 2, k), [0x5b6b2c, 0x6c7a35, 0x4c5e28][k], (k - 1) * 1.1, .5, k * .4)));
    inst(bush, sss(std({ vertexColors: true, map: T.ground('grass').map, normalMap: T.ground('grass').normal, normalScale: new THREE.Vector2(2, 2), color: 0xffffff }), { color: 0xd8ff80, through: .9, wrap: .7 }), scatter(700 * density | 0, hw + 9, 200, (x, y) => y > 3).map(([x, y, z]) => mat4(x, y, z, rand() * 6, .7 + rand() * 1.5)));
    grass('grass', 5200, 0xd8e6a0); rocks('rock', 220, 5);
    // hillside town
    const kinds = ['pastel', 'pink', 'white'], sets = kinds.map(() => []), roofs = [], spots = scatter(130, hw + 24, 210, (x, y, z) => y > 3 && slopeAt(x, z) < .4), used = [];
    for (const [x, y, z] of spots) { if (used.some(([a, b]) => Math.hypot(a - x, b - z) < 21)) continue; used.push([x, z]); const w = 9 + rand() * 6, d = 9 + rand() * 4, h = 7 + (rand() * 3 | 0) * 3.5, ry = rand() * 6; sets[rand() * 3 | 0].push(uvBox(w, h + 5, d, 26, 56).rotateY(ry).translate(x, y + h / 2 - 2.5, z)); const r = new THREE.ConeGeometry(.72 * Math.max(w, d), 3, 4, 1).rotateY(Math.PI / 4); r.scale(w / Math.max(w, d) * 1.08, 1, d / Math.max(w, d) * 1.08); roofs.push(part(r, [0xb5532f, 0xa04626, 0xc26a3e][rand() * 3 | 0]).rotateY(ry).translate(x, y + h + 1.5, z)); }
    sets.forEach((l, k) => { if (l.length) { const f = T.facade(kinds[k], k + 4); add(new THREE.Mesh(merge(l), std({ map: f.map, emissiveMap: f.glow, emissive: 0xffffff, emissiveIntensity: .35, normalMap: f.normal, roughnessMap: f.orm, metalnessMap: f.orm, aoMap: f.orm, roughness: 1, metalness: .4 })), true); } }); if (roofs.length) add(new THREE.Mesh(merge(roofs), vc), true);
    const sail = merge([part(new THREE.CylinderGeometry(1.1, .5, 9, 8).rotateZ(Math.PI / 2).scale(1, .6, 1), 0xf4f0e8, 0, .3, 0), part(new THREE.CylinderGeometry(.08, .1, 13, 6), 0xd8c8a8, 0, 6, 0), part(new THREE.ConeGeometry(3.2, 11, 3, 1).scale(1, 1, .06), 0xffffff, 1.6, 6.6, 0)]); inst(sail, std({ vertexColors: true, side: THREE.DoubleSide }), Array.from({ length: 26 }, () => mat4(480 + rand() * 520, -.6, -600 + rand() * 1200, rand() * 6, 1 + rand() * .6)));
  }
  if (id === 'alpine') {
    // spruces built from needle boughs: whorls of drooping cards round a trunk
    const bough = (kind, seed) => { const br = rng(seed), cards = []; for (let k = 0; k < 14; k++) { const f = k / 14, len = 3.3 * (1 - f) ** .8 + .5, y = 1.3 + k * .74, m = 5; for (let i = 0; i < m; i++) { const c = new THREE.PlaneGeometry(len, len * (.85 + f * .3), 2, 2), p = c.attributes.position; c.translate(len / 2, 0, 0); for (let v = 0; v < p.count; v++) { const t = p.getX(v) / len; p.setZ(v, -t * t * len * .34 - Math.abs(p.getY(v)) * .42 + t * .25); } c.rotateX(-Math.PI / 2 + (br() - .5) * .5).rotateY(i / m * 6.283 + k * .8 + br() * .5).translate(0, y + br() * .4, 0); const nn = c.attributes.normal; for (let v = 0; v < p.count; v++) { const n = new V3(p.getX(v), 1.6, p.getZ(v)).normalize(); nn.setXYZ(v, n.x, n.y, n.z); } cards.push(c); } } return merge(cards); };
    const stem = new THREE.CylinderGeometry(.03, .28, 11, 6).translate(0, 5.3, 0), bark = std({ color: 0x6a5442, map: T.ground('rock').map, normalMap: T.ground('rock').normal });
    for (const [kind, c, sd] of [['pineSnow', 850, 1], ['pine', 850, 2]]) { const at = scatter(c * density | 0, hw + 9, 230, (x, y, z) => slopeAt(x, z) < 1.1).map(([x, y, z]) => mat4(x, y - .4, z, rand() * 6, .8 + rand() * 1.1)); inst(bough(kind, sd), sss(std({ map: T.leafCard(kind), alphaTest: .2, alphaToCoverage: quality > 0, side: THREE.DoubleSide, roughness: .8 }), { color: 0xb8e0a0, through: .8, wrap: .35 }), at, { grid: 5 }); inst(stem, bark, at, { grid: 5, cast: false }); }
    rocks('rock', 420, 6, 1.9); grass('dry', 900);
    const cab = [], spots = scatter(40, hw + 20, 70, (x, y, z) => slopeAt(x, z) < .3), w = [];
    const cg = merge([part(box(9, 5, 8), 0x7a4d2c, 0, 2, 0), ...[-1, 1].map((s) => part(box(11, .5, 6.4), 0xf4f8fc, 0, 6, s * 2.7, s * .7)), part(box(1.2, 3, 1.2), 0x6d6a66, 2.6, 7.4, 1.6), part(box(9.2, .3, 8.2), 0x5a3820, 0, 2.4, 0)]), wg = merge([-2.6, 0, 2.6].map((x) => part(box(1.5, 1.4, 8.1), 0xffffff, x, 3.4, 0)));
    for (const [x, y, z] of spots) if (cab.length < 14 && !w.some(([a, b]) => Math.hypot(a - x, b - z) < 30)) { w.push([x, z]); cab.push(mat4(x, y, z, rand() * 6, 1.1)); } inst(cg, vc, cab, { grid: 2 }); inst(wg, new THREE.MeshBasicMaterial({ color: 0xffc070 }), cab, { grid: 2, cast: false });
  }
  if (id === 'canyon') {
    const g = 0x5c7440, cac = merge([part(new THREE.CapsuleGeometry(.42, 5, 4, 9), g, 0, 2.8, 0), part(new THREE.CapsuleGeometry(.28, 1.1, 4, 8), g, .85, 2.7, 0, 0, 0, 1.57), part(new THREE.CapsuleGeometry(.28, 1.8, 4, 8), g, 1.5, 3.7, 0), part(new THREE.CapsuleGeometry(.26, .9, 4, 8), g, -.8, 3.4, 0, 0, 0, 1.57), part(new THREE.CapsuleGeometry(.26, 1.3, 4, 8), g, -1.3, 4.2, 0)]);
    inst(cac, sss(std({ vertexColors: true, map: T.ground('snow').map, normalMap: T.ground('grass').normal }), { color: 0xd8f090, through: .3, wrap: .5 }), scatter(420 * density | 0, hw + 8, 150, (x, y, z) => slopeAt(x, z) < .35).map(([x, y, z]) => mat4(x, y - .2, z, rand() * 6, .7 + rand() * .7)));
    rocks('redrock', 520, 6, 1.35); grass('dry', 2800);
    const hoo = merge([0, 1, 2, 3, 4].map((k) => part(bump(new THREE.CylinderGeometry([2.2, 1.7, 2, 1.4, 2.4][k], [3.4, 2.4, 1.8, 2, 1.7][k], 4.2, 11, 2), .35, 1.1, k), [0xffffff, 0xf2d0b0, 0xffffff, 0xe8b890, 0xffffff][k], 0, 1.6 + k * 4, 0))); inst(hoo, std({ vertexColors: true, map: T.ground('redrock').map, normalMap: T.ground('redrock').normal, roughnessMap: T.ground('redrock').orm, aoMap: T.ground('redrock').orm, roughness: 1 }), scatter(70, hw + 22, 140).map(([x, y, z]) => mat4(x, y - 1, z, rand() * 6, .8 + rand() * 1.1)));
    const ai = track.ranges.bridge[0][0] - 60, arch = new THREE.TorusGeometry(24, 5.5, 9, 26, Math.PI); bump(arch, .18, .16); track.point(ai, 0, q); const a = add(new THREE.Mesh(arch, std({ map: T.ground('redrock').map, normalMap: T.ground('redrock').normal, aoMap: T.ground('redrock').orm })), true); arch.attributes.uv.array.forEach((v, i, A) => { A[i] = v * (i % 2 ? 2 : 6); }); a.position.set(q.x, q.y - 4, q.z); a.rotation.y = yawAt((ai + n) % n);
  }
  if (id === 'city') {
    const kinds = ['glass', 'office', 'brick', 'glass'], sets = kinds.map(() => []), trims = [], shops = [], placed = [], signs = Array.from({ length: 8 }, () => []);
    const put = (x, z, w, d, h, ry, face) => {
      const r = Math.hypot(w, d) / 2; if (placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < (p[2] + r) * .8)) return; if (distAt(x, z) < hw + 5 + Math.min(w, d) / 2 + (face ? 0 : r - Math.min(w, d) / 2)) return; placed.push([x, z, r]);
      const k = rand() * 4 | 0; sets[k].push(uvBox(w, h, d, 17, 50, rand() * 8 | 0).rotateY(ry).translate(x, h / 2, z)); let top = h; if (face) { const sb = box(w + .5, 4.6, d + .5).toNonIndexed(), su = sb.attributes.uv, sn = sb.attributes.normal, so = rand(); for (let i = 0; i < su.count; i++) Math.abs(sn.getY(i)) > .5 ? su.setXY(i, 0, .99) : su.setX(i, su.getX(i) * (Math.abs(sn.getX(i)) > .5 ? d : w) / 34 + so); shops.push(sb.rotateY(ry).translate(x, 2.2, z)); }
      if (h > 45 && rand() < .7) { const h2 = h * (.25 + rand() * .3); sets[k].push(uvBox(w * .68, h2, d * .68, 17, 50).rotateY(ry).translate(x, h + h2 / 2, z)); top += h2; }
      if (rand() < .45) { const c = [0xff2d5e, 0x26c6ff, 0xffb52e, 0xb04bff][rand() * 4 | 0], f = top > h ? .68 : 1; for (const [bx, bz, a, b] of [[0, d * f / 2, w * f, .35], [0, -d * f / 2, w * f, .35], [w * f / 2, 0, .35, d * f], [-w * f / 2, 0, .35, d * f]]) trims.push(part(box(a + .3, .5, b + .3), c, bx, top, bz).rotateY(ry).translate(x, 0, z)); }
      if (face && rand() < .8) { const v = new V3(w / 2 * (rand() < .5 ? -1 : 1) * .8, 0, d / 2 + 1.7).applyAxisAngle(UP, ry); signs[rand() * 8 | 0].push(mat4(x + v.x, 9 + rand() * 8, z + v.z, ry + Math.PI / 2, 1)); }
    };
    for (let i = 0; i < n; i += 7) for (const s of [-1, 1]) { const w = 20 + rand() * 9, d = 18 + rand() * 12, h = 18 + rand() ** 2 * 95; track.point(i, s * (hw + 9 + d / 2), q); put(q.x, q.z, w, d, h, yawAt(i) + (s > 0 ? Math.PI / 2 : -Math.PI / 2), true); }
    for (let k = 0; k < 900; k++) { const x = (rand() - .5) * 1500, z = (rand() - .5) * 1500; if (distAt(x, z) < 48) continue; const s = 22 + rand() * 18; put(x, z, s, s, 40 + rand() ** 2 * 170, (rand() * 2 | 0) * .3, false); }
    sets.forEach((l, k) => { if (!l.length) return; const f = T.facade(kinds[k], k + 11); add(new THREE.Mesh(merge(l), std({ map: f.map, emissiveMap: f.glow, emissive: 0xffffff, emissiveIntensity: 1.25, normalMap: f.normal, roughnessMap: f.orm, metalnessMap: f.orm, aoMap: f.orm, roughness: 1, metalness: 1 })), false); });
    { const st = T.shopfront(); add(new THREE.Mesh(merge(shops), std({ map: st, emissiveMap: st, emissive: 0xffffff, emissiveIntensity: 1.1, roughness: .5 })), false); }
    add(new THREE.Mesh(merge(trims), new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.8, 1.8, 1.8) })), false, false);
    signs.forEach((l, k) => { if (l.length) inst(box(2.6, 10, .4), new THREE.MeshBasicMaterial({ map: T.neonTexture(k), color: new THREE.Color(1.5, 1.5, 1.5) }), l, { grid: 2, cast: false }); });
  }

  // ---- sky, light, fog, weather -------------------------------------------------------------------
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3500, 32, 20), skyDome(map, skyTex)); sky.frustumCulled = false; sky.renderOrder = -10; group.add(sky);
  upd.push((dt, cam, t) => { sky.position.copy(cam.position); sky.material.uniforms.t.value = t; });
  if (map.weather) {
    const rain = map.weather === 'rain', N = ({ rain: 3500, snow: 3200, dust: 500 }[map.weather] * density) | 0, pos = new Float32Array(N * (rain ? 6 : 3)), end = new Float32Array(N * (rain ? 2 : 1));
    for (let i = 0; i < N; i++) { const p = [rand() * 70, rand() * 36, rand() * 70]; pos.set(p, i * (rain ? 6 : 3)); if (rain) { pos.set(p, i * 6 + 3); end[i * 2 + 1] = 1; } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('e', new THREE.BufferAttribute(end, 1));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { t: { value: 0 }, c: { value: new V3() }, v: { value: new V3() }, col: { value: new THREE.Color({ rain: 0xa8b8e0, snow: 0xffffff, dust: 0xf0cda0 }[map.weather]) }, op: { value: { rain: .3, snow: .85, dust: .4 }[map.weather] } },
      vertexShader: `attribute float e;uniform float t;uniform vec3 c,v;varying float a;void main(){vec3 b=vec3(70.,36.,70.);vec3 f=${{ rain: 'vec3(3.,-46.,1.)', snow: 'vec3(2.2+sin(t+position.y),-3.6,1.5)', dust: 'vec3(7.,.4,3.)' }[map.weather]};
        vec3 p=mod(position+f*t-c,b)-b*.5;p+=c;${rain ? 'p-=e*(f-v*.55)*.022;' : ''}vec4 q=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*q;a=smoothstep(36.,14.,-q.z);gl_PointSize=${map.weather === 'dust' ? '40.' : '70.'}/max(1.,-q.z);}`,
      fragmentShader: `uniform vec3 col;uniform float op;varying float a;void main(){float s=1.;${rain ? '' : 's=smoothstep(.5,.1,length(gl_PointCoord-.5));'}gl_FragColor=vec4(col,op*a*s);\n#include <colorspace_fragment>\n}` });
    const w = rain ? new THREE.LineSegments(g, m) : new THREE.Points(g, m); w.frustumCulled = false; hush(w); group.add(w); const last = new V3();
    upd.push((dt, cam, t) => { m.uniforms.t.value = t; if (dt > 0) m.uniforms.v.value.copy(cam.position).sub(last).divideScalar(dt).clampLength(0, 70); last.copy(cam.position); m.uniforms.c.value.copy(cam.position); w.visible = !inRange('tunnel', cam.userData.i ?? -99, -1); });
  }
  if (map.weather === 'rain' && quality) { // drops bursting on the road ahead
    const N = 900, p = new Float32Array(N * 3); for (let i = 0; i < N; i++) p.set([(rand() * 2 - 1) * (hw + 2), rand() * 70, rand()], i * 3); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p.slice(), 3)); g.setAttribute('k', new THREE.BufferAttribute(p, 3));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { t: { value: 0 } }, vertexShader: 'attribute vec3 k;uniform float t;varying float a;void main(){a=fract(t*2.6+k.z);vec4 q=modelViewMatrix*vec4(position+vec3(0.,.05+a*.16,0.),1.);gl_Position=projectionMatrix*q;gl_PointSize=(30.+a*85.)/max(1.,-q.z);}', fragmentShader: 'varying float a;void main(){vec2 p=(gl_PointCoord-.5)*vec2(2.,3.2);float r=length(p);gl_FragColor=vec4(.7,.78,1.,(smoothstep(.3,.0,abs(r-.2-a*.5)))*(1.-a)*.2*smoothstep(2.,8.,5.+a));}' }), o = hush(new THREE.Points(g, m)); o.frustumCulled = false; group.add(o); const c = {}, at = g.attributes.position; let from = -99;
    upd.push((dt, cam, t) => { m.uniforms.t.value = t; const i = cam.userData.i ?? 0; o.visible = !inRange('tunnel', i + 4, 2); if (Math.abs(i - from) < 2) return; from = i; for (let j = 0; j < N; j++) { track.at(i * track.ds - 8 + p[j * 3 + 1], p[j * 3], c); at.setXYZ(j, c.x, c.y, c.z); } at.needsUpdate = true; });
  }
  const sun = new THREE.DirectionalLight(...map.sunLight), hemi = new THREE.HemisphereLight(...map.hemi), dir = new V3(...map.sky.sunDir).normalize(); group.add(sun, sun.target, hemi);
  if (quality) { sun.castShadow = true; const r = SUN.half; sun.shadow.mapSize.setScalar([0, 1024, 2048, 4096][quality]); sun.shadow.radius = 2.4; Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: SUN.near, far: SUN.far }); sun.shadow.bias = -.0004; sun.shadow.normalBias = .08; }
  const tmp = new V3(); upd.push((dt, cam) => { cam.getWorldDirection(tmp).setY(0).normalize().multiplyScalar(38).add(cam.position); const g = 124 / sun.shadow.mapSize.x * 4; tmp.set(Math.round(tmp.x / g) * g, Math.round(tmp.y / g) * g, Math.round(tmp.z / g) * g); sun.target.position.copy(tmp); sun.position.copy(tmp).addScaledVector(dir, 200); });

  return { group, heightAt, sky, sun, fog: new THREE.FogExp2(...map.fog), update: (dt, cam, t) => upd.forEach((f) => f(dt, cam, t)),
    envScene() { const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.SphereGeometry(90, 32, 20), skyDome(map, skyTex))); if (night) for (let i = 0; i < 26; i++) { const a = i / 26 * 6.28 + rand() * .2, b = new THREE.Mesh(box(3 + rand() * 7, 2 + rand() * 16, 2), new THREE.MeshBasicMaterial({ color: new THREE.Color([0xff2d5e, 0x26c6ff, 0xffb060, 0xb04bff][i % 4]).multiplyScalar(2.6) })); b.position.set(Math.cos(a) * 62, rand() * 22, Math.sin(a) * 62); b.lookAt(0, 0, 0); s.add(b); } return s; },
    dispose() { const seen = new Set(); group.traverse((o) => { o.geometry?.dispose(); o.dispose?.(); for (const m of [].concat(o.material || [])) seen.add(m); }); seen.forEach((m) => m.dispose()); } };
}
const hashA = (x) => { const s = Math.sin(Math.round(x * 100) * 12.9898) * 43758.5453; return s - Math.floor(s); };
function uvBox(w, h, d, tw, th, off = 0) { const g = box(w, h, d).toNonIndexed(), u = g.attributes.uv, n = g.attributes.normal; for (let i = 0; i < u.count; i++) { if (Math.abs(n.getY(i)) > .5) { u.setXY(i, .004, .004); continue; } const s = Math.abs(n.getX(i)) > .5 ? d : w; u.setXY(i, u.getX(i) * Math.max(1, Math.round(s / tw * 8)) / 8 + off / 8, u.getY(i) * Math.max(1, Math.round(h / th * 16)) / 16); } return g; }
