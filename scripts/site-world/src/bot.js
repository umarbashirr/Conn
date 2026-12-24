/* One teammate in the world: the body exported from Blender (models.py), with
   a live face, an antenna that swings, two feet that walk, and what it wears.
   Built in the drawing's own units (64 to a tile, feet at 0) and scaled once. */
import { THREE, ball, clamp, damp, group, mesh, rod, vinyl, box } from './kit.js';

export const UNIT = 1 / 34;
const INK = new THREE.MeshStandardMaterial({ color: '#17151f', roughness: 0.15 });
const WHITE = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.25 });
const GLINT = new THREE.MeshBasicMaterial({ color: '#ffffff' });
const BLUSH = new THREE.MeshLambertMaterial({ color: '#ff6f93', transparent: true, opacity: 0.55, depthWrite: false });
const BALL = ball(1);

let models = {};
export async function loadModels(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`models: ${res.status}`);
  const raw = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const len = new DataView(raw).getUint32(0, true);
  const index = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, len)));
  const base = 4 + len;
  for (const [id, m] of Object.entries(index)) {
    let at = base + m.at;
    const pos = new Int16Array(raw, at, m.v * 3); at += m.v * 6;
    const tri = new Uint16Array(raw, at, m.t * 3); at += m.t * 6;
    const nor = new Int8Array(raw, at, m.v * 3);
    const g = new THREE.BufferGeometry();
    const p = Float32Array.from(pos, (v) => v / 400);
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(nor, (v) => v / 127), 3));
    g.setIndex(new THREE.BufferAttribute(tri, 1));
    // How wide it is at the ears, for a headset that fits.
    let wide = 0;
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - 31) < 3) wide = Math.max(wide, Math.abs(p[i]));
    models[id] = { ...m, geo: g, wide };
  }
}

const tube = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 24, r, 10);
const dome = new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);

/* What a bot can wear, sized to the body `m`. The same outfits as the app. */
const WEAR = {
  hardhat: (m) => {
    const y = 49 - Math.max(0, m.top - 8);
    const c = vinyl('#f7c531');
    return group(mesh(dome, c, 0, y, 0, { s: [20, 16, 19] }), mesh(rod(25, 25, 2.6, 40), vinyl('#eeb61f'), 0, y, 1.5, { s: [1, 1, 0.95] }), mesh(box(6, 6, 34, 3), c, 0, y + 14, 0));
  },
  cap: (m, color) => {
    const y = 49 - Math.max(0, m.top - 8);
    const dark = vinyl(new THREE.Color(color).multiplyScalar(0.42));
    return group(mesh(dome, dark, 0, y, 0, { s: [20, 15, 19.5] }), mesh(BALL, dark, 0, y + 1, 19, { s: [17, 1.8, 13], r: [0.12, 0, 0] }), mesh(BALL, dark, 0, y + 15, 0, { s: 2 }));
  },
  crown: (m) => {
    const y = 51 - Math.max(0, m.top - 8);
    const gold = vinyl('#f7bd2d', { metalness: 0.35, roughness: 0.22 });
    const g = group(mesh(new THREE.CylinderGeometry(15.5, 14, 8, 40, 1, true), gold, 0, y + 4, 0));
    gold.side = THREE.DoubleSide;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 2;
      const [x, z] = [Math.cos(a) * 14.6, Math.sin(a) * 14.6];
      g.add(mesh(new THREE.ConeGeometry(5.4, 10, 16), gold, x, y + 11, z), mesh(BALL, gold, x, y + 16.5, z, { s: 2.2 }));
    }
    g.add(mesh(BALL, vinyl('#e8475a'), 0, y + 4.5, 15, { s: [2.8, 2.8, 1.6] }));
    return g;
  },
  glasses: (m) => {
    const c = vinyl('#22222a');
    const z = m.eye + 2.4;
    const ring = new THREE.TorusGeometry(8.4, 1.15, 12, 36);
    return group(mesh(ring, c, -8.8, 32, z), mesh(ring, c, 8.8, 32, z), mesh(rod(1, 1, 3, 10), c, 0, 33, z, { r: [0, 0, Math.PI / 2] }),
      [-1, 1].map((s) => mesh(rod(0.9, 0.9, 15, 8), c, s * 18.6, 33.5, z - 6.5, { r: [Math.PI / 2, 0, -s * 0.35] })));
  },
  bowtie: (m) => {
    const c = vinyl('#e8475a');
    const cone = new THREE.ConeGeometry(4.6, 9, 20);
    return group(mesh(cone, c, -4.6, 11, m.neck + 1.4, { r: [0, 0, -Math.PI / 2], s: [1, 1, 0.55] }), mesh(cone, c, 4.6, 11, m.neck + 1.4, { r: [0, 0, Math.PI / 2], s: [1, 1, 0.55] }), mesh(BALL, vinyl('#c92f43'), 0, 11, m.neck + 1.9, { s: 2.2 }));
  },
  tie: (m) => {
    const c = vinyl('#2b2638');
    return group(mesh(new THREE.ConeGeometry(4, 12, 4, 1), c, 0, 6.5, m.neck + 1, { s: [1, 1, 0.35], r: [0.12, 0, 0] }), mesh(box(6, 3.6, 2.6, 1), c, 0, 13, m.neck + 1.4));
  },
  beret: (m) => {
    const y = 51 - Math.max(0, m.top - 8);
    const c = vinyl('#dc4854');
    return group(mesh(BALL, c, -3, y + 2, 0, { s: [21, 6.5, 19], r: [0, 0, 0.16] }), mesh(rod(0.9, 0.9, 5, 8), c, -4, y + 9, 0));
  },
  headset: (m) => {
    const c = vinyl('#33333d');
    const w = Math.max(20, m.wide) + 1.5;
    return group(mesh(new THREE.TorusGeometry(1, 0.055, 12, 48, Math.PI), c, 0, 31, 0, { s: [w, 28, 32] }),
      [-1, 1].map((s) => mesh(rod(7.4, 7.4, 6, 28), c, s * w, 31, 0, { r: [0, 0, Math.PI / 2] })),
      mesh(tube([[-w, 27, 2], [-w + 3, 18, 14], [-9, 16.5, m.mouth + 2.5]], 1), c), mesh(BALL, vinyl('#e8475a'), -8.5, 16.5, m.mouth + 2.8, { s: 2.4 }));
  },
};
export const OUTFITS = Object.keys(WEAR);
const HEADWEAR = new Set(['hardhat', 'cap', 'crown', 'beret', 'headset']);

export class Bot {
  constructor(mark, color, worn = []) {
    this.root = new THREE.Group();          // where it stands
    this.body = new THREE.Group();          // squash, hop and lean
    this.body.scale.setScalar(UNIT);
    this.root.add(this.body);
    this.skin = vinyl(color);
    this.bulb = vinyl(color, { emissive: '#ffb04a', emissiveIntensity: 0 });
    this.look = new THREE.Vector2();
    this.gaze = new THREE.Vector2();
    this.state = 'idle';
    this.phase = Math.random() * 10;
    this.stride = 0;                        // grows as it walks
    this.walking = 0;
    this.blinkAt = 1 + Math.random() * 4;
    this.air = 0; this.vy = 0; this.squash = 0; this.spin = 0;
    this.swing = 0; this.swingV = 0;
    this.set(mark, color, worn);
  }

  set(mark, color = this.color, worn = this.worn || []) {
    const m = models[mark];
    this.mark = mark; this.color = color; this.worn = [...worn];
    this.skin.color.set(color);
    this.bulb.color.set(color).lerp(new THREE.Color('#fff'), 0.35);
    this.body.clear();
    this.trunk = group(mesh(m.geo, this.skin));
    this.trunk.position.y = 1.5;
    // The face.
    this.eyes = [-8, 8].map((x) => {
      const pupil = group(mesh(BALL, INK, 0, 0, 0, { s: [4.1, 4.3, 1.5], cast: false }), mesh(BALL, GLINT, 1.4, 1.7, 1.25, { s: [1.35, 1.35, 0.5], cast: false }), mesh(BALL, GLINT, -1.5, -1.6, 1.2, { s: [0.65, 0.65, 0.4], cast: false }));
      pupil.position.z = 2.6;
      const eye = group(mesh(BALL, WHITE, 0, 0, 0, { s: [6.2, 7.2, 3.2], cast: false }), pupil);
      eye.position.set(x, 32, m.eye - 0.2);
      eye.pupil = pupil;
      return eye;
    });
    this.smile = mesh(tube([-1, -0.66, -0.33, 0, 0.33, 0.66, 1].map((k) => [k * 4.6, 18 + k * k * 2.6, m.mouth + 0.9 - k * k * 0.25]), 0.95), INK, 0, 0, 0, { cast: false });
    this.grin = mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), INK, 0, 21, m.mouth - 0.6, { s: [5.6, 6, 2.4], cast: false });
    this.grin.visible = false;
    const cheeks = [-1, 1].map((s) => mesh(BALL, BLUSH, s * 15.6, 22.5, m.cheek + 0.1, { s: [3.6, 2.3, 0.7], r: [0, s * 0.35, 0], cast: false }));
    this.trunk.add(...this.eyes, this.smile, this.grin, ...cheeks);
    // The antenna, unless something is on its head.
    this.antenna = new THREE.Group();
    this.antenna.position.y = 62 - m.top - 3;
    if (!this.worn.some((w) => HEADWEAR.has(w))) {
      this.antenna.add(mesh(rod(1.3, 1.5, 13, 12), this.skin, 0, 6.5, 0), mesh(BALL, this.bulb, 0, 14.5, 0, { s: 4.2 }));
    }
    this.trunk.add(this.antenna);
    for (const w of this.worn) if (WEAR[w]) this.trunk.add(WEAR[w](m, color));
    const wide = mark === 'cross' || mark === 'diamond' || mark === 'chevron' ? 7.5 : 9.5;
    this.feet = [-1, 1].map((s) => { const f = mesh(BALL, this.skin, s * wide, 4, 0, { s: [6.2, 4.4, 7.6] }); f.base = s * wide; return f; });
    this.body.add(this.trunk, ...this.feet);
  }

  wear(list) { this.set(this.mark, this.color, list); }
  jump(v = 7.4) { if (this.air > 0.02) return false; this.vy = v; this.air = 0.021; this.squash = -0.2; return true; }
  cheer() { this.grinUntil = this.t + 1.6; this.jump(6.4); this.spin = Math.PI * 2; }

  update(dt, t) {
    this.t = t;
    const p = t + this.phase;
    // Feet and bounce.
    const w = this.walking;
    this.feet.forEach((f, i) => {
      const s = this.stride * 5.2 + i * Math.PI;
      f.position.set(f.base, 4 + Math.max(0, Math.sin(s)) * 7 * w, Math.cos(s) * 9 * w);
      f.rotation.x = -Math.max(0, Math.sin(s)) * 0.5 * w;
    });
    // Up and down.
    if (this.air > 0 || this.vy > 0) {
      this.vy -= 21 * dt;
      this.air += this.vy * dt;
      if (this.air <= 0) { this.squash = clamp(-this.vy * 0.03, 0, 0.26); this.air = 0; this.vy = 0; this.onLand?.(); }
    }
    this.squash = damp(this.squash, 0, 9, dt);
    const working = this.state === 'working';
    const breathe = Math.sin(p * 2.1) * 0.012 + (working ? Math.sin(p * 9) * 0.02 : 0);
    const sy = 1 - this.squash + breathe + (this.air > 0 ? 0.05 : 0);
    this.trunk.scale.set(1 + (1 - sy) * 0.6, sy, 1 + (1 - sy) * 0.6);
    this.trunk.position.y = 1.5 + Math.abs(Math.sin(this.stride * 5.2)) * 2.4 * w;
    this.trunk.rotation.z = Math.sin(this.stride * 5.2) * 0.07 * w + (working ? Math.sin(p * 4) * 0.05 : 0);
    this.trunk.rotation.x = 0.1 * w;
    this.body.position.y = this.air;
    this.spin = damp(this.spin, 0, 5, dt);
    this.body.rotation.y = this.spin;
    // The antenna follows a beat behind.
    const pull = -this.vy * 0.03 - w * 0.35;
    this.swingV += ((pull - this.swing) * 90 - this.swingV * 7) * dt;
    this.swing = clamp(this.swing + this.swingV * dt, -0.9, 0.9);
    this.antenna.rotation.x = this.swing;
    this.antenna.rotation.z = Math.sin(p * 1.7) * 0.04;
    this.bulb.emissiveIntensity = damp(this.bulb.emissiveIntensity, working ? 1.3 + Math.sin(p * 8) * 0.7 : 0, 8, dt);
    // Eyes: where it looks, and a blink now and then.
    const at = working ? { x: 0.5, y: 0.9 } : this.look;
    this.gaze.x = damp(this.gaze.x, clamp(at.x, -1, 1), 9, dt);
    this.gaze.y = damp(this.gaze.y, clamp(at.y, -1, 1), 9, dt);
    this.blinkAt -= dt;
    if (this.blinkAt < -0.13) this.blinkAt = 1.8 + Math.random() * 4.5;
    const grin = t < (this.grinUntil || 0);
    const shut = this.blinkAt < 0 ? 0.08 : grin ? 0.72 : 1;
    for (const e of this.eyes) {
      e.scale.y = damp(e.scale.y, shut, 40, dt);
      e.pupil.position.x = this.gaze.x * 2;
      e.pupil.position.y = this.gaze.y * 2.4;
    }
    this.grin.visible = grin;
    this.smile.visible = !grin;
  }
}
