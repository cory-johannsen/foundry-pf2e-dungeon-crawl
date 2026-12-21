/**
 * #2589: No Cause for Alarm (pf2e 8.7.2, general and skill feat, 3 actions, no rule elements; auditory, concentrate, emotion, linguistic, mental):
 * "You attempt to reduce panic. Attempt a Diplomacy check, comparing it to the Will DC of creatures in a 10-foot emanation around you who are
 * Frightened. Each of them is temporarily immune for 1 hour. Critical Success: Reduce the creature's frightened value by 2. Success: Reduce the
 * creature's frightened value by 1."
 *
 * One Diplomacy roll (`rollSkillTotal`, #1761: no DC, so the card does not judge it against one target) is judged against each Frightened creature's
 * own Will DC; every creature compared, ally or enemy, gets a flagged one-hour immunity whatever its result, and a creature already carrying it is
 * skipped. A feat whose text no longer matches the pinned hash is ignored (and the GM is told once).
 *
 * Never imports dungeon-combat.mjs (#2388): the AI wiring in the core is a thin call into this module.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { degreeOfSuccess } from "./npc-reactions.mjs";
import { pf2eDistanceFeet, rollSkillTotal } from "./combat-leaves.mjs";
import { featActionCost } from "./combat-primitives.mjs";
import { areHostile } from "./force-hostility.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495

export const MODULE_ID = "pf2e-dungeon-crawl";
export const TAG = `${MODULE_ID} | #2589:`;

export const NO_CAUSE_FOR_ALARM = Object.freeze({ name: "No Cause for Alarm", slug: "no-cause-for-alarm", descriptionHash: "0d82cf4254354f" });
export const EMANATION_FEET = 10;
export const IMMUNITY_SLUG = "effect-no-cause-for-alarm-immunity";
/** `flags.pf2e-dungeon-crawl.noCauseForAlarmImmunity = true` on the immunity effect: the only identity read. */
export const IMMUNITY_FLAG = "noCauseForAlarmImmunity";

const itemsOf = (actor) => Array.from(actor?.items ?? []);
/** The actor's items of one type: the prepared per-type array on a live actor, else a filter over `items`. */
const itemsOfType = (actor, type) => (Array.isArray(actor?.itemTypes?.[type]) ? actor.itemTypes[type] : itemsOf(actor).filter((i) => i?.type === type));
const slugOf = (item) => item?.system?.slug ?? item?.slug ?? null;
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/** True for the real No Cause for Alarm text (name and description hash); a drifted text is false. */
export function isNoCauseForAlarm(item) {
  if (!item || item.name !== NO_CAUSE_FOR_ALARM.name) return false;
  return descriptionHash(item.system?.description?.value) === NO_CAUSE_FOR_ALARM.descriptionHash;
}

/** The frightened value after a degree: a critical success lowers it by 2, a success by 1, anything else leaves it; never below 0. */
export function frightenedAfter(value, degree) {
  const v = Math.max(0, Number(value) || 0);
  const drop = degree === "criticalSuccess" ? 2 : degree === "success" ? 1 : 0;
  return Math.max(0, v - drop);
}

/** The degree of `total` against `dc` (10 or more is a critical, a natural 20 or 1 shifts one step; `natural` null when unreadable). */
export function degreeAgainstDc(total, dc, natural = null) {
  return degreeOfSuccess(total, dc, Number.isInteger(natural) ? natural : null);
}

/** `actor`'s Frightened value, 0 when none: live `getCondition()` (the item's `.value`), else a `conditions` list, else the condition items' `system.value.value`. */
export function frightenedValueOf(actor) {
  const num = (c) => Number(c?.value ?? c?.system?.value?.value ?? 1) || 0;
  const live = actor?.getCondition?.("frightened");
  if (live) return num(live);
  const listed = Array.from(actor?.conditions ?? []).find((c) => (c?.slug ?? slugOf(c)) === "frightened");
  if (listed) return num(listed);
  const item = itemsOfType(actor, "condition").find((c) => slugOf(c) === "frightened");
  return item ? num(item) : 0;
}

/** True when `actor` carries a No Cause for Alarm immunity (the flagged effect). */
export function isImmune(actor) {
  return itemsOfType(actor, "effect").some((e) => e?.type === "effect" && slugOf(e) === IMMUNITY_SLUG && e?.flags?.[MODULE_ID]?.[IMMUNITY_FLAG] === true);
}

/** The hand-built one-hour immunity (no pack effect exists), shaped like the pack's immunity effects (Effect: Battle Medicine Immunity). */
export function buildImmunityEffect() {
  return {
    name: "Effect: No Cause for Alarm Immunity", type: "effect", img: "systems/pf2e/icons/features/feats/treat-wounds.webp",
    system: {
      slug: IMMUNITY_SLUG, description: { value: "<p>You are temporarily immune to No Cause for Alarm for 1 hour.</p>" }, rules: [], level: { value: 1 },
      duration: { value: 1, unit: "hours", expiry: "turn-start", sustained: false }, start: { value: 0, initiative: null }, tokenIcon: { show: true },
      traits: { rarity: "common", value: [] },
    },
    flags: { [MODULE_ID]: { [IMMUNITY_FLAG]: true } },
  };
}

/** Puts the immunity on `actor`. Idempotent; never throws: `{ applied: true }`, `{ applied: false, reason: "already-immune" | "error" }`. */
export async function applyImmunity(actor) {
  try {
    if (isImmune(actor)) return { applied: false, reason: "already-immune" };
    await actor.createEmbeddedDocuments("Item", [buildImmunityEffect()]);
    return { applied: true };
  } catch (err) {
    console.error(`${TAG} applying the No Cause for Alarm immunity failed:`, err?.message ?? err);
    return { applied: false, reason: "error" };
  }
}

/**
 * The combatants a use by `actorCombatant` compares: standing creatures other than the actor, ally or enemy, that are Frightened and not immune,
 * within `feet` of the actor's space (PF2e distance, edge to edge: every second diagonal square counts double).
 */
export function emanationTargets(combat, actorCombatant, { feet = EMANATION_FEET } = {}) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistance = combat?.scene?.grid?.distance ?? 5;
  const origin = actorCombatant?.token;
  if (!origin) return [];
  return Array.from(combat?.combatants ?? []).filter((c) => {
    if (!c || c.id === actorCombatant.id || c.isDefeated || !c.actor || !c.token) return false;
    if (frightenedValueOf(c.actor) <= 0 || isImmune(c.actor)) return false;
    return pf2eDistanceFeet(origin, c.token, gridSize, gridDistance) <= feet;
  });
}

const willDcOf = (actor) => {
  const dc = Number(actor?.saves?.will?.dc?.value);
  return Number.isFinite(dc) ? dc : null;
};

const DEGREE_LABEL = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };
const defaultPost = (html) => globalThis.ChatMessage?.create?.({ content: html });

async function lowerFrightened(actor, from, to) {
  if (to <= 0) return void (await actor.decreaseCondition("frightened", { forceRemove: true }));
  for (let i = 0; i < from - to; i += 1) await actor.decreaseCondition("frightened");
}

/**
 * Judges the one rolled `{ total, natural }` against each target's own Will DC, lowers Frightened by degree, puts the immunity on every creature
 * compared and posts one card. `{ total, natural, results: [{ targetId, name, dc, degree, from, to, immune }] }`; a target whose Will DC cannot be
 * read is not compared. `deps`: post(html). Never throws.
 */
export async function applyNoCauseForAlarm(combat, combatant, rolled, deps = {}) {
  const out = { total: rolled?.total ?? null, natural: rolled?.natural ?? null, results: [] };
  try {
    const natural = Number.isInteger(rolled?.natural) ? rolled.natural : null;
    for (const target of emanationTargets(combat, combatant)) {
      const dc = willDcOf(target.actor);
      if (dc === null) continue;
      const from = frightenedValueOf(target.actor);
      const degree = degreeAgainstDc(rolled.total, dc, natural);
      const to = frightenedAfter(from, degree);
      if (to < from) await lowerFrightened(target.actor, from, to);
      const imm = await applyImmunity(target.actor);
      out.results.push({ targetId: target.id, name: target.name ?? target.actor.name ?? target.id, dc, degree, from, to, immune: imm.applied || imm.reason === "already-immune" });
    }
    if (out.results.length) {
      const lines = out.results.map((r) => `${esc(r.name)} (Will DC ${r.dc}): ${DEGREE_LABEL[r.degree] ?? r.degree}, frightened ${r.from === r.to ? `stays ${r.from}` : r.to === 0 ? `${r.from} to removed` : `${r.from} to ${r.to}`}; immune for 1 hour`);
      await (deps.post ?? defaultPost)(`<p><strong>${NO_CAUSE_FOR_ALARM.name}:</strong> ${esc(combatant.name ?? combatant.actor?.name)} rolls Diplomacy ${esc(rolled.total)}${natural === null ? "" : ` (d20 ${natural})`}.</p><ul>${lines.map((l) => `<li>${l}</li>`).join("")}</ul>`);
    }
  } catch (err) {
    console.error(`${TAG} No Cause for Alarm failed:`, err?.message ?? err);
  }
  return out;
}

/** One Diplomacy roll by `combatant`'s actor, judged against every target: rolls nothing when no creature is a target. `deps`: rollTotal(actor, skill), post. */
export async function resolveNoCauseForAlarm(combat, combatant, deps = {}) {
  const empty = { total: null, natural: null, results: [] };
  try {
    if (!emanationTargets(combat, combatant).length) return empty;
    const rolled = await (deps.rollTotal ?? rollSkillTotal)(combatant.actor, "diplomacy");
    if (!Number.isFinite(rolled?.total)) return empty;
    return await applyNoCauseForAlarm(combat, combatant, rolled, deps);
  } catch (err) {
    console.error(`${TAG} No Cause for Alarm failed:`, err?.message ?? err);
    return empty;
  }
}

// --- offering the feat (#2589 Task 2) -----------------------------------------------------------------------------------------------------

const LANG = "PF2EDC.Dungeon.Combat.NoCauseForAlarm";
/** The module socket channel (module.<id>) and the type a player's client sends the active GM client. */
export const SOCKET = `module.${MODULE_ID}`;
export const RELAY_TYPE = "noCauseForAlarmRelay";

const featOf = (actor) => itemsOfType(actor, "feat").find((i) => i?.name === NO_CAUSE_FOR_ALARM.name) ?? null;
const diplomacyRank = (actor) => Number(actor?.skills?.diplomacy?.rank ?? actor?.system?.skills?.diplomacy?.rank ?? 0);
const combatantById = (combat, id) => combat?.combatants?.get?.(id) ?? Array.from(combat?.combatants ?? []).find((c) => c?.id === id) ?? null;

const warnedDrift = new Set();
/** Whispers the GM once per world session that the pinned text no longer matches (the feat stays ignored). */
function defaultWarnDrift(item) {
  const key = `${item?.id}:${descriptionHash(item?.system?.description?.value)}`;
  if (warnedDrift.has(key)) return;
  warnedDrift.add(key);
  const text = globalThis.game?.i18n?.localize?.(`${LANG}.Drift`) ?? "No Cause for Alarm: the text changed.";
  globalThis.ChatMessage?.create?.({ content: `<p>${esc(text)}</p>`, whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) });
}

/**
 * Whether `combatant` can use No Cause for Alarm now: `{ ok, reason?, item?, cost?, targets?, allies?, enemies? }`. `reason`: no-feat, drifted,
 * untrained, actions, no-target. `targets` are the Frightened, not immune creatures within 10 ft (allies and enemies alike, as the text says).
 * `deps`: actionsRemaining (omit for a player, whose card already cost the actions), warnDrift(item).
 */
export function noCauseForAlarmOffer(combat, combatant, deps = {}) {
  const none = (reason) => ({ ok: false, reason });
  const actor = combatant?.actor;
  const item = featOf(actor);
  if (!item) return none("no-feat");
  if (!isNoCauseForAlarm(item)) {
    (deps.warnDrift ?? defaultWarnDrift)(item);
    return none("drifted");
  }
  if (diplomacyRank(actor) < 1) return none("untrained");
  const cost = featActionCost(item);
  if (cost === null || (deps.actionsRemaining !== undefined && cost > deps.actionsRemaining)) return none("actions");
  const targets = emanationTargets(combat, combatant);
  if (!targets.length) return none("no-target");
  const enemies = targets.filter((t) => areHostile(combat, combatant, t)).length;
  return { ok: true, item, cost, targets, allies: targets.length - enemies, enemies };
}

const REASON_KEY = { untrained: "Untrained", "no-target": "NoTarget" };

/** True for the No Cause for Alarm feat's own chat card (not a roll it made). */
export function isNoCauseForAlarmCard(message) {
  const pf2e = message?.flags?.pf2e;
  if (!pf2e || pf2e.context) return false;
  if (pf2e.origin?.type !== "feat" && pf2e.origin?.type !== "action") return false;
  return Array.isArray(pf2e.origin.rollOptions) && pf2e.origin.rollOptions.includes(`origin:item:slug:${NO_CAUSE_FOR_ALARM.slug}`);
}

const processedStore = new Set();
const handledStore = new Set();

function defaultDeps() {
  const game = globalThis.game;
  return {
    game, log: console, processed: processedStore, handled: handledStore,
    localize: (key) => game?.i18n?.localize?.(key) ?? key,
    notify: (text) => globalThis.ui?.notifications?.warn(text),
    emit: (msg) => game.socket.emit(SOCKET, msg),
    ownsActor: (actor, user) => !!actor?.testUserPermission?.(user, "OWNER"),
    warnDrift: defaultWarnDrift,
    combatOf: (message) => {
      const combat = Array.from(game?.combats ?? []).find((c) => c.scene?.id === message?.speaker?.scene && (c.started ?? c.round > 0));
      const combatant = combat ? combatantForTokenId(combat, message?.speaker?.token) : null;
      return { combat, combatant };
    },
  };
}

const isAgent = (combatant) => !!combatant?.getFlag?.(MODULE_ID, "agentControlled");

/**
 * createChatMessage: the author's own client reacts to their No Cause for Alarm card (once per card). It checks the offer (a message says why when
 * not), rolls Diplomacy once, then applies the result (a GM client) or sends the roll to the active GM client (a player client cannot write to the
 * other creatures' actors). Never throws.
 */
export async function onNoCauseForAlarmCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!isNoCauseForAlarmCard(message) || d.processed.has(message.id)) return;
    if (message.author?.id !== d.game?.user?.id) return;
    const { combat, combatant } = d.combatOf(message);
    if (!combat || !combatant || combatant.isDefeated || isAgent(combatant) || combat.combatant?.id !== combatant.id) return;
    d.processed.add(message.id);
    const offer = noCauseForAlarmOffer(combat, combatant, { warnDrift: d.warnDrift });
    if (!offer.ok) {
      if (REASON_KEY[offer.reason]) d.notify(d.localize(`${LANG}.${REASON_KEY[offer.reason]}`));
      return;
    }
    if (d.game.user.isGM) return void (await resolveNoCauseForAlarm(combat, combatant, d));
    const rolled = await (d.rollTotal ?? rollSkillTotal)(combatant.actor, "diplomacy");
    if (!Number.isFinite(rolled?.total)) return;
    d.emit({ type: RELAY_TYPE, combatId: combat.id, combatantId: combatant.id, cardMessageId: message.id, total: rolled.total, natural: rolled.natural ?? null });
  } catch (err) {
    d.log.error?.(`${TAG} the No Cause for Alarm card handler failed:`, err?.message ?? err);
  }
}

/**
 * Active GM client: a player's No Cause for Alarm sent its Diplomacy roll. The sender (the socket-authenticated id) must own the actor, which must be
 * the combatant on turn, player-controlled and holding the real feat, and must have posted the card the relay names; the targets are read now, not
 * taken from the sender. Once per card. The roll itself is the sender's own (the one value a relay cannot check). Never throws; resolves whether it applied.
 */
export async function handleNoCauseForAlarmRelay(msg, senderId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (msg?.type !== RELAY_TYPE || !senderId || !d.game?.users?.activeGM?.isSelf) return false;
    if (!Number.isFinite(msg.total) || !(msg.natural === null || (Number.isInteger(msg.natural) && msg.natural >= 1 && msg.natural <= 20))) return false;
    const user = d.game.users.get?.(senderId);
    const combat = d.game.combats?.get?.(msg.combatId);
    const combatant = combatantById(combat, msg.combatantId);
    const card = d.game.messages?.get?.(msg.cardMessageId);
    if (!user || !combat || !combatant || !isNoCauseForAlarmCard(card) || card.author?.id !== senderId || card.speaker?.actor !== combatant.actor?.id) return false;
    if (d.handled.has(msg.cardMessageId)) return false;
    if (!(combat.started ?? combat.round > 0) || combat.combatant?.id !== combatant.id || isAgent(combatant) || !d.ownsActor(combatant.actor, user)) return false;
    if (!noCauseForAlarmOffer(combat, combatant, { warnDrift: d.warnDrift }).ok) return false;
    d.handled.add(msg.cardMessageId);
    const res = await applyNoCauseForAlarm(combat, combatant, { total: msg.total, natural: msg.natural }, d);
    return res.results.length > 0;
  } catch (err) {
    d.log.error?.(`${TAG} the No Cause for Alarm relay failed:`, err?.message ?? err);
    return false;
  }
}

/** Registers the card hook (wrapped so Foundry's extra hook arguments never become `deps`). The socket receiver is registered at ready. */
export function registerNoCauseForAlarmHooks(hooks = globalThis.Hooks) {
  hooks.on("createChatMessage", (message) => onNoCauseForAlarmCard(message));
}

/** The GM-side socket receiver. `game.socket` does not exist at module load (#1568, #2642): module.mjs registers this from a `ready` handler. */
export function registerNoCauseForAlarmSocket(socket = globalThis.game?.socket) {
  if (!socket?.on) {
    console.error(`${TAG} game.socket is missing at ready; No Cause for Alarm relays will not reach the GM`);
    return;
  }
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === RELAY_TYPE) handleNoCauseForAlarmRelay(msg, senderId);
  });
}

// --- the AI character (#2589 Task 2) --------------------------------------------------------------------------------------------------------

/**
 * The AI feat vocabulary entries (none, or one) for `combatant`: offered only when more Frightened allies than enemies are in range and not immune
 * (it would help foes otherwise). Never throws.
 */
export function noCauseForAlarmEntries(combat, combatant, actionsRemaining, deps = {}) {
  try {
    const offer = noCauseForAlarmOffer(combat, combatant, { actionsRemaining, ...deps });
    if (!offer.ok || !(offer.allies > offer.enemies)) return [];
    const item = offer.item;
    return [{
      itemId: item.id, slug: NO_CAUSE_FOR_ALARM.slug, name: item.name, cost: offer.cost, traits: item.system?.traits?.value ?? [],
      allies: offer.allies, enemies: offer.enemies,
      summary: `calm the ${offer.allies} frightened allies${offer.enemies ? ` (and ${offer.enemies} frightened enem${offer.enemies === 1 ? "y" : "ies"}) ` : " "}within 10 feet: a Diplomacy check against each Will DC lowers frightened by 1 (2 on a critical success)`,
    }];
  } catch (err) {
    console.warn(`${TAG} offering No Cause for Alarm failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * Runs the AI's No Cause for Alarm: everything is re-read now (a use that no longer holds, or whose ally-versus-enemy rule no longer holds, is
 * `{ performed: false }` and changes nothing), Diplomacy is rolled once and judged against every target. `deps`: rollTotal, post.
 */
export async function executeNoCauseForAlarm(combat, combatant, candidate, deps = {}) {
  const noop = { performed: false };
  try {
    const offer = noCauseForAlarmOffer(combat, combatant);
    if (!offer.ok || !(offer.allies > offer.enemies) || offer.item.id !== candidate?.itemId || offer.cost !== candidate.cost) return noop;
    const res = await resolveNoCauseForAlarm(combat, combatant, deps);
    if (!res.results.length) return noop;
    const calmed = res.results.filter((r) => r.to < r.from).length;
    return {
      performed: true, attacks: 0, tone: calmed ? "success" : "neutral",
      text: `${NO_CAUSE_FOR_ALARM.name}: ${combatant.name} rolls Diplomacy ${res.total} against ${res.results.length} frightened creature${res.results.length === 1 ? "" : "s"}; ${calmed} calmed, all immune for 1 hour`,
    };
  } catch (err) {
    console.warn(`${TAG} No Cause for Alarm failed:`, err?.message ?? err);
    return noop;
  }
}
