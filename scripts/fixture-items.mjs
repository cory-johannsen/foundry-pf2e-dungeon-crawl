// #4191: a GM-only, scratch-only test hook `module.api.testing.grantFixtureItem(combatantId, { uuid })`. It copies a REAL compendium item (a feat, action or spell) onto a scratch combatant's actor,
// so the verifier can drive the #3489 troop effect creators that the pack cannot set up (Revealing Light via Flash of Grandeur, Cover Fire). The copy is the pack document intact (its description
// hash pins still match), flagged `testFixture`, capped at 5 per combat, and removed when the combat or the scratch dungeon is deleted. A leaf: it imports the scratch-scene guard of #4188 only,
// reads `game` inside calls (never at load), and never touches settings, the agent service, a player-owned actor or a real-play scene.
import { isForcedScratchScene } from "./forced-decisions.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MAX_FIXTURE_ITEMS = 5;
export const FIXTURE_ITEM_TYPES = Object.freeze(["feat", "action", "spell"]);

/** combatId -> { sceneId, items: [{ actor, itemId }] } */
const store = new Map();

const assertGM = () => {
  if (!globalThis.game?.user?.isGM) throw new Error("module.api.testing is for the GM only");
};
const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const sceneOf = (combat) => combat?.scene ?? globalThis.game?.scenes?.get?.(combat?.sceneId) ?? null;
const scratchRecord = (scene) => {
  const f = scene?.flags?.[MODULE_ID]?.scratch ?? scene?.getFlag?.(MODULE_ID, "scratch");
  return Array.isArray(f?.actorIds) ? f.actorIds : [];
};

/** The scratch run's own actor: a recorded created actor, or an unlinked token's synthetic actor on the scratch scene. Never a player-owned one. */
function eligibleActor(actor, scene) {
  if (!actor || actor.hasPlayerOwner) return false;
  if (actor.isToken) return true;
  return scratchRecord(scene).includes(actor.id);
}

/** `deps.getCombatOf(combatantId)` -> { combat, combatant } (default: scans `game.combats`); `deps.fromUuid(uuid)` defaults to the global. */
export function createFixtureItemApi(deps = {}) {
  const getCombatOf = deps.getCombatOf ?? ((combatantId) => {
    for (const combat of listOf(globalThis.game?.combats)) {
      const combatant = combat.combatants?.get?.(combatantId);
      if (combatant) return { combat, combatant };
    }
    return null;
  });
  const resolve = deps.fromUuid ?? ((uuid) => globalThis.fromUuid(uuid));
  return {
    async grantFixtureItem(combatantId, spec = {}) {
      assertGM();
      const found = getCombatOf(combatantId);
      if (!found?.combatant) throw new Error(`${String(combatantId)} is not a combatant`);
      const { combat, combatant } = found;
      const scene = sceneOf(combat);
      if (!isForcedScratchScene(scene)) throw new Error("the combat is not on a scratch scene (a zz-scratch scene or a noRewards scene that is not real play): nothing was created");
      const actor = combatant.actor;
      if (!eligibleActor(actor, scene)) throw new Error("the combatant's actor is not a scratch actor (a recorded scratch actor or an unlinked token's actor; never a player-owned one): nothing was created");
      const uuid = spec?.uuid;
      if (typeof uuid !== "string" || !uuid) throw new Error("uuid must be a non-empty string");
      const item = await resolve(uuid);
      if (!item || item.documentName !== "Item" || typeof item.toObject !== "function") throw new Error(`${uuid} is not an Item`);
      if (!FIXTURE_ITEM_TYPES.includes(item.type)) throw new Error(`${uuid} is a ${String(item.type)}: only ${FIXTURE_ITEM_TYPES.join(", ")} may be granted`);
      const entry = store.get(combat.id) ?? { sceneId: scene.id, items: [] };
      if (entry.items.length >= MAX_FIXTURE_ITEMS) throw new Error(`at most ${MAX_FIXTURE_ITEMS} fixture items per combat`);
      const source = item.toObject();
      delete source._id;
      source.flags = { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), testFixture: { combatId: combat.id } } };
      const created = await actor.createEmbeddedDocuments("Item", [source]);
      const doc = Array.isArray(created) ? created[0] : null;
      if (!doc?.id) throw new Error(`the item ${item.name} was dropped by the system (nothing was created)`);
      entry.sceneId = scene.id;
      entry.items.push({ actor, itemId: doc.id });
      store.set(combat.id, entry);
      return doc.id;
    },
  };
}

async function removeEntry(entry) {
  for (const { actor, itemId } of entry.items) {
    try {
      const copy = actor?.items?.get?.(itemId);
      const flagged = copy?.flags?.[MODULE_ID]?.testFixture ?? copy?.getFlag?.(MODULE_ID, "testFixture");
      if (copy && flagged) await actor.deleteEmbeddedDocuments("Item", [itemId]);
    } catch (err) {
      console.warn(`${MODULE_ID} | #4191: removing a fixture item failed:`, err?.message ?? err);
    }
  }
}

/** Removes the fixture copies of one combat (the `deleteCombat` hook). Never throws. */
export async function removeFixtureItems(combatId) {
  const entry = store.get(combatId);
  store.delete(combatId);
  if (entry) await removeEntry(entry);
}

/** Removes the fixture copies of every combat on a scene (`deleteScratchDungeon`'s `afterDelete`). Never throws. */
export async function removeFixtureItemsOnScene(sceneId) {
  for (const [id, entry] of [...store]) {
    if (entry.sceneId !== sceneId) continue;
    store.delete(id);
    await removeEntry(entry);
  }
}

/** One cleanup that runs each of `fns` with the same argument; a throw (or a rejection) in one never stops the others. */
export function chainCleanups(...fns) {
  return (arg) => {
    for (const fn of fns) {
      try {
        Promise.resolve(fn(arg)).catch((err) => console.warn(`${MODULE_ID} | #4191: a scene cleanup failed:`, err?.message ?? err));
      } catch (err) {
        console.warn(`${MODULE_ID} | #4191: a scene cleanup failed:`, err?.message ?? err);
      }
    }
  };
}
