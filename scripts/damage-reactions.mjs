/**
 * #4236: the one seam through which an enemy creature's ability damage (a burst, area, cone or emanation, a grab, a drain) offers the damaged creature's
 * damage reactions (Iron Command, Archon's Protection, Glimpse of Redemption, ...), the way a Strike already does (combat-strike-executors).
 *
 * `offerEnemyDamageReactions(combat, attacker, target, args, deps?)` resolves what `target.actor.applyDamage(args)` resolves. It runs the existing pair:
 * `resolveAllyProtection` (NPC reactors and AI characters, and player characters through their awaitable prompt) then `applyDamageWithProtection`,
 * whose `after` step runs the post-damage reaction. ANY failure falls back to one plain `target.actor.applyDamage(args)` so a reaction bug can never lose
 * damage (the failure is logged once). A throw in that plain call propagates, exactly as the original call would.
 *
 * #4263: `{ iwrAdjustments, plainBypass, onReactionsSkipped }` (Crush Chitin's resistance bypass; `plainBypass(actor, args, adjustments)` is `iwr-bypass-damage.mjs`'s funnel, handed in by the caller) rides in the SAME applyDamage call as the reactor's resistance. With the #963 wrapper up
 * (`deps.bypass.installed()`) the adjustments go in the args as the one-shot `deps.bypass.key` (the wrapper reads it right before the system, after the
 * ally-resistance effect exists), and the #3546 warning fires when the wrapper never counted the key. With the wrapper down the bypass keeps its own
 * adjust-call-restore window and NO reaction is offered: that window mutates the actor's prepared IWR arrays in place and creating the effect inside it
 * re-prepares them (the adjustment would be wiped, and the restore would write stale entries). Any failure re-applies the bypass once, never plain.
 *
 * A leaf: it imports nothing (#2388). `module.mjs` hands the collaborators over once through `setDamageReactionsCore`, like the other `set*Core` seams.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
let core = null;

export function setDamageReactionsCore(next) {
  core = next ?? null;
}

const totalOf = (damage) => Number(damage?.total ?? damage) || 0;

export async function offerEnemyDamageReactions(combat, attacker, target, args, deps = core, { iwrAdjustments = null, plainBypass = null, onReactionsSkipped = null } = {}) {
  const adjust = Array.isArray(iwrAdjustments) && iwrAdjustments.length ? iwrAdjustments : null;
  const applyBypass = () => (plainBypass ? plainBypass(target.actor, args, adjust) : target.actor.applyDamage(args)); // dmg-reaction: helper the bypass funnel when none was handed in
  const bypass = adjust ? deps?.bypass : null;
  if (adjust && (!bypass || bypass.installed() !== true)) {
    try {
      onReactionsSkipped?.("the applyDamage wrapper is not installed"); // #4294 fills this: the skip is reported by the caller, never thrown from here
    } catch (err) {
      console.error(`${MODULE_ID} | #4263: the reactions-skipped callback failed:`, err?.message ?? err);
    }
    return applyBypass(); // the wrapper-down limit: the bypass, no reaction
  }
  try {
    if (!combat || !attacker || !target?.actor || typeof deps?.resolveAllyProtection !== "function" || typeof deps?.applyDamageWithProtection !== "function") {
      throw new Error("the damage reaction seam is not available for this damage");
    }
    const before = bypass?.keysSeen();
    const protection = await deps.resolveAllyProtection(combat, attacker, target, { allowNpc: true, allowPlayers: true, incomingDamage: totalOf(args?.damage) });
    const sent = bypass ? { ...args, [bypass.key]: adjust } : args;
    const outcome = await deps.applyDamageWithProtection(target.actor, sent, protection);
    if (bypass && !protection?.negate && bypass.keysSeen() === before) {
      console.warn(`${MODULE_ID} | #3546: the applyDamage wrapper did not receive the resistance bypass for ${target.actor?.name ?? "the target"}; the damage landed without it`);
    }
    return outcome;
  } catch (err) {
    console.error(`${MODULE_ID} | #4236: the enemy damage reactions failed, applying the damage plainly:`, err?.message ?? err);
    if (adjust) return applyBypass(); // #4263: the bypass is kept
    return target.actor.applyDamage(args); // dmg-reaction: helper the plain fallback so damage is never lost
  }
}
