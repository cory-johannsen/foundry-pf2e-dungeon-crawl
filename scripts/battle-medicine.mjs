/**
 * #2588: Battle Medicine (pf2e 8.7.2, general and skill feat, 1 action, no rule elements): "Requirements You're holding or wearing a healer's
 * toolkit. ... Attempt a Medicine check with the same DC as for Treat Wounds and restore the corresponding amount of HP; this doesn't remove the
 * wounded condition. ... The target is then immune to your Battle Medicine for 1 day. This does not make them immune to, or otherwise count as,
 * Treat Wounds."
 *
 * A human runs the system's own Treat Wounds roll from the feat card; this module adds the toolkit / immunity pre-check and the 1-day immunity
 * afterwards. An AI-controlled character gets a candidate of its own (Task 3). A feat whose text no longer matches the pinned hash is ignored
 * (and the GM is told once).
 *
 * Never imports dungeon-combat.mjs (#2388): the AI wiring in the core is a thin call into this module.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const TAG = `${MODULE_ID} | #2588:`;

export const BATTLE_MEDICINE = Object.freeze({ name: "Battle Medicine", slug: "battle-medicine", descriptionHash: "0a50ad572830ee" });

/**
 * The Treat Wounds numbers the system's macro uses (pf2e.mjs: the simple-DC map `ya`, the bonus map `am` and `treatWoundsMacroCallback`'s dice).
 * tests/battle-medicine.test.mjs pins this table against those constants.
 */
export const BATTLE_MEDICINE_TABLE = Object.freeze({
  ranks: Object.freeze({
    1: Object.freeze({ name: "trained", dc: 15, bonus: 0 }),
    2: Object.freeze({ name: "expert", dc: 20, bonus: 10 }),
    3: Object.freeze({ name: "master", dc: 30, bonus: 30 }),
    4: Object.freeze({ name: "legendary", dc: 40, bonus: 50 }),
  }),
  dice: Object.freeze({ success: "2d8", criticalSuccess: "4d8", criticalFailure: "1d8" }),
  magicHandsDice: Object.freeze({ success: "2d10", criticalSuccess: "4d10" }),
});

/** The pack's `Effect: Battle Medicine Immunity` (feat-effects, 1 day, no rule elements). */
export const IMMUNITY_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2XEYQNZTCGpdkyR6";
export const IMMUNITY_SLUG = "effect-battle-medicine-immunity";
/** `flags.pf2e-dungeon-crawl.battleMedicine = { healerActorId }` on the immunity effect. */
export const IMMUNITY_FLAG = "battleMedicine";
const TOOLKIT_SLUGS = new Set(["healers-toolkit", "healers-toolkit-expanded"]);

const itemsOf = (actor) => Array.from(actor?.items ?? []);
/** The actor's items of one type: the prepared per-type array on a live actor, else a filter over `items`. */
const itemsOfType = (actor, type) => (Array.isArray(actor?.itemTypes?.[type]) ? actor.itemTypes[type] : itemsOf(actor).filter((i) => i?.type === type));

/** True for the real Battle Medicine text (name and description hash); a drifted text is false. */
export function isBattleMedicine(item) {
  if (!item || item.name !== BATTLE_MEDICINE.name) return false;
  return descriptionHash(item.system?.description?.value) === BATTLE_MEDICINE.descriptionHash;
}

/** A healer's toolkit worn or held (not stowed): `system.slug` healers-toolkit or healers-toolkit-expanded, `equipped.carryType` held or worn. */
export function hasHealersToolkit(actor) {
  return itemsOfType(actor, "equipment").some((i) => TOOLKIT_SLUGS.has(i?.system?.slug ?? i?.slug) && ["held", "worn"].includes(i?.system?.equipped?.carryType));
}

/** `{ dc, bonus }` for a Medicine proficiency rank (1 trained to 4 legendary), or null (untrained, unreadable). */
export function dcForRank(rank) {
  const row = BATTLE_MEDICINE_TABLE.ranks[rank];
  return row ? { dc: row.dc, bonus: row.bonus } : null;
}

/**
 * The dice for a degree (`criticalSuccess`, `success`, `failure`, `criticalFailure`): `{ formula, kind: "heal" | "damage" | null }`. The bonus
 * applies to the healing only (the macro adds it to neither the critical failure nor a failure).
 */
export function healingFor(outcome, bonus, { magicHands = false } = {}) {
  const dice = magicHands ? { ...BATTLE_MEDICINE_TABLE.dice, ...BATTLE_MEDICINE_TABLE.magicHandsDice } : BATTLE_MEDICINE_TABLE.dice;
  if (outcome === "criticalFailure") return { formula: dice.criticalFailure, kind: "damage" };
  if (outcome !== "success" && outcome !== "criticalSuccess") return { formula: null, kind: null };
  return { formula: bonus > 0 ? `${dice[outcome]}+${bonus}` : dice[outcome], kind: "heal" };
}

const flagOf = (item) => item?.flags?.[MODULE_ID]?.[IMMUNITY_FLAG] ?? null;
const slugOf = (item) => item?.system?.slug ?? item?.slug ?? null;

/** True when `targetActor` carries a Battle Medicine immunity flagged with `healerActorId` (another healer's, or Treat Wounds', does not count). */
export function isImmuneToHealer(targetActor, healerActorId) {
  if (healerActorId == null) return false;
  return itemsOfType(targetActor, "effect").some((e) => e?.type === "effect" && slugOf(e) === IMMUNITY_SLUG && flagOf(e)?.healerActorId === healerActorId);
}

/** A hand-built 1-day immunity, used only when the pack effect will not resolve. */
function fallbackImmunity() {
  return {
    name: "Effect: Battle Medicine Immunity", type: "effect", img: "systems/pf2e/icons/features/feats/treat-wounds.webp",
    system: {
      slug: IMMUNITY_SLUG, description: { value: "<p>You are temporarily immune to Battle Medicine from that person.</p>" }, rules: [], level: { value: 1 },
      duration: { value: 1, unit: "days", expiry: "turn-start", sustained: false }, start: { value: 0, initiative: null }, tokenIcon: { show: true },
    },
  };
}

/**
 * Puts the 1-day Battle Medicine immunity on `targetActor`, flagged with `healerActor`'s id (never Treat Wounds immunity). Idempotent for one
 * healer; never throws: `{ applied: true }`, `{ applied: false, reason: "already-immune" | "error" }`.
 */
export async function applyImmunity(targetActor, healerActor, deps = {}) {
  try {
    if (isImmuneToHealer(targetActor, healerActor?.id)) return { applied: false, reason: "already-immune" };
    const resolve = deps.fromUuid ?? globalThis.fromUuid;
    const packEffect = await Promise.resolve(resolve?.(IMMUNITY_EFFECT_UUID)).catch(() => null);
    const source = packEffect?.toObject ? packEffect.toObject() : fallbackImmunity();
    delete source._id;
    source.system = { ...source.system, slug: IMMUNITY_SLUG };
    source.flags = { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], [IMMUNITY_FLAG]: { healerActorId: healerActor?.id ?? null } } };
    await targetActor.createEmbeddedDocuments("Item", [source]);
    return { applied: true };
  } catch (err) {
    console.error(`${TAG} applying the Battle Medicine immunity failed:`, err?.message ?? err);
    return { applied: false, reason: "error" };
  }
}

// --- the player path (#2588 Task 2) ----------------------------------------------------------------------------------------------------

const LANG = "PF2EDC.Dungeon.Combat.BattleMedicine";
/** The module socket channel (module.<id>) and the type a player's client sends the active GM client. */
export const SOCKET = `module.${MODULE_ID}`;
export const RELAY_TYPE = "battleMedicineRelay";

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const featOf = (actor) => itemsOfType(actor, "feat").find((i) => i?.name === BATTLE_MEDICINE.name) ?? null;

const warnedDrift = new Set();
/** Whispers the GM once per world session that the pinned text no longer matches (the feat stays ignored). */
function defaultWarnDrift(item) {
  const key = `${item?.id}:${descriptionHash(item?.system?.description?.value)}`;
  if (warnedDrift.has(key)) return;
  warnedDrift.add(key);
  const text = globalThis.game?.i18n?.localize?.(`${LANG}.Drift`) ?? "Battle Medicine: the text changed.";
  globalThis.ChatMessage?.create?.({ content: `<p>${esc(text)}</p>`, whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) });
}

/** True for the Battle Medicine feat's own chat card (not a roll it made). */
export function isBattleMedicineCard(message) {
  const pf2e = message?.flags?.pf2e;
  if (!pf2e || pf2e.context) return false;
  if (pf2e.origin?.type !== "feat" && pf2e.origin?.type !== "action") return false;
  return Array.isArray(pf2e.origin.rollOptions) && pf2e.origin.rollOptions.includes(`origin:item:slug:${BATTLE_MEDICINE.slug}`);
}

/** True for the system's Treat Wounds skill check (the roll the feat card's link makes): context.options carries `action:treat-wounds`. */
export function isTreatWoundsCheck(message) {
  const context = message?.flags?.pf2e?.context;
  return context?.type === "skill-check" && Array.isArray(context.options) && context.options.includes("action:treat-wounds");
}

const pendingStore = new Map();
const processedStore = new Set();
const handledStore = new Set();
/** The healer's open Battle Medicine use `{ cardId, targetTokenId, sceneId }` (set by the card, consumed by the Treat Wounds check), or null. */
export function pendingBattleMedicine(healerActorId, store = pendingStore) {
  return store.get(healerActorId) ?? null;
}

function defaultDeps() {
  const game = globalThis.game;
  return {
    game, log: console, pending: pendingStore, processed: processedStore, handled: handledStore,
    localize: (key) => game?.i18n?.localize?.(key) ?? key,
    format: (key, data) => game?.i18n?.format?.(key, data) ?? key,
    post: (html, { whisper } = {}) => globalThis.ChatMessage?.create?.({ content: `<p>${esc(html)}</p>`, ...(whisper ? { whisper } : {}) }),
    emit: (msg) => game.socket.emit(SOCKET, msg),
    actorOf: (message) => message?.actor ?? game?.actors?.get?.(message?.speaker?.actor) ?? null,
    healerActor: (id) => game?.actors?.get?.(id) ?? null,
    targets: () => Array.from(game?.user?.targets ?? []),
    resolveTarget: (tokenId, sceneId) => (game?.scenes?.get?.(sceneId) ?? globalThis.canvas?.scene)?.tokens?.get?.(tokenId)?.actor ?? null,
    isAgentControlled: (message) => {
      for (const combat of Array.from(game?.combats ?? [])) {
        const c = Array.from(combat?.combatants ?? []).find((m) => m.tokenId === message?.speaker?.token);
        if (c) return !!c.getFlag?.(MODULE_ID, "agentControlled");
      }
      return false;
    },
    currentCombatantActorId: (healer, sceneId) => {
      const combat = Array.from(game?.combats ?? []).find((c) => c.scene?.id === sceneId && (c.started ?? c.round > 0) && Array.from(c.combatants ?? []).some((m) => m.actor?.id === healer?.id));
      return combat ? (combat.combatant?.actor?.id ?? null) : null;
    },
    ownsActor: (actor, user) => !!actor?.testUserPermission?.(user, "OWNER"),
    warnDrift: defaultWarnDrift,
  };
}

/**
 * createChatMessage: the author's own client reacts to their Battle Medicine card. The player still runs the system's Treat Wounds roll, so
 * nothing is blocked: a card message says when the toolkit is not held or worn or the target is already immune to this healer, and the use is
 * remembered so the roll's result can apply the immunity. Never throws.
 */
export async function onBattleMedicineCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!isBattleMedicineCard(message)) return;
    if (message.author?.id !== d.game?.user?.id || d.isAgentControlled(message)) return;
    const healer = d.actorOf(message);
    const item = featOf(healer);
    if (!item) return;
    if (!isBattleMedicine(item)) return void d.warnDrift(item);
    const whisper = [d.game.user.id];
    if (!hasHealersToolkit(healer)) d.post(d.localize(`${LANG}.NoToolkit`), { whisper });
    const targets = d.targets();
    const target = targets.length === 1 ? targets[0] : null;
    if (!target?.actor) return void d.pending.delete(healer.id);
    if (isImmuneToHealer(target.actor, healer.id)) d.post(d.localize(`${LANG}.Immune`), { whisper });
    d.pending.set(healer.id, { cardId: message.id, targetTokenId: target.id ?? target.document?.id ?? null, sceneId: message.speaker?.scene ?? null });
  } catch (err) {
    d.log.error?.(`${TAG} the Battle Medicine card handler failed:`, err?.message ?? err);
  }
}

async function applyAndAnnounce(d, healer, target) {
  const res = await applyImmunity(target, healer, { fromUuid: d.fromUuid });
  if (res.applied) d.post(d.format(`${LANG}.ImmunityApplied`, { healer: healer.name, target: target.name }));
  return res;
}

/**
 * createChatMessage: the author's own client sees the Treat Wounds check its Battle Medicine card led to (the card's own message id on the
 * result's origin, or the system's `action:treat-wounds` check from the same actor) and applies the 1-day immunity to the remembered target,
 * whatever the degree. A GM client writes it; a player client asks the active GM client (it cannot write to another actor). Once per use.
 */
export async function onTreatWoundsResult(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (message?.author?.id !== d.game?.user?.id) return;
    const healerId = message.speaker?.actor;
    const pending = healerId ? pendingBattleMedicine(healerId, d.pending) : null;
    if (!pending || d.processed.has(message.id)) return;
    if (!isTreatWoundsCheck(message) && message.flags?.pf2e?.origin?.messageId !== pending.cardId) return;
    d.processed.add(message.id);
    d.pending.delete(healerId);
    if (d.game.user.isGM) {
      const healer = d.actorOf(message);
      const target = d.resolveTarget(pending.targetTokenId, pending.sceneId);
      if (healer && target) await applyAndAnnounce(d, healer, target);
      return;
    }
    d.emit({ type: RELAY_TYPE, cardMessageId: pending.cardId, healerActorId: healerId, targetTokenId: pending.targetTokenId, sceneId: pending.sceneId });
  } catch (err) {
    d.log.error?.(`${TAG} the Treat Wounds result handler failed:`, err?.message ?? err);
  }
}

/**
 * Active GM client: a player's Battle Medicine asked for its immunity. The sender (the socket-authenticated id) must own the healer, who must
 * hold the real feat, be the combatant on turn when in a combat, and have posted the card (by this sender) the relay names; once per card.
 * Never throws; resolves whether it applied.
 */
export async function handleBattleMedicineRelay(msg, senderId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (msg?.type !== RELAY_TYPE || !senderId || !d.game?.users?.activeGM?.isSelf) return false;
    const user = d.game.users.get?.(senderId);
    const card = d.game.messages?.get?.(msg.cardMessageId);
    if (!user || !isBattleMedicineCard(card) || card.author?.id !== senderId || card.speaker?.actor !== msg.healerActorId) return false;
    if (d.handled.has(msg.cardMessageId)) return false;
    const healer = d.healerActor(msg.healerActorId);
    if (!healer || !d.ownsActor(healer, user) || !isBattleMedicine(featOf(healer))) return false;
    const current = d.currentCombatantActorId(healer, msg.sceneId);
    if (current !== null && current !== healer.id) return false;
    const target = d.resolveTarget(msg.targetTokenId, msg.sceneId);
    if (!target) return false;
    d.handled.add(msg.cardMessageId);
    return (await applyAndAnnounce(d, healer, target)).applied === true;
  } catch (err) {
    d.log.error?.(`${TAG} the Battle Medicine relay failed:`, err?.message ?? err);
    return false;
  }
}

/** Registers the card and result hooks (wrapped so Foundry's extra hook arguments never become `deps`). The socket receiver is registered at ready. */
export function registerBattleMedicineHooks(hooks = globalThis.Hooks) {
  hooks.on("createChatMessage", (message) => onBattleMedicineCard(message));
  hooks.on("createChatMessage", (message) => onTreatWoundsResult(message));
}

/** The GM-side socket receiver. `game.socket` does not exist at module load (#1568, #2642): module.mjs registers this from a `ready` handler. */
export function registerBattleMedicineSocket(socket = globalThis.game?.socket) {
  if (!socket?.on) {
    console.error(`${TAG} game.socket is missing at ready; Battle Medicine relays will not reach the GM`);
    return;
  }
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === RELAY_TYPE) handleBattleMedicineRelay(msg, senderId);
  });
}
