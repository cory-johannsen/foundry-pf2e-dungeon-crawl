/**
 * #3562: the rule that holds an affliction's stage. Vargouille's Kiss: "This disease can't progress in stage as long as the victim is in sunlight or in
 * the area of a 3rd-rank or higher light effect." A definition lists `haltedBy: [{ kind: "sunlight" } | { kind: "magicalLight", minRank }]`;
 * `progressionHalted` is the pure decision over two light facts and `lightFactsForActor` reads them from a scene and a token. afflictions.mjs calls
 * both in front of `decideNextStage`. Never imports dungeon-combat.mjs (#2388).
 *
 * What counts as sunlight (a specifier call, the text defines no test): the scene has Foundry global illumination on and its darkness reads as
 * bright (`baselineLevel`); a scene without global illumination is never sunlit. A 3rd-rank light effect is a magical light source of rank
 * >= 3 covering the token's position that no darkness suppresses (`lightAt` says so); a source with no rank counts as rank 0. Independent of the
 * `lightAffectsVisibility` setting.
 */
import { lightAt, baselineLevel } from "./light-model.mjs";
import { readLightSources, tokenPoint } from "./light-adapter.mjs";

const KINDS = new Set(["sunlight", "magicalLight"]);

/** A `haltedBy` list's problem, or null. */
export function validateHaltedBy(list) {
  if (!Array.isArray(list) || !list.length) return "haltedBy must be a non-empty list";
  for (const h of list) {
    if (!h || typeof h !== "object" || !KINDS.has(h.kind)) return "haltedBy kinds are sunlight or magicalLight";
    if (h.kind === "magicalLight" && !(Number.isInteger(h.minRank) && h.minRank >= 1 && h.minRank <= 10)) return "haltedBy magicalLight needs an integer minRank 1-10";
  }
  return null;
}

/** True when any `haltedBy` item of `def` holds for `facts` (`{ sunlit, magicalRank }`). No `haltedBy` or no facts is false. */
export function progressionHalted(def, facts) {
  if (!Array.isArray(def?.haltedBy) || !facts) return false;
  return def.haltedBy.some((h) => (h.kind === "sunlight" ? facts.sunlit === true : h.kind === "magicalLight" ? Number.isFinite(facts.magicalRank) && facts.magicalRank >= h.minRank : false));
}

/**
 * `{ sunlit, magicalRank }` for the square `target` (a combatant-like `{ token, actor }`) stands in, or `null` when the scene or token cannot be read.
 * `magicalRank` is the rank of the magical light covering the point (0 for a rank-less one), null when the light there is not magical.
 */
export function lightFactsForActor(target, scene = null) {
  try {
    const token = target?.token?.document ?? target?.token ?? target?.actor?.getActiveTokens?.()?.[0]?.document ?? null;
    const where = scene ?? token?.parent ?? globalThis.canvas?.scene ?? null;
    if (!where || !token) return null;
    const env = where.environment;
    const darkness = Number(env?.darknessLevel ?? where.darkness);
    const sunlit = env?.globalLight?.enabled === true && Number.isFinite(darkness) && baselineLevel(darkness) === "bright";
    const point = tokenPoint(where, token);
    if (!point) return { sunlit, magicalRank: null };
    const here = lightAt(readLightSources(where), point);
    return { sunlit, magicalRank: here.magical && here.level !== "dark" ? (Number.isFinite(here.rank) ? here.rank : 0) : null };
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #3562: reading the light facts failed:", err?.message ?? err);
    return null;
  }
}
