/**
 * #4483: the placements the production builders compute for the area spell a `castArea` / `castAreaTier` candidate names, rebuilt now from the live board (the same foes, allies, centres
 * and radius as `buildPendingAgentTurn`'s `readyAreaSpells` / `readyTierScalingAreaSpells` blocks), or null when the spell, its entry or its tier is gone. Read by the scratch burst centre
 * option (scratch-burst-centers.mjs, through module.mjs) only; it calls the same helpers the builder does (`areaSpellCenters`, `computeAreaPlacements`) and leaves `combat-agent-turn.mjs` as it was.
 * Imported by module.mjs only, never dungeon-combat.mjs (#2388).
 */
import { combatantAllies } from "./combat-primitives.mjs";
import { resolveAreaSpellTiers, computeAreaPlacements } from "./combat-leaves.mjs";
import { areaSpellCenters, combatantTargets } from "./combat-leaves-4.mjs";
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
