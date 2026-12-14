/**
 * #2334: the restore half of Arcane Consumption's item clause. A stripped item (`flags.pf2e-dungeon-crawl.mundaneItem`,
 * `arcane-consumption-item.mjs`) gets its recorded traits back exactly once, on the first of: world time reaching
 * `restoreAtWorldTime`, the combat's round changing, or the combat being deleted. Active GM only. Modelled on
 * `hazard-buffs.mjs`'s sweep and its hook set. The sweep looks at every token actor on the scenes and at the world actors,
 * so an item looted or picked up in the meantime is still restored.
 */
import { restorePatch, isMagicalItem, MUNDANE_ITEM_FLAG } from "./arcane-consumption-item.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** A Foundry Collection (values, `.contents`) or an Array, as an array. */
const asArray = (c) => Array.from(c?.contents ?? c ?? []);

function recordOf(item) {
  if (typeof item?.getFlag === "function") return item.getFlag(MODULE_ID, MUNDANE_ITEM_FLAG);
  return item?.flags?.[MODULE_ID]?.[MUNDANE_ITEM_FLAG];
}

/** Restores one flagged item if due (`force` ignores the time). Returns whether it counted as restored. */
async function restoreOne(item, now, force) {
  const record = recordOf(item);
  if (!record) return false;
  if (!force && !(Number(record.restoreAtWorldTime) <= now)) return false;
  const patch = restorePatch(item);
  if (!patch) return false;
  // A GM who already put the trait back by hand: only the leftover flag goes (the traits are not written a second time).
  if (isMagicalItem(item)) delete patch["system.traits.value"];
  await item.update(patch);
  return true;
}

/**
 * Restores every due stripped item on the token actors of `scenes` and on `actors` (default none); `force` restores all of them
 * (the round change and combat deletion). Never throws (a deleted item or token is skipped, a failed write warns); returns
 * how many were restored.
 */
export async function sweepMundaneItems(scenes, now, { force = false, actors = [] } = {}) {
  const seen = new Set();
  const holders = [];
  const add = (actor) => {
    if (!actor || seen.has(actor)) return;
    seen.add(actor);
    holders.push(actor);
  };
  for (const scene of asArray(scenes)) {
    for (const token of asArray(scene?.tokens)) {
      try {
        add(token?.actor);
      } catch (err) {
        console.warn(`${MODULE_ID} | #2334: reading a token failed:`, err?.message);
      }
    }
  }
  for (const actor of asArray(actors)) add(actor);
  let restored = 0;
  for (const actor of holders) {
    try {
      for (const item of asArray(actor.items)) {
        try {
          if (await restoreOne(item, now, force)) restored += 1;
        } catch (err) {
          console.warn(`${MODULE_ID} | #2334: restoring an item's magic failed:`, err?.message);
        }
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | #2334: sweeping an actor failed:`, err?.message);
    }
  }
  return restored;
}

/**
 * Registers the three triggers (active GM client only; called once from module.mjs): `updateWorldTime` (the item's own
 * clock), `updateCombat` on a round change and `deleteCombat` (every item left on the combat's scene).
 */
export function registerMundaneItemHooks(Hooks, isActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM, { scenes = () => Array.from(globalThis.game?.scenes ?? []), actors = () => Array.from(globalThis.game?.actors ?? []), worldTime = () => globalThis.game?.time?.worldTime } = {}) {
  Hooks.on("updateWorldTime", async (newTime) => {
    if (!isActiveGM()) return;
    await sweepMundaneItems(scenes(), newTime, { actors: actors() });
  });
  Hooks.on("updateCombat", async (combat, changes) => {
    if (!isActiveGM() || changes?.round === undefined) return;
    await sweepMundaneItems([combat?.scene], worldTime(), { force: true, actors: actors() });
  });
  Hooks.on("deleteCombat", async (combat) => {
    if (!isActiveGM()) return;
    await sweepMundaneItems([combat?.scene], Number.POSITIVE_INFINITY, { force: true, actors: actors() });
  });
}
