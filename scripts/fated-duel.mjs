/**
 * #2175: Fated Duel (pf2e 8.7.2 feats/archetype/prophesied-monarch/fated-duel.json; Prophesied Monarch dedication feat, level 18, mythic, 1 action,
 * frequency once per week): "Spend a Mythic Point, and choose one opponent within 30 feet; you declare a Fated Duel against that opponent. If the
 * opponent accepts your challenge, you're locked in mystical combat together. Neither you nor your opponent can move more than 30 feet from each
 * other; you both can't be harmed by any creature other than each other; and you both can't harm any creature other than each other. ... if neither you
 * nor your opponent has defeated the other by the time 1 minute has passed, you both become Doomed 1. Your doomed conditions increase by 1 for each
 * additional minute that passes until one or both of you die. If your opponent refuses your challenge, you regain a Mythic Point and can immediately
 * attempt an Intimidation check at mythic proficiency to Demoralize them."
 *
 * The pure rules: the reviewed pin (name and description hash), the weekly gate, the duel record, who may hurt whom, the movement cap, the doom level and
 * how a damage source is attributed. Nothing here touches Foundry or imports the combat core (#2388); the Foundry-bound parts are fated-duel-feat.mjs,
 * fated-duel-guards.mjs and fated-duel-hooks.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

/** The reviewed feat: a changed text (hash) disables it. */
export const FATED_DUEL_SLUG = "fated-duel";
export const FATED_DUEL_HASH = "14f255d7cc12af";
export const FATED_DUEL = Object.freeze({ name: "Fated Duel", slug: FATED_DUEL_SLUG, descriptionHash: FATED_DUEL_HASH });

/** "choose one opponent within 30 feet" and "move more than 30 feet from each other". */
export const DUEL_RANGE_FEET = 30;
/** "1 minute", "each additional minute". */
export const DOOM_INTERVAL_SECONDS = 60;
/** The frequency `per: "P1W"` (once per week) in world seconds. */
export const WEEK_SECONDS = 7 * 24 * 60 * 60;
/** How long before a damage change a damage-roll chat message still counts as its source. OWNER APPROVAL NEEDED: not a rules number; the Ostovite chariot detector's own hint window (ostovite-chariot.mjs CRITICAL_HINT_TTL_MS). */
export const ATTRIBUTION_WINDOW_MS = 10_000; // OWNER APPROVAL NEEDED
/** The actor flag holding the world time the last Fated Duel was declared. */
export const WEEKLY_FLAG = "fatedDuelLast";
/** The combat flag holding the duel records (a plain Array). */
export const DUELS_FLAG = "fatedDuels";

/** True for the real Fated Duel text (name and description hash); a drifted text, another feat or no item is false. */
export function isFatedDuel(item) {
  if (!item || item.name !== FATED_DUEL.name) return false;
  const html = item.system?.description?.value;
  if (typeof html !== "string") return false;
  return descriptionHash(html) === FATED_DUEL.descriptionHash;
}

/** Whether the once-per-week use is available at world time `now`: no record, an unreadable record, or a record a full week old. A record from the future (a rewound clock) is spent. */
export function weeklyAvailable(actor, now) {
  const last = actor?.getFlag?.(MODULE_ID, WEEKLY_FLAG);
  if (!Number.isFinite(last)) return true;
  return now - last >= WEEK_SECONDS && now >= last;
}

/** A new duel record for combatants `a` and `b` ({ id, actorId } each), started at world time `now`. */
export function makeDuel({ a, b, now, id }) {
  return { id, aId: a.id, bId: b.id, aActorId: a.actorId, bActorId: b.actorId, startWorldTime: now, doomed: 0 };
}

const idsOf = (duel) => [duel.aId, duel.bId, duel.aActorId, duel.bActorId];

/** The record naming the creature (by combatant id or actor id), or null. */
export function duelOf(duels, someId) {
  if (!someId || !Array.isArray(duels)) return null;
  return duels.find((d) => d && idsOf(d).includes(someId)) ?? null;
}

/** The other duelist's combatant id (for a combatant id or actor id of one duelist), or null. */
export function otherOf(duel, someId) {
  if (!duel || !someId) return null;
  if (someId === duel.aId || someId === duel.aActorId) return duel.bId;
  if (someId === duel.bId || someId === duel.bActorId) return duel.aId;
  return null;
}

/**
 * "you both can't be harmed by any creature other than each other; and you both can't harm any creature other than each other". Damage to the victim
 * from the source is allowed unless (the victim is a duelist and the source is not the other duelist) or (the source is a duelist and the victim is not
 * the other duelist). No attributable source is allowed (persistent damage, hazards, falling), and a duelist's damage to itself is not harm by another
 * creature. Ids are combatant ids or actor ids.
 */
export function damageAllowed({ duels, victimId, sourceId }) {
  if (!sourceId) return true;
  if (sourceId === victimId) return true;
  const victimDuel = duelOf(duels, victimId);
  const sourceDuel = duelOf(duels, sourceId);
  if (!victimDuel && !sourceDuel) return true;
  return !!victimDuel && victimDuel === sourceDuel;
}

/** "move more than 30 feet from each other": the distance after the move; an unreadable distance fails closed. */
export function moveBreaksDuel({ distanceFeetAfter }) {
  return !(Number.isFinite(distanceFeetAfter) && distanceFeetAfter <= DUEL_RANGE_FEET);
}
export const moveAllowed = (args) => !moveBreaksDuel(args ?? {});

/** The Doomed value both duelists have reached after `elapsedSeconds` of an undecided duel: 0 below a minute, 1 at a minute, +1 per further full minute. */
export function doomedLevel(elapsedSeconds) {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < DOOM_INTERVAL_SECONDS) return 0;
  return 1 + Math.floor((elapsedSeconds - DOOM_INTERVAL_SECONDS) / DOOM_INTERVAL_SECONDS);
}

const refIs = (ref, kind, id) => typeof ref === "string" && !!id && (ref === `${kind}.${id}` || ref.endsWith(`.${kind}.${id}`));

/**
 * Who dealt the damage that lowered `victim` ({ actorId, tokenIds }): the module's own noted source (a combatant id) first, else the speaker of the
 * newest damage-roll chat message aimed at the victim within ATTRIBUTION_WINDOW_MS (an actor id). `{ kind, id }` or null when nothing attributes it.
 */
export function attributeDamage({ noted = null, messages = [], victim, now }) {
  if (noted?.attackerCombatantId) return { kind: "combatant", id: noted.attackerCombatantId };
  const list = Array.from(messages ?? []);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i];
    const ctx = m?.flags?.pf2e?.context;
    if (ctx?.type !== "damage-roll") continue;
    const stamp = Number(m.timestamp);
    if (!Number.isFinite(stamp) || now - stamp > ATTRIBUTION_WINDOW_MS) continue;
    const target = ctx.target ?? null;
    if (!target) continue;
    const aimed = refIs(target.actor, "Actor", victim?.actorId) || (victim?.tokenIds ?? []).some((t) => refIs(target.token, "Token", t));
    if (!aimed) continue;
    const actorId = m.speaker?.actor;
    if (typeof actorId === "string" && actorId) return { kind: "actor", id: actorId };
  }
  return null;
}

/**
 * The acceptance decision as a reaction-decision row (as Cover Fire's duck, #1878): not in REACTION_DEFS (the opponent owns no such item), `free` skips the
 * one-reaction economy, `decision` makes an NPC opponent take the model branch even when it is the only option, and every fallback path declines a
 * `decision` row (npc-reactions.mjs fallbackReaction), so a timeout, no answer or a service failure refuses the duel.
 */
export const FATED_DUEL_ACCEPT_DEF = Object.freeze({
  id: "fated-duel-accept",
  label: "Accept the Fated Duel",
  kind: "fatedDuelAccept",
  priority: 5,
  policy: () => false,
  free: true,
  decision: true,
});

export function fatedDuelOption({ duelist, opponent } = {}) {
  const who = duelist?.name ?? "A mythic duelist";
  return {
    reactor: opponent,
    def: FATED_DUEL_ACCEPT_DEF,
    ctx: {
      promptText: "Neither of you can move more than 30 feet from the other, neither can be harmed by anyone but the other, and neither can harm anyone but the other. If neither has defeated the other after 1 minute you both become Doomed 1, rising by 1 each further minute until one or both of you die. If you refuse, the challenger regains the Mythic Point and attempts an Intimidation check at mythic proficiency to Demoralize you.",
      summary: `Accept the Fated Duel: ${who} challenges you. If you accept, neither of you can move more than 30 feet from the other, neither can be harmed by anyone but the other, neither can harm anyone but the other, and if neither has defeated the other after 1 minute you both become Doomed 1 (+1 each further minute) until one or both of you die. If you refuse, ${who} regains the Mythic Point and attempts an Intimidation check at mythic proficiency to Demoralize you.`,
    },
  };
}

const isRecord = (d) => !!d && typeof d === "object" && typeof d.id === "string" && typeof d.aId === "string" && typeof d.bId === "string";

/** The duel records on `combat` (a plain Array under the combat flag); anything malformed is dropped. A deleted flag means no duel (the GM ends a duel that way). */
export function readDuels(combat) {
  const flag = combat?.getFlag?.(MODULE_ID, DUELS_FLAG);
  return Array.isArray(flag) ? flag.filter(isRecord) : [];
}

/** Writes the whole Array (Foundry merges objects but replaces arrays, so a read-modify-write of the full list is the one safe write). */
export function writeDuels(combat, duels) {
  return combat.setFlag(MODULE_ID, DUELS_FLAG, duels);
}
