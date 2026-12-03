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
 * #947: it starts EMPTY. The pf2e 8.5.0 first-slice population
 * (tests/fixtures/targeted-feat-action-audit.json) has no feat whose text is
 * fully modeled by an executor this module has but which the grammar
 * misreads: every feat the grammar rejects needs execution machinery this
 * slice doesn't build (forced movement, item damage, Recall Knowledge,
 * counteracting, a chosen body part, a flying state, ...), and an override
 * without an executor able to act on it would be a descriptor nothing can
 * run. #1118 builds the `sequence` machinery; real entries need the owner's
 * approval of the audit-ranked list (see the #1118 issue) before they land.
 */
import { renderPlain } from "./npc-self-parse.mjs";
import { validateSequence } from "./feat-action-sequences.mjs";

/**
 * slug -> `{ shape: "sequence", params, verifiedText: string[], reviewer }`.
 * `verifiedText` pins the entry to the item's own compendium text (as
 * npc-ability-overrides.mjs does): every string must still occur in the item's
 * plain text (links rendered as their labels, whitespace collapsed) or the
 * entry is disabled and the parser's result applies. `reviewer` names who
 * read the item against the entry.
 */
export const FEAT_ACTION_OVERRIDES = new Map();

/** The ratchet (#1118): the table never shrinks below this without the
 * golden file tests/fixtures/feat-action-override-audit.json changing with it.
 * Raise it when entries are added. */
export const MIN_OVERRIDE_ENTRIES = 0;

/** Entries already warned about, so a rejected or drifted entry logs once. */
const warned = new WeakMap();

function warnOnce(entry, key, message) {
  const seen = warned.get(entry) ?? new Set();
  if (seen.has(key)) return;
  seen.add(key);
  warned.set(entry, seen);
  console.warn(message);
}

const normalize = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** The override descriptor for `item` (by its slug), or null. A `sequence`
 * entry is rejected (warned once, never offered) when its params fail
 * validation or it has no pinned `verifiedText`, and disabled -- the parser's
 * result applies -- when the item's text no longer contains every pinned
 * string. */
export function findFeatActionOverride(item, table = FEAT_ACTION_OVERRIDES) {
  if (!item?.slug) return null;
  const entry = table.get(item.slug);
  if (!entry) return null;
  if (entry.shape === "sequence") {
    const valid = validateSequence(entry.params, { slug: item.slug });
    if (!valid.ok) {
      warnOnce(entry, "invalid", `#1118: rejecting the feat override ${valid.error}`);
      return null;
    }
  }
  const pins = entry.verifiedText;
  if (!Array.isArray(pins) || !pins.length || pins.some((t) => typeof t !== "string" || !normalize(t))) {
    warnOnce(entry, "unpinned", `#1118: rejecting the feat override ${item.slug}: it has no verifiedText pinning it to the item's compendium text`);
    return null;
  }
  const text = normalize(renderPlain(item.system?.description?.value ?? ""));
  const missing = pins.find((t) => !text.includes(normalize(t)));
  if (missing !== undefined) {
    warnOnce(entry, "drift", `#1118: the feat override ${item.slug} is disabled: the item's text drifted from its verifiedText (${JSON.stringify(normalize(missing).slice(0, 60))})`);
    return null;
  }
  return entry;
}

/** The golden-file rows for the table (tests/fixtures/feat-action-override-audit.json),
 * sorted by slug so a change to the table shows in a PR diff. */
export function overrideAuditRows(table = FEAT_ACTION_OVERRIDES) {
  const hasApproximate = (params) =>
    params.steps.some(
      (st) =>
        st.approximate !== undefined ||
        st.onCriticalFailure?.approximate !== undefined ||
        Object.values(st.degrees ?? {}).some((block) => block?.approximate !== undefined),
    );
  return [...table.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, entry]) => ({
      slug,
      shape: entry.shape,
      steps: entry.params.steps.map((st) => st.kind),
      spendMythic: entry.params.spend?.mythic ?? 0,
      dc: entry.params.dc ?? null,
      requires: (entry.params.requires ?? []).map((p) => p.type),
      approximate: hasApproximate(entry.params),
      reviewer: entry.reviewer ?? null,
      verifiedTextCount: (entry.verifiedText ?? []).length,
    }));
}
