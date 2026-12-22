// grab.js: Grab&Go, "a phone you can walk into".
//
// A giant phone stands on the pavement and its screen is the door of a real
// little shop. Focus it and an invisible shopper does the whole trip: the QR
// opens the gate, their bag floats in, the ceiling cameras lock on to each
// thing they take, it lands in the bag and in the live cart, and walking out
// through the screen pays. The shop cat is the only one who notices.
//
// Nearly everything shares one material ("uber"): colour, metalness,
// roughness, glow and clearcoat are baked per vertex and all artwork sits in
// one atlas, so the whole shop is a single draw call. The shop light is baked
// into the glow channel; there are no real lights here.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { lerp, smooth, span, rng, clamp01 } from '../kit.js';

export const mood = {
  bg: '#06231F', floor: '#0E3A33',
  key: '#FFF0DC', keyIntensity: 1.9,
  rim: '#A8E8FF', rimIntensity: 0.8,
  fill: '#2C5F58', fillIntensity: 1.1,
  env: 0.8, accent: '#3DF0B8', accentIntensity: 2.2,
};

const TAU = Math.PI * 2;
const C = {
  mint: '#7FE3C4', mintDeep: '#12A884', mintDark: '#0B5C4B', cream: '#FFF1D8', milk: '#FFFDF6',
  coral: '#FF6B57', pink: '#FF8FB8', lemon: '#FFCF3F', sky: '#59B8F0', grape: '#8A6BE0',
  lime: '#A9D644', orange: '#FF8A2B', cocoa: '#6B3A22', black: '#0B0F10', wood: '#C98F55',
};
// Phone and shop, in world units.
const W = 1.34, Y0 = 0.08, Y1 = 2.36, R = 0.24, WALL = 0.06, ZF = 0.12, ZB = -1.12;
const FLOOR = Y0 + WALL + 0.004;
const LEVELS = [0.22, 0.63, 1.04, 1.45];

// ------------------------------------------------------------------- atlas
// One 1024px canvas with every label, sign and print, packed in rows.
function makeAtlas() {
  const S = 1024, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const x = cv.getContext('2d');
  let px = 0, py = 0, rowH = 0;
  const sans = '"Plus Jakarta Sans","Geist",system-ui,"DejaVu Sans",sans-serif';
  const slot = (w, h, draw) => {
    if (px + w + 4 > S) { px = 0; py += rowH + 4; rowH = 0; }
    const X = px + 2, Y = py + 2;
    x.save(); x.translate(X, Y); x.beginPath(); x.rect(0, 0, w, h); x.clip();
    draw(x, w, h); x.restore();
    px += w + 4; rowH = Math.max(rowH, h);
    return [(X + 1) / S, 1 - (Y + h - 1) / S, (X + w - 1) / S, 1 - (Y + 1) / S];
  };
  const text = (s, tx, ty, size, col, w = 800, align = 'center', max) => {
    x.font = `${w} ${size}px ${sans}`; x.textAlign = align; x.textBaseline = 'middle'; x.fillStyle = col; x.fillText(s, tx, ty, max);
  };
  const disc = (cx, cy, r, col) => { x.fillStyle = col; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill(); };
  const rr = (a, b, w, h, r, col) => { x.fillStyle = col; x.beginPath(); x.roundRect(a, b, w, h, r); x.fill(); };
  const fill = (w, h, col) => { x.fillStyle = col; x.fillRect(0, 0, w, h); };
  const u = {};

  u.white = slot(16, 16, (c, w, h) => fill(w, h, '#fff'));
  // the shop sign across the top of the screen
  u.sign = slot(640, 104, (c, w, h) => {
    fill(w, h, C.mintDeep);
    text('Grab&Go', 34, h / 2 + 4, 66, '#FFFFFF', 800, 'left');
    rr(w - 214, h / 2 - 27, 184, 56, 28, 'rgba(255,255,255,.95)');
    disc(w - 191, h / 2 + 1, 9, '#00B86B'); text('Open now', w - 173, h / 2 + 3, 26, '#0B5C4B', 700, 'left', 124);
  });
  // doormat: reads from both sides
  u.mat = slot(340, 190, (c, w, h) => {
    fill(w, h, '#0F6E5A'); x.strokeStyle = '#7FE3C4'; x.lineWidth = 5; x.strokeRect(12, 12, w - 24, h - 24);
    text('WALK IN', w / 2, h * 0.7, 46, C.cream);
    x.save(); x.translate(w / 2, h * 0.3); x.rotate(Math.PI); text('WALK OUT', 0, 0, 46, '#7FE3C4'); x.restore();
    x.fillStyle = 'rgba(0,0,0,.13)'; for (let i = 0; i < w; i += 4) x.fillRect(i, 0, 1.5, h);
  });
  // terrazzo with candy chips
  u.terrazzo = slot(250, 250, (c, w, h) => {
    fill(w, h, '#D9C8A8'); const r = rng(7), cols = [C.coral, C.mintDeep, C.lemon, C.pink, '#FFFFFF', '#B79F78', C.sky, '#A8906A'];
    for (let i = 0; i < 190; i++) {
      x.save(); x.translate(r() * w, r() * h); x.rotate(r() * TAU); x.fillStyle = cols[(r() * cols.length) | 0]; x.globalAlpha = 0.85;
      const s = 2 + r() * r() * 11; x.beginPath(); x.moveTo(-s, -s * 0.5); x.lineTo(s * 0.4, -s * 0.8); x.lineTo(s, s * 0.3); x.lineTo(-s * 0.2, s * 0.8); x.fill(); x.restore();
    }
    x.globalAlpha = 1; x.strokeStyle = '#A08A64'; x.lineWidth = 3; x.strokeRect(0, 0, w, h);
  });
  // ---- product labels (invented, no real brands)
  const L = (name, w, h, d) => { u[name] = slot(w, h, d); };
  L('milk', 120, 150, (c, w, h) => {
    fill(w, h, '#FFFFFF'); x.fillStyle = '#2F7BEA'; x.beginPath(); x.moveTo(0, h * 0.62); x.bezierCurveTo(w * 0.3, h * 0.42, w * 0.6, h * 0.82, w, h * 0.55); x.lineTo(w, h); x.lineTo(0, h); x.fill();
    text('حليب', w / 2, h * 0.24, 40, '#2F7BEA'); text('MILK', w / 2, h * 0.47, 24, '#143A78'); text('1L', w * 0.76, h * 0.86, 26, '#fff');
  });
  L('oil', 120, 100, (c, w, h) => {
    fill(w, h, '#FFE9A8'); x.fillStyle = '#6E8B2A'; x.fillRect(0, 0, w, 10); x.fillRect(0, h - 10, w, 10);
    text('زيت زيتون', w / 2, 34, 23, '#4B611B', 800, 'center', w - 10); disc(w * 0.36, 68, 13, '#6E8B2A'); disc(w * 0.6, 70, 13, '#87A83A'); disc(w * 0.32, 64, 4, '#E8F0B8');
  });
  L('cola', 120, 120, (c, w, h) => { fill(w, h, C.coral); x.fillStyle = '#fff'; x.save(); x.translate(w / 2, h / 2); x.rotate(-0.5); x.fillRect(-100, -13, 200, 26); x.restore(); text('FIZZ', w / 2, h / 2, 27, '#C9311D'); });
  L('soda', 120, 120, (c, w, h) => { fill(w, h, C.mintDeep); disc(w / 2, h / 2, 40, C.lemon); disc(w / 2, h / 2, 33, '#FFF3B8'); text('لَيْم', w / 2, h / 2 + 2, 30, '#0B7B5E'); });
  L('tuna', 120, 40, (c, w, h) => { fill(w, h, C.sky); x.fillStyle = '#fff'; x.fillRect(0, 26, w, 5); text('TUNA', w / 2, 14, 20, '#fff'); });
  L('cereal', 130, 180, (c, w, h) => {
    fill(w, h, C.lemon); x.fillStyle = C.orange; x.beginPath(); x.arc(w / 2, h, 74, Math.PI, 0); x.fill();
    text('OAT', w / 2, 32, 40, '#C6361E'); text('LOOPS', w / 2, 64, 27, '#C6361E');
    x.lineWidth = 9; [[35, 120, C.pink], [66, 104, C.sky], [97, 122, C.lime], [52, 152, '#fff'], [84, 154, C.coral]].forEach(([a, b, k]) => { x.strokeStyle = k; x.beginPath(); x.arc(a, b, 11, 0, TAU); x.stroke(); });
  });
  L('tea', 130, 110, (c, w, h) => { fill(w, h, '#C43B52'); rr(12, 12, w - 24, h - 24, 12, C.cream); text('شاي', w / 2, 46, 40, '#C43B52'); text('TEA', w / 2, 80, 17, '#7A2030'); });
  L('choc', 130, 170, (c, w, h) => { fill(w, h, C.grape); for (let i = 0; i < 6; i++) { x.fillStyle = i % 2 ? '#7655CC' : '#9B7DEB'; x.fillRect(0, i * 30, w, 30); } rr(14, 54, w - 28, 62, 31, C.lemon); text('COCOA', w / 2, 86, 25, '#4A2F9A'); });
  L('chips', 140, 180, (c, w, h) => { fill(w, h, C.pink); disc(w / 2, 98, 52, '#fff'); disc(w / 2 - 12, 102, 30, C.lemon); disc(w / 2 + 14, 92, 26, '#FFB52E'); text('CRISP', w / 2, 28, 32, '#fff'); text('شيبس', w / 2, 163, 22, '#fff'); });
  L('chips2', 140, 180, (c, w, h) => { fill(w, h, C.lime); disc(w / 2, 98, 52, '#fff'); disc(w / 2 - 12, 102, 30, C.lemon); disc(w / 2 + 14, 92, 26, '#FFB52E'); text('CRISP', w / 2, 28, 32, '#245B1C'); text('زعتر', w / 2, 163, 24, '#245B1C'); });
  L('juice', 120, 150, (c, w, h) => { fill(w, h, C.orange); disc(w / 2, h * 0.64, 42, '#FFD9A0'); disc(w / 2, h * 0.64, 35, '#FF9F3A'); x.strokeStyle = '#FFE7C2'; x.lineWidth = 4; for (let i = 0; i < 4; i++) { x.save(); x.translate(w / 2, h * 0.64); x.rotate(i * Math.PI / 4); x.beginPath(); x.moveTo(-33, 0); x.lineTo(33, 0); x.stroke(); x.restore(); } text('عصير', w / 2, 26, 34, '#fff'); });
  L('jam', 120, 70, (c, w, h) => { fill(w, h, '#FFF8E8'); disc(28, 36, 15, C.coral); text('JAM', 78, 38, 28, '#C6361E'); });
  L('yogurt', 120, 70, (c, w, h) => { fill(w, h, '#FFFFFF'); x.fillStyle = C.sky; x.fillRect(0, 48, w, 22); text('لبن', w / 2, 24, 32, '#1E6FA8'); });
  L('water', 120, 60, (c, w, h) => { fill(w, h, '#2B9BE0'); text('ماء', w / 2, 30, 34, '#fff'); });
  L('price', 48, 22, (c, w, h) => { fill(w, h, '#fff'); text('JD', 14, 12, 12, '#0B5C4B'); x.fillStyle = '#0B5C4B'; x.fillRect(26, 7, 16, 9); });
  L('and', 200, 200, (c, w, h) => { x.clearRect(0, 0, w, h); text('&', w / 2, h / 2 + 12, 205, '#FFFFFF', 800); });
  L('paper', 100, 100, (c, w, h) => { fill(w, h, C.cream); x.fillStyle = C.coral; for (let i = 0; i < 100; i += 25) x.fillRect(i, 0, 12, h); });
  // camera tracking boxes with their live tag, for the three things taken
  [['Olive oil', 'JD 8.50'], ['Milk 1L', 'JD 1.10'], ['Bread', 'JD 1.20']].forEach(([n, p], i) => L('track' + i, 200, 250, (c, w, h) => {
    x.clearRect(0, 0, w, h); x.strokeStyle = '#FF4D1A'; x.lineWidth = 11; x.lineCap = 'round'; x.lineJoin = 'round';
    const a = 24, b = 62, e = w - 24, g = h - 8, q = 34;
    [[a, b + q, a, b, a + q, b], [e - q, b, e, b, e, b + q], [a, g - q, a, g, a + q, g], [e - q, g, e, g, e, g - q]].forEach((s) => { x.beginPath(); x.moveTo(s[0], s[1]); x.lineTo(s[2], s[3]); x.lineTo(s[4], s[5]); x.stroke(); });
    rr(0, 0, w, 44, 22, '#0C1F1B'); text(n, 16, 24, 21, '#FFFFFF', 700, 'left', 84); text(p, w - 15, 24, 21, '#7DFFD6', 800, 'right', 78);
  }));
  L('shoe', 56, 110, (c, w, h) => { x.clearRect(0, 0, w, h); x.fillStyle = '#fff'; x.beginPath(); x.ellipse(w / 2, 36, 21, 33, 0, 0, TAU); x.fill(); x.beginPath(); x.ellipse(w / 2, 90, 15, 17, 0, 0, TAU); x.fill(); });

  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return { tex: t, u };
}

// ----------------------------------------------------------------- builder
// Collects triangles with per-vertex colour and fx = metal, rough, glow, coat.
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _m3 = new THREE.Matrix3(), _c = new THREE.Color(), ID = new THREE.Matrix4();
const colCache = new Map();
const col = (s) => { let c = colCache.get(s); if (!c) colCache.set(s, (c = new THREE.Color(s))); return c; };
const FX = {
  paint: [0, 0.38, 0, 0.7], matte: [0, 0.85, 0, 0], card: [0, 0.6, 0, 0.12], metal: [0.35, 0.3, 0, 0.8],
  steel: [1, 0.3, 0, 0], gloss: [0, 0.18, 0, 1], rubber: [0, 0.9, 0, 0], stone: [0, 0.55, 0, 0], floor: [0, 0.4, 0, 0.25],
};
class Build {
  constructor(white) { this.p = []; this.n = []; this.t = []; this.c = []; this.f = []; this.i = []; this.white = white; this.m = ID; this.glow = 0; }
  // glow may be a number or fn(worldPos, worldNormal)
  at(m, glow = this.glow) { this.m = m; this.glow = glow; return this; }
  vert(p, n, u, v, c, fx, glow) {
    _v.set(p[0], p[1], p[2]).applyMatrix4(this.m); _n.set(n[0], n[1], n[2]).applyMatrix3(_m3.getNormalMatrix(this.m)).normalize();
    this.p.push(_v.x, _v.y, _v.z); this.n.push(_n.x, _n.y, _n.z); this.t.push(u, v); this.c.push(c.r, c.g, c.b);
    const g = glow ?? this.glow;
    this.f.push(fx[0], fx[1], typeof g === 'function' ? g(_v, _n) : g, fx[3]);
    return this.p.length / 3 - 1;
  }
  quad(ps, ns, rect, color, fx = FX.card, glow) { // ps counter-clockwise from bottom left
    const r = rect || this.white, c = color.isColor ? color : col(color), one = !Array.isArray(ns[0]);
    const uv = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
    const k = ps.map((p, j) => this.vert(p, one ? ns : ns[j], uv[j][0], uv[j][1], c, fx, glow));
    this.i.push(k[0], k[1], k[2], k[0], k[2], k[3]);
  }
  // any three.js geometry; paint(part, normal) -> colour, rect only for flat faces
  geo(g, color, fx = FX.card, glow, faceRect) {
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, base = this.p.length / 3;
    const flip = this.m.determinant() < 0, w = this.white;
    for (let j = 0; j < P.count; j++) {
      const pos = [P.getX(j), P.getY(j), P.getZ(j)], nor = [N.getX(j), N.getY(j), N.getZ(j)];
      let c = typeof color === 'function' ? color(pos, nor) : color; if (!c.isColor) c = col(c);
      let a = w[0], b = w[1];
      if (faceRect) { const r = faceRect(pos, nor, j); if (r) { a = lerp(r[0], r[2], U.getX(j)); b = lerp(r[1], r[3], U.getY(j)); c = col('#ffffff'); } }
      this.vert(pos, nor, a, b, c, fx, glow);
    }
    const ix = g.index ? g.index.array : null, n = ix ? ix.length : P.count;
    for (let j = 0; j < n; j += 3) { const q = [0, 1, 2].map((d) => base + (ix ? ix[j + d] : j + d)); this.i.push(q[0], flip ? q[2] : q[1], flip ? q[1] : q[2]); }
    g.dispose();
  }
  // Rounded carton. Art goes on the front and back; sides take `color`.
  box(w, h, d, r, color, fx, { art, x = 0, y = 0, z = 0, glow, seg = 1 } = {}) {
    const g = new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.01, h / 2.01, d / 2.01)); g.translate(x, y, z);
    const per = g.attributes.position.count / 6; // sides come in order +x -x +y -y +z -z
    this.geo(g, color, fx, glow, art ? (p, n, j) => (j >= per * 4 ? art : null) : null);
  }
  // Solid of revolution from [radius, y, colour, artRect?] steps. A colour or
  // art on step k covers the band between step k and k + 1.
  spin(steps, seg, fx = FX.gloss, glow) {
    for (let s = 0; s < steps.length - 1; s++) {
      const [r0, y0, color, art, bfx] = steps[s], [r1, y1] = steps[s + 1];
      const sl = Math.atan2(r0 - r1, y1 - y0 || 1e-6), ny = Math.sin(sl), nr = Math.cos(sl), f = bfx || fx;
      for (let k = 0; k < seg; k++) {
        const a0 = (k / seg) * TAU, a1 = ((k + 1) / seg) * TAU, s0 = Math.sin(a0), c0 = Math.cos(a0), s1 = Math.sin(a1), c1 = Math.cos(a1);
        let rect = null;
        if (art) { const u0 = ((k / seg) * 2 + 0.5) % 1, u1 = u0 + 2 / seg; rect = [lerp(art[0], art[2], u0), art[1], lerp(art[0], art[2], u1), art[3]]; }
        this.quad([[r0 * s0, y0, r0 * c0], [r0 * s1, y0, r0 * c1], [r1 * s1, y1, r1 * c1], [r1 * s0, y1, r1 * c0]],
          [[nr * s0, ny, nr * c0], [nr * s1, ny, nr * c1], [nr * s1, ny, nr * c1], [nr * s0, ny, nr * c0]], rect, art ? '#ffffff' : color, f, glow);
      }
    }
  }
  tube(pts, r, seg, color, fx, glow, n = 24) { this.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), n, r, seg), color, fx, glow); }
  // Sweep a profile of [outward offset, depth z] round a rounded rectangle.
  // `keep(point)` can drop parts of the path (the side windows).
  sweep(path, prof, color, fx, glow, keep) {
    const segN = []; // one normal per profile segment, blended across soft corners
    for (let k = 0; k < prof.length - 1; k++) { const dx = prof[k + 1][0] - prof[k][0], dz = prof[k + 1][1] - prof[k][1], l = Math.hypot(dx, dz); segN.push([dz / l, -dx / l]); }
    const soft = (a, b) => (a && b && a[0] * b[0] + a[1] * b[1] > 0.6 ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null);
    for (let j = 0; j < path.length; j++) {
      const A = path[j], B = path[(j + 1) % path.length];
      if (keep && !keep(A, B)) continue;
      for (let k = 0; k < prof.length - 1; k++) {
        const n0 = soft(segN[k - 1], segN[k]) || segN[k], n1 = soft(segN[k], segN[k + 1]) || segN[k];
        const P = (Q, s) => [Q.x + Q.nx * s[0], Q.y + Q.ny * s[0], s[1]], N = (Q, n) => [Q.nx * n[0], Q.ny * n[0], n[1]];
        const c = typeof color === 'function' ? color((A.y + B.y) / 2) : color;
        this.quad([P(A, prof[k]), P(B, prof[k]), P(B, prof[k + 1]), P(A, prof[k + 1])], [N(A, n0), N(B, n0), N(B, n1), N(A, n1)], null, c, fx, glow);
      }
    }
  }
  cap(path, off, z, dir, color, fx, glow) { // flat rounded rectangle facing +z or -z
    const c = [0, 0]; path.forEach((q) => { c[0] += q.x / path.length; c[1] += q.y / path.length; });
    const k = color.isColor ? color : col(color), n = [0, 0, dir], w = this.white, V = (a, b) => this.vert([a, b, z], n, w[0], w[1], k, fx, glow);
    const o = V(c[0], c[1]), ids = path.map((q) => V(q.x + q.nx * off, q.y + q.ny * off));
    ids.forEach((a, j) => { const b = ids[(j + 1) % ids.length]; dir > 0 ? this.i.push(o, a, b) : this.i.push(o, b, a); });
  }
  done() {
    const g = new THREE.BufferGeometry(), F = (a, s) => new THREE.BufferAttribute(new Float32Array(a), s);
    g.setAttribute('position', F(this.p, 3)); g.setAttribute('normal', F(this.n, 3)); g.setAttribute('uv', F(this.t, 2));
    g.setAttribute('color', F(this.c, 3)); g.setAttribute('aFx', F(this.f, 4)); g.setIndex(this.i);
    return g;
  }
}
// Counter-clockwise outline of a rounded rectangle with outward normals.
function rrPath(x0, y0, x1, y1, r, seg, breaks = []) {
  const out = [], arc = (cx, cy, a0) => { for (let i = 0; i <= seg; i++) { const a = a0 + (i / seg) * Math.PI / 2, nx = Math.cos(a), ny = Math.sin(a); out.push({ x: cx + nx * r, y: cy + ny * r, nx, ny }); } };
  arc(x1 - r, y0 + r, -Math.PI / 2); for (const b of breaks) out.push({ x: x1, y: b, nx: 1, ny: 0 });
  arc(x1 - r, y1 - r, 0); arc(x0 + r, y1 - r, Math.PI / 2);
  for (const b of [...breaks].reverse()) out.push({ x: x0, y: b, nx: -1, ny: 0 });
  arc(x0 + r, y0 + r, Math.PI);
  return out;
}
const M = (x = 0, y = 0, z = 0, ry = 0, s = 1, rx = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s));

// ---------------------------------------------------------------- products
// Each stands on y = 0, front to +z. Returned width is used to space shelves.
function products(u, seg) {
  const can = (art, top) => (b) => b.spin([[0, 0, '#C9D2D4'], [0.042, 0, '#C9D2D4'], [0.049, 0.01, '#fff', art], [0.049, 0.132, top], [0.041, 0.146, '#DDE5E6'], [0.038, 0.142, '#B8C2C4'], [0, 0.142, '#B8C2C4']], seg, FX.gloss);
  const bottle = (glass, cap, art, liquidTop = 0.17) => (b) => b.spin([[0, 0, glass], [0.045, 0, glass], [0.049, 0.012, glass], [0.049, 0.04, '#fff', art, FX.card], [0.049, 0.125, glass], [0.047, 0.15, glass], [0.022, 0.2, glass], [0.018, 0.232, cap], [0.022, 0.234, cap], [0.022, 0.268, cap], [0, 0.268, cap]], seg, FX.gloss);
  const jar = (fillC, lid, art) => (b) => b.spin([[0, 0, fillC], [0.05, 0, fillC], [0.056, 0.014, fillC], [0.056, 0.03, '#fff', art, FX.card], [0.056, 0.085, fillC], [0.05, 0.105, lid], [0.054, 0.106, lid], [0.054, 0.132, lid], [0.048, 0.138, lid], [0, 0.138, lid]], seg, FX.gloss);
  const carton = (w, h, d, side, art) => (b) => b.box(w, h, d, 0.008, side, FX.card, { art, y: h / 2 });
  const gable = (side, art, cap) => (b) => { // milk and juice cartons
    const w = 0.108, d = 0.1, h = 0.19, t = 0.055;
    b.box(w, h, d, 0.006, side, FX.card, { art, y: h / 2 });
    const a = w / 2 - 0.004, e = d / 2 - 0.004, s = Math.hypot(e, t), ny = e / s, nz = t / s;
    b.quad([[-a, h, e], [a, h, e], [a, h + t, 0], [-a, h + t, 0]], [0, ny, nz], null, side); b.quad([[a, h, -e], [-a, h, -e], [-a, h + t, 0], [a, h + t, 0]], [0, ny, -nz], null, side);
    for (const k of [1, -1]) { const q = [[k * a, h, k * e], [k * a, h, -k * e], [k * a, h + t, 0], [k * a, h + t, 0]]; b.quad(q, [k, 0, 0], null, side); }
    b.box(w - 0.008, 0.026, 0.008, 0.003, side, FX.card, { y: h + t + 0.008 });
    const m = b.m; b.at(m.clone().multiply(M(0, h + t * 0.5, e * 0.5, 0, 1, Math.atan2(e, t) * 0.9)));
    b.spin([[0.018, 0, cap], [0.018, 0.02, cap], [0, 0.02, cap]], 12, FX.gloss); b.at(m);
  };
  const pouch = (color, art) => (b) => { // crisp packet: a pillow with crimped ends
    const w = 0.17, h = 0.22, n = 7, sh = (a, c, k) => { const e = Math.sin(clamp01((c - 0.06) / 0.88) * Math.PI), q = Math.sin(a * Math.PI); return [(a - 0.5) * w * (1 - 0.06 * e), c * h, k * (0.004 + 0.036 * Math.sqrt(e) * Math.pow(q, 0.6)) + 0.002 * Math.sin(a * 19 + c * 7) * e]; };
    for (const k of [1, -1]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a0 = i / n, a1 = (i + 1) / n, c0 = j / n, c1 = (j + 1) / n, nn = (a, c) => { const p = sh(a, c, k), q = sh(a + 0.02, c, k), s = sh(a, c + 0.02, k), v = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).cross(new THREE.Vector3(s[0] - p[0], s[1] - p[1], s[2] - p[2])).normalize().multiplyScalar(k); return [v.x, v.y, v.z]; };
      const cs = k > 0 ? [[a0, c0], [a1, c0], [a1, c1], [a0, c1]] : [[a1, c0], [a0, c0], [a0, c1], [a1, c1]], f = (v) => (k > 0 ? v : 1 - v);
      b.quad(cs.map(([a, c]) => sh(a, c, k)), cs.map(([a, c]) => nn(Math.min(a, 0.98), Math.min(c, 0.98))), [lerp(art[0], art[2], f(cs[0][0])), lerp(art[1], art[3], c0), lerp(art[0], art[2], f(cs[1][0])), lerp(art[1], art[3], c1)], '#ffffff', FX.gloss);
    }
  };
  const loaf = (b) => { // bread in a striped paper sleeve
    const g = new THREE.SphereGeometry(0.05, seg, 12); g.scale(1, 3.3, 0.82); g.translate(0, 0.165, 0);
    b.geo(g, (p) => _c.set('#E0A052').lerp(col('#A8602A'), clamp01(0.5 + 0.5 * Math.sin(p[1] * 105 + p[0] * 26)) * 0.65), FX.matte);
    b.spin([[0.04, 0, '#fff', u.paper], [0.058, 0.14, '#fff', u.paper], [0.054, 0.142, C.cream]], seg, FX.matte);
  };
  return {
    cola: [0.112, can(u.cola, '#C9311D')], soda: [0.112, can(u.soda, '#FFCF3F')],
    tuna: [0.128, (b) => { for (const y of [0, 0.052, 0.104]) { b.spin([[0.052, y, '#C9D2D4'], [0.057, y + 0.005, '#fff', u.tuna], [0.057, y + 0.043, '#DDE5E6'], [0.053, y + 0.049, '#DDE5E6'], [0, y + 0.046, '#DDE5E6']], seg, FX.gloss); } }],
    milk: [0.122, gable('#FFFFFF', u.milk, '#2F7BEA')], juice: [0.122, gable(C.orange, u.juice, '#FFFFFF')],
    oil: [0.112, bottle('#5C7A1E', '#E8B830', u.oil)], water: [0.112, bottle('#A8DDF5', '#2B9BE0', u.water)], squash: [0.112, bottle('#FF7FA6', '#FFFFFF', u.jam)],
    jam: [0.126, jar('#D93A3A', '#FFCF3F', u.jam)], honey: [0.126, jar('#F2A71E', '#12A884', u.jam)], yogurt: [0.126, jar('#FFFFFF', '#59B8F0', u.yogurt)],
    cereal: [0.17, carton(0.155, 0.235, 0.06, C.lemon, u.cereal)], tea: [0.142, carton(0.13, 0.11, 0.09, '#C43B52', u.tea)], choc: [0.142, carton(0.13, 0.18, 0.045, C.grape, u.choc)],
    chips: [0.178, pouch(C.pink, u.chips)], chips2: [0.178, pouch(C.lime, u.chips2)], loaf: [0.13, loaf],
  };
}

// ----------------------------------------------------------------- the trip
// One loop, in seconds.
const T = { loop: 15.5, scan: 1.25, lift: [0.95, 1.75], walkIn: [1.5, 3.9], cross: [5.4, 6.3], out: [8.95, 11.3], down: [11.2, 11.8], sink: [14, 14.8], stock: [14.6, 15.4] };
const PICKS = [ // shelf position, when it leaves, how long it flies, where it sits in the bag, tilt
  { type: 'oil', at: [-0.38, LEVELS[2] + 0.022, -0.92], t0: 4.0, dur: 1.45, slot: [-0.065, 0.19, 0.035], tilt: 0.09, box: [0.3, 0.33], price: 8.5, name: 'Olive oil', color: '#6E8B2A' },
  { type: 'milk', at: [0, LEVELS[2] + 0.022, -0.92], t0: 6.2, dur: 1.35, slot: [0.058, 0.18, 0.03], tilt: -0.04, box: [0.3, 0.33], price: 1.1, name: 'Milk 1L', color: '#2F7BEA' },
  { type: 'loaf', at: [0.38, LEVELS[2] + 0.022, -0.92], t0: 7.8, dur: 1.2, slot: [0.0, 0.2, -0.04], tilt: 0.06, box: [0.3, 0.4], price: 1.2, name: 'Bread', color: '#E0A052' },
];
const BAG_H = 0.4, PIVOT = 0.56, GROUND = Y0 + 0.004;
const P0 = [0.44, 0.8], A = [-0.17, -0.42], B = [0.2, -0.42];
const curve = (pts) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
const IN = curve([P0, [0.3, 0.52], [0.08, 0.2], [-0.04, -0.12], A]), ACROSS = curve([A, [0.02, -0.33], B]), OUT = curve([B, [0.1, -0.12], [0.02, 0.2], [0.2, 0.56], P0]);
const gait = (v) => { v = clamp01(v); return v < 0.5 ? 2 * v * v * (1.6 - 1.2 * v) * 1 : 1 - 2 * (1 - v) * (1 - v) * (1.6 - 1.2 * (1 - v)); }; // soft start and stop, steady middle

export function createObject(theme, { quality = 'high' } = {}) {
  const low = quality === 'low';
  const SEG = low ? 10 : 16, ARC = low ? 6 : 12;
  const group = new THREE.Group(), own = [];
  const keep = (x) => (own.push(x), x);
  const { tex, u } = makeAtlas(); keep(tex);
  const accent = theme?.colors?.accent || '#FF4D00';

  // ---- materials
  const shop = { value: 0.6 }; // 0..1, how far the shop lights are up
  const Base = low ? THREE.MeshStandardMaterial : THREE.MeshPhysicalMaterial;
  const uber = keep(new Base({ map: tex, vertexColors: true, roughness: 1, metalness: 1, ...(low ? {} : { clearcoat: 1, clearcoatRoughness: 0.08 }) }));
  uber.onBeforeCompile = (s) => {
    s.uniforms.uShop = shop;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aFx; varying vec4 vFx; varying float vWy;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFx = aFx; vWy = (modelMatrix * vec4(transformed, 1.)).y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vFx; varying float vWy; uniform float uShop;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vFx.y;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vFx.x;')
      // baked shop light; it climbs from the floor to the ceiling when switched on
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float up = mix(.42, .84, smoothstep(0., .5, uShop * 3. - vWy));
        totalEmissiveRadiance = diffuseColor.rgb * vFx.z * up * vec3(1., .965, .89);
        diffuseColor.rgb *= 1. - .75 * min(vFx.z, 1.);`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat = vFx.w;\n#endif')
      // lights outside must not sparkle on stock that is indoors
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        float indoors = 1. - .92 * smoothstep(.08, .2, vFx.z);
        reflectedLight.directSpecular *= indoors;
        #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect *= indoors;
        #endif`);
  };
  uber.customProgramCacheKey = () => 'grab-uber' + quality;
  const add = (b, parent = group, mat = uber) => { const o = new THREE.Mesh(keep(b.done()), mat); parent.add(o); return o; };
  const build = () => new Build(u.white.map((v, i) => (u.white[i % 2] + u.white[(i % 2) + 2]) / 2));

  // ================================================================ static
  const S = build();
  const P = products(u, SEG);

  // ---- pavement: a rounded terrazzo slab in a mint tray
  const slab = rrPath(-1.23, -1.23, 1.23, 1.23, 0.36, ARC);
  const lay = new THREE.Matrix4().makeRotationX(-Math.PI / 2); // sweep's z becomes up
  // warm light falling out of the door, plus soft contact shade under things
  const spill = (p, n) => { const dz = p.z - ZF, a = Math.abs(p.x) / (0.5 + Math.max(0, dz) * 0.45); return dz < 0 ? 0 : 0.3 * Math.exp(-dz * 1.9) * smooth(1.35 - a) * clamp01(n.y); };
  S.at(lay, 0);
  S.sweep(slab, [[-0.03, 0], [0, 0.008], [0, 0.045], [-0.012, 0.057], [-0.03, 0.06]], '#63D2B0', FX.stone);
  S.sweep(slab, [[-0.03, 0.05], [-0.03, 0.072], [-0.038, 0.08], [-0.06, 0.08]], '#E9D9B8', FX.stone);
  S.at(ID, spill);
  { // paving tiles, clipped to the rounded corners
    const n = 6, s = (1.17 * 2) / n, r = rng(3), corner = 0.3, sub = low ? 2 : 4;
    const inside = (x, z) => { const e = 1.172, dx = Math.abs(x) - (e - corner), dz = Math.abs(z) - (e - corner); if (dx > 0 && dz > 0) { const l = Math.hypot(dx, dz); if (l > corner) return [Math.sign(x) * (e - corner + (dx / l) * corner), Math.sign(z) * (e - corner + (dz / l) * corner)]; } return [x, z]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const q = (r() * 4) | 0, t = 0.9 + r() * 0.1, tint = new THREE.Color(t, t, t);
      for (let a = 0; a < sub; a++) for (let b = 0; b < sub; b++) {
        const at = (fa, fb) => { const [x, z] = inside(-1.17 + (i + fa / sub) * s, 1.17 - (j + fb / sub) * s); return [x, Y0 + 0.0005, z]; };
        let U = [a / sub, b / sub, (a + 1) / sub, (b + 1) / sub]; if (q & 1) U = [U[2], U[1], U[0], U[3]]; if (q & 2) U = [U[0], U[3], U[2], U[1]];
        const k = u.terrazzo;
        S.quad([at(a, b), at(a + 1, b), at(a + 1, b + 1), at(a, b + 1)], [0, 1, 0], [lerp(k[0], k[2], U[0]), lerp(k[1], k[3], U[1]), lerp(k[0], k[2], U[2]), lerp(k[1], k[3], U[3])], tint, FX.stone);
      }
    }
  }

  // ---- the phone: slab in front, shop behind it, back plate with cameras
  const brk = [Y0 + R + 0.05, Y1 - R - 0.05];
  const body = rrPath(-W / 2, Y0, W / 2, Y1, R, ARC, brk);
  const shellC = (y) => _c.set('#9FEBD2').lerp(col('#63D9B6'), clamp01((Y1 - y) / (Y1 - Y0))).clone();
  const solid = (a, b) => !(Math.abs(a.nx) === 1 && Math.abs(b.nx) === 1 && a.x === b.x && Math.min(a.y, b.y) >= brk[0] - 1e-6 && Math.max(a.y, b.y) <= brk[1] + 1e-6);
  S.at(ID, 0);
  // front slab with a polished rounded edge
  S.sweep(body, [[-0.02, ZF - 0.18], [-0.006, ZF - 0.176], [0, ZF - 0.162], [0, ZF - 0.03], [-0.004, ZF - 0.014], [-0.014, ZF - 0.004], [-0.028, ZF]], shellC, FX.metal);
  S.sweep(body, [[-0.028, ZF], [-0.032, ZF - 0.003], [-0.058, ZF - 0.003], [-0.062, ZF - 0.012]], C.black, FX.gloss); // bezel
  S.sweep(body, [[-WALL, ZF - 0.012], [-WALL, ZB + 0.06]], (y) => (y < 0.4 ? col('#E8F6EC') : col(C.cream)), FX.matte, (p, n) => 0.42 + 0.25 * clamp01(-n.y) + 0.12 * clamp01(p.z + 0.9), solid); // inside skin
  // shop shell: everything but the side windows, then window frames
  S.sweep(body, [[-0.022, ZB + 0.13], [-0.022, ZF - 0.17]], shellC, FX.metal, 0, solid);
  for (const sx of [1, -1]) {
    const fr = rrPath(0, brk[0] - 0.02, ZF - ZB - 0.3, brk[1] + 0.02, 0.07, 6);
    S.at(new THREE.Matrix4().makeRotationY(sx * Math.PI / 2).setPosition(sx * (W / 2 - 0.022), 0, sx > 0 ? ZF - 0.165 : ZB + 0.135), 0);
    S.sweep(fr, [[0.03, -0.03], [0.03, 0.004], [0.022, 0.01], [-0.012, 0.01], [-0.02, 0.002], [-0.02, -0.035]], C.milk, FX.paint);
  }
  S.at(ID, 0);
  // back slab and plate
  S.sweep(body, [[-0.05, ZB], [-0.022, ZB + 0.006], [-0.004, ZB + 0.022], [0, ZB + 0.045], [0, ZB + 0.12], [-0.02, ZB + 0.134]], shellC, FX.metal);
  S.cap(body, -0.05, ZB, -1, '#8DEBCF', FX.paint);
  S.cap(body, -WALL, ZB + 0.06, 1, C.cream, FX.matte, 0.5);
  { // candy-stripe wallpaper, washed by the shelf lights
    const n = 13, w = (W / 2 - WALL) * 2 - 0.02, m = low ? 10 : 22, y0 = 0.3, y1 = 2.0;
    const wash = (p) => { let g = 0.3; for (const y of LEVELS) if (p.y < y) { g += 0.42 * Math.exp(-(y - p.y) / 0.16); break; } return p.y > LEVELS[3] ? 0.3 + 0.3 * clamp01((p.y - LEVELS[3]) / 0.5) : g; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const a = -w / 2 + (i / n) * w, b = a + w / n, c = lerp(y0, y1, j / m), d = lerp(y0, y1, (j + 1) / m), z = ZB + 0.0615; S.quad([[a, c, z], [b, c, z], [b, d, z], [a, d, z]], [0, 0, 1], null, i % 2 ? '#FFB9CC' : '#FFF0DA', FX.matte, wash); }
  }
  { // camera island on the back, wordmark tile below
    const bump = rrPath(-0.23, 1.68, 0.33, 2.2, 0.13, 8); const back = new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, ZB);
    S.at(back.clone().multiply(M(0.22, 0, 0)), 0);
    S.sweep(bump, [[0.012, 0], [0, 0.03], [-0.02, 0.042]], C.mint, FX.metal); S.cap(bump, -0.02, 0.042, 1, '#74DDBE', FX.paint);
    for (const [x, y, r] of [[-0.08, 2.06, 0.1], [-0.08, 1.82, 0.1], [0.17, 1.94, 0.1]]) {
      S.at(back.clone().multiply(M(x + 0.22, y, 0.04, 0, 1, Math.PI / 2)), 0);
      S.spin([[r, 0, '#BFEFE0'], [r, 0.04, '#E9FFF7'], [r * 0.86, 0.046, '#0A0D0E'], [r * 0.8, 0.03, '#0A0D0E'], [r * 0.45, 0.024, '#0E2C38'], [r * 0.25, 0.028, '#2B6E8A'], [0, 0.03, '#8FE3FF']], 28, FX.metal);
    }
    S.at(back.clone().multiply(M(0.39, 2.12, 0.042, 0, 1, Math.PI / 2)), 0); S.spin([[0.03, 0, C.cream], [0.028, 0.006, '#FFF6D8'], [0, 0.007, '#FFF6D8']], 16, FX.gloss, 0.5);
    S.at(back, 0); const tile = rrPath(-0.2, 0.72, 0.2, 1.12, 0.1, 8); S.sweep(tile, [[0, 0], [-0.004, 0.008], [-0.012, 0.01]], C.mintDeep, FX.paint); S.cap(tile, -0.012, 0.01, 1, C.mintDeep, FX.paint);
    { const w = 0.022, z = 0.013; for (const [x, y, a, b] of [[0, 0.92, 0.11, w], [0, 0.92, w, 0.11]]) S.quad([[x - a, y - b, z], [x + a, y - b, z], [x + a, y + b, z], [x - a, y + b, z]], [0, 0, 1], null, C.milk, FX.paint); }
  }
  { // the sign again on the roof, for whoever looks down from the overview
    const m = lay.clone().setPosition(0, Y1, -0.49), w = 0.47, h = w * 104 / 640, plate = rrPath(-0.52, -0.13, 0.52, 0.13, 0.09, 8);
    S.at(m, 0); S.sweep(plate, [[0.012, -0.01], [0.008, 0.01], [0, 0.016]], C.milk, FX.paint); S.cap(plate, 0, 0.016, 1, C.mintDeep, FX.paint);
    S.quad([[-w, -h, 0.018], [w, -h, 0.018], [w, h, 0.018], [-w, h, 0.018]], [0, 0, 1], u.sign, '#ffffff', FX.paint, 0.25);
  }
  // side buttons
  S.at(ID, 0);
  for (const [x, y, h] of [[W / 2, 1.6, 0.3], [-W / 2, 1.78, 0.17], [-W / 2, 1.53, 0.17]]) S.box(0.022, h, 0.05, 0.01, '#BDF3E1', FX.metal, { x, y, z: ZF - 0.095, seg: 2 });

  // ---- inside: checkered floor, light panel, header sign
  const inX = W / 2 - WALL, inZ = ZB + 0.062;
  const floorGlow = (p) => 0.2 + 0.2 * smooth((p.z + 1.05) / 0.9) * smooth(1.25 - Math.abs(p.x) / 0.5);
  S.at(ID, floorGlow);
  { const nx = 8, nz = 7, tw = (inX * 2 - 0.1) / nx, td = (ZF - 0.02 - inZ) / nz; for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const x = -inX + 0.05 + i * tw, z = inZ + (j + 1) * td; S.quad([[x, FLOOR, z], [x + tw, FLOOR, z], [x + tw, FLOOR, z - td], [x, FLOOR, z - td]], [0, 1, 0], null, (i + j) % 2 ? '#5FCFAE' : '#E9E6D6', FX.floor); } }
  for (const x of [-0.3, 0, 0.3]) S.at(ID, 0).box(0.05, 0.02, 0.78, 0.009, '#FFFFFF', FX.matte, { x, y: Y1 - WALL - 0.03, z: -0.5, glow: 2 });
  // doormat, ramped from the pavement over the sill
  { const a = 0.42, z0 = ZF - 0.02, z1 = 0.56, y1 = Y0 + 0.012, y0 = FLOOR + 0.008; S.at(ID, (p, n) => 0.1 + spill(p, n) * 0.8);
    S.quad([[-a, y1, z1], [a, y1, z1], [a, y0, z0], [-a, y0, z0]], [0, 0.99, 0.12], u.mat, '#ffffff', FX.rubber);
    S.quad([[-a, Y0, z1 + 0.012], [a, Y0, z1 + 0.012], [a, y1, z1], [-a, y1, z1]], [0, 0.6, 0.8], null, '#0B4C3E', FX.rubber);
    for (const k of [1, -1]) S.quad(k > 0 ? [[a, Y0, z1], [a, Y0, z0], [a, y0, z0], [a, y1, z1]] : [[-a, Y0, z0], [-a, Y0, z1], [-a, y1, z1], [-a, y0, z0]], [k, 0, 0], null, '#0B4C3E', FX.rubber); }
  // header: the app bar is the shop sign, with the phone's island above it
  { const top = rrPath(-inX, 1.0, inX, Y1 - WALL, R - WALL, ARC).filter((q) => q.y > 1.5), yb = 2.0, z = ZF - 0.03; const path = [{ x: inX, y: yb, nx: 1, ny: 0 }, ...top, { x: -inX, y: yb, nx: -1, ny: 0 }];
    S.at(ID, 0.55); S.cap(path, 0, z, 1, C.mintDeep, FX.paint, 0.4); S.cap(path, 0, z - 0.03, -1, C.cream, FX.matte, 0.5);
    S.quad([[-inX, yb, z - 0.03], [inX, yb, z - 0.03], [inX, yb, z], [-inX, yb, z]], [0, -1, 0], null, '#FFFFFF', FX.matte, 1.6);
    const h = 0.185; S.quad([[-h * 640 / 104 / 2, yb + 0.012, z + 0.003], [h * 640 / 104 / 2, yb + 0.012, z + 0.003], [h * 640 / 104 / 2, yb + 0.012 + h, z + 0.003], [-h * 640 / 104 / 2, yb + 0.012 + h, z + 0.003]], [0, 0, 1], u.sign, '#ffffff', FX.paint, 0.4);
    S.cap(rrPath(-0.13, Y1 - WALL - 0.085, 0.13, Y1 - WALL - 0.025, 0.0299, 8), 0, ZF - 0.024, 1, C.black, FX.matte, 0); }
  // ---- shelves and stock
  const lit = (yTop, f) => (p, n) => { const led = Math.exp(-Math.max(0, yTop - p.y) / 0.17), face = clamp01(n.x * f[0] + n.y * 0.55 + n.z * f[1]); return (0.3 + 0.5 * led) * (0.55 + 0.65 * face); };
  const shelf = (m, w, d, f, rows) => LEVELS.forEach((y, l) => {
    const above = LEVELS[l + 1] ?? y + 0.42;
    S.at(m, lit(above, f));
    S.box(w, 0.022, d, 0.006, '#FFFFFF', FX.paint, { y: y + 0.011, z: d / 2 });
    S.box(w, 0.036, 0.012, 0.004, [C.mintDeep, C.coral, C.lemon, C.mintDeep][l], FX.paint, { y: y + 0.008, z: d + 0.004, glow: 0.55 });
    S.box(w - 0.04, 0.008, 0.012, 0.003, '#FFFFFF', FX.matte, { y: y - 0.006, z: d - 0.03, glow: 1.7 }); // LED strip under the lip
    let x = -w / 2 + 0.03;
    for (const [type, count, z = d * 0.55] of rows[l]) {
      const [pw, make] = P[type];
      for (let k = 0; k < count; k++) {
        if (make && type !== 'gap') { S.at(m.clone().multiply(M(x + pw / 2, y + 0.022, z + ((k * 37) % 3) * 0.004, (((k * 53 + l * 17) % 7) - 3) * 0.022)), lit(above, f)); make(S); }
        x += pw;
      }
      S.at(m, 0.6); S.quad([[x - pw * count / 2 - 0.028, y - 0.006, d + 0.0115], [x - pw * count / 2 + 0.028, y - 0.006, d + 0.0115], [x - pw * count / 2 + 0.028, y + 0.022, d + 0.0115], [x - pw * count / 2 - 0.028, y + 0.022, d + 0.0115]], [0, 0, 1], u.price, '#ffffff', FX.card);
      x += 0.008;
    }
  });
  P.gap = [0.14, null];
  shelf(M(0, 0, inZ), inX * 2 - 0.02, 0.24, [0, 0.8], [
    [['juice', 3], ['cereal', 2], ['tuna', 3]],
    [['cola', 3], ['soda', 2], ['juice', 2], ['jam', 2]],
    [['squash', 1], ['gap', 1], ['oil', 2], ['gap', 1], ['water', 2], ['gap', 1]],
    [['chips', 2], ['cereal', 2], ['chips2', 2]]]);
  const L1 = [[['water', 3], ['squash', 2], ['oil', 1]], [['jam', 2], ['honey', 2], ['yogurt', 1]], [['choc', 2], ['tea', 2]], [['cola', 3], ['soda', 2]]];
  const R1 = [[['cereal', 2], ['choc', 2]], [['yogurt', 2], ['milk', 3]], [['soda', 3], ['cola', 2]], [['tea', 2], ['honey', 2]]];
  shelf(M(-inX + 0.004, 0, -0.46, Math.PI / 2), 0.7, 0.17, [0.8, 0], L1);
  shelf(M(inX - 0.004, 0, -0.46, -Math.PI / 2), 0.7, 0.17, [-0.8, 0], R1);
  for (const sx of [-1, 1]) for (const z of [-0.8, -0.12]) S.at(ID, 0.3).box(0.018, 1.75, 0.018, 0.005, C.milk, FX.paint, { x: sx * (inX - 0.012), y: FLOOR + 0.87, z });

  // ---- camera rail on the ceiling
  S.at(ID, 0.25).box(1.0, 0.022, 0.03, 0.008, '#DDEFE8', FX.paint, { y: 1.985, z: -0.02 });
  const camAt = [[-0.34, 1.9, -0.02], [0.34, 1.9, -0.02]];
  for (const c of camAt) S.box(0.018, 0.07, 0.018, 0.005, '#DDEFE8', FX.paint, { x: c[0], y: 1.95, z: c[2] });

  // ---- outside, left: a stepped fruit stand
  const fr = rng(21), ico = low ? 1 : 2;
  const crate = (x, y, z, fruit, n) => {
    S.at(M(x, y, z, 0.08, 1, 0.24), 0.03);
    const w = 0.42, d = 0.28, h = 0.12;
    S.box(w, 0.014, d, 0.004, '#A9713C', FX.matte, { y: 0.007 });
    for (const k of [0.03, 0.09]) { for (const s of [1, -1]) { S.box(w, 0.045, 0.014, 0.004, C.wood, FX.matte, { y: k, z: s * d / 2 }); S.box(0.014, 0.045, d, 0.004, '#B97F47', FX.matte, { y: k, x: s * w / 2 }); } }
    for (const a of [1, -1]) for (const b2 of [1, -1]) S.box(0.026, h, 0.026, 0.005, '#8F5C2E', FX.matte, { y: h / 2, x: a * (w / 2 - 0.018), z: b2 * (d / 2 - 0.018) });
    const m = S.m;
    for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < 2; k++) {
      if (k && (i === n[0] - 1 || j === n[1] - 1)) continue;
      const r = fruit.r * (0.94 + fr() * 0.12), g = new THREE.IcosahedronGeometry(r, ico); if (fruit.sy) g.scale(1, fruit.sy, 1);
      // Icosahedron normals are already radial, so fruit shades smooth
      const px = ((i + 0.5 + k * 0.5) / n[0] - 0.5) * (w - 0.05), pz = ((j + 0.5 + k * 0.5) / n[1] - 0.5) * (d - 0.05), ca = col(fruit.c), cb = col(fruit.c2);
      S.at(m.clone().multiply(M(px, 0.06 + k * fruit.r * 1.25 + fr() * 0.006, pz, fr() * 6, 1, fr() * 0.6, fr() * 0.6)), 0.05);
      S.geo(g, (p) => _c.copy(ca).lerp(cb, clamp01(p[1] / r * 0.6 + 0.3)), FX.paint);
      S.spin([[0.007, r * (fruit.sy || 1) - 0.004, '#4F7A2A'], [0.004, r * (fruit.sy || 1) + 0.008, '#4F7A2A'], [0, r * (fruit.sy || 1) + 0.008, '#4F7A2A']], 5, FX.matte);
    }
  };
  const fx0 = -0.9;
  crate(fx0, 0.24, 0.8, { r: 0.05, c: '#FF7A1A', c2: '#FFA23A' }, [4, 3]);
  crate(fx0, 0.42, 0.46, { r: 0.047, c: '#6FBF2A', c2: '#B8E04A', sy: 0.94 }, [4, 3]);
  S.at(ID, 0);
  for (const x of [fx0 - 0.17, fx0 + 0.17]) { for (const [z, h] of [[0.9, 0.13], [0.7, 0.19], [0.56, 0.32], [0.36, 0.38]]) S.box(0.026, h + 0.05, 0.026, 0.005, '#8F5C2E', FX.matte, { x, y: Y0 + (h + 0.05) / 2, z }); S.box(0.022, 0.022, 0.62, 0.005, '#8F5C2E', FX.matte, { x, y: Y0 + 0.07, z: 0.63 }); }

  // ---- outside: mint planters under the windows, an olive tree in a pot
  const leaves = []; // [matrix, colour]
  const leaf = (x, y, z, ry, rx, s, c) => leaves.push([new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')), new THREE.Vector3(s, s, s)), c]);
  for (const sx of [-1, 1]) {
    const x = sx * 0.86, z0 = -0.52;
    S.at(ID, 0).box(0.24, 0.2, 0.92, 0.03, C.cream, FX.paint, { x, y: Y0 + 0.1, z: z0, seg: 2 }); S.box(0.19, 0.02, 0.87, 0.005, '#4A3323', FX.matte, { x, y: Y0 + 0.198, z: z0 });
    S.box(0.246, 0.03, 0.926, 0.012, C.coral, FX.paint, { x, y: Y0 + 0.155, z: z0 });
    for (let i = 0; i < (low ? 110 : 260); i++) { const a = fr() * TAU, h = fr(); leaf(x + (fr() - 0.5) * 0.2 * (1 + h * 0.3), Y0 + 0.2 + h * 0.13, z0 + (fr() - 0.5) * 0.88, a, 0.2 + fr() * 0.9, 0.045 + fr() * 0.03, fr() < 0.5 ? '#2FA36B' : '#57C98A'); }
  }
  const tx = 0.93, tz = 0.42;
  S.at(M(tx, Y0, tz), 0).spin([[0, 0, '#F4D9C0'], [0.1, 0, '#FF8F78'], [0.135, 0.2, '#FFB4A2'], [0.145, 0.2, '#FFB4A2'], [0.145, 0.235, '#FFB4A2'], [0.125, 0.235, '#4A3323'], [0.12, 0.21, '#4A3323'], [0, 0.215, '#4A3323']], 24, FX.paint);
  S.tube([[0, 0.2, 0], [0.015, 0.32, 0.01], [-0.015, 0.45, 0], [0.01, 0.6, 0]], 0.017, 6, '#7A6248', FX.matte); S.tube([[-0.012, 0.42, 0], [-0.07, 0.52, 0.03], [-0.09, 0.6, 0.04]], 0.01, 5, '#7A6248', FX.matte); S.tube([[0, 0.47, 0], [0.06, 0.55, -0.03], [0.1, 0.62, -0.04]], 0.009, 5, '#7A6248', FX.matte);
  for (const [cx, cy, cz, r, n] of [[0, 0.7, 0, 0.17, 230], [-0.1, 0.62, 0.05, 0.12, 120], [0.11, 0.63, -0.04, 0.12, 120], [0.02, 0.83, 0.01, 0.1, 90]]) for (let i = 0; i < (low ? n / 2.4 : n); i++) {
    const a = fr() * TAU, b = Math.acos(2 * fr() - 1), q = r * (0.55 + 0.45 * Math.sqrt(fr()));
    leaf(tx + cx + Math.sin(b) * Math.cos(a) * q, Y0 + cy + Math.cos(b) * q * 0.85, tz + cz + Math.sin(b) * Math.sin(a) * q, Math.PI / 2 - a, b + (fr() - 0.5), 0.05 + fr() * 0.025, ['#7FA86A', '#A9C48C', '#5E8C57'][(fr() * 3) | 0]);
  }
  for (let i = 0; i < 12; i++) { const a = fr() * TAU, q = 0.1 + fr() * 0.07; S.at(M(tx + Math.cos(a) * q, Y0 + 0.6 + fr() * 0.18, tz + Math.sin(a) * q), 0); const g = new THREE.IcosahedronGeometry(0.014, 1); g.scale(1, 1.35, 1); S.geo(g, i % 3 ? '#4B3A5E' : '#87A83A', FX.gloss); }

  // ---- the cat (body; head and tail move, so they are separate)
  const cat = new THREE.Group(); cat.position.set(-0.5, Y0, 0.96); cat.rotation.y = 0.05; cat.scale.setScalar(1.15); group.add(cat); cat.updateMatrix();
  const FUR = '#A9B2B8', FUR2 = '#69757E', BIB = '#FFF6E6';
  const ell = (b, x, y, z, sx, sy, sz, c, fx = FX.matte, rx = 0) => { const m = b.m; b.at(m.clone().multiply(M(x, y, z, 0, 1, rx))); const g = new THREE.SphereGeometry(1, SEG + 4, SEG); g.scale(sx, sy, sz); g.computeVertexNormals(); b.geo(g, c, fx); b.at(m); };
  const stripes = (p) => _c.set(FUR).lerp(col(FUR2), smooth(Math.sin(p[1] * 95 + Math.abs(p[0]) * 30) * 1.6 - 0.5) * (p[2] > 0.02 ? 0 : 1));
  S.at(cat.matrix, 0);
  ell(S, 0, 0.07, -0.03, 0.078, 0.078, 0.092, stripes); ell(S, 0, 0.13, 0.0, 0.057, 0.105, 0.06, stripes, FX.matte, 0.22); ell(S, 0, 0.145, 0.034, 0.036, 0.068, 0.034, BIB);
  for (const s of [-1, 1]) { ell(S, s * 0.027, 0.066, 0.052, 0.017, 0.068, 0.018, FUR); ell(S, s * 0.027, 0.012, 0.066, 0.02, 0.013, 0.028, BIB); ell(S, s * 0.066, 0.035, 0.0, 0.028, 0.038, 0.058, FUR); }

  const statics = add(S); statics.name = 'shop';

  // leaves: one instanced draw
  {
    const b = build(), k = '#ffffff', q = (s) => b.quad(s > 0 ? [[0, 0, 0], [0.26, 0.5, 0.07], [0, 1, -0.05], [0, 0.5, 0]] : [[0, 0, 0], [0, 0.5, 0], [0, 1, -0.05], [-0.26, 0.5, 0.07]], [s * -0.25, 0, 0.97], null, k, FX.paint, 0); q(1); q(-1);
    const m = keep(uber.clone()); m.onBeforeCompile = uber.onBeforeCompile; m.customProgramCacheKey = uber.customProgramCacheKey; m.side = THREE.DoubleSide;
    const inst = new THREE.InstancedMesh(keep(b.done()), m, leaves.length); leaves.forEach(([mt, c], i) => { inst.setMatrixAt(i, mt); inst.setColorAt(i, col(c)); });
    inst.computeBoundingSphere(); group.add(inst); own.push(inst);
  }

  // side windows: painted reflections, so no stray highlights
  const glassMat = keep(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 p; varying vec3 vN, vV; void main(){ p = position; vN = normalMatrix * normal; vec4 m = modelViewMatrix * vec4(position,1.); vV = -m.xyz; gl_Position = projectionMatrix * m; }',
    fragmentShader: `varying vec3 p; varying vec3 vN, vV; void main(){
      float e = 1. - abs(dot(normalize(vN), normalize(vV))), g = p.y + p.z * 1.3 + e * .8;
      float s = smoothstep(.0, .02, sin(g * 3.1)) * .5 + smoothstep(.0, .02, sin(g * 3.1 + 1.1) - .82) * .6;
      gl_FragColor = vec4(vec3(.72, .95, .88), .03 + .05 * s + .35 * pow(e, 4.));\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}` }));
  { const b = build(), z0 = ZB + 0.12, z1 = ZF - 0.15, y0 = brk[0] - 0.03, y1 = brk[1] + 0.03, x = W / 2 - 0.03; b.quad([[x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1]], [1, 0, 0], null, '#ffffff'); b.quad([[-x, y0, z0], [-x, y0, z1], [-x, y1, z1], [-x, y1, z0]], [-1, 0, 0], null, '#ffffff'); const g = add(b, group, glassMat); g.renderOrder = 3; g.userData.noShadow = true; }

  // ================================================================ moving
  // cat head and tail
  const catHead = new THREE.Group(); catHead.position.set(0, 0.245, 0.03); catHead.rotation.order = 'YXZ'; cat.add(catHead);
  {
    const b = build(); b.at(ID, 0);
    ell(b, 0, 0, 0, 0.058, 0.05, 0.052, (p) => _c.set(FUR).lerp(col(FUR2), p[1] > 0.02 && p[2] < 0.045 ? smooth(Math.sin(p[0] * 190) * 2) : 0)); ell(b, 0, -0.018, 0.041, 0.025, 0.018, 0.018, BIB);
    ell(b, 0, -0.007, 0.057, 0.006, 0.004, 0.004, '#FF8FA0', FX.gloss);
    for (const s of [-1, 1]) {
      b.at(M(s * 0.033, 0.048, -0.005, 0, 1, -0.1, -s * 0.28)); b.spin([[0.022, -0.012, FUR], [0.002, 0.036, FUR]], 4, FX.matte); b.at(M(s * 0.032, 0.046, 0.004, 0, 1, -0.1, -s * 0.28)); b.spin([[0.014, -0.006, '#FFB3BE'], [0.002, 0.026, '#FFB3BE']], 4, FX.matte); b.at(ID);
      ell(b, s * 0.022, 0.006, 0.043, 0.0125, 0.014, 0.008, '#D8F26A', FX.gloss); ell(b, s * 0.022, 0.006, 0.0495, 0.0045, 0.011, 0.004, '#0A0A0A', FX.gloss);
    }
    add(b, catHead);
  }
  const catTail = new THREE.Group(); catTail.position.set(0.02, 0.03, -0.1); cat.add(catTail);
  { const b = build(); b.at(ID, 0); b.tube([[0, 0, 0], [0.07, -0.008, -0.03], [0.13, 0.0, 0.02], [0.14, 0.03, 0.07], [0.12, 0.055, 0.1]], 0.016, 8, (p) => (Math.sin(p[0] * 150 + p[2] * 60) > 0.3 ? FUR2 : FUR), FX.matte); add(b, catTail); }

  // the bag
  const bag = new THREE.Group(); group.add(bag);
  {
    const b = build(), w = 0.36, h = BAG_H, d = 0.2, nx = 10, ny = 12, bc = new THREE.Color(accent).lerp(col('#FF7A3C'), 0.25), inC = '#7A2408';
    b.at(M(0, -PIVOT, 0), (p, n) => 0.16 + 0.08 * n.z);
    const face = (a, c, k) => { const e = Math.sin(a * Math.PI), v = c * (1 - c) * 4; return [(a - 0.5) * w * (0.93 + 0.07 * c), c * h, k * (d / 2 + 0.012 * e * v + 0.0035 * Math.sin(a * 13 + c * 9) * v + 0.003 * Math.sin(c * 23 - a * 7) * e)]; };
    const nor = (a, c, k) => { const e = 0.03, p = face(a - e, c, k), q = face(a + e, c, k), r = face(a, c - e, k), s = face(a, c + e, k); return new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).cross(new THREE.Vector3(s[0] - r[0], s[1] - r[1], s[2] - r[2])).normalize().multiplyScalar(k).toArray(); };
    for (const k of [1, -1]) for (const inn of [0, 1]) for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      let cs = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, c]) => [a / nx, c / ny]); if ((k < 0) !== !!inn) cs = [cs[1], cs[0], cs[3], cs[2]];
      b.quad(cs.map(([a, c]) => { const p = face(a, c, k); if (inn) p[2] -= k * 0.004; return p; }), cs.map(([a, c]) => nor(a, c, inn ? -k : k)), null, inn ? inC : j === ny - 1 ? '#FFFFFF' : bc, FX.card);
    }
    for (const k of [1, -1]) for (const inn of [0, 1]) for (let j = 0; j < ny; j++) for (const z of [1, -1]) { // gusseted sides
      const X = (c) => k * (w / 2) * (0.93 + 0.07 * c), fold = (c) => X(c) - k * 0.032 * Math.pow(c, 1.6), c0 = j / ny, c1 = (j + 1) / ny, ze = z * (d / 2);
      let q = [[X(c0), c0 * h, ze], [fold(c0), c0 * h, 0], [fold(c1), c1 * h, 0], [X(c1), c1 * h, ze]]; if (k * z < 0) q = [q[1], q[0], q[3], q[2]]; if (inn) q = [q[1], q[0], q[3], q[2]];
      const n = new THREE.Vector3(k * d / 2, 0, z * -0.032 * Math.pow((c0 + c1) / 2, 1.6) * -1).normalize().multiplyScalar(inn ? -1 : 1).toArray();
      b.quad(q, n, null, inn ? inC : j === ny - 1 ? '#FFFFFF' : bc, FX.card);
    }
    b.quad([[-w * 0.465, 0.001, d / 2], [w * 0.465, 0.001, d / 2], [w * 0.465, 0.001, -d / 2], [-w * 0.465, 0.001, -d / 2]], [0, 1, 0], null, inC); 
    for (const k of [1, -1]) { b.tube([[-0.085, h - 0.04, k * (d / 2 + 0.006)], [-0.08, h + 0.05, k * (d / 2 - 0.01)], [-0.045, PIVOT - 0.015, k * 0.025], [0.045, PIVOT - 0.015, k * 0.025], [0.08, h + 0.05, k * (d / 2 - 0.01)], [0.085, h - 0.04, k * (d / 2 + 0.006)]], 0.0085, 7, C.milk, FX.matte); for (const s of [-1, 1]) { b.at(M(s * 0.085, h - 0.035 - PIVOT, k * (d / 2 + 0.003), 0, 1, k * Math.PI / 2)); b.spin([[0.018, 0, C.lemon], [0.016, 0.008, C.lemon], [0, 0.008, C.lemon]], 14, FX.metal); b.at(M(0, -PIVOT, 0)); } }
    add(b, bag);
  }
  // the ampersand print (alpha, so its own little material)
  const printMat = keep(new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, emissive: '#ffffff', emissiveIntensity: 0.12, polygonOffset: true, polygonOffsetFactor: -2 }));
  { const b = build(), s = 0.125, n = 5; b.at(M(0, 0.19 - PIVOT, 0)); for (const k of [1, -1]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const g = (a, c) => { const X = (a - 0.5) * 2 * s * k, Y = (c - 0.5) * 2 * s, fa = X / 0.36 + 0.5, fc = (Y + 0.19) / BAG_H, e = Math.sin(fa * Math.PI), v = fc * (1 - fc) * 4; return [X, Y, k * (0.1 + 0.012 * e * v + 0.0035 * Math.sin(fa * 13 + fc * 9) * v + 0.003 * Math.sin(fc * 23 - fa * 7) * e + 0.0035)]; }; const a0 = i / n, a1 = (i + 1) / n, c0 = j / n, c1 = (j + 1) / n, r = u.and; b.quad([g(a0, c0), g(a1, c0), g(a1, c1), g(a0, c1)], [0, 0, k], [lerp(r[0], r[2], a0), lerp(r[1], r[3], c0), lerp(r[0], r[2], a1), lerp(r[1], r[3], c1)], '#ffffff'); } const o = add(b, bag, printMat); o.renderOrder = 1; o.userData.noShadow = true; }

  // the three things that get taken, each with its tracking box
  const boardVS = `varying vec2 vUv; void main(){ vUv = uv; vec4 c = modelViewMatrix * vec4(0.,0.,0.,1.); c.z += .16; c.xy += position.xy * length(modelMatrix[0].xyz); gl_Position = projectionMatrix * c; }`;
  const picks = PICKS.map((d, i) => {
    const b = build(); b.at(ID, (p, n) => 0.34 + 0.12 * n.z + 0.1 * clamp01(n.y)); P[d.type][1](b);
    const mesh = add(b), r = u['track' + i], g = keep(new THREE.PlaneGeometry(0.42, 0.525)), U = g.attributes.uv;
    for (let k = 0; k < 4; k++) U.setXY(k, lerp(r[0], r[2], U.getX(k)), lerp(r[1], r[3], U.getY(k)));
    const mat = keep(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, uniforms: { map: { value: tex }, uA: { value: 0 } }, vertexShader: boardVS,
      fragmentShader: 'uniform sampler2D map; uniform float uA; varying vec2 vUv; void main(){ vec4 t = texture2D(map, vUv); gl_FragColor = vec4(t.rgb * 1.25, t.a * uA);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }));
    const board = new THREE.Mesh(g, mat); board.frustumCulled = false; board.renderOrder = 8; board.userData.noShadow = true; group.add(board);
    return { ...d, mesh, board, mat, home: new THREE.Vector3(...d.at), slotV: new THREE.Vector3(d.slot[0], d.slot[1] - PIVOT, d.slot[2]), prev: 0 };
  });

  // ceiling cameras with their cones of attention
  const coneMat = keep(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color('#58FFD0') }, uT: { value: 0 } },
    vertexShader: 'varying float vL; varying vec3 vN, vV; void main(){ vL = position.z; vN = normalize(normalMatrix * normal); vec4 m = modelViewMatrix * vec4(position,1.); vV = normalize(-m.xyz); gl_Position = projectionMatrix * m; }',
    fragmentShader: 'uniform float uA, uT; uniform vec3 uC; varying float vL; varying vec3 vN, vV; void main(){ float e = pow(abs(dot(normalize(vN), vV)), 1.6); float s = .75 + .25 * sin(vL * 42. - uT * 7.); gl_FragColor = vec4(uC, uA * e * s * (1. - smoothstep(.2, 1., vL)) * smoothstep(0., .06, vL)); }' }));
  const coneG = keep(new THREE.CylinderGeometry(0.17, 0.014, 1, 28, 8, true)); coneG.rotateX(Math.PI / 2); coneG.translate(0, 0, 0.5);
  const cams = camAt.map((c) => {
    const g = new THREE.Group(); g.position.set(...c); group.add(g);
    const b = build(); b.at(ID, 0.22); b.box(0.075, 0.066, 0.13, 0.022, C.milk, FX.paint, { seg: 2, z: -0.01 }); b.box(0.085, 0.01, 0.12, 0.004, C.mintDeep, FX.paint, { y: 0.036, z: 0.01 });
    b.at(M(0, 0, 0.052, 0, 1, Math.PI / 2), 0); b.spin([[0.03, 0, '#12181A'], [0.029, 0.02, '#12181A'], [0.022, 0.022, '#0A0D0E'], [0.016, 0.014, '#123B45'], [0, 0.018, '#6FF5DA']], 18, FX.gloss);
    b.at(M(0.025, 0.021, 0.056, 0, 1, Math.PI / 2), 2.2); b.spin([[0.005, 0, C.coral], [0.004, 0.004, C.coral], [0, 0.004, C.coral]], 8, FX.gloss);
    add(b, g); const cone = new THREE.Mesh(coneG, coneMat); cone.position.z = 0.06; cone.renderOrder = 5; cone.userData.noShadow = true; g.add(cone);
    return { g, cone, aim: new THREE.Vector3(c[0] * 0.4, 0.3, 0.1) };
  });

  // the gate: a ring of light round the screen
  const gateMat = keep(new THREE.MeshBasicMaterial({ color: '#7FFFDC' }));
  { const b = build(); b.sweep(rrPath(-W / 2, Y0, W / 2, Y1, R, ARC), [[-0.0605, ZF - 0.012], [-0.0605, ZF - 0.002], [-0.066, ZF + 0.001], [-0.072, ZF - 0.002], [-0.072, ZF - 0.012]], '#ffffff', FX.matte); add(b, group, gateMat).userData.noShadow = true; }
  // the screen itself: invisible until something passes through it
  const skin = keep(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uHit: { value: new THREE.Vector4(0, 0.6, 9, 0) }, uC: { value: new THREE.Color('#7FFFDC') }, uScan: { value: -1 }, uF: { value: 0 } },
    vertexShader: 'varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `uniform vec4 uHit; uniform vec3 uC; uniform float uScan, uF; varying vec2 p;
      void main(){
        float a = 0., d = distance(p, uHit.xy), t = uHit.z;
        for (int i = 0; i < 3; i++) { float s = t - float(i) * .16; if (s > 0.) a += .75 * exp(-abs(d - s * .95) * 60.) * exp(-s * 2.1) * (1. - float(i) * .25); }
        a += exp(-d * d * 14.) * exp(-t * 3.2) * .2;
        float g = p.x * .55 + p.y; a += .035 * smoothstep(.0, .25, sin(g * 2.4 + .6) - .62);
        float l = p.y - uScan; a += uF * (exp(-abs(l) * 90.) * 1.1 + step(0., l) * exp(-l * 7.) * .16);
        vec2 q = abs(p - vec2(0., 1.22)) - vec2(.61, 1.08) + .18; float r = length(max(q, 0.)) - .18; a *= 1. - smoothstep(-.02, 0., r);
        gl_FragColor = vec4(uC, a);
      }` }));
  { const g = keep(new THREE.PlaneGeometry(1.24, 2.2)); g.translate(0, 1.22, ZF - 0.008); const o = new THREE.Mesh(g, skin); o.renderOrder = 6; o.userData.noShadow = true; group.add(o); }

  // footprints of someone who isn't there
  const feetMat = keep(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { map: { value: tex }, uT: { value: -9 }, uA: { value: 0 }, uC: { value: new THREE.Color('#2BE0AE') } },
    vertexShader: 'attribute float aT; varying float vT, vIn; varying vec2 vUv; void main(){ vUv = uv; vT = aT; vIn = step(position.z, .1); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'uniform sampler2D map; uniform float uT, uA; uniform vec3 uC; varying float vT, vIn; varying vec2 vUv; void main(){ float s = uT - vT; float a = smoothstep(0., .12, s) * exp(-max(s, 0.) * .85); gl_FragColor = vec4(mix(uC * (1. + 1.2 * exp(-max(s,0.) * 5.)), vec3(0., .2, .14), vIn), texture2D(map, vUv).a * a * uA * mix(.9, .6, vIn)); }' }));
  {
    const pos = [], uv = [], at = [], idx = [], r = u.shoe; let side = 1;
    const walk = (crv, [t0, t1], n) => { for (let i = 0; i < n; i++) {
      const s = (i + 0.4) / n, p = crv.getPointAt(s), q = crv.getTangentAt(s), nx = -q.z, nz = q.x, off = side * 0.05 - 0.14; side = -side; // feet walk beside the bag they carry
      const cx = p.x + nx * off * -1 * (crv === IN ? 1 : -1), cz = p.z + nz * off * -1 * (crv === IN ? 1 : -1), y = cz < ZF - 0.02 ? FLOOR + 0.006 : lerp(FLOOR + 0.014, Y0 + 0.018, clamp01((cz - 0.1) / 0.46));
      let lo = 0, hi = 1; for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (gait(m) < s) lo = m; else hi = m; }
      const base = pos.length / 3, a = 0.03, l = 0.06;
      for (const [e, f, uu, vv] of [[-a, -l, r[0], r[1]], [a, -l, r[2], r[1]], [a, l, r[2], r[3]], [-a, l, r[0], r[3]]]) { pos.push(cx + nx * e + q.x * f, y, cz + nz * e + q.z * f); uv.push(uu, vv); at.push(lerp(t0, t1, lo)); }
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    } };
    walk(IN, T.walkIn, 8); walk(ACROSS, T.cross, 2); walk(OUT, T.out, 8);
    const g = keep(new THREE.BufferGeometry()); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aT', new THREE.Float32BufferAttribute(at, 1)); g.setIndex(idx);
    feetMat.side = THREE.DoubleSide; const o = new THREE.Mesh(g, feetMat); o.renderOrder = 4; o.userData.noShadow = true; group.add(o);
  }

  // the live cart card
  const card = new THREE.Group(); group.add(card);
  const CW = 0.5, CH = 0.64;
  { const b = build(), p = rrPath(-CW / 2, -CH / 2, CW / 2, CH / 2, 0.06, 8); b.at(ID, 0); b.sweep(p, [[-0.01, -0.016], [0, -0.01], [0, 0.01], [-0.008, 0.016]], C.mint, FX.metal); b.cap(p, -0.008, 0.016, 1, '#0F1A18', FX.gloss); b.cap(p, -0.01, -0.016, -1, C.mintDeep, FX.paint); add(b, card); }
  const cc = document.createElement('canvas'); cc.width = 400; cc.height = 512;
  const cardTex = keep(new THREE.CanvasTexture(cc)); cardTex.colorSpace = THREE.SRGBColorSpace; cardTex.anisotropy = 8;
  const cardMat = keep(new THREE.MeshBasicMaterial({ map: cardTex, transparent: true }));
  { const o = new THREE.Mesh(keep(new THREE.PlaneGeometry(CW - 0.016, CH - 0.016)), cardMat); o.position.z = 0.018; o.renderOrder = 7; o.userData.noShadow = true; card.add(o); }
  let cardState = null;
  const qr = (() => { const r = rng(404), n = 21, g = []; for (let i = 0; i < n * n; i++) g.push(r() < 0.48); const eye = (a, b) => { for (let i = -1; i < 8; i++) for (let j = -1; j < 8; j++) { const x = a + i, y = b + j; if (x < 0 || y < 0 || x >= n || y >= n) continue; const e = Math.max(Math.abs(i - 3), Math.abs(j - 3)); g[y * n + x] = e === 3 || e <= 1; } }; eye(0, 0); eye(n - 7, 0); eye(0, n - 7); return { n, g }; })(); // decorative, does not encode anything
  function drawCard(s) { // 'qr' | 'in' | 0..3 | 'paid'
    if (s === cardState) return; cardState = s;
    const x = cc.getContext('2d'), w = 400, h = 512, sans = '"Plus Jakarta Sans","Geist",system-ui,sans-serif';
    const t = (str, a, b, size, c, wt = 700, al = 'left', max) => { x.font = `${wt} ${size}px ${sans}`; x.textAlign = al; x.textBaseline = 'middle'; x.fillStyle = c; x.fillText(str, a, b, max); };
    const box = (a, b, ww, hh, r, c) => { x.fillStyle = c; x.beginPath(); x.roundRect(a, b, ww, hh, r); x.fill(); };
    x.clearRect(0, 0, w, h); box(0, 0, w, h, 42, '#101C1A');
    if (s === 'qr' || s === 'in') {
      t(s === 'qr' ? 'Scan to enter' : "You're in", w / 2, 52, 38, '#F4FFFB', 700, 'center');
      box(50, 98, 300, 300, 28, '#FFFFFF'); const q = 260 / qr.n; x.fillStyle = '#0B2F28'; for (let j = 0; j < qr.n; j++) for (let i = 0; i < qr.n; i++) if (qr.g[j * qr.n + i]) x.fillRect(70 + i * q, 118 + j * q, q + 0.6, q + 0.6);
      box(162, 210, 76, 76, 20, '#12A884'); x.fillStyle = '#fff'; x.fillRect(180, 243, 40, 10); x.fillRect(195, 228, 10, 40);
      if (s === 'in') { x.fillStyle = 'rgba(16,28,26,.72)'; x.beginPath(); x.roundRect(50, 98, 300, 300, 28); x.fill(); x.fillStyle = '#14D48C'; x.beginPath(); x.arc(200, 248, 78, 0, TAU); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 17; x.lineCap = x.lineJoin = 'round'; x.beginPath(); x.moveTo(166, 250); x.lineTo(191, 275); x.lineTo(236, 224); x.stroke(); }
      t(s === 'qr' ? 'One-time code' : 'Tracking active', w / 2, 452, 27, '#7FE3C4', 600, 'center');
    } else if (s === 'paid') {
      x.fillStyle = '#14D48C'; x.beginPath(); x.arc(200, 176, 92, 0, TAU); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 20; x.lineCap = x.lineJoin = 'round'; x.beginPath(); x.moveTo(159, 179); x.lineTo(189, 209); x.lineTo(243, 148); x.stroke();
      t('Paid', w / 2, 324, 58, '#FFFFFF', 800, 'center'); t('JD 10.80', w / 2, 388, 40, '#7FE3C4', 700, 'center'); t('from your wallet', w / 2, 448, 25, '#9DB8B0', 500, 'center');
    } else {
      t('Live cart', 34, 54, 36, '#F4FFFB'); box(w - 92, 30, 58, 48, 24, '#12A884'); t(String(s), w - 63, 55, 30, '#fff', 800, 'center');
      let sum = 0;
      for (let i = 0; i < 3; i++) { const y = 104 + i * 92, d = PICKS[i]; if (i < s) { sum += d.price; box(24, y, w - 48, 80, 22, i === s - 1 ? '#1B4A3E' : '#182A27'); box(38, y + 14, 52, 52, 14, d.color); t(d.name, 106, y + 41, 28, '#F4FFFB', 600, 'left', 140); t(d.price.toFixed(2), w - 42, y + 41, 28, '#7FE3C4', 700, 'right'); } else { x.strokeStyle = 'rgba(127,227,196,.2)'; x.lineWidth = 3; x.setLineDash([10, 9]); x.beginPath(); x.roundRect(26, y + 2, w - 52, 76, 22); x.stroke(); x.setLineDash([]); } }
      t('Total', 34, 446, 30, '#9DB8B0', 600); t('JD ' + sum.toFixed(2), w - 34, 446, 40, '#FFFFFF', 800, 'right');
    }
    cardTex.needsUpdate = true;
  }
  drawCard('qr');

  // ================================================================ motion
  let ph = 0, last = null;
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), look = new THREE.Object3D(), bagPos = new THREE.Vector3(), aimAt = new THREE.Vector3();
  const TEAL = new THREE.Color('#6DF5D2'), GREEN = new THREE.Color('#38FF8E');
  const win = (t, a, b, e = 0.25) => span(t, a, a + e) * (1 - span(t, b - e, b));
  const bagHome = new THREE.Vector3(P0[0], GROUND + PIVOT, P0[1]);

  function update(time, focus, { dt, reducedMotion = false } = {}) {
    if (dt == null) dt = last == null ? 0 : Math.min(0.1, Math.max(0, time - last));
    last = time;
    const f = smooth(focus);
    if (focus < 0.02) ph = 0; else if (focus > 0.45) ph += dt;
    let t = ph % T.loop;
    if (reducedMotion) { t = 6.95; time = 0; dt = 1; }
    shop.value = lerp(0.12, 1, f);

    // ---- bag: stands outside, is carried in, across and out again
    const wi = gait((t - T.walkIn[0]) / (T.walkIn[1] - T.walkIn[0])), ac = gait((t - T.cross[0]) / (T.cross[1] - T.cross[0])), wo = gait((t - T.out[0]) / (T.out[1] - T.out[0]));
    if (t < T.cross[0]) IN.getPointAt(wi, v1); else if (t < T.out[0]) ACROSS.getPointAt(ac, v1); else OUT.getPointAt(wo, v1);
    const held = span(t, ...T.lift) * (1 - span(t, ...T.down));
    const speed = win(t, ...T.walkIn, 0.7) + win(t, ...T.cross, 0.3) + win(t, ...T.out, 0.7);
    v1.y = GROUND + PIVOT + held * 0.3 + speed * 0.014 * Math.sin(t * 10.5) + held * 0.006 * Math.sin(time * 1.7);
    bagPos.lerpVectors(bagHome, v1, f);
    bag.position.copy(bagPos);
    const catches = picks.reduce((s, p) => { const k = t - p.t0 - p.dur; return s + (k > 0 && k < 1.2 ? Math.exp(-k * 4.5) * Math.sin(k * 15) : 0); }, 0);
    bag.position.y -= f * 0.02 * catches;
    bag.rotation.set(f * speed * 0.1 * Math.sin(t * 5.25), lerp(-0.35, -0.35 + 0.35 * wi - 0.35 * wo + 0.0, f), f * (speed * 0.05 * Math.sin(t * 5.25 + 0.7) + 0.05 * catches));
    bag.updateMatrix();

    // ---- things: shelf, then over the bag, then in it
    let lock = 0; aimAt.copy(bagPos); aimAt.y -= 0.25;
    for (let i = 0; i < picks.length; i++) {
      const p = picks[i], k = clamp01((t - p.t0) / p.dur), e = smooth(k), back = span(t, ...T.stock), sink = span(t, ...T.sink);
      v2.copy(p.slotV); v2.y -= sink * 0.24; v2.applyMatrix4(bag.matrix);
      v3.copy(p.home); v3.z += 0.05 * smooth(k * 6); // first a small pull off the shelf
      const over = Math.sin(Math.min(1, e * 1.02) * Math.PI) * 0.34 * (1 - 0.35 * e);
      v1.lerpVectors(v3, v2, Math.pow(e, 0.8)); v1.y = lerp(v3.y, v2.y, e * e) + over;
      const inBag = back <= 0;
      if (!inBag) v1.copy(p.home);
      p.mesh.position.lerpVectors(p.home, v1, f);
      const s = !inBag ? back : t > T.sink[0] ? 1 - 0.55 * sink : 1; p.mesh.scale.setScalar(Math.max(0.001, lerp(1, s, f)));
      const sit = inBag ? e * f : 0;
      p.mesh.rotation.set(sit * bag.rotation.x, sit * (bag.rotation.y + 0.25 * (i - 1)) + (1 - e) * f * Math.sin(k * Math.PI) * 1.4, sit * (p.tilt + bag.rotation.z));
      // tracking box
      const a = f * win(t, p.t0 - 0.65, p.t0 + p.dur * 0.72, 0.18); lock = Math.max(lock, a);
      p.board.visible = a > 0.01; p.mat.uniforms.uA.value = a;
      if (p.board.visible) { p.board.position.copy(p.mesh.position); p.board.position.y += 0.17; p.board.scale.setScalar(lerp(1.5, 1, span(t, p.t0 - 0.65, p.t0 - 0.25))); aimAt.lerp(p.mesh.position, a); }
    }

    // ---- cameras: sweep when quiet, lock on when there is someone to follow
    const seen = f * span(t, 1.9, 2.5) * (1 - span(t, 10.2, 10.7));
    const ease = reducedMotion ? 1 : 1 - Math.exp(-7 * dt);
    for (let i = 0; i < 2; i++) {
      const c = cams[i]; v1.set(camAt[i][0] * 0.3 + 0.45 * Math.sin(time * 0.5 + i * 2.4), 0.2, 0.35 + 0.3 * Math.cos(time * 0.37 + i)); v1.lerp(aimAt, seen);
      c.aim.lerp(v1, ease); look.position.copy(c.g.position); look.lookAt(c.aim); c.g.quaternion.copy(look.quaternion); c.cone.scale.z = Math.max(0.3, c.g.position.distanceTo(c.aim) + 0.12); c.cone.scale.x = c.cone.scale.y = lerp(1.25, 0.95, lock);
    }
    coneMat.uniforms.uA.value = lerp(0.05, 0.2, seen) + 0.08 * lock; coneMat.uniforms.uT.value = time;

    // ---- gate, screen and card
    const paidT = 10.22, inT = 2.55, ok = f * (win(t, T.scan, 3.4, 0.2) + win(t, paidT - 0.1, 13.6, 0.25));
    gateMat.color.copy(TEAL).lerp(GREEN, ok).multiplyScalar(lerp(0.75 + 0.12 * Math.sin(time * 1.6), 1, f) + 1.5 * f * (Math.exp(-Math.max(0, t - T.scan) * 3) * (t > T.scan ? 1 : 0) + Math.exp(-Math.max(0, t - paidT) * 2) * (t > paidT ? 1 : 0)));
    skin.uniforms.uScan.value = lerp(2.3, 0.1, smooth((t - 0.2) / (T.scan - 0.2))); skin.uniforms.uF.value = f * win(t, 0.15, T.scan + 0.1, 0.15);
    const outNow = t > paidT; skin.uniforms.uHit.value.set(outNow ? 0.06 : 0.04, 0.68, f > 0.5 ? (outNow ? t - paidT : t > inT ? t - inT : 9) : 9, 0);
    skin.uniforms.uC.value.copy(TEAL).lerp(GREEN, outNow ? 1 : 0);
    feetMat.uniforms.uT.value = t; feetMat.uniforms.uA.value = f;
    let st = 'qr'; if (f > 0.5) { if (t > paidT) st = t > 15.1 ? 'qr' : 'paid'; else if (t > 3.3) { st = 0; for (const p of picks) if (t > p.t0 + p.dur * 0.92) st++; } else if (t > T.scan) st = 'in'; }
    const pop = st !== cardState; drawCard(st); card.userData.pop = pop ? 1 : (card.userData.pop || 0) * Math.exp(-6 * dt);
    card.position.set(0.97, 1.6 + 0.018 * Math.sin(time * 0.9), 0.36); card.rotation.set(-0.05, -0.2 + 0.05 * Math.sin(time * 0.6), 0.02 * Math.sin(time * 0.7)); card.scale.setScalar(1 + 0.06 * (reducedMotion ? 0 : card.userData.pop));

    // ---- cat: watches the bag go by, bored the rest of the time
    v1.copy(bagPos); v1.y += 0.05; cat.worldToLocal(group.localToWorld(v1)); v1.sub(catHead.position);
    const yaw = Math.max(-1.35, Math.min(1.35, Math.atan2(v1.x, v1.z))), pit = -Math.atan2(v1.y, Math.hypot(v1.x, v1.z)), bored = 0.35 * Math.sin(time * 0.45) + 0.2 * Math.sin(time * 0.21 + 1), w = f * span(t, 0.9, 1.4) * (1 - span(t, 12, 13)), ck = reducedMotion ? 1 : 1 - Math.exp(-6 * dt);
    catHead.rotation.y += (lerp(bored, yaw, w) - catHead.rotation.y) * ck; catHead.rotation.x += (lerp(0.06, pit * 0.8, w) - catHead.rotation.x) * ck; catHead.rotation.z = 0.12 * w * Math.sin(time * 0.8);
    catTail.rotation.y = 0.16 * Math.sin(time * lerp(1.1, 2.6, w)); catTail.rotation.z = 0.08 * Math.sin(time * 1.7);
  }
  update(0, 0, { dt: 1 });

  return { group, update, dispose() { group.removeFromParent(); own.forEach((o) => o.dispose()); own.length = 0; } };
}
