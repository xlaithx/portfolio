// world.js: the 3D studio. Renderer, camera, lights, fog, floor, picking and
// the render loop. The project pieces come from objects.js (createObject); the
// look comes from theme.js; the text panel is HTML and lives in main.js.
//
//   import { createWorld, supportsWebGL } from './world.js';
//   if (!supportsWebGL()) showFallback();
//   const world = createWorld(canvas, { projects, createObject, theme });
//   world.on('select', (id) => world.focus(id));
//
// Layout: the ten pieces stand round a closed loop on the studio floor. A
// hairline is drawn along the loop and a small line-follower robot drives it,
// leaving a short orange trace. When a piece is focused the camera travels
// along the loop behind the robot to that piece, like the robot is leading
// you there. Overview is a slow high orbit over the whole floor.
//
// Methods: focus(id), overview(), next(), prev(), scrub(u), resize(),
//   screenPosition(id), setMood(hour), setPaused(bool), dispose().
// Events (on(name, fn) returns an unsubscribe):
//   select  (id)        click/tap on a piece, or Enter with the canvas focused
//   hover   (id|null)   pointer over a piece (mouse only)
//   focus   (id|null)   camera starts moving to a piece (null = overview)
//   arrive  (id|null)   camera has settled
//   overview ()         the user stepped back inside the world (empty tap, Esc)
//   mood    ({name,label})  Amman light mood applied
//   lost / restored     WebGL context lost / restored
//   quality ({dpr})     adaptive resolution changed

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';

export class WebGLUnavailableError extends Error {
  constructor(cause) {
    super('WebGL is not available');
    this.name = 'WebGLUnavailableError';
    this.code = 'WEBGL_UNAVAILABLE';
    this.cause = cause;
  }
}

// Cheap capability check for the page to decide on the fallback up front.
export function supportsWebGL() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export const PROJECT_IDS = ['covered', 'darview', 'grab', 'jagp', 'line', 'merlin', 'openamr', 'sumo', 'trailer', 'ugl'];

const FALLBACK_THEME = {
  colors: { bg: '#0B0B0C', fog: '#0B0B0C', floor: '#141416', grid: '#2A2A2D', clay: '#E9E6DF', clayShade: '#B9B5AC', graphite: '#2B2B2E', accent: '#FF4D00' },
  lighting: {
    exposure: 1, envIntensity: 0.35,
    ambient: { color: 0x1a1a1e, intensity: 0.6 },
    key: { color: 0xffe2c4, intensity: 2.4, position: [6, 9, 5], castShadow: true },
    rim: { color: 0x8fa4ff, intensity: 0.9, position: [-7, 4, -6] },
    focus: { color: 0xff4d00, intensity: 6, distance: 6 },
    fog: { near: 12, far: 38 }, shadowMapSize: 1024,
  },
  motion: { focusDuration: 1.4, overviewDuration: 1.8, idleSpin: 0.08 },
  pieceBounds: { width: 1.6, depth: 1.6, height: 1.8 },
  perf: { maxDPR: 1.5, maxDPRMobile: 1.25, noShadowsBelowWidth: 700 },
};

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (k, dt) => 1 - Math.exp(-k * dt); // frame-rate independent lerp factor
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wrap = (v, n) => ((v % n) + n) % n;
const wrapDelta = (from, to, n) => { let d = wrap(to - from, n); if (d > n / 2) d -= n; return d; };

export function createWorld(canvas, opts = {}) {
  const theme = mergeTheme(opts.theme);
  const C = theme.colors, L = theme.lighting, B = theme.pieceBounds;
  const ids = (opts.projects?.length ? opts.projects : PROJECT_IDS).map((p) => (typeof p === 'string' ? p : p.id));
  const N = ids.length;
  const reduceQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = opts.reducedMotion ?? reduceQuery.matches;
  const autoFocus = opts.autoFocus !== false;
  const isCoarse = matchMedia('(pointer: coarse)').matches;

  let raf = 0, last = performance.now(), clockT = 0, dirty = true, idleFor = 0, disposed = false;
  let paused = false, onScreen = true, lost = false;

  // ---------- renderer ----------
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !isCoarse || devicePixelRatio < 2, alpha: false, powerPreference: 'high-performance' });
  } catch (e) {
    canvas.dispatchEvent(new CustomEvent('world:unavailable', { bubbles: true }));
    throw new WebGLUnavailableError(e);
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = L.exposure ?? 1;
  renderer.setClearColor(C.bg, 1);
  const maxDPR = isCoarse ? theme.perf.maxDPRMobile : theme.perf.maxDPR;
  let dpr = Math.min(devicePixelRatio || 1, maxDPR);
  renderer.setPixelRatio(dpr);

  if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
  if (!canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label', 'Studio with ten projects. Use the left and right arrow keys to move between them, Enter to open one, Escape to step back.');
  canvas.style.touchAction = 'pan-y'; // vertical swipes still scroll the page

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.bg);
  scene.fog = new THREE.Fog(C.fog, L.fog.near, L.fog.far);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = L.envIntensity ?? 0.35;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 120);

  // ---------- lights ----------
  const ambient = new THREE.AmbientLight(L.ambient.color, L.ambient.intensity);
  const key = new THREE.DirectionalLight(L.key.color, L.key.intensity);
  const rim = new THREE.DirectionalLight(L.rim.color, L.rim.intensity);
  rim.position.fromArray(L.rim.position);
  const focusLight = new THREE.PointLight(L.focus.color, 0, L.focus.distance, 2);
  scene.add(ambient, key, key.target, rim, focusLight);

  let shadows = false;
  function configureShadows() {
    const want = !!L.key.castShadow && innerWidth >= theme.perf.noShadowsBelowWidth && !isCoarse;
    if (want === shadows && renderer.shadowMap.enabled === want) return;
    shadows = want;
    renderer.shadowMap.enabled = want;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    key.castShadow = want;
    if (want) {
      const s = L.shadowMapSize || 1024;
      key.shadow.mapSize.set(s, s);
      Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 40 });
      key.shadow.camera.updateProjectionMatrix();
      key.shadow.bias = -0.0004;
      key.shadow.normalBias = 0.02;
      key.shadow.radius = 4;
    }
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }

  let mood = null;
  const keyDir = new THREE.Vector3();
  function setMood(hour) {
    const fn = theme.lightFor;
    mood = typeof fn === 'function' ? fn(hour) : null;
    const elev = mood?.elevation ?? 0.8;
    const az = 0.75; // key comes from front-right of the floor
    keyDir.set(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az)).normalize();
    key.color.set(mood?.key ?? L.key.color);
    key.intensity = mood?.keyIntensity ?? L.key.intensity;
    rim.color.set(mood?.rim ?? L.rim.color);
    if (mood) emit('mood', { name: mood.name, label: mood.label });
    invalidate();
  }

  // ---------- floor ----------
  const disposables = [];
  const track = (x) => (disposables.push(x), x);

  const dotTex = track(makeDotTexture(C.floor, C.grid));
  dotTex.wrapS = dotTex.wrapT = THREE.RepeatWrapping;
  dotTex.repeat.set(60, 60);
  dotTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const floor = new THREE.Mesh(
    track(new THREE.PlaneGeometry(120, 120)),
    track(new THREE.MeshStandardMaterial({ map: dotTex, color: 0x8a8a8a, roughness: 1, metalness: 0, envMapIntensity: 0.15 }))
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---------- the loop ----------
  const loopPts = [];
  for (let k = 0; k < 20; k++) {
    const t = (k / 20) * TAU;
    loopPts.push(new THREE.Vector3(9.4 * Math.cos(t), 0, 5.8 * Math.sin(t) + 0.6 * Math.sin(3 * t)));
  }
  const loop = new THREE.CatmullRomCurve3(loopPts, true, 'centripetal');
  loop.arcLengthDivisions = 800;
  loop.updateArcLengths();

  const hair = new THREE.Mesh(
    track(new THREE.TubeGeometry(loop, 400, 0.008, 4, true)),
    track(new THREE.MeshBasicMaterial({ color: C.grid, fog: true }))
  );
  hair.position.y = 0.006;
  scene.add(hair);

  const traceMat = track(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uHead: { value: 0 }, uLen: { value: 22 }, uColor: { value: new THREE.Color(C.accent) },
      uOpacity: { value: 1 }, uFog: { value: new THREE.Vector2(L.fog.near, L.fog.far) },
    },
    vertexShader: `varying float vU; varying float vDepth;
      void main(){ vU = uv.x; vec4 mv = modelViewMatrix * vec4(position,1.0); vDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uHead; uniform float uLen; uniform vec3 uColor; uniform float uOpacity; uniform vec2 uFog;
      varying float vU; varying float vDepth;
      void main(){ float d = fract(uHead - vU); float a = exp(-d * uLen) * (1.0 - smoothstep(0.0, 0.004, -d));
        a *= 1.0 - smoothstep(uFog.x, uFog.y, vDepth); gl_FragColor = vec4(uColor * a * uOpacity, 1.0); }`,
  }));
  const trace = new THREE.Mesh(track(new THREE.TubeGeometry(loop, 600, 0.016, 5, true)), traceMat);
  trace.position.y = 0.008;
  trace.renderOrder = 2;
  scene.add(trace);

  // the little line follower that leads the camera
  const bot = new THREE.Group();
  {
    const body = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.12, 0.05, 24)), track(new THREE.MeshStandardMaterial({ color: C.clay, roughness: 0.82 })));
    body.position.y = 0.045;
    const top = new THREE.Mesh(track(new THREE.BoxGeometry(0.1, 0.03, 0.06)), track(new THREE.MeshStandardMaterial({ color: C.graphite, roughness: 0.55, metalness: 0.2 })));
    top.position.set(-0.01, 0.085, 0);
    const led = new THREE.Mesh(track(new THREE.SphereGeometry(0.018, 10, 8)), track(new THREE.MeshStandardMaterial({ color: C.accent, emissive: C.accent, emissiveIntensity: 2.2 })));
    led.position.set(0.1, 0.05, 0);
    bot.add(body, top, led);
    bot.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  }
  scene.add(bot);

  // ---------- stations ----------
  const center = new THREE.Vector3();
  const shadowTex = track(makeBlobTexture());
  const blobGeo = track(new THREE.PlaneGeometry(1, 1));
  const ringGeo = track(new THREE.RingGeometry(0.98, 1, 96));
  const proxyGeo = track(new THREE.BoxGeometry(B.width * 1.15, B.height * 1.1, B.depth * 1.15));
  const proxyMat = track(new THREE.MeshBasicMaterial({ visible: false }));
  const INSET = 1.25; // pieces stand this far inside the line

  const stations = ids.map((id, i) => {
    const frac = i / N;
    const p = loop.getPointAt(frac);
    const n = outwardNormal(frac, new THREE.Vector3());
    const pos = p.clone().addScaledVector(n, -INSET);
    const base = Math.atan2(n.x, n.z); // piece's +z faces the outside, where the camera stands

    const root = new THREE.Group();
    root.position.copy(pos);
    const spin = new THREE.Group();
    spin.rotation.y = base;
    root.add(spin);

    const blob = new THREE.Mesh(blobGeo, track(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.75, color: 0x000000 })));
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.003;
    blob.scale.setScalar(Math.max(B.width, B.depth) * 1.5);
    blob.renderOrder = 1;

    const ringMat = track(new THREE.MeshBasicMaterial({ color: C.grid, transparent: true, opacity: 0.9 }));
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.004;
    ring.scale.setScalar(Math.max(B.width, B.depth) * 0.62);

    const proxy = new THREE.Mesh(proxyGeo, proxyMat);
    proxy.position.y = (B.height * 1.1) / 2;
    proxy.userData.id = id;

    root.add(blob, ring, proxy);
    scene.add(root);

    const st = { id, i, frac, cy: B.height * 0.45, size: Math.max(B.width, B.height), pos, normal: n, base, root, spin, ring, ringMat, proxy, obj: null, standIn: false,
      angle: 0, fa: 0, hover: 0, lift: 0 };
    mountObject(st);
    return st;
  });
  const byId = new Map(stations.map((s) => [s.id, s]));
  stations.forEach((s) => center.add(s.pos));
  center.divideScalar(N);

  function mountObject(st) {
    const place = (obj, standIn) => {
      if (disposed) { obj?.dispose?.(); return; }
      if (st.obj) { st.spin.remove(st.obj.group); st.obj.dispose?.(); }
      st.obj = obj; st.standIn = standIn;
      obj.group.traverse((o) => { if (o.isMesh) { const t = [].concat(o.material).some((m) => m?.transparent); o.castShadow = !t; o.receiveShadow = !t; } });
      st.spin.add(obj.group);
      // measure the piece so the camera frames what is really there
      st.root.updateWorldMatrix(true, true);
      const bb = new THREE.Box3().setFromObject(obj.group, true);
      if (!bb.isEmpty()) {
        const sz = bb.getSize(new THREE.Vector3());
        st.cy = clamp((bb.min.y + bb.max.y) / 2 - st.root.position.y, 0.2, B.height);
        st.size = clamp(Math.max(sz.x, sz.z, sz.y * 1.1), 0.6, Math.max(B.width, B.height) * 1.2);
      }
      invalidate();
    };
    let made = null;
    try { made = opts.createObject?.(st.id, theme) ?? null; } catch (e) { console.warn(`[world] createObject(${st.id}) failed`, e); }
    if (made && typeof made.then === 'function') {
      place(makeStandIn(st.i), true);
      made.then((o) => o?.group && place(o, false), (e) => console.warn(`[world] createObject(${st.id}) failed`, e));
    } else {
      place(made?.group ? made : makeStandIn(st.i), !made?.group);
    }
  }

  function makeStandIn(i) {
    const geos = [
      () => new THREE.BoxGeometry(1.1, 1.1, 1.1),
      () => new THREE.CylinderGeometry(0.55, 0.55, 1.3, 40),
      () => new THREE.IcosahedronGeometry(0.7, 1),
      () => new THREE.TorusGeometry(0.5, 0.18, 20, 48),
      () => new THREE.ConeGeometry(0.65, 1.4, 40),
    ];
    const geo = geos[i % geos.length]();
    geo.computeBoundingBox();
    const mat = new THREE.MeshStandardMaterial({ color: C.clay, roughness: 0.82, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = -geo.boundingBox.min.y + 0.05;
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshStandardMaterial({ color: C.accent, emissive: C.accent, emissiveIntensity: 0 }));
    led.position.set(0, mesh.position.y + geo.boundingBox.max.y + 0.12, 0);
    const group = new THREE.Group();
    group.add(mesh, led);
    return {
      group,
      update(t, f) { led.material.emissiveIntensity = 2 * f; mesh.rotation.y = reduced ? 0 : Math.sin(t * 0.3 + i) * 0.1; },
      dispose() { geo.dispose(); mat.dispose(); led.geometry.dispose(); led.material.dispose(); },
    };
  }

  function outwardNormal(frac, out) {
    const t = loop.getTangentAt(wrap(frac, 1));
    out.set(t.z, 0, -t.x).normalize();
    const p = loop.getPointAt(wrap(frac, 1));
    if (out.x * p.x + out.z * p.z < 0) out.negate();
    return out;
  }

  // ---------- camera state ----------
  const state = {
    u: 0, uTarget: 0,          // position along the loop in station units [0, N)
    blend: 0, blendTarget: 0,  // 0 = overview, 1 = at the loop
    focusId: null, arrived: true,
    az: -0.35, azVel: 0,       // overview orbit
    yaw: 0,                    // drag orbit around the focused piece
    botU: 0,                   // robot position in station units
    shift: 0,                  // panel offset blend
    px: 0, py: 0, pxs: 0, pys: 0, // pointer parallax (raw, smoothed)
  };

  let W = 1, H = 1, aspect = 1, portrait = null;
  let tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));

  function focusDistance(size) {
    // fit the piece in the area the HTML panel leaves free
    const hFrac = portrait ? 0.55 : 1, wFrac = portrait ? 1 : 0.6;
    const dH = (size / 0.6) / (2 * tanHalf) / hFrac;
    const dW = (size / 0.6) / (2 * tanHalf * aspect) / wFrac;
    return Math.max(dH, dW, 2.6);
  }
  // camera framing blended between the two stations either side of u
  function framingAt(u) {
    const a = Math.floor(wrap(u, N)), b = (a + 1) % N, f = wrap(u, N) - a;
    const sa = stations[a], sb = stations[b];
    return { cy: sa.cy + (sb.cy - sa.cy) * f, size: sa.size + (sb.size - sa.size) * f };
  }

  const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _t = new THREE.Vector3();
  const trackPos = new THREE.Vector3(), trackTgt = new THREE.Vector3();
  function trackPose(u, yaw, outPos, outTgt) {
    const frac = u / N;
    loop.getPointAt(wrap(frac, 1), _p);
    outwardNormal(frac, _n);
    outTgt.copy(_p).addScaledVector(_n, -INSET);
    const fr = framingAt(u);
    outTgt.y = fr.cy;
    const d = focusDistance(fr.size);
    const dir = _t.copy(_n).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw - 0.12);
    outPos.copy(outTgt).addScaledVector(dir, d * 0.96);
    outPos.y = outTgt.y + d * 0.34;
  }

  const ovPos = new THREE.Vector3(), ovTgt = new THREE.Vector3();
  function overviewPose(az, outPos, outTgt) {
    outTgt.copy(center); outTgt.y = 0;
    const R = portrait ? 13 / Math.max(aspect, 0.4) ** 0.5 : 15.5 / Math.min(aspect / 1.6, 1) ** 0.6;
    const h = portrait ? R * 1.25 : R * 0.68;
    outPos.set(center.x + Math.sin(az) * R, h, center.z + Math.cos(az) * R);
  }

  const camPos = new THREE.Vector3(), camTgt = new THREE.Vector3();
  function solveCamera(dt) {
    overviewPose(state.az, ovPos, ovTgt);
    trackPose(state.u, state.yaw, trackPos, trackTgt);
    const b = ease(clamp(state.blend, 0, 1));
    camPos.lerpVectors(ovPos, trackPos, b);
    camTgt.lerpVectors(ovTgt, trackTgt, b);
    camPos.y += Math.sin(b * Math.PI) * 2.5; // arc up and over, never through the floor
    // pointer parallax (mouse only, not under reduced motion)
    const k = damp(4, dt);
    state.pxs += (state.px - state.pxs) * k;
    state.pys += (state.py - state.pys) * k;
    if (!reduced) {
      camera.position.copy(camPos);
      camera.lookAt(camTgt);
      _t.set(1, 0, 0).applyQuaternion(camera.quaternion);
      camPos.addScaledVector(_t, state.pxs * 0.18);
      camPos.y += state.pys * 0.12;
    }
    camera.position.copy(camPos);
    camera.lookAt(camTgt);

    // fog recedes with the camera so the overview isn't swallowed
    const extra = Math.max(0, camPos.distanceTo(camTgt) - 6);
    scene.fog.near = L.fog.near + extra;
    scene.fog.far = L.fog.far + extra;
    traceMat.uniforms.uFog.value.set(scene.fog.near, scene.fog.far);

    // leave room for the panel: right 40% on desktop, bottom 45% on phones
    const s = state.shift;
    if (s > 0.001) camera.setViewOffset(W, H, portrait ? 0 : s * 0.2 * W, portrait ? s * 0.225 * H : 0, W, H);
    else camera.clearViewOffset();
  }

  // ---------- public API ----------
  const handlers = new Map();
  function on(name, fn) {
    if (!handlers.has(name)) handlers.set(name, new Set());
    handlers.get(name).add(fn);
    return () => handlers.get(name)?.delete(fn);
  }
  function off(name, fn) { handlers.get(name)?.delete(fn); }
  function emit(name, arg) { handlers.get(name)?.forEach((fn) => { try { fn(arg); } catch (e) { console.error(e); } }); }

  function focus(id) {
    const st = byId.get(id);
    if (!st) return;
    // from the overview, dive straight in; along the loop, travel the short way round
    if (state.blend < 0.5) { state.u = st.i; state.uAnim = null; }
    state.uTarget = state.u + wrapDelta(state.u, st.i, N);
    const du = Math.abs(state.uTarget - state.u);
    state.uAnim = du > 1e-3 ? { from: state.u, to: state.uTarget, t: 0, dur: Math.min(3.2, theme.motion.focusDuration * (0.8 + 0.35 * du)) } : null;
    tweenBlend(1, theme.motion.focusDuration);
    state.focusId = id;
    state.arrived = false;
    if (reduced) snap();
    emit('focus', id);
    invalidate();
  }
  function tweenBlend(to, dur) {
    if (state.blendTarget === to && !state.bAnim) return;
    state.blendTarget = to;
    state.bAnim = { from: state.blend, to, t: 0, dur: dur * Math.max(0.35, Math.abs(to - state.blend)) };
  }
  function overview() {
    state.uAnim = null;
    tweenBlend(0, theme.motion.overviewDuration);
    state.focusId = null;
    state.arrived = false;
    if (reduced) snap();
    emit('focus', null);
    invalidate();
  }
  const current = () => (state.focusId ? byId.get(state.focusId).i : Math.round(wrap(state.u, N)) % N);
  function next() { focus(ids[(current() + (state.focusId ? 1 : 0)) % N]); }
  function prev() { focus(ids[(current() - 1 + N) % N]); }
  // Scroll-driven travel: u in station units (0 = first piece, 1 = second...).
  function scrub(u) {
    tweenBlend(1, theme.motion.focusDuration);
    state.uAnim = null;
    state.uTarget = u;
    if (state.blend < 0.05) state.u = u;
    const near = ids[Math.round(wrap(u, N)) % N];
    if (state.focusId !== near) { state.focusId = near; emit('focus', near); }
    state.arrived = false;
    if (reduced) snap();
    invalidate();
  }
  function snap() {
    state.u = state.uTarget;
    state.blend = state.blendTarget;
    state.uAnim = state.bAnim = null;
    state.botU = state.u - 0.18;
    state.yaw = 0;
  }

  const _v = new THREE.Vector3();
  function screenPosition(id) {
    const st = byId.get(id);
    if (!st) return null;
    _v.copy(st.pos); _v.y = B.height + 0.15;
    _v.project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + (_v.x * 0.5 + 0.5) * r.width, y: r.top + (-_v.y * 0.5 + 0.5) * r.height, visible: _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1 };
  }

  // ---------- input ----------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const proxies = stations.map((s) => s.proxy);
  let hoverId = null;
  let drag = null;

  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(proxies, false)[0];
    return hit ? hit.object.userData.id : null;
  }
  function setHover(id) {
    if (id === hoverId) return;
    hoverId = id;
    canvas.style.cursor = id ? 'pointer' : '';
    emit('hover', id);
    invalidate();
  }
  function onPointerDown(e) {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, t: performance.now(), moved: false, type: e.pointerType };
    if (e.pointerType === 'mouse') canvas.setPointerCapture?.(e.pointerId);
  }
  function onPointerMove(e) {
    const r = canvas.getBoundingClientRect();
    if (e.pointerType === 'mouse') {
      state.px = ((e.clientX - r.left) / r.width) * 2 - 1;
      state.py = ((e.clientY - r.top) / r.height) * 2 - 1;
    }
    if (drag && drag.id === e.pointerId) {
      const dx = e.clientX - drag.lx;
      drag.lx = e.clientX;
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) drag.moved = true;
      if (drag.moved) {
        const rad = (dx / r.width) * Math.PI * 1.2;
        if (state.blendTarget > 0.5) state.yaw = clamp(state.yaw - rad, -0.7, 0.7);
        else { state.az -= rad; state.azVel = -rad / 0.016; }
        setHover(null);
      }
      invalidate();
    } else if (e.pointerType === 'mouse') {
      setHover(pick(e.clientX, e.clientY));
      invalidate();
    }
  }
  function onPointerUp(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag; drag = null;
    const dx = e.clientX - d.x, dt = performance.now() - d.t;
    if (!d.moved && dt < 600) {
      const id = pick(e.clientX, e.clientY);
      if (id) select(id);
      else if (state.focusId) { overview(); emit('overview'); } // tap on empty floor steps back
    } else if (d.type !== 'mouse' && state.blendTarget > 0.5 && Math.abs(dx) > 60 && dt < 500) {
      // quick horizontal swipe when focused: next / previous piece
      dx < 0 ? next() : prev();
    }
    invalidate();
  }
  function onPointerLeave() { state.px = state.py = 0; setHover(null); }
  function select(id) {
    emit('select', id);
    if (autoFocus && id !== state.focusId) focus(id);
  }
  function onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { next(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { prev(); e.preventDefault(); }
    else if (e.key === 'Home') { focus(ids[0]); e.preventDefault(); }
    else if (e.key === 'End') { focus(ids[N - 1]); e.preventDefault(); }
    else if (e.key === 'Escape' || e.key === 'Backspace') { if (state.focusId) { overview(); emit('overview'); e.preventDefault(); } }
    else if (e.key === 'Enter' || e.key === ' ') {
      const id = state.focusId ?? ids[current()];
      emit('select', id);
      if (!state.focusId && autoFocus) focus(id);
      e.preventDefault();
    }
  }
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('keydown', onKey);

  // ---------- sizing, visibility, quality ----------
  function resize() {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    if (w === W && h === H) return;
    const wasPortrait = portrait;
    W = w; H = h; aspect = w / h; portrait = aspect < 0.85;
    if (portrait !== wasPortrait && !state.focusId) state.az = portrait ? Math.PI / 2 - 0.25 : -0.35; // phones look down the long side of the loop
    renderer.setSize(w, h, false);
    camera.aspect = aspect;
    camera.fov = portrait ? 48 : 35;
    tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.updateProjectionMatrix();
    configureShadows();
    invalidate();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  const io = new IntersectionObserver(([en]) => { onScreen = en.isIntersecting; wake(); }, { threshold: 0 });
  io.observe(canvas);
  const onVis = () => wake();
  document.addEventListener('visibilitychange', onVis);
  const onReduce = (e) => { if (opts.reducedMotion == null) { reduced = e.matches; if (reduced) snap(); invalidate(); } };
  reduceQuery.addEventListener('change', onReduce);

  // adaptive resolution: drop DPR when frames are slow, creep back when fast
  let perfAcc = 0, perfN = 0, perfCooldown = 2;
  function adapt(frameMs) {
    if ((perfCooldown -= frameMs / 1000) > 0) return;
    perfAcc += frameMs; perfN++;
    if (perfN < 45) return;
    const avg = perfAcc / perfN; perfAcc = 0; perfN = 0;
    let nd = dpr;
    if (avg > 22 && dpr > 0.75) nd = Math.max(0.75, dpr - 0.25);
    else if (avg < 12 && dpr < Math.min(devicePixelRatio || 1, maxDPR)) nd = Math.min(Math.min(devicePixelRatio || 1, maxDPR), dpr + 0.125);
    if (nd !== dpr) { dpr = nd; renderer.setPixelRatio(dpr); perfCooldown = 1.5; emit('quality', { dpr }); }
  }

  // context loss: stop drawing, tell the page, carry on when restored
  const onLost = (e) => { e.preventDefault(); lost = true; emit('lost'); };
  const onRestored = () => { lost = false; configureShadows(); emit('restored'); wake(); };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // ---------- loop ----------
  function invalidate() { dirty = true; idleFor = 0; wake(); }
  function wake() { if (!raf && !disposed) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function running() { return !disposed && !paused && !lost && onScreen && !document.hidden; }

  function frame(now) {
    raf = 0;
    if (!running()) return;
    const dtRaw = (now - last) / 1000;
    // idle throttle: after 4 s without input or travel, draw at ~30 fps
    if (idleFor > 4 && dtRaw < 1 / 32) { raf = requestAnimationFrame(frame); return; }
    const dt = Math.min(dtRaw, 0.1);
    last = now;
    if (!reduced) clockT += dt;

    const moving = step(dt);
    for (const s of stations) s.obj?.update?.(clockT, s.fa, { reducedMotion: reduced });
    renderer.render(scene, camera);
    adapt(dtRaw * 1000);
    dirty = false;

    idleFor = moving || drag || hoverId ? 0 : idleFor + dt;
    // under reduced motion nothing animates on its own, so stop until the next change
    if (!reduced || moving || drag) raf = requestAnimationFrame(frame);
  }

  function step(dt) {
    let moving = false;
    // travel along the loop: eased tween for focus(), damped follow for scrub()
    const ua = state.uAnim;
    if (ua) {
      ua.t += dt;
      const k = clamp(ua.t / ua.dur, 0, 1);
      state.u = ua.from + (ua.to - ua.from) * ease(k);
      if (k >= 1) state.uAnim = null;
      moving = true;
    } else {
      const du = state.uTarget - state.u;
      if (Math.abs(du) > 1e-3) { state.u += du * damp(reduced ? 99 : 3, dt); moving = true; } else state.u = state.uTarget;
    }
    const ba = state.bAnim;
    if (ba) {
      ba.t += dt;
      const k = clamp(ba.t / ba.dur, 0, 1);
      state.blend = ba.from + (ba.to - ba.from) * k; // eased in solveCamera
      if (k >= 1) state.bAnim = null;
      moving = true;
    }
    state.shift = ease(clamp(state.blend, 0, 1));

    // overview orbit: inertia after a drag, then a slow drift
    if (!drag) {
      state.azVel *= Math.exp(-3 * dt);
      state.az += state.azVel * dt;
      if (!reduced && state.blendTarget < 0.5) state.az += 0.025 * dt;
      if (Math.abs(state.azVel) > 1e-3) moving = true;
      if (Math.abs(state.yaw) > 1e-4) { state.yaw *= Math.exp(-2.5 * dt); moving = true; }
    }

    // the robot: patrols in overview, leads the camera when travelling, parks before the piece
    const botGoal = state.blendTarget > 0.5 ? state.uTarget - 0.18 : null;
    if (botGoal == null) { if (!reduced) state.botU += 0.12 * dt; }
    else {
      const lead = state.u + Math.sign(state.uTarget - state.u) * 0.35 - 0.18;
      const goal = Math.abs(state.uTarget - state.u) > 0.4 ? lead : botGoal;
      const d = wrapDelta(state.botU, goal, N);
      state.botU += d * damp(reduced ? 99 : 3.2, dt);
    }
    placeBot();

    // stations: focus amount, hover lift, turntable
    const idleSpin = reduced ? 0 : (theme.motion.idleSpin ?? 0.08);
    for (const s of stations) {
      const dist = Math.abs(wrapDelta(state.u, s.i, N));
      const target = state.focusId === s.id ? clamp(1 - dist * 1.6, 0, 1) * ease(clamp(state.blend, 0, 1)) : 0;
      const hv = hoverId === s.id ? 1 : 0;
      s.fa += (Math.max(target, hv * 0.3) - s.fa) * damp(reduced ? 99 : 4, dt);
      s.hover += (hv - s.hover) * damp(8, dt);
      if (Math.abs(s.fa - target) > 2e-3 && hv === 0) moving = true;
      // turntable when idle, turn to a three-quarter view when focused
      const focused = state.focusId === s.id && state.blendTarget > 0.5;
      if (focused) {
        const goal = -0.45 + Math.round((s.angle + 0.45) / TAU) * TAU;
        s.angle += (goal - s.angle) * damp(reduced ? 99 : 2, dt);
      } else s.angle += idleSpin * dt * (1 - s.hover * 0.8);
      s.spin.rotation.y = s.base + s.angle;
      s.root.position.y = s.hover * 0.04;
      s.ringMat.color.set(C.grid).lerp(_accent, Math.max(s.fa, s.hover * 0.5));
    }

    // focus rim light rides with the focused piece
    const fs = state.focusId && byId.get(state.focusId);
    if (fs) {
      focusLight.position.copy(fs.pos).addScaledVector(fs.normal, -1.4);
      focusLight.position.y = B.height * 1.1;
      focusLight.intensity = L.focus.intensity * fs.fa;
    } else focusLight.intensity *= Math.exp(-4 * dt);

    // key light and its shadow frustum follow what the camera looks at
    const tgt = camTgt;
    key.target.position.set(tgt.x, 0, tgt.z);
    key.position.copy(key.target.position).addScaledVector(keyDir, 18);
    if (shadows) {
      const half = 3 + (1 - ease(clamp(state.blend, 0, 1))) * 8;
      const sc = key.shadow.camera;
      if (Math.abs(sc.right - half) > 0.01) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.updateProjectionMatrix(); }
    }

    solveCamera(dt);

    // arrival
    if (!state.arrived && !moving) {
      state.arrived = true;
      emit('arrive', state.focusId);
    }
    return moving;
  }

  const _accent = new THREE.Color(C.accent);
  const _bp = new THREE.Vector3(), _bt = new THREE.Vector3();
  let lastBotU = 0;
  function placeBot() {
    const frac = wrap(state.botU / N, 1);
    loop.getPointAt(frac, _bp);
    loop.getTangentAt(frac, _bt);
    const dir = Math.sign(state.botU - lastBotU) || 1;
    lastBotU = state.botU;
    bot.position.copy(_bp);
    bot.rotation.y = Math.atan2(-_bt.z * dir, _bt.x * dir);
    traceMat.uniforms.uHead.value = frac;
    traceMat.uniforms.uLen.value = reduced ? 400 : 22;
  }

  function setPaused(p) { paused = !!p; wake(); }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    ro.disconnect(); io.disconnect();
    document.removeEventListener('visibilitychange', onVis);
    reduceQuery.removeEventListener('change', onReduce);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('keydown', onKey);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    clearInterval(moodTimer);
    for (const s of stations) s.obj?.dispose?.();
    disposables.forEach((d) => d.dispose?.());
    envRT.dispose();
    renderer.dispose();
    handlers.clear();
  }

  // ---------- start ----------
  resize();
  setMood();
  const moodTimer = setInterval(() => setMood(), 10 * 60 * 1000); // the light follows the hour
  state.botU = 0;
  placeBot();
  step(0);
  wake();

  return {
    focus, overview, next, prev, scrub, resize, screenPosition, setMood, setPaused, dispose, on, off,
    get focused() { return state.focusId; },
    get mood() { return mood && { name: mood.name, label: mood.label }; },
    get ids() { return ids.slice(); },
    renderer, scene, camera, // for debugging; don't rely on these from the page
  };
}

// ---------- helpers ----------
function mergeTheme(t = {}) {
  const f = FALLBACK_THEME;
  return {
    ...f, ...t,
    colors: { ...f.colors, ...t.colors },
    lighting: { ...f.lighting, ...t.lighting, fog: { ...f.lighting.fog, ...t.lighting?.fog } },
    motion: { ...f.motion, ...t.motion },
    pieceBounds: { ...f.pieceBounds, ...t.pieceBounds },
    perf: { ...f.perf, ...t.perf },
  };
}

function makeDotTexture(bg, dot) {
  const s = 64, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, s, s);
  g.fillStyle = dot; g.beginPath(); g.arc(s / 2, s / 2, 2.2, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBlobTexture() {
  const s = 128, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}
