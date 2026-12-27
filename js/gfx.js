// Rendering beyond stock Three.js: baked HDR sky, contact-hardening soft shadows, ambient occlusion,
// volumetric light, planar mirrors, per-object motion blur, translucency and colour grading.
import * as THREE from 'three';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';

const V3 = THREE.Vector3, V2 = THREE.Vector2, M4 = THREE.Matrix4, chunk = THREE.ShaderChunk;
const SUN = { half: 62, near: 10, far: 420 }; export { SUN };

// ---- soft shadows: search for the blocker, then blur more the further away it is (PCSS) -------------------
{
  const src = chunk.shadowmap_pars_fragment, hard = src.lastIndexOf('float depth = textureLod( shadowMap, shadowCoord.xy, 0.0 ).r;'), end = src.indexOf('#endif', hard) + 6;
  if (hard > 0) chunk.shadowmap_pars_fragment = src.slice(0, hard) + `
    float ph = fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2832, z = shadowCoord.z, bl = 0., nb = 0.;
    for (int i=0;i<10;i++){ float a=float(i)*2.39996+ph, r=sqrt((float(i)+.5)/10.)*${(1.5 / 124).toFixed(6)}; float d=textureLod(shadowMap,shadowCoord.xy+vec2(cos(a),sin(a))*r,0.).r; if(d<z){bl+=d;nb+=1.;} }
    if (nb > 0.) { float pen=clamp((z-bl/nb)*${(SUN.far - SUN.near).toFixed(1)}*.035,.045,1.5)/124.; shadow=0.;
      for (int i=0;i<18;i++){ float a=float(i)*2.39996+ph, r=sqrt((float(i)+.5)/18.)*pen; shadow+=step(z-r*.35*.3,textureLod(shadowMap,shadowCoord.xy+vec2(cos(a),sin(a))*r,0.).r); } shadow/=18.; }` + src.slice(end);
}

// ---- subsurface scattering for leaves, grass and snow: light wraps round and glows through from behind -------
export function translucent(mat, { color = 0xffffff, through = 1, wrap = .35 } = {}) {
  const prev = mat.onBeforeCompile, c = new THREE.Color(color), key = [color, through, wrap].join();
  mat.onBeforeCompile = (s, r) => {
    prev?.call(mat, s, r); const line = 'vec3 irradiance = dotNL * directLight.color;';
    const body = chunk.lights_physical_pars_fragment.replace(line, `${line}
      { float thru=pow(saturate(dot(-geometryViewDir,normalize(directLight.direction+geometryNormal*.3))),3.)*${through.toFixed(3)};
        float wr=max(saturate((dot(geometryNormal,directLight.direction)+.6)/1.6)-dotNL,0.)*${wrap.toFixed(3)};
        reflectedLight.directDiffuse+=directLight.color*vec3(${c.r.toFixed(4)},${c.g.toFixed(4)},${c.b.toFixed(4)})*(thru+wr)*BRDF_Lambert(material.diffuseColor); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', body);
  };
  const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|sss' + key; return mat;
}

// ---- fullscreen helper --------------------------------------------------------------------------------------
const VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}', quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false;
const quadScene = new THREE.Scene(); quadScene.add(quad);
const mat = (uniforms, fragmentShader, o) => new THREE.ShaderMaterial({ uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, v]) => [k, { value: v }])), vertexShader: VS, fragmentShader, depthTest: false, depthWrite: false, ...o });
function pass(r, m, target) { quad.material = m; r.setRenderTarget(target); r.render(quadScene, quadCam); }

// ---- HDR sky: scattering plus ray-marched clouds, baked once per map into a floating-point panorama ------------
let noiseTex; function noise3D() {
  if (noiseTex) return noiseTex; const N = 256, d = new Uint8Array(N * N * 4); let s = 7; const v = Uint8Array.from({ length: N * N }, () => { s = Math.imul(s, 1664525) + 1013904223 | 0; return s >>> 24; });
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4; d[i] = v[y * N + x]; d[i + 1] = v[((y + 17) % N) * N + (x + 37) % N]; d[i + 3] = 255; } // green holds the next slice
  noiseTex = new THREE.DataTexture(d, N, N); noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping; noiseTex.minFilter = noiseTex.magFilter = THREE.LinearFilter; noiseTex.needsUpdate = true; return noiseTex;
}
export function bakeSky(renderer, map, w) {
  const k = map.sky, c = (h) => new THREE.Color(h), rt = new THREE.WebGLRenderTarget(w, w / 2, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false }); rt.texture.wrapS = THREE.RepeatWrapping;
  const m = mat({ nt: noise3D(), top: c(k.top), hor: c(k.horizon), bot: c(k.bottom), sunC: c(k.sun), cloudC: c(k.cloudColor), sun: new V3(...k.sunDir).normalize(), cover: k.clouds, night: k.stars > 0 ? 1 : 0, seed: map.id.length * 7.3 }, `varying vec2 vUv;uniform sampler2D nt;uniform vec3 top,hor,bot,sunC,cloudC,sun;uniform float cover,night,seed;
    float n3(vec3 x){vec3 p=floor(x),f=fract(x);f=f*f*(3.-2.*f);vec2 u=p.xy+vec2(37.,17.)*p.z+f.xy;vec2 r=textureLod(nt,(u+.5)/256.,0.).xy;return mix(r.x,r.y,f.z);}
    float fb(vec3 p){float v=n3(p)*.5+n3(p*2.03+3.1)*.25+n3(p*4.1+7.7)*.125;return v+n3(p*8.3)*.0625+n3(p*16.7)*.03;}
    float dens(vec3 p){float h=clamp((p.y-1.5)/1.5,0.,1.);float shape=smoothstep(0.,.14,h)*smoothstep(1.,.35,h);float big=n3(p*.33+seed);return clamp((fb(p*1.05+vec3(seed,0.,seed*2.))+big*.28-(1.18-cover*.62))*3.6,0.,1.)*shape;}
    void main(){float ph=(vUv.x-.5)*6.2831853,th=(vUv.y-.5)*3.14159265;vec3 v=vec3(cos(ph)*cos(th),sin(th),sin(ph)*cos(th));float y=v.y,s=max(dot(v,sun),0.);
      // gradient follows optical depth; sunlight reddens and gathers near the horizon
      float od=exp(-max(y,0.)*5.2);vec3 c=mix(top*mix(1.,.72,y),hor,od*.92+.06*exp(-max(y,0.)*1.6));
      float ray=.75*(1.+s*s);c*=mix(1.,ray,.22);
      float g=.8,mie=(1.-g*g)/pow(1.+g*g-2.*g*s,1.5);c+=sunC*(mie*.028+pow(s,5.)*.16*od)*(1.-night*.75);
      c=mix(c,bot,smoothstep(0.,-.16,y));
      if(y>.018){float n1=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
        float cir=fb(vec3(v.xz/(y+.2)*vec2(1.1,3.2),seed+9.));c=mix(c,mix(cloudC,sunC,.3)*(1.+pow(s,8.)),smoothstep(.5,.86,cir)*.34*smoothstep(.04,.3,y)*(1.-night*.5));
        float t0=1.5/y,t1=min(3./y,t0+14.),dt=(t1-t0)/44.,T=1.;vec3 L=vec3(0.);float g2=.55,hg=(1.-g2*g2)/pow(1.+g2*g2-2.*g2*s,1.5)*.28+.62;
        for(int i=0;i<44;i++){vec3 p=v*(t0+dt*(float(i)+n1));float d=dens(p);if(d>.01){float sh=0.;for(int j=1;j<6;j++)sh+=dens(p+sun*float(j)*.13);
            float beer=exp(-sh*1.15),pw=1.-exp(-d*3.5);float h=clamp((p.y-1.5)/1.5,0.,1.);vec3 amb=mix(mix(hor,top,.45)*.55,cloudC*.62,h);vec3 li=amb+mix(cloudC,sunC,.45)*beer*hg*pw*mix(1.9,.35,night);
            float a=1.-exp(-d*dt*7.);L+=T*a*li;T*=1.-a;if(T<.02)break;}}
        float far=smoothstep(.018,.17,y);c=mix(c,c*T+L,far);}
      gl_FragColor=vec4(max(c,0.),1.);}`);
  const auto = renderer.autoClear; renderer.autoClear = false; const strips = 8; rt.scissorTest = true; for (let i = 0; i < strips; i++) { rt.scissor.set(0, i * w / 2 / strips, w, w / 2 / strips); pass(renderer, m, rt); renderer.getContext().flush(); } rt.scissorTest = false; renderer.autoClear = auto; renderer.setRenderTarget(null); m.dispose(); return rt;
}
export function skyDome(map, tex) {
  const k = map.sky; return new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { sky: { value: tex }, sun: { value: new V3(...k.sunDir).normalize() }, sunC: { value: new THREE.Color(k.sun) }, stars: { value: k.stars }, t: { value: 0 } },
    vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d;uniform sampler2D sky;uniform vec3 sun,sunC;uniform float stars,t;float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      void main(){vec3 v=normalize(d);vec4 k=textureLod(sky,vec2(atan(v.z,v.x)*.15915494+.5,asin(clamp(v.y,-1.,1.))*.31830989+.5),0.);vec3 c=k.rgb;float lum=dot(c,vec3(.33));float clear=stars>0.?1.-smoothstep(.02,.09,lum):1.-smoothstep(1.2,2.2,lum)*.7;
        if(stars>0.&&v.y>0.){vec2 q=v.xz/(v.y+.35)*90.;float r=h(floor(q));c+=stars*clear*step(.985,r)*smoothstep(.28,0.,length(fract(q)-.5))*vec3(.9,.95,1.1)*(.75+.25*sin(t*3.+r*900.));}
        c+=sunC*smoothstep(.99935,.9998,dot(v,sun))*mix(16.,3.,step(.01,stars))*clear;gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
}

// ---- planar mirror for wet asphalt and the sea -------------------------------------------------------------------
export class Mirror {
  constructor() { this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); this.cam = new THREE.PerspectiveCamera(); this.cam.layers.set(0); this.uniforms = { tMirror: { value: this.rt.texture }, mirrorM: { value: new M4() }, mirrorOn: { value: 0 } }; }
  setSize(w, h) { this.rt.setSize(Math.max(4, w | 0), Math.max(4, h | 0)); }
  render(renderer, scene, camera, point, n) {
    const c = this.cam, eye = new V3().setFromMatrixPosition(camera.matrixWorld), dist = eye.clone().sub(point).dot(n); this.uniforms.mirrorOn.value = dist > .05 ? 1 : 0; if (dist <= .05) return;
    const refl = (v) => v.addScaledVector(n, -2 * v.dot(n)), fwd = refl(new V3(0, 0, -1).transformDirection(camera.matrixWorld)), up = refl(new V3(0, 1, 0).transformDirection(camera.matrixWorld));
    c.position.copy(eye).addScaledVector(n, -2 * dist); c.up.copy(up); c.lookAt(c.position.clone().add(fwd)); c.near = camera.near; c.far = camera.far; c.updateMatrixWorld(); c.projectionMatrix.copy(camera.projectionMatrix);
    this.uniforms.mirrorM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // slide the near plane onto the mirror so nothing below it is drawn
    const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, point).applyMatrix4(c.matrixWorldInverse), cp = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant), e = c.projectionMatrix.elements, qv = new THREE.Vector4((Math.sign(cp.x) + e[8]) / e[0], (Math.sign(cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); cp.multiplyScalar(2 / cp.dot(qv)); e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1 - .003; e[14] = cp.w; c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const sm = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(scene, c); renderer.setRenderTarget(null); renderer.shadowMap.autoUpdate = sm;
  }
  dispose() { this.rt.dispose(); }
}
// GLSL shared by the surfaces that sample it; expects world position vW and view-space normal
export const MIRROR_PARS = 'uniform sampler2D tMirror;uniform mat4 mirrorM;uniform float mirrorOn;vec3 mirrorAt(vec3 w,vec3 wn,float rough,float bend){vec4 q=mirrorM*vec4(w,1.);vec2 p=q.xy/q.w+wn.xz*bend;return textureLod(tMirror,clamp(p,.002,.998),rough*7.).rgb;}';

// ---- frame pipeline --------------------------------------------------------------------------------------------------
const DEPTH = `uniform sampler2D tDepth;uniform mat4 invP;vec3 viewAt(vec2 u){float d=textureLod(tDepth,u,0.).r;vec4 p=invP*vec4(vec3(u,d)*2.-1.,1.);return p.xyz/p.w;}`, BUSES = 8;
export class Pipeline {
  constructor(renderer, scene, camera, level) {
    Object.assign(this, { r: renderer, scene, camera, level, lite: false, shutter: 1, prevVP: new M4(), prev: new Map(), lastPos: new V3() });
    const hf = { type: THREE.HalfFloatType }; this.main = new THREE.WebGLRenderTarget(4, 4, { ...hf, samples: level > 1 ? 4 : 2 }); this.main.depthTexture = new THREE.DepthTexture(4, 4);
    this.hdr = new THREE.WebGLRenderTarget(4, 4, { ...hf, depthBuffer: false }); this.half = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { ...hf, depthBuffer: false }));
    this.bloom = new UnrealBloomPass(new V2(4, 4), .3, .55, 1);
    const steps = level > 2 ? 28 : 16, ao = level > 2 ? 16 : 10;
    // half-resolution pass: rgb = light scattered by the air, a = ambient occlusion
    this.mAir = mat({ tDepth: this.main.depthTexture, invP: new M4(), P: new M4(), invV: new M4(), sh: null, shM: new M4(), sun: new V3(), sunUv: new V3(), col: new THREE.Color(), vol: 0, eye: new V3(), t: 0, px: new V2(), nt: noise3D() }, `varying vec2 vUv;${DEPTH}uniform mat4 P,invV,shM;uniform sampler2D sh,nt;uniform vec3 sun,sunUv,col,eye;uniform float vol,t;uniform vec2 px;
      void main(){float d0=textureLod(tDepth,vUv,0.).r;vec3 p=viewAt(vUv);float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));float ao=1.;
        if(d0<.99999&&-p.z<140.){vec3 r=viewAt(vUv+vec2(px.x,0.))-p,l=p-viewAt(vUv-vec2(px.x,0.)),u=viewAt(vUv+vec2(0.,px.y))-p,b=p-viewAt(vUv-vec2(0.,px.y));vec3 n=normalize(cross(abs(r.z)<abs(l.z)?r:l,abs(u.z)<abs(b.z)?u:b));
          float R=1.5,sr=min(R*P[1][1]*.5/-p.z,.16),occ=0.;for(int i=0;i<${ao};i++){float f=(float(i)+.5)/${ao}.,a=(float(i)+ign)*2.39996*1.7+ign*6.28;vec2 o=vec2(cos(a)*P[0][0]/P[1][1],sin(a))*sr*f;vec3 q=viewAt(vUv+o)-p;float dd=dot(q,q);occ+=max(dot(q,n)-.012*-p.z*.12-.02,0.)/(dd+.08)*smoothstep(R*R*1.6,0.,dd)*sqrt(dd+.01);}
          ao=clamp(1.-occ*2.3/${ao}.,0.,1.);ao=mix(ao,1.,smoothstep(80.,140.,-p.z));}
        vec3 L=vec3(0.);if(vol>0.){vec3 w=(invV*vec4(p,1.)).xyz-eye;float len=length(w);vec3 rd=w/len;len=min(len,115.);float s=dot(rd,sun),ph=.12+pow(max(s,0.),6.)*.75+pow(max(s,0.),40.)*1.1,ds=len/${steps}.,sum=0.;
          for(int i=0;i<${steps};i++){vec3 q=eye+rd*ds*(float(i)+ign);vec3 c=(shM*vec4(q,1.)).xyz;float lit=1.;if(all(greaterThan(c.xy,vec2(0.)))&&all(lessThan(c.xy,vec2(1.))))lit=step(c.z,textureLod(sh,c.xy,0.).r);float mist=.55+.9*textureLod(nt,q.xz*.0011+vec2(t*.0012,q.y*.0016),0.).r;sum+=lit*mist*ds;}
          L=col*sum*ph*vol*.0052;
          if(sunUv.z>0.){vec2 st=(sunUv.xy-vUv)/22.,q=vUv+st*ign;float g=0.,wt=1.;for(int i=0;i<22;i++){g+=step(.99999,textureLod(tDepth,clamp(q,0.,1.),0.).r)*wt;wt*=.95;q+=st;}L+=col*g/22.*pow(max(s,0.),10.)*.16*vol;}}
        gl_FragColor=vec4(L,ao);}`);
    this.mBlur = mat({ t: null, tDepth: this.main.depthTexture, invP: new M4(), dir: new V2() }, `varying vec2 vUv;${DEPTH}uniform sampler2D t;uniform vec2 dir;void main(){float z=viewAt(vUv).z,w=.0;vec4 c=vec4(0.);for(int i=-3;i<=3;i++){vec2 u=vUv+dir*float(i);float g=exp(-float(i*i)*.14)*exp(-abs(viewAt(u).z-z)/(.12+abs(z)*.02));c+=textureLod(t,u,0.)*g;w+=g;}gl_FragColor=c/max(w,1e-4);}`);
    // full-resolution pass: motion blur along each pixel's real movement, then occlusion and air
    const mats = (n) => Array.from({ length: n }, () => new M4()), vecs = (n) => Array.from({ length: n }, () => new V3());
    this.mMix = mat({ tCol: this.main.texture, tDepth: this.main.depthTexture, tAir: this.half[0].texture, invP: new M4(), invV: new M4(), pVP: new M4(), inv: mats(BUSES), old: mats(BUSES), box: vecs(BUSES), count: 0, shut: 0, air: 0 }, `varying vec2 vUv;${DEPTH}uniform sampler2D tCol,tAir;uniform mat4 invV,pVP,inv[${BUSES}],old[${BUSES}];uniform vec3 box[${BUSES}];uniform int count;uniform float shut,air;
      void main(){vec3 c=textureLod(tCol,vUv,0.).rgb;if(shut>0.){vec3 vp=viewAt(vUv);vec4 w=invV*vec4(vp,1.);
          for(int i=0;i<${BUSES};i++){if(i>=count)break;vec3 l=(inv[i]*w).xyz;if(abs(l.x)<box[i].x&&abs(l.z)<box[i].z&&l.y>.06&&l.y<box[i].y){w=old[i]*vec4(l,1.);break;}}
          vec4 q=pVP*w;vec2 v=(vUv-(q.xy/q.w*.5+.5))*shut;float m=length(v);if(q.w>0.&&m>.0008){v*=min(1.,.045/m);float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5,tw=1.;for(int i=0;i<9;i++){vec2 u=vUv+v*((float(i)+ign+.5)/9.-.5);float z=viewAt(u).z,k=smoothstep(2.5+abs(vp.z)*.08,.6,z-vp.z);c+=min(textureLod(tCol,u,0.).rgb,vec3(24.))*k;tw+=k;}c/=tw;}}
        if(air>0.){vec4 a=textureLod(tAir,vUv,0.);float lum=dot(c,vec3(.3,.59,.11));c*=mix(a.a,1.,smoothstep(.9,3.5,lum)*.7);c+=a.rgb;}gl_FragColor=vec4(c,1.);}`);
    this.mOut = mat({ t: this.hdr.texture, ab: 0, seed: 0, shadow: new V3(1, 1, 1), light: new V3(1, 1, 1), con: 1, sat: 1, px: new V2() }, `varying vec2 vUv;uniform sampler2D t;uniform float ab,seed,con,sat;uniform vec3 shadow,light;uniform vec2 px;
      void main(){vec2 d=vUv-.5;float r=dot(d,d);vec3 c=textureLod(t,vUv,0.).rgb;vec3 soft=(textureLod(t,vUv+vec2(px.x,0.),0.).rgb+textureLod(t,vUv-vec2(px.x,0.),0.).rgb+textureLod(t,vUv+vec2(0.,px.y),0.).rgb+textureLod(t,vUv-vec2(0.,px.y),0.).rgb)*.25;c=max(c+clamp(c-soft,-.25,.25)*.35,0.);
        vec2 o=d*r*(.006+ab);c.r=mix(c.r,textureLod(t,vUv-o,0.).r,.8);c.b=mix(c.b,textureLod(t,vUv+o,0.).b,.8);c*=1.-r*.55;gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        vec3 g=gl_FragColor.rgb;float l=dot(g,vec3(.3,.59,.11));g=mix(vec3(l),g,sat+(1.-smoothstep(0.,.6,l))*-.06);g*=mix(shadow,light,smoothstep(.05,.75,l));g=mix(g,g*g*(3.-2.*g),con);
        float n=fract(sin(dot(gl_FragCoord.xy+seed,vec2(12.9898,78.233)))*43758.5453)-.5;gl_FragColor.rgb=g+n*.022*(1.-l*.6);}`, { toneMapped: true });
  }
  setSize(w, h) { this.w = w; this.h = h; this.main.setSize(w, h); this.hdr.setSize(w, h); for (const t of this.half) t.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1)); this.bloom.setSize(w, h); this.mOut.uniforms.px.value.set(1 / w, 1 / h); this.mAir.uniforms.px.value.set(1 / w, 1 / h); }
  setMap(map, world) { this.map = map; this.world = world; const g = map.grade, u = this.mOut.uniforms; u.shadow.value.set(...g.shadow); u.light.value.set(...g.light); u.con.value = g.contrast; u.sat.value = g.sat; this.mAir.uniforms.col.value.set(map.sunLight[0]); this.mAir.uniforms.sun.value.set(...map.sky.sunDir).normalize(); this.bloom.strength = map.bloom; this.bloom.threshold = map.night ? 1.05 : 2.6; this.cut(); }
  cut() { this.fresh = true; }
  render(dt, time, buses) {
    const r = this.r, cam = this.camera, sun = this.world.sun; cam.updateMatrixWorld(); const VP = new M4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), pos = new V3().setFromMatrixPosition(cam.matrixWorld); if (pos.distanceTo(this.lastPos) > 14) this.fresh = true; this.lastPos.copy(pos);
    r.setRenderTarget(this.main); r.clear(); r.render(this.scene, cam);
    const air = this.level > 1 && !this.lite && sun.shadow.map; if (air) {
      const u = this.mAir.uniforms; u.invP.value.copy(cam.projectionMatrixInverse); u.P.value.copy(cam.projectionMatrix); u.invV.value.copy(cam.matrixWorld); u.eye.value.copy(pos); u.sh.value = sun.shadow.map.depthTexture; u.shM.value.copy(sun.shadow.matrix); u.vol.value = this.map.vol; u.t.value = time;
      const s = u.sun.value.clone().multiplyScalar(1000).add(pos).applyMatrix4(cam.matrixWorldInverse), front = s.z < 0; s.applyMatrix4(cam.projectionMatrix); u.sunUv.value.set(s.x * .5 + .5, s.y * .5 + .5, front && Math.abs(s.x) < 1.6 && Math.abs(s.y) < 1.8 ? 1 : 0); pass(r, this.mAir, this.half[0]);
      const b = this.mBlur.uniforms; b.invP.value.copy(cam.projectionMatrixInverse); b.t.value = this.half[0].texture; b.dir.value.set(2 / this.w, 0); pass(r, this.mBlur, this.half[1]); b.t.value = this.half[1].texture; b.dir.value.set(0, 2 / this.h); pass(r, this.mBlur, this.half[0]);
    }
    const u = this.mMix.uniforms; u.invP.value.copy(cam.projectionMatrixInverse); u.invV.value.copy(cam.matrixWorld); u.pVP.value.copy(this.prevVP); u.air.value = air ? 1 : 0; u.shut.value = this.level > 1 && !this.lite && !this.fresh && dt > 0 ? this.shutter * Math.min(1, (1 / 60) / dt) : 0; let n = 0; const next = new Map();
    for (const b of buses) { const g = b.model.group; if (!g.parent) continue; g.updateMatrixWorld(); next.set(b, g.matrixWorld.clone()); if (n < BUSES) { u.inv.value[n].copy(g.matrixWorld).invert(); u.old.value[n].copy(this.prev.get(b) || g.matrixWorld); u.box.value[n].set(b.spec.W / 2 + .5, b.spec.H + 1.1, b.spec.L / 2 + .5); n++; } } u.count.value = n; this.prev = next;
    pass(r, this.mMix, this.hdr); this.prevVP.copy(VP); this.fresh = false;
    this.bloom.render(r, null, this.hdr, 0, false); this.mOut.uniforms.seed.value = time * 60 % 97; pass(r, this.mOut, null);
  }
  dispose() { for (const t of [this.main, this.hdr, ...this.half]) t.dispose(); this.main.depthTexture.dispose(); this.bloom.dispose(); for (const m of [this.mAir, this.mBlur, this.mMix, this.mOut]) m.dispose(); }
}
