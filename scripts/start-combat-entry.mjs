import { startCombat } from "./dungeon-combat.mjs";

// #3040: a test/verification entry point (module.api.startCombat) so a live check can start a combat through the REST relay,
// which forbids import(). It creates a REAL Combat: scratch scenes only. Nothing else; the behaviour is startCombat's own.

/** `startCombat(scene, flagKey, flagValue, opts)` for a Scene or a scene id; returns the Combat's id (null when none was created). */
export async function startCombatEntry(scene, flagKey, flagValue, opts = {}, deps = {}) {
  const resolved = typeof scene === "string" ? globalThis.game?.scenes?.get?.(scene) : scene;
  if (!resolved) throw new Error(`startCombat: no scene ${typeof scene === "string" ? `"${scene}"` : "given"}`);
  const combat = await (deps.startCombat ?? startCombat)(resolved, flagKey, flagValue, opts ?? {});
  return combat?.id ?? null;
}
