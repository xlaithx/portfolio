// ugl.js: UGL Bots as a night highway interchange with a traffic-warden bot.
//
// The story, when focused (12 s loop): trucks stream round a two-level road.
// One puts its foot down. The bot snaps round, reads its speed on a radar gun,
// locks on, throws a paper plane, and the plane unfolds into a chat alert.
// The 30 lights on the rim are the 30 carriers being checked, round and round.
//
// Nearly everything opaque shares one patched MeshPhysicalMaterial. Colour,
// roughness, metalness, glow and clearcoat are baked per vertex, so each rigid
// part is one draw call however many "materials" it shows.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { canvasTexture, clamp01, lerp, smooth, span, rng, disposeTree } from '../kit.js';

export const mood = {
  bg: '#0A0908', floor: '#17130F',
  key: '#FFD9AE', keyIntensity: 2.0,
  rim: '#9FC0FF', rimIntensity: 1.7,
  fill: '#2B2A33', fillIntensity: 1.0,
  env: 0.7,
  accent: '#FF8A1F', accentIntensity: 7,
};

const TAU = Math.PI * 2;
const LIME = '#C8FF1A', SODIUM = '#FF8A1F', HOT = '#FF1C08';
const LIMIT = 65, CAUGHT = 78;

// ------------------------------------------------------------------ surfaces
// c colour, r roughness, m metalness, e glow (negative = turns red on alert),
// k clearcoat. On trucks, k >= 0.5 marks the paint that takes the truck's colour.
const S = {
  shell:   { c: '#B9F015', r: 0.34, m: 0.0, e: 0, k: 1 },
  vest:    { c: '#C4FA1E', r: 0.72, m: 0.0, e: 0.05, k: 0 },
  tape:    { c: '#DDE3E8', r: 0.28, m: 0.75, e: 0.1, k: 0 },
  trim:    { c: '#FF6A13', r: 0.55, m: 0.0, e: 0.08, k: 0.2 },
  gun:     { c: '#23262B', r: 0.38, m: 0.75, e: 0, k: 0.3 },
  dark:    { c: '#0E0F12', r: 0.5, m: 0.3, e: 0, k: 0.4 },
  rubber:  { c: '#101012', r: 0.85, m: 0, e: 0, k: 0 },
  chrome:  { c: '#D5DBE1', r: 0.24, m: 1, e: 0, k: 0 },
  steel:   { c: '#6E747B', r: 0.52, m: 0.9, e: 0, k: 0 },
  concrete:{ c: '#6A665F', r: 0.88, m: 0, e: 0, k: 0 },
  concrete2:{ c: '#4A4743', r: 0.9, m: 0, e: 0, k: 0 },
  base:    { c: '#0B0C0F', r: 0.42, m: 0.5, e: 0, k: 0.45 },
  led:     { c: LIME, r: 0.4, m: 0, e: -1.9, k: 0 },
  lamp:    { c: '#FF9A3A', r: 0.4, m: 0, e: 5, k: 0 },
  paint:   { c: '#FFFFFF', r: 0.36, m: 0.1, e: 0, k: 1 },
  glass:   { c: '#0A0D12', r: 0.05, m: 0.6, e: 0, k: 0.45 },
  tyre:    { c: '#0C0C0D', r: 0.9, m: 0, e: 0, k: 0 },
  head:    { c: '#FFEBC4', r: 0.3, m: 0, e: 6, k: 0 },
  tail:    { c: '#FF1A0A', r: 0.3, m: 0, e: 3.2, k: 0 },
  marker:  { c: '#FF8A1F', r: 0.3, m: 0, e: 2.4, k: 0 },
};

// Curve detail, lowered on phones. Set by createObject before it builds.
let detail = 1;
const segs = (n) => Math.max(6, Math.round(n * detail));

// Collects primitives and bakes them into one geometry with a surface per face.
class Sculpt {
  constructor() { this.parts = []; }
  add(geo, style, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, scale = 1) {
    if (typeof style === 'function' && geo.index) { const g = geo.toNonIndexed(); geo.dispose(); geo = g; }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const p = geo.attributes.position, n = p.count;
    const color = new Float32Array(n * 3), surf = new Float32Array(n * 4), col = new THREE.Color();
    const put = (i, st) => {
      col.set(st.c); color[i * 3] = col.r; color[i * 3 + 1] = col.g; color[i * 3 + 2] = col.b;
      surf[i * 4] = st.r; surf[i * 4 + 1] = st.m; surf[i * 4 + 2] = st.e; surf[i * 4 + 3] = st.k;
    };
    if (typeof style === 'function') {
      for (let i = 0; i < n; i += 3) {
        const mid = (g) => (g(i) + g(i + 1) + g(i + 2)) / 3;
        const st = style(mid((j) => p.getX(j)), mid((j) => p.getY(j)), mid((j) => p.getZ(j)), i / 3);
        put(i, st); put(i + 1, st); put(i + 2, st);
      }
    } else for (let i = 0; i < n; i++) put(i, style);
    geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      Array.isArray(scale) ? new THREE.Vector3(...scale) : new THREE.Vector3(scale, scale, scale)));
    this.parts.push({ geo, color, surf });
    return this;
  }
  box(w, h, d, st, ...at) { return this.add(new THREE.BoxGeometry(w, h, d), st, ...at); }
  rbox(w, h, d, r, st, x, y, z, rx, ry, rz, seg = 2) {
    return this.add(new RoundedBoxGeometry(w, h, d, detail < 1 ? 1 : seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4)), st, x, y, z, rx, ry, rz);
  }
  cyl(r1, r2, h, seg, st, ...at) { return this.add(new THREE.CylinderGeometry(r1, r2, h, segs(seg)), st, ...at); }
  ball(r, st, x, y, z, seg = 20) { return this.add(new THREE.SphereGeometry(r, segs(seg), segs(seg * 0.6)), st, x, y, z); }
  torus(r, t, st, x, y, z, rx, ry, rz, seg = 40) { return this.add(new THREE.TorusGeometry(r, t, detail < 1 ? 4 : 6, segs(seg)), st, x, y, z, rx, ry, rz); }
  // Capsule-like limb between two points, r1 at a and r2 at b.
  limb(a, b, r1, r2, st, seg = 16) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
    const g = new THREE.CylinderGeometry(r2, r1, len, segs(seg), 1);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    return this.add(g, st, (A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  }
  build() {
    let nv = 0, ni = 0;
    for (const { geo } of this.parts) { nv += geo.attributes.position.count; ni += geo.index ? geo.index.count : geo.attributes.position.count; }
    const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), C = new Float32Array(nv * 3), F = new Float32Array(nv * 4), I = new Uint32Array(ni);
    let v = 0, i = 0;
    for (const { geo, color, surf } of this.parts) {
      const c = geo.attributes.position.count;
      P.set(geo.attributes.position.array, v * 3); N.set(geo.attributes.normal.array, v * 3); C.set(color, v * 3); F.set(surf, v * 4);
      if (geo.index) for (let k = 0; k < geo.index.count; k++) I[i++] = geo.index.array[k] + v;
      else for (let k = 0; k < c; k++) I[i++] = k + v;
      v += c; geo.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    g.setAttribute('surf', new THREE.BufferAttribute(F, 4));
    g.setIndex(new THREE.BufferAttribute(I, 1));
    this.parts = [];
    return g;
  }
}

// The shared surface. fleet=true adds a per-truck paint colour and heat.
function skin(U, fleet = false) {
  const m = new THREE.MeshPhysicalMaterial({ vertexColors: true, clearcoat: 1, clearcoatRoughness: 0.2 });
  m.defines = { ...m.defines }; if (fleet) m.defines.FLEET = '';
  m.customProgramCacheKey = () => 'ugl-skin' + fleet;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uAlert = U.alert; sh.uniforms.uHotCol = U.hotCol;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 surf; varying vec4 vSurf; varying float vHeat;\n#ifdef FLEET\nattribute vec4 aTint;\n#endif')
      .replace('#include <color_vertex>', `#include <color_vertex>
        vSurf = surf; vHeat = 0.;
        #ifdef FLEET
        vColor.rgb *= mix(vec3(1.), aTint.rgb, step(.6, surf.w)); vHeat = aTint.a;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vSurf; varying float vHeat; uniform float uAlert; uniform vec3 uHotCol;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <emissivemap_fragment>', `
        vec3 glowCol = vSurf.z < 0. ? mix(vColor.rgb, uHotCol, uAlert) : vColor.rgb;
        totalEmissiveRadiance += glowCol * abs(vSurf.z) * (1. + vHeat);
        totalEmissiveRadiance += uHotCol * vHeat * 1.4 * pow(1. - saturate(dot(normal, normalize(vViewPosition))), 2.);`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= vSurf.w;');
  };
  return m;
}

// Additive light painted with vertex colours (pools, cones, beams).
const glowMat = () => new THREE.MeshBasicMaterial({
  vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false,
});

// Flat grid whose vertex colours come from f(x, z) in 0..1.
function pool(w, d, nx, nz, z0, color, f) {
  const g = new THREE.PlaneGeometry(w, d, nx, nz); g.rotateX(-Math.PI / 2); g.translate(0, 0, z0);
  const p = g.attributes.position, c = new Float32Array(p.count * 3), col = new THREE.Color(color);
  for (let i = 0; i < p.count; i++) { const v = f(p.getX(i), p.getZ(i)); c[i * 3] = col.r * v; c[i * 3 + 1] = col.g * v; c[i * 3 + 2] = col.b * v; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); g.deleteAttribute('normal');
  return g;
}

// ---------------------------------------------------------------------- road
// A closed curve that goes round twice, crossing over itself at the back.
// Everything on it is addressed by distance along the road.
const R0 = 0.8, DR = 0.2, H0 = 0.37, HA = 0.24, HALF = 0.18, BANK = 0.1, BASE_Y = 0.09;
const LANE = [0.112, 0.0, -0.112]; // slow (outside), middle, fast (inside)

function makeRoad() {
  const at = (a, out) => { const r = R0 + DR * Math.cos(a / 2); return out.set(r * Math.sin(a), H0 + HA * Math.sin(a / 2), r * Math.cos(a)); };
  const RAW = 4096, len = new Float32Array(RAW + 1), p = new THREE.Vector3(), q = new THREE.Vector3();
  at(0, q);
  for (let i = 1; i <= RAW; i++) { at((i / RAW) * TAU * 2, p); len[i] = len[i - 1] + p.distanceTo(q); q.copy(p); }
  const L = len[RAW], K = 1500, F = new Float32Array((K + 1) * 12); // P T S U per sample
  const T = new THREE.Vector3(), Sd = new THREE.Vector3(), Up = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), s0 = new THREE.Vector3();
  const angle = (s) => { // distance -> curve parameter
    let lo = 0, hi = RAW; s = ((s % L) + L) % L;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (len[m] <= s) lo = m; else hi = m; }
    return ((lo + (s - len[lo]) / (len[hi] - len[lo] || 1)) / RAW) * TAU * 2;
  };
  for (let i = 0; i <= K; i++) {
    const a = angle(i === K ? 0 : (i / K) * L);
    at(a, p); at(a + 1e-3, T); at(a - 1e-3, q); T.sub(q).normalize();
    s0.crossVectors(T, Y).normalize(); Up.crossVectors(s0, T);
    Sd.copy(s0).multiplyScalar(Math.cos(BANK)).addScaledVector(Up, Math.sin(BANK));
    Up.multiplyScalar(Math.cos(BANK)).addScaledVector(s0, -Math.sin(BANK));
    [p, T, Sd, Up].forEach((v, k) => v.toArray(F, i * 12 + k * 3));
  }
  const f = new Float32Array(12);
  const frame = (s) => { // interpolated frame at distance s, in a shared scratch array
    const u = ((((s % L) + L) % L) / L) * K, i = Math.min(K - 1, u | 0), t = u - i;
    for (let k = 0; k < 12; k++) f[k] = F[i * 12 + k] * (1 - t) + F[i * 12 + 12 + k] * t;
    return f;
  };
  const point = (s, o, h, out) => { const g = frame(s); return out.set(g[0] + g[6] * o + g[9] * h, g[1] + g[7] * o + g[10] * h, g[2] + g[8] * o + g[11] * h); };
  // Column-major matrix for something driving along the road (faces +z).
  const place = (s, o, arr, at16) => {
    const g = frame(s);
    arr[at16] = -g[6]; arr[at16 + 1] = -g[7]; arr[at16 + 2] = -g[8]; arr[at16 + 3] = 0;
    arr[at16 + 4] = g[9]; arr[at16 + 5] = g[10]; arr[at16 + 6] = g[11]; arr[at16 + 7] = 0;
    arr[at16 + 8] = g[3]; arr[at16 + 9] = g[4]; arr[at16 + 10] = g[5]; arr[at16 + 11] = 0;
    arr[at16 + 12] = g[0] + g[6] * o; arr[at16 + 13] = g[1] + g[7] * o; arr[at16 + 14] = g[2] + g[8] * o; arr[at16 + 15] = 1;
  };
  // Sweep a profile [[offset, height], ...] along the whole road, flat between points.
  const sweep = (profile, n) => {
    const pos = [], uv = [], idx = [], v = new THREE.Vector3();
    for (let j = 0; j < profile.length - 1; j++) {
      const base = pos.length / 3;
      for (let i = 0; i <= n; i++) for (const e of [j, j + 1]) {
        point(i === n ? 0 : (i / n) * L, profile[e][0], profile[e][1], v); pos.push(v.x, v.y, v.z); uv.push((i / n) * L, profile[e][0]);
      }
      for (let i = 0; i < n; i++) { const a = base + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  return { L, frame, point, place, sweep, at };
}

function asphalt(U, L, lamps) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
  m.customProgramCacheKey = () => 'ugl-asphalt';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uT: U.t, uHead: U.head, uHeat: U.heat, uLen: { value: L }, uLamps: { value: lamps }, uHotCol: U.hotCol, uWake: U.wake });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vR;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvR = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vR; uniform float uT, uHead, uHeat, uLen, uLamps, uWake; uniform vec3 uHotCol;
        float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
        float band(float x,float c,float w){ float a=fwidth(x)*.8+1e-5; return smoothstep(w+a,w-a,abs(x-c)); }
        float g2(float x,float w){ return exp(-x*x/(w*w)); }
        // long-exposure streaks: soft packets of light sliding down a lane
        float streak(float s,float o,float c,float sp,float n){ float u=s/uLen*n - uT*sp; float k=fract(u); float id=mod(floor(u),n); return pow(k,2.5)*smoothstep(1.,.97,k)*(.35+.65*h1(vec2(id,n)))*(g2(o-c,.0022)*1.6+g2(o-c,.012)*.28); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float rs=vR.x, ro=vR.y;
        float grain=vn(vec2(rs,ro)*420.), blot=vn(vec2(rs*9.,ro*22.));
        float wear=g2(ro-.137,.012)+g2(ro-.087,.012)+g2(ro-.025,.012)+g2(ro+.025,.012)+g2(ro+.087,.012)+g2(ro+.137,.012);
        vec3 tar=vec3(.020,.020,.023)*(.7+.7*grain)*(.8+.4*blot)*(1.-.35*wear);
        float N1=floor(uLen/.16);
        float dash=step(fract(rs/uLen*N1),.42);
        float white=max(band(ro,.166,.0035), max(band(ro,.056,.003),band(ro,-.056,.003))*dash)*(.75+.25*blot);
        float yellow=band(ro,-.166,.0035)*(.75+.25*blot);
        diffuseColor.rgb=mix(mix(tar,vec3(.75),white),vec3(.85,.5,.05),yellow);
        float lk=fract(rs/uLen*uLamps+.5)-.5; float ld=lk*uLen/uLamps;
        float pool=g2(ld,.13)*g2(ro-.06,.17);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.42,.7,smoothstep(.25,.75,blot))+.2*max(white,yellow);')
      .replace('#include <emissivemap_fragment>', `
        totalEmissiveRadiance += vec3(1.,.42,.09)*pool*(diffuseColor.rgb*2.6+.03);
        float st=streak(rs,ro,.137,.23,26.)+streak(rs,ro,.087,.23,26.)+streak(rs,ro,.025,.3,22.)+streak(rs,ro,-.025,.3,22.);
        totalEmissiveRadiance += vec3(1.,.30,.07)*st*.6;
        float back=mod(uHead-rs,uLen);
        float hot=exp(-back/(.2+1.*uHeat))*step(back,uLen*.7)*uHeat;
        totalEmissiveRadiance += uHotCol*hot*(g2(ro+.137,.004)+g2(ro+.087,.004)+.22*g2(ro+.112,.045))*2.6;
        float near=mod(uHead+.12-rs+uLen*.5,uLen)-uLen*.5;
        totalEmissiveRadiance += uHotCol*uHeat*g2(near,.24)*g2(ro+.112,.085)*.9;`);
  };
  return m;
}

// ------------------------------------------------------------------- scenery
function buildGround(U) {
  const g = new THREE.CircleGeometry(1.2, 96); g.rotateX(-Math.PI / 2);
  const m = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.55, metalness: 0.2 });
  m.customProgramCacheKey = () => 'ugl-ground';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uSweep = U.sweep; sh.uniforms.uWake = U.wake; sh.uniforms.uAlert = U.alert; sh.uniforms.uHotCol = U.hotCol;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vG; uniform float uSweep,uWake,uAlert; uniform vec3 uHotCol;\nfloat ln(float x,float w){ float a=fwidth(x); return smoothstep(w+a,w,abs(x)); }')
      .replace('#include <emissivemap_fragment>', `
        float gr=length(vG), ga=atan(vG.x,vG.y);
        float rings=ln(mod(gr+.1,.2)-.1,.0012)*.8;
        float spokes=ln((fract(ga/6.2831853*12.+.5)-.5)*gr*.52,.0012)*.5*smoothstep(.3,.45,gr);
        float beh=fract((uSweep-ga)/6.2831853);
        float sw=pow(1.-beh,7.);
        vec3 lime=mix(vec3(.5,1.,.04),uHotCol,uAlert*.85);
        totalEmissiveRadiance += lime*((rings+spokes)*(.05+.7*sw)+sw*.10)*(.45+.55*uWake);`);
  };
  return new THREE.Mesh(g, m);
}

// 30 carriers on the rim. A light runs round them; the caught one turns red.
function buildTicks(U) {
  const n = 30, geos = new Sculpt();
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU;
    geos.rbox(0.12, 0.012, 0.03, 0.005, { c: LIME, r: i, m: 0, e: 0, k: 0 }, Math.sin(a) * 1.222, BASE_Y - 0.004, Math.cos(a) * 1.222, 0, a, 0, 1);
  }
  const g = geos.build();
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff });
  m.customProgramCacheKey = () => 'ugl-ticks';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uScan: U.scan, uAlert: U.alert, uHotCol: U.hotCol, uWake: U.wake });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 surf; varying float vId;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvId = surf.x;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vId; uniform float uScan,uAlert,uWake; uniform vec3 uHotCol;')
      .replace('#include <color_fragment>', `
        float bh=fract(uScan-(vId+.5)/30.); float on=.10+2.2*pow(1.-bh,9.)*(.4+.6*uWake);
        float me=step(abs(vId-1.),.1)*uAlert;
        diffuseColor.rgb=mix(vec3(.55,1.,.03)*on, uHotCol*3.5, me);`);
  };
  return new THREE.Mesh(g, m);
}

function buildStatic(road, lampS) {
  const k = new Sculpt(), v = new THREE.Vector3();
  // plinth
  const prof = [[0, 0], [1.2, 0], [1.24, 0.012], [1.25, 0.03], [1.25, 0.06], [1.24, 0.078], [1.2, 0.088], [1.2, BASE_Y - 0.004]].map(([x, y]) => new THREE.Vector2(x, y));
  const lathe = new THREE.LatheGeometry(prof, 120); lathe.deleteAttribute('uv');
  k.add(lathe, S.base);
  k.torus(1.251, 0.0035, S.steel, 0, 0.045, 0, Math.PI / 2, 0, 0, 90);
  // deck, barriers and girder
  const deck = [[0.18, 0], [0.184, 0.012], [0.19, 0.036], [0.199, 0.036], [0.204, -0.02], [0.2, -0.032], [0.13, -0.042], [0.09, -0.078], [-0.09, -0.078], [-0.13, -0.042], [-0.2, -0.032], [-0.204, -0.02], [-0.199, 0.036], [-0.19, 0.036], [-0.184, 0.012], [-0.18, 0]];
  const d = road.sweep(deck, detail < 1 ? 130 : 220); d.deleteAttribute('uv');
  // outward faces: profile runs clockwise, so flip to face out
  k.add(d, S.concrete);
  // expansion joints and barrier reflectors
  for (let i = 0; i < 72; i++) {
    const s = (i / 72) * road.L;
    for (const o of [-0.1865, 0.1865]) { road.point(s, o, 0.026, v); k.box(0.005, 0.007, 0.005, i % 2 ? S.marker : S.tape, v.x, v.y, v.z); }
  }
  // piers. Near the crossing, a portal straddles the lower road instead.
  const pier = (a) => {
    road.at(a, v); const y = v.y - 0.075, r = R0 + DR * Math.cos(a / 2), ang = a;
    if (y - BASE_Y < 0.05) return;
    const x = Math.sin(ang), z = Math.cos(ang);
    k.rbox(0.05, 0.03, 0.27, 0.008, S.concrete2, x * r, y - 0.012, z * r, 0, ang, 0, 1);
    k.cyl(0.03, 0.034, y - BASE_Y, 16, S.concrete2, x * r, (y + BASE_Y) / 2, z * r);
    k.cyl(0.05, 0.055, 0.02, 16, S.concrete2, x * r, BASE_Y + 0.01, z * r);
  };
  for (const a of [-1.75, -1.2, -0.6, 0, 0.6, 1.2, 1.75]) { pier(a + (a < 0 ? TAU * 2 : 0)); pier(a + TAU); }
  for (const b of [-0.5, 0.5]) {
    const a = Math.PI + b; road.at(a, v); const y = v.y - 0.08, r = R0 - DR * Math.cos(a / 2 + 0) * -1;
    const low = R0 - DR * Math.cos(a / 2), x = Math.sin(a), z = Math.cos(a);
    k.rbox(0.06, 0.045, 0.6, 0.008, S.concrete2, x * (low * 0.5 + r * 0.5), y - 0.02, z * (low * 0.5 + r * 0.5), 0, a, 0, 1);
    for (const c of [low - 0.255, low + 0.255]) {
      k.rbox(0.05, y - BASE_Y, 0.05, 0.008, S.concrete2, x * c, (y + BASE_Y) / 2, z * c, 0, a, 0, 1);
    }
  }
  // sodium lamps on the outside barrier
  for (const s of lampS) {
    const f = road.frame(s), P = new THREE.Vector3(f[0], f[1], f[2]), Sd = new THREE.Vector3(f[6], 0, f[8]).normalize();
    const base = P.clone().addScaledVector(Sd, 0.2); base.y += 0.03;
    const ry = Math.atan2(Sd.x, Sd.z), H = 0.27;
    k.cyl(0.0035, 0.006, H, 6, S.steel, base.x, base.y + H / 2, base.z);
    const elbow = base.clone().setY(base.y + H), tip = elbow.clone().addScaledVector(Sd, -0.1).setY(elbow.y + 0.018);
    k.limb(elbow.toArray(), tip.toArray(), 0.0035, 0.0028, S.steel, 6);
    k.rbox(0.02, 0.009, 0.045, 0.004, S.gun, tip.x, tip.y + 0.002, tip.z, 0, ry, 0, 1);
    k.box(0.014, 0.003, 0.034, S.lamp, tip.x, tip.y - 0.004, tip.z, 0, ry, 0);
  }
  // the bot's podium
  k.cyl(0.24, 0.3, 0.3, 48, S.base, 0, BASE_Y + 0.15, 0);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; k.box(0.03, 0.27, 0.02, S.gun, Math.sin(a) * 0.272, BASE_Y + 0.15, Math.cos(a) * 0.272, -0.2, a, 0); }
  k.torus(0.248, 0.008, S.led, 0, 0.385, 0, Math.PI / 2, 0, 0, 64);
  // hazard-striped drum on top
  const drum = new THREE.CylinderGeometry(0.29, 0.29, 0.055, 96, 1, true);
  k.add(drum, (x, y, z) => ((Math.round((Math.atan2(x, z) / TAU) * 96) + 96) % 8 < 4 ? S.shell : S.dark), 0, 0.42, 0);
  k.cyl(0.285, 0.29, 0.008, 64, S.steel, 0, 0.4515, 0);
  k.cyl(0.25, 0.25, 0.004, 64, S.rubber, 0, 0.457, 0);
  k.cyl(0.29, 0.28, 0.006, 64, S.steel, 0, 0.39, 0);
  return k;
}

// Speed-limit sign and "your speed" board on a cantilever over the outer road.
function buildSigns(road, k) {
  const a = 0.62, ang = a, r = R0 + DR * Math.cos(a / 2) + 0.225, v = new THREE.Vector3(); road.at(a, v);
  const top = v.y + 0.42, x = Math.sin(ang), z = Math.cos(ang);
  k.cyl(0.012, 0.016, top - BASE_Y, 14, S.steel, x * r, (top + BASE_Y) / 2, z * r);
  k.cyl(0.035, 0.04, 0.015, 14, S.concrete2, x * r, BASE_Y + 0.008, z * r);
  const A = [x * r, top - 0.03, z * r], B = [x * (r - 0.4), top - 0.03, z * (r - 0.4)];
  k.limb(A, B, 0.009, 0.007, S.steel, 10);
  k.limb([A[0], A[1] - 0.12, A[2]], [B[0], B[1] - 0.12, B[2]], 0.009, 0.007, S.steel, 10);
  const g = new THREE.Group(); g.position.set(x * (r - 0.21), top - 0.09, z * (r - 0.21)); g.rotation.y = ang - Math.PI / 2;
  const box = (cx, w, h, st) => { const o = new THREE.Vector3(cx, 0, -0.004).applyEuler(g.rotation).add(g.position); k.rbox(w, h, 0.016, 0.007, st, o.x, o.y, o.z, 0, g.rotation.y, 0); };
  box(-0.105, 0.17, 0.215, S.tape); box(0.09, 0.2, 0.215, S.dark);
  const tex = canvasTexture(1024, 512, (c) => {
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#F4F3EE'; c.fillRect(0, 0, 400, 512);
    c.strokeStyle = '#111'; c.lineWidth = 10; c.beginPath(); c.roundRect(16, 16, 368, 480, 26); c.stroke();
    c.fillStyle = '#111'; c.font = '800 78px Arial, Helvetica, sans-serif'; c.fillText('SPEED', 200, 86); c.fillText('LIMIT', 200, 166);
    c.font = '800 260px Arial, Helvetica, sans-serif'; c.fillText(String(LIMIT), 200, 352);
    for (const [ox, n, col] of [[400, '--', '#C8FF1A'], [712, String(CAUGHT), '#FF3A1E']]) {
      c.fillStyle = '#050505'; c.fillRect(ox, 0, 312, 512);
      c.fillStyle = '#E9E7E0'; c.font = '700 50px Arial, Helvetica, sans-serif'; c.fillText('YOUR SPEED', ox + 156, 74, 280);
      c.fillStyle = col; c.font = '800 240px Arial, Helvetica, sans-serif'; c.fillText(n, ox + 156, 300);
      c.fillStyle = '#050505'; for (let i = 0; i < 312; i += 8) c.fillRect(ox + i, 130, 2.2, 382); for (let j = 130; j < 512; j += 8) c.fillRect(ox, j, 312, 2.2);
    }
  });
  const face = (u0, u1, w, h, cx, glow) => {
    const geo = new THREE.PlaneGeometry(w, h), uv = geo.attributes.uv; for (let i = 0; i < 4; i++) uv.setX(i, lerp(u0, u1, uv.getX(i)));
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: glow, roughness: 0.45 }));
    m.position.set(cx, 0, 0.0055); m.userData.noShadow = true; g.add(m); return m;
  };
  face(0, 400 / 1024, 0.156, 0.2, -0.105, 0.28);
  const calm = face(400 / 1024, 712 / 1024, 0.186, 0.2, 0.09, 0.9), over = face(712 / 1024, 1, 0.186, 0.2, 0.09, 2.4);
  over.visible = false;
  return { group: g, set(on) { calm.visible = !on; over.visible = on; } };
}

// -------------------------------------------------------------------- trucks
function tractorGeo() { // 0.115 long, faces +z, centred
  const k = new Sculpt();
  const wheel = (x, z) => { k.cyl(0.0125, 0.0125, 0.011, 10, S.tyre, x, 0.0125, z, 0, 0, Math.PI / 2); k.cyl(0.0065, 0.0065, 0.0115, 6, S.chrome, x, 0.0125, z, 0, 0, Math.PI / 2); };
  for (const s of [-1, 1]) { wheel(s * 0.03, 0.036); wheel(s * 0.03, -0.03); wheel(s * 0.03, -0.057); }
  k.box(0.03, 0.008, 0.125, S.dark, 0, 0.02, -0.005);
  k.rbox(0.05, 0.034, 0.05, 0.008, S.paint, 0, 0.04, 0.036, 0.06, 0, 0, 1);               // hood
  for (const s of [-1, 1]) k.rbox(0.013, 0.02, 0.036, 0.006, S.paint, s * 0.0295, 0.029, 0.037, 0, 0, 0, 1); // fenders
  k.rbox(0.066, 0.058, 0.05, 0.008, S.paint, 0, 0.054, -0.008, 0, 0, 0, 1);                   // cab and sleeper
  k.rbox(0.06, 0.03, 0.04, 0.012, S.paint, 0, 0.09, -0.014, -0.22, 0, 0, 1);               // roof fairing
  k.box(0.057, 0.022, 0.006, S.glass, 0, 0.069, 0.0165, -0.12);  // windscreen
  for (const s of [-1, 1]) {
    k.box(0.003, 0.018, 0.018, S.glass, s * 0.0326, 0.068, 0.002);
    k.cyl(0.0028, 0.0028, 0.06, 6, S.chrome, s * 0.032, 0.075, -0.037);           // stacks
    k.cyl(0.009, 0.009, 0.028, 8, S.chrome, s * 0.029, 0.02, -0.006, Math.PI / 2); // tanks
    k.box(0.011, 0.008, 0.005, S.head, s * 0.0215, 0.035, 0.0615);
    k.box(0.004, 0.013, 0.004, S.chrome, s * 0.04, 0.066, 0.016); // mirrors
    k.box(0.004, 0.002, 0.003, S.marker, s * 0.02, 0.1045, 0.001); k.box(0.004, 0.002, 0.003, S.marker, s * 0.008, 0.1055, 0.001);
  }
  k.box(0.028, 0.026, 0.004, S.chrome, 0, 0.038, 0.0615);      // grille
  for (let i = 0; i < 4; i++) k.box(0.024, 0.002, 0.002, S.dark, 0, 0.03 + i * 0.0055, 0.0637);
  k.rbox(0.066, 0.011, 0.008, 0.003, S.chrome, 0, 0.0175, 0.063, 0, 0, 0, 1);      // bumper
  return k.build();
}
function trailerGeo() { // 0.225 long, centred
  const k = new Sculpt();
  k.rbox(0.07, 0.078, 0.225, 0.0045, S.paint, 0, 0.066, 0, 0, 0, 0, 1);
  k.box(0.05, 0.007, 0.21, S.dark, 0, 0.024, 0);
  for (const s of [-1, 1]) {
    for (const z of [-0.062, -0.089]) { k.cyl(0.0125, 0.0125, 0.012, 10, S.tyre, s * 0.028, 0.0125, z, 0, 0, Math.PI / 2); k.cyl(0.0065, 0.0065, 0.0125, 6, S.steel, s * 0.028, 0.0125, z, 0, 0, Math.PI / 2); }
    for (let i = 0; i < 8; i++) k.box(0.0012, 0.07, 0.0022, S.paint, s * 0.0354, 0.067, -0.098 + i * 0.028);
    for (let i = 0; i < 7; i++) k.box(0.0014, 0.0035, 0.014, i % 2 ? S.tail : S.tape, s * 0.0354, 0.0305, -0.1 + i * 0.033);
    k.box(0.002, 0.014, 0.075, S.gun, s * 0.032, 0.017, 0.005);                    // side skirt
    k.box(0.005, 0.02, 0.005, S.steel, s * 0.02, 0.013, 0.062);
    k.box(0.012, 0.006, 0.003, S.tail, s * 0.024, 0.025, -0.1135);
    k.box(0.0016, 0.066, 0.002, S.steel, s * 0.006, 0.066, -0.1135); k.box(0.0016, 0.066, 0.002, S.steel, s * 0.018, 0.066, -0.1135);
  }
  for (let i = -1; i < 2; i++) k.box(0.004, 0.002, 0.002, S.tail, i * 0.008, 0.102, -0.1132);
  k.box(0.0012, 0.072, 0.0012, S.dark, 0, 0.066, -0.1132);
  k.box(0.05, 0.03, 0.012, S.gun, 0, 0.082, 0.117);            // reefer unit
  k.box(0.03, 0.012, 0.001, S.steel, 0, 0.084, 0.1235);
  return k.build();
}

// ----------------------------------------------------------------------- bot
// Rounded-box solid |x/a|^n + |y/b|^n + |z/c|^n = 1.
function squircle(a, b, c, n, seg) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7)); g.deleteAttribute('uv');
  const p = g.attributes.position, N = g.attributes.normal, v = new THREE.Vector3(), sg = Math.sign;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = Math.pow(Math.abs(v.x / a) ** n + Math.abs(v.y / b) ** n + Math.abs(v.z / c) ** n, -1 / n); v.multiplyScalar(k);
    p.setXYZ(i, v.x, v.y, v.z);
    v.set(sg(v.x) * Math.abs(v.x / a) ** (n - 1) / a, sg(v.y) * Math.abs(v.y / b) ** (n - 1) / b, sg(v.z) * Math.abs(v.z / c) ** (n - 1) / c).normalize();
    N.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}
const HEAD = { a: 0.285, b: 0.2, c: 0.225, n: 3.6 };
const faceZ = (x, y) => HEAD.c * Math.pow(Math.max(0.02, 1 - Math.abs(x / HEAD.a) ** HEAD.n - Math.abs(y / HEAD.b) ** HEAD.n), 1 / HEAD.n);
// Patch of the head's front, w x h with superelliptic corners, lifted off it.
function facePatch(w, h, lift, inner = 0, rings = 10, seg = 72) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j <= seg; j++) {
    const t = lerp(inner, 1, i / rings), a = (j / seg) * TAU, c = Math.cos(a), s = Math.sin(a), k = Math.pow(Math.abs(c) ** 4.5 + Math.abs(s) ** 4.5, -1 / 4.5);
    const x = (c * k * t * w) / 2, y = (s * k * t * h) / 2;
    pos.push(x, y, faceZ(x, y) + (typeof lift === 'function' ? lift(t) : lift)); uv.push(x / w + 0.5, y / h + 0.5);
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Thin band round the head at depth z.
function headSeam(z, w) {
  const pos = [], idx = [], seg = 96;
  for (let j = 0; j <= seg; j++) for (const zz of [z - w / 2, z + w / 2]) {
    const a = (j / seg) * TAU, c = Math.cos(a), t = Math.sin(a), n = HEAD.n, k = Math.pow((Math.abs(c) ** n + Math.abs(t) ** n) / (1 - Math.abs(zz / HEAD.c) ** n), -1 / n) + 0.008;
    pos.push(c * k * HEAD.a, t * k * HEAD.b, zz);
  }
  for (let j = 0; j < seg; j++) { const a = j * 2; idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Stack of superelliptic rings [y, halfWidth, halfDepth].
function loft(rings, seg = 48, n = 2.8) {
  const pos = [], idx = [];
  for (const [y, w, d] of rings) for (let j = 0; j < seg; j++) {
    const a = (j / seg) * TAU, c = Math.cos(a), s = Math.sin(a), k = Math.pow(Math.abs(c) ** n + Math.abs(s) ** n, -1 / n);
    pos.push(c * k * w, y, s * k * d);
  }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + ((j + 1) % seg); idx.push(a, a + seg, b, b, a + seg, b + seg);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

const MW = 46, MH = 28; // visor LED matrix
const FONT = ['01110100011000110001100011000101110', '00100011000010000100001000010001110', '01110100010000100010001000100011111', '11111000100010000010000011000101110', '00010001100101010010111110001000010', '11111100001111000001000011000101110', '00110010001000011110100011000101110', '11111000010001000100010000100001000', '01110100011000101110100011000101110', '01110100011000101111000010001001100'];

function buildVisor() {
  const data = new Uint8Array(MW * MH * 4), tex = new THREE.DataTexture(data, MW, MH);
  tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = tex.minFilter = THREE.NearestFilter;
  const mat = new THREE.MeshPhysicalMaterial({ color: 0x050607, roughness: 0.12, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 2.1 });
  mat.customProgramCacheKey = () => 'ugl-visor';
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec2 cell=vEmissiveMapUv*vec2(${MW}.,${MH}.); float fw=max(fwidth(cell.x),fwidth(cell.y));
      float dotm=smoothstep(.47,.33,length(fract(cell)-.5));
      totalEmissiveRadiance *= mix(dotm,.5,smoothstep(.35,.8,fw));
      totalEmissiveRadiance += vec3(.004,.006,.003)*dotm;`);
  };
  let last = '';
  const set = (x, y, r, g, b) => { if (x < 0 || y < 0 || x >= MW || y >= MH) return; const i = ((MH - 1 - y) * MW + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; };
  // mode: 'eyes' | 'happy' | number
  const draw = (mode, gx, gy, open, col) => {
    gx = Math.round(gx); gy = Math.round(gy); const oh = Math.max(1, Math.round(open * 13));
    const sig = mode + ',' + gx + ',' + gy + ',' + oh + ',' + col; if (sig === last) return; last = sig;
    data.fill(0); const r = (col >> 16) & 255, g = (col >> 8) & 255, b = col & 255;
    if (typeof mode === 'number') {
      const t = String(mode).padStart(2, '0');
      for (let d = 0; d < 2; d++) { const f = FONT[+t[d]]; for (let i = 0; i < 35; i++) if (f[i] === '1') for (let a = 0; a < 9; a++) set(6 + d * 18 + (i % 5) * 3 + (a % 3), 4 + ((i / 5) | 0) * 3 + ((a / 3) | 0), r, g, b); }
    } else for (const cx of [13, 32]) for (let y = -8; y <= 8; y++) for (let x = -5; x <= 5; x++) {
      if (mode === 'happy') { const q = y + 3 - (x * x) * 0.2; if (q >= -2.6 && q <= 1.6) set(cx + x, 13 + y, r, g, b); }
      else if (Math.abs(y) * 2 <= oh && !(Math.abs(x) === 5 && Math.abs(y) * 2 > oh - 3 && oh > 3)) set(cx + x + gx, 13 + y + gy, r, g, b);
    }
    tex.needsUpdate = true;
  };
  return { mesh: new THREE.Mesh(facePatch(0.47, 0.29, 0.006), mat), draw };
}

function torsoGeo() {
  const k = new Sculpt();
  const y0 = 0.8;
  const R = [[0.755, 0.0, 0.0], [0.755, 0.1, 0.08], [0.775, 0.125, 0.1], [y0, 0.14, 0.108], [y0 + 0.0005, 0.156, 0.122], [0.812, 0.1585, 0.1235], [0.835, 0.163, 0.127], [0.835, 0.1645, 0.1285], [0.868, 0.168, 0.131], [0.868, 0.1665, 0.1295], [0.915, 0.174, 0.134], [0.915, 0.1755, 0.1355], [0.948, 0.179, 0.137], [0.948, 0.1775, 0.1355], [1.0, 0.182, 0.136], [1.045, 0.178, 0.128], [1.08, 0.158, 0.11], [1.096, 0.132, 0.094], [1.103, 0.118, 0.086], [1.108, 0.1, 0.075], [1.109, 0.085, 0.066], [1.13, 0.075, 0.06], [1.13, 0, 0]];
  k.add(loft(R, 72), (x, y, z, i) => {
    const across = Math.abs(Math.cos((((i >> 1) % 72) + 0.5) / 72 * TAU)); // which way round this face looks
    if (y < y0 || y > 1.1082) return S.gun;
    if ((y > 0.8345 && y < 0.8685) || (y > 0.9145 && y < 0.9485)) return S.tape;
    if (across > 0.42 && across < 0.575) return S.tape;
    if (y < 0.812 || y > 1.096) return S.trim;
    return S.vest;
  });
  // radio, badge and back pack
  k.rbox(0.045, 0.06, 0.02, 0.006, S.dark, 0.05, 1.0, 0.134); k.box(0.028, 0.02, 0.002, S.led, 0.05, 1.012, 0.1448); k.cyl(0.003, 0.003, 0.06, 6, S.dark, 0.066, 1.05, 0.13);
  k.rbox(0.034, 0.04, 0.008, 0.004, S.chrome, -0.05, 1.0, 0.14); k.cyl(0.01, 0.01, 0.004, 12, S.trim, -0.05, 1.002, 0.145, Math.PI / 2);
  k.rbox(0.2, 0.2, 0.07, 0.02, S.gun, 0, 0.95, -0.15); for (let i = 0; i < 5; i++) k.rbox(0.13, 0.008, 0.01, 0.003, S.dark, 0, 0.9 + i * 0.02, -0.186, 0, 0, 0, 1);
  k.box(0.06, 0.008, 0.004, S.led, 0, 1.02, -0.186);
  for (const s of [-1, 1]) { k.ball(0.056, S.gun, s * 0.196, 1.03, 0); k.torus(0.05, 0.008, S.trim, s * 0.18, 1.03, 0, 0, Math.PI / 2, 0, 28); }
  k.cyl(0.05, 0.05, 0.05, 24, S.dark, 0, 1.135, 0); for (let i = 0; i < 3; i++) k.torus(0.05, 0.005, S.rubber, 0, 1.12 + i * 0.013, 0, Math.PI / 2, 0, 0, 24);
  return k.build();
}
function legs(k) {
  for (const s of [-1, 1]) {
    k.rbox(0.12, 0.05, 0.19, 0.022, S.dark, s * 0.085, 0.485, 0.025, 0, s * 0.12, 0, 3);
    k.rbox(0.125, 0.012, 0.195, 0.005, S.trim, s * 0.085, 0.466, 0.025, 0, s * 0.12, 0, 1);
    k.limb([s * 0.082, 0.5, 0], [s * 0.076, 0.635, 0], 0.047, 0.042, S.gun, 20);
    k.limb([s * 0.082, 0.545, 0], [s * 0.081, 0.562, 0], 0.0485, 0.0482, S.tape, 20);
    k.ball(0.043, S.steel, s * 0.076, 0.64, 0.004);
    k.limb([s * 0.076, 0.645, 0], [s * 0.068, 0.765, 0], 0.042, 0.052, S.gun, 20);
    k.limb([s * 0.072, 0.69, 0], [s * 0.071, 0.71, 0], 0.048, 0.049, S.tape, 20);
  }
  k.rbox(0.23, 0.05, 0.16, 0.022, S.dark, 0, 0.758, 0, 0, 0, 0, 3);
}
const SHOULDER_Y = 1.03, SH_X = 0.2;
function hand(k, x, y, z) { k.rbox(0.05, 0.05, 0.055, 0.018, S.dark, x, y, z, 0, 0, 0, 3); }
function armRGeo() { // origin at the right shoulder; holds the radar gun
  const k = new Sculpt(), e = [-0.075, -0.15, 0.05], h = [-0.02, -0.095, 0.2];
  k.limb([0, 0, 0], e, 0.043, 0.036, S.gun); k.limb([-0.025, -0.05, 0.017], [-0.036, -0.072, 0.024], 0.0445, 0.043, S.tape);
  k.ball(0.039, S.steel, ...e); k.limb(e, h, 0.036, 0.028, S.gun); hand(k, ...h);
  const y = h[1] + 0.075, x = h[0], z = h[2];
  k.rbox(0.03, 0.09, 0.036, 0.01, S.rubber, x, y - 0.06, z + 0.004, 0.2, 0, 0);       // grip
  k.rbox(0.058, 0.07, 0.13, 0.016, S.shell, x, y + 0.01, z + 0.02, 0, 0, 0, 3);       // body
  k.rbox(0.06, 0.012, 0.132, 0.004, S.dark, x, y - 0.012, z + 0.02);
  k.cyl(0.05, 0.036, 0.085, 28, S.dark, x, y + 0.008, z + 0.125, Math.PI / 2);        // horn
  k.torus(0.05, 0.006, S.steel, x, y + 0.008, z + 0.167, 0, 0, 0, 32);
  k.cyl(0.043, 0.043, 0.004, 28, S.led, x, y + 0.008, z + 0.164, Math.PI / 2);
  k.torus(0.026, 0.004, S.dark, x, y + 0.008, z + 0.167, 0, 0, 0, 24); k.ball(0.011, S.dark, x, y + 0.008, z + 0.166, 12);
  k.rbox(0.045, 0.045, 0.006, 0.003, S.dark, x, y + 0.012, z - 0.045); k.box(0.034, 0.028, 0.002, S.led, x, y + 0.014, z - 0.0485);
  k.rbox(0.02, 0.014, 0.06, 0.005, S.dark, x, y + 0.05, z + 0.02);                    // sight
  return k.build();
}
const MUZZLE = [-0.02, -0.012, 0.37];
function armLGeo() { // left arm, raised, holding the paper plane
  const k = new Sculpt(), e = [0.115, -0.075, 0.03], h = [0.19, 0.08, 0.09];
  k.limb([0, 0, 0], e, 0.043, 0.036, S.gun); k.limb([0.05, -0.033, 0.013], [0.071, -0.046, 0.0185], 0.0425, 0.041, S.tape);
  k.ball(0.039, S.steel, ...e); k.limb(e, h, 0.036, 0.028, S.gun); hand(k, ...h);
  for (const s of [-1, 1]) k.rbox(0.014, 0.05, 0.016, 0.006, S.dark, h[0] + s * 0.011, h[1] + 0.042, h[2] + 0.008, 0, 0, s * -0.12);
  return k.build();
}
const PLANE_AT = [0.19, 0.175, 0.105];

function headGeo() {
  const k = new Sculpt();
  k.add(squircle(HEAD.a, HEAD.b, HEAD.c, HEAD.n, segs(56)), S.shell);
  k.add(headSeam(-0.055, 0.0045), S.dark); k.add(headSeam(-0.13, 0.02), S.dark);
  k.add(facePatch(0.515, 0.335, (t) => lerp(0.012, -0.012, smooth((t - 0.92) / 0.08)), 0.88, 6), S.dark);   // bezel
  k.torus(0.05, 0.004, S.dark, 0, 0.199, -0.0, Math.PI / 2, 0, 0, 28);
  for (const s of [-1, 1]) {
    k.cyl(0.085, 0.092, 0.04, 40, S.dark, s * 0.292, 0, -0.01, 0, 0, s * -Math.PI / 2); k.torus(0.07, 0.006, S.led, s * 0.313, 0, -0.01, 0, Math.PI / 2, 0, 44);
    k.cyl(0.05, 0.05, 0.02, 32, S.steel, s * 0.308, 0, -0.01, 0, 0, Math.PI / 2); k.cyl(0.032, 0.032, 0.026, 6, S.trim, s * 0.309, 0, -0.01, 0, 0, Math.PI / 2);
    for (const [x, y] of [[0.262, 0.1], [0.262, -0.1]]) k.cyl(0.006, 0.006, 0.006, 8, S.steel, s * x * 0.98, y, faceZ(x, y) * 0.62, Math.PI / 2, s * 0.8, 0);
  }
  k.add(facePatch(0.3, 0.17, (t) => lerp(0.009, -0.004, smooth((t - 0.9) / 0.1)), 0.02, 6, 48), S.dark, 0, 0.01, 0, 0, Math.PI, 0); // back vent
  for (let i = 0; i < 5; i++) k.rbox(0.2, 0.009, 0.012, 0.004, S.gun, 0, 0.066 - i * 0.027, -HEAD.c - 0.008, 0, 0, 0, 1);
  k.box(0.05, 0.006, 0.004, S.led, 0, -0.057, -HEAD.c - 0.011);
  k.cyl(0.004, 0.006, 0.19, 8, S.steel, -0.312, 0.13, -0.05, -0.12, 0, 0.06); k.ball(0.013, S.led, -0.318, 0.228, -0.062, 12); // antenna
  k.cyl(0.062, 0.07, 0.022, 36, S.gun, 0, 0.206, 0); k.torus(0.06, 0.005, S.chrome, 0, 0.217, 0, Math.PI / 2, 0, 0, 36);
  k.cyl(0.022, 0.026, 0.05, 16, { c: SODIUM, r: 0.4, m: 0, e: -1.6, k: 0 }, 0, 0.24, 0);
  return k.build();
}

function planeGeo() { // paper dart, nose at +z, 0.27 long
  const L = 0.15, N = [0, 0.004, L], W = 0.105, t = -L * 0.85;
  const q = [N, [0.012, 0.016, t], [W, 0.026, t], N, [-W, 0.026, t], [-0.012, 0.016, t], N, [0, -0.045, t], [0.012, 0.016, t], N, [-0.012, 0.016, t], [0, -0.045, t]];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(q.flat(), 3));
  g.computeVertexNormals(); return g;
}

// ------------------------------------------------------------- alert message
const CARD_W = 0.98, CARD_H = 0.46;
function buildCard() {
  const g = new THREE.Group(), w = CARD_W / 2, h = CARD_H / 2, r = 0.07, s = new THREE.Shape();
  s.moveTo(-w + r, h); s.lineTo(w - r, h); s.quadraticCurveTo(w, h, w, h - r); s.lineTo(w, -h + r); s.quadraticCurveTo(w, -h, w - r, -h);
  s.lineTo(-0.02, -h); s.quadraticCurveTo(-0.07, -h - 0.02, -0.1, -h - 0.075); s.quadraticCurveTo(-0.115, -h - 0.03, -0.12, -h);
  s.lineTo(-w + r, -h); s.quadraticCurveTo(-w, -h, -w, -h + r); s.lineTo(-w, h - r); s.quadraticCurveTo(-w, h, -w + r, h);
  const eg = new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: true, bevelSize: 0.007, bevelThickness: 0.007, bevelSegments: 3, curveSegments: 10 });
  eg.translate(0, 0, -0.022);
  const body = new THREE.MeshPhysicalMaterial({ color: 0x14202b, roughness: 0.55, metalness: 0.1, clearcoat: 0.25, clearcoatRoughness: 0.35, emissive: 0x0d1822, emissiveIntensity: 0.6 });
  const tex = canvasTexture(1024, 480, (c, W, H) => {
    c.clearRect(0, 0, W, H); c.textBaseline = 'middle';
    const F = 'Geist, "Helvetica Neue", Arial, sans-serif';
    // avatar: the bot itself
    c.fillStyle = LIME; c.beginPath(); c.arc(112, 116, 62, 0, TAU); c.fill();
    c.fillStyle = '#0B0D10'; c.beginPath(); c.roundRect(70, 86, 84, 58, 20); c.fill();
    c.fillStyle = LIME; c.beginPath(); c.roundRect(88, 100, 14, 30, 6); c.roundRect(122, 100, 14, 30, 6); c.fill();
    c.fillStyle = LIME; c.font = `600 46px ${F}`; c.fillText('Fleet Safety Bot', 204, 88);
    c.fillStyle = '#8FA3B5'; c.font = `400 36px ${F}`; c.fillText('just now', 204, 144);
    // warning triangle
    c.fillStyle = '#FF3A1E'; c.beginPath(); c.moveTo(904, 58); c.lineTo(968, 168); c.lineTo(840, 168); c.closePath(); c.lineJoin = 'round'; c.lineWidth = 16; c.strokeStyle = '#FF3A1E'; c.stroke(); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.roundRect(897, 88, 14, 44, 6); c.fill(); c.beginPath(); c.arc(904, 150, 8, 0, TAU); c.fill();
    c.fillStyle = '#FFFFFF'; c.font = `700 104px ${F}`; c.fillText(`${CAUGHT} mph`, 50, 262);
    const x = 50 + c.measureText(`${CAUGHT} mph`).width + 34;
    c.fillStyle = '#FF6A4F'; c.font = `600 50px ${F}`; c.fillText(`in a ${LIMIT} zone`, x, 272);
    c.fillStyle = 'rgba(120,190,255,.16)'; c.beginPath(); c.roundRect(44, 350, 936, 92, 26); c.fill();
    c.fillStyle = '#7CC4FF'; c.font = `600 46px ${F}`; c.textAlign = 'center'; c.fillText('Open truck on the map  \u2197', 512, 398);
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W * 0.98, CARD_H * 0.98), new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false }));
  face.position.z = 0.0085; face.renderOrder = 6;
  const main = new THREE.Mesh(eg, body); g.add(main, face);
  // older alerts, stacked behind
  const old = [1, 2].map((i) => { const m = new THREE.Mesh(eg, body); m.scale.setScalar(1 - i * 0.09); m.position.set(0, i * 0.045, -i * 0.075); m.userData.noShadow = true; g.add(m); return m; });
  return { group: g, old };
}

// ===================================================================== piece
export function createObject(theme, { quality = 'high' } = {}) {
  const low = quality === 'low'; detail = low ? 0.6 : 1;
  const U = {
    t: { value: 0 }, alert: { value: 0 }, heat: { value: 0 }, head: { value: 0 }, wake: { value: 0 },
    sweep: { value: 0 }, scan: { value: 0 }, hotCol: { value: new THREE.Color(HOT) },
  };
  const group = new THREE.Group(); group.name = 'ugl';
  const mat = skin(U), fleetMat = skin(U, true);
  const quiet = (o) => { o.userData.noShadow = true; o.castShadow = false; return o; };
  const part = (geo, parent, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };

  // ---- road and scenery
  const road = makeRoad(), LAMPS = 22;
  const lampS = Array.from({ length: LAMPS }, (_, i) => (i / LAMPS) * road.L);
  const st = buildStatic(road, lampS); legs(st);
  const signs = buildSigns(road, st);
  const fixed = part(st.build(), group);
  group.add(signs.group);
  group.add(quiet(new THREE.Mesh(road.sweep([[-HALF, 0], [-0.06, 0], [0.06, 0], [HALF, 0]].reverse(), low ? 200 : 300), asphalt(U, road.L, LAMPS))));
  const ground = quiet(buildGround(U)); ground.position.y = BASE_Y; group.add(ground);
  group.add(quiet(buildTicks(U)));

  // haze under each lamp
  const haze = new THREE.InstancedMesh((() => {
    const g = new THREE.CylinderGeometry(0.006, 0.12, 0.27, low ? 10 : 18, 4, true); g.translate(0, -0.135, 0);
    const p = g.attributes.position, c = new Float32Array(p.count * 3), col = new THREE.Color(SODIUM);
    for (let i = 0; i < p.count; i++) { const v = Math.pow(Math.max(0, 1 + p.getY(i) / 0.27), 2.2) * 0.13; c[i * 3] = col.r * v; c[i * 3 + 1] = col.g * v; c[i * 3 + 2] = col.b * v; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
  })(), glowMat(), LAMPS);
  { const v = new THREE.Vector3(), m = new THREE.Matrix4();
    lampS.forEach((s, i) => { const f = road.frame(s); v.set(f[6], 0, f[8]).normalize(); m.makeTranslation(f[0] + v.x * 0.1, f[1] + 0.31, f[2] + v.z * 0.1); haze.setMatrixAt(i, m); }); }
  quiet(haze); haze.renderOrder = 3; group.add(haze);

  // ---- fleet
  const rand = rng(7), n0 = low ? 11 : 17, n1 = low ? 7 : 12, COUNT = n0 + n1 + 1, HERO = COUNT - 1;
  const V = [0.235, 0.31];
  const trucks = [];
  for (let i = 0; i < n0; i++) trucks.push({ lane: 0, s: ((i + (rand() - 0.5) * 0.25) / n0) * road.L });
  for (let i = 0; i < n1; i++) trucks.push({ lane: 1, s: ((i + (rand() - 0.5) * 0.4) / n1) * road.L });
  trucks.push({ lane: 2, s: 0.2 });
  const inst = (geo, m) => { const o = new THREE.InstancedMesh(geo, m, COUNT); o.frustumCulled = false; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); return o; };
  const tractors = inst(tractorGeo(), fleetMat), trailers = inst(trailerGeo(), fleetMat);
  const CABS = ['#C9CDD2', '#1D3F8F', '#2B313B', '#E8E6E0', '#20242B', '#0F5C5A', '#7F8790'], BOXES = ['#D6D5D0', '#C4C9CD', '#DEDDD8', '#9BA3AA', '#2C4A86', '#CFCEC8', '#2F6664'];
  const tint = (o, list, hero) => {
    const a = new Float32Array(COUNT * 4), c = new THREE.Color();
    for (let i = 0; i < COUNT; i++) { c.set(i === HERO ? hero : list[(rand() * list.length) | 0]); c.toArray(a, i * 4); }
    const at = new THREE.InstancedBufferAttribute(a, 4); at.setUsage(THREE.DynamicDrawUsage); o.geometry.setAttribute('aTint', at); return at;
  };
  const tintA = tint(tractors, CABS, '#FF2A08'), tintB = tint(trailers, BOXES, '#FF3A10');
  group.add(tractors, trailers);
  // light thrown on the road; shares the trucks' matrices
  const beams = inst(pool(0.2, 0.42, 6, 8, 0.27, '#FFD9A0', (x, z) => { const d = (z - 0.06) / 0.42, w = 0.028 + d * 0.06; return d < 0 ? 0 : Math.exp(-((Math.abs(x) - 0.02) ** 2) / (w * w)) * Math.pow(1 - d, 2) * 0.42 * smooth(d * 8); }), glowMat());
  const tails = inst(pool(0.16, 0.22, 6, 5, -0.2, '#FF1C08', (x, z) => { const d = (-z - 0.1) / 0.2, w = 0.03 + d * 0.03; return Math.exp(-((Math.abs(x) - 0.022) ** 2) / (w * w)) * Math.pow(clamp01(1 - d), 2) * 0.5; }), glowMat());
  beams.instanceMatrix = tractors.instanceMatrix; tails.instanceMatrix = trailers.instanceMatrix;
  for (const o of [beams, tails]) { quiet(o); o.position.y = 0.003; o.renderOrder = 2; group.add(o); }

  // ---- bot
  const torso = new THREE.Group(), head = new THREE.Group(); group.add(torso); torso.add(head);
  part(torsoGeo(), torso);
  const armR = part(armRGeo(), torso, -SH_X, SHOULDER_Y, 0), armL = part(armLGeo(), torso, SH_X, SHOULDER_Y, 0);
  head.position.set(0, 1.335, 0.01);
  part(headGeo(), head);
  const visor = buildVisor(); head.add(quiet(visor.mesh));
  const dome = quiet(new THREE.Mesh(new THREE.SphereGeometry(0.056, 28, 12, 0, TAU, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.42, roughness: 0.08, clearcoat: 1, emissive: 0xff5a10, emissiveIntensity: 0.25, depthWrite: false })));
  dome.position.y = 0.217; dome.scale.y = 1.35; dome.renderOrder = 4; head.add(dome);
  // spinning beacon light
  const flare = quiet(new THREE.Mesh((() => {
    const a = new THREE.ConeGeometry(0.15, 0.75, 20, 6, true); a.translate(0, -0.375, 0); a.rotateZ(Math.PI / 2);
    const p = a.attributes.position, two = new Float32Array(p.count * 6), c = new Float32Array(p.count * 6), idx = [];
    for (let s = 0; s < 2; s++) for (let i = 0; i < p.count; i++) {
      const o = (s * p.count + i) * 3, x = p.getX(i), v = Math.pow(1 - Math.min(1, Math.abs(x) / 0.75), 2) * 0.5;
      two[o] = s ? -x : x; two[o + 1] = p.getY(i); two[o + 2] = p.getZ(i); c[o] = v; c[o + 1] = v * 0.12; c[o + 2] = v * 0.03;
    }
    for (let s = 0; s < 2; s++) for (const i of a.index.array) idx.push(i + s * p.count);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(two, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setIndex(idx); a.dispose(); return g;
  })(), glowMat()));
  flare.position.y = 0.25; flare.renderOrder = 5; head.add(flare);

  // ---- radar beam, lock brackets
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uT: U.t, uOn: { value: 0 } },
    vertexShader: 'varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP=position; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
    fragmentShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; uniform float uT,uOn;
      void main(){ float z=vP.z; float ring=pow(fract(z*7.-uT*2.6),5.); float edge=pow(1.-abs(dot(normalize(vN),vV)),1.5);
      float a=(.10+.5*ring+.25*edge)*mix(1.,.35,z)*uOn; gl_FragColor=vec4(vec3(.62,1.,.06)*a,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  const beam = quiet(new THREE.Mesh((() => { const g = new THREE.CylinderGeometry(1, 0.28, 1, 32, 1, true); g.translate(0, 0.5, 0); g.rotateX(Math.PI / 2); return g; })(), beamMat));
  beam.frustumCulled = false; beam.renderOrder = 5; group.add(beam);
  const lock = quiet(new THREE.Mesh((() => {
    const k = new Sculpt(), t = 0.005, l = 0.034, X = 0.056, Y = 0.075, Z = 0.2, c = { ...S.led, e: 3 };
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      k.box(l * 0.7, t, t, c, x * (X - l * 0.35), y * Y, z * Z); k.box(t, l * 0.8, t, c, x * X, y * (Y - l * 0.4), z * Z); k.box(t, t, l, c, x * X, y * Y, z * (Z - l / 2));
    }
    return k.build();
  })(), mat));
  lock.matrixAutoUpdate = false; lock.frustumCulled = false; group.add(lock);

  // ---- paper plane, its trail, the alert
  const paper = new THREE.Mesh(planeGeo(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, side: THREE.DoubleSide, flatShading: true, emissive: 0xffffff, emissiveIntensity: 0.12 }));
  group.add(paper);
  const TR = 40, trailPos = new Float32Array(TR * 6), trailCol = new Float32Array(TR * 6);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3).setUsage(THREE.DynamicDrawUsage));
  { const ix = []; for (let i = 0; i < TR - 1; i++) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } trailGeo.setIndex(ix); }
  const trail = quiet(new THREE.Mesh(trailGeo, glowMat())); trail.frustumCulled = false; trail.renderOrder = 5; group.add(trail);
  const card = buildCard(); card.group.position.y = 2.02; group.add(card.group);

  // the camera, as seen by the last frame, so the bot can look at the visitor
  const eye = new THREE.Vector3(0, 1.6, 5);
  let seen = false;
  fixed.onBeforeRender = (_r, _s, cam) => { eye.setFromMatrixPosition(cam.matrixWorld); seen = true; };

  // ---- motion
  const LOOP = 12, STAGE = 3.5, A = new THREE.Vector3(), B = new THREE.Vector3(), M = new THREE.Vector3(), from = new THREE.Vector3(0.4, 1.2, 0.1);
  const look = new THREE.Matrix4(), upY = new THREE.Vector3(0, 1, 0), local = new THREE.Vector3();
  let last = null, T = 0, story = -1, heroS = trucks[HERO].s, yaw = 0.15, hYaw = 0, hPitch = 0, sweep = 0, scan = 0, nudge = 0, launched = false, flight = { a: 0, r: 0.4 };
  const wrap = (a) => a - TAU * Math.round(a / TAU);
  const gate = (s, a, b, c, d) => span(s, a, b) * (1 - span(s, c, d));

  // Flight path: out of the hand, once round the bot, up to where the card opens.
  const fly = (u, out) => {
    const k = smooth(u), ang = flight.a + k * TAU * 1.1, r = lerp(flight.r, 0.12, k * k) + Math.sin(k * Math.PI) * 0.42;
    return out.set(Math.sin(ang) * r, lerp(from.y, 2.02, Math.pow(k, 1.3)), Math.cos(ang) * r);
  };

  function setMatrices() {
    const ma = tractors.instanceMatrix.array, mb = trailers.instanceMatrix.array;
    for (let i = 0; i < COUNT; i++) {
      const t = trucks[i], s = i === HERO ? heroS : t.s + V[t.lane] * T, o = LANE[t.lane];
      road.place(s, o, ma, i * 16); road.place(s - 0.142, o, mb, i * 16);
    }
    tractors.instanceMatrix.needsUpdate = trailers.instanceMatrix.needsUpdate = true;
  }

  function update(time, focus = 0, { dt, reducedMotion = false } = {}) {
    if (last === null) last = time;
    let d = dt ?? time - last; last = time; d = Math.min(0.1, Math.max(0, d));
    if (reducedMotion) { d = 0; T = 4; heroS = road.L * 0.97; story = focus > 0.02 ? 6 : -1; }
    T += d;
    // the story starts when the camera arrives and always finishes its loop
    if (!reducedMotion) {
      const before = story;
      if (story < 0) { if (focus > 0.55) story = 0; } else { story += d; if (story >= LOOP) story = focus > 0.55 ? story - LOOP : -1; }
      if (story >= 0 && (before < 0 || story < before)) { // time the catch to happen in front of the visitor
        const plan = 0.36 * STAGE + 0.79 * (STAGE - 1.7), mark = road.L * -0.035; let e = (mark - heroS - plan) % (road.L / 2); while (e < -0.8) e += road.L / 2;
        nudge = e;
      }
    }
    const s = story < 0 ? 0 : story, f = clamp01(focus);
    const boost = gate(s, 0.9, 2.5, 5.6, 7.0), alarm = gate(s, 2.2, 2.5, 7.4, 8.0) * f, track = gate(s, 1.9, 2.4, 5.3, 5.9);
    const lockOn = gate(s, 2.5, 2.9, 5.2, 5.6) * f, speed = Math.round(lerp(61, CAUGHT, boost));
    if (d > 0) heroS += d * lerp(0.36, 1.15, boost) + (story >= 0 ? nudge * (smooth(s / STAGE) - smooth((s - d) / STAGE)) : 0);

    U.t.value = T; U.wake.value = f; U.alert.value = alarm; U.heat.value = boost * lerp(0.3, 1, f); U.head.value = (((heroS - 0.25) % road.L) + road.L) % road.L;
    sweep += d * lerp(0.7, 1.5, f); scan += d * lerp(0.35, 1, f); U.sweep.value = sweep; U.scan.value = scan % 1;
    setMatrices();
    const heat = U.heat.value; if (tintA.array[HERO * 4 + 3] !== heat) { tintA.array[HERO * 4 + 3] = tintB.array[HERO * 4 + 3] = heat; tintA.needsUpdate = tintB.needsUpdate = true; }
    signs.set(alarm > 0.5);

    // aim: at the speeding truck when tracking, else at the visitor or the traffic
    road.point(heroS - 0.09, LANE[2], 0.055, A);
    local.copy(eye); if (seen) group.worldToLocal(local);
    const camYaw = Math.atan2(local.x, local.z), dist = Math.hypot(A.x, A.z), aimYaw = Math.atan2(A.x, A.z) + Math.asin(Math.min(0.9, 0.22 / dist));
    const scanYaw = Math.sin(T * 0.35) * 0.55, restYaw = scanYaw + wrap(camYaw - scanYaw) * f * 0.75;
    const soft = d === 0 ? 1 : 1 - Math.exp(-d * lerp(s > 5 && s < 9 ? 5 : 2.2, 11, track));
    yaw += wrap(lerp(restYaw, restYaw + wrap(aimYaw - restYaw), track > 0.3 ? 1 : 0) - yaw) * soft;
    const headWant = track > 0.3 ? wrap(Math.atan2(A.x, A.z) - yaw) : wrap(lerp(Math.sin(T * 0.53) * 0.7, camYaw, f) - yaw);
    const hs = d === 0 ? 1 : 1 - Math.exp(-d * lerp(4, 14, track));
    hYaw += (Math.max(-0.9, Math.min(0.9, headWant)) - hYaw) * hs;
    const pitchWant = track > 0.3 ? 0.34 : -Math.atan2(local.y - 1.33, Math.hypot(local.x, local.z)) * f * 0.8 + 0.06;
    hPitch += (Math.max(-0.35, pitchWant) - hPitch) * hs;
    torso.rotation.y = yaw; torso.position.y = Math.sin(T * 1.6) * 0.003;
    head.rotation.set(hPitch, hYaw, Math.sin(T * 0.8) * 0.03 * (1 - track));
    armR.rotation.x = lerp(0.22 + Math.sin(T * 0.9) * 0.03, 0.5, track); armR.rotation.y = 0;

    // throw
    const wind = gate(s, 3.2, 3.65, 3.72, 3.92), thrown = gate(s, 3.72, 3.92, 4.5, 5.4);
    armL.rotation.set(-0.75 * wind + 1.15 * thrown + Math.sin(T * 1.1) * 0.03, 0, 0.12 * wind);

    // visor
    const blink = (T % 4.3 > 4.16 || T % 9.7 > 9.58) ? 0.1 : 1;
    if (s > 2.15 && s < 7.9 && f > 0.3) visor.draw(s > 5 ? CAUGHT : speed, 0, 0, 1, speed > LIMIT || s > 5 ? 0xff1206 : 0xc8ff1a);
    else if (s >= 7.9 && s < 10) visor.draw('happy', 0, 0, 1, 0xc8ff1a);
    else visor.draw('eyes', Math.sin(T * 0.53) * 2.4 * (1 - f), 0, blink, 0xc8ff1a);

    // beacon
    flare.visible = alarm > 0.01; flare.rotation.y = T * 6.5; flare.material.color.setScalar(alarm);
    visor.mesh.material.emissiveIntensity = alarm > 0.3 ? 1.25 : 1.9;
    dome.material.emissiveIntensity = 0.25 + alarm * 2.2;

    // radar beam from the gun to the truck
    torso.updateMatrix(); armR.updateMatrix();
    M.set(...MUZZLE).applyMatrix4(armR.matrix).applyMatrix4(torso.matrix);
    beam.visible = lockOn > 0.01; lock.visible = lockOn > 0.01;
    if (beam.visible) {
      beam.position.copy(M); look.lookAt(A, M, upY); beam.quaternion.setFromRotationMatrix(look);
      beam.scale.set(0.12, 0.12, M.distanceTo(A) * smooth(lockOn)); beamMat.uniforms.uOn.value = lockOn;
      const e = lock.matrix.elements; road.place(heroS - 0.09, LANE[2], e, 0);
      const z = 1 + (1 - span(s, 2.5, 2.95)) * 1.6 + Math.sin(T * 5) * 0.015;
      for (let i = 0; i < 12; i++) e[i] *= z;
      e[12] += e[4] / z * 0.056; e[13] += e[5] / z * 0.056; e[14] += e[6] / z * 0.056; lock.matrixWorldNeedsUpdate = true;
    }

    // plane: in the hand, then in flight, then it becomes the message
    armL.updateMatrix();
    const go = 3.82, land = 5.35, u = (s - go) / (land - go);
    if (story < 0 || u <= 0 || s > 9.4) {
      launched = false;
      A.set(...PLANE_AT).applyMatrix4(armL.matrix).applyMatrix4(torso.matrix); paper.position.copy(A);
      paper.rotation.set(-0.25 + armL.rotation.x * 0.6, yaw, 0, 'YXZ'); paper.scale.setScalar(story < 0 || u <= 0 ? 1 : span(s, 9.4, 10)); trail.visible = false; paper.visible = true;
    } else {
      if (!launched) { launched = true; from.copy(paper.position); flight.a = Math.atan2(from.x, from.z); flight.r = Math.hypot(from.x, from.z); }
      const uu = clamp01(u); fly(uu, A); fly(Math.min(1, uu + 0.02), B); if (uu > 0.98) { fly(0.98, A); fly(1, B); }
      paper.visible = u < 1.08; paper.position.copy(A); look.lookAt(B, A, upY); paper.quaternion.setFromRotationMatrix(look); paper.rotateZ(-0.7 * Math.sin(uu * Math.PI)); paper.scale.setScalar(1 - span(u, 0.9, 1.08));
      trail.visible = u < 1.6;
      if (trail.visible) {
        const tailU = Math.max(0, u - 0.42);
        for (let i = 0; i < TR; i++) {
          const k = i / (TR - 1), p = clamp01(lerp(tailU, uu, k)); fly(p, A); const w = 0.012 * k, c = k * k * 0.9 * clamp01(1.6 - u);
          trailPos.set([A.x, A.y - w, A.z, A.x, A.y + w, A.z], i * 6);
          for (let q = 0; q < 2; q++) { trailCol[i * 6 + q * 3] = 0.62 * c; trailCol[i * 6 + q * 3 + 1] = c; trailCol[i * 6 + q * 3 + 2] = 0.12 * c; }
        }
        trailGeo.attributes.position.needsUpdate = trailGeo.attributes.color.needsUpdate = true;
      }
    }

    // message
    const inn = span(s, 5.25, 5.75), out = 1 - span(s, 10.3, 10.9), over = Math.sin(inn * Math.PI) * 0.09, cs = story < 0 ? 0 : (inn + over) * out * lerp(0.0, 1, span(f, 0.1, 0.6));
    card.group.visible = cs > 0.001;
    if (card.group.visible) {
      card.group.scale.setScalar(cs); card.group.rotation.y = camYaw; card.group.position.y = 2.02 + Math.sin(T * 1.2) * 0.012;
      card.old.forEach((m, i) => { const p = span(s, 5.6 + i * 0.12, 6.1 + i * 0.12); m.position.y = p * (i + 1) * 0.045; m.position.z = -0.03 - p * (i + 1) * 0.06; });
    }
  }
  update(0, 0, { dt: 0 }); last = null;

  return { group, update, dispose() { disposeTree(group); mat.dispose(); fleetMat.dispose(); } };
}
export default createObject;
