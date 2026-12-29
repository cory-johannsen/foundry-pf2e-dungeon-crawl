/**
 * #3546: Crush Chitin's resistance bypass (#2023, "ignore the first 5 of a resistance"), applied to one applyDamage call.
 *
 * Wrapping `actor.applyDamage` in the #1052 adjust-call-restore window (iwr-adjustments.mjs `withIwrAdjustments`) works only when applyDamage reaches
 * pf2e's `applyIWR` synchronously. The #963 wrapper (reaction-intercept.mjs) installed on the document class awaits `interceptDamage` first, so the window
 * closed before the system read the arrays: a silent no-op live. With the wrapper up, the adjustment rides in the applyDamage args as the one-shot
 * `pf2edcIwr` key (the #3329 path): the wrapper reads it inside its own window, right before the original, holds the view until the original settles
 * and strips the key before pf2e sees the args. Without the wrapper, the plain window is still correct (nothing yields before the system reads).
 * The installer's own record says whether the wrapper is up (a marker on the outer function can be hidden by libWrapper), and the wrapper's key count
 * proves the key arrived; a call that sent it and saw no count move is warned, because the damage then landed without the bypass.
 * A leaf: imports only iwr-adjustments.mjs and damage-wrapper-state.mjs.
 */
import { withIwrAdjustments } from "./iwr-adjustments.mjs";
import { IWR_ARGS_KEY, isDamageWrapperInstalled, iwrKeysSeen } from "./damage-wrapper-state.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * Applies `args` (an applyDamage argument object) to `actor` with `adjustments` (resistanceReduction entries) in force for this call only.
 * `deps`: `wrapperInstalled()` and `keysSeen()` (tests). Returns `{ viaKey, keyReceived }`.
 */
export async function applyDamageWithResistanceBypass(actor, args, adjustments, { wrapperInstalled = isDamageWrapperInstalled, keysSeen = iwrKeysSeen } = {}) {
  if (wrapperInstalled() === true) {
    const before = keysSeen();
    await actor.applyDamage({ ...args, [IWR_ARGS_KEY]: adjustments }); // dmg-reaction: helper the IWR bypass funnel
    const keyReceived = keysSeen() !== before;
    if (!keyReceived) console.warn(`${MODULE_ID} | #3546: the applyDamage wrapper did not receive the resistance bypass for ${actor?.name ?? "the target"} (another module's wrapper may be bypassing it): the damage landed without it.`);
    return { viaKey: true, keyReceived };
  }
  await withIwrAdjustments(actor, args, (a) => actor.applyDamage(a), { adjustments }); // dmg-reaction: helper the IWR bypass funnel
  return { viaKey: false, keyReceived: false };
}
