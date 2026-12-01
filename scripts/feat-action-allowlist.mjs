/**
 * #998: the reviewed allowlist of archetype/mythic feats that #947's
 * `parseTargetedFeat` also offers (those carry the `archetype`/`mythic`
 * trait, not one of FEAT_ACTION_CLASS_SET's class traits). Shapes only: a
 * slug here must classify `parses` in tests/fixtures/archetype-mythic-feat-audit.json
 * (tools/audit-archetype-feats.mjs), enforced by tests/feat-action-allowlist.test.mjs.
 * Feats needing a bespoke override are #1118; Mythic-Point-spending feats
 * are #1117.
 */
export const ARCHETYPE_MYTHIC_ALLOWLIST = new Set([]);

/**
 * #999: the reviewed allowlist for kineticist impulses, caster-class feats
 * (cleric/wizard/sorcerer/druid/witch/oracle/inventor/psychic) and
 * ancestry/skill/general feats, partitioned by audit group. A slug must
 * classify `parses` in its OWN group's fixture
 * (tests/fixtures/{kineticist,caster,ancestry-skill}-feat-audit.json,
 * tools/audit-archetype-feats.mjs), enforced by tests/feat-action-allowlist.test.mjs.
 * Empty today: the audit found no feat in these groups that parses through
 * #947's shapes (the same outcome #998 had). Spellshape feats and
 * kinetic-aura/gate impulses stay out until #1120.
 */
export const FEAT_ALLOWLIST = {
  kineticist: new Set([]),
  caster: new Set([]),
  ancestrySkill: new Set([]),
  // #997: magus and gunslinger feats. Empty: all 88 audited feats fail the shapes
  // (Spellstrike/firearm state is not modeled; follow-up machinery is a new ticket).
  magusGunslinger: new Set([]),
};

/** True when a slug is in any FEAT_ALLOWLIST group. */
export function isInFeatAllowlist(slug) {
  return Object.values(FEAT_ALLOWLIST).some((set) => set.has(slug));
}

/** True when a feat's text spends Mythic Points ("Spend a Mythic Point",
 * "Spend 1 Mythic Point", ...). Matches the text, not the `mythic` trait --
 * a mythic feat that spends none stays eligible. */
export function spendsMythicPoints(description) {
  return /\bmythic points?\b/i.test(String(description ?? "").replace(/<[^>]*>/g, " "));
}
