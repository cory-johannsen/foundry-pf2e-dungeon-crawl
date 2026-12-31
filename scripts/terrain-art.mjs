// #4373: terrain art. A pure leaf: maps a terrain Region's data to an art key and builds Drawing data (one Drawing per Region
// shape) that carries the art as a tile pattern, or a plain solid-colour fill when the art is missing. Imports nothing; the Foundry
// layer is terrain-art-hooks.mjs. Reads both Region creation data (plain objects) and live Region documents (Collections, Color).

const MODULE_ID = "pf2e-dungeon-crawl";
export const TERRAIN_BEHAVIOR_TYPE = `${MODULE_ID}.terrain`;
const MODULE_PATH = `modules/${MODULE_ID}/`;

/** Kinds that get a generated tile. */
export const ART_KEYS = Object.freeze(["rubble", "water-shallow", "water-deep", "chasm", "stone", "climbable", "low-ceiling", "difficult", "greater-difficult", "uneven"]);
/** Kinds with no generator today (lava and forest are listed by terrain.mjs but no builder emits them): solid fallback only. */
export const FALLBACK_ONLY = Object.freeze(["lava", "forest"]);
/** Kinds that never get a Drawing (solid art already marks them). */
export const NO_ART = Object.freeze(["forbidden"]);
/** The kind's existing Region colour, drawn as the tile edge by the generator and as the fallback fill. */
export const ART_EDGE_COLORS = Object.freeze({
  rubble: "#8a7b63",
  "water-shallow": "#2f6fb5",
  "water-deep": "#2f6fb5",
  chasm: "#2a2230",
  stone: "#6d6d78",
  climbable: "#a07f4c",
  "low-ceiling": "#556070",
  difficult: "#b8862b",
  "greater-difficult": "#a14a1e",
  uneven: "#7a6a1e",
});
/** The two grid sizes the module builds (encounter maps and generated dungeons). */
export const TILE_SIZES = Object.freeze([64, 100]);
/** A plan call: Foundry's own Region fill is faint; the live gate compares and the owner may overrule. */
export const FALLBACK_FILL_ALPHA = 0.4;
const CIRCLE_POINTS = 32;
/** #4373: the longest the resolver waits for ONE tile's `loadTexture` promise to settle (resolve or reject). A load that never settles
 *  would otherwise hold the scene's whole sync queue and nothing would be drawn; past this the kind takes the solid fallback. */
export const TEXTURE_LOAD_CEILING_MS = 10000;

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const systemOf = (b) => b?.system ?? {};

/** The art key of a Region (creation data or document), or null for no art (forbidden, no terrain behaviour, unknown kind). */
export function terrainArtKey(region) {
  for (const b of listOf(region?.behaviors)) {
    if (b?.disabled) continue;
    const system = systemOf(b);
    if (b?.type === TERRAIN_BEHAVIOR_TYPE) {
      const kind = system.kind;
      if (kind === "water") return system.submerged ? "water-deep" : "water-shallow";
      if (kind === "ceiling") return "low-ceiling";
      if (["rubble", "chasm", "stone", "climbable", "uneven"].includes(kind)) return kind;
      if (FALLBACK_ONLY.includes(kind)) return kind;
      return null;
    }
    if (b?.type === "environmentFeature") {
      const d = system.terrain?.difficult;
      const n = typeof d === "number" ? d : d?.value;
      if (n === 1) return "difficult";
      if (n === 2) return "greater-difficult";
    }
  }
  return null;
}

/** A CSS colour string for a Region colour (a string, or a Foundry Color that stringifies to hex). */
function colorCss(color) {
  if (typeof color === "string") return color;
  if (color?.css) return color.css;
  const s = color != null ? String(color) : "";
  return s.startsWith("#") ? s : "#888888";
}

function circlePolygon(x, y, radius) {
  const pts = [];
  for (let i = 0; i < CIRCLE_POINTS; i++) {
    const a = (2 * Math.PI * i) / CIRCLE_POINTS;
    pts.push(x + radius * Math.cos(a), y + radius * Math.sin(a));
  }
  return pts;
}

function rectanglePolygon({ x, y, width, height, rotation = 0 }) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const r = (rotation * Math.PI) / 180;
  return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].flatMap(([px, py]) => {
    const dx = px - cx;
    const dy = py - cy;
    return [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)];
  });
}

/** `{ x, y, shape }` of one Drawing for one Region shape (absolute pixels), or null for a hole or an unknown shape. */
function drawingShape(shape) {
  if (!shape || shape.hole) return null;
  if (shape.type === "rectangle" && !shape.rotation) return { x: shape.x, y: shape.y, shape: { type: "r", width: shape.width, height: shape.height } };
  let abs;
  if (shape.type === "rectangle") abs = rectanglePolygon(shape);
  else if (shape.type === "circle") abs = circlePolygon(shape.x, shape.y, shape.radius);
  else if (shape.type === "polygon") abs = Array.from(shape.points ?? []);
  else return null;
  if (abs.length < 6) return null;
  const xs = abs.filter((_, i) => i % 2 === 0);
  const ys = abs.filter((_, i) => i % 2 === 1);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const points = abs.map((v, i) => v - (i % 2 === 0 ? minX : minY));
  points.push(points[0], points[1]); // closed
  return { x: minX, y: minY, shape: { type: "p", width: Math.max(...xs) - minX, height: Math.max(...ys) - minY, points } };
}

/**
 * Drawing data for one terrain Region: one Drawing per non-hole shape. `[]` for a Region with no art key, one that is not always
 * visible (`visibility !== 2`) or one that is `hidden`. `art` `{ path }` gives a tile pattern; null gives the solid fallback.
 */
export function buildTerrainArtDrawingData(region, { regionId, art = null } = {}) {
  const key = terrainArtKey(region);
  if (!key || region?.visibility !== 2 || region?.hidden) return [];
  const color = colorCss(region.color);
  const out = [];
  Array.from(region.shapes ?? []).forEach((s, shapeIndex) => {
    const d = drawingShape(s);
    if (!d) return;
    out.push({
      x: d.x,
      y: d.y,
      shape: d.shape,
      ...(art
        ? { fillType: 2, texture: art.path, fillAlpha: 1, strokeWidth: 3, strokeColor: color, strokeAlpha: 1 }
        : { fillType: 1, fillColor: color, fillAlpha: FALLBACK_FILL_ALPHA, strokeWidth: 0 }),
      locked: true,
      hidden: false,
      flags: { [MODULE_ID]: { terrainArt: { regionId, key, shapeIndex } } },
    });
  });
  return out;
}

/**
 * The art resolver for one scene: `(key) => Promise<{ path } | null>`, memoised per key. A missing manifest entry, a missing size or a
 * tile whose `loadTexture` rejects gives `null` (the solid fallback) and logs once `{ key, path }`. Picks the tile for `gridSize`, else
 * the nearest size the entry has.
 */
export function createArtResolver({ manifest, gridSize, loadTexture, log = () => {} }) {
  const cache = new Map();
  const resolve = async (key) => {
    const entry = manifest?.tiles?.[key];
    const sizes = Object.keys(entry ?? {}).map(Number).filter((n) => TILE_SIZES.includes(n) && typeof entry[n] === "string");
    if (!sizes.length) {
      log({ key, path: null, reason: "no tile in the manifest" });
      return null;
    }
    const size = sizes.includes(gridSize) ? gridSize : sizes.reduce((a, b) => (Math.abs(b - gridSize) < Math.abs(a - gridSize) ? b : a));
    const path = `${MODULE_PATH}${entry[size]}`;
    try {
      let timer;
      const ceiling = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`texture load did not settle in ${TEXTURE_LOAD_CEILING_MS} ms`)), TEXTURE_LOAD_CEILING_MS); });
      try { await Promise.race([Promise.resolve().then(() => loadTexture(path)), ceiling]); } finally { clearTimeout(timer); }
      return { path };
    } catch (err) {
      log({ key, path, reason: String(err?.message ?? err) });
      return null;
    }
  };
  return (key) => {
    if (!cache.has(key)) cache.set(key, resolve(key));
    return cache.get(key);
  };
}

/** Fill colours for the fallback-only kinds in the legend (no builder emits them today). */
const FALLBACK_COLORS = Object.freeze({ lava: "#c4501a", forest: "#2f6b3a" });
/** Legend order: every art key, then the fallback-only kinds. */
export const LEGEND_KEYS = Object.freeze([...ART_KEYS, ...FALLBACK_ONLY]);
/** The lang strings of each kind (one table, so the legend and the tests name the same keys). */
export const LEGEND_TEXT = Object.freeze(Object.fromEntries(LEGEND_KEYS.map((k) => [k, Object.freeze({ name: `PF2EDC.TerrainArt.Legend.${k}.Name`, meaning: `PF2EDC.TerrainArt.Legend.${k}.Meaning` })])));

/**
 * The legend of a scene: the kinds its terrain Drawings carry (their `terrainArt` flags), once each, in `LEGEND_KEYS` order, each
 * with a swatch: the tile path when the manifest has a tile for it, else the flat colour. A hidden or GM-only Region has no Drawing,
 * so it is never listed.
 */
export function terrainLegendEntries(drawings, { manifest = null } = {}) {
  const present = new Set();
  for (const d of listOf(drawings)) {
    const key = d?.flags?.[MODULE_ID]?.terrainArt?.key ?? d?.getFlag?.(MODULE_ID, "terrainArt")?.key;
    if (key) present.add(key);
  }
  return LEGEND_KEYS.filter((k) => present.has(k)).map((key) => {
    const entry = manifest?.tiles?.[key];
    const sizes = Object.keys(entry ?? {}).filter((n) => typeof entry[n] === "string");
    const swatch = sizes.length && !FALLBACK_ONLY.includes(key)
      ? { path: `${MODULE_PATH}${entry[sizes.includes("64") ? "64" : sizes[0]]}` }
      : { color: ART_EDGE_COLORS[key] ?? FALLBACK_COLORS[key] };
    return { key, swatch };
  });
}

/** The scene-control tool that opens the legend (same shape as `marchingOrderSceneTool`; visible to every user). */
export function terrainLegendSceneTool(localize, open) {
  return {
    name: "pf2edc-terrain-legend",
    title: localize("PF2EDC.TerrainArt.Legend.Title"),
    icon: "fa-solid fa-map",
    visible: true,
    button: true,
    onChange: () => open(),
    onClick: open,
  };
}
