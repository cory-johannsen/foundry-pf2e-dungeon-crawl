/**
 * #1078: the scene fire-source registry -- what "all fires in a 5-foot
 * emanation" (Drench) can put out. No generator in scripts/ places torches or
 * braziers, and no spell executor creates a lasting fire Region (the only
 * MeasuredTemplates this module creates are hidden, short-lived attack
 * cones), so population is data-driven (#1594: a placed fire spell area is
 * read, not created):
 *  (a) a token or tile carrying `flags.pf2e-dungeon-crawl.fireSource =
 *      { kind, magical?, spellRank?, casterDc?, lit?, restoreLight? }`;
 *  (b) an untagged token whose light matches FIRE_LIGHT_CONFIG (a warm hue
 *      with a torch/flame animation) -- a reviewed table, not a guess;
 *  (c) spell fires registered through `registerSpellFire` (stored on the
 *      scene), for fires a GM tags by hand;
 *  (d) #1594: scene Regions PF2e placed for a fire-trait spell area (see
 *      `spellFireRegionSources`).
 *
 * Source: { id, kind, sceneId, position: {x, y} (top-left pixel of its
 * square), width, height (cells), cells?: [{ gx, gy }] (the squares a Region
 * covers; absent = the whole width x height box), tokenId?, tileId?,
 * regionId?, magical, spellRank?, casterDc?, lit }.
 * Pure over scene-like objects; Foundry documents are only touched through
 * `update`, `setFlag` and `deleteEmbeddedDocuments`.
 */
import { resolveSpellOrigin } from "./magical-darkness.mjs";
import { recordOf, writeRecord, dropRecord } from "./spells-in-play.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "fireSource";
const SPELL_FIRES_FLAG = "spellFires";
const CONTROLLERS_FLAG = "fireControllers";
const REACH_EPSILON = 1e-6;

/** The reviewed definition of "this light is a fire": hue on the 0-1 scale
 * (0 red .. 0.12 orange-yellow) and a torch or flame animation. */
export const FIRE_LIGHT_CONFIG = Object.freeze({ hueMin: 0.0, hueMax: 0.12, animations: Object.freeze(["torch", "flame"]) });

export const FIRE_KINDS = Object.freeze(["torch", "brazier", "campfire", "burningTerrain", "spellFire", "hazard"]);

/** #1978: `{ casterActorUuid }` when `value` is a non-empty string, else nothing (an unrecorded caster has no field). */
const casterField = (value) => (typeof value === "string" && value ? { casterActorUuid: value } : {});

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
    ...casterField(tag.casterActorUuid),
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
      ...casterField(spell.casterActorUuid),
      lit: true,
    });
  }
  const registeredRegionIds = new Set(out.filter((s) => s.regionId).map((s) => s.regionId));
  for (const source of spellFireRegionSources(scene)) {
    if (!registeredRegionIds.has(source.regionId)) out.push(source);
  }
  return out;
}

/** Most grid squares a Region's bounding box may hold before the box is used whole (#1594). */
export const REGION_CELL_CAP = 400;

/** Pixel bounds `{ x0, y0, x1, y1 }` of a Region: its `bounds` rectangle, else the union of its shapes' extents; null when neither is readable. */
function regionPixelBounds(region) {
  const b = region?.bounds;
  if ([b?.x, b?.y, b?.width, b?.height].every(Number.isFinite)) return { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height };
  let box = null;
  for (const shape of listOf(region?.shapes)) {
    const x = Number(shape?.x);
    const y = Number(shape?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    // circle/cone/emanation reach `radius` (an emanation more by its token base), a line `length`: a safe superset.
    const reach = Number(shape.radius ?? shape.length ?? 0);
    const w = Number(shape.width ?? 0);
    const h = Number(shape.height ?? 0);
    const r = shape.type === "rectangle" ? { x0: x, y0: y, x1: x + w, y1: y + h } : { x0: x - reach, y0: y - reach, x1: x + reach + (shape.type === "emanation" ? w : 0), y1: y + reach + (shape.type === "emanation" ? h : 0) };
    if (![r.x0, r.y0, r.x1, r.y1].every(Number.isFinite)) continue;
    box = box ? { x0: Math.min(box.x0, r.x0), y0: Math.min(box.y0, r.y0), x1: Math.max(box.x1, r.x1), y1: Math.max(box.y1, r.y1) } : r;
  }
  return box;
}

/**
 * #1594: the grid squares of a Region: `{ gx0, gy0, gx1, gy1, boxW, boxH, cells }` over its bounding box, `cells` being the
 * squares whose center `region.testPoint` contains (null when the box holds over REGION_CELL_CAP squares or the Region cannot
 * test a point; the box is then used whole). Null when the Region's extent is unreadable. #2346: shared with the spells in play.
 */
export function regionGridCells(region, gridSize = 100) {
  const box = regionPixelBounds(region);
  if (!box) return null;
  const gx0 = Math.floor(box.x0 / gridSize + REACH_EPSILON);
  const gy0 = Math.floor(box.y0 / gridSize + REACH_EPSILON);
  const gx1 = Math.max(gx0, Math.ceil(box.x1 / gridSize - REACH_EPSILON) - 1);
  const gy1 = Math.max(gy0, Math.ceil(box.y1 / gridSize - REACH_EPSILON) - 1);
  const boxW = gx1 - gx0 + 1;
  const boxH = gy1 - gy0 + 1;
  let cells = null;
  if (boxW * boxH <= REGION_CELL_CAP && typeof region.testPoint === "function") {
    cells = [];
    for (let gy = gy0; gy <= gy1; gy += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        if (region.testPoint({ x: (gx + 0.5) * gridSize, y: (gy + 0.5) * gridSize, elevation: 0 })) cells.push({ gx, gy });
      }
    }
  }
  return { gx0, gy0, gx1, gy1, boxW, boxH, cells };
}

/**
 * #1594: one `spellFire` source per scene Region that PF2e placed for a
 * fire-trait spell area (`flags.pf2e.origin.type === "spell"`, traits include
 * "fire"; unlike darkness an absent type is not accepted). Rank and caster DC
 * come from `resolveSpellOrigin`; an unresolved one is left off the source so
 * the counteract reports "by hand". `cells` are the grid squares whose center
 * `region.testPoint` contains, within the Region's bounding box; a box over
 * REGION_CELL_CAP squares (or no square found) is used whole, with no `cells`.
 * Read-only; never throws (an unreadable Region is skipped with a warning).
 *
 * Limit: only a PLACED area makes a Region (the chat card's "place area"
 * button, SpellPF2e.placeTemplate); this module's AI spell casts resolve
 * their targets themselves and place none, so an AI NPC's lasting fire is not
 * seen here (it stays on `registerSpellFire`).
 */
export function spellFireRegionSources(scene, { gridSize = scene?.grid?.size ?? 100 } = {}) {
  const out = [];
  for (const region of listOf(scene?.regions)) {
    try {
      const origin = region?.flags?.pf2e?.origin;
      if (!origin || origin.type !== "spell" || !Array.isArray(origin.traits) || !origin.traits.includes("fire")) continue;
      const area = regionGridCells(region, gridSize);
      if (!area) continue;
      const { gx0, gy0, boxW, boxH, cells } = area;
      const resolved = resolveSpellOrigin(region);
      const source = {
        id: `region:${region.id}`, kind: "spellFire", sceneId: scene.id ?? null, regionId: region.id,
        position: { x: gx0 * gridSize, y: gy0 * gridSize }, width: boxW, height: boxH,
        magical: true,
        ...(Number.isFinite(resolved?.rank) ? { spellRank: resolved.rank } : {}),
        ...(Number.isFinite(resolved?.dc) ? { casterDc: resolved.dc } : {}),
        ...casterField(origin.actor),
        lit: true,
      };
      if (cells?.length) {
        const gxs = cells.map((c) => c.gx);
        const gys = cells.map((c) => c.gy);
        const minX = Math.min(...gxs);
        const minY = Math.min(...gys);
        Object.assign(source, { position: { x: minX * gridSize, y: minY * gridSize }, width: Math.max(...gxs) - minX + 1, height: Math.max(...gys) - minY + 1, cells });
      }
      out.push(source);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1594: ignoring an unreadable fire spell Region:`, err?.message ?? err);
    }
  }
  return out;
}

/**
 * Registers a lasting spell fire on the scene, for fires a GM tags by hand
 * (a placed fire spell area is detected without it, #1594): `{ regionId?,
 * position, magical?, spellRank?, casterDc?, casterActorUuid? }`. Returns the resulting source.
 */
export async function registerSpellFire(scene, source) {
  const existing = scene.getFlag?.(MODULE_ID, SPELL_FIRES_FLAG);
  const list = Array.isArray(existing) ? existing : [];
  const id = source.id ?? `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const record = { id, regionId: source.regionId ?? null, position: { x: source.position?.x ?? 0, y: source.position?.y ?? 0 }, magical: source.magical !== false, spellRank: source.spellRank ?? null, casterDc: source.casterDc ?? null, ...casterField(source.casterActorUuid) };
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
    return Math.max(aMin - (bMin + (Math.max(bSize, 1) - 1)), bMin - (aMin + (Math.max(aSize, 1) - 1)), 0); // #4545: a Tiny token still fills its square
  };
  return sources.filter((s) => {
    if (!s.lit) return false;
    if (s.cells) {
      // #1594: a Region covers only its listed squares.
      return s.cells.some((c) => {
        const cx = gap(center.x, center.width ?? 1, c.gx * gridSize, 1);
        const cy = gap(center.y, center.height ?? 1, c.gy * gridSize, 1);
        return Math.max(cx, cy) <= squares + REACH_EPSILON;
      });
    }
    const dx = gap(center.x, center.width ?? 1, s.position.x, s.width ?? 1);
    const dy = gap(center.y, center.height ?? 1, s.position.y, s.height ?? 1);
    return Math.max(dx, dy) <= squares + REACH_EPSILON;
  });
}

/**
 * #2346: how many squares a source is from `center` (a token-like `{x, y, width, height}`), the same edge-to-edge reading
 * `fireSourcesInEmanation` uses, so a printout can say how far a fire is, not only that it is in or out. A Region's `cells`
 * give the nearest listed square.
 */
export function fireDistanceSquares(source, center, { gridSize = 100 } = {}) {
  const gap = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    return Math.max(aMin - (bMin + (Math.max(bSize, 1) - 1)), bMin - (aMin + (Math.max(aSize, 1) - 1)), 0); // #4545: a Tiny token still fills its square
  };
  if (source.cells) {
    return Math.min(...source.cells.map((c) => Math.max(gap(center.x, center.width ?? 1, c.gx * gridSize, 1), gap(center.y, center.height ?? 1, c.gy * gridSize, 1))));
  }
  return Math.max(gap(center.x, center.width ?? 1, source.position.x, source.width ?? 1), gap(center.y, center.height ?? 1, source.position.y, source.height ?? 1));
}

/** #1592: a non-magical fire larger than one square (Drench's single square puts out only that size or smaller). */
export function isOversizedFire(source) {
  return !source.magical && ((source.width ?? 1) > 1 || (source.height ?? 1) > 1);
}

const cellOf = (pixel, gridSize) => Math.floor(pixel / gridSize + REACH_EPSILON);
const cellSpan = (size) => Math.max(1, Math.ceil((size ?? 1) - REACH_EPSILON));

/** #1594: the squares a source covers: a Region's listed `cells`, else its width x height box from `(sx0, sy0)`. */
function* sourceCells(s, sx0, sy0) {
  if (s.cells) {
    yield* s.cells;
    return;
  }
  for (let gx = sx0; gx < sx0 + cellSpan(s.width); gx += 1) {
    for (let gy = sy0; gy < sy0 + cellSpan(s.height); gy += 1) yield { gx, gy };
  }
}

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
    for (const { gx, gy } of sourceCells(s, sx0, sy0)) {
      if (gx < tx0 - squares || gx > tx1 + squares || gy < ty0 - squares || gy > ty1 + squares) continue;
      const key = `${gx},${gy}`;
      if (!out.has(key)) out.set(key, { gx, gy, x: gx * gridSize, y: gy * gridSize, fires: [] });
      out.get(key).fires.push(s);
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
    if (s.cells) return s.cells.some((c) => c.gx === gx && c.gy === gy);
    return gx >= sx0 && gx < sx0 + cellSpan(s.width) && gy >= sy0 && gy < sy0 + cellSpan(s.height);
  });
}

/**
 * Puts a source out. Tagged token -> light off (previous values kept in
 * `restoreLight` so a GM can undo), `lit: false`; tagged tile -> `lit:
 * false`; spell fire -> its Region deleted and registration dropped; a detected
 * fire spell Region (`region:` id) -> the Region deleted; a
 * hazard (or an unlit source) is never modified. Never throws.
 */
export async function extinguish(scene, source) {
  const result = await extinguishSource(scene, source);
  // #1978: a fire that is out has no controller; a failed clear is a warning, never a lost extinguish.
  if (result.extinguished) await clearFireController(scene, source.id).catch((err) => console.warn(`${MODULE_ID} | #1978: clearing the fire controller of ${source.id} failed:`, err?.message ?? err));
  return result;
}

/**
 * #1978: who controls a source -- `{ controllerTokenId, controllerActorUuid, since }`, or null. #2346: read from the
 * source's spell-in-play record; a world that still has the older scene flag `fireControllers` (a plain object keyed by
 * source id) is read as a fallback until a record exists (no migration write).
 */
export function fireControllerOf(scene, sourceId) {
  const record = recordOf(scene, sourceId);
  if (record) return { controllerTokenId: record.controllerTokenId ?? null, controllerActorUuid: record.controllerActorUuid ?? null, since: record.since ?? null };
  const all = scene?.getFlag?.(MODULE_ID, CONTROLLERS_FLAG);
  const legacy = all && typeof all === "object" && !Array.isArray(all) ? all[sourceId] : null;
  return legacy && typeof legacy === "object" ? legacy : null;
}

/** #1978: records `record` ({ controllerTokenId, controllerActorUuid, since }) as the controller of `sourceId`; #2346: into its spell-in-play record, whose other fields stay. */
export async function setFireController(scene, sourceId, record) {
  const base = recordOf(scene, sourceId) ?? {
    sourceId, regionId: sourceId.startsWith("region:") ? sourceId.slice("region:".length) : null, name: null, rank: null, sustained: false, maxRounds: null,
    beganRound: record?.since ?? null, sustainedRound: null, until: null, takenFromEnemy: false,
  };
  await writeRecord(scene, { ...base, controllerTokenId: record?.controllerTokenId ?? null, controllerActorUuid: record?.controllerActorUuid ?? null, since: record?.since ?? null });
}

/** #1978: drops the controller record of `sourceId` (its spell-in-play record, and any older `fireControllers` entry); nothing is written when there is none. */
export async function clearFireController(scene, sourceId) {
  await dropRecord(scene, sourceId);
  const all = scene?.getFlag?.(MODULE_ID, CONTROLLERS_FLAG);
  if (all && typeof all === "object" && !Array.isArray(all) && all[sourceId] && typeof all[sourceId] === "object") {
    await scene.update({ [`flags.${MODULE_ID}.${CONTROLLERS_FLAG}.-=${sourceId}`]: null });
  }
}

async function extinguishSource(scene, source) {
  try {
    if (!source?.lit) return { extinguished: false, note: `${source?.kind ?? "fire"} is not lit` };
    if (source.kind === "hazard") return { extinguished: false, note: "a hazard with the fire trait is not put out automatically; adjudicate it by hand" };
    if (source.id.startsWith("region:")) {
      // #1594: a detected fire spell Region has no registration to drop; the Region is the fire.
      if (!scene.regions?.get?.(source.regionId)) return { extinguished: false, note: "the fire's Region is gone" };
      await scene.deleteEmbeddedDocuments("Region", [source.regionId]);
      return { extinguished: true };
    }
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
