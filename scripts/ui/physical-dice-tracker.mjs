/**
 * #2863: the GM's "waiting for <player>'s dice" line on the combat tracker, with an "Override: roll digitally" button. Read-only display
 * of `pendingPhysicalRolls()`; the button calls `overridePendingRoll`. Only the GM sees it. Every handler swallows and logs its own errors.
 */
import { pendingPhysicalRolls, overridePendingRoll, setPendingListener } from "../roll-for-actor.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const CLASS = "pf2edc-physical-dice";

const defaultText = () => ({
  format: (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key,
  localize: (key) => globalThis.game?.i18n?.localize?.(key) ?? key,
});

/** Replaces the tracker's physical-dice line: one row per pending roll, none when nothing is pending or the viewer is not the GM. */
export function renderPhysicalDiceLine(root, { isGm, format, localize, override = overridePendingRoll } = {}) {
  const text = format && localize ? { format, localize } : defaultText();
  root.querySelectorAll?.(`.${CLASS}`).forEach((el) => el.remove());
  if (!isGm) return;
  const pending = pendingPhysicalRolls();
  if (!pending.length) return;
  const box = root.ownerDocument.createElement("div");
  box.className = CLASS;
  for (const p of pending) {
    const row = root.ownerDocument.createElement("div");
    const label = root.ownerDocument.createElement("span");
    label.textContent = text.format("PF2EDC.PhysicalDice.Waiting", { user: p.userName, actor: p.actorName });
    const button = root.ownerDocument.createElement("button");
    button.type = "button";
    button.dataset.physicalDiceOverride = p.id;
    button.textContent = text.localize("PF2EDC.PhysicalDice.Override");
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      override(p.id);
    });
    row.append(label, button);
    box.append(row);
  }
  root.prepend(box);
}

/** Hooks the tracker render, and re-renders the tracker whenever the pending list changes. */
export function registerPhysicalDiceTracker({ hooks = globalThis.Hooks, isGm = () => globalThis.game?.user?.isGM === true, rerender = () => globalThis.ui?.combat?.render?.(), ...text } = {}) {
  hooks.on("renderCombatTracker", (_app, element) => {
    try {
      const root = typeof element?.querySelectorAll === "function" ? element : element?.[0];
      if (root) renderPhysicalDiceLine(root, { isGm: isGm(), ...text });
    } catch (err) {
      console.error(`${MODULE_ID} | #2863: the physical-dice tracker line failed:`, err?.message ?? err);
    }
  });
  setPendingListener(() => {
    if (isGm()) rerender();
  });
}
