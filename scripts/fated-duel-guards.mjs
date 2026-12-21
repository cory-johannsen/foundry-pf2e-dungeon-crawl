/**
 * #2175: the Fated Duel guards (rule text in fated-duel.mjs), all reading the duel records on the combat flag so that deleting the record ends every guard:
 *  - the AI target filter (`filterDuelOpponents`): a duelist's opponents are only the other duelist ("you both can't harm any creature other than each other");
 *  - the movement cap (`handleDuelTokenUpdate`, preUpdateToken): "Neither you nor your opponent can move more than 30 feet from each other", forced movement
 *    and teleports included (they are all token updates of x or y);
 *  - the damage guard (`stashDuelHp` / `handleDuelHpChange`, the preUpdateActor / updateActor pair): "you both can't be harmed by any creature other than each
 *    other", reverting the HP after the fact because a preUpdateActor cancel cannot know the source;
 *  - the doom clock (`runDuelClock`, updateWorldTime) and the ending (`endDuelsFor`, `endDuelsAtDefeat`).
 *
 * Never imports dungeon-combat.mjs (#2388). Every function takes an optional `deps` (combat(), isActiveGm(), post(html), now() in ms, messages(),
 * peekSource(actorId)) that defaults to the live world.
 */
import { MODULE_ID, readDuels, writeDuels, duelOf, otherOf, damageAllowed, moveBreaksDuel, attributeDamage, doomedLevel } from "./fated-duel.mjs";
import { noteDamageSource, takeDamageSource } from "./npc-trigger-abilities.mjs";
import { conditionValue } from "./combat-primitives.mjs";
import { pf2eDistanceFeet, raiseDoomed } from "./combat-leaves.mjs";
import { hasDamageSignal, damageTakenIn } from "./damage-delta.mjs"; // #2020
import { combatantTokenIds } from "./troop-combatants.mjs"; // #3495

export const TAG = `${MODULE_ID} | #2175:`;
/** The update option the preUpdateActor half stashes the HP in (the Ostovite detector's pattern), and the option that marks this module's own revert. */
export const DUEL_HP_BEFORE = "pf2edcFatedHpBefore";
export const DUEL_REVERT = "pf2edcFatedRevert";
/** #2020: the temp HP before the update (damage absorbed by temp HP is harm too, so the revert restores it). */
export const DUEL_TEMP_BEFORE = "pf2edcFatedTempBefore";

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const combatOf = (deps) => (deps?.combat ?? (() => globalThis.game?.combat ?? null))() ?? null;
const isGm = (deps) => (deps?.isActiveGm ?? (() => !!globalThis.game?.users?.activeGM?.isSelf))() === true;
const post = (deps, html) => (deps?.post ?? ((h) => globalThis.ChatMessage?.create?.({ content: h })))(html);
const membersOf = (combat) => Array.from(combat?.combatants ?? []);
const hpOf = (actor) => actor?.system?.attributes?.hp?.value;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const tempOf = (actor) => actor?.system?.attributes?.hp?.temp;

/**
 * The opponents the AI may choose: for a duelist only the other duelist (empty when it is not among them), for anyone else the list as given. The seam is
 * the candidate builder's `combatantTargets(...)` call (not `combatantOpponents`, which also feeds reactions, awareness and movement).
 */
export function filterDuelOpponents(combat, combatant, opponents) {
  try {
    const list = Array.isArray(opponents) ? opponents : [];
    const duel = duelOf(readDuels(combat), combatant?.id);
    if (!duel) return Array.isArray(opponents) ? opponents : list;
    const other = otherOf(duel, combatant.id);
    return list.filter((o) => o?.id === other);
  } catch (err) {
    console.error(`${TAG} filtering the duel opponents failed:`, err?.message ?? err);
    return Array.isArray(opponents) ? opponents : [];
  }
}

/**
 * preUpdateToken: `false` cancels a move (or teleport, or push) of a duelist that would end more than 30 feet from the other duelist, and posts a note.
 * Hooks of this kind run only on the client that started the update, so that client posts the note. Distance is PF2e distance on the post-move rectangle
 * (elevation is not part of it). Anything it cannot read lets the move through. Never throws.
 */
export function handleDuelTokenUpdate(tokenDoc, changes, _options, userId, deps = {}) {
  try {
    if (!tokenDoc?.id || !changes || (changes.x === undefined && changes.y === undefined)) return undefined;
    if (deps.currentUserId && userId && userId !== deps.currentUserId) return undefined;
    const combat = combatOf(deps);
    if (!combat) return undefined;
    const duels = readDuels(combat);
    if (!duels.length) return undefined;
    const members = membersOf(combat);
    const mine = members.find((c) => combatantTokenIds(c).includes(tokenDoc.id));
    const duel = mine ? duelOf(duels, mine.id) : null;
    if (!duel) return undefined;
    const other = members.find((c) => c.id === otherOf(duel, mine.id));
    if (!other?.token) return undefined;
    const size = combat.scene?.grid?.size ?? 100;
    const step = combat.scene?.grid?.distance ?? 5;
    const after = { x: changes.x ?? tokenDoc.x, y: changes.y ?? tokenDoc.y, width: tokenDoc.width, height: tokenDoc.height };
    const feet = pf2eDistanceFeet(after, other.token, size, step);
    if (!moveBreaksDuel({ distanceFeetAfter: feet })) return undefined;
    void post(deps, `<p><strong>Fated Duel:</strong> ${esc(mine.name)} cannot move more than 30 feet from ${esc(other.name)} while the duel lasts; the move is cancelled.</p>`);
    return false;
  } catch (err) {
    console.error(`${TAG} the duel movement guard failed:`, err?.message ?? err);
    return undefined;
  }
}

/** preUpdateActor: remembers the HP and temp HP before an update that deals damage (#2020: an HP diff or a positive `damageTaken`), only while a duel exists. Never throws. */
export function stashDuelHp(actor, changes, options, deps = {}) {
  try {
    if (!options || typeof options !== "object" || !hasDamageSignal(changes, options)) return;
    if (!readDuels(combatOf(deps)).length) return;
    const hp = hpOf(actor);
    if (isNum(hp)) options[DUEL_HP_BEFORE] = hp;
    const temp = tempOf(actor);
    options[DUEL_TEMP_BEFORE] = isNum(temp) ? temp : 0;
  } catch (err) {
    console.error(`${TAG} stashing the HP failed:`, err?.message ?? err);
  }
}

/** The noted damage source for `actorId` without consuming it (the death seam reads the same note). */
function peekSource(actorId, deps) {
  if (deps?.peekSource) return deps.peekSource(actorId);
  const note = takeDamageSource(actorId);
  if (note) noteDamageSource(actorId, note);
  return note;
}

/**
 * updateActor (active GM): "you both can't be harmed by any creature other than each other; and you both can't harm any creature other than each other".
 * When an HP decrease breaks that rule (the source attributed by the module's own noted source, else the speaker of the newest damage roll aimed at the
 * actor, see attributeDamage) the HP and temp HP are put back to their stashed values and a note is posted. Damage with no attributable source is never
 * blocked. Damage absorbed by temp HP counts (#2020); conditions the damage added are not undone. `{ handled, reverted }`; never throws.
 */
export async function handleDuelHpChange({ actor, changes, options, deps = {} } = {}) {
  const none = { handled: false, reverted: false };
  try {
    if (!actor || options?.[DUEL_REVERT] || !isGm(deps)) return none;
    if (!hasDamageSignal(changes, options)) return none;
    const combat = combatOf(deps);
    const duels = readDuels(combat);
    if (!duels.length) return none;
    const hpAfter = hpOf(actor);
    const tempAfter = isNum(tempOf(actor)) ? tempOf(actor) : 0;
    const stashedHp = options?.[DUEL_HP_BEFORE];
    const stashedTemp = isNum(options?.[DUEL_TEMP_BEFORE]) ? options[DUEL_TEMP_BEFORE] : null;
    const taken = damageTakenIn({ changes, options, before: isNum(stashedHp) ? stashedHp + (stashedTemp ?? tempAfter) : undefined, after: isNum(hpAfter) ? hpAfter + tempAfter : undefined });
    if (!(taken > 0) || !isNum(hpAfter)) return none;
    // The values to put back: the stash; with no stash (damageTaken alone) the HP the damage took, as before #2020, and the temp HP as it is now.
    const hpBefore = isNum(stashedHp) ? stashedHp : hpAfter + taken;
    const tempBefore = stashedTemp ?? tempAfter;
    const members = membersOf(combat);
    const tokenIds = new Set([...Array.from(actor.getActiveTokens?.(false, true) ?? []).map((t) => t?.id), ...members.filter((c) => c.actorId === actor.id).flatMap((c) => combatantTokenIds(c))].filter(Boolean));
    const messages = (deps.messages ?? (() => Array.from(globalThis.game?.messages?.contents ?? []).slice(-50)))();
    const source = attributeDamage({ noted: peekSource(actor.id, deps), messages, victim: { actorId: actor.id, tokenIds: [...tokenIds] }, now: (deps.now ?? Date.now)() });
    if (!source || damageAllowed({ duels, victimId: actor.id, sourceId: source.id })) return { handled: true, reverted: false };
    const nameOf = source.kind === "combatant" ? members.find((c) => c.id === source.id)?.name : members.find((c) => c.actorId === source.id)?.name;
    try {
      await actor.update({ "system.attributes.hp.value": hpBefore, "system.attributes.hp.temp": tempBefore }, { [DUEL_REVERT]: true });
    } catch (err) {
      console.error(`${TAG} reverting the duel damage failed:`, err?.message ?? err);
      return { handled: true, reverted: false };
    }
    await post(deps, `<p><strong>Fated Duel:</strong> ${esc(actor.name)} cannot be harmed by, and cannot harm, anyone but the other duelist; the ${taken} damage ${nameOf ? `from ${esc(nameOf)} ` : ""}is undone.</p>`);
    return { handled: true, reverted: true };
  } catch (err) {
    console.error(`${TAG} the duel damage guard failed:`, err?.message ?? err);
    return none;
  }
}

/** Removes the records naming `someId` (a combatant id or actor id) and says so. Returns how many ended; 0 on a failed write. Never throws. */
export async function endDuelsFor(combat, someId, deps = {}) {
  try {
    const duels = readDuels(combat);
    const ending = duels.filter((d) => duelOf([d], someId));
    if (!ending.length) return 0;
    await writeDuels(combat, duels.filter((d) => !ending.includes(d)));
    const members = membersOf(combat);
    const name = (id) => members.find((c) => c.id === id)?.name ?? id;
    for (const d of ending) await post(deps, `<p><strong>Fated Duel:</strong> the duel between ${esc(name(d.aId))} and ${esc(name(d.bId))} is over.</p>`);
    return ending.length;
  } catch (err) {
    console.error(`${TAG} ending the duel failed:`, err?.message ?? err);
    return 0;
  }
}

/** The defeat seam's one call: a defeated combatant ends its duel. Active GM only (the combat flag needs the GM). Never throws. */
export async function endDuelsAtDefeat(target, deps = {}) {
  try {
    const combat = target?.parent ?? target?.combat ?? null;
    if (!combat || !target?.id || !isGm(deps)) return undefined;
    await endDuelsFor(combat, target.id, deps);
  } catch (err) {
    console.error(`${TAG} the defeat hook failed:`, err?.message ?? err);
  }
  return undefined;
}

const gone = (c) => !c || c.isDefeated === true || (isNum(hpOf(c.actor)) && hpOf(c.actor) <= 0);
const inFlight = new Set();

async function tickDuel(combat, duel, worldTime, deps) {
  const members = membersOf(combat);
  const a = members.find((c) => c.id === duel.aId);
  const b = members.find((c) => c.id === duel.bId);
  if (gone(a) || gone(b)) {
    await writeDuels(combat, readDuels(combat).filter((d) => d.id !== duel.id));
    await post(deps, `<p><strong>Fated Duel:</strong> the duel between ${esc(a?.name ?? duel.aId)} and ${esc(b?.name ?? duel.bId)} is over.</p>`);
    return;
  }
  const level = doomedLevel(worldTime - duel.startWorldTime);
  if (level <= (duel.doomed ?? 0)) return;
  for (const c of [a, b]) {
    try {
      const by = level - conditionValue(c.actor, "doomed");
      if (by > 0) await raiseDoomed(c.actor, by);
    } catch (err) {
      console.error(`${TAG} raising ${c?.name}'s Doomed failed:`, err?.message ?? err);
    }
  }
  await writeDuels(combat, readDuels(combat).map((d) => (d.id === duel.id ? { ...d, doomed: level } : d)));
  await post(deps, `<p><strong>Fated Duel:</strong> neither ${esc(a.name)} nor ${esc(b.name)} has defeated the other: both are Doomed ${level}.</p>`);
}

/**
 * updateWorldTime (active GM): "if neither you nor your opponent has defeated the other by the time 1 minute has passed, you both become Doomed 1. Your doomed
 * conditions increase by 1 for each additional minute that passes until one or both of you die." Raises both duelists to the level the elapsed time gives
 * (never lowering, never twice for one level) and ends a record whose duelist is defeated. Never throws.
 */
export async function runDuelClock(combat, worldTime, deps = {}) {
  try {
    if (!combat || !isGm(deps) || !isNum(worldTime)) return;
    for (const duel of readDuels(combat)) {
      if (inFlight.has(duel.id)) continue;
      inFlight.add(duel.id);
      try {
        await tickDuel(combat, duel, worldTime, deps);
      } catch (err) {
        console.error(`${TAG} the doom clock failed for a duel:`, err?.message ?? err);
      } finally {
        inFlight.delete(duel.id);
      }
    }
  } catch (err) {
    console.error(`${TAG} the doom clock failed:`, err?.message ?? err);
  }
}
