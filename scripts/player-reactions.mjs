// Player reaction prompts (#1386): the Foundry-free core. When an AI actor's
// action fires a reaction trigger for a player-owned party actor, the owner
// gets a chat card (Use / Decline); the AI action awaits the answer. This
// module holds the pure parts: who is prompted, the prompt registry (open /
// answer / expire / cancel, idempotent, injectable timers), the authorization
// check, the card HTML and the click-action lookup.

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * Active, non-GM users with OWNER permission on `actor`, or `[]` when the
 * actor is not eligible to be prompted (not a party actor, AI-controlled, or
 * the trigger source is not an AI action). `isGmLess` is accepted but does not
 * change the result: a connected owner can still answer in a GM-less run.
 */
export function playerReactionOwners(
  actor,
  { users = [], aiControlledIds = [], isGmLess = false, partyIds = [], sourceIsAi = true, scratchPlayerIds = [] } = {},
) {
  void isGmLess;
  if (!actor || !sourceIsAi) return [];
  const has = (list, id) => (Array.isArray(list) ? list.includes(id) : !!list?.has?.(id));
  if (!has(partyIds, actor.id) && !has(scratchPlayerIds, actor.id)) return []; // #4380: a flagged zz scratch clone (inert outside a held zz scene)
  if (has(aiControlledIds, actor.id)) return [];
  const list = Array.isArray(users) ? users : [...(users ?? [])];
  return list.filter((u) => u?.active && !u.isGM && actor.testUserPermission?.(u, "OWNER"));
}

let scratchPlayerResolver = null;

/** #4380: module.mjs registers the resolver (reactor combatant -> the actor ids that are scratch player characters); the combat leaves cannot import the scratch modules (a cycle). */
export function setScratchPlayerResolver(fn) {
  scratchPlayerResolver = typeof fn === "function" ? fn : null;
}

/** #4380: the scratch player actor ids for `reactor` (a combatant); `[]` with no resolver or when it throws. */
export function scratchPlayerIdsFor(reactor) {
  try {
    const ids = scratchPlayerResolver?.(reactor);
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

import { makeDeadline, countdownHtml, tickDeadlines, startDeadlineTicker } from "./dialog-deadline.mjs"; // #4376

export const DEFAULT_PLAYER_REACTION_TIMEOUT_S = 30;
export const MIN_PLAYER_REACTION_TIMEOUT_S = 5;

/** The prompt timeout in ms from the raw world setting: at least 5 s, 30 s
 * on a non-number. */
export function playerReactionTimeoutMs(raw) {
  const n = Number(raw);
  const seconds = Number.isFinite(n) && raw !== null && raw !== "" ? n : DEFAULT_PLAYER_REACTION_TIMEOUT_S;
  return Math.max(MIN_PLAYER_REACTION_TIMEOUT_S, seconds) * 1000;
}

/** Only an owner of the reactor, or a GM, may answer. */
export function canAnswerReactionPrompt(user, ownerIds = []) {
  if (!user) return false;
  return !!user.isGM || (Array.isArray(ownerIds) && ownerIds.includes(user.id));
}

/**
 * Pending-prompt registry. Timers and ids are injected so tests drive it with
 * fake clocks. Every prompt settles exactly once; settled prompts are removed.
 */
export function createPromptRegistry({
  setTimeout: setT = (...a) => globalThis.setTimeout(...a),
  clearTimeout: clearT = (...a) => globalThis.clearTimeout(...a),
  randomId = () => Math.random().toString(36).slice(2, 12),
  now = () => Date.now(), // #4376: the clock the deadline is made from
} = {}) {
  const pending = new Map();

  function settle(promptId, result) {
    const rec = pending.get(promptId);
    if (!rec) return false;
    pending.delete(promptId);
    clearT(rec.timer);
    rec.resolve(result);
    return true;
  }

  return {
    open({ combatId, reactorId, ownerIds = [], optionIds = [], labels = {}, timeoutMs }) {
      const promptId = randomId();
      let resolve;
      const promise = new Promise((r) => {
        resolve = r;
      });
      // #4376: one deadline; the timer and the card's countdown both come from it, never from a second duration.
      const deadline = makeDeadline(timeoutMs, now());
      const rec = { promptId, combatId, reactorId, ownerIds: [...ownerIds], optionIds: [...optionIds], optionLabels: { ...labels }, resolve, timer: null, deadline };
      rec.timer = setT(() => settle(promptId, { choiceId: null, source: "timeout" }), Math.max(0, deadline - now()));
      pending.set(promptId, rec);
      return { promptId, promise, deadline };
    },
    answer(promptId, choiceId, user) {
      const rec = pending.get(promptId);
      if (!rec) return false;
      if (!canAnswerReactionPrompt(user, rec.ownerIds)) return false;
      if (choiceId !== null && !rec.optionIds.includes(choiceId)) return false;
      return settle(
        promptId,
        choiceId === null
          ? { choiceId: null, source: "declined", answeredBy: user.id }
          : { choiceId, source: "player", answeredBy: user.id },
      );
    },
    cancel(promptId, reason = "cancelled") {
      void reason;
      return settle(promptId, { choiceId: null, source: "cancelled" });
    },
    cancelWhere(predicate, reason = "cancelled") {
      const hit = [...pending.values()].filter((r) => predicate(r));
      for (const r of hit) this.cancel(r.promptId, reason);
      return hit.length;
    },
    get(promptId) {
      return pending.get(promptId) ?? null;
    },
    /** #4380: the open prompt of `reactorId` in `combatId` (`{ promptId, optionIds, optionLabels }`), or null. */
    openFor({ combatId, reactorId }) {
      const rec = [...pending.values()].find((r) => r.combatId === combatId && r.reactorId === reactorId);
      return rec ? { promptId: rec.promptId, optionIds: [...rec.optionIds], optionLabels: { ...rec.optionLabels } } : null;
    },
  };
}

/**
 * Chat card HTML: one Use button per option plus Decline. `esc` escapes all
 * interpolated text; `format(text, ...)` is optional for pre-localized lines.
 */
export function reactionPromptHtml({
  reactorName,
  triggerText,
  options = [],
  deadline,
  esc = (s) => String(s ?? ""),
  format = null,
  labels = {},
} = {}) {
  const useTpl = labels.use ?? "Use {reaction}";
  const decline = labels.decline ?? "Decline";
  const note = Number.isFinite(deadline)
    ? `<p class="pf2edc-prompt-note">${countdownHtml({ deadline, label: labels.countdown ?? "Time left", zeroLabel: labels.zero ?? "Time's up: counts as Decline", esc })}</p>`
    : "";
  const head = format ? format(reactorName, triggerText) : `${reactorName} may react: ${triggerText}`;
  const rows = options
    .map(
      (o) =>
        `<div class="pf2edc-prompt-option"><button type="button" data-pf2edc-prompt-choice="${esc(o.id)}">${esc(useTpl.replace("{reaction}", o.label))}</button>` +
        (o.effect ? ` <span class="pf2edc-prompt-effect">${esc(o.effect)}</span>` : "") +
        `</div>`,
    )
    .join("");
  return (
    `<div class="pf2edc-reaction-prompt"><p>${esc(head)}</p>${rows}` +
    `<div class="pf2edc-prompt-option"><button type="button" data-pf2edc-prompt-choice="decline">${esc(decline)}</button></div>` +
    `${note}</div>`
  );
}

/** #4376: a prompt card that is rendered (or re-rendered, or scrolled back to) shows the true remaining time at once and starts the
 * shared ticker. A settled card has no countdown element, so this does nothing for it. The ticker starts on the next tick: the hook
 * can fire before the card is in the page. */
export function armReactionCountdown(message, html, { setTimeout: setT = (...a) => globalThis.setTimeout(...a), start = startDeadlineTicker } = {}) {
  const card = message?.flags?.[MODULE_ID]?.reactionPrompt;
  if (!card || card.resolved) return false;
  const root = html?.[0] ?? html;
  if (root?.querySelectorAll) tickDeadlines(root);
  setT(() => start(), 0); // not-timed: a zero-delay defer, not a prompt's wait
  return true;
}

/** Click-action info for a prompt card, or null when `message` is not one. */
export function reactionPromptActionFor(message, { userId, isGM = false, ownerIds = null } = {}) {
  const card = message?.flags?.[MODULE_ID]?.reactionPrompt;
  if (!card?.combatId || !card?.promptId) return null;
  const owners = ownerIds ?? card.ownerIds ?? [];
  const may = !!isGM || (Array.isArray(owners) && owners.includes(userId));
  return { combatId: card.combatId, promptId: card.promptId, enabled: may && !card.resolved };
}

/**
 * Binds the Use / Decline buttons of a prompt card (renderChatMessageHTML).
 * Buttons are enabled only for an owner of the reactor or a GM while the card
 * is unresolved; a click disables every button first, then a GM client tries
 * the local registry (`answerLocal`) and anything unanswered is relayed to the
 * GM client over the socket (`relay`). A failure re-enables the buttons.
 */
export function bindReactionPromptCard(message, html, { userId, isGM = false, answerLocal, relay, log = console } = {}) {
  const action = reactionPromptActionFor(message, { userId, isGM });
  if (!action) return;
  const buttons = Array.from(html?.querySelectorAll?.("button[data-pf2edc-prompt-choice]") ?? []);
  for (const button of buttons) {
    button.disabled = !action.enabled;
    button.addEventListener("click", async (event) => {
      event.preventDefault?.();
      if (button.disabled) return;
      for (const b of buttons) b.disabled = true;
      const raw = button.getAttribute("data-pf2edc-prompt-choice");
      const choiceId = raw === "decline" ? null : raw;
      try {
        let answered = false;
        if (isGM && typeof answerLocal === "function") answered = await answerLocal(action.promptId, choiceId);
        if (!answered) await relay({ promptId: action.promptId, choiceId });
      } catch (err) {
        log.error?.("pf2e-dungeon-crawl | #1386: answering the reaction prompt failed", err);
        for (const b of buttons) b.disabled = false;
      }
    });
  }
}

/**
 * GM-side handling of a relayed prompt answer. The answering user is the
 * socket-authenticated `senderId`; a `msg.userId` that disagrees with it is
 * a forgery and dropped. Ignored entirely on a non-GM client.
 */
export function relayReactionPromptAnswer(msg, senderId, { isGM, getUser, answer }) {
  if (!isGM) return false;
  if (!senderId || (msg?.userId !== undefined && msg.userId !== senderId)) return false;
  const user = getUser(senderId);
  if (!user || typeof msg?.promptId !== "string") return false;
  const choiceId = msg.choiceId == null ? null : String(msg.choiceId);
  return !!answer(msg.promptId, choiceId, user);
}
