// covered.js: the Covered Cams piece, "The sleeping eye".
//
// A slice cut out of a truck cab at dusk. Inside, an oversized cab camera has
// been taped shut and somebody drew a closed eye on the tape. When you arrive,
// the tape peels off, the real eye opens (there is a driver in the pupil),
// looks round, then reads along the safety sheet on the dash, where the tiles
// that changed flip over. Outside, the slice is the face of the truck.
//
// createObject(theme) -> { group, update(time, focusAmount, {reducedMotion}), dispose() }
//
// How it stays cheap (about ten draw calls):
// - Every rigid part is one merged mesh. Colour is a vertex colour, and
//   roughness / metalness / glow travel in a second attribute (aFin).
// - The highway, the eye, the sheet and the halos are small shaders on simple
//   shapes. No textures are loaded; the tape's drawing is a canvas.
// - The tape is bent on the CPU, and only on frames where it moves.

import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';

const TAU = Math.PI * 2;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };
const lerp = (a, b, t) => a + (b - a) * t;
const span = (f, a, b) => smooth((f - a) / (b - a));

// Petrol paint, cream tape, amber lamps, a sunset. sRGB hex.
const PAL = {
  paint: 0x3a040d, paintDark: 0x1c0308, chrome: 0xc4c7cd, gun: 0x4a4b52,
  dash: 0x131113, stitch: 0xc81e34,
  body: 0x24262c, bodyFace: 0x31343c, black: 0x08090b, steel: 0x8d939c,
  amber: 0xff3a1c, lamp: 0xffe6d2, red: 0xff1430, green: 0xdfe9ff, orange: 0xe0142c,
};
// a linear-light GLSL vec3 from an sRGB hex, so shaders can use the palette
const v3 = (hex, k = 1) => {
  const c = new THREE.Color(hex);
  return `vec3(${(c.r * k).toFixed(4)},${(c.g * k).toFixed(4)},${(c.b * k).toFixed(4)})`;
};

// Glow channels for aFin.w. CAM is not a lamp: it marks parts that sit in
// front of the windscreen and catch the sunset on their edges.
const CH = { NONE: 0, MARKER: 1, HEAD: 2, RING: 3, CAM: 4 };

// Where things are, in piece units (y up, viewer on +z).
const LENS = { x: 0, y: 1.04, z: 0.36 };   // centre of the barrel, on the camera's face
const TILT = -0.17;                         // it hangs looking up at you a little
const EYE_R = 0.232;
const SHEET = { cols: 10, rows: 3, dx: 0.131, dy: 0.148, w: 0.117, h: 0.132 };
const PANE = { y0: 0.5, y1: 1.52, w0: 0.675, w1: 0.6, lean: 0.07, z: -0.17 };
const paneZ = (y) => PANE.z + (y - PANE.y0) * PANE.lean;

// ---------------------------------------------------------------- geometry
// Collects parts, each with a finish, and merges them into one geometry.
class Parts {
  constructor() { this.list = []; }
  add(geo, color, rough, metal, m = null, glow = 0, ch = CH.NONE) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (m) g.applyMatrix4(m);
    if (this.xf) g.applyMatrix4(this.xf);
    const n = g.attributes.position.count, c = new THREE.Color(color);
    const col = new Float32Array(n * 3), fin = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); fin.set([rough, metal, glow, ch], i * 4); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aFin', new THREE.BufferAttribute(fin, 4));
    this.list.push(g);
    return g;
  }
  merge() { const g = mergeGeometries(this.list, false); this.list.forEach((x) => x.dispose()); this.list = []; return g; }
}
const _e = new THREE.Euler(), _q = new THREE.Quaternion();
const at = (x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)).clone(),
  typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s));

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rbox = (w, h, d, r, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
const cyl = (r0, r1, h, seg = 20) => new THREE.CylinderGeometry(r0, r1, h, seg);
const FLAT = Math.PI / 2; // a cylinder turned to point at the viewer

// A closed path through points, each corner rounded by r.
function roundedPath(P, pts, r) {
  const n = pts.length, v = pts.map((p) => new THREE.Vector2(p[0], p[1]));
  for (let i = 0; i < n; i++) {
    const a = v[(i + n - 1) % n], b = v[i], c = v[(i + 1) % n];
    const p = b.clone().add(a.clone().sub(b).setLength(r)), q = b.clone().add(c.clone().sub(b).setLength(r));
    if (i) P.lineTo(p.x, p.y); else P.moveTo(p.x, p.y);
    P.quadraticCurveTo(b.x, b.y, q.x, q.y);
  }
  P.closePath();
  return P;
}
function extrude(shape, depth, bevel, bevelSeg = 3, curveSeg = 6) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: bevelSeg, curveSegments: curveSeg });
  g.translate(0, 0, -depth / 2);
  if (bevel <= 0) return g;
  const c = toCreasedNormals(g, 0.7); // round corners shade round, real edges stay crisp
  if (c !== g) g.dispose();
  return c;
}
const lathe = (pts, seg) => { // profile in (radius, z toward the viewer)
  const g = new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg);
  g.rotateX(FLAT);
  return g;
};
// Lean a geometry with the windscreen.
function lean(g) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + (p.getY(i) - PANE.y0) * PANE.lean);
  return g; // the lean is a few degrees, so the normals still hold
}

// The sheet lies on the sloping front of the dash.
const SLOPE = { top: [0.16, 0.475], bot: [0.575, 0.115] }; // [z, y]
const slopeAngle = Math.atan2(SLOPE.top[1] - SLOPE.bot[1], SLOPE.bot[0] - SLOPE.top[0]);
const sheetMatrix = at(0, (SLOPE.top[1] + SLOPE.bot[1]) / 2, (SLOPE.top[0] + SLOPE.bot[0]) / 2, -(Math.PI / 2 - slopeAngle), 0, 0);
const cellX = (c) => (c - (SHEET.cols - 1) / 2) * SHEET.dx;
const cellY = (r) => ((SHEET.rows - 1) / 2 - r) * SHEET.dy;

// Turns camera parts about the middle of the body.
const tiltMatrix = () => at(0, LENS.y, LENS.z - 0.1, TILT).multiply(at(0, -LENS.y, -(LENS.z - 0.1)));

function buildCab(low) {
  const fine = low ? 6 : 14, bev = low ? 3 : 6;
  const P = new Parts();

  // --- windscreen frame: pillars and header, one leaning ring of paint
  const ring = roundedPath(new THREE.Shape(), [[-0.785, 0.34], [0.785, 0.34], [0.7, 1.65], [-0.7, 1.65]], 0.13);
  ring.holes.push(roundedPath(new THREE.Path(), [[-PANE.w0, PANE.y0], [-PANE.w1, PANE.y1], [PANE.w1, PANE.y1], [PANE.w0, PANE.y0]], 0.09));
  P.add(lean(extrude(ring, 0.1, 0.028, bev, fine)), PAL.paint, 0.3, 0.25, at(0, 0, PANE.z));
  // rubber gasket round the glass
  const gasket = roundedPath(new THREE.Shape(), [[-PANE.w0 - 0.004, PANE.y0 - 0.004], [PANE.w0 + 0.004, PANE.y0 - 0.004], [PANE.w1 + 0.004, PANE.y1 + 0.004], [-PANE.w1 - 0.004, PANE.y1 + 0.004]], 0.09);
  gasket.holes.push(roundedPath(new THREE.Path(), [[-PANE.w0 + 0.018, PANE.y0 + 0.018], [-PANE.w1 + 0.018, PANE.y1 - 0.018], [PANE.w1 - 0.018, PANE.y1 - 0.018], [PANE.w0 - 0.018, PANE.y0 + 0.018]], 0.08));
  P.add(lean(extrude(gasket, 0.07, 0)), PAL.black, 0.7, 0, at(0, 0, PANE.z));

  // --- sun visor over the glass outside, and five amber cab lamps on the roof
  P.add(rbox(1.3, 0.035, 0.2, 0.016), PAL.paintDark, 0.62, 0.1, at(0, 1.55, -0.27, -0.32));
  for (let i = 0; i < 5; i++) {
    const x = [-0.52, -0.13, 0, 0.13, 0.52][i];
    P.add(rbox(0.105, 0.022, 0.1, 0.01, 1), PAL.chrome, 0.2, 0.9, at(x, 1.658, -0.09));
    P.add(new THREE.SphereGeometry(0.042, 14, 7, 0, TAU, 0, Math.PI / 2), PAL.amber, 0.25, 0, at(x, 1.666, -0.09, 0, 0, 0, [1, 1.1, 1]), 1, CH.MARKER);
  }

  // --- dash: one leather-dark wedge with the sheet let into its slope
  const dash = roundedPath(new THREE.Shape(), [[-0.6, 0.0], [-0.6, 0.0933], [-0.131, 0.5], [0.16, 0.5], [0.16, 0]], 0.03);
  const dg = extrude(dash, 1.44, 0.03, 3, 3); dg.rotateY(FLAT); // shape x becomes -z
  P.add(dg, PAL.dash, 0.62, 0);
  // tray round the tiles, with a stitched edge
  const S = (m) => sheetMatrix.clone().multiply(m);
  const tw = SHEET.cols * SHEET.dx + 0.03, th = SHEET.rows * SHEET.dy + 0.03;
  const tray = roundedPath(new THREE.Shape(), [[-tw / 2 - 0.022, -th / 2 - 0.022], [tw / 2 + 0.022, -th / 2 - 0.022], [tw / 2 + 0.022, th / 2 + 0.022], [-tw / 2 - 0.022, th / 2 + 0.022]], 0.035);
  tray.holes.push(roundedPath(new THREE.Path(), [[-tw / 2, -th / 2], [-tw / 2, th / 2], [tw / 2, th / 2], [tw / 2, -th / 2]], 0.02));
  P.add(extrude(tray, 0.03, 0.008, 2, 4), PAL.gun, 0.38, 0.9, S(at(0, 0, 0.012)));
  P.add(new THREE.PlaneGeometry(tw, th), PAL.black, 0.8, 0, S(at(0, 0, 0.006)));
  for (const z of [0.085, 0.102]) for (let i = 0; i < 40; i++) P.add(box(0.022, 0.005, 0.005), PAL.stitch, 0.7, 0, at((i - 19.5) * 0.034, 0.5015, z));
  // defrost vents under the glass
  for (const s of [-1, 1]) {
    P.add(rbox(0.46, 0.014, 0.07, 0.006, 1), PAL.black, 0.5, 0.2, at(s * 0.36, 0.503, -0.03));
    for (let i = 0; i < 12; i++) P.add(box(0.006, 0.012, 0.056), PAL.gun, 0.5, 0.6, at(s * 0.36 + (i - 5.5) * 0.036, 0.508, -0.03, 0, 0, 0.5));
  }
  // rocker switches on the front lip, one of them on
  for (let i = 0; i < 6; i++) {
    const x = 0.28 + i * 0.072;
    P.add(rbox(0.054, 0.05, 0.02, 0.008, 1), PAL.black, 0.35, 0.1, at(x, 0.052, 0.602, i % 3 === 1 ? -0.25 : 0.2));
    P.add(box(0.022, 0.005, 0.004), i === 1 ? PAL.red : 0x55565c, 0.5, 0, at(x, 0.066, 0.613), i === 1 ? 2.2 : 0);
  }
  P.add(rbox(0.3, 0.06, 0.02, 0.01, 2), PAL.gun, 0.35, 0.9, at(-0.45, 0.052, 0.6));

  // west coast mirrors, the giveaway silhouette of a big truck
  for (const s of [-1, 1]) {
    P.add(rbox(0.13, 0.46, 0.07, 0.03, 3), PAL.paint, 0.28, 0.2, at(s * 0.88, 1.12, -0.2, 0, -s * 0.22));
    P.add(rbox(0.106, 0.29, 0.01, 0.02, 2), PAL.chrome, 0.06, 1, at(s * 0.872, 1.19, -0.162, 0, -s * 0.22));
    P.add(rbox(0.106, 0.105, 0.01, 0.02, 2), PAL.chrome, 0.06, 1, at(s * 0.872, 0.965, -0.162, 0, -s * 0.22));
    for (const y of [0.96, 1.3]) P.add(cyl(0.012, 0.012, 0.17, 10), PAL.gun, 0.3, 0.9, at(s * 0.79, y, -0.2, 0, 0, FLAT));
  }

  // --- outside: the truck's face
  P.add(rbox(1.56, 0.42, 0.2, 0.06, 3), PAL.paint, 0.3, 0.25, at(0, 0.31, -0.27));
  P.add(rbox(1.6, 0.13, 0.2, 0.045, 2), PAL.chrome, 0.34, 0.95, at(0, 0.075, -0.33));
  P.add(rbox(0.74, 0.31, 0.05, 0.05, 2), PAL.chrome, 0.22, 0.95, at(0, 0.33, -0.365));
  P.add(rbox(0.68, 0.25, 0.05, 0.035, 2), PAL.black, 0.6, 0, at(0, 0.33, -0.372));
  for (let i = 0; i < 5; i++) P.add(rbox(0.66, 0.018, 0.03, 0.008, 1), PAL.chrome, 0.2, 0.95, at(0, 0.235 + i * 0.047, -0.395));
  for (const s of [-1, 1]) {
    P.add(cyl(0.105, 0.105, 0.05, 28), PAL.chrome, 0.2, 0.95, at(s * 0.57, 0.33, -0.375, FLAT));
    P.add(new THREE.SphereGeometry(0.088, 20, 8, 0, TAU, 0, Math.PI / 2), PAL.lamp, 0.15, 0, at(s * 0.57, 0.33, -0.395, -FLAT, 0, 0, [1, 0.35, 1]), 1, CH.HEAD);
    // wipers, parked
    P.add(box(0.44, 0.012, 0.012), PAL.black, 0.5, 0.2, at(s * 0.3, 0.6, paneZ(0.6) - 0.07, 0, 0, 0.16));
    P.add(box(0.012, 0.13, 0.012), PAL.black, 0.5, 0.2, at(s * 0.24, 0.545, paneZ(0.55) - 0.075, 0, 0, -0.5 * s));
  }

  // the road-facing lens, seen from outside through the glass
  P.add(cyl(0.05, 0.056, 0.03, 28), PAL.black, 0.35, 0.5, at(0, 1.42, paneZ(1.42) - 0.012, FLAT));
  P.add(new THREE.TorusGeometry(0.04, 0.005, 8, 28), PAL.orange, 0.3, 0.5, at(0, 1.42, paneZ(1.42) - 0.03));
  P.add(new THREE.SphereGeometry(0.036, 18, 8, 0, TAU, 0, Math.PI / 2), 0x120408, 0.05, 0.2, at(0, 1.42, paneZ(1.42) - 0.026, -FLAT, 0, 0, [1, 0.4, 1]));

  // --- the camera: bracket and cable
  const cz = LENS.z;
  P.add(rbox(0.26, 0.09, 0.03, 0.014), PAL.body, 0.4, 0.3, at(0, 1.45, paneZ(1.45) + 0.03));
  P.add(cyl(0.032, 0.032, 0.27, 14), PAL.steel, 0.25, 0.9, at(0, 1.43, 0.02, FLAT), 0, CH.CAM);
  P.add(cyl(0.036, 0.05, 0.1, 16), PAL.steel, 0.25, 0.9, at(0, 1.4, 0.15), 0, CH.CAM);
  P.add(new THREE.SphereGeometry(0.047, 16, 10), PAL.steel, 0.2, 0.9, at(0, 1.435, 0.15), 0, CH.CAM);
  const cable = new THREE.CatmullRomCurve3([[0.24, 1.33, 0.13], [0.27, 1.45, 0.12], [0.38, 1.49, 0.05], [0.47, 1.46, -0.01], [0.52, 1.56, -0.03]].map((p) => new THREE.Vector3(...p)));
  P.add(new THREE.TubeGeometry(cable, 24, 0.011, 7), PAL.black, 0.5, 0, null, 0, CH.CAM);

  P.xf = tiltMatrix();
  // body: a chunky soft square, a face plate, and small honest details
  const sq = (h, w, r) => roundedPath(new THREE.Shape(), [[-w, -h], [w, -h], [w, h], [-w, h]], r);
  P.add(extrude(sq(0.33, 0.39, 0.19), 0.15, 0.05, bev, fine), PAL.body, 0.42, 0.25, at(0, LENS.y, cz - 0.125), 0, CH.CAM);
  P.add(extrude(sq(0.293, 0.353, 0.165), 0.012, 0.007, 2, fine), PAL.bodyFace, 0.55, 0.1, at(0, LENS.y, cz), 0, CH.CAM);
  P.add(extrude(sq(0.3325, 0.3925, 0.192), 0.008, 0.001, 1, fine), PAL.black, 0.8, 0, at(0, LENS.y, cz - 0.1));  // seam
  for (let i = 0; i < 9; i++) P.add(rbox(0.3, 0.014, 0.008, 0.003, 1), PAL.black, 0.5, 0.3, at(0, LENS.y + 0.331, cz - 0.075 - i * 0.0135)); // cooling slots
  // infrared lamps, three in each top corner, following the barrel
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const a = FLAT + s * (0.66 + i * 0.12), R = 0.345;
    P.add(cyl(0.015, 0.015, 0.01, 14), PAL.black, 0.3, 0.4, at(Math.cos(a) * R, LENS.y + Math.sin(a) * R - 0.012, cz + 0.014, FLAT));
    P.add(new THREE.SphereGeometry(0.009, 10, 6), PAL.red, 0.3, 0, at(Math.cos(a) * R, LENS.y + Math.sin(a) * R - 0.012, cz + 0.018), 1, CH.MARKER);
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    P.add(cyl(0.014, 0.014, 0.012, 10), PAL.steel, 0.3, 0.9, at(sx * 0.3, LENS.y + sy * 0.238, cz + 0.013, FLAT), 0, CH.CAM);
  }
  for (let i = 0; i < 5; i++) P.add(rbox(0.008, 0.045 - Math.abs(i - 2) * 0.007, 0.006, 0.003, 1), PAL.black, 0.8, 0, at((i - 2) * 0.018 + 0.235, LENS.y - 0.25, cz + 0.014));

  // barrel: light ring, knurled grip, orange band, blackened throat
  P.add(lathe([[0.314, 0.0], [0.314, 0.026], [0.306, 0.034], [0.3, 0.034]], 56), PAL.black, 0.4, 0.3, at(0, LENS.y, cz));
  P.add(lathe([[0.302, 0.026], [0.298, 0.038], [0.286, 0.038], [0.282, 0.026]], 64), 0x0a0a0a, 0.5, 0, at(0, LENS.y, cz), 1, CH.RING);
  P.add(lathe([[0.282, 0.01], [0.282, 0.04], [0.272, 0.05], [0.272, 0.115], [0.268, 0.121]], 56), 0x1a1b1f, 0.35, 0.6, at(0, LENS.y, cz), 0, CH.CAM);
  P.add(lathe([[0.2735, 0.1], [0.2735, 0.11], [0.268, 0.121], [0.262, 0.124]], 56), PAL.orange, 0.3, 0.5, at(0, LENS.y, cz), 0.12);
  P.add(lathe([[0.263, 0.124], [0.254, 0.128], [0.246, 0.122], [0.236, 0.07], [0.24, 0.0]], 56), PAL.black, 0.35, 0.4, at(0, LENS.y, cz));
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * TAU;
    P.add(box(0.017, 0.012, 0.042), 0x24262b, 0.4, 0.6, at(Math.cos(a) * 0.273, LENS.y + Math.sin(a) * 0.273, cz + 0.071, 0, 0, a + FLAT), 0, CH.CAM);
  }
  return P.merge();
}

// ---------------------------------------------------------------- materials
// One standard material for every solid part. aFin = roughness, metalness,
// glow, channel. The scene's environment light is kept low, so a hand-placed
// softbox and a horizon line give paint and chrome something to reflect.
function solidMaterial(U) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aFin; varying vec4 vFin; varying vec3 vP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFin = aFin; vP = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vFin; varying vec3 vP;
        uniform vec3 uRing; uniform float uMarker, uHead, uSun;
        float slab(float v, float a, float b, float s) { return smoothstep(a - s, a + s, v) * smoothstep(b + s, b - s, v); }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFin.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFin.y;')
      .replace('#include <emissivemap_fragment>', `
        int ch = int(vFin.w + 0.5);
        vec3 V = normalize(vViewPosition);
        float ndv = clamp(dot(normal, V), 0.0, 1.0);
        vec3 R = reflect(-V, normal);
        if (ch == ${CH.MARKER}) totalEmissiveRadiance += vColor.rgb * uMarker * (0.55 + 0.9 * ndv * ndv);
        else if (ch == ${CH.HEAD}) totalEmissiveRadiance += vColor.rgb * uHead * (0.5 + 0.8 * ndv);
        else if (ch == ${CH.RING}) totalEmissiveRadiance += uRing;
        else if (ch == ${CH.CAM}) {
          // the sunset wraps round whatever hangs in front of the glass
          float e = pow(1.0 - ndv, 3.0) * uSun;
          totalEmissiveRadiance += e * mix(${v3(0xff1a38)}, ${v3(0xff4a40)}, smoothstep(-0.3, 0.3, vP.x)) * 0.9;
        }
        totalEmissiveRadiance += ch == 0 ? vColor.rgb * vFin.z : vec3(0.0);
        // the dash sits in the camera's shade
        diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(-0.12, 0.2, vP.z) + step(vP.z, -0.16) + step(0.56, vP.y));`);
  };
  return m;
}

const VERT = `
  #include <common>
  #include <fog_pars_vertex>
  varying vec3 vP; varying vec3 vEye; varying vec3 vN; varying vec2 vUv;
  void main() {
    vP = position; vUv = uv; vN = normal;
    vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const HEAD = `
  #include <common>
  #include <fog_pars_fragment>
  varying vec3 vP; varying vec3 vEye; varying vec3 vN; varying vec2 vUv;
  float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
  float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
  float seg2(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
  float rbox2(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }`;
const TAIL = `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>`;
function shader(uniforms, frag, opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uniforms),
    vertexShader: opts.vert || VERT, fragmentShader: HEAD + frag, fog: true, ...opts.mat,
  });
}

// The view through the glass: a highway at dusk. The picture slides against
// the frame as you move, so it reads as distance, not as a screen.
const ROAD = `
  uniform float uT;
  vec3 sky(vec2 p) {
    float h = p.y;
    vec3 c = mix(${v3(0xff5a3c, 1.1)}, ${v3(0xd3122f)}, smoothstep(0.0, 0.17, h));
    c = mix(c, ${v3(0x5a0a22)}, smoothstep(0.12, 0.34, h));
    c = mix(c, ${v3(0x12060e)}, smoothstep(0.28, 0.62, h));
    vec2 sd = p - vec2(0.47, 0.075);
    float d = length(sd);
    c += ${v3(0xff2a2a)} * exp(-d * 7.0) * 0.9;
    c = mix(c, ${v3(0xff5a48, 2.2)}, smoothstep(0.098, 0.09, d));
    // thin cloud bars
    float cl = smoothstep(0.55, 0.8, n1(p.x * 3.0 + floor(h * 26.0) * 7.3 + uT * 0.02)) * smoothstep(0.02, 0.1, h) * smoothstep(0.42, 0.2, h);
    c = mix(c, ${v3(0xff6a5a)}, cl * 0.4 * smoothstep(0.15, 0.5, fract(h * 26.0)) );
    // two ranges of flat-topped hills
    float m1 = 0.055 + 0.05 * smoothstep(0.35, 0.55, n1(p.x * 5.0 + 3.0)) + 0.008 * n1(p.x * 40.0);
    float m2 = 0.02 + 0.045 * smoothstep(0.4, 0.62, n1(p.x * 7.0 + 21.0)) + 0.006 * n1(p.x * 60.0);
    c = mix(c, ${v3(0x7a0f26)}, smoothstep(m1 + 0.004, m1 - 0.004, h));
    c = mix(c, ${v3(0x1c0810)}, smoothstep(m2 + 0.004, m2 - 0.004, h));
    return c;
  }
  vec3 ground(vec2 p) {
    float z = 0.2 / max(-p.y, 0.004), x = p.x * z, far = smoothstep(0.6, 7.0, z);
    vec3 land = mix(${v3(0x16080d)}, ${v3(0xb01c30)}, far * 0.7);
    land *= 0.85 + 0.3 * n1(x * 9.0) * n1((z + uT * 1.6) * 6.0);
    float hw = 0.42, aa = fwidth(x) + 0.004;
    vec3 road = mix(${v3(0x0e0a0e)}, ${v3(0xe83038)}, far * 0.75);
    vec3 c = mix(land, road, smoothstep(hw + aa, hw - aa, abs(x)));
    float edge = smoothstep(0.012 + aa, 0.012, abs(abs(x) - hw * 0.92));
    float dash = smoothstep(0.012 + aa, 0.012, abs(x)) * smoothstep(0.42, 0.5, fract(z * 0.9 + uT * 1.6)) ;
    c = mix(c, ${v3(0xffc0b0, 1.1)}, max(edge * 0.75, dash) * (1.0 - far * 0.6));
    return c;
  }
  vec3 lamps(vec2 p) { // traffic coming the other way
    vec3 c = vec3(0.0);
    for (int i = 0; i < 2; i++) {
      float z = mix(9.0, 0.3, fract(uT * 0.11 + float(i) * 0.47));
      for (int k = 0; k < 2; k++) {
        vec2 q = p - vec2((-0.27 - float(k) * 0.07) / z, -0.165 / z);
        float r = 0.012 + 0.02 / z;
        c += ${v3(0xffe0d8)} * (smoothstep(r, r * 0.6, length(q)) + 0.35 * exp(-length(q) / r * 0.9)) * smoothstep(9.0, 5.0, z);
      }
    }
    return c;
  }
  void main() {
    vec3 d = normalize(vP - vEye);
    float w = mix(${PANE.w0.toFixed(3)}, ${PANE.w1.toFixed(3)}, (vP.y - ${PANE.y0.toFixed(2)}) / ${(PANE.y1 - PANE.y0).toFixed(2)});
    float rim = min(min(vP.y - ${PANE.y0.toFixed(2)}, ${PANE.y1.toFixed(2)} - vP.y), w - abs(vP.x));
    vec3 col;
    if (gl_FrontFacing) {
      vec2 sl = d.xy / max(-d.z, 0.25);
      vec2 p = vec2(vP.x + sl.x * 0.55, vP.y - 0.94 + (sl.y + 0.36) * 0.3);
      col = (p.y > 0.0 ? sky(p) : ground(p)) + lamps(p);
      // faint sheen on the glass itself
      col += vec3(0.030, 0.026, 0.032) * smoothstep(0.02, -0.02, abs(fract(vP.x * 0.8 + vP.y * 0.55 + sl.x * 0.4) - 0.5) - 0.07);
      // the dotted black band screenprinted round real windscreens
      vec2 g = fract(vP.xy * 62.0) - 0.5;
      float px = fwidth(vP.x) * 62.0;
      float grow = smoothstep(0.075, 0.02, min(rim, (1.52 - vP.y) * 0.62));
      float dots = mix(smoothstep(grow * 0.75 + px, grow * 0.75 - px, length(g)), grow, smoothstep(0.3, 0.9, px));
      col *= 1.0 - dots * 0.96;
    } else {
      // from outside: dark glass holding the last of the sky
      vec3 r = reflect(d, vec3(0.0, -0.08, -1.0));
      col = mix(${v3(0x09070a)}, ${v3(0x3a0a18)}, smoothstep(-0.2, 0.7, r.y + vP.y * 0.3 - 0.2));
      col += ${v3(0xff2a3a)} * 0.35 * exp(-abs(vP.y - 0.72 - vP.x * 0.08) * 9.0);
      col += vec3(0.05, 0.035, 0.045) * smoothstep(0.1, 0.0, abs(fract(vP.x * 0.8 - vP.y * 0.6 + r.x * 0.3) - 0.5) - 0.06) * vP.y;
    }
    gl_FragColor = vec4(col, 1.0);
    ${TAIL}
  }`;

// The eye. A glass ball: refract into it, meet an aperture made of blades,
// and through the pupil meet what the camera sees, a driver in the cab.
const EYE = `
  uniform float uT, uPupil, uWake, uLock; uniform vec3 uRing;
  const float R = ${EYE_R.toFixed(3)};
  vec3 cab(vec2 p) {
    p.y += 0.12; p *= 1.0 + 0.10 * dot(p, p);                             // fisheye
    float a = 0.02;
    vec3 c = mix(${v3(0x2c1416)}, ${v3(0x6e2c2c)}, 0.5 + 0.5 * sin(p.x * 34.0)); // bunk curtain
    c = mix(c, ${v3(0x8d8078)}, smoothstep(0.62, 0.66, p.y));                    // headliner
    for (float s = -1.0; s < 2.0; s += 2.0) {               // side windows
      float w = rbox2(p - vec2(s * 0.86, 0.2), vec2(0.25, 0.36), 0.1);
      vec3 out_ = mix(${v3(0xffb070, 1.2)}, ${v3(0x6fc6e8, 1.1)}, smoothstep(0.0, 0.5, p.y));
      c = mix(c, mix(${v3(0x1c1416)}, out_, smoothstep(a, -a, w + 0.045)), smoothstep(a, -a, w));
    }
    c = mix(c, ${v3(0x262a33)}, smoothstep(a, -a, rbox2(p - vec2(0.0, -0.32), vec2(0.46, 0.75), 0.2)));   // seat
    c = mix(c, ${v3(0x3b414e)}, smoothstep(a, -a, rbox2(p - vec2(0.0, 0.46), vec2(0.2, 0.16), 0.08)));    // headrest
    float body = rbox2(p - vec2(0.0, -0.86), vec2(0.58, 0.62), 0.34);
    vec3 vest = mix(${v3(0x1e6f8c)}, ${v3(0xffc531, 1.1)}, step(abs(abs(p.x) - 0.3), 0.075));
    c = mix(c, vest, smoothstep(a, -a, body));
    c = mix(c, ${v3(0x17191d)}, smoothstep(a, -a, max(body, abs(p.x * 0.8 - p.y - 0.72) - 0.05)));       // seat belt
    c = mix(c, ${v3(0xb0714c)}, smoothstep(a, -a, rbox2(p - vec2(0.0, -0.2), vec2(0.1, 0.16), 0.06)));
    c = mix(c, ${v3(0xd9936a)}, smoothstep(a, -a, length((p - vec2(0.0, 0.12)) * vec2(1.12, 0.92)) - 0.235));
    vec2 fp = p - vec2(0.0, 0.12);
    c = mix(c, ${v3(0x3a1c14)}, smoothstep(a, -a, max(length(fp * vec2(1.12, 0.92)) - 0.235, fp.y + 0.075 - 0.22 * fp.x * fp.x * 4.0)) * 0.85); // beard
    float lid = step(0.04, fract(uT * 0.23)) ;
    c = mix(c, ${v3(0x120a0a)}, smoothstep(a, -a, length((vec2(abs(fp.x) - 0.085, fp.y - 0.012)) * vec2(1.0, mix(5.0, 0.8, lid))) - 0.024));
    float cap = max(length((p - vec2(0.0, 0.2)) * vec2(1.0, 0.95)) - 0.262, 0.22 - p.y);
    cap = min(cap, rbox2(p - vec2(0.0, 0.215), vec2(0.27, 0.035), 0.03));
    c = mix(c, ${v3(PAL.orange)}, smoothstep(a, -a, cap));
    float form = 0.5 + 0.5 * sin(clamp((p.x + 0.12) * 3.4, -1.5, 1.5));                                    // light from one side window
    c *= mix(vec3(0.42, 0.34, 0.42), vec3(1.22, 1.06, 0.98), form * 0.75 + 0.25 * smoothstep(-0.9, 0.5, p.y));
    float wheel = abs(length((p - vec2(0.0, -1.08)) * vec2(0.8, 1.0)) - 0.52) - 0.045;
    c = mix(c, ${v3(0x0c0d10)}, smoothstep(a, -a, wheel));
    // the agent's bracket closing on the driver
    c *= smoothstep(1.5, 0.55, length(p));
    float s = mix(0.7, 0.36, uLock);
    vec2 q = abs(p - vec2(0.0, 0.13));
    float br = max(abs(max(q.x, q.y) - s) - 0.022, s * 0.55 - min(q.x, q.y));
    c = mix(c, ${v3(0xffffff, 1.2)}, smoothstep(a, -a, br) * uLock);
    return c;
  }
  void main() {
    vec3 n = normalize(vP), v = normalize(vP - vEye);
    float ndv = clamp(-dot(n, v), 0.0, 1.0);
    vec3 d = refract(v, n, 1.0 / 1.28);
    d.z = min(d.z, -0.15);
    vec3 col = vec3(0.004);
    // first stop: the blades
    vec3 q = vP + d * ((R * 0.60 - vP.z) / d.z);
    float r = length(q.xy) / R, a = atan(q.y, q.x);
    // nine-sided opening that twists as it widens
    float tw = uPupil * 2.2, seg = TAU_ / 9.0;
    float k = mod(a + tw, seg) - seg * 0.5;
    float poly = r * cos(k) / cos(seg * 0.5);
    float hole = uPupil * 0.80;
    float px = fwidth(r) + 0.004;
    // iris: brushed blades lit from the pupil outwards, amber into orange
    float idx = floor((a + tw) / seg);
    float fib = 0.55 + 0.45 * n1(a * 46.0 + idx * 3.0) ;
    float fib2 = n1(a * 17.0 + 4.0);
    float t = clamp((r - hole) / max(0.80 - hole, 0.05), 0.0, 1.0);
    vec3 iris = mix(${v3(0xff7a5a, 1.7)}, ${v3(0xf0102e, 1.2)}, smoothstep(0.0, 0.45, t));
    iris = mix(iris, ${v3(0x3c0410)}, smoothstep(0.4, 1.0, t + (fib2 - 0.5) * 0.4));
    iris *= fib * (0.82 + 0.3 * h1(idx + 2.0));
    iris *= 1.0 - 0.55 * smoothstep(0.03, 0.0, abs(k + seg * 0.5 - r * 0.35 + 0.1));   // blade seams
    iris *= mix(0.05, 1.0, uWake);
    float inIris = smoothstep(0.80 + px, 0.80 - px, r);
    // the ring outside the blades: black steps and tick marks
    float steps = 0.5 + 0.5 * sin(r * 150.0);
    vec3 tube = vec3(0.003) + 0.006 * steps + uRing * 0.05 * smoothstep(0.8, 1.0, r);
    tube += 0.25 * smoothstep(0.12, 0.0, abs(fract(a / TAU_ * 36.0) - 0.5) - 0.42 + 0.5) * 0.0;
    col = mix(tube, iris, inIris);
    // through the pupil: the cab, further back
    vec3 q2 = vP + d * ((-R * 0.35 - vP.z) / d.z);
    vec3 see = cab(q2.xy / (R * 0.66)) * uWake;
    float open = smoothstep(hole + px, hole - px, poly);
    see *= 0.55 + 0.45 * smoothstep(0.0, 0.10, hole - poly);  // blade shadow on the glass behind
    col = mix(col, see, open);
    col += ${v3(0xff6a50)} * 0.8 * uWake * smoothstep(0.03, 0.0, abs(poly - hole)) * inIris;
    // coated glass: a window, its small inverted ghost, violet and green edges
    vec3 vn = normalize(normalMatrix_ * n), vr = reflect(vec3(0.0, 0.0, -1.0), vn);
    vec2 w = vr.xy - vec2(-0.55, 0.62);
    float pane = smoothstep(0.05, -0.03, rbox2(w, vec2(0.2, 0.18), 0.09)) * (1.0 - 0.9 * smoothstep(0.03, 0.015, min(abs(w.x), abs(w.y))));
    col += vec3(0.95, 0.90, 0.92) * pane * 0.3;
    vec2 g = vr.xy * 0.62 - vec2(0.28, -0.34);
    col += ${v3(0x8a5cff)} * 0.22 * smoothstep(0.13, 0.0, length(g));
    g = vr.xy * 0.8 - vec2(0.20, -0.18);
    col += ${v3(0xff5a7a)} * 0.16 * smoothstep(0.09, 0.0, length(g));
    float fr = pow(1.0 - ndv, 3.0);
    col += mix(${v3(0x4a5cff)}, ${v3(0xc85cff)}, 0.5 + 0.5 * vn.x) * fr * 0.55 + vec3(0.10) * fr * smoothstep(0.0, 0.8, vn.y);
    gl_FragColor = vec4(col, 1.0);
    ${TAIL}
  }`.replaceAll('TAU_', TAU.toFixed(6)).replaceAll('normalMatrix_', 'uNM');

// The sheet: one instanced card per truck. aCell = turn, state, lit, cursor.
// state 0 is open, 1 is covered.
const CARD_VERT = `
  #include <common>
  #include <fog_pars_vertex>
  attribute vec4 aCell; varying vec4 vCell; varying vec2 vUv; varying float vShade; varying float vId;
  void main() {
    vUv = uv; vCell = aCell; vId = float(gl_InstanceID);
    float s = sin(aCell.x), c = cos(aCell.x);
    vec3 p = vec3(position.x, position.y * c, position.y * s + abs(s) * 0.03 + aCell.w * 0.012);
    vShade = 1.0 - 0.75 * abs(s);
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const CARD = `
  varying vec4 vCell; varying float vShade; varying float vId;
  void main() {
    vec2 p = (vUv - 0.5) * vec2(${(SHEET.w / SHEET.h).toFixed(3)}, 1.0);
    float a = max(fwidth(p.y), 0.004);
    float card = rbox2(p, vec2(0.435, 0.49), 0.08);
    if (card > a) discard;
    float cov = vCell.y, lit = vCell.z;
    vec3 mark = mix(${v3(0x8b8f9a)}, ${v3(0xe5102c)}, cov);
    vec3 col = ${v3(0xf4ead2)};
    float bar = smoothstep(-a, a, p.y - 0.25);
    col = mix(col, mark, bar);
    // unit number, as two short strokes
    float w = 0.13 + 0.07 * h1(vId + 1.0);
    col = mix(col, vec3(1.0), 0.9 * smoothstep(a, -a, rbox2(p - vec2(-0.30 + w, 0.365), vec2(w, 0.032), 0.03)));
    // the checkbox: ticked means covered, like the real sheet
    vec2 q = p - vec2(0.0, -0.12);
    float bx = rbox2(q, vec2(0.215), 0.05);
    vec3 boxc = mix(${v3(0xf4ead2)}, mark, cov);
    col = mix(col, mark * mix(0.9, 1.0, cov), smoothstep(a, -a, bx));
    col = mix(col, boxc, smoothstep(a, -a, bx + 0.05));
    float tick = min(seg2(q, vec2(-0.115, 0.0), vec2(-0.035, -0.085)), seg2(q, vec2(-0.035, -0.085), vec2(0.12, 0.10))) - 0.03;
    col = mix(col, vec3(1.0), smoothstep(a, -a, tick) * cov);
    // before the audit reaches it a tile sits in the dark
    col *= mix(0.17, 1.0, lit) * vShade;
    col = mix(col, ${v3(0xff3048, 1.8)}, vCell.w * smoothstep(-0.075 - a, -0.075 + a, card));
    gl_FragColor = vec4(col, 1.0);
    ${TAIL}
  }`;

// Halos stand in for bloom: camera-facing discs added over the lamps.
const HALO_VERT = `
  attribute vec2 aCorner; attribute vec4 aTint; attribute float aCh;
  varying vec2 vC; varying vec3 vT;
  uniform vec3 uRing; uniform float uMarker, uHead, uHalo;
  void main() {
    vC = aCorner;
    vec3 k = aCh < 1.5 ? vec3(uMarker) : aCh < 2.5 ? vec3(uHead) : uRing;
    vT = aTint.rgb * k * uHalo;
    // lamps on the truck's face are hidden from inside the cab
    vec3 nrm = normalize(normalMatrix * vec3(0.0, 0.0, aCh > 1.5 && aCh < 2.5 ? -1.0 : 1.0));
    float facing = aCh < 1.5 ? 1.0 : smoothstep(0.0, 0.5, nrm.z);
    vT *= facing;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    mv.xy += aCorner * aTint.w * length(modelMatrix[0].xyz);
    mv.z += 0.06;
    gl_Position = projectionMatrix * mv;
  }`;
const HALO = `
  varying vec2 vC; varying vec3 vT;
  void main() {
    float d = length(vC);
    float g = pow(max(1.0 - d, 0.0), 2.6);
    gl_FragColor = vec4(vT * g, 1.0);
    #include <colorspace_fragment>
  }`;
function haloGeometry() {
  const amber = new THREE.Color(PAL.amber), lamp = new THREE.Color(PAL.lamp);
  const L = [];
  for (const x of [-0.52, -0.13, 0, 0.13, 0.52]) L.push([x, 1.69, -0.09, amber, 0.17, 1, 0.5]);
  for (const s of [-1, 1]) L.push([s * 0.57, 0.33, -0.44, lamp, 0.3, 2, 0.55]);
  const pos = [], cor = [], tint = [], ch = [], idx = [];
  L.forEach(([x, y, z, c, size, k, g], i) => {
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(x, y, z); cor.push(a, b); tint.push(c.r * g, c.g * g, c.b * g, size); ch.push(k);
    }
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(cor, 2));
  g.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 4));
  g.setAttribute('aCh', new THREE.Float32BufferAttribute(ch, 1));
  g.setIndex(idx);
  return g;
}

// What the eye is reading: a thin fan of infrared from the lens to one tile.
const BEAM_VERT = `
  uniform vec3 uFrom, uTo; varying vec2 vC;
  void main() {
    vC = uv;
    vec3 p = mix(uFrom, uTo, uv.y);
    p.x += (uv.x - 0.5) * mix(0.02, ${SHEET.w.toFixed(3)}, uv.y);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const BEAM = `
  uniform float uBeam; varying vec2 vC;
  void main() {
    float e = abs(vC.x - 0.5) * 2.0;
    float g = (0.16 + 0.5 * smoothstep(0.82, 0.97, e) * smoothstep(1.0, 0.97, e)) * smoothstep(0.0, 0.25, vC.y);
    gl_FragColor = vec4(${v3(0xff2038)} * g * uBeam, 1.0);
    #include <colorspace_fragment>
  }`;

// ---------------------------------------------------------------- the tape
// Crepe masking tape with a closed eye drawn on it in marker.
function tapeTexture(w, h) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.fillStyle = '#eadcb8'; g.fillRect(0, 0, w, h);
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.lineCap = 'round';
  for (let i = 0; i < w * 9; i++) { // crepe: thousands of short, faint creases
    const x = rnd() * w, y = rnd() * h, l = 5 + rnd() * 20;
    g.strokeStyle = rnd() > 0.5 ? `rgba(130,104,58,${0.04 + rnd() * 0.09})` : `rgba(255,252,238,${0.06 + rnd() * 0.16})`;
    g.lineWidth = 1 + rnd() * 1.4;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 5, y + l); g.stroke();
  }
  for (let i = 0; i < 5; i++) { // a few smudges from a thumb
    const x = rnd() * w, y = rnd() * h, q = g.createRadialGradient(x, y, 0, x, y, h * 0.35);
    q.addColorStop(0, 'rgba(120,92,60,.10)'); q.addColorStop(1, 'rgba(120,92,60,0)');
    g.fillStyle = q; g.fillRect(0, 0, w, h);
  }
  {
    const cx = w / 2, cy = h * 0.42, rx = w * 0.2;
    g.lineCap = 'round'; g.strokeStyle = '#16151a';
    const lid = (k) => [cx + Math.cos(k) * rx, cy + Math.sin(k) * h * 0.2];
    for (let pass = 0; pass < 2; pass++) { // a marker goes over it twice
      g.lineWidth = h * (pass ? 0.05 : 0.075);
      g.beginPath();
      for (let i = 0; i <= 40; i++) { const [x, y] = lid(Math.PI * (0.02 + 0.96 * i / 40)); i ? g.lineTo(x + pass * 2, y - pass * 3) : g.moveTo(x, y); }
      g.stroke();
    }
    g.lineWidth = h * 0.062;
    for (let i = 0; i < 5; i++) {
      const k = Math.PI * (0.14 + 0.72 * i / 4), [x, y] = lid(k), l = h * (0.2 + 0.03 * Math.sin(i * 2.4 + 1));
      g.beginPath(); g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(k) * l * 0.7, y + l * 0.45, x + Math.cos(k) * l * 1.25, y + l * (0.55 + 0.45 * Math.sin(k))); g.stroke();
    }
  }
  // both ends are torn on a dispenser's teeth
  g.globalCompositeOperation = 'destination-out';
  const teeth = 17, th = h / teeth;
  for (const e of [0, w]) {
    g.beginPath(); g.moveTo(e, 0);
    for (let i = 0; i < teeth; i++) { g.lineTo(e + (e ? -1 : 1) * 4, i * th); g.lineTo(e + (e ? -1 : 1) * (17 + rnd() * 5), (i + 0.5) * th); }
    g.lineTo(e + (e ? -1 : 1) * 4, h); g.lineTo(e, h); g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function tapeMaterial(map) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.92, metalness: 0, alphaTest: 0.5, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => { // the sticky side is plain and a little shinier
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>',
      `#include <map_fragment>
       if (!gl_FrontFacing) diffuseColor.rgb = ${v3(0xe6d2a4)} * (0.86 + 0.14 * diffuseColor.g);`);
  };
  return m;
}
// A strip lying over the barrel. bend(p) peels it from one end to a curl.
class Tape {
  constructor(o, map) {
    Object.assign(this, o);
    this.nx = o.nx || 56; this.ny = o.ny || 14;
    this.geo = new THREE.PlaneGeometry(this.len, this.wid, this.nx, this.ny);
    this.mat = tapeMaterial(map);
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.position.set(LENS.x, LENS.y, LENS.z);
    this.mesh.rotation.z = this.angle;
    this.last = -1;
    this.bend(0, 0);
  }
  // height over the camera's face at (u, v): tight over the barrel, stuck to
  // the body either side, folded round its edge at the ends
  drape(u, v) {
    const Rb = 0.286, top = 0.137 + this.lift;
    const e = Math.sqrt(Math.max(Rb * Rb - v * v, 0.0004)), au = Math.abs(u);
    const off = clamp01((au - e) / 0.09);
    let z = lerp(top, 0.03 + this.lift, off * off * (3 - 2 * off));
    if (au < e) z += 0.012 * (1 - (u * u + v * v) / (Rb * Rb));
    z += 0.0035 * Math.sin(v * 46 + u * 9) * (0.3 + off * (1 - off) * 4); // tension wrinkles
    const over = Math.max(0, au - this.edge);
    return z - over * over * 9;
  }
  bend(p, sway) {
    if (Math.abs(p - this.last) < 1e-4 && Math.abs(sway - (this.lastSway || 0)) < 1e-4) return;
    this.last = p; this.lastSway = sway;
    const { len, wid, nx, ny, geo } = this, pos = geo.attributes.position;
    const hinge0 = lerp(len / 2 + 0.02, this.stop, p);
    let i = 0;
    for (let y = 0; y <= ny; y++) {
      const v = wid / 2 - (y / ny) * wid;
      const hinge = hinge0 + v * 0.35 * p * (1 - p) * 2;    // one corner leads
      const zh = this.drape(Math.min(hinge, len / 2), v);
      // walk along the loose part, turning as we go: it comes up off the
      // barrel and closes into a loose roll
      let cx = hinge, cz = zh, th = 0, s = hinge;
      const step = len / nx;
      for (let x = 0; x <= nx; x++, i++) {
        const u = -len / 2 + x * step;
        if (u <= hinge) { pos.setXYZ(i, u, v, this.drape(u, v)); continue; }
        let left = u - s;
        while (left > 1e-6) {
          const ds = Math.min(left, 0.006), k = u - hinge;
          th += ds * lerp(8, 8.5 + 15 * clamp01(k / 0.6), p) * (1 + sway + v * 0.35);
          cx += Math.cos(th) * ds; cz += Math.sin(th) * ds; left -= ds;
        }
        s = u;
        pos.setXYZ(i, cx, v + Math.sin(u * 40) * 0.0015, cz);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  dispose() { this.geo.dispose(); this.mat.map.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- the piece
// The room goes infrared: black, with one crimson glow.
export const mood = {
  bg: '#0B0608', floor: '#1A1013', key: '#FFE8DE', keyIntensity: 2.5, rim: '#FF4058', rimIntensity: 2.6,
  fill: '#2B1A20', fillIntensity: 1.0, env: 0.8, accent: '#FF1838', accentIntensity: 9,
};
export function createObject(theme, { quality = 'high' } = {}) {
  const group = new THREE.Group();
  group.name = 'covered';
  group.scale.setScalar(1.31);                    // authored about 1.8 tall
  const own = [];
  const keep = (x) => (own.push(x), x);
  const mesh = (geo, mat, parent = group) => { const m = new THREE.Mesh(keep(geo), keep(mat)); parent.add(m); return m; };

  // shared live values; every shader that needs one reads the same object
  const U = {
    uT: { value: 0 }, uRing: { value: new THREE.Color(1, 0.05, 0.03) }, uMarker: { value: 0.6 }, uHead: { value: 0.4 }, uSun: { value: 0.45 },
    uPupil: { value: 0 }, uWake: { value: 0 }, uLock: { value: 0 }, uNM: { value: new THREE.Matrix3() },
  };

  const solid = solidMaterial(U);
  mesh(buildCab(quality === 'low'), solid);

  // glass
  const glass = roundedPath(new THREE.Shape(), [[-PANE.w0, PANE.y0], [PANE.w0, PANE.y0], [PANE.w1, PANE.y1], [-PANE.w1, PANE.y1]], 0.09);
  const pane = mesh(lean(new THREE.ShapeGeometry(glass, 5)), shader({ uT: U.uT }, ROAD, { mat: { side: THREE.DoubleSide } }));
  pane.position.z = PANE.z;

  const head = new THREE.Group();
  tiltMatrix().decompose(head.position, head.quaternion, head.scale);
  group.add(head);

  // eye, on a gimbal inside the barrel
  const eye = mesh(new THREE.SphereGeometry(EYE_R, 40, 20, 0, TAU, 0, Math.PI * 0.5).rotateX(FLAT),
    shader({ uT: U.uT, uPupil: U.uPupil, uWake: U.uWake, uLock: U.uLock, uRing: U.uRing, uNM: U.uNM }, 'uniform mat3 uNM;' + EYE), head);
  eye.position.set(LENS.x, LENS.y, LENS.z - 0.098);
  eye.onBeforeRender = () => { U.uNM.value.copy(eye.normalMatrix); };

  const tape = new Tape({ len: 0.89, wid: 0.42, angle: -0.09, lift: 0.005, edge: 0.35, stop: -0.3, ...(quality === 'low' ? { nx: 48, ny: 8 } : { nx: 96, ny: 14 }) }, tapeTexture(1024, 468));
  head.add(tape.mesh);

  // sheet
  const N = SHEET.cols * SHEET.rows;
  const cards = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(SHEET.w, SHEET.h)), keep(shader({}, CARD, { vert: CARD_VERT, mat: { side: THREE.DoubleSide } })), N);
  own.push(cards);
  const aCell = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage);
  cards.geometry.setAttribute('aCell', aCell);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < N; i++) {
    m4.copy(sheetMatrix).multiply(at(cellX(i % SHEET.cols), cellY(Math.floor(i / SHEET.cols)), 0.018));
    cards.setMatrixAt(i, m4);
  }
  group.add(cards);

  // halos
  const halo = mesh(haloGeometry(), new THREE.ShaderMaterial({
    uniforms: { ...U, uHalo: { value: quality === 'low' ? 1 : 0.22 } }, vertexShader: HALO_VERT, fragmentShader: HALO, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  halo.renderOrder = 5;

  // beam
  const B = { uBeam: { value: 0 }, uFrom: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector3() } };
  const beam = mesh(new THREE.PlaneGeometry(0.1, 0.1).translate(0, 0.5, 0.4), new THREE.ShaderMaterial({
    uniforms: B, vertexShader: BEAM_VERT, fragmentShader: BEAM, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  }));
  beam.frustumCulled = false; beam.renderOrder = 4;

  // air freshener, swinging with the road
  const pine = new THREE.Shape([[-0.012, -0.12], [0.012, -0.12], [0.012, -0.09], [0.07, -0.09], [0.03, -0.035], [0.056, -0.035], [0.024, 0.015], [0.042, 0.015], [0, 0.085], [-0.042, 0.015], [-0.024, 0.015], [-0.056, -0.035], [-0.03, -0.035], [-0.07, -0.09], [-0.012, -0.09]].map((q) => new THREE.Vector2(...q)));
  const TP = new Parts();
  TP.add(extrude(pine, 0.006, 0.003, 1, 1), 0x7a0d1c, 0.8, 0, at(0, -0.33, 0));
  TP.add(cyl(0.0025, 0.0025, 0.25, 5), 0xb9a58a, 0.8, 0, at(0, -0.12, 0));
  const tree = mesh(TP.merge(), solid);
  tree.position.set(-0.47, 1.5, -0.01);

  // ------------------------------------------------------------ behaviour
  // What the sheet said before, and which rows each audit changes.
  const was = [3, 8, 11, 16, 22, 27];
  const rounds = [[1, 5, 8, 14, 19, 22, 26], [3, 5, 12, 17, 24, 28], [1, 10, 14, 16, 21, 26, 27], [3, 8, 10, 12, 16, 17, 19, 21, 22, 24, 27, 28]];
  const cell = Array.from({ length: N }, (_, i) => ({ state: was.includes(i) ? 1 : 0, shown: was.includes(i) ? 1 : 0, flip: 1, lit: 0 }));
  const AUDIT = { open: 1.1, read: 4.6, rest: 5.2 }; // seconds: wake, read the sheet, look at you
  let last = null, clock = 0, awake = false, round = 0, cursor = -1, peel = 0;
  const gaze = new THREE.Vector2(), want = new THREE.Vector2();
  const red = new THREE.Color(PAL.red), amber = new THREE.Color(PAL.amber), green = new THREE.Color(PAL.green), tint = red.clone();

  function writeCells(f) {
    const a = aCell.array;
    for (let i = 0; i < N; i++) {
      const c = cell[i], k = c.flip;
      const turn = k >= 1 ? 0 : k < 0.5 ? smooth(k * 2) * (Math.PI / 2) : (smooth(k * 2 - 1) - 1) * (Math.PI / 2);
      const near = cursor < 0 ? 0 : clamp01(1 - Math.abs(cursor - i) * 0.9);
      a[i * 4] = turn; a[i * 4 + 1] = c.shown; a[i * 4 + 2] = lerp(0.2, Math.max(c.lit, near), smooth(f)); a[i * 4 + 3] = near * f;
    }
    aCell.needsUpdate = true;
  }
  const setState = (i) => { cell[i].state ^= 1; cell[i].flip = 0; };

  function update(time, focusAmount = 0, opts = {}) {
    const f = clamp01(focusAmount), still = !!opts.reducedMotion;
    const dt = last === null ? 0 : Math.min(Math.max(time - last, 0), 0.1);
    last = time;
    const t = still ? 0 : time;
    U.uT.value = t;

    // tape: comes off as you arrive, goes back on when you leave
    const goal = span(f, 0.3, 0.95);
    peel = still ? goal : peel + (goal - peel) * (1 - Math.exp(-dt * 5));
    const flutter = still ? 0 : Math.sin(t * 1.7) * 0.02 * peel;
    tape.bend(smooth(peel), flutter);

    // the audit runs on its own clock while the piece is in focus
    if (f > 0.6 && !awake) { awake = true; clock = 0; }
    if (f < 0.35 && awake) { awake = false; cursor = -1; }
    if (awake) clock += dt;
    let phase = clock, lock = 0, blink = 0;
    const loop = AUDIT.open + AUDIT.read + AUDIT.rest;
    if (awake && !still) {
      if (clock > loop) { clock -= loop; phase = clock; round = (round + 1) % rounds.length; for (const c of cell) c.lit = 0.55; }
      if (phase < AUDIT.open) { want.set(Math.sin(phase * 5) * 0.25, 0.02); cursor = -1; }
      else if (phase < AUDIT.open + AUDIT.read) {
        const k = (phase - AUDIT.open) / AUDIT.read, prev = cursor;
        cursor = Math.min(k * (N + 1) - 0.5, N);
        for (const i of rounds[round]) if (i > prev && i <= cursor) setState(i);
        for (let i = 0; i <= cursor && i < N; i++) cell[i].lit = 1;
        // the eye reads along the row
        const c = Math.max(0, Math.min(N - 1, cursor)), row = Math.floor(c / SHEET.cols), col = c - row * SHEET.cols;
        want.set((col / (SHEET.cols - 1) - 0.5) * 0.85, 0.6 + row * 0.07);
      } else {
        const r = phase - AUDIT.open - AUDIT.read;
        cursor = -1; lock = span(r, 0.4, 1.1) * (1 - span(r, AUDIT.rest - 0.6, AUDIT.rest));
        want.set(Math.sin(t * 0.5) * 0.12 + (r > 2.4 && r < 3.3 ? -0.3 : 0), 0.05 + Math.sin(t * 0.37) * 0.04);
        blink = Math.max(0, 1 - Math.abs(r - 0.25) / 0.14) + Math.max(0, 1 - Math.abs(r - 3.35) / 0.14);
      }
    } else {
      want.set(0, 0.04); cursor = -1; lock = still ? f : 0;
      if (still && f > 0.5) for (const c of cell) c.lit = 1;
      if (!awake) for (const c of cell) c.lit = Math.max(0, c.lit - dt);
    }
    for (const c of cell) {
      if (c.flip < 1) c.flip = still ? 1 : Math.min(1, c.flip + dt / 0.42);
      if (c.flip >= 0.5) c.shown = c.state;
    }
    writeCells(f);

    // eye: quick to look, slow to widen
    const kEye = still ? 1 : 1 - Math.exp(-dt * 11);
    gaze.lerp(want, kEye);
    eye.rotation.set(gaze.y, gaze.x, 0);
    const wake = span(peel, 0.35, 0.9);
    const reading = cursor >= 0 ? 1 : 0;
    const wide = wake * (reading ? 0.5 : 0.74 + (still ? 0 : 0.02 * Math.sin(t * 0.9))) * (1 - 0.92 * clamp01(blink)) + 0.03;
    U.uPupil.value += (wide - U.uPupil.value) * (still ? 1 : 1 - Math.exp(-dt * (blink > 0 ? 40 : 6)));
    U.uWake.value = wake;
    U.uLock.value = lock;

    B.uBeam.value += ((reading ? 1 : 0) - B.uBeam.value) * (1 - Math.exp(-dt * 9));
    if (reading) {
      const c = Math.max(0, Math.min(N - 1, cursor)), row = Math.floor(c / SHEET.cols);
      B.uTo.value.set(cellX(c - row * SHEET.cols), cellY(row), 0.03).applyMatrix4(sheetMatrix);
      B.uTo.value.x = Math.min(cellX(SHEET.cols - 1), Math.max(cellX(0), B.uTo.value.x));
      B.uFrom.value.set(LENS.x + Math.sin(gaze.x) * 0.2, LENS.y - Math.sin(gaze.y + TILT) * 0.2, LENS.z + 0.13);
    }
    beam.visible = B.uBeam.value > 0.01;
    tree.rotation.z = still ? 0.03 : Math.sin(t * 2.1) * 0.05 + Math.sin(t * 3.4) * 0.025;
    tree.rotation.y = still ? 0.4 : 0.35 + Math.sin(t * 0.8) * 0.5;

    // light ring: red while covered, amber while reading, green once checked
    const target = wake < 0.3 ? red : awake && !still && phase < AUDIT.open + AUDIT.read ? amber : green;
    tint.lerp(target, still ? 1 : 1 - Math.exp(-dt * 7));
    const breathe = still ? 0.8 : 0.72 + 0.28 * Math.sin(t * 1.5);
    U.uRing.value.copy(tint).multiplyScalar(lerp(1.2 * breathe, target === green ? 0.95 : 1.7, wake));
    U.uMarker.value = lerp(0.75, 1.5, f);
    U.uHead.value = lerp(0.6, 1.4, f);
  }

  update(0, 0);
  return {
    group, update,
    dispose() {
      tape.dispose();
      own.forEach((o) => o.dispose());
      group.clear();
    },
  };
}
export default createObject;
