/**
 * #2115: an AI NPC's lasting fire or darkness area spell places a Region, so #1594's fire-source detection
 * (`spellFireRegionSources`) and #1422's magical-darkness readers (`findMagicalDarknessAreasAt`) see it as they see a
 * player's placed spell. The AI cast resolves its targets itself and never reaches the system's `placeTemplate()`
 * flow, which is what makes pf2e place a Region (`placeRegionFromItem`).
 *
 * The Region carries exactly what pf2e writes: `flags.pf2e.origin = { name, slug, traits, ...spell.getOriginData() }`
 * and `flags.pf2e.areaShape`; its shape is pf2e's own `shapeDataFromEffectArea` (a burst or cylinder is a circle of
 * radius `feet / 5 * grid size`, an emanation is an `emanation` shape on the caster's token). pf2e never expires a Region
 * it placed, so the module's own flag `flags.pf2e-dungeon-crawl.spellRegion = { castKey, expiresAtWorldTime,
 * endsWithCombat }` carries the cast key and the expiry; prose zones' `removeAllZones` (which reads the zone flag
 * only) leaves these alone. Nothing here imports the combat core: the executors call `placeSpellRegion` and the hooks
 * come in through `registerSpellRegionHooks`.
 */
export const MODULE_ID = "pf2e-dungeon-crawl";
export const SPELL_REGION_FLAG = "spellRegion";

/** A Region whose spell lasts this many seconds or fewer ends when the combat ends (ten rounds). The rules say nothing about a combat ending a spell; this is the plan's own rule. */
export const SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS = 60; // OWNER APPROVAL NEEDED: "1 minute or less ends with the combat" is the plan's rule, not rules text

/** Fire or darkness area spells whose AREA is instantaneous: the 1-minute duration is on the creatures (Dehydrate's persistent damage, Pyroclastic Truth's mark), so no Region lingers. Reviewed from the spell text (pf2e 8.7.2). */
export const SPELL_REGION_NOT_LINGERING = Object.freeze(["dehydrate", "pyroclastic-truth"]); // OWNER APPROVAL NEEDED: a reviewed text classification

/** The area types the AI executors place (a cone, line or square has no facing or origin on the candidate). */
const CIRCLE_AREAS = new Set(["burst", "cylinder"]);
const TRAITS = ["fire", "darkness"];
const UNIT_SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400 };

const sluggify = (s) => String(s ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const slugOf = (spell) => spell?.slug ?? sluggify(spell?.name);

/** `system.duration` is `{ value: "1 minute", sustained }` (a string, not `{ value, unit }`); a bare string is read too. Seconds, or null for instantaneous or unreadable. */
export function parseSpellDurationSeconds(duration) {
  const text = typeof duration === "string" ? duration : duration?.value;
  if (typeof text !== "string") return null;
  const m = /^\s*(\d+)\s*(round|minute|hour|day)s?\s*$/i.exec(text);
  if (!m) return null;
  const seconds = Number(m[1]) * UNIT_SECONDS[m[2].toLowerCase()];
  return seconds > 0 ? seconds : null;
}

const areaFeetOf = (spell) => {
  const n = Number(spell?.system?.area?.value);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const traitsOf = (spell) => Array.from(spell?.system?.traits?.value ?? []);

/** Area present, a duration past instantaneous that the module can read, not sustained, an area that lingers, and the fire or darkness trait. */
export function qualifiesForSpellRegion(spell) {
  if (!spell?.system || areaFeetOf(spell) == null || !spell.system.area?.type) return false;
  if (parseSpellDurationSeconds(spell.system.duration) == null) return false;
  // PF2e: a sustained spell ends at the end of the caster's turn unless Sustained; the module sustains nothing, so a Region would outlive its spell.
  if (spell.system.duration?.sustained) return false;
  if (SPELL_REGION_NOT_LINGERING.includes(slugOf(spell))) return false;
  return traitsOf(spell).some((t) => TRAITS.includes(t));
}

/**
 * pf2e's `shapeDataFromEffectArea`: a burst or cylinder is a circle at the centre, radius `feet / 5 * grid size` (a fixed
 * 5 ft per square, as pf2e does); an emanation is `{ type: "emanation", radius, base: <the caster's token source> }`. Null
 * for any other area, a burst with no centre or an emanation with no caster base. `radiusFeet` overrides the item's area (a tier).
 */
export function spellRegionShape(spell, { centerPx, casterBase, gridSize, radiusFeet } = {}) {
  const type = spell?.system?.area?.type;
  const feet = radiusFeet ?? areaFeetOf(spell);
  if (!(feet > 0) || !(gridSize > 0)) return null;
  const radius = (feet / 5) * gridSize;
  if (CIRCLE_AREAS.has(type)) {
    if (!Number.isFinite(centerPx?.x) || !Number.isFinite(centerPx?.y)) return null;
    return { type: "circle", x: centerPx.x, y: centerPx.y, radius, hole: false };
  }
  if (type === "emanation") {
    const b = casterBase;
    if (![b?.x, b?.y, b?.width, b?.height].every(Number.isFinite)) return null;
    return { type: "emanation", radius, hole: false, base: { type: "token", x: b.x, y: b.y, width: b.width, height: b.height, shape: b.shape ?? 4 } };
  }
  return null;
}

/** One key per cast: the scene, caster, spell, combat round and turn, and where it was centred. */
export function castKeyOf({ sceneId, combatantId, spellId, round, turn, centerType, centerId }) {
  return `${sceneId}:${combatantId}:${spellId}:${round}:${turn}:${centerType ?? ""}:${centerId ?? ""}`;
}

/**
 * The Region data for one AI cast, or null when the spell does not qualify, has no origin data or has no shape. The flags
 * are `placeRegionFromItem`'s, plus the module's own flag (see the file comment).
 */
export function buildSpellRegionData({ spell, centerPx, casterBase, gridSize, worldTime, castKey, radiusFeet } = {}) {
  if (!qualifiesForSpellRegion(spell) || typeof spell.getOriginData !== "function") return null;
  const shape = spellRegionShape(spell, { centerPx, casterBase, gridSize, radiusFeet });
  if (!shape) return null;
  let originData;
  try {
    originData = spell.getOriginData();
  } catch {
    return null;
  }
  if (!originData || typeof originData !== "object") return null;
  const seconds = parseSpellDurationSeconds(spell.system.duration);
  return {
    name: spell.name,
    shapes: [shape],
    visibility: globalThis.CONST?.REGION_VISIBILITY?.ALWAYS ?? 2,
    highlightMode: "coverage",
    displayMeasurements: true,
    flags: {
      pf2e: {
        origin: { name: spell.name, slug: slugOf(spell), traits: traitsOf(spell), ...originData },
        areaShape: spell.system.area.type,
      },
      [MODULE_ID]: {
        [SPELL_REGION_FLAG]: { castKey, expiresAtWorldTime: (Number(worldTime) || 0) + seconds, endsWithCombat: seconds <= SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS },
      },
    },
  };
}

/** #2418: exported so the smoke Regions (smoke-cone-execute.mjs) read the scene and the module flag exactly as the sweep does. */
export const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const defaultIsActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;
const defaultWorldTime = () => globalThis.game?.time?.worldTime ?? 0;
export const moduleFlagOf = (region) => region?.flags?.[MODULE_ID]?.[SPELL_REGION_FLAG] ?? region?.getFlag?.(MODULE_ID, SPELL_REGION_FLAG) ?? null;

/** Casts being placed right now: two calls racing for one cast must not both create a Region. */
const inFlight = new Set();

/** The token's pixel centre (x, y are its top-left corner, width and height in squares). */
function tokenCenterPx(token, gridSize) {
  if (![token?.x, token?.y].every(Number.isFinite)) return null;
  return { x: token.x + ((token.width ?? 1) * gridSize) / 2, y: token.y + ((token.height ?? 1) * gridSize) / 2 };
}

/** The token's source data, the base of pf2e's emanation shape (`token._source`, the live document's raw fields). */
function tokenBase(token) {
  const src = token?._source ?? token;
  return src ? { x: src.x, y: src.y, width: src.width, height: src.height, shape: src.shape } : null;
}

/**
 * Places the Region for one AI area cast (see the file comment). `areaCtx` is the candidate's `{ centerType, centerId }`:
 * a burst or cylinder is centred on the `centerId` combatant's token, an emanation sits on the caster's token.
 * `deps`: `isActiveGM()`, `worldTime()`, `radiusFeet` (a tier's radius). Returns `{ placed, reason?, regionId? }` and
 * never throws: a failure is warned and the spell goes on. A scene that already holds a Region with this cast's key gets none.
 */
export async function placeSpellRegion(scene, combatant, spell, areaCtx, deps = {}) {
  let castKey = null;
  try {
    if (!(deps.isActiveGM ?? defaultIsActiveGM)()) return { placed: false, reason: "not the active GM" };
    if (!scene || !combatant || !qualifiesForSpellRegion(spell)) return { placed: false, reason: "does not qualify" };
    const combat = combatant.combat;
    const gridSize = scene.grid?.size ?? 100;
    const areaType = spell.system.area.type;
    const center = areaType === "emanation" ? null : listOf(combat?.combatants).find((c) => c.id === areaCtx?.centerId);
    const spec = {
      spell,
      gridSize,
      radiusFeet: deps.radiusFeet,
      centerPx: center ? tokenCenterPx(center.token, gridSize) : null,
      casterBase: areaType === "emanation" ? tokenBase(combatant.token) : null,
    };
    if (!spellRegionShape(spell, spec)) {
      console.debug(`${MODULE_ID} | #2115: ${spell.name} left unplaced: no shape for its ${areaType} area here`);
      return { placed: false, reason: "no shape for this area" };
    }
    castKey = castKeyOf({ sceneId: scene.id, combatantId: combatant.id, spellId: spell.id, round: combat?.round, turn: combat?.turn, centerType: areaCtx?.centerType, centerId: areaCtx?.centerId });
    if (inFlight.has(castKey) || listOf(scene.regions).some((r) => moduleFlagOf(r)?.castKey === castKey)) {
      return { placed: false, reason: "already placed for this cast" };
    }
    const data = buildSpellRegionData({ ...spec, worldTime: (deps.worldTime ?? defaultWorldTime)(), castKey });
    if (!data) return { placed: false, reason: "no Region data" };
    inFlight.add(castKey);
    const [region] = (await scene.createEmbeddedDocuments("Region", [data])) ?? [];
    return { placed: true, regionId: region?.id };
  } catch (err) {
    const reason = err?.message ?? String(err);
    console.warn(`${MODULE_ID} | #2115: placing the Region for ${spell?.name ?? "a spell"} failed:`, reason);
    return { placed: false, reason };
  } finally {
    if (castKey) inFlight.delete(castKey);
  }
}

/** Deletes the Regions of `scene` the module flag marks and `due` selects, one at a time so a failure costs only that Region. Returns how many were removed. */
async function removeSpellRegions(scene, due) {
  let removed = 0;
  for (const region of listOf(scene?.regions)) {
    const flag = moduleFlagOf(region);
    if (!flag || !due(flag)) continue;
    try {
      await scene.deleteEmbeddedDocuments("Region", [region.id]);
      removed += 1;
    } catch (err) {
      console.warn(`${MODULE_ID} | #2115: removing the spell Region ${region.id} failed:`, err?.message ?? err);
    }
  }
  return removed;
}

/** Removes the module's spell Regions whose `expiresAtWorldTime` has been reached; every other Region is left alone. */
export const sweepExpiredSpellRegions = (scene, worldTime) => removeSpellRegions(scene, (flag) => Number.isFinite(flag.expiresAtWorldTime) && flag.expiresAtWorldTime <= worldTime);

/** Removes the module's spell Regions bound to the combat (`endsWithCombat`) when it ends. */
export const removeCombatSpellRegions = (scene) => removeSpellRegions(scene, (flag) => flag.endsWithCombat === true);

/**
 * Registers the ending hooks (active GM client only; called once from module.mjs): `updateCombat` and `updateWorldTime`
 * sweep expired Regions, `deleteCombat` removes the combat-bound ones. A handler failure is warned, never thrown.
 */
export function registerSpellRegionHooks(Hooks, isActiveGM = defaultIsActiveGM, deps = {}) {
  const worldTime = deps.worldTime ?? defaultWorldTime;
  const scenesOf = deps.scenes ?? (() => listOf(globalThis.game?.scenes));
  const guarded = (label, fn) => async (...args) => {
    if (!isActiveGM()) return;
    try {
      await fn(...args);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2115: ${label} failed:`, err?.message ?? err);
    }
  };
  Hooks.on("updateCombat", guarded("the spell Region sweep", (combat) => sweepExpiredSpellRegions(combat?.scene, worldTime())));
  Hooks.on("updateWorldTime", guarded("the spell Region sweep", async (time) => {
    for (const scene of scenesOf()) await sweepExpiredSpellRegions(scene, Number.isFinite(time) ? time : worldTime());
  }));
  Hooks.on("deleteCombat", guarded("the combat spell Region cleanup", (combat) => removeCombatSpellRegions(combat?.scene)));
}
