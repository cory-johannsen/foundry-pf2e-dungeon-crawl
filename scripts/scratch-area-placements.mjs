/**
 * #4483: the placements the production builders compute for the area spell a `castArea` / `castAreaTier` candidate names, rebuilt now from the live board (the same foes, allies, centres
 * and radius as `buildPendingAgentTurn`'s `readyAreaSpells` / `readyTierScalingAreaSpells` blocks), or null when the spell, its entry or its tier is gone. Read by the scratch burst centre
 * option (scratch-burst-centers.mjs, through module.mjs) only; it calls the same helpers the builder does (`areaSpellCenters`, `computeAreaPlacements`) and leaves `combat-agent-turn.mjs` as it was.
 * Imported by module.mjs only, never dungeon-combat.mjs (#2388).
 */
import { combatantAllies, isAirborne } from "./combat-primitives.mjs";
import { resolveAreaSpellTiers, computeAreaPlacements } from "./combat-leaves.mjs";
import { areaSpellCenters, combatantTargets, npcBurstCenters } from "./combat-leaves-4.mjs";
import { computeReadyNpcAbilities } from "./combat-leaves-3.mjs";
import { npcAbilityRangeSquares } from "./agent-candidates.mjs";
import { filterDuelOpponents } from "./fated-duel-guards.mjs";

/** The centres an area spell is cast at: the caster for an emanation, else one per foe in range. */
export function areaCentersOf(combat, combatant, spell, rawOpponents, gridDistanceFt, gridSize) {
  return spell.system.area.type === "emanation"
    ? [{ centerType: "self", centerId: null, originToken: combatant.token }]
    : areaSpellCenters(combat, combatant, spell, rawOpponents, gridDistanceFt, gridSize);
}

export async function areaSpellPlacementsForCandidate(combat, combatant, candidate) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const rawOpponents = filterDuelOpponents(combat, combatant, combatantTargets(combat, combatant));
  const rawAllies = combatantAllies(combat, combatant);
  for (const entry of combatant.actor?.spellcasting?.contents ?? []) {
    if (entry.id !== candidate.entryId) continue;
    const spell = (entry.spells?.contents ?? []).find((sp) => sp.id === candidate.spellId);
    if (!spell) continue;
    const radiusFeet = candidate.type === "castAreaTier"
      ? Object.values(resolveAreaSpellTiers(spell) ?? {}).find((t) => t.cost === candidate.cost)?.radiusFeet
      : spell.system.area?.value ?? 0;
    if (radiusFeet === undefined || radiusFeet === null) return null;
    const centers = areaCentersOf(combat, combatant, spell, rawOpponents, gridDistanceFt, gridSize);
    return (await computeAreaPlacements(combat, centers, rawOpponents, rawAllies, radiusFeet)) ?? [];
  }
  return null;
}

/**
 * #4521: the placements of the BURST entry of a "choice of" ability (Zoaem's Behold!), rebuilt now from the live board: the ready entry for `candidate.itemId` with `shapeKey: "alternate"` (so the
 * same item, recharge, frequency and immunity gates as the offer), one centre per foe in its stated range (`npcBurstCenters`, as the vocabulary's own burst branch), and `computeAreaPlacements` for its
 * radius. A creature the entry's immunity list names is dropped from `affected`/`affectedAllies`, as `buildNpcAbilityVocabulary` does. Null when the item or its alternate entry is no longer ready.
 */
export async function npcAbilityBurstPlacements(combat, combatant, candidate) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const rawOpponents = filterDuelOpponents(combat, combatant, combatantTargets(combat, combatant));
  const rawAllies = combatantAllies(combat, combatant);
  const ready = computeReadyNpcAbilities(combat, combatant, [...rawOpponents, ...rawAllies]).readyAreaAbilities
    .find((a) => a.itemId === candidate?.itemId && a.shapeKey === "alternate" && a.areaType === "burst" && a.rangeFeet);
  if (!ready) return null;
  const opponents = ready.groundOnly ? rawOpponents.filter((o) => !isAirborne(o.token)) : rawOpponents;
  const allies = ready.groundOnly ? rawAllies.filter((o) => !isAirborne(o.token)) : rawAllies;
  const centers = npcBurstCenters(combat, combatant, opponents, npcAbilityRangeSquares(ready.rangeFeet), gridSize);
  const placements = (await computeAreaPlacements(combat, centers, opponents, allies, ready.distanceFeet)) ?? [];
  const immune = new Set(ready.immuneIds ?? []);
  return placements.map((p) => ({
    ...p,
    affected: p.affected.filter((o) => !immune.has(o.id)),
    affectedAllies: ready.affectsAllies ? (p.affectedAllies ?? []).filter((o) => !immune.has(o.id)) : [],
  }));
}
