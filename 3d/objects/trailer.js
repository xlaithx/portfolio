// trailer.js: Trailer Check. A cobalt long-nose semi and its reefer trailer
// stand in a night yard while an inspection gantry walks down the trailer.
// Where the scan light falls, the wall opens and shows the freight inside.
// At every stop a viewfinder snaps a photo, a check lands on the trailer and
// the matching row ticks on the pickup board. After the last one, QC signs off.
//
// Space: everything static is authored in one "yard" space and baked to one
// mesh per material. The truck points to -x, the trailer's rear is +x, the
// viewer stands at +z. 1 m of real truck is about 0.2 units.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/BufferGeometryUtils.js';
import { bake, canvasTexture, clamp01, disposeTree, lerp, rng, smooth, span } from '../kit.js';

export const mood = {
  bg: '#060B1A', floor: '#0A1122',
  key: '#F4F7FF', keyIntensity: 2.4,
  rim: '#4F86FF', rimIntensity: 2.4,
  fill: '#2A3A6E', fillIntensity: 0.9,
  env: 0.95, accent: '#3D74FF', accentIntensity: 6,
};

const TAU = Math.PI * 2;
// trailer box
const T = { x0: -0.28, x1: 1.18, y0: 0.27, y1: 1.0, w: 0.25 };
const KING = -0.1;      // king pin: the tractor pivots here
const TURN = 0.44;      // how far the tractor is turned out towards the viewer
const WHEEL_R = 0.105;
const SW = 2.74, SD = 2.0, SX = -0.07, SZ = 0.03; // yard slab: size and centre

// The six checks, in the order the gantry meets them: where the gantry stops,
// where the viewfinder looks, and how it faces.
const CHECKS = [
  { row: 'Air lines', x: -0.18, at: [-0.33, 0.5, 0.262], w: 0.17 },
  { row: 'Registration', x: 0.04, at: [-0.1, 0.42, 0.266], w: 0.17 },
  { row: 'Inspection sticker', x: 0.15, at: [0.3, 0.4, 0.266], w: 0.17 },
  { row: 'Tires', x: 0.64, at: [0.905, 0.125, 0.3], w: 0.5, h: 0.27 },
  { row: 'Lights', x: 0.97, at: [1.12, 0.33, 0.268], w: 0.16 },
  { row: 'Seal', x: 1.16, at: [1.235, 0.6, 0.12], w: 0.24, ry: Math.PI / 2 },
];
// Loop, in seconds: each stop takes STEP, then QC signs off, then it resets.
const START = 0.9, STEP = 1.25, MOVE = 0.75;
const SWEPT = START + CHECKS.length * STEP;  // last photo taken
const SIGNED = SWEPT + 0.35;
const RESET = SIGNED + 4.2;
const LOOP = RESET + 1.4;

// ---------------------------------------------------------------- geometry
let LOW = false; // phones: small parts lose their bevels
const rbox = (w, h, d, r = 0.006, s = r > 0.011 && !LOW ? 2 : 1) => (LOW && Math.min(w, h, d) < 0.016
  ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, s, Math.min(r, w / 2.01, h / 2.01, d / 2.01)));
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (a, b, h, n = 20, open = false) => new THREE.CylinderGeometry(a, b, h, n, 1, open);
const tube = (pts, r, seg = 24, n = 8) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, n);
const shape = (pts) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
// Side profile pushed through z with rounded edges, centred on z.
function slab(s, depth, bevel = 0.008, seg = 2, curve = 7) {
  if (LOW) seg = Math.ceil(seg / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: depth - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: seg, curveSegments: curve });
  g.translate(0, 0, -depth / 2 + bevel);
  return toCreasedNormals(g, 0.55);
}
function roundedShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
  s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}
// Skin stretched over rounded-rectangle sections along x: [x, halfWidth, y0, y1, r]
function loft(sections, k = 6) {
  const pos = [], idx = [], ring = 4 * (k + 1);
  for (const [x, hw, y0, y1, r] of sections) {
    const cs = [[hw - r, y1 - r, 0], [-hw + r, y1 - r, 1], [-hw + r, y0 + r, 2], [hw - r, y0 + r, 3]];
    for (const [cz, cy, q] of cs) for (let i = 0; i <= k; i++) {
      const a = (q + i / k) * Math.PI / 2;
      pos.push(x, cy + Math.sin(a) * r, cz + Math.cos(a) * r);
    }
  }
  const n = sections.length;
  for (let s = 0; s < n - 1; s++) for (let i = 0; i < ring; i++) {
    const a = s * ring + i, b = s * ring + (i + 1) % ring;
    idx.push(a, b, a + ring, b, b + ring, a + ring);
  }
  for (const [s, flip] of [[0, false], [n - 1, true]]) {
    const [x, , y0, y1] = sections[s], c = pos.length / 3;
    pos.push(x, (y0 + y1) / 2, 0);
    for (let i = 0; i < ring; i++) {
      const a = s * ring + i, b = s * ring + (i + 1) % ring;
      flip ? idx.push(c, a, b) : idx.push(c, b, a);
    }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g = toCreasedNormals(g, 0.7);
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return g;
}
const lathe = (pts, n) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n);

// ---------------------------------------------------------------- drawings
const C = { cobalt: '#0656D2', deep: '#06358C', silver: '#DDE4EE', red: '#C42731', navy: '#2D4153', green: '#1FC77A' };
const SANS = '"Geist", "Helvetica Neue", Arial, sans-serif';

// The project's own logo, traced so it stays sharp (source is 1024 square).
function drawLogo(g, x, y, s) {
  g.save(); g.translate(x, y); g.scale(s, s); g.translate(-512, -512);
  g.lineJoin = 'miter';
  g.fillStyle = C.navy; g.beginPath(); g.moveTo(300, 455);
  g.bezierCurveTo(190, 510, 120, 620, 82, 724); g.quadraticCurveTo(80, 748, 100, 746);
  g.lineTo(888, 633); g.bezierCurveTo(955, 615, 960, 540, 905, 500); g.closePath(); g.fill();
  g.fillStyle = C.red; g.beginPath(); g.moveTo(118, 690);
  g.bezierCurveTo(180, 520, 260, 432, 450, 430); g.lineTo(870, 492);
  g.bezierCurveTo(950, 505, 950, 605, 880, 618); g.lineTo(148, 722); g.quadraticCurveTo(115, 722, 118, 690); g.fill();
  const letter = (fn) => { g.beginPath(); fn(); g.closePath(); g.fillStyle = '#F2F4F7'; g.fill(); g.strokeStyle = C.red; g.lineWidth = 15; g.stroke(); };
  letter(() => { g.moveTo(245, 286); g.quadraticCurveTo(302, 292, 302, 350); g.lineTo(302, 452); g.quadraticCurveTo(304, 479, 330, 479); g.lineTo(364, 479); g.quadraticCurveTo(387, 479, 387, 452); g.lineTo(387, 286); g.quadraticCurveTo(442, 292, 442, 350); g.lineTo(442, 440); g.quadraticCurveTo(440, 495, 385, 495); g.lineTo(305, 495); g.quadraticCurveTo(247, 495, 245, 440); });
  letter(() => { g.moveTo(651, 330); g.lineTo(552, 330); g.quadraticCurveTo(531, 330, 531, 350); g.lineTo(531, 440); g.quadraticCurveTo(531, 465, 556, 465); g.lineTo(613, 465); g.lineTo(613, 418); g.lineTo(573, 418); g.lineTo(573, 381); g.lineTo(670, 381); g.lineTo(670, 495); g.lineTo(530, 495); g.quadraticCurveTo(475, 495, 475, 440); g.lineTo(475, 345); g.quadraticCurveTo(478, 286, 535, 286); g.lineTo(600, 286); g.quadraticCurveTo(648, 288, 651, 330); });
  letter(() => { g.moveTo(701, 286); g.quadraticCurveTo(758, 292, 758, 350); g.lineTo(758, 463); g.lineTo(825, 463); g.quadraticCurveTo(866, 465, 871, 495); g.lineTo(701, 495); });
  g.fillStyle = '#fff'; g.font = `800 76px ${SANS}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('TRAILER CHECK', 534, 576, 654);
  g.restore();
}

function drawSide(g, w, h) {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#E9EEF6'); bg.addColorStop(1, '#C9D2E0');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  // cobalt sweep rising to the rear, echoing the curve in the logo
  const band = (off, col) => {
    g.fillStyle = col; g.beginPath(); g.moveTo(w * 0.44 + off, h);
    g.bezierCurveTo(w * 0.56 + off, h * 0.82, w * 0.6 + off, h * 0.25, w * 0.84 + off, 0);
    g.lineTo(w, 0); g.lineTo(w, h); g.fill();
  };
  band(-34, '#8FB0FF'); band(-22, '#F4F7FC'); band(0, C.cobalt); band(150, '#0646B2'); band(290, C.deep);
  drawLogo(g, w * 0.315, h * 0.47, 0.6);
  // unit number on the blue, small print by the door
  g.fillStyle = '#fff'; g.textAlign = 'right'; g.textBaseline = 'alphabetic';
  g.font = `800 60px ${SANS}`; g.fillText('53182', w - 34, 84);
  g.font = `600 13px ${SANS}`; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText('REFRIGERATED', w - 36, 106);
  // panel joints and rivets
  for (let i = 1; i < 15; i++) {
    const x = Math.round((i / 15) * w);
    g.fillStyle = 'rgba(8,16,48,.28)'; g.fillRect(x, 0, 2, h);
    g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x + 2, 0, 1, h);
  }
  // road dust low down
  const d = g.createLinearGradient(0, h * 0.72, 0, h);
  d.addColorStop(0, 'rgba(40,44,60,0)'); d.addColorStop(1, 'rgba(40,44,60,.34)');
  g.fillStyle = d; g.fillRect(0, h * 0.72, w, h * 0.28);
}
function drawSideBump(g, w, h) {
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
  for (let i = 1; i < 15; i++) {
    const x = (i / 15) * w;
    g.fillStyle = '#444'; g.fillRect(x - 1, 0, 2, h);
    g.fillStyle = '#d8d8d8';
    for (let y = 8; y < h; y += 12) for (const o of [-7, 7]) { g.beginPath(); g.arc(x + o, y, 1.9, 0, TAU); g.fill(); }
  }
}

function drawYard(g, w, h) {
  const r = rng(7);
  g.fillStyle = '#262B38'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 26000; i++) { // aggregate
    const v = 26 + r() * 62; g.fillStyle = `rgba(${v},${v + 4},${v + 16},${0.25 + r() * 0.5})`;
    g.fillRect(r() * w, r() * h, 1 + r() * 1.6, 1 + r() * 1.6);
  }
  const px = (x) => ((x - SX) / SW + 0.5) * w, pz = (z) => ((z - SZ) / SD + 0.5) * h; // yard to pixels
  // tar seams
  g.strokeStyle = 'rgba(8,10,18,.75)'; g.lineWidth = 3;
  for (const z of [-0.52, 0.63]) { g.beginPath(); g.moveTo(0, pz(z)); for (let x = 0; x <= w; x += 40) g.lineTo(x, pz(z) + (r() - 0.5) * 4); g.stroke(); }
  g.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 46; i++) { // puddles: dark, and the shader below makes dark asphalt glossy
    const x = r() * w, y = r() * h, n = 1 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const s = 14 + r() * 40, p = g.createRadialGradient(0, 0, s * 0.5, 0, 0, s);
      p.addColorStop(0, 'rgba(140,146,172,.8)'); p.addColorStop(1, 'rgba(255,255,255,0)');
      g.save(); g.translate(x + (r() - 0.5) * 70, y + (r() - 0.5) * 28); g.scale(1, 0.5); g.fillStyle = p; g.fillRect(-s, -s, s * 2, s * 2); g.restore();
    }
  }
  g.globalCompositeOperation = 'source-over';
  // painted lane, worn
  g.save(); g.fillStyle = '#A9B6CF';
  g.fillRect(px(-0.42), pz(0.44), px(1.2) - px(-0.42), 7);
  g.fillRect(px(-0.42), pz(-0.73), px(1.2) - px(-0.42), 7);
  g.fillStyle = '#5C8BFF';
  for (let i = 0; i < 9; i++) { // hatching in front of the lane
    const x = px(0.02 + i * 0.125); g.beginPath(); g.moveTo(x, pz(0.94)); g.lineTo(x + 20, pz(0.94)); g.lineTo(x + 56, pz(0.855)); g.lineTo(x + 36, pz(0.855)); g.fill();
  }
  g.fillStyle = '#A9B6CF'; g.font = `800 62px ${SANS}`; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.save(); g.translate(px(0.0), pz(0.72)); g.scale(1, 1.25); g.fillText('INSPECTION', 0, 0, px(0.88) - px(0)); g.restore();
  g.restore();
  g.globalCompositeOperation = 'multiply'; // wear and tyre marks
  for (let i = 0; i < 2600; i++) { const v = 60 + r() * 90; g.fillStyle = `rgba(${v},${v},${v + 10},.5)`; g.fillRect(r() * w, r() * h, 2 + r() * 5, 1 + r() * 3); }
  g.strokeStyle = 'rgba(30,34,48,.55)'; g.lineWidth = 17; g.lineCap = 'round';
  for (const [a, b] of [[0.0, 0], [0.17, 0.02]]) { g.beginPath(); g.moveTo(px(1.2), pz(0.02 + a)); g.bezierCurveTo(px(0.2), pz(0.03 + a), px(-0.3), pz(0.1 + a + b), px(-1.25), pz(0.62 + a)); g.stroke(); }
  g.globalCompositeOperation = 'source-over';
}
// The pickup board. n = checks done, qc = signed off, live = someone is on it.
function drawBoard(g, w, h, n, qc, live) {
  g.fillStyle = '#081027'; g.fillRect(0, 0, w, h);
  const gr = g.createLinearGradient(0, 0, 0, 150);
  gr.addColorStop(0, '#2A5BFF'); gr.addColorStop(1, '#173CC9');
  g.fillStyle = gr; g.fillRect(0, 0, w, 148);
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.fillStyle = 'rgba(255,255,255,.8)'; g.font = `600 24px ${SANS}`; g.fillText('Pickup', 34, 48);
  g.fillStyle = '#fff'; g.font = `800 60px ${SANS}`; g.fillText('Truck 1482', 32, 112);
  g.textAlign = 'right'; g.fillStyle = 'rgba(255,255,255,.8)'; g.font = `600 24px ${SANS}`; g.fillText('Trailer 53182', w - 34, 48);
  CHECKS.forEach((c, i) => {
    const y = 208 + i * 66, on = i < n, now = live && i === n;
    if (now) { g.fillStyle = 'rgba(92,139,255,.22)'; g.beginPath(); g.roundRect(18, y - 32, w - 36, 62, 12); g.fill(); }
    g.beginPath(); g.roundRect(36, y - 19, 38, 38, 9);
    if (on) { g.fillStyle = C.green; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 6; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(46, y + 1); g.lineTo(53, y + 8); g.lineTo(65, y - 8); g.stroke(); }
    else { g.strokeStyle = now ? '#9DBBFF' : '#3A4C84'; g.lineWidth = 4; g.stroke(); }
    g.textAlign = 'left'; g.font = `600 34px ${SANS}`; g.fillStyle = on || now ? '#F2F6FF' : '#7C8DBF'; g.fillText(c.row, 96, y + 12);
    if (on) { // photo proof
      g.fillStyle = '#23356F'; g.beginPath(); g.roundRect(w - 98, y - 21, 62, 42, 7); g.fill();
      g.fillStyle = '#A9C1FF'; g.beginPath(); g.moveTo(w - 92, y + 15); g.lineTo(w - 74, y - 6); g.lineTo(w - 62, y + 6); g.lineTo(w - 54, y - 2); g.lineTo(w - 42, y + 15); g.fill();
      g.beginPath(); g.arc(w - 52, y - 11, 4.5, 0, TAU); g.fill();
    }
  });
  g.fillStyle = qc ? C.green : '#121F47'; g.beginPath(); g.roundRect(24, h - 118, w - 48, 94, 18); g.fill();
  g.textAlign = 'center'; g.fillStyle = qc ? '#04251A' : '#8FA3D9'; g.font = `800 ${qc ? 46 : 34}px ${SANS}`;
  g.fillText(qc ? 'QC approved' : n >= CHECKS.length ? 'In QC review' : live ? `${n} of ${CHECKS.length} checked` : 'Awaiting checks', w / 2, h - (qc ? 55 : 59));
}

function drawDecals(g, w, h) { // small signs, 4 x 2 cells of 128
  const cell = (i, fn) => { g.save(); g.beginPath(); g.rect((i % 4) * 128, Math.floor(i / 4) * 128, 128, 128); g.clip(); g.translate((i % 4) * 128, Math.floor(i / 4) * 128); fn(); g.restore(); };
  g.textAlign = 'center'; g.textBaseline = 'middle';
  cell(0, () => { g.fillStyle = '#fff'; g.font = `800 50px ${SANS}`; g.fillText('1482', 64, 50); g.font = `600 17px ${SANS}`; g.fillText('UGL DISPATCH', 64, 86, 116); });
  cell(1, () => { g.fillStyle = '#F4F6FA'; g.fillRect(0, 34, 128, 60); g.strokeStyle = C.deep; g.lineWidth = 5; g.strokeRect(5, 39, 118, 50); g.fillStyle = C.deep; g.font = `800 34px ${SANS}`; g.fillText('53182', 64, 66); });
  cell(2, () => { g.fillStyle = '#F7F7F2'; g.fillRect(14, 8, 100, 112); g.fillStyle = C.cobalt; g.fillRect(14, 8, 100, 30); g.fillStyle = '#fff'; g.font = `800 19px ${SANS}`; g.fillText('INSPECTED', 64, 24, 92); g.fillStyle = '#222'; g.font = `800 44px ${SANS}`; g.fillText('26', 64, 82); });
  cell(3, () => { g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 128); g.fillStyle = C.red; g.fillRect(0, 0, 64, 128); });  // reflective tape
  cell(4, () => { g.fillStyle = '#0A0D16'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#6FE3FF'; g.font = `700 48px ui-monospace, monospace`; g.fillText('-10', 64, 58); g.font = `600 18px ${SANS}`; g.fillText('SET  F', 64, 98); });
  cell(5, () => { g.fillStyle = '#C89A62'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#E8D3AC'; g.fillRect(54, 0, 20, 128); g.fillStyle = '#fff'; g.fillRect(82, 74, 36, 40); g.fillStyle = '#333'; for (let i = 0; i < 7; i++) g.fillRect(86 + i * 4, 80, i % 2 ? 1 : 2, 20); });
  cell(7, () => { g.fillStyle = '#F4F6FA'; g.fillRect(0, 34, 128, 60); g.fillStyle = C.cobalt; g.fillRect(0, 34, 128, 12); g.fillStyle = C.deep; g.font = `800 40px ${SANS}`; g.fillText('1482', 64, 72); });
  cell(6, () => { g.fillStyle = '#101319'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#E9EDF5'; g.font = `800 44px ${SANS}`; g.fillText('UGL', 64, 74); });
}
const DECAL = (i) => { const u = (i % 4) / 4, v = 1 - Math.floor(i / 4) / 2; return [u + 0.002, v - 0.498, u + 0.248, v - 0.002]; };
function decal(w, h, i) {
  const g = new THREE.PlaneGeometry(w, h), [u0, v0, u1, v1] = DECAL(i), uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, lerp(u0, u1, uv.getX(k)), lerp(v0, v1, uv.getY(k)));
  return g;
}

// --------------------------------------------------------------- scan light
// Patches a standard material so the scan plane lights it. cut=true also opens
// the surface inside the scan band (the far wall stays closed).
function scanLit(mat, U, { cut = false, spill = 1, reach = 7, wet = false } = {}) {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vYard;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vYard = (instanceMatrix * vec4(position, 1.)).xyz;
      #else
        vYard = position;
      #endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vYard; uniform float uX, uBand, uScan, uFlash; uniform vec3 uScanCol, uFlashAt;
      float hsh(float n){ return fract(sin(n * 91.17) * 43758.5); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        float d = abs(vYard.x - uX) - uBand;
        ${cut ? `float row = floor(vYard.y * 74.);
        d += (hsh(row) * hsh(row + 7.)) * min(uBand * .55, .09);
        if (vYard.z > -.2 && d < 0.) discard;
        totalEmissiveRadiance += uScanCol * uScan * smoothstep(.008, .0, d) * 3.2 * step(-.2, vYard.z);` : ''}
        totalEmissiveRadiance += (diffuseColor.rgb + .03) * uScanCol * uScan * exp(-max(d, 0.) * ${reach.toFixed(1)}) * ${spill.toFixed(2)};
        vec3 fd = vYard - uFlashAt;
        totalEmissiveRadiance += diffuseColor.rgb * uFlash * exp(-dot(fd, fd) * 16.);
      }`);
    if (wet) s.fragmentShader = s.fragmentShader.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.34, .86, smoothstep(.006, .018, diffuseColor.g));');
  };
  mat.customProgramCacheKey = () => `scan-${cut}-${spill}-${reach}-${wet}`;
  return mat;
}

// Lamps from the room can spark on polished parts; keep those sparks just under
// the point where bloom would smear them over the model.
// `sky` adds the bright horizon that polished metal shows out of doors.
function calm(mat, top = 1.25, sky = 0) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (s, r) => {
    prev?.call(mat, s, r);
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `${sky ? `{
      float up = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix).y;
      outgoingLight += vec3(.72, .84, 1.) * ${sky.toFixed(2)} * (smoothstep(-.03, .05, up) * smoothstep(.95, .05, up) + .22 * smoothstep(-.12, -.9, up));
    }` : ''}
    outgoingLight = min(outgoingLight, vec3(${top.toFixed(2)}));\n#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `${key.length > 40 ? 'std' : key}-calm-${top}-${sky}`;
  return mat;
}

// ------------------------------------------------------------------- piece
export function createObject(theme, { quality = 'high' } = {}) {
  const low = LOW = quality === 'low';
  const N = (hi, lo = Math.ceil(hi / 2)) => (low ? lo : hi);
  const group = new THREE.Group();
  const yard = new THREE.Group(); group.add(yard); // yard space

  const U = { uX: { value: 0.4 }, uBand: { value: 0.1 }, uScan: { value: 1 }, uScanCol: { value: new THREE.Color(0.62, 0.8, 1) }, uFlash: { value: 0 }, uFlashAt: { value: new THREE.Vector3() } };

  // ---- materials
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const phys = (o) => new THREE.MeshPhysicalMaterial(o);
  const decalTex = canvasTexture(512, 256, drawDecals);
  const M = {
    paint: phys({ color: 0x0054d2, metalness: 0.45, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.1 }),
    paint2: phys({ color: 0xdfe6f2, metalness: 0.4, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }),
    chrome: std({ color: 0xc9d1dd, metalness: 1, roughness: 0.17 }),
    alu: scanLit(std({ color: 0xb4bdcb, metalness: 0.95, roughness: 0.34 }), U, { spill: 0.5 }),
    black: std({ color: 0x14161c, metalness: 0.3, roughness: 0.55 }),
    rubber: scanLit(std({ color: 0x15161a, metalness: 0, roughness: 0.82 }), U, { spill: 1.6 }),
    glass: phys({ color: 0x05080f, metalness: 0.3, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02 }),
    decal: scanLit(std({ map: decalTex, transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 }), U, { spill: 0.6 }),
    liner: scanLit(std({ color: 0xcfd8e6, roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide }), U, { spill: 0.75, reach: 6 }),
    skin: null, roof: null,
    head: std({ color: 0xffffff, emissive: 0xfff2dc, emissiveIntensity: 1 }),
    amber: std({ color: 0xff9a2a, emissive: 0xff8412, emissiveIntensity: 1 }),
    red: std({ color: 0xc01018, emissive: 0xff060a, emissiveIntensity: 1 }),
    lamp: std({ color: 0xffffff, emissive: 0xf2f6ff, emissiveIntensity: 2.2 }),
    hoseR: std({ color: 0xd42a30, roughness: 0.45 }),
    hoseB: std({ color: 0x3f7dff, roughness: 0.45 }),
  };
  const sideMap = canvasTexture(1024, 512, drawSide);
  const sideBump = canvasTexture(1024, 512, drawSideBump, { color: false });
  const skinProps = { metalness: 0.28, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.16 };
  M.skin = scanLit(phys({ ...skinProps, map: sideMap, bumpMap: sideBump, bumpScale: 1.2 }), U, { cut: true, spill: 0.3, reach: 11 });
  M.roof = scanLit(phys({ ...skinProps, color: 0xdfe6f1 }), U, { cut: true, spill: 0.3, reach: 11 });

  [M.paint2, M.roof, M.black, M.alu].forEach((m) => calm(m, 1)); calm(M.paint, 1, 0.07); calm(M.glass, 1, 0.09); calm(M.skin, 1.05); calm(M.chrome, 1.15, 0.42);

  const add = (geo, mat, parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); parent.add(o); return o;
  };
  const both = (fn) => { fn(1); fn(-1); };

  // ---- wheels (axle along z, outer face at +z)
  const tyreGeo = (() => {
    const w = 0.031, R = WHEEL_R;
    const prof = [[0.064, -w * 0.72], [0.072, -w * 0.98], [0.088, -w * 1.06], [0.098, -w * 0.98], [R - 0.0015, -w * 0.84], [R, -w * 0.6]];
    for (const z of [-0.26, 0.26]) prof.push([R, w * (z - 0.04)], [R - 0.005, w * (z - 0.02)], [R - 0.005, w * (z + 0.05)], [R, w * (z + 0.07)]);
    prof.push([R, w * 0.6], [R - 0.0015, w * 0.84], [0.098, w * 0.98], [0.088, w * 1.06], [0.072, w * 0.98], [0.064, w * 0.72]);
    const gs = [toCreasedNormals(lathe(prof, N(40, 24)).rotateX(Math.PI / 2), 0.6)];
    if (!low) for (let i = 0; i < 28; i++) for (const s of [-1, 1]) { // shoulder lugs
      const a = (i + (s > 0 ? 0.5 : 0)) / 28 * TAU;
      gs.push(box(0.009, 0.004, w * 0.32).translate(0, R + 0.0004, s * w * 0.78).rotateZ(a).toNonIndexed());
    }
    return mergeGeometries(gs.map((g) => { g = g.index ? g.toNonIndexed() : g; return g; }));
  })();
  const innerTyre = lathe([[0.06, -0.03], [0.088, -0.033], [0.103, -0.026], [WHEEL_R, -0.018], [WHEEL_R, 0.018], [0.103, 0.026], [0.088, 0.033], [0.06, 0.03]], N(36, 22)).rotateX(Math.PI / 2);
  const rimGeo = (steer) => {
    const z0 = steer ? 0.012 : -0.02; // steer rims bulge out, drive rims dish in
    const face = steer
      ? [[0.066, 0.02], [0.0635, 0.024], [0.06, 0.02], [0.058, 0.004], [0.05, 0.003], [0.036, 0.016], [0.026, 0.019], [0.024, 0.03], [0.016, 0.036], [0.0001, 0.037]]
      : [[0.066, 0.024], [0.0635, 0.027], [0.06, 0.023], [0.057, z0], [0.05, z0 - 0.002], [0.036, z0 + 0.002], [0.03, z0 + 0.004], [0.028, z0 + 0.034], [0.02, z0 + 0.04], [0.0001, z0 + 0.041]];
    return toCreasedNormals(lathe(face, N(32, 20)).rotateX(Math.PI / 2), 0.6);
  };
  const rimS = rimGeo(true), rimD = rimGeo(false);
  const nut = cyl(0.0026, 0.003, 0.008, 6).rotateX(Math.PI / 2), hole = new THREE.CircleGeometry(0.0064, 12).translate(0, 0, 0.0012);
  function wheel(parent, x, side, dual, zOut, steerA = 0) {
    const g = new THREE.Group(); g.position.set(x, WHEEL_R, side * zOut); g.rotation.y = (side > 0 ? 0 : Math.PI) + steerA; parent.add(g);
    add(tyreGeo.clone(), M.rubber, g);
    add((dual ? rimD : rimS).clone(), M.chrome, g);
    if (dual) add(innerTyre.clone(), M.rubber, g, 0, 0, -0.072);
    const zn = dual ? -0.017 : 0.017;
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; add(nut.clone(), M.chrome, g, Math.cos(a) * 0.035, Math.sin(a) * 0.035, zn); if (!low || i % 2) add(hole.clone(), M.black, g, Math.cos(a + 0.3) * 0.0505, Math.sin(a + 0.3) * 0.0505, dual ? -0.0212 : 0.0045); }
    add(cyl(0.052, 0.052, 0.05, 18), M.black, g, 0, 0, dual ? -0.05 : -0.02, Math.PI / 2);
  }

  buildTractor();
  buildTrailer();
  buildYard();
  buildDriver();
  bake(yard);

  // ------------------------------------------------------------- the tractor
  // Authored pointing to +x with the king pin at the origin.
  function buildTractor() {
    const g = new THREE.Group(); g.position.set(KING, 0, 0); g.rotation.y = Math.PI + TURN; yard.add(g);
    // chassis
    both((s) => add(rbox(1.42, 0.045, 0.016, 0.004), M.black, g, 0.5, 0.19, s * 0.07));
    for (const x of [-0.19, 0.3, 0.55, 1.1]) add(box(0.02, 0.03, 0.14), M.black, g, x, 0.19, 0);
    for (const x of [-0.115, 0.115]) add(cyl(0.013, 0.013, 0.4, 10), M.black, g, x, WHEEL_R, 0, Math.PI / 2);
    add(new THREE.SphereGeometry(0.035, 14, 10), M.black, g, -0.115, WHEEL_R, 0); add(new THREE.SphereGeometry(0.035, 14, 10), M.black, g, 0.115, WHEEL_R, 0);
    add(cyl(0.012, 0.012, 0.36, 10), M.black, g, 1.02, WHEEL_R, 0, Math.PI / 2);
    // fifth wheel
    const fw = new THREE.Shape(); fw.absarc(0, 0, 0.09, 0.35, TAU - 0.35); fw.lineTo(0.02, 0); fw.closePath();
    add(slab(fw, 0.014, 0.003), M.black, g, 0, 0.246, 0, Math.PI / 2, 0, Math.PI);
    // axles
    both((s) => { wheel(g, -0.115, s, true, 0.205); wheel(g, 0.115, s, true, 0.205); wheel(g, 1.02, s, false, 0.19, 0.2); });
    // polished half fenders over the drive tandem, flaps
    both((s) => {
      for (const x of [-0.115, 0.115]) add(new THREE.CylinderGeometry(0.119, 0.119, 0.14, N(28), 1, true, -0.95, 1.9).rotateX(Math.PI / 2).rotateZ(Math.PI), M.fender ??= calm(std({ color: 0xc9d1dd, metalness: 1, roughness: 0.2, side: THREE.DoubleSide }), 1.1, 0.4), g, x, WHEEL_R, s * 0.17);
      add(rbox(0.006, 0.14, 0.13, 0.002), M.black, g, -0.25, 0.12, s * 0.17);
      add(decal(0.08, 0.08, 6), M.decal, g, -0.2545, 0.12, s * 0.17, 0, -Math.PI / 2);
      add(rbox(0.012, 0.018, 0.03, 0.004), M.red, g, -0.245, 0.215, s * 0.14);
    });
    // hood, with a raised centre and side louvres
    add(loft([[0.86, 0.17, 0.24, 0.555, 0.05], [0.95, 0.166, 0.24, 0.552, 0.05], [1.12, 0.151, 0.24, 0.536, 0.05], [1.235, 0.139, 0.24, 0.518, 0.05], [1.262, 0.134, 0.245, 0.51, 0.048]], N(8, 5)), M.paint, g);
    add(loft([[0.87, 0.05, 0.5, 0.567, 0.02], [1.1, 0.045, 0.5, 0.55, 0.02], [1.25, 0.035, 0.49, 0.526, 0.016]], 4), M.paint, g);
    both((s) => {
      for (let i = 0; i < 9; i++) add(rbox(0.005, 0.075, 0.006, 0.002), M.chrome, g, 0.93 + i * 0.013, 0.44, s * (0.167 - i * 0.0011), 0, s * 0.09);
      add(rbox(0.36, 0.007, 0.004, 0.002), M.chrome, g, 1.07, 0.375, s * 0.154, 0, s * 0.085);
    });
    // grille
    const gr = roundedShape(0.262, 0.3, 0.05), inner = roundedShape(0.222, 0.258, 0.036); gr.holes.push(inner);
    add(slab(gr, 0.03, 0.007, 4), M.chrome, g, 1.272, 0.375, 0, 0, Math.PI / 2);
    add(box(0.006, 0.26, 0.225), M.black, g, 1.262, 0.375, 0);
    for (let i = 0; i < 15; i++) add(cyl(0.0034, 0.0034, 0.256, 8), M.chrome, g, 1.274, 0.375, (i - 7) * 0.0148);
    add(rbox(0.012, 0.018, 0.224, 0.004), M.chrome, g, 1.278, 0.375, 0);
    add(rbox(0.008, 0.034, 0.06, 0.004), M.paint, g, 1.291, 0.503, 0);
    add(tube([[1.2, 0.532, 0], [1.235, 0.545, 0], [1.262, 0.562, 0]], 0.004, 8), M.chrome, g); // hood ornament
    // bumper, deep and slightly wrapped
    add(loft([[-0.225, 0.02, 0.07, 0.205, 0.012], [-0.19, 0.022, 0.066, 0.208, 0.014], [0.19, 0.022, 0.066, 0.208, 0.014], [0.225, 0.02, 0.07, 0.205, 0.012]], 4), M.chrome, g, 1.312, 0, 0, 0, Math.PI / 2);
    add(rbox(0.006, 0.05, 0.1, 0.004), M.black, g, 1.334, 0.145, 0); add(decal(0.09, 0.09, 7), M.decal, g, 1.3378, 0.145, 0, 0, Math.PI / 2);
    both((s) => {
      add(cyl(0.019, 0.019, 0.01, 20), M.chrome, g, 1.335, 0.14, s * 0.12, 0, 0, Math.PI / 2); add(cyl(0.0145, 0.0145, 0.012, 20), M.head, g, 1.336, 0.14, s * 0.12, 0, 0, Math.PI / 2);
      for (let i = 0; i < 3; i++) add(new THREE.SphereGeometry(0.0055, 10, 8), M.amber, g, 1.332, 0.185, s * (0.1 + i * 0.03));
      // tow hooks
      add(new THREE.TorusGeometry(0.012, 0.0035, 8, 16), M.black, g, 1.34, 0.095, s * 0.075, 0, Math.PI / 2);
    });
    // front fenders: one flowing blade from the bumper back to the step
    both((s) => {
      const f = new THREE.Shape(), c = 1.02, R = 0.142, r = 0.122, y = WHEEL_R;
      f.moveTo(c + 0.205, 0.17); f.bezierCurveTo(c + 0.2, 0.25, c + 0.12, y + R + 0.012, c, y + R + 0.006);
      f.bezierCurveTo(c - 0.12, y + R + 0.004, c - 0.15, 0.2, c - 0.25, 0.12); f.lineTo(c - 0.25, 0.095);
      f.lineTo(c - 0.17, 0.095); f.bezierCurveTo(c - 0.13, 0.13, c - r, 0.17, c - r * 0.72, y + r * 0.72);
      f.absarc(c, y, r, Math.PI * 0.75, 0.3, true); f.lineTo(c + 0.15, 0.14); f.closePath();
      add(slab(f, 0.105, 0.012, 4, 22), M.paint, g, 0, 0, s * 0.187);
      add(slab(roundedShape(0.09, 0.05, 0.02), 0.012, 0.004), M.chrome, g, 0.815, 0.11, s * 0.215, Math.PI / 2); // step
      // twin headlights in a chrome pod on a stalk
      add(slab(roundedShape(0.105, 0.056, 0.024), 0.05, 0.01, 4), M.chrome, g, 1.215, 0.318, s * 0.2, 0, Math.PI / 2);
      add(tube([[1.2, 0.318, s * 0.17], [1.19, 0.33, s * 0.15], [1.18, 0.335, s * 0.12]], 0.007, 6), M.chrome, g);
      for (const o of [-0.024, 0.024]) { add(cyl(0.02, 0.02, 0.006, 22), M.black, g, 1.24, 0.318, s * 0.2 + o, 0, 0, Math.PI / 2); add(new THREE.SphereGeometry(0.0175, 18, 10, 0, TAU, 0, 1.2).rotateZ(-Math.PI / 2), M.head, g, 1.237, 0.318, s * 0.2 + o); }
      add(rbox(0.03, 0.014, 0.012, 0.005), M.amber, g, 1.2, 0.352, s * 0.2);
    });
    // cab
    const cab = shape([[0.62, 0.21], [0.915, 0.21], [0.915, 0.55], [0.872, 0.79], [0.845, 0.806], [0.62, 0.812]]);
    add(slab(cab, 0.4, 0.022, N(5, 3)), M.paint, g);
    const slope = Math.atan2(0.043, 0.24);
    both((s) => add(rbox(0.008, 0.178, 0.166, 0.004), M.glass, g, 0.8985, 0.672, s * 0.088, 0, 0, slope));
    add(rbox(0.014, 0.186, 0.01, 0.003), M.chrome, g, 0.9, 0.672, 0, 0, 0, slope);
    both((s) => { add(cyl(0.0018, 0.0018, 0.12, 6), M.black, g, 0.916, 0.63, s * 0.075, s * 0.75, 0, slope); });
    // visor: polished drop visor over the glass
    add(slab(shape([[0, 0], [0.075, -0.052], [0.079, -0.047], [0.012, 0.018], [0, 0.018]]), 0.4, 0.002, 2), M.chrome, g, 0.868, 0.782, 0);
    // roof lights and horns
    for (let i = -2; i <= 2; i++) { add(cyl(0.007, 0.009, 0.012, 12), M.chrome, g, 0.82, 0.818, i * 0.075); add(new THREE.SphereGeometry(0.0085, 12, 8).scale(1.3, 0.8, 1), M.amber, g, 0.824, 0.828, i * 0.075); }
    both((s) => { add(lathe([[0.004, 0], [0.005, 0.07], [0.008, 0.095], [0.016, 0.112]], 16).rotateZ(-Math.PI / 2), M.fender, g, 0.68, 0.833, s * 0.038); add(cyl(0.0035, 0.0035, 0.02, 6), M.chrome, g, 0.72, 0.822, s * 0.038); });
    both((s) => {
      // door: seam, window, handle, hinges, trim, number
      const z = s * 0.2005;
      const win = shape([[0.69, 0.575], [0.876, 0.575], [0.845, 0.752], [0.69, 0.752]]);
      const rim = shape([[0.68, 0.565], [0.889, 0.565], [0.853, 0.762], [0.68, 0.762]]);
      add(slab(rim, 0.006, 0.002, 2), M.chrome, g, 0, 0, z); add(slab(win, 0.01, 0.002, 2), M.glass, g, 0, 0, z);
      add(rbox(0.007, 0.177, 0.012, 0.002), M.chrome, g, 0.832, 0.663, z); // quarter window post
      for (const [x, y, w, h] of [[0.668, 0.51, 0.003, 0.56], [0.905, 0.4, 0.003, 0.34], [0.786, 0.232, 0.24, 0.003]]) add(box(w, h, 0.002), M.black, g, x, y, z);
      add(rbox(0.036, 0.009, 0.01, 0.004), M.chrome, g, 0.694, 0.5, z + s * 0.004);
      for (const y of [0.3, 0.52]) add(rbox(0.016, 0.02, 0.006, 0.002), M.chrome, g, 0.905, y, z);
      add(decal(0.13, 0.13, 0), M.decal, g, 0.785, 0.44, z + s * 0.0015, 0, s > 0 ? 0 : Math.PI);
      add(rbox(0.52, 0.009, 0.006, 0.002), M.chrome, g, 0.655, 0.345, s * 0.202); // belt line
      add(rbox(0.52, 0.004, 0.006, 0.002), M.paint2, g, 0.655, 0.331, s * 0.2015);
      // west-coast mirrors
      add(rbox(0.014, 0.125, 0.05, 0.007), M.chrome, g, 0.905, 0.665, s * 0.275); add(box(0.002, 0.108, 0.038), M.glass, g, 0.897, 0.665, s * 0.275);
      add(tube([[0.88, 0.755, s * 0.2], [0.9, 0.765, s * 0.25], [0.905, 0.75, s * 0.275], [0.905, 0.58, s * 0.275], [0.9, 0.565, s * 0.25], [0.89, 0.57, s * 0.2]], 0.0032, 18, 5), M.chrome, g);
      // sleeper side: window, vent, marker
      add(slab(roundedShape(0.09, 0.075, 0.018), 0.006, 0.002), M.chrome, g, 0.51, 0.7, s * 0.2075); add(slab(roundedShape(0.076, 0.061, 0.013), 0.01, 0.002), M.glass, g, 0.51, 0.7, s * 0.2075);
      for (let i = 0; i < 5; i++) add(new THREE.SphereGeometry(0.0055, 8, 6), M.amber, g, 0.42 + i * 0.045, 0.262, s * 0.209);
      // luggage door
      for (const [x, y, w, h] of [[0.51, 0.31, 0.15, 0.002], [0.51, 0.225, 0.15, 0.002], [0.435, 0.267, 0.002, 0.085], [0.585, 0.267, 0.002, 0.085]]) add(box(w, h, 0.002), M.black, g, x, y, s * 0.2075);
      // fuel tank with straps, cap and steps
      add(cyl(0.077, 0.077, 0.35, N(32, 20)), M.chrome, g, 0.565, 0.145, s * 0.165, 0, 0, Math.PI / 2);
      both((e) => add(new THREE.SphereGeometry(0.077, N(32, 20), 5, 0, TAU, 0, Math.PI / 2).scale(1, 0.2, 1).rotateZ(-e * Math.PI / 2), M.chrome, g, 0.565 + e * 0.175, 0.145, s * 0.165));
      for (const x of [0.45, 0.68]) add(new THREE.TorusGeometry(0.0785, 0.0035, 6, N(36, 20)), M.black, g, x, 0.145, s * 0.165, 0, Math.PI / 2);
      add(cyl(0.013, 0.013, 0.016, 14), M.chrome, g, 0.62, 0.216, s * 0.2, s * 0.6);
      for (const y of [0.105, 0.175]) add(rbox(0.12, 0.008, 0.03, 0.002), M.black, g, 0.56, y, s * 0.245);
      // stack: shield, pipe, mitred tip
      add(cyl(0.024, 0.024, 0.34, 24), M.chrome, g, 0.6, 0.6, s * 0.236); add(cyl(0.0165, 0.0165, 0.2, 20), M.chrome, g, 0.6, 0.32, s * 0.236);
      add(cyl(0.02, 0.02, 0.24, 24), M.chrome, g, 0.6, 0.88, s * 0.236);
      add(tube([[0.6, 0.99, s * 0.236], [0.596, 1.03, s * 0.236], [0.575, 1.062, s * 0.236]], 0.02, 10, 18), M.chrome, g);
      add(cyl(0.017, 0.017, 0.002, 18), M.black, g, 0.5745, 1.0635, s * 0.236, 0, 0, 0.55);
      for (let i = 0; i < 9; i++) add(new THREE.TorusGeometry(0.0246, 0.0014, 4, 12), M.black, g, 0.6, 0.47 + i * 0.033, s * 0.236, Math.PI / 2);
      for (const y of [0.5, 0.74]) add(rbox(0.014, 0.012, 0.05, 0.003), M.chrome, g, 0.6, y, s * 0.216);
      // air cleaner by the cowl
      add(cyl(0.041, 0.041, 0.13, N(32, 20)), M.chrome, g, 0.962, 0.455, s * 0.213); add(new THREE.SphereGeometry(0.041, 20, 5, 0, TAU, 0, Math.PI / 2).scale(1, 0.55, 1), M.chrome, g, 0.962, 0.52, s * 0.213);
      add(cyl(0.041, 0.026, 0.03, 24), M.chrome, g, 0.962, 0.375, s * 0.213); for (const y of [0.42, 0.495]) add(new THREE.TorusGeometry(0.0415, 0.002, 6, 28), M.black, g, 0.962, y, s * 0.213, Math.PI / 2);
      add(tube([[0.962, 0.55, s * 0.2], [0.94, 0.55, s * 0.18], [0.92, 0.53, s * 0.15]], 0.012, 8), M.black, g);
    });
    // sleeper
    add(slab(shape([[0.385, 0.21], [0.632, 0.21], [0.632, 0.86], [0.6, 0.885], [0.4, 0.885], [0.385, 0.87]]), 0.412, 0.024, N(5, 3)), M.paint, g);
    add(rbox(0.012, 0.6, 0.38, 0.004), M.black, g, 0.63, 0.52, 0);
    // back wall: deck plate, line connections and work light
    add(rbox(0.13, 0.006, 0.26, 0.002), M.alu, g, 0.31, 0.216, 0);
    add(rbox(0.012, 0.05, 0.12, 0.004), M.alu, g, 0.381, 0.43, 0);
    add(rbox(0.02, 0.03, 0.05, 0.005), M.lamp, g, 0.38, 0.78, 0);
  }

  // ------------------------------------------------------------- the trailer
  function buildTrailer() {
    const g = yard, { x0, x1, y0, y1, w } = T, L = x1 - x0, H = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    // painted walls: +z side reads front to rear, -z side is mirrored so its text reads too
    const wall = (z, ry) => add(new THREE.PlaneGeometry(L - 0.03, H - 0.05, 1, 1), M.skin, g, cx, cy, z, 0, ry);
    wall(w, 0); // the livery sweeps up towards the rear on this side
    const back = wall(-w, Math.PI); back.geometry.attributes.uv.needsUpdate = true;
    add(box(L - 0.02, 0.008, w * 2 - 0.02), M.roof, g, cx, y1 - 0.006, 0);
    add(rbox(0.012, H - 0.02, w * 2 - 0.03, 0.004), M.roof, g, x0 + 0.004, cy, 0);
    // rails and posts
    both((s) => {
      add(rbox(L, 0.032, 0.014, 0.005), M.alu, g, cx, y1 - 0.014, s * (w - 0.002));
      add(rbox(L, 0.04, 0.016, 0.004), M.alu, g, cx, y0 + 0.014, s * (w - 0.002));
      add(cyl(0.018, 0.018, H - 0.004, 16), M.alu, g, x0 + 0.014, cy, s * (w - 0.014));
      for (let i = 0; i < 8; i++) add(decal(0.105, 0.017, 3), M.decal, g, x0 + 0.1 + i * 0.18, y0 + 0.014, s * (w + 0.0068), 0, s > 0 ? 0 : Math.PI);
      for (const x of [x0 + 0.03, cx, x1 - 0.05]) { const m = x > cx + 0.1 ? M.red : M.amber; add(rbox(0.022, 0.012, 0.008, 0.004), m, g, x, y1 - 0.014, s * (w + 0.007)); add(rbox(0.026, 0.013, 0.008, 0.004), m, g, x === cx ? cx : x, y0 - 0.018, s * (w - 0.005)); }
      // ribs, seen only where the scan opens the wall
      for (let i = 1; i < 15; i++) add(box(0.006, H - 0.03, 0.008), M.alu, g, x0 + 0.015 + (i / 15) * (L - 0.03), cy, s * (w - 0.008));
    });
    for (let i = 1; i < 15; i++) add(box(0.006, 0.01, w * 2 - 0.03), M.alu, g, x0 + (i / 15) * L, y1 - 0.02, 0);
    // inside: floor, far liner, ceiling light line
    add(box(L - 0.03, 0.012, w * 2 - 0.02), M.liner, g, cx, y0 + 0.01, 0);
    add(new THREE.PlaneGeometry(L - 0.03, H - 0.03), M.liner, g, cx, cy, -w + 0.014);
    for (let i = 0; i < 9; i++) add(box(L - 0.04, 0.004, 0.01), M.alu, g, cx, y0 + 0.018, -0.2 + i * 0.05);
    // chassis: cross members, slider rails, landing gear, belly tank
    for (let i = 0; i < N(22, 12); i++) add(box(0.008, 0.024, w * 2 - 0.03), M.alu, g, x0 + 0.05 + i * (L - 0.1) / (N(22, 12) - 1), y0 - 0.012, 0);
    both((s) => {
      add(rbox(0.62, 0.032, 0.016, 0.004), M.black, g, 0.86, y0 - 0.036, s * 0.1);
      add(rbox(0.03, 0.17, 0.03, 0.004), M.alu, g, 0.22, y0 - 0.1, s * 0.16); add(rbox(0.02, 0.09, 0.02, 0.003), M.chrome, g, 0.22, 0.06, s * 0.16); add(rbox(0.075, 0.01, 0.06, 0.004), M.black, g, 0.22, 0.008, s * 0.16);
      add(tube([[0.225, 0.2, s * 0.15], [0.34, y0 - 0.02, s * 0.1]], 0.006, 4), M.alu, g);
    });
    add(cyl(0.006, 0.006, 0.32, 8), M.alu, g, 0.22, 0.2, 0, Math.PI / 2);
    add(tube([[0.22, 0.19, 0.17], [0.22, 0.19, 0.225], [0.22, 0.15, 0.232], [0.22, 0.15, 0.25]], 0.004, 12, 6), M.chrome, g); // crank
    add(cyl(0.056, 0.056, 0.2, N(28, 18)), M.paint2, g, 0.45, y0 - 0.085, 0.15, 0, 0, Math.PI / 2); for (const x of [0.39, 0.51]) add(new THREE.TorusGeometry(0.057, 0.003, 6, 28), M.black, g, x, y0 - 0.085, 0.15, 0, Math.PI / 2);
    // tandem
    for (const x of [0.79, 1.02]) { both((s) => wheel(g, x, s, true, 0.222)); add(cyl(0.014, 0.014, 0.42, 10), M.black, g, x, WHEEL_R, 0, Math.PI / 2); both((s) => add(cyl(0.024, 0.024, 0.06, 14), M.black, g, x + 0.06, 0.18, s * 0.1)); }
    both((s) => { add(rbox(0.006, 0.17, 0.13, 0.002), M.black, g, 1.15, 0.13, s * 0.18); add(decal(0.09, 0.09, 6), M.decal, g, 1.1545, 0.12, s * 0.18, 0, Math.PI / 2); });
    // papers tube and inspection sticker by the nose
    add(cyl(0.014, 0.014, 0.1, 16), M.chrome, g, -0.1, 0.42, w + 0.012, 0, 0, Math.PI / 2); add(cyl(0.016, 0.016, 0.012, 16), M.black, g, -0.046, 0.42, w + 0.012, 0, 0, Math.PI / 2);
    add(decal(0.07, 0.07, 2), M.decal, g, 0.3, 0.4, w + 0.002);

    // reefer unit on the nose
    const rx = x0 - 0.055;
    add(loft([[-0.2, 0.052, 0.44, 0.955, 0.03], [-0.185, 0.058, 0.43, 0.965, 0.035], [0.185, 0.058, 0.43, 0.965, 0.035], [0.2, 0.052, 0.44, 0.955, 0.03]], 5), M.paint2, g, rx, 0, 0, 0, Math.PI / 2);
    add(rbox(0.008, 0.2, 0.32, 0.004), M.black, g, rx - 0.057, 0.82, 0);
    for (let i = 0; i < 9; i++) add(rbox(0.008, 0.006, 0.31, 0.002), M.alu, g, rx - 0.0615, 0.735 + i * 0.021, 0, 0, 0, 0.5);
    add(rbox(0.006, 0.16, 0.36, 0.003), M.paint, g, rx - 0.057, 0.55, 0);
    both((s) => { for (let i = 0; i < 6; i++) add(rbox(0.07, 0.006, 0.006, 0.002), M.black, g, rx, 0.74 + i * 0.024, s * 0.2005); add(rbox(0.05, 0.05, 0.006, 0.003), M.black, g, rx, 0.62, s * 0.2); });
    add(decal(0.044, 0.044, 4), M.decal, g, rx, 0.62, 0.2036);

    // rear: frame, two doors, lock rods, hinges, seal, lamps, guard
    const xr = x1;
    both((s) => add(rbox(0.03, H + 0.02, 0.034, 0.006), M.chrome, g, xr, cy, s * (w - 0.012)));
    add(rbox(0.032, 0.05, w * 2, 0.007), M.chrome, g, xr, y1 - 0.018, 0); add(rbox(0.036, 0.055, w * 2, 0.007), M.chrome, g, xr, y0 + 0.008, 0);
    both((s) => {
      add(rbox(0.014, H - 0.075, w - 0.032, 0.005), M.paint, g, xr + 0.006, cy + 0.005, s * (w / 2 - 0.013));
      for (const z of [0.045, 0.165]) {
        add(cyl(0.0052, 0.0052, H - 0.03, 10), M.chrome, g, xr + 0.023, cy, s * z);
        for (const y of [y0 + 0.06, cy - 0.12, cy + 0.15, y1 - 0.07]) add(rbox(0.014, 0.018, 0.026, 0.003), M.alu, g, xr + 0.019, y, s * z);
        add(rbox(0.007, 0.012, 0.085, 0.003), M.chrome, g, xr + 0.031, cy - 0.07, s * (z + (z < 0.1 ? 0.034 : -0.034)));
        for (const y of [y0 + 0.012, y1 - 0.02]) add(rbox(0.022, 0.022, 0.02, 0.004), M.alu, g, xr + 0.022, y, s * z);
      }
      for (let i = 0; i < 5; i++) add(rbox(0.012, 0.022, 0.05, 0.004), M.chrome, g, xr + 0.017, y0 + 0.1 + i * 0.135, s * (w - 0.032));
      add(decal(0.14, 0.018, 3), M.decal, g, xr + 0.0142, y0 + 0.065, s * 0.105, 0, Math.PI / 2);
      for (let i = 0; i < 2; i++) { add(cyl(0.021, 0.021, 0.008, 20), M.black, g, xr + 0.008, 0.222, s * (0.2 - i * 0.052), 0, 0, Math.PI / 2); add(cyl(0.0175, 0.0175, 0.012, 20), M.red, g, xr + 0.009, 0.222, s * (0.2 - i * 0.052), 0, 0, Math.PI / 2); }
      add(rbox(0.018, 0.13, 0.02, 0.003), M.alu, g, xr - 0.01, 0.165, s * 0.12);
      add(rbox(0.016, 0.02, 0.03, 0.004), M.red, g, xr + 0.012, y1 - 0.02, s * 0.21);
    });
    add(rbox(0.02, 0.048, w * 2 - 0.03, 0.004), M.alu, g, xr - 0.012, 0.222, 0);
    for (let i = -1; i <= 1; i++) add(rbox(0.01, 0.012, 0.026, 0.004), M.red, g, xr + 0.017, y1 - 0.018, i * 0.05);
    add(rbox(0.02, 0.026, w * 2 - 0.06, 0.005), M.alu, g, xr - 0.01, 0.1, 0);
    for (let i = -2; i <= 2; i++) add(decal(0.084, 0.02, 3), M.decal, g, xr + 0.0006, 0.1, i * 0.084, 0, Math.PI / 2);
    add(decal(0.13, 0.13, 1), M.decal, g, xr + 0.0142, 0.86, 0.105, 0, Math.PI / 2);
    // bolt seal on the right-hand door
    add(cyl(0.0035, 0.0035, 0.04, 8), M.chrome, g, xr + 0.037, cy - 0.083, 0.112); add(cyl(0.0085, 0.0085, 0.016, 12), M.hoseB, g, xr + 0.037, cy - 0.105, 0.112);

    // coiled air lines between the cab and the trailer nose
    const from = new THREE.Vector3(0.375, 0.43, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI + TURN).add(new THREE.Vector3(KING, 0, 0));
    [[M.hoseR, 0.04], [M.hoseB, -0.04], [M.black, 0]].forEach(([mat, off], k) => {
      const a = from.clone().add(new THREE.Vector3(off * 0.4, 0, off)), b = new THREE.Vector3(x0 - 0.002, 0.36, off * 1.6), pts = [], n = N(150, 80), turns = 13;
      const dir = b.clone().sub(a).normalize(), side = new THREE.Vector3(0, 1, 0).cross(dir).normalize(), up = dir.clone().cross(side);
      for (let i = 0; i <= n; i++) { const t = i / n, r = 0.0115 * Math.min(1, t * 8, (1 - t) * 8), an = t * turns * TAU; pts.push(a.clone().lerp(b, t).addScaledVector(side, Math.cos(an) * r).addScaledVector(up, Math.sin(an) * r).add(new THREE.Vector3(0, -Math.sin(t * Math.PI) * (0.06 + k * 0.012), 0))); }
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), N(200, 100), 0.0032, low ? 3 : 4), mat, g);
    });
    // freight: pallets of cartons, only ever seen through the scan
    const r = rng(5), m4 = new THREE.Matrix4(), carton = box(0.098, 0.098, 0.098);
    { const uv = carton.attributes.uv, [u0, v0, u1, v1] = DECAL(5); for (let k = 0; k < uv.count; k++) uv.setXY(k, lerp(u0, u1, clamp01(uv.getX(k))), lerp(v0, v1, clamp01(uv.getY(k)))); }
    const spots = [];
    for (let p = 0; p < 6; p++) for (const pz of [-0.115, 0.115]) {
      const px = x0 + 0.145 + p * 0.232, layers = 3 + Math.floor(r() * 3);
      add(box(0.21, 0.01, 0.205), M.wood ??= scanLit(std({ color: 0x9a6b3e, roughness: 0.85 }), U, { spill: 0.9 }), g, px, y0 + 0.046, pz);
      for (const o of [-0.08, 0, 0.08]) add(box(0.03, 0.022, 0.2), M.wood, g, px + o, y0 + 0.03, pz);
      for (let l = 0; l < layers; l++) for (const i of [-1, 1]) for (const j of [-1, 1]) if (l < layers - 1 || r() > 0.2) spots.push([px + i * 0.0505, y0 + 0.101 + l * 0.1, pz + j * 0.0505]);
    }
    const cargo = new THREE.InstancedMesh(carton, scanLit(std({ map: decalTex, roughness: 0.78 }), U, { spill: 0.8 }), spots.length);
    const tint = new THREE.Color();
    spots.forEach((p, i) => { m4.makeRotationY(Math.floor(r() * 4) * Math.PI / 2 + (r() - 0.5) * 0.05).setPosition(...p); cargo.setMatrixAt(i, m4); cargo.setColorAt(i, tint.setHSL(0.09, 0.12, 0.72 + r() * 0.28)); });
    cargo.userData.live = true; cargo.userData.noShadow = true; yard.add(cargo);
  }

  // ---------------------------------------------------------------- the yard
  function buildYard() {
    const g = yard, zc = SZ;
    const top = scanLit(std({ map: canvasTexture(1024, 748, drawYard), roughness: 1, metalness: 0.1 }), U, { spill: 0.62, reach: 5, wet: true });
    calm(top, 0.95);
    const s = roundedShape(SW, SD, 0.16), tg = new THREE.ShapeGeometry(s, 10).rotateX(-Math.PI / 2), uv = tg.attributes.uv, p = tg.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / SW + 0.5, 0.5 - p.getZ(i) / SD);
    add(tg, top, g, SX, 0, zc);
    add(slab(roundedShape(SW, SD, 0.16), 0.058, 0.01, 3, 12), M.black, g, SX, -0.0296, zc, -Math.PI / 2);
    // brushed trim line round the slab
    const ring = roundedShape(SW + 0.004, SD + 0.004, 0.162); ring.holes.push(roundedShape(SW - 0.01, SD - 0.01, 0.155));
    add(slab(ring, 0.01, 0.002, 1, 12), M.trim = std({ color: 0x7f8aa0, metalness: 0.9, roughness: 0.5 }), g, SX, -0.02, zc, -Math.PI / 2);
    // gantry rails
    for (const z of [-0.4, 0.4]) { add(rbox(1.56, 0.012, 0.03, 0.003), M.black, g, 0.44, 0.005, z); add(rbox(1.56, 0.008, 0.008, 0.002), M.chrome, g, 0.44, 0.013, z); for (const x of [-0.34, 1.215]) add(rbox(0.02, 0.05, 0.05, 0.005), M.hoseR, g, x, 0.025, z); }

    // pickup board on two posts, with hooded yard lamps
    const bx = 0.36, bz = -0.76, bw = 0.86, bh = 1.03, by = 1.62;
    add(rbox(bw, bh, 0.07, 0.022, 4), M.black, g, bx, by, bz);
    add(slab(roundedShape(bw + 0.012, bh + 0.012, 0.03), 0.016, 0.004), M.chrome, g, bx, by, bz + 0.02);
    both((e) => {
      add(cyl(0.022, 0.026, by - 0.5, 18), M.alu, g, bx + e * 0.3, (by - 0.5) / 2, bz); add(cyl(0.05, 0.055, 0.018, 20), M.black, g, bx + e * 0.3, 0.009, bz);
      for (let i = 0; i < 4; i++) add(cyl(0.005, 0.005, 0.014, 6), M.chrome, g, bx + e * 0.3 + Math.cos(i * TAU / 4 + 0.8) * 0.04, 0.022, bz + Math.sin(i * TAU / 4 + 0.8) * 0.04);
      add(tube([[bx + e * 0.3, by + bh / 2, bz - 0.01], [bx + e * 0.3, by + bh / 2 + 0.06, bz], [bx + e * 0.3, by + bh / 2 + 0.065, bz + 0.1], [bx + e * 0.3, by + bh / 2 + 0.045, bz + 0.15]], 0.007, 16), M.chrome, g);
      add(lathe([[0.014, 0.034], [0.02, 0.03], [0.034, 0.012], [0.062, 0]], 24), M.shade ??= phys({ color: 0x0054d2, metalness: 0.4, roughness: 0.35, clearcoat: 1, side: THREE.DoubleSide }), g, bx + e * 0.3, by + bh / 2 + 0.012, bz + 0.152, -0.3);
      add(new THREE.SphereGeometry(0.022, 14, 10), M.lamp, g, bx + e * 0.3, by + bh / 2 + 0.014, bz + 0.15);
    });
    add(tube([[bx - 0.3, 0.5, bz], [bx + 0.3, 1.0, bz]], 0.008, 2), M.alu, g); add(tube([[bx + 0.3, 0.5, bz], [bx - 0.3, 1.0, bz]], 0.008, 2), M.alu, g);
    // back of the board: vents, service door, cable
    const plate = new THREE.PlaneGeometry(0.72, 0.405), pu = plate.attributes.uv; // the logo, borrowed from the trailer's side
    for (let i = 0; i < pu.count; i++) pu.setXY(i, lerp(0.045, 0.585, pu.getX(i)), lerp(0.225, 0.835, pu.getY(i)));
    add(rbox(0.75, 0.435, 0.014, 0.01), M.chrome, g, bx, by + 0.2, bz - 0.036); add(plate, M.skin, g, bx, by + 0.2, bz - 0.0436, 0, Math.PI);
    for (let i = 0; i < 5; i++) add(rbox(0.5, 0.01, 0.008, 0.003), M.alu, g, bx, by - 0.055 - i * 0.022, bz - 0.036);
    add(rbox(0.5, 0.28, 0.012, 0.01), M.paint, g, bx, by - 0.33, bz - 0.038); add(rbox(0.014, 0.05, 0.014, 0.004), M.chrome, g, bx + 0.21, by - 0.33, bz - 0.048);
    add(tube([[bx + 0.1, by - bh / 2, bz - 0.01], [bx + 0.26, 0.8, bz - 0.03], [bx + 0.335, 0.4, bz - 0.01], [bx + 0.38, 0.02, bz - 0.05], [bx + 0.62, 0.01, bz - 0.02], [1.2, 0.01, -0.42]], 0.007, 40), M.black, g);

    // cones and chocks
    M.cone = std({ color: 0xff5a1f, roughness: 0.55 });
    for (const [x, z] of [[0.98, 0.72], [-0.28, 0.86], [1.05, -0.62]]) {
      add(rbox(0.085, 0.008, 0.085, 0.003), M.black, g, x, 0.004, z, 0, x * 3);
      add(lathe([[0.034, 0.006], [0.031, 0.012], [0.009, 0.128], [0.007, 0.132], [0.0001, 0.132]], 22), M.cone, g, x, 0, z);
      add(cyl(0.0187, 0.0232, 0.03, 22, true).scale(1.02, 1, 1.02), M.tape ??= std({ color: 0xf4f7ff, roughness: 0.3, metalness: 0.2, side: THREE.DoubleSide }), g, x, 0.066, z);
    }
    const wedge = shape([[0, 0], [0.07, 0], [0.058, 0.04], [0.046, 0.042]]);
    add(slab(wedge, 0.05, 0.004), M.cone, g, 0.627, 0.0, 0.222); add(slab(wedge, 0.05, 0.004), M.cone, g, 1.185, 0, 0.222, 0, Math.PI);
  }

  // The driver, photographing the trailer: the photo proof comes from the yard.
  function buildDriver() {
    const g = new THREE.Group(); g.position.set(0.6, 0, 0.55); g.rotation.y = Math.PI - 0.5; yard.add(g); // faces the trailer (+z local)
    const cloth = (c, r = 0.9) => std({ color: c, roughness: r });
    const denim = cloth(0x1d2b4a), vest = cloth(0xd8f226, 0.6), shirt = cloth(0x3a5c9e), skin = cloth(0xb98262, 0.65), n = N(16, 10);
    const limb = (pts, r, mat) => add(tube(pts, r, N(10, 6), N(10, 7)), mat, g);
    both((s) => {
      limb([[s * 0.021, 0.018, 0], [s * 0.021, 0.09, 0.004], [s * 0.017, 0.175, 0]], 0.0155, denim);
      add(rbox(0.026, 0.02, 0.054, 0.008, 2), M.black, g, s * 0.022, 0.01, 0.01);
      limb([[s * 0.033, 0.279, 0], [s * 0.044, 0.247, 0.02], [s * 0.043, 0.24, 0.034], [s * 0.022, 0.29, 0.082]], 0.0085, shirt); // arms up
      add(new THREE.SphereGeometry(0.011, 10, 8), skin, g, s * 0.018, 0.297, 0.09);
      add(rbox(0.007, 0.07, 0.0485, 0.003), M.tape, g, s * 0.019, 0.243, 0);
    });
    add(lathe([[0.0001, 0.165], [0.029, 0.167], [0.031, 0.2], [0.034, 0.252], [0.031, 0.28], [0.013, 0.295], [0.0001, 0.297]], n + 4).scale(1.08, 1, 0.72), vest, g);
    add(lathe([[0.0315, 0.206], [0.034, 0.207], [0.0345, 0.217], [0.032, 0.218]], n + 4).scale(1.08, 1, 0.73), M.tape, g);
    add(cyl(0.011, 0.012, 0.024, 10), skin, g, 0, 0.302, 0); add(new THREE.SphereGeometry(0.0235, n, 12).scale(0.92, 1.1, 1), skin, g, 0, 0.332, 0.002);
    add(new THREE.SphereGeometry(0.0255, n, 8, 0, TAU, 0, 1.45).scale(0.95, 1, 1.03), M.paint, g, 0, 0.336, 0); add(rbox(0.036, 0.004, 0.03, 0.0015), M.paint, g, 0, 0.341, 0.034, 0.12); // cap
    add(rbox(0.056, 0.03, 0.005, 0.002), M.black, g, 0, 0.312, 0.098); add(new THREE.PlaneGeometry(0.049, 0.024), M.lamp, g, 0, 0.312, 0.0948, 0, Math.PI); // phone, screen towards the driver
  }

  // ---------------------------------------------------------- the live board
  const boardCanvas = document.createElement('canvas'); boardCanvas.width = 512; boardCanvas.height = 736;
  const bctx = boardCanvas.getContext('2d');
  const boardTex = new THREE.CanvasTexture(boardCanvas); boardTex.colorSpace = THREE.SRGBColorSpace; boardTex.anisotropy = 8;
  let boardKey = '';
  function setBoard(n, qc, live) {
    const k = `${n}${qc}${live}`; if (k === boardKey) return; boardKey = k;
    drawBoard(bctx, 512, 736, n, qc, live); boardTex.needsUpdate = true;
  }
  setBoard(0, false, false);
  const screenMat = phys({ color: 0x000000, emissive: 0xffffff, emissiveMap: boardTex, emissiveIntensity: 0.95, roughness: 0.18, clearcoat: 0.6, clearcoatRoughness: 0.1 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.81, 0.98), screenMat);
  screen.position.set(0.36, 1.62, -0.7225); screen.userData.noShadow = true; yard.add(screen);

  // -------------------------------------------------------------- the gantry
  const gantry = new THREE.Group(); yard.add(gantry);
  const led = std({ color: 0xffffff, emissive: 0xcfe0ff, emissiveIntensity: 2 });
  {
    const W = 0.96, Ht = 1.24, g = new THREE.Group();
    const portal = (w, h, t, r) => { // an upside-down U, legs on the ground
      const s = new THREE.Shape(), a = w / 2, b = a - t, q = Math.max(0.01, r - t);
      s.moveTo(-a, 0.03); s.lineTo(-a, h - r); s.absarc(-a + r, h - r, r, Math.PI, Math.PI / 2, true); s.lineTo(a - r, h); s.absarc(a - r, h - r, r, Math.PI / 2, 0, true);
      s.lineTo(a, 0.03); s.lineTo(b, 0.03); s.lineTo(b, h - t - q); s.absarc(b - q, h - t - q, q, 0, Math.PI / 2); s.lineTo(-b + q, h - t); s.absarc(-b + q, h - t - q, q, Math.PI / 2, Math.PI); s.lineTo(-b, 0.03);
      return s;
    };
    add(slab(portal(W, Ht, 0.085, 0.13), 0.1, 0.012, 4, 14), M.paint2, g, 0, 0, 0, 0, Math.PI / 2);
    add(slab(portal(W + 0.008, Ht + 0.004, 0.05, 0.13), 0.05, 0.004, 2, 14), M.paint, g, 0, 0, 0, 0, Math.PI / 2);
    for (const x of [-0.034, 0.034]) add(slab(portal(W - 0.164, Ht - 0.081, 0.008, 0.052), 0.011, 0.002, 1, 12), led, g, x, 0, 0, 0, Math.PI / 2);
    both((s) => {
      add(rbox(0.2, 0.05, 0.075, 0.012, 3), M.black, g, 0, 0.045, s * 0.4);
      for (const x of [-0.065, 0.065]) add(cyl(0.016, 0.016, 0.02, 16), M.chrome, g, x, 0.027, s * 0.4, Math.PI / 2);
      add(rbox(0.052, 0.12, 0.008, 0.004), M.black, g, 0, 0.42, s * 0.4835); // controls
      for (let i = 0; i < 3; i++) add(cyl(0.007, 0.007, 0.006, 12), [M.hoseR, M.hoseB, M.chrome][i], g, 0, 0.385 + i * 0.03, s * 0.489, Math.PI / 2);
      for (const y of [0.3, 0.72]) { add(rbox(0.036, 0.05, 0.03, 0.007), M.black, g, 0.0, y, s * 0.385); add(cyl(0.012, 0.012, 0.012, 16), M.glass, g, 0, y, s * 0.367, Math.PI / 2); }
    });
    for (const z of [-0.18, 0, 0.18]) { add(rbox(0.045, 0.035, 0.06, 0.008), M.black, g, 0, Ht - 0.1, z); add(cyl(0.015, 0.015, 0.01, 18), M.glass, g, 0, Ht - 0.12, z); }
    add(cyl(0.022, 0.026, 0.012, 18), M.black, g, 0, Ht + 0.006, 0.3); add(new THREE.SphereGeometry(0.02, 16, 10, 0, TAU, 0, Math.PI / 2).scale(1, 1.4, 1), led, g, 0, Ht + 0.012, 0.3); // beacon
    bake(g); gantry.add(...g.children);
  }
  // sheet of light inside the portal, and its line on the ground
  const sheetMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uCol: { value: new THREE.Color() }, uA: { value: 0 }, uT: { value: 0 } },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec2 vUv;uniform vec3 uCol;uniform float uA,uT;
      void main(){vec2 e=min(vUv,1.-vUv);float edge=exp(-e.x*26.)+exp(-(1.-vUv.y)*24.);
      float l=.5+.5*sin(vUv.y*170.-uT*5.);float roll=smoothstep(.12,0.,abs(fract(vUv.y+uT*.35)-.5));
      gl_FragColor=vec4(uCol*(.07+edge*.34+l*.035+roll*.13)*uA,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(0.79, 1.12), sheetMat); sheet.rotation.y = Math.PI / 2; sheet.position.y = 0.58; sheet.userData.noShadow = true; gantry.add(sheet);

  // ------------------------------------------------ checks, viewfinder, flash
  const badgeGeo = (() => {
    const col = (g, r, gg, b) => { g = g.index ? g.toNonIndexed() : g; const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length; i += 3) { c[i] = r; c[i + 1] = gg; c[i + 2] = b; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g; };
    const tick = shape([[-0.026, 0.002], [-0.017, 0.011], [-0.008, 0.002], [0.017, 0.027], [0.026, 0.018], [-0.008, -0.016]]);
    return mergeGeometries([
      col(cyl(0.05, 0.05, 0.01, 28).rotateX(Math.PI / 2), 0.02, 0.62, 0.3),
      col(new THREE.TorusGeometry(0.05, 0.0065, 6, 28), 0.95, 0.97, 1),
      col(slab(tick, 0.012, 0.002, 1).translate(0, -0.005, 0.008), 1, 1, 1),
    ]);
  })();
  const badges = new THREE.InstancedMesh(badgeGeo, phys({ vertexColors: true, roughness: 0.3, clearcoat: 1, emissive: 0x0b5a33, emissiveIntensity: 0.35 }), CHECKS.length);
  badges.frustumCulled = false; badges.userData.noShadow = true; yard.add(badges);
  const finder = (() => {
    const gs = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) gs.push(new THREE.PlaneGeometry(0.26, 0.042).translate(sx * 0.36, sy * 0.475, 0), new THREE.PlaneGeometry(0.042, 0.26).translate(sx * 0.475, sy * 0.36, 0));
    const m = new THREE.Mesh(mergeGeometries(gs), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.25, 0.12), transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    m.renderOrder = 6; m.visible = false; m.userData.noShadow = true; yard.add(m); return m;
  })();
  const glowTex = canvasTexture(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,.55)'); r.addColorStop(0.5, 'rgba(255,255,255,.13)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); });
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, color: 0xdfeaff }));
  flash.renderOrder = 7; flash.visible = false; yard.add(flash);

  // pools of light on the ground: [x, z, sx, sz]; coloured per frame
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }), 4);
  const fwd = new THREE.Vector3(-Math.cos(TURN), 0, Math.sin(TURN));
  {
    const o = new THREE.Object3D();
    [[KING + fwd.x * 1.42, fwd.z * 1.42, 0.62, 0.75], [T.x1 + 0.06, 0, 0.34, 0.8], [0.36, -0.42, 1.9, 1.0], [0.36, 0.1, 2.1, 1.0]].forEach(([x, z, sx, sz], i) => {
      o.position.set(x, 0.0035 + i * 0.0006, z); o.rotation.y = i === 0 ? TURN : 0; o.scale.set(sx, 1, sz); o.updateMatrix(); pools.setMatrixAt(i, o.matrix); pools.setColorAt(i, new THREE.Color(0, 0, 0));
    });
    pools.renderOrder = 2; pools.frustumCulled = false; pools.userData.noShadow = true; yard.add(pools);
  }

  // fit: the yard slab spans 2.5 x 2.2 and its underside sits on the floor
  const FIT = 2.5 / (SW + 0.004);
  yard.scale.setScalar(FIT); yard.position.set(-SX * FIT, 0.0596 * FIT, -SZ * FIT);

  // ------------------------------------------------------------------ motion
  const WHITE = new THREE.Color(0.62, 0.8, 1), GREEN = new THREE.Color(0.12, 1, 0.48), scanCol = new THREE.Color(), tmp = new THREE.Color();
  const dummy = new THREE.Object3D();
  let clock = 0, awake = 0, lastT = null;

  // Where the gantry is at loop time q.
  function gantryAt(q) {
    const home = CHECKS[0].x, end = CHECKS[CHECKS.length - 1].x;
    if (q >= SIGNED) return lerp(end, home, smooth((q - SIGNED - 0.5) / (LOOP - SIGNED - 0.9)));
    const i = Math.floor((q - START) / STEP);
    if (i < 0) return home;
    if (i >= CHECKS.length) return end;
    return lerp(i ? CHECKS[i - 1].x : home, CHECKS[i].x, smooth(((q - START) - i * STEP) / MOVE));
  }

  function update(time, focus = 0, { dt, reducedMotion = false } = {}) {
    const step = dt ?? Math.min(0.1, Math.max(0, time - (lastT ?? time))); lastT = time;
    const f = clamp01(focus), on = f > 0.45;
    if (reducedMotion) { awake = f; clock = SIGNED + 1.2; time = 0; }
    else {
      awake = clamp01(awake + (on ? 1.4 : -1.1) * step);
      if (awake === 0) clock = 0; else clock += step;
    }
    const e = smooth(awake), q = clock % LOOP;

    const idleX = 0.42 + 0.2 * Math.sin(time * 0.35);
    const x = reducedMotion ? 0.42 : lerp(idleX, gantryAt(q), e);
    gantry.position.x = x; U.uX.value = x;

    // green after QC signs off
    const signed = e * span(q, SIGNED, SIGNED + 0.35) * (1 - span(q, RESET, RESET + 0.6));
    const open = reducedMotion ? 1 : 1 - span(q, SIGNED - 0.3, SIGNED + 0.5) + span(q, LOOP - 0.5, LOOP); // the wall closes when the job is done
    U.uBand.value = lerp(0.1, 0.2 * open, e);
    scanCol.copy(WHITE).lerp(GREEN, signed * 0.92);
    U.uScanCol.value.copy(scanCol);
    U.uScan.value = 0.75 + 0.35 * e;
    led.emissive.copy(scanCol).lerp(tmp.setRGB(1, 1, 1), 0.25 * (1 - signed)); led.emissiveIntensity = 1.4 + 0.7 * e;
    sheetMat.uniforms.uCol.value.copy(scanCol); sheetMat.uniforms.uA.value = 0.8 + 0.7 * e; sheetMat.uniforms.uT.value = time;

    // checks
    let done = 0, fl = 0; finder.visible = false;
    for (let i = 0; i < CHECKS.length; i++) {
      const c = CHECKS[i], shot = START + i * STEP + MOVE;
      const pop = span(q, shot + 0.12, shot + 0.42) * (1 - span(q, RESET + i * 0.06, RESET + 0.3 + i * 0.06)) * e;
      if (q > shot + 0.12 && q < RESET) done++;
      const over = 1 + 0.35 * Math.sin(Math.PI * clamp01((q - shot - 0.12) / 0.45)), rear = !!c.ry;
      dummy.position.set(c.at[0] + (rear ? 0.02 : 0), c.at[1] + (rear ? 0.1 : i === 3 ? 0.115 : 0.088), c.at[2] + (rear ? 0 : 0.022));
      dummy.rotation.set(0, c.ry ?? 0, 0); dummy.scale.setScalar(Math.max(1e-4, pop * over)); dummy.updateMatrix(); badges.setMatrixAt(i, dummy.matrix);
      if (q > shot - 0.55 && q < shot + 0.4 && e > 0.3 && !reducedMotion) {
        const k = smooth((q - shot + 0.55) / 0.45);
        finder.visible = true; finder.position.set(...c.at); if (rear) finder.position.x += 0.03; else finder.position.z += 0.04;
        finder.rotation.y = c.ry ?? 0; finder.scale.set(c.w, c.h ?? c.w, 1).multiplyScalar(lerp(1.5, 1, k)); if (c.h) finder.position.y += c.h * 0.5 * (lerp(1.5, 1, k) - 1);
        finder.material.opacity = k * (1 - span(q, shot + 0.15, shot + 0.4));
        if (q > shot) { fl = Math.exp(-(q - shot) * 11); U.uFlashAt.value.set(...c.at); }
      }
    }
    badges.instanceMatrix.needsUpdate = true;
    U.uFlash.value = fl * 2.2;
    flash.visible = fl > 0.02; if (flash.visible) { flash.position.copy(finder.position); flash.scale.setScalar(0.25 + 0.75 * fl); flash.material.opacity = fl * 0.75; }
    setBoard(e > 0.05 ? done : 0, signed > 0.4, e > 0.3 && q < RESET);

    // truck lamps wake with focus; markers breathe a little when idle
    const hum = 0.06 * Math.sin(time * 2.1);
    M.head.emissiveIntensity = lerp(0.55, 3.2, e); M.amber.emissiveIntensity = lerp(1.2 + hum, 2.6, e);
    const lightsCheck = START + 4 * STEP, blink = e * (q > lightsCheck && q < lightsCheck + STEP ? (Math.sin((q - lightsCheck) * 15) > 0 ? 1 : 0.15) : 0.45);
    M.red.emissiveIntensity = 0.8 + 3 * blink;
    screenMat.emissiveIntensity = lerp(0.7, 1.0, e);
    pools.setColorAt(0, tmp.setRGB(0.95, 0.88, 0.72).multiplyScalar(0.12 + 0.6 * e));
    pools.setColorAt(1, tmp.setRGB(0.9, 0.05, 0.05).multiplyScalar(0.15 + 0.55 * blink));
    pools.setColorAt(2, tmp.setRGB(0.4, 0.55, 1).multiplyScalar(0.2 + 0.1 * e));
    pools.setColorAt(3, tmp.copy(GREEN).multiplyScalar(0.22 * signed));
    pools.instanceColor.needsUpdate = true;
  }
  update(0, 0, { dt: 0 });

  return { group, update, dispose() { disposeTree(group); [rimS, rimD, tyreGeo, innerTyre, nut, hole].forEach((g) => g.dispose()); badges.dispose(); pools.dispose(); group.removeFromParent(); } };
}
