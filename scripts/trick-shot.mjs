/**
 * #2251: the Gunslinger's Trick Shot (firearm-state.mjs GUNSLINGER_FEATS): "You shoot not at your foe but at an object nearby. Make a
 * Strike with your firearm against an AC equal to an easy DC for your level. On a success, instead of hitting your foe, your attack
 * hits an object behind or to the side of your target, creating one of the following effects. ... Explosive Barrel: ... The object
 * explodes in a 20-foot burst, and creatures in the area take (6 + floor((level - 10) / 2))d6 damage with a basic Reflex save against
 * your class DC. The damage type is chosen by the GM, based on the exploding object."
 *
 * Only Explosive Barrel is modelled. Dislodge Object (an unattended object of up to 2 Bulk moved 10 feet) has no result the module
 * can track, so it is not offered; the GM rules it by hand. The objects are the two things the module can tell are explosive: a
 * barrel cover item (#96) and a Scene Marker Region labelled `explosive` (#1935).
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the turn state, the
 * line of sight, the shared damage-and-save path, the class DC) arrives as `core`, handed in by TRICK_SHOT_CORE. The text has no
 * misfire, so none is applied and the offer is not gated on the owner-pinned misfire rule.
 */
import { ammoLoaded, firearmFunctional, isRangedFirearm, maxRangeFeet, wieldedWeapons } from "./firearm-state.mjs";
import { markerRegionsOf, markerSlugsOf, SCENE_MARKER_BEHAVIOR_TYPE } from "./scene-marker.mjs";
import { easyDcForLevel } from "./skill-challenge-mechanics.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { troopTokens, segmentViewOf } from "./troop-segments.mjs"; // #4431
import { creaturesBySegment } from "./troop-area-fanout.mjs"; // #4431

const MODULE_ID = "pf2e-dungeon-crawl";
export const TRICK_SHOT_KIND = "trickShot";
/** The cover-item type (`COVER_ITEM_TYPES`, cover-items.mjs) that explodes; a crate or a rubble pile does not. */
export const EXPLOSIVE_COVER_TYPE = "barrel";
/** The Scene Marker label of a Region the GM marks as an explosive object. */
export const EXPLOSIVE_MARKER_SLUG = "explosive";
/** "The object explodes in a 20-foot burst" (the pack text). */
export const TRICK_SHOT_BURST_FEET = 20;
// OWNER APPROVAL NEEDED: the text says "the damage type is chosen by the GM, based on the exploding object"; the module needs a place
// to read that choice and a default when the GM made none. The flag name and the fire default are not from the rules text.
export const EXPLOSIVE_TYPE_FLAG = "explosiveType";
export const TRICK_SHOT_DEFAULT_DAMAGE_TYPE = "fire";

/** PF2e's damage types (Player Core), read from the system's own config when present. */
const FALLBACK_DAMAGE_TYPES = ["acid", "bludgeoning", "cold", "electricity", "fire", "force", "mental", "piercing", "poison", "slashing", "sonic", "spirit", "vitality", "void"];
function isDamageType(value) {
  if (typeof value !== "string" || !value) return false;
  const configured = globalThis.CONFIG?.PF2E?.damageTypes;
  return configured && typeof configured === "object" ? Object.hasOwn(configured, value) : FALLBACK_DAMAGE_TYPES.includes(value);
}

const listOf = (v) => (Array.isArray(v) ? v : Array.from(v?.contents ?? v ?? []));

// ---- the offer ----

/** The Gunslinger's level (the burst dice and the easy DC both scale with it). */
export const trickShotLevelOf = (actor) => Number(actor?.system?.details?.level?.value ?? actor?.level);

/** "(6 + floor((@actor.level - 10) / 2))d6" resolved at `level`: 6d6 at 10, +1d6 for every 2 levels above 10th. */
export function trickShotDice(level) {
  return 6 + Math.floor((Number(level) - 10) / 2);
}

/** The wielded weapons Trick Shot can be made with: "a loaded crossbow or firearm" that works. */
export function trickShotWeapons(actor) {
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && firearmFunctional(w) && ammoLoaded(w));
}

const gridOf = (combat) => ({ size: combat?.scene?.grid?.size ?? 100, feet: combat?.scene?.grid?.distance ?? 5 });

/** The object's centre as a one-square footprint (the shape the distance and sight readers take), or null when unreadable. */
function regionFootprint(region, gridSize) {
  const b = region?.bounds;
  let cx;
  let cy;
  if ([b?.x, b?.y, b?.width, b?.height].every(Number.isFinite)) {
    cx = b.x + b.width / 2;
    cy = b.y + b.height / 2;
  } else {
    const shape = listOf(region?.shapes)[0];
    if (!shape || !Number.isFinite(Number(shape.x)) || !Number.isFinite(Number(shape.y))) return null;
    cx = Number(shape.x) + (Number(shape.width) || 0) / 2;
    cy = Number(shape.y) + (Number(shape.height) || 0) / 2;
  }
  return { x: Math.floor(cx / gridSize) * gridSize, y: Math.floor(cy / gridSize) * gridSize, width: 1, height: 1 };
}

/** The damage type a flag names: `{ damageType, defaulted }`, the first valid flag value or the default. */
function damageTypeFrom(...raw) {
  const found = raw.find(isDamageType);
  return found ? { damageType: found, defaulted: false } : { damageType: TRICK_SHOT_DEFAULT_DAMAGE_TYPE, defaulted: true };
}

/** The non-defeated creatures a burst at `object` reaches: within 20 feet of its square (edge to edge) with line of effect from it.
 * The shooter and allies are included, as the text says "creatures". */
export function trickShotBurstVictims(combat, object, core) {
  const { size, feet } = gridOf(combat);
  // #4431: a troop is tested on every segment token (distance and line of effect), and each segment in the burst saves by itself
  return creaturesBySegment(
    listOf(combat?.combatants).filter((c) => c?.token && !c.isDefeated), troopTokens, segmentViewOf,
    (token) => core.pf2eDistanceFeet(object.token, token, size, feet) <= TRICK_SHOT_BURST_FEET + core.REACH_EPSILON && core.hasLineOfSight(combat, object.token, token),
  );
}

/**
 * The explosive objects `combatant` can shoot now: barrel cover tokens (still standing) of this encounter and `explosive` Regions of the
 * scene, each in line of sight and within `rangeFeet` (the weapon's maximum range: the text gives no distance from the foe, so the
 * Strike's own range is used). Nearest first, ties by id. Each is `{ kind: "cover" | "region", id, name, token, region?, feet,
 * damageType, defaulted }`; `victims` the creatures a burst there would reach now; `token` is the footprint the distance and sight readers take (the cover token itself, or a one-square
 * stand-in at a Region's centre). Never throws: an unreadable scene offers nothing.
 */
export function trickShotObjectsOf(combat, combatant, rangeFeet, core) {
  try {
    const { size, feet: gridFeet } = gridOf(combat);
    const found = [];
    const add = (object) => {
      if (!Number.isFinite(object.token?.x) || !Number.isFinite(object.token?.y)) return; // a position that cannot be read is never guessed (the sight line would not terminate)
      const feet = core.pf2eDistanceFeet(combatant.token, object.token, size, gridFeet);
      if (feet > rangeFeet + core.REACH_EPSILON || !core.hasLineOfSight(combat, combatant.token, object.token)) return;
      found.push({ ...object, feet, victims: trickShotBurstVictims(combat, object, core) });
    };
    for (const t of core.coverItemTokensForCombat(combat)) {
      if (t.getFlag?.(MODULE_ID, "coverItem") !== EXPLOSIVE_COVER_TYPE || !((t.actor?.system?.attributes?.hp?.value ?? 0) > 0)) continue;
      add({ kind: "cover", id: `cover:${t.id}`, name: t.name ?? "Barrel", token: t, ...damageTypeFrom(t.getFlag?.(MODULE_ID, EXPLOSIVE_TYPE_FLAG), t.actor?.getFlag?.(MODULE_ID, EXPLOSIVE_TYPE_FLAG)) });
    }
    for (const region of markerRegionsOf(combat.scene, EXPLOSIVE_MARKER_SLUG)) {
      const token = regionFootprint(region, size);
      if (token) add({ kind: "region", id: `region:${region.id}`, name: region.name || "explosive object", token, region, ...damageTypeFrom(region.getFlag?.(MODULE_ID, EXPLOSIVE_TYPE_FLAG)) });
    }
    return found.sort((a, b) => a.feet - b.feet || a.id.localeCompare(b.id));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2251: reading the explosive objects failed:`, err?.message ?? err);
    return [];
  }
}

/** The vocabulary summary line; `caught` names the creatures in the burst now. */
export function trickShotSummary({ itemName, weaponName, object, dc, dice, caught = [] }) {
  const type = object.defaulted ? `${object.damageType} (the GM's choice, defaulted)` : object.damageType;
  return `${itemName} (2 actions): shoot the ${object.name} with your ${weaponName} against DC ${dc} (an easy DC for your level) instead of a foe; on a success it explodes in a ${TRICK_SHOT_BURST_FEET}-foot burst for ${dice}d6 ${type} damage, basic Reflex save against your class DC, catching ${caught.length ? caught.join(", ") : "no one"}`;
}

// ---- the executor ----

/** Destroys the object: a cover token is deleted from the scene, a Region's `explosive` marker behaviors are disabled (the Region is
 * left for the GM to remove). Returns whether it worked. */
async function destroyObject(object) {
  try {
    if (object.kind === "cover") {
      await object.token.delete();
      return true;
    }
    const marked = listOf(object.region?.behaviors).filter((b) => !b?.disabled && b?.type === SCENE_MARKER_BEHAVIOR_TYPE && b.system?.slug === EXPLOSIVE_MARKER_SLUG);
    for (const behavior of marked) await behavior.update({ disabled: true });
    return markerSlugsOf(object.region).includes(EXPLOSIVE_MARKER_SLUG) ? marked.length > 0 : true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2251: destroying the ${object.name} failed:`, err?.message ?? err);
    return false;
  }
}

/** The chat log as it is right now. Never hold the result across an await: the live Collection swaps in a new array on each change. */
function chatMessagesNow() {
  return globalThis.game?.messages?.contents ?? [];
}

const HIT = new Set(["success", "criticalSuccess"]);

/**
 * Executes a Trick Shot pick: `candidate` carries `weaponId`, `weaponSlug` and `trickShotObject`; `now` is `{ item, feat }` from
 * gunslingerFeatNow; `core` the collaborators from dungeon-combat.mjs: `{ getAgentTurnState, strikeUsable, withDialogsSuppressed,
 * rollSharedDamageAndSaves, classDcOf, coverItemTokensForCombat, hasLineOfSight, pf2eDistanceFeet, REACH_EPSILON }`. Everything is
 * re-read now (the weapon, its Strike, the object in sight and range); a pick that no longer holds returns `{ performed: false }` and
 * spends nothing. The Strike goes through the system's own variant roll at the turn's multiple attack penalty with a fixed DC (the
 * system spends the round); a success destroys the object and bursts, a failure does neither.
 */
export async function executeTrickShot(combat, combatant, candidate, now, core) {
  const noop = { performed: false };
  const actor = combatant.actor;
  const weapon = trickShotWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon) return noop;
  const range = maxRangeFeet(weapon);
  if (range === null) return noop;
  const strike = (actor.system?.actions ?? []).find((a) => core.strikeUsable(a) && a.item?.id === weapon.id && (a.item?.slug ?? a.slug ?? a.label) === candidate.weaponSlug);
  if (!strike) return noop;
  const object = trickShotObjectsOf(combat, combatant, range, core).find((o) => o.id === candidate.trickShotObject);
  if (!object) return noop;
  const level = trickShotLevelOf(actor);
  const dc = easyDcForLevel(level);
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const variant = strike.variants[Math.min(mapIncrement, strike.variants.length - 1)];
  const before = chatMessagesNow().length;
  let rolled;
  try {
    rolled = await core.withDialogsSuppressed(() => variant.roll({ createMessage: true, dc: { value: dc }, ...(object.kind === "cover" ? { target: { document: object.token } } : {}) }));
  } catch (err) {
    console.error(`${MODULE_ID} | #2251: the Trick Shot Strike failed:`, err?.message ?? err);
    return noop;
  }
  // #2251: a fresh read; Foundry's Collection replaces its `contents` array on every change, so one held across the roll never grows.
  const posted = chatMessagesNow().slice(before);
  if (rolled === null || posted.length === 0) return noop; // the system refused the roll (no ammunition, out of range): nothing was spent
  // The Strike's card is the last NEW message carrying a degree (another client's plain message in the same window has none).
  const outcome = posted.findLast((m) => m?.flags?.pf2e?.context?.outcome)?.flags.pf2e.context.outcome ?? null;
  const notes = [];
  const results = [];
  const text = [`${weapon.name} at the ${object.name} (DC ${dc}): ${outcome ?? "no result"}`];
  if (!outcome) notes.push(`${now.item.name}: the Strike's degree could not be read -- if it hit, the ${object.name} explodes: resolve it by hand.`);
  if (HIT.has(outcome)) {
    const destroyed = await destroyObject(object);
    text.push(destroyed ? `the ${object.name} is destroyed` : `the ${object.name} could not be removed`);
    if (!destroyed) notes.push(`${now.item.name}: remove the ${object.name} (${object.kind === "cover" ? "the cover token" : "the explosive marker on the Region"}) by hand.`);
    const dice = trickShotDice(level);
    const dcClass = core.classDcOf(actor);
    const victims = trickShotBurstVictims(combat, object, core);
    if (!Number.isFinite(dcClass)) {
      notes.push(`${now.item.name}: no class DC could be read -- roll ${dice}d6 ${object.damageType} (basic Reflex save) by hand for ${victims.map((v) => v.name).join(", ") || "anyone in the burst"}.`);
    } else {
      const shared = await core.rollSharedDamageAndSaves(combat, combatant, victims, {
        parts: [{ formula: `${dice}d6`, type: object.damageType }], save: "reflex", dc: dcClass, flavor: `(Trick Shot: the ${object.name} explodes)`, lead: "Explosion", rollOptions: areaDamageOptionsFor({ area: "burst" }), // #3385: Trick Shot's @Damage carries options:area-damage
      });
      text.push(`a ${TRICK_SHOT_BURST_FEET}-foot burst of ${dice}d6 ${object.damageType}${victims.length ? "" : " (nobody in it)"}`);
      for (const r of shared.results) results.push({ targetId: r.targetId, text: `${combat.combatants.get?.(r.targetId)?.name ?? r.targetId}: ${r.text}`, tone: "neutral" });
      notes.push(...shared.lines);
    }
    if (object.defaulted) notes.push(`${now.item.name}: the damage type is the GM's to choose; ${object.damageType} was used because the object carries no ${EXPLOSIVE_TYPE_FLAG} flag.`);
    notes.push(`${now.item.name}: the burst is read from the object's square (creatures within ${TRICK_SHOT_BURST_FEET} feet, with line of effect), allies and the shooter included.`);
  }
  results.unshift({ targetId: combatant.id, text: text.join("; "), tone: HIT.has(outcome) ? "success" : "failure" });
  return { performed: true, attacks: 1, strikeRecords: [], results, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
