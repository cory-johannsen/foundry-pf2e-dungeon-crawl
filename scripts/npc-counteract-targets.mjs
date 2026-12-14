/**
 * #1956: the shared reader of the counteract numbers the module recorded, for the NPC abilities that
 * counteract (Arcane Consumption, Inhale Light, Drain Light). Pure over plain objects, no Foundry globals.
 *
 * - A fire is resolvable when #1078's registry holds both its caster DC and spell rank.
 * - An effect is resolvable when #1105's marker (`flags.<module>.saveOutcome`: `counteractDC` plus
 *   `counteractRank`, or `counteractLevel`) or #1096's curse record (`counteractDC` plus `counteractLevel`)
 *   carries a finite DC and rank/level. Nothing else is guessed.
 */
import { counteractRank, rollCounteract } from "./counteract.mjs";
import { curseOf } from "./curse.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

/** A lit, magical registry fire whose caster DC and spell rank are both recorded (so a counteract can be rolled). */
export function resolvableFire(source) {
  return !!source && source.lit === true && source.magical === true && Number.isFinite(source.casterDc) && Number.isFinite(source.spellRank);
}

/**
 * #1978: the side an ability counts as "its own" when it decides whose fire to leave alone: the creature's own
 * actor uuid plus its allies' (`allies` is an Array or a Foundry Collection of combatants), and its token id.
 */
export function fireSideOf(combatant, allies) {
  return {
    sideActorUuids: [combatant?.actor?.uuid, ...listOf(allies).map((c) => c?.actor?.uuid)].filter(Boolean),
    tokenId: combatant?.token?.id ?? null,
  };
}

/**
 * #1978: what Manipulate Flames may do with a fire: "end" a fire an enemy owns, "control" one nobody owns, or
 * null (not a resolvable fire, one this creature already controls, or one its own side owns). The owner is the
 * recorded controller if there is one (control moves the spell), else the recorded caster (the sources the
 * registry builds carry `casterActorUuid` only where PF2e or the GM recorded it, so none means unowned).
 * `controller` is the scene's `fireControllers` record for the source, or null.
 */
export function fireOutcomeFor(source, controller, { sideActorUuids = [], tokenId = null } = {}) {
  if (!resolvableFire(source)) return null;
  if (controller && tokenId && controller.controllerTokenId === tokenId) return null;
  const owner = controller?.controllerActorUuid ?? source.casterActorUuid ?? null;
  if (!owner) return "control";
  return sideActorUuids.includes(owner) ? null : "end";
}

/**
 * #2346: whether taking the fire from its previous owner is taking it from an enemy: the owner is the recorded controller if
 * there is one, else the recorded caster (as `fireOutcomeFor` reads it), and it is an enemy when it is not on the taker's
 * own side. An unowned fire, or one with no readable owner, is not.
 */
export function fireTakenFromEnemy(source, controller, { sideActorUuids = [] } = {}) {
  const owner = controller?.controllerActorUuid ?? source?.casterActorUuid ?? null;
  return !!owner && !sideActorUuids.includes(owner);
}

/** The #1105 marker record of an effect: a plain `flags` object, else `getFlag` (a live Item has both). */
function markerOf(effect) {
  return effect?.flags?.[MODULE_ID]?.saveOutcome ?? effect?.getFlag?.(MODULE_ID, "saveOutcome") ?? null;
}

/** The actor uuid that applied the effect: Charm's own marker field, else the effect's origin context. */
function sourceOf(effect, marker) {
  return marker?.sourceActorUuid ?? effect?.system?.context?.origin?.actor ?? null;
}

/**
 * The magical effects on `actor` whose counteract DC and rank were recorded:
 * `[{ effect, dc, rank, sourceActorUuid }]`. `sideIds` are actor uuids whose effects are skipped (the
 * consumer's own side, #1047's rule); `requireSource` also drops an effect whose applier is unknown.
 */
export function recordedEffectsOn(actor, { sideIds = [], requireSource = false } = {}) {
  const side = new Set(sideIds);
  const out = [];
  for (const effect of listOf(actor?.itemTypes?.effect)) {
    const marker = markerOf(effect);
    const curse = curseOf(effect);
    let dc = null;
    let rank = null;
    if (marker && Number.isFinite(marker.counteractDC)) {
      dc = marker.counteractDC;
      if (Number.isFinite(marker.counteractRank)) rank = marker.counteractRank;
      else if (Number.isFinite(marker.counteractLevel)) rank = counteractRank({ level: marker.counteractLevel });
    }
    if ((dc === null || rank === null) && curse && Number.isFinite(curse.counteractDC) && Number.isFinite(curse.counteractLevel)) {
      dc = curse.counteractDC;
      rank = counteractRank({ level: curse.counteractLevel });
    }
    if (dc === null || rank === null) continue;
    const sourceActorUuid = sourceOf(effect, marker);
    if (sourceActorUuid && side.has(sourceActorUuid)) continue;
    if (requireSource && !sourceActorUuid) continue;
    out.push({ effect, dc, rank, sourceActorUuid });
  }
  return out;
}

/** `rollCounteract` with its numbers named for the abilities: `{ roll, total, degree, counteracted }`. */
export function rollRecorded({ modifier, counteractorRank, dc, targetRank, rng = Math.random }) {
  return rollCounteract({ modifier, dc, counteractorRank, targetRank, rng });
}

/** An NPC's counteract rank: the stated one, else half its level rounded up (Player Core, Counteracting). */
export function npcCounteractRank(actor, statedRank = null) {
  if (Number.isFinite(statedRank)) return statedRank;
  return counteractRank({ level: actor?.system?.details?.level?.value ?? actor?.level ?? 0 });
}

/** A creature's reach in feet: the derived `system.attributes.reach.base`, else 5 (the default for a Small or Medium creature). */
export function creatureReachFeet(actor) {
  const reach = actor?.system?.attributes?.reach?.base;
  return Number.isFinite(reach) && reach >= 0 ? reach : 5;
}

/**
 * An NPC's spell attack modifier, for the abilities that counteract "with a spell attack roll" (Drain Light):
 * the first spellcasting entry's statistic (`check.mod`, live), else the entry's own `system.spelldc.value`
 * (the stat block's stated attack bonus; an NPC's attack is not always its DC minus 10), else the creature's
 * spell DC minus 10 (Player Core: a spell DC is 10 + the attack modifier), else null.
 */
export function creatureSpellAttack(actor) {
  const entry = listOf(actor?.spellcasting)[0];
  const mod = entry?.statistic?.check?.mod;
  if (Number.isFinite(mod)) return mod;
  const stated = entry?.system?.spelldc?.value;
  if (Number.isFinite(stated)) return stated;
  const dc = actor?.system?.attributes?.spellDC?.value ?? entry?.statistic?.dc?.value;
  return Number.isFinite(dc) ? dc - 10 : null;
}
