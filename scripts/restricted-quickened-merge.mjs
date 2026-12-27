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
  // #3972: an entry that is already a merge (carries `permits`) contributes each of its permits, so merging again never nests them.
  const permits = list.flatMap((s) => (Array.isArray(s.permits) && s.permits.length
    ? s.permits.map((p) => ({ ...p, restrictTo: [...(p.restrictTo ?? [])] }))
    : [{
        restrictTo: [...(s.restrictTo ?? [])],
        ...(Array.isArray(s.restrictToActions) && s.restrictToActions.length ? { restrictToActions: [...s.restrictToActions] } : {}),
      }]));
  return [{ count: 1, permits, expiresAt: { ...list[0].expiresAt } }];
}

/**
 * #3972: an extra action granted MID-TURN (a Strike followed by a self buff: `executeStrikePlusSelfBuff`) joins the same one extra action the
 * turn's seeding made. RAW (Quickened): an actor is quickened once; from several sources it has ONE extra action, usable for any single action
 * allowed by any of the effects that made it quickened. `turnState.extraGranted` is stamped by the first grant of a turn (the seeding or this
 * function), so a seeded extra action that was already SPENT still counts: a later source adds nothing (`"already"`). With a live entry the
 * new one merges into it (`"merged"`: one entry, a permit per source); with none and no earlier grant the entry is added (`"added"`).
 * Pure; returns `{ turnState, result }`, the state unchanged for `"already"`. `entry` is `{ count: 1, restrictTo, expiresAt }`.
 */
export function grantExtraAction(turnState, entry) {
  const all = Array.isArray(turnState?.extraActions) ? turnState.extraActions : [];
  const live = all.filter((e) => e && e.count > 0);
  if (live.length) {
    const rest = all.filter((e) => !(e && e.count > 0));
    return { turnState: { ...turnState, extraGranted: true, extraActions: [...rest, ...mergeExtraActionSeeds([...live, entry])] }, result: "merged" };
  }
  if (turnState?.extraGranted === true) return { turnState, result: "already" };
  return { turnState: { ...turnState, extraGranted: true, extraActions: [...all, entry] }, result: "added" };
}

/**
 * #3972: the whole "Strike, then gain a restricted extra action" buff step of `executeStrikePlusSelfBuff` (dungeon-combat.mjs calls this one
 * function). Reads and stores the turn state through `deps` (`getAgentTurnState(combat, id)`, `setAgentTurnState(combat, id, state)`), grants
 * through `grantExtraAction` (one extra action for any mix of sources) and returns the result text. A real `quickened` CONDITION no longer
 * refuses it: the AI turn loop does not model that condition's own extra action, so granting this restricted one never makes two; RAW the
 * actor gets one extra action usable for any single action either source allows, and this is the part the module models.
 */
export async function grantStrikeBuffExtraAction(combat, combatant, buff, deps) {
  const only = (buff?.restrictTo ?? []).join(" and ");
  const turnState = deps.getAgentTurnState(combat, combatant.id);
  const entry = { count: 1, restrictTo: [...(buff?.restrictTo ?? [])], expiresAt: { round: combat.round ?? 0, turn: combat.turn ?? 0 } };
  const { turnState: next, result } = grantExtraAction(turnState, entry);
  if (result === "already") return "already quickened (one extra action per turn)";
  await deps.setAgentTurnState(combat, combatant.id, next);
  return result === "merged" ? `its extra action may also be used for ${only} (one extra action in all)` : `gains an extra action for ${only} only`;
}
