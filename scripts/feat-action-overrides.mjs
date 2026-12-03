/**
 * #947: a reviewed table of complete, hand-written descriptors for real
 * targeted feats/actions the grammar in feat-action-shapes.mjs misses or
 * misreads (the same role #935's npc-ability-overrides.mjs plays for NPC
 * abilities). An entry replaces the parser's result for that item; each one
 * must name the real item (slug) and be pinned by a fixture test against
 * that item's own compendium text.
 *
 * #1118: an entry is `{ shape: "sequence", params, verifiedText }` -- an
 * ordered list of steps from the closed set in feat-action-sequences.mjs.
 * `params` is validated (validateSequence) when looked up: an entry that
 * fails is rejected with its slug in a warning and never offered.
 *
 * It starts EMPTY. The pf2e 8.5.0 first-slice population
 * (tests/fixtures/targeted-feat-action-audit.json) has no feat whose text is
 * fully modeled by an executor this module has but which the grammar
 * misreads: every feat the grammar rejects needs execution machinery this
 * slice doesn't build (forced movement, item damage, Recall Knowledge,
 * counteracting, a chosen body part, a flying state, ...), and an override
 * without an executor able to act on it would be a descriptor nothing can
 * run. #1118 builds the `sequence` machinery; real entries need the owner's
 * approval of the audit-ranked list (see the #1118 issue) before they land.
 */
import { validateSequence } from "./feat-action-sequences.mjs";

export const FEAT_ACTION_OVERRIDES = new Map();

/** Entries already warned about, so a rejected entry logs once. */
const warned = new WeakSet();

/** The override descriptor for `item` (by its slug), or null. A `sequence`
 * entry whose params fail validation is rejected (warned once, never
 * offered). */
export function findFeatActionOverride(item, table = FEAT_ACTION_OVERRIDES) {
  if (!item?.slug) return null;
  const entry = table.get(item.slug);
  if (!entry) return null;
  if (entry.shape === "sequence") {
    const valid = validateSequence(entry.params, { slug: item.slug });
    if (!valid.ok) {
      if (!warned.has(entry)) {
        warned.add(entry);
        console.warn(`#1118: rejecting the feat override ${valid.error}`);
      }
      return null;
    }
  }
  return entry;
}
