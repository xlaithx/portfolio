# 3D rebuild: direction and contract

> Update, 2026-12-22: the clay look below is retired. See MODELS.md for the ten
> pieces and studio.js for the light. The 3D studio is now a mode of the main
> site: `index.html` opens `3d/index.html?embed=1` in a frame through a lens.

Branch: `claude/project-thread-uaiye8` (design and assembly). Nothing here is
deployed. GitHub Pages serves `main` from the repo root, so `main` is never
pushed to from this work.

## Art direction: "After hours"

The work sits in a dark studio at night. Ten projects are ten matte **clay**
pieces (all the same off-white, `theme.colors.clay`) on a floor that fades
into black fog. The only colour is **signal orange** (`#FF4D00`), and it only
marks things that are alive: an LED, a laser line, a cursor, a camera lens,
the rim light on the focused piece. One accent per piece, small.

- Clay, not plastic: roughness ~0.8, no metal, soft shadows. Think product
  sculpt or architectural model, not a game.
- Silhouettes do the talking: each piece must be readable as a dark shape
  against the cool rim light.
- Original twist: the key light follows the real hour in Amman
  (`theme.lightFor()`): warm and low at dawn and dusk, neutral at midday,
  cool at night. The UI names the mood ("Dusk in Amman").
- Motion is slow and eased (`theme.motion`). Idle pieces turn like they're on
  a turntable. Nothing bounces, nothing spins fast.
- Type: Geist for UI, Geist Mono for small labels in caps, Instrument Serif
  italic for one word per heading. Same family as the live site, so the brand
  carries over.

## Files and owners

| File | Owner | Exports |
|---|---|---|
| `3d/index.html`, `style.css`, `main.js`, `theme.js` | design / assembly | — / `theme` |
| `3d/world.js` | world | `createWorld(canvas, {projects, createObject, theme})` → `{focus(id), overview(), on('select', fn), dispose()}` |
| `3d/objects.js` | pieces | `createObject(id, theme)` → `{group, update(time, focusAmount), dispose()}` |
| `3d/content.js` | content | `profile`, `projects`, `experience`, `activities` |

Project ids: `covered, darview, grab, jagp, line, merlin, openamr, sumo, trailer, ugl`.

## Shared rules

- Plain ES modules, no build step. three.js r188 is vendored in `3d/vendor/`.
  `index.html` has this import map, so import from `'three'` and
  `'three/addons/<file>.js'` (flat folder):

  ```html
  <script type="importmap">{"imports":{
    "three": "./vendor/three.module.min.js",
    "three/addons/": "./vendor/addons/"}}</script>
  ```

  Vendored addons: `RoomEnvironment.js`, `RoundedBoxGeometry.js`,
  `BufferGeometryUtils.js`, `OrbitControls.js`. Add others to
  `3d/vendor/addons/` from the same three@0.188.0 package if you need them.
- Pieces sit on y = 0, centred, inside `theme.pieceBounds` (1.6 × 1.8 × 1.6),
  under `theme.perf.trisPerPiece` triangles. Build from primitives; no model
  downloads. `focusAmount` goes 0 → 1 when the camera arrives; use it to wake
  the accent (LED on, laser sweeps, screen lights up).
- Use `theme.materials` presets so all pieces share one look.
- `world.js` owns renderer, camera, lights, fog, floor, picking and the render
  loop (pause when the tab is hidden; cap DPR with `theme.perf`). It emits
  `select` with a project id on click/tap, and `focus(id)` moves the camera.
  The HTML panel (mine) shows the project text; the world should leave the
  right ~40% of the screen clear on desktop, bottom ~45% on phones, when a
  piece is focused.
- Mobile first in cost: phones must hold 60 fps on the overview.
- Never name Claude or any AI vendor on the site. Say "AI coding agents" or
  "agentic coding".
