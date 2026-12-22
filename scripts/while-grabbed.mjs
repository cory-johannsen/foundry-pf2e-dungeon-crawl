/**
 * #2371: ends every module effect that lasts "only while the creature is Grabbed or Restrained". An effect says so with
 * `flags.pf2e-dungeon-crawl.saveOutcome.whileGrabbed === true` (the Remaining Air that `createRemainingAir(actor, { whileGrabbed: true })`
 * makes, Smothering Grasp's Blinded effect, and a suffocation marker that began from such air; see breath-hooks.mjs `dropToZero`). Until
 * now only the turn-end air tick (save-outcome-hooks.mjs `tickAir`) looked at the flag; this sweep also runs the moment the last Grabbed or
 * Restrained condition is deleted, so the effects do not wait for the victim's turn end.
 *
 * Only flagged effects are ever deleted: another source's Blinded, a Drown air effect and an unflagged suffocation marker are untouched.
 * The Unconscious that suffocation applied is a condition, not an effect, and stays (RAW: waking is not part of the grapple).
 *
 * Imports no combat module (#2388); every Foundry call is on the actor passed in, and `deps` defaults to the live world.
 */
import { markModuleDeletion } from "./breath-hooks.mjs";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

const MODULE_ID = "pf2e-dungeon-crawl";
const GRAB_SLUGS = Object.freeze(["grabbed", "restrained"]);
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
const stateOf = (effect) => effect?.flags?.[MODULE_ID]?.saveOutcome ?? {};

/** The effects on `actor` flagged `saveOutcome.whileGrabbed === true`. */
export function whileGrabbedEffects(actor) {
  return (actor?.itemTypes?.effect ?? []).filter((e) => stateOf(e).whileGrabbed === true);
}

const isHeld = (actor) => GRAB_SLUGS.some((slug) => troopHasCondition(actor, slug));

/**
 * When `actor` has neither Grabbed nor Restrained, deletes every whileGrabbed effect on it (marked as a module deletion so the air-restore
 * hook does not read it as an expiry) and announces once through `announce(html)`. A creature still held, or with no flagged effect, is a
 * no-op. Returns `{ removed }`; never throws.
 */
export async function sweepWhileGrabbed(actor, { announce = null } = {}) {
  const none = { removed: 0 };
  try {
    if (!actor || isHeld(actor)) return none;
    const effects = whileGrabbedEffects(actor);
    const ids = effects.map((e) => e.id).filter(Boolean);
    if (!ids.length) return none;
    const suffocated = effects.some((e) => stateOf(e).kind === "suffocating");
    markModuleDeletion(ids);
    await actor.deleteEmbeddedDocuments("Item", ids);
    if (typeof announce === "function") {
      try {
        const rest = suffocated ? " The suffocation ends, but the Unconscious it caused stays: the GM wakes the creature." : "";
        await announce(`<p><strong>${esc(actor.name ?? "The creature")}</strong> is no longer Grabbed or Restrained: the effects that lasted only while it was held end.${rest}</p>`);
      } catch (err) {
        console.error(`${MODULE_ID} | #2371: announcing the end of the hold failed:`, err?.message ?? err);
      }
    }
    return { removed: ids.length };
  } catch (err) {
    console.error(`${MODULE_ID} | #2371: ending the whileGrabbed effects failed:`, err?.message ?? err);
    return none;
  }
}

const defaultIsGm = () => !!globalThis.game?.users?.activeGM?.isSelf;
const defaultAnnounce = (html) => globalThis.ChatMessage?.create?.({ content: html });
const defaultDefer = (fn) => setTimeout(fn, 0);

/**
 * deleteItem handler: a Grabbed or Restrained condition item deleted from an actor sweeps that actor after one tick, so a swap from Grabbed
 * to Restrained (a delete, then a create) is not read as a release. Active GM only. Never throws.
 */
function handleConditionDeleted(item, deps) {
  try {
    if (item?.type !== "condition" || !GRAB_SLUGS.includes(item.slug)) return;
    if (!(deps.isActiveGm ?? defaultIsGm)()) return;
    const actor = item.actor ?? item.parent;
    if (!actor) return;
    (deps.defer ?? defaultDefer)(() => sweepWhileGrabbed(actor, { announce: deps.announce ?? defaultAnnounce }));
  } catch (err) {
    console.error(`${MODULE_ID} | #2371: the while-grabbed hook failed:`, err?.message ?? err);
  }
}

/** Registers the deleteItem listener. module.mjs calls this through safeRegister; `deps` default to the live world. */
export function registerWhileGrabbedHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("deleteItem", (item) => handleConditionDeleted(item, deps));
}
