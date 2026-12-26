import { routineFor } from "./hazard-turn.mjs";
import { PART_DISABLED_FLAG, ACTIONS_PER_PART, bindParts, liveParts, actionBudget } from "./hazard-parts.mjs";
import { siblingPartCombatant } from "./hazard-part-placement.mjs";

// #3689: a token HUD button that marks a hazard part disabled (the `hazardPartDisabled` token flag the routine already reads) and back, instead of a README
// macro. The GM judges the disable check (Thievery, Religion, Dispel Magic); this records the outcome, ROLLS NOTHING and whispers the live-part count. No
// status marker: the live read found no neutral core status (the defeated status would mark the part's combatant defeated; dying, paralyzed and
// unconscious carry rules effects), so the button's own toggled state and the whisper are the whole control. Leaf (#2388): never touches dungeon-combat.mjs.
// Live shapes: `renderTokenHUD(app, element)` with `app.object.document` the token document and `element` an HTMLElement (Foundry 14 ApplicationV2; jQuery
// tolerated as `element[0]`) -- UNVERIFIED-LIVE; the flag is the token flag `pf2e-dungeon-crawl.hazardPartDisabled`, read with `getFlag`.
const MODULE_ID = "pf2e-dungeon-crawl";
export const PART_HUD_ACTION = "pf2edc-part-disable";
const SELECTOR = `[data-action="${PART_HUD_ACTION}"]`;

const KEY = "PF2EDC.Hazard.PartHud";
const t = (key) => game.i18n.localize(`${KEY}.${key}`);
const tf = (key, data) => game.i18n.format(`${KEY}.${key}`, data);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const isDisabled = (token) => (token?.getFlag?.(MODULE_ID, PART_DISABLED_FLAG) ?? token?.flags?.[MODULE_ID]?.[PART_DISABLED_FLAG]) === true;
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nameOf = (token) => esc(token?.name ?? token?.id ?? "the part"); // for a whisper (HTML)

/** The button's title: the action to take on an enabled part, the state and the way back on a disabled one. */
export function partHudTitle(row, disabled) {
  const name = row?.parts?.name ?? "part";
  return disabled ? tf("Disabled", { name }) : tf("Disable", { name, actions: ACTIONS_PER_PART });
}

/** The hazard's anchor token (the one that carries its combatant): the part's own combatant token, else a sibling part's, else the part itself. */
function anchorFor(token, combatants) {
  const scene = token.parent;
  const own = listOf(combatants).find((c) => (c.tokenId ?? c.token?.id) === token.id);
  if (own) return token;
  const sibling = siblingPartCombatant(scene, token, listOf(combatants));
  return sibling?.token ?? listOf(scene?.tokens).find((x) => x.id === (sibling?.tokenId ?? null)) ?? token;
}

/**
 * Flips the part's `hazardPartDisabled` flag and whispers the GM what is left. Never throws. `{ disabled, live?, total? }` (the counts only when the
 * hazard's parts bind), `{ disabled: false, error: true }` when the write failed (a GM whisper says so). `deps`: `table` (the routine table), `whisper`.
 */
export async function togglePartDisabled(token, deps = {}) {
  const was = isDisabled(token);
  try {
    if (was) await token.unsetFlag(MODULE_ID, PART_DISABLED_FLAG);
    else await token.setFlag(MODULE_ID, PART_DISABLED_FLAG, true);
  } catch (err) {
    console.error(`${MODULE_ID} | #3689: marking ${nameOf(token)} failed:`, err?.message ?? err);
    await whisper(tf("Failed", { token: nameOf(token) }), deps);
    return { disabled: was, error: true };
  }
  const disabled = !was;
  let counts = null;
  try {
    const row = routineFor(token.actor, deps.table);
    const combatants = (deps.combat ?? globalThis.game?.combat)?.combatants;
    const parts = row?.parts ? bindParts(token.parent, anchorFor(token, combatants), { count: row.parts.count, combatants: listOf(combatants) }) : null;
    if (parts) {
      const opts = { lostWhen: row.parts.lostWhen };
      counts = { live: liveParts(parts, opts).length, total: parts.length, actions: actionBudget(parts, ACTIONS_PER_PART, opts) };
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3689: counting the live parts failed:`, err?.message ?? err);
  }
  const key = disabled ? "Whisper" : "WhisperEnabled";
  await whisper(counts ? tf(key, { token: nameOf(token), ...counts }) : tf(disabled ? "WhisperNoCount" : "WhisperNoCountEnabled", { token: nameOf(token) }), deps);
  return { disabled, ...(counts ? { live: counts.live, total: counts.total } : {}) };
}

async function whisper(content, deps) {
  try {
    if (deps.whisper) return await deps.whisper(content);
    const gm = globalThis.ChatMessage?.getWhisperRecipients?.("GM")?.map((u) => u.id) ?? [];
    await globalThis.ChatMessage?.create?.({ content: `<p>${content}</p>`, whisper: gm });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3689: the GM whisper failed:`, err?.message ?? err);
  }
}

/**
 * `renderTokenHUD` handler: the GM-only button on a token whose actor's reviewed routine row has `parts` (any earlier button of ours is removed first, so
 * a re-render never duplicates it). `app.object.document` is the token document; `element` an HTMLElement or jQuery. `overrides.run` / `overrides.deps`
 * are test seams. Never throws.
 */
export function handlePartDisableHud(app, element, overrides = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(SELECTOR)?.remove();
    if (!game.user?.isGM) return;
    const token = app?.object?.document;
    if (!token?.actor) return;
    const row = routineFor(token.actor, overrides.deps?.table);
    if (!row?.parts) return;
    const disabled = isDisabled(token);
    const title = partHudTitle(row, disabled);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `control-icon${disabled ? " active" : ""}`;
    button.dataset.action = PART_HUD_ACTION;
    button.setAttribute("title", title);
    button.setAttribute("aria-label", title);
    button.innerHTML = '<i class="fa-solid fa-ban"></i>';
    const run = overrides.run ?? (() => togglePartDisabled(token, overrides.deps));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void run();
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #3689: part-disable HUD button failed:`, err?.message ?? err);
  }
}
