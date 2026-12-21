// #3244: a GM-set "willing" signal. Willingness is the table's agreement, so the GM sets it (the API call `setWilling`
// or the token-HUD toggle) and the AI never asks a player mid-turn. One boolean actor flag, read by the abilities whose
// Requirements say "or willing" (the drain family's target test, Extract Memory) and cleared at combat end.
// A leaf module: it imports nothing from the combat core (the combat predicate and GM check are injected), so
// npc-helpless-target.mjs and the grab-save builders can import `isWilling` without a cycle (#2388).

import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
export const WILLING_FLAG = "willing";
export const WILLING_ACTION = "pf2edc-willing-toggle";
export const WILLING_SELECTOR = `button[data-action="${WILLING_ACTION}"]`;

/** True only when the actor's willing flag is exactly `true`; a missing actor or an unreadable flag is false. */
export function isWilling(actor) {
  try {
    return actor?.getFlag?.(MODULE_ID, WILLING_FLAG) === true;
  } catch {
    return false;
  }
}

const gmNow = () => globalThis.game?.user?.isGM === true;

/**
 * GM only: write the flag on `token.actor` (an unlinked token's own synthetic actor, a linked token's base actor).
 * Returns true when written; false for a non-GM, a missing actor or a failure (logged).
 */
export async function setWilling(token, value, { isGM = gmNow, log = console } = {}) {
  try {
    if (!isGM()) return false;
    const actor = token?.actor;
    if (!actor) return false;
    if (value === true) await actor.setFlag(MODULE_ID, WILLING_FLAG, true);
    else await clearFlag(actor, MODULE_ID, WILLING_FLAG, false);
    return true;
  } catch (err) {
    log.error(`${MODULE_ID} | #3244: setting willing failed:`, err?.message ?? err);
    return false;
  }
}

/** `renderTokenHUD` handler: the GM-only Willing toggle. `overrides.run(tokenDoc, value)` is a test seam. */
export function handleWillingHud(app, element, overrides = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(WILLING_SELECTOR)?.remove();
    if (!gmNow()) return;
    const doc = app?.object?.document ?? null;
    if (!doc?.actor) return;
    const label = globalThis.game.i18n.localize("PF2EDC.Willing.ToggleButton");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon";
    button.dataset.action = WILLING_ACTION;
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", isWilling(doc.actor) ? "true" : "false");
    button.innerHTML = '<i class="fa-solid fa-handshake"></i>';
    const run = overrides.run ?? ((tokenDoc, value) => setWilling(tokenDoc, value));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const next = !isWilling(doc.actor);
      void Promise.resolve(run(doc, next)).then(() => {
        button.setAttribute("aria-pressed", isWilling(doc.actor) ? "true" : "false");
        button.classList?.toggle?.("active", isWilling(doc.actor));
      });
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #3244: willing HUD toggle failed:`, err?.message ?? err);
  }
}

/**
 * Clear the flag on every flagged actor of the scene's tokens and the combat's combatants, so a creature is not
 * willing forever (a flagged actor that was not a combatant is swept too). Active GM only, module combats only.
 * Returns the number cleared; never throws. deps: { isModuleCombat, isActiveGm, log }.
 */
export async function clearWillingAtCombatEnd(combat, { isModuleCombat, isActiveGm, log = console } = {}) {
  try {
    if (!combat || !isActiveGm?.() || !isModuleCombat?.(combat)) return 0;
    const actors = new Set();
    for (const c of Array.from(combat.combatants ?? [])) if (c?.actor) actors.add(c.actor);
    for (const t of Array.from(combat.scene?.tokens ?? [])) if (t?.actor) actors.add(t.actor);
    let cleared = 0;
    for (const actor of actors) {
      if (!isWilling(actor)) continue;
      try {
        await clearFlag(actor, MODULE_ID, WILLING_FLAG, false);
        cleared += 1;
      } catch (err) {
        log.error(`${MODULE_ID} | #3244: clearing willing failed:`, err?.message ?? err);
      }
    }
    return cleared;
  } catch (err) {
    log.error(`${MODULE_ID} | #3244: willing sweep failed:`, err?.message ?? err);
    return 0;
  }
}

/** Register the HUD toggle and the combat-end clear. deps: { isModuleCombat, isActiveGm }. */
export function registerWillingHooks(Hooks, deps) {
  Hooks.on("renderTokenHUD", (app, element) => handleWillingHud(app, element));
  Hooks.on("deleteCombat", (combat) => clearWillingAtCombatEnd(combat, deps));
}
