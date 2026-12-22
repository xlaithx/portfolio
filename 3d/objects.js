// objects.js: the ten project pieces, modelled in code from primitives.
//
// createObject(id, theme) -> { group, update(time, focusAmount, opts), dispose() }
//
// Every piece is matte clay with one signal-orange accent that wakes up as
// focusAmount goes 0 -> 1. Pieces sit on y = 0, centred on x/z, front facing
// +z, inside theme.pieceBounds. The world spins the holder; only parts inside
// a piece move here. Static parts are merged into one mesh per material, so a
// piece costs a handful of draw calls.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';

export const PROJECT_IDS = ['covered', 'darview', 'grab', 'jagp', 'line', 'merlin', 'openamr', 'sumo', 'trailer', 'ugl'];

// Pieces are authored in a 1 x 1 footprint (x and z in -0.5..0.5, y from 0
// to about 1.1) and scaled up to the shared bounds.
const AUTHOR_SCALE = 1.45;
const TAU = Math.PI * 2;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };
const lerp = (a, b, t) => a + (b - a) * t;
// 0..1 for the part of f between a and b, eased (for staggered reveals).
const span = (f, a, b) => smooth((f - a) / (b - a));

// ---------------------------------------------------------------- materials
// Shared per theme: every piece uses the same clay, shade and graphite.
const shared = new WeakMap();
function sharedMats(theme) {
  const key = theme && typeof theme === 'object' ? theme : FALLBACK;
  let m = shared.get(key);
  if (!m) {
    const p = (key.materials || FALLBACK.materials);
    m = {
      clay: new THREE.MeshStandardMaterial(p.clay),
      shade: new THREE.MeshStandardMaterial(p.clayShade),
      graphite: new THREE.MeshStandardMaterial(p.graphite),
      clayDS: new THREE.MeshStandardMaterial({ ...p.clay, side: THREE.DoubleSide }),
    };
    shared.set(key, m);
  }
  return m;
}
const FALLBACK = {
  materials: {
    clay: { color: 0xe9e6df, roughness: 0.82, metalness: 0 },
    clayShade: { color: 0xb9b5ac, roughness: 0.85, metalness: 0 },
    graphite: { color: 0x2b2b2e, roughness: 0.55, metalness: 0.2 },
    signal: { color: 0xff4d00, emissive: 0xff4d00, emissiveIntensity: 1.6, roughness: 0.4, metalness: 0 },
  },
  hex: { accent: 0xff4d00 },
};

// ------------------------------------------------------------------ builder
// One Kit per piece: tracks what the piece owns so dispose() is complete,
// and offers small helpers so each piece reads like a description.
class Kit {
  constructor(theme) {
    this.theme = theme || FALLBACK;
    this.m = sharedMats(this.theme);
    this.own = [];          // materials owned by this piece
    const sig = (this.theme.materials || FALLBACK.materials).signal;
    this.signalMax = sig.emissiveIntensity ?? 1.6;
    this.accent = new THREE.Color((this.theme.hex && this.theme.hex.accent) ?? 0xff4d00);
    // The one accent material of the piece. Its glow follows focus.
    this.signal = this.ownMat(new THREE.MeshStandardMaterial({ ...sig, emissiveIntensity: 0.12 }));
  }
  ownMat(mat) { this.own.push(mat); return mat; }
  // A see-through accent (beams, pulses, fans), additive so it reads as light.
  glowMat(opacity = 0) {
    return this.ownMat(new THREE.MeshBasicMaterial({
      color: this.accent, transparent: true, opacity, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    }));
  }
  // Set the accent glow: 0 = asleep, 1 = fully awake.
  wake(f) { this.signal.emissiveIntensity = lerp(0.12, this.signalMax, f); }

  mesh(geo, mat, parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const o = new THREE.Mesh(geo, mat);
    o.position.set(x, y, z);
    o.rotation.set(rx, ry, rz);
    if (parent) parent.add(o);
    return o;
  }
  box(w, h, d, mat, parent, x, y, z, rx, ry, rz) {
    return this.mesh(new THREE.BoxGeometry(w, h, d), mat, parent, x, y, z, rx, ry, rz);
  }
  rbox(w, h, d, r, mat, parent, x, y, z, rx, ry, rz) {
    r = Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3);
    return this.mesh(new RoundedBoxGeometry(w, h, d, 2, r), mat, parent, x, y, z, rx, ry, rz);
  }
  cyl(rt, rb, h, seg, mat, parent, x, y, z, rx, ry, rz) {
    return this.mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, parent, x, y, z, rx, ry, rz);
  }
  // A wheel whose axle runs along z.
  wheel(r, w, mat, parent, x, y, z) {
    return this.cyl(r, r, w, 18, mat, parent, x, y, z, Math.PI / 2, 0, 0);
  }
  // Prism from a 2D outline (in the x/y plane), extruded along z and centred.
  prism(points, depth, mat, parent, x, y, z, rx, ry, rz) {
    const s = new THREE.Shape(points.map(([a, b]) => new THREE.Vector2(a, b)));
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
    g.translate(0, 0, -depth / 2);
    return this.mesh(g, mat, parent, x, y, z, rx, ry, rz);
  }
  // Merge every mesh under `root` into one mesh per material. Use for parts
  // that never move relative to each other. Returns a new group in its place.
  bake(root) {
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const byMat = new Map();
    const rel = new THREE.Matrix4();
    root.traverse((o) => {
      if (!o.isMesh) return;
      rel.multiplyMatrices(inv, o.matrixWorld);
      let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(rel);
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      o.geometry.dispose();
      if (!byMat.has(o.material)) byMat.set(o.material, []);
      byMat.get(o.material).push(g);
    });
    const out = new THREE.Group();
    out.position.copy(root.position);
    out.quaternion.copy(root.quaternion);
    out.scale.copy(root.scale);
    for (const [mat, geos] of byMat) {
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      out.add(new THREE.Mesh(merged, mat));
    }
    if (root.parent) { const p = root.parent; p.remove(root); p.add(out); }
    return out;
  }
}

// Point the local +x axis of `o` along the direction (tx, tz) on the ground.
function heading(o, tx, tz) { o.rotation.y = Math.atan2(-tz, tx); }

// --------------------------------------------------------------- the pieces
// Each builder fills `root` and returns tick(t, f, dt) for its moving parts.
// t is seconds, f is eased focus 0..1, dt is seconds since the last frame.
const BUILDERS = {

  // Covered Cams: an inside-cab camera on a windscreen mount. A paper flap
  // covers the lens; on focus it peels away and the lens wakes up.
  covered(k, root) {
    const { clay, shade, graphite } = k.m;
    const S = new THREE.Group(); root.add(S);
    k.cyl(0.2, 0.24, 0.05, 32, shade, S, 0, 0.025, 0);               // suction foot
    k.cyl(0.03, 0.03, 0.42, 12, clay, S, 0, 0.26, 0, 0, 0, 0.18);     // arm
    k.mesh(new THREE.SphereGeometry(0.06, 16, 10), shade, S, -0.04, 0.48, 0); // ball joint
    const cam = new THREE.Group(); cam.position.set(-0.04, 0.6, 0.02); root.add(cam);
    const C = new THREE.Group(); cam.add(C);
    k.rbox(0.5, 0.3, 0.26, 0.06, clay, C, 0, 0, 0);                   // body
    k.rbox(0.42, 0.04, 0.2, 0.015, shade, C, 0, 0.17, 0);             // top vent
    k.cyl(0.11, 0.12, 0.06, 32, graphite, C, 0.06, 0, 0.15, Math.PI / 2);  // lens barrel
    k.cyl(0.075, 0.075, 0.02, 28, shade, C, 0.06, 0, 0.185, Math.PI / 2);  // lens ring
    k.cyl(0.02, 0.02, 0.012, 10, graphite, C, -0.17, 0.08, 0.135, Math.PI / 2); // status dot frame
    k.bake(C);
    const pupil = k.cyl(0.045, 0.045, 0.02, 24, k.signal, cam, 0.06, 0, 0.19, Math.PI / 2);
    // the cover: a sticky flap hinged on its top edge
    const hinge = new THREE.Group(); hinge.position.set(0.06, 0.13, 0.2); cam.add(hinge);
    const flap = k.rbox(0.26, 0.24, 0.012, 0.01, clay, hinge, 0, -0.12, 0.004);
    k.box(0.2, 0.03, 0.004, shade, flap, 0, 0.08, 0.007);             // tape strip
    // scan bracket corners that appear when the camera is looking
    const scan = k.glowMat(0);
    const brackets = new THREE.Group(); brackets.position.set(0.06, 0, 0.26); cam.add(brackets);
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      k.box(0.06, 0.008, 0.004, scan, brackets, sx * 0.13, sy * 0.15, 0);
      k.box(0.008, 0.06, 0.004, scan, brackets, sx * 0.157, sy * 0.123, 0);
    }
    return (t, f) => {
      const open = span(f, 0, 0.7);
      hinge.rotation.x = -open * 2.0;
      hinge.position.y = 0.13 + open * 0.02;
      k.wake(span(f, 0.35, 1));
      pupil.scale.setScalar(1 + 0.06 * f * Math.sin(t * 3));
      scan.opacity = span(f, 0.6, 1) * (0.55 + 0.25 * Math.sin(t * 4));
      brackets.scale.setScalar(lerp(1.25, 1, span(f, 0.6, 1)));
      cam.rotation.y = -0.12 + 0.12 * f;
    };
  },

  // DarView: a small Amman house inside the rings of a 360° view. On focus
  // the roof lifts to show the lit room and the view rings turn.
  darview(k, root) {
    const { clay, shade, graphite } = k.m;
    const S = new THREE.Group(); root.add(S);
    k.cyl(0.46, 0.48, 0.04, 48, shade, S, 0, 0.02, 0);                 // ground disc
    k.rbox(0.44, 0.26, 0.34, 0.012, clay, S, 0, 0.17, 0);             // walls
    k.box(0.1, 0.16, 0.01, graphite, S, -0.08, 0.12, 0.172);          // door
    k.box(0.1, 0.08, 0.01, graphite, S, 0.11, 0.2, 0.172);            // window
    k.box(0.01, 0.08, 0.1, graphite, S, 0.222, 0.2, 0);               // side window
    k.box(0.12, 0.02, 0.08, shade, S, -0.08, 0.05, 0.21);             // step
    k.cyl(0.05, 0.06, 0.16, 10, shade, S, -0.33, 0.1, 0.2);           // planter
    k.mesh(new THREE.SphereGeometry(0.08, 12, 8), clay, S, -0.33, 0.24, 0.2); // tree
    k.bake(S);
    const room = k.box(0.4, 0.004, 0.3, k.signal, root, 0, 0.301, 0); // lit floor inside
    room.visible = false;
    const roof = k.prism([[-0.26, 0], [0.26, 0], [0, 0.17]], 0.4, graphite, root, 0, 0.3, 0);
    const rings = new THREE.Group(); rings.position.y = 0.42; root.add(rings);
    const ringGeo = new THREE.TorusGeometry(0.44, 0.006, 6, 96);
    const r1 = k.mesh(ringGeo, shade, rings, 0, 0, 0, Math.PI / 2);
    const r2 = k.mesh(ringGeo, shade, rings, 0, 0, 0, 0, 0, 0);
    const tilt = new THREE.Group(); rings.add(tilt); tilt.add(r2);
    const dot = new THREE.SphereGeometry(0.022, 12, 8);
    const hot = [];
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3 + 0.4;
      hot.push(k.mesh(dot, k.signal, r1, Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0));
    }
    return (t, f, dt) => {
      const lift = span(f, 0, 0.8);
      roof.position.y = 0.3 + lift * 0.22;
      roof.rotation.z = lift * 0.12;
      room.visible = lift > 0.02;
      k.wake(f);
      rings.rotation.y += dt * lerp(0.15, 0.7, f);
      tilt.rotation.x = lerp(0.35, 1.1, f);
      rings.scale.setScalar(lerp(0.94, 1, f));
      for (let i = 0; i < 3; i++) hot[i].scale.setScalar(1 + 0.4 * f * (0.5 + 0.5 * Math.sin(t * 3 + i * 2)));
    };
  },

  // Grab&Go: a walk-out shop. A paper bag between two sensor gate posts;
  // on focus the goods lift out of the bag and the gate lights up.
  grab(k, root) {
    const { clay, shade, graphite } = k.m;
    const S = new THREE.Group(); root.add(S);
    k.box(0.92, 0.02, 0.5, shade, S, 0, 0.01, 0);                       // floor mat
    for (const sx of [-1, 1]) {
      k.rbox(0.06, 0.78, 0.12, 0.02, graphite, S, sx * 0.4, 0.4, 0);     // gate posts
      k.box(0.1, 0.02, 0.16, graphite, S, sx * 0.4, 0.02, 0);
    }
    k.box(0.3, 0.34, 0.2, clay, S, 0, 0.19, 0);                         // bag
    k.box(0.28, 0.006, 0.18, graphite, S, 0, 0.362, 0);                 // bag mouth
    k.box(0.3, 0.035, 0.2, shade, S, 0, 0.34, 0);                       // folded rim
    const handle = new THREE.TorusGeometry(0.07, 0.009, 6, 20, Math.PI);
    k.mesh(handle, shade, S, 0, 0.36, 0.08);
    k.mesh(handle, shade, S, 0, 0.36, -0.08);
    k.bake(S);
    const strips = [];
    for (const sx of [-1, 1]) strips.push(k.box(0.012, 0.6, 0.02, k.signal, root, sx * 0.4 - sx * 0.031, 0.42, 0));
    // the goods: a can, a carton and a bottle
    const goods = [];
    const can = new THREE.Group();
    k.cyl(0.045, 0.045, 0.12, 20, clay, can, 0, 0, 0);
    k.cyl(0.046, 0.046, 0.03, 20, graphite, can, 0, 0.01, 0);
    goods.push([can, -0.08, 0.27, 0.02, -0.18, 0.66, 0.05]);
    const carton = new THREE.Group();
    k.rbox(0.11, 0.16, 0.06, 0.01, clay, carton, 0, 0, 0);
    k.box(0.112, 0.05, 0.062, graphite, carton, 0, 0.03, 0);
    goods.push([carton, 0.02, 0.3, -0.03, 0.02, 0.8, -0.02]);
    const bottle = new THREE.Group();
    k.cyl(0.04, 0.04, 0.13, 18, clay, bottle, 0, 0, 0);
    k.cyl(0.018, 0.035, 0.05, 14, clay, bottle, 0, 0.09, 0);
    k.cyl(0.02, 0.02, 0.02, 12, graphite, bottle, 0, 0.125, 0);
    goods.push([bottle, 0.08, 0.27, 0.02, 0.2, 0.68, 0.06]);
    for (const g of goods) root.add(g[0]);
    return (t, f) => {
      k.wake(f);
      for (let i = 0; i < goods.length; i++) {
        const [g, x0, y0, z0, x1, y1, z1] = goods[i];
        const u = span(f, i * 0.15, 0.55 + i * 0.15);
        const bob = 0.012 * u * Math.sin(t * 1.6 + i * 2);
        g.position.set(lerp(x0, x1, u), lerp(y0, y1, u) + bob, lerp(z0, z1, u));
        g.rotation.set(0, u * (0.6 + i * 0.3) + 0.2 * Math.sin(t * 0.7 + i), lerp(0, (i - 1) * 0.25, u));
      }
      const s = 0.6 + 0.4 * f;
      for (const st of strips) st.scale.y = s;
    };
  },

  // JAGP: a 1:10 race car on a loop of track. On focus it laps the track,
  // wheels turning, tail light lit.
  jagp(k, root) {
    const { clay, shade, graphite } = k.m;
    const L = 0.42, R = 0.21, W = 0.1;
    const P = 2 * L + 2 * Math.PI * R;
    // position and direction at distance s along the loop
    const at = (s, out) => {
      s = ((s % P) + P) % P;
      if (s < L) return out.set(-L / 2 + s, R, 1, 0);
      s -= L;
      if (s < Math.PI * R) { const a = s / R; return out.set(L / 2 + R * Math.sin(a), R * Math.cos(a), Math.cos(a), -Math.sin(a)); }
      s -= Math.PI * R;
      if (s < L) return out.set(L / 2 - s, -R, -1, 0);
      s -= L;
      const a = s / R; return out.set(-L / 2 - R * Math.sin(a), -R * Math.cos(a), -Math.cos(a), Math.sin(a));
    };
    const S = new THREE.Group(); root.add(S);
    k.rbox(0.98, 0.03, 0.66, 0.015, shade, S, 0, 0.015, 0);           // base board
    // track ribbon
    const N = 120, pos = [], idx = [], v = new THREE.Vector4();
    for (let i = 0; i <= N; i++) {
      at(i / N * P, v);
      const nx = -v.w, nz = v.z;        // left normal of (tx, tz)
      pos.push(v.x + nx * W / 2, 0.032, v.y + nz * W / 2, v.x - nx * W / 2, 0.032, v.y - nz * W / 2);
      if (i < N) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    tg.setIndex(idx); tg.computeVertexNormals();
    // keep faces up regardless of winding
    const nrm = tg.attributes.normal; for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    k.mesh(tg, graphite, S, 0, 0, 0);
    k.box(0.012, 0.004, W, clay, S, -0.06, 0.035, R);                  // start line
    for (const sx of [-1, 1]) k.box(0.008, 0.16, 0.008, clay, S, -0.06, 0.11, R + sx * 0.07); // gantry
    k.box(0.008, 0.012, 0.15, clay, S, -0.06, 0.19, R);
    k.bake(S);
    // the car (forward = +x)
    const car = new THREE.Group(); car.scale.setScalar(1.4); root.add(car);
    const body = new THREE.Group(); car.add(body);
    k.rbox(0.22, 0.04, 0.1, 0.015, clay, body, 0, 0.06, 0);
    k.rbox(0.09, 0.035, 0.07, 0.015, clay, body, -0.01, 0.09, 0);      // cockpit cover
    k.box(0.03, 0.035, 0.11, shade, body, -0.1, 0.1, 0);               // wing
    k.cyl(0.018, 0.018, 0.02, 14, graphite, body, 0.04, 0.12, 0);      // lidar puck
    k.box(0.035, 0.008, 0.1, shade, body, 0.115, 0.045, 0);            // front splitter
    k.bake(body);
    k.box(0.006, 0.014, 0.05, k.signal, car, -0.113, 0.068, 0);        // tail light
    const wheels = [];
    const wg = new THREE.CylinderGeometry(0.028, 0.028, 0.022, 14);
    for (const [x, z] of [[0.07, 0.055], [0.07, -0.055], [-0.07, 0.055], [-0.07, -0.055]]) {
      const w = k.mesh(wg, graphite, car, x, 0.034, z, Math.PI / 2); wheels.push(w);
    }
    let s = 0;
    return (t, f, dt) => {
      k.wake(f);
      const speed = 0.9 * span(f, 0.1, 1);
      s += speed * dt;
      at(s, v);
      car.position.set(v.x, 0, v.y);
      heading(car, v.z, v.w);
      for (const w of wheels) w.rotation.y -= speed * dt / 0.028;
      body.rotation.x = 0.05 * speed * Math.sin(t * 2);   // a little body roll
    };
  },

  // Line Follower: a two-wheel robot with a sensor bar, on a white mat with a
  // black line. On focus it runs the line and its sensor LEDs light up.
  line(k, root) {
    const { clay, shade, graphite } = k.m;
    const RL = 0.32;
    const S = new THREE.Group(); root.add(S);
    k.cyl(0.47, 0.47, 0.025, 56, clay, S, 0, 0.0125, 0);              // white mat
    k.mesh(new THREE.RingGeometry(RL - 0.022, RL + 0.022, 72), graphite, S, 0, 0.026, 0, -Math.PI / 2); // the line
    k.bake(S);
    const bot = new THREE.Group(); bot.scale.setScalar(1.5); root.add(bot);
    const B = new THREE.Group(); bot.add(B);
    // board: a rounded arrow shape, forward = +x
    k.prism([[-0.12, -0.08], [0.05, -0.08], [0.13, -0.05], [0.13, 0.05], [0.05, 0.08], [-0.12, 0.08]], 0.012, shade, B, 0, 0.06, 0, Math.PI / 2);
    k.rbox(0.07, 0.04, 0.06, 0.008, graphite, B, -0.05, 0.088, 0);    // battery
    k.rbox(0.05, 0.012, 0.04, 0.004, clay, B, 0.03, 0.072, 0);        // controller
    k.box(0.02, 0.012, 0.16, clay, B, 0.125, 0.052, 0);                // sensor bar
    k.mesh(new THREE.SphereGeometry(0.018, 10, 8), clay, B, 0.08, 0.018, 0); // caster
    for (const z of [-0.07, 0.07]) k.rbox(0.05, 0.03, 0.02, 0.005, shade, B, -0.07, 0.045, z * 1.05); // motors
    k.bake(B);
    const leds = [];
    const lg = new THREE.BoxGeometry(0.014, 0.006, 0.014);
    for (let i = 0; i < 5; i++) {
      const mat = i === 2 ? k.signal : k.ownMat(k.signal.clone());
      leds.push(k.mesh(lg, mat, bot, 0.13, 0.044, -0.06 + i * 0.03));
    }
    const wheels = [];
    const wg = new THREE.CylinderGeometry(0.045, 0.045, 0.018, 18);
    for (const z of [-0.1, 0.1]) wheels.push(k.mesh(wg, graphite, bot, -0.07, 0.045, z, Math.PI / 2));
    let a = 0.6;
    return (t, f, dt) => {
      const speed = 0.75 * span(f, 0.1, 1);          // m/s along the line
      a += speed * dt / RL;
      bot.position.set(RL * Math.cos(a), 0, -RL * Math.sin(a));
      heading(bot, -Math.sin(a), -Math.cos(a));
      // a small correcting wobble, like a PID chasing the line
      bot.rotation.y += 0.07 * speed * Math.sin(t * 7);
      for (const w of wheels) w.rotation.y -= speed * dt / 0.045;
      k.wake(f);
      for (let i = 0; i < 5; i++) {
        if (i === 2) continue;
        const near = Math.max(0, Math.sin(t * 7 + (i < 2 ? 0 : Math.PI)));
        leds[i].material.emissiveIntensity = lerp(0.12, k.signalMax, f * near * (i === 1 || i === 3 ? 1 : 0.5));
      }
    };
  },

  // Merlin: clinical supply. Vials in a rack in front of a forecast; on focus
  // the bars grow and a fan of Monte Carlo runs spreads from today.
  merlin(k, root) {
    const { clay, shade, graphite } = k.m;
    const S = new THREE.Group(); root.add(S);
    k.rbox(0.9, 0.04, 0.6, 0.015, shade, S, 0, 0.02, 0);               // base
    k.rbox(0.42, 0.05, 0.14, 0.012, clay, S, -0.18, 0.065, 0.16);      // vial rack
    for (let i = 0; i < 4; i++) {
      const x = -0.33 + i * 0.1;
      k.cyl(0.035, 0.035, 0.18, 18, clay, S, x, 0.16, 0.16);            // vial
      k.cyl(0.022, 0.035, 0.02, 18, clay, S, x, 0.26, 0.16);            // shoulder
      k.cyl(0.026, 0.026, 0.035, 18, graphite, S, x, 0.285, 0.16);     // cap
      k.cyl(0.036, 0.036, 0.05, 18, shade, S, x, 0.15, 0.16);          // label
    }
    k.box(0.8, 0.004, 0.004, graphite, S, 0, 0.045, -0.2);              // time axis
    k.bake(S);
    // forecast bars (grow on focus)
    const H = [0.16, 0.22, 0.2, 0.28, 0.34, 0.3, 0.4, 0.46];
    const bars = [];
    const bg = new THREE.BoxGeometry(0.06, 1, 0.06); bg.translate(0, 0.5, 0);
    for (let i = 0; i < H.length; i++) bars.push(k.mesh(bg, clay, root, -0.34 + i * 0.075 + 0.08, 0.04, -0.16));
    // Monte Carlo fan: thin lines from "today" into the future
    const RUNS = 28, STEPS = 8, seg = [];
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const x0 = 0.2, x1 = 0.44, y0 = 0.5;
    for (let r = 0; r < RUNS; r++) {
      let y = y0, px = x0, py = y0;
      const drift = (rnd() - 0.5) * 0.06;
      for (let s = 1; s <= STEPS; s++) {
        const x = x0 + (x1 - x0) * s / STEPS;
        y += drift + (rnd() - 0.5) * 0.04;
        seg.push(px, py, -0.2, x, y, -0.2);
        px = x; py = y;
      }
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    const fanMat = k.ownMat(new THREE.LineBasicMaterial({ color: k.accent, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    const fan = new THREE.LineSegments(fg, fanMat); root.add(fan);
    const today = k.mesh(new THREE.SphereGeometry(0.018, 12, 8), k.signal, root, x0, y0, -0.2);
    return (t, f) => {
      k.wake(f);
      for (let i = 0; i < bars.length; i++) {
        const u = span(f, i * 0.06, 0.4 + i * 0.06);
        bars[i].scale.y = lerp(0.06, H[i], u);
      }
      const g = span(f, 0.45, 1);
      fanMat.opacity = 0.5 * g;
      // the fan grows out of "today" (scale about that point)
      const gs = Math.max(g, 1e-3);
      fan.position.set(x0 * (1 - gs), y0 * (1 - gs), 0);
      fan.scale.set(gs, gs, 1);
      fan.visible = g > 0.001;
      today.scale.setScalar(Math.max(1e-3, g) * (1 + 0.3 * (0.5 + 0.5 * Math.sin(t * 3))));
      today.visible = g > 0.001;
    };
  },

  // OpenAMR Swarm: a warehouse robot (from the Isaac Sim render): white body,
  // dark skirt, lifting top tray, corner beacons, light on the floor ahead.
  openamr(k, root) {
    const { clay, shade, graphite } = k.m;
    const amr = new THREE.Group(); root.add(amr);
    const B = new THREE.Group(); amr.add(B);
    k.rbox(0.64, 0.1, 0.5, 0.05, graphite, B, 0, 0.07, 0);              // skirt
    k.rbox(0.62, 0.04, 0.48, 0.03, shade, B, 0, 0.13, 0);               // light-band carrier
    k.rbox(0.66, 0.14, 0.52, 0.06, clay, B, 0, 0.22, 0);                // body
    k.rbox(0.12, 0.04, 0.012, 0.008, graphite, B, 0.04, 0.14, 0.26);    // front sensor
    k.cyl(0.03, 0.03, 0.01, 18, shade, B, -0.2, 0.22, 0.262, Math.PI / 2); // badge
    for (const [x, z] of [[0.22, 0.17], [-0.22, 0.17], [0.22, -0.17], [-0.22, -0.17]])
      k.cyl(0.032, 0.032, 0.02, 14, shade, B, x * 1.25, 0.3, z * 1.25);  // beacon bases
    k.bake(B);
    const tray = new THREE.Group(); tray.position.y = 0.3; amr.add(tray);
    const T = new THREE.Group(); tray.add(T);
    k.rbox(0.42, 0.02, 0.32, 0.008, shade, T, 0, 0.012, 0);
    for (const z of [-0.15, 0.15]) k.rbox(0.42, 0.045, 0.018, 0.006, shade, T, 0, 0.04, z);
    k.cyl(0.05, 0.05, 0.02, 16, graphite, T, 0, -0.005, 0);
    k.bake(T);
    const beacons = [];
    const bg = new THREE.CylinderGeometry(0.022, 0.026, 0.04, 14);
    for (const [x, z] of [[0.22, 0.17], [-0.22, 0.17], [0.22, -0.17], [-0.22, -0.17]])
      beacons.push(k.mesh(bg, k.signal, amr, x * 1.25, 0.33, z * 1.25));
    const band = k.box(0.6, 0.012, 0.002, k.signal, amr, 0, 0.13, 0.242);
    // floor light ahead, like the render
    const beamMat = k.glowMat(0);
    const bgeo = new THREE.PlaneGeometry(1, 1); bgeo.translate(0, 0.5, 0);
    const beam = k.mesh(bgeo, beamMat, amr, 0, 0.004, 0.25, -Math.PI / 2);
    beam.scale.set(0.34, 0.28, 1);
    beam.rotation.x = Math.PI / 2;   // lie flat, pointing +z
    return (t, f) => {
      const lift = span(f, 0.1, 0.7);
      tray.position.y = 0.3 + lift * 0.06;
      k.wake(f * (0.75 + 0.25 * Math.sin(t * 4)));
      amr.position.z = 0.04 * Math.sin(t * 0.8) * f - 0.04;
      beamMat.opacity = 0.5 * span(f, 0.3, 1);
      band.scale.x = 0.3 + 0.7 * f;
    };
  },

  // Sumo Robot: the boxy black robot from the HTU contest, battery pack on
  // top and a wedge blade, on a dohyo. On focus its eyes light up and it lunges.
  sumo(k, root) {
    const { clay, shade, graphite } = k.m;
    const S = new THREE.Group(); root.add(S);
    k.cyl(0.47, 0.48, 0.05, 56, clay, S, 0, 0.025, 0);                 // dohyo
    k.mesh(new THREE.TorusGeometry(0.44, 0.012, 6, 72), graphite, S, 0, 0.05, 0, Math.PI / 2); // edge line
    for (const sx of [-1, 1]) k.box(0.012, 0.003, 0.08, graphite, S, sx * 0.1, 0.051, 0); // start lines
    k.bake(S);
    const bot = new THREE.Group(); bot.position.y = 0.05; root.add(bot);
    const B = new THREE.Group(); bot.add(B);
    // chassis: side profile with a rounded back, extruded across the width
    k.prism([[-0.17, 0.02], [0.13, 0.02], [0.13, 0.27], [-0.11, 0.27], [-0.15, 0.25], [-0.17, 0.21]], 0.34, graphite, B, 0, 0, 0);
    k.prism([[0.13, 0.0], [0.24, 0.0], [0.13, 0.12]], 0.36, graphite, B, 0, 0, 0); // wedge blade
    for (let i = 0; i < 8; i++) k.box(0.02, 0.004, 0.02, shade, B, 0.2, 0.004, -0.16 + i * 0.045, 0, Math.PI / 4); // blade teeth
    k.box(0.2, 0.03, 0.18, shade, B, -0.02, 0.285, 0);                   // battery holder
    for (let i = 0; i < 4; i++) k.cyl(0.022, 0.022, 0.16, 14, clay, B, -0.08 + i * 0.042, 0.315, 0, Math.PI / 2); // cells
    for (const z of [-0.171, 0.171]) for (const [x, y] of [[-0.1, 0.07], [0.08, 0.07], [-0.1, 0.22], [0.08, 0.22]])
      k.cyl(0.01, 0.01, 0.006, 8, shade, B, x, y, z, Math.PI / 2);      // bolts
    k.bake(B);
    const eyes = [];
    for (const z of [-0.07, 0.07]) eyes.push(k.cyl(0.018, 0.018, 0.01, 14, k.signal, bot, 0.135, 0.2, z, 0, 0, Math.PI / 2));
    // the bot faces +z (toward the viewer)
    bot.rotation.y = -Math.PI / 2;
    return (t, f) => {
      k.wake(f);
      // short pushes, like it found the opponent
      const push = f * Math.max(0, Math.sin(t * 1.6)) ** 3;
      bot.position.z = -0.08 + push * 0.12;
      bot.rotation.x = -0.03 * push;
    };
  },

  // Trailer Check: a semi trailer on its landing gear. On focus the rear
  // doors swing open and a check mark lights up above it.
  trailer(k, root) {
    const { clay, shade, graphite } = k.m;
    const S = new THREE.Group(); root.add(S);
    const len = 0.86, h = 0.32, d = 0.24, y0 = 0.13;
    k.rbox(len, h, d, 0.012, clay, S, 0, y0 + h / 2, 0);                 // box
    for (let i = 0; i < 11; i++) {
      const x = -len / 2 + 0.06 + i * 0.074;
      for (const sz of [-1, 1]) k.box(0.008, h - 0.02, 0.006, shade, S, x, y0 + h / 2, sz * (d / 2 + 0.002)); // ribs
    }
    k.box(len - 0.02, 0.03, d - 0.02, shade, S, 0, y0 - 0.01, 0);       // frame rail
    k.box(0.003, h - 0.03, d - 0.03, graphite, S, len / 2 + 0.001, y0 + h / 2, 0); // dark doorway
    for (const x of [0.25, 0.33]) for (const z of [-0.085, 0.085]) k.wheel(0.055, 0.05, graphite, S, x, 0.055, z);
    k.box(0.14, 0.02, 0.24, shade, S, 0.29, 0.12, 0);                    // axle frame
    for (const z of [-0.07, 0.07]) { k.box(0.018, 0.11, 0.018, shade, S, -0.24, 0.065, z); k.box(0.05, 0.01, 0.04, shade, S, -0.24, 0.005, z); } // landing gear
    k.cyl(0.012, 0.012, 0.03, 8, graphite, S, -0.38, y0 - 0.03, 0);     // king pin
    k.bake(S);
    // rear doors on hinges at the box edges
    const doors = [];
    for (const sz of [-1, 1]) {
      const hinge = new THREE.Group(); hinge.position.set(len / 2 + 0.006, y0 + h / 2, sz * d / 2); root.add(hinge);
      const door = k.box(0.008, h - 0.012, d / 2 - 0.004, clay, hinge, 0, 0, -sz * (d / 4));
      k.box(0.004, h - 0.06, 0.008, shade, door, 0.006, 0, -sz * 0.03); // lock rod
      doors.push([hinge, sz]);
    }
    // the check mark
    const check = new THREE.Group(); check.position.set(0, 0.68, 0); root.add(check);
    const C = new THREE.Group(); check.add(C);
    k.rbox(0.07, 0.16, 0.035, 0.015, k.signal, C, -0.05, -0.02, 0, 0, 0, 0.75);
    k.rbox(0.07, 0.3, 0.035, 0.015, k.signal, C, 0.06, 0.04, 0, 0, 0, -0.62);
    k.bake(C);
    return (t, f) => {
      const open = span(f, 0, 0.6);
      for (const [hinge, sz] of doors) hinge.rotation.y = sz * open * 1.9;
      k.wake(f);
      const c = span(f, 0.45, 1);
      check.scale.setScalar(Math.max(c, 1e-3));
      check.visible = c > 0.001;
      check.position.y = 0.6 + 0.08 * c + 0.015 * Math.sin(t * 1.4);
      check.rotation.y = 0.25 * Math.sin(t * 0.6);
    };
  },

  // UGL Bots: a speed gauge with a red zone and alert pings, while a paper
  // plane (the Telegram alert) circles it. On focus the needle swings into
  // the red and pings go out.
  ugl(k, root) {
    const { clay, shade, graphite } = k.m;
    const cy = 0.42, R = 0.3;
    const S = new THREE.Group(); root.add(S);
    k.rbox(0.5, 0.04, 0.26, 0.015, shade, S, 0, 0.02, 0);                // base
    k.rbox(0.12, cy - 0.04, 0.1, 0.02, clay, S, 0, cy / 2, -0.02);        // stand
    k.cyl(R + 0.06, R + 0.06, 0.05, 48, clay, S, 0, cy, -0.04, Math.PI / 2); // dial back
    k.mesh(new THREE.TorusGeometry(R, 0.018, 8, 48, Math.PI), graphite, S, 0, cy, 0.0); // arc
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI - i * Math.PI / 10;
      const long = i % 5 === 0;
      k.box(long ? 0.06 : 0.035, 0.01, 0.01, graphite, S, Math.cos(a) * (R - 0.06), cy + Math.sin(a) * (R - 0.06), 0, 0, 0, a);
    }
    k.cyl(0.035, 0.035, 0.03, 18, graphite, S, 0, cy, 0.02, Math.PI / 2); // hub
    k.bake(S);
    const red = k.mesh(new THREE.TorusGeometry(R, 0.024, 8, 16, Math.PI / 4), k.signal, root, 0, cy, 0.006);
    const needle = new THREE.Group(); needle.position.set(0, cy, 0.04); root.add(needle);
    k.box(0.27, 0.014, 0.012, clay, needle, 0.115, 0, 0);
    // pings: rings that spread on the base
    const pings = [];
    const pg = new THREE.RingGeometry(0.97, 1, 64);
    for (let i = 0; i < 2; i++) {
      const m = k.glowMat(0);
      pings.push(k.mesh(pg, m, root, 0, 0.045, 0, -Math.PI / 2));
    }
    // paper plane
    const planeGeo = new THREE.BufferGeometry();
    planeGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      0.09, 0, 0, -0.06, 0, 0.06, -0.035, 0.006, 0,     // left wing
      0.09, 0, 0, -0.035, 0.006, 0, -0.06, 0, -0.06,    // right wing
      0.09, 0, 0, -0.035, 0.006, 0, -0.05, -0.03, 0,    // keel
    ], 3));
    planeGeo.computeVertexNormals();
    const plane = new THREE.Group(); plane.scale.setScalar(1.7); root.add(plane);
    k.mesh(planeGeo, k.m.clayDS, plane, 0, 0, 0);
    let pt = 0;
    return (t, f, dt) => {
      k.wake(f);
      const sp = span(f, 0, 0.8);
      needle.rotation.z = lerp(Math.PI - 0.25, 0.35, sp) + 0.06 * sp * Math.sin(t * 9);
      red.scale.setScalar(1);
      for (let i = 0; i < pings.length; i++) {
        const ph = ((t * 0.5 + i * 0.5) % 1);
        pings[i].scale.setScalar(0.15 + ph * 0.32);
        pings[i].material.opacity = f * (1 - ph) * 0.6;
      }
      pt += dt * lerp(0.35, 1.0, f);
      const a = pt;
      plane.position.set(Math.cos(a) * 0.36, 0.84 + 0.04 * Math.sin(a * 2), -Math.sin(a) * 0.3);
      heading(plane, -Math.sin(a) * 0.36, -Math.cos(a) * 0.3);
      plane.rotation.z = 0;
      plane.rotation.x = -0.35;
    };
  },
};

// ------------------------------------------------------------------- public
export function createObject(id, theme) {
  const build = BUILDERS[id];
  if (!build) throw new Error(`objects.js: unknown project id "${id}"`);
  const kit = new Kit(theme);
  const group = new THREE.Group();
  group.name = `piece:${id}`;
  const root = new THREE.Group();
  root.scale.setScalar(AUTHOR_SCALE);
  group.add(root);
  const tick = build(kit, root);

  let f = 0, last = null;
  const update = (time, focusAmount = 0, opts = {}) => {
    const dt = last === null ? 0 : Math.min(0.1, Math.max(0, time - last));
    last = time;
    // ease the target so a hard 0/1 from the world still moves smoothly
    const target = clamp01(focusAmount);
    f += (target - f) * Math.min(1, dt * 5 || (opts.reducedMotion ? 1 : 0));
    if (opts.reducedMotion) f = target;
    tick(time, smooth(f), opts.reducedMotion ? 0 : dt);
  };
  update(0, 0);

  const dispose = () => {
    group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    for (const m of kit.own) m.dispose();
    group.clear();
  };
  return { group, update, dispose };
}

export default createObject;
