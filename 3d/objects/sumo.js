// sumo.js: the HTU contest robot, rebuilt from photos of the real one.
//
// Black painted steel with worn silver edges, four blue cells on the lid, a
// row of triangular teeth along the blade and two big orange wheels hidden
// inside. It stands on a clay-and-straw dohyo between two indigo banners.
//
// Idle: it looks around, and now and then does a shiko, the sumo leg stomp.
// Focus: a 16 s bout on a loop.
//   open      the shell unfolds like a flower and shows the machine inside
//   slam      it closes with a stomp
//   countdown five steps of lights run along the base (the five-second wait
//             before a bout) while an opponent builds itself out of voxels:
//             the simulation it practised in
//   bout      sensors lock on, it charges, and the opponent leaves the ring
//   stomp     left, right, back to the start
//
// How it stays cheap: almost everything is drawn with one patched standard
// material. Colour, roughness, metalness, wear and glow are stored per vertex,
// so each moving part is a single draw call. Voxels, dust and ground light are
// animated in shaders.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { clamp01, lerp, smooth, span, rng, canvasTexture, disposeTree } from '../kit.js';

export const mood = {
  bg: '#090B1C', floor: '#12163A',
  key: '#FFE3BC', keyIntensity: 2.9,
  rim: '#6E8BFF', rimIntensity: 3.4,
  fill: '#2A3270', fillIntensity: 1.1,
  env: 0.85,
  accent: '#1F9BFF', accentIntensity: 8,
};

const TAU = Math.PI * 2;
const BLUE = 0x1f9bff, ORANGE = 0xff4a12;

// Heights and radii of the ring, and the robot's scale on it.
const TOP = 0.27, RING = 0.99, BOT = 1.36;
const LOOP = 16;

// ---------------------------------------------------------------- finishes
// [colour, roughness, metalness, wear, glow]. wear: how much bare metal shows.
// glow: 1-5 countdown step, 6 sensor eyes, 7 teeth, 8 status LEDs.
const F = {
  steel: [0x212328, 0.44, 0.4, 0.14, 0],
  edge: [0x34363c, 0.5, 0.6, 0.85, 0],
  inner: [0x101114, 0.6, 0.35, 0.1, 0],
  screw: [0x1d1e22, 0.35, 0.85, 0.5, 0],
  slot: [0x050506, 0.9, 0, 0, 0],
  plastic: [0x111215, 0.5, 0, 0, 0],
  zinc: [0xaeb4bd, 0.3, 1, 0, 0],
  darkMetal: [0x4a4d54, 0.36, 1, 0, 0],
  brass: [0xd9a441, 0.28, 1, 0, 0],
  orange: [0xff3d0a, 0.42, 0, 0, 0],
  orangeDark: [0xb82a05, 0.6, 0, 0, 0],
  green: [0x0d8f45, 0.45, 0, 0, 0],
  capGreen: [0x0b4a33, 0.35, 0.1, 0, 0],
  white: [0xb9bcc2, 0.7, 0, 0, 0],
  chip: [0x0c0d10, 0.4, 0.1, 0, 0],
  trim: [0x1668e0, 0.35, 0, 0, 0],
  red: [0xd3121c, 0.38, 0, 0, 0],
  black: [0x0b0b0d, 0.45, 0, 0, 0],
  yellow: [0xf0b414, 0.4, 0, 0, 0],
  blue: [0x1b55d8, 0.4, 0, 0, 0],
  purple: [0x6a35b8, 0.4, 0, 0, 0],
  wireGreen: [0x1fa357, 0.4, 0, 0, 0],
  bamboo: [0xb98f4e, 0.42, 0, 0, 0],
  bambooNode: [0x7d5b2b, 0.55, 0, 0, 0],
  cord: [0x1c2566, 0.8, 0, 0, 0],
  lacquer: [0x0b1138, 0.34, 0.1, 0, 0],
  lacquerEdge: [0x1a2568, 0.2, 0.2, 0, 0],
  eye: [0x10141c, 0.12, 0.2, 0, 6],
  teeth: [0x020202, 0.95, 0, 0, 7],
  led: [0x0a2a18, 0.3, 0, 0, 8],
};

const NOISE = /* glsl */`
float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }`;

// One material for every hard part. `dim` darkens the inside while it's shut.
function partMaterial(U, dim) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, { uDim: dim });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSurf; varying vec4 vSurf; varying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = aSurf; vObj = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vSurf; varying vec3 vObj;
        uniform float uCount, uEye, uTeeth, uLed, uDim; uniform vec3 uCountCol, uEyeCol, uTeethCol;
        ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wearAmt = 0., grime = .5;
        if (vSurf.z > .01) {
          float big = n3(vObj * 11.), fine = n3(vObj * 75.) * .7 + n3(vObj * 230.) * .3, scr = n3(vObj * vec3(14., 260., 30.));
          grime = big * .6 + fine * .4;
          wearAmt = smoothstep(1.02 - vSurf.z * .66, 1.2 - vSurf.z * .5, big * .55 + fine * .5 + scr * .12);
          diffuseColor.rgb = mix(diffuseColor.rgb * (.8 + .4 * grime), vec3(.4, .41, .44), wearAmt * .7);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(mix(vSurf.x + (grime - .5) * .28, .55, wearAmt), .06, 1.);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mix(vSurf.y, 1., wearAmt);')
      .replace('#include <emissivemap_fragment>', `
        float g = vSurf.w;
        if (g > 7.5) totalEmissiveRadiance += vec3(.12, 1., .45) * 2.4 * uLed;
        else if (g > 6.5) totalEmissiveRadiance += uTeethCol * uTeeth;
        else if (g > 5.5) totalEmissiveRadiance += uEyeCol * uEye;
        else if (g > .5) totalEmissiveRadiance += uCountCol * smoothstep(g - 1., g - .8, uCount);`)
      .replace('#include <opaque_fragment>', 'outgoingLight = min((outgoingLight - totalEmissiveRadiance) * uDim, vec3(1.6)) + totalEmissiveRadiance;\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'sumo-part';
  return m;
}

// ------------------------------------------------------------------ builder
// Collects primitives with a finish, then merges them into one geometry.
const _m = new THREE.Matrix4(), _e = new THREE.Euler(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
class Part {
  constructor() { this.g = []; this.stack = [new THREE.Matrix4()]; }
  // run fn with everything it adds moved by this transform
  at(x, y, z, rx, ry, rz, fn) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(m)); fn(); this.stack.pop(); return this;
  }
  // finish: one entry of F, or [caps, sides] for extruded plates
  add(geo, finish, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
    const groups = Array.isArray(finish[0]) ? geo.groups.map((q) => ({ ...q })) : null;
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
    g.applyMatrix4(_m).applyMatrix4(this.stack[this.stack.length - 1]);
    const n = g.attributes.position.count, col = new Float32Array(n * 3), surf = new Float32Array(n * 4);
    const paint = (f, a, b) => { _c.set(f[0]); for (let i = a; i < b; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; surf[i * 4] = f[1]; surf[i * 4 + 1] = f[2]; surf[i * 4 + 2] = f[3]; surf[i * 4 + 3] = f[4]; } };
    if (groups) groups.forEach((q) => paint(finish[q.materialIndex ? 1 : 0], q.start, q.start + q.count)); else paint(finish, 0, n);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4));
    g.clearGroups(); g.morphAttributes = {};
    this.g.push(g); if (geo !== g) geo.dispose();
    return this;
  }
  rbox(w, h, d, r, f, ...t) { return this.add(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), f, ...t); }
  box(w, h, d, f, ...t) { return this.add(new THREE.BoxGeometry(w, h, d), f, ...t); }
  cyl(r, h, seg, f, ...t) { return this.add(new THREE.CylinderGeometry(r, r, h, seg), f, ...t); }
  lathe(pts, seg, f, ...t) { return this.add(new THREE.LatheGeometry(pts.map((q) => new THREE.Vector2(...q)), seg), f, ...t); }
  wire(pts, r, f, seg = 18, rad = 6) { return this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q))), seg, r, rad), f); }
  // a pan-head Phillips screw whose head points along +y
  screw(r, x, y, z, rx = 0, ry = 0, rz = 0, turn = 0.4) {
    return this.at(x, y, z, rx, ry, rz, () => {
      this.lathe([[r * 1.35, 0], [r * 1.35, r * 0.12], [r, r * 0.16], [r * 0.98, r * 0.4], [r * 0.75, r * 0.62], [0.0001, r * 0.72]], 18, F.screw);
      this.box(r * 1.05, r * 0.1, r * 0.22, F.slot, 0, r * 0.7, 0, 0, turn, 0);
      this.box(r * 0.22, r * 0.1, r * 1.05, F.slot, 0, r * 0.7, 0, 0, turn, 0);
    });
  }
  hex(r, h, ...t) { return this.add(new THREE.CylinderGeometry(r, r, h, 6).toNonIndexed(), F.zinc, ...t); }
  build() { const g = mergeGeometries(this.g); this.g.forEach((q) => q.dispose()); this.g = null; return g; }
}
const plate = (shape, depth, bevel = 0.0035, curve = 10) =>
  new THREE.ExtrudeGeometry(shape, { depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: curve }).translate(0, 0, bevel);
const poly = (pts) => new THREE.Shape(pts.map((q) => new THREE.Vector2(...q)));
const hole = (pts) => new THREE.Path(pts.map((q) => new THREE.Vector2(...q)));

// ----------------------------------------------------------------- textures
// Square letters on a 5 x 5 grid, like seal script, so no font is needed.
const GLYPH = {
  S: ['11111', '10000', '11111', '00001', '11111'], U: ['10001', '10001', '10001', '10001', '11111'],
  M: ['11111', '10101', '10101', '10101', '10101'], O: ['11111', '10001', '10001', '10001', '11111'],
  H: ['10001', '10001', '11111', '10001', '10001'], T: ['11111', '00100', '00100', '00100', '00100'],
  2: ['11111', '00001', '11111', '10000', '11111'], 0: ['11111', '10001', '10101', '10001', '11111'],
  4: ['10001', '10001', '11111', '00001', '00001'],
};
function glyph(g, ch, x, y, w, h) {
  const cw = w / 5, chh = h / 5, on = (r, c) => GLYPH[ch][r]?.[c] === '1';
  const t = 0.76; // stroke weight within a cell
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) if (on(r, c)) {
    const px = x + (c + (1 - t) / 2) * cw, py = y + (r + (1 - t) / 2) * chh;
    g.fillRect(px, py, cw * t + (on(r, c + 1) ? cw * (1 - t) + 1 : 0), chh * t);
    if (on(r + 1, c)) g.fillRect(px, py, cw * t, chh * t + chh * (1 - t) + 1);
  }
}
// The robot's face as a crest: three windows over a row of teeth, in a circle.
function crest(g, cx, cy, rx, ry, ink, cloth) {
  g.fillStyle = ink; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, TAU); g.fill();
  g.fillStyle = cloth; g.beginPath(); g.ellipse(cx, cy, rx * 0.88, ry * 0.88, 0, 0, TAU); g.fill();
  g.fillStyle = ink;
  for (let i = -1; i <= 1; i++) g.fillRect(cx + i * rx * 0.42 - rx * 0.13, cy - ry * 0.3, rx * 0.26, ry * 0.2);
  for (let i = 0; i < 6; i++) { const x = cx + (i - 2.5) * rx * 0.24; g.beginPath(); g.moveTo(x - rx * 0.1, cy + ry * 0.42); g.lineTo(x + rx * 0.1, cy + ry * 0.42); g.lineTo(x, cy + ry * 0.06); g.fill(); }
}
const bannerTexture = () => canvasTexture(1024, 1024, (g, W, H) => {
  const R = rng(5);
  [['SUMO', '#1d2f9c', '#111a5c', '#f1e6cc'], ['2024', '#e9dcbc', '#d3c092', '#16206e']].forEach(([word, a, b, ink], i) => {
    const x0 = i * 512, gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(x0, 0, 512, H);
    crest(g, x0 + 256, 118, 180, 84, ink, a);
    g.fillStyle = ink;
    [...word].forEach((ch, k) => glyph(g, ch, x0 + 96, 236 + k * 163, 320, 126));
    // bottom: a double row of teeth, dyed
    for (let k = 0; k < 8; k++) { const x = x0 + k * 64; g.beginPath(); g.moveTo(x + 4, 1000); g.lineTo(x + 60, 1000); g.lineTo(x + 32, 906); g.fill(); }
    g.globalAlpha = 0.5; g.fillRect(x0, 1006, 512, 5); g.globalAlpha = 1;
    // hem stitches and weave
    g.strokeStyle = ink; g.globalAlpha = 0.45; g.lineWidth = 5; g.setLineDash([10, 9]); g.strokeRect(x0 + 18, 14, 476, H - 28); g.setLineDash([]);
    for (let k = 0; k < 500; k++) { g.globalAlpha = 0.05 * R(); g.fillStyle = R() > 0.5 ? '#fff' : '#000'; g.fillRect(x0, R() * H, 512, 1.5); g.fillRect(x0 + R() * 512, 0, 2.5, H); }
    g.globalAlpha = 1;
  });
});

// Small printed things in one atlas, 4 x 4 cells of 256 px.
const CELL = { wrap: [0, 0], pcb: [1, 0], esp: [2, 0], buck: [3, 0], ir: [0, 1], bread: [1, 1], can: [2, 1], plate: [3, 1] };
const atlasTexture = () => canvasTexture(1024, 512, (g) => {
  const R = rng(9);
  const cell = (name, fn) => { const [c, r] = CELL[name]; g.save(); g.translate(c * 256, r * 256); g.beginPath(); g.rect(0, 0, 256, 256); g.clip(); fn(); g.restore(); };
  const traces = (base, line, n) => {
    g.fillStyle = base; g.fillRect(0, 0, 256, 256); g.strokeStyle = line; g.lineWidth = 2;
    for (let i = 0; i < n; i++) { let x = R() * 256, y = R() * 256; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 4; k++) { const d = 14 + R() * 46, a = Math.floor(R() * 8) * Math.PI / 4; x += Math.cos(a) * d; y += Math.sin(a) * d; g.lineTo(x, y); } g.stroke(); g.fillStyle = '#d9c27a'; g.beginPath(); g.arc(x, y, 3, 0, TAU); g.fill(); }
  };
  const silk = (n) => { g.fillStyle = 'rgba(255,255,255,.85)'; g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.5; for (let i = 0; i < n; i++) { const x = 10 + R() * 210, y = 10 + R() * 220; g.fillRect(x, y, 12 + R() * 16, 3); if (R() > 0.5) g.strokeRect(x, y + 7, 22, 12); } };
  cell('wrap', () => { // shrink wrap on a cell: u runs round it, v along it
    g.fillStyle = '#0b86d6'; g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#0a6fb4'; g.fillRect(0, 0, 256, 7); g.fillRect(0, 249, 256, 7);
    g.fillStyle = '#eaf6ff'; g.font = '700 26px sans-serif';
    for (const x of [30, 158]) { g.save(); g.translate(x, 40); g.rotate(Math.PI / 2); g.fillText('18650', 0, 0); g.font = '500 17px sans-serif'; g.fillText('3.7 V', 84, 0); g.font = '700 26px sans-serif'; g.fillRect(150, -9, 26, 3); g.restore(); }
  });
  cell('pcb', () => { traces('#08743a', '#0c9049', 46); silk(10); });
  cell('esp', () => { traces('#0d0f14', '#1d222c', 30); silk(12); g.fillStyle = '#d9b354'; for (let i = 0; i < 15; i++) { g.fillRect(6 + i * 17, 4, 9, 9); g.fillRect(6 + i * 17, 243, 9, 9); } });
  cell('buck', () => { traces('#101a3c', '#22316a', 24); silk(9); });
  cell('ir', () => { traces('#b3121b', '#d42a2f', 16); silk(12); });
  cell('bread', () => { g.fillStyle = '#eceef0'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#7b8087'; for (let x = 0; x < 20; x++) for (let y = 0; y < 12; y++) g.fillRect(8 + x * 12.4, 10 + y * 20, 5, 5); g.fillStyle = '#c9cdd2'; g.fillRect(0, 122, 256, 10); });
  cell('can', () => { g.fillStyle = '#b9bec6'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#4b5059'; g.font = '700 44px sans-serif'; g.fillText('ESP32', 50, 110); g.fillRect(50, 134, 150, 5); g.fillRect(50, 150, 110, 5); });
});
// remap a geometry's uv into an atlas cell
function inCell(geo, name) {
  const [c, r] = CELL[name], uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (c + 0.01 + uv.getX(i) * 0.98) / 4, 1 - (r + 0.01 + (1 - uv.getY(i)) * 0.98) / 2);
  return geo;
}

// The top of the ring, seen from above: packed clay, brushed sand outside the
// bales, start lines, and tyre marks from earlier bouts.
function clayTextures(size, D) {
  const S = size, px = (v) => (v / D + 0.5) * S, len = (v) => v / D * S;
  const draw = (bump) => (g) => {
    const R = rng(21);
    g.fillStyle = bump ? '#808080' : '#b98e54'; g.fillRect(0, 0, S, S);
    if (!bump) {
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      gr.addColorStop(0, '#d2b27e'); gr.addColorStop(0.7, '#c0a06d'); gr.addColorStop(0.86, '#b39260'); gr.addColorStop(1, '#94764c');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
    }
    // mottled patches, then grit
    for (let i = 0; i < 260; i++) { const r = 10 + R() * 70, x = R() * S, y = R() * S, q = g.createRadialGradient(x, y, 0, x, y, r), v = R() > 0.5; const c = bump ? (v ? '160,160,160' : '95,95,95') : (v ? '226,190,130' : '122,86,44'); q.addColorStop(0, `rgba(${c},.13)`); q.addColorStop(1, `rgba(${c},0)`); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); }
    for (let i = 0; i < 16000; i++) { const v = R(); g.fillStyle = v > 0.5 ? `rgba(255,232,190,${0.1 + R() * 0.25})` : `rgba(70,44,16,${0.1 + R() * 0.3})`; const s = 0.6 + R() * 1.6; g.fillRect(R() * S, R() * S, s, s); }
    // straw flecks trodden into the clay
    for (let i = 0; i < 420; i++) { const x = R() * S, y = R() * S, a = R() * TAU, l = 4 + R() * 12; g.strokeStyle = bump ? 'rgba(230,230,230,.5)' : `rgba(244,214,140,${0.25 + R() * 0.4})`; g.lineWidth = 1 + R(); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
    // sand swept in circles outside the ring
    for (let r = RING - 0.02; r < 1.085; r += 0.0085) { g.strokeStyle = bump ? (Math.round(r / 0.0085) % 2 ? 'rgba(255,255,255,.4)' : 'rgba(0,0,0,.4)') : `rgba(${R() > 0.5 ? '240,214,166' : '92,68,36'},.2)`; g.lineWidth = len(0.0045); g.beginPath(); g.arc(S / 2, S / 2, len(r), 0, TAU); g.stroke(); }
    // tyre marks: pairs of arcs with tread
    const track = (cx, cz, r, a0, a1, al) => { for (const o of [-0.27, 0.27]) { if (r + o < 0.02) continue;
      g.strokeStyle = bump ? `rgba(60,60,60,${al})` : `rgba(58,36,16,${al * 0.55})`; g.lineWidth = len(0.135); g.setLineDash([len(0.017), len(0.013)]); g.beginPath(); g.arc(px(cx), px(cz), len(r + o), a0, a1); g.stroke(); g.setLineDash([]); } };
    track(0.95, 0.1, 0.9, 1.9, 3.5, 0.5); track(-0.75, 0.9, 1.0, -1.3, -0.1, 0.42); track(0.1, -1.2, 1.15, 0.9, 2.0, 0.35); track(0, 0, 0.3, 0, 5.4, 0.3);
    // start lines, painted and a little scuffed
    g.save(); g.globalCompositeOperation = 'source-over';
    for (const z of [-0.6, 0.6]) { g.fillStyle = bump ? 'rgba(170,170,170,1)' : '#f4efe4'; g.fillRect(px(-0.21), px(z - 0.021), len(0.42), len(0.042)); for (let i = 0; i < 90; i++) { g.fillStyle = bump ? 'rgba(110,110,110,.7)' : 'rgba(186,146,90,.75)'; g.fillRect(px(-0.21 + R() * 0.42), px(z - 0.021 + R() * 0.042), 1 + R() * 5, 1 + R() * 2); } }
    g.restore();
  };
  return [canvasTexture(S, S, draw(false)), canvasTexture(S, S, draw(true), { color: false })];
}
const strawTexture = () => canvasTexture(256, 256, (g) => { // u along the bale
  const R = rng(3); g.fillStyle = '#a97f3a'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1500; i++) { const v = R(); g.strokeStyle = v > 0.62 ? `rgba(250,224,150,${0.3 + R() * 0.6})` : v > 0.3 ? `rgba(206,160,80,${0.5 + R() * 0.4})` : `rgba(76,48,14,${0.3 + R() * 0.45})`; g.lineWidth = 0.8 + R() * 1.6; const x = R() * 256 - 40, y = R() * 256, l = 40 + R() * 120; g.beginPath(); g.moveTo(x, y); g.lineTo(x + l, y + (R() - 0.5) * 12); g.stroke(); }
});

// ------------------------------------------------------------------- robot
// Robot space: front is +z, wheels touch y = 0, about 0.7 wide.
const SIDE_X = 0.326, LID = { y: 0.394, z: 0.268, a: 0.166, len: 0.588 }, HINGE = { y: 0.116, z: 0.279 };

function sideGeometry(sx) {
  const P = new Part(), s = new THREE.Shape();
  s.moveTo(-0.315, 0.03); s.lineTo(-0.322, 0.5); s.lineTo(0.17, 0.5); s.absarc(0.17, 0.395, 0.105, Math.PI / 2, 0, true);
  s.lineTo(0.288, 0.142); s.lineTo(0.262, 0.138); s.lineTo(0.262, 0.112); s.lineTo(0.295, 0.108); s.lineTo(0.346, 0.03); s.closePath();
  const hp = new THREE.Path(); hp.absarc(-0.292, 0.372, 0.011, 0, TAU, true); s.holes.push(hp);
  P.add(plate(s, 0.013).rotateY(-Math.PI / 2), [F.steel, F.edge], 0.0065, 0, 0);
  P.add(new THREE.TorusGeometry(0.012, 0.0022, 6, 18), F.zinc, sx * 0.0068, 0.372, -0.292, 0, Math.PI / 2, 0);
  [[0.205, 0.405, 0.3], [-0.075, 0.448, 0.9], [0.236, 0.186, 0.1], [0.262, 0.066, 0.6]].forEach(([z, y, a]) => P.screw(0.0155, sx * 0.0065, y, z, 0, 0, -sx * Math.PI / 2, a));
  return P.build();
}

function frontGeometry() { // origin on the hinge line
  const P = new Part(), w = 0.316, s = poly([[-w, 0.036], [-w + 0.036, 0.036], [-w + 0.036, 0], [w - 0.036, 0], [w - 0.036, 0.036], [w, 0.036], [w, 0.272], [-w, 0.272]]);
  for (const x of [-0.135, 0, 0.135]) s.holes.push(hole([[x - 0.036, 0.012], [x - 0.036, 0.05], [x + 0.036, 0.05], [x + 0.036, 0.012]]));
  P.add(plate(s, 0.011), [F.steel, F.edge], 0, 0, -0.0055);
  // stiffening rib and clips you only see once it's open
  P.box(0.5, 0.008, 0.012, F.inner, 0, 0.2, -0.012);
  for (const x of [-0.24, 0.24]) P.rbox(0.03, 0.03, 0.02, 0.004, F.plastic, x, 0.235, -0.015);
  return P.build();
}

function lidGeometry(prints) { // origin at the front edge, already sloped
  const P = new Part();
  P.at(0, 0, 0, LID.a, 0, 0, () => {
    P.add(plate(poly([[-0.316, 0], [0.316, 0], [0.316, LID.len], [-0.316, LID.len]]), 0.011), [F.steel, F.edge], 0, 0.0055, 0, -Math.PI / 2);
    P.rbox(0.62, 0.02, 0.008, 0.003, F.edge, 0, -0.008, 0.002);
    // two three-cell holders, two cells in each, like the real one
    for (const sx of [-1, 1]) P.at(sx * 0.108, 0.0065, -0.165, 0, sx * -0.02, 0, () => {
      const W = 0.208, D = 0.29;
      P.box(W, 0.008, D, F.plastic, 0, 0.004, 0);
      const wall = new THREE.Shape(); const hw = W / 2, c = 0.012, h = 0.058;
      wall.moveTo(-hw, 0); wall.lineTo(hw, 0); wall.lineTo(hw, h - c); wall.absarc(hw - c, h - c, c, 0, Math.PI / 2, false); wall.lineTo(-hw + c, h); wall.absarc(-hw + c, h - c, c, Math.PI / 2, Math.PI, false);
      for (const z of [-D / 2, D / 2 - 0.011]) P.add(plate(wall, 0.011, 0.002, 5), F.plastic, 0, 0, z);
      for (const x of [-hw + 0.004, hw - 0.004]) { P.rbox(0.008, 0.03, D, 0.002, F.plastic, x, 0.015, 0); P.rbox(0.008, 0.05, 0.07, 0.002, F.plastic, x, 0.025, 0.085); P.rbox(0.008, 0.05, 0.07, 0.002, F.plastic, x, 0.025, -0.085); }
      for (const x of [-0.033, 0.033]) P.box(0.006, 0.02, D - 0.03, F.plastic, x, 0.012, 0);
      for (let k = -1; k <= 1; k++) { // contacts: brass rivets outside, tab inside
        P.cyl(0.0068, 0.004, 12, F.brass, k * 0.066, 0.034, D / 2 + 0.001, Math.PI / 2); P.cyl(0.0032, 0.007, 8, F.zinc, k * 0.066, 0.034, D / 2 + 0.002, Math.PI / 2);
        P.box(0.02, 0.026, 0.003, F.zinc, k * 0.066, 0.03, D / 2 - 0.0125);
      }
      P.box(0.003, 0.016, 0.002, F.slot, 0.031, 0.034, D / 2 + 0.0008);
      const cells = sx < 0 ? [0, 1] : [-1, 0], empty = sx < 0 ? -1 : 1;
      for (const k of cells) {
        const cell = inCell(new THREE.CylinderGeometry(0.0305, 0.0305, 0.232, 28, 1, true), 'wrap').rotateY(k * 1.3 + sx).rotateX(Math.PI / 2).translate(k * 0.066, 0.041, 0.006);
        cell.applyMatrix4(P.stack[P.stack.length - 1]); prints.push(cell);
        for (const e of [-1, 1]) { P.lathe([[0.0305, 0], [0.029, 0.003], [0.025, 0.0036], [0.0245, 0.001], [0.0001, 0.001]], 24, F.blue, k * 0.066, 0.041, 0.006 + e * 0.116, e * Math.PI / 2); P.cyl(e > 0 ? 0.011 : 0.022, 0.006, 16, F.zinc, k * 0.066, 0.041, 0.006 + e * 0.118, Math.PI / 2); }
      }
      for (const [x, z0, l] of [[empty * 0.066, -D / 2 + 0.012, 0.042]]) { // the bare spring in the empty slot
        const pts = []; for (let i = 0; i <= 66; i++) { const u = i / 66, a = u * TAU * 5, r = lerp(0.021, 0.011, u); pts.push([x + Math.cos(a) * r, 0.034 + Math.sin(a) * r, z0 + u * l]); }
        P.wire(pts, 0.0016, F.zinc, 120, 5);
      }
    });
    for (const x of [-0.27, 0.27]) P.screw(0.011, x, 0.0055, -0.5, 0, 0, 0, x);
  });
  return P.build();
}

function baseGeometry() { // floor plate, blade and glow behind the teeth
  const P = new Part(), r = 0.018, w = 0.358, z0 = -0.345, z1 = 0.4, s = new THREE.Shape();
  s.moveTo(-w + r, z0); s.lineTo(w - r, z0); s.absarc(w - r, z0 + r, r, -Math.PI / 2, 0, false); s.lineTo(w, z1 - r); s.absarc(w - r, z1 - r, r, 0, Math.PI / 2, false); s.lineTo(-w + r, z1); s.absarc(-w + r, z1 - r, r, Math.PI / 2, Math.PI, false); s.lineTo(-w, z0 + r); s.absarc(-w + r, z0 + r, r, Math.PI, Math.PI * 1.5, false);
  P.add(plate(s, 0.015).rotateX(Math.PI / 2), [F.steel, F.edge], 0, 0.031, 0);
  const L = 0.112, b = poly([[-0.313, 0], [0.313, 0], [0.313, L], [-0.313, L]]), n = 16;
  for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * 0.0378; b.holes.push(hole([[x - 0.0148, 0.026], [x, 0.082], [x + 0.0148, 0.026]])); }
  P.at(0, 0.03, 0.356, -0.66, 0, 0, () => { P.add(plate(b, 0.009, 0.0015), [F.steel, F.edge]); P.box(0.6, 0.064, 0.002, F.teeth, 0, 0.054, -0.006); });
  for (const x of [-0.3, 0.3]) for (const z of [-0.3, 0.2]) P.hex(0.011, 0.01, x, 0.036, z, 0, x);
  return P.build();
}

function coreGeometry(prints) { // everything bolted inside
  const P = new Part(), shelf = 0.268;
  const print = (geo, name) => prints.push(inCell(geo.index ? geo.toNonIndexed() : geo, name));
  const board = (w, d, x, y, z, name, ry = 0) => { P.at(x, y, z, 0, ry, 0, () => { P.box(w, 0.007, d, F.chip, 0, 0, 0); print(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(0, 0.0038, 0).applyMatrix4(P.stack[P.stack.length - 1]), name); }); };
  // shelf
  P.add(plate(poly([[-0.312, -0.3], [0.312, -0.3], [0.312, 0.21], [-0.312, 0.21]]), 0.01, 0.002).rotateX(Math.PI / 2), [F.steel, F.edge], 0, shelf, 0);
  for (const x of [-0.29, 0.29]) for (const z of [-0.27, 0.18]) P.cyl(0.009, 0.23, 10, F.darkMetal, x, 0.146, z);
  // drive: divider plates, two gear motors nose to nose, threaded rods and nuts
  const wy = 0.128, wz = -0.05;
  for (const sx of [-1, 1]) {
    P.add(plate(poly([[-0.23, 0], [0.15, 0], [0.15, 0.225], [-0.23, 0.225]]), 0.01, 0.002).rotateY(-Math.PI / 2), [F.steel, F.edge], sx * 0.128 + 0.005, 0.032, 0);
    const rz = Math.PI / 2;
    P.cyl(0.058, 0.05, 30, F.darkMetal, sx * 0.095, wy, wz, 0, 0, rz);
    P.lathe([[0.02, -0.004], [0.083, -0.004], [0.085, 0], [0.083, 0.004], [0.02, 0.004]], 36, F.zinc, sx * 0.03, wy, wz, 0, 0, rz);
    P.cyl(0.07, 0.036, 30, F.plastic, sx * 0.053, wy, wz, 0, 0, rz);
    P.rbox(0.05, 0.05, 0.05, 0.008, F.plastic, sx * 0.055, wy + 0.055, wz + 0.05);
    P.cyl(0.013, 0.05, 12, F.zinc, sx * 0.15, wy, wz, 0, 0, rz);
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; P.hex(0.0055, 0.005, sx * 0.0245, wy + Math.cos(a) * 0.07, wz + Math.sin(a) * 0.07, 0, 0, rz); }
    for (const z of [-0.19, 0.09]) { P.hex(0.018, 0.013, sx * 0.14, 0.076, z, 0, 0, rz); P.hex(0.018, 0.013, sx * 0.112, 0.076, z, 0, 0, rz); P.cyl(0.022, 0.03, 16, F.plastic, sx * 0.095, 0.076, z, 0, 0, rz); }
    for (const z of [-0.29, 0.215]) { // line sensors that look at the edge of the ring
      board(0.13, 0.04, sx * 0.215, 0.042, z, 'ir'); P.cyl(0.007, 0.008, 12, F.zinc, sx * 0.215, 0.049, z);
      for (let i = 0; i < 4; i++) P.box(0.0025, 0.0025, 0.022, F.brass, sx * 0.17 + i * 0.006, 0.05, z - 0.02);
    }
  }
  for (const z of [-0.19, 0.09]) { P.cyl(0.0085, 0.3, 12, F.zinc, 0, 0.076, z, 0, 0, Math.PI / 2); for (let i = 0; i < 22; i++) P.add(new THREE.TorusGeometry(0.0088, 0.0012, 4, 10), F.darkMetal, -0.075 + i * 0.0072, 0.076, z, 0, Math.PI / 2); }
  // opponent sensors: three modules behind the windows in the front panel
  for (const x of [-0.135, 0, 0.135]) {
    P.rbox(0.085, 0.05, 0.014, 0.004, F.plastic, x, 0.148, 0.246); P.box(0.02, 0.09, 0.006, F.inner, x, 0.225, 0.243);
    for (const dx of [-0.018, 0.018]) { P.cyl(0.0145, 0.014, 20, F.darkMetal, x + dx, 0.148, 0.257, Math.PI / 2); P.add(new THREE.SphereGeometry(0.0118, 18, 8, 0, TAU, 0, Math.PI / 2), F.eye, x + dx, 0.148, 0.2625, Math.PI / 2, 0, 0, 1, 0.55, 1); }
  }
  // motor driver, green, with terminals and two capacitors
  const y = shelf + 0.012;
  board(0.27, 0.19, -0.155, y, -0.15, 'pcb');
  for (let i = 0; i < 6; i++) { const x = -0.265 + i * 0.044; P.rbox(0.04, 0.036, 0.032, 0.003, F.green, x, y + 0.022, -0.226); P.cyl(0.0085, 0.004, 12, F.zinc, x, y + 0.041, -0.226); P.box(0.013, 0.002, 0.003, F.slot, x, y + 0.0435, -0.226, 0, i * 0.7); P.box(0.018, 0.016, 0.004, F.slot, x, y + 0.014, -0.241); }
  for (const x of [-0.2, -0.15]) { P.cyl(0.0215, 0.062, 22, F.capGreen, x, y + 0.036, -0.15); P.cyl(0.0195, 0.0025, 22, F.zinc, x, y + 0.0675, -0.15); P.box(0.03, 0.001, 0.0016, F.slot, x, y + 0.069, -0.15, 0, 0.5); P.box(0.0016, 0.001, 0.03, F.slot, x, y + 0.069, -0.15, 0, 0.5); }
  for (let i = 0; i < 4; i++) { P.rbox(0.03, 0.04, 0.01, 0.002, F.chip, -0.265 + i * 0.038, y + 0.03, -0.085); P.box(0.03, 0.022, 0.003, F.zinc, -0.265 + i * 0.038, y + 0.052, -0.079); }
  for (let i = 0; i < 9; i++) P.box(0.003, 0.055, 0.1, F.zinc, -0.095 + i * 0.0065, y + 0.031, -0.14);
  P.box(0.062, 0.006, 0.1, F.zinc, -0.069, y + 0.008, -0.14);
  // breadboard with the ESP32 on it
  P.rbox(0.26, 0.026, 0.15, 0.004, F.white, 0.15, y + 0.01, -0.06); print(new THREE.PlaneGeometry(0.25, 0.14).rotateX(-Math.PI / 2).translate(0.15, y + 0.0238, -0.06), 'bread');
  board(0.2, 0.09, 0.15, y + 0.043, -0.06, 'esp');
  for (let i = 0; i < 15; i++) for (const z of [-0.099, -0.021]) { P.box(0.003, 0.02, 0.003, F.brass, 0.066 + i * 0.012, y + 0.033, z); P.box(0.008, 0.007, 0.008, F.chip, 0.066 + i * 0.012, y + 0.036, z); }
  P.rbox(0.062, 0.012, 0.056, 0.002, F.zinc, 0.2, y + 0.052, -0.06); print(new THREE.PlaneGeometry(0.056, 0.05).rotateX(-Math.PI / 2).translate(0.2, y + 0.0585, -0.06), 'can');
  for (let i = 0; i < 5; i++) P.box(0.0025, 0.001, 0.05, F.brass, 0.236 + i * 0.0032, y + 0.0475, -0.06);
  for (const z of [-0.08, -0.04]) P.rbox(0.022, 0.012, 0.026, 0.004, F.zinc, 0.057, y + 0.052, z);
  P.box(0.016, 0.005, 0.016, F.chip, 0.12, y + 0.049, -0.06); for (const z of [-0.082, -0.038]) P.box(0.007, 0.005, 0.007, F.led, 0.1, y + 0.049, z);
  // step-down converter
  board(0.17, 0.08, 0.17, y, -0.22, 'buck');
  P.rbox(0.045, 0.03, 0.045, 0.006, F.chip, 0.175, y + 0.018, -0.22); P.rbox(0.032, 0.036, 0.014, 0.002, F.trim, 0.178, y + 0.022, -0.188); P.cyl(0.004, 0.004, 10, F.brass, 0.186, y + 0.041, -0.188);
  for (const x of [0.108, 0.232]) { P.cyl(0.0165, 0.034, 20, F.zinc, x, y + 0.024, -0.218); P.box(0.034, 0.006, 0.034, F.chip, x, y + 0.006, -0.218); P.box(0.02, 0.0008, 0.032, F.chip, x + 0.004, y + 0.0416, -0.218, 0, 0, 0, 0.5, 1, 0.8); }
  P.box(0.006, 0.005, 0.006, F.led, 0.14, y + 0.007, -0.193);
  // looms: a rainbow from the ESP32 to the driver, power loops, motor leads
  const R = rng(4);
  [F.blue, F.yellow, F.wireGreen, F.purple, F.orange, F.blue, F.red, F.black].forEach((f, i) => { const x0 = 0.08 + i * 0.019, x1 = -0.27 + i * 0.028, k = 0.045 + R() * 0.03; P.wire([[x0, y + 0.045, -0.021], [x0 - 0.01, y + 0.075 + k * 0.4, 0.01 + R() * 0.03], [(x0 + x1) / 2, y + 0.055 + k, 0.03 + R() * 0.05], [x1 + 0.02, y + 0.06 + k * 0.4, -0.02], [x1, y + 0.02, -0.066]], 0.0042, f, 26); });
  [[F.yellow, -0.135], [F.orange, 0], [F.wireGreen, 0.135]].forEach(([f, x], i) => { for (const d of [-0.012, 0, 0.012]) P.wire([[x + d, 0.2, 0.236], [x + d, shelf + 0.03, 0.228], [lerp(x, 0.15, 0.6) + d, y + 0.07 + i * 0.008, 0.1], [0.12 + i * 0.03 + d, y + 0.045, -0.018]], 0.0036, d === 0 ? f : d < 0 ? F.red : F.black, 20); });
  P.wire([[-0.09, y + 0.02, -0.245], [-0.06, y + 0.03, -0.31], [0.02, y + 0.06, -0.3], [0.08, y + 0.012, -0.24]], 0.0055, F.red);
  P.wire([[-0.13, y + 0.02, -0.245], [-0.1, y + 0.01, -0.325], [0.03, y + 0.035, -0.32], [0.09, y + 0.01, -0.25]], 0.0055, F.black);
  for (const sx of [-1, 1]) { const x = sx < 0 ? -0.265 : -0.177; P.wire([[x, y + 0.02, -0.245], [x + sx * 0.02, 0.24, -0.32], [sx * 0.09, 0.15, -0.27], [sx * 0.06, wy + 0.06, wz - 0.03]], 0.0055, F.red); P.wire([[x + 0.044, y + 0.02, -0.245], [x + sx * 0.04, 0.23, -0.312], [sx * 0.075, 0.14, -0.25], [sx * 0.05, wy + 0.05, wz - 0.05]], 0.0055, F.black); }
  return P.build();
}

function wheelGeometry(seg) { // axle along x
  const P = new Part(), r = 0.128, w = 0.062, rz = Math.PI / 2;
  P.lathe([[r - 0.02, -w], [r - 0.004, -w], [r, -w + 0.004], [r + 0.0005, 0], [r, w - 0.004], [r - 0.004, w], [r - 0.02, w]], seg, F.orange, 0, 0, 0, 0, 0, rz);
  P.lathe([[r - 0.018, w], [r - 0.024, w - 0.02], [r - 0.024, -w + 0.02], [r - 0.018, -w]], seg, F.orangeDark, 0, 0, 0, 0, 0, rz);
  for (const s of [-1, 1]) {
    P.at(s * (w - 0.024), 0, 0, 0, 0, 0, () => {
      P.cyl(0.03, 0.03, 24, F.zinc, 0, 0, 0, 0, 0, rz); P.hex(0.017, 0.012, s * 0.018, 0, 0, 0, 0, rz);
      for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; P.rbox(0.014, 0.082, 0.03, 0.004, F.orange, 0, Math.cos(a) * 0.066, Math.sin(a) * 0.066, a); }
    });
  }
  return P.build();
}

// Battery leads, drawn shut and open. Both have the same vertices, so the
// open one is a morph target and the wires follow the lid.
const LIFT = 0.4; // how high the lid floats
function leadsGeometry() {
  const make = (up) => {
    const P = new Part();
    [[-0.175, F.red, -0.03, 0.006], [-0.155, F.black, -0.022, -0.004], [0.052, F.red, -0.002, 0.012], [0.072, F.black, -0.03, 0.002]].forEach(([x, f, dx, dz], i) => {
      const y0 = LID.y + 0.014 + up, z0 = LID.z - 0.012, yb = 0.074, zb = 0.342, end = i < 2 ? -0.088 + i * -0.03 : -0.02 + (i - 3) * 0.012;
      const pts = [[x, y0, z0]];
      const mids = up ? [[0.12, 0.06], [0.4, 0.13], [0.72, 0.14], [0.92, 0.09]] : [[0.05, 0.045], [0.35, 0.075], [0.65, 0.06], [0.9, 0.022]];
      mids.forEach(([u, out], k) => pts.push([lerp(x, end, smooth(u)) + dx * Math.sin(u * 5), lerp(y0, yb, u) - (k === 0 ? 0.004 : 0), lerp(z0, zb, u) + out + dz]));
      pts.push([end, yb, zb]);
      P.wire(pts, 0.0046, f, 40, 7);
    });
    return P.build();
  };
  const g = make(0), o = make(LIFT);
  g.morphAttributes.position = [o.attributes.position]; g.morphAttributes.normal = [o.attributes.normal];
  return g;
}

// ------------------------------------------------------------------- scene
function ringParts(low) {
  const P = new Part();
  // lacquered base with a brass line, and a band of teeth used as lights
  P.lathe([[0.0001, 0.002], [1.2, 0.002], [1.225, 0.01], [1.235, 0.024], [1.235, 0.086], [1.225, 0.1], [1.2, 0.106], [1.0, 0.106]], low ? 72 : 120, F.lacquer);
  P.add(new THREE.TorusGeometry(1.19, 0.0055, 6, low ? 72 : 120), F.brass, 0, 0.106, 0, Math.PI / 2);
  P.add(new THREE.TorusGeometry(1.236, 0.004, 6, low ? 72 : 120), F.brass, 0, 0.02, 0, Math.PI / 2);
  const n = 100, tri = [[-0.024, 0], [0.024, 0], [0, 0.046]];
  for (let i = 0; i < n; i++) { // four runs of five steps, so a run faces you from any side
    const a = (i + 0.5) / n * TAU - Math.PI / 4, step = 5 - Math.floor((i % 25) / 5);
    P.add(plate(poly(tri), 0.005, 0.0012), [0x9a7430, 0.3, 0.9, 0, step], Math.sin(a) * 1.2335, 0.032, Math.cos(a) * 1.2335, 0, a, 0);
  }
  // cords round the bales
  const N = 20;
  for (let i = 0; i < N; i++) for (const k of low ? [0] : [-0.32, 0, 0.32]) {
    const a = (i + k) / N * TAU, r = RING + (i % 5 === 0 ? 0.05 : 0);
    for (const d of [-0.0045, 0.0045]) P.add(new THREE.TorusGeometry(0.0535, 0.0048, 5, 16, Math.PI * 1.1), F.cord, Math.sin(a + d) * r, TOP + 0.008, Math.cos(a + d) * r, 0, a + Math.PI, 0);
  }
  // bamboo poles for the banners
  for (const sx of [-1, 1]) P.at(sx * 0.93, 0.1, -0.72, 0, 0, 0, () => {
    P.lathe([[0.05, 0], [0.05, 0.03], [0.042, 0.04], [0.026, 0.044], [0.026, 0.07]], 24, F.brass);
    P.lathe([[0.0165, 0], [0.0155, 1.1], [0.013, 2.2]], 14, F.bamboo);
    for (let i = 1; i < 9; i++) P.add(new THREE.TorusGeometry(0.0158 - i * 0.0003, 0.003, 6, 16), F.bambooNode, 0, i * 0.245, 0, Math.PI / 2);
    P.add(new THREE.SphereGeometry(0.026, 18, 12), F.brass, 0, 2.215, 0);
    P.cyl(0.0085, 0.43, 10, F.bamboo, -sx * 0.195, 2.13, 0, 0, 0, Math.PI / 2); P.add(new THREE.SphereGeometry(0.0125, 10, 8), F.brass, -sx * 0.41, 2.13, 0);
    for (let i = 0; i < 6; i++) P.add(new THREE.TorusGeometry(0.0195, 0.0028, 5, 14), F.cord, -sx * 0.004, 0.74 + i * 0.262, 0, Math.PI / 2);
    for (let i = 0; i < 4; i++) P.add(new THREE.TorusGeometry(0.012, 0.0024, 5, 12), F.cord, -sx * (0.07 + i * 0.09), 2.127, 0, 0, Math.PI / 2);
  });
  return P.build();
}

function balesGeometry(low) {
  const N = 20, out = [], along = low ? 8 : 14, round = low ? 9 : 14;
  for (let i = 0; i < N; i++) {
    const arc = TAU / N * 0.955, a0 = i / N * TAU, r = RING + (i % 5 === 0 ? 0.05 : 0);
    const g = new THREE.PlaneGeometry(1, 1, along, round), p = g.attributes.position, uv = g.attributes.uv;
    for (let k = 0; k < p.count; k++) {
      const u = uv.getX(k), v = uv.getY(k) * TAU, e = Math.abs(u - 0.5) * 2;
      let rad = 0.05 * Math.pow(Math.max(0, 1 - Math.pow(e, 9)), 0.5);
      if (!low) for (const q of [0.18, 0.5, 0.82]) rad *= 1 - 0.09 * Math.exp(-(((u - q) / 0.035) ** 2)); // pinched by the cord
      const a = a0 + (u - 0.5) * arc, rr = r + Math.cos(v) * rad;
      p.setXYZ(k, Math.sin(a) * rr, TOP + 0.008 + Math.sin(v) * rad, Math.cos(a) * rr);
      uv.setXY(k, u + i * 0.37, uv.getY(k));
    }
    g.computeVertexNormals(); out.push(g);
  }
  // a three-strand rope where the clay meets the base
  const rope = new THREE.TorusGeometry(1.172, 0.03, low ? 7 : 11, low ? 220 : 460), p = rope.attributes.position, uv = rope.attributes.uv;
  for (let k = 0; k < p.count; k++) {
    const a = uv.getX(k) * TAU, v = uv.getY(k) * TAU, rad = 0.031 * (0.74 + 0.36 * Math.abs(Math.cos(v * 1.5 + a * 48))), rr = 1.172 + Math.cos(v) * rad;
    p.setXYZ(k, Math.sin(a) * rr, 0.128 + Math.sin(v) * rad, Math.cos(a) * rr); uv.setXY(k, a * 9 + v * 0.5, v / TAU * 0.8);
  }
  rope.computeVertexNormals(); out.push(rope);
  const m = mergeGeometries(out); out.forEach((g) => g.dispose()); return m;
}

// Bump mapping divides by zero on sliver triangles, and one bad pixel is enough
// for bloom to white out the screen. Fall back to the plain normal there.
const safeBump = (m) => {
  m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (!(dot(normal, normal) > .5)) normal = nonPerturbedNormal;'); };
  m.customProgramCacheKey = () => 'sumo-bump';
  return m;
};
const FX_TAIL = '#include <tonemapping_fragment>\n#include <colorspace_fragment>';

export function createObject(theme, { quality = 'high' } = {}) {
  const low = quality === 'low';
  const group = new THREE.Group(); group.name = 'piece:sumo';
  const U = {
    uCount: { value: 0 }, uEye: { value: 0.6 }, uTeeth: { value: 0 }, uLed: { value: 0.5 },
    uCountCol: { value: new THREE.Color(BLUE).multiplyScalar(2.2) }, uEyeCol: { value: new THREE.Color(BLUE) }, uTeethCol: { value: new THREE.Color(ORANGE) },
  };
  const matOut = partMaterial(U, { value: 1 }), inside = { value: 0.4 }, matIn = partMaterial(U, inside);
  const mesh = (geo, mat, parent = group, noShadow = false) => { const o = new THREE.Mesh(geo, mat); if (noShadow) { o.userData.noShadow = true; o.castShadow = o.receiveShadow = false; } parent.add(o); return o; };

  // ---- the ring
  mesh(ringParts(low), matOut);
  const D = 2.3, [clay, clayBump] = clayTextures(low ? 512 : 1024, D);
  const mound = new THREE.LatheGeometry([[1.165, 0.1], [1.156, 0.13], [1.147, 0.16], [1.138, 0.19], [1.13, 0.22], [1.122, TOP - 0.028], [1.11, TOP - 0.008], [1.09, TOP], [0.6, TOP], [0.0001, TOP]].map((q) => new THREE.Vector2(...q)), low ? 96 : 200);
  { const p = mound.attributes.position, uv = mound.attributes.uv; const nz = rng(8), bumps = Array.from({ length: 9 }, () => [3 + Math.floor(nz() * 40), nz() * TAU, nz() * 30]); // hand-packed, not turned on a lathe
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), q = Math.hypot(x, z); if (q > 1.07 && y > 0.105) { const a = Math.atan2(x, z), d = 1 + bumps.reduce((v, [n, o, k]) => v + Math.sin(a * n + o + y * k) * 0.0011, 0); p.setX(i, x * d); p.setZ(i, z * d); } }
    mound.computeVertexNormals();
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / D + 0.5, 0.5 - p.getZ(i) / D); }
  mesh(mound, safeBump(new THREE.MeshStandardMaterial({ map: clay, bumpMap: clayBump, bumpScale: low ? 1.2 : 2.2, roughness: 0.94 })));
  const strawTex = strawTexture(); strawTex.wrapS = strawTex.wrapT = THREE.RepeatWrapping;
  mesh(balesGeometry(low), safeBump(new THREE.MeshStandardMaterial({ map: strawTex, bumpMap: strawTex, bumpScale: 2.5, roughness: 0.82 })));

  // ---- banners, moved by the wind in the vertex shader
  const wind = { uT: { value: 0 }, uGust: { value: 1 } };
  const cloth = [];
  for (const [i, sx] of [[0, -1], [1, 1]]) {
    const w = 0.37, h = 1.52, g = new THREE.PlaneGeometry(w, h, low ? 6 : 12, low ? 14 : 30), uv = g.attributes.uv, n = uv.count, loose = new Float32Array(n);
    for (let k = 0; k < n; k++) { const x = uv.getX(k); loose[k] = (sx < 0 ? x : 1 - x) * (1 - uv.getY(k) ** 6); uv.setX(k, (x + i) / 2); }
    g.setAttribute('aLoose', new THREE.BufferAttribute(loose, 1));
    g.translate(sx * (0.93 - 0.02 - w / 2), 0.1 + 2.12 - h / 2 - 0.012, -0.72); cloth.push(g);
  }
  const clothMat = new THREE.MeshStandardMaterial({ map: bannerTexture(), roughness: 0.78, side: THREE.DoubleSide });
  clothMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, wind);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute float aLoose; uniform float uT, uGust;
      float wave(vec3 p){ return (sin(p.x * 9. + p.y * 3.1 - uT * 1.9) * .6 + sin(p.y * 6.3 + p.x * 4. + uT * 1.3) * .4) * .05 * uGust; }`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { float e = .02, w0 = wave(position); objectNormal = normalize(vec3(-(wave(position + vec3(e,0,0)) - w0) / e * aLoose - w0 * 2.7 * sign(-position.x), -(wave(position + vec3(0,e,0)) - w0) / e * aLoose, 1.)); }`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += wave(position) * aLoose;');
  };
  mesh(mergeGeometries(cloth), clothMat); cloth.forEach((g) => g.dispose());

  // ---- the robot. rig = place on the ring, body = lean and stomp
  const rig = new THREE.Group(); rig.position.y = TOP; group.add(rig);
  const body = new THREE.Group(); body.scale.setScalar(BOT); rig.add(body);
  const lidPrints = [], corePrints = [];
  mesh(baseGeometry(), matOut, body);
  mesh(coreGeometry(corePrints), matIn, body);
  const sides = [-1, 1].map((sx) => { const h = new THREE.Group(); h.position.set(sx * SIDE_X, 0.03, 0); const m = mesh(sideGeometry(sx).translate(0, -0.03, 0), matOut, h); m.userData.sx = sx; body.add(h); return h; });
  const front = new THREE.Group(); front.position.set(0, HINGE.y, HINGE.z); mesh(frontGeometry(), matOut, front); body.add(front);
  const lid = new THREE.Group(); lid.position.set(0, LID.y, LID.z); mesh(lidGeometry(lidPrints), matOut, lid); body.add(lid);
  const atlas = atlasTexture();
  const printMat = new THREE.MeshStandardMaterial({ map: atlas, color: 0xc8c8c8, roughness: 0.42 });
  const strip = (l) => { const gs = l.map((g) => (g.index ? g.toNonIndexed() : g)); const m = mergeGeometries(gs); gs.forEach((g) => g.dispose()); return m; };
  mesh(strip(lidPrints), printMat, lid); mesh(strip(corePrints), printMat, body, true);
  const wg = wheelGeometry(low ? 32 : 56), wheels = [-1, 1].map((sx) => { const w = mesh(wg, matIn, body); w.position.set(sx * 0.224, 0.128, -0.05); return w; });
  const leads = mesh(leadsGeometry(), matOut, body, true); leads.morphTargetInfluences = [0]; leads.updateMorphTargets(); leads.morphTargetInfluences[0] = 0;

  // soft contact shadow, for phones and for weight
  const shadeTex = canvasTexture(128, 128, (g) => { g.clearRect(0, 0, 128, 128); g.filter = 'blur(9px)'; g.fillStyle = '#000'; g.fillRect(26, 24, 76, 80); g.fillRect(30, 28, 68, 72); }, { color: false });
  const shade = mesh(new THREE.PlaneGeometry(1.36, 1.42).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: shadeTex, color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false }), group, true);
  shade.position.y = TOP + 0.002; shade.renderOrder = 1;

  // ---- light on the clay: sensor beams, shock rings, the edge flash
  const fx = {
    uBot: { value: new THREE.Vector4() }, uBeam: { value: 0 }, uCol: { value: new THREE.Color(BLUE) }, uShock: { value: new THREE.Vector4(0, 0, 1, 0) },
    uEdge: { value: 0 }, uT: wind.uT, uUnder: { value: 0 },
  };
  const ground = mesh(new THREE.CircleGeometry(RING - 0.045, 72).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: fx, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 vP; uniform vec4 uBot, uShock; uniform float uBeam, uEdge, uT, uUnder; uniform vec3 uCol;
      void main(){
        vec2 d = vP - uBot.xy; float c = cos(uBot.z), s = sin(uBot.z); vec2 l = vec2(d.x * c - d.y * s, d.x * s + d.y * c); // robot space, y ahead
        vec3 col = vec3(0.);
        if (uBeam > .003) for (int i = -1; i <= 1; i++) {
          vec2 q = l - vec2(float(i) * .165, .34); float r = length(q), a = atan(q.x, q.y) - float(i) * .3;
          float w = smoothstep(.17, .1, abs(a)) * step(0., q.y), rim = smoothstep(.03, .0, abs(abs(a) - .135)) * .6;
          float ping = smoothstep(.06, 0., abs(fract(r * 1.4 - uT * .9 + float(i) * .2) - .5) - .02);
          col += uCol * (w * (.16 + ping * .55) + rim * step(0., q.y)) * smoothstep(1.25, .1, r) * smoothstep(0., .12, r) * uBeam;
        }
        col += uCol * uUnder * exp(-dot(l, l) * 5.);
        float r2 = length(vP - uShock.xy); col += vec3(1., .86, .62) * uShock.w * smoothstep(.07, 0., abs(r2 - uShock.z * 1.25)) * (1. - uShock.z);
        float e = length(vP); col += mix(uCol, vec3(1.), .25) * uEdge * smoothstep(${(RING - 0.24).toFixed(3)}, ${(RING - 0.05).toFixed(3)}, e);
        gl_FragColor = vec4(col, 1.);
        ${FX_TAIL}
      }`,
  }), group, true);
  ground.position.y = TOP + 0.004; ground.renderOrder = 2;

  // ---- the opponent: a robot made of simulation voxels
  // a wedge nose facing our robot, a cab behind it, and four round dark wheels
  const vox = 0.051, nx = 9, ny = 7, nz = 10, homes = [], rand = [], kinds = [], R = rng(12);
  const roof = (z) => (z < 5 ? 1 + z : z === nz - 1 ? 5 : 6), solid = (x, y, z) => x >= 0 && x < nx && y >= 0 && y < ny && z >= 0 && z < nz && y <= roof(z);
  const voxel = (x, y, z, kind) => { homes.push((x - (nx - 1) / 2) * vox, (y + 0.5) * vox + 0.03, (z - (nz - 1) / 2) * vox); rand.push(R(), R(), R(), R()); kinds.push(kind); };
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
    if (!solid(x, y, z) || (solid(x - 1, y, z) && solid(x + 1, y, z) && solid(x, y - 1, z) && solid(x, y + 1, z) && solid(x, y, z - 1) && solid(x, y, z + 1))) continue;
    const eye = y === 6 && z === 5 && (x === 2 || x === 6), stripe = x === 4 && y === roof(z);
    voxel(x, y, z, eye ? 1 : stripe ? 0.5 : 0);
  }
  for (const x of [-1, nx]) for (const z0 of [2, 7]) for (let y = 0; y < 4; y++) for (let z = 0; z < 4; z++) if (!((y === 0 || y === 3) && (z === 0 || z === 3))) voxel(x, y - 0.5, z0 + z - 1.5, -1);
  const vg = new THREE.InstancedBufferGeometry(), cube = new THREE.BoxGeometry(vox * 0.93, vox * 0.93, vox * 0.93);
  vg.index = cube.index; for (const k of ['position', 'normal', 'uv']) vg.setAttribute(k, cube.attributes[k]);
  vg.setAttribute('aHome', new THREE.InstancedBufferAttribute(new Float32Array(homes), 3));
  vg.setAttribute('aRand', new THREE.InstancedBufferAttribute(new Float32Array(rand), 4));
  vg.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(kinds), 1));
  vg.instanceCount = kinds.length;
  const vu = { uBuild: { value: 0 }, uTip: { value: 0 }, uBurst: { value: 0 }, uHit: { value: 0 }, uT: wind.uT, uBlue: { value: new THREE.Color(BLUE) } };
  const foe = mesh(vg, new THREE.ShaderMaterial({
    uniforms: vu,
    vertexShader: `attribute vec3 aHome; attribute vec4 aRand; attribute float aKind;
      uniform float uBuild, uTip, uBurst, uT; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vK, vFly;
      mat3 rot(vec3 a, float t){ float c = cos(t), s = sin(t), o = 1. - c; return mat3(o*a.x*a.x+c,o*a.x*a.y+a.z*s,o*a.x*a.z-a.y*s,o*a.x*a.y-a.z*s,o*a.y*a.y+c,o*a.y*a.z+a.x*s,o*a.x*a.z+a.y*s,o*a.y*a.z-a.x*s,o*a.z*a.z+c); }
      void main(){
        vUv = uv; vK = aKind;
        float k = clamp((uBuild - aRand.x * .45 - aHome.y * .5) / .32, 0., 1.); k = 1. - pow(1. - k, 3.); vFly = 1. - k;
        vec3 ax = normalize(aRand.yzw - .5 + vec3(.01));
        mat3 spin = rot(ax, (1. - k) * 5. + uBurst * (3. + aRand.y * 9.));
        float size = min(k * 1.6, 1.) * (1. - smoothstep(.55, 1.25, uBurst + aRand.z * .3));
        vec3 home = aHome + vec3((aRand.y - .5) * 1.1, .5 + aRand.w * .8, (aRand.z - .5) * .9) * (1. - k);
        vec3 pivot = vec3(0., .03, .22); mat3 tip = rot(vec3(1., 0., 0.), uTip); // over the bales, front first
        vec3 c = tip * (home - pivot) + pivot;
        vec3 v = vec3(aHome.x * 3.4 + (aRand.y - .5) * 1.1, .7 + aRand.z * 1.9, .35 + aRand.w * 1.2 + aHome.z * 1.6);
        c += v * uBurst + vec3(0., -2.6, 0.) * uBurst * uBurst;
        c.y = max(c.y, ${(-TOP + 0.13).toFixed(3)} + aRand.x * .05);
        vec3 p = tip * (spin * position) * size + c;
        vec4 mv = modelViewMatrix * vec4(p, 1.); vV = -mv.xyz; vN = normalMatrix * (tip * (spin * normal));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform float uHit, uT, uBurst; uniform vec3 uBlue; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vK, vFly;
      void main(){
        vec2 e = min(vUv, 1. - vUv); float edge = 1. - smoothstep(.04, .1, min(e.x, e.y));
        vec3 n = normalize(vN), v = normalize(vV); float fr = pow(1. - max(dot(n, v), 0.), 2.);
        float sun = max(dot(n, normalize(vec3(.4, .8, .5))), 0.);
        vec3 col = uBlue * (.05 + sun * .2 + fr * .35) + vec3(.02, .05, .16);
        col += uBlue * edge * (.75 + vFly * 1.6 + uHit * 2.4);
        if (vK < -.5) col = vec3(.012, .02, .06) + uBlue * (edge * (.4 + uHit) + fr * .25 + sun * .03);
        else if (vK > .75) col = vec3(1., .82, .5) * 1.3;
        else if (vK > .25) col = col * .4 + vec3(.75, .88, 1.) * (.35 + sun * .4 + edge * .3);
        col += vec3(1., .5, .2) * uHit * .5 * fr;
        gl_FragColor = vec4(col, 1.);
        ${FX_TAIL}
      }`,
  }), group, true);
  foe.frustumCulled = false; foe.visible = false;

  // ---- dust from stomps and spinning wheels
  const dn = low ? 50 : 110, dp = new Float32Array(dn * 3), dr = new Float32Array(dn * 4);
  for (let i = 0; i < dn; i++) { const a = R() * TAU; dp[i * 3] = Math.sin(a) * 0.3; dp[i * 3 + 1] = 0.02; dp[i * 3 + 2] = Math.cos(a) * 0.3; dr.set([a, R(), R(), R()], i * 4); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); dg.setAttribute('aR', new THREE.BufferAttribute(dr, 4));
  const du = { uK: { value: 1 }, uSpread: { value: new THREE.Vector4(0.45, 0.42, 0, 0) }, uPx: { value: 600 } };
  const dust = new THREE.Points(dg, new THREE.ShaderMaterial({
    uniforms: du, transparent: true, depthWrite: false,
    vertexShader: `attribute vec4 aR; uniform float uK, uPx; uniform vec4 uSpread; varying float vA;
      void main(){ float k = 1. - pow(1. - uK, 2.5); float ca = cos(aR.x), sa = sin(aR.x), m = max(abs(ca) / uSpread.y, abs(sa) / uSpread.x);
        vec2 dir = vec2(sa, ca), p = dir / m + dir * k * (.12 + aR.y * .3) + uSpread.zw * k * (.3 + aR.w);
        vec4 mv = modelViewMatrix * vec4(p.x, .01 + k * (.015 + aR.z * aR.z * .11), p.y, 1.);
        vA = (1. - uK) * (.12 + aR.w * .3); gl_PointSize = projectionMatrix[1][1] * (.02 + aR.y * .03 + k * .055) * uPx / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(vec3(.62, .45, .24), vA * smoothstep(1., .1, d));
${FX_TAIL}
}`,
  }));
  const vp4 = new THREE.Vector4(); dust.onBeforeRender = (r) => { r.getCurrentViewport(vp4); du.uPx.value = vp4.w / 2; };
  dust.userData.noShadow = true; dust.frustumCulled = false; dust.position.y = TOP; dust.renderOrder = 3; dust.visible = false; group.add(dust);

  // ------------------------------------------------------------- choreography
  // Everything that moves is described by this pose; idle and bout each fill
  // one and the two are blended by focus.
  const pose = () => ({ x: 0, z: 0, yaw: 0, roll: 0, pitch: 0, hop: 0, side: 0, front: 0, lid: 0, eye: 0.7, hot: 0, beam: 0, teeth: 0, count: 0, spin: 0, under: 0, edge: 0, gust: 1, foe: 0, foeR: 0, tip: 0, burst: 0, hit: 0, dustK: 1, dustDir: 0, shockK: 1, shock: 0 });
  const A = pose(), B = pose(), O = pose(), KEYS = Object.keys(O);
  let foeYaw = 0;
  const outBack = (v) => { v = clamp01(v) - 1; return 1 + 2.1 * v * v * v + 1.1 * v * v; };
  // one leg stomp: lean, hold, drop. t in seconds since it began.
  const LAND = 1.02;
  function stomp(P, t, side, amp = 1) {
    if (t < 0 || t > 2) return;
    const up = smooth(t / 0.55), drop = clamp01((t - 0.86) / (LAND - 0.86));
    P.roll += side * amp * 0.3 * up * (1 - drop * drop);
    if (t > LAND) { puff(P, t - LAND, amp); P.roll += side * 0.018 * Math.sin((t - LAND) * 26) * Math.exp(-(t - LAND) * 9); }
  }
  function puff(P, t, amp = 1, dir = 0) { P.dustK = clamp01(t / 0.95); P.shockK = clamp01(t / 0.7); P.shock = amp * 0.7; P.dustDir = dir; }
  const reset = (P) => { P.x = P.z = P.yaw = P.roll = P.pitch = P.hop = P.side = P.front = P.lid = P.hot = P.beam = P.teeth = P.count = P.spin = P.under = P.edge = P.foe = P.foeR = P.tip = P.burst = P.hit = P.dustDir = P.shock = 0; P.eye = 0.8; P.gust = 1; P.dustK = P.shockK = 1; };

  function idle(P, t) {
    reset(P);
    const c = t % 11, look = smooth(c / 1.2) - 2 * span(c, 2.4, 3.8) + span(c, 5, 6.2);
    P.yaw = 0.24 * look; P.eye = 0.75 + 0.25 * Math.sin(t * 2.1); P.beam = 0.22;
    stomp(P, c - 7, Math.floor(t / 11) % 2 ? 1 : -1, 0.8);
  }

  function bout(P, t) {
    reset(P);
    const n = Math.floor(t / LOOP), T = t - n * LOOP;
    const dir = n % 2 ? 1.3 : -0.5; foeYaw = dir; // left of the camera, then right
    // open 0.3-1.9, hold, slam 5.1-5.8
    const shut = (a) => clamp01((T - a) / 0.26) ** 2;
    P.side = outBack((T - 0.35) / 1.0) * (1 - shut(4.95));
    P.front = outBack((T - 0.6) / 1.0) * (1 - shut(5.12));
    P.lid = smooth((T - 0.75) / 1.25) * (1 - shut(5.3)); P.lid += P.lid * 0.025 * Math.sin(T * 1.9);
    P.hop = 0.055 * span(T, 0.4, 1.6) * (1 - shut(5.34));
    P.spin = 5 * span(T, 1.6, 2.8) * (1 - span(T, 4.3, 4.9));
    P.yaw = 0.35 * Math.sin(span(T, 1.2, 4.9) * Math.PI);
    P.under = 0.5 * span(T, 0.3, 1.4) * (1 - span(T, 4.9, 5.4));
    if (T > 5.6 && T < 7) puff(P, T - 5.6, 1.1);
    // countdown and the hunt 6.2-8.8
    const w = span(T, 6.1, 6.6);
    P.count = T < 9.2 ? clamp01((T - 6.3) / 2.5) * 5.2 : 5.2 * (1 - span(T, 12.6, 13.4));
    P.foe = clamp01((T - 6.4) / 2.1) * (T < 13 ? 1 : 0); P.foeR = 0.7;
    const face = span(T, 6.05, 7) * (1 - span(T, 11.7, 12.9));
    P.yaw += dir * face + Math.sin((T - 6.6) * 3.1) * 0.42 * span(T, 6.6, 7) * (1 - span(T, 7.8, 8.4));
    P.beam = w * (1 - span(T, 9.3, 9.8)); P.hot = span(T, 8.35, 8.6) * (1 - span(T, 12.2, 13));
    P.teeth = Math.max(P.hot, 0.35 * span(T, 6.2, 6.6)); P.eye = lerp(0.9, 2.6, Math.max(P.hot, 0.3 * w));
    // back up, charge, push to the bales
    const back = span(T, 6.05, 7.1), go = clamp01((T - 9.05) / 0.36), push = span(T, 9.41, 10.35), home = span(T, 11.6, 12.9);
    const r = (-0.36 * back + 0.25 * go * go + 0.54 * push) * (1 - home);
    P.x = Math.sin(dir) * r; P.z = Math.cos(dir) * r;
    P.pitch = -0.1 * span(T, 9.0, 9.12) * (1 - span(T, 9.32, 9.42)) + 0.05 * Math.exp(-Math.max(0, T - 9.41) * 6) * (T > 9.41 ? 1 : 0) + 0.045 * span(T, 10.2, 10.35) * (1 - span(T, 10.4, 10.7));
    P.spin += 34 * (T > 9.03 && T < 10.35 ? 1 : 0) - 4 * (home > 0 && home < 1 ? 1 : 0) - 6 * (back > 0 && back < 1 ? 1 : 0);
    if (T > 9.03 && T < 10.2) puff(P, (T - 9.03) * 0.8, 0, -1);
    if (T > 9.41) { P.foeR = 0.7 + 0.5 * push; P.hit = Math.exp(-(T - 9.41) * 4) + (T > 10.5 ? Math.exp(-(T - 10.5) * 3) : 0); P.tip = 0.12 * span(T, 9.41, 9.7) + 1.05 * clamp01((T - 10.1) / 0.45) ** 2; }
    P.burst = Math.max(0, T - 10.52);
    P.edge = 1.9 * Math.exp(-Math.max(0, T - 10.5) * 1.7) * (T > 10.5 ? 1 : 0);
    P.gust = 1 + 1.1 * span(T, 9.2, 10.4) * (1 - span(T, 11, 13));
    // win: left, right
    stomp(P, T - 12.9, -1); stomp(P, T - 14.25, 1);
  }

  const cBlue = new THREE.Color(BLUE), cHot = new THREE.Color(ORANGE), M = new THREE.Vector3(), ax = new THREE.Vector3(0, 0, 1);
  function apply(P, dt) {
    rig.position.set(P.x, TOP, P.z); rig.rotation.y = P.yaw;
    // lean over the bottom edge on one side, not over the middle
    const px = -Math.sign(P.roll) * 0.358 * BOT;
    M.set(px, 0, 0).applyAxisAngle(ax, P.roll); body.position.set(px - M.x, P.hop - M.y + Math.abs(P.pitch) * 0.3, 0); body.rotation.set(P.pitch, 0, P.roll);
    sides[0].rotation.z = 1.27 * P.side; sides[1].rotation.z = -1.27 * P.side;
    front.rotation.x = 1.5 * P.front;
    lid.position.y = LID.y + LIFT * P.lid; leads.morphTargetInfluences[0] = P.lid;
    for (const w of wheels) w.rotation.x += P.spin * dt;
    const open = Math.max(P.side, P.front, P.lid); inside.value = lerp(0.42, 1.12, clamp01(open));
    U.uEye.value = P.eye * 1.5; U.uEyeCol.value.copy(cBlue).lerp(cHot, P.hot); U.uTeeth.value = P.teeth * 1.9; U.uCount.value = P.count;
    U.uCountCol.value.copy(cBlue).lerp(cHot, P.hot).multiplyScalar(2.1);
    fx.uBot.value.set(P.x, P.z, P.yaw, 0); fx.uBeam.value = P.beam; fx.uCol.value.copy(cBlue).lerp(cHot, P.hot); fx.uUnder.value = P.under;
    fx.uShock.value.set(P.x, P.z, P.shockK, P.shockK < 1 ? P.shock : 0); fx.uEdge.value = P.edge;
    shade.position.x = P.x; shade.position.z = P.z; shade.rotation.y = P.yaw; shade.material.opacity = 0.8 - P.hop * 4 - Math.abs(P.roll) * 0.6; shade.scale.setScalar(1 + clamp01(P.side) * 0.35);
    foe.visible = P.foe > 0.01 && P.burst < 1.5; foe.position.set(Math.sin(foeYaw) * P.foeR, TOP, Math.cos(foeYaw) * P.foeR); foe.rotation.y = foeYaw;
    vu.uBuild.value = P.foe; vu.uTip.value = P.tip; vu.uBurst.value = P.burst; vu.uHit.value = Math.min(1, P.hit);
    dust.visible = P.dustK < 1; du.uK.value = P.dustK; dust.position.x = P.x; dust.position.z = P.z; dust.rotation.y = P.yaw; du.uSpread.value.w = P.dustDir * 0.5;
    wind.uGust.value = P.gust;
  }

  let f = 0, last = null, start = null;
  function update(time, focus = 0, { dt, reducedMotion = false } = {}) {
    const d = dt ?? (last === null ? 0 : Math.min(0.1, Math.max(0, time - last))); last = time;
    const target = clamp01(focus);
    if (reducedMotion) { // hold still: shut at rest, open to show the machine when focused
      reset(O); f = target; const o = target > 0.5 ? 1 : 0;
      O.side = O.front = O.lid = o; O.hop = 0.05 * o; O.under = 0.5 * o; O.count = 5.2 * o; O.beam = 0.22 * (1 - o); O.eye = 1.2;
      wind.uT.value = 2; apply(O, 0); return;
    }
    // a bout starts when the camera is well on its way, and is forgotten when it leaves
    if (start === null && target > 0.5) start = time;
    f += ((start === null ? 0 : target > 0.25 ? 1 : 0) - f) * Math.min(1, d * 4);
    if (start !== null && target < 0.25 && f < 0.02) { start = null; f = 0; }
    wind.uT.value = time; U.uLed.value = 0.6 + 0.4 * Math.sin(time * 7) * Math.sin(time * 3.1);
    idle(A, time);
    if (start === null) { apply(A, d); return; }
    bout(B, time - start);
    const k = smooth(f);
    for (const q of KEYS) O[q] = lerp(A[q], B[q], k);
    O.burst = B.burst; O.dustK = k > 0.5 ? B.dustK : A.dustK; O.shockK = k > 0.5 ? B.shockK : A.shockK;
    apply(O, d);
  }
  update(0, 0);

  return { group, update, dispose() { disposeTree(group); cube.dispose(); group.clear(); } };
}
export default createObject;
