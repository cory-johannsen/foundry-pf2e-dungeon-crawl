/**
 * #983: the pure vocabulary/candidate half of NPC summon abilities. The
 * Foundry-touching entry computation (computeNpcSummonEntries) lives in
 * dungeon-combat.mjs, next to the other computeNpc*Entries; this file only
 * ranks, caps and validates, like agent-candidates.mjs's buildNpcSelf*.
 *
 * Three entry types reach the once-per-turn reasoning call:
 *  - `npcSummon`: summon a creature (or conjure objects). One entry per
 *    legal creature; `slug` is unique per (ability, creature).
 *  - `commandMinion`: spend an action to command a live, not yet commanded
 *    minion (or, when the ability directs all of them, all at once).
 *  - `dismissSummon`: free action to end the summoner's own live summon.
 */

import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082
/** At most this many summon entries go to the reasoning model per turn. */
export const NPC_SUMMON_VOCABULARY_CAP = 10;

// #1097: dismissBeauty -- Dismiss of a lasting aura effect (aura-linked-save.mjs).
// #1611: entanglingRune / escapeRune -- Entangling Rune's Region and Escape from it (trigger-rune.mjs).
// #1663: escapeWeb -- Escape from a Flash Web marker (flash-web.mjs).
// #2044: escapeSwallow -- the swallowed creature's Escape (dungeon-combat.mjs swallowEscapeCandidates, #1421).
// #1743: endTimedSelfState -- the free-action early end of a timed self-state (dungeon-combat.mjs timedSelfStateCandidates).
// #1747: swirlTimedSelfState -- Crimson Shroud's 1-action Interact for its AC bonus.
// #2738: escapeAttach -- the host's Escape from an attached creature (attach-rider.mjs).
// #2968: escapeGrab -- a held creature's Escape from one recorded grabber (escape-grab.mjs).
// #2382: endedByInteract -- an Interact toward an ended-by effect (npc-ended-by-execute.mjs).
// #1104: areaMove -- Hurricane Blast with the direction the AI scored best (area-move.mjs).
export const TYPE_RANK = { npcSummon: 0, commandMinion: 1, dismissSummon: 2, dismissBeauty: 3, areaMove: 4, solidifyMist: 5, escapeMist: 6, entanglingRune: 7, escapeRune: 8, escapeWeb: 9, escapeSwallow: 10, endTimedSelfState: 11, swirlTimedSelfState: 12, endedByInteract: 13, escapeAttach: 14, escapeGrab: 15 };

/**
 * Orders and caps the entries `computeNpcSummonEntries` produced. Summons
 * first (in the order given, which is already by creature level for a summon
 * spell), then commands, then dismissals; capped at NPC_SUMMON_VOCABULARY_CAP.
 */
export function buildNpcSummonVocabulary({ npcSummonEntries = [], turnState = null }) {
  const commanded = new Set(turnState?.commanded ?? []);
  return npcSummonEntries
    .filter((entry) => entry.type !== "commandMinion" || !entry.minionIds?.every((id) => commanded.has(id)))
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (TYPE_RANK[a.entry.type] ?? 9) - (TYPE_RANK[b.entry.type] ?? 9) || a.index - b.index)
    .slice(0, vocabularyCap(NPC_SUMMON_VOCABULARY_CAP))
    .map(({ entry }) => ({
      ...entry,
      ...(entry.type === "commandMinion"
        ? { minionIds: (entry.minionIds ?? []).filter((id) => !commanded.has(id)) }
        : {}),
    }));
}

function candidateIdOf(entry) {
  if (entry.type === "npcSummon") return `npcSummon:${entry.itemId}${entry.creatureRef ? `:${entry.creatureRef.id}` : ""}`;
  if (entry.type === "commandMinion") return `commandMinion:${entry.itemId ?? "all"}:${entry.minionIds.join(",")}`;
  if (entry.type === "dismissBeauty") return `dismissBeauty:${(entry.effectIds ?? []).join(",")}`;
  if (entry.type === "areaMove" || entry.type === "solidifyMist" || entry.type === "entanglingRune") return `${entry.type}:${entry.itemId}`;
  if (entry.type === "escapeMist") return "escapeMist";
  if (entry.type === "escapeRune") return "escapeRune";
  if (entry.type === "escapeWeb") return "escapeWeb";
  if (entry.type === "escapeSwallow") return "escapeSwallow";
  if (entry.type === "escapeAttach") return `escapeAttach:${entry.attackerId ?? entry.slug}`; // #2738
  if (entry.type === "escapeGrab") return `escapeGrab:${entry.grabberId ?? entry.slug}`; // #2968
  if (entry.type === "endTimedSelfState") return `endTimedSelfState:${entry.effectId}`;
  if (entry.type === "swirlTimedSelfState") return `swirlTimedSelfState:${entry.effectId}`;
  if (entry.type === "endedByInteract") return `endedByInteract:${entry.effectId}:${entry.holderId}`; // #2382
  return `dismissSummon:${entry.itemId}`;
}

/**
 * Validates the once-per-turn picks against the vocabulary rebuilt for THIS
 * decision (literal membership on type + slug; an `itemId` the model
 * volunteers must agree), so a minion slain or already commanded since the
 * picks were made simply no longer appears. One candidate per matching entry.
 */
export function buildNpcSummonCandidates({ npcSummonVocabulary = [], picks = null }) {
  if (!picks) return [];
  const candidates = [];
  const seen = new Set();
  for (const pick of picks) {
    if (!pick || typeof pick !== "object" || !(pick.type in TYPE_RANK)) continue;
    for (const match of npcSummonVocabulary.filter((v) => v.type === pick.type && v.slug === pick.slug)) {
      if (pick.itemId !== undefined && match.itemId != null && pick.itemId !== match.itemId) continue;
      if (match.type === "commandMinion" && !match.minionIds?.length) continue;
      const id = candidateIdOf(match);
      if (seen.has(id)) continue;
      seen.add(id);
      const label = `${match.name}: ${match.summary}`;
      candidates.push({
        ...match,
        targetId: null,
        id,
        summary: pick.rationale ? `${label} — ${pick.rationale}` : label,
      });
    }
  }
  return candidates;
}
