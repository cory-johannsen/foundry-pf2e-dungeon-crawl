/**
 * #1078: the scene fire-source registry -- what "all fires in a 5-foot
 * emanation" (Drench) can put out. No generator in scripts/ places torches or
 * braziers, and no spell executor creates a lasting fire Region (the only
 * MeasuredTemplates this module creates are hidden, short-lived attack
 * cones), so population is data-driven:
 *  (a) a token or tile carrying `flags.pf2e-dungeon-crawl.fireSource =
 *      { kind, magical?, spellRank?, casterDc?, lit?, restoreLight? }`;
 *  (b) an untagged token whose light matches FIRE_LIGHT_CONFIG (a warm hue
 *      with a torch/flame animation) -- a reviewed table, not a guess;
 *  (c) spell fires registered through `registerSpellFire` (stored on the
 *      scene), for a future spell executor that leaves a lasting fire area.
 *
 * Source: { id, kind, sceneId, position: {x, y} (top-left pixel of its
 * square), tokenId?, tileId?, regionId?, magical, spellRank?, casterDc?, lit }.
 * Pure over scene-like objects; Foundry documents are only touched through
 * `update`, `setFlag` and `deleteEmbeddedDocuments`.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "fireSource";
const SPELL_FIRES_FLAG = "spellFires";
const REACH_EPSILON = 1e-6;

/** The reviewed definition of "this light is a fire": hue on the 0-1 scale
 * (0 red .. 0.12 orange-yellow) and a torch or flame animation. */
export const FIRE_LIGHT_CONFIG = Object.freeze({ hueMin: 0.0, hueMax: 0.12, animations: Object.freeze(["torch", "flame"]) });

export const FIRE_KINDS = Object.freeze(["torch", "brazier", "campfire", "burningTerrain", "spellFire", "hazard"]);

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

/** Hue (0-1) of a "#rrggbb" string or 0xRRGGBB number; null when unreadable or grey. */
function hueOf(color) {
  let n = null;
  if (typeof color === "number" && Number.isFinite(color)) n = color;
  else if (typeof color === "string" && /^#?[0-9a-f]{6}$/i.test(color.trim())) n = parseInt(color.trim().replace("#", ""), 16);
  else if (color && typeof color.valueOf === "function" && typeof color.valueOf() === "number") n = color.valueOf();
  if (n === null) return null;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return null;
  const d = max - min;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h /= 6;
  return h < 0 ? h + 1 : h;
}

/** Whether a token/light config describes a lit fire (see FIRE_LIGHT_CONFIG). */
export function isFireLight(light) {
  if (!light || !(light.dim > 0 || light.bright > 0)) return false;
  if (!FIRE_LIGHT_CONFIG.animations.includes(light.animation?.type)) return false;
  const hue = hueOf(light.color);
  return hue !== null && hue >= FIRE_LIGHT_CONFIG.hueMin && hue <= FIRE_LIGHT_CONFIG.hueMax;
}

function taggedSource(scene, doc, type) {
  const tag = doc?.flags?.[MODULE_ID]?.[FLAG] ?? doc?.getFlag?.(MODULE_ID, FLAG);
  if (!tag || typeof tag !== "object") return null;
  return {
    id: `${type}:${doc.id}`,
    kind: FIRE_KINDS.includes(tag.kind) ? tag.kind : "torch",
    sceneId: scene.id ?? null,
    position: { x: doc.x ?? 0, y: doc.y ?? 0 },
    width: doc.width ?? 1,
    height: doc.height ?? 1,
    [`${type}Id`]: doc.id,
    magical: tag.magical === true,
    ...(Number.isFinite(tag.spellRank) ? { spellRank: tag.spellRank } : {}),
    ...(Number.isFinite(tag.casterDc) ? { casterDc: tag.casterDc } : {}),
    lit: tag.lit !== false,
  };
}

/** Every fire source on `scene` (lit or not). Never throws; an unreadable document is skipped. */
export function fireSourcesOnScene(scene) {
  const out = [];
  if (!scene) return out;
  for (const [type, collection] of [["token", scene.tokens], ["tile", scene.tiles]]) {
    for (const doc of listOf(collection)) {
      try {
        const tagged = taggedSource(scene, doc, type);
        if (tagged) {
          out.push(tagged);
        } else if (type === "token" && isFireLight(doc.light)) {
          out.push({
            id: `token:${doc.id}`, kind: "torch", sceneId: scene.id ?? null, position: { x: doc.x ?? 0, y: doc.y ?? 0 },
            width: doc.width ?? 1, height: doc.height ?? 1, tokenId: doc.id, magical: false, lit: true,
          });
        }
      } catch (err) {
        console.warn(`${MODULE_ID} | #1078: ignoring an unreadable fire source:`, err?.message ?? err);
      }
    }
  }
  const registered = scene.getFlag?.(MODULE_ID, SPELL_FIRES_FLAG);
  for (const spell of Array.isArray(registered) ? registered : []) {
    out.push({
      id: `spell:${spell.id}`, kind: "spellFire", sceneId: scene.id ?? null, position: { x: spell.position?.x ?? 0, y: spell.position?.y ?? 0 },
      width: 1, height: 1, ...(spell.regionId ? { regionId: spell.regionId } : {}), magical: spell.magical !== false,
      ...(Number.isFinite(spell.spellRank) ? { spellRank: spell.spellRank } : {}),
      ...(Number.isFinite(spell.casterDc) ? { casterDc: spell.casterDc } : {}),
      lit: true,
    });
  }
  return out;
}

/**
 * Registers a lasting spell fire on the scene: `{ regionId?, position,
 * magical?, spellRank?, casterDc? }`. Returns the resulting source.
 */
export async function registerSpellFire(scene, source) {
  const existing = scene.getFlag?.(MODULE_ID, SPELL_FIRES_FLAG);
  const list = Array.isArray(existing) ? existing : [];
  const id = source.id ?? `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const record = { id, regionId: source.regionId ?? null, position: { x: source.position?.x ?? 0, y: source.position?.y ?? 0 }, magical: source.magical !== false, spellRank: source.spellRank ?? null, casterDc: source.casterDc ?? null };
  await scene.setFlag(MODULE_ID, SPELL_FIRES_FLAG, [...list.filter((s) => s.id !== id), record]);
  return fireSourcesOnScene(scene).find((s) => s.id === `spell:${id}`);
}

/**
 * The lit sources whose square is within `feet` of `center` (a token-like
 * `{x, y, width, height}`, x/y the top-left pixel and width/height in cells).
 * Measured edge to edge in squares like the module's creature emanations, so
 * a source exactly at the emanation edge is covered.
 */
export function fireSourcesInEmanation(sources, center, feet, { gridSize = 100, gridDistanceFt = 5 } = {}) {
  const squares = Math.floor(feet / gridDistanceFt);
  const gap = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    return Math.max(aMin - (bMin + (bSize - 1)), bMin - (aMin + (aSize - 1)), 0);
  };
  return sources.filter((s) => {
    if (!s.lit) return false;
    const dx = gap(center.x, center.width ?? 1, s.position.x, s.width ?? 1);
    const dy = gap(center.y, center.height ?? 1, s.position.y, s.height ?? 1);
    return Math.max(dx, dy) <= squares + REACH_EPSILON;
  });
}

/** #1592: a non-magical fire larger than one square (Drench's single square puts out only that size or smaller). */
export function isOversizedFire(source) {
  return !source.magical && ((source.width ?? 1) > 1 || (source.height ?? 1) > 1);
}

const cellOf = (pixel, gridSize) => Math.floor(pixel / gridSize + REACH_EPSILON);
const cellSpan = (size) => Math.max(1, Math.ceil((size ?? 1) - REACH_EPSILON));

/**
 * #1592: the grid squares on or within `squares` (default 1 = 5 ft) of a
 * token-like `{x, y, width, height}` that hold at least one lit,
 * not-oversized source covering them. Each is `{ gx, gy, x, y (top-left
 * pixel), fires }`, ranked by fire count (most first), then the token's own
 * squares, then gy, gx.
 */
export function fireSquaresNear(sources, token, { gridSize = 100, squares = 1 } = {}) {
  const tx0 = cellOf(token.x, gridSize);
  const ty0 = cellOf(token.y, gridSize);
  const tx1 = tx0 + cellSpan(token.width) - 1;
  const ty1 = ty0 + cellSpan(token.height) - 1;
  const out = new Map();
  for (const s of sources) {
    if (!s.lit || isOversizedFire(s)) continue;
    const sx0 = cellOf(s.position.x, gridSize);
    const sy0 = cellOf(s.position.y, gridSize);
    for (let gx = sx0; gx < sx0 + cellSpan(s.width); gx += 1) {
      for (let gy = sy0; gy < sy0 + cellSpan(s.height); gy += 1) {
        if (gx < tx0 - squares || gx > tx1 + squares || gy < ty0 - squares || gy > ty1 + squares) continue;
        const key = `${gx},${gy}`;
        if (!out.has(key)) out.set(key, { gx, gy, x: gx * gridSize, y: gy * gridSize, fires: [] });
        out.get(key).fires.push(s);
      }
    }
  }
  const own = (c) => (c.gx >= tx0 && c.gx <= tx1 && c.gy >= ty0 && c.gy <= ty1 ? 0 : 1);
  return [...out.values()].sort((a, b) => b.fires.length - a.fires.length || own(a) - own(b) || a.gy - b.gy || a.gx - b.gx);
}

/** #1592: the lit sources whose footprint covers grid square `{gx, gy}` (oversized ones included so the executor can note them). */
export function fireSourcesInSquare(sources, { gx, gy }, { gridSize = 100 } = {}) {
  return sources.filter((s) => {
    if (!s.lit) return false;
    const sx0 = cellOf(s.position.x, gridSize);
    const sy0 = cellOf(s.position.y, gridSize);
    return gx >= sx0 && gx < sx0 + cellSpan(s.width) && gy >= sy0 && gy < sy0 + cellSpan(s.height);
  });
}

/**
 * Puts a source out. Tagged token -> light off (previous values kept in
 * `restoreLight` so a GM can undo), `lit: false`; tagged tile -> `lit:
 * false`; spell fire -> its Region deleted and registration dropped; a
 * hazard (or an unlit source) is never modified. Never throws.
 */
export async function extinguish(scene, source) {
  try {
    if (!source?.lit) return { extinguished: false, note: `${source?.kind ?? "fire"} is not lit` };
    if (source.kind === "hazard") return { extinguished: false, note: "a hazard with the fire trait is not put out automatically; adjudicate it by hand" };
    if (source.id.startsWith("spell:")) {
      if (source.regionId) await scene.deleteEmbeddedDocuments("Region", [source.regionId]);
      const rawId = source.id.slice("spell:".length);
      const list = scene.getFlag?.(MODULE_ID, SPELL_FIRES_FLAG);
      await scene.setFlag(MODULE_ID, SPELL_FIRES_FLAG, (Array.isArray(list) ? list : []).filter((s) => s.id !== rawId));
      return { extinguished: true };
    }
    const type = source.tokenId ? "token" : "tile";
    const doc = (type === "token" ? scene.tokens : scene.tiles)?.get?.(source.tokenId ?? source.tileId);
    if (!doc) return { extinguished: false, note: "the fire's token or tile is gone" };
    const previous = doc.flags?.[MODULE_ID]?.[FLAG] ?? {};
    const next = { ...previous, kind: source.kind, magical: source.magical, lit: false };
    const changes = { [`flags.${MODULE_ID}.${FLAG}`]: next };
    if (type === "token" && doc.light) {
      next.restoreLight = { dim: doc.light.dim ?? 0, bright: doc.light.bright ?? 0 };
      changes["light.dim"] = 0;
      changes["light.bright"] = 0;
    }
    await doc.update(changes);
    return { extinguished: true };
  } catch (err) {
    console.warn(`${MODULE_ID} | #1078: extinguishing ${source?.id} failed:`, err?.message ?? err);
    return { extinguished: false, note: `could not put out ${source?.kind ?? "the fire"}: ${err?.message ?? err}` };
  }
}
