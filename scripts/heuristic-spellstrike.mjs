// #2801: the heuristic fallback's Spellstrike. armAgentTimeout falls back to playHeuristicTurn when the agent service is
// down or slow; that turn only ever made a plain Strike, so a Magus with a prepared spell never Spellstruck. This plays the
// best OFFERED plain Spellstrike (and nothing else: no feat or ability fallback), through the same path the AI uses:
// the feat vocabulary computeSpellstrikeVocabularyEntries builds (already filtered for a spent charge, no slot, wrong
// weapon, out of reach, a finisher used, the action budget), a pick, the feat candidate, and applyAgentDecision's own
// execution (executeSpellstrike, MAP, the card record). No second builder or executor lives here. This module never
// imports dungeon-combat.mjs: the call site passes the combat functions in.

const SPELLSTRIKE_COST = 2;

/**
 * The best of the OFFERED plain Spellstrike vocabulary entries, or null. The builder offers nothing that would be refused,
 * so this only ranks (deterministic): the highest spell rank first (the builder's own order is rank-descending, then spell
 * slug), then the entry that targets `preferTargetId` (the foe the plain Strike would have hit), then the builder's list
 * order. Only `baseSlug === "spellstrike"` entries count: Spell Swipe, Lunging etc. are feats, which the owner excluded.
 */
export function bestSpellstrikeEntry(vocabulary, { budget = 3, preferTargetId = null } = {}) {
  const offered = (vocabulary ?? [])
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry?.type === "feat" && entry.kind === "spellstrike" && entry.baseSlug === "spellstrike" && entry.targetId && Number(entry.cost) <= budget);
  offered.sort((a, b) =>
    (Number(b.entry.spellRank) || 0) - (Number(a.entry.spellRank) || 0) ||
    (b.entry.targetId === preferTargetId ? 1 : 0) - (a.entry.targetId === preferTargetId ? 1 : 0) ||
    a.index - b.index);
  return offered[0]?.entry ?? null;
}

/**
 * Plays one Spellstrike for `combatant` if the builder offers one within `actionsLeft` (the heuristic's own remaining
 * actions: a Spellstrike is 2). Returns true when it was performed (the actions spent, or the turn already advanced), false
 * when none was offered, the executor did not perform it, or anything failed: the caller then makes its plain Strike, once.
 * `deps` are dungeon-combat's getPendingAgentTurn, applyAgentDecision, getAgentTurnState and setAgentTurnState.
 */
export async function playHeuristicSpellstrike(combat, combatant, { actionsLeft, preferTargetId = null }, deps) {
  try {
    const { getPendingAgentTurn, applyAgentDecision, getAgentTurnState, setAgentTurnState } = deps;
    const feats = [...(combatant.actor?.itemTypes?.feat ?? []), ...(combatant.actor?.itemTypes?.action ?? [])];
    if (combatant.actor?.type !== "character" || !feats.some((i) => i?.slug === "spellstrike")) return false; // not a Magus: untouched
    if (actionsLeft < SPELLSTRIKE_COST) return false;
    const state = getAgentTurnState(combat, combatant.id);
    if (!state) return false;
    // The heuristic counts its own actions (seek, move) without writing them; bring the turn state to that budget so the
    // builder offers by the remaining actions and applyAgentDecision charges consistently.
    const before = Math.min(state.actionsRemaining, actionsLeft);
    if (before < SPELLSTRIKE_COST) return false;
    await setAgentTurnState(combat, combatant.id, { ...state, actionsRemaining: before });
    const pending = await getPendingAgentTurn(combat);
    const entry = bestSpellstrikeEntry(pending?.featVocabulary, { budget: before, preferTargetId });
    if (!entry) return false;
    // The pick the agent service would have made: it turns the vocabulary entry into a feat candidate.
    await setAgentTurnState(combat, combatant.id, {
      ...getAgentTurnState(combat, combatant.id),
      maneuverPicks: [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "Heuristic fallback: the agent service did not answer" }],
    });
    const next = await getPendingAgentTurn(combat);
    const candidate = next?.candidates?.find((c) =>
      c.type === "feat" && c.kind === "spellstrike" && c.slug === entry.baseSlug && c.targetId === entry.targetId &&
      c.weaponSlug === entry.weaponSlug && c.spellId === entry.spellId && c.spellRank === entry.spellRank);
    if (!candidate) return false;
    await applyAgentDecision(combat, combatant.id, candidate.id, "Heuristic fallback: the agent service did not answer", {
      source: "fallback",
      meta: { provider: "heuristic" },
    });
    // Performed: the Spellstrike's actions were charged (or the turn already advanced). A refused Spellstrike
    // (skipUnperformedFeat) spends nothing and drops the pick.
    if (combat.combatant?.id !== combatant.id) return true;
    return (getAgentTurnState(combat, combatant.id)?.actionsRemaining ?? before) < before;
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #2801: the heuristic Spellstrike failed:", err?.message ?? err);
    return false;
  }
}
