import * as THREE from 'three';
import { EffectComposer } from '../vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from '../vendor/jsm/postprocessing/ShaderPass.js';
import { MAPS, BUSES, PAINTS, RIVALS, MODES, LEVELS, UPGRADES, MAX_UPGRADE, PRIZES } from './data.js';
import { Track } from './track.js';
import { buildWorld } from './world.js';
import { quality as busQuality } from './bus.js';
import { Bus, Race } from './race.js';
import { Effects } from './effects.js';
import { Sound } from './audio.js';
import { connect, Session, cleanName } from './net.js';
import { clamp, lerp } from './textures.js';

const $ = (i) => document.getElementById(i), calm = matchMedia('(prefers-reduced-motion:reduce)').matches, isTouch = matchMedia('(pointer:coarse)').matches;
const fmt = (t) => `${t / 60 | 0}:${(t % 60).toFixed(2).padStart(5, '0')}`, num = (n) => Math.round(n).toLocaleString('en');
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));

// ---- saved progress -------------------------------------------------------------------------------
const KEY = 'redline-express', save = { fares: 800, owned: ['city', 'school'], ups: {}, paint: {}, best: {}, map: 'coast', bus: 'city', mode: 'circuit', laps: 3, level: 'medium', traffic: true, gfx: isTouch ? 1 : 2, name: '', bots: true, sfx: .8, music: .5 };
try { Object.assign(save, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* storage may be blocked */ }
const q = new URLSearchParams(location.search); if (q.has('gfx')) save.gfx = +q.get('gfx'); if (q.has('map')) save.map = q.get('map'); if (q.has('bus')) save.bus = q.get('bus');
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* same */ } };
const pickMap = () => MAPS.find((m) => m.id === save.map) || MAPS[0], pickBus = () => BUSES.find((b) => b.id === save.bus) || BUSES[0];

// ---- renderer -------------------------------------------------------------------------------------
let renderer; try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' }); } catch { $('loadMsg').textContent = 'This browser has 3D graphics (WebGL) turned off, so the game cannot start.'; throw new Error('no webgl'); }
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1, .3, 5200), sound = new Sound(); sound.vol = { sfx: save.sfx, music: save.music }; scene.add(camera);
const head = new THREE.SpotLight(0xfff0d0, 0, 95, .5, .7, 1.1); scene.add(head, head.target);
let composer, bloom, fx, scale = 1; const pmrem = new THREE.PMREMGenerator(renderer);
function buildComposer() {
  composer?.dispose(); composer = null; if (!save.gfx) return; const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: save.gfx > 1 ? 4 : 2 }); composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera)); bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), .3, .5, 1); composer.addPass(bloom); composer.addPass(new OutputPass());
  fx = new ShaderPass({ uniforms: { tDiffuse: { value: null }, k: { value: 0 }, ab: { value: 0 } }, vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: `varying vec2 u;uniform sampler2D tDiffuse;uniform float k,ab;void main(){vec2 d=u-vec2(.5,.52);float r=dot(d,d);vec3 c=texture2D(tDiffuse,u).rgb;
    if(k>.001){float w=1.;for(int i=1;i<8;i++){float s=float(i)/7.;c+=texture2D(tDiffuse,u-d*s*k*smoothstep(.02,.4,r)).rgb;w+=1.;}c/=w;}
    if(ab>.0001){c.r=mix(c.r,texture2D(tDiffuse,u-d*ab*r*4.).r,.6);c.b=mix(c.b,texture2D(tDiffuse,u+d*ab*r*4.).b,.6);}
    c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.1);c*=1.-r*.62;gl_FragColor=vec4(c,1.);}` }); composer.addPass(fx);
}
function resize() {
  const w = innerWidth || 1, h = innerHeight || 1, pr = Math.min(devicePixelRatio || 1, [1, 1.35, 1.75][save.gfx]) * scale; renderer.setPixelRatio(pr); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  if (composer) { composer.setPixelRatio(pr); composer.setSize(w, h); bloom.setSize(w * pr / 2, h * pr / 2); } layoutView();
}
function layoutView() { // keep the bus clear of the setup panel
  const w = innerWidth, h = innerHeight; if (document.body.dataset.screen !== 'menu') { camera.clearViewOffset(); return; } if (w <= 620) camera.setViewOffset(w, h, 0, h * .2, w, h); else camera.setViewOffset(w, h, (w > 820 ? 414 : 352) / 2, 0, w, h);
}
addEventListener('resize', resize);

// ---- world loading ----------------------------------------------------------------------------------
const tracks = {}; const trackOf = (m) => tracks[m.id] ||= new Track(m);
let world, map, track, effects, race, player, showBus, screen = 'load', envRT, clock = 0, busy = false;
const setScreen = (s) => { screen = document.body.dataset.screen = s; layoutView(); };
const tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); requestAnimationFrame(() => c.port2.postMessage(0)); setTimeout(r, 120); });
const loading = async (t, p) => { $('loadMsg').textContent = t; $('loadBar').style.width = p + '%'; await tick(); };
async function loadWorld(force, id) {
  const m = id ? MAPS.find((x) => x.id === id) : pickMap(); if (!force && map === m) return; map = m; await loading('Laying the road to ' + m.name, 25); track = trackOf(m);
  if (world) { scene.remove(world.group); world.dispose(); effects.dispose(); } await loading('Building ' + m.name, 50);
  renderer.shadowMap.enabled = save.gfx > 0; world = buildWorld(m, track, save.gfx); scene.add(world.group); scene.fog = world.fog; renderer.toneMappingExposure = m.exposure; await loading('Lighting the sky', 78);
  envRT?.dispose(); envRT = pmrem.fromScene(world.envScene(), 0, .1, 200); scene.environment = envRT.texture; scene.environmentIntensity = m.env; if (bloom) { bloom.strength = m.bloom; bloom.threshold = m.night ? .95 : 2.6; } effects = new Effects(scene, m); head.intensity = m.night ? 260 : 0; drawMiniBase();
}
function showcase() {
  if (showBus) { scene.remove(showBus.model.group); showBus.model.dispose(); } const s = pickBus(); busQuality.px = save.gfx ? 140 : 80; showBus = new Bus(s, save.paint[s.id] ?? s.color, { name: 'You', night: map.night }); showBus.place(track, 6, 0); showBus.sync(track); scene.add(showBus.model.group);
}
function clearRace() { live = null; if (race) { race.dispose(); race = null; player = null; } sound.stopMusic(); sound.update(null, false); sound.horn(false); }
async function toMenu(force) {
  if (busy) return; busy = true; setScreen('load'); clearRace(); await loadWorld(force); showcase(); await loading('Opening the depot', 95); renderUI(); setScreen('menu'); busy = false; if (net) net.send({ st: 'lobby', s: null, a: null }); $('go').focus({ preventScroll: true });
}
async function startRace() {
  if (busy) return; const s = pickBus(); if (!save.owned.includes(s.id)) { buyBus(s); return; } if (net) { hostStart(); return; }
  busy = true; sound.init(); setScreen('load'); clearRace(); await loadWorld(); if (showBus) { scene.remove(showBus.model.group); showBus.model.dispose(); showBus = null; } await loading('Boarding the rivals', 85);
  const lv = LEVELS.find((l) => l.id === save.level), trial = save.mode === 'trial'; busQuality.px = save.gfx ? 128 : 72; player = new Bus(s, save.paint[s.id] ?? s.color, { name: 'You', player: true, ups: save.ups[s.id], night: map.night }); busQuality.px = save.gfx > 1 ? 84 : 56;
  const mix = (r, k) => lerp(r[k], s[k], .75), grid = RIVALS.map((r) => [Math.random(), r]).sort((a, b) => a[0] - b[0]).map((r) => r[1]); // rivals sit near your bus's class, so upgrades are what give you an edge
  const rivals = trial ? [] : grid.map((r, i) => { const o = BUSES.find((b) => b.id === r.bus); return new Bus({ ...o, top: mix(o, 'top'), accel: mix(o, 'accel'), grip: mix(o, 'grip') }, r.color, { name: r.name, night: map.night, skill: lv.speed * (1.02 - i * .012) }); });
  race = new Race({ scene, track, world, player, rivals, mode: save.mode, laps: save.laps, traffic: save.traffic && !trial, seed: Date.now() & 65535, on: event }); player.autopilot = q.has('auto');
  readyRace(trial);
}
function readyRace(trial) {
  cam.yaw = player.yaw; cam.shake = 0; cam.end = 0; ghostBest = save.best[map.id]; $('tags').replaceChildren(...race.buses.filter((b) => b !== player).map((r) => (r.tag = document.createElement('span')))); $('rAgain').hidden = $('pAgain').hidden = race.online; $('rNext').textContent = race.online ? 'Back to the room' : 'Next route'; $('rMenu').hidden = race.online; $('pTitle').textContent = race.online ? 'The race is still running' : 'Paused';
  renderer.compile(scene, camera); $('board').hidden = trial; document.querySelector('.place').style.visibility = trial ? 'hidden' : ''; keys.clear(); lastHud = 0; $('note').className = ''; setScreen('race'); busy = false; $('view').focus({ preventScroll: true }); sound.music(map.music);
}
let ghostBest, lastHud = 0;

// ---- online ------------------------------------------------------------------------------------------
let lobby = null, net = null, live = null, netMsg = '', netBusy = false, lastSend = 0; const seen = new Set();
const profile = () => { const id = save.owned.includes(save.bus) ? save.bus : 'city', u = save.ups[id] || {}; return { n: cleanName(save.name), b: id, c: save.paint[id] ?? BUSES.find((b) => b.id === id).color, u: UPGRADES.map((k) => u[k.id] || 0) }; };
const hostOf = (list) => list[0], amHost = (list = net.people()) => !!hostOf(list)?.me, sayNet = (t) => { netMsg = t; renderNet(); };
async function goOnline() {
  if (lobby?.connected()) return true; sayNet('Connecting'); try { lobby = await connect(); netMsg = ''; lobby.onPeers(() => { if (!net) renderNet(); }, () => sayNet('The connection was closed.')); renderNet(); return true; }
  catch (e) { lobby = null; sayNet(e.message === 'hosted' ? 'Online play here needs you to be signed in and invited to this page. Everything else still works.' : 'Could not reach the game server. Single player still works.'); return false; }
}
async function enterRoom(code, fresh) {
  if (netBusy || net) return; netBusy = true; sound.init(); if (await goOnline()) try {
    sayNet(fresh ? 'Opening a room' : 'Joining ' + code.toUpperCase()); const s = await Session.open(lobby, code), others = s.people(); // before we announce ourselves
    if (!fresh && !others.length) { await s.room.leave(); sayNet(`No room called ${code.toUpperCase()} is open.`); } else if (others.length >= 8) { await s.room.leave(); sayNet('That room is full.'); }
    else { net = s; netMsg = ''; net.h = { m: save.map, l: save.laps, b: save.bots }; net.send({ t: s.t, st: 'lobby', h: { ...net.h }, ...profile() }); s.room.onPeers(() => { if (net !== s) return; netTick(); if (screen !== 'menu') return; const k = JSON.stringify(s.people().map((p) => [p.id, p.name, p.state, p.cfg])); if (k !== s.sig) { s.sig = k; renderUI(); } }); }
  } catch { sayNet('Could not join that room. Try again in a moment.'); } netBusy = false; renderUI();
}
async function leaveRoom() { const s = net; net = null; lobby?.presence({ g: null }).catch(() => {}); await s?.room.leave().catch(() => {}); renderUI(); }
function hostStart() {
  const list = net.people(); if (!amHost(list)) return; const grid = list.filter((p) => p.state !== 'race').slice(0, 8).map((p) => p.id); if (!grid.includes(net.me)) return;
  net.setHost({ m: save.map, l: save.laps, b: save.bots, at: null, go: { i: Math.random().toString(36).slice(2, 10), m: save.map, l: save.laps, b: save.bots ? Math.max(0, 6 - grid.length) : 0, g: grid.reverse(), s: Math.random() * 1e6 | 0 } }); netTick();
}
async function launch(go, list) {
  busy = true; sound.init(); setScreen('load'); clearRace(); await loadWorld(false, go.map); if (showBus) { scene.remove(showBus.model.group); showBus.model.dispose(); showBus = null; } await loading('Boarding the other drivers', 85);
  const byPeer = new Map(), names = new Set(), order = [], uniq = (n) => { let k = n, i = 2; while (names.has(k)) k = `${n} ${i++}`; names.add(k); return k; };
  const bots = RIVALS.slice(0, go.bots).map((r, i) => { const o = BUSES.find((b) => b.id === r.bus); busQuality.px = save.gfx > 1 ? 84 : 56; const b = new Bus(o, r.color, { name: uniq(r.name), night: map.night, skill: .92 - i * .012 }); b.remote = !hostOf(list)?.me; order.push(b); return b; });
  for (const id of go.grid) { const p = list.find((x) => x.id === id); if (!p) continue; busQuality.px = p.me && save.gfx ? 128 : save.gfx > 1 ? 84 : 56; const b = new Bus(BUSES.find((x) => x.id === p.bus), p.color, { name: uniq(p.name), player: p.me, ups: p.ups, night: map.night }); b.remote = !p.me; if (p.me) player = b; byPeer.set(id, b); order.push(b); }
  race = new Race({ scene, track, world, player, rivals: [], order, mode: 'circuit', laps: go.laps, traffic: false, seed: go.seed, on: event, online: true }); race.byPeer = byPeer; race.bots = bots; player.autopilot = q.has('auto'); live = { id: go.id, since: performance.now(), t0: 0 }; net.recv.clear();
  readyRace(false); net.send({ st: 'race', l: go.id, s: null, a: null }); note('Waiting for the other drivers', false); noteT = 60;
}
function netTick() {
  if (!net) return; const list = net.people(), host = hostOf(list); if (!host) return; if (amHost(list) && !net.h.m) net.setHost({ m: save.map, l: save.laps, b: save.bots });
  if (lobby.connected()) net.lost = 0; else if ((net.lost ||= performance.now()) < performance.now() - 6000) { leaveRoom(); sayNet('The connection dropped, so you left the room.'); if (screen === 'race') note('Connection lost'); return; }
  const ad = amHost(list) ? { c: net.code, k: list.length, m: save.map, n: cleanName(save.name), r: list.some((p) => p.state === 'race') } : null, adKey = JSON.stringify(ad); if (adKey !== net.ad) { net.ad = adKey; lobby.presence({ g: ad }).catch(() => {}); }
  const go = host.go; if (go && !seen.has(go.id) && !busy && (screen === 'menu' || screen === 'result')) { seen.add(go.id); if (go.grid.includes(net.me)) { launch(go, list).catch(() => { busy = false; toMenu(); }); return; } }
  if (!live || !race?.online) return; const boss = amHost(list); for (const b of race.bots) if (!b.out) b.remote = !boss; // if the host leaves, the next player takes over the computer buses
  if (race.held) { const here = list.filter((p) => race.byPeer.has(p.id)); if (boss && (here.every((p) => p.loaded === live.id) || performance.now() - live.since > 25000) && net.h.at !== live.id) net.setHost({ at: live.id }); if (list.some((p) => p.green === live.id)) { race.held = false; const c = Math.max(0, ...list.map((p) => (Array.isArray(p.s) && p.s[0] === live.id && Number.isFinite(p.s[3]) ? Math.min(p.s[3], 900) : 0))); live.t0 = performance.now() - c * 1000; /* a late loader joins the clock already running */ noteT = .01; } }
  for (const [id, b] of race.byPeer) { if (b === player || b.gone) continue; const p = list.find((x) => x.id === id); if (!p || (p.state === 'lobby' && p.loaded === live.id)) { b.gone = true; if (!b.finished) { b.out = true; if (screen === 'race') note(`${b.name} left the race`); } b.tag.style.display = 'none'; scene.remove(b.model.group); } }
  if (screen === 'result') onlineTable();
}
setInterval(netTick, 250);
function onlineTable() { race.order(); const place = race.rank.indexOf(player) + 1; $('rTitle').textContent = place === 1 ? 'You won' : `You finished ${['', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][place - 1]}`; $('rSub').textContent = `${map.name}, online in room ${net ? net.code.toUpperCase() : ''}`; $('rList').replaceChildren(...race.rank.map((b, i) => row(i + 1, b.name, b.finished ? fmt(b.finished) : b.out ? 'Left' : 'Still racing', b === player))); }
const row = (i, a, t, me) => { const l = document.createElement('li'); if (me) l.className = 'me'; for (const v of [i, a, t]) { const s = document.createElement('span'); s.textContent = v; l.append(s); } return l; };
function renderNet() {
  $('netMsg').textContent = netMsg; $('netOut').hidden = !!net; $('netIn').hidden = !net; $('make').disabled = $('joinGo').disabled = netBusy;
  if (!net) { const open = new Map(), had = $('rooms').dataset.k; for (const p of lobby?.peers() || []) { const g = p.presence?.g; if (g && /^[a-z0-9]{4}$/.test(g.c) && !p.sameTab) open.set(g.c, g); }
    const k = JSON.stringify([...open.values()]); if (k === had) return; $('rooms').dataset.k = k; $('rooms').replaceChildren(...[...open.values()].slice(0, 12).map((g) => { const b = document.createElement('button'), m = MAPS.find((x) => x.id === g.m) || MAPS[0]; b.textContent = `${g.c.toUpperCase()}  ${cleanName(g.n)}, ${m.name}, ${Number(g.k) | 0} of 8${g.r ? ', racing' : ''}`; b.onclick = () => enterRoom(g.c); return b; })); $('noRooms').hidden = open.size > 0; return; }
  const list = net.people(), host = hostOf(list), me = amHost(list); $('code').textContent = net.code.toUpperCase(); $('crew').replaceChildren(...list.map((p, i) => row(i + 1, p.name + (p.me ? ' (you)' : ''), p.state === 'race' ? 'Racing' : p === host ? 'Host' : 'Ready', p.me)));
  const c = me ? { map: save.map, laps: save.laps, bots: save.bots } : host?.cfg; if (c) $('cfg').textContent = `${MAPS.find((m) => m.id === c.map).name}, ${c.laps} ${c.laps === 1 ? 'lap' : 'laps'}, ${c.bots ? 'computer buses fill the grid' : 'players only'}`; $('cfgHint').textContent = me ? 'You are the host. Change the map under Route and the laps under Race.' : 'The host picks the map and starts the race.'; $('botBox').hidden = !me;
}

// ---- race events --------------------------------------------------------------------------------------
let noteT = 0; const note = (t, bad) => { const n = $('note'); n.textContent = t; n.className = 'on' + (bad ? ' bad' : ''); noteT = bad ? .3 : 1.7; }, big = (t) => { const b = $('big'); b.textContent = t; b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); };
function event(k, b, x, ...a) {
  const me = b?.player, near = b && player && Math.hypot(b.x - player.x, b.z - player.z) < 70, sh = (v) => { if (!calm) cam.shake = Math.max(cam.shake, v); };
  if (k === 'count') { if (x > 0) { big(x); sound.tone(440, .22, 'square', .18); } } else if (k === 'go') { big('Go'); sound.tone(880, .6, 'square', .2); }
  else if (k === 'start') note('Perfect start'); else if (k === 'drift' && me) note(`Drift ${x.toFixed(1)} s, nitro up`); else if (k === 'near') note('Near miss, nitro up');
  else if (k === 'wall') { const s = a[0], w = effects.wheel(b, 0, 0), rx = -track.tz[b.t.i], rz = track.tx[b.t.i]; if (near) effects.sparks(w[0] + rx * s * 1.5, b.y + .5, w[2] + rz * s * 1.5, b.vx, b.vz, Math.min(24, 3 + x * 1.5)); if (me && x > 3) { sound.crash(clamp(x / 20)); sh(clamp(x / 18, .1, .9)); } }
  else if (k === 'bump') { if (near) effects.sparks(a[1], b.y + 1, a[2], b.vx, b.vz, Math.min(22, 4 + x * 2)); if (a[0]) { sound.crash(clamp(x / 16, .1, 1)); sh(clamp(x / 16, .1, .7)); } }
  else if (k === 'smash') { if (near) { effects.sparks(a[0], a[1] + .6, a[2], b.vx, b.vz, 26); effects.puff(a[0], a[1], a[2], 9, b.vx, b.vz); } if (me) { sound.crash(clamp(.3 + x / 60)); sh(.6); note('Traffic cleared'); } }
  else if (k === 'land' && me && x > 3) { sh(clamp(x / 18, .1, .8)); sound.crash(clamp(x / 40)); effects.puff(b.x, b.y, b.z, 8, b.vx, b.vz); }
  else if (k === 'lap' && me) { const best = save.best[map.id]; if (!best || x < best) { save.best[map.id] = x; store(); note(`Fastest lap ${fmt(x)}`); } else note(`Lap ${fmt(x)}`); if (b.lap === race.laps && race.mode !== 'knockout') big('Final lap'); sound.tone(660, .15, 'square', .14); sound.tone(990, .3, 'square', .14, undefined, .14); }
  else if (k === 'out') { if (!me) note(`${b.name} is out, ${x - 1} left`); sound.tone(220, .5, 'sawtooth', .14, undefined, 0, 110); }
  else if (k === 'finish' && me) { if (race.mode !== 'knockout' && (!save.best[map.id] || x < save.best[map.id])) { save.best[map.id] = x; store(); } big(b.out ? 'Out' : race.mode === 'trial' ? 'Finish' : ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][race.rank.indexOf(b)] || 'Finish'); cam.end = .001; for (const [i, f] of [523, 659, 784, 1046].entries()) sound.tone(f, .35, 'square', .13, undefined, i * .13); }
}
function results() {
  const P = player, trial = race.mode === 'trial', lv = LEVELS.find((l) => l.id === save.level); race.order(); const est = (b) => b.finished || race.time + Math.max(0, race.laps * track.length - b.prog) / 46, order = [...race.rank]; if (race.mode === 'knockout') order.sort((a, b) => (b.outAt || 1e9) - (a.outAt || 1e9) || b.prog - a.prog);
  const place = order.indexOf(P) + 1, record = Math.min(...P.laps) <= (ghostBest || 1e9) + 1e-6, len = race.mode === 'knockout' ? 1 : race.laps / 3, pay = Math.round((trial ? 200 : (PRIZES[place - 1] ?? 100) * (race.online ? 1 : lv.pay)) * len / 10) * 10 + (trial && record ? 300 : 0); save.fares += pay; store();
  $('rTitle').textContent = trial ? (record ? 'New best lap' : 'Run complete') : place === 1 ? 'You won' : `You finished ${['', '2nd', '3rd', '4th', '5th', '6th'][place - 1]}`; $('rSub').textContent = `${map.name}, ${MODES.find((m) => m.id === race.mode).name.toLowerCase()}`;
  const rows = trial ? P.laps.map((t, i) => [`Lap ${i + 1}`, fmt(t), t === Math.min(...P.laps)]) : order.map((b) => [b.name, race.mode === 'knockout' ? (b.outAt ? `Out at ${fmt(b.outAt)}` : 'Survived') : fmt(est(b)), b === P]);
  $('rList').replaceChildren(...rows.map(([a, t, me], i) => { const l = document.createElement('li'); if (me) l.className = 'me'; for (const v of [i + 1, a, t]) { const s = document.createElement('span'); s.textContent = v; l.append(s); } return l; })); if (race.online) { onlineTable(); net?.send({ st: 'done' }); } $('rPay').textContent = `${num(pay)} fares earned, ${num(save.fares)} in the box`; setScreen('result'); document.querySelector('#result .go').focus({ preventScroll: true });
}

// ---- input ---------------------------------------------------------------------------------------------
const keys = new Set(), KM = { ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'hand', ShiftLeft: 'nitro', ShiftRight: 'nitro', KeyN: 'nitro', KeyX: 'nitro', KeyH: 'horn' }; let view = 0;
const pause = () => { if (screen === 'race' && race.online) { keys.clear(); setScreen('pause'); document.querySelector('#pause .go').focus(); } else if (screen === 'race') { setScreen('pause'); sound.update(null, false); sound.ctx?.suspend?.(); document.querySelector('#pause .go').focus(); } }, resume = () => { setScreen('race'); sound.ctx?.resume?.(); keys.clear(); $('view').focus(); };
addEventListener('keydown', (e) => {
  if (screen === 'race') { const k = KM[e.code]; if (k) { keys.add(k); e.preventDefault(); if (k === 'horn') sound.horn(true); } if (e.repeat) return; if (e.code === 'KeyC') view = (view + 1) % 4; if (e.code === 'KeyR' && race.state !== 'grid') race.reset(player); if (e.code === 'Escape' || e.code === 'KeyP') pause(); if (e.code === 'KeyM') { sound.set('music', sound.vol.music ? 0 : save.music || .5); } }
  else if (screen === 'pause' && (e.code === 'Escape' || e.code === 'KeyP')) resume();
});
addEventListener('keyup', (e) => { const k = KM[e.code]; if (k) keys.delete(k); if (k === 'horn') sound.horn(false); }); const away = () => { keys.clear(); if (!race?.online) pause(); }; addEventListener('blur', away); document.addEventListener('visibilitychange', () => document.hidden && away());
if (isTouch) { $('touch').className = 'touch'; document.body.classList.add('is-touch'); }
const tk = new Set(); for (const b of document.querySelectorAll('#touch [data-k]')) { const on = (e) => { e.preventDefault(); tk.add(b.dataset.k); b.classList.add('on'); }, off = () => { tk.delete(b.dataset.k); b.classList.remove('on'); }; b.addEventListener('pointerdown', on); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, off); } $('tPause').onclick = pause; document.addEventListener('contextmenu', (e) => { if (screen === 'race') e.preventDefault(); });
let padPrev = []; function readInput(p) {
  const h = (k) => keys.has(k) || tk.has(k), i = p.in; i.steer = (h('right') ? 1 : 0) - (h('left') ? 1 : 0); i.brake = h('brake') ? 1 : 0; i.gas = h('gas') || (isTouch && !i.brake) ? 1 : 0; i.hand = h('hand'); i.nitro = h('nitro');
  const g = [...(navigator.getGamepads?.() || [])].find(Boolean); if (g) { const b = (n) => g.buttons[n]?.value || 0, x = g.axes[0] || 0, hit = (n) => b(n) > .5 && !padPrev[n]; if (Math.abs(x) > .12) i.steer = clamp(Math.sign(x) * ((Math.abs(x) - .12) / .88) ** 1.4, -1, 1); if (b(7) > .05) i.gas = b(7); if (b(6) > .05) i.brake = b(6); if (b(0) > .5) i.nitro = true; if (b(1) > .5 || b(5) > .5) i.hand = true; if (hit(3)) view = (view + 1) % 4; if (hit(2)) sound.horn(true); else if (padPrev[2] && b(2) < .5) sound.horn(false); if (hit(9)) pause(); padPrev = g.buttons.map((q) => q.value > .5); }
}

// ---- camera ----------------------------------------------------------------------------------------------
const cam = { yaw: 0, shake: 0, end: 0, fov: 62, y: 0 }, A = new THREE.Vector3(), B = new THREE.Vector3();
function follow(p, dt) {
  const tall = p.spec.H - 3.1, v = Math.max(0, p.vf), boost = p.boosting ? 1 : 0; camera.userData.i = p.t.i;
  if (cam.end) { cam.end += dt; const a = p.yaw + 2.5 + cam.end * .22, r = 17; A.set(p.x + Math.sin(a) * r, p.y + 4.2 + tall, p.z + Math.cos(a) * r); B.set(p.x, p.y + 2, p.z); camera.position.lerp(A, 1 - Math.exp(-3 * dt)); camera.lookAt(B); cam.fov = damp(cam.fov, 55, 3, dt); }
  else {
    const want = p.yaw - clamp(p.slip, -.7, .7) * (p.drift ? .55 : .25); let d = want - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); cam.yaw += d * (1 - Math.exp(-7.5 * dt)); cam.y = Math.abs(cam.y - p.y) > 8 ? p.y : damp(cam.y, p.y, 14, dt); const look = keys.has('look') ? Math.PI : 0, s = Math.sin(cam.yaw + look), c = Math.cos(cam.yaw + look);
    if (view < 2) { const dist = (view ? 18.5 : 13.6) + p.spec.L * .1 - v * .018 + boost * 1.4, h = (view ? 7.2 : 4.9) + tall * .9; cam.d = damp(cam.d || dist, dist, 4, dt); camera.position.set(p.x - s * cam.d, cam.y + h, p.z - c * cam.d); B.set(p.x + s * 9, cam.y + 2.1 + tall * .6 + track.at(p.t.s + 24, 0, A).y * .25 - p.t.y * .25, p.z + c * 9); track.project(camera.position.x, camera.position.z, p.t.i, cq); camera.position.y = Math.max(camera.position.y, cq.y + 2.4); camera.lookAt(B); }
    else { const f = p.spec.L / 2 + (view === 2 ? .55 : -(p.spec.id === 'school' ? 2.3 : .9)), h = view === 2 ? 1.0 : 2.15, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw); camera.position.set(p.x + fx * f, p.y + h - p.t.slope * -f, p.z + fz * f); B.copy(camera.position).add(A.set(fx, p.t.slope - .03, fz)); camera.up.set(0, 1, 0); camera.lookAt(B); camera.rotateZ(p.roll * .6 + Math.atan(p.t.bank)); }
    p.model.body.visible = view !== 3; cam.fov = damp(cam.fov, 60 + v * .17 + boost * 11, 4, dt);
  }
  if (cam.shake > .01 || boost) { const k = cam.shake * .5 + boost * (calm ? 0 : .035) + v * .0002; camera.position.x += (Math.random() - .5) * k; camera.position.y += (Math.random() - .5) * k; cam.shake *= Math.exp(-6 * dt); }
  camera.fov = cam.fov * (camera.aspect < .8 ? 1.18 : 1); camera.updateProjectionMatrix();
}
const cq = {};

// ---- HUD ---------------------------------------------------------------------------------------------------
const mini = $('mini').getContext('2d'); let mBase, mT;
function drawMiniBase() { const c = document.createElement('canvas'); c.width = c.height = 320; const g = c.getContext('2d'), X = [...track.x], Z = [...track.z], x0 = Math.min(...X), x1 = Math.max(...X), z0 = Math.min(...Z), z1 = Math.max(...Z), k = 280 / Math.max(x1 - x0, z1 - z0); mT = (x, z) => [160 + (x - (x0 + x1) / 2) * k, 160 + (z - (z0 + z1) / 2) * k]; for (const [w, s] of [[17, 'rgba(10,11,14,.7)'], [8, '#fff']]) { g.lineWidth = w; g.strokeStyle = s; g.lineJoin = 'round'; g.beginPath(); X.forEach((x, i) => g.lineTo(...mT(x, Z[i]))); g.closePath(); g.stroke(); } const [a, b] = mT(X[0], Z[0]); g.fillStyle = '#d7201c'; g.fillRect(a - 4, b - 13, 8, 26); mBase = c; }
function hud(now) {
  const p = player, kmh = Math.abs(p.vf) * 3.6; $('speed').textContent = Math.round(kmh); $('arc').style.strokeDasharray = `${clamp(kmh / 310) * 100} 100`; $('arc').style.stroke = p.boosting ? '#7fd4ff' : kmh > 215 ? '#ff5a4f' : '#fff'; $('gear').textContent = sound.gear || 1; $('nos').style.transform = `scaleX(${p.nitro / p.tank})`;
  mini.clearRect(0, 0, 320, 320); mini.drawImage(mBase, 0, 0); for (const b of race.buses) if (!b.out) { const [x, y] = mT(b.x, b.z); mini.beginPath(); mini.arc(x, y, b === p ? 13 : 9, 0, 7); mini.fillStyle = b === p ? '#ffb21e' : '#' + new THREE.Color(b.color).getHexString(); mini.fill(); mini.lineWidth = 3; mini.strokeStyle = '#15171b'; mini.stroke(); }
  if (p.wrong > 1.2) note('Wrong way', true);
  const spots = []; for (const b of race.rank) if (b.tag) { A.set(b.x, b.y + b.spec.H + 1.1, b.z); const d = A.distanceTo(camera.position); A.project(camera); const px = (A.x + 1) / 2 * innerWidth; let py = (1 - A.y) / 2 * innerHeight; const on = !b.out && Math.abs(b.pos - p.pos) < 3 && d < 130 && A.z < 1 && Math.abs(A.x) < 1 && Math.abs(A.y) < 1; b.tag.style.display = on ? '' : 'none'; if (on) { for (const s of spots) if (Math.abs(s[0] - px) < 130 && Math.abs(s[1] - py) < 26) py = s[1] - 27; spots.push([px, py]); b.tag.textContent = `${b.pos}  ${b.name}`; b.tag.style.opacity = clamp((130 - d) / 40); b.tag.style.transform = `translate(${px}px,${py}px) translate(-50%,-100%)`; } }
  if (now - lastHud < .12) return; lastHud = now; $('pos').textContent = p.pos; $('posOf').textContent = `of ${race.buses.filter((b) => !b.out).length}`; $('time').textContent = fmt(race.time);
  if (race.mode === 'knockout') { $('lapLabel').textContent = 'Next out in'; $('lap').textContent = `${Math.ceil(race.knock)} s`; } else { $('lapLabel').textContent = 'Lap'; $('lap').textContent = `${Math.min(p.lap, race.laps)} of ${race.laps}`; } $('bestLine').textContent = save.best[map.id] ? `Best lap ${fmt(save.best[map.id])}` : '';
  $('board').replaceChildren(...race.rank.map((b, i) => { const l = document.createElement('li'); l.className = (b === p ? 'me' : '') + (b.out ? ' out' : ''); const n = document.createElement('b'); n.textContent = i + 1; l.append(n, b.name); return l; }));
}

// ---- menu ---------------------------------------------------------------------------------------------------
let tab = 'route'; const opts = (id, list, cur, set) => $(id).replaceChildren(...list.map(([v, t, sub]) => { const b = document.createElement('button'); b.textContent = t; if (sub) { const s = document.createElement('span'); s.textContent = sub; b.append(s); } b.setAttribute('aria-pressed', v === cur); b.onclick = () => { set(v); store(); renderUI(); }; return b; }));
const CARD = { coast: 'linear-gradient(120deg,#0c4a5c,#d9703a)', city: 'linear-gradient(120deg,#241238,#a01f5c)', alpine: 'linear-gradient(120deg,#1d4f91,#6d9cc7)', canyon: 'linear-gradient(120deg,#7a2c14,#cf7a3a)' };
function buyBus(s) { if (save.fares < s.price) return; save.fares -= s.price; save.owned.push(s.id); store(); sound.init(); sound.tone(660, .12, 'square', .14); sound.tone(990, .25, 'square', .14, undefined, .1); renderUI(); }
function renderUI() {
  renderNet(); $('fares').textContent = num(save.fares); for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === tab); for (const d of document.querySelectorAll('[data-pane]')) d.classList.toggle('on', d.dataset.pane === tab);
  $('maps').innerHTML = MAPS.map((m) => { const t = trackOf(m); let d = ''; for (let i = 0; i < t.n; i += 5) d += (i ? 'L' : 'M') + (t.x[i] | 0) + ' ' + (t.z[i] | 0); return `<button data-map="${m.id}" aria-pressed="${m.id === save.map}" style="background:${CARD[m.id]}"><div><b>${m.name}</b><span>${m.blurb}</span><span>${(t.length / 1000).toFixed(1)} km${save.best[m.id] ? ', best ' + fmt(save.best[m.id]) : ''}</span></div><svg viewBox="-520 -480 1000 960" aria-hidden="true"><path d="${d}Z"/></svg></button>`; }).join('');
  for (const b of $('maps').children) b.onclick = () => { if (save.map === b.dataset.map) return; save.map = b.dataset.map; store(); toMenu(); };
  const s = pickBus(), own = save.owned.includes(s.id), u = save.ups[s.id] || {}; $('busName').textContent = s.name; $('busKind').textContent = s.kind;
  $('stats').innerHTML = [['Top speed', (s.top * (1 + .025 * (u.engine || 0)) - 48) / 24], ['Pull', (s.accel * (1 + .07 * (u.engine || 0)) - 6) / 8], ['Grip', (s.grip * (1 + .05 * (u.tyres || 0)) - 18) / 15], ['Weight', s.mass / 1.4]].map(([n, v]) => `<div>${n}<i><u style="width:${clamp(v) * 100}%"></u></i></div>`).join('');
  $('paints').replaceChildren(...[...new Set([s.color, ...PAINTS])].map((c) => { const b = document.createElement('button'); b.style.background = '#' + c.toString(16).padStart(6, '0'); b.setAttribute('aria-label', 'Paint ' + b.style.background); b.setAttribute('aria-pressed', c === (save.paint[s.id] ?? s.color)); b.onclick = () => { save.paint[s.id] = c; store(); showcase(); renderUI(); }; return b; }));
  $('ups').replaceChildren(...UPGRADES.map((up) => { const l = u[up.id] || 0, cost = up.price * (l + 1), b = document.createElement('button'); b.innerHTML = `<span>${up.name}</span><em>${[0, 1, 2].map((i) => `<s class="${i < l ? 'on' : ''}"></s>`).join('')}</em><span>${l >= MAX_UPGRADE ? 'Maxed' : num(cost) + ' fares'}</span>`; b.disabled = !own || l >= MAX_UPGRADE || save.fares < cost; b.onclick = () => { save.fares -= cost; (save.ups[s.id] ||= {})[up.id] = l + 1; store(); renderUI(); }; return b; }));
  opts('modes', MODES.map((m) => [m.id, m.name, m.blurb]), save.mode, (v) => (save.mode = v)); opts('laps', [1, 2, 3, 5].map((n) => [n, String(n)]), save.laps, (v) => (save.laps = v)); opts('levels', LEVELS.map((l) => [l.id, l.name]), save.level, (v) => (save.level = v)); opts('traffic', [[true, 'On'], [false, 'Off']], save.traffic, (v) => (save.traffic = v));
  opts('gfx', [[0, 'Low'], [1, 'Medium'], [2, 'High']], save.gfx, (v) => { if (v === save.gfx) return; save.gfx = v; scale = 1; buildComposer(); resize(); toMenu(true); }); $('sfx').value = save.sfx; $('mus').value = save.music;
  if (net) { const pf = profile(), k = JSON.stringify([pf, save.map, save.laps, save.bots]); if (k !== net.sent) { net.sent = k; net.send(pf); net.setHost({ m: save.map, l: save.laps, b: save.bots }); } }
  opts('bots', [[true, 'On'], [false, 'Off']], save.bots, (v) => (save.bots = v));
  const g = $('go'); if (net && own) { const me = amHost(); g.textContent = me ? 'Start online race' : 'Waiting for the host'; g.disabled = !me; return; } g.textContent = own ? 'Start race' : save.fares >= s.price ? `Buy for ${num(s.price)} fares` : `Costs ${num(s.price)} fares`; g.disabled = !own && save.fares < s.price;
}
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => { tab = b.dataset.tab; renderUI(); if (tab === 'online' && !net) goOnline(); };
$('nick').value = save.name; $('nick').oninput = (e) => { save.name = e.target.value.slice(0, 16); store(); }; $('make').onclick = () => enterRoom([...crypto.getRandomValues(new Uint8Array(4))].map((n) => 'abcdefghjkmnpqrstuvwxyz23456789'[n % 31]).join(''), true); $('joinBox').onsubmit = (e) => { e.preventDefault(); const c = $('joinCode').value.trim().toLowerCase(); if (/^[a-z0-9]{4}$/.test(c)) enterRoom(c); else sayNet('Room codes are four letters or numbers.'); }; $('leave').onclick = leaveRoom;
const cycle = (d) => { save.bus = BUSES[(BUSES.indexOf(pickBus()) + d + BUSES.length) % BUSES.length].id; store(); showcase(); renderUI(); }; $('prevBus').onclick = () => cycle(-1); $('nextBus').onclick = () => cycle(1);
$('sfx').oninput = (e) => { save.sfx = +e.target.value; sound.set('sfx', save.sfx); store(); }; $('mus').oninput = (e) => { save.music = +e.target.value; sound.set('music', save.music); store(); }; $('go').onclick = startRace;
document.addEventListener('click', (e) => { const d = e.target.dataset?.do; if (!d) return; if (d === 'resume') resume(); else { sound.ctx?.resume?.(); if (race?.online) { tab = 'online'; toMenu(); return; } if (d === 'next') save.map = MAPS[(MAPS.indexOf(map) + 1) % MAPS.length].id; if (d === 'menu') toMenu(); else startRace(); store(); } });

// ---- loop -----------------------------------------------------------------------------------------------------
let last = performance.now(), slow = 0, fast = 0;
function simulate(dt) { if (race.online && live) { const now = performance.now(); if (live.t0) race.clock = (now - live.t0) / 1000 - dt; if (net) { const list = net.people(); net.receive(live.id, race, list, hostOf(list)?.id); if (now - lastSend > 50) { lastSend = now; net.publish(live.id, player, amHost(list) ? race.bots : null, race.held ? 0 : race.clock); } } } const n = Math.ceil(dt * 90); for (let i = 0; i < n; i++) { if (!player.autopilot && !player.finished) readInput(player); race.step(dt / n); } if (player.autopilot && race.state === 'grid') player.in.gas = 0; }
function frame(now) {
  requestAnimationFrame(frame); const real = (now - last) / 1000; last = now; const dt = Math.min(real, race?.online ? .1 : .05); if (screen === 'load' || !world) return; if (window.__hold) return;
  if (screen !== 'pause') clock += dt;
  if ((screen === 'race' || screen === 'result' || (screen === 'pause' && race?.online)) && race) {
    simulate(dt); for (const b of race.buses) if (!b.out || b.player) { b.sync(track); if (Math.hypot(b.x - player.x, b.z - player.z) < 130) effects.bus(b, dt); } follow(player, dt); if (!race) return; hud(clock); if (noteT > 0 && (noteT -= dt) <= 0) $('note').className = '';
    if (cam.end > 3.2 && screen === 'race') results(); sound.update(screen === 'race' ? player : null, screen === 'race', map.weather === 'rain'); const fx0 = Math.sin(player.yaw), fz0 = Math.cos(player.yaw); head.position.set(player.x + fx0 * 5, player.y + 2.2, player.z + fz0 * 5); head.target.position.set(player.x + fx0 * 40, player.y - 1 + player.t.slope * 40, player.z + fz0 * 40);
    if (fx) { fx.uniforms.k.value = calm ? 0 : damp(fx.uniforms.k.value, (player.boosting ? .17 : 0) + Math.max(0, player.vf - 38) * .0021, 5, dt); fx.uniforms.ab.value = calm ? 0 : player.boosting ? .035 : player.hit * .03; }
  } else if (screen === 'menu' && showBus) { const b = showBus, a = b.yaw + .62 + (calm ? 0 : Math.sin(clock * .16) * .5), r = (innerWidth <= 620 ? 21 : 16.5) + b.spec.H - 3; b.spin = 0; b.sync(track); camera.position.set(b.x + Math.sin(a) * r, b.y + 2.7, b.z + Math.cos(a) * r); camera.lookAt(b.x, b.y + b.spec.H * .52 + .6, b.z); if (camera.fov !== 46) { camera.fov = 46; camera.updateProjectionMatrix(); } camera.userData.i = b.t.i; head.position.set(b.x + Math.sin(b.yaw) * 5, b.y + 2, b.z + Math.cos(b.yaw) * 5); head.target.position.set(b.x + Math.sin(b.yaw) * 40, b.y - 1, b.z + Math.cos(b.yaw) * 40); if (fx) fx.uniforms.k.value = fx.uniforms.ab.value = 0; }
  draw(screen === 'pause' && !race?.online ? 0 : dt);
  // hold frame rate by trimming resolution, never the other way round mid-corner
  if (screen === 'race' && real < .5) { if (real > .026) slow++; else fast++; if (slow + fast >= 90) { if (slow > 55 && scale > .5) { scale *= .85; resize(); } slow = fast = 0; } }
}
function draw(dt) { effects.update(dt, renderer.domElement.height * .9); world.update(dt, camera, clock); composer ? composer.render(dt) : renderer.render(scene, camera); }
window.__game = { get s() { return { net, live, race, player, screen, map, track, cam, camera, renderer, scene, world }; }, startRace, toMenu, simulate, follow, draw, hud, save, setView: (v) => (view = v), sync() { for (const b of race.buses) b.sync(track); }, fxBus(dt) { for (const b of race.buses) effects.bus(b, dt); } };

(async () => { try { await Promise.race([Promise.all(['800 40px', 'italic 800 40px', '700 20px', '600 20px'].map((f) => document.fonts.load(f + ' "Barlow Condensed"'))), new Promise((r) => setTimeout(r, 2500))]); } catch { /* fallback font */ } buildComposer(); resize(); try { await toMenu(true); } catch (e) { $('loadMsg').textContent = 'The game could not start: ' + e.message; throw e; } last = performance.now(); requestAnimationFrame(frame); })();
