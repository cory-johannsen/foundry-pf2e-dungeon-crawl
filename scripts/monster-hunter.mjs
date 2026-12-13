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

export const MODULE_ID = "pf2e-dungeon-crawl";
export const TAG = `${MODULE_ID} | #2593:`;

export const MONSTER_HUNTER = Object.freeze({ name: "Monster Hunter", slug: "monster-hunter", descriptionHash: "193eeaa221543a" });
export const MASTER_SLUG = "master-monster-hunter";
/** The pack effect (feat-effects, `Effect: Monster Hunter`, _id W2tWq0gdAcnoz2MO). */
export const EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.W2tWq0gdAcnoz2MO";
export const ONCE_PER_DAY_SECONDS = 86400;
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
