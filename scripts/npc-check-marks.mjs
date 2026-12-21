/**
 * #3268: the marks of the NPC check-ability family (data/npc-check-abilities.json) that end on a critical hit and the
 * "no more than once per day" limit per creature (Conduct the Experiment, Medical Malpractice).
 *
 * - `applyMarkOutcomes`: creates a degree's marks on the caster (through `host.createMark`, the module's
 *   `createNpcMarkEffect`), carrying the mark's `endsOnCritHit` flag and ChoiceSet `selection`; a mark with `replaces`
 *   removes the caster's earlier marks of the ability once the new one exists ("Using this action again ends any previous
 *   one"). Shared by #1761's check-first marks, #3266's Recall Knowledge check and these.
 * - `usedRecently` / `recordUse`: the per-individual day limit, in the #1817 actor flag `npcAbilityImmunity` on the caster,
 *   keyed by the foe's scene token uuid (two unlinked tokens of one monster are two individuals) with a world-time expiry.
 * - `endMarksOnCritHit`: the caster's critical Strike ends its `endsOnCritHit` mark on the creature it hit. Called from the
 *   creature-event funnel (`recordCreatureEvent`), which sees every Strike record of an executed action.
 *
 * Imports no combat file; every failure is logged and degrades (never throws into a turn).
 */
import { immunitySourceKey, readActorImmunity, withImmunityEntry } from "./npc-ability-immunity-record.mjs";
import { markEffectsToRemove, MARKED_BY_FLAG, MARK_CASTER_FLAG } from "./npc-marked-target.mjs";
import { marksOf } from "./npc-check-abilities.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "npcAbilityImmunity";
export const DAY_SECONDS = 86400;
export const ENDS_ON_CRIT_FLAG = "endsOnCritHit";

/** The foe's individual key (its scene token uuid, else its actor's), or null when neither is readable. */
const keyOf = (foe) => immunitySourceKey(foe?.actor, foe?.token);

/** Has `actor` (the caster) used ability `slug` on this individual within the day? Fail closed: an unreadable foe counts as used. */
export function usedRecently(actor, foe, slug, now) {
  const key = keyOf(foe);
  if (!key) return true;
  return readActorImmunity(actor, key, slug) > now;
}

/** Records the day's use on the caster's flag (stale entries pruned by the same write). True when written; never throws. */
export async function recordUse(actor, foe, slug, now) {
  try {
    const key = keyOf(foe);
    if (!key || typeof actor?.setFlag !== "function") return false;
    await actor.setFlag(MODULE_ID, FLAG, withImmunityEntry(actor.getFlag?.(MODULE_ID, FLAG), key, slug, now + DAY_SECONDS, now));
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3268: recording the day's use of ${slug} failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * Creates the marks among `outcomes` on the caster. `host.createMark(combatant, item, recipient, target, opts)` is
 * `createNpcMarkEffect`. Returns the card parts (`"marked"` / `"mark FAILED -- apply by hand"`, plus a note when an earlier
 * mark could not be removed).
 */
export async function applyMarkOutcomes({ combatant, item, target, outcomes }, host) {
  const actor = combatant.actor;
  const parts = [];
  const earlier = [...(actor?.itemTypes?.effect ?? [])];
  for (const mark of marksOf(outcomes)) {
    const made = await host.createMark(combatant, item, combatant, target, {
      effectUuid: mark.uuid,
      markSlug: mark.markSlug,
      ...(mark.selection ? { selection: mark.selection } : {}),
      flags: { [MARKED_BY_FLAG]: mark.abilitySlug, [MARK_CASTER_FLAG]: combatant.id, ...(mark.endsOnCritHit ? { [ENDS_ON_CRIT_FLAG]: true } : {}) },
    });
    parts.push(made ? "marked" : "mark FAILED -- apply by hand");
    if (made && mark.replaces) {
      const old = markEffectsToRemove(earlier, mark.abilitySlug, combatant.id).map((e) => e.id).filter(Boolean);
      try {
        if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
      } catch (err) {
        console.error(`${MODULE_ID} | #3268: ending ${item?.name}'s earlier mark failed:`, err?.message ?? err);
        parts.push("the earlier mark was not removed -- remove it by hand");
      }
    }
  }
  return parts;
}

/**
 * Ends the caster's `endsOnCritHit` marks on every creature one of `strikeRecords` (`{ targetId, outcome }`, a combatant
 * id) critically hit. Returns how many marks were removed; 0 on anything unreadable or a failed removal.
 */
export async function endMarksOnCritHit(combat, caster, strikeRecords) {
  try {
    const crits = new Set((strikeRecords ?? []).filter((r) => r?.outcome === "criticalSuccess" && r.targetId != null).map((r) => r.targetId));
    if (!crits.size || !caster?.actor) return 0;
    const tokenUuids = new Set((combat?.combatants ?? []).filter((c) => crits.has(c.id)).map((c) => c.token?.uuid).filter(Boolean));
    const ids = (caster.actor.itemTypes?.effect ?? [])
      .filter((e) => {
        const f = e?.flags?.[MODULE_ID];
        return f?.[ENDS_ON_CRIT_FLAG] === true && f[MARK_CASTER_FLAG] === caster.id && tokenUuids.has(f.markTargetTokenUuid);
      })
      .map((e) => e.id);
    if (!ids.length) return 0;
    await caster.actor.deleteEmbeddedDocuments("Item", ids);
    return ids.length;
  } catch (err) {
    console.error(`${MODULE_ID} | #3268: ending a mark on a critical hit failed:`, err?.message ?? err);
    return 0;
  }
}
