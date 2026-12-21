/**
 * #2593: Monster Hunter (pf2e 8.7.2, Ranger class feat, level 1, passive, no rule elements): "As part of the action used to Hunt your Prey, you can attempt a
 * check to Recall Knowledge about your prey. When you critically succeed at identifying your hunted prey with Recall Knowledge, you note a weakness in the
 * creature's defenses ... You gain a +1 circumstance bonus to your next attack roll against that prey, and any ally you tell gains the same benefit. You can
 * give bonuses from Monster Hunter only once per day against a particular creature."
 *
 * The bonus itself is the pack's `Effect: Monster Hunter` (a TokenMark on the prey, a +1 circumstance FlatModifier predicated on the mark and removed after the
 * roll, upgraded to +2 by the origin's `legendary-monster-hunter` tag): this module only rolls the check, decides who receives the effect, creates it from the
 * pack with the Ranger as origin and keeps the once-a-day record. Master Monster Hunter makes a success count too.
 *
 * Never imports dungeon-combat.mjs (#2388): the AI wiring in the core is a thin call into this module.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { runRecallKnowledge, createNpcMarkEffect } from "./combat-leaves.mjs";
import { knowledgeSkillFor } from "./spellstrike.mjs";
import { markedTokenUuids } from "./targeted-feat-actions.mjs";
import { areHostile } from "./force-hostility.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495

export const MODULE_ID = "pf2e-dungeon-crawl";
export const TAG = `${MODULE_ID} | #2593:`;

export const MONSTER_HUNTER = Object.freeze({ name: "Monster Hunter", slug: "monster-hunter", descriptionHash: "193eeaa221543a" });
export const MASTER_SLUG = "master-monster-hunter";
/** The pack effect (feat-effects, `Effect: Monster Hunter`, _id W2tWq0gdAcnoz2MO). */
export const EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.W2tWq0gdAcnoz2MO";
export const ONCE_PER_DAY_SECONDS = 86400;
/**
 * The roll option the module's own free check carries (`runRecallKnowledge`'s `rollOptions` ride into `flags.pf2e.context.options`). Read live (v0.134.343):
 * pf2e's Recall Knowledge card has `context.target: null` (a hidden numeric DC builds no target context, Statistic.roll) and the actor-wide `feature:hunt-prey`
 * / `self:effect:hunt-prey` options sit on every card of a hunting Ranger, so neither says which creature a check was about; this marker does, for the one
 * check the feat grants (the free check after Hunt Prey).
 */
export const FREE_CHECK_OPTION = "pf2e-dungeon-crawl:monster-hunter-free-check";
/** `flags.pf2e-dungeon-crawl.monsterHunter = { <target actor id>: <world time of the last bonus, seconds> }` on the Ranger. */
export const RECORD_FLAG = "monsterHunter";

const itemsOf = (actor) => Array.from(actor?.items ?? []);
/** The actor's items of one type: the prepared per-type array on a live actor, else a filter over `items`. */
const itemsOfType = (actor, type) => (Array.isArray(actor?.itemTypes?.[type]) ? actor.itemTypes[type] : itemsOf(actor).filter((i) => i?.type === type));
const slugOf = (item) => item?.system?.slug ?? item?.slug ?? String(item?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** True for the real Monster Hunter text (name and description hash); a drifted text is false. */
export function isMonsterHunter(item) {
  if (!item || item.name !== MONSTER_HUNTER.name) return false;
  return descriptionHash(item.system?.description?.value) === MONSTER_HUNTER.descriptionHash;
}

/** True when `actor` has Master Monster Hunter (a success counts as well as a critical success). */
export function hasMasterMonsterHunter(actor) {
  return itemsOfType(actor, "feat").some((f) => slugOf(f) === MASTER_SLUG);
}

/** Whether a Recall Knowledge degree gives the bonus: a critical success, and a success too with Master Monster Hunter. */
export function qualifies(outcome, { master = false } = {}) {
  return outcome === "criticalSuccess" || (master === true && outcome === "success");
}

const readRecord = (actor) => {
  const rec = actor?.getFlag?.(MODULE_ID, RECORD_FLAG) ?? actor?.flags?.[MODULE_ID]?.[RECORD_FLAG];
  return rec && typeof rec === "object" ? rec : {};
};

/** True when the Ranger gave a Monster Hunter bonus against this creature less than a day (86400 s of world time) ago. */
export function usedToday(actor, targetActorId, worldTime) {
  const last = Number(readRecord(actor)[targetActorId]);
  return Number.isFinite(last) && Number(worldTime) - last < ONCE_PER_DAY_SECONDS;
}

/** Records the bonus against `targetActorId` at `worldTime`, keeping the other creatures' records. */
export async function recordUse(actor, targetActorId, worldTime) {
  await actor.setFlag(MODULE_ID, RECORD_FLAG, { ...readRecord(actor), [targetActorId]: worldTime });
}

/**
 * The combatants that receive the bonus: the Ranger first, then (a player) the picked allies or (the AI) every ally; never a defeated one, never a creature
 * outside `allies`, the Ranger once. `allies` are the combat's allied combatants (see alliesOf).
 */
export function chooseReceivers({ ranger, allies = [], picked = [], ai = false }) {
  const wanted = new Set(picked ?? []);
  const out = [ranger];
  for (const c of allies) {
    if (!c || c.id === ranger?.id || c.isDefeated || out.includes(c)) continue;
    if (ai || wanted.has(c.id)) out.push(c);
  }
  return out;
}

// --- the check, the effect and the receivers (#2593 Task 2) -------------------------------------------------------------------------------------------------

const LANG = "PF2EDC.Dungeon.Combat.MonsterHunter";
/** The module socket channel (module.<id>) and the type a player's client sends the active GM client. */
export const SOCKET = `module.${MODULE_ID}`;
export const RELAY_TYPE = "monsterHunterRelay";
/** The slug of the TokenMark rule on `Effect: Hunt Prey` and on `Effect: Monster Hunter`. */
const PREY_MARK = "hunted-prey";
const BONUS_MARK = "monster-hunter";
const LEGENDARY_TAG = "legendary-monster-hunter";
/** `flags.pf2e-dungeon-crawl.monsterHunterEffect = true` on the effects this module made. */
export const EFFECT_FLAG = "monsterHunterEffect";

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const DEGREE_LABEL = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };
const featOf = (actor) => itemsOfType(actor, "feat").find((i) => i?.name === MONSTER_HUNTER.name) ?? null;
const isAgent = (combatant) => !!combatant?.getFlag?.(MODULE_ID, "agentControlled");
const combatantById = (combat, id) => combat?.combatants?.get?.(id) ?? Array.from(combat?.combatants ?? []).find((c) => c?.id === id) ?? null;
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;

/** +2 with Legendary Monster Hunter (the tag it adds to the prepared Monster Hunter feat's `system.traits.otherTags`), else +1. */
export function bonusOf(item) {
  return Array.from(item?.system?.traits?.otherTags ?? []).includes(LEGENDARY_TAG) ? 2 : 1;
}

/** The standing combatants on `ranger`'s side: not the Ranger, not defeated, not hostile to it. */
export function alliesOf(combat, ranger) {
  return Array.from(combat?.combatants ?? []).filter((c) => c && c.id !== ranger?.id && !c.isDefeated && c.actor && !areHostile(combat, ranger, c));
}

/**
 * The combatant `actor` is hunting: the token its `Effect: Hunt Prey` marks. Read with markedTokenUuids (the TokenMark rule's `uuid`, which the system
 * writes back onto the rule source at creation, the same reader the Hunt Prey executor uses for a re-designation). Null with no mark or no such combatant.
 */
export function preyOf(combat, actor) {
  const uuids = markedTokenUuids(itemsOfType(actor, "effect"), PREY_MARK);
  for (const uuid of uuids) {
    const c = Array.from(combat?.combatants ?? []).find((x) => x?.token?.uuid === uuid);
    if (c) return c;
  }
  return null;
}

/** True for a Recall Knowledge skill-check card (`flags.pf2e.context`: a skill check whose roll options include `action:recall-knowledge`). */
export function isRecallKnowledgeCard(message) {
  const ctx = message?.flags?.pf2e?.context;
  return !!ctx && ctx.type === "skill-check" && Array.isArray(ctx.options) && ctx.options.includes("action:recall-knowledge");
}

const warnedDrift = new Set();
/** Whispers the GM once per world session that the pinned text no longer matches (the feat stays ignored). */
function defaultWarnDrift(item) {
  const key = `${item?.id}:${descriptionHash(item?.system?.description?.value)}`;
  if (warnedDrift.has(key)) return;
  warnedDrift.add(key);
  const text = globalThis.game?.i18n?.localize?.(`${LANG}.Drift`) ?? "Monster Hunter: the text changed.";
  globalThis.ChatMessage?.create?.({ content: `<p>${esc(text)}</p>`, whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) });
}

/** The real Monster Hunter feat of `actor`, else null (a drifted text warns once through `warnDrift` and is ignored). */
function usableFeat(actor, warnDrift) {
  const item = featOf(actor);
  if (!item) return null;
  if (!isMonsterHunter(item)) {
    warnDrift(item);
    return null;
  }
  return item;
}

const processedStore = new Set();
const handledStore = new Set();

function defaultDeps() {
  const game = globalThis.game;
  return {
    game, log: console, processed: processedStore, handled: handledStore,
    now: () => globalThis.game?.time?.worldTime ?? 0,
    emit: (msg) => game.socket.emit(SOCKET, msg),
    ownsActor: (actor, user) => !!actor?.testUserPermission?.(user, "OWNER"),
    warnDrift: defaultWarnDrift,
    post: (html) => globalThis.ChatMessage?.create?.({ content: html }),
    recall: (actor, target, opts) => runRecallKnowledge(actor, target, opts),
    skill: (actor, target) => knowledgeSkillFor(actor, target),
    createEffect: (ranger, item, recipient, prey) => createNpcMarkEffect(ranger, item, recipient, prey, { effectUuid: EFFECT_UUID, markSlug: BONUS_MARK, flags: { [EFFECT_FLAG]: true }, ticket: "#2593" }),
    confirm: defaultConfirm,
    pickAllies: defaultPickAllies,
    combatOf: (message) => {
      const combat = Array.from(game?.combats ?? []).find((c) => c.scene?.id === message?.speaker?.scene && (c.started ?? c.round > 0));
      const combatant = combat ? combatantForTokenId(combat, message?.speaker?.token) : null;
      return { combat, combatant };
    },
    combatOfActor: (actor) => {
      for (const combat of Array.from(game?.combats ?? [])) {
        if (!(combat.started ?? combat.round > 0)) continue;
        const combatant = Array.from(combat.combatants ?? []).find((c) => c.actor?.id === actor?.id);
        if (combatant) return { combat, combatant };
      }
      return { combat: null, combatant: null };
    },
  };
}

/** The free check's prompt on a player's client: true to roll. */
async function defaultConfirm(preyName) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  const i18n = globalThis.game?.i18n;
  if (!DialogV2?.confirm || !i18n) return false;
  return !!(await DialogV2.confirm({
    window: { title: i18n.localize(`${LANG}.RollTitle`) },
    content: `<p>${esc(i18n.format(`${LANG}.RollContent`, { prey: preyName }))}</p>`,
    yes: { label: i18n.localize(`${LANG}.Roll`) }, no: { label: i18n.localize(`${LANG}.Decline`) }, rejectClose: false,
  }));
}

/** The ally prompt on a player's client: the ids of the allies told. */
async function defaultPickAllies(allies) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  const i18n = globalThis.game?.i18n;
  if (!DialogV2?.prompt || !i18n) return [];
  const boxes = allies.map((c) => `<label style="display:block"><input type="checkbox" name="ally" value="${esc(c.id)}"> ${esc(nameOf(c))}</label>`).join("");
  const picked = await DialogV2.prompt({
    window: { title: i18n.localize(`${LANG}.PickTitle`) }, content: `<p>${esc(i18n.localize(`${LANG}.PickContent`))}</p>${boxes}`,
    ok: { label: i18n.localize(`${LANG}.Tell`), callback: (_event, button) => Array.from(button.form.querySelectorAll('input[name="ally"]:checked')).map((i) => i.value) },
    rejectClose: false,
  });
  return Array.isArray(picked) ? picked : [];
}

/**
 * Gives the Monster Hunter bonus for a Recall Knowledge result about `prey`: `{ outcome, applied: [combatantId], blocked: "oncePerDay" | null }`.
 * Nothing unless the result qualifies (a critical success, or a success with Master Monster Hunter) and the real feat is on the Ranger. A second bonus against
 * the same creature inside a day is refused and the card says so. Otherwise the pack effect is created on each receiver (the Ranger and the told allies, or every
 * ally for the AI) with the Ranger as origin, the day is recorded on the Ranger and one card is posted. `opts`: picked (ally combatant ids), ai.
 * `deps`: createEffect(ranger, feat, recipient, prey), post(html), warnDrift, now(). Never throws.
 */
export async function applyMonsterHunter(combat, ranger, prey, outcome, { picked = [], ai = false } = {}, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const out = { outcome: outcome ?? null, applied: [], blocked: null };
  try {
    const item = usableFeat(ranger?.actor, d.warnDrift);
    if (!item || !prey?.actor || !qualifies(outcome, { master: hasMasterMonsterHunter(ranger.actor) })) return out;
    const now = d.now();
    const label = `<strong>${esc(MONSTER_HUNTER.name)}:</strong> ${esc(nameOf(ranger))}'s Recall Knowledge about ${esc(nameOf(prey))} is a ${DEGREE_LABEL[outcome] ?? esc(outcome)}`;
    if (usedToday(ranger.actor, prey.actor.id, now)) {
      out.blocked = "oncePerDay";
      await d.post(`<p>${label}, but bonuses from Monster Hunter can be given only once per day against a particular creature (once per day): no bonus this time.</p>`);
      return out;
    }
    const receivers = chooseReceivers({ ranger, allies: alliesOf(combat, ranger), picked: Array.isArray(picked) ? picked : [], ai });
    for (const recipient of receivers) {
      try {
        if (await d.createEffect(ranger, item, recipient, prey)) out.applied.push(recipient.id);
      } catch (err) {
        d.log.error?.(`${TAG} giving the Monster Hunter effect to ${nameOf(recipient)} failed:`, err?.message ?? err);
      }
    }
    if (!out.applied.length) return out;
    await recordUse(ranger.actor, prey.actor.id, now);
    const names = receivers.filter((c) => out.applied.includes(c.id)).map((c) => esc(nameOf(c))).join(", ");
    await d.post(`<p>${label}: ${names} gain a +${bonusOf(item)} circumstance bonus to the next attack roll against ${esc(nameOf(prey))}.</p>`);
  } catch (err) {
    d.log.error?.(`${TAG} Monster Hunter failed:`, err?.message ?? err);
  }
  return out;
}

/**
 * The AI's (and any GM-run Ranger's) free check: right after Hunt Prey, rolls the system's Recall Knowledge about the prey (no action) and applies the result
 * to the Ranger and every ally. `opts.prey` is the creature just marked (else read from the mark). `{ rolled, outcome, applied, blocked }`; `rolled` false
 * and nothing changed without the real feat, a prey or a roll. `deps`: recall(actor, prey, { statistic }), skill(actor, prey), plus applyMonsterHunter's.
 */
export async function resolveMonsterHunter(combat, ranger, { prey = null } = {}, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const none = { rolled: false, outcome: null, applied: [], blocked: null };
  try {
    const target = prey ?? preyOf(combat, ranger?.actor);
    if (!target?.actor || !usableFeat(ranger?.actor, d.warnDrift)) return none;
    const statistic = d.skill(ranger.actor, target);
    const result = await d.recall(ranger.actor, target, { statistic });
    if (!result?.rolled) return none;
    const res = await applyMonsterHunter(combat, ranger, target, result.outcome, { ai: true }, d);
    return { rolled: true, ...res };
  } catch (err) {
    d.log.error?.(`${TAG} the free Recall Knowledge check failed:`, err?.message ?? err);
    return none;
  }
}

// --- the player (#2593 Task 2) ---------------------------------------------------------------------------------------------------------------------------------

/**
 * createItem: the player's own client reacts to the Hunt Prey effect it just made (the prey is the mark's token) by offering the free Recall Knowledge check
 * from the Ranger's own skill; accepting rolls it (the roll's card then awards the bonus, see onRecallKnowledgeCard), declining rolls and spends nothing.
 * Once per effect. An AI Ranger is handled by resolveMonsterHunter. Never throws.
 */
export async function onHuntPreyEffect(item, userId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!userId || userId !== d.game?.user?.id || item?.type !== "effect") return;
    const uuid = markedTokenUuids([item], PREY_MARK)[0];
    const actor = item.parent;
    if (!uuid || !actor || d.processed.has(`hunt:${item.id}`)) return;
    const { combat, combatant } = d.combatOfActor(actor);
    if (!combat || !combatant || combatant.isDefeated || isAgent(combatant) || combat.combatant?.id !== combatant.id) return;
    const prey = Array.from(combat.combatants ?? []).find((c) => c?.token?.uuid === uuid);
    if (!prey?.actor || !usableFeat(actor, d.warnDrift)) return;
    d.processed.add(`hunt:${item.id}`);
    if (!(await d.confirm(nameOf(prey)))) return;
    await d.recall(actor, prey, { statistic: d.skill(actor, prey), rollOptions: [FREE_CHECK_OPTION] });
  } catch (err) {
    d.log.error?.(`${TAG} the Hunt Prey offer failed:`, err?.message ?? err);
  }
}

/**
 * What a Recall Knowledge card gives `combatant`: `{ item, prey, outcome }` when the Ranger has the real feat, the card's check was about the creature it
 * is hunting (its real target, or the module's free-check marker when pf2e left the target null) and its degree qualifies; null otherwise. The degree is the card's own (`flags.pf2e.context.outcome`).
 */
function awardFromCard(combat, combatant, card, warnDrift) {
  const actor = combatant?.actor;
  const item = usableFeat(actor, warnDrift);
  const ctx = card?.flags?.pf2e?.context;
  if (!item || !ctx) return null;
  const prey = preyOf(combat, actor);
  // A card with a real target must be about the prey; the module's own free check has none (pf2e writes `target: null`), so its marker stands for the prey.
  const aboutPrey = ctx.target?.token ? prey?.token?.uuid === ctx.target.token : !ctx.target && Array.isArray(ctx.options) && ctx.options.includes(FREE_CHECK_OPTION);
  if (!prey || !aboutPrey || !qualifies(ctx.outcome, { master: hasMasterMonsterHunter(actor) })) return null;
  return { item, prey, outcome: ctx.outcome };
}

/**
 * createChatMessage: the author's own client reacts to its Ranger's Recall Knowledge card about the hunted prey (the free check after Hunt Prey or a later
 * roll; once per card). On a qualifying degree it asks which allies to tell (not inside the day: nothing would be given), then applies the result (a GM
 * client) or sends the card to the active GM client (a player client cannot write to the allies' actors). Never throws.
 */
export async function onRecallKnowledgeCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!isRecallKnowledgeCard(message) || d.processed.has(message.id)) return;
    if (message.author?.id !== d.game?.user?.id) return;
    const { combat, combatant } = d.combatOf(message);
    if (!combat || !combatant || combatant.isDefeated || isAgent(combatant) || combat.combatant?.id !== combatant.id) return;
    const award = awardFromCard(combat, combatant, message, d.warnDrift);
    if (!award) return;
    d.processed.add(message.id);
    const allies = alliesOf(combat, combatant);
    const free = !usedToday(combatant.actor, award.prey.actor.id, d.now());
    const picked = free && allies.length ? ((await d.pickAllies(allies)) ?? []) : [];
    if (d.game.user.isGM) return void (await applyMonsterHunter(combat, combatant, award.prey, award.outcome, { picked, ai: false }, d));
    d.emit({ type: RELAY_TYPE, combatId: combat.id, combatantId: combatant.id, cardMessageId: message.id, picked });
  } catch (err) {
    d.log.error?.(`${TAG} the Recall Knowledge card handler failed:`, err?.message ?? err);
  }
}

/**
 * Active GM client: a player's Recall Knowledge card to apply. The sender (the socket-authenticated id) must own the actor, which must be the combatant on
 * turn, player-controlled and holding the real feat, and must have posted the card the relay names; the degree, the prey, the receivers (only allied combatants
 * among those picked) and the once-a-day rule are all read now, not taken from the sender. Once per card. Never throws; resolves whether a bonus was given.
 */
export async function handleMonsterHunterRelay(msg, senderId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (msg?.type !== RELAY_TYPE || !senderId || !d.game?.users?.activeGM?.isSelf) return false;
    if (!Array.isArray(msg.picked) || !msg.picked.every((id) => typeof id === "string")) return false;
    const user = d.game.users.get?.(senderId);
    const combat = d.game.combats?.get?.(msg.combatId);
    const combatant = combatantById(combat, msg.combatantId);
    const card = d.game.messages?.get?.(msg.cardMessageId);
    if (!user || !combat || !combatant || !isRecallKnowledgeCard(card) || card.author?.id !== senderId || card.speaker?.actor !== combatant.actor?.id) return false;
    if (d.handled.has(msg.cardMessageId)) return false;
    if (!(combat.started ?? combat.round > 0) || combat.combatant?.id !== combatant.id || isAgent(combatant) || !d.ownsActor(combatant.actor, user)) return false;
    const award = awardFromCard(combat, combatant, card, d.warnDrift);
    if (!award) return false;
    d.handled.add(msg.cardMessageId);
    const res = await applyMonsterHunter(combat, combatant, award.prey, award.outcome, { picked: msg.picked, ai: false }, d);
    return res.applied.length > 0;
  } catch (err) {
    d.log.error?.(`${TAG} the Monster Hunter relay failed:`, err?.message ?? err);
    return false;
  }
}

/** Registers the card and Hunt Prey effect hooks (wrapped so Foundry's extra hook arguments never become `deps`). The socket receiver is registered at ready. */
export function registerMonsterHunterHooks(hooks = globalThis.Hooks) {
  hooks.on("createChatMessage", (message) => onRecallKnowledgeCard(message));
  hooks.on("createItem", (item, _options, userId) => onHuntPreyEffect(item, userId));
}

/** The GM-side socket receiver. `game.socket` does not exist at module load (#1568, #2642): module.mjs registers this from a `ready` handler. */
export function registerMonsterHunterSocket(socket = globalThis.game?.socket) {
  if (!socket?.on) {
    console.error(`${TAG} game.socket is missing at ready; Monster Hunter relays will not reach the GM`);
    return;
  }
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === RELAY_TYPE) handleMonsterHunterRelay(msg, senderId);
  });
}
