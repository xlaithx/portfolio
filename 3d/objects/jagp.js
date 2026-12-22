// jagp.js: Jordan Autonomous Grand Prix, as a rolling diorama.
//
// The organisers' 1:10 AUTONOMA car holds centre stage while the circuit
// streams through a round cutaway under it: asphalt, kerbs, air-duct walls,
// start gantry, esses cones and the speed bump, in lap order. Behind it a
// circuit sign shows the same lap, with a dot at the car's true position.
// Idle: a slow cruise. Focus: the car drives itself. LiDAR sweeps the ducts,
// the planned line runs ahead, the lap lights up on the sign.
//
// The circuit is D0, JAGP's public demo layout. The race layouts L1 to L8 are
// private (JAGP decision D-040), so never put one of those here.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { clamp01, lerp, span, rng, canvasTexture, bake, disposeTree } from '../kit.js';

export const mood = {
  bg: '#0C0708', floor: '#1A0D0F',
  key: '#FFF3E8', keyIntensity: 2.7,
  rim: '#C4D2FF', rimIntensity: 1.3,
  fill: '#2C2A33', fillIntensity: 1.1,
  env: 0.85, accent: '#E3122D', accentIntensity: 5,
};

const TAU = Math.PI * 2;
const RED = 0xce1126, WHITE = 0xf6f6f3, CARBON = 0x1b1d21, GREEN = 0x1ed67a, AMBER = 0xf5a300;
const R = 1.25;           // slab radius
const CLIP = 1.205;       // the world is cut here
const TOP = 0.17;         // height of the road surface
const K = 3.05;           // car metres -> units
const S = 0.9;            // circuit metres -> units (tighter than the car, so corners fit)
const HALF = 0.64;        // half the road width
const DUCT = 0.098;       // duct radius
const NOSE = -0.57;       // which way the car points on the slab
const VIEW = 1.75;        // how much lap to draw either side of the car

// ------------------------------------------------------------------ circuit
// Corner points and radii of D0 in metres, lap anticlockwise.
const CORNERS = [[16.8, 1.25, 2.2], [16.8, 4.2, 1.4], [12, 8.9, 1.4], [9.9, 8.9, 1.4], [9.9, 4.6, 1.4],
  [7.1, 4.6, 1.4], [7.1, 7.9, 1.4], [6.1, 8.9, 1.4], [3.2, 8.9, 1.4], [1.2, 6.4, 1.4], [1.2, 1.25, 1.4]];
const START = [5.2, 1.25];

function buildLap(ds) {
  const raw = [[...START]];
  const n = CORNERS.length;
  for (let i = 0; i < n; i++) {
    const [x, y, r] = CORNERS[i];
    const [px, py] = i ? CORNERS[i - 1] : START, [qx, qy] = CORNERS[(i + 1) % n];
    const a = Math.atan2(y - py, x - px), b = Math.atan2(qy - y, qx - x);
    let turn = b - a; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    const t = r * Math.tan(Math.abs(turn) / 2), side = Math.sign(turn);
    const sx = x - Math.cos(a) * t, sy = y - Math.sin(a) * t;
    const cx = sx - Math.sin(a) * r * side, cy = sy + Math.cos(a) * r * side;
    for (let k = 0; k <= 60; k++) {
      const h = a + turn * (k / 60);
      raw.push([cx + Math.sin(h) * r * side, cy - Math.cos(h) * r * side]);
    }
  }
  raw.push([...START]);
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]) * S);
  const len = cum[cum.length - 1], N = Math.round(len / ds);
  const x = new Float32Array(N), z = new Float32Array(N), h = new Float32Array(N), k = new Float32Array(N), line = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++) {
    const s = (i / N) * len;
    while (cum[j + 1] < s) j++;
    const f = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    x[i] = lerp(raw[j][0], raw[j + 1][0], f) * S; z[i] = -lerp(raw[j][1], raw[j + 1][1], f) * S;
  }
  const w = (i) => ((i % N) + N) % N;
  let prev = 0;
  for (let i = 0; i < N; i++) { // unwrapped heading: +x of the car maps to (cos h, -sin h)
    let a = Math.atan2(-(z[w(i + 1)] - z[w(i - 1)]), x[w(i + 1)] - x[w(i - 1)]);
    while (a - prev > Math.PI) a -= TAU; while (a - prev < -Math.PI) a += TAU;
    h[i] = prev = a;
  }
  const step = len / N;
  const hd = (i) => h[w(i)] + Math.floor(i / N) * TAU;
  for (let i = 0; i < N; i++) k[i] = (hd(i + 3) - hd(i - 3)) / (6 * step);
  // racing line: apex on the inside, a gentle weave through the esses cones
  const win = Math.round(0.9 / step);
  for (let i = 0; i < N; i++) { let a = 0; for (let j = -win; j <= win; j++) a += k[w(i + j)]; line[i] = Math.max(-0.2, Math.min(0.2, (a / (2 * win + 1)) * 0.24)); }
  const cones = [[16.013, 4.982], [14.938, 6.027], [13.862, 7.073], [12.787, 8.118]].map(([cx, cy], q) => {
    let best = 0, bd = 1e9;
    for (let i = 0; i < N; i++) { const d = Math.hypot(x[i] - cx * S, z[i] + cy * S); if (d < bd) { bd = d; best = i; } }
    return { i: best, lat: q % 2 ? 0.31 : -0.31 };
  });
  cones.forEach(({ i: c, lat }) => { const half = Math.round(0.68 / step); for (let j = -half; j <= half; j++) line[w(c + j)] += -Math.sign(lat) * 0.13 * (0.5 + 0.5 * Math.cos((j / half) * Math.PI)); });
  let bump = 0, bd = 1e9;
  for (let i = 0; i < N; i++) { const d = Math.hypot(x[i] - 1.2 * S, z[i] + 3.6 * S); if (d < bd) { bd = d; bump = i; } }
  return { N, len, step, x, z, h, k, line, cones, bump, w };
}

// ------------------------------------------------------- everything that rolls
// Shared uniforms for the parts of the world that stream past.
const GLSL_NOISE = `
float jh(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float jn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(jh(i),jh(i+vec2(1,0)),f.x),mix(jh(i+vec2(0,1)),jh(i+vec2(1,1)),f.x),f.y);}`;

// Props (gantry, cones, panels) carry their anchor in aT.xy and rise out of the
// road when it comes within aH of the centre, so none of them is ever sliced.
const GLSL_GROW = `
float jgrow(float y,vec4 a,float reach){ if(a.z<2.5) return y; float d=length((uPose*vec4(a.x,0.,a.y,1.)).xz), g=1.-smoothstep(reach-.26,reach,d); return ${TOP.toFixed(3)}-.02*(1.-g)+(y-${TOP.toFixed(3)})*g; }`;

function rolling(mat, U, { lap = false } = {}) {
  const pinned = !!mat.userData.floor; // the slab floor stays put, its pattern moves
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform mat4 uPose; varying vec3 vP;
        ${pinned ? '' : 'attribute vec4 aT; attribute float aH; varying vec4 vT; varying vec3 vTan;'} ${GLSL_GROW}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${pinned ? 'vP=position;' : 'transformed.y=jgrow(position.y,aT,aH); vP=(uPose*vec4(transformed,1.)).xyz;'}
        ${pinned ? '' : 'vT=aT; vTan=normalize(normalMatrix*vec3(cos(aH),0.,-sin(aH)));'}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vP; uniform float uClip,uFocus,uCar,uLen,uSweep,uTime; uniform vec3 uLidar;
        ${pinned ? '' : 'varying vec4 vT; varying vec3 vTan;'} ${GLSL_NOISE}
        vec3 jGlow=vec3(0.); float jRough=-1.;`)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if(dot(vP.xz,vP.xz)>uClip*uClip) discard;');
    if (lap) {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float s=vT.x, lat=vT.y, kind=vT.z;
          vec3 G=vec3(.05,1.,.42);
          float ahead=mod(s-uCar+uLen*.5,uLen)-uLen*.5;
          vec2 L=vP.xz-uLidar.xz; float lr=length(L);
          float ang=atan(L.y,L.x), behind=mod(uSweep-ang,6.2831853);   // how long ago the beam passed
          float trail=exp(-behind*1.1);
          if(kind<.5){                                                  // asphalt
            vec2 q=vec2(s,lat); float px=fwidth(s)+fwidth(lat);
            float stone=smoothstep(.45,.85,jn(q*210.))*.7+jn(q*95.+7.)*.45; float grain=mix(stone,.42,smoothstep(.003,.010,px));
            float big=jn(q*vec2(2.2,5.))*.6+jn(q*17.)*.4;
            vec3 c=vec3(.052,.054,.060)*(.74+.38*big+.85*(grain-.42));
            float dl=lat-vT.w;
            float rub=exp(-pow((abs(dl)-.300)/.055,2.))*(.55+.45*jn(vec2(s*3.,lat*24.)));  // rubber laid by the tyres
            c*=1.-.62*rub; jRough=.82-.3*rub-.1*grain;
            float aa=max(fwidth(lat),.002);
            float edge=1.-smoothstep(.011,.011+aa,abs(abs(lat)-.50));
            float worn=.72+.28*step(.25,jn(q*40.));
            c=mix(c,vec3(.46),edge*worn);
            // start line: three rows of checks, then the grid box behind it
            float d=mod(s+uLen*.5,uLen)-uLen*.5;
            if(abs(d)<.12&&abs(lat)<.5){ vec2 g=floor(vec2(d/.08+1.5,(lat+.5)/.08)); c=mix(vec3(.02),vec3(.52),mod(g.x+g.y,2.))*(.85+.15*worn); }
            float bx=max(abs(d+.98)-.74,abs(lat)-.37), bi=max(abs(d+.98)-.725,abs(lat)-.355);
            if(bx<0.&&bi>0.&&d>-1.5) c=vec3(.46)*worn;
            // speed trap lines
            float t1=min(abs(d-.72),abs(d-5.22)); if(t1<.012&&abs(lat)<.5) c=vec3(.85,.52,.03);
            // the car's plan: chevrons running down the line it is about to drive
            float fade=smoothstep(.74,.86,ahead)*(1.-smoothstep(1.05,1.75,ahead))*uFocus;
            float ch=fract((ahead+abs(dl)*.75)/.13-uTime*2.2);
            float mark=(1.-smoothstep(.055,.066,abs(dl)))*smoothstep(.0,.08,ch)*(1.-smoothstep(.42,.5,ch));
            float rails=(1.-smoothstep(.004,.004+aa*1.5,abs(abs(dl)-.345)));
            jGlow+=G*fade*(mark*1.5+rails*.9);
            jGlow+=G*uFocus*trail*.10*exp(-lr*1.6)*step(.2,lr);
            diffuseColor.rgb=c;
          } else if(kind<1.5){                                          // air duct
            if(!gl_FrontFacing){ diffuseColor.rgb*=.10; jRough=.95; }
            else {
              float ph=s*104.7198+vT.w; float v=.5+.5*sin(ph);
              diffuseColor.rgb*=mix(.50,1.,smoothstep(.1,.75,v)); jRough=.62;
              // LiDAR returns: a cloud of points stuck to the wall, lit as the beam passes
              vec2 cell=vec2(s/.028,vT.w/.24); vec2 cf=fract(cell)-.5;
              float dot1=1.-smoothstep(.16,.32,length(cf*vec2(1.,.9)));
              float keep=step(.30,jh(floor(cell)));
              float facing=smoothstep(-.1,.45,dot(normalize(uLidar-vP),normalize(vec3(0.,.35,0.)+vec3(-L.x,0.,-L.y))));
              float hit=uFocus*dot1*keep*step(lat*lat,.62)*facing; diffuseColor.rgb*=1.-.85*hit*min(1.,trail*1.6+.15); jGlow+=G*hit*(trail*2.0+.12);
            }
          } else if(kind<2.5){                                          // kerb
            float st=step(.5,fract(s/.26)); vec3 kc=mix(vec3(.50),vec3(.50,.006,.018),st);
            diffuseColor.rgb=kc*(.80+.2*jn(vec2(s*30.,lat*60.))); jRough=.5;
          } else if(kind>3.5){ jGlow+=diffuseColor.rgb*(kind>4.5?mix(.35,2.6,uFocus):2.2); diffuseColor.rgb*=.3; }
        }`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if(vT.z>.5&&vT.z<1.5&&gl_FrontFacing){ normal=normalize(normal-vTan*cos(vT.x*104.7198+vT.w)*.62); }
        else if(vT.z<.5){ vec2 q=vT.xy*190.; float fz=1.-smoothstep(.003,.009,fwidth(vT.x)+fwidth(vT.y)); normal=normalize(normal+.16*fz*(vec3(jn(q),jn(q+31.),jn(q+67.))-.5)); }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n if(jRough>0.) roughnessFactor=jRough;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance+=jGlow;');
    } else if (mat.userData.floor) {
      sh.uniforms.uWeave = { value: mat.userData.floor };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n uniform mat4 uInv; uniform sampler2D uWeave;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          { vec3 w=(uInv*vec4(vP,1.)).xyz; diffuseColor.rgb*=texture2D(uWeave,vec2(w.x,-w.z)/.46).rgb; }`);
    }
  };
  mat.customProgramCacheKey = () => `jagp-roll-${lap}-${!!mat.userData.floor}`;
  return mat;
}
// Shadows must be cut at the same edge.
function rollingDepth(U) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPose = U.uPose; sh.uniforms.uClip = U.uClip;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n uniform mat4 uPose; varying vec3 vP; attribute vec4 aT; attribute float aH; ${GLSL_GROW}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.y=jgrow(position.y,aT,aH); vP=(uPose*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n varying vec3 vP; uniform float uClip;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if(dot(vP.xz,vP.xz)>uClip*uClip) discard;');
  };
  m.customProgramCacheKey = () => 'jagp-roll-depth';
  return m;
}

// The whole lap as one strip, stored in lap order, so drawRange picks out the
// few metres around the car. Each slice has the same vertices.
function roadGeometry(lap, low) {
  const rad = low ? 8 : 14;
  const { N, step } = lap, extra = Math.ceil((VIEW * 2) / step) + 2, M = N + extra;
  const prof = []; // [lat, y, nx(lat), ny, kind, extra angle]
  const strips = [];
  const strip = (pts) => { strips.push([prof.length, pts.length]); prof.push(...pts); };
  strip([[HALF + 0.02, 0, 0, 1, 0, 0], [-HALF - 0.02, 0, 0, 1, 0, 0]]);
  for (const sd of [1, -1]) { // kerb: a low wedge, scaled in only where the road bends
    const k = [[HALF - 0.145, 0.001], [HALF - 0.12, 0.014], [HALF - 0.005, 0.03]];
    const pts = k.map(([l, y], i) => [l * sd, y, i === 0 ? -0.6 * sd : -0.12 * sd, i === 0 ? 0.8 : 0.99, 2, 0]);
    strip(sd > 0 ? pts.reverse() : pts);
    const c = (HALF + DUCT) * sd, ring = [];
    for (let j = 0; j <= rad; j++) { const a = (j / rad) * TAU - Math.PI / 2; ring.push([c + Math.cos(a) * DUCT, DUCT + Math.sin(a) * DUCT, Math.cos(a), Math.sin(a), 1, a]); }
    strip(ring);
  }
  const P = prof.length, pos = new Float32Array(M * P * 3), nor = new Int8Array(M * P * 4), col = new Uint8Array(M * P * 4), aT = new Float32Array(M * P * 4), aH = new Float32Array(M * P);
  const red = new THREE.Color(RED), white = new THREE.Color(0xc4c1ba), c = new THREE.Color();
  const bend = new Float32Array(N), sm = Math.round(0.35 / step);
  for (let i = 0; i < N; i++) { let a = 0; for (let j = -sm; j <= sm; j++) a += Math.abs(lap.k[lap.w(i + j)]); bend[i] = clamp01((a / (2 * sm + 1)) * 2.2 - 0.25); }
  for (let i = 0, v = 0; i < M; i++) {
    const q = i % N, s = i * step, h = lap.h[q] + (i >= N ? TAU : 0), lx = -Math.sin(h), lz = -Math.cos(h);
    const sect = Math.floor((s % lap.len) / 1.05), couple = (s % lap.len) % 1.05 < 0.05;
    for (let p = 0; p < P; p++, v++) {
      const [lat, y, nl, ny, kind, a] = prof[p];
      let l = lat, yy = y;
      if (kind === 1) { const rr = couple ? 0.006 : Math.sin(s * 104.7198 + a) * 0.0035; l += Math.cos(a) * rr; yy += Math.sin(a) * rr; }
      if (kind === 2) yy = y * bend[q] - (1 - bend[q]) * 0.02;
      pos[v * 3] = lap.x[q] + lx * l; pos[v * 3 + 1] = TOP + yy; pos[v * 3 + 2] = lap.z[q] + lz * l;
      nor[v * 4] = lx * nl * 127; nor[v * 4 + 1] = ny * 127; nor[v * 4 + 2] = lz * nl * 127;
      if (kind === 1) c.copy(couple ? new THREE.Color(0x15161a) : sect % 3 === 1 ? red : white); else c.setRGB(1, 1, 1);
      col[v * 4] = c.r * 255; col[v * 4 + 1] = c.g * 255; col[v * 4 + 2] = c.b * 255; col[v * 4 + 3] = 255;
      aT[v * 4] = s; aT[v * 4 + 1] = lat; aT[v * 4 + 2] = kind; aT[v * 4 + 3] = kind === 1 ? a : lap.line[q]; aH[v] = h;
    }
  }
  const idx = []; let per = 0;
  for (let i = 0; i < M - 1; i++) {
    for (const [o, n] of strips) for (let j = 0; j < n - 1; j++) { const a = i * P + o + j, b = a + 1, d = a + P, e = d + 1; idx.push(a, b, d, b, e, d); }
    if (!i) per = idx.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4, true)); g.setAttribute('aT', new THREE.BufferAttribute(aT, 4)); g.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  return { g, per, M };
}

// ---------------------------------------------------------------- livery art
// Letters and star are drawn as shapes, so they never depend on a loaded font.
const GLYPH = {
  J: [[[0.86, 0], [0.86, 0.7], [0.68, 0.87], [0.26, 0.87], [0.1, 0.7], [0.1, 0.58]]],
  A: [[[0.12, 1], [0.12, 0.3], [0.3, 0.13], [0.7, 0.13], [0.88, 0.3], [0.88, 1]], [[0.12, 0.64], [0.88, 0.64]]],
  G: [[[0.92, 0.13], [0.3, 0.13], [0.12, 0.3], [0.12, 0.7], [0.3, 0.87], [0.7, 0.87], [0.87, 0.7], [0.87, 0.5], [0.52, 0.5]]],
  P: [[[0.12, 1], [0.12, 0.13], [0.7, 0.13], [0.88, 0.28], [0.88, 0.5], [0.7, 0.66], [0.12, 0.66]]],
  2: [[[0.1, 0.13], [0.7, 0.13], [0.87, 0.28], [0.87, 0.4], [0.7, 0.5], [0.28, 0.52], [0.13, 0.66], [0.13, 0.87], [0.92, 0.87]]],
  7: [[[0.06, 0.13], [0.86, 0.13], [0.86, 0.3], [0.42, 1]]],
};
function word(g, str, x, y, w, h, color, shear = 0.22, lw = 0.25) {
  const cw = w / (str.length + 0.12 * (str.length - 1) + shear * (h / (w / str.length)));
  g.save(); g.translate(x + shear * h, y); g.transform(1, 0, -shear, 1, 0, 0);
  g.strokeStyle = color; g.lineJoin = 'miter'; g.miterLimit = 3;
  [...str].forEach((ch, i) => {
    g.save(); g.translate(i * cw * 1.12, 0); g.beginPath();
    for (const p of GLYPH[ch]) p.forEach(([a, b], k) => (k ? g.lineTo(a * cw, b * h) : g.moveTo(a * cw, b * h)));
    g.lineWidth = Math.min(cw, h) * lw; g.stroke(); g.restore();
  });
  g.restore();
}
function star(g, cx, cy, r, dark, fill) { // the seven-point JAGP star
  const pt = (i, k) => { const a = -Math.PI / 2 + (i * Math.PI) / 7, q = (i % 2 ? 0.52 : 1) * r * k; return [cx + Math.cos(a) * q, cy + Math.sin(a) * q]; };
  if (fill) { g.fillStyle = fill; g.beginPath(); for (let i = 0; i < 14; i++) g.lineTo(...pt(i, 1)); g.fill(); }
  for (let i = 0; i < 14; i++) {
    g.fillStyle = i % 2 ? dark : '#CE1126';
    g.beginPath(); g.moveTo(...pt(i, 1)); g.lineTo(...pt(i + 1, 1)); g.lineTo(...pt(i + 1, 0.7)); g.lineTo(...pt(i, 0.7)); g.fill();
  }
}
// One 1024 atlas for every decal. Rects are [x, y, w, h] in pixels.
const ART = {
  panel: [0, 0, 1024, 340], lid: [0, 350, 700, 150], nose: [710, 350, 300, 150], roof: [0, 510, 512, 512],
  banner: [520, 510, 504, 120], plate: [520, 640, 504, 60], end: [520, 710, 250, 250], pcb: [780, 710, 240, 200], tyre: [780, 920, 240, 30],
};
function drawArt(g) {
  g.clearRect(0, 0, 1024, 1024);
  { // side panel: JAGP, star roundel, number field
    const [x, y, w, h] = ART.panel;
    g.fillStyle = '#CE1126'; g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + h * 0.83); g.lineTo(x + w * 0.5, y + h * 0.83); g.lineTo(x + w * 0.6, y + h * 0.72); g.lineTo(x + w, y + h * 0.72); g.lineTo(x + w, y + h); g.fill();
    g.fillStyle = '#F6F6F3'; g.beginPath(); g.moveTo(x, y + h * 0.79); g.lineTo(x + w * 0.49, y + h * 0.79); g.lineTo(x + w * 0.59, y + h * 0.68); g.lineTo(x + w, y + h * 0.68); g.lineTo(x + w, y + h * 0.705); g.lineTo(x + w * 0.6, y + h * 0.705); g.lineTo(x + w * 0.498, y + h * 0.815); g.lineTo(x, y + h * 0.815); g.fill();
    word(g, 'JAGP', x + 40, y + 70, 420, 150, '#F6F6F3');
    g.fillStyle = '#F6F6F3'; g.beginPath(); g.arc(x + 590, y + 112, 92, 0, TAU); g.fill(); star(g, x + 590, y + 116, 84, '#15161A');
    g.fillStyle = '#F6F6F3'; g.beginPath(); g.roundRect(x + 725, y + 24, 236, 182, 20); g.fill();
    word(g, '27', x + 758, y + 52, 176, 126, '#15161A', 0.16, 0.24);
  }
  { const [x, y, w, h] = ART.lid; word(g, 'JAGP', x + 90, y + 26, w - 170, h - 52, '#F6F6F3'); }
  { const [x, y, w, h] = ART.nose; word(g, 'JAGP', x + 20, y + 30, w - 50, h - 64, '#15161A'); }
  { // roof: star and pinstripe
    const [x, y, w, h] = ART.roof;
    g.strokeStyle = '#CE1126'; g.lineWidth = 9; g.beginPath(); g.roundRect(x + 22, y + 22, w - 44, h - 44, 26); g.stroke();
    star(g, x + w / 2, y + h / 2 + 8, 196, '#F6F6F3'); g.save(); g.translate(x + w / 2, y + h / 2); word(g, 'JAGP', -92, -28, 184, 66, '#F6F6F3'); g.restore();
  }
  { const [x, y, w, h] = ART.banner; g.fillStyle = '#CE1126'; g.fillRect(x, y, w, h); for (let i = 0; i < 28; i++) for (const e of [0, 1]) { g.fillStyle = (i + e) % 2 ? '#F6F6F3' : '#101114'; g.fillRect(x + i * 18, y + e * 9, 18, 9); g.fillRect(x + i * 18, y + h - 18 + e * 9, 18, 9); } word(g, 'JAGP', x + 135, y + 30, 230, 60, '#F6F6F3'); }
  { const [x, y, w, h] = ART.plate; g.fillStyle = '#121317'; g.fillRect(x, y, w, h); g.fillStyle = '#F6F6F3'; g.font = '600 25px ui-monospace, "Geist Mono", Menlo, monospace'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText('D0  DEMO LAYOUT  46.7 M', x + w / 2, y + h / 2 + 2); }
  { const [x, y, w] = ART.end; star(g, x + w * 0.5, y + 84, 66, '#F6F6F3'); g.fillStyle = '#F6F6F3'; g.font = 'italic 800 41px "Arial Black", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillText('AUTONOMA', x + w / 2, y + 206, w - 16); }
  { // circuit board
    const [x, y, w, h] = ART.pcb, r = rng(4); g.fillStyle = '#0C4A2E'; g.fillRect(x, y, w, h); g.strokeStyle = '#1C7A4B'; g.lineWidth = 2;
    for (let i = 0; i < 46; i++) { let a = x + r() * w, b = y + r() * h; g.beginPath(); g.moveTo(a, b); a += (r() - 0.5) * 70; g.lineTo(a, b); b += (r() - 0.5) * 60; g.lineTo(a, b); g.stroke(); }
    g.fillStyle = '#D9B45A'; for (let i = 0; i < 70; i++) g.fillRect(x + r() * w, y + r() * h, 4, 4); g.fillStyle = '#E9ECEA'; for (let i = 0; i < 30; i++) g.fillRect(x + r() * w, y + r() * h, 9, 3);
  }
}

// Red and white keffiyeh weave for the floor outside the ducts.
function drawKeffiyeh(g, w) {
  g.fillStyle = '#2A0D11'; g.fillRect(0, 0, w, w);
  const n = 32, c = w / n; g.fillStyle = '#8E0B1B';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = (x + y) % 16, b = (x - y + 64) % 16;
    const net = a < 2 || b < 2, knot = (a < 5 && b < 5), eye = Math.abs(a - 9) + Math.abs(b - 9) < 4 && (x + y) % 2 === 0;
    if (knot || (net && (x % 2 || y % 2)) || eye) { g.fillStyle = knot ? '#C41428' : eye ? '#D8CFC6' : '#8E0B1B'; g.fillRect(x * c + 0.6, y * c + 0.6, c - 1.2, c - 1.2); }
  }
}

// ----------------------------------------------------------------------- car
// Authored in metres like the CAD: origin on the floor under the rear axle,
// x forward, y up, z to the right. Matches the organisers' AUTONOMA car: LiDAR
// tower, Jetson under a roof on four posts, foam nose and wing, control pod.
function buildCar(art, low) {
  const car = new THREE.Group(), body = new THREE.Group(), fixed = new THREE.Group();
  const phys = (o) => new THREE.MeshPhysicalMaterial(o), std = (o) => new THREE.MeshStandardMaterial(o);
  const M = {
    carbon: phys({ color: 0x24262b, roughness: 0.42, metalness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.3 }),
    black: std({ color: 0x17181c, roughness: 0.6, metalness: 0.1 }),
    red: phys({ color: 0xd00d24, roughness: 0.34, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08 }),
    white: phys({ color: 0xd3d1ca, roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.3 }), plate: std({ color: 0x63676e, roughness: 0.5, metalness: 0.8 }),
    alu: std({ color: 0xa4a8ae, roughness: 0.36, metalness: 0.95 }),
    gloss: phys({ color: 0x08080a, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 }),
    sink: std({ color: 0x5f7596, roughness: 0.32, metalness: 0.85 }),
    gold: std({ color: 0xe0a11d, roughness: 0.42, metalness: 0.1 }),
    cableR: std({ color: 0xc01224, roughness: 0.45 }), blue: std({ color: 0x1f4e9e, roughness: 0.45 }),
    decal: std({ map: art, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false }),
  };
  // a real twill weave under the lacquer, projected from the part's position
  M.carbon.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n varying vec3 vC; varying vec3 vCn;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vC=position; vCn=normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n varying vec3 vC; varying vec3 vCn;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      { vec3 a=abs(vCn); vec2 q=(a.y>a.x&&a.y>a.z?vC.xz:a.z>a.x?vC.xy:vC.zy)*260.; float f=fwidth(q.x)+fwidth(q.y);
        float tw=mod(floor(q.x)+floor(q.y),4.); float w=tw<2.?1.55:.55; w*=.8+.4*(tw<2.?abs(sin(q.x*3.14159)):abs(sin(q.y*3.14159)));
        diffuseColor.rgb*=mix(w,1.02,smoothstep(.5,1.3,f)); }`);
  };
  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, to = fixed) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); to.add(o); return o; };
  const box = (x0, x1, y0, y1, z0, z1, mat, r = 0.0025, seg = 2) => { const w = x1 - x0, h = y1 - y0, d = z1 - z0; return add(new RoundedBoxGeometry(w, h, d, low ? 1 : seg, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); };
  const cyl = (r, h, mat, x, y, z, rx = 0, rz = 0, r2 = r, seg = 24) => add(new THREE.CylinderGeometry(r2, r, h, seg), mat, x, y, z, rx, 0, rz);
  const plate = (pts, t, mat, z, bevel = 0.0012, holes = []) => { // outline in x/y, thickness along z
    const s = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)));
    holes.forEach(([a, b, r]) => { const p = new THREE.Path(); p.absarc(a, b, r, 0, TAU, true); s.holes.push(p); });
    const g = new THREE.ExtrudeGeometry(s, { depth: t - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10 }); g.translate(0, 0, -t / 2 + bevel);
    return add(g, mat, 0, 0, z);
  };
  const flat = (pts, t, mat, y, holes) => { const o = plate(pts, t, mat, 0, 0.0008, holes); o.rotation.x = -Math.PI / 2; o.position.set(0, y, 0); return o; };
  const wire = (pts, r, mat) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), low ? 10 : 22, r, 7), mat);
  const decal = (w, h, [u, v, uw, vh], x, y, z, rx = 0, ry = 0, rz = 0, to = fixed) => {
    const g = new THREE.PlaneGeometry(w, h), a = g.attributes.uv;
    for (let i = 0; i < 4; i++) a.setXY(i, (u + a.getX(i) * uw) / 1024, 1 - (v + (1 - a.getY(i)) * vh) / 1024);
    return add(g, M.decal, x, y, z, rx, ry, rz, to);
  };
  // smooth body through rounded sections: [x, width, height, centre y, squareness]
  const loft = (st, mat) => {
    const n = low ? 20 : 36, pos = [], uv = [], idx = [];
    st.forEach(([x, w, h, cy, e = 4]) => { for (let j = 0; j <= n; j++) { const a = (j / n) * TAU, c = Math.cos(a), s = Math.sin(a), p = 2 / e; pos.push(x, cy + Math.sign(s) * Math.abs(s) ** p * h / 2, Math.sign(c) * Math.abs(c) ** p * w / 2); uv.push(0, 0); } });
    for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j, b = a + n + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    return add(g, mat);
  };

  // chassis plate with a waist at the wheels
  flat([[-0.05, -0.052], [0.03, -0.052], [0.055, -0.078], [0.225, -0.078], [0.25, -0.046], [0.35, -0.046], [0.35, 0.046], [0.25, 0.046], [0.225, 0.078], [0.055, 0.078], [0.03, 0.052], [-0.05, 0.052]], 0.0035, M.plate, 0.023);
  // battery in its tray, strap, side lights of the lower tub
  box(0.058, 0.222, 0.026, 0.072, -0.074, 0.074, M.black, 0.006);
  for (const z of [-0.0755, 0.0755]) { box(0.075, 0.205, 0.034, 0.064, z - 0.002, z + 0.002, M.carbon, 0.0015, 1); for (let i = 0; i < 7; i++) box(0.084 + i * 0.0165, 0.094 + i * 0.0165, 0.04, 0.058, z - 0.0035, z + 0.0035, M.black, 0.001, 1).rotation.z = -0.35; }
  box(0.13, 0.146, 0.025, 0.074, -0.0775, 0.0775, M.red, 0.002, 1);
  // motor, gearbox, rear axle
  add(new THREE.CylinderGeometry(0.018, 0.018, 0.05, 28), M.alu, 0.032, 0.048, 0.024, 0, 0, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.0184, 0.0184, 0.012, 28), M.gloss, 0.032, 0.048, 0.024, 0, 0, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.0215, 0.0215, 0.007, 40), M.gold, -0.002, 0.044, -0.014, Math.PI / 2);
  box(-0.024, 0.02, 0.022, 0.06, -0.036, -0.022, M.alu, 0.003); box(-0.024, 0.02, 0.022, 0.06, 0.004, 0.012, M.alu, 0.003);
  cyl(0.004, 0.18, M.alu, 0, 0.0375, 0, Math.PI / 2);
  // front beam, knuckles, tie rods, servo
  box(0.279, 0.3, 0.031, 0.045, -0.062, 0.062, M.black, 0.003);
  for (const s of [-1, 1]) { box(0.28, 0.3, 0.026, 0.052, s * 0.068 - 0.007, s * 0.068 + 0.007, M.red, 0.003); const t = cyl(0.0022, 0.06, M.alu, 0.265, 0.046, s * 0.036, Math.PI / 2 + s * 0.1); t.castShadow = false; add(new THREE.SphereGeometry(0.0048, 12, 8), M.alu, 0.265, 0.049, s * 0.066); cyl(0.003, 0.036, M.alu, 0.29, 0.043, s * 0.068, 0); }
  box(0.246, 0.268, 0.028, 0.066, -0.01, 0.03, M.gloss, 0.003); cyl(0.006, 0.006, M.gold, 0.257, 0.069, 0.002);
  // main deck
  flat([[-0.044, -0.07], [0.236, -0.07], [0.262, -0.05], [0.262, 0.05], [0.236, 0.07], [-0.044, 0.07]], 0.003, M.carbon, 0.087);
  for (const [x, z] of [[-0.02, 0.05], [-0.02, -0.05], [0.235, 0.05], [0.235, -0.05], [0.055, 0.06], [0.055, -0.06]]) cyl(0.0036, 0.062, M.alu, x, 0.055, z, 0, 0, 0.0036, 6);
  // side panels
  const panel = [[0.046, 0.074], [0.212, 0.074], [0.24, 0.094], [0.24, 0.122], [0.222, 0.134], [0.066, 0.134], [0.046, 0.12]];
  for (const s of [-1, 1]) {
    plate(panel, 0.004, M.carbon, s * 0.0755, 0.0014);
    const d = decal(0.176, 0.0585, ART.panel, 0.143, 0.1035, s * 0.0779, 0, s > 0 ? 0 : Math.PI);
    d.userData.side = s;
    for (const [x, y] of [[0.054, 0.119], [0.054, 0.08], [0.222, 0.126]]) add(new THREE.CylinderGeometry(0.0022, 0.0022, 0.0016, 8), M.alu, x, y, s * 0.0782, Math.PI / 2);
  }
  // Jetson: board, finned heatsink, fan, ports
  box(0.066, 0.176, 0.092, 0.0945, -0.05, 0.05, M.black, 0.001, 1); decal(0.106, 0.096, ART.pcb, 0.121, 0.0949, 0, -Math.PI / 2);
  box(0.07, 0.124, 0.096, 0.101, -0.032, 0.026, M.sink, 0.001, 1);
  for (let i = 0; i < 14; i++) box(0.0705 + i * 0.004, 0.0718 + i * 0.004, 0.1, 0.119, -0.031, 0.025, M.sink, 0.0004, 1);
  add(new THREE.TorusGeometry(0.02, 0.0022, 8, 32), M.gloss, 0.097, 0.1205, -0.003, Math.PI / 2); cyl(0.0065, 0.004, M.gloss, 0.097, 0.1205, -0.003);
  for (let i = 0; i < 7; i++) { const b = box(-0.0065, 0.0065, -0.0005, 0.0005, 0.0095 - 0.0055, 0.0095 + 0.0055, M.gloss, 0.0004, 1); const a = (i / 7) * TAU; b.position.set(0.097 + Math.cos(a) * 0.0125, 0.1205, -0.003 + Math.sin(a) * 0.0125); b.rotation.set(0.5, -a + Math.PI / 2, 0, 'YXZ'); }
  for (const z of [-0.04, -0.022]) box(0.158, 0.18, 0.0945, 0.11, z - 0.0075, z + 0.0075, M.red, 0.0012, 1);
  box(0.158, 0.18, 0.0945, 0.108, 0.0, 0.017, M.alu, 0.0012, 1); box(0.16, 0.18, 0.0945, 0.103, 0.026, 0.042, M.gloss, 0.0012, 1);
  // roof on four posts
  for (const x of [0.03, 0.14]) for (const z of [-0.058, 0.058]) cyl(0.0032, 0.093, M.alu, x, 0.134, z, 0, 0, 0.0032, 10);
  flat([[0.004, -0.06], [0.014, -0.07], [0.156, -0.07], [0.166, -0.06], [0.166, 0.06], [0.156, 0.07], [0.014, 0.07], [0.004, 0.06]], 0.0042, M.carbon, 0.1825);
  decal(0.132, 0.132, ART.roof, 0.085, 0.1848, 0, -Math.PI / 2, 0, -Math.PI / 2);
  // LiDAR tower (the head turns)
  loft([[0.0, 0.066, 0.066, 0, 6], [0.012, 0.06, 0.06, 0, 6], [0.03, 0.056, 0.056, 0, 6]], M.black).rotation.set(0, 0, Math.PI / 2); fixed.children.at(-1).position.set(0.232, 0.088, 0);
  box(0.204, 0.26, 0.116, 0.139, -0.028, 0.028, M.gloss, 0.005);
  box(0.2, 0.264, 0.1135, 0.117, -0.032, 0.032, M.alu, 0.0015, 1);
  // nose: struts, foam nose with a red tip, wing
  for (const s of [-1, 1]) { const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.245, 0.092, s * 0.044), new THREE.Vector3(0.29, 0.104, s * 0.034), new THREE.Vector3(0.345, 0.099, s * 0.03)]), 14, 0.0055, 8); add(g, M.black); }
  box(0.341, 0.352, 0.03, 0.118, -0.046, 0.046, M.black, 0.003);
  loft([[0.35, 0.0, 0.0, 0.097], [0.35, 0.094, 0.044, 0.097, 5], [0.362, 0.093, 0.044, 0.0965, 5], [0.384, 0.08, 0.039, 0.0945, 5]], M.white);
  loft([[0.384, 0.0805, 0.0395, 0.0945, 5], [0.396, 0.07, 0.034, 0.0925, 4.5], [0.407, 0.054, 0.026, 0.0905, 4], [0.4125, 0.034, 0.015, 0.0895, 3], [0.4135, 0, 0, 0.0893]], M.red);
  for (const s of [-1, 1]) decal(0.032, 0.017, ART.nose, 0.3665, 0.097, s * 0.0467, 0, s > 0 ? 0.0 : Math.PI);
  decal(0.03, 0.03, [100, 610, 312, 312], 0.367, 0.1192, 0, -Math.PI / 2 - 0.03, 0, -Math.PI / 2);
  const foil = (chord, thick, spanZ, mat, x, y, z, rot) => {
    const pts = []; for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push([-t * chord, thick * (1.4845 * Math.sqrt(t) - 0.63 * t - 1.758 * t * t + 1.4215 * t ** 3 - 0.518 * t ** 4) * 2]); }
    for (let i = 13; i > 0; i--) pts.push([pts[i][0], -pts[i][1] * 0.45]);
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b))), { depth: spanZ, bevelEnabled: false }); g.translate(0, 0, -spanZ / 2);
    return add(g, mat, x, y, z, 0, 0, rot);
  };
  foil(0.044, 0.0062, 0.206, M.carbon, 0.41, 0.026, 0, 0.06);
  for (const s of [-1, 1]) {
    foil(0.03, 0.005, 0.068, M.white, 0.392, 0.036, s * 0.068, -0.42); foil(0.022, 0.004, 0.068, M.white, 0.374, 0.052, s * 0.068, -0.72);
    plate([[0.352, 0.02], [0.408, 0.018], [0.414, 0.026], [0.41, 0.046], [0.392, 0.07], [0.37, 0.09], [0.352, 0.092]], 0.0055, M.red, s * 0.1065, 0.0018);
    decal(0.043, 0.043, ART.end, 0.3765, 0.0455, s * 0.1097, 0, s > 0 ? 0 : Math.PI);
    box(0.36, 0.386, 0.028, 0.08, s * 0.026 - 0.002, s * 0.026 + 0.002, M.black, 0.0015, 1);
  }
  // power board and wiring on the rear deck
  box(-0.03, 0.054, 0.091, 0.0935, -0.052, 0.052, M.black, 0.001, 1);
  for (const [x, z, m] of [[-0.018, 0.038, M.gold], [0.002, 0.038, M.gold], [0.03, 0.036, M.blue], [0.03, 0.018, M.white], [0.012, 0.02, M.white]]) box(x - 0.0075, x + 0.0075, 0.0935, 0.108, z - 0.0065, z + 0.0065, m, 0.0015, 1);
  for (const [x, z, r, h] of [[0.036, -0.036, 0.0062, 0.022], [0.02, -0.036, 0.0062, 0.022], [0.002, -0.034, 0.005, 0.017]]) { cyl(r, h, M.gloss, x, 0.0935 + h / 2, z); cyl(r * 0.92, 0.0008, M.alu, x, 0.0938 + h, z); }
  box(-0.012, 0.022, 0.0935, 0.101, -0.018, 0.006, M.sink, 0.001, 1);
  wire([[-0.018, 0.108, 0.038], [-0.03, 0.128, 0.03], [-0.04, 0.122, 0.012], [-0.044, 0.112, 0.006]], 0.0026, M.cableR);
  wire([[0.002, 0.108, 0.041], [-0.018, 0.134, 0.046], [-0.038, 0.126, 0.044], [-0.046, 0.112, 0.042]], 0.0026, M.gloss);
  wire([[0.03, 0.108, 0.02], [0.05, 0.13, 0.03], [0.068, 0.114, 0.044], [0.09, 0.0975, 0.046]], 0.0018, M.gold);
  wire([[0.03, 0.102, 0.052], [0.026, 0.09, 0.066], [0.03, 0.062, 0.056], [0.034, 0.06, 0.036]], 0.0026, M.blue);
  wire([[0.18, 0.102, 0.034], [0.19, 0.104, 0.038], [0.198, 0.108, 0.03], [0.206, 0.124, 0.018]], 0.0018, M.gloss);
  // control pod: start button, kill plug, lamps
  box(-0.076, -0.034, 0.086, 0.138, -0.089, 0.089, M.black, 0.004); box(-0.078, -0.032, 0.137, 0.145, -0.092, 0.092, M.red, 0.003);
  decal(0.15, 0.032, ART.lid, -0.055, 0.1454, 0, -Math.PI / 2, 0, -Math.PI / 2);
  add(new THREE.CylinderGeometry(0.0085, 0.0085, 0.005, 24), M.alu, -0.077, 0.113, 0.062, 0, 0, Math.PI / 2);
  box(-0.088, -0.074, 0.102, 0.122, 0.022, 0.042, M.gold, 0.002); box(-0.095, -0.086, 0.104, 0.12, 0.024, 0.04, M.red, 0.002);
  add(new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 6), M.alu, -0.077, 0.113, 0.0, 0, 0, Math.PI / 2); add(new THREE.CylinderGeometry(0.0014, 0.002, 0.014, 8), M.alu, -0.084, 0.115, 0.0, 0, 0, Math.PI / 2 - 0.4);
  for (const s of [-1, 1]) box(-0.07, -0.05, 0.03, 0.088, s * 0.05 - 0.002, s * 0.05 + 0.002, M.alu, 0.0015, 1);
  bake(fixed); body.add(fixed);

  // lamps: one emissive material each, so they can be driven
  const tail = std({ color: 0x300004, emissive: 0xff0410, emissiveIntensity: 1 }), go = std({ color: 0x03210f, emissive: 0x18ff74, emissiveIntensity: 0.5 });
  const lamps = new THREE.Group(), lampsG = new THREE.Group();
  add(new RoundedBoxGeometry(0.003, 0.0055, 0.15, 1, 0.0012), tail, -0.0775, 0.094, 0, 0, 0, 0, lamps); add(new THREE.CylinderGeometry(0.004, 0.004, 0.003, 14), tail, -0.077, 0.127, -0.02, 0, 0, Math.PI / 2, lamps);
  add(new THREE.CylinderGeometry(0.0062, 0.0062, 0.004, 20), go, -0.0805, 0.113, 0.062, 0, 0, Math.PI / 2, lampsG); add(new THREE.CylinderGeometry(0.004, 0.004, 0.003, 14), go, -0.077, 0.113, -0.045, 0, 0, Math.PI / 2, lampsG);
  for (const s of [-1, 1]) add(new RoundedBoxGeometry(0.004, 0.003, 0.003, 1, 0.0008), go, 0.172, 0.112, s * 0.01, 0, 0, 0, lampsG);
  bake(lamps); bake(lampsG); body.add(lamps, lampsG);

  // LiDAR head
  const head = new THREE.Group(); head.position.set(0.232, 0.139, 0);
  { const g = new THREE.LatheGeometry([[0, 0], [0.0255, 0], [0.0262, 0.002], [0.0262, 0.0045], [0.0245, 0.0055], [0.0245, 0.0205], [0.0262, 0.0215], [0.0262, 0.027], [0.024, 0.0295], [0, 0.03]].map(([a, b]) => new THREE.Vector2(a, b)), low ? 24 : 44);
    add(g, M.gloss, 0, 0, 0, 0, 0, 0, head); add(new RoundedBoxGeometry(0.003, 0.009, 0.012, 1, 0.001), go, 0.0235, 0.013, 0, 0, 0, 0, head); add(new THREE.CylinderGeometry(0.0095, 0.0095, 0.0008, 24), M.alu, 0.0, 0.0302, 0, 0, 0, 0, head); add(new RoundedBoxGeometry(0.016, 0.0012, 0.0025, 1, 0.0005), M.red, 0.014, 0.0302, 0, 0, 0, 0, head); }
  bake(head); body.add(head);

  // socket-head screws
  const spots = [];
  for (const x of [0.016, 0.154]) for (const z of [-0.06, 0.06]) spots.push([x, 0.1852, z]);
  for (const x of [-0.034, 0.058, 0.19, 0.25]) for (const z of [-0.044, 0.044]) spots.push([x, 0.0892, z * (x === 0.058 ? 1.42 : x === 0.19 ? 1.3 : 1)]);
  for (const x of [-0.069, -0.041]) for (const z of [-0.084, 0.084]) spots.push([x, 0.1456, z]);
  for (const x of [0.208, 0.256]) for (const z of [-0.0285, 0.0285]) spots.push([x, 0.1178, z]);
  const sg = new THREE.CylinderGeometry(0.0028, 0.0032, 0.0022, 10); const screws = new THREE.InstancedMesh(sg, M.alu, spots.length), m4 = new THREE.Matrix4();
  spots.forEach((p, i) => screws.setMatrixAt(i, m4.makeTranslation(...p))); screws.userData.noShadow = true; body.add(screws);

  // wheels: treaded rubber, white six-hole rims
  const tyreGeo = (() => {
    const r = 0.0375, w = 0.0135, pr = [[0.0255, -w], [0.029, -w - 0.0008], [0.0335, -w - 0.0002], [0.0358, -w + 0.0028], [0.0364, -0.006], [0.0366, 0], [0.0364, 0.006], [0.0358, w - 0.0028], [0.0335, w + 0.0002], [0.029, w + 0.0008], [0.0255, w]];
    const gs = [new THREE.LatheGeometry(pr.map(([a, b]) => new THREE.Vector2(a, b)), low ? 28 : 48).toNonIndexed()];
    const n = low ? 18 : 30;
    for (let i = 0; i < n; i++) for (const [o, off] of [[-0.0088, 0.5], [0, 0], [0.0088, 0.5]]) { const b = new THREE.BoxGeometry(0.0024, 0.0072, 0.0046).toNonIndexed(); b.rotateX(o ? Math.sign(o) * 0.35 : 0); b.translate(r - 0.0012, o, 0); b.rotateY(((i + off) / n) * TAU); gs.push(b); }
    const g = mergeGeometries(gs); g.rotateX(Math.PI / 2); return g;
  })();
  const rimGeo = (() => {
    const s = new THREE.Shape(); s.absarc(0, 0, 0.0262, 0, TAU);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, p = new THREE.Path(); p.absarc(Math.cos(a) * 0.0165, Math.sin(a) * 0.0165, 0.0056, 0, TAU, true); s.holes.push(p); }
    const f = new THREE.ExtrudeGeometry(s, { depth: 0.002, bevelThickness: 0.0009, bevelSize: 0.0009, bevelSegments: 2, curveSegments: low ? 10 : 20 }); f.translate(0, 0, 0.0085);
    const lip = new THREE.TorusGeometry(0.0258, 0.0013, 8, low ? 24 : 44).toNonIndexed(); lip.translate(0, 0, 0.0135);
    const barrel = new THREE.CylinderGeometry(0.0258, 0.0258, 0.026, low ? 20 : 36, 1, true).toNonIndexed(); barrel.rotateX(Math.PI / 2);
    return mergeGeometries([f, lip, barrel]);
  })();
  const hubGeo = (() => { const a = new THREE.CylinderGeometry(0.0062, 0.0062, 0.006, 6).toNonIndexed(); a.rotateX(Math.PI / 2); a.translate(0, 0, 0.0135); const b = new THREE.CylinderGeometry(0.024, 0.024, 0.003, 28).toNonIndexed(); b.rotateX(Math.PI / 2); b.translate(0, 0, -0.004); const c = new THREE.CylinderGeometry(0.003, 0.003, 0.011, 10).toNonIndexed(); c.rotateX(Math.PI / 2); c.translate(0, 0, 0.0135); return mergeGeometries([a, b, c]); })();
  const bandGeo = new THREE.RingGeometry(0.0296, 0.0312, 48, 1, 0, 2.2); { const b = bandGeo.clone().rotateZ(Math.PI); const m = mergeGeometries([bandGeo, b]); bandGeo.copy(m); bandGeo.translate(0, 0, 0.0146); }
  const rubber = std({ color: 0x141416, roughness: 0.88 }), rimMat = M.white.clone(); rimMat.side = THREE.DoubleSide;
  const wheelMeshes = [[tyreGeo, rubber], [rimGeo, rimMat], [hubGeo, M.alu], [bandGeo, M.red]].map(([g, m]) => { const o = new THREE.InstancedMesh(g, m, 4); o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); o.frustumCulled = false; car.add(o); return o; });
  const wheels = [[0, -0.0985], [0, 0.0985], [0.29, -0.0985], [0.29, 0.0985]];
  car.add(body);
  return { car, body, head, tail, go, wheelMeshes, wheels, M };
}

// -------------------------------------------------------------------- piece
export function createObject(theme, { quality = 'high' } = {}) {
  const low = quality === 'low';
  const group = new THREE.Group();
  const lap = buildLap(low ? 0.03 : 0.015);
  const U = {
    uPose: { value: new THREE.Matrix4() }, uInv: { value: new THREE.Matrix4() }, uClip: { value: CLIP }, uFocus: { value: 0 }, uCar: { value: 0 },
    uLen: { value: lap.len }, uSweep: { value: 0 }, uTime: { value: 0 }, uLidar: { value: new THREE.Vector3() },
  };
  const art = canvasTexture(1024, 1024, drawArt);

  // ---- the streaming world
  const world = new THREE.Group(); world.matrixAutoUpdate = false; group.add(world);
  const depth = rollingDepth(U);
  const roadMat = rolling(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), U, { lap: true });
  const { g: roadGeo, per, M: slices } = roadGeometry(lap, low);
  const road = new THREE.Mesh(roadGeo, roadMat);
  // the lap is far bigger than the slab, so anything that measures the piece must see only the cutaway
  const local = new THREE.Vector3();
  const tame = (m) => { m.frustumCulled = false; m.customDepthMaterial = depth; m.getVertexPosition = (i, t) => t.copy(local); m.raycast = () => {}; m.geometry.boundingBox = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3()); m.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.1); world.add(m); };
  tame(road);

  // props along the lap, placed by lap index and lateral offset
  const props = [], banners = [], col = new THREE.Color();
  const put = (geo, i, lat, y, color, kind = 3, dx = 0, spin = 0, gate = false) => {
    const q = lap.w(i), h = lap.h[q] + spin, g = geo.index ? geo.toNonIndexed() : geo, n = g.attributes.position.count;
    g.deleteAttribute('uv'); g.rotateY(h);
    g.translate(lap.x[q] - Math.sin(lap.h[q]) * lat + Math.cos(lap.h[q]) * dx, TOP + y, lap.z[q] - Math.cos(lap.h[q]) * lat - Math.sin(lap.h[q]) * dx);
    col.set(color); const c = new Float32Array(n * 4), a = new Float32Array(n * 4), hh = new Float32Array(n), al = gate ? 0 : lat, ax = lap.x[q] - Math.sin(lap.h[q]) * al, az = lap.z[q] - Math.cos(lap.h[q]) * al;
    for (let j = 0; j < n; j++) { c.set([col.r, col.g, col.b, 1], j * 4); a.set([ax, az, kind, 0], j * 4); hh[j] = gate ? 0.8 : 1.17; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 4)); g.setAttribute('aT', new THREE.BufferAttribute(a, 4)); g.setAttribute('aH', new THREE.BufferAttribute(hh, 1)); props.push(g);
  };
  const rb = (w, h, d, r = 0.006) => new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.1, h / 2.1, d / 2.1));
  { // start gantry
    const L = 0.9, H = 0.84;
    for (const s of [-1, 1]) {
      for (const dx of [-0.028, 0.028]) for (const dz of [-0.028, 0.028]) put(rb(0.011, H, 0.011, 0.002), 0, s * L + dz, H / 2, 0xc3c7cc, 3, dx, 0, true);
      for (let i = 0; i < 9; i++) { const b = rb(0.007, 0.105, 0.007, 0.002); b.rotateX(i % 2 ? 0.55 : -0.55); for (const dx of [-0.028, 0.028]) put(b.clone(), 0, s * L, 0.06 + i * 0.09, 0xc3c7cc, 3, dx, 0, true); }
      put(rb(0.15, 0.03, 0.15, 0.01), 0, s * L, 0.015, 0x222428, 3, 0, 0, true);
    }
    for (const dx of [-0.028, 0.028]) for (const y of [H - 0.13, H]) put(rb(0.012, 0.012, L * 2 + 0.08, 0.003), 0, 0, y, 0xc3c7cc, 3, dx, 0, true);
    put(rb(0.05, 0.125, L * 1.62, 0.006), 0, 0, H - 0.065, 0x15161a, 3, 0, 0, true);
    put(rb(0.03, 0.05, 0.36, 0.006), 0, 0, H - 0.165, 0x101114, 3, -0.045, 0, true);
    for (let i = 0; i < 5; i++) { const c = new THREE.CylinderGeometry(0.018, 0.018, 0.01, 16); c.rotateZ(Math.PI / 2); put(c, 0, (i - 2) * 0.066, H - 0.165, 0x18ff74, 5, -0.062, 0, true); }
    for (const s of [-1, 1]) { // both faces carry the banner
      const g = new THREE.PlaneGeometry(L * 1.58, 0.119), a = g.attributes.uv, [u, v, w, h] = ART.banner;
      for (let i = 0; i < 4; i++) a.setXY(i, (u + a.getX(i) * w) / 1024, 1 - (v + (1 - a.getY(i)) * h) / 1024);
      g.rotateY((s * Math.PI) / 2); g.translate(s * 0.0262, H - 0.065, 0); g.rotateY(lap.h[0]); g.translate(lap.x[0], TOP, lap.z[0]); g.setAttribute('aT', new THREE.Float32BufferAttribute([0, 1, 2, 3].flatMap(() => [lap.x[0], lap.z[0], 3, 0]), 4)); g.setAttribute('aH', new THREE.Float32BufferAttribute([0.8, 0.8, 0.8, 0.8], 1)); banners.push(g);
    }
  }
  for (const { i, lat } of lap.cones) { // esses
    put(new THREE.ConeGeometry(0.043, 0.15, 20, 1), i, lat, 0.082, 0xff5a0a); put(new THREE.CylinderGeometry(0.0225, 0.032, 0.036, 20, 1, true), i, lat, 0.085, 0xf4f3ee); put(rb(0.11, 0.012, 0.11, 0.004), i, lat, 0.007, 0x1b1c20);
  }
  for (let j = 0; j < 12; j++) for (const [dx, y, r] of [[-0.045, 0.011, 0.3], [0, 0.017, 0], [0.045, 0.011, -0.3]]) { const b = rb(0.05, 0.012, 0.094, 0.002); b.rotateZ(r); put(b, lap.bump, (j - 5.5) * 0.094, y, j % 2 ? AMBER : 0x15161a, 3, dx); }
  { // marshal light panels just outside the ducts
    const every = Math.round(2.6 / lap.step);
    for (let i = Math.round(1.6 / lap.step), k = 0; i < lap.N - every / 2; i += every, k++) {
      const s = lap.k[i] > 0.05 ? -1 : lap.k[i] < -0.05 ? 1 : k % 2 ? 1 : -1, lat = s * 0.93;
      put(new THREE.CylinderGeometry(0.007, 0.007, 0.3, 8), i, lat, 0.15, 0xb9bdc2); put(rb(0.09, 0.012, 0.09, 0.004), i, lat, 0.006, 0x1b1c20); put(rb(0.024, 0.1, 0.13, 0.008), i, lat, 0.33, 0x101114, 3, 0, 0.35 * s);
      put(rb(0.029, 0.076, 0.106, 0.001), i, lat, 0.33, 0x18ff74, 5, 0, 0.35 * s);
    }
  }
  const propMesh = new THREE.Mesh(mergeGeometries(props), roadMat); props.forEach((g) => g.dispose()); tame(propMesh);
  const banner = new THREE.Mesh(mergeGeometries(banners), rolling(new THREE.MeshStandardMaterial({ map: art, roughness: 0.55 }), U)); tame(banner); banner.userData.noShadow = true;

  // ---- the slab that frames it
  const weave = canvasTexture(256, 256, drawKeffiyeh); weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }); floorMat.userData.floor = weave; rolling(floorMat, U);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(CLIP + 0.002, 96).rotateX(-Math.PI / 2).translate(0, TOP - 0.004, 0), floorMat); group.add(disc);
    const slab = new THREE.Group(); group.add(slab);
  const anod = new THREE.MeshPhysicalMaterial({ color: 0x131418, roughness: 0.34, metalness: 0.7, clearcoat: 0.6, clearcoatRoughness: 0.2 }), edge = new THREE.MeshStandardMaterial({ color: 0x8f9399, roughness: 0.42, metalness: 0.95 });
  const lathe = (p, m) => slab.add(new THREE.Mesh(new THREE.LatheGeometry(p.map(([a, b]) => new THREE.Vector2(a, b)), low ? 96 : 180), m));
  lathe([[1.16, 0], [1.205, 0], [1.215, 0.008], [1.215, 0.022], [1.236, 0.024], [1.242, 0.03], [1.242, 0.036]], anod);
  lathe([[1.242, 0.142], [1.242, 0.148], [1.238, 0.152]], anod);
  lathe([[1.238, 0.152], [1.25, 0.155], [1.25, 0.172], [1.246, 0.178], [1.212, 0.18], [1.206, 0.176], [1.206, 0.15]], edge);
  // LED ticker round the rim
  const COLS = 1536, ROWS = 24;
  const led = canvasTexture(COLS, ROWS, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, COLS, ROWS); g.textBaseline = 'middle'; g.font = '700 19px "Geist Mono", ui-monospace, "DejaVu Sans Mono", Menlo, monospace';
    const parts = [['JAGP 2027', '#ff2036'], ['JORDAN AUTONOMOUS GRAND PRIX', '#fff4ec'], ['جائزة الأردن الكبرى للقيادة الذاتية', '#ff2036'], ['4\u20135 APR', '#fff4ec'], ['SAME CAR. YOUR CODE.', '#22ff80']];
    const ws = parts.map(([t]) => g.measureText(t).width), k = Math.min(1, (COLS - 60) / ws.reduce((a, b) => a + b)), gap = (COLS - ws.reduce((a, b) => a + b) * k) / parts.length;
    let x = 0; parts.forEach(([t, c], i) => { g.save(); g.translate(x, ROWS / 2 + 1); g.scale(k, 1); g.fillStyle = c; g.fillText(t, 0, 0); g.restore(); x += ws[i] * k + gap; });
  });
  led.wrapS = THREE.RepeatWrapping; led.anisotropy = 1;
  const ledU = { uShift: { value: 0 }, uGain: { value: 1 } };
  const ledMat = new THREE.MeshStandardMaterial({ color: 0x060607, roughness: 0.25, emissive: 0xffffff, emissiveMap: led });
  ledMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, ledU);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n uniform float uShift,uGain;')
      .replace('#include <emissivemap_fragment>', `{ vec2 q=vec2(vEmissiveMapUv.x+uShift,vEmissiveMapUv.y); vec2 n=vec2(${COLS}.,${ROWS}.), c=q*n;
        float f=max(fwidth(c.x),fwidth(c.y)); vec2 snap=(floor(c)+.5)/n; vec3 e=texture2D(emissiveMap,mix(snap,q,smoothstep(.35,.8,f))).rgb;
        float m=1.-smoothstep(.30,.46,length(fract(c)-.5)); m=mix(m*1.9,1.,smoothstep(.35,.8,f)); totalEmissiveRadiance=(e*e*uGain+vec3(.006))*m; }`);
  };
  const ticker = new THREE.Mesh(new THREE.CylinderGeometry(1.236, 1.236, 0.106, low ? 96 : 180, 1, true).translate(0, 0.089, 0), ledMat); ticker.userData.noShadow = true; group.add(ticker);

  // ---- circuit sign
  const sign = new THREE.Group(); sign.position.set(0, 1.46, -1.0); sign.rotation.x = -0.2; group.add(sign);
  const MS = 0.094 / S, mx = (i) => lap.x[lap.w(i)] * MS - 9 * 0.094, my = (i) => -lap.z[lap.w(i)] * MS - 5.05 * 0.094;
  const signU = { uAt: { value: 0 }, uF: U.uFocus };
  {
    const n = low ? 220 : 420, W = 0.026, D = 0.022, prof = [[-1, -1], [-1, 0.75], [-0.78, 1], [0.78, 1], [1, 0.75], [1, -1]];
    const mk = (pr) => { // sweep a small profile round the lap
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= n; i++) { const q = Math.round((i / n) * lap.N), h = lap.h[lap.w(q)]; for (const [a, b] of pr) { pos.push(mx(q) - Math.sin(h) * a * W, my(q) + Math.cos(h) * a * W, b * D); uv.push(i / n, a); } }
      const k = pr.length; for (let i = 0; i < n; i++) for (let j = 0; j < k - 1; j++) { const a = i * k + j, b = a + k; idx.push(a, a + 1, b, a + 1, b + 1, b); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); const f = g.toNonIndexed(); f.computeVertexNormals(); g.dispose(); return f;
    };
    const shell = new THREE.MeshPhysicalMaterial({ color: 0xc80f24, roughness: 0.5, metalness: 0.1, clearcoat: 0.4, clearcoatRoughness: 0.35, side: THREE.DoubleSide });
    sign.add(new THREE.Mesh(mk([[1, -1], [-1, -1], ...prof.slice(1, 2), [-0.7, 1], [-0.62, 0.8], [0.62, 0.8], [0.7, 1], [1, 0.75], [1, -1]]), shell));
    const neon = new THREE.ShaderMaterial({
      uniforms: { ...signU, uTime: U.uTime }, side: THREE.DoubleSide, toneMapped: true,
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 vUv;uniform float uAt,uF;void main(){
        float back=fract(uAt-vUv.x+1.), tr=1.-smoothstep(.0,mix(.10,.42,uF),back); float core=1.-.55*abs(vUv.y)/.62;
        vec3 w=vec3(1.,.93,.88)*mix(.92,.42,uF); vec3 c=mix(w,mix(vec3(1.5,.10,.14),vec3(.08,1.75,.62),uF),tr*tr)*core;
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    });
    const tubeN = new THREE.Mesh(mk([[-0.62, 0.9], [-0.3, 1.06], [0.3, 1.06], [0.62, 0.9]]), neon); tubeN.userData.noShadow = true; sign.add(tubeN);
  }
  const dotMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.6 });
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.036, 20, 14), dotMat); dot.userData.noShadow = true; sign.add(dot);
  { // start mark, stand and plate
    const tick = new THREE.Mesh(rb(0.012, 0.1, 0.012, 0.003), edge); tick.position.set(mx(0), my(0), 0.024); sign.add(tick);
    const stand = new THREE.Group(); group.add(stand);
    for (const s of [-1, 1]) {
      const c = new THREE.CatmullRomCurve3([new THREE.Vector3(s * 0.44, 0.15, -1.165), new THREE.Vector3(s * 0.44, 0.6, -1.165), new THREE.Vector3(s * 0.44, 0.95, -1.14), new THREE.Vector3(s * 0.44, 1.12, -0.955)]);
      stand.add(new THREE.Mesh(new THREE.TubeGeometry(c, 24, 0.0115, 10), edge));
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.04, 20), anod); foot.position.set(s * 0.44, 0.19, -1.165); stand.add(foot);
    }
    const bar = new THREE.Mesh(rb(0.8, 0.09, 0.016, 0.006), anod); bar.position.set(0, 0.86, -1.146); stand.add(bar);
    const pg = new THREE.PlaneGeometry(0.66, 0.0786), a = pg.attributes.uv, [u, v, w, h] = ART.plate; for (let i = 0; i < 4; i++) a.setXY(i, (u + a.getX(i) * w) / 1024, 1 - (v + (1 - a.getY(i)) * h) / 1024);
    const pl = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ map: art, roughness: 0.5, emissive: 0xffffff, emissiveMap: art, emissiveIntensity: 0.35 })); pl.position.set(0, 0.86, -1.1375); stand.add(pl);
    bake(stand);
  }

  // ---- the car
  const C = buildCar(art, low); const rig = new THREE.Group(); rig.rotation.y = NOSE; rig.position.y = TOP; group.add(rig);
  const seat = new THREE.Group(); rig.add(seat); C.car.scale.setScalar(K); C.car.position.x = -0.165 * K; seat.add(C.car);
  // soft contact shadow, so the car sits on the road even where shadow maps are off
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(1.78, 1.0).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, color: 0x000000, opacity: 0.85,
    map: canvasTexture(128, 64, (g) => { const im = g.createImageData(128, 64); for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) { const dx = Math.max(0, Math.abs(x / 127 - 0.5) - 0.27) / 0.2, dy = Math.max(0, Math.abs(y / 63 - 0.5) - 0.2) / 0.27, d = clamp01(1 - Math.hypot(dx, dy)); im.data[(y * 128 + x) * 4 + 3] = 255 * d * d * (3 - 2 * d); } g.putImageData(im, 0, 0); }) }));
  contact.position.y = 0.004; contact.renderOrder = 1; seat.add(contact);

  // LiDAR beam: a shallow cone from the head down to the ducts
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { uSweep: { value: 0 }, uF: U.uFocus }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vQ;void main(){vQ=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec2 vQ;uniform float uSweep,uF;void main(){ float r=length(vQ),b=mod(uSweep-atan(vQ.y,vQ.x),6.2831853);
      float ray=pow(.5+.5*cos(b*90.),18.); float a=exp(-b*2.6)*(.10+.32*ray)+exp(-b*42.)*.9; a*=smoothstep(.98,.55,r)*smoothstep(.06,.14,r)*uF;
      gl_FragColor=vec4(vec3(.06,1.,.45)*a,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const beamGeo = new THREE.RingGeometry(0.07, 0.98, 72, 6).rotateX(-Math.PI / 2); { const p = beamGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, -0.3 * Math.hypot(p.getX(i), p.getZ(i))); }
  const beam = new THREE.Mesh(beamGeo, beamMat); beam.userData.noShadow = true; beam.renderOrder = 3; group.add(beam);

  // ---------------------------------------------------------------- motion
  const at = (arr, s) => { const f = ((s / lap.step) % lap.N + lap.N) % lap.N, i = Math.floor(f), j = (i + 1) % lap.N; return arr[i] + (arr[j] - arr[i]) * (f - i); };
  const head = (s) => { const l = Math.floor(s / lap.len), f = (s - l * lap.len) / lap.step, i = Math.min(lap.N - 1, Math.floor(f)), j = i + 1; const b = j < lap.N ? lap.h[j] : lap.h[0] + TAU; return lap.h[i] + (b - lap.h[i]) * (f - i) + l * TAU; };
  let s = 0.42, v = 0.24, roll = 0, spin = 0, sweep = 0, pitch = 0, last = null, shift = 0;
  const m = new THREE.Matrix4(), rot = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p3 = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const bumpS = lap.bump * lap.step;
  const lift = (x) => { const d = Math.abs(((x - bumpS + lap.len * 1.5) % lap.len) - lap.len / 2); return 0.024 * clamp01(1 - (d - 0.02) / 0.06); };

  function update(time, focus = 0, { dt, reducedMotion = false } = {}) {
    if (dt === undefined) dt = last === null ? 0 : time - last;
    last = time; dt = Math.min(0.05, Math.max(0, dt));
    const f = clamp01(focus);
    if (reducedMotion) { s = 0.42; dt = 0; v = 0; }
    const near = Math.abs(at(lap.k, s + 0.5)) + Math.abs(at(lap.k, s));
    const want = lerp(0.24, 2.05 / (1 + near * 0.55), span(f, 0.15, 0.95));
    v += (want - v) * Math.min(1, dt * 2.2); s += v * dt;
    const S1 = s % lap.len;

    // place the lap under the car
    const h = (head(s - 0.32) + head(s - 0.16) + head(s) + head(s + 0.16) + head(s + 0.32)) / 5, x = at(lap.x, s), z = at(lap.z, s);
    rot.makeRotationY(NOSE - h); world.matrix.copy(rot).multiply(m.makeTranslation(-x, 0, -z)); world.matrixWorldNeedsUpdate = true;
    U.uPose.value.copy(world.matrix); U.uInv.value.copy(world.matrix).invert(); local.set(x, 0.3, z); for (const o of world.children) { o.geometry.boundingBox.min.copy(local); o.geometry.boundingBox.max.copy(local); }
    const first = Math.floor(((S1 - VIEW + lap.len) % lap.len) / lap.step), count = Math.min(slices - 1 - first, Math.ceil((VIEW * 2) / lap.step));
    roadGeo.setDrawRange(first * per, count * per);

    // the car on its line
    const lat = at(lap.line, s), slope = (at(lap.line, s + 0.1) - at(lap.line, s - 0.1)) / 0.2, kk = at(lap.k, s + 0.2);
    const yaw = head(s) - h + Math.atan(slope) + kk * 0.05 * f;
    seat.position.set(-Math.sin(head(s) - h) * lat, 0, -Math.cos(head(s) - h) * lat); seat.rotation.y = yaw;
    const wF = lift(s + 0.125 * K), wR = lift(s - 0.165 * K);
    roll += ((kk * v * v * 0.017) - roll) * Math.min(1, dt * 7); pitch += ((v - want) * 0.022 - pitch) * Math.min(1, dt * 6);
    C.body.rotation.set(roll, 0, pitch + Math.atan((wF - wR) / (0.29 * K))); C.body.position.y = (wF + wR) / 2 / K + (reducedMotion ? 0 : Math.sin(time * 31) * 0.00025 * v);
    spin -= (v * dt) / (0.0375 * K);
    const steer = Math.max(-0.5, Math.min(0.5, kk * 0.5 + slope * 0.5));
    for (let i = 0; i < 4; i++) {
      const [wx, wz] = C.wheels[i], right = wz > 0;
      e.set(0, (i > 1 ? steer : 0) + (right ? 0 : Math.PI), right ? spin : -spin, 'YXZ'); m.compose(p3.set(wx, 0.0382 + (i > 1 ? wF : wR) / K, wz), q.setFromEuler(e), one);
      for (const w of C.wheelMeshes) w.setMatrixAt(i, m);
    }
    for (const w of C.wheelMeshes) w.instanceMatrix.needsUpdate = true;

    // sensing
    const on = reducedMotion ? f : span(f, 0.35, 1);
    sweep = (sweep + dt * lerp(1.4, 5.2, on)) % TAU; C.head.rotation.y = -sweep;
    group.updateMatrixWorld(); p3.set(0, 0.016, 0).applyMatrix4(C.head.matrixWorld); group.worldToLocal(p3); U.uLidar.value.copy(p3); beam.position.copy(p3);
    const face = NOSE + yaw; U.uSweep.value = sweep - face; beamMat.uniforms.uSweep.value = sweep - face; beam.visible = on > 0.01;
    U.uFocus.value = on; U.uCar.value = S1; U.uTime.value = (U.uTime.value + dt) % 1000;
    C.tail.emissiveIntensity = 0.7 + 1.7 * clamp01((v - want) * 2.5) + 0.2 * on; C.go.emissiveIntensity = lerp(0.35, 1.5, on);

    // sign and ticker
    const i = S1 / lap.step; signU.uAt.value = S1 / lap.len; dot.position.set(at(lap.x, i * lap.step) * MS - 0.846, -at(lap.z, i * lap.step) * MS - 0.4747, 0.026);
    dotMat.emissive.setRGB(1, lerp(0.35, 1, 1 - on * 0), lerp(0.3, 0.9, on)); dotMat.emissiveIntensity = lerp(1.4, 2.4, on);
    shift = (shift + dt * lerp(0.006, 0.014, on)) % 1; ledU.uShift.value = shift; ledU.uGain.value = lerp(0.75, 1.7, on);
  }
  update(0, 0, { dt: 0 });
  return { group, update, dispose() { depth.dispose(); weave.dispose(); led.dispose(); disposeTree(group); } };
}
