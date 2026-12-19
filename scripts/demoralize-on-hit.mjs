/**
 * #2691: the free Demoralize of Terrifying Charge ("If the Strike hits, the giant attempts to Demoralize the target"), run after the
 * move executor's Strike. Pure: the checks and the outcome come in as `deps`.
 * `applyDemoralizeOnHit(combat, combatant, target, outcome, plan, deps)` returns `{ attempted, note }`; `deps` is
 * `{ immune(combat, combatant, target) -> boolean, check(combat, combatant, target) -> Promise<string|null>, apply(combat, combatant, target, outcome) -> Promise<string> }`.
 * It costs no action and takes no multiple attack penalty (Demoralize is not an attack); a miss attempts nothing; it never throws.
 */
const HITS = new Set(["success", "criticalSuccess"]);
const MODULE_ID = "pf2e-dungeon-crawl";

export async function applyDemoralizeOnHit(combat, combatant, target, outcome, plan, deps) {
  if (!plan?.demoralizeOnHit) return { attempted: false, note: "" };
  if (!HITS.has(outcome) || !target?.actor || target.isDefeated) return { attempted: false, note: "no Demoralize: the Strike missed" };
  try {
    if (deps.immune(combat, combatant, target)) return { attempted: false, note: "Demoralize: already immune" };
    const result = await deps.check(combat, combatant, target);
    if (!result) return { attempted: false, note: "Demoralize could not be rolled" };
    const text = await deps.apply(combat, combatant, target, result);
    return { attempted: true, note: `Demoralize: ${result}${text ? ` (${text})` : ""}` };
  } catch (err) {
    console.error(`${MODULE_ID} | #2691: the on-hit Demoralize failed:`, err?.message ?? err);
    return { attempted: false, note: "Demoralize failed" };
  }
}

export const demoralizeLine = (result) => result?.note ?? "";
