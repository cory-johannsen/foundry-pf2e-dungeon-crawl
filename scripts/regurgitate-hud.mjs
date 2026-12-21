/**
 * #2354: Claim Wealth -- "The demon can Interact to regurgitate any number of these items into their hand or onto the
 * ground." A GM-only token HUD button on a token whose actor holds a `stolenItems` record (#1979) opens a list: tick the
 * items, choose hand or ground per row (or "regurgitate all"). `releaseSelected` (stolen-items.mjs) does the release; this
 * file is the control, the 1-action cost and the card. The AI never regurgitates (it only releases on death and teleport).
 *
 * Cost (spec reading, owner review): the Interact is the demon's own action, so it costs 1 action only in a module combat
 * on the demon's own turn (refused with a notice when none is left, nothing released); out of combat, or on another
 * creature's turn, it is free.
 */
import { getAgentTurnState, setAgentTurnState } from "./combat-leaves-2.mjs";
import { isModuleCombat } from "./combat-leaves.mjs";
import { canHold, readStolenRecord, releaseSelected } from "./stolen-items.mjs";
import { combatantForToken } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";
export const REGURGITATE_ACTION = "pf2edc-regurgitate";
const SELECTOR = `[data-action="${REGURGITATE_ACTION}"]`;

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const t = (key) => game.i18n.localize(`PF2EDC.Regurgitate.${key}`);
const tf = (key, data) => game.i18n.format(`PF2EDC.Regurgitate.${key}`, data);

/** One dialog row per record entry: `{ itemId, name, from, holdable }`. */
export function regurgitateRows(record) {
  return (Array.isArray(record) ? record : [])
    .filter((r) => r?.item?._id !== undefined)
    .map((r) => ({ itemId: r.item._id, name: r.item.name ?? "an item", from: r.from?.name ?? "unknown", holdable: canHold(r.item) }));
}

/**
 * The selections for `releaseSelected` from the dialog's reading: `picks[i] = { take, to }` per row, `all` the
 * "Regurgitate all" box (every row, each keeping its own hand/ground choice). Anything but "hand" is the ground.
 */
export function selectionsFromForm(rows, { all = false, picks = [] } = {}) {
  const out = [];
  rows.forEach((row, i) => {
    if (!all && !picks[i]?.take) return;
    out.push({ itemId: row.itemId, to: picks[i]?.to === "hand" ? "hand" : "ground" });
  });
  return out;
}

/** The dialog body: the all box, then a checkbox and a hand/ground select per row. Names are escaped. */
export function regurgitateDialogContent(rows) {
  const lines = rows.map(
    (r, i) =>
      `<div class="form-group"><label><input type="checkbox" name="take-${i}"> ${esc(r.name)} <em>(${esc(r.from)})</em></label>` +
      `<select name="to-${i}"><option value="ground">${esc(t("Ground"))}</option><option value="hand">${esc(t("Hand"))}</option></select></div>`,
  );
  return `<p>${esc(t("Prompt"))}</p><div class="form-group"><label><input type="checkbox" name="all"> ${esc(t("All"))}</label></div>${lines.join("")}`;
}

/** Reads the rendered form (`form.elements`) back into selections. */
export function readRegurgitateForm(rows, elements) {
  const picks = rows.map((_r, i) => ({ take: !!elements?.[`take-${i}`]?.checked, to: elements?.[`to-${i}`]?.value }));
  return selectionsFromForm(rows, { all: !!elements?.all?.checked, picks });
}

/** The default dialog: resolves the selections, or null when it is closed or cancelled. */
async function promptRegurgitate(rows) {
  const DialogV2 = foundry.applications.api.DialogV2;
  const result = await DialogV2.prompt({
    window: { title: t("Title") },
    content: regurgitateDialogContent(rows),
    ok: { label: t("Confirm"), callback: (_event, button) => readRegurgitateForm(rows, button.form.elements) },
    rejectClose: false,
  });
  return Array.isArray(result) ? result : null;
}

/** The module combat holding `token`'s combatant, as `{ combat, combatant }`, or null. */
function combatOf(token) {
  for (const combat of Array.from(game.combats?.contents ?? [])) {
    if (!isModuleCombat(combat)) continue;
    const combatant = combatantForToken(combat, token); // #3495
    if (combatant) return { combat, combatant };
  }
  return null;
}

/** True when the Interact is the demon's own action now: a module combat with the demon as the current combatant. */
const onOwnTurn = (combat, combatant) => !!combat && !!combatant && isModuleCombat(combat) && combat.combatant?.id === combatant.id;

/**
 * Spends the 1 action of the Interact. True with nothing written when it is not the demon's own turn in a module combat;
 * false (nothing written) when it is and `actionsRemaining < 1`; true with the state written otherwise.
 */
export async function spendInteract(combat, combatant) {
  try {
    if (!onOwnTurn(combat, combatant)) return true;
    const state = getAgentTurnState(combat, combatant.id);
    if (!(state.actionsRemaining >= 1)) return false;
    await setAgentTurnState(combat, combatant.id, { ...state, actionsRemaining: state.actionsRemaining - 1 });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2354: spending the Interact action failed:`, err?.message ?? err);
    return false;
  }
}

/** Card lines: where each released item went. */
function cardParts(result) {
  const fell = new Set(result.fellToGround);
  const parts = [];
  for (const name of result.hand) parts.push(tf("CardHand", { item: esc(name) }));
  for (const name of result.ground) parts.push(tf(fell.has(name) ? "CardFell" : "CardGround", { item: esc(name) }));
  return parts;
}

async function postCard(demonName, result, record) {
  try {
    const parts = cardParts(result);
    if (!parts.length) return;
    await ChatMessage.create({ content: `<p>${tf("Card", { name: `<strong>${esc(demonName)}</strong>`, items: parts.join(", ") })}</p>` });
    const gm = globalThis.ChatMessage?.getWhisperRecipients?.("GM")?.map((u) => u.id) ?? [];
    const names = new Set([...result.hand, ...result.ground]);
    const from = record.filter((r) => names.has(r.item?.name)).map((r) => `${esc(r.item.name)} (${esc(r.from?.name ?? "unknown")})`);
    await ChatMessage.create({ content: `<p>${tf("GmCard", { name: esc(demonName), items: from.join(", ") })}</p>`, whisper: gm });
  } catch (err) {
    console.error(`${MODULE_ID} | #2354: posting the regurgitate card failed:`, err?.message ?? err);
  }
}

/**
 * The control: asks which items and where, releases them, spends the action (in combat, on the demon's turn) and posts
 * the card. `token` is the token document. `deps.prompt(rows)` (selections, or null) is the test seam for the dialog.
 * Resolves `{ performed, reason? }`; never throws.
 */
export async function runRegurgitate(token, deps = {}) {
  try {
    if (!game.user?.isGM) return { performed: false, reason: "not-gm" };
    const actor = token?.actor;
    const record = readStolenRecord(actor);
    if (!actor || !record.length) {
      ui.notifications?.warn?.(t("Nothing"));
      return { performed: false, reason: "empty" };
    }
    const found = combatOf(token);
    if (found && onOwnTurn(found.combat, found.combatant) && !(getAgentTurnState(found.combat, found.combatant.id).actionsRemaining >= 1)) {
      ui.notifications?.warn?.(t("NoAction"));
      return { performed: false, reason: "no-action" };
    }
    const selections = await (deps.prompt ?? promptRegurgitate)(regurgitateRows(record));
    if (!Array.isArray(selections) || !selections.length) return { performed: false, reason: "cancelled" };
    const result = await (deps.release ?? releaseSelected)(actor, token, selections);
    const released = result.ground.length + result.hand.length;
    if (!released) {
      ui.notifications?.warn?.(tf("Failed", { error: result.error ?? result.failed.join(", ") ?? "" }));
      return { performed: false, reason: "failed" };
    }
    if (found && !(await spendInteract(found.combat, found.combatant))) {
      ui.notifications?.warn?.(t("NoAction"));
    }
    if (result.error || result.failed.length) ui.notifications?.warn?.(tf("Failed", { error: result.error ?? result.failed.join(", ") }));
    await postCard(actor.name ?? token.name ?? "The creature", result, record);
    return { performed: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #2354: regurgitating failed:`, err?.message ?? err);
    return { performed: false, reason: "error" };
  }
}

/**
 * `renderTokenHUD` handler: the GM-only button, only on a token whose actor has a non-empty `stolenItems` record (any
 * earlier button of ours is removed first, so a re-render never duplicates it). `app.object.document` is the token
 * document; `element` an HTMLElement or jQuery. `overrides.run` / `overrides.deps` are test seams.
 */
export function handleRegurgitateHud(app, element, overrides = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(SELECTOR)?.remove();
    if (!game.user?.isGM) return;
    const token = app?.object?.document;
    if (!token?.actor || !readStolenRecord(token.actor).length) return;
    const label = t("Button");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon";
    button.dataset.action = REGURGITATE_ACTION;
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.innerHTML = '<i class="fa-solid fa-hand-holding"></i>';
    const run = overrides.run ?? (() => runRegurgitate(token, overrides.deps));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void run();
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #2354: regurgitate HUD button failed:`, err?.message ?? err);
  }
}
