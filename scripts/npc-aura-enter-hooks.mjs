/**
 * #2545: the Foundry side of the Bioluminescent Maelstrom (npc-aura-enter.mjs holds the rules). A `preUpdateToken` hook remembers where a token was
 * before a move, `updateToken` runs the entry check with that position, `deleteCombat` / `updateCombatant` / `deleteCombatant` lift the
 * critical-failure holds, and `runAuraEnterTurnEvents` (called beside runAuraOwnSaves in module.mjs's updateCombat handler) runs the end-of-turn
 * re-save for the creature whose turn ended and the turn-start pull for the one whose turn began. The core-private steps arrive through one frozen
 * `AURA_ENTER_CORE` (dungeon-combat.mjs), so this file imports the combat leaf modules, never dungeon-combat.mjs (#2388).
 */
import {
  loadAuraEnterTable, runAuraEntry, runAuraTurnStart, runAuraTurnEnd, releaseHeld, writeImmunityWindow,
} from "./npc-aura-enter.mjs";
import { readActorImmunity } from "./npc-ability-immunity-record.mjs";
import { mirrorImmunity } from "./immunity-effect.mjs";
import { endOfTargetsNextTurn } from "./combat-primitives.mjs";
import { sourceFamilyOf, sourceActorOf } from "./aura-linked-save.mjs";
import { noteArrival } from "./token-destination.mjs"; // #3815
import { loadAuraHealTable, runAuraHealEnter, runAuraHealTurnStart } from "./aura-heal.mjs"; // #3815

const MODULE_ID = "pf2e-dungeon-crawl";
const positionChanged = (changes) => changes?.x !== undefined || changes?.y !== undefined;

/** The token ids' positions before their pending move, read once by the `updateToken` that follows. */
const beforeMove = new Map();
/** The combatant that was current after the last turn change, per combat: stands in for `combat.previous` when Foundry did not set it. */
const lastCurrent = new Map();

/**
 * Removes the module-flagged condition items of `slug` from `creature`'s actor: only those carrying `sourceFamily` (and, when given,
 * `sourceActorId`), so another source's condition of the same slug stays. Reads the live condition items (`actor.itemTypes.condition`, else
 * `actor.conditions`) and deletes each item. Returns whether any was removed.
 */
export async function removeFlaggedCondition(creature, slug, { sourceFamily, sourceActorId }) {
  const actor = creature?.actor;
  const items = Array.from(actor?.itemTypes?.condition ?? actor?.conditions ?? []).filter(
    (c) => (c?.slug ?? c?.system?.slug) === slug && sourceFamilyOf(c) === sourceFamily && (sourceActorId === undefined || sourceActorOf(c) === sourceActorId),
  );
  for (const item of items) await item.delete();
  return items.length > 0;
}

/** The deps bag npc-aura-enter.mjs takes, over `core` (AURA_ENTER_CORE) and the scene of `combat`. */
export function makeAuraEnterDeps(combat, core) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat?.scene?.grid?.distance ?? 5;
  const now = () => globalThis.game?.time?.worldTime ?? 0;
  return {
    isActiveGm: core.isActiveGmClient,
    isModuleCombat: core.isModuleCombat,
    auraCenterOf: core.auraCenterOf,
    distanceFeet: (center, token) => core.pf2eDistanceFeet(center, token, gridSize, gridDistanceFt),
    rollNpcAbilitySave: core.rollNpcAbilitySave,
    applyCondition: core.applyConditionWithReactions,
    scheduleRemoval: (c, target, slug, opts) => core.scheduleConditionRemoval(c, target, slug, opts, { record: core.recordNpcAbilityExpiry, endOfNextTurn: endOfTargetsNextTurn }),
    removeCondition: removeFlaggedCondition,
    readImmunity: readActorImmunity,
    writeImmunity: (creature, bearer, seconds, item) => writeImmunityWindow(creature, bearer, seconds, item, { now, mirror: mirrorImmunity }),
    now,
    chatLine: (card) => globalThis.ChatMessage.create({ content: card.html }),
    whisperGm: core.whisperGmContent,
  };
}

const activeCombatFor = (scene) => Array.from(globalThis.game?.combats?.contents ?? globalThis.game?.combats ?? []).find((c) => c?.scene?.id === scene?.id && c.started !== false) ?? null;

/** `preUpdateToken`: remembers where the token is before a move. Never throws. */
export function rememberBeforeMove(tokenDoc, changes) {
  try {
    if (tokenDoc?.id && positionChanged(changes)) beforeMove.set(tokenDoc.id, { x: tokenDoc.x, y: tokenDoc.y });
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: remembering a token position failed:`, err?.message ?? err);
  }
}

/**
 * #4417: the entry checks themselves (the aura-enter entry, then the heal-aura entry) for a token that is at `tokenDoc`'s position now and was at
 * `before`. The tail of `checkAuraEntry`, split out so the scratch test hook runs the same code. Throws what the checks throw; the caller catches.
 */
export async function runAuraEntryChecks(combat, tokenDoc, before, core) {
  await loadAuraEnterTable();
  const deps = makeAuraEnterDeps(combat, core);
  await runAuraEntry(combat, tokenDoc, before, deps);
  await loadAuraHealTable();
  await runAuraHealEnter(combat, tokenDoc, before, deps); // #3815
}

/** #4417: the turn-end half of the turn events: the aura re-save and hold for `previous`. Split out of `runAuraEnterTurnEvents`. */
export async function runAuraEnterEndHalf(combat, previous, core, meta) {
  await loadAuraEnterTable();
  await runAuraTurnEnd(combat, previous, makeAuraEnterDeps(combat, core), meta);
}

/** #4417: the turn-start half of the turn events: the hold's pull, then the heal aura, for `current`. Split out of `runAuraEnterTurnEvents`. */
export async function runAuraEnterStartHalf(combat, current, core) {
  await loadAuraEnterTable();
  const deps = makeAuraEnterDeps(combat, core);
  await runAuraTurnStart(combat, current, deps);
  await loadAuraHealTable();
  await runAuraHealTurnStart(combat, current, deps); // #3815
}

/** `updateToken`: runs the entry check for a token that moved, with its position from `rememberBeforeMove`. Active GM only. Never throws. */
export async function checkAuraEntry(tokenDoc, changes, core) {
  try {
    if (!positionChanged(changes)) return;
    const before = beforeMove.get(tokenDoc?.id);
    beforeMove.delete(tokenDoc?.id);
    if (!before || !core.isActiveGmClient()) return;
    const combat = activeCombatFor(tokenDoc.parent);
    if (!combat) return;
    noteArrival(tokenDoc, changes); // #3815, #3859: v14 keeps the document on its old square until the animation lands; the destination is in the payload (first: both entry checks read it)
    await runAuraEntryChecks(combat, tokenDoc, before, core);
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: the aura entry check failed:`, err?.message ?? err);
  }
}

/** Lifts holds for a combat (`filter`), after loading the table. Never throws. */
async function lift(combat, filter, core) {
  try {
    if (!combat || !core.isActiveGmClient()) return;
    await loadAuraEnterTable();
    await releaseHeld(combat, filter, makeAuraEnterDeps(combat, core));
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: lifting the aura holds failed:`, err?.message ?? err);
  }
}

/**
 * The `updateCombat` addition: when a turn or round changed, the creature whose turn just ended (`combat.previous.combatantId`, else the one seen
 * as current after the last turn change) rolls its end-of-turn re-save, then the creature whose turn began gets its turn-start pull. Never throws.
 */
export async function runAuraEnterTurnEvents(combat, changes, core) {
  if (!combat || (changes?.turn === undefined && changes?.round === undefined)) return;
  const current = combat.combatant ?? null;
  try {
    if (!core.isActiveGmClient()) return;
    const previousId = combat.previous?.combatantId ?? lastCurrent.get(combat.id) ?? null;
    const previous = previousId ? combat.combatants?.get?.(previousId) ?? null : null;
    if (previous) await runAuraEnterEndHalf(combat, previous, core, { round: combat.previous?.round, turn: combat.previous?.turn });
    if (current) await runAuraEnterStartHalf(combat, current, core);
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: aura turn events failed:`, err?.message ?? err);
  } finally {
    if (current?.id) lastCurrent.set(combat.id, current.id);
  }
}

/** Registers the hooks (the one line module.mjs adds). `core` is AURA_ENTER_CORE. */
export function registerAuraEnterHooks(hooks, core) {
  hooks.on("preUpdateToken", function auraEnterPreUpdateToken(tokenDoc, changes) {
    return rememberBeforeMove(tokenDoc, changes);
  });
  hooks.on("updateToken", function auraEnterUpdateToken(tokenDoc, changes) {
    return checkAuraEntry(tokenDoc, changes, core);
  });
  hooks.on("deleteCombat", function auraEnterDeleteCombat(combat) {
    lastCurrent.delete(combat?.id);
    return lift(combat, { all: true }, core);
  });
  hooks.on("updateCombatant", function auraEnterUpdateCombatant(combatant, changes) {
    if (changes?.defeated !== true) return undefined;
    return lift(combatant.parent ?? combatant.combat, { bearerId: combatant.id }, core);
  });
  hooks.on("deleteCombatant", function auraEnterDeleteCombatant(combatant) {
    return lift(combatant.parent ?? combatant.combat, { bearerId: combatant.id }, core);
  });
}
