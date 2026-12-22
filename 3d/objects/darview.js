// darview.js: the DarView piece, "Step inside Amman."
//
// A 360° photo is a sphere you stand inside. Here that sphere is an object:
// eight black lacquer petals inlaid with gold khatam stars, lit from within
// like a lantern. On focus it unfolds into the eight-pointed star of the
// DarView mark. The inside of the petals is one continuous 360° panorama of
// Amman at dusk, which turns as if someone is looking around the tour, and in
// the middle stands the home you came to see: limestone villa, pool terrace,
// lit living room. The upper floor lifts so you can look in, and one orange
// dot walks the tour from room to room.
//
//   createObject(theme, {quality}) -> { group, update(time, focusAmount, {reducedMotion}), dispose() }
//
// Front is +z. Closed, it is about 2 units across; open, the petals reach
// further out over the floor. No lights, no transmission, no downloads: the
// panorama, stone and inlay are painted on canvases, and the room is pre-lit.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };
const span = (f, a, b) => smooth((f - a) / (b - a));

// Champagne gold and stone come from the DarView brand.
const GOLD = '#C9A86A', GOLD_HI = '#E8D3A6';

// ------------------------------------------------------------- the sphere
const R = 0.62;                       // radius of the photo sphere
const CY = 0.665;                     // height of its centre
const TH0 = 124 * RAD;                // the petals hinge here (angle from the top)
const RIM_R = R * Math.sin(TH0);      // radius of the hinge ring, also the terrace
const RIM_Y = CY + R * Math.cos(TH0); // height of the terrace
const LEN = R * TH0;                  // petal length, hinge to top
const N = 8;
const HALF = Math.PI / N;             // half the angle one petal covers
const THICK = 0.011;
const FRONT = 0.33;                   // where the camera stands when focused (radians from +z)

// Small seeded random, so the city is the same city on every visit.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const mixHex = (a, b, t) => {
  const p = rgb(a), q = rgb(b);
  return `rgb(${p.map((v, i) => Math.round(lerp(v, q[i], t))).join()})`;
};

// ------------------------------------------------------------- panorama
// Amman at dusk, all the way round. x wraps; y runs from the top of the sky
// down to the hinge. The horizon sits where the sphere's equator is.
function paintPanorama() {
  const W = 2048, H = 768, [c, g] = canvas(W, H), r = rng(7);
  const HZ = H * (90 / 124);
  // draw something at x, and again at the seam if it crosses it
  const wrapDraw = (x, half, fn) => { for (const o of [0, -W, W]) if (x + o + half > 0 && x + o - half < W) fn(x + o); };

  const sky = g.createLinearGradient(0, 0, 0, HZ);
  [[0, '#141B42'], [0.28, '#33305F'], [0.52, '#8A4E72'], [0.72, '#DE7358'], [0.88, '#FFA84E'], [1, '#FFE2A2']].forEach(([o, k]) => sky.addColorStop(o, k));
  g.fillStyle = sky; g.fillRect(0, 0, W, H);

  // the half of the sky away from the sun is already night
  const SUN = W * 0.5;
  const night = g.createLinearGradient(0, 0, W, 0);
  night.addColorStop(0, 'rgba(38,28,66,.6)'); night.addColorStop(0.3, 'rgba(22,26,74,0)');
  night.addColorStop(0.7, 'rgba(22,26,74,0)'); night.addColorStop(1, 'rgba(38,28,66,.6)');
  g.fillStyle = night; g.fillRect(0, 0, W, H);

  for (let i = 0; i < 260; i++) {
    const y = r() * HZ * 0.55;
    g.fillStyle = `rgba(255,244,224,${(0.75 * (1 - y / (HZ * 0.6)) * r()).toFixed(2)})`;
    const s = r() < 0.12 ? 2.6 : 1.5;
    g.fillRect(r() * W, y, s, s);
  }
  // thin clouds catching the light
  for (let i = 0; i < 46; i++) {
    const x = r() * W, y = HZ * (0.48 + r() * 0.42), w = 90 + r() * 260, h = 2 + r() * 7;
    const near = 1 - Math.min(1, Math.abs(x - SUN) / (W * 0.42));
    wrapDraw(x, w, (px) => {
      g.save(); g.translate(px, y); g.scale(w, h);
      const k = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      k.addColorStop(0, near > 0.35 ? `rgba(255,214,150,${0.25 + near * 0.4})` : 'rgba(196,140,190,.28)');
      k.addColorStop(1, 'rgba(255,170,120,0)');
      g.fillStyle = k; g.fillRect(-1, -1, 2, 2); g.restore();
    });
  }
  const glow = g.createRadialGradient(SUN, HZ - 46, 0, SUN, HZ - 46, 430);
  glow.addColorStop(0, 'rgba(255,240,196,1)'); glow.addColorStop(0.07, 'rgba(255,226,160,.9)');
  glow.addColorStop(0.3, 'rgba(255,170,80,.42)'); glow.addColorStop(1, 'rgba(255,140,70,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  g.fillStyle = '#FFF8E2'; g.beginPath(); g.arc(SUN, HZ - 46, 25, 0, TAU); g.fill();

  // the hills, back to front, each one covered in stacked limestone houses
  const wave = (x, terms) => terms.reduce((s, [n, a, p]) => s + a * Math.sin((x / W) * TAU * n + p), 0);
  const LAYERS = [
    { y: HZ - 26, t: [[2, 15, 0.4], [5, 8, 1.9]], haze: 0.72, s: 9 },
    { y: HZ + 2, t: [[3, 20, 2.2], [7, 7, 0.3]], haze: 0.4, s: 14 },
    { y: HZ + 52, t: [[2, 24, 4.1], [5, 11, 2.5]], haze: 0.14, s: 23 },
    { y: HZ + 122, t: [[3, 14, 1.0], [4, 9, 5.0]], haze: 0, s: 38 },
  ];
  const lit = (x) => Math.max(0, 1 - Math.abs(x - SUN) / (W * 0.45)); // 1 towards the sun
  const landmarks = [
    // the towers of Abdali, far off
    () => [[0.17, 92, 26], [0.187, 70, 20], [0.2, 112, 19], [0.215, 58, 26]].forEach(([u, h, w]) => {
      const x = u * W, y = HZ - 14;
      g.fillStyle = '#4A3F68'; g.fillRect(x, y - h, w, h);
      g.fillStyle = '#6E5F8C'; g.fillRect(x, y - h, w * 0.3, h);
      g.fillStyle = 'rgba(255,212,140,.85)';
      for (let k = 0; k < h / 5; k++) if (r() < 0.6) g.fillRect(x + 3 + r() * (w - 9), y - h + 4 + k * 5, 4, 2);
    }),
    // the Temple of Hercules on the Citadel hill, against the sun
    () => {
      const x = W * 0.565, y = HZ + 2 + wave(W * 0.565, LAYERS[1].t);
      g.fillStyle = '#8D5A48'; g.beginPath(); g.moveTo(x - 90, y + 34); g.lineTo(x - 62, y - 4); g.lineTo(x + 64, y - 6); g.lineTo(x + 96, y + 34); g.fill();
      g.fillStyle = '#5A3436';
      [[-34, 74], [-8, 74], [26, 46]].forEach(([dx, h]) => {
        g.fillRect(x + dx - 5.5, y - h, 11, h); g.fillRect(x + dx - 9, y - h - 5, 18, 6); g.fillRect(x + dx - 9, y - 8, 18, 6);
      });
      g.fillRect(x - 46, y - 92, 52, 13);
      g.fillStyle = '#FFC98A'; [[-34, 74], [-8, 74], [26, 46]].forEach(([dx, h]) => g.fillRect(x + dx - 5.5, y - h, 2.5, h));
    },
    // the blue dome of the King Abdullah I mosque and its minarets
    () => {
      const x = W * 0.375, y = HZ + 34;
      g.fillStyle = '#E3C79C'; g.fillRect(x - 58, y - 34, 116, 50);
      g.fillStyle = '#8A6A5E'; for (let k = -4; k < 5; k++) { g.beginPath(); g.arc(x + k * 12, y - 10, 4, Math.PI, 0); g.fillRect(x + k * 12 - 4, y - 10, 8, 18); g.fill(); }
      const d = g.createLinearGradient(x - 46, 0, x + 46, 0);
      d.addColorStop(0, '#1F5E86'); d.addColorStop(0.62, '#4FA9C4'); d.addColorStop(1, '#CDE3D4');
      g.fillStyle = d; g.beginPath(); g.moveTo(x - 46, y - 34); g.bezierCurveTo(x - 50, y - 78, x - 14, y - 88, x, y - 98); g.bezierCurveTo(x + 14, y - 88, x + 50, y - 78, x + 46, y - 34); g.fill();
      g.fillStyle = GOLD_HI; g.fillRect(x - 1.5, y - 112, 3, 15);
      for (const dx of [-84, 84]) {
        g.fillStyle = '#E9D0A6'; g.fillRect(x + dx - 6, y - 104, 12, 122); g.fillRect(x + dx - 10, y - 82, 20, 5); g.fillRect(x + dx - 9, y - 50, 18, 5);
        g.fillStyle = '#2C7696'; g.beginPath(); g.moveTo(x + dx - 7, y - 104); g.quadraticCurveTo(x + dx - 6, y - 118, x + dx, y - 128); g.quadraticCurveTo(x + dx + 6, y - 118, x + dx + 7, y - 104); g.fill();
      }
    },
    // the Raghadan flagpole
    () => {
      const x = W * 0.71, y = HZ + 30;
      g.fillStyle = '#EAD9C4'; g.fillRect(x - 1.5, y - 200, 3.4, 206);
      [['#17161B', 0], ['#F2EAE0', 9], ['#1E6A45', 18]].forEach(([k, o]) => { g.fillStyle = k; g.fillRect(x + 2, y - 198 + o, 56, 9); });
      g.fillStyle = '#B3202C'; g.beginPath(); g.moveTo(x + 2, y - 198); g.lineTo(x + 28, y - 184.5); g.lineTo(x + 2, y - 171); g.fill();
      g.fillStyle = '#FFFFFF'; g.beginPath(); // the seven-pointed star
      for (let i = 0; i < 14; i++) { const a = i / 14 * TAU - Math.PI / 2, q = i % 2 ? 2 : 4.6; g.lineTo(x + 11 + Math.cos(a) * q, y - 184.5 + Math.sin(a) * q); }
      g.fill();
    },
  ];
  const STONES = ['#F0D7AE', '#E2C093', '#D8B184', '#F5E2C2', '#CDA27A', '#E8CBA0'];
  LAYERS.forEach((L, li) => {
    const top = (x) => L.y + wave(x, L.t);
    const haze = (k, x, amt) => mixHex(k, lit(x) > 0.35 ? '#F0955C' : '#B5665E', amt);
    g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) g.lineTo(x, top(x));
    g.lineTo(W, H); g.fillStyle = ['#C87A66', '#8E5648', '#5E382F', '#3A221C'][li]; g.fill();
    if (li === 0) landmarks[0]();
    if (li === 1) { landmarks[1](); landmarks[3](); }
    const rows = [3, 4, 4, 4][li];
    for (let k = 0; k < rows; k++) {
      for (let x = r() * L.s; x < W; x += L.s * (0.72 + r() * 0.75)) {
        const inTemple = li === 1 && Math.abs(x - W * 0.565) < 84 && k < 3;
        const inMosque = li === 1 && Math.abs(x - W * 0.375) < 100 && k < 2;
        if (inTemple || inMosque) continue;
        const w = L.s * (0.7 + r() * 0.6), h = L.s * (0.7 + r() * 0.95), y = top(x) + k * L.s * 0.78 + r() * 4 + h * 0.25;
        if (r() < 0.09) { // a cypress between the houses
          g.fillStyle = haze('#243A2E', x, L.haze); g.beginPath(); g.ellipse(x, y - h * 0.7, L.s * 0.16, h * 0.95, 0, 0, TAU); g.fill(); continue;
        }
        const st = STONES[(r() * STONES.length) | 0], shade = lerp(0.42, 0, lit(x)) + k * 0.06;
        const face = mixHex(st, '#6B3B3C', clamp01(shade));
        const f2 = haze('#' + face.match(/\d+/g).map((v) => (+v).toString(16).padStart(2, '0')).join(''), x, L.haze);
        wrapDraw(x, w, (px) => {
          g.fillStyle = f2; g.fillRect(px - w / 2, y - h, w, h + L.s);
          g.fillStyle = 'rgba(70,28,24,.3)'; // the side turned away from the sun
          if (x < SUN) g.fillRect(px - w / 2, y - h, w * 0.32, h + L.s); else g.fillRect(px + w / 2 - w * 0.32, y - h, w * 0.32, h + L.s);
          g.fillStyle = `rgba(255,236,196,${0.2 + 0.5 * lit(x)})`; g.fillRect(px - w / 2, y - h, w, Math.max(1, L.s * 0.06));
          if (li > 0) {
            const ws = L.s * 0.15;
            for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
              const on = r() < 0.42, wx = px - w * 0.26 + a * w * 0.36, wy = y - h + L.s * (0.24 + b * 0.4);
              g.fillStyle = on ? '#FFCB62' : 'rgba(74,38,34,.62)';
              if (li < 2) g.fillRect(wx, wy, ws, ws * 1.35);
              else { g.beginPath(); g.arc(wx + ws / 2, wy, ws / 2, Math.PI, 0); g.lineTo(wx + ws, wy + ws * 1.3); g.lineTo(wx, wy + ws * 1.3); g.fill(); }
            }
            if (r() < 0.3) { g.fillStyle = '#F4EBDD'; g.fillRect(px + w * 0.12, y - h - L.s * 0.16, L.s * 0.2, L.s * 0.16); } // water tank
          }
        });
      }
    }
    if (li === 1) landmarks[2]();
  });
  // the near ground falls away into shadow towards the hinge
  const low = g.createLinearGradient(0, HZ + 130, 0, H);
  low.addColorStop(0, 'rgba(34,16,10,0)'); low.addColorStop(1, 'rgba(34,16,10,.6)');
  g.fillStyle = low; g.fillRect(0, HZ + 130, W, H);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// ------------------------------------------------------------- gold inlay
// One petal, hinge at the bottom, top of the sphere at the top. The khatam
// stars shrink with the petal as it narrows, the way carved Mamluk domes do.
function khatam(g, r, inner = 0.765) {
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + Math.PI / 2, q = i % 2 ? r * inner : r;
    g.lineTo(Math.cos(a) * q, Math.sin(a) * q);
  }
  g.closePath();
}
function paintInlay() {
  // `met` packs three things: r = where light comes through, g = roughness, b = metalness
  const W = 512, H = 1024, [cc, col] = canvas(W, H), [cm, met] = canvas(W, H);
  col.fillStyle = '#120D0A'; col.fillRect(0, 0, W, H);
  met.fillStyle = 'rgb(0,58,20)'; met.fillRect(0, 0, W, H);
  const wAt = (s) => R * Math.sin(TH0 * (1 - s)) * HALF; // half width at s
  const at = (s, side, fn) => { // draw in real units, centred on a point of the petal
    for (const g of [col, met]) {
      g.save(); g.translate(W / 2 + side * W / 2, H * (1 - s)); g.scale(W / 2 / wAt(s), H / LEN);
      fn(g); g.restore();
    }
  };
  const gold = (g, lw) => { g.strokeStyle = g === col ? GOLD : 'rgb(0,84,255)'; g.lineWidth = lw; g.stroke(); };
  const open = (g) => { g.fillStyle = g === col ? '#2A160A' : 'rgb(255,120,0)'; g.fill(); };
  const spokes = (g, a, b, lw, off = 0) => { for (let i = 0; i < 8; i++) { const q = (i + off) / 8 * TAU; g.beginPath(); g.moveTo(Math.cos(q) * a, Math.sin(q) * a); g.lineTo(Math.cos(q) * b, Math.sin(q) * b); gold(g, lw); } };
  let s = 0.085;
  while (s < 0.975) {
    const w = wAt(s), q = w * 0.95, lw = Math.max(0.0034, w * 0.05);
    at(s, 0, (g) => {
      // eight kites of light round a small star, held in a double gold khatam
      khatam(g, q * 0.72); open(g);
      khatam(g, q * 0.42); g.fillStyle = g === col ? '#120D0A' : 'rgb(0,58,20)'; g.fill();
      khatam(g, q * 0.27); open(g);
      spokes(g, q * 0.27, q * 0.95, lw * 0.6);
      khatam(g, q * 0.27); gold(g, lw * 0.7);
      khatam(g, q * 0.42); gold(g, lw * 0.6);
      khatam(g, q * 0.72); gold(g, lw * 0.9);
      khatam(g, q); gold(g, lw * 1.25);
    });
    // where four stars meet, a small cross of light, split across the seam
    const next = s + (w + wAt(Math.min(1, s + (2 * w) / LEN))) * 0.94 / LEN, mid = (s + next) / 2;
    if (mid < 0.97) for (const side of [-1, 1]) at(mid, side, (g) => {
      const z = wAt(mid);
      khatam(g, z * 0.3, 0.6); open(g); khatam(g, z * 0.3, 0.6); gold(g, lw * 0.7);
      khatam(g, z * 0.52, 0.66); gold(g, lw * 0.9);
    });
    s = next;
  }
  for (const g of [col, met]) { // gold border along both seams and the hinge
    g.fillStyle = g === col ? GOLD : 'rgb(0,84,255)';
    g.fillRect(0, 0, 13, H); g.fillRect(W - 13, 0, 13, H); g.fillRect(0, H - 14, W, 14);
  }
  const mk = (c, srgb) => { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  return { map: mk(cc, true), mr: mk(cm, false) };
}

// The pattern the lantern throws on the floor around it.
function paintCast() {
  const S = 512, [c, g] = canvas(S, S);
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.translate(S / 2, S / 2);
  const k = g.createRadialGradient(0, 0, 60, 0, 0, S / 2);
  k.addColorStop(0, 'rgba(255,170,80,.55)'); k.addColorStop(0.5, 'rgba(255,140,60,.13)'); k.addColorStop(1, 'rgba(255,120,40,0)');
  g.fillStyle = k; g.fillRect(-S / 2, -S / 2, S, S);
  g.globalCompositeOperation = 'lighter';
  [[0.3, 0.055, 1, 0.9], [0.415, 0.062, 2, 0.4], [0.37, 0.03, 1.5, 0.45, 0.5]].forEach(([d, z, blur, al, off = 0]) => {
    for (let i = 0; i < N; i++) {
      g.save(); g.rotate((i + 0.5 + off) * TAU / N); g.translate(0, d * S); g.scale(1, 1.35);
      g.filter = `blur(${blur * 1.6}px)`; g.globalAlpha = al * 0.55; g.fillStyle = '#FFB25A';
      for (let j = 0; j < 8; j++) { // eight kites, bars left dark
        g.save(); g.rotate((j + 0.5) / 8 * TAU); g.beginPath(); g.moveTo(0, z * S * 0.42); g.lineTo(z * S * 0.24, z * S * 0.72); g.lineTo(0, z * S * 0.95); g.lineTo(-z * S * 0.24, z * S * 0.72); g.fill(); g.restore();
      }
      khatam(g, z * S * 0.27); g.fill(); g.restore();
    }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// Cut limestone, eight courses high.
function paintStone() {
  const S = 256, [c, g] = canvas(S, S), r = rng(21);
  g.fillStyle = '#a89a86'; g.fillRect(0, 0, S, S);
  for (let row = 0; row < 8; row++) {
    let x = -r() * 40;
    const y = row * 32;
    while (x < S) {
      const w = 40 + r() * 38, v = 214 + r() * 41;
      g.fillStyle = `rgb(${v | 0},${(v * 0.975) | 0},${(v * 0.93) | 0})`;
      g.fillRect(x + 1, y + 1, w - 2.5, 29.5);
      for (let k = 0; k < 9; k++) { g.fillStyle = `rgba(90,66,40,${r() * 0.14})`; g.fillRect(x + r() * w, y + r() * 30, 2 + r() * 3, 1.5); }
      x += w;
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// The terrace seen from above: paving, turf, pool edge, and the shadow and
// window light the villa throws on the ground.
const POOL = { x: 0.13, z: 0.235, w: 0.3, d: 0.14 };
function paintTerrace() {
  const S = 768, [c, g] = canvas(S, S), r = rng(5);
  const P = (v) => (v / RIM_R * 0.5 + 0.5) * S, K = S / RIM_R / 2;
  g.fillStyle = '#C9B493'; g.fillRect(0, 0, S, S);
  const step = 0.034;
  for (let i = -16; i < 16; i++) for (let j = -16; j < 16; j++) {
    const v = 0.9 + r() * 0.13;
    g.fillStyle = `rgb(${(200 * v) | 0},${(168 * v) | 0},${(126 * v) | 0})`;
    g.fillRect(P(i * step) + 1, P(j * step) + 1, step * K - 2, step * K - 2);
  }
  // turf round the edge
  g.save(); g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, TAU); g.arc(S / 2, S / 2, S * 0.425, 0, TAU, true); g.clip();
  g.fillStyle = '#4E6B34'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 5200; i++) { g.fillStyle = r() < 0.5 ? 'rgba(130,164,74,.6)' : 'rgba(32,54,28,.6)'; g.fillRect(r() * S, r() * S, 2, 4); }
  g.restore();
  // villa contact shadow
  g.filter = 'blur(14px)'; g.fillStyle = 'rgba(30,18,16,.72)';
  g.fillRect(P(-0.27), P(-0.25), 0.54 * K, 0.35 * K);
  // light spilling out of the living room
  g.filter = 'blur(12px)';
  const sp = g.createLinearGradient(0, P(0.08), 0, P(0.26));
  sp.addColorStop(0, 'rgba(255,206,120,.95)'); sp.addColorStop(1, 'rgba(255,180,90,0)');
  g.fillStyle = sp; g.beginPath(); g.moveTo(P(-0.24), P(0.08)); g.lineTo(P(0.1), P(0.08)); g.lineTo(P(0.17), P(0.28)); g.lineTo(P(-0.3), P(0.28)); g.fill();
  g.filter = 'none';
  g.fillStyle = '#F3E6CE'; g.fillRect(P(POOL.x - POOL.w / 2 - 0.016), P(POOL.z - POOL.d / 2 - 0.016), (POOL.w + 0.032) * K, (POOL.d + 0.032) * K);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------- petals
// Every petal is bent in the vertex shader. A petal is described by four
// numbers: start angle at the hinge, curvature, length, and how far its
// outline has gone from a slice of the sphere (0) to a point of the star (1).
const BEND = /* glsl */`
  attribute vec4 aPetal; // across -1..1, along 0..1, petal index, side
  uniform vec4 uPetal[${N}];
  varying vec2 vPetal;
  vec3 petalAt(float a, float s, float phi, vec4 p) {
    float l = s * p.z, k = abs(p.y) < 1e-3 ? 1e-3 : p.y, psi = p.x + k * l;
    float r = ${RIM_R.toFixed(5)} + (sin(psi) - sin(p.x)) / k;
    float y = ${RIM_Y.toFixed(5)} - (cos(psi) - cos(p.x)) / k;
    float slice = ${R.toFixed(4)} * sin(${TH0.toFixed(5)} * (1.0 - s));
    float w = mix(slice, ${RIM_R.toFixed(5)} * (1.0 - s), p.w);
    float t = a * ${(HALF * 0.992).toFixed(5)};
    float sag = w * (1.0 - cos(t));
    vec2 n = normalize(mix(vec2(-1.0, 0.0), vec2(-sin(psi), cos(psi)), p.w));
    r += n.x * sag; y += n.y * sag;
    float q = w * sin(t);
    return vec3(sin(phi) * r + cos(phi) * q, y, cos(phi) * r - sin(phi) * q);
  }`;
const BEND_MAIN = /* glsl */`
  vec4 pp = uPetal[int(aPetal.z + 0.5)];
  float phi = (aPetal.z + 0.5) * ${(TAU / N).toFixed(6)};
  float ps = min(aPetal.y, 0.985);
  vec3 p0 = petalAt(aPetal.x, aPetal.y, phi, pp);
  vec3 dA = petalAt(aPetal.x + 0.02, ps, phi, pp) - petalAt(aPetal.x - 0.02, ps, phi, pp);
  vec3 dS = petalAt(aPetal.x, ps + 0.01, phi, pp) - petalAt(aPetal.x, ps - 0.01, phi, pp);
  vec3 pn = normalize(cross(dA, dS)); // points out of the sphere
  vPetal = aPetal.xy;`;

function bendable(mat, uniforms, extra) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${BEND}\n${extra?.vertPars ?? ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n${BEND_MAIN}\n${extra?.vert ?? ''}`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = normalize(aPetal.w == 0.0 ? dA * sign(aPetal.x) : pn);')
      .replace('#include <begin_vertex>', `vec3 transformed = p0 + pn * normal.y * ${THICK.toFixed(4)};`);
    extra?.frag?.(sh);
  };
  mat.customProgramCacheKey = () => 'darview-' + (extra?.key ?? 'bend');
  return mat;
}

// Build the skin (one side) or the edge of all eight petals as one mesh.
// `normal.y` carries the offset through the thickness: 1 outside, 0 inside.
function petalGeometry(kind) {
  const across = kind === 'edge' ? 1 : 8, along = 26;
  const pos = [], nor = [], uv = [], ap = [], idx = [];
  const p = new THREE.Vector3();
  const put = (a, s, i, side, out) => {
    const th = TH0 * (1 - s), phi = (i + 0.5) * TAU / N + a * HALF, rr = R * Math.sin(th);
    p.set(Math.sin(phi) * rr, CY + R * Math.cos(th), Math.cos(phi) * rr); // closed pose, for bounds
    pos.push(p.x, p.y, p.z); nor.push(0, out, 0); uv.push(a * 0.5 + 0.5, s); ap.push(a, s, i, side);
  };
  for (let i = 0; i < N; i++) {
    for (const edge of kind === 'edge' ? [-1, 1] : [0]) {
      const base = pos.length / 3;
      for (let j = 0; j <= along; j++) for (let k = 0; k <= across; k++) {
        const s = j / along;
        if (edge) put(edge, s, i, 0, k ? 1.35 : -0.35); // the gold edge stands slightly proud
        else put((k / across) * 2 - 1, s, i, 1, kind === 'out' ? 1 : 0);
      }
      const w = across + 1;
      for (let j = 0; j < along; j++) for (let k = 0; k < across; k++) {
        const a = base + j * w + k, b = a + 1, c = a + w, d = c + 1;
        const flip = kind === 'in' || edge === 1;
        flip ? idx.push(a, c, b, b, c, d) : idx.push(a, b, c, b, d, c);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aPetal', new THREE.Float32BufferAttribute(ap, 4));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, CY, 0), 1.35); // room for the open pose
  return g;
}

// ------------------------------------------------------------- small parts
// Collects coloured primitives and merges them, one mesh per material.
class Parts {
  constructor() { this.b = new Map(); }
  // color2 tints the underside of the part, a cheap stand-in for soft shadow
  add(bucket, geo, color, x = 0, y = 0, z = 0, o = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ')), new THREE.Vector3(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1));
    g.computeBoundingBox();
    const { min, max } = g.boundingBox, p = g.attributes.position, n = p.count;
    const top = new THREE.Color(color), low = new THREE.Color(o.low ?? color), c = new THREE.Color();
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      c.copy(low).lerp(top, max.y > min.y ? (p.getY(i) - min.y) / (max.y - min.y) : 1);
      c.toArray(cols, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.applyMatrix4(m);
    // stone coursing follows the wall, whatever its size
    const q = g.attributes.position, nn = g.attributes.normal, uv = new Float32Array(n * 2), K = 1 / 0.15;
    for (let i = 0; i < n; i++) {
      const ax = Math.abs(nn.getX(i)), ay = Math.abs(nn.getY(i)), az = Math.abs(nn.getZ(i));
      uv[i * 2] = (ax > az && ax > ay ? q.getZ(i) : q.getX(i)) * K;
      uv[i * 2 + 1] = (ay > ax && ay > az ? q.getZ(i) : q.getY(i)) * K;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    if (!this.b.has(bucket)) this.b.set(bucket, []);
    this.b.get(bucket).push(g);
  }
  box(bucket, w, h, d, color, x, y, z, o) { this.add(bucket, new THREE.BoxGeometry(w, h, d), color, x, y + h / 2, z, o); } // y = underside
  cyl(bucket, rt, rb, h, color, x, y, z, o = {}) { this.add(bucket, new THREE.CylinderGeometry(rt, rb, h, o.seg ?? 12), color, x, y + (o.rx || o.rz ? 0 : h / 2), z, o); }
  ball(bucket, r, color, x, y, z, o = {}) { this.add(bucket, new THREE.SphereGeometry(r, o.seg ?? 10, o.rows ?? 8), color, x, y, z, o); }
  into(parent, mats) {
    for (const [k, list] of this.b) {
      const g = mergeGeometries(list, false);
      list.forEach((x) => x.dispose());
      parent.add(new THREE.Mesh(g, mats[k]));
    }
  }
}
function archShape(w, h) {
  const s = new THREE.Shape(), r = w / 2;
  s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, h - r); s.absarc(0, h - r, r, 0, Math.PI, false); s.closePath();
  return s;
}
function starShape(r, inner, hole) {
  const ring = (P, q) => { const p = new P(); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, k = i % 2 ? q * inner : q; i ? p.lineTo(Math.cos(a) * k, Math.sin(a) * k) : p.moveTo(k, 0); } p.closePath(); return p; };
  const s = ring(THREE.Shape, r);
  if (hole) s.holes.push(ring(THREE.Path, hole));
  return s;
}

// Foliage: thousands of tiny folded leaves in one instanced mesh.
class Leaves {
  constructor(share) { this.share = share; this.m = []; this.c = []; this.r = rng(77); this.o = new THREE.Object3D(); }
  one(x, y, z, size, color, nx, ny, nz) {
    const { o, r } = this;
    o.position.set(x, y, z);
    o.lookAt(x + nx + (r() - 0.5) * 1.1, y + ny + (r() - 0.5) * 1.1, z + nz + (r() - 0.5) * 1.1);
    o.rotateZ(r() * TAU); o.scale.setScalar(size * (0.7 + r() * 0.6)); o.updateMatrix();
    this.m.push(...o.matrix.elements); this.c.push(color);
  }
  // leaves over an ellipsoid; darker underneath and inside
  puff(n, x, y, z, rx, ry, rz, size, dark, light, tip = 0) {
    const { r } = this, a = new THREE.Color(dark), b = new THREE.Color(light);
    for (let i = 0; i < n * 1.7 * this.share; i++) {
      const u = r() * 2 - 1, th = r() * TAU, q = Math.sqrt(1 - u * u), k = 0.82 + r() * 0.24;
      const taper = 1 - tip * smooth((u + 0.3) / 1.3);
      const nx = Math.cos(th) * q, nz = Math.sin(th) * q;
      this.one(x + nx * rx * k * taper, y + u * ry * k, z + nz * rz * k * taper, size * 0.78 / Math.sqrt(this.share), a.clone().lerp(b, clamp01(0.5 + u * 0.4 + (r() - 0.5) * 0.5)), nx, u + tip * 0.6, nz);
    }
  }
  into(parent, mat) {
    const g = new THREE.BufferGeometry(); // a diamond folded along its spine
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0.45, 0, 0.2, 0, 1, 0, 0, 1, 0, -0.45, 0, 0.2, 0, -1, 0], 3));
    g.computeVertexNormals();
    const mesh = new THREE.InstancedMesh(g, mat, this.c.length);
    mesh.instanceMatrix.array.set(this.m);
    this.c.forEach((c, i) => mesh.setColorAt(i, c));
    mesh.userData.noShadow = true; // the solid cores cast the shadows
    parent.add(mesh);
  }
}

// ------------------------------------------------------------- the villa
// Built on the terrace: y = 0 is the paving, the front faces +z.
const STONE = '#E3C08E', STONE_LOW = '#9C7850', FRAME = '#3A2E25';
function archWindow(P, x, y, z, w, h, ry = 0) {
  const off = (d) => [x + Math.sin(ry) * d, z + Math.cos(ry) * d];
  let [ax, az] = off(0.001);
  P.add('stone', new THREE.ExtrudeGeometry(archShape(w + 0.016, h + 0.01), { depth: 0.006, bevelEnabled: false, curveSegments: 8 }), '#F3D9AC', ax, y - 0.004, az, { ry });
  [ax, az] = off(0.0078);
  P.add('lit', new THREE.ShapeGeometry(archShape(w, h), 8), '#FFE3A0', ax, y, az, { ry, low: '#F09A44' });
  [ax, az] = off(0.009);
  P.add('plain', new THREE.BoxGeometry(0.0032, h, 0.003), FRAME, ax, y + h / 2, az, { ry });
  P.add('plain', new THREE.BoxGeometry(w, 0.0032, 0.003), FRAME, ax, y + h * 0.55, az, { ry });
}
const G = { x0: -0.25, x1: 0.25, z0: -0.235, z1: 0.075, h: 0.155 }; // ground floor

function buildGround(P, L) {
  const T = 0.014, w = G.x1 - G.x0, d = G.z1 - G.z0, cx = 0, cz = (G.z0 + G.z1) / 2;
  P.box('stone', w + 0.03, 0.012, d + 0.03, '#D3B384', cx, 0, cz);                                   // plinth
  P.box('stone', w, G.h, T, STONE, cx, 0.012, G.z0 + T / 2, { low: STONE_LOW });                       // back
  P.box('stone', T, G.h, d, STONE, G.x0 + T / 2, 0.012, cz, { low: STONE_LOW });                       // left
  P.box('stone', T, G.h, d, STONE, G.x1 - T / 2, 0.012, cz, { low: STONE_LOW });                       // right
  P.box('stone', 0.13, G.h, T, STONE, 0.185, 0.012, G.z1 - T / 2, { low: STONE_LOW });                 // solid part of the front
  P.box('stone', 0.02, G.h, T, STONE, G.x0 + 0.01, 0.012, G.z1 - T / 2, { low: STONE_LOW });
  P.box('stone', 0.4, 0.022, T, STONE, -0.06, 0.012 + G.h - 0.022, G.z1 - T / 2);                      // lintel
  P.add('stone', new THREE.ExtrudeGeometry(archShape(0.072, 0.118), { depth: 0.007, bevelEnabled: false, curveSegments: 8 }), '#F3D9AC', 0.185, 0.012, G.z1 + 0.001);
  P.add('plain', new THREE.ShapeGeometry(archShape(0.054, 0.106), 8), '#8A5230', 0.185, 0.012, G.z1 + 0.0085, { low: '#5C321C' }); // walnut front door
  for (let i = -2; i <= 2; i++) P.box('plain', 0.0012, 0.085, 0.002, '#4A2917', 0.185 + i * 0.0105, 0.012, G.z1 + 0.008);
  P.ball('gold', 0.0032, '#fff', 0.2, 0.058, G.z1 + 0.012);
  P.box('stone', 0.085, 0.006, 0.03, '#F0D6A8', 0.185, 0, G.z1 + 0.018);
  archWindow(P, G.x1, 0.05, -0.02, 0.04, 0.075, Math.PI / 2);
  archWindow(P, G.x1, 0.05, -0.13, 0.04, 0.075, Math.PI / 2);
  archWindow(P, G.x0, 0.05, -0.03, 0.04, 0.075, -Math.PI / 2);
  archWindow(P, G.x0, 0.05, -0.14, 0.04, 0.075, -Math.PI / 2);
  for (const x of [-0.15, 0, 0.15]) archWindow(P, x, 0.05, G.z0, 0.045, 0.08, Math.PI);

  // the living room, painted already lit
  const y = 0.0125, F = 'room';
  const xl = G.x0 + T, xr = 0.12, zb = G.z0 + T;
  P.box(F, xr - xl, 0.002, d - T * 1.5, '#CF9A5A', (xl + xr) / 2, y, cz + 0.003);
  for (let i = 1; i < 8; i++) P.box(F, 0.0014, 0.0006, d - T * 1.6, '#9C6C38', lerp(xl, xr, i / 8), y + 0.002, cz);
  for (let i = 1; i < 7; i++) P.box(F, xr - xl, 0.0006, 0.0014, '#9C6C38', (xl + xr) / 2, y + 0.002, lerp(G.z0, G.z1, i / 7));
  const wall = (ww, x, z, ry, a, b) => P.add(F, new THREE.PlaneGeometry(ww, G.h), a, x, y + G.h / 2, z, { ry, low: b });
  wall(xr - xl, (xl + xr) / 2, zb + 0.001, 0, '#EDB468', '#B8662A');
  wall(d, xl + 0.001, cz, Math.PI / 2, '#D69650', '#8F4B20');
  wall(d, xr, cz, -Math.PI / 2, '#E0A25C', '#A35A28');
  // rug, wicker sofas with dark cushions, the red table from the real tour
  P.box(F, 0.17, 0.002, 0.11, '#7E2F2B', -0.08, y + 0.002, -0.075);
  P.box(F, 0.15, 0.001, 0.092, '#C98B4A', -0.08, y + 0.004, -0.075);
  P.box(F, 0.135, 0.001, 0.078, '#8E3730', -0.08, y + 0.005, -0.075);
  const sofa = (x, z, ww, ry) => {
    const s = Math.sin(ry), c = Math.cos(ry);
    const q = (dx, dz) => [x + dx * c + dz * s, z - dx * s + dz * c];
    const b = (bw, bh, bd, k, dx, dy, dz, low) => { const [px, pz] = q(dx, dz); P.box(F, bw, bh, bd, k, px, y + dy, pz, { ry, low }); };
    b(ww, 0.02, 0.05, '#A9764A', 0, 0.002, 0, '#5F3A22');
    b(ww - 0.018, 0.012, 0.042, '#6A5145', 0, 0.021, 0.004, '#493830');
    b(ww, 0.05, 0.012, '#B07C4E', 0, 0.002, -0.026, '#5F3A22');
    b(ww - 0.018, 0.026, 0.01, '#725a4d', 0, 0.03, -0.017, '#4c3a32');
    for (const e of [-1, 1]) b(0.01, 0.034, 0.054, '#B98554', e * (ww / 2 - 0.004), 0.002, 0, '#5F3A22');
  };
  sofa(-0.08, -0.175, 0.15, 0);
  sofa(-0.195, -0.08, 0.075, Math.PI / 2);
  sofa(0.045, -0.08, 0.075, -Math.PI / 2);
  P.cyl(F, 0.03, 0.03, 0.0028, '#BFD6D2', -0.08, y + 0.026, -0.075, { seg: 28, sx: 1.4, low: '#6E8F8C' });
  P.add(F, new THREE.TorusGeometry(0.0125, 0.0042, 8, 20, Math.PI * 1.3), '#E5201A', -0.103, y + 0.0165, -0.068, { rz: 1.5, low: '#8F0D0E' });
  P.add(F, new THREE.TorusGeometry(0.02, 0.0038, 8, 16, Math.PI), '#E5201A', -0.064, y + 0.004, -0.075, { ry: 0.3, low: '#8F0D0E' });
  // the bedroom next door, seen once the upper floor lifts
  const bx = (xr + G.x1 - T) / 2, bw = G.x1 - T - xr;
  P.box(F, bw, 0.002, d - T * 1.5, '#C08A55', bx, y, cz + 0.003);
  wall(bw, bx, zb + 0.001, 0, '#C08A78', '#7C4636'); wall(d, xr + 0.004, cz, Math.PI / 2, '#B07A6C', '#6F3F32'); wall(d, G.x1 - T - 0.001, cz, -Math.PI / 2, '#C99480', '#8A5140');
  P.box(F, 0.07, 0.018, 0.1, '#7B4E30', bx, y, -0.165); P.box(F, 0.066, 0.012, 0.094, '#F3E9DA', bx, y + 0.018, -0.164, { low: '#C2A98E' });
  P.box(F, 0.068, 0.013, 0.055, '#3F7C86', bx, y + 0.0185, -0.143, { low: '#2A5560' }); P.box(F, 0.074, 0.045, 0.006, '#8A5836', bx, y, -0.217);
  for (const e of [-1, 1]) P.box(F, 0.027, 0.008, 0.017, '#FFFFFF', bx + e * 0.016, y + 0.029, -0.2);
  P.box(F, 0.004, 0.1, 0.17, '#E0AE74', xr + 0.002, y, 0.0, { low: '#A8713F' });
  // framed picture, floor lamp, tv, plant, pendant
  P.box(F, 0.075, 0.042, 0.003, '#3a2a20', -0.08, y + 0.085, zb + 0.003);
  P.box(F, 0.067, 0.034, 0.001, '#E98F4D', -0.08, y + 0.089, zb + 0.005, { low: '#2C5F7C' });
  P.cyl(F, 0.0018, 0.0018, 0.085, '#5a4327', -0.205, y, -0.185, { seg: 6 });
  P.cyl(F, 0.01, 0.017, 0.024, '#FFFBE6', -0.205, y + 0.08, -0.185, { low: '#FFE08A' });
  P.box(F, 0.003, 0.04, 0.066, '#15161c', xr - 0.003, y + 0.06, -0.09, { low: '#39506e' });
  P.cyl(F, 0.011, 0.008, 0.018, '#C46A3C', 0.095, y, -0.195);
  L.puff(46, 0.095, y + 0.05, -0.195, 0.02, 0.032, 0.02, 0.013, '#2B5433', '#9CC46A');
  P.cyl(F, 0.0008, 0.0008, 0.03, '#5a4327', -0.08, y + 0.125, -0.075, { seg: 5 });
  P.ball(F, 0.012, '#FFFCEC', -0.08, y + 0.12, -0.075, { sy: 0.7, low: '#FFD978' });
  // bronze sliding doors, drawn back to either side
  for (const [x, z] of [[-0.205, 0.064], [-0.17, 0.056], [0.085, 0.064], [0.05, 0.056]]) {
    for (const e of [-1, 1]) P.box('plain', 0.004, 0.133, 0.005, '#7A6247', x + e * 0.024, 0.012, z);
    P.box('plain', 0.052, 0.004, 0.005, '#7A6247', x, 0.012, z); P.box('plain', 0.052, 0.004, 0.005, '#7A6247', x, 0.141, z);
  }
}

function buildUpper(P, L) { // y = 0 is the underside of the slab
  P.box('stone', 0.53, 0.014, 0.34, '#EBCFA0', 0, 0, -0.078, { low: '#B8945F' });              // slab
  const w = 0.31, d = 0.27, h = 0.135, cx = -0.085, cz = -0.085, z1 = cz + d / 2;
  P.box('stone', w, h, d, STONE, cx, 0.014, cz, { low: '#A9834F' });
  P.box('stone', w + 0.02, 0.012, d + 0.02, '#F0D6A8', cx, 0.014 + h, cz);                       // cornice
  P.box('stone', w + 0.006, 0.024, 0.01, STONE, cx, 0.026 + h, z1 - 0.004); P.box('stone', w + 0.006, 0.024, 0.01, STONE, cx, 0.026 + h, cz - d / 2 + 0.004);
  P.box('stone', 0.01, 0.024, d, STONE, cx - w / 2 + 0.002, 0.026 + h, cz); P.box('stone', 0.01, 0.024, d, STONE, cx + w / 2 - 0.002, 0.026 + h, cz);
  for (const x of [-0.095, 0, 0.095]) archWindow(P, cx + x, 0.034, z1, 0.052, 0.092);
  archWindow(P, cx + w / 2, 0.02, 0.0, 0.05, 0.1, Math.PI / 2);
  archWindow(P, cx + w / 2, 0.034, -0.12, 0.04, 0.085, Math.PI / 2);
  for (const z of [-0.02, -0.14]) archWindow(P, cx - w / 2, 0.034, z, 0.042, 0.085, -Math.PI / 2);
  for (const x of [-0.08, 0.08]) archWindow(P, cx + x, 0.034, cz - d / 2, 0.045, 0.085, Math.PI);
  // balustrade round the roof terrace
  const post = (x, z) => P.cyl('stone', 0.0035, 0.0045, 0.03, '#F2DAB0', x, 0.014, z, { seg: 6 });
  for (let i = 0; i <= 12; i++) post(lerp(-0.255, 0.255, i / 12), 0.084);
  for (let i = 1; i <= 9; i++) post(0.255, lerp(0.084, -0.238, i / 9));
  P.box('stone', 0.522, 0.007, 0.012, '#F2DAB0', 0, 0.044, 0.084); P.box('stone', 0.012, 0.007, 0.335, '#F2DAB0', 0.255, 0.044, -0.078);
  // pergola on the terrace
  for (const [x, z] of [[0.1, 0.02], [0.225, 0.02], [0.1, -0.12], [0.225, -0.12]]) P.box('plain', 0.006, 0.1, 0.006, '#6B4329', x, 0.014, z);
  for (const z of [0.02, -0.12]) P.box('plain', 0.16, 0.007, 0.007, '#7E5132', 0.162, 0.112, z);
  for (let i = 0; i < 8; i++) P.box('plain', 0.005, 0.005, 0.17, '#95633E', lerp(0.095, 0.23, i / 7), 0.118, -0.05);
  P.box('plain', 0.07, 0.014, 0.03, '#E7DCCB', 0.165, 0.014, -0.09, { low: '#9b8c78' }); P.box('plain', 0.07, 0.03, 0.008, '#E7DCCB', 0.165, 0.014, -0.108, { low: '#9b8c78' });
  // what makes it an Amman roof: water tanks, a solar heater, a dish
  const ry = 0.026 + h;
  for (const [x, z] of [[-0.19, -0.17], [-0.145, -0.17]]) {
    P.box('plain', 0.036, 0.014, 0.036, '#54504a', x, ry, z);
    P.cyl('plain', 0.017, 0.017, 0.036, '#F5F3EC', x, ry + 0.014, z, { low: '#b9b7b0', seg: 14 }); P.cyl('plain', 0.007, 0.016, 0.007, '#FFFFFF', x, ry + 0.05, z);
  }
  P.box('plain', 0.08, 0.003, 0.055, '#16284A', -0.02, ry + 0.022, -0.13, { rx: 0.6 });
  P.cyl('plain', 0.009, 0.009, 0.084, '#E3E6E8', -0.02, ry + 0.044, -0.158, { rz: Math.PI / 2 });
  P.add('plain', new THREE.SphereGeometry(0.04, 20, 4, 0, TAU, 0, 0.55).rotateX(Math.PI).translate(0, 0.04, 0), '#D8D4CB', -0.2, ry + 0.03, -0.045, { rx: 0.95, ry: 0.5 });
  P.add('plain', new THREE.CylinderGeometry(0.0009, 0.0009, 0.026, 5).translate(0, 0.013, 0), '#55514b', -0.2, ry + 0.03, -0.045, { rx: 0.95, ry: 0.5 });
  P.cyl('plain', 0.002, 0.002, 0.03, '#77736b', -0.2, ry, -0.045, { seg: 6 });
  // wall lights, and a string of bulbs under the pergola
  for (const x of [-0.047, 0.047]) P.ball('bulb', 0.0042, '#fff', cx + x, 0.085, z1 + 0.012);
  for (let i = 0; i <= 8; i++) for (const e of [0, 1]) { const u = i / 8; P.ball('bulb', 0.0032, '#fff', lerp(0.1, 0.225, u), 0.108 - Math.sin(u * Math.PI) * 0.016, e ? 0.02 : -0.12, { seg: 6, rows: 5 }); }
  // bougainvillea spilling over the balustrade
  const r = L.r, PINK = [['#8F0F4C', '#F2459A'], ['#A8145A', '#FF6FB0'], ['#27461F', '#6F9A48']];
  for (let i = 0; i < 17; i++) {
    const u = i / 16, k = i % 5 === 4 ? 2 : i % 2;
    L.puff(34, 0.262 - u * 0.15, 0.052 - r() * 0.05 * (1.1 - u), 0.09 + r() * 0.012, 0.015, 0.014, 0.012, 0.0062, ...PINK[k]);
    if (i < 9) L.puff(26, 0.262 + r() * 0.006, 0.05 - r() * 0.05, 0.085 - i * 0.012, 0.011, 0.014, 0.014, 0.006, ...PINK[k]);
  }
}

function buildGarden(P, L) {
  const r = rng(3);
  const cypress = (x, z, h) => {
    P.cyl('plain', 0.004, 0.005, 0.03, '#5b3f2b', x, 0, z, { seg: 6 });
    P.add('plain', new THREE.IcosahedronGeometry(1, 2), '#2F5636', x, h * 0.5, z, { sx: h * 0.085, sy: h * 0.46, sz: h * 0.085, low: '#12261A' });
    L.puff(330, x, h * 0.5, z, h * 0.112, h * 0.5, h * 0.112, 0.0098, '#17341F', '#6F9A55', 0.45);
  };
  cypress(-0.325, -0.18, 0.36); cypress(-0.352, -0.085, 0.28); cypress(0.325, -0.2, 0.33); cypress(0.36, -0.11, 0.24); cypress(-0.345, 0.01, 0.2);
  // an old olive tree
  P.cyl('plain', 0.007, 0.013, 0.075, '#8a7158', -0.315, 0, 0.19, { seg: 7, low: '#4d3c2e' });
  for (const [rz, rx] of [[0.6, 0.2], [-0.55, 0.3], [0.1, -0.6]]) P.add('plain', new THREE.CylinderGeometry(0.003, 0.006, 0.06, 5), '#8a7158', -0.315 - Math.sin(rz) * 0.025, 0.09, 0.19 + Math.sin(rx) * 0.025, { rz, rx });
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU, d = i < 7 ? 0.043 : 0.012, x = -0.315 + Math.cos(a) * d, y = 0.108 + r() * 0.03 + (i < 7 ? 0 : 0.03), z = 0.19 + Math.sin(a) * d, q = 0.026 + r() * 0.01;
    P.add('plain', new THREE.IcosahedronGeometry(q * 0.8, 1), '#6D8260', x, y, z, { low: '#33442E' });
    L.puff(80, x, y, z, q, q * 0.85, q, 0.0085, '#4C6244', '#C2CFA4');
  }
  // hedge along the back, lavender along the sides
  for (let i = 0; i < 13; i++) {
    const a = Math.PI + lerp(-0.95, 0.95, i / 12), x = Math.sin(a) * 0.44, z = Math.cos(a) * 0.44, q = 0.028 + r() * 0.008;
    P.add('plain', new THREE.IcosahedronGeometry(q * 0.85, 1), '#3F6233', x, 0.018, z, { low: '#1B2E1A' });
    L.puff(60, x, 0.02, z, q, q, q, 0.0085, '#23401F', '#8DB05E');
  }
  for (const side of [-1, 1]) for (let i = 0; i < 9; i++) {
    const a = side * lerp(1.15, 2.0, i / 8);
    L.puff(26, Math.sin(a) * 0.452, 0.012, Math.cos(a) * 0.452, 0.014, 0.018, 0.014, 0.0062, '#4A5A3C', i % 3 ? '#A58BD6' : '#8FA86A');
  }
  // loungers by the pool, and the mustard shade sail from the real terrace
  for (const x of [0.1, 0.17]) {
    P.box('plain', 0.032, 0.006, 0.055, '#D9CDB8', x, 0.01, 0.142); P.box('plain', 0.032, 0.005, 0.03, '#D9CDB8', x, 0.018, 0.108, { rx: 0.7 });
    for (const e of [-1, 1]) P.box('plain', 0.003, 0.01, 0.05, '#c9c4ba', x + e * 0.013, 0, 0.142);
  }
  const poles = [[0.33, 0.1, 0.15], [0.34, 0.24, 0.115], [0.235, 0.1, 0.125]];
  for (const [x, z, h] of poles) P.cyl('plain', 0.0028, 0.0028, h, '#4a3a2e', x, 0, z, { seg: 6 });
  const sail = new THREE.BufferGeometry();
  const v = poles.map(([x, z, h]) => new THREE.Vector3(x, h, z)), mid = v[0].clone().add(v[1]).add(v[2]).multiplyScalar(1 / 3); mid.y -= 0.018;
  const tri = []; for (let i = 0; i < 3; i++) { const a = v[i], b = v[(i + 1) % 3]; tri.push(...a, ...b, ...mid, ...b, ...a, ...mid); }
  sail.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3)); sail.computeVertexNormals();
  P.add('plain', sail, '#F2B23E', 0, 0, 0, { low: '#D98E22' });
  // pots
  for (const x of [-0.25, 0.115]) { P.cyl('plain', 0.013, 0.009, 0.022, '#C0673A', x, 0, 0.105, { low: '#7e3f22' }); P.ball('plain', 0.013, '#4F7A3E', x, 0.034, 0.105, { low: '#2e4d2c' }); L.puff(60, x, 0.036, 0.105, 0.018, 0.018, 0.018, 0.0075, '#2E4D2C', '#A9C46C'); }
  // garden lamps, and bulbs strung over the terrace
  const lamp = (x, z) => { P.cyl('plain', 0.0022, 0.003, 0.03, '#2d2621', x, 0, z, { seg: 6 }); P.ball('bulb', 0.0055, '#fff', x, 0.034, z); };
  lamp(-0.03, 0.4); lamp(-0.2, 0.36); lamp(0.33, 0.31); lamp(-0.4, 0.11); lamp(0.4, 0.05);
  for (const [x, z] of [[-0.215, 0.09], [0.135, 0.09], [0.235, 0.09]]) { P.box('plain', 0.007, 0.012, 0.008, '#2d2621', x, 0.094, 0.079); P.ball('bulb', 0.0045, '#fff', x, 0.092, 0.084); }
  // pool kerb
  const { x, z, w, d } = POOL;
  P.box('stone', w + 0.024, 0.007, 0.012, '#EAD2A8', x, 0, z - d / 2 - 0.006); P.box('stone', w + 0.024, 0.007, 0.012, '#EAD2A8', x, 0, z + d / 2 + 0.006);
  P.box('stone', 0.012, 0.007, d, '#EAD2A8', x - w / 2 - 0.006, 0, z); P.box('stone', 0.012, 0.007, d, '#EAD2A8', x + w / 2 + 0.006, 0, z);
}

// The room this piece asks for: a warm Amman evening.
export const mood = {
  bg: '#150D0B', floor: '#21150F',
  key: '#FFCB92', keyIntensity: 2.5,
  rim: '#FF9C5E', rimIntensity: 1.6,
  fill: '#54404E', fillIntensity: 1.0,
  env: 0.7, accent: '#F0A347', accentIntensity: 2,
};

// ------------------------------------------------------------- the piece
export function createObject(theme, { quality = 'high' } = {}) {
  const low = quality === 'low';
  const group = new THREE.Group();
  group.name = 'darview';
  group.scale.setScalar(1.62);
  const accent = theme?.hex?.accent ?? 0xff4d00;
  const own = [];
  const keep = (x) => (own.push(x), x);

  const pano = keep(paintPanorama()), inlay = paintInlay(), stoneTex = keep(paintStone()), terraceTex = keep(paintTerrace());
  Object.values(inlay).forEach(keep);

  // ---- materials
  const M = {
    stone: keep(new THREE.MeshStandardMaterial({ map: stoneTex, vertexColors: true, roughness: 0.85, emissive: 0xff8a3c, emissiveIntensity: 0.035 })),
    plain: keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide })),
    room: keep(new THREE.MeshBasicMaterial({ vertexColors: true })),
    lit: keep(new THREE.MeshBasicMaterial({ vertexColors: true })),
    gold: keep(new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.36 })),
    lacquer: keep(new THREE.MeshStandardMaterial({ color: '#120D0A', metalness: 0.2, roughness: 0.32 })),
    bulb: keep(new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFC67A').multiplyScalar(3), vertexColors: true })),
    leaf: keep(new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide })),
    ground: keep(new THREE.MeshStandardMaterial({ map: terraceTex, roughness: 0.75, emissive: 0xffffff, emissiveMap: terraceTex, emissiveIntensity: 0.12 })),
  };

  // ---- petals
  const uPetal = { value: Array.from({ length: N }, () => new THREE.Vector4()) };
  const uPan = { value: 0 }, uGlow = { value: 1 };
  const uLantern = { value: 1 };
  const U = { uPetal, uPan, uGlow };
  const outMat = keep(bendable(new THREE.MeshStandardMaterial({
    map: inlay.map, metalnessMap: inlay.mr, roughnessMap: inlay.mr, metalness: 1, roughness: 1,
    bumpMap: low ? null : inlay.map, bumpScale: 1.4, emissive: 0xffffff,
  }), { ...U, uLantern }, {
    key: 'inlay' + (low ? '-low' : ''),
    vertPars: 'varying vec3 vDeep;',
    // view direction in the plane of the petal, for looking *into* the openings
    vert: `
      vec3 vv = normalize(-(modelViewMatrix * vec4(p0, 1.0)).xyz);
      mat3 mv3 = mat3(modelViewMatrix);
      float facing = dot(vv, normalize(mv3 * pn));
      vDeep = vec3(dot(vv, normalize(mv3 * dA)), dot(vv, normalize(mv3 * dS)), facing);`,
    frag: (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uLantern; varying vec3 vDeep; varying vec2 vPetal;')
        .replace('#include <emissivemap_fragment>', `
          float hole = texture2D(metalnessMap, vMapUv).r;
          vec2 into = vDeep.xy / max(vDeep.z, 0.35) * 0.016;
          float wide = ${(R * HALF * 2).toFixed(4)} * max(0.12, sin(${TH0.toFixed(4)} * (1.0 - vPetal.y)));
          float through = texture2D(metalnessMap, vMapUv - into / vec2(wide, ${LEN.toFixed(4)})).r;
          float core = pow(clamp(vDeep.z, 0.0, 1.0), 2.2);
          vec3 flame = mix(vec3(0.55, 0.13, 0.02), vec3(1.15, 0.42, 0.075), core);
          totalEmissiveRadiance = hole * mix(vec3(0.30, 0.085, 0.015), flame, through) * uLantern;`);
    },
  }));
  const edgeMat = keep(bendable(new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.5, emissive: GOLD, emissiveIntensity: 0.16, side: THREE.DoubleSide }), U, { key: 'edge' }));
  const inMat = keep(bendable(new THREE.MeshBasicMaterial({ map: pano }), U, {
    key: 'pano',
    vertPars: 'uniform float uPan; varying float vShade; varying float vStar; varying float vWide;',
    // Petals crop the picture as they change shape, they never squash it.
    vert: `
      float along = aPetal.y * pp.z / ${LEN.toFixed(5)};
      float slice0 = ${R.toFixed(4)} * sin(${TH0.toFixed(5)} * (1.0 - aPetal.y));
      float w0 = mix(slice0, ${RIM_R.toFixed(5)} * (1.0 - aPetal.y), pp.w);
      float cut = min(1.0, w0 / max(${R.toFixed(4)} * sin(${TH0.toFixed(5)} * (1.0 - along)), 1e-3));
      vMapUv = vec2(uPan - (phi + aPetal.x * ${HALF.toFixed(5)} * cut) * ${(1 / TAU).toFixed(6)}, along); // read from the inside
      vShade = 0.82 + 0.18 * abs(aPetal.x * aPetal.x - 1.0);
      vStar = pp.w; vWide = w0;`,
    frag: (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uGlow; varying float vShade; varying float vStar; varying float vWide; varying vec2 vPetal;')
        .replace('#include <map_fragment>', `#include <map_fragment>\ndiffuseColor.rgb *= vShade * uGlow;
          // as a petal opens, the gold strap of the DarView star draws itself along the edge
          float inset = (1.0 - abs(vPetal.x)) * vWide * ${HALF.toFixed(4)};
          float aa = fwidth(inset) + 1e-4, on = smoothstep(0.35, 0.95, vStar);
          float strap = smoothstep(0.012 - aa, 0.012, inset) * (1.0 - smoothstep(0.012 + 0.02 * on, 0.012 + 0.02 * on + aa, inset)) * step(0.01, on);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.53, 0.24) * (0.8 + 0.35 * vPetal.y), strap);`);
    },
  }));
  const depthMat = keep(bendable(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), U, { key: 'depth' }));
  for (const [kind, mat] of [['out', outMat], ['in', inMat], ['edge', edgeMat]]) {
    const m = new THREE.Mesh(petalGeometry(kind), mat);
    m.customDepthMaterial = depthMat;
    group.add(m);
  }

  // ---- the light the lantern throws on the floor while it is closed
  const castMat = keep(new THREE.MeshBasicMaterial({ map: keep(paintCast()), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const cast = new THREE.PlaneGeometry(2.5, 2.5); cast.rotateX(-Math.PI / 2);
  cast.boundingBox = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 0, 0.5)); // light, not size: keep it out of the camera framing
  const castMesh = new THREE.Mesh(cast, castMat); castMesh.position.y = 0.006; group.add(castMesh);

  // ---- foot: the star of the mark, the bowl, and a 360° dial at the hinge
  const foot = new THREE.Group();
  group.add(foot);
  const flat = (shape, depth, mat, y) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1 });
    g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, mat); m.position.y = y; foot.add(m); return m;
  };
  flat(starShape(0.52, 0.765), 0.026, M.lacquer, 0.004);
  flat(starShape(0.5, 0.765, 0.425), 0.008, M.gold, 0.034);
  const bowl = [];
  for (let i = 0; i <= 12; i++) { const th = lerp(TH0, 168 * RAD, i / 12); bowl.push(new THREE.Vector2(R * Math.sin(th), CY + R * Math.cos(th))); }
  bowl.push(new THREE.Vector2(0.15, 0.03)); bowl.reverse();
  foot.add(new THREE.Mesh(new THREE.LatheGeometry(bowl, 48), M.lacquer));
  const dial = [];
  { const g = new THREE.TorusGeometry(RIM_R + 0.004, 0.011, 8, 72); g.rotateX(Math.PI / 2); g.translate(0, RIM_Y, 0); dial.push(g.toNonIndexed()); }
  for (let i = 0; i < 72; i++) {
    const long = i % 9 === 0, g = new THREE.BoxGeometry(0.004, 0.003, long ? 0.05 : 0.024);
    g.translate(0, 0, RIM_R - (long ? 0.034 : 0.021)); g.rotateY(i / 72 * TAU + HALF); g.translate(0, RIM_Y + 0.004, 0); dial.push(g.toNonIndexed());
  }
  foot.add(new THREE.Mesh(mergeGeometries(dial, false), M.gold)); dial.forEach((g) => g.dispose());

  // ---- terrace and villa
  const site = new THREE.Group();
  site.position.y = RIM_Y;
  group.add(site);
  const disc = new THREE.CircleGeometry(RIM_R - 0.004, 64); disc.rotateX(-Math.PI / 2);
  site.add(new THREE.Mesh(disc, M.ground));
  const share = low ? 0.4 : 1, ground = new Parts(), green = new Leaves(share);
  buildGarden(ground, green); buildGround(ground, green); ground.into(site, M); green.into(site, M.leaf);
  const upper = new THREE.Group(); site.add(upper);
  const up = new Parts(), pink = new Leaves(share); buildUpper(up, pink); up.into(upper, M); pink.into(upper, M.leaf);
  const UPPER_Y = 0.012 + G.h;

  // ---- pool
  const uTime = { value: 0 };
  const water = keep(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  water.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position.xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vP; uniform float uTime;')
      .replace('#include <map_fragment>', `
        vec2 q = vP * 95.0; float t = uTime * 0.7;
        for (int i = 0; i < 3; i++) q += vec2(sin(q.y * 1.3 + t), cos(q.x * 1.1 - t * 0.8)) * 0.55;
        float net = pow(1.0 - abs(sin(q.x * 0.9) * cos(q.y)), 9.0);
        vec3 deep = mix(vec3(0.0, 0.20, 0.30), vec3(0.03, 0.55, 0.62), smoothstep(-0.16, 0.16, vP.x));
        diffuseColor.rgb = deep + vec3(0.25, 0.6, 0.55) * net * 0.5;`);
  };
  water.customProgramCacheKey = () => 'darview-water';
  const pool = new THREE.PlaneGeometry(POOL.w, POOL.d); pool.rotateX(-Math.PI / 2);
  const poolMesh = new THREE.Mesh(pool, water); poolMesh.position.set(POOL.x, 0.003, POOL.z); site.add(poolMesh);

  // ---- the tour: gold stops on the floor, one orange dot walking between them
  const stopMat = keep(new THREE.MeshBasicMaterial({ color: '#FFB23E', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  const ringG = [new THREE.RingGeometry(0.0165, 0.0225, 28), new THREE.CircleGeometry(0.007, 16)].map((g) => { g.rotateX(-Math.PI / 2); return g; });
  const stopG = keep(mergeGeometries(ringG)); ringG.forEach((g) => g.dispose());
  const STOPS = [[-0.14, 0.004, 0.33], [-0.07, 0.004, 0.135], [-0.125, 0.018, 0.005], [0.18, 0, 0.055]];
  const stops = STOPS.map((p, i) => { const m = new THREE.Mesh(stopG, stopMat); m.position.set(...p); (i === 3 ? upper : site).add(m); if (i === 3) m.position.y = 0.017; return m; });
  const walkerMat = keep(new THREE.MeshBasicMaterial({ color: accent, toneMapped: false }));
  const walker = new THREE.Mesh(new THREE.SphereGeometry(0.0125, 14, 10), walkerMat); site.add(walker);

  // the look around: a fan of light that sweeps a full turn at every stop
  const fanG = new THREE.CircleGeometry(0.15, 24, Math.PI / 2 - 0.55, 1.1);
  { const n = fanG.attributes.position.count, col = new Float32Array(n * 4).fill(1); for (let i = 1; i < n; i++) col[i * 4 + 3] = 0; fanG.setAttribute('color', new THREE.BufferAttribute(col, 4)); }
  fanG.rotateX(-Math.PI / 2);
  const fanMat = keep(new THREE.MeshBasicMaterial({ color: accent, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  const fan = new THREE.Mesh(fanG, fanMat); fan.renderOrder = 3; site.add(fan);

  // ---- motion
  const phiOf = (i) => (i + 0.5) * TAU / N;
  const CLOSED = [Math.PI - TH0, TH0, LEN, 0]; // start angle, total turn, length, outline
  const back = Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(phiOf(i) - FRONT)); // 0 in front, 1 behind
  const OPEN = back.map((b) => {
    const k = smooth(b);
    return [lerp(-14, 78, k) * RAD, lerp(16, 34, k) * RAD, LEN * lerp(0.44, 0.86, k), lerp(1, 0.42, k)];
  });
  function pose(i, o) {
    const v = uPetal.value[i], A = CLOSED, B = OPEN[i], len = lerp(A[2], B[2], o);
    v.set(lerp(A[0], B[0], o), lerp(A[1], B[1], o) / len, len, lerp(A[3], B[3], o));
  }
  // The tour: walk to a stop, look all the way round, walk on. While it looks,
  // the city behind the house turns by one petal.
  const LEG = 3.6, ROUTE = [0, 1, 2, 3, 2, 1];
  let last = null, tourT = 0;
  const a3 = new THREE.Vector3(), b3 = new THREE.Vector3();
  const stopPos = (n, out) => { out.fromArray(STOPS[n]); if (n === 3) out.y = upper.position.y + 0.017; return out; };
  function update(time, focus = 0, { reducedMotion = false } = {}) {
    const f = clamp01(focus);
    const dt = last === null ? 0 : Math.min(0.1, Math.max(0, time - last));
    last = time;
    const t = reducedMotion ? 0 : time;
    // at rest the sphere breathes, a little open, so the light and the roof show
    const rest = 0.23 + 0.035 * Math.sin(t * 0.7);
    for (let i = 0; i < N; i++) {
      const delay = back[i] * 0.22;                       // the front opens first
      const o = lerp(rest, 1, span(f, delay, 0.72 + delay));
      pose(i, o + 0.008 * Math.sin(t * 0.9 + i * 1.7) * f);
    }

    // the tour starts over each time the piece is opened
    if (f < 0.3) tourT = 0; else if (f > 0.9 && !reducedMotion) tourT += dt;
    const leg = Math.floor(tourT / LEG), u = tourT / LEG - leg;
    const walk = smooth(u / 0.34), look = smooth((u - 0.36) / 0.6);
    // the sun sits behind the house as it opens, then the view turns
    uPan.value = 0.5 + (Math.PI + FRONT) / TAU + 0.02 * Math.sin(t * 0.2) * (1 - f) - 0.16 * (1 - smooth(f)) + (leg + look) / N * smooth((f - 0.3) / 0.6);
    uGlow.value = lerp(0.8, 1.05, f);
    uLantern.value = lerp(1.55 + 0.12 * Math.sin(t * 0.7), 0.7, f);
    castMat.opacity = (0.75 + 0.06 * Math.sin(t * 0.7)) * (1 - span(f, 0.05, 0.6));

    const lift = span(f, 0.4, 1);
    upper.position.y = UPPER_Y + lift * (0.115 + 0.006 * Math.sin(t * 1.1));
    M.room.color.setScalar(lerp(0.8, 1, f));
    uTime.value = t;

    const tour = span(f, 0.65, 1);
    stopMat.opacity = tour * 0.95;
    walker.visible = fan.visible = tour > 0.01;
    if (walker.visible) {
      stopPos(ROUTE[leg % ROUTE.length], a3); stopPos(ROUTE[(leg + 1) % ROUTE.length], b3);
      walker.position.lerpVectors(a3, b3, walk);
      walker.position.y += 0.02 + Math.sin(walk * Math.PI) * (0.018 + a3.distanceTo(b3) * 0.18);
      walker.scale.setScalar(tour);
      fan.position.copy(b3); fan.position.y += 0.009;
      fan.rotation.y = FRONT - look * TAU;
      fanMat.opacity = tour * (reducedMotion ? 0.8 : 1.1 * smooth((u - 0.33) / 0.08) * (1 - smooth((u - 0.9) / 0.09)));
      for (let n = 0; n < stops.length; n++) {
        const p = STOPS[n], near = 1 - Math.hypot(walker.position.x - p[0], walker.position.z - p[2]) * 14;
        stops[n].scale.setScalar(1 + 0.28 * Math.max(0, near));
      }
    }
  }
  update(0, 0);

  return {
    group,
    update,
    dispose() {
      group.traverse((o) => o.isMesh && o.geometry.dispose());
      own.forEach((x) => x.dispose());
    },
  };
}

export default createObject;
