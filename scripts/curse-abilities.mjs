/**
 * #2763: the pure part of Death Grip (the Unrisen, The Mistake, Unrisen Slithermaw; "Requirements The unrisen has a living creature Grabbed or
 * Restrained") and Devour Life (the Baykok; "Requirements The baykok is adjacent to a Paralyzed, Restrained, or Unconscious living humanoid"),
 * two kinds of entry of #2023's grab-save table (data/npc-grab-save-abilities.json) pinned per item by `descriptionHash`. Delegated to from
 * npc-grab-save.mjs (validator, matcher, offer rule, summary) as npc-held-heal.mjs is; the executors are death-curse.mjs and wasting-curse.mjs.
 * No Foundry and no dungeon-combat imports.
 *
 * Both abilities carry the curse and occult traits (the Opkherab passive carries death): a creature immune to curses (immunity type "curse",
 * read by TYPE as the system reads "death-effects", see curse-common.mjs) is unaffected and is not offered them; an unreadable immunity list
 * is not offered either (fail closed). A creature that is not living, or (Devour Life) not a humanoid, is not a target, and a missing or
 * throwing reader fails closed. The Devour Life entry also pins the Baykok's Wasting Curse passive by `wasting.passiveHash` (its DC 26 and
 * kill-at-5 are what the entry runs): a baykok without that exact text is not offered Devour Life.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { untilHealedSource } from "./until-healed.mjs";
import { immuneToTraitEffects } from "./curse-common.mjs";
import { deathGripCursesOn } from "./death-curse.mjs";
import { wastingCursesOn } from "./wasting-curse.mjs";

export const DEATH_GRIP_ABILITY = "deathGrip";
export const DEVOUR_LIFE_ABILITY = "devourLife";
export const CURSE_ABILITIES = Object.freeze([DEATH_GRIP_ABILITY, DEVOUR_LIFE_ABILITY]);
/** The traits the Death Grip curse can halve healing for. */
export const HALVED_TRAITS = Object.freeze(["healing", "vitality"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const COMMON = ["key", "ability", "name", "descriptionHash", "requires", "save", "dc", "limitations", "reviewer", "fixture"];
const FIELDS = { [DEATH_GRIP_ABILITY]: [...COMMON, "doomed", "halves"], [DEVOUR_LIFE_ABILITY]: [...COMMON, "drained", "userTempHp", "wasting"] };
const REQUIRES = { [DEATH_GRIP_ABILITY]: "livingHeldGrabbedOrRestrained", [DEVOUR_LIFE_ABILITY]: "helplessHumanoidAdjacent" };

/** The problems of one deathGrip / devourLife entry (empty when valid). */
export function curseProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  const fields = FIELDS[e.ability];
  if (!fields) return [`ability must be one of ${CURSE_ABILITIES.join("/")}`];
  for (const k of Object.keys(e)) if (!fields.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.requires !== REQUIRES[e.ability]) p.push(`${e.ability} requires ${REQUIRES[e.ability]}`);
  if (e.save !== "fortitude") p.push("save must be fortitude");
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  if (e.ability === DEATH_GRIP_ABILITY) {
    if (e.doomed !== 1) p.push("doomed must be 1");
    const ok = Array.isArray(e.halves) && e.halves.length > 0 && e.halves.every((t) => HALVED_TRAITS.includes(t)) && new Set(e.halves).size === e.halves.length;
    if (!ok) p.push(`halves must be a non-empty list of ${HALVED_TRAITS.join("/")}`);
  } else {
    if (e.drained !== 1) p.push("drained must be 1");
    const t = e.userTempHp;
    if (!isObj(t) || !posInt(t.amount) || !posInt(t.seconds) || Object.keys(t).some((k) => k !== "amount" && k !== "seconds")) p.push("userTempHp must be { amount, seconds } with positive integers");
    const w = e.wasting;
    if (!isObj(w) || w.name !== "Wasting Curse" || !/^[0-9a-f]{14}$/.test(String(w.passiveHash)) || !posInt(w.dc) || w.killAt !== 5 || Object.keys(w).some((k) => !["name", "passiveHash", "dc", "killAt"].includes(k))) p.push("wasting must be { name: Wasting Curse, passiveHash, dc, killAt: 5 }");
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

const CHECK_RE = /@Check\[fortitude\|dc:(\d+)[^\]]*\]/g;
const TEMP_RE = /\[\[\/r (\d+) #Temporary Hit Points\]\]/g;

/**
 * True when `item` is the item `entry` pins (name and hash are checked by the caller's lookup): the text has exactly one Fortitude `@Check`, with
 * the entry's DC, no damage enricher, and (Devour Life) exactly one temporary-HP roll of the entry's amount.
 */
export function curseMatches(item, entry) {
  if (!entry || !CURSE_ABILITIES.includes(entry.ability)) return false;
  const html = String(item?.system?.description?.value ?? "");
  const checks = [...html.matchAll(CHECK_RE)];
  if ([...html.matchAll(/@Check\[/g)].length !== 1 || checks.length !== 1 || Number(checks[0][1]) !== entry.dc) return false;
  if (/@Damage\[/.test(html)) return false;
  if (entry.ability === DEVOUR_LIFE_ABILITY) {
    const temps = [...html.matchAll(TEMP_RE)];
    return temps.length === 1 && Number(temps[0][1]) === entry.userTempHp?.amount;
  }
  return true;
}

const safe = (fn, ...args) => {
  try {
    return typeof fn === "function" ? fn(...args) : undefined;
  } catch {
    return undefined;
  }
};
const HELD_CONDITIONS = ["grabbed", "restrained"];
const HELPLESS_CONDITIONS = ["paralyzed", "restrained", "unconscious"];

/** True when `actor` carries the Wasting Curse passive text the entry pins (a Collection or Array of items). */
export function carriesPinnedWastingCurse(actor, entry) {
  try {
    return Array.from(actor?.items ?? []).some((i) => i?.name === entry.wasting?.name && descriptionHash(i?.system?.description?.value) === entry.wasting?.passiveHash);
  } catch {
    return false;
  }
}

/**
 * The creatures `combatant` can use `entry` on right now, in offer order: creatures not already under this user's curse first. `deps`:
 * `heldIds(combatant) -> id[]` (Death Grip: the live grab record), `hasCondition(actor, slug)`, `isLiving(actor)`, and (Devour Life) `adjacent(combatant, target)`
 * and `targetHasTrait(actor, trait)`. Never the user, a defeated creature or one immune to curses.
 */
export function curseTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps || !CURSE_ABILITIES.includes(entry.ability)) return [];
  const deathGrip = entry.ability === DEATH_GRIP_ABILITY;
  let held = null;
  if (deathGrip) {
    const ids = safe(deps.heldIds, combatant);
    if (!Array.isArray(ids)) return [];
    held = new Set(ids);
  } else if (!carriesPinnedWastingCurse(combatant.actor, entry)) {
    return [];
  }
  const source = untilHealedSource(combatant);
  const cursed = (t) => (deathGrip ? deathGripCursesOn(t.actor, source) : wastingCursesOn(t.actor, source)).length > 0;
  const found = pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (deathGrip) {
      if (!held.has(target.id)) return false;
      if (!HELD_CONDITIONS.some((slug) => safe(deps.hasCondition, target.actor, slug) === true)) return false;
    } else {
      if (!HELPLESS_CONDITIONS.some((slug) => safe(deps.hasCondition, target.actor, slug) === true)) return false;
      if (safe(deps.targetHasTrait, target.actor, "humanoid") !== true) return false;
      if (safe(deps.adjacent, combatant, target) !== true) return false;
    }
    if (safe(deps.isLiving, target.actor) !== true) return false;
    return !immuneToTraitEffects(target.actor, ["curse"]);
  });
  return [...found.filter((t) => !cursed(t)), ...found.filter((t) => cursed(t))];
}

/** The one-line summary the reasoning model sees for an offered Death Grip or Devour Life. */
export function describeCurseOffer(entry, targetName) {
  if (entry.ability === DEATH_GRIP_ABILITY) {
    const what = entry.halves.length === 2 ? "effects with both the healing and vitality traits" : "vitality healing effects";
    return `${targetName} must succeed at a Fortitude DC ${entry.dc} save or become Doomed ${entry.doomed} under a curse (it regains only half as many HP from ${what}; the curse ends when its doomed value is 0)`;
  }
  return `${targetName} must succeed at a Fortitude DC ${entry.dc} save or be afflicted with the wasting curse (Drained ${entry.drained}; each full night's rest it must save again at DC ${entry.wasting.dc} or its Drained rises, at Drained ${entry.wasting.killAt} it dies); if it was not already cursed the user gains ${entry.userTempHp.amount} temporary Hit Points for 1 hour`;
}
