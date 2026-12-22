// openamr.js: "A warehouse that runs itself", taken literally.
//
// One big OpenAMR v2 robot carries a whole working warehouse on its lift: a
// racked aisle, a stacker crane, a cobot arm and a swarm of six small copies
// of the same robot. Nobody is steering. Cartons come up through the floor
// hatch, the arm loads them, robots carry them, the crane stores them, and
// then the same four cartons travel all the way back out.
//
// Focus: the lift rises, the light strips and lamps come on, the lidar sweeps
// a point cloud over the racks and the robots show their routes and the
// robot-to-robot links they use to agree on who goes first.
//
// How it is built
// - Everything solid shares one physical material. Colour, roughness, metal,
//   clearcoat and glow live in vertex attributes, so a merged part with ten
//   finishes is still one draw call.
// - The whole routine is a pure function of one clock (see pose()), so it
//   loops perfectly and any moment can be drawn on its own.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { canvasTexture, disposeTree, lerp, rng, smooth, span } from '../kit.js';

export const mood = {
  bg: '#070C11', floor: '#111B22',
  key: '#FFF3E4', keyIntensity: 2.5,
  rim: '#8FD8FF', rimIntensity: 1.7,
  fill: '#1D3440', fillIntensity: 1.0,
  env: 0.8,
  accent: '#2FE3CF', accentIntensity: 2.5,
};

const SCALE = 1.72;           // authored in small units, scaled to fill the bounds
const TAU = Math.PI * 2;
const TEAL = 0x54f0de;

// ----------------------------------------------------------------- finishes
// c colour, r roughness, m metalness, k clearcoat, g glow channel (0 = none)
const GLOW = { strip: 1, bot: 2, lamp: 3, eye: 4, laser: 5, stop: 6 };
const F = {
  shell:   { c: 0xc2c6c5, r: 0.38, m: 0, k: 0.55 },
  shellLo: { c: 0x8f9494, r: 0.5, m: 0, k: 0.2 },
  visor:   { c: 0x14181b, r: 0.2, m: 0.1, k: 1 },
  skirt:   { c: 0x1b1e21, r: 0.52, m: 0.05, k: 0.15 },
  rubber:  { c: 0x0c0d0e, r: 0.85, m: 0, k: 0 },
  black:   { c: 0x050607, r: 0.6, m: 0, k: 0 },
  slot:    { c: 0x050607, r: 1, m: 0, k: -1 },          // k < 0: a deep recess that gets almost no light
  steel:   { c: 0xb9c0c5, r: 0.3, m: 1, k: 0 },
  steelDk: { c: 0x59626a, r: 0.42, m: 0.9, k: 0 },
  post:    { c: 0x3f5468, r: 0.45, m: 0.45, k: 0.2 },
  yellow:  { c: 0xffc400, r: 0.4, m: 0, k: 0.5 },
  beam:    { c: 0xff8a00, r: 0.42, m: 0, k: 0.5 },
  red:     { c: 0xd8140c, r: 0.3, m: 0, k: 0.8 },
  wood:    { c: 0xb98a58, r: 0.85, m: 0, k: 0 },
  purple:  { c: 0x7b2a9e, r: 0.35, m: 0, k: 0.6 },
  blue:    { c: 0x0f7fc4, r: 0.4, m: 0, k: 0.4 },
  cap:     { c: 0x7fd0ea, r: 0.35, m: 0, k: 0.6 },
  paper:   { c: 0xb4b2ab, r: 0.8, m: 0, k: 0 },
  card:    { c: 0xc4945a, r: 0.86, m: 0, k: 0 },
  tape:    { c: 0xe2c48e, r: 0.35, m: 0, k: 0.3 },
  strip:   { c: 0x35dcca, r: 0.4, m: 0, k: 0, g: GLOW.strip },
  bot:     { c: 0x35dcca, r: 0.4, m: 0, k: 0, g: GLOW.bot },
  lamp:    { c: 0xfff2dc, r: 0.4, m: 0, k: 0, g: GLOW.lamp },
  eye:     { c: 0xe9fffb, r: 0.3, m: 0, k: 0, g: GLOW.eye },
  laser:   { c: 0xff2a1a, r: 0.3, m: 0, k: 0, g: GLOW.laser },
};

// ------------------------------------------------------------------ sculptor
// Collects primitives with a finish each, then merges them into one geometry.
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
class Sculpt {
  constructor() { this.geos = []; }
  add(g, f, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, tint = 1) {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(1, 1, 1));
    g.applyMatrix4(_m);
    const n = g.attributes.position.count;
    if (!g.index) g.setIndex([...Array(n).keys()]);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    const col = new Float32Array(n * 3), surf = new Float32Array(n * 4);
    _c.set(f.c);
    for (let i = 0; i < n; i++) {
      col[i * 3] = _c.r * tint; col[i * 3 + 1] = _c.g * tint; col[i * 3 + 2] = _c.b * tint;
      surf[i * 4] = f.r; surf[i * 4 + 1] = f.m; surf[i * 4 + 2] = f.k; surf[i * 4 + 3] = f.g || 0;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color', 'aSurf'].includes(k)) g.deleteAttribute(k);
    this.geos.push(g);
    return this;
  }
  box(w, h, d, f, x, y, z, rx, ry, rz, tint) { return this.add(new THREE.BoxGeometry(w, h, d), f, x, y, z, rx, ry, rz, tint); }
  rbox(w, h, d, r, f, x, y, z, rx, ry, rz, tint, seg = 1) {
    return this.add(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), f, x, y, z, rx, ry, rz, tint);
  }
  cyl(a, b, h, seg, f, x, y, z, rx, ry, rz, tint) { return this.add(new THREE.CylinderGeometry(a, b, h, seg), f, x, y, z, rx, ry, rz, tint); }
  // Turned part from a [radius, height] profile, listed in either direction.
  lathe(pts, seg, f, x, y, z, rx, ry, rz) { if (pts[0][1] > pts[pts.length - 1][1]) pts.reverse(); return this.add(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg), f, x, y, z, rx, ry, rz); }
  // A bar between two points.
  bar(a, b, t, f, w = t) {
    const d = new THREE.Vector3().subVectors(b, a), l = d.length();
    const g = new THREE.BoxGeometry(w, l, t);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    g.applyQuaternion(q);
    return this.add(g, f, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  }
  build() {
    const g = mergeGeometries(this.geos, false);
    this.geos.forEach((o) => o.dispose()); this.geos.length = 0;
    return g;
  }
}

// ------------------------------------------------------------ body panels
// Plan outline of the robot: big radii at the front (+z), small at the rear.
// `from`/`to` clip along the sides: the part in front of z = cut, or behind it.
function outline(hx, hz, rf, rr, seg, cut = null, front = true) {
  const pts = [];
  const arc = (cx, cz, r, a0) => { for (let i = 0; i <= seg; i++) { const a = a0 + (i / seg) * Math.PI / 2; pts.push({ x: cx + r * Math.cos(a), z: cz + r * Math.sin(a), nx: Math.cos(a), nz: Math.sin(a) }); } };
  const side = (s, z) => pts.push({ x: s * hx, z, nx: s, nz: 0 });
  const F1 = () => { arc(hx - rf, hz - rf, rf, 0); arc(-hx + rf, hz - rf, rf, Math.PI / 2); };
  const R1 = () => { arc(-hx + rr, -hz + rr, rr, Math.PI); arc(hx - rr, -hz + rr, rr, Math.PI * 1.5); };
  if (cut === null) { F1(); R1(); pts.push({ ...pts[0] }); }
  else if (front) { side(1, cut); F1(); side(-1, cut); }
  else { side(-1, cut); R1(); side(1, cut); }
  let l = 0; pts.forEach((p, i) => { if (i) l += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z); p.u = l; });
  return pts;
}
// Sweep a profile round an outline. Each profile step is
// [inset0, y0, inset1, y1, normalAngle0, normalAngle1]; angle 0 = out, PI/2 = up.
function loft(line, steps) {
  const pos = [], nor = [], uv = [], idx = [];
  for (const [o0, y0, o1, y1, a0, a1] of steps) {
    const flat = Math.atan2(o1 - o0, y1 - y0);
    const n0 = a0 ?? flat, n1 = a1 ?? flat;
    const base = pos.length / 3;
    for (const p of line) for (const [o, y, a] of [[o0, y0, n0], [o1, y1, n1]]) {
      pos.push(p.x - p.nx * o, y, p.z - p.nz * o);
      nor.push(p.nx * Math.cos(a), Math.sin(a), p.nz * Math.cos(a));
      uv.push(p.u, y);
    }
    for (let i = 0; i < line.length - 1; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
function cap(line, o, y, up = 1) {
  const pos = [0, y, 0], nor = [0, up, 0], idx = [];
  for (const p of line) { pos.push(p.x - p.nx * o, y, p.z - p.nz * o); nor.push(0, up, 0); }
  for (let i = 1; i < line.length; i++) up > 0 ? idx.push(0, i + 1, i) : idx.push(0, i, i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
// Rounded edge from (o0,y0) going up and in by r.
const bevel = (o, y, r, n = 3) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI / 2, b = ((i + 1) / n) * Math.PI / 2;
  return [o + r * (1 - Math.cos(a)), y + r * Math.sin(a), o + r * (1 - Math.cos(b)), y + r * Math.sin(b), a, b];
});

// The robot body, shared by the big one and the swarm.
const HX = 0.56, HZ = 0.71, RF = 0.27, RR = 0.06, TOP = 0.445;
const E_STOPS = [[0.455, 0.585], [-0.455, 0.585], [0.475, -0.625], [-0.475, -0.625]];
function robotBody(S, big, seg) {
  const strip = big ? F.strip : F.bot;
  const all = outline(HX, HZ, RF, RR, seg);
  const cutS = 0.06, cutV = 0.2;                       // slot start, visor start
  const frS = outline(HX, HZ, RF, RR, seg, cutS, true), reS = outline(HX, HZ, RF, RR, seg, cutS, false);
  const frV = outline(HX, HZ, RF, RR, seg, cutV, true), reV = outline(HX, HZ, RF, RR, seg, cutV, false);
  S.add(cap(all, 0.035, 0.03, -1), F.black);
  S.add(loft(all, [[0.035, 0.03, 0, 0.06], [0, 0.06, 0, 0.178], ...(big ? bevel(0, 0.178, 0.014) : [[0, 0.178, 0.014, 0.192]])]), F.skirt);
  // lower light strip under the lidar slot, white side panel behind it
  S.add(loft(frS, [[0.012, 0.19, 0.004, 0.198], [0.004, 0.198, 0.004, 0.219]]), strip);
  S.add(loft(frS, [[0.004, 0.219, 0.21, 0.2215]]), F.slot);
  S.add(loft(frS, [[0.21, 0.2215, 0.21, 0.277]]), F.slot);
  S.add(loft(frS, [[0.21, 0.277, 0.006, 0.277]]), F.slot);
  S.add(loft(reS, [[0.006, 0.192, 0, 0.198], [0, 0.198, 0, 0.277]]), F.shell);
  for (const s of [-1, 1]) S.box(0.21, 0.058, 0.004, F.slot, s * (HX - 0.105), 0.248, cutS - 0.002);
  // upper body: gloss black visor in front, white behind
  S.add(loft(frV, [[0.006, 0.277, 0, 0.283], [0, 0.283, 0, 0.402]]), F.visor);
  S.add(loft(reV, [[0, 0.277, 0, 0.402]]), F.shell);
  S.add(loft(all, [[0, 0.402, 0.009, 0.402], [0.009, 0.402, 0.009, 0.405]]), F.black);
  S.add(loft(all, [[0.004, 0.405, 0.004, 0.42]]), strip);
  S.add(loft(all, [[0.006, 0.42, -0.003, 0.42], [-0.003, 0.42, -0.003, 0.426], ...bevel(-0.003, 0.426, 0.019, big ? 4 : 1)]), F.shell);
  S.add(cap(all, 0.016, TOP), F.shell);
  if (!big) for (const s of [-1, 1]) S.box(0.05, 0.05, 0.012, F.eye, s * 0.2, 0.34, HZ + 0.001);
  // front: camera window, sonar discs, square headlights
  S.rbox(0.2, 0.066, 0.02, 0.008, F.black, 0, 0.352, HZ - 0.004);
  if (big) {
    S.rbox(0.17, 0.042, 0.012, 0.006, F.visor, 0, 0.352, HZ + 0.004);
    for (const x of [-0.05, 0.05]) { S.cyl(0.015, 0.015, 0.01, 20, F.steelDk, x, 0.352, HZ + 0.008, Math.PI / 2); S.cyl(0.0105, 0.0105, 0.012, 20, F.visor, x, 0.352, HZ + 0.009, Math.PI / 2); }
    S.cyl(0.004, 0.004, 0.012, 8, F.laser, 0, 0.352, HZ + 0.008, Math.PI / 2);
    for (const s of [-1, 1]) {
      const x = s * 0.2;
      S.rbox(0.036, 0.036, 0.012, 0.007, F.eye, x, 0.334, HZ + 0.001);
    }
    // skirt service hatch, screws, tow eyes
    for (const [w, h, x, y] of [[0.56, 0.0025, 0, 0.165], [0.56, 0.0025, 0, 0.075], [0.0025, 0.09, -0.28, 0.12], [0.0025, 0.09, 0.28, 0.12]]) S.box(w, h, 0.002, F.black, x, y, HZ);
    for (const x of [-0.26, 0.26]) for (const y of [0.088, 0.152]) S.cyl(0.0055, 0.0055, 0.004, 8, F.steelDk, x, y, HZ + 0.001, Math.PI / 2);
    for (const s of [-1, 1]) {
      const X = s * HX;
      // side sonar, panel seams, screws, vents
      S.cyl(0.052, 0.052, 0.006, 40, F.steelDk, X, 0.3, 0.06 - 0.6, 0, 0, Math.PI / 2);
      S.cyl(0.044, 0.044, 0.008, 40, F.skirt, X, 0.3, 0.06 - 0.6, 0, 0, Math.PI / 2);
      S.cyl(0.012, 0.012, 0.01, 20, F.steel, X, 0.3, 0.06 - 0.6, 0, 0, Math.PI / 2);
      S.box(0.002, 0.125, 0.0035, F.black, X, 0.34, cutV);
      for (const z of [-0.62, 0.02]) for (const y of [0.222, 0.385]) S.cyl(0.0055, 0.0055, 0.004, 8, F.steelDk, X, y, z, 0, 0, Math.PI / 2);
      for (let i = 0; i < 9; i++) S.rbox(0.006, 0.07, 0.009, 0.003, F.black, X, 0.115, -0.5 + i * 0.022);
      S.box(0.002, 0.0025, 1.0, F.black, X, 0.065, -0.1);
    }
    // rear: charge contacts, port panel, power key
    S.rbox(0.34, 0.1, 0.012, 0.01, F.skirt, 0, 0.3, -HZ);
    for (const x of [-0.09, -0.03]) S.rbox(0.034, 0.06, 0.014, 0.006, { c: 0xd98a4a, r: 0.3, m: 1, k: 0 }, x, 0.3, -HZ - 0.004);
    S.cyl(0.02, 0.02, 0.014, 24, F.steel, 0.07, 0.3, -HZ - 0.004, Math.PI / 2);
    S.cyl(0.014, 0.014, 0.018, 24, F.strip, 0.07, 0.3, -HZ - 0.004, Math.PI / 2);
    for (const y of [0.28, 0.32]) S.rbox(0.03, 0.02, 0.014, 0.003, F.black, 0.13, y, -HZ - 0.001);
    // screws and a seam on the lid
    for (const s of [-1, 1]) for (const z of [-0.3, 0, 0.3]) S.cyl(0.006, 0.006, 0.003, 8, F.steelDk, s * 0.53, TOP + 0.001, z);
  }
  // emergency stops: black foot, yellow collar, red mushroom
  for (const [x, z] of E_STOPS) {
    const n = big ? 28 : 6;
    if (big) {
      S.lathe([[0, 0], [0.046, 0], [0.046, 0.008], [0.04, 0.013], [0, 0.013]], n, F.rubber, x, TOP, z);
      S.lathe([[0, 0.012], [0.036, 0.012], [0.034, 0.02], [0.022, 0.021], [0, 0.021]], n, F.yellow, x, TOP, z);
      S.lathe([[0, 0.02], [0.018, 0.02], [0.018, 0.03], [0.027, 0.034], [0.028, 0.046], [0.024, 0.053], [0.012, 0.056], [0, 0.0565]], n, F.red, x, TOP, z);
    } else {
      S.cyl(0.04, 0.044, 0.02, n, F.yellow, x, TOP + 0.01, z);
      S.cyl(0.027, 0.027, 0.045, n, F.red, x, TOP + 0.035, z);
    }
  }
}

// ------------------------------------------------------------- the routine
// Floor plan (small units). Robots drive a loop; stations in driving order:
// 0 A = arm, 1 B = crane, 2 C, 3 D. Everyone moves one station per step.
const LOOP = { x: 0.345, z0: -0.17, z1: 0.3, r: 0.14 };
const LC = (LOOP.z0 + LOOP.z1) / 2;
const ARM = { x: -0.06, z: LC, plinth: 0.085, shoulder: 0.15, up: 0.17, fore: 0.165, wrist: 0.052 };
const HATCH = { x: 0.125, z: LC };
const CRANE_Z = -0.345, RACK_Z = -0.5;
const CARTON = { w: 0.074, h: 0.058, d: 0.074 };
const BOT_S = 0.142, BOT_TOP = 0.079;
const LV = [0.145, 0.285, 0.425];                     // shelf heights
const SLOTS = [[0.06, 0], [-0.16, 1], [0.255, 1], [-0.065, 2]].map(([x, l]) => ({ x, y: LV[l] + 0.008 }));
const STEP = 5, STEPS = 12;                           // seconds per step, steps per loop

// Loop path sampled by station: s in 0..4 → x, z, heading.
const PATH = (() => {
  const { x: X, z0, z1, r } = LOOP, pts = [], n = 10;
  // start mid-left (A), go up the left side (-z), then clockwise seen from above
  pts.push([-X, LC]);
  const arc = (cx, cz, a0, a1) => { for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n); pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); } };
  arc(-X + r, z0 + r, Math.PI, 1.5 * Math.PI);
  arc(X - r, z0 + r, 1.5 * Math.PI, TAU);
  arc(X - r, z1 - r, 0, Math.PI / 2);
  arc(-X + r, z1 - r, Math.PI / 2, Math.PI);
  pts.push([-X, LC]);
  const len = [0]; for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = len[len.length - 1];
  const at = (s, out) => {
    const d = (((s / 4) % 1) + 1) % 1 * L;
    let i = 1; while (i < len.length - 1 && len[i] < d) i++;
    const k = (d - len[i - 1]) / (len[i] - len[i - 1] || 1);
    out.x = lerp(pts[i - 1][0], pts[i][0], k); out.z = lerp(pts[i - 1][1], pts[i][1], k);
    return out;
  };
  return { L, at };
})();

// Keyframe track: rows of [time, ...values], eased between rows, looping.
function track(rows) {
  const n = rows[0].length - 1;
  return (t, out) => {
    let i = 0; while (i < rows.length && rows[i][0] <= t) i++;
    const b = rows[i % rows.length], a = rows[(i - 1 + rows.length) % rows.length];
    const ta = i === 0 ? a[0] - STEPS : a[0], tb = i === rows.length ? b[0] + STEPS : b[0];
    const k = tb > ta ? smooth((t - ta) / (tb - ta)) : 1;
    for (let j = 0; j < n; j++) out[j] = lerp(a[j + 1], b[j + 1], k);
    return out;
  };
}
// Arm: [t, swing (0 = hatch, PI = robot), reach, tool height]
const armTrack = (() => {
  const RH = HATCH.x - ARM.x, RA = LOOP.x + ARM.x, yH = 0.004 + CARTON.h, yA = BOT_TOP + CARTON.h, U = 0.26, rows = [];
  for (let k = 0; k < 4; k++) rows.push(
    [k + 0.15, 0, RH, U], [k + 0.34, 0, RH, yH], [k + 0.37, 0, RH, yH], [k + 0.47, 0, RH, U],
    [k + 0.67, Math.PI, RA, U], [k + 0.77, Math.PI, RA, yA], [k + 0.79, Math.PI, RA, yA], [k + 0.88, Math.PI, RA, U]);
  rows.push([4.5, Math.PI * 0.5, 0.15, 0.28], [7.6, Math.PI * 0.5, 0.15, 0.28]);
  for (let k = 8; k < 12; k++) rows.push(
    [k + 0.32, Math.PI, RA, U], [k + 0.48, Math.PI, RA, yA], [k + 0.52, Math.PI, RA, yA], [k + 0.62, Math.PI, RA, U],
    [k + 0.8, 0, RH, U], [k + 0.89, 0, RH, yH], [k + 0.91, 0, RH, yH], [k + 0.98, 0, RH, U]);
  return track(rows);
})();
// Crane: [t, x, fork height, fork reach (+1 = robot, -1 = shelf)]
const craneTrack = (() => {
  const yB = BOT_TOP, rows = [];
  for (let k = 0; k < 4; k++) { const s = k + 1, S = SLOTS[k]; rows.push(
    [s + 0.36, 0, yB, 0], [s + 0.47, 0, yB, 1], [s + 0.52, 0, yB, 1], [s + 0.62, 0, yB, 0],
    [s + 0.82, S.x, S.y, 0], [s + 0.91, S.x, S.y, -1], [s + 0.94, S.x, S.y, -1], [s + 1.03, S.x, S.y, 0]); }
  for (let k = 0; k < 4; k++) { const s = k + 5, S = SLOTS[k]; rows.push(
    [s + 0.23, S.x, S.y, 0], [s + 0.31, S.x, S.y, -1], [s + 0.34, S.x, S.y, -1], [s + 0.42, S.x, S.y, 0],
    [s + 0.63, 0, yB, 0], [s + 0.73, 0, yB, 1], [s + 0.77, 0, yB, 1], [s + 0.86, 0, yB, 0]); }
  rows.push([9.4, 0.2, 0.3, 0], [11.4, -0.1, 0.2, 0]);
  rows.sort((a, b) => a[0] - b[0]);
  return track(rows);
})();

// ------------------------------------------------------------------ drawing
function paintFloor(g, w, h) {
  // canvas covers x -0.49..0.49, z -0.63..0.63
  const X = (x) => (x + 0.49) / 0.98 * w, Z = (z) => (z + 0.63) / 1.26 * h, U = w / 0.98;
  const R = rng(7);
  g.fillStyle = '#1f4a68'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const r = 20 + R() * 110, x = R() * w, y = R() * h, a = 0.03 + R() * 0.05;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const c = R() > 0.5 ? '120,170,200' : '3,10,18';
    gr.addColorStop(0, `rgba(${c},${a})`); gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // slab joints
  g.lineWidth = 2; g.strokeStyle = 'rgba(190,215,225,.35)';
  for (const x of [-0.245, 0, 0.245]) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), h); g.stroke(); }
  for (const z of [-0.36, -0.03, 0.3]) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(w, Z(z)); g.stroke(); }
  // tyre marks along the loop
  g.strokeStyle = 'rgba(4,8,12,.35)'; const p = {};
  for (const off of [-0.052, 0.052]) {
    g.lineWidth = 0.014 * U; g.beginPath();
    for (let i = 0; i <= 200; i++) {
      const q = PATH.at(i / 50, {}), a = { ...q }; PATH.at(i / 50 + 0.02, p);
      const dx = p.x - a.x, dz = p.z - a.z, l = Math.hypot(dx, dz) || 1;
      const x = X(a.x - dz / l * off), y = Z(a.z + dx / l * off); i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
  }
  const Y = '#ffcf1a';
  // rack zone line, hazard corners
  g.strokeStyle = Y; g.lineWidth = 0.012 * U; g.strokeRect(X(-0.36), Z(-0.61), 0.72 * U, 0.215 * U);
  const hazard = (x, z, wx, wz) => {
    g.save(); g.beginPath(); g.rect(X(x), Z(z), wx * U, wz * U); g.clip();
    g.fillStyle = '#f2f2ee'; g.fillRect(X(x), Z(z), wx * U, wz * U); g.fillStyle = '#d3261a';
    for (let i = -10; i < 40; i++) { const a = X(x) + i * 0.034 * U; g.beginPath(); g.moveTo(a, Z(z)); g.lineTo(a + 0.017 * U, Z(z)); g.lineTo(a + 0.017 * U - wz * U, Z(z + wz)); g.lineTo(a - wz * U, Z(z + wz)); g.fill(); }
    g.restore();
  };
  hazard(-0.41, -0.41, 0.035, 0.1); hazard(0.375, -0.41, 0.035, 0.1);
  // arm cell: hatched keep-out
  g.save(); g.beginPath(); g.rect(X(-0.17), Z(LC - 0.105), 0.4 * U, 0.21 * U); g.clip();
  g.strokeStyle = 'rgba(255,207,26,.3)'; g.lineWidth = 0.007 * U;
  for (let i = -20; i < 40; i++) { g.beginPath(); g.moveTo(X(-0.17 + i * 0.03), Z(LC - 0.105)); g.lineTo(X(-0.17 + i * 0.03 - 0.21), Z(LC + 0.105)); g.stroke(); }
  g.restore(); g.strokeStyle = Y; g.lineWidth = 0.009 * U; g.strokeRect(X(-0.17), Z(LC - 0.105), 0.4 * U, 0.21 * U);
  // charging bays
  g.textAlign = 'center'; g.textBaseline = 'middle';
  [-0.19, 0, 0.19].forEach((x, i) => {
    g.strokeStyle = Y; g.lineWidth = 0.009 * U; g.strokeRect(X(x - 0.086), Z(0.395), 0.172 * U, 0.205 * U);
    g.fillStyle = Y; g.font = `700 ${0.075 * U}px "Geist Mono", ui-monospace, monospace`; g.fillText('C' + (i + 1), X(x), Z(0.5));
  });
  // soft contact shadows for everything that stands still
  const shade = (x, z, wx, wz, a, b) => { g.save(); g.shadowColor = `rgba(0,4,8,${a})`; g.shadowBlur = b * U; g.shadowOffsetX = 5000; g.fillStyle = '#000'; g.fillRect(X(x - wx / 2) - 5000, Z(z - wz / 2), wx * U, wz * U); g.restore(); };
  shade(0, RACK_Z, 0.68, 0.19, 0.85, 0.06); shade(ARM.x, ARM.z, 0.09, 0.09, 0.8, 0.03); shade(ARM.x, ARM.z, 0.1, 0.1, 0.6, 0.02);
  for (const x of [-0.19, 0.19]) shade(x, 0.612, 0.1, 0.02, 0.7, 0.02);
}

// Decal atlas, transparent. Regions are [x, y, w, h] in pixels of 1024 x 512.
const ATLAS = { num: [0, 0, 300, 220], name: [300, 0, 420, 130], spec: [300, 130, 420, 90], sign: [0, 230, 200, 280], label: [210, 230, 150, 100], arrows: [370, 230, 150, 100], warn: [530, 230, 200, 180], strip: [740, 0, 280, 60], qr: [740, 70, 130, 130], nameLt: [740, 230, 280, 90] };
function paintDecals(g) {
  const at = (k, fn) => { const [x, y, w, h] = ATLAS[k]; g.save(); g.translate(x, y); g.beginPath(); g.rect(0, 0, w, h); g.clip(); fn(w, h); g.restore(); };
  const sans = '"Geist", "Helvetica Neue", Arial, sans-serif', mono = '"Geist Mono", ui-monospace, monospace';
  g.textBaseline = 'middle';
  at('num', (w, h) => { g.fillStyle = '#1b2125'; g.font = `800 210px ${sans}`; g.textAlign = 'center'; g.fillText('07', w / 2, h / 2 + 8); });
  at('name', (w, h) => { g.fillStyle = '#1b2125'; g.font = `600 88px ${sans}`; g.fillText('OpenAMR', 6, h / 2 + 6, w - 12); });
  at('nameLt', (w, h) => { g.fillStyle = '#c9d2d4'; g.font = `600 60px ${sans}`; g.fillText('OpenAMR', 4, h / 2 + 4, w - 8); });
  at('spec', () => { g.fillStyle = '#5b656b'; g.font = `500 30px ${mono}`; g.fillText('ROS 2 JAZZY / NAV2', 8, 26); g.fillText('UNIT 07 OF THE SWARM', 8, 66); });
  at('sign', (w) => {
    g.fillStyle = '#e9e7e0'; g.fillRect(0, 0, w, 150); g.fillStyle = '#16191b'; g.fillRect(0, 150, w, 130);
    g.textAlign = 'center'; g.fillStyle = '#16191b'; g.font = `700 24px ${sans}`; g.fillText('AISLE', w / 2, 24); g.font = `800 112px ${sans}`; g.fillText('02', w / 2, 92);
    g.fillStyle = '#e9e7e0'; g.font = `700 32px ${sans}`; g.fillText('BOXES', w / 2, 200); g.fillText('D - F', w / 2, 240);
  });
  at('label', (w, h) => { g.fillStyle = '#f6f4ec'; g.fillRect(0, 0, w, h); g.fillStyle = '#1a1a1a'; const R = rng(3); let x = 12; while (x < w - 16) { const b = 2 + R() * 5; g.fillRect(x, 12, b, 46); x += b + 2 + R() * 5; } g.font = `600 18px ${mono}`; g.fillText('OAMR-0007', 12, 78); });
  at('arrows', () => { g.strokeStyle = g.fillStyle = 'rgba(60,35,12,.8)'; g.lineWidth = 9; for (const x of [40, 105]) { g.beginPath(); g.moveTo(x, 78); g.lineTo(x, 34); g.stroke(); g.beginPath(); g.moveTo(x, 8); g.lineTo(x - 24, 42); g.lineTo(x + 24, 42); g.fill(); } g.fillRect(12, 84, 122, 8); });
  at('warn', (w) => { g.fillStyle = '#ffc400'; g.beginPath(); g.moveTo(w / 2, 8); g.lineTo(w - 6, 172); g.lineTo(6, 172); g.closePath(); g.fill(); g.strokeStyle = '#15181a'; g.lineWidth = 11; g.lineJoin = 'round'; g.stroke(); g.fillStyle = '#15181a'; g.beginPath(); g.arc(w / 2, 122, 14, 0, TAU); g.fill(); g.lineWidth = 8; for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(w / 2 + Math.cos(-Math.PI / 2 + (i - 3) * 0.55) * 26, 122 + Math.sin(-Math.PI / 2 + (i - 3) * 0.55) * 26); g.lineTo(w / 2 + Math.cos(-Math.PI / 2 + (i - 3) * 0.55) * 52, 122 + Math.sin(-Math.PI / 2 + (i - 3) * 0.55) * 52); g.stroke(); } });
  at('strip', (w, h) => { g.fillStyle = '#ffc400'; g.fillRect(0, 0, w, h); g.fillStyle = '#15181a'; for (let i = -1; i < 9; i++) { g.beginPath(); g.moveTo(i * 40, h); g.lineTo(i * 40 + 20, h); g.lineTo(i * 40 + 20 + h, 0); g.lineTo(i * 40 + h, 0); g.fill(); } });
  at('qr', (w) => { g.fillStyle = '#f6f4ec'; g.fillRect(0, 0, w, w); g.fillStyle = '#15181a'; const R = rng(11), n = 10, c = (w - 26) / n; g.fillRect(13, 13, w - 26, w - 26); g.fillStyle = '#f6f4ec'; for (let i = 1; i < n - 1; i++) for (let j = 1; j < n - 1; j++) if (R() > 0.5) g.fillRect(13 + i * c, 13 + j * c, c + 0.5, c + 0.5); });
}
function decal(key, w, h) {
  const g = new THREE.PlaneGeometry(w, h), [x, y, pw, ph] = ATLAS[key], uv = g.attributes.uv;
  for (let i = 0; i < 4; i++) uv.setXY(i, (x + uv.getX(i) * pw) / 1024, 1 - (y + (1 - uv.getY(i)) * ph) / 512);
  return g;
}

// ------------------------------------------------------------------- shaders
// Only things that emit light may bloom: reflections are held under 1.
const CEILING = 'outgoingLight = min(outgoingLight, vec3(.96) + totalEmissiveRadiance);\n#include <opaque_fragment>';
const FOG_V = '#include <fog_pars_vertex>\n', FOG_F = '#include <fog_pars_fragment>\n';
const TAIL = '#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';
// Additive light, faded (not tinted) by fog.
const additive = (uniforms, vertexShader, fragmentShader) => new THREE.ShaderMaterial({
  uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader, fragmentShader,
});

// ==================================================================== piece
export function createObject(theme, { quality = 'high' } = {}) {
  const hi = quality !== 'low';
  const group = new THREE.Group(); group.name = 'piece:openamr';
  const root = new THREE.Group(); root.scale.setScalar(SCALE); group.add(root);

  // ---- the one solid material
  const uGlow = { value: new Float32Array(7) }, uTime = { value: 0 }, uF = { value: 0 };
  const uBots = { value: Array.from({ length: 6 }, () => new THREE.Vector4()) };
  const uber = () => {
    const m = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 1, metalness: 1, clearcoat: 1, clearcoatRoughness: 0.12 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uGlow, uTime });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aSurf; varying vec3 vSurf; varying float vGlow; varying float vCh; varying vec2 vPU; uniform float uGlow[7];')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = aSurf.xyz; vCh = aSurf.w; vGlow = uGlow[int(aSurf.w + .5)]; vPU = uv;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSurf; varying float vGlow; varying float vCh; varying vec2 vPU; uniform float uTime;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float gl = vGlow;
          if (vCh > .5 && vCh < 1.5) { float w = fract(vPU.x * .9 - uTime * .22); gl *= .55 + 1.1 * smoothstep(.55, 1., w) * smoothstep(1., .985, w); }
          totalEmissiveRadiance += diffuseColor.rgb * gl;`)
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat = max(vSurf.z, 0.);')
        .replace('#include <opaque_fragment>', 'if (vSurf.z < 0.) outgoingLight *= .15;\n' + CEILING);
    };
    m.customProgramCacheKey = () => 'openamr-uber';
    return m;
  };
  const solid = uber(), solidInst = uber();
  const mesh = (S, parent, mat = solid) => { const o = new THREE.Mesh(S.build ? S.build() : S, mat); parent.add(o); return o; };

  // ================================================= the big robot
  const carrier = new THREE.Group(); root.add(carrier);
  {
    const S = new Sculpt();
    robotBody(S, true, hi ? 16 : 8);
    // lift well on the lid
    S.rbox(0.84, 0.012, 1.02, 0.006, F.steelDk, 0, TOP + 0.004, -0.02);
    S.rbox(0.8, 0.014, 0.98, 0.006, F.black, 0, TOP + 0.005, -0.02);
    for (const s of [-1, 1]) S.rbox(0.03, 0.02, 0.94, 0.004, F.steel, s * 0.365, TOP + 0.014, -0.02);
    // castors, half hidden
    for (const [x, z] of [[0.4, 0.4], [-0.4, 0.4], [0.4, -0.5], [-0.4, -0.5]]) S.cyl(0.035, 0.035, 0.05, 18, F.rubber, x, 0.035, z, 0, 0, Math.PI / 2);
    mesh(S, carrier);
  }
  // lidar puck, seen through the slot
  const puck = new THREE.Group(); puck.position.set(0, 0.2215, 0.555); carrier.add(puck);
  {
    const S = new Sculpt();
    S.rbox(0.17, 0.008, 0.11, 0.003, F.yellow, 0, 0.004, 0);
    S.cyl(0.05, 0.054, 0.012, 28, F.yellow, 0, 0.013, 0);
    mesh(S, puck);
  }
  const puckHead = new THREE.Group(); puckHead.position.y = 0.019; puck.add(puckHead);
  {
    const S = new Sculpt();
    S.cyl(0.043, 0.043, 0.03, 28, F.visor, 0, 0.015, 0);
    S.rbox(0.03, 0.012, 0.006, 0.002, F.laser, 0, 0.016, 0.041);
    S.rbox(0.03, 0.012, 0.006, 0.002, F.laser, 0, 0.016, -0.041);
    mesh(S, puckHead);
  }

  // decals on the flanks, nose and lid
  const decalTex = canvasTexture(1024, 512, paintDecals);
  const decalMat = new THREE.MeshStandardMaterial({ map: decalTex, transparent: true, depthWrite: false, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 });
  {
    const list = [];
    const put = (g, x, y, z, ry = 0, rx = 0) => { g.rotateX(rx); g.rotateY(ry); g.translate(x, y, z); list.push(g); };
    for (const s of [-1, 1]) {
      const X = s * (HX + 0.0015), ry = s * Math.PI / 2;
      put(decal('num', 0.205, 0.15), X, 0.302, -0.34, ry);
      put(decal('name', 0.24, 0.0743), X, 0.325, -0.07, ry);
      put(decal('spec', 0.24, 0.0514), X, 0.27, -0.07, ry);
      put(decal('warn', 0.056, 0.05), X, 0.125, -0.6, ry);
      put(decal('strip', 0.2, 0.026), X, 0.09, 0.22, ry);
    }
    put(decal('qr', 0.075, 0.075), 0.2, 0.12, HZ + 0.002);
    put(decal('strip', 0.3, 0.03), 0, 0.12, -HZ - 0.002, Math.PI);
    put(decal('nameLt', 0.15, 0.0482), -0.16, 0.12, HZ + 0.002);
    const o = new THREE.Mesh(mergeGeometries(list), decalMat); o.renderOrder = 2; carrier.add(o); list.forEach((g) => g.dispose());
  }

  // ---- the lift: rubber bellows and yellow scissor arms
  const LIFT0 = 0.028, LIFT1 = 0.155;
  let bellows;
  {
    const S = new Sculpt(), n = 5, line = outline(0.3, 0.4, 0.05, 0.05, 4), steps = [];
    for (let i = 0; i < n; i++) { const a = i / n, b = (i + 0.5) / n, c = (i + 1) / n; steps.push([0.03, a, 0, b], [0, b, 0.03, c]); }
    S.add(loft(line, steps), F.rubber);
    bellows = mesh(S, carrier); bellows.position.set(0, TOP + 0.01, -0.02);
  }
  const BAR = 0.44;
  const bars = new THREE.InstancedMesh(new Sculpt().rbox(0.014, 0.024, BAR, 0.006, F.yellow).cyl(0.011, 0.011, 0.022, 12, F.steel, 0, 0, 0, 0, 0, Math.PI / 2).build(), solidInst, 8);
  bars.frustumCulled = false; carrier.add(bars);

  // ================================================= the warehouse deck
  const deck = new THREE.Group(); carrier.add(deck);
  const SLAB = 0.035;                                  // floor surface above the deck origin
  const HXD = 0.49, HZD = 0.63, CH = 0.15;             // half size, cut corners leave room for the e-stops
  const plan = new THREE.Shape([[HXD - CH, -HZD], [HXD, -HZD + CH], [HXD, HZD - CH - 0.03], [HXD - CH - 0.03, HZD], [-HXD + CH + 0.03, HZD], [-HXD, HZD - CH - 0.03], [-HXD, -HZD + CH], [-HXD + CH, -HZD]].map(([x, z]) => new THREE.Vector2(x, z)));
  const R = rng(21);
  const place = new THREE.Group(); place.position.y = SLAB; deck.add(place); // y = 0 is the warehouse floor
  const cloudSource = [];
  {
    const S = new Sculpt();
    // steel tray, like the flanged tray on the real robot, with a concrete edge
    const e = new THREE.ExtrudeGeometry(plan, { depth: SLAB - 0.009, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 });
    e.rotateX(Math.PI / 2); S.add(e, F.steel, 0, -0.005, 0);
    for (const s of [-1, 1]) {
      S.rbox(0.008, 0.056, 0.8, 0.003, F.steel, s * (HXD + 0.008), -0.02, -0.01);
      S.rbox(0.014, 0.004, 0.8, 0.0015, F.steel, s * (HXD + 0.006), 0.008, -0.01);
      for (const z of [-0.4, -0.14, 0.12, 0.38]) S.cyl(0.007, 0.007, 0.012, 8, F.steelDk, s * (HXD + 0.011), -0.022, z, 0, 0, Math.PI / 2);
    }
    // ---- rack: two bays, three shelves, cross-braced frames
    const zF = RACK_Z + 0.082, zB = RACK_Z - 0.082, H = 0.565, V = (x, y, z) => new THREE.Vector3(x, y, z);
    for (const x of [-0.325, 0, 0.325]) {
      for (const z of [zF, zB]) {
        S.rbox(0.017, H, 0.017, 0.003, F.post, x, H / 2, z);
        S.box(0.032, 0.005, 0.032, F.steelDk, x, 0.0025, z);
        if (hi) for (let y = 0.05; y < H - 0.02; y += 0.0235) S.box(0.0185, 0.008, 0.005, F.black, x, y, z);
      }
      for (let i = 0; i < 4; i++) { const y0 = 0.05 + i * 0.125, y1 = y0 + 0.115; S.bar(V(x, y0, i % 2 ? zF : zB), V(x, y1, i % 2 ? zB : zF), 0.006, F.post); S.bar(V(x, y0, zF), V(x, y0, zB), 0.006, F.post); }
    }
    for (const s of [-1, 1]) { S.rbox(0.03, 0.06, 0.2, 0.008, F.yellow, s * 0.345, 0.032, RACK_Z); S.rbox(0.05, 0.06, 0.03, 0.008, F.yellow, s * 0.332, 0.032, zF + 0.012); }
    for (const y of LV) for (const b of [-1, 1]) {
      for (const z of [zF, zB]) { S.rbox(0.304, 0.02, 0.012, 0.003, F.beam, b * 0.1625, y - 0.006, z); for (const e2 of [-1, 1]) S.box(0.008, 0.034, 0.02, F.beam, b * 0.1625 + e2 * 0.148, y - 0.006, z + 0.001); }
      S.box(0.3, 0.004, 0.15, F.steelDk, b * 0.1625, y + 0.004, RACK_Z);
      if (hi) for (let i = 0; i < 9; i++) S.box(0.003, 0.004, 0.156, F.steel, b * 0.1625 - 0.13 + i * 0.0325, y + 0.0065, RACK_Z);
    }
    // ---- stock
    const carton = (x, y, z, s = 1, tint = 1, ry = 0) => {
      S.rbox(CARTON.w * s, CARTON.h, CARTON.d * s, 0.003, F.card, x, y + CARTON.h / 2, z, 0, ry, 0, tint);
      S.box(0.014, CARTON.h + 0.0008, CARTON.d * s + 0.0008, F.tape, x, y + CARTON.h / 2, z, 0, ry, 0, tint);
    };
    const taken = (x, l) => SLOTS.some((q) => Math.abs(q.x - x) < 0.045 && Math.abs(q.y - LV[l] - 0.008) < 0.01);
    LV.forEach((y, l) => { for (const b of [-1, 1]) for (const o of [-0.1, -0.003, 0.094]) {
      const x = b * 0.1625 + o, near = SLOTS.find((q) => Math.abs(q.x - x) < 0.06 && Math.abs(q.y - y - 0.008) < 0.01);
      if (R() > 0.12) { carton(x + (R() - 0.5) * 0.008, y + 0.008, RACK_Z - 0.04, 0.96, 0.8 + R() * 0.3); if (R() > 0.35) carton(x + (R() - 0.5) * 0.01, y + 0.008 + CARTON.h, RACK_Z - 0.038, 0.94, 0.8 + R() * 0.35); }
      if (!near && !taken(x, l)) {
        if (l === 0 && b === -1 && o > 0.05) { S.rbox(0.08, 0.045, 0.07, 0.008, F.blue, x, y + 0.03, RACK_Z + 0.04); S.box(0.066, 0.004, 0.056, F.black, x, y + 0.0525, RACK_Z + 0.04); }
        else { carton(x, y + 0.008, RACK_Z + 0.04, 0.95, 0.85 + R() * 0.3, (R() - 0.5) * 0.08); if (R() > 0.45) carton(x + (R() - 0.5) * 0.012, y + 0.008 + CARTON.h, RACK_Z + 0.036, 0.9, 0.85 + R() * 0.35, (R() - 0.5) * 0.15); }
      }
    } });
    // ground level: pallets with purple drums and stacked cartons
    const pallet = (x, z) => { for (let i = 0; i < 5; i++) S.rbox(0.128, 0.006, 0.021, 0.0015, F.wood, x, 0.024, z - 0.056 + i * 0.028, 0, 0, 0, 0.8 + R() * 0.4); for (const o of [-0.055, 0, 0.055]) S.box(0.014, 0.02, 0.135, F.wood, x + o, 0.011, z, 0, 0, 0, 0.6); };
    for (const x of [-0.24, -0.085, 0.085, 0.24]) pallet(x, RACK_Z);
    for (const x of [-0.24, -0.085]) for (const a of [-0.03, 0.03]) for (const b of [-0.032, 0.032])
      S.lathe([[0, 0], [0.026, 0], [0.027, 0.004], [0.0255, 0.008], [0.0255, 0.03], [0.027, 0.033], [0.0255, 0.036], [0.0255, 0.06], [0.027, 0.064], [0.024, 0.068], [0, 0.066]], hi ? 18 : 10, F.purple, x + a, 0.027, RACK_Z + b);
    for (const [x, n] of [[0.085, 1], [0.24, 1]]) for (let l = 0; l < n; l++) for (const a of [-0.031, 0.031]) for (const b of [-0.034, 0.034]) S.rbox(0.058, 0.055, 0.062, 0.003, F.card, x + a, 0.055 + l * 0.056, RACK_Z + b, 0, 0, 0, 0.8 + R() * 0.35);
    // extinguisher on the end frame
    S.cyl(0.011, 0.011, 0.05, 14, F.red, 0.349, 0.13, zF); S.cyl(0.005, 0.005, 0.012, 8, F.black, 0.349, 0.16, zF); S.box(0.016, 0.004, 0.006, F.black, 0.353, 0.166, zF);
    // ---- crane rails
    S.rbox(0.72, 0.007, 0.012, 0.002, F.steel, 0, 0.0035, CRANE_Z); S.rbox(0.68, 0.012, 0.012, 0.002, F.steelDk, 0, 0.603, CRANE_Z);
    for (const x of [-0.325, 0.325]) S.bar(V(x, 0.56, zF), V(x, 0.603, CRANE_Z), 0.008, F.post);
    // ---- lamp gantry: cantilevered from the rack over the floor
    for (const x of [-0.325, 0.325]) {
      S.rbox(0.014, 0.12, 0.014, 0.003, F.post, x, 0.615, zB); S.bar(V(x, 0.672, zB), V(x, 0.672, 0.3), 0.012, F.post); S.bar(V(x, 0.565, zF), V(x, 0.668, -0.2), 0.008, F.post);
      S.box(0.016, 0.016, 0.004, F.yellow, x, 0.672, 0.302);
    }
    for (const z of [-0.12, LC, 0.25]) { S.rbox(0.66, 0.012, 0.03, 0.004, F.steelDk, 0, 0.664, z); S.rbox(0.6, 0.006, 0.02, 0.002, F.lamp, 0, 0.657, z); }
    // ---- arm cell: plinth, hatch frame
    S.rbox(0.092, ARM.plinth, 0.092, 0.008, { c: 0x8d8e98, r: 0.5, m: 0.2, k: 0.2 }, ARM.x, ARM.plinth / 2, ARM.z);
    for (const s of [-1, 1]) { S.box(0.006, 0.006, 0.1, F.yellow, HATCH.x + s * 0.047, 0.003, HATCH.z); S.box(0.1, 0.006, 0.006, F.yellow, HATCH.x, 0.003, HATCH.z + s * 0.047); }
    S.box(0.088, 0.002, 0.088, F.black, HATCH.x, 0.001, HATCH.z);
    // ---- chargers
    for (const x of [-0.19, 0, 0.19]) { S.rbox(0.09, 0.032, 0.016, 0.004, F.skirt, x, 0.016, 0.613); S.rbox(0.05, 0.006, 0.004, 0.001, F.bot, x, 0.0335, 0.613); S.box(0.03, 0.008, 0.006, { c: 0xd98a4a, r: 0.3, m: 1, k: 0 }, x, 0.014, 0.604); }
    const o = mesh(S, place); cloudSource.push(o.geometry);
  }
  // signs and carton labels
  {
    const list = [];
    const put = (g, x, y, z, ry = 0) => { g.rotateY(ry); g.translate(x, y, z); list.push(g); };
    for (const s of [-1, 1]) put(decal('sign', 0.085, 0.119), s * 0.3365, 0.4, RACK_Z + 0.03, s * Math.PI / 2);
    for (const x of [-0.15, 0.15]) put(decal('strip', 0.3, 0.022), x, -0.02, HZD + 0.0055);
    const o = new THREE.Mesh(mergeGeometries(list), decalMat); o.renderOrder = 2; place.add(o); list.forEach((g) => g.dispose());
  }

  // ---- painted floor. Knows where every robot is, so it can draw their
  // contact shadows, light spill and headlight carpets for free.
  const floorTex = canvasTexture(796, 1024, paintFloor);
  {
    const g = new THREE.ShapeGeometry(plan); g.rotateX(Math.PI / 2);
    const p = g.attributes.position, uv = g.attributes.uv, n = g.attributes.normal, ix = g.index.array;
    for (let i = 0; i < p.count; i++) { uv.setXY(i, (p.getX(i) + 0.49) / 0.98, 1 - (p.getZ(i) + 0.63) / 1.26); n.setXYZ(i, 0, 1, 0); }
    for (let i = 0; i < ix.length; i += 3) { const a = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = a; }
    const m = new THREE.MeshPhysicalMaterial({ map: floorTex, roughness: 0.4, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.2, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uBots, uF, uTime, uGlow });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vXZ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvXZ = position.xz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vXZ; uniform vec4 uBots[6]; uniform float uF, uTime, uGlow[7];
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          float occ = 1.; vec3 spill = vec3(0.);
          for (int i = 0; i < 6; i++) {
            vec2 d = vXZ - uBots[i].xy; vec2 q = vec2(d.x * uBots[i].w - d.y * uBots[i].z, d.x * uBots[i].z + d.y * uBots[i].w); // local: x right, y ahead
            vec2 b = abs(q) - vec2(.062, .083); float sd = length(max(b, 0.)) + min(max(b.x, b.y), 0.) - .016;
            occ *= mix(.12, 1., smoothstep(-.012, .035, sd));
            float ahead = smoothstep(.1, .112, q.y) * smoothstep(.3, .12, q.y) * smoothstep(.075, .06, abs(q.x));
            spill += vec3(.12, .85, .75) * (exp(-max(sd, 0.) * 55.) * .55 + (i < 4 ? ahead * 1.1 : 0.));
          }
          diffuseColor.rgb *= occ;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * (.45 + .95 * vn(vXZ * 14.) * vn(vXZ * 41. + 7.) * 2.);')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += spill * (.12 + .5 * uF) * occ;
          vec2 lp = vec2(vXZ.x * 1.5, (vXZ.y - ${LC.toFixed(3)}) * 1.9);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .93, .82) * exp(-dot(lp, lp) * 3.2) * uGlow[3] * .16;`)
        .replace('#include <opaque_fragment>', CEILING);
    };
    m.customProgramCacheKey = () => 'openamr-floor';
    const o = new THREE.Mesh(g, m); o.position.y = 0.0005; place.add(o);
  }

  // ---- the swarm: four on the loop, two charging
  const swarm = (() => {
    const S = new Sculpt(); robotBody(S, false, hi ? 6 : 3);
    S.rbox(0.72, 0.04, 0.86, 0.01, F.steelDk, 0, TOP + 0.02, -0.02);
    for (const s of [-1, 1]) S.box(0.02, 0.09, 0.8, F.steel, s * 0.33, TOP + 0.065, -0.02);
    const g = S.build(); g.scale(BOT_S, BOT_S, BOT_S);
    const o = new THREE.InstancedMesh(g, solidInst, 6); o.frustumCulled = false; place.add(o); return o;
  })();
  // ---- the four cartons on the move
  const cartons = (() => {
    const S = new Sculpt();
    S.rbox(CARTON.w, CARTON.h, CARTON.d, 0.004, { ...F.card, c: 0xe0a55c }, 0, CARTON.h / 2, 0);
    S.box(0.015, CARTON.h + 0.0008, CARTON.d + 0.0008, F.tape, 0, CARTON.h / 2, 0);
    S.box(0.03, 0.02, 0.0004, F.paper, 0.016, CARTON.h * 0.55, CARTON.d / 2 + 0.0004); S.box(0.03, 0.02, 0.0004, F.paper, -0.016, CARTON.h * 0.55, -CARTON.d / 2 - 0.0004);
    const o = new THREE.InstancedMesh(S.build(), solidInst, 4); o.frustumCulled = false; place.add(o); return o;
  })();

  // ---- stacker crane
  const crane = new THREE.Group(); crane.position.z = CRANE_Z; place.add(crane);
  const carriage = new THREE.Group(); crane.add(carriage);
  const fork = new THREE.Group(); carriage.add(fork);
  {
    const S = new Sculpt();
    for (const s of [-1, 1]) { S.rbox(0.012, 0.59, 0.02, 0.003, F.yellow, s * 0.052, 0.306, 0); S.box(0.004, 0.56, 0.006, F.steel, s * 0.0445, 0.306, 0); }
    S.rbox(0.13, 0.022, 0.034, 0.005, F.skirt, 0, 0.018, 0); S.rbox(0.13, 0.014, 0.026, 0.004, F.skirt, 0, 0.592, 0);
    S.cyl(0.013, 0.013, 0.03, 14, F.steelDk, 0.072, 0.03, 0, Math.PI / 2);
    mesh(S, crane);
    S.rbox(0.084, 0.01, 0.03, 0.003, F.skirt, 0, -0.012, 0); for (const s of [-1, 1]) S.rbox(0.008, 0.045, 0.028, 0.003, F.yellow, s * 0.041, 0.008, 0); S.rbox(0.012, 0.006, 0.004, 0.001, F.bot, 0.03, -0.012, 0.0165);
    mesh(S, carriage);
    for (const s of [-1, 1]) S.rbox(0.01, 0.006, 0.086, 0.002, F.steel, s * 0.02, -0.0035, 0);
    mesh(S, fork);
  }
  // ---- cobot arm
  const armYaw = new THREE.Group(); armYaw.position.set(ARM.x, 0, ARM.z); place.add(armYaw);
  const upper = new THREE.Group(), fore = new THREE.Group(), tool = new THREE.Group(); armYaw.add(upper, fore, tool);
  {
    const n = hi ? 20 : 12, S = new Sculpt(), JO = 0.022;
    const joint = (x, y, z, r, w) => { S.cyl(r, r, w, n, F.visor, x, y, z, Math.PI / 2); S.lathe([[0, 0.008], [r * 0.7, 0.007], [r * 0.95, 0.003], [r * 0.95, 0]], n, F.cap, x, y, z + w / 2, Math.PI / 2); };
    S.lathe([[0.034, 0], [0.034, 0.008], [0.026, 0.02], [0.024, 0.035], [0, 0.035]], n, F.steel, 0, ARM.plinth, 0);
    S.cyl(0.024, 0.024, 0.035, n, F.visor, 0, ARM.shoulder - 0.018, 0);
    S.lathe([[0.024, 0], [0.024, 0.008], [0.018, 0.014], [0, 0.0145]], n, F.cap, 0, ARM.shoulder + 0.002, 0);
    joint(0, ARM.shoulder, 0.02, 0.021, 0.026);
    mesh(S, armYaw);
    // links run along +x from their joint
    const link = (L, r) => S.cyl(r, r, L - 0.02, n, F.steel, L / 2, 0, 0, 0, 0, Math.PI / 2);
    link(ARM.up, 0.0145); S.cyl(0.018, 0.018, 0.024, n, F.visor, 0.012, 0, 0, 0, 0, Math.PI / 2); joint(ARM.up, 0, 0, 0.0185, 0.03);
    mesh(S, upper);
    link(ARM.fore, 0.0115); joint(ARM.fore, 0, 0, 0.0145, 0.026);
    mesh(S, fore);
    S.cyl(0.0115, 0.0115, 0.026, n, F.visor, 0, -0.012, 0); S.cyl(0.012, 0.012, 0.006, n, F.cap, 0, -0.026, 0);
    S.rbox(0.056, 0.007, 0.056, 0.002, F.steelDk, 0, -0.034, 0); S.rbox(0.03, 0.004, 0.004, 0.001, F.bot, 0, -0.034, 0.029);
    for (const a of [-1, 1]) for (const b of [-1, 1]) S.cyl(0.005, 0.0085, 0.014, 10, F.rubber, a * 0.02, -0.045, b * 0.02);
    mesh(S, tool);
    upper.position.set(0, ARM.shoulder, JO * 1.5); fore.position.z = 0.006;
  }

  // ================================================= light
  const teal = new THREE.Color(TEAL);
  // under and in front of the big robot: contact shadow, underglow, the teal
  // headlight carpet it throws on the floor. Grown in the shader so the
  // piece still measures as its real footprint.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { uF, uTime, uC: { value: teal }, fogNear: { value: 1 }, fogFar: { value: 50 }, fogColor: { value: new THREE.Color() } }, fog: true,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `varying vec2 q;
${FOG_V} void main(){ q = position.xz * vec2(3.2, 3.6) + vec2(0., .3); vec4 mvPosition = modelViewMatrix * vec4(q.x, 0., q.y, 1.); gl_Position = projectionMatrix * mvPosition; \n#include <fog_vertex>\n }`,
    fragmentShader: `varying vec2 q; uniform float uF, uTime; uniform vec3 uC;
${FOG_F}
      float box(vec2 p, vec2 b, float r){ vec2 d = abs(p) - b + r; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r; }
      void main(){
        float d = box(q, vec2(.56, .71), .16);
        float sh = 1. - smoothstep(-.12, .22, d); sh = sh * sh * .92;
        float under = exp(-max(d, 0.) * 13.) * smoothstep(-.06, .01, d) * (.04 + .16 * uF);
        float reach = mix(.02, .7, uF), a = q.y - .74;
        float car = smoothstep(0., .02, a) * smoothstep(reach, reach * .15, a) * smoothstep(.43, .4, abs(q.x));
        float chev = .72 + .5 * smoothstep(.42, .5, abs(fract((a - abs(q.x) * .45) * 6. - uTime * .8) - .5) + .02);
        car *= chev * uF * .2;
        float edge = 1. - smoothstep(1.2, 1.6, length(q - vec2(0., .3)));
        vec3 c = uC * (under + car) * edge; 
        float fg = 1. - smoothstep(fogNear, fogFar, vFogDepth);
        gl_FragColor = vec4(c, 1.);
${TAIL} gl_FragColor = vec4(gl_FragColor.rgb * fg, sh * fg);
      }`,
  }));
  ground.position.y = 0.004; ground.renderOrder = 1; ground.frustumCulled = false; root.add(ground);

  // light spilling off the strips on to the body (stands in for bloom on phones)
  {
    const lines = [], full = outline(HX, HZ, RF, RR, 8), fr = outline(HX, HZ, RF, RR, 8, 0.06, true);
    lines.push(loft(full, [[-0.006, 0.355, -0.006, 0.4125, 0, 0], [-0.006, 0.4125, -0.006, 0.45, 0, 0]]));
    lines.push(loft(fr, [[-0.004, 0.15, -0.004, 0.208, 0, 0]]));
    const g = mergeGeometries(lines); lines.forEach((l) => l.dispose());
    const o = new THREE.Mesh(g, additive({ uF, uC: { value: teal } },
      'varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      `varying vec2 v; uniform float uF; uniform vec3 uC; void main(){ float c = v.y > .3 ? .4125 : .208; float w = v.y > c ? .037 : .057; float a = max(0., 1. - abs(v.y - c) / w); gl_FragColor = vec4(uC * a * a * (.04 + .24 * uF) * ${hi ? '.4' : '1.'}, 1.); }`));
    o.renderOrder = 3; carrier.add(o);
  }
  // the lidar plane leaving the slot
  const fan = new THREE.Mesh(new THREE.RingGeometry(0.004, 0.14, hi ? 96 : 48, 1).rotateX(-Math.PI / 2), additive({ uF, uTime },
    'varying vec2 q; void main(){ vec3 p = position; p.xz *= 8.75; q = p.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }',
    `varying vec2 q; uniform float uF, uTime; void main(){ float r = length(q), a = atan(q.x, q.y);
      float in_ = smoothstep(2.15, 1.95, abs(a)); float s = fract((a - uTime * 2.4) / 6.2831853); float beam = exp(-(1. - s) * 22.) * smoothstep(1., .955, s);
      float fade = smoothstep(1.2, .1, r);
      gl_FragColor = vec4(vec3(.2, 1., .86) * in_ * fade * uF * beam * .26, 1.); }`));
  fan.position.set(0, 0.031, 0); fan.frustumCulled = false; fan.renderOrder = 3; puck.add(fan);

  // ---- what the robots see: a lidar point cloud over the stock
  const cloud = (() => {
    const src = cloudSource[0], pos = src.attributes.position, ix = src.index.array, n = hi ? 5200 : 1500, out = new Float32Array(n * 3), cum = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(); let t = 0;
    for (let i = 0; i < ix.length; i += 3) {
      a.fromBufferAttribute(pos, ix[i]); b.fromBufferAttribute(pos, ix[i + 1]); c.fromBufferAttribute(pos, ix[i + 2]);
      const y = (a.y + b.y + c.y) / 3; const area = b.sub(a).cross(c.sub(a)).length();
      cum.push(t += y > 0.012 && y < 0.6 && Math.min(a.z, 9) < -0.3 ? Math.min(area, 0.004) : 0);
    }
    const r2 = rng(5);
    for (let k = 0; k < n; k++) {
      const x = r2() * t; let lo = 0, hi2 = cum.length - 1; while (lo < hi2) { const m = (lo + hi2) >> 1; cum[m] < x ? (lo = m + 1) : (hi2 = m); }
      a.fromBufferAttribute(pos, ix[lo * 3]); b.fromBufferAttribute(pos, ix[lo * 3 + 1]); c.fromBufferAttribute(pos, ix[lo * 3 + 2]);
      let u = r2(), v = r2(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      for (const [j, key] of ['x', 'y', 'z'].entries()) out[k * 3 + j] = a[key] + (b[key] - a[key]) * u + (c[key] - a[key]) * v;
      out[k * 3 + 1] = Math.round(out[k * 3 + 1] / 0.012) * 0.012; // scan lines
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    const uPx = { value: 1 };
    const o = new THREE.Points(g, additive({ uF, uTime, uPx },
      `uniform float uTime, uF, uPx; varying float a; void main(){ float an = atan(position.x, position.z - .1); float s = fract((an - uTime * .9) / 6.2831853);
        a = exp(-(1. - s) * 5.) + .04; vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv; gl_Position.z -= .0006 * gl_Position.w; gl_PointSize = uPx * (1. + a * .8) / -mv.z; }`,
      'uniform float uF; varying float a; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vec3(.25, 1., .88) * a * uF * smoothstep(.5, .2, d), 1.); }'));
    const v2 = new THREE.Vector2();
    o.onBeforeRender = (r, _s2, cam) => { r.getDrawingBufferSize(v2); uPx.value = v2.y * 0.0027 * cam.projectionMatrix.elements[5]; };
    o.renderOrder = 4; place.add(o); return o;
  })();

  // ---- routes on the floor and robot-to-robot links in the air
  const uHead = { value: new Float32Array(4) };
  {
    const n = 200, pos = [], uv = [], ix = [], a = {}, b = {};
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * 4; PATH.at(s, a); PATH.at(s + 0.01, b); const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      for (const w of [-1, 1]) { pos.push(a.x - dz / l * 0.022 * w, 0.0022, a.z + dx / l * 0.022 * w); uv.push(s, w); }
      if (i < n) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix);
    const o = new THREE.Mesh(g, additive({ uF, uTime, uHead },
      'varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      `varying vec2 v; uniform float uF, uTime, uHead[4]; void main(){ float a = 0.; for (int i = 0; i < 4; i++) { float d = mod(v.x - uHead[i], 4.); a = max(a, smoothstep(.95, .2, d) * smoothstep(.1, .2, d)); }
        float c = abs(fract((v.x - abs(v.y) * -.07) * 9. - uTime * 1.3) - .5); float ch = smoothstep(.2, .26, c);
        gl_FragColor = vec4(vec3(.2, 1., .86) * a * uF * (ch * .75 + .08) * smoothstep(1., .8, abs(v.y)), 1.); }`));
    o.renderOrder = 3; place.add(o);
  }
  {
    const n = hi ? 24 : 14, pos = [], ix = [];
    for (let l = 0; l < 4; l++) for (let i = 0; i <= n; i++) { const k = pos.length / 3; pos.push(i / n, -1, l, i / n, 1, l); if (i < n) ix.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3)); g.setAttribute('aL', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix);
    const o = new THREE.Mesh(g, additive({ uF, uTime, uBots },
      `attribute vec3 aL; uniform vec4 uBots[6]; varying vec3 v;
       vec3 P(float t, vec2 a, vec2 b){ return vec3(mix(a, b, t), 0.).xzy + vec3(0., .1 + .16 * 4. * t * (1. - t), 0.); }
       void main(){ int i = int(aL.z + .5); vec2 a = uBots[i].xy, b = uBots[i == 3 ? 0 : i + 1].xy; v = aL;
         vec4 p = modelViewMatrix * vec4(P(aL.x, a, b), 1.), q = modelViewMatrix * vec4(P(aL.x + .02, a, b), 1.); vec2 d = normalize(q.xy - p.xy + 1e-5); p.xy += vec2(-d.y, d.x) * aL.y * .0065; gl_Position = projectionMatrix * p; }`,
      `varying vec3 v; uniform float uF, uTime; void main(){ float e = smoothstep(1., 0., abs(v.y)); float t = fract(v.x - uTime * .7 + v.z * .27), u = fract(1. - v.x - uTime * .55 + v.z * .41);
        float a = .16 + 1.3 * smoothstep(.9, 1., t) + 1.0 * smoothstep(.92, 1., u); gl_FragColor = vec4(vec3(.3, 1., .88) * a * e * uF * smoothstep(0., .08, v.x) * smoothstep(1., .92, v.x), 1.); }`));
    o.frustumCulled = false; o.renderOrder = 5; place.add(o);
  }

  // ================================================= motion
  const bot = { x: 0, z: 0 }, bot2 = { x: 0, z: 0 }, A = [0, 0, 0], K = [0, 0, 0], mat = new THREE.Matrix4(), q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3(), e = new THREE.Euler();
  const heads = [0, 0, 0, 0];
  const setBot = (i, x, z, yaw) => { uBots.value[i].set(x, z, Math.sin(yaw), Math.cos(yaw)); mat.compose(v.set(x, 0, z), q.setFromAxisAngle(UP, yaw), one); swarm.setMatrixAt(i, mat); };
  setBot(4, -0.19, 0.493, 0); setBot(5, 0.19, 0.493, 0);

  function pose(clock) {
    const T = ((clock / STEP) % STEPS + STEPS) % STEPS, n = Math.floor(T), u = T - n;
    for (let j = 0; j < 4; j++) {
      // each robot waits a beat for the one ahead, so the move ripples round
      const st = (j + n) % 4, d = [0.03, 0, 0.075, 0.05][st];
      const s = st - 1 + smooth((u - d) / 0.29);
      heads[j] = s; uHead.value[j] = ((s % 4) + 4) % 4;
      PATH.at(s - 0.05, bot); PATH.at(s + 0.05, bot2);
      const yaw = Math.atan2(bot2.x - bot.x, bot2.z - bot.z);
      PATH.at(s, bot); setBot(j, bot.x, bot.z, yaw);
    }
    swarm.instanceMatrix.needsUpdate = true;

    armTrack(T, A);
    const [phi, reach, y] = A;
    armYaw.rotation.y = -phi;
    const wy = y + ARM.wrist - ARM.shoulder, D = Math.min(Math.hypot(reach, wy), ARM.up + ARM.fore - 1e-4), base = Math.atan2(wy, reach);
    const a1 = base + Math.acos((ARM.up ** 2 + D * D - ARM.fore ** 2) / (2 * ARM.up * D));
    const ex = Math.cos(a1) * ARM.up, ey = Math.sin(a1) * ARM.up;
    upper.rotation.z = a1; fore.position.set(ex, ARM.shoulder + ey, 0.006); fore.rotation.z = Math.atan2(wy - ey, reach - ex);
    tool.position.set(reach, y + ARM.wrist, 0.006); tool.rotation.y = phi;

    craneTrack(T, K);
    crane.position.x = K[0]; carriage.position.y = K[1]; fork.position.z = K[2] * (K[2] > 0 ? LOOP.z0 - CRANE_Z : CRANE_Z - RACK_Z - 0.04);

    for (let k = 0; k < 4; k++) {
      const t = (T - k + STEPS) % STEPS, j = (4 - k) % 4; let yaw = 0, vis = 1;
      const onBot = () => { const b = uBots.value[j]; v.set(b.x, BOT_TOP, b.y); yaw = Math.atan2(b.z, b.w); };
      const onArm = () => { v.set(ARM.x + Math.cos(phi) * reach, y - CARTON.h, ARM.z + Math.sin(phi) * reach); };
      const onCrane = () => { v.set(K[0], K[1], CRANE_Z + fork.position.z); };
      if (t < 0.355) { v.set(HATCH.x, lerp(-CARTON.h - 0.012, 0.004, span(t, 0.02, 0.2)), HATCH.z); vis = t > 0.02; }
      else if (t < 0.78) onArm();
      else if (t < 1.5) onBot();
      else if (t < 1.925) onCrane();
      else if (t < 5.325) v.set(SLOTS[k].x, SLOTS[k].y, RACK_Z + 0.04);
      else if (t < 5.75) onCrane();
      else if (t < 8.5) onBot();
      else if (t < 8.9) onArm();
      else { v.set(HATCH.x, lerp(0.004, -CARTON.h - 0.012, span(t, 8.98, 9.14)), HATCH.z); vis = t < 9.14; }
      mat.compose(v, q.setFromAxisAngle(UP, yaw), vis ? one : v2zero); cartons.setMatrixAt(k, mat);
    }
    cartons.instanceMatrix.needsUpdate = true;
  }
  const v2zero = new THREE.Vector3(1e-5, 1e-5, 1e-5);

  function setLift(h) {
    bellows.scale.y = h; deck.position.y = TOP + 0.01 + h + SLAB - 0.005;
    place.position.y = 0;
    const th = Math.asin(Math.min(0.9, (h - 0.012) / BAR)), cy = TOP + 0.02 + h / 2; let i = 0;
    for (const x of [-0.34, 0.34]) for (const z of [-0.24, 0.2]) for (const s of [-1, 1]) {
      mat.compose(v.set(x + s * 0.008, cy, z), q.setFromEuler(e.set(s * th, 0, 0)), one); bars.setMatrixAt(i++, mat);
    }
    bars.instanceMatrix.needsUpdate = true;
  }

  let clock = STEP * 0.6, last = null;
  function update(time, focus = 0, { dt, reducedMotion } = {}) {
    const step = dt ?? (last === null ? 0 : Math.min(0.1, Math.max(0, time - last))); last = time;
    const f = smooth(focus);
    if (reducedMotion) clock = STEP * 2.6; else clock += step * lerp(0.5, 1, f);
    const t = reducedMotion ? 1.2 : time;
    uTime.value = t; uF.value = f;
    pose(clock);
    setLift(lerp(LIFT0, LIFT1, span(f, 0.1, 0.9)));
    const g = uGlow.value, blink = reducedMotion ? 1 : 1 - Math.exp(-(((t % 5.3) - 5.1) ** 2) * 900);
    g[GLOW.strip] = lerp(0.45, 1.55, f);
    g[GLOW.bot] = lerp(0.4, 1.5, f);
    g[GLOW.lamp] = lerp(0.35, 1.8, span(f, 0.2, 0.8));
    g[GLOW.eye] = lerp(0.4, 1.45, f) * blink;
    g[GLOW.laser] = lerp(0.5, 3, f);
    puckHead.rotation.y = t * lerp(2, 9, 0);
    cloud.visible = fan.visible = f > 0.01;
  }
  group.traverse((o) => { if (o.material?.transparent) o.userData.noShadow = true; });
  update(0, 0);
  return { group, update, dispose() { swarm.dispose(); cartons.dispose(); bars.dispose(); disposeTree(group); group.clear(); } };
}

export default createObject;
