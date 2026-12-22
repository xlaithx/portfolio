# Model brief: ten worlds, not ten clay lumps

Laith rejected the white clay look. This replaces the material rules in
DIRECTION.md. Each project is now a **collector-grade miniature world** in its
own real materials and its own colour. Go far. The bar is "I want to pick it up".

## Contract
File: `3d/objects/<id>.js`, only that file is yours.

    export const mood = { bg, floor, key, keyIntensity, rim, rimIntensity, fill, fillIntensity, env, accent, accentIntensity }; // any subset, defaults in studio.js BASE_MOOD
    export function createObject(theme, { quality = 'high' } = {}) {  // may be async
      return { group, update(time, focus, { dt, reducedMotion }), dispose() };
    }

- When your piece is focused, **the whole room fades to your `mood`**: background,
  fog, floor, lights and accent glow. Keep `bg` dark enough for off-white UI text.
- Footprint within 2.5 x 2.5, up to 2.4 tall, centred on x/z, sitting on y = 0, front is +z.
  Fill it. The camera sees it from about 3/4 above, then flies in close, so it needs
  both a strong silhouette and close-up detail.
- `focus` runs 0 to 1. At 0 it's alive but calm. At 1 it **performs**: one clear
  story about what the project does, looping well for 10+ seconds.
- With reducedMotion, hold a good still pose.
- `quality: 'low'` (phones): fewer instances/segments, same look.

## Craft
- Real materials: MeshPhysicalMaterial clearcoat, brushed or anodised metal, rubber,
  paper, painted plastic, PCB, fabric. Vary roughness. Use canvas textures for
  decals, screens, wear, labels, bump and roughness. Bevel edges, since crisp boxes look cheap.
- Scale cues sell a miniature: screws, seams, cables, tiny signs, tyre marks.
- Bloom is on (desktop). Things glow when emissiveIntensity > 1. Keep it to a few points.
- Shaders are welcome. Include fog, tonemapping_fragment and colorspace_fragment chunks,
  or patch a standard material with onBeforeCompile.
- No real lights (they slow every material in the room). Fake pools of light with
  additive decals. No `transmission`: fake glass with low opacity, clearcoat and env.
- Budget: about 120k triangles, 45 draw calls, 6 textures up to 1024px, no per-frame
  allocation. Use InstancedMesh and `bake()` from kit.js. Set `userData.noShadow = true` on tiny parts.
- No model or library downloads. Real project images in `../media/` may be used, relative to
  the 3d page, only if they load asynchronously with a fallback.
- Be truthful to the project (see content.js). No invented claims, no AI vendor names, no third-party logos.

## Bench: judge your work by looking at it
Serve the repo root on port 8123 (`python3 -m http.server 8123`), then:

    node 3d/tools/shoot.js <id>                       # six-view sheet in /tmp/pieces/<id>/sheet.jpg + stats
    node 3d/tools/shoot.js <id> /tmp/a.jpg '[{"f":1,"run":4,"zoom":2.4,"az":0.3,"el":0.2,"y":0.7}]'

It uses the site's real light (`studio.js`). Look, criticise, fix. Do at least three
rounds, and compare the first sheet with the last.

## Palette split, so the ten feel like ten places
| id | world | colours |
|---|---|---|
| merlin | cold-chain vault: glass vials with amber and rose liquid, frost, forecast threads of light | ice blue, amber |
| jagp | 1:10 autonomous race car in full livery, LiDAR sweep, real kerbs and tarmac | race red, asphalt, white |
| darview | Amman limestone house cutaway, furnished rooms, 360 panorama sphere | sandstone, gold hour |
| trailer | chrome semi and reefer trailer at a dock, inspection light scan | cobalt, chrome, dock-lamp white |
| covered | cab camera with a real glass lens and iris, tape peeling off | near-black, infrared crimson |
| ugl | highway interchange with streams of trucks, one speeding, alert goes up | night asphalt, sodium orange, lime alert |
| grab | tiny checkout-free shop, colourful shelves, goods tracked to the bag | mint, cream, candy colours |
| sumo | the real robot (see media/sumo-real-*.webp) on a dohyo, facing an opponent | indigo, straw, battery blue |
| line | PCB line follower on a folded paper track | paper white, PCB green, copper |
| openamr | AMR fleet in a racked warehouse (see media/amr-*.webp) | white, safety yellow, teal headlight |

These are starting points. Beat them if you have a better idea, but keep your colours.
