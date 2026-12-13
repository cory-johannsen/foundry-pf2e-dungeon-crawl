/**
 * #1966: Catchy Slogan -- the hazard side. Hazards take no turns in this module, so the
 * pack's "Effect: Catchy Slogan" (+1 status to attack and damage rolls) is created on each
 * buffable hazard with its own world-time clock and swept when that clock runs out.
 *
 * Buffable = a hazard actor with a token on the scene, not fired / disabled / spent, with exactly one
 * ready Strike. A basic-save trap (no Strike) is skipped: its damage roll is a bare DamageRoll that
 * ignores actor modifiers (trap-combat.mjs rollHazardDamage), so the bonus would never apply.
 */
import { classifyTrap } from "./trap-combat.mjs";
import { footprintDistanceFeet } from "./trap-mechanics.mjs";
import { footprint } from "./placement.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
/** The flag key (under this module's scope) on a hazard-buff effect: `{ expiresAtWorldTime, sourceActorUuid }`. */
export const HAZARD_BUFF_FLAG = "hazardBuff";

/** A flag of this module off a document: the live `getFlag`, else the plain `flags` object. */
function readFlag(doc, key) {
  if (typeof doc?.getFlag === "function") return doc.getFlag(MODULE_ID, key);
  return doc?.flags?.[MODULE_ID]?.[key];
}

/** A Foundry Collection (values, `.contents`) or an Array, as an array. */
const asArray = (c) => Array.from(c?.contents ?? c ?? []);

/** The hazard tokens within `feet` of `sourceToken`'s footprint that an unfired, enabled Strike trap makes buffable. */
export function buffableHazardsInEmanation(scene, sourceToken, feet, { gridDistance = scene?.grid?.distance ?? 5, gridSize = scene?.grid?.size ?? 100 } = {}) {
  const from = footprint(sourceToken, gridSize);
  const found = [];
  for (const token of asArray(scene?.tokens)) {
    try {
      const actor = token?.actor;
      if (actor?.type !== "hazard") continue;
      if (readFlag(actor, "trapTriggered") || readFlag(actor, "trapDisabled") || readFlag(token, "trapSpent")) continue;
      if (classifyTrap(actor).strikeActionCount !== 1) continue;
      if (footprintDistanceFeet(from, footprint(token, gridSize), gridDistance) > feet) continue;
      found.push({ token, actor });
    } catch {
      // an unreadable token is not buffable
    }
  }
  return found;
}

/** The effect data to create on a hazard: the pack effect's own rules, lasting `seconds` of world time from `worldTime`. */
export function hazardBuffSource(effectSource, { worldTime, seconds = 6, sourceActorUuid = null }) {
  const out = structuredClone(effectSource);
  delete out._id;
  out.system = { ...out.system, duration: { value: seconds, unit: "seconds", expiry: null, sustained: false }, start: { ...(out.system?.start ?? {}), value: worldTime } };
  out.flags = { ...(out.flags ?? {}), [MODULE_ID]: { ...(out.flags?.[MODULE_ID] ?? {}), [HAZARD_BUFF_FLAG]: { expiresAtWorldTime: worldTime + seconds, sourceActorUuid } } };
  return out;
}

/** Creates the effect on the hazard actor, first removing a hazard-buff effect of the same name (a second use refreshes). Returns whether it was created. */
export async function applyHazardBuff(hazard, source, { replaceExisting = true } = {}) {
  try {
    if (replaceExisting) {
      for (const effect of asArray(hazard?.itemTypes?.effect).filter((e) => readFlag(e, HAZARD_BUFF_FLAG) && e.name === source.name)) await effect.delete?.();
    }
    const [created] = (await hazard.createEmbeddedDocuments("Item", [source])) ?? [];
    return !!created;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1966: buffing a hazard failed:`, err?.message);
    return false;
  }
}

/** A creature's land Speed in feet: the prepared `system.movement.speeds.land.value` (live), else `attributes.speed.total`, else the source `attributes.speed.value`. 0 when unreadable. */
export function landSpeedFeet(actor) {
  const v = Number(actor?.system?.movement?.speeds?.land?.value ?? actor?.system?.attributes?.speed?.total ?? actor?.system?.attributes?.speed?.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** True when one of `opponents` (tokens with an `actor`) can walk, in one Stride at its land Speed, to the footprint of one of `hazards` (`{ token }`). */
export function opposingCanReach(opponents, hazards, { gridSize = 100, gridDistance = 5 } = {}) {
  for (const opponent of opponents ?? []) {
    const speed = landSpeedFeet(opponent?.actor);
    if (!opponent || speed <= 0) continue;
    const from = footprint(opponent, gridSize);
    for (const hazard of hazards ?? []) {
      if (!hazard?.token) continue;
      if (footprintDistanceFeet(from, footprint(hazard.token, gridSize), gridDistance) <= speed) return true;
    }
  }
  return false;
}
