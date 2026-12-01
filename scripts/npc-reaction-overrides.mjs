/**
 * #961: a reviewed, hand-written table for reactions the grammar in
 * npc-reaction-triggers.mjs misses (#935/#947's override-table posture). An
 * entry applies only when its `verifiedAgainstSubstring` is literally present
 * in the item's plain-text description, so a creature's variant wording is
 * never silently given the wrong descriptor; the entry then REPLACES the
 * parser's result.
 *
 * `executable: false` entries describe a reaction the module recognizes but
 * has no executor for yet (kept so the audit counts it and the descriptor is
 * ready when its executor lands).
 */
import { stripHtml } from "./npc-reaction-text.mjs";

const NO_RIDER = { penalty: null, onHitRetroactivePenalty: null };

export const NPC_REACTION_OVERRIDES = new Map([
  // Warg (Bestiary 1): the item is one prose sentence with no Trigger/Effect
  // blocks -- "When a creature within the reach of the warg's bite attacks one
  // of its allies, the warg can spend its reaction to make a jaws Strike
  // against that creature." Reviewed against pf2e 8.5.0 bestiary-1.
  [
    "avenging bite",
    {
      verifiedAgainstSubstring: "attacks one of its allies, the warg can spend its reaction to make a jaws Strike against that creature",
      trigger: { kind: "allyAttacked", params: { limb: "jaws", rangeFeet: null } },
      effect: { shape: "counterStrike", params: { limb: "jaws", ...NO_RIDER } },
    },
  ],
  // Trip Up (gimmerling / Werendegar): a save whose failure degrees mix a
  // flat damage amount WITH a condition, which neither #915's no-damage save
  // parser nor the base counterStrike shape covers (Investigation finding 1).
  // Its trigger is also compound (a critically failed melee attack OR moving
  // into an aura). Recognized but not executable: no saveEffectWithDamage
  // executor or crit-fail/aura emitter exists yet.
  [
    "trip up",
    {
      executable: false,
      verifiedAgainstSubstring: "must attempt a",
      trigger: { kind: "attackedInReach", params: { limb: null, melee: true, targetsReactor: true, rangeFeet: null, critFailOrAura: true } },
      effect: { shape: "saveEffectWithDamage", params: { save: "reflex", degrees: "see item text" } },
    },
  ],
]);

/** The override for `item`, or null. */
export function findReactionOverride(item) {
  const key = String(item?.name ?? "").trim().toLowerCase();
  const entry = NPC_REACTION_OVERRIDES.get(key);
  if (!entry) return null;
  const text = stripHtml(item?.system?.description?.value);
  if (!text.includes(entry.verifiedAgainstSubstring)) return null;
  return entry;
}
