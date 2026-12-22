// kit.js: small helpers shared by the pieces in objects/*.js. Optional to use.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';

export const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };
export const span = (f, a, b) => smooth((f - a) / (b - a)); // staggered reveals
export const rng = (seed = 1) => () => { // repeatable random, so a piece looks the same every visit
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Texture drawn on a 2D canvas. color=true for colour maps, false for
// roughness/bump/alpha data.
export function canvasTexture(w, h, draw, { color = true, repeat } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

// Merge every static mesh under root into one mesh per material (keeps draw
// calls low). Skip parts that move: mark them with userData.live = true.
export function bake(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), by = new Map(), gone = [];
  const visit = (o) => {
    if (o.userData.live) return;
    if (o.isMesh && !o.isInstancedMesh && !Array.isArray(o.material)) {
      let g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      if (o.matrixWorld.determinant() < 0) { if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]); const a = g.index.array; for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]]; }
      if (g.index) g = g.toNonIndexed();
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      const key = o.material.uuid + (g.attributes.color ? 'c' : '');
      if (!by.has(key)) by.set(key, { m: o.material, gs: [] });
      by.get(key).gs.push(g); gone.push(o);
    }
    [...o.children].forEach(visit);
  };
  visit(root);
  gone.forEach((o) => { [...o.children].forEach((c) => c.userData.live && root.attach(c)); o.geometry.dispose(); o.removeFromParent(); });
  for (const { m, gs } of by.values()) { root.add(new THREE.Mesh(mergeGeometries(gs), m)); gs.forEach((g) => g.dispose()); }
  return root;
}

// Free everything a piece made.
export function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [].concat(o.material || [])) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      for (const u of Object.values(m.uniforms || {})) if (u?.value?.isTexture) u.value.dispose();
      m.dispose();
    }
  });
}
