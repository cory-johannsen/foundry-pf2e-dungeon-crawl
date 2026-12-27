// #2960: several restricted Quickened sources are ONE extra action. Pure leaf: imports nothing, never dungeon-combat.mjs (#2388).
// RAW (pf2e Quickened condition): "If you become quickened from multiple sources, you can use the extra action you've been granted for
// any single action allowed by any of the effects that made you quickened." So a turn's seeds merge into one entry whose `permits` list
// holds each source's own restriction; the extra action may be spent when ANY ONE source's own check admits the action.
// `permits` is a per-source list, never a union of the fields: a source's `restrictTo` (kind) and `restrictToActions` (names) are an AND
// within that source, and a union would admit a Strike named by one source through another source's kind list.

/** One source's own check: its `restrictToActions` names the candidate AND its `restrictTo` includes the candidate's kind. A source with
 * neither field admits any candidate. `source` is `{ restrictTo?, restrictToActions? }` (a plain extra-action entry has the same two fields). */
export function permitsCandidate(source, candidate) {
  if (!source || !candidate) return false;
  if (Array.isArray(source.restrictToActions) && source.restrictToActions.length && !source.restrictToActions.includes(candidate.name)) return false;
  if (!Array.isArray(source.restrictTo) || !source.restrictTo.length) return true;
  const kind = candidate.type === "npcMove" && candidate.kind === "strike" ? "strike" : candidate.type;
  return source.restrictTo.includes(kind);
}

/**
 * The seeds of one turn as the extra-action entries to store: none gives `[]`, one is returned unchanged (byte-identical to the
 * pre-merge entry, no `permits`), two or more become ONE entry `{ count: 1, permits: [{ restrictTo, restrictToActions? }...], expiresAt }`
 * (the first seed's `expiresAt`: every seed of a turn carries the same one).
 */
export function mergeExtraActionSeeds(seeds) {
  const list = (Array.isArray(seeds) ? seeds : []).filter(Boolean);
  if (list.length <= 1) return list;
  return [{
    count: 1,
    permits: list.map((s) => ({
      restrictTo: [...(s.restrictTo ?? [])],
      ...(Array.isArray(s.restrictToActions) && s.restrictToActions.length ? { restrictToActions: [...s.restrictToActions] } : {}),
    })),
    expiresAt: { ...list[0].expiresAt },
  }];
}
