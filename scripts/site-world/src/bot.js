/* One teammate in the world: the body exported from Blender (models.py), with
   a dark screen and live lit eyes, what grows on its head swinging along, two
   feet that walk, and what it wears. Built in the drawing's own units (64 to a
   tile, feet at 0) and scaled once. */
import { THREE, ball, clamp, damp, group, mesh, rod, vinyl, box } from './kit.js';

export const UNIT = 1 / 34;
const SCREEN = new THREE.MeshStandardMaterial({ color: '#0a0d1c', roughness: 0.16 });
const LIT = new THREE.MeshBasicMaterial({ color: '#cdeeff' });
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
    // How wide it is at the ears, for a headset that fits.
    let wide = 0;
    const ears = 62 - m.hat.y - 23;
    const parts = m.meshes.map((q) => {
      let at = base + q.at;
      const pos = new Int16Array(raw, at, q.v * 3); at += q.v * 6;
      const tri = new Uint16Array(raw, at, q.t * 3); at += q.t * 6;
      const nor = new Int8Array(raw, at, q.v * 3);
      const p = Float32Array.from(pos, (v) => v / 400);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(nor, (v) => v / 127), 3));
      g.setIndex(new THREE.BufferAttribute(tri, 1));
      if (q.paint === 'skin') for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - ears) < 3) wide = Math.max(wide, Math.abs(p[i] - m.hat.x + 32));
      return { paint: q.paint, geo: g };
    });
    models[id] = { ...m, parts, wide: Math.min(wide, 29) };
  }
}

const tube = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 24, r, 10);
// A teammate's colour, darker and richer: the app's `deep`.
const deeper = (color, pow = 1.7) => { const c = new THREE.Color(color); const o = {}; c.getRGB(o, THREE.SRGBColorSpace); return new THREE.Color().setRGB(o.r ** pow, o.g ** pow, o.b ** pow, THREE.SRGBColorSpace); };
const dome = new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);

/* What a bot can wear, the same outfits as the app. A thing for the head is
   built round a crown at 0 0, glasses round the middle of the screen, and a
   tie round the neck; `m` is the body it goes on. */
const WEAR = {
  hardhat: () => {
    const c = vinyl('#f7c531');
    return group(mesh(dome, c, 0, -5, 0, { s: [20, 16, 19] }), mesh(rod(25, 25, 2.6, 40), vinyl('#eeb61f'), 0, -5, 1.5, { s: [1, 1, 0.95] }), mesh(box(6, 6, 34, 3), c, 0, 9, 0));
  },
  cap: (m, color) => {
    const [dark, darker] = [vinyl(deeper(color, 2)), vinyl(deeper(color, 3))];
    return group(mesh(dome, dark, 0, -5, 0, { s: [20, 15, 19.5] }), mesh(BALL, darker, 0, -4.5, 19, { s: [17, 2, 14], r: [0.2, 0, 0] }), mesh(BALL, darker, 0, 10, 0, { s: 2 }));
  },
  crown: () => {
    const gold = vinyl('#f7bd2d', { metalness: 0.35, roughness: 0.22 });
    const g = group(mesh(new THREE.CylinderGeometry(15.5, 14, 8, 40, 1, true), gold, 0, 1, 0));
    gold.side = THREE.DoubleSide;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 2;
      const [x, z] = [Math.cos(a) * 14.6, Math.sin(a) * 14.6];
      g.add(mesh(new THREE.ConeGeometry(5.4, 10, 16), gold, x, 8, z), mesh(BALL, gold, x, 13.5, z, { s: 2.2 }));
    }
    g.add(mesh(BALL, vinyl('#e8475a'), 0, 1.5, 15, { s: [2.8, 2.8, 1.6] }));
    return g;
  },
  beret: () => {
    const c = vinyl('#dc4854');
    return group(mesh(BALL, c, -3, -1, 0, { s: [21, 6.5, 19], r: [0, 0, 0.16] }), mesh(rod(0.9, 0.9, 5, 8), c, -4, 6, 0));
  },
  headset: (m) => {
    const c = vinyl('#33333d');
    const w = Math.max(20, m.wide) + 1.5;
    return group(phones(w, c), mesh(tube([[-w, -27, 2], [-w + 3, -36, 14], [-9, -39, m.mouthZ + 2.5]], 1), c), mesh(BALL, vinyl('#e8475a'), -8.5, -39, m.mouthZ + 2.8, { s: 2.4 }));
  },
  glasses: (m) => {
    const c = vinyl('#f6c453');
    const z = m.eyeZ + 2.6;
    const ring = new THREE.TorusGeometry(7.4, 1, 12, 36);
    return group(mesh(ring, c, -8, 0, z), mesh(ring, c, 8, 0, z), mesh(rod(0.9, 0.9, 2.4, 10), c, 0, 1, z, { r: [0, 0, Math.PI / 2] }),
      [-1, 1].map((s) => mesh(rod(0.8, 0.8, 13, 8), c, s * 17, 1.5, z - 5.5, { r: [Math.PI / 2, 0, -s * 0.35] })));
  },
  bowtie: (m) => {
    const c = vinyl('#e8475a');
    const z = m.neckZ + 1.6;
    const cone = new THREE.ConeGeometry(4.6, 9, 20);
    return group(mesh(cone, c, -4.6, -3.2, z, { r: [0, 0, -Math.PI / 2], s: [1, 1, 0.55] }), mesh(cone, c, 4.6, -3.2, z, { r: [0, 0, Math.PI / 2], s: [1, 1, 0.55] }), mesh(BALL, vinyl('#c92f43'), 0, -3.2, z + 0.5, { s: 2.2 }));
  },
  tie: (m) => {
    const c = vinyl('#2b2638');
    return group(mesh(new THREE.ConeGeometry(4, 12, 4, 1), c, 0, -8, m.neckZ + 1.2, { s: [1, 1, 0.35], r: [0.12, 0, 0] }), mesh(box(6, 3.6, 2.6, 1), c, 0, -1.6, m.neckZ + 1.6));
  },
};
// The band and the two cups of headphones, for a crown at 0 0.
function phones(w, c) {
  return group(mesh(new THREE.TorusGeometry(1, 0.055, 12, 48, Math.PI), c, 0, -23, 0, { s: [w, 28, 32] }),
    [-1, 1].map((s) => mesh(BALL, c, s * w, -23, 0, { s: [4.4, 9.4, 8.4] })));
}
// What grows on a head, or stays on it until a hat goes there: `top` swings.
const TOPS = {
  aerial: (b) => group(mesh(rod(1.2, 1.4, 11, 12), b.deep, 0, 4, 0), mesh(BALL, b.bulb, 0, 11.5, 0, { s: 4.1 })),
  halo: (b) => group(mesh(new THREE.TorusGeometry(13.5, 1.35, 14, 56), vinyl(new THREE.Color(b.color).lerp(new THREE.Color('#c8f4ff'), 0.55), { emissive: '#9fdcff', emissiveIntensity: 0.25 }), -7, 6.5, 0, { r: [Math.PI / 2 - 0.3, 0.42, 0] })),
};
export const OUTFITS = Object.keys(WEAR);
const TOP_OF = { bars: 'aerial', guide: 'aerial', diamond: 'halo' };
const HEADWEAR = new Set(['hardhat', 'cap', 'crown', 'beret', 'headset']);

// Its lid stands with its back to you, the keys on the far side.
function laptop(m) {
  const [grey, dark] = [vinyl('#a3a3b0', { metalness: 0.2, roughness: 0.35 }), vinyl('#74747f')];
  const lid = group(mesh(box(23, 16, 1.4, 1.4), grey, 0, 8, 0), mesh(BALL, vinyl('#d5d5de'), 0, 8, 0.7, { s: [2, 2, 0.4] }));
  lid.rotation.x = 0.28;
  const it = group(lid, mesh(box(23, 1.4, 11, 0.7), dark, 0, 0, -5));
  it.position.set(10, 9, Math.max(m.neckZ, 15) + 8);
  it.rotation.y = 0.22;
  return it;
}

const BAR = new THREE.CapsuleGeometry(2.7, 4.6, 8, 20);
const LINE = new THREE.CapsuleGeometry(1.2, 4.9, 6, 12);
const ARC = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => new THREE.Vector3(-3.6 * Math.cos((i / 12) * Math.PI), 4.2 * Math.sin((i / 12) * Math.PI) - 2, 0))), 24, 1.2, 10);

export class Bot {
  constructor(mark, color, worn = []) {
    this.root = new THREE.Group();          // where it stands
    this.body = new THREE.Group();          // squash, hop and lean
    this.body.scale.setScalar(UNIT);
    this.root.add(this.body);
    this.skin = vinyl(color, { roughness: 0.42 });
    this.deep = vinyl(color, { roughness: 0.42 });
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
    this.deep.color.copy(deeper(color));
    this.bulb.color.set(color).lerp(new THREE.Color('#fff'), 0.35);
    this.body.clear();
    const hatted = this.worn.some((w) => HEADWEAR.has(w));
    const { hat, face, neck } = m;
    const paint = (name) => ({ skin: this.skin, deep: this.deep, screen: SCREEN }[name] || vinyl(name === 'rich' ? deeper(color, 1.5) : name, { roughness: 0.42 }));
    const place = (at, k, kids) => { const g = group(kids); g.position.set(at.x - 32, 62 - at.y, 0); g.rotation.z = -((at.rot || 0) * Math.PI) / 180; g.scale.setScalar(k ?? 1); return g; };
    this.trunk = group();
    // What swings a beat behind: it turns about the crown.
    this.top = new THREE.Group();
    this.top.position.set(hat.x - 32, 62 - hat.y, 0);
    for (const q of m.parts) {
      const grown = !['skin', 'deep', 'screen'].includes(q.paint);
      if (grown && hatted) continue;
      const part = mesh(q.geo, paint(q.paint), 0, 0, 0, { cast: q.paint !== 'screen' });
      if (grown) { part.position.set(32 - hat.x, hat.y - 62, 0); this.top.add(part); } else this.trunk.add(part);
    }
    if (!hatted && TOPS[TOP_OF[mark]]) this.top.add(TOPS[TOP_OF[mark]](this));
    this.trunk.add(this.top);
    // Two of them come with something on already.
    if (!hatted && mark === 'arcs') this.trunk.add(place(hat, 1, phones(m.wide + 0.5, this.deep)));
    if (!hatted && mark === 'slash') this.trunk.add(place({ ...hat, rot: 8 }, 0.92, WEAR.cap(m, color)));
    if (mark === 'stack') this.trunk.add(laptop(m));
    // The eyes: bars of light, or the shapes a happy one makes.
    const k = face.k ?? 1;
    this.eyes = m.eyes.map(([x, y, z, yaw], i) => {
      const eye = new THREE.Group();
      eye.position.set(x, y, z + 0.35);
      eye.rotation.set(0, yaw, -(face.rot * Math.PI) / 180);
      eye.scale.setScalar(k);
      const bar = mesh(BAR, LIT, 0, 0, 0, { s: [1, 1, 0.2], cast: false });
      const arc = mesh(ARC, LIT, 0, 0, 0, { s: [1, 1, 0.45], cast: false });
      const wink = group(mesh(LINE, LIT, 0.3, 1.6, 0, { r: [0, 0, -1], s: [1, 1, 0.45], cast: false }), mesh(LINE, LIT, 0.3, -1.6, 0, { r: [0, 0, 1], s: [1, 1, 0.45], cast: false }));
      eye.add(bar, arc, wink);
      eye.at = [x, y]; eye.k = k; eye.shapes = { bar, arc, wink };
      eye.rest = face.eyes === 'happy' ? 'arc' : face.eyes === 'wink' && i ? 'wink' : 'bar';
      return eye;
    });
    this.trunk.add(...this.eyes);
    for (const w of this.worn) {
      if (!WEAR[w]) continue;
      const it = WEAR[w](m, color);
      this.trunk.add(HEADWEAR.has(w) ? place(hat, hat.k, it) : w === 'glasses' ? place(face, k, it) : place(neck, 0.95, it));
    }
    this.feet = m.feet.map((o) => { const f = mesh(BALL, paint(o.paint), o.x - 32, o.ry, 1.5, { s: [o.rx, o.ry, o.rx * 1.25] }); f.base = o.x - 32; f.low = o.ry; return f; });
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
      f.position.set(f.base, f.low + Math.max(0, Math.sin(s)) * 7 * w, 1.5 + Math.cos(s) * 9 * w);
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
    // One with no feet floats.
    this.trunk.position.y = this.feet.length ? Math.abs(Math.sin(this.stride * 5.2)) * 2.4 * w : 3 + Math.sin(p * 1.8) * 1.6;
    this.trunk.rotation.z = Math.sin(this.stride * 5.2) * 0.07 * w + (working ? Math.sin(p * 4) * 0.05 : 0);
    this.trunk.rotation.x = 0.1 * w;
    this.body.position.y = this.air;
    this.spin = damp(this.spin, 0, 5, dt);
    this.body.rotation.y = this.spin;
    // What is on its head follows a beat behind.
    const pull = -this.vy * 0.03 - w * 0.35;
    this.swingV += ((pull - this.swing) * 90 - this.swingV * 7) * dt;
    this.swing = clamp(this.swing + this.swingV * dt, -0.9, 0.9);
    this.top.rotation.x = this.swing;
    this.top.rotation.z = Math.sin(p * 1.7) * 0.04;
    this.bulb.emissiveIntensity = damp(this.bulb.emissiveIntensity, working ? 1.3 + Math.sin(p * 8) * 0.7 : 0, 8, dt);
    // Eyes: where it looks, and a blink now and then.
    const at = working ? { x: 0.5, y: 0.9 } : this.look;
    this.gaze.x = damp(this.gaze.x, clamp(at.x, -1, 1), 9, dt);
    this.gaze.y = damp(this.gaze.y, clamp(at.y, -1, 1), 9, dt);
    this.blinkAt -= dt;
    if (this.blinkAt < -0.13) this.blinkAt = 1.8 + Math.random() * 4.5;
    const happy = t < (this.grinUntil || 0);
    const shut = this.blinkAt < 0 ? 0.08 : 1;
    for (const e of this.eyes) {
      const now = happy ? 'arc' : working ? 'bar' : e.rest;
      for (const [name, o] of Object.entries(e.shapes)) o.visible = name === now;
      e.scale.y = damp(e.scale.y, shut * e.k, 40, dt);
      e.position.x = e.at[0] + this.gaze.x * 2.2;
      e.position.y = e.at[1] + this.gaze.y * 1.8;
    }
  }
}
