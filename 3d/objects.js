// objects.js: loads the ten pieces, one module each (objects/<id>.js, see MODELS.md).
// A piece's code is only fetched when the world asks for it.
export const PROJECT_IDS = ['covered', 'darview', 'grab', 'jagp', 'line', 'merlin', 'openamr', 'sumo', 'trailer', 'ugl'];

// Pieces that open up when focused need more room than they measure at rest.
const FOCUS_SIZE = { darview: 3.1 };
// Best side, as the viewer's angle round the piece (0 = dead front, -0.5 = bench default).
const BEST_SIDE = { jagp: 0.33, merlin: 0.33 };

export async function createObject(id, theme, opts) {
  const mod = await import(`./objects/${id}.js`);
  const piece = await mod.createObject(theme, opts);
  piece.mood = mod.mood || {};
  piece.focusSize = FOCUS_SIZE[id];
  piece.bestSide = BEST_SIDE[id];
  return piece;
}
