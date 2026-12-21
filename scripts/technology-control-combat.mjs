/**
 * #2340: the combat side of Technology Control. A construct carrying a live `technologyControl` marker (see technology-control.mjs)
 * attacks only the chosen creature, and takes a -2 circumstance penalty to its Strike attack rolls and the save DCs it sets against
 * that creature. Everything here reads flags and never throws; the callers are dungeon-combat.mjs's seams.
 */
import { TECHNOLOGY_CONTROL_FLAG, controlModifier, markerLive } from "./technology-control.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const actorOf = (x) => x?.actor ?? x ?? null;

/** The live marker on `who` (a combatant or an actor) in `combat`, or null. */
export function controlMarkerOf(combat, who) {
  try {
    const actor = actorOf(who);
    const marker = actor?.getFlag?.(MODULE_ID, TECHNOLOGY_CONTROL_FLAG);
    if (!marker) return null;
    const live = markerLive(marker, { combatId: combat?.id ?? null, round: combat?.round ?? null, turn: combat?.turn ?? 0, worldTime: Number(globalThis.game?.time?.worldTime) });
    return live ? marker : null;
  } catch {
    return null;
  }
}

const isChosen = (marker, target) => {
  const tokenId = target?.token?.id ?? target?.token?.document?.id ?? target?.id;
  const uuid = target?.actor?.uuid ?? target?.uuid;
  return (!!marker.chosenTokenId && marker.chosenTokenId === tokenId) || (!!marker.chosenActorUuid && marker.chosenActorUuid === uuid);
};

/** Whether `attacker`'s -2 applies against `target`: a live marker naming `target`. */
export function controlPenaltyFor(combat, attacker, target) {
  if (!attacker || !target) return false;
  const marker = controlMarkerOf(combat, attacker);
  return !!marker && isChosen(marker, target);
}

/** The Strike `extras` with the -2 modifier added when it applies; the same object (or null) otherwise. */
export function withControlExtras(combat, attacker, target, extras) {
  if (!controlPenaltyFor(combat, attacker, target)) return extras;
  const mod = controlModifier();
  if (!mod) return extras;
  return { ...(extras ?? {}), modifiers: [...(extras?.modifiers ?? []), mod] };
}

/** A save DC `caster` sets against `target`, 2 lower when the -2 applies. */
export function controlDc(combat, caster, target, dc) {
  if (typeof dc !== "number" || !controlPenaltyFor(combat, caster, target)) return dc;
  return dc - 2;
}

/**
 * A controlled construct's candidates narrowed to the chosen creature: a candidate aimed at creatures (`targetId` / `targetIds`)
 * stays only if it includes the chosen one; candidates aimed at none stay. A defeated or absent chosen creature releases it.
 */
export function withTechnologyControl(list, combat, combatant) {
  try {
    const marker = controlMarkerOf(combat, combatant);
    if (!marker) return list;
    const chosen = listOf(combat.combatants).find((c) => !c.isDefeated && isChosen(marker, c));
    if (!chosen) return list;
    return list.filter((c) => {
      const ids = [c.targetId, ...(c.targetIds ?? []), ...(c.affectedIds ?? [])].filter(Boolean);
      return !ids.length || ids.includes(chosen.id);
    });
  } catch {
    return list;
  }
}

/**
 * Clears the markers on `scene`'s token actors (constructs and hazards) that no longer hold; with `ended` (the combat was deleted)
 * clears every one. Returns how many were cleared; a failing unset is logged and skipped.
 */
export async function sweepControlMarkers(scene, combat, { ended = false, worldTime = globalThis.game?.time?.worldTime } = {}) {
  let cleared = 0;
  for (const token of listOf(scene?.tokens)) {
    try {
      const actor = token?.actor;
      const marker = actor?.getFlag?.(MODULE_ID, TECHNOLOGY_CONTROL_FLAG);
      if (!marker) continue;
      const live = !ended && markerLive(marker, { combatId: combat?.id ?? null, round: combat?.round ?? null, turn: combat?.turn ?? 0, worldTime: Number(worldTime) });
      if (live) continue;
      await clearFlag(actor, MODULE_ID, TECHNOLOGY_CONTROL_FLAG);
      cleared += 1;
    } catch (err) {
      console.warn(`${MODULE_ID} | #2340: clearing a Technology Control marker failed:`, err?.message);
    }
  }
  return cleared;
}

/** Registers the sweep (active GM client only; called once from module.mjs), as hazard-buffs.mjs does. */
export function registerTechnologyControlHooks(Hooks, isActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM, { scenes = () => Array.from(globalThis.game?.scenes ?? []) } = {}) {
  Hooks.on("updateWorldTime", async (newTime) => {
    if (!isActiveGM()) return;
    const combat = globalThis.game?.combat ?? null;
    for (const scene of scenes()) await sweepControlMarkers(scene, combat, { worldTime: newTime });
  });
  Hooks.on("updateCombat", async (combat, changes) => {
    if (!isActiveGM() || (changes?.turn === undefined && changes?.round === undefined)) return;
    await sweepControlMarkers(combat?.scene, combat);
  });
  Hooks.on("deleteCombat", async (combat) => {
    if (!isActiveGM()) return;
    await sweepControlMarkers(combat?.scene, combat, { ended: true });
  });
}
