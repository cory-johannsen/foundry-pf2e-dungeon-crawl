/**
 * #3759: a GM opening a hazard actor's sheet sees a collapsed, read-only "Dungeon Crawl GM flags" block listing the module flags that apply to that hazard:
 * each flag's name, shape, example, effect, its current state and the console line to set it. Everything comes from #3678's registry (`HAZARD_FLAGS`,
 * `stateText`, `consoleLineFor`), so the GM card, the README and the sheet cannot drift. It shows only to a GM and only on a hazard that has a reviewed routine
 * row (`routineFor`, injected so this file stays a leaf: hazard-turn.mjs is not imported). The block is inserted as HTML after the routine editor's
 * section (else at the end of `section.content`), is idempotent (a marker attribute) and writes nothing: no inputs, no rolls. A clear is the empty form
 * through `setFlag` (`[]`, `0`), never `unsetFlag` (it does nothing on an unlinked token's actor, #3517). Leaf (#2388): imports only `hazard-flag-hints.mjs`.
 * Every entry point swallows its own errors (a sheet render is never worth a stall).
 *
 * Live shapes: the render hook `renderHazardSheetPF2e(sheet, html)` -- `html` a jQuery-like array (`html[0]` the root) with the sheet's `section.content`
 * (pf2e 8.7.2 templates/actors/hazard/sheet.hbs, read); the routine editor is the section-container holding the editor for `system.details.routine`. The
 * exact editor selector and the root shape are UNVERIFIED-LIVE (the fallback is the end of `section.content`). An unlinked token's actor has `actor.token`
 * and the BASE actor's id; a world actor has `token` null.
 */
import { HAZARD_FLAGS, consoleLineFor, stateText } from "./hazard-flag-hints.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const SHEET_HINT_ATTR = "data-pf2edc-hazard-flags";
const TITLE_KEY = "PF2EDC.Hazard.SheetFlags.Title";
/** The empty form that clears an actor flag through `setFlag` (see the README). A flag with no entry here has no clear line. */
const CLEAR_FORMS = Object.freeze({ channels: "[]", disabledParts: "0" });

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function titleText() {
  try {
    const loc = globalThis.game?.i18n?.localize?.(TITLE_KEY);
    if (typeof loc === "string" && loc !== TITLE_KEY) return loc;
  } catch { /* the English words */ }
  return "Dungeon Crawl GM flags";
}

const lineFor = (entry, actor, example) => {
  const tokenId = actor?.token?.id;
  if (tokenId) return consoleLineFor({ ...entry, example }, tokenId);
  return `game.actors.get(${JSON.stringify(String(actor?.id))}).setFlag("${MODULE_ID}", "${entry.key}", ${example})`;
};

/** The block for `actor`: "" when no actor-scoped registry flag lists this hazard. Never throws. */
export function hazardSheetHintHtml(actor) {
  try {
    const entries = HAZARD_FLAGS.filter((e) => e.hazards.includes(actor?.name));
    if (!entries.length) return "";
    const parts = entries.map((entry) => {
      if (entry.scope === "token") {
        return `<p><em>Token flag <code>${esc(entry.key)}</code>:</em> ${esc(entry.shape)} (${esc(entry.effect)}). Set it from the token HUD button on the part's token (#3689).</p>`;
      }
      const state = stateText(entry, actor);
      const clear = CLEAR_FORMS[entry.key];
      return `<p><em>GM flag <code>${esc(entry.key)}</code>:</em> ${esc(entry.shape)} (${esc(entry.effect)}).${state ? ` <strong>${esc(state)}</strong>.` : ""}</p>`
        + `<p>Set: <code>${esc(lineFor(entry, actor, entry.example))}</code></p>`
        + (clear === undefined ? "" : `<p>Clear: <code>${esc(lineFor(entry, actor, clear))}</code></p>`);
    });
    return `<details ${SHEET_HINT_ATTR}><summary>${esc(titleText())}</summary>${parts.join("")}</details>`;
  } catch (err) {
    console.error(`${MODULE_ID} | #3759: building the hazard sheet block failed:`, err?.message ?? err);
    return "";
  }
}

/**
 * `renderHazardSheetPF2e`: adds the block once, for a GM, on a hazard with a reviewed routine row. `deps = { routineFor, isGM? }`. Returns whether a block was
 * added. Never throws.
 */
export function renderHazardSheetHint(sheet, html, deps = {}) {
  try {
    const isGM = (deps.isGM ?? (() => globalThis.game?.user?.isGM))();
    if (!isGM) return false;
    const actor = sheet?.actor;
    if (!actor || !deps.routineFor?.(actor)) return false;
    const root = html?.[0] ?? html ?? sheet?.element;
    if (!root?.querySelector || root.querySelector(`[${SHEET_HINT_ATTR}]`)) return false;
    const block = hazardSheetHintHtml(actor);
    if (!block) return false;
    const editor = root.querySelector('[data-target="system.details.routine"], [data-edit="system.details.routine"], [name="system.details.routine"]');
    const section = editor?.closest?.(".section-container");
    if (section?.insertAdjacentHTML) { section.insertAdjacentHTML("afterend", block); return true; }
    const content = root.querySelector("section.content");
    if (content?.insertAdjacentHTML) { content.insertAdjacentHTML("beforeend", block); return true; }
    return false;
  } catch (err) {
    console.error(`${MODULE_ID} | #3759: the hazard sheet block failed:`, err?.message ?? err);
    return false;
  }
}
