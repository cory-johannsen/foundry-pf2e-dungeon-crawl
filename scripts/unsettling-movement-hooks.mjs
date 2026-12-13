/**
 * #2016: the Foundry side of Unsettling Movement (unsettling-movement.mjs holds the rules): the real lookups for dungeon-combat's Inhabit/Abandon
 * executor. The two core-private pieces (the NPC ability save roll and the degree applier) are passed in. Imports the combat leaf modules,
 * never dungeon-combat.mjs (which imports this).
 */
import { UNSETTLING_SLUG, loadUnsettlingTable } from "./unsettling-movement.mjs";
import { combatantAllies, actorHasCondition } from "./combat-primitives.mjs";
import { pf2eDistanceFeet } from "./combat-leaves.mjs";
import { visibilityBetween } from "./light-adapter.mjs";
import { immunitySourceKey, withImmunityEntry } from "./npc-ability-immunity-record.mjs";
import { mirrorImmunity } from "./immunity-effect.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The deps `withUnsettlingMovement` needs for `vermlek` in `combat`. `core`: `{ rollSaveDetailed, applyDegree }`. */
export function makeUnsettlingDeps(combat, vermlek, core) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat?.scene?.grid?.distance ?? 5;
  const now = () => globalThis.game?.time?.worldTime ?? 0;
  const sourceKey = immunitySourceKey(vermlek.actor, vermlek.token);
  return {
    now,
    sourceKey,
    loadTable: loadUnsettlingTable,
    distanceFeet: (a, b) => pf2eDistanceFeet(a, b, gridSize, gridDistanceFt),
    visibility: (observer, target) => visibilityBetween(combat, observer, target),
    blinded: (actor) => actorHasCondition(actor, "blinded"),
    allies: combatantAllies,
    rollSave: async (target, item, entry) =>
      (await core.rollSaveDetailed(vermlek, target, item, { save: "will", dc: entry.dc, traits: Array.from(item.system?.traits?.value ?? []), rollOptions: [], area: null }))?.outcome ?? null,
    applyDegree: (target, degree, item) => core.applyDegree(combat, vermlek, item, target, degree),
    writeWindow: async (target, seconds, item) => {
      const t = now();
      const existing = target.actor.getFlag?.(MODULE_ID, "npcAbilityImmunity");
      await target.actor.setFlag(MODULE_ID, "npcAbilityImmunity", withImmunityEntry(existing, sourceKey, UNSETTLING_SLUG, t + seconds, t));
      // The sheet-side "Immune" effect is display only; a failure never undoes the window.
      await mirrorImmunity({ targetActor: target.actor, sourceActor: vermlek.actor, item, window: { kind: "seconds", seconds } });
    },
  };
}
