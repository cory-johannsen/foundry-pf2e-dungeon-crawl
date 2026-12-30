/**
 * #2965: the adapter that feeds the controlled-creature turn code (controlled-creature.mjs, a leaf) the module's own movement
 * facts: a thrall's Stride candidates are posture-based (no destination at candidate time), so each one is planned with the same
 * walk planner the executor uses (`planPostureWalk`) and the destination is checked against the terrain kinds the module already
 * treats as hazards (`SCUTTLE_HAZARD_KINDS`: uneven, lava, chasm, water). A route the planner cannot make has no destination and the
 * candidate stays (the executor's own routing, which treats lava/chasm/water as impassable on land, applies). Imports no
 * dungeon-combat code; dungeon-combat.mjs calls `withThrallOrders` from its candidate chain.
 */
import { thrallCandidateFilter, refuseThrallTurn, controllerOf } from "./controlled-creature.mjs";
import { planPostureWalk } from "./combat-leaves-4.mjs";
import { moverSpeedsOf } from "./combat-leaves.mjs";
import { SCUTTLE_HAZARD_KINDS, combatantById, endUnawareTurn, tokenCell } from "./combat-primitives.mjs";
import { creaturesInShapeAt } from "./combat-leaves-2.mjs";
import { parseBreathWeaponEffect } from "./agent-candidates.mjs";
import { makeTerrainContext } from "./terrain.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** `{ destinationOf, isHazardCell, thrallCell, areaCoversCell }` for `thrall`; `impl` swaps the module functions (tests). */
export function thrallOrdersDeps(combat, thrall, impl = {}) {
  const plan = impl.planPostureWalk ?? planPostureWalk;
  const speedsOf = impl.moverSpeedsOf ?? moverSpeedsOf;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const shapeAt = impl.creaturesInShapeAt ?? creaturesInShapeAt;
  const parseBreath = impl.parseBreath ?? ((item) => parseBreathWeaponEffect(item?.system?.description?.value ?? "", { actor: item?.actor })); // #4353
  const terrain = (impl.terrainContext ?? makeTerrainContext)(combat.scene, gridSize);
  return {
    destinationOf: (candidate) => {
      if (candidate?.type === "npcMove" && candidate.kind === "teleport") return null; // a teleport has no walked route to plan
      if (!candidate?.targetId || !["approach", "retreat"].includes(candidate.posture)) return null;
      const target = (impl.combatantById ?? combatantById)(combat, candidate.targetId);
      const land = Number(speedsOf(thrall.actor)?.land) || 0;
      const squares = Math.floor(land / gridDistanceFt);
      if (!target?.token || !(squares >= 1)) return null;
      const walk = plan(combat, thrall, candidate.posture, target, squares);
      const steps = walk?.status === "ok" ? walk.waypoint?.steps : null;
      return Array.isArray(steps) && steps.length ? steps[steps.length - 1] : null;
    },
    thrallCell: (who) => (who?.token ? tokenCell(who.token, gridSize) : null),
    /**
     * Whether the area `candidate` places would catch the thrall: the area is read off the item (a spell's `system.area`, a breath
     * weapon's template), a burst is centred on the opponent `centerId` and tested with the module's own `creaturesInShapeAt`. An
     * emanation, cone or line starts at the thrall itself and so never covers its own square. Unknown item, centre or shape: false.
     */
    areaCoversCell: (candidate) => {
      const item = thrall.actor?.items?.get?.(candidate?.spellId ?? candidate?.itemId) ?? null;
      const area = candidate?.type === "breathWeapon" ? (item ? parseBreath(item) : null) : item?.system?.area ? { areaType: item.system.area.type, distanceFeet: Number(item.system.area.value) } : null;
      if (!area || area.areaType !== "burst" || !(area.distanceFeet > 0) || candidate.centerType !== "opponent") return false;
      const center = (impl.combatantById ?? combatantById)(combat, candidate.centerId);
      if (!center?.token || !thrall.token) return false;
      return shapeAt(combat, center.token, { feet: area.distanceFeet, shape: "burst" }).some((v) => v?.token?.id === thrall.token.id);
    },
    isHazardCell: (cell) => (terrain ? [...terrain.at(cell, 0, "land").kinds].some((k) => SCUTTLE_HAZARD_KINDS.has(k)) : false),
  };
}

/** The candidate chain's thrall step: unchanged for a creature that is not a thrall; never throws. */
export function withThrallOrders(list, combat, combatant, impl = {}) {
  try {
    if (!controllerOf(combat, combatant)) return list;
    return thrallCandidateFilter(combat, combatant, list, thrallOrdersDeps(combat, combatant, impl));
  } catch (err) {
    console.error(`${MODULE_ID} | #2965: narrowing a thrall's candidates failed:`, err?.message ?? err);
    return list;
  }
}

/** #3291: the decision loop's refusal: a thrall offered nothing posts one card and ends its turn the way an unaware hostile does. True when it did. */
export function endRefusedThrallTurn(combat, combatant, deps = {}) {
  return refuseThrallTurn(combat, combatant, {
    post: deps.post ?? ((html) => globalThis.ChatMessage?.create?.({ content: html })),
    endTurn: deps.endTurn ?? endUnawareTurn,
  });
}

/**
 * #3531: whether the no-AI-service fallback turn (`playHeuristicTurn`) may play its one Stride toward `target` (the combatant it approaches).
 * The single candidate it would play goes through `withThrallOrders`, so a thrall's fallback Stride obeys the same self-destruction filter
 * as the AI path. True for a creature that is not a thrall (nothing is built), for a missing target, and when anything throws.
 */
export function heuristicThrallOrders(combat, combatant, target, impl = {}) {
  try {
    if (!target?.id || !controllerOf(combat, combatant)) return true;
    const candidate = { id: `stride:approach:${target.id}`, type: "stride", posture: "approach", targetId: target.id };
    return withThrallOrders([candidate], combat, combatant, impl).length > 0;
  } catch (err) {
    console.error(`${MODULE_ID} | #3531: filtering the fallback Stride failed:`, err?.message ?? err);
    return true;
  }
}

/** #3531: the fallback turn did nothing because its Stride was refused: no Stride played, no Spellstrike, and no Strike result. */
export function heuristicTurnRefused(strideAllowed, moved, spellstruck, strikeOutcome) {
  return !strideAllowed && (moved ?? "already-there") === "already-there" && !spellstruck && !strikeOutcome;
}
