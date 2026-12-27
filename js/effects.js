// Smoke, sparks and tyre marks. Fixed-size pools, no allocation while racing.
import * as THREE from 'three';
import { softDot } from './textures.js';

class Pool {
  constructor(n, additive) {
    this.n = n; this.i = 0; const g = this.g = new THREE.BufferGeometry(); this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3); this.c = new Float32Array(n * 4); this.s = new Float32Array(n); this.life = new Float32Array(n); this.max = new Float32Array(n).fill(1); this.grow = new Float32Array(n); this.a = new Float32Array(n); this.grav = new Float32Array(n);
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); g.setAttribute('c', new THREE.BufferAttribute(this.c, 4)); g.setAttribute('s', new THREE.BufferAttribute(this.s, 1));
    this.o = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { m: { value: softDot() }, h: { value: 800 } }, vertexShader: 'attribute vec4 c;attribute float s;uniform float h;varying vec4 k;void main(){k=c;vec4 q=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*q;gl_PointSize=min(420.,s*h/max(.5,-q.z));}', fragmentShader: 'uniform sampler2D m;varying vec4 k;void main(){float a=texture2D(m,gl_PointCoord).a*k.a;if(a<.004)discard;gl_FragColor=vec4(k.rgb,a);\n#include <colorspace_fragment>\n}' })); this.o.frustumCulled = false;
  }
  add(x, y, z, vx, vy, vz, size, grow, life, r, g, b, a, grav = 0) { const i = this.i = (this.i + 1) % this.n; this.p.set([x, y, z], i * 3); this.v.set([vx, vy, vz], i * 3); this.c.set([r, g, b, a], i * 4); this.s[i] = size; this.grow[i] = grow; this.life[i] = this.max[i] = life; this.a[i] = a; this.grav[i] = grav; }
  update(dt) { for (let i = 0; i < this.n; i++) { if (this.life[i] <= 0) { this.c[i * 4 + 3] = 0; continue; } this.life[i] -= dt; const k = i * 3; this.v[k + 1] -= this.grav[i] * dt; for (let j = 0; j < 3; j++) this.p[k + j] += this.v[k + j] * dt; this.s[i] += this.grow[i] * dt; this.c[i * 4 + 3] = this.a[i] * Math.max(0, this.life[i] / this.max[i]); } for (const k of ['position', 'c', 's']) this.g.attributes[k].needsUpdate = true; }
}
export class Effects {
  constructor(scene, map) {
    this.smoke = new Pool(420, false); this.spark = new Pool(320, true); this.tint = { snow: [.93, .96, 1], sand: [.86, .66, .46], grass: [.82, .8, .76], pavement: [.5, .52, .6] }[map.ground]; this.wet = map.id === 'city';
    const N = this.N = 1500; this.sp = new Float32Array(N * 12); this.sa = new Float32Array(N * 16); const ix = new Uint16Array(N * 6); for (let i = 0; i < N; i++) ix.set([0, 1, 2, 1, 3, 2].map((q) => q + i * 4), i * 6);
    const g = this.sg = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.sp, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.sa, 4)); g.setIndex(new THREE.BufferAttribute(ix, 1));
    this.skid = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, side: THREE.DoubleSide })); this.skid.frustumCulled = false; this.si = 0; this.last = new Map(); scene.add(this.smoke.o, this.spark.o, this.skid); this.scene = scene; this.t = 0;
  }
  wheel(b, sx, z) { const c = Math.cos(b.yaw), s = Math.sin(b.yaw), x = sx * (b.spec.W / 2 - .2); return [b.x + c * x + s * z, b.y, b.z - s * x + c * z]; }
  bus(b, dt) {
    const v = Math.hypot(b.vx, b.vz), sliding = !b.air && v > 9 && (b.drift || (b.in.brake > .6 && v > 14) || (b.in.gas && b.vf < 9 && b.vf > 1)), k = Math.min(1, .35 + Math.abs(b.slip) * 1.6);
    for (const sx of [-1, 1]) { const key = b.name + sx, q = this.wheel(b, sx, b.spec.axles[0]); const l = this.last.get(key);
      if (sliding && !b.off) { if (l && Math.hypot(q[0] - l[0], q[2] - l[2]) > .7) { if (Math.hypot(q[0] - l[0], q[2] - l[2]) < 6) { const dx = q[0] - l[0], dz = q[2] - l[2], d = Math.hypot(dx, dz), nx = -dz / d * .17, nz = dx / d * .17, i = this.si = (this.si + 1) % this.N; this.sp.set([l[0] - nx, l[1] + .045, l[2] - nz, l[0] + nx, l[1] + .045, l[2] + nz, q[0] - nx, q[1] + .045, q[2] - nz, q[0] + nx, q[1] + .045, q[2] + nz], i * 12); for (let j = 0; j < 4; j++) this.sa.set([.01, .01, .012, .55 * k], i * 16 + j * 4); this.sg.attributes.position.needsUpdate = this.sg.attributes.color.needsUpdate = true; } this.last.set(key, q); } else if (!l) this.last.set(key, q); } else this.last.delete(key);
      const t = this.wet ? [.55, .6, .72] : [.9, .9, .92]; if (sliding && Math.random() < dt * 34) this.smoke.add(q[0], q[1] + .3, q[2], b.vx * .2 + (Math.random() - .5) * 2, 1 + Math.random(), b.vz * .2 + (Math.random() - .5) * 2, 1.1, 3.4, 1.1, ...t, .36 * k);
      if (b.off && v > 10 && Math.random() < dt * 40) this.smoke.add(q[0], q[1] + .2, q[2], b.vx * .3, 1.4, b.vz * .3, .9, 4, 1, ...this.tint, .5);
      if (this.wet && v > 24 && Math.random() < dt * 40) this.smoke.add(q[0], q[1] + .4, q[2], b.vx * .72 + (Math.random() - .5) * 3, 1.6, b.vz * .72 + (Math.random() - .5) * 3, 1.4, 6, .5, .5, .54, .66, .055); }
  }
  sparks(x, y, z, vx, vz, n) { for (let i = 0; i < n; i++) this.spark.add(x, y + Math.random() * 1.2, z, vx * .7 + (Math.random() - .5) * 11, 1 + Math.random() * 6, vz * .7 + (Math.random() - .5) * 11, .05 + Math.random() * .06, 0, .35 + Math.random() * .5, 3, 1.5, .4, 1, 16); }
  puff(x, y, z, n, vx = 0, vz = 0) { for (let i = 0; i < n; i++) this.smoke.add(x, y + .6, z, vx * .5 + (Math.random() - .5) * 9, 1 + Math.random() * 3, vz * .5 + (Math.random() - .5) * 9, 1, 4, 1.2, ...this.tint, .5); }
  update(dt, h) { this.smoke.o.material.uniforms.h.value = this.spark.o.material.uniforms.h.value = h; this.smoke.update(dt); this.spark.update(dt); }
  dispose() { this.scene.remove(this.smoke.o, this.spark.o, this.skid); for (const o of [this.smoke.o, this.spark.o, this.skid]) { o.geometry.dispose(); o.material.dispose(); } }
}
