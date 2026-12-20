/**
 * #2586: Devoted Guardian (pf2e 8.7.2, Champion or Fighter class feat 2, 1 action, no rule elements): "Requirements Your last action was to
 * Raise a Shield. ... Select one adjacent creature. As long as your shield is raised and the creature remains adjacent to you, the creature
 * gains a +1 circumstance bonus to their AC, or a +2 circumstance bonus if the shield you raised was a tower shield."
 *
 * The feat has no rule elements, so this module adds the bonus as a module-managed effect on the ward (no duration: it lasts only while its
 * conditions hold) and takes it away when they stop (recheckWards, run from the shield, token and combat events). It never edits PF2e's own
 * Raise a Shield effect or the shield. A feat whose text no longer matches the pinned hash is ignored (and the GM is told once).
 *
 * Never imports dungeon-combat.mjs (#2388): the AI wiring in the core is a thin call into this module.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { featActionCost, footprintGapSquares, MELEE_REACH_SQUARES } from "./combat-primitives.mjs";
import { isPositionChange } from "./placement.mjs";
import { areHostile } from "./force-hostility.mjs";
import { getCreatureLog, lastActionWas } from "./creature-events.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2586:`;
const LANG = "PF2EDC.Dungeon.Combat.DevotedGuardian";
/** The module socket channel (module.<id>) and the message type a player's client sends the active GM client. */
export const SOCKET = `module.${MODULE_ID}`;
export const RELAY_TYPE = "devotedGuardianRelay";

export const DEVOTED_GUARDIAN = Object.freeze({ name: "Devoted Guardian", slug: "devoted-guardian", descriptionHash: "0c1119de050f2d" });
export const WARD_EFFECT_SLUG = "devoted-guardian";
export const WARD_FLAG = "devotedGuardian";

/** True for the real Devoted Guardian text (name and description hash); a drifted text is false. */
export function isDevotedGuardian(item) {
  if (!item || item.name !== DEVOTED_GUARDIAN.name) return false;
  return descriptionHash(item.system?.description?.value) === DEVOTED_GUARDIAN.descriptionHash;
}

/** 2 for a tower shield (`system.baseItem`), else 1. */
export function wardBonus(shield) {
  return shield?.system?.baseItem === "tower-shield" ? 2 : 1;
}

/**
 * The AI's ward among `candidates` (`{ id, ally, ac, hp }`): allies only, lowest AC, then lowest HP, then id (stable); null for none.
 */
export function pickAiWard(candidates) {
  const allies = (Array.isArray(candidates) ? candidates : []).filter((c) => c && c.ally === true);
  if (!allies.length) return null;
  const n = (v) => (Number.isFinite(v) ? v : Infinity);
  return [...allies].sort((a, b) => n(a.ac) - n(b.ac) || n(a.hp) - n(b.hp) || String(a.id).localeCompare(String(b.id)))[0];
}

/** The ward effect source: a circumstance bonus to AC with no duration, flagged with the guardian, its token and the shield. */
export function buildWardEffect({ guardian, ward, shield }) {
  const bonus = wardBonus(shield);
  const guardianName = guardian?.name ?? guardian?.actor?.name ?? "the guardian";
  return {
    name: `Effect: Devoted Guardian (${guardianName})`,
    type: "effect",
    img: "icons/equipment/shield/heater-steel-boss-blue.webp",
    system: {
      slug: WARD_EFFECT_SLUG,
      description: { value: `<p>Devoted Guardian: ${guardianName}'s shield is raised and ${ward?.name ?? "the ward"} is adjacent, a +${bonus} circumstance bonus to AC while both stay true.</p>` },
      rules: [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: bonus }],
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
    },
    flags: {
      [MODULE_ID]: {
        [WARD_FLAG]: { guardianActorId: guardian?.actor?.id ?? null, guardianTokenId: guardian?.tokenId ?? guardian?.token?.id ?? null, shieldId: shield?.id ?? null },
      },
    },
  };
}

const wardFlagOf = (item) => item?.flags?.[MODULE_ID]?.[WARD_FLAG] ?? null;
const isWardEffect = (item) => item?.type === "effect" && !!wardFlagOf(item);
const itemsOf = (actor) => Array.from(actor?.items ?? []);

/**
 * The ward effects on the actors of `scene`'s tokens (one pass per actor), for one guardian actor id or, with none given, all. `worldActors` (the
 * world's actor collection, when given) is scanned too, so the effect of a linked ward whose token was deleted is still found.
 */
export function wardEffectsOf(scene, guardianActorId = null, worldActors = null) {
  const seen = new Set();
  const out = [];
  const actors = [...Array.from(scene?.tokens ?? []).map((t) => t?.actor), ...Array.from(worldActors ?? [])];
  for (const actor of actors) {
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    for (const item of itemsOf(actor)) {
      if (!isWardEffect(item)) continue;
      if (guardianActorId !== null && wardFlagOf(item).guardianActorId !== guardianActorId) continue;
      out.push(item);
    }
  }
  return out;
}

const defaultPost = (html) => globalThis.ChatMessage?.create?.({ content: html });
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

async function deleteEffects(effects) {
  const byActor = new Map();
  for (const e of effects) {
    const actor = e.parent;
    if (!actor) continue;
    byActor.set(actor, [...(byActor.get(actor) ?? []), e.id]);
  }
  for (const [actor, ids] of byActor) await actor.deleteEmbeddedDocuments("Item", ids);
}

/**
 * Raises `guardianCombatant`'s Devoted Guardian over `wardCombatant`: removes the guardian's previous ward effect (one ward at a time), then
 * puts the new effect on the ward's actor and posts a card. Refuses (`applied: false`) a shield that is not raised, a missing shield or the
 * guardian as its own ward; never throws.
 */
export async function applyWard(combat, guardianCombatant, wardCombatant, deps = {}) {
  const post = deps.post ?? defaultPost;
  try {
    const guardianActor = guardianCombatant?.actor;
    const wardActor = wardCombatant?.actor;
    const shield = guardianActor?.heldShield;
    if (!guardianActor || !wardActor || guardianActor === wardActor || guardianActor.id === wardActor.id) return { applied: false, reason: "no-ward" };
    if (!shield || !shield.isRaised || shield.isBroken || shield.isDestroyed) return { applied: false, reason: "shield-not-raised" };
    await deleteEffects(wardEffectsOf(combat?.scene, guardianActor.id));
    const guardian = { name: guardianCombatant.name ?? guardianActor.name, tokenId: guardianCombatant.tokenId, actor: guardianActor };
    const ward = { name: wardCombatant.name ?? wardActor.name, actor: wardActor };
    await wardActor.createEmbeddedDocuments("Item", [buildWardEffect({ guardian, ward, shield })]);
    const bonus = wardBonus(shield);
    const tower = bonus === 2 ? " (a tower shield)" : "";
    await post(`<p><strong>Devoted Guardian:</strong> ${esc(guardian.name)} shields ${esc(ward.name)}, +${bonus} circumstance bonus to AC${tower} while the shield stays raised and they stay adjacent.</p>`);
    return { applied: true, bonus };
  } catch (err) {
    console.error(`${TAG} applying Devoted Guardian failed:`, err?.message ?? err);
    return { applied: false, reason: "error" };
  }
}

/**
 * Removes the ward effects of the guardian actor `guardianActorId` on `deps.scene` and posts one card naming `reason`. Idempotent (nothing to
 * remove: nothing posted); returns the number removed; never throws.
 */
export async function removeWard(guardianActorId, reason, deps = {}) {
  const post = deps.post ?? defaultPost;
  try {
    const scene = deps.scene ?? globalThis.canvas?.scene ?? globalThis.game?.scenes?.current;
    const effects = wardEffectsOf(scene, guardianActorId, deps.worldActors ?? globalThis.game?.actors);
    if (!effects.length) return 0;
    const names = effects.map((e) => e.parent?.name).filter(Boolean);
    await deleteEffects(effects);
    await post(`<p><strong>Devoted Guardian</strong> ends${names.length ? ` for ${esc(names.join(", "))}` : ""}: ${esc(reason)}.</p>`);
    return effects.length;
  } catch (err) {
    console.error(`${TAG} removing Devoted Guardian failed:`, err?.message ?? err);
    return 0;
  }
}

// --- offering the feat (#2586 Task 2) --------------------------------------------------------------------------------------------------

const warnedDrift = new Set();
/** Whispers the GM once per world session that the pinned text no longer matches (the feat stays disabled). */
function defaultWarnDrift(item) {
  const key = `${item?.id}:${descriptionHash(item?.system?.description?.value)}`;
  if (warnedDrift.has(key)) return;
  warnedDrift.add(key);
  const text = globalThis.game?.i18n?.localize?.(`${LANG}.Drift`) ?? "Devoted Guardian: the text changed.";
  globalThis.ChatMessage?.create?.({ content: `<p>${esc(text)}</p>`, whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) });
}

/** A combatant by id: a Foundry Collection has get(), the plain fixtures are arrays. */
const combatantById = (combat, id) => combat?.combatants?.get?.(id) ?? Array.from(combat?.combatants ?? []).find((c) => c?.id === id) ?? null;
const featOf = (actor) => itemsOf(actor).find((i) => (i?.type === "feat" || i?.type === "action") && i.name === DEVOTED_GUARDIAN.name) ?? null;
const raisedShield = (actor) => {
  const shield = actor?.heldShield;
  return shield && shield.isRaised && !shield.isBroken && !shield.isDestroyed ? shield : null;
};
const tokenGap = (a, b, gridSize) => {
  const { dx, dy } = footprintGapSquares(a, b, gridSize);
  return Math.max(dx, dy, 0);
};
/** True when the two tokens are within melee reach of each other (the same rule as the core's tokensAdjacent). */
export function tokensAdjacentDocs(a, b, gridSize) {
  return !!a && !!b && tokenGap(a, b, gridSize) <= MELEE_REACH_SQUARES;
}

/** "raise" (the log's last event is Raise a Shield), "other", or "unreadable" (no event logged this turn). */
export function lastActionRead(combat, combatant) {
  const log = getCreatureLog(combat, combatant.id);
  if (lastActionWas(log, { name: "raise-a-shield" })) return "raise";
  return log.current.length ? "other" : "unreadable";
}

/**
 * Whether `combatant` can use Devoted Guardian now: `{ ok, reason?, wards: [combatantId], note?, item? }`. `reason` is one of no-feat, drifted,
 * shield, actions, last-action, no-adjacent. `deps`: actionsRemaining (omit for a player, whose card already cost the action), warnDrift(item).
 * Wards are the adjacent standing creatures other than the guardian (any creature, as the feat says; the AI narrows to allies).
 */
export function devotedGuardianOffer(combat, combatant, deps = {}) {
  const none = (reason, extra = {}) => ({ ok: false, reason, wards: [], ...extra });
  const actor = combatant?.actor;
  const item = featOf(actor);
  if (!item) return none("no-feat");
  if (!isDevotedGuardian(item)) {
    (deps.warnDrift ?? defaultWarnDrift)(item);
    return none("drifted");
  }
  if (!raisedShield(actor)) return none("shield");
  const cost = featActionCost(item);
  if (cost === null || (deps.actionsRemaining !== undefined && cost > deps.actionsRemaining)) return none("actions");
  const read = lastActionRead(combat, combatant);
  if (read === "other") return none("last-action");
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const wards = Array.from(combat?.combatants ?? [])
    .filter((c) => c && c.id !== combatant.id && !c.isDefeated && c.actor && c.token && tokensAdjacentDocs(combatant.token, c.token, gridSize))
    .map((c) => c.id);
  if (!wards.length) return none("no-adjacent");
  return { ok: true, wards, item, cost, ...(read === "unreadable" ? { note: `${LANG}.LastActionNote` } : {}) };
}

const REASON_KEY = { shield: "NoShield", actions: "NoActions", "last-action": "LastAction", "no-adjacent": "NoAdjacent" };

/** True for the Devoted Guardian feat's own chat card (not a roll it made). */
export function isDevotedGuardianCard(message) {
  const pf2e = message?.flags?.pf2e;
  if (!pf2e || pf2e.context) return false;
  if (pf2e.origin?.type !== "feat" && pf2e.origin?.type !== "action") return false;
  return Array.isArray(pf2e.origin.rollOptions) && pf2e.origin.rollOptions.includes(`origin:item:slug:${DEVOTED_GUARDIAN.slug}`);
}

async function defaultChoose(options) {
  const { promptChooseOption } = await import("./choice-prompts.mjs");
  const prompt = globalThis.game.i18n.localize(`${LANG}.Prompt`);
  const picked = await promptChooseOption({ name: DEVOTED_GUARDIAN.name }, prompt, options);
  return !picked || picked === "cancel" ? null : picked;
}

function defaultDeps() {
  const game = globalThis.game;
  return {
    game, log: console, applyWard,
    localize: (key) => game?.i18n?.localize?.(key) ?? key,
    notify: (text) => globalThis.ui?.notifications?.warn(text),
    choose: defaultChoose,
    emit: (msg) => game.socket.emit(SOCKET, msg),
    ownsActor: (actor, user) => !!actor?.testUserPermission?.(user, "OWNER"),
  };
}

/**
 * createChatMessage: the author's own client reacts to their Devoted Guardian card: checks the offer, asks which adjacent creature to guard, then
 * applies the ward (a GM client) or asks the active GM client to (a player client cannot write to another actor). Never throws.
 */
export async function onDevotedGuardianCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!isDevotedGuardianCard(message)) return;
    if (message.author?.id !== d.game.user?.id) return;
    const combat = d.game.combats?.contents?.find(
      (c) => c.scene?.id === message.speaker?.scene && d.isModuleCombat(c) && (c.started ?? c.round > 0),
    );
    if (!combat) return;
    const mover = combat.combatants.find((c) => c.tokenId === message.speaker?.token);
    if (!mover || mover.isDefeated || mover.getFlag(MODULE_ID, "agentControlled") || combat.combatant?.id !== mover.id) return;
    const offer = devotedGuardianOffer(combat, mover);
    if (!offer.ok) {
      if (REASON_KEY[offer.reason]) d.notify(d.localize(`${LANG}.${REASON_KEY[offer.reason]}`));
      return;
    }
    if (offer.note) d.notify(d.localize(offer.note));
    const options = offer.wards.map((id) => ({ value: id, label: combatantById(combat, id)?.name ?? id }));
    const wardId = await d.choose(options);
    if (!wardId || !offer.wards.includes(wardId)) return;
    if (d.game.user.isGM) return void (await d.applyWard(combat, mover, combatantById(combat, wardId), d));
    d.emit({ type: RELAY_TYPE, combatId: combat.id, guardianId: mover.id, wardId });
  } catch (err) {
    d.log.error?.(`${TAG} the Devoted Guardian card handler failed:`, err?.message ?? err);
  }
}

/**
 * Active GM client: a player's Devoted Guardian asked for its ward. The sender (the socket-authenticated id) must own the guardian, which must
 * be on turn, player-controlled, with the offer still holding and the ward adjacent now. Never throws; resolves whether it applied.
 */
export async function handleDevotedGuardianRelay(msg, senderId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (msg?.type !== RELAY_TYPE || !senderId || !d.game?.users?.activeGM?.isSelf) return false;
    const user = d.game.users.get?.(senderId);
    const combat = d.game.combats?.get?.(msg.combatId);
    const guardian = combatantById(combat, msg.guardianId);
    const ward = combatantById(combat, msg.wardId);
    if (!user || !combat || !guardian || !ward) return false;
    if (!(combat.started ?? combat.round > 0) || combat.combatant?.id !== guardian.id) return false;
    if (guardian.getFlag?.(MODULE_ID, "agentControlled") || !d.ownsActor(guardian.actor, user)) return false;
    const offer = devotedGuardianOffer(combat, guardian);
    if (!offer.ok || !offer.wards.includes(ward.id)) return false;
    return (await d.applyWard(combat, guardian, ward, d))?.applied === true;
  } catch (err) {
    d.log.error?.(`${TAG} the Devoted Guardian relay failed:`, err?.message ?? err);
    return false;
  }
}

// --- the AI Champion (#2586 Task 2) ---------------------------------------------------------------------------------------------------

/** The adjacent allies of `combatant` as pickAiWard candidates, from an offer's ward ids. */
function aiWardCandidates(combat, combatant, wardIds) {
  return wardIds
    .map((id) => combatantById(combat, id))
    .filter((c) => c && !areHostile(combat, combatant, c))
    .map((c) => ({
      id: c.id, name: c.name ?? c.actor?.name ?? c.id, ally: true,
      ac: Number(c.actor?.system?.attributes?.ac?.value), hp: Number(c.actor?.system?.attributes?.hp?.value),
    }));
}

/** The AI feat vocabulary entries (none, or one) for `combatant`: the feat guarding the adjacent ally with the lowest AC. Never throws. */
export function devotedGuardianEntries(combat, combatant, actionsRemaining, deps = {}) {
  try {
    const offer = devotedGuardianOffer(combat, combatant, { actionsRemaining, ...deps });
    if (!offer.ok) return [];
    const ward = pickAiWard(aiWardCandidates(combat, combatant, offer.wards));
    if (!ward) return [];
    const bonus = wardBonus(raisedShield(combatant.actor));
    const item = offer.item;
    return [{
      itemId: item.id, slug: DEVOTED_GUARDIAN.slug, name: item.name, cost: offer.cost, traits: item.system?.traits?.value ?? [],
      wardId: ward.id, bonus,
      summary: `guard ${ward.name}: +${bonus} circumstance bonus to AC while the shield stays raised and they stay adjacent`,
    }];
  } catch (err) {
    console.warn(`${TAG} offering Devoted Guardian failed:`, err?.message ?? err);
    return [];
  }
}

/** Runs the AI's Devoted Guardian: everything is re-read now; a use that no longer holds is `{ performed: false }` and changes nothing. */
export async function executeDevotedGuardian(combat, combatant, candidate, deps = {}) {
  const noop = { performed: false };
  try {
    const offer = devotedGuardianOffer(combat, combatant);
    if (!offer.ok || offer.item.id !== candidate?.itemId || offer.cost !== candidate.cost) return noop;
    const ward = aiWardCandidates(combat, combatant, offer.wards).find((w) => w.id === candidate.wardId);
    if (!ward) return noop;
    const wardCombatant = combatantById(combat, ward.id);
    const res = await applyWard(combat, combatant, wardCombatant, deps);
    if (!res.applied) return noop;
    return { performed: true, attacks: 0, tone: "success", text: `${offer.item.name}: ${combatant.name} guards ${ward.name}, +${res.bonus} circumstance bonus to AC while the shield stays raised and they stay adjacent` };
  } catch (err) {
    console.warn(`${TAG} Devoted Guardian failed:`, err?.message ?? err);
    return noop;
  }
}

// --- keeping it in step (#2586 Task 3) -------------------------------------------------------------------------------------------------

/**
 * Where a moving token WILL be, by token id, from the updateToken payload (#2586). v14 fires that hook once, when a move starts, and the token
 * DOCUMENT keeps its old position until the movement animation lands, with no later updateToken, so every recheck judges a token at its pending
 * destination instead. An entry holds only the axes the payload gave (`{ x?, y?, width?, height? }`; the rest comes from the document), is replaced
 * by a newer payload for the token, and is dropped when the document holds every stored axis (the move landed), or the token is deleted.
 */
const pendingArrivals = new Map();
/** Forgets every pending destination (tests). */
export const clearWardArrivals = () => pendingArrivals.clear();
const POSITION_AXES = ["x", "y", "width", "height"];
const finiteAxes = (src) => Object.fromEntries(POSITION_AXES.filter((k) => Number.isFinite(src?.[k])).map((k) => [k, src[k]]));

/**
 * The destination an updateToken payload carries: top-level x/y/width/height; an axis it lacks comes from `_movement`'s destination (or its last
 * waypoint), then from the last `_movementHistory` waypoint (live shape: `{x, _movementHistory: [..., {x, y, action, movementId, ...}], _id}`).
 * Returns only the axes it could read, or null when none.
 */
export function movementDestination(changes) {
  const moves = Object.values(changes?._movement && typeof changes._movement === "object" ? changes._movement : {});
  const last = moves.at(-1);
  const history = Array.isArray(changes?._movementHistory) ? changes._movementHistory : [];
  const dest = { ...finiteAxes(history.at(-1)), ...finiteAxes(last?.waypoints?.at?.(-1)), ...finiteAxes(last?.destination), ...finiteAxes(changes) };
  return Object.keys(dest).length ? dest : null;
}

/** `tokens` with each pending (or explicitly given) destination laid over its token: plain `{id, actor, x, y, width, height}`, nothing else read. */
function withArrivals(tokens, given = {}) {
  const byId = new Map(tokens.map((t) => [t.id, t]));
  for (const [id, dest] of pendingArrivals) {
    const doc = byId.get(id);
    if (!doc || POSITION_AXES.every((k) => !(k in dest) || doc[k] === dest[k])) pendingArrivals.delete(id);
  }
  const arrivals = { ...Object.fromEntries(pendingArrivals), ...given };
  return tokens.map((t) => {
    const dest = arrivals[t.id];
    return dest ? { id: t.id, actor: t.actor, x: t.x, y: t.y, width: t.width, height: t.height, ...finiteAxes(dest) } : t;
  });
}

const tokensOf = (scene) => Array.from(scene?.tokens ?? []);
const sameActor = (a, b) => !!a && !!b && (a === b || (a.id != null && a.id === b.id));

/**
 * Why a ward effect has to go, or null when it holds. `ctx`: scene, tokens, combats (active combats on the scene), goneCombatantIds, getActor.
 * Checked in order: the guardian is gone, a token left the scene, a combatant left the combat, the shield (not held, broken, lowered), adjacency.
 */
function endReason(effect, ctx) {
  const flag = wardFlagOf(effect);
  const wardActor = effect.parent;
  const guardianToken = ctx.tokens.find((t) => t.id === flag.guardianTokenId);
  const guardianActor = guardianToken?.actor ?? ctx.getActor(flag.guardianActorId);
  if (!guardianActor) return "the guardian is gone";
  const wardTokens = ctx.tokens.filter((t) => sameActor(t.actor, wardActor));
  if (!guardianToken || !wardTokens.length) return "a token left the scene";
  const gone = new Set(ctx.goneCombatantIds);
  const inCombat = ctx.combats.some((c) => {
    const members = Array.from(c?.combatants ?? []).filter((m) => !gone.has(m.id));
    return members.some((m) => m.tokenId === guardianToken.id) && wardTokens.some((t) => members.some((m) => m.tokenId === t.id));
  });
  if (!inCombat) return "the combat ended or they left it";
  const shield = guardianActor.heldShield;
  if (!shield || shield.id !== flag.shieldId) return "the shield is no longer held";
  if (shield.isBroken || shield.isDestroyed) return "the shield is broken";
  if (!shield.isRaised) return "the shield is lowered";
  const gridSize = ctx.scene?.grid?.size ?? 100;
  if (!wardTokens.some((t) => tokensAdjacentDocs(guardianToken, t, gridSize))) return "they are no longer adjacent";
  return null;
}

const defaultCombatsOn = (scene) => Array.from(globalThis.game?.combats ?? []).filter((c) => c?.scene?.id === scene?.id);

/**
 * Removes every ward effect on `scene` whose conditions no longer hold, posting one card per guardian naming the reason. Idempotent (a held
 * effect, or none, changes nothing) and never throws, so a hook can call it freely. `deps`: post, combats(scene), getActor(id), excludeCombatId
 * (a combat being deleted), goneCombatantIds (combatants being deleted: the hook may fire before the collection drops them).
 */
export async function recheckWards(scene, deps = {}) {
  try {
    const worldActors = deps.worldActors ?? globalThis.game?.actors;
    const effects = wardEffectsOf(scene, null, worldActors);
    if (!effects.length) return;
    const ctx = {
      scene, tokens: withArrivals(tokensOf(scene), deps.arrivals),
      combats: (deps.combats ?? defaultCombatsOn)(scene).filter((c) => c?.id !== deps.excludeCombatId),
      goneCombatantIds: deps.goneCombatantIds ?? [],
      getActor: deps.getActor ?? ((id) => globalThis.game?.actors?.get?.(id) ?? null),
    };
    const reasons = new Map();
    for (const effect of effects) {
      const guardianId = wardFlagOf(effect).guardianActorId;
      if (reasons.has(guardianId)) continue;
      const reason = endReason(effect, ctx);
      if (reason) reasons.set(guardianId, reason);
    }
    for (const [guardianId, reason] of reasons) await removeWard(guardianId, reason, { scene, post: deps.post, worldActors });
  } catch (err) {
    console.error(`${TAG} re-checking the Devoted Guardian wards failed:`, err?.message ?? err);
  }
}

// Hook bodies. They run on the active GM client only (the one that may delete another actor's effect), and defer the re-check one tick so
// pf2e has prepared the actor (heldShield / isRaised derive from prepared data) before it is read. Each never throws.
const defaultHookDeps = () => ({
  isGm: () => !!globalThis.game?.users?.activeGM?.isSelf,
  defer: (fn) => setTimeout(fn, 0),
  recheck: (scene, opts) => recheckWards(scene, opts),
  scenesWithWards: () => Array.from(globalThis.game?.scenes ?? []).filter((s) => wardEffectsOf(s).length),
});
const hookDeps = (deps) => ({ ...defaultHookDeps(), ...deps });
const slugOfItem = (item) => item?.slug ?? item?.system?.slug ?? null;

/** True for what can change a ward's standing: a shield, PF2e's Raise a Shield effect, or a ward effect itself. */
const relevantItem = (item) => item?.type === "shield" || (item?.type === "effect" && (slugOfItem(item) === "raise-a-shield" || isWardEffect(item)));

export async function onWardItemChange(item, _info = {}, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm() || !relevantItem(item)) return;
    for (const scene of d.scenesWithWards()) d.defer(() => d.recheck(scene, {}));
  } catch (err) {
    console.error(`${TAG} the Devoted Guardian item hook failed:`, err?.message ?? err);
  }
}

/** True when an updateToken payload moved or resized a token: top-level x/y, a v14 `_movement`-only payload (#87, #2586), elevation or size. */
const movedOrResized = (changes) => isPositionChange(changes) || ["elevation", "width", "height"].some((k) => k in changes);

/** updateToken (after the update, unlike moveToken, which fires before the document holds the new position). */
export async function onWardTokenUpdated(tokenDoc, changes, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm() || !changes || !movedOrResized(changes)) return;
    const dest = movementDestination(changes);
    if (dest && tokenDoc?.id != null) pendingArrivals.set(tokenDoc.id, dest);
    if (tokenDoc?.parent) d.defer(() => d.recheck(tokenDoc.parent, {}));
  } catch (err) {
    console.error(`${TAG} the Devoted Guardian token hook failed:`, err?.message ?? err);
  }
}

export async function onWardTokenDeleted(tokenDoc, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm()) return;
    pendingArrivals.delete(tokenDoc?.id);
    if (tokenDoc?.parent) d.defer(() => d.recheck(tokenDoc.parent, {}));
  } catch (err) {
    console.error(`${TAG} the Devoted Guardian token-deleted hook failed:`, err?.message ?? err);
  }
}

export async function onWardCombatantDeleted(combatant, deps = {}) {
  const d = hookDeps(deps);
  try {
    const scene = combatant?.combat?.scene ?? combatant?.parent?.scene;
    if (!d.isGm() || !scene) return;
    d.defer(() => d.recheck(scene, { goneCombatantIds: [combatant.id] }));
  } catch (err) {
    console.error(`${TAG} the Devoted Guardian combatant hook failed:`, err?.message ?? err);
  }
}

export async function onWardCombatDeleted(combat, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm() || !combat?.scene) return;
    d.defer(() => d.recheck(combat.scene, { excludeCombatId: combat.id }));
  } catch (err) {
    console.error(`${TAG} the Devoted Guardian combat hook failed:`, err?.message ?? err);
  }
}

/**
 * Registers the card hook and the re-check hooks. Handlers are wrapped so Foundry's extra hook arguments never become
 * `deps`. The socket receiver is `registerDevotedGuardianSocket`, registered at ready by module.mjs (#2642). `core.isModuleCombat`
 * comes from the caller because this module never imports dungeon-combat.mjs (#2388).
 */
export function registerDevotedGuardianHooks(hooks = globalThis.Hooks, { isModuleCombat } = {}) {
  hooks.on("createChatMessage", (message) => onDevotedGuardianCard(message, { isModuleCombat }));
  hooks.on("updateItem", (item, changes) => onWardItemChange(item, { changes }));
  hooks.on("deleteItem", (item) => onWardItemChange(item, { deleted: true }));
  hooks.on("updateToken", (tokenDoc, changes) => onWardTokenUpdated(tokenDoc, changes));
  hooks.on("deleteToken", (tokenDoc) => onWardTokenDeleted(tokenDoc));
  hooks.on("deleteCombatant", (combatant) => onWardCombatantDeleted(combatant));
  hooks.on("deleteCombat", (combat) => onWardCombatDeleted(combat));
}

/**
 * The GM-side socket receiver for a player's Devoted Guardian relay. `game.socket` does not exist at module load (#1568, #2642), so
 * module.mjs registers this from a `Hooks.once("ready")` handler, never at top level.
 */
export function registerDevotedGuardianSocket(socket = globalThis.game?.socket) {
  if (!socket?.on) {
    console.error("pf2e-dungeon-crawl | #2586: game.socket is missing at ready; Devoted Guardian relays will not reach the GM");
    return;
  }
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === RELAY_TYPE) handleDevotedGuardianRelay(msg, senderId);
  });
}
