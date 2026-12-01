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

/** True when a feat's text spends Mythic Points ("Spend a Mythic Point",
 * "Spend 1 Mythic Point", ...). Matches the text, not the `mythic` trait --
 * a mythic feat that spends none stays eligible. */
export function spendsMythicPoints(description) {
  return /\bmythic points?\b/i.test(String(description ?? "").replace(/<[^>]*>/g, " "));
}
