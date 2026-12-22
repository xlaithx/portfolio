// line.js: Line Follower.
//
// A strip of graph paper is taped into a Möbius loop, so its one black line
// never ends: every second lap the robot drives on the "other" side, which is
// the same side. The robot runs a real PID loop (see makeSim): it reads the
// line with eight sensors ahead of the wheels and steers on the error.
//
// Focus tells the story of tuning it. With only P it swings from side to side;
// the Kd and Ki knobs on the board turn up, the swing dies, and it speeds up.
// The trail on the paper and the round plot on the circuit board are the
// simulated error, copper when it's off the line and green when it's on it.
//
// The robot is an artistic take, not a replica of the 2023 build.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { clamp01, lerp, smooth, rng, canvasTexture, bake, disposeTree } from '../kit.js';

export const mood = {
  bg: '#06110D', floor: '#0A1712',
  key: '#FFF0DC', keyIntensity: 2.3,
  rim: '#A9E8D2', rimIntensity: 0.9,
  fill: '#24453A', fillIntensity: 0.8,
  env: 0.8,
  accent: '#FF7A35', accentIntensity: 4.5,
};

const TAU = Math.PI * 2;
const AX = 19, PIVOT = 10; // axle and sensor-bar bearing heights, mm
const MM = 0.0054;          // robot parts are drawn in millimetres
const HALF = 0.375;         // half the paper width
const SKIN = 0.004;         // half the paper thickness
const NOSE = 110 * MM;      // axle to sensor bar
const BOARD_Y = 0.13;       // top of the round circuit board
const RING_Y = 1.235, RING_R = 0.785; // height and half-height of the paper loop
const N = 1024;             // samples along the double lap, and in the data texture
const COPPER = '#d98a52', GOLD = '#e8b872', STEEL = '#c9ced2', DARK = '#17191a';

// ------------------------------------------------------------------ the track
// theta runs 0..4π (two laps) so one parameter covers both faces of the strip.
// The strip makes half a twist per lap; its frame flips sign after one lap.
function makeTrack() {
  const M = 4096, P = [], S = [0];
  const at = (th, o) => o.set(0.85 * Math.sin(th), RING_Y - RING_R * Math.cos(th), 0.1 * Math.sin(2 * th));
  for (let i = 0; i <= M; i++) { P.push(at((i / M) * 2 * TAU, new THREE.Vector3())); if (i) S.push(S[i - 1] + P[i].distanceTo(P[i - 1])); }
  const len = S[M];
  const pos = new Float32Array((N + 1) * 3), tan = pos.slice(), nor = pos.slice(), bin = pos.slice();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), t = new THREE.Vector3(), n0 = new THREE.Vector3(), b0 = new THREE.Vector3(), n = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0, j = 0; i <= N; i++) {
    const s = (i / N) * len;
    while (j < M - 1 && S[j + 1] < s) j++;
    const th = ((j + (s - S[j]) / (S[j + 1] - S[j])) / M) * 2 * TAU;
    at(th, p); at(th - 1e-3, a); at(th + 1e-3, b); t.subVectors(b, a).normalize();
    n0.set(-Math.sin(th), Math.cos(th), 0).addScaledVector(t, -n0.dot(t)).normalize();
    b0.crossVectors(t, n0);
    const f = th / 2;
    n.copy(n0).multiplyScalar(Math.cos(f)).addScaledVector(b0, Math.sin(f)).normalize();
    p.toArray(pos, i * 3); t.toArray(tan, i * 3); n.toArray(nor, i * 3); b0.crossVectors(t, n).toArray(bin, i * 3);
  }
  const mix = (arr, s, o) => { // sample a table at distance s
    let x = s / len; x = (x - Math.floor(x)) * N; const i = Math.min(N - 1, x | 0), f = x - i, k = i * 3;
    return o.set(lerp(arr[k], arr[k + 3], f), lerp(arr[k + 1], arr[k + 4], f), lerp(arr[k + 2], arr[k + 5], f));
  };
  const tmp = new THREE.Vector3();
  return {
    len, pos, nor, bin,
    normal: (s, o) => mix(nor, s, o).normalize(),
    point(s, y, o) { mix(pos, s, o); mix(nor, s, tmp); o.addScaledVector(tmp, SKIN); mix(bin, s, tmp); return o.addScaledVector(tmp, y); },
  };
}

// The line: [part of the double lap, sideways offset]. Bends mostly sit on the
// lap that faces the viewer; the other lap is for sprinting.
const LINE = [[0, 0], [.045, 0], [.075, .085], [.11, -.085], [.145, .085], [.175, 0], [.2, 0], [.228, -.1], [.262, .1], [.296, -.1], [.325, 0], [.35, 0], [.38, .08], [.415, -.08], [.445, 0], [.5, 0], [.56, .06], [.64, -.08], [.72, .08], [.8, -.08], [.88, .06], [.95, 0], [1, 0]];
function lineAt(u) {
  u -= Math.floor(u);
  let i = 0; while (i < LINE.length - 2 && LINE[i + 1][0] <= u) i++;
  const [u0, y0] = LINE[i], [u1, y1] = LINE[i + 1], f = (u - u0) / (u1 - u0);
  return lerp(y0, y1, f * f * (3 - 2 * f));
}

// ------------------------------------------------------------------ the brain
// A differential-drive robot on the unrolled strip: distance s, offset y,
// heading. The controller only sees the sensor bar's error, and the motors
// answer late, which is what makes a P-only robot swing.
function makeSim(len) {
  const H = 1 / 240, LAG = 0.2;
  const o = { s: 0, y: 0, head: 0, turn: 0, v: 0.6, err: 0, kp: 20, ki: 0, kd: 1, noseS: NOSE, noseY: 0, i: 0, d: 0 };
  let left = 0;
  o.run = (dt, each) => {
    left += dt;
    while (left >= H) {
      left -= H;
      o.noseS = o.s + NOSE * Math.cos(o.head); o.noseY = o.y + NOSE * Math.sin(o.head);
      const e = Math.max(-0.16, Math.min(0.16, lineAt(o.noseS / len) - o.noseY));
      o.d += ((e - o.err) / H - o.d) * 0.25; o.err = e;
      o.i = Math.max(-0.1, Math.min(0.1, o.i + e * H));
      const cmd = Math.max(-14, Math.min(14, o.kp * e + o.ki * o.i + o.kd * o.d));
      o.turn += ((cmd - o.turn) * H) / LAG;
      o.head = Math.max(-0.8, Math.min(0.8, o.head + o.turn * H));
      o.y = Math.max(-0.11, Math.min(0.11, o.y + o.v * Math.sin(o.head) * H));
      o.s += o.v * Math.cos(o.head) * H;
      each(H);
    }
  };
  return o;
}

// -------------------------------------------------------------------- shading
// The data texture feeds two shaders. Along x: r = line offset at that
// distance, g = where the sensor bar last crossed it, a = how far off it was;
// b = error over time, for the round plot.
const trailColor = /* glsl */`
  vec3 errColor(float e){ return mix(vec3(.10,1.,.50), vec3(1.,.30,.05), smoothstep(.012,.05,abs(e))); }`;

function paperMaterial(uniforms, bump, low) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.86, bumpMap: bump, bumpScale: low ? 0 : 0.6 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 strip; varying vec2 vStrip;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStrip = strip;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', /* glsl */`#include <common>
      varying vec2 vStrip;
      uniform sampler2D uData; uniform float uLen, uTrail, uGlow; uniform vec4 uBot; uniform vec3 uNose;
      float paperRough; vec3 paperGlow;
      ${trailColor}
      float grid(float x, float step_, float w){ float p = abs(fract(x/step_ + .5) - .5)*step_; float a = fwidth(x); return (1. - smoothstep(w, w + a*1.3, p)) * clamp(1.4 - a/step_*3., 0., 1.); }
      // robot coordinates: x forward from the axle, y to the side
      vec2 toRobot(float s, float v){
        vec2 r = vec2((fract(s - uBot.x + .5) - .5)*uLen, v - uBot.y);
        return vec2(r.x*uBot.z + r.y*uBot.w, r.y*uBot.z - r.x*uBot.w);
      }
      float underRobot(vec2 r){ // distance to the robot's footprint
        vec2 a = abs(r - vec2(.07,0.)) - vec2(.20,.17), b = abs(r - vec2(${NOSE.toFixed(3)},0.)) - vec2(.02,.20);
        return min(length(max(a,0.)), length(max(b,0.)) + .015);
      }
      // light left on the strip at (s, v): the trail behind the sensor bar
      vec3 trail(float s, float v, float spread){
        vec4 d = texture2D(uData, vec2(s,.5));
        vec4 e = texture2D(uData, vec2(s + 1./1024.,.5));
        float k = (e.g - d.g)*1024./uLen; float q = abs(v - d.g)/sqrt(1. + k*k);
        float behind = fract(uNose.x - s)*uLen;
        float fade = exp(-behind/uTrail) * (1. - smoothstep(uLen - .6, uLen, behind));
        float w = mix(.0045, .009, smoothstep(.012, .05, d.a))*spread;
        float core = 1. - smoothstep(w, w + max(fwidth(v), .003*spread), q);
        return errColor(d.a) * fade * (core*2.3 + .16*exp(-q*q/(.0008*spread*spread)));
      }`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
      {
        float s = vStrip.x, v = vStrip.y, x = s*uLen;
        vec4 d = texture2D(uData, vec2(s,.5)), e = texture2D(uData, vec2(s + 1./1024.,.5));
        float aa = max(fwidth(v), .0012);
        vec3 paper = vec3(.87,.85,.80);
        // printed graph paper
        paper = mix(paper, vec3(.30,.60,.47), .30*max(grid(x,.0425,.0006), grid(v,.0425,.0006)) + .42*max(grid(x,.2125,.0012), grid(v,.2125,.0012)));
        // sheets joined with strips of tape
        float joint = abs(fract(s*10. + .5) - .5)*uLen/10.;
        float tape = 1. - smoothstep(.052, .055, joint);
        paper = mix(paper, paper*vec3(1.,.93,.76), tape*.75);
        paper *= 1. - .35*(1. - smoothstep(.001, .004, joint)) - .14*tape*smoothstep(.049,.0525,joint);
        // the black line is electrical tape, with corner marks and a start grid
        float k = (e.r - d.r)*1024./uLen;
        float q = abs(v - d.r)/sqrt(1. + k*k);
        float ink = 1. - smoothstep(.0375, .0375 + aa, q);
        float mark = 0.;
        float lx = (fract(s*2. + .5) - .5)*uLen/2.;
        mark = step(abs(lx), .05)*step(.1, abs(v))*step(abs(v), .35)*mod(floor(v/.05) + step(0., lx), 2.);
        ink = max(ink, mark);
        // small grey arrows, printed along the edge
        float ax = fract(x/.34)*.34 - .17, ay = abs(abs(v) - .315);
        float arrow = (1. - smoothstep(.006, .006+aa, abs(ax + ay*1.2)))*step(ay, .022);
        paper = mix(paper, vec3(.16,.42,.31), arrow*.8*(1.-tape));
        // the far side shows through a little, like real paper
        float s2 = fract(s + .5); vec4 o = texture2D(uData, vec2(s2,.5));
        paper *= 1. - .10*(1. - smoothstep(.03, .05, abs(-v - o.r)));
        vec3 c = mix(paper, vec3(.012,.013,.014), ink);
        // soft contact shadow under the robot
        vec2 r = toRobot(s, v);
        c *= 1. - .72*exp(-underRobot(r)*22.);
        c *= 1. - .5*(1.-ink)*exp(-underRobot(toRobot(s2, -v))*30.); // and its shadow through the paper
        vec3 lit = trail(s, v, 1.);
        c *= 1. - .9*min(1., max(lit.r, lit.g)); // light on white paper needs a dark core to keep its colour
        diffuseColor.rgb = c;
        paperRough = mix(mix(.88, .30, tape), .34, ink);
        // light: trail, infrared spots under the sensor bar, and both again,
        // softer, through the paper from the far side
        paperGlow = lit + .22*(1.-ink)*trail(s2, -v, 3.);
        vec2 ir = r - vec2(${NOSE.toFixed(3)},0.);
        float cell = (fract(ir.y/${(10 * MM).toFixed(4)}) - .5)*${(10 * MM).toFixed(4)};
        paperGlow += vec3(1.,.10,.03)*(1. - .85*ink)*uGlow*step(abs(ir.y), ${(40 * MM).toFixed(4)})*exp(-(ir.x*ir.x + cell*cell)/.00016)*1.1;
        vec2 far = vec2((fract(s2 - uNose.x + .5) - .5)*uLen, -v - uNose.y);
        paperGlow += (1.-ink)*uGlow*vec3(1.,.28,.10)*.55*exp(-(far.x*far.x*2. + far.y*far.y)/.012);
      }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = paperRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += paperGlow;');
  };
  return m;
}

// Circuit board: solder mask from the canvas, and anything copper or gold in
// the picture turns into polished metal.
function pcbMaterial(map, { plot = null, bumpScale = 1.2 } = {}) {
  const m = new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale, roughness: 0.6, metalness: 0 });
  m.customProgramCacheKey = () => (plot ? 'line-board-plot' : 'line-board'); // same source text, two programs
  m.onBeforeCompile = (sh) => {
    if (plot) {
      Object.assign(sh.uniforms, plot);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFlat;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlat = position.xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vFlat; uniform sampler2D uData; uniform float uClock, uPlot;
        ${trailColor}`)
        .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        {
          float r = length(vFlat), a = atan(vFlat.x, vFlat.y)/6.2831853 + .5;
          vec4 d = texture2D(uData, vec2(a,.5)), e = texture2D(uData, vec2(a + 1.5/1024.,.5));
          float k = (e.b - d.b)*1024./1.5/6.2831853;
          float q = abs(r - 1.0 - d.b*1.05)/sqrt(1. + k*k);
          float age = fract(uClock - a), on = step(.86, r)*(1. - .85*age)*(1. - smoothstep(.97, 1., age));
          totalEmissiveRadiance += errColor(d.b)*uPlot*on*(2.4*(1. - smoothstep(.0045, .0045 + max(fwidth(r), .003), q)) + .3*exp(-q*q/.0005));
          float head = age*6.2831853*r;
          totalEmissiveRadiance += errColor(d.b)*uPlot*step(.86,r)*4.*(1. - smoothstep(.012,.018, length(vec2(head, r - 1.0 - d.b*1.05))));
          totalEmissiveRadiance += vec3(.1,.9,.5)*uPlot*.10*step(.88,r)*step(r,1.12)*exp(-head*5.);
        }`);
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      { float cu = smoothstep(1.35, 1.8, diffuseColor.r/max(diffuseColor.g, .01))*step(.12, diffuseColor.r); metalnessFactor = cu; roughnessFactor = mix(.60, .30, cu); }`);
  };
  return m;
}

// ------------------------------------------------------------------- drawings
function route(g, pts, w, color) { // a trace with 45° corners
  g.strokeStyle = color; g.lineWidth = w; g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
}
const via = (g, x, y, r) => { g.fillStyle = COPPER; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.fillStyle = '#04110c'; g.beginPath(); g.arc(x, y, r * 0.45, 0, TAU); g.fill(); };
const MONO = '"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';

const KNOBS = [[-0.46, 0.60, 'Kp'], [-0.24, 0.68, 'Ki'], [-0.01, 0.70, 'Kd']];
const SCREEN = [0.36, 0.62];
const BASE_PX = 1024, BASE_W = 2.44;

function drawBase(g, w) {
  const k = w / BASE_W, X = (v) => w / 2 + v * k, rnd = rng(7);
  g.fillStyle = '#0a4a32'; g.fillRect(0, 0, w, w);
  // copper pour under the mask
  g.fillStyle = '#0d5a3c';
  for (let i = 0; i < 26; i++) { const a = (i / 26) * TAU; g.beginPath(); g.moveTo(X(0), X(0)); g.arc(X(0), X(0), 0.86 * k, a, a + TAU / 26 - 0.03); g.fill(); }
  g.fillStyle = '#0a4a32'; g.beginPath(); g.arc(X(0), X(0), 0.3 * k, 0, TAU); g.fill();
  // covered traces: bundles leave the chip at the back and run round the board
  const chip = [0, -0.62];
  for (let i = 0; i < 44; i++) {
    const side = i < 22 ? -1 : 1, j = i % 22, off = (j - 11) * 0.014;
    const x0 = chip[0] + side * 0.13, z0 = chip[1] + off * 0.75;
    const x1 = side * (0.2 + (11 - Math.abs(j - 11)) * 0.006), a = side * (1.75 - j * 0.066);
    const x2 = Math.sin(a) * 0.84, z2 = -Math.cos(a) * 0.84, dx = Math.abs(x2 - x1), dz = z2 - z0, d = Math.min(dx, Math.abs(dz));
    route(g, [[X(x0), X(z0)], [X(x1), X(z0)], [X(x1 + side * d), X(z0 + Math.sign(dz) * d)], [X(x2), X(z2)]], 2.4, j % 5 ? '#17805a' : COPPER);
    via(g, X(x2), X(z2), 4);
  }
  for (let i = 0; i < 150; i++) { const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.8; via(g, X(Math.cos(a) * r), X(Math.sin(a) * r), 2 + rnd() * 1.4); }
  // the plot track: dark field, copper scale, target circle
  g.strokeStyle = '#052a1c'; g.lineWidth = 0.25 * k; g.beginPath(); g.arc(X(0), X(0), 1.0 * k, 0, TAU); g.stroke();
  for (const [r, lw, c] of [[0.875, 4, COPPER], [1.0, 1.6, '#b06f42'], [1.128, 5, COPPER], [1.19, 9, GOLD]]) { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); g.arc(X(0), X(0), r * k, 0, TAU); g.stroke(); }
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * TAU, big = i % 15 === 0, r1 = big ? 1.085 : 1.108;
    route(g, [[X(Math.cos(a) * r1), X(Math.sin(a) * r1)], [X(Math.cos(a) * 1.126), X(Math.sin(a) * 1.126)]], big ? 3 : 1.6, COPPER);
    if (big) route(g, [[X(Math.cos(a) * 0.885), X(Math.sin(a) * 0.885)], [X(Math.cos(a) * 1.08), X(Math.sin(a) * 1.08)]], 1, '#0f5a3e');
    if (i % 5 === 0) via(g, X(Math.cos(a) * 1.16), X(Math.sin(a) * 1.16), 3.6);
  }
  // silkscreen
  g.strokeStyle = g.fillStyle = '#e8f1ea'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [x, z, name] of KNOBS) {
    g.lineWidth = 2; g.beginPath(); g.arc(X(x), X(z), 0.103 * k, Math.PI * 0.75, Math.PI * 2.25); g.stroke();
    for (let i = 0; i <= 10; i++) { const a = Math.PI * (0.75 + 0.15 * i); g.beginPath(); g.moveTo(X(x) + Math.cos(a) * 0.103 * k, X(z) + Math.sin(a) * 0.103 * k); g.lineTo(X(x) + Math.cos(a) * 0.118 * k, X(z) + Math.sin(a) * 0.118 * k); g.stroke(); }
    g.font = `700 24px ${MONO}`; g.fillText(name, X(x), X(z) + 0.128 * k);
  }
  g.font = `700 30px ${MONO}`; g.fillText('LINE FOLLOWER', X(-0.1), X(0.385));
  g.font = `500 17px ${MONO}`; g.fillText('JUST ROBOTICS 2023', X(-0.1), X(0.45));
  g.lineWidth = 2; g.strokeRect(X(chip[0] - 0.15), X(chip[1] - 0.15), 0.3 * k, 0.3 * k);
  // fine curved label on the rim, once at the front and once at the back
  g.font = `600 15px ${MONO}`;
  for (const base of [Math.PI * 0.93, -Math.PI * 0.07]) [...'ERROR OVER TIME'].forEach((ch, i) => { const a = base - (i - 7) * 0.026; g.save(); g.translate(X(Math.cos(a) * 0.835), X(Math.sin(a) * 0.835)); g.rotate(a - Math.PI / 2); g.fillText(ch, 0, 0); g.restore(); });
}

// Robot board artwork. Pixels per mm; the canvas also holds the battery label.
const RB = { x0: -40, z0: -52, k: 6, w: 1024, h: 1024 };
function drawRobotBoard(g, w, h) {
  const k = RB.k, X = (v) => (v - RB.x0) * k, Z = (v) => (v - RB.z0) * k, rnd = rng(3);
  g.fillStyle = '#0c5f3f'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#0f6d49'; for (let i = 0; i < 40; i++) g.fillRect(X(-38 + rnd() * 90), Z(-34 + rnd() * 60), 40 + rnd() * 90, 14 + rnd() * 50);
  // main board: traces from the driver to the fan, motors and front connector
  for (let i = 0; i < 8; i++) { const z = (i - 3.5) * 2.1; route(g, [[X(8), Z(z * 1.4)], [X(12), Z(z * 1.4)], [X(16), Z(z * 1.4 + Math.sign(z) * 12)], [X(30), Z(z * 0.7 + Math.sign(z) * 22)], [X(50), Z(z * 0.7 + Math.sign(z) * 22)], [X(60), Z(z)]], 4, i % 3 ? '#1c9469' : COPPER); }
  for (const s of [-1, 1]) { route(g, [[X(-34), Z(s * 26)], [X(-12), Z(s * 26)], [X(-6), Z(s * 20)], [X(8), Z(s * 20)]], 11, COPPER); route(g, [[X(-34), Z(s * 21)], [X(-16), Z(s * 21)], [X(-10), Z(s * 15)]], 5, '#1c9469'); }
  g.strokeStyle = GOLD; g.lineWidth = 9; g.beginPath(); g.arc(X(36), Z(0), 21.4 * k, 0, TAU); g.stroke(); // exposed ring round the fan
  for (let i = 0; i < 60; i++) via(g, X(-36 + rnd() * 98), Z(-32 + rnd() * 64), 3.5);
  g.fillStyle = GOLD; for (let i = 0; i < 9; i++) for (const s of [-1, 1]) g.fillRect(X(-34 + i * 3), Z(s * 31) - 6, 11, 12);
  g.fillStyle = g.strokeStyle = '#eef5ef'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 2.5;
  g.font = `700 24px ${MONO}`; g.fillText('M1', X(12), Z(-27)); g.fillText('M2', X(12), Z(27));
  g.strokeRect(X(9), Z(-24), 7 * k, 5 * k); g.strokeRect(X(9), Z(19), 7 * k, 5 * k);
  // sensor bar: one gold pair and one number per sensor
  g.fillStyle = '#0c5f3f'; g.fillRect(X(96), Z(-52), 40 * k, 104 * k);
  for (let i = 0; i < 8; i++) {
    const z = (i - 3.5) * 10;
    route(g, [[X(103), Z(z)], [X(100.5), Z(z * 0.92)]], 4, COPPER);
    g.fillStyle = GOLD; for (const s of [-1, 1]) g.fillRect(X(104.5), Z(z + s * 2.6) - 5, 26, 10);
    g.fillStyle = '#eef5ef'; g.font = `700 19px ${MONO}`; g.save(); g.translate(X(115.2), Z(z)); g.rotate(Math.PI / 2); g.fillText(String(i + 1), 0, 0); g.restore();
  }
  route(g, [[X(101), Z(-34)], [X(101), Z(34)]], 5, COPPER);
  // battery label, bottom strip
  g.fillStyle = '#e9ebe6'; g.fillRect(0, 760, 520, 264); g.fillStyle = '#0d7a50'; g.fillRect(0, 760, 520, 60); g.fillRect(0, 990, 520, 34);
  g.fillStyle = '#10201a'; g.textAlign = 'left'; g.font = `800 74px ${MONO}`; g.fillText('2S 7.4V', 28, 880); g.font = `600 34px ${MONO}`; g.fillText('LiPo · balance charge', 28, 948);
}

// -------------------------------------------------------------------- builder
// Four shared materials coloured per vertex keep the piece to a few draw calls.
function makeKit(low) {
  const m = {
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }),
    gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 1 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
  };
  const c = new THREE.Color();
  const seg = (n) => (low ? Math.max(6, Math.round(n * 0.55)) : n);
  const add = (geo, mat, color, parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    if (color != null) { c.set(color); if (mat === 'glow') c.multiplyScalar(2.2); const n = geo.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
    const o = new THREE.Mesh(geo, typeof mat === 'string' ? m[mat] : mat);
    o.position.set(x, y, z); o.rotation.set(rx, ry, rz); parent.add(o); return o;
  };
  return {
    m, seg, add,
    box: (w, h, d, mat, col, p, ...at) => add(new THREE.BoxGeometry(w, h, d), mat, col, p, ...at),
    rbox: (w, h, d, r, mat, col, p, ...at) => add(new RoundedBoxGeometry(w, h, d, low ? 1 : 2, r), mat, col, p, ...at),
    cyl: (r1, r2, h, n, mat, col, p, ...at) => add(new THREE.CylinderGeometry(r1, r2, h, seg(n)), mat, col, p, ...at),
    lathe: (pts, n, mat, col, p, ...at) => add(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg(n)), mat, col, p, ...at),
    tube: (pts, r, mat, col, p, n = 24, sides = 8) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((a) => new THREE.Vector3(...a))), seg(n), r, low ? 5 : sides), mat, col, p),
  };
}

// flat board seen from above, with side walls; outline in [x, z]
function board(K, outline, holes, y, thick, mat, uv, parent, edge = '#083826') {
  const path = (P, pts) => { const p = new P(); pts.forEach(([x, z], i) => (i ? p.lineTo(x, -z) : p.moveTo(x, -z))); p.closePath(); return p; };
  const shape = path(THREE.Shape, outline); holes.forEach((h) => shape.holes.push(path(THREE.Path, h)));
  const top = new THREE.ShapeGeometry(shape); top.rotateX(-Math.PI / 2);
  const p = top.attributes.position, t = top.attributes.uv;
  for (let i = 0; i < p.count; i++) t.setXY(i, ...uv(p.getX(i), p.getZ(i)));
  K.add(top, mat, null, parent, 0, y + 0.02 * thick, 0);
  const wall = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false }); wall.rotateX(-Math.PI / 2);
  K.add(wall, 'gloss', edge, parent, 0, y - thick, 0);
}
const circle = (r, n, x = 0, z = 0) => Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * TAU) * r, z + Math.sin((i / n) * TAU) * r]);

// ------------------------------------------------------------------ the robot
function buildRobot(K, boardMat, low) {
  // `nose` is the sensor bar. It rocks on a bearing, because the paper twists between the axle and the bar
  const bot = new THREE.Group(), body = new THREE.Group(), nose = new THREE.Group(); bot.add(body); body.add(nose);
  const { box, rbox, cyl, lathe, tube, add } = K;
  const uv = (x, z) => [((x - RB.x0) * RB.k) / RB.w, 1 - ((z - RB.z0) * RB.k) / RB.h];

  // main board and its cut-out for the fan
  const half = [[-36, 26], [-32, 33], [-21, 33], [-21, 29], [21, 29], [27, 33], [46, 31], [58, 22], [63, 14]];
  const mirror = (h) => [...h.map(([x, z]) => [x, -z]), ...[...h].reverse()];
  board(K, mirror(half), [circle(20.5, K.seg(48), 36, 0)], 13.5, 1.8, boardMat, uv, body);
  // sensor bar: a shallow arc
  const arc = []; for (let i = 0; i <= 16; i++) { const z = -43 + (i / 16) * 86; arc.push([117.5 - (z / 43) ** 2 * 6, z]); }
  board(K, [...arc, [103, 43], [98, 20], [98, -20], [103, -43]], [], 8, 1.6, boardMat, uv, nose);
  // carbon arms meet at a copper bearing that the sensor bar rocks on
  for (const s of [-1, 1]) {
    box(47, 1.8, 6, 'gloss', DARK, body, 80, 11.6, s * 9.4, 0, s * 0.27, -0.075);
    cyl(2.4, 2.4, 2, 6, 'metal', COPPER, body, 60, 14.6, s * 14.6);
    for (const [x, z] of [[-31, 28], [24, 27.5]]) { cyl(2.1, 2.3, 1.6, 20, 'metal', STEEL, body, x, 14.2, s * z); cyl(1.1, 1.1, 0.3, 6, 'matte', DARK, body, x, 15.05, s * z); }
  }
  cyl(3.6, 3.6, 5, 24, 'metal', COPPER, body, 101.5, PIVOT, 0, 0, 0, Math.PI / 2); cyl(1.7, 1.7, 5.6, 6, 'metal', STEEL, body, 101.5, PIVOT, 0, 0, 0, Math.PI / 2);
  // flat cable from board to sensor bar
  for (let i = 0; i < 7; i++) { const z = (i - 3) * 1.5; tube([[60, 15, z], [68, 20, z], [84, 21, z], [98, 16.5, z], [106.5, 11.5, z]], 0.72, 'gloss', i === 0 ? '#c8412c' : '#d8dcd6', body, 20, 5); }
  rbox(5, 4.5, 14, 0.8, 'gloss', '#f0ece0', body, 60, 15.6, 0); rbox(4.4, 4.6, 14, 0.6, 'gloss', '#f0ece0', nose, 108, 10.2, 0);

  // eight infrared sensors under the bar, status lights on top (instanced below)
  for (let i = 0; i < 8; i++) { const z = (i - 3.5) * 10; box(6, 4.5, 5.6, 'matte', '#0c0d0e', nose, 110, 4.4, z); cyl(1.2, 1.2, 0.8, 10, 'gloss', '#4a1218', nose, 110, 2, z - 1.4); cyl(1.2, 1.2, 0.8, 10, 'gloss', '#14304a', nose, 110, 2, z + 1.4); }
  for (const s of [-1, 1]) lathe([[0, 0.4], [1.8, 0.9], [2.4, 2.4], [2.4, 6.4]], 14, 'gloss', '#f4f4ee', nose, 104, 0, s * 38);

  // two gear motors, back to back on the axle
  
  for (const s of [-1, 1]) {
    cyl(6, 6, 15, 32, 'metal', STEEL, body, 0, AX, s * 13, Math.PI / 2); // can
    box(10, 12.2, 15, 'metal', STEEL, body, 0, AX, s * 13);
    cyl(5.6, 5.6, 1.6, 24, 'gloss', '#101112', body, 0, AX, s * 5, Math.PI / 2);
    for (const z of [21, 25, 29.4]) rbox(12.4, 10.4, 1, 0.4, 'metal', GOLD, body, 0, AX, s * z);
    for (const [x, y, z, r] of [[3, 1.5, 23, 3.4], [-2.6, -1, 23, 2.4], [-3, 1, 27, 3.6], [2.4, -1.4, 27, 2.7]]) cyl(r, r, 1.8, 14, 'metal', COPPER, body, x, AX + y, s * z, Math.PI / 2);
    for (const [x, y] of [[5, 4], [-5, -4], [5, -4]]) cyl(0.7, 0.7, 9, 8, 'metal', STEEL, body, x, AX + y, s * 25, Math.PI / 2);
    cyl(1.5, 1.5, 14, 12, 'metal', STEEL, body, 0, AX, s * 36, Math.PI / 2); // shaft
    rbox(7, 13, 3.4, 0.8, 'matte', '#1b1d1e', body, 0, AX + 0.4, s * 19); // clamp
    tube([[0, AX + 3, s * 4.6], [6, AX + 5, s * 6], [11, 18, s * 10], [12.5, 14, s * 21]], 0.75, 'gloss', '#c8412c', body, 16, 6);
    tube([[0, AX - 3, s * 4.6], [7, AX - 1, s * 8], [12, 17, s * 13], [14.5, 14, s * 21]], 0.75, 'gloss', '#141516', body, 16, 6);
    rbox(6, 3.4, 4, 0.6, 'gloss', '#f0ece0', body, 13, 15, s * 21.5);
  }

  // battery with label, strap and leads
  rbox(17, 14, 54, 2.6, 'gloss', '#6f7a7a', body, -24, 21, 0);
  const label = new THREE.PlaneGeometry(46, 15); { const t = label.attributes.uv; for (let i = 0; i < t.count; i++) t.setXY(i, t.getX(i) * (520 / 1024), t.getY(i) * (264 / 1024)); }
  add(label, boardMat, null, body, -24, 28.08, 0, -Math.PI / 2, 0, Math.PI / 2);
  const side = label.clone(); side.scale(1, 0.72, 1); add(side, boardMat, null, body, -32.6, 21, 0, 0, -Math.PI / 2, 0);
  for (const z of [-20, 20]) rbox(18.2, 15.2, 5, 2.6, 'matte', '#d9702c', body, -24, 21, z);
  tube([[-18, 24, 27], [-13, 27, 31], [-6, 31, 28], [2, 33, 24], [4, 30, 20]], 1.25, 'gloss', '#c8412c', body, 24, 8);
  tube([[-21, 24, 27], [-15, 30, 33], [-6, 34, 30], [0, 34.5, 25], [1, 31, 20]], 1.25, 'gloss', '#141516', body, 24, 8);

  // controller board on headers across the motors, USB at one end
  for (const s of [-1, 1]) { rbox(2.4, 4, 38, 0.3, 'matte', '#0f1011', body, s * 7.6, 27.4, 0); for (let i = 0; i < 15; i++) box(0.7, 2.6, 0.7, 'metal', GOLD, body, s * 7.6, 31.4, (i - 7) * 2.54); }
  rbox(18.4, 1.7, 44, 0.5, 'gloss', '#0a6f78', body, 0, 30, 0);
  rbox(7.4, 1.4, 7.4, 0.2, 'matte', '#101112', body, 0, 31.5, 2, 0, Math.PI / 4);
  rbox(8, 3.6, 7, 0.9, 'metal', STEEL, body, 0, 32.4, -19.6);
  rbox(3.4, 1.6, 3.4, 0.3, 'metal', STEEL, body, 0, 31.6, 12); cyl(1, 1, 1, 12, 'gloss', '#e9e9e4', body, 0, 32.7, 12);
  for (const [x, z, c] of [[-3.6, 16, '#17d977'], [3.6, 16, '#ff7a2e']]) box(1.6, 0.8, 1, 'glow', c, body, x, 31.2, z);
  for (let i = 0; i < 8; i++) box(1.6, 0.7, 0.9, 'gloss', i % 3 ? '#15181a' : '#b08d62', body, (i % 2 ? 1 : -1) * 3.8, 31.1, -11 + i * 2);

  // surface parts around the fan
  for (const s of [-1, 1]) {
    cyl(3.4, 3.4, 8, 24, 'gloss', '#1a1d20', body, 21, 17.6, s * 23); cyl(3.0, 3.0, 0.4, 24, 'metal', STEEL, body, 21, 21.7, s * 23);
    for (let i = 0; i < 6; i++) { const a = s * (0.95 + i * 0.13); box(2, 0.9, 1.1, i % 2 ? 'gloss' : 'matte', i % 2 ? '#15181a' : '#c4a77c', body, 36 + Math.cos(a) * 25, 14, Math.sin(a) * 25, 0, -a); }
  }
  rbox(6.5, 1.6, 9, 0.3, 'matte', '#111314', body, 15, 14.6, 0); // motor driver
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) box(1.4, 0.4, 0.6, 'metal', STEEL, body, 15 + s * 3.8, 14, (i - 3) * 1.25);

  // the suction fan: duct, struts, rotor. It holds the car to the paper.
  const FX = 36;
  lathe([[18.2, 12.6], [20.4, 12], [20.6, 14], [19.6, 24], [21.6, 27.4], [21, 28.6], [19.4, 28.4], [17.6, 25], [17.4, 14], [18.2, 12.6]], 64, 'gloss', '#1a1c1d', body, FX, 0, 0);
  add(new THREE.TorusGeometry(20.6, 0.55, 8, K.seg(64)), 'metal', COPPER, body, FX, 28.2, 0, Math.PI / 2);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.5; box(18, 1.4, 1.8, 'gloss', '#1a1c1d', body, FX + Math.cos(a) * 9, 14.2, Math.sin(a) * 9, 0, -a); }
  cyl(6, 6.4, 7, 28, 'metal', STEEL, body, FX, 16.2, 0);
  const rotor = new THREE.Group(); rotor.position.set(FX, 20, 0); body.add(rotor);
  lathe([[0, 6.6], [2, 6.2], [4.4, 4.2], [5.8, 1], [6, -3], [5.4, -3.4]], 28, 'metal', COPPER, rotor);
  const blades = low ? 7 : 9;
  for (let i = 0; i < blades; i++) {
    const g = new THREE.BoxGeometry(12, 0.55, 8.4, low ? 3 : 6, 1, low ? 2 : 4), p = g.attributes.position;
    for (let j = 0; j < p.count; j++) { // twist each blade along its span and bow it
      const x = p.getX(j), y = p.getY(j), z = p.getZ(j), t = (x + 6) / 12, a = lerp(0.95, 0.45, t), zz = z * lerp(0.75, 1.1, t), yy = y - (z * z) * 0.03;
      p.setXYZ(j, x, yy * Math.cos(a) + zz * Math.sin(a), zz * Math.cos(a) - yy * Math.sin(a) + t * t * 2);
    }
    g.computeVertexNormals(); g.translate(11, 0, 0); g.rotateY((i / blades) * TAU);
    add(g, 'gloss', '#ff7a35', rotor);
  }
  bake(rotor); rotor.userData.live = true;

  // wheels: grippy tyre, copper spoked rim
  const wheels = [];
  for (const s of [-1, 1]) {
    const w = new THREE.Group(); w.position.set(0, AX, s * 39); body.add(w);
    const T = new THREE.Group(); T.rotation.x = Math.PI / 2; w.add(T);
    lathe([[14.4, -6.6], [17.6, -6.9], [18.7, -6], [19, -4.6], [19, 4.6], [18.7, 6], [17.6, 6.9], [14.4, 6.6], [14.2, 0], [14.4, -6.6]], 56, 'matte', '#1a1b1c', T);
    lathe([[14.4, 7], [13.4, 7.3], [12.8, 6.6], [12.6, -6.6], [13.4, -7.3], [14.4, -7]], 56, 'metal', COPPER, T);
    for (let i = 0; i < 26; i++) { const a = (i / 26) * TAU; box(0.7, 12, 1, 'matte', '#101111', T, Math.sin(a) * 18.8, 0, Math.cos(a) * 18.8, 0, a, 0.35 * (i % 2 ? 1 : -1)); }
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; rbox(10, 2.6, 3.2, 0.7, 'metal', COPPER, T, Math.cos(a) * 8.4, s * 4.4, -Math.sin(a) * 8.4, 0, a, 0); }
    cyl(4.4, 4.4, 9, 24, 'metal', COPPER, T, 0, s * 2, 0); cyl(2.1, 2.1, 1.2, 6, 'metal', STEEL, T, 0, s * 6.8, 0);
    bake(w); w.userData.live = true; wheels.push(w);
  }
  bake(nose); nose.userData.live = true; bake(body);

  // status lights, one per sensor
  const leds = new THREE.InstancedMesh(new RoundedBoxGeometry(2.6, 1.6, 3.4, 1, 0.5), new THREE.MeshBasicMaterial({ color: '#ffffff' }), 8);
  const m4 = new THREE.Matrix4(); for (let i = 0; i < 8; i++) { const z = (i - 3.5) * 10; leds.setMatrixAt(i, m4.makeTranslation(110 - (z / 43) ** 2 * 5, 8.9, z)); leds.setColorAt(i, new THREE.Color(0)); }
  leds.userData.noShadow = true; leds.frustumCulled = false; nose.add(leds);
  bot.scale.setScalar(MM);
  return { bot, body, nose, rotor, wheels, leds };
}

// ------------------------------------------------------------- board and stand
function buildBase(K, mat, screenMat, low) {
  const base = new THREE.Group(), { box, rbox, cyl, lathe, tube, add } = K, y = BOARD_Y;
  const uv = (x, z) => [x / BASE_W + 0.5, 0.5 - z / BASE_W];
  board(K, circle(1.2, K.seg(128)), [], y, 0.036, mat, uv, base);
  for (let i = 0; i < 6; i++) { // brass standoffs on rubber feet
    const a = ((i + 0.5) / 6) * TAU, x = Math.cos(a) * 1.06, z = Math.sin(a) * 1.06;
    cyl(0.034, 0.034, 0.066, 6, 'metal', GOLD, base, x, 0.061, z); cyl(0.045, 0.05, 0.028, 20, 'matte', '#101112', base, x, 0.014, z);
  }
  // microcontroller at the back, with legs
  rbox(0.21, 0.034, 0.21, 0.006, 'matte', '#121415', base, 0, y + 0.02, -0.62); cyl(0.01, 0.01, 0.002, 12, 'gloss', '#8a8f90', base, -0.08, y + 0.038, -0.7);
  for (let i = 0; i < 12; i++) for (const s of [-1, 1]) { const o = (i - 5.5) * 0.0155; box(0.034, 0.005, 0.007, 'metal', STEEL, base, s * 0.12, y + 0.006, -0.62 + o); box(0.007, 0.005, 0.034, 'metal', STEEL, base, o, y + 0.006, -0.62 + s * 0.12); }
  // copper-wound coils, capacitors, crystal
  for (const [x, z] of [[0.42, -0.6], [0.56, -0.42]]) {
    add(new THREE.TorusGeometry(0.055, 0.02, 10, K.seg(28)), 'matte', '#2a2d2b', base, x, y + 0.026, z, Math.PI / 2);
    for (let i = 0; i < 20; i++) { const a = (i / 20) * TAU; add(new THREE.TorusGeometry(0.0235, 0.0055, 5, K.seg(12)), 'metal', COPPER, base, x + Math.cos(a) * 0.055, y + 0.026, z + Math.sin(a) * 0.055, 0, -a, 0); }
  }
  for (const [x, z, r, h] of [[-0.42, -0.58, 0.05, 0.13], [-0.55, -0.47, 0.04, 0.1], [-0.33, -0.7, 0.034, 0.09]]) {
    lathe([[r * 0.9, 0], [r, 0.008], [r, h * 0.12], [r * 0.93, h * 0.16], [r, h * 0.2], [r, h - 0.006], [r * 0.9, h]], 32, 'gloss', '#16323a', base, x, y, z);
    cyl(r * 0.9, r * 0.9, 0.002, 28, 'metal', STEEL, base, x, y + h, z); box(r * 1.4, 0.001, 0.003, 'matte', '#555', base, x, y + h + 0.0015, z); box(0.003, 0.001, r * 1.4, 'matte', '#555', base, x, y + h + 0.0015, z);
  }
  rbox(0.05, 0.03, 0.12, 0.012, 'metal', STEEL, base, 0.24, y + 0.015, -0.66);
  // resistors and small capacitors, in tidy rows like a real assembly
  const part = (x, z, turn, col) => {
    const t = turn ? Math.PI / 2 : 0; box(0.024, 0.011, 0.017, 'gloss', col, base, x, y + 0.006, z, 0, t);
    for (const s of [-1, 1]) box(0.008, 0.012, 0.0175, 'metal', STEEL, base, x + (turn ? 0 : s * 0.014), y + 0.006, z - (turn ? s * 0.014 : 0), 0, t);
  };
  for (const [x, z, n, dx, dz, turn, col] of [[-0.24, -0.5, 6, 0, 0.032, 0, '#141617'], [0.24, -0.5, 6, 0, 0.032, 0, '#b9996b'], [-0.7, 0.02, 7, 0.034, 0, 1, '#141617'], [-0.7, 0.09, 7, 0.034, 0, 1, '#b9996b'], [0.5, -0.05, 7, 0.034, 0, 1, '#141617'], [0.5, 0.02, 7, 0.034, 0, 1, '#b9996b'], [0.62, 0.3, 4, 0.034, 0, 1, '#141617']])
    for (let i = 0; i < n; i++) part(x + dx * i, z + dz * i, turn, col);
  for (const [x, z] of [[-0.6, 0.2], [0.6, 0.14]]) { // two small driver chips
    rbox(0.11, 0.022, 0.07, 0.004, 'matte', '#121415', base, x, y + 0.014, z);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) box(0.006, 0.006, 0.022, 'metal', STEEL, base, x + (i - 3) * 0.0145, y + 0.005, z + s * 0.042);
  }
  // little screen on a tilted carrier
  const scr = new THREE.Group(); scr.position.set(SCREEN[0], y + 0.085, SCREEN[1]); scr.rotation.set(-0.95, -0.12, 0, 'YXZ'); base.add(scr);
  rbox(0.44, 0.245, 0.016, 0.007, 'gloss', '#0b3f63', scr); rbox(0.405, 0.205, 0.014, 0.004, 'gloss', '#050607', scr, 0, 0, 0.011);
  add(new THREE.PlaneGeometry(0.385, 0.1925), screenMat, null, scr, 0, 0, 0.0186).userData.live = true;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) cyl(0.009, 0.009, 0.008, 14, 'metal', GOLD, scr, sx * 0.207, sy * 0.11, 0.01, Math.PI / 2);
  for (const s of [-1, 1]) tube([[SCREEN[0] + s * 0.16, y, SCREEN[1] - 0.07], [SCREEN[0] + s * 0.16, y + 0.1, SCREEN[1] - 0.075], [SCREEN[0] + s * 0.16, y + 0.13, SCREEN[1] - 0.06]], 0.008, 'metal', GOLD, base, 8, 6);

  // helping hands: copper goosenecks with clips that hold the paper edges
  for (const s of [-1, 1]) {
    const pts = [[-0.68 * s, y, 0.36 * s], [-0.7 * s, y + 0.16, 0.4 * s], [-0.56 * s, y + 0.34, 0.53 * s], [-0.28 * s, y + 0.38, 0.65 * s], [-0.05 * s, y + 0.34, 0.675 * s], [0, y + 0.32, 0.605 * s]];
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), rings = low ? 90 : 220, sides = low ? 6 : 10;
    const g = new THREE.TubeGeometry(curve, rings, 0.02, sides), p = g.attributes.position, c = new THREE.Vector3(), q = new THREE.Vector3();
    for (let i = 0; i <= rings; i++) { curve.getPointAt(i / rings, c); const f = 1 + 0.22 * Math.abs(Math.sin((i / rings) * Math.PI * 44)); for (let j = 0; j <= sides; j++) { const n = i * (sides + 1) + j; q.fromBufferAttribute(p, n).sub(c).multiplyScalar(f).add(c); p.setXYZ(n, q.x, q.y, q.z); } }
    g.computeVertexNormals(); add(g, 'metal', COPPER, base);
    lathe([[0, 0.05], [0.026, 0.05], [0.034, 0.04], [0.034, 0.012], [0.06, 0.008], [0.06, 0]], 28, 'metal', GOLD, base, pts[0][0], y, pts[0][2]);
    const clip = new THREE.Group(); clip.position.set(0, RING_Y - RING_R, 0.605 * s); clip.rotation.y = s > 0 ? Math.PI : 0; base.add(clip); // jaws point along +z of the clip
    cyl(0.017, 0.021, 0.07, 16, 'metal', STEEL, clip, 0, 0, 0.01, Math.PI / 2);
    for (const d of [-1, 1]) {
      const jaw = new THREE.Group(); jaw.position.set(0, d * 0.012, 0.09); jaw.rotation.x = d * 0.07; clip.add(jaw);
      add(new THREE.CylinderGeometry(0.013, 0.027, 0.19, K.seg(16), 1, false, d > 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI), 'metal', STEEL, jaw, 0, 0, 0.055, Math.PI / 2, 0, 0).scale.z = 0.8;
      for (let i = 0; i < 6; i++) box(0.022, 0.006, 0.006, 'metal', STEEL, jaw, 0, -d * 0.001, 0.09 + i * 0.011);
      rbox(0.03, 0.007, 0.075, 0.003, 'gloss', '#c8412c', jaw, 0, d * 0.036, -0.045, d * -0.35);
    }
    cyl(0.007, 0.007, 0.062, 10, 'metal', GOLD, clip, 0, 0, 0.075, 0, 0, Math.PI / 2);
  }
  // knobs: knurled copper, white pointer
  const knobs = KNOBS.map(([x, z]) => {
    const k = new THREE.Group(); k.position.set(x, y, z); base.add(k); k.userData.live = true;
    const g = new THREE.CylinderGeometry(0.066, 0.072, 0.075, low ? 36 : 72, 1), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const r = Math.hypot(p.getX(i), p.getZ(i)); if (r > 0.05) { const a = Math.atan2(p.getZ(i), p.getX(i)), f = 1 + 0.045 * (Math.round((a / TAU) * (low ? 36 : 72)) % 2 ? 1 : -1); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); } }
    g.computeVertexNormals(); add(g.toNonIndexed(), 'metal', COPPER, k, 0, 0.05, 0).geometry.computeVertexNormals();
    lathe([[0.0, 0.098], [0.05, 0.098], [0.058, 0.094], [0.064, 0.086]], 48, 'metal', COPPER, k);
    rbox(0.011, 0.006, 0.05, 0.002, 'glow', '#8f8f88', k, 0, 0.0985, -0.032);
    cyl(0.078, 0.082, 0.014, 40, 'matte', '#121415', k, 0, 0.007, 0);
    return bake(k);
  });
  bake(base);
  return { base, knobs };
}

// ------------------------------------------------------------------ the paper
function paperGeometry(track, low) {
  const rows = low ? 260 : 640, cols = low ? 2 : 6, pos = [], nor = [], uv = [], strip = [], idx = [];
  const p = new THREE.Vector3(), q = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), e = 0.01;
  for (let i = 0; i <= rows; i++) {
    const s = (i / rows) * track.len;
    for (let j = 0; j <= cols; j++) {
      const v = lerp(-HALF, HALF, j / cols);
      track.point(s, v, p); track.point(s + e, v, a).sub(track.point(s - e, v, q)); track.point(s, v + e, b).sub(track.point(s, v - e, q));
      n.crossVectors(b, a).normalize();
      pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); uv.push(s / 0.8, v / 0.8); strip.push(i / rows, v);
    }
  }
  const w = cols + 1;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const k = i * w + j; idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w); }
  // the cut edge: like the face, it is a single loop two laps long
  const start = pos.length / 3, B = new THREE.Vector3();
  for (let i = 0; i <= rows; i++) {
    const s = (i / rows) * track.len; track.point(s, HALF, p); track.normal(s, n); track.point(s, HALF + 1, B).sub(p).normalize();
    for (const d of [0, 2 * SKIN]) { pos.push(p.x - n.x * d, p.y - n.y * d, p.z - n.z * d); nor.push(B.x, B.y, B.z); uv.push(0, 0); strip.push(i / rows, HALF); }
  }
  for (let i = 0; i < rows; i++) { const k = start + i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('strip', new THREE.Float32BufferAttribute(strip, 2)); g.setIndex(idx);
  return g;
}

// ------------------------------------------------------------------ assembled
export function createObject(theme, { quality = 'high' } = {}) {
  const low = quality === 'low', group = new THREE.Group(), track = makeTrack(), sim = makeSim(track.len), K = makeKit(low);

  // line, trail and error history, shared by the paper and the board
  const half = THREE.DataUtils.toHalfFloat, data = new Uint16Array(N * 4);
  for (let i = 0; i < N; i++) { const c = half(lineAt((i + 0.5) / N)); data[i * 4] = c; data[i * 4 + 1] = c; }
  const tex = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = THREE.RepeatWrapping; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;

  const uPaper = { uData: { value: tex }, uLen: { value: track.len }, uTrail: { value: 1 }, uGlow: { value: 0 }, uBot: { value: new THREE.Vector4(0, 0, 1, 0) }, uNose: { value: new THREE.Vector3() } };
  const uBoard = { uData: uPaper.uData, uClock: { value: 0 }, uPlot: { value: 0.5 } };

  const fibre = canvasTexture(256, 256, (g, w) => {
    const r = rng(5), im = g.createImageData(w, w); for (let i = 0; i < w * w; i++) { im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = 118 + r() * 20; im.data[i * 4 + 3] = 255; } g.putImageData(im, 0, 0);
    for (let i = 0; i < 500; i++) { g.strokeStyle = `rgba(${r() < 0.5 ? '90,90,90' : '170,170,170'},.3)`; const x = r() * w, y = r() * w, a = r() * TAU; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); g.stroke(); }
  }, { color: false, repeat: [1, 1] });
  group.add(new THREE.Mesh(paperGeometry(track, low), paperMaterial(uPaper, fibre, low)));

  const px = low ? 0.5 : 1; // phones get half-size artwork
  const art = (w, h, draw) => canvasTexture(w * px, h * px, (g) => { g.scale(px, px); draw(g, w, h); });
  const baseMat = pcbMaterial(art(BASE_PX, BASE_PX, drawBase), { plot: uBoard });
  const oled = document.createElement('canvas'); oled.width = 256; oled.height = 128;
  const og = oled.getContext('2d'), oTex = new THREE.CanvasTexture(oled); oTex.colorSpace = THREE.SRGBColorSpace; oTex.anisotropy = 4;
  const screenMat = new THREE.MeshBasicMaterial({ map: oTex, color: new THREE.Color(1.25, 1.25, 1.25) });
  const { base, knobs } = buildBase(K, baseMat, screenMat, low); group.add(base);
  const { bot, body, nose, rotor, wheels, leds } = buildRobot(K, pcbMaterial(art(RB.w, RB.h, drawRobotBoard)), low); group.add(bot);

  // ---- live state
  let clock = 0, act = 0, last = null, trailAt = null, sway = 0, oledDue = 0, still = false;
  const knob = [0.2, 0.12, 0.18], PLOT_T = 12;
  const record = (h) => {
    clock += h;
    const e = Math.abs(sim.err), i = Math.floor((sim.noseS / track.len) * N), mod = (v) => ((v % N) + N) % N;
    for (let j = trailAt == null ? i : trailAt + 1; j <= i; j++) { data[mod(j) * 4 + 1] = half(sim.noseY); data[mod(j) * 4 + 3] = half(e); }
    trailAt = i;
    data[(Math.floor((clock / PLOT_T) * N) % N) * 4 + 2] = half(sim.err);
  };
  // gains and speed. Calm at rest; when focused, a 17 s loop: P only, then Kd
  // and Ki come up, then full speed.
  const tune = (dt, f) => {
    if (f > 0.35) act += dt; else act = 0;
    const t = act % 17, swing = smooth(t / 0.8) * (1 - smooth((t - 16.2) / 0.8));
    const d = smooth((t - 4.6) / 1.5) * swing, i = smooth((t - 6.3) / 1.0) * swing, w = smooth((f - 0.35) / 0.3);
    const target = [lerp(0.2, 0.31 + 0.5 * d, w), lerp(0.12, 0.5 * i, w), lerp(0.18, 0.84 * d, w)], a = 1 - Math.exp(-dt * 9);
    for (let j = 0; j < 3; j++) knob[j] += (target[j] - knob[j]) * a;
    sim.kp = 5 + 130 * knob[0]; sim.ki = knob[1] * 10; sim.kd = knob[2] * 16;
    const far = 0.5 - 0.5 * Math.cos(((sim.s / track.len) % 1) * TAU); // 1 at the far lap's start
    const v = lerp(0.62, lerp(1.12, 1.95, smooth((t - 6.2) / 1.6) * swing), w) * (((sim.s / track.len) % 1) > 0.48 ? lerp(1.35, 1.7, w) : 1) * lerp(1, 1.04, far);
    sim.v += (v - sim.v) * (1 - Math.exp(-dt * 2.2));
    return w ? (t < 4.6 ? 0 : t < 6.6 ? 1 : 2) : 3;
  };

  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), n0 = new THREE.Vector3(), z = new THREE.Vector3(), mat = new THREE.Matrix4(), col = new THREE.Color();
  // height of the paper (mm) above the robot's own ground plane at x, z (mm)
  const q = new THREE.Vector3(), c = new THREE.Vector3(), m = new THREE.Vector3();
  const paperY = (x, zz) => {
    q.copy(p0).addScaledVector(p1, x * MM).addScaledVector(z, zz * MM);
    let s = sim.s + (x * Math.cos(sim.head) - zz * Math.sin(sim.head)) * MM;
    for (let i = 0; i < 3; i++) { track.point(s, 0, c); track.point(s + 0.01, 0, m).sub(c).normalize(); s += c.subVectors(q, c).dot(m); }
    track.point(s, 0, c); track.normal(s, m);
    return -c.subVectors(q, c).dot(m) / (m.dot(n0) * MM);
  };
  const FEELERS = [[-8, 32, 1.5], [-8, 46, 1.5], [0, 32, 0], [0, 46, 0], [8, 32, 1.5], [8, 46, 1.5], [-36, 26, 11], [46, 31, 11], [36, 21, 11]]; // x, z, height of the part above it
  const pose = () => {
    track.point(sim.s, sim.y, p0); track.point(sim.noseS, sim.noseY, p1);
    track.normal(sim.s, n0);
    p1.sub(p0).normalize(); n0.addScaledVector(p1, -n0.dot(p1)).normalize(); z.crossVectors(p1, n0);
    bot.quaternion.setFromRotationMatrix(mat.makeBasis(p1, n0, z));
    // ride as low as the curved, twisting paper allows without dipping into it
    let lift = 0;
    for (const [x, zz, clear] of FEELERS) lift = Math.max(lift, paperY(x, zz) - clear, paperY(x, -zz) - clear);
    bot.position.copy(p0).addScaledVector(n0, (lift + 0.2) * MM);
    // the sensor bar floats on its bearing and stays level with the paper below it
    const right = paperY(110, 42), left = paperY(110, -42), roll = Math.atan2(left - right, 84);
    nose.rotation.x = roll;
    nose.position.set(0, Math.max(paperY(108, 0), (left + right) / 2) + 2 - lift + PIVOT * (1 - Math.cos(roll)), -PIVOT * Math.sin(roll));
    const L = track.len, u = sim.s / L; uPaper.uBot.value.set(u - Math.floor(u), sim.y, Math.cos(sim.head), Math.sin(sim.head));
    const un = sim.noseS / L; uPaper.uNose.value.set(un - Math.floor(un), sim.noseY, 0);
  };

  const drawScreen = (mode) => {
    const g = og, good = Math.abs(sway) < 0.02, green = '#5dffb0', hot = '#ff8a4c';
    g.fillStyle = '#020504'; g.fillRect(0, 0, 256, 128);
    g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.font = `700 25px ${MONO}`;
    g.fillStyle = good ? green : hot; g.fillText(['P ONLY', 'ADDING D', 'P+I+D', 'FOLLOWING'][mode], 10, 29);
    g.textAlign = 'right'; const mm = Math.round(sim.err / MM); g.fillText(`${mm > 0 ? '+' : ''}${mm} mm`, 246, 29);
    ['Kp', 'Ki', 'Kd'].forEach((n, i) => { g.fillStyle = '#9fb8ac'; g.textAlign = 'left'; g.font = `600 15px ${MONO}`; g.fillText(n, 10, 53 + i * 17); g.fillStyle = '#173528'; g.fillRect(38, 42 + i * 17, 208, 10); g.fillStyle = '#e39a62'; g.fillRect(38, 42 + i * 17, 208 * knob[i], 10); });
    for (let i = 0; i < 8; i++) { const v = seen(i); g.fillStyle = '#173528'; g.fillRect(10 + i * 30, 98, 25, 22); g.fillStyle = v > 0.5 ? green : '#3c7a5e'; const h = 22 * v; g.fillRect(10 + i * 30, 120 - h, 25, h); }
    oTex.needsUpdate = true;
  };
  const seen = (i) => { const d = ((i - 3.5) * 10 * MM - sim.err) / 0.034; return Math.exp(-d * d); }; // how much line sensor i sees

  const show = (focus) => {
    pose();
    uPaper.uGlow.value = lerp(0.45, 1, focus); uPaper.uTrail.value = lerp(0.7, 1.9, focus);
    uBoard.uClock.value = (clock / PLOT_T) % 1; uBoard.uPlot.value = lerp(0.4, 1, focus);
    for (let i = 0; i < 8; i++) { const v = seen(i); leds.setColorAt(i, col.setRGB(0.10 + 2.6 * v, 0.02 + 0.75 * v, 0.015 + 0.2 * v)); }
    leds.instanceColor.needsUpdate = true;
    for (let i = 0; i < 3; i++) knobs[i].rotation.y = (0.75 - 1.5 * knob[i]) * Math.PI;
    tex.needsUpdate = true;
  };

  // drive a full double lap before anyone looks, so trail and plot are full,
  // and stop at the top right, where the paper faces the viewer
  sim.kp = 110; sim.ki = 5; sim.kd = 13; sim.v = 1.1; sim.s = -0.95 * track.len;
  while (sim.s < 0.17 * track.len) sim.run(1 / 60, record);
  show(0); drawScreen(3);

  return {
    group,
    update(time, focus = 0, { dt, reducedMotion = false } = {}) {
      const step = Math.min(0.1, Math.max(0, dt ?? (last == null ? 0 : time - last))); last = time;
      const f = clamp01(focus);
      if (reducedMotion) { if (!still) { still = true; knob[0] = 0.81; knob[1] = 0.5; knob[2] = 0.84; drawScreen(2); } show(f); return; }
      still = false;
      const mode = tune(step, f), s0 = sim.s;
      sim.run(step, record);
      sway = Math.max(Math.abs(sim.err), sway * Math.exp(-step * 2));
      const moved = (sim.s - s0) / (19 * MM), diff = (sim.turn * 39 * step) / 19;
      wheels[0].rotation.z -= moved + diff; wheels[1].rotation.z -= moved - diff;
      rotor.rotation.y -= step * lerp(9, 26, f);
      if ((oledDue -= step) <= 0) { oledDue = f > 0.05 ? 0.1 : 0.8; drawScreen(mode); }
      show(f);
    },
    dispose() { tex.dispose(); fibre.dispose(); disposeTree(group); leds.dispose(); for (const m of Object.values(K.m)) m.dispose(); },
  };
}
