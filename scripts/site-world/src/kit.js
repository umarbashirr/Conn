// Small helpers the world is built from: toy materials, shapes and easing.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export { THREE };
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { const x = clamp(t); return x * x * (3 - 2 * x); };
// Frame-rate independent easing towards a value.
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));

const kept = new Map();
// A matte clay colour, shared by everything that asks for the same one.
export function clay(color, opts = {}) {
  const key = `${color}${JSON.stringify(opts)}`;
  if (!kept.has(key)) kept.set(key, new THREE.MeshLambertMaterial({ color, ...opts }));
  return kept.get(key);
}
// A glossy vinyl colour, for the bots and what they wear. Not the physical
// material: its clear coat takes a cold browser seconds more to prepare.
export const vinyl = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.27, ...opts });

export function mesh(geo, mat, x = 0, y = 0, z = 0, { cast = true, s, r } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (s) Array.isArray(s) ? m.scale.set(...s) : m.scale.setScalar(s);
  if (r) m.rotation.set(...r);
  m.castShadow = cast;
  m.receiveShadow = true; // on everything: a mix would double the shaders to prepare
  return m;
}
export const box = (w, h, d, r = 0.12) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
export const ball = (r = 1, n = 28) => new THREE.SphereGeometry(r, n, Math.round(n * 0.7));
export const rod = (a, b, h, n = 24) => new THREE.CylinderGeometry(a, b, h, n);
export const group = (...kids) => { const g = new THREE.Group(); if (kids.length) g.add(...kids.flat()); return g; };

// A drawing surface as a texture.
export function board(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const paint = (...a) => { ctx.clearRect(0, 0, w, h); draw(ctx, w, h, ...a); tex.needsUpdate = true; };
  return { tex, paint };
}
export function pill(ctx, x, y, w, h, r, fill) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
}
