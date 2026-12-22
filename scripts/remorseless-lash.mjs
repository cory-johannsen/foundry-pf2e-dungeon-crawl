/**
 * #2591: Remorseless Lash (hobgoblin ancestry feat, pf2e 8.7.2): "When you succeed at a melee weapon Strike against a Frightened enemy, that
 * enemy can't reduce their frightened condition below 1 until the beginning of your next turn." The system only attaches a chat Note to the
 * Strike; nothing enforces the floor. This module records a marker on the frightened enemy
 * (`flags.pf2e-dungeon-crawl.remorselessLash.<lashCombatantId> = { lashUuid, sinceRound, sinceTurn }`), which `frightenedFloorFor`
 * (antagonize.mjs) reads so the end-of-turn decay honours it, and removes it at the start of the Lash user's next turn.
 *
 * Pure of Foundry globals apart from the reads it is handed: everything the hooks need (the active-GM check, the combatant lookups, hostility,
 * whispers) is injected by module.mjs, so this file imports nothing from the combat core.
 */
import { findCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480
export const REMORSELESS_LASH = Object.freeze({ slug: "remorseless-lash", descriptionHash: "1173ef5380b0e6" });

/** True for the real Remorseless Lash feat text; a drifted text is false. */
export function isRemorselessLash(item) {
  if (!item || (item.slug ?? item.system?.slug) !== REMORSELESS_LASH.slug) return false;
  return descriptionHash(item.system?.description?.value) === REMORSELESS_LASH.descriptionHash;
}

/** The frightened creature's `{ [lashCombatantId]: entry }` map, or `{}` when absent or malformed. */
export function readLashMap(actor) {
  const map = actor?.flags?.[MODULE_ID]?.remorselessLash;
  return map && typeof map === "object" && !Array.isArray(map) ? map : {};
}

const isHit = (outcome) => outcome === "success" || outcome === "criticalSuccess";

/** Whether an attack card's context triggers the Lash: a hit or critical hit with a melee weapon Strike, by a Lash user, on a frightened enemy. */
export function lashTriggers(context, { hasFeat, targetFrightened, hostile }) {
  if (!context || context.type !== "attack-roll" || !isHit(context.outcome)) return false;
  const options = context.options ?? [];
  if (!options.includes("item:melee") || options.includes("item:type:spell")) return false;
  return hasFeat === true && targetFrightened === true && hostile === true;
}

/** Writes the Lash user's marker on `target` (a repeat restarts it) and tells the GM. Returns whether it was recorded; never throws. */
export async function recordRemorselessLash(combat, lash, target, { whisper }) {
  try {
    await target.actor.setFlag(MODULE_ID, `remorselessLash.${lash.id}`, {
      lashUuid: lash.actor?.uuid ?? null,
      sinceRound: combat?.round ?? 0,
      sinceTurn: combat?.turn ?? 0,
    });
    await whisper(`${target.name}'s Frightened can't fall below 1 until the start of ${lash.name}'s next turn (Remorseless Lash).`);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2591: recording a Remorseless Lash floor failed:`, err?.message ?? err);
    try {
      await whisper(`could not record ${lash.name}'s Remorseless Lash floor on ${target.name} -- keep its Frightened at 1 by hand until ${lash.name}'s next turn.`);
    } catch { /* the whisper is best effort */ }
    return false;
  }
}

const driftWarned = new Set();

/**
 * The createChatMessage hook body: a hit with a melee weapon Strike by a combatant that has the (undrifted) feat, on a frightened hostile
 * combatant, records the floor. `deps`: isActiveGm(), findCombatant(tokenId) -> { combat, combatant } | null, tokenIdOf(uuid),
 * areHostile(combat, a, b), record(combat, lash, target), driftNote(text). Never throws.
 */
export async function handleStrikeForRemorselessLash(message, deps) {
  try {
    if (!deps.isActiveGm()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "attack-roll" || !isHit(context.outcome)) return;
    const found = findCombatantForSpeaker(message.speaker, undefined, deps.findCombatant); // #3154: an unlinked actor's Strike has no speaker.token
    if (!found) return;
    const { combat, combatant: lash } = found;
    const feat = (lash.actor?.itemTypes?.feat ?? []).find((i) => (i.slug ?? i.system?.slug) === REMORSELESS_LASH.slug);
    if (!feat) return;
    if (!isRemorselessLash(feat)) {
      if (!driftWarned.has(feat.id ?? feat.name)) {
        driftWarned.add(feat.id ?? feat.name);
        await deps.driftNote?.(`${lash.name}'s Remorseless Lash text no longer matches the reviewed text: its floor is not applied.`);
      }
      return;
    }
    const targetTokenId = deps.tokenIdOf(context.target?.token ?? "");
    const target = targetTokenId ? Array.from(combat.combatants ?? []).find((c) => c === combatantForTokenId(combat, targetTokenId)) : null; // #3495
    if (!target?.actor) return;
    const hostile = deps.areHostile(combat, lash, target);
    const targetFrightened = troopHasCondition(target.actor, "frightened");
    if (!lashTriggers(context, { hasFeat: true, targetFrightened, hostile })) return;
    await deps.record(combat, lash, target);
  } catch (err) {
    console.error(`${MODULE_ID} | #2591: Remorseless Lash handler failed:`, err?.message ?? err);
  }
}

/** Whether `entry` ends now: it is the Lash user's own turn and a later position than the one the entry was written at. */
export function lashEntryExpired(entry, { round, turn, currentId, lashId }) {
  if (currentId !== lashId) return false;
  return round > (entry?.sinceRound ?? 0) || (round === (entry?.sinceRound ?? 0) && turn > (entry?.sinceTurn ?? 0));
}

async function removeLashEntries(combat, frightened, ids, reason, { whisper, combatantById }) {
  const actor = frightened?.actor;
  const map = readLashMap(actor);
  const removing = ids.filter((id) => Object.hasOwn(map, id));
  if (!removing.length) return;
  try {
    if (removing.length === Object.keys(map).length) await clearFlag(actor, MODULE_ID, "remorselessLash");
    else for (const id of removing) await clearFlag(actor, MODULE_ID, `remorselessLash.${id}`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2591: clearing a Remorseless Lash floor failed:`, err?.message ?? err);
    return;
  }
  for (const id of removing) {
    const name = combatantById(combat, id)?.name ?? "its Lash user";
    await whisper(`${frightened.name}'s floor from ${name} ends (${reason}).`);
  }
}

/**
 * At every turn change (module.mjs's updateCombat hook): for each combatant holding Lash entries, drop them all once it is defeated or no longer
 * Frightened, drop one whose Lash user is gone or defeated, and drop one whose Lash user's turn has come. `deps`: isActiveGm(), whisper(text),
 * combatantById(combat, id). A failure for one combatant is logged and leaves its entries untouched.
 */
export async function sweepRemorselessLash(combat, deps) {
  if (!deps.isActiveGm()) return;
  const round = combat?.round ?? 0;
  const turn = combat?.turn ?? 0;
  const currentId = combat?.combatant?.id ?? null;
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const map = readLashMap(combatant.actor);
    const ids = Object.keys(map);
    if (!ids.length) continue;
    try {
      if (combatant.isDefeated) {
        await removeLashEntries(combat, combatant, ids, "it is defeated", deps);
        continue;
      }
      if (!troopHasCondition(combatant.actor, "frightened")) {
        await removeLashEntries(combat, combatant, ids, "it is no longer Frightened", deps);
        continue;
      }
      const gone = [];
      const ended = [];
      for (const id of ids) {
        const lash = deps.combatantById(combat, id);
        if (!lash || lash.isDefeated) gone.push(id);
        else if (lashEntryExpired(map[id], { round, turn, currentId, lashId: id })) ended.push(id);
      }
      if (gone.length) await removeLashEntries(combat, combatant, gone, "its Lash user is defeated or gone", deps);
      if (ended.length) await removeLashEntries(combat, combatant, ended, "its Lash user's next turn has begun", deps);
    } catch (err) {
      console.error(`${MODULE_ID} | #2591: Remorseless Lash sweep failed for ${combatant.name}:`, err?.message ?? err);
    }
  }
}
