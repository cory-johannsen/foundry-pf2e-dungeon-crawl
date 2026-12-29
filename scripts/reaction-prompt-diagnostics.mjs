/**
 * #4214: the two reaction-prompt failures that used to be SILENT, made visible to the GM.
 *  - A player's party actor that an AI action could react-prompt but that has no connected non-GM OWNER is skipped by `isReactionActor` (no card, no reaction). `warnNoPromptableOwner`
 *    posts ONE GM whisper per combat and actor saying why (nobody owns it / the owner is offline / only a GM owns it) so a table where "the players never get the dialog" shows the reason.
 *  - A prompt card that nobody answered (`source: "timeout"`) is a silent decline; `warnPromptTimedOut` posts one GM whisper naming who was prompted and the module version this
 *    client runs (a player on an older module cannot render or answer the card).
 * Pure builders plus two thin live functions; the GM whisper and the active-GM test are injected for tests. Imports nothing (no combat module, #2388).
 */

/** Who owns `actor`, split by what stops them being prompted. `users` is any iterable of User-like objects with `testUserPermission` on the actor. */
export function ownerDiagnosis(actor, users) {
  const out = { connected: [], offline: [], gm: [] };
  for (const u of Array.from(users ?? [])) {
    if (!actor?.testUserPermission?.(u, "OWNER")) continue;
    if (u.isGM) out.gm.push(u.name ?? u.id);
    else if (u.active) out.connected.push(u.name ?? u.id);
    else out.offline.push(u.name ?? u.id);
  }
  return out;
}

/** The lang key and its data for the no-owner warning: the most specific reason first. */
export function noOwnerReason(name, diag) {
  const list = (a) => a.join(", ");
  if (diag.connected.length) return { key: "ReactionNoOwnerConnected", data: { name, owners: list(diag.connected) } }; // an owner is connected: another gate skipped it
  if (diag.offline.length) return { key: "ReactionNoOwnerOffline", data: { name, owners: list(diag.offline) } };
  if (diag.gm.length) return { key: "ReactionNoOwnerGmOnly", data: { name, owners: list(diag.gm) } };
  return { key: "ReactionNoOwnerNobody", data: { name } };
}

const esc = (s) => (globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s));
const line = (t, key, data) => `<p><em>${esc(t(key, data))}</em></p>`;

/**
 * Builds the once-per-combat-and-actor warner. `post(html)` whispers the GM; `isActiveGm()` keeps a second GM client from posting the same line;
 * `t(key, data)` localizes `PF2EDC.Dungeon.Combat.<key>`. Returns true when it posted.
 */
export function createNoOwnerWarner({ post, isActiveGm = () => true, t, seen = new Set() }) {
  return function warnNoPromptableOwner({ combatId, actorId, name, actor, users }) {
    if (!isActiveGm()) return false;
    const key = `${combatId}:${actorId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const reason = noOwnerReason(name, ownerDiagnosis(actor, users));
    Promise.resolve(post(line(t, reason.key, reason.data))).catch(() => {});
    return true;
  };
}

/** One GM line for a prompt nobody answered: who was prompted, the wait, and this client's module version. */
export function promptTimeoutHtml({ t, name, owners, seconds, version }) {
  return line(t, "ReactionPromptNoAnswerWarn", { name, owners: owners.join(", ") || "-", seconds, version: version ?? "?" });
}

const liveT = (key, data) => game.i18n.format(`PF2EDC.Dungeon.Combat.${key}`, data);
const liveGmWhisper = (html) => ChatMessage.create({ content: html, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) });
const liveActiveGm = () => !!game.users?.activeGM?.isSelf;
let liveWarner = null;
let liveSeen = new Set();

/** Live glue for `isReactionActor`: the no-owner warning for a party reactor. Never throws. */
export function warnNoPromptableOwnerLive(reactor) {
  try {
    const actor = reactor?.actor;
    if (!actor) return false;
    liveWarner ??= createNoOwnerWarner({ post: liveGmWhisper, isActiveGm: liveActiveGm, t: liveT, seen: liveSeen });
    return liveWarner({ combatId: reactor.parent?.id ?? reactor.combat?.id ?? "?", actorId: actor.id, name: reactor.name ?? actor.name, actor, users: game.users });
  } catch {
    return false;
  }
}

/** Live glue for a prompt that timed out: a GM whisper plus a toast on the GM client. Never throws. */
export function warnPromptTimedOutLive({ reactor, ownerNames, seconds }) {
  try {
    if (!liveActiveGm()) return false;
    const version = game.modules?.get?.("pf2e-dungeon-crawl")?.version;
    const html = promptTimeoutHtml({ t: liveT, name: reactor.name, owners: ownerNames, seconds, version });
    Promise.resolve(liveGmWhisper(html)).catch(() => {});
    ui.notifications?.warn?.(liveT("ReactionPromptNoAnswerToast", { name: reactor.name }));
    return true;
  } catch {
    return false;
  }
}

/** Test seam: forget what was already warned about. */
export function resetReactionPromptWarningsForTests() {
  liveSeen = new Set();
  liveWarner = null;
}
