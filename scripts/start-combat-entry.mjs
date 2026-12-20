import { startCombat } from "./dungeon-combat.mjs";
import { markNoRewards } from "./scratch-rewards.mjs"; // #3076
import { markHoldAi } from "./scratch-hold-ai.mjs"; // #3082

// #3040: a test/verification entry point (module.api.startCombat) so a live check can start a combat through the REST relay,
// which forbids import(). It creates a REAL Combat: scratch scenes only. Nothing else; the behaviour is startCombat's own.
// #3076: `opts.noRewards === true` flags the scene so its victory pays no XP or loot. On an encounter scene or a dungeon-run
// scene markNoRewards THROWS, before any combat is created.
// #3082: `opts.holdAi === true` flags the scene so AI turns are held (the verifier reads getPendingAgentTurn and applies a candidate).
// Independent of noRewards (each option has its own branch; neither implies the other); markHoldAi THROWS on a real-play scene too.

/** `startCombat(scene, flagKey, flagValue, opts)` for a Scene or a scene id; returns the Combat's id (null when none was created). */
export async function startCombatEntry(scene, flagKey, flagValue, opts = {}, deps = {}) {
  const resolved = typeof scene === "string" ? globalThis.game?.scenes?.get?.(scene) : scene;
  if (!resolved) throw new Error(`startCombat: no scene ${typeof scene === "string" ? `"${scene}"` : "given"}`);
  let forwarded = opts ?? {};
  if (forwarded.noRewards === true) {
    await markNoRewards(resolved);
    const { noRewards, ...rest } = forwarded;
    forwarded = rest;
  }
  if (forwarded.holdAi === true) {
    await markHoldAi(resolved);
    const { holdAi, ...rest } = forwarded;
    forwarded = rest;
  }
  const combat = await (deps.startCombat ?? startCombat)(resolved, flagKey, flagValue, forwarded);
  return combat?.id ?? null;
}
