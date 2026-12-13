/**
 * #2175: registers the Fated Duel hooks (the guards are in fated-duel-guards.mjs): preUpdateToken (the 30-foot cap; returning false cancels the update),
 * the preUpdateActor / updateActor pair (the damage guard, as the Ostovite chariot detector's) and updateWorldTime (the doom clock). Registered by
 * module.mjs through safeRegister; `deps` (see fated-duel-guards.mjs) default to the live world.
 */
import { handleDuelTokenUpdate, stashDuelHp, handleDuelHpChange, runDuelClock } from "./fated-duel-guards.mjs";

export function registerFatedDuelHooks(hooks = globalThis.Hooks, deps = {}) {
  // preUpdateToken(tokenDocument, changes, options, userId): the hook runs on the client that started the update.
  hooks.on("preUpdateToken", (tokenDoc, changes, options, userId) => handleDuelTokenUpdate(tokenDoc, changes, options, userId, { currentUserId: globalThis.game?.user?.id, ...deps }));
  hooks.on("preUpdateActor", (actor, changes, options) => stashDuelHp(actor, changes, options, deps));
  hooks.on("updateActor", (actor, changes, options) => handleDuelHpChange({ actor, changes, options, deps }));
  // updateWorldTime(worldTime, delta, options, userId)
  hooks.on("updateWorldTime", async (worldTime) => {
    try {
      await runDuelClock((deps.combat ?? (() => globalThis.game?.combat ?? null))(), worldTime, deps);
    } catch (err) {
      console.error("pf2e-dungeon-crawl | #2175: the duel clock hook failed:", err?.message ?? err);
    }
  });
}
