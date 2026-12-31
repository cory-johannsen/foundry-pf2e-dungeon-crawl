/**
 * #4483: the legal centres of a burst candidate, for `runCandidate(..., { centerId })` (scratch-run-candidate.mjs). `burstCenters(combat, combatant, picked)` returns null when the
 * candidate has no foe centre to choose (an emanation, a cone, any other kind of candidate), else `{ legal }`: one entry per foe the production placements can centre the burst on, each with
 * its `{ id, name }`, the `patch` that candidate takes to be centred there (what the executor reads: scratch-burst-center.mjs applies it) and `alliesCaught`.
 *
 * The placements come from the production code through injected readers (`deps.basicBurstPlacements`, `deps.areaPlacements`: module.mjs passes `burstPlacementsFor` and
 * `areaSpellPlacementsForCandidate`), so this file imports only `areaPatchOf` (agent-candidates.mjs): it never imports the combat core. Imported by module.mjs only (never dungeon-combat.mjs, #2388).
 */
import { areaPatchOf } from "./agent-candidates.mjs";

const BASIC_BURST = "basicBurst";
const nameOf = (c, id) => c?.name ?? id;

/** One entry per centre foe: when a foe is the centre of several placements (a troop's segments), the one catching the most foes wins. */
function bestPerCenter(placements) {
  const best = new Map();
  for (const p of placements ?? []) {
    if (p?.centerType !== "opponent" || typeof p.centerId !== "string") continue;
    const had = best.get(p.centerId);
    if (!had || (p.affected?.length ?? 0) > (had.affected?.length ?? 0)) best.set(p.centerId, p);
  }
  return [...best.values()];
}

/** `deps` = { basicBurstPlacements, areaPlacements, npcBurstPlacements (#4521) }, each (combat, combatant, picked) -> placements | null. */
export function createBurstCenterProvider(deps = {}) {
  return {
    async burstCenters(combat, combatant, picked) {
      let placements = null;
      let patchOf;
      if (picked?.family === BASIC_BURST) {
        if (!deps.basicBurstPlacements) return null;
        placements = await deps.basicBurstPlacements(combat, combatant, picked);
        patchOf = (p) => ({ targetId: p.centerId, centerType: p.centerType, centerId: p.centerId, affectedIds: (p.affected ?? []).map((o) => o.id) });
      } else if ((picked?.type === "castArea" || picked?.type === "castAreaTier") && picked.centerType === "opponent") {
        if (!deps.areaPlacements) return null;
        placements = await deps.areaPlacements(combat, combatant, picked);
        patchOf = (p) => ({ centerTokenId: undefined, ...areaPatchOf(p) }); // a stale token id of the old centre never survives
      } else if (picked?.type === "npcAbility" && picked.shapeKey === "alternate" && picked.centerType === "opponent") {
        // #4521: the burst entry of a "choice of" ability (Behold!): the same area patch; the candidate keeps its null target, and the old centre's #4242 note never survives
        if (!deps.npcBurstPlacements) return null;
        placements = await deps.npcBurstPlacements(combat, combatant, picked);
        patchOf = (p) => ({ centerTokenId: undefined, placementNote: undefined, ...areaPatchOf(p) });
      } else {
        return null;
      }
      if (!Array.isArray(placements)) return null;
      const byId = new Map((combat?.combatants?.contents ?? Array.from(combat?.combatants ?? [])).map((c) => [c.id, c]));
      return {
        legal: bestPerCenter(placements)
          .filter((p) => !byId.get(p.centerId)?.isDefeated)
          .map((p) => ({
            id: p.centerId,
            name: nameOf(byId.get(p.centerId), p.centerId),
            patch: patchOf(p),
            affectedIds: (p.affected ?? []).map((o) => o.id),
            alliesCaught: (p.affectedAllies ?? []).map((o) => ({ id: o.id, name: o.name ?? o.id })),
          })),
      };
    },
  };
}
