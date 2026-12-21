/**
 * #3294: the GM's correction buttons on the Sound Mimicry and Luring Cry cards (sound-mimicry.mjs, #2765).
 *
 * The AI rolls the moment it acts, so a card posted after the roll cannot change that roll and the module cannot pause an AI turn to ask first. The
 * buttons are therefore CORRECTIONS that re-evaluate the roll already made, from the total and natural stored in the card's message flag:
 *  - Sound Mimicry card, "+4: it has listened for at least 10 minutes": re-runs `degreeVsDc(total + 4, dc, natural)` for each listener not yet deceived
 *    (a natural 20 or 1 still moves the degree) and adds the newly deceived ones to the combat record. It works only while the record is unspent.
 *  - Luring Cry card, one "name spoken: -2" button per creature: the save against DC +2 (a -2 circumstance penalty is exactly a DC 2 higher). A creature
 *    that succeeded and now fails gets the failure Luring Cry applies (sound-mimicry.mjs `applyLuringFailure`) and loses its 24-hour immunity; one that
 *    already failed is left alone. Either way the button then reads "used".
 * GM only: the buttons render for the GM and the click checks again. Idempotent: the card records what was used, and the failure is applied once.
 * The two actor flags (soundMimicryListened, luringCrySpeaksNames) stay as the standing pre-use defaults (sound-mimicry.mjs).
 *
 * The rules (`reevaluateListened`, `reevaluateName`) are pure. The click handlers take their collaborators as `deps`, so this file never imports the
 * combat core (#2388): `{ isGm(), combatById(id), notify(text), t(key, data), core: { degreeVsDc, applyDegree, createEffect, setImmunity } }`.
 * sound-mimicry.mjs reaches this file through `setSoundMimicryHost` (module.mjs registers `postMimicryCard` and `lastSaveRollOf`), so no import cycle.
 */
import { soundMimicryEntryFor, soundMimicryRecord, applyLuringFailure, SOUND_MIMICRY_FLAG } from "./sound-mimicry.mjs";
import { getCreatureLog, lastActionWas } from "./creature-events.mjs";
import { immunityKey } from "./immunity-effect.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const CARD_KEY = "soundMimicryCard";
export const LISTENED_BONUS = 4;
const LISTENED_USED = "listened";
const SUCCESSES = new Set(["success", "criticalSuccess"]);
const DEFAULTS = {
  ListenedButton: "+4: it has listened for at least 10 minutes",
  NameButton: "{name}: name spoken, -2",
  Spent: "spent",
  Used: "used",
};

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The localized text for a card key, with its English default when the i18n key is missing. */
function text(key, data = {}, t = null) {
  const full = `PF2EDC.SoundMimicry.${key}`;
  let out = null;
  try {
    out = t ? t(full, data) : (Object.keys(data).length ? globalThis.game?.i18n?.format?.(full, data) : globalThis.game?.i18n?.localize?.(full));
  } catch {
    out = null;
  }
  if (typeof out === "string" && out && out !== full) return out;
  return String(DEFAULTS[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => data[k] ?? "");
}

// --- the pure rules ---------------------------------------------------------------------------------------------------------------------

/**
 * Re-runs the Deception total with the +4 bonus against each listener's Will DC. `listeners` is `[{ id, dc }]`, `deceivedIds` the ids already deceived
 * (never added twice). `addedIds` are those not yet deceived whose degree is now a success of the check (>= 2). `degreeVsDc(total, dc, natural)` shifts
 * the degree by a natural 20 or 1.
 */
export function reevaluateListened({ total, natural = null, listeners = [], deceivedIds = [] } = {}, degreeVsDc) {
  const done = new Set(list(deceivedIds));
  const addedIds = [];
  if (!Number.isFinite(total)) return { addedIds };
  for (const l of list(listeners)) {
    if (!l || done.has(l.id) || !Number.isFinite(l.dc)) continue;
    if (degreeVsDc(total + LISTENED_BONUS, l.dc, natural) >= 2 && !addedIds.includes(l.id)) addedIds.push(l.id);
  }
  return { addedIds };
}

/**
 * Re-reads one creature's save against DC `dc + nameDcBonus` (the -2 circumstance penalty for a spoken name is exactly a DC 2 higher). `flips` is true
 * when the creature succeeded (`succeeded`, default: its degree at `dc`) and now fails (degree <= 1). A creature that already failed never flips.
 */
export function reevaluateName({ total, natural = null, dc, nameDcBonus, succeeded } = {}, degreeVsDc) {
  if (!Number.isFinite(total) || !Number.isFinite(dc) || !Number.isFinite(nameDcBonus)) return { flips: false };
  const was = typeof succeeded === "boolean" ? succeeded : degreeVsDc(total, dc, natural) >= 2;
  return { flips: was && degreeVsDc(total, dc + nameDcBonus, natural) <= 1 };
}

/** A save's `{ total, natural }` from the newest chat message whose speaker is `actor`'s (pf2e's save card), or null. `naturalOf(roll)` reads the d20. */
export function lastSaveRollOf(messages, actor, naturalOf) {
  try {
    const all = list(messages);
    for (let i = all.length - 1; i >= 0; i--) {
      const m = all[i];
      const speaker = m?.speaker?.actor ?? m?.speakerActor?.id ?? null;
      if (!m?.rolls?.[0] || (actor?.id && speaker && speaker !== actor.id)) continue;
      const total = m.rolls[0].total;
      if (!Number.isFinite(total)) return null;
      const natural = naturalOf?.(m.rolls[0]);
      return { total, natural: Number.isInteger(natural) ? natural : null };
    }
  } catch {
    // an unreadable chat log: the card simply carries no roll
  }
  return null;
}

// --- the card ---------------------------------------------------------------------------------------------------------------------------

/** The stored card of `message` (a plain object at `flags["pf2e-dungeon-crawl"].soundMimicryCard`), or null. */
export function cardOf(message) {
  const card = message?.flags?.[MODULE_ID]?.[CARD_KEY];
  return isObj(card) ? card : null;
}

const usedOf = (card) => list(card?.used);

/** The card's HTML, from its stored state. A used control reads "used"; one that cannot apply (a bonus already in, the name already in the DC) has none. */
export function buildCardContent(card, t = null) {
  const used = usedOf(card);
  if (card.kind === "soundMimicry") {
    const rows = list(card.listeners).map((l) => `<li>${esc(l.name ?? l.id)} (Will DC ${esc(l.dc)}): ${l.deceived ? "deceived" : "not deceived"}</li>`).join("");
    const control = card.listenedApplied ? "" : used.includes(LISTENED_USED)
      ? `<p><em>${esc(text("Used", {}, t))}</em></p>`
      : `<p><button type="button" data-sm-action="listened">${esc(text("ListenedButton", {}, t))}</button></p>`;
    return `<p><strong>Sound Mimicry</strong>: Deception ${esc(card.total)}${card.natural != null ? ` (natural ${esc(card.natural)})` : ""}</p><ul>${rows}</ul>${control}`;
  }
  const rows = list(card.targets).map((tg) => {
    const done = used.includes(tg.id);
    const control = card.named ? "" : done
      ? ` <em>${esc(text("Used", {}, t))}</em>`
      : ` <button type="button" data-sm-action="name" data-target-id="${esc(tg.id)}">${esc(text("NameButton", { name: tg.name ?? tg.id }, t))}</button>`;
    return `<li>${esc(tg.name ?? tg.id)} (Will DC ${esc(tg.dc)}): ${esc(tg.outcome)}${control}</li>`;
  }).join("");
  return `<p><strong>Luring Cry</strong></p><ul>${rows}</ul>`;
}

/** Posts the card, whispered to the GMs, with its state in the message flag. `host.t` is an optional localizer (a test seam). Never throws. */
export async function postMimicryCard(card, host = {}) {
  try {
    const gm = (globalThis.ChatMessage.getWhisperRecipients?.("GM") ?? []).map((u) => u.id);
    await globalThis.ChatMessage.create({ content: buildCardContent(card, host.t), whisper: gm, flags: { [MODULE_ID]: { [CARD_KEY]: card } } });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3294: posting the ${card?.kind} card failed:`, err?.message ?? err);
    return false;
  }
}

/** Writes the card back to its message (the state in the flag, the content from it). */
async function saveCard(message, card, deps) {
  await message.update({ content: buildCardContent(card, deps.t), flags: { [MODULE_ID]: { [CARD_KEY]: card } } });
}

/** Clicks in flight on THIS client (a double fire before the first claim reaches the document); another GM's client is covered by the claim and the carried record. */
const BUSY = new Set();
async function once(key, run) {
  if (BUSY.has(key)) return { status: "used" };
  BUSY.add(key);
  try {
    return await run();
  } finally {
    BUSY.delete(key);
  }
}

const combatantIn = (combat, id) => list(combat?.combatants).find((c) => c?.id === id) ?? null;

/**
 * Whether the Sound Mimicry card's record is spent. A record is the caster's of that round, else the card is spent. With NO record, only a card whose
 * Sound Mimicry deceived nobody (it wrote none) can still be corrected, and only while that action stands: same round, the caster's turn, and its last
 * logged action still Sound Mimicry.
 */
export function listenedIsSpent(card, combat) {
  if (!combat) return true;
  const record = soundMimicryRecord(combat);
  if (record) return !(record.casterId === card.casterId && record.round === card.round);
  const standing = card.nobodyDeceived === true && (combat.round ?? 0) === card.round && combat.combatant?.id === card.casterId
    && lastActionWas(getCreatureLog(combat, card.casterId), { kind: "ability", name: "Sound Mimicry" });
  return !standing;
}

/** The "+4" button. Returns `{ status: "refused" | "none" | "used" | "spent" | "applied", addedIds? }`. Never throws. */
export const onListenedButton = (message, deps) => once(`${message?.id}|listened`, () => runListened(message, deps));
async function runListened(message, deps) {
  try {
    if (deps.isGm?.() !== true) return { status: "refused" };
    const card = cardOf(message);
    if (!card || card.kind !== "soundMimicry" || card.listenedApplied) return { status: "none" };
    if (usedOf(card).includes(LISTENED_USED)) return { status: "used" };
    const combat = deps.combatById?.(card.combatId) ?? null;
    if (listenedIsSpent(card, combat)) {
      deps.notify?.(text("Spent", {}, deps.t));
      return { status: "spent" };
    }
    const record = soundMimicryRecord(combat);
    const deceivedIds = list(record?.deceivedIds);
    const { addedIds } = reevaluateListened({ total: card.total, natural: card.natural, listeners: list(card.listeners).map(({ id, dc }) => ({ id, dc })), deceivedIds }, deps.core.degreeVsDc);
    // claim the click on the card first: a second click (or a second GM) then reads "used" and adds nobody twice
    await saveCard(message, { ...card, used: [...usedOf(card), LISTENED_USED], listeners: list(card.listeners).map((l) => (addedIds.includes(l.id) ? { ...l, deceived: true } : l)) }, deps);
    if (addedIds.length) await combat.setFlag(MODULE_ID, SOUND_MIMICRY_FLAG, { casterId: card.casterId, round: card.round, deceivedIds: [...deceivedIds, ...addedIds] });
    return { status: "applied", addedIds };
  } catch (err) {
    console.error(`${MODULE_ID} | #3294: the +4 button failed:`, err?.message ?? err);
    return { status: "error" };
  }
}

/** Removes the creature's 24-hour immunity to this Luring Cry: the record (combat and actor flags, set to expired) and the display effect. */
async function removeImmunity(combat, caster, item, target, deps) {
  await deps.core.setImmunity?.(combat, item.id, target.id, 0);
  const key = immunityKey(caster.actor, item);
  const ids = list(target.actor?.itemTypes?.effect).filter((e) => e?.flags?.[MODULE_ID]?.immunityMirror?.key === key).map((e) => e.id);
  if (ids.length) await target.actor.deleteEmbeddedDocuments("Item", ids);
}

/** The "name spoken: -2" button for `targetId`. Returns `{ status: "refused" | "none" | "used" | "spent" | "unchanged" | "applied" | "error" }`. Never throws. */
export const onNameButton = (message, targetId, deps) => once(`${message?.id}|name|${targetId}`, () => runName(message, targetId, deps));
async function runName(message, targetId, deps) {
  try {
    if (deps.isGm?.() !== true) return { status: "refused" };
    const card = cardOf(message);
    const tg = list(card?.targets).find((x) => x?.id === targetId);
    if (!card || card.kind !== "luringCry" || !tg || card.named) return { status: "none" };
    if (usedOf(card).includes(targetId)) return { status: "used" };
    const combat = deps.combatById?.(card.combatId) ?? null;
    const caster = combatantIn(combat, card.casterId);
    const target = combatantIn(combat, targetId);
    const item = list(caster?.actor?.items).find((i) => i?.id === card.itemId) ?? null;
    const entry = item ? soundMimicryEntryFor(item) : null;
    if (!combat || !caster || !target || !item || entry?.kind !== "luringCry") {
      deps.notify?.(text("Spent", {}, deps.t));
      return { status: "spent" };
    }
    if (!Number.isFinite(tg.total)) {
      deps.notify?.("The save roll was not recorded; resolve the spoken name by hand.");
      return { status: "none" };
    }
    const { flips } = reevaluateName({ total: tg.total, natural: tg.natural, dc: tg.dc, nameDcBonus: entry.nameDcBonus, succeeded: SUCCESSES.has(tg.outcome) }, deps.core.degreeVsDc);
    const next = { ...card, used: [...usedOf(card), targetId], targets: list(card.targets).map((x) => (x.id === targetId && flips ? { ...x, outcome: "failure" } : x)) };
    await saveCard(message, next, deps); // claimed first: a second click, or a second GM, reads "used"
    if (!flips) return { status: "unchanged" };
    // the failure goes on once: a creature that already carries this caster's record (a second GM got there first) is left as it is
    const carries = list(target.actor?.itemTypes?.effect).some((e) => e?.flags?.[MODULE_ID]?.ongoing?.key === entry.key && e.flags[MODULE_ID].ongoing.sourceCombatantId === caster.id);
    if (carries) return { status: "unchanged" };
    await removeImmunity(combat, caster, item, target, deps);
    await applyLuringFailure(combat, caster, item, entry, target, tg.dc + entry.nameDcBonus, deps.core);
    return { status: "applied" };
  } catch (err) {
    console.error(`${MODULE_ID} | #3294: the name button failed:`, err?.message ?? err);
    return { status: "error" };
  }
}

/** renderChatMessageHTML: binds the card's buttons (GM client only; a non-GM sees none). A spent control reads "spent" and does nothing. */
export function bindSoundMimicryCard(message, html, deps) {
  const card = cardOf(message);
  if (!card) return;
  const root = html?.querySelectorAll ? html : html?.[0];
  if (!root?.querySelectorAll) return;
  const buttons = Array.from(root.querySelectorAll("button[data-sm-action]"));
  for (const button of buttons) {
    if (deps.isGm?.() !== true) {
      button.remove?.();
      continue;
    }
    const kind = button.dataset?.smAction ?? button.getAttribute?.("data-sm-action");
    const targetId = button.dataset?.targetId ?? button.getAttribute?.("data-target-id");
    if (kind === "listened" && listenedIsSpent(card, deps.combatById?.(card.combatId) ?? null)) {
      button.disabled = true;
      button.textContent = text("Spent", {}, deps.t);
      continue;
    }
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      const result = kind === "listened" ? await onListenedButton(message, deps) : await onNameButton(message, targetId, deps);
      if (result.status === "spent") button.textContent = text("Spent", {}, deps.t);
      else if (result.status === "none" || result.status === "error" || result.status === "refused") button.disabled = false;
    });
  }
}
