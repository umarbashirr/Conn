/* The world: seven floating islands on one path, a camera that follows the
   player along it, and a sky that changes from island to island. It knows
   nothing of the page. main.js tells it how far along the path to be and what
   just happened, and it tells main.js what was picked up or tapped. */
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { THREE, ball, board, box, clamp, clay, damp, group, lerp, mesh, pill, rod, smooth, vinyl } from './kit.js';
import { Bot } from './bot.js';

const GAP = 17;
const R = 6.4;
const STAND = 2.2;      // how far in front of an island's middle you stand
const ISLES = [
  { y: 0, z: 0, top: '#8fd694', edge: '#6fbf7c', soil: '#c98f62' },
  { y: 0.9, z: -1.4, top: '#ffd074', edge: '#f2b64c', soil: '#c27f4f' },
  { y: 0.2, z: 1, top: '#8bd3ea', edge: '#66b9d8', soil: '#7d8fb8' },
  { y: 1.5, z: -1, top: '#b7a4f5', edge: '#9a84e6', soil: '#6d5fa8' },
  { y: 0.6, z: 0.8, top: '#ff9f8c', edge: '#ee7f6c', soil: '#a85a5f' },
  { y: 1.4, z: -0.6, top: '#6fc7a4', edge: '#4fae8a', soil: '#6a5a72' },
  { y: 2.2, z: 0, top: '#fff1dd', edge: '#ffd9b0', soil: '#e58a57' },
];
// How much of each island, from the ground up, an upright screen has to fit.
const TALL = [3.3, 4.6, 6.3, 5, 4.6, 4.2, 5.6];
export const LAST = ISLES.length - 1;

// Sky for each island: top, horizon, sunlight, its strength, the fill, stars.
const SKIES = [
  ['#5bb8ff', '#dcf3ff', '#fff6e8', 2.6, 1.0, 0],
  ['#ffc46b', '#fff0d2', '#ffe2ae', 2.7, 1.0, 0],
  ['#5fb8fb', '#dff5ff', '#ffffff', 2.7, 1.05, 0],
  ['#6fc3ff', '#ffe6cf', '#fff1dd', 2.6, 1.0, 0],
  ['#ff8f7a', '#ffdcc2', '#ffd0ad', 2.5, 1.0, 0],
  ['#1d1c4f', '#7b55a6', '#a9a4ff', 0.85, 0.5, 1],
  ['#ff9d5c', '#ffeacb', '#ffe3bd', 2.7, 1.05, 0],
];
// The clock island's sky by the hour.
const HOURS = [
  [0, ['#14143d', '#3c3478', '#8f95ff', 0.7, 0.42, 1]],
  [5, ['#2a2866', '#b2719c', '#b4a5ff', 0.9, 0.5, 0.8]],
  [6.5, ['#7fb1ee', '#ffc9a3', '#ffd2a6', 1.9, 0.85, 0.05]],
  [9, ['#6fc3ff', '#eaf6ff', '#fff6e6', 2.7, 1.05, 0]],
  [15, ['#67bdfd', '#e6f5ff', '#ffffff', 2.8, 1.05, 0]],
  [17.5, ['#ff9e63', '#ffe0ae', '#ffcf94', 2.4, 0.95, 0]],
  [19.5, ['#5a3f8f', '#f08a84', '#ffa58f', 1.3, 0.65, 0.35]],
  [21.5, ['#191847', '#4a3d86', '#949aff', 0.75, 0.44, 1]],
  [24, ['#14143d', '#3c3478', '#8f95ff', 0.7, 0.42, 1]],
];
const skyOf = (s) => ({ top: new THREE.Color(s[0]), low: new THREE.Color(s[1]), sun: new THREE.Color(s[2]), power: s[3], fill: s[4], stars: s[5] });
const mixSky = (a, b, t) => ({ top: a.top.clone().lerp(b.top, t), low: a.low.clone().lerp(b.low, t), sun: a.sun.clone().lerp(b.sun, t), power: lerp(a.power, b.power, t), fill: lerp(a.fill, b.fill, t), stars: lerp(a.stars, b.stars, t) });
const SKY = SKIES.map(skyOf);
const HOUR = HOURS.map(([h, s]) => [h, skyOf(s)]);
function hourSky(h) {
  const i = Math.max(0, HOUR.findLastIndex(([at]) => at <= h));
  const [a, b] = [HOUR[i], HOUR[Math.min(i + 1, HOUR.length - 1)]];
  return mixSky(a[1], b[1], b[0] === a[0] ? 0 : (h - a[0]) / (b[0] - a[0]));
}

// Where the path is, `u` islands along.
const EDGE = 0.3;
export function pathAt(u, out = new THREE.Vector3()) {
  const c = clamp(u, 0, LAST);
  const i = Math.min(Math.floor(c), LAST - 1);
  const f = c - i;
  const [a, b] = [ISLES[i], ISLES[i + 1]];
  const over = clamp((f - EDGE) / (1 - EDGE * 2));
  return out.set((i + f) * GAP, lerp(a.y, b.y, smooth(over)) + Math.sin(over * Math.PI) * 0.45, lerp(a.z, b.z, smooth(f)) + STAND);
}

// ------------------------------------------------------------ the scenery

function island({ y, z, top, edge, soil }, i) {
  const g = new THREE.Group();
  const v = (pts) => pts.map(([a, b]) => new THREE.Vector2(a, b));
  const turf = new THREE.LatheGeometry(v([[0, 0], [R - 0.5, 0], [R - 0.15, -0.12], [R, -0.45], [R - 0.12, -0.8], [R - 0.6, -1]]), 56);
  const rock = new THREE.LatheGeometry(v([[R - 0.35, -0.7], [R - 0.7, -1.7], [R - 2, -2.8], [R - 2.7, -3.9], [R - 4.6, -4.9], [0.2, -5.7]]), 11);
  g.add(mesh(turf, clay(edge)), mesh(new THREE.CircleGeometry(R - 0.5, 56), clay(top), 0, 0.012, 0, { r: [-Math.PI / 2, 0, 0], cast: false }), mesh(rock, clay(soil, { flatShading: true })));
  // A worn path across the middle.
  g.add(mesh(new THREE.PlaneGeometry(R * 1.86, 1.7), clay(new THREE.Color(top).lerp(new THREE.Color('#fff'), 0.4).getStyle()), 0, 0.022, STAND, { r: [-Math.PI / 2, 0, 0], cast: false }));
  g.position.set(i * GAP, y, z);
  return g;
}
const tree = (leaf = '#5fbf7a') => group(
  mesh(rod(0.14, 0.2, 1.2, 10), clay('#9a6b4a'), 0, 0.6, 0),
  mesh(ball(0.95), clay(leaf), 0, 1.8, 0, { s: [1, 1.05, 1] }), mesh(ball(0.6), clay(leaf), 0.5, 1.35, 0.35), mesh(ball(0.55), clay(leaf), -0.5, 1.4, 0.2),
);
const placed = (o, x, y, z, s = 1, ry = 0) => { o.position.set(x, y, z); o.scale.setScalar(s); o.rotation.y = ry; return o; };
const bush = (c) => group(mesh(ball(0.5), clay(c), 0, 0.3, 0), mesh(ball(0.36), clay(c), 0.45, 0.22, 0.1), mesh(ball(0.32), clay(c), -0.42, 0.2, 0.12));
const flower = (c) => group(mesh(rod(0.025, 0.025, 0.4, 6), clay('#4f9d63'), 0, 0.2, 0), mesh(ball(0.12, 12), clay(c), 0, 0.44, 0), mesh(ball(0.06, 10), clay('#fff3c4'), 0, 0.46, 0.09));
const stone = (c = '#d9d4e2') => mesh(new THREE.DodecahedronGeometry(0.36, 1), clay(c, { flatShading: true }), 0, 0.18, 0, { s: [1.2, 0.8, 1] });
const cloud = () => { const w = clay('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.2 }); return group([[0, 0, 0, 1.5], [1.5, -0.2, 0.2, 1.1], [-1.5, -0.25, 0.1, 1], [0.6, 0.6, -0.2, 1.1], [-0.7, 0.45, 0, 0.95]].map(([x, y, z, s]) => mesh(ball(1, 18), w, x, y, z, { s: [s, s * 0.78, s * 0.8], cast: false }))); };

export class World {
  constructor(canvas, { reduced = false } = {}) {
    this.canvas = canvas;
    this.reduced = reduced;
    this.on = {};
    const small = Math.min(innerWidth, innerHeight) < 700 || matchMedia('(pointer: coarse)').matches;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: true });
    this.dpr = Math.min(devicePixelRatio || 1, small ? 1.6 : 1.75);
    this.r.setPixelRatio(this.dpr);
    this.r.shadowMap.enabled = true;
    this.r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.r.shadowMap.autoUpdate = false;
    this.r.toneMapping = THREE.NeutralToneMapping;
    this.r.toneMappingExposure = 1;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog('#fff', 30, 78);
    const pm = new THREE.PMREMGenerator(this.r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.cam = new THREE.PerspectiveCamera(30, 1, 0.1, 220);
    this.hemi = new THREE.HemisphereLight('#fff', '#d8bfd0', 0.6);
    this.sun = new THREE.DirectionalLight('#fff', 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
    Object.assign(this.sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 60 });
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.u = 0; this.want = 0; this.hour = 6.5; this.shift = new THREE.Vector2(); this.t = 0;
    this.pointer = new THREE.Vector2(0, 0); this.bots = []; this.moving = [];
    this.pos = pathAt(0); this.v = new THREE.Vector3(); this.leapt = 0;
    this.#sky();
    this.#isles();
    this.player = this.addBot('stack', '#22b8b0', [], 0, 0, 0);
    this.player.onLand = () => this.on.land?.();
    this.#tokens();
    this.resize();
  }

  // ---------------------------------------------------------------- set-up

  #sky() {
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color() }, low: { value: new THREE.Color() }, stars: { value: 0 }, t: { value: 0 } },
      vertexShader: 'varying vec3 p; void main(){ p = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: `varying vec3 p; uniform vec3 top, low; uniform float stars, t;
        float h(vec3 q){ return fract(sin(dot(q, vec3(12.9898,78.233,37.719))) * 43758.5453); }
        void main(){
          vec3 c = mix(low, top, smoothstep(-.12, .5, p.y));
          vec3 g = p * 90.; vec3 id = floor(g); float r = h(id);
          float d = length(fract(g) - .5);
          c += stars * step(.985, r) * smoothstep(.32, .0, d) * (.65 + .35 * sin(t * 2. + r * 90.));
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    });
    this.dome = mesh(new THREE.SphereGeometry(110, 32, 20), this.skyMat, 0, 0, 0, { cast: false });
    this.scene.add(this.dome);
    // The sun and moon over the clock island.
    this.sunBall = mesh(ball(1.9), new THREE.MeshBasicMaterial({ color: '#fff0b8', fog: false }), 0, 0, 0, { cast: false });
    const moon = clay('#f3efff', { emissive: '#cfc8ff', emissiveIntensity: 0.75, fog: false });
    this.moonBall = group(mesh(ball(1.5), moon, 0, 0, 0, { cast: false }), mesh(ball(0.3), clay('#cfc7ee', { fog: false }), -0.5, 0.4, 1.3, { cast: false }), mesh(ball(0.2), clay('#cfc7ee', { fog: false }), 0.4, -0.3, 1.38, { cast: false }));
    this.scene.add(this.sunBall, this.moonBall);
    this.clouds = Array.from({ length: 15 }, (_, i) => {
      const c = placed(cloud(), i * 8.6 - 10, 4.5 + ((i * 37) % 7) * 0.95 - (i % 3 === 0 ? 9.5 : 0), -13 - ((i * 53) % 13), 0.8 + ((i * 29) % 9) / 9);
      this.scene.add(c);
      return c;
    });
  }

  #isles() {
    this.isles = ISLES.map((d, i) => { const g = island(d, i); this.scene.add(g); return g; });
    const add = (i, ...o) => { this.isles[i].add(...o); return o[0]; };
    const treeAt = (i, x, z, s, c) => { const o = placed(tree(c), x, 0, z, s, x); add(i, o); this.moving.push({ o, kind: 'sway', k: x * 3 + i }); };
    // Bridges: planks laid on the path between islands.
    for (let i = 0; i < LAST; i++) {
      const bridge = new THREE.Group();
      const wood = [clay('#e9b27c'), clay('#dfa56d')];
      const rail = [[], []];
      for (let k = 0; k <= 12; k++) {
        const u = i + lerp(0.335, 0.665, k / 12);
        const p = pathAt(u); const q = pathAt(u + 0.01);
        const m = mesh(box(0.4, 0.14, 1.9, 0.05), wood[k % 2], p.x, p.y - 0.07, p.z, { r: [0, -Math.atan2(q.z - p.z, q.x - p.x), Math.atan2(q.y - p.y, q.x - p.x)] });
        bridge.add(m);
        for (const s of [0, 1]) rail[s].push(new THREE.Vector3(p.x, p.y + 0.62, p.z + (s ? 0.95 : -0.95)));
        if (k % 4 === 0) for (const s of [-0.95, 0.95]) bridge.add(mesh(rod(0.07, 0.07, 0.85, 8), clay('#c98a58'), p.x, p.y + 0.3, p.z + s));
      }
      for (const pts of rail) bridge.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.045, 6), clay('#fff3e2'), 0, 0, 0));
      this.scene.add(bridge);
    }
    // Greenery, kept off the path.
    treeAt(0, 4.5, -2.4, 1.35, '#4fb286'); treeAt(0, 3, -4.2, 0.9, '#76c96f');
    treeAt(1, 4.8, -1.6, 1.1, '#f08a4b'); treeAt(1, -4.9, -1.2, 0.95, '#f2a03f');
    treeAt(2, -5, -0.9, 1, '#4fb2a0'); treeAt(2, 5, -1.4, 1.1, '#5cc0a8');
    treeAt(3, 4.7, -1.4, 1.05, '#7f6bd8'); treeAt(3, -4.6, -1.9, 1.2, '#8d78e6');
    treeAt(4, -5, -1, 1, '#d8604f'); treeAt(5, -4.9, -1.6, 1.25, '#2f8f78'); treeAt(5, 5, -1.3, 1.05, '#3a9d80'); treeAt(5, 3.7, -3.7, 1.3, '#2f8f78');
    treeAt(6, -5, -1.2, 1.05, '#ff9a5a'); treeAt(6, 5.1, -1, 0.95, '#ffb06e');
    const petals = ['#ff7d9b', '#ffd34f', '#ffffff', '#ff8a4c', '#9b7bff'];
    for (let i = 0; i <= LAST; i++) {
      for (let k = 0; k < 9; k++) {
        const a = ((k * 137 + i * 61) % 360) * (Math.PI / 180); const rr = 4 + ((k * 71 + i * 13) % 17) / 10;
        const [x, z] = [Math.cos(a) * rr, Math.sin(a) * rr];
        if (Math.abs(z - STAND) < 1.15 || (z < 0 && Math.abs(x) < 3.4) || (z > 0 && Math.abs(x) < 2.4)) continue;
        add(i, placed(k % 4 === 3 ? group(stone()) : k % 4 === 2 ? bush(ISLES[i].edge) : flower(petals[(k + i) % 5]), x, 0, z, 0.8 + (k % 3) * 0.2, a));
      }
    }
    this.#start(add); this.#quests(add); this.#browser(add); this.#clock(add); this.#gate(add); this.#camp(add); this.#laptop(add);
  }

  #start(add) {
    const o = '#ff5a1f';
    // A round stage to choose on, a signpost, and flags.
    this.stage = add(0, group(mesh(rod(1.75, 1.9, 0.3, 48), vinyl('#fff6ea'), 0, 0.15, 0), mesh(new THREE.TorusGeometry(1.76, 0.07, 10, 56), vinyl(o), 0, 0.28, 0, { r: [Math.PI / 2, 0, 0] })));
    this.stage.position.set(0, 0, STAND);
    const sign = group(mesh(rod(0.09, 0.11, 2.2, 10), clay('#b77a4c'), 0, 1.1, 0), mesh(box(1.7, 0.5, 0.16, 0.1), clay(o), 0.45, 1.75, 0.06, { r: [0, 0, 0.05] }), mesh(new THREE.ConeGeometry(0.36, 0.42, 3), clay(o), 1.45, 1.8, 0.06, { r: [0, 0, -Math.PI / 2 + 0.05], s: [1, 1, 0.25] }), mesh(box(1.2, 0.42, 0.14, 0.09), clay('#fff3e2'), -0.25, 1.15, 0.06, { r: [0, 0, -0.06] }));
    add(0, placed(sign, 2.9, 0, -1, 1, -0.25));
    for (const [x, c] of [[-1.6, '#ffd34f'], [-0.8, '#ff7d9b']]) {
      const flag = mesh(new THREE.PlaneGeometry(1.1, 0.6, 12, 1), new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide }), 0.55, 0, 0);
      const pole = group(mesh(rod(0.05, 0.05, x < -1 ? 4 : 3.2, 8), clay('#fff3e2'), 0, x < -1 ? 2 : 1.6, 0));
      this.flags = [...(this.flags || []), pole]; flag.position.y = x < -1 ? 3.6 : 2.8;
      pole.add(flag); add(0, placed(pole, x, 0, -3)); this.moving.push({ o: flag, kind: 'flag', k: x });
    }
  }

  #quests(add) {
    const wood = clay('#c98a58');
    const b = group(mesh(box(0.26, 3.4, 0.26), wood, -2, 1.7, 0), mesh(box(0.26, 3.4, 0.26), wood, 2, 1.7, 0), mesh(box(4.7, 2.3, 0.22, 0.14), clay('#e9b27c'), 0, 2.15, 0), mesh(box(5.1, 0.34, 0.7, 0.12), clay('#ff7a45'), 0, 3.5, 0.05, { r: [0.12, 0, 0] }));
    this.cards = [['#fff', '#4f8cff', -1.4, 0.04], ['#fff', '#ff5a1f', 0, -0.03], ['#fff', '#34c779', 1.4, 0.05]].map(([c, tab, x, r]) => {
      const p = group(mesh(box(1.15, 1.5, 0.07, 0.06), clay(c), 0, 0, 0), mesh(box(0.75, 0.2, 0.04, 0.05), clay(tab), -0.08, 0.42, 0.05), mesh(box(0.8, 0.08, 0.03, 0.03), clay('#d9d4e2'), 0, 0.08, 0.05), mesh(box(0.8, 0.08, 0.03, 0.03), clay('#d9d4e2'), 0, -0.12, 0.05), mesh(box(0.5, 0.08, 0.03, 0.03), clay('#d9d4e2'), -0.15, -0.32, 0.05), mesh(ball(0.1, 14), vinyl('#e8475a'), 0, 0.72, 0.1));
      p.position.set(x, 2.15, 0.17); p.rotation.z = r; b.add(p); p.home = p.position.clone();
      return p;
    });
    add(1, placed(b, 0, 0, -1.7));
    // Folders to work in, stacked beside it.
    [['#ffb937', 0, 0], ['#4f8cff', 0.46, 0.12], ['#ff7d9b', 0.92, -0.1]].forEach(([c, y, r]) => add(1, placed(group(mesh(box(1.7, 0.4, 1.25, 0.1), clay(c), 0, 0.2, 0), mesh(box(0.66, 0.12, 0.2, 0.05), clay(c), -0.42, 0.42, -0.5)), 3.7, y, 0.1, 1, r)));
  }

  #browser(add) {
    this.page = board(960, 640, (c, w, h, s = {}) => {
      const ok = '#1fa35c';
      pill(c, 0, 0, w, h, 0, '#ffffff');
      pill(c, 0, 0, w, 86, 0, '#f3eff8');
      ['#ff6159', '#ffbd2e', '#28c941'].forEach((k, i) => pill(c, 34 + i * 38, 32, 22, 22, 11, k));
      pill(c, 170, 22, 620, 42, 21, '#fff');
      c.font = '600 22px Figtree, sans-serif'; c.fillStyle = '#8a82a0'; c.textBaseline = 'middle'; c.fillText('localhost:3000/signup', 200, 44);
      c.fillStyle = '#251a3a'; c.font = '700 54px Figtree, sans-serif'; c.fillText(s.typo ? 'Create your account' : 'Create your acount', 110, 190);
      c.font = '600 25px Figtree, sans-serif'; c.fillStyle = '#6d6484'; c.fillText('Email', 110, 262);
      pill(c, 110, 288, 620, 76, 18, '#f1edf7'); c.fillStyle = '#a49bb8'; c.fillText('you@example.com', 140, 328);
      const bh = s.button ? 76 : 44;
      pill(c, 110, 394, s.button ? 620 : 470, bh, 18, '#ff5a1f'); c.fillStyle = '#fff'; c.font = `700 ${s.button ? 28 : 21}px Figtree, sans-serif`; c.fillText('Create account', 140, 394 + bh / 2 + 1);
      c.font = '600 25px Figtree, sans-serif'; c.fillStyle = s.contrast ? '#6d6484' : '#ece8f3'; c.fillText('Already have an account? Sign in', 110, 528);
      [['typo', 86, 146, 620, 88], ['button', 92, 378, 656, bh + 32], ['contrast', 92, 498, 460, 60]].forEach(([k, a, b, x, y]) => { if (!s[k]) return; c.strokeStyle = ok; c.lineWidth = 6; c.setLineDash([]); c.beginPath(); c.roundRect(a, b, x, y, 20); c.stroke(); });
      if (s.typo && s.button && s.contrast) { pill(c, 640, 540, 270, 66, 33, ok); c.fillStyle = '#fff'; c.font = '700 28px Figtree, sans-serif'; c.fillText('Looks right', 694, 574); }
    });
    this.page.paint();
    const g = group(mesh(box(6.5, 4.5, 0.42, 0.3), vinyl('#fff'), 0, 3.75, 0), this.glass = mesh(new THREE.PlaneGeometry(6, 4), new THREE.MeshLambertMaterial({ map: this.page.tex }), 0, 3.75, 0.215, { cast: false }), mesh(box(3.4, 0.5, 1.4, 0.2), clay('#5d86d8'), 0, 0.24, 0), [-1.1, 1.1].map((x) => mesh(rod(0.2, 0.24, 2, 16), clay('#7ea2ea'), x, 1, 0)));
    // The agent's own cursor, over the page.
    const s = new THREE.Shape(); [[0, 0], [0, -1.3], [0.32, -1], [0.55, -1.5], [0.8, -1.38], [0.58, -0.9], [1, -0.88]].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    this.cursor = mesh(new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 3 }), vinyl('#ff5a1f'), 2.3, 3.4, 0.7);
    this.cursorTo = new THREE.Vector3(2.3, 3.4, 0.7);
    g.add(this.cursor);
    add(2, placed(g, 0, 0, -2));
  }

  #clock(add) {
    const wall = clay('#fff3e2');
    const g = group(mesh(box(2.3, 4.6, 2.3, 0.22), wall, 0, 2.3, 0), mesh(box(2.7, 0.4, 2.7, 0.14), clay('#8b75e0'), 0, 4.5, 0), mesh(new THREE.ConeGeometry(2.05, 1.9, 4), clay('#6c55cc'), 0, 5.6, 0, { r: [0, Math.PI / 4, 0] }), mesh(ball(0.2), vinyl('#ffd34f'), 0, 6.65, 0), mesh(box(0.95, 1.5, 0.2, 0.16), clay('#8b75e0'), 0, 0.72, 1.12), mesh(ball(0.07, 10), vinyl('#ffd34f'), 0.28, 0.75, 1.25),
      mesh(rod(1.02, 1.02, 0.16, 48), vinyl('#ffffff'), 0, 3.25, 1.18, { r: [Math.PI / 2, 0, 0] }), mesh(new THREE.TorusGeometry(1.03, 0.1, 12, 56), vinyl('#ff5a1f'), 0, 3.25, 1.24));
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; g.add(mesh(ball(i % 3 ? 0.04 : 0.075, 10), clay('#2a1c3f'), Math.sin(a) * 0.82, 3.25 + Math.cos(a) * 0.82, 1.28, { cast: false })); }
    const hand = (l, w, c) => { const h = group(mesh(box(w, l, 0.06, 0.03), clay(c), 0, l / 2 - 0.06, 0, { cast: false })); h.position.set(0, 3.25, 1.32); g.add(h); return h; };
    this.hands = [hand(0.5, 0.12, '#2a1c3f'), hand(0.74, 0.08, '#ff5a1f')];
    this.bell = placed(group(mesh(new THREE.CylinderGeometry(0.14, 0.34, 0.42, 20), vinyl('#ffd34f'), 0, 0, 0), mesh(ball(0.1), vinyl('#e0a91c'), 0, -0.24, 0)), 1.9, 4.05, 0.6);
    g.add(this.bell);
    this.windows = [[-0.6, 1.95], [0.6, 1.95]].map(([x, y]) => { const m = mesh(box(0.42, 0.56, 0.1, 0.08), new THREE.MeshLambertMaterial({ color: '#7d6fb8', emissive: '#ffc65c', emissiveIntensity: 0 }), x, y, 1.14); g.add(m); return m; });
    add(3, placed(g, 0, 0, -2));
  }

  #gate(add) {
    const post = clay('#fff3e2'); const red = vinyl('#f2555a');
    // The way on runs through it, so the gate stands past where you stop.
    const g = group(mesh(box(0.7, 2.5, 0.7, 0.16), post, 0, 1.25, -1.35), mesh(box(0.7, 1.7, 0.7, 0.16), post, 0, 0.85, 1.45), mesh(ball(0.3), red, 0, 2.72, -1.35));
    this.arm = group(mesh(box(0.2, 0.26, 3.1, 0.08), clay('#ffffff'), 0, 0, 1.5), [0.45, 1.25, 2.05, 2.8].map((z) => mesh(box(0.215, 0.275, 0.36, 0.05), red, 0, 0, z)));
    this.arm.position.set(0, 1.5, -1.35); g.add(this.arm);
    this.lamps = ['#f2555a', '#ffbd2e', '#34c779'].map((c, i) => { const m = mesh(ball(0.21), new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.1 }), 0, 4.15 - i * 0.55, 0.26, { cast: false }); return m; });
    const light = group(mesh(rod(0.09, 0.09, 2.7, 10), clay('#5b4b78'), 0, 1.35, 0), mesh(box(0.72, 1.85, 0.5, 0.2), clay('#2f2447'), 0, 3.6, 0), this.lamps);
    add(4, placed(g, 3.9, 0, STAND), placed(light, 2.3, 0, -0.5, 1, -0.15));
    // The Vault: a round door in the hill behind.
    const steel = vinyl('#b9c3d9', { roughness: 0.3 });
    const wheel = group(mesh(new THREE.TorusGeometry(0.5, 0.08, 10, 36), vinyl('#ffd34f', { metalness: 0.3 }), 0, 0, 0), [0, 1, 2].map((i) => mesh(rod(0.055, 0.055, 1, 8), vinyl('#ffd34f', { metalness: 0.3 }), 0, 0, 0, { r: [0, 0, (i * Math.PI) / 3] })));
    wheel.position.set(0, 1.75, 0.72); this.wheel = wheel;
    const vault = group(mesh(ball(2.5), clay('#ee7f6c'), 0, 0.5, -2.3, { s: [1.25, 1.35, 0.9] }), mesh(rod(1.7, 1.7, 0.7, 48), clay('#8d97b3'), 0, 1.75, 0, { r: [Math.PI / 2, 0, 0] }), mesh(rod(1.42, 1.42, 0.5, 48), steel, 0, 1.75, 0.28, { r: [Math.PI / 2, 0, 0] }), wheel);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; vault.add(mesh(ball(0.1, 12), steel, Math.cos(a) * 1.18, 1.75 + Math.sin(a) * 1.18, 0.54, { cast: false })); }
    add(4, placed(vault, -1.5, 0, -2.1));
  }

  #camp(add) {
    const log = clay('#9a6b4a');
    this.flames = [['#ff5a1f', 0.52, 1.3], ['#ff9d2e', 0.38, 1], ['#ffe27a', 0.22, 0.65]].map(([c, r, h]) => mesh(new THREE.ConeGeometry(r, h, 14), new THREE.MeshBasicMaterial({ color: c, fog: false }), 0, h / 2 + 0.2, 0, { cast: false }));
    this.flames[1].position.z = 0.16; this.flames[2].position.z = 0.3;
    this.glow = new THREE.PointLight('#ff9d4a', 0, 14, 1.6); this.glow.position.set(5 * GAP + 1.55, ISLES[5].y + 1.4, ISLES[5].z);
    const fire = group(this.flames, [0, 1, 2].map((i) => mesh(rod(0.13, 0.13, 1.5, 10), log, 0, 0.14, 0, { r: [Math.PI / 2, 0, (i * Math.PI) / 3 + 0.3] })), [0, 1, 2, 3, 4, 5, 6].map((i) => { const a = (i / 7) * Math.PI * 2; return placed(group(stone('#b9b2c8')), Math.cos(a) * 0.95, 0, Math.sin(a) * 0.95, 0.62); }));
    // Both lights stay in the scene itself and never hide: a light coming or
    // going makes every shader be prepared again, in the middle of a walk.
    this.scene.add(this.glow);
    add(5, placed(fire, 1.55, 0, -0.35));
    const tent = new THREE.Shape(); tent.moveTo(-1.7, 0); tent.quadraticCurveTo(-0.5, 0.9, 0, 2.5); tent.quadraticCurveTo(0.5, 0.9, 1.7, 0);
    const door = new THREE.Shape(); door.moveTo(-0.55, 0); door.lineTo(0, 1.45); door.lineTo(0.55, 0);
    add(5, placed(group(mesh(new THREE.ExtrudeGeometry(tent, { depth: 2.2, bevelSize: 0.06, bevelThickness: 0.06 }), clay('#ff7a45'), 0, 0, -1.1), mesh(new THREE.ShapeGeometry(door), new THREE.MeshBasicMaterial({ color: '#ffd27a' }), 0, 0.02, 1.18, { cast: false })), -2.7, 0, -3.6, 1, 0.5));
    // What they pass round: one job, handed on.
    this.job = mesh(ball(0.2), new THREE.MeshBasicMaterial({ color: '#ffe9a6', fog: false }), 0, 1.9, 0, { cast: false });
    this.jobLight = new THREE.PointLight('#ffd27a', 0, 5, 2); this.scene.add(this.jobLight);
    this.isles[5].add(this.job);
    this.jobFrom = 0; this.jobTo = 0; this.jobT = 1;
  }

  #laptop(add) {
    this.screen = board(1024, 640, (c, w, h, face) => {
      const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#ff8a3d'); g.addColorStop(1, '#ff4b1a'); c.fillStyle = g; c.fillRect(0, 0, w, h);
      for (let i = 6; i > 0; i--) { c.beginPath(); c.ellipse(w / 2, h / 2, i * 62, i * 50, 0, 0, 7); c.fillStyle = `rgba(255,235,200,${0.07 + (6 - i) * 0.035})`; c.fill(); }
      c.textAlign = 'center'; c.textBaseline = 'middle';
      if (face) c.drawImage(face, w / 2 - 190, 70, 380, 380);
      c.fillStyle = '#fff'; c.font = '400 76px "Bagel Fat One", sans-serif'; c.fillText(face ? 'Home sweet home' : 'Hop in', w / 2, face ? 530 : h / 2);
    });
    this.screen.paint();
    const shell = vinyl('#efeaf5', { metalness: 0.15 });
    const keys = group(); for (let r = 0; r < 3; r++) for (let k = 0; k < 11; k++) keys.add(mesh(box(0.4, 0.08, 0.3, 0.03), clay('#4b3f63'), -2.4 + k * 0.48, 0.42, -0.65 + r * 0.38, { cast: false }));
    const lid = group(mesh(box(6.6, 4.3, 0.24, 0.2), shell, 0, 2.15, 0), mesh(box(6.2, 3.9, 0.05, 0.12), clay('#2a1c3f'), 0, 2.15, 0.12), mesh(new THREE.PlaneGeometry(5.9, 3.65), new THREE.MeshBasicMaterial({ map: this.screen.tex, toneMapped: false }), 0, 2.15, 0.16, { cast: false }));
    lid.position.set(0, 0.36, -1.35); lid.rotation.x = -0.16;
    add(6, placed(group(mesh(box(6.6, 0.38, 3.3, 0.16), shell, 0, 0.19, 0.3), keys, lid), 0, 0, -1.6));
  }

  #tokens() {
    const gold = vinyl('#ff7a2e', { emissive: '#ff5a1f', emissiveIntensity: 0.35 });
    const face = vinyl('#fff3d6');
    const tick = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-0.12, 0, 0], [-0.03, -0.1, 0], [0.14, 0.12, 0]].map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.05), 12, 0.035, 6);
    const disc = rod(0.32, 0.32, 0.12, 28); const inner = rod(0.23, 0.23, 0.14, 28);
    this.tokens = [];
    for (let i = 0; i < LAST; i++) {
      [0.26, 0.38, 0.5, 0.62, 0.74].forEach((f, k) => {
        const p = pathAt(i + f);
        const high = k === 2;
        const g = group(mesh(disc, gold, 0, 0, 0, { r: [Math.PI / 2, 0, 0] }), mesh(inner, face, 0, 0, 0, { r: [Math.PI / 2, 0, 0], cast: false }), mesh(tick, gold, 0, 0, 0.08, { cast: false }), mesh(tick, gold, 0, 0, -0.08, { cast: false }));
        g.position.set(p.x, p.y + (high ? 2.75 : 1), p.z);
        this.scene.add(g);
        this.tokens.push({ g, u: i + f, y: g.position.y, high, k: i * 5 + k, got: 0 });
      });
    }
  }

  // ---------------------------------------------------------------- the cast

  addBot(mark, color, worn, isle, x, z, s = 1, turn = 0) {
    const b = new Bot(mark, color, worn);
    b.home = new THREE.Vector3(isle * GAP + x, ISLES[isle].y, ISLES[isle].z + z);
    b.root.position.copy(b.home);
    b.root.scale.setScalar(s);
    b.root.rotation.y = turn;
    b.isle = isle; b.turn = turn;
    this.scene.add(b.root);
    this.bots.push(b);
    return b;
  }

  /* A picture of a bot, for the page. It is drawn in this scene, far below
     everything, so it needs no shaders of its own; then the view is put back
     before the browser can show it. */
  portrait(mark, color, worn = [], px = 160) {
    const b = new Bot(mark, color, worn);
    b.phase = 0; b.blinkAt = 9; b.look.set(-0.1, 0); b.update(0.5, 0.5);
    const y = -300;
    b.root.position.set(0, y, 0);
    const hidden = this.scene.children.filter((o) => o.visible && !o.isLight);
    hidden.forEach((o) => { o.visible = false; });
    this.scene.add(b.root);
    const cam = new THREE.PerspectiveCamera(20, 1, 0.1, 50);
    cam.position.set(0.5, y + 1.6, 8.1); cam.lookAt(0, y + 1.12, 0);
    const was = [this.sun.position.clone(), this.sun.target.position.clone(), this.sun.intensity, this.hemi.intensity, this.scene.environmentIntensity, this.sun.color.clone(), this.hemi.color.clone()];
    this.sun.position.set(-3, y + 5, 6); this.sun.target.position.set(0, y + 1, 0); this.sun.intensity = 2; this.hemi.intensity = 1.9; this.scene.environmentIntensity = 0.4; this.sun.color.set('#fff'); this.hemi.color.set('#fff');
    const k = px / this.r.getPixelRatio();
    this.r.setViewport(0, 0, k, k); this.r.setScissor(0, 0, k, k); this.r.setScissorTest(true); this.r.setClearColor(0, 0);
    this.r.render(this.scene, cam);
    const c = document.createElement('canvas'); c.width = c.height = px;
    c.getContext('2d').drawImage(this.canvas, 0, this.canvas.height - px, px, px, 0, 0, px, px);
    this.r.setScissorTest(false); this.r.setViewport(0, 0, this.w, this.h);
    this.scene.remove(b.root); hidden.forEach((o) => { o.visible = true; });
    this.sun.position.copy(was[0]); this.sun.target.position.copy(was[1]); [, , this.sun.intensity, this.hemi.intensity, this.scene.environmentIntensity] = was; this.sun.color.copy(was[5]); this.hemi.color.copy(was[6]);
    this.r.render(this.scene, this.cam);
    return c;
  }

  // ------------------------------------------------------------ what happens

  goTo(u) { this.want = clamp(u, 0, LAST + 0.999); if (this.reduced) this.u = this.want; }
  leap() { if (this.player.jump()) { this.on.jump?.(); return true; } return false; }
  play(state) { this.player.state = state; }
  setHour(h) { this.hour = h; }
  openGate(open, lamp) { this.gateOpen = open; this.lamp = lamp; }
  point(k) { this.cursorTo.set(...({ typo: [1.2, 4.55, 0.75], button: [1.7, 3.1, 0.75], contrast: [0.6, 2.4, 0.75] }[k] || [2.3, 3.4, 0.7])); }
  pass(i) { this.jobFrom = this.jobTo; this.jobTo = i; this.jobT = 0; this.jobOn = true; }
  pick(i) { this.picked = i; }

  resize() {
    const [w, h] = [this.canvas.clientWidth || innerWidth, this.canvas.clientHeight || innerHeight];
    this.w = w; this.h = h;
    this.r.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.tall = matchMedia('(max-width: 760px), (max-aspect-ratio: 23/20)').matches; // as in play.css
    this.flags.forEach((f) => { f.visible = !this.tall; });
  }

  // Which bot is under a point on the page, if any.
  hit(x, y) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, 1 - (y / this.h) * 2), this.cam);
    let best = null;
    for (const b of this.bots) {
      if (!b.root.visible) continue;
      const c = b.root.position.clone(); c.y += 0.95 * b.root.scale.y + b.air;
      const d = ray.ray.distanceToPoint(c);
      const far = c.distanceTo(this.cam.position);
      if (d < 0.95 * b.root.scale.y && (!best || far < best.far)) best = { b, far };
    }
    return best?.b || null;
  }
  // Which mistake on the browser island's page is under a point: its name, ''
  // for a part that is fine, null off the page.
  hitPage(x, y) {
    if (Math.abs(this.u - 2) > 0.3) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, 1 - (y / this.h) * 2), this.cam);
    const uv = ray.intersectObject(this.glass)[0]?.uv;
    if (!uv) return null;
    const [px, py] = [uv.x * 960, (1 - uv.y) * 640];
    return Object.entries({ typo: [86, 130, 660, 112], button: [92, 372, 660, 106], contrast: [92, 484, 520, 92] }).find(([, [a, b, w, h]]) => px > a && px < a + w && py > b && py < b + h)?.[0] || '';
  }
  // Where the top of a bot is on the page.
  headOf(b) {
    const v = b.root.position.clone(); v.y += 2.35 * b.root.scale.y + b.air;
    v.project(this.cam);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h, seen: v.z < 1 && Math.abs(v.x) < 1.05 };
  }

  // ------------------------------------------------------------ every frame

  frame(dt, side) {
    this.t += dt;
    const { t, player } = this;
    const before = this.u;
    this.u = this.reduced ? this.want : damp(this.u, this.want, 5.5, dt);
    const du = this.u - before;
    const speed = Math.abs(du) * GAP / Math.max(dt, 1e-3);
    const on = Math.min(this.u, LAST);
    pathAt(on, this.pos);
    if (on < 0.12) this.pos.y += 0.3 * (1 - smooth(on / 0.12 * 1.2 - 0.2));
    // The hop into the laptop, past the last island.
    const into = smooth((this.u - LAST - 0.35) / 0.5);
    player.root.position.copy(this.pos);
    if (into > 0) {
      player.root.position.z = lerp(this.pos.z, ISLES[LAST].z - 2.9, into);
      player.root.position.y = this.pos.y + Math.sin(into * Math.PI) * 2.2 + into * 2;
    }
    player.root.scale.setScalar(Math.max(0.001, 1 - smooth((into - 0.55) / 0.45)));
    player.root.visible = into < 0.995;
    if (into >= 0.97 !== !!this.home) { this.home = into >= 0.97; this.on.home?.(this.home); }
    player.stride += Math.abs(du) * GAP * 0.55;
    player.walking = damp(player.walking, clamp(speed / 2.2), 12, dt);
    const heading = speed > 0.25 ? (du > 0 ? 1.15 : -1.15) : into > 0 ? 0 : (side || 0) * 0.3;
    player.root.rotation.y = damp(player.root.rotation.y, into > 0.05 ? Math.PI : heading, 8, dt);

    // Everyone looks where the pointer is; you look ahead while you walk.
    for (const b of this.bots) {
      const near = Math.abs(b.root.position.x - this.pos.x) < GAP * 1.35;
      b.root.visible = b === player ? player.root.visible : near;
      if (!near) continue;
      if (b === player && player.walking > 0.3) b.look.set(0.4, 0.1);
      else {
        const h = b.root.position.clone(); h.y += 1; h.project(this.cam);
        b.look.set((this.pointer.x - h.x) * 1.6, (this.pointer.y - h.y) * 1.6);
      }
      b.update(dt, t);
    }

    this.#pickUp(dt, t);
    this.#scenery(dt, t, on);
    this.#light(dt, t, on);
    this.#camera(dt, on, side, into);
    // Shadows every other frame: nobody can tell, and it is a second pass.
    this.odd = !this.odd; this.r.shadowMap.needsUpdate = this.odd;
    this.r.render(this.scene, this.cam);
  }

  #pickUp(dt, t) {
    const { x } = this.player.root.position; const y = this.player.root.position.y + 0.95 + this.player.air;
    for (const k of this.tokens) {
      const near = Math.abs(k.g.position.x - this.pos.x) < GAP * 1.4;
      k.g.visible = near && k.got < 1;
      if (!near) continue;
      if (k.got) {
        k.got = Math.min(1, k.got + dt * 2.6);
        k.g.position.y += dt * 4.2; k.g.scale.setScalar(1 - k.got); k.g.rotation.y += dt * 18;
        continue;
      }
      k.g.rotation.y = t * 1.8 + k.k * 0.5;
      k.g.position.y = k.y + Math.sin(t * 2.2 + k.k) * 0.08;
      if (Math.abs(k.g.position.x - x) < 0.75 && Math.abs(k.g.position.y - y) < 1.05) { k.got = 0.001; this.on.token?.(k); }
    }
  }

  #scenery(dt, t, on) {
    this.isles.forEach((g, i) => { g.visible = Math.abs(i - on) < 2.3; });
    for (const m of this.moving) {
      if (m.kind === 'sway') m.o.rotation.z = Math.sin(t * 1.1 + m.k) * 0.03;
      else { const p = m.o.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 4 - t * 5 + m.k) * 0.08 * (p.getX(i) + 0.55)); p.needsUpdate = true; m.o.geometry.computeVertexNormals(); }
    }
    this.clouds.forEach((c, i) => { c.position.x += dt * (0.12 + (i % 4) * 0.05); if (c.position.x > LAST * GAP + 24) c.position.x = -24; });
    this.cards.forEach((c, i) => {
      const up = this.picked === i;
      c.position.y = damp(c.position.y, c.home.y + (up ? 0.25 : 0), 8, dt); c.position.z = damp(c.position.z, c.home.z + (up ? 0.6 : 0), 8, dt);
      c.scale.setScalar(damp(c.scale.x, up ? 1.22 : 1, 8, dt));
    });
    this.cursor.position.lerp(this.cursorTo, 1 - Math.exp(-5 * dt));
    this.cursor.position.y += Math.sin(t * 2.4) * 0.0035;
    const h = this.hour;
    this.hands[0].rotation.z = -(h / 12) * Math.PI * 2; this.hands[1].rotation.z = -h * Math.PI * 2;
    this.ring = Math.max(0, (this.ring || 0) - dt); this.bell.rotation.z = Math.sin(t * 22) * this.ring * 0.7;
    this.arm.rotation.x = damp(this.arm.rotation.x, this.gateOpen || on > 4.08 ? -1.35 : 0, 6, dt);
    this.lamps.forEach((l, i) => { l.material.emissiveIntensity = damp(l.material.emissiveIntensity, (this.lamp ?? 1) === i ? 1.9 : 0.05, 8, dt); });
    this.wheel.rotation.z = damp(this.wheel.rotation.z, this.gateOpen ? 2.4 : 0, 3, dt);
    this.flames.forEach((f, i) => { f.scale.set(1 + Math.sin(t * 9 + i * 2) * 0.1, 1 + Math.sin(t * 12 + i) * 0.16, 1 + Math.cos(t * 10 + i) * 0.1); });
    // The job in the air between two of the camp.
    this.jobT = Math.min(1, this.jobT + dt * 1.5);
    if (this.camp) {
      const at = (i) => { const p = this.camp[i].root.position; return [p.x - 5 * GAP, 2.15, p.z - ISLES[5].z]; };
      const [a, b] = [at(this.jobFrom), at(this.jobTo)]; const k = smooth(this.jobT);
      this.job.position.set(lerp(a[0], b[0], k), 2.25 + Math.sin(k * Math.PI) * 1.5 + Math.sin(t * 3) * 0.06, lerp(a[2], b[2], k));
      this.job.visible = !!this.jobOn; this.jobLight.intensity = this.jobOn ? 7 : 0;
      this.jobLight.position.copy(this.job.position).add(this.isles[5].position);
    }
  }

  #light(dt, t, on) {
    const i = Math.min(Math.floor(on), LAST - 1); const f = smooth((on - i - 0.2) / 0.6);
    const at = (k) => (k === 3 ? hourSky(this.hour) : SKY[k]);
    const s = mixSky(at(i), at(i + 1), f);
    this.skyMat.uniforms.top.value.copy(s.top); this.skyMat.uniforms.low.value.copy(s.low);
    this.skyMat.uniforms.stars.value = s.stars; this.skyMat.uniforms.t.value = t;
    this.scene.fog.color.copy(s.low);
    this.sun.color.copy(s.sun); this.sun.intensity = s.power * 0.86;
    this.hemi.color.copy(s.top).lerp(new THREE.Color('#fff'), 0.55); this.hemi.intensity = s.fill * 2.1;
    this.scene.environmentIntensity = s.fill * 0.35;
    const night = s.stars; this.glow.intensity = (18 + Math.sin(t * 11) * 2.5) * (0.35 + night * 0.65);
    for (const w of this.windows) w.material.emissiveIntensity = hourSky(this.hour).stars * 1.8;
    const p = this.pos;
    this.sun.position.set(p.x - 9, p.y + 17, p.z + 12); this.sun.target.position.set(p.x, p.y, p.z - 1);
    this.dome.position.x = p.x;
    // Sun and moon turn round the clock tower with the hour.
    const a = ((this.hour - 6) / 24) * Math.PI * 2; const cx = 3 * GAP; const show = 1 - smooth((Math.abs(on - 3) - 0.35) / 0.4);
    this.sunBall.position.set(cx - Math.cos(a) * 15, -1 + Math.sin(a) * 11, -17); this.moonBall.position.set(cx + Math.cos(a) * 15, -1 - Math.sin(a) * 11, -17);
    this.sunBall.visible = this.moonBall.visible = show > 0.01; this.sunBall.scale.setScalar(Math.max(show, 0.01)); this.moonBall.scale.setScalar(Math.max(show, 0.01));
  }

  #camera(dt, on, side, into) {
    const near = Math.round(on); const still = 1 - smooth((Math.abs(on - near) - 0.06) / 0.24);
    const title = near === 0 ? still : 0;
    // Standing: back far enough for the whole island. Walking: closer and lower.
    const dist = this.tall ? 0 : lerp(16.5, lerp(18.5, 11.2, title), still) * (this.w / this.h < 1.3 ? 1.2 : 1);
    // Upright, the card is below and the island has the room above it.
    const [top, foot] = this.room?.[near] || [70, this.h * 0.5]; const free = Math.max(120, foot - top);
    const far = lerp(21.5, clamp((TALL[near] * this.h) / free / 0.536, 11, 36), still);
    const high = lerp(3.4, lerp(4.4, 1.9, title), still);
    const p = this.pos;
    const look = this.v.set(p.x + lerp(0.8, 0, still), p.y + lerp(1.3, lerp(1.85, 1.15, title), still), p.z - lerp(1.2, lerp(2.2, 0, title), still));
    if (this.tall) look.y = lerp(p.y + 1.3, p.y + TALL[near] / 2 - 0.3, still);
    const sway = this.reduced ? 0 : 1;
    this.eye = this.eye || new THREE.Vector3();
    this.eye.set(look.x + this.pointer.x * 0.55 * sway, p.y + high + this.pointer.y * 0.3 * sway, p.z + (this.tall ? far : dist));
    this.cam.position.lerp(this.eye, this.set ? 1 - Math.exp(-(this.reduced ? 60 : 7) * dt) : 1);
    this.look = this.look || look.clone(); this.look.lerp(look, this.set ? 1 - Math.exp(-(this.reduced ? 60 : 7) * dt) : 1);
    this.set = true;
    this.cam.lookAt(this.look);
    // Slide the picture off centre, to leave the card its side of the window.
    const [sx, sy] = this.tall ? [0, still * (0.5 - (top + free / 2) / this.h)] : [still * (side || 0) * 0.2, 0];
    if (!this.framed) { this.framed = true; this.shift.set(sx, sy); }
    this.shift.x = damp(this.shift.x, sx, 5, dt); this.shift.y = damp(this.shift.y, sy, 5, dt);
    this.cam.setViewOffset(this.w, this.h, this.shift.x * this.w, this.shift.y * this.h, this.w, this.h);
    this.cam.updateProjectionMatrix();
  }
}
