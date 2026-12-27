// Everything you would tune by hand lives here: routes (maps), buses, rivals, prices.
// Track points are [x, z, height] in metres and form a closed loop. `bridges` and
// `tunnels` are [from, to] ranges measured in control-point numbers.

export const MAPS = [
  {
    id: 'coast', name: 'Sunset Coast', blurb: 'Long sweepers and a sea bridge at golden hour',
    points: [[0,-380,9],[200,-400,9],[360,-300,13],[405,-120,17],[345,50,17],[400,220,14],[330,390,10],[130,440,12],[-60,350,18],[-120,170,26],[-290,100,34],[-420,-50,36],[-390,-250,24],[-200,-355,12]],
    bridges: [[2.1, 6.1]], tunnels: [[9.7, 10.6]], halfWidth: 11, lamps: 60,
    sky: { top: 0x2b5fa8, horizon: 0xffb070, bottom: 0x8a6a5c, sun: 0xffc27a, sunDir: [0.72, 0.21, 0.42], clouds: 0.55, cloudColor: 0xffc9a0, stars: 0 },
    fog: [0xf0b389, 0.00085], sunLight: [0xffc48a, 3.6], hemi: [0x9fc0ea, 0x8a7355, 1.15], exposure: 0.95, env: 0.75,
    ground: 'grass', rock: 'rock', water: 0x0c4a5c, weather: null, night: false, vol: .72, grade: { shadow: [.94, .97, 1.08], light: [1.05, 1.0, .93], contrast: .22, sat: 1.06 }, bloom: 0.26,
    barrier: 'rail', music: { bpm: 122, root: 45, scale: [0,3,5,7,10] },
  },
  {
    id: 'city', name: 'Neon Downtown', blurb: 'Wet streets, tight blocks and skyscrapers at night',
    points: [[0,-300,1],[180,-300,1],[318,-290,1],[375,-195,1],[355,-60,1],[255,10,2],[245,120,7],[335,205,10],[340,325,7],[225,390,2],[45,380,1],[-55,290,1],[-65,155,1],[-165,80,1],[-300,55,1],[-385,-45,1],[-375,-200,1],[-285,-295,1],[-140,-302,1]],
    bridges: [[5.4, 8.6]], tunnels: [[13.2, 14.6]], halfWidth: 11, lamps: 34,
    sky: { top: 0x05060f, horizon: 0x3b1f46, bottom: 0x120d1c, sun: 0x9fb4ff, sunDir: [-0.4, 0.62, 0.35], clouds: 0.5, cloudColor: 0x4a2a55, stars: 0.5 },
    fog: [0x24162f, 0.0021], sunLight: [0x92a4e8, 0.9], hemi: [0x6a6fb8, 0x3a2a3c, 1.5], exposure: 1.15, env: 1.1,
    ground: 'pavement', rock: 'pavement', water: null, weather: 'rain', night: true, vol: .5, grade: { shadow: [.93, .98, 1.12], light: [1.04, .99, 1.0], contrast: .2, sat: 1.05 }, bloom: 0.55,
    barrier: 'concrete', music: { bpm: 128, root: 40, scale: [0,2,3,7,8] },
  },
  {
    id: 'alpine', name: 'Alpine Pass', blurb: 'Climb to a snowbound summit, then hold on downhill',
    points: [[0,-420,20],[200,-430,22],[380,-360,29],[430,-200,41],[320,-90,53],[160,-115,63],[40,-15,73],[110,130,83],[285,160,92],[400,280,96],[325,420,90],[120,440,80],[-60,370,72],[-155,230,63],[-150,60,54],[-260,-40,45],[-420,-70,37],[-475,-220,29],[-380,-370,23],[-190,-412,20]],
    bridges: [[13.3, 14.5]], tunnels: [[7.8, 9.1], [16.4, 17.3]], halfWidth: 10.5, lamps: 0,
    sky: { top: 0x2a6bc0, horizon: 0xcfe3f5, bottom: 0xb9c9d8, sun: 0xfff2dc, sunDir: [0.5, 0.5, -0.6], clouds: 0.45, cloudColor: 0xffffff, stars: 0 },
    fog: [0xc6dbee, 0.00105], sunLight: [0xfff0d8, 3.4], hemi: [0xb6d4f5, 0x8e9aac, 1.25], exposure: 0.82, env: 0.7,
    ground: 'snow', rock: 'rock', water: null, weather: 'snow', night: false, vol: .55, grade: { shadow: [.95, 1.0, 1.07], light: [1.02, 1.0, .985], contrast: .2, sat: .98 }, bloom: 0.16,
    barrier: 'rail', music: { bpm: 118, root: 43, scale: [0,2,5,7,9] },
  },
  {
    id: 'canyon', name: 'Red Canyon', blurb: 'Flat out through desert mesas and over the gorge',
    points: [[0,-350,10],[220,-342,10],[395,-255,15],[425,-85,23],[310,40,30],[375,200,34],[300,365,30],[100,350,26],[15,205,18],[-95,125,13],[-205,220,15],[-330,325,21],[-470,230,26],[-455,50,22],[-340,-65,18],[-395,-225,13],[-220,-342,10]],
    bridges: [[6.1, 7.1]], tunnels: [[12.1, 12.8]], halfWidth: 11.5, lamps: 0,
    sky: { top: 0x2f73c4, horizon: 0xf0d3a8, bottom: 0xb98a60, sun: 0xfff0cf, sunDir: [-0.55, 0.46, -0.5], clouds: 0.3, cloudColor: 0xfff3e2, stars: 0 },
    fog: [0xe6c49c, 0.0008], sunLight: [0xffe2b4, 3.9], hemi: [0xaecbf0, 0xb06a3c, 1.1], exposure: 0.85, env: 0.65,
    ground: 'sand', rock: 'redrock', water: null, weather: 'dust', night: false, vol: .7, grade: { shadow: [.95, .98, 1.05], light: [1.05, 1.0, .94], contrast: .24, sat: 1.0 }, bloom: 0.16,
    barrier: 'rail', music: { bpm: 126, root: 38, scale: [0,1,5,7,10] },
  },
];

// top = m/s, accel = m/s², grip = cornering m/s², mass decides who wins a shove.
export const BUSES = [
  { id: 'city', name: 'Metro 12', kind: 'City bus', price: 0, L: 11, W: 2.55, H: 3.15, axles: [-3.1, 3.0], top: 58, accel: 9.6, grip: 25, mass: 1.0, boost: 1.0, color: 0xd7201c, number: '12' },
  { id: 'school', name: 'Big Yellow', kind: 'School bus', price: 0, L: 10.4, W: 2.5, H: 3.1, axles: [-2.9, 3.35], top: 56, accel: 10.4, grip: 26.5, mass: 0.95, boost: 1.0, color: 0xf6ae14, number: '07' },
  { id: 'double', name: 'Double Decker', kind: 'Double-decker', price: 1500, L: 10.6, W: 2.55, H: 4.4, axles: [-2.9, 3.2], top: 59.5, accel: 9.2, grip: 24.5, mass: 1.3, boost: 1.1, color: 0xd7201c, number: '88' },
  { id: 'coach', name: 'Grand Tourer', kind: 'Touring coach', price: 3000, L: 12.2, W: 2.6, H: 3.55, axles: [-3.9, -2.6, 3.7], top: 63, accel: 9.8, grip: 25.5, mass: 1.15, boost: 1.1, color: 0x1550a8, number: '301' },
  { id: 'racer', name: 'Redline GT', kind: 'Race-built bus', price: 6000, L: 10.8, W: 2.65, H: 2.85, axles: [-3.0, 3.1], top: 66, accel: 11.2, grip: 28, mass: 1.0, boost: 1.2, color: 0x16181c, number: '1' },
];

export const PAINTS = [0xd7201c, 0xf6ae14, 0x1550a8, 0x0d8a72, 0xf2f2ee, 0x16181c, 0xf05a1a, 0x7a2f9a];

export const RIVALS = [
  { name: 'Airport Flyer', bus: 'coach', color: 0xf2f2ee },
  { name: 'School Run', bus: 'school', color: 0xf6ae14 },
  { name: 'Crosstown 42', bus: 'city', color: 0x0d8a72 },
  { name: 'Night Owl', bus: 'racer', color: 0x7a2f9a },
  { name: 'Top Deck', bus: 'double', color: 0x1550a8 },
];

export const MODES = [
  { id: 'circuit', name: 'Circuit', blurb: 'First across the line wins' },
  { id: 'knockout', name: 'Knockout', blurb: 'Last place is dropped every 25 seconds after a 45 second start' },
  { id: 'trial', name: 'Time trial', blurb: 'Empty road, just you and the clock' },
];
export const LEVELS = [
  { id: 'easy', name: 'Easy', speed: 0.85, pay: 0.7 },
  { id: 'medium', name: 'Medium', speed: 0.925, pay: 1 },
  { id: 'hard', name: 'Hard', speed: 1.0, pay: 1.5 },
];
export const UPGRADES = [
  { id: 'engine', name: 'Engine', price: 500 },
  { id: 'tyres', name: 'Tyres', price: 400 },
  { id: 'nitro', name: 'Nitro', price: 450 },
];
export const MAX_UPGRADE = 3;
export const PRIZES = [1000, 650, 450, 300, 200, 120];

// Online play: leave empty when the game is served by server.js. If the game files live on a
// static host and server.js runs elsewhere, put its address here, e.g. 'wss://play.example.com/ws'.
export const SERVER = '';
