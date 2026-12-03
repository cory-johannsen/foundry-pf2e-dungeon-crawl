/**
 * #1031: reviewed overrides for character reaction feats the shared
 * Trigger/Effect grammar (npc-reaction-triggers.mjs) cannot read, plus the
 * archetype allowlist. Same posture as npc-reaction-overrides.mjs: an entry
 * applies only when its `verifiedAgainstSubstring` is literally present in
 * the item's plain-text description, so a variant wording is never silently
 * given the wrong descriptor.
 *
 * `executable: false` entries are recognized (the audit counts them) but never
 * offered.
 */
import { stripHtml } from "./npc-reaction-text.mjs";

/** Archetype feat slugs whose reaction has been reviewed (#1031). Add a slug
 * only with a fixture test; archetype feats are never parsed wholesale. */
export const ARCHETYPE_REACTION_ALLOWLIST = new Set();

export const CHARACTER_REACTION_OVERRIDES = new Map([
  // Leshy Superstition (pf2e 8.5.0 feats/ancestry/leshy): "You attempt a saving
  // throw against a spell or magical effect, but haven't rolled yet." -> "+1
  // circumstance bonus to your saving throw against the triggering effect".
  // The module sees the save only after it is rolled, so the bonus is applied
  // retroactively (as Nimble Dodge's AC bonus is).
  [
    "leshy superstition",
    {
      verifiedAgainstSubstring: "granting you a +1 circumstance bonus to your saving throw against the triggering effect",
      trigger: { kind: "saveVsSpell", params: {} },
      effect: { shape: "saveBonus", params: { bonus: 1, type: "circumstance" } },
    },
  ],
  // Furious Vengeance (barbarian 16; pf2e 8.5.0 feats/class/barbarian): the
  // character text has no Effect label and opens with a flavor sentence, so
  // the shared grammar cannot read it. "An enemy within your melee reach
  // critically hits you with a melee Strike" -> "Make a melee Strike against
  // the triggering enemy". The `rage` trait (raging only) is enforced by
  // buildCharacterDerivedReactionDefs.
  [
    "furious vengeance",
    {
      verifiedAgainstSubstring: "An enemy within your melee reach critically hits you with a melee Strike. Your enemy's blow fuels your rage and provokes your immediate retaliation. Make a melee Strike against the triggering enemy.",
      trigger: { kind: "reactorHit", params: { crit: true, melee: true, seen: false } },
      effect: { shape: "counterStrike", params: { limb: null, penalty: null, onHitRetroactivePenalty: null } },
    },
  ],
  // Call on Ancient Blood (dwarf; the pack holds it as an `action`, granted
  // by Dwarven Heritage feats): "+1 circumstance bonus to saving throws on the
  // triggering save and other saves against magical effects until the end of
  // this turn" -- the lasting part has no tracked state, so it is recognized
  // but not executable.
  [
    "call on ancient blood",
    {
      executable: false,
      verifiedAgainstSubstring: "You gain a +1 circumstance bonus to saving throws on the triggering save and other saves against magical effects until the end of this turn",
      trigger: { kind: "saveVsSpell", params: {} },
      effect: { shape: "saveBonus", params: { bonus: 1, type: "circumstance", untilEndOfTurn: true } },
    },
  ],
]);

/** The override for `item`, or null. */
export function findCharacterReactionOverride(item) {
  const key = String(item?.name ?? "").trim().toLowerCase();
  const entry = CHARACTER_REACTION_OVERRIDES.get(key);
  if (!entry) return null;
  const text = stripHtml(item?.system?.description?.value);
  if (!text.includes(entry.verifiedAgainstSubstring)) return null;
  return entry;
}
