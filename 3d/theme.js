// theme.js: the one place for colours, light, type and motion in the 3D site.
// Plain values only (no three.js import), so every module can read it.
//
// Direction, "After hours": the work sits in a dark studio as matte clay
// pieces under one warm key light. Every piece is the same off-white clay;
// colour comes from a single signal orange, used only for things that are
// "alive" (an LED, a laser line, a cursor, the focused piece's rim).
// The key light follows the real time of day in Amman (see lightFor), so the
// studio is never quite the same twice.

export const colors = {
  bg: '#0B0B0C',        // page + clear colour
  fog: '#0B0B0C',       // fog matches bg so the floor dissolves into it
  floor: '#141416',     // ground plane, barely lighter than bg
  grid: '#2A2A2D',      // floor lines / hairlines in 3D
  clay: '#E9E6DF',      // main material for every piece
  clayShade: '#B9B5AC', // secondary clay (bases, insets)
  graphite: '#2B2B2E',  // dark parts: wheels, screens, cables
  accent: '#FF4D00',    // signal orange. Use sparingly: one accent per piece
  accentSoft: '#FF8A4C',
  ink: '#EDEBE6',       // UI text
  dim: '#8C8A84',       // UI secondary text
  line: 'rgba(237,235,230,.13)',
};

// Hex numbers for three.js (new THREE.Color(hex.clay)).
const toNum = (s) => parseInt(s.slice(1), 16);
export const hex = Object.fromEntries(
  Object.entries(colors).filter(([, v]) => v.startsWith('#')).map(([k, v]) => [k, toNum(v)])
);

// Material presets for MeshStandardMaterial / MeshPhysicalMaterial.
export const materials = {
  clay:      { color: hex.clay, roughness: 0.82, metalness: 0.0 },
  clayShade: { color: hex.clayShade, roughness: 0.85, metalness: 0.0 },
  graphite:  { color: hex.graphite, roughness: 0.55, metalness: 0.2 },
  // emissive signal: an LED, a laser, a status light
  signal:    { color: hex.accent, emissive: hex.accent, emissiveIntensity: 1.6, roughness: 0.4, metalness: 0 },
  // glass: screens and lenses (MeshPhysicalMaterial)
  glass:     { color: 0xffffff, roughness: 0.08, metalness: 0, transmission: 0.9, thickness: 0.4, ior: 1.4 },
};

// Base lighting rig. The world builds it; lightFor() tweaks it by hour.
export const lighting = {
  exposure: 1.0,
  envIntensity: 0.35,               // RoomEnvironment, kept low so shadows stay deep
  ambient: { color: 0x1a1a1e, intensity: 0.6 },
  key:  { color: 0xffe2c4, intensity: 2.4, position: [6, 9, 5], castShadow: true },
  rim:  { color: 0x8fa4ff, intensity: 0.9, position: [-7, 4, -6] }, // cool back light for silhouettes
  focus:{ color: hex.accent, intensity: 6, distance: 6 },           // point light that rides with the focused piece
  fog:  { near: 12, far: 38 },
  shadowMapSize: 1024,
};

// Amman hour (0–23) → light mood. Dawn and dusk go warmer and lower,
// night goes cool and dim, midday is neutral and high.
export function ammanHour(date = new Date()) {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: 'numeric', hourCycle: 'h23' }).format(date);
  return Number(h);
}
export function lightFor(hour = ammanHour()) {
  const moods = {
    night: { label: 'Night in Amman', key: 0xc9d4ff, keyIntensity: 1.5, elevation: 0.55, rim: 0x6f86ff },
    dawn:  { label: 'Dawn in Amman',  key: 0xffc79a, keyIntensity: 2.0, elevation: 0.25, rim: 0x9aa8ff },
    day:   { label: 'Day in Amman',   key: 0xfff1e2, keyIntensity: 2.6, elevation: 0.9,  rim: 0xa9b8ff },
    dusk:  { label: 'Dusk in Amman',  key: 0xff9a5c, keyIntensity: 2.2, elevation: 0.22, rim: 0x7d88ff },
  };
  const name = hour < 5 || hour >= 20 ? 'night' : hour < 8 ? 'dawn' : hour < 17 ? 'day' : 'dusk';
  return { name, ...moods[name] };
}

// Type (loaded by index.html from Google Fonts).
export const fonts = {
  sans: '"Geist", ui-sans-serif, system-ui, sans-serif',
  mono: '"Geist Mono", ui-monospace, monospace',
  serif: '"Instrument Serif", Georgia, serif', // italic only, for one word per heading
};

// Motion. Camera moves are slow and eased; nothing bounces.
export const motion = {
  ease: 'cubic-bezier(.7,0,.2,1)',
  easeOut: 'cubic-bezier(.16,1,.3,1)',
  focusDuration: 1.4,   // seconds, camera to a piece
  overviewDuration: 1.8,
  idleSpin: 0.08,       // rad/s, slow turntable for unfocused pieces
};
// JS easing to match motion.ease (use for camera tweens).
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t) => 1 - Math.pow(1 - t, 4);

// Size budget so pieces read as one set. Every piece fits in this box, centred
// on x/z, sitting on y = 0.
export const pieceBounds = { width: 1.6, depth: 1.6, height: 1.8 };

// Performance budget: phones matter.
export const perf = {
  maxDPR: 1.5,
  maxDPRMobile: 1.25,
  trisPerPiece: 15000,
  noShadowsBelowWidth: 700, // skip shadow maps on small screens
};

export default { colors, hex, materials, lighting, lightFor, ammanHour, fonts, motion, easeInOut, easeOut, pieceBounds, perf };
