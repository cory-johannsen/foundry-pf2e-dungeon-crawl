/**
 * #4236: the one seam through which an enemy creature's ability damage (a burst, area, cone or emanation, a grab, a drain) offers the damaged creature's
 * damage reactions (Iron Command, Archon's Protection, Glimpse of Redemption, ...), the way a Strike already does (combat-strike-executors).
 *
 * `offerEnemyDamageReactions(combat, attacker, target, args, deps?)` resolves what `target.actor.applyDamage(args)` resolves. It runs the existing pair:
 * `resolveAllyProtection` (NPC reactors and AI characters, and player characters through their awaitable prompt) then `applyDamageWithProtection`,
 * whose `after` step runs the post-damage reaction. ANY failure falls back to one plain `target.actor.applyDamage(args)` so a reaction bug can never lose
 * damage (the failure is logged once). A throw in that plain call propagates, exactly as the original call would.
 *
 * A leaf: it imports nothing (#2388). `module.mjs` hands the two collaborators over once through `setDamageReactionsCore`, like the other `set*Core` seams.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
let core = null;

export function setDamageReactionsCore(next) {
  core = next ?? null;
}

const totalOf = (damage) => Number(damage?.total ?? damage) || 0;

export async function offerEnemyDamageReactions(combat, attacker, target, args, deps = core) {
  try {
    if (!combat || !attacker || !target?.actor || typeof deps?.resolveAllyProtection !== "function" || typeof deps?.applyDamageWithProtection !== "function") {
      throw new Error("the damage reaction seam is not available for this damage");
    }
    const protection = await deps.resolveAllyProtection(combat, attacker, target, { allowNpc: true, allowPlayers: true, incomingDamage: totalOf(args?.damage) });
    return await deps.applyDamageWithProtection(target.actor, args, protection);
  } catch (err) {
    console.error(`${MODULE_ID} | #4236: the enemy damage reactions failed, applying the damage plainly:`, err?.message ?? err);
    return target.actor.applyDamage(args); // dmg-reaction: helper the plain fallback so damage is never lost
  }
}
