// merlin.js: Merlin, clinical supply AI, as a cold-chain forecasting engine.
//
// What you are looking at, and why:
//   scroll      the trial protocol, unrolling into the reader. Lines the reader
//               picks out light up (every extracted input carries a citation).
//   gears       a planetary clockwork that really meshes: the deterministic
//               engine. It drives everything; nothing here is guessed.
//   big vial    one known past (the single line through the liquid) opening
//               into many simulated futures (Monte Carlo). Rings are percentiles.
//   small vials the stock, one well per week, passing under the monitor.
//   two keys    accept and dismiss. The resupply waits until a key is pressed.
//
// Focus story (one loop, STORY seconds): read, forecast, use up stock, flag the
// stockout, wait for a person, accept, resupply.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { bake, canvasTexture, clamp01, disposeTree, lerp, rng, smooth, span } from '../kit.js';

export const mood = {
  bg: '#04090F', floor: '#0A141C',
  key: '#EAF5FF', keyIntensity: 2.3,
  rim: '#6CC4FF', rimIntensity: 1.7,
  fill: '#1D3D52', fillIntensity: 0.9,
  env: 0.85,
  accent: '#62C6FF', accentIntensity: 3.5,
};

const TAU = Math.PI * 2;
const ICE = new THREE.Color('#7FD6FF');
const GLOW = new THREE.Color('#2FB4FF');  // lamps and light lines: deeper, so bloom stays blue
const AMBER = new THREE.Color('#C4700A');
const ROSE = new THREE.Color('#A0163C');
const ALERT = new THREE.Color('#FF4A1C');

// ------------------------------------------------------------------ layout
// Angles run counter-clockwise from +x seen from above, like rotation.y, so
// the front (+z) is -90 degrees.
const FRONT = -Math.PI / 2, STATION = FRONT + TAU / 20; // the monitor stands one well to the right of the keys
const polar = (a, r, y = 0, out = new THREE.Vector3()) => out.set(Math.cos(a) * r, y, -Math.sin(a) * r);

const WEEKS = 20;               // wells in the magazine
const WELL_R = 0.965;           // where they sit
const DECK = 0.4;               // top of the magazine
const SINK = 0.42;               // how far a used vial drops

const Z_SUN = 40, Z_PLANET = 10, Z_RING = 60, PLANETS = 5;
const R_SUN = 0.55, R_PLANET = R_SUN * Z_PLANET / Z_SUN, R_RING = R_SUN * Z_RING / Z_SUN;
const PLANET0 = THREE.MathUtils.degToRad(-4);

const V = { bottom: 0.45, r: 0.5, shoulder: 1.68, neckY: 1.86, neckR: 0.235, top: 1.93 };
const FAN = { y0: 0.82, y1: 1.66, spread: 0.405 };   // today, horizon, widest spread
const LIQUID = { bottom: 0.5, r: 0.462, full: 0.29, low: 0.06 };

// scroll path: from the roll (front left, high) round the back to the reader
// (front right, low), so the front of the vial stays clear
const SCROLL = { a0: THREE.MathUtils.degToRad(-160), a1: THREE.MathUtils.degToRad(-402), r0: 0.98, r1: 0.77, y0: 1.98, y1: 1.0, w: 0.34 };

const STORY = 17, USED = 12;    // seconds per loop, weeks of stock before it runs out

// ------------------------------------------------------------------- shapes
function gearOutline(r, z, { inner = false, target = new THREE.Shape() } = {}) {
  const m = (2 * r) / z, tip = (inner ? -0.8 : 0.8) * m, root = (inner ? 1 : -1) * m, p = TAU / z;
  const pts = [];
  for (let i = 0; i < z; i++) {
    const c = i * p;
    for (const [d, off] of [[root, -0.27], [tip, -0.13], [tip, 0.13], [root, 0.27]]) {
      const a = c + off * p, R = r + d;
      pts.push(new THREE.Vector2(Math.cos(a) * R, Math.sin(a) * R));
    }
  }
  if (inner) pts.reverse();
  target.setFromPoints(pts);
  return target;
}
const circleHole = (x, y, r) => { const h = new THREE.Path(); h.absarc(x, y, r, 0, TAU, true); return h; };
function plate(shape, h, bevel, curveSegments = 24) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: h - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments });
  g.translate(0, 0, bevel);
  { const n = g.attributes.normal, uv = g.attributes.uv; for (let i = 0; i < n.count; i++) if (Math.abs(n.getZ(i)) < 0.9) uv.setXY(i, 0.3, 0.3); }
  g.rotateX(-Math.PI / 2); // lies flat, rising from y = 0
  return g;
}
const lathe = (pts, seg) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
// Rounds the corners of a lathe profile so edges catch light.
function soften(pts, r = 0.012, n = 3) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = new THREE.Vector2(...pts[i]), a = new THREE.Vector2(...pts[i - 1]).sub(p), b = new THREE.Vector2(...pts[i + 1]).sub(p);
    const k = Math.min(r, a.length() * 0.45, b.length() * 0.45);
    const A = p.clone().add(a.setLength(k)), B = p.clone().add(b.setLength(k));
    for (let j = 0; j <= n; j++) { const t = j / n, u = 1 - t; out.push([u * u * A.x + 2 * u * t * p.x + t * t * B.x, u * u * A.y + 2 * u * t * p.y + t * t * B.y]); }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const starShape = (R, r, n = 4) => {
  const s = new THREE.Shape();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + Math.PI / 2, b = a + Math.PI / n;
    const p = [Math.cos(a) * R, Math.sin(a) * R], q = [Math.cos(b) * r, Math.sin(b) * r];
    if (!i) s.moveTo(...p); else s.lineTo(...p);
    s.lineTo(...q);
  }
  s.closePath(); return s;
};

// ----------------------------------------------------------------- textures
const FONT = '"Geist", ui-sans-serif, system-ui, "Helvetica Neue", Arial, sans-serif';

// Turned metal: fine concentric rings, used for roughness and bump.
const turnedTexture = () => canvasTexture(1024, 1024, (g, w) => {
  const rand = rng(11);
  g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, w, w);
  for (let r = w * 0.72; r > 1; r -= 1) {
    const v = 122 + rand() * 60 | 0;
    g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 1.4;
    g.beginPath(); g.arc(w / 2, w / 2, r, 0, TAU); g.stroke();
  }
}, { color: false });

// Red channel: frost. Green channel: white print on the glass. u wraps the
// vial, v runs from the foot to the shoulder.
const glassTexture = (size) => canvasTexture(size, size, (g, w, h) => {
  const rand = rng(5);
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'lighter';
  // frost creeping up from the foot, as branching ferns
  const branch = (x, y, a, len, wid, depth) => {
    const n = 7; let px = x, py = y;
    for (let i = 1; i <= n; i++) {
      a += (rand() - 0.5) * 0.24;
      const nx = px + Math.cos(a) * len / n, ny = py + Math.sin(a) * len / n;
      for (const o of px < w * 0.1 ? [0, w] : px > w * 0.9 ? [-w, 0] : [0]) { g.strokeStyle = `rgba(255,0,0,${0.3 + 0.35 * rand()})`; g.lineWidth = wid * (1 - i / (n + 2)); g.beginPath(); g.moveTo(px + o, py); g.lineTo(nx + o, ny); g.stroke(); }
      px = nx; py = ny;
      if (depth) for (const s of [-1, 1]) branch(px, py, a + s * (0.75 + rand() * 0.25), len * 0.34 * (1.1 - i / n), wid * 0.6, depth - 1);
    }
  };
  for (let i = 0; i < 46; i++) branch(rand() * w, h + 6, -Math.PI / 2 + (rand() - 0.5) * 0.9, h * (0.1 + 0.3 * rand() * rand()), 2.6, 2);
  const fade = g.createLinearGradient(0, h, 0, h * 0.8); fade.addColorStop(0, 'rgba(255,0,0,.1)'); fade.addColorStop(1, 'rgba(255,0,0,0)');
  g.fillStyle = fade; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) { const y = h * (1 - Math.pow(rand(), 2.4) * 0.6); g.fillStyle = `rgba(255,0,0,${rand() * 0.35})`; g.fillRect(rand() * w, y, 1.5, 1.5); }
  // printed scale and name, twice round the vial
  for (const cx of [0.2, 0.7]) {
    g.fillStyle = '#0f0';
    const x0 = w * (cx + 0.18), top = h * 0.12, bot = h * 0.66;
    for (let i = 0; i <= 24; i++) { const y = lerp(bot, top, i / 24), L = i % 4 === 0 ? 0.03 : 0.014; g.fillRect(x0 - w * L, y - 1, w * L, i % 4 === 0 ? 3 : 2); }
    g.save(); g.translate(w * (cx - 0.105), h * 0.66); g.rotate(-Math.PI / 2);
    g.font = `700 ${h * 0.05}px ${FONT}`; g.textBaseline = 'middle';
    if ('letterSpacing' in g) g.letterSpacing = `${h * 0.012}px`;
    g.fillText('MERLIN', 0, 0);
    g.font = `500 ${h * 0.0185}px ${FONT}`; if ('letterSpacing' in g) g.letterSpacing = `${h * 0.003}px`;
    g.fillText('Clinical supply forecast', 0, h * 0.043);
    g.restore();
  }
}, { color: false });

// The protocol. Text runs along the scroll. `mask` draws only the passages the
// reader cites, so they can light up on their own.
const CITED = [[0.06, 1, 0.13], [0.3, 2, 0.12], [0.53, 1, 0.1], [0.56, 4, 0.14], [0.8, 3, 0.15], [0.33, 5, 0.09]];
const paperTexture = (mask) => canvasTexture(mask ? 512 : 1024, mask ? 128 : 256, (g, w, h) => {
  const rand = rng(23), line = (i) => h * (0.27 + i * 0.105);
  g.fillStyle = mask ? '#000' : '#F4EFE3'; g.fillRect(0, 0, w, h);
  if (mask) {
    g.fillStyle = '#fff';
    for (const [x, l, len] of CITED) g.fillRect(x * w - 2, line(l) - h * 0.04, len * w + 4, h * 0.082);
    return;
  }
  for (let i = 0; i < 1800; i++) { g.fillStyle = `rgba(120,95,60,${rand() * 0.06})`; g.fillRect(rand() * w, rand() * h, 1 + rand() * 5, 1); }
  g.fillStyle = 'rgba(120,95,60,.22)'; g.fillRect(0, h * 0.055, w, 1.5); g.fillRect(0, h * 0.94, w, 1.5);
  const heads = ['Study arms', 'Visit schedule', 'Dosing', 'Storage'];
  const body = 'patients are randomised to an arm at the first visit and receive one kit at each dispensing visit until the end of treatment or early withdrawal the depot ships to each site before the visit window opens and unused kits are returned and counted'.split(' ');
  let k = 0;
  heads.forEach((t, c) => {
    const x0 = (c * 0.25 + 0.02) * w, x1 = x0 + w * 0.21;
    g.fillStyle = '#16232E'; g.font = `700 ${h * 0.085}px ${FONT}`; g.fillText(t, x0, h * 0.175);
    g.font = `500 ${h * 0.058}px ${FONT}`; g.fillStyle = '#3B464E';
    for (let i = 0; i < 6; i++) { let x = x0; const y = line(i) + h * 0.022; while (true) { const wd = body[k % body.length], ww = g.measureText(wd + ' ').width; if (x + ww > x1) break; g.fillText(wd, x, y); x += ww; k++; } }
    g.fillStyle = 'rgba(120,95,60,.25)'; g.fillRect((c + 1) * 0.25 * w - 2, h * 0.1, 1.5, h * 0.8);
  });
}, { color: !mask, repeat: [1, 1] });

// Band printed round the housing: one quarter of it, repeated.
const bandTexture = () => canvasTexture(1024, 80, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.textBaseline = 'middle';
  for (let i = 0; i < 60; i++) g.fillRect((i / 60) * w, i % 5 ? h - 9 : h - 16, 2, 16);
  const x = w * 0.15; g.save(); g.translate(x, h * 0.4); g.lineWidth = 3; g.strokeStyle = '#fff'; g.lineCap = 'round';
  for (let i = 0; i < 6; i++) { g.rotate(TAU / 6); g.beginPath(); g.moveTo(0, 0); g.lineTo(19, 0); g.moveTo(10, 0); g.lineTo(15, 6); g.moveTo(10, 0); g.lineTo(15, -6); g.stroke(); }
  g.restore();
  g.font = `700 40px ${FONT}`; if ('letterSpacing' in g) g.letterSpacing = '9px'; g.fillText('MERLIN', x + 36, h * 0.42);
  g.font = `500 19px ${FONT}`; if ('letterSpacing' in g) g.letterSpacing = '2px'; g.fillText('Clinical supply. Keep cold.', x + 256, h * 0.43);
}, { color: false, repeat: [4, 1] });

// ---------------------------------------------------------------- materials
// Clear glass without transmission: see-through face on, bright at the edges,
// and reflections add on top. `tex` carries frost and print.
function glassMaterial(tex, { side = THREE.FrontSide, tint = '#BFE6FF', body = 0.03, edge = 0.5 } = {}) {
  const m = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.05, metalness: 0, transparent: true, depthWrite: false, side });
  if (tex) m.defines = { USE_UV: '', HAS_PRINT: '' };
  const u = { uTex: { value: tex }, uFrost: { value: 1 } };
  m.userData.u = u;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uTex; uniform float uFrost;')
      .replace('#include <opaque_fragment>', `
        float ndv = abs(dot(normal, normalize(vViewPosition)));
        float fr = pow(1. - ndv, 2.6);
        float spec = dot(totalSpecular, vec3(.33));
        vec3 body = diffuseColor.rgb * fr * .55;
        float a = ${body.toFixed(3)} + fr * ${edge.toFixed(3)};
        #ifdef HAS_PRINT
          vec3 tx = texture2D(uTex, vUv).rgb;
          float fz = clamp(tx.r * uFrost, 0., 1.);
          vec3 lit = totalDiffuse * 1.5 + vec3(.05, .09, .12);
          body = mix(body, lit, fz); a = mix(a, .82, fz);
          body = mix(body, vec3(.62, .8, .9), tx.g); a = max(a, tx.g * .9);
        #endif
        a = clamp(a + spec * .9, 0., 1.);
        outgoingLight = body + min(totalSpecular, vec3(1.1)) / max(a, .3); // capped, so a lamp behind the glass doesn't flare
        diffuseColor.a = a;
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `merlin-glass-${!!tex}-${body}-${edge}`;
  return m;
}

// Shared head of the light shaders: fog fades additive light to nothing.
const LIGHT_VERT = '#include <common>\n#include <fog_pars_vertex>\n';
const LIGHT_FRAG = '#include <common>\n#include <fog_pars_fragment>\n';
const LIGHT_END = `
  #ifdef USE_FOG
    c *= 1. - smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;
function lightMaterial(uniforms, vertexShader, fragmentShader, extra = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms },
    vertexShader: LIGHT_VERT + vertexShader, fragmentShader: LIGHT_FRAG + fragmentShader,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, ...extra,
  });
}

// ------------------------------------------------------------- the forecast
// Half-width of the simulated spread at horizon t (a random walk: grows with
// the square root of time).
const spreadAt = (t) => FAN.spread * Math.pow(t, 0.55);

function buildFutures(low) {
  const rand = rng(77), gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-6)) * Math.cos(TAU * rand());
  const RUNS = low ? 48 : 110, STEPS = low ? 26 : 44, K = 44 / STEPS;
  const pos = [], nxt = [], side = [], info = [], idx = [], tips = [], tipInfo = [];
  // info: x = time 0..1, y = seed, z = kind (0 run, 1 median, 2 ring, 3 past), w = runs out
  const line = (pts, ts, seed, kind, flag) => {
    const base = pos.length / 3;
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      for (const s of [-1, 1]) { pos.push(p.x, p.y, p.z); nxt.push(b.x - a.x, b.y - a.y, b.z - a.z); side.push(s); info.push(ts[i], seed, kind, flag); }
      if (i) { const k = base + i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    });
  };
  for (let r = 0; r < RUNS; r++) {
    // a smooth random walk in the plane, scaled so the set fills the spread
    const a = rand() * TAU, reach = Math.sqrt((r + 0.5) / RUNS);
    let wx = 0, wz = 0, vx = 0, vz = 0; const pts = [], ts = [];
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      vx = vx * 0.93 + gauss() * 0.0034 * K; vz = vz * 0.93 + gauss() * 0.0034 * K;
      if (i) { wx += vx; wz += vz; }
      const R = spreadAt(t) * reach, k = Math.sqrt(t) * 0.8;
      let x = Math.cos(a) * R + wx * k, z = Math.sin(a) * R + wz * k;
      const m = Math.hypot(x, z), max = spreadAt(t) * 1.06 + 1e-4; if (m > max) { x *= max / m; z *= max / m; }
      pts.push(new THREE.Vector3(x, lerp(FAN.y0, FAN.y1, t), z)); ts.push(t);
    }
    const flag = reach > 0.62 && rand() < 0.4 ? 1 : 0;
    line(pts, ts, rand(), 0, flag);
    const e = pts[STEPS]; tips.push(e.x, e.y, e.z); tipInfo.push(1, rand(), 1.0 + rand(), flag);
  }
  { // median
    const pts = [], ts = [];
    for (let i = 0; i <= STEPS; i++) { const t = i / STEPS; pts.push(new THREE.Vector3(Math.sin(t * 5) * 0.012 * t, lerp(FAN.y0, FAN.y1, t), Math.cos(t * 4) * 0.012 * t)); ts.push(t); }
    line(pts, ts, 0, 1, 0);
  }
  { // the past: one line, already known, up through the liquid
    const pts = [], ts = [], n = 26, y0 = LIQUID.bottom + 0.02;
    for (let i = 0; i <= n; i++) { const t = i / n, d = Math.sin(t * Math.PI); pts.push(new THREE.Vector3((Math.sin(t * 13) * 0.02 + Math.sin(t * 29) * 0.008) * d, lerp(y0, FAN.y0, t), Math.cos(t * 11) * 0.016 * d)); ts.push(t); }
    line(pts, ts, 0, 3, 0);
    tips.push(0, FAN.y0, 0); tipInfo.push(0, 0.5, 5, 0);
  }
  for (const t of [0.2, 0.4, 0.6, 0.8, 1]) for (const q of [0.5, 1.07]) { // percentile rings
    const n = low ? 40 : 72, pts = [];
    for (let i = 0; i <= n; i++) { const a = (i / n) * TAU, R = spreadAt(t) * q; pts.push(new THREE.Vector3(Math.cos(a) * R, lerp(FAN.y0, FAN.y1, t), Math.sin(a) * R)); }
    line(pts, pts.map(() => t), q > 1 ? 1 : 0.35, 2, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(nxt, 3));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4));
  g.setIndex(idx);
  const p = new THREE.BufferGeometry();
  p.setAttribute('position', new THREE.Float32BufferAttribute(tips, 3));
  p.setAttribute('aInfo', new THREE.Float32BufferAttribute(tipInfo, 4));

  const u = {
    uTime: { value: 0 }, uHead: { value: 1 }, uTail: { value: 0 }, uGlow: { value: 0.5 }, uAlert: { value: 0 }, uWeek: { value: -1 }, uPulse: { value: -1 },
    uIce: { value: ICE }, uDeep: { value: new THREE.Color('#1E6BFF') }, uAmber: { value: ALERT }, uScale: { value: 600 },
  };
  const sway = `
    uniform float uTime;
    vec3 sway(vec3 p, float t, float kind){
      float a = uTime * .05 + (kind < 2.5 ? sin(uTime * .35 + t * 2.4) * .22 * t : 0.);
      float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x);
    }`;
  const lines = lightMaterial(u, `${sway}
    attribute vec3 aDir; attribute float aSide; attribute vec4 aInfo; varying vec4 vI; varying float vS;
    void main(){
      vI = aInfo; vS = aSide;
      vec4 mvPosition = modelViewMatrix * vec4(sway(position, aInfo.x, aInfo.z), 1.);
      vec3 d = mat3(modelViewMatrix) * sway(aDir, aInfo.x, aInfo.z);
      vec3 n = normalize(cross(d, mvPosition.xyz) + 1e-6);
      float w = aInfo.z < .5 ? .0021 : aInfo.z < 1.5 ? .0065 : aInfo.z < 2.5 ? .0024 : .0075;
      w = max(w, -mvPosition.z * .0005);       // never thinner than about a pixel
      mvPosition.xyz += n * aSide * w;
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`, `
    uniform float uTime, uHead, uTail, uGlow, uAlert, uWeek, uPulse; uniform vec3 uIce, uDeep, uAmber; varying vec4 vI; varying float vS;
    void main(){
      float t = vI.x, past = step(2.5, vI.z), ring = step(1.5, vI.z) * (1. - past), mid = step(.5, vI.z) * (1. - ring - past);
      float on = mix(smoothstep(uHead, uHead - .02, t) * smoothstep(uTail - .02, uTail + .02, t), 1., past);
      if (on < .003) discard;
      float core = 1. - vS * vS * .7;
      float head = smoothstep(.09, 0., abs(uHead - t)) * step(uHead, .995) * (1. - past);
      float run = pow(fract(t * 1.1 - uTime * .16 + vI.y), 9.);                // light travelling up each run
      vec3 col = mix(uIce, uDeep, .75 * smoothstep(.1, 1., t) * (1. - vI.y * .8));
      vec3 c = col * (.2 + .75 * run) + uIce * head * 1.6;
      c = mix(c, vec3(1., .97, .9) * (1.25 + run), mid);
      c = mix(c, uIce * .34 * vI.y, ring);
      c = mix(c, vec3(1., .86, .6) * (1.5 + 1.4 * pow(fract(t - uTime * .5), 6.)), past);
      float hit = vI.w * uAlert * smoothstep(uWeek - .25, uWeek, t);           // the runs that run out
      c = mix(c, uAmber * (.9 + 1.2 * run), hit);
      c += uIce * smoothstep(.07, 0., abs(t - uPulse)) * (1. - past) * 1.1;    // the accept wave
      c *= on * core * mix(uGlow, max(uGlow, .8), past);
      ${LIGHT_END}
    }`, { side: THREE.DoubleSide });
  const dots = lightMaterial(u, `${sway}
    uniform float uHead, uTail, uScale; attribute vec4 aInfo; varying vec4 vI;
    void main(){
      vI = aInfo; bool now = aInfo.x < .5;
      vec4 mvPosition = modelViewMatrix * vec4(sway(position, aInfo.x, 0.), 1.);
      gl_Position = projectionMatrix * mvPosition;
      float on = now ? 1. : smoothstep(.97, 1., uHead) * (1. - smoothstep(.0, .9, uTail));
      gl_PointSize = on * aInfo.z * projectionMatrix[1][1] * uScale * .02 / -mvPosition.z;
      #include <fog_vertex>
    }`, `
    uniform float uTime, uGlow, uAlert; uniform vec3 uIce, uAmber; varying vec4 vI;
    void main(){
      float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard;
      float now = step(vI.x, .5);
      float g = exp(-d * d * 7.) * .55 + exp(-d * d * 40.) * 2.;
      vec3 c = mix(mix(uIce, uAmber, vI.w * uAlert), vec3(1., .8, .5), now);
      c *= g * mix(uGlow * (.7 + .3 * sin(uTime * 2. + vI.y * 40.)), max(uGlow, .6) * (.85 + .15 * sin(uTime * 3.)), now);
      ${LIGHT_END}
    }`);
  dots.uniforms = lines.uniforms;
  return { lines: new THREE.Mesh(g, lines), dots: new THREE.Points(p, dots), u };
}

// ------------------------------------------------------------------- public
export function createObject(theme, { quality = 'high' } = {}) {
  const low = quality === 'low', SEG = low ? 44 : 80;
  const group = new THREE.Group(); 
  const mesh = (geo, mat, parent = group, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); parent.add(o); return o; };
  const tiny = (o) => { o.userData.noShadow = true; return o; };

  // materials
  const turned = turnedTexture(); turned.repeat.set(0.44, 0.44); turned.offset.set(0.5, 0.5);
  const steel = new THREE.MeshStandardMaterial({ color: '#8FA3B2', metalness: 1, roughness: 0.7, roughnessMap: turned, bumpMap: turned, bumpScale: 0.1 });
  const chrome = new THREE.MeshStandardMaterial({ color: '#C2D0DA', metalness: 1, roughness: 0.3 });
  const gold = new THREE.MeshStandardMaterial({ color: '#E3B566', metalness: 1, roughness: 0.62, roughnessMap: turned, bumpMap: turned, bumpScale: 0.03 });
  const goldSmooth = new THREE.MeshStandardMaterial({ color: '#E9BC6E', metalness: 1, roughness: 0.22 });
  const navy = new THREE.MeshPhysicalMaterial({ color: '#0E2434', metalness: 0.55, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.18 });
  // the back light can hit flat metal dead on; cap it so it gleams, not flares
  for (const [m, max] of [[steel, 0.85], [chrome, 1.25], [navy, 1], [gold, 1.1], [goldSmooth, 1.4]]) {
    m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `outgoingLight = min(outgoingLight, vec3(${max.toFixed(2)}));\n#include <opaque_fragment>`); };
    m.customProgramCacheKey = () => `merlin-cap-${max}`;
  }
  const pit = new THREE.MeshStandardMaterial({ color: '#070D13', metalness: 0.3, roughness: 0.7 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#39434A', roughness: 0.85 });

  // ---------------------------------------------------------------- housing
  const still = new THREE.Group(); group.add(still);
  mesh(lathe(soften([[0, 0.03], [1.02, 0.03], [1.04, 0], [1.1, 0], [1.1, 0.045], [1.05, 0.055], [1.05, 0.085], [1.13, 0.095], [1.15, 0.12], [1.15, 0.3], [1.125, 0.325], [1.1, 0.325], [1.1, 0.24], [0, 0.24]], 0.01), SEG), navy, still);
  mesh(lathe([[0, 0.245], [1.09, 0.245]], SEG), pit, still);
  mesh(new THREE.TorusGeometry(1.125, 0.008, 8, SEG).rotateX(Math.PI / 2), goldSmooth, still, 0, 0.323, 0);
  // latches and vents round the back and sides
  for (const d of [0, 62, 118, 180]) {
    const a = THREE.MathUtils.degToRad(d), L = new THREE.Group(); polar(a, 1.155, 0.2, L.position); L.rotation.y = a + Math.PI / 2; still.add(L);
    mesh(new RoundedBoxGeometry(0.13, 0.15, 0.03, 2, 0.01), chrome, L); mesh(new RoundedBoxGeometry(0.07, 0.05, 0.035, 2, 0.008), pit, L, 0, -0.03, 0.006);
    mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.15, 10).rotateZ(Math.PI / 2), goldSmooth, L, 0, 0.055, 0.014);
  }
  for (let i = -4; i <= 4; i++) { const a = Math.PI / 2 + i * 0.055, s = mesh(new RoundedBoxGeometry(0.022, 0.12, 0.02, 1, 0.008), pit, still); polar(a, 1.147, 0.2, s.position); s.rotation.y = a + Math.PI / 2; }
  // band of print round the housing
  const bandTex = bandTexture();
  const band = tiny(mesh(new THREE.CylinderGeometry(1.1515, 1.1515, 0.14, SEG, 1, true), new THREE.MeshStandardMaterial({ color: '#CFE6F2', alphaMap: bandTex, alphaTest: 0.45, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1 }), group, 0, 0.21, 0));
  band.rotation.y = 0.08;
  // light line under the housing
  const underMat = new THREE.MeshBasicMaterial({ color: ICE.clone() });
  tiny(mesh(new THREE.CylinderGeometry(1.053, 1.053, 0.022, SEG, 1, true), underMat, group, 0, 0.07, 0));

  // carrier plate: jewels under the planets, feet for the reader
  mesh(plate((() => { const s = new THREE.Shape(); s.absarc(0, 0, R_RING - 0.03, 0, TAU); return s; })(), 0.03, 0.004, SEG), navy, still, 0, 0.262, 0);

  // --------------------------------------------------------------- clockwork
  const sun = new THREE.Group(); sun.userData.live = true; group.add(sun);
  mesh(plate((() => { const s = gearOutline(R_SUN, Z_SUN); s.holes.push(circleHole(0, 0, 0.4)); return s; })(), 0.07, 0.005), gold, sun, 0, 0.305, 0);
  const planetGeo = (() => { const s = gearOutline(R_PLANET, Z_PLANET); for (let i = 0; i < 4; i++) s.holes.push(circleHole(Math.cos(i * TAU / 4) * 0.066, Math.sin(i * TAU / 4) * 0.066, 0.02)); return plate(s, 0.06, 0.004, 10); })();
  const planets = new THREE.InstancedMesh(planetGeo, gold, PLANETS); group.add(planets);
  const planetAt = [], jewel = new THREE.MeshPhysicalMaterial({ color: '#C4163F', roughness: 0.08, clearcoat: 1, emissive: '#7A0A20', emissiveIntensity: 0.6 });
  for (let i = 0; i < PLANETS; i++) {
    const a = PLANET0 + i * TAU / PLANETS, p = polar(a, R_SUN + R_PLANET, 0.31); planetAt.push({ a, p });
    mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.026, 18), chrome, still, p.x, 0.378, p.z);
    tiny(mesh(new THREE.SphereGeometry(0.019, 14, 8, 0, TAU, 0, Math.PI / 2), jewel, still, p.x, 0.39, p.z));
  }

  // the magazine: ring gear inside, twenty wells
  const magazine = new THREE.Group(); group.add(magazine);
  {
    const s = new THREE.Shape(); s.absarc(0, 0, 1.085, 0, TAU);
    s.holes.push(gearOutline(R_RING, Z_RING, { inner: true, target: new THREE.Path() }));
    for (let i = 0; i < WEEKS; i++) { const a = i * TAU / WEEKS; s.holes.push(circleHole(Math.cos(a) * WELL_R, Math.sin(a) * WELL_R, 0.083)); }
    mesh(plate(s, DECK - 0.3, 0.007, low ? 10 : 18), steel, magazine, 0, 0.3, 0);
    for (let i = 0; i < WEEKS; i++) { // screws between the wells
      const a = (i + 0.5) * TAU / WEEKS, p = polar(a, 1.045, DECK);
      mesh(new THREE.CylinderGeometry(0.013, 0.015, 0.008, 10), chrome, magazine, p.x, p.y, p.z);
      const sl = mesh(new THREE.BoxGeometry(0.02, 0.003, 0.004), pit, magazine, p.x, p.y + 0.004, p.z); sl.rotation.y = a * 5;
    }
    bake(magazine);
  }

  // well lights and the small vials
  const wellGeo = new THREE.TorusGeometry(0.081, 0.0065, 5, low ? 16 : 24).rotateX(Math.PI / 2);
  const wells = tiny(new THREE.InstancedMesh(wellGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), WEEKS)); magazine.add(wells);
  const vs = low ? 12 : 16;
  const miniLiquid = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 });
  miniLiquid.onBeforeCompile = (s) => { // liquid: dark through the middle, light piped to the edge and the surface
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vH = position.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float wet = step(vH, .3), rimL = pow(1. - abs(dot(normal, normalize(vViewPosition))), 1.6);
        totalEmissiveRadiance += wet * diffuseColor.rgb * (.1 + 1.5 * rimL + .9 * smoothstep(.205, .24, vH) + .2 * smoothstep(.02, .2, vH));
        diffuseColor.rgb *= mix(.75, .3, wet);`)
      .replace('#include <opaque_fragment>', 'outgoingLight = min(outgoingLight, vec3(1.3));\n#include <opaque_fragment>');
  };
  const liquidGeo = mergeLathes([[[0, 0.02], [0.05, 0.02], [0.059, 0.03], [0.059, 0.228], [0.052, 0.24], [0, 0.24]], [[0, 0.4], [0.04, 0.4], [0.044, 0.396], [0.044, 0.378], [0, 0.378]].reverse()], vs);
  const minis = [
    new THREE.InstancedMesh(liquidGeo, miniLiquid, WEEKS),
    new THREE.InstancedMesh(lathe(soften([[0.028, 0.31], [0.042, 0.315], [0.042, 0.372], [0.036, 0.38], [0, 0.38]], 0.005, 2), vs), chrome, WEEKS),
    new THREE.InstancedMesh(lathe(soften([[0, 0.004], [0.066, 0.004], [0.068, 0.012], [0.068, 0.245], [0.03, 0.29], [0.03, 0.32]], 0.02, 2), vs), glassMaterial(null, { body: 0.05, edge: 0.55 }), WEEKS),
  ];
  minis[2].renderOrder = 2;
  minis.forEach((m) => { m.frustumCulled = false; magazine.add(m); });
  const armColor = [];
  for (let i = 0; i < WEEKS; i++) { armColor.push(i % 3 === 1 ? ROSE : AMBER); minis[0].setColorAt(i, armColor[i]); wells.setColorAt(i, ICE); }

  // --------------------------------------------------------------- big vial
  mesh(lathe(soften([[0.4, 0.375], [0.545, 0.375], [0.56, 0.4], [0.56, 0.47], [0.53, 0.49], [0.505, 0.49], [0.505, 0.445], [0, 0.445]], 0.01), SEG), chrome, still);
  const collarMat = new THREE.MeshBasicMaterial({ color: ICE.clone() });
  tiny(mesh(new THREE.TorusGeometry(0.561, 0.007, 8, SEG).rotateX(Math.PI / 2), collarMat, group, 0, 0.436, 0));

  const outer = soften([[0, V.bottom], [V.r, V.bottom], [V.r, V.shoulder], [V.neckR, V.neckY], [V.neckR, V.top]], 0.085, 8);
  const glassGeo = lathe(outer, SEG);
  { // v by height, so frost and print sit where they were drawn
    const p = glassGeo.attributes.position, uv = glassGeo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setY(i, clamp01((p.getY(i) - V.bottom) / (V.shoulder + 0.05 - V.bottom)));
  }
  const glassTex = glassTexture(low ? 512 : 1024); glassTex.wrapS = THREE.RepeatWrapping;
  const back = mesh(glassGeo, glassMaterial(null, { side: THREE.BackSide, body: 0.02, edge: 0.3 })); back.renderOrder = 1;
  const inner = mesh(lathe(soften([[0, V.bottom + 0.045], [V.r - 0.03, V.bottom + 0.045], [V.r - 0.03, V.shoulder], [V.neckR - 0.025, V.neckY], [V.neckR - 0.025, V.top]], 0.075, 6), SEG), glassMaterial(null, { body: 0, edge: 0.34 })); inner.renderOrder = 6;
  const front = mesh(glassGeo, glassMaterial(glassTex, {})); front.renderOrder = 7;

  // stopper, crimp and flip-off cap
  const cap = new THREE.Group(); group.add(cap);
  const starMat = new THREE.MeshStandardMaterial({ color: '#FFD48A', metalness: 0.6, roughness: 0.3, emissive: '#FFB347', emissiveIntensity: 0.35 });
  mesh(new THREE.CylinderGeometry(0.205, 0.195, 0.1, 40), rubber, cap, 0, 1.9, 0);
  mesh(lathe(soften([[0.24, 1.895], [0.285, 1.9], [0.3, 1.915], [0.3, 2.06], [0.285, 2.085], [0.2, 2.09]], 0.012, 4), SEG), chrome, cap);
  for (let i = 0; i < 60; i++) { const a = i / 60 * TAU, o = mesh(new THREE.BoxGeometry(0.006, 0.075, 0.012), chrome, cap); polar(a, 0.3, 1.965, o.position); o.rotation.y = a; }
  const capMat = new THREE.MeshPhysicalMaterial({ color: '#1C6E9F', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
  mesh(lathe(soften([[0, 2.088], [0.31, 2.088], [0.322, 2.1], [0.322, 2.15], [0.3, 2.168], [0.235, 2.168], [0.225, 2.158], [0, 2.158]], 0.01, 4), SEG), capMat, cap);
  { const g = new THREE.ExtrudeGeometry(starShape(0.165, 0.045), { depth: 0.012, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 }); g.rotateX(-Math.PI / 2); mesh(g, starMat, cap, 0, 2.158, 0); }
  bake(cap);

  // liquid: the stock on hand
  const liquidU = { uTime: { value: 0 }, uLevel: { value: LIQUID.full }, uGlow: { value: 0.6 } };
  const LQ = `uniform float uTime, uLevel;`;
  const liquidMat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...liquidU }, transparent: true, depthWrite: false, fog: true,
    vertexShader: `#include <common>\n#include <fog_pars_vertex>\n${LQ} varying vec3 vP, vN, vV; varying float vTop;
      void main(){
        vec3 p = position; vTop = uv.y > .999 ? 1. : 0.;
        float r = length(p.xz) / ${LIQUID.r.toFixed(3)};
        p.y = p.y * uLevel;
        float rip = sin(r * 16. - uTime * 2.4) * .0022 * (1. - r * .6) + .014 * smoothstep(.8, 1., r) + sin(p.x * 5. + uTime) * .003;
        p.y += rip * step(.5, position.y);
        vP = p; vN = normalMatrix * normal; vec4 mvPosition = modelViewMatrix * vec4(p, 1.); vV = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `#include <common>\n#include <fog_pars_fragment>\n${LQ} uniform float uGlow; varying vec3 vP, vN, vV; varying float vTop;
      void main(){
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        float h = clamp(vP.y / max(uLevel, .01), 0., 1.);
        float swirl = .5 + .5 * sin(vP.y * 22. + sin(vP.x * 9. + uTime * .5) * 1.7 + sin(vP.z * 8. - uTime * .37) * 1.7);
        float rad = length(vP.xz) / 0.462;
        vec3 deep = vec3(.075, .016, .0), mid = vec3(.27, .066, .0), lit = vec3(.88, .32, .012);
        vec3 c = mix(mid, deep, smoothstep(.15, 1., ndv) * (1. - h * .55));             // thick in the middle, so darker
        c += lit * (.5 * pow(1. - ndv, 2.) + .1 * swirl * h);                           // light piped round the edge
        c += lit * uGlow * .75 * pow(ndv, 7.) * (.35 + .65 * h);                        // lit from the core
        c += vec3(1.1, .5, .12) * smoothstep(.95, 1., h) * .5 * (1. - vTop);           // meniscus
        vec3 surf = mix(mid * .8, lit, .12 + .22 * swirl) + lit * uGlow * 1.1 * exp(-rad * rad * 9.) + vec3(.12, .2, .26) * pow(1. - ndv, 4.);
        c = mix(c, surf + lit * .6 * smoothstep(.93, 1., rad), vTop);
        gl_FragColor = vec4(c, mix(.88, .62 + .3 * pow(1. - ndv, 3.), vTop));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const lg = mergeLiquid(low ? 40 : 72);
  const liquid = mesh(lg, liquidMat, group, 0, LIQUID.bottom, 0); liquid.renderOrder = 3;

  const futures = buildFutures(low);
  futures.lines.renderOrder = 4; futures.dots.renderOrder = 5; group.add(futures.lines, futures.dots);
  tiny(futures.lines);

  // week marker: a ring that climbs the forecast as stock is used
  const weekMat = new THREE.MeshBasicMaterial({ color: ICE.clone(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const week = mesh(new THREE.TorusGeometry(1, 0.007, 6, SEG).rotateX(Math.PI / 2), weekMat); week.renderOrder = 5;

  // ---------------------------------------------------------------- scroll
  const paperTex = paperTexture(false), citeTex = paperTexture(true);
  const N = low ? 90 : 180, M = 6, path = (s, out, nrm, up) => {
    const a = lerp(SCROLL.a0, SCROLL.a1, s), r = lerp(SCROLL.r0, SCROLL.r1, smooth(s)), y = lerp(SCROLL.y0, SCROLL.y1, span(s, 0.32, 1));
    polar(a, r, y, out); nrm.set(Math.cos(a), 0, -Math.sin(a));
    const lean = 0.22 * Math.sin(s * Math.PI); up.set(nrm.x * lean, 1, nrm.z * lean).normalize();
  };
  const _c = new THREE.Vector3(), _n = new THREE.Vector3(), _u = new THREE.Vector3();
  const ribbon = new THREE.BufferGeometry(); let paperLen = 0;
  {
    const pos = [], uv = [], idx = [], prev = new THREE.Vector3();
    for (let i = 0; i <= N; i++) {
      path(i / N, _c, _n, _u); if (i) paperLen += _c.distanceTo(prev); prev.copy(_c);
      for (let j = 0; j <= M; j++) { // a slight curl across the sheet
        const v = j / M - 0.5, curl = v * v * 0.1;
        pos.push(_c.x + _u.x * v * SCROLL.w + _n.x * curl, _c.y + _u.y * v * SCROLL.w, _c.z + _u.z * v * SCROLL.w + _n.z * curl);
        uv.push(paperLen / (SCROLL.w * 4), j / M);
      }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = i * (M + 1) + j, b = a + M + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    ribbon.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    ribbon.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    ribbon.setIndex(idx); ribbon.computeVertexNormals();
  }
  const paperEnd = paperLen / (SCROLL.w * 4);
  const paperU = { uCite: { value: citeTex }, uFeed: { value: 0 }, uRead: { value: 0 }, uEnd: { value: paperEnd }, uInk: { value: GLOW } };
  const paperMat = new THREE.MeshStandardMaterial({ map: paperTex, color: '#D9D2C2', roughness: 0.82, side: THREE.DoubleSide });
  paperMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, paperU);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uCite; uniform float uFeed, uRead, uEnd; uniform vec3 uInk;')
      // text reads the right way round on both faces
      .replace('#include <map_fragment>', `
        vec2 pu = vec2(gl_FrontFacing ? vMapUv.x - uFeed : 1. - (vMapUv.x - uFeed), vMapUv.y);
        diffuseColor *= texture2D(map, pu);`)
      .replace('#include <emissivemap_fragment>', `
        float cite = texture2D(uCite, pu).r;
        float near = smoothstep(uEnd * .25, uEnd * .85, vMapUv.x);                       // lights up on the way to the reader
        float beam = smoothstep(.12, 0., uEnd - vMapUv.x);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.16, .62, 1.), cite * (.45 + .55 * uRead * near));
        totalEmissiveRadiance += diffuseColor.rgb * .07 + uInk * diffuseColor.rgb * cite * uRead * near * 1.5 + uInk * beam * uRead * .8;`);
  };
  mesh(ribbon, paperMat);
  // the roll it comes from, on a gold rod
  const roll = new THREE.Group(); group.add(roll);
  path(0, _c, _n, _u); const ROLL_R = 0.085; roll.position.copy(_c).addScaledVector(_n, ROLL_R);
  {
    const plain = new THREE.MeshStandardMaterial({ color: '#EFE8D8', roughness: 0.85 });
    mesh(new THREE.CylinderGeometry(ROLL_R, ROLL_R, SCROLL.w, 40), plain, roll);
    const ringM = new THREE.MeshStandardMaterial({ color: '#B9AA8C', roughness: 0.9 });
    for (const y of [-1, 1]) {
      for (const r of [0.035, 0.048, 0.061, 0.074]) mesh(new THREE.TorusGeometry(r, 0.0016, 4, 32).rotateX(Math.PI / 2), ringM, roll, 0.002, y * SCROLL.w / 2, 0);
      mesh(lathe(soften([[0, 0], [0.024, 0], [0.024, 0.035], [0.04, 0.045], [0.04, 0.055], [0.018, 0.07], [0.03, 0.095], [0.018, 0.12], [0, 0.126]], 0.008), 24).scale(1, y, 1), goldSmooth, roll, 0, y * SCROLL.w / 2, 0);
    }
    bake(roll);
  }
  goldSmooth.side = THREE.DoubleSide;
  { // the mast that carries it
    const top = roll.position.clone(); top.y -= SCROLL.w / 2 + 0.115;
    const foot = polar(SCROLL.a0, 1.125, 0.32), mid = polar(SCROLL.a0, 1.135, 1.0);
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([foot, mid, top]), 40, 0.011, 8), chrome, still);
    mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.05, 20), goldSmooth, still, foot.x, 0.345, foot.z);
    mesh(new THREE.CylinderGeometry(0.026, 0.02, 0.03, 20), goldSmooth, still, top.x, top.y, top.z);
  }

  // the reader the scroll feeds into
  path(1, _c, _n, _u);
  const reader = new THREE.Group(); reader.position.copy(_c); reader.rotation.y = SCROLL.a1; group.add(reader); // local +x out, +z back along the paper
  mesh(new RoundedBoxGeometry(0.15, 0.46, 0.17, 4, 0.03), navy, reader, 0, 0, -0.07);
  mesh(new RoundedBoxGeometry(0.164, 0.05, 0.184, 3, 0.016), goldSmooth, reader, 0, 0.19, -0.07);
  mesh(new RoundedBoxGeometry(0.164, 0.05, 0.184, 3, 0.016), goldSmooth, reader, 0, -0.19, -0.07);
  mesh(new RoundedBoxGeometry(0.05, 0.36, 0.02, 2, 0.008), pit, reader, 0, 0, 0.018);
  mesh(new THREE.CylinderGeometry(0.03, 0.045, _c.y - 0.23 - 0.27, 20), chrome, reader, -0.05, -(0.23 + (_c.y - 0.23 - 0.27) / 2), -0.07);
  const readMat = new THREE.MeshBasicMaterial({ color: ICE.clone() });
  tiny(mesh(new RoundedBoxGeometry(0.018, 0.33, 0.006, 1, 0.002), readMat, reader, 0, 0, 0.028));
  for (let i = 0; i < 5; i++) tiny(mesh(new THREE.BoxGeometry(0.006, 0.009, 0.07 - i * 0.012), readMat, reader, 0.076, 0.07 - i * 0.035, -0.07));

  // --------------------------------------------------------------- monitor
  // a small head over the front well: it watches each week go by
  const monitor = new THREE.Group(); monitor.rotation.y = STATION; group.add(monitor); // local +x = towards the front
  mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[1.13, 0.31, 0], [1.14, 0.55, 0], [1.12, 0.8, 0], [1.03, 0.9, 0], [0.965, 0.9, 0]].map((p) => new THREE.Vector3(...p))), 40, 0.017, 10), chrome, monitor);
  mesh(new THREE.CylinderGeometry(0.034, 0.04, 0.05, 20), goldSmooth, monitor, 1.13, 0.345, 0);
  mesh(lathe(soften([[0, 0.93], [0.035, 0.93], [0.045, 0.915], [0.062, 0.84], [0.062, 0.82], [0.048, 0.82], [0.045, 0.835], [0, 0.835]], 0.006), 32), navy, monitor, 0.965, 0, 0);
  const lampMat = new THREE.MeshBasicMaterial({ color: ICE.clone() });
  tiny(mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.004, 24), lampMat, monitor, 0.965, 0.83, 0));
  const beamU = { uColor: { value: ICE.clone() }, uOn: { value: 0.3 } };
  const beam = mesh(new THREE.CylinderGeometry(0.044, 0.09, 0.42, 32, 1, true), lightMaterial(beamU,
    'varying vec2 vU; varying vec3 vN, vV; void main(){ vU = uv; vN = normalMatrix * normal; vec4 mvPosition = modelViewMatrix * vec4(position, 1.); vV = -mvPosition.xyz; gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}',
    `uniform vec3 uColor; uniform float uOn; varying vec2 vU; varying vec3 vN, vV; void main(){ vec3 c = uColor * uOn * pow(vU.y, 1.3) * pow(abs(dot(normalize(vN), normalize(vV))), 1.6) * .8; ${LIGHT_END} }`, { side: THREE.DoubleSide }), monitor, 0.965, 0.618, 0);
  beam.renderOrder = 8; beam.userData.live = true;

  // --------------------------------------------------------------- the keys
  const desk = new THREE.Group(); desk.position.set(0, 0, 1.1); group.add(desk);
  {
    const s = new THREE.Shape(); s.moveTo(-0.06, 0); s.lineTo(0.13, 0); s.lineTo(0.145, 0.015); s.lineTo(0.145, 0.075); s.lineTo(0.045, 0.262); s.lineTo(0.03, 0.27); s.lineTo(-0.06, 0.27); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.56, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.012, bevelSegments: 3, bevelOffset: -0.006 });
    g.translate(0, 0, -0.28); g.rotateY(-Math.PI / 2); mesh(g, navy, desk);
  }
  const face = new THREE.Group(); face.position.set(0, 0.17, 0.097); face.rotation.x = -Math.atan2(0.1, 0.187); desk.add(face); // local z = out of the sloped face
  const keyBody = new THREE.MeshPhysicalMaterial({ color: '#16222C', roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
  const stroke = (pts, w, mat, parent) => pts.slice(1).forEach((b, i) => { const a = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], o = tiny(mesh(new RoundedBoxGeometry(Math.hypot(dx, dy) + w, w, 0.008, 1, 0.003), mat, parent, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.03)); o.rotation.z = Math.atan2(dy, dx); });
  const makeKey = (x, marks) => {
    const well = new THREE.Group(); well.position.x = x; face.add(well);
    mesh(new THREE.TorusGeometry(0.079, 0.008, 10, 48), goldSmooth, well);
    mesh(new THREE.CircleGeometry(0.078, 40), pit, well, 0, 0, 0.001);
    const cap = new THREE.Group(); cap.userData.live = true; well.add(cap);
    const glow = new THREE.MeshBasicMaterial({ color: ICE.clone() });
    mesh(lathe(soften([[0.068, -0.02], [0.068, 0.018], [0.06, 0.028], [0, 0.028]], 0.008), 40).rotateX(Math.PI / 2), keyBody, cap);
    marks.forEach((m) => stroke(m, 0.013, glow, cap));
    bake(cap);
    return { cap, glow };
  };
  const accept = makeKey(0.13, [[[-0.03, 0.0], [-0.008, -0.024], [0.034, 0.024]]]);
  const dismiss = makeKey(-0.13, [[[-0.023, -0.023], [0.023, 0.023]], [[-0.023, 0.023], [0.023, -0.023]]]);
  for (const [x, y] of [[-0.25, 0.075], [0.25, 0.075], [-0.25, -0.075], [0.25, -0.075]]) mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.006, 10).rotateX(Math.PI / 2), chrome, face, x, y, 0.002);

  // bake what never moves
  still.add(reader, monitor, desk);
  bake(still);

  // ------------------------------------------------------------ cold mist
  const mistU = { uTime: { value: 0 }, uAmount: { value: 0.6 }, uIce: { value: new THREE.Color('#A9DDF7') } };
  if (!low) {
    const g = new THREE.RingGeometry(0.9, 1.22, 96, 10).rotateX(-Math.PI / 2);
    const m = lightMaterial(mistU, `uniform float uTime; varying vec2 vP; varying float vR;
      void main(){ vec3 p = position; vR = (length(p.xz) - .9) / .32; float r = .98 + vR * .72; vec2 d = normalize(p.xz); p.xz = d * r;
        p.y = .02 + .07 * (1. - vR) + .012 * sin(d.x * 9. + uTime * .6) * (1. - vR); vP = p.xz;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`, `uniform float uTime, uAmount; uniform vec3 uIce; varying vec2 vP; varying float vR;
      float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){ vec2 d = normalize(vP); vec2 q = vP * 3.2 - d * uTime * .22;
        float f = n(q) * .55 + n(q * 2.1 + 4.) * .3 + n(q * 4.3 - uTime * .1) * .15;
        float a = smoothstep(.34, .85, f) * pow(1. - vR, 1.4) * smoothstep(0., .12, vR);
        vec3 c = uIce * (a * .42 + .1 * pow(1. - vR, 3.)) * uAmount; ${LIGHT_END} }`, { side: THREE.DoubleSide });
    const mist = tiny(mesh(g, m)); mist.frustumCulled = false; mist.renderOrder = 1;
  }

  // ---------------------------------------------------------------- motion
  const STEP = TAU / WEEKS;
  const sink = new Float32Array(WEEKS), sinkTo = new Float32Array(WEEKS);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3(), _col = new THREE.Color(), UP = new THREE.Vector3(0, 1, 0);
  let slot = 0, angle = 0, wait = 0, story = 0, awake = 0, feed = 0, used = 0, level = LIQUID.full, wasOn = false;
  const frontWell = () => ((Math.round((STATION - angle) / STEP) % WEEKS) + WEEKS) % WEEKS;

  function pose(time, f) {
    // gears: everything follows the magazine
    magazine.rotation.y = angle;
    const ringA = angle, sunA = (PLANET0 * (1 + Z_SUN / Z_RING) - ringA) * Z_RING / Z_SUN;
    sun.rotation.y = sunA;
    for (let i = 0; i < PLANETS; i++) {
      const { a, p } = planetAt[i];
      _q.setFromAxisAngle(UP, a + Math.PI + Math.PI / Z_PLANET - (Z_SUN / Z_PLANET) * (sunA - a));
      planets.setMatrixAt(i, _m.compose(p, _q, _s));
    }
    planets.instanceMatrix.needsUpdate = true;

    const c = story, on = f;
    const flag = span(c, 9.6, 9.9) * (1 - span(c, 11.7, 12.1)) * on;      // stockout flagged
    const ask = span(c, 10.0, 10.3) * (1 - span(c, 11.7, 11.9)) * on;     // waiting for a person
    const press = span(c, 11.45, 11.6) * (1 - span(c, 11.8, 12.05)) * on;
    const yes = span(c, 11.6, 11.75) * (1 - span(c, 13.6, 15)) * on;
    const blink = 0.55 + 0.45 * Math.cos(time * 7);

    // magazine
    const fw = frontWell();
    for (let i = 0; i < WEEKS; i++) {
      const a = i * STEP, k = sink[i];
      polar(a, WELL_R, 0.255 - SINK * k, _p); _m.makeTranslation(_p);
      for (const m of minis) m.setMatrixAt(i, _m);
      wells.setMatrixAt(i, _m.makeTranslation(polar(a, WELL_R, DECK, _p)));
      _col.copy(GLOW).multiplyScalar(lerp(0.22, 0.55, on) + 0.9 * yes * (0.5 + 0.5 * Math.sin(time * 5 - i * 0.9)));
      if (i === fw) _col.lerp(GLOW, 0.6 * on);
      if (k > 0.02) _col.lerp(ALERT, k * 0.5 * on);
      if (i === fw && flag > 0) _col.lerp(ALERT, flag).multiplyScalar(1 + 1.6 * flag * blink);
      wells.setColorAt(i, _col);
    }
    for (const m of minis) m.instanceMatrix.needsUpdate = true;
    wells.instanceMatrix.needsUpdate = true; wells.instanceColor.needsUpdate = true;

    // forecast
    const u = futures.u;
    u.uTime.value = time;
    u.uHead.value = lerp(1, c < 1.2 ? 1 : 1.001 * span(c, 3.2, 6.4), smooth(on));
    u.uTail.value = lerp(0, c < 1.2 ? span(c, 0, 1.2) * 1.05 : 0, on);
    u.uGlow.value = lerp(0.62, 1, on);
    u.uAlert.value = Math.max(0.0, span(c, 8.6, 9.8) * (1 - span(c, 11.7, 12.6))) * on;
    const wk = clamp01(used / USED); u.uWeek.value = 0.72;
    u.uPulse.value = c > 11.6 && c < 13.4 && on > 0.3 ? (c - 11.6) / 1.5 * 1.3 - 0.1 : -1;
    const wt = Math.max(0.02, wk * 0.72);
    week.position.y = lerp(FAN.y0, FAN.y1, wt); week.scale.set(spreadAt(wt) * 1.12, 1, spreadAt(wt) * 1.12);
    weekMat.opacity = on * span(c, 5.4, 6) * (1 - span(c, 11.9, 12.6));
    weekMat.color.copy(GLOW).lerp(ALERT, flag).multiplyScalar(1.1 + flag * blink);

    liquidU.uTime.value = time; liquidU.uLevel.value = level; liquidU.uGlow.value = lerp(0.45, 1, on);

    // protocol and reader
    const reading = Math.max(0.25, span(c, 0.8, 1.6) * (1 - span(c, 5.2, 6.4))) * on;
    paperU.uFeed.value = feed; paperU.uRead.value = lerp(0.12, 1, reading);
    readMat.color.copy(GLOW).multiplyScalar(lerp(0.4, 2.1, reading) * (0.9 + 0.1 * Math.sin(time * 9)));
    roll.rotation.y = -feed * SCROLL.w * 4 / ROLL_R;
    front.material.userData.u.uFrost.value = lerp(1, 0.85, on);

    // monitor, keys, lines of light
    lampMat.color.copy(GLOW).lerp(ALERT, flag).multiplyScalar(lerp(0.6, 1.5, on) + flag * blink);
    beamU.uColor.value.copy(GLOW).lerp(ALERT, flag); beamU.uOn.value = lerp(0.2, 0.65, on) + flag * 0.5 * blink;
    accept.cap.position.z = -0.022 * press;
    accept.glow.color.copy(GLOW).multiplyScalar(0.35 + 0.3 * on + ask * (0.5 + 0.9 * blink) + yes * 1.6);
    dismiss.glow.color.copy(AMBER).multiplyScalar(0.25 + 0.2 * on + ask * (0.3 + 0.5 * blink));
    collarMat.color.copy(GLOW).multiplyScalar(lerp(0.5, 1.15, on) + yes);
    underMat.color.copy(GLOW).multiplyScalar(lerp(0.55, 1.1, on) + yes * 1.2);
    mistU.uTime.value = time; mistU.uAmount.value = lerp(0.55, 1, on);
  }

  function update(time, focus = 0, { dt = 1 / 60, reducedMotion = false } = {}) {
    dt = Math.min(0.1, Math.max(0, dt));
    awake = smooth(focus);
    if (reducedMotion) { // the forecast at full spread, stock in place
      story = focus > 0.5 ? 8 : 0; sink.fill(0); level = LIQUID.full; used = 0;
      pose(0, awake); return;
    }
    const on = focus > 0.25;
    if (on && !wasOn) { story = 0; used = 0; wait = 0; }
    wasOn = on;
    if (on) { story += dt; if (story > STORY) { story -= STORY; used = 0; } }
    const dispensing = on && story > 6.2 && story < 11.4 && used < USED;
    if (dispensing && !used) wait = Math.min(wait, 0.1);
    if (!on || story > 11.7) { sinkTo.fill(0); if (!on) used = 0; }

    // one tick of the clockwork = one week
    wait -= dt;
    const hold = on && story >= 9.4 && story < 11.9 && !dispensing;     // nothing moves until a person decides
    if (wait <= 0 && !hold) {
      if (dispensing && used < USED) { sinkTo[frontWell()] = 1; used++; }
      const out = on && used >= USED && story < 11.7;    // stop on the empty well
      if (!out) slot--;
      wait = out ? 0.1 : dispensing ? 0.25 : on ? 0.8 : 1.9;
    }
    angle += (slot * STEP - angle) * (1 - Math.exp(-dt * (dispensing ? 22 : 9)));
    for (let i = 0; i < WEEKS; i++) {
      const slow = sinkTo[i] ? 14 : 3.2 + 2.6 * ((i * 7) % WEEKS) / WEEKS;
      sink[i] += (sinkTo[i] - sink[i]) * (1 - Math.exp(-dt * slow));
    }
    const target = lerp(LIQUID.full, LIQUID.low, on && story < 11.8 ? used / USED : 0);
    level += (target - level) * (1 - Math.exp(-dt * 2.6));
    const reading = on ? span(story, 0.8, 1.6) * (1 - span(story, 5.2, 6.4)) : 0;
    feed += dt * lerp(0.012, 0.2, reading);
    pose(time, awake);
  }

  for (const o of [wells, ...minis]) o.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  update(0, 0, { dt: 0 });

  // the site turns a focused piece 0.45 rad to its left; turn back so the keys,
  // the scroll and the open front of the vial face the camera
  const mount = new THREE.Group(); mount.name = 'piece:merlin'; mount.add(group); group.rotation.y = 0.42;
  return { group: mount, update, dispose() { disposeTree(group); [turned, citeTex, glassTex].forEach((t) => t.dispose()); group.clear(); } };
}

// Several lathe profiles as one geometry.
function mergeLathes(profiles, seg) {
  const gs = profiles.map((p) => lathe(p, seg)), pos = [], nor = [], uv = [], idx = []; let base = 0;
  for (const g of gs) {
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); uv.push(...g.attributes.uv.array);
    for (const i of g.index.array) idx.push(i + base); base += g.attributes.position.count; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx); return out;
}

// A cylinder of liquid one unit tall plus its surface (uv.y = 1 marks the surface).
function mergeLiquid(seg) {
  const R = LIQUID.r, wall = lathe([[0, 0], [R * 0.9, 0], [R * 0.97, 0.03], [R, 0.1], [R, 1]], seg), top = lathe([[R, 1], [R * 0.94, 1], [R * 0.8, 1], [R * 0.6, 1], [R * 0.4, 1], [R * 0.2, 1], [0, 1]], seg);
  const pos = [...wall.attributes.position.array, ...top.attributes.position.array], nor = [...wall.attributes.normal.array], uv = [], n = wall.attributes.position.count;
  for (let i = 0; i < n; i++) uv.push(0, 0);
  for (let i = 0; i < top.attributes.position.count; i++) { nor.push(0, 1, 0); uv.push(0, 1); }
  const idx = [...wall.index.array, ...Array.from(top.index.array, (i) => i + n)];
  wall.dispose(); top.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); return g;
}
